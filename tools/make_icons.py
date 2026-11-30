"""生成 GameBox 应用图标（纯标准库，无第三方依赖）。
输出：src-tauri/icons/icon.png (256) 与 icon.ico (16/32/48/64/128/256)
"""
import math
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"
SS = 4  # 超采样倍数

BG_TOP = (14, 20, 30)
BG_BOT = (8, 10, 15)
BLOCKS = [
    (0.0, 0.0, (110, 226, 255)),   # 左上
    (1.0, 0.0, (46, 128, 158)),    # 右上
    (0.0, 1.0, (36, 96, 122)),     # 左下
    (1.0, 1.0, (72, 186, 220)),    # 右下
]


def sd_round_rect(px, py, cx, cy, hw, hh, r):
    qx = abs(px - cx) - hw + r
    qy = abs(py - cy) - hh + r
    ax, ay = max(qx, 0.0), max(qy, 0.0)
    return math.hypot(ax, ay) + min(max(qx, qy), 0.0) - r


def render(size):
    n = size * SS
    px = [[(0, 0, 0, 0)] * size for _ in range(size)]

    pad = 0.098 * n
    rad = 0.225 * n
    inner = n - 2 * pad

    gap = 0.105 * n
    cell = (inner - gap) / 2.0
    brad = 0.165 * cell

    for y in range(size):
        for x in range(size):
            r = g = b = a = 0.0
            for sy in range(SS):
                for sx in range(SS):
                    fx = x * SS + sx + 0.5
                    fy = y * SS + sy + 0.5
                    if sd_round_rect(fx, fy, n / 2, n / 2, inner / 2, inner / 2, rad) > 0:
                        continue
                    t = (fy - pad) / inner
                    t = min(max(t, 0.0), 1.0)
                    cr = BG_TOP[0] + (BG_BOT[0] - BG_TOP[0]) * t
                    cg = BG_TOP[1] + (BG_BOT[1] - BG_TOP[1]) * t
                    cb = BG_TOP[2] + (BG_BOT[2] - BG_TOP[2]) * t
                    for (bx, by, col) in BLOCKS:
                        cxx = pad + cell / 2 + bx * (cell + gap)
                        cyy = pad + cell / 2 + by * (cell + gap)
                        if sd_round_rect(fx, fy, cxx, cyy, cell / 2, cell / 2, brad) <= 0:
                            # 块内做轻微纵向渐变，避免死板
                            k = 1.0 - 0.12 * ((fy - (cyy - cell / 2)) / cell)
                            cr, cg, cb = col[0] * k, col[1] * k, col[2] * k
                            break
                    r += cr
                    g += cg
                    b += cb
                    a += 255.0
            m = SS * SS
            if a > 0:
                # 只有部分子像素在形状内时，按覆盖率取色并保持边缘半透明
                cov = a / (255.0 * m)
                px[y][x] = (
                    int(r / (a / 255.0)),
                    int(g / (a / 255.0)),
                    int(b / (a / 255.0)),
                    int(255 * cov),
                )
            else:
                px[y][x] = (0, 0, 0, 0)
    return px


def png_bytes(px):
    h = len(px)
    w = len(px[0])
    raw = bytearray()
    for row in px:
        raw.append(0)
        for (r, g, b, a) in row:
            raw += bytes((r, g, b, a))

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
            + chunk(b"IEND", b""))


def bmp_entry(px):
    h = len(px)
    w = len(px[0])
    xor = bytearray()
    for row in reversed(px):  # BMP 自底向上
        for (r, g, b, a) in row:
            xor += bytes((b, g, r, a))
    mask_row = ((w + 31) // 32) * 4
    and_mask = bytes(mask_row * h)
    header = struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, len(xor), 0, 0, 0, 0)
    return header + bytes(xor) + and_mask


def ico_bytes(sizes):
    images = []
    for s in sizes:
        images.append((s, bmp_entry(render(s))))
    out = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    dirs = b""
    for (s, data) in images:
        dim = 0 if s >= 256 else s
        dirs += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    return out + dirs + b"".join(d for _, d in images)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    big = render(256)
    (OUT / "icon.png").write_bytes(png_bytes(big))
    (OUT / "128x128.png").write_bytes(png_bytes(render(128)))
    (OUT / "32x32.png").write_bytes(png_bytes(render(32)))
    (OUT / "icon.ico").write_bytes(ico_bytes([16, 32, 48, 64, 128, 256]))
    print("icons written to", OUT)
