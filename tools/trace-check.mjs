// Does the traced frame actually converge, and where does it stop changing?
//
// Two rules from the handbook drive the shape of this tool. First, gate on a
// real signal rather than a timer: a path-traced frame shot after a fixed wait
// is the same mistake as a raster frame shot after a fixed sleep, and it is
// worse here because sample rate depends on the GPU. So every shot waits on an
// actual sample count. Second, compare against something external — here the
// external thing is the CONVERGED frame, and each earlier shot is measured
// against it, so "converged" is a number rather than an opinion.
//
// It also runs on a persistent browser profile on purpose. The path tracer's
// shader takes 35 s to compile on a cold ANGLE profile and 0 ms once the
// on-disk program cache is warm; throwing that away on every run would make
// the tool unusable and tell us nothing extra.
//
//   node tools/trace-check.mjs
//   node tools/trace-check.mjs --samples 1,8,32,128,400
import { mkdir } from "node:fs/promises"
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d }
const STOPS = arg("--samples", "1,8,32,128,400").split(",").map(Number)
const W = 900, H = 820

const browser = await puppeteer.launch({
  headless: true,
  userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})
const page = await browser.newPage()
page.on("pageerror", (e) => console.log("  PAGE ERROR " + e.message.slice(0, 160)))
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 })

// --- the raster frame, for the before ------------------------------------
await page.goto(`${BASE}?freeze=1&fx=0`, { waitUntil: "networkidle2", timeout: 90000 })
await page.waitForFunction(() => window.__settled === true, { timeout: 90000 }).catch(() => console.log("  raster never settled"))
const raster = await page.screenshot()
console.log("raster captured")

// --- the traced frames ---------------------------------------------------
await page.goto(`${BASE}v2.html?freeze=1&fx=0&pts=100000`, { waitUntil: "networkidle2", timeout: 90000 })
await page.waitForFunction(() => window.__pt && window.__pt.tracing === true, { timeout: 120000 })
  .catch(() => console.log("  never entered tracing"))

const shots = []
const t0 = Date.now()
for (const n of STOPS) {
  await page
    .waitForFunction((target) => window.__pt && window.__pt.samples >= target, { timeout: 600000, polling: 200 }, n)
    .catch(() => console.log(`  never reached ${n} samples`))
  const real = await page.evaluate(() => window.__pt.samples)
  shots.push({ n, real: Math.round(real), t: (Date.now() - t0) / 1000, buf: await page.screenshot() })
  console.log(`  ${String(n).padStart(4)} samples  (actual ${Math.round(real)})  ${((Date.now() - t0) / 1000).toFixed(1)}s`)
}
await browser.close()

// --- how far is each shot from the converged one? ------------------------
const ref = shots[shots.length - 1].buf
async function rmse(a, b) {
  const A = await sharp(a).raw().toBuffer({ resolveWithObject: true })
  const B = await sharp(b).raw().toBuffer()
  let sum = 0, n = 0
  for (let i = 0; i < A.data.length; i += A.info.channels) {
    for (let c = 0; c < 3; c++) { const d = A.data[i + c] - B[i + c]; sum += d * d; n++ }
  }
  return Math.sqrt(sum / n)
}

console.log("\nRMSE against the converged frame (0 = identical):")
const rows = []
for (const s of shots) {
  const e = await rmse(s.buf, ref)
  rows.push({ ...s, rmse: e })
  console.log(`  ${String(s.real).padStart(4)} samples   ${e.toFixed(3)}`)
}
const rasterErr = await rmse(raster, ref)
console.log(`  raster        ${rasterErr.toFixed(3)}   <- how far the rastered frame sits from traced ground truth`)

// --- the sheet -----------------------------------------------------------
const CELL = 300, PAD = 8, HEAD = 30, FOOT = 34
const cols = [{ label: "raster", sub: `RMSE ${rasterErr.toFixed(1)}`, buf: raster }].concat(
  rows.map((r) => ({ label: `${r.real} samples`, sub: `${r.t.toFixed(1)}s · RMSE ${r.rmse.toFixed(1)}`, buf: r.buf }))
)
const sheetW = PAD + cols.length * (CELL + PAD)
const sheetH = HEAD + CELL + FOOT
const layers = []
const svg = [`<text x="${PAD}" y="20" font-family="Segoe UI,sans-serif" font-size="15" font-weight="700" fill="#dff6ff">Convergence &#8212; each frame measured against the converged one, gated on real sample count</text>`]
for (let i = 0; i < cols.length; i++) {
  const x = PAD + i * (CELL + PAD)
  layers.push({
    input: await sharp(cols[i].buf).extract({ left: Math.round(W * 0.16), top: Math.round(H * 0.06), width: Math.round(W * 0.66), height: Math.round(W * 0.66) }).resize(CELL, CELL).png().toBuffer(),
    left: x, top: HEAD,
  })
  svg.push(
    `<text x="${x}" y="${HEAD + CELL + 16}" font-family="Consolas,monospace" font-size="13" font-weight="700" fill="#7fd8ff">${cols[i].label}</text>`,
    `<text x="${x}" y="${HEAD + CELL + 30}" font-family="Consolas,monospace" font-size="11" fill="#8fa6b4">${cols[i].sub}</text>`
  )
}
await mkdir("shots", { recursive: true })
await sharp({ create: { width: sheetW, height: sheetH, channels: 3, background: "#0b1720" } })
  .composite([...layers, { input: Buffer.from(`<svg width="${sheetW}" height="${sheetH}" xmlns="http://www.w3.org/2000/svg">${svg.join("")}</svg>`), left: 0, top: 0 }])
  .png()
  .toFile("shots/trace-convergence.png")
console.log(`\nshots/trace-convergence.png  ${sheetW}x${sheetH}`)
