// The two frames either side of the cut, as the frozen pair they actually are.
//
// The filmstrip cannot measure the join: a screenshot costs more than a frame,
// so filming at a fixed interval never lands on it. The first attempt sampled
// t=0.87 of the dive and t=0.02 of the arrival and compared two frames that were
// never adjacent.
//
// So the portal is PARKED — `seek()` stops its clock — and the last outgoing
// frame and the first incoming frame are rendered as a still pair. One variable,
// frozen pose, which is the same rule every parameter sweep in this project runs
// under.
//
// The scale metric had to change too. Autocorrelation finds a texture's PERIOD,
// and at the cut less than a third of one period is on screen: there is no
// period to find, and the search just returns its lowest lag looking confident.
// What is measurable is the SHAPE of the correlation falloff. If two images show
// the same material at the same texel density, their r(k) curves lie on top of
// each other; if one is magnified by s, its curve is the other stretched by s.
// So: find the s that best maps one onto the other. s = 1 is a match, and it
// works with no full period anywhere in frame.
//
//   node tools/cut-check.mjs
import puppeteer from "puppeteer"
import sharp from "sharp"
import { mkdir, rm } from "node:fs/promises"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
// One-variable sweeps need no edit to this file:
//   node tools/cut-check.mjs dof=0
//   node tools/cut-check.mjs world=ice rig=0
//
// Command-line pairs are MERGED over the defaults rather than appended, because
// URLSearchParams.get returns the FIRST match — so an appended `world=ice` is
// silently ignored behind the default `world=sand`, and the tool reports on the
// scene you were trying to replace while looking like it worked.
function query() {
    const q = new URLSearchParams({ world: "sand", fx: "0", scramble: "0" })
    for (const a of process.argv.slice(2)) {
        const i = a.indexOf("=")
        if (i > 0) q.set(a.slice(0, i), a.slice(i + 1))
    }
    return q.toString()
}
const W = 900, H = 820
const PATCH = 512
const KMAX = 90
await mkdir("shots", { recursive: true })

/** Normalised autocorrelation of the mid-frame, r(1..KMAX), both axes pooled. */
async function correlogram(png) {
    const { data, info } = await sharp(png)
        .extract({ left: Math.round(W / 2 - PATCH / 2), top: Math.round(H / 2 - PATCH / 2), width: PATCH, height: PATCH })
        .greyscale().raw().toBuffer({ resolveWithObject: true })
    const n = info.width
    // Pool rows and columns: sand has a direction (the wind ripples), and a
    // single axis would measure that direction rather than the density.
    const series = []
    for (let y = 0; y < info.height; y += 4) {
        const row = new Float64Array(n)
        for (let x = 0; x < n; x++) row[x] = data[y * n + x]
        series.push(row)
    }
    for (let x = 0; x < n; x += 4) {
        const col = new Float64Array(info.height)
        for (let y = 0; y < info.height; y++) col[y] = data[y * n + x]
        series.push(col)
    }
    const r = new Float64Array(KMAX + 1)
    let var0 = 0
    for (const sig of series) {
        let mean = 0
        for (const v of sig) mean += v
        mean /= sig.length
        for (let i = 0; i < sig.length; i++) sig[i] -= mean
        let v0 = 0
        for (const v of sig) v0 += v * v
        var0 += v0 / sig.length
        for (let k = 1; k <= KMAX; k++) {
            let dot = 0
            for (let i = 0; i + k < sig.length; i++) dot += sig[i] * sig[i + k]
            r[k] += dot / (sig.length - k)
        }
    }
    for (let k = 1; k <= KMAX; k++) r[k] /= var0
    return { r, energy: Math.sqrt(var0 / series.length) }
}

/** The scale s that best maps curve A onto curve B. 1 means matched density. */
function scaleBetween(a, b) {
    const at = (curve, k) => {
        if (k < 1) return 1
        if (k >= KMAX) return curve[KMAX]
        const i = Math.floor(k)
        const f = k - i
        return curve[i] * (1 - f) + curve[i + 1] * f
    }
    let bestS = 1, bestErr = Infinity
    for (let s = 0.4; s <= 2.5; s += 0.005) {
        let err = 0, n = 0
        for (let k = 2; k <= 60; k++) {
            const d = at(a, k) - at(b, k * s)
            err += d * d
            n++
        }
        err /= n
        if (err < bestErr) { bestErr = err; bestS = s }
    }
    return { s: bestS, err: bestErr }
}

const br = await puppeteer.launch({
    headless: true, userDataDir: "./.cache/pt-profile",
    args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})
const p = await br.newPage()
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
const URL_ = `${BASE}?${query()}`
/*
 * A dead dev server produced five identical "results" in a row.
 *
 * puppeteer threw ERR_CONNECTION_REFUSED, the tool exited, and every downstream
 * step then measured the PREVIOUS run's screenshots still sitting in shots/ —
 * so five different tile numbers all reported byte-identical numbers and looked
 * like a finding. It cost a wrong diagnosis. Stale outputs are deleted before
 * anything can be written, so a crash leaves no results rather than old ones.
 */
for (const f of ["shots/cut-before.png", "shots/cut-after.png", "shots/cut-pair.png"]) {
    try { await rm(f) } catch { /* first run */ }
}
await p.goto(URL_, { waitUntil: "networkidle2", timeout: 120000 })
await p.waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })

/** Park the portal, let two frames render, and shoot. */
async function frameAt(phase, t) {
    await p.evaluate(([ph, tt]) => window.__portal.seek(ph, tt), [phase, t])
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    return p.screenshot()
}

const before = await frameAt("diving", 1)
const after = await frameAt("arriving", 0)
const info = await p.evaluate(() => window.__portal.debug())
await p.close()
await br.close()

await sharp(before).toFile("shots/cut-before.png")
await sharp(after).toFile("shots/cut-after.png")
await sharp({ create: { width: W * 2 + 8, height: H, channels: 3, background: "#0b1720" } })
    .composite([{ input: before, left: 0, top: 0 }, { input: after, left: W + 8, top: 0 }])
    .png().toFile("shots/cut-pair.png")

const ca = await correlogram(before)
const cb = await correlogram(after)

/*
 * Scale by direct ALIGNMENT, not by fitting correlation curves.
 *
 * The curve fit was the metric this whole transition was judged on and it is
 * wrong in a specific, expensive way: it has no notion of translation, so a
 * patch that is correctly scaled but shifted a few pixels comes back as a SCALE
 * error. Lava measured 0.810 that way — a 19% magnification that did not exist.
 * Aligning directly says scale 1.00, shift 36 px, correlation 0.89: the same
 * image, slightly offset.
 *
 * That mattered because "the shapes are the wrong size" was the actual
 * complaint, and the metric agreeing with it for the wrong reason sent the work
 * chasing a scale bug for an afternoon.
 *
 * This searches scale AND offset and reports the correlation at the best fit,
 * which is the number that says whether the two frames are the same image at
 * all. The curve fit is kept alongside it, because it is still the only thing
 * that works when there is genuinely no shift to find.
 */
async function alignScale() {
    const K = 300
    const A = await sharp(before).extract({ left: (W - K) / 2, top: (H - K) / 2, width: K, height: K })
        .greyscale().raw().toBuffer()
    const ma = A.reduce((a, b) => a + b, 0) / A.length
    let best = { r: -2, s: 1, dx: 0, dy: 0 }
    for (let sc = 0.90; sc <= 1.14; sc += 0.02) {
        const c = Math.round(K / sc)
        for (let dx = -44; dx <= 44; dx += 4) for (let dy = -44; dy <= 44; dy += 4) {
            const L = Math.round((W - c) / 2) + dx, T = Math.round((H - c) / 2) + dy
            if (L < 0 || T < 0 || L + c > W || T + c > H) continue
            const b = await sharp(after).extract({ left: L, top: T, width: c, height: c })
                .resize(K, K, { kernel: "lanczos3" }).greyscale().raw().toBuffer()
            const mb = b.reduce((x, y) => x + y, 0) / b.length
            let n = 0, da = 0, db = 0
            for (let i = 0; i < A.length; i++) { const x = A[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y }
            const r = n / Math.sqrt(da * db)
            if (r > best.r) best = { r, s: sc, dx, dy }
        }
    }
    return best
}
const fit = await alignScale()
const { s, err } = scaleBetween(ca.r, cb.r)

const hueOf = async (png) => {
    const crop = await sharp(png).extract({ left: W / 2 - 180, top: H / 2 - 180, width: 360, height: 360 }).png().toBuffer()
    const st = await sharp(crop).stats()
    const [r, g, b] = st.channels.slice(0, 3).map((c) => c.mean / 255)
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
    let h = 0
    if (d > 1e-6) {
        if (mx === r) h = 60 * (((g - b) / d) % 6)
        else if (mx === g) h = 60 * ((b - r) / d + 2)
        else h = 60 * ((r - g) / d + 4)
    }
    return { h: h < 0 ? h + 360 : h, s: mx === 0 ? 0 : d / mx, v: mx }
}
/*
 * Energy in the FINE band, which the correlation fit does not separate.
 *
 * The scale fit can read 1.000 while the two frames plainly differ, and it did:
 * reported as "still different frames" by eye against a full set of passing
 * numbers. The fit compares the SHAPE of a correlation curve over lags 2-60 px,
 * so two images can agree on their large structure and disagree completely about
 * how much detail sits on top of it.
 *
 * High-pass by subtracting a blur, then take the stdev. If one side has
 * geometry the other cannot have — a displaced mesh against a flat sticker —
 * this is where it shows.
 */
/*
 * Energy per SPATIAL BAND, which is the only way to answer "which part differs".
 *
 * Two metrics said matched while the frames plainly did not: the correlation fit
 * (which only looks at lags 2-60 px of a 512 px patch, so it is blind to
 * anything bigger than an eighth of the crop) and the fine-grain stdev. Both
 * were true and both were narrow. Structure larger than 60 px was measured by
 * nothing at all — and on this crop that is exactly where the big crater shapes
 * live, i.e. the thing the eye actually reads.
 *
 * The lesson is the one the harness keeps re-learning: a metric that passes is
 * a statement about the band it looks at, and nothing else.
 */
async function bands(png) {
    const box = { left: Math.round(W / 2 - PATCH / 2), top: Math.round(H / 2 - PATCH / 2), width: PATCH, height: PATCH }
    const at = async (r) =>
        r === 0
            ? sharp(png).extract(box).greyscale().raw().toBuffer()
            : sharp(png).extract(box).greyscale().blur(r).raw().toBuffer()
    const [b0, b2, b10, b40, b120] = await Promise.all([at(0), at(2.2), at(10), at(40), at(120)])
    const sd = (a, b) => {
        let sum = 0, sum2 = 0
        for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; sum += d; sum2 += d * d }
        return Math.sqrt(sum2 / a.length - (sum / a.length) ** 2)
    }
    const flat = new Uint8Array(b40.length)
    // BROAD is the band that mattered and was missing. Everything above was
    // capped at 40 px in a 512 px crop, so structure filling a third of the
    // frame — which is what the eye reads first — was measured by nothing.
    return {
        fine: sd(b0, b2), mid: sd(b2, b10), coarse: sd(b10, b40),
        broad: sd(b40, b120), base: sd(b120, flat),
    }
}

async function grain(png) {
    const box = { left: Math.round(W / 2 - PATCH / 2), top: Math.round(H / 2 - PATCH / 2), width: PATCH, height: PATCH }
    const flat = await sharp(png).extract(box).greyscale().raw().toBuffer()
    const soft = await sharp(png).extract(box).greyscale().blur(2.2).raw().toBuffer()
    let sum = 0, sum2 = 0
    for (let i = 0; i < flat.length; i++) {
        const d = flat[i] - soft[i]
        sum += d
        sum2 += d * d
    }
    const n = flat.length
    return Math.sqrt(sum2 / n - (sum / n) ** 2)
}
const ga = await grain(before)
const gb = await grain(after)
const ba = await bands(before)
const bb = await bands(after)

const ha = await hueOf(before)
const hb = await hueOf(after)
const dHue = (() => { const d = Math.abs(hb.h - ha.h); return d > 180 ? 360 - d : d })()

console.log("the cut, as a frozen pair")
console.log(`  ${URL_}`)
console.log("")
console.log(`  cut distance      ${info.cutDistance.toFixed(3)} cube units from the tile`)
console.log(`  desert height     ${info.desertHeight.toFixed(3)} m above the sand`)
console.log(`  visible repeats   ${info.visibleRepeats.toFixed(4)} of one sand texture, both sides by construction`)
console.log(`  sun elevation     ${info.sunElevation.toFixed(1)} deg`)
console.log("")
console.log(`  G1 same image     scale ${fit.s.toFixed(2)}  shift ${fit.dx},${fit.dy} px  ` +
    `correlation ${fit.r.toFixed(3)}   ${Math.abs(fit.s - 1) <= 0.04 && fit.r >= 0.6 ? "PASS" : "FAIL"}`)
console.log(`     curve fit      scale ${s.toFixed(3)} residual ${err.toFixed(5)}   ` +
    `(blind to translation — see alignScale)`)
console.log(`  G2 same sand      hue ${ha.h.toFixed(0)} -> ${hb.h.toFixed(0)}   ${dHue.toFixed(1)} deg   ` +
    `${dHue <= 5 ? "PASS" : "FAIL"}`)
console.log(`     saturation     ${ha.s.toFixed(2)} -> ${hb.s.toFixed(2)}`)
console.log(`     value          ${ha.v.toFixed(2)} -> ${hb.v.toFixed(2)}`)
console.log(`     contrast       ${ca.energy.toFixed(1)} -> ${cb.energy.toFixed(1)}`)
const dGrain = Math.abs(gb - ga) / Math.max(1e-6, ga)
console.log(`  G3 fine detail    grain ${ga.toFixed(2)} -> ${gb.toFixed(2)}   ${(dGrain * 100).toFixed(0)}% apart   ` +
    `${dGrain <= 0.12 ? "PASS" : "FAIL"}`)
console.log("")
console.log("  G4 energy per band — which part of the picture actually differs")
for (const k of ["fine", "mid", "coarse", "broad"]) {
    const d = Math.abs(bb[k] - ba[k]) / Math.max(1e-6, ba[k])
    const px = { fine: "under 2 px", mid: "2 - 10 px", coarse: "10 - 40 px", broad: "40 - 120 px" }[k]
    console.log(`     ${k.padEnd(7)} ${px.padEnd(11)} ${ba[k].toFixed(2).padStart(6)} -> ${bb[k].toFixed(2).padStart(6)}   ` +
        `${(d * 100).toFixed(0).padStart(3)}% apart   ${d <= 0.15 ? "PASS" : "FAIL"}`)
}
console.log("")
console.log("wrote shots/cut-pair.png — the two frames, side by side, at 1:1")
