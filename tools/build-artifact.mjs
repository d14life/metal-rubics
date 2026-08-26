// Bundle the hero into ONE self-contained HTML file.
//
// A published artifact runs under a strict CSP that blocks every external host
// — no CDN, no fonts, no remote images, no fetch. So everything the render
// needs has to be inside the file: the JS, the CSS, the six texture sets and
// the HDR environment, all as data: URIs.
//
// The output is a FRAGMENT, not a document. The artifact host supplies
// <!doctype html>, <head> and <body>, so emitting our own would nest documents.
//
//   node tools/build-artifact.mjs

import { readFile, writeFile, readdir, stat, mkdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import path from "node:path"

const run = promisify(execFile)
const ROOT = path.resolve(import.meta.dirname, "..")
const DIST = path.join(ROOT, "dist")
const V2 = process.argv.includes("--v2")
const OUT = path.join(ROOT, "artifact", V2 ? "metal-rubics-v2.html" : "metal-rubics.html")

// Only what the six shipping faces actually reference. The picker is compiled
// out of the build, so the other baked packs are not needed.
const FACE_SETS = JSON.parse(await readFile(path.join(ROOT, "src/faceSets.json"), "utf8"))

// ...plus the CUBE'S OWN PLASTIC, which is not a face and so is not in
// faceSets.json. It was missing from every artifact built until now: the six
// worlds inlined, the body 404'd, and the shipped file drew the body as flat
// untextured black — the exact regression NOTES records fixing for the dev
// build, silently reintroduced by the packaging step. Nothing errored on
// screen; it just looked slightly wrong, which is why it survived.
//
// Read from the source rather than repeated here, so the two cannot drift.
const SRC = await readFile(path.join(ROOT, "src/components/fx/MetalRubics.tsx"), "utf8")
const BODY_PACK = /const BODY_PACK = "([^"]+)"/.exec(SRC)?.[1]
if (!BODY_PACK) throw new Error("BODY_PACK not found in MetalRubics.tsx — the inliner cannot guess it")

const SLUGS = [...new Set([...FACE_SETS.map((f) => f.slug), BODY_PACK])]
const HDRI = "hdri/photo_studio_01.hdr"

const MIME = { ".webp": "image/webp", ".hdr": "image/vnd.radiance", ".png": "image/png", ".jpg": "image/jpeg" }

async function dataUri(file) {
  const buf = await readFile(file)
  const mime = MIME[path.extname(file)] ?? "application/octet-stream"
  return `data:${mime};base64,${buf.toString("base64")}`
}

console.log("building…")
await run("npx", ["vite", "build"], {
  cwd: ROOT,
  shell: true,
  timeout: 300000,
  env: { ...process.env, ARTIFACT_ENTRY: V2 ? "v2.html" : "index.html" },
})

// --- collect every asset the renderer will ask for ------------------------
const assets = {}
let raw = 0
for (const slug of SLUGS) {
  const dir = path.join(ROOT, "public/textures", slug)
  if (!existsSync(dir)) throw new Error(`${slug} is not baked — run the picker or tools/bake-lib`)
  for (const f of await readdir(dir)) {
    if (!f.endsWith(".webp")) continue
    const key = `textures/${slug}/${f}`
    assets[key] = await dataUri(path.join(dir, f))
    raw += (await stat(path.join(dir, f))).size
  }
}
const hdrFile = path.join(ROOT, "public", HDRI)
assets[HDRI] = await dataUri(hdrFile)
raw += (await stat(hdrFile)).size

// --- inline the bundle ----------------------------------------------------
// Two entries now: v1 and the path-traced v2. They bundle to separate
// self-contained files so the two can be opened side by side.
const ENTRY = V2 ? "v2.html" : "index.html"
let html = await readFile(path.join(DIST, ENTRY), "utf8")

const cssFiles = [...html.matchAll(/<link[^>]+href="\/?([^"]+\.css)"[^>]*>/g)]
for (const [tag, href] of cssFiles) {
  const css = await readFile(path.join(DIST, href), "utf8")
  html = html.replace(tag, `<style>\n${css}\n</style>`)
}

const jsFiles = [...html.matchAll(/<script[^>]+src="\/?([^"]+\.js)"[^>]*><\/script>/g)]
let js = ""
for (const [tag, src] of jsFiles) {
  js += await readFile(path.join(DIST, src), "utf8")
  html = html.replace(tag, "")
}

// --- assemble the fragment ------------------------------------------------
const head = html.slice(html.indexOf("<head>") + 6, html.indexOf("</head>"))
const styles = [...head.matchAll(/<style>[\s\S]*?<\/style>/g)].map((m) => m[0]).join("\n")
const title = /<title>([^<]*)<\/title>/.exec(head)?.[1] ?? "Metal Rubics"

const fragment = `<title>${title}</title>
${styles}
<style>
  /* The artifact host sizes its frame to FLOW content, so a page built only
     from full-height boxes collapses to nothing. Pin a real height here. */
  html, body { height: 100%; margin: 0; background: #101d27; }
  #root { height: 100svh; min-height: 620px; }
</style>
<div id="root"></div>
<script>
// Every asset the renderer asks for, as a data: URI. The CSP blocks all
// external hosts, so this map IS the filesystem.
window.__ASSETS = ${JSON.stringify(assets)};
</script>
<script type="module">
${js}
</script>
`

await mkdir(path.dirname(OUT), { recursive: true })
await writeFile(OUT, fragment)

const size = (await stat(OUT)).size
console.log(`\n${OUT}`)
console.log(`  ${Object.keys(assets).length} assets inlined, ${(raw / 1024 / 1024).toFixed(2)} MB raw`)
console.log(`  js ${(js.length / 1024).toFixed(0)} KB`)
console.log(`  total ${(size / 1024 / 1024).toFixed(2)} MB  (artifact limit is 16 MB)`)
if (size > 16 * 1024 * 1024) {
  console.error("  OVER THE LIMIT — drop the HDRI to 512 or re-bake textures smaller")
  process.exit(1)
}
