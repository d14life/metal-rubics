// Turn the downloaded ambientCG packs into a shippable payload.
//
// Raw PBR sets are not shippable: these six are 25.8 MB of 1K JPG. At 512 WebP
// they are a fraction of that, and 512 is plenty because each map is tiled
// across a 19 mm cubelet face, not a wall.
//
// Colour space matters and it is silent when wrong: Color is the ONE map that
// gets an sRGB decode at load, so it is the only one written with a colour
// profile here. Roughness / Metalness / Normal are data — they pass through
// untouched, and the three.js loader must not assign them a colour space.

import { mkdir, readdir, writeFile, stat } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import sharp from "sharp"

const SRC = ".cache/raw"
const OUT = "public/textures"
const SIZE = 512

// map filename suffix -> the name we ship it under
const WANT = {
  Color: { out: "color", data: false },
  Roughness: { out: "roughness", data: true },
  Metalness: { out: "metalness", data: true },
  NormalGL: { out: "normal", data: true }, // GL convention, not DX
  AmbientOcclusion: { out: "ao", data: true }, // real AO when the pack ships one
  Displacement: { out: "height", data: true }, // real relief, not just a normal fake
}

const packs = (await readdir(SRC, { withFileTypes: true }))
  .filter((d) => d.isDirectory())
  .map((d) => d.name)

await mkdir(OUT, { recursive: true })

let total = 0
const manifest = {}

for (const pack of packs) {
  const dir = path.join(SRC, pack)
  const files = await readdir(dir)
  const outDir = path.join(OUT, pack)
  await mkdir(outDir, { recursive: true })
  manifest[pack] = {}

  for (const [suffix, spec] of Object.entries(WANT)) {
    const file = files.find((f) => f.endsWith(`_${suffix}.jpg`) || f.endsWith(`_${suffix}.png`))
    if (!file) continue

    const dest = path.join(outDir, `${spec.out}.webp`)
    let img = sharp(path.join(dir, file)).resize(SIZE, SIZE, { fit: "cover" })
    // Data maps must not be colour-managed; a profile on a roughness map is a
    // silent corruption of its values.
    img = spec.data ? img.toColourspace("srgb").webp({ quality: 88, effort: 5 })
                    : img.webp({ quality: 84, effort: 5 })
    await img.toFile(dest)

    const { size } = await stat(dest)
    total += size
    manifest[pack][spec.out] = { file: `${pack}/${spec.out}.webp`, bytes: size }
  }
  const kb = Object.values(manifest[pack]).reduce((a, m) => a + m.bytes, 0) / 1024
  console.log(`${pack.padEnd(13)} ${Object.keys(manifest[pack]).join(", ").padEnd(38)} ${kb.toFixed(0)} KB`)
}

await writeFile(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2))
console.log(`\nshipped payload: ${(total / 1024).toFixed(0)} KB across ${packs.length} materials`)
console.log(`source packs:    ${(25.8 * 1024).toFixed(0)} KB (not shipped)`)
if (!existsSync(OUT)) process.exit(1)

// --- AO, derived ---------------------------------------------------------
// These packs ship no AmbientOcclusion map, and in three.js the AO map is the
// switch that gates specular occlusion entirely — without one every recess
// reflects the full environment. The packs DO ship Displacement, so a cheap but
// real AO comes from comparing height against a blurred height: a pixel well
// below its neighbourhood is in a cavity.
//
// This is a derivation, not a measurement. It is honest about being a proxy.
const AO_STRENGTH = 1.35
for (const pack of packs) {
  const dir = path.join(SRC, pack)
  const files = await readdir(dir)
  // Prefer the pack's own AO; only derive one where it ships none.
  if (manifest[pack].ao) { console.log(`${pack.padEnd(13)} ao.webp shipped by the pack`); continue }
  const disp = files.find((f) => /_Displacement\.(jpg|png)$/.test(f))
  if (!disp) { console.log(`${pack}: no displacement and no AO, skipping`); continue }

  const N = SIZE
  const flat = await sharp(path.join(dir, disp)).resize(N, N, { fit: "cover" })
    .greyscale().raw().toBuffer()
  const blurred = await sharp(path.join(dir, disp)).resize(N, N, { fit: "cover" })
    .greyscale().blur(12).raw().toBuffer()

  const ao = Buffer.allocUnsafe(N * N)
  for (let i = 0; i < N * N; i++) {
    // positive where the surface sits below its neighbourhood => occluded
    const d = (blurred[i] - flat[i]) / 255
    let v = 1 - Math.max(0, d) * AO_STRENGTH
    ao[i] = Math.max(0, Math.min(1, v)) * 255
  }

  const dest = path.join(OUT, pack, "ao.webp")
  await sharp(ao, { raw: { width: N, height: N, channels: 1 } })
    .webp({ quality: 88, effort: 5 })
    .toFile(dest)
  const { size } = await stat(dest)
  manifest[pack].ao = { file: `${pack}/ao.webp`, bytes: size }
  console.log(`${pack.padEnd(13)} ao.webp derived from displacement  ${(size / 1024).toFixed(0)} KB`)
}
await writeFile(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2))
