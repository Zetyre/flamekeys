# Status

Read this first, then the part of `SPEC.md` you are working on.

## Done

- **M1 Foundation.** Vite + React + TypeScript + Vitest + Playwright scaffold, MIT licence, `.gitignore` and a pre-commit hook (`.githooks/`, enabled with `git config core.hooksPath .githooks`) that refuse `reference/` and `local.config.json`; `tests/repo.test.ts` checks the same on the index.
- **M2 Files.** `src/core/xml.ts` (splicing reader: spans, splices, files as byte strings), `src/core/chaos.ts` (parameter tree with structural paths, animation settings, palette, imaging), `src/core/export.ts` (splice writer). **Acceptance 1 passes**: 6,807 corpus files, 7,169 IFS, byte-identical; 4 legacy `flam3_IFS` and 6 files that are not Chaotica worlds are refused with a message.

- **M3 Curves and export.** `law.ts` (equals `chaos_law.py` on golden values, acceptance 2), `tracks.ts`, `compile.ts` (knot fitting, corner guard, budget), `checks.ts` + `fixes.ts` (all 19 rows), `export.ts`, `synth.ts` (writes whole synthetic worlds), CLI `npm run cli -- info|check|export <file>`. **Acceptance 2, 3, 4, 5 pass.** Golden values: `tools/gen_law_golden.py` (run with the film's Python, `-I -B`).

- **M4 Editor.** `src/app`: store with undo and gestures (`store.ts`), actions (`actions.ts`), compile/check worker (`jobs.ts`, `workers/`), parameter tree, dope sheet on Canvas 2D (`components/Timeline.tsx`: move, scale, box select, copy/paste, snapping, loop region, markers), inspector (keys, track, modifiers, settings, problems), dialogs, autosave to IndexedDB, first-run example (`example.ts`). Pure edit operations in `src/core/edit.ts` with tests. Exercised in the browser: drag a number (key appears), move/scale/copy/paste keys, undo, export, session restore.

- **M5 Preview.** Winter-subset translator (`src/core/winter`: parser, one lowering pass with a JS and a GLSL printer, 37 built-in transforms), flame plan and frame numbers (`plan.ts`), CPU walker (`walker.ts`), WebGL2 renderer (`src/app/preview/renderer.ts`), preview loop with gizmos, camera frame, motion paths and guides (`engine.ts`, `overlay.ts`), efficiency worker and lane, three example flames (`examples/`, More menu). **Acceptance 7 passes** (GPU vs CPU correlation 0.989, 0.996, 0.998; efficiency within 0.1 points of `efficiency.py` on three film files). Acceptance 6 measured on the local library: 243 of 247 stock and 218 of 218 user transforms translate, run 1,000 points and compile as GLSL (the 4 failures call host functions).

- **M6 The user's transforms.** Connect Chaotica (`components/Connect.tsx`, `library.ts`): the stock file and the user folder are read in the browser, kept in IndexedDB, counted, with the failures and their reasons; the preview, the efficiency worker and checks 7, 10 and 11 use the connected library; each variation parameter shows its note, default and range (tree tooltip, inspector, "Default" button). **Acceptance 6 passes** on this machine (461 of 465 translate, run and compile as GLSL: 99.1%).

- **M7 Graph and generators.** Graph mode in the timeline (`components/graph.ts`, gestures in `Timeline.tsx`: curves of the selected rows, keys, Bezier handles, exported-curve overlay with knots, ghost of the file's curve), handle editing in the core (`handlePoints`, `edit.setHandle`), motions (`src/core/motions.ts`: spin, orbit, breathe, drift, colour cycle, push/pull, camera spin, spiral zoom, shake), loop maker, dice with history, stagger (`components/Motions.tsx`, inspector). Exercised in the browser: handle drag, key drag, drift + dice, spiral zoom, loop maker.

## Next

- M8: music (spec 7). Nothing of it is written yet beyond what M4 left (tempo and markers in the project, beat ruler and beat snap, the audio follower modifier reading `project.audio.bands`). Plan:
  - `src/core/audio.ts` (pure, test-first): band envelopes at 100 Hz (low under 200 Hz, mid, high over 2 kHz, full) as Uint8, waveform peaks, onset strength and onset picking with a sensitivity, tempo estimate by autocorrelation with a confidence and the offset of beat 1, a MIDI file parser (tempo map, notes in seconds).
  - `src/app/audio.ts`: decode with the browser, keep the buffer in memory and the file in IndexedDB so it re-links, play in sync through `onPlayback` in `actions.ts`, short grains while scrubbing.
  - Timeline: an audio lane under the selection bar (make `HEAD` depend on it), waveform or three bands (`ui.lanes`).
  - A Music popover in the top bar: load, length from music, BPM (type, tap, estimate shown as a suggestion), offset, time signature, markers list (name, colour, delete), markers from onsets, MIDI import (dialog type `midi` exists in the store).
  - `e2e/music.spec.ts`: load a generated WAV, set the BPM, snap a key to a beat (the audio part of acceptance 8).
- M9: morph (spec 4.4, acceptance 9). `src/core/morph.ts` evaluates a state track already; adding states with the compatibility report and the interface are not built.
- M10: calibration kit (spec 10), coach marks, README and user guide, the Playwright main path (acceptance 8), the built site checked from the file system, the final report.

## Notes for whoever continues

- The compiler's corner guard (`cornerGuard` in `compile.ts`) adds off-frame knot pairs so holds and fades from 0 do not overshoot between frames; it makes fitting noisy tracks slower (about 0.5 s per heavy track). Optimise only if the live meter feels slow.
- The Winter survey is in `reference/winter_survey.md` (not committed). Read it before changing the translator.
- `npm run e2e` starts its own dev server on port 5199 and runs WebGL in software. `npm run examples` rewrites `examples/`.
- The dev server can serve an empty module if a file is written while it reads it: `touch` the file.

## For Cristian

- Connect your Chaotica library once: More > Connect Chaotica, choose `C:Program FilesChaoticadata`, then your `user_transforms` folder. I could not do this for you: the browser's folder dialog needs your hand.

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
| `checks.ts`, `fixes.ts` | the 19 checks, their fixes, `exportProject()` gate |
| `edit.ts` | every editing gesture as a pure function |
| `synth.ts` | writes whole synthetic worlds (examples, tests, calibration) |
| `winter/` | `parse.ts`, `lower.ts` (stdlib semantics, JS and GLSL), `library.ts` (`readTransformXml`, `Library`), `builtins.ts` |
| `plan.ts` | `buildPlan()`, `fillFrame()`, `planOf()`, `valuesAt()`: the flame as numbers for one time |
| `walker.ts` | the chaos game in JS: efficiency, zoom-out, histogram |
| `motions.ts` | motions as keys or modifiers, `makeLoop()`, dice seeds |

App debugging: `window.__flamekeys = { store, actions, preview, debug }` (`debug.compareWithWalker()`, `debug.checkLibraryGlsl(files)`); `?fresh` in the URL opens the example without reading or writing the saved session.
