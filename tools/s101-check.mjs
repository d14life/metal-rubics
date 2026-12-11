// The 101 solutions sign, at four bearings, with the slot split proved.
//
// Two things this has to show, because both are claims that a screenshot of one
// pose cannot support:
//
//   1. The numerals and the wordmark are on DIFFERENT materials. They share a
//      front plane, so an axis-to-slot mapping would put them on one — the whole
//      point of routing the wordmark through the unseen back slot is that it
//      does not. If both parts wear the same texture here, the split is broken.
//   2. The parallax is real. POM only reads as depth when the camera moves
//      relative to the surface, so the bearings have to differ enough for high
//      and low parts to slide past each other.
//
// Run the dev server first, then: node tools/s101-check.mjs
import puppeteer from "puppeteer"
import sharp from "sharp"

const W = 620, H = 560, GAP = 5, BAND = 40
const VIEWS = [
    ["0", "front"],
    ["28", "+28°"],
    ["-28", "−28°"],
    ["62", "+62°, grazing"],
]

const br = await puppeteer.launch({
    headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

const shots = []
let slots = null
for (const [az, label] of VIEWS) {
    const p = await br.newPage()
    p.on("console", (m) => {
        const t = m.text()
        if (t.includes("triangles per slot")) console.log("   " + t)
    })
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
    await p.goto(`http://127.0.0.1:5177/?model=s101&spin=0&fx=0&az=${az}`, {
        waitUntil: "networkidle2", timeout: 180000,
    })
    // The sign is only on screen once the GLB has landed and been bucketed.
    await p.waitForFunction(() => !!window.__s101, { timeout: 180000, polling: 50 })
    if (!slots) slots = await p.evaluate(() => window.__s101.slots)
    await p.evaluate((a) => window.__s101.view(Number(a) * Math.PI / 180, 0.14), az)
    for (let i = 0; i < 8; i++) await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
    shots.push({ label, png: await p.screenshot() })
    await p.close()
    console.log(`  ${label}`)
}
await br.close()

const total = VIEWS.length * W + (VIEWS.length - 1) * GAP
const lab = shots.map((s, i) => `
  <rect x="${i * (W + GAP)}" y="${H}" width="${W}" height="${BAND}" fill="#0b1720"/>
  <text x="${i * (W + GAP) + 10}" y="${H + 26}" font-family="monospace" font-size="17"
        font-weight="bold" fill="#ffd166">${s.label}</text>`).join("")

await sharp({ create: { width: total, height: H + BAND, channels: 3, background: "#0b1720" } })
    .composite([
        ...shots.map((s, i) => ({ input: s.png, left: i * (W + GAP), top: 0 })),
        { input: Buffer.from(`<svg width="${total}" height="${H + BAND}" xmlns="http://www.w3.org/2000/svg">${lab}</svg>`), left: 0, top: 0 },
    ])
    .png().toFile("shots/s101-sign.png")

console.log("\nslot occupancy (triangles):")
for (const [part, counts] of Object.entries(slots ?? {})) {
    console.log(`  ${part.padEnd(9)} ${counts.map((n, i) => `${i}:${n}`).join("  ")}`)
}
const num = slots?.numerals ?? [], word = slots?.wordmark ?? []
const used = (a) => a.map((n, i) => (n > 0 ? i : -1)).filter((i) => i >= 0)
const nu = used(num), wu = used(word)
const shared = nu.some((i) => wu.includes(i))
console.log(`  101 uses slot(s) ${nu.join(",")} | solutions uses slot(s) ${wu.join(",")}`)
console.log(nu.length === 1 && wu.length === 1 && !shared
    ? "  OK - exactly two materials, one per sign"
    : shared ? "  FAIL - a slot carries both parts, so they cannot differ"
             : "  FAIL - a part is split across more than one slot")
console.log("\nwrote shots/s101-sign.png")
