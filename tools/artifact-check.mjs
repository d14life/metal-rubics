// Does the SHIPPED artifact actually work, and what does dragging it cost?
//
// The artifact is the one build where the worker 404'd, so it is the one build
// where "the worker is gone" has to be proven rather than argued. It is also a
// FRAGMENT — the host supplies <!doctype>, <head> and <body> — so it has to be
// wrapped before it can be loaded at all, and served under the same restrictive
// CSP the artifact host applies, or the test is easier than reality.
//
//   node tools/artifact-check.mjs            # both
//   node tools/artifact-check.mjs v2         # one
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import puppeteer from "puppeteer"

const ROOT = path.resolve(import.meta.dirname, "..")
const WHICH = process.argv[2]
const FILES = [
  ["v1", path.join(ROOT, "artifact/metal-rubics.html")],
  ["v2", path.join(ROOT, "artifact/metal-rubics-v2.html")],
].filter(([n]) => !WHICH || n === WHICH)

// The published-artifact sandbox: no external host, for anything.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "font-src 'self' data:",
].join("; ")

const W = 1100, H = 900

const browser = await puppeteer.launch({
  headless: true,
  userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

for (const [name, file] of FILES) {
  if (!fs.existsSync(file)) { console.log(`${name}: MISSING ${file}`); continue }
  const fragment = fs.readFileSync(file, "utf8")
  const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
</head><body>\n${fragment}\n</body></html>`

  const server = http.createServer((req, res) => {
    if (req.url.split("?")[0] !== "/") { res.writeHead(404); return res.end("nf") }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CSP })
    res.end(doc)
  })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  const port = server.address().port

  const page = await browser.newPage()
  const errors = [], failed = [], csp = []
  page.on("pageerror", (e) => errors.push("pageerror: " + String(e).slice(0, 200)))
  page.on("console", (m) => {
    const t = m.text()
    if (m.type() === "error") errors.push("console: " + t.slice(0, 200))
    if (/Content Security Policy/i.test(t)) csp.push(t.slice(0, 160))
  })
  // Anything the page tried to fetch and could not. A worker script that is not
  // there shows up here and NOWHERE else — it fails silently in the app.
  page.on("requestfailed", (r) => failed.push(`${r.url().slice(0, 90)} :: ${r.failure()?.errorText}`))
  page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url().slice(0, 90)}`) })

  await page.evaluateOnNewDocument(() => {
    window.__fr = []
    let prev = performance.now()
    const tick = () => { const n = performance.now(); window.__fr.push(n - prev); prev = n; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
  const t0 = Date.now()
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 120000 })

  const settled = await page
    .waitForFunction(() => window.__settled === true, { timeout: 120000 })
    .then(() => true).catch(() => false)
  const settleMs = Date.now() - t0

  // v2 only: does it ever actually trace? "never traced" is exactly what the
  // 404 looked like from outside, so this is the load-bearing check.
  let traced = null, traceMs = null
  if (name === "v2") {
    const t1 = Date.now()
    traced = await page
      .waitForFunction(() => window.__pt && window.__pt.samples > 0, { timeout: 300000, polling: 250 })
      .then(() => true).catch(() => false)
    traceMs = Date.now() - t1
  }

  // Two real drags, timed from inside the page.
  //
  // The first one starts seconds after a 12 MB page finished decoding its
  // textures, so it is measuring page start-up as much as it is measuring the
  // drag. The second is the honest number for "it lags when I drag" — and if
  // only the first is slow, the cost is load, not interaction.
  const cx = W / 2, cy = H * 0.42
  const drag = async () => {
    await page.evaluate(() => { window.__fr.length = 0 })
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 0; i < 60; i++) {
      await page.mouse.move(cx + Math.sin(i / 6) * 160, cy + Math.cos(i / 9) * 90)
      await new Promise((r) => setTimeout(r, 16))
    }
    await page.mouse.up()
    const fr = await page.evaluate(() => window.__fr.slice())
    const s = [...fr].sort((a, b) => a - b)
    return { fr, s, q: (p) => s[Math.floor(s.length * p)] ?? 0 }
  }
  const first = await drag()
  await new Promise((r) => setTimeout(r, 2500))
  const second = await drag()
  const { fr, s, q } = second

  const shot = path.join(ROOT, "shots", `artifact-${name}.png`)
  await page.screenshot({ path: shot })

  console.log(`\n=== ${name}  ${(fs.statSync(file).size / 1024 / 1024).toFixed(2)} MB ===`)
  console.log(`  settled           ${settled}  (${settleMs} ms)`)
  if (name === "v2") console.log(`  first traced frame ${traced}  (${traceMs} ms)`)
  console.log(`  console errors    ${errors.length}`)
  errors.slice(0, 6).forEach((e) => console.log("     " + e))
  console.log(`  failed requests   ${failed.length}`)
  failed.slice(0, 6).forEach((e) => console.log("     " + e))
  console.log(`  CSP violations    ${csp.length}`)
  csp.slice(0, 4).forEach((e) => console.log("     " + e))
  const line = (name, r) =>
    `  drag ${name}: median ${r.q(0.5).toFixed(1)} ms  p95 ${r.q(0.95).toFixed(1)}  worst ${(r.s[r.s.length - 1] ?? 0).toFixed(1)}  >33ms ${r.fr.filter((d) => d > 33).length}/${r.fr.length}`
  console.log(line("1 (just loaded)", first))
  console.log(line("2 (settled)    ", second))
  console.log(`  frame written     ${shot}`)

  await page.close()
  server.close()
}
await browser.close()
