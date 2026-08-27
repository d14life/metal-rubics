// The six page backgrounds: what you land on after pressing each face.
//
// No second scene and no cut. The camera flies into the square and stops, so
// the background is the tile — still drawn by the cube's own renderer, its own
// lights and its own grade. There is nothing to match because there is nothing
// to match it TO.
import puppeteer from "puppeteer"
import sharp from "sharp"

const FACES = ["grass", "lava", "snow", "ice", "sand", "brick"]
const W = 520, H = 440, GAP = 4, BAND = 28
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const out = []
for (const f of FACES) {
    const p = await br.newPage()
    const errs = []
    p.on("pageerror", (e) => errs.push(String(e).slice(0, 100)))
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
    await p.goto(`http://127.0.0.1:5177/?world=${f}&fx=0&scramble=0`, { waitUntil: "networkidle2", timeout: 120000 })
    await p.waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })
    await p.evaluate(() => { window.__portal.seek("there", 1); window.__portal.setScroll(0.5) })
    for (let i = 0; i < 5; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    const png = await p.screenshot()
    // How much of the frame is the cube's own black body rather than material.
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    let dark = 0
    for (let i = 0; i < data.length; i += info.channels) {
        if (data[i] + data[i + 1] + data[i + 2] < 90) dark++
    }
    out.push({ f, png, body: (dark / (data.length / info.channels)) * 100, errs })
    await p.close()
    console.log(`  ${f.padEnd(6)} cube body in frame: ${out.at(-1).body.toFixed(1)}%${errs.length ? "  ERRORS" : ""}`)
}
await br.close()
const total = FACES.length * W + (FACES.length - 1) * GAP
const lab = out.map((o, i) => `
  <rect x="${i * (W + GAP)}" y="${H}" width="${W}" height="${BAND}" fill="#0b1720"/>
  <text x="${i * (W + GAP) + 8}" y="${H + 19}" font-family="monospace" font-size="15" font-weight="bold"
        fill="${o.body > 1 ? "#c8442e" : "#ffd166"}">${o.f}  ${o.body.toFixed(1)}% body</text>`).join("")
await sharp({ create: { width: total, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([...out.map((o, i) => ({ input: o.png, left: i * (W + GAP), top: 0 })),
        { input: Buffer.from(`<svg width="${total}" height="${H + BAND}" xmlns="http://www.w3.org/2000/svg">${lab}</svg>`), left: 0, top: 0 }])
    .png().toFile("shots/page-backgrounds.png")
console.log("\nwrote shots/page-backgrounds.png")
