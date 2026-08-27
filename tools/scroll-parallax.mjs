// Does the background actually parallax when the page scrolls?
//
// The whole argument for rendering a page background in 3D is that it has depth
// a flat image cannot have, and the only way anyone can SEE that depth is if it
// moves relative to the viewer. So this is not a nice-to-have check: if these
// two frames are identical, the 3D is buying nothing and the background should
// be a JPEG.
//
//   node tools/scroll-parallax.mjs [face]
import puppeteer from "puppeteer"
import sharp from "sharp"

const face = process.argv[2] ?? "sand"
const W = 800, H = 700
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const p = await br.newPage()
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
await p.goto(`http://127.0.0.1:5177/?world=${face}&fx=0&scramble=0`, { waitUntil: "networkidle2", timeout: 120000 })
await p.waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })
await p.evaluate(() => window.__portal.seek("there", 1))

async function at(t) {
    await p.evaluate((v) => window.__portal.setScroll(v), t)
    for (let i = 0; i < 3; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    return p.screenshot()
}
const top = await at(0)
const bottom = await at(1)
await br.close()

const raw = async (b) => sharp(b).greyscale().raw().toBuffer()
const [a, z] = [await raw(top), await raw(bottom)]
let diff = 0
for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - z[i])
diff /= a.length

await sharp({ create: { width: W * 2 + 6, height: H, channels: 3, background: "#0b1720" } })
    .composite([{ input: top, left: 0, top: 0 }, { input: bottom, left: W + 6, top: 0 }])
    .png().toFile(`shots/scroll-${face}.png`)

console.log(`${face}: mean absolute pixel difference top-of-page vs bottom-of-page = ${diff.toFixed(2)}`)
console.log(diff > 3
    ? "  the background moves. the 3D is doing something a flat image could not."
    : "  the background is NOT moving — the 3D is buying nothing here.")
console.log(`  wrote shots/scroll-${face}.png`)
