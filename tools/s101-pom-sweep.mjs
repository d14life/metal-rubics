// How deep should the relief be? Depth is in UV units, so it moved when the
// texture scale moved; a value picked before that is no longer the same depth.
import puppeteer from "puppeteer"
import sharp from "sharp"
const W = 620, H = 470, GAP = 4, BAND = 34
const POMS = [0, 0.5, 1, 2, 3.5]
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const shots = []
for (const pom of POMS) {
    const p = await br.newPage()
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
    await p.goto(`http://127.0.0.1:5177/?model=s101&spin=0&fx=0&pom=${pom}`, { waitUntil: "networkidle2", timeout: 180000 })
    await p.waitForFunction(() => !!window.__s101, { timeout: 180000, polling: 50 })
    await p.evaluate(() => window.__s101.view(0.46, 0.10))
    for (let i = 0; i < 8; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    shots.push({ pom, png: await p.screenshot() })
    await p.close(); console.log(`  pom=${pom}`)
}
await br.close()
const total = POMS.length * W + (POMS.length - 1) * GAP
const lab = shots.map((s, i) => `
  <rect x="${i * (W + GAP)}" y="${H}" width="${W}" height="${BAND}" fill="#0b1720"/>
  <text x="${i * (W + GAP) + 10}" y="${H + 23}" font-family="monospace" font-size="15" font-weight="bold"
        fill="#ffd166">pom=${s.pom}${s.pom === 0 ? "  (off)" : ""}</text>`).join("")
await sharp({ create: { width: total, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([...shots.map((s, i) => ({ input: s.png, left: i * (W + GAP), top: 0 })),
        { input: Buffer.from(`<svg width="${total}" height="${H + BAND}" xmlns="http://www.w3.org/2000/svg">${lab}</svg>`), left: 0, top: 0 }])
    .png().toFile("shots/s101-pom-sweep.png")
console.log("\nwrote shots/s101-pom-sweep.png")
