// Does the raster pixel budget actually buy frame time?
//
// The first attempt measured budget-off and budget-on in separate blocks minutes
// apart, and this machine's ambient load has been observed to swing the same
// configuration by 2x. A difference measured that way is indistinguishable from
// drift, so it is not a measurement.
//
// This interleaves them — off, on, off, on, off, on — so any drift lands on both
// arms equally, and reports the PAIRED difference. Same window, same drag, one
// variable: `?pxbudget=0`.
//
//   node tools/budget-ab.mjs
//   node tools/budget-ab.mjs 1600 1200
import puppeteer from "puppeteer"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const W = Number(process.argv[2] ?? 1900)
const H = Number(process.argv[3] ?? 1400)
const ROUNDS = 3

const b = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

async function run(query) {
  const p = await b.newPage()
  await p.evaluateOnNewDocument(() => {
    window.__fr = []
    let prev = performance.now()
    const t = () => { const n = performance.now(); window.__fr.push(n - prev); prev = n; requestAnimationFrame(t) }
    requestAnimationFrame(t)
  })
  await p.setViewport({ width: W, height: H, deviceScaleFactor: 2 })
  await p.goto(`${BASE}?${query}`, { waitUntil: "networkidle2", timeout: 120000 })
  await p.waitForFunction(() => window.__settled === true, { timeout: 120000 }).catch(() => {})
  await p.evaluate(() => { window.__fr.length = 0 })
  const cx = W / 2, cy = H * 0.42
  await p.mouse.move(cx, cy)
  await p.mouse.down()
  for (let i = 0; i < 60; i++) {
    await p.mouse.move(cx + Math.sin(i / 6) * (W * 0.14), cy + Math.cos(i / 9) * (H * 0.1))
    await new Promise((r) => setTimeout(r, 16))
  }
  await p.mouse.up()
  const fr = await p.evaluate(() => window.__fr.slice())
  const px = await p.evaluate(() => {
    const c = document.querySelector("canvas")
    return c ? c.width * c.height : 0
  })
  await p.close()
  const s = [...fr].sort((x, y) => x - y)
  return { median: s[Math.floor(s.length * 0.5)] ?? 0, p95: s[Math.floor(s.length * 0.95)] ?? 0, px }
}

console.log(`${W}x${H} at dpr 2, interleaved, ${ROUNDS} rounds`)
console.log("")
console.log("round   budget off              budget on               paired gain")
const gains = []
for (let i = 0; i < ROUNDS; i++) {
  const off = await run("fx=0&pxbudget=0")
  const on = await run("fx=0")
  const gain = off.median ? 100 * (1 - on.median / off.median) : 0
  gains.push(gain)
  console.log(`${String(i + 1).padStart(3)}     ` +
    `${(off.px / 1e6).toFixed(2)}M  ${off.median.toFixed(1).padStart(5)} ms      ` +
    `${(on.px / 1e6).toFixed(2)}M  ${on.median.toFixed(1).padStart(5)} ms      ` +
    `${gain.toFixed(0).padStart(4)}%`)
}
await b.close()

const mean = gains.reduce((a, c) => a + c, 0) / gains.length
const lo = Math.min(...gains), hi = Math.max(...gains)
console.log("")
console.log(`paired gain: mean ${mean.toFixed(0)}%, range ${lo.toFixed(0)}% to ${hi.toFixed(0)}%`)
if (lo > 5) {
  console.log("The budget pays in every round. Keep it.")
} else if (hi < 5) {
  console.log("The budget does NOT pay. It is costing sharpness for nothing — revert it.")
} else {
  console.log("Rounds disagree: the effect is smaller than this machine's noise. Not proven.")
}
