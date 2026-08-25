// Bake the occlusion between cubelets into a texture, once, offline.
//
// This is the one thing the path tracer computes that the raster build cannot,
// and the handbook is explicit about why it is bakeable: an AO bake freezes
// GEOMETRY, not lighting. The lights may still move, the environment may still
// be swapped, the materials may still be re-graded — none of that changes which
// directions a point on a tile can see the sky in.
//
// Screen-space AO was measured and removed from v1 because it drew a hard black
// band at every tile edge: a screen-space method cannot tell a 3 mm gap from a
// silhouette. A ray can. So the rays are cast here, against the real meshes,
// and the answer is shipped as a 512px map.
//
// It bakes ONE face. The object is a cube, so every face sees the same
// arrangement of neighbours, and the UV layout is shared — one map serves all
// six. Baking six would be six times the payload for the same numbers.
//
//   node tools/bake-ao.mjs
//   node tools/bake-ao.mjs --size 512 --rays 64
import { mkdir, writeFile } from "node:fs/promises"
import puppeteer from "puppeteer"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? Number(process.argv[i + 1]) : d }
const SIZE = arg("--size", 512)
const RAYS = arg("--rays", 64)
const FACE = arg("--face", 2) // +y, the top

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})
const page = await browser.newPage()
page.on("pageerror", (e) => console.log("PAGE ERROR " + e.message.slice(0, 200)))
page.on("console", (m) => { if (m.text().startsWith("bake:")) console.log("  " + m.text()) })
await page.setViewport({ width: 600, height: 600, deviceScaleFactor: 1 })
await page.goto(`${BASE}v2.html?freeze=1&fx=0`, { waitUntil: "networkidle2", timeout: 90000 })
await page.waitForFunction(() => window.__cube && window.__cube.cubies.length > 0 && typeof window.__bakeAO === "function", { timeout: 60000 })

console.log(`baking ${SIZE}x${SIZE}, ${RAYS} rays per texel...`)
const result = await page.evaluate(
  (o) => window.__bakeAO(o),
  { size: SIZE, rays: RAYS, face: FACE }
)
await browser.close()

if (!result) {
  console.log("nothing baked — no texels covered")
  process.exit(1)
}
console.log(`  ${result.triangles} occluder triangles, ${result.covered} of ${SIZE * SIZE} texels covered`)
await mkdir("public/ao", { recursive: true })
const buf = Buffer.from(result.dataUrl.split(",")[1], "base64")
await writeFile("public/ao/cube-ao.png", buf)
console.log(`public/ao/cube-ao.png  ${(buf.length / 1024).toFixed(0)} KB`)
