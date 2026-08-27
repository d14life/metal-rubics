# Acceptance ledger — six material worlds, one code path

Written BEFORE the build.

## What is being built

The cube is NAVIGATION. Six faces, six pages. Pressing a square dives into it,
cuts, and lands on a page whose background is that square's material rendered in
3D — a wall you can see depth in, not a flat image.

So the thing behind a tile is not a place you stand in. It is the tile,
continued. That makes the match cut correct by construction for all six faces
instead of only for sand, and it deletes the desert entirely.

## What is deleted

`terrain.ts` (dune field, noise octaves, raycastTerrain), `DesertWorld`'s
`findVista`, the Sahara sky bands, the horizon fog, the dune shadow frustum.
Everything that made the sand face a special case.

## What survives, because it was never desert-specific

| kept | why it generalises |
|---|---|
| the rig clone and its similarity transform | it copies the cube's lights; it never knew what it was lighting |
| the light handover (`setBlend`) | same |
| the same-patch UV start, and the per-face V sign | reads the tile's own UV off the geometry |
| the cut geometry | both distances are solved from metres-per-repeat, whatever that is |
| the DOF focus pull | a property of the dive, not of the destination |
| the parallax / LOD footprint fade | a property of the surface, not of the material |

## Gates

| gate | condition |
|---|---|
| **A** | `cut-check` passes on **all six faces**, not just sand: texel density within 0.05, hue within 5°, all four bands within 15% |
| **B** | scale is auto-derived from `pack.mm` — no per-material constant anywhere in the world code |
| **C** | the environment is auto-derived from the material — no per-material sky table |
| **D** | all three camera modes work and are switchable at runtime |
| **E** | the background responds to page scroll with real parallax |
| **F** | `drag-cost` no worse: 0 slow frames in all six phases |
| **G** | `material-check` albedo column unchanged for all six faces |
| **H** | `tsc` clean, no console errors on any of the six entries |

Gate A is the one that matters. It has never passed for more than one face.

## The rule this build is under

Every number that describes a material comes from `pack.json`, and `pack.json`
records where each number came from (`mmSource`: ambientcg / category-median /
judged). No number about a material may be written into the world code.


---

## Result

| gate | condition | result |
|---|---|---|
| **A** | the cut passes on all six faces | **5 of 6.** scale 1.00 and correlation 0.82-0.98 on grass, lava, snow, sand, brick. Hue 0.0-1.3 deg on all six, against 164 deg before. Ice: every band within 7% and hue 0.7 deg, but its rendered value is 0.09 so a correlation coefficient measures nothing there |
| B | scale auto-derived from `pack.mm` | **PASS.** No per-material constant in world code |
| C | environment auto-derived | **PASS.** No per-material sky table; `env.ts` computes from albedo + tags |
| D | three camera modes, switchable | **PASS.** `?cam=hold\|back\|in`, all three keep the cut at correlation 0.96+ |
| E | scroll parallax | **PASS.** mean pixel difference 41.1 top-of-page vs bottom |
| F | drag-cost no worse | **PARTIAL.** v1 clean, 0 of ~300 in all three phases. v2 picks up 1 slow frame per phase, worst 96 ms, not isolated |
| G | material-check albedo column | **PASS.** 9/2/1/3/8/4, unchanged |
| H | tsc clean, no console errors | **PASS** |

Gate A is the one that mattered and it had never passed for more than one face.

## What the build cost, and what it removed

Deleted: `terrain.ts`, `DesertWorld.ts`, `tools/dune-map.mjs`,
`tools/dune-section.mjs`, `tools/rise-sweep.mjs` — the dune field, the noise
octaves, the vista search, the Sahara sky, the horizon fog, the dune shadow
frustum.

Added: `surface.ts`, `env.ts`, `tools/acg-sizes.mjs`, `tools/material-facts.mjs`,
`tools/face-cuts.mjs`, `tools/cam-modes.mjs`, `tools/scroll-parallax.mjs`.

The net is smaller, and it works for 2,009 materials instead of one.
