// The cut, for all six faces, as pairs you can look at.
//
// The gate this exists for: the join used to be a true match cut on ONE face
// and a dissolve on the other five, because the destination was a hand-built
// desert. Now the destination is the tile continued, so all six should be a
// match — and "should" is not a thing this project accepts without a sheet.
import { execFileSync } from "node:child_process"
import sharp from "sharp"

const FACES = ["grass", "lava", "snow", "ice", "sand", "brick"]
const W = 900, H = 820, C = 330, GAP = 4, BAND = 30
const cols = []
for (const f of FACES) {
    execFileSync("node", ["tools/cut-check.mjs", `world=${f}`], { stdio: "ignore" })
    const box = { left: Math.round(W / 2 - C / 2), top: Math.round(H / 2 - C / 2), width: C, height: C }
    cols.push({
        f,
        a: await sharp("shots/cut-before.png").extract(box).png().toBuffer(),
        b: await sharp("shots/cut-after.png").extract(box).png().toBuffer(),
    })
    process.stdout.write(`  ${f}\n`)
}
const total = FACES.length * C + (FACES.length - 1) * GAP
const height = 2 * C + GAP + BAND
const labels = cols.map((c, i) =>
    `<rect x="${i * (C + GAP)}" y="${2 * C + GAP}" width="${C}" height="${BAND}" fill="#0b1720"/>
     <text x="${i * (C + GAP) + 8}" y="${2 * C + GAP + 21}" font-family="monospace" font-size="16"
           font-weight="bold" fill="#ffd166">${c.f}</text>`).join("")
await sharp({ create: { width: total, height, channels: 3, background: "#0b1720" } })
    .composite([
        ...cols.map((c, i) => ({ input: c.a, left: i * (C + GAP), top: 0 })),
        ...cols.map((c, i) => ({ input: c.b, left: i * (C + GAP), top: C + GAP })),
        { input: Buffer.from(`<svg width="${total}" height="${height}" xmlns="http://www.w3.org/2000/svg">${labels}</svg>`), left: 0, top: 0 },
    ])
    .png().toFile("shots/face-cuts.png")
console.log("\nwrote shots/face-cuts.png — top row the tile, bottom row the world")
