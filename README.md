# Same Sphere, Different Smooth

**Live:** https://swapnilakale.github.io/4D-sphere/

A small interactive explainer (about 3 minutes) of what an *exotic sphere* is, written for builders and tech people rather than mathematicians. It was prompted by OpenAI's December 2026 claim that exotic 4-spheres exist, which would make the smooth 4D Poincaré conjecture false.

> **Intuition, not proof.** Nobody can draw an exotic 4-sphere. The 3D toys illustrate the two definitions it depends on (homeomorphic and diffeomorphic), not the object itself.

> **Status (Dec 6, 2026):** OpenAI's result is a claim, **not yet independently verified**. According to OpenAI's own notes, the Lean formalization covers only the existence statement, uses a different argument from the papers, and wasn't run before it was merged.

![Preview card](og.png)

## What's on the page

1. **Stretch it.** Drag a sphere into a cube and then a potato. A kink detector shows the creases a continuous (but not smooth) stretch passes through.
2. **Smooth only.** The same trip with only smooth stretches allowed: a rounded cube, with no kinks.
3. **Exotic spheres by dimension.** None possible in dimensions 1–3, 5 and 6. Known in dimension 7 (28 oriented versions) and most dimensions above. Claimed in dimension 4.
4. **Why 4D is weird.** Exotic R⁴, and the Whitney trick.
5. **What OpenAI claimed, and what's been checked.**

## Tech

- One self-contained `index.html` with plain JS. Three.js 0.187 is loaded from cdnjs with SRI, only when a toy comes near the screen.
- No build step. Rendering pauses when a toy is offscreen, and the page respects `prefers-reduced-motion` and `prefers-color-scheme`.
- `tools/check.cjs` runs the headless Playwright checks at 390px and 1440px: layout, overflow, keyboard use, the drag gesture, console errors and the kink numbers. With `--og` it also regenerates `og.png` from `tools/og.html`.

```sh
npm i playwright && npx playwright install chromium
node tools/check.cjs --og
```

(If Playwright is installed somewhere else, point `NODE_PATH` at that `node_modules` folder.)

## Sources

- OpenAI, [openai/math](https://github.com/openai/math): [PR #7](https://github.com/openai/math/pull/7), [history.md](https://github.com/openai/math/blob/main/history.md), [Lean scope note](https://github.com/openai/math/blob/main/lean/docs/381.md)
- D. Castelvecchi, [news article](https://www.nature.com/articles/d41586-026-03994-0), *Nature*, Dec 5, 2026
- History, checked against Wikipedia and the papers it cites: [Exotic sphere](https://en.wikipedia.org/wiki/Exotic_sphere) (Milnor 1956; Kervaire–Milnor 1963), [Generalized Poincaré conjecture](https://en.wikipedia.org/wiki/Generalized_Poincar%C3%A9_conjecture) (Freedman 1982; Perelman 2003), [Moise's theorem](https://en.wikipedia.org/wiki/Moise%27s_theorem) (1952), [Exotic R⁴](https://en.wikipedia.org/wiki/Exotic_R4), [h-cobordism](https://en.wikipedia.org/wiki/H-cobordism)

## Corrections

Spot an error? [Open an issue](https://github.com/SwapnilAKale/4D-sphere/issues).

Built by [@SKaleworks](https://x.com/SKaleworks) in an afternoon with AI.
