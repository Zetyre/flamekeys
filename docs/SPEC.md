# Flamekeys: specification

A keyframe animation editor for Chaotica. Unofficial; not affiliated with Glare Technologies.
Decided with Cristian on Dec 5, 2026. Facts about Chaotica are in `CHAOTICA_ANIMATION_REFERENCE.md` ("the reference"); this file says what to build.

## 1. What it is

Flamekeys opens a `.chaos` file, lets the artist animate it the way any keyframer works (scrub, change a value, a key appears; drag keys on a timeline; shape curves; press play), and writes a `.chaos` file that Chaotica renders exactly as planned. Chaotica stays the renderer and the place where flames are designed. Flamekeys replaces only Chaotica's Animation Editor.

Decisions (Cristian's answers):

- A web app: static site, no server, no install. TypeScript. English interface. MIT licence.
- Used by hand like a keyframer, not through prompts. No agent interface in this version.
- A full real-time preview of the flame that reads the transform library from the user's own Chaotica installation.
- Music sync and morphing between flames are in the first version. Dome guides are not.
- The public repository ships only simple example flames written for it. No Chaotica file, no flame by anyone else, nothing from Cristian's library is ever committed.
- Name: Flamekeys. "Chaotica" appears only descriptively ("for Chaotica").

Four promises, in priority order. When they conflict, the earlier one wins.

1. **Never break a file.** What Flamekeys does not understand it copies through byte for byte. An export that Chaotica would refuse, render blank or render wrong is blocked or flagged before it is written.
2. **What you see is what Chaotica renders, in time.** The value of every parameter on every frame of the export equals the value shown in Flamekeys within a stated tolerance. The picture of the preview is an approximation; its motion is not.
3. **Direct.** Every edit is one gesture on the thing itself, with the picture updating as it happens.
4. **Powerful.** Many parameters at once, real interpolation choices, generators, music, morphs.

## 2. How it fits Chaotica

- **Project file** `name.flamekeys` (JSON): embeds the text of the source `.chaos` file(s), the tracks, markers, audio reference and settings. One file holds everything except the audio.
- **Open** a `.chaos` (still or animated) or a `.flamekeys`. Native curves found in a `.chaos` become tracks of type "native" (section 4.2). If a world holds several IFS, the user picks one; the others pass through.
- **Export** writes `name.chaos`, plus a short report (frames, curve data used, warnings, user transforms the file needs).
- **Update base**: the artist goes back to Chaotica, changes the flame, saves, and loads that file into the open project. Parameters with a Flamekeys track keep the track; everything else takes the new file's values and structure. Tracks whose parameter no longer exists are listed and kept disabled, never deleted silently.
- **Connect Chaotica** (once): the user selects Chaotica's `data` folder (for `standard_transforms.xml` and `winter_stdlib.txt`) and, if they have one, their `user_transforms` folder. Flamekeys keeps a parsed copy in the browser (IndexedDB). It gives the preview every transform and gives the editor each parameter's default, range and tooltip. Without it Flamekeys still works: a built-in set of about 25 classic transforms previews, anything else is drawn as linear and badged.
- Export never writes imaging keys, never changes imaging values, the palette or the picture size unless the user changed them in the settings panel.

## 3. Interface

One window, four regions, all resizable; the layout of a keyframer.

- **Top bar**: project name; Open, Save, Export; undo/redo; animation settings (length, fps, exposure time and shape, picture size); the **curve data meter** (used of 65,536, section 5); the **problems badge** (count by severity).
- **Left, parameter tree**: Camera (position, rotation, zoom) / Camera lens (affines, variations) / Iterator N (Pre affine, Post affine, Variations by list, Colour, Weights). Search box; "animated only" filter; each row has a number field that drags to change, a key diamond (empty, key here, animated), and a mute toggle. Selecting rows shows their tracks in the timeline. Imaging rows are shown read-only with the reason.
- **Centre, viewport**: the preview with playback controls (play, loop, frame step, speed, quality), the time in seconds, frames and bars:beats. Overlays, each toggleable: iterator triangles as gizmos (drag to move, rotate, scale: pre and post affines), the camera frame, motion paths of the selected offset or camera position with dots at keys (draggable), safe-frame guides.
- **Bottom, timeline**: ruler in time and in beats; audio waveform lane; marker lane; one row per animated parameter, grouped like the tree, collapsible. Two modes with a toggle: **dope sheet** (keys as diamonds) and **graph** (curves of all selected tracks overlaid, each in its colour, with handles). Box select, multi-select, move, scale in time (drag the selection's edges), copy/paste (also across parameters), duplicate, reverse, delete, nudge by frames. Snap to frames, beats, markers, other keys. A loop region.
- **Right, inspector**: for selected keys: time, value, interpolation, easing; for a track: its modifiers and generators; for nothing selected: animation settings and the problems list.

Rules of behaviour:

- **Auto-key** is on by default: changing any animatable value at the playhead sets a key there. With auto-key off, a change on an animated parameter offsets the whole track (shown as such).
- The preview follows every drag live. During a drag it may lower its quality; it must not lag behind the pointer.
- Everything is undoable without limit, including imports and exports of state. Autosave to IndexedDB every few seconds; reopening the page restores the session.
- "Clear animation" exists for a parameter, a group, and the whole project.
- Keyboard: Space play/stop, K key at playhead, comma/period frame step, Home/End, Ctrl+Z/Y, Ctrl+C/V/D, Delete, G toggle graph, F frame selection, ? shortcut sheet. Listed in one help overlay.
- Time is shown in seconds and frames together; lengths are whole seconds by construction (the length field takes integers only).
- Angles are entered in degrees and stored unwrapped; a rotation key offers "+1 turn / -1 turn" and "shortest way".
- Zoom (`sensor_width`) interpolates in log space by default (a constant-speed zoom), with a per-track switch to linear.
- First run opens a built-in example already animated and playing, under a welcome screen with three choices: open a .chaos file, explore the example, take the tour. The tips are coach marks in short chapters (at most four marks each) that together cover the whole editor: one mark at a time, anchored to the real control, never over a dialog, clicks pass through. A chapter is offered once, the first time its feature is opened; More > Tips replays the welcome screen, starts any chapter and turns the tips off. What was seen and the switch are kept in the browser, outside undo.

## 4. Animation model

### 4.1 Tracks

A track animates one channel: a `real`, or one component of a `vec2` (x and y are separate tracks in the editor and are merged at export, section 5). A track is a function of time made of:

- **Keys**: time (any time; snapping is a tool, not a constraint), value, and the interpolation of the segment that follows: `smooth` (auto tangents, monotone so it never overshoots), `linear`, `hold`, `bezier` (free handles, weighted), or an easing preset (sine, quad, cubic, quart, expo, back, smootherstep; in, out, in-out). Tangent handles can be broken or unified.
- **Before the first and after the last key**: hold, continue the slope, loop, or ping-pong.
- **Modifiers**, a non-destructive stack applied after the keys: oscillator (sine, triangle, saw, square, with rate in Hz or beats, amplitude, phase, optional amplitude envelope); noise (seeded, smooth, rate and amplitude); audio follower (section 7); link (follow another track: factor and offset); clamp (min, max); loopable (forces rates to divide the animation length so the file loops).

A track's value at any time is a pure function of the project (same time, same value; all randomness is seeded).

### 4.2 Native tracks

Curves read from a `.chaos` file are kept as Chaotica knots with their tensions and evaluated by the measured law (reference, section 4). Untouched, they are written back verbatim. Editing one in the graph converts it to a normal track with keys at its knots ("smooth" segments reproduce a tension-0 curve closely; the converted track is drawn over the original so the artist sees any difference before accepting). Curves with non-zero tension or files with `wrap_anim` on are evaluated with the unverified model and carry a notice until the calibration (section 10) confirms it.

### 4.3 Generators ("motions")

One-click starting points applied to the selected parameters; each creates ordinary keys or modifiers that can be edited afterwards:

- Spin (N whole turns over the length or a range), orbit (an offset circling a centre), breathe (lengths), drift (seeded noise on several parameters at once, with one amount slider), colour cycle (`palette_index`), camera push/pull (log zoom), camera spin, spiral zoom (zoom plus rotation about a chosen point of the picture, keeping that point fixed), shake.
- **Loop maker**: makes the whole animation a seamless loop: matches first and last values and slopes of every track, and sets every oscillator and noise to periods that divide the length.
- **Dice**: re-rolls the seed of the selected generators; a history strip keeps the last rolls to go back to.
- **Stagger**: offsets the selected keys per iterator by a time step (cascades).

### 4.4 Morph between flames

A project can hold several flames as **states** (each a `.chaos` file) and a **state track**: keys that name a state, with interpolation like any other track. At a state key every parameter takes that state's value; between two state keys each parameter is interpolated (angles the short way unless set otherwise, lengths and zoom in log space, offsets linearly). Ordinary tracks add on top of the state track as offsets.

States must share a structure. On adding a state Flamekeys reports and, where it is safe, repairs:

- Same iterator count: if not, the shorter one is padded with iterators of base weight 0 (allowed, with a warning that efficiency and look should be checked).
- A variation present in one state and absent in the other: added at weight 0 if it sits in the summed `transforms` list; **refused** if it sits in a `pre_transforms` or `post_transforms` chain (reference, trap 5), with the explanation.
- Different palettes: choice between keeping one state's palette, or a two-palette table (each palette resampled into one half, `palette_index` remapped per state; two states at most, marked experimental).
- Different imaging or picture size: the first state's is used; said in the report.

## 5. Export: from tracks to Chaotica curves

The compiler is what makes promise 2 true. For every animated parameter:

1. Sample the track at every frame time t = n / fps and at t = length.
2. Choose knots so that Chaotica's own interpolation (cubic Hermite, mean-of-slopes tangents, flat ends, tension 0) reproduces the samples within the tolerance **on every frame**. Start from the key times snapped to frames, the first and last frame and the end time; then, per round, add the worst frame of every segment that is out of tolerance, until none is (the method of `reference/chaos_law.py refine`). This automatically places dense knots around holds, corners and both ends, and few knots on smooth stretches.
3. A `vec2` writes one curve: the union of its two components' knots.
4. Write the curve in exactly the shape Chaotica saves (reference, section 2), tensions all 0.

Tolerance: per track, the larger of 0.05% of the track's value range and an absolute floor by kind (angle 0.005 degrees, length 1e-5, offset 1e-5, weight 1e-5, palette index 1e-5); adjustable globally (draft / normal / exact).

Budget: the cost of a curve is knots x (components + 3) doubles; the file's total must stay under 62,000 (hard limit 65,536). The meter shows the live total. If the total is over, the compiler relaxes tolerances of the costliest tracks step by step up to 4x and says so; if that is not enough, export is blocked with the list of tracks by cost and the suggestion to shorten, simplify or split the animation.

After fitting, the compiler evaluates each written curve by the law at 4 sub-steps per frame and checks sign and range constraints (section 6). The graph view can draw this exported curve over the track ("show what Chaotica will do") with its knots.

Also written: `anim_length` (integer), `anim_fps`, `anim_exposure_time`, `anim_exposure_shape`, `wrap_anim` false, in Chaotica's child order. Numbers are written with the shortest text that round-trips a double; knot times with at most 9 decimals.

Later, if the calibration confirms that tension 1 gives straight segments, the compiler may use tension-1 knots for linear and hold segments (2 knots instead of many). It is a switch that is off until then.

## 6. Checks ("problems")

Run continuously in a worker; each problem names the parameter and time, explains the consequence in one sentence, and offers a fix where one exists. Errors block export (with an explicit "export anyway" only where noted).

| # | Check | Level | Fix offered |
|---|---|---|---|
| 1 | Curve data over 65,536 doubles | error | relax tolerance, list of costliest tracks |
| 2 | Curve data over 62,000 | warning | same |
| 3 | An imaging value has a curve (imported file) | error | freeze at the playhead's value |
| 4 | Length not a whole number of seconds (imported) | error | round up |
| 5 | Length under 3 s, or fps under 5 | warning; fps under 1 error | set to minimum |
| 6 | A variation inside a `pre_transforms`/`post_transforms` chain reaches weight 0 (exported curve's range includes 0, or a static 0) | error | move to the summed list, or clamp above 0 |
| 7 | A variation in the summed list reaches weight 0 and is a user transform or one whose source divides by `weight` | warning | none: "test a still at weight 0 in Chaotica" |
| 8 | Exported curve leaves the allowed range: `sensor_width` <= 0, a negative weight or axis length where the keys never are, all base weights 0 | error | add clamp modifier, tighten tolerance |
| 9 | Palette table not 256 entries | error | resample |
| 10 | Transform not in the connected library | warning ("Chaotica refuses files that use a transform it does not have") | none |
| 11 | User transforms in use | info: list of files that must be installed where the file is rendered | copy list |
| 12 | Estimated efficiency under 5% at some time (section 8.3) | warning, with the time and the zoom-out that would reach 5% | apply zoom-out to that key |
| 13 | Estimated efficiency 0 or the walk produces NaN | error (export anyway allowed) | none |
| 14 | Exposure time longer than a frame | warning | set to one frame |
| 15 | Licence tier limits (tier chosen in settings; default "don't check") | info | none |
| 16 | Imported curve has non-zero tension, or file has `wrap_anim` on | info: evaluated with an unverified model | bake to keys |
| 17 | `time_scale` not 1, several IFS, unknown nodes | info: passed through unchanged | none |
| 18 | Legacy `flam3_IFS` file | error on open: re-save in Chaotica 2 | none |
| 19 | A track's parameter is missing after "Update base" | warning | reassign or delete |

The threshold of check 12 is a setting (default 5%).

## 7. Music

- Load an audio file (WAV, MP3, OGG, FLAC via the browser's decoder). It is referenced by name and re-linked on reopening; never uploaded anywhere.
- Waveform lane on the timeline, with an optional three-band view (low, mid, high energy).
- Tempo: type the BPM, tap it, or estimate it from the audio (onset autocorrelation; shown as a suggestion with its confidence, never applied silently). Offset of beat 1. Time signature. The ruler shows bars and beats; snapping to beats and subdivisions.
- Playback plays the audio in sync with the preview; scrubbing plays short audio grains.
- Markers: add at the playhead (M), name, colour; "markers from onsets" with a sensitivity slider.
- MIDI file import: notes of a chosen track or pitch become markers or keys on the selected parameters (velocity mapped to value).
- Audio follower modifier: a band's energy envelope (attack and release) scaled into a parameter.
- The animation length is set from the music with one click: its duration rounded up to a whole second.

## 8. Preview

### 8.1 Renderer

A chaos-game flame renderer in WebGL2 (works in every current browser; no WebGPU requirement):

- Point states live in float textures; each pass picks the next iterator from the transition table (reference, trap 12), applies pre affine, the pre chain, the summed variations, the post chain, the post affine, and carries a colour coordinate (`palette_index`, `blend_speed`); points are then drawn through the camera lens and camera (reference, trap 11, including the +8 px scale) into a float accumulation buffer, with `opacity`.
- Tone mapping follows flam3's published log-density method with the file's brightness, gamma, vibrancy, highlight power, background colour and tone curves, approximately. A fixed note in the viewport says the look is approximate and the motion is exact.
- Progressive: accumulates while idle, restarts on change; during playback it renders a fixed sample budget per frame, adapting to hold the frame rate. Quality presets.
- All parameter values come from the same track evaluation the export uses. An option previews the exported curves instead of the tracks.
- Motion blur is not previewed in the first version (the exposure settings are only written to the file).

### 8.2 Transforms from the user's Chaotica

A **Winter-subset translator** turns each `transform_def` (reference, section 6) into a JavaScript function (for the CPU walker, tests and checks) and a GLSL function (for the preview). It follows Glare's public language reference and covers what the transform library actually uses; the first task is to survey the constructs used across the installed `standard_transforms.xml` and the stdlib and list them. Scalars are `float` in GLSL and `number` in JS; `vec2`, `vec3`, `vec4`, `complex`, matrices and the stdlib functions map to small runtime libraries on both sides. `unit_rnd_i` inputs come from the renderer's random generator. Init functions run in JS once per frame and their results are uniforms.

- A transform that fails to translate or to compile is replaced by `linear` in the preview and listed in a "not previewed" badge; nothing else is affected.
- Coverage target: at least 90% of the stock library and of the user's transforms; the Connect dialog shows the count and the list of failures with the reason.
- No transform source from Chaotica is stored in the repository or sent anywhere; the parsed library lives only in the user's browser. The built-in fallback set (linear, sinusoidal, spherical, swirl, horseshoe, polar, handkerchief, heart, disc, spiral, hyperbolic, diamond, ex, julia, bent, fisheye, eyefish, bubble, cylinder, blur, gaussian_blur, julian, juliascope, curl, and a few more) is written for Flamekeys from the published flam3 formulas.

### 8.3 CPU walker and efficiency

The same model in JavaScript, in a worker: a few thousand walkers, a few hundred iterations. It gives the efficiency estimate (share of visible samples that land inside the picture) along the timeline, sampled at keys and once per second, drawn as a thin lane under the ruler (green, amber under 10%, red under the threshold); it detects NaN and empty pictures; and it is the reference the GPU preview is tested against.

## 9. Architecture

- TypeScript, Vite, React, a small state store with immutable updates and a command history; Canvas 2D for the timeline and graph (virtualised; thousands of keys must stay smooth); raw WebGL2 for the preview; Web Workers for export, checks and the walker; Web Audio for sound; IndexedDB for autosave and the transform library. No backend, no analytics, no network requests at run time.
- One package: `src/core` (no DOM: XML, model, tracks, curve law, compiler, checks, Winter translator, CPU walker, morph, audio analysis), `src/app` (interface), `src/cli` (a thin Node entry on the core: `flamekeys info|check|export`), `examples/` (synthetic flames and projects), `docs/`.
- **XML is edited by splicing, not by re-serialising**: the parser keeps the source text and the span of every node; an export replaces only the text of changed leaves and inserts or removes the `anim_*` nodes. Opening and exporting an unchanged file gives the identical bytes.
- Parameters are addressed by structural paths with indices (`iterators[2].pre.x_axis_angle`, `camera.lens.transforms[0].params.julian_power`), never by the files' name attributes.
- Tests: Vitest for the core; Playwright for the app (headless Chromium with WebGL2).

## 10. Calibration kit

A page in the app (Help > Calibrate) that closes the reference's open questions on any Chaotica version:

1. It generates `flamekeys_calibration_A.chaos` and `_B.chaos`: the two-blob world of the reference (section 7), 6 s at 10 fps, 256 px, with tension patterns 0 / 0.5 / 1 on interior and end knots (A) and `wrap_anim` on (B).
2. The user renders both in Chaotica (Render Animation) and drops the two frame folders on the page.
3. The page reads the blob centroids from the frames, compares each keyed quantity with the candidate laws, and reports the rms of each. If the working tension model fits within the noise, it enables native tension-1 knots in the compiler and removes notice 16 for such files; the result is stored in the browser and can be exported as a small JSON to share.

The app ships with the law measured on Chaotica 2.2.2 as its default and works without calibration.

## 11. Acceptance

The build is done when all of these hold. Tests that need local files read their folders from an untracked `local.config.json` and are skipped when it is absent.

1. **Round trip**: opening and exporting without changes is byte-identical for every `.chaos` file in the local corpus (about 6,800 files; legacy `flam3_IFS` files excepted and reported).
2. **Curve law**: the TypeScript law equals `reference/chaos_law.py` to 1e-9 on generated cases (uneven knots, 1 to 500 knots, scalar and vec2, with and without tension tables).
3. **Compiler**: for 200 seeded random tracks covering every interpolation, easing and modifier, the exported curve evaluated by the law is within tolerance of the track on every frame; holds do not overshoot; totals respect the budget; a deliberately oversized project is blocked with the cost list.
4. **Native pass-through**: an animated corpus file opened, given one new key on another parameter, and exported, differs from the source only in that parameter and nothing else.
5. **Checks**: each row of section 6 has a test with a file that triggers it and one that does not.
6. **Translator**: on the local Chaotica library, at least 90% of transforms translate, their JS functions run on 1,000 random points without throwing, and their GLSL compiles in headless Chromium; the built-in set matches closed-form values.
7. **Preview**: for three example flames the GPU histogram and the CPU walker's histogram correlate above 0.9; the efficiency estimate is within 3 points of `reference/efficiency.py` on three local files.
8. **App**: Playwright runs the main path: open example, scrub, change a value (a key appears), move and copy keys, switch to graph, edit a handle, add an oscillator, undo all, redo all, export, reopen the export and find the same curves; with audio: load a WAV, set BPM, snap a key to a beat.
9. **Morph**: two compatible synthetic states morph; an incompatible pair (chain mismatch) is refused with the reason.
10. `npm run build` produces a static site that runs from the file system or any static host; `npm test` and `npm run e2e` pass; the README states what Flamekeys is, that it is unofficial, how to connect Chaotica, how to render the export, the known limits, and how to calibrate.
11. **One real check in Chaotica** (by Cristian after the build, or by the build session if it can drive the GUI safely): an exported example opens without an error dialog and its first, middle and last frames match the preview's motion.

## 12. Not in this version

Dome guides, an agent or prompt interface, motion-blur preview, rendering control of Chaotica, a desktop shell, collaboration, a transform editor, palette editing.
