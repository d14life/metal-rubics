// Everything ambientCG knows about every pack we ship, cached into pack.json.
//
// The reason this exists: the transition's scale is SOLVED from one number —
// how many metres one texture repeat covers — and that number has to come from
// the pack's real-world size. Half our packs had no size recorded, so half the
// materials could not be placed in a world automatically. Guessing it is the
// thing that made the desert read as 8x life size for the whole of its life.
//
// The API carries more than the size, and the rest is worth having:
//
//   dimensionX/Y   the physical size of the sample, in mm. THE number.
//   dimensionZ     the displacement depth in mm — a real parallax depth rather
//                  than a hand-dialled 0.24.
//   tags           what the material actually is, which is how an environment
//                  can be chosen without a per-material table.
//   creationMethod photogrammetry vs procedural vs scan, which says how much to
//                  trust the height map.
//
//   node tools/material-facts.mjs           # every pack under public/textures
//   node tools/material-facts.mjs Ice003    # just these
import { readdir, readFile, writeFile } from "node:fs/promises"
import sharp from "sharp"

/*
 * Where a size comes from when ambientCG does not record one.
 *
 * Harvested by `tools/acg-sizes.mjs` from all 2,009 materials: 512 carry a real
 * dimension, and the per-category median of those is a fallback derived from
 * their measurements rather than from an opinion.
 *
 * It does not cover everything, and the gap is informative rather than annoying.
 * Ice, Lava and Snow have ZERO sized samples in the whole catalogue — not an
 * oversight, a property of the materials. Brick has a known unit, so a brick
 * texture has a knowable size. Snow does not: a snowfield looks the same at
 * 10 cm and at 10 m, which is why nobody has ever written one down. For those
 * the number is a judgement and is labelled as one.
 */
const CATEGORY_MM = JSON.parse(await readFile("tools/acg-sizes.json", "utf8")).categories
/** Scale-free materials, judged by eye and flagged as judged. */
const JUDGED_MM = { Ice003: 900, Lava004: 1200, Snow010A: 700 }

const ROOT = "public/textures"
const API = "https://ambientcg.com/api/v2/full_json"

const only = process.argv.slice(2).filter((a) => !a.startsWith("-"))
const dirs = (await readdir(ROOT, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && d.name.startsWith("acg-"))
    .map((d) => d.name)
    .filter((n) => !only.length || only.some((o) => n.toLowerCase().includes(o.toLowerCase())))

/** One request per asset. Sequential and paced — this is someone else's server. */
async function fetchOne(id) {
    const url = `${API}?id=${encodeURIComponent(id)}&include=displayData,dimensionsData,tagData`
    const res = await fetch(url, { headers: { "User-Agent": "metal-rubics/1.0 (material scale lookup)" } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = await res.json()
    const a = json.foundAssets?.[0]
    if (!a) return null
    return {
        mm: a.dimensionX || null,
        mmY: a.dimensionY || null,
        /** Displacement depth in mm. Zero means they did not record one. */
        depthMm: a.dimensionZ || null,
        tags: a.tags ?? [],
        category: a.displayCategory ?? null,
        creationMethod: a.creationMethod ?? null,
        description: a.description || null,
        link: a.shortLink ?? null,
    }
}

const rows = []
for (const dir of dirs) {
    const id = dir.replace(/^acg-/, "")
    const file = `${ROOT}/${dir}/pack.json`
    let pack
    try {
        pack = JSON.parse(await readFile(file, "utf8"))
    } catch {
        continue
    }
    let facts = null
    try {
        facts = await fetchOne(id)
    } catch (e) {
        rows.push({ id, err: String(e.message) })
        continue
    }
    if (!facts) {
        rows.push({ id, err: "not found" })
        continue
    }
    const before = pack.mm ?? null
    // Provenance matters more than the number: a measured 350 and a judged 900
    // must never be indistinguishable six months from now.
    let mm = facts.mm ?? null
    let mmSource = mm ? "ambientcg" : null
    if (!mm && JUDGED_MM[id]) { mm = JUDGED_MM[id]; mmSource = "judged" }
    if (!mm && CATEGORY_MM[facts.category]?.n >= 3) {
        mm = CATEGORY_MM[facts.category].medianMm
        mmSource = `category-median(n=${CATEGORY_MM[facts.category].n})`
    }
    Object.assign(pack, {
        mm,
        mmSource,
        depthMm: facts.depthMm,
        tags: facts.tags,
        category: facts.category ?? pack.category,
        creationMethod: facts.creationMethod,
        acgDescription: facts.description,
        link: facts.link ?? pack.link,
    })
    /*
     * Mean albedo, computed here rather than at runtime.
     *
     * The environment is derived from the material's own colour, so that colour
     * has to be available the instant a world is built — before any texture has
     * finished loading. Sampling it in the browser would mean the backdrop
     * popping to its real colour a frame or two after the cut, which is the one
     * moment nothing is allowed to change. Baked, it is just a number in a file.
     */
    try {
        const st = await sharp(`${ROOT}/${dir}/color.webp`).stats()
        pack.meanColor = st.channels.slice(0, 3).map((c) => Math.round(c.mean))
    } catch { /* a pack with no colour map cannot have a mean colour */ }

    await writeFile(file, JSON.stringify(pack, null, 2) + "\n")
    rows.push({ id, before, mm: pack.mm, src: pack.mmSource, depthMm: pack.depthMm, tags: facts.tags, cat: pack.category })
    // Paced, because this is someone else's server and we are asking 45 times.
    await new Promise((r) => setTimeout(r, 250))
}

console.log("")
console.log("pack                 was     now   where it came from        category")
console.log("-".repeat(78))
for (const r of rows) {
    if (r.err) {
        console.log(`${r.id.padEnd(20)} ${"ERROR".padStart(6)}  ${r.err}`)
        continue
    }
    const changed = r.before !== r.mm
    console.log(
        `${r.id.padEnd(20)} ${String(r.before ?? "—").padStart(5)} ${String(r.mm ?? "—").padStart(7)}` +
        `   ${String(r.src ?? "—").padEnd(24)} ${String(r.cat ?? "—")}${changed ? "   <- new" : ""}`
    )
}
const missing = rows.filter((r) => !r.err && !r.mm)
console.log("")
console.log(`${rows.filter((r) => r.mm).length} of ${rows.length} packs now carry a real-world size`)
if (missing.length) console.log(`still missing: ${missing.map((r) => r.id).join(", ")}`)
