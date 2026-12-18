// r4_pak.c -- Lock-free O(1)-indexed R4PK archive reader with parallel pread I/O & stat fallback.
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include "r4_pak.h"
#include "rf3_runtime.h"

#ifdef __vita__
#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <psp2/kernel/threadmgr.h>
#define PAK_FD_POOL 3
#else
#include <fcntl.h>
#include <pthread.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define R4PK_MAGIC 0x4B503452u /* "R4PK" little-endian */

typedef struct {
	uint32_t name_off;
	uint32_t name_len;
	uint32_t data_off;
	uint32_t data_size;
} r4_pak_entry_t;

static struct {
	int open; /* Published with __ATOMIC_RELEASE once immutable index + hash table are ready */
	uint32_t count;
	uint32_t str_size;
	r4_pak_entry_t *entries;
	char *strings;
	uint32_t *ht;      /* Open-addressed FNV-1a index: 0 = empty, else (entry_idx + 1) */
	uint32_t ht_mask;
#ifdef __vita__
	int mtx_ready;
	SceKernelLwMutexWork init_mtx;
	SceUID fds[PAK_FD_POOL];
	int fd_count;
	uint32_t fd_rr;
#else
	pthread_mutex_t init_lock;
	int fd;
#endif
	char root_dir[512];
} g_pak = {
	0, 0, 0, NULL, NULL, NULL, 0,
#ifdef __vita__
	0, { { 0 } }, { -1, -1, -1 }, 0, 0,
#else
	PTHREAD_MUTEX_INITIALIZER, -1,
#endif
	"."
};

static void pak_init_lock(void)
{
#ifdef __vita__
	if (g_pak.mtx_ready)
		sceKernelLockLwMutex(&g_pak.init_mtx, 1, NULL);
#else
	pthread_mutex_lock(&g_pak.init_lock);
#endif
}

static void pak_init_unlock(void)
{
#ifdef __vita__
	if (g_pak.mtx_ready)
		sceKernelUnlockLwMutex(&g_pak.init_mtx, 1);
#else
	pthread_mutex_unlock(&g_pak.init_lock);
#endif
}

static const char *normalize_rel(const char *path)
{
	if (!path)
		return "";
	while (path[0] == '.' && path[1] == '/')
		path += 2;
	while (path[0] == '/')
		path++;
	if (!strncmp(path, "app0:", 5)) {
		path += 5;
		while (path[0] == '/')
			path++;
	}
	if (!strncmp(path, "assets/", 7))
		path += 7;
	return path;
}

static inline uint32_t fnv1a_str(const char *s, uint32_t *out_len)
{
	uint32_t h = 2166136261u;
	const unsigned char *p = (const unsigned char *)s;
	while (*p) {
		h ^= (uint32_t)*p++;
		h *= 16777619u;
	}
	if (out_len)
		*out_len = (uint32_t)(p - (const unsigned char *)s);
	return h;
}

static int raw_pread_at(uint32_t off, void *dst, size_t len)
{
	if (len == 0)
		return 0;
#ifdef __vita__
	int nfd = g_pak.fd_count;
	if (nfd <= 0)
		return -1;
	SceUID fd = g_pak.fds[__atomic_fetch_add(&g_pak.fd_rr, 1u, __ATOMIC_RELAXED) % (uint32_t)nfd];
	if (fd < 0)
		return -1;
	size_t got = 0;
	uint8_t *p = (uint8_t *)dst;
	while (got < len) {
		int r = (int)sceIoPread(fd, p + got, (SceSize)(len - got), (SceOff)((uint64_t)off + got));
		if (r <= 0)
			return -1;
		got += (size_t)r;
	}
	return 0;
#else
	if (g_pak.fd < 0)
		return -1;
	size_t got = 0;
	uint8_t *p = (uint8_t *)dst;
	while (got < len) {
		ssize_t r = pread(g_pak.fd, p + got, len - got, (off_t)((uint64_t)off + got));
		if (r <= 0)
			return -1;
		got += (size_t)r;
	}
	return 0;
#endif
}

static void close_pak_fds(void)
{
#ifdef __vita__
	for (int i = 0; i < PAK_FD_POOL; i++) {
		if (g_pak.fds[i] >= 0) {
			sceIoClose(g_pak.fds[i]);
			g_pak.fds[i] = -1;
		}
	}
	g_pak.fd_count = 0;
#else
	if (g_pak.fd >= 0) {
		close(g_pak.fd);
		g_pak.fd = -1;
	}
#endif
}

static int try_open_pak_file(const char *path)
{
#ifdef __vita__
	SceUID fd0 = sceIoOpen(path, SCE_O_RDONLY, 0);
	if (fd0 < 0)
		return -1;
	g_pak.fds[0] = fd0;
	g_pak.fd_count = 1;
	/* Open additional read-only descriptors so Core 0, Core 1 (audio) & Core 2 (tex worker) read in parallel! */
	for (int i = 1; i < PAK_FD_POOL; i++) {
		SceUID fdi = sceIoOpen(path, SCE_O_RDONLY, 0);
		if (fdi >= 0) {
			g_pak.fds[g_pak.fd_count++] = fdi;
		} else {
			g_pak.fds[i] = -1;
		}
	}
#else
	int fd = open(path, O_RDONLY);
	if (fd < 0)
		return -1;
	g_pak.fd = fd;
#endif
	uint32_t hdr[4];
	if (raw_pread_at(0, hdr, sizeof hdr) < 0 || hdr[0] != R4PK_MAGIC || hdr[1] != 1) {
		close_pak_fds();
		return -1;
	}
	uint32_t count = hdr[2];
	uint32_t str_sz = hdr[3];
	if (count > 200000u || str_sz > (32u << 20)) {
		close_pak_fds();
		return -1;
	}
	r4_pak_entry_t *ents = (r4_pak_entry_t *)malloc((size_t)(count ? count : 1) * sizeof(r4_pak_entry_t));
	char *strs = (char *)malloc((size_t)str_sz + 1u);
	uint32_t ht_cap = 256u;
	while (ht_cap < count * 2u + 16u)
		ht_cap <<= 1;
	uint32_t *ht = (uint32_t *)calloc(ht_cap, sizeof(uint32_t));
	if (!ents || !strs || !ht) {
		free(ents);
		free(strs);
		free(ht);
		close_pak_fds();
		return -1;
	}
	if (raw_pread_at(16u, ents, (size_t)count * sizeof(r4_pak_entry_t)) < 0 ||
	    raw_pread_at(16u + count * (uint32_t)sizeof(r4_pak_entry_t), strs, str_sz) < 0) {
		free(ents);
		free(strs);
		free(ht);
		close_pak_fds();
		return -1;
	}
	strs[str_sz] = '\0';

	/* Build O(1) open-addressed FNV-1a index over all entries (read-only after mount!) */
	uint32_t mask = ht_cap - 1u;
	for (uint32_t i = 0; i < count; i++) {
		if (ents[i].name_off >= str_sz)
			continue;
		uint32_t h = fnv1a_str(strs + ents[i].name_off, NULL) & mask;
		while (ht[h] != 0u)
			h = (h + 1u) & mask;
		ht[h] = i + 1u;
	}

	g_pak.count = count;
	g_pak.str_size = str_sz;
	g_pak.entries = ents;
	g_pak.strings = strs;
	g_pak.ht = ht;
	g_pak.ht_mask = mask;
	__atomic_store_n(&g_pak.open, 1, __ATOMIC_RELEASE);
	rf3_log("pak: mounted '%s' (%u files, %u KiB index, lock-free O(1) ht=%u)", path, count,
	        (unsigned)((count * sizeof(r4_pak_entry_t) + str_sz) / 1024u), ht_cap);
	return 0;
}

int r4_pak_init(const char *pak_path)
{
#ifdef __vita__
	if (!g_pak.mtx_ready) {
		if (sceKernelCreateLwMutex(&g_pak.init_mtx, "r4_pak_init", 0, 0, NULL) >= 0)
			g_pak.mtx_ready = 1;
	}
#endif
	pak_init_lock();
	if (__atomic_load_n(&g_pak.open, __ATOMIC_ACQUIRE)) {
		pak_init_unlock();
		return 0;
	}
#ifdef __vita__
	snprintf(g_pak.root_dir, sizeof g_pak.root_dir, "app0:");
	if (try_open_pak_file("ux0:data/Rich4/rich4.pak") == 0) {
		pak_init_unlock();
		return 0;
	}
	if (pak_path && try_open_pak_file(pak_path) == 0) {
		pak_init_unlock();
		return 0;
	}
	if (try_open_pak_file("app0:assets/rich4.pak") == 0) {
		pak_init_unlock();
		return 0;
	}
#else
	if (pak_path && pak_path[0]) {
		const char *slash = strrchr(pak_path, '/');
		if (slash) {
			size_t dlen = (size_t)(slash - pak_path);
			if (dlen >= 7 && !strncmp(slash - 7, "/assets", 7))
				dlen = (size_t)((slash - 7) - pak_path);
			if (dlen > 0 && dlen < sizeof g_pak.root_dir) {
				memcpy(g_pak.root_dir, pak_path, dlen);
				g_pak.root_dir[dlen] = '\0';
			}
		}
		if (try_open_pak_file(pak_path) == 0) {
			pak_init_unlock();
			return 0;
		}
	}
	const char *fallbacks[] = { "assets/rich4.pak", "port/assets/rich4.pak", "../assets/rich4.pak", NULL };
	for (int i = 0; fallbacks[i]; i++) {
		if (try_open_pak_file(fallbacks[i]) == 0) {
			pak_init_unlock();
			return 0;
		}
	}
#endif
	pak_init_unlock();
	return -1;
}

void r4_pak_shutdown(void)
{
	pak_init_lock();
	if (__atomic_load_n(&g_pak.open, __ATOMIC_ACQUIRE)) {
		__atomic_store_n(&g_pak.open, 0, __ATOMIC_RELEASE);
		close_pak_fds();
		free(g_pak.entries);
		free(g_pak.strings);
		free(g_pak.ht);
		g_pak.entries = NULL;
		g_pak.strings = NULL;
		g_pak.ht = NULL;
		g_pak.ht_mask = 0;
		g_pak.count = 0;
		g_pak.str_size = 0;
	}
	pak_init_unlock();
#ifdef __vita__
	if (g_pak.mtx_ready) {
		sceKernelDeleteLwMutex(&g_pak.init_mtx);
		g_pak.mtx_ready = 0;
	}
#endif
}

/* 100% lock-free O(1) lookup on immutable mounted PAK index — zero Core 0 stall behind background I/O! */
static const r4_pak_entry_t *find_entry_lockfree(const char *rel)
{
	if (!__atomic_load_n(&g_pak.open, __ATOMIC_ACQUIRE) || !g_pak.count || !g_pak.ht)
		return NULL;
	uint32_t rlen = 0;
	uint32_t h = fnv1a_str(rel, &rlen) & g_pak.ht_mask;
	const uint32_t *ht = g_pak.ht;
	const uint32_t mask = g_pak.ht_mask;
	const r4_pak_entry_t *ents = g_pak.entries;
	const char *strs = g_pak.strings;
	while (1) {
		uint32_t slot = ht[h];
		if (slot == 0u)
			return NULL;
		const r4_pak_entry_t *e = &ents[slot - 1u];
		if (e->name_len == rlen && memcmp(rel, strs + e->name_off, rlen) == 0)
			return e;
		h = (h + 1u) & mask;
	}
}

static int loose_file_exists(const char *path)
{
#ifdef __vita__
	SceIoStat st;
	return sceIoGetstat(path, &st) >= 0 ? 1 : 0;
#else
	struct stat st;
	return stat(path, &st) == 0 ? 1 : 0;
#endif
}

int r4_pak_exists(const char *rel_path)
{
	if (!rel_path || !rel_path[0])
		return 0;
	const char *rel = normalize_rel(rel_path);
	if (find_entry_lockfree(rel))
		return 1;
	char full[768];
	snprintf(full, sizeof full, "%s/assets/%s", g_pak.root_dir, rel);
	return loose_file_exists(full);
}

void *r4_pak_read(const char *rel_path, size_t *out_size)
{
	if (out_size)
		*out_size = 0;
	if (!rel_path || !rel_path[0])
		return NULL;
	const char *rel = normalize_rel(rel_path);

	const r4_pak_entry_t *e = find_entry_lockfree(rel);
	if (e) {
		uint32_t d_off = e->data_off;
		uint32_t d_sz = e->data_size;
		uint8_t *buf = (uint8_t *)malloc((size_t)d_sz + 1u);
		if (!buf)
			return NULL;
		if (raw_pread_at(d_off, buf, d_sz) < 0) {
			free(buf);
			return NULL;
		}
		buf[d_sz] = 0;
		if (out_size)
			*out_size = (size_t)d_sz;
		return buf;
	}

	/* Fallback to direct path or assets/ directory on filesystem */
	size_t fsz = 0;
	uint8_t *raw = (uint8_t *)rf3_read_file(rel_path, &fsz);
	if (!raw) {
		char full[768];
		snprintf(full, sizeof full, "%s/assets/%s", g_pak.root_dir, rel);
		raw = (uint8_t *)rf3_read_file(full, &fsz);
	}
	if (!raw)
		return NULL;
	uint8_t *nt = (uint8_t *)realloc(raw, fsz + 1u);
	if (!nt) {
		free(raw);
		return NULL;
	}
	nt[fsz] = 0;
	if (out_size)
		*out_size = fsz;
	return nt;
}

uint8_t *r4_pak_read_into(const char *rel_path, uint8_t **scratch, size_t *scratch_cap, size_t *out_size)
{
	if (out_size)
		*out_size = 0;
	if (!rel_path || !rel_path[0] || !scratch || !scratch_cap)
		return NULL;
	const char *rel = normalize_rel(rel_path);
	const r4_pak_entry_t *e = find_entry_lockfree(rel);
	if (e) {
		size_t need = (size_t)e->data_size + 1u;
		if (need > *scratch_cap) {
			size_t ncap = need < (64u << 10) ? (64u << 10) : ((need + 4095u) & ~(size_t)4095u);
			uint8_t *nb = (uint8_t *)realloc(*scratch, ncap);
			if (!nb)
				return NULL;
			*scratch = nb;
			*scratch_cap = ncap;
		}
		if (raw_pread_at(e->data_off, *scratch, e->data_size) < 0)
			return NULL;
		(*scratch)[e->data_size] = 0;
		if (out_size)
			*out_size = (size_t)e->data_size;
		return *scratch;
	}
	size_t fsz = 0;
	uint8_t *raw = (uint8_t *)r4_pak_read(rel_path, &fsz);
	if (!raw)
		return NULL;
	size_t need = fsz + 1u;
	if (need > *scratch_cap) {
		uint8_t *nb = (uint8_t *)realloc(*scratch, need);
		if (!nb) {
			free(raw);
			return NULL;
		}
		*scratch = nb;
		*scratch_cap = need;
	}
	memcpy(*scratch, raw, need);
	free(raw);
	if (out_size)
		*out_size = fsz;
	return *scratch;
}
