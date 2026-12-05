# Status

Read this first, then the part of `SPEC.md` you are working on.

## Done

- **M1 Foundation.** Vite + React + TypeScript + Vitest + Playwright scaffold, MIT licence, `.gitignore` and a pre-commit hook (`.githooks/`, enabled with `git config core.hooksPath .githooks`) that refuse `reference/` and `local.config.json`; `tests/repo.test.ts` checks the same on the index.
- **M2 Files.** `src/core/xml.ts` (splicing reader: spans, splices, files as byte strings), `src/core/chaos.ts` (parameter tree with structural paths, animation settings, palette, imaging), `src/core/export.ts` (splice writer). **Acceptance 1 passes**: 6,807 corpus files, 7,169 IFS, byte-identical; 4 legacy `flam3_IFS` and 6 files that are not Chaotica worlds are refused with a message.

- **M3 Curves and export.** `law.ts` (equals `chaos_law.py` on golden values, acceptance 2), `tracks.ts`, `compile.ts` (knot fitting, corner guard, budget), `checks.ts` + `fixes.ts` (all 19 rows), `export.ts`, `synth.ts` (writes whole synthetic worlds), CLI `npm run cli -- info|check|export <file>`. **Acceptance 2, 3, 4, 5 pass.** Golden values: `tools/gen_law_golden.py` (run with the film's Python, `-I -B`).

## Next

- M4: the editor (app shell, store with undo, parameter tree, dope sheet, inspector, problems, autosave).

## Notes for whoever continues

- The compiler's corner guard (`cornerGuard` in `compile.ts`) adds off-frame knot pairs so holds and fades from 0 do not overshoot between frames; it makes fitting noisy tracks slower (about 0.5 s per heavy track). Optimise only if the live meter feels slow.
- The Winter survey is in `reference/winter_survey.md` (not committed). Read it before writing the translator.

## For Cristian

- Nothing yet.

## Map of the core (src/core)

| File | What |
|---|---|
| `xml.ts` | parse with spans, `applySplices`, byte-string helpers |
| `num.ts` | number text (shortest round trip, no exponent; knot times 9 decimals) |
| `chaos.ts` | `openFlame()` -> `Flame` (params by path, iterators, anim, imaging, palette) |
| `law.ts` | Chaotica's interpolation law, `refine()` knot fitting |
| `tracks.ts` | keys, interpolation, extrapolation, modifiers, `evalTrack()` |
| `project.ts` | the `.flamekeys` project, `newProject()`, `updateBase()` |
| `eval.ts` | `makeCtx()`, `channelValue()`: the one evaluation path |
| `morph.ts` | state track evaluation |
| `compile.ts` | tracks -> knots within tolerance and budget |
| `export.ts` | `buildExport()` splices, report |
