# Flamekeys

[![CI](https://github.com/Zetyre/flamekeys/actions/workflows/ci.yml/badge.svg)](https://github.com/Zetyre/flamekeys/actions/workflows/ci.yml) [![Licence: AGPL-3.0-or-later](https://img.shields.io/badge/licence-AGPL--3.0--or--later-ec3a0c)](LICENSE)

A keyframe animation editor for [Chaotica](https://www.chaoticafractals.com/), the fractal flame renderer. You open a `.chaos` file, animate its parameters on a timeline with a live preview, and export a `.chaos` file that Chaotica renders.

**Unofficial.** Flamekeys is not affiliated with, endorsed by or supported by Glare Technologies. Chaotica is Glare's product and is required to render what Flamekeys exports. Flamekeys reads the transform library from your own Chaotica installation; it ships none of it.

![The editor: parameters, preview, inspector and timeline](docs/img/editor.jpg)

## What it does

- Opens `.chaos` files from Chaotica 1.x and 2.x and writes them back with everything it does not understand untouched, byte for byte.
- Keys on every parameter Chaotica can animate: camera, affines, variation parameters, colour, weights. Dope sheet and curve editor, easing, Bezier handles, oscillators, noise, links between parameters, ready-made motions, a loop maker.
- A WebGL preview that follows a drag while you make it. The look is approximate; the motion is the motion Chaotica will compute.
- Music: load a track, set the tempo, snap keys to beats, drive parameters from loudness, import MIDI notes as markers or keys.
- Morph between two or more flames with the same structure.
- Checks while you work for the things that make Chaotica refuse a file or render it blank, and an export that is blocked when one of them is true.

It runs in the browser from one HTML file. It makes no network requests and sends nothing anywhere; your files stay on your computer.

## Use it

Download `flamekeys-<version>.html` from the [latest release](https://github.com/Zetyre/flamekeys/releases/latest) and open it in Chrome or Edge. There is nothing to install. The first run opens an example that is already animated; [the guide](docs/GUIDE.md) explains the rest.

## Build it

Node 22.12 or later.

```
npm install
npm run dev        # http://localhost:5183
```

or build it once and open the result:

```
npm run build      # writes dist/index.html, one self-contained file
```

Open `dist/index.html` in Chrome or Edge straight from the disk, or put it on any static host.

## Connect Chaotica

The preview needs the formulas of the transforms your flames use. Flamekeys has its own versions of 46 common ones; the rest it reads from your installation.

1. More (the `···` button) › **Connect Chaotica…**
2. Stock transforms: choose the `data` folder inside the folder Chaotica is installed in (it holds `standard_transforms.xml`).
3. Your own transforms: choose `%APPDATA%\Chaotica\user_transforms`, if you have any.

The browser asks whether to "upload" the folder. That is its word for letting the page read it; nothing leaves the computer. The library is kept in the browser's storage, so this is done once. A transform Flamekeys cannot translate is drawn as `linear` in the preview and marked; animating and exporting it works as for any other.

## Render the export

**Export** (Ctrl+E) writes `<name>.chaos` to your downloads folder and shows a report: every curve written, its number of knots and its worst error on any frame.

Open the file in Chaotica, then choose **Render › Render Animation**. The length and frame rate are in the file; Chaotica writes numbered PNG frames. If the flame uses your own transforms, they must be installed in the Chaotica that renders it.

## Known limits

- Chaotica keeps all the keyed data of a file in one table of 65,536 numbers. Flamekeys budgets 62,000, shows the fill in the top bar, loosens tolerances when a project gets close (and says which), and blocks an export that would not fit.
- The animation length is a whole number of seconds.
- The palette cannot be keyed in Chaotica. Colour moves through each iterator's palette index and blend speed. A morph uses the first flame's palette.
- A variation cannot be faded in or out of a pre or post chain: at weight 0 it blanks the picture. Flamekeys flags a weight that reaches 0 there and refuses to morph flames whose chains differ.
- The preview's look (tone, glow, anti-aliasing, motion blur) is an approximation. Positions, timing and framing are exact.
- Files older than Chaotica 1.0 (`flam3_IFS`) are refused with a message: save them again in Chaotica first.
- Curves imported with a tension other than 0, and files with "Wrap animation" on, are previewed with a model that has not been measured in Chaotica. They carry a notice until you calibrate.
- Chaotica's licence tiers limit the size and length of animations (free: 480p, 30 s at the time of writing). Flamekeys tells you when a project goes beyond the tier you set; it does not enforce anything.
- Not built: the two-palette table for morphs, EXR frames in the calibration page.

## Calibrate

Flamekeys' curve law was measured on Chaotica 2.2.2 and it works without this step. Two details were never measured: what a knot tension other than 0 does, and how a curve repeats with "Wrap animation" on. More › **Calibrate…** settles both for your version: it saves two small files, you render each in Chaotica (60 frames at 256 px), and you give the frame folders back. If the frames confirm the model, linear moves and holds are written with far fewer knots, and the notices go away. The steps are in the [guide](docs/GUIDE.md#calibrate).

## Develop

```
npm test           # unit tests (Vitest)
npm run e2e        # the app in headless Chromium (Playwright), WebGL in software
npm run build      # type-check, build the site and the command-line tool
npm run cli -- info|check|export <file>
npm run shots      # the guide's screenshots again
```

Tests that need real files (a library of `.chaos` files, a Chaotica installation) read their folders from an untracked `local.config.json` and are skipped without it. The keys the tests read are in `tests/helpers/local.ts`; the main ones:

```json
{
  "corpus": ["D:/path/to/your/flames"],
  "standardTransforms": "C:/Program Files/Chaotica/data/standard_transforms.xml",
  "userTransforms": "C:/Users/you/AppData/Roaming/Chaotica/user_transforms"
}
```

`docs/SPEC.md` is the specification, `docs/CHAOTICA_ANIMATION_REFERENCE.md` is what is known about Chaotica's animation (each statement marked measured, documented, census or inferred), `docs/DECISIONS.md` lists the choices the specification left open, `docs/STATUS.md` says where the build stands.

More (`···`) also opens seven example flames. Ember wheel, Glass fern and Tide pool were written for Flamekeys. Iris, Borehole, Faultline and Allflame are flames by Cristian Marrero, animated in Flamekeys as 8-beat loops at 120 BPM; the projects are in `examples/`, free to open, change and render under [their own licence](examples/LICENSE.md). Nothing in this repository comes from Chaotica.

To render those four in Chaotica, its `user_transforms` folder needs the custom transforms they use (`spatial_anomaly`, `hexi`, `horseshoe2`, `bulge`, `loonear_plane`). The preview draws them without it.

## What comes next

The next step is a VJ loop machine built on the editor. Smaller plans are in [docs/STATUS.md](docs/STATUS.md#next), and what changed in each version is in the [changelog](CHANGELOG.md).

## Contributing

Issues and pull requests are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) first. Questions and loops you made go in [Discussions](https://github.com/Zetyre/flamekeys/discussions).

## Licence

Flamekeys is © 2026 Cristian Marrero ([Holomorph](https://www.instagram.com/holomorph.media/)) and contributors, under the [GNU Affero General Public License](LICENSE), version 3 or later. You may use, change and share it. If you give others a changed version, or let them use one over a network, you must offer them its source code under the same licence. More › About in the app links to the source; if you publish your own version, point `SOURCE_URL` in `src/app/about.ts` to yours.

What you make with Flamekeys is yours: the licence covers the program, not your flames or renders.

The four flames Iris, Borehole, Faultline and Allflame are under CC BY-NC 4.0: credit, no commercial use. See [examples/LICENSE.md](examples/LICENSE.md).
