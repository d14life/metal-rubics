// Every ambientCG material's real-world size, in one table.
//
// Four of the six packs we ship record no size, and the size is the number the
// whole transition is solved from. Rather than guess those four, harvest every
// asset ambientCG DOES record a size for and take the median per category — a
// fallback derived from their measurements instead of from my opinion.
//
//   node tools/acg-sizes.mjs
import { writeFile } from "node:fs/promises"

const API = "https://ambientcg.com/api/v2/full_json"
const all = []
for (let offset = 0; offset < 4000; offset += 100) {
    const url = `${API}?type=Material&sort=Alphabet&limit=100&offset=${offset}&include=displayData,dimensionsData,tagData`
    const res = await fetch(url, { headers: { "User-Agent": "metal-rubics/1.0 (material scale lookup)" } })
    if (!res.ok) { console.error("HTTP", res.status, "at offset", offset); break }
    const j = await res.json()
    const found = j.foundAssets ?? []
    if (!found.length) break
    all.push(...found)
    process.stdout.write(`\r  fetched ${all.length}`)
    await new Promise((r) => setTimeout(r, 200))
}
process.stdout.write("\n")

const sized = all.filter((a) => a.dimensionX > 0)
const byCat = {}
for (const a of sized) {
    const k = a.displayCategory || "—"
    ;(byCat[k] ??= []).push(a.dimensionX)
}
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }

const table = {}
for (const [k, v] of Object.entries(byCat)) table[k] = { n: v.length, medianMm: med(v), min: Math.min(...v), max: Math.max(...v) }

const sizes = {}
for (const a of sized) sizes[a.assetId] = a.dimensionX

await writeFile("tools/acg-sizes.json", JSON.stringify({ categories: table, sizes }, null, 2) + "\n")

console.log("")
console.log(`${all.length} materials, ${sized.length} with a recorded size (${((sized.length / all.length) * 100).toFixed(0)}%)`)
console.log("")
console.log("category            n   median   range")
console.log("-".repeat(52))
for (const k of Object.keys(table).sort()) {
    const t = table[k]
    if (t.n < 3) continue
    console.log(`${k.padEnd(19)} ${String(t.n).padStart(3)} ${String(t.medianMm).padStart(7)}    ${t.min}-${t.max}`)
}
console.log("")
console.log("wrote tools/acg-sizes.json")
