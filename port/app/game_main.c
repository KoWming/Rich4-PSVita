// game_main.c -- PS Vita & Desktop native C11 host for RichMan 4 Remake (QuickJS-ng + vita2d/SceGxm).
#include <math.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "quickjs.h"
#include "r4_img.h"
#include "r4_pak.h"
#include "r4_tex_worker.h"
#include "rf3_audio.h"
#include "rf3_profile.h"
#include "rf3_runtime.h"
#include "rf3_stick.h"
#include <zlib.h>

#ifdef __vita__
#include <psp2/io/stat.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/power.h>
#else
#include <sys/stat.h>
#include <time.h>
#endif

#define MAX_TEXTURES 2048
#define TEX_SLOT_MASK 0xfff
#define CMD_CAPACITY 32768
#define CMD_STRIDE 13

#define R4_VITA_GC_THRESH (64u * 1024u * 1024u)

/* P1.4: Compact 32-byte hot texture metadata (cold 192B path split out -> 7x better L1/L2 locality!). */
typedef struct {
	int used;
	int w, h;
	int tex;
	int pinned;
	uint32_t last_frame;
	size_t bytes;
} r4_tex_t;

static r4_tex_t g_tex[MAX_TEXTURES];
static char g_tex_path[MAX_TEXTURES][192];
static int32_t *g_cmds = NULL;
static int32_t g_input_buf[20];
static JSContext *g_ctx = NULL;
static rf3_platform_t g_plat;
static double g_last_ms = 0.0;
static double g_last_raw_ms = 0.0;
static double g_sleep_offset_ms = 0.0;
static double g_game_now_hwm = 0.0;

/* Monotonic game clock that pauses across PS Vita LiveArea / sleep suspend so animations,
 * speech bubbles, Realtime timers, and JS timeouts never jump forward on console wakeup. */
static inline double game_now_ms(void)
{
	double t = rf3_now_ms() - g_sleep_offset_ms;
	if (t < g_game_now_hwm) t = g_game_now_hwm;
	else g_game_now_hwm = t;
	return t;
}
static uint32_t g_frame_serial = 1;
static int g_dbg_overlay = 0;
static float g_perf_prep_ms = 0.0f;
static float g_perf_flush_ms = 0.0f;
static float g_perf_end_ms = 0.0f;
static int g_perf_draws = 0;
static int g_perf_batches = 0;
static int g_perf_bquads = 0;

#ifdef __vita__
static char g_root[512] = "app0:";
static char g_data_dir[512] = "ux0:data/Rich4";
static char g_bc_cache[576] = "ux0:data/Rich4/jsbc.bin";
static int g_boot_ui = 1;
#else
static char g_root[512] = ".";
static char g_data_dir[512] = "./rich4_data";
static char g_bc_cache[576] = "./rich4_data/jsbc.bin";
static int g_boot_ui = 0;
#endif
static char g_dump_skins_dir[512] = "";

void rf3_audio_log(const char *fmt, ...)
{
	char buf[1024];
	va_list ap;
	va_start(ap, fmt);
	vsnprintf(buf, sizeof buf, fmt, ap);
	va_end(ap);
	rf3_log("%s", buf);
}

static void ensure_host_dirs(void)
{
#ifndef __vita__
	mkdir(g_data_dir, 0777);
	char sdir[600];
	snprintf(sdir, sizeof sdir, "%s/saves", g_data_dir);
	mkdir(sdir, 0777);
#endif
}

static const char *resolve_app_path(const char *path, char *out, size_t n)
{
	if (!path || !path[0] || path[0] == '/' || !strncmp(path, "app0:", 5) || !strncmp(path, "ux0:", 4)) {
		snprintf(out, n, "%s", path ? path : "");
		return out;
	}
	while (path[0] == '.' && path[1] == '/')
		path += 2;
	snprintf(out, n, "%s/%s", g_root, path);
	return out;
}

/* NUL-terminated loader: QuickJS lexer peeks 1 byte past buffer end! */
static int load_js_source(const char *rel, char **out_buf, size_t *out_len)
{
	char full[640];
	resolve_app_path(rel, full, sizeof full);
	size_t n = 0;
	uint8_t *raw = (uint8_t *)rf3_read_file(full, &n);
	if (!raw) {
		rf3_log("fatal: missing JS file %s", full);
		return -1;
	}
	uint8_t *buf = (uint8_t *)realloc(raw, n + 1u);
	if (!buf) {
		free(raw);
		return -1;
	}
	buf[n] = 0;
	*out_buf = (char *)buf;
	*out_len = n;
	return 0;
}

static void report_exception(JSContext *ctx, const char *where)
{
	JSValue ex = JS_GetException(ctx);
	const char *msg = JS_ToCString(ctx, ex);
	rf3_log("JS ERROR [%s]: %s", where, msg ? msg : "<exception>");
	if (msg)
		JS_FreeCString(ctx, msg);
	if (JS_IsObject(ex)) {
		JSValue st = JS_GetPropertyStr(ctx, ex, "stack");
		if (!JS_IsUndefined(st) && !JS_IsNull(st)) {
			const char *sts = JS_ToCString(ctx, st);
			if (sts) {
				rf3_log("%s", sts);
				JS_FreeCString(ctx, sts);
			}
		}
		JS_FreeValue(ctx, st);
	}
	JS_FreeValue(ctx, ex);
}

static int eval_script(JSContext *ctx, const char *src, size_t len, const char *name)
{
	JSValue v = JS_Eval(ctx, src, len, name, JS_EVAL_TYPE_GLOBAL);
	if (JS_IsException(v)) {
		report_exception(ctx, name);
		JS_FreeValue(ctx, v);
		return -1;
	}
	JS_FreeValue(ctx, v);
	return 0;
}

/* --- Boot progress UI (strictly outside open GXM scene) -------------------- */
static int g_boot_h = 0;
static int g_boot_pct_h = 0;
static int g_boot_foot_h = 0;
static int g_boot_bg_tex = 0;
static int g_boot_bg_w = 0;
static int g_boot_bg_h = 0;
static int g_boot_track_tex = 0;
static int g_boot_fill_tex = 0;
static int g_boot_glow_tex = 0;
static int g_boot_ready = 0;
static int g_boot_done = 0;
static float g_boot_pct = -1.0f;
static char g_boot_msg[128] = "";
static double g_boot_ms = 0.0;

static float boot_clamp01(float v)
{
	return v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
}

static float boot_sdf_pill(float px, float py, float cx, float cy, float hx, float hy, float r)
{
	float qx = fabsf(px - cx) - (hx - r);
	float qy = fabsf(py - cy) - (hy - r);
	float ox = qx > 0.0f ? qx : 0.0f;
	float oy = qy > 0.0f ? qy : 0.0f;
	float inside = qx > qy ? qx : qy;
	if (inside > 0.0f) inside = 0.0f;
	return sqrtf(ox * ox + oy * oy) + inside - r;
}

static void boot_over(float *acc, float r, float g, float b, float a)
{
	if (a <= 0.0f) return;
	float ia = 1.0f - a;
	acc[0] = r * a + acc[0] * ia;
	acc[1] = g * a + acc[1] * ia;
	acc[2] = b * a + acc[2] * ia;
	acc[3] = a + acc[3] * ia;
}

static void boot_ui_init(void)
{
	if (!g_boot_ui || g_boot_ready)
		return;
	g_boot_ready = 1;

	/* 1. Decode HD title screen backdrop directly from rich4.pak via NEON libjpeg -> 16-bit RGB565 (50% VRAM & bandwidth!) */
	size_t n = 0;
	uint8_t *file = (uint8_t *)r4_pak_read("hd_ui/title_bg.jpg", &n);
	if (file && n > 0) {
		int w = 0, h = 0, fmt = R4_IMG_RGBA8888;
		uint8_t *px = r4_decode_image_ex(file, n, "hd_ui/title_bg.jpg", 1, &w, &h, &fmt);
		free(file);
		if (px && w > 0 && h > 0) {
			g_boot_bg_tex = (fmt == R4_IMG_RGB565)
				? rf3r_texture_create_rgb565((const uint16_t *)px, w, h, 1)
				: rf3r_texture_create(px, w, h, 1);
			g_boot_bg_w = w;
			g_boot_bg_h = h;
			free(px);
		} else {
			free(px);
		}
	} else {
		free(file);
	}

	/* 2. Bake 2x-supersampled analytic SDF track capsule (564x28 RGBA: deep navy glass + golden rim) */
	{
		const int tw = 564, th = 28;
		uint8_t *buf = (uint8_t *)calloc((size_t)tw * (size_t)th * 4u, 1);
		if (buf) {
			const float cx = tw * 0.5f, cy = th * 0.5f;
			const float hx = 280.0f, hy = 12.0f, rad = 12.0f;
			for (int y = 0; y < th; y++) {
				for (int x = 0; x < tw; x++) {
					float sr = 0.0f, sg = 0.0f, sb = 0.0f, sa = 0.0f;
					for (int sy = 0; sy < 2; sy++) {
						for (int sx = 0; sx < 2; sx++) {
							float px = (float)x + (sx + 0.5f) * 0.5f;
							float py = (float)y + (sy + 0.5f) * 0.5f;
							float d = boot_sdf_pill(px, py, cx, cy, hx, hy, rad);
							float ds = boot_sdf_pill(px, py - 1.2f, cx, cy, hx, hy, rad);
							float acc[4] = { 0, 0, 0, 0 };
							/* Soft outer drop shadow */
							float sha = boot_clamp01(1.0f - (ds + 0.5f) / 2.6f) * 0.45f;
							boot_over(acc, 4.0f, 10.0f, 26.0f, sha);
							/* Crisp 2px warm golden rim */
							float out_a = boot_clamp01(0.5f - d / 1.05f);
							if (out_a > 0.0f) {
								float t = boot_clamp01((py - (cy - hy)) / (hy * 2.0f));
								float br = 255.0f - 46.0f * t;
								float bg = 226.0f - 82.0f * t;
								float bb = 118.0f - 90.0f * t;
								boot_over(acc, br, bg, bb, out_a);
							}
							/* Deep royal-navy glass interior with subtle top recess */
							float in_a = boot_clamp01(0.5f - (d + 2.0f) / 1.05f);
							if (in_a > 0.0f) {
								float t = boot_clamp01((py - (cy - hy + 2.0f)) / (hy * 2.0f - 4.0f));
								float ir = 8.0f + 10.0f * t;
								float ig = 20.0f + 20.0f * t;
								float ib = 48.0f + 34.0f * t;
								boot_over(acc, ir, ig, ib, in_a * 0.90f);
								/* Subtle glossy bottom inner lip */
								if (t > 0.72f) {
									boot_over(acc, 120.0f, 175.0f, 255.0f, in_a * (t - 0.72f) * 0.42f);
								}
							}
							sr += acc[0]; sg += acc[1]; sb += acc[2]; sa += acc[3];
						}
					}
					sa *= 0.25f;
					uint8_t *o = buf + ((size_t)y * (size_t)tw + (size_t)x) * 4u;
					if (sa > 0.002f) {
						float inv = 0.25f / sa;
						float rr = sr * inv, gg = sg * inv, bb = sb * inv;
						o[0] = (uint8_t)(rr > 255.0f ? 255.0f : rr);
						o[1] = (uint8_t)(gg > 255.0f ? 255.0f : gg);
						o[2] = (uint8_t)(bb > 255.0f ? 255.0f : bb);
						o[3] = (uint8_t)(boot_clamp01(sa) * 255.0f + 0.5f);
					} else {
						o[0] = 24; o[1] = 36; o[2] = 68; o[3] = 0;
					}
				}
			}
			g_boot_track_tex = rf3r_texture_create(buf, tw, th, 1);
			free(buf);
		}
	}

	/* 3. Bake 2x-supersampled 3-slice glossy golden-amber candy fill capsule (64x14 RGBA) */
	{
		const int fw = 64, fh = 14;
		uint8_t *buf = (uint8_t *)calloc((size_t)fw * (size_t)fh * 4u, 1);
		if (buf) {
			const float cx = fw * 0.5f, cy = fh * 0.5f;
			const float hx = 31.5f, hy = 6.5f, rad = 6.5f;
			for (int y = 0; y < fh; y++) {
				for (int x = 0; x < fw; x++) {
					float sr = 0.0f, sg = 0.0f, sb = 0.0f, sa = 0.0f;
					for (int sy = 0; sy < 2; sy++) {
						for (int sx = 0; sx < 2; sx++) {
							float px = (float)x + (sx + 0.5f) * 0.5f;
							float py = (float)y + (sy + 0.5f) * 0.5f;
							float d = boot_sdf_pill(px, py, cx, cy, hx, hy, rad);
							float a = boot_clamp01(0.5f - d / 1.0f);
							if (a > 0.0f) {
								float t = boot_clamp01((py - 0.5f) / 13.0f);
								float rr, gg, bb;
								if (t < 0.45f) {
									float u = t / 0.45f;
									rr = 255.0f;
									gg = 244.0f - 48.0f * u;
									bb = 166.0f - 122.0f * u;
								} else {
									float u = (t - 0.45f) / 0.55f;
									rr = 255.0f - 22.0f * u;
									gg = 196.0f - 78.0f * u;
									bb = 44.0f - 34.0f * u;
								}
								/* Crisp upper glossy candy sheen band */
								if (t < 0.42f) {
									float sh = (1.0f - t / 0.42f) * 0.42f;
									rr = rr * (1.0f - sh) + 255.0f * sh;
									gg = gg * (1.0f - sh) + 255.0f * sh;
									bb = bb * (1.0f - sh) + 240.0f * sh;
								}
								sr += rr * a; sg += gg * a; sb += bb * a; sa += a;
							}
						}
					}
					sa *= 0.25f;
					uint8_t *o = buf + ((size_t)y * (size_t)fw + (size_t)x) * 4u;
					if (sa > 0.002f) {
						float inv = 0.25f / sa;
						float rr = sr * inv, gg = sg * inv, bb = sb * inv;
						o[0] = (uint8_t)(rr > 255.0f ? 255.0f : rr);
						o[1] = (uint8_t)(gg > 255.0f ? 255.0f : gg);
						o[2] = (uint8_t)(bb > 255.0f ? 255.0f : bb);
						o[3] = (uint8_t)(boot_clamp01(sa) * 255.0f + 0.5f);
					} else {
						o[0] = 255; o[1] = 192; o[2] = 48; o[3] = 0;
					}
				}
			}
			g_boot_fill_tex = rf3r_texture_create(buf, fw, fh, 1);
			free(buf);
		}
	}

	/* 4. Bake 32x32 soft radial warm glow for leading tip of progress bar */
	{
		const int gw = 32, gh = 32;
		uint8_t *buf = (uint8_t *)calloc((size_t)gw * (size_t)gh * 4u, 1);
		if (buf) {
			for (int y = 0; y < gh; y++) {
				for (int x = 0; x < gw; x++) {
					float dist = hypotf((float)x + 0.5f - 16.0f, (float)y + 0.5f - 16.0f);
					float k = boot_clamp01(1.0f - dist / 15.0f);
					float a = k * k * (3.0f - 2.0f * k) * k;
					uint8_t *o = buf + ((size_t)y * (size_t)gw + (size_t)x) * 4u;
					o[0] = 255; o[1] = 248; o[2] = 210;
					o[3] = (uint8_t)(a * 255.0f + 0.5f);
				}
			}
			g_boot_glow_tex = rf3r_texture_create(buf, gw, gh, 1);
			free(buf);
		}
	}

	/* Foot text handle is allocated lazily after rf3_font_init() so backdrop shows before font I/O! */
}

/* Presents the HD title backdrop + empty track bar immediately BEFORE font_atlas.bin loads (~0.15s to first pixel!). */
static void boot_ui_present_backdrop(void)
{
	if (!g_boot_ui || g_boot_done)
		return;
	if (rf3p_resources()->render_open)
		return;
	if (!g_boot_ready)
		boot_ui_init();
	const float bar_x = 200.0f, bar_y = 472.0f, bar_w = 560.0f, bar_h = 24.0f;
	rf3r_begin_frame(0xFF1648A0u);
	if (g_boot_bg_tex > 0 && g_boot_bg_w > 0 && g_boot_bg_h > 0) {
		float vis_h = (544.0f / 960.0f) * ((float)g_boot_bg_w / (float)g_boot_bg_h);
		float v0 = 0.01f;
		if (v0 > 1.0f - vis_h) v0 = 1.0f - vis_h;
		if (v0 < 0.0f) v0 = 0.0f;
		rf3r_quad(g_boot_bg_tex, 0.0f, 0.0f, 960.0f, 544.0f, 0.0f, v0, 1.0f, v0 + vis_h, 0xFFFFFFFFu);
	} else {
		rf3r_grad_rect_v(0.0f, 0.0f, 960.0f, 544.0f, 0xFF1C56B4u, 0xFF0A1D4Au);
	}
	rf3r_grad_rect_v(0.0f, 544.0f - 188.0f, 960.0f, 188.0f, 0x000A163Cu, 0xBC081434u);
	if (g_boot_track_tex > 0) {
		rf3r_quad(g_boot_track_tex, bar_x - 2.0f, bar_y - 2.0f, bar_w + 4.0f, bar_h + 4.0f,
		          0.0f, 0.0f, 1.0f, 1.0f, 0xFFFFFFFFu);
	}
	rf3r_end_frame();
	rf3_platform_swap(&g_plat);
}

static void boot_ui_finish(void)
{
	g_boot_done = 1;
	if (g_boot_h > 0) {
		rf3_text_free(g_boot_h);
		g_boot_h = 0;
	}
	if (g_boot_pct_h > 0) {
		rf3_text_free(g_boot_pct_h);
		g_boot_pct_h = 0;
	}
	if (g_boot_foot_h > 0) {
		rf3_text_free(g_boot_foot_h);
		g_boot_foot_h = 0;
	}
	if (g_boot_bg_tex > 0) {
		rf3r_texture_destroy(g_boot_bg_tex);
		g_boot_bg_tex = 0;
	}
	if (g_boot_track_tex > 0) {
		rf3r_texture_destroy(g_boot_track_tex);
		g_boot_track_tex = 0;
	}
	if (g_boot_fill_tex > 0) {
		rf3r_texture_destroy(g_boot_fill_tex);
		g_boot_fill_tex = 0;
	}
	if (g_boot_glow_tex > 0) {
		rf3r_texture_destroy(g_boot_glow_tex);
		g_boot_glow_tex = 0;
	}
	g_boot_msg[0] = '\0';
}

static void boot_ui_present(float progress, const char *msg, int force)
{
	if (!g_boot_ui || g_boot_done || !msg || !msg[0])
		return;
	if (rf3p_resources()->render_open)
		return;
	if (!g_boot_ready)
		boot_ui_init();
	progress = boot_clamp01(progress);
	if (progress < g_boot_pct)
		progress = g_boot_pct;
	int pct_int = (int)(progress * 100.0f + 0.5f);
	int prev_pct_int = g_boot_pct >= 0.0f ? (int)(g_boot_pct * 100.0f + 0.5f) : -1;
	if (!force && !strcmp(msg, g_boot_msg) && pct_int == prev_pct_int)
		return;
	double now = rf3_now_ms();
	if (!force && g_boot_ms > 0.0 && (now - g_boot_ms) < 40.0)
		return;

	char pct_str[16];
	snprintf(pct_str, sizeof pct_str, "%d%%", pct_int);
	if (g_boot_foot_h <= 0)
		g_boot_foot_h = rf3_text_alloc_stroke("大富翁 4 高清重制版 · PlayStation Vita", 12, 1);
	int h_msg = rf3_text_alloc_stroke(msg, 15, 1);
	int h_pct = rf3_text_alloc_stroke(pct_str, 15, 1);
	if (h_msg > 0) rf3_text_prepare_handle(h_msg);
	if (h_pct > 0) rf3_text_prepare_handle(h_pct);
	if (g_boot_foot_h > 0) rf3_text_prepare_handle(g_boot_foot_h);
	rf3_font_upload_dirty();

	const float bar_x = 200.0f;
	const float bar_y = 472.0f;
	const float bar_w = 560.0f;
	const float bar_h = 24.0f;
	const float fill_x = bar_x + 5.0f;
	const float fill_y = bar_y + 5.0f;
	const float fill_max_w = bar_w - 10.0f;
	const float fill_h = 14.0f;
	float fill_w = fill_max_w * progress;
	if (fill_w < 14.0f && progress > 0.001f) fill_w = 14.0f;
	if (fill_w > fill_max_w) fill_w = fill_max_w;

	rf3r_begin_frame(0xFF1648A0u);

	/* 1. Full-screen HD Title Screen artwork (exact UV framing of renderTitle() for seamless transition!) */
	if (g_boot_bg_tex > 0 && g_boot_bg_w > 0 && g_boot_bg_h > 0) {
		float vis_h = (544.0f / 960.0f) * ((float)g_boot_bg_w / (float)g_boot_bg_h);
		float v0 = 0.01f;
		if (v0 > 1.0f - vis_h) v0 = 1.0f - vis_h;
		if (v0 < 0.0f) v0 = 0.0f;
		rf3r_quad(g_boot_bg_tex, 0.0f, 0.0f, 960.0f, 544.0f, 0.0f, v0, 1.0f, v0 + vis_h, 0xFFFFFFFFu);
	} else {
		rf3r_grad_rect_v(0.0f, 0.0f, 960.0f, 544.0f, 0xFF1C56B4u, 0xFF0A1D4Au);
	}

	/* 2. Smooth bottom vignette so progress bar & text stand out crisply over the bright artwork */
	rf3r_grad_rect_v(0.0f, 544.0f - 188.0f, 960.0f, 188.0f, 0x000A163Cu, 0xBC081434u);

	/* 3. Glossy rounded progress bar track */
	if (g_boot_track_tex > 0) {
		rf3r_quad(g_boot_track_tex, bar_x - 2.0f, bar_y - 2.0f, bar_w + 4.0f, bar_h + 4.0f,
		          0.0f, 0.0f, 1.0f, 1.0f, 0xFFFFFFFFu);
	} else {
		rf3r_rect(bar_x, bar_y, bar_w, bar_h, 0xD80A183Au);
	}

	/* 4. 3-slice glossy golden-amber progress fill (perfect semicircular ends at every percentage) */
	if (fill_w >= 14.0f) {
		if (g_boot_fill_tex > 0) {
			const float cap = 7.0f;
			const float u_cap = cap / 64.0f;
			float mid_w = fill_w - cap * 2.0f;
			rf3r_quad(g_boot_fill_tex, fill_x, fill_y, cap, fill_h, 0.0f, 0.0f, u_cap, 1.0f, 0xFFFFFFFFu);
			if (mid_w > 0.0f) {
				rf3r_quad(g_boot_fill_tex, fill_x + cap, fill_y, mid_w, fill_h, u_cap, 0.0f, 1.0f - u_cap, 1.0f, 0xFFFFFFFFu);
			}
			rf3r_quad(g_boot_fill_tex, fill_x + fill_w - cap, fill_y, cap, fill_h, 1.0f - u_cap, 0.0f, 1.0f, 1.0f, 0xFFFFFFFFu);
		} else {
			rf3r_grad_rect_v(fill_x, fill_y, fill_w, fill_h, 0xFFFFE470u, 0xFFEB7C08u);
		}
		if (g_boot_glow_tex > 0 && progress < 0.995f) {
			float gx = fill_x + fill_w - 6.0f;
			float gy = fill_y + fill_h * 0.5f;
			rf3r_quad(g_boot_glow_tex, gx - 16.0f, gy - 16.0f, 32.0f, 32.0f, 0.0f, 0.0f, 1.0f, 1.0f, 0xE8FFF8D2u);
		}
	}

	/* 5. Status message (left), percentage (right), and subtle edition caption (below bar) */
	if (h_msg > 0) {
		rf3_text_draw_handle(h_msg, bar_x + 6.0f, bar_y - 25.0f, 0xFFFFF8E2u);
	}
	if (h_pct > 0) {
		float pw = rf3_text_width(h_pct);
		rf3_text_draw_handle(h_pct, floorf(bar_x + bar_w - 6.0f - pw + 0.5f), bar_y - 25.0f, 0xFFFFE45Cu);
	}
	if (g_boot_foot_h > 0) {
		float fw = rf3_text_width(g_boot_foot_h);
		rf3_text_draw_handle(g_boot_foot_h, floorf(480.0f - fw * 0.5f + 0.5f), bar_y + bar_h + 10.0f, 0xFFD0E4FFu);
	}

	rf3r_end_frame();
	rf3_platform_swap(&g_plat);
	if (g_boot_h > 0 && g_boot_h != h_msg)
		rf3_text_free(g_boot_h);
	if (g_boot_pct_h > 0 && g_boot_pct_h != h_pct)
		rf3_text_free(g_boot_pct_h);
	g_boot_h = h_msg;
	g_boot_pct_h = h_pct;
	rf3_font_begin_frame();
	g_boot_pct = progress;
	snprintf(g_boot_msg, sizeof g_boot_msg, "%s", msg);
	g_boot_ms = rf3_now_ms();
#ifdef __vita__
	sceKernelPowerTick(SCE_KERNEL_POWER_TICK_DISABLE_AUTO_SUSPEND);
#endif
}

static JSValue js_boot_progress(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (!g_boot_ui || g_boot_done || argc < 2)
		return JS_UNDEFINED;
	double pct = 0.0;
	JS_ToFloat64(ctx, &pct, argv[0]);
	const char *msg = JS_ToCString(ctx, argv[1]);
	if (msg) {
		boot_ui_present((float)pct, msg, 1);
		JS_FreeCString(ctx, msg);
	}
	return JS_UNDEFINED;
}

/* --- Texture Registry & LRU Eviction --------------------------------------- */
static r4_tex_t *host_tex(int id)
{
	int slot = id & TEX_SLOT_MASK;
	if (slot <= 0 || slot >= MAX_TEXTURES)
		return NULL;
	if (!g_tex[slot].used || g_tex[slot].tex != id)
		return NULL;
	return &g_tex[slot];
}

static void host_tex_touch(int id)
{
	r4_tex_t *t = host_tex(id);
	if (t)
		t->last_frame = g_frame_serial;
}

static void host_tex_destroy(int id)
{
	int slot = id & TEX_SLOT_MASK;
	r4_tex_t *t = host_tex(id);
	if (!t)
		return;
	t->used = 0;
	t->tex = 0;
	t->w = t->h = 0;
	t->bytes = 0;
	t->pinned = 0;
	g_tex_path[slot][0] = '\0';
	rf3r_texture_destroy(id);
}

static void host_tex_register_bytes(int id, int w, int h, size_t gpu_bytes, int pinned, const char *path)
{
	int slot = id & TEX_SLOT_MASK;
	if (slot > 0 && slot < MAX_TEXTURES) {
		g_tex[slot].used = 1;
		g_tex[slot].w = w;
		g_tex[slot].h = h;
		g_tex[slot].tex = id;
		g_tex[slot].pinned = pinned ? 1 : 0;
		g_tex[slot].last_frame = g_frame_serial;
		g_tex[slot].bytes = gpu_bytes;
		snprintf(g_tex_path[slot], sizeof g_tex_path[slot], "%s", path ? path : "");
	}
}

static void host_tex_register(int id, int w, int h, int bpp, int pinned, const char *path)
{
	host_tex_register_bytes(id, w, h, (size_t)w * (size_t)h * (size_t)(bpp > 0 ? bpp : 4), pinned, path);
}

static int upload_decoded_tex(const uint8_t *px, int w, int h, int fmt, int linear, int pinned, const char *path)
{
	if (!px || w <= 0 || h <= 0)
		return 0;
	int id = 0;
	size_t gpu_bytes = (size_t)w * (size_t)h * 4u;
	if (fmt == R4_IMG_BC3 || fmt == R4_IMG_BC1) {
		r4t_hdr_t hdr;
		memcpy(&hdr, px, sizeof hdr);
		id = rf3r_texture_create_bc(px + sizeof(r4t_hdr_t), (int)hdr.w, (int)hdr.h,
		                            (int)hdr.pw, (int)hdr.ph, fmt == R4_IMG_BC3, linear);
		gpu_bytes = hdr.raw_size;
	} else if (fmt == R4_IMG_RGB565) {
		id = rf3r_texture_create_rgb565((const uint16_t *)px, w, h, linear);
		gpu_bytes = (size_t)w * (size_t)h * 2u;
	} else {
		id = rf3r_texture_create(px, w, h, linear);
	}
	if (id > 0)
		host_tex_register_bytes(id, w, h, gpu_bytes, pinned, path);
	return id;
}

/* Zero-copy upload of a worker-decoded texture (adopts pre-populated Vita USER_RW memblock when present!). */
static int upload_ready_tex(r4_ready_tex_t *item, int linear, int pinned)
{
	if (!item || item->w <= 0 || item->h <= 0)
		return 0;
	if (item->uid >= 0 && item->datap && item->alloc_size >= 4096u) {
		int id = rf3r_texture_adopt_memblock(item->uid, item->datap, item->alloc_size,
		                                     item->w, item->h, item->pw, item->ph,
		                                     item->fmt, linear);
		if (id > 0) {
			/* Renderer took ownership of uid! */
			item->uid = -1;
			item->datap = NULL;
			item->alloc_size = 0;
			size_t gbytes = item->raw_size > 0u ? item->raw_size : (size_t)item->w * (size_t)item->h * 4u;
			host_tex_register_bytes(id, item->w, item->h, gbytes, pinned, item->path);
			return id;
		}
		return 0;
	}
	if (item->px)
		return upload_decoded_tex(item->px, item->w, item->h, item->fmt, linear, pinned, item->path);
	return 0;
}

static JSValue js_tex_load(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *path = JS_ToCString(ctx, argv[0]);
	if (!path)
		return JS_NewInt32(ctx, 0);
	uint32_t linear = 1, pinned = 0;
	if (argc > 1)
		JS_ToUint32(ctx, &linear, argv[1]);
	if (argc > 2)
		JS_ToUint32(ctx, &pinned, argv[2]);

	r4_ready_tex_t pre;
	if (r4_tex_worker_take_ready(path, &pre)) {
		int id = upload_ready_tex(&pre, (int)linear, (int)pinned);
		r4_ready_tex_discard(&pre);
		JS_FreeCString(ctx, path);
		return JS_NewInt32(ctx, id);
	}
	size_t n = 0;
	uint8_t *file = (uint8_t *)r4_pak_read(path, &n);
	if (!file || n == 0) {
		free(file);
		JS_FreeCString(ctx, path);
		return JS_NewInt32(ctx, 0);
	}
	int w = 0, h = 0, fmt = R4_IMG_RGBA8888;
	uint8_t *px = r4_decode_image_ex(file, n, path, 1, &w, &h, &fmt);
	free(file);
	if (!px || w <= 0 || h <= 0) {
		free(px);
		JS_FreeCString(ctx, path);
		return JS_NewInt32(ctx, 0);
	}
	int id = upload_decoded_tex(px, w, h, fmt, (int)linear, (int)pinned, path);
	free(px);
	JS_FreeCString(ctx, path);
	return JS_NewInt32(ctx, id);
}

static JSValue js_tex_prefetch(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 1) return JS_FALSE;
	const char *path = JS_ToCString(ctx, argv[0]);
	if (!path) return JS_FALSE;
	uint32_t linear = 1, pinned = 0, urgent = 0;
	if (argc > 1) JS_ToUint32(ctx, &linear, argv[1]);
	if (argc > 2) JS_ToUint32(ctx, &pinned, argv[2]);
	if (argc > 3) JS_ToUint32(ctx, &urgent, argv[3]);
	int ok = r4_tex_worker_prefetch(path, (int)linear, (int)pinned, (int)urgent);
	JS_FreeCString(ctx, path);
	return JS_NewBool(ctx, ok);
}

static JSValue js_tex_poll_ready(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	/* Lock-free zero-allocation fast exit at 60 Hz when nothing is ready! */
	if (rf3p_resources()->render_open || r4_tex_worker_ready_count() <= 0)
		return JS_NULL;
	int32_t max_uploads = 3;
	if (argc > 0) JS_ToInt32(ctx, &max_uploads, argv[0]);
	if (max_uploads < 1) max_uploads = 1;
	if (max_uploads > 8) max_uploads = 8;
	double max_ms = 3.5;
	if (argc > 1) JS_ToFloat64(ctx, &max_ms, argv[1]);
	if (max_ms < 0.5) max_ms = 0.5;

	JSValue arr = JS_NewArray(ctx);
	uint32_t out_i = 0;
	double t0 = rf3_now_ms();

	for (int k = 0; k < max_uploads; k++) {
		if (k > 0 && (rf3_now_ms() - t0) >= max_ms)
			break;
		r4_ready_tex_t item;
		if (!r4_tex_worker_pop_ready(&item))
			break;
		int id = upload_ready_tex(&item, item.linear, item.pinned);
		r4_ready_tex_discard(&item);
		JS_SetPropertyUint32(ctx, arr, out_i++, JS_NewString(ctx, item.path));
		JS_SetPropertyUint32(ctx, arr, out_i++, JS_NewInt32(ctx, id));
		JS_SetPropertyUint32(ctx, arr, out_i++, JS_NewInt32(ctx, item.w));
		JS_SetPropertyUint32(ctx, arr, out_i++, JS_NewInt32(ctx, item.h));
		JS_SetPropertyUint32(ctx, arr, out_i++, JS_NewInt32(ctx, item.pinned));
	}
	return arr;
}

static JSValue js_tex_cancel_bg(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)ctx; (void)this_val; (void)argc; (void)argv;
	r4_tex_worker_cancel_bg();
	return JS_UNDEFINED;
}

/* Pre-baked UI SDF Skin bundle loader (hd_ui/ui_skins.r4s): 1 PAK read + 1 zlib uncompress (< 8ms on Vita!). */
#define R4SK_MAGIC 0x4B533452u /* "R4SK" */
static JSValue js_load_ui_skins(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val; (void)argc; (void)argv;
	if (g_dump_skins_dir[0])
		return JS_NULL; /* force JS SDF regeneration when dumping bit-exact skins */
	size_t n = 0;
	uint8_t *raw = (uint8_t *)r4_pak_read("hd_ui/ui_skins.r4s", &n);
	if (!raw || n < 16) {
		free(raw);
		return JS_NULL;
	}
	uint32_t hdr[4];
	memcpy(hdr, raw, 16);
	if (hdr[0] != R4SK_MAGIC || hdr[1] != 1u || hdr[2] == 0u || hdr[2] > 128u || hdr[3] > (16u << 20)) {
		free(raw);
		return JS_NULL;
	}
	uLongf dst_len = (uLongf)hdr[3];
	uint8_t *buf = (uint8_t *)malloc((size_t)dst_len);
	if (!buf) {
		free(raw);
		return JS_NULL;
	}
	int zrc = uncompress(buf, &dst_len, raw + 16, (uLong)(n - 16));
	free(raw);
	if (zrc != Z_OK || dst_len != (uLongf)hdr[3]) {
		free(buf);
		return JS_NULL;
	}
	JSValue map = JS_NewObject(ctx);
	size_t off = 0;
	for (uint32_t i = 0; i < hdr[2]; i++) {
		if (off + 8 > (size_t)dst_len) { free(buf); JS_FreeValue(ctx, map); return JS_NULL; }
		uint16_t rec[4];
		memcpy(rec, buf + off, 8);
		off += 8;
		uint16_t nlen = rec[0], w = rec[1], h = rec[2], lin = rec[3];
		size_t pix_bytes = (size_t)w * (size_t)h * 4u;
		if (nlen == 0 || nlen >= 120 || off + nlen + pix_bytes > (size_t)dst_len) {
			free(buf);
			JS_FreeValue(ctx, map);
			return JS_NULL;
		}
		char name[128];
		memcpy(name, buf + off, nlen);
		name[nlen] = '\0';
		off += nlen;
		int id = rf3r_texture_create(buf + off, (int)w, (int)h, (int)lin);
		off += pix_bytes;
		if (id <= 0) {
			free(buf);
			JS_FreeValue(ctx, map);
			return JS_NULL;
		}
		host_tex_register(id, (int)w, (int)h, 4, 1, "");
		JS_SetPropertyStr(ctx, map, name, JS_NewInt32(ctx, id));
	}
	free(buf);
	/* Procedurally bake a tight-fitted 128x72 multi-lobe cumulus cloud silhouette (< 0.2ms, 36 KiB)
	 * so overcast weather draws 1 quad/cloud instead of 7 giant overlapping softGlow quads (-75% SGX543 overdraw!). */
	{
		const int cw = 128, ch = 72;
		uint8_t *cbuf = (uint8_t *)malloc((size_t)cw * (size_t)ch * 4u);
		if (cbuf) {
			static const float lobes[4][4] = {
				{  0.00f,  0.14f, 0.62f, 0.54f }, /* main belly */
				{ -0.06f, -0.22f, 0.44f, 0.44f }, /* sunlit crown */
				{ -0.44f,  0.16f, 0.38f, 0.40f }, /* left puff */
				{  0.44f,  0.14f, 0.40f, 0.42f }, /* right puff */
			};
			for (int y = 0; y < ch; y++) {
				float ny = ((float)y + 0.5f) * (2.0f / (float)ch) - 1.0f;
				float lum_f = 240.0f + 15.0f * (0.5f - ny * 0.5f);
				if (lum_f < 236.0f) lum_f = 236.0f;
				if (lum_f > 255.0f) lum_f = 255.0f;
				uint8_t lum = (uint8_t)(lum_f + 0.5f);
				for (int x = 0; x < cw; x++) {
					float nx = ((float)x + 0.5f) * (2.0f / (float)cw) - 1.0f;
					float best = 0.0f;
					for (int k = 0; k < 4; k++) {
						float dx = (nx - lobes[k][0]) / lobes[k][2];
						float dy = (ny - lobes[k][1]) / lobes[k][3];
						float d2 = dx * dx + dy * dy;
						if (d2 < 1.0f) {
							float g = 1.0f - sqrtf(d2);
							float s = g * g * (3.0f - 2.0f * g);
							if (s > best) best = s;
						}
					}
					/* Soft outer edge fade so edge texels are strictly 0 (zero hard rectangle seam!) */
					float edge_x = 1.0f - fabsf(nx);
					float edge_y = 1.0f - fabsf(ny);
					float edge = edge_x < edge_y ? edge_x : edge_y;
					if (edge < 0.08f) best *= (edge <= 0.0f ? 0.0f : edge / 0.08f);
					size_t o = ((size_t)y * (size_t)cw + (size_t)x) * 4u;
					cbuf[o + 0] = lum;
					cbuf[o + 1] = lum;
					cbuf[o + 2] = lum;
					cbuf[o + 3] = (uint8_t)(best * 255.0f + 0.5f);
				}
			}
			int cid = rf3r_texture_create(cbuf, cw, ch, 1);
			free(cbuf);
			if (cid > 0) {
				host_tex_register(cid, cw, ch, 4, 1, "");
				JS_SetPropertyStr(ctx, map, "cloudPuff", JS_NewInt32(ctx, cid));
			}
		}
	}
	/* Procedurally bake a 96x96 pre-composited top-lit billowing sea-fog cloud puff (< 0.15ms, 36 KiB)
	 * collapsing renderSeaFog's 3 giant overlapping softGlow passes into 1 single pass (-63% overdraw, -67% draws!). */
	{
		const int sw = 96, sh = 96;
		uint8_t *sbuf = (uint8_t *)malloc((size_t)sw * (size_t)sh * 4u);
		if (sbuf) {
			/* Exact 3-layer composite matching renderSeaFog: shadow(0x8ea8d2) -> body(0xe0ecfc) -> crown(0xfafdff). */
			static const float layers[3][7] = {
				{  0.092f,  0.110f, 1.15f, 142.0f, 168.0f, 210.0f, 0.6384f },
				{  0.000f,  0.000f, 1.14f, 224.0f, 236.0f, 252.0f, 0.8213f },
				{ -0.100f, -0.082f, 0.88f, 250.0f, 253.0f, 255.0f, 0.8006f },
			};
			const float span = 1.12f; /* Beyond 1.12R, softGlow kernel k^3*(3-2k) < 0.008 (invisible dead overdraw) */
			for (int y = 0; y < sh; y++) {
				float ny = (((float)y + 0.5f) * (2.0f / (float)sh) - 1.0f) * span;
				for (int x = 0; x < sw; x++) {
					float nx = (((float)x + 0.5f) * (2.0f / (float)sw) - 1.0f) * span;
					float pr = 0.0f, pg = 0.0f, pb = 0.0f, pa = 0.0f;
					for (int k = 0; k < 3; k++) {
						float dx = nx - layers[k][0];
						float dy = ny - layers[k][1];
						float d = sqrtf(dx * dx + dy * dy) / layers[k][2];
						if (d < 1.0f) {
							float g = 1.0f - d;
							float a = layers[k][6] * g * g * (3.0f - 2.0f * g) * g;
							float inv = 1.0f - a;
							pr = layers[k][3] * a + pr * inv;
							pg = layers[k][4] * a + pg * inv;
							pb = layers[k][5] * a + pb * inv;
							pa = a + pa * inv;
						}
					}
					float ex = span - fabsf(nx);
					float ey = span - fabsf(ny);
					float edge = ex < ey ? ex : ey;
					if (edge < 0.08f) {
						float ef = edge <= 0.0f ? 0.0f : edge / 0.08f;
						pr *= ef; pg *= ef; pb *= ef; pa *= ef;
					}
					size_t o = ((size_t)y * (size_t)sw + (size_t)x) * 4u;
					if (pa > 1e-4f) {
						float inva = 1.0f / pa;
						float rr = pr * inva, gg = pg * inva, bb = pb * inva;
						sbuf[o + 0] = (uint8_t)(rr > 255.0f ? 255.0f : rr + 0.5f);
						sbuf[o + 1] = (uint8_t)(gg > 255.0f ? 255.0f : gg + 0.5f);
						sbuf[o + 2] = (uint8_t)(bb > 255.0f ? 255.0f : bb + 0.5f);
						sbuf[o + 3] = (uint8_t)(pa > 1.0f ? 255.0f : pa * 255.0f + 0.5f);
					} else {
						sbuf[o + 0] = 232; sbuf[o + 1] = 240; sbuf[o + 2] = 252; sbuf[o + 3] = 0;
					}
				}
			}
			int sid = rf3r_texture_create(sbuf, sw, sh, 1);
			free(sbuf);
			if (sid > 0) {
				host_tex_register(sid, sw, sh, 4, 1, "");
				JS_SetPropertyStr(ctx, map, "seaCloud", JS_NewInt32(ctx, sid));
			}
		}
	}
	return map;
}

static JSValue js_dump_skin(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (!g_dump_skins_dir[0] || argc < 5)
		return JS_UNDEFINED;
	const char *name = JS_ToCString(ctx, argv[0]);
	size_t len = 0;
	uint8_t *px = JS_GetArrayBuffer(ctx, &len, argv[1]);
	int32_t w = 0, h = 0, lin = 1;
	JS_ToInt32(ctx, &w, argv[2]);
	JS_ToInt32(ctx, &h, argv[3]);
	JS_ToInt32(ctx, &lin, argv[4]);
	if (name && px && w > 0 && h > 0 && len >= (size_t)w * (size_t)h * 4u) {
		char outp[680];
		snprintf(outp, sizeof outp, "%s/%s.bin", g_dump_skins_dir, name);
		uint16_t hdr[3] = { (uint16_t)w, (uint16_t)h, (uint16_t)lin };
		size_t tot = sizeof(hdr) + (size_t)w * (size_t)h * 4u;
		uint8_t *tmp = (uint8_t *)malloc(tot);
		if (tmp) {
			memcpy(tmp, hdr, sizeof hdr);
			memcpy(tmp + sizeof hdr, px, (size_t)w * (size_t)h * 4u);
			rf3_write_file(outp, tmp, tot);
			free(tmp);
		}
	}
	if (name) JS_FreeCString(ctx, name);
	return JS_UNDEFINED;
}

/* Reads raw binary PAK entry; automatically decompresses "R4AX" v1 zlib streams into ArrayBuffer! */
#define R4AX_MAGIC 0x58413452u /* "R4AX" */
static JSValue js_read_pak_bin(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *path = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	if (!path) return JS_NULL;
	size_t n = 0;
	uint8_t *raw = (uint8_t *)r4_pak_read(path, &n);
	JS_FreeCString(ctx, path);
	if (!raw || n == 0) {
		free(raw);
		return JS_NULL;
	}
	if (n >= 12) {
		uint32_t hdr[3];
		memcpy(hdr, raw, 12);
		if (hdr[0] == R4AX_MAGIC && hdr[1] == 1u && hdr[2] > 0u && hdr[2] <= (16u << 20)) {
			uLongf dst_len = (uLongf)hdr[2];
			uint8_t *out = (uint8_t *)malloc((size_t)dst_len);
			if (!out) { free(raw); return JS_NULL; }
			int zrc = uncompress(out, &dst_len, raw + 12, (uLong)(n - 12));
			free(raw);
			if (zrc != Z_OK || dst_len != (uLongf)hdr[2]) {
				free(out);
				return JS_NULL;
			}
			JSValue ab = JS_NewArrayBufferCopy(ctx, out, (size_t)dst_len);
			free(out);
			return ab;
		}
	}
	JSValue ab = JS_NewArrayBufferCopy(ctx, raw, n);
	free(raw);
	return ab;
}

static JSValue js_tex_rgba(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 3)
		return JS_NewInt32(ctx, 0);
	size_t len = 0;
	uint8_t *px = JS_GetArrayBuffer(ctx, &len, argv[0]);
	int32_t w = 0, h = 0, linear = 1;
	JS_ToInt32(ctx, &w, argv[1]);
	JS_ToInt32(ctx, &h, argv[2]);
	if (argc > 3)
		JS_ToInt32(ctx, &linear, argv[3]);
	if (!px || w <= 0 || h <= 0 || len < (size_t)w * (size_t)h * 4u)
		return JS_NewInt32(ctx, 0);
	int id = rf3r_texture_create(px, w, h, linear);
	if (id <= 0)
		return JS_NewInt32(ctx, 0);
	int slot = id & TEX_SLOT_MASK;
	if (slot > 0 && slot < MAX_TEXTURES) {
		g_tex[slot].used = 1;
		g_tex[slot].w = w;
		g_tex[slot].h = h;
		g_tex[slot].tex = id;
		g_tex[slot].pinned = 1;
		g_tex[slot].last_frame = g_frame_serial;
		g_tex[slot].bytes = (size_t)w * (size_t)h * 4u;
		g_tex_path[slot][0] = '\0';
	}
	return JS_NewInt32(ctx, id);
}

static JSValue js_tex_free(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t id = 0;
	if (argc > 0 && JS_ToInt32(ctx, &id, argv[0]) == 0 && id > 0)
		host_tex_destroy(id);
	return JS_UNDEFINED;
}

static JSValue js_tex_w(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t id = 0;
	if (argc > 0) JS_ToInt32(ctx, &id, argv[0]);
	r4_tex_t *t = host_tex(id);
	return JS_NewInt32(ctx, t ? t->w : 0);
}

static JSValue js_tex_h(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t id = 0;
	if (argc > 0) JS_ToInt32(ctx, &id, argv[0]);
	r4_tex_t *t = host_tex(id);
	return JS_NewInt32(ctx, t ? t->h : 0);
}

static JSValue js_tex_bytes(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val; (void)argc; (void)argv;
	return JS_NewFloat64(ctx, (double)rf3r_tex_bytes());
}

typedef struct {
	uint32_t last_frame;
	uint16_t slot;
} tex_evict_cand_t;

static int cmp_tex_evict_cand(const void *a, const void *b)
{
	uint32_t fa = ((const tex_evict_cand_t *)a)->last_frame;
	uint32_t fb = ((const tex_evict_cand_t *)b)->last_frame;
	return (fa > fb) - (fa < fb);
}

/* Single-pass LRU eviction over compact hot g_tex[] until rf3r_tex_bytes() <= max_bytes.
 * Returns a JS Array of evicted texture IDs so JS SpriteBank/GroundCache drops their map entries! */
static JSValue js_tex_trim(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int64_t max_bytes = 80LL * 1024 * 1024;
	int32_t min_idle = 120;
	if (argc > 0) JS_ToInt64(ctx, &max_bytes, argv[0]);
	if (argc > 1) JS_ToInt32(ctx, &min_idle, argv[1]);

	JSValue arr = JS_NewArray(ctx);
	uint32_t evicted_n = 0;
	if (rf3p_resources()->render_open || rf3r_tex_bytes() <= (long)max_bytes)
		return arr;

	tex_evict_cand_t cands[MAX_TEXTURES];
	int cand_n = 0;
	uint32_t now_f = g_frame_serial;
	uint32_t min_u = min_idle > 0 ? (uint32_t)min_idle : 0u;
	for (int i = 1; i < MAX_TEXTURES; i++) {
		if (!g_tex[i].used || g_tex[i].pinned)
			continue;
		if (now_f - g_tex[i].last_frame < min_u)
			continue;
		cands[cand_n].last_frame = g_tex[i].last_frame;
		cands[cand_n].slot = (uint16_t)i;
		cand_n++;
	}
	if (cand_n > 1)
		qsort(cands, (size_t)cand_n, sizeof(cands[0]), cmp_tex_evict_cand);
	for (int k = 0; k < cand_n && rf3r_tex_bytes() > (long)max_bytes; k++) {
		int s = (int)cands[k].slot;
		if (!g_tex[s].used) continue;
		int vid = g_tex[s].tex;
		host_tex_destroy(vid);
		JS_SetPropertyUint32(ctx, arr, evicted_n++, JS_NewInt32(ctx, vid));
	}
	return arr;
}

/* --- PAK & Save File I/O --------------------------------------------------- */
static JSValue js_read_text(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *path = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	if (!path)
		return JS_NULL;
	size_t n = 0;
	char *txt = (char *)r4_pak_read(path, &n);
	JS_FreeCString(ctx, path);
	if (!txt)
		return JS_NULL;
	JSValue v = JS_NewStringLen(ctx, txt, n);
	free(txt);
	return v;
}

static JSValue js_pak_exists(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *path = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	if (!path)
		return JS_FALSE;
	int ok = r4_pak_exists(path);
	JS_FreeCString(ctx, path);
	return JS_NewBool(ctx, ok);
}

static void sanitize_key(const char *in, char *out, size_t cap)
{
	size_t j = 0;
	for (size_t i = 0; in[i] && j + 1 < cap; i++) {
		char c = in[i];
		if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
		    c == '_' || c == '-' || c == '.')
			out[j++] = c;
		else
			out[j++] = '_';
	}
	out[j] = '\0';
}

/* localStorage backing in ux0:data/Rich4/ls_<key>.dat */
typedef struct {
	JSContext *ctx;
	JSValue arr;
	uint32_t idx;
} ls_visit_t;

static int ls_visitor_cb(const char *name, void *opaque)
{
	ls_visit_t *v = (ls_visit_t *)opaque;
	size_t n = strlen(name);
	if (n > 7 && !strncmp(name, "ls_", 3) && !strcmp(name + n - 4, ".dat")) {
		JS_SetPropertyUint32(v->ctx, v->arr, v->idx++, JS_NewStringLen(v->ctx, name + 3, n - 7));
	}
	return 0;
}

static JSValue js_storage_keys(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val; (void)argc; (void)argv;
	JSValue arr = JS_NewArray(ctx);
	ls_visit_t v = { ctx, arr, 0 };
	rf3_visit_files(g_data_dir, ls_visitor_cb, &v);
	return arr;
}

static JSValue js_storage_get(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *k = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	if (!k)
		return JS_NULL;
	char sk[128], full[680];
	sanitize_key(k, sk, sizeof sk);
	JS_FreeCString(ctx, k);
	snprintf(full, sizeof full, "%s/ls_%s.dat", g_data_dir, sk);
	size_t n = 0;
	char *buf = (char *)rf3_read_file(full, &n);
	if (!buf)
		return JS_NULL;
	JSValue v = JS_NewStringLen(ctx, buf, n);
	free(buf);
	return v;
}

static JSValue js_storage_set(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *k = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	if (!k)
		return JS_UNDEFINED;
	char sk[128], full[680];
	sanitize_key(k, sk, sizeof sk);
	JS_FreeCString(ctx, k);
	snprintf(full, sizeof full, "%s/ls_%s.dat", g_data_dir, sk);
	if (argc < 2 || JS_IsNull(argv[1]) || JS_IsUndefined(argv[1])) {
		rf3_delete_file(full);
		return JS_UNDEFINED;
	}
	size_t vlen = 0;
	const char *val = JS_ToCStringLen(ctx, &vlen, argv[1]);
	if (val) {
		rf3_write_file(full, val, vlen);
		JS_FreeCString(ctx, val);
	}
	return JS_UNDEFINED;
}

/* Dedicated Save Slots in ux0:data/Rich4/saves/slot-<N>.json */
static JSValue js_save_read(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t slot = 0;
	if (argc < 1 || JS_ToInt32(ctx, &slot, argv[0]) < 0 || slot < 0 || slot > 32)
		return JS_NULL;
	char full[680];
	snprintf(full, sizeof full, "%s/saves/slot-%d.json", g_data_dir, (int)slot);
	size_t n = 0;
	char *buf = (char *)rf3_read_file(full, &n);
	if (!buf)
		return JS_NULL;
	JSValue v = JS_NewStringLen(ctx, buf, n);
	free(buf);
	return v;
}

static JSValue js_save_write(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t slot = 0;
	if (argc < 2 || JS_ToInt32(ctx, &slot, argv[0]) < 0 || slot < 0 || slot > 32)
		return JS_FALSE;
	char full[680];
	snprintf(full, sizeof full, "%s/saves/slot-%d.json", g_data_dir, (int)slot);
	if (JS_IsNull(argv[1]) || JS_IsUndefined(argv[1])) {
		return JS_NewBool(ctx, rf3_delete_file(full) == 0);
	}
	size_t len = 0;
	const char *txt = JS_ToCStringLen(ctx, &len, argv[1]);
	if (!txt)
		return JS_FALSE;
	int rc = rf3_write_file(full, txt, len);
	JS_FreeCString(ctx, txt);
	return JS_NewBool(ctx, rc == 0);
}

/* --- Text Handles (M58 GXM-safe interned text) ----------------------------- */
static JSValue js_text_make(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 2)
		return JS_NewInt32(ctx, 0);
	const char *s = JS_ToCString(ctx, argv[0]);
	if (!s)
		return JS_NewInt32(ctx, 0);
	int32_t px = 15, stroke = 0;
	double spacing = 0.0;
	JS_ToInt32(ctx, &px, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &stroke, argv[2]);
	if (argc > 3) JS_ToFloat64(ctx, &spacing, argv[3]);
	int h = rf3_text_alloc_layout(s, px, stroke, (float)spacing);
	JS_FreeCString(ctx, s);
	return JS_NewInt32(ctx, h);
}

static JSValue js_text_w(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t h = 0;
	if (argc > 0) JS_ToInt32(ctx, &h, argv[0]);
	return JS_NewFloat64(ctx, rf3_text_width(h));
}

static JSValue js_text_h(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t h = 0;
	if (argc > 0) JS_ToInt32(ctx, &h, argv[0]);
	return JS_NewFloat64(ctx, rf3_text_height(h));
}

static JSValue js_text_free(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t h = 0;
	if (argc > 0 && JS_ToInt32(ctx, &h, argv[0]) == 0 && h > 0)
		rf3_text_free(h);
	return JS_UNDEFINED;
}

static JSValue js_text_measure(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 2) return JS_NewFloat64(ctx, 0.0);
	const char *s = JS_ToCString(ctx, argv[0]);
	int32_t px = 15, stroke = 0;
	JS_ToInt32(ctx, &px, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &stroke, argv[2]);
	float w = 0.0f, h = 0.0f;
	if (s) {
		rf3_text_measure_bounds(s, px, stroke, 0.0f, &w, &h);
		JS_FreeCString(ctx, s);
	}
	return JS_NewFloat64(ctx, w);
}

/* --- Audio Bindings -------------------------------------------------------- */
static JSValue js_sound_reg(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 2) return JS_UNDEFINED;
	const char *k = JS_ToCString(ctx, argv[0]);
	const char *p = JS_ToCString(ctx, argv[1]);
	if (k && p) rf3_audio_register(k, p);
	if (k) JS_FreeCString(ctx, k);
	if (p) JS_FreeCString(ctx, p);
	return JS_UNDEFINED;
}

static JSValue js_sound_play(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 1) return JS_NewInt32(ctx, 0);
	const char *k = JS_ToCString(ctx, argv[0]);
	int32_t loop = 0, vol = 200;
	if (argc > 1) JS_ToInt32(ctx, &loop, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &vol, argv[2]);
	int r = k ? rf3_audio_play(k, loop, vol) : 0;
	if (k) JS_FreeCString(ctx, k);
	return JS_NewInt32(ctx, r);
}

static JSValue js_sound_stop(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 1 || JS_IsNull(argv[0]) || JS_IsUndefined(argv[0])) {
		rf3_audio_stop_all();
		return JS_UNDEFINED;
	}
	const char *k = JS_ToCString(ctx, argv[0]);
	if (k) {
		rf3_audio_stop(k);
		JS_FreeCString(ctx, k);
	}
	return JS_UNDEFINED;
}

static JSValue js_speech_play(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 1) return JS_NewInt32(ctx, 0);
	const char *p = JS_ToCString(ctx, argv[0]);
	int32_t vol = 220;
	if (argc > 1) JS_ToInt32(ctx, &vol, argv[1]);
	int r = p ? rf3_audio_speech_play(p, vol) : 0;
	if (p) JS_FreeCString(ctx, p);
	return JS_NewInt32(ctx, r);
}

static JSValue js_speech_stop(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)ctx; (void)this_val; (void)argc; (void)argv;
	rf3_audio_speech_stop();
	return JS_UNDEFINED;
}

static JSValue js_music_play(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 1 || JS_IsNull(argv[0])) {
		rf3_audio_music_stop();
		return JS_NewInt32(ctx, 0);
	}
	const char *p = JS_ToCString(ctx, argv[0]);
	int32_t vol = 180;
	if (argc > 1) JS_ToInt32(ctx, &vol, argv[1]);
	int r = p ? rf3_audio_music_play(p, vol) : 0;
	if (p) JS_FreeCString(ctx, p);
	return JS_NewInt32(ctx, r);
}

static JSValue js_music_push(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	if (argc < 1) return JS_NewInt32(ctx, 0);
	const char *p = JS_ToCString(ctx, argv[0]);
	int32_t vol = 180;
	if (argc > 1) JS_ToInt32(ctx, &vol, argv[1]);
	int r = p ? rf3_audio_music_push(p, vol) : 0;
	if (p) JS_FreeCString(ctx, p);
	return JS_NewInt32(ctx, r);
}

static JSValue js_music_pop(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t vol = 180;
	if (argc > 0) JS_ToInt32(ctx, &vol, argv[0]);
	return JS_NewInt32(ctx, rf3_audio_music_pop(vol));
}

static JSValue js_music_stop(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)ctx; (void)this_val; (void)argc; (void)argv;
	rf3_audio_music_stop();
	return JS_UNDEFINED;
}

static JSValue js_music_vol(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t vol = 180;
	if (argc > 0) JS_ToInt32(ctx, &vol, argv[0]);
	rf3_audio_music_set_volume(vol);
	return JS_UNDEFINED;
}

static JSValue js_weather_audio(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t rain = 0, wind = 0, thunder = 0;
	if (argc > 0) JS_ToInt32(ctx, &rain, argv[0]);
	if (argc > 1) JS_ToInt32(ctx, &wind, argv[1]);
	if (argc > 2) JS_ToInt32(ctx, &thunder, argv[2]);
	rf3_audio_weather(rain, wind, thunder);
	return JS_UNDEFINED;
}

/* --- Frame Command Buffer Submission (M58 pre-frame upload + GXM flush) ---- */
static JSValue js_prepare_frame(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	double t0 = rf3_now_ms();
	int32_t n = 0;
	if (argc > 0) JS_ToInt32(ctx, &n, argv[0]);
	if (n < 0) n = 0;
	if (n > CMD_CAPACITY) n = CMD_CAPACITY;
	int32_t last_tex = -1;
	int32_t last_text = -1;
	for (int i = 0; i < n; i++) {
		const int32_t *c = &g_cmds[(size_t)i * CMD_STRIDE];
		int kind = c[0] & 0xff;
		if (kind == 2) {
			int32_t th = c[1];
			if (th != last_text) {
				rf3_text_prepare_handle(th);
				last_text = th;
			}
		} else if (kind == 0 || kind == 3 || kind == 5) {
			int32_t tid = c[1];
			if (tid != last_tex) {
				host_tex_touch(tid);
				last_tex = tid;
			}
		}
	}
	rf3_font_upload_dirty();
	g_perf_prep_ms = (float)(rf3_now_ms() - t0);
	return JS_UNDEFINED;
}

static JSValue js_begin(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	int32_t color = 0xFF0B2427;
	if (argc > 0) JS_ToInt32(ctx, &color, argv[0]);
	rf3r_begin_frame((uint32_t)color);
	return JS_UNDEFINED;
}

static JSValue js_flush(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	static const float INV16 = 0.0625f;          /* 1.0f / 16.0f exact */
	static const float INV4096 = 0.000244140625f; /* 1.0f / 4096.0f exact */
	double t0 = rf3_now_ms();
	int32_t n = 0;
	if (argc > 0) JS_ToInt32(ctx, &n, argv[0]);
	if (n < 0) n = 0;
	if (n > CMD_CAPACITY) n = CMD_CAPACITY;
	int cur_add = 0;
	for (int i = 0; i < n; i++) {
		const int32_t *c = &g_cmds[(size_t)i * CMD_STRIDE];
		int raw_kind = c[0];
		int want_add = (raw_kind & 0x100) != 0;
		int kind = raw_kind & 0xff;
		if (kind != 2 && kind != 4) {
			if (want_add != cur_add) {
				rf3r_set_blend_add(want_add);
				cur_add = want_add;
			}
		} else if (cur_add) {
			rf3r_set_blend_add(0);
			cur_add = 0;
		}
		switch (kind) {
		case 0:
			rf3r_quad(c[1], (float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16,
			          (float)c[6] * INV4096, (float)c[7] * INV4096, (float)c[8] * INV4096, (float)c[9] * INV4096,
			          (uint32_t)c[10]);
			break;
		case 1:
			rf3r_rect((float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16, (uint32_t)c[10]);
			break;
		case 2:
			rf3_text_draw_handle(c[1], (float)c[2] * INV16, (float)c[3] * INV16, (uint32_t)c[10]);
			break;
		case 3:
			rf3r_quad_rot(c[1], (float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16,
			              (float)c[6] * INV4096, (float)c[7] * INV4096, (float)c[8] * INV4096, (float)c[9] * INV4096,
			              (uint32_t)c[10], (float)c[11] * INV4096, (float)c[12] * INV4096);
			break;
		case 4:
			rf3r_set_clip(c[1], (float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16);
			break;
		case 5: {
			float u0 = (float)(c[11] & 0xffff) * INV4096;
			float v0 = (float)(((uint32_t)c[11] >> 16) & 0xffff) * INV4096;
			float u1 = (float)(c[12] & 0xffff) * INV4096;
			float v1 = (float)(((uint32_t)c[12] >> 16) & 0xffff) * INV4096;
			rf3r_quad_4v(c[1], (float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16,
			             (float)c[6] * INV16, (float)c[7] * INV16, (float)c[8] * INV16, (float)c[9] * INV16,
			             u0, v0, u1, v1, (uint32_t)c[10]);
			break;
		}
		case 6:
			rf3r_line((float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16,
			          (float)c[6] * INV16, (uint32_t)c[10]);
			break;
		case 7:
			rf3r_grad_rect_v((float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16,
			                 (uint32_t)c[10], (uint32_t)c[11]);
			break;
		case 8:
			rf3r_poly4_col((float)c[2] * INV16, (float)c[3] * INV16, (float)c[4] * INV16, (float)c[5] * INV16,
			               (float)c[6] * INV16, (float)c[7] * INV16, (float)c[8] * INV16, (float)c[9] * INV16,
			               (uint32_t)c[10]);
			break;
		default:
			break;
		}
	}
	if (cur_add)
		rf3r_set_blend_add(0);
	rf3r_set_clip(0, 0, 0, 0, 0);
	g_perf_flush_ms = (float)(rf3_now_ms() - t0);
	return JS_UNDEFINED;
}

static JSValue js_end(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)ctx; (void)this_val; (void)argc; (void)argv;
	double t0 = rf3_now_ms();
	rf3r_end_frame();
	g_perf_end_ms = (float)(rf3_now_ms() - t0);
	g_perf_draws = rf3r_draw_calls();
#ifdef RF3_RENDERER_HAS_BATCH
#if RF3_RENDERER_HAS_BATCH
	g_perf_batches = rf3r_batch_calls();
	g_perf_bquads = rf3r_batch_quads();
#endif
#endif
	return JS_UNDEFINED;
}

static JSValue js_perf(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val; (void)argc; (void)argv;
	JSValue arr = JS_NewArray(ctx);
	JS_SetPropertyUint32(ctx, arr, 0, JS_NewFloat64(ctx, g_perf_prep_ms));
	JS_SetPropertyUint32(ctx, arr, 1, JS_NewFloat64(ctx, g_perf_flush_ms));
	JS_SetPropertyUint32(ctx, arr, 2, JS_NewFloat64(ctx, g_perf_end_ms));
	JS_SetPropertyUint32(ctx, arr, 3, JS_NewInt32(ctx, g_perf_draws));
	JS_SetPropertyUint32(ctx, arr, 4, JS_NewInt32(ctx, g_perf_batches));
	JS_SetPropertyUint32(ctx, arr, 5, JS_NewInt32(ctx, g_perf_bquads));
	return arr;
}

static JSValue js_now(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val; (void)argc; (void)argv;
	return JS_NewFloat64(ctx, game_now_ms());
}

static JSValue js_dt(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val; (void)argc; (void)argv;
	double now = game_now_ms();
	double dt = now - g_last_ms;
	g_last_ms = now;
	if (dt < 0.0) dt = 0.0;
	if (dt > 50.0) dt = 50.0;
	return JS_NewFloat64(ctx, dt);
}

static JSValue js_log_fn(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *s = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	if (s) {
		rf3_log("%s", s);
		JS_FreeCString(ctx, s);
	}
	return JS_UNDEFINED;
}

static JSValue js_shot(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val;
	const char *p = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	if (p) {
		rf3_capture_ppm(p);
		JS_FreeCString(ctx, p);
	}
	return JS_UNDEFINED;
}

static JSValue js_quit(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)ctx; (void)this_val; (void)argc; (void)argv;
	g_plat.quit = 1;
	return JS_UNDEFINED;
}

static JSValue js_gc_hint(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
	(void)this_val; (void)argc; (void)argv;
	JSRuntime *rt = JS_GetRuntime(ctx);
	JS_RunGC(rt);
#ifdef __vita__
	JSMemoryUsage mu;
	JS_ComputeMemoryUsage(rt, &mu);
	size_t live = (mu.malloc_size > 0) ? (size_t)mu.malloc_size : 0u;
	size_t thresh = live + live / 2u;
	if (thresh < R4_VITA_GC_THRESH) thresh = R4_VITA_GC_THRESH;
	if (thresh > (96u * 1024u * 1024u)) thresh = 96u * 1024u * 1024u;
	JS_SetGCThreshold(rt, thresh);
#endif
	return JS_UNDEFINED;
}

/* --- Bytecode Cache (app0:assets/rich4_bundle.qbc + ux0:data/Rich4/jsbc.bin) - */
#define BC_MAGIC 0x43423452u /* "R4BC" */
#define BC_VERSION 2u /* v2: stripped source & debug info (smaller, faster JS_ReadObject!) */

typedef struct {
	uint32_t magic;
	uint32_t version;
	uint32_t hash;
	uint32_t len;
} bc_hdr_t;

static uint32_t fnv1a_step(uint32_t h, const void *data, size_t len)
{
	const uint8_t *p = (const uint8_t *)data;
	for (size_t i = 0; i < len; i++) {
		h ^= p[i];
		h *= 16777619u;
	}
	return h;
}

static int compile_bc_offline(const char *in_js, const char *out_qbc)
{
	size_t n = 0;
	uint8_t *raw = (uint8_t *)rf3_read_file(in_js, &n);
	if (!raw || n == 0) {
		fprintf(stderr, "compile-bc: cannot read %s\n", in_js);
		free(raw);
		return 1;
	}
	char *src = (char *)realloc(raw, n + 1u);
	if (!src) {
		free(raw);
		return 1;
	}
	src[n] = '\0';
	uint32_t h = fnv1a_step(2166136261u, src, n);

	JSRuntime *rt = JS_NewRuntime();
	JSContext *ctx = rt ? JS_NewContext(rt) : NULL;
	if (!ctx) {
		free(src);
		return 1;
	}
	JSValue fn = JS_Eval(ctx, src, n, "rich4_bundle.js",
	                     JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_COMPILE_ONLY);
	free(src);
	if (JS_IsException(fn)) {
		report_exception(ctx, "compile-bc");
		JS_FreeValue(ctx, fn);
		JS_FreeContext(ctx);
		JS_FreeRuntime(rt);
		return 1;
	}
	size_t blen = 0;
	uint8_t *bcode = JS_WriteObject(ctx, &blen, fn,
	                                JS_WRITE_OBJ_BYTECODE | JS_WRITE_OBJ_STRIP_SOURCE | JS_WRITE_OBJ_STRIP_DEBUG);
	JS_FreeValue(ctx, fn);
	if (!bcode || blen == 0) {
		fprintf(stderr, "compile-bc: JS_WriteObject failed\n");
		JS_FreeContext(ctx);
		JS_FreeRuntime(rt);
		return 1;
	}
	bc_hdr_t hdr = { BC_MAGIC, BC_VERSION, h, (uint32_t)blen };
	uint8_t *out = (uint8_t *)malloc(sizeof(hdr) + blen);
	int rc = 1;
	if (out) {
		memcpy(out, &hdr, sizeof hdr);
		memcpy(out + sizeof hdr, bcode, blen);
		rc = rf3_write_file(out_qbc, out, sizeof(hdr) + blen) == 0 ? 0 : 1;
		free(out);
	}
	fprintf(stderr, "compile-bc: wrote %s (%u KiB stripped bytecode, hash=0x%08x)\n",
	        out_qbc, (unsigned)((sizeof(hdr) + blen) / 1024u), h);
	js_free(ctx, bcode);
	JS_FreeContext(ctx);
	JS_FreeRuntime(rt);
	return rc;
}

/* --- Desktop CLI scripted events for automated headless testing ------------ */
typedef struct {
	int frame;
	int kind; /* 1=btn, 2=touch, 3=eval */
	int a, b;
	const char *code;
} cli_ev_t;

#define MAX_CLI_EV 128
static cli_ev_t g_cli_ev[MAX_CLI_EV];
static int g_cli_ev_n = 0;

int main(int argc, char **argv)
{
	int run_frames = 0;
	const char *shot_path = NULL;
	const char *boot_shot_path = NULL;
	int boot_shot_pct = 62;
	const char *init_eval = NULL;

	for (int i = 1; i < argc; i++) {
		if (!strcmp(argv[i], "--compile-bc") && i + 2 < argc) {
			return compile_bc_offline(argv[i + 1], argv[i + 2]);
		} else if (!strcmp(argv[i], "--dump-skins") && i + 1 < argc) {
			snprintf(g_dump_skins_dir, sizeof g_dump_skins_dir, "%s", argv[++i]);
		} else if (!strcmp(argv[i], "--root") && i + 1 < argc) {
			snprintf(g_root, sizeof g_root, "%s", argv[++i]);
		} else if (!strcmp(argv[i], "--data") && i + 1 < argc) {
			snprintf(g_data_dir, sizeof g_data_dir, "%s", argv[++i]);
			snprintf(g_bc_cache, sizeof g_bc_cache, "%s/jsbc.bin", g_data_dir);
		} else if (!strcmp(argv[i], "--frames") && i + 1 < argc) {
			run_frames = atoi(argv[++i]);
		} else if (!strcmp(argv[i], "--shot") && i + 1 < argc) {
			shot_path = argv[++i];
		} else if (!strcmp(argv[i], "--boot-shot") && i + 1 < argc) {
			boot_shot_path = argv[++i];
			g_boot_ui = 1;
		} else if (!strcmp(argv[i], "--boot-pct") && i + 1 < argc) {
			boot_shot_pct = atoi(argv[++i]);
		} else if (!strcmp(argv[i], "--eval") && i + 1 < argc) {
			init_eval = argv[++i];
		} else if (!strcmp(argv[i], "--eval-at") && i + 2 < argc && g_cli_ev_n < MAX_CLI_EV) {
			g_cli_ev[g_cli_ev_n].frame = atoi(argv[++i]);
			g_cli_ev[g_cli_ev_n].kind = 3;
			g_cli_ev[g_cli_ev_n].code = argv[++i];
			g_cli_ev_n++;
		} else if (!strcmp(argv[i], "--btn") && i + 2 < argc && g_cli_ev_n < MAX_CLI_EV) {
			g_cli_ev[g_cli_ev_n].frame = atoi(argv[++i]);
			g_cli_ev[g_cli_ev_n].kind = 1;
			g_cli_ev[g_cli_ev_n].a = (int)strtol(argv[++i], NULL, 0);
			g_cli_ev_n++;
		} else if (!strcmp(argv[i], "--touch") && i + 3 < argc && g_cli_ev_n < MAX_CLI_EV) {
			g_cli_ev[g_cli_ev_n].frame = atoi(argv[++i]);
			g_cli_ev[g_cli_ev_n].kind = 2;
			g_cli_ev[g_cli_ev_n].a = atoi(argv[++i]);
			g_cli_ev[g_cli_ev_n].b = atoi(argv[++i]);
			g_cli_ev_n++;
		}
	}

	ensure_host_dirs();
	if (rf3_platform_init(&g_plat, "RichMan 4 PS Vita", 960, 544) < 0)
		return 1;
#ifdef RF3_RENDERER_HAS_BATCH
#if RF3_RENDERER_HAS_BATCH
	rf3r_set_batching(1);
#endif
#endif
	rf3r_set_view(1.0f, 0.0f, 0.0f);

	char pak_full[640], font_full[640];
	resolve_app_path("assets/rich4.pak", pak_full, sizeof pak_full);
	r4_pak_init(pak_full);
	r4_tex_worker_init();

	/* Show HD Title Backdrop immediately (< 0.15s) BEFORE reading 33 MiB font_atlas.bin! */
	boot_ui_present_backdrop();

	resolve_app_path("assets/font_atlas.bin", font_full, sizeof font_full);
	rf3_font_set_scale(1.0f);
	rf3_font_set_text_scale(1.0f);
	if (rf3_font_init(font_full) < 0) {
		rf3_log("fatal: cannot initialize font atlas %s", font_full);
		return 1;
	}

	boot_ui_init();
	if (boot_shot_path) {
		boot_ui_present((float)boot_shot_pct * 0.01f, "正在加载游戏规则与数据...", 1);
		rf3_capture_ppm(boot_shot_path);
		boot_ui_finish();
		r4_pak_shutdown();
		rf3_platform_shutdown(&g_plat);
		return 0;
	}
	boot_ui_present(0.12f, "正在初始化音频与引擎...", 1);
	rf3_audio_init();

	JSRuntime *rt = JS_NewRuntime();
	if (!rt)
		return 1;
	JS_SetMemoryLimit(rt, 96u * 1024u * 1024u);
	JS_SetMaxStackSize(rt, 2u * 1024u * 1024u);
#ifdef __vita__
	JS_SetGCThreshold(rt, R4_VITA_GC_THRESH);
#endif
	JSContext *ctx = JS_NewContext(rt);
	if (!ctx)
		return 1;
	g_ctx = ctx;

	size_t cmd_bytes = (size_t)CMD_CAPACITY * CMD_STRIDE * sizeof(int32_t);
	g_cmds = (int32_t *)calloc(1, cmd_bytes);
	if (!g_cmds)
		return 1;

	JSValue global = JS_GetGlobalObject(ctx);
	#define FN(name, func, nargs) JS_SetPropertyStr(ctx, global, name, JS_NewCFunction(ctx, func, name, nargs))
	FN("__log", js_log_fn, 1);
	FN("__now", js_now, 0);
	FN("__dt", js_dt, 0);
	FN("__tex_load", js_tex_load, 3);
	FN("__tex_rgba", js_tex_rgba, 4);
	FN("__tex_free", js_tex_free, 1);
	FN("__tex_w", js_tex_w, 1);
	FN("__tex_h", js_tex_h, 1);
	FN("__tex_bytes", js_tex_bytes, 0);
	FN("__tex_trim", js_tex_trim, 2);
	FN("__tex_prefetch", js_tex_prefetch, 4);
	FN("__tex_poll_ready", js_tex_poll_ready, 1);
	FN("__tex_cancel_bg", js_tex_cancel_bg, 0);
	FN("__load_ui_skins", js_load_ui_skins, 0);
	FN("__dump_skin", js_dump_skin, 5);
	FN("__read_pak_bin", js_read_pak_bin, 1);
	FN("__read_text", js_read_text, 1);
	FN("__pak_exists", js_pak_exists, 1);
	FN("__storage_keys", js_storage_keys, 0);
	FN("__storage_get", js_storage_get, 1);
	FN("__storage_set", js_storage_set, 2);
	FN("__save_read", js_save_read, 1);
	FN("__save_write", js_save_write, 2);
	FN("__text_make", js_text_make, 4);
	FN("__text_w", js_text_w, 1);
	FN("__text_h", js_text_h, 1);
	FN("__text_free", js_text_free, 1);
	FN("__text_measure", js_text_measure, 3);
	FN("__sound_reg", js_sound_reg, 2);
	FN("__sound_play", js_sound_play, 3);
	FN("__sound_stop", js_sound_stop, 1);
	FN("__speech_play", js_speech_play, 2);
	FN("__speech_stop", js_speech_stop, 0);
	FN("__music_play", js_music_play, 2);
	FN("__music_push", js_music_push, 2);
	FN("__music_pop", js_music_pop, 1);
	FN("__music_stop", js_music_stop, 0);
	FN("__music_vol", js_music_vol, 1);
	FN("__weather_audio", js_weather_audio, 3);
	FN("__prepare_frame", js_prepare_frame, 1);
	FN("__begin", js_begin, 1);
	FN("__flush", js_flush, 1);
	FN("__end", js_end, 0);
	FN("__shot", js_shot, 1);
	FN("__quit", js_quit, 0);
	FN("__gc_hint", js_gc_hint, 0);
	FN("__perf", js_perf, 0);
	FN("__boot_progress", js_boot_progress, 2);
	#undef FN

	JSValue cbuf = JS_NewArrayBuffer(ctx, (uint8_t *)g_cmds, cmd_bytes, cmd_bytes, NULL, NULL, true);
	JSValue ibuf = JS_NewArrayBuffer(ctx, (uint8_t *)g_input_buf, sizeof g_input_buf, sizeof g_input_buf, NULL, NULL, true);
	JS_SetPropertyStr(ctx, global, "__cmds_buf", cbuf);
	JS_SetPropertyStr(ctx, global, "__input_buf", ibuf);
	JS_FreeValue(ctx, global);

	const char *bind_js =
		"var __r4 = {"
		" log: __log, now: __now, dt: __dt,"
		" cmds: new Int32Array(__cmds_buf), input: new Int32Array(__input_buf),"
		" tex_load: __tex_load, tex_rgba: __tex_rgba, tex_free: __tex_free,"
		" tex_w: __tex_w, tex_h: __tex_h, tex_bytes: __tex_bytes, tex_trim: __tex_trim,"
		" tex_prefetch: __tex_prefetch, tex_poll_ready: __tex_poll_ready, tex_cancel_bg: __tex_cancel_bg,"
		" load_ui_skins: __load_ui_skins, dump_skin: __dump_skin, read_pak_bin: __read_pak_bin,"
		" read_text: __read_text, pak_exists: __pak_exists,"
		" storage_keys: __storage_keys, storage_get: __storage_get, storage_set: __storage_set,"
		" save_read: __save_read, save_write: __save_write,"
		" text_make: __text_make, text_w: __text_w, text_h: __text_h, text_free: __text_free, text_measure: __text_measure,"
		" sound_reg: __sound_reg, sound_play: __sound_play, sound_stop: __sound_stop,"
		" speech_play: __speech_play, speech_stop: __speech_stop,"
		" music_play: __music_play, music_push: __music_push, music_pop: __music_pop, music_stop: __music_stop, music_vol: __music_vol, weather_audio: __weather_audio,"
		" prepare_frame: __prepare_frame, begin: __begin, flush: __flush, end: __end,"
		" shot: __shot, quit: __quit, gc_hint: __gc_hint, perf: __perf, boot_progress: __boot_progress"
		"}; var __rf3 = __r4;";
	if (eval_script(ctx, bind_js, strlen(bind_js), "bind.js") < 0)
		return 1;

	boot_ui_present(0.24f, "正在读取游戏脚本...", 1);
	char *prelude_src = NULL, *bundle_src = NULL;
	size_t prelude_len = 0, bundle_len = 0;
	if (load_js_source("assets/prelude.js", &prelude_src, &prelude_len) < 0)
		return 1;
	if (eval_script(ctx, prelude_src, prelude_len, "prelude.js") < 0)
		return 1;

	boot_ui_present(0.42f, "正在加载游戏规则与数据...", 1);
	double t_boot = rf3_now_ms();
	int loaded_bc = 0;

	/* Fast Path 1: Pre-compiled stripped bytecode shipped right inside VPK (assets/rich4_bundle.qbc)!
	 * Skips reading/hashing rich4_bundle.js AND eliminates first-boot compilation entirely! */
	{
		char qbc_full[640];
		resolve_app_path("assets/rich4_bundle.qbc", qbc_full, sizeof qbc_full);
		size_t qbc_len = 0;
		uint8_t *qbc_raw = (uint8_t *)rf3_read_file(qbc_full, &qbc_len);
		if (qbc_raw && qbc_len > sizeof(bc_hdr_t)) {
			bc_hdr_t hdr;
			memcpy(&hdr, qbc_raw, sizeof hdr);
			if (hdr.magic == BC_MAGIC && hdr.version == BC_VERSION &&
			    sizeof(hdr) + hdr.len <= qbc_len) {
				JSValue fn = JS_ReadObject(ctx, qbc_raw + sizeof(hdr), hdr.len, JS_READ_OBJ_BYTECODE);
				free(qbc_raw);
				qbc_raw = NULL;
				if (!JS_IsException(fn)) {
					boot_ui_present(0.62f, "正在初始化游戏界面...", 1);
					JSValue rv = JS_EvalFunction(ctx, fn);
					if (!JS_IsException(rv)) {
						JS_FreeValue(ctx, rv);
						loaded_bc = 1;
						rf3_log("boot: loaded precompiled QBC in %.1f ms", rf3_now_ms() - t_boot);
					} else {
						report_exception(ctx, "qbc eval");
						JS_FreeValue(ctx, rv);
					}
				} else {
					JS_FreeValue(ctx, JS_GetException(ctx));
				}
			}
		}
		free(qbc_raw);
	}

	/* Fallback Path 2: Load rich4_bundle.js + runtime ux0:data/Rich4/jsbc.bin cache */
	if (!loaded_bc) {
		if (load_js_source("assets/rich4_bundle.js", &bundle_src, &bundle_len) < 0)
			return 1;
		uint32_t bc_hash = fnv1a_step(2166136261u, prelude_src, prelude_len);
		bc_hash = fnv1a_step(bc_hash, bundle_src, bundle_len);

		size_t bc_raw_len = 0;
		uint8_t *bc_raw = g_bc_cache[0] ? (uint8_t *)rf3_read_file(g_bc_cache, &bc_raw_len) : NULL;
		if (bc_raw && bc_raw_len > sizeof(bc_hdr_t)) {
			bc_hdr_t hdr;
			memcpy(&hdr, bc_raw, sizeof hdr);
			if (hdr.magic == BC_MAGIC && hdr.version == BC_VERSION && hdr.hash == bc_hash &&
			    sizeof(hdr) + hdr.len <= bc_raw_len) {
				JSValue fn = JS_ReadObject(ctx, bc_raw + sizeof(hdr), hdr.len, JS_READ_OBJ_BYTECODE);
				if (!JS_IsException(fn)) {
					boot_ui_present(0.62f, "正在初始化游戏界面...", 1);
					JSValue rv = JS_EvalFunction(ctx, fn);
					if (!JS_IsException(rv)) {
						JS_FreeValue(ctx, rv);
						loaded_bc = 1;
						rf3_log("boot: loaded bytecode cache in %.1f ms", rf3_now_ms() - t_boot);
					} else {
						report_exception(ctx, "bytecode eval");
						JS_FreeValue(ctx, rv);
						rf3_delete_file(g_bc_cache);
					}
				} else {
					JS_FreeValue(ctx, JS_GetException(ctx));
					rf3_delete_file(g_bc_cache);
				}
			}
		}
		free(bc_raw);

		if (!loaded_bc) {
			JSValue fn = JS_Eval(ctx, bundle_src, bundle_len, "rich4_bundle.js",
			                     JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_COMPILE_ONLY);
			if (JS_IsException(fn)) {
				report_exception(ctx, "compile rich4_bundle.js");
				return 1;
			}
			boot_ui_present(0.62f, "正在优化启动缓存...", 1);
			size_t blen = 0;
			uint8_t *bcode = JS_WriteObject(ctx, &blen, fn,
			                                JS_WRITE_OBJ_BYTECODE | JS_WRITE_OBJ_STRIP_SOURCE | JS_WRITE_OBJ_STRIP_DEBUG);
			JSValue rv = JS_EvalFunction(ctx, fn);
			if (JS_IsException(rv)) {
				if (bcode) js_free(ctx, bcode);
				report_exception(ctx, "run rich4_bundle.js");
				return 1;
			}
			JS_FreeValue(ctx, rv);
			if (bcode && blen > 0 && g_bc_cache[0]) {
				bc_hdr_t hdr = { BC_MAGIC, BC_VERSION, bc_hash, (uint32_t)blen };
				uint8_t *out = (uint8_t *)malloc(sizeof(hdr) + blen);
				if (out) {
					memcpy(out, &hdr, sizeof hdr);
					memcpy(out + sizeof hdr, bcode, blen);
					rf3_write_file(g_bc_cache, out, sizeof(hdr) + blen);
					free(out);
				}
			}
			if (bcode) js_free(ctx, bcode);
			rf3_log("boot: compiled & cached bundle in %.1f ms", rf3_now_ms() - t_boot);
		}
	}

	free(prelude_src);
	free(bundle_src);
	boot_ui_present(1.0f, "加载完成", 1);
	boot_ui_finish();

	/* Drain any microtasks queued during startup */
	{
		JSContext *jc = NULL;
		int jrc;
		while ((jrc = JS_ExecutePendingJob(rt, &jc)) != 0) {
			if (jrc < 0 && jc) report_exception(jc, "boot promise");
		}
	}

	if (init_eval && eval_script(ctx, init_eval, strlen(init_eval), "cli-init-eval") < 0)
		return 1;

	static const char frame_call_src[] = "(function(){ if (globalThis.__r4Frame) globalThis.__r4Frame(); })";
	JSValue frame_fn = JS_Eval(ctx, frame_call_src, sizeof frame_call_src - 1, "frame_entry", JS_EVAL_TYPE_GLOBAL);

	rf3_stick_state_t ls_st = { 0 }, rs_st = { 0 };
	uint32_t ls_held = 0, rs_held = 0;
	int prev_touch = 0, prev_tx = 0, prev_ty = 0;
	g_last_raw_ms = rf3_now_ms();
	g_last_ms = game_now_ms();

	for (int f = 0; run_frames == 0 || f < run_frames; f++) {
		rf3_input_t in;
		rf3_platform_poll(&g_plat, &in);
		if (g_plat.quit)
			break;

		/* Apply CLI scripted test inputs */
		for (int e = 0; e < g_cli_ev_n; e++) {
			if (g_cli_ev[e].frame != f) continue;
			if (g_cli_ev[e].kind == 1) {
				in.held |= (uint32_t)g_cli_ev[e].a;
				in.pressed |= (uint32_t)g_cli_ev[e].a;
			} else if (g_cli_ev[e].kind == 2) {
				in.touch_active = 1;
				in.touch_x = g_cli_ev[e].a;
				in.touch_y = g_cli_ev[e].b;
			} else if (g_cli_ev[e].kind == 3 && g_cli_ev[e].code) {
				(void)eval_script(ctx, g_cli_ev[e].code, strlen(g_cli_ev[e].code), "cli-eval-at");
			}
		}

		/* M96 + Stage 3C: Handle PS Vita LiveArea / sleep suspend safely without game clock jump! */
		if (rf3r_is_background_paused()) {
			double pause_t0 = rf3_now_ms();
			rf3r_begin_frame(0xFF000000u);
			if (rf3r_is_background_paused()) {
				double pause_now = rf3_now_ms();
				if (pause_now > g_last_raw_ms)
					g_sleep_offset_ms += (pause_now - g_last_raw_ms);
				g_last_raw_ms = pause_now;
				g_last_ms = game_now_ms();
				continue;
			}
			rf3r_abort_frame();
			rf3r_wait_for_gpu();
			rf3_platform_boost_clocks();
			double resume_now = rf3_now_ms();
			double base_t = g_last_raw_ms > 0.0 ? g_last_raw_ms : pause_t0;
			if (resume_now > base_t)
				g_sleep_offset_ms += (resume_now - base_t);
			g_last_raw_ms = resume_now;
			g_last_ms = game_now_ms();
		} else {
			/* Guard against direct standby wakeup (power button sleep between frames) where raw monotonic clock jumped > 500ms */
			double raw_now = rf3_now_ms();
			double raw_gap = raw_now - g_last_raw_ms;
			if (g_last_raw_ms > 0.0 && raw_gap > 500.0) {
				rf3_platform_boost_clocks();
				g_sleep_offset_ms += (raw_gap - 16.667);
				g_last_ms = game_now_ms() - 16.667;
			}
			g_last_raw_ms = raw_now;
		}
		if (rf3r_consume_resume_refresh())
			rf3_platform_boost_clocks();

		uint32_t cur_ls = rf3_stick_4way(&ls_st, in.lx, in.ly);
		uint32_t cur_rs = rf3_stick_4way(&rs_st, in.rx, in.ry);
		uint32_t ls_press = cur_ls & ~ls_held;
		uint32_t rs_press = cur_rs & ~rs_held;
		ls_held = cur_ls;
		rs_held = cur_rs;

		int t_down = in.touch_active ? 1 : 0;
		int t_press = t_down && !prev_touch;
		int t_rel = !t_down && prev_touch;
		int t_dx = (t_down && prev_touch) ? (in.touch_x - prev_tx) : 0;
		int t_dy = (t_down && prev_touch) ? (in.touch_y - prev_ty) : 0;
		if (t_down) {
			prev_tx = in.touch_x;
			prev_ty = in.touch_y;
		}
		prev_touch = t_down;

		g_input_buf[0]  = (int32_t)in.held;
		g_input_buf[1]  = (int32_t)in.pressed;
		g_input_buf[2]  = (int32_t)in.released;
		g_input_buf[3]  = t_down;
		g_input_buf[4]  = t_press;
		g_input_buf[5]  = t_rel;
		g_input_buf[6]  = prev_tx;
		g_input_buf[7]  = prev_ty;
		g_input_buf[8]  = t_dx;
		g_input_buf[9]  = t_dy;
		g_input_buf[10] = (int32_t)cur_ls;
		g_input_buf[11] = (int32_t)ls_press;
		g_input_buf[12] = (int32_t)cur_rs;
		g_input_buf[13] = (int32_t)rs_press;
		g_input_buf[14] = isfinite(in.lx) ? (int32_t)lrintf(in.lx * 1000.0f) : 0;
		g_input_buf[15] = isfinite(in.ly) ? (int32_t)lrintf(in.ly * 1000.0f) : 0;
		g_input_buf[16] = isfinite(in.rx) ? (int32_t)lrintf(in.rx * 1000.0f) : 0;
		g_input_buf[17] = isfinite(in.ry) ? (int32_t)lrintf(in.ry * 1000.0f) : 0;
		g_input_buf[18] = (int32_t)g_frame_serial;
		g_input_buf[19] = g_dbg_overlay;

		if ((in.pressed & RF3_BTN_SELECT) && (in.held & (RF3_BTN_L | RF3_BTN_R)) == (RF3_BTN_L | RF3_BTN_R)) {
			g_dbg_overlay = !g_dbg_overlay;
		}

		rf3p_frame_begin(g_frame_serial);
		JSValue rv = JS_Call(ctx, frame_fn, JS_UNDEFINED, 0, NULL);
		if (JS_IsException(rv)) {
			report_exception(ctx, "frame");
			int had_open = rf3p_resources()->render_open;
			rf3r_abort_frame();
			if (had_open) rf3r_wait_for_gpu();
		}
		JS_FreeValue(ctx, rv);

		/* Run timer/promise jobs */
		JSContext *jc = NULL;
		int jrc;
		while ((jrc = JS_ExecutePendingJob(rt, &jc)) != 0) {
			if (jrc < 0 && jc) report_exception(jc, "promise");
		}

		rf3_platform_swap(&g_plat);
		rf3_font_begin_frame();
		rf3p_frame_end(0);
		g_frame_serial++;
		if (g_plat.quit)
			break;
	}

	if (shot_path)
		rf3_capture_ppm(shot_path);

	JS_FreeValue(ctx, frame_fn);
	r4_tex_worker_shutdown();
	rf3_audio_shutdown();
	r4_pak_shutdown();
	rf3_platform_shutdown(&g_plat);
	JS_FreeContext(ctx);
	JS_FreeRuntime(rt);
	free(g_cmds);
#ifdef __vita__
	sceKernelExitProcess(0);
#endif
	return 0;
}
