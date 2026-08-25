// Fetch one material from either library and bake it to a shippable map set.
//
// Shared by the CLI baker and by the dev-server endpoint the picker calls, so
// a pack tried in the picker is baked by exactly the same code that ships it.
//
// Colour space is the silent killer: Color is the ONE map that gets an sRGB
// decode at load, so it is the only one written with a colour profile. Rough /
// Normal / AO / Displacement are data and pass through untouched.

import { mkdir, writeFile, readFile, stat } from "node:fs/promises"
import { existsSync } from "node:fs"
import { inflateRawSync } from "node:zlib"
import path from "node:path"
import sharp from "sharp"

export const OUT = "public/textures"
// 1024, not 512.
//
// The UVs span the WHOLE face, so one image is stretched across three cubelets
// — a 512 map delivers only ~171px to each one, which is why detail collapsed
// when whole-face UVs came in. 1024 restores ~341px per cubelet. 2048 would be
// better still at ~683px, but four times the bytes puts the self-contained
// artifact over its 16 MB ceiling.
export const SIZE = Number(process.env.BAKE_SIZE ?? 1024)

/** Maps we want, and whether each is data (uncoloured) or albedo. */
const DATA = { color: false, roughness: true, normal: true, ao: true, height: true, metalness: true }

// --- a minimal ZIP reader -------------------------------------------------
// ambientCG ships one archive per pack. Everything in them is stored (0) or
// deflated (8), both of which node's zlib covers, so a dependency here would
// buy nothing. Parsing the central directory rather than scanning for local
// headers is what makes this safe on archives with data descriptors.

function unzip(buf) {
  const files = new Map()
  let eocd = -1
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error("not a zip: no end-of-central-directory")

  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)

  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const method = buf.readUInt16LE(p + 10)
    const compSize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOff = buf.readUInt32LE(p + 42)
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen)
    p += 46 + nameLen + extraLen + commentLen

    // The local header repeats the name and extra field, and its extra length
    // routinely differs from the central one — so it must be read here, not
    // assumed.
    const lNameLen = buf.readUInt16LE(localOff + 26)
    const lExtraLen = buf.readUInt16LE(localOff + 28)
    const start = localOff + 30 + lNameLen + lExtraLen
    const raw = buf.subarray(start, start + compSize)
    if (!compSize) continue
    files.set(name, method === 0 ? raw : inflateRawSync(raw))
  }
  return files
}

// --- source adapters ------------------------------------------------------

/** ambientCG map filename suffix -> our name. NormalGL, never DX. */
const ACG_SUFFIX = {
  Color: "color",
  Roughness: "roughness",
  NormalGL: "normal",
  AmbientOcclusion: "ao",
  Displacement: "height",
  Metalness: "metalness",
}

/** Returns Map<ourMapName, Buffer> for one asset, from either library. */
async function sourceMaps(asset) {
  const got = new Map()

  if (asset.src === "ph") {
    // One request per map, which is both simpler and far smaller than an
    // archive that also carries maps we do not use.
    await Promise.all(
      Object.entries(asset.files ?? {}).map(async ([name, url]) => {
        const res = await fetch(url)
        if (!res.ok) return
        got.set(name, Buffer.from(await res.arrayBuffer()))
      })
    )
    return got
  }

  const res = await fetch(asset.zip)
  if (!res.ok) throw new Error(`${asset.id}: ${res.status} fetching zip`)
  const files = unzip(Buffer.from(await res.arrayBuffer()))
  for (const [name, data] of files) {
    const m = /_([A-Za-z]+)\.(jpg|png)$/.exec(name)
    const ours = m && ACG_SUFFIX[m[1]]
    if (ours && !got.has(ours)) got.set(ours, data)
  }
  return got
}

// --- AO, derived ----------------------------------------------------------
// In three.js the AO map is the switch that gates specular occlusion entirely
// — without one, every recess mirrors the full environment. Where a pack ships
// none, height-vs-blurred-height is a cheap but real proxy: a pixel well below
// its neighbourhood is in a cavity. This is a derivation, not a measurement.

async function deriveAO(heightBuf, strength = 1.35) {
  const N = SIZE
  const flat = await sharp(heightBuf).resize(N, N, { fit: "cover" }).greyscale().raw().toBuffer()
  const blur = await sharp(heightBuf).resize(N, N, { fit: "cover" }).greyscale().blur(12).raw().toBuffer()
  const ao = Buffer.allocUnsafe(N * N)
  for (let i = 0; i < N * N; i++) {
    const d = (blur[i] - flat[i]) / 255
    ao[i] = Math.max(0, Math.min(1, 1 - Math.max(0, d) * strength)) * 255
  }
  return sharp(ao, { raw: { width: N, height: N, channels: 1 } })
    .webp({ quality: 88, effort: 4 })
    .toBuffer()
}

// --- the baker ------------------------------------------------------------

/** Folder name on disk. Namespaced by source so the two libraries cannot collide. */
export const slugOf = (asset) => `${asset.src}-${asset.id}`

/**
 * Bake one asset to `public/textures/<src>-<id>/`. Returns its manifest entry.
 * Skips the network entirely when the folder is already there, so the picker
 * can re-select a pack instantly.
 */
export async function bake(asset, { force = false } = {}) {
  const slug = slugOf(asset)
  const dir = path.join(OUT, slug)
  const metaFile = path.join(dir, "pack.json")

  if (!force && existsSync(metaFile)) {
    return JSON.parse(await readFile(metaFile, "utf8"))
  }

  const got = await sourceMaps(asset)
  if (!got.has("color")) throw new Error(`${asset.id}: no colour map`)
  await mkdir(dir, { recursive: true })

  const entry = {
    slug,
    src: asset.src,
    id: asset.id,
    name: asset.name,
    category: asset.category,
    /** Real-world coverage in mm. This is what makes `repeat` physical. */
    mm: asset.mm ?? null,
    link: asset.link,
    author: asset.author,
    maps: {},
    bytes: 0,
  }

  for (const [name, isData] of Object.entries(DATA)) {
    const buf = got.get(name)
    if (!buf) continue
    const dest = path.join(dir, `${name}.webp`)
    let img = sharp(buf).resize(SIZE, SIZE, { fit: "cover" })
    img = isData
      ? img.toColourspace("srgb").webp({ quality: 88, effort: 4 })
      : img.webp({ quality: 86, effort: 4 })
    await img.toFile(dest)
    entry.maps[name] = `textures/${slug}/${name}.webp`
    entry.bytes += (await stat(dest)).size
  }

  // ALWAYS emit a metalness map, even when the pack ships none.
  //
  // Whether a surface is metal is the single biggest material decision there
  // is, and getting it wrong is not a subtle error: a gold pack with no
  // metalness map renders as flat cream paint, because a dielectric cannot
  // reflect an environment the way a conductor does. Writing a black map for
  // dielectric packs means the renderer can bind this unconditionally and let
  // the MAP decide, instead of the caller guessing per pack.
  if (!entry.maps.metalness) {
    const dest = path.join(dir, "metalness.webp")
    await sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: "#000000" } })
      .webp({ quality: 80, effort: 4 })
      .toFile(dest)
    entry.maps.metalness = `textures/${slug}/metalness.webp`
    entry.syntheticMetalness = true
    entry.bytes += (await stat(dest)).size
  }

  // Without AO three.js does not gate specular occlusion at all.
  if (!entry.maps.ao && got.has("height")) {
    const dest = path.join(dir, "ao.webp")
    await writeFile(dest, await deriveAO(got.get("height")))
    entry.maps.ao = `textures/${slug}/ao.webp`
    entry.derivedAO = true
    entry.bytes += (await stat(dest)).size
  }

  await writeFile(metaFile, JSON.stringify(entry, null, 2))
  return entry
}
