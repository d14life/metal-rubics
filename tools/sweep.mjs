// Render one parameter across a range and contact-sheet the result.
//
// Every number in this scene was either measured or guessed, and the guesses
// are the ones that cost days. Sweeping is how a guess becomes a measurement:
// render the range, put the frames side by side at the same crop, print the
// stats under each, and choose by looking.
//
//   node tools/sweep.mjs aor 0.1,0.2,0.34,0.5,0.8,1.2
//   node tools/sweep.mjs envr 0,60,120,180,240,300 --extra "&hdri=studio_small_03"
//   node tools/sweep.mjs aor 0.2,0.4 --crop 0.45   # tighter crop on the gaps

import { mkdir } from "node:fs/promises"
import puppeteer from "puppeteer"
import sharp from "sharp"

const [param, listArg] = process.argv.slice(2)
if (!param || !listArg) {
  console.log("usage: node tools/sweep.mjs <queryParam> <v1,v2,v3> [--extra '&k=v'] [--crop 0.7]")
  process.exit(1)
}
const values = listArg.split(",")
const argOf = (name, d) => {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : d
}
const EXTRA = argOf("--extra", "")
const CROP = Number(argOf("--crop", 0.7))
const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5188/"
const SIDE = 900
const CELL = 520

await mkdir("shots/sweep", { recursive: true })

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})

const frames = []
for (const v of values) {
  const page = await browser.newPage()
  await page.setViewport({ width: SIDE, height: SIDE, deviceScaleFactor: 2 })
  // freeze=1 is not optional here. Without it the cube is still easing through
  // its rest-and-rise pose when the frame counter says settled, so two frames
  // in a sweep can differ by ROTATION rather than by the parameter — which
  // makes the whole comparison a lie. Learned by shipping one that was.
  const url = `${BASE}?scramble=0&freeze=1&${param}=${v}${EXTRA}`
  await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 })
  // Never a fixed sleep: the frame counter is the only honest signal that the
  // renderer has actually drawn what we are about to photograph.
  await page
    .waitForFunction(() => (window.__frames || 0) > 40 && window.__settled === true, { timeout: 25000 })
    .catch(() => console.log(`  ${param}=${v}: never settled`))
  const file = `shots/sweep/${param}-${v}.png`
  await page.screenshot({ path: file })
  await page.close()

  const meta = await sharp(file).metadata()
  const side = Math.round(Math.min(meta.width, meta.height) * CROP)
  const crop = await sharp(file)
    .extract({
      left: Math.round((meta.width - side) / 2),
      top: Math.round((meta.height - side) * 0.4),
      width: side,
      height: side,
    })
    .resize(CELL, CELL)
    .png()
    .toBuffer()
  const st = (await sharp(file).greyscale().stats()).channels[0]
  frames.push({ v, crop, mean: st.mean, stdev: st.stdev })
  console.log(`${param}=${String(v).padEnd(8)} mean ${st.mean.toFixed(1)}  stdev ${st.stdev.toFixed(1)}`)
}
await browser.close()

const PAD = 12
const LABEL = 40
const W = PAD + frames.length * (CELL + PAD)
const H = LABEL + CELL + 46
const text = frames
  .map(
    (f, i) =>
      `<text x="${PAD + i * (CELL + PAD)}" y="${LABEL - 12}" font-family="Segoe UI,sans-serif" font-size="20" font-weight="700" fill="#dff6ff">${param} = ${f.v}</text>` +
      `<text x="${PAD + i * (CELL + PAD)}" y="${H - 16}" font-family="Consolas,monospace" font-size="14" fill="#8fa6b4">mean ${f.mean.toFixed(1)} · stdev ${f.stdev.toFixed(1)}</text>`
  )
  .join("")

const out = `shots/sweep-${param}.png`
await sharp({ create: { width: W, height: H, channels: 3, background: "#0b1720" } })
  .composite([
    ...frames.map((f, i) => ({ input: f.crop, left: PAD + i * (CELL + PAD), top: LABEL })),
    { input: Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${text}</svg>`), left: 0, top: 0 },
  ])
  .png()
  .toFile(out)

console.log(`\n${out}  ${W}x${H}`)
