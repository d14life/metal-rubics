# The Photographed Look — 3D pipeline handbook

**Hand this file to any Claude session working on 3D.** It is self-contained.

Everything here was measured on a real project, not reasoned about. Where a number
appears, a render was photographed and compared. Several of these numbers
contradict what reasoning about the code predicted.

Full illustrated version: https://claude.ai/code/artifact/0c8e398e-2f10-4a85-89c0-aaf43204103c
Raw source project: `C:\Users\D1\Downloads\metal-rubics\` — `NOTES.md`, `PARALLAX.md`, `tools/`

---

## Install as skills (recommended)

The six sections below also exist as installable Claude Code skills, so a session
loads only the one its task needs instead of all 17,000 words:

```
.claude/skills/
  render-verification/SKILL.md
  pbr-material-audit/SKILL.md
  studio-lighting-rig/SKILL.md
  mesh-topology-triage/SKILL.md
  parallax-occlusion-threejs/SKILL.md
  realtime-quality-budget/SKILL.md
```

Copy that directory into any project root. They register automatically.

---

## Routing — find your task, read that section only

| If the task is… | Read | Safe to skip |
|---|---|---|
| Put an existing model on a web page | `realtime-quality-budget`, `studio-lighting-rig` | topology |
| Build a model whose numbers you already know | parametric route; topology is by construction | `mesh-topology-triage` |
| Clean up an AI-generated mesh | **`mesh-topology-triage`** | materials and lighting until it is clean |
| "It looks CG and I can't say why" | **lens first** (`studio-lighting-rig`), then tone curve, then texture scale | — |
| "The textures look weak / flat / dull" | tone mapping **first**, then `pbr-material-audit` | topology |
| Surface should look deep without changing dimensions | **`parallax-occlusion-threejs`** | — |
| Shiny surfaces sparkle or crawl in motion | `realtime-quality-budget` → specular AA | — |
| Near-offline quality with an interactive camera | `realtime-quality-budget` → the hybrid | — |
| Frame rate or payload too high | `mesh-topology-triage` → optimise, `realtime-quality-budget` → budgets | — |
| Choosing a texture or HDRI | `pbr-material-audit` → sources | — |
| Something is wrong and nothing explains it | **the dead ends appendix at the end** | — |

**`render-verification` is never optional.** Whatever the task, the work is not
done until it has been rendered, looked at, and measured against something.

---

## The three findings that override intuition

1. **Texture scale** — scale until the *structure* reads, not until the arithmetic
   is right. Physically-correct tiling destroyed the materials on a 57 mm object.
2. **"Dull colours" is usually the view transform**, which sits downstream of every
   material control. AgX desaturates highlights by design; Khronos PBR Neutral
   preserves material appearance.
3. **Delta-hue is the honest metric.** Brightness legitimately differs from a
   reference; hue must not. Flag over 25 degrees.

And the structural one: **almost nothing that separates a render from a photograph
lives in the mesh.** It lives in the lens, the environment, the tone curve, the
texture scale, the relief, and the highlight. Topology matters when something
deforms or subdivides, and is close to irrelevant when it does not.

---



---


# Render verification

The rule everything else rests on: **do not trust a change you have not
photographed.** A change that does not compile still *looks* fine, because the
dev server keeps serving the last good module and the harness happily
photographs a stale frame.

## Before claiming anything is done

1. Render the current state.
2. Look at the image.
3. Compare it against something **external**.
4. Report only what the comparison supports. State failures first.

Steps 3 and 4 are the ones that get skipped. Grading a render against a previous
render proves it changed, not that it improved.

## The comparison sheet

The single most valuable tool in a visual pipeline: **put your render beside the
source's own render of the same thing.** Top row reference, bottom row yours.

- Shoot **two angles** — head-on and three-quarter. A material that reads
  correctly head-on can still fall apart at a grazing angle, where Fresnel,
  parallax and any chamfer all misbehave. Grazing is where most real bugs live.
- For PBR materials the reference is free: Poly Haven and ambientCG both ship a
  rendered preview sphere with every pack.

### Measure hue, not brightness

Brightness legitimately differs — the library lights a sphere under its studio,
you light your object under yours. **Hue must survive any lighting.** When it
does not, your pipeline is tinting or desaturating something.

Flag anything over **delta-hue 25 degrees**. Convert mean RGB to HSV, take the
circular difference, print it beside the reference value.

A deliberate deviation that stays flagged is a decision. An unnoticed one is a bug.

## Gate on a real signal, never on a sleep

A fixed sleep passes on a fast machine and photographs an unfinished frame on a
slow one.

```js
await page.waitForFunction(() => window.__settled === true, { timeout: 60000 })
```

Have the page set that flag from a real frame counter plus a rest-and-rise timer.

## Sweeps

One parameter, one **frozen** pose, side by side. Force the freeze inside the
sweep tool itself, so a careless invocation cannot produce a misleading sheet.

> A sweep whose frames differ by pose rather than by the parameter is worse than
> no sweep, because it looks like evidence.

## Four measurements that lied

Check for these classes before trusting a number:

| What was measured | Why it was wrong |
|---|---|
| "Frozen" frames compared | A UV animation was still drifting, so frames differed by that, not by the change |
| A 4x render used as a supersampled reference | Screen-space AO radii and bokeh fractions are resolution-dependent, so a 4x render is NOT a supersample of a 2x one |
| Film grain across resolutions | Fixed pixel size, does not scale with device pixel ratio, so a 4x reference downsamples it away |
| "Hard edge count" as an aliasing metric | It measures brick and sand texture, not aliasing |

**Verify that the check itself works before trusting a clean result.** A tool
reporting "no problems" because it silently failed to run is the worst outcome
available. Known cases in this workspace: `strings` not installed returned "no
dependencies found"; Unreal silently dropped files locked by a running copy
(`Package will be ignored`).

## Make everything switchable

An effect you cannot switch off is an effect you cannot measure. Expose every
pass as a query parameter or flag: occlusion, parallax, depth of field,
anti-aliasing, post, environment, tessellation, exposure, freeze, single-face,
camera yaw, and each light individually.

## Two hooks worth adding

- **PostToolUse** — type-check on every source edit. A change that does not
  compile still renders, from the last good module.
- **Stop** — refuse to call work done if any source file is newer than the newest
  screenshot. That is exactly the state where the render on screen predates the
  change being reported.

## For 3D layout specifically

- Never place assets without measuring their real footprint first.
- **A hero-angle render is not verification.** It hides intersection, gaps and
  scale errors. Always also render straight down before claiming a layout works.
- Robocopy exit codes 0-7 mean success, not failure.

## Depth

Handbook section 01 — https://claude.ai/code/artifact/0c8e398e-2f10-4a85-89c0-aaf43204103c

Worked example with real numbers: `C:\Users\D1\Downloads\metal-rubics\NOTES.md`
Reference implementation: `metal-rubics/tools/material-check.mjs`


---


# PBR material audit

## Sources

Both CC0 — free for any use including commercial, no attribution required.

- **Poly Haven** — polyhaven.com — materials, HDRIs and models to 8K
- **ambientCG** — ambientcg.com — 2,000+ seamless materials, each with the
  library's own rendered preview sphere

That preview sphere is what makes verification possible. **Nothing goes on the
object that has not been looked at first.** When building a picker, rank search
by *where* the word matches — name beats category beats tag by more than any
popularity gap can close. Popularity breaks ties only, or searching "water"
returns rubber tiles tagged `waterproof`.

## Texture scale — the rule that overrides intuition

PBR packs are shot for roughly a square metre. A small object's face is tens of
millimetres. The arithmetic says tile it up. **Follow the arithmetic and the
materials die.**

> **Scale until the structure reads, not until the arithmetic is right.**

A texture is shot at some real-world size, but what a viewer identifies is its
*structure*. On a small object those two goals point in opposite directions, and
structure wins.

Measured case: a ground pack renders a cratered, moon-like surface — **the
craters ARE the material.** Tiling them 3.2x renders sandpaper. Brick at true
scale on a 57 mm object gives 2 mm bricks: unreadable, and it destroys the face
that read best.

Keep the millimetre figures. They tell you which way to move, not how far.

### The opposite failure also exists

At repeat 1 on a small sub-tile, a 1 m pack's grain falls below one pixel and
every surface reads as flat colour. A 19 mm crop of a 1 m lava pack reads as
orange fabric, not crust. There is a window, and it is found by rendering.

### Relief disappears before colour does

If an organic surface looks flat, the cause is usually **spatial frequency**, not
the amount of relief. Measured: grass carried *more* relief (stdev 0.144) than
sand (0.104) and still looked flatter — sand's relief is big craters, grass is
thin blades, and mipmapping averages fine detail away while leaving coarse detail
intact.

The fix is sharper sampling — mip bias, anisotropic filtering — or fewer tiles.
Not a stronger height map.

## Map set and colour space

| Map | Colour space | Note |
|---|---|---|
| Colour / albedo | **sRGB decode** | The ONLY map that gets a colour profile |
| Roughness | linear, data | A colour profile here silently corrupts the values |
| Normal | linear, data | UASTC if compressed; ETC1S destroys normal maps |
| Height | linear, data | Required for parallax — nothing to march through without it |
| AO | linear, data | Without it three.js does not gate specular occlusion at all, and every recess mirrors the whole environment |
| Metalness | linear, data | **Always write one** — real map for conductors, black for dielectrics |

**Always write a metalness map.** Leaving it to a default is how a gold pack
renders as flat cream paint. Getting the material *class* wrong is a bigger
realism problem than any missing map. Sand, rock, grass, snow and ice are all
dielectrics.

## Roughness

In three.js the `roughness` scalar **multiplies the map**. A value near 1.0 over
maps already mid-to-high leaves no specular anywhere, and a surface with no
specular variation reads as flat print however good the albedo is. *This is the
single biggest cause of "the textures look weak".*

- Organics stay matte around 0.85 and get their life from relief and grazing light
- Only sand, rock and ice want the lower number
- Dropping everything to ~0.6 makes grass and moss look like painted rubber
- Below ~0.054 a 64-face PMREM probe cannot represent the highlight at all, so it
  simply does not exist — it has to come from an analytic light

## Never use base colour as a brightness lever

Scaling `material.color` is a **multiply**. It can only pull a channel down or
push all three into the tone curve's shoulder, and both roads end in a washed-out,
desaturated version of a pack that looked correct on its own preview sphere. At a
lift of 1.42, grass went sage and lava went salmon.

**Grade the albedo in the shader instead, in this order:** saturation about luma
first, then contrast, then exposure. Then brightening can no longer cost hue.
Keep gain, saturation and contrast as live uniforms so sliders run without a
texture reload.

## Choosing a set of materials

Separate on **both axes the eye uses — hue and value.** Two green packs read as
the same material at a glance and are indistinguishable in greyscale. Choose from
measured mean luma, not by eye. A shipped set spread to roughly
165 / 140 / 118 / 100 / 85 / 70.

## Edge wear

A real surface is not uniform right up to its border. The rim is what fingers,
pockets and neighbours touch, so it abrades: **paler because the surface is
scuffed open, rougher because the polish is gone.** Material that is perfectly
even to the last pixel of a machined edge is a reliable sign nobody ever handled
the object.

Shipped values: albedo +22%, roughness +0.30 at full wear, over a 0.55 band. Note
the two halves cannot share a shader injection site — `roughnessFactor` does not
exist until its own chunk has run.

## Do not leave any large area unmaterialed

Measured on one hero crop: the object's own plastic body was **29.3% of the
pixels** and carried a flat colour with one roughness value and no maps, beside
six richly mapped PBR surfaces. A perfectly smooth mathematical plastic next to
that much detail reads as a grey tube.

## Verify

Run the comparison sheet — see the `render-verification` skill. Print delta-hue
against each pack's own preview and flag over 25 degrees.

## Depth

Handbook sections 06 to 08 — https://claude.ai/code/artifact/0c8e398e-2f10-4a85-89c0-aaf43204103c

Measured log: `C:\Users\D1\Downloads\metal-rubics\NOTES.md`


---


# Studio lighting rig

## Fix the lens first

The single biggest "this is CG" tell lives in the projection matrix, where no
shading or grading can reach it.

| Setting | Wrong | Right |
|---|---|---|
| Camera | 6.67 scene units, wide | **741 mm at 127 mm equivalent**, vfov 10.81 degrees |
| Near/far face ratio | 1.353 — a 35% keystone across a 57 mm object | **1.080** |
| Elevation | 0 degrees | **11 degrees** |

At 0 degrees elevation the floor is edge-on, so the cast shadow is a one-pixel
line and every bit of shadow work is invisible.

Real product photography uses a long lens for exactly this reason. Establish a
scale mapping early and write it down — e.g. 2 scene units = 57 mm, so
1 unit = 28.5 mm. Every later decision is then checkable against it.

## A real HDRI is not optional

Measured, environment only, all analytic lights off:

| Environment | Mean luma | Stdev |
|---|---|---|
| Hand-painted 8-bit gradient | 16.9 | 30.4 |
| 32-bit studio HDRI | **46.1** | **50.9** |

**2.7x the light from the same geometry.** The reason is physical:

> A specular highlight is the reflection of something **brighter than the
> surface**. An 8-bit sRGB gradient tops out at 1.0, so with nothing above white
> in the environment a highlight physically cannot exist — and no roughness,
> clearcoat or `envMapIntensity` value invents one.

When a real HDRI goes in, the analytic lights must come **down**, because they
were tuned to compensate for an environment contributing nothing. Measured
adjustment: key 5.4 to 2.1, rim 11 to 5, kicker 84 to 46, and every material's
`envMapIntensity` 0.52 to 1.0.

**The scene should be environment-led with lights as accents** — the arrangement
every offline renderer uses.

Source: Poly Haven (polyhaven.com), CC0.

## The five-role rig

| Role | Light | Why it exists |
|---|---|---|
| key | Directional 2.1, warm | The only light that can cast a shadow — area lights cannot |
| **fill** | RectArea 3.2, 7x7, cool | Opens the shadow side. A bounce card, not a second lamp. |
| rim | RectArea 5, 3x3 | Separates the silhouette from the backdrop |
| kicker | RectArea 46, 1.2x0.8, **grazing** | Rakes across relief and throws a micro-shadow behind every grain |
| bounce | Hemisphere 0.9, ground = floor colour | The indirect light: the floor throwing light back up |

**If a render looks murky and you have three lights, the missing one is the
fill.** Key, rim and kicker all *shape*; none of them opens the shadow side, so
every surface facing away from the key falls to whatever the probe alone gives it
and simply reads dark. This rig had no fill for most of its project.

Two failures worth knowing:

- **A head-on kicker flattens the very relief it is lighting.** Drop it low and
  side-on so it rakes.
- **`RectAreaLight` without `RectAreaLightUniformsLib.init()` renders pure
  black** — no error, no warning, no clue.

## Shadows need something lit to land on

A shadow-only catcher on a near-black background is invisible; there is nothing
to darken. A fully lit plane fails the other way, lifting to grey and showing a
hard horizon band.

**The working answer:** a small *lit* floor with a radial alpha falloff — a pool
of light for the shadow to land in, fading out before it can show its own edge.

Shipped settings: 2048 map, bias -0.0004, normalBias 0.02, radius 9, frustum
fitted from the sun elevation.

## GI on a convex object is worth nothing

For a convex object, face-to-face bounce is essentially zero — the faces cannot
see each other. The only GI worth having is object-to-floor, which a hemisphere
light approximates for free. Knowing this before building a screen-space or
ray-traced GI pass saves the entire pass.

## Tone mapping — "the colours look dull" is usually this

Same frame, same materials, only the view transform changed:

| Transform | Mean | Stdev | Character |
|---|---|---|---|
| AgX | 89.8 | 66.4 | Desaturates highlights hard — that filmic restraint IS the look |
| **Khronos PBR Neutral** | 69.6 | **77.7** | Designed to preserve material appearance rather than impose a film curve |
| ACES Filmic | 83.3 | 78.5 | Shifts hue on bright saturated colours |
| Cineon | 82.5 | 74.3 | — |

> **If the subject IS material colour, use Khronos PBR Neutral. If the subject is
> a lit scene, AgX.**

Under AgX a lava face read salmon; under the others it read genuinely red. AgX is
not wrong — its job is just not this job.

This class of mistake matters: it looks like a texture problem for a long time,
and no amount of per-face saturation fixes it, because the desaturation happens
**downstream of every material control.**

## Exposure is set ONCE, for correctness

Raising exposure to answer "everything looks dark" is backwards. It pushes the
image toward the top of the tone curve, and the top of the tone curve is exactly
where saturation dies — so it makes the render duller while making it brighter.

| EV | Mean saturation | Near-blown pixels |
|---|---|---|
| +0.9 | 0.339 | 20.4% |
| 0.0 | 0.434 | 17.0% |
| **-0.5** | ~0.50 | ~15% |
| -1.0 | **0.573** | 13.5% |

Going from +0.9 to -0.6 is a **52% saturation gain**.

> **Brightness differences between materials ARE the materials.** They belong in
> each material's own gain, never in the camera.

## Verify

Kill each light individually and render. Then run the comparison sheet — see
`render-verification`.

## Depth

Handbook sections 11 to 13 — https://claude.ai/code/artifact/0c8e398e-2f10-4a85-89c0-aaf43204103c

Measured log: `C:\Users\D1\Downloads\metal-rubics\NOTES.md`


---


# Mesh topology triage

## Step 1 — does topology matter here at all?

Ask before paying for it. Topology is a means, not a virtue.

| Situation | Matters? | Why |
|---|---|---|
| Static hero object, ships to a browser, never deforms | **Barely** | The GPU triangulates everything anyway. Triangle count, vertex order and UVs matter; edge flow does not. |
| Rigged and animated character | **Critically** | Loops must follow the deformation or joints crease and collapse |
| Blend shapes / facial animation | **Critically** | Poles near expression zones pinch visibly |
| Subdivision surface workflow | **Critically** | Catmull-Clark needs quads |
| Needs clean UV unwrapping | Yes | Seams follow loops; a soup has none to follow |
| 3D printing | Watertight yes, edge flow no | The slicer cares about manifold and closed |
| A human will edit it later | Yes | Editing a soup is slower than rebuilding it |
| Parametric / code-built | **Already handled** | Topology is a property of how you generated it |

**For a static web prop, skip to step 4.** A clean quad mesh buys close to nothing
over an optimised triangle mesh, and the effort is better spent on materials and
lighting.

## Step 2 — why the AI mesh is bad, mechanically

### Field extraction (TRELLIS, Hunyuan3D, Pixal3D, NeRF, SDF)

These do **not** generate a mesh. They generate an implicit field — a signed or
unsigned distance function, an occupancy grid, a voxel volume. Getting a mesh out
means running Marching Cubes or Dual Contouring over it, and **that step knows
nothing about the object.** It places vertices where the isosurface crosses a
grid cell. Consequences, all mechanical:

- **Uniform density everywhere** — same triangle size on a flat panel as on fine
  detail. The clearest tell of an auto-generated mesh.
- **Edges follow the sampling grid, not the form.** No edge flow, because nothing
  in the algorithm has a concept of form.
- **Over-tessellation** — 40,000 to 80,000 triangles where an artist would use 2,000.
- Overlapping faces, and open holes where the field lost confidence.
- TRELLIS 2 specifically converts its decoded open surface to a narrow-band UDF
  and reconstructs by dual contouring, which **closes open boundaries** — a
  topological distortion, not merely a density one.

### Triangle-first generation (MeshGPT, MeshAnything V2, BPT, DeepMesh, FastMesh)

These generate mesh tokens autoregressively and do produce artist-like topology —
but in **triangles**, and rule-based triangle-to-quad conversion afterwards
typically yields poor quads. **QuadGPT** (ICLR 2026) is the first end-to-end
autoregressive quad generator. Research, not a turnkey tool yet.

### Gaussian splats

**No topology at all** — not bad, none. Millions of unstructured oriented
ellipsoids. Nothing to retopologise, rig or edit. Mesh conversion (SuGaR and
similar) is lossy and lands you back in field extraction. Splats are a replay
format; treating them as an asset format is a category error.

## Step 3 — repair, then remesh

**Order matters.** Free automatic remeshers are weakest on exactly the input you
want to give them.

1. **Repair first:** merge by distance, delete loose geometry, recalculate normals
   outward, fill holes, make manifold.
2. **Then remesh.**

| Tool | Cost | Quality | Known weakness |
|---|---|---|---|
| **Manual / RetopoFlow 4** | free / paid | Best edge flow by a wide margin | Slow. That is the cost. |
| Quad Remesher (Exoside) | paid | Very good — the engine behind ZBrush's ZRemesher | Automatic, so it cannot know what deforms |
| QuadriFlow (in Blender) | free | Good on clean input | **Unstable on non-manifold and high-genus models**, where it produces geometric corruption — which is what generated meshes usually are |
| Instant Meshes | free | Minimises local distortion well | Excessive singularity density — many poles |
| Blender voxel remesh | free | Uniform, reliable | Destroys fine detail. Blocking only. |

3. **Transfer the detail:** bake normal, AO, curvature and thickness from the
   dense original onto the clean result. This is what makes low-poly retopology
   worth doing — the detail moves to textures.
4. **Unwrap** on the clean mesh, never on the soup.

## Step 4 — optimise for real time

For a static asset this replaces retopology entirely. Use **meshoptimizer /
gltfpack**:

| Stage | What it does | Why |
|---|---|---|
| Simplification | Reduces triangles via a second index buffer over existing vertices | The main geometry lever |
| **Vertex cache optimisation** | Reorders indices for GPU cache hit rate. Metric is ACMR — worst case 3, optimal approaches 0.5 | Free speed, same geometry |
| Vertex fetch optimisation | Rearranges vertices for memory access | Free speed |
| Quantisation | Reduces attribute precision | Payload and memory |
| **Mesh merging** | Combines meshes to cut draw calls | See below |
| Node pruning | Removes redundant nodes | Load time |

Decoders ship as WASM, which is why meshopt beats Draco for the web — faster
decode at comparable size.

**An empty geometry group is still a draw call.** In one real project 182 groups
existed where 80 were needed; skipping empties took draw calls from 1,104 to 492,
cost nothing and changed nothing on screen.

Measured on that project: 825,570 triangles to **101,098** by dropping
tessellation 10 to 4 segments, for a **0.022 mean pixel difference** — invisible.

## Quick reference: what good topology means

- **Quad** — four-sided face. Catmull-Clark was designed for it; each quad splits
  into four.
- **Edge loop** — continuous ring of edges. Good loops follow the form: around
  limbs, along muscle lines, circling a mouth or eye.
- **Pole** — vertex where valence is not 4. N-pole has 3, E-pole has 5+. At poles
  continuity drops from C2 to C1, which is visible as pinching. On subdivision,
  3-sided poles create high vertex density and 5+ create low density — **the
  density difference is what pinches.**
- **N-gon** — more than four sides. Edge loops cannot pass through one.
- Poles are placed, not eliminated. Keep them away from joints, facial expression
  zones and sharp silhouettes.
- **Manifold** — every edge borders at most two faces. Engine importers reject
  anything else.

## Depth

Handbook sections 02 to 05 — https://claude.ai/code/artifact/0c8e398e-2f10-4a85-89c0-aaf43204103c


---


# Parallax occlusion mapping in three.js

Makes a face look like a photograph set *inside* a slab of resin rather than
printed on it. One flat quad, no vertex moves, silhouette untouched — and the
surface has depth you can see by moving the camera.

## The relief ladder — pick the right rung first

| Technique | Changes silhouette | Survives camera motion | Cost |
|---|---|---|---|
| Normal map | no | Illusion collapses when you move — highlights shift, nothing slides past anything | 1 fetch |
| **Parallax occlusion** | no | **yes — real motion parallax** | 16-22 fetches **per pixel** |
| Displacement | **yes** | yes | Tessellation |

**Use displacement when the silhouette should change** — terrain, rock, cloth.
Parallax has no silhouette, so a strong profile viewed edge-on reveals it as flat.

### Why displacement fails on a precision object

| Approach | What breaks |
|---|---|
| `displacementBias = -scale/2` (centred) | Every face swells by however bright its height map averages, and different packs average differently — parts end up **visibly different sizes** |
| `displacementBias = -scale` (inward) | Outer bound correct, but every part **shrinks**, opening gaps |
| Large `displacementScale` | Past ~4x it **tears the rounded bevel apart** |
| More tessellation | Doesn't help. 10 vs 24 segments measured pixel-identical — the problem is the bias, not the resolution. |

## What POM actually does

A normal map lies about *which way the surface faces*. POM lies about **where to
read the texture**. Per pixel: take the eye-to-pixel direction, walk that ray down
into the height map step by step, stop at the first step below the surface, and
read colour, roughness, normal and AO at **that** point rather than the one
directly underneath.

High parts shift one way as you move, low parts the other. The visual system
reads that as depth because in the real world only depth produces it.

## The five silent failures

Every one compiles cleanly, throws nothing, and renders a wrong image.

### 1. The injection matches nothing

`onBeforeCompile` runs **before** shader chunks are expanded. The source still
reads `#include <map_fragment>`, so a regex rewriting `vMapUv` matches nothing,
the shader compiles fine, and the render is byte-identical with the effect "on".

**Diagnostic:** replace the whole thing with a hardcoded `vec2 pomUv = vMapUv +
vec2(0.15, 0.0);`. If a deliberate 15% UV shift is invisible, the plumbing is
broken, not the maths.

**Fix — this order is not negotiable:**
1. Declarations and the POM function, ahead of `main()`
2. Anything injected against a chunk marker, while the marker still exists
3. **Now** expand the includes yourself against `THREE.ShaderChunk`, looping 4
   passes because chunks include other chunks
4. Rewrite the UV varyings **inside `main()` only** — the declarations sit above
   it and must not be touched

### 2. An early `break` destroys texture sampling

Texture derivatives are only defined when control flow is **uniform across a
quad**. An early-exit march puts neighbouring pixels on different paths, so the
hardware computes a garbage LOD and picks the 1x1 mip — the average colour of the
whole texture. **Every surface renders as one flat colour, no error, no warning.**

**Fix:** fixed iteration count, no `break`, `step()`/`mix()` to stop advancing
once the ray has crossed. It looks wasteful; it is the only correct version.
`textureGrad` would also fix it, but three.js emits GLSL ES 1.00 by default where
that function does not exist.

### 3. A shared `customProgramCacheKey` shares the UNIFORMS

The injected source is textually identical across materials, so one cache key
looks free. three.js then reuses the cached program and **skips
`onBeforeCompile` for every material after the first**, so all of them are driven
by the first material's uniform objects — one depth, one saturation, everywhere.

**Fix:** make the key unique per material. N programs is the correct cost.

### 4. Fading at grazing angles is visible

`V.xy / V.z` diverges as a surface turns edge-on, so the obvious guard is to fade
the effect near grazing. On anything that rotates this is a visible artifact:
depth drains out of a face as it swings to the side and floods back as it swings
forward. A user spotted it unprompted — *"when I turn, the shape becomes flat
again."*

**The principle: a material must not change because the camera moved.**

**Fix:** clamp the denominator — `max(abs(V.z), 0.35)` — plus a hard cap on travel
distance. Bounded at every angle, so nothing needs to fade.

### 5. Zeroing the self-shadow on back-facing surfaces turns metal grey

The shadow term multiplies `diffuseColor`, which attenuates **every light in the
scene** — fill, rim, bounce, environment — not just the key. Setting it to `0.0`
for a face pointing away from the key erases that face's entire diffuse term and
leaves only specular. **A red lava face rendered silver.**

**Fix:** when the light is behind the surface the correct value is **`1.0`**. The
height field casts no shadow from a light that isn't reaching it, and N-dot-L has
already handled the rest.

**Related:** scaling the shadow accumulator by the step count drives it past 1.0
for nearly every pixel, pinning the term at its floor everywhere. Use a small
constant (2.0).

> A self-shadow that is too strong does not read as dark. It reads as *the wrong
> material.*

## Three details that are easy to miss

- **Build the tangent frame from screen-space derivatives** (`dFdx`/`dFdy` of view
  position and UV), not a tangent attribute. No attribute needed and it stays
  correct under any UV layout.
- **Take one linear step back across the crossing.** This is what separates
  occlusion mapping from plain steep parallax, which terraces visibly.
- **Refresh the light direction in VIEW space every frame.** The tangent frame is
  built from view-space derivatives, so the self-shadow ray needs the light in
  view space too — and that changes whenever the camera or object moves.

```js
const d = new THREE.Vector3().copy(sun.position).normalize()
  .transformDirection(camera.matrixWorldInverse)
for (const m of faceMaterials) m.userData.grade?.uSunView?.value.copy(d)
```

## Tuning

| Knob | Range | Note |
|---|---|---|
| Depth (UV units) | 0.02 - 0.12 | Too large and the march lands in dark crevices, losing the surface colour |
| Self-shadow strength | 0.3 - 0.5 | Above ~0.6 it starts eating the albedo |
| March steps | 16 | 32 is visually identical and doubles the texture fetches |
| Shadow steps | 6 | The shadow ray is short |

> **Cost is per PIXEL, not per triangle.** So the biggest performance lever is not
> the mesh — it is `renderer.setPixelRatio()`. Dropping the cap 2.0 to 1.75
> renders 23% fewer pixels and costs almost nothing visually.

## Requirements

- The pack **must** ship a height/displacement map — nothing to march through otherwise.
- Only the colour map gets an sRGB decode. Roughness, normal, AO, height and
  metalness are data.
- All five maps must read the **same** parallaxed coordinate, or the albedo slides
  out from under its own shading.

## Full working implementation

`C:\Users\D1\Downloads\metal-rubics\PARALLAX.md` — complete GLSL, wiring order,
and the sweep tooling.

Handbook section 10 — https://claude.ai/code/artifact/0c8e398e-2f10-4a85-89c0-aaf43204103c


---


# Real-time quality budget

## The four ways to close the gap

The difference between an offline frame and a browser frame is a gap in **light
transport**, not in triangles or textures.

| Move | What it is | Trade |
|---|---|---|
| **Precompute** | Solve the expensive integral once and store it: lightmaps, AO, bent normals, light probes, prefiltered IBL, PRT | Freezes an assumption, usually the lights |
| **Approximate** | Cheap and physically wrong but plausible: SSAO, SSR, SSGI, PCSS, Babylon's voxel IBL shadows, radiance cascades | Screen-space blindness |
| **Capture** | Render offline and replay: turntable frames, Gaussian splats, pixel streaming | Degrees of freedom |
| **Trace** | Real path tracing in the browser, progressively | Only affordable when the camera is still |

### What each bake freezes

| Bake | Light may move | Mesh may deform |
|---|---|---|
| Lightmap (irradiance) | no | no |
| **AO / bent normal / curvature** | **yes** — it is geometry, not lighting | no |
| Light probes, reflection probes | no | yes |
| **Prefiltered IBL (PMREM)** | rotate only | yes |
| PRT — bakes the transfer, not the light | **yes** | no |

**Prefiltered IBL is the highest-return bake and it is already automatic.** Set a
scene environment and three.js does the split-sum for you. A real 32-bit HDRI over
a painted gradient measured **2.7x the light** from identical geometry.

## The hybrid that wins

> You do not choose between quality and interactivity — you **schedule** them.

```
camera moving  -> raster: prefiltered IBL + baked AO + PCSS + SSR, hold 60 fps
camera settles -> freeze, begin accumulating path-traced samples
  ~0.5 s       -> noisy but recognisably the final image
  ~2-5 s       -> indistinguishable from the offline render
camera moves   -> discard the accumulation, back to raster instantly
```

**Nobody judges image quality while they are dragging.** During motion the eye
tracks shape and parallax; the frame that gets judged is the one they stopped on.

Tool: **three-gpu-pathtracer** (gkjohnson) — progressive path tracer on WebGL2
built on three-mesh-bvh. Babylon's IBL Shadows already do a miniature version,
raising shadow persistence when the camera is stationary.

**Limit that shapes all of this:** WebGPU has **no hardware ray tracing** — no
shipped `rayQuery`. Every ray in a browser is traced in software against a BVH you
build yourself, which is why the pattern is progressive accumulation rather than
per-frame tracing.

## Anti-aliasing — it is specular, not geometric

Measured as RMSE against a 4x supersampled reference:

| Configuration | RMSE |
|---|---|
| MSAA 4 | 3.746 |
| MSAA 4 + SMAA | **4.364** |
| MSAA 8, no SMAA | **3.640** |

**SMAA made it 16.5% WORSE** and was removed. An edge detector fails because a
normal map and a parallax march swing the normal wildly *inside a single pixel*,
so a tight highlight lands on some pixels and misses their neighbours.

### Geometric specular AA fixes it at the source

Fold normal-map variance into roughness, widening the highlight until it covers
the pixel footprint — Tokuyoshi/Kaplanyan filtering, injected after
`normal_fragment_maps` and before the lighting reads `roughnessFactor`. Unreal
ships the same idea as "Normal to Roughness".

| Strength | RMSE |
|---|---|
| 0 (off) | 2.741 |
| 0.25 | 2.490 |
| **0.5** | **2.469** |
| 1 | 2.484 |
| 4 | 2.543 |

Clean minimum at 0.5 — **9.9% closer to supersampled truth than off.**

**TAA is not the answer on a moving object.** It needs a static image; on a
spinning textured object it smears the detail without recovering enough edge to
pay for it. MSAA works on coverage rather than the finished image, so it cannot
smear.

## Engines

| Capability | three.js r171+ | Babylon.js 8 | PlayCanvas |
|---|---|---|---|
| Prefiltered IBL | PMREM, automatic | yes | yes |
| Lightmaps | `lightMap` + `uv1` | yes | **bakes at runtime, in-browser** |
| Occlusion from the environment | — | **IBL Shadows (voxel)** | — |
| Path tracing | **three-gpu-pathtracer** | — | — |
| Gaussian splats | via loaders | yes | **first-class** |
| Shader authoring | TSL to WGSL+GLSL | Node Material Editor | Shader chunks |

three.js r171 (Sept 2025) made `WebGPURenderer` production-ready via
`import * as THREE from 'three/webgpu'` with automatic WebGL2 fallback; ~95% of
users get the WebGPU path.

**`ShaderMaterial`, `RawShaderMaterial` and `onBeforeCompile` do NOT work under
`WebGPURenderer`.** Any custom injection has to be rewritten in TSL. Decide this
before committing to the backend.

## Draw calls and payload

**An empty geometry group is still a draw call.** One project had 182 groups where
80 were needed; skipping empties took 1,104 to 492 for free.

**Screen-space AO that builds its own G-buffer re-renders the entire scene** — one
extra draw call per mesh:

| Method | With AO | Without | AO costs |
|---|---|---|---|
| Own G-buffer prepass | 492 | 326 | **166** |
| **Depth texture, normals from depth** | 330 | 326 | **4** |

Pass an existing depth texture and **no** normal texture; the shader then
reconstructs normals from depth, the trick a deferred renderer uses.

### Targets

| Item | Target | Measured on a real hero scene |
|---|---|---|
| Frame time while dragging | under 16.6 ms **on the target device** | not profiled — see warning |
| Transferred payload | under 8 MB | 1.4 MB textures; 10.1 MB self-contained build |
| Texture memory | under 256 MB | 512 WebP x 5 maps |
| Triangles | as few as look identical | 825,570 to **101,098** for a 0.022 mean pixel difference |
| Pixel ratio cap | 1.75 | 23% fewer pixels than 2.0, near-invisible |

Formats: KTX2 with **UASTC for normal maps**, ETC1S for albedo; **meshopt over
Draco** for geometry — faster decode at comparable size.

> **Warning from experience: a headless software rasteriser cannot profile a GPU
> workload.** Under SwiftShader every configuration reported ~5.5 ms/frame whether
> occlusion, parallax, depth of field and 88% of the triangles were on or off. If
> your harness reports identical timings across wildly different configs, it is
> not GPU-bound and the number means nothing.

## Choosing a route

| Shipping | Route | Quality | Interactivity |
|---|---|---|---|
| Hero object, spin only | **Pre-rendered frames** | 100% | one axis |
| Hero object, free camera, fixed lighting | **Splats trained on Cycles renders** | ~95% | full orbit |
| Orbit and inspect, static lights | Baked lightmap + IBL + AO as glTF | 70-85% | full |
| The still frame must be perfect | plus progressive path trace on idle | 100% at rest | full |
| Configurable product | Runtime PBR + IBL, no lightmap on varying parts | ~70% | full + config |
| Max fidelity, cost no object | Pixel streaming (paid, GPU per viewer) | 100% | full |

To train splats on synthetic renders, take camera poses from Blender's
`matrix_world` (SplatWorks, or the Splats extension) — clean renders defeat
structure-from-motion, so COLMAP routinely fails to solve them.

## Verify

Compare the converged frame against the offline reference with **NVIDIA FLIP** —
it pools to a single number, turning "looks close" into pass/fail. Target 0.05 or
below. And check specular crawl by **watching a full spin**, never a still.

## Depth

Handbook sections 14 to 16 — https://claude.ai/code/artifact/0c8e398e-2f10-4a85-89c0-aaf43204103c
---

# Appendix — the dead ends

Half the numbers in any brief are dead ends someone else would otherwise repeat.
These cost real time and **none of them announced itself with an error.** Scan
this list before debugging anything.

## Silent failures — no error, no warning, wrong image

**`RectAreaLight` without `RectAreaLightUniformsLib.init()`**
Every area light renders pure black. No error, no warning, no clue.

**A word boundary inside a JS template literal**
`\b` inside a template literal is **U+0008, the backspace character**, not a regex
word boundary. Every boundary test matched nothing and search quietly fell through
to substring scoring. Escape it as `\\b`.

**A matcap with mirror or glass materials**
A matcap is a lit sphere baked into an image and reflects nothing, so a mirror had
nothing to mirror and transmission nothing to refract. Both rendered as grey
plastic. Build a real PMREM environment first, *then* add materials.

**`EffectComposer` on a transparent canvas**
The composer clears opaque and pasted a black rectangle over the page.
`clearAlpha = 0` plus an RGBA target was not enough. Fixed with a full-bleed canvas
and the scene carrying its own background — which also removed the seam between a
tone-mapped render and a CSS colour, so it was the better answer anyway.

**`onBeforeCompile` before chunk expansion** — see `parallax-occlusion-threejs`,
failure 1. The injection matches nothing and the render is byte-identical with the
effect "on".

## Plausible ideas that were simply wrong

**Transmission for water on a dark stage** — what shows *through* a transmissive
material is the backdrop. On a near-black backdrop, water rendered as a black face.

**A head-on kicker light** — light along the view direction flattens the very
relief it is lighting. Drop it low and side-on so it rakes.

**A faint emissive on one face** — with a 3% gap between parts you look into each
seam and catch the neighbouring part's face, so one emissive material lit up every
seam on all six sides.

**Leaving inner faces textured** — every part carried all six materials, so through
each seam you saw a slice of whichever world was on the far side. Warm lines down
every gap. Fixed with a dedicated body material routed to any face that did not
start on the outside.

**One complete texture tile per sub-part** — nine identical patches of grass reads
as nine coasters glued together. Jittering the UVs fixed the repetition but not the
coasters. **The right answer was UVs across the whole face** — one continuous image
spanning all nine parts, which the gaps happen to cut through. Because UVs are baked
per mesh, the artwork travels with the piece, so a turn tears the image apart and
puts it back, exactly like a real cube's stickers.

**Ranking search by popularity** — searching *water* returned rubber tiles, because
that pack is tagged `waterproof` and is heavily downloaded. Rank by *where* the word
matches: name beats category beats tag by more than any popularity gap can close.

**A wide lens on a small object** — near/far face ratio 1.353, a 35% keystone across
57 mm. It lives in the projection, so no shading or grade can undo it. This was the
single biggest CG tell, and fixing it improved the read more than any material work.

## The debugging lesson worth more than any single fix

Every tile had a pale outline along its lower edges. Five plausible material and
lighting causes were each tested **by rendering them**, and each was wrong: edge
wear, bevel material cut, fill light, hemisphere bounce (luma 113.3 / 113.7 / 114.2
across the whole range), screen-space occlusion.

**The answer was the chamfer radius** — a constant nobody had touched since the
component arrived. The cause is correct physics: any dielectric turns reflective at
a grazing angle, and the chamfer is the part of the surface seen most edge-on.

> **The lesson is the ordering.** Rendering five wrong hypotheses one at a time was
> slower than guessing, and it is the only reason the right answer was found at all.

## Naming what you did not fix

A gap you have named and measured is a decision. A gap you have not is a bug waiting
to be reported by someone else. Real examples left open on that project: one pack's
AO derived from height rather than measured; no floor reflection; no bloom on the
emissive face; textures at 512 (soft under a 1:1 crop); 326 draw calls against a
100-call guideline; faint warm lines still visible in some seams.

---

# Sources and licences

## Assets — both CC0, free for any use, no attribution required

| Source | What |
|---|---|
| **Poly Haven** — polyhaven.com | Materials, HDRIs, models to 8K. 846 in the index. |
| **ambientCG** — ambientcg.com | 2,000+ seamless materials, each with a rendered preview sphere. 2,008 in the index. |

Packs named in this handbook, all ambientCG: `Snow006`, `Ground054`, `Grass001`,
`Lava004`, `Bricks097`, `Ice003`, `Rubber004`.

**One licence that is NOT CC0:** the base component the source project extends comes
from **Originkit** (originkit.dev). Check its terms before making that repository
public or redistributing that file.

## Tools and techniques

| Tool | Use |
|---|---|
| three.js — threejs.org | r171+ made `WebGPURenderer` production-ready; TSL is the official shader layer |
| three-gpu-pathtracer — github.com/gkjohnson/three-gpu-pathtracer | Progressive path tracing on WebGL2, the idle half of the hybrid |
| meshoptimizer / gltfpack — meshoptimizer.org | Simplification, vertex cache/fetch order, quantisation, mesh merging |
| NVIDIA FLIP — github.com/NVlabs/flip | Perceptual difference vs a path-traced reference; pools to one number |
| The Lightmapper — github.com/Naxela/The_Lightmapper | Cycles lightmap bake with automatic UV2 unwrap and denoise |
| Blender-Xatlas | Lightmap-grade UV packing |
| SplatWorks / Splats (Blender) | Fibonacci camera rigs exporting exact poses from `matrix_world` |
| RetopoFlow 4, Quad Remesher, QuadriFlow, Instant Meshes | Retopology, see `mesh-topology-triage` |
| Tokuyoshi & Kaplanyan, *Improved Geometric Specular Antialiasing* (2019) | The specular AA filter |
| QuadGPT — arxiv.org/abs/2509.21420 | First end-to-end autoregressive quad mesh generation |

## Other public Claude skill collections worth knowing

| Collection | Contents | Licence |
|---|---|---|
| [freshtechbro/claudedesignskills](https://github.com/freshtechbro/claudedesignskills) | 27 plugins — three.js, R3F, Babylon, PlayCanvas, Blender pipeline, Spline, Rive, Substance 3D, GSAP | MIT |
| [emalorenzo/three-agent-skills](https://github.com/emalorenzo/three-agent-skills) | Three.js and React Three Fiber practices | MIT |
| [majiayu000/claude-skill-registry](https://github.com/majiayu000/claude-skill-registry) | 3D modeling specialist (topology, UV, retopo) and shader techniques | MIT |
| [Jeffallan/claude-skills](https://github.com/Jeffallan/claude-skills) | Unity, Unreal, ECS, shader programming | MIT |
| [Andrew1326/dominations](https://github.com/Andrew1326/dominations) | Blender `bpy` scripting, bmesh, procedural generation | Apache-2.0 |
| [clawd-maf/cad-agent](https://github.com/clawd-maf/cad-agent) | Parametric CAD, build123d, 3D-printable parts | not stated |
| [mhd347/blender-expert-skill](https://github.com/mhd347/blender-expert-skill) | EEVEE, Cycles, Compositor, Sculpt Mode, Geometry Nodes, PBR texturing | — |

Survey covering eight of them: [Snyk — Top Claude Skills for 3D Modeling, Game Dev and Shader Programming](https://snyk.io/articles/top-claude-skills-3d-modeling-game-dev-shader-programming/).

These cover **tooling**. This handbook covers **judgement** — what number to reach
for and how to know you were right. They compose rather than compete.

---

## The tooling pattern, generalised

Whatever the project, these five tools pay for themselves:

1. **A screenshot harness** gated on a real settle signal, with named scenarios and a
   machine-readable report carrying stats and console errors per scenario.
2. **A sweep tool** that forces a frozen pose and varies exactly one parameter.
3. **A comparison tool** that puts your render beside the source's own render, at two
   angles, and prints delta-hue.
4. **An anti-aliasing check** computing RMSE against a supersampled reference, with
   resolution-dependent passes disabled.
5. **An end-to-end driver** that exercises the interactive path headlessly.
