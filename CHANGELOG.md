# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). For Flamekeys, a major version means that older `.flamekeys` projects or the command line need attention.

## [1.0.0] - Unreleased

The first release.

### Editor

- Opens `.chaos` files from Chaotica 1.x and 2.x and writes them back with everything it does not understand untouched, byte for byte.
- Keys on every parameter Chaotica can animate, in a dope sheet and a curve editor: easing, Bezier handles, oscillators, noise, links, ready-made motions and a loop maker.
- WebGL preview, with transforms read from your own Chaotica installation.
- Music: tempo, beat snapping, loudness as a source of motion, MIDI import.
- Morph between flames with the same structure.
- Nineteen checks while you work, and an export that is blocked when Chaotica would refuse the file or render it blank.
- Seven example flames, a welcome screen and tips.
- More › About: the version, the licence and the source code.

### Command line

- `info`, `check` and `export` for `.chaos` and `.flamekeys` files.

### Licence

- The code is AGPL-3.0-or-later. Commits before this change were published under the MIT licence and stay available under it.
- The flames Iris, Borehole, Faultline and Allflame are CC BY-NC 4.0.

[1.0.0]: https://github.com/Zetyre/flamekeys/releases/tag/v1.0.0
