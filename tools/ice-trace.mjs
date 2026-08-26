// Ice003 renders 51 degrees off its own pack preview. Where does the shift enter?
//
// The comparison sheet flags the RENDER against the library's lit sphere, which
// bundles three separate things together: what the source texture is, what our
// bake did to it, and what our lighting does to the result. Fixing the wrong one
// is the default outcome unless they are separated first.
//
// So walk the chain, each step against the previous:
//
//   source colour map (ambientCG)  ->  our baked color.webp  ->  the rendered face
//
// A shift between the first two is ours and is a bug. A shift between the second
// and the render is lighting, and on a surface at roughness 0.14 that is not
// necessarily wrong at all — a near-mirror reflects the environment's hue rather
// than its own, which is exactly the case the "hue must survive lighting" rule
// does not cover.
//
//   node tools/ice-trace.mjs [slug]
import sharp from "sharp"
import { inflateRawSync } from "node:zlib"
import { readFile } from "node:fs/promises"

const SLUG = process.argv[2] ?? "acg-Ice003"
const catalog = JSON.parse(await readFile("public/catalog.json", "utf8"))
const asset = catalog.assets.find((a) => `${a.src}-${a.id}` === SLUG)
if (!asset) throw new Error(`${SLUG} not in the catalog`)

// ambientCG ships one archive per pack, stored or deflated. Central-directory
// parse rather than a scan for local headers, which is what makes it safe on
// archives written with data descriptors.
function unzip(buf) {
  const files = new Map()
  let eocd = -1
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error("no end-of-central-directory record")
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen)
    const lnameLen = buf.readUInt16LE(local + 26)
    const lextraLen = buf.readUInt16LE(local + 28)
    const start = local + 30 + lnameLen + lextraLen
    const raw = buf.subarray(start, start + csize)
    files.set(name, method === 8 ? inflateRawSync(raw) : raw)
    p += 46 + nameLen + extraLen + commentLen
  }
  return files
}

function hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let h = 0
  if (d > 1e-6) {
    if (mx === r) h = 60 * (((g - b) / d) % 6)
    else if (mx === g) h = 60 * ((b - r) / d + 2)
    else h = 60 * ((r - g) / d + 4)
  }
  if (h < 0) h += 360
  return { h, s: mx === 0 ? 0 : d / mx, v: mx }
}

async function report(label, buf, note = "") {
  const meta = await sharp(buf).metadata()
  const st = await sharp(buf).stats()
  const [r, g, b] = st.channels.slice(0, 3).map((c) => c.mean)
  const c = hsv(r, g, b)
  console.log(`${label.padEnd(32)} rgb ${r.toFixed(0).padStart(3)},${g.toFixed(0).padStart(3)},${b.toFixed(0).padStart(3)}` +
    `   hue ${c.h.toFixed(0).padStart(3)}   sat ${c.s.toFixed(3)}` +
    `   icc ${meta.icc ? "YES" : "no "}  ${meta.space}  ${note}`)
  return c
}

console.log(`chain for ${SLUG}\n`)

const zip = unzip(Buffer.from(await (await fetch(asset.zip)).arrayBuffer()))
const colorName = [...zip.keys()].find((n) => /color/i.test(n) && /\.(jpe?g|png)$/i.test(n))
if (!colorName) throw new Error(`no colour map in the archive: ${[...zip.keys()].join(", ")}`)
const src = zip.get(colorName)

const a = await report("1. source " + colorName.slice(0, 18), src)
// What the bake does today: resize, encode, no colour conversion on the albedo.
const asBaked = await sharp(src).resize(1024, 1024, { fit: "cover" }).webp({ quality: 86, effort: 4 }).toBuffer()
const b = await report("2. re-baked the shipping way", asBaked)
const c = await report("3. what actually shipped", await readFile(`public/textures/${SLUG}/color.webp`))

const d = (x, y) => { let v = y.h - x.h; while (v > 180) v -= 360; while (v < -180) v += 360; return v }
console.log("")
console.log(`source -> bake      ${d(a, b).toFixed(1).padStart(6)} degrees`)
console.log(`bake -> shipped     ${d(b, c).toFixed(1).padStart(6)} degrees   (should be ~0; if not, the shipped file is stale)`)
console.log(`source -> shipped   ${d(a, c).toFixed(1).padStart(6)} degrees`)
console.log("")
console.log("The rendered face measured hue 185 against the preview sphere's 135.")
console.log("Whatever is NOT accounted for above is lighting, not the texture.")
