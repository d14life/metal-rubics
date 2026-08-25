// Measure frame time, and measure it per effect.
//
// This is the check that was missing. Everything else here was verified through
// headless SwiftShader, which is a CPU rasteriser: a fine correctness harness
// and a useless proxy for absolute speed. It is still a valid RELATIVE test —
// if a pass costs 40% of the frame under SwiftShader it is expensive on a GPU
// too — so this reports shares of the frame rather than pretending to predict
// anyone's FPS.
//
//   node tools/perf.mjs
//   node tools/perf.mjs --frames 90

import puppeteer from "puppeteer"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5188/"
const argOf = (n, d) => {
  const i = process.argv.indexOf(n)
  return i > -1 ? Number(process.argv[i + 1]) : d
}
const FRAMES = argOf("--frames", 60)

// Each row switches ONE thing off against the baseline, so the difference is
// that thing's cost and nothing else.
const CASES = [
  ["baseline", ""],
  ["no GTAO", "&ao=0"],
  ["no depth of field", "&dof=0"],
  ["no parallax (POM)", "&pom=0"],
  ["segments 4 (was 10)", "&seg=4"],
  ["all four off", "&ao=0&dof=0&pom=0&seg=4"],
  // Baseline again, LAST. If the two baselines disagree the run is noise and
  // every per-effect number in it is worthless — this machine is also serving
  // the dev server, and SwiftShader is CPU-bound.
  ["baseline (repeat)", ""],
]

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})

const results = []
for (const [name, extra] of CASES) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1000, height: 1000, deviceScaleFactor: 1 })
  await page.goto(`${BASE}?scramble=0&fx=0${extra}`, { waitUntil: "networkidle2", timeout: 60000 })
  // Let it get past the rest-and-rise easing and any shader compilation before
  // timing anything, or the first frames dominate the average.
  await page.waitForFunction(() => (window.__frames || 0) > 150, { timeout: 120000 }).catch(() => {})

  const ms = await page.evaluate(async (n) => {
    const start = performance.now()
    const from = window.__frames || 0
    await new Promise((resolve) => {
      const tick = () => ((window.__frames || 0) - from >= n ? resolve() : requestAnimationFrame(tick))
      tick()
    })
    return (performance.now() - start) / n
  }, FRAMES)

  const stats = await page.evaluate(() => window.__render)
  results.push({ name, ms, tris: stats?.triangles ?? 0, calls: stats?.calls ?? 0 })
  await page.close()
}
await browser.close()

const base = results[0].ms
console.log(`\n${FRAMES} frames each, 1000x1000, SwiftShader (relative cost only)\n`)
console.log("effect".padEnd(22) + "ms/frame".padStart(10) + "vs base".padStart(11) + "triangles".padStart(12) + "calls".padStart(8))
for (const r of results) {
  const delta = r === results[0] ? "" : `${(((r.ms - base) / base) * 100).toFixed(0)}%`
  console.log(
    r.name.padEnd(22) +
      r.ms.toFixed(1).padStart(10) +
      delta.padStart(11) +
      r.tris.toLocaleString().padStart(12) +
      String(r.calls).padStart(8)
  )
}
console.log("\nA negative 'vs base' is what that effect COSTS when switched back on.")
