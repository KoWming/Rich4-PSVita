// r4_tex_worker.c -- Dedicated background texture decode worker thread (PS Vita Core 1/2 + Desktop pthread).
#include "r4_tex_worker.h"
#include "r4_img.h"
#include "r4_pak.h"
#include "rf3_runtime.h"

#include <stdlib.h>
#include <string.h>

#ifdef __vita__
#include <psp2/kernel/sysmem.h>
#include <psp2/kernel/threadmgr.h>
#else
#include <pthread.h>
#endif

#define URGENT_CAP 64
#define BG_CAP 128
#define READY_CAP 8
#define READY_LIMIT 5 /* Max 5 decoded RGBA buffers (~16-20 MiB) in flight simultaneously */

typedef struct {
	char path[192];
	int linear;
	int pinned;
} tex_job_t;

static struct {
	int ready;
	volatile int stop;

	tex_job_t urgent[URGENT_CAP];
	int u_head, u_tail, u_count;

	tex_job_t bg[BG_CAP];
	int b_head, b_tail, b_count;

	r4_ready_tex_t done[READY_CAP];
	int d_head, d_tail, d_count;
	int waiting; /* guarded by W.mtx: avoids redundant sceKernelSignalSema when worker is busy */

	char inflight[192];

#ifdef __vita__
	SceKernelLwMutexWork mtx;
	SceUID sema;
	SceUID thid;
#else
	pthread_mutex_t mtx;
	pthread_cond_t cv;
	pthread_t thr;
#endif
} W;

static void w_lock(void)
{
#ifdef __vita__
	sceKernelLockLwMutex(&W.mtx, 1, NULL);
#else
	pthread_mutex_lock(&W.mtx);
#endif
}

static void w_unlock(void)
{
#ifdef __vita__
	sceKernelUnlockLwMutex(&W.mtx, 1);
#else
	pthread_mutex_unlock(&W.mtx);
#endif
}

static void w_signal(void)
{
#ifdef __vita__
	if (W.waiting) {
		W.waiting = 0;
		sceKernelSignalSema(W.sema, 1);
	}
#else
	pthread_cond_signal(&W.cv);
#endif
}

void r4_ready_tex_discard(r4_ready_tex_t *t)
{
	if (!t) return;
#ifdef __vita__
	if (t->uid >= 0) {
		sceKernelFreeMemBlock((SceUID)t->uid);
		t->uid = -1;
		t->datap = NULL;
		t->alloc_size = 0;
	}
#endif
	free(t->px);
	t->px = NULL;
}

#ifdef __vita__
static int vita_pack_linear_memblock(const uint8_t *src, int w, int h, int bpp,
                                     int32_t *out_uid, void **out_datap,
                                     size_t *out_alloc, size_t *out_raw)
{
	if (!src || w <= 0 || h <= 0 || w > 4096 || h > 4096 || (bpp != 2 && bpp != 4))
		return 0;
	unsigned int aligned_w = ((unsigned int)w + 7u) & ~7u;
	unsigned int stride = aligned_w * (unsigned int)bpp;
	unsigned int row_bytes = (unsigned int)w * (unsigned int)bpp;
	size_t raw_size = (size_t)stride * (size_t)h;
	size_t alloc_size = (raw_size + 4095u) & ~(size_t)4095u;
	SceUID uid = sceKernelAllocMemBlock("r4_img_tex", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW,
	                                    (SceSize)alloc_size, NULL);
	if (uid < 0) return 0;
	void *datap = NULL;
	if (sceKernelGetMemBlockBase(uid, &datap) < 0 || !datap) {
		sceKernelFreeMemBlock(uid);
		return 0;
	}
	uint8_t *dst_base = (uint8_t *)datap;
	if (stride == row_bytes) {
		memcpy(dst_base, src, raw_size);
	} else {
		unsigned int pad_bytes = stride - row_bytes;
		for (int y = 0; y < h; y++) {
			uint8_t *row = dst_base + (size_t)y * stride;
			const uint8_t *srow = src + (size_t)y * row_bytes;
			memcpy(row, srow, row_bytes);
			if (bpp == 4) {
				const uint8_t *edge = row + row_bytes - 4u;
				uint8_t *p = row + row_bytes;
				unsigned int rem = pad_bytes;
				while (rem >= 4u) {
					p[0] = edge[0]; p[1] = edge[1]; p[2] = edge[2]; p[3] = edge[3];
					p += 4;
					rem -= 4u;
				}
			} else {
				uint16_t edge;
				memcpy(&edge, row + row_bytes - 2u, 2u);
				uint16_t *p = (uint16_t *)(row + row_bytes);
				unsigned int rem = pad_bytes / 2u;
				while (rem-- > 0u) *p++ = edge;
			}
		}
	}
	*out_uid = (int32_t)uid;
	*out_datap = datap;
	*out_alloc = alloc_size;
	*out_raw = (size_t)w * (size_t)h * (size_t)bpp;
	return 1;
}
#endif

static int path_in_locked(const char *path, int promote_urgent, int pinned)
{
	if (W.inflight[0] && !strcmp(W.inflight, path))
		return 1;
	for (int i = 0; i < W.d_count; i++) {
		int idx = (W.d_head + i) % READY_CAP;
		if (!strcmp(W.done[idx].path, path)) {
			if (pinned) W.done[idx].pinned = 1;
			return 1;
		}
	}
	for (int i = 0; i < W.u_count; i++) {
		int idx = (W.u_head + i) % URGENT_CAP;
		if (!strcmp(W.urgent[idx].path, path)) {
			if (pinned) W.urgent[idx].pinned = 1;
			return 1;
		}
	}
	for (int i = 0; i < W.b_count; i++) {
		int idx = (W.b_head + i) % BG_CAP;
		if (!strcmp(W.bg[idx].path, path)) {
			if (pinned) W.bg[idx].pinned = 1;
			if (promote_urgent && W.u_count < URGENT_CAP) {
				tex_job_t j = W.bg[idx];
				W.urgent[W.u_tail] = j;
				W.u_tail = (W.u_tail + 1) % URGENT_CAP;
				W.u_count++;
				/* Mark bg slot empty so worker skips it cleanly */
				W.bg[idx].path[0] = '\0';
			}
			return 1;
		}
	}
	return 0;
}

static void worker_loop(void)
{
	/* Persistent compressed-file read buffer: eliminates malloc/free & __malloc_lock contention with QuickJS! */
	uint8_t *raw_scratch = NULL;
	size_t raw_cap = 0;

	for (;;) {
		tex_job_t job;
		int have = 0;

		w_lock();
		for (;;) {
			if (W.stop) {
				w_unlock();
				free(raw_scratch);
				return;
			}
			if (W.d_count < READY_LIMIT) {
				while (W.u_count > 0) {
					job = W.urgent[W.u_head];
					W.u_head = (W.u_head + 1) % URGENT_CAP;
					W.u_count--;
					if (job.path[0]) {
						have = 1;
						break;
					}
				}
				if (!have) {
					while (W.b_count > 0) {
						job = W.bg[W.b_head];
						W.b_head = (W.b_head + 1) % BG_CAP;
						W.b_count--;
						if (job.path[0]) {
							have = 1;
							break;
						}
					}
				}
				if (have) {
					memcpy(W.inflight, job.path, sizeof W.inflight);
					break;
				}
			}
#ifdef __vita__
			W.waiting = 1;
			w_unlock();
			SceUInt timeout = 250000;
			sceKernelWaitSema(W.sema, 1, &timeout);
			w_lock();
			W.waiting = 0;
#else
			pthread_cond_wait(&W.cv, &W.mtx);
#endif
		}
		w_unlock();

		/* Decode completely off the main thread (PAK I/O into reusable scratch + NEON/LZ4 + zero-copy Vita memblock!). */
		size_t raw_len = 0;
		int read_ok = r4_pak_read_into(job.path, &raw_scratch, &raw_cap, &raw_len) != NULL;
		int w = 0, h = 0, pw = 0, ph = 0, fmt = R4_IMG_RGBA8888;
		uint8_t *px = NULL;
		int32_t uid = -1;
		void *datap = NULL;
		size_t alloc_size = 0, raw_size = 0;

		if (read_ok && raw_scratch && raw_len > 0) {
#ifdef __vita__
			if (raw_len >= sizeof(r4t_hdr_t) &&
			    raw_scratch[0] == 'R' && raw_scratch[1] == '4' &&
			    raw_scratch[2] == 'T' && raw_scratch[3] == 'X') {
				r4t_hdr_t hdr;
				if (r4_decode_r4tx_hdr(raw_scratch, raw_len, &hdr)) {
					size_t asz = ((size_t)hdr.raw_size + 4095u) & ~(size_t)4095u;
					SceUID m = sceKernelAllocMemBlock("r4_bc_tex", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW,
					                                  (SceSize)asz, NULL);
					if (m >= 0) {
						void *base = NULL;
						if (sceKernelGetMemBlockBase(m, &base) >= 0 && base &&
						    r4_decode_r4tx_payload(raw_scratch, raw_len, &hdr, (uint8_t *)base)) {
							uid = (int32_t)m;
							datap = base;
							alloc_size = asz;
							raw_size = (size_t)hdr.raw_size;
							w = (int)hdr.w;
							h = (int)hdr.h;
							pw = (int)hdr.pw;
							ph = (int)hdr.ph;
							fmt = (int)hdr.fmt;
						} else {
							sceKernelFreeMemBlock(m);
						}
					}
				}
			}
			if (uid < 0) {
				px = r4_decode_image_ex(raw_scratch, raw_len, job.path, 1, &w, &h, &fmt);
				if (px && w > 0 && h > 0 && (fmt == R4_IMG_RGB565 || fmt == R4_IMG_RGBA8888)) {
					int bpp = (fmt == R4_IMG_RGB565) ? 2 : 4;
					if (vita_pack_linear_memblock(px, w, h, bpp, &uid, &datap, &alloc_size, &raw_size)) {
						free(px);
						px = NULL;
					}
				}
			}
#else
			px = r4_decode_image_ex(raw_scratch, raw_len, job.path, 1, &w, &h, &fmt);
#endif
		}

		r4_ready_tex_t item;
		memset(&item, 0, sizeof item);
		memcpy(item.path, job.path, sizeof item.path);
		item.px = px;
		item.uid = uid;
		item.datap = datap;
		item.alloc_size = alloc_size;
		item.raw_size = raw_size;
		item.w = w;
		item.h = h;
		item.pw = pw;
		item.ph = ph;
		item.linear = job.linear;
		item.pinned = job.pinned;
		item.fmt = fmt;

		w_lock();
		W.inflight[0] = '\0';
		if (W.stop || W.d_count >= READY_CAP) {
			w_unlock();
			r4_ready_tex_discard(&item);
		} else {
			W.done[W.d_tail] = item;
			W.d_tail = (W.d_tail + 1) % READY_CAP;
			__atomic_store_n(&W.d_count, W.d_count + 1, __ATOMIC_RELEASE);
			w_unlock();
		}
	}
}

#ifdef __vita__
static int vita_worker_entry(SceSize args, void *argp)
{
	(void)args;
	(void)argp;
	worker_loop();
	return 0;
}
#else
static void *posix_worker_entry(void *argp)
{
	(void)argp;
	worker_loop();
	return NULL;
}
#endif

void r4_tex_worker_init(void)
{
	if (W.ready)
		return;
	memset(&W, 0, sizeof W);
#ifdef __vita__
	W.sema = -1;
	W.thid = -1;
	if (sceKernelCreateLwMutex(&W.mtx, "r4_tex_mtx", 0, 0, NULL) < 0)
		return;
	W.sema = sceKernelCreateSema("r4_tex_sem", 0, 0, 256, NULL);
	if (W.sema < 0) {
		sceKernelDeleteLwMutex(&W.mtx);
		return;
	}
	/* Pin heavy JPEG/PNG decoding strictly to User Core 2 (isolated from Core 0 render & Core 1 audio mixer!). */
	static const int prios[] = { 0x72, 0x10000100 };
	static const int masks[] = { SCE_KERNEL_CPU_MASK_USER_2, SCE_KERNEL_CPU_MASK_USER_1 | SCE_KERNEL_CPU_MASK_USER_2, 0 };
	for (unsigned m = 0; m < 3 && W.thid < 0; m++) {
		for (unsigned i = 0; i < 2 && W.thid < 0; i++) {
			W.thid = sceKernelCreateThread("r4_tex_dec", vita_worker_entry, prios[i], 0x20000, 0, masks[m], NULL);
		}
	}
	if (W.thid < 0) {
		sceKernelDeleteSema(W.sema);
		sceKernelDeleteLwMutex(&W.mtx);
		W.sema = -1;
		return;
	}
	W.ready = 1;
	sceKernelStartThread(W.thid, 0, NULL);
	rf3_log("tex_worker: started PS Vita background decode thread");
#else
	pthread_mutex_init(&W.mtx, NULL);
	pthread_cond_init(&W.cv, NULL);
	if (pthread_create(&W.thr, NULL, posix_worker_entry, NULL) == 0) {
		W.ready = 1;
	} else {
		pthread_cond_destroy(&W.cv);
		pthread_mutex_destroy(&W.mtx);
	}
#endif
}

void r4_tex_worker_shutdown(void)
{
	if (!W.ready)
		return;
	w_lock();
	W.stop = 1;
	w_signal();
	w_unlock();
#ifdef __vita__
	if (W.thid >= 0) {
		SceUInt timeout = 500000;
		sceKernelWaitThreadEnd(W.thid, NULL, &timeout);
		W.thid = -1;
	}
	if (W.sema >= 0) {
		sceKernelDeleteSema(W.sema);
		W.sema = -1;
	}
	sceKernelDeleteLwMutex(&W.mtx);
#else
	pthread_join(W.thr, NULL);
	pthread_cond_destroy(&W.cv);
	pthread_mutex_destroy(&W.mtx);
#endif
	for (int i = 0; i < W.d_count; i++) {
		int idx = (W.d_head + i) % READY_CAP;
		r4_ready_tex_discard(&W.done[idx]);
	}
	W.d_head = W.d_tail = 0;
	__atomic_store_n(&W.d_count, 0, __ATOMIC_RELEASE);
	W.u_head = W.u_tail = W.u_count = 0;
	W.b_head = W.b_tail = W.b_count = 0;
	W.ready = 0;
}

int r4_tex_worker_prefetch(const char *path, int linear, int pinned, int urgent)
{
	if (!W.ready || !path || !path[0])
		return 0;
	size_t plen = strlen(path);
	if (plen >= sizeof W.urgent[0].path)
		return 0;

	w_lock();
	if (path_in_locked(path, urgent, pinned)) {
		if (urgent) w_signal();
		w_unlock();
		return 1;
	}
	int ok = 0;
	if (urgent) {
		if (W.u_count < URGENT_CAP) {
			tex_job_t *j = &W.urgent[W.u_tail];
			memcpy(j->path, path, plen + 1);
			j->linear = linear ? 1 : 0;
			j->pinned = pinned ? 1 : 0;
			W.u_tail = (W.u_tail + 1) % URGENT_CAP;
			W.u_count++;
			ok = 1;
		}
	} else {
		if (W.b_count < BG_CAP) {
			tex_job_t *j = &W.bg[W.b_tail];
			memcpy(j->path, path, plen + 1);
			j->linear = linear ? 1 : 0;
			j->pinned = pinned ? 1 : 0;
			W.b_tail = (W.b_tail + 1) % BG_CAP;
			W.b_count++;
			ok = 1;
		}
	}
	if (ok) w_signal();
	w_unlock();
	return ok;
}

void r4_tex_worker_cancel_bg(void)
{
	if (!W.ready)
		return;
	w_lock();
	W.b_head = W.b_tail = W.b_count = 0;
	w_unlock();
}

int r4_tex_worker_pop_ready(r4_ready_tex_t *out)
{
	if (!W.ready || !out)
		return 0;
	w_lock();
	if (W.d_count <= 0) {
		w_unlock();
		return 0;
	}
	*out = W.done[W.d_head];
	W.done[W.d_head].px = NULL;
	W.done[W.d_head].uid = -1;
	W.done[W.d_head].datap = NULL;
	W.done[W.d_head].path[0] = '\0';
	W.d_head = (W.d_head + 1) % READY_CAP;
	__atomic_store_n(&W.d_count, W.d_count - 1, __ATOMIC_RELEASE);
	if (W.u_count > 0 || W.b_count > 0)
		w_signal();
	w_unlock();
	return 1;
}

int r4_tex_worker_take_ready(const char *path, r4_ready_tex_t *out)
{
	if (!W.ready || !path || !out)
		return 0;
	if (__atomic_load_n(&W.d_count, __ATOMIC_ACQUIRE) <= 0)
		return 0;
	w_lock();
	for (int i = 0; i < W.d_count; i++) {
		int idx = (W.d_head + i) % READY_CAP;
		if (!strcmp(W.done[idx].path, path)) {
			*out = W.done[idx];
			/* Shift remaining items down cleanly */
			for (int k = i; k + 1 < W.d_count; k++) {
				int a = (W.d_head + k) % READY_CAP;
				int b = (W.d_head + k + 1) % READY_CAP;
				W.done[a] = W.done[b];
			}
			__atomic_store_n(&W.d_count, W.d_count - 1, __ATOMIC_RELEASE);
			W.d_tail = (W.d_head + W.d_count) % READY_CAP;
			W.done[W.d_tail].px = NULL;
			W.done[W.d_tail].uid = -1;
			W.done[W.d_tail].datap = NULL;
			W.done[W.d_tail].path[0] = '\0';
			if (W.u_count > 0 || W.b_count > 0)
				w_signal();
			w_unlock();
			return 1;
		}
	}
	w_unlock();
	return 0;
}

int r4_tex_worker_ready_count(void)
{
	if (!W.ready)
		return 0;
	return __atomic_load_n(&W.d_count, __ATOMIC_ACQUIRE);
}
