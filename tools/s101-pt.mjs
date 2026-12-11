// Raster vs path traced, same pose, same materials. The comparison the question
// "are those two the same?" actually needs.
import puppeteer from "puppeteer"
import sharp from "sharp"
const W = 900, H = 760, GAP = 5, BAND = 36
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
async function shoot(pt, settleMs) {
    const p = await br.newPage()
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
    await p.goto(`http://127.0.0.1:5177/?model=s101&spin=0&fx=0${pt ? "&pt=1" : ""}`,
                 { waitUntil: "networkidle2", timeout: 240000 })
    await p.waitForFunction(() => !!window.__s101, { timeout: 240000, polling: 50 })
    await p.evaluate(() => window.__s101.view(0.34, 0.14))
    await new Promise((r) => setTimeout(r, settleMs))
    const samples = await p.evaluate(() => window.__s101pt?.samples ?? 0)
    const png = await p.screenshot()
    await p.close()
    return { png, samples }
}
const raster = await shoot(false, 1500)
console.log("  raster done")
const traced = await shoot(true, 45000)
console.log(`  traced done — ${traced.samples} samples accumulated`)
await br.close()
const lab = `<svg width="${W * 2 + GAP}" height="${BAND}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${W * 2 + GAP}" height="${BAND}" fill="#0b1720"/>
  <text x="12" y="24" font-family="monospace" font-size="17" font-weight="bold" fill="#ffd166">raster · 60 fps</text>
  <text x="${W + 12 + GAP}" y="24" font-family="monospace" font-size="17" font-weight="bold" fill="#7fd8e8">path traced · ${traced.samples} samples</text>
</svg>`
await sharp({ create: { width: W * 2 + GAP, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([{ input: raster.png, left: 0, top: BAND },
                { input: traced.png, left: W + GAP, top: BAND },
                { input: Buffer.from(lab), left: 0, top: 0 }])
    .png().toFile("shots/s101-raster-vs-traced.png")
console.log("\nwrote shots/s101-raster-vs-traced.png")
