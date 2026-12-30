#!/bin/bash
# Builds out/spotify-card.elf. Needs ps5-payload-sdk (PS5_PAYLOAD_SDK, default /opt/ps5-payload-sdk).
set -euo pipefail
cd "$(dirname "$0")"
export PS5_PAYLOAD_SDK="${PS5_PAYLOAD_SDK:-/opt/ps5-payload-sdk}"
B=$(mktemp -d); trap 'rm -rf "$B"' EXIT
CC="$PS5_PAYLOAD_SDK/bin/prospero-clang"
mkdir -p ../out
"$CC" -O2 -fPIE -fvisibility=hidden -fdirect-access-external-data -fno-stack-protector -fno-asynchronous-unwind-tables \
  -fno-exceptions -ffreestanding -fno-builtin -mno-red-zone -Wall -Wextra -Werror -c cave.c -o "$B/cave.o"
if readelf -rW "$B/cave.o" | grep -E 'GOTPCREL|PLT32|R_X86_64_(32|32S|64)\b'; then echo "cave has relocations that do not survive flattening" >&2; exit 1; fi
LD=$(command -v ld.lld || command -v ld.lld-18); OC=$(command -v llvm-objcopy || command -v llvm-objcopy-18 || command -v objcopy)
"$LD" -T cave.ld -nostdlib "$B/cave.o" -o "$B/cave.elf"
"$OC" -O binary "$B/cave.elf" "$B/cave.bin"
python3 -I - "$B" ../js/spcard.js <<'PY'
import re, subprocess, sys
b, js = sys.argv[1:]
cave = open(b + '/cave.bin', 'rb').read()
syms = {}
for l in subprocess.check_output(['nm', b + '/cave.elf'], text=True).splitlines():
    p = l.split()
    if len(p) == 3 and p[2].startswith('sp_'): syms[p[2]] = int(p[0], 16)
assert len(syms) == 4 and len(cave) < 0x4000
arr = lambda d: ','.join(map(str, d))
with open(b + '/cave_embed.h', 'w') as f:
    for k, v in syms.items(): f.write('#define CAVE_%s 0x%xu\n' % (k.upper(), v))
    f.write('static const unsigned char cave_bin[] = {%s};\n' % arr(cave))
src = open(js, 'rb').read()
assert src.count(b'@SPCARD_KEY@') == 1
cap = int(re.search(r'#define SCRIPT_CAP (0x[0-9a-f]+)u', open('main.c').read()).group(1), 16)
assert len(src) + 32 < cap, 'the script is too large for SCRIPT_CAP in main.c, the PS5 would not take it'
open(b + '/script_embed.h', 'w').write('static const unsigned char spcard_js[] = {%s};\n' % arr(src))
open('../out/cave.bin', 'wb').write(cave); open('../out/cave_syms.h', 'w').write(''.join('#define CAVE_%s 0x%xu\n' % (k.upper(), v) for k, v in syms.items()))
print('cave', len(cave), 'bytes, script', len(src), 'bytes')
PY
# For the log: what was set by the caller, or the last tag and the commit. A release is built before its tag exists,
# so there it has to be set: VERSION=v0.5.0 payload/build.sh
VERSION=${VERSION:-$(git describe --tags --always --dirty 2>/dev/null || echo unknown)}
"$CC" -O2 -Wall -Wextra -DVERSION="\"$VERSION\"" -I"$B" main.c server.c -lpthread -lkernel_sys -o ../out/spotify-card.elf
ls -l ../out/spotify-card.elf
