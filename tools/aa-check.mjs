// Measure anti-aliasing against a supersampled ground truth.
//
// Counting "hard edges" in the final image does not work here: the brick and
// sand faces are full of legitimate one-pixel intensity steps, and they swamp
// the handful of silhouette pixels that actually alias. That metric reported
// an identical 0.37 with SMAA on and off, which says nothing about SMAA.
//
// The honest test is a reference render: draw the same frame at 4x, downsample
// it to the target size, and treat that as truth. Whichever setting lands
// closer to it is genuinely better anti-aliased. RMSE against that reference is
// the number, and it cannot be fooled by texture detail because the texture is
// in the reference too.
//
//   node tools/aa-check.mjs

import { mkdir } from "node:fs/promises"
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5188/"
const SIZE = 800
// fx=0 strips the CSS vignette and grain. The grain tile is a fixed pixel size
// and does not scale with deviceScaleFactor, so it survives a 2x render intact
// but is averaged away when a 4x reference is downsampled — the comparison then
// reports the grain rather than the geometry. Leaving it on produced an
// identical "worst pixel: 222" whatever the AA setting, which is what gave it
// away.
// ao=0 and dof=0 as well: GTAO denoises with a PIXEL-space radius and the
// bokeh blur is a screen-space fraction, so neither produces the same image at
// 4x that it does at 2x. With them in, a 4x render is not a supersample of the
// 2x render at all and the comparison measures those passes rather than the
// anti-aliasing. Isolating geometry AA is the only version of this test that
// means anything.
const URL = `${BASE}?scramble=0&freeze=1&fx=0&ao=0&dof=0`

await mkdir("shots", { recursive: true })

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})

async function shoot(file, { scale, aa }) {
  const page = await browser.newPage()
  await page.setViewport({ width: SIZE, height: SIZE, deviceScaleFactor: scale })
  await page.goto(aa ? URL : `${URL}&saa=0`, { waitUntil: "networkidle2", timeout: 40000 })
  await page
    .waitForFunction(() => (window.__frames || 0) > 40 && window.__settled === true, { timeout: 40000 })
    .catch(() => console.log(`  ${file}: never settled`))
  await page.screenshot({ path: file })
  await page.close()
  return file
}

// 4x, downsampled with a proper filter: this is the reference.
console.log("rendering 4x reference…")
await shoot("shots/aa-ref4x.png", { scale: 4, aa: true })
const ref = await sharp("shots/aa-ref4x.png")
  .resize(SIZE * 2, SIZE * 2, { kernel: "lanczos3" })
  .greyscale()
  .raw()
  .toBuffer()

const results = []
for (const [name, aa] of [["spec AA off", false], ["spec AA on", true]]) {
  const file = `shots/aa-${aa ? "on" : "off"}.png`
  console.log(`rendering ${name}…`)
  await shoot(file, { scale: 2, aa })
  const test = await sharp(file).greyscale().raw().toBuffer()
  if (test.length !== ref.length) throw new Error("size mismatch against reference")

  let sum = 0
  let worst = 0
  for (let i = 0; i < ref.length; i++) {
    const d = test[i] - ref[i]
    sum += d * d
    worst = Math.max(worst, Math.abs(d))
  }
  const rmse = Math.sqrt(sum / ref.length)
  results.push({ name, rmse, worst })
  console.log(`  ${name.padEnd(9)} RMSE vs 4x reference: ${rmse.toFixed(3)}   worst pixel: ${worst}`)
}

await browser.close()

const [off, on] = results
const delta = ((off.rmse - on.rmse) / off.rmse) * 100
console.log(
  delta > 1
    ? `\nSpecular AA is worth it: ${delta.toFixed(1)}% closer to the supersampled truth.`
    : `\nSMAA is NOT earning its place: ${delta.toFixed(1)}% change. Something else is the bottleneck.`
)
