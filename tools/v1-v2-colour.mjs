// Does v2 still carry v1's colour design?
//
// v1's entire grade lives in `onBeforeCompile`, which the tracer cannot run, so
// the risk is that v2 silently reverts to raw pack colour. Baking the grade into
// textures is only correct if it lands in the same place, and "looks about
// right" is not a measurement — hue is.
//
//   node tools/v1-v2-colour.mjs
import puppeteer from "puppeteer"
import sharp from "sharp"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const W = 900, H = 820
const b = await puppeteer.launch({ headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle","--use-angle=d3d11","--enable-gpu","--no-sandbox"] })
const p = await b.newPage()
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })

await p.goto(`${BASE}?freeze=1&fx=0`, { waitUntil: "networkidle2", timeout: 90000 })
await p.waitForFunction(() => window.__settled === true, { timeout: 90000 }).catch(() => {})
const v1 = await p.screenshot()
await p.goto(`${BASE}v2.html?freeze=1&fx=0&pts=100000`, { waitUntil: "networkidle2", timeout: 90000 })
await p.waitForFunction(() => window.__pt && window.__pt.samples >= 250, { timeout: 900000, polling: 250 }).catch(() => {})
const v2 = await p.screenshot()
await b.close()
await sharp(v1).png().toFile("shots/_v1.png")
await sharp(v2).png().toFile("shots/_v2.png")
console.log("v1/v2 written for inspection")

// One patch per visible face, in frame fractions, well inside the tile so no
// gap or chamfer is included.
const PATCHES = [
  ["snow  (top)",  0.50, 0.24],
  ["lava  (left)", 0.34, 0.48],
  ["sand  (right)",0.63, 0.48],
]
const hsv = async (buf, cx, cy) => {
  const s = 40
  // `.stats()` analyses the INPUT image and ignores a preceding `.extract()`,
  // so the crop has to be materialised into its own buffer first. Without that
  // every patch silently returns whole-frame statistics — which looked like
  // three identical faces rather than like a broken measurement.
  const crop = await sharp(buf)
    .extract({ left: Math.round(W*cx-s/2), top: Math.round(H*cy-s/2), width: s, height: s })
    .png().toBuffer()
  const st = await sharp(crop).stats()
  const [r, g, bl] = st.channels.slice(0,3).map(c => c.mean/255)
  const mx = Math.max(r,g,bl), mn = Math.min(r,g,bl)
  let h = 0
  if (mx !== mn) {
    if (mx===r) h = (g-bl)/(mx-mn); else if (mx===g) h = 2+(bl-r)/(mx-mn); else h = 4+(r-g)/(mx-mn)
    h = ((h*60)+360)%360
  }
  return { h, sat: mx===0?0:(mx-mn)/mx, val: mx }
}
console.log("face             v1 hue  sat  val    v2 hue  sat  val    Δhue")
for (const [name, cx, cy] of PATCHES) {
  const a = await hsv(v1, cx, cy), c = await hsv(v2, cx, cy)
  let d = Math.abs(a.h-c.h); if (d>180) d = 360-d
  const flag = d > 25 ? "  <-- CHECK" : ""
  console.log(`${name.padEnd(16)} ${a.h.toFixed(0).padStart(3)}° ${a.sat.toFixed(2)} ${a.val.toFixed(2)}    ${c.h.toFixed(0).padStart(3)}° ${c.sat.toFixed(2)} ${c.val.toFixed(2)}    ${d.toFixed(0)}°${flag}`)
}
