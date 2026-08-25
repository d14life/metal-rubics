// Dev-server endpoints behind the texture picker.
//
// The picker browses 2,854 materials it has never downloaded. When one is
// chosen, this bakes it on demand and the cube picks it up — so trying a pack
// costs one click, not a manual download-unzip-resize round trip. Nothing here
// runs in a production build; it is a dev plugin only.
//
//   GET  /api/baked          what is already on disk
//   POST /api/bake  {src,id} fetch + bake one material, returns its entry
//   GET  /api/faces          the six chosen sets
//   POST /api/faces          persist them to src/faceSets.json

import { readFile, writeFile, readdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { bake, OUT, slugOf } from "./bake-lib.mjs"

const FACES = "src/faceSets.json"

const json = (res, code, body) => {
  res.statusCode = code
  res.setHeader("content-type", "application/json")
  res.end(JSON.stringify(body))
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let s = ""
    req.on("data", (c) => (s += c))
    req.on("end", () => {
      try {
        resolve(JSON.parse(s || "{}"))
      } catch (e) {
        reject(e)
      }
    })
    req.on("error", reject)
  })

async function baked() {
  if (!existsSync(OUT)) return []
  const dirs = (await readdir(OUT, { withFileTypes: true })).filter((d) => d.isDirectory())
  const out = []
  for (const d of dirs) {
    const meta = path.join(OUT, d.name, "pack.json")
    if (existsSync(meta)) out.push(JSON.parse(await readFile(meta, "utf8")))
  }
  return out
}

export default function texturePicker() {
  let catalog = null
  const loadCatalog = async () => {
    catalog ??= JSON.parse(await readFile("public/catalog.json", "utf8"))
    return catalog
  }

  return {
    name: "texture-picker",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, "http://x")
        if (!url.pathname.startsWith("/api/")) return next()

        try {
          if (url.pathname === "/api/baked" && req.method === "GET") {
            return json(res, 200, await baked())
          }

          if (url.pathname === "/api/bake" && req.method === "POST") {
            const { src, id, force } = await readBody(req)
            const cat = await loadCatalog()
            const asset = cat.assets.find((a) => a.src === src && a.id === id)
            if (!asset) return json(res, 404, { error: `${src}/${id} not in the catalogue` })
            const started = Date.now()
            const entry = await bake(asset, { force })
            // The picker shows this: a pack already on disk returns in a few
            // ms, a cold one takes a second or two. Saying which is honest.
            return json(res, 200, { ...entry, ms: Date.now() - started })
          }

          if (url.pathname === "/api/faces") {
            if (req.method === "GET") {
              return json(res, 200, JSON.parse(await readFile(FACES, "utf8")))
            }
            if (req.method === "POST") {
              const body = await readBody(req)
              if (!Array.isArray(body) || body.length !== 6) {
                return json(res, 400, { error: "expected six face sets" })
              }
              await writeFile(FACES, JSON.stringify(body, null, 2) + "\n")
              return json(res, 200, { saved: FACES })
            }
          }

          return json(res, 404, { error: "no such endpoint" })
        } catch (e) {
          // A failed bake must say why — a silent 500 here reads as "the picker
          // is broken" when it is usually one asset with a missing map.
          return json(res, 500, { error: String(e?.message ?? e) })
        }
      })
    },
  }
}

export { slugOf }
