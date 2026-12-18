// r4_tex_worker.h -- Dedicated background texture decode worker thread (Core 1/2 on PS Vita, pthread on Desktop).
#pragma once

#include <stdint.h>

typedef struct {
	char path[192];
	uint8_t *px; /* NULL when missing/decode failed; caller frees via free() */
	int w;
	int h;
	int linear;
	int pinned;
	int fmt; /* R4_IMG_RGBA8888 or R4_IMG_RGB565 */
} r4_ready_tex_t;

void r4_tex_worker_init(void);
void r4_tex_worker_shutdown(void);

/* Enqueues a PAK texture for off-thread reading + NEON decoding + magenta cleanup.
 * Returns 1 if enqueued (or already queued/ready), 0 if queue full. Never blocks main thread. */
int r4_tex_worker_prefetch(const char *path, int linear, int pinned, int urgent);

/* Cancels queued low-priority background prefetch items (called on screen/map change). */
void r4_tex_worker_cancel_bg(void);

/* Non-blocking pop of next completed decoded RGBA image for main-thread GPU upload. Returns 1 if popped. */
int r4_tex_worker_pop_ready(r4_ready_tex_t *out);

/* If a specific path is already decoded in the ready ring, removes & returns it to avoid double decode. */
int r4_tex_worker_take_ready(const char *path, r4_ready_tex_t *out);

/* Number of ready decoded buffers currently waiting for GPU upload. */
int r4_tex_worker_ready_count(void);
