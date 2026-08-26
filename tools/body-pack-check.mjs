// What the artifact looked like WITHOUT its body material, and with it.
//
// Serves the same shipped file twice: once as built, once with the cube's own
// plastic stripped back out of __ASSETS — which is exactly the file every
// artifact build produced before the inliner learned about BODY_PACK. Same
// bundle, same pose, same lights, one variable.
//
//   node tools/body-pack-check.mjs
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import puppeteer from "puppeteer"
import sharp from "sharp"

const ROOT = path.resolve(import.meta.dirname, "..")
const FILE = path.join(ROOT, "artifact/metal-rubics.html")
const OUT = path.join(ROOT, "shots")
const W = 1000, H = 900

const src = fs.readFileSync(FILE, "utf8")
const i = src.indexOf("window.__ASSETS = ")
const j = src.indexOf(";\n", i)
const assets = JSON.parse(src.slice(i + "window.__ASSETS = ".length, j))
const bodyKeys = Object.keys(assets).filter((k) => /Rubber/.test(k))
if (!bodyKeys.length) throw new Error("no body pack in the artifact — nothing to compare")
console.log("body pack keys:", bodyKeys.length)

function docFor(strip) {
  const a = { ...assets }
  if (strip) for (const k of bodyKeys) delete a[k]
  const body = src.slice(0, i) + "window.__ASSETS = " + JSON.stringify(a) + src.slice(j)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body>\n${body}\n</body></html>`
}

const browser = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

for (const [name, strip] of [["without", true], ["with", false]]) {
  const doc = docFor(strip)
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
    res.end(doc)
  })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  const page = await browser.newPage()
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 2 })
  // Frozen pose, no scrambling: the ONLY difference between the two frames has
  // to be the body material, or the comparison measures the turn instead.
  await page.goto(`http://127.0.0.1:${server.address().port}/?freeze=1&fx=0`, { waitUntil: "domcontentloaded", timeout: 120000 })
  await page.waitForFunction(() => window.__settled === true, { timeout: 120000 }).catch(() => console.log(name, "never settled"))
  await new Promise((r) => setTimeout(r, 1200))
  await page.screenshot({ path: path.join(OUT, `body-${name}.png`) })
  await page.close()
  server.close()
}
await browser.close()

// A 1:1 crop of the gap channels, where the body actually is.
const CROP = { left: 760, top: 700, width: 620, height: 520 }
const strips = []
for (const name of ["without", "with"]) {
  const buf = await sharp(path.join(OUT, `body-${name}.png`)).extract(CROP).toBuffer()
  const st = await sharp(buf).greyscale().stats()
  const c = st.channels[0]
  console.log(`${name.padEnd(8)} body crop: mean ${c.mean.toFixed(1)}  stdev ${c.stdev.toFixed(1)}  min ${c.min}  max ${c.max}`)
  strips.push(buf)
}
await sharp({ create: { width: CROP.width * 2 + 24, height: CROP.height, channels: 3, background: "#0b1720" } })
  .composite([{ input: strips[0], left: 0, top: 0 }, { input: strips[1], left: CROP.width + 24, top: 0 }])
  .png().toFile(path.join(OUT, "body-pack-compare.png"))
console.log("wrote shots/body-pack-compare.png  (left: without, right: with)")
