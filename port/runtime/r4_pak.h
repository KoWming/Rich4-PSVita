// r4_pak.h -- Fast indexed binary archive (R4PK) reader with filesystem fallback.
#pragma once

#include <stddef.h>
#include <stdint.h>

// Initializes the pak archive (tries ux0:data/Rich4/rich4.pak first on Vita, then pak_path).
// Safe to call even if no .pak exists (falls back to loose files).
int r4_pak_init(const char *pak_path);
void r4_pak_shutdown(void);

// Returns 1 if rel_path exists in the pak or on disk.
int r4_pak_exists(const char *rel_path);

// Reads an asset by relative path (e.g. "maps/maps.json" or "assets/maps/maps.json").
// Returns a malloc'd buffer (with an extra trailing NUL byte appended at buf[size],
// not counted in *out_size, so both binary decoders and C string/JSON parsers are safe!).
void *r4_pak_read(const char *rel_path, size_t *out_size);

// Reads an asset directly into a reusable caller-owned scratch buffer (grows via realloc only as needed).
// Returns pointer to *scratch on success (zero malloc/free per texture in background worker!).
uint8_t *r4_pak_read_into(const char *rel_path, uint8_t **scratch, size_t *scratch_cap, size_t *out_size);
