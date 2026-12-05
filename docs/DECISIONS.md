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
- An already animated file that lacks some `anim_*` nodes keeps lacking them (absent means no motion blur, uniform, no wrap) unless the editor shows something else; a still that gets its first curve receives all five.
- Between two frames the exported curve must stay inside what the track itself does there (within tolerance) and must not cross 0 where the track never does; the compiler adds a mirrored pair of off-frame knots at such corners (a hold that jumps, a fade in from 0), 1/64 of a frame apart.
- Check 8's "dips below 0" fires only when the dip exceeds 5% of the track's tolerance; smaller ones are inside the stated tolerance.
- Checks 4, 5 and 14 (length, fps, exposure) are raised only when the export will hold animation; a still is not judged on its timing.
- Check 6 treats a static weight 0 inside a chain as an error even when the source file already had it.
- "Move to the summed list" re-paths the tracks of the moved variation and of the chain items after it.
- "Bake to keys" turns a tension-0 native curve into smooth keys at its knots, and a curve with tension or wrap into linear keys on the frames where it bends.
- The zoom-out fix moves (or adds) the zoom key at that time; with a still camera it zooms the whole animation out.
- Changing a value at the playhead moves the keys by the difference, so with modifiers or a morph on top the value shown is still the value typed.
- Imaging values and `time_scale` are read-only rows: Chaotica cannot key them and export never changes them.
- Keys cannot be dragged before time 0; they may sit after the end of the animation.
- Paste goes to the keys' own parameters; it goes across to other parameters only when different rows were selected after copying.
- Ctrl+A selects the keys of the selected rows, or every key when no row is selected.
- The loop region is set by dragging the top edge of the ruler; a click there, or L, turns it on and off.
- A number drags at 0.6% of its value per pixel (0.5 degrees for angles); Shift is ten times finer, Ctrl ten times coarser.
- Box-selecting keys also selects their rows, so the inspector shows the tracks they belong to.
- `?fresh` in the URL opens the built-in example and neither reads nor writes the saved session (used by the end-to-end tests).
