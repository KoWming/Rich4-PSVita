// rf3_font.c -- baked font atlas: UTF-8 text layout and drawing.
//
// The bake (scripts/bake_font.py) rasterises every glyph at the DEVICE pixel size for the
// target panel and stores the result in a self-describing container, so nothing here is
// resampled: a 16 px game style becomes a 12 px device raster and is drawn 1:1.
//
// Container layout (little endian):
//   char magic[4] "RFTA"; int32 version, num_sizes, num_glyphs, atlas_w, atlas_h;
//   num_sizes  x int32[5]  = px, stroke, ascent, descent, lineh   (device px)
//   num_glyphs x int32[9]  = cp, size_index, x, y, w, h, xoff, yoff, advance (1/4 game px)
//   atlas_w*atlas_h*4 bytes RGBA
//
// The tables live in the asset instead of .rodata because the Vita text segment is a fixed
// 2,949,120-byte region: with the tables compiled in, the binary overflowed it by 184 bytes
// and vita-elf-create refused to build the VELF ("Cannot allocate N bytes for SCE data").
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <math.h>
#include <limits.h>
#ifdef __vita__
#include <psp2/io/fcntl.h>
#endif

#include "rf3_runtime.h"
#include "font_atlas.h"

#define FONT_MAX_SIZES 16
#define FONT_HANDLES 8192
#define FONT_HT_SIZE 16384 /* M88: power-of-2 open-addressing table for O(1) interned handles */
#define FONT_HT_MASK (FONT_HT_SIZE - 1)

typedef struct {
	int px, stroke, ascent, descent, lineh; /* device px */
} font_size_t;

static font_size_t g_sizes[FONT_MAX_SIZES];
static int g_size_cjk[FONT_MAX_SIZES]; /* count of CJK glyphs (>=0x4E00) per baked size; excludes digit-only sizes */
static int g_nsizes = 0;
static rf3_glyph_t *g_glyphs = NULL;
static int g_nglyphs = 0;
static const rf3_glyph_t *g_ascii_glyph[FONT_MAX_SIZES][128]; /* M88: O(1) ASCII glyph LUT */
#define GLYPH_CACHE_BITS 12
#define GLYPH_CACHE_SIZE (1u << GLYPH_CACHE_BITS)
#define GLYPH_CACHE_MASK (GLYPH_CACHE_SIZE - 1u)
typedef struct {
	uint32_t key; /* (cp << 4) | size_idx, 0 = empty (ASCII uses g_ascii_glyph) */
	const rf3_glyph_t *g;
} glyph_cache_entry_t;
static glyph_cache_entry_t g_glyph_cache[GLYPH_CACHE_SIZE]; /* P1.3: O(1) CJK L1 glyph cache */
static uint32_t g_inv_alpha_q16[256]; /* P1.3: zero-divide reciprocal LUT for Cortex-A9 */
static const float g_nibble_f[16] = {
	0.0f, 17.0f, 34.0f, 51.0f, 68.0f, 85.0f, 102.0f, 119.0f,
	136.0f, 153.0f, 170.0f, 187.0f, 204.0f, 221.0f, 238.0f, 255.0f
};
static const rf3_glyph_t g_nl_sentinel; /* sentinel pointer representing a newline in cached runs */
static int g_atlas_w = 0, g_atlas_h = 0;
static int g_atlas_bpp = 4; /* 4 for RFTA v2 RGBA, 1 for RFTA v3 L4A4 */
static const uint8_t *g_atlas_px = NULL; /* RGBA or L4A4 pixels, kept for CPU compositing */
static int g_tex = 0;
static int g_init = 0;
static float g_scale = 1.0f; /* device px per game px (0.75 on the Vita panel) */
static float g_text = 1.0f;  /* extra text enlargement on top of the view scale */

/* One interned string: layout is recomputed while drawing, the measurements are cached. */
typedef struct {
	int used;
	int refs; /* several display objects can share one interned string */
	int px;
	int stroke;
	float line_spacing; /* Phaser design pixels, clamped like Text.updateText */
	uint32_t hash;
	char *s;
	float w, h;
	uint8_t *buf; /* composited run bitmap, device pixels (RGBA) */
	int bw, bh;
	int tex;      /* legacy fallback pooled texture, 0 = not uploaded yet */
	int tt_slot;  /* M88: O(1) index into g_tt[] + 1 (0 = not resident) */
	/* Shared dynamic shelf-packed GPU text atlas location (collapses all text into 1 texture!) */
	int16_t sh_x, sh_y, sh_w, sh_h;
	uint32_t sh_epoch;
	uint32_t sh_prep_gen;
} handle_t;

static handle_t *g_handles = NULL;
static int16_t g_ht[FONT_HT_SIZE];      /* 0=empty, -1=tombstone, >0=handle index */
static int16_t g_free_stk[FONT_HANDLES];
static int g_free_top = 0;
static int g_ht_used = 0;               /* live + tombstones; rehash when > FONT_HT_SIZE * 3 / 4 */

static int ensure_handles(void)
{
	if (!g_handles) {
		g_handles = (handle_t *)calloc(FONT_HANDLES, sizeof(handle_t));
		if (!g_handles) return 0;
		memset(g_ht, 0, sizeof(g_ht));
		g_ht_used = 0;
		g_free_top = 0;
		for (int i = FONT_HANDLES - 1; i >= 1; i--)
			g_free_stk[g_free_top++] = (int16_t)i;
	}
	return 1;
}

static void ht_rehash(void)
{
	memset(g_ht, 0, FONT_HT_SIZE * sizeof(int16_t));
	g_ht_used = 0;
	for (int i = 1; i < FONT_HANDLES; i++) {
		if (!g_handles[i].used) continue;
		uint32_t pos = g_handles[i].hash & FONT_HT_MASK;
		while (g_ht[pos] > 0) pos = (pos + 1u) & FONT_HT_MASK;
		g_ht[pos] = (int16_t)i;
		g_ht_used++;
	}
}

#ifdef __vita__
static int font_read_exact(SceUID fd, void *dst, size_t len)
{
	uint8_t *p = (uint8_t *)dst;
	size_t got = 0;
	while (got < len) {
		int r = (int)sceIoRead(fd, p + got, (unsigned int)(len - got));
		if (r <= 0) return -1;
		got += (size_t)r;
	}
	return 0;
}
#else
static int font_read_exact(FILE *fp, void *dst, size_t len)
{
	return fread(dst, 1, len, fp) == len ? 0 : -1;
}
#endif

int rf3_font_init(const char *bin_path)
{
	/* Font state is process-lifetime: live handles and pending draws depend on it.
	 * Stream-read directly into g_glyphs and g_atlas_px (zero 33 MiB duplicate malloc/memcpy!). */
	if (g_init)
		return 0;
	if (!bin_path || !bin_path[0])
		return -1;
#ifdef __vita__
	SceUID fd = sceIoOpen(bin_path, SCE_O_RDONLY, 0);
	if (fd < 0) {
		rf3_log("font: cannot read %s", bin_path);
		return -1;
	}
	#define FONT_CLOSE() sceIoClose(fd)
	#define FONT_READ(p, sz) font_read_exact(fd, (p), (sz))
#else
	FILE *fp = fopen(bin_path, "rb");
	if (!fp) {
		rf3_log("font: cannot read %s", bin_path);
		return -1;
	}
	#define FONT_CLOSE() fclose(fp)
	#define FONT_READ(p, sz) font_read_exact(fp, (p), (sz))
#endif

	uint8_t hdr_raw[24];
	if (FONT_READ(hdr_raw, sizeof hdr_raw) < 0) {
		rf3_log("font: %s truncated header", bin_path);
		FONT_CLOSE();
		return -1;
	}
	int32_t hdr[5];
	uint32_t magic = 0;
	memcpy(&magic, hdr_raw, 4);
	memcpy(hdr, hdr_raw + 4, sizeof hdr);
	if (magic != RF3_FONT_ATLAS_MAGIC || (hdr[0] != RF3_FONT_ATLAS_VERSION && hdr[0] != 3)) {
		rf3_log("font: %s bad header (magic %08lx ver %d)", bin_path, (unsigned long)magic, hdr[0]);
		FONT_CLOSE();
		return -1;
	}
	int bpp = (hdr[0] == 3) ? 1 : 4;
	int nsizes = hdr[1];
	int nglyphs = hdr[2];
	int atlas_w = hdr[3], atlas_h = hdr[4];
	if (nsizes < 1 || nsizes > FONT_MAX_SIZES || nglyphs < 1 || atlas_w < 1 || atlas_h < 1) {
		rf3_log("font: %s bad counts %d/%d/%dx%d", bin_path, nsizes, nglyphs, atlas_w, atlas_h);
		FONT_CLOSE();
		return -1;
	}
	if ((size_t)nglyphs > SIZE_MAX / sizeof(rf3_glyph_t) ||
	    (size_t)atlas_w > SIZE_MAX / (size_t)bpp / (size_t)atlas_h) {
		rf3_log("font: %s counts overflow", bin_path);
		FONT_CLOSE();
		return -1;
	}
	size_t pix = (size_t)atlas_w * (size_t)atlas_h * (size_t)bpp;

	font_size_t sizes[FONT_MAX_SIZES];
	int32_t srec[FONT_MAX_SIZES * 5];
	if (FONT_READ(srec, (size_t)nsizes * 20u) < 0) {
		rf3_log("font: %s truncated sizes", bin_path);
		FONT_CLOSE();
		return -1;
	}
	for (int i = 0; i < nsizes; i++) {
		sizes[i].px = srec[i * 5 + 0];
		sizes[i].stroke = srec[i * 5 + 1];
		sizes[i].ascent = srec[i * 5 + 2];
		sizes[i].descent = srec[i * 5 + 3];
		sizes[i].lineh = srec[i * 5 + 4];
	}

	rf3_glyph_t *glyphs = (rf3_glyph_t *)malloc((size_t)nglyphs * sizeof(rf3_glyph_t));
	if (!glyphs) {
		rf3_log("font: cannot allocate glyphs for %s", bin_path);
		FONT_CLOSE();
		return -1;
	}
	/* Stream glyphs in 4096-record (144 KiB) chunks directly into compact rf3_glyph_t array. */
	enum { GCHUNK = 4096 };
	int32_t *gbuf = (int32_t *)malloc((size_t)GCHUNK * 9u * sizeof(int32_t));
	if (!gbuf) {
		free(glyphs);
		FONT_CLOSE();
		return -1;
	}
	for (int done = 0; done < nglyphs; ) {
		int take = nglyphs - done;
		if (take > GCHUNK) take = GCHUNK;
		if (FONT_READ(gbuf, (size_t)take * 36u) < 0) {
			rf3_log("font: %s truncated glyphs", bin_path);
			free(gbuf);
			free(glyphs);
			FONT_CLOSE();
			return -1;
		}
		for (int i = 0; i < take; i++) {
			const int32_t *rec = gbuf + i * 9;
			rf3_glyph_t *g = &glyphs[done + i];
			g->cp = (uint32_t)rec[0];
			g->size = (uint8_t)rec[1];
			g->x = (int16_t)rec[2];
			g->y = (int16_t)rec[3];
			g->w = (uint16_t)rec[4];
			g->h = (uint16_t)rec[5];
			g->xoff = (int16_t)rec[6];
			g->yoff = (int16_t)rec[7];
			g->advance = (int16_t)rec[8];
		}
		done += take;
	}
	free(gbuf);

	/* Read pixel atlas directly into its final buffer (zero duplicate 33 MiB alloc or memcpy!). */
	uint8_t *keep = (uint8_t *)malloc(pix);
	if (!keep || !ensure_handles() || FONT_READ(keep, pix) < 0) {
		rf3_log("font: cannot read pixel atlas for %s", bin_path);
		free(keep);
		free(glyphs);
		FONT_CLOSE();
		return -1;
	}
	FONT_CLOSE();
	#undef FONT_CLOSE
	#undef FONT_READ
	memcpy(g_sizes, sizes, (size_t)nsizes * sizeof(font_size_t));
	g_nsizes = nsizes;
	g_glyphs = glyphs;
	g_nglyphs = nglyphs;
	g_atlas_w = atlas_w;
	g_atlas_h = atlas_h;
	g_atlas_bpp = bpp;
	g_atlas_px = keep;
	memset(g_ascii_glyph, 0, sizeof(g_ascii_glyph));
	memset(g_glyph_cache, 0, sizeof(g_glyph_cache));
	g_inv_alpha_q16[0] = 0;
	for (uint32_t a = 1; a < 256u; a++)
		g_inv_alpha_q16[a] = (65536u + a - 1u) / a;
	memset(g_size_cjk, 0, sizeof(g_size_cjk));
	for (int i = 0; i < nglyphs; i++) {
		if (g_glyphs[i].size < FONT_MAX_SIZES) {
			if (g_glyphs[i].cp < 128u)
				g_ascii_glyph[g_glyphs[i].size][g_glyphs[i].cp] = &g_glyphs[i];
			else if (g_glyphs[i].cp >= 0x4e00u)
				g_size_cjk[g_glyphs[i].size]++;
		}
	}
	g_init = 1;
	rf3_log("font: atlas %dx%d, %d glyphs, %d sizes, tex %d", g_atlas_w, g_atlas_h, g_nglyphs, g_nsizes,
	        g_tex);
	return 0;
}

int rf3_font_texture(void)
{
	if (!g_init)
		return 0;
	/* Preserve the fallback atlas's original linear filter: half-texel cell-edge
	 * drift can drop strokes with point filtering. Failed uploads remain retryable. */
	if (!g_tex) {
		if (g_atlas_bpp == 1) {
			size_t npx = (size_t)g_atlas_w * (size_t)g_atlas_h;
			uint8_t *rgba = (uint8_t *)malloc(npx * 4);
			if (!rgba) return 0;
			for (size_t i = 0; i < npx; i++) {
				uint8_t la = g_atlas_px[i];
				uint8_t l = (uint8_t)((la >> 4) * 17u);
				uint8_t a = (uint8_t)((la & 0x0fu) * 17u);
				rgba[i * 4 + 0] = l;
				rgba[i * 4 + 1] = l;
				rgba[i * 4 + 2] = l;
				rgba[i * 4 + 3] = a;
			}
			g_tex = rf3r_texture_create(rgba, g_atlas_w, g_atlas_h, 1);
			free(rgba);
		} else {
			g_tex = rf3r_texture_create(g_atlas_px, g_atlas_w, g_atlas_h, 1);
		}
	}
	return g_tex;
}

void rf3_font_set_scale(float s)
{
	if (s < 0.05f)
		s = 0.05f;
	if (s > 8.0f)
		s = 8.0f;
	g_scale = s;
}

void rf3_font_set_text_scale(float s)
{
	if (s < 0.25f)
		s = 0.25f;
	if (s > 4.0f)
		s = 4.0f;
	g_text = s;
}

static int dev_px(int px)
{
	if (px < 1)
		px = 1;
	return (int)((float)px * g_scale + 0.5f);
}

/* The bake stores exactly one stroke flag per size (0 = plain, 1 = outlined), independent of
 * the game's strokeThickness: 2-3 device px of black would eat a 12 px glyph. */
static int rf3_font_stroke_size(int stroke) { return stroke > 0 ? 1 : 0; }

static int dev_stroke(int stroke) { return rf3_font_stroke_size(stroke); }

/* Best baked variant for a requested device size:
 *  1. Exact (dpx, stroke) match -> 1:1 zero-loss native bitmap!
 *  2. Smallest FULL CJK baked size >= dpx with matching stroke -> true supersampled downscale!
 *  3. Largest FULL CJK baked size with matching stroke -> smooth bilinear upscale (never picks digit-only size[7]!). */
static int size_index_stroke(int px, int stroke)
{
	int dpx = dev_px(px);
	int want = dev_stroke(stroke);
	for (int i = 0; i < g_nsizes; i++)
		if (g_sizes[i].px == dpx && g_sizes[i].stroke == want)
			return i;
	int best_up = -1;   /* smallest full size >= dpx (preferred: crisp downscale!) */
	int best_dn = -1;   /* largest full size < dpx (fallback when larger than max baked) */
	for (int i = 0; i < g_nsizes; i++) {
		if (g_sizes[i].stroke != want)
			continue;
		/* Skip sparse digit-only baked sizes (e.g. 44px calendar digits) unless exact match above */
		if (g_size_cjk[i] < 500 && g_sizes[i].px != dpx)
			continue;
		if (g_sizes[i].px >= dpx) {
			if (best_up < 0 || g_sizes[i].px < g_sizes[best_up].px)
				best_up = i;
		} else {
			if (best_dn < 0 || g_sizes[i].px > g_sizes[best_dn].px)
				best_dn = i;
		}
	}
	if (best_up >= 0) return best_up;
	if (best_dn >= 0) return best_dn;
	/* Fallback across stroke=0 if requested stroke had no full variant */
	for (int i = 0; i < g_nsizes; i++) {
		if (g_sizes[i].stroke != 0 || g_size_cjk[i] < 500)
			continue;
		if (g_sizes[i].px >= dpx) {
			if (best_up < 0 || g_sizes[i].px < g_sizes[best_up].px)
				best_up = i;
		} else {
			if (best_dn < 0 || g_sizes[i].px > g_sizes[best_dn].px)
				best_dn = i;
		}
	}
	if (best_up >= 0) return best_up;
	if (best_dn >= 0) return best_dn;
	return 0;
}

static int size_index(int px) { return size_index_stroke(px, 0); }

int rf3_font_size_for(int px) { return g_sizes[size_index(px)].px; }

/* Line advance in game units (the bake stores it in device px). */
float rf3_font_line_height(int px)
{
	int si = size_index(px);
	return (float)g_sizes[si].lineh / g_scale;
}

/* Scale factor from atlas pixels to game units for this variant. */
static float glyph_scale(int si, int req_dev)
{
	int baked = g_sizes[si].px;
	if (baked < 1)
		baked = 1;
	return (1.0f / g_scale) * (float)req_dev / (float)baked;
}

static int line_height_idx(int si) { return g_sizes[si].lineh; }

/* Glyph lookup: table is sorted by (cp, size), so binary search the codepoint then scan for the
 * variant. */
static const rf3_glyph_t *find_glyph(uint32_t cp, int size_idx)
{
	if (cp < 128u && (unsigned int)size_idx < FONT_MAX_SIZES)
		return g_ascii_glyph[size_idx][cp];
	uint32_t key = (cp << 4) | ((uint32_t)size_idx & 0x0fu);
	uint32_t slot = (key * 2654435761u) >> (32 - GLYPH_CACHE_BITS);
	if (g_glyph_cache[slot].key == key)
		return g_glyph_cache[slot].g;
	const rf3_glyph_t *found = NULL;
	int lo = 0, hi = g_nglyphs - 1, mid;
	while (lo <= hi) {
		mid = (lo + hi) >> 1;
		uint32_t c = g_glyphs[mid].cp;
		if (c < cp)
			lo = mid + 1;
		else if (c > cp)
			hi = mid - 1;
		else {
			for (int i = mid; i >= 0 && g_glyphs[i].cp == cp; i--)
				if (g_glyphs[i].size == size_idx) { found = &g_glyphs[i]; break; }
			if (!found) {
				for (int i = mid + 1; i < g_nglyphs && g_glyphs[i].cp == cp; i++)
					if (g_glyphs[i].size == size_idx) { found = &g_glyphs[i]; break; }
			}
			break;
		}
	}
	g_glyph_cache[slot].key = key;
	g_glyph_cache[slot].g = found;
	return found;
}

/* UTF-8 decoder: returns the codepoint and advances *p safely without reading past NUL. */
static uint32_t utf8_next(const char **p)
{
	const unsigned char *s = (const unsigned char *)*p;
	if (!*s)
		return 0;
	uint32_t cp;
	int n;
	if (s[0] < 0x80) {
		cp = s[0];
		n = 1;
	} else if ((s[0] & 0xE0) == 0xC0 && (s[1] & 0xC0) == 0x80) {
		cp = (uint32_t)(s[0] & 0x1F) << 6;
		cp |= s[1] & 0x3F;
		n = 2;
	} else if ((s[0] & 0xF0) == 0xE0 && (s[1] & 0xC0) == 0x80 && (s[2] & 0xC0) == 0x80) {
		cp = (uint32_t)(s[0] & 0x0F) << 12;
		cp |= (uint32_t)(s[1] & 0x3F) << 6;
		cp |= s[2] & 0x3F;
		n = 3;
	} else if ((s[0] & 0xF8) == 0xF0 && (s[1] & 0xC0) == 0x80 && (s[2] & 0xC0) == 0x80 && (s[3] & 0xC0) == 0x80) {
		cp = (uint32_t)(s[0] & 0x07) << 18;
		cp |= (uint32_t)(s[1] & 0x3F) << 12;
		cp |= (uint32_t)(s[2] & 0x3F) << 6;
		cp |= s[3] & 0x3F;
		n = 4;
	} else {
		cp = '?';
		n = 1;
	}
	*p += n;
	return cp;
}

static float size_scale(int si, int req_dev)
{
	int baked = g_sizes[si].px;
	if (baked < 1)
		baked = 1;
	return (float)req_dev / (float)baked;
}

static float adv_of(const rf3_glyph_t *g) { return (float)g->advance * 0.25f * g_text; }

/* These are Phaser's measured font line boxes, not its CSS fontSize accessor.
 * Keep the accepted single-line raster box below, but do not derive multiline
 * pitch from a rounded device metric (23 * .75 was baked as 17, not 17.25). */
static float design_line_height(int px, int stroke, int si)
{
	float base;
	switch (px) {
	case 14: base = 21.0f; break;
	case 16: base = 23.0f; break;
	case 24: base = 35.0f; break;
	default: return ((float)line_height_idx(si) * size_scale(si, dev_px(px))) / g_scale;
	}
	return base + (stroke > 0 ? (float)stroke : 0.0f);
}

static float normalize_line_spacing(float spacing, float line_height)
{
	if (!isfinite(spacing) || spacing == 0.0f)
		return 0.0f; /* also canonicalise -0 for the intern key */
	return spacing < -line_height ? -line_height : spacing;
}

/* Phaser splits CRLF as one newline, and also accepts lone CR and LF. */
static int text_newline(uint32_t cp, const char **p)
{
	if (cp != '\r' && cp != '\n')
		return 0;
	if (cp == '\r' && **p == '\n')
		(*p)++;
	return 1;
}

/* Lookup with automatic fallback to full 15px CJK table when rare glyph is absent in 20px/26px. */
static const rf3_glyph_t *find_glyph_fb(uint32_t cp, int si)
{
	const rf3_glyph_t *g = find_glyph(cp, si);
	if (!g && cp >= 128u) {
		int fb = g_sizes[si].stroke ? 3 : 2;
		if (fb < g_nsizes && fb != si)
			g = find_glyph(cp, fb);
	}
	return g;
}

typedef struct {
	float w, h, line_height, line_spacing;
	int lines;
} text_layout_t;

/* Metadata and composition use exactly the same line count and spacing. A final
 * newline opens one empty line, not two; there is no separate 32-line cutoff. */
static text_layout_t layout_text(const char *s, int px, int stroke, float line_spacing)
{
	int si = size_index_stroke(px, stroke);
	int req = dev_px(px);
	float ks = size_scale(si, req);
	float k = glyph_scale(si, req);
	float fallback_w = (float)g_sizes[si].px * k * 0.5f;
	text_layout_t layout = {0.0f, 0.0f, design_line_height(px, stroke, si), 0.0f, 1};
	layout.line_spacing = normalize_line_spacing(line_spacing, layout.line_height);
	const char *p = s;
	float cur_w = 0.0f;
	while (*p) {
		uint32_t cp = utf8_next(&p);
		if (text_newline(cp, &p)) {
			if (cur_w > layout.w) layout.w = cur_w;
			cur_w = 0.0f;
			layout.lines++;
			continue;
		}
		const rf3_glyph_t *g = find_glyph_fb(cp, si);
		if (g) {
			float gks = (g->size == si) ? ks : size_scale(g->size, req);
			cur_w += adv_of(g) * gks;
		} else {
			cur_w += fallback_w;
		}
	}
	if (cur_w > layout.w)
		layout.w = cur_w;
	if (layout.lines == 1 && layout.line_spacing == 0.0f)
		layout.line_height = ((float)line_height_idx(si) * ks) / g_scale;
	layout.h = layout.line_height * (float)layout.lines;
	/* Phaser adds positive spacing after the final line too; negative spacing
	 * only removes the gaps between lines (src/phaser.js:60661-60674). */
	layout.h += layout.line_spacing * (float)(layout.line_spacing > 0.0f ? layout.lines : layout.lines - 1);
	return layout;
}

float rf3_text_measure(const char *utf8, int px)
{
	if (!g_init || !utf8)
		return 0.0f;
	return layout_text(utf8, px, 0, 0.0f).w;
}

void rf3_text_measure_bounds(const char *utf8, int px, int stroke, float line_spacing, float *out_w, float *out_h)
{
	if (out_w)
		*out_w = 0.0f;
	if (out_h)
		*out_h = 0.0f;
	if (!g_init || !utf8)
		return;

	int si = size_index_stroke(px, stroke);
	int req = dev_px(px);
	float ks = size_scale(si, req);
	float k = glyph_scale(si, req);
	float gs = g_scale > 0.0001f ? g_scale : 1.0f;
	float lh = design_line_height(px, stroke, si);
	float ls = normalize_line_spacing(line_spacing, lh);
	float fallback_meta = (float)g_sizes[si].px * k * 0.5f;
	float fallback_dev_f = (float)g_sizes[si].px * ks * 0.5f * gs;

	/* M88: Single pass computes both exact float metadata width/lines (matching layout_text)
	 * and exact float-accumulated device raster width (matching compose_run pass 1). */
	float meta_cur = 0.0f, meta_max = 0.0f;
	double dev_cur = 0.0, dev_max = 0.0;
	int lines = 1;
	const char *p = utf8;
	while (*p) {
		uint32_t cp = utf8_next(&p);
		if (text_newline(cp, &p)) {
			double ci = floor(dev_cur + 0.5);
			if (meta_cur > meta_max) meta_max = meta_cur;
			if (ci > dev_max) dev_max = ci;
			meta_cur = 0.0f;
			dev_cur = 0.0;
			lines++;
			continue;
		}
		const rf3_glyph_t *g = find_glyph_fb(cp, si);
		if (g) {
			float gks = (g->size == si) ? ks : size_scale(g->size, req);
			float a = adv_of(g) * gks;
			meta_cur += a;
			dev_cur += (double)(a * gs);
		} else {
			meta_cur += fallback_meta;
			dev_cur += (double)fallback_dev_f;
		}
	}
	{
		double ci = floor(dev_cur + 0.5);
		if (meta_cur > meta_max) meta_max = meta_cur;
		if (ci > dev_max) dev_max = ci;
	}

	if (lines == 1 && ls == 0.0f)
		lh = ((float)line_height_idx(si) * ks) / g_scale;
	float layout_h = lh * (float)lines + ls * (float)(ls > 0.0f ? lines : lines - 1);
	float w = meta_max, h = layout_h;
	if (*utf8) {
		float raster_w = (float)(dev_max > 0.0 ? dev_max : 1.0) / gs;
		if (raster_w > w)
			w = raster_w;

		float device_height = ceilf(layout_h * gs);
		if (isfinite(device_height) && device_height >= 1.0f && device_height < (float)INT_MAX) {
			float raster_h = (lines == 1 && ls == 0.0f
			                  ? ceilf((float)line_height_idx(si) * ks) : device_height) / gs;
			if (raster_h > h)
				h = raster_h;
		}
	}
	if (out_w)
		*out_w = w;
	if (out_h)
		*out_h = h;
}

static inline void read_atlas_la(int ax, int ay, float *out_l, float *out_a)
{
	if (g_atlas_bpp == 1) {
		uint8_t la = g_atlas_px[(size_t)ay * (size_t)g_atlas_w + (size_t)ax];
		*out_l = g_nibble_f[la >> 4];
		*out_a = g_nibble_f[la & 0x0fu];
	} else {
		const uint8_t *p = &g_atlas_px[((size_t)ay * (size_t)g_atlas_w + (size_t)ax) * 4u];
		*out_l = (float)p[0];
		*out_a = (float)p[3];
	}
}

static inline void blend_glyph_px(uint8_t *dst, uint8_t l, uint32_t a)
{
	if (a == 0) return;
	uint32_t dstr = dst[3];
	if (a == 255 || dstr == 0) {
		dst[0] = l; dst[1] = l; dst[2] = l; dst[3] = (uint8_t)a;
	} else {
		/* Exact div-by-255 + Q16 reciprocal LUT: zero hardware-emulated divides on Cortex-A9! */
		uint32_t t = dstr * (255u - a);
		uint32_t da = (t + 1u + (t >> 8)) >> 8;
		uint32_t outa = a + da;
		if (outa == 0) return;
		if (outa > 255u) outa = 255u;
		uint32_t v0 = (((uint32_t)l * a + (uint32_t)dst[0] * da) * g_inv_alpha_q16[outa]) >> 16;
		uint8_t lv = (uint8_t)(v0 > 255u ? 255u : v0);
		dst[0] = lv; dst[1] = lv; dst[2] = lv;
		dst[3] = (uint8_t)outa;
	}
}

/* Composite a text run into one RGBA bitmap at DEVICE resolution.
 *
 * Native baked sizes (sw == g->w && sh == g->h) use exact 1:1 pixel blits.
 * Non-native sizes use premultiplied 2D area-box downsampling (zero dropped strokes!)
 * or 2D bilinear upsampling (zero staircase aliasing!) with float pen accumulation. */
static void compose_run(const char *utf8, int px, int stroke, float line_spacing, uint8_t **out_buf, int *out_w, int *out_h)
{
	*out_buf = NULL; *out_w = 0; *out_h = 0;
	if (!utf8 || !*utf8)
		return;
	int si = size_index_stroke(px, stroke);
	int req = dev_px(px);
	float ks = size_scale(si, req);
	float k = glyph_scale(si, req);
	float gs = g_scale > 0.0001f ? g_scale : 1.0f;
	float lh = design_line_height(px, stroke, si);
	float ls = normalize_line_spacing(line_spacing, lh);
	float miss_adv_f = (float)g_sizes[si].px * ks * 0.5f;

	/* Pass 1: single UTF-8 decode + glyph lookup computes exact layout bounds and caches glyph pointers. */
	const rf3_glyph_t *stack_g[256];
	const rf3_glyph_t **run_g = stack_g;
	size_t run_cap = 256, run_n = 0;
	float cur_f = 0.0f;
	int maxw = 0, lines = 1, max_right = 0, max_bot = 0, min_left = 0;
	int p1_line_top = 0;
	const char *p = utf8;
	while (*p) {
		uint32_t cp = utf8_next(&p);
		const rf3_glyph_t *entry;
		if (text_newline(cp, &p)) {
			int ci = (int)floorf(cur_f + 0.5f);
			if (ci > maxw) maxw = ci;
			cur_f = 0.0f;
			lines++;
			p1_line_top = (int)floorf((float)(lines - 1) * (lh + ls) * gs + 0.5f);
			entry = &g_nl_sentinel;
		} else {
			entry = find_glyph_fb(cp, si);
			if (entry) {
				float gks = (entry->size == si) ? ks : size_scale(entry->size, req);
				float gk = (entry->size == si) ? k : glyph_scale(entry->size, req);
				int pen_i = (int)floorf(cur_f + 0.5f);
				if (entry->w > 0 && entry->h > 0) {
					int dx = pen_i + (int)floorf((float)entry->xoff * gk * gs + 0.5f);
					int dy = p1_line_top + (int)floorf((float)entry->yoff * gk * gs + 0.5f);
					int sw = (int)floorf((float)entry->w * gk * gs + 0.5f);
					int sh = (int)floorf((float)entry->h * gk * gs + 0.5f);
					if (sw < 1) sw = 1;
					if (sh < 1) sh = 1;
					if (dx < min_left) min_left = dx;
					if (dx + sw > max_right) max_right = dx + sw;
					if (dy + sh > max_bot) max_bot = dy + sh;
				}
				cur_f += adv_of(entry) * gks * gs;
			} else {
				cur_f += miss_adv_f * gs;
			}
		}
		if (run_n == run_cap) {
			size_t ncap = run_cap * 2;
			const rf3_glyph_t **nb = (run_g == stack_g)
				? (const rf3_glyph_t **)malloc(ncap * sizeof(*nb))
				: (const rf3_glyph_t **)realloc(run_g, ncap * sizeof(*nb));
			if (!nb) {
				if (run_g != stack_g) free(run_g);
				return;
			}
			if (run_g == stack_g) memcpy(nb, stack_g, run_n * sizeof(*nb));
			run_g = nb;
			run_cap = ncap;
		}
		run_g[run_n++] = entry;
	}
	{
		int ci = (int)floorf(cur_f + 0.5f);
		if (ci > maxw) maxw = ci;
	}

	int x_shift = min_left < 0 ? -min_left : 0;
	if (lines == 1 && ls == 0.0f)
		lh = ((float)line_height_idx(si) * ks) / g_scale;
	float layout_h = lh * (float)lines + ls * (float)(ls > 0.0f ? lines : lines - 1);
	float device_height = ceilf(layout_h * gs);
	if (!isfinite(device_height) || device_height < 1.0f || device_height >= (float)INT_MAX) {
		if (run_g != stack_g) free(run_g);
		return;
	}
	int bw = (maxw > 0 ? maxw : 1) + x_shift;
	if (max_right + x_shift > bw) bw = max_right + x_shift;
	int bh = lines == 1 && ls == 0.0f ? (int)ceilf((float)line_height_idx(si) * ks) : (int)device_height;
	if (max_bot > bh) bh = max_bot;
	if ((size_t)bw > SIZE_MAX / 4 / (size_t)bh) {
		if (run_g != stack_g) free(run_g);
		return;
	}
	uint8_t *buf;
	size_t npix = (size_t)bw * (size_t)bh;
	if (g_sizes[si].stroke == 0) {
		/* For unstroked glyphs (all pixels white RGB=255), pre-fill with (255,255,255,0)
		 * via 32-bit word writes so GPU filtering never blends black fringes into edges. */
		buf = (uint8_t *)malloc(npix * 4u);
		if (!buf) {
			if (run_g != stack_g) free(run_g);
			return;
		}
		uint32_t *p32 = (uint32_t *)buf;
		for (size_t i = 0; i < npix; i++)
			p32[i] = 0x00ffffffu;
	} else {
		buf = (uint8_t *)calloc(npix, 4u);
		if (!buf) {
			if (run_g != stack_g) free(run_g);
			return;
		}
	}

	/* Pass 2: blit cached glyph cells (1:1 exact copy OR area-box / bilinear premultiplied resample!) */
	float pen_f = 0.0f;
	int line_top = 0, line_index = 0;
	for (size_t ri = 0; ri < run_n; ri++) {
		const rf3_glyph_t *g = run_g[ri];
		if (g == &g_nl_sentinel) {
			pen_f = 0.0f;
			line_index++;
			line_top = (int)floorf((float)line_index * (lh + ls) * gs + 0.5f);
			continue;
		}
		if (!g) {
			pen_f += miss_adv_f * gs;
			continue;
		}
		float gks = (g->size == si) ? ks : size_scale(g->size, req);
		float gk = (g->size == si) ? k : glyph_scale(g->size, req);
		int pen_i = (int)floorf(pen_f + 0.5f);
		if (g->w > 0 && g->h > 0) {
			int dx = pen_i + x_shift + (int)floorf((float)g->xoff * gk * gs + 0.5f);
			int dy = line_top + (int)floorf((float)g->yoff * gk * gs + 0.5f);
			int sw = (int)floorf((float)g->w * gk * gs + 0.5f);
			int sh = (int)floorf((float)g->h * gk * gs + 0.5f);
			if (sw < 1) sw = 1;
			if (sh < 1) sh = 1;

			if (sw == g->w && sh == g->h) {
				/* Exact 1:1 native baked bitmap copy with pre-clipped spans & hoisted bpp check! */
				int y0 = 0, y1 = sh;
				if (dy < 0) y0 = -dy;
				if (g->y + y0 < 0) y0 = -g->y;
				if (dy + y1 > bh) y1 = bh - dy;
				if (g->y + y1 > g_atlas_h) y1 = g_atlas_h - g->y;
				int x0 = 0, x1 = sw;
				if (dx < 0) x0 = -dx;
				if (g->x + x0 < 0) x0 = -g->x;
				if (dx + x1 > bw) x1 = bw - dx;
				if (g->x + x1 > g_atlas_w) x1 = g_atlas_w - g->x;
				if (x0 < x1 && y0 < y1) {
					if (g_atlas_bpp == 1) {
						for (int y = y0; y < y1; y++) {
							const uint8_t *src_row = &g_atlas_px[(size_t)(g->y + y) * (size_t)g_atlas_w + (size_t)g->x];
							uint8_t *dst_row = &buf[((size_t)(dy + y) * (size_t)bw + (size_t)dx) * 4u];
							for (int x = x0; x < x1; x++) {
								uint8_t la = src_row[x];
								uint32_t a = (uint32_t)((la & 0x0fu) * 17u);
								if (a) blend_glyph_px(dst_row + (size_t)x * 4u, (uint8_t)((la >> 4) * 17u), a);
							}
						}
					} else {
						for (int y = y0; y < y1; y++) {
							const uint8_t *src_row = &g_atlas_px[((size_t)(g->y + y) * (size_t)g_atlas_w + (size_t)g->x) * 4u];
							uint8_t *dst_row = &buf[((size_t)(dy + y) * (size_t)bw + (size_t)dx) * 4u];
							for (int x = x0; x < x1; x++) {
								const uint8_t *sp = src_row + (size_t)x * 4u;
								if (sp[3]) blend_glyph_px(dst_row + (size_t)x * 4u, sp[0], sp[3]);
							}
						}
					}
				}
			} else if (sw <= g->w && sh <= g->h) {
				/* True 2D premultiplied area-box downsampling with hoisted X span tables! */
				float scale_x = (float)g->w / (float)sw;
				float scale_y = (float)g->h / (float)sh;
				float inv_area = 1.0f / (scale_x * scale_y);
				int x0 = dx < 0 ? -dx : 0;
				int x1 = dx + sw > bw ? bw - dx : sw;
				int y0 = dy < 0 ? -dy : 0;
				int y1 = dy + sh > bh ? bh - dy : sh;
				if (x0 < x1 && y0 < y1) {
					int h_ix0[128], h_ix1[128];
					float h_sx0[128], h_sx1[128];
					int use_hoist = (sw <= 128);
					if (use_hoist) {
						for (int x = x0; x < x1; x++) {
							float sx0 = (float)x * scale_x;
							float sx1 = (float)(x + 1) * scale_x;
							int ix0 = (int)floorf(sx0);
							int ix1 = (int)ceilf(sx1) - 1;
							if (ix0 < 0) ix0 = 0;
							if (ix1 >= g->w) ix1 = g->w - 1;
							h_sx0[x] = sx0; h_sx1[x] = sx1;
							h_ix0[x] = ix0; h_ix1[x] = ix1;
						}
					}
					for (int y = y0; y < y1; y++) {
						float sy0 = (float)y * scale_y;
						float sy1 = (float)(y + 1) * scale_y;
						int iy0 = (int)floorf(sy0);
						int iy1 = (int)ceilf(sy1) - 1;
						if (iy0 < 0) iy0 = 0;
						if (iy1 >= g->h) iy1 = g->h - 1;
						uint8_t *dst_row = &buf[(size_t)(dy + y) * (size_t)bw * 4u];
						for (int x = x0; x < x1; x++) {
							float sx0, sx1;
							int ix0, ix1;
							if (use_hoist) {
								sx0 = h_sx0[x]; sx1 = h_sx1[x];
								ix0 = h_ix0[x]; ix1 = h_ix1[x];
							} else {
								sx0 = (float)x * scale_x;
								sx1 = (float)(x + 1) * scale_x;
								ix0 = (int)floorf(sx0);
								ix1 = (int)ceilf(sx1) - 1;
								if (ix0 < 0) ix0 = 0;
								if (ix1 >= g->w) ix1 = g->w - 1;
							}
							float sum_a = 0.0f, sum_la = 0.0f;
							for (int iy = iy0; iy <= iy1; iy++) {
								float oy0 = (float)iy > sy0 ? (float)iy : sy0;
								float oy1 = (float)(iy + 1) < sy1 ? (float)(iy + 1) : sy1;
								float wy = oy1 - oy0;
								if (wy <= 0.0f) continue;
								int ay = g->y + iy;
								if (ay < 0 || ay >= g_atlas_h) continue;
								for (int ix = ix0; ix <= ix1; ix++) {
									float ox0 = (float)ix > sx0 ? (float)ix : sx0;
									float ox1 = (float)(ix + 1) < sx1 ? (float)(ix + 1) : sx1;
									float w = (ox1 - ox0) * wy;
									if (w <= 0.0f) continue;
									int ax = g->x + ix;
									if (ax < 0 || ax >= g_atlas_w) continue;
									float sl, sa;
									read_atlas_la(ax, ay, &sl, &sa);
									sum_a += sa * w;
									sum_la += sl * sa * w;
								}
							}
							float fa = sum_a * inv_area;
							if (fa < 1.0f) continue;
							float fl = sum_a > 0.001f ? (sum_la / sum_a) : 255.0f;
							uint32_t ia = (uint32_t)(fa + 0.5f);
							if (ia > 255u) ia = 255u;
							uint32_t il = (uint32_t)(fl + 0.5f);
							if (il > 255u) il = 255u;
							blend_glyph_px(dst_row + (size_t)(dx + x) * 4u, (uint8_t)il, ia);
						}
					}
				}
			} else {
				/* Smooth 2D premultiplied bilinear interpolation with hoisted X coordinates! */
				float scale_x = (float)g->w / (float)sw;
				float scale_y = (float)g->h / (float)sh;
				int x0 = dx < 0 ? -dx : 0;
				int x1 = dx + sw > bw ? bw - dx : sw;
				int y0 = dy < 0 ? -dy : 0;
				int y1 = dy + sh > bh ? bh - dy : sh;
				if (x0 < x1 && y0 < y1) {
					int h_ax0[128], h_ax1[128];
					float h_wx0[128], h_wx1[128];
					int use_hoist = (sw <= 128);
					if (use_hoist) {
						for (int x = x0; x < x1; x++) {
							float fx = ((float)x + 0.5f) * scale_x - 0.5f;
							int ix0 = (int)floorf(fx);
							int ix1 = ix0 + 1;
							float wx1 = fx - (float)ix0;
							if (ix0 < 0) ix0 = 0;
							if (ix0 >= g->w) ix0 = g->w - 1;
							if (ix1 < 0) ix1 = 0;
							if (ix1 >= g->w) ix1 = g->w - 1;
							h_ax0[x] = g->x + ix0;
							h_ax1[x] = g->x + ix1;
							h_wx1[x] = wx1;
							h_wx0[x] = 1.0f - wx1;
						}
					}
					for (int y = y0; y < y1; y++) {
						float fy = ((float)y + 0.5f) * scale_y - 0.5f;
						int iy0 = (int)floorf(fy);
						int iy1 = iy0 + 1;
						float wy1 = fy - (float)iy0;
						float wy0 = 1.0f - wy1;
						if (iy0 < 0) iy0 = 0;
						if (iy0 >= g->h) iy0 = g->h - 1;
						if (iy1 < 0) iy1 = 0;
						if (iy1 >= g->h) iy1 = g->h - 1;
						int ay0 = g->y + iy0, ay1 = g->y + iy1;
						if (ay0 < 0 || ay0 >= g_atlas_h || ay1 < 0 || ay1 >= g_atlas_h) continue;
						uint8_t *dst_row = &buf[(size_t)(dy + y) * (size_t)bw * 4u];
						for (int x = x0; x < x1; x++) {
							int ax0, ax1;
							float wx0, wx1;
							if (use_hoist) {
								ax0 = h_ax0[x]; ax1 = h_ax1[x];
								wx0 = h_wx0[x]; wx1 = h_wx1[x];
							} else {
								float fx = ((float)x + 0.5f) * scale_x - 0.5f;
								int ix0 = (int)floorf(fx);
								int ix1 = ix0 + 1;
								wx1 = fx - (float)ix0;
								wx0 = 1.0f - wx1;
								if (ix0 < 0) ix0 = 0;
								if (ix0 >= g->w) ix0 = g->w - 1;
								if (ix1 < 0) ix1 = 0;
								if (ix1 >= g->w) ix1 = g->w - 1;
								ax0 = g->x + ix0; ax1 = g->x + ix1;
							}
							if (ax0 < 0 || ax0 >= g_atlas_w || ax1 < 0 || ax1 >= g_atlas_w) continue;
							float l00, a00, l10, a10, l01, a01, l11, a11;
							read_atlas_la(ax0, ay0, &l00, &a00);
							read_atlas_la(ax1, ay0, &l10, &a10);
							read_atlas_la(ax0, ay1, &l01, &a01);
							read_atlas_la(ax1, ay1, &l11, &a11);
							float w00 = wx0 * wy0, w10 = wx1 * wy0, w01 = wx0 * wy1, w11 = wx1 * wy1;
							float fa = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
							if (fa < 1.0f) continue;
							float fla = l00 * a00 * w00 + l10 * a10 * w10 + l01 * a01 * w01 + l11 * a11 * w11;
							float fl = fla / fa;
							uint32_t ia = (uint32_t)(fa + 0.5f);
							if (ia > 255u) ia = 255u;
							uint32_t il = (uint32_t)(fl + 0.5f);
							if (il > 255u) il = 255u;
							blend_glyph_px(dst_row + (size_t)(dx + x) * 4u, (uint8_t)il, ia);
						}
					}
				}
			}
		}
		pen_f += adv_of(g) * gks * gs;
	}
	if (run_g != stack_g) free(run_g);
	*out_buf = buf;
	*out_w = bw;
	*out_h = bh;
}

/* M87: Raised from 48 -> 128. Character Menu + HUD display ~60-85 distinct text handles at
 * once; 48 caused 0% LRU hit rate across prepare_frame() + js_flush() (~60 mid-scene GXM
 * texture allocations and ~120 memblock map/unmap cycles per frame). MAX_TEX is 256 (M75). */
#define TEXTEX_SLOTS 256
static struct { int handle; int tex; uint32_t use; } g_tt[TEXTEX_SLOTS];
static uint32_t g_tt_use = 0;

/* Texture destruction must be DEFERRED: the renderer keeps per-texture draw ranges
 * that are only submitted in rf3r_end_frame, so destroying a texture between its
 * rf3r_quad and the end of the frame leaves a dangling pointer in the pending range
 * list -- observed as an Unhandled SIGSEGV one frame after opening the character
 * menu, whose ~60 distinct strings churn the slot pool. Textures queued here are
 * destroyed at the start of the next frame, after the previous frame was presented. */
/* M87: Raised from 128 -> 256 to match MAX_TEX=256 (M75) so a full-capacity frame can
 * never overflow g_tex_grave and leak GPU textures permanently. */
#define TEX_GRAVE_MAX 512
static int g_tex_grave[TEX_GRAVE_MAX];
static int g_tex_grave_n = 0;

static void tex_grave_push(int tex)
{
	if (tex <= 0)
		return;
	for (int i = 0; i < g_tex_grave_n; i++)
		if (g_tex_grave[i] == tex)
			return;
	if (g_tex_grave_n >= TEX_GRAVE_MAX) {
		/* Unreachable with the current 127-slot backends. If a future backend
		 * grows, leaking is safer than freeing a texture the GPU still reads. */
		rf3_log("font: deferred texture capacity exceeded; kept pending texture alive");
		return;
	}
	g_tex_grave[g_tex_grave_n++] = tex;
}

/* --- Shared 1024x1024 dynamic shelf-packed GPU text atlas (4 MiB, fits 120+ dense CJK modal strings!) ---
 * Eliminates per-string vita2d_texture allocations (40-120 sceKernelAllocMemBlock syscalls &
 * texture-bind batch breaks per frame), collapsing all same-color HUD/modal text into 1 draw! */
#define SH_ATLAS_W 1024
#define SH_ATLAS_H 1024
#define SH_MAX_H   192
#define SH_PREP_CAP 1024

static uint8_t *g_sh_rgba = NULL;
static int g_sh_tex = 0;
static uint32_t g_sh_epoch = 1;
static uint32_t g_sh_prep_gen = 1;
static int g_sh_cur_x = 0, g_sh_cur_y = 0, g_sh_shelf_h = 0, g_sh_max_y = 0;
static int g_sh_dirty_y0 = SH_ATLAS_H, g_sh_dirty_y1 = 0;
static int g_sh_prep_handles[SH_PREP_CAP];
static int g_sh_prep_n = 0;

static int sh_can_pack(int bw, int bh)
{
	return bw > 0 && bh > 0 && (bw + 1) <= SH_ATLAS_W && (bh + 1) <= SH_MAX_H;
}

static int sh_ensure_buf(void)
{
	if (!g_sh_rgba) {
		g_sh_rgba = (uint8_t *)calloc((size_t)SH_ATLAS_W * (size_t)SH_ATLAS_H, 4u);
		if (!g_sh_rgba)
			return 0;
		g_sh_dirty_y0 = SH_ATLAS_H;
		g_sh_dirty_y1 = 0;
		g_sh_max_y = 0;
	}
	return 1;
}

static int sh_pack_handle(handle_t *e)
{
	if (!e || !e->buf || !sh_can_pack(e->bw, e->bh) || !sh_ensure_buf())
		return 0;
	int pw = e->bw + 1;
	int ph = e->bh + 1;
	if (g_sh_cur_x + pw > SH_ATLAS_W) {
		g_sh_cur_x = 0;
		g_sh_cur_y += g_sh_shelf_h;
		g_sh_shelf_h = 0;
	}
	if (g_sh_cur_y + ph > SH_ATLAS_H)
		return 0;
	const size_t row_bytes = (size_t)e->bw * 4u;
	for (int r = 0; r < e->bh; r++) {
		uint8_t *dst = g_sh_rgba + ((size_t)(g_sh_cur_y + r) * (size_t)SH_ATLAS_W + (size_t)g_sh_cur_x) * 4u;
		memcpy(dst, e->buf + (size_t)r * row_bytes, row_bytes);
		memset(dst + row_bytes, 0, 4u);
	}
	memset(g_sh_rgba + ((size_t)(g_sh_cur_y + e->bh) * (size_t)SH_ATLAS_W + (size_t)g_sh_cur_x) * 4u,
	       0, (size_t)pw * 4u);
	e->sh_x = (int16_t)g_sh_cur_x;
	e->sh_y = (int16_t)g_sh_cur_y;
	e->sh_w = (int16_t)e->bw;
	e->sh_h = (int16_t)e->bh;
	e->sh_epoch = g_sh_epoch;
	if (g_sh_cur_y < g_sh_dirty_y0) g_sh_dirty_y0 = g_sh_cur_y;
	if (g_sh_cur_y + ph > g_sh_dirty_y1) g_sh_dirty_y1 = g_sh_cur_y + ph;
	if (g_sh_cur_y + ph > g_sh_max_y) g_sh_max_y = g_sh_cur_y + ph;
	g_sh_cur_x += pw;
	if (ph > g_sh_shelf_h) g_sh_shelf_h = ph;
	return 1;
}

static void sh_reset_epoch(void)
{
	g_sh_epoch++;
	if (g_sh_epoch == 0) {
		g_sh_epoch = 1;
		if (g_handles) {
			for (int i = 1; i < FONT_HANDLES; i++)
				g_handles[i].sh_epoch = 0;
		}
	}
	g_sh_cur_x = 0;
	g_sh_cur_y = 0;
	g_sh_shelf_h = 0;
	g_sh_max_y = 0;
	/* P0.1: Every packed cell overwrites its exact rect + 1px border (point-sampled), so we
	 * NEVER need a 4 MiB memset or 4 MiB ring copy on epoch reset! */
	if (g_sh_tex > 0)
		rf3r_texture_set_valid_height(g_sh_tex, 0);
	g_sh_dirty_y0 = SH_ATLAS_H;
	g_sh_dirty_y1 = 0;
}

void rf3_font_upload_dirty(void)
{
	g_sh_prep_gen++;
	if (g_sh_prep_gen == 0) {
		g_sh_prep_gen = 1;
		if (g_handles) {
			for (int i = 1; i < FONT_HANDLES; i++)
				g_handles[i].sh_prep_gen = 0;
		}
	}
	g_sh_prep_n = 0;
	if (!g_sh_rgba)
		return;
	if (!g_sh_tex) {
		g_sh_tex = rf3r_texture_create(g_sh_rgba, SH_ATLAS_W, SH_ATLAS_H, 0);
		if (g_sh_tex > 0) {
			/* P0.1: Tell renderer only [0..g_sh_max_y) is populated (not all 1024 rows!). */
			rf3r_texture_set_valid_height(g_sh_tex, g_sh_max_y);
			g_sh_dirty_y0 = SH_ATLAS_H;
			g_sh_dirty_y1 = 0;
		}
		return;
	}
	if (g_sh_dirty_y1 > g_sh_dirty_y0) {
		int y0 = g_sh_dirty_y0 < 0 ? 0 : g_sh_dirty_y0;
		int y1 = g_sh_dirty_y1 > SH_ATLAS_H ? SH_ATLAS_H : g_sh_dirty_y1;
		if (y1 > y0) {
			rf3r_texture_update_region(g_sh_tex, g_sh_rgba + (size_t)y0 * (size_t)SH_ATLAS_W * 4u, y0, y1 - y0);
		}
		g_sh_dirty_y0 = SH_ATLAS_H;
		g_sh_dirty_y1 = 0;
	}
}

void rf3_font_begin_frame(void)
{
	for (int i = 0; i < g_tex_grave_n; i++)
		rf3r_texture_destroy(g_tex_grave[i]);
	g_tex_grave_n = 0;
	g_sh_prep_gen++;
	if (g_sh_prep_gen == 0) {
		g_sh_prep_gen = 1;
		if (g_handles) {
			for (int i = 1; i < FONT_HANDLES; i++)
				g_handles[i].sh_prep_gen = 0;
		}
	}
	g_sh_prep_n = 0;
}

static int text_tex_for(int handle, uint8_t *buf, int bw, int bh)
{
	if (handle <= 0)
		return rf3r_texture_create(buf, bw, bh, 0); /* uncached one-shot, queued to the grave below */
	if (g_handles && handle < FONT_HANDLES) {
		int hs = g_handles[handle].tt_slot - 1;
		if (hs >= 0 && hs < TEXTEX_SLOTS && g_tt[hs].handle == handle && g_tt[hs].tex) {
			g_tt[hs].use = ++g_tt_use;
			return g_tt[hs].tex;
		}
	}
	int slot = -1;
	for (int i = 0; i < TEXTEX_SLOTS; i++)
		if (!g_tt[i].tex) { slot = i; break; }
	if (slot < 0) {
		uint32_t oldest = 0xffffffffu;
		for (int i = 0; i < TEXTEX_SLOTS; i++)
			if (g_tt[i].use < oldest) { oldest = g_tt[i].use; slot = i; }
	}
	int tex = rf3r_texture_create(buf, bw, bh, 0);
	if (!tex)
		return 0; /* keep the victim live AND cached if allocation failed */
	int victim_h = g_tt[slot].handle;
	if (victim_h > 0 && victim_h < FONT_HANDLES && g_handles && g_handles[victim_h].tt_slot == slot + 1)
		g_handles[victim_h].tt_slot = 0;
	tex_grave_push(g_tt[slot].tex);
	g_tt[slot].handle = handle;
	g_tt[slot].tex = tex;
	g_tt[slot].use = ++g_tt_use;
	if (g_handles && handle < FONT_HANDLES)
		g_handles[handle].tt_slot = slot + 1;
	return tex;
}

static void text_tex_drop(int handle)
{
	if (g_handles && handle > 0 && handle < FONT_HANDLES) {
		int hs = g_handles[handle].tt_slot - 1;
		g_handles[handle].tt_slot = 0;
		if (hs >= 0 && hs < TEXTEX_SLOTS && g_tt[hs].handle == handle && g_tt[hs].tex) {
			tex_grave_push(g_tt[hs].tex);
			g_tt[hs].tex = 0;
			g_tt[hs].handle = 0;
			return;
		}
	}
	for (int i = 0; i < TEXTEX_SLOTS; i++)
		if (g_tt[i].handle == handle && g_tt[i].tex) {
			tex_grave_push(g_tt[i].tex);
			g_tt[i].tex = 0;
			g_tt[i].handle = 0;
		}
}

static void draw_composed(float x, float y, uint8_t *buf, int bw, int bh, int handle, uint32_t color)
{
	if (!buf)
		return;
	float gs = g_scale > 0.0001f ? g_scale : 1.0f;
	int tex = text_tex_for(handle, buf, bw, bh);
	if (!tex)
		return;
	float dx = floorf(x * gs + 0.5f) / gs;
	float dy = floorf(y * gs + 0.5f) / gs;
	rf3r_quad(tex, dx, dy, (float)bw / gs, (float)bh / gs, 0.0f, 0.0f, 1.0f, 1.0f, color);
	if (handle <= 0)
		tex_grave_push(tex); /* one-shot texture from the direct-draw path */
}

static void draw_run_stroke(float x, float y, const char *utf8, int px, int stroke, uint32_t color)
{
	uint8_t *buf;
	int bw, bh;
	compose_run(utf8, px, stroke, 0.0f, &buf, &bw, &bh);
	if (!buf)
		return;
	draw_composed(x, y, buf, bw, bh, -1, color);
	free(buf);
}

float rf3_text_draw(float x, float y, const char *utf8, int px, uint32_t color)
{
	if (!g_init || !utf8)
		return 0.0f;
	draw_run_stroke(x, y, utf8, px, 0, color);
	return rf3_text_measure(utf8, px);
}

void rf3_text_draw_stroke(float x, float y, const char *utf8, int px, int stroke, uint32_t color)
{
	if (!g_init || !utf8)
		return;
	draw_run_stroke(x, y, utf8, px, stroke, color);
}

/* --- interned handles: the HUD asks for the same strings every frame ---------------------- */

static uint32_t str_hash(const char *s, int px, int stroke, float line_spacing)
{
	uint32_t spacing_bits;
	memcpy(&spacing_bits, &line_spacing, sizeof spacing_bits);
	uint32_t h = (2166136261u ^ (uint32_t)px ^ ((uint32_t)stroke << 16) ^ spacing_bits) * 16777619u;
	while (*s) {
		h ^= (uint8_t)*s++;
		h *= 16777619u;
	}
	return h ? h : 1u;
}

int rf3_text_alloc_layout(const char *utf8, int px, int stroke, float line_spacing)
{
	if (!g_init || !utf8 || !ensure_handles())
		return 0;
	int si = size_index_stroke(px, stroke);
	line_spacing = normalize_line_spacing(line_spacing, design_line_height(px, stroke, si));
	uint32_t h = str_hash(utf8, px, stroke, line_spacing);
	if (g_ht_used > (FONT_HT_SIZE * 3) / 4)
		ht_rehash();
	uint32_t pos = h & FONT_HT_MASK;
	int first_tomb = -1;
	for (uint32_t step = 0; step < FONT_HT_SIZE; step++) {
		int16_t idx = g_ht[pos];
		if (idx == 0) break;
		if (idx < 0) {
			if (first_tomb < 0) first_tomb = (int)pos;
		} else {
			handle_t *e = &g_handles[idx];
			if (e->used && e->hash == h && e->px == px && e->stroke == stroke &&
			    e->line_spacing == line_spacing && strcmp(e->s ? e->s : "", utf8) == 0) {
				e->refs++;
				return idx;
			}
		}
		pos = (pos + 1u) & FONT_HT_MASK;
	}
	if (g_free_top <= 0)
		return 0;
	int free_slot = g_free_stk[g_free_top - 1];
	handle_t *e = &g_handles[free_slot];
	free(e->s);
	size_t n = strlen(utf8);
	e->s = (char *)malloc(n + 1);
	if (!e->s)
		return 0;
	g_free_top--;
	memcpy(e->s, utf8, n + 1);
	e->used = 1;
	e->refs = 1;
	e->px = px;
	e->stroke = stroke;
	e->line_spacing = line_spacing;
	e->hash = h;
	text_layout_t layout = layout_text(e->s, px, stroke, line_spacing);
	e->w = layout.w;
	e->h = layout.h;
	if (first_tomb >= 0) {
		g_ht[first_tomb] = (int16_t)free_slot;
	} else {
		g_ht[pos] = (int16_t)free_slot;
		g_ht_used++;
	}
	return free_slot;
}

int rf3_text_alloc_stroke(const char *utf8, int px, int stroke)
{
	return rf3_text_alloc_layout(utf8, px, stroke, 0.0f);
}

int rf3_text_alloc(const char *utf8, int px) { return rf3_text_alloc_layout(utf8, px, 0, 0.0f); }

void rf3_text_free(int handle)
{
	if (!g_handles || handle <= 0 || handle >= FONT_HANDLES)
		return;
	handle_t *e = &g_handles[handle];
	if (!e->used)
		return;
	if (--e->refs > 0)
		return;
	if (g_handles) {
		uint32_t pos = e->hash & FONT_HT_MASK;
		for (uint32_t step = 0; step < FONT_HT_SIZE; step++) {
			int16_t idx = g_ht[pos];
			if (idx == 0) break;
			if (idx == handle) {
				g_ht[pos] = -1; /* tombstone */
				break;
			}
			pos = (pos + 1u) & FONT_HT_MASK;
		}
	}
	text_tex_drop(handle);
	free(e->s);
	e->s = NULL;
	free(e->buf);
	e->buf = NULL;
	e->bw = e->bh = 0;
	e->sh_x = e->sh_y = e->sh_w = e->sh_h = 0;
	e->sh_epoch = 0;
	e->sh_prep_gen = 0;
	e->used = 0;
	if (g_free_top < FONT_HANDLES)
		g_free_stk[g_free_top++] = (int16_t)handle;
}

static handle_t *get_handle(int handle)
{
	if (!g_handles || handle <= 0 || handle >= FONT_HANDLES)
		return NULL;
	handle_t *e = &g_handles[handle];
	return e->used ? e : NULL;
}

float rf3_text_width(int handle)
{
	handle_t *e = get_handle(handle);
	return e ? e->w : 0.0f;
}

float rf3_text_height(int handle)
{
	handle_t *e = get_handle(handle);
	return e ? e->h : 0.0f;
}

void rf3_text_prepare_handle(int handle)
{
	if (!g_init || handle <= 0)
		return;
	handle_t *e = get_handle(handle);
	if (!e || !e->s)
		return;
	/* Record handle in current frame's prepare set so an epoch reset re-packs all active strings. */
	if (e->sh_prep_gen != g_sh_prep_gen) {
		e->sh_prep_gen = g_sh_prep_gen;
		if (g_sh_prep_n < SH_PREP_CAP)
			g_sh_prep_handles[g_sh_prep_n++] = handle;
	}
	/* Fast O(1) cache hit in shared dynamic GPU text atlas! */
	if (e->sh_epoch == g_sh_epoch && e->sh_w > 0)
		return;
	if (!e->buf) {
		compose_run(e->s, e->px, e->stroke, e->line_spacing, &e->buf, &e->bw, &e->bh);
		if (!e->buf)
			return;
	}
	if (sh_can_pack(e->bw, e->bh)) {
		if (sh_pack_handle(e))
			return;
		/* Shared shelf filled up: start a clean epoch and re-pack this frame's active strings. */
		sh_reset_epoch();
		for (int i = 0; i < g_sh_prep_n; i++) {
			int ph = g_sh_prep_handles[i];
			if (ph == handle) continue;
			handle_t *pe = get_handle(ph);
			if (pe && pe->buf && sh_can_pack(pe->bw, pe->bh) && pe->sh_epoch != g_sh_epoch) {
				if (!sh_pack_handle(pe))
					(void)text_tex_for(ph, pe->buf, pe->bw, pe->bh);
			}
		}
		if (sh_pack_handle(e))
			return;
	}
	/* Legacy per-handle fallback for oversized strings (>1023px wide or >255px tall) or overflow. */
	int hs = e->tt_slot - 1;
	if (hs >= 0 && hs < TEXTEX_SLOTS && g_tt[hs].handle == handle && g_tt[hs].tex) {
		g_tt[hs].use = ++g_tt_use;
		return;
	}
	(void)text_tex_for(handle, e->buf, e->bw, e->bh);
}

void rf3_text_draw_handle(int handle, float x, float y, uint32_t color)
{
	handle_t *e = get_handle(handle);
	if (!e || !e->s)
		return;
	if (g_sh_tex > 0 && e->sh_epoch == g_sh_epoch && e->sh_w > 0) {
		float gs = g_scale > 0.0001f ? g_scale : 1.0f;
		float dx = floorf(x * gs + 0.5f) / gs;
		float dy = floorf(y * gs + 0.5f) / gs;
		float u0 = (float)e->sh_x / (float)SH_ATLAS_W;
		float v0 = (float)e->sh_y / (float)SH_ATLAS_H;
		float u1 = (float)(e->sh_x + e->sh_w) / (float)SH_ATLAS_W;
		float v1 = (float)(e->sh_y + e->sh_h) / (float)SH_ATLAS_H;
		rf3r_quad(g_sh_tex, dx, dy, (float)e->sh_w / gs, (float)e->sh_h / gs, u0, v0, u1, v1, color);
		return;
	}
	if (!e->buf) {
		compose_run(e->s, e->px, e->stroke, e->line_spacing, &e->buf, &e->bw, &e->bh);
		if (!e->buf)
			return;
	}
	draw_composed(x, y, e->buf, e->bw, e->bh, handle, color);
}
