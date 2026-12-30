/*
 * Spotify in the PS5 music card.
 *
 * Installs js/spcard.js into the music card of SceShellUI and keeps it there
 * when SceShellUI restarts. Also runs a tiny HTTP server on 127.0.0.1 that only
 * the injected script can use: every request needs a key made at start.
 *
 * Attach, remote mmap and hook discovery are adapted from ps5-discord-ng
 * (MIT, see LICENSE.ps5-discord-ng).
 */
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <machine/reg.h>
#include <netinet/in.h>
#include <pthread.h>
#include <signal.h>
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/ptrace.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysctl.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#include <ps5/kernel.h>
#include <ps5/mdbg.h>

#include "cave_ctx.h"
#include "cave_embed.h"
#include "script_embed.h"
#include "remote.h"
#include "server.h"
#include "shellui_coord.h"

#define CAVE_SIZE  0x4000u
#define SCRIPT_CAP 0x60000u

#ifndef VERSION /* set by build.sh */
#define VERSION "unknown"
#endif

typedef struct notify_request { char useless[45]; char message[3075]; } notify_request_t;
int sceKernelSendNotificationRequest(int, notify_request_t *, size_t, int);

static pthread_mutex_t g_log_mtx = PTHREAD_MUTEX_INITIALIZER;

static void say(const char *fmt, ...) {
    char line[1024];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(line, sizeof(line), fmt, ap);
    va_end(ap);
    pthread_mutex_lock(&g_log_mtx);
    FILE *f = fopen(DIR "/log.txt", "a");
    if (f) {
        fprintf(f, "%ld %s\n", (long)time(NULL), line);
        fclose(f);
    }
    pthread_mutex_unlock(&g_log_mtx);
    printf("[spotify-card] %s\n", line);
}

static void toast(const char *msg) {
    notify_request_t r;
    memset(&r, 0, sizeof(r));
    snprintf(r.message, sizeof(r.message), "%s", msg);
    sceKernelSendNotificationRequest(0, &r, sizeof(r), 0);
}

/* ---- process access ---- */

static int named(const uint8_t *p, int size, const char *n, size_t nl) {
    for (int i = 0; i + (int)nl + 1 <= size; i++)
        if (p[i] == (uint8_t)n[0] && !memcmp(p + i, n, nl) && !p[i + nl]) return 1;
    return 0;
}

static pid_t find_pid(const char *comm) {
    int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PROC, 0};
    pid_t found = -1;
    size_t sz = 0;
    if (sysctl(mib, 4, NULL, &sz, NULL, 0)) return -1;
    sz += 0x4000;
    uint8_t *buf = malloc(sz);
    if (!buf) return -1;
    if (sysctl(mib, 4, buf, &sz, NULL, 0)) { free(buf); return -1; }
    for (uint8_t *p = buf; p + 76 <= buf + sz;) {
        int ss = *(int *)p;
        if (ss < 76 || p + ss > buf + sz) break;
        pid_t pid = *(pid_t *)(p + 72);
        if (pid != getpid() && named(p, ss, comm, strlen(comm))) found = pid;
        p += ss;
    }
    free(buf);
    return found;
}

static int rd(pid_t pid, uintptr_t a, void *o, size_t l) { return mdbg_copyout(pid, (intptr_t)a, o, l); }
static int wr(pid_t pid, uintptr_t a, const void *s, size_t l) {
    struct ptrace_io_desc io = {.piod_op = PIOD_WRITE_D, .piod_offs = (void *)a, .piod_addr = (void *)s, .piod_len = l};
    return pt(PT_IO, pid, &io, 0);
}

/* ---- finding Hermes' evaluateJavaScript slot ---- */

#define X 0x100
static const uint16_t SIG_EVAL[] = {0x55,0x48,0x89,0xe5,0x41,0x56,0x53,0x48,0x83,0xec,0x20,0x4c,0x8b,0x35,X,X,X,X,0x48,0x89,0xfb,0x49,0x89,0xc8,0xc5,0xf8,0x57,0xc0};
static const uint16_t SIG_PREP[] = {0x55,0x48,0x89,0xe5,0x41,0x57,0x41,0x56,0x41,0x55,0x41,0x54,0x53,0x48,0x83,0xec,0x48,0x4c,0x8b,0x25,X,X,X,X,0xc5,0xf8,0x57,0xc0,0x49,0x89,0xce};
static const uint16_t SIG_EPREP[] = {0x55,0x48,0x89,0xe5,0x41,0x57,0x41,0x56,0x41,0x55,0x41,0x54,0x53,0x48,0x81,0xec,0xa8,0x01,0x00,0x00,0x48,0x8b,0x05,X,X,X,X,0x49,0x89,0xf6};
/* The same two on 9.60, where they were compiled differently. The first pattern fits both. */
static const uint16_t SIG_PREP_960[] = {0x55,0x48,0x89,0xe5,0x41,0x57,0x41,0x56,0x41,0x54,0x53,0x48,0x83,0xec,0x50,0x4c,0x8b,0x25,X,X,X,X,0x49,0x89,0xd6,0x49,0x89,0xf7,0x48,0x89,0xfb,0xc5,0xf8,0x57,0xc0};
static const uint16_t SIG_EPREP_960[] = {0x55,0x48,0x89,0xe5,0x41,0x57,0x41,0x56,0x41,0x55,0x41,0x54,0x53,0x48,0x81,0xec,0xa8,0x01,0x00,0x00,0x48,0x8b,0x05,X,X,X,X,0x48,0x89,0xbd,0x38,0xfe,0xff,0xff};
#define COUNT(a) (sizeof(a) / sizeof((a)[0]))

static intptr_t find_sig(const uint8_t *b, size_t n, const uint16_t *s, size_t l) {
    intptr_t hit = -1;
    for (size_t i = 0; i + l <= n; i++) {
        size_t k = 0;
        while (k < l && (s[k] == X || b[i + k] == s[k])) k++;
        if (k == l) { if (hit >= 0) return -1; hit = (intptr_t)i; }
    }
    return hit;
}

static int matches(const uint8_t *b, const uint16_t *s, size_t l) {
    for (size_t k = 0; k < l; k++)
        if (s[k] != X && b[k] != s[k]) return 0;
    return 1;
}

/* Where things are inside libhermes, as distances from its start. The same for every start of
 * SceShellUI, so the search runs once and later only the places it found are checked. */
static struct { uintptr_t ev, pr, ep, slot; } g_found;

static int has_sig(pid_t pid, uintptr_t a, const uint16_t *s, size_t l) {
    uint8_t b[64];
    return l <= sizeof(b) && !rd(pid, a, b, l) && matches(b, s, l);
}
#define HAS(pid, a, s) has_sig(pid, a, s, COUNT(s))
#define FIND(b, n, s) find_sig(b, n, s, COUNT(s))

/* 1 when the slot found earlier is right for this process too. */
static int slot_valid(pid_t pid, uintptr_t base) {
    uint64_t pair[2] = {base + g_found.pr, base + g_found.ep}, seen[2];
    return g_found.slot && !rd(pid, base + g_found.slot + 8, seen, 16) && !memcmp(seen, pair, 16) &&
           HAS(pid, base + g_found.ev, SIG_EVAL) &&
           (HAS(pid, base + g_found.pr, SIG_PREP) || HAS(pid, base + g_found.pr, SIG_PREP_960)) &&
           (HAS(pid, base + g_found.ep, SIG_EPREP) || HAS(pid, base + g_found.ep, SIG_EPREP_960));
}

/* The first search is slow: each protection query walks the memory map of the process from its
 * start. It still has to run while the process is stopped, because a running one changes that map. */
static uintptr_t find_slot(pid_t pid, uintptr_t base) {
    if (slot_valid(pid, base)) return base + g_found.slot;
    uintptr_t end = base, text_end = 0;
    for (; end - base < 0x800000u; end += 0x4000u) { /* PS5 memory pages are 16 KB */
        int pr = kernel_get_vmem_protection(pid, (intptr_t)end, 1);
        if (pr < 0) break;
        if (!text_end && !(pr & PROT_EXEC)) text_end = end;
    }
    size_t n = end - base, tn = text_end ? text_end - base : 0;
    if (tn < 0x1000u || n < 0x10000u) { say("libhermes bounds look wrong (%zx/%zx)", tn, n); return 0; }
    uint8_t *m = malloc(n);
    if (!m) return 0;
    for (size_t o = 0; o < n; o += 0x40000u)
        if (rd(pid, base + o, m + o, n - o < 0x40000u ? n - o : 0x40000u)) { say("cannot read libhermes"); free(m); return 0; }
    intptr_t ev = FIND(m, tn, SIG_EVAL), pr = FIND(m, tn, SIG_PREP), ep = FIND(m, tn, SIG_EPREP);
    if (pr < 0 && ep < 0) { pr = FIND(m, tn, SIG_PREP_960); ep = FIND(m, tn, SIG_EPREP_960); }
    uintptr_t slot = 0;
    int hits = 0;
    if (ev >= 0 && pr >= 0 && ep >= 0) {
        uint64_t pair[2] = {base + (uintptr_t)pr, base + (uintptr_t)ep};
        for (size_t i = tn + 8; i + 16 <= n; i += 8)
            if (!memcmp(m + i, pair, 16)) { slot = base + i - 8; hits++; }
        if (hits != 1) slot = 0;
    }
    if (!slot) {
        say("evaluateJavaScript not found (%ld %ld %ld), %d tables, code %zx of %zx", (long)ev, (long)pr, (long)ep, hits, tn, n);
        /* What stands beside its address helps to add another firmware. */
        uint64_t at = base + (uintptr_t)ev, beside[3];
        for (size_t i = tn; ev >= 0 && i + 24 <= n; i += 8) {
            memcpy(beside, m + i, 24);
            if (beside[0] == at) say("its address is at %zx, followed by %lx %lx", i, (unsigned long)(beside[1] - base), (unsigned long)(beside[2] - base));
        }
    }
    else {
        g_found.ev = (uintptr_t)ev; g_found.pr = (uintptr_t)pr; g_found.ep = (uintptr_t)ep;
        g_found.slot = slot - base;
    }
    free(m);
    return slot;
}

/* ---- install ---- */

/* The script from disk wins over the built-in one, so it can be changed over FTP. */
static char *load_script(size_t *len) {
    size_t n = 0;
    char *src = read_file(DIR "/spcard.js", &n);
    if (src) say("using %s/spcard.js (%zu bytes)", DIR, n);
    else {
        n = sizeof(spcard_js);
        src = malloc(n + 1);
        if (!src) return NULL;
        memcpy(src, spcard_js, n);
        src[n] = 0;
    }
    char *k = strstr(src, "@SPCARD_KEY@");
    if (k) {
        size_t tail = n - (size_t)(k - src) - 12;
        char *out = malloc(n + 32);
        if (out) {
            size_t head = (size_t)(k - src);
            memcpy(out, src, head);
            memcpy(out + head, g_key, 32);
            memcpy(out + head + 32, k + 12, tail + 1);
            n = head + 32 + tail;
        }
        free(src);
        src = out;
    }
    if (src && n + 1 > SCRIPT_CAP) { say("script too large"); free(src); return NULL; }
    *len = n;
    return src;
}

/* Returns 1 when newly hooked, 0 when only the script was refreshed, -1 on failure,
 * -2 when the library is not ready or no memory could be reserved: nothing was changed, so it can be tried again. */
static int install_attached(struct remote *t, uintptr_t gadget, const char *js, size_t n) {
    pid_t pid = t->pid;
    uint32_t h = 0;
    if (kernel_dynlib_handle(pid, "libhermes-0.11.sprx", &h)) { say("libhermes not loaded"); return -1; }
    uintptr_t base = (uintptr_t)kernel_dynlib_mapbase_addr(pid, h);
    int known = g_found.slot != 0;
    uintptr_t slot = base ? find_slot(pid, base) : 0;
    uint64_t cur = 0;
    /* Found before but not now: the library was loaded a moment ago and is not filled in yet. */
    if (!slot || rd(pid, slot, &cur, 8) || !cur) return known ? -2 : -1;

    uintptr_t script = remote_mmap(t, gadget, SCRIPT_CAP);
    int bad = script && wr(pid, script, js, n + 1);
    if (!script) { say("no memory for the script: %s (%d)", t->why, t->err); return -2; }
    if (bad) { say("cannot place the script"); return -1; }

    uintptr_t ours = (uintptr_t)cur - CAVE_SP_HOOK_EVAL;
    uint64_t magic = 0;
    if (!rd(pid, ours, &magic, 8) && !memcmp(&magic, "SPCARD01", 8)) {
        struct jsi_buf b = {ours + offsetof(struct cave_ctx, buf_vtable), n, script};
        if (wr(pid, ours + offsetof(struct cave_ctx, script), &b, sizeof(b))) return -1;
        say("already installed, script refreshed");
        return 0;
    }

    uintptr_t cave = remote_mmap(t, gadget, CAVE_SIZE);
    if (!cave) { say("no memory for the cave: %s (%d)", t->why, t->err); return -2; }
    uint8_t *img = calloc(1, CAVE_SIZE);
    if (!img) return -1;
    memcpy(img, cave_bin, sizeof(cave_bin));
    struct cave_ctx c = {
        .orig_eval = cur,
        .enabled = 1,
        .buf_vtable = {cave + CAVE_SP_BUF_DTOR, cave + CAVE_SP_BUF_DTOR, cave + CAVE_SP_BUF_SIZE, cave + CAVE_SP_BUF_DATA},
        .ctrl = {0, 0x40000000, 0x40000000},
        .script = {cave + offsetof(struct cave_ctx, buf_vtable), n, script},
        .script_holder = {cave + offsetof(struct cave_ctx, script), cave + offsetof(struct cave_ctx, ctrl)},
        .url = {.text = "spcard", .ptr = cave + offsetof(struct cave_ctx, url), .size = 6, .cap_or_size = 6, .cap = 0x1f},
    };
    memcpy(&c.magic, "SPCARD01", 8);
    memcpy(img, &c, sizeof(c));
    bad = wr(pid, cave, img, CAVE_SIZE);
    free(img);
    if (bad || kernel_mprotect(pid, (intptr_t)cave, CAVE_SIZE, PROT_READ | PROT_EXEC | PROT_WRITE)) { say("cannot place the cave"); return -1; }

    int prot = kernel_get_vmem_protection(pid, (intptr_t)slot, 8);
    kernel_set_vmem_protection(pid, (intptr_t)slot, 8, (prot < 0 ? 0 : prot) | PROT_READ | PROT_WRITE);
    uint64_t target = cave + CAVE_SP_HOOK_EVAL, check = 0;
    bad = wr(pid, slot, &target, 8);
    if (prot >= 0) kernel_set_vmem_protection(pid, (intptr_t)slot, 8, prot);
    if (bad || rd(pid, slot, &check, 8) || check != target) { say("cannot set the hook"); return -1; }
    say("hooked: slot %#lx, cave %#lx, previous %#lx", (unsigned long)slot, (unsigned long)cave, (unsigned long)cur);
    return 1;
}

static int install_once(pid_t pid) {
    int lock = shellui_coord_attach_lock(5000);
    if (lock < 0) { say("another payload is busy with SceShellUI"); return -1; }
    int rc = -1;
    size_t n = 0;
    uintptr_t gadget = remote_gadget(pid);
    if (!gadget) say("no system call to borrow");
    char *js = gadget ? load_script(&n) : NULL; /* before the menus are stopped */
    for (int i = 0; js && i < 30 && find_pid("SceShellUI") == pid; i++) {
        struct remote t;
        int64_t before = remote_ms(), stopped;
        if (!remote_attach(&t, pid)) {
            stopped = remote_ms();
            rc = install_attached(&t, gadget, js, n);
            if (remote_detach(&t)) { say("detach failed: %s (%d)", t.why, t.err); rc = -1; }
            say("stopping took %ld ms, held for %ld ms, %d signals passed on", (long)(stopped - before), (long)(remote_ms() - stopped), t.passed);
            break;
        }
        if (strcmp(t.why, "attach")) { say("cannot stop SceShellUI: %s (%d)", t.why, t.err); break; }
        usleep(150000);
    }
    free(js);
    shellui_coord_attach_unlock(lock);
    return rc;
}

static int install(pid_t pid) {
    int rc = -1;
    for (int i = 0; i < 6; i++) {
        if (i) { usleep(250000); say("trying again (%d)", i); }
        rc = install_once(pid);
        if (rc != -2 || find_pid("SceShellUI") != pid) break;
    }
    return rc;
}

static int hermes_ready(pid_t pid) {
    uint32_t h = 0;
    return !kernel_dynlib_handle(pid, "libhermes-0.11.sprx", &h) && h;
}

/* ---- main ---- */

static long uptime(void) {
    struct timespec t;
    return clock_gettime(CLOCK_MONOTONIC, &t) ? -1 : (long)t.tv_sec;
}

int main(void) {
    signal(SIGPIPE, SIG_IGN);
    syscall(SYS_thr_set_name, -1, "spotify-card.elf");
    mkdir(DIR, 0755);
    int s = listen_or_replace(__DATE__ " " __TIME__);
    if (s < 0) { toast(s == -1 ? "Spotify card: already running" : "Spotify card: the copy that is running did not stop"); return 0; }

    uint8_t rnd[16];
    arc4random_buf(rnd, sizeof(rnd));
    for (int i = 0; i < 16; i++) snprintf(g_key + i * 2, 3, "%02x", rnd[i]);
    /* After a freeze the ELF is often loaded again before anybody looks at the logs, so one load back is kept. */
    rename(DIR "/log.txt", DIR "/log.old.txt");
    if (rename(DIR "/card.txt", DIR "/card.old.txt")) unlink(DIR "/card.old.txt"); /* None from that load. */
    unlink(DIR "/stop");
    say("start, version %s, firmware %08x, console on for %ld s", VERSION, kernel_get_fw_version(), uptime());

    pthread_t t;
    g_toast = toast;
    pthread_create(&t, NULL, server_thread, (void *)(intptr_t)s);

    pid_t pid = find_pid("SceShellUI");
    int rc = pid > 0 && hermes_ready(pid) ? install(pid) : -1;
    if (rc < 0) { toast("Spotify card: install failed, see /data/spotify-card/log.txt"); return 1; }
    /* The card is already loaded, so the menus have to start once more with the hook in place. */
    /* One second for the notice, without the usual 3.5 seconds of waiting for other payloads. */
    shellui_coord_request("Spotify card", pid, SHELLUI_COORD_IMMEDIATE, SHELLUI_COORD_IMMEDIATE);

    time_t restarts[4] = {0};
    for (unsigned tick = 0;; tick++) {
        usleep(200000);
        shellui_coord_tick(pid, toast);
        /* Once a second. Looking more often after a restart made the menus crash (2 of 2 loads on 13.60). */
        if (tick % 5) continue;
        if (exists(DIR "/stop")) { say("stopped on request"); toast("Spotify card: stopped"); return 0; }
        if (other_copy_took_over()) { say("another copy was loaded"); return 0; }
        pid_t now = find_pid("SceShellUI");
        if (now <= 0 || now == pid) continue;
        int planned = shellui_coord_was_intentional(pid);
        pid = now;
        if (!planned) {
            memmove(restarts, restarts + 1, sizeof(restarts) - sizeof(restarts[0]));
            restarts[3] = time(NULL);
            if (restarts[1] && restarts[3] - restarts[1] < 120) {
                say("SceShellUI restarted three times in two minutes, giving up");
                toast("Spotify card: turned off, the menus kept restarting");
                return 1;
            }
        }
        say("SceShellUI restarted (%s), pid %d", planned ? "planned" : "unplanned", pid);
        for (int i = 0; i < 300 && find_pid("SceShellUI") == pid && !hermes_ready(pid); i++) usleep(50000);
        rc = install(pid);
        if (rc < 0) say("reinstall failed");
        else if (planned) toast("Spotify card: ready");
    }
}
