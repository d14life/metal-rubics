// Build a browsable index of every CC0 PBR material we can reach, from both
// libraries, in one shape.
//
// The point is that a pack gets LOOKED AT before it goes on the cube. Both
// sites render an official preview for every material and serve it from a CDN,
// so the picker shows the real thing rather than my description of it. Only
// metadata is cached here — thumbnails load straight from the CDN as ordinary
// <img> requests, which needs no download and no CORS.
//
//   node tools/catalog.mjs
//
// Unified record:
//   { src, id, name, category, tags, thumb, big, maps, mm, pop, link, author }
// `maps` is normalised to our own names (color/roughness/normal/ao/height/
// metalness) so the baker and the picker never branch on the source.

import { writeFile, readFile, mkdir } from "node:fs/promises"
import { existsSync } from "node:fs"

const OUT = "public/catalog.json"
const CACHE = ".cache/ph-files.json"

/** Run `fn` over `items` with a fixed number of workers. */
async function pool(items, n, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++
        try {
          out[k] = await fn(items[k], k)
        } catch {
          out[k] = null
        }
      }
    })
  )
  return out
}

// --- Poly Haven ----------------------------------------------------------
// Individual map files per asset, so no archive to unpack — the baker can pull
// exactly the maps it wants. Their `files` endpoint is one call per asset,
// which is why the result is cached: it is the slow half of this script.

const PH_MAP = {
  Diffuse: "color",
  Rough: "roughness",
  nor_gl: "normal", // GL convention, matching what three.js expects
  AO: "ao",
  Displacement: "height",
  Metal: "metalness",
}

async function polyhaven() {
  const assets = await (await fetch("https://api.polyhaven.com/assets?type=textures")).json()
  const ids = Object.keys(assets)
  console.log(`poly haven: ${ids.length} textures, resolving file lists…`)

  await mkdir(".cache", { recursive: true })
  const cache = existsSync(CACHE) ? JSON.parse(await readFile(CACHE, "utf8")) : {}
  const missing = ids.filter((id) => !cache[id])

  if (missing.length) {
    let done = 0
    const got = await pool(missing, 12, async (id) => {
      const f = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()
      process.stdout.write(`\r  ${++done}/${missing.length}`)
      return f
    })
    missing.forEach((id, k) => {
      if (!got[k]) return
      // Keep only the 1k jpg url per map we care about — the rest is noise and
      // this file is committed to .cache, not shipped.
      const slim = {}
      for (const [phName, ours] of Object.entries(PH_MAP)) {
        const url = got[k][phName]?.["1k"]?.jpg?.url
        if (url) slim[ours] = url
      }
      cache[id] = slim
    })
    await writeFile(CACHE, JSON.stringify(cache))
    process.stdout.write("\n")
  }

  const out = []
  for (const id of ids) {
    const a = assets[id]
    const files = cache[id] ?? {}
    if (!files.color) continue // no albedo, not a material we can use
    out.push({
      src: "ph",
      id,
      name: a.name,
      // Poly Haven's `category` is a slash path; the first segment is the useful
      // bucket and the tail is over-specific for a filter chip.
      category: (a.category?.split("/")[0] ?? a.categories?.[0] ?? "Other").trim(),
      tags: [...new Set([...(a.tags ?? []), ...(a.categories ?? [])])],
      thumb: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=256&height=256`,
      big: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=720&height=720`,
      maps: Object.keys(files),
      files,
      mm: a.dimensions?.[0] ?? null,
      pop: a.download_count ?? 0,
      link: `https://polyhaven.com/a/${id}`,
      author: Object.keys(a.authors ?? {}).join(", "),
      desc: a.description ?? "",
    })
  }
  return out
}

// --- ambientCG -----------------------------------------------------------
// One zip per asset. Bigger library, more industrial surfaces, and the six
// currently on the cube come from here.

const ACG_MAP = {
  color: "color",
  roughness: "roughness",
  normal: "normal",
  "ambient-occlusion": "ao",
  displacement: "height",
  metalness: "metalness",
}

async function ambientcg() {
  const API = "https://ambientcg.com/api/v2/full_json"
  const PAGE = 200
  const out = []
  let offset = 0
  let total = Infinity

  while (offset < total) {
    const url =
      `${API}?type=Material&sort=Popular&limit=${PAGE}&offset=${offset}` +
      `&include=displayData,previewData,imageData,tagData`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${res.status} at offset ${offset}`)
    const json = await res.json()
    total = json.numberOfResults
    const batch = json.foundAssets ?? []
    if (!batch.length) break

    for (const a of batch) {
      const maps = (a.maps ?? []).map((m) => ACG_MAP[m]).filter(Boolean)
      if (!maps.includes("color")) continue
      out.push({
        src: "acg",
        id: a.assetId,
        name: a.displayName,
        category: a.displayCategory || "Other",
        tags: a.tags ?? [],
        thumb: a.previewImage?.["256-WEBP"] ?? null,
        big: a.previewImage?.["1024-WEBP"] ?? null,
        maps,
        // one zip, resolved at bake time
        zip: `https://ambientcg.com/get?file=${a.assetId}_1K-JPG.zip`,
        mm: a.dimensionX || null,
        pop: Math.round(a.popularityScore ?? 0),
        link: a.shortLink,
        author: "ambientCG",
        desc: a.description ?? "",
      })
    }
    offset += batch.length
    process.stdout.write(`\rambientcg: ${out.length} usable of ${offset}/${total}`)
  }
  process.stdout.write("\n")
  return out
}

const [ph, acg] = await Promise.all([polyhaven(), ambientcg()])
const assets = [...ph, ...acg]

// Popularity is on different scales per site, so rank within each and merge on
// the rank — otherwise one library would own the whole top of the gallery.
for (const group of [ph, acg]) {
  const sorted = [...group].sort((a, b) => b.pop - a.pop)
  sorted.forEach((a, i) => (a.rank = i / sorted.length))
}
assets.sort((a, b) => a.rank - b.rank)

const byCat = {}
for (const a of assets) byCat[a.category] = (byCat[a.category] ?? 0) + 1

await writeFile(
  OUT,
  JSON.stringify({
    built: assets.length,
    sources: { ph: ph.length, acg: acg.length },
    categories: Object.entries(byCat).sort((a, b) => b[1] - a[1]),
    assets,
  })
)

console.log(`\n${assets.length} materials (${ph.length} poly haven + ${acg.length} ambientcg) -> ${OUT}`)
console.log(
  Object.entries(byCat)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .map(([c, n]) => `${c} ${n}`)
    .join("  ")
)

// A light index for the browser. The full file carries per-map URLs and zip
// links the picker never reads — that is the server's business at bake time.
await writeFile(
  "public/catalog-lite.json",
  JSON.stringify({
    built: assets.length,
    sources: { ph: ph.length, acg: acg.length },
    categories: Object.entries(byCat).sort((a, b) => b[1] - a[1]),
    assets: assets.map((a) => ({
      s: a.src, i: a.id, n: a.name, c: a.category,
      t: a.tags.join(" "), m: a.mm, p: Math.round(a.rank * 1000),
      k: a.maps.join(","), th: a.thumb,
    })),
  })
)
console.log("public/catalog-lite.json written for the picker")
