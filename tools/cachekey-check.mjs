// Can two faces still collide in the program cache?
//
// three.js caches a compiled program by `customProgramCacheKey` and SKIPS
// onBeforeCompile for every material that returns a key it has already seen. The
// injection here carries the whole grade — saturation, gain, contrast, parallax
// depth — through uniforms created inside that callback, so a material that gets
// skipped runs on the FIRST material's uniforms. Six faces, one face's colour.
//
// The key is `graded-pom-${slug}`, which is unique while the six packs are
// distinct, and that is a property of the current faceSets.json rather than of
// the code. The picker can assign any pack to any face, so two faces sharing a
// pack is one click away.
//
// This sets two faces to the SAME pack with deliberately far-apart grades and
// asks whether they still render differently. Identical output is the collision.
//
//   node tools/cachekey-check.mjs
import puppeteer from "puppeteer"
import sharp from "sharp"
import fs from "node:fs"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const FILE = "src/faceSets.json"
const W = 900, H = 820
const backup = fs.readFileSync(FILE, "utf8")

// +x is grass. Make -x the SAME pack but graded nothing like it.
const sets = JSON.parse(backup)
sets[1] = { ...sets[1], slug: sets[0].slug, sat: 0.15, gain: 0.55, contrast: 1, pom: sets[0].pom, sheen: 0 }
sets[0] = { ...sets[0], sat: 1.9, gain: 1.5 }
fs.writeFileSync(FILE, JSON.stringify(sets, null, 2))
console.log(`both +x and -x now use ${sets[0].slug}`)
console.log(`  +x graded sat ${sets[0].sat} gain ${sets[0].gain}`)
console.log(`  -x graded sat ${sets[1].sat} gain ${sets[1].gain}`)

const b = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

async function faceStats(faceIndex) {
  const p = await b.newPage()
  await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
  await p.goto(`${BASE}?freeze=1&scramble=0&fx=0&face=${faceIndex}`, { waitUntil: "networkidle2", timeout: 120000 })
  await p.waitForFunction(() => window.__settled === true, { timeout: 120000 }).catch(() => console.log("  face", faceIndex, "never settled"))
  const png = await p.screenshot()
  await p.close()
  // Dead centre of the head-on face, well inside the middle tile.
  const crop = await sharp(png).extract({ left: W / 2 - 60, top: H / 2 - 60, width: 120, height: 120 }).png().toBuffer()
  const st = await sharp(crop).stats()
  const [r, g, bl] = st.channels.slice(0, 3).map((c) => c.mean / 255)
  const mx = Math.max(r, g, bl), d = mx - Math.min(r, g, bl)
  return { r: r * 255, g: g * 255, b: bl * 255, sat: mx === 0 ? 0 : d / mx, val: mx, crop }
}

const a = await faceStats(0)
const c = await faceStats(1)
await b.close()
fs.writeFileSync(FILE, backup)
console.log("faceSets.json restored")

await sharp({ create: { width: 250, height: 120, channels: 3, background: "#0b1720" } })
  .composite([{ input: a.crop, left: 0, top: 0 }, { input: c.crop, left: 130, top: 0 }])
  .png().toFile("shots/cachekey-compare.png")

console.log(`\n+x  rgb ${a.r.toFixed(0)},${a.g.toFixed(0)},${a.b.toFixed(0)}   sat ${a.sat.toFixed(3)}  val ${a.val.toFixed(3)}`)
console.log(`-x  rgb ${c.r.toFixed(0)},${c.g.toFixed(0)},${c.b.toFixed(0)}   sat ${c.sat.toFixed(3)}  val ${c.val.toFixed(3)}`)
const dSat = Math.abs(a.sat - c.sat), dVal = Math.abs(a.val - c.val)
console.log(`difference: sat ${dSat.toFixed(3)}  val ${dVal.toFixed(3)}`)
if (dSat < 0.03 && dVal < 0.03) {
  console.log("\nCOLLIDES: two faces on one pack render identically despite grades far apart.")
  console.log("          The second material never ran onBeforeCompile and is using the first's uniforms.")
} else {
  console.log("\nDISTINCT: the two faces keep their own grade, so the key separates them.")
}
console.log("wrote shots/cachekey-compare.png")
