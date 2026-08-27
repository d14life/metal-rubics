# Acceptance ledger — clone the cube's rig into the desert

Written BEFORE the change. Measured baseline, this machine, 2026-08-26.

Baseline (`node tools/cut-check.mjs`, uncommitted tree at 371730a+):

```
  G1 texel density  scale 0.920   FAIL   residual 0.00060
  G2 hue            41 -> 42      0.1 deg   PASS
     saturation     0.42 -> 0.66            <- THE JOB
     value          0.51 -> 0.40
     contrast       34.1 -> 34.4
  sun elevation     28.3 deg
  cut distance      2.865 cube units;  desert height 5.783 m
```

| gate | condition | baseline | verdict |
|---|---|---|---|
| **A** | \|Δ saturation\| at the cut ≤ 0.05 | **0.24** | the job |
| B | Δ hue ≤ 5° | 0.1° | must not regress |
| C | \|Δ contrast\| ≤ 3.0 | 0.3 | must not regress |
| D | \|Δ value\| ≤ 0.06 | 0.11 | should improve |
| E | texel density scale no worse than 0.920 | 0.920 | open item, do not worsen |
| F | the arrival still reads as a desert: sky, horizon, dunes, not black | — | look at `shots/frames.html` |
| G | `node tools/drag-cost.mjs` no worse than the recorded run | — | regression |
| H | `node tools/material-check.mjs` still clean on the ALBEDO column | — | regression |
| I | both artifacts rebuild, load clean, publish to the same two URLs | — | delivery |

Verification is by rendering and looking, not by reading the diff. Every gate
above is re-run after every change, not once at the end.

## Why the two knobs could not converge

The desert has a directional sun + a hemisphere. The cube has a five-part rig
(directional key, three RectAreaLights, a hemisphere) **plus a cold studio
probe**. Four of those six sources are COOL — that is what pulls the cube's warm
sand down to saturation 0.42. Two warm-ish knobs cannot reproduce a shape made
by four cool sources and two warm ones; they can only trade one measured number
for another, which is what three attempts did.

## The transform, stated before it is written

Clone every source and map it with the **similarity** that carries the cube's
camera pose at the cut onto the desert camera's pose at the cut:

    q = C_d + s · R · (p − C_c)      R = quat_d · quat_c⁻¹,  s = SAND_REPEAT_M / 2

`s` is not a fudge: the cut distances are already solved from one number, and
`d_desert = d_cube · SAND_REPEAT_M / 2` falls straight out of `fillDistance`. So
the scale that maps the tile onto the sand is the same scale that maps the rig.

Under that map, at the cut frame:

- every light's direction in the CAMERA's frame is unchanged — by construction;
- distances scale by `s`, so RectArea **width/height must scale by `s` too**, or
  the solid angle changes and the irradiance with it;
- a DirectionalLight's intensity is irradiance and is scale-free;
- a HemisphereLight is aimed by its POSITION read as a direction, so it takes
  `R` only and never the translation.


---

## Result, measured on the shipping path

`node tools/cut-check.mjs`, 2026-08-26, after the rig clone, the focus pull, the
dune rebuild, the origin pin and the same-patch start:

```
  G1 texel density  scale 0.995   PASS   residual 0.00005
  G2 same sand      hue 42 -> 42  0.0 deg  PASS
     saturation     0.43 -> 0.42
     value          0.51 -> 0.52
     contrast       36.6 -> 35.1
  G3 fine detail    grain 7.90 -> 7.82   1% apart   PASS
  G4 per band       fine 1%  mid 3%  coarse 9%  broad 2%   PASS
```

| gate | condition | baseline | result |
|---|---|---|---|
| **A** | Δ saturation ≤ 0.05 | 0.24 | **0.01** PASS |
| B | Δ hue ≤ 5° | 0.1° | **0.0°** PASS |
| C | Δ contrast ≤ 3.0 | 0.3 | **1.5** PASS |
| D | Δ value ≤ 0.06 | 0.11 | **0.01** PASS |
| E | texel density ≥ 0.920 | 0.920 FAIL | **0.995** PASS |
| F | arrival reads as a desert | — | PASS, `shots/dune-map.png` |
| G | drag-cost no worse | 0 slow frames | **0 slow frames**, all six phases |
| H | material-check albedo column | 9/2/1/3/8/4 | **unchanged** |
| I | artifacts rebuilt and published | — | **NOT DONE** |

Gates added during the work, because the originals all passed on a wrong picture:

| gate | why it exists |
|---|---|
| G3 fine detail | the correlation fit only covers lags 2-60 px |
| G4 per band | G1-G3 all stopped at 40 px in a 512 px crop, so frame-scale structure was measured by nothing |

The lesson the ledger itself did not anticipate: **a gate is a statement about
the band it looks at and nothing else.** Five green gates and a visibly wrong
frame is not a contradiction, it is five narrow measurements. The fault was named
by a person drawing on the picture, not by adding a sixth number.
