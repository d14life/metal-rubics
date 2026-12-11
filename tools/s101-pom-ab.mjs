// Does parallax actually engage on the sign, or is it silently faded out?
//
// PARALLAX.md's failure #1 is the model for this test: if a deliberate change to
// the parallax makes no difference to the pixels, the effect is not running, and
// no amount of looking at one render will tell you. So render the same pose with
// `?pom=0` and `?pom=1` and diff them.
//
// The specific risk here is not the shader — the sign inherits it working from
// the cube. It is `pomFade`, which kills the march once a pixel's UV footprint
// passes uPomFar (0.090 by default). The cube's UVs span 0..1 across one whole
// face; the sign's come from a Smart-UV atlas whose islands are far smaller, so
// the same on-screen size gives a much larger footprint. That is a silent off.
//
// Also reports the measured footprint, so a fail says WHY rather than just that.
import puppeteer from "puppeteer"
import sharp from "sharp"

const W = 700, H = 620
const POSE = { az: 34, el: 0.16 }

const br = await puppeteer.launch({
    headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

async function shoot(pom) {
    const p = await br.newPage()
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
    await p.goto(`http://127.0.0.1:5177/?model=s101&spin=0&fx=0&pom=${pom}`, {
        waitUntil: "networkidle2", timeout: 180000,
    })
    await p.waitForFunction(() => !!window.__s101, { timeout: 180000, polling: 50 })
    await p.evaluate((a, e) => window.__s101.view(a * Math.PI / 180, e), POSE.az, POSE.el)
    for (let i = 0; i < 10; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    const probe = await p.evaluate(() => window.__s101.uvFootprint?.() ?? null)
    const png = await p.screenshot()
    await p.close()
    return { png, probe }
}

const off = await shoot(0)
const on = await shoot(1)

const raw = async (b) => sharp(b).removeAlpha().raw().toBuffer()
const A = await raw(off.png), B = await raw(on.png)
let diff = 0, moved = 0
for (let i = 0; i < A.length; i += 3) {
    const d = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2])
    diff += d
    if (d > 12) moved++
}
const px = A.length / 3
const meanDiff = diff / px
const pctMoved = (moved / px) * 100

// A visual, because a number that says "it changed" does not say "it changed correctly".
const band = Buffer.from(
    `<svg width="${W * 3}" height="34" xmlns="http://www.w3.org/2000/svg">
      <rect width="${W * 3}" height="34" fill="#0b1720"/>
      <text x="12" y="23" font-family="monospace" font-size="16" font-weight="bold" fill="#ffd166">pom=0 (off)</text>
      <text x="${W + 12}" y="23" font-family="monospace" font-size="16" font-weight="bold" fill="#ffd166">pom=1 (on)</text>
      <text x="${W * 2 + 12}" y="23" font-family="monospace" font-size="16" font-weight="bold" fill="#ffd166">difference x6</text>
    </svg>`)
const dbuf = Buffer.alloc(A.length)
for (let i = 0; i < A.length; i++) dbuf[i] = Math.min(255, Math.abs(A[i] - B[i]) * 6)
await sharp({ create: { width: W * 3, height: H + 34, channels: 3, background: "#0b1720" } })
    .composite([
        { input: off.png, left: 0, top: 34 },
        { input: on.png, left: W, top: 34 },
        { input: await sharp(dbuf, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer(), left: W * 2, top: 34 },
        { input: band, left: 0, top: 0 },
    ]).png().toFile("shots/s101-pom-ab.png")

await br.close()

console.log(`\nmean channel difference : ${meanDiff.toFixed(2)}`)
console.log(`pixels visibly moved    : ${pctMoved.toFixed(1)}%`)
if (on.probe) {
    const { fp, near, far, fade } = on.probe
    console.log(`UV footprint per pixel  : ${fp.toFixed(4)}   (fades ${near}..${far})`)
    console.log(`resulting POM fade      : ${fade.toFixed(3)}   ${fade > 0.9 ? "full strength" : fade > 0.05 ? "PARTIAL" : "OFF"}`)
}
console.log(pctMoved > 3
    ? "\nPARALLAX IS RUNNING - turning it off changes the image."
    : "\nPARALLAX IS NOT DOING ANYTHING - the image is the same with it off.")
console.log("wrote shots/s101-pom-ab.png")
