// The three camera behaviours, at the frame each comes to rest on.
//
// All three were asked for, so none of them is "the" answer and the only way to
// choose is to see them side by side at the same moment of the same transition.
import puppeteer from "puppeteer"
import sharp from "sharp"
const MODES = [
    ["hold", "fills the frame and stays"],
    ["back", "pulls away, reads as a wall"],
    ["in", "keeps closing, relief goes large"],
]
const face = process.argv[2] ?? "sand"
const W = 640, H = 700
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const shots = []
for (const [m, why] of MODES) {
    const p = await br.newPage()
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
    await p.goto(`http://127.0.0.1:5177/?world=${face}&fx=0&scramble=0&cam=${m}`, { waitUntil: "networkidle2", timeout: 120000 })
    await p.waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })
    await p.evaluate(() => window.__portal.seek("arriving", 1))
    for (let i = 0; i < 4; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    shots.push({ m, why, png: await p.screenshot() })
    await p.close()
    console.log(`  ${m}`)
}
await br.close()
const GAP = 5, BAND = 44, total = MODES.length * W + (MODES.length - 1) * GAP
const lab = shots.map((s, i) => `
  <rect x="${i * (W + GAP)}" y="${H}" width="${W}" height="${BAND}" fill="#0b1720"/>
  <text x="${i * (W + GAP) + 10}" y="${H + 20}" font-family="monospace" font-size="17" font-weight="bold"
        fill="#ffd166">?cam=${s.m}</text>
  <text x="${i * (W + GAP) + 10}" y="${H + 37}" font-family="monospace" font-size="13" fill="#7f8c99">${s.why}</text>`).join("")
await sharp({ create: { width: total, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([...shots.map((s, i) => ({ input: s.png, left: i * (W + GAP), top: 0 })),
        { input: Buffer.from(`<svg width="${total}" height="${H + BAND}" xmlns="http://www.w3.org/2000/svg">${lab}</svg>`), left: 0, top: 0 }])
    .png().toFile(`shots/cam-modes-${face}.png`)
console.log(`\nwrote shots/cam-modes-${face}.png`)
