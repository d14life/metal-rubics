// Fetch real HDR environments from Poly Haven.
//
// This is the difference between our render and the preview spheres on the
// library's own site. Those are path-traced in Cycles under a 32-bit float
// HDRI whose light sources are far brighter than white. Ours was lit by a
// gradient painted onto a 2D canvas — an 8-bit sRGB image, where the brightest
// possible pixel is 1.0. A specular highlight is a reflection of something
// brighter than the surface: if nothing in the environment exceeds white, the
// highlight cannot exist, and no amount of material tuning invents it.
//
//   node tools/hdri.mjs            # the curated set
//   node tools/hdri.mjs --all-studio
//   node tools/hdri.mjs sunset_jhbcentral kloofendal_43d_clear

import { mkdir, writeFile, stat } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"

const OUT = "public/hdri"
const RES = "1k" // 2k quadruples the payload for a probe we then blur to 64 faces

// Chosen for what they do to a hard-edged object, not for prettiness. A studio
// HDRI carries actual softboxes — bright rectangles that read as a highlight
// with a shape, which is the thing a gradient can never give you.
const CURATED = [
  "photo_studio_01", // broad key, classic product light
  "studio_small_03", // tighter, harder falloff
  "brown_photostudio_02", // warm key against a dark surround
  "peppermint_powerplant", // industrial, strong directional
  "kloofendal_43d_clear", // clear daylight, hard sun
  "moonless_golf", // near-black with a low warm rim
  "dikhololo_night", // night, cool and dim
  "studio_country_hall", // large soft source, architectural
]

const args = process.argv.slice(2)
const all = args.includes("--all-studio")
const named = args.filter((a) => !a.startsWith("--"))

const assets = await (await fetch("https://api.polyhaven.com/assets?type=hdris")).json()

let ids = named.length ? named : CURATED
if (all) {
  ids = Object.keys(assets).filter((id) => (assets[id].categories ?? []).includes("studio"))
}
ids = ids.filter((id) => {
  if (assets[id]) return true
  console.log(`skipping ${id}: not in the Poly Haven HDRI library`)
  return false
})

await mkdir(OUT, { recursive: true })

const index = []
for (const id of ids) {
  const a = assets[id]
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()
  const url = files.hdri?.[RES]?.hdr?.url
  if (!url) {
    console.log(`skipping ${id}: no ${RES} .hdr`)
    continue
  }

  const dest = path.join(OUT, `${id}.hdr`)
  if (!existsSync(dest)) {
    const res = await fetch(url)
    if (!res.ok) {
      console.log(`skipping ${id}: ${res.status}`)
      continue
    }
    await writeFile(dest, Buffer.from(await res.arrayBuffer()))
  }
  const { size } = await stat(dest)

  index.push({
    id,
    name: a.name,
    file: `hdri/${id}.hdr`,
    kb: Math.round(size / 1024),
    // Poly Haven publishes the capture's measured EV, which is the honest way
    // to normalise two environments against each other instead of eyeballing.
    ev: a.evs_cap ?? null,
    whitebalance: a.whitebalance ?? null,
    categories: a.categories ?? [],
    thumb: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=256&height=256`,
    link: `https://polyhaven.com/a/${id}`,
    author: Object.keys(a.authors ?? {}).join(", "),
  })
  console.log(`${id.padEnd(26)} ${String(Math.round(size / 1024)).padStart(5)} KB  EV ${a.evs_cap ?? "?"}`)
}

await writeFile(path.join(OUT, "index.json"), JSON.stringify(index, null, 2))
const total = index.reduce((n, h) => n + h.kb, 0)
console.log(`\n${index.length} environments, ${(total / 1024).toFixed(1)} MB on disk -> ${OUT}/index.json`)
console.log(`Only the ONE chosen at runtime is fetched by the page.`)
