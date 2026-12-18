// render_sw.c -- software rasterizer backend (desktop verification, no GPU needed).
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "rf3_runtime.h"
#include "rf3_profile.h"

/* Match the Vita backends: the 48-entry deferred-destroy text cache plus
 * game sheets/light bitmaps can exceed 64 live textures in the character menu.
 * A smaller desktop-only table silently omitted labels from verification frames. */
#define MAX_TEX 2048
#define TEX_SLOT_BITS 12
#define TEX_SLOT_MASK 0xfff

typedef struct {
	int used, w, h, bpp;
	int gen;
	int linear;
	size_t gpu_bytes;
	uint8_t *px;
} tex_t;

static struct {
	float vs, vox, voy;
	int w, h;
	uint32_t *fb;
	tex_t tex[MAX_TEX];
	uint32_t clear;
	int draws;
	int set_ortho;
	int clip_on, clip_x0, clip_y0, clip_x1, clip_y1;
	int blend_add;
	long bytes;
} R;

void rf3r_init(int w, int h)
{
	R.w = w;
	R.h = h;
	R.vs = 1.0f;
	R.vox = R.voy = 0.0f;
	R.fb = calloc((size_t)w * h, 4);
}

void rf3r_shutdown(void)
{
	free(R.fb);
	R.fb = NULL;
}

void rf3r_ortho(int w, int h)
{
	(void)w; (void)h;
	R.set_ortho = 1;
}

void rf3r_begin_frame(uint32_t clear)
{
	rf3p_render_begin();
	R.clear = clear;
	R.draws = 0; R.clip_on = 0; R.blend_add = 0;
	uint32_t c = clear;
	for (size_t i = 0, n = (size_t)R.w * R.h; i < n; i++)
		R.fb[i] = c;
}

void rf3r_end_frame(void) { rf3p_render_submitted(); rf3p_render_completed(); }
void rf3r_abort_frame(void) { if (rf3p_resources()->render_open) rf3r_end_frame(); }
int rf3r_wait_for_gpu(void) { rf3p_render_completed(); return 1; }

uint32_t *rf3r_framebuffer(void) { return R.fb; }
int rf3r_draw_calls(void) { return R.draws; }
float rf3r_draw_ms(void) { return 0.0f; }
int rf3r_width(void) { return R.w; }
int rf3r_height(void) { return R.h; }


/* Texture ids are (generation << 8) | slot so a released id is never handed out again. The shim
 * caches texture sizes by id and BitmapData sprites keep the id they were born with; recycling a
 * slot used to repoint old sprites at a different image (the minimap then sampled the wrong part
 * of another atlas and rendered black). */
static int g_tex_gen = 1;

static inline int tex_slot(int id)
{
	int slot = id & TEX_SLOT_MASK;
	if (slot <= 0 || slot >= MAX_TEX || id <= 0)
		return 0;
	if (!R.tex[slot].used || R.tex[slot].gen != (id >> TEX_SLOT_BITS))
		return 0;
	return slot;
}

int rf3r_texture_create(const uint8_t *rgba, int w, int h, int linear)
{
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) {
			R.tex[i].used = 1;
			R.tex[i].w = w;
			R.tex[i].h = h;
			R.tex[i].bpp = 4;
			R.tex[i].linear = linear;
			R.tex[i].gpu_bytes = (size_t)w * (size_t)h * 4u;
			R.tex[i].px = malloc((size_t)w * h * 4);
			if (!R.tex[i].px) { R.tex[i].used = 0; rf3p_texture_failed(); return 0; }
			memcpy(R.tex[i].px, rgba, (size_t)w * h * 4);
			if (g_tex_gen > 0x7ffff || g_tex_gen <= 0) g_tex_gen = 1;
			R.tex[i].gen = g_tex_gen++;
			R.bytes += (long)w * h * 4;
			int id = (R.tex[i].gen << TEX_SLOT_BITS) | i;
			rf3p_texture_created(id, w, h, (size_t)w * h * 4, R.tex[i].px);
			return id;
		}
	}
	rf3p_texture_failed();
	static int warned = 0;
	if (!warned) {
		rf3_log("software renderer: texture slots exhausted (%d)", MAX_TEX - 1);
		warned = 1;
	}
	return 0;
}

int rf3r_texture_create_rgb565(const uint16_t *rgb565, int w, int h, int linear)
{
	if (!rgb565 || w <= 0 || h <= 0) { rf3p_texture_failed(); return 0; }
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) {
			size_t npx = (size_t)w * (size_t)h;
			uint8_t *rgba = (uint8_t *)malloc(npx * 4u);
			if (!rgba) { rf3p_texture_failed(); return 0; }
			for (size_t k = 0; k < npx; k++) {
				uint16_t v = rgb565[k];
				uint8_t r5 = (uint8_t)((v >> 11) & 0x1Fu);
				uint8_t g6 = (uint8_t)((v >> 5) & 0x3Fu);
				uint8_t b5 = (uint8_t)(v & 0x1Fu);
				rgba[k * 4 + 0] = (uint8_t)((r5 << 3) | (r5 >> 2));
				rgba[k * 4 + 1] = (uint8_t)((g6 << 2) | (g6 >> 4));
				rgba[k * 4 + 2] = (uint8_t)((b5 << 3) | (b5 >> 2));
				rgba[k * 4 + 3] = 255;
			}
			R.tex[i].used = 1;
			R.tex[i].w = w;
			R.tex[i].h = h;
			R.tex[i].bpp = 2; /* Accurate Vita VRAM accounting (U5U6U5 = 2 B/px)! */
			R.tex[i].linear = linear;
			R.tex[i].gpu_bytes = (size_t)w * (size_t)h * 2u;
			R.tex[i].px = rgba;
			if (g_tex_gen > 0x7ffff || g_tex_gen <= 0) g_tex_gen = 1;
			R.tex[i].gen = g_tex_gen++;
			R.bytes += (long)w * h * 2;
			int id = (R.tex[i].gen << TEX_SLOT_BITS) | i;
			rf3p_texture_created(id, w, h, (size_t)w * h * 2, R.tex[i].px);
			return id;
		}
	}
	rf3p_texture_failed();
	return 0;
}

/* Exact PowerVR SGX543 / PS Vita GXM Morton block index (y in EVEN bits 0,2,4.., x in ODD bits 1,3,5..). */
static inline uint32_t sw_gxm_morton_block(uint32_t x, uint32_t y, uint32_t bw, uint32_t bh)
{
	uint32_t min_dim = bw < bh ? bw : bh;
	uint32_t mask = min_dim - 1u;
	uint32_t mx = x & mask, my = y & mask;
	mx = (mx ^ (mx << 8)) & 0x00ff00ffu;
	mx = (mx ^ (mx << 4)) & 0x0f0f0f0fu;
	mx = (mx ^ (mx << 2)) & 0x33333333u;
	mx = (mx ^ (mx << 1)) & 0x55555555u;
	my = (my ^ (my << 8)) & 0x00ff00ffu;
	my = (my ^ (my << 4)) & 0x0f0f0f0fu;
	my = (my ^ (my << 2)) & 0x33333333u;
	my = (my ^ (my << 1)) & 0x55555555u;
	uint32_t low = (mx << 1) | my;
	uint32_t high = ((x & ~mask) | (y & ~mask)) * min_dim;
	return high + low;
}

static void sw_decode_bc_block(const uint8_t *blk, int is_bc3, uint8_t out_rgba[16][4])
{
	uint8_t alphas[8];
	uint64_t a_bits = 0;
	const uint8_t *cblk = blk;
	if (is_bc3) {
		uint8_t a0 = blk[0], a1 = blk[1];
		alphas[0] = a0; alphas[1] = a1;
		if (a0 > a1) {
			alphas[2] = (uint8_t)((6 * a0 + 1 * a1 + 3) / 7);
			alphas[3] = (uint8_t)((5 * a0 + 2 * a1 + 3) / 7);
			alphas[4] = (uint8_t)((4 * a0 + 3 * a1 + 3) / 7);
			alphas[5] = (uint8_t)((3 * a0 + 4 * a1 + 3) / 7);
			alphas[6] = (uint8_t)((2 * a0 + 5 * a1 + 3) / 7);
			alphas[7] = (uint8_t)((1 * a0 + 6 * a1 + 3) / 7);
		} else {
			alphas[2] = (uint8_t)((4 * a0 + 1 * a1 + 2) / 5);
			alphas[3] = (uint8_t)((3 * a0 + 2 * a1 + 2) / 5);
			alphas[4] = (uint8_t)((2 * a0 + 3 * a1 + 2) / 5);
			alphas[5] = (uint8_t)((1 * a0 + 4 * a1 + 2) / 5);
			alphas[6] = 0;
			alphas[7] = 255;
		}
		a_bits = (uint64_t)blk[2] | ((uint64_t)blk[3] << 8) | ((uint64_t)blk[4] << 16) |
		         ((uint64_t)blk[5] << 24) | ((uint64_t)blk[6] << 32) | ((uint64_t)blk[7] << 40);
		cblk = blk + 8;
	}
	uint16_t c0 = (uint16_t)cblk[0] | ((uint16_t)cblk[1] << 8);
	uint16_t c1 = (uint16_t)cblk[2] | ((uint16_t)cblk[3] << 8);
	uint8_t pal[4][4];
	uint8_t r0 = (uint8_t)((c0 >> 11) & 31u), g0 = (uint8_t)((c0 >> 5) & 63u), b0 = (uint8_t)(c0 & 31u);
	uint8_t r1 = (uint8_t)((c1 >> 11) & 31u), g1 = (uint8_t)((c1 >> 5) & 63u), b1 = (uint8_t)(c1 & 31u);
	pal[0][0] = (uint8_t)((r0 << 3) | (r0 >> 2));
	pal[0][1] = (uint8_t)((g0 << 2) | (g0 >> 4));
	pal[0][2] = (uint8_t)((b0 << 3) | (b0 >> 2));
	pal[0][3] = 255;
	pal[1][0] = (uint8_t)((r1 << 3) | (r1 >> 2));
	pal[1][1] = (uint8_t)((g1 << 2) | (g1 >> 4));
	pal[1][2] = (uint8_t)((b1 << 3) | (b1 >> 2));
	pal[1][3] = 255;
	if (is_bc3 || c0 > c1) {
		for (int k = 0; k < 3; k++) {
			pal[2][k] = (uint8_t)((2 * pal[0][k] + pal[1][k] + 1) / 3);
			pal[3][k] = (uint8_t)((pal[0][k] + 2 * pal[1][k] + 1) / 3);
		}
		pal[2][3] = 255; pal[3][3] = 255;
	} else {
		for (int k = 0; k < 3; k++) {
			pal[2][k] = (uint8_t)((pal[0][k] + pal[1][k]) >> 1);
			pal[3][k] = 0;
		}
		pal[2][3] = 255; pal[3][3] = 255; /* UBC1_1BGR forces opaque alpha=1 */
	}
	uint32_t c_bits = (uint32_t)cblk[4] | ((uint32_t)cblk[5] << 8) |
	                  ((uint32_t)cblk[6] << 16) | ((uint32_t)cblk[7] << 24);
	for (int p = 0; p < 16; p++) {
		unsigned int ci = (c_bits >> (p * 2)) & 3u;
		out_rgba[p][0] = pal[ci][0];
		out_rgba[p][1] = pal[ci][1];
		out_rgba[p][2] = pal[ci][2];
		out_rgba[p][3] = is_bc3 ? alphas[(a_bits >> (p * 3)) & 7u] : 255u;
	}
}

int rf3r_texture_create_bc(const uint8_t *swizzled, int w, int h, int pw, int ph, int is_bc3, int linear)
{
	if (!swizzled || w <= 0 || h <= 0 || pw < 4 || ph < 4 || (pw & (pw - 1)) != 0 || (ph & (ph - 1)) != 0) {
		rf3p_texture_failed();
		return 0;
	}
	uint32_t bw = (uint32_t)pw >> 2;
	uint32_t bh = (uint32_t)ph >> 2;
	size_t bsz = is_bc3 ? 16u : 8u;
	size_t raw_size = (size_t)bw * (size_t)bh * bsz;
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) {
			uint8_t *rgba = (uint8_t *)malloc((size_t)w * (size_t)h * 4u);
			if (!rgba) { rf3p_texture_failed(); return 0; }
			uint32_t used_bx = (uint32_t)((w + 3) >> 2);
			uint32_t used_by = (uint32_t)((h + 3) >> 2);
			uint8_t dec[16][4];
			for (uint32_t by = 0; by < used_by; by++) {
				for (uint32_t bx = 0; bx < used_bx; bx++) {
					uint32_t midx = sw_gxm_morton_block(bx, by, bw, bh);
					sw_decode_bc_block(swizzled + (size_t)midx * bsz, is_bc3, dec);
					for (int ly = 0; ly < 4; ly++) {
						int py = (int)(by * 4u) + ly;
						if (py >= h) break;
						for (int lx = 0; lx < 4; lx++) {
							int px = (int)(bx * 4u) + lx;
							if (px >= w) break;
							uint8_t *dst = rgba + ((size_t)py * (size_t)w + (size_t)px) * 4u;
							const uint8_t *src = dec[ly * 4 + lx];
							dst[0] = src[0]; dst[1] = src[1]; dst[2] = src[2]; dst[3] = src[3];
						}
					}
				}
			}
			R.tex[i].used = 1;
			R.tex[i].w = w;
			R.tex[i].h = h;
			R.tex[i].bpp = is_bc3 ? 1 : 0;
			R.tex[i].linear = linear;
			R.tex[i].gpu_bytes = raw_size; /* Exact Vita GPU compressed footprint! */
			R.tex[i].px = rgba;
			if (g_tex_gen > 0x7ffff || g_tex_gen <= 0) g_tex_gen = 1;
			R.tex[i].gen = g_tex_gen++;
			R.bytes += (long)raw_size;
			int id = (R.tex[i].gen << TEX_SLOT_BITS) | i;
			rf3p_texture_created(id, w, h, raw_size, R.tex[i].px);
			return id;
		}
	}
	rf3p_texture_failed();
	return 0;
}

void rf3r_texture_update(int tex, const uint8_t *rgba)
{
	int id = tex;
	tex = tex_slot(tex);
	if (!tex || !R.tex[tex].px)
		return;
	rf3p_texture_updated(id);
	memcpy(R.tex[tex].px, rgba, (size_t)R.tex[tex].w * R.tex[tex].h * 4);
}

void rf3r_texture_set_valid_height(int tex, int valid_h)
{
	(void)tex;
	(void)valid_h;
}

int rf3r_texture_adopt_memblock(int32_t uid, void *datap, size_t alloc_size,
                                int w, int h, int pw, int ph, int img_fmt, int linear)
{
	(void)uid; (void)datap; (void)alloc_size; (void)w; (void)h;
	(void)pw; (void)ph; (void)img_fmt; (void)linear;
	return 0;
}

void rf3r_texture_update_region(int tex, const uint8_t *rgba, int y, int h)
{
	int id = tex;
	tex = tex_slot(tex);
	if (!tex || !R.tex[tex].px || !rgba)
		return;
	if (y < 0) { h += y; y = 0; }
	if (h <= 0 || y + h > R.tex[tex].h) {
		rf3r_texture_update(id, rgba);
		return;
	}
	rf3p_texture_updated(id);
	memcpy(R.tex[tex].px + (size_t)y * R.tex[tex].w * 4, rgba, (size_t)h * R.tex[tex].w * 4);
}

void rf3r_texture_destroy(int tex)
{
	int id = tex;
	tex = tex_slot(tex);
	if (tex) {
		rf3p_texture_destroyed(id);
		size_t gb = R.tex[tex].gpu_bytes ? R.tex[tex].gpu_bytes : (size_t)R.tex[tex].w * (size_t)R.tex[tex].h * (size_t)(R.tex[tex].bpp > 0 ? R.tex[tex].bpp : 4);
		R.bytes -= (long)gb;
		R.tex[tex].used = 0;
		R.tex[tex].gpu_bytes = 0;
		free(R.tex[tex].px);
		R.tex[tex].px = NULL;
	}
}

static inline void blend(uint32_t *dst, const uint8_t *src, float cov)
{
	if (R.blend_add) {
		/* Match libvita2d's (ONE, ONE) premultiplied additive blend contract:
		 * callers premultiply RGB by tint alpha (and additive textures hold premultiplied RGB),
		 * so Desktop render_sw.c and real PS Vita SGX543 produce identical additive output. */
		if (cov <= 0.001f || (src[0] == 0 && src[1] == 0 && src[2] == 0))
			return;
		uint32_t d = *dst;
		float dr = ((d >> 16) & 0xff), dg = ((d >> 8) & 0xff), db = (d & 0xff), da = ((d >> 24) & 0xff);
		float r = dr + src[0] * cov; if (r > 255.0f) r = 255.0f;
		float g = dg + src[1] * cov; if (g > 255.0f) g = 255.0f;
		float b = db + src[2] * cov; if (b > 255.0f) b = 255.0f;
		*dst = ((uint32_t)da << 24) | ((uint32_t)r << 16) | ((uint32_t)g << 8) | (uint32_t)b;
		return;
	}
	// src is non-premultiplied RGBA; cov is the coverage (0..1)
	float a = (src[3] / 255.0f) * cov;
	if (a <= 0.001f)
		return;
	uint32_t d = *dst;
	float dr = ((d >> 16) & 0xff), dg = ((d >> 8) & 0xff), db = (d & 0xff), da = ((d >> 24) & 0xff);
	float ia = 1.0f - a;
	float r = src[0] * a + dr * ia;
	float g = src[1] * a + dg * ia;
	float b = src[2] * a + db * ia;
	float al = a * 255.0f + da * ia;
	*dst = ((uint32_t)(al > 255 ? 255 : al) << 24) | ((uint32_t)r << 16) | ((uint32_t)g << 8) |
	       (uint32_t)b;
}

void rf3r_set_blend_add(int enabled)
{
	R.blend_add = enabled != 0;
}

void rf3r_set_view(float scale, float ox, float oy)
{
	R.vs = scale;
	R.vox = ox;
	R.voy = oy;
}

/* M71 exact pixel scissor; sampling coordinates remain the original quad's. */
void rf3r_set_clip(int enabled, float x, float y, float w, float h)
{
 R.clip_on = enabled != 0;
 R.clip_x0 = (int)floorf(x*R.vs+R.vox+0.5f);
 R.clip_y0 = (int)floorf(y*R.vs+R.voy+0.5f);
 R.clip_x1 = (int)floorf((x+w)*R.vs+R.vox+0.5f);
 R.clip_y1 = (int)floorf((y+h)*R.vs+R.voy+0.5f);
}
static void clip_bounds71(int *x0, int *y0, int *x1, int *y1)
{
 if (!R.clip_on) return;
 if (*x0 < R.clip_x0) *x0 = R.clip_x0;
 if (*y0 < R.clip_y0) *y0 = R.clip_y0;
 if (*x1 > R.clip_x1) *x1 = R.clip_x1;
 if (*y1 > R.clip_y1) *y1 = R.clip_y1;
}

// Solid color rect rasterized through the same path (no texture).
void rf3r_rect(float x, float y, float w, float h, uint32_t color)
{
	x = x * R.vs + R.vox; y = y * R.vs + R.voy; w *= R.vs; h *= R.vs;
	int x0 = (int)floorf(x + 0.5f), y0 = (int)floorf(y + 0.5f);
	int x1 = (int)floorf(x + w + 0.5f), y1 = (int)floorf(y + h + 0.5f);
	if (x0 < 0) x0 = 0;
	if (y0 < 0) y0 = 0;
	if (x1 > R.w) x1 = R.w;
	if (y1 > R.h) y1 = R.h;
	clip_bounds71(&x0,&y0,&x1,&y1);
	uint8_t src[4] = {(uint8_t)((color >> 16) & 0xff), (uint8_t)((color >> 8) & 0xff),
	                  (uint8_t)(color & 0xff), (uint8_t)((color >> 24) & 0xff)};
	if (R.blend_add) {
		float am = src[3] / 255.0f;
		src[0] = (uint8_t)(src[0] * am);
		src[1] = (uint8_t)(src[1] * am);
		src[2] = (uint8_t)(src[2] * am);
	}
	for (int yy = y0; yy < y1; yy++)
		for (int xx = x0; xx < x1; xx++)
			blend(&R.fb[(size_t)yy * R.w + xx], src, 1.0f);
	R.draws++;
}

void rf3r_grad_rect_v(float x, float y, float w, float h, uint32_t top_color, uint32_t bot_color)
{
	x = x * R.vs + R.vox; y = y * R.vs + R.voy; w *= R.vs; h *= R.vs;
	int x0 = (int)floorf(x + 0.5f), y0 = (int)floorf(y + 0.5f);
	int x1 = (int)floorf(x + w + 0.5f), y1 = (int)floorf(y + h + 0.5f);
	int orig_y0 = y0, orig_span = y1 - y0;
	if (x0 < 0) x0 = 0;
	if (y0 < 0) y0 = 0;
	if (x1 > R.w) x1 = R.w;
	if (y1 > R.h) y1 = R.h;
	clip_bounds71(&x0, &y0, &x1, &y1);
	if (x1 <= x0 || y1 <= y0 || orig_span <= 0) return;
	float ta = (float)((top_color >> 24) & 0xff), tr = (float)((top_color >> 16) & 0xff),
	      tg = (float)((top_color >> 8) & 0xff),  tb = (float)(top_color & 0xff);
	float ba = (float)((bot_color >> 24) & 0xff), br = (float)((bot_color >> 16) & 0xff),
	      bg = (float)((bot_color >> 8) & 0xff),  bb = (float)(bot_color & 0xff);
	float denom = orig_span > 1 ? (float)(orig_span - 1) : 1.0f;
	for (int yy = y0; yy < y1; yy++) {
		float t = (float)(yy - orig_y0) / denom;
		if (t < 0.0f) t = 0.0f; else if (t > 1.0f) t = 1.0f;
		uint8_t src[4] = {
			(uint8_t)(tr + (br - tr) * t + 0.5f),
			(uint8_t)(tg + (bg - tg) * t + 0.5f),
			(uint8_t)(tb + (bb - tb) * t + 0.5f),
			(uint8_t)(ta + (ba - ta) * t + 0.5f),
		};
		if (R.blend_add) {
			float am = src[3] / 255.0f;
			src[0] = (uint8_t)(src[0] * am);
			src[1] = (uint8_t)(src[1] * am);
			src[2] = (uint8_t)(src[2] * am);
		}
		for (int xx = x0; xx < x1; xx++)
			blend(&R.fb[(size_t)yy * R.w + xx], src, 1.0f);
	}
	R.draws++;
}

void rf3r_quad(int tex, float x, float y, float w, float h,
               float u0, float v0, float u1, float v1, uint32_t color)
{
	if ((color >> 24) == 0u) return;
	int id = tex;
	tex = tex_slot(tex);
	if (!tex) {
		rf3p_texture_invalid();
		return;
	}
	x = x * R.vs + R.vox; y = y * R.vs + R.voy; w *= R.vs; h *= R.vs;
	rf3p_texture_used(id);
	tex_t *t = &R.tex[tex];
	if (!t->linear) { x = floorf(x + 0.5f); y = floorf(y + 0.5f); }
	float mul_a = ((color >> 24) & 0xff) / 255.0f;
	float add_m = R.blend_add ? mul_a : 1.0f;
	float mul_r = (((color >> 16) & 0xff) / 255.0f) * add_m;
	float mul_g = (((color >> 8) & 0xff) / 255.0f) * add_m;
	float mul_b = ((color & 0xff) / 255.0f) * add_m;

	int x0 = (int)floorf(x + 0.5f), y0 = (int)floorf(y + 0.5f);
	int x1 = (int)floorf(x + w + 0.5f), y1 = (int)floorf(y + h + 0.5f);
	int cx0 = x0 < 0 ? 0 : x0, cy0 = y0 < 0 ? 0 : y0;
	int cx1 = x1 > R.w ? R.w : x1, cy1 = y1 > R.h ? R.h : y1;
	clip_bounds71(&cx0,&cy0,&cx1,&cy1);
	if (cx1 <= cx0 || cy1 <= cy0)
		return;

	float inv_w = w != 0 ? 1.0f / w : 0.0f;
	float inv_h = h != 0 ? 1.0f / h : 0.0f;
	for (int yy = cy0; yy < cy1; yy++) {
		float fy = (yy + 0.5f - y) * inv_h;
		float v = v0 + (v1 - v0) * fy;
		float tv = v * t->h - 0.5f;
		int iy0 = (int)floorf(tv), iy1 = iy0 + 1;
		float fv = tv - (float)iy0;
		if (iy0 < 0) iy0 = 0; else if (iy0 >= t->h) iy0 = t->h - 1;
		if (iy1 < 0) iy1 = 0; else if (iy1 >= t->h) iy1 = t->h - 1;
		int iy_pt = (int)(v * t->h);
		if (iy_pt < 0) iy_pt = 0; else if (iy_pt >= t->h) iy_pt = t->h - 1;
		for (int xx = cx0; xx < cx1; xx++) {
			float fx = (xx + 0.5f - x) * inv_w;
			float u = u0 + (u1 - u0) * fx;
			uint8_t c[4];
			if (t->linear) {
				/* Standard GPU texel-center bilinear (uv*size - 0.5), matching SceGxm / Vulkan pixel-for-pixel. */
				float tu = u * t->w - 0.5f;
				int ix0 = (int)floorf(tu), ix1 = ix0 + 1;
				float fu = tu - (float)ix0;
				if (ix0 < 0) ix0 = 0; else if (ix0 >= t->w) ix0 = t->w - 1;
				if (ix1 < 0) ix1 = 0; else if (ix1 >= t->w) ix1 = t->w - 1;
				const uint8_t *s00 = &t->px[((size_t)iy0 * t->w + ix0) * 4];
				const uint8_t *s10 = &t->px[((size_t)iy0 * t->w + ix1) * 4];
				const uint8_t *s01 = &t->px[((size_t)iy1 * t->w + ix0) * 4];
				const uint8_t *s11 = &t->px[((size_t)iy1 * t->w + ix1) * 4];
				for (int k = 0; k < 4; k++) {
					float a = s00[k] + (s10[k] - s00[k]) * fu;
					float b = s01[k] + (s11[k] - s01[k]) * fu;
					float val = a + (b - a) * fv;
					float mul = k == 0 ? mul_r : k == 1 ? mul_g : k == 2 ? mul_b : mul_a;
					c[k] = (uint8_t)(val * mul);
				}
			} else {
				int ix_pt = (int)(u * t->w);
				if (ix_pt < 0) ix_pt = 0; else if (ix_pt >= t->w) ix_pt = t->w - 1;
				const uint8_t *src = &t->px[((size_t)iy_pt * t->w + ix_pt) * 4];
				c[0] = (uint8_t)(src[0] * mul_r);
				c[1] = (uint8_t)(src[1] * mul_g);
				c[2] = (uint8_t)(src[2] * mul_b);
				c[3] = (uint8_t)(src[3] * mul_a);
			}
			blend(&R.fb[(size_t)yy * R.w + xx], c, 1.0f);
		}
	}
	R.draws++;
}

/* Rotated quad (kind 3). (cx, cy) is the quad's centre after the anchor transform; cs/sn are
   cos/sin of the rotation. Inverse-map each pixel of the AABB back into the sprite's local frame
   (dx = cs*a + sn*b, dy = -sn*a + cs*b for a = px - cx, b = py - cy), then sample with the same
   nearest rule as rf3r_quad. Only a few sprites per frame rotate, so the per-pixel cost is fine
   on the desktop/test backend. */
void rf3r_quad_rot(int tex, float cx, float cy, float w, float h,
                   float u0, float v0, float u1, float v1, uint32_t color, float cs, float sn)
{
	if ((color >> 24) == 0u) return;
	int id = tex;
	tex = tex_slot(tex);
	if (!tex) {
		rf3p_texture_invalid();
		return;
	}
	cx = cx * R.vs + R.vox; cy = cy * R.vs + R.voy; w *= R.vs; h *= R.vs;
	rf3p_texture_used(id);
	tex_t *t = &R.tex[tex];
	float hw = w * 0.5f, hh = h * 0.5f;
	float ex = fabsf(cs) * hw + fabsf(sn) * hh;
	float ey = fabsf(sn) * hw + fabsf(cs) * hh;
	int x0 = (int)floorf(cx - ex), y0 = (int)floorf(cy - ey);
	int x1 = (int)ceilf(cx + ex), y1 = (int)ceilf(cy + ey);
	int cx0 = x0 < 0 ? 0 : x0, cy0 = y0 < 0 ? 0 : y0;
	int cx1 = x1 > R.w ? R.w : x1, cy1 = y1 > R.h ? R.h : y1;
	clip_bounds71(&cx0,&cy0,&cx1,&cy1);
	if (cx1 <= cx0 || cy1 <= cy0)
		return;
	float mul_a = ((color >> 24) & 0xff) / 255.0f;
	float add_m = R.blend_add ? mul_a : 1.0f;
	float mul_r = (((color >> 16) & 0xff) / 255.0f) * add_m;
	float mul_g = (((color >> 8) & 0xff) / 255.0f) * add_m;
	float mul_b = ((color & 0xff) / 255.0f) * add_m;
	float inv_w = hw > 0 ? 0.5f / hw : 0.0f;
	float inv_h = hh > 0 ? 0.5f / hh : 0.0f;
	for (int yy = cy0; yy < cy1; yy++) {
		float b = yy + 0.5f - cy;
		for (int xx = cx0; xx < cx1; xx++) {
			float a = xx + 0.5f - cx;
			float lx = (cs * a + sn * b) * inv_w;   /* -1..1 inside the sprite */
			float ly = (-sn * a + cs * b) * inv_h;
			if (lx < -1.0f || lx > 1.0f || ly < -1.0f || ly > 1.0f)
				continue;
			float u = u0 + (u1 - u0) * (lx * 0.5f + 0.5f);
			float v = v0 + (v1 - v0) * (ly * 0.5f + 0.5f);
			int ix = (int)(u * t->w), iy = (int)(v * t->h);
			if (ix < 0) ix = 0;
			if (ix >= t->w) ix = t->w - 1;
			if (iy < 0) iy = 0;
			if (iy >= t->h) iy = t->h - 1;
			const uint8_t *src = &t->px[((size_t)iy * t->w + ix) * 4];
			uint8_t c[4] = {(uint8_t)(src[0] * mul_r), (uint8_t)(src[1] * mul_g),
			                (uint8_t)(src[2] * mul_b), (uint8_t)(src[3] * mul_a)};
			blend(&R.fb[(size_t)yy * R.w + xx], c, 1.0f);
		}
	}
	R.draws++;
}

void rf3r_flush(void) {}

long rf3r_tex_bytes(void) { return R.bytes; }

static void sw_tri_tex(const tex_t *t,
                       float x0, float y0, float u0, float v0,
                       float x1, float y1, float u1, float v1,
                       float x2, float y2, float u2, float v2,
                       float mul_r, float mul_g, float mul_b, float mul_a)
{
	float area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
	if (fabsf(area) < 1e-4f) return;
	float inv_a = 1.0f / area;
	float minx = fminf(x0, fminf(x1, x2)), maxx = fmaxf(x0, fmaxf(x1, x2));
	float miny = fminf(y0, fminf(y1, y2)), maxy = fmaxf(y0, fmaxf(y1, y2));
	int cx0 = (int)floorf(minx), cy0 = (int)floorf(miny);
	int cx1 = (int)ceilf(maxx), cy1 = (int)ceilf(maxy);
	if (cx0 < 0) cx0 = 0;
	if (cy0 < 0) cy0 = 0;
	if (cx1 > R.w) cx1 = R.w;
	if (cy1 > R.h) cy1 = R.h;
	clip_bounds71(&cx0, &cy0, &cx1, &cy1);
	if (cx1 <= cx0 || cy1 <= cy0) return;

	for (int yy = cy0; yy < cy1; yy++) {
		float py = (float)yy + 0.5f;
		for (int xx = cx0; xx < cx1; xx++) {
			float px = (float)xx + 0.5f;
			float w0 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * inv_a;
			float w1 = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) * inv_a;
			float w2 = 1.0f - w0 - w1;
			if (w0 < -1e-4f || w1 < -1e-4f || w2 < -1e-4f) continue;
			float u = w0 * u0 + w1 * u1 + w2 * u2;
			float v = w0 * v0 + w1 * v1 + w2 * v2;
			int ix = (int)(u * t->w), iy = (int)(v * t->h);
			if (ix < 0) ix = 0; else if (ix >= t->w) ix = t->w - 1;
			if (iy < 0) iy = 0; else if (iy >= t->h) iy = t->h - 1;
			const uint8_t *src = &t->px[((size_t)iy * t->w + ix) * 4];
			uint8_t c[4] = {
				(uint8_t)(src[0] * mul_r),
				(uint8_t)(src[1] * mul_g),
				(uint8_t)(src[2] * mul_b),
				(uint8_t)(src[3] * mul_a)
			};
			blend(&R.fb[(size_t)yy * R.w + xx], c, 1.0f);
		}
	}
}

void rf3r_quad_4v(int tex, float x0, float y0, float x1, float y1,
                  float x2, float y2, float x3, float y3,
                  float u0, float v0, float u1, float v1, uint32_t color)
{
	if ((color >> 24) == 0u) return;
	int id = tex;
	tex = tex_slot(tex);
	if (!tex) {
		rf3p_texture_invalid();
		return;
	}
	x0 = x0 * R.vs + R.vox; y0 = y0 * R.vs + R.voy;
	x1 = x1 * R.vs + R.vox; y1 = y1 * R.vs + R.voy;
	x2 = x2 * R.vs + R.vox; y2 = y2 * R.vs + R.voy;
	x3 = x3 * R.vs + R.vox; y3 = y3 * R.vs + R.voy;
	rf3p_texture_used(id);
	const tex_t *t = &R.tex[tex];
	float mul_a = ((color >> 24) & 0xff) / 255.0f;
	float add_m = R.blend_add ? mul_a : 1.0f;
	float mul_r = (((color >> 16) & 0xff) / 255.0f) * add_m;
	float mul_g = (((color >> 8) & 0xff) / 255.0f) * add_m;
	float mul_b = ((color & 0xff) / 255.0f) * add_m;
	sw_tri_tex(t, x0, y0, u0, v0, x1, y1, u1, v0, x2, y2, u0, v1, mul_r, mul_g, mul_b, mul_a);
	sw_tri_tex(t, x1, y1, u1, v0, x3, y3, u1, v1, x2, y2, u0, v1, mul_r, mul_g, mul_b, mul_a);
	R.draws++;
}

static void sw_tri_color(float x0, float y0, float x1, float y1, float x2, float y2, const uint8_t src[4])
{
	float area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
	if (fabsf(area) < 1e-4f) return;
	float inv_a = 1.0f / area;
	float minx = fminf(x0, fminf(x1, x2)), maxx = fmaxf(x0, fmaxf(x1, x2));
	float miny = fminf(y0, fminf(y1, y2)), maxy = fmaxf(y0, fmaxf(y1, y2));
	int cx0 = (int)floorf(minx), cy0 = (int)floorf(miny);
	int cx1 = (int)ceilf(maxx), cy1 = (int)ceilf(maxy);
	if (cx0 < 0) cx0 = 0;
	if (cy0 < 0) cy0 = 0;
	if (cx1 > R.w) cx1 = R.w;
	if (cy1 > R.h) cy1 = R.h;
	clip_bounds71(&cx0, &cy0, &cx1, &cy1);
	for (int yy = cy0; yy < cy1; yy++) {
		float py = (float)yy + 0.5f;
		for (int xx = cx0; xx < cx1; xx++) {
			float px = (float)xx + 0.5f;
			float w0 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * inv_a;
			float w1 = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) * inv_a;
			float w2 = 1.0f - w0 - w1;
			if (w0 < -1e-4f || w1 < -1e-4f || w2 < -1e-4f) continue;
			blend(&R.fb[(size_t)yy * R.w + xx], src, 1.0f);
		}
	}
}

void rf3r_poly4_col(float x0, float y0, float x1, float y1,
                    float x2, float y2, float x3, float y3, uint32_t color)
{
	if ((color >> 24) == 0u) return;
	x0 = x0 * R.vs + R.vox; y0 = y0 * R.vs + R.voy;
	x1 = x1 * R.vs + R.vox; y1 = y1 * R.vs + R.voy;
	x2 = x2 * R.vs + R.vox; y2 = y2 * R.vs + R.voy;
	x3 = x3 * R.vs + R.vox; y3 = y3 * R.vs + R.voy;
	uint8_t src[4] = {
		(uint8_t)((color >> 16) & 0xff),
		(uint8_t)((color >> 8) & 0xff),
		(uint8_t)(color & 0xff),
		(uint8_t)((color >> 24) & 0xff)
	};
	if (R.blend_add) {
		float am = src[3] / 255.0f;
		src[0] = (uint8_t)(src[0] * am);
		src[1] = (uint8_t)(src[1] * am);
		src[2] = (uint8_t)(src[2] * am);
	}
	sw_tri_color(x0, y0, x1, y1, x2, y2, src);
	sw_tri_color(x1, y1, x3, y3, x2, y2, src);
	R.draws++;
}

void rf3r_line(float x0, float y0, float x1, float y1, float width, uint32_t color)
{
	if ((color >> 24) == 0u) return;
	x0 = x0 * R.vs + R.vox; y0 = y0 * R.vs + R.voy;
	x1 = x1 * R.vs + R.vox; y1 = y1 * R.vs + R.voy;
	width *= R.vs;
	float dx = x1 - x0, dy = y1 - y0;
	float len = sqrtf(dx * dx + dy * dy);
	if (len < 0.001f) return;
	float hw = (width > 0.5f ? width : 1.0f) * 0.5f;
	float nx = (-dy / len) * hw, ny = (dx / len) * hw;
	uint8_t src[4] = {
		(uint8_t)((color >> 16) & 0xff),
		(uint8_t)((color >> 8) & 0xff),
		(uint8_t)(color & 0xff),
		(uint8_t)((color >> 24) & 0xff)
	};
	if (R.blend_add) {
		float am = src[3] / 255.0f;
		src[0] = (uint8_t)(src[0] * am);
		src[1] = (uint8_t)(src[1] * am);
		src[2] = (uint8_t)(src[2] * am);
	}
	sw_tri_color(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x0 - nx, y0 - ny, src);
	sw_tri_color(x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny, src);
	R.draws++;
}

/* M86/M96: the software/counter backends have no GPU context or OS overlay to rebuild. */
int rf3r_restart_renderer(void) { return 0; }
int rf3r_renderer_restarts(void) { return 0; }
int rf3r_renderer_fail_streak(void) { return 0; }
int rf3r_is_background_paused(void) { return 0; }
int rf3r_consume_resume_refresh(void) { return 0; }
