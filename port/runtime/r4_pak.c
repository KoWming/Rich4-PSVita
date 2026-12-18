// r4_pak.c -- Thread-safe indexed R4PK archive reader with loose-file fallback.
#include "r4_pak.h"
#include "rf3_runtime.h"

#ifdef __vita__
#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <psp2/kernel/threadmgr.h>
#else
#include <pthread.h>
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
	int open;
	uint32_t count;
	uint32_t str_size;
	r4_pak_entry_t *entries;
	char *strings;
#ifdef __vita__
	int mtx_ready;
	SceKernelLwMutexWork mtx;
	SceUID fd;
#else
	pthread_mutex_t lock;
	FILE *fp;
#endif
	char root_dir[512];
} g_pak = { 0, 0, 0, NULL, NULL,
#ifdef __vita__
            0, { { 0 } }, -1,
#else
            PTHREAD_MUTEX_INITIALIZER, NULL,
#endif
            "." };

static void pak_lock(void)
{
#ifdef __vita__
	if (g_pak.mtx_ready)
		sceKernelLockLwMutex(&g_pak.mtx, 1, NULL);
#else
	pthread_mutex_lock(&g_pak.lock);
#endif
}

static void pak_unlock(void)
{
#ifdef __vita__
	if (g_pak.mtx_ready)
		sceKernelUnlockLwMutex(&g_pak.mtx, 1);
#else
	pthread_mutex_unlock(&g_pak.lock);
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

static int raw_seek_read(uint32_t off, void *dst, size_t len)
{
	if (len == 0)
		return 0;
#ifdef __vita__
	if (g_pak.fd < 0)
		return -1;
	if (sceIoLseek(g_pak.fd, (SceOff)off, SCE_SEEK_SET) < 0)
		return -1;
	size_t got = 0;
	uint8_t *p = (uint8_t *)dst;
	while (got < len) {
		int r = (int)sceIoRead(g_pak.fd, p + got, (unsigned int)(len - got));
		if (r <= 0)
			return -1;
		got += (size_t)r;
	}
	return 0;
#else
	if (!g_pak.fp)
		return -1;
	if (fseek(g_pak.fp, (long)off, SEEK_SET) != 0)
		return -1;
	return fread(dst, 1, len, g_pak.fp) == len ? 0 : -1;
#endif
}

static int try_open_pak_file(const char *path)
{
#ifdef __vita__
	SceUID fd = sceIoOpen(path, SCE_O_RDONLY, 0);
	if (fd < 0)
		return -1;
	g_pak.fd = fd;
#else
	FILE *fp = fopen(path, "rb");
	if (!fp)
		return -1;
	g_pak.fp = fp;
#endif
	uint32_t hdr[4];
	if (raw_seek_read(0, hdr, sizeof hdr) < 0 || hdr[0] != R4PK_MAGIC || hdr[1] != 1) {
#ifdef __vita__
		sceIoClose(g_pak.fd);
		g_pak.fd = -1;
#else
		fclose(g_pak.fp);
		g_pak.fp = NULL;
#endif
		return -1;
	}
	uint32_t count = hdr[2];
	uint32_t str_sz = hdr[3];
	if (count > 200000u || str_sz > (32u << 20)) {
#ifdef __vita__
		sceIoClose(g_pak.fd);
		g_pak.fd = -1;
#else
		fclose(g_pak.fp);
		g_pak.fp = NULL;
#endif
		return -1;
	}
	r4_pak_entry_t *ents = (r4_pak_entry_t *)malloc((size_t)(count ? count : 1) * sizeof(r4_pak_entry_t));
	char *strs = (char *)malloc((size_t)str_sz + 1u);
	if (!ents || !strs) {
		free(ents);
		free(strs);
#ifdef __vita__
		sceIoClose(g_pak.fd);
		g_pak.fd = -1;
#else
		fclose(g_pak.fp);
		g_pak.fp = NULL;
#endif
		return -1;
	}
	if (raw_seek_read(16u, ents, (size_t)count * sizeof(r4_pak_entry_t)) < 0 ||
	    raw_seek_read(16u + count * (uint32_t)sizeof(r4_pak_entry_t), strs, str_sz) < 0) {
		free(ents);
		free(strs);
#ifdef __vita__
		sceIoClose(g_pak.fd);
		g_pak.fd = -1;
#else
		fclose(g_pak.fp);
		g_pak.fp = NULL;
#endif
		return -1;
	}
	strs[str_sz] = '\0';
	g_pak.count = count;
	g_pak.str_size = str_sz;
	g_pak.entries = ents;
	g_pak.strings = strs;
	g_pak.open = 1;
	rf3_log("pak: mounted '%s' (%u files, %u KiB index)", path, count,
	        (unsigned)((count * sizeof(r4_pak_entry_t) + str_sz) / 1024u));
	return 0;
}

int r4_pak_init(const char *pak_path)
{
#ifdef __vita__
	if (!g_pak.mtx_ready) {
		if (sceKernelCreateLwMutex(&g_pak.mtx, "r4_pak_mtx", 0, 0, NULL) >= 0)
			g_pak.mtx_ready = 1;
	}
#endif
	pak_lock();
	if (g_pak.open) {
		pak_unlock();
		return 0;
	}
#ifdef __vita__
	snprintf(g_pak.root_dir, sizeof g_pak.root_dir, "app0:");
	if (try_open_pak_file("ux0:data/Rich4/rich4.pak") == 0) {
		pak_unlock();
		return 0;
	}
	if (pak_path && try_open_pak_file(pak_path) == 0) {
		pak_unlock();
		return 0;
	}
	if (try_open_pak_file("app0:assets/rich4.pak") == 0) {
		pak_unlock();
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
			pak_unlock();
			return 0;
		}
	}
	const char *fallbacks[] = { "assets/rich4.pak", "port/assets/rich4.pak", "../assets/rich4.pak", NULL };
	for (int i = 0; fallbacks[i]; i++) {
		if (try_open_pak_file(fallbacks[i]) == 0) {
			pak_unlock();
			return 0;
		}
	}
#endif
	pak_unlock();
	return -1;
}

void r4_pak_shutdown(void)
{
	pak_lock();
	if (g_pak.open) {
#ifdef __vita__
		if (g_pak.fd >= 0) {
			sceIoClose(g_pak.fd);
			g_pak.fd = -1;
		}
#else
		if (g_pak.fp) {
			fclose(g_pak.fp);
			g_pak.fp = NULL;
		}
#endif
		free(g_pak.entries);
		free(g_pak.strings);
		g_pak.entries = NULL;
		g_pak.strings = NULL;
		g_pak.count = 0;
		g_pak.str_size = 0;
		g_pak.open = 0;
	}
	pak_unlock();
#ifdef __vita__
	if (g_pak.mtx_ready) {
		sceKernelDeleteLwMutex(&g_pak.mtx);
		g_pak.mtx_ready = 0;
	}
#endif
}

static const r4_pak_entry_t *find_entry_locked(const char *rel)
{
	if (!g_pak.open || !g_pak.count)
		return NULL;
	int lo = 0, hi = (int)g_pak.count - 1;
	while (lo <= hi) {
		int mid = lo + ((hi - lo) >> 1);
		const r4_pak_entry_t *e = &g_pak.entries[mid];
		if (e->name_off >= g_pak.str_size)
			return NULL;
		const char *ename = g_pak.strings + e->name_off;
		int cmp = strcmp(rel, ename);
		if (cmp == 0)
			return e;
		if (cmp < 0)
			hi = mid - 1;
		else
			lo = mid + 1;
	}
	return NULL;
}

int r4_pak_exists(const char *rel_path)
{
	const char *rel = normalize_rel(rel_path);
	pak_lock();
	const r4_pak_entry_t *e = find_entry_locked(rel);
	pak_unlock();
	if (e)
		return 1;
	char full[768];
	snprintf(full, sizeof full, "%s/assets/%s", g_pak.root_dir, rel);
	size_t sz = 0;
	void *p = rf3_read_file(full, &sz);
	if (p) {
		free(p);
		return 1;
	}
	return 0;
}

void *r4_pak_read(const char *rel_path, size_t *out_size)
{
	if (out_size)
		*out_size = 0;
	if (!rel_path || !rel_path[0])
		return NULL;
	const char *rel = normalize_rel(rel_path);

	pak_lock();
	const r4_pak_entry_t *e = find_entry_locked(rel);
	if (e) {
		uint32_t d_off = e->data_off;
		uint32_t d_sz = e->data_size;
		uint8_t *buf = (uint8_t *)malloc((size_t)d_sz + 1u);
		if (!buf) {
			pak_unlock();
			return NULL;
		}
		int rc = raw_seek_read(d_off, buf, d_sz);
		pak_unlock();
		if (rc < 0) {
			free(buf);
			return NULL;
		}
		buf[d_sz] = 0;
		if (out_size)
			*out_size = (size_t)d_sz;
		return buf;
	}
	pak_unlock();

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
