// Stop hook: refuse to call render work finished without a fresh render.
//
// The standing rule on this project is that no image, mesh or render is done
// until it has been LOOKED at. This enforces the mechanical half of that: if a
// source file under src/ is newer than the newest file in shots/, the last
// screenshot predates the change and nothing on screen has been verified.

import { readdir, stat } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")

async function newest(dir, filter) {
  if (!existsSync(dir)) return 0
  let t = 0
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile() || !filter(e.name)) continue
    const p = path.join(e.parentPath ?? e.path ?? dir, e.name)
    t = Math.max(t, (await stat(p)).mtimeMs)
  }
  return t
}

const src = await newest(path.join(ROOT, "src"), (n) => /\.(tsx?|json|css)$/.test(n))
const shot = await newest(path.join(ROOT, "shots"), (n) => n.endsWith(".png"))

if (src > shot) {
  const mins = Math.round((src - shot) / 60000)
  console.error(
    `src/ is ${mins} min newer than the newest file in shots/. ` +
      `The render on screen predates this change — reshoot before calling it done:\n` +
      `  SHOOT_URL=http://127.0.0.1:5188/ node tools/shoot.mjs hero grey`
  )
  process.exit(2)
}
process.exit(0)
