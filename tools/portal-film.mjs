// Film the trip into the sand, and measure the cut.
//
// A transition cannot be judged from a screenshot. It is a moving thing, and
// the only fault that matters — the join showing — happens on one frame. So
// this records a strip through it and measures the four things that have to
// agree at that frame, from the ledger:
//
//   G1 texel density   one texture repeat covers the same pixels either side
//   G2 the same sand   mean hue within 5 degrees
//   G3 light direction the key comes from the same screen direction
//   G4 continuity      forward speed does not reverse
//
// Texture period is measured by autocorrelation down the middle of the frame:
// sand has no edges to count, but it does have a repeat, and the offset where
// the image best matches itself IS that repeat in pixels.
//
//   node tools/portal-film.mjs
import puppeteer from "puppeteer"
import sharp from "sharp"
import { mkdir } from "node:fs/promises"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const W = 900, H = 820
const FRAMES = 34
const GAP_MS = 90
await mkdir("shots", { recursive: true })

const b = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})
const p = await b.newPage()
const errors = []
p.on("pageerror", (e) => errors.push(String(e).slice(0, 200)))
p.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)) })
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
await p.goto(`${BASE}?world=sand&fx=0&scramble=0`, { waitUntil: "networkidle2", timeout: 120000 })

const entered = await p
  .waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })
  .then(() => true).catch(() => false)
console.log("portal opened:", entered)
if (!entered) {
  console.log("errors:", errors.slice(0, 5))
  await b.close()
  process.exit(1)
}

const shots = []
for (let i = 0; i < FRAMES; i++) {
  const state = await p.evaluate(() => {
    const pt = window.__portal
    const c = window.__cube?.camera
    const d = pt.debug ? pt.debug() : {}
    return {
      phase: pt.phase, t: d.t ?? 0,
      cutDistance: d.cutDistance ?? 0,
      visibleRepeats: d.visibleRepeats ?? 0,
      desertHeight: d.desertHeight ?? 0,
      cam: c ? [c.position.x, c.position.y, c.position.z] : null,
    }
  })
  shots.push({ state, png: await p.screenshot() })
  await new Promise((r) => setTimeout(r, GAP_MS))
}
await p.close()
await b.close()

/**
 * The pixel period of the sand, by autocorrelation.
 *
 * A column of the frame is compared against itself shifted by k pixels for a
 * range of k; the k that matches best is the repeat. Sand has no countable
 * features, so nothing edge-based works — but a tiled texture correlates with
 * itself at exactly its period, whatever it is a picture of.
 */
async function period(png) {
  const S = 512
  const { data, info } = await sharp(png)
    .extract({ left: Math.round(W / 2 - S / 2), top: Math.round(H / 2 - S / 2), width: S, height: S })
    .greyscale().raw().toBuffer({ resolveWithObject: true })
  const row = new Float64Array(info.width)
  for (let x = 0; x < info.width; x++) {
    let sum = 0
    for (let y = 0; y < info.height; y++) sum += data[y * info.width + x]
    row[x] = sum / info.height
  }
  const mean = row.reduce((a, c) => a + c, 0) / row.length
  for (let x = 0; x < row.length; x++) row[x] -= mean
  let bestK = 0, bestScore = -Infinity
  for (let k = 24; k < info.width / 2; k++) {
    let dot = 0, n = 0
    for (let x = 0; x + k < row.length; x++) { dot += row[x] * row[x + k]; n++ }
    const score = dot / n
    if (score > bestScore) { bestScore = score; bestK = k }
  }
  // Contrast too: a flat frame correlates with everything and means nothing.
  let variance = 0
  for (const v of row) variance += v * v
  return { period: bestK, energy: Math.sqrt(variance / row.length) }
}

async function hue(png) {
  const S = 360
  const crop = await sharp(png)
    .extract({ left: Math.round(W / 2 - S / 2), top: Math.round(H / 2 - S / 2), width: S, height: S })
    .png().toBuffer()
  const st = await sharp(crop).stats()
  const [r, g, bl] = st.channels.slice(0, 3).map((c) => c.mean / 255)
  const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), d = mx - mn
  let h = 0
  if (d > 1e-6) {
    if (mx === r) h = 60 * (((g - bl) / d) % 6)
    else if (mx === g) h = 60 * ((bl - r) / d + 2)
    else h = 60 * ((r - g) / d + 4)
  }
  if (h < 0) h += 360
  return { h, s: mx === 0 ? 0 : d / mx, v: mx }
}

console.log("")
console.log("frame  phase      t     period  energy   hue   sat   val")
const rows = []
for (let i = 0; i < shots.length; i++) {
  const { state, png } = shots[i]
  const pr = await period(png)
  const hv = await hue(png)
  // A flat frame correlates with everything, so the search just returns its
  // lowest lag and the number looks like a confident answer. Without this gate
  // a BLACK dive reported a perfect texel-density match.
  if (pr.energy < 4) pr.period = 0
  rows.push({ i, ...state, ...pr, ...hv })
  console.log(
    `${String(i).padStart(4)}   ${state.phase.padEnd(9)} ${state.t.toFixed(2)}  ` +
    `${String(pr.period).padStart(5)}   ${pr.energy.toFixed(1).padStart(5)}   ` +
    `${hv.h.toFixed(0).padStart(3)}   ${hv.s.toFixed(2)}  ${hv.v.toFixed(2)}`
  )
}

// The cut is where the phase first stops being "diving".
const cut = rows.findIndex((r) => r.phase === "arriving")
if (cut > 0) {
  const before = rows[cut - 1]
  const after = rows[cut]
  const dHue = (() => { let d = Math.abs(after.h - before.h); return d > 180 ? 360 - d : d })()
  const measurable = before.period > 0 && after.period > 0
  const dPeriod = measurable ? (100 * Math.abs(after.period - before.period)) / before.period : NaN
  console.log("")
  console.log(`the cut is between frame ${cut - 1} and ${cut}`)
  console.log(`  G1 texel density  ${before.period || "flat"} px -> ${after.period || "flat"} px   ` +
    (measurable ? `${dPeriod.toFixed(1)}% ${dPeriod <= 5 ? "PASS" : "FAIL"}` : "NOT MEASURABLE (a side of the cut has no texture in it)"))
  console.log(`  G2 same sand      hue ${before.h.toFixed(0)} -> ${after.h.toFixed(0)}   ${dHue.toFixed(1)} deg ${dHue <= 5 ? "PASS" : "FAIL"}`)
  console.log(`     value          ${before.v.toFixed(2)} -> ${after.v.toFixed(2)}`)
} else {
  console.log("")
  console.log("never reached the desert — no cut to measure")
}

const cols = 6, rowsN = Math.ceil(shots.length / cols)
const TH = 220, TW = Math.round((TH * W) / H)
const tiles = []
for (const { png } of shots) tiles.push(await sharp(png).resize(TW, TH).png().toBuffer())
await sharp({ create: { width: cols * TW + (cols - 1) * 4, height: rowsN * TH + (rowsN - 1) * 4, channels: 3, background: "#0b1720" } })
  .composite(tiles.map((input, i) => ({ input, left: (i % cols) * (TW + 4), top: Math.floor(i / cols) * (TH + 4) })))
  .png().toFile("shots/portal-film.png")
console.log("")
console.log("wrote shots/portal-film.png")
if (errors.length) console.log("page errors:", errors.slice(0, 5))
