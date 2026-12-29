/* Files and the local HTTP server used by the injected script. No PS5 specifics, so it is tested on a PC. */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

#include "server.h"

#define DEV      DIR "/dev"
#define LOGIN    DIR "/login.json"
#define SHELVES  DIR "/shelves.json"
#define STOP     DIR "/stop"
#define RUNNING  DIR "/running"
#define SETTINGS DIR "/settings.json"
#define MAX_FILE 0x80000u

char g_key[33];
void (*g_toast)(const char *);

/* ---- files ---- */

char *read_file(const char *path, size_t *len) {
    int fd = open(path, O_RDONLY);
    if (fd < 0) return NULL;
    struct stat st;
    if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_size <= 0 || st.st_size > (off_t)MAX_FILE) { close(fd); return NULL; }
    char *b = malloc((size_t)st.st_size + 1);
    size_t n = 0;
    while (b && n < (size_t)st.st_size) {
        ssize_t r = read(fd, b + n, (size_t)st.st_size - n);
        if (r <= 0) break;
        n += (size_t)r;
    }
    close(fd);
    if (!b || n != (size_t)st.st_size) { free(b); return NULL; }
    b[n] = 0;
    if (len) *len = n;
    return b;
}

int exists(const char *p) { struct stat st; return stat(p, &st) == 0; }

/* ---- remembered Spotify login ----
 * `seen` is the player that was last seen signed in. If that same player is signed out later, the
 * user has signed out and the login is deleted. Any other signed-out player has just started. */

static long seen;

/* A saved login that works is never replaced: one saved after a song was started from the card
 * could still sign in later, but Spotify gave it no tokens. `failed` allows a new one. */
static int failed;

/* The script always writes the name first, so everything up to the first comma is the user. */
static int same_user(const char *a, const char *b) {
    const char *end = strchr(a, ',');
    return end && !strncmp(a, b, (size_t)(end - a) + 1);
}
static time_t last_start;

/* Readable by its owner only. The old file stays until the new one is complete. */
static int save_file(const char *path, const char *b, size_t n) {
    char tmp[256];
    snprintf(tmp, sizeof(tmp), "%s.new", path);
    unlink(tmp);
    int fd = open(tmp, O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (fd < 0) return 0;
    size_t done = 0;
    while (done < n) {
        ssize_t w = write(fd, b + done, n - done);
        if (w <= 0) break;
        done += (size_t)w;
    }
    int ok = done == n;
    ok = !fsync(fd) && ok;
    ok = !close(fd) && ok;
    if (ok && !rename(tmp, path)) return 1;
    unlink(tmp);
    return 0;
}

/* The last shelves, shown while the player signs in. They belong to the remembered login and go with it. */
static int save_shelves(const char *b, size_t n) {
    return n && b[0] == '{' && exists(LOGIN) && save_file(SHELVES, b, n);
}

/* What was chosen in the card's settings. Not part of the login, so it stays after signing out. */
static int save_settings(const char *b, size_t n) {
    return n && n <= 4096 && b[0] == '{' && save_file(SETTINGS, b, n);
}

static int save_login(const char *b, size_t n) {
    if (!n || n > 4096 || b[0] != '{') return 0;
    size_t have = 0;
    char *old = read_file(LOGIN, &have);
    int same = old && same_user(old, b);
    free(old);
    if (same && !failed) return 1;
    if (!same) unlink(SHELVES);
    if (!save_file(LOGIN, b, n)) return 0;
    failed = 0;
    return 1;
}

/* Two cards run at once. Only one may start the player or sign it in: a second start would end the first. */
static int may_start(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    if (last_start && t.tv_sec - last_start < 25) return 0;
    last_start = t.tv_sec ? t.tv_sec : 1;
    return 1;
}

/* ---- local server for the injected script ---- */

static void answer(int fd, int status, const char *type, const char *body, size_t len) {
    char h[256];
    int n = snprintf(h, sizeof(h), "HTTP/1.1 %d X\r\nContent-Type: %s\r\nContent-Length: %zu\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", status, type, len);
    if (send(fd, h, (size_t)n, MSG_NOSIGNAL) != n) return;
    while (len) {
        ssize_t w = send(fd, body, len, MSG_NOSIGNAL);
        if (w <= 0) return;
        body += w;
        len -= (size_t)w;
    }
}
static void answer_file(int fd, const char *path, const char *type) {
    size_t n = 0;
    char *b = read_file(path, &n);
    if (b) answer(fd, 200, type, b, n);
    else answer(fd, 404, type, "", 0);
    free(b);
}

static void serve_one(int fd) {
    static char req[0x40000];
    struct timeval tv = {3, 0};
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
    size_t n = 0, need = 0;
    char *body = NULL;
    while (n < sizeof(req) - 1) {
        ssize_t r = recv(fd, req + n, sizeof(req) - 1 - n, 0);
        if (r <= 0) break;
        n += (size_t)r;
        req[n] = 0;
        if (!body && (body = strstr(req, "\r\n\r\n"))) {
            body += 4;
            char *cl = strcasestr(req, "\r\ncontent-length:");
            long v = cl && cl < body ? strtol(cl + 17, NULL, 10) : 0;
            if (v < 0 || (size_t)v > sizeof(req)) return;
            need = (size_t)(body - req) + (size_t)v;
        }
        if (body && n >= need) break;
    }
    if (!body) return;
    /* A web page could reach this port too, so nothing is answered without the key. */
    char want[64];
    snprintf(want, sizeof(want), "\r\nx-spcard: %s\r\n", g_key);
    char *hit = strcasestr(req, want);
    if (!hit || hit + strlen(want) > body - 2) { answer(fd, 403, "text/plain", "", 0); return; }

    if (!strncmp(req, "GET /session ", 13)) answer_file(fd, DIR "/session.json", "application/json");
    else if (!strncmp(req, "GET /login ", 11)) answer_file(fd, LOGIN, "application/json");
    else if (!strncmp(req, "POST /login ", 12)) answer(fd, save_login(body, n - (size_t)(body - req)) ? 200 : 500, "text/plain", "", 0);
    else if (!strncmp(req, "GET /shelves ", 13)) answer_file(fd, SHELVES, "application/json");
    else if (!strncmp(req, "POST /shelves ", 14)) answer(fd, n == need && save_shelves(body, n - (size_t)(body - req)) ? 200 : 409, "text/plain", "", 0);
    else if (!strncmp(req, "GET /settings ", 14)) answer_file(fd, SETTINGS, "application/json");
    else if (!strncmp(req, "POST /settings ", 15)) answer(fd, n == need && save_settings(body, n - (size_t)(body - req)) ? 200 : 409, "text/plain", "", 0);
    else if (!strncmp(req, "POST /signed-out ", 17)) {
        int left = seen > 0 && strtol(body, NULL, 10) == seen;
        if (left) { unlink(LOGIN); unlink(SHELVES); seen = 0; }
        answer(fd, left ? 200 : 409, "text/plain", "", 0);
    } else if (!strncmp(req, "POST /login-failed ", 19)) {
        failed = 1;
        answer(fd, 200, "text/plain", "", 0);
    } else if (!strncmp(req, "POST /seen ", 11)) {
        seen = strtol(body, NULL, 10);
        answer(fd, 200, "text/plain", "", 0);
    } else if (!strncmp(req, "POST /toast ", 12)) {
        size_t len = n - (size_t)(body - req);
        int good = g_toast && len && len <= 200;
        if (good) g_toast(body);
        answer(fd, good ? 200 : 400, "text/plain", "", 0);
    } else if (!strncmp(req, "POST /start ", 12)) answer(fd, may_start() ? 200 : 409, "text/plain", "", 0);
    else if (!strncmp(req, "GET /dev ", 9)) answer_file(fd, DEV "/cmd.js", "text/plain");
    else if (!strncmp(req, "POST /log ", 10) || !strncmp(req, "POST /dev ", 10)) {
        int dev = req[6] == 'd';
        if (!dev || exists(DEV)) {
            FILE *f = fopen(dev ? DEV "/out.txt" : DIR "/card.txt", "a");
            if (f) {
                fwrite(body, 1, n - (size_t)(body - req), f);
                fputc('\n', f);
                fclose(f);
            }
        }
        answer(fd, 200, "text/plain", "", 0);
    } else answer(fd, 404, "text/plain", "", 0);
}

void *server_thread(void *arg) {
    int s = (int)(intptr_t)arg;
    for (;;) {
        int c = accept(s, NULL, NULL);
        if (c < 0) { usleep(200000); continue; }
        serve_one(c);
        close(c);
    }
    return NULL;
}

int listen_local(void) {
    int s = socket(AF_INET, SOCK_STREAM, 0), one = 1;
    if (s < 0) return -1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(PORT), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    if (bind(s, (struct sockaddr *)&a, sizeof(a)) || listen(s, 16)) { close(s); return -1; }
    return s;
}

/* ---- a newer copy takes over ----
 * RUNNING names the copy that has the port: its process and its build. Copies up to v0.4.0 do not write it,
 * but all of them stop when the file STOP appears. */

#ifndef STOP_TRIES
#define STOP_TRIES 100 /* 20 seconds: a copy looks once a second, but not while it waits for the menus to start. */
#endif

static int same_build_runs(const char *build) {
    char *b = read_file(RUNNING, NULL), *end = NULL;
    long pid = b ? strtol(b, &end, 10) : 0;
    int same = pid > 0 && pid != (long)getpid() && *end == ' ' && !strcmp(end + 1, build) && !kill((pid_t)pid, 0);
    free(b);
    return same;
}

/* Copies up to v0.6.1 have another port, so both could run at once. WelcomeHub can be at that port too. Only our copies
 * answer "HTTP/1.1 403 X" when the key is missing. */
static int old_copy_runs(void) {
    int s = socket(AF_INET, SOCK_STREAM, 0);
    if (s < 0) return 0;
    struct timeval tv = {4, 0};
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(OLD_PORT), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    static const char ask[] = "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n", ours[] = "HTTP/1.1 403 X\r\n";
    char got[sizeof(ours)] = {0};
    size_t n = 0;
    if (!connect(s, (struct sockaddr *)&a, sizeof(a)) && send(s, ask, sizeof(ask) - 1, MSG_NOSIGNAL) == (ssize_t)sizeof(ask) - 1)
        while (n < sizeof(ours) - 1) {
            ssize_t r = recv(s, got + n, sizeof(ours) - 1 - n, 0);
            if (r <= 0) break;
            n += (size_t)r;
        }
    close(s);
    return !strcmp(got, ours);
}

static int stop_old_copy(void) {
    if (!old_copy_runs()) return 1;
    int fd = open(STOP, O_WRONLY | O_CREAT, 0600), gone = 0;
    if (fd >= 0) close(fd);
    for (int i = 0; !gone && i < STOP_TRIES; i++) { usleep(200000); gone = !old_copy_runs(); }
    unlink(STOP);
    return gone;
}

/* The other way round: an older version finds its own port free and does not ask this copy to stop. */
int other_copy_took_over(void) {
    char *b = read_file(RUNNING, NULL);
    long pid = b ? strtol(b, NULL, 10) : 0;
    free(b);
    return pid > 0 && pid != (long)getpid() && !kill((pid_t)pid, 0);
}

int listen_or_replace(const char *build) {
    int s = listen_local();
    if (s < 0) {
        if (same_build_runs(build)) return -1;
        int fd = open(STOP, O_WRONLY | O_CREAT, 0600);
        if (fd >= 0) close(fd);
        for (int i = 0; s < 0 && i < STOP_TRIES; i++) { usleep(200000); s = listen_local(); }
        unlink(STOP);
        if (s < 0) return -2;
    }
    if (!stop_old_copy()) { close(s); return -2; }
    char line[128];
    int n = snprintf(line, sizeof(line), "%ld %s", (long)getpid(), build);
    if (n > 0 && (size_t)n < sizeof(line)) save_file(RUNNING, line, (size_t)n);
    return s;
}
