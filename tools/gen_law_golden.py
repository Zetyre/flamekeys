"""Golden values for tests/law.test.ts, computed by the film's chaos_law.py (the measured law).

Run with the film's Python:  <python> -I -B tools/gen_law_golden.py
The inputs are regenerated on both sides from the same seeded generator (arithmetic only), so only outputs are stored.
"""
import json
import os
import sys

sys.dont_write_bytecode = True  # the film repo is read-only: never leave a .pyc there

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
cfg = json.load(open(os.path.join(ROOT, 'local.config.json')))
sys.path.insert(0, cfg['referenceTools'])
import numpy as np  # noqa: E402
import chaos_law  # noqa: E402

M = 0xFFFFFFFF


def imul(a, b):
    return ((a & M) * (b & M)) & M


def mulberry32(seed):
    s = [seed & M]

    def nxt():
        s[0] = (s[0] + 0x6D2B79F5) & M
        t = s[0]
        t = imul(t ^ (t >> 15), t | 1)
        t = (t ^ ((t + imul(t ^ (t >> 7), t | 61)) & M)) & M
        return ((t ^ (t >> 14)) & M) / 4294967296
    return nxt


def curve_case(seed, n, comps):
    r = mulberry32(seed)
    t = r() * 2
    kn = []
    for _ in range(n):
        kn.append(t)
        t += 0.01 + r() * r() * 3
    scale = [0.1, 1.0, 10.0, 1000.0][int(r() * 4)]
    v = [(r() * 2 - 1) * scale for _ in range(n * comps)]
    lo, hi = kn[0] - 1, kn[-1] + 1
    ts = [lo + (hi - lo) * r() for _ in range(48)] + kn[:6] + [kn[-1]]
    return kn, v, ts


def refine_case(seed, frames, comps):
    r = mulberry32(seed)
    fps = 30.0
    ts = [i / fps for i in range(frames)] + [frames / fps]
    rows = []
    coef = [[r() * 2 - 1 for _ in range(6)] for _ in range(comps)]
    for t in ts:
        u = t / ts[-1]
        for c in coef:
            x = c[0] * u * u * u * 8 - c[1] * u * u * 5 + c[2] * u
            if u > 0.3 + 0.2 * c[3]:
                x += c[4]                       # a step: a hold
            if u > 0.7:
                x += (u - 0.7) * 10 * c[5]      # a corner
            rows.append(x)
    return ts, rows


out = {'curves': [], 'refines': []}
k = 0
for n in [1, 2, 3, 4, 7, 20, 100, 500]:
    for comps in [1, 2]:
        for flat in [True, False]:
            for rep in range(2):
                seed = 1000 + k
                k += 1
                kn, v, ts = curve_case(seed, n, comps)
                res = chaos_law.curve(np.array(kn), np.array(v).reshape(n, comps), np.array(ts), flat)
                out['curves'].append({'seed': seed, 'n': n, 'comps': comps, 'flat': flat, 'out': [float(x) for x in res.reshape(-1)]})
k = 0
for frames in [30, 240, 1200]:
    for comps in [1, 2]:
        for flat in [True, False]:
            seed = 5000 + k
            k += 1
            ts, rows = refine_case(seed, frames, comps)
            a = np.array(rows).reshape(len(ts), comps)
            eps = 1e-3 * float(a.max() - a.min())
            idx = chaos_law.refine(np.array(ts), a, [0, frames - 1, frames], eps, flat=flat)
            out['refines'].append({'seed': seed, 'frames': frames, 'comps': comps, 'flat': flat, 'eps': eps, 'idx': [int(i) for i in idx]})

path = os.path.join(ROOT, 'tests', 'fixtures', 'law_golden.json')
with open(path, 'w', newline='\n') as f:
    json.dump(out, f, separators=(',', ':'))
print(path, len(out['curves']), 'curve cases,', len(out['refines']), 'refine cases,', os.path.getsize(path), 'bytes')
