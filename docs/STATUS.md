# Status

Read this first, then the part of `SPEC.md` you are working on.

## Done

- **M1 Foundation.** Vite + React + TypeScript + Vitest + Playwright scaffold, MIT licence, `.gitignore` and a pre-commit hook (`.githooks/`, enabled with `git config core.hooksPath .githooks`) that refuse `reference/` and `local.config.json`; `tests/repo.test.ts` checks the same on the index.
- **M2 Files.** `src/core/xml.ts` (splicing reader: spans, splices, files as byte strings), `src/core/chaos.ts` (parameter tree with structural paths, animation settings, palette, imaging), `src/core/export.ts` (splice writer). **Acceptance 1 passes**: 6,807 corpus files, 7,169 IFS, byte-identical; 4 legacy `flam3_IFS` and 6 files that are not Chaotica worlds are refused with a message.

- **M3 Curves and export.** `law.ts` (equals `chaos_law.py` on golden values, acceptance 2), `tracks.ts`, `compile.ts` (knot fitting, corner guard, budget), `checks.ts` + `fixes.ts` (all 19 rows), `export.ts`, `synth.ts` (writes whole synthetic worlds), CLI `npm run cli -- info|check|export <file>`. **Acceptance 2, 3, 4, 5 pass.** Golden values: `tools/gen_law_golden.py` (run with the film's Python, `-I -B`).

- **M4 Editor.** `src/app`: store with undo and gestures (`store.ts`), actions (`actions.ts`), compile/check worker (`jobs.ts`, `workers/`), parameter tree, dope sheet on Canvas 2D (`components/Timeline.tsx`: move, scale, box select, copy/paste, snapping, loop region, markers), inspector (keys, track, modifiers, settings, problems), dialogs, autosave to IndexedDB, first-run example (`example.ts`). Pure edit operations in `src/core/edit.ts` with tests. Exercised in the browser: drag a number (key appears), move/scale/copy/paste keys, undo, export, session restore.

- **M5 Preview.** Winter-subset translator (`src/core/winter`: parser, one lowering pass with a JS and a GLSL printer, 46 built-in transforms), flame plan and frame numbers (`plan.ts`), CPU walker (`walker.ts`), WebGL2 renderer (`src/app/preview/renderer.ts`), preview loop with gizmos, camera frame, motion paths and guides (`engine.ts`, `overlay.ts`), efficiency worker and lane, three example flames (`examples/`, More menu). **Acceptance 7 passes** (GPU vs CPU correlation 0.989, 0.996, 0.998; efficiency within 0.1 points of `efficiency.py` on three film files). Acceptance 6 measured on the local library: 243 of 247 stock and 218 of 218 user transforms translate, run 1,000 points and compile as GLSL (the 4 failures call host functions).

- **M6 The user's transforms.** Connect Chaotica (`components/Connect.tsx`, `library.ts`): the stock file and the user folder are read in the browser, kept in IndexedDB, counted, with the failures and their reasons; the preview, the efficiency worker and checks 7, 10 and 11 use the connected library; each variation parameter shows its note, default and range (tree tooltip, inspector, "Default" button). **Acceptance 6 passes** on this machine (461 of 465 translate, run and compile as GLSL: 99.1%).

- **M7 Graph and generators.** Graph mode in the timeline (`components/graph.ts`, gestures in `Timeline.tsx`: curves of the selected rows, keys, Bezier handles, exported-curve overlay with knots, ghost of the file's curve), handle editing in the core (`handlePoints`, `edit.setHandle`), motions (`src/core/motions.ts`: spin, orbit, breathe, drift, colour cycle, push/pull, camera spin, spiral zoom, shake), loop maker, dice with history, stagger (`components/Motions.tsx`, inspector). Exercised in the browser: handle drag, key drag, drift + dice, spiral zoom, loop maker.

- **M8 Music.** Analysis in `src/core/audio.ts` (band envelopes, waveform peaks, onsets, tempo estimate, MIDI reader, WAV writer) and `src/core/music.ts` (markers from onsets and MIDI, keys from MIDI, length from music); in the browser `src/app/audio.ts` (decode, keep the file in IndexedDB, playback with the audio clock driving the playhead, scrub grains), the music lane (`components/audioLane.ts`) and the Music panel with the MIDI dialog (`components/Music.tsx`, top bar). `e2e/music.spec.ts` passes: load a WAV, length from music, estimate and type the BPM, snap a key to a beat, play in sync, onset and MIDI markers (the audio part of acceptance 8).

- **M9 Morph.** `src/core/states.ts` (compare two flames, repair what is safe, refuse chain mismatches with the reason; `addState`, state key operations) on top of `morph.ts`; the Morph panel (`components/Morph.tsx`, top bar: states, report, state keys, short-way angles) and the state lane in the timeline (drag a state key). `tests/states.test.ts` (9) and `e2e/morph.spec.ts` pass: **acceptance 9**. Not built: the two-palette table (the first flame's palette is used, and the report says so).

- **M10 Finish.** Calibration kit (`src/core/calibrate.ts`, `src/app/calibration.ts`, `components/Calibrate.tsx`; More > Calibrate): files A and B, frame reading, candidate laws, the result kept in the browser and as JSON; a confirmed result switches on native tension-1 knots in the compiler (`settings.tension1`) and removes its part of notice 16. Three coach marks (`components/Coach.tsx`). README and `docs/GUIDE.md` with screenshots (`npm run shots`). `e2e/main.spec.ts` (acceptance 8), `e2e/calibrate.spec.ts`, `e2e/built.spec.ts` (the built file from the file system, no network requests). Last full run: 184 unit tests, 9 end-to-end tests, `npm run build`.
- **Welcome screen and tips (24 Dec 2026).** First run: a welcome screen over the moving example (`components/Tips.tsx`: open a file, explore, take the tour). The three coach marks became eight chapters, 30 marks (`src/app/tips.ts`: the chapters as data, what advances a mark, what offers a chapter; `components/Coach.tsx` draws the one on screen). More > Tips replays the welcome screen, starts a chapter, turns the tips off; seen chapters and the switch are in IndexedDB `settings/tips`. `tests/tips.test.ts` (4), `e2e/tips.spec.ts` (3). Last run: 188 unit tests of which 187 pass (the corpus round trip fails on 22 damaged files in `D:\Flames2\Unsorted\_Unsorted_xml`, the library holds 14,489 files now against 6,807 at M2; the code it tests did not change), 12 end-to-end tests pass (run with `FLAMEKEYS_BROWSER` set to the installed Chrome: Playwright's own Chromium is not on this machine), `npm run build`.

## Next

Nothing is in progress. Not built, and said so in the README: the two-palette table for morphs; EXR frames in the calibration page. Not verified by anyone yet: acceptance 11 (below), and the calibration against a real render (the page was tested with frames drawn by the test in place of Chaotica's).

Three things worth doing next:

1. Per-knot tension: today a curve is written either all smooth or all straight; mixing both in one curve would cut the knot count of tracks that combine holds and eases.
2. Morph palettes: the two-palette table of spec 4.4, once a render confirms how Chaotica blends between the halves.
3. A faster fit for noisy tracks (the corner guard is the slow part), so the budget meter stays live with dozens of noise modifiers.

## Notes for whoever continues

- The compiler's corner guard (`cornerGuard` in `compile.ts`) adds off-frame knot pairs so holds and fades from 0 do not overshoot between frames; it makes fitting noisy tracks slower (about 0.5 s per heavy track). Optimise only if the live meter feels slow.
- The Winter survey is in `reference/winter_survey.md` (not committed). Read it before changing the translator.
- `npm run e2e` starts its own dev server on port 5199 and runs WebGL in software. `npm run examples` rewrites `examples/`.
- The dev server can serve an empty module if a file is written while it reads it: `touch` the file.

## For Cristian

- **Connect your Chaotica library once**: More > Connect Chaotica, choose the `data` folder inside `C:\Program Files\Chaotica`, then `%APPDATA%\Chaotica\user_transforms`. The browser's folder dialog needs your hand.
- **The one real check (acceptance 11)**, when nothing else is rendering on the GPU:
  1. Open `examples/ember_wheel_animated.chaos` in Chaotica. It must open without an error dialog.
  2. Render > Render Animation (8 s at 30 fps, 960 x 540: 240 frames). Batch mode stays on afterwards: switch it off before opening anything else.
  3. Hold `frame000000.png`, `frame000120.png` and `frame000239.png` against `docs/check/preview_first_frame000000.jpg`, `preview_middle_frame000120.jpg` and `preview_last_frame000239.jpg`. Framing, the position and turn of each shape and the zoom should agree; tone, glow and grain will differ (the preview's look is approximate).
- **The calibration renders**: More > Calibrate in the app; the steps are on the page and in `docs/GUIDE.md` (Calibrate). Two renders of 60 frames at 256 px. Move the frames of file A into their own folder before opening file B: both renders use the same frame names.
- Nothing was pushed or published. All work is in local commits on `main`.

## Tested on 31 Dec 2026

- `npm test`: 226 passed, with the library files present. `tests/hostile.test.ts` feeds damaged and hostile flames, projects, transform libraries and MIDI files to every reader, from fixed seeds.
- `npm run e2e` (Chromium): 17 passed. The main path, tips, built page and hostile files also pass in Firefox and in WebKit, the engine of Safari: `npx playwright test --project=firefox` or `webkit`, 8 each.
- `npm audit`: 0. Known and accepted: rows and key buttons are smaller than 24 px (WCAG 2.5.8).
- The new CI workflow has not run on GitHub yet.

## Map of the core (src/core)

| File | What |
|---|---|
| `xml.ts` | parse with spans, `applySplices`, byte-string helpers |
| `num.ts` | number text (shortest round trip, no exponent; knot times 9 decimals) |
| `chaos.ts` | `openFlame()` -> `Flame` (params by path, iterators, anim, imaging, palette) |
| `law.ts` | Chaotica's interpolation law, `refine()` knot fitting |
| `tracks.ts` | keys, interpolation, extrapolation, modifiers, `evalTrack()` |
| `validate.ts` | what a `.flamekeys` file must hold before it is opened |
| `project.ts` | the `.flamekeys` project, `newProject()`, `updateBase()` |
| `eval.ts` | `makeCtx()`, `channelValue()`: the one evaluation path |
| `morph.ts`, `states.ts` | state track evaluation; making two flames compatible, state and state key operations |
| `compile.ts` | tracks -> knots within tolerance and budget |
| `export.ts` | `buildExport()` splices, report |
| `checks.ts`, `fixes.ts` | the 19 checks, their fixes, `exportProject()` gate |
| `edit.ts` | every editing gesture as a pure function |
| `synth.ts` | writes whole synthetic worlds (examples, tests, calibration) |
| `winter/` | `parse.ts`, `lower.ts` (stdlib semantics, JS and GLSL), `library.ts` (`readTransformXml`, `Library`), `builtins.ts` |
| `plan.ts` | `buildPlan()`, `fillFrame()`, `planOf()`, `valuesAt()`: the flame as numbers for one time |
| `walker.ts` | the chaos game in JS: efficiency, zoom-out, histogram |
| `motions.ts` | motions as keys or modifiers, `makeLoop()`, dice seeds |
| `audio.ts`, `music.ts` | music analysis and MIDI; what they write into a project |
| `calibrate.ts` | the calibration files, reading blob centroids, comparing with candidate laws |

App debugging: `window.__flamekeys = { store, actions, preview, debug, sound, addState, synth }` (`debug.compareWithWalker()`, `debug.checkLibraryGlsl(files)`, `debug.valueAt(channel, t)`); `?fresh` in the URL opens the example without reading or writing the saved session, and without the welcome screen or any tip; `__flamekeys.tips` starts chapters from the console.
