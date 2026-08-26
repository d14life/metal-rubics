// "The colours distort when I turn the big ones."
//
// Two readings of that, measured rather than chosen between:
//
//   A  turning the WHOLE cube — the drag that orbits it. Does a face's colour
//      hold as it swings across the frame?
//   B  a LAYER quarter-turn — the big move the cube makes on its own. Does a
//      tile's colour survive being carried round on the pivot?
//
// Both need a patch that FOLLOWS the thing being measured. A fixed screen
// rectangle stops being about the material the moment the object turns, and
// turning is the whole subject — so every sample here is taken at a point
// projected from the tile's own centre through the live camera.
//
//   node tools/turn-colour.mjs        # both
//   node tools/turn-colour.mjs a      # one
import puppeteer from "puppeteer"
import sharp from "sharp"
import { mkdir } from "node:fs/promises"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
const ONLY = process.argv[2]
const W = 900, H = 820
const PATCH = 26
await mkdir("shots", { recursive: true })

const FACE_NAME = ["grass +x", "lava -x", "snow +y", "ice -y", "sand +z", "brick -z"]

const b = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})

// Sample a square about (x, y) in a screenshot and return HSV.
async function hsvAt(png, x, y) {
  const left = Math.round(x - PATCH / 2), top = Math.round(y - PATCH / 2)
  if (left < 0 || top < 0 || left + PATCH > W || top + PATCH > H) return null
  // .stats() analyses the INPUT image and ignores a preceding .extract(), so the
  // crop has to be materialised first or every patch returns whole-frame numbers.
  const crop = await sharp(png).extract({ left, top, width: PATCH, height: PATCH }).png().toBuffer()
  const st = await sharp(crop).stats()
  // How much of the patch has run out of headroom. A clipped patch has no
  // texture left in it whatever its hue says, and hue on a white pixel is
  // meaningless — so this has to be reported next to the hue, not instead of it.
  const raw = await sharp(crop).raw().toBuffer({ resolveWithObject: true })
  let hot = 0
  for (let i = 0; i < raw.data.length; i += raw.info.channels) {
    if (raw.data[i] >= 250 || raw.data[i + 1] >= 250 || raw.data[i + 2] >= 250) hot++
  }
  const clipped = hot / (raw.info.width * raw.info.height)
  const [r, g, bl] = st.channels.slice(0, 3).map((c) => c.mean / 255)
  const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), d = mx - mn
  let h = 0
  if (d > 1e-6) {
    if (mx === r) h = 60 * (((g - bl) / d) % 6)
    else if (mx === g) h = 60 * ((bl - r) / d + 2)
    else h = 60 * ((r - g) / d + 4)
  }
  if (h < 0) h += 360
  return { h, s: mx === 0 ? 0 : d / mx, v: mx, clipped }
}

/** Spread of a set of hues, measured the short way round the circle. */
function hueSpread(hs) {
  const ref = hs[0]
  const rel = hs.map((h) => {
    let d = h - ref
    while (d > 180) d -= 360
    while (d < -180) d += 360
    return d
  })
  return Math.max(...rel) - Math.min(...rel)
}

// In the page: where is each cube FACE's centre on screen, and how squarely is
// it facing the camera? Returned per face so a sweep can be read per material.
const FACE_PROBE = () => {
  const { group, camera } = window.__cube
  group.updateMatrixWorld(true)
  camera.updateMatrixWorld(true)
  const V = Object.getPrototypeOf(camera.position).constructor
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
  const m = group.matrixWorld.elements
  const out = []
  for (let f = 0; f < 6; f++) {
    const a = axes[f]
    // world normal: the rotation part of the group matrix applied to the axis
    const nx = m[0] * a[0] + m[4] * a[1] + m[8] * a[2]
    const ny = m[1] * a[0] + m[5] * a[1] + m[9] * a[2]
    const nz = m[2] * a[0] + m[6] * a[1] + m[10] * a[2]
    const nl = Math.hypot(nx, ny, nz)
    const n = [nx / nl, ny / nl, nz / nl]
    // face centre in world space; the cube half-extent is 1 local unit, and nl
    // is the group's scale, so nl IS that half-extent in world units
    const px = m[12] + n[0] * nl, py = m[13] + n[1] * nl, pz = m[14] + n[2] * nl
    const v = new V(px, py, pz)
    v.project(camera)
    const cam = camera.position
    const t = [cam.x - px, cam.y - py, cam.z - pz]
    const tl = Math.hypot(t[0], t[1], t[2])
    const facing = (n[0] * t[0] + n[1] * t[1] + n[2] * t[2]) / tl
    out.push({
      face: f, facing,
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
    })
  }
  return out
}

// ---------------------------------------------------------------- A ---------
async function partA(label, url, wait) {
  const p = await b.newPage()
  await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
  const rows = []
  // A full turn, so every face gets sampled at every angle it is visible from.
  // Half a sweep only ever showed three of the six.
  const YAWS = []
  if (process.env.YAWS) for (const y of process.env.YAWS.split(",")) YAWS.push(Number(y))
  else for (let y = -180; y <= 180; y += 20) YAWS.push(y)
  for (const yaw of YAWS) {
    await p.goto(`${url}&yaw=${yaw}`, { waitUntil: "networkidle2", timeout: 120000 })
    await wait(p)
    const probe = await p.evaluate(FACE_PROBE)
    const png = await p.screenshot()
    for (const f of probe) {
      if (f.facing < 0.35) continue // too edge-on to be a fair sample
      const c = await hsvAt(png, f.x, f.y)
      if (c) rows.push({ yaw, face: f.face, facing: f.facing, ...c })
    }
  }
  await p.close()

  console.log(`\n--- A: whole-cube rotation, ${label} ---`)
  console.log("face        samples  hue range   sat range    val range   dHue   clipped %")
  for (let f = 0; f < 6; f++) {
    const r = rows.filter((x) => x.face === f)
    if (r.length < 2) continue
    const hs = r.map((x) => x.h), ss = r.map((x) => x.s), vs = r.map((x) => x.v), cl = r.map((x) => x.clipped)
    console.log(
      `${FACE_NAME[f].padEnd(10)} ${String(r.length).padStart(6)}   ` +
      `${Math.min(...hs).toFixed(0).padStart(3)}-${Math.max(...hs).toFixed(0).padEnd(4)}   ` +
      `${Math.min(...ss).toFixed(2)}-${Math.max(...ss).toFixed(2)}   ` +
      `${Math.min(...vs).toFixed(2)}-${Math.max(...vs).toFixed(2)}   ${hueSpread(hs).toFixed(1).padStart(4)}   ` +
      `${(100 * Math.min(...cl)).toFixed(0).padStart(3)}-${(100 * Math.max(...cl)).toFixed(0)}`
    )
  }
  return rows
}

// ---------------------------------------------------------------- B ---------
// A layer turn, driven BY HAND against a frozen pose.
//
// Watching the cube turn on its own does not work as a measurement: a
// screenshot costs more than a frame, so consecutive samples land in different
// turns, and a probe that re-picks the most-facing tile each time reports the
// hue jumping 170 degrees when all that happened is that it started looking at
// a different tile. That number is about the harness, not the render.
//
// So: freeze everything, attach one layer to the pivot, and step the angle. One
// parameter moves, the tile is the SAME tile at every step, and the crops are
// written at 1:1 — a downscaled contact sheet destroys the fine texture that is
// the thing under question.
const SETUP_TURN = () => {
  const { group, pivot, cubies } = window.__cube
  // Top layer: cell centres sit at -1 + (2i+1)/3, so the top row is +2/3.
  const layer = cubies.filter((m) => m.position.y > 0.5)
  for (const m of layer) pivot.attach(m)
  pivot.rotation.set(0, 0, 0)
  group.updateMatrixWorld(true)
  return { attached: pivot.children.length, total: cubies.length }
}

const SET_ANGLE = (deg) => {
  const { pivot, group } = window.__cube
  pivot.rotation.y = (deg * Math.PI) / 180
  group.updateMatrixWorld(true)
}

// Lock onto ONE tile: a specific mesh index and one of its outward faces.
const LOCK_TILE = () => {
  const { pivot, camera, group } = window.__cube
  group.updateMatrixWorld(true)
  camera.updateMatrixWorld(true)
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
  let best = null
  pivot.children.forEach((mesh, i) => {
    const outer = mesh.userData && mesh.userData.outer
    if (!outer) return
    const m = mesh.matrixWorld.elements
    for (let f = 0; f < 6; f++) {
      if (!outer[f]) continue
      const a = axes[f]
      const n = [m[0]*a[0]+m[4]*a[1]+m[8]*a[2], m[1]*a[0]+m[5]*a[1]+m[9]*a[2], m[2]*a[0]+m[6]*a[1]+m[10]*a[2]]
      const nl = Math.hypot(n[0], n[1], n[2])
      const cam = camera.position
      const px = m[12] + (n[0]/nl)*(nl/3), py = m[13] + (n[1]/nl)*(nl/3), pz = m[14] + (n[2]/nl)*(nl/3)
      const t = [cam.x-px, cam.y-py, cam.z-pz]
      const tl = Math.hypot(t[0], t[1], t[2])
      const facing = (n[0]*t[0] + n[1]*t[1] + n[2]*t[2]) / (nl*tl)
      if (!best || facing > best.facing) best = { i, f, facing }
    }
  })
  return best
}

// Where is that locked tile NOW?
const PROJECT_TILE = ({ i, f }) => {
  const { pivot, camera, group } = window.__cube
  group.updateMatrixWorld(true)
  camera.updateMatrixWorld(true)
  const V = Object.getPrototypeOf(camera.position).constructor
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
  const mesh = pivot.children[i]
  const m = mesh.matrixWorld.elements
  const a = axes[f]
  const n = [m[0]*a[0]+m[4]*a[1]+m[8]*a[2], m[1]*a[0]+m[5]*a[1]+m[9]*a[2], m[2]*a[0]+m[6]*a[1]+m[10]*a[2]]
  const nl = Math.hypot(n[0], n[1], n[2])
  const px = m[12] + (n[0]/nl)*(nl/3), py = m[13] + (n[1]/nl)*(nl/3), pz = m[14] + (n[2]/nl)*(nl/3)
  const v = new V(px, py, pz)
  v.project(camera)
  const cam = camera.position
  const t = [cam.x-px, cam.y-py, cam.z-pz]
  const tl = Math.hypot(t[0], t[1], t[2])
  return {
    facing: (n[0]*t[0] + n[1]*t[1] + n[2]*t[2]) / (nl*tl),
    x: (v.x*0.5+0.5) * window.innerWidth,
    y: (-v.y*0.5+0.5) * window.innerHeight,
  }
}

async function partB() {
  const p = await b.newPage()
  await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
  await p.goto(`${BASE}?freeze=1&scramble=0&fx=0`, { waitUntil: "networkidle2", timeout: 120000 })
  await p.waitForFunction(() => window.__settled === true, { timeout: 120000 })

  const setup = await p.evaluate(SETUP_TURN)
  const tile = await p.evaluate(LOCK_TILE)
  console.log(`
--- B: one layer quarter-turn, frozen pose, driven by hand ---`)
  console.log(`  ${setup.attached} of ${setup.total} cubelets on the pivot; tracking mesh ${tile.i} face ${tile.f}`)
  console.log("  angle   facing   hue   sat   val")

  const ANGLES = [0, 15, 30, 45, 60, 75, 90]
  const hues = [], crops = []
  for (const deg of ANGLES) {
    await p.evaluate(SET_ANGLE, deg)
    // two frames, so the render that follows the change is the one captured
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const at = await p.evaluate(PROJECT_TILE, tile)
    const png = await p.screenshot()
    const c = await hsvAt(png, at.x, at.y)
    if (c) {
      hues.push(c.h)
      console.log(`  ${String(deg).padStart(5)}   ${at.facing.toFixed(2)}   ${c.h.toFixed(0).padStart(3)}  ${c.s.toFixed(2)}  ${c.v.toFixed(2)}`)
    } else {
      console.log(`  ${String(deg).padStart(5)}   ${at.facing.toFixed(2)}   off frame`)
    }
    // 1:1 crop, NOT resized: a downscaled sheet destroys exactly the fine
    // texture that "the colours distort" would be about.
    crops.push(await sharp(png).extract({ left: 220, top: 110, width: 460, height: 420 }).png().toBuffer())
  }
  await p.close()

  if (hues.length > 1) console.log(`
  hue spread across the whole quarter turn: ${hueSpread(hues).toFixed(1)} degrees`)
  const cols = 4, rows = Math.ceil(crops.length / cols)
  await sharp({ create: { width: cols*460 + (cols-1)*6, height: rows*420 + (rows-1)*6, channels: 3, background: "#0b1720" } })
    .composite(crops.map((input, i) => ({ input, left: (i%cols)*466, top: Math.floor(i/cols)*426 })))
    .png().toFile("shots/turn-strip.png")
  console.log("  wrote shots/turn-strip.png at 1:1 — 0 to 90 degrees in 15 degree steps")
}

if (!ONLY || ONLY === "a") {
  const a1 = await partA("v1 raster", `${BASE}?freeze=1&scramble=0&fx=0`, (p) =>
    p.waitForFunction(() => window.__settled === true, { timeout: 120000 }).catch(() => {}))
  const a2 = await partA("v2 traced", `${BASE}v2.html?freeze=1&scramble=0&fx=0&pts=90`, (p) =>
    p.waitForFunction(() => window.__pt && window.__pt.converged, { timeout: 300000, polling: 200 })
      .catch(() => console.log("  v2 did not converge")))

  // The handoff, PAIRED BY ANGLE.
  //
  // Ranges taken over a sweep cannot show this: two renderers can have the same
  // spread and still differ at every single angle inside it. What a viewer
  // actually sees is one pose changing under them — raster while they turn it,
  // traced once they stop — so the comparison has to be pose by pose.
  console.log("\n--- raster -> traced, at the SAME pose: what settles under the viewer ---")
  console.log("face        pairs   mean dHue   mean dSat   mean dVal   worst dVal")
  const key = (r) => `${r.face}:${r.yaw}`
  const m2 = new Map(a2.map((r) => [key(r), r]))
  for (let f = 0; f < 6; f++) {
    const pairs = a1.filter((r) => r.face === f).map((r) => [r, m2.get(key(r))]).filter(([, y]) => y)
    if (!pairs.length) continue
    const dh = pairs.map(([x, y]) => { let d = y.h - x.h; while (d > 180) d -= 360; while (d < -180) d += 360; return d })
    const ds = pairs.map(([x, y]) => y.s - x.s)
    const dv = pairs.map(([x, y]) => y.v - x.v)
    const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length
    const worst = dv.reduce((p, q) => (Math.abs(q) > Math.abs(p) ? q : p), 0)
    console.log(
      `${FACE_NAME[f].padEnd(10)} ${String(pairs.length).padStart(5)}   ` +
      `${mean(dh).toFixed(1).padStart(8)}   ${mean(ds).toFixed(3).padStart(9)}   ` +
      `${mean(dv).toFixed(3).padStart(9)}   ${worst.toFixed(3).padStart(9)}`
    )
    // Per-angle for whichever face moved most, because a mean cannot tell a
    // constant offset (the albedo bake is wrong) from one that grows as the
    // face turns away (a grazing-angle term the tracer handles differently).
    if (process.argv.includes("--per-angle")) {
      for (const [x, y] of pairs) {
        console.log(`     yaw ${String(x.yaw).padStart(4)}  facing ${x.facing.toFixed(2)}  ` +
          `sat ${x.s.toFixed(2)} -> ${y.s.toFixed(2)}   val ${x.v.toFixed(2)} -> ${y.v.toFixed(2)}`)
      }
    }
  }
}
if (!ONLY || ONLY === "b") await partB()
await b.close()
