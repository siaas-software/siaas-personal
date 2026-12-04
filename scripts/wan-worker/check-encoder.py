"""Reproduce the NO-GO from 15,299 bytes of pinned GGUF tensor descriptors only."""
import hashlib
import math
import struct
import urllib.request

url = ("https://huggingface.co/off-grid-ai/Video-Companions-GGUF/resolve/"
       "18b5ae5e93799acd6cd20819f898ff60f4b822d1/umt5-xxl-encoder-Q4_K_M.gguf")
first, last = 6351765, 6367063
request = urllib.request.Request(url + "?tensor_directory=rc7", headers={
    "Range": f"bytes={first}-{last}", "Accept-Encoding": "identity"})
with urllib.request.urlopen(request, timeout=30) as reply:
    if reply.status != 206 or reply.headers.get("Content-Range") != f"bytes {first}-{last}/3655145312":
        raise RuntimeError("Server did not honor the metadata-only range")
    raw = reply.read(last-first+1)
if hashlib.sha256(raw).hexdigest() != "807227f55405f1ff7003cb0a416ab1446564df4002497ea53a21ed3ac0a67ec5":
    raise ValueError("Unreviewed tensor descriptors")
pos = total = 0
sizes = {}
for _ in range(242):
    length, = struct.unpack_from("<Q", raw, pos)
    pos += 8
    name = raw[pos:pos+length].decode()
    pos += length
    rank, = struct.unpack_from("<I", raw, pos)
    pos += 4
    shape = struct.unpack_from("<" + "Q"*rank, raw, pos)
    pos += 8*rank
    kind, offset = struct.unpack_from("<IQ", raw, pos)
    pos += 12
    block, size = {0:(1,4), 12:(256,144), 14:(256,210)}[kind]
    if shape[0] % block or offset != total or name in sizes:
        raise ValueError("Unexpected tensor layout")
    sizes[name] = math.prod(shape)//block*size
    total += sizes[name]
if pos != len(raw) or sizes["token_embd.weight"] != 861450240 or total != 3648778240:
    raise ValueError("Unexpected encoder geometry")
print(f"NO-GO: embedding={sizes['token_embd.weight']} singleLimit={512<<20} packedEncoder={total}")
