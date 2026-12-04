#!/usr/bin/env python3
"""Render the four emulator input loops to spa/public/audio/*.wav.

Pure synthesis with the python3 standard library: no network, no third-party
packages, deterministic (fixed random seed, so a re-run gives identical bytes).

Usage: python3 tools/audio-loops/render.py [output-dir]
(default output directory: spa/public/audio, relative to the repository root)

Every loop is mono, 16-bit PCM at 22050 Hz. Notes and drum hits that run past
the end of the loop wrap around to its start, so the loop point has no click.
"""
import math
import os
import random
import struct
import sys
import wave

SR = 22050


class Loop:
    def __init__(self, bpm, bars):
        self.bpm = bpm
        self.beat = 60.0 / bpm
        self.n = int(round(bars * 4 * self.beat * SR))
        self.buf = [0.0] * self.n

    def at(self, beats):
        return int(round(beats * self.beat * SR))

    def add(self, start, samples, gain=1.0):
        # Wrap around the loop end so tails continue into the start.
        n = self.n
        buf = self.buf
        for i, v in enumerate(samples):
            buf[(start + i) % n] += v * gain


def midi_hz(note):
    return 440.0 * 2 ** ((note - 69) / 12.0)


def lowpass(samples, cutoffs):
    # One-pole low-pass with a per-sample cutoff (Hz), applied twice (12 dB/oct).
    out = []
    y1 = y2 = 0.0
    for x, fc in zip(samples, cutoffs):
        a = 1.0 - math.exp(-2.0 * math.pi * fc / SR)
        y1 += a * (x - y1)
        y2 += a * (y1 - y2)
        out.append(y2)
    return out


def saw(phase):
    return 2.0 * (phase % 1.0) - 1.0


def square(phase, width=0.5):
    return 1.0 if (phase % 1.0) < width else -1.0


def env_ad(i, attack, decay_tau, n):
    t = i / SR
    a = min(1.0, t / attack) if attack > 0 else 1.0
    # short release so a note ends at zero and cannot click
    r = min(1.0, (n - i) / (0.004 * SR))
    return a * math.exp(-t / decay_tau) * r


def tone(freq, dur, wave_fn, cutoff_start, cutoff_end, attack, tau, detune=0.0):
    n = int(dur * SR)
    raw = []
    for i in range(n):
        t = i / SR
        s = wave_fn(freq * t)
        if detune:
            s = 0.5 * (s + wave_fn(freq * (1 + detune) * t))
        raw.append(s * env_ad(i, attack, tau, n))
    cut = [cutoff_end + (cutoff_start - cutoff_end) * math.exp(-i / SR / 0.15) for i in range(n)]
    return lowpass(raw, cut)


def kick(dur=0.35):
    n = int(dur * SR)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / SR
        f = 45.0 + 110.0 * math.exp(-t / 0.035)
        phase += f / SR
        e = math.exp(-t / 0.11) * min(1.0, (n - i) / (0.005 * SR))
        out.append(math.sin(2 * math.pi * phase) * e)
    return out


def noise(rng, n):
    return [rng.uniform(-1.0, 1.0) for _ in range(n)]


def highpass(samples, fc):
    a = math.exp(-2.0 * math.pi * fc / SR)
    out = []
    px = py = 0.0
    for x in samples:
        py = a * (py + x - px)
        px = x
        out.append(py)
    return out


def snare(rng, dur=0.25):
    n = int(dur * SR)
    nz = highpass(noise(rng, n), 1500)
    out = []
    for i in range(n):
        t = i / SR
        body = math.sin(2 * math.pi * 190 * t) * math.exp(-t / 0.05)
        e = math.exp(-t / 0.07) * min(1.0, (n - i) / (0.005 * SR))
        out.append(0.6 * body + 0.7 * nz[i] * e)
    return out


def clap(rng, dur=0.25):
    n = int(dur * SR)
    nz = highpass(noise(rng, n), 1000)
    out = []
    for i in range(n):
        t = i / SR
        burst = sum(math.exp(-max(0.0, t - k * 0.011) / 0.004) if t >= k * 0.011 else 0.0 for k in range(3))
        tail = math.exp(-max(0.0, t - 0.033) / 0.08) if t >= 0.033 else 0.0
        e = (0.5 * burst + tail) * min(1.0, (n - i) / (0.005 * SR))
        out.append(nz[i] * e)
    return out


def hat(rng, tau, dur):
    n = int(dur * SR)
    nz = highpass(noise(rng, n), 6000)
    return [nz[i] * math.exp(-(i / SR) / tau) * min(1.0, (n - i) / (0.003 * SR)) for i in range(n)]


def normalise(buf, peak=0.85):
    mean = sum(buf) / len(buf)
    buf = [v - mean for v in buf]  # no DC offset: the loop point stays at zero level
    m = max(abs(v) for v in buf) or 1.0
    return [v * peak / m for v in buf]


def synth_lead():
    lp = Loop(110, 2)
    # (step in 8ths, MIDI note, length in 8ths); swung 8ths, A minor pentatonic
    notes = [(0, 69, 2), (2, 72, 1), (3, 74, 2), (5, 72, 1), (6, 76, 2), (8, 74, 1), (9, 72, 2),
             (11, 69, 1), (12, 67, 2), (14, 69, 1), (15, 72, 1)]
    for step, note, length in notes:
        swing = 0.12 if step % 2 else 0.0
        start = lp.at((step + swing) / 2.0)
        dur = length * lp.beat / 2.0 * 0.95 + 0.25
        lp.add(start, tone(midi_hz(note), dur, saw, 4500, 1400, 0.012, 0.6, detune=0.006), 0.5)
    return lp


def synth_bass():
    lp = Loop(100, 2)
    # (step in 16ths, MIDI note, length in 16ths): a funky A / C / D / E line, 2 bars
    notes = [(0, 33, 2), (3, 33, 1), (4, 45, 1), (6, 33, 2), (9, 36, 1), (10, 33, 1), (12, 40, 2),
             (16, 38, 2), (19, 38, 1), (20, 50, 1), (22, 38, 2), (25, 40, 1), (26, 43, 1), (28, 40, 2)]
    for step, note, length in notes:
        start = lp.at(step / 4.0)
        dur = length * lp.beat / 4.0 * 0.9 + 0.06
        lp.add(start, tone(midi_hz(note), dur, lambda p: 0.7 * square(p, 0.5) + 0.5 * saw(p), 1800, 250, 0.003, 0.25), 0.7)
    return lp


def electro_beat():
    rng = random.Random(1)
    lp = Loop(120, 2)
    k, s, ch, oh = kick(), clap(rng), hat(rng, 0.02, 0.1), hat(rng, 0.12, 0.3)
    kicks = [0, 3, 4.5, 8, 10, 11.5, 12.5]  # in beats of the 8-beat pattern
    for b in kicks:
        lp.add(lp.at(b), k, 1.0)
    for b in (2, 6):
        lp.add(lp.at(b), s, 0.8)
    for i in range(16):
        lp.add(lp.at(i / 2.0), ch, 0.35 if i % 2 else 0.5)
    for b in (1.5, 3.5, 5.5, 7.5):
        lp.add(lp.at(b), oh, 0.35)
    return lp


def techno_beat():
    rng = random.Random(2)
    lp = Loop(128, 2)
    k, s, ch, oh = kick(0.3), snare(rng), hat(rng, 0.015, 0.08), hat(rng, 0.09, 0.25)
    for b in range(8):
        lp.add(lp.at(b), k, 1.0)
        lp.add(lp.at(b + 0.5), oh, 0.4)
    for b in (1, 3, 5, 7):
        lp.add(lp.at(b), s, 0.45)
    for i in range(32):
        if i % 2:
            lp.add(lp.at(i / 4.0), ch, 0.3)
    return lp


LOOPS = {
    'synth-lead': synth_lead,
    'synth-bass': synth_bass,
    'electro-beat': electro_beat,
    'techno-beat': techno_beat,
}


def write_wav(path, samples):
    pcm = struct.pack('<%dh' % len(samples), *[int(round(max(-1.0, min(1.0, v)) * 32767)) for v in samples])
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm)


def main():
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, 'spa', 'public', 'audio')
    os.makedirs(out, exist_ok=True)
    for name, build in LOOPS.items():
        samples = normalise(build().buf)
        path = os.path.join(out, name + '.wav')
        write_wav(path, samples)
        print('%s: %d samples, %.2f s, %d bytes' % (path, len(samples), len(samples) / SR, os.path.getsize(path)))


if __name__ == '__main__':
    main()
