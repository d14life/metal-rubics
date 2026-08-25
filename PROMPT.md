# Paste-ready prompts

Copy one of these into Claude Code (or any coding agent) with this repo open.
They are written to be pasted **verbatim** — every constraint in them exists
because getting it wrong cost real debugging time, and it is all documented in
[PARALLAX.md](PARALLAX.md) and [NOTES.md](NOTES.md).

---

## 1. Put the epoxy-depth material into MY project

> I want to add parallax occlusion mapping ("epoxy depth") to a three.js scene,
> using the implementation in `PARALLAX.md` in this repo. Read that file first,
> in full, including the "Five silent failures" section — every one of those
> failures compiles cleanly and renders a wrong image, so I need you to avoid
> them by construction rather than discover them.
>
> My scene: **[describe your object, materials, and whether it rotates]**
>
> Requirements, all of which are non-negotiable:
> - Expand `#include` chunks BEFORE rewriting any UV varying, and inject
>   anything chunk-anchored before that expansion.
> - Fixed step count with no `break` in the march.
> - A UNIQUE `customProgramCacheKey` per material.
> - CLAMP the offset at grazing angles, never fade the effect.
> - When the light is behind the surface, the self-shadow term is `1.0`, not `0.0`.
> - Refresh the view-space light direction every frame.
>
> Before you tell me it works, render it and look at the image. If it rotates,
> render it at three different angles and confirm the depth does not change
> between them.

## 2. Rebuild this whole thing from scratch

> Build a three.js hero render of **[your object]** to the standard described in
> `NOTES.md` and `PARALLAX.md` in this repo. Read both first.
>
> The pipeline I want:
> - CC0 PBR materials from Poly Haven and ambientCG, browsed and chosen by ME
>   before anything is applied — build the picker (`tools/catalog.mjs`,
>   `tools/vite-textures.mjs`, `src/picker/`) so I can see each pack's own
>   library render before it goes on.
> - A real 32-bit HDRI as the primary light (`tools/hdri.mjs`), not a painted
>   gradient. Analytic lights are accents on top of it.
> - A full studio rig: key, FILL, rim, kicker, plus a hemisphere bounce for
>   indirect. Do not skip the fill — without it every shadow side reads dark.
> - Parallax occlusion mapping with self-shadowing for surface depth.
> - AgX tone mapping, applied exactly once.
>
> Verify every claim by rendering a PNG and looking at it. Build the screenshot
> harness first, before the scene. Record every dead end in NOTES.md as
> "tried X, failed because Y" — the failures are worth more than the successes.

## 3. Just change the materials

> Start the dev server and open the material picker:
>
> ```bash
> npm run dev
> ```
>
> Then open `http://127.0.0.1:5177/?pick=1` (or press **M** on the page).
> Search 2,854 CC0 materials, click one, and it bakes and applies live. **Save
> six** writes to `src/faceSets.json`, which is what the renderer reads.
>
> Things worth knowing before you tune:
> - `metal` and `rough` MULTIPLY their maps. Anything below 1 mutes a real
>   metal — this is why gold can render as flat cream paint.
> - `sat` / `gain` / `contrast` are graded in-shader, saturation first, so
>   brightening never costs hue. Do NOT reach for `material.color`; that is a
>   multiply and it can only wash a pack out.
> - Picking a pack resets the grade to neutral, so a material always arrives
>   looking like its own library preview.
> - Real-world size matters. A pack shot at 2 m needs the tiling slider up, or
>   one tile shows too small a crop to read as anything.

## 4. Make it faster

> Read the "Cost" section of `NOTES.md` first — it records what has already been
> cut and what each cut was measured to be worth.
>
> Then, in this order:
> 1. `renderer.setPixelRatio()` — parallax cost scales directly with pixel
>    count, so this is the single largest lever.
> 2. Tessellation. Displacement is off, so segments only smooth the chamfer.
> 3. `POM_STEPS`.
> 4. Shadow map size.
> 5. Whether GTAO is earning its place (measured here at 0.53 mean pixel
>    difference for a third of all draw calls).
>
> **Do not trust `tools/perf.mjs`.** It reports ~5.5 ms/frame for every
> configuration because headless SwiftShader is not GPU-bound. Frame rate on
> this project has to be judged on real hardware by a human.

---

## The house rules

These apply to any work in this repo. They are here because each one was learned
by getting it wrong.

**Verify by looking.** Never call an image, mesh or render done without viewing
it. A screenshot harness that gates on a real frame counter — never a fixed
sleep, which lies.

**Make every effect switchable.** `?ao=0`, `?pom=0`, `?dof=0`, `?aa=0`,
`?fx=0`, `?hdri=none`. An effect you cannot kill is an effect you cannot judge.

**Freeze everything before comparing two frames.** Pose *and* animation.
`tools/sweep.mjs` forces `freeze=1` because a sweep published without it turned
out to be comparing rotations, not settings.

**Suspect the measurement before the code.** Four separate measurements in this
project were measuring something other than what they claimed — flowing water,
CSS film grain, resolution-dependent post passes, and texture detail mistaken
for aliasing. A number that does not move when it obviously should is the tell.

**Record the dead ends.** Half the numbers in any brief are dead ends someone
else would otherwise repeat. `NOTES.md` is mostly failures, on purpose.
