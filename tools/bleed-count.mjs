// Count the bleed instead of squinting at it.
//
// At the hero yaw the visible faces are snow, lava and sand. Grass sits on a
// face pointing AWAY from the camera, so a strongly green pixel cannot be
// anything but a neighbouring world's material showing over a chamfer. That
// makes the fault countable rather than a matter of opinion.
//
//   node tools/bleed-count.mjs 0 0.5 1
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const creeps = process.argv.slice(2).length ? process.argv.slice(2) : ["0", "1"]

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})
console.log("creep   green pixels   strongest excess   (grass is on a HIDDEN face)")
for (const creep of creeps) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1100, height: 1000, deviceScaleFactor: 3 })
  await page.goto(`${BASE}?freeze=1&fx=0&yaw=11&bevel=${creep}`, { waitUntil: "networkidle2", timeout: 90000 })
  await page.waitForFunction(() => window.__settled === true, { timeout: 90000 }).catch(() => {})
  const buf = await page.screenshot()
  await page.close()
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true })
  let n = 0, peak = 0
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    // green in excess of both neighbours, and bright enough to be lit material
    const excess = g - Math.max(r, b)
    if (excess > 10 && g > 50) n++
    if (g > 50 && excess > peak) peak = excess
  }
  console.log(`${creep.padEnd(7)} ${String(n).padStart(12)} ${String(peak).padStart(18)}`)
}
await browser.close()
