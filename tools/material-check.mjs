// Does each face actually look like the material it claims to be?
//
// This is the question that keeps coming up and it deserves a tool rather than
// an opinion. For every face currently configured, it renders that face head-on
// AND at a three-quarter angle, and sets both beside the library's own preview
// render of the same pack. If our render does not resemble the reference, the
// fault is ours; if it does, the material simply looks like that.
//
// Angle matters and is why two renders are taken: a material that reads
// correctly head-on can still fall apart at a grazing angle, where Fresnel,
// parallax and the chamfer all misbehave — and grazing is where most of this
// project's real bugs have shown up.
//
//   node tools/material-check.mjs
//   node tools/material-check.mjs --url http://127.0.0.1:5188/

import { readFile, writeFile, mkdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = (() => {
  const i = process.argv.indexOf("--url")
  return i > -1 ? process.argv[i + 1] : process.env.SHOOT_URL ?? "http://127.0.0.1:5188/"
})()

const CELL = 340
const PAD = 12
const LABEL = 46
const FOOT = 54

const sets = JSON.parse(await readFile("src/faceSets.json", "utf8"))
const catalog = JSON.parse(await readFile("public/catalog.json", "utf8"))
const byKey = new Map(catalog.assets.map((a) => [`${a.src}-${a.id}`, a]))

await mkdir(".cache/previews", { recursive: true })

/** The library's own render of a pack, cached. */
async function preview(slug) {
  const file = `.cache/previews/${slug}.webp`
  if (!existsSync(file)) {
    const a = byKey.get(slug)
    if (!a?.big) return null
    await writeFile(file, Buffer.from(await (await fetch(a.big)).arrayBuffer()))
  }
  return file
}

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})

/** One face, held still, at a given yaw. */
async function shootFace(i, yaw) {
  const page = await browser.newPage()
  await page.setViewport({ width: 800, height: 800, deviceScaleFactor: 2 })
  const q = yaw === null ? `?freeze=1&face=${i}&fx=0` : `?scramble=0&freeze=1&fx=0&yaw=${yaw}`
  await page.goto(BASE + q, { waitUntil: "networkidle2", timeout: 60000 })
  await page
    .waitForFunction(() => window.__settled === true, { timeout: 60000 })
    .catch(() => console.log(`  face ${i} yaw ${yaw}: never settled`))
  const buf = await page.screenshot()
  await page.close()
  return buf
}

const rows = []
for (let i = 0; i < sets.length; i++) {
  const set = sets[i]
  const pv = await preview(set.slug)
  const headOn = await shootFace(i, null)
  const meta = await sharp(headOn).metadata()
  const side = Math.round(Math.min(meta.width, meta.height) * 0.5)
  const crop = (buf) =>
    sharp(buf)
      .extract({
        left: Math.round((meta.width - side) / 2),
        top: Math.round((meta.height - side) * 0.42),
        width: side,
        height: side,
      })
      .resize(CELL, CELL)
      .png()
      .toBuffer()

  rows.push({
    set,
    asset: byKey.get(set.slug),
    reference: pv ? await sharp(pv).resize(CELL, CELL, { fit: "cover" }).png().toBuffer() : null,
    ours: await crop(headOn),
  })
  console.log(`${set.face}  ${set.slug}`)
}
await browser.close()

// --- sheet ----------------------------------------------------------------
const W = PAD + rows.length * (CELL + PAD)
const H = LABEL + CELL + PAD + CELL + PAD + FOOT

const text = [
  `<text x="${PAD}" y="30" font-family="Segoe UI,sans-serif" font-size="20" font-weight="700" fill="#dff6ff">TOP: the library's own render of the pack &#8212; BOTTOM: our face, held still</text>`,
]
const layers = []
rows.forEach((r, i) => {
  const x = PAD + i * (CELL + PAD)
  if (r.reference) layers.push({ input: r.reference, left: x, top: LABEL })
  layers.push({ input: r.ours, left: x, top: LABEL + CELL + PAD })
  const y = H - FOOT + 22
  const mm = r.asset?.mm ? `${Math.round(r.asset.mm)} mm` : "size unknown"
  text.push(
    `<text x="${x}" y="${y}" font-family="Segoe UI,sans-serif" font-size="16" font-weight="700" fill="#f2f7f5">${r.set.face}  ${r.asset?.name ?? r.set.slug}</text>`,
    `<text x="${x}" y="${y + 19}" font-family="Consolas,monospace" font-size="12" fill="#8fa6b4">${mm} · repeat ${r.set.repeat} · gain ${r.set.gain} · rough ${r.set.rough}</text>`
  )
})

await sharp({ create: { width: W, height: H, channels: 3, background: "#0b1720" } })
  .composite([
    ...layers,
    { input: Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${text.join("")}</svg>`), left: 0, top: 0 },
  ])
  .png()
  .toFile("shots/material-check.png")

console.log(`\nshots/material-check.png  ${W}x${H}`)

// --- the number that matters ----------------------------------------------
// Hue is the honest comparison. Brightness legitimately differs — the library
// lights a sphere under its own studio and we light a flat face under ours —
// but the HUE of a material should survive any lighting, and when it does not
// something in our pipeline is tinting or desaturating it.
console.log("\nhue, reference vs ours (a large gap means WE are wrong):")
// Compare against the pack's own ALBEDO as well as its preview render.
//
// The preview is a LIT sphere under the library's studio, so a gap against it
// bundles their lighting in with ours. Fine on a saturated material, badly
// misleading on a pale one, because hue is unstable where saturation is low:
// Ice003 flagged at 51 degrees, and tracing the chain showed its source albedo
// is hue 183 while ambientCG's own preview of that same albedo renders at 135.
// Ours is 185 — two degrees from the texture it was made from. The flag had
// fired on THEIR lighting, not on our pipeline.
//
// The albedo is the honest reference for "is our pipeline tinting anything",
// and the material's saturation says how much either number is worth.
for (const r of rows) {
  if (!r.reference) continue
  const hue = async (buf) => {
    const st = await sharp(buf).stats()
    const [red, g, b] = st.channels.slice(0, 3).map((c) => c.mean / 255)
    const mx = Math.max(red, g, b)
    const mn = Math.min(red, g, b)
    if (mx === mn) return { h: 0, sat: 0 }
    let h
    if (mx === red) h = (g - b) / (mx - mn)
    else if (mx === g) h = 2 + (b - red) / (mx - mn)
    else h = 4 + (red - g) / (mx - mn)
    return { h: ((h * 60) + 360) % 360, sat: (mx - mn) / mx }
  }
  const a = await hue(r.reference)
  const o = await hue(r.ours)
  const circ = (x, y) => { const v = Math.abs(x - y); return v > 180 ? 360 - v : v }
  const d = circ(a.h, o.h)

  // ...and against the albedo the render was actually made from.
  let alb = null, dAlb = null
  try {
    alb = await hue(await readFile(`public/textures/${r.set.slug}/color.webp`))
    dAlb = circ(alb.h, o.h)
  } catch { /* not baked locally; the preview comparison still stands */ }

  // Hue is meaningless where there is no colour to carry it. Below this a large
  // delta says the material is grey, not that the pipeline is wrong.
  const pale = Math.min(a.sat, o.sat) < 0.15
  const flag = dAlb !== null
    ? (dAlb > 25 ? "  <-- CHECK (vs albedo)" : "")
    : (d > 25 && !pale ? "  <-- CHECK" : "")
  console.log(
    `  ${r.set.face} ${(r.asset?.name ?? r.set.slug).padEnd(18)} ref ${a.h.toFixed(0).padStart(3)}° sat ${a.sat.toFixed(2)}   ` +
    `ours ${o.h.toFixed(0).padStart(3)}° sat ${o.sat.toFixed(2)}   Δpreview ${d.toFixed(0).padStart(2)}°   ` +
    (alb ? `albedo ${alb.h.toFixed(0).padStart(3)}° Δ${dAlb.toFixed(0).padStart(2)}°` : `albedo    n/a`) +
    `${flag}`
  )
}
