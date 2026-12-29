"""Builds payload/server.c for Linux and checks who it answers."""
import http.client, os, socket, subprocess, sys, tempfile, time
here = os.path.dirname(os.path.abspath(__file__))
d = tempfile.mkdtemp(); data = d + "/data"; os.makedirs(data + "/dev")
key = "0123456789abcdef" * 2
open(d + "/t.c", "w").write("""#include <string.h>
#include <stdint.h>
#include <stdio.h>
#include "server.h"
static void show(const char *m){FILE *f=fopen(DIR "/toast.txt","w");if(f){fputs(m,f);fclose(f);}}
int main(void){g_toast=show;strcpy(g_key,"%s");int s=listen_local();if(s<0)return 3;server_thread((void*)(intptr_t)s);}""" % key)
subprocess.check_call(["clang-18", "-g", "-fsanitize=address,undefined", "-Wall", "-Wextra", "-Werror", '-DDIR="%s"' % data, "-DPORT=18098", "-DOLD_PORT=18097", "-I" + here + "/../payload", d + "/t.c", here + "/../payload/server.c", "-lpthread", "-o", d + "/t"])
open(data + "/session.json", "w").write('{"token":"secret"}')
p = subprocess.Popen([d + "/t"]); time.sleep(0.5)
bad = 0
def ok(what, a, b):
    global bad
    print("ok  " if a == b else "FAIL", what, "" if a == b else (a, b)); bad += a != b
def ask(method, path, headers, body=None):
    c = http.client.HTTPConnection("127.0.0.1", 18098, timeout=8); c.request(method, path, body, headers); r = c.getresponse(); return r.status, r.read()
K = {"X-Spcard": key}
try:
    ok("session with key", ask("GET", "/session", K), (200, b'{"token":"secret"}'))
    ok("session without key", ask("GET", "/session", {}), (403, b""))
    ok("session with wrong key", ask("GET", "/session", {"X-Spcard": key[:-1] + "0"}), (403, b""))
    ok("session with shortened key", ask("GET", "/session", {"X-Spcard": key[:8]}), (403, b""))
    ok("key in the body does not count", ask("POST", "/log", {}, "\r\nX-Spcard: %s\r\n" % key), (403, b""))
    ok("other files", ask("GET", "/../../etc/passwd", K)[0], 404)
    ok("no dev command", ask("GET", "/dev", K)[0], 404)
    open(data + "/dev/cmd.js", "w").write("return 1")
    ok("dev command", ask("GET", "/dev", K), (200, b"return 1"))
    big = "x" * 60000
    ok("dev result", ask("POST", "/dev", K, big)[0], 200)
    ok("dev result saved", open(data + "/dev/out.txt").read(), big + "\n")
    ok("log", (ask("POST", "/log", K, "hello")[0], open(data + "/card.txt").read()), (200, "hello\n"))
    ok("message shown", (ask("POST", "/toast", K, "Added")[0], open(data + "/toast.txt").read()), (200, "Added"))
    ok("message needs the key, and is short", (ask("POST", "/toast", {}, "x")[0], ask("POST", "/toast", K, "x" * 201)[0], open(data + "/toast.txt").read()), (403, 400, "Added"))
    L = '{"canonical_username":"a","credentials":"b"}'; path = data + "/login.json"
    ok("no login yet", ask("GET", "/login", K)[0], 404)
    ok("login needs the key", (ask("POST", "/login", {}, L)[0], os.path.exists(path)), (403, False))
    ok("login saved", (ask("POST", "/login", K, L)[0], ask("GET", "/login", K)), (200, (200, L.encode())))
    ok("login readable by its owner only", oct(os.stat(path).st_mode & 0o777), "0o600")
    ok("login not given without key", ask("GET", "/login", {}), (403, b""))
    ok("junk is not saved", (ask("POST", "/login", K, "x")[0], ask("POST", "/login", K, "{" + "x" * 5000)[0], open(path).read()), (500, 500, L))
    L2 = L.replace('"b"', '"new"')
    ok("a login that works is kept", (ask("POST", "/login", K, L2)[0], open(path).read()), (200, L))
    ask("POST", "/login-failed", K, "")
    ok("a failed login is replaced", (ask("POST", "/login", K, L2)[0], open(path).read()), (200, L2))
    ok("and the new one is kept again", (ask("POST", "/login", K, L)[0], open(path).read()), (200, L2))
    H = '{"user":"a","shelves":"%s"}' % ("\u00e9" * 60000); shelf = data + "/shelves.json"
    ok("shelves need the key", (ask("POST", "/shelves", {}, H.encode())[0], ask("GET", "/shelves", {})[0], os.path.exists(shelf)), (403, 403, False))
    ok("shelves saved", (ask("POST", "/shelves", K, H.encode())[0], ask("GET", "/shelves", K)), (200, (200, H.encode())))
    ok("shelves readable by their owner only", oct(os.stat(shelf).st_mode & 0o777), "0o600")
    j = socket.create_connection(("127.0.0.1", 18098)); j.sendall(("POST /shelves HTTP/1.1\r\nX-Spcard: %s\r\nContent-Length: 500\r\n\r\n{half" % key).encode()); j.shutdown(1); j.recv(100); j.close()
    ok("half a request does not replace them", open(shelf, encoding="utf-8").read() == H, True)
    other = L.replace('"a"', '"ab"')
    ok("another user replaces it", (ask("POST", "/login", K, other)[0], open(path).read(), os.path.exists(shelf)), (200, other, False))
    ask("POST", "/shelves", K, H.encode())
    ok("only one card starts the player", (ask("POST", "/start", K, "")[0], ask("POST", "/start", K, "")[0]), (200, 409))
    ok("login kept: nobody was seen signed in", (ask("POST", "/signed-out", K, "0")[0], os.path.exists(path)), (409, True))
    ask("POST", "/seen", K, "7")
    ok("login kept: another player", (ask("POST", "/signed-out", K, "8")[0], os.path.exists(path)), (409, True))
    ok("login deleted after signing out", (ask("POST", "/signed-out", K, "7")[0], os.path.exists(path), os.path.exists(path + ".new"), os.path.exists(shelf)), (200, False, False, False))
    ok("no shelves without a login", (ask("POST", "/shelves", K, H.encode())[0], os.path.exists(shelf)), (409, False))
    sets = data + "/settings.json"
    ok("no settings yet", ask("GET", "/settings", K)[0], 404)
    ok("settings need the key", (ask("POST", "/settings", {}, "{}")[0], ask("GET", "/settings", {})[0], os.path.exists(sets)), (403, 403, False))
    ok("settings saved, also without a login", (ask("POST", "/settings", K, '{"confirm":true}')[0], ask("GET", "/settings", K)), (200, (200, b'{"confirm":true}')))
    ok("junk does not replace them", (ask("POST", "/settings", K, "x")[0], ask("POST", "/settings", K, "{" + "x" * 5000)[0], open(sets).read()), (409, 409, '{"confirm":true}'))
    s = socket.create_connection(("127.0.0.1", 18098)); s.sendall(b"GET /session HTT"); t = time.time()
    ok("a stuck client does not block the rest", ask("GET", "/session", K)[0], 200); ok("recovered in time", time.time() - t < 5, True)
    for junk in (b"\r\n\r\n", b"POST /log HTTP/1.1\r\nContent-Length: -5\r\n\r\n", b"POST /log HTTP/1.1\r\nContent-Length: 99999999999\r\n\r\n", b"A" * 200000):
        j = socket.create_connection(("127.0.0.1", 18098))
        try: j.sendall(junk); j.shutdown(1); j.recv(100)
        except OSError: pass
        j.close()
    ok("alive after junk", (p.poll(), ask("GET", "/session", K)[0]), (None, 200))
    ok("second copy refuses to start", subprocess.call([d + "/t"]), 3)
finally: p.kill()
p.wait()

# A newer copy takes over. As in main.c, a copy looks for the file "stop" and then ends. "deaf" does not.
open(d + "/r.c", "w").write("""#include <string.h>
#include <unistd.h>
#include "server.h"
int main(int n,char **a){int s=n>2&&!strcmp(a[2],"old")?listen_local():listen_or_replace(a[1]);if(s<0)return -s;
while(n>2&&!strcmp(a[2],"deaf")||!exists(DIR "/stop")){if(other_copy_took_over())return 7;usleep(100000);}return 0;}""")
open(d + "/old.c", "w").write("""#include <stdint.h>
#include <string.h>
#include <pthread.h>
#include <unistd.h>
#include "server.h"
int main(int n,char **a){pthread_t t;int s=listen_or_replace(a[1]);if(s<0)return -s;strcpy(g_key,"k");pthread_create(&t,0,server_thread,(void*)(intptr_t)s);
while(n>2||!exists(DIR "/stop"))usleep(100000);return 0;}""")
subprocess.check_call(["clang-18", "-g", "-fsanitize=address,undefined", "-Wall", "-Wextra", "-Werror", "-Wno-logical-op-parentheses", '-DDIR="%s"' % data, "-DPORT=18098", "-DOLD_PORT=18097", "-DSTOP_TRIES=10", "-I" + here + "/../payload", d + "/r.c", here + "/../payload/server.c", "-lpthread", "-o", d + "/r"])
# A copy up to v0.6.1: the same code on the old port, where it knows nothing of another one.
subprocess.check_call(["clang-18", "-g", "-w", '-DDIR="%s"' % data, "-DPORT=18097", "-DOLD_PORT=18096", "-I" + here + "/../payload", d + "/old.c", here + "/../payload/server.c", "-lpthread", "-o", d + "/old"])
def start(*a): q = subprocess.Popen([d + "/r", *a]); time.sleep(0.6); return q
def running(): return open(data + "/running").read()
old = start("x", "old"); one = start("one"); two = None
try:
    ok("a copy that writes no name is replaced", (old.wait(5), one.poll(), running()), (0, None, "%d one" % one.pid))
    ok("no request to stop is left", os.path.exists(data + "/stop"), False)
    ok("the same build is left alone", (subprocess.call([d + "/r", "one"], timeout=5), one.poll()), (1, None))
    two = start("two", "deaf")
    ok("another build replaces it", (one.wait(5), two.poll(), running()), (0, None, "%d two" % two.pid))
    ok("one that does not stop keeps the port", (subprocess.call([d + "/r", "three"], timeout=9), two.poll(), os.path.exists(data + "/stop"), running()), (2, None, False, "%d two" % two.pid))
    two.kill(); two.wait(); old = start("x", "old"); one = start("two")
    ok("a name left behind by a dead copy does not count", (old.wait(5), one.poll(), running()), (0, None, "%d two" % one.pid))
    one.kill(); one.wait()

    # The port changed after v0.6.1, so the two do not meet there.
    def start_old(*a): q = subprocess.Popen([d + "/old", *a]); time.sleep(0.6); return q
    old = start_old("v0.6.1"); one = start("one")
    ok("a copy on the old port is replaced", (old.wait(5), one.poll(), running(), os.path.exists(data + "/stop")), (0, None, "%d one" % one.pid, False))
    old = start_old("v0.6.1")
    ok("an old copy loaded later takes over", (one.wait(5), old.poll()), (7, None))
    old.kill(); old.wait(); old = start_old("v0.6.1", "deaf")
    ok("one on the old port that does not stop", (subprocess.call([d + "/r", "one"], timeout=20), old.poll(), os.path.exists(data + "/stop")), (2, None, False))
    old.kill(); old.wait()
    # WelcomeHub on the old port, on all addresses as it does.
    import http.server, threading
    class Hub(http.server.BaseHTTPRequestHandler):
        code = 200
        def do_GET(self): self.send_response(Hub.code); self.end_headers(); self.wfile.write(b"hub")
        def log_message(self, *a): pass
    hub = http.server.ThreadingHTTPServer(("0.0.0.0", 18097), Hub); threading.Thread(target=hub.serve_forever, daemon=True).start()
    for Hub.code in (200, 403):
        t = time.time(); one = start("one")
        ok("WelcomeHub there is left alone, answer %d" % Hub.code, (one.poll(), running(), os.path.exists(data + "/stop")), (None, "%d one" % one.pid, False))
        one.kill(); one.wait()
    hub.shutdown(); hub.server_close()
finally:
    for q in (old, one, two):
        if q and q.poll() is None: q.kill()
import re
number = lambda f, x: re.search(x, open(here + "/../" + f).read()).group(1)
ok("script and payload use the same port", number("js/spcard.js", r"LOCAL = 'http://127\.0\.0\.1:(\d+)'"), number("payload/server.h", r"#define PORT (\d+)"))
print("FAILED" if bad else "ALL PASSED"); sys.exit(bad != 0)
