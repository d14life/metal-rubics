// How big should a texture be on this sign?
//
// "1 = one continuous image across the face" is right for a cube face and wrong
// for a sign: the wordmark letters are 0.15 units tall, so at one tile per unit
// each letter shows a tenth of the pack and reads as stripes, not as a material.
// The only way to choose is to see the same pack at several scales.
import puppeteer from "puppeteer"
import sharp from "sharp"
const W = 620, H = 470, GAP = 4, BAND = 34
const SCALES = [0.18, 0.30, 0.45, 0.65, 0.90]
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const shots = []
for (const uvs of SCALES) {
    const p = await br.newPage()
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
    await p.goto(`http://127.0.0.1:5177/?model=s101&spin=0&fx=0&uvs=${uvs}`, { waitUntil: "networkidle2", timeout: 180000 })
    await p.waitForFunction(() => !!window.__s101, { timeout: 180000, polling: 50 })
    await p.evaluate(() => window.__s101.view(0.30, 0.12))
    for (let i = 0; i < 8; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    shots.push({ uvs, png: await p.screenshot() })
    await p.close(); console.log(`  uvs=${uvs}  (${(1 / uvs).toFixed(1)} tiles per world unit)`)
}
await br.close()
const total = SCALES.length * W + (SCALES.length - 1) * GAP
const lab = shots.map((s, i) => `
  <rect x="${i * (W + GAP)}" y="${H}" width="${W}" height="${BAND}" fill="#0b1720"/>
  <text x="${i * (W + GAP) + 10}" y="${H + 23}" font-family="monospace" font-size="15" font-weight="bold"
        fill="#ffd166">uvs=${s.uvs}  ·  ${(1 / s.uvs).toFixed(1)} tiles/unit</text>`).join("")
await sharp({ create: { width: total, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([...shots.map((s, i) => ({ input: s.png, left: i * (W + GAP), top: 0 })),
        { input: Buffer.from(`<svg width="${total}" height="${H + BAND}" xmlns="http://www.w3.org/2000/svg">${lab}</svg>`), left: 0, top: 0 }])
    .png().toFile("shots/s101-uvscale.png")
console.log("\nwrote shots/s101-uvscale.png")
