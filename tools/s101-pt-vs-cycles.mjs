// The path traced browser view against the Blender frame it is trying to match.
// Convergence is measured, not eyeballed: sample count at fixed wall-clock times
// says whether a tuning change made it resolve faster or just look different.
import puppeteer from "puppeteer"
import sharp from "sharp"
const W = 760, H = 760, GAP = 5, BAND = 36
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const p = await br.newPage()
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
await p.goto("http://127.0.0.1:5177/?model=s101&spin=0&fx=0&pt=1",
             { waitUntil: "networkidle2", timeout: 240000 })
await p.waitForFunction(() => !!window.__s101, { timeout: 240000, polling: 50 })
// Frame 0 of the Blender turntable is dead front; match it.
await p.evaluate(() => window.__s101.view(0, 13 * Math.PI / 180))
const marks = []
for (const t of [5000, 15000, 30000]) {
    await new Promise((r) => setTimeout(r, t - (marks.at(-1)?.t ?? 0)))
    marks.push({ t, s: await p.evaluate(() => window.__s101pt?.samples ?? 0) })
}
const shot = await p.screenshot()
await p.close(); await br.close()

const blender = await sharp("../s101/blender/../../metal-rubics/public/turntable/f00.png")
    .resize(W, H, { fit: "contain", background: "#8a97a1" }).png().toBuffer()
const lab = `<svg width="${W * 2 + GAP}" height="${BAND}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${W * 2 + GAP}" height="${BAND}" fill="#0b1720"/>
  <text x="12" y="24" font-family="monospace" font-size="16" font-weight="bold" fill="#7fd8e8">browser path tracer · ${marks.at(-1).s} samples</text>
  <text x="${W + 12 + GAP}" y="24" font-family="monospace" font-size="16" font-weight="bold" fill="#ffd166">Blender Cycles · reference</text>
</svg>`
await sharp({ create: { width: W * 2 + GAP, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([{ input: shot, left: 0, top: BAND },
                { input: blender, left: W + GAP, top: BAND },
                { input: Buffer.from(lab), left: 0, top: 0 }])
    .png().toFile("shots/s101-pt-vs-cycles.png")
console.log("\nconvergence:")
for (const m of marks) console.log(`  ${(m.t / 1000).toString().padStart(2)}s  ${m.s} samples`)
console.log("\nwrote shots/s101-pt-vs-cycles.png")
