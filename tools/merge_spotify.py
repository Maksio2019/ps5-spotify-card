#!/usr/bin/env python3
"""Merges the pieces of a Spotify package from PROSPEROPatches into one PKG.

Put Piece 0, SC and CRC of one version into a folder, then:

    python3 merge_spotify.py <folder>

Without a folder it looks next to this script. The merged package lands in the
same folder. The pieces are only joined, nothing in them is changed.
"""
import os
import re
import struct
import sys

NAME = 'EP4950-PPSA05688_00-SPOTIFYMUSIC0000'
BLOCK = 0x10000     # the CRC file has one CRC32C for each 64 KiB of the merged package


def make_table():
    table = []
    for i in range(256):
        for _ in range(8):
            i = i >> 1 ^ (0x82F63B78 if i & 1 else 0)
        table.append(i)
    return table


TABLE = make_table()


def crc32c(data):
    crc, table = 0xFFFFFFFF, TABLE
    for byte in data:
        crc = crc >> 8 ^ table[(crc ^ byte) & 0xFF]
    return crc ^ 0xFFFFFFFF


def read_piece(folder, suffix, label):
    path = os.path.join(folder, NAME + suffix)
    if not os.path.isfile(path):
        raise ValueError(f'{label} is missing: {path}\nDownload it and keep the original filename.')
    with open(path, 'rb') as file:
        return file.read()


def details(sc):
    """Version and minimum firmware. Older versions are listed further down, so the first one counts."""
    head = sc[:0x100000]
    version = re.search(rb'"contentVersion"\s*:\s*"(\d\d\.\d{3}\.\d{3})"', head)
    firmware = re.search(rb'"requiredSystemSoftwareVersion"\s*:\s*"0x(\d\d)(\d\d)', head)
    if not version or not firmware:
        raise ValueError('No version found in the SC piece. Download it again.')
    return version[1].decode(), f'{int(firmware[1])}.{firmware[2].decode()}'


def merge(folder):
    main = read_piece(folder, '.pkg', 'Piece 0')
    sc = read_piece(folder, '_sc.pkg', 'SC')
    sums = read_piece(folder, '.crc', 'CRC')

    if main[:4] != b'\x7fFIH' or sc[:4] != b'\x7fCNT':
        raise ValueError('These are not the right files. You need Piece 0 and SC, not DP.')
    version, firmware = details(sc)
    print(f'Spotify {version}, needs firmware {firmware} or newer')

    # Piece 0 names the place where SC starts, which is its own length
    if struct.unpack_from('<Q', main, 0x58)[0] != len(main):
        raise ValueError('Piece 0 is incomplete. Download it again.')
    package = main + sc
    blocks = range(0, len(package), BLOCK)
    if len(sums) != 4 * len(blocks):
        raise ValueError('The CRC file does not fit. Download all three files again, from the same version.')

    print('Checking the files, this takes a few seconds...')
    for start, (expected,) in zip(blocks, struct.iter_unpack('<I', sums)):
        if crc32c(package[start:start + BLOCK]) != expected:
            piece = 'Piece 0' if start < len(main) else 'SC'
            raise ValueError(f'{piece} is damaged or from another version. Download all three files again.')

    target = os.path.join(folder, f'Spotify-{version}.pkg')
    if os.path.exists(target):
        raise ValueError(f'Already there, not overwritten: {target}')
    part = target + '.part'
    try:
        with open(part, 'wb') as file:
            file.write(package)
        os.rename(part, target)
    finally:
        if os.path.exists(part):
            os.remove(part)
    print(f'Done: {target}')


def main():
    if len(sys.argv) > 2 or sys.argv[1:2] in (['-h'], ['--help']):
        print(__doc__.strip())
        return 0
    alone = len(sys.argv) == 1
    folder = os.path.dirname(os.path.abspath(__file__)) if alone else sys.argv[1]
    failed = 0
    try:
        merge(folder)
    except (ValueError, OSError) as error:
        print(f'Stopped: {error}')
        failed = 1
    if alone and sys.stdin and sys.stdin.isatty():
        try:
            input('Press Enter to close.')      # started with a double click
        except EOFError:
            pass
    return failed


if __name__ == '__main__':
    sys.exit(main())
