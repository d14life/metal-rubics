// Where does a tile's material actually stop?
//
// The complaint is that the material "comes out of the square just a bit",
// visible as a sliver of a NEIGHBOURING face's colour outside the dark body
// border, right on the silhouette. Guessing between the chamfer cut, the
// parallax UV shift and the edge-wear term is useless, so this renders the same
// three ridges at 3x device scale for each candidate cut and stacks them.
//
// The three crops are chosen deliberately: two silhouette ridges where a
// neighbouring face curls over, and one where a tile meets open background —
// the bleed is only ever visible where the chamfer turns away from the camera.
//
//   node tools/edge-bleed.mjs 0.95 0.99 0.999
import { mkdir } from "node:fs/promises"
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const cuts = process.argv.slice(2).filter((a) => !a.startsWith("--"))
if (!cuts.length) cuts.push("0.95", "0.999")

const W = 1100, H = 1000, DSF = 3
const S = (W * DSF) / 900 // the peek image these crop centres were read off
// centre, in 900px-preview coordinates, of each ridge worth looking at
const CROPS = [
  ["top-right ridge", 520, 155],
  ["right silhouette", 672, 300],
  ["top-left ridge", 270, 165],
]
const CW = 430, CH = 340, ZOOM = 2

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})

const cols = []
for (const cut of cuts) {
  const page = await browser.newPage()
  await page.setViewport({ width: W, height: H, deviceScaleFactor: DSF })
  await page.goto(`${BASE}?freeze=1&fx=0&bevel=${cut}`, { waitUntil: "networkidle2", timeout: 90000 })
  await page
    .waitForFunction(() => window.__settled === true, { timeout: 90000 })
    .catch(() => console.log(`  creep ${cut}: never settled`))
  const buf = await page.screenshot()
  await page.close()
  const tiles = []
  for (const [, cx, cy] of CROPS) {
    tiles.push(
      await sharp(buf)
        .extract({
          left: Math.round(cx * S - CW / 2),
          top: Math.round(cy * S - CH / 2),
          width: CW,
          height: CH,
        })
        .resize(CW * ZOOM, CH * ZOOM, { kernel: "nearest" })
        .png()
        .toBuffer()
    )
  }
  cols.push({ cut, tiles })
  console.log(`creep ${cut}`)
}
await browser.close()

const TW = CW * ZOOM, TH = CH * ZOOM, PAD = 10, HEAD = 34, LEFT = 150
const sheetW = LEFT + cols.length * (TW + PAD)
const sheetH = HEAD + CROPS.length * (TH + PAD)
const layers = []
const svg = [
  `<text x="10" y="23" font-family="Segoe UI,sans-serif" font-size="17" font-weight="700" fill="#dff6ff">Does the material stop at the square? Each column is one sticker creep, 6x magnification.</text>`,
]
cols.forEach((c, ci) => {
  const x = LEFT + ci * (TW + PAD)
  svg.push(`<text x="${x}" y="${HEAD - 8}" font-family="Consolas,monospace" font-size="15" font-weight="700" fill="#7fd8ff">creep ${c.cut}</text>`)
  c.tiles.forEach((t, ri) => layers.push({ input: t, left: x, top: HEAD + ri * (TH + PAD) }))
})
CROPS.forEach(([name], ri) => {
  svg.push(`<text x="10" y="${HEAD + ri * (TH + PAD) + TH / 2}" font-family="Segoe UI,sans-serif" font-size="14" fill="#f2f7f5">${name}</text>`)
})

await mkdir("shots", { recursive: true })
await sharp({ create: { width: sheetW, height: sheetH, channels: 3, background: "#0b1720" } })
  .composite([...layers, { input: Buffer.from(`<svg width="${sheetW}" height="${sheetH}" xmlns="http://www.w3.org/2000/svg">${svg.join("")}</svg>`), left: 0, top: 0 }])
  .png()
  .toFile("shots/edge-bleed.png")
console.log(`\nshots/edge-bleed.png  ${sheetW}x${sheetH}`)
