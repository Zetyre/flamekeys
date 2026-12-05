/** Access to the machine's real files for tests. Everything here is read-only and skipped without local.config.json. */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bytesToBinary } from '../../src/core/xml';

export interface LocalConfig {
  chaoticaInstall: string;
  standardTransforms: string;
  winterStdlib: string;
  userTransforms: string;
  corpus: string[];
  python: string;
  referenceTools: string;
  referenceFiles: Record<string, string>;
}

export const ROOT = resolve(__dirname, '..', '..');

export function localConfig(): LocalConfig | null {
  const p = join(ROOT, 'local.config.json');
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8')) as LocalConfig;
}

export function listChaosFiles(dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let names: string[];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (n.toLowerCase().endsWith('.chaos')) out.push(p);
    }
  };
  for (const d of dirs) walk(d);
  return out;
}

export function readBinary(path: string): string {
  return bytesToBinary(readFileSync(path));
}

/** Files in reference/files (never committed); null when absent. */
export function referenceFile(name: string): string | null {
  const p = join(ROOT, 'reference', 'files', name);
  return existsSync(p) ? readBinary(p) : null;
}
