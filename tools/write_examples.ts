/**
 * Writes the examples folder from the flames defined in src/app/example.ts: every file here is written by
 * Flamekeys for Flamekeys. Run with: npm run examples
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXAMPLE_FLAMES, exampleProject } from '../src/app/example';
import { exportProject } from '../src/core/checks';
import { serializeProject } from '../src/core/project';
import { synthChaos } from '../src/core/synth';

const dir = join(process.cwd(), 'examples');
mkdirSync(dir, { recursive: true });
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_');
// .chaos files are byte strings (latin1 holds the UTF-8 bytes one to one).
for (const f of EXAMPLE_FLAMES) writeFileSync(join(dir, `${slug(f.name)}.chaos`), synthChaos(f), 'latin1');
const project = exampleProject();
writeFileSync(join(dir, `${slug(project.name)}.flamekeys`), serializeProject(project), 'utf8');
const out = exportProject(project);
if (!out.ok || !out.text) throw new Error(`the example does not export: ${out.blockedBy.map((p) => p.title).join('; ')}`);
writeFileSync(join(dir, `${slug(project.name)}_animated.chaos`), out.text, 'latin1');
console.log(`wrote ${EXAMPLE_FLAMES.length + 2} files to ${dir}`);
