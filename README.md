# Same Sphere, Different Smooth

**Live:** https://swapnilakale.github.io/4D-sphere/

An interactive 4D toy: the page opens on a glowing 3-sphere (a sphere one dimension up) that you can drag through the fourth dimension straight away. It was prompted by OpenAI's December 2026 claim that exotic 4-spheres exist, which would make the smooth 4D Poincaré conjecture false.

> **Intuition, not proof.** Nobody can draw an exotic 4-sphere. Every picture here is an ordinary 3-sphere or a tesseract; none of them is "the exotic sphere".

> **Status (Dec 6, 2026):** OpenAI's result is a claim, **not yet independently verified**. According to OpenAI's own notes, the Lean formalization covers only the existence statement, uses a different argument from the papers, and wasn't run before it was merged.

![Preview card](og.png)

## Four modes

1. **Hypersphere.** A latitude/longitude wireframe of the 3-sphere, stereographically projected. Drag to turn it in 3D. Two fingers (touch) or Shift/right-drag (mouse) turn it through the XW, YW and ZW planes.
2. **Slice.** A 3D "window" moves along w. The 2-sphere you see appears as a point, grows, shrinks and vanishes. An inset shows where the slice is.
3. **Hopf.** The 3-sphere drawn as the circles (fibers) of the Hopf map, on nested tori, coloured by base point. Tap or drag the small sphere in the corner to add circles. Any two of them link.
4. **Smooth vs kinked.** A tesseract surface morphing into a round 3-sphere in 4D, with creases glowing orange. The "Smooth route" goes through a rounded tesseract instead and has no creases.

The **i** button opens the notes: definitions, which dimensions have exotic spheres, why 4D is odd, what OpenAI claimed and what's been checked (with dates), how each picture is computed, and the sources.

**Share:** the camera button saves a 1200×675 PNG. The record button saves an 8-second 1280×720 clip of the current mode's preset (MP4 where the browser can encode it, otherwise WebM), watermarked "@SKaleworks · 4D-sphere". The URL hash keeps the mode, rotation and settings, so a copied link opens the same view.

**Keys:** 1–4 change mode; arrows turn in 3D (Shift+arrows through w); Q/E twist in ZW; +/− zoom; Space pauses auto-rotation; R resets; I opens the notes.

## Tech

- `index.html` (layout, notes, styles) and `app.js` (the engine). No build step.
- Three.js 0.187 core from cdnjs. The bloom post-processing add-ons come from jsDelivr, because cdnjs only ships Three's core builds. Every file is pinned with SRI hashes in the import map.
- The 4D maths runs on the GPU. Each line is an instanced screen-space ribbon whose endpoints are 4D points; the vertex shader rotates them by an SO(4) matrix and projects them (stereographic for the 3-sphere and Hopf modes, 4D perspective for the tesseract). Each formula is commented in `app.js` with its source.
- Desktop gets UnrealBloom with neutral tone mapping. Phones get a cheaper additive glow. If the frame rate stays under 50 fps, quality steps down: bloom first, then resolution, then Hopf density. Rendering pauses while the tab is hidden. With `prefers-reduced-motion`, nothing auto-rotates but dragging still works. Without WebGL, the page shows a looping recording (`media/hopf-fallback.mp4`).

### Checks

`tools/check.cjs` drives headless Chromium through Playwright.

- **Default:** every mode at 390 px and 1440 px. It checks:
  - screenshots, no horizontal scroll and the 16 px gutter;
  - overlapping UI and tap-target size;
  - mouse drag, Shift-drag, one-finger and two-finger touch drags;
  - keyboard, the Hopf picker, the slice slider, the route toggle and the notes drawer (focus in and out);
  - the URL-hash round trip, pausing when hidden, the snapshot size and reduced motion;
  - the no-WebGL fallback and console errors.
- `--fps` measures frames per second per mode at 390 px with 4× CPU throttling.
- `--clips` presses Record in each mode and saves the clips to `media/`.
- `--og` renders the Hopf mode and composes `og.png` from `tools/og.html`.

```sh
npm i playwright && npx playwright install chromium
node tools/check.cjs            # add --fps, --clips or --og
```

By default it uses the real GPU (`--use-angle=d3d11`, Windows). Pass `--swiftshader` for software GL. If Playwright is installed somewhere else, point `NODE_PATH` at that `node_modules` folder.

## Sources

- OpenAI, [openai/math](https://github.com/openai/math): [PR #7](https://github.com/openai/math/pull/7), [history.md](https://github.com/openai/math/blob/main/history.md), [Lean scope note](https://github.com/openai/math/blob/main/lean/docs/381.md)
- D. Castelvecchi, [news article](https://www.nature.com/articles/d41586-026-03994-0), *Nature*, Dec 5, 2026
- D. W. Lyons, "An elementary introduction to the Hopf fibration", *Mathematics Magazine* 76(2), 2003 (the fiber formula)
- History, checked against Wikipedia and the papers it cites: [Exotic sphere](https://en.wikipedia.org/wiki/Exotic_sphere) (Milnor 1956; Kervaire–Milnor 1963), [Generalized Poincaré conjecture](https://en.wikipedia.org/wiki/Generalized_Poincar%C3%A9_conjecture) (Freedman 1982; Perelman 2003), [Moise's theorem](https://en.wikipedia.org/wiki/Moise%27s_theorem) (1952), [Exotic R⁴](https://en.wikipedia.org/wiki/Exotic_R4), [h-cobordism](https://en.wikipedia.org/wiki/H-cobordism), [Hopf fibration](https://en.wikipedia.org/wiki/Hopf_fibration)

## Corrections

Spot an error? [Open an issue](https://github.com/SwapnilAKale/4D-sphere/issues).

Built by [@SKaleworks](https://x.com/SKaleworks) with AI.
