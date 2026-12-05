/** Hard rule: nothing under reference/, no local.config.json and no Chaotica file is ever committed. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './helpers/local';

describe('repository hygiene', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  it('tracks nothing forbidden', () => {
    const bad = files.filter((f) => /^reference\//.test(f) || f === 'local.config.json' || /standard_transforms\.xml$|winter_stdlib\.txt$/.test(f));
    expect(bad).toEqual([]);
  });
  it('commits only flames written for Flamekeys', () => {
    for (const f of files.filter((x) => x.endsWith('.chaos'))) {
      expect(f.startsWith('examples/') || f.startsWith('tests/fixtures/'), f).toBe(true);
      expect(readFileSync(join(ROOT, f), 'utf8'), f).toContain('written for Flamekeys');
    }
  });
});
