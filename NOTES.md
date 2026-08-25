# Metal Rubics hero — what was tried and what it cost

Per the quality brief: *record the dead ends, because half the numbers in a brief
are dead ends someone else would otherwise repeat.* Everything below was found by
rendering a screenshot and looking at it, not by reasoning about the code.

## Measured, shipping numbers

| what | value |
|---|---|
| scale | cube spans 2 scene units, real 3×3 is 57 mm → **1 unit = 28.5 mm** |
| camera | **741 mm at 127 mm equivalent**, vfov 10.81°, elevation 11° |
| near/far face ratio | **1.080** (was 1.353) |
| view transform | AgX, applied once, **EV −0.72** |
| lights | env probe (PMREM, envMapIntensity 0.52) + 1 directional key @5.4 w/ shadow + rim 3×3 @11 + **grazing** kicker 1.2×0.8 @84 |
| shadow | 4096 map, bias −0.0004, normalBias 0.02, radius 9, frustum from sun elevation |
| texture payload | **1.4 MB shipped** (512 WebP, 5 maps each) from **26 MB** of source |
| relief | real `displacementMap` at 0.018 units ≈ **0.5 mm**, 6 box segments |
| greyscale check | mean 50.1, stdev 39.4, range 1–246 — subject separates by value |

## The six materials, and why these six

Chosen to separate on both axes the eye actually uses — hue *and* value. Mean
luma of the raw packs was 201 / 140 / 110 / 89 / 86 / 83: three of them bunched,
which is why an earlier set read as "two green ones" and failed a greyscale
check. The `lift` multiplier spreads them to roughly 165 / 140 / 118 / 100 / 85 / 70.

| face | pack | reads as | luma after lift |
|---|---|---|---|
| +y | Snow006 | white | ~165 |
| +z | Ground054 | tan sand | ~140 |
| +x | Grass001 | green | ~118 |
| -x | Lava004 | red lava crust | ~100 |
| -z | Bricks097 | brown brick | ~85 |
| -y | Ice003 | teal, wet | ~70 |

## Picking materials

Nothing goes on the cube that has not been looked at first. `node tools/catalog.mjs`
builds a browsable index of **2,854 CC0 materials — 846 from Poly Haven, 2,008
from ambientCG** — carrying each library's own rendered preview. Press **M** on
the page (or `?pick=1`) to open the picker: search, filter by source or
category, click a material, and the dev server bakes it on demand and applies
it to the selected face live. **save six** writes the choice to
`src/faceSets.json`, which is what the renderer reads at startup.

2,820 of the 2,854 are offered. The other 34 ship no roughness or no
displacement map, which makes a broken material rather than a stylistic choice.

## Lighting: the gap against the libraries' own previews

Poly Haven and ambientCG both path-trace their preview spheres in Cycles under a
32-bit float HDRI. This scene was lit by a gradient painted onto a 2D canvas —
8-bit sRGB, where the brightest possible pixel is 1.0. **A specular highlight is
the reflection of something brighter than the surface**, so with nothing above
white in the environment it cannot exist, and no roughness, clearcoat or
envMapIntensity value invents one.

Measured, environment only, every analytic light off:

| environment | mean luma | stdev |
|---|---|---|
| painted 8-bit gradient | 16.9 | 30.4 |
| `photo_studio_01` HDRI | **46.1** | **50.9** |

2.7x the light and far more modelling, from the same geometry. The gradient was
contributing almost nothing and the analytic lights had been tuned to
compensate, so they came down with it: sun 5.4 -> 2.1, rim 11 -> 5, kicker
84 -> 46, and every material's `envInt` 0.52 -> 1.0. The scene is now
environment-led with lights as accents, which is the arrangement every offline
renderer uses.

`node tools/hdri.mjs` fetches the curated eight (~1.6 MB each at 1k); the page
loads only the one selected. The picker's **light** tab switches them live and
keeps the painted gradient as an option, purely so the A/B stays visible.

## Draw calls

| | before | after |
|---|---|---|
| draw calls / frame | 1104 | **492** |
| triangles | 825,570 | 825,570 |

`groupGeometryByFace` was calling `addGroup` for all seven buckets on every
cubelet. An empty group is still a draw call, and most cubelets have several: a
corner shows 3 of the 6 worlds, an edge 2, a face-centre 1. 182 groups existed
where 80 do. Skipping empties is free and changes nothing on screen.

## The studio rig

| role | light | why it exists |
|---|---|---|
| key | directional 2.1, warm | the only light that can cast a shadow — area lights cannot |
| fill | RectArea 3.2, 7x7, cool | opens the shadow side; a bounce card, not a second lamp |
| rim | RectArea 5, 3x3 | separates the silhouette from the backdrop |
| kicker | RectArea 46, 1.2x0.8, grazing | a hard line along the chamfers; rakes across relief |
| bounce | Hemisphere 0.9, ground = FLOOR_COLOR | indirect: the floor throwing light back up |

**The rig had no FILL for most of this project.** Key, rim and kicker all shape;
none of them opens the shadow side, so every surface facing away from the key
fell to whatever the probe alone gave it and simply read dark.

Exposure went **EV -0.72 -> +0.5**. The -0.72 was set when a painted gradient was
the light source and the analytic lights did all the work; against a real HDRI
it reads as underexposed. Swept: mean luma 51 -> 80 with snow still holding
detail at the top end.

**On global illumination:** for a CONVEX object, face-to-face bounce is
essentially zero — the faces cannot see each other. The only GI worth having
here is cube<->floor, which is what the hemisphere bounce approximates. A
screen-space or ray-traced GI pass would buy almost nothing on this shape.

## Ambient occlusion for 4 draw calls instead of 166

`GTAOPass` builds its own G-buffer by setting `scene.overrideMaterial` and
**re-rendering the entire scene** (`GTAOPass.js:502-505`) — one extra draw call
per mesh. That was the whole reason AO looked unaffordable here.

`setGBuffer(depthTexture)` sets `_renderGBuffer = false` (line 310) and skips
that pass. Passing **no** normal texture then compiles the AO shader to
reconstruct normals from depth — the same trick a deferred renderer uses to
avoid storing a normal buffer at all.

| | draw calls with AO | without | AO costs |
|---|---|---|---|
| own G-buffer prepass | 492 | 326 | **166** |
| depth texture, normals from depth | 330 | 326 | **4** |

AO contribution measured 0.977 mean pixel difference. It is on by default again;
`?ao=0` kills it, `?ao=view` shows the raw buffer.

## Cost

| | before | after |
|---|---|---|
| triangles / frame | 825,570 | **101,098** |
| draw calls / frame | 492 | **326** |
| parallax steps / pixel | 32 | 16 |
| shadow map | 4096² | 2048² |
| MSAA samples | 8 | 4 |
| pixel ratio cap | 2.0 | 1.75 |

Tessellation went 10 -> 4 segments: displacement is off, so segments only smooth
the chamfer, and 10 vs 4 measured a **0.022 mean pixel difference** — invisible,
for 674,000 fewer triangles. GTAO is now off by default; it contributed a real
but slight **0.53 mean difference** against a third of all draw calls plus two
extra scene renders. `?ao=1` brings it back.

**Performance is NOT measured.** `tools/perf.mjs` exists and does not work: under
SwiftShader every configuration reports ~5.5 ms/frame whether GTAO, parallax,
depth of field and 88% of the triangles are on or off, so the loop is not
GPU-bound and the harness cannot see rendering cost at all. The cuts above were
made by construction and on a user report of lag, not from a number.

## Anti-aliasing

Measured as RMSE against a 4x render downsampled to the target size, with the
resolution-dependent passes removed:

| | RMSE vs 4x reference |
|---|---|
| MSAA 4 | 3.746 |
| MSAA 4 + SMAA | 4.364 |
| **MSAA 8, no SMAA** | **3.640** |

**SMAA made it 16.5% WORSE** and was removed.

### The aliasing here is specular, not geometric

That is why an edge detector made it worse. A normal map and a parallax march
swing the normal wildly inside a single pixel, so a tight highlight lands on
some pixels and misses their neighbours — the surface sparkles in motion, and
no amount of edge filtering touches it.

**Geometric specular anti-aliasing** fixes it at the source: treat the variance
of the normal across a pixel as extra roughness, widening the highlight until it
covers the footprint. Tokuyoshi/Kaplanyan filtering, injected after
`normal_fragment_maps` and before the lighting reads `roughnessFactor`.

Swept against a 4x supersampled reference:

| `specAA` | RMSE |
|---|---|
| 0 (off) | 2.741 |
| 0.25 | 2.490 |
| **0.5** | **2.469** |
| 1 | 2.484 |
| 2 | 2.515 |
| 4 | 2.543 |

A clean minimum at 0.5 — **9.9% closer to supersampled truth than off**.

Progressive accumulation (`SSAARenderPass`/`TAARenderPass`) would converge to
better AA still, but **it needs a static image and this cube never stops
moving**. It only applies under `?freeze=1`. It smears the brick and sand
detail — most of what these faces are — without recovering enough edge to pay
for it. MSAA works on coverage rather than on the finished image, so it cannot
smear. (MSAA is back at 4 for cost; 8 is a 2.8% gain not worth the bandwidth.)

## Texture scale, and where physical correctness stops

These packs are shot for roughly a square metre; a cube face is **57 mm**. At
repeat 1 that magnifies everything, which is a large part of why a texture reads
as a photograph OF a material rather than as the material.

| face | shot at | true repeat on 57 mm | shipped | why |
|---|---|---|---|---|
| grass | 140 mm | 2.5 | **2.5** | true scale, and it helps |
| sand | 350 mm | 6.1 | **3.2** | true scale turns to noise |
| lava | ? | — | 1.8 | judged |
| snow | ? | — | 2.0 | judged |
| ice | ? | — | 1.6 | judged |
| brick | ~2 m | ~35 | **1.0** | true scale makes each brick 2 mm |

**Physical correctness has a limit here and it is worth naming.** A brick wall at
true scale on a 57 mm cube gives 2 mm bricks — unreadable, and it destroys the
one face that always read best. The object is 57 mm *depicting* six worlds, not
built from them. What makes it look real is internal consistency, not absolute
scale, so scale is pushed toward physical exactly as far as it improves the
read and no further.

## Edge wear

A real tile is not uniform right up to its border. The rim is what fingers,
pockets and neighbouring tiles touch, so it abrades: paler because the surface
is scuffed open, rougher because the polish is gone. Material that is perfectly
even to the last pixel of a machined edge is a reliable sign nobody ever handled
the object.

Whole-face UVs make this cheap: a cubelet is one third of the face, so
`fract(uv * 3)` gives coordinates inside the tile and the distance to the
nearest border falls from 0.5 at the centre to 0 at the rim. Albedo +22% and
roughness +0.30 at full wear, swept to **0.55**. The two halves cannot share an
injection site — `roughnessFactor` does not exist until its own chunk has run.

## The body was 29% of the frame and had no material at all

Measured on a hero crop: the cube's own plastic — the chamfer around all 54
tiles, plus every gap — is **29.3% of the pixels**. It was a flat `color` with
one roughness number and no maps, sitting beside six richly mapped PBR
surfaces. A perfectly smooth mathematical plastic next to that much detail
reads as a grey tube, and that contrast is most of why the object looked
rendered rather than photographed.

It now carries a real pack (Rubber004, measured rgb(42,44,49), roughness
spanning 0.40-0.83 — dark and unevenly matte), pulled down to 0.26 albedo with
`envMapIntensity` 0.18. Tiling turned out not to matter: swept 9 / 24 / 48 and
the chamfer is only ~1.4 mm wide, so no repeat puts visible grain across it.

**The structural fix mattered more than the material one.** A real cube has
tiles set into a frame, so there is a hard step where the tile stops and a thin
dark line of self-shadow along it. This object is one continuous rounded box
painted in bands — no step, so material just flows over the chamfer. Adding a
narrow, hard-edged darkening at the rim (`smoothstep(0, 0.030, toEdge)`, far
tighter than the wear band) is what turns painted bands into inset tiles.

## "The colours look dull" was the tone mapper, not the textures

Same frame, same materials, only the view transform changed:

| transform | mean | stdev |
|---|---|---|
| AgX | 89.8 | 66.4 |
| **Khronos PBR Neutral** | 69.6 | **77.7** |
| ACES Filmic | 83.3 | 78.5 |
| Cineon | 82.5 | 74.3 |

AgX desaturates highlights hard — that filmic restraint IS the look — and on a
scene whose entire subject is material colour it reads as washed out. The lava
face goes from salmon under AgX to genuinely red under any of the others.
**Neutral is designed to preserve material appearance rather than impose a film
curve**, which is exactly the job here. Darker overall, so exposure moved
EV 0.5 -> 0.9 to pay the mean back; chroma and contrast both stay up.

Worth naming as a class of mistake: this looked like a texture problem for a
long time, and no amount of per-face saturation would have fixed it properly,
because the desaturation was happening downstream of every material control.

## Tiles that did not reach their own edge

`BEVEL_CUT` at 0.999 meant only the perfectly flat centre of a tile wore its
material and the whole chamfer went to the body — so every square had a dark
border and read as though the texture had failed to fill it. Combined with a
sticker-edge line that was 0.030 wide and 72% dark, the border stopped reading
as an edge and started reading as a **hole**.

Fixed on both sides: `BEVEL_CUT` 0.95 so the material carries onto the first
part of the curve where a real sticker sits, and the lip narrowed to 0.014 at
34%. An edge is a line; a hole is an area.

## The pale rim along every tile edge was the chamfer RADIUS

Seen from below, every tile had a pale outline down its left and lower edge. It
looked like a material bug and it was geometry.

Any dielectric turns reflective at a grazing angle — that is Fresnel, and it is
correct. The chamfer is exactly the part of the surface seen most edge-on, so a
generous radius means a wide band of it mirroring the environment's bright
ceiling scrim. Real cube plastic does the same far less, because it is matte
black under a dark surround; this environment is deliberately much brighter.

**Everything else was ruled out first, by rendering it:**

| suspect | verdict |
|---|---|
| edge wear | no change |
| bevel material cut (0.95 / 0.99 / 0.999) | no change |
| fill light | no change |
| hemisphere bounce (0 / 0.45 / 0.9) | no change, luma 113.3 / 113.7 / 114.2 |
| GTAO | no change |
| body `envMapIntensity` 0.18 -> 0.05 | slight |
| **chamfer radius 0.0735 -> 0.032** | **fixed it** |

`ROUND_SHARE` is now 0.035, roughly half the component's original. It also
matches the object better: a real cube has a tight edge, not a generous fillet.

**The lesson is the ordering.** Five plausible material and lighting causes were
each cheap to test and each wrong. Rendering them one at a time was slower than
guessing but it is the only reason the right answer was found at all — and the
right answer was in a constant nobody had touched since the component arrived.

## Exposure was fighting saturation, and I was pushing it the wrong way

`EXPOSURE_EV` had been raised to **0.9** to answer "everything looks dark".
That was backwards. Raising exposure pushes the whole image toward the top of
the tone curve, and the top of the tone curve is exactly where saturation dies —
so it made the render duller while making it brighter.

Measured across the whole cube, ignoring the backdrop:

| EV | mean saturation | near-blown |
|---|---|---|
| 0.9 | 0.339 | 20.4% |
| 0.0 | 0.434 | 17.0% |
| **-0.5** | ~0.50 | ~15% |
| -1.0 | 0.573 | 13.5% |

Going from 0.9 to -0.6 is a **52% saturation gain**.

**The external check that settled it.** `tools/material-check.mjs` renders each
face and puts it beside that pack's own preview from the library — the only
outside reference available. A red leather pack sits at saturation 0.80 on its
own sphere; ours reached 0.49 at EV 0.9 and 0.77 at EV -0.9. Dark packs were
being lifted several stops: a near-black plastic (albedo luma 24) was rendering
as light blue-grey.

**The rule that came out of it: exposure is set ONCE, for correctness.**
Brightness differences between materials are the materials. They belong in each
face's own `gain`, never in the camera.

### Per-face saturation, measured rather than guessed

With exposure correct, the old `sat` values were over-correcting for a problem
that no longer existed. Reset to 1.0 and re-measured against each reference,
then set from the gap:

| face | ours at sat 1.0 | reference | shipped `sat` | final Δhue |
|---|---|---|---|---|
| grass | 0.32 | 0.43 | 1.34 | 7° |
| lava | 0.54 | 0.67 | 1.28 | **4°** |
| ground | 0.15 | 0.31 | 1.30 | 7° |
| brick | 0.21 | 0.35 | 1.35 | **3°** |
| snow | 0.16 | 0.03 | 1.00 | 6° |
| ice | 0.20 | 0.08 | 1.00 | 49° |

Snow and ice measure MORE saturated than their references. That is not an
error: their packs are near-neutral and our environment is deliberately cold,
so a neutral material picks up a cool tint. Matching the reference there would
mean fighting the scene's own lighting design. Ice stays flagged in the tool
and stays as it is on purpose.

## Physical texture scale was wrong, and the audit that proved it

Tiling to "physically correct" real-world scale was a mistake, and it took
rendering every face beside its own pack preview to see it. `tools/scale-audit`
output: at repeat 2.5-3.2 grass collapsed to flat green, snow to flat white,
and Ground054 lost its craters entirely — it became fine speckle. The pack's
own render of Ground054 is a **cratered, moon-like surface**, and the craters
ARE the material. Tiling them 3.2x destroys the very thing that identifies it.

Everything is back to **repeat 1** — one image across the face — with parallax
raised to 0.16-0.26 so the relief that carries each material's character is
actually visible.

**The rule that replaces "physical scale":** a texture is shot at some
real-world size, but what the viewer identifies is its STRUCTURE. Scale it until
the structure reads, not until the arithmetic is right. On a 57 mm object those
two goals point in opposite directions, and the structure wins — the same
conclusion the brick face forced earlier, arrived at from the other end.

The earlier note in this file arguing for physical scale is superseded. The
`mm` figures are still worth having: they tell you which way to move, just not
how far.

## Fine detail was lost to mip filtering, not to the maps

Grass rendered as flat green and snow as flat white while sand's craters came
through clearly — and the height maps say the opposite should happen: grass
carries stdev **0.144**, snow **0.135**, sand only **0.104**. The detail is in
the map; the sampling was throwing it away.

The difference is FREQUENCY. Sand's relief is large craters, which survive
trilinear filtering at 1024 across a 57 mm face. Grass blades and snow crystals
are high-frequency and average straight into flat colour.

GLSL ES 1.00 allows a bias argument on `texture2D` in the fragment stage, so
every map sample now takes **`uLodBias = -1.5`** — roughly the mip that would be
chosen at twice the resolution. The aliasing that would normally cost is already
handled by the specular AA. This is far cheaper than re-baking at 2048, which
would put the self-contained artifact over its 16 MB ceiling.

### Snow was blue twice

Snow010A was chosen precisely for being blue-shifted (rgb 223,239,252) back when
the environment was a neutral gradient. The environment is now deliberately
cold, so the tint lands twice and snow read as baby blue against a pack that
renders white. `sat` halved to 0.5 — not removed, because snow really is
slightly blue — plus roughness 0.28 -> 0.5, since a glossy surface hides the
relief that is the material's whole character.

### Lava brightness belongs in gain, not exposure

The pack renders bright orange-yellow molten rock; ours sat dark red. With
exposure now set once for correctness, a single material being too dark is a
MATERIAL problem: `gain` 1.0 -> 1.45. That is the rule from the exposure work
being applied rather than restated.

## Dead ends

**Tried `material.color` as a brightness lever (`lift`). Failed, and it was the
worst material bug in the scene.** Scaling the base colour is a MULTIPLY: it can
only pull a channel down or push all three into the tone curve's shoulder, and
both roads end in a washed-out, desaturated version of a pack that looked
correct on its own library preview sphere. Side by side with the ambientCG
render — `node tools/compare-packs.mjs` — grass at `lift 1.42` had gone sage,
lava had gone salmon. The one face that read well was brick, which had the
smallest lift and none of the extra effects. **Fixed by grading the albedo in
the shader instead:** saturation about luma first, then contrast, then exposure,
so brightening can no longer cost hue. `gain`/`sat`/`contrast` are live
uniforms, which is what lets the picker's sliders run without a texture reload.

**Tried transmission for the water face. Failed on a dark stage:** what shows
through a transmissive material is the backdrop, and this backdrop is nearly
black, so "water" rendered as a black face. It survives as a control rather
than a default.

**Tried scoring search hits by popularity alone. Failed:** searching *water*
returned Rubber Tiles first, because that pack is tagged `waterproof` and is
heavily downloaded. Hits are now ranked by WHERE the word matches — name beats
category beats tag by more than any popularity gap can close — and popularity
only breaks ties.

**Tried `new RegExp(`${w}`)` in a template literal. Failed silently:** inside
a template literal `` is U+0008, the backspace character, not a word
boundary, so every boundary test matched nothing and quietly fell through to
substring scoring. It needs `\b`.

**Tried `PERSPECTIVE = 0.15` (camera at 6.67 units). Failed:** near/far face ratio
1.353, a 35% keystone across 57 mm. It is in the projection, so no shading or
grade could undo it. This was the single biggest CG tell and fixing it improved
the read more than any material work.

**Tried a matcap with mirror and glass faces. Failed:** a matcap is a lit sphere
baked into an image and reflects nothing, so a mirror had nothing to mirror and
transmission had nothing to refract. Both came out as grey plastic. Fixed by
building a real PMREM environment first, then adding materials.

**Tried `RectAreaLight` without `RectAreaLightUniformsLib.init()`. Failed:** every
area light renders pure black, with no error and no warning.

**Tried texture `repeat = 1`. Failed:** these packs are shot for roughly a square
metre and a cubelet face is 19 mm, so the grain fell below one pixel and every
surface read as flat colour. repeat 2–3 for the machined set, ~1 for the natural
set.

**Tried a complete texture tile per cubelet. Failed:** nine identical patches of
grass on one side, and it reads as nine coasters glued together rather than as
one object. Jittering each cubelet's UVs fixed the repetition but not the
coasters.

**The right answer was UVs across the WHOLE face:** one continuous image spanning
all nine cubelets, which the gaps happen to cut through. Because UVs are baked
per mesh the artwork travels with the piece, so a layer turn tears the image
apart and puts it back — exactly what a real cube's stickers do. `repeat` now
means tiles across the whole face, not per cubelet.

**Tried leaving the inner faces textured. Failed:** every cubelet carries all six
materials, so with a 3% gap you look into each seam and see a slice of whichever
world is on the far side — warm lines down every gap. Fixed with a 7th material
at index 6: the cube's own dark body, routed to any face that did not start on
the outside. `userData.outer` was already being tracked for exactly this and
materials mode was ignoring it.

**Tried `EffectComposer` on a transparent canvas. Failed:** the composer clears
opaque and pasted a black rectangle over the page. `renderPass.clearAlpha = 0`
plus an RGBA target was not enough on its own. Resolved by making the canvas
full-bleed and giving the scene its own background — which removed the seam
between a tone-mapped render and a CSS colour entirely, so it was the better
answer anyway.

**Tried a lit `MeshStandardMaterial` floor plane. Failed:** it lifted to grey and
showed its own far edge as a hard horizon band across the frame.

**Then tried `ShadowMaterial` (shadow only). Also failed:** on a near-black
background a shadow catcher has nothing to darken, so the shadow was invisible.
**A shadow can only be seen against something lit.** Fixed with a small lit floor
carrying a radial alpha falloff — a pool of light for the shadow to land in that
fades out before it can show an edge.

**Tried camera elevation 0°. Failed:** the floor is exactly edge-on, so the cast
shadow is a one-pixel line and all of the shadow work above is invisible. 11°.

**Tried `roughness 0.02` for a mirror face. Failed:** below the ~0.054 floor a
64-face PMREM probe can represent, so the highlight simply did not exist. Above
that floor, or the highlight has to come from an analytic light.

**Tried `roughness` near 1.0 on top of a roughness MAP. Failed:** in three.js the
scalar multiplies the map, so ~1.0 over maps that are already mid-to-high leaves
no specular anywhere, and a surface with no specular variation reads as flat
print however good the albedo is. This was the single biggest cause of "textures
look weak".

**Then tried dropping it to ~0.6 for everything. Also failed:** grass and moss
came out looking like painted rubber. Organics have to stay matte (~0.85) and get
their life from relief and grazing light instead; only sand, rock and ice want
the lower number.

**Tried normal maps with no displacement. Failed:** a baked normal map has no
geometry to shade itself and no silhouette at all, so every cubelet stayed a
perfectly sharp block with a picture on it. `ROUND_SEGMENTS` 3 → 6 plus a real
`displacementMap` at ~0.5 mm broke the silhouette.

**Tried a head-on kicker. Failed:** light along the view direction flattens the
very relief it is lighting. Dropped it low and side-on so it rakes across the
surface and throws a micro-shadow behind every grain.

**Tried two green packs (Grass001 + Moss002). Failed:** they read as the same
material at a glance, and in greyscale they were indistinguishable. Replaced with
a set spread across six hues and six values, chosen from measured mean luma
rather than by eye.

**Tried a faint emissive on the lava face. Failed:** with a 3% gap you look into
each seam and catch the neighbouring cubelet's -x face — which is the lava one.
So the single emissive material lit up every seam on all six sides and read as a
bug rather than as lava. Removed; the albedo is strong enough on its own.

**Tried Lava004 at repeat 1.0. Failed:** a 19 mm crop of a 1 m lava pack reads as
orange fabric, not crust. 1.6 shows enough of the structure to read as lava.

**Tried leaving `metalness` at the marketplace default on natural surfaces.
Failed:** sand, rock, grass, snow and ice are dielectrics. Getting the material
class wrong is a bigger realism problem than any missing map.

**Tried deriving AO from displacement for every pack. Superseded:** five of the
six natural packs ship a real `AmbientOcclusion` map. The derivation is kept, but
only runs for packs that ship none (Ice003). Without any AO map three.js does not
gate specular occlusion at all and every recess mirrors the whole environment.

## Known gaps — not fixed

- **Ice003 AO is derived, not measured.** It is a height-vs-blurred-height proxy.
- **No reflection of the cube in the floor.** Costs nothing on a matte floor;
  would read as fake on anything wet.
- **No bloom.** The lava face has no glow around its brightest crust.
- **Textures are 512.** Fine at the shipping crop, soft under a 1:1 chamfer crop.
- **492 draw calls** is still ~5x the 100-call guideline. Cutting further means
  one material with a face atlas rather than seven material groups per cubelet.
- **No reflection of the cube in the floor** — fine on a matte floor, would read
  as fake on anything wet.
- **Faint warm lines remain in some seams.** That is the lava face's albedo seen
  through the gap. Physically right, and subtle now, but it is there.
- **`DEFAULTS.colorMode` fails `tsc -b`** (`string` vs the literal union). This is
  in the component as supplied and was deliberately left alone.

## The sticker edge: why a normal threshold could never work

The complaint was that the material "comes out of the square just a bit". It
did: a thin lip of a *neighbouring* world's material ran along the silhouette —
a green grass line over the top edge of a snow tile, a warm line down the right
of a sand one. Only visible where a chamfer curls AWAY from the camera, which is
why the hero angle mostly hid it.

The cause was using the triangle normal for two different jobs. It is the right
tool for deciding WHICH face a triangle belongs to, and the wrong tool for
deciding whether it is on the flat part. Measured on one cubelet at 4 segments:

| cut | triangles wearing the material | on the flat face | on the chamfer |
|---|---|---|---|
| 0.90 | 252 | 12 | 240 |
| **0.95** (shipped) | 108 | 12 | **96** |
| 0.99 | 36 | 12 | 24 |
| 0.999 | 12 | 12 | 0 |

89% of the material-wearing triangles were on the curve. Worse, no constant
fixes it, because the chamfer's most axis-aligned triangle moves with
tessellation:

| segments | chamfer's max dot | flat-face triangles |
|---|---|---|
| 2 | 0.965 | 12 |
| 4 | 0.990 | 12 |
| 10 | 0.998 | 12 |

Any threshold either leaks at high tessellation or eats the tile at low. The
flat face, though, is **exactly 12 triangles at every segment count** — because
position identifies it exactly: the region within `radius` of neither other
axis. That is also what a sticker physically is, a flat rectangle inset from a
rounded edge, so the model now matches the object.

`STICKER_CREEP` replaced `BEVEL_CUT`: how far the sticker may run onto the
curve, as a share of the chamfer radius. 0 stops it where the flat face stops.
Counted at the hero yaw, where grass sits on a hidden face so every green pixel
is by definition a bleed:

| creep | green pixels | strongest excess |
|---|---|---|
| **0** (now) | **0** | 7 |
| 0.25 | 853 | 25 |
| 0.5 | 1,284 | 30 |
| 1.0 (~ the old behaviour) | 1,301 | 30 |

Tile coverage fell 27.66% -> 27.12% of frame, a 1.9% relative change — the
squares did not shrink, the wrong-material lip left. The before/after difference
image is the whole argument: it lights up as the outline of every tile and
nothing else, with interiors, background, shadow and UI all identically black.

A caution for later: this was invisible in `material-check`, which shoots each
face head-on. Head-on is the one angle at which a chamfer cannot show. It took
`edge-angles` and a 6x magnified crop to see it at all.

```bash
node tools/edge-bleed.mjs 0 0.5 1   # the ridge, magnified, per creep value
node tools/edge-angles.mjs          # every angle that has hidden a bug
node tools/bleed-count.mjs 0 1      # the bleed as a number
```

## v2 — the still frame is traced

The handbook's answer to "near-offline quality with an interactive camera" is
not a better raster: it is to stop choosing between quality and interactivity
and **schedule** them. Nobody judges an image while they are dragging it, so the
only frame worth spending real light transport on is the one they stopped on.

v2 does exactly that. While anything moves it runs v1's raster pipeline
untouched; when everything comes to rest it accumulates path-traced samples into
the same canvas. `?pt=1` turns it on in v1's page; `v2.html` is the build.

Movement is detected from the POSE, not from a list of things that might have
moved. An accumulation buffer is valid only while the world is identical, and
every bug of that kind comes from a motion source nobody declared — an easing
tail, a spring settling, a texture still drifting. Comparing the pose each frame
cannot miss one.

### Measured

| | RMSE vs the converged frame |
|---|---|
| raster | **30.2** |
| 1 sample | 24.0 |
| 16 samples | 12.9 |
| 65 samples | 6.8 |
| 257 samples | 0 (reference) |

Accumulation runs at **~10.7 samples/s at 900x820** on a Radeon RX 6650 XT, so a
recognisable frame lands in about a second and a clean one in ten.

### What it gains, and the one thing it loses

The tracer reads `map`, `normalMap`, `roughnessMap`, `metalnessMap`, clearcoat
and sheen out of each material and traces with its own shader. It never runs
`onBeforeCompile`, so **the parallax march does not exist in a traced frame.**
That was expected to be the cost. Rendered and compared, it mostly is not:

- Sand and lava read as MORE three-dimensional traced than rastered, not less.
  Real soft shadowing conveys form better than a 16-step march with a single
  self-shadow ray. Parallax is a *motion* cue, and a still frame cannot show it.
- Occlusion between cubelets is traced instead of guessed. This is the thing
  screen-space AO was removed from v1 for failing at — it drew a hard black band
  at every tile edge because a screen-space method cannot tell a 3 mm gap from a
  silhouette. A ray either reaches the sky or it does not.
- The contact shadow is real, so the fake blob under the object is switched off.
- Floor bounce is real, so the hemisphere light standing in for it is dropped.

### Four silent failures, none of which errored

Every one compiled, threw nothing, and produced a wrong or absent image.

**1. PMREM output is not an environment the tracer can read.** It importance-
samples the environment and needs the ORIGINAL equirectangular pixels; PMREM
output is a packed, prefiltered atlas built for a raster lookup, with no
`.image.data`. It throws inside `updateEnvironment`. The raw equirect is now kept
alive on the PMREM result's `userData` instead of being disposed.

**2. The compile gate never opens.** `PathTracingRenderer.update()` refuses to
run while `isCompiling`, driven by `renderer.compileAsync()`. On this machine
that promise never resolves — measured zero recompilation events with
`isCompiling` still true after 20 s, no shader error, and
`KHR_parallel_shader_compile` present. The tracer renders nothing at all,
forever, in silence. Polling `COMPLETION_STATUS_KHR` by hand inherits the same
blindness: the driver simply never answers.

Clearing the gate at once is the obvious fix and the wrong one — the first
`update()` then compiles synchronously. Leaving it alone for 75 s and clearing it
after gave a first `update()` of **1 ms**, proving the driver HAD finished all
along and only the reporting was broken. There is no signal to gate on, so the
wait is bounded at 240 frames and then forced, with one frame of notice first so
the readout can paint "preparing" before the main thread stops.

Cost of that forced compile, measured as the longest the page went without
painting: **18.7 s cold, 0.87 s warm.** ANGLE caches the program on disk, so it
is once per machine, not once per visit. It is not hidden and should not be.

**3. Multi-material meshes collapse to one material.** The tracer merges the
scene into one buffer and writes the material id as a PER-VERTEX attribute. Each
cubelet here is one mesh with seven materials split by geometry groups, and the
merge produced 28 groups for 28 objects — the vertex histogram showed four whole
cubelets sharing each id. On screen: a different world on every cubelet and a
grass-green floor, because even the ground plane had been handed a face material.
The traced scene is now built separately with every group promoted to its own
mesh. It costs no draw calls, because a geometry group was already a draw call.

**4. Shared vertices bleed materials across groups** — the same per-vertex
attribute again, at the source. A chamfer vertex belongs to both a face and the
body, so whichever group is written last wins it. The traced build splits
vertices per triangle first.

### Why v1 looked better at first, and what fixed it

Shown side by side, v1 read as richer despite v2 computing better light. Not a
matter of taste — v2 was throwing away most of v1's colour work:

**The grade never ran.** v1 does all of it inside `onBeforeCompile` —
saturation about luma, contrast, gain, worn rim, sticker lip. The tracer reads
maps straight off the material and traces with its own shader, so a traced frame
showed RAW pack colour: lava without its 1.45 gain, brick without its 1.35
saturation, snow without the 0.5 that stops it reading blue twice.

The fix is not to re-grade by eye for the tracer, which would leave two
definitions of one look free to drift apart. `src/v2/bakeGrade.ts` runs the SAME
arithmetic once into a texture, so both renderers read one source of truth. The
edge wear bakes exactly rather than approximately, because the UVs span the whole
face — a texel's own UV is all `fract(uv * 3)` needs.

**The backdrop was never copied.** `buildTraceScene` set `environment` but not
`background`, so the deliberate 2% backdrop intensity was lost.

Measured after, patch by patch against v1:

| face | v1 hue / sat | v2 hue / sat | Δhue |
|---|---|---|---|
| snow | 206° / 0.09 | 205° / 0.10 | 1° |
| lava | 9° / 0.73 | 15° / 0.81 | 6° |
| sand | 42° / 0.44 | 42° / 0.48 | 1° |

Sand sits slightly darker — that is the traced occlusion, and it is the point.

### Two more measurements that lied

**A double sRGB encode looked like a bad grade.** WebGL2 converts linear to sRGB
on the way into an sRGB framebuffer by itself, so encoding in the bake shader as
well ran the curve twice: lava blown to yellow, sand washed pale. It reads as a
grade tuned wrong, which is the trap — the instinct is to lower the gain, and
that would have buried a colour-space bug under a wrong number.

**`sharp().stats()` ignores `.extract()`.** It analyses the INPUT image, so three
different patches all returned whole-frame statistics — identical to two decimal
places across snow, lava and sand. Identical numbers from different places are
the tell; the crop has to be materialised with `.toBuffer()` first. Worth knowing
that `tools/material-check.mjs` was always correct here, because it crops to a
buffer before measuring.

### It lagged, and the cause was rAF outrunning the pointer

Reported as "it lags", measured with a real pointer drag and the frame gap
recorded from inside the page — a blocked main thread cannot be timed by the
caller blocking on it:

| while dragging | median | p95 | worst | frames >33ms |
|---|---|---|---|---|
| v1 raster | 5.5 ms | 9.3 ms | 21.6 ms | 0/322 |
| v2 before | 28.4 ms | **3216.8 ms** | 3482.2 ms | 60/123 |
| v2 after | **5.9 ms** | 13.6 ms | 466.2 ms | 8/285 |

Three causes, in the order they mattered.

**Animation frames run faster than a pointer reports.** During an ordinary drag
many frames see an unchanged pose, and treating each of those as "at rest"
kicked off a full rebuild — slice, bake, merge, BVH — mid-drag, over and over.
Tracing now requires 20 consecutive still frames: well beyond any gap between
pointer samples, still immediate on release.

**The BVH build blocked for 3.6 s**, and landed exactly when the user let go,
which is when they are most likely to grab it again. Moving it to a
`ParallelMeshBVHWorker` fixed it in dev and broke the self-contained build — a
single file has nowhere to fetch a worker script FROM, so it 404s and the page
silently never traces. Falling back is impossible too: the worker transfers the
geometry buffers, so by the time it fails they are detached.

The worker was treating the symptom. The real cost was handing the tracer freshly
CLONED materials on every rebuild, which changed every uuid and made it re-collect
and re-pack all 30 maps at 1024 square — for a rotation that changed nothing about
the materials. Caching those clones took the synchronous rebuild to a measured
205 ms worst case against v1's 120 ms, so the worker was deleted: it bought
nothing and cost a code path that only worked in one of the two builds.

**Tracing cost is per pixel and `renderScale` was left at 1.** Fine at 900x820 in
a harness, ruinous on a full-window canvas at 3.7M pixels a pass. It now derives
the scale from a 1.2M pixel budget, so the cost is the same on a laptop and on a
large monitor. Converged frames also set `pausePathTracing`, so the GPU stops
being pinned at 100% on an image that is no longer changing.

### The occlusion bake that was not worth baking

Proposed confidently, built, measured, and wrong. Worth keeping because the
reasoning failure is more useful than the feature would have been.

The plan was to ray-trace the occlusion between cubelets once, offline, and ship
it as an `aoMap` — giving v1 the one thing the tracer computes that a raster
build cannot, at zero runtime cost, while keeping parallax. The handbook's own
rule says an AO bake freezes GEOMETRY, not lighting, so it looked free.

`tools/bake-ao.mjs` rasterises a face into UV space from the real triangles,
builds a BVH over all 26 cubelets, and casts a cosine-weighted hemisphere per
texel. It works: 25,272 occluder triangles, 223,729 of 262,144 texels covered.

The result is blank. **AO min 244, max 255, mean 245.8** on a 0-255 scale — the
darkest texel on the whole face is 96% open, which is invisible.

It should have been obvious, and the handbook had already said it in the
lighting section:

> GI on a convex object is worth nothing — the faces cannot see each other.

That is stated about bounce light, but it is a statement about VISIBILITY, so it
governs occlusion identically. A cube is convex. Tiles on one face are coplanar,
so nothing sits above a top-face tile except sky, and no tile shades its
neighbour. The only concave geometry on the object is the gap channels between
cubelets — and that surface wears the body material, which v1 already renders
near-black.

So the darkening visible in a traced frame is not tile-to-tile occlusion. It is
the soft area-light shadowing and the real bounce off the floor, neither of
which is a property of the geometry alone, and neither of which bakes into a
per-face map.

The lesson is narrower than "measure everything": a principle already written
down in one section was the answer in another, and applying it there was the
whole job. The bake tool is kept — it is correct, and it will matter the moment
the object stops being convex.

### A correction to an earlier note

This file previously recorded that performance could not be measured because the
headless harness ran on SwiftShader. **That was wrong.** Probing
`WEBGL_debug_renderer_info` reports `ANGLE (AMD, Radeon RX 6650 XT, D3D11)` —
the harness has been on the real GPU all along. `--enable-unsafe-swiftshader` is
a permission to fall back, not an instruction to. Whatever makes `tools/perf.mjs`
report ~5.5 ms for every configuration, it is not that.

```bash
node tools/trace-check.mjs --samples 1,16,64,256   # convergence, gated on sample count
node tools/trade-check.mjs                         # what tracing gains and costs
```

## The harness

```bash
node tools/shoot.mjs              # all scenarios
node tools/shoot.mjs hero grey    # named
```

Scenarios: `hero`, `grey` (value separation), `chamfer` (1:1 crop), `pick`,
`envonly`, `nokick`, `wide` (the old 6.7-unit camera), `long`, `still`
(no scrambling), `frozen`, and `face0`–`face5` — one per side, held still, which
is what the contact sheet is built from. It gates on
`window.__settled`, a real frame counter plus the rest-and-rise timer — never a
fixed sleep, which lies. `shots/report.json` carries the measured stats and any
console errors per scenario.

```bash
node tools/bake-textures.mjs      # re-derive the shipped 512 WebP set
```

Baked packs land in `public/textures/<src>-<id>/` with a `pack.json` beside
them, namespaced so the two libraries cannot collide. The picker bakes on
demand, so the CLI baker is only needed to re-derive a set from scratch.

```bash
node tools/catalog.mjs          # rebuild the 2,854-material index
node tools/compare-packs.mjs    # pack preview vs. our render, side by side
node tools/pick-test.mjs water 3   # drive the picker headless, end to end
```

Query params for inspecting the build by hand:
`?freeze=1` hold still · `?face=0..5` one side head-on · `?scramble=0` no turns ·
`?dist=6.7` the old wide lens · `?key=0&rim=0&kick=0` kill lights individually ·
`?yaw=` and `?pitch=` to walk round the object, which is how edge faults are found.
