// The sticker edge, from every angle that has ever hidden a bug.
//
// A hero angle is not verification: the last two edge faults here were only
// visible from below, and the wrong-material lip only shows where a chamfer
// turns AWAY from the camera — which is a different set of edges at every yaw.
// So this walks the object right round and also looks up at it from underneath.
//
//   node tools/edge-angles.mjs            # current build
//   node tools/edge-angles.mjs --creep 1  # what it looked like before the fix
import { mkdir } from "node:fs/promises"
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const creepArg = (() => { const i = process.argv.indexOf("--creep"); return i > -1 ? process.argv[i + 1] : null })()
const tag = creepArg === null ? "now" : `creep${creepArg}`
const extra = creepArg === null ? "" : `&bevel=${creepArg}`

const POSES = [
  { name: "yaw 11 (hero)", q: "yaw=11" },
  { name: "yaw 75", q: "yaw=75" },
  { name: "yaw 145", q: "yaw=145" },
  { name: "yaw 215", q: "yaw=215" },
  { name: "from below", q: "yaw=40&pitch=-32" },
  { name: "from above", q: "yaw=40&pitch=34" },
]
const W = 620, H = 620, DSF = 2, ZOOM = 1

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})
const tiles = []
for (const pose of POSES) {
  const page = await browser.newPage()
  await page.setViewport({ width: W, height: H, deviceScaleFactor: DSF })
  await page.goto(`${BASE}?freeze=1&fx=0&${pose.q}${extra}`, { waitUntil: "networkidle2", timeout: 90000 })
  await page
    .waitForFunction(() => window.__settled === true, { timeout: 90000 })
    .catch(() => console.log(`  ${pose.name}: never settled`))
  const buf = await page.screenshot()
  await page.close()
  tiles.push({ name: pose.name, buf: await sharp(buf).resize(W * ZOOM, H * ZOOM).png().toBuffer() })
  console.log(pose.name)
}
await browser.close()

const TW = W * ZOOM, TH = H * ZOOM, PAD = 8, HEAD = 32, COLS = 3
const sheetW = PAD + COLS * (TW + PAD)
const rows = Math.ceil(tiles.length / COLS)
const sheetH = HEAD + rows * (TH + 22 + PAD)
const layers = []
const svg = [`<text x="${PAD}" y="21" font-family="Segoe UI,sans-serif" font-size="16" font-weight="700" fill="#dff6ff">Sticker edge from every angle &#8212; looking for a lip of the WRONG world along any silhouette (${tag})</text>`]
tiles.forEach((t, i) => {
  const x = PAD + (i % COLS) * (TW + PAD)
  const y = HEAD + Math.floor(i / COLS) * (TH + 22 + PAD)
  layers.push({ input: t.buf, left: x, top: y })
  svg.push(`<text x="${x}" y="${y + TH + 16}" font-family="Consolas,monospace" font-size="13" fill="#7fd8ff">${t.name}</text>`)
})
await mkdir("shots", { recursive: true })
await sharp({ create: { width: sheetW, height: sheetH, channels: 3, background: "#0b1720" } })
  .composite([...layers, { input: Buffer.from(`<svg width="${sheetW}" height="${sheetH}" xmlns="http://www.w3.org/2000/svg">${svg.join("")}</svg>`), left: 0, top: 0 }])
  .png()
  .toFile(`shots/edge-angles-${tag}.png`)
console.log(`\nshots/edge-angles-${tag}.png  ${sheetW}x${sheetH}`)
