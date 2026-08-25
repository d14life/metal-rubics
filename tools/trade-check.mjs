// What the traced frame gains, and what it costs.
//
// The tracer reads `map`, `normalMap`, `roughnessMap`, `metalnessMap`,
// clearcoat and sheen out of each material and traces with its own shader. It
// never runs `onBeforeCompile`, so the parallax march — the whole reason a face
// reads as set INSIDE resin rather than printed on it — does not exist in a
// traced frame. That is a real trade and it deserves a measurement rather than
// a claim, so this crops both frames tight on the same two places:
//
//   a face, where parallax relief should be visible and is what we LOSE
//   a corner, where occlusion between cubelets is what we GAIN
//
//   node tools/trade-check.mjs
import { mkdir } from "node:fs/promises"
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const W = 1000, H = 900, DSF = 2
const SAMPLES = 300

const browser = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})
const page = await browser.newPage()
await page.setViewport({ width: W, height: H, deviceScaleFactor: DSF })

await page.goto(`${BASE}?freeze=1&fx=0`, { waitUntil: "networkidle2", timeout: 90000 })
await page.waitForFunction(() => window.__settled === true, { timeout: 90000 }).catch(() => {})
const raster = await page.screenshot()
console.log("raster captured")

await page.goto(`${BASE}v2.html?freeze=1&fx=0&pts=100000`, { waitUntil: "networkidle2", timeout: 90000 })
await page.waitForFunction((n) => window.__pt && window.__pt.samples >= n, { timeout: 900000, polling: 250 }, SAMPLES)
  .catch(() => console.log("  never converged"))
const traced = await page.screenshot()
console.log(`traced captured at ${await page.evaluate(() => Math.round(window.__pt.samples))} samples`)
await browser.close()

// Crops in fractions of the frame, so they follow the framing rather than pixels.
const CROPS = [
  ["a face — parallax relief is what we LOSE", 0.30, 0.30, 0.20],
  ["a corner — occlusion between parts is what we GAIN", 0.44, 0.20, 0.22],
  ["where the object meets the floor", 0.40, 0.52, 0.26],
]
const CELL = 420
const rows = []
for (const [label, cx, cy, size] of CROPS) {
  const s = Math.round(W * DSF * size)
  const box = { left: Math.round(W * DSF * cx), top: Math.round(H * DSF * cy), width: s, height: s }
  rows.push({
    label,
    a: await sharp(raster).extract(box).resize(CELL, CELL).png().toBuffer(),
    b: await sharp(traced).extract(box).resize(CELL, CELL).png().toBuffer(),
  })
}

const PAD = 10, HEAD = 32, LAB = 26
const sheetW = PAD + 2 * (CELL + PAD)
const sheetH = HEAD + rows.length * (CELL + LAB + PAD)
const layers = []
const svg = [`<text x="${PAD}" y="21" font-family="Segoe UI,sans-serif" font-size="16" font-weight="700" fill="#dff6ff">LEFT rastered with parallax &#8212; RIGHT path traced at ${SAMPLES} samples, no parallax</text>`]
rows.forEach((r, i) => {
  const y = HEAD + i * (CELL + LAB + PAD)
  layers.push({ input: r.a, left: PAD, top: y }, { input: r.b, left: PAD + CELL + PAD, top: y })
  svg.push(`<text x="${PAD}" y="${y + CELL + 18}" font-family="Consolas,monospace" font-size="13" fill="#7fd8ff">${r.label}</text>`)
})
await mkdir("shots", { recursive: true })
await sharp({ create: { width: sheetW, height: sheetH, channels: 3, background: "#0b1720" } })
  .composite([...layers, { input: Buffer.from(`<svg width="${sheetW}" height="${sheetH}" xmlns="http://www.w3.org/2000/svg">${svg.join("")}</svg>`), left: 0, top: 0 }])
  .png()
  .toFile("shots/trace-trade.png")
console.log(`shots/trace-trade.png  ${sheetW}x${sheetH}`)
