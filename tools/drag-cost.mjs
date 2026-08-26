// What does dragging actually cost, in v1 and in v2?
//
// "It lags" is a real report and a useless number, and this project has been
// burned before by a harness that could not see GPU cost at all. So this drives
// a real pointer drag and records the gap between animation frames FROM INSIDE
// the page — a blocked main thread cannot be timed by the caller blocking on it.
//
// THREE phases, not one. Measuring only the first drag under-measures exactly
// the case that was reported: the expensive work in v2 does not happen WHILE
// dragging, it happens when you let go — and letting go is when a person is
// most likely to grab it again. So:
//
//   drag    the first drag, from a cold raster page
//   release the two seconds after the button comes up, when the rebuild lands
//   regrab  a second drag started once the tracer is already running
//
//   node tools/drag-cost.mjs
import puppeteer from "puppeteer"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"

// Size the canvas so the number is a MEASUREMENT and not a floor.
//
// tools/harness-honesty.mjs sweeps pixel count against reported frame time and
// finds this harness pinned at ~5.6 ms — roughly 178 fps — from 0.31M pixels all
// the way to 3.03M. Ten times the pixels, no response; parallax switched off
// entirely, no response. Below about 3M pixels this page is not GPU-bound at
// all, so a median taken there describes the harness, and two builds "agreeing"
// on it have not been shown to agree on anything.
//
// 1600x1200 at dpr 2 clears the page's own 1.75 pixel-ratio cap to 2800x2100 =
// 5.88M, where GPU cost is unambiguously the thing being timed — and which is
// also the honest case, because a full-window canvas on a large monitor is
// where a viewer actually meets this.
const W = Number(process.env.DRAG_W ?? 1600)
const H = Number(process.env.DRAG_H ?? 1200)
const DPR = Number(process.env.DRAG_DPR ?? 2)

const b = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle","--use-angle=d3d11","--enable-gpu","--no-sandbox"] })

function stats(fr) {
  const sorted = [...fr].sort((x, y) => x - y)
  const pct = (q) => sorted[Math.floor(sorted.length * q)] ?? 0
  return {
    frames: fr.length,
    median: pct(0.5),
    p95: pct(0.95),
    worst: sorted[sorted.length - 1] ?? 0,
    over33: fr.filter((d) => d > 33).length, // dropped below 30 fps
    // WHERE the slow frames are, as a percentage through the phase. "Six slow
    // frames" spread evenly is a different fault from six at the start, and the
    // count alone cannot tell them apart.
    spikes: fr.map((d, i) => [d, Math.round((100 * i) / fr.length)]).filter(([d]) => d > 33)
      .map(([d, at]) => `${at}%:${d.toFixed(0)}ms`),
  }
}

async function measure(url, waitFor, { traced = false } = {}) {
  const p = await b.newPage()
  await p.evaluateOnNewDocument(() => {
    window.__fr = []
    let prev = performance.now()
    const tick = () => { const n = performance.now(); window.__fr.push(n - prev); prev = n; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  await p.setViewport({ width: W, height: H, deviceScaleFactor: DPR })
  await p.goto(url, { waitUntil: "networkidle2", timeout: 120000 })
  await waitFor(p)

  const cx = W / 2, cy = H * 0.42
  // A real drag: press, move across the object, release.
  const drag = async () => {
    await p.mouse.move(cx, cy)
    await p.mouse.down()
    for (let i = 0; i < 60; i++) {
      await p.mouse.move(cx + Math.sin(i / 6) * 160, cy + Math.cos(i / 9) * 90)
      await new Promise((r) => setTimeout(r, 16))
    }
    await p.mouse.up()
  }
  const take = async () => p.evaluate(() => { const f = window.__fr.slice(); window.__fr.length = 0; return f })

  await take()
  await drag()
  const one = stats(await take())

  // The two seconds after release. This is where the rebuild lands, and it is
  // the window the first version of this tool could not see at all.
  await new Promise((r) => setTimeout(r, 2000))
  const rel = stats(await take())

  // Grab it again with the tracer already at work — the actual complaint.
  if (traced) {
    await p.waitForFunction(() => window.__pt && window.__pt.samples > 8, { timeout: 120000, polling: 100 })
      .catch(() => console.log("  never reached 8 samples before the regrab"))
  }
  await take()
  await drag()
  const two = stats(await take())

  const canvasPx = await p.evaluate(() => {
    const c = document.querySelector("canvas")
    return c ? c.width * c.height : 0
  }).catch(() => 0)
  await p.close()
  return { one, rel, two, canvasPx }
}

const v1 = await measure(`${BASE}?fx=0`, (p) => p.waitForFunction(() => window.__settled === true, { timeout: 90000 }).catch(() => {}))
const v2 = await measure(`${BASE}v2.html?fx=0`, (p) =>
  p.waitForFunction(() => window.__pt && window.__pt.samples > 30, { timeout: 300000, polling: 250 }).catch(() => console.log("  v2 never traced")),
  { traced: true })
await b.close()

console.log(`viewport ${W}x${H} dpr ${DPR}  ->  canvas ${(v1.canvasPx / 1e6).toFixed(2)}M pixels` +
  `   (the harness floor sits below ~3M — see tools/harness-honesty.mjs)`)
console.log("                        median   p95    worst   frames >33ms")
for (const [name, r] of [["v1 (raster only)", v1], ["v2 (hybrid)", v2]]) {
  for (const [phase, s] of [["drag", r.one], ["release", r.rel], ["regrab", r.two]]) {
    console.log(`${(name + " " + phase).padEnd(22)} ${s.median.toFixed(1).padStart(6)} ${s.p95.toFixed(1).padStart(6)} ${s.worst.toFixed(1).padStart(7)}   ${s.over33}/${s.frames}` +
      (s.spikes.length ? `   ${s.spikes.slice(0, 8).join(" ")}` : ""))
  }
}
