# Six Worlds Cube

A three.js hero render: a Rubik's-cube-like object whose six faces each carry a
different real PBR material — grass, lava, snow, water, sand, brick — lit by a
32-bit HDRI, with **parallax occlusion mapping** giving each face the look of a
photograph set inside a slab of resin.

## → [PROMPT.md](PROMPT.md) ←

**One prompt. Copy it into Claude Code and you get all of this.** It is
self-contained: the full shader, the wiring order, the five silent failures, the
lighting rig and the verification rules are all inside it. You do not need this
repo or the other files.

Reference, if you want the reasoning behind it:
[PARALLAX.md](PARALLAX.md) (the technique in depth) ·
[NOTES.md](NOTES.md) (every measured number and every dead end).

![The cube](docs/frozen.png)

---

## Run it

```bash
npm install
npm run dev
```

Then `http://127.0.0.1:5177/`. Press **M** to open the material picker.

## What's in the box

### A material picker over 2,854 CC0 materials

![The picker](docs/pick-applied.png)

**846 from [Poly Haven](https://polyhaven.com), 2,008 from
[ambientCG](https://ambientcg.com).** The rule it exists to enforce: *nothing
goes on the object that has not been looked at first.* Every tile is the
library's own rendered preview, so you judge the actual material rather than
somebody's description of it.

Click one and the dev server downloads and bakes it on the spot — about 2.5 s
cold, instant once cached — and it lands on the selected face live, no reload.
**Save six** writes to `src/faceSets.json`, which is what the renderer reads at
startup.

Twelve sliders per face, plus a **light** tab for swapping HDRIs.

### Real HDR lighting

Measured, environment only, with every analytic light off:

| environment | mean luma | stdev |
|---|---|---|
| hand-painted 8-bit gradient | 16.9 | 30.4 |
| `photo_studio_01` HDRI | **46.1** | **50.9** |

![Painted gradient vs real HDRI](docs/light-ab.png)

2.7× the light. A specular highlight is the reflection of something *brighter
than the surface* — an 8-bit gradient tops out at white, so it physically cannot
produce one, and no material setting invents it.

### A full studio rig

| role | why it exists |
|---|---|
| key | the only light that can cast a shadow — area lights can't |
| **fill** | opens the shadow side. Without it every surface facing away from the key reads dark. |
| rim | separates the silhouette from the backdrop |
| kicker | grazing, rakes across relief and throws a micro-shadow behind every grain |
| bounce | hemisphere tinted with the floor colour — the indirect light |

### Parallax depth with self-shadowing

![Parallax depth swept](docs/sweep-pom.png)

*Left: off — a photograph on a flat panel. Right: on — the sand ripples have
parallax and shadows in them, with the silhouette untouched.*

Real surface depth that never moves a vertex, so the object's dimensions stay
exact. Plus a second ray marched toward the key light, so ridges cast shadows
into troughs — a real shadow computed inside the material, on geometry that does
not exist.

### Judge a pack before it goes on

![Pack preview vs our render](docs/pack-vs-render.png)

*Top row: each pack as its library renders it. Bottom: what it became. This
comparison is what caught a whole class of bugs — the packs were always fine.*

## Cost

| | |
|---|---|
| triangles / frame | 101,098 |
| draw calls / frame | 326 |
| texture payload | 6.75 MB (1024 WebP × 6 maps × 6 materials) |
| self-contained build | 10.1 MB, one HTML file, zero external requests |

## The tools

```bash
node tools/catalog.mjs                     # rebuild the 2,854-material index
node tools/hdri.mjs                        # fetch the curated HDR environments
node tools/shoot.mjs frozen grey           # screenshot harness, gated on a real frame counter
node tools/sweep.mjs pom 0,1,2 --crop 0.3  # one parameter, fixed pose, side by side
node tools/compare-packs.mjs               # pack preview vs. our render
node tools/aa-check.mjs                    # RMSE against a 4x supersampled reference
node tools/pick-test.mjs water 3           # drive the picker headless, end to end
node tools/build-artifact.mjs              # bundle to one self-contained HTML file
```

Every effect is switchable so it can be killed and compared:
`?ao=0` `?pom=0` `?dof=0` `?aa=0` `?fx=0` `?hdri=none` `?seg=4` `?ev=0.5`
`?freeze=1` `?face=0..5` `?yaw=45`

## Verification

Two hooks in `.claude/settings.json` enforce the two rules that cost the most
time when broken:

- **PostToolUse** type-checks on every `src/` edit. A change that doesn't
  compile still *looks* fine, because Vite serves the last good module and the
  harness happily photographs a stale frame.
- **Stop** refuses to let work be called done if `src/` is newer than the newest
  file in `shots/` — i.e. if the render on screen predates the change.

## Credits and licensing

Materials are CC0 from [Poly Haven](https://polyhaven.com) and
[ambientCG](https://ambientcg.com) — free for any use, no attribution required,
though both deserve it.

The `MetalRubics` component in `src/components/fx/` originates from
[Originkit](https://www.originkit.dev/components/metal-rubics) and has been
heavily extended here. **Check Originkit's terms before making this repository
public or redistributing that file.** Everything else — the picker, the baker,
the parallax shader, the harness and the docs — is original to this project.
