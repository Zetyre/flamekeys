/** Acceptance 1: opening and exporting without changes is byte-identical for every .chaos file of the local corpus. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LegacyFileError, NotChaosError, parseChaos, readFlame } from '../src/core/chaos';
import { bytesToBinary, binaryToBytes } from '../src/core/xml';
import { exportUnchanged } from '../src/core/export';
import { damagedFiles, listChaosFiles, localConfig } from './helpers/local';

const cfg = localConfig();

describe.skipIf(!cfg)('corpus round trip', () => {
  it('is byte-identical for every file', () => {
    const files = listChaosFiles(cfg!.corpus);
    expect(files.length).toBeGreaterThan(100);
    const census = { files: files.length, legacy: 0, notWorlds: 0, foreignCurveFiles: 0, multiIfs: 0, ifs: 0, animatedIfs: 0, curves: 0, vec2Curves: 0, noTension: 0, nonZeroTension: 0, wrapOn: 0, exponent: 0, params: 0, notes: 0, damaged: 0 };
    const failures: string[] = [];
    const refused: { file: string; why: string }[] = [];
    const foreign: string[] = [];
    for (const f of files) {
      const bytes = readFileSync(f);
      const src = bytesToBinary(bytes);
      try {
        const file = parseChaos(src);
        if (file.legacy) { census.legacy++; expect(() => readFlame(file)).toThrow(LegacyFileError); continue; }
        if (file.ifsNodes.length > 1) census.multiIfs++;
        for (let k = 0; k < file.ifsNodes.length; k++) {
          const flame = readFlame(file, k);
          census.ifs++;
          census.params += flame.params.length;
          census.notes += flame.notes.length;
          if (flame.curveCostForeign && file.ifsNodes.length === 1) { census.foreignCurveFiles++; if (foreign.length < 5) foreign.push(f + ' :: ' + flame.notes.join(' | ')); }
          if (flame.anim.length !== null) census.animatedIfs++;
          if (flame.anim.wrap) census.wrapOn++;
          for (const p of flame.params) {
            if (!p.curve) continue;
            if (p.curve.comps === 2) census.vec2Curves++; else census.curves++;
            if (!p.curve.back || !p.curve.forw) census.noTension++;
            else if (p.curve.back.some((x) => x !== 0) || p.curve.forw.some((x) => x !== 0)) census.nonZeroTension++;
          }
          const out = binaryToBytes(exportUnchanged(src, k));
          if (out.length !== bytes.length || !bytes.equals(out)) failures.push(`${f} [IFS ${k}]: not identical`);
        }
        if (/<real [^>]*>\s*-?[0-9.]+e[-+]?[0-9]/i.test(src)) census.exponent++;
      } catch (e) {
        // Files that are not Chaotica worlds at all (flam3 XML, fragments) are refused with a clear message.
        if (e instanceof NotChaosError) { census.notWorlds++; continue; }
        refused.push({ file: f, why: (e as Error).message });
      }
    }
    // Refusing a damaged file is right; refusing one that another XML parser reads is not.
    const damaged = damagedFiles(cfg!.python, refused.map((r) => r.file));
    census.damaged = damaged.size;
    for (const r of refused) if (!damaged.has(r.file)) failures.push(`${r.file}: ${r.why}`);
    console.log('corpus census', JSON.stringify(census));
    if (foreign.length) console.log(['curves outside the tree, e.g.', ...foreign].join('\n'));
    if (failures.length) console.log(failures.slice(0, 40).join('\n'));
    expect(failures.length, `${failures.length} files failed`).toBe(0);
  }, 900_000);
});
