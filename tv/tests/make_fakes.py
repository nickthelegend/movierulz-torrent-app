#!/usr/bin/env python3
"""Make harmless fake "video" torrents for t11.mjs and t13.mjs: files named .mp4 whose first bytes say program or zip.

Usage: python3 make_fakes.py OUT_DIR   (then: node t11.mjs OUT_DIR, node t13.mjs OUT_DIR)
The "program" is only an MZ header followed by zeros; nothing here can run.
"""
import hashlib, os, sys, urllib.request

def be(x):
    if isinstance(x, int): return b"i%de" % x
    if isinstance(x, str): x = x.encode()
    if isinstance(x, bytes): return b"%d:" % len(x) + x
    if isinstance(x, list): return b"l" + b"".join(be(i) for i in x) + b"e"
    return b"d" + b"".join(be(k) + be(x[k]) for k in sorted(x)) + b"e"

def torrent(out, tid, files, plen=262144):
    os.makedirs(os.path.join(out, tid), exist_ok=True)
    for name, data in files:
        with open(os.path.join(out, tid, name), "wb") as f: f.write(data)
    blob = b"".join(d for _, d in files)
    info = {"name": tid, "piece length": plen,
            "pieces": b"".join(hashlib.sha1(blob[i:i + plen]).digest() for i in range(0, len(blob), plen)),
            "files": [{"length": len(d), "path": [n]} for n, d in files]}
    with open(os.path.join(out, tid + ".torrent"), "wb") as f:
        f.write(be({"announce": "http://127.0.0.1:1/announce", "info": info}))
    print(tid, [(n, len(d)) for n, d in files])

out = sys.argv[1]
mz = b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff"
torrent(out, "matinee_test_fake", [("fake.mp4", mz + b"\x00" * (3 * 1024 * 1024))])
torrent(out, "matinee_test_fake2", [("fake.mp4", b"PK\x03\x04\x14\x00\x00\x00" + b"\x00" * (3 * 1024 * 1024))])
req = urllib.request.Request("https://archive.org/download/Popeye_forPresident/Popeye_forPresident_512kb.mp4",
                             headers={"Range": "bytes=0-2097151", "User-Agent": "Matinee tests"})
good = urllib.request.urlopen(req, timeout=60).read()  # 2 MB that starts like a real MP4 (public domain cartoon)
torrent(out, "matinee_test_mixed", [("bonus.mp4", mz + b"\x00" * (1024 * 1024 + 12345)), ("film.mp4", good)])
