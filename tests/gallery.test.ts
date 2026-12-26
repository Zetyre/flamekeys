/** The animated flames shipped as examples: they open, draw with the built-in transforms alone, and export. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openFlame } from '../src/core/chaos';
import { exportProject } from '../src/core/checks';
import { parseProject } from '../src/core/project';
import { BUILTIN_TRANSFORMS } from '../src/core/winter/builtins';
import { ROOT } from './helpers/local';

const builtin = new Set(BUILTIN_TRANSFORMS.map((d) => d.name));

describe('gallery examples', () => {
  for (const name of ['iris', 'borehole', 'faultline', 'allflame']) {
    it(name, () => {
      const p = parseProject(readFileSync(join(ROOT, 'examples', `${name}.flamekeys`), 'utf8'));
      const used = openFlame(p.source, p.ifsIndex).params.map((q) => q.variation).filter((v): v is string => !!v);
      expect(used.length).toBeGreaterThan(0);
      expect(used.filter((v) => !builtin.has(v))).toEqual([]);
      expect(p.settings.length).toBe(4);
      const out = exportProject(p);
      expect(out.blockedBy).toEqual([]);
      expect(out.ok).toBe(true);
    });
  }
});
