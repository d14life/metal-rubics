# The prompt

Copy everything between the lines into Claude Code. It is self-contained — it
does not need this repo, the other docs, or any explanation from you.

---

Build me a three.js material that makes a flat surface look like a photograph
set inside a slab of clear resin — real depth you can see by moving the camera,
on geometry that never changes shape. The technique is parallax occlusion
mapping with self-shadowing. Apply it to: **[DESCRIBE YOUR OBJECT — e.g. "a
rotating cube, one material per face", "a wall", "a floor"]**.

Use free CC0 PBR materials from Poly Haven (`https://api.polyhaven.com/assets?type=textures`,
then `/files/<id>` for per-map 1k JPG URLs) or ambientCG
(`https://ambientcg.com/api/v2/full_json?type=Material&include=displayData,previewData,imageData,tagData`,
one zip per pack). Both libraries render a preview image for every material —
show me those previews and let me choose before anything goes on the object. I
do not want you picking materials for me.

## What each pack must give you

`color`, `roughness`, `normal` (GL convention), `height`/displacement, and
`ambient-occlusion`. Bake them to 1024 WebP.

Two rules that are silent when broken:

- **Only `color` gets an sRGB decode.** Roughness, normal, AO, height and
  metalness are DATA. A colour profile on a roughness map corrupts its values
  with no error.
- **Always write a metalness map**, even when a pack ships none — a black one
  for dielectrics, the real one for conductors. Then bind it unconditionally and
  let the map decide. Skip this and a gold pack renders as flat cream paint,
  because a dielectric cannot reflect an environment the way a conductor does.
  Note `metalness` and `roughness` MULTIPLY their maps, so any scalar below 1
  mutes a real metal.

## Do not use vertex displacement

If the object's dimensions must stay exact, displacement is a dead end and I
have already proven it three ways: centred bias makes each face swell by however
bright its height map averages (so parts end up different sizes), inward-only
bias shrinks them and opens the gaps, and past ~4x it tears rounded bevels
apart. More tessellation does not help — the problem is the bias, not the
resolution. Parallax cannot change the silhouette because it never touches a
vertex. That is the whole reason to use it.

## The shader

```glsl
uniform sampler2D uHeight;
uniform float uPomScale;   // depth in UV units, 0.02-0.12
uniform float uPomShadow;  // 0.3-0.5
uniform vec3  uSunView;    // direction TO the key light, VIEW space

#define POM_STEPS 16
#define POM_SHADOW_STEPS 6

vec3 pomSample(vec2 baseUv, vec3 viewPos, vec3 nrm) {
  if (uPomScale <= 0.0) return vec3(baseUv, 1.0);

  // Tangent frame from screen-space derivatives — no tangent attribute needed.
  vec3 dp1 = dFdx(viewPos), dp2 = dFdy(viewPos);
  vec2 duv1 = dFdx(baseUv), duv2 = dFdy(baseUv);
  vec3 dp2perp = cross(dp2, nrm), dp1perp = cross(nrm, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)));
  mat3 tbn = mat3(T * invmax, B * invmax, nrm);
  mat3 toTangent = transpose(tbn);

  vec3 V = normalize(toTangent * normalize(-viewPos));

  // CLAMP the offset, never FADE the effect. (failure 4)
  float denom = max(abs(V.z), 0.35);
  vec2 dir = V.xy / denom;
  float travel = length(dir) * uPomScale;
  float cap = uPomScale * 2.5;
  if (travel > cap) dir *= cap / travel;

  float layerDepth = 1.0 / float(POM_STEPS);
  vec2 deltaUv = dir * uPomScale * layerDepth;

  float depth = 0.0;
  vec2  uv = baseUv;
  float h  = 1.0 - texture2D(uHeight, uv).r;  // packs ship white = high
  float prevDepth = 0.0, prevH = h;
  vec2  prevUv = uv;

  // FIXED count, NO break. (failure 2)
  for (int i = 0; i < POM_STEPS; i++) {
    float going = 1.0 - step(h, depth);
    prevDepth = mix(prevDepth, depth, going);
    prevH     = mix(prevH, h, going);
    prevUv    = mix(prevUv, uv, going);
    uv        = mix(uv, uv - deltaUv, going);
    depth     = mix(depth, depth + layerDepth, going);
    h         = mix(h, 1.0 - texture2D(uHeight, uv).r, going);
  }

  // Linear step back across the crossing — this is what separates OCCLUSION
  // mapping from steep parallax, which terraces visibly.
  float after = h - depth, before = prevH - prevDepth;
  float w = clamp(after / (after - before + 1e-5), 0.0, 1.0);
  vec2  hitUv    = mix(uv, prevUv, w);
  float hitDepth = mix(depth, prevDepth, w);

  // Self-shadow: second ray toward the light. This is what gives the depth
  // WEIGHT — parallax alone leaves every crevice as bright as every ridge.
  float shadow = 1.0;
  if (uPomShadow > 0.0) {
    vec3 L = normalize(toTangent * uSunView);
    if (L.z <= 0.05) {
      shadow = 1.0;               // light is behind the surface (failure 5)
    } else {
      vec2 sDir = L.xy / max(L.z, 0.35);
      float sTravel = length(sDir) * uPomScale, sCap = uPomScale * 2.5;
      if (sTravel > sCap) sDir *= sCap / sTravel;
      float sStep  = hitDepth / float(POM_SHADOW_STEPS);
      vec2  sDelta = sDir * uPomScale / float(POM_SHADOW_STEPS);
      vec2  sUv = hitUv;
      float sDepth = hitDepth, blocked = 0.0;
      for (int i = 0; i < POM_SHADOW_STEPS; i++) {
        sUv += sDelta;
        sDepth -= sStep;
        float sH = 1.0 - texture2D(uHeight, sUv).r;
        blocked = max(blocked, (sDepth - sH) * 2.0);  // 2.0, NOT the step count
      }
      shadow = 1.0 - clamp(blocked, 0.0, 1.0) * uPomShadow;
    }
  }
  return vec3(hitUv, shadow);
}
```

## Wiring it into MeshPhysicalMaterial

Every map must read the SAME parallaxed UV or the albedo slides out from under
its own shading. **These four steps must happen in this order:**

```js
material.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, uniforms)

  // 1. Declarations + the function, before main()
  shader.fragmentShader = shader.fragmentShader.replace(
    "void main() {", `${POM_GLSL}\nvoid main() {`)

  // 2. Anything anchored to a CHUNK MARKER goes in NOW, while it still exists
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    `#include <map_fragment>\n{ diffuseColor.rgb *= pomShade; }`)

  // 3. NOW expand includes (failure 1)
  shader.fragmentShader = expandChunks(shader.fragmentShader)

  // 4. Rewrite UV varyings INSIDE main() only — declarations sit above it
  const at = shader.fragmentShader.indexOf("void main() {")
  const head = shader.fragmentShader.slice(0, at)
  const body = shader.fragmentShader.slice(at + 13)
    .replace(/\bv(Map|NormalMap|RoughnessMap|MetalnessMap|AoMap|EmissiveMap)Uv\b/g, "pomUv")

  shader.fragmentShader = head + `void main() {
    vec3  pomHit   = pomSample(vMapUv, -vViewPosition, normalize(vNormal));
    vec2  pomUv    = pomHit.xy;
    float pomShade = pomHit.z;
  ` + body
}

material.customProgramCacheKey = () => `pom-${uniqueNamePerMaterial}`  // failure 3

function expandChunks(src) {
  let out = src
  for (let p = 0; p < 4; p++) {
    const next = out.replace(/^[ \t]*#include +<([\w\d_]+)>/gm,
      (m, n) => THREE.ShaderChunk[n] ?? m)
    if (next === out) break
    out = next
  }
  return out
}
```

Refresh `uSunView` **every frame**, immediately before the draw — the tangent
frame is built in view space, so the light must arrive in view space too:

```js
const d = new THREE.Vector3().copy(sun.position).normalize()
  .transformDirection(camera.matrixWorldInverse)
for (const m of materials) m.userData.uniforms.uSunView.value.copy(d)
```

## Five failures to avoid by construction

Every one of these compiles cleanly, throws nothing, and renders a wrong image.
Do not rediscover them.

1. **`onBeforeCompile` runs BEFORE chunks expand.** The source still says
   `#include <map_fragment>`; the string `vMapUv` is not in it. A regex
   rewriting varyings matches nothing, the shader compiles, and the render is
   byte-identical with the effect "on". Expand first.
2. **An early `break` in the march destroys texture sampling.** Derivatives are
   only defined under uniform control flow. With a break, the GPU picks the 1×1
   mip and **every surface renders as one flat colour**. Fixed count, `step()`
   and `mix()` to stop advancing. (`textureGrad` would also fix it, but three.js
   emits GLSL ES 1.00 where it does not exist.)
3. **A shared `customProgramCacheKey` shares the UNIFORMS.** three.js reuses the
   program and skips `onBeforeCompile` for every material after the first, so
   all of them run on the first one's values. Unique key per material.
4. **Fading at grazing angles is visible.** On anything that rotates, depth
   drains out of a face as it turns and floods back. A material must not change
   because the camera moved. Clamp the denominator instead.
5. **Zeroing the self-shadow on back-facing surfaces destroys the material.**
   The term multiplies `diffuseColor`, so it attenuates every light — fill, rim,
   bounce, environment — not just the key. A red surface renders SILVER because
   only specular survives. When the light is behind the surface the answer is
   `1.0`; N·L has already handled it.

## Lighting — do not skip this

A specular highlight is the reflection of something *brighter than the surface*.
An 8-bit gradient tops out at white, so it physically cannot produce one.
Measured on my scene, environment only: a painted gradient gave mean luma 16.9,
a real 32-bit HDRI gave **46.1**. Use a real HDRI (Poly Haven has ~989 free,
`https://api.polyhaven.com/assets?type=hdris`), loaded with `RGBELoader` and
prefiltered through `PMREMGenerator`.

Then a full studio rig on top, and **do not omit the fill** — key, rim and
kicker all shape, none of them opens the shadow side, so without a fill every
surface facing away from the key just reads dark:

- **key** — directional, the only light that can cast a shadow
- **fill** — large soft area light opposite the key, low intensity, slightly
  cool. A bounce card, not a second lamp.
- **rim** — separates the silhouette from the background
- **kicker** — grazing, rakes across relief and throws a micro-shadow behind
  every grain. Head-on light flattens the very thing it lights.
- **bounce** — hemisphere tinted with the floor colour. Bounced light carries
  the colour of whatever bounced it.

AgX tone mapping, applied exactly **once**. If you use `EffectComposer`,
`OutputPass` does the tone mapping — do not also add a gamma correction pass or
the grade lands twice.

## Grading the albedo

Do NOT scale `material.color` to brighten a material. That is a multiply: it can
only pull a channel down or push all three into the tone curve's shoulder, and
both roads end in a washed-out, desaturated version of a pack that looked
correct on its own library preview. Grade in the shader instead, in this order —
saturation about luma, then contrast, then exposure — so brightening never costs
hue:

```glsl
float l = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
diffuseColor.rgb = mix(vec3(l), diffuseColor.rgb, uSat);
diffuseColor.rgb = (diffuseColor.rgb - 0.5) * uContrast + 0.5;
diffuseColor.rgb = max(diffuseColor.rgb * uGain, 0.0);
```

## How you must verify

**Never tell me something works without rendering it and looking at the image.**
Build a headless screenshot harness (puppeteer) BEFORE the scene, and gate it on
a real frame counter on `window` — never a fixed sleep, which lies.

Make every effect switchable by query param (`?pom=0`, `?ao=0`, `?fx=0`,
`?freeze=1`) so each can be killed and compared. An effect you cannot turn off
is an effect you cannot judge.

When comparing two frames, freeze **everything** — pose and animation. Four of
my measurements turned out to be measuring the wrong thing: flowing water
between "identical" frames, CSS film grain that does not scale with
`deviceScaleFactor`, post passes with pixel-space radii that differ at 2× and
4×, and texture detail mistaken for edge aliasing. **A number that does not move
when it obviously should is the tell — suspect the measurement before the code.**

Keep a NOTES.md of dead ends as "tried X, failed because Y". The failures are
worth more than the successes.

## Performance

Cost is per pixel, not per triangle: `POM_STEPS + POM_SHADOW_STEPS` texture
fetches for every covered pixel. So the largest lever is
`renderer.setPixelRatio()` — capping at 1.75 instead of 2.0 renders 23% fewer
pixels. Then tessellation, then `POM_STEPS`, then shadow map size.

---

## Tuning, once it runs

| knob | range | what goes wrong outside it |
|---|---|---|
| `uPomScale` | 0.02–0.12 | too large and the march lands in dark crevices; the surface loses its colour |
| `uPomShadow` | 0.3–0.5 | above ~0.6 it starts eating the albedo |
| `POM_STEPS` | 16 | 32 looks identical and doubles the fetches |
| `POM_SHADOW_STEPS` | 6 | the shadow ray is short and needs far fewer |
