#ifndef SERVER_H
#define SERVER_H
#include <stddef.h>

#ifndef DIR
#define DIR "/data/spotify-card"
#endif
#ifndef PORT
#define PORT 8098
#endif

extern void (*g_toast)(const char *); /* shows a short message on the console, may be NULL */
extern char g_key[33]; /* 32 hex digits, must be set before server_thread starts */

char *read_file(const char *path, size_t *len); /* caller frees; NULL if missing, empty or too large */
int exists(const char *path);
int listen_local(void);                         /* socket on 127.0.0.1, or -1 when the port is taken */
void *server_thread(void *socket);
#endif
