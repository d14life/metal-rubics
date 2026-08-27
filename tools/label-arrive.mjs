// Number the arrival frames and print how much each one actually changes.
//
// "The move ends at 64% of the phase" is a true statement nobody can act on.
// This puts the frame number on the frame, and the per-frame change under it,
// so the dead tail is something you can point at rather than something you have
// to take on trust.
//
//   node tools/label-arrive.mjs
import sharp from "sharp"
import { readFile } from "node:fs/promises"

const SRC = "shots/frames-arrive.png"
const OUT = "shots/frames-arrive-labelled.png"
const COLS = 6, ROWS = 2, GAP = 3
const BAND = 46

// Read from the measurement rather than copied out of it. A second copy of a
// number is a second source of truth, and this repo has a list of what that
// costs. `node tools/portal-frames.mjs` writes the json beside the sheet.
const MEASURED = JSON.parse(await readFile("shots/frames-arrive.json", "utf8")).frames
const JUMP = MEASURED.map((f) => f.jump)
const T = MEASURED.map((f) => f.t)
/** Below this a frame is indistinguishable from the one before it. */
const DEAD = 1.0

/** The last frame that still moves. Found, not assumed. */
const LAST_MOVING = JUMP.reduce((last, j, i) => (j >= DEAD ? i : last), 0)

const meta = await sharp(SRC).metadata()
const TW = Math.round((meta.width - (COLS - 1) * GAP) / COLS)
const TH = Math.round((meta.height - (ROWS - 1) * GAP) / ROWS)

const rows = []
for (let r = 0; r < ROWS; r++) {
    const strip = await sharp(SRC)
        .extract({ left: 0, top: r * (TH + GAP), width: meta.width, height: TH })
        .toBuffer()
    rows.push(strip)
}

const H = ROWS * (TH + BAND + GAP)
const parts = []
for (let r = 0; r < ROWS; r++) {
    parts.push({ input: rows[r], left: 0, top: r * (TH + BAND + GAP) })
}

const labels = []
for (let i = 0; i < COLS * ROWS; i++) {
    const c = i % COLS
    const r = Math.floor(i / COLS)
    const dead = JUMP[i] < DEAD && i > 0
    const fill = dead ? "#c8442e" : "#2e7d4f"
    labels.push(`
      <rect x="${c * (TW + GAP)}" y="${r * (TH + BAND + GAP) + TH}" width="${TW}" height="${BAND}" fill="#0b1720"/>
      <text x="${c * (TW + GAP) + 8}" y="${r * (TH + BAND + GAP) + TH + 20}"
            font-family="monospace" font-size="17" font-weight="bold" fill="#ffffff">frame ${i + 1}</text>
      <text x="${c * (TW + GAP) + 8}" y="${r * (TH + BAND + GAP) + TH + 39}"
            font-family="monospace" font-size="15" fill="${fill}">change ${JUMP[i].toFixed(1)}${dead ? "  DEAD" : ""}</text>
      <text x="${c * (TW + GAP) + TW - 8}" y="${r * (TH + BAND + GAP) + TH + 39}"
            text-anchor="end" font-family="monospace" font-size="14" fill="#7f8c99">t=${T[i].toFixed(2)}</text>`)
    // The last frame that still changes by more than the dead threshold.
    if (i === LAST_MOVING) {
        labels.push(`<rect x="${c * (TW + GAP)}" y="${r * (TH + BAND + GAP)}" width="${TW}" height="${TH + BAND}"
                       fill="none" stroke="#ffd166" stroke-width="4"/>`)
    }
}

const svg = Buffer.from(
    `<svg width="${meta.width}" height="${H}" xmlns="http://www.w3.org/2000/svg">${labels.join("")}</svg>`
)

await sharp({ create: { width: meta.width, height: H, channels: 3, background: "#0b1720" } })
    .composite([...parts, { input: svg, left: 0, top: 0 }])
    .png()
    .toFile(OUT)

console.log(`wrote ${OUT}`)
console.log("")
const dead = JUMP.filter((j, i) => i > 0 && j < DEAD).length
console.log(`  last frame that still moves: ${LAST_MOVING + 1} of ${JUMP.length} (highlighted)`)
console.log(`  ${dead} held frames, peak change ${Math.max(...JUMP).toFixed(1)}`)
