/* Host C11 unit test for render_vita2d.c GXM --wrap scene recovery, checked draws,
 * 4-vertex oblique quads (rf3r_quad_4v), thick lines (rf3r_line), 2048-slot texture table,
 * and RFTA v3 L4A4 pre-scene text texture preparation (strict C11 + ASan/UBSan). */
#include <math.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <psp2/gxm.h>
#include <vita2d.h>
#include "rf3_runtime.h"
#include "rf3_profile.h"

static int g_checks = 0;
#define CHECK(cond) do { \
	g_checks++; \
	if (!(cond)) { \
		fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
		exit(1); \
	} \
} while (0)

/* Exported libvita2d globals mocked for checked GXM helpers */
static SceGxmVertexProgram g_col_vp = {1}, g_tex_vp = {2};
static SceGxmFragmentProgram g_col_fp = {3}, g_tex_fp = {4};
static SceGxmProgramParameter g_col_wvp = {5}, g_tex_wvp = {6}, g_tex_tint = {7};
SceGxmVertexProgram *_vita2d_colorVertexProgram = &g_col_vp;
SceGxmFragmentProgram *_vita2d_colorFragmentProgram = &g_col_fp;
const SceGxmProgramParameter *_vita2d_colorWvpParam = &g_col_wvp;
SceGxmVertexProgram *_vita2d_textureVertexProgram = &g_tex_vp;
SceGxmFragmentProgram *_vita2d_textureTintFragmentProgram = &g_tex_fp;
const SceGxmProgramParameter *_vita2d_textureWvpParam = &g_tex_wvp;
const SceGxmProgramParameter *_vita2d_textureTintColorParam = &g_tex_tint;
float _vita2d_ortho_matrix[16] = {
	1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1
};

static SceGxmContext g_ctx = {42};
static SceGxmRenderTarget g_rt = {1};
static SceGxmSyncObject g_sync[3] = {{10},{11},{12}};
static SceGxmColorSurface g_surf[3] = {{20},{21},{22}};
static SceGxmDepthStencilSurface g_dsurf = {30};
static uint16_t g_indices[4096];
static uint8_t g_pool[65536];
static unsigned int g_pool_pos = 0, g_pool_size = sizeof(g_pool);
static float g_ubuf_v[32], g_ubuf_f[32];

static struct {
	int vita2d_drawing;
	int real_in_scene;
	int begin_calls, end_calls, finish_calls, dispq_finish_calls, swap_calls;
	int clear_calls, draw_calls, tex_creates_midscene;
	int unmap_calls, map_calls, map_fail_once, null_ctx_after_init;
	int set_vp_calls, set_fp_calls, set_tex_calls, vub_calls, fub_calls;
	int blend_add, blend_add_calls, last_draw_blend_add;
	float last_tint[4];
	int notif_auto_complete;
	volatile unsigned int *pending_notif_addr;
	unsigned int pending_notif_val;
	int free_tex_calls;
	int inject_begin_err[4];
	int inject_begin_idx, inject_begin_cnt;
	int inject_swap_err_once;
	int inject_vub_err_once;
	int inject_pool_null_once;
	int fail_begin_always;
	int init_calls, fini_calls;
	int stencil_calls, stencil_front, stencil_back, last_draw_stencil_front, last_draw_stencil_back;
	unsigned stencil_front_ref, stencil_back_ref;
	int last_prim;
	unsigned int last_count;
	const void *last_stream;
	vita2d_texture_vertex last_verts[6];
	vita2d_color_vertex last_rect[4];
} M;

double rf3_now_ms(void) { static double t = 1000.0; t += 1.0; return t; }
void rf3_log(const char *fmt, ...) { (void)fmt; }
int rf3_write_file(const char *p, const void *d, size_t n) { (void)p; (void)d; (void)n; return 0; }
void *rf3_read_file(const char *p, size_t *out_len)
{
	FILE *f = fopen(p, "rb");
	if (!f) return NULL;
	fseek(f, 0, SEEK_END);
	long sz = ftell(f);
	fseek(f, 0, SEEK_SET);
	if (sz < 0) { fclose(f); return NULL; }
	void *b = malloc((size_t)sz + 1u);
	if (!b) { fclose(f); return NULL; }
	size_t r = fread(b, 1, (size_t)sz, f);
	fclose(f);
	((uint8_t *)b)[r] = 0;
	if (out_len) *out_len = r;
	return b;
}

int __real_sceGxmBeginScene(SceGxmContext *ctx, unsigned int flags,
                            const SceGxmRenderTarget *rt, const SceGxmValidRegion *vr,
                            SceGxmSyncObject *vs, SceGxmSyncObject *fs,
                            const SceGxmColorSurface *cs, const SceGxmDepthStencilSurface *ds)
{
	(void)ctx; (void)flags; (void)rt; (void)vr; (void)vs; (void)fs; (void)cs; (void)ds;
	M.begin_calls++;
	if (M.fail_begin_always) return SCE_GXM_ERROR_DRIVER;
	if (M.inject_begin_idx < M.inject_begin_cnt) {
		int err = M.inject_begin_err[M.inject_begin_idx++];
		if (err < 0) return err;
	}
	if (M.real_in_scene) return SCE_GXM_ERROR_WITHIN_SCENE;
	M.real_in_scene = 1;
	return 0;
}

static volatile unsigned int g_fake_notif_region[128];

int __real_sceGxmEndScene(SceGxmContext *ctx,
                          const SceGxmNotification *vn, const SceGxmNotification *fn)
{
	(void)ctx; (void)vn;
	M.end_calls++;
	if (!M.real_in_scene) return SCE_GXM_ERROR_NOT_WITHIN_SCENE;
	M.real_in_scene = 0;
	if (fn && fn->address && M.notif_auto_complete) {
		if (M.pending_notif_addr) *M.pending_notif_addr = M.pending_notif_val;
		M.pending_notif_addr = fn->address;
		M.pending_notif_val = fn->value;
	}
	return 0;
}

int __real_sceGxmDisplayQueueAddEntry(SceGxmSyncObject *oldB, SceGxmSyncObject *newB, const void *cb)
{
	(void)oldB; (void)newB; (void)cb;
	M.swap_calls++;
	if (M.inject_swap_err_once < 0) {
		int e = M.inject_swap_err_once;
		M.inject_swap_err_once = 0;
		return e;
	}
	return 0;
}

extern void rf3r_test_set_ui_overlaid(int overlaid);

#define MMU_CAP 1024
static struct {
	int gxm_alive;
	const void *addr[MMU_CAP];
} g_mmu;

static int mmu_is_mapped(const void *p)
{
	if (!g_mmu.gxm_alive || !p) return 0;
	for (int i = 0; i < MMU_CAP; i++) {
		if (g_mmu.addr[i] == p) return 1;
	}
	return 0;
}
static void mmu_map(const void *p)
{
	CHECK(g_mmu.gxm_alive && p != NULL);
	if (mmu_is_mapped(p)) return;
	for (int i = 0; i < MMU_CAP; i++) {
		if (!g_mmu.addr[i]) { g_mmu.addr[i] = p; return; }
	}
	CHECK(0 && "MMU_CAP exhausted in test");
}
static int mmu_unmap(const void *p)
{
	if (!g_mmu.gxm_alive || !p) return (int)SCE_GXM_ERROR_UNINITIALIZED;
	for (int i = 0; i < MMU_CAP; i++) {
		if (g_mmu.addr[i] == p) { g_mmu.addr[i] = NULL; return 0; }
	}
	return (int)SCE_GXM_ERROR_INVALID_POINTER;
}

int sceGxmFinish(SceGxmContext *ctx) { (void)ctx; M.finish_calls++; return 0; }
int sceGxmDisplayQueueFinish(void) { M.dispq_finish_calls++; return 0; }
volatile unsigned int *sceGxmGetNotificationRegion(void) { return g_fake_notif_region; }
int sceGxmUnmapMemory(void *base)
{
	CHECK(base != NULL);
	M.unmap_calls++;
	return mmu_unmap(base);
}
int sceGxmMapMemory(void *base, size_t size, int attr)
{
	CHECK(base != NULL && size > 0 && (attr == SCE_GXM_MEMORY_ATTRIB_RW || attr == SCE_GXM_MEMORY_ATTRIB_READ));
	M.map_calls++;
	if (!g_mmu.gxm_alive) return (int)SCE_GXM_ERROR_UNINITIALIZED;
	if (M.map_fail_once) { M.map_fail_once = 0; return -1; }
	mmu_map(base);
	return 0;
}
void sceGxmSetVertexProgram(SceGxmContext *c, const SceGxmVertexProgram *p) { (void)c; (void)p; M.set_vp_calls++; }
void sceGxmSetFragmentProgram(SceGxmContext *c, const SceGxmFragmentProgram *p) { (void)c; (void)p; M.set_fp_calls++; }
int sceGxmReserveVertexDefaultUniformBuffer(SceGxmContext *c, void **ub)
{
	(void)c;
	if (!M.real_in_scene) return SCE_GXM_ERROR_NOT_WITHIN_SCENE;
	if (M.inject_vub_err_once < 0) {
		int e = M.inject_vub_err_once;
		M.inject_vub_err_once = 0;
		return e;
	}
	M.vub_calls++;
	*ub = g_ubuf_v;
	return 0;
}
int sceGxmReserveFragmentDefaultUniformBuffer(SceGxmContext *c, void **ub)
{
	(void)c;
	if (!M.real_in_scene) return SCE_GXM_ERROR_NOT_WITHIN_SCENE;
	M.fub_calls++;
	*ub = g_ubuf_f;
	return 0;
}
int sceGxmSetUniformDataF(void *ub, const SceGxmProgramParameter *param,
                          unsigned int off, unsigned int cnt, const float *src)
{
	CHECK(ub != NULL && param != NULL && src != NULL && cnt > 0);
	memcpy((float *)ub + off, src, cnt * sizeof(float));
	if (param == _vita2d_textureTintColorParam && cnt == 4)
		memcpy(M.last_tint, src, 4 * sizeof(float));
	return 0;
}
void sceGxmSetFrontStencilRef(SceGxmContext *c,unsigned v) { CHECK(c==&g_ctx && M.real_in_scene); M.stencil_front_ref=v; }
void sceGxmSetBackStencilRef(SceGxmContext *c,unsigned v) { CHECK(c==&g_ctx && M.real_in_scene); M.stencil_back_ref=v; }
void sceGxmSetFrontStencilFunc(SceGxmContext *c,SceGxmStencilFunc f,SceGxmStencilOp a,SceGxmStencilOp b,SceGxmStencilOp d,unsigned char cm,unsigned char wm)
{ CHECK(c==&g_ctx && M.real_in_scene);(void)a;(void)b;(void)d;(void)cm;(void)wm;M.stencil_calls++;M.stencil_front=f; }
void sceGxmSetBackStencilFunc(SceGxmContext *c,SceGxmStencilFunc f,SceGxmStencilOp a,SceGxmStencilOp b,SceGxmStencilOp d,unsigned char cm,unsigned char wm)
{ CHECK(c==&g_ctx && M.real_in_scene);(void)a;(void)b;(void)d;(void)cm;(void)wm;M.stencil_calls++;M.stencil_back=f; }
void sceGxmSetBackPolygonMode(SceGxmContext *c, SceGxmPolygonMode m) { (void)c; (void)m; }
int sceGxmSetFragmentTexture(SceGxmContext *c, unsigned int i, const SceGxmTexture *t)
{
	(void)c; (void)i;
	CHECK(t != NULL);
	const vita2d_texture *vt = (const vita2d_texture *)t;
	CHECK(mmu_is_mapped(vt->datap));
	M.set_tex_calls++;
	return 0;
}
int sceGxmSetVertexStream(SceGxmContext *c, unsigned int i, const void *d)
{
	(void)c; (void)i;
	CHECK(d != NULL);
	M.last_stream = d;
	return 0;
}
int sceGxmDraw(SceGxmContext *c, SceGxmPrimitiveType pt, SceGxmIndexFormat it,
               const void *idx, unsigned int cnt)
{
	(void)c; (void)it; (void)idx;
	CHECK(M.real_in_scene);
	M.draw_calls++;
	M.last_draw_stencil_front=M.stencil_front; M.last_draw_stencil_back=M.stencil_back;
	M.last_draw_blend_add = M.blend_add;
	M.last_prim = pt;
	M.last_count = cnt;
	if (pt == SCE_GXM_PRIMITIVE_TRIANGLES && cnt == 6 && M.last_stream && idx) {
		const uint16_t *u16 = (const uint16_t *)idx;
		const vita2d_texture_vertex *src = (const vita2d_texture_vertex *)M.last_stream;
		for (int k = 0; k < 6; k++) M.last_verts[k] = src[u16[k]];
	}
	if (pt == SCE_GXM_PRIMITIVE_TRIANGLE_STRIP && cnt == 4 && M.last_stream)
		memcpy(M.last_rect, M.last_stream, sizeof(M.last_rect));
	return 0;
}

int vita2d_init_advanced(unsigned int sz)
{
	(void)sz;
	M.init_calls++;
	for (unsigned int i = 0; i < 4096; i++) g_indices[i] = (uint16_t)i;
	g_pool_pos = 0; M.stencil_front=M.stencil_back=SCE_GXM_STENCIL_FUNC_ALWAYS;
	g_mmu.gxm_alive = !M.null_ctx_after_init;
	return 1;
}
void vita2d_set_vblank_wait(int e) { (void)e; }
void vita2d_set_blend_mode_add(int e) { M.blend_add = e != 0; M.blend_add_calls++; }
void vita2d_texture_set_alloc_memblock_type(int t) { (void)t; }
void vita2d_wait_rendering_done(void) { sceGxmFinish(&g_ctx); }
int vita2d_fini(void)
{
	M.fini_calls++;
	memset(g_mmu.addr, 0, sizeof g_mmu.addr);
	g_mmu.gxm_alive = 0;
	return 1;
}
vita2d_texture *vita2d_create_empty_texture_format(unsigned int w, unsigned int h, unsigned int fmt)
{
	(void)fmt;
	if (M.real_in_scene) M.tex_creates_midscene++;
	vita2d_texture *t = malloc(sizeof *t);
	CHECK(t != NULL);
	memset(t, 0xA5, sizeof *t);
	t->gxm_tex.id = 1;
	t->w = w; t->h = h; t->stride = ((w + 7u) & ~7u) * 4u;
	t->datap = malloc((size_t)t->stride * h);
	CHECK(t->datap != NULL);
	memset(t->datap, 0xCD, (size_t)t->stride * h);
	mmu_map(t->datap);
	return t;
}
void *vita2d_texture_get_datap(const vita2d_texture *t) { return t->datap; }
unsigned int vita2d_texture_get_stride(const vita2d_texture *t) { return t->stride; }
void vita2d_texture_set_filters(vita2d_texture *t, int a, int b) { (void)t; (void)a; (void)b; }
void vita2d_free_texture(vita2d_texture *t)
{
	if (t) {
		CHECK(t->gxm_rtgt == NULL && t->depth_UID == 0);
		M.free_tex_calls++;
		(void)mmu_unmap(t->datap);
		free(t->datap);
		free(t);
	}
}
void vita2d_set_clear_color(uint32_t c) { (void)c; }
void vita2d_start_drawing(void)
{
	if (M.vita2d_drawing) return;
	g_pool_pos = 0;
	(void)__wrap_sceGxmBeginScene(&g_ctx, 0, &g_rt, NULL, NULL, &g_sync[0], &g_surf[0], &g_dsurf);
	M.vita2d_drawing = 1;
}
void vita2d_clear_screen(void)
{
	CHECK(M.real_in_scene);
	M.clear_calls++;
}
void vita2d_end_drawing(void)
{
	if (!M.vita2d_drawing) return;
	(void)__wrap_sceGxmEndScene(&g_ctx, NULL, NULL);
	M.vita2d_drawing = 0;
}
void vita2d_swap_buffers(void)
{
	(void)__wrap_sceGxmDisplayQueueAddEntry(&g_sync[0], &g_sync[1], NULL);
}
void *vita2d_pool_memalign(unsigned int size, unsigned int align)
{
	if (M.inject_pool_null_once) { M.inject_pool_null_once = 0; return NULL; }
	unsigned int p = (g_pool_pos + align - 1u) & ~(align - 1u);
	if (p + size >= g_pool_size) return NULL;
	g_pool_pos = p + size;
	return g_pool + p;
}
unsigned int vita2d_pool_free_space(void) { return g_pool_size - g_pool_pos; }
SceGxmContext *vita2d_get_context(void) { return g_mmu.gxm_alive ? &g_ctx : NULL; }
uint16_t *vita2d_get_linear_indices(void) { return g_indices; }
void vita2d_draw_rectangle(float x, float y, float w, float h, uint32_t c) { (void)x;(void)y;(void)w;(void)h;(void)c; CHECK(0); }
void vita2d_draw_texture_tint_part_scale(const vita2d_texture *t, float x, float y, float tx, float ty, float tw, float th, float xs, float ys, uint32_t c) { (void)t;(void)x;(void)y;(void)tx;(void)ty;(void)tw;(void)th;(void)xs;(void)ys;(void)c; CHECK(0); }
void vita2d_draw_texture_part_tint_scale_rotate(const vita2d_texture *t, float x, float y, float tx, float ty, float tw, float th, float xs, float ys, float r, uint32_t c) { (void)t;(void)x;(void)y;(void)tx;(void)ty;(void)tw;(void)th;(void)xs;(void)ys;(void)r;(void)c; CHECK(0); }
void vita2d_draw_array_textured(const vita2d_texture *t, SceGxmPrimitiveType m, const vita2d_texture_vertex *v, size_t cnt, unsigned int c) { (void)t;(void)m;(void)v;(void)cnt;(void)c; CHECK(0); }

static void reset_inject(void)
{
	M.inject_begin_idx = 0;
	M.inject_begin_cnt = 0;
	M.inject_swap_err_once = 0;
	M.inject_vub_err_once = 0;
	M.inject_pool_null_once = 0;
}

int main(void)
{
	rf3p_reset();
	rf3r_init(960, 544);
	rf3r_set_batching(1);

	uint8_t px[16 * 16 * 4];
	memset(px, 0xff, sizeof px);
	int tex = rf3r_texture_create(px, 16, 16, 0);
	CHECK(tex > 0);
	CHECK(rf3r_tex_bytes() >= 16 * 16 * 4);

	/* 1. Transient SCE_GXM_ERROR_WITHIN_SCENE recovery */
	reset_inject();
	M.real_in_scene = 1;
	int fin0 = M.finish_calls, end0 = M.end_calls, sw0 = M.swap_calls, dr0 = M.draw_calls;
	rf3r_begin_frame(0xff000000u);
	rf3r_quad(tex, 10, 20, 16, 16, 0, 0, 1, 1, 0xffffffffu);
	rf3r_end_frame();
	CHECK(M.end_calls == end0 + 2);
	CHECK(M.finish_calls >= fin0 + 1);
	CHECK(M.draw_calls == dr0 + 1 && M.swap_calls == sw0 + 1);
	CHECK(M.real_in_scene == 0 && M.vita2d_drawing == 0);

	/* 2. RichMan 4 Oblique 4-Vertex Quad (rf3r_quad_4v) & Thick Line (rf3r_line) GXM verification */
	reset_inject();
	rf3r_begin_frame(0xff0b2427u);
	rf3r_quad_4v(tex, 100.0f, 50.0f, 220.0f, 80.0f, 70.0f, 140.0f, 190.0f, 170.0f,
	             0.0f, 0.0f, 1.0f, 1.0f, 0xffffffffu);
	rf3r_end_frame();
	CHECK(M.last_prim == SCE_GXM_PRIMITIVE_TRIANGLES && M.last_count == 6);
	/* Tri 0: TL(100,50) -> TR(220,80) -> BL(70,140); Tri 1: TR(220,80) -> BR(190,170) -> BL(70,140) */
	CHECK(fabsf(M.last_verts[0].x - 100.0f) < 1e-4f && fabsf(M.last_verts[0].y - 50.0f) < 1e-4f);
	CHECK(fabsf(M.last_verts[1].x - 220.0f) < 1e-4f && fabsf(M.last_verts[1].y - 80.0f) < 1e-4f);
	CHECK(fabsf(M.last_verts[2].x -  70.0f) < 1e-4f && fabsf(M.last_verts[2].y - 140.0f) < 1e-4f);
	CHECK(fabsf(M.last_verts[4].x - 190.0f) < 1e-4f && fabsf(M.last_verts[4].y - 170.0f) < 1e-4f);

	rf3r_begin_frame(0xff0b2427u);
	rf3r_line(10.0f, 20.0f, 110.0f, 20.0f, 4.0f, 0xffffd248u);
	rf3r_end_frame();
	CHECK(M.last_prim == SCE_GXM_PRIMITIVE_TRIANGLE_STRIP && M.last_count == 4);

	/* 2b. Unified Textured Batch (quad + quad_rot + quad_4v) & Color Batch (rect + grad_rect_v + line) */
	reset_inject();
	int dr_b0 = M.draw_calls;
	rf3r_begin_frame(0xff0b2427u);
	rf3r_quad(tex, 10, 10, 20, 20, 0, 0, 1, 1, 0xffffffffu);
	rf3r_quad_rot(tex, 50, 50, 20, 20, 0, 0, 1, 1, 0xffffffffu, 1.0f, 0.0f);
	rf3r_quad_4v(tex, 80, 10, 100, 12, 78, 30, 98, 32, 0, 0, 1, 1, 0xffffffffu);
	rf3r_quad_4v(tex, 120, 10, 140, 12, 118, 30, 138, 32, 0, 0, 1, 1, 0xffffffffu);
	/* Switch to color batch: mixed rect + vertical gradient + lines with DIFFERENT colors -> 1 draw! */
	rf3r_rect(0, 0, 100, 20, 0xffff0000u);
	rf3r_grad_rect_v(0, 20, 100, 60, 0xfffff3c4u, 0xfff5ac2au);
	rf3r_line(0, 80, 100, 80, 2.0f, 0xff00ff00u);
	rf3r_line(0, 90, 100, 95, 2.0f, 0xff0088ffu);
	rf3r_end_frame();
	CHECK(M.draw_calls == dr_b0 + 2);
	CHECK(M.last_prim == SCE_GXM_PRIMITIVE_TRIANGLES && M.last_count == 24);
	CHECK(rf3r_batch_calls() == 2 && rf3r_batch_quads() == 8);
	CHECK(rf3r_batch_pool_waits() == 0);

	/* 3. RFTA v3 L4A4 Multi-Size CJK Font Atlas pre-scene upload (ZERO mid-scene texture allocs!) */
	CHECK(rf3_font_init("port/assets/font_atlas.bin") == 0);
	rf3_font_set_scale(1.0f);
	int cm_h[60];
	for (int i = 0; i < 60; i++) {
		char s[96];
		snprintf(s, sizeof s, "大富翁4 東京 #%d: $%d", i, i * 1500);
		cm_h[i] = rf3_text_alloc_stroke(s, (i & 1) ? 20 : 15, 1);
		CHECK(cm_h[i] > 0);
	}
	M.tex_creates_midscene = 0;
	for (int f = 0; f < 3; f++) {
		for (int i = 0; i < 60; i++) rf3_text_prepare_handle(cm_h[i]);
		rf3_font_upload_dirty();
		int dr_t0 = M.draw_calls;
		rf3r_begin_frame(0xff0b2427u);
		for (int i = 0; i < 60; i++) rf3_text_draw_handle(cm_h[i], 10.0f, (float)(i * 4), 0xffffffffu);
		rf3r_end_frame();
		/* Shared 1024x256 dynamic GPU text atlas pages collapse ALL 60 strings into 1-2 batched draw calls (vs 60)! */
		CHECK(M.draw_calls >= dr_t0 + 1 && M.draw_calls <= dr_t0 + 2);
		rf3_font_begin_frame();
	}
	CHECK(M.tex_creates_midscene == 0);
	for (int i = 0; i < 60; i++) rf3_text_free(cm_h[i]);
	rf3_font_begin_frame();

	/* 4. LiveArea background pause & foreground GXM context rebuild + MMU texture remap */
	reset_inject();
	int tex2 = rf3r_texture_create(px, 16, 16, 0);
	CHECK(tex2 > 0);
	rf3r_test_set_ui_overlaid(1);
	M.fail_begin_always = 1;
	int rest_bg0 = rf3r_renderer_restarts();
	for (int f = 0; f < 60; f++) {
		rf3r_begin_frame(0xff000000u);
		CHECK(rf3r_is_background_paused() == 1);
	}
	CHECK(rf3r_renderer_restarts() == rest_bg0);
	rf3r_test_set_ui_overlaid(0);
	M.fail_begin_always = 0;
	rf3r_begin_frame(0xff000000u);
	CHECK(rf3r_is_background_paused() == 0);
	CHECK(rf3r_consume_resume_refresh() == 1);
	rf3r_quad_4v(tex2, 0, 0, 32, 0, 0, 32, 32, 32, 0, 0, 1, 1, 0xffffffffu);
	rf3r_end_frame();

	/* 5. GPU_SAFE_LAG (3-frame) early-notification guard (Vita3K Vulkan safety) + non-aligned stride */
	reset_inject();
	M.notif_auto_complete = 1;
	uint8_t px_odd[13 * 13 * 4];
	memset(px_odd, 0x7fu, sizeof px_odd);
	int tex_lag = rf3r_texture_create(px_odd, 13, 13, 1);
	CHECK(tex_lag > 0);
	/* Frame F: draw tex_lag (auto_complete writes notification immediately like Vita3K Vulkan) */
	rf3r_begin_frame(0xff000000u);
	rf3r_quad(tex_lag, 0, 0, 13, 13, 0, 0, 1, 1, 0xffffffffu);
	rf3r_end_frame();
	/* Destroy immediately after Frame F: must be DEFERRED (not freed yet!), even if notif fired early */
	int free_before = M.free_tex_calls;
	rf3r_texture_destroy(tex_lag);
	CHECK(M.free_tex_calls == free_before);
	/* Advance 2 frames: still within 3-frame safety window, must NOT free yet */
	for (int f = 0; f < 2; f++) {
		rf3r_begin_frame(0xff000000u);
		rf3r_rect(0, 0, 10, 10, 0xffffffffu);
		rf3r_end_frame();
	}
	CHECK(M.free_tex_calls == free_before);
	/* Frame F+3 completes and Frame F+4 begins: 3-frame lag satisfied -> deferred free drains! */
	for (int f = 0; f < 2; f++) {
		rf3r_begin_frame(0xff000000u);
		rf3r_rect(0, 0, 10, 10, 0xffffffffu);
		rf3r_end_frame();
	}
	CHECK(M.free_tex_calls == free_before + 1);
	M.notif_auto_complete = 0;

	rf3r_texture_destroy(tex2);
	rf3r_texture_destroy(tex);
	rf3r_shutdown();
	printf("Rich4-PSVita GXM wrap/recovery/quad4v/line/RFTA-v3/LiveArea/SafeLag test: %d checks passed (0 failed)\n", g_checks);
	return 0;
}
