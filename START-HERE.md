# Start here

## See it working in 10 seconds, with no install

Open **`docs/index.html`** in a browser. Double-click it. That is a fully
self-contained build — every texture is baked into the file. Nothing to install,
no server, no internet.

`docs/v1.html` is the same thing on the plain raster renderer (faster, no path
tracer).

## Run the real project

Needs Node 20+.

```bash
npm install
```

```bash
npm run dev
```

Then open **`http://127.0.0.1:5177`**.

> Use `127.0.0.1`, **never** `localhost`. Vite binds IPv4 only. `localhost`
> resolves to `::1` on most Windows machines and you get a page that loads and
> then silently fails to fetch half of itself.

Drag to turn the cube. **Click any square** to fly into it and land on it.

Useful URL switches: `?world=grass|lava|snow|ice|sand|brick` · `?tile9=0..8`
(which of the nine squares) · `?cam=hold|back|in` · `?freeze=1` · `?scramble=0`
· `?world2=1` (the old separate-scene mode) · `?plx=` (scroll parallax amount)
· `?pomnear=` `?pomfar=` (parallax fade distances).

## Which document to read

| file | what it is |
|---|---|
| **`HOW-IT-WORKS.md`** | Plain language. The parallax, the depth textures, why the second scene was deleted. **Read this first.** |
| `PARALLAX.md` | The same thing with the actual shader code, the five silent failure modes, and how to verify each one. |
| `HANDOFF.md` | How to pick the work up: the harness commands, the open items, the traps. |
| `NOTES.md` | The measured log. Long. Every section is a mistake someone already paid for. |
| `CLAUDE.md` | The working rules the repo runs under. Not decoration. |
| `3D-PIPELINE-HANDBOOK.md` | The general 3D pipeline reference. Its section 00 routing table says which skill to reach for. |
| `_gates/LEDGER-*.md` | Acceptance ledgers — what "done" meant, written before building, with results appended. |

---

# The prompt

Paste everything between the lines into a fresh Claude Code session started in
this folder.

---

Continue the Six Worlds Cube in this repo.

Read first, in this order: `HANDOFF.md`, then `HOW-IT-WORKS.md`, then `NOTES.md`
(the measured log — long, but every section is a mistake someone already paid
for), then `CLAUDE.md`.

Start the dev server with `npm run dev` and confirm it serves on
`http://127.0.0.1:5177` — not `localhost`, which resolves to IPv6 here and gives
you a page that loads but silently fails to fetch its dynamic imports.

**What it does now.** The cube is navigation: six faces, six pages. Pressing any
square flies the camera into that square and stops there. The tile is then the
background of the page, and it slides sideways as the page scrolls. There is no
cut and no second scene — the destination is the tile itself, so there is
nothing to match and nothing that can mismatch. Two earlier architectures (a
hand-built desert, then a generalised "material world") were built, measured and
deleted; both are recorded in `NOTES.md`. Do not rebuild either without reading
why they went.

Verify that before changing anything: `node tools/page-backgrounds.mjs` should
give you six full-bleed frames, and `node tools/scroll-parallax.mjs` should
report a mean pixel difference well above 3.

**Before you change anything visual**, write an acceptance ledger in `_gates/`
saying what "done" means as checkable conditions, and record the baseline
measurements you are going to compare against.

**The discipline that matters most here**: render it, open the image, and look
at it. Several times in this project every number passed while the picture was
plainly wrong, and every time the metric was narrow rather than the render being
fine. A curve fit reported a 36-pixel shift as a 19% scale error because it is
blind to translation. A correlation coefficient on a near-black ice frame
measured nothing. Five tests returned identical numbers because the dev server
had died and they were all re-measuring stale screenshots. If a person tells you
it looks wrong and your numbers disagree, the numbers are measuring the wrong
thing — find out which band, or which transform, they are blind to.

Known open items are listed at the bottom of `HANDOFF.md`. The largest is that
the v2 path-traced renderer picks up one slow frame per drag phase (worst 96 ms)
where v1 has none.

Ask me before redesigning anything; fix and verify small things directly.

---
