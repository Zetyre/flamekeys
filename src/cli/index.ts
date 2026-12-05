#!/usr/bin/env node
/**
 * flamekeys info|check|export: a thin command line on the core. Nothing here goes over the network.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { parseChaos } from '../core/chaos';
import { Problem, exportProject, runChecks } from '../core/checks';
import { BUDGET, HARD_LIMIT, compile } from '../core/compile';
import { makeCtx } from '../core/eval';
import { reportText } from '../core/export';
import { Project, newProject, parseProject } from '../core/project';
import { binaryToBytes, bytesToBinary } from '../core/xml';

const USAGE = `Flamekeys: a keyframe animation editor for Chaotica (unofficial).

  flamekeys info   <file.chaos | file.flamekeys> [--ifs N]
  flamekeys check  <file.chaos | file.flamekeys> [--ifs N]
  flamekeys export <file.chaos | file.flamekeys> [-o out.chaos] [--ifs N] [--force]

info    what the file holds: iterators, parameters, curves, animation settings, curve data used
check   the problems Flamekeys sees (exit code 1 when an error would block the export)
export  writes the .chaos file and a report next to it (out.report.txt); --force exports past
        the errors that allow it
`;

function load(path: string, ifs: number): Project {
  const bytes = readFileSync(path);
  if (extname(path).toLowerCase() === '.flamekeys') return parseProject(bytes.toString('utf8'));
  return newProject(bytesToBinary(bytes), ifs, basename(path, extname(path)));
}

function printProblems(problems: Problem[]): void {
  if (!problems.length) { console.log('No problems.'); return; }
  for (const p of problems) {
    const at = p.time !== undefined ? ` at ${Math.round(p.time * 100) / 100} s` : '';
    console.log(`${p.level.toUpperCase().padEnd(7)} [${p.check}] ${p.title}${at}`);
    console.log(`        ${p.detail}`);
    for (const l of p.list ?? []) console.log(`          ${l}`);
    if (p.fixes.length) console.log(`        fix: ${p.fixes.map((f) => f.label).join(' / ')}`);
  }
}

function main(argv: string[]): number {
  const [cmd, file] = argv;
  const opt = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  if (!cmd || cmd === '-h' || cmd === '--help' || !file) { console.log(USAGE); return cmd && file ? 0 : cmd === '-h' || cmd === '--help' ? 0 : 2; }
  const ifs = Number(opt('--ifs') ?? 0);
  if (cmd === 'info') {
    if (extname(file).toLowerCase() !== '.flamekeys') {
      const cf = parseChaos(bytesToBinary(readFileSync(file)));
      if (cf.legacy) { console.log('Legacy flam3_IFS file (before Chaotica 1.0). Re-save it in Chaotica 2.'); return 1; }
      console.log(`World with ${cf.ifsNodes.length} IFS: ${cf.ifsNames.map((n, i) => `[${i}] ${n}`).join(', ')}; format ${cf.formatVersion}`);
    }
    const project = load(file, ifs);
    const ctx = makeCtx(project);
    const f = ctx.flame;
    const compiled = compile(ctx);
    const s = project.settings;
    console.log(`IFS "${f.name}": ${f.iterators.length} iterators, ${f.params.filter((p) => p.animatable).length} animatable parameters, ${f.imaging.width} x ${f.imaging.height}`);
    console.log(`Animation: ${s.length} s at ${s.fps} fps (${compiled.frames} frames), exposure ${s.exposureTime} s ${s.exposureShape}${f.anim.wrap ? ', wrap on' : ''}${f.anim.length === null ? ' [the file is a still; these are defaults]' : ''}`);
    console.log(`Tracks: ${project.tracks.filter((t) => t.native).length} native, ${project.tracks.filter((t) => !t.native).length} made in Flamekeys`);
    console.log(`Curve data: ${compiled.totalCost} of ${HARD_LIMIT} doubles (budget ${BUDGET})`);
    for (const c of compiled.costList.slice(0, 10)) console.log(`  ${c.path}: ${c.knots} knots, ${c.cost} doubles`);
    return 0;
  }
  if (cmd === 'check') {
    const project = load(file, ifs);
    const problems = runChecks(makeCtx(project));
    printProblems(problems);
    return problems.some((p) => p.level === 'error') ? 1 : 0;
  }
  if (cmd === 'export') {
    const project = load(file, ifs);
    const out = opt('-o') ?? opt('--out') ?? file.replace(/\.(flamekeys|chaos)$/i, '') + '.export.chaos';
    const res = exportProject(project, { force: argv.includes('--force') });
    printProblems(res.problems);
    if (!res.ok || !res.text || !res.built) {
      console.error(`\nNot exported: ${res.blockedBy.length} error${res.blockedBy.length === 1 ? '' : 's'} block the export.`);
      return 1;
    }
    writeFileSync(out, binaryToBytes(res.text));
    const report = reportText(res.built.report);
    writeFileSync(out.replace(/\.chaos$/i, '') + '.report.txt', report);
    console.log(`\n${report}Written: ${out}`);
    return 0;
  }
  console.log(USAGE);
  return 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
