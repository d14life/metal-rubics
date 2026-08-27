// Every frame of the transition, rendered at an EXACT time and looked at.
//
// Filming at a fixed interval samples wherever the screenshots happen to land
// and silently skips the rest — which is how the cut went unexamined for so
// long. `seek()` stops the portal's clock, so each frame here is rendered at a
// time chosen rather than caught, and the same list comes back identically on
// every run.
//
// Two sheets, because they answer different questions:
//   dive     does the approach accelerate smoothly and stay on the tile?
//   arrive   does the pull-out read as one move, or does it lurch?
//
//   node tools/portal-frames.mjs
import puppeteer from "puppeteer"
import sharp from "sharp"
import { writeFile } from "node:fs/promises"
import { mkdir } from "node:fs/promises"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
// Anything on the command line is appended to the query, so a one-variable
// A/B needs no edit here:  node tools/portal-frames.mjs rig=0 pomshadow=0.75
// Command-line pairs are MERGED over the defaults rather than appended, because
// URLSearchParams.get returns the FIRST match — so an appended `world=ice` is
// silently ignored behind the default `world=sand`, and the tool reports on the
// scene you were trying to replace while looking like it worked.
function query() {
    const q = new URLSearchParams({ world: "sand", fx: "0", scramble: "0" })
    for (const a of process.argv.slice(2)) {
        const i = a.indexOf("=")
        if (i > 0) q.set(a.slice(0, i), a.slice(i + 1))
    }
    return q.toString()
}
const W = 640, H = 560
await mkdir("shots", { recursive: true })

const b = await puppeteer.launch({
    headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})
const p = await b.newPage()
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
await p.goto(`${BASE}?${query()}`, { waitUntil: "networkidle2", timeout: 120000 })
await p.waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })

async function shoot(phase, t) {
    await p.evaluate(([ph, tt]) => window.__portal.seek(ph, tt), [phase, t])
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    return p.screenshot()
}

/** Mean brightness and contrast, so a lurch shows as a number too. */
async function stats(png) {
    const st = await sharp(png).greyscale().stats()
    const c = st.channels[0]
    return { mean: c.mean, sd: c.stdev }
}

async function sheet(phase, times, file, cols) {
    const shots = []
    for (const t of times) shots.push({ t, png: await shoot(phase, t) })
    console.log("")
    console.log(`${phase}:`)
    let prev = null
    const measured = []
    for (const s of shots) {
        const st = await stats(s.png)
        // Frame-to-frame jump in mean brightness. A smooth move changes
        // gradually; a lurch or a pop shows up here before the eye finds it.
        const jump = prev === null ? 0 : Math.abs(st.mean - prev)
        prev = st.mean
        measured.push({ t: s.t, mean: st.mean, sd: st.sd, jump })
        console.log(`  t=${s.t.toFixed(2)}   mean ${st.mean.toFixed(1).padStart(5)}   sd ${st.sd.toFixed(1).padStart(5)}` +
            `   jump ${jump.toFixed(1).padStart(5)}${jump > 18 ? "   <-- LURCH" : ""}`)
    }
    const rows = Math.ceil(shots.length / cols)
    const TH = 200, TW = Math.round((TH * W) / H)
    const tiles = []
    for (const s of shots) tiles.push(await sharp(s.png).resize(TW, TH).png().toBuffer())
    await sharp({ create: { width: cols * TW + (cols - 1) * 3, height: rows * TH + (rows - 1) * 3, channels: 3, background: "#0b1720" } })
        .composite(tiles.map((input, i) => ({ input, left: (i % cols) * (TW + 3), top: Math.floor(i / cols) * (TH + 3) })))
        .png().toFile(file)
    console.log(`  wrote ${file}`)

    // The numbers beside the sheet, so anything that annotates these frames
    // reads the measurement rather than carrying a copy of it. A second copy is
    // a second source of truth, and this project has a list of what that costs.
    const json = file.replace(/\.png$/, ".json")
    await writeFile(json, JSON.stringify({ phase, cols, frames: measured }, null, 2))
    console.log(`  wrote ${json}`)
}

const dive = []
for (let t = 0; t <= 1.0001; t += 1 / 11) dive.push(Math.min(1, t))
await sheet("diving", dive, "shots/frames-dive.png", 6)

const arrive = []
for (let t = 0; t <= 1.0001; t += 1 / 11) arrive.push(Math.min(1, t))
await sheet("arriving", arrive, "shots/frames-arrive.png", 6)

await p.close()
await b.close()
