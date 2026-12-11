// The pre-rendered turntable, verified as a viewer rather than as a folder of
// PNGs: load the page, check every frame arrived, then drag it and confirm the
// picture actually changed.
import puppeteer from "puppeteer"
import sharp from "sharp"
const W = 760, H = 700, GAP = 5, BAND = 34
const br = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"] })
const p = await br.newPage()
const errs = []
p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()) })
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
await p.goto("http://127.0.0.1:5177/?model=s101&render=1&fx=0", { waitUntil: "networkidle2", timeout: 180000 })
await p.waitForFunction(() => /drag to turn|frames missing/.test(document.body.innerText),
                        { timeout: 180000, polling: 100 })
const label = await p.evaluate(() => {
    const m = document.body.innerText.match(/(drag to turn[^\n]*|\d+ of \d+ frames missing[^\n]*)/)
    return m ? m[1] : "(no label)"
})
const shots = []
for (const [dx, name] of [[0, "as loaded"], [-260, "dragged left"], [-520, "dragged further"]]) {
    if (dx) {
        await p.mouse.move(W / 2, H / 2); await p.mouse.down()
        await p.mouse.move(W / 2 + dx, H / 2, { steps: 12 }); await p.mouse.up()
        await new Promise((r) => setTimeout(r, 260))
    }
    shots.push({ name, png: await p.screenshot() })
}
await p.close(); await br.close()

const raw = async (b) => sharp(b).removeAlpha().raw().toBuffer()
const A = await raw(shots[0].png), B = await raw(shots[1].png), C = await raw(shots[2].png)
const moved = (X, Y) => {
    let n = 0
    for (let i = 0; i < X.length; i += 3) {
        if (Math.abs(X[i] - Y[i]) + Math.abs(X[i + 1] - Y[i + 1]) + Math.abs(X[i + 2] - Y[i + 2]) > 14) n++
    }
    return (n / (X.length / 3)) * 100
}
const total = shots.length * W + (shots.length - 1) * GAP
const lab = shots.map((s, i) => `
  <rect x="${i * (W + GAP)}" y="${H}" width="${W}" height="${BAND}" fill="#0b1720"/>
  <text x="${i * (W + GAP) + 10}" y="${H + 23}" font-family="monospace" font-size="15"
        font-weight="bold" fill="#ffd166">${s.name}</text>`).join("")
await sharp({ create: { width: total, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([...shots.map((s, i) => ({ input: s.png, left: i * (W + GAP), top: 0 })),
        { input: Buffer.from(`<svg width="${total}" height="${H + BAND}" xmlns="http://www.w3.org/2000/svg">${lab}</svg>`), left: 0, top: 0 }])
    .png().toFile("shots/s101-turntable.png")

console.log(`\nviewer label     : ${label}`)
console.log(`console errors   : ${errs.length ? errs.slice(0, 3).join(" | ") : "none"}`)
console.log(`drag 1 changed   : ${moved(A, B).toFixed(1)}% of pixels`)
console.log(`drag 2 changed   : ${moved(B, C).toFixed(1)}% of pixels`)
const ok = label.startsWith("drag to turn") && moved(A, B) > 3 && moved(B, C) > 3
console.log(ok ? "\nOK - every frame present and dragging turns the sign"
               : "\nFAIL - see the label and the drag deltas above")
console.log("wrote shots/s101-turntable.png")
