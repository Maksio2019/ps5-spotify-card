/* Data shared by the cave and the payload. Plain 64-bit fields, same layout on both sides. */
#ifndef CAVE_CTX_H
#define CAVE_CTX_H
#include <stdint.h>

struct jsi_buf { uint64_t vtable, size, data; };
struct shared_ctrl { uint64_t vtable, strong, weak; };
struct shared_holder { uint64_t ptr, ctrl; };

/* A std::string that says "spcard" in both layouts found in libhermes:
 *  13.60: text or pointer at 0, size at 16, capacity at 24
 *   9.60: text or pointer at 8, size at 24, capacity at 32
 * A capacity below 16 means the text is inside. So 13.60 reads the text at 0, and 9.60 follows the pointer. */
struct both_string { char text[8]; uint64_t ptr, size, cap_or_size, cap; };

struct cave_ctx {
    uint64_t magic;      /* "SPCARD01" */
    uint64_t orig_eval;  /* what the vtable slot held before */
    uint64_t enabled;
    uint64_t seen, injected;
    uint64_t buf_vtable[4];
    struct shared_ctrl ctrl;
    struct jsi_buf script;
    struct shared_holder script_holder;
    struct both_string url;
};
#endif
