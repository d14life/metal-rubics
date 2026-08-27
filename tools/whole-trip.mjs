// The WHOLE trip on one sheet: the dive and the arrival, numbered end to end.
//
// The arrival strip alone kept producing the wrong conversation. "Stop at frame
// 8" is ambiguous when frame 8 of what — the arrival is half the move, and its
// frame 1 is already a full second of falling into the story. Numbering restarts
// at the cut, so the two halves get discussed as if they were separate shots.
//
// Here they are one sequence, 1 to 24, with the cut marked where it falls.
//
//   node tools/whole-trip.mjs
import sharp from "sharp"
import { readFile } from "node:fs/promises"

const DIVE = "shots/frames-dive.png"
const ARRIVE = "shots/frames-arrive.png"
const OUT = "shots/whole-trip.png"
const COLS = 6, GAP = 3, BAND = 44
/** Below this a frame is indistinguishable from the one before it. */
const DEAD = 1.0

const dive = JSON.parse(await readFile("shots/frames-dive.json", "utf8")).frames
const arrive = JSON.parse(await readFile("shots/frames-arrive.json", "utf8")).frames
const CUT = dive.length // the index the arrival starts at

const meta = await sharp(DIVE).metadata()
const TW = Math.round((meta.width - (COLS - 1) * GAP) / COLS)
const TH = Math.round((meta.height - (Math.ceil(dive.length / COLS) - 1) * GAP) / Math.ceil(dive.length / COLS))

/** Pull every tile out of the two sheets, in order. */
const tiles = []
for (const [src, list] of [[DIVE, dive], [ARRIVE, arrive]]) {
    for (let i = 0; i < list.length; i++) {
        const c = i % COLS
        const r = Math.floor(i / COLS)
        tiles.push(await sharp(src)
            .extract({ left: c * (TW + GAP), top: r * (TH + GAP), width: TW, height: TH })
            .toBuffer())
    }
}
const frames = [...dive.map((f) => ({ ...f, phase: "dive" })), ...arrive.map((f) => ({ ...f, phase: "arrive" }))]

const ROWS = Math.ceil(frames.length / COLS)
const W = COLS * TW + (COLS - 1) * GAP
const H = ROWS * (TH + BAND) + (ROWS - 1) * GAP

const labels = []
for (let i = 0; i < frames.length; i++) {
    const c = i % COLS
    const r = Math.floor(i / COLS)
    const x = c * (TW + GAP)
    const y = r * (TH + BAND + GAP)
    const f = frames[i]
    const dead = f.jump < DEAD && i !== 0 && i !== CUT
    const tint = f.phase === "dive" ? "#7fd1ff" : "#ffd166"
    labels.push(`
      <rect x="${x}" y="${y + TH}" width="${TW}" height="${BAND}" fill="#0b1720"/>
      <text x="${x + 8}" y="${y + TH + 19}" font-family="monospace" font-size="16" font-weight="bold"
            fill="${tint}">${i + 1}. ${f.phase}</text>
      <text x="${x + 8}" y="${y + TH + 37}" font-family="monospace" font-size="14"
            fill="${dead ? "#c8442e" : "#2e7d4f"}">change ${f.jump.toFixed(1)}${dead ? "  DEAD" : ""}</text>
      <text x="${x + TW - 8}" y="${y + TH + 37}" text-anchor="end" font-family="monospace" font-size="13"
            fill="#7f8c99">t=${f.t.toFixed(2)}</text>`)
    // The join, which is the only frame boundary that matters.
    if (i === CUT) {
        labels.push(`<rect x="${x - 2}" y="${y - 2}" width="${TW + 4}" height="${TH + BAND + 4}"
                       fill="none" stroke="#ff5c5c" stroke-width="4"/>
                     <text x="${x + TW / 2}" y="${y + 22}" text-anchor="middle" font-family="monospace"
                           font-size="16" font-weight="bold" fill="#ff5c5c">THE CUT</text>`)
    }
}

await sharp({ create: { width: W, height: H, channels: 3, background: "#0b1720" } })
    .composite([
        ...tiles.map((input, i) => ({
            input,
            left: (i % COLS) * (TW + GAP),
            top: Math.floor(i / COLS) * (TH + BAND + GAP),
        })),
        { input: Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${labels.join("")}</svg>`), left: 0, top: 0 },
    ])
    .png().toFile(OUT)

console.log(`wrote ${OUT}`)
console.log("")
console.log(`  ${frames.length} frames, the cut at ${CUT + 1}`)
console.log(`  dive    peak change ${Math.max(...dive.map((f) => f.jump)).toFixed(1)}`)
console.log(`  arrive  peak change ${Math.max(...arrive.map((f) => f.jump)).toFixed(1)}`)
