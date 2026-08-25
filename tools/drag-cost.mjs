// What does dragging actually cost, in v1 and in v2?
//
// "It lags" is a real report and a useless number, and this project has been
// burned before by a harness that could not see GPU cost at all. So this drives
// a real pointer drag and records the gap between animation frames FROM INSIDE
// the page — a blocked main thread cannot be timed by the caller blocking on it.
//
//   node tools/drag-cost.mjs
import puppeteer from "puppeteer"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const W = 1100, H = 900

const b = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle","--use-angle=d3d11","--enable-gpu","--no-sandbox"] })

async function measure(url, waitFor) {
  const p = await b.newPage()
  await p.evaluateOnNewDocument(() => {
    window.__fr = []
    let prev = performance.now()
    const tick = () => { const n = performance.now(); window.__fr.push(n - prev); prev = n; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
  await p.goto(url, { waitUntil: "networkidle2", timeout: 120000 })
  await waitFor(p)
  await p.evaluate(() => { window.__fr.length = 0 })

  // A real drag: press, move across the object, release.
  const cx = W / 2, cy = H * 0.42
  await p.mouse.move(cx, cy)
  await p.mouse.down()
  for (let i = 0; i < 60; i++) {
    await p.mouse.move(cx + Math.sin(i / 6) * 160, cy + Math.cos(i / 9) * 90)
    await new Promise((r) => setTimeout(r, 16))
  }
  await p.mouse.up()

  const fr = await p.evaluate(() => window.__fr.slice())
  await p.close()
  const sorted = [...fr].sort((x, y) => x - y)
  const pct = (q) => sorted[Math.floor(sorted.length * q)] ?? 0
  return {
    frames: fr.length,
    median: pct(0.5),
    p95: pct(0.95),
    worst: sorted[sorted.length - 1] ?? 0,
    over33: fr.filter((d) => d > 33).length, // dropped below 30 fps
  }
}

const v1 = await measure(`${BASE}?fx=0`, (p) => p.waitForFunction(() => window.__settled === true, { timeout: 90000 }).catch(() => {}))
const v2 = await measure(`${BASE}v2.html?fx=0`, (p) =>
  p.waitForFunction(() => window.__pt && window.__pt.samples > 30, { timeout: 300000, polling: 250 }).catch(() => console.log("  v2 never traced")))
await b.close()

console.log("while dragging          median   p95    worst   frames >33ms")
for (const [name, r] of [["v1 (raster only)", v1], ["v2 (hybrid)", v2]]) {
  console.log(`${name.padEnd(22)} ${r.median.toFixed(1).padStart(6)} ${r.p95.toFixed(1).padStart(6)} ${r.worst.toFixed(1).padStart(7)}   ${r.over33}/${r.frames}`)
}
