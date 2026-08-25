// Official pack preview vs. what it became on the cube.
//
// ambientCG renders every material on a sphere under a neutral studio light.
// That render is the honest "before" — it is the pack, untouched by any of my
// tuning. Putting it directly above my face render makes the gap between the
// two visible, which is the only way to tell a bad PACK from bad HANDLING.
//
//   node tools/compare-packs.mjs

import { readFile, writeFile, mkdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import sharp from "sharp"

const CELL = 420
const PAD = 16
const LABEL = 54

const catalog = JSON.parse(await readFile("public/catalog.json", "utf8"))
const byId = new Map(catalog.assets.map((a) => [a.id, a]))

// face order as shipped, +x -x +y -y +z -z
const FACES = [
  { pack: "Grass001", shot: "shots/face0.png", meant: "grass" },
  { pack: "Lava004", shot: "shots/face1.png", meant: "lava" },
  { pack: "Snow010A", shot: "shots/face2.png", meant: "snow" },
  { pack: "Ice003", shot: "shots/face3.png", meant: "water" },
  { pack: "Ground054", shot: "shots/face4.png", meant: "sand" },
  { pack: "Bricks097", shot: "shots/face5.png", meant: "brick" },
]

await mkdir(".cache/previews", { recursive: true })

async function preview(id) {
  const file = `.cache/previews/${id}.webp`
  if (!existsSync(file)) {
    const a = byId.get(id)
    if (!a?.big) throw new Error(`${id} is not in the catalogue`)
    const buf = Buffer.from(await (await fetch(a.big)).arrayBuffer())
    await writeFile(file, buf)
  }
  return file
}

const cols = FACES.length
const W = PAD + cols * (CELL + PAD)
const H = LABEL + PAD + CELL + PAD + CELL + PAD + LABEL

const layers = []
const svgText = []

svgText.push(
  `<text x="${PAD}" y="34" font-family="Segoe UI,sans-serif" font-size="21" font-weight="700" fill="#dff6ff">THE PACK, AS AMBIENTCG RENDERS IT  —  and underneath, what it became on the cube</text>`
)

for (let i = 0; i < cols; i++) {
  const f = FACES[i]
  const x = PAD + i * (CELL + PAD)
  const a = byId.get(f.pack)

  const src = await preview(f.pack)
  layers.push({
    input: await sharp(src).resize(CELL, CELL, { fit: "cover" }).png().toBuffer(),
    left: x,
    top: LABEL + PAD,
  })

  // my render, centre-cropped to the face
  const shot = sharp(f.shot)
  const meta = await shot.metadata()
  const side = Math.round(Math.min(meta.width, meta.height) * 0.62)
  layers.push({
    input: await sharp(f.shot)
      .extract({
        left: Math.round((meta.width - side) / 2),
        top: Math.round((meta.height - side) / 2),
        width: side,
        height: side,
      })
      .resize(CELL, CELL)
      .png()
      .toBuffer(),
    left: x,
    top: LABEL + PAD + CELL + PAD,
  })

  const y = H - 20
  svgText.push(
    `<text x="${x}" y="${y - 20}" font-family="Segoe UI,sans-serif" font-size="19" font-weight="700" fill="#f2f7f5">${a.name}</text>`,
    `<text x="${x}" y="${y}" font-family="Consolas,monospace" font-size="13" fill="#8fa6b4">${a.category} · ${a.mm ?? "?"} mm · meant to read as ${f.meant}</text>`
  )
}

const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${svgText.join("")}</svg>`

await sharp({
  create: { width: W, height: H, channels: 3, background: "#0b1720" },
})
  .composite([...layers, { input: Buffer.from(svg), left: 0, top: 0 }])
  .png()
  .toFile("shots/pack-vs-render.png")

console.log(`shots/pack-vs-render.png  ${W}x${H}`)
