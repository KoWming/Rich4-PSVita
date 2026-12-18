// render_vita2d.c -- PS Vita renderer on top of vita2d (GXM with prebuilt shaders).
//
// vita2d ships its shader binaries inside libvita2d.a, so unlike vitaGL this path never
// needs Sony's libshacccg.suprx: it runs on a plain HENkaku Vita and inside Vita3K.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#include <psp2/display.h>
#include <psp2/gxm.h>
#ifdef __vita__
#include <psp2/appmgr.h>
#include <psp2/kernel/sysmem.h>
#include <psp2/kernel/threadmgr.h>
#endif
#include <vita2d.h>

#include "rf3_runtime.h"
#include "rf3_profile.h"

#define MAX_TEX 2048
#define TEX_SLOT_BITS 12
#define TEX_SLOT_MASK 0xfff
/* 3072 vertices is below vita2d's 65536-entry u16 linear-index limit. */
#define BATCH_QUADS 512
#define HELPER_POOL_BYTES 128u /* 80-byte vertices + 16-byte tint + alignment/slack */

#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
/* M88: 4-frame rotating GPU-mapped vertex ring buffer (4 x 384 KiB = 1.5 MiB).
 * vita2d uses 3 display buffers with DISPLAY_MAX_PENDING_SWAPS = 2, so at most
 * 2 prior frames can be in-flight in GXM when rf3r_begin_frame() runs; a 4-slot
 * ring keeps 2 full frames of safety margin without per-frame sceGxmFinish(). */
#define VTX_RING_SLOTS 4u
#define VTX_RING_SLICE (512u * 1024u)
/* 512 quads * 6 u16 indices = 6144 B, padded to 8 KiB (exact 4 KiB page multiple) inside the same GPU memblock. */
#define QUAD_IDX_BYTES (8u * 1024u)
#define VTX_RING_TOTAL (VTX_RING_SLOTS * VTX_RING_SLICE + QUAD_IDX_BYTES)
/* M89: 4-slot ring backing for dynamically updated textures (e.g. shared text atlas)
 * and deferred safe free queue backed by SceGxmNotification hardware fragment completion.
 * GPU_SAFE_LAG enforces a minimum 3-frame submission lag before non-blocking frees or
 * in-place ring rewrites even when an emulator (Vita3K Vulkan) writes fragment notifications
 * early at scene submission time, preventing VRAM use-after-free snow/corruption. */
#define TEX_RING_MAX 4
#define GPU_SAFE_LAG 3u
#define DEFERRED_FREE_MAX 512
#endif

typedef struct {
	/* 4 corners in screen space (TL, TR, BL, BR) + UV bounds, shared by quad / quad_rot / quad_4v. */
	float x0, y0, x1, y1, x2, y2, x3, y3;
	float u0, v0, u1, v1;
} quad_v4_t;

typedef struct {
	/* 4 corners in screen space (TL, TR, BL, BR) + per-corner vita2d colors (0xAABBGGRR). */
	float x0, y0, x1, y1, x2, y2, x3, y3;
	uint32_t c0, c1, c2, c3;
} col_quad_t;

typedef struct {
	int used, w, h, bpp;
	int gen;
	int linear;
	int uv_scaled;
	float u_scale, v_scale;
	size_t gpu_bytes;
	vita2d_texture *t;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	vita2d_texture *ring[TEX_RING_MAX];
	uint32_t ring_used[TEX_RING_MAX];
	uint32_t ring_epoch[TEX_RING_MAX];
	int ring_synced_h[TEX_RING_MAX];
	void *ring_map_base[TEX_RING_MAX];
	size_t ring_map_size[TEX_RING_MAX];
	uint8_t ring_mapped[TEX_RING_MAX];
	int ring_idx;
	int ring_valid_h; /* Highest row written so far (avoids full-texture memcpy on partial updates) */
	uint32_t ring_cur_epoch;
#endif
} tex_t;

static struct {
	float vs, vox, voy;
	int view_identity;
	int w, h;
	int clip_on, stencil_dirty, clip_x0, clip_y0, clip_x1, clip_y1;
	int stencil_has_box, stencil_x0, stencil_y0, stencil_x1, stencil_y1;
	int blend_add;
	tex_t tex[MAX_TEX];
	int draws;
	int in_frame;
	int batching, batch_frame, pool_pending, vblank;
	int batch_count, batch_id, batch_slot;
	uint32_t batch_color;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	vita2d_texture_vertex *batch_ring_vtx;
	vita2d_color_vertex *col_ring_vtx;
#endif
	quad_v4_t pending[BATCH_QUADS];
	int col_count;
	col_quad_t col_pending[BATCH_QUADS];
	int batch_calls, col_batch_calls, batch_quads, batch_fallbacks, batch_alloc_failures;
	int batch_pool_restarts, batch_pool_waits;
	long bytes;
} R;

/* Round-robin vertex ring + static 4-vertex indexed quad table: GPU-visible memory we own,
 * independent of vita2d's per-frame pool (33% less vertex ring traffic & 33% fewer vertex shader runs!). */
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
static struct {
#ifdef __vita__
	SceUID uid;
#endif
	uint8_t *base;
	uint16_t *quad_idx;
	unsigned int slot;
	unsigned int used;
	int mapped;
} g_vtx_ring;

static int g_gxm_prog = 0; /* 0 = unknown/clear, 1 = textureTint, 2 = color */
static const vita2d_texture *g_gxm_last_tex = NULL;
static uint32_t g_gxm_last_tint = 0;
static int g_gxm_tint_valid = 0;
static int g_gxm_back_poly_set = 0;
/* M89: Non-blocking GPU fragment completion via SceGxmNotification + deferred texture free queue. */
static volatile unsigned int *g_gxm_notif = NULL;
static uint32_t g_gpu_synced_serial = 0;
static struct {
	vita2d_texture *t;
	uint32_t used_serial;
} g_deferred_free[DEFERRED_FREE_MAX];
static int g_deferred_free_n = 0;

static void gxm_notif_init(void)
{
	volatile unsigned int *reg = sceGxmGetNotificationRegion();
	g_gxm_notif = reg ? &reg[64] : NULL;
	g_gpu_synced_serial = rf3p_resources()->completed;
	if (g_gxm_notif) *g_gxm_notif = g_gpu_synced_serial;
}

static void gxm_poll_completed(void)
{
	if (!g_gxm_notif) return;
	uint32_t done = (uint32_t)(*g_gxm_notif);
	const rf3p_resource_stats_t *rs = rf3p_resources();
	uint32_t lag_cap = (rs->submitted > GPU_SAFE_LAG) ? (rs->submitted - GPU_SAFE_LAG) : 0u;
	uint32_t safe_done = done < lag_cap ? done : lag_cap;
	if (g_gpu_synced_serial > safe_done) safe_done = g_gpu_synced_serial;
	if (safe_done > rs->completed && safe_done <= rs->submitted)
		rf3p_render_completed_to(safe_done);
}

static void gxm_drain_deferred_frees(int force_all)
{
	if (!g_deferred_free_n) return;
	uint32_t done = rf3p_resources()->completed;
	/* Amortize sceGxmUnmapMemory/sceKernelFreeMemBlock syscalls to <= 6/frame during steady gameplay! */
	int budget = (force_all || g_deferred_free_n > DEFERRED_FREE_MAX / 2) ? DEFERRED_FREE_MAX : 6;
	int keep = 0;
	for (int i = 0; i < g_deferred_free_n; i++) {
		if (budget > 0 && (force_all || g_deferred_free[i].used_serial <= done)) {
			if (g_deferred_free[i].t) vita2d_free_texture(g_deferred_free[i].t);
			budget--;
		} else {
			g_deferred_free[keep++] = g_deferred_free[i];
		}
	}
	g_deferred_free_n = keep;
}

static void gxm_reset_state_cache(void)
{
	g_gxm_prog = 0;
	g_gxm_last_tex = NULL;
	g_gxm_tint_valid = 0;
	g_gxm_back_poly_set = 0;
}

static void vtx_ring_fill_quad_indices(uint16_t *idx)
{
	for (unsigned int i = 0; i < BATCH_QUADS; i++) {
		uint16_t b = (uint16_t)(i * 4u);
		idx[i * 6u + 0u] = (uint16_t)(b + 0u); /* TL */
		idx[i * 6u + 1u] = (uint16_t)(b + 1u); /* TR */
		idx[i * 6u + 2u] = (uint16_t)(b + 2u); /* BL */
		idx[i * 6u + 3u] = (uint16_t)(b + 1u); /* TR */
		idx[i * 6u + 4u] = (uint16_t)(b + 3u); /* BR */
		idx[i * 6u + 5u] = (uint16_t)(b + 2u); /* BL */
	}
}

static void vtx_ring_init(void)
{
	if (g_vtx_ring.base) return;
#ifdef __vita__
	SceUID uid = sceKernelAllocMemBlock("rf3_vtx_ring", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW,
	                                    VTX_RING_TOTAL, NULL);
	if (uid < 0) return;
	void *base = NULL;
	if (sceKernelGetMemBlockBase(uid, &base) < 0 || !base) {
		sceKernelFreeMemBlock(uid);
		return;
	}
	if (sceGxmMapMemory(base, VTX_RING_TOTAL, SCE_GXM_MEMORY_ATTRIB_READ) < 0) {
		sceKernelFreeMemBlock(uid);
		return;
	}
	g_vtx_ring.uid = uid;
	g_vtx_ring.base = (uint8_t *)base;
	g_vtx_ring.quad_idx = (uint16_t *)(g_vtx_ring.base + VTX_RING_SLOTS * VTX_RING_SLICE);
	vtx_ring_fill_quad_indices(g_vtx_ring.quad_idx);
	g_vtx_ring.slot = 0;
	g_vtx_ring.used = 0;
	g_vtx_ring.mapped = 1;
#else
	uint8_t *base = (uint8_t *)calloc(1, VTX_RING_TOTAL);
	if (!base) return;
	if (sceGxmMapMemory(base, VTX_RING_TOTAL, SCE_GXM_MEMORY_ATTRIB_READ) < 0) {
		free(base);
		return;
	}
	g_vtx_ring.base = base;
	g_vtx_ring.quad_idx = (uint16_t *)(g_vtx_ring.base + VTX_RING_SLOTS * VTX_RING_SLICE);
	vtx_ring_fill_quad_indices(g_vtx_ring.quad_idx);
	g_vtx_ring.slot = 0;
	g_vtx_ring.used = 0;
	g_vtx_ring.mapped = 1;
#endif
}

static void vtx_ring_shutdown(void)
{
	if (!g_vtx_ring.base) return;
	if (g_vtx_ring.mapped) {
		sceGxmUnmapMemory(g_vtx_ring.base);
		g_vtx_ring.mapped = 0;
	}
#ifdef __vita__
	if (g_vtx_ring.uid >= 0) {
		sceKernelFreeMemBlock(g_vtx_ring.uid);
		g_vtx_ring.uid = -1;
	}
#else
	free(g_vtx_ring.base);
#endif
	g_vtx_ring.base = NULL;
	g_vtx_ring.quad_idx = NULL;
	g_vtx_ring.slot = 0;
	g_vtx_ring.used = 0;
}

static void *vtx_ring_alloc(unsigned int bytes, unsigned int align)
{
	if (!g_vtx_ring.mapped || !g_vtx_ring.base) return NULL;
	unsigned int mask = align - 1u;
	unsigned int off = (g_vtx_ring.used + mask) & ~mask;
	if (off > VTX_RING_SLICE || bytes > VTX_RING_SLICE - off) return NULL;
	g_vtx_ring.used = off + bytes;
	return g_vtx_ring.base + g_vtx_ring.slot * VTX_RING_SLICE + off;
}
#endif

// rf3 colors are 0xAARRGGBB; vita2d wants 0xAABBGGRR.
static uint32_t to_v2d(uint32_t c)
{
	uint32_t a = (c >> 24) & 0xff, r = (c >> 16) & 0xff, g = (c >> 8) & 0xff, b = c & 0xff;
	return (a << 24) | (b << 16) | (g << 8) | r;
}

// Under R.blend_add, libvita2d uses (ONE, ONE) so solid color vertices must
// premultiply RGB by alpha to match render_sw.c and upstream additive fade.
static uint32_t to_v2d_premul_if_add(uint32_t c)
{
	uint32_t a = (c >> 24) & 0xff, r = (c >> 16) & 0xff, g = (c >> 8) & 0xff, b = c & 0xff;
	if (R.blend_add) {
		r = (r * a + 127u) / 255u;
		g = (g * a + 127u) / 255u;
		b = (b * a + 127u) / 255u;
	}
	return (a << 24) | (b << 16) | (g << 8) | r;
}

void rf3r_init(int w, int h)
{
	R.w = w;
	R.h = h;
	R.batching = 0; /* Reference remains the release default until target validation. */
	R.batch_count = R.col_count = R.pool_pending = 0;
	R.clip_on = R.stencil_dirty = R.stencil_has_box = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	R.batch_ring_vtx = NULL;
	R.col_ring_vtx = NULL;
#endif
	R.blend_add = 0;
	R.vs = 1.0f;
	R.vox = R.voy = 0.0f;
	R.view_identity = 1;
	// 128 KiB fallback pool (primary drawing uses our dedicated 4 x 512 KiB vertex ring;
	// saves 896 KiB RAM while still holding 1,300+ fallback draws if the ring is unavailable).
	vita2d_init_advanced(128u << 10);
	// vblank wait ON. It was 0 to keep headless runs fast, but that lets the swap land mid-scanout:
	// on a slow renderer (Vita3K+OpenGL software GL runs this at ~6 fps) the user sees the top of one
	// frame composited over the bottom of the next -- horizontal stripes plus black bands wherever the
	// new frame had been cleared but not yet drawn (reported as "黑条" during map panning, and tearing
	// on the OpenGL backend). Real hardware needs this too: without it the Vita LCD tears the same way.
	// Keep the accepted 60 Hz presentation path; CPU phase logs account for any wait.
	vita2d_set_vblank_wait(1);
	R.vblank = 1;
	// The game's art is 20 px pixel art drawn at 2x; point sampling keeps it crisp.
	// Textures go to LPDDR2 (USER_RW) rather than CDRAM: the atlas + all game art is ~45 MiB and
	// CDRAM is only 112 MiB shared with the display surface, so a big allocation there showed up
	// as corrupted texture reads inside the emulator.
	vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_RW);
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	gxm_reset_state_cache();
	vtx_ring_init();
	gxm_notif_init();
	g_deferred_free_n = 0;
	vita2d_set_blend_mode_add(0);
#endif

}

void rf3r_ortho(int w, int h)
{
	R.w = w;
	R.h = h;
}

int rf3r_wait_for_gpu(void)
{
	if (R.in_frame) return 0; /* Finish cannot complete an unsubmitted open scene. */
	int phase = rf3p_current_phase();
	rf3p_mark(RF3P_GPU_WAIT);
	double start = rf3_now_ms();
	vita2d_wait_rendering_done();
	rf3p_render_completed();
	R.pool_pending = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	g_gpu_synced_serial = rf3p_resources()->submitted;
	gxm_drain_deferred_frees(1);
#endif
	rf3p_sync_wait(rf3_now_ms() - start);
	rf3p_mark(phase);
	return 1;
}

/* Default safety boundary: only a texture last used after the observed completion
 * needs a wait before mapped-data rewrite/free. A single wait covers all previously
 * submitted uses, not one wait per quad or per texture. Unchanged frames add none.
 * The command walk now uploads dirty bitmaps before begin_frame. Never pretend an
 * open scene's pending use was completed; refuse that invalid mutation instead. */
static int sync_resource(int id)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	gxm_poll_completed();
#endif
	if (!rf3p_resource_pending(id)) return 1;
	if (R.in_frame) {
		rf3_log("renderer: refused pending texture mutation inside open scene id=%d", id);
		return 0;
	}
	return rf3r_wait_for_gpu();
}

void rf3r_shutdown(void)
{
	/* An exceptional caller may exit between begin/end. Close that scene without
	 * presenting a partial frame, then observe completion before releasing data. */
	rf3r_abort_frame();
	if (!rf3r_wait_for_gpu()) {
		rf3_log("renderer: shutdown deferred because GPU completion was not observed");
		return;
	}
	for (int i = 0; i < MAX_TEX; i++)
		if (R.tex[i].used) {
			rf3p_texture_destroyed((R.tex[i].gen << TEX_SLOT_BITS) | i);
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
			for (int k = 0; k < TEX_RING_MAX; k++) {
				if (R.tex[i].ring[k]) {
					vita2d_free_texture(R.tex[i].ring[k]);
					R.tex[i].ring[k] = NULL;
				}
				R.tex[i].ring_used[k] = 0;
				R.tex[i].ring_map_base[k] = NULL;
				R.tex[i].ring_map_size[k] = 0;
				R.tex[i].ring_mapped[k] = 0;
			}
			R.tex[i].t = NULL;
			R.tex[i].ring_idx = 0;
#else
			vita2d_free_texture(R.tex[i].t);
			R.tex[i].t = NULL;
#endif
			R.tex[i].used = 0;
		}
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	gxm_drain_deferred_frees(1);
	g_gxm_notif = NULL;
	R.blend_add = 0;
	vita2d_set_blend_mode_add(0);
	gxm_reset_state_cache();
	vtx_ring_shutdown();
#endif
	vita2d_fini();
}


/* Texture ids are (generation << 8) | slot so a released id is never handed out again. The shim
 * caches texture sizes by id and BitmapData sprites keep the id they were born with; recycling a
 * slot used to repoint old sprites at a different image (the minimap then sampled the wrong part
 * of another atlas and rendered black). */
static int g_tex_gen = 1;

static int next_tex_gen(int slot)
{
	/* Keep (gen << 12) | slot strictly positive in 32-bit signed int (1..0x7ffff). */
	int g = g_tex_gen++;
	if (g_tex_gen > 0x7ffff || g_tex_gen <= 0)
		g_tex_gen = 1;
	if (g == R.tex[slot].gen) {
		g = g_tex_gen++;
		if (g_tex_gen > 0x7ffff || g_tex_gen <= 0)
			g_tex_gen = 1;
	}
	return g;
}

#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
static void tex_record_mapping(tex_t *tx, int k, vita2d_texture *rt)
{
	void *datap = rt ? vita2d_texture_get_datap(rt) : NULL;
	if (!datap || tx->h <= 0) {
		tx->ring_map_base[k] = NULL;
		tx->ring_map_size[k] = 0;
		tx->ring_mapped[k] = 0;
		return;
	}
	void *mbase = datap;
	size_t msize = tx->gpu_bytes > 0u ? tx->gpu_bytes : (size_t)vita2d_texture_get_stride(rt) * (size_t)tx->h;
#ifdef __vita__
	SceKernelMemBlockInfo info;
	memset(&info, 0, sizeof info);
	info.size = sizeof info;
	if (sceKernelGetMemBlockInfoByAddr(datap, &info) >= 0 && info.mappedBase && info.mappedSize) {
		mbase = info.mappedBase;
		msize = (size_t)info.mappedSize;
	} else {
		msize = (msize + 4095u) & ~(size_t)4095u;
	}
#endif
	tx->ring_map_base[k] = mbase;
	tx->ring_map_size[k] = msize;
	tx->ring_mapped[k] = 1;
}
#endif

static inline int tex_slot(int id)
{
	int slot = id & TEX_SLOT_MASK;
	if (slot <= 0 || slot >= MAX_TEX || id <= 0)
		return 0;
	if (!R.tex[slot].used || R.tex[slot].gen != (id >> TEX_SLOT_BITS))
		return 0;
	return slot;
}

static void copy_rgba_rows_padded(uint8_t *dst_base, unsigned int stride,
                                  const uint8_t *src, int w, int h)
{
	unsigned int row_bytes = (unsigned int)w * 4u;
	if (stride == row_bytes) {
		memcpy(dst_base, src, (size_t)row_bytes * (size_t)h);
		return;
	}
	unsigned int pad_bytes = stride > row_bytes ? stride - row_bytes : 0u;
	for (int y = 0; y < h; y++) {
		uint8_t *row = dst_base + (size_t)y * stride;
		memcpy(row, src, row_bytes);
		if (pad_bytes > 0u) {
			/* Replicate rightmost edge pixel into stride padding so bilinear/swizzle fetches
			 * on non-multiple-of-8 widths never read uninitialized USER_RW memory. */
			const uint8_t *edge = row + row_bytes - 4u;
			uint8_t *p = row + row_bytes;
			unsigned int rem = pad_bytes;
			while (rem >= 4u) {
				p[0] = edge[0]; p[1] = edge[1]; p[2] = edge[2]; p[3] = edge[3];
				p += 4;
				rem -= 4u;
			}
			if (rem > 0u) memset(p, 0, rem);
		}
		src += row_bytes;
	}
}

static void copy_rgb565_rows_padded(uint8_t *dst_base, unsigned int stride,
                                    const uint16_t *src, int w, int h)
{
	unsigned int row_bytes = (unsigned int)w * 2u;
	if (stride == row_bytes) {
		memcpy(dst_base, src, (size_t)row_bytes * (size_t)h);
		return;
	}
	unsigned int pad_bytes = stride > row_bytes ? stride - row_bytes : 0u;
	for (int y = 0; y < h; y++) {
		uint8_t *row = dst_base + (size_t)y * stride;
		memcpy(row, src, row_bytes);
		if (pad_bytes > 0u) {
			uint16_t edge = src[w - 1];
			uint16_t *p = (uint16_t *)(row + row_bytes);
			unsigned int rem = pad_bytes / 2u;
			while (rem-- > 0u) *p++ = edge;
		}
		src += w;
	}
}

#ifdef __vita__
/* Direct USER_RW linear texture allocation without libvita2d's redundant full-surface memset
 * or extra sceKernelGetMemBlockInfoByAddr syscall. Layout matches vita2d_free_texture() 100%. */
static vita2d_texture *vita_alloc_linear_tex_fast(int w, int h, int bpp, SceGxmTextureFormat gfmt,
                                                  void **out_datap, size_t *out_alloc, unsigned int *out_stride)
{
	if (w <= 0 || h <= 0 || w > 4096 || h > 4096) return NULL;
	unsigned int aligned_w = ((unsigned int)w + 7u) & ~7u;
	unsigned int stride = aligned_w * (unsigned int)bpp;
	size_t raw_size = (size_t)stride * (size_t)h;
	size_t alloc_size = (raw_size + 4095u) & ~(size_t)4095u;
	vita2d_texture *t = (vita2d_texture *)calloc(1, sizeof(vita2d_texture));
	if (!t) return NULL;
	SceUID uid = sceKernelAllocMemBlock("r4_lin_tex", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW,
	                                    (SceSize)alloc_size, NULL);
	if (uid < 0) { free(t); return NULL; }
	void *datap = NULL;
	if (sceKernelGetMemBlockBase(uid, &datap) < 0 || !datap) {
		sceKernelFreeMemBlock(uid);
		free(t);
		return NULL;
	}
	if (sceGxmMapMemory(datap, (SceSize)alloc_size, SCE_GXM_MEMORY_ATTRIB_RW) < 0) {
		sceKernelFreeMemBlock(uid);
		free(t);
		return NULL;
	}
	t->data_UID = uid;
	if (sceGxmTextureInitLinear(&t->gxm_tex, datap, gfmt, (unsigned)w, (unsigned)h, 0) < 0) {
		sceGxmUnmapMemory(datap);
		sceKernelFreeMemBlock(uid);
		free(t);
		return NULL;
	}
	sceGxmTextureSetUAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
	sceGxmTextureSetVAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
	*out_datap = datap;
	*out_alloc = alloc_size;
	*out_stride = stride;
	return t;
}
#endif

int rf3r_texture_create(const uint8_t *rgba, int w, int h, int linear)
{
	if (!rgba || w <= 0 || h <= 0) {
		rf3p_texture_failed();
		return 0;
	}
	static int midscene_warns = 0;
	if (R.in_frame && ++midscene_warns <= 8)
		rf3_log("renderer: warning texture_create inside open scene (%dx%d)", w, h);
	for (int i = 1; i < MAX_TEX; i++) {
		if (R.tex[i].used)
			continue;
#ifdef __vita__
		void *datap = NULL;
		size_t alloc_size = 0;
		unsigned int stride = 0;
		vita2d_texture *t = vita_alloc_linear_tex_fast(w, h, 4, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR,
		                                               &datap, &alloc_size, &stride);
		if (!t) {
			rf3p_texture_failed();
			return 0;
		}
		copy_rgba_rows_padded((uint8_t *)datap, stride, rgba, w, h);
#else
		vita2d_texture *t = vita2d_create_empty_texture_format(
		    (unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
		if (!t) {
			rf3p_texture_failed();
			return 0;
		}
#if defined(RF3_VITA2D_GXM_WRAP_TEST)
		t->gxm_rtgt = NULL;
		t->depth_UID = 0;
#endif
		unsigned int stride = vita2d_texture_get_stride(t);
		void *datap = vita2d_texture_get_datap(t);
		copy_rgba_rows_padded((uint8_t *)datap, stride, rgba, w, h);
#endif
		vita2d_texture_set_filters(t, linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
		                           linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		R.tex[i].used = 1;
		R.tex[i].w = w;
		R.tex[i].h = h;
		R.tex[i].bpp = 4;
		R.tex[i].linear = linear;
		R.tex[i].uv_scaled = 0;
		R.tex[i].u_scale = 1.0f;
		R.tex[i].v_scale = 1.0f;
		R.tex[i].gpu_bytes = (size_t)w * (size_t)h * 4u;
		R.tex[i].t = t;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		R.tex[i].ring[0] = t;
		R.tex[i].ring_used[0] = 0;
		R.tex[i].ring_cur_epoch = 1u;
		R.tex[i].ring_epoch[0] = 1u;
		R.tex[i].ring_synced_h[0] = h;
#ifdef __vita__
		R.tex[i].ring_map_base[0] = datap;
		R.tex[i].ring_map_size[0] = alloc_size;
		R.tex[i].ring_mapped[0] = 1;
#else
		tex_record_mapping(&R.tex[i], 0, t);
#endif
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring[k] = NULL;
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_epoch[k] = 0;
			R.tex[i].ring_synced_h[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].ring_idx = 0;
		R.tex[i].ring_valid_h = h;
#endif
		R.bytes += (long)w * h * 4;
		R.tex[i].gen = next_tex_gen(i);
		rf3_log("tex %d: %dx%d (%ld KiB, total %ld KiB)", i, w, h, (long)w * h * 4 / 1024, R.bytes / 1024);
		int id = (R.tex[i].gen << TEX_SLOT_BITS) | i;
		rf3p_texture_created(id, w, h, (size_t)stride * (size_t)h, datap);
		return id;
	}
	rf3p_texture_failed();
	return 0;
}

int rf3r_texture_create_rgb565(const uint16_t *rgb565, int w, int h, int linear)
{
	if (!rgb565 || w <= 0 || h <= 0) {
		rf3p_texture_failed();
		return 0;
	}
	for (int i = 1; i < MAX_TEX; i++) {
		if (R.tex[i].used)
			continue;
#ifdef __vita__
		void *datap = NULL;
		size_t alloc_size = 0;
		unsigned int stride = 0;
		vita2d_texture *t = vita_alloc_linear_tex_fast(w, h, 2, SCE_GXM_TEXTURE_FORMAT_U5U6U5_RGB,
		                                               &datap, &alloc_size, &stride);
		if (!t) {
			rf3p_texture_failed();
			return 0;
		}
		copy_rgb565_rows_padded((uint8_t *)datap, stride, rgb565, w, h);
#else
		vita2d_texture *t = vita2d_create_empty_texture_format(
		    (unsigned)w, (unsigned)h, SCE_GXM_TEXTURE_FORMAT_U5U6U5_RGB);
		if (!t) {
			rf3p_texture_failed();
			return 0;
		}
#if defined(RF3_VITA2D_GXM_WRAP_TEST)
		t->gxm_rtgt = NULL;
		t->depth_UID = 0;
#endif
		unsigned int stride = vita2d_texture_get_stride(t);
		void *datap = vita2d_texture_get_datap(t);
		copy_rgb565_rows_padded((uint8_t *)datap, stride, rgb565, w, h);
#endif
		vita2d_texture_set_filters(t, linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
		                           linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		R.tex[i].used = 1;
		R.tex[i].w = w;
		R.tex[i].h = h;
		R.tex[i].bpp = 2;
		R.tex[i].linear = linear;
		R.tex[i].uv_scaled = 0;
		R.tex[i].u_scale = 1.0f;
		R.tex[i].v_scale = 1.0f;
		R.tex[i].gpu_bytes = (size_t)w * (size_t)h * 2u;
		R.tex[i].t = t;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		R.tex[i].ring[0] = t;
		R.tex[i].ring_used[0] = 0;
		R.tex[i].ring_cur_epoch = 1u;
		R.tex[i].ring_epoch[0] = 1u;
		R.tex[i].ring_synced_h[0] = h;
#ifdef __vita__
		R.tex[i].ring_map_base[0] = datap;
		R.tex[i].ring_map_size[0] = alloc_size;
		R.tex[i].ring_mapped[0] = 1;
#else
		tex_record_mapping(&R.tex[i], 0, t);
#endif
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring[k] = NULL;
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_epoch[k] = 0;
			R.tex[i].ring_synced_h[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].ring_idx = 0;
		R.tex[i].ring_valid_h = h;
#endif
		R.bytes += (long)w * h * 2;
		R.tex[i].gen = next_tex_gen(i);
		rf3_log("tex %d: %dx%d rgb565 (%ld KiB, total %ld KiB)", i, w, h, (long)w * h * 2 / 1024, R.bytes / 1024);
		int id = (R.tex[i].gen << TEX_SLOT_BITS) | i;
		rf3p_texture_created(id, w, h, (size_t)stride * (size_t)h, datap);
		return id;
	}
	rf3p_texture_failed();
	return 0;
}

int rf3r_texture_create_bc(const uint8_t *swizzled, int w, int h, int pw, int ph, int is_bc3, int linear)
{
#ifdef __vita__
	if (!swizzled || w <= 0 || h <= 0 || pw < 4 || ph < 4 || pw > 4096 || ph > 4096 ||
	    (pw & (pw - 1)) != 0 || (ph & (ph - 1)) != 0) {
		rf3p_texture_failed();
		return 0;
	}
	size_t raw_size = ((size_t)pw >> 2) * ((size_t)ph >> 2) * (is_bc3 ? 16u : 8u);
	size_t alloc_size = (raw_size + 4095u) & ~(size_t)4095u;
	for (int i = 1; i < MAX_TEX; i++) {
		if (R.tex[i].used)
			continue;
		vita2d_texture *t = (vita2d_texture *)calloc(1, sizeof(vita2d_texture));
		if (!t) {
			rf3p_texture_failed();
			return 0;
		}
		SceUID uid = sceKernelAllocMemBlock("r4_bc_tex", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW,
		                                    (SceSize)alloc_size, NULL);
		if (uid < 0) {
			free(t);
			rf3p_texture_failed();
			return 0;
		}
		void *datap = NULL;
		if (sceKernelGetMemBlockBase(uid, &datap) < 0 || !datap) {
			sceKernelFreeMemBlock(uid);
			free(t);
			rf3p_texture_failed();
			return 0;
		}
		if (sceGxmMapMemory(datap, (SceSize)alloc_size, SCE_GXM_MEMORY_ATTRIB_READ) < 0) {
			sceKernelFreeMemBlock(uid);
			free(t);
			rf3p_texture_failed();
			return 0;
		}
		memcpy(datap, swizzled, raw_size);
		t->data_UID = uid;
		SceGxmTextureFormat gfmt = is_bc3
			? SCE_GXM_TEXTURE_FORMAT_UBC3_ABGR
			: SCE_GXM_TEXTURE_FORMAT_UBC1_1BGR;
		int err = sceGxmTextureInitSwizzled(&t->gxm_tex, datap, gfmt, (unsigned)pw, (unsigned)ph, 1);
		if (err < 0) {
			sceGxmUnmapMemory(datap);
			sceKernelFreeMemBlock(uid);
			free(t);
			rf3_log("renderer: sceGxmTextureInitSwizzled BC%d %dx%d failed (0x%08x)", is_bc3 ? 3 : 1, pw, ph, err);
			rf3p_texture_failed();
			return 0;
		}
		sceGxmTextureSetUAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
		sceGxmTextureSetVAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
		vita2d_texture_set_filters(t, linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
		                           linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		R.tex[i].used = 1;
		R.tex[i].w = w;
		R.tex[i].h = h;
		R.tex[i].bpp = is_bc3 ? 1 : 0;
		R.tex[i].linear = linear;
		R.tex[i].uv_scaled = (pw != w || ph != h) ? 1 : 0;
		R.tex[i].u_scale = (float)w / (float)pw;
		R.tex[i].v_scale = (float)h / (float)ph;
		R.tex[i].gpu_bytes = raw_size;
		R.tex[i].t = t;
		R.tex[i].ring[0] = t;
		R.tex[i].ring_used[0] = 0;
		R.tex[i].ring_map_base[0] = datap;
		R.tex[i].ring_map_size[0] = alloc_size;
		R.tex[i].ring_mapped[0] = 1;
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring[k] = NULL;
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].ring_idx = 0;
		R.tex[i].ring_valid_h = ph;
		R.tex[i].ring_cur_epoch = 1;
		R.tex[i].ring_epoch[0] = 1;
		R.tex[i].ring_synced_h[0] = ph;
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring_epoch[k] = 0;
			R.tex[i].ring_synced_h[k] = 0;
		}
		R.bytes += (long)raw_size;
		R.tex[i].gen = next_tex_gen(i);
		int id = (R.tex[i].gen << TEX_SLOT_BITS) | i;
		rf3p_texture_created(id, w, h, raw_size, datap);
		return id;
	}
	rf3p_texture_failed();
	return 0;
#else
	(void)swizzled; (void)w; (void)h; (void)pw; (void)ph; (void)is_bc3; (void)linear;
	return 0;
#endif
}

int rf3r_texture_adopt_memblock(int32_t uid, void *datap, size_t alloc_size,
                                int w, int h, int pw, int ph, int img_fmt, int linear)
{
#ifdef __vita__
	if (uid < 0 || !datap || alloc_size < 4096u || w <= 0 || h <= 0) {
		rf3p_texture_failed();
		return 0;
	}
	int is_bc = (img_fmt == 2 || img_fmt == 3);
	if (is_bc) {
		if (pw < 4 || ph < 4 || pw > 4096 || ph > 4096 || (pw & (pw - 1)) != 0 || (ph & (ph - 1)) != 0) {
			rf3p_texture_failed();
			return 0;
		}
	} else if (w > 4096 || h > 4096) {
		rf3p_texture_failed();
		return 0;
	}
	for (int i = 1; i < MAX_TEX; i++) {
		if (R.tex[i].used)
			continue;
		vita2d_texture *t = (vita2d_texture *)calloc(1, sizeof(vita2d_texture));
		if (!t) {
			rf3p_texture_failed();
			return 0;
		}
		if (sceGxmMapMemory(datap, (SceSize)alloc_size, SCE_GXM_MEMORY_ATTRIB_READ) < 0) {
			free(t);
			rf3p_texture_failed();
			return 0;
		}
		t->data_UID = (SceUID)uid;
		int err = 0;
		size_t gpu_bytes = 0;
		int bpp = 4;
		if (is_bc) {
			int is_bc3 = (img_fmt == 2);
			SceGxmTextureFormat gfmt = is_bc3
				? SCE_GXM_TEXTURE_FORMAT_UBC3_ABGR
				: SCE_GXM_TEXTURE_FORMAT_UBC1_1BGR;
			err = sceGxmTextureInitSwizzled(&t->gxm_tex, datap, gfmt, (unsigned)pw, (unsigned)ph, 1);
			gpu_bytes = ((size_t)pw >> 2) * ((size_t)ph >> 2) * (is_bc3 ? 16u : 8u);
			bpp = is_bc3 ? 1 : 0;
		} else {
			int is_565 = (img_fmt == 1);
			SceGxmTextureFormat gfmt = is_565
				? SCE_GXM_TEXTURE_FORMAT_U5U6U5_RGB
				: SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR;
			err = sceGxmTextureInitLinear(&t->gxm_tex, datap, gfmt, (unsigned)w, (unsigned)h, 0);
			bpp = is_565 ? 2 : 4;
			gpu_bytes = (size_t)w * (size_t)h * (size_t)bpp;
		}
		if (err < 0) {
			sceGxmUnmapMemory(datap);
			free(t);
			rf3p_texture_failed();
			return 0;
		}
		sceGxmTextureSetUAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
		sceGxmTextureSetVAddrMode(&t->gxm_tex, SCE_GXM_TEXTURE_ADDR_CLAMP);
		vita2d_texture_set_filters(t, linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
		                           linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
		R.tex[i].used = 1;
		R.tex[i].w = w;
		R.tex[i].h = h;
		R.tex[i].bpp = bpp;
		R.tex[i].linear = linear;
		if (is_bc) {
			R.tex[i].uv_scaled = (pw != w || ph != h) ? 1 : 0;
			R.tex[i].u_scale = (float)w / (float)pw;
			R.tex[i].v_scale = (float)h / (float)ph;
		} else {
			R.tex[i].uv_scaled = 0;
			R.tex[i].u_scale = 1.0f;
			R.tex[i].v_scale = 1.0f;
		}
		R.tex[i].gpu_bytes = gpu_bytes;
		R.tex[i].t = t;
		R.tex[i].ring[0] = t;
		R.tex[i].ring_used[0] = 0;
		R.tex[i].ring_cur_epoch = 1u;
		R.tex[i].ring_epoch[0] = 1u;
		R.tex[i].ring_synced_h[0] = is_bc ? ph : h;
		R.tex[i].ring_map_base[0] = datap;
		R.tex[i].ring_map_size[0] = alloc_size;
		R.tex[i].ring_mapped[0] = 1;
		for (int k = 1; k < TEX_RING_MAX; k++) {
			R.tex[i].ring[k] = NULL;
			R.tex[i].ring_used[k] = 0;
			R.tex[i].ring_epoch[k] = 0;
			R.tex[i].ring_synced_h[k] = 0;
			R.tex[i].ring_map_base[k] = NULL;
			R.tex[i].ring_map_size[k] = 0;
			R.tex[i].ring_mapped[k] = 0;
		}
		R.tex[i].ring_idx = 0;
		R.tex[i].ring_valid_h = is_bc ? ph : h;
		R.bytes += (long)gpu_bytes;
		R.tex[i].gen = next_tex_gen(i);
		int id = (R.tex[i].gen << TEX_SLOT_BITS) | i;
		rf3p_texture_created(id, w, h, gpu_bytes, datap);
		return id;
	}
	rf3p_texture_failed();
	return 0;
#else
	(void)uid; (void)datap; (void)alloc_size; (void)w; (void)h;
	(void)pw; (void)ph; (void)img_fmt; (void)linear;
	return 0;
#endif
}

#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
/* M89 + P0.1: Acquire an idle backing texture for update without blocking on sceGxmFinish().
 * Invariant: for every slot k with ring_epoch[k] == ring_cur_epoch, rows [0 .. ring_synced_h[k])
 * in ring[k] are bit-identical to ring[cur]. On region write [region_y .. region_end_y), we only
 * copy the delta bands outside [region_y .. region_end_y) that pick does not yet have, and callers
 * clamp other slots' ring_synced_h[k] <= region_y so horizontal shelf appends never leave stale rows.
 * Returns 0 = refused/failed, 1 = active backing is idle (update in-place, sync path),
 * 2 = switched to a different idle/new ring backing (caller writes pixels + async profile). */
static void tex_copy_rows_between(vita2d_texture *dst_tex, vita2d_texture *src_tex, int w, int y0, int y1)
{
	int rows = y1 - y0;
	if (rows <= 0) return;
	const uint8_t *old_base = (const uint8_t *)vita2d_texture_get_datap(src_tex);
	uint8_t *new_base = (uint8_t *)vita2d_texture_get_datap(dst_tex);
	unsigned int old_stride = vita2d_texture_get_stride(src_tex);
	unsigned int new_stride = vita2d_texture_get_stride(dst_tex);
	if (old_stride == new_stride) {
		memcpy(new_base + (size_t)y0 * new_stride,
		       old_base + (size_t)y0 * old_stride,
		       (size_t)old_stride * (size_t)rows);
	} else {
		size_t row_b = (size_t)w * 4u;
		for (int ry = y0; ry < y1; ry++)
			memcpy(new_base + (size_t)ry * new_stride, old_base + (size_t)ry * old_stride, row_b);
	}
}

static int tex_ring_acquire_for_update(tex_t *tx, int id, int full_overwrite, int region_y, int region_end_y)
{
	gxm_poll_completed();
	uint32_t done = rf3p_resources()->completed;
	int cur = tx->ring_idx;
	if (tx->ring_used[cur] <= done)
		return 1;
	if (R.in_frame) {
		rf3_log("renderer: refused pending texture mutation inside open scene id=%d", id);
		return 0;
	}
	int pick = -1;
	for (int k = 0; k < TEX_RING_MAX; k++) {
		if (tx->ring[k] && tx->ring_used[k] <= done) { pick = k; break; }
	}
	if (pick < 0) {
		for (int k = 0; k < TEX_RING_MAX; k++) {
			if (!tx->ring[k]) {
				vita2d_texture *nt = vita2d_create_empty_texture_format(
				    (unsigned)tx->w, (unsigned)tx->h, SCE_GXM_TEXTURE_FORMAT_U8U8U8U8_ABGR);
				if (!nt) break;
				nt->gxm_rtgt = NULL;
				nt->depth_UID = 0;
				/* vita2d_create_empty_texture_format already zeroes datap on Vita (no duplicate 4 MiB memset!). */
				vita2d_texture_set_filters(nt,
				    tx->linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT,
				    tx->linear ? SCE_GXM_TEXTURE_FILTER_LINEAR : SCE_GXM_TEXTURE_FILTER_POINT);
				tx->ring[k] = nt;
				tx->ring_used[k] = 0;
				tx->ring_epoch[k] = 0;
				tx->ring_synced_h[k] = 0;
				tex_record_mapping(tx, k, nt);
				pick = k;
				break;
			}
		}
	}
	if (pick >= 0) {
		if (!full_overwrite && pick != cur) {
			int prev_valid = tx->ring_valid_h;
			if (prev_valid > tx->h) prev_valid = tx->h;
			int valid_prefix = (tx->ring_epoch[pick] == tx->ring_cur_epoch) ? tx->ring_synced_h[pick] : 0;
			int top_end = region_y < prev_valid ? region_y : prev_valid;
			if (valid_prefix < top_end) {
				tex_copy_rows_between(tx->ring[pick], tx->ring[cur], tx->w, valid_prefix, top_end);
			}
			if (region_end_y < prev_valid) {
				tex_copy_rows_between(tx->ring[pick], tx->ring[cur], tx->w, region_end_y, prev_valid);
			}
		}
		tx->ring_idx = pick;
		tx->t = tx->ring[pick];
		tx->ring_used[pick] = 0;
		return 2;
	}
	return sync_resource(id) ? 1 : 0;
}
#endif

void rf3r_texture_set_valid_height(int tex, int valid_h)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	tex = tex_slot(tex);
	if (!tex || !R.tex[tex].used) return;
	if (valid_h < 0) valid_h = 0;
	if (valid_h > R.tex[tex].h) valid_h = R.tex[tex].h;
	if (valid_h == 0) {
		/* Epoch reset: invalidate all ring slots' cached synced rows without zeroing 4 MiB! */
		R.tex[tex].ring_cur_epoch++;
		if (R.tex[tex].ring_cur_epoch == 0u) R.tex[tex].ring_cur_epoch = 1u;
		for (int k = 0; k < TEX_RING_MAX; k++) {
			R.tex[tex].ring_epoch[k] = 0;
			R.tex[tex].ring_synced_h[k] = 0;
		}
		R.tex[tex].ring_valid_h = 0;
	} else {
		R.tex[tex].ring_valid_h = valid_h;
		int cur = R.tex[tex].ring_idx;
		R.tex[tex].ring_epoch[cur] = R.tex[tex].ring_cur_epoch;
		R.tex[tex].ring_synced_h[cur] = valid_h;
	}
#else
	(void)tex; (void)valid_h;
#endif
}

void rf3r_texture_update(int tex, const uint8_t *rgba)
{
	int id = tex;
	tex = tex_slot(tex);
	if (!tex || !R.tex[tex].t || !rgba) { rf3p_texture_invalid(); return; }
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	int acq = tex_ring_acquire_for_update(&R.tex[tex], id, 1, 0, R.tex[tex].h);
	if (!acq) return;
	R.tex[tex].ring_cur_epoch++;
	if (R.tex[tex].ring_cur_epoch == 0u) R.tex[tex].ring_cur_epoch = 1u;
	R.tex[tex].ring_valid_h = R.tex[tex].h;
	R.tex[tex].ring_epoch[R.tex[tex].ring_idx] = R.tex[tex].ring_cur_epoch;
	R.tex[tex].ring_synced_h[R.tex[tex].ring_idx] = R.tex[tex].h;
	if (acq == 2) rf3p_texture_updated_async(id);
	else rf3p_texture_updated(id);
#else
	if (!sync_resource(id)) return;
	rf3p_texture_updated(id);
#endif
	int w = R.tex[tex].w, h = R.tex[tex].h;
	copy_rgba_rows_padded((uint8_t *)vita2d_texture_get_datap(R.tex[tex].t),
	                      vita2d_texture_get_stride(R.tex[tex].t), rgba, w, h);
}

void rf3r_texture_update_region(int tex, const uint8_t *rgba, int y, int h)
{
	int id = tex;
	tex = tex_slot(tex);
	if (!tex || !R.tex[tex].t || !rgba) { rf3p_texture_invalid(); return; }
	if (y < 0) { h += y; y = 0; }
	if (h <= 0 || y + h > R.tex[tex].h) { /* out of bounds: full update is the safe path */
		rf3r_texture_update(id, rgba);
		return;
	}
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	int end_y = y + h;
	int full_ov = (y == 0 && (h >= R.tex[tex].h || R.tex[tex].ring_valid_h == 0));
	int acq = tex_ring_acquire_for_update(&R.tex[tex], id, full_ov, y, end_y);
	if (!acq) return;
	if (full_ov) {
		R.tex[tex].ring_valid_h = end_y;
	} else if (end_y > R.tex[tex].ring_valid_h) {
		R.tex[tex].ring_valid_h = end_y;
	}
	int cur = R.tex[tex].ring_idx;
	for (int k = 0; k < TEX_RING_MAX; k++) {
		if (k != cur && R.tex[tex].ring_epoch[k] == R.tex[tex].ring_cur_epoch && R.tex[tex].ring_synced_h[k] > y)
			R.tex[tex].ring_synced_h[k] = y;
	}
	R.tex[tex].ring_epoch[cur] = R.tex[tex].ring_cur_epoch;
	R.tex[tex].ring_synced_h[cur] = R.tex[tex].ring_valid_h;
	if (acq == 2) rf3p_texture_updated_async(id);
	else rf3p_texture_updated(id);
#else
	if (!sync_resource(id)) return;
	rf3p_texture_updated(id);
#endif
	int w = R.tex[tex].w;
	unsigned int stride = vita2d_texture_get_stride(R.tex[tex].t);
	uint8_t *base = (uint8_t *)vita2d_texture_get_datap(R.tex[tex].t) + (size_t)y * stride;
	copy_rgba_rows_padded(base, stride, rgba, w, h);
}

void rf3r_texture_destroy(int tex)
{
	int id = tex;
	tex = tex_slot(tex);
	if (tex) {
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		gxm_poll_completed();
		gxm_drain_deferred_frees(0);
		uint32_t done = rf3p_resources()->completed;
		int in_flight = 0;
		for (int k = 0; k < TEX_RING_MAX; k++) {
			if (R.tex[tex].ring[k] && R.tex[tex].ring_used[k] > done) in_flight++;
		}
		if (in_flight > 0 && !R.in_frame && g_gxm_notif && g_deferred_free_n + in_flight <= DEFERRED_FREE_MAX) {
			for (int k = 0; k < TEX_RING_MAX; k++) {
				vita2d_texture *rt = R.tex[tex].ring[k];
				if (!rt) continue;
				if (R.tex[tex].ring_used[k] > done) {
					g_deferred_free[g_deferred_free_n].t = rt;
					g_deferred_free[g_deferred_free_n].used_serial = R.tex[tex].ring_used[k];
					g_deferred_free_n++;
				} else {
					vita2d_free_texture(rt);
				}
				R.tex[tex].ring[k] = NULL;
				R.tex[tex].ring_used[k] = 0;
				R.tex[tex].ring_map_base[k] = NULL;
				R.tex[tex].ring_map_size[k] = 0;
				R.tex[tex].ring_mapped[k] = 0;
			}
			rf3p_texture_destroyed_deferred(id);
			R.bytes -= (long)(R.tex[tex].gpu_bytes ? R.tex[tex].gpu_bytes : (size_t)R.tex[tex].w * (size_t)R.tex[tex].h * (size_t)(R.tex[tex].bpp > 0 ? R.tex[tex].bpp : 4));
			R.tex[tex].used = 0;
			R.tex[tex].gpu_bytes = 0;
			R.tex[tex].uv_scaled = 0;
			R.tex[tex].t = NULL;
			R.tex[tex].ring_idx = 0;
			return;
		}
		if (in_flight > 0 && !sync_resource(id)) return;
		rf3p_texture_destroyed(id);
		R.bytes -= (long)(R.tex[tex].gpu_bytes ? R.tex[tex].gpu_bytes : (size_t)R.tex[tex].w * (size_t)R.tex[tex].h * (size_t)(R.tex[tex].bpp > 0 ? R.tex[tex].bpp : 4));
		for (int k = 0; k < TEX_RING_MAX; k++) {
			if (R.tex[tex].ring[k]) {
				vita2d_free_texture(R.tex[tex].ring[k]);
				R.tex[tex].ring[k] = NULL;
			}
			R.tex[tex].ring_used[k] = 0;
			R.tex[tex].ring_map_base[k] = NULL;
			R.tex[tex].ring_map_size[k] = 0;
			R.tex[tex].ring_mapped[k] = 0;
		}
		R.tex[tex].used = 0;
		R.tex[tex].gpu_bytes = 0;
		R.tex[tex].uv_scaled = 0;
		R.tex[tex].t = NULL;
		R.tex[tex].ring_idx = 0;
#else
		if (!sync_resource(id)) return;
		rf3p_texture_destroyed(id);
		R.bytes -= (long)(R.tex[tex].gpu_bytes ? R.tex[tex].gpu_bytes : (size_t)R.tex[tex].w * (size_t)R.tex[tex].h * (size_t)(R.tex[tex].bpp > 0 ? R.tex[tex].bpp : 4));
		vita2d_free_texture(R.tex[tex].t);
		R.tex[tex].used = 0;
		R.tex[tex].gpu_bytes = 0;
		R.tex[tex].uv_scaled = 0;
		R.tex[tex].t = NULL;
#endif
	}
}

/* M44: merge only adjacent unrotated quads with the SAME generation-bearing
 * texture id AND tint. No sorting, per-vertex tint, or raw-GXM backend is used.
 * CPU staging retains the original helper arguments for an allocation fallback.
 * Only fresh vita2d_pool_memalign blocks are ever passed to the GPU; once drawn,
 * no block is written again until completion has been observed before pool reset. */
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
static int g_gxm_scene_open = 0;
#endif

/* M71: exact viewport clipping uses stencil rather than tile-granular region
 * clipping. Never call vita2d's unchecked clipping rectangle draw helpers. */
static void stencil_test71(int enabled)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
 SceGxmContext *ctx = vita2d_get_context();
 if (!ctx) return;
 sceGxmSetFrontStencilRef(ctx,1); sceGxmSetBackStencilRef(ctx,1);
 SceGxmStencilFunc f = enabled ? SCE_GXM_STENCIL_FUNC_EQUAL : SCE_GXM_STENCIL_FUNC_ALWAYS;
 sceGxmSetFrontStencilFunc(ctx,f,SCE_GXM_STENCIL_OP_KEEP,SCE_GXM_STENCIL_OP_KEEP,SCE_GXM_STENCIL_OP_KEEP,255,0);
 sceGxmSetBackStencilFunc(ctx,f,SCE_GXM_STENCIL_OP_KEEP,SCE_GXM_STENCIL_OP_KEEP,SCE_GXM_STENCIL_OP_KEEP,255,0);
#else
 (void)enabled; /* Non-GXM host tests do not simulate stencil rasterization. */
#endif
}

static int helper_pool_space(void)
{
	if (vita2d_pool_free_space() >= HELPER_POOL_BYTES) return 1;
	/* Exceptional pool exhaustion: submit the prefix, observe completion, then
	 * continue on the SAME backbuffer. Do not clear or swap. start_drawing does
	 * not reset the projection, depth state, or pixel contents in installed vita2d.
	 * Each segment has its own M43 serial; replay re-marks use in the new segment. */
	vita2d_end_drawing();
	rf3p_render_submitted();
	R.in_frame = 0;
	rf3r_wait_for_gpu();
	R.batch_pool_waits++;
	R.batch_pool_restarts++;
	rf3p_render_begin();
	vita2d_start_drawing();
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (!g_gxm_scene_open) {
		vita2d_end_drawing();
		rf3p_render_submitted();
		R.in_frame = 0;
		R.pool_pending = 1;
		return 0;
	}
#endif
	R.in_frame = 1;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	gxm_reset_state_cache();
#endif
	/* Segments reuse the same depth/stencil surface; restore its test after begin. */
	if (R.clip_on) stencil_test71(1);
	if (vita2d_pool_free_space() >= HELPER_POOL_BYTES) return 1;
	rf3_log("renderer: fresh vita2d pool cannot fit a reference draw; frame aborted without present");
	rf3r_abort_frame();
	return 0;
}

#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
/* M50/M58: Checked GXM scene lifecycle & draw helpers.
 * Real-hardware dumps (M49 psp2core & M57 gxm_errors.txt) proved libvita2d ignores the
 * return values of sceGxmBeginScene, sceGxmEndScene, sceGxmDisplayQueueAddEntry, and all
 * sceGxmReserve*DefaultUniformBuffer calls. When sceGxmBeginScene fails, vita2d still sets
 * drawing=1 and vita2d_clear_screen/draw_rectangle/draw_texture write uniforms through
 * uninitialized stack pointers (M49 0x30004 Data Abort or M57 permanent 0x805B0006 freeze).
 * We wrap BeginScene/EndScene/DisplayQueueAddEntry via -Wl,--wrap to check every return
 * code, drain+retry on transient failures, skip clear/draws if scene did not open, and
 * route all quad/rect/rotated draws through checked GXM helpers. */
extern SceGxmVertexProgram *_vita2d_colorVertexProgram;
extern SceGxmFragmentProgram *_vita2d_colorFragmentProgram;
extern const SceGxmProgramParameter *_vita2d_colorWvpParam;
extern SceGxmVertexProgram *_vita2d_textureVertexProgram;
extern SceGxmFragmentProgram *_vita2d_textureTintFragmentProgram;
extern const SceGxmProgramParameter *_vita2d_textureWvpParam;
extern const SceGxmProgramParameter *_vita2d_textureTintColorParam;
extern float _vita2d_ortho_matrix[16];

extern int __real_sceGxmBeginScene(SceGxmContext *context, unsigned int flags,
                                   const SceGxmRenderTarget *renderTarget,
                                   const SceGxmValidRegion *validRegion,
                                   SceGxmSyncObject *vertexSyncObject,
                                   SceGxmSyncObject *fragmentSyncObject,
                                   const SceGxmColorSurface *colorSurface,
                                   const SceGxmDepthStencilSurface *depthStencil);
extern int __real_sceGxmEndScene(SceGxmContext *context,
                                 const SceGxmNotification *vertexNotification,
                                 const SceGxmNotification *fragmentNotification);
extern int __real_sceGxmDisplayQueueAddEntry(SceGxmSyncObject *oldBuffer,
                                             SceGxmSyncObject *newBuffer,
                                             const void *callbackData);

static int g_last_begin_err = 0;
static int g_last_end_err = 0;
static int g_last_swap_err = 0;
static int g_gxm_begin_recoveries = 0;
static int g_gxm_swap_recoveries = 0;
static int g_gxm_failures = 0;
static char g_gxm_log[4096];
static size_t g_gxm_log_len = 0;

/* M86: a wedged GXM driver returns SCE_GXM_ERROR_DRIVER from every beginScene forever, so the
 * picture freezes while the simulation (audio, input, JS) keeps running. Count the streak and
 * rebuild the GXM context once it persists. */
static int g_gxm_fail_streak = 0;
static int g_gxm_restarts = 0;
static int g_gxm_restart_failures = 0;
static int g_gxm_bg_paused = 0;
static int g_gxm_had_rejected_scene = 0;
static int g_gxm_resume_refresh = 0;
#ifdef RF3_VITA2D_GXM_WRAP_TEST
static int g_test_ui_overlaid = 0;
void rf3r_test_set_ui_overlaid(int overlaid) { g_test_ui_overlaid = overlaid != 0; }
#endif
#define RF3_GXM_RESTART_STREAK 30

static int vita_poll_system_ui(void)
{
#ifdef __vita__
	SceAppMgrAppState st;
	memset(&st, 0, sizeof st);
	if (_sceAppMgrGetAppState(&st, sizeof st, 0) >= 0) {
		for (uint32_t i = 0; i < st.systemEventNum && i < 8u; i++) {
			SceAppMgrSystemEvent ev;
			memset(&ev, 0, sizeof ev);
			if (sceAppMgrReceiveSystemEvent(&ev) < 0) break;
			if (ev.systemEvent == SCE_APPMGR_SYSTEMEVENT_ON_RESUME)
				g_gxm_had_rejected_scene = 1;
		}
		return st.isSystemUiOverlaid != 0;
	}
	return 0;
#elif defined(RF3_VITA2D_GXM_WRAP_TEST)
	return g_test_ui_overlaid;
#else
	return 0;
#endif
}

static void gxm_log_append(const char *text)
{
	size_t n = strlen(text);
	if (g_gxm_log_len + n < sizeof g_gxm_log) {
		memcpy(g_gxm_log + g_gxm_log_len, text, n);
		g_gxm_log_len += n;
#ifdef __vita__
		rf3_write_file("ux0:data/Rich4/gxm_errors.txt", g_gxm_log, g_gxm_log_len);
#endif
	}
}

static void gxm_record_error(const char *where, int err, const char *note)
{
	g_gxm_failures++;
	if (g_gxm_failures <= 8 || g_gxm_failures % 300 == 0) {
		unsigned int free_main_kib = 0, free_cdram_kib = 0;
#ifdef __vita__
		SceKernelFreeMemorySizeInfo info;
		memset(&info, 0, sizeof info);
		info.size = sizeof info;
		if (sceKernelGetFreeMemorySize(&info) >= 0) {
			free_main_kib = (unsigned int)(info.size_user / 1024);
			free_cdram_kib = (unsigned int)(info.size_cdram / 1024);
		}
#endif
		const rf3p_resource_stats_t *rs = rf3p_resources();
		char line[256];
		int n = snprintf(line, sizeof line,
		                 "t=%.0fms #%d %s err=0x%08X end=0x%08X swap=0x%08X free=%u/%uKiB live=%u pool=%u %s\n",
		                 rf3_now_ms(), g_gxm_failures, where, (unsigned int)err,
		                 (unsigned int)g_last_end_err, (unsigned int)g_last_swap_err,
		                 free_main_kib, free_cdram_kib, rs ? rs->live : 0u,
		                 vita2d_pool_free_space(), note ? note : "");
		if (n > 0 && g_gxm_log_len + (size_t)n < sizeof g_gxm_log) {
			memcpy(g_gxm_log + g_gxm_log_len, line, (size_t)n);
			g_gxm_log_len += (size_t)n;
#ifdef __vita__
			rf3_write_file("ux0:data/Rich4/gxm_errors.txt", g_gxm_log, g_gxm_log_len);
#endif
		}
		rf3_log("renderer: GXM %s err=0x%08X end=0x%08X swap=0x%08X free=%u/%uKiB %s",
		        where, (unsigned int)err, (unsigned int)g_last_end_err,
		        (unsigned int)g_last_swap_err, free_main_kib, free_cdram_kib,
		        note ? note : "");
	}
}

int __wrap_sceGxmBeginScene(SceGxmContext *context, unsigned int flags,
                            const SceGxmRenderTarget *renderTarget,
                            const SceGxmValidRegion *validRegion,
                            SceGxmSyncObject *vertexSyncObject,
                            SceGxmSyncObject *fragmentSyncObject,
                            const SceGxmColorSurface *colorSurface,
                            const SceGxmDepthStencilSurface *depthStencil)
{
	int err = __real_sceGxmBeginScene(context, flags, renderTarget, validRegion,
	                                  vertexSyncObject, fragmentSyncObject,
	                                  colorSurface, depthStencil);
	if (err >= 0) {
		g_gxm_scene_open = 1;
		g_last_begin_err = 0;
		return err;
	}
	g_last_begin_err = err;
	int orig_err = err;
	if ((unsigned int)err == (unsigned int)SCE_GXM_ERROR_WITHIN_SCENE) {
		g_last_end_err = __real_sceGxmEndScene(context, NULL, NULL);
		if (context) sceGxmFinish(context);
		err = __real_sceGxmBeginScene(context, flags, renderTarget, validRegion,
		                              vertexSyncObject, fragmentSyncObject,
		                              colorSurface, depthStencil);
		gxm_record_error("beginScene", orig_err,
		                 err >= 0 ? "recovered(end+finish)" : "failed(end+finish)");
	} else {
		if (context) sceGxmFinish(context);
		sceGxmDisplayQueueFinish();
		err = __real_sceGxmBeginScene(context, flags, renderTarget, validRegion,
		                              vertexSyncObject, fragmentSyncObject,
		                              colorSurface, depthStencil);
		gxm_record_error("beginScene", orig_err,
		                 err >= 0 ? "recovered(finish+dispq)" : "failed(finish+dispq)");
	}
	if (err >= 0) {
		g_gxm_scene_open = 1;
		g_last_begin_err = 0;
		g_gxm_begin_recoveries++;
	} else {
		g_gxm_scene_open = 0;
		g_last_begin_err = err;
	}
	return err;
}

int __wrap_sceGxmEndScene(SceGxmContext *context,
                          const SceGxmNotification *vertexNotification,
                          const SceGxmNotification *fragmentNotification)
{
	if (!g_gxm_scene_open) {
		/* Scene never opened (or already closed); do not trigger spurious 0x805B0006. */
		return 0;
	}
	SceGxmNotification fnotif;
	const SceGxmNotification *use_fn = fragmentNotification;
	if (!use_fn && g_gxm_notif) {
		fnotif.address = g_gxm_notif;
		fnotif.value = (unsigned int)rf3p_resources()->serial;
		use_fn = &fnotif;
	}
	int err = __real_sceGxmEndScene(context, vertexNotification, use_fn);
	g_gxm_scene_open = 0;
	g_last_end_err = err;
	if (err < 0)
		gxm_record_error("endScene", err, "");
	return err;
}

int __wrap_sceGxmDisplayQueueAddEntry(SceGxmSyncObject *oldBuffer,
                                      SceGxmSyncObject *newBuffer,
                                      const void *callbackData)
{
	int err = __real_sceGxmDisplayQueueAddEntry(oldBuffer, newBuffer, callbackData);
	g_last_swap_err = err;
	if (err < 0) {
		sceGxmDisplayQueueFinish();
		int err2 = __real_sceGxmDisplayQueueAddEntry(oldBuffer, newBuffer, callbackData);
		g_last_swap_err = err2;
		gxm_record_error("swap", err, err2 >= 0 ? "recovered(dispq)" : "failed(dispq)");
		if (err2 >= 0)
			g_gxm_swap_recoveries++;
		return err2;
	}
	return err;
}

static int draw_array_textured_indexed_checked(const vita2d_texture *t, const vita2d_texture_vertex *v,
                                               const uint16_t *indices, unsigned int index_count, unsigned int color)
{
	SceGxmContext *ctx = vita2d_get_context();
	void *ub = NULL;
	int err;
	if (!ctx || !t || !v || !indices) return -1;
	if (!g_gxm_scene_open) return (int)SCE_GXM_ERROR_NOT_WITHIN_SCENE;
	if (g_gxm_prog != 1) {
		sceGxmSetVertexProgram(ctx, _vita2d_textureVertexProgram);
		sceGxmSetFragmentProgram(ctx, _vita2d_textureTintFragmentProgram);
		err = sceGxmReserveVertexDefaultUniformBuffer(ctx, &ub);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		if (!ub) { gxm_reset_state_cache(); return -2; }
		err = sceGxmSetUniformDataF(ub, _vita2d_textureWvpParam, 0, 16, _vita2d_ortho_matrix);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_prog = 1;
		g_gxm_tint_valid = 0;
		g_gxm_last_tex = NULL;
	}
	if (!g_gxm_tint_valid || g_gxm_last_tint != color) {
		const float inv255 = 1.0f / 255.0f;
		float a = (float)((color >> 24) & 0xff) * inv255;
		float m = R.blend_add ? a : 1.0f;
		float tint[4] = {
			((float)(color & 0xff) * inv255) * m,
			((float)((color >> 8) & 0xff) * inv255) * m,
			((float)((color >> 16) & 0xff) * inv255) * m,
			a
		};
		ub = NULL;
		err = sceGxmReserveFragmentDefaultUniformBuffer(ctx, &ub);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		if (!ub) { gxm_reset_state_cache(); return -3; }
		err = sceGxmSetUniformDataF(ub, _vita2d_textureTintColorParam, 0, 4, tint);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_last_tint = color;
		g_gxm_tint_valid = 1;
	}
	if (!g_gxm_back_poly_set) {
		sceGxmSetBackPolygonMode(ctx, SCE_GXM_POLYGON_MODE_TRIANGLE_FILL);
		g_gxm_back_poly_set = 1;
	}
	if (g_gxm_last_tex != t) {
		err = sceGxmSetFragmentTexture(ctx, 0, &t->gxm_tex);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_last_tex = t;
	}
	err = sceGxmSetVertexStream(ctx, 0, v);
	if (err < 0) { gxm_reset_state_cache(); return err; }
	err = sceGxmDraw(ctx, SCE_GXM_PRIMITIVE_TRIANGLES, SCE_GXM_INDEX_FORMAT_U16, indices, index_count);
	if (err < 0) gxm_reset_state_cache();
	return err;
}

static int draw_array_textured_checked(const vita2d_texture *t, const vita2d_texture_vertex *v,
                                       unsigned int count, unsigned int color)
{
	return draw_array_textured_indexed_checked(t, v, vita2d_get_linear_indices(), count, color);
}

static int draw_color_array_indexed_checked(const vita2d_color_vertex *v, SceGxmPrimitiveType prim,
                                            const uint16_t *indices, unsigned int index_count)
{
	SceGxmContext *ctx = vita2d_get_context();
	void *ub = NULL;
	int err;
	if (!ctx || !v || !indices || !index_count) return -1;
	if (!g_gxm_scene_open) return (int)SCE_GXM_ERROR_NOT_WITHIN_SCENE;
	if (g_gxm_prog != 2) {
		sceGxmSetVertexProgram(ctx, _vita2d_colorVertexProgram);
		sceGxmSetFragmentProgram(ctx, _vita2d_colorFragmentProgram);
		err = sceGxmReserveVertexDefaultUniformBuffer(ctx, &ub);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		if (!ub) { gxm_reset_state_cache(); return -2; }
		err = sceGxmSetUniformDataF(ub, _vita2d_colorWvpParam, 0, 16, _vita2d_ortho_matrix);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_prog = 2;
		g_gxm_tint_valid = 0;
		g_gxm_last_tex = NULL;
	}
	if (!g_gxm_back_poly_set) {
		sceGxmSetBackPolygonMode(ctx, SCE_GXM_POLYGON_MODE_TRIANGLE_FILL);
		g_gxm_back_poly_set = 1;
	}
	err = sceGxmSetVertexStream(ctx, 0, v);
	if (err < 0) { gxm_reset_state_cache(); return err; }
	err = sceGxmDraw(ctx, prim, SCE_GXM_INDEX_FORMAT_U16, indices, index_count);
	if (err < 0) gxm_reset_state_cache();
	return err;
}

static int draw_color_array_checked(const vita2d_color_vertex *v, SceGxmPrimitiveType prim, unsigned int count)
{
	return draw_color_array_indexed_checked(v, prim, vita2d_get_linear_indices(), count);
}

static int draw_rect_checked(float x, float y, float w, float h, unsigned int color)
{
	int from_pool = 0;
	vita2d_color_vertex *v = R.batching
		? (vita2d_color_vertex *)vtx_ring_alloc(4u * sizeof(vita2d_color_vertex), 16u)
		: NULL;
	if (!v) {
		v = vita2d_pool_memalign(4u * sizeof(vita2d_color_vertex), 16u);
		if (!v) return -4;
		from_pool = 1;
	}
	v[0].x = x;     v[0].y = y;     v[0].z = 0.5f; v[0].color = color;
	v[1].x = x + w; v[1].y = y;     v[1].z = 0.5f; v[1].color = color;
	v[2].x = x;     v[2].y = y + h; v[2].z = 0.5f; v[2].color = color;
	v[3].x = x + w; v[3].y = y + h; v[3].z = 0.5f; v[3].color = color;
	int err = draw_color_array_checked(v, SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, 4u);
	if (from_pool) R.pool_pending = 1;
	return err;
}

static int draw_quad_part_checked(const tex_t *t, float x, float y, float tx, float ty,
                                  float tw, float th, float xs, float ys, unsigned int color)
{
	int from_pool = 0;
	vita2d_texture_vertex *v = R.batching
		? (vita2d_texture_vertex *)vtx_ring_alloc(6u * sizeof(vita2d_texture_vertex), 16u)
		: NULL;
	if (!v) {
		v = vita2d_pool_memalign(6u * sizeof(vita2d_texture_vertex), 16u);
		if (!v) return -4;
		from_pool = 1;
	}
	float u0 = tx / (float)t->w, v0 = ty / (float)t->h;
	float u1 = (tx + tw) / (float)t->w, v1 = (ty + th) / (float)t->h;
	float rw = tw * xs, rh = th * ys;
	float x1 = x + rw, y1 = y + rh;
	v[0].x = x;  v[0].y = y;  v[0].z = 0.5f; v[0].u = u0; v[0].v = v0;
	v[1].x = x1; v[1].y = y;  v[1].z = 0.5f; v[1].u = u1; v[1].v = v0;
	v[2].x = x;  v[2].y = y1; v[2].z = 0.5f; v[2].u = u0; v[2].v = v1;
	v[3].x = x1; v[3].y = y;  v[3].z = 0.5f; v[3].u = u1; v[3].v = v0;
	v[4].x = x1; v[4].y = y1; v[4].z = 0.5f; v[4].u = u1; v[4].v = v1;
	v[5].x = x;  v[5].y = y1; v[5].z = 0.5f; v[5].u = u0; v[5].v = v1;
	int err = draw_array_textured_checked(t->t, v, 6u, color);
	if (from_pool) R.pool_pending = 1;
	return err;
}

static int draw_quad_rot_checked(const tex_t *t, float cx, float cy, float tx, float ty,
                                 float tw, float th, float xs, float ys,
                                 float cs, float sn, unsigned int color)
{
	int from_pool = 0;
	vita2d_texture_vertex *v = R.batching
		? (vita2d_texture_vertex *)vtx_ring_alloc(6u * sizeof(vita2d_texture_vertex), 16u)
		: NULL;
	if (!v) {
		v = vita2d_pool_memalign(6u * sizeof(vita2d_texture_vertex), 16u);
		if (!v) return -4;
		from_pool = 1;
	}
	float u0 = tx / (float)t->w, v0 = ty / (float)t->h;
	float u1 = (tx + tw) / (float)t->w, v1 = (ty + th) / (float)t->h;
	float hw = (tw * xs) * 0.5f, hh = (th * ys) * 0.5f;
	float x_tl = cx - hw * cs + hh * sn, y_tl = cy - hw * sn - hh * cs;
	float x_tr = cx + hw * cs + hh * sn, y_tr = cy + hw * sn - hh * cs;
	float x_bl = cx - hw * cs - hh * sn, y_bl = cy - hw * sn + hh * cs;
	float x_br = cx + hw * cs - hh * sn, y_br = cy + hw * sn + hh * cs;
	v[0].x = x_tl; v[0].y = y_tl; v[0].z = 0.5f; v[0].u = u0; v[0].v = v0;
	v[1].x = x_tr; v[1].y = y_tr; v[1].z = 0.5f; v[1].u = u1; v[1].v = v0;
	v[2].x = x_bl; v[2].y = y_bl; v[2].z = 0.5f; v[2].u = u0; v[2].v = v1;
	v[3].x = x_tr; v[3].y = y_tr; v[3].z = 0.5f; v[3].u = u1; v[3].v = v0;
	v[4].x = x_br; v[4].y = y_br; v[4].z = 0.5f; v[4].u = u1; v[4].v = v1;
	v[5].x = x_bl; v[5].y = y_bl; v[5].z = 0.5f; v[5].u = u0; v[5].v = v1;
	int err = draw_array_textured_checked(t->t, v, 6u, color);
	if (from_pool) R.pool_pending = 1;
	return err;
}

static int draw_quad_4v_checked(const tex_t *t, float x0, float y0, float x1, float y1,
                                float x2, float y2, float x3, float y3,
                                float u0, float v0, float u1, float v1, unsigned int color)
{
	int from_pool = 0;
	vita2d_texture_vertex *v = R.batching
		? (vita2d_texture_vertex *)vtx_ring_alloc(6u * sizeof(vita2d_texture_vertex), 16u)
		: NULL;
	if (!v) {
		v = vita2d_pool_memalign(6u * sizeof(vita2d_texture_vertex), 16u);
		if (!v) return -4;
		from_pool = 1;
	}
	v[0].x = x0; v[0].y = y0; v[0].z = 0.5f; v[0].u = u0; v[0].v = v0;
	v[1].x = x1; v[1].y = y1; v[1].z = 0.5f; v[1].u = u1; v[1].v = v0;
	v[2].x = x2; v[2].y = y2; v[2].z = 0.5f; v[2].u = u0; v[2].v = v1;
	v[3].x = x1; v[3].y = y1; v[3].z = 0.5f; v[3].u = u1; v[3].v = v0;
	v[4].x = x3; v[4].y = y3; v[4].z = 0.5f; v[4].u = u1; v[4].v = v1;
	v[5].x = x2; v[5].y = y2; v[5].z = 0.5f; v[5].u = u0; v[5].v = v1;
	int err = draw_array_textured_checked(t->t, v, 6u, color);
	if (from_pool) R.pool_pending = 1;
	return err;
}

static int draw_line_checked(float x0, float y0, float x1, float y1, float width, unsigned int color)
{
	SceGxmContext *ctx = vita2d_get_context();
	void *ub = NULL;
	int err;
	int from_pool = 0;
	if (!ctx) return -1;
	if (!g_gxm_scene_open) return (int)SCE_GXM_ERROR_NOT_WITHIN_SCENE;
	float dx = x1 - x0, dy = y1 - y0;
	float len = sqrtf(dx * dx + dy * dy);
	if (len < 0.001f) return 0;
	float hw = (width > 0.5f ? width : 1.0f) * 0.5f;
	float nx = (-dy / len) * hw, ny = (dx / len) * hw;
	vita2d_color_vertex *v = R.batching
		? (vita2d_color_vertex *)vtx_ring_alloc(4u * sizeof(vita2d_color_vertex), 16u)
		: NULL;
	if (!v) {
		v = vita2d_pool_memalign(4u * sizeof(vita2d_color_vertex), 16u);
		if (!v) return -4;
		from_pool = 1;
	}
	v[0].x = x0 + nx; v[0].y = y0 + ny; v[0].z = 0.5f; v[0].color = color;
	v[1].x = x1 + nx; v[1].y = y1 + ny; v[1].z = 0.5f; v[1].color = color;
	v[2].x = x0 - nx; v[2].y = y0 - ny; v[2].z = 0.5f; v[2].color = color;
	v[3].x = x1 - nx; v[3].y = y1 - ny; v[3].z = 0.5f; v[3].color = color;
	if (g_gxm_prog != 2) {
		sceGxmSetVertexProgram(ctx, _vita2d_colorVertexProgram);
		sceGxmSetFragmentProgram(ctx, _vita2d_colorFragmentProgram);
		err = sceGxmReserveVertexDefaultUniformBuffer(ctx, &ub);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		if (!ub) { gxm_reset_state_cache(); return -2; }
		err = sceGxmSetUniformDataF(ub, _vita2d_colorWvpParam, 0, 16, _vita2d_ortho_matrix);
		if (err < 0) { gxm_reset_state_cache(); return err; }
		g_gxm_prog = 2;
		g_gxm_tint_valid = 0;
		g_gxm_last_tex = NULL;
	}
	if (!g_gxm_back_poly_set) {
		sceGxmSetBackPolygonMode(ctx, SCE_GXM_POLYGON_MODE_TRIANGLE_FILL);
		g_gxm_back_poly_set = 1;
	}
	err = sceGxmSetVertexStream(ctx, 0, v);
	if (err < 0) { gxm_reset_state_cache(); return err; }
	err = sceGxmDraw(ctx, SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, SCE_GXM_INDEX_FORMAT_U16,
	                 vita2d_get_linear_indices(), 4u);
	if (from_pool) R.pool_pending = 1;
	if (err < 0) gxm_reset_state_cache();
	return err;
}

static void gxm_failure(const char *where, int err)
{
	gxm_record_error(where, err, "abort");
	/* Never present a partial frame; the next begin waits for the GPU before reusing the pool. */
	rf3r_abort_frame();
}
#endif

static void flush_tex_batch(void)
{
	int count = R.batch_count;
	if (!count) return;
	R.batch_count = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	vita2d_texture_vertex *direct_vtx = R.batch_ring_vtx;
	R.batch_ring_vtx = NULL;
#endif
	int id = R.batch_id;
	int slot = R.batch_slot;
	if (slot <= 0 || slot >= MAX_TEX || !R.tex[slot].used || !R.tex[slot].t) {
		slot = tex_slot(id);
		if (!slot || !R.tex[slot].t) return;
	}
	const tex_t *t = &R.tex[slot]; /* Pending use prevents update/free of this generation. */
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	/* Fast direct-to-ring path: vertices were written directly into GPU ring memory (0 staging copy!). */
	if (direct_vtx) {
		rf3p_texture_used(id);
		R.tex[slot].ring_used[R.tex[slot].ring_idx] = rf3p_resources()->serial;
		int gerr = draw_array_textured_indexed_checked(t->t, direct_vtx, g_vtx_ring.quad_idx,
		                                               (unsigned int)count * 6u, R.batch_color);
		if (gerr < 0) {
			gxm_failure("batch draw", gerr);
			return;
		}
		R.batch_calls++;
		R.batch_quads += count;
		return;
	}
	/* Fallback 4-vertex indexed quad path if staging buffer was used */
	if (g_vtx_ring.mapped && g_vtx_ring.quad_idx) {
		unsigned int bytes4 = (unsigned int)count * 4u * sizeof(vita2d_texture_vertex);
		vita2d_texture_vertex *vertices = (vita2d_texture_vertex *)vtx_ring_alloc(bytes4, 16u);
		if (vertices) {
			for (int i = 0; i < count; i++) {
				const quad_v4_t *q = &R.pending[i];
				vita2d_texture_vertex *v = vertices + i * 4;
				v[0].x = q->x0; v[0].y = q->y0; v[0].z = 0.5f; v[0].u = q->u0; v[0].v = q->v0;
				v[1].x = q->x1; v[1].y = q->y1; v[1].z = 0.5f; v[1].u = q->u1; v[1].v = q->v0;
				v[2].x = q->x2; v[2].y = q->y2; v[2].z = 0.5f; v[2].u = q->u0; v[2].v = q->v1;
				v[3].x = q->x3; v[3].y = q->y3; v[3].z = 0.5f; v[3].u = q->u1; v[3].v = q->v1;
			}
			rf3p_texture_used(id);
			R.tex[slot].ring_used[R.tex[slot].ring_idx] = rf3p_resources()->serial;
			int gerr = draw_array_textured_indexed_checked(t->t, vertices, g_vtx_ring.quad_idx,
			                                               (unsigned int)count * 6u, R.batch_color);
			if (gerr < 0) {
				gxm_failure("batch draw", gerr);
				return;
			}
			R.batch_calls++;
			R.batch_quads += count;
			return;
		}
	}
#endif
	unsigned int bytes = (unsigned int)count * 6u * sizeof(vita2d_texture_vertex);
	vita2d_texture_vertex *vertices = NULL;
	int from_pool = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	vertices = (vita2d_texture_vertex *)vtx_ring_alloc(bytes, 16u);
#endif
	/* Reserve the array helper's 16-byte color uniform, alignment, and strict
	 * '< pool size' allocator boundary as well as our vertices. */
	if (!vertices && vita2d_pool_free_space() >= bytes + 64u) {
		vertices = vita2d_pool_memalign(bytes, 16u);
		if (vertices) from_pool = 1;
	}
	if (!vertices) {
		R.batch_alloc_failures++;
		rf3_log("renderer: batch pool allocation failed (%u bytes); replaying %d reference quads", bytes, count);
		for (int i = 0; i < count; i++) {
			if (!helper_pool_space()) return;
			const quad_v4_t *q = &R.pending[i];
			rf3p_texture_used(id);
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
			int gerr = draw_quad_4v_checked(t, q->x0, q->y0, q->x1, q->y1,
			                                q->x2, q->y2, q->x3, q->y3,
			                                q->u0, q->v0, q->u1, q->v1, R.batch_color);
			R.pool_pending = 1;
			if (gerr < 0) {
				gxm_failure("fallback quad", gerr);
				return;
			}
#else
			vita2d_texture_vertex *fv = vita2d_pool_memalign(6u * sizeof(vita2d_texture_vertex), 16u);
			if (!fv) return;
			fv[0] = (vita2d_texture_vertex){ q->x0, q->y0, 0.5f, q->u0, q->v0 };
			fv[1] = (vita2d_texture_vertex){ q->x1, q->y1, 0.5f, q->u1, q->v0 };
			fv[2] = (vita2d_texture_vertex){ q->x2, q->y2, 0.5f, q->u0, q->v1 };
			fv[3] = (vita2d_texture_vertex){ q->x1, q->y1, 0.5f, q->u1, q->v0 };
			fv[4] = (vita2d_texture_vertex){ q->x3, q->y3, 0.5f, q->u1, q->v1 };
			fv[5] = (vita2d_texture_vertex){ q->x2, q->y2, 0.5f, q->u0, q->v1 };
			vita2d_draw_array_textured(t->t, SCE_GXM_PRIMITIVE_TRIANGLES, fv, 6u, R.batch_color);
			R.pool_pending = 1;
#endif
			R.batch_fallbacks++;
		}
		return;
	}
	for (int i = 0; i < count; i++) {
		const quad_v4_t *q = &R.pending[i];
		vita2d_texture_vertex tl = { q->x0, q->y0, 0.5f, q->u0, q->v0 };
		vita2d_texture_vertex tr = { q->x1, q->y1, 0.5f, q->u1, q->v0 };
		vita2d_texture_vertex bl = { q->x2, q->y2, 0.5f, q->u0, q->v1 };
		vita2d_texture_vertex br = { q->x3, q->y3, 0.5f, q->u1, q->v1 };
		vita2d_texture_vertex *v = vertices + i * 6;
		v[0] = tl; v[1] = tr; v[2] = bl;
		v[3] = tr; v[4] = br; v[5] = bl;
	}
	rf3p_texture_used(id);
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	R.tex[slot].ring_used[R.tex[slot].ring_idx] = rf3p_resources()->serial;
	int gerr = draw_array_textured_checked(t->t, vertices, (unsigned int)count * 6u, R.batch_color);
	if (from_pool) R.pool_pending = 1;
	if (gerr < 0) {
		gxm_failure("batch draw", gerr);
		return;
	}
#else
	(void)from_pool;
	vita2d_draw_array_textured(t->t, SCE_GXM_PRIMITIVE_TRIANGLES, vertices,
	                          (size_t)count * 6u, R.batch_color);
	R.pool_pending = 1;
#endif
	R.batch_calls++;
	R.batch_quads += count;
}

static void flush_color_batch(void)
{
	int count = R.col_count;
	if (!count) return;
	R.col_count = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	vita2d_color_vertex *direct_vtx = R.col_ring_vtx;
	R.col_ring_vtx = NULL;
#endif
	if (!R.in_frame) return;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (direct_vtx) {
		int gerr = (count == 1)
			? draw_color_array_checked(direct_vtx, SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, 4u)
			: draw_color_array_indexed_checked(direct_vtx, SCE_GXM_PRIMITIVE_TRIANGLES,
			                                   g_vtx_ring.quad_idx, (unsigned int)count * 6u);
		if (gerr < 0) { gxm_failure("color batch", gerr); return; }
		R.col_batch_calls++;
		R.batch_quads += count;
		return;
	}
	if (count == 1) {
		const col_quad_t *q = &R.col_pending[0];
		int from_pool = 0;
		vita2d_color_vertex *v = (vita2d_color_vertex *)vtx_ring_alloc(4u * sizeof(vita2d_color_vertex), 16u);
		if (!v) {
			if (!helper_pool_space()) return;
			v = vita2d_pool_memalign(4u * sizeof(vita2d_color_vertex), 16u);
			if (!v) { gxm_failure("color quad", -4); return; }
			from_pool = 1;
		}
		v[0] = (vita2d_color_vertex){ q->x0, q->y0, 0.5f, q->c0 };
		v[1] = (vita2d_color_vertex){ q->x1, q->y1, 0.5f, q->c1 };
		v[2] = (vita2d_color_vertex){ q->x2, q->y2, 0.5f, q->c2 };
		v[3] = (vita2d_color_vertex){ q->x3, q->y3, 0.5f, q->c3 };
		int gerr = draw_color_array_checked(v, SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, 4u);
		if (from_pool) R.pool_pending = 1;
		if (gerr < 0) { gxm_failure("color quad", gerr); return; }
		R.col_batch_calls++;
		R.batch_quads += count;
		return;
	}
	if (g_vtx_ring.mapped && g_vtx_ring.quad_idx) {
		unsigned int bytes4 = (unsigned int)count * 4u * sizeof(vita2d_color_vertex);
		vita2d_color_vertex *vertices = (vita2d_color_vertex *)vtx_ring_alloc(bytes4, 16u);
		if (vertices) {
			for (int i = 0; i < count; i++) {
				const col_quad_t *q = &R.col_pending[i];
				vita2d_color_vertex *v = vertices + i * 4;
				v[0].x = q->x0; v[0].y = q->y0; v[0].z = 0.5f; v[0].color = q->c0;
				v[1].x = q->x1; v[1].y = q->y1; v[1].z = 0.5f; v[1].color = q->c1;
				v[2].x = q->x2; v[2].y = q->y2; v[2].z = 0.5f; v[2].color = q->c2;
				v[3].x = q->x3; v[3].y = q->y3; v[3].z = 0.5f; v[3].color = q->c3;
			}
			int gerr = draw_color_array_indexed_checked(vertices, SCE_GXM_PRIMITIVE_TRIANGLES,
			                                            g_vtx_ring.quad_idx, (unsigned int)count * 6u);
			if (gerr < 0) { gxm_failure("color batch", gerr); return; }
			R.col_batch_calls++;
			R.batch_quads += count;
			return;
		}
	}
	unsigned int bytes = (unsigned int)count * 6u * sizeof(vita2d_color_vertex);
	int from_pool = 0;
	vita2d_color_vertex *vertices = (vita2d_color_vertex *)vtx_ring_alloc(bytes, 16u);
	if (!vertices && vita2d_pool_free_space() >= bytes + 64u) {
		vertices = vita2d_pool_memalign(bytes, 16u);
		if (vertices) from_pool = 1;
	}
	if (!vertices) {
		for (int i = 0; i < count; i++) {
			if (!helper_pool_space()) return;
			const col_quad_t *q = &R.col_pending[i];
			vita2d_color_vertex *v = vita2d_pool_memalign(4u * sizeof(vita2d_color_vertex), 16u);
			if (!v) { gxm_failure("color fallback", -4); return; }
			v[0] = (vita2d_color_vertex){ q->x0, q->y0, 0.5f, q->c0 };
			v[1] = (vita2d_color_vertex){ q->x1, q->y1, 0.5f, q->c1 };
			v[2] = (vita2d_color_vertex){ q->x2, q->y2, 0.5f, q->c2 };
			v[3] = (vita2d_color_vertex){ q->x3, q->y3, 0.5f, q->c3 };
			int gerr = draw_color_array_checked(v, SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, 4u);
			R.pool_pending = 1;
			if (gerr < 0) { gxm_failure("color fallback", gerr); return; }
		}
		return;
	}
	for (int i = 0; i < count; i++) {
		const col_quad_t *q = &R.col_pending[i];
		vita2d_color_vertex tl = { q->x0, q->y0, 0.5f, q->c0 };
		vita2d_color_vertex tr = { q->x1, q->y1, 0.5f, q->c1 };
		vita2d_color_vertex bl = { q->x2, q->y2, 0.5f, q->c2 };
		vita2d_color_vertex br = { q->x3, q->y3, 0.5f, q->c3 };
		vita2d_color_vertex *v = vertices + i * 6;
		v[0] = tl; v[1] = tr; v[2] = bl;
		v[3] = tr; v[4] = br; v[5] = bl;
	}
	int gerr = draw_color_array_checked(vertices, SCE_GXM_PRIMITIVE_TRIANGLES, (unsigned int)count * 6u);
	if (from_pool) R.pool_pending = 1;
	if (gerr < 0) { gxm_failure("color batch", gerr); return; }
	R.col_batch_calls++;
	R.batch_quads += count;
#else
	for (int i = 0; i < count; i++) {
		const col_quad_t *q = &R.col_pending[i];
		vita2d_draw_rectangle(q->x0, q->y0, q->x1 - q->x0, q->y2 - q->y0, q->c0);
		if (R.batch_frame) R.pool_pending = 1;
	}
#endif
}

static void flush_batch(void)
{
	if (R.batch_count) flush_tex_batch();
	if (R.col_count) flush_color_batch();
}

static void push_color_quad(float x0, float y0, float x1, float y1,
                            float x2, float y2, float x3, float y3,
                            uint32_t c0, uint32_t c1, uint32_t c2, uint32_t c3)
{
	if (R.batch_count) flush_tex_batch();
	if (!R.in_frame) return;
	if (R.col_count == BATCH_QUADS) flush_color_batch();
	if (!R.in_frame) return;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (g_vtx_ring.mapped && g_vtx_ring.quad_idx) {
		if (R.col_count == 0) {
			vita2d_color_vertex *v = (vita2d_color_vertex *)vtx_ring_alloc(4u * sizeof(vita2d_color_vertex), 16u);
			if (v) {
				R.col_ring_vtx = v;
				R.col_count = 1;
				v[0].x = x0; v[0].y = y0; v[0].z = 0.5f; v[0].color = c0;
				v[1].x = x1; v[1].y = y1; v[1].z = 0.5f; v[1].color = c1;
				v[2].x = x2; v[2].y = y2; v[2].z = 0.5f; v[2].color = c2;
				v[3].x = x3; v[3].y = y3; v[3].z = 0.5f; v[3].color = c3;
				return;
			}
			R.col_ring_vtx = NULL;
		} else if (R.col_ring_vtx) {
			vita2d_color_vertex *v = (vita2d_color_vertex *)vtx_ring_alloc(4u * sizeof(vita2d_color_vertex), 1u);
			if (v == R.col_ring_vtx + R.col_count * 4) {
				R.col_count++;
				v[0].x = x0; v[0].y = y0; v[0].z = 0.5f; v[0].color = c0;
				v[1].x = x1; v[1].y = y1; v[1].z = 0.5f; v[1].color = c1;
				v[2].x = x2; v[2].y = y2; v[2].z = 0.5f; v[2].color = c2;
				v[3].x = x3; v[3].y = y3; v[3].z = 0.5f; v[3].color = c3;
				return;
			}
			flush_color_batch();
			if (!R.in_frame) return;
		}
	}
#endif
	col_quad_t *q = &R.col_pending[R.col_count++];
	q->x0 = x0; q->y0 = y0; q->x1 = x1; q->y1 = y1;
	q->x2 = x2; q->y2 = y2; q->x3 = x3; q->y3 = y3;
	q->c0 = c0; q->c1 = c1; q->c2 = c2; q->c3 = c3;
}

static void push_tex_quad(int id, int slot, uint32_t tint,
                          float x0, float y0, float x1, float y1,
                          float x2, float y2, float x3, float y3,
                          float u0, float v0, float u1, float v1)
{
	if (R.col_count) flush_color_batch();
	if (R.batch_count && (R.batch_id != id || R.batch_color != tint || R.batch_count == BATCH_QUADS))
		flush_tex_batch();
	if (!R.in_frame) return;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (g_vtx_ring.mapped && g_vtx_ring.quad_idx) {
		if (R.batch_count == 0) {
			vita2d_texture_vertex *v = (vita2d_texture_vertex *)vtx_ring_alloc(4u * sizeof(vita2d_texture_vertex), 16u);
			if (v) {
				R.batch_id = id;
				R.batch_slot = slot;
				R.batch_color = tint;
				R.batch_ring_vtx = v;
				R.batch_count = 1;
				v[0].x = x0; v[0].y = y0; v[0].z = 0.5f; v[0].u = u0; v[0].v = v0;
				v[1].x = x1; v[1].y = y1; v[1].z = 0.5f; v[1].u = u1; v[1].v = v0;
				v[2].x = x2; v[2].y = y2; v[2].z = 0.5f; v[2].u = u0; v[2].v = v1;
				v[3].x = x3; v[3].y = y3; v[3].z = 0.5f; v[3].u = u1; v[3].v = v1;
				return;
			}
			R.batch_ring_vtx = NULL;
		} else if (R.batch_ring_vtx) {
			vita2d_texture_vertex *v = (vita2d_texture_vertex *)vtx_ring_alloc(4u * sizeof(vita2d_texture_vertex), 1u);
			if (v == R.batch_ring_vtx + R.batch_count * 4) {
				R.batch_count++;
				v[0].x = x0; v[0].y = y0; v[0].z = 0.5f; v[0].u = u0; v[0].v = v0;
				v[1].x = x1; v[1].y = y1; v[1].z = 0.5f; v[1].u = u1; v[1].v = v0;
				v[2].x = x2; v[2].y = y2; v[2].z = 0.5f; v[2].u = u0; v[2].v = v1;
				v[3].x = x3; v[3].y = y3; v[3].z = 0.5f; v[3].u = u1; v[3].v = v1;
				return;
			}
			flush_tex_batch();
			if (!R.in_frame) return;
		}
	}
#endif
	if (R.batch_count == 0) {
		R.batch_id = id;
		R.batch_slot = slot;
		R.batch_color = tint;
	}
	quad_v4_t *q = &R.pending[R.batch_count++];
	q->x0 = x0; q->y0 = y0; q->x1 = x1; q->y1 = y1;
	q->x2 = x2; q->y2 = y2; q->x3 = x3; q->y3 = y3;
	q->u0 = u0; q->v0 = v0; q->u1 = u1; q->v1 = v1;
}

/* Rebuild the whole GXM context. Every texture owns its own CPU memblock, but vita2d_fini()
 * calls sceGxmTerminate(), which tears down GXM's GPU MMU page tables (or rejects terminate while
 * memory stays mapped). Unmap every live texture before vita2d_fini() and re-map it after
 * vita2d_init_advanced() so all surviving art, UI bitmaps and text textures remain GPU-readable.
 * Called from the frame loop after RF3_GXM_RESTART_STREAK failed begins. */
int rf3r_restart_renderer(void)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (R.in_frame) return 0;
	char line[192];
	SceGxmContext *ctx = vita2d_get_context();
	if (ctx) {
		sceGxmFinish(ctx);
		sceGxmDisplayQueueFinish();
	}
	gxm_drain_deferred_frees(1);
	snprintf(line, sizeof line,
	         "t=%.0fms #%d restart after %d failed beginScene calls\n",
	         rf3_now_ms(), g_gxm_failures, g_gxm_fail_streak);
	gxm_log_append(line);
	rf3_log("renderer: GXM restart #%d after %d consecutive beginScene failures",
	        g_gxm_restarts + 1, g_gxm_fail_streak);
	/* M96: Keep per-ring base/size/mapped state persistently on R.tex[i] rather than in a
	 * stack-local array. If vita2d_init_advanced() fails while PS Vita is still in LiveArea /
	 * background, a stack-local saved[] table would be discarded, and the next retry's
	 * sceGxmUnmapMemory() would return < 0 (already unmapped) — leaving MapTileset and
	 * DarkMapTileset permanently unmapped (black map on foreground return). */
	int unmapped = 0;
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) continue;
		for (int k = 0; k < TEX_RING_MAX; k++) {
			vita2d_texture *rt = R.tex[i].ring[k];
			if (!rt) continue;
			if (!R.tex[i].ring_map_base[k] || !R.tex[i].ring_map_size[k])
				tex_record_mapping(&R.tex[i], k, rt);
			if (R.tex[i].ring_mapped[k] && R.tex[i].ring_map_base[k]) {
				(void)sceGxmUnmapMemory(R.tex[i].ring_map_base[k]);
				R.tex[i].ring_mapped[k] = 0;
				unmapped++;
			}
			R.tex[i].ring_used[k] = 0;
		}
	}
	if (g_vtx_ring.base && g_vtx_ring.mapped) {
		(void)sceGxmUnmapMemory(g_vtx_ring.base);
		g_vtx_ring.mapped = 0;
	}
	gxm_reset_state_cache();
	g_gxm_notif = NULL;
	if (ctx) vita2d_fini();
	/* libvita2d's vita2d_init_advanced() ignores internal errors and returns 1, so check
	 * vita2d_get_context() != NULL as well as the return code. */
	if (vita2d_init_advanced(128u << 10) < 0 || !vita2d_get_context()) {
		g_gxm_restart_failures++;
		g_gxm_scene_open = 0;
		R.in_frame = 0;
		g_gxm_fail_streak = 0;
		g_gxm_had_rejected_scene = 1;
		rf3_log("renderer: GXM restart failed (%d so far)", g_gxm_restart_failures);
		return 0;
	}
	int remap_total = 0, remap_errs = 0;
	for (int i = 1; i < MAX_TEX; i++) {
		if (!R.tex[i].used) continue;
		for (int k = 0; k < TEX_RING_MAX; k++) {
			if (!R.tex[i].ring[k] || R.tex[i].ring_mapped[k]) continue;
			if (!R.tex[i].ring_map_base[k] || !R.tex[i].ring_map_size[k]) continue;
			remap_total++;
			if (sceGxmMapMemory(R.tex[i].ring_map_base[k], R.tex[i].ring_map_size[k],
			                    SCE_GXM_MEMORY_ATTRIB_RW) >= 0) {
				R.tex[i].ring_mapped[k] = 1;
			} else {
				remap_errs++;
			}
		}
	}
	if (g_vtx_ring.base && !g_vtx_ring.mapped) {
		if (sceGxmMapMemory(g_vtx_ring.base, VTX_RING_TOTAL, SCE_GXM_MEMORY_ATTRIB_READ) >= 0) {
			g_vtx_ring.mapped = 1;
			g_vtx_ring.slot = 0;
			g_vtx_ring.used = 0;
		} else {
			remap_errs++;
		}
	}
	(void)unmapped;
	if (remap_errs) {
		snprintf(line, sizeof line, "t=%.0fms restart remap_errs=%d/%d\n",
		         rf3_now_ms(), remap_errs, remap_total);
		gxm_log_append(line);
		rf3_log("renderer: GXM restart remapped %d/%d textures (%d errors)",
		        remap_total - remap_errs, remap_total, remap_errs);
	}
	vita2d_set_vblank_wait(R.vblank ? 1 : 0);
	vita2d_texture_set_alloc_memblock_type(SCE_KERNEL_MEMBLOCK_TYPE_USER_RW);
	R.blend_add = 0;
	vita2d_set_blend_mode_add(0);
	g_gxm_scene_open = 0;
	g_last_begin_err = 0;
	g_last_end_err = 0;
	g_last_swap_err = 0;
	R.in_frame = 0;
	R.clip_on = 0;
	R.stencil_dirty = 0;
	R.stencil_has_box = 0;
	R.batch_count = 0;
	R.col_count = 0;
	R.batch_ring_vtx = NULL;
	R.col_ring_vtx = NULL;
	R.batch_frame = 0;
	R.pool_pending = 1; /* the rebuilt pool must be completed before reuse */
	rf3p_render_completed(); /* old submissions died with the destroyed context */
	gxm_notif_init();
	g_gxm_fail_streak = 0;
	g_gxm_had_rejected_scene = 1;
	g_gxm_restarts++;
	return 1;
#else
	return 0;
#endif
}

int rf3r_renderer_restarts(void)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	return g_gxm_restarts;
#else
	return 0;
#endif
}
int rf3r_renderer_fail_streak(void)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	return g_gxm_fail_streak;
#else
	return 0;
#endif
}
int rf3r_is_background_paused(void)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	return g_gxm_bg_paused;
#else
	return 0;
#endif
}
int rf3r_consume_resume_refresh(void)
{
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	int r = g_gxm_resume_refresh;
	g_gxm_resume_refresh = 0;
	return r;
#else
	return 0;
#endif
}

void rf3r_begin_frame(uint32_t clear)
{
	if (R.in_frame) rf3r_abort_frame();
	R.draws = R.batch_count = R.col_count = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	R.batch_ring_vtx = NULL;
	R.col_ring_vtx = NULL;
#endif
	R.stencil_has_box = 0;
	R.batch_calls = R.col_batch_calls = R.batch_quads = R.batch_fallbacks = R.batch_alloc_failures = 0;
	R.batch_pool_restarts = R.batch_pool_waits = 0;
	R.batch_frame = R.batching;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	static unsigned int s_ui_poll_tick = 0;
	int ui_overlaid = 0;
#ifdef __vita__
	/* Throttle _sceAppMgrGetAppState IPC to 4 Hz while healthy; poll immediately if unhealthy/paused! */
	if (g_gxm_bg_paused || g_gxm_fail_streak > 0 || !vita2d_get_context() || (++s_ui_poll_tick & 15u) == 0u) {
		ui_overlaid = vita_poll_system_ui();
	}
#else
	(void)s_ui_poll_tick;
	ui_overlaid = vita_poll_system_ui();
#endif
	if (!vita2d_get_context()) {
		g_gxm_had_rejected_scene = 1;
		if (ui_overlaid) {
			g_gxm_bg_paused = 1;
#ifdef __vita__
			sceKernelDelayThread(16000);
#endif
			return;
		}
		if (!rf3r_restart_renderer()) {
			return;
		}
	}
#endif
	const rf3p_resource_stats_t *rs = rf3p_resources();
	/* start_drawing resets vita2d's single GPU pool INLINE. Swap is NOT completion.
	 * When the 4-frame GPU-mapped vertex ring is active and the previous frame never
	 * touched vita2d's shared pool (R.pool_pending == 0), skip the per-frame finish
	 * stall so CPU and SGX543 run in parallel (bounded by vita2d's 2-pending-swap queue). */
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	gxm_poll_completed();
	gxm_drain_deferred_frees(0);
	if (g_vtx_ring.mapped) {
		g_vtx_ring.slot = (g_vtx_ring.slot + 1u) & (VTX_RING_SLOTS - 1u);
		g_vtx_ring.used = 0;
	}
	if (R.pool_pending || (!g_vtx_ring.mapped && R.batching && rs->submitted > rs->completed)) {
		rf3r_wait_for_gpu();
		R.batch_pool_waits++;
	}
#else
	if (R.pool_pending || (R.batching && rs->submitted > rs->completed)) {
		rf3r_wait_for_gpu();
		R.batch_pool_waits++;
	}
#endif
	if (rs->sync_mode && rs->submitted > rs->completed)
		rf3r_wait_for_gpu(); /* explicit diagnostic forcing; normal mutation waits are separate */
	rf3p_render_begin();
	vita2d_set_clear_color(to_v2d(clear));
	vita2d_start_drawing();
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (!g_gxm_scene_open) {
		/* vita2d_start_drawing() unconditionally set its private drawing=1 even when
		 * sceGxmBeginScene() failed; calling vita2d_end_drawing() resets drawing=0 while
		 * __wrap_sceGxmEndScene cleanly no-ops. Do NOT call vita2d_clear_screen() here:
		 * it ignores sceGxmReserveFragmentDefaultUniformBuffer errors and corrupts memory. */
		vita2d_end_drawing();
		rf3p_render_submitted();
		R.in_frame = 0;
		R.pool_pending = 1;
		g_gxm_had_rejected_scene = 1;
#ifdef __vita__
		if (!ui_overlaid) ui_overlaid = vita_poll_system_ui();
#endif
		if (ui_overlaid) {
			/* PS Vita LiveArea / System UI owns GXM: pause cleanly without tearing down GXM! */
			g_gxm_bg_paused = 1;
			g_gxm_fail_streak = 0;
#ifdef __vita__
			sceKernelDelayThread(16000);
#endif
			return;
		}
		g_gxm_bg_paused = 0;
		g_gxm_fail_streak++;
		if (g_gxm_fail_streak == 1) {
			/* First failure of a streak: record the renderer state so the next device
			 * report shows what the driver rejected, not just the error code. */
			const rf3p_resource_stats_t *st = rf3p_resources();
			char dump[224];
			snprintf(dump, sizeof dump,
			         "t=%.0fms #%d state in_frame=%d clip=%d batch=%d pool=%u draws=%d "
			         "serial=%u submitted=%u completed=%u live=%u err=0x%08X\n",
			         rf3_now_ms(), g_gxm_failures, R.in_frame, R.clip_on, R.batch_count,
			         vita2d_pool_free_space(), R.draws,
			         st ? st->serial : 0u, st ? st->submitted : 0u, st ? st->completed : 0u,
			         st ? st->live : 0u, (unsigned int)g_last_begin_err);
			gxm_log_append(dump);
		}
		if (g_gxm_fail_streak >= RF3_GXM_RESTART_STREAK)
			rf3r_restart_renderer();
		return;
	}
	g_gxm_fail_streak = 0;
	g_gxm_bg_paused = 0;
	if (g_gxm_had_rejected_scene) {
		g_gxm_had_rejected_scene = 0;
		g_gxm_resume_refresh = 1;
	}
#endif
	if (R.clip_on || R.stencil_dirty) { stencil_test71(0); R.clip_on = 0; R.stencil_dirty = 0; }
	if (R.blend_add) {
		R.blend_add = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		vita2d_set_blend_mode_add(0);
#endif
	}
	vita2d_clear_screen();
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	gxm_reset_state_cache(); /* clear_screen binds vita2d's clear shader */
#endif
	R.in_frame = 1;
}

void rf3r_abort_frame(void)
{
	if (!R.in_frame) return;
	R.batch_count = 0; /* Unsubmitted CPU work is discarded, never drawn/presented. */
	R.col_count = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	R.batch_ring_vtx = NULL;
	R.col_ring_vtx = NULL;
#endif
	vita2d_end_drawing();
	rf3p_render_submitted();
	R.in_frame = 0;
	R.pool_pending = 1; /* No swap: next begin MUST wait before resetting this pool. */
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (R.blend_add) { R.blend_add = 0; vita2d_set_blend_mode_add(0); }
	gxm_reset_state_cache();
#endif
}

void rf3r_end_frame(void)
{
	if (!R.in_frame) return;
	flush_batch();
	if (!R.in_frame) return; /* Checked allocation failure may abort, never present a prefix. */
	vita2d_end_drawing();
	rf3p_render_submitted();
	R.in_frame = 0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	if (R.blend_add) { R.blend_add = 0; vita2d_set_blend_mode_add(0); }
	gxm_reset_state_cache();
#endif
	vita2d_swap_buffers();
}

/* A mid-scene mode change is an order boundary, not a queue reinterpretation. */
void rf3r_set_vblank(int on)
{
	R.vblank = on ? 1 : 0;
	vita2d_set_vblank_wait(on ? 1 : 0);
	rf3_log("renderer: vblank wait %s", on ? "on" : "OFF (device diagnostic)");
}

void rf3r_set_batching(int enabled)
{
	enabled = enabled != 0;
	if (R.batching == enabled) return;
	flush_batch();
	R.batching = enabled;
	if (R.in_frame && enabled) R.batch_frame = 1;
}
int rf3r_batching(void) { return R.batching; }
int rf3r_draw_calls(void) { return R.draws; } /* Logical primitives, as before. */
float rf3r_draw_ms(void) { return 0.0f; }
int rf3r_batch_calls(void) { return R.batch_calls + R.col_batch_calls; } /* Submitted textured + colored GXM draw calls. */
int rf3r_batch_quads(void) { return R.batch_quads; }
int rf3r_batch_fallbacks(void) { return R.batch_fallbacks; } /* Pool-failure helper replays. */
int rf3r_batch_alloc_failures(void) { return R.batch_alloc_failures; }
int rf3r_batch_pool_restarts(void) { return R.batch_pool_restarts; }
int rf3r_batch_pool_waits(void) { return R.batch_pool_waits; } /* Not GPU timing. */
int rf3r_width(void) { return R.w; }
int rf3r_height(void) { return R.h; }

uint32_t *rf3r_framebuffer(void) { return NULL; }

void rf3r_flush(void) { flush_batch(); }

void rf3r_set_clip(int enabled, float x, float y, float w, float h)
{
 enabled = enabled != 0;
 if (!enabled && !R.clip_on) return; /* Standard zoom has zero stencil work. */
 int x0=(int)floorf(x*R.vs+R.vox+0.5f), y0=(int)floorf(y*R.vs+R.voy+0.5f);
 int x1=(int)floorf((x+w)*R.vs+R.vox+0.5f), y1=(int)floorf((y+h)*R.vs+R.voy+0.5f);
 if (enabled && R.clip_on && x0==R.clip_x0 && y0==R.clip_y0 && x1==R.clip_x1 && y1==R.clip_y1) return;
 flush_batch();
 if (!R.in_frame) return;
 R.clip_on=0;
 if (!enabled) { stencil_test71(0); R.stencil_dirty=0; return; }
 /* Checked stencil quads also consume the shared mapped pool when batching is
  * disabled: protect later helpers and the next reset just like batch vertices. */
 R.batch_frame=1;
 if (x0<0) x0=0;
 if (y0<0) y0=0;
 if (x1>R.w) x1=R.w;
 if (y1>R.h) y1=R.h;
 if (x1<x0) x1=x0;
 if (y1<y0) y1=y0;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
 SceGxmContext *ctx=vita2d_get_context();
 if (!ctx || !g_gxm_scene_open) return;
 R.stencil_dirty=1;
 /* Clear ONLY prior clip bbox on subsequent clips in the same frame (5-20x less SGX543 stencil fillrate!),
  * then write 1 inside the new viewport. NEVER stencil test keeps both rectangles color-invisible. */
 for (int pass=0; pass<2; pass++) {
  float rx, ry, rw, rh;
  if (pass == 0) {
   if (R.stencil_has_box) {
    rx = (float)R.stencil_x0; ry = (float)R.stencil_y0;
    rw = (float)(R.stencil_x1 - R.stencil_x0); rh = (float)(R.stencil_y1 - R.stencil_y0);
    if (rw <= 0.0f || rh <= 0.0f) continue;
   } else {
    rx = 0.0f; ry = 0.0f; rw = (float)R.w; rh = (float)R.h;
   }
  } else {
   rx = (float)x0; ry = (float)y0; rw = (float)(x1 - x0); rh = (float)(y1 - y0);
   if (rw <= 0.0f || rh <= 0.0f) continue;
  }
  if (!helper_pool_space()) return;
  SceGxmStencilOp op=pass ? SCE_GXM_STENCIL_OP_REPLACE : SCE_GXM_STENCIL_OP_ZERO;
  sceGxmSetFrontStencilRef(ctx,1); sceGxmSetBackStencilRef(ctx,1);
  sceGxmSetFrontStencilFunc(ctx,SCE_GXM_STENCIL_FUNC_NEVER,op,op,op,255,255);
  sceGxmSetBackStencilFunc(ctx,SCE_GXM_STENCIL_FUNC_NEVER,op,op,op,255,255);
  int err=draw_rect_checked(rx, ry, rw, rh, 0);
  if (err<0) { gxm_failure("clip mask",err); return; }
 }
 R.stencil_has_box=1; R.stencil_x0=x0; R.stencil_y0=y0; R.stencil_x1=x1; R.stencil_y1=y1;
#endif
 R.clip_x0=x0; R.clip_y0=y0; R.clip_x1=x1; R.clip_y1=y1;
 R.clip_on=1; stencil_test71(1);
}

void rf3r_set_blend_add(int enabled)
{
	enabled = enabled != 0;
	if (R.blend_add == enabled) return;
	flush_batch();
	R.blend_add = enabled;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
	vita2d_set_blend_mode_add(enabled);
	g_gxm_prog = 0; /* force GXM fragment program rebind on next draw */
	g_gxm_tint_valid = 0; /* recompute tint premultiplication for ONE,ONE vs SRC_ALPHA */
#endif
}

void rf3r_set_view(float scale, float ox, float oy)
{
	flush_batch();
	R.vs = scale;
	R.vox = ox;
	R.voy = oy;
	R.view_identity = (scale == 1.0f && ox == 0.0f && oy == 0.0f);
}

static inline int clip_cull_box(float x0, float y0, float x1, float y1)
{
	float cx0 = R.clip_on ? (float)R.clip_x0 : 0.0f;
	float cy0 = R.clip_on ? (float)R.clip_y0 : 0.0f;
	float cx1 = R.clip_on ? (float)R.clip_x1 : (float)R.w;
	float cy1 = R.clip_on ? (float)R.clip_y1 : (float)R.h;
	return (x1 <= cx0 || x0 >= cx1 || y1 <= cy0 || y0 >= cy1);
}

static inline int clip_cull_4v(float x0, float y0, float x1, float y1,
                               float x2, float y2, float x3, float y3)
{
	float minx = x0, maxx = x0, miny = y0, maxy = y0;
	if (x1 < minx) minx = x1; else if (x1 > maxx) maxx = x1;
	if (x2 < minx) minx = x2; else if (x2 > maxx) maxx = x2;
	if (x3 < minx) minx = x3; else if (x3 > maxx) maxx = x3;
	if (y1 < miny) miny = y1; else if (y1 > maxy) maxy = y1;
	if (y2 < miny) miny = y2; else if (y2 > maxy) maxy = y2;
	if (y3 < miny) miny = y3; else if (y3 > maxy) maxy = y3;
	return clip_cull_box(minx, miny, maxx, maxy);
}

void rf3r_rect(float x, float y, float w, float h, uint32_t color)
{
	if (!R.in_frame || (color >> 24) == 0u || w <= 0.0f || h <= 0.0f) return;
	if (!R.view_identity) { x = x * R.vs + R.vox; y = y * R.vs + R.voy; w *= R.vs; h *= R.vs; }
	if (clip_cull_box(x, y, x + w, y + h)) return;
	uint32_t c = to_v2d_premul_if_add(color);
	if (R.batching) {
		push_color_quad(x, y, x + w, y, x, y + h, x + w, y + h, c, c, c, c);
	} else {
		flush_batch();
		if (!R.in_frame || (R.batch_frame && !helper_pool_space())) return;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		int gerr = draw_rect_checked(x, y, w, h, c);
		if (gerr < 0) {
			gxm_failure("rect draw", gerr);
			return;
		}
#else
		vita2d_draw_rectangle(x, y, w, h, c);
		if (R.batch_frame) R.pool_pending = 1;
#endif
	}
	R.draws++;
}

void rf3r_grad_rect_v(float x, float y, float w, float h, uint32_t top_color, uint32_t bot_color)
{
	if (!R.in_frame || (((top_color | bot_color) >> 24) == 0u) || w <= 0.0f || h <= 0.0f) return;
	if (!R.view_identity) { x = x * R.vs + R.vox; y = y * R.vs + R.voy; w *= R.vs; h *= R.vs; }
	if (clip_cull_box(x, y, x + w, y + h)) return;
	uint32_t ct = to_v2d_premul_if_add(top_color);
	uint32_t cb = to_v2d_premul_if_add(bot_color);
	if (R.batching) {
		push_color_quad(x, y, x + w, y, x, y + h, x + w, y + h, ct, ct, cb, cb);
	} else {
		flush_batch();
		if (!R.in_frame || (R.batch_frame && !helper_pool_space())) return;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		int from_pool = 0;
		vita2d_color_vertex *v = vita2d_pool_memalign(4u * sizeof(vita2d_color_vertex), 16u);
		if (!v) { gxm_failure("grad rect", -4); return; }
		from_pool = 1;
		v[0] = (vita2d_color_vertex){ x,     y,     0.5f, ct };
		v[1] = (vita2d_color_vertex){ x + w, y,     0.5f, ct };
		v[2] = (vita2d_color_vertex){ x,     y + h, 0.5f, cb };
		v[3] = (vita2d_color_vertex){ x + w, y + h, 0.5f, cb };
		int gerr = draw_color_array_checked(v, SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, 4u);
		if (from_pool) R.pool_pending = 1;
		if (gerr < 0) { gxm_failure("grad rect", gerr); return; }
#else
		vita2d_draw_rectangle(x, y, w, h, ct);
		if (R.batch_frame) R.pool_pending = 1;
#endif
	}
	R.draws++;
}

void rf3r_quad(int tex, float x, float y, float w, float h, float u0, float v0, float u1, float v1,
               uint32_t color)
{
	if (!R.in_frame || (color >> 24) == 0u) return;
	int id = tex;
	tex = (R.batch_count && R.batch_id == id) ? R.batch_slot : tex_slot(tex);
	if (!tex) {
		rf3p_texture_invalid();
		return;
	}
	if (!R.view_identity) { x = x * R.vs + R.vox; y = y * R.vs + R.voy; w *= R.vs; h *= R.vs; }
	const tex_t *t = &R.tex[tex];
	/* Snap crisp 1:1 point-sampled text textures to whole pixels; preserve sub-pixel floats for
	 * linear-filtered sprites & animated UI buttons so title bob & actor movement stay silky 60 FPS! */
	if (!t->linear) {
		x = floorf(x + 0.5f);
		y = floorf(y + 0.5f);
	}
	{
		float bx0 = w >= 0.0f ? x : x + w;
		float bx1 = w >= 0.0f ? x + w : x;
		float by0 = h >= 0.0f ? y : y + h;
		float by1 = h >= 0.0f ? y + h : y;
		if (clip_cull_box(bx0, by0, bx1, by1)) return;
	}
	if (t->uv_scaled) {
		u0 *= t->u_scale; u1 *= t->u_scale;
		v0 *= t->v_scale; v1 *= t->v_scale;
	}
	float tw = u1 - u0, th = v1 - v0;
	if (!(tw > 0.0f) || !(th > 0.0f))
		return;
	uint32_t tint = to_v2d(color);
	if (R.batching) {
		push_tex_quad(id, tex, tint, x, y, x + w, y, x, y + h, x + w, y + h, u0, v0, u1, v1);
	} else {
		float tx = u0 * t->w, ty = v0 * t->h;
		float sx = t->w * tw, sy = t->h * th;
		if (sx < 1.0f) sx = 1.0f;
		if (sy < 1.0f) sy = 1.0f;
		if (R.batch_frame && !helper_pool_space()) return;
		rf3p_texture_used(id); /* A pool restart starts a new resource-use serial. */
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		R.tex[tex].ring_used[R.tex[tex].ring_idx] = rf3p_resources()->serial;
		int gerr = draw_quad_part_checked(t, x, y, tx, ty, sx, sy, w / sx, h / sy, tint);
		if (gerr < 0) {
			gxm_failure("quad draw", gerr);
			return;
		}
#else
		vita2d_draw_texture_tint_part_scale(t->t, x, y, tx, ty, sx, sy, w / sx, h / sy, tint);
		if (R.batch_frame) R.pool_pending = 1;
#endif
	}
	R.draws++;
}

void rf3r_quad_rot(int tex, float cx, float cy, float w, float h,
                   float u0, float v0, float u1, float v1, uint32_t color, float cs, float sn)
{
	if (!R.in_frame || (color >> 24) == 0u) return;
	int id = tex;
	tex = (R.batch_count && R.batch_id == id) ? R.batch_slot : tex_slot(tex);
	if (!tex) {
		rf3p_texture_invalid();
		return;
	}
	if (!R.view_identity) { cx = cx * R.vs + R.vox; cy = cy * R.vs + R.voy; w *= R.vs; h *= R.vs; }
	const tex_t *t = &R.tex[tex];
	if (t->uv_scaled) {
		u0 *= t->u_scale; u1 *= t->u_scale;
		v0 *= t->v_scale; v1 *= t->v_scale;
	}
	float tw = u1 - u0, th = v1 - v0;
	if (!(tw > 0.0f) || !(th > 0.0f))
		return;
	uint32_t tint = to_v2d(color);
	if (R.batching) {
		float hw = w * 0.5f, hh = h * 0.5f;
		float x_tl = cx - hw * cs + hh * sn, y_tl = cy - hw * sn - hh * cs;
		float x_tr = cx + hw * cs + hh * sn, y_tr = cy + hw * sn - hh * cs;
		float x_bl = cx - hw * cs - hh * sn, y_bl = cy - hw * sn + hh * cs;
		float x_br = cx + hw * cs - hh * sn, y_br = cy + hw * sn + hh * cs;
		if (clip_cull_4v(x_tl, y_tl, x_tr, y_tr, x_bl, y_bl, x_br, y_br)) return;
		push_tex_quad(id, tex, tint, x_tl, y_tl, x_tr, y_tr, x_bl, y_bl, x_br, y_br, u0, v0, u1, v1);
	} else {
		flush_batch();
		if (!R.in_frame) return;
		float tx = u0 * t->w, ty = v0 * t->h;
		float sx = t->w * tw, sy = t->h * th;
		if (sx < 1.0f) sx = 1.0f;
		if (sy < 1.0f) sy = 1.0f;
		if (R.batch_frame && !helper_pool_space()) return;
		rf3p_texture_used(id);
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		R.tex[tex].ring_used[R.tex[tex].ring_idx] = rf3p_resources()->serial;
		int gerr = draw_quad_rot_checked(t, cx, cy, tx, ty, sx, sy, w / sx, h / sy, cs, sn, tint);
		if (gerr < 0) {
			gxm_failure("rot quad", gerr);
			return;
		}
#else
		vita2d_draw_texture_part_tint_scale_rotate(t->t, cx, cy, tx, ty, sx, sy, w / sx, h / sy,
		                                           atan2f(sn, cs), tint);
		if (R.batch_frame) R.pool_pending = 1;
#endif
	}
	R.draws++;
}

long rf3r_tex_bytes(void) { return R.bytes; }

void rf3r_quad_4v(int tex, float x0, float y0, float x1, float y1,
                  float x2, float y2, float x3, float y3,
                  float u0, float v0, float u1, float v1, uint32_t color)
{
	if (!R.in_frame || (color >> 24) == 0u) return;
	int id = tex;
	tex = (R.batch_count && R.batch_id == id) ? R.batch_slot : tex_slot(tex);
	if (!tex) {
		rf3p_texture_invalid();
		return;
	}
	if (!R.view_identity) {
		x0 = x0 * R.vs + R.vox; y0 = y0 * R.vs + R.voy;
		x1 = x1 * R.vs + R.vox; y1 = y1 * R.vs + R.voy;
		x2 = x2 * R.vs + R.vox; y2 = y2 * R.vs + R.voy;
		x3 = x3 * R.vs + R.vox; y3 = y3 * R.vs + R.voy;
	}
	if (clip_cull_4v(x0, y0, x1, y1, x2, y2, x3, y3)) return;
	const tex_t *t = &R.tex[tex];
	if (t->uv_scaled) {
		u0 *= t->u_scale; u1 *= t->u_scale;
		v0 *= t->v_scale; v1 *= t->v_scale;
	}
	uint32_t tint = to_v2d(color);
	if (R.batching) {
		push_tex_quad(id, tex, tint, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1);
	} else {
		flush_batch();
		if (!R.in_frame) return;
		if (R.batch_frame && !helper_pool_space()) return;
		rf3p_texture_used(id);
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		R.tex[tex].ring_used[R.tex[tex].ring_idx] = rf3p_resources()->serial;
		int gerr = draw_quad_4v_checked(t, x0, y0, x1, y1, x2, y2, x3, y3, u0, v0, u1, v1, tint);
		if (gerr < 0) {
			gxm_failure("quad4v", gerr);
			return;
		}
#else
		vita2d_texture_vertex *v = vita2d_pool_memalign(6u * sizeof(vita2d_texture_vertex), 16u);
		if (!v) return;
		v[0].x = x0; v[0].y = y0; v[0].z = 0.5f; v[0].u = u0; v[0].v = v0;
		v[1].x = x1; v[1].y = y1; v[1].z = 0.5f; v[1].u = u1; v[1].v = v0;
		v[2].x = x2; v[2].y = y2; v[2].z = 0.5f; v[2].u = u0; v[2].v = v1;
		v[3].x = x1; v[3].y = y1; v[3].z = 0.5f; v[3].u = u1; v[3].v = v0;
		v[4].x = x3; v[4].y = y3; v[4].z = 0.5f; v[4].u = u1; v[4].v = v1;
		v[5].x = x2; v[5].y = y2; v[5].z = 0.5f; v[5].u = u0; v[5].v = v1;
		vita2d_draw_array_textured(t->t, SCE_GXM_PRIMITIVE_TRIANGLES, v, 6u, tint);
		R.pool_pending = 1;
#endif
	}
	R.draws++;
}

void rf3r_poly4_col(float x0, float y0, float x1, float y1,
                    float x2, float y2, float x3, float y3, uint32_t color)
{
	if (!R.in_frame || (color >> 24) == 0u) return;
	if (!R.view_identity) {
		x0 = x0 * R.vs + R.vox; y0 = y0 * R.vs + R.voy;
		x1 = x1 * R.vs + R.vox; y1 = y1 * R.vs + R.voy;
		x2 = x2 * R.vs + R.vox; y2 = y2 * R.vs + R.voy;
		x3 = x3 * R.vs + R.vox; y3 = y3 * R.vs + R.voy;
	}
	if (clip_cull_4v(x0, y0, x1, y1, x2, y2, x3, y3)) return;
	uint32_t c = to_v2d_premul_if_add(color);
	if (R.batching) {
		push_color_quad(x0, y0, x1, y1, x2, y2, x3, y3, c, c, c, c);
	} else {
		flush_batch();
		if (!R.in_frame || (R.batch_frame && !helper_pool_space())) return;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		vita2d_color_vertex *v = vita2d_pool_memalign(4u * sizeof(vita2d_color_vertex), 16u);
		if (!v) { gxm_failure("poly4_col", -4); return; }
		v[0] = (vita2d_color_vertex){ x0, y0, 0.5f, c };
		v[1] = (vita2d_color_vertex){ x1, y1, 0.5f, c };
		v[2] = (vita2d_color_vertex){ x2, y2, 0.5f, c };
		v[3] = (vita2d_color_vertex){ x3, y3, 0.5f, c };
		int gerr = draw_color_array_checked(v, SCE_GXM_PRIMITIVE_TRIANGLE_STRIP, 4u);
		R.pool_pending = 1;
		if (gerr < 0) { gxm_failure("poly4_col", gerr); return; }
#else
		vita2d_draw_rectangle(x0, y0, x1 - x0, y2 - y0, c);
		if (R.batch_frame) R.pool_pending = 1;
#endif
	}
	R.draws++;
}

void rf3r_line(float x0, float y0, float x1, float y1, float width, uint32_t color)
{
	if (!R.in_frame || (color >> 24) == 0u) return;
	if (!R.view_identity) {
		x0 = x0 * R.vs + R.vox; y0 = y0 * R.vs + R.voy;
		x1 = x1 * R.vs + R.vox; y1 = y1 * R.vs + R.voy;
		width *= R.vs;
	}
	float hw = (width > 0.5f ? width : 1.0f) * 0.5f;
	if (clip_cull_box((x0 < x1 ? x0 : x1) - hw, (y0 < y1 ? y0 : y1) - hw,
	                  (x0 > x1 ? x0 : x1) + hw, (y0 > y1 ? y0 : y1) + hw))
		return;
	uint32_t c = to_v2d_premul_if_add(color);
	if (R.batching) {
		float dx = x1 - x0, dy = y1 - y0;
		float len = sqrtf(dx * dx + dy * dy);
		if (len < 0.001f) return;
		float nx = (-dy / len) * hw, ny = (dx / len) * hw;
		push_color_quad(x0 + nx, y0 + ny, x1 + nx, y1 + ny,
		                x0 - nx, y0 - ny, x1 - nx, y1 - ny, c, c, c, c);
	} else {
		flush_batch();
		if (!R.in_frame || (R.batch_frame && !helper_pool_space())) return;
#if defined(__vita__) || defined(RF3_VITA2D_GXM_WRAP_TEST)
		int gerr = draw_line_checked(x0, y0, x1, y1, width, c);
		if (gerr < 0) {
			gxm_failure("line draw", gerr);
			return;
		}
#else
		vita2d_draw_line(x0, y0, x1, y1, c);
		if (R.batch_frame) R.pool_pending = 1;
#endif
	}
	R.draws++;
}
