# The epoxy-resin look: parallax occlusion mapping in three.js

This is the technique that makes each face look like a photo set *inside* a slab
of resin rather than printed on it. The face is one flat quad. Nothing is
displaced, no vertex moves, the silhouette is untouched — and yet the surface
has depth you can see by moving the camera.

If you only read one section, read [Five silent failures](#five-silent-failures).
Every one of them compiles, runs, throws no error, and produces a wrong image.

---

## What it actually does

A normal map fakes depth by lying about which way the surface faces. It changes
shading only, so the illusion collapses the moment you move — the highlights
shift but nothing slides past anything else.

Parallax occlusion mapping fakes depth by lying about **where to read the
texture**. For each pixel:

1. Take the direction from the eye to that pixel.
2. Walk that ray down into the height map, step by step.
3. Stop at the first step where the ray is below the surface.
4. Read the colour, roughness, normal and AO at **that** point, not the one
   directly underneath.

The result is real motion parallax: high parts shift one way as you move, low
parts shift the other. Your visual system reads that as depth, because in the
real world only depth produces it. That is the whole trick, and it is why it
looks like something suspended in resin.

```
        eye
         \
          \      <- view ray
           \
    ────────x────────   flat quad, uv = baseUv
            \
      ░░░░░░░\░░░░░       height field (imaginary)
      ▓▓▓▓▓▓▓▓X▓▓▓▓▓      <- ray crosses the surface here
                ^
                read the texture at THIS uv instead
```

## Why not just displace the geometry?

On this project, displacement was tried first and is a genuine dead end for any
object whose dimensions must stay exact. A Rubik's cube is exactly that: 26
cubelets that have to be identical or it stops looking assembled.

| approach | what went wrong |
|---|---|
| `displacementBias = -scale/2` (centred) | every face swells outward by however bright its height map averages — and six different packs average differently. Cubelets end up **visibly different sizes**, gaps uneven. |
| `displacementBias = -scale` (inward only) | outer bound is now correct, but every cubelet **shrinks**, opening the gaps instead. |
| large `displacementScale` | past ~4x the displacement **tears the rounded bevel apart**. |
| more tessellation | doesn't help. 10 vs 24 segments measured pixel-identical, because the problem is the bias, not the resolution. |

Parallax has none of these failure modes. It cannot change the silhouette
because it never touches a vertex.

**When displacement IS the right answer:** when the silhouette *should* change —
terrain, a rock, cloth. Parallax has no silhouette, so a strong profile viewed
edge-on reveals it as flat. On a cube you never see a face edge-on, which is
exactly why it works here.

---

## The implementation

Three parts: a GLSL function, an `onBeforeCompile` injection, and one uniform
that must be refreshed every frame.

### 1. The march

```glsl
uniform sampler2D uHeight;
uniform float uPomScale;   // depth, in UV units
uniform float uPomShadow;  // 0..1 self-shadow strength
uniform vec3  uSunView;    // direction TO the key light, VIEW space

#define POM_STEPS 16
#define POM_SHADOW_STEPS 6

vec3 pomSample(vec2 baseUv, vec3 viewPos, vec3 nrm) {
  if (uPomScale <= 0.0) return vec3(baseUv, 1.0);

  // Tangent frame from screen-space derivatives. No tangent attribute needed,
  // and it stays correct under any UV layout.
  vec3 dp1 = dFdx(viewPos);
  vec3 dp2 = dFdy(viewPos);
  vec2 duv1 = dFdx(baseUv);
  vec2 duv2 = dFdy(baseUv);
  vec3 dp2perp = cross(dp2, nrm);
  vec3 dp1perp = cross(nrm, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)));
  mat3 tbn = mat3(T * invmax, B * invmax, nrm);
  mat3 toTangent = transpose(tbn);

  vec3 V = normalize(toTangent * normalize(-viewPos));

  // CLAMP the offset; never FADE the effect. See failure #4.
  float denom = max(abs(V.z), 0.35);
  vec2 dir = V.xy / denom;
  float travel = length(dir) * uPomScale;
  float cap = uPomScale * 2.5;
  if (travel > cap) dir *= cap / travel;

  float layerDepth = 1.0 / float(POM_STEPS);
  vec2 deltaUv = dir * uPomScale * layerDepth;

  float depth = 0.0;
  vec2  uv    = baseUv;
  float h     = 1.0 - texture2D(uHeight, uv).r;  // packs ship white = high
  float prevDepth = 0.0, prevH = h;
  vec2  prevUv    = uv;

  // FIXED count, NO break. See failure #2 — this is not an optimisation
  // choice, it is the only version that samples correctly.
  for (int i = 0; i < POM_STEPS; i++) {
    float going = 1.0 - step(h, depth);   // 1 while still above the surface
    prevDepth = mix(prevDepth, depth, going);
    prevH     = mix(prevH, h, going);
    prevUv    = mix(prevUv, uv, going);
    uv        = mix(uv, uv - deltaUv, going);
    depth     = mix(depth, depth + layerDepth, going);
    h         = mix(h, 1.0 - texture2D(uHeight, uv).r, going);
  }

  // One linear step back across the crossing. This is what separates
  // OCCLUSION mapping from plain steep parallax, which terraces visibly.
  float after  = h - depth;
  float before = prevH - prevDepth;
  float w = clamp(after / (after - before + 1e-5), 0.0, 1.0);
  vec2  hitUv    = mix(uv, prevUv, w);
  float hitDepth = mix(depth, prevDepth, w);

  // --- self-shadow: march a second ray towards the light -------------------
  float shadow = 1.0;
  if (uPomShadow > 0.0) {
    vec3 L = normalize(toTangent * uSunView);

    // Light is behind the surface: there is NO self-shadow to compute.
    // Returning 0.0 here is failure #5 and it is catastrophic.
    if (L.z <= 0.05) {
      shadow = 1.0;
    } else {
      vec2 sDir = L.xy / max(L.z, 0.35);
      float sTravel = length(sDir) * uPomScale;
      float sCap = uPomScale * 2.5;
      if (sTravel > sCap) sDir *= sCap / sTravel;

      float sStep  = hitDepth / float(POM_SHADOW_STEPS);
      vec2  sDelta = sDir * uPomScale / float(POM_SHADOW_STEPS);
      vec2  sUv    = hitUv;
      float sDepth = hitDepth;
      float blocked = 0.0;

      for (int i = 0; i < POM_SHADOW_STEPS; i++) {
        sUv   += sDelta;
        sDepth -= sStep;
        float sH = 1.0 - texture2D(uHeight, sUv).r;
        blocked = max(blocked, (sDepth - sH) * 2.0);   // 2.0, NOT the step count
      }
      shadow = 1.0 - clamp(blocked, 0.0, 1.0) * uPomShadow;
    }
  }

  return vec3(hitUv, shadow);
}
```

### 2. Wiring it into a stock three.js material

`MeshPhysicalMaterial` already samples five maps. All of them must read the
**same** parallaxed coordinate, or the albedo slides out from under its own
shading. Varyings are read-only, so the references inside `main()` get
rewritten.

**The order of these four steps is not negotiable.**

```js
material.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, uniforms)

  // 1. Declarations + the function, ahead of main().
  shader.fragmentShader = shader.fragmentShader.replace(
    "void main() {",
    `uniform float uSat; uniform float uGain; uniform float uContrast;
     ${POM_GLSL}
     void main() {`
  )

  // 2. Anything injected against a CHUNK MARKER must go in now, while the
  //    marker still exists.
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    `#include <map_fragment>
     { diffuseColor.rgb *= pomShade; }`
  )

  // 3. NOW expand the includes. See failure #1.
  shader.fragmentShader = expandChunks(shader.fragmentShader)

  // 4. Rewrite the UV varyings, INSIDE main() only — the declarations sit
  //    above it and must not be touched.
  const at = shader.fragmentShader.indexOf("void main() {")
  const head = shader.fragmentShader.slice(0, at)
  const body = shader.fragmentShader
    .slice(at + "void main() {".length)
    .replace(/\bv(Map|NormalMap|RoughnessMap|MetalnessMap|AoMap|EmissiveMap)Uv\b/g, "pomUv")

  shader.fragmentShader =
    head +
    `void main() {
       vec3  pomHit   = pomSample(vMapUv, -vViewPosition, normalize(vNormal));
       vec2  pomUv    = pomHit.xy;
       float pomShade = pomHit.z;
     ` + body
}

// UNIQUE per material — see failure #3.
material.customProgramCacheKey = () => `pom-${packName}`
```

`expandChunks` resolves `#include <name>` against `THREE.ShaderChunk`, looping
because chunks include other chunks:

```js
function expandChunks(src) {
  let out = src
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(/^[ \t]*#include +<([\w\d_]+)>/gm, (m, name) =>
      THREE.ShaderChunk[name] ?? m)
    if (next === out) break
    out = next
  }
  return out
}
```

### 3. The uniform that must be refreshed every frame

The self-shadow marches toward the light, and the tangent frame is built from
**view-space** derivatives — so the light has to arrive in view space too. That
changes whenever the camera or the object moves.

```js
// immediately before the draw call
const d = new THREE.Vector3()
  .copy(sun.position).normalize()
  .transformDirection(camera.matrixWorldInverse)
for (const m of faceMaterials) m.userData.grade?.uSunView?.value.copy(d)
```

---

## Five silent failures

Every one of these compiles cleanly, throws nothing, and renders a wrong image.
Together they cost most of a day.

### 1. `onBeforeCompile` runs BEFORE chunks are expanded

The shader still reads `#include <map_fragment>`. The string `vMapUv` does not
occur anywhere in it. So a regex rewriting the varyings **matches nothing**, the
shader compiles fine, `pomUv` sits unused, and the render is byte-identical with
the effect "on".

> **How it was found:** replacing the whole thing with a hardcoded
> `vec2 pomUv = vMapUv + vec2(0.15, 0.0);` also changed nothing. Two renders
> came back identical to three decimal places. If a deliberate 15% UV shift is
> invisible, the plumbing is broken, not the maths.

**Fix:** call `expandChunks()` before rewriting anything.

### 2. An early `break` in the march destroys texture sampling

Texture derivatives are only defined when control flow is **uniform across a
quad**. An early-exit march puts neighbouring pixels on different paths, so the
hardware gets garbage derivatives, computes a garbage LOD, and picks the 1×1
mip — which is the average colour of the whole texture.

**Every face renders as one flat colour. No error, no warning.**

**Fix:** fixed iteration count, no `break`, `step()`/`mix()` to stop advancing
once the ray has crossed. It looks wasteful; it is the only correct version.

> `textureGrad` would also fix it, but three.js emits **GLSL ES 1.00** by
> default, where that function does not exist. Don't count on it.

### 3. A shared `customProgramCacheKey` shares the UNIFORMS

The injected source is textually identical across materials, so one cache key
looks free. It is a trap: three.js reuses the cached program and **skips
`onBeforeCompile` for every material after the first**, so all of them end up
driven by the first material's uniform objects — one depth, one saturation,
applied everywhere.

**Fix:** make the key unique per material. N programs is the correct cost.

### 4. Fading at grazing angles is visible

`V.xy / V.z` diverges as a surface turns edge-on, so the obvious guard is to
fade the effect out near grazing. On anything that rotates, this is a
**visible artifact**: depth drains out of a face as it swings to the side and
floods back as it swings forward.

> A user spotted this immediately, unprompted: *"when I turn, the shape becomes
> flat again."* They were right. **A material must not change because the camera
> moved.**

**Fix:** clamp the denominator — `max(abs(V.z), 0.35)` — plus a hard cap on
travel distance. Bounded at every angle, so nothing needs to fade.

### 5. Zeroing the self-shadow on back-facing surfaces turns metal grey

The shadow term multiplies `diffuseColor`, which attenuates **every light in the
scene** — fill, rim, bounce, environment — not just the key. Setting it to `0.0`
for a face pointing away from the key erases that face's entire diffuse term and
leaves only the specular.

**A red lava face rendered silver.** A self-shadow that is too strong does not
read as dark, it reads as *the wrong material*.

**Fix:** when the light is behind the surface the correct value is **`1.0`**.
The height field casts no shadow from a light that isn't reaching it, and N·L
has already handled the rest.

**Related:** scaling the shadow accumulator by the step count
(`blocked * POM_SHADOW_STEPS`) drives it past 1.0 for nearly every pixel,
pinning the term at its floor everywhere. Use a small constant.

---

## Tuning

| knob | range | notes |
|---|---|---|
| `uPomScale` | 0.02 – 0.12 UV units | depth. Too large and the march lands in dark crevices and the surface loses its colour. |
| `uPomShadow` | 0.3 – 0.5 | above ~0.6 it starts eating the albedo. |
| `POM_STEPS` | 16 | 32 is visually identical here and doubles the texture fetches. |
| `POM_SHADOW_STEPS` | 6 | the shadow ray is short; it needs far fewer. |

**Cost is per pixel, not per triangle.** `POM_STEPS + POM_SHADOW_STEPS` texture
fetches for every covered pixel. That means the single biggest performance lever
is not the mesh — it is `renderer.setPixelRatio()`. Dropping the cap from 2.0 to
1.75 renders 23% fewer pixels and costs almost nothing visually.

## What the packs must ship

A height/displacement map. Without one there is nothing to march through.

In this project the baker also **always** writes a metalness map — the real one
for conductors, a black one for dielectrics — so the map decides rather than the
caller guessing. Skipping that is why a gold pack once rendered as flat cream
paint: a dielectric cannot reflect an environment the way a conductor does.

Colour space is the silent killer: **only** the colour map gets an sRGB decode.
Roughness, normal, AO, height and metalness are data. A colour profile on a
roughness map is a silent corruption of its values.

---

## How to verify any of this

Do not trust a change you have not photographed. The harness in `tools/` exists
because four separate measurements in this project turned out to be measuring
something other than what they claimed:

- `freeze` did not stop the UV drift, so "identical" frames differed by where
  the water had flowed to
- the CSS film grain is a fixed pixel size and does not scale with
  `deviceScaleFactor`, so a 4× reference downsamples it away
- GTAO denoises with a pixel-space radius and bokeh blurs by a screen-space
  fraction — neither is resolution-independent, so a 4× render is not a
  supersample of a 2× render
- counting "hard edges" in the final image measures brick and sand texture, not
  aliasing

```bash
node tools/sweep.mjs pom 0,1,2 --crop 0.3    # one parameter, fixed pose, side by side
node tools/shoot.mjs frozen                  # the shipping frame
node tools/aa-check.mjs                      # RMSE against a 4x supersampled reference
```

`tools/sweep.mjs` forces `freeze=1` for exactly this reason. A sweep where the
frames differ by pose rather than by the parameter is worse than no sweep,
because it looks like evidence.
