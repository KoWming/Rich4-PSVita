/*
 * PS Vita audio backend: one sceAudioOut port (44.1 kHz, stereo, 16-bit) fed by a mixer thread.
 *
 * The game plays 25 Ogg effects and 7 MP3 tracks. Effects are decoded once with stb_vorbis and
 * kept as 16-bit PCM (the whole set is a few MB); music is streamed because a decoded track would
 * be 10-20 MB.
 *
 * Two real-hardware reports shaped this file:
 *
 *  - "background music is silent": the shim passed a Phaser volume (0..1) as if it were 0..255, so
 *    the gain rounded to 0. The volume scale is now documented per entry point and every path
 *    clamps explicitly.
 *  - "the music buzzes / hums on the device" while the emulator sounded fine. The mixer was
 *    correct (a captured grain stream is bit-identical to an offline resample), but every 8192
 *    frames of output it decoded a whole 186 ms chunk inside one 11.6 ms grain, so the audio thread
 *    overran its deadline about five times a second. On a 3 GHz host that burst is 0.1 ms; on a
 *    444 MHz A9 it is several milliseconds, and the port repeats or gaps the buffer, which is heard
 *    as a buzz. Decoding is now bounded per grain (a small ring is topped up every grain), the
 *    thread runs above the frame loop instead of below it, and grain overruns are counted so a
 *    device log can prove the fix.
 *
 * The device also has no hardware integer divider, so the mixer is integer-only from end to end:
 * positions are 12.12 fixed point and the final gain is a shift, not a division by 255.
 */
#include "rf3_audio.h"
#include "r4_pak.h"

#include <psp2/audioout.h>
#include <psp2/kernel/threadmgr.h>
#include <psp2/rtc.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "minimp3_ex.h"

/* Declared here instead of including stb_vorbis.c: the two decoders define helpers with the same
 * names (get_bits), so each lives in its own translation unit. */
extern int stb_vorbis_decode_memory(const unsigned char *mem, int len, int *channels,
                                    int *sample_rate, short **output);

#define SAMPLE_RATE 44100 /* real hardware accepts 44.1k; the emulator only allows 48k */
#define OUT_RATE_ALT 48000
#define CHANNELS 2
#define GRAIN 512 /* frames per sceAudioOutOutput call (~11.6 ms at 44.1k) */
#define MAX_VOICES 16
#define MAX_KEYS 512
#define SFX_PCM_BUDGET (16u * 1024u * 1024u) /* 16 MiB LRU cap for decoded stereo SFX PCM */
#define SFX_DEFER_FREE_MAX 32

/* 12.12 fixed point: 32767 * 4096 still fits an int, so a lerp never needs 64-bit maths and the
 * Cortex-A9 (which has no integer divider) never sees a divide in the sample loop. */
#define FIXBITS 12
#define FIXONE (1 << FIXBITS)

/* Music ring: about 93 ms of audio held at a time, topped up a little every grain. */
#define MUSIC_CHUNK 4096
#define MUSIC_LOW 1024
#define MUSIC_STEP 512

typedef struct {
	char key[64];
	char path[192];
	short *pcm; /* decoded interleaved stereo at the source rate, owned */
	int frames;
	unsigned step; /* source frames per output frame, 12.12 */
	int failed;
	uint32_t last_used;
	size_t pcm_bytes;
} sfx_t;

typedef struct {
	short *pcm;
	int free_after_grain;
} sfx_defer_t;

typedef struct {
	int sfx;       /* index into g_sfx, -1 = free */
	unsigned pos;  /* 12.12 frame position */
	int loop;
	int volume;    /* 0..255 */
} voice_t;

static sfx_t g_sfx[MAX_KEYS];
static int g_sfx_count;
static uint32_t g_sfx_use_seq;
static size_t g_sfx_pcm_bytes;
static sfx_defer_t g_sfx_defer[SFX_DEFER_FREE_MAX];
static int g_sfx_defer_n;
static voice_t g_voices[MAX_VOICES];

/* P0.3: 3-slot static music pool so Core 2 (audio_dec_thread) performs ALL flash I/O,
 * mp3dec_ex_open_buf, initial MUSIC_LOW prefill, and old-buffer free(), while Core 1
 * (audio_thread) swaps slot indices in <1us with zero stalls and instant exact-sample PUSH/POP! */
typedef struct {
	mp3dec_ex_t dec;
	uint8_t *buf;
	size_t buf_len;
	char path[256];
	short chunk[MUSIC_CHUNK * 2];
	int frames;
	unsigned pos;
	unsigned step;
	int open;
} music_state_t;

static music_state_t g_m_pool[3];
static int g_m_active_slot = -1;
static int g_m_saved_slot = -1;
static int g_m_staging_slot = -1;
static short g_music_raw[MUSIC_CHUNK * 2];     /* Core 1 (mixer) private decode scratch */
static short g_music_raw_dec[MUSIC_CHUNK * 2]; /* Core 2 (loader) private prefill scratch */

/* Lock-free SPSC pointer retirement ring (Core 1 produces, Core 2 calls free() off Core 1!) */
#define MUSIC_RETIRE_CAP 16
static void *g_m_retire_q[MUSIC_RETIRE_CAP];
static volatile unsigned g_m_retire_head = 0;
static volatile unsigned g_m_retire_tail = 0;

static void music_retire_ptr(void *p)
{
	if (!p) return;
	unsigned tail = __atomic_load_n(&g_m_retire_tail, __ATOMIC_RELAXED);
	unsigned next = (tail + 1u) & (MUSIC_RETIRE_CAP - 1u);
	if (next != __atomic_load_n(&g_m_retire_head, __ATOMIC_ACQUIRE)) {
		g_m_retire_q[tail] = p;
		__atomic_store_n(&g_m_retire_tail, next, __ATOMIC_RELEASE);
	} else {
		/* Unreachable with 16 slots; never leak if flooded */
		free(p);
	}
}

static void music_drain_retired(void)
{
	unsigned head = __atomic_load_n(&g_m_retire_head, __ATOMIC_RELAXED);
	unsigned tail = __atomic_load_n(&g_m_retire_tail, __ATOMIC_ACQUIRE);
	while (head != tail) {
		void *p = g_m_retire_q[head];
		g_m_retire_q[head] = NULL;
		head = (head + 1u) & (MUSIC_RETIRE_CAP - 1u);
		__atomic_store_n(&g_m_retire_head, head, __ATOMIC_RELEASE);
		free(p);
	}
}

static void music_retire_slot_from_mixer(int slot)
{
	if (slot < 0 || slot >= 3) return;
	music_state_t *st = &g_m_pool[slot];
	if (st->dec.index.frames) {
		music_retire_ptr(st->dec.index.frames);
		st->dec.index.frames = NULL;
	}
	if (st->buf) {
		music_retire_ptr(st->buf);
		st->buf = NULL;
	}
	st->buf_len = 0;
	st->frames = 0;
	st->pos = 0;
	st->open = 0;
	st->path[0] = '\0';
}

static void music_free_slot_direct(int slot)
{
	if (slot < 0 || slot >= 3) return;
	music_state_t *st = &g_m_pool[slot];
	if (st->open) {
		mp3dec_ex_close(&st->dec);
		st->open = 0;
	} else if (st->dec.index.frames) {
		free(st->dec.index.frames);
		st->dec.index.frames = NULL;
	}
	free(st->buf);
	st->buf = NULL;
	st->buf_len = 0;
	st->frames = 0;
	st->pos = 0;
	st->path[0] = '\0';
}

/* Double-buffered single speech channel for 1,374 character voices */
typedef struct {
	short *pcm;
	int frames;
	unsigned step;
	unsigned pos;
	int volume;
} speech_slot_t;
static speech_slot_t g_speech[2];
static volatile int g_speech_active = -1; /* -1 = silent, 0 or 1 = active slot */
static volatile int g_speech_ack = -1;    /* slot observed by mixer thread */
static int g_speech_next = 0;
static int g_music_volume = 180;
static int g_music_count;

static int g_port = -1;
static SceUID g_thread = -1;
static SceUID g_dec_thread = -1;
static SceUID g_dec_sema = -1;
static volatile int g_running;

/* Dedicated background OGG decode queue (prevents 20-55ms main-thread frame freezes on 444MHz A9!) */
#define SFX_Q_CAP 32
typedef struct {
	int sfx_id;
	int loop;
	int volume;
} sfx_req_t;
static SceKernelLwMutexWork g_dec_mtx;
static SceKernelLwMutexWork g_voice_mtx;
static int g_mtx_ready = 0;
static inline void lock_dec(void) { if (g_mtx_ready) sceKernelLockLwMutex(&g_dec_mtx, 1, NULL); }
static inline void unlock_dec(void) { if (g_mtx_ready) sceKernelUnlockLwMutex(&g_dec_mtx, 1); }
static inline void lock_voice(void) { if (g_mtx_ready) sceKernelLockLwMutex(&g_voice_mtx, 1, NULL); }
static inline void unlock_voice(void) { if (g_mtx_ready) sceKernelUnlockLwMutex(&g_voice_mtx, 1); }
static sfx_req_t g_sfx_q[SFX_Q_CAP];
static int g_sfx_q_head = 0, g_sfx_q_tail = 0;
static char g_sp_req_path[256] = "";
static int g_sp_req_vol = 220;
static uint32_t g_sp_req_seq = 0;
static uint32_t g_sp_done_seq = 0;
static volatile int g_play_count;
static volatile int g_peak; /* loudest sample since the last query, proves the mixer is live */
static int g_out_rate = SAMPLE_RATE;
static unsigned g_sfx_step = FIXONE; /* 44100 -> out rate, 12.12 */

/* Two grains so a driver that is still copying the previous one can never see it rewritten. */
static short g_mix[2][GRAIN * 2];
static int g_mix_idx;

/* Grain health, logged every couple of seconds and exposed in the frame log. */
static volatile int g_grain_count;
static volatile int g_grain_late;   /* grain took longer than one grain period */
static volatile int g_out_errors;   /* sceAudioOutOutput returned an error */
static volatile unsigned g_grain_max_us;
static const char *g_last_out_error;

static unsigned rate_to_step(int src_rate, int out_rate)
{
	if (src_rate <= 0 || out_rate <= 0)
		return FIXONE;
	/* Round to nearest so 22050 -> 44100 is exactly 2048 (ratio 0.5, no drift). */
	unsigned long long v = ((unsigned long long)src_rate << FIXBITS) + (unsigned)out_rate / 2;
	return (unsigned)(v / (unsigned long long)out_rate);
}

static int16_t *decode_ogg(const char *path, int *frames_out, unsigned *step_out)
{
	size_t raw_len = 0;
	unsigned char *raw = (unsigned char *)r4_pak_read(path, &raw_len);
	if (!raw || raw_len == 0) {
		free(raw);
		return NULL;
	}
	int channels = 0, rate = 0;
	short *out = NULL;
	int frames = stb_vorbis_decode_memory(raw, (int)raw_len, &channels, &rate, &out);
	free(raw);
	if (frames <= 0 || !out) {
		if (out)
			free(out);
		return NULL;
	}
	if (channels <= 0)
		channels = 1;
	*frames_out = frames;
	*step_out = rate_to_step(rate, g_out_rate);
	/* Fast path: already interleaved stereo from stb_vorbis — return directly (zero malloc/copy/free!). */
	if (channels == 2)
		return (int16_t *)out;
	/* Convert mono/multi-channel to interleaved stereo. The source rate is kept and resampled by
	 * the voice's own step, because the effects are a mix of 44.1 kHz stereo, 44.1 kHz mono and
	 * 22.05 kHz mono. */
	short *stereo = malloc((size_t)frames * 2 * sizeof(short));
	if (!stereo) {
		free(out);
		return NULL;
	}
	for (int i = 0; i < frames; i++) {
		short l = out[i * channels];
		short r = channels > 1 ? out[(i * channels) + 1] : l;
		stereo[i * 2] = l;
		stereo[i * 2 + 1] = r;
	}
	free(out);
	return (int16_t *)stereo;
}

static void sfx_drain_deferred_frees(int force_all)
{
	int cur_grain = __atomic_load_n(&g_grain_count, __ATOMIC_ACQUIRE);
	int keep = 0;
	for (int i = 0; i < g_sfx_defer_n; i++) {
		if (force_all || (cur_grain - g_sfx_defer[i].free_after_grain) >= 2) {
			free(g_sfx_defer[i].pcm);
		} else {
			g_sfx_defer[keep++] = g_sfx_defer[i];
		}
	}
	g_sfx_defer_n = keep;
}

static void sfx_evict_lru_if_needed(int keep_id)
{
	sfx_drain_deferred_frees(0);
	while (g_sfx_pcm_bytes > SFX_PCM_BUDGET && g_sfx_defer_n < SFX_DEFER_FREE_MAX) {
		lock_voice();
		int cand = -1;
		uint32_t best_seq = 0xffffffffu;
		for (int i = 0; i < g_sfx_count; i++) {
			if (i == keep_id) continue;
			if (!__atomic_load_n(&g_sfx[i].pcm, __ATOMIC_ACQUIRE)) continue;
			int active = 0;
			for (int v = 0; v < MAX_VOICES; v++) {
				if (__atomic_load_n(&g_voices[v].sfx, __ATOMIC_ACQUIRE) == i) {
					active = 1;
					break;
				}
			}
			if (active) continue;
			uint32_t lu = __atomic_load_n(&g_sfx[i].last_used, __ATOMIC_RELAXED);
			if (cand < 0 || lu < best_seq) {
				best_seq = lu;
				cand = i;
			}
		}
		short *old_pcm = NULL;
		if (cand >= 0) {
			old_pcm = __atomic_load_n(&g_sfx[cand].pcm, __ATOMIC_ACQUIRE);
			__atomic_store_n(&g_sfx[cand].pcm, NULL, __ATOMIC_RELEASE);
			g_sfx[cand].frames = 0;
			if (g_sfx_pcm_bytes >= g_sfx[cand].pcm_bytes)
				g_sfx_pcm_bytes -= g_sfx[cand].pcm_bytes;
			else
				g_sfx_pcm_bytes = 0;
			g_sfx[cand].pcm_bytes = 0;
		}
		unlock_voice();
		if (!old_pcm) break;
		g_sfx_defer[g_sfx_defer_n].pcm = old_pcm;
		g_sfx_defer[g_sfx_defer_n].free_after_grain = __atomic_load_n(&g_grain_count, __ATOMIC_ACQUIRE);
		g_sfx_defer_n++;
	}
}

void rf3_audio_register(const char *key, const char *path)
{
	if (!key || !path)
		return;
	for (int i = 0; i < g_sfx_count; i++) {
		if (!strcmp(g_sfx[i].key, key)) {
			if (strcmp(g_sfx[i].path, path) != 0)
				snprintf(g_sfx[i].path, sizeof g_sfx[i].path, "%s", path);
			return;
		}
	}
	if (g_sfx_count >= MAX_KEYS)
		return;
	snprintf(g_sfx[g_sfx_count].key, sizeof g_sfx[g_sfx_count].key, "%s", key);
	snprintf(g_sfx[g_sfx_count].path, sizeof g_sfx[g_sfx_count].path, "%s", path);
	g_sfx[g_sfx_count].pcm = NULL;
	g_sfx[g_sfx_count].frames = 0;
	g_sfx[g_sfx_count].step = g_sfx_step;
	g_sfx[g_sfx_count].failed = 0;
	g_sfx[g_sfx_count].last_used = 0;
	g_sfx[g_sfx_count].pcm_bytes = 0;
	g_sfx_count++;
}

static sfx_t *find_sfx(const char *key)
{
	for (int i = 0; i < g_sfx_count; i++)
		if (!strcmp(g_sfx[i].key, key))
			return &g_sfx[i];
	return NULL;
}

static int start_sfx_voice(int sfx_id, int loop, int volume)
{
	int vol = volume < 0 ? 180 : (volume > 255 ? 255 : volume);
	int res = 0;
	lock_voice();
	/* DirectSound slot semantics (rich4_sound_effect.asm): playing an already-active effect restarts it. */
	for (int i = 0; i < MAX_VOICES; i++) {
		if (__atomic_load_n(&g_voices[i].sfx, __ATOMIC_ACQUIRE) == sfx_id) {
			__atomic_store_n(&g_voices[i].sfx, -1, __ATOMIC_RELEASE);
			g_voices[i].pos = 0;
			g_voices[i].loop = loop;
			g_voices[i].volume = vol;
			__atomic_store_n(&g_voices[i].sfx, sfx_id, __ATOMIC_RELEASE);
			g_play_count++;
			res = i + 1;
			break;
		}
	}
	if (!res) {
		for (int i = 0; i < MAX_VOICES; i++) {
			if (__atomic_load_n(&g_voices[i].sfx, __ATOMIC_ACQUIRE) < 0) {
				g_voices[i].pos = 0;
				g_voices[i].loop = loop;
				g_voices[i].volume = vol;
				__atomic_store_n(&g_voices[i].sfx, sfx_id, __ATOMIC_RELEASE);
				g_play_count++;
				res = i + 1;
				break;
			}
		}
	}
	unlock_voice();
	return res;
}

/* volume and key are the mixer's native units: 0..255. Non-blocking: first-time OGG decode runs off-thread! */
int rf3_audio_play(const char *key, int loop, int volume)
{
	sfx_t *s = find_sfx(key);
	if (!s) {
		rf3_audio_log("sound: no route registered for '%s'", key ? key : "");
		return 0;
	}
	int sfx_id = (int)(s - g_sfx);
	__atomic_store_n(&s->last_used, ++g_sfx_use_seq, __ATOMIC_RELAXED);
	if (__atomic_load_n(&s->pcm, __ATOMIC_ACQUIRE))
		return start_sfx_voice(sfx_id, loop, volume);
	if (__atomic_load_n(&s->failed, __ATOMIC_ACQUIRE))
		return 0;
	/* Offload first-time OGG decode to background worker thread so the 60fps render loop NEVER stalls! */
	if (g_dec_sema >= 0 && __atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
		lock_dec();
		int next = (g_sfx_q_tail + 1) % SFX_Q_CAP;
		if (next != g_sfx_q_head) {
			g_sfx_q[g_sfx_q_tail].sfx_id = sfx_id;
			g_sfx_q[g_sfx_q_tail].loop = loop;
			g_sfx_q[g_sfx_q_tail].volume = volume;
			g_sfx_q_tail = next;
		}
		unlock_dec();
		sceKernelSignalSema(g_dec_sema, 1);
		return 1;
	}
	/* Fallback if worker thread is not running */
	int frames = 0;
	unsigned step = g_sfx_step;
	int16_t *pcm = decode_ogg(s->path, &frames, &step);
	if (!pcm) {
		__atomic_store_n(&s->failed, 1, __ATOMIC_RELEASE);
		return 0;
	}
	s->frames = frames;
	s->step = step;
	s->pcm_bytes = (size_t)frames * 2u * sizeof(short);
	g_sfx_pcm_bytes += s->pcm_bytes;
	__atomic_store_n(&s->pcm, pcm, __ATOMIC_RELEASE);
	sfx_evict_lru_if_needed(sfx_id);
	return start_sfx_voice(sfx_id, loop, volume);
}

void rf3_audio_stop(const char *key)
{
	sfx_t *s = find_sfx(key);
	if (!s)
		return;
	int idx = (int)(s - g_sfx);
	for (int i = 0; i < MAX_VOICES; i++)
		if (__atomic_load_n(&g_voices[i].sfx, __ATOMIC_ACQUIRE) == idx)
			__atomic_store_n(&g_voices[i].sfx, -1, __ATOMIC_RELEASE);
}

void rf3_audio_stop_all(void)
{
	for (int i = 0; i < MAX_VOICES; i++)
		__atomic_store_n(&g_voices[i].sfx, -1, __ATOMIC_RELEASE);
}

/* P0.3: Non-blocking Core 0 -> Core 2 music command queue + lock-free Core 2 -> Core 1 slot handoff. */
enum { MUSIC_CMD_PLAY = 0, MUSIC_CMD_PUSH = 1, MUSIC_CMD_POP = 2 };
enum { MH_EMPTY = 0, MH_READY = 1 };
enum { MH_ACT_PLAY = 0, MH_ACT_PUSH = 1, MH_ACT_POP = 2, MH_ACT_STOP = 3 };

#define MUSIC_CMD_Q_CAP 16
typedef struct {
	int cmd;
	int volume;
	char path[256];
} music_cmd_t;

static music_cmd_t g_m_cmd_q[MUSIC_CMD_Q_CAP];
static int g_m_cmd_head = 0, g_m_cmd_tail = 0;

static volatile int g_m_handoff = MH_EMPTY;
static int g_m_handoff_act = MH_ACT_STOP;
static int g_m_handoff_vol = 180;

static inline int clamp_vol(int v) { return v < 0 ? 0 : (v > 255 ? 255 : v); }

/* Appends at most max_frames decoded frames into st->chunk using caller-private raw scratch. */
static int music_fill_state(music_state_t *st, short *raw_scratch, int max_frames)
{
	if (!st || !st->open || max_frames <= 0)
		return 0;
	/* Compact once past the half-way mark so the append always has a tail of room. */
	if (st->pos > (unsigned)((MUSIC_CHUNK / 2) << FIXBITS)) {
		int i0 = (int)(st->pos >> FIXBITS);
		int keep = st->frames - i0;
		if (keep < 0)
			keep = 0;
		if (keep > 0)
			memmove(st->chunk, st->chunk + i0 * 2, (size_t)keep * 2 * sizeof(short));
		st->frames = keep;
		st->pos = (unsigned)((int)st->pos - (i0 << FIXBITS));
	}
	int room = MUSIC_CHUNK - st->frames;
	if (room <= 0)
		return 0;
	int want_frames = room < max_frames ? room : max_frames;
	if (want_frames > MUSIC_CHUNK)
		want_frames = MUSIC_CHUNK;
	int ch = st->dec.info.channels > 0 ? st->dec.info.channels : 2;
	if (ch > 2)
		ch = 2;
	size_t want = (size_t)want_frames * (size_t)ch;
	size_t got = 0;
	int rewound = 0;
	while (got < want) {
		size_t r = mp3dec_ex_read(&st->dec, raw_scratch + got, want - got);
		if (r == 0) {
			if (rewound)
				break;
			if (mp3dec_ex_seek(&st->dec, 0) != 0)
				break;
			rewound = 1;
			continue;
		}
		got += r;
	}
	int frames = (int)(got / (size_t)ch);
	short *dst = st->chunk + st->frames * 2;
	if (ch == 2) {
		memcpy(dst, raw_scratch, (size_t)frames * 2u * sizeof(short));
	} else {
		for (int i = 0; i < frames; i++) {
			short s = raw_scratch[i];
			dst[i * 2] = s;
			dst[i * 2 + 1] = s;
		}
	}
	st->frames += frames;
	return frames;
}

/* Prepares a track completely inside slot (called ONLY on Core 2 or when mixer is stopped). */
static int music_prepare_slot(int slot, const char *path, short *raw_scratch)
{
	if (slot < 0 || slot >= 3)
		return 0;
	music_free_slot_direct(slot);
	if (!path || !path[0])
		return 0;
	size_t flen = 0;
	uint8_t *fbuf = (uint8_t *)r4_pak_read(path, &flen);
	if (!fbuf || flen == 0) {
		free(fbuf);
		rf3_audio_log("music: cannot read %s", path);
		return 0;
	}
	music_state_t *st = &g_m_pool[slot];
	if (mp3dec_ex_open_buf(&st->dec, fbuf, flen, MP3D_DO_NOT_SCAN) != 0) {
		free(fbuf);
		rf3_audio_log("music: cannot decode %s", path);
		return 0;
	}
	st->buf = fbuf;
	st->buf_len = flen;
	snprintf(st->path, sizeof st->path, "%s", path);
	st->frames = 0;
	st->pos = 0;
	st->step = rate_to_step(st->dec.info.hz, g_out_rate);
	st->open = 1;
	music_fill_state(st, raw_scratch, MUSIC_LOW);
	return 1;
}

/* Called ONLY by Core 1 (audio_thread) at start of grain: <1us pointer/slot swap, zero I/O, zero free()! */
static void music_apply_handoff(void)
{
	if (__atomic_load_n(&g_m_handoff, __ATOMIC_ACQUIRE) != MH_READY)
		return;
	int act = g_m_handoff_act;
	int vol = clamp_vol(g_m_handoff_vol);
	if (act == MH_ACT_PLAY) {
		music_retire_slot_from_mixer(g_m_active_slot);
		music_retire_slot_from_mixer(g_m_saved_slot);
		g_m_saved_slot = -1;
		g_m_active_slot = g_m_staging_slot;
		g_m_staging_slot = -1;
		g_music_count++;
		__atomic_store_n(&g_music_volume, vol, __ATOMIC_RELEASE);
	} else if (act == MH_ACT_PUSH) {
		if (g_m_active_slot >= 0 && g_m_saved_slot < 0) {
			g_m_saved_slot = g_m_active_slot;
		} else {
			music_retire_slot_from_mixer(g_m_active_slot);
		}
		g_m_active_slot = g_m_staging_slot;
		g_m_staging_slot = -1;
		g_music_count++;
		__atomic_store_n(&g_music_volume, vol, __ATOMIC_RELEASE);
	} else if (act == MH_ACT_POP) {
		if (g_m_saved_slot >= 0) {
			music_retire_slot_from_mixer(g_m_active_slot);
			g_m_active_slot = g_m_saved_slot;
			g_m_saved_slot = -1;
			__atomic_store_n(&g_music_volume, vol, __ATOMIC_RELEASE);
		}
	} else {
		/* MH_ACT_STOP */
		music_retire_slot_from_mixer(g_m_active_slot);
		music_retire_slot_from_mixer(g_m_saved_slot);
		g_m_active_slot = -1;
		g_m_saved_slot = -1;
	}
	__atomic_store_n(&g_m_handoff, MH_EMPTY, __ATOMIC_RELEASE);
}

static void music_post_cmd(int cmd, const char *path, int volume)
{
	if (!__atomic_load_n(&g_running, __ATOMIC_ACQUIRE) || g_dec_sema < 0) {
		/* Direct fallback only when worker threads are not running (e.g. during shutdown). */
		if (cmd == MUSIC_CMD_PLAY && (!path || !path[0])) {
			music_free_slot_direct(g_m_active_slot);
			music_free_slot_direct(g_m_saved_slot);
			g_m_active_slot = -1;
			g_m_saved_slot = -1;
		}
		return;
	}
	lock_dec();
	int next = (g_m_cmd_tail + 1) % MUSIC_CMD_Q_CAP;
	if (next == g_m_cmd_head) {
		/* Queue full: drop oldest pending command so Core 0 NEVER blocks! */
		g_m_cmd_head = (g_m_cmd_head + 1) % MUSIC_CMD_Q_CAP;
	}
	g_m_cmd_q[g_m_cmd_tail].cmd = cmd;
	g_m_cmd_q[g_m_cmd_tail].volume = clamp_vol(volume);
	snprintf(g_m_cmd_q[g_m_cmd_tail].path, sizeof g_m_cmd_q[g_m_cmd_tail].path, "%s", path ? path : "");
	g_m_cmd_tail = next;
	unlock_dec();
	sceKernelSignalSema(g_dec_sema, 1);
}

int rf3_audio_music_play(const char *path, int volume)
{
	if (!path)
		return 0;
	music_post_cmd(MUSIC_CMD_PLAY, path, volume);
	return 1;
}

int rf3_audio_music_push(const char *path, int volume)
{
	if (!path)
		return 0;
	music_post_cmd(MUSIC_CMD_PUSH, path, volume);
	return 1;
}

int rf3_audio_music_pop(int volume)
{
	music_post_cmd(MUSIC_CMD_POP, "", volume);
	return 1;
}

void rf3_audio_music_stop(void) { music_post_cmd(MUSIC_CMD_PLAY, NULL, 0); }

void rf3_audio_speech_stop(void)
{
	__atomic_store_n(&g_speech_active, -1, __ATOMIC_RELEASE);
	lock_dec();
	g_sp_req_path[0] = '\0';
	g_sp_req_seq++;
	unlock_dec();
}

int rf3_audio_speech_play(const char *path, int volume)
{
	if (!path || !path[0])
		return 0;
	__atomic_store_n(&g_speech_active, -1, __ATOMIC_RELEASE);
	/* Queue async speech OGG decode on rf3_audio_dec (returns in <10us, zero frame drop!). */
	if (g_dec_sema >= 0 && __atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
		lock_dec();
		snprintf(g_sp_req_path, sizeof g_sp_req_path, "%s", path);
		g_sp_req_vol = volume < 0 ? 0 : (volume > 255 ? 255 : volume);
		g_sp_req_seq++;
		unlock_dec();
		sceKernelSignalSema(g_dec_sema, 1);
		return 1;
	}
	return 0;
}

static int audio_dec_thread(unsigned int argc, void *argv)
{
	(void)argc;
	(void)argv;
	while (__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
		SceUInt timeout = 250000; /* 250ms periodic wakeup to observe shutdown */
		int wrc = sceKernelWaitSema(g_dec_sema, 1, &timeout);
		if (!__atomic_load_n(&g_running, __ATOMIC_ACQUIRE))
			break;
		if (wrc < 0 && (uint32_t)wrc != 0x80028005u) {
			/* Never busy-spin 100% CPU if kernel/emulator rejects WaitSema! */
			sceKernelDelayThread(16000);
			continue;
		}

		/* Drain all queued music, speech & lazy SFX decode requests (and retired MP3 buffers) */
		for (;;) {
			if (!__atomic_load_n(&g_running, __ATOMIC_ACQUIRE))
				break;
			music_drain_retired();

			music_cmd_t mreq;
			int have_m = 0;
			int m_blocked = 0;
			char sp_path[256] = "";
			int sp_vol = 220;
			uint32_t sp_seq = 0;
			int have_sp = 0;
			sfx_req_t sreq = { -1, 0, 180 };
			int have_sfx = 0;

			lock_dec();
			if (g_m_cmd_head != g_m_cmd_tail) {
				if (__atomic_load_n(&g_m_handoff, __ATOMIC_ACQUIRE) == MH_EMPTY) {
					mreq = g_m_cmd_q[g_m_cmd_head];
					g_m_cmd_head = (g_m_cmd_head + 1) % MUSIC_CMD_Q_CAP;
					have_m = 1;
				} else {
					m_blocked = 1;
				}
			}
			if (!have_m) {
				if (g_sp_req_seq != g_sp_done_seq) {
					snprintf(sp_path, sizeof sp_path, "%s", g_sp_req_path);
					sp_vol = g_sp_req_vol;
					sp_seq = g_sp_req_seq;
					g_sp_done_seq = sp_seq;
					have_sp = 1;
				} else if (g_sfx_q_head != g_sfx_q_tail) {
					sreq = g_sfx_q[g_sfx_q_head];
					g_sfx_q_head = (g_sfx_q_head + 1) % SFX_Q_CAP;
					have_sfx = 1;
				}
			}
			unlock_dec();

			if (!have_m && !have_sp && !have_sfx) {
				if (m_blocked) {
					/* Wait briefly for Core 1's 11.6ms grain to consume prior handoff */
					sceKernelDelayThread(4000);
					continue;
				}
				break;
			}

			if (have_m) {
				if (mreq.cmd == MUSIC_CMD_POP) {
					g_m_handoff_act = MH_ACT_POP;
					g_m_handoff_vol = mreq.volume;
					__atomic_store_n(&g_m_handoff, MH_READY, __ATOMIC_RELEASE);
				} else if (!mreq.path[0]) {
					g_m_handoff_act = MH_ACT_STOP;
					g_m_handoff_vol = 0;
					__atomic_store_n(&g_m_handoff, MH_READY, __ATOMIC_RELEASE);
				} else {
					/* Pick the 1 free slot out of 3 not held by Core 1 (active/saved). */
					int free_slot = -1;
					for (int s = 0; s < 3; s++) {
						if (s != g_m_active_slot && s != g_m_saved_slot) { free_slot = s; break; }
					}
					if (free_slot >= 0 && music_prepare_slot(free_slot, mreq.path, g_music_raw_dec)) {
						g_m_staging_slot = free_slot;
						g_m_handoff_act = (mreq.cmd == MUSIC_CMD_PUSH) ? MH_ACT_PUSH : MH_ACT_PLAY;
						g_m_handoff_vol = mreq.volume;
						__atomic_store_n(&g_m_handoff, MH_READY, __ATOMIC_RELEASE);
					}
				}
				continue;
			}

			if (have_sp && sp_path[0]) {
				int frames = 0;
				unsigned step = g_sfx_step;
				int16_t *pcm = decode_ogg(sp_path, &frames, &step);
				if (pcm && frames >= 2) {
					lock_dec();
					int stale = (g_sp_req_seq != sp_seq) || !__atomic_load_n(&g_running, __ATOMIC_ACQUIRE);
					unlock_dec();
					if (stale) {
						free(pcm);
					} else {
						int slot = g_speech_next & 1;
						g_speech_next ^= 1;
						int waited = 0;
						while (__atomic_load_n(&g_running, __ATOMIC_ACQUIRE) &&
						       __atomic_load_n(&g_speech_ack, __ATOMIC_ACQUIRE) == slot && waited < 40) {
							sceKernelDelayThread(1000);
							waited++;
						}
						free(g_speech[slot].pcm);
						g_speech[slot].pcm = pcm;
						g_speech[slot].frames = frames;
						g_speech[slot].step = step;
						g_speech[slot].pos = 0;
						g_speech[slot].volume = sp_vol;
						__atomic_store_n(&g_speech_active, slot, __ATOMIC_RELEASE);
						g_play_count++;
					}
				} else {
					free(pcm);
				}
			} else if (have_sfx && sreq.sfx_id >= 0 && sreq.sfx_id < g_sfx_count) {
				sfx_t *s = &g_sfx[sreq.sfx_id];
				if (!__atomic_load_n(&s->pcm, __ATOMIC_ACQUIRE) && !__atomic_load_n(&s->failed, __ATOMIC_ACQUIRE)) {
					int frames = 0;
					unsigned step = g_sfx_step;
					int16_t *pcm = decode_ogg(s->path, &frames, &step);
					if (pcm && frames >= 2) {
						s->frames = frames;
						s->step = step;
						s->pcm_bytes = (size_t)frames * 2u * sizeof(short);
						g_sfx_pcm_bytes += s->pcm_bytes;
						__atomic_store_n(&s->pcm, pcm, __ATOMIC_RELEASE);
						sfx_evict_lru_if_needed(sreq.sfx_id);
					} else {
						free(pcm);
						__atomic_store_n(&s->failed, 1, __ATOMIC_RELEASE);
					}
				}
				if (__atomic_load_n(&s->pcm, __ATOMIC_ACQUIRE) && __atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
					start_sfx_voice(sreq.sfx_id, sreq.loop, sreq.volume);
				}
			}
		}
	}
	return sceKernelExitDeleteThread(0);
}

void rf3_audio_music_set_volume(int volume)
{
	__atomic_store_n(&g_music_volume, volume < 0 ? 0 : (volume > 255 ? 255 : volume), __ATOMIC_RELEASE);
}

/* --- Procedural Weather Ambience (100% integer-only DSP, zero divides on Cortex-A9) --- */
static int g_wx_rain_target = 0;
static int g_wx_wind_target = 0;
static int g_wx_thunder_req = 0;
static int g_wx_rain_cur = 0;
static int g_wx_wind_cur = 0;
static uint32_t g_wx_rng_l = 0x2468ace1u;
static uint32_t g_wx_rng_r = 0x9e3779b9u;
static int g_wx_rlp_l = 0, g_wx_rlp_r = 0;
static int g_wx_rdc_l = 0, g_wx_rdc_r = 0;
static int g_wx_wlp1_l = 0, g_wx_wlp2_l = 0;
static int g_wx_wlp1_r = 0, g_wx_wlp2_r = 0;
static uint32_t g_wx_wind_lfo = 0;
static int g_wx_th_env = 0;
static int g_wx_th_crack = 0;
static int g_wx_th_echo_delay = 0;
static int g_wx_th_lp1 = 0, g_wx_th_lp2 = 0;

void rf3_audio_weather(int rain_vol, int wind_vol, int thunder_trigger)
{
	if (rain_vol < 0) rain_vol = 0;
	if (rain_vol > 255) rain_vol = 255;
	if (wind_vol < 0) wind_vol = 0;
	if (wind_vol > 255) wind_vol = 255;
	__atomic_store_n(&g_wx_rain_target, rain_vol, __ATOMIC_RELEASE);
	__atomic_store_n(&g_wx_wind_target, wind_vol, __ATOMIC_RELEASE);
	if (thunder_trigger > 0)
		__atomic_store_n(&g_wx_thunder_req, thunder_trigger > 255 ? 255 : thunder_trigger, __ATOMIC_RELEASE);
}

static inline int clamp16(int v) { return v > 32767 ? 32767 : (v < -32768 ? -32768 : v); }

static void mix_weather_grain(int *acc, int frames)
{
	int rt = __atomic_load_n(&g_wx_rain_target, __ATOMIC_ACQUIRE);
	int wt = __atomic_load_n(&g_wx_wind_target, __ATOMIC_ACQUIRE);
	int treq = __atomic_exchange_n(&g_wx_thunder_req, 0, __ATOMIC_ACQ_REL);
	if (treq > 0) {
		g_wx_th_env = treq * 128; /* 0..32640 */
		g_wx_th_crack = treq * 96;
		g_wx_th_echo_delay = 24000; /* ~0.55s rolling secondary rumble */
	}
	if (g_wx_rain_cur == 0 && rt == 0 && g_wx_wind_cur == 0 && wt == 0 && g_wx_th_env <= 0 && g_wx_th_echo_delay <= 0)
		return;

	/* Smooth 11.6ms per-grain gain slew (zero clicks on scene/menu switches) */
	if (g_wx_rain_cur < rt) {
		g_wx_rain_cur += 6;
		if (g_wx_rain_cur > rt) g_wx_rain_cur = rt;
	} else if (g_wx_rain_cur > rt) {
		g_wx_rain_cur -= 8;
		if (g_wx_rain_cur < rt) g_wx_rain_cur = rt;
	}
	if (g_wx_wind_cur < wt) {
		g_wx_wind_cur += 4;
		if (g_wx_wind_cur > wt) g_wx_wind_cur = wt;
	} else if (g_wx_wind_cur > wt) {
		g_wx_wind_cur -= 6;
		if (g_wx_wind_cur < wt) g_wx_wind_cur = wt;
	}

	uint32_t sl = g_wx_rng_l;
	uint32_t sr = g_wx_rng_r;
	int rlp_l = g_wx_rlp_l, rlp_r = g_wx_rlp_r;
	int rdc_l = g_wx_rdc_l, rdc_r = g_wx_rdc_r;
	int w1_l = g_wx_wlp1_l, w2_l = g_wx_wlp2_l;
	int w1_r = g_wx_wlp1_r, w2_r = g_wx_wlp2_r;
	uint32_t lfo = g_wx_wind_lfo;
	int th_env = g_wx_th_env;
	int th_crack = g_wx_th_crack;
	int th_echo = g_wx_th_echo_delay;
	int t1 = g_wx_th_lp1, t2 = g_wx_th_lp2;
	const int rg = g_wx_rain_cur;
	const int wg = g_wx_wind_cur;

	for (int i = 0; i < frames; i++) {
		/* Stereo decorrelated xorshift32 white noise [-16384..16383] */
		sl ^= sl << 13; sl ^= sl >> 17; sl ^= sl << 5;
		sr ^= sr << 13; sr ^= sr >> 17; sr ^= sr << 5;
		const int nl = (int)((int32_t)sl >> 17);
		const int nr = (int)((int32_t)sr >> 17);
		int acc_l = 0;
		int acc_r = 0;

		/* 1. Soft band-shaped stereo rain hiss (~300Hz..3.2kHz) */
		if (rg > 0) {
			rlp_l += (nl - rlp_l) >> 2;
			rlp_r += (nr - rlp_r) >> 2;
			rdc_l += (rlp_l - rdc_l) >> 5;
			rdc_r += (rlp_r - rdc_r) >> 5;
			acc_l += ((rlp_l - rdc_l) * rg) >> 10;
			acc_r += ((rlp_r - rdc_r) * rg) >> 10;
		}

		/* 2. Slow-LFO gusty wind howl (~140..560Hz 2-pole lowpass) */
		if (wg > 0) {
			lfo++;
			int tri = (int)((lfo >> 9) & 511u);
			if (tri > 255) tri = 511 - tri; /* 0..255, ~6.0s gust cycle */
			int mod_g = (wg * (112 + (tri >> 1))) >> 8;
			int coeff = 18 + (tri >> 3); /* 18..50 out of 256 */
			w1_l += ((nl - w1_l) * coeff) >> 8;
			w2_l += ((w1_l - w2_l) * coeff) >> 8;
			w1_r += ((nr - w1_r) * coeff) >> 8;
			w2_r += ((w1_r - w2_r) * coeff) >> 8;
			acc_l += (w2_l * mod_g) >> 9;
			acc_r += (w2_r * mod_g) >> 9;
		}

		/* 3. Rolling thunder sub-bass rumble + crisp lightning crack + distant echo */
		if (th_echo > 0) {
			th_echo--;
			if (th_echo == 0) {
				int swell = 14000;
				if (th_env < swell) th_env = swell;
			}
		}
		if (th_env > 0) {
			int mono_n = (nl + nr) >> 1;
			t1 += (mono_n - t1) >> 5;
			t2 += (t1 - t2) >> 6;
			int rum = (t2 * (th_env >> 7)) >> 6;
			if (th_crack > 0) {
				rum += (mono_n * (th_crack >> 8)) >> 8;
				th_crack -= (th_crack >> 11) + 4;
				if (th_crack < 0) th_crack = 0;
			}
			acc_l += rum;
			acc_r += rum;
			th_env -= (th_env >> 15) + 1;
			if (th_env < 0) th_env = 0;
		}

		acc[i * 2] += acc_l;
		acc[i * 2 + 1] += acc_r;
	}

	g_wx_rng_l = sl;
	g_wx_rng_r = sr;
	g_wx_rlp_l = rlp_l; g_wx_rlp_r = rlp_r;
	g_wx_rdc_l = rdc_l; g_wx_rdc_r = rdc_r;
	g_wx_wlp1_l = w1_l; g_wx_wlp2_l = w2_l;
	g_wx_wlp1_r = w1_r; g_wx_wlp2_r = w2_r;
	g_wx_wind_lfo = lfo;
	g_wx_th_env = th_env;
	g_wx_th_crack = th_crack;
	g_wx_th_echo_delay = th_echo;
	g_wx_th_lp1 = t1;
	g_wx_th_lp2 = t2;
}

/* 32-bit stack accumulator fuses all voices + music + weather with a single final clamp & peak scan! */
static int mix_grain(short *out, int frames)
{
	int acc[GRAIN * 2];
	memset(acc, 0, (size_t)frames * 2u * sizeof(int));
	for (int v = 0; v < MAX_VOICES; v++) {
		voice_t *vo = &g_voices[v];
		int sfx_idx = __atomic_load_n(&vo->sfx, __ATOMIC_ACQUIRE);
		if (sfx_idx < 0 || sfx_idx >= g_sfx_count)
			continue;
		sfx_t *s = &g_sfx[sfx_idx];
		const short *pcm = __atomic_load_n(&s->pcm, __ATOMIC_ACQUIRE);
		if (!pcm || s->frames < 2) {
			__atomic_store_n(&vo->sfx, -1, __ATOMIC_RELEASE);
			continue;
		}
		const int vol = vo->volume;
		const unsigned step = s->step;
		unsigned pos = vo->pos;
		for (int i = 0; i < frames; i++) {
			unsigned i0 = pos >> FIXBITS;
			if ((int)i0 >= s->frames - 1) {
				if (vo->loop) {
					pos = 0;
					i0 = 0;
				} else {
					__atomic_store_n(&vo->sfx, -1, __ATOMIC_RELEASE);
					break;
				}
			}
			const unsigned fr = pos & (FIXONE - 1);
			const short *p = pcm + (int)i0 * 2;
			const int sl = ((int)p[0] * (int)(FIXONE - fr) + (int)p[2] * (int)fr) >> FIXBITS;
			const int sr = ((int)p[1] * (int)(FIXONE - fr) + (int)p[3] * (int)fr) >> FIXBITS;
			acc[i * 2] += (sl * vol) >> 8;
			acc[i * 2 + 1] += (sr * vol) >> 8;
			pos += step;
		}
		vo->pos = pos;
	}
	int sp_idx = __atomic_load_n(&g_speech_active, __ATOMIC_ACQUIRE);
	__atomic_store_n(&g_speech_ack, sp_idx, __ATOMIC_RELEASE);
	if (sp_idx >= 0 && sp_idx < 2) {
		speech_slot_t *sp = &g_speech[sp_idx];
		if (sp->pcm && sp->frames >= 2 && sp->volume > 0) {
			const int vol = sp->volume;
			const unsigned step = sp->step;
			unsigned pos = sp->pos;
			for (int i = 0; i < frames; i++) {
				unsigned i0 = pos >> FIXBITS;
				if ((int)i0 >= sp->frames - 1) {
					__atomic_store_n(&g_speech_active, -1, __ATOMIC_RELEASE);
					break;
				}
				const unsigned fr = pos & (FIXONE - 1);
				const short *p = sp->pcm + (int)i0 * 2;
				const int sl = ((int)p[0] * (int)(FIXONE - fr) + (int)p[2] * (int)fr) >> FIXBITS;
				const int sr = ((int)p[1] * (int)(FIXONE - fr) + (int)p[3] * (int)fr) >> FIXBITS;
				acc[i * 2] += (sl * vol) >> 8;
				acc[i * 2 + 1] += (sr * vol) >> 8;
				pos += step;
			}
			sp->pos = pos;
		}
	}
	int mvol = __atomic_load_n(&g_music_volume, __ATOMIC_ACQUIRE);
	if (g_m_active_slot >= 0 && mvol > 0) {
		music_state_t *mst = &g_m_pool[g_m_active_slot];
		if (mst->open) {
			const int vol = mvol;
			for (int i = 0; i < frames; i++) {
				unsigned i0 = mst->pos >> FIXBITS;
				if ((int)i0 >= mst->frames - 1) {
					if (music_fill_state(mst, g_music_raw, MUSIC_STEP) <= 0)
						break;
					i0 = mst->pos >> FIXBITS;
					if ((int)i0 >= mst->frames - 1)
						break;
				}
				const unsigned fr = mst->pos & (FIXONE - 1);
				const short *p = mst->chunk + (int)i0 * 2;
				const int ml = ((int)p[0] * (int)(FIXONE - fr) + (int)p[2] * (int)fr) >> FIXBITS;
				const int mr = ((int)p[1] * (int)(FIXONE - fr) + (int)p[3] * (int)fr) >> FIXBITS;
				acc[i * 2] += (ml * vol) >> 8;
				acc[i * 2 + 1] += (mr * vol) >> 8;
				mst->pos += mst->step;
			}
		}
	}
	mix_weather_grain(acc, frames);
	int peak = 0;
	const int n = frames * 2;
	for (int i = 0; i < n; i++) {
		int s = clamp16(acc[i]);
		out[i] = (short)s;
		int a = s < 0 ? -s : s;
		if (a > peak) peak = a;
	}
	return peak;
}

static int audio_thread(unsigned int argc, void *argv)
{
	(void)argc;
	(void)argv;
	/* One grain in microseconds; anything longer than this is a missed deadline. */
	const unsigned grain_us = (unsigned)((GRAIN * 1000000ull) / (unsigned)g_out_rate);
	while (__atomic_load_n(&g_running, __ATOMIC_ACQUIRE)) {
		unsigned t0 = (unsigned)sceKernelGetSystemTimeWide();
		music_apply_handoff();
		/* Top the ring up every grain, so decoding is spread instead of bursting once per
		 * chunk (that burst is what made the device buzz). */
		if (g_m_active_slot >= 0 && __atomic_load_n(&g_music_volume, __ATOMIC_ACQUIRE) > 0) {
			music_state_t *mst = &g_m_pool[g_m_active_slot];
			if (mst->open && mst->frames - (int)(mst->pos >> FIXBITS) < MUSIC_LOW)
				music_fill_state(mst, g_music_raw, MUSIC_STEP);
		}
		short *buf = g_mix[g_mix_idx];
		int grain_peak = mix_grain(buf, GRAIN);
		if (grain_peak > g_peak)
			g_peak = grain_peak;
		/* Only OUR work counts against the deadline: sceAudioOutOutput blocks on purpose (that is
		 * how the port paces the thread), so charging its wait time would report every grain
		 * late. */
		unsigned dt = (unsigned)sceKernelGetSystemTimeWide() - t0;
		if (dt > g_grain_max_us)
			g_grain_max_us = dt;
		if (dt > grain_us)
			g_grain_late++;
		int rc = sceAudioOutOutput(g_port, buf);
		if (rc < 0) {
			g_out_errors++;
			if (!g_last_out_error)
				g_last_out_error = "sceAudioOutOutput";
			/* M87: Prevent 100% CPU spin storm when output fails (e.g. during suspend). */
			sceKernelDelayThread(grain_us);
		}
		g_grain_count++;
		g_mix_idx ^= 1;
	}
	return sceKernelExitDeleteThread(0);
}

int rf3_audio_init(void)
{
	for (int i = 0; i < MAX_VOICES; i++)
		g_voices[i].sfx = -1;
	g_out_rate = SAMPLE_RATE;
	g_port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_MAIN, GRAIN, g_out_rate,
	                             SCE_AUDIO_OUT_MODE_STEREO);
	if (g_port < 0) {
		/* Vita3K only accepts 48 kHz; real hardware takes 44.1k and this branch never runs. */
		g_out_rate = OUT_RATE_ALT;
		g_port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_MAIN, GRAIN, g_out_rate,
		                             SCE_AUDIO_OUT_MODE_STEREO);
	}
	if (g_port < 0) {
		rf3_audio_log("audio: sceAudioOutOpenPort failed 0x%08x", g_port);
		return -1;
	}
	g_sfx_step = rate_to_step(SAMPLE_RATE, g_out_rate);
	rf3_audio_log("audio: port open, %d Hz out (source 44100)", g_out_rate);
	__atomic_store_n(&g_running, 1, __ATOMIC_RELEASE);
	/* M87/P0: Pin high-priority audio mixer (0x50) exclusively to User Core 1 so its 86 Hz wakeups
	 * NEVER preempt Core 0's QuickJS-ng + GXM render loop or thrash Core 0's L1 cache.
	 * Stack raised 32 KiB -> 64 KiB because mp3dec_decode_frame alone uses ~18.3 KiB of stack. */
	static const int prio_ladder[] = { 0x50, 0x100000E0, 0x10000100 };
	static const int mix_masks[] = { SCE_KERNEL_CPU_MASK_USER_1, 0 };
	for (unsigned m = 0; m < 2 && g_thread < 0; m++) {
		for (unsigned i = 0; i < sizeof prio_ladder / sizeof prio_ladder[0]; i++) {
			g_thread = sceKernelCreateThread("rf3_audio", audio_thread, prio_ladder[i], 0x10000, 0, mix_masks[m], NULL);
			if (g_thread >= 0) {
				if (i || m)
					rf3_audio_log("audio: thread fallback prio=0x%08x mask=0x%x", prio_ladder[i] | 0u, mix_masks[m]);
				break;
			}
			rf3_audio_log("audio: thread priority 0x%08x mask=0x%x rejected 0x%08x", prio_ladder[i] | 0u, mix_masks[m], g_thread);
		}
	}
	if (g_thread < 0) {
		rf3_audio_log("audio: thread create failed 0x%08x", g_thread);
		__atomic_store_n(&g_running, 0, __ATOMIC_RELEASE);
		return -1;
	}
	sceKernelStartThread(g_thread, 0, NULL);
	/* Native PS Vita LwMutexes (zero pthread-embedded TLS overhead inside raw kernel threads!). */
	if (sceKernelCreateLwMutex(&g_dec_mtx, "rf3_dec_mtx", 0, 0, NULL) >= 0 &&
	    sceKernelCreateLwMutex(&g_voice_mtx, "rf3_vox_mtx", 0, 0, NULL) >= 0) {
		g_mtx_ready = 1;
		/* Background OGG decoder thread pinned to User Core 2 (zero contention with Core 0 render & Core 1 mixer!). */
		g_dec_sema = sceKernelCreateSema("rf3_adec_sem", 0, 0, 64, NULL);
		if (g_dec_sema >= 0) {
			static const int dec_prio[] = { 0x70, 0x10000100 };
			static const int dec_masks[] = { SCE_KERNEL_CPU_MASK_USER_2, 0 };
			for (unsigned m = 0; m < 2 && g_dec_thread < 0; m++) {
				for (unsigned i = 0; i < sizeof dec_prio / sizeof dec_prio[0]; i++) {
					g_dec_thread = sceKernelCreateThread("rf3_audio_dec", audio_dec_thread, dec_prio[i], 0x10000, 0, dec_masks[m], NULL);
					if (g_dec_thread >= 0) break;
				}
			}
			if (g_dec_thread >= 0) {
				sceKernelStartThread(g_dec_thread, 0, NULL);
			} else {
				sceKernelDeleteSema(g_dec_sema);
				g_dec_sema = -1;
			}
		}
	}
	return 0;
}

void rf3_audio_shutdown(void)
{
	__atomic_store_n(&g_running, 0, __ATOMIC_RELEASE);
	if (g_dec_sema >= 0)
		sceKernelSignalSema(g_dec_sema, 1);
	int thread_stopped = 1;
	if (g_dec_thread >= 0) {
		SceUInt timeout = 500000;
		int wrc = sceKernelWaitThreadEnd(g_dec_thread, NULL, &timeout);
		if (wrc == (int)0x80028005)
			thread_stopped = 0;
		g_dec_thread = -1;
	}
	if (g_dec_sema >= 0) {
		sceKernelDeleteSema(g_dec_sema);
		g_dec_sema = -1;
	}
	if (g_thread >= 0) {
		SceUInt timeout = 500000; /* 500 ms bounded wait so a stalled driver never hangs exit */
		int wrc = sceKernelWaitThreadEnd(g_thread, NULL, &timeout);
		if (wrc == (int)0x80028005)
			thread_stopped = 0;
		g_thread = -1;
	}
	if (thread_stopped) {
		rf3_audio_music_stop();
		if (g_port >= 0) {
			sceAudioOutReleasePort(g_port);
			g_port = -1;
		}
		sfx_drain_deferred_frees(1);
		for (int i = 0; i < g_sfx_count; i++) {
			free(g_sfx[i].pcm);
			g_sfx[i].pcm = NULL;
			g_sfx[i].pcm_bytes = 0;
		}
		g_sfx_pcm_bytes = 0;
		for (int i = 0; i < 2; i++) {
			free(g_speech[i].pcm);
			g_speech[i].pcm = NULL;
		}
		for (int s = 0; s < 3; s++)
			music_free_slot_direct(s);
		g_m_active_slot = -1;
		g_m_saved_slot = -1;
		g_m_staging_slot = -1;
		music_drain_retired();
		if (g_mtx_ready) {
			sceKernelDeleteLwMutex(&g_voice_mtx);
			sceKernelDeleteLwMutex(&g_dec_mtx);
			g_mtx_ready = 0;
		}
	}
	rf3_audio_log("audio: final grains=%d late=%d max=%.2fms out_err=%d", g_grain_count,
	              g_grain_late, (double)g_grain_max_us / 1000.0, g_out_errors);
}

int rf3_audio_play_count(void) { return g_play_count; }

int rf3_audio_peak(void)
{
	int p = g_peak;
	g_peak = 0;
	return p;
}
int rf3_audio_key_count(void) { return g_sfx_count; }
int rf3_audio_music_count(void) { return g_music_count; }

int rf3_audio_voice_count(void)
{
	int n = 0;
	for (int i = 0; i < MAX_VOICES; i++)
		if (__atomic_load_n(&g_voices[i].sfx, __ATOMIC_ACQUIRE) >= 0)
			n++;
	return n;
}

int rf3_audio_late_grains(void) { return g_grain_late; }
int rf3_audio_out_errors(void) { return g_out_errors; }
