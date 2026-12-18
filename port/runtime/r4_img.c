// r4_img.c -- Unified fast RGBA image decoder (NEON libjpeg-turbo + libpng16 on Vita, stb_image fallback).
#include "r4_img.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __ARM_NEON
#include <arm_neon.h>
#endif

#ifdef R4_USE_NATIVE_CODECS
#include <jpeglib.h>
#include <png.h>
#include <setjmp.h>
#endif

#define STB_IMAGE_IMPLEMENTATION
#define STBI_NO_STDIO
#include "stb_image.h"

/* 2x2 Bayer ordered dithering: converts 24-bit RGB scanline to 16-bit R5G6B5 with smooth gradients (zero sky/sea banding!).
 * On ARMv7 PS Vita (__ARM_NEON), vectorizes 8 pixels/iteration (~8x faster, 100% bit-exact!). */
static void rgb888_row_to_rgb565(uint16_t *dst, const uint8_t *src, int w, int y)
{
	static const uint8_t d5_tbl[2][2] = { { 1, 5 }, { 7, 3 } };
	static const uint8_t d6_tbl[2][2] = { { 0, 2 }, { 3, 1 } };
	int x = 0;
#ifdef __ARM_NEON
	static const uint8_t d5_neon[2][8] = {
		{ 1, 5, 1, 5, 1, 5, 1, 5 },
		{ 7, 3, 7, 3, 7, 3, 7, 3 }
	};
	static const uint8_t d6_neon[2][8] = {
		{ 0, 2, 0, 2, 0, 2, 0, 2 },
		{ 3, 1, 3, 1, 3, 1, 3, 1 }
	};
	uint8x8_t vd5 = vld1_u8(d5_neon[y & 1]);
	uint8x8_t vd6 = vld1_u8(d6_neon[y & 1]);
	for (; x + 8 <= w; x += 8) {
		uint8x8x3_t rgb = vld3_u8(src);
		uint8x8_t r = vqadd_u8(rgb.val[0], vd5);
		uint8x8_t g = vqadd_u8(rgb.val[1], vd6);
		uint8x8_t b = vqadd_u8(rgb.val[2], vd5);
		uint16x8_t p = vshll_n_u8(r, 8);
		p = vsriq_n_u16(p, vshll_n_u8(g, 8), 5);
		p = vsriq_n_u16(p, vshll_n_u8(b, 8), 11);
		vst1q_u16(dst + x, p);
		src += 24;
	}
#endif
	const uint8_t *d5 = d5_tbl[y & 1];
	const uint8_t *d6 = d6_tbl[y & 1];
	for (; x < w; x++) {
		int p = x & 1;
		int r = src[0] + d5[p]; if (r > 255) r = 255;
		int g = src[1] + d6[p]; if (g > 255) g = 255;
		int b = src[2] + d5[p]; if (b > 255) b = 255;
		dst[x] = (uint16_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
		src += 3;
	}
}

#ifdef R4_USE_NATIVE_CODECS
/* NOTE: VitaSDK's prebuilt libturbojpeg.a and libpng16.a were compiled against an older
 * newlib machine/setjmp.h (sizeof(jmp_buf) == 92), whereas current VitaSDK libc.a saves
 * 10 GPRs + d8..d15 (104 bytes) into jmp_buf (sizeof(jmp_buf) == 160).
 * Calling libturbojpeg's tj* wrappers or libpng's png_jmpbuf()/png_free_jmpbuf() overflows
 * their internal 92-byte jmp_buf and corrupts pointers / saved LR!
 * Fix:
 *   1. Call libjpeg.a (libjpeg-turbo 3.2.0 NEON, zero internal setjmp) directly with our
 *      own 160-byte jmp_buf inside r4_jpeg_err_t.
 *   2. Pass our own 160-byte jmp_buf via png_create_read_struct(..., &jb, err_fn, warn_fn)
 *      and NEVER call png_jmpbuf()/png_set_longjmp_fn(), so png_free_jmpbuf() never executes
 *      its internal 92-byte stack setjmp. */

typedef struct {
	struct jpeg_error_mgr pub;
	jmp_buf jb;
} r4_jpeg_err_t;

static void r4_jpeg_error_exit(j_common_ptr cinfo)
{
	r4_jpeg_err_t *err = (r4_jpeg_err_t *)cinfo->err;
	longjmp(err->jb, 1);
}

static void r4_jpeg_output_message(j_common_ptr cinfo)
{
	(void)cinfo;
}

static uint8_t *decode_jpeg_libjpeg_ex(const uint8_t *raw, size_t len, int want_rgb565,
                                       int *out_w, int *out_h, int *out_fmt)
{
	struct jpeg_decompress_struct cinfo;
	r4_jpeg_err_t jerr;
	uint8_t *volatile out_buf = NULL;
	uint8_t *volatile line = NULL;
	volatile int created = 0;

	cinfo.err = jpeg_std_error(&jerr.pub);
	jerr.pub.error_exit = r4_jpeg_error_exit;
	jerr.pub.output_message = r4_jpeg_output_message;

	if (setjmp(jerr.jb)) {
		if (created)
			jpeg_destroy_decompress(&cinfo);
		free((void *)line);
		free((void *)out_buf);
		return NULL;
	}

	jpeg_create_decompress(&cinfo);
	created = 1;
	jpeg_mem_src(&cinfo, (const unsigned char *)raw, (unsigned long)len);
	if (jpeg_read_header(&cinfo, TRUE) != JPEG_HEADER_OK) {
		jpeg_destroy_decompress(&cinfo);
		return NULL;
	}
	if (cinfo.image_width == 0 || cinfo.image_height == 0 ||
	    cinfo.image_width > 8192u || cinfo.image_height > 8192u ||
	    cinfo.jpeg_color_space == JCS_CMYK || cinfo.jpeg_color_space == JCS_YCCK) {
		jpeg_destroy_decompress(&cinfo);
		return NULL;
	}

	if (want_rgb565) {
		cinfo.out_color_space = JCS_RGB;
	} else {
#ifdef JCS_EXT_RGBA
		cinfo.out_color_space = JCS_EXT_RGBA;
#else
		cinfo.out_color_space = JCS_RGB;
#endif
	}
	cinfo.dct_method = JDCT_IFAST;
	cinfo.do_fancy_upsampling = FALSE;

	jpeg_start_decompress(&cinfo);
	int w = (int)cinfo.output_width;
	int h = (int)cinfo.output_height;
	int comps = (int)cinfo.output_components;
	if (w <= 0 || h <= 0 || w > 8192 || h > 8192 || (comps != 4 && comps != 3)) {
		jpeg_destroy_decompress(&cinfo);
		return NULL;
	}

	if (want_rgb565 && comps == 3) {
		out_buf = (uint8_t *)malloc((size_t)w * (size_t)h * 2u);
		line = (uint8_t *)malloc((size_t)w * 3u * 8u);
		if (!out_buf || !line) {
			free((void *)line);
			free((void *)out_buf);
			jpeg_destroy_decompress(&cinfo);
			return NULL;
		}
		JSAMPROW rows[8];
		for (int i = 0; i < 8; i++)
			rows[i] = line + (size_t)i * (size_t)w * 3u;
		uint16_t *dst16 = (uint16_t *)out_buf;
		while (cinfo.output_scanline < cinfo.output_height) {
			JDIMENSION y0 = cinfo.output_scanline;
			JDIMENSION rem = cinfo.output_height - y0;
			JDIMENSION batch = rem > 8u ? 8u : rem;
			JDIMENSION got = jpeg_read_scanlines(&cinfo, rows, batch);
			for (JDIMENSION i = 0; i < got; i++) {
				rgb888_row_to_rgb565(dst16 + (size_t)(y0 + i) * (size_t)w, rows[i], w, (int)(y0 + i));
			}
		}
		free((void *)line);
		line = NULL;
		jpeg_finish_decompress(&cinfo);
		jpeg_destroy_decompress(&cinfo);
		*out_w = w;
		*out_h = h;
		if (out_fmt) *out_fmt = R4_IMG_RGB565;
		return out_buf;
	}

	out_buf = (uint8_t *)malloc((size_t)w * (size_t)h * 4u);
	if (!out_buf) {
		jpeg_destroy_decompress(&cinfo);
		return NULL;
	}

	if (comps == 4) {
		JSAMPROW rows[16];
		size_t stride = (size_t)w * 4u;
		while (cinfo.output_scanline < cinfo.output_height) {
			JDIMENSION rem = cinfo.output_height - cinfo.output_scanline;
			JDIMENSION batch = rem > 16u ? 16u : rem;
			for (JDIMENSION i = 0; i < batch; i++)
				rows[i] = out_buf + (size_t)(cinfo.output_scanline + i) * stride;
			jpeg_read_scanlines(&cinfo, rows, batch);
		}
	} else {
		line = (uint8_t *)malloc((size_t)w * 3u);
		if (!line) {
			free((void *)out_buf);
			jpeg_destroy_decompress(&cinfo);
			return NULL;
		}
		while (cinfo.output_scanline < cinfo.output_height) {
			JDIMENSION y = cinfo.output_scanline;
			JSAMPROW row = line;
			jpeg_read_scanlines(&cinfo, &row, 1);
			const uint8_t *s = line;
			uint8_t *d = out_buf + (size_t)y * (size_t)w * 4u;
			for (int x = 0; x < w; x++) {
				d[0] = s[0]; d[1] = s[1]; d[2] = s[2]; d[3] = 255;
				s += 3; d += 4;
			}
		}
		free((void *)line);
		line = NULL;
	}

	jpeg_finish_decompress(&cinfo);
	jpeg_destroy_decompress(&cinfo);
	*out_w = w;
	*out_h = h;
	if (out_fmt) *out_fmt = R4_IMG_RGBA8888;
	return out_buf;
}

typedef struct {
	const uint8_t *data;
	size_t len;
	size_t pos;
} png_mem_t;

static void r4_png_error_fn(png_structp png, png_const_charp msg)
{
	(void)msg;
	jmp_buf *jb = (jmp_buf *)png_get_error_ptr(png);
	if (jb)
		longjmp(*jb, 1);
}

static void r4_png_warn_fn(png_structp png, png_const_charp msg)
{
	(void)png;
	(void)msg;
}

static void png_read_mem(png_structp png, png_bytep dst, png_size_t want)
{
	png_mem_t *m = (png_mem_t *)png_get_io_ptr(png);
	if (!m || m->pos + want > m->len) {
		png_error(png, "EOF");
		return;
	}
	memcpy(dst, m->data + m->pos, want);
	m->pos += want;
}

static uint8_t *decode_png_libpng(const uint8_t *raw, size_t len, int *out_w, int *out_h)
{
	if (len < 8 || png_sig_cmp(raw, 0, 8) != 0)
		return NULL;
	jmp_buf jb;
	png_structp png = png_create_read_struct(PNG_LIBPNG_VER_STRING, &jb, r4_png_error_fn, r4_png_warn_fn);
	if (!png)
		return NULL;
	png_infop info = png_create_info_struct(png);
	if (!info) {
		png_destroy_read_struct(&png, NULL, NULL);
		return NULL;
	}
	uint8_t *volatile rgba = NULL;
	png_bytep *volatile rows = NULL;
	if (setjmp(jb)) {
		free((void *)rows);
		free((void *)rgba);
		png_destroy_read_struct(&png, &info, NULL);
		return NULL;
	}
	png_mem_t mem = { raw, len, 0 };
	png_set_read_fn(png, &mem, png_read_mem);
	png_read_info(png, info);

	png_uint_32 pw = 0, ph = 0;
	int bit_depth = 0, color_type = 0;
	png_get_IHDR(png, info, &pw, &ph, &bit_depth, &color_type, NULL, NULL, NULL);
	if (pw == 0 || ph == 0 || pw > 8192u || ph > 8192u) {
		png_destroy_read_struct(&png, &info, NULL);
		return NULL;
	}
	if (bit_depth == 16)
		png_set_strip_16(png);
	if (color_type == PNG_COLOR_TYPE_PALETTE)
		png_set_palette_to_rgb(png);
	if (color_type == PNG_COLOR_TYPE_GRAY && bit_depth < 8)
		png_set_expand_gray_1_2_4_to_8(png);
	int has_trns = png_get_valid(png, info, PNG_INFO_tRNS) != 0;
	if (has_trns)
		png_set_tRNS_to_alpha(png);
	if (color_type == PNG_COLOR_TYPE_GRAY || color_type == PNG_COLOR_TYPE_GRAY_ALPHA)
		png_set_gray_to_rgb(png);
	if (color_type == PNG_COLOR_TYPE_RGB ||
	    ((color_type == PNG_COLOR_TYPE_GRAY || color_type == PNG_COLOR_TYPE_PALETTE) && !has_trns))
		png_set_filler(png, 0xFF, PNG_FILLER_AFTER);
	png_read_update_info(png, info);

	size_t stride = (size_t)pw * 4u;
	rgba = (uint8_t *)malloc(stride * (size_t)ph);
	rows = (png_bytep *)malloc((size_t)ph * sizeof(png_bytep));
	if (!rgba || !rows) {
		free((void *)rows);
		free((void *)rgba);
		png_destroy_read_struct(&png, &info, NULL);
		return NULL;
	}
	for (png_uint_32 y = 0; y < ph; y++)
		rows[y] = rgba + (size_t)y * stride;
	png_read_image(png, rows);
	png_read_end(png, NULL);

	free((void *)rows);
	png_destroy_read_struct(&png, &info, NULL);
	*out_w = (int)pw;
	*out_h = (int)ph;
	return rgba;
}
#endif

static void cleanup_atlas_magenta(uint8_t *px, int w, int h)
{
	uint32_t *p32 = (uint32_t *)px;
	size_t npx = (size_t)w * (size_t)h;
	for (size_t i = 0; i < npx; i++) {
		uint32_t v = p32[i];
		/* RGBA little-endian: byte0=R, byte1=G, byte2=B, byte3=A. Reject 99.5%+ pixels in 2 ops. */
		if ((v & 0x0000ff00u) <= 0x00001200u && (v >> 24) > 16u) {
			int r = (int)(v & 0xffu);
			int b = (int)((v >> 16) & 0xffu);
			if (r >= 232 && b >= 232) {
				int rb_diff = r - b;
				if (rb_diff < 0) rb_diff = -rb_diff;
				if (rb_diff <= 16)
					p32[i] = (v & 0xff000000u) | 0x00302824u;
			}
		}
	}
}

/* Fast bounds-checked standard LZ4 block decompressor with 8-byte fast paths for BC1/BC3 blocks. */
static int r4_lz4_decompress(const uint8_t *src, size_t src_len, uint8_t *dst, size_t dst_len)
{
	const uint8_t *ip = src;
	const uint8_t *iend = src + src_len;
	uint8_t *op = dst;
	uint8_t *oend = dst + dst_len;
	while (ip < iend) {
		unsigned int token = *ip++;
		size_t lit_len = token >> 4;
		if (lit_len == 15u) {
			unsigned int s;
			do {
				if (ip >= iend) return -1;
				s = *ip++;
				lit_len += s;
			} while (s == 255u);
		}
		if (lit_len > (size_t)(iend - ip) || lit_len > (size_t)(oend - op)) return -1;
		if (lit_len > 0) {
			if (lit_len <= 16u && (size_t)(iend - ip) >= 16u && (size_t)(oend - op) >= 16u) {
				memcpy(op, ip, 16u);
			} else {
				memcpy(op, ip, lit_len);
			}
			ip += lit_len;
			op += lit_len;
		}
		if (ip >= iend) break;
		if ((size_t)(iend - ip) < 2u) return -1;
		size_t offset = (size_t)ip[0] | ((size_t)ip[1] << 8);
		ip += 2;
		if (offset == 0 || offset > (size_t)(op - dst)) return -1;
		size_t match_len = (token & 15u) + 4u;
		if (match_len == 19u) {
			unsigned int s;
			do {
				if (ip >= iend) return -1;
				s = *ip++;
				match_len += s;
			} while (s == 255u);
		}
		if (match_len > (size_t)(oend - op)) return -1;
		const uint8_t *ref = op - offset;
		if (offset >= match_len) {
			if (match_len <= 16u && (size_t)(oend - op) >= 16u) {
				memcpy(op, ref, 16u);
			} else {
				memcpy(op, ref, match_len);
			}
			op += match_len;
		} else if (offset >= 8u) {
			/* BC1 (8B) and BC3 (16B) repeating blocks hit offset=8/16 with long match_len: copy 8B/step! */
			while (match_len >= 8u) {
				memcpy(op, ref, 8u);
				op += 8;
				ref += 8;
				match_len -= 8u;
			}
			while (match_len--) *op++ = *ref++;
		} else if (offset == 1u) {
			memset(op, ref[0], match_len);
			op += match_len;
		} else {
			while (match_len--) *op++ = *ref++;
		}
	}
	return (op == oend) ? 0 : -1;
}

int r4_decode_r4tx_hdr(const uint8_t *raw, size_t len, r4t_hdr_t *out_hdr)
{
	if (!raw || !out_hdr || len < sizeof(r4t_hdr_t))
		return 0;
	r4t_hdr_t hdr;
	memcpy(&hdr, raw, sizeof hdr);
	if (hdr.magic != R4TX_MAGIC || hdr.version != 1u)
		return 0;
	if (hdr.fmt != R4_IMG_BC3 && hdr.fmt != R4_IMG_BC1)
		return 0;
	if (hdr.w == 0 || hdr.h == 0 || hdr.pw < 4 || hdr.ph < 4 || hdr.pw > 4096 || hdr.ph > 4096)
		return 0;
	if ((hdr.pw & (hdr.pw - 1u)) != 0 || (hdr.ph & (hdr.ph - 1u)) != 0)
		return 0;
	size_t bsz = (hdr.fmt == R4_IMG_BC3) ? 16u : 8u;
	size_t expect = ((size_t)hdr.pw >> 2) * ((size_t)hdr.ph >> 2) * bsz;
	if (hdr.raw_size != expect || expect == 0)
		return 0;
	*out_hdr = hdr;
	return 1;
}

int r4_decode_r4tx_payload(const uint8_t *raw, size_t len, const r4t_hdr_t *hdr, uint8_t *dst)
{
	if (!raw || !hdr || !dst || len < sizeof(r4t_hdr_t))
		return 0;
	const uint8_t *payload = raw + sizeof(r4t_hdr_t);
	size_t payload_len = len - sizeof(r4t_hdr_t);
	size_t expect = (size_t)hdr->raw_size;
	if (hdr->flags & R4TX_FLAG_LZ4) {
		return r4_lz4_decompress(payload, payload_len, dst, expect) == 0 ? 1 : 0;
	}
	if (payload_len < expect)
		return 0;
	memcpy(dst, payload, expect);
	return 1;
}

static uint8_t *decode_r4tx(const uint8_t *raw, size_t len, int *out_w, int *out_h, int *out_fmt)
{
	r4t_hdr_t hdr;
	if (!r4_decode_r4tx_hdr(raw, len, &hdr))
		return NULL;
	uint8_t *out = (uint8_t *)malloc(sizeof(r4t_hdr_t) + (size_t)hdr.raw_size);
	if (!out)
		return NULL;
	memcpy(out, &hdr, sizeof hdr);
	if (!r4_decode_r4tx_payload(raw, len, &hdr, out + sizeof(r4t_hdr_t))) {
		free(out);
		return NULL;
	}
	if (out_w) *out_w = (int)hdr.w;
	if (out_h) *out_h = (int)hdr.h;
	if (out_fmt) *out_fmt = (int)hdr.fmt;
	return out;
}

uint8_t *r4_decode_image_ex(const uint8_t *raw, size_t len, const char *path_hint,
                            int allow_rgb565, int *out_w, int *out_h, int *out_fmt)
{
	if (out_w) *out_w = 0;
	if (out_h) *out_h = 0;
	if (out_fmt) *out_fmt = R4_IMG_RGBA8888;
	if (!raw || len < 4)
		return NULL;

	/* Fast Path 0: Pre-swizzled hardware-compressed R4TX (BC3/BC1) — zero PNG decode, zero CPU swizzle! */
	if (raw[0] == 'R' && raw[1] == '4' && raw[2] == 'T' && raw[3] == 'X') {
		return decode_r4tx(raw, len, out_w, out_h, out_fmt);
	}

	int is_jpeg = (raw[0] == 0xFF && raw[1] == 0xD8);
	int want_565 = (allow_rgb565 && is_jpeg && !(path_hint && !strncmp(path_hint, "atlases/", 8)));
	int w = 0, h = 0, fmt = R4_IMG_RGBA8888;
	uint8_t *px = NULL;

#ifdef R4_USE_NATIVE_CODECS
	if (is_jpeg) {
		px = decode_jpeg_libjpeg_ex(raw, len, want_565, &w, &h, &fmt);
	} else if (len >= 8 && raw[0] == 0x89 && raw[1] == 0x50 && raw[2] == 0x4E && raw[3] == 0x47) {
		px = decode_png_libpng(raw, len, &w, &h);
	}
#endif

	if (!px) {
		int comp = 0;
		if (want_565) {
			uint8_t *rgb = stbi_load_from_memory(raw, (int)len, &w, &h, &comp, 3);
			if (rgb && w > 0 && h > 0) {
				uint16_t *p565 = (uint16_t *)malloc((size_t)w * (size_t)h * 2u);
				if (p565) {
					for (int y = 0; y < h; y++)
						rgb888_row_to_rgb565(p565 + (size_t)y * (size_t)w, rgb + (size_t)y * (size_t)w * 3u, w, y);
					px = (uint8_t *)p565;
					fmt = R4_IMG_RGB565;
				}
			}
			free(rgb);
		}
		if (!px) {
			px = stbi_load_from_memory(raw, (int)len, &w, &h, &comp, 4);
			fmt = R4_IMG_RGBA8888;
		}
	}
	if (!px || w <= 0 || h <= 0) {
		free(px);
		return NULL;
	}
	if (fmt == R4_IMG_RGBA8888 && path_hint && !strncmp(path_hint, "atlases/", 8))
		cleanup_atlas_magenta(px, w, h);

	if (out_w) *out_w = w;
	if (out_h) *out_h = h;
	if (out_fmt) *out_fmt = fmt;
	return px;
}

uint8_t *r4_decode_image_rgba(const uint8_t *raw, size_t len, const char *path_hint,
                              int *out_w, int *out_h)
{
	return r4_decode_image_ex(raw, len, path_hint, 0, out_w, out_h, NULL);
}
