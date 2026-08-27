// What the next page's background actually looks like.
//
// The camera flies into the square and stops. There is no second scene and no
// cut, so there is nothing to match — the background IS the tile, still being
// rendered by the cube's own renderer with its own lights and its own grade.
//
//   node tools/page-bg.mjs [face] [tile 0-8]
import puppeteer from "puppeteer"
import sharp from "sharp"

const face = process.argv[2] ?? "sand"
const tile = process.argv[3] ?? "4"
const extra = process.argv.slice(4).filter(a=>a.includes("=")).join("&")
const W = 900, H = 760
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const p = await br.newPage()
const errs = []
p.on("pageerror", (e) => errs.push(String(e).slice(0, 160)))
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
await p.goto(`http://127.0.0.1:5177/?world=${face}&tile9=${tile}&fx=0&scramble=0${extra?`&${extra}`:""}`, { waitUntil: "networkidle2", timeout: 120000 })
await p.waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })

async function at(scroll) {
    await p.evaluate((s) => { window.__portal.seek("there", 1); window.__portal.setScroll(s) }, scroll)
    for (let i = 0; i < 4; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    return p.screenshot()
}
const top = await at(0)
const bot = await at(1)
const phase = await p.evaluate(() => window.__portal.phase)
await br.close()

const raw = async (b) => sharp(b).greyscale().raw().toBuffer()
const [a, z] = [await raw(top), await raw(bot)]
let diff = 0
for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - z[i])
diff /= a.length

await sharp({ create: { width: W * 2 + 6, height: H, channels: 3, background: "#0b1720" } })
    .composite([{ input: top, left: 0, top: 0 }, { input: bot, left: W + 6, top: 0 }])
    .png().toFile(`shots/page-bg-${face}.png`)

console.log(`${face} sq${tile}: phase="${phase}"  scroll parallax = ${diff.toFixed(2)} mean px`)
console.log(errs.length ? "  ERRORS: " + errs.join(" | ") : "  no page errors")
console.log(`  wrote shots/page-bg-${face}.png  (left: top of page, right: bottom)`)
