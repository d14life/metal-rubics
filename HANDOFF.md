# Continuing this project — read this first

See `START-HERE.md` for how to run it and `HOW-IT-WORKS.md` for the plain-language
explanation of the parallax. Paste the prompt at the bottom of this file into a
fresh Claude Code session started in this
repo. Everything above it is context that prompt assumes you have.

---

## What this is

A Rubik's-cube hero that is also **navigation**. Six faces, six pages. Pressing a
square flies the camera into that square and stops, and the tile becomes the
background of the page you land on.

There is **no cut and no second scene**. The destination is the tile itself, so
there is nothing to match and nothing that can mismatch. Two earlier
architectures — a hand-built Sahara, then a generalised "material world" — were
built, measured, and deleted. Both are recorded in `NOTES.md`; do not rebuild
either without reading why they went.

`?world2=1` still builds the separate material world. It works (correlation
0.82–0.98 across five of six faces) and is kept for one reason: a 57 mm square
wearing a 512 px map has a resolution ceiling that staying put cannot raise.

## The rules this repo runs under

They are in `CLAUDE.md` and they are not decoration. Every one of them was
bought with a wasted afternoon.

1. **Write the acceptance ledger before building.** `_gates/LEDGER-*.md` are the
   two most recent. Conditions, not prose.
2. **Never place anything without measuring it first.**
3. **Look at the output.** Render it, open the image, and compare against
   something external. A hero angle hides layout errors.
4. **Re-verify after every change.**
5. **Report only what the evidence supports.** Failures first.

## Things that will bite you

- **Bash heredocs mangle backslashes here.** Use the Write tool for files.
- **A python patch script that fails an assert writes NOTHING.** Grep afterwards
  to confirm the edit landed.
- **Backticks inside a `/* glsl */` template literal terminate the string.**
  This has broken the build twice. Write `LEE`, not the backticked form, inside
  GLSL doc comments.
- **The dev server dies often.** If a harness tool reports numbers identical to
  the previous run, the server is down and you are measuring stale screenshots.
  `cut-check` now deletes its outputs first; other tools may not.
- **Use `127.0.0.1:5177`, never `localhost`.** Vite binds IPv4 only; `localhost`
  resolves to `::1` and gives you a page that loads but silently fails to fetch
  its dynamic imports.
- **Metrics lie in specific ways.** Mean frame brightness is not a smoothness
  metric. A correlation coefficient on a near-black image measures nothing. The
  autocorrelation curve fit is blind to translation and reports a shift as a
  scale error. Every band metric only speaks about its own band.

## The harness

```bash
node tools/cut-check.mjs world=ice tile9=3   # the join, any face, any square
node tools/page-backgrounds.mjs              # all six page backgrounds
node tools/page-bg.mjs sand 4                # one, with scroll parallax A/B
node tools/scroll-parallax.mjs               # does the background actually move
node tools/whole-trip.mjs                    # dive frames, numbered
node tools/drag-cost.mjs                     # frame-time regression
node tools/material-check.mjs --url http://127.0.0.1:5177/
node tools/material-facts.mjs                # refresh pack.json from ambientCG
node tools/acg-sizes.mjs                     # re-harvest the size dataset
```

Start the dev server with the `metal-rubics` preview config on port 5177.

Query params: `?world=grass|lava|snow|ice|sand|brick` `?tile9=0..8` `?cam=hold|back|in`
`?overshoot=` `?plx=` `?pomnear=` `?pomfar=` `?psand=1` `?world2=1` `?freeze=1`
`?scramble=0`. In a world, `U` and `V` mirror the surface live.

## Known open items

- v2 (the path-traced hybrid) picks up one slow frame per drag phase, worst
  96 ms. v1 — the shipping raster path — is clean, 0 of ~300. Not isolated.
- The artifacts in `docs/` are the pre-transition build. `node
  tools/build-artifact.mjs --v2 && node tools/build-pages.mjs` rebuilds them.
- The artifact is 12.5 MB against the handbook's 8 MB target, a stated
  exception. The lever is KTX2 instead of 512 WebP.
- `?cam=back` shows visible tiling: 5.5x the distance is 5.5x the repeats.
- Ice and Lava and Snow have judged sizes, not measured ones — ambientCG records
  none for those categories because those materials are scale-free. They are
  flagged `mmSource: "judged"` in their pack.json.

---

## The prompt

> Continue the Six Worlds Cube in this repo.
>
> Read first, in this order: `HANDOFF.md`, then `NOTES.md` (the measured log —
> long, but every section is a mistake someone already paid for), then
> `CLAUDE.md`. If a `3D-PIPELINE-HANDBOOK.md` is present in the parent folder,
> use its §00 routing table; `render-verification` is not optional.
>
> Start the dev server on port 5177 and confirm it serves on `127.0.0.1`.
>
> **What it does now.** Pressing any square on the cube flies the camera into
> that square and stops there; the tile is then the background of the page, and
> it parallaxes as the page scrolls. There is no cut and no second scene — the
> destination is the tile itself. Verify this before changing anything:
> `node tools/page-backgrounds.mjs` should give you six full-bleed frames, and
> `node tools/scroll-parallax.mjs` should report a mean pixel difference well
> above 3.
>
> **Before you change anything visual**, write an acceptance ledger in `_gates/`
> saying what "done" means as checkable conditions, and record the baseline
> measurements you are going to compare against.
>
> **The discipline that matters most here**: render it, open the image, and look
> at it. Several times in this project every number passed while the picture was
> plainly wrong, and every time the metric was narrow rather than the render
> being fine. If a person tells you it looks wrong and your numbers disagree,
> the numbers are measuring the wrong thing — find out which band, or which
> transform, they are blind to.
>
> Ask me before redesigning anything; fix and verify small things directly.
