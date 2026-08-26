// Is the frame time this harness reports actually a measurement?
//
// The handbook's warning, learned the hard way on this project: if a harness
// reports the same timing across wildly different configurations, it is not
// bound by the thing you are trying to measure and the number means nothing.
// Every drag run here reported a median of 5.5-5.6 ms for v1, for v2, and for
// every phase of both. That is exactly the pattern the warning describes, so
// the median had to be interrogated before it was quoted again.
//
// Part one is a load sweep. Pixel count is the cleanest lever a rasteriser
// cannot ignore: at ten times the pixels a GPU-bound page MUST slow down.
//
// Part two sweeps the pixel-ratio cap, which is the largest lever in the scene
// because parallax costs 16 texture fetches per PIXEL. The build caps at 1.75,
// a number inherited rather than re-measured — and until `?pr=` it could not be
// re-measured, because it was a hard-coded constant.
//
//   node tools/harness-honesty.mjs
import puppeteer from "puppeteer"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"

const b = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

async function frameTime(label, { w, h, dpr, query }) {
  const p = await b.newPage()
  await p.evaluateOnNewDocument(() => {
    window.__fr = []
    let prev = performance.now()
    const t = () => { const n = performance.now(); window.__fr.push(n - prev); prev = n; requestAnimationFrame(t) }
    requestAnimationFrame(t)
  })
  await p.setViewport({ width: w, height: h, deviceScaleFactor: dpr })
  await p.goto(`${BASE}?${query}`, { waitUntil: "networkidle2", timeout: 120000 })
  await p.waitForFunction(() => window.__settled === true, { timeout: 120000 })
    .catch(() => console.log("  ", label, "never settled"))
  // Drag throughout, so the raster path is what is being timed and nothing
  // idles into a cheaper code path halfway through the sample.
  await p.evaluate(() => { window.__fr.length = 0 })
  const cx = w / 2, cy = h * 0.42
  await p.mouse.move(cx, cy)
  await p.mouse.down()
  for (let i = 0; i < 70; i++) {
    await p.mouse.move(cx + Math.sin(i / 6) * (w * 0.14), cy + Math.cos(i / 9) * (h * 0.1))
    await new Promise((r) => setTimeout(r, 16))
  }
  await p.mouse.up()
  const fr = await p.evaluate(() => window.__fr.slice())
  const drawn = await p.evaluate(() => {
    const c = document.querySelector("canvas")
    return c ? { w: c.width, h: c.height } : null
  })
  await p.close()
  const s = [...fr].sort((x, y) => x - y)
  return {
    label,
    px: drawn ? drawn.w * drawn.h : w * h * dpr * dpr,
    median: s[Math.floor(s.length * 0.5)] ?? 0,
    p95: s[Math.floor(s.length * 0.95)] ?? 0,
    n: fr.length,
  }
}

const CASES = [
  ["tiny   500x400  dpr1", { w: 500, h: 400, dpr: 1, query: "fx=0" }],
  ["base  1100x900  dpr1", { w: 1100, h: 900, dpr: 1, query: "fx=0" }],
  ["big   1100x900  dpr2", { w: 1100, h: 900, dpr: 2, query: "fx=0" }],
  ["huge  1600x1200 dpr2", { w: 1600, h: 1200, dpr: 2, query: "fx=0" }],
  ["base, parallax off  ", { w: 1100, h: 900, dpr: 1, query: "fx=0&pom=0" }],
  ["base, 8x tessellated", { w: 1100, h: 900, dpr: 1, query: "fx=0&seg=8" }],
]

console.log("Does the reported frame time respond to load at all?")
console.log("")
console.log("configuration           canvas px   median   p95     frames")
const out = []
for (const [label, cfg] of CASES) {
  const r = await frameTime(label, cfg)
  out.push(r)
  console.log(`${r.label}  ${String((r.px / 1e6).toFixed(2) + "M").padStart(8)}   ` +
    `${r.median.toFixed(1).padStart(5)}   ${r.p95.toFixed(1).padStart(5)}   ${r.n}`)
}

console.log("")
console.log("")
console.log("Pixel-ratio sweep at 1600x1200 dpr2 — the largest lever, measured")
console.log("")
console.log("cap      canvas px   median   p95     frames")
const prOut = []
for (const pr of [2, 1.75, 1.5, 1.25, 1.0]) {
  const r = await frameTime(`pr ${pr}`, { w: 1600, h: 1200, dpr: 2, query: `fx=0&pr=${pr}&pxbudget=0` })
  prOut.push({ pr, ...r })
  console.log(`${String(pr).padEnd(6)} ${String((r.px / 1e6).toFixed(2) + "M").padStart(9)}   ` +
    `${r.median.toFixed(1).padStart(5)}   ${r.p95.toFixed(1).padStart(5)}   ${r.n}`)
}
// ---------------------------------------------------------------------------
// Does the pixel BUDGET hold cost flat as the window grows?
//
// The sweep above is with the budget switched off, which is what shipped until
// now: the ratio was capped and the total was not, so cost tracked the window.
// With the budget on, a bigger window should cost the same and only get
// slightly softer.
console.log("")
console.log("")
console.log("Budget on — cost should stop tracking window size")
console.log("")
console.log("viewport            canvas px   median   p95")
for (const [label, w, h] of [["1100x900  dpr2", 1100, 900], ["1600x1200 dpr2", 1600, 1200], ["1900x1400 dpr2", 1900, 1400]]) {
  const off = await frameTime(label, { w, h, dpr: 2, query: "fx=0&pxbudget=0" })
  const on = await frameTime(label, { w, h, dpr: 2, query: "fx=0" })
  console.log(`${label}  budget off ${String((off.px / 1e6).toFixed(2) + "M").padStart(7)}   ${off.median.toFixed(1).padStart(5)}   ${off.p95.toFixed(1).padStart(5)}`)
  console.log(`${" ".repeat(label.length)}  budget on  ${String((on.px / 1e6).toFixed(2) + "M").padStart(7)}   ${on.median.toFixed(1).padStart(5)}   ${on.p95.toFixed(1).padStart(5)}`)
}

await b.close()

const at = (v) => prOut.find((r) => r.pr === v)
if (at(2) && at(1.75) && at(2).px && at(2).median) {
  console.log("")
  console.log(`1.75 against 2.0: ${(100 * (1 - at(1.75).px / at(2).px)).toFixed(0)}% fewer pixels, ` +
    `${(100 * (1 - at(1.75).median / at(2).median)).toFixed(0)}% less frame time`)
}

// "Did the median move across the whole sweep" is the wrong question: one case
// breaking the floor at the top end makes a flat curve look responsive. The
// question is where the floor ENDS, because every number taken below it is the
// floor and not the render.
const byPx = out.filter((r) => /tiny|base {2}|big|huge/.test(r.label)).sort((a, z) => a.px - z.px)
const floor = Math.min(...byPx.map((r) => r.median))
const bound = byPx.find((r) => r.median > floor * 1.2)
const same = out.filter((r) => r.px === byPx[1].px)
const shaderSpread = Math.max(...same.map((r) => r.median)) - Math.min(...same.map((r) => r.median))

console.log("")
console.log(`floor  ${floor.toFixed(1)} ms  (~${(1000 / floor).toFixed(0)} fps)`)
console.log(`at one fixed pixel count, parallax off and 8x tessellation move the median by ${shaderSpread.toFixed(1)} ms`)
if (bound) {
  console.log(`GPU cost first clears the floor at ${(bound.px / 1e6).toFixed(2)}M pixels (${bound.median.toFixed(1)} ms)`)
  console.log("")
  console.log(`VERDICT: below ${(bound.px / 1e6).toFixed(2)}M pixels this harness is NOT GPU-bound. A median`)
  console.log("         taken there is the floor rather than the render, and two builds")
  console.log("         agreeing on it have not been shown to agree on anything. Compare")
  console.log("         medians at or above that pixel count; below it, only spikes that")
  console.log("         clear the floor carry any signal.")
} else {
  console.log("")
  console.log("VERDICT: nothing in this sweep cleared the floor, so every median here IS the")
  console.log("         floor. Raise the pixel count until one of them moves.")
}
