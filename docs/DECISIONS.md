# Decisions the spec did not make

One line each. Newest at the bottom.

- Files are handled as byte strings (one char per byte), so a file with invalid UTF-8 still round-trips; names are decoded as UTF-8 only for display.
- Numbers are written without exponent notation (`0.0000001`, not `1e-7`), although 971 corpus files show Chaotica reads exponents: plain decimals are the safest text.
- A file whose root is not `<world>` (flam3 XML, fragments) is refused on open with a message, like legacy files.
- Default animation for a still: 10 s, 30 fps, exposure 0, uniform.
- Animation settings the user never changed are left exactly as the file has them (even odd ones) until Flamekeys writes a curve of its own; then all five `anim_*` nodes are written.
- A track whose value is the same on every frame is exported as a static value, not a curve.
- A muted track is ignored by the preview and by the export alike (the parameter shows its static value).
- "Smooth" keys use monotone automatic tangents that are flat at the first and last key (like auto-clamped handles), so a smooth track never overshoots its keys.
- Tolerance presets: draft = 4x, normal = 1x, exact = 0.25x the spec's tolerance.
- The link modifier replaces the value: value = factor x source + offset.
- Oscillator rate in "beats" means the length of one cycle in beats.
- With a morph, an ordinary track adds (track value - base static value) on top of the morphed value.
- In a morph, angles are unwrapped key to key (each state key continues from the previous one the short way) so the exported curve never jumps by a turn.
- A source with `wrap_anim` on: untouched, it is written back verbatim with wrap on; once Flamekeys writes any curve of its own, the native curves are re-fitted through the (unverified) wrap model and the export has wrap off, with notice 16.
- A native curve whose track was removed or muted is written as a static value (its first knot, or the user's override).
- The curve data budget counts animation curves (`val_curve`) in the whole file, including other IFS; tone curves are not counted.
