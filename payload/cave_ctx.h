/* Data shared by the cave and the payload. Plain 64-bit fields, same layout on both sides. */
#ifndef CAVE_CTX_H
#define CAVE_CTX_H
#include <stdint.h>

struct jsi_buf { uint64_t vtable, size, data; };
struct shared_ctrl { uint64_t vtable, strong, weak; };
struct shared_holder { uint64_t ptr, ctrl; };

struct cave_ctx {
    uint64_t magic;      /* "SPCARD01" */
    uint64_t orig_eval;  /* what the vtable slot held before */
    uint64_t enabled;
    uint64_t seen, injected;
    uint64_t buf_vtable[4];
    struct shared_ctrl ctrl;
    struct jsi_buf script;
    struct shared_holder script_holder;
    uint8_t url[24];     /* libc++ short string */
};
#endif
