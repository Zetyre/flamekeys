# Contributing to Flamekeys

Thanks for looking. Bug reports, ideas and pull requests are welcome.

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

Run `npm test` and `npm run build` before you open a pull request. Both run again on GitHub for every pull request.

Keep a pull request to one change, and say in its description what you ran and what you did not. A change in behaviour needs a test.

## Rules that are not negotiable

1. Never break a file. Content Flamekeys does not understand passes through byte for byte.
2. The exported motion equals the motion shown, on every frame, within the stated tolerance.
3. Nothing from Chaotica goes into this repository: no transform sources, no standard library, no example files. The same holds for flames from anyone's library. Flames committed here are written for Flamekeys, except the four by Cristian Marrero in `examples/` (Iris, Borehole, Faultline, Allflame), which he included.
4. The app makes no network requests at run time.
5. Statements about how Chaotica behaves go in `docs/CHAOTICA_ANIMATION_REFERENCE.md`, marked measured, documented, census or inferred. Measure before you state.

## Licence

By contributing you agree that your work is released under the MIT licence of this repository.
