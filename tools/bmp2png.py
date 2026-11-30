"""BMP(32bpp, top-down) → PNG，可按矩形裁剪。纯标准库。
用法: python bmp2png.py in.bmp out.png [left top right bottom]
"""
import struct
import sys
import zlib


def read_bmp(path):
    data = open(path, 'rb').read()
    off = struct.unpack_from('<I', data, 10)[0]
    w, h = struct.unpack_from('<ii', data, 18)
    bpp = struct.unpack_from('<H', data, 28)[0]
    if bpp != 32:
        raise SystemExit(f'only 32bpp supported, got {bpp}')
    top_down = h < 0
    h = abs(h)
    stride = w * 4
    px = data[off:off + stride * h]
    if not top_down:
        rows = [px[i * stride:(i + 1) * stride] for i in range(h)]
        px = b''.join(reversed(rows))
    return w, h, px


def crop(w, h, px, box):
    l, t, r, b = box
    l, t = max(0, l), max(0, t)
    r, b = min(w, r), min(h, b)
    out = bytearray()
    for y in range(t, b):
        out += px[(y * w + l) * 4:(y * w + r) * 4]
    return r - l, b - t, bytes(out)


def to_png(w, h, bgra):
    raw = bytearray()
    for y in range(h):
        row = bgra[y * w * 4:(y + 1) * w * 4]
        raw.append(0)
        for x in range(w):
            b, g, r, a = row[x * 4:x * 4 + 4]
            raw += bytes((r, g, b, 255))

    def chunk(tag, payload):
        c = struct.pack('>I', len(payload)) + tag + payload
        return c + struct.pack('>I', zlib.crc32(tag + payload) & 0xFFFFFFFF)

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', ihdr)
            + chunk(b'IDAT', zlib.compress(bytes(raw), 9))
            + chunk(b'IEND', b''))


if __name__ == '__main__':
    src, dst = sys.argv[1], sys.argv[2]
    w, h, px = read_bmp(src)
    if len(sys.argv) >= 7:
        box = tuple(int(v) for v in sys.argv[3:7])
        w, h, px = crop(w, h, px, box)
    open(dst, 'wb').write(to_png(w, h, px))
    print(f'{dst}  {w}x{h}')
