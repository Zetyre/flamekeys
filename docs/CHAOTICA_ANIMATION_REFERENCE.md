# Chaotica animation reference

Everything known about animating in Chaotica through its `.chaos` files, collected for Flamekeys (Dec 5, 2026).
Applies to Chaotica 2.2.2 (Windows), the current stable release; 2.2.3 beta (Jan 2023) is the newest build and nothing newer is announced.

Every statement carries its evidence:

- **[M]** measured here by rendering test files in Chaotica 2.2.2.
- **[D]** documented by Glare Technologies (manual, changelog, developer forum posts).
- **[C]** census of 6,807 `.chaos` files (6,113 format 2, 680 format 3, 4 format 1), most of them saved by Chaotica's own GUI.
- **[I]** inferred, not verified. Treat as a hypothesis.

Chaotica has no official description of the file format, no list of animatable parameters and no documented command line for animations. Glare's licence forbids reverse engineering "the software"; this document uses only the plain-text files Chaotica writes and ships, its public documentation, and renders.

## 1. What native animation is

[D] Chaotica animates by keyframe curves: almost any numeric parameter of a world can carry a curve over time. The Animation Editor (Ctrl+T) sets the total length in seconds (0 = still), the FPS, the exposure time and shape (motion blur) and "Wrap animation"; its curve editor shows one parameter at a time, and a knot has a left and a right tension. Rendering is by Render > Render Animation or by Batch mode; frames are written as `frame000000.png`, `frame000001.png`, ... and can be encoded to H.264/HEVC afterwards.

[D] History: 1.5 (2014) keyframes and motion blur; 1.5.1 camera keys; 1.5.2 iterator weights, shader parameters, camera transform parameters and per-iterator time scaling; 2.0.3 the curve editor; 2.0.17 back/forward tension per knot and the exposure shape; 2.0.18 wrap animation; 2.0.23 Render Animation; 2.0.25 a changed tangent at the first and last knot; 2.2.0 default tension of new knots 0.

Pain points users report on the official forum (the brief for Flamekeys): no audio waveform or sync; one parameter visible at a time; no multi-key selection or move; no list of what is animated; no linear or hold interpolation (the workaround is a knot on every frame); scene changes need many curves; no "clear all animation"; undo has lost keyframes; morphing between two worlds must be built by hand. No tool that writes animated `.chaos` files was found; hand-editing the XML is the community's established practice.

## 2. File format

A `.chaos` file is UTF-8 XML. Values are element text; the `name` attribute identifies a node. Types: `int`, `real`, `bool` (`true`/`false`), `string`, `vec2` ("x y"), `vec4` ("r g b a"), `table` (child `<values>` with space-separated numbers), `node` (a named list), and typed containers.

```
world name
  int format_version            2 (most files) or 3; 1 is legacy
  IFS name                      one or more per world [C: 73 files hold several]; the name becomes the batch output name [D]
    imaging
      int  image_width, image_height, image_aa_level, image_layers, (image_quality)
      string antialiasing_mode  mitchell-netravali | strong | fine | smooth
      real mitchell_netravali_blur, _ring, _width      (only in mitchell-netravali mode)
      real brightness, flam3_gamma, flam3_vibrancy, flam3_highlight_power, flam3_gamma_linear_threshold
      bool flam3_use_highlight_power, apply_bg_before_curves
      vec4 background_colour
      curves                    TONE curves, not animation: curve name="overall" | "0" | "5" | "10",
                                tables knots/values on a 0..1 axis, tensions typically "1 0 0 0 1"
      table layer_weights
    real   anim_length          seconds
    real   anim_fps
    real   anim_exposure_time   seconds; 0 = no motion blur
    string anim_exposure_shape  uniform | triangular
    bool   wrap_anim
    camera name
      vec2 pos
      real rotate               degrees
      real sensor_width         world units across the picture
      flam3_transform name      optional "camera transform" (lens), same shape as an iterator's transform
    node name="iterators"
      iterator name
        flam3_transform name
          affine2 name="Pre affine"     real x_axis_angle, x_axis_length, y_axis_angle, y_axis_length (degrees, lengths); vec2 offset
          affine2 name="Post affine"    optional, same fields
          node name="pre_transforms"    optional list of flam3_variation
          node name="transforms"        list of flam3_variation
          node name="post_transforms"   optional list of flam3_variation
        flam3_shader name
          real palette_index, blend_speed, opacity
          table layer_weights
        weights_selector name
          real base_weight              also written "Base weight"
          node name="per_iterator_weights"
            real "Iterator N weight"    also written "iter N weight"; one per iterator (the transition row, "xaos")
        real time_scale                 1 in every file seen
    colouring
      table name="flam3_palette"        256 x 3 floats, 0..1
```

A variation is

```xml
<flam3_variation name="any label">
  <string name="variation_name">julian</string>
  <params>
    <real name="julian">1</real>            <!-- the param named like the variation is its weight -->
    <real name="julian_power">2</real>
    <real name="julian_dist">-1</real>
  </params>
</flam3_variation>
```

Variants a reader must accept [C]:

- Element `transform` with `string type_name` instead of `flam3_variation` / `variation_name` (older files; 10 files mix both).
- `base_weight` and `Base weight`; `iter N weight`, `Iterator N weight`, and free names for renamed iterators ("Dust weight"). Match per-iterator weights by position, not by name.
- The `iterator`'s own `name` can be stale or duplicated; the `flam3_transform` name is no more reliable. Address iterators by index.
- Child order inside `IFS` as Chaotica saves it: imaging, anim_length, anim_fps, anim_exposure_time, anim_exposure_shape, wrap_anim, camera, iterators, colouring. The `anim_*` nodes are absent in stills (5,894 of 7,169 IFS).
- Legacy root child `flam3_IFS` (camera with `scale`, vec2 `rotate`, vec4 `pos`): pre-1.0 files, 4 seen. Not worth supporting; ask the user to re-save in Chaotica.
- Missing variation parameters take the transform's defaults on load [D, 2.0.10].

### Static value or curve

A static value is the element's text. An animated value is the same element holding one child curve instead of text [C]:

```xml
<real name="rotate">
  <curve name="val_curve">
    <table name="knots"><values>0 2.5 5</values></table>          <!-- seconds, increasing -->
    <table name="values"><values>10 55 90</values></table>
    <table name="back_tension"><values>0 0 0</values></table>     <!-- one per knot -->
    <table name="forw_tension"><values>0 0 0</values></table>
  </curve>
</real>

<vec2 name="pos">
  <vec2_curve name="val_curve">
    <table name="knots"><values>0 5</values></table>
    <table name="values"><values>-0.25 -0.29 -0.48 0.10</values></table>   <!-- x y per knot -->
    <table name="back_tension"><values>0 0</values></table>                <!-- one per knot, shared by x and y -->
    <table name="forw_tension"><values>0 0</values></table>
  </vec2_curve>
</vec2>
```

Only two curve kinds exist in the census: `curve` (26,079) and `vec2_curve` (3,195). Curves in the census have 2 to 881 knots (median 19). Six curves have no tension tables (hand-written files); Chaotica loads them.

## 3. What can be animated

"Renders" = keyed by text and rendered correctly here. "Files" = number of occurrences with a curve in the census.

| Parameter | Kind | Status |
|---|---|---|
| camera `pos` | vec2 | renders; 672 files |
| camera `rotate` | real, degrees, unwrapped (values above 360 are fine) | renders; 721 |
| camera `sensor_width` | real (zoom; smaller = closer) | renders; 689 |
| camera transform: `Pre affine` / `Post affine` fields | real / vec2 | renders; ~3,100 |
| camera transform: variation params in `pre_transforms`, `transforms`, `post_transforms` | real | renders; ~5,400 (the most animated thing in real files) |
| iterator `Pre affine` / `Post affine`: angles, lengths, `offset` | real / vec2 | renders; ~9,100 |
| iterator variation params (weights and parameters), all three lists | real | renders; ~730 |
| iterator shader `palette_index` | real | renders; 1,852 |
| iterator shader `blend_speed` | real | renders; 1,596 |
| iterator shader `opacity` | real (may be negative [D]) | renders, weak effect; 602 |
| weights `base_weight` | real | renders; 116 |
| weights per-iterator weight | real | renders; 4,148 |
| imaging reals (`brightness`, `flam3_gamma`, `flam3_vibrancy`, `flam3_highlight_power`, `flam3_gamma_linear_threshold`, `mitchell_netravali_blur`) | real | **[M] do not key: every frame renders fully transparent** while the status bar shows normal progress. One file in the census has them keyed. Static values per file work. |
| `time_scale` | real | never keyed in any file; static 1 everywhere. Scales an iterator's motion blur [D] |
| `background_colour` (vec4), palette table, `layer_weights`, tone curves, ints, bools, strings, `anim_*` | | never keyed in any file. Treat as not animatable. The palette is one static table per file. |

Parameters of user (custom) transforms animate like any variation parameter [M].

## 4. How a curve is interpolated

[M] (camera angle read back from 4 x 60 rendered frames; rms 0.11 to 0.13 degrees against this law, 1.6 to 2.5 against the alternatives):

- Each segment is a cubic Hermite on the knots' real times.
- With tension 0, the tangent at an interior knot is the **mean of the slopes of its two segments** (not the slope between its two neighbours; the two agree only for evenly spaced knots).
- At the first and the last knot the tangent is **zero** when the curve carries tension tables of 0. Every keyed value therefore eases out of its first knot and into its last one over the whole first and last segment. A value that is flat and then rises dips below the flat value before the rise; two files joined end to start pause at the join.
- Without tension tables, the first and last knot take the slope of their own segment.
- [D] The frames of an animation are at t = n / fps for n = 0 .. length x fps - 1. The time `anim_length` itself is not rendered.

Hermite form, for u in 0..1 on a segment of duration h between values v0, v1 with tangents m0, m1:
`(2u^3-3u^2+1) v0 + (u^3-2u^2+u) h m0 + (-2u^3+3u^2) v1 + (u^3-u^2) h m1`.

Tension:

- [D] 0 = smooth through the knot; 1 = pulled toward the neighbour, a sharp corner. Back and forward tensions are separate per knot.
- [C] Almost unused: of 2.17 million tension entries, 134 are not 0 (52 interior ones are 1, 66 are fractions, 16 end ones are 1).
- [I] Working model: the tangent on one side of a knot = (1 - tension) x smooth tangent + tension x slope of that side's segment. With tension 1 on both ends of a segment this gives a straight line. Consistent with the manual, with tone curves ending in tension 1, and with the measured no-table case if absent tables mean tension 1 at the ends. **Not measured.**

Wrap animation: [D] makes curves repeat for a seamless loop; knots past the wrap period are disabled, not removed. [C] 240 files have it on. [I] The end tangents are presumably periodic then. **Not measured.**

vec2 curves: [I] each component follows the scalar law with shared knots and tensions (the camera `pos` and affine offsets behaved so in every render, not isolated in a test).

## 5. Limits and traps

Each of these cost real renders. A tool that writes `.chaos` files must enforce them.

1. **Curve data cap** [M]. All curves of a file share one array of 65,536 doubles. Above it the file fails to load ("Constant index ... out of bounds"). Cost per curve is about knots x (components + 3). Keep a margin (62,000).
2. **Imaging values cannot be keyed** [M] (section 3). Blank frames, no error.
3. **Whole seconds** [M]. An `anim_length` that is not a whole number of seconds stops about 0.4 s before the end, shows "Paused." and never writes the video. 58.6 s gave 581 of 586 frames.
4. **Short or slow animations stall** [M]. Under about 2 s, or under 1 fps, rendering stops after frame 0. Use at least 3 s and 5 fps.
5. **Chains and sums** [M]. In a `flam3_transform`, `pre_transforms` and `post_transforms` are chains (each variation feeds the next), `transforms` is a sum (each variation is applied to the same point and the results add up). A variation whose weight reaches 0 inside a chain collapses the picture: black frames and 0% efficiency, or a flat dark field reading 99%. Fading a variation in from 0 is only safe in the summed `transforms` list, and even there a transform whose formula divides by its weight can produce NaN at 0: test it at a static 0 first.
6. **Flat ends** [M] (section 4): never judge or join on a curve's first or last segment unless a knot sits one frame from each end.
7. **Overshoot** [M]. The Hermite overshoots around sudden changes. A value that must stay non-negative (a lens amount, a weight) can go below 0 between knots and blank frames; check each curve's true minimum and maximum under the law, not the knot values.
8. **Palette** [M]. The table must have exactly 256 entries (255 makes Chaotica fall back to another palette). It cannot be keyed. Colour change over time is done with `palette_index` (a shift of 0.005 to 0.03 re-lights a world) and `blend_speed`; two palettes can share one table (each in its own half, iterators' `palette_index` remapped into a half); three did not work.
9. **Efficiency** [M]. Chaotica's status bar shows, while rendering, the share of samples that land inside the picture. Deep zooms drop it; below about 5% renders are dim and slow. Panning keeps it, zooming in lowers it. It is not shown during an animation render.
10. **Picture scale** [M]. Chaotica draws `sensor_width` across (image width + 8) pixels (measured at 512 and 1024, AA 2, Mitchell-Netravali width 4). The same file is framed 1.2% differently at 512 and 2048.
11. **Camera mapping** [M]. For a world point (x, y): q = (x - pos.x, y + pos.y); (rx, ry) = R(rotate) q; picture = centre + (rx, ry) / (sensor_width / 2), y down. A positive change of `rotate` turns the picture clockwise.
12. **Transition weights** [M]. The chance of going from iterator i to iterator j is proportional to base_weight(j) x (iterator i's per-iterator weight j). This reading reproduced Chaotica's efficiency figure.
13. **User transforms** [M]. A file that uses a transform Chaotica does not have installed is refused; the transform files must travel with the `.chaos`. Never add a parameter to an installed user transform: Chaotica then refuses every older file that uses it ("No such function argument"); make a new transform under a new name. Transforms load at start (or Tools > Reload transform library, Ctrl+F5 [D]).
14. **Motion blur** [M]. `anim_exposure_time` is in seconds; 0.5 to 0.9 of a frame's duration suits fast moves, 0 suits holds.
15. **Licence tiers** [D, store page, may change]. Free: non-commercial, animations up to 30 s at 480p, stills 1.23 MP. HD: 720p up to 3 minutes. Studio: no limits.
16. **Rendering** [M/D]. Batch mode stays on after Render Animation and renders the next opened file at once into the batch folder. Stopping SL applies per frame. There is no usable command line for animations (`-silent`, `-haltsl`, `-o`, `-batch` exist; users report they are unreliable, and on this machine the CLI hangs with OpenCL).

## 6. Transform library

[M] Chaotica ships every stock transform as readable source: `<install>/data/standard_transforms.xml` (247 `transform_def`s, copyright Glare Technologies) with helpers in `<install>/data/winter_stdlib.txt`. User transforms are XML files of the same shape in the user's Chaotica appdata folder, `user_transforms/` (Windows: `%APPDATA%\Chaotica\user_transforms`). Neither file may be redistributed; a tool reads them from the user's own installation.

```xml
<transform_def name="julian">
  <node name="input_params">
    <real name="julian">1</real>                         <!-- default; the one named like the transform is the weight -->
    <real name="julian_power" demoval="2.0">1</real>     <!-- optional demoval, minval, maxval, tooltip -->
    <real name="julian_dist" demoval="-1.0">1</real>
  </node>
  <node name="internal_params">
    <real name="weight" /> <real name="power" /> <real name="dist_power_2" />
  </node>
  <int name="num_unit_randoms">1</int>                   <!-- optional: unit_rnd_0 .. unit_rnd_(n-1), uniform in 0..1 -->
  <string name="winter_init_function"><![CDATA[
    julian_init_result(julian, julian_power, julian_dist / julian_power * 0.5)
  ]]></string>
  <string name="winter_eval_function"><![CDATA[
    let
      root = truncateToInt(power * unit_rnd_0)
      a = (atan2(p_in.y, p_in.x) + toReal(root) * twopi()) / power
      r = weight * pow(dot(p_in, p_in), dist_power_2)
    in
      vec2(cos(a), sin(a)) * r
  ]]></string>
</transform_def>
```

The init function maps the input parameters to the internal ones, once per frame; the eval function maps a point `p_in` (vec2) and the internal parameters to a vec2. Winter is Glare's pure functional language (MIT, https://github.com/glaretechnologies/winter, reference in `docs/language_reference.md`): `def`, `let ... in`, `if/then/else` and `if(c, a, b)`, structs, vectors, no general loops (`iterate`, `fold`).

## 7. Open questions and how to close them

| Question | Why it matters | Test |
|---|---|---|
| Exact effect of tension between 0 and 1, and at 1 | native linear segments and holds in 2 knots instead of a knot per frame | calibration file A below |
| Curve law with `wrap_anim` true | importing files that use it | calibration file B |
| vec2 components independent | already assumed | file A (pos x and y keyed differently) |
| Does `time_scale` change anything but motion blur | whether to expose it | later |

Calibration files need no image registration: a world of two Gaussian blobs (two iterators, each a single `gaussian_blur`, different post-affine offsets and palette indices) on black. The blobs' centroids give the camera `pos`, their distance gives `sensor_width`, the angle of the line between them gives `rotate`. Key each of the three with a different tension pattern on unevenly spaced knots, render 60 frames at 256 px, read the centroids, compare with each candidate law.

## 8. Public sources

- Manual, Animation Editor: https://chaoticafractals.com/node/254 ; creating an animation: https://chaoticafractals.com/node/244 ; batch rendering: https://www.chaoticafractals.com/manual/rendering/batch_rendering ; settings (video): https://www.chaoticafractals.com/manual/user-interface/settings ; rendering FAQ: https://www.chaoticafractals.com/manual/rendering-faq
- Chaotica 2 release notes: https://www.chaoticafractals.com/chaoticatwo ; download and versions: https://www.chaoticafractals.com/download ; 2.2.3 beta thread: https://www.chaoticafractals.com/forum/viewtopic.php?t=10892
- Command-line flags (developer post) and a user's XML batch script: https://chaoticafractals.com/forum/viewtopic.php?p=8680
- Requests for animation improvements: https://www.chaoticafractals.com/forum/viewtopic.php?p=10406 ; linear/hold workaround and hand-editing advice: https://www.chaoticafractals.com/forum/viewtopic.php?p=913 ; world morphing by hand: https://www.chaoticafractals.com/forum/viewtopic.php?p=174&t=58
- Licence: https://store.glaretechnologies.com/chaotica_licence.html ; tiers: https://store.glaretechnologies.com/chaotica
- Winter: https://github.com/glaretechnologies/winter
- Fractorium's `.chaos` importer (static only), an independent reading of the format: https://git.speice.io/mirror-github-bspeice/fractorium/src/branch/master/Source/Ember/XmlToEmber.cpp
- Animation in comparable tools: flam3 https://github.com/scottdraves/flam3/wiki/Animation and https://github.com/scottdraves/flam3/wiki/Interpolation ; JWildfire (motion curves, audio-driven curves) https://blog.overwhale.com/?p=3830
- Community: official forum https://www.chaoticafractals.com/node/17 ; Fractal Chats Discord (linked from the Chaotica site and readme).
