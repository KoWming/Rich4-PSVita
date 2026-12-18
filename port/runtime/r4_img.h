// r4_img.h -- Unified fast RGBA image decoder (NEON libturbojpeg + libpng16 on PS Vita, stb_image fallback).
#pragma once

#include <stddef.h>
#include <stdint.h>

/* Decodes JPEG/PNG memory buffer to tightly packed 32-bit RGBA (caller frees with free()).
 * When path_hint starts with "atlases/", automatically converts legacy chroma-key magenta
 * outline rings (#ff00ff / #f800f8) to dark architectural charcoal (#242830). */
uint8_t *r4_decode_image_rgba(const uint8_t *raw, size_t len, const char *path_hint,
                              int *out_w, int *out_h);

enum {
	R4_IMG_RGBA8888 = 0,
	R4_IMG_RGB565 = 1,
	R4_IMG_BC3 = 2, /* Pre-swizzled PowerVR GXM UBC3_ABGR (DXT5, 16B per 4x4 block, 1 B/px) */
	R4_IMG_BC1 = 3, /* Pre-swizzled PowerVR GXM UBC1_1BGR (DXT1 opaque, 8B per 4x4 block, 0.5 B/px) */
};

#define R4TX_MAGIC 0x58543452u /* "R4TX" little-endian */
#define R4TX_FLAG_LZ4 1u

typedef struct {
	uint32_t magic;
	uint16_t version;  /* 1 */
	uint16_t fmt;      /* R4_IMG_BC3 or R4_IMG_BC1 */
	uint16_t w;        /* logical image width */
	uint16_t h;        /* logical image height */
	uint16_t pw;       /* power-of-2 padded width (>= 4) */
	uint16_t ph;       /* power-of-2 padded height (>= 4) */
	uint32_t raw_size; /* uncompressed swizzled BC payload bytes */
	uint32_t flags;    /* bit0: R4TX_FLAG_LZ4 */
} r4t_hdr_t;

/* Extended decoder:
 *  - Detects pre-baked R4TX (.r4t) hardware-compressed BC3/BC1 blobs and returns
 *    [r4t_hdr_t | swizzled_bc_bytes] with out_fmt = R4_IMG_BC3 / R4_IMG_BC1.
 *  - When allow_rgb565 != 0 and input is an opaque JPEG, decodes directly into
 *    2x2 Bayer-dithered 16-bit RGB565 (R4_IMG_RGB565), halving VRAM, upload memcpy, and GPU bandwidth! */
uint8_t *r4_decode_image_ex(const uint8_t *raw, size_t len, const char *path_hint,
                            int allow_rgb565, int *out_w, int *out_h, int *out_fmt);

/* Zero-copy R4TX helpers: validate header and decompress swizzled BC1/BC3 payload directly
 * into a caller-owned GPU memblock without an intermediate heap allocation or memcpy. */
int r4_decode_r4tx_hdr(const uint8_t *raw, size_t len, r4t_hdr_t *out_hdr);
int r4_decode_r4tx_payload(const uint8_t *raw, size_t len, const r4t_hdr_t *hdr, uint8_t *dst);
