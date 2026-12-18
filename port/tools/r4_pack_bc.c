// r4_pack_bc.c -- Multithreaded offline Rich4 PAK -> PS Vita GXM pre-swizzled BC3/BC1 (.r4t) converter.
// Compiles on Linux host: gcc -O3 -march=native -pthread -I../third_party -I../runtime r4_pack_bc.c -lm -o r4_pack_bc
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define STB_IMAGE_IMPLEMENTATION
#define STBI_NO_STDIO
#include "stb_image.h"
#include "r4_img.h"

#define R4PK_MAGIC 0x4B503452u /* "R4PK" */

typedef struct {
	uint32_t name_off;
	uint32_t name_len;
	uint32_t data_off;
	uint32_t data_size;
} r4_pak_entry_t;

static inline uint32_t next_pow2(uint32_t v)
{
	if (v <= 4u) return 4u;
	v--;
	v |= v >> 1;
	v |= v >> 2;
	v |= v >> 4;
	v |= v >> 8;
	v |= v >> 16;
	return v + 1u;
}

/* Exact PowerVR SGX543 / PS Vita GXM Morton block index (y in EVEN bits 0,2,4.., x in ODD bits 1,3,5..). */
static inline uint32_t gxm_morton_block(uint32_t x, uint32_t y, uint32_t bw, uint32_t bh)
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

/* Match r4_img.c cleanup_atlas_magenta() so offline BC3 baking eliminates chroma-key magenta halos! */
static void cleanup_atlas_magenta(uint8_t *px, int w, int h)
{
	uint32_t *p32 = (uint32_t *)px;
	size_t npx = (size_t)w * (size_t)h;
	for (size_t i = 0; i < npx; i++) {
		uint32_t v = p32[i];
		if ((v & 0x0000ff00u) <= 0x00001200u && (v >> 24) > 16u) {
			int r = (int)(v & 0xffu);
			int b = (int)((v >> 16) & 0xffu);
			if (r >= 232 && b >= 232) {
				int d = r - b;
				if (d < 0) d = -d;
				if (d <= 16)
					p32[i] = (v & 0xff000000u) | 0x00302824u;
			}
		}
	}
}

static inline int clamp_i(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

static inline uint16_t pack_rgb565(int r, int g, int b)
{
	r = clamp_i(r, 0, 255);
	g = clamp_i(g, 0, 255);
	b = clamp_i(b, 0, 255);
	uint16_t r5 = (uint16_t)((r * 31 + 127) / 255);
	uint16_t g6 = (uint16_t)((g * 63 + 127) / 255);
	uint16_t b5 = (uint16_t)((b * 31 + 127) / 255);
	return (uint16_t)((r5 << 11) | (g6 << 5) | b5);
}

static inline void unpack_rgb565(uint16_t c, int *r, int *g, int *b)
{
	int r5 = (c >> 11) & 31, g6 = (c >> 5) & 63, b5 = c & 31;
	*r = (r5 << 3) | (r5 >> 2);
	*g = (g6 << 2) | (g6 >> 4);
	*b = (b5 << 3) | (b5 >> 2);
}

/* High-quality 4-color BC1 color block encoder (PCA axis + 2-pass least-squares endpoint refinement). */
static void encode_color_block(uint8_t out[8], const uint8_t rgb[16][3])
{
	/* Check constant color fast path */
	int same = 1;
	for (int i = 1; i < 16; i++) {
		if (rgb[i][0] != rgb[0][0] || rgb[i][1] != rgb[0][1] || rgb[i][2] != rgb[0][2]) {
			same = 0;
			break;
		}
	}
	if (same) {
		uint16_t c = pack_rgb565(rgb[0][0], rgb[0][1], rgb[0][2]);
		out[0] = (uint8_t)(c & 0xff); out[1] = (uint8_t)(c >> 8);
		out[2] = out[0]; out[3] = out[1];
		out[4] = out[5] = out[6] = out[7] = 0;
		return;
	}

	/* Compute mean and bounding box */
	int mr = 0, mg = 0, mb = 0;
	int minr = 255, ming = 255, minb = 255, maxr = 0, maxg = 0, maxb = 0;
	for (int i = 0; i < 16; i++) {
		int r = rgb[i][0], g = rgb[i][1], b = rgb[i][2];
		mr += r; mg += g; mb += b;
		if (r < minr) minr = r; if (r > maxr) maxr = r;
		if (g < ming) ming = g; if (g > maxg) maxg = g;
		if (b < minb) minb = b; if (b > maxb) maxb = b;
	}
	float fm_r = mr * (1.0f / 16.0f);
	float fm_g = mg * (1.0f / 16.0f);
	float fm_b = mb * (1.0f / 16.0f);

	/* Covariance matrix + 4 power iterations for principal axis */
	float cov[6] = { 0 };
	for (int i = 0; i < 16; i++) {
		float dr = (float)rgb[i][0] - fm_r;
		float dg = (float)rgb[i][1] - fm_g;
		float db = (float)rgb[i][2] - fm_b;
		cov[0] += dr * dr; cov[1] += dr * dg; cov[2] += dr * db;
		cov[3] += dg * dg; cov[4] += dg * db; cov[5] += db * db;
	}
	float ax = (float)(maxr - minr), ay = (float)(maxg - ming), az = (float)(maxb - minb);
	for (int it = 0; it < 4; it++) {
		float nx = cov[0] * ax + cov[1] * ay + cov[2] * az;
		float ny = cov[1] * ax + cov[3] * ay + cov[4] * az;
		float nz = cov[2] * ax + cov[4] * ay + cov[5] * az;
		float m = fabsf(nx);
		if (fabsf(ny) > m) m = fabsf(ny);
		if (fabsf(nz) > m) m = fabsf(nz);
		if (m < 1e-6f) break;
		float inv = 1.0f / m;
		ax = nx * inv; ay = ny * inv; az = nz * inv;
	}

	/* Project onto principal axis to pick initial endpoints */
	float mind = 1e30f, maxd = -1e30f;
	int imin = 0, imax = 0;
	for (int i = 0; i < 16; i++) {
		float d = (float)rgb[i][0] * ax + (float)rgb[i][1] * ay + (float)rgb[i][2] * az;
		if (d < mind) { mind = d; imin = i; }
		if (d > maxd) { maxd = d; imax = i; }
	}
	uint16_t c0 = pack_rgb565(rgb[imax][0], rgb[imax][1], rgb[imax][2]);
	uint16_t c1 = pack_rgb565(rgb[imin][0], rgb[imin][1], rgb[imin][2]);
	if (c0 < c1) { uint16_t t = c0; c0 = c1; c1 = t; }

	/* Perceptual weights (green slightly prioritized, matching human vision) */
	uint32_t best_mask = 0;
	uint16_t best_c0 = c0, best_c1 = c1;
	uint64_t best_err = UINT64_MAX;

	for (int pass = 0; pass < 3; pass++) {
		if (c0 < c1) { uint16_t t = c0; c0 = c1; c1 = t; }
		int p[4][3];
		unpack_rgb565(c0, &p[0][0], &p[0][1], &p[0][2]);
		unpack_rgb565(c1, &p[1][0], &p[1][1], &p[1][2]);
		for (int k = 0; k < 3; k++) {
			p[2][k] = (2 * p[0][k] + p[1][k] + 1) / 3;
			p[3][k] = (p[0][k] + 2 * p[1][k] + 1) / 3;
		}
		uint32_t mask = 0;
		uint64_t err = 0;
		/* Match each pixel to closest of 4 interpolated colors (index mapping: 0=c0, 1=c1, 2=2/3c0+1/3c1, 3=1/3c0+2/3c1) */
		static const float w0_tbl[4] = { 1.0f, 0.0f, 2.0f / 3.0f, 1.0f / 3.0f };
		float aa = 0, ab = 0, bb = 0;
		float ar = 0, ag = 0, abl = 0, br = 0, bg = 0, bbl = 0;
		for (int i = 0; i < 16; i++) {
			int r = rgb[i][0], g = rgb[i][1], b = rgb[i][2];
			int bi = 0;
			int be = 0x7fffffff;
			for (int k = 0; k < 4; k++) {
				int dr = r - p[k][0], dg = g - p[k][1], db = b - p[k][2];
				int e = dr * dr * 3 + dg * dg * 4 + db * db * 2;
				if (e < be) { be = e; bi = k; }
			}
			mask |= ((uint32_t)bi << (i * 2));
			err += (uint64_t)be;
			float w0 = w0_tbl[bi], w1 = 1.0f - w0;
			aa += w0 * w0; ab += w0 * w1; bb += w1 * w1;
			ar += w0 * r; ag += w0 * g; abl += w0 * b;
			br += w1 * r; bg += w1 * g; bbl += w1 * b;
		}
		if (err < best_err) {
			best_err = err;
			best_c0 = c0;
			best_c1 = c1;
			best_mask = mask;
		}
		if (pass == 2 || err == 0) break;
		/* Least-squares solve for refined endpoints (c0, c1) */
		float det = aa * bb - ab * ab;
		if (fabsf(det) < 1e-4f) break;
		float inv = 1.0f / det;
		int nr0 = (int)lrintf((bb * ar - ab * br) * inv);
		int ng0 = (int)lrintf((bb * ag - ab * bg) * inv);
		int nb0 = (int)lrintf((bb * abl - ab * bbl) * inv);
		int nr1 = (int)lrintf((aa * br - ab * ar) * inv);
		int ng1 = (int)lrintf((aa * bg - ab * ag) * inv);
		int nb1 = (int)lrintf((aa * bbl - ab * abl) * inv);
		uint16_t nc0 = pack_rgb565(nr0, ng0, nb0);
		uint16_t nc1 = pack_rgb565(nr1, ng1, nb1);
		if (nc0 < nc1) { uint16_t t = nc0; nc0 = nc1; nc1 = t; }
		if (nc0 == c0 && nc1 == c1) break;
		c0 = nc0; c1 = nc1;
	}

	/* Ensure 4-color mode (best_c0 > best_c1) when endpoints differ, or all-0 mask when equal */
	if (best_c0 == best_c1) {
		best_mask = 0;
	} else if (best_c0 < best_c1) {
		uint16_t t = best_c0; best_c0 = best_c1; best_c1 = t;
		/* Flip indices 0<->1, 2<->3 (XOR with 0x55555555) */
		best_mask ^= 0x55555555u;
	}
	out[0] = (uint8_t)(best_c0 & 0xff); out[1] = (uint8_t)(best_c0 >> 8);
	out[2] = (uint8_t)(best_c1 & 0xff); out[3] = (uint8_t)(best_c1 >> 8);
	out[4] = (uint8_t)(best_mask & 0xff);
	out[5] = (uint8_t)((best_mask >> 8) & 0xff);
	out[6] = (uint8_t)((best_mask >> 16) & 0xff);
	out[7] = (uint8_t)((best_mask >> 24) & 0xff);
}

/* High-quality BC3 alpha block encoder: evaluates BOTH 8-alpha (a0 > a1) and 6-alpha (a0 <= a1, exact 0 & 255)! */
static void encode_alpha_block(uint8_t out[8], const uint8_t a[16])
{
	int amin = 255, amax = 0;
	int amin_nz = 255, amax_n255 = 0;
	int has_0 = 0, has_255 = 0;
	for (int i = 0; i < 16; i++) {
		int v = a[i];
		if (v < amin) amin = v;
		if (v > amax) amax = v;
		if (v == 0) has_0 = 1;
		else if (v == 255) has_255 = 1;
		else {
			if (v < amin_nz) amin_nz = v;
			if (v > amax_n255) amax_n255 = v;
		}
	}
	if (amin == amax) {
		out[0] = (uint8_t)amin; out[1] = (uint8_t)amin;
		out[2] = out[3] = out[4] = out[5] = out[6] = out[7] = 0;
		return;
	}

	/* Candidate A: 8-alpha mode (a0 = amax > a1 = amin) */
	uint8_t pal8[8];
	pal8[0] = (uint8_t)amax; pal8[1] = (uint8_t)amin;
	for (int k = 0; k < 6; k++)
		pal8[2 + k] = (uint8_t)(((6 - k) * amax + (1 + k) * amin + 3) / 7);
	uint64_t bits8 = 0;
	uint32_t err8 = 0;
	for (int i = 0; i < 16; i++) {
		int v = a[i], bi = 0, be = 0x7fffffff;
		for (int k = 0; k < 8; k++) {
			int d = v - pal8[k];
			int e = d * d;
			if (e < be) { be = e; bi = k; }
		}
		err8 += (uint32_t)be;
		bits8 |= ((uint64_t)bi << (i * 3));
	}

	/* Candidate B: 6-alpha mode (a0 <= a1, exact 0 at idx 6 and exact 255 at idx 7!) */
	uint8_t best_a0 = (uint8_t)amax, best_a1 = (uint8_t)amin;
	uint64_t best_bits = bits8;
	if ((has_0 || has_255) && err8 > 0) {
		int b0 = (amin_nz <= amax_n255) ? amin_nz : amin;
		int b1 = (amin_nz <= amax_n255) ? amax_n255 : amax;
		if (b0 > b1) { int t = b0; b0 = b1; b1 = t; }
		uint8_t pal6[8];
		pal6[0] = (uint8_t)b0; pal6[1] = (uint8_t)b1;
		for (int k = 0; k < 4; k++)
			pal6[2 + k] = (uint8_t)(((4 - k) * b0 + (1 + k) * b1 + 2) / 5);
		pal6[6] = 0; pal6[7] = 255;
		uint64_t bits6 = 0;
		uint32_t err6 = 0;
		for (int i = 0; i < 16; i++) {
			int v = a[i], bi = 0, be = 0x7fffffff;
			for (int k = 0; k < 8; k++) {
				int d = v - pal6[k];
				int e = d * d;
				if (e < be) { be = e; bi = k; }
			}
			err6 += (uint32_t)be;
			bits6 |= ((uint64_t)bi << (i * 3));
		}
		if (err6 < err8) {
			best_a0 = (uint8_t)b0;
			best_a1 = (uint8_t)b1;
			best_bits = bits6;
		}
	}

	out[0] = best_a0;
	out[1] = best_a1;
	for (int k = 0; k < 6; k++)
		out[2 + k] = (uint8_t)((best_bits >> (k * 8)) & 0xffu);
}

/* Fast standard LZ4 block compressor matching r4_lz4_decompress() in r4_img.c (zero external deps!). */
static size_t lz4_block_compress(const uint8_t *src, size_t src_len, uint8_t *dst, size_t dst_cap)
{
	if (src_len == 0 || dst_cap < 16) return 0;
	enum { HASH_BITS = 14, HASH_SZ = 1 << HASH_BITS };
	int32_t htab[HASH_SZ];
	memset(htab, -1, sizeof htab);

	const uint8_t *ip = src;
	const uint8_t *anchor = src;
	const uint8_t *iend = src + src_len;
	const uint8_t *mflimit = (src_len >= 12) ? (iend - 12) : src;
	const uint8_t *matchlimit = (src_len >= 5) ? (iend - 5) : src;
	uint8_t *op = dst;
	uint8_t *oend = dst + dst_cap;

	if (src_len >= 13) {
		ip++;
		for (;;) {
			const uint8_t *ref = NULL;
			uint32_t dist = 0;
			/* Find next match */
			size_t step = 1;
			size_t search_miss = 1 << 6;
			while (ip < mflimit) {
				uint32_t v;
				memcpy(&v, ip, 4);
				uint32_t h = (v * 2654435761u) >> (32 - HASH_BITS);
				int32_t prev = htab[h];
				htab[h] = (int32_t)(ip - src);
				if (prev >= 0) {
					uint32_t d = (uint32_t)((ip - src) - prev);
					if (d > 0 && d <= 65535u) {
						uint32_t rv;
						memcpy(&rv, src + prev, 4);
						if (rv == v) {
							ref = src + prev;
							dist = d;
							break;
						}
					}
				}
				ip += step;
				step = (++search_miss) >> 6;
			}
			if (!ref) break;

			/* Extend backwards if possible */
			while (ip > anchor && ref > src && ip[-1] == ref[-1]) {
				ip--; ref--;
			}

			/* Emit literal + match token */
			size_t lit_len = (size_t)(ip - anchor);
			const uint8_t *ip_m = ip + 4;
			const uint8_t *ref_m = ref + 4;
			while (ip_m < matchlimit && *ip_m == *ref_m) {
				ip_m++; ref_m++;
			}
			size_t match_len = (size_t)(ip_m - ip) - 4u;

			/* Bounds check */
			size_t need = 1u + (lit_len / 255u + 1u) + lit_len + 2u + (match_len / 255u + 1u);
			if (op + need >= oend) return 0;

			uint8_t *tok = op++;
			size_t lit_tok = lit_len >= 15u ? 15u : lit_len;
			size_t mat_tok = match_len >= 15u ? 15u : match_len;
			*tok = (uint8_t)((lit_tok << 4) | mat_tok);
			if (lit_len >= 15u) {
				size_t rem = lit_len - 15u;
				while (rem >= 255u) { *op++ = 255; rem -= 255u; }
				*op++ = (uint8_t)rem;
			}
			if (lit_len > 0) {
				memcpy(op, anchor, lit_len);
				op += lit_len;
			}
			*op++ = (uint8_t)(dist & 0xffu);
			*op++ = (uint8_t)((dist >> 8) & 0xffu);
			if (match_len >= 15u) {
				size_t rem = match_len - 15u;
				while (rem >= 255u) { *op++ = 255; rem -= 255u; }
				*op++ = (uint8_t)rem;
			}

			ip = ip_m;
			anchor = ip;
			if (ip >= mflimit) break;
			/* Update hash for ip-2 */
			uint32_t v2;
			memcpy(&v2, ip - 2, 4);
			htab[(v2 * 2654435761u) >> (32 - HASH_BITS)] = (int32_t)((ip - 2) - src);
		}
	}

	/* Emit trailing literals */
	size_t last_lit = (size_t)(iend - anchor);
	size_t need = 1u + (last_lit / 255u + 1u) + last_lit;
	if (op + need > oend) return 0;
	if (last_lit >= 15u) {
		*op++ = 0xF0u;
		size_t rem = last_lit - 15u;
		while (rem >= 255u) { *op++ = 255; rem -= 255u; }
		*op++ = (uint8_t)rem;
	} else {
		*op++ = (uint8_t)(last_lit << 4);
	}
	if (last_lit > 0) {
		memcpy(op, anchor, last_lit);
		op += last_lit;
	}
	return (size_t)(op - dst);
}

static int verify_lz4(const uint8_t *src, size_t src_len, const uint8_t *expect, size_t dst_len)
{
	uint8_t *tmp = (uint8_t *)malloc(dst_len);
	if (!tmp) return 0;
	const uint8_t *ip = src, *iend = src + src_len;
	uint8_t *op = tmp, *oend = tmp + dst_len;
	int ok = 1;
	while (ip < iend) {
		unsigned int tok = *ip++;
		size_t ll = tok >> 4;
		if (ll == 15u) { unsigned int s; do { if (ip >= iend) { ok = 0; break; } s = *ip++; ll += s; } while (s == 255u); }
		if (!ok || ip + ll > iend || op + ll > oend) { ok = 0; break; }
		if (ll) { memcpy(op, ip, ll); ip += ll; op += ll; }
		if (ip >= iend) break;
		if (ip + 2 > iend) { ok = 0; break; }
		size_t off = (size_t)ip[0] | ((size_t)ip[1] << 8); ip += 2;
		if (off == 0 || off > (size_t)(op - tmp)) { ok = 0; break; }
		size_t ml = (tok & 15u) + 4u;
		if (ml == 19u) { unsigned int s; do { if (ip >= iend) { ok = 0; break; } s = *ip++; ml += s; } while (s == 255u); }
		if (!ok || op + ml > oend) { ok = 0; break; }
		const uint8_t *ref = op - off;
		while (ml--) *op++ = *ref++;
	}
	if (ok && (op != oend || memcmp(tmp, expect, dst_len) != 0)) ok = 0;
	free(tmp);
	return ok;
}

static int should_convert_path(const char *name)
{
	size_t n = strlen(name);
	if (n < 5 || strcmp(name + n - 4, ".png") != 0) return 0;
	/* Keep lossless UI skins, HUD Panel sheets s_000..s_003, character faces, and HUD stopwatch! */
	if (strncmp(name, "hd_ui/", 6) == 0) return 0;
	if (strncmp(name, "maps/remake/faces/", 18) == 0) return 0;
	if (strncmp(name, "maps/remake/rt/clock-", 21) == 0) return 0;
	if (strcmp(name, "atlases/s_000.png") == 0 || strcmp(name, "atlases/s_001.png") == 0 ||
	    strcmp(name, "atlases/s_002.png") == 0 || strcmp(name, "atlases/s_003.png") == 0)
		return 0;
	if (strncmp(name, "atlases/s_", 10) == 0) return 1;
	if (strncmp(name, "maps/remake/", 12) == 0) return 1;
	return 0;
}

typedef struct {
	const uint8_t *in_buf;
	const char *strings;
	const r4_pak_entry_t *ents;
	uint32_t count;
	uint8_t **out_data;
	uint32_t *out_size;
	uint8_t *out_owned;
	uint8_t *out_kind; /* 0=raw, 1=bc1, 2=bc3 */
	uint64_t *orig_vram;
	uint64_t *new_vram;
	uint32_t next_idx;
	uint32_t done_cnt;
	pthread_mutex_t mtx;
} job_ctx_t;

static void *worker_fn(void *arg)
{
	job_ctx_t *J = (job_ctx_t *)arg;
	for (;;) {
		pthread_mutex_lock(&J->mtx);
		uint32_t idx = J->next_idx++;
		pthread_mutex_unlock(&J->mtx);
		if (idx >= J->count) break;

		const r4_pak_entry_t *e = &J->ents[idx];
		char name[256];
		size_t nl = e->name_len < sizeof(name) - 1 ? e->name_len : sizeof(name) - 1;
		memcpy(name, J->strings + e->name_off, nl);
		name[nl] = '\0';

		const uint8_t *raw = J->in_buf + e->data_off;
		uint32_t rsz = e->data_size;
		J->out_data[idx] = (uint8_t *)raw;
		J->out_size[idx] = rsz;
		J->out_owned[idx] = 0;
		J->out_kind[idx] = 0;

		if (should_convert_path(name) && rsz >= 24 && raw[0] == 0x89 && raw[1] == 0x50) {
			int w = 0, h = 0, comp = 0;
			uint8_t *rgba = stbi_load_from_memory(raw, (int)rsz, &w, &h, &comp, 4);
			if (rgba && w >= 64 && h >= 64 && w <= 4096 && h <= 4096) {
				if (strncmp(name, "atlases/", 8) == 0)
					cleanup_atlas_magenta(rgba, w, h);

				int has_alpha = 0;
				size_t npx = (size_t)w * (size_t)h;
				for (size_t i = 0; i < npx; i++) {
					if (rgba[i * 4 + 3] < 255) { has_alpha = 1; break; }
				}
				uint32_t pw = next_pow2((uint32_t)w);
				uint32_t ph = next_pow2((uint32_t)h);
				if (pw <= 4096u && ph <= 4096u) {
					uint32_t bw = pw >> 2;
					uint32_t bh = ph >> 2;
					int is_bc3 = has_alpha;
					size_t bsz = is_bc3 ? 16u : 8u;
					size_t bc_bytes = (size_t)bw * (size_t)bh * bsz;
					uint8_t *swz = (uint8_t *)calloc(1, bc_bytes);
					if (swz) {
						for (uint32_t by = 0; by < bh; by++) {
							for (uint32_t bx = 0; bx < bw; bx++) {
								uint8_t blk_rgb[16][3];
								uint8_t blk_a[16];
								int sum_r = 0, sum_g = 0, sum_b = 0, sum_w = 0, max_a = 0;
								for (int ly = 0; ly < 4; ly++) {
									int sy = (int)(by * 4u) + ly;
									if (sy >= h) sy = h - 1;
									for (int lx = 0; lx < 4; lx++) {
										int sx = (int)(bx * 4u) + lx;
										if (sx >= w) sx = w - 1;
										const uint8_t *p = rgba + ((size_t)sy * (size_t)w + (size_t)sx) * 4u;
										int pi = ly * 4 + lx;
										blk_rgb[pi][0] = p[0]; blk_rgb[pi][1] = p[1]; blk_rgb[pi][2] = p[2];
										blk_a[pi] = p[3];
										if (p[3] > max_a) max_a = p[3];
										if (p[3] > 0) {
											sum_r += p[0] * p[3];
											sum_g += p[1] * p[3];
											sum_b += p[2] * p[3];
											sum_w += p[3];
										}
									}
								}
								uint32_t midx = gxm_morton_block(bx, by, bw, bh);
								uint8_t *dst_blk = swz + (size_t)midx * bsz;
								if (is_bc3) {
									if (max_a == 0) {
										memset(dst_blk, 0, 16);
									} else {
										/* Alpha-aware RGB dilation into alpha==0 pixels prevents dark sprite halos! */
										if (sum_w > 0) {
											uint8_t ar = (uint8_t)((sum_r + sum_w / 2) / sum_w);
											uint8_t ag = (uint8_t)((sum_g + sum_w / 2) / sum_w);
											uint8_t ab = (uint8_t)((sum_b + sum_w / 2) / sum_w);
											for (int pi = 0; pi < 16; pi++) {
												if (blk_a[pi] == 0) {
													blk_rgb[pi][0] = ar; blk_rgb[pi][1] = ag; blk_rgb[pi][2] = ab;
												}
											}
										}
										encode_alpha_block(dst_blk, blk_a);
										encode_color_block(dst_blk + 8, blk_rgb);
									}
								} else {
									encode_color_block(dst_blk, blk_rgb);
								}
							}
						}

						size_t lz_cap = bc_bytes + (bc_bytes / 16u) + 64u;
						uint8_t *lz = (uint8_t *)malloc(lz_cap);
						size_t lz_sz = lz ? lz4_block_compress(swz, bc_bytes, lz, lz_cap) : 0;
						int use_lz4 = (lz_sz > 0 && lz_sz + 64u < bc_bytes);
						if (use_lz4 && idx < 40) {
							if (!verify_lz4(lz, lz_sz, swz, bc_bytes)) {
								fprintf(stderr, "FATAL: LZ4 self-verify failed on %s!\n", name);
								exit(2);
							}
						}
						size_t pay_sz = use_lz4 ? lz_sz : bc_bytes;
						uint8_t *blob = (uint8_t *)malloc(sizeof(r4t_hdr_t) + pay_sz);
						if (blob) {
							r4t_hdr_t hdr;
							hdr.magic = R4TX_MAGIC;
							hdr.version = 1u;
							hdr.fmt = (uint16_t)(is_bc3 ? R4_IMG_BC3 : R4_IMG_BC1);
							hdr.w = (uint16_t)w;
							hdr.h = (uint16_t)h;
							hdr.pw = (uint16_t)pw;
							hdr.ph = (uint16_t)ph;
							hdr.raw_size = (uint32_t)bc_bytes;
							hdr.flags = use_lz4 ? R4TX_FLAG_LZ4 : 0u;
							memcpy(blob, &hdr, sizeof hdr);
							memcpy(blob + sizeof hdr, use_lz4 ? lz : swz, pay_sz);
							J->out_data[idx] = blob;
							J->out_size[idx] = (uint32_t)(sizeof hdr + pay_sz);
							J->out_owned[idx] = 1;
							J->out_kind[idx] = (uint8_t)(is_bc3 ? 2 : 1);
							J->orig_vram[idx] = (uint64_t)w * (uint64_t)h * 4u;
							J->new_vram[idx] = (uint64_t)bc_bytes;
						}
						free(lz);
						free(swz);
					}
				}
			}
			free(rgba);
		}

		pthread_mutex_lock(&J->mtx);
		J->done_cnt++;
		if ((J->done_cnt % 500u) == 0u || J->done_cnt == J->count) {
			fprintf(stderr, "\r  processed %u / %u files...", J->done_cnt, J->count);
		}
		pthread_mutex_unlock(&J->mtx);
	}
	return NULL;
}

int main(int argc, char **argv)
{
	if (argc < 3) {
		fprintf(stderr, "Usage: %s <in.pak> <out.pak> [threads]\n", argv[0]);
		return 1;
	}
	const char *in_path = argv[1];
	const char *out_path = argv[2];
	int n_threads = argc >= 4 ? atoi(argv[3]) : 4;
	if (n_threads < 1) n_threads = 1;
	if (n_threads > 16) n_threads = 16;

	FILE *fi = fopen(in_path, "rb");
	if (!fi) { perror("fopen input"); return 1; }
	fseek(fi, 0, SEEK_END);
	long fsz = ftell(fi);
	fseek(fi, 0, SEEK_SET);
	if (fsz < 16) { fprintf(stderr, "Invalid PAK\n"); fclose(fi); return 1; }
	uint8_t *in_buf = (uint8_t *)malloc((size_t)fsz);
	if (!in_buf) { fprintf(stderr, "OOM reading PAK (%ld bytes)\n", fsz); fclose(fi); return 1; }
	if (fread(in_buf, 1, (size_t)fsz, fi) != (size_t)fsz) { perror("fread"); fclose(fi); free(in_buf); return 1; }
	fclose(fi);

	uint32_t hdr[4];
	memcpy(hdr, in_buf, 16);
	if (hdr[0] != R4PK_MAGIC || hdr[1] != 1u) {
		fprintf(stderr, "Bad R4PK header\n");
		free(in_buf);
		return 1;
	}
	uint32_t count = hdr[2];
	uint32_t str_sz = hdr[3];
	const r4_pak_entry_t *ents = (const r4_pak_entry_t *)(in_buf + 16);
	const char *strings = (const char *)(in_buf + 16 + (size_t)count * sizeof(r4_pak_entry_t));

	fprintf(stderr, "Converting %u entries from %s (%.1f MiB) using %d threads...\n",
	        count, in_path, (double)fsz / 1048576.0, n_threads);

	job_ctx_t J;
	memset(&J, 0, sizeof J);
	J.in_buf = in_buf;
	J.strings = strings;
	J.ents = ents;
	J.count = count;
	J.out_data = (uint8_t **)calloc(count, sizeof(uint8_t *));
	J.out_size = (uint32_t *)calloc(count, sizeof(uint32_t));
	J.out_owned = (uint8_t *)calloc(count, 1);
	J.out_kind = (uint8_t *)calloc(count, 1);
	J.orig_vram = (uint64_t *)calloc(count, sizeof(uint64_t));
	J.new_vram = (uint64_t *)calloc(count, sizeof(uint64_t));
	pthread_mutex_init(&J.mtx, NULL);

	struct timespec ts0, ts1;
	clock_gettime(CLOCK_MONOTONIC, &ts0);
	pthread_t tids[16];
	for (int t = 0; t < n_threads; t++)
		pthread_create(&tids[t], NULL, worker_fn, &J);
	for (int t = 0; t < n_threads; t++)
		pthread_join(tids[t], NULL);
	clock_gettime(CLOCK_MONOTONIC, &ts1);
	double elapsed = (ts1.tv_sec - ts0.tv_sec) + (ts1.tv_nsec - ts0.tv_nsec) * 1e-9;
	fprintf(stderr, "\nEncoded in %.2fs!\n", elapsed);

	/* Compute new aligned offsets & write R4PK output */
	r4_pak_entry_t *new_ents = (r4_pak_entry_t *)malloc((size_t)count * sizeof(r4_pak_entry_t));
	uint64_t cur_off = 16u + (uint64_t)count * sizeof(r4_pak_entry_t) + (uint64_t)str_sz;
	cur_off = (cur_off + 15u) & ~(uint64_t)15u;

	uint32_t n_bc1 = 0, n_bc3 = 0;
	uint64_t sum_orig_disk = 0, sum_new_disk = 0, sum_orig_vram = 0, sum_new_vram = 0;
	for (uint32_t i = 0; i < count; i++) {
		new_ents[i].name_off = ents[i].name_off;
		new_ents[i].name_len = ents[i].name_len;
		new_ents[i].data_off = (uint32_t)cur_off;
		new_ents[i].data_size = J.out_size[i];
		cur_off += (uint64_t)J.out_size[i];
		cur_off = (cur_off + 15u) & ~(uint64_t)15u;
		if (J.out_kind[i]) {
			if (J.out_kind[i] == 1) n_bc1++;
			else n_bc3++;
			sum_orig_disk += ents[i].data_size;
			sum_new_disk += J.out_size[i];
			sum_orig_vram += J.orig_vram[i];
			sum_new_vram += J.new_vram[i];
		}
	}
	if (cur_off > 0xFFFFFFFFull) {
		fprintf(stderr, "FATAL: output PAK exceeds 4 GiB\n");
		return 2;
	}

	FILE *fo = fopen(out_path, "wb");
	if (!fo) { perror("fopen output"); return 1; }
	fwrite(hdr, 1, 16, fo);
	fwrite(new_ents, sizeof(r4_pak_entry_t), count, fo);
	fwrite(strings, 1, str_sz, fo);
	static const uint8_t zeros[16] = { 0 };
	uint64_t pos = 16u + (uint64_t)count * sizeof(r4_pak_entry_t) + (uint64_t)str_sz;
	for (uint32_t i = 0; i < count; i++) {
		if (new_ents[i].data_off > pos) {
			fwrite(zeros, 1, (size_t)(new_ents[i].data_off - pos), fo);
			pos = new_ents[i].data_off;
		}
		fwrite(J.out_data[i], 1, J.out_size[i], fo);
		pos += J.out_size[i];
	}
	fclose(fo);

	printf("R4_PACK_BC SUMMARY:\n");
	printf("  Converted: %u BC3 (DXT5) + %u BC1 (DXT1) = %u textures\n", n_bc3, n_bc1, n_bc1 + n_bc3);
	printf("  Converted disk size : %.1f MiB -> %.1f MiB (%.1f%%)\n",
	       sum_orig_disk / 1048576.0, sum_new_disk / 1048576.0,
	       100.0 * (double)sum_new_disk / (double)(sum_orig_disk ? sum_orig_disk : 1));
	printf("  Converted total VRAM: %.1f MiB -> %.1f MiB (%.2fx reduction!)\n",
	       sum_orig_vram / 1048576.0, sum_new_vram / 1048576.0,
	       (double)sum_orig_vram / (double)(sum_new_vram ? sum_new_vram : 1));
	printf("  Total PAK size      : %.1f MiB -> %.1f MiB\n",
	       (double)fsz / 1048576.0, (double)pos / 1048576.0);

	for (uint32_t i = 0; i < count; i++)
		if (J.out_owned[i]) free(J.out_data[i]);
	free(new_ents);
	free(J.out_data); free(J.out_size); free(J.out_owned); free(J.out_kind);
	free(J.orig_vram); free(J.new_vram);
	free(in_buf);
	return 0;
}
