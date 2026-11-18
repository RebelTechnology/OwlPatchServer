#!/usr/bin/env python3
"""Compare two screenshots for the SPA visual-regression check (ci/quick.d/31-visual.sh).

Pure Python 3 standard library only (no PIL, no third-party packages, no installs):
decodes 8-bit RGB PNGs (colour type 2, no interlace, the format agent-browser writes),
optionally block-downscales both images to the same small size, and reports whether they
match within a per-pixel tolerance.

Two uses:

  visual-compare.py downscale <in.png> <out.png> [--scale N]
      Decode <in.png>, block-average it down by integer factor N (default 4), and write
      <out.png> as an 8-bit RGB PNG. Used to turn a full-resolution screenshot into the
      small committed baseline and into the small image actually compared.

  visual-compare.py compare <baseline.png> <actual.png> [--tolerance T] [--max-ratio R]
                            [--diff <diff.png>]
      Compare two already-downscaled images of equal size. A pixel differs when any RGB
      channel differs by more than T (0-255, default 12). Exits 0 when the fraction of
      differing pixels is <= R (default 0.01), else exits 1 and, with --diff, writes a PNG
      that paints the differing pixels red over a dimmed copy of the actual image.

Exit codes: 0 match / 2 usage or decode error / 1 mismatch (compare only).
"""
import struct
import sys
import zlib


def _read_png(path):
    with open(path, 'rb') as fh:
        data = fh.read()
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError(f'{path}: not a PNG')
    pos = 8
    width = height = bit_depth = colour = interlace = None
    idat = bytearray()
    while pos < len(data):
        (length,) = struct.unpack('>I', data[pos:pos + 4])
        ctype = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length  # 4 len + 4 type + body + 4 crc
        if ctype == b'IHDR':
            width, height, bit_depth, colour, _comp, _filt, interlace = struct.unpack('>IIBBBBB', body)
        elif ctype == b'IDAT':
            idat += body
        elif ctype == b'IEND':
            break
    if width is None:
        raise ValueError(f'{path}: no IHDR')
    if bit_depth != 8 or colour != 2 or interlace != 0:
        raise ValueError(f'{path}: unsupported PNG (bit_depth={bit_depth}, colour={colour}, '
                         f'interlace={interlace}); expected 8-bit RGB, no interlace')
    raw = zlib.decompress(bytes(idat))
    channels = 3
    stride = width * channels
    out = bytearray(height * stride)
    prev = bytearray(stride)
    rpos = 0
    for y in range(height):
        ftype = raw[rpos]
        rpos += 1
        line = bytearray(raw[rpos:rpos + stride])
        rpos += stride
        if ftype == 0:
            pass
        elif ftype == 1:  # Sub
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 0xff
        elif ftype == 2:  # Up
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xff
        elif ftype == 3:  # Average
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 0xff
        elif ftype == 4:  # Paeth
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                if pa <= pb and pa <= pc:
                    pr = a
                elif pb <= pc:
                    pr = b
                else:
                    pr = c
                line[i] = (line[i] + pr) & 0xff
        else:
            raise ValueError(f'{path}: bad filter type {ftype} on row {y}')
        out[y * stride:(y + 1) * stride] = line
        prev = line
    return width, height, out


def _write_png(path, width, height, pixels):
    channels = 3
    stride = width * channels
    raw = bytearray()
    for y in range(height):
        raw.append(0)  # filter: none
        raw += pixels[y * stride:(y + 1) * stride]
    comp = zlib.compress(bytes(raw), 9)

    def chunk(tag, body):
        return (struct.pack('>I', len(body)) + tag + body
                + struct.pack('>I', zlib.crc32(tag + body) & 0xffffffff))

    ihdr = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    with open(path, 'wb') as fh:
        fh.write(b'\x89PNG\r\n\x1a\n')
        fh.write(chunk(b'IHDR', ihdr))
        fh.write(chunk(b'IDAT', comp))
        fh.write(chunk(b'IEND', b''))


def _downscale(width, height, pixels, scale):
    if scale <= 1:
        return width, height, pixels
    ow, oh = width // scale, height // scale
    out = bytearray(ow * oh * 3)
    area = scale * scale
    for oy in range(oh):
        for ox in range(ow):
            r = g = b = 0
            base_y = oy * scale
            base_x = ox * scale
            for dy in range(scale):
                row = (base_y + dy) * width * 3
                for dx in range(scale):
                    i = row + (base_x + dx) * 3
                    r += pixels[i]
                    g += pixels[i + 1]
                    b += pixels[i + 2]
            o = (oy * ow + ox) * 3
            out[o] = r // area
            out[o + 1] = g // area
            out[o + 2] = b // area
    return ow, oh, out


def _arg(args, name, default):
    if name in args:
        return args[args.index(name) + 1]
    return default


def cmd_downscale(args):
    src, dst = args[0], args[1]
    scale = int(_arg(args, '--scale', '4'))
    w, h, px = _read_png(src)
    ow, oh, out = _downscale(w, h, px, scale)
    _write_png(dst, ow, oh, out)
    print(f'downscaled {src} ({w}x{h}) -> {dst} ({ow}x{oh}, 1/{scale})')
    return 0


def cmd_compare(args):
    baseline, actual = args[0], args[1]
    tol = int(_arg(args, '--tolerance', '12'))
    max_ratio = float(_arg(args, '--max-ratio', '0.01'))
    diff_path = _arg(args, '--diff', None)
    bw, bh, bpx = _read_png(baseline)
    aw, ah, apx = _read_png(actual)
    if (bw, bh) != (aw, ah):
        print(f'size differs: baseline {bw}x{bh} vs actual {aw}x{ah}')
        return 1
    total = bw * bh
    changed = 0
    diff = bytearray(apx) if diff_path else None
    for i in range(0, len(bpx), 3):
        dr = abs(bpx[i] - apx[i])
        dg = abs(bpx[i + 1] - apx[i + 1])
        db = abs(bpx[i + 2] - apx[i + 2])
        if dr > tol or dg > tol or db > tol:
            changed += 1
            if diff is not None:
                diff[i] = 255
                diff[i + 1] = 0
                diff[i + 2] = 0
        elif diff is not None:
            # dim unchanged pixels so the red stands out
            diff[i] = apx[i] // 3 + 160
            diff[i + 1] = apx[i + 1] // 3 + 160
            diff[i + 2] = apx[i + 2] // 3 + 160
    ratio = changed / total if total else 0.0
    ok = ratio <= max_ratio
    msg = (f'{"match" if ok else "DIFFER"}: {changed}/{total} pixels differ '
           f'({ratio * 100:.3f}%, tolerance {tol}/ch, allowed {max_ratio * 100:.3f}%)')
    print(msg)
    if not ok and diff is not None:
        _write_png(diff_path, aw, ah, diff)
        print(f'diff image: {diff_path}')
    return 0 if ok else 1


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd, rest = argv[1], argv[2:]
    try:
        if cmd == 'downscale':
            return cmd_downscale(rest)
        if cmd == 'compare':
            return cmd_compare(rest)
    except (OSError, ValueError, IndexError) as exc:
        print(f'error: {exc}')
        return 2
    print(f'unknown command: {cmd}')
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
