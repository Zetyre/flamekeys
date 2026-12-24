# Flamekeys: a short guide

Flamekeys animates a Chaotica flame. You work on a timeline with a live preview; Chaotica renders the result. This guide walks through one animation from start to finish. Press `?` in the app for every shortcut.

The first time you open Flamekeys a welcome screen offers three ways in: open a `.chaos` file, explore the example that is playing behind it, or take the tour. The tour is eight short chapters of tips, each pointing at the control it is about; do what a tip says or press **Next**, and **Stop** ends it. Later, the first time you open a part of the editor (the curve editor, the Music panel, Morph…), its chapter is shown once. More › **Tips…** brings the welcome screen back, starts any chapter, and switches the tips off.

Flamekeys is unofficial and not affiliated with Glare Technologies. Chaotica is Glare's product.

## The window

![The editor](img/editor.jpg)

- **Left: the parameters** of the flame, grouped as Chaotica groups them: camera, then each iterator with its affines, transforms, colour and weights. The diamond beside a number is filled when the parameter has a key at the playhead.
- **Middle: the preview.** The triangles are the iterators' affines; drag a corner or the inside to move them. Under it are the transport, the overlays, and **Exported**, which previews the curves Chaotica will compute in place of your tracks.
- **Right: the inspector** for whatever is selected (a key, a track, several of either), and the **Problems** tab.
- **Bottom: the timeline.** One row per animated parameter. **Keys** shows a dope sheet, **Curves** the same keys as curves.
- **Top bar:** open, save, export; length and frame rate; music; morph; the fill of Chaotica's curve table; the state of the checks.

## 1. Open a flame

**Open** (Ctrl+O), or drop a `.chaos` file on the window. A file with several flames asks which one to animate; the others stay in the file as they are. A file that is already animated comes in with its curves on the timeline, and they are written back unchanged until you edit them.

**Save** (Ctrl+S) writes a `.flamekeys` project: your flame, your keys, your settings. The session is also kept in the browser, so a reload brings you back where you were.

To see your own transforms in the preview, connect your Chaotica once: More › Connect Chaotica (the README has the steps).

## 2. Set the length

The button with the sliders in the top bar holds the length (whole seconds, as Chaotica requires), the frame rate, and motion blur. Set them first: key times are in seconds, so changing the length later does not move your keys.

## 3. Make something move

Move the playhead by dragging in the ruler. Then **drag any number** in the parameter list. With **Auto-key** on (under the preview, on by default) a key appears at the playhead. Move the playhead, drag the number again: a second key, and the parameter now travels between them.

- Drag is relative to the size of the value; Shift is fine, Ctrl is coarse, a click lets you type.
- `K` keys the selected parameters at the playhead without changing them.
- Dragging a triangle in the preview keys the affine it belongs to.
- With Auto-key off, a change moves the whole curve up or down.

Press Space to play.

## 4. Edit keys

In **Keys**:

- Drag a key to move it in time. It snaps to frames, and to beats, markers or other keys when those are switched on at the right of the timeline header; Alt turns snapping off.
- Drag on empty space to select with a box. The bar above the rows spans the selection: drag its ends to stretch or squeeze the keys in time.
- Ctrl+C, then Ctrl+V pastes at the playhead. Ctrl+D duplicates there. Del deletes.
- A group row (Camera, Iterator 1…) moves every key below it.

Select keys and the inspector shows their time, value and **To next key**: smooth, linear, hold, Bezier, or an ease (sine, cubic, expo, back and others, each in, out or both).

## 5. Shape curves

![The curve editor](img/graph.jpg)

**Curves** (or `G`) draws the selected rows as curves. Drag a key to move it in time and value. Select a key to see its two handles and drag one to shape the curve; Alt breaks the pair so each side moves alone. With several curves on screen each is scaled to fill the height (**Normalise**); one curve alone shows its real values.

**Exported** in the header draws, over your curve, what Chaotica will compute from the exported knots, with a tick at every knot. The two should be indistinguishable. Where they are not, the report at export says by how much.

## 6. Motions and modifiers

A **modifier** sits on top of a track's keys: an oscillator, noise, a follower of the music, a link to another parameter, a clamp. Select a parameter and add one in the inspector. Modifiers stay live; you can change a rate or an amount at any time.

A **motion** is a ready-made move for the thing you selected: spin, orbit, breathe and drift for an affine; push, spin, spiral zoom and shake for the camera; colour cycle for an iterator. Choose it, set amount and period, apply.

**Make it loop** (inspector, with nothing selected) ends every track on its first value with the same slope and rounds oscillator periods so that they fit the length. The **dice** rerolls every noise seed and remembers the rolls you liked.

## 7. Music

The note button in the top bar opens the music panel.

- **Load music…** (WAV, MP3, OGG, FLAC), or drop the file on the window. The waveform appears as a lane in the timeline, and playback is locked to the sound. **Length from music** sets the animation length to the track.
- **Tempo:** type the BPM, tap it, or ask for an estimate. Switch **Beats** on in the timeline header and keys snap to beats.
- **Markers:** `M` places one at the playhead. The panel can place them on every onset of the music, or from the notes of a MIDI file.
- **Audio follower** (a modifier) drives a parameter from the loudness of the low, mid or high band.
- Drop a MIDI file to turn its notes into markers, or into keys on the selected parameters.

## 8. Morph between flames

![Morph: states, the report and the state lane](img/morph.jpg)

**Morph** in the top bar turns a second flame into a **state**. Between two state keys every parameter travels from one flame to the other: angles the short way, lengths and zoom in equal ratios, the rest in a straight line. Your ordinary keys ride on top.

The two flames need the same structure. When you add a state, Flamekeys repairs what is safe and lists it: a missing iterator is added with base weight 0, a variation missing from a summed transform list is added at weight 0. It refuses, with the reason, when a pre or post chain differs, because a variation cannot be faded into a chain. The first flame's palette is used throughout.

State keys sit on their own lane above the rows. Drag one to retime it; **Key here** in the panel adds one at the playhead.

## 9. Problems

The dot at the right of the top bar is green when nothing is wrong. The **Problems** tab lists what Flamekeys found, each with a fix where there is one:

- **Blocking** (red): Chaotica would refuse the file or render it blank. Too much curve data, a value that crosses zero where it must not, a weight that reaches 0 inside a chain, a transform that is not installed. The export is blocked until it is fixed, or you choose to export anyway where that is offered.
- **Warnings** (amber): the render would be dim, slow or different from the preview. Low efficiency (the green lane under the ruler turns amber, then red), tolerances that were loosened to fit the budget.
- **Notices** (blue): things to know. Parts of the file passed through unchanged, curves that follow an unconfirmed model.

## 10. Export and render

![The export report](img/export.jpg)

**Export** (Ctrl+E) writes the `.chaos` file and shows the report. Open the file in Chaotica, then choose **Render › Render Animation**.

Everything Flamekeys did not animate is in the exported file exactly as it was in yours.

## Calibrate

![The calibration page](img/calibrate.jpg)

Optional. More › **Calibrate…** checks two details of Chaotica's curve law that were never measured (knot tension other than 0, and "Wrap animation"), on your version:

1. Type your Chaotica version. It is kept with the result.
2. **Save flamekeys_calibration_A.chaos** and **…_B.chaos**. Each is two blurred dots on black, 6 s at 10 fps, 256 × 256.
3. Open A in Chaotica and choose Render › Render Animation. Do not change the size. Chaotica names the frames `frame000000.png`, `frame000001.png` and so on for every file, so when the 60 frames of A are done, move them into a folder of their own. Only then open B and render it the same way, and move its frames into a second folder.
4. Back in Flamekeys, drop each folder on its row, or use **Choose the frames…** and select all 60 pictures.

For each file the page shows the error of every candidate law against the frames, beside the noise of the measurement itself, and a verdict:

- **Confirmed.** Chaotica does what Flamekeys assumes. After file A, linear moves and holds are written as straight segments with far fewer knots, and imported curves with tension lose their notice. After file B, files with "Wrap animation" lose theirs.
- **Different.** Chaotica follows another candidate. Nothing is switched on; the notices stay. Please share the result.
- **Not clear.** The frames do not decide it. Usually they are not the unmodified render: a different size, a missing frame, another file's frames.

**Save the result** writes a small JSON file that someone with the same Chaotica version can load in place of rendering.
