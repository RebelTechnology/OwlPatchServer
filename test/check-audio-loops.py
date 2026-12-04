#!/usr/bin/env python3
"""Check the rendered emulator input loops in a directory (default spa/public/audio)."""
import array
import math
import os
import sys
import wave

NAMES = ['synth-lead', 'synth-bass', 'electro-beat', 'techno-beat']
MAX_BYTES = 300 * 1000
d = sys.argv[1] if len(sys.argv) > 1 else 'spa/public/audio'
bad = []

for name in NAMES:
    path = os.path.join(d, name + '.wav')
    if not os.path.exists(path):
        bad.append('%s missing' % path)
        continue
    size = os.path.getsize(path)
    if size >= MAX_BYTES:
        bad.append('%s is %d bytes (limit %d)' % (path, size, MAX_BYTES))
    with wave.open(path, 'rb') as w:
        if w.getnchannels() != 1 or w.getsampwidth() != 2:
            bad.append('%s is not mono 16-bit' % path)
            continue
        s = array.array('h')
        s.frombytes(w.readframes(w.getnframes()))
    x = [v / 32768.0 for v in s]
    if len(x) < 22050 or not all(math.isfinite(v) for v in x):
        bad.append('%s is too short or not finite' % path)
        continue
    rms = math.sqrt(sum(v * v for v in x) / len(x))
    peak = max(abs(v) for v in x)
    if rms < 0.02 or peak < 0.3:
        bad.append('%s is near silent (rms %.4f, peak %.3f)' % (path, rms, peak))
    # Loop point: the step from the last sample to the first must be no larger than the steps inside
    # the file (a click is a jump the signal never makes elsewhere).
    steps = sorted(abs(x[i + 1] - x[i]) for i in range(len(x) - 1))
    p99 = steps[int(len(steps) * 0.99)]
    seam = abs(x[0] - x[-1])
    limit = max(p99, 0.02) * 1.5
    if seam > limit:
        bad.append('%s clicks at the loop point: step %.4f, 99th percentile of steps %.4f' % (path, seam, p99))
    print('%s: %d bytes, %.2f s, rms %.3f, peak %.2f, seam %.4f (limit %.4f)' % (name, size, len(x) / 22050.0, rms, peak, seam, limit))

if bad:
    print('\n'.join(bad), file=sys.stderr)
    sys.exit(1)
