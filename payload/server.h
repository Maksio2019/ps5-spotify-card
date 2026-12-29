#ifndef SERVER_H
#define SERVER_H
#include <stddef.h>

#ifndef DIR
#define DIR "/data/spotify-card"
#endif
/* Up to v0.6.1 this was 8098, which ps5-wh-widgets (WelcomeHub) uses too. js/spcard.js has the number as well (LOCAL). */
#ifndef PORT
#define PORT 8947
#endif
#ifndef OLD_PORT
#define OLD_PORT 8098
#endif

extern void (*g_toast)(const char *); /* shows a short message on the console, may be NULL */
extern char g_key[33]; /* 32 hex digits, must be set before server_thread starts */

char *read_file(const char *path, size_t *len); /* caller frees; NULL if missing, empty or too large */
int exists(const char *path);
int listen_local(void);                         /* socket on 127.0.0.1, or -1 when the port is taken */
int listen_or_replace(const char *build);       /* the same, but a running copy of another build is asked to stop first.
                                                   -1: this build is running already, -2: the other one did not stop */
int other_copy_took_over(void);                 /* an older version was loaded after this one */
void *server_thread(void *socket);
#endif
