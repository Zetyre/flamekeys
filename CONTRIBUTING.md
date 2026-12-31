# Contributing to Flamekeys

Thanks for looking. Bug reports, ideas and pull requests are welcome. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Where to go

- A question, an idea you want to talk over, or a loop you made: [Discussions](https://github.com/Zetyre/flamekeys/discussions).
- Something broken or missing: an [issue](https://github.com/Zetyre/flamekeys/issues/new/choose).
- A security problem: privately, as [SECURITY.md](SECURITY.md) says.
- Chaotica itself (rendering, licences, installation): Glare Technologies, not here.

## Reporting a bug

Open an issue with the Flamekeys version or commit, your browser, your Chaotica version, and the steps that lead to the problem. If a file is involved, attach the smallest `.chaos` file that shows it, and only one you are happy to make public.

## Working on the code

Node 22.12 or later.

```
npm install
npm run dev
npm test
npm run build
```

Turn the commit hook on once with `git config core.hooksPath .githooks`: it refuses files that must not be committed.

For anything larger than a small fix, open an issue first, so that you do not spend a weekend on something that will not be merged. Issues marked [good first issue](https://github.com/Zetyre/flamekeys/labels/good%20first%20issue) are a good way in. The map of the code is at the end of [docs/STATUS.md](docs/STATUS.md).

Run `npm test` and `npm run build` before you open a pull request. Both run again on GitHub for every pull request.

Keep a pull request to one change, and say in its description what you ran and what you did not. A change in behaviour needs a test, and a line under the next version in [CHANGELOG.md](CHANGELOG.md) if a user would notice it. New runtime dependencies are rarely accepted: the app is one file that works offline.

Cristian Marrero maintains the project and decides what is merged. It is one person, so an answer can take a week or two.

## Rules that are not negotiable

1. Never break a file. Content Flamekeys does not understand passes through byte for byte.
2. The exported motion equals the motion shown, on every frame, within the stated tolerance.
3. Nothing from Chaotica goes into this repository: no transform sources, no standard library, no example files. The same holds for flames from anyone's library. Flames committed here are written for Flamekeys, except the four by Cristian Marrero in `examples/` (Iris, Borehole, Faultline, Allflame), which he included.
4. The app makes no network requests at run time.
5. Statements about how Chaotica behaves go in `docs/CHAOTICA_ANIMATION_REFERENCE.md`, marked measured, documented, census or inferred. Measure before you state.

## Licence

By contributing you confirm that the work is yours to give, and you agree that it is released under the licence of the code, [AGPL-3.0-or-later](LICENSE). You keep your copyright.
