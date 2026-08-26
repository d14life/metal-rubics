// Wrap the artifact fragments into standalone pages for GitHub Pages.
//
// `tools/build-artifact.mjs` emits a FRAGMENT on purpose — the Claude artifact
// host supplies <!doctype html>, <head> and <body>, so emitting our own there
// would nest documents. GitHub Pages supplies nothing, so the same bytes need a
// real document around them or the browser gets a bare <div> and a module
// script with no charset and no viewport.
//
// Everything is already inlined as data: URIs, so there is nothing to fetch and
// nothing to get a path wrong. Two files, no build step on their side.
//
//   node tools/build-pages.mjs
import { readFile, writeFile, mkdir, stat } from "node:fs/promises"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const DOCS = path.join(ROOT, "docs")
await mkdir(DOCS, { recursive: true })

const PAGES = [
  ["metal-rubics-v2.html", "index.html", "Six Worlds Cube",
    "Rasters while you drag it, path-traces the frame you stop on."],
  ["metal-rubics.html", "v1.html", "Six Worlds Cube — raster only",
    "The raster build, for side-by-side comparison."],
]

for (const [src, out, title, desc] of PAGES) {
  const fragment = await readFile(path.join(ROOT, "artifact", src), "utf8")
  const doc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${desc}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<link rel="icon" href="data:,">
</head>
<body style="margin:0;background:#101d27">
${fragment}
</body>
</html>
`
  const dest = path.join(DOCS, out)
  await writeFile(dest, doc)
  console.log(`docs/${out.padEnd(12)} ${((await stat(dest)).size / 1024 / 1024).toFixed(2)} MB   ${title}`)
}

// Pages runs Jekyll by default, which strips files and folders beginning with
// an underscore and can rewrite what it thinks is templating. Nothing here
// wants that.
await writeFile(path.join(DOCS, ".nojekyll"), "")
console.log("docs/.nojekyll   written (Jekyll would otherwise process these)")
