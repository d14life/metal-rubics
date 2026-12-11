// Metal Rubics — Originkit
// Using component defaults.

"use client"

import * as React from "react"
import { useEffect, useRef } from "react"
import DEFAULT_FACE_SETS from "../../faceSets.json"
import type { FaceSet } from "../../types"
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js"
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js"
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js"
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js"
import {
    animate,
    type AnimationPlaybackControls,
    type Transition,
} from "motion/react"
import * as THREE from "three"
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js"
import type { PathTraceLayer } from "../../v2/PathTraceLayer"
// Mandatory: without this every RectAreaLight renders pure black, silently.
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js"
import { SAND_GLSL, SAND_RIPPLES_PER_UV, SAND_RIPPLE_HEIGHT } from "../../world/sand"
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js"
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js"
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js"
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js"

/**
 * Metallic Cube — a real 3D Rubik's cube: every cubie on the shell is a rounded
 * box, auto-scrambled by layer quarter-turns, tumbling on its own and draggable.
 *
 * It takes the same controls as Solid Cube, so the two are the same object seen
 * two ways — this one through WebGL, that one projected onto a 2D canvas. In
 * Metallic mode both wear the same Polished Metal matcap, which is what makes
 * them match.
 */

// A matcap is a lit sphere baked into an image, sampled by the view-space
// normal. It is the whole metal look, which is why the scene needs no lights
// for it — and it is the exact texture Solid Cube samples by hand.
const POLISHED_METAL_MATCAP =
    "https://framerusercontent.com/images/Wkm2ineJ1Md7Xb1oyjF6dqbAw.png"

// The six stickers a real cube wears, in +x, -x, +y, -y, +z, -z order. Custom
// mode starts from these, and falls back to them if the panel's list is emptied
// so the cube is never left unpainted.
const RUBIK_COLORS = [
    "#B71234",
    "#FF5800",
    "#FFFFFF",
    "#FFD500",
    "#009B48",
    "#0046AD",
]

// Shading and perspective are no longer on the panel — these are the values
// they sat at, now fixed.
const SHADING = 0.5
const PERSPECTIVE = 0.15

// --- real-world scale ---------------------------------------------------
// The cube spans 2 scene units and a real 3x3 is 57 mm, so 1 unit = 28.5 mm.
// Every number below is meaningless without this line.
const MM_PER_UNIT = 57 / 2

// A wide lens shoved into the subject is the single biggest CG tell. The old
// distance (1 / PERSPECTIVE = 6.67 units) gives a near/far face ratio of
// 1.35 — a 35% keystone across 57 mm. 26 units brings it to 1.08, which is
// what a real product shot on a long lens measures.
const CAMERA_DISTANCE_UNITS = 26

// One view transform, applied exactly once, exposure stated in stops.
/**
 * Exposure in stops. Was -0.72 — a deliberate 40% cut made when the scene was
 * lit by a painted gradient and the analytic lights were doing all the work.
 * With a real HDRI carrying the load that reads as simply dark. Swept.
 */
/**
 * The view transform. This is the single largest control over how saturated
 * the whole image looks, and it is easy to mistake for a texture problem.
 * AgX desaturates highlights hard by design — that filmic restraint is the
 * entire point of it — so on a scene with strong material colour it reads as
 * dull. Khronos PBR Neutral rolls off without pulling chroma out.
 */
const TONE_MAPS: Record<string, THREE.ToneMapping> = {
    agx: THREE.AgXToneMapping,
    neutral: THREE.NeutralToneMapping,
    aces: THREE.ACESFilmicToneMapping,
    cineon: THREE.CineonToneMapping,
    reinhard: THREE.ReinhardToneMapping,
    linear: THREE.LinearToneMapping,
}
/**
 * Khronos PBR Neutral, not AgX.
 *
 * AgX desaturates highlights hard — that filmic restraint IS the look, and on
 * a scene whose whole subject is material colour it reads as dull. Measured on
 * the same frame: AgX gave mean 89.8 with stdev 66.4; Neutral gave 69.6 with
 * stdev **77.7** — darker overall but markedly more chroma and contrast, which
 * is exactly the trade this object wants. Neutral is designed to preserve
 * material appearance rather than impose a film curve, and that is the job
 * here. Exposure is raised to pay back the mean.
 */
const DEFAULT_TONEMAP = "neutral"

/**
 * -0.5, and the sign matters more than the number.
 *
 * This was pushed UP to 0.9 to answer "everything looks dark", and that was
 * exactly backwards: raising exposure pushes the whole image toward the top of
 * the tone curve, which is precisely where saturation dies. It made things
 * duller while making them brighter. Measured across the whole cube:
 *
 *   EV  0.9   mean saturation 0.339   20.4% near-blown
 *   EV  0.0   mean saturation 0.434   17.0%
 *   EV -0.6   mean saturation 0.516   14.4%
 *
 * Checked against the libraries' own preview renders, which is the only
 * external reference available: a red leather pack sits at saturation 0.80 on
 * its own sphere and reached 0.49 here at EV 0.9, 0.77 at EV -0.9. Dark packs
 * were being lifted several stops — a near-black plastic was rendering as light
 * blue-grey.
 *
 * The rule that fell out of it: **exposure is set once, for correctness.**
 * Brightness differences between materials are the materials, and belong in
 * each face's own `gain`, not in the camera.
 */
const EXPOSURE_EV = -0.5

// A 64-face PMREM probe cannot represent roughness below this; anything
// glossier has to get its highlight from an analytic light instead.
/** Broad key with real softboxes: the classic product-photography environment. */
/**
 * The generated ICE environment, not a downloaded photo.
 *
 * Measured env-only: 43.9 mean against photo_studio_01's 66.2, but with a
 * HIGHER stdev (67.5 vs 63.6) — less ambient, more modelling, which is the
 * look this palette wants. It also means the backdrop and the reflections
 * finally show the same room, and the shipped file loses 1.5 MB.
 */
const DEFAULT_HDRI = "hdri/ice.hdr"

/**
 * Set once from renderer capabilities, not guessed. Typically 16 on desktop.
 * The faces are seen at grazing angles carrying one continuous image across
 * nine cubelets — the exact case anisotropic filtering exists for — and it
 * costs nothing measurable here.
 */
let MAX_ANISOTROPY = 8

/** Measured by sweeping and looking — see NOTES. */
/** Strength of the normal-variance term. 0 disables specular AA entirely. */
/** How hard the rim of each tile is abraded. 0 is a factory-fresh surface. */
const EDGE_WEAR = 0.55

/** The cube's own plastic. Dark, unevenly matte, and tiled tight. */
const BODY_PACK = "acg-Rubber004"
const BODY_REPEAT = 9

/**
 * Mip bias, in LOD units. Negative sharpens. -1 samples roughly the mip that
 * would be chosen at twice the resolution.
 */
const LOD_BIAS = -1.5

const SPEC_AA = 0.5

/**
 * OFF by default, after sweeping it.
 *
 * Bloom needs something far brighter than the scene to bleed from. The
 * brightest thing in this frame is the snow face — a LARGE, FLAT, matte area,
 * not a small specular — so at any threshold low enough to catch a highlight,
 * the snow goes first and the subject turns into a glow. Above ~2.6 nothing in
 * the scene qualifies at all and the pass is inert. There is no window between
 * those. Kept switchable via `?bloom=0.3` for a material set that includes
 * something genuinely emissive.
 */
const BLOOM_STRENGTH = 0

const AO_RADIUS = 0.5
const AO_SCALE = 1.6
const AO_THICKNESS = 0.6

const ROUGHNESS_FLOOR = 0.054

// --- ground, shadow, float ----------------------------------------------
// The cube is 57 mm and floats 0.55 units (15.7 mm) above the plane. It starts
// resting on that plane and rises into the float, because the resting frame is
// the only moment the shadow can prove the ground is really there.
const GROUND_Y = -1.0
const FLOAT_HEIGHT = 0.55
const REST_SECONDS = 1.1
const RISE_SECONDS = 2.2

// A cast shadow is never black — it is ground lit by the environment alone, so
// it takes the environment's hue. This studio is cold, so the shadow is cold.
const SHADOW_COLOR = 0x0d1626
const SHADOW_OPACITY = 0.34

// The canvas is full-bleed and owns the background, so there is no page colour
// to match against — which removes the seam a tone-mapped background would
// otherwise create with a CSS one.
const BACKDROP_COLOR = 0x101d27

/**
 * How hard the environment is blurred when used as the backdrop. A product
 * shot wants a soft ground that agrees with the reflections, not a legible
 * photograph competing with the subject.
 */
const BACKDROP_BLUR = 0.55
/**
 * 0.02, swept. The generated environment carries a broad bright ceiling scrim
 * that dominates the blurred backdrop average, so anything higher washes the
 * ICE palette out to mid-grey. This low keeps the backdrop dark and cold while
 * still showing a real gradient falloff rather than a painted flat colour.
 */
const BACKDROP_INTENSITY = 0.02
// Slightly above the backdrop, so the pool of light reads and the shadow has
// something to darken. Below the backdrop and the floor becomes a dark hole.
const FLOOR_COLOR = 0x243642

// At f/8 a 57 mm subject has roughly 13 mm of total depth of field. Nothing in
// a real macro frame is entirely sharp, so a pixel-crisp render is its own tell.
const DOF_APERTURE = 0.00155
const DOF_MAX_BLUR = 0.012

// Camera elevation is a composition constraint, not decoration: at 0 degrees the
// floor is exactly edge-on, so the cast shadow is a one-pixel line and all the
// shadow work is invisible. A product shot sits a little above its subject.
const CAMERA_ELEVATION_DEG = 11

// A single directional light plus PCFSoft gives a shadow of uniform softness,
// but a real shadow is sharp and dark where the object touches and soft and
// pale where it is far. That difference is most of what makes contact read, so
// it gets its own patch of occlusion that tightens as the cube comes down.
const CONTACT_OPACITY_RESTING = 0.62
const CONTACT_OPACITY_FLOATING = 0.20
const CONTACT_SCALE_RESTING = 0.78
const CONTACT_SCALE_FLOATING = 1.35

// Bring face f round to face the camera. Face order is +x, -x, +y, -y, +z, -z.
const FACE_POSE: Array<[number, number]> = [
    [0, -Math.PI / 2], // +x
    [0, Math.PI / 2],  // -x
    [Math.PI / 2, 0],  // +y
    [-Math.PI / 2, 0], // -y
    [0, 0],            // +z
    [0, Math.PI],      // -z
]

/**
 * Total raster pixels allowed per frame. **Off by default — see below.**
 *
 * The reasoning was sound and the measurement did not support it, so it does not
 * ship. Recorded here because the next person will have the same idea.
 *
 * The idea: v2's tracer already budgets pixels rather than capping a ratio, so
 * its cost is the same on a laptop and on a large monitor. The raster path caps
 * the RATIO and lets the total grow with the window, which is the same bug one
 * layer up. Capping the buffer at 3.5M should have bought most of the frame.
 *
 * Interleaved A/B at 1900x1400 dpr2, budget off against on, three rounds
 * alternating so ambient drift lands on both arms — `tools/budget-ab.mjs`:
 *
 *   round 1   8.15M 13.1 ms   ->  3.50M 17.3 ms   -32%
 *   round 2   8.15M 18.1 ms   ->  3.50M 18.4 ms    -2%
 *   round 3   8.15M 19.0 ms   ->  3.50M 17.5 ms    +8%
 *
 * Two rounds WORSE. Rendering 3.5M pixels into an 8.15M window costs about what
 * rendering 8.15M natively costs — the compositor's upscale appears to eat the
 * saving — and the spread is wider than the effect either way.
 *
 * The pixel RATIO lever is a different matter and is well supported: swept at a
 * fixed window it is monotonic across five points in two separate runs, and 1.75
 * against 2.0 measured 23% fewer pixels for 23% less frame time. Those two
 * results are hard to reconcile and that is not resolved; this machine shares a
 * GPU with the user's browser and swings 2x, which is enough to swallow it.
 *
 * So: `?pxbudget=N` turns it on for anyone able to measure it on a quiet
 * machine. Default 0, because an unproven change that costs sharpness is not a
 * change worth having.
 */
const RASTER_PIXEL_BUDGET = 0

const DEFAULTS = {
    // `as const` or the literal widens to string, and `colorMode` stops
    // satisfying its own union at the call site — which broke `tsc -b`, and so
    // `npm run build`, while `vite build` (no typecheck) kept working.
    colorMode: "metallic" as const,
    colors: ["#B71234", "#FF5800", "#FFFFFF", "#FFD500", "#009B48", "#0046AD"],
    tint: "#ffffff",
    cubeGrid: 3,
    gap: 1,
    rotation: { x: 0, y: 11, z: 0 },
    transition: {
        type: "spring",
        stiffness: 200,
        damping: 20,
        mass: 1,
    } as Transition,
    sizePercent: 95,
    dragSensitivity: 3,
}

// Face order is +x, -x, +y, -y, +z, -z — the classic sticker colours in that
// order.
export const FACE_AXIS: Array<[number, number, number]> = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
]

// Faces that were never on the outside are the cube's own body, so they stay
// black the way a real one is.
const BLANK_COLOR = "#000000"

// ---------------------------------------------------------------------------
// Per-face artwork (added). Six labels are drawn into one atlas, and every
// shell face is given UVs spanning the WHOLE face of the cube rather than the
// cubie — so a label reads across all nine cubies, and a layer turn tears it
// apart and puts it back. RoundedBoxGeometry has no material groups, so this
// is done with UVs and one texture rather than a material array.
// ---------------------------------------------------------------------------
const ATLAS_COLS = 4
const ATLAS_ROWS = 2
const ATLAS_TILE = 512
const BLANK_TILE = 6 // a plain tile for the cube's inner body

/** For each face: which world axes run across (u) and up (v), and their signs. */
const FACE_UV_AXES: Array<[number, number, number, number]> = [
    [2, -1, 1, 1], // +x : u = -z, v = +y
    [2, 1, 1, 1], // -x : u = +z, v = +y
    [0, 1, 2, 1], // +y : u = +x, v = +z
    [0, 1, 2, -1], // -y : u = +x, v = -z
    [0, 1, 1, 1], // +z : u = +x, v = +y
    [0, -1, 1, 1], // -z : u = -x, v = +y
]

/**
 * The atlas multiplies the matcap, so a mid-grey tile reads as metal held back
 * and white type reads as metal at full polish — the label looks etched into
 * the surface instead of printed on top of it.
 */
function makeFaceAtlas(labels: string[]): THREE.CanvasTexture {
    const canvas = document.createElement("canvas")
    canvas.width = ATLAS_COLS * ATLAS_TILE
    canvas.height = ATLAS_ROWS * ATLAS_TILE
    const g = canvas.getContext("2d")!

    g.fillStyle = "#6f7d88"
    g.fillRect(0, 0, canvas.width, canvas.height)

    for (let i = 0; i < ATLAS_COLS * ATLAS_ROWS; i++) {
        const col = i % ATLAS_COLS
        const row = Math.floor(i / ATLAS_COLS)
        const x = col * ATLAS_TILE
        const y = row * ATLAS_TILE

        g.fillStyle = i === BLANK_TILE ? "#20303c" : "#6f7d88"
        g.fillRect(x, y, ATLAS_TILE, ATLAS_TILE)
        if (i >= labels.length || i === BLANK_TILE) continue

        const text = (labels[i] || "").toUpperCase()
        if (!text) continue

        // fit the label to ~78% of the tile, then centre it
        const pad = ATLAS_TILE * 0.11
        let size = ATLAS_TILE * 0.30
        g.textAlign = "center"
        g.textBaseline = "middle"
        for (let n = 0; n < 24; n++) {
            g.font = `900 ${size}px "Segoe UI", system-ui, Arial, sans-serif`
            if (g.measureText(text).width <= ATLAS_TILE - pad * 2) break
            size *= 0.92
        }
        g.fillStyle = "#ffffff"
        g.fillText(text, x + ATLAS_TILE / 2, y + ATLAS_TILE / 2)

        // a hairline inset, so each face reads as a plate
        g.strokeStyle = "rgba(255,255,255,.5)"
        g.lineWidth = ATLAS_TILE * 0.012
        g.strokeRect(x + pad * 0.7, y + pad * 0.7, ATLAS_TILE - pad * 1.4, ATLAS_TILE - pad * 1.4)
    }

    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.flipY = false // so uv (0,0) is the top-left of the canvas
    texture.anisotropy = 4
    texture.needsUpdate = true
    return texture
}

// ---------------------------------------------------------------------------
// Six materials, one per face (added).
//
// Two things this needs that the matcap did not. First an environment: a
// matcap fakes lighting from a baked sphere, so it reflects nothing — and a
// transmissive or mirrored material with nothing to reflect reads as grey
// plastic, not glass. Second, real material groups: RoundedBoxGeometry ships
// as one group, so the triangles have to be sorted into six before a material
// array means anything.
// ---------------------------------------------------------------------------

/** A cold studio: dark floor, ice sky, and one strip light doing the work. */
/**
 * Load a real HDR environment and prefilter it.
 *
 * This is the single largest quality gap between this render and the preview
 * spheres on Poly Haven's own site. Theirs are path-traced under a 32-bit
 * float HDRI whose softboxes carry values in the hundreds; the gradient below
 * is an 8-bit canvas where the brightest possible pixel is 1.0. A specular
 * highlight is the reflection of something brighter than the surface — with
 * nothing above white in the environment there is nothing to reflect, and no
 * roughness or clearcoat value invents one.
 *
 * The canvas version stays as the instant fallback so the first frame is never
 * blank; the HDRI replaces it a few hundred ms later.
 */
function loadHdriEnv(renderer: THREE.WebGLRenderer, file: string): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
        new RGBELoader().load(
            assetUrl(file),
            (tex) => {
                tex.mapping = THREE.EquirectangularReflectionMapping
                const pmrem = new THREE.PMREMGenerator(renderer)
                const env = pmrem.fromEquirectangular(tex).texture
                // A path tracer needs the ORIGINAL equirectangular texture,
                // not this PMREM result: PMREM output is a packed, prefiltered
                // atlas built for a raster lookup, and importance-sampling it
                // requires the real pixels. Keeping it costs one texture and is
                // the difference between the tracer running and throwing.
                env.userData.equirect = tex
                pmrem.dispose()
                resolve(env)
            },
            undefined,
            reject
        )
    })
}

/**
 * A studio environment built in the ICE palette, in FLOAT.
 *
 * This resolves a real conflict. Using a downloaded HDRI as the backdrop is the
 * honest thing to do — the object visibly reflects a room, so that room should
 * be behind it, and a flat colour there is one of the loudest CG tells. But
 * every studio HDRI is warm or neutral grey, and this site's palette is locked
 * cold and dark. Neither side of that is negotiable.
 *
 * The way out is that the two things a photographed HDRI gives you are
 * separable: its COLOUR, which we do not want, and its DYNAMIC RANGE, which is
 * the whole reason it beat the painted gradient. An earlier attempt painted a
 * gradient onto a 2D canvas and failed because a canvas is 8-bit — nothing in
 * it exceeds 1.0, so there was nothing brighter than the surface for a
 * highlight to be a reflection OF. Measured: that gradient delivered mean luma
 * 16.9 where a real HDRI gave 46.1.
 *
 * A Float32 DataTexture has no such ceiling. These softboxes sit at 30-45,
 * which is the same order as the real thing, so the specular behaves like the
 * real thing — while every pixel stays in the ICE range.
 */
function makeIceStudioEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
    const W = 512
    const H = 256
    const data = new Float32Array(W * H * 4)

    // sRGB hex -> linear, because everything below is radiance, not a colour.
    const lin = (hex: number) => {
        const s = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => v / 255)
        return s.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
    }
    const SKY = lin(0x22323e)
    const HORIZON = lin(0x101d27)
    const GROUND = lin(0x070f16)

    /**
     * A softbox: a bright rectangle in equirect space, with a soft edge.
     * `power` is radiance, and it is meant to be far above 1 — that is the
     * entire point of this function.
     */
    // Sizes matter as much as powers here, and that is not obvious.
    //
    // What a surface receives is radiance integrated over the hemisphere, so a
    // source's contribution scales with its SOLID ANGLE as well as its
    // brightness. The first version of this used small boxes at high power and
    // measured mean luma 29.9 against a real studio HDRI's 66.5 — it had the
    // dynamic range but almost none of the area. A photographic studio is
    // mostly large dim scrim, not a few small hot lamps.
    const boxes = [
        // ceiling scrim: broad and dim, and the main source of ambient
        { u: 0.50, v: 0.06, w: 1.60, h: 0.26, power: 7, tint: lin(0xdff6ff) },
        // key: a big softbox high and slightly ahead of the subject
        { u: 0.18, v: 0.24, w: 0.40, h: 0.30, power: 26, tint: lin(0xdff6ff) },
        // fill: broader, lower, opposite the key, dimmer and bluer
        { u: 0.68, v: 0.42, w: 0.50, h: 0.38, power: 11, tint: lin(0x7fd8ff) },
        // rim: a strip behind, to draw an edge on the silhouette
        { u: 0.90, v: 0.30, w: 0.10, h: 0.40, power: 34, tint: lin(0xdff6ff) },
        // a small hot spot, so a polished face has something to catch
        { u: 0.42, v: 0.14, w: 0.05, h: 0.05, power: 120, tint: lin(0xffffff) },
    ]

    for (let y = 0; y < H; y++) {
        const v = y / (H - 1)
        // Two-stop vertical ramp: sky to horizon, horizon to ground.
        const base = [0, 1, 2].map((c) =>
            v < 0.5
                ? SKY[c] + (HORIZON[c] - SKY[c]) * (v / 0.5)
                : HORIZON[c] + (GROUND[c] - HORIZON[c]) * ((v - 0.5) / 0.5)
        )
        for (let x = 0; x < W; x++) {
            const u = x / (W - 1)
            const px = [base[0], base[1], base[2]]

            for (const b of boxes) {
                // Wrap in u, because the environment is a cylinder.
                let du = Math.abs(u - b.u)
                du = Math.min(du, 1 - du)
                const dv = Math.abs(v - b.v)
                // Soft-edged box: 1 in the middle, 0 past the half-size.
                const fu = 1 - Math.min(1, du / (b.w * 0.5))
                const fv = 1 - Math.min(1, dv / (b.h * 0.5))
                if (fu <= 0 || fv <= 0) continue
                // smoothstep on both axes gives a softbox edge rather than a
                // hard rectangle, which is what makes the highlight look like a
                // light and not like a bug.
                const s = fu * fu * (3 - 2 * fu) * (fv * fv * (3 - 2 * fv))
                for (let c = 0; c < 3; c++) px[c] += b.tint[c] * b.power * s
            }

            const i = (y * W + x) * 4
            data[i] = px[0]
            data[i + 1] = px[1]
            data[i + 2] = px[2]
            data[i + 3] = 1
        }
    }

    const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType)
    tex.mapping = THREE.EquirectangularReflectionMapping
    // Float data is already linear radiance — assigning a colour space here
    // would decode it a second time.
    tex.colorSpace = THREE.NoColorSpace
    tex.needsUpdate = true

    const pmrem = new THREE.PMREMGenerator(renderer)
    const env = pmrem.fromEquirectangular(tex).texture
    // Kept, not disposed: see the note in loadHdriEnv.
    env.userData.equirect = tex
    pmrem.dispose()
    return env
}

function makeStudioEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
    const w = 1024
    const h = 512
    const canvas = document.createElement("canvas")
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext("2d")!

    const grad = g.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0.0, "#d3ecf8")
    grad.addColorStop(0.40, "#5f8296")
    grad.addColorStop(0.50, "#22323e")
    grad.addColorStop(1.0, "#070f15")
    g.fillStyle = grad
    g.fillRect(0, 0, w, h)

    // The strip light is what makes polished metal look polished — a smooth
    // gradient alone gives you a dull sheen and nothing to catch the eye.
    g.fillStyle = "#ffffff"
    g.globalAlpha = 0.95
    g.fillRect(w * 0.10, h * 0.15, w * 0.32, h * 0.05)
    g.globalAlpha = 0.4
    g.fillRect(w * 0.63, h * 0.23, w * 0.16, h * 0.028)
    g.globalAlpha = 1

    const equirect = new THREE.CanvasTexture(canvas)
    equirect.mapping = THREE.EquirectangularReflectionMapping
    equirect.colorSpace = THREE.SRGBColorSpace

    const pmrem = new THREE.PMREMGenerator(renderer)
    const env = pmrem.fromEquirectangular(equirect).texture
    env.userData.equirect = equirect
    pmrem.dispose()
    return env
}

/**
 * Load one map. Colour space is the silent killer here: colour is the ONE map
 * that gets an sRGB decode, everything else is data and must be left alone or
 * its values are corrupted with no error and no warning.
 */
function loadMap(
    loader: THREE.TextureLoader,
    slug: string,
    name: string,
    isColour: boolean,
    repeat: number,
    /** Height maps opt out — see below. */
    anisotropy = MAX_ANISOTROPY
): THREE.Texture {
    const t = loader.load(assetUrl(`textures/${slug}/${name}.webp`))
    t.colorSpace = isColour ? THREE.SRGBColorSpace : THREE.NoColorSpace
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(repeat, repeat)
    t.anisotropy = anisotropy
    return t
}

type AnimatedMaps = { maps: THREE.Texture[]; v: [number, number] }

/**
 * Parallax occlusion mapping.
 *
 * Real surface depth without moving a single vertex — which is the entire
 * reason to reach for it here. Vertex displacement was tried first and is a
 * dead end on this object: the cubelets must stay EXACTLY `side` across or the
 * cube stops looking assembled, and displacement either swells them (centred
 * bias, each face by a different amount because the six height maps differ),
 * shrinks them and opens the gaps (inward bias), or tears the rounded bevel
 * apart entirely past ~4x. POM has none of those failure modes: the silhouette
 * is untouched, so every cubelet keeps identical outer dimensions.
 *
 * The march walks the view ray down through the height field and stops at the
 * first layer it is below, then interpolates against the previous step so the
 * result does not stair-step. `displacementMap` is declared only in three.js's
 * VERTEX shader, so the same texture is bound again here under our own name.
 */
/**
 * Resolve `#include <chunk>` the way three.js does, but early — so a shader
 * edit in onBeforeCompile can see the code it means to rewrite. Loops because
 * chunks include other chunks.
 */
/**
 * Resolve an asset path.
 *
 * In dev these are ordinary URLs under public/. The single-file build has no
 * server to fetch from and a strict CSP that blocks every external host, so
 * tools/build-artifact.mjs injects a map of the same paths to data: URIs and
 * this hands them back instead. One indirection, no branching anywhere else.
 */
export function assetUrl(p: string): string {
    const map = (globalThis as { __ASSETS?: Record<string, string> }).__ASSETS
    return map?.[p] ?? p
}

function expandChunks(src: string): string {
    let out = src
    for (let pass = 0; pass < 4; pass++) {
        const next = out.replace(/^[ \t]*#include +<([\w\d_]+)>/gm, (m, name: string) =>
            (THREE.ShaderChunk as Record<string, string>)[name] ?? m
        )
        if (next === out) break
        out = next
    }
    return out
}

const POM_GLSL = /* glsl */ `
uniform sampler2D uHeight;
uniform float uPomScale;
uniform float uPomShadow;
uniform float uPomNear;
uniform float uPomFar;
uniform vec3 uSunView;

/**
 * How much parallax this pixel deserves, 0 to 1.
 *
 * The footprint of one pixel in UV. Below uPomNear the texture is magnified
 * and the march has real texels to walk through; above uPomFar it is minified
 * and every step lands somewhere unrelated, so the march returns noise that
 * crawls as the camera moves.
 *
 * max of the two derivatives rather than the average, because a grazing view
 * is ANISOTROPIC — one axis can be fine while the other is hopeless, and it is
 * the hopeless one that produces the smear.
 */
float pomFade(vec2 baseUv) {
  float fp = max(length(dFdx(baseUv)), length(dFdy(baseUv)));
  return 1.0 - smoothstep(uPomNear, uPomFar, fp);
}

// Fixed, and it has to be a compile-time constant.
//
// The march below deliberately runs the SAME number of iterations for every
// pixel and never breaks out early. That looks wasteful and is the entire
// reason it works: texture derivatives are only defined when control flow is
// uniform across a quad, and an early-exit march makes neighbouring pixels take
// different paths. The first working version broke out of the loop, so the
// hardware got garbage derivatives, picked the 1x1 mip, and rendered every face
// as one flat colour with no error of any kind. GLSL ES 1.00 is what three.js
// emits here, so textureGrad is not available to paper over it.
#define POM_STEPS 16
#define POM_SHADOW_STEPS 6

/**
 * Returns the parallaxed UV in .xy and a self-shadow term in .z.
 *
 * The shadow is the half that makes relief read as relief. Parallax alone moves
 * the picture around convincingly, but every crevice stays as bright as every
 * ridge — so the surface has depth and no weight. Marching a second, shorter
 * ray from the hit point towards the key light and asking whether the height
 * field gets in the way is what puts a dark side on each ridge and light in the
 * troughs. It is a real shadow computed inside the material, on geometry that
 * does not exist.
 */
vec3 pomSample(vec2 baseUv, vec3 viewPos, vec3 nrm) {
  float fade = pomFade(baseUv);
  if (uPomScale <= 0.0 || fade <= 0.001) return vec3(baseUv, 1.0);
  // Faded rather than switched: a hard cutoff puts a visible ring on the ground
  // at whatever distance it fires, which trades a smear for a horizon line.
  float pomDepth = uPomScale * fade;

  // Tangent frame from screen-space derivatives: no tangent attribute needed,
  // and it stays correct under the whole-face UV mapping.
  vec3 dp1 = dFdx(viewPos);
  vec3 dp2 = dFdy(viewPos);
  vec2 duv1 = dFdx(baseUv);
  vec2 duv2 = dFdy(baseUv);
  vec3 dp2perp = cross(dp2, nrm);
  vec3 dp1perp = cross(nrm, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)));
  mat3 tbn = mat3(T * invmax, B * invmax, nrm);
  mat3 toTangent = transpose(tbn);

  vec3 V = normalize(toTangent * normalize(-viewPos));

  // CLAMP the offset; never fade the effect.
  //
  // V.xy / V.z diverges as the surface turns edge-on, so the obvious guard is
  // to fade parallax out at grazing angles. That is wrong here: the faces
  // rotate constantly, so the depth visibly drains out of a face as it swings
  // to the side and floods back as it swings forward. A material must not
  // change because the camera moved. Bounding the denominator keeps the march
  // finite at every angle instead, so the depth is simply always there.
  float denom = max(abs(V.z), 0.35);
  vec2 dir = V.xy / denom;
  float travel = length(dir) * pomDepth;
  float cap = pomDepth * 2.5;
  if (travel > cap) dir *= cap / travel;

  float layerDepth = 1.0 / float(POM_STEPS);
  vec2 deltaUv = dir * pomDepth * layerDepth;

  float depth = 0.0;
  vec2 uv = baseUv;
  // The packs ship height with white high, so depth is its complement.
  float h = 1.0 - texture2D(uHeight, uv).r;
  float prevDepth = 0.0;
  float prevH = h;
  vec2 prevUv = uv;

  for (int i = 0; i < POM_STEPS; i++) {
    // 1.0 while the ray is still above the surface, 0.0 once it has crossed.
    // Selecting with step() instead of breaking is what keeps every pixel on
    // the same path; once crossed, the mix() calls simply stop advancing.
    float going = 1.0 - step(h, depth);
    prevDepth = mix(prevDepth, depth, going);
    prevH = mix(prevH, h, going);
    prevUv = mix(prevUv, uv, going);
    uv = mix(uv, uv - deltaUv, going);
    depth = mix(depth, depth + layerDepth, going);
    h = mix(h, 1.0 - texture2D(uHeight, uv).r, going);
  }

  // One linear step back across the crossing. This is the difference between
  // occlusion mapping and plain steep parallax, which terraces visibly.
  float after = h - depth;
  float before = prevH - prevDepth;
  float w = clamp(after / (after - before + 1e-5), 0.0, 1.0);
  vec2 hitUv = mix(uv, prevUv, w);
  float hitDepth = mix(depth, prevDepth, w);

  // --- self-shadow ---------------------------------------------------------
  float shadow = 1.0;
  if (uPomShadow > 0.0) {
    vec3 L = normalize(toTangent * uSunView);
    // Facing away from the key: there is NO self-shadow to compute.
    //
    // Setting this to 0 instead is the obvious-looking move and it is exactly
    // backwards. This term multiplies the albedo, so it attenuates every light
    // in the scene — fill, rim, bounce and environment included — not just the
    // key. A face turned away from the key is already unlit by it through N.L;
    // zeroing here erased its diffuse entirely and left only the grey specular,
    // which turned the red lava face silver. The height field casts no shadow
    // from a light that is not reaching it, so the answer is 1.0.
    if (L.z <= 0.05) {
      shadow = 1.0;
    } else {
      vec2 sDir = L.xy / max(L.z, 0.35);
      float sTravel = length(sDir) * pomDepth;
      float sCap = pomDepth * 2.5;
      if (sTravel > sCap) sDir *= sCap / sTravel;

      float sStep = hitDepth / float(POM_SHADOW_STEPS);
      vec2 sDelta = sDir * pomDepth / float(POM_SHADOW_STEPS);
      vec2 sUv = hitUv;
      float sDepth = hitDepth;
      float blocked = 0.0;

      // Same rule as the main march: fixed count, no break, so derivatives
      // stay defined.
      for (int i = 0; i < POM_SHADOW_STEPS; i++) {
        sUv += sDelta;
        sDepth -= sStep;
        float sH = 1.0 - texture2D(uHeight, sUv).r;
        // How far the height field rises above the ray at this step.
        //
        // Scaled by a small constant, NOT by the step count. Multiplying by
        // POM_SHADOW_STEPS drove this straight past 1.0 for almost every pixel,
        // so the shadow term sat at its floor everywhere: the diffuse was
        // to nothing and all that survived was the grey environment specular.
        // A red lava face came out silver, which is what gave it away — a
        // shadow that is too strong does not read as dark, it reads as the
        // wrong material.
        blocked = max(blocked, (sDepth - sH) * 2.0);
      }
      shadow = 1.0 - clamp(blocked, 0.0, 1.0) * uPomShadow;
    }
  }

  return vec3(hitUv, shadow);
}
`

/**
 * Grade the albedo AND parallax the UVs, in one injection.
 *
 * Grading first, because it is the fix for the worst material bug this scene
 * had: scaling `material.color` is a MULTIPLY, so it can only pull a channel
 * down or push all three into the tone curve's shoulder — either road ends in
 * a washed-out, desaturated version of a pack that looked right on its own
 * library preview. Here saturation is restored about luma, then contrast, then
 * exposure, so brightening can never cost hue.
 */
/** A URL override, so every sand parameter is a sweep rather than an edit. */
function qsNum(key: string, fallback: number) {
    if (typeof location === "undefined") return fallback
    const v = new URLSearchParams(location.search).get(key)
    return v === null || v === "" || Number.isNaN(Number(v)) ? fallback : Number(v)
}

export function gradeAlbedo(m: THREE.MeshPhysicalMaterial, set: FaceSet, height: THREE.Texture | null) {
    const u = {
        uSat: { value: set.sat },
        uGain: { value: set.gain },
        uContrast: { value: set.contrast },
        uHeight: { value: height },
        uPomScale: { value: set.pom ?? 0 },
        uPomShadow: { value: set.pomShadow ?? 0.4 },
        // Direction TO the key light, in view space — the parallax self-shadow
        // marches towards it and its tangent frame is built in view space too.
        uSunView: { value: new THREE.Vector3(0.4, 0.7, 0.6) },
        uSpecAA: { value: SPEC_AA },
        uLodBias: { value: LOD_BIAS },
        uWear: { value: EDGE_WEAR },
        uPomLayers: { value: 48 },
        /*
         * Where the parallax march stops being worth marching.
         *
         * Reported as "look how laggy that looks, remove this, only use in the
         * cube" against the desert ground, and the diagnosis is exactly right
         * without being quite the whole answer. POM is built for a surface seen
         * roughly face-on with its texture MAGNIFIED — a 57 mm tile at 741 mm.
         * A 260 m ground plane is the opposite case: by ten metres out the
         * texture is minified and the view is grazing, so each of the 16 steps
         * lands in a different texel and the march returns noise. That is the
         * crawling smear.
         *
         * So it is faded rather than deleted, and the fade is on the PIXEL'S UV
         * FOOTPRINT — the quantity that actually decides it. While a texel is
         * larger than a pixel the march has something to march through; once it
         * is smaller there is nothing there but aliasing.
         *
         * Measured footprints, UV per pixel:
         *
         *   desert at the cut, 3.9 m up, face-on     0.0003
         *   cube at the shipping camera              0.0013
         *   desert ground ~20 m out, grazing         0.01+
         *
         * The first band tried was 0.0035 to 0.011 — the smallest values that
         * still cleared the cut and the cube — and it was too aggressive by a
         * long way. It starts fading at about 5 m, and from a 2.4 m eye height
         * the NEAREST visible ground is already 8 m away, so every pixel of
         * ground in the frame had its detail switched off.
         *
         * That produced the fault that survived three rounds of camera work:
         * smooth featureless ground carries no size reference, no size reference
         * reads as distance, and distance reads as ALTITUDE. The desert kept
         * looking like it was seen from the air while the camera was measurably
         * at head height, because the one cue that says "you are standing on
         * this" had been removed to fix a different problem.
         *
         * 0.030 to 0.090 keeps the parallax out to roughly 15 m and drops it by
         * 30, which leaves visible ripples in the near field and still kills the
         * crawl where it lives — at grazing angles a long way out. Swept and
         * looked at: `shots/pomfade-sweep.png`.
         *
         * The cut cannot be touched by any of this: at the join the footprint is
         * two orders of magnitude below the near edge.
         */
        uPomNear: { value: qsNum("pomnear", 0.030) },
        uPomFar: { value: qsNum("pomfar", 0.090) },
        /*
         * Procedural sand, on for the sand pack and off for the other five.
         *
         * It is a per-material switch rather than a separate shader because the
         * transition requires the cube's tile and the desert's ground to be
         * pixel-identical at the cut, and two shaders that are meant to agree
         * are two shaders that will eventually not. `?psand=0` returns the
         * photographic pack, which is the A/B this replacement is judged on.
         */
        /*
         * OFF by default. Built, measured, and rejected on looks.
         *
         * The procedural sand in src/world/sand.ts is correct on every number:
         * it holds the cut at texel density 0.980 and hue 0.5 degrees, it is
         * sharp at any magnification instead of a 512 px photo enlarged 4.7x,
         * it never tiles, and it costs nothing measurable. It still looks worse
         * than the photograph, and looking worse is the only test that counts.
         *
         * Worth naming as a class of mistake, because every number said go: a
         * material can be more correct and less convincing at the same time. A
         * photograph carries a thousand small irregularities nobody would think
         * to write down, and four octaves of value noise carries none of them,
         * so it reads as REGULAR in a way the eye names instantly and no
         * statistic here flagged.
         *
         * `?psand=1` brings it back. Kept rather than deleted because the
         * research in that file is sound and the failure was in the execution.
         */
        uSand: { value: set.slug === "acg-Ground054" && qsNum("psand", 0) > 0 ? 1 : 0 },
        // Ripple crests run PERPENDICULAR to this.
        uSandWind: { value: new THREE.Vector2(0.87, 0.49).normalize() },
        uSandRipples: { value: qsNum("ripples", SAND_RIPPLES_PER_UV) },
        uSandRippleH: { value: qsNum("rippleh", SAND_RIPPLE_HEIGHT) },
        uSandGrain: { value: qsNum("sgrain", 0.030) },
        uSandGlitter: { value: qsNum("glitter", 0.30) },
        uSandSheen: { value: qsNum("sheen", 0.30) },
        uSandRim: { value: qsNum("srim", 0.22) },
        // Pale quartz and the darker heavy minerals scattered through it.
        uSandPale: { value: new THREE.Color(0xe0c79c).convertSRGBToLinear() },
        uSandDark: { value: new THREE.Color(0xc0a47c).convertSRGBToLinear() },
        uSandSpecCol: { value: new THREE.Color(0xfff0d6).convertSRGBToLinear() },
        /** World up in VIEW space, or zero for "this surface is the ground". */
        uSandUp: { value: new THREE.Vector3(0, 0, 0) },
    }
    m.userData.grade = u
    m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, u)

        // 1. Declarations and the parallax function, ahead of main().
        shader.fragmentShader = shader.fragmentShader.replace(
            "void main() {",
            `uniform float uSat;
             uniform float uGain;
             uniform float uContrast;
             uniform float uSpecAA;
             uniform float uLodBias;
             uniform float uWear;
             ${POM_GLSL}
             ${SAND_GLSL}
             void main() {`
        )

        // 2. Grade the albedo, injected against the chunk marker while it still
        //    exists. Order matters: saturation is restored about luma FIRST,
        //    then contrast, then exposure — so brightening can never cost hue.
        //    Scaling material.color instead is a multiply, and a multiply can
        //    only ever wash a pack out. The self-shadow lands here too, because
        //    this is the one place the sampled albedo is in hand.
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <map_fragment>",
            `#include <map_fragment>
             {
               float l = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
               diffuseColor.rgb = mix(vec3(l), diffuseColor.rgb, uSat);
               diffuseColor.rgb = (diffuseColor.rgb - 0.5) * uContrast + 0.5;
               diffuseColor.rgb = max(diffuseColor.rgb * uGain, 0.0);
               diffuseColor.rgb *= pomShade;

               // EDGE WEAR.
               //
               // A real tile is not uniform right up to its border. The rim is
               // what fingers, pockets and other tiles actually touch, so it
               // abrades: slightly paler because the surface is scuffed open,
               // and rougher because the polish is gone. Material that is
               // perfectly even to the last pixel of a machined edge is one of
               // the surer signs that nobody ever handled the object.
               //
               // The UVs span the whole face, so a cubelet is one third of it:
               // fract(uv * 3) gives coordinates inside the tile, and the
               // distance to the nearest border falls from 0.5 at the centre to
               // 0 at the rim.
               vec2 cell = fract(pomUv * 3.0);
               float toEdge = min(min(cell.x, 1.0 - cell.x),
                                  min(cell.y, 1.0 - cell.y));
               float wear = (1.0 - smoothstep(0.0, 0.16, toEdge)) * uWear;
               diffuseColor.rgb *= 1.0 + wear * 0.22;

               // THE STICKER EDGE.
               //
               // A real cube has tiles set into a frame, so there is a hard
               // step where the tile stops and the plastic begins, and a thin
               // dark line of self-shadow along it. This object is one
               // continuous rounded box painted in bands — no step, so the
               // material just flows over the chamfer as a smooth tube. That
               // is the single thing that most says "painted box" rather than
               // "assembled cube", and it costs a few pixels of gradient to
               // fix: a narrow, hard-edged darkening right at the rim, far
               // tighter than the wear band above it.
               // Narrower and much softer than the first attempt. At 0.030
               // wide and 72% dark it stopped reading as the shadow line under
               // a tile edge and started reading as a GAP — as though the
               // material had failed to reach the border. An edge is a line;
               // a hole is an area.
               float lip = 1.0 - smoothstep(0.0, 0.014, toEdge);
               diffuseColor.rgb *= 1.0 - lip * uWear * 0.34;
             }`
        )

        // 2a. Edge wear, roughness half.
        //
        // The albedo half is injected above; roughnessFactor does not exist
        // until its own chunk has run, so the two halves cannot share a site.
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <roughnessmap_fragment>",
            `#include <roughnessmap_fragment>
             {
               vec2 wcell = fract(pomUv * 3.0);
               float wEdge = min(min(wcell.x, 1.0 - wcell.x),
                                 min(wcell.y, 1.0 - wcell.y));
               float w = (1.0 - smoothstep(0.0, 0.16, wEdge)) * uWear;
               // Worn rim scatters wider than the polished middle.
               roughnessFactor = min(1.0, roughnessFactor + w * 0.30);
             }`
        )

        // 2b. Specular anti-aliasing.
        //
        // MSAA anti-aliases triangle EDGES. It does nothing about the other
        // kind of aliasing here, which is specular: a normal map and a parallax
        // march make the normal swing wildly inside a single pixel, so a tight
        // highlight lands on some pixels and misses their neighbours, and the
        // surface sparkles as it moves. That is also why SMAA measured WORSE
        // than nothing — it is an edge detector, and these are not edges.
        //
        // The fix is to treat the variation of the normal across a pixel as
        // extra roughness: where the normal changes fast, widen the highlight
        // until it covers the whole footprint. Tokuyoshi/Kaplanyan geometric
        // filtering — and unlike progressive accumulation it works on a moving
        // object, which this one always is.
        //
        // Injected after `normal_fragment_maps`, where the normal is final, and
        // before `lights_physical_fragment` reads `roughnessFactor`.
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
             {
               vec3 dndx = dFdx(normal);
               vec3 dndy = dFdy(normal);
               float variance = uSpecAA * (dot(dndx, dndx) + dot(dndy, dndy));
               // Capped, or a silhouette pixel turns the surface to mud.
               float kernelRoughness = min(2.0 * variance, 0.18);
               roughnessFactor = sqrt(min(1.0,
                 roughnessFactor * roughnessFactor + kernelRoughness));
             }`
        )

        /*
         * 2b. Procedural sand, replacing the sampled maps rather than grading
         *     them. See src/world/sand.ts for what the layers are and why.
         *
         *     The ORDER of these four is load-bearing and none of it is
         *     obvious:
         *
         *     - the albedo goes in before `roughnessmap_fragment`, which is
         *       after `map_fragment` and after the grade block above it, so the
         *       procedural colour is the final say rather than something the
         *       pack's grade then re-tints;
         *     - the roughness goes in before `normal_fragment_begin`, the first
         *       marker at which `roughnessFactor` exists;
         *     - the normal is injected against the SAME marker the specular-AA
         *       block above used, which lands it BETWEEN the chunk and that
         *       block — so spec-AA measures the derivative of the procedural
         *       normal, which is the one that actually has grain in it. Put it
         *       after and the anti-aliasing is computed for a normal nothing is
         *       shaded with.
         *     - the specular layers go in before `opaque_fragment`, the last
         *       point at which `outgoingLight` is still writable.
         */
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <roughnessmap_fragment>",
            `if (uSand > 0.5) {
               float sm = sandSlipface(normalize(vNormal));
               diffuseColor.rgb = sandAlbedo(pomUv, sandHeight(pomUv, sm));
             }
             #include <roughnessmap_fragment>`
        )
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <normal_fragment_begin>",
            `#include <normal_fragment_begin>
             if (uSand > 0.5) {
               // Dry sand is matte. The sheen belongs in the specular layers,
               // not in a low roughness — a glossy dielectric reads as wet.
               roughnessFactor = 0.82;
             }`
        )
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
             if (uSand > 0.5) {
               float sm = sandSlipface(normalize(vNormal));
               normal = normalize(sandTBN(normalize(vNormal), -vViewPosition, pomUv)
                                  * sandNormal(pomUv, sm));
             }`
        )
        shader.fragmentShader = shader.fragmentShader.replace(
            "#include <opaque_fragment>",
            `if (uSand > 0.5) {
               outgoingLight += sandSpecular(normal, normalize(vViewPosition),
                                             normalize(uSunView), pomUv);
             }
             #include <opaque_fragment>`
        )

        // 3. Includes must be expanded BEFORE any varying is rewritten.
        //
        //    onBeforeCompile hands the shader over before three.js resolves its
        //    chunks, so the source still reads `#include <map_fragment>` and the
        //    string `vMapUv` does not occur anywhere in it. Rewriting varying
        //    references at that point silently matches nothing: the shader still
        //    compiles, `pomUv` sits unused, and the render is byte-identical
        //    with the effect "on". Found only because a hardcoded 0.15 UV shift
        //    also changed nothing.
        shader.fragmentShader = expandChunks(shader.fragmentShader)

        // 4. Point every map at the SAME parallaxed coordinate, or the albedo
        //    slides out from under its own shading. Varyings are read-only, so
        //    the references inside main() are rewritten — and only inside
        //    main(), or the declarations above it break too.
        const at = shader.fragmentShader.indexOf("void main() {")
        const head = shader.fragmentShader.slice(0, at)
        const body = shader.fragmentShader
            .slice(at + "void main() {".length)
            .replace(/\bv(Map|NormalMap|RoughnessMap|MetalnessMap|AoMap|EmissiveMap)Uv\b/g, "pomUv")
            // Bias the mip selection sharper.
            //
            // High-frequency materials lose their identity to trilinear
            // filtering long before low-frequency ones do: Ground054's craters
            // survive at 1024 across a 57 mm face, but Grass001's blades and
            // Snow010A's crystals average into flat colour — and the height
            // maps prove the detail is THERE (grass carries stdev 0.144 against
            // sand's 0.104). It is the sampling that loses it, not the map.
            //
            // GLSL ES 1.00 allows a bias argument on texture2D in the fragment
            // stage, which is the cheapest possible fix. The aliasing it would
            // normally cost is already handled by the specular AA above.
            .replace(/texture2D\(\s*(\w+)\s*,\s*pomUv\s*\)/g,
                     "texture2D( $1, pomUv, pomLod )")

        shader.fragmentShader =
            head +
            `void main() {
               vec3 pomHit = pomSample(vMapUv, -vViewPosition, normalize(vNormal));
               vec2 pomUv = pomHit.xy;
               float pomShade = pomHit.z;
               /*
                * The sharpening bias fades with the same footprint the parallax
                * does, and for the same reason.
                *
                * uLodBias is -1.5 — roughly the mip that would be chosen at
                * twice the resolution — and it exists because trilinear
                * filtering was averaging grass blades and snow crystals into
                * flat colour on a MAGNIFIED texture. Carried onto a 260 m
                * ground plane seen at a grazing angle it does the opposite job:
                * the correct mip is already too sharp there, and biasing it
                * sharper still undersamples and turns the whole foreground to
                * crawling static.
                *
                * Removing the parallax alone did not fix it, which is what
                * pointed here: two separate magnification-era tricks were both
                * being applied to a minified surface, and each was producing
                * its own half of the same speckle.
                */
               float pomLod = uLodBias * pomFade(vMapUv);
             ` +
            body
    }
    // Deliberately UNIQUE per face, not shared.
    //
    // The six injections are textually identical, so one cache key looks like a
    // free win — and it is a trap. A shared key makes three.js reuse the cached
    // program and skip onBeforeCompile for every material after the first, so
    // all six faces end up driven by face 0's uniform objects: one saturation,
    // one parallax depth, applied everywhere. Six programs is the correct cost.
    m.customProgramCacheKey = () => `graded-pom-${set.slug}`
}

/**
 * A face material bound to a pack, able to swap packs and to retune without
 * one. Slider drags must not hit the network, which is why scalars are applied
 * separately from maps: only a change of `slug` reloads anything.
 */
export class FaceMaterial {
    readonly mat: THREE.MeshPhysicalMaterial
    private slug = ""
    private maps: THREE.Texture[] = []

    constructor(private env: THREE.Texture) {
        this.mat = new THREE.MeshPhysicalMaterial({
            // White, and it stays white. All albedo grading happens in the
            // shader above; a tint here would be the very bug it replaced.
            color: 0xffffff,
            envMap: env,
            metalness: 0,
        })
    }

    apply(set: FaceSet, animated: AnimatedMaps[], dispScale = 1, pomScale = 1, specAA = SPEC_AA, wear = EDGE_WEAR, tile = 1, lodBias = LOD_BIAS) {
        if (set.slug !== this.slug) {
            this.loadPack(set)
            this.slug = set.slug
        }
        // A global multiplier on every face's tiling, for judging texture
        // SCALE. These packs are shot for roughly a square metre and a cube
        // face is 57 mm, so at repeat 1 a grass pack is magnified about 2.5x
        // and a sand pack about 6x — which is a large part of why a texture can
        // read as a photograph OF a material rather than as the material.
        const r = set.repeat * tile
        for (const t of this.maps) t.repeat.set(r, r)

        const m = this.mat
        const g = m.userData.grade
        if (g) {
            g.uSat.value = set.sat
            g.uGain.value = set.gain
            g.uContrast.value = set.contrast
            g.uPomScale.value = (set.pom ?? 0) * pomScale
            g.uPomShadow.value = set.pomShadow ?? 0.4
            g.uSpecAA.value = specAA
            g.uLodBias.value = lodBias
            g.uWear.value = wear
        }

        // Keep the surface above what a 64-face PMREM probe can express; below
        // roughly 0.054 the highlight simply does not exist.
        m.roughness = Math.max(ROUGHNESS_FLOOR, set.rough)
        // Multiplies the map, so anything below 1 mutes a real metal.
        m.metalness = set.metal
        m.envMapIntensity = set.envInt
        m.ior = set.ior
        m.normalScale.set(set.normal, set.normal)
        // Displacement carves INWARD only, never proud of the nominal face.
        //
        // Centred displacement (bias = -scale/2) lets every face bulge outward
        // by however bright its height map happens to average — and the six
        // packs differ. The result is cubelets of visibly different sizes and
        // uneven gaps: the cube stops looking assembled. Biasing by the full
        // scale pins the outer bound at exactly `side` for every face, so all
        // 26 cubelets keep identical outer dimensions and the relief becomes a
        // recess rather than a swelling — which is what a sticker pressed into
        // a moulded tile actually is.
        const amt = HEIGHT_SCALE * set.height * dispScale
        m.displacementScale = amt
        m.displacementBias = -amt
        // Off by default: see the block comment on POM_GLSL for why vertex
        // displacement cannot work on this object. The map stays loaded because
        // the parallax march reads it.
        if (amt <= 0) m.displacementMap = null

        m.clearcoat = set.clearcoat
        m.clearcoatRoughness = set.clearcoatRough

        // Transmission on a dark stage is a trap: what shows through is the
        // near-black backdrop, so a "water" face turns into a black one. Kept
        // as a control rather than a default, and only opaque materials skip
        // the transparent path entirely.
        m.transmission = set.transmission
        m.thickness = set.thickness
        m.transparent = set.transmission > 0
        if (set.transmission > 0) {
            m.attenuationColor = new THREE.Color(0xbcd9f2)
            m.attenuationDistance = 0.35
        }

        m.sheen = set.sheen
        m.sheenRoughness = 0.85
        m.sheenColor = new THREE.Color(set.sheenTint || "#ffffff")

        m.needsUpdate = true
        this.register(set, animated)
    }

    /** Anything that moves is registered once, not looked up per frame. */
    private register(set: FaceSet, animated: AnimatedMaps[]) {
        const [fu, fv] = set.flow ?? [0, 0]
        const [wu, wv] = set.windNormal ?? [0, 0]
        if (fu || fv) {
            // Every map drifts together, so relief and shading move as one and
            // the surface reads as flowing rather than as a sliding photo.
            animated.push({ maps: this.maps.slice(), v: [fu, fv] })
        } else if (wu || wv) {
            // Normal only: light travels over the blades while the blades stay
            // put. Drift the albedo too and grass just slides sideways.
            const n = this.maps[2]
            if (n) animated.push({ maps: [n], v: [wu, wv] })
        }
    }

    private loadPack(set: FaceSet) {
        for (const t of this.maps) t.dispose()
        const loader = new THREE.TextureLoader()
        const m = this.mat
        const map = loadMap(loader, set.slug, "color", true, set.repeat)
        const roughnessMap = loadMap(loader, set.slug, "roughness", false, set.repeat)
        const normalMap = loadMap(loader, set.slug, "normal", false, set.repeat)
        const aoMap = loadMap(loader, set.slug, "ao", false, set.repeat)
        // Anisotropy 1 on the height map, deliberately.
        //
        // Anisotropic filtering multiplies the cost of every fetch, and the
        // parallax march reads THIS map 22 times per pixel (16 for the view ray
        // plus 6 for the shadow ray) — so 16x anisotropy here means up to 352
        // filtered taps per covered pixel, for a map whose only job is to
        // answer "how deep". The albedo, normal, roughness and AO keep full
        // anisotropy: they are what is actually seen at grazing angles.
        const displacementMap = loadMap(loader, set.slug, "height", false, set.repeat, 1)
        // Bound unconditionally: the baker writes a black map for dielectric
        // packs, so the MAP decides whether a surface is metal rather than a
        // per-pack guess. Without this a gold pack renders as cream paint,
        // because a dielectric cannot reflect an environment like a conductor.
        const metalnessMap = loadMap(loader, set.slug, "metalness", false, set.repeat)
        // channel 0 because our UVs live on `uv`, not `uv1`
        aoMap.channel = 0

        m.map = map
        m.roughnessMap = roughnessMap
        m.normalMap = normalMap
        m.aoMap = aoMap
        m.aoMapIntensity = 1.0
        m.displacementMap = displacementMap
        m.metalnessMap = metalnessMap
        // The order here is the order `register` and the flow animation assume.
        this.maps = [map, roughnessMap, normalMap, aoMap, displacementMap, metalnessMap]
        gradeAlbedo(m, set, displacementMap)
        // the uniform is set again by apply(), which owns the multiplier
        m.needsUpdate = true
    }

    dispose() {
        for (const t of this.maps) t.dispose()
        this.mat.dispose()
    }
}

/**
 * Seven materials: six worlds, plus the cube's own body at index 6. Faces that
 * were never on the outside are structure, not scenery — a real cube is black
 * plastic inside. Without that seventh, every seam shows a slice of whichever
 * world is on the far side, which is what put warm lines down every gap.
 */
function makeFaceMaterials(
    env: THREE.Texture,
    animated: AnimatedMaps[],
    sets: FaceSet[],
    dispScale = 1,
    pomScale = 1,
    specAA = SPEC_AA,
    wear = EDGE_WEAR,
    tile = 1,
    lodBias = LOD_BIAS
): { materials: THREE.MeshPhysicalMaterial[]; faces: FaceMaterial[] } {
    const faces = sets.map((set) => {
        const f = new FaceMaterial(env)
        f.apply(set, animated, dispScale, pomScale, specAA, wear, tile, lodBias)
        return f
    })
    // The body is not a colour, it is a MATERIAL.
    //
    // It was a flat `color` with one roughness number, and it covers **29% of
    // every frame** — the chamfer around all 54 tiles plus every gap. Sitting
    // beside six richly mapped PBR surfaces, a perfectly smooth mathematical
    // plastic reads as a grey tube, and that contrast is most of why the object
    // looked rendered rather than photographed. Real moulded ABS has tool
    // marks, micro-scratches and sheen that varies across a part.
    //
    // Rubber004 measured rgb(42,44,49) with roughness spanning 0.40-0.83, which
    // is exactly that: dark, and unevenly matte. Tiled tight, because the
    // chamfer is about 1.4 mm wide.
    const bodyLoader = new THREE.TextureLoader()
    const bodyMap = (name: string, colour: boolean) =>
        loadMap(bodyLoader, BODY_PACK, name, colour, BODY_REPEAT)
    const bodyColor = bodyMap("color", true)
    const bodyAo = bodyMap("ao", false)
    bodyAo.channel = 0
    const body = new THREE.MeshPhysicalMaterial({
        // Scales the pack down to near-black without flattening its variation,
        // which is the one job `color` is actually good at.
        // Darker than it looks like it should be. The body was reading as a
        // pale grey tube because a 0.4-roughness patch of it catches the
        // environment squarely; pulling the albedo down and the environment
        // back turns it into plastic that light lands on rather than bounces
        // off.
        color: new THREE.Color(0.26, 0.27, 0.32),
        map: bodyColor,
        roughnessMap: bodyMap("roughness", false),
        normalMap: bodyMap("normal", false),
        aoMap: bodyAo,
        roughness: 1,
        metalness: 0,
        ior: 1.538,
        envMap: env,
        // 0.05, not 0.18.
        //
        // Any dielectric turns reflective at a grazing angle — that is Fresnel
        // and it is correct — so the chamfer was mirroring the environment's
        // bright ceiling scrim and reading as a pale plastic rim along the left
        // and lower edge of every tile. Most visible from below, where the
        // chamfer is most edge-on. Real cube plastic does the same thing, far
        // less, because it is matte black under a dark surround; our
        // environment is deliberately much brighter than that, so the body has
        // to take less of it.
        envMapIntensity: 0.05,
    })
    body.normalScale.set(1.4, 1.4)
    return { materials: [...faces.map((f) => f.mat), body], faces }
}

/**
 * Sort every triangle into the face its normal points hardest along, rebuild
 * the index in that order, and lay six groups over it — so material[f] paints
 * face f. The bevel lands with whichever face dominates, which is where a real
 * sticker's edge sits anyway.
 */
/** A radial white-to-black ramp on a canvas, for use as an alpha map. */
function radialAlpha(stops: Array<[number, string]>): THREE.CanvasTexture {
    const c = document.createElement("canvas")
    c.width = c.height = 512
    const g = c.getContext("2d")!
    const grad = g.createRadialGradient(256, 256, 0, 256, 256, 256)
    for (const [at, colour] of stops) grad.addColorStop(at, colour)
    g.fillStyle = grad
    g.fillRect(0, 0, 512, 512)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.NoColorSpace
    return t
}

/**
 * Lay ONE image across the whole face of the cube and let the nine cubelets each
 * take their ninth of it.
 *
 * The alternative — a complete tile per cubelet — is what makes a textured cube
 * look like nine coasters glued together. Here the grass is one continuous patch
 * that the gaps happen to cut through.
 *
 * UVs are baked per mesh, so the artwork travels with the piece: a layer turn
 * tears the image apart and puts it back, exactly the way a real cube's stickers
 * behave.
 */
function applyWholeFaceUVs(
    geometry: THREE.BufferGeometry,
    centre: [number, number, number]
) {
    const normals = geometry.getAttribute("normal")
    const positions = geometry.getAttribute("position")
    const count = normals.count
    let uv = geometry.getAttribute("uv") as THREE.BufferAttribute | undefined
    if (!uv || uv.count !== count) {
        uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2)
        geometry.setAttribute("uv", uv)
    }

    for (let v = 0; v < count; v++) {
        const nx = normals.getX(v)
        const ny = normals.getY(v)
        const nz = normals.getZ(v)
        let face = 0
        let best = -Infinity
        for (let f = 0; f < 6; f++) {
            const ax = FACE_AXIS[f]
            const d = nx * ax[0] + ny * ax[1] + nz * ax[2]
            if (d > best) {
                best = d
                face = f
            }
        }
        // position on the WHOLE cube, in [-1, 1] per axis
        const wx = centre[0] + positions.getX(v)
        const wy = centre[1] + positions.getY(v)
        const wz = centre[2] + positions.getZ(v)
        const world = [wx, wy, wz]
        const [uAxis, uSign, vAxis, vSign] = FACE_UV_AXES[face]
        const a = (world[uAxis] * uSign + 1) / 2
        const b = (world[vAxis] * vSign + 1) / 2
        uv.setXY(v, a, b)
    }
    uv.needsUpdate = true
}

function groupGeometryByFace(
    geometry: THREE.BufferGeometry,
    outer: boolean[],
    side: number,
    radius: number,
    creep?: number
) {
    const normals = geometry.getAttribute("normal")
    const positions = geometry.getAttribute("position")
    let index = geometry.getIndex()
    if (!index) {
        const seq = new Uint32Array(positions.count)
        for (let i = 0; i < positions.count; i++) seq[i] = i
        index = new THREE.BufferAttribute(seq, 1)
        geometry.setIndex(index)
    }

    // seven buckets: six worlds plus the body
    const buckets: number[][] = [[], [], [], [], [], [], []]
    const triangles = index.count / 3
    for (let t = 0; t < triangles; t++) {
        const a = index.getX(t * 3)
        const b = index.getX(t * 3 + 1)
        const c = index.getX(t * 3 + 2)
        const nx = (normals.getX(a) + normals.getX(b) + normals.getX(c)) / 3
        const ny = (normals.getY(a) + normals.getY(b) + normals.getY(c)) / 3
        const nz = (normals.getZ(a) + normals.getZ(b) + normals.getZ(c)) / 3
        let face = 0
        let best = -Infinity
        for (let f = 0; f < 6; f++) {
            const ax = FACE_AXIS[f]
            const d = nx * ax[0] + ny * ax[1] + nz * ax[2]
            if (d > best) {
                best = d
                face = f
            }
        }
        // The normal decides WHICH face a triangle belongs to. It must not also
        // decide whether that triangle is on the flat part — that was the bug.
        //
        // Splitting flat from chamfer by normal hands each bevel triangle to
        // whichever neighbour wins by a hair, so a chamfer curling AWAY from
        // the camera still wears its own face's material and shows as a thin
        // lip of the wrong world along the silhouette — a green grass line over
        // the top edge of a snow tile. Measured at 4 segments, a cut of 0.95
        // put 96 of the 108 material-wearing triangles on the chamfer.
        //
        // No threshold fixes it, because the chamfer's most axis-aligned
        // triangle moves with tessellation: its dot is 0.965 at 2 segments and
        // 0.998 at 10, so any constant either leaks or eats the tile. Position
        // has no such problem — the flat region is exactly the area within
        // `radius` of neither other axis, which is 12 triangles at every
        // segment count. It is also what a sticker physically IS: a flat
        // rectangle inset from a rounded edge, with plastic around it.
        const px = (positions.getX(a) + positions.getX(b) + positions.getX(c)) / 3
        const py = (positions.getY(a) + positions.getY(b) + positions.getY(c)) / 3
        const pz = (positions.getZ(a) + positions.getZ(b) + positions.getZ(c)) / 3
        const centroid = [px, py, pz]
        // `creep` lets the sticker run onto the curve, as a share of the
        // chamfer radius. 0 stops it exactly where the flat face stops.
        const limit = side / 2 - radius + radius * (creep ?? STICKER_CREEP) + 1e-6
        const axis = face >> 1
        const flat =
            Math.abs(centroid[(axis + 1) % 3]) <= limit &&
            Math.abs(centroid[(axis + 2) % 3]) <= limit
        buckets[flat && outer[face] ? face : 6].push(a, b, c)
    }

    const flat: number[] = []
    geometry.clearGroups()
    let start = 0
    for (let f = 0; f < 7; f++) {
        const n = buckets[f].length
        // An EMPTY group is still a draw call, and most cubelets have several:
        // a corner shows 3 of the 6 worlds, an edge 2, a face-centre 1. Adding
        // all seven regardless cost 182 groups where 80 exist. materialIndex
        // stays the face index, so the seven-material array is untouched.
        if (n === 0) continue
        for (const v of buckets[f]) flat.push(v)
        geometry.addGroup(start, n, f)
        start += n
    }
    geometry.setIndex(flat)
}

// The bevel, as a share of the cubie's side. Solid Cube stands the same radius
// in by bending its corner normals; here it is real geometry.
/**
 * 0.035, down from the component's 0.0735.
 *
 * The chamfer is what you actually see along the left and lower edge of every
 * tile from below, and any dielectric turns reflective at a grazing angle, so
 * a generous radius means a wide pale rim mirroring the environment. Every
 * other suspect was ruled out first by rendering it: edge wear, the bevel
 * material cut, the fill light, the bounce light and AO all made no difference
 * to that rim. Halving the radius did.
 *
 * It also matches the object better — a real cube has a tight edge, not a
 * generous fillet.
 */
const ROUND_SHARE = 0.035

/**
 * How far the sticker is allowed to run onto the chamfer, as a share of the
 * chamfer radius. 0 stops it exactly where the flat face stops.
 *
 * This replaced a normal-angle threshold, which could not work at any value:
 * the chamfer's most axis-aligned triangle moves with tessellation (dot 0.965
 * at 2 segments, 0.998 at 10), so every constant either let a neighbouring
 * world's material show as a lip along the silhouette, or swallowed the tile.
 * Position is exact at every segment count.
 */
const STICKER_CREEP = 0

/**
 * Consecutive frames without any pose change before the traced accumulation is
 * allowed to start. About a third of a second at 60 fps.
 */
const REST_FRAMES_BEFORE_TRACE = 20
// Raised from 3: a displacement map needs vertices to displace, and at 3 the
// flat faces had almost none, so all "relief" was a normal-map fake with no
// silhouette. 26 cubelets at 6 segments is still a trivial mesh.
/**
 * Tessellation per cubelet edge. This is the ceiling on how much of a 512px
 * height map can become real geometry: at 10 segments a face has 100 quads to
 * express 512 rows of displacement, so 98% of the relief never reaches the
 * silhouette and the surface reads as a photo on a flat panel. Swept — see
 * NOTES for the frame cost.
 */
// 4, down from 10. Displacement is off (see the POM notes), so tessellation
// now only smooths the chamfer — and 10 vs 4 measured a mean pixel difference
// of 0.022, which is invisible, for 674,000 fewer triangles per frame.
const ROUND_SEGMENTS = 4

// 1 unit = 28.5 mm, so 0.034 units is about 1 mm of real relief. At 10 segments
// there are enough vertices to carry it, and it breaks the cubelet silhouette
// rather than only shading it.
const HEIGHT_SCALE = 0.034

// Cube half-extent is 1, so the model spans [-1, 1] on every axis — the same
// space Solid Cube projects from, which is what lets the framing match.
const AXIS_NAMES = ["x", "y", "z"] as const

type Config = {
    colorMode: "metallic" | "custom" | "materials"
    colors: string[]
    tint: string
    cubeGrid: number
    gap: number
    rotation: { x: number; y: number; z: number }
    transition: Transition
    sizePercent: number
    dragSensitivity: number
    faceLabels?: string[]
    cameraDistance?: number
    keyOn?: number
    rimOn?: number
    kickOn?: number
    scramble?: boolean
    freeze?: boolean
    poseFace?: number
    faceSets?: FaceSet[]
    /** File under public/hdri. Empty string keeps the painted fallback. */
    hdri?: string
    /** Scene-wide environment gain, on top of each material's own envInt. */
    envIntensity?: number
    /** Yaw in degrees. Turning the environment moves every highlight at once. */
    envRotation?: number
    /** "0" off, "view" shows the raw AO buffer. Every effect must be killable. */
    ao?: string
    /** "0" disables SMAA, so it can be measured against a supersampled truth. */
    aa?: string
    /** "0" disables the bokeh pass. Its blur is resolution-dependent, so it
     *  must come out before any comparison against a supersampled reference. */
    dof?: string
    /** Exposure in stops, overriding EXPOSURE_EV. */
    exposure?: number
    /** Specular AA strength. 0 disables it, for measurement. */
    specAA?: number
    wear?: number
    tile?: number
    lod?: number
    bg?: string
    bgBlur?: number
    bgIntensity?: number
    bloom?: number
    bloomThreshold?: number
    tonemap?: string
    /** How much of the chamfer the tile covers. Lower = tile reaches further. */
    bevel?: number
    /**
     * v2: accumulate a path-traced frame once everything comes to rest.
     * Off by default, so v1 renders byte-identically.
     */
    pathTrace?: boolean
    ptBounces?: number
    ptSamples?: number
    ptScale?: number
    /** Which view transform. AgX is muted by design; Neutral keeps chroma. */
    /** Fill-light level. A studio rig without a fill has no shadow detail. */
    fillOn?: number
    /** Floor bounce level — the one genuinely indirect light in the scene. */
    bounceOn?: number
    aoRadius?: number
    aoScale?: number
    aoThickness?: number
    /**
     * Device pixel ratio cap. Parallax marches 16 texture fetches per pixel, so
     * cost scales with pixel count and nothing else in the scene moves the
     * frame time as far. It is here as a prop because a value that cannot be
     * switched cannot be measured, and this one was a hard-coded constant while
     * being the largest lever in the build.
     */
    pixelRatio?: number
    /** Total raster pixels allowed per frame. 0 disables the budget. */
    pixelBudget?: number
    /** `sand` enters that face's world on load, for measuring the cut. */
    world?: string
    /** Which of the nine squares of that face to enter, 0..8. Harness only. */
    tile9?: number
    segments?: number
    /** Global multiplier on every face's displacement, for sweeping it. */
    disp?: number
    /** Global multiplier on every face's parallax depth, for sweeping it. */
    pom?: number
}

type Move = { axis: number; layer: number; dir: number }

function clampGrid(n: number): number {
    return Math.max(2, Math.min(8, Math.round(n)))
}

function clampSpin(v: number | undefined): number {
    if (typeof v !== "number" || !isFinite(v)) return 0
    return Math.max(-12, Math.min(12, v))
}

/** Cell centres sit at -1 + (2i+1)/grid, so a quarter turn maps centre to centre. */
function centreOf(i: number, grid: number): number {
    return -1 + (2 * i + 1) / grid
}

function centreIndex(c: number, grid: number): number {
    return Math.max(0, Math.min(grid - 1, Math.round((c * grid + grid - 1) / 2)))
}

function snapCentre(c: number, grid: number): number {
    return centreOf(centreIndex(c, grid), grid)
}

/** The matcap is loaded once per document — several cubes share the texture. */
let matcapTexture: THREE.Texture | null = null
let matcapPending: Promise<THREE.Texture | null> | null = null

function loadMatcap(): Promise<THREE.Texture | null> {
    if (matcapTexture) return Promise.resolve(matcapTexture)
    if (matcapPending) return matcapPending
    matcapPending = new Promise((resolve) => {
        const loader = new THREE.TextureLoader()
        loader.setCrossOrigin("anonymous")
        loader.load(
            POLISHED_METAL_MATCAP,
            (texture) => {
                texture.colorSpace = THREE.SRGBColorSpace
                matcapTexture = texture
                resolve(texture)
            },
            undefined,
            () => resolve(null)
        )
    })
    return matcapPending
}

class MetallicCubeScene {
    private container: HTMLElement
    private cfg: Config

    private renderer: THREE.WebGLRenderer
    private scene = new THREE.Scene()
    private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 2000)
    private group = new THREE.Group()
    private ambient = new THREE.AmbientLight(0xffffff, 1)
    private key = new THREE.DirectionalLight(0xffffff, 0)

    private cubies: THREE.Mesh[] = []
    private geometries: THREE.BufferGeometry[] = []
    private matcapMaterial: THREE.MeshMatcapMaterial
    private stickerMaterial: THREE.MeshLambertMaterial
    private atlas: THREE.CanvasTexture | null = null
    private env: THREE.Texture | null = null
    // seven entries: the six worlds plus the body at index 6
    private faceMaterials: THREE.MeshPhysicalMaterial[] | null = null
    private faceMats: FaceMaterial[] = []
    private hdriLoaded: string | null = null
    private gtao: GTAOPass | null = null
    private bloom: UnrealBloomPass | null = null
    private studio: THREE.Object3D[] = []
    /** Every light that lights this scene, for anything that has to match it. */
    private rig: THREE.Light[] = []
    private animated: AnimatedMaps[] = []
    private sun: THREE.DirectionalLight | null = null
    private ground: THREE.Mesh | null = null
    private contact: THREE.Mesh | null = null
    private composer: EffectComposer | null = null
    private bokeh: BokehPass | null = null

    /**
     * Where the lens is focused, in cube units.
     *
     * Wrapped because `BokehPass.uniforms` is typed as `{}` upstream, so every
     * call site would otherwise need its own cast — and a cast repeated in two
     * places is a cast that will be got wrong in a third.
     */
    private setFocus(distance: number) {
        if (!this.bokeh) return
        ;(this.bokeh.uniforms as Record<string, { value: number }>).focus.value = distance
    }
    private tracer: PathTraceLayer | null = null
    /** The trip into a face's world. Loaded only when one is entered. */
    private portal: import("../../world/portal").Portal | null = null
    private portalPending = false
    private autoEntered = false
    /** Set whenever the harness handles need rebuilding. See the debug block. */
    private handlesDirty = true
    /** Cubelet face width in cube units, kept from build() for picking. */
    private cubieSide = 2 / 3
    private raycaster = new THREE.Raycaster()
    /** Where and when the pointer went down, to tell a click from a drag. */
    private downAt = { x: 0, y: 0, t: 0, moved: 0 }
    /** Last frame's pose, so ANY movement invalidates the accumulation. */
    private lastPose: number[] = []
    private tracing = false
    private stillFrames = 0
    private age = 0
    private stats: Record<string, unknown> = {}
    private frames = 0

    // Turn state. Members are re-parented to the pivot for the duration, so the
    // spring drives one rotation instead of every cubie's own transform.
    private pivot = new THREE.Group()
    private turn: Move | null = null
    private turnTarget = 0
    private turnControls: AnimationPlaybackControls | null = null
    private lastMove: Move | null = null

    // Tumble angles, in the same units and with the same drag mapping Solid
    // Cube uses.
    // Starts square to the plane so the resting contact reads as contact, and
    // only tips into the tumble once it lifts.
    private ax = 0.05
    private ay = 0.12
    private az = 0
    // where the tumble settles: a three-quarter view, so three faces read
    private static REST_AX = 0.05
    private static VIEW_AX = 0.46

    private isDragging = false
    private lastMouseX = 0
    private lastMouseY = 0

    private width = 0
    private height = 0
    private frameId = 0
    private lastT = 0
    private disposed = false

    constructor(container: HTMLElement, cfg: Config) {
        this.container = container
        this.cfg = cfg

        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            alpha: true,
        })
        // Set properly by applyPixelRatio() as soon as a size is known; this is
        // only so the first frame before setSize() is not at the raw dpr.
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatio ?? 1.75))
        this.renderer.outputColorSpace = THREE.SRGBColorSpace
        const el = this.renderer.domElement
        el.style.position = "absolute"
        el.style.inset = "0"
        el.style.width = "100%"
        el.style.height = "100%"
        el.style.cursor = "grab"
        el.style.touchAction = "none"
        container.appendChild(el)

        this.matcapMaterial = new THREE.MeshMatcapMaterial({
            color: new THREE.Color(cfg.tint || "#ffffff"),
        })
        // Vertex colours carry the stickers; one material covers every cubie.
        this.stickerMaterial = new THREE.MeshLambertMaterial({
            vertexColors: true,
        })
        // Per-face artwork, multiplied into the metal.
        if (cfg.faceLabels && cfg.faceLabels.length) {
            this.atlas = makeFaceAtlas(cfg.faceLabels)
            this.matcapMaterial.map = this.atlas
            this.stickerMaterial.map = this.atlas
        }

        // The key rides the camera, so a face darkens as it turns away from the
        // viewer rather than away from a fixed lamp — which is how Solid Cube's
        // shading reads, since its darkening comes from how edge-on a face is.
        this.key.position.set(0.4, 0.7, 1)
        this.camera.add(this.key)
        this.scene.add(this.ambient, this.camera, this.group)
        this.group.add(this.pivot)

        // One view transform, once. Exposure as stops so it can be reasoned about.
        this.renderer.toneMapping = TONE_MAPS[cfg.tonemap ?? DEFAULT_TONEMAP] ?? THREE.AgXToneMapping
        this.renderer.toneMappingExposure = Math.pow(2, cfg.exposure ?? EXPOSURE_EV)
        MAX_ANISOTROPY = this.renderer.capabilities.getMaxAnisotropy()
        // renderer.info resets on every render() call and the composer issues
        // one per pass, so the counters have to be driven by hand to mean
        // anything. Reset at the end of a frame, read at the end of the next.
        this.renderer.info.autoReset = false

        if (cfg.colorMode === "materials") {
            this.buildStudio(cfg)
            this.buildComposer()
        }

        if (cfg.colorMode === "materials") {
            this.env = makeIceStudioEnv(this.renderer)
            this.scene.environment = this.env
            this.buildFaceMaterials()
            // The painted gradient is only ever a placeholder for the first
            // few hundred ms; real light arrives from the HDRI.
            this.applyEnvSettings(cfg)
            this.loadEnvironment(cfg.hdri ?? DEFAULT_HDRI)
        }

        this.build()
        this.applyShading()
        this.bindEvents()
        if (cfg.colorMode === "metallic") this.ensureMatcap()
        if (cfg.pathTrace && cfg.colorMode === "materials") {
            // Dynamic, so v1 does not ship 206 KB of path tracer it never runs.
            // Nothing waits on this: until it lands, the raster path is what
            // was going to run anyway.
            void import("../../v2/PathTraceLayer").then(({ PathTraceLayer }) => {
                if (this.disposed) return
                this.tracer = new PathTraceLayer(this.renderer, this.scene, this.camera, {
                    bounces: cfg.ptBounces,
                    maxSamples: cfg.ptSamples,
                    renderScale: cfg.ptScale,
                })
            })
        }
    }

    /**
     * Build the six face materials from the current sets. Called once at
     * startup and again only when materials mode is entered.
     */
    private buildFaceMaterials() {
        if (!this.env) return
        const sets = (this.cfg.faceSets ?? DEFAULT_FACE_SETS) as FaceSet[]
        const built = makeFaceMaterials(this.env, this.animated, sets, this.cfg.disp ?? 1, this.cfg.pom ?? 1, this.cfg.specAA ?? SPEC_AA, this.cfg.wear ?? EDGE_WEAR, this.cfg.tile ?? 1, this.cfg.lod ?? LOD_BIAS)
        this.faceMaterials = built.materials
        this.faceMats = built.faces
    }

    /**
     * Retune the faces in place. The picker drags sliders at frame rate, so
     * this must not touch the network: `FaceMaterial.apply` reloads maps only
     * when the pack itself changed, and rewrites scalars every time.
     */
    private applyFaceSets(sets: FaceSet[]) {
        if (!this.faceMats.length) return
        // Anything that moved under the old sets is dropped first, or a pack
        // swapped from flowing to still would keep drifting forever.
        this.animated.length = 0
        sets.forEach((set, i) => this.faceMats[i]?.apply(set, this.animated, this.cfg.disp ?? 1, this.cfg.pom ?? 1, this.cfg.specAA ?? SPEC_AA, this.cfg.wear ?? EDGE_WEAR, this.cfg.tile ?? 1, this.cfg.lod ?? LOD_BIAS))
    }

    /**
     * Swap the environment for every surface at once. `scene.environment` alone
     * is not enough: each material holds its own `envMap`, and a material with
     * a stale one keeps reflecting the old room.
     */
    /**
     * Show the environment the object is actually reflecting.
     *
     * The cube reflects a photo studio while the backdrop was a flat blue-grey
     * colour — so every highlight was a reflection of a room that visibly was
     * not there. That mismatch is one of the loudest CG tells there is, and no
     * amount of material work covers it. Blurred hard, because a product shot
     * wants a soft ground, not a legible photograph competing with the subject.
     */
    private applyBackdrop(cfg: Config) {
        const blur = cfg.bgBlur ?? BACKDROP_BLUR
        if (!this.env || (cfg.bg ?? "env") === "flat") {
            this.scene.background = new THREE.Color(BACKDROP_COLOR)
            return
        }
        this.scene.background = this.env
        this.scene.backgroundBlurriness = blur
        this.scene.backgroundIntensity = cfg.bgIntensity ?? BACKDROP_INTENSITY
        this.scene.backgroundRotation.set(0, THREE.MathUtils.degToRad(cfg.envRotation ?? 0), 0)
    }

    private setEnvironment(env: THREE.Texture) {
        const old = this.env
        this.env = env
        this.scene.environment = env
        this.applyBackdrop(this.cfg)
        for (const m of this.faceMaterials ?? []) {
            m.envMap = env
            m.needsUpdate = true
        }
        if (old && old !== env) old.dispose()
    }

    /** Fetch the chosen HDRI and swap it in when it lands. */
    private loadEnvironment(file: string) {
        // "ice" is the generated ICE-palette environment, already installed as
        // the startup env — there is nothing to fetch.
        if (file === "hdri/ice.hdr") { this.hdriLoaded = file; return }
        if (!file || file === this.hdriLoaded) return
        this.hdriLoaded = file
        loadHdriEnv(this.renderer, file)
            .then((env) => {
                if (this.disposed || this.hdriLoaded !== file) return
                this.setEnvironment(env)
            })
            .catch(() => {
                // A missing or malformed .hdr must not take the scene down; the
                // painted fallback is already lighting it.
                this.hdriLoaded = null
            })
    }

    /**
     * Scene-level environment gain and yaw. Turning the environment is the
     * cheapest real lighting control there is: it moves every highlight on
     * every face at once, which no per-material slider can do.
     */
    private applyAo(cfg: Config) {
        if (!this.gtao) return
        this.gtao.updateGtaoMaterial({
            // World units. The cube spans 2 and a gap is ~0.06: too small and
            // the pass draws a hairline that changes nothing, too large and it
            // samples straight through a piece and greys the whole face.
            radius: cfg.aoRadius ?? AO_RADIUS,
            distanceExponent: 1.0,
            thickness: cfg.aoThickness ?? AO_THICKNESS,
            scale: 1.0,
            samples: 16,
            screenSpaceRadius: false,
        })
        // Separate from `scale`: `scale` shapes the AO term, `blendIntensity`
        // decides how hard the result is multiplied into the beauty pass. At
        // the default 1.0 with a small radius the pass measurably did nothing.
        this.gtao.blendIntensity = cfg.aoScale ?? AO_SCALE
        this.gtao.output =
            cfg.ao === "view" ? GTAOPass.OUTPUT.Denoise
            : cfg.ao === "1" ? GTAOPass.OUTPUT.Default
            : GTAOPass.OUTPUT.Off
        // OFF by default, on the evidence.
        //
        // Making it cheap (4 draw calls instead of 166) was the easy half; it
        // still had to earn its place and it does not. Reconstructing normals
        // from depth breaks down on thin geometry, and this object is mostly
        // thin geometry — 54 tile rims and the gaps between them. The result is
        // a hard black band along every tile edge that reads as a rendering
        // error, not as occlusion. Measured on a gap crop: 12% of pixels
        // crushed below luma 40 with it on, 5.6% with it off, and TIGHTENING
        // the radius made it worse (13.3% at 0.12, 13.7% at 0.25) rather than
        // better.
        //
        // Within-surface occlusion is already handled properly by each pack's
        // own AO map. `?ao=1` for the comparison.
        this.gtao.enabled = cfg.ao === "1"
    }

    /**
     * Push the key light's view-space direction into every face material, each
     * frame. The parallax self-shadow marches towards the light and its tangent
     * frame is built from view-space derivatives, so the light must arrive in
     * view space — which changes whenever the camera or the cube moves.
     */
    private updateSunUniform() {
        if (!this.sun || !this.faceMaterials) return
        const d = new THREE.Vector3()
            .copy(this.sun.position)
            .normalize()
            .transformDirection(this.camera.matrixWorldInverse)
        for (const m of this.faceMaterials) {
            const g = m.userData.grade as { uSunView?: { value: THREE.Vector3 } } | undefined
            g?.uSunView?.value.copy(d)
        }
    }

    private applyEnvSettings(cfg: Config) {
        this.scene.environmentIntensity = cfg.envIntensity ?? 1
        this.scene.environmentRotation.set(0, THREE.MathUtils.degToRad(cfg.envRotation ?? 0), 0)
    }

    private ensureMatcap() {
        if (this.matcapMaterial.matcap) return
        loadMatcap().then((t) => {
            if (this.disposed || !t) return
            this.matcapMaterial.matcap = t
            this.matcapMaterial.needsUpdate = true
        })
    }

    /**
     * One rounded box per shell cubie. Each carries its own geometry because
     * the stickers live in a vertex-colour attribute — the colour has to travel
     * with the cubie, and a turn moves the mesh itself, so nothing needs
     * permuting afterwards.
     */
    private build() {
        this.clearCubies()
        const grid = clampGrid(this.cfg.cubeGrid)
        const gap = Math.max(0, Math.min(20, Math.round(this.cfg.gap)))
        const side = (2 / grid) * (1 - gap / 100)
        this.cubieSide = side
        const radius = side * ROUND_SHARE
        const material = this.material()

        for (let i = 0; i < grid; i++)
            for (let j = 0; j < grid; j++)
                for (let k = 0; k < grid; k++) {
                    const onShell =
                        i === 0 ||
                        i === grid - 1 ||
                        j === 0 ||
                        j === grid - 1 ||
                        k === 0 ||
                        k === grid - 1
                    if (!onShell) continue

                    let geometry: THREE.BufferGeometry = new RoundedBoxGeometry(
                        side,
                        side,
                        side,
                        this.cfg.segments ?? ROUND_SEGMENTS,
                        radius
                    )
                    // which of this cubelet's faces started on the outside
                    const outerFaces = [
                        i === grid - 1,
                        i === 0,
                        j === grid - 1,
                        j === 0,
                        k === grid - 1,
                        k === 0,
                    ]
                    if (this.cfg.colorMode === "materials") {
                        groupGeometryByFace(geometry, outerFaces, side, radius, this.cfg.bevel)
                        applyWholeFaceUVs(geometry, [
                            centreOf(i, grid),
                            centreOf(j, grid),
                            centreOf(k, grid),
                        ])
                        // The path tracer writes its material index as a
                        // PER-VERTEX attribute, but this geometry groups by
                        // rewriting the INDEX buffer, so one vertex is shared
                        // between a face and the body wherever the chamfer
                        // meets the flat. Whichever group is written last then
                        // wins that vertex, and materials bleed across faces:
                        // measured as the wrong world on nearly every face and
                        // solid black — the body material — on several.
                        //
                        // Splitting the vertices gives every triangle its own
                        // three, so no vertex can belong to two groups. It
                        // costs about 6x the vertices on a mesh that is already
                        // trivial, and only in the traced build.
                        if (this.cfg.pathTrace) {
                            const split = geometry.toNonIndexed()
                            geometry.dispose()
                            geometry = split
                        }
                    }
                    this.geometries.push(geometry)
                    const mesh = new THREE.Mesh(geometry, material)
                    mesh.position.set(
                        centreOf(i, grid),
                        centreOf(j, grid),
                        centreOf(k, grid)
                    )
                    // Only the faces that start on the outside get a sticker.
                    mesh.userData.outer = outerFaces

                    // NO per-cubelet jitter here. See NOTES: "mechanical play"
                    // and whole-face UVs cannot coexist — each cubelet carries a
                    // SLICE of one continuous image, so any offset or rotation
                    // tears that image at every seam. Alignment must be exact,
                    // exactly as the component shipped.
                    mesh.castShadow = true
                    mesh.receiveShadow = true
                    this.group.add(mesh)
                    this.cubies.push(mesh)
                }

        this.applyStickers()
        this.applyFaceUVs()
        this.stopTurn()
        this.handlesDirty = true
    }

    /**
     * Give every vertex a UV inside its face's atlas tile, positioned by where
     * the vertex sits on the whole cube face — not on its own cubie. The label
     * therefore spans all nine cubies, and because UVs are baked per mesh the
     * artwork travels with the piece when a layer turns, exactly like a sticker.
     */
    private applyFaceUVs() {
        if (!this.atlas) return
        for (const mesh of this.cubies) {
            const geometry = mesh.geometry as THREE.BufferGeometry
            const normals = geometry.getAttribute("normal")
            const positions = geometry.getAttribute("position")
            const count = normals.count
            let uv = geometry.getAttribute("uv") as THREE.BufferAttribute | undefined
            if (!uv || uv.count !== count) {
                uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2)
                geometry.setAttribute("uv", uv)
            }
            const outer = mesh.userData.outer as boolean[]
            const cx = mesh.position.x, cy = mesh.position.y, cz = mesh.position.z

            for (let v = 0; v < count; v++) {
                const nx = normals.getX(v), ny = normals.getY(v), nz = normals.getZ(v)
                let face = 0, best = -Infinity
                for (let f = 0; f < 6; f++) {
                    const a = FACE_AXIS[f]
                    const d = nx * a[0] + ny * a[1] + nz * a[2]
                    if (d > best) { best = d; face = f }
                }

                const tile = outer[face] ? face : BLANK_TILE
                const col = tile % ATLAS_COLS
                const row = Math.floor(tile / ATLAS_COLS)

                let a = 0.5, b = 0.5
                if (outer[face]) {
                    // vertex position on the whole cube, in [-1, 1]
                    const world = [
                        cx + positions.getX(v),
                        cy + positions.getY(v),
                        cz + positions.getZ(v),
                    ]
                    const [uAxis, uSign, vAxis, vSign] = FACE_UV_AXES[face]
                    a = (world[uAxis] * uSign + 1) / 2
                    b = (world[vAxis] * vSign + 1) / 2
                    a = a < 0 ? 0 : a > 1 ? 1 : a
                    b = b < 0 ? 0 : b > 1 ? 1 : b
                }

                uv.setXY(v, (col + a) / ATLAS_COLS, (row + (1 - b)) / ATLAS_ROWS)
            }
            uv.needsUpdate = true
        }
    }

    private clearCubies() {
        for (const mesh of this.cubies) mesh.removeFromParent()
        for (const geometry of this.geometries) geometry.dispose()
        this.cubies = []
        this.geometries = []
    }

    private material(): THREE.Material | THREE.Material[] {
        if (this.cfg.colorMode === "materials" && this.faceMaterials)
            return this.faceMaterials
        return this.cfg.colorMode === "custom"
            ? this.stickerMaterial
            : this.matcapMaterial
    }

    /**
     * The six sticker colours. The panel's list is cycled if it holds fewer
     * than six — one colour paints the whole cube.
     */
    private palette(): THREE.Color[] {
        const list = (this.cfg.colors || []).filter(Boolean)
        const source = list.length ? list : RUBIK_COLORS
        const colors: THREE.Color[] = []
        for (let f = 0; f < 6; f++)
            colors.push(new THREE.Color(source[f % source.length]))
        return colors
    }

    /**
     * A vertex belongs to whichever face its normal points hardest along, so
     * the colour boundary lands in the middle of the bevel — which is where the
     * edge of a real sticker sits.
     */
    private applyStickers() {
        if (this.cfg.colorMode !== "custom") return
        const palette = this.palette()
        const blank = new THREE.Color(BLANK_COLOR)

        for (const mesh of this.cubies) {
            const geometry = mesh.geometry as THREE.BufferGeometry
            const normals = geometry.getAttribute("normal")
            const count = normals.count
            let colors = geometry.getAttribute("color") as
                | THREE.BufferAttribute
                | undefined
            if (!colors || colors.count !== count) {
                colors = new THREE.BufferAttribute(
                    new Float32Array(count * 3),
                    3
                )
                geometry.setAttribute("color", colors)
            }
            const outer = mesh.userData.outer as boolean[]

            for (let v = 0; v < count; v++) {
                const nx = normals.getX(v)
                const ny = normals.getY(v)
                const nz = normals.getZ(v)
                let face = 0
                let best = -Infinity
                for (let f = 0; f < 6; f++) {
                    const a = FACE_AXIS[f]
                    const d = nx * a[0] + ny * a[1] + nz * a[2]
                    if (d > best) {
                        best = d
                        face = f
                    }
                }
                const c = outer[face] ? palette[face] : blank
                colors.setXYZ(v, c.r, c.g, c.b)
            }
            colors.needsUpdate = true
        }
    }

    /**
     * The ambient/key balance, fixed at what the old Shading control's 50%
     * produced: enough key for the sides to separate, enough ambient that a
     * face turned away is still readable.
     */
    /**
     * Highlight sharpness comes from light SIZE, not power: a big soft box gives
     * a highlight so broad that gloss reads as matte. So these are small and
     * bright. The kicker exists for one reason — a hard specular line along the
     * chamfers, which is what makes a moulded part read as moulded.
     *
     * Area lights cast no shadow, which is fine here: the cube floats on a dark
     * page with no ground to catch one.
     */
    private buildStudio(cfg: Config) {
        RectAreaLightUniformsLib.init()

        const kOn = cfg.keyOn ?? 1
        const rOn = cfg.rimOn ?? 1
        const cOn = cfg.kickOn ?? 1

        // The environment carries the volume and the bounce. ONE analytic light
        // supplies the crisp key and the only cast shadow — area lights cannot
        // cast at all, so the key has to be directional for a shadow to exist.
        // Hard and bright. At 2.35 against a soft probe the relief read as mud; the
        // fix for flat stone is always more directional, never more ambient.
        const sun = new THREE.DirectionalLight(0xfff4e6, 2.1 * kOn)
        sun.position.set(3.4, 5.6, 4.2)
        sun.castShadow = true
        // 2048, not 4096. The cube rotates, so the shadow map is re-rendered every
// frame; 16 million shadow texels for a 57 mm object was paying for detail no
// one can see at this scale.
sun.shadow.mapSize.set(2048, 2048)
        sun.shadow.bias = -0.0004
        sun.shadow.normalBias = 0.02
        sun.shadow.radius = 9
        this.sun = sun
        this.sizeShadowFrustum()
        this.scene.add(sun, sun.target)

        // Small and bright, not large and soft: highlight sharpness comes from
        // light SIZE. A broad softbox makes gloss read as matte.
        const rim = new THREE.RectAreaLight(0xbcd9ee, 5 * rOn, 3, 3)
        rim.position.set(-5.0, 2.4, -4.4)
        rim.lookAt(0, 0, 0)

        // The kicker exists for one thing: a hard bright line along the
        // chamfers, which is what makes a moulded part read as moulded.
        // Dropped low and pushed side-on: a grazing light rakes ACROSS relief and
        // throws a micro-shadow behind every grain, which is what actually makes
        // a texture read. Head-on light flattens the very thing it lights.
        const kicker = new THREE.RectAreaLight(0xdceeff, 46 * cOn, 1.2, 0.8)
        kicker.position.set(-3.9, 0.15, 2.6)
        kicker.lookAt(0, 0.1, 0)

        // FILL — the piece a three-point rig cannot do without, and the piece
        // this scene was missing entirely. Key, rim and kicker all shape; none
        // of them opens the shadow side, so every surface facing away from the
        // key fell to whatever the probe alone gave it and simply read dark.
        // A studio fill is a big, soft, dim source opposite the key: a bounce
        // card, not a second lamp. Large area, low intensity, slightly cool so
        // it separates from the warm key instead of muddying it.
        const fill = new THREE.RectAreaLight(0xd8e8f5, 3.2 * (cfg.fillOn ?? 1), 7, 7)
        fill.position.set(-4.6, 1.6, 4.8)
        fill.lookAt(0, 0, 0)

        // BOUNCE — the only genuinely indirect light here.
        //
        // Everything else is direct: a lamp pointed at the object. This is the
        // floor throwing light back UP into the cube's underside, which is what
        // stops an object looking pasted onto its background. It is tinted with
        // the floor's own colour because bounced light carries the colour of
        // whatever bounced it — the reason a red ball puts a red glow on a white
        // floor. A hemisphere light is the cheap honest form of that: sky above,
        // ground below, no extra pass.
        const bounce = new THREE.HemisphereLight(0x8fa6b4, FLOOR_COLOR, 0.9 * (cfg.bounceOn ?? 1))

        this.studio = [sun, rim, kicker, fill]
        // The rig as a whole, INCLUDING the bounce, because whatever is cloned
        // into another scene has to be everything that lights this one. The
        // hemisphere is not a shaping light and is easy to forget for that
        // reason — it is also 0.9 of cool sky over every upward-facing surface,
        // which is a measurable share of why the sand tile reads as grey-tan
        // rather than gold. See `MaterialWorld.placeRig`.
        this.rig = [sun, rim, kicker, fill, bounce]
        this.scene.add(rim, kicker, fill, bounce)

        // The shadow catcher. ShadowMaterial draws nothing but the shadow, so
        // the page background still shows through the plane.
        // The scene owns the background now, so the floor is a real lit surface
        // rather than a shadow-only catcher. A cast shadow is never black — it
        // is floor lit by the environment alone, so it takes the environment's
        // hue, and here that hue is cold.
        this.scene.background = new THREE.Color(BACKDROP_COLOR)
        // A shadow can only be seen against something lit. On a near-black
        // background a shadow catcher has nothing to darken, so the floor is a
        // real lit surface with a radial falloff — a pool of light for the
        // contact shadow to land in, fading out before it can show an edge.
        const poolAlpha = radialAlpha([[0, "#ffffff"], [0.42, "#9aa8b2"], [1, "#000000"]])

        const ground = new THREE.Mesh(
            new THREE.PlaneGeometry(14, 14),
            new THREE.MeshStandardMaterial({
                color: FLOOR_COLOR,
                roughness: 0.86,
                metalness: 0,
                envMapIntensity: 0.5,
                alphaMap: poolAlpha,
                transparent: true,
                depthWrite: false,
            })
        )
        ground.rotation.x = -Math.PI / 2
        ground.position.y = GROUND_Y
        ground.receiveShadow = true
        this.ground = ground
        this.scene.add(ground)

        // Ambient occlusion under the object: tight and dark at rest, wide and
        // faint once it lifts. A shadow map alone cannot express that.
        const contact = new THREE.Mesh(
            new THREE.PlaneGeometry(3.2, 3.2),
            new THREE.MeshBasicMaterial({
                color: SHADOW_COLOR,
                alphaMap: radialAlpha([[0, "#ffffff"], [0.30, "#8e9aa4"], [1, "#000000"]]),
                transparent: true,
                depthWrite: false,
            })
        )
        contact.rotation.x = -Math.PI / 2
        contact.position.y = GROUND_Y + 0.004
        contact.renderOrder = 1
        this.contact = contact
        this.scene.add(contact)

        this.renderer.shadowMap.enabled = true
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
        // shadow strength has to fight the pool it sits in
        ground.receiveShadow = true

        // The environment carries the exposure alongside the sun, so the old
        // ambient/key pair would only wash it out.
        this.ambient.intensity = 0
        this.key.intensity = 0
    }

    /**
     * Size the shadow frustum from the light's elevation, never as a constant.
     * A grazing light throws a shadow many times the object's height, and a
     * fixed frustum chops it off mid-air.
     */
    private sizeShadowFrustum() {
        const sun = this.sun
        if (!sun) return
        const dir = sun.position.clone().normalize()
        const objectTop = 1 + FLOAT_HEIGHT - GROUND_Y
        const S = Math.max(3.2, Math.min(24, objectTop / Math.max(0.06, dir.y)))
        const cam = sun.shadow.camera
        cam.left = -S
        cam.right = S
        cam.top = S
        cam.bottom = -S
        cam.near = 0.5
        cam.far = S * 4
        cam.updateProjectionMatrix()
    }

    private applyShading() {
        if (this.cfg.colorMode === "materials") {
            // the studio owns the exposure; do not let two systems supply it
            this.ambient.intensity = 0
            this.key.intensity = 0
            return
        }
        this.ambient.intensity = 1 - 0.45 * SHADING
        this.key.intensity = 1.35 * SHADING
    }

    /**
     * Which tile is under this pixel?
     *
     * Raycast against the real cubelets rather than solving analytically. The
     * cube tumbles, layers turn, and pieces are re-parented to a pivot mid-turn
     * — every one of those breaks a closed-form answer, and none of them touch
     * a raycast, which reads the same world matrices the renderer just drew
     * from. It also costs nothing: 26 rounded boxes, once, on a click.
     */
    /**
     * The texture coordinate at the CENTRE of a tile's flat face, and which way
     * its V axis runs on screen at the cut.
     *
     * Read off the geometry rather than re-derived from `applyWholeFaceUVs`. A
     * second copy of that projection is a second thing to keep in step, and this
     * one only has to be right at one point.
     *
     * The flat face is exactly the region at `side/2` along the face axis — the
     * chamfer curves away from it — so averaging the UVs of those vertices is
     * the tile's centre, at every tessellation.
     *
     * The V SIGN is the part that cannot be assumed. At the cut the camera is
     * built as x = uAxis, z = normal, so screen +Y is `normal x uAxis`. Whether
     * that lands on the face's own +V or on -V depends on the face: for +z it is
     * +V, for +y it is -V. The desert's V always runs down the screen there
     * (its camera's +Y is world -Z), so the ground has to flip its V exactly
     * when the tile's does not. Get this wrong and the incoming frame is the
     * outgoing one MIRRORED — which no histogram, autocorrelation or band
     * energy can see, because a mirror changes none of them.
     */
    private faceUvFrame(mesh: THREE.Mesh, face: number) {
        const geo = mesh.geometry as THREE.BufferGeometry
        const pos = geo.getAttribute("position")
        const uvAttr = geo.getAttribute("uv")
        const ax = FACE_AXIS[face]
        const [uAxisIndex, uSign, vAxisIndex, vSign] = FACE_UV_AXES[face]

        const n = new THREE.Vector3(ax[0], ax[1], ax[2])
        const uVec = new THREE.Vector3().setComponent(uAxisIndex, uSign)
        const vVec = new THREE.Vector3().setComponent(vAxisIndex, vSign)
        const screenY = new THREE.Vector3().crossVectors(n, uVec)
        const vOnScreen = Math.sign(screenY.dot(vVec)) || 1

        const uv = new THREE.Vector2(0.5, 0.5)
        if (pos && uvAttr) {
            const half = this.cubieSide / 2
            const eps = this.cubieSide * 0.004
            let su = 0, sv = 0, count = 0
            for (let i = 0; i < pos.count; i++) {
                const d = pos.getX(i) * ax[0] + pos.getY(i) * ax[1] + pos.getZ(i) * ax[2]
                if (d >= half - eps) { su += uvAttr.getX(i); sv += uvAttr.getY(i); count++ }
            }
            if (count) uv.set(su / count, sv / count)
        }
        /*
         * The surface's V runs UP its screen — its camera's +Y is world +Y,
         * because a wall needs no rotation to face the viewer. The desert's ran
         * DOWN, because a floor had to be looked at from above and its camera's
         * +Y was world -Z. So the sign that was right for the desert is exactly
         * wrong for a wall, and it is derived rather than carried over.
         */
        return { uv, groundVSign: vOnScreen }
    }

    pickTile(clientX: number, clientY: number): import("../../world/portal").TilePick | null {
        const rect = this.renderer.domElement.getBoundingClientRect()
        if (!rect.width || !rect.height) return null
        const ndc = new THREE.Vector2(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1
        )
        this.raycaster.setFromCamera(ndc, this.camera)
        const hits = this.raycaster.intersectObjects(this.cubies, false)
        const hit = hits[0]
        if (!hit || !hit.face) return null
        const mesh = hit.object as THREE.Mesh

        // The hit normal is in the cubelet's own space. Snap it to whichever of
        // the six axes it is closest to: the boxes are CHAMFERED, so a click
        // near an edge lands on a bevel whose normal points between two faces,
        // and taking it literally would fly the camera into a corner.
        const local = hit.face.normal
        let face = 0
        let best = -Infinity
        for (let f = 0; f < 6; f++) {
            const a = FACE_AXIS[f]
            const d = local.x * a[0] + local.y * a[1] + local.z * a[2]
            if (d > best) { best = d; face = f }
        }

        // Only faces that started on the outside carry a world. The rest are the
        // cube's own dark plastic, and diving into one would be diving into the
        // inside of the object.
        const outer = (mesh.userData.outer as boolean[] | undefined) ?? []
        if (!outer[face]) return null

        const axis = FACE_AXIS[face]
        const normal = new THREE.Vector3(axis[0], axis[1], axis[2])
        // Centre of THIS tile's outer surface, in the cubelet's space, then out
        // to the world through the matrix the renderer itself used.
        const centre = normal.clone().multiplyScalar(this.cubieSide / 2)
        mesh.updateMatrixWorld(true)
        const point = centre.applyMatrix4(mesh.matrixWorld)
        normal.transformDirection(mesh.matrixWorld).normalize()

        const [uAxisIndex, uSign] = FACE_UV_AXES[face]
        const u = new THREE.Vector3()
        u.setComponent(uAxisIndex, uSign)
        u.transformDirection(mesh.matrixWorld).normalize()

        const frame = this.faceUvFrame(mesh, face)
        return { point, normal, uAxis: u, size: this.cubieSide, face, ...frame }
    }

    /**
     * Enter the world behind a square — ANY square.
     *
     * This was gated to the sand face, on the reasoning that a door onto nothing
     * is worse than a wall. That was the wrong call for this object: every tile
     * looks equally pressable, so gating five sixths of them makes the thing
     * feel broken rather than restrained. One world, reachable from anywhere.
     *
     * The consequence is honest and worth stating: the cut is a true MATCH cut
     * only from a sand tile, where the outgoing and incoming images are the same
     * material. From lava or snow it is a dissolve through the same geometry —
     * the dive is identical, the arrival is identical, and only the instant of
     * the join is a blend rather than an invisible seam.
     */
    private enterWorld(pick: import("../../world/portal").TilePick) {
        if (this.portal?.active || this.portalPending) return
        const set = this.cfg.faceSets?.[pick.face]
        if (!set) return
        this.portalPending = true
        void Promise.all([
            import("../../world/portal"),
            /*
             * The material's own facts, fetched from its pack.json.
             *
             * Everything the destination world needs to know about a material
             * comes from here — its real-world size, its mean colour, its tags —
             * and pack.json records where each of those came from. Nothing about
             * any specific material is written into the world code, which is
             * what makes it work for a material nobody has looked at yet.
             */
            fetch(assetUrl(`textures/${set.slug}/pack.json`)).then((r) => r.json()).catch(() => null),
        ]).then(([{ Portal }, pack]) => {
            this.portalPending = false
            if (this.disposed) return
            const mean = (pack?.meanColor as number[] | undefined) ?? [140, 130, 115]
            const facts = {
                slug: set.slug,
                // mm -> metres. If a pack somehow has no size the fallback is
                // visible in the console rather than silently plausible.
                repeatMetres: (pack?.mm ?? 350) / 1000,
                albedo: new THREE.Color(mean[0] / 255, mean[1] / 255, mean[2] / 255).convertSRGBToLinear(),
                tags: (pack?.tags as string[] | undefined) ?? [],
                category: (pack?.category as string | undefined) ?? null,
            }
            if (!pack?.mm) console.warn(`[world] ${set.slug} has no recorded size; falling back to 350 mm`)
            this.portal = new Portal(this.renderer, this.camera)
            this.portal.enter(pick, Math.max(1, this.width) / Math.max(1, this.height), {
                // The light OBJECTS, so there is one rig and not two lists of
                // numbers free to drift. `MaterialWorld.placeRig` clones and
                // re-aims them; nothing here is copied by value.
                lights: this.rig,
                environment: this.scene.environment,
                environmentIntensity: this.scene.environmentIntensity,
                environmentRotation: this.scene.environmentRotation,
            }, facts, set)
            if (typeof window !== "undefined") (window as any).__portal = this.portal
        }).catch((err) => {
            /*
             * A rejected entry must not leave the cube unclickable.
             *
             * `portalPending` is the guard that stops a second click while the
             * first is still loading, and it was only ever cleared on the happy
             * path. One failed dynamic import or one 404 on a pack.json and it
             * stays true for the rest of the session — every subsequent press
             * silently does nothing, with no error on screen. Reported as "it
             * is not letting me press".
             */
            this.portalPending = false
            console.error("[world] could not enter", err)
        })
    }

    /**
     * Enter a face's world without a pointer, by picking its CENTRE tile.
     *
     * The harness cannot click: a synthetic click has to land on a pixel, and
     * which pixel a tile occupies depends on the pose, which is the thing being
     * varied. Selecting the piece by its position on the cube instead makes the
     * entry reproducible frame for frame, which is what a filmstrip of the cut
     * needs.
     */
    enterWorldByFace(face: number, tile = 4) {
        const axis = FACE_AXIS[face]
        /*
         * WHICH of the nine squares, not just the middle one.
         *
         * The UVs span the whole face, so each square carries a different ninth
         * of the material — that is the design, and it is what makes a layer
         * turn tear the image apart the way a real cube's stickers do. It also
         * means "the world behind a square" is a different patch for every
         * square, and a harness that can only ever enter the centre one is a
         * harness that cannot see a per-square fault.
         *
         * `tile` is 0..8 in reading order across the face.
         */
        const [uAxisIdx, uSgn, vAxisIdx, vSgn] = FACE_UV_AXES[face]
        const col = (tile % 3) - 1
        const row = 1 - Math.floor(tile / 3)
        const step = 2 / 3
        const want = new THREE.Vector3(axis[0], axis[1], axis[2]).multiplyScalar(2 / 3)
        want.setComponent(uAxisIdx, want.getComponent(uAxisIdx) + col * uSgn * step)
        want.setComponent(vAxisIdx, want.getComponent(vAxisIdx) + row * vSgn * step)
        let best: THREE.Mesh | null = null
        let bestD = Infinity
        for (const mesh of this.cubies) {
            const d = mesh.position.distanceToSquared(want)
            if (d < bestD) { bestD = d; best = mesh }
        }
        if (!best) return
        best.updateMatrixWorld(true)
        const normal = new THREE.Vector3(axis[0], axis[1], axis[2])
        const point = normal.clone().multiplyScalar(this.cubieSide / 2).applyMatrix4(best.matrixWorld)
        normal.transformDirection(best.matrixWorld).normalize()
        const [uAxisIndex, uSign] = FACE_UV_AXES[face]
        const u = new THREE.Vector3()
        u.setComponent(uAxisIndex, uSign)
        u.transformDirection(best.matrixWorld).normalize()
        this.enterWorld({ point, normal, uAxis: u, size: this.cubieSide, face, ...this.faceUvFrame(best, face) })
    }

    /** Back out of a world, and put the camera where it was. */
    leaveWorld() {
        this.portal?.leave()
        this.portal = null
        // The focus was pulled onto the tile on the way down; put it back on the
        // subject, or the cube returns soft.
        this.setFocus(this.cfg.cameraDistance ?? CAMERA_DISTANCE_UNITS)
        this.updateCamera()
    }

    private bindEvents() {
        const el = this.renderer.domElement

        const onPointerDown = (e: PointerEvent) => {
            this.isDragging = true
            this.lastMouseX = e.clientX
            this.lastMouseY = e.clientY
            this.downAt = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 }
            el.style.cursor = "grabbing"
        }
        const onPointerMove = (e: PointerEvent) => {
            if (!this.isDragging) return
            const dx = e.clientX - this.lastMouseX
            const dy = e.clientY - this.lastMouseY
            this.lastMouseX = e.clientX
            this.lastMouseY = e.clientY
            const sens = (this.cfg.dragSensitivity ?? 3) * 0.008
            this.ay += dx * sens
            this.ax += dy * sens
            this.downAt.moved += Math.abs(dx) + Math.abs(dy)
        }
        const onPointerUp = (e?: PointerEvent) => {
            const wasDragging = this.isDragging
            this.isDragging = false
            el.style.cursor = "grab"
            if (!wasDragging || !e) return

            // A click, not the end of a drag.
            //
            // Both gestures end with the button coming up in the same place, so
            // the only thing that separates them is how far the pointer went and
            // how long it took. Without this every release of a drag opened a
            // world, which is infuriating in a way that reads as the page being
            // broken rather than as a threshold being wrong.
            const far = this.downAt.moved > 6
            const slow = performance.now() - this.downAt.t > 450
            if (far || slow) return

            if (this.portal?.active) { this.leaveWorld(); return }
            const pick = this.pickTile(e.clientX, e.clientY)
            if (pick) this.enterWorld(pick)
        }

        el.addEventListener("pointerdown", onPointerDown)
        window.addEventListener("pointermove", onPointerMove)
        window.addEventListener("pointerup", onPointerUp)
        el.addEventListener("pointerleave", () => onPointerUp())

        // Escape is the way out of anywhere. Bound here rather than in React so
        // it works in the self-contained build, which mounts no key handlers.
        const onKey = (ev: KeyboardEvent) => {
            if (ev.key === "Escape" && this.portal?.active) this.leaveWorld()
            /*
             * Live handedness controls, active only inside a world.
             *
             * U and V mirror the surface. They exist because a mirrored texture
             * is invisible to every measurement in this repo — same histogram,
             * same autocorrelation, same energy in every band — so the only
             * instrument that can settle it is a person, and a person needs to
             * be able to toggle it and watch.
             */
            if (this.portal?.active && (ev.key === "u" || ev.key === "U")) {
                console.log("[world] uv signs", this.portal.flipU())
            }
            if (this.portal?.active && (ev.key === "v" || ev.key === "V")) {
                console.log("[world] uv signs", this.portal.flipV())
            }
        }
        window.addEventListener("keydown", onKey)

        this.disposeEvents = () => {
            el.removeEventListener("pointerdown", onPointerDown)
            window.removeEventListener("pointermove", onPointerMove)
            window.removeEventListener("pointerup", onPointerUp)
            window.removeEventListener("keydown", onKey)
        }
    }

    private disposeEvents = () => {}

    start() {
        this.lastT = performance.now()
        const loop = () => {
            this.frameId = requestAnimationFrame(loop)
            this.step()
        }
        loop()
    }

    setSize(width: number, height: number) {
        if (this.disposed || width <= 0 || height <= 0) return
        this.width = width
        this.height = height
        this.applyPixelRatio()
        this.renderer.setSize(width, height, false)
        this.composer?.setSize(width, height)
        this.updateCamera()
    }

    /**
     * Budget PIXELS, not a ratio.
     *
     * A ratio cap bounds sharpness and leaves total cost free to grow with the
     * window, and this scene's cost is per pixel — parallax marches 16 texture
     * fetches for each one. Measured on an RX 6650 XT, frame time tracks pixel
     * count linearly and almost perfectly: 7.68M px 20.9 ms, 5.88M 16.1, 4.32M
     * 11.1, 3.00M 7.3, 1.92M 5.5. Dropping the cap from 2.0 to 1.75 renders 23%
     * fewer pixels and takes 23% off the frame time — the handbook's claim,
     * reproduced here rather than inherited.
     *
     * The consequence is the part that was missed. At the shipped 1.75 cap a
     * full-window canvas on a large display lands at **16.1 ms** — the whole 60
     * fps budget, with nothing left for anything else on the machine. That is
     * what "it lags when I drag" is, and v1 does it as readily as v2, because
     * it is the raster path and not the tracer.
     *
     * The obvious answer — budget total pixels, the way v2's tracer already does
     * for itself — was built, measured and did NOT pay. See RASTER_PIXEL_BUDGET
     * for the interleaved A/B that killed it. It is off by default and reachable
     * through `?pxbudget=N`.
     *
     * What remains proven is the ratio: `?pr=` forces it, so the cap can be
     * re-measured by anyone rather than inherited from this comment.
     */
    private applyPixelRatio() {
        const cap = this.cfg.pixelRatio ?? 1.75
        const dpr = Math.min(window.devicePixelRatio || 1, cap)
        const budget = this.cfg.pixelBudget ?? RASTER_PIXEL_BUDGET
        const area = Math.max(1, this.width * this.height)
        const ratio = budget > 0 ? Math.min(dpr, Math.sqrt(budget / area)) : dpr
        // Never go below 1: a blurry hero is a worse failure than a slow one,
        // and under 1 the tile edges alias badly enough to read as broken.
        this.renderer.setPixelRatio(Math.max(1, ratio))
    }

    /**
     * Depth of field. Nothing in a real macro frame is entirely sharp — at f/8
     * a 57 mm subject has about 13 mm of it — so a pixel-crisp render reads as
     * CG no matter how good the surfaces are.
     *
     * The tone map must be applied exactly once. With a composer that means the
     * renderer stops applying it and OutputPass does, or the grade lands twice
     * and no amount of material work recovers it.
     */
    private buildComposer() {
        // A depth texture on the composer target is what makes AO affordable.
        //
        // Left to itself, GTAOPass sets `scene.overrideMaterial` and RE-RENDERS
        // the entire scene to build its own depth+normal G-buffer — one extra
        // draw call per mesh, which is where a third of this scene's draw calls
        // were going. Handing it a depth texture sets `_renderGBuffer = false`
        // (GTAOPass.js:310) and skips that pass entirely; passing NO normal
        // texture then compiles the AO shader to reconstruct normals from depth
        // instead, which is the same trick a deferred renderer uses to avoid
        // storing a normal buffer at all.
        const depthTexture = new THREE.DepthTexture(1, 1)
        depthTexture.format = THREE.DepthFormat
        depthTexture.type = THREE.UnsignedIntType

        const target = new THREE.WebGLRenderTarget(1, 1, {
            depthTexture,
            type: THREE.HalfFloatType,
            format: THREE.RGBAFormat,
            // 4. 8 measured 2.8% closer to a supersampled reference, which is
            // not worth double the bandwidth on a target this size when the
            // page is reported as laggy.
            samples: 4,
        })
        const composer = new EffectComposer(this.renderer, target)
        const renderPass = new RenderPass(this.scene, this.camera)
        // Without this the composer clears opaque and the canvas stops being
        // transparent — a black plate over the page.
        renderPass.clearAlpha = 0
        composer.addPass(renderPass)

        // Ground-truth ambient occlusion, in screen space.
        //
        // The AO map in each material only darkens a surface against ITSELF —
        // mortar lines, the pits in sand. Nothing was darkening one cubelet
        // against its neighbour, so every 3% gap read as a flat black void
        // instead of a crevice light struggles to reach. This is the pass that
        // separates a raster render from something that looks path-traced, and
        // it is the reason the gaps in a Blender render look deep.
        const gtao = new GTAOPass(this.scene, this.camera, this.width, this.height)
        // Depth only — no normal texture, so normals are reconstructed.
        gtao.setGBuffer(depthTexture, undefined)
        gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, radiusExponent: 1, rings: 2, samples: 16 })
        composer.addPass(gtao)
        this.gtao = gtao
        this.applyAo(this.cfg)

        const bokeh = new BokehPass(this.scene, this.camera, {
            focus: this.cfg.cameraDistance ?? CAMERA_DISTANCE_UNITS,
            aperture: DOF_APERTURE,
            maxblur: DOF_MAX_BLUR,
        })
        if (this.cfg.dof !== "0") composer.addPass(bokeh)

        // Bloom, kept deliberately tight.
        //
        // Real lenses scatter light around anything much brighter than the
        // scene, and the ICE environment's hot spot sits at radiance 120 — so
        // there IS something for it to bleed from, which was not true when the
        // environment topped out at 1.0. Threshold high and radius small: this
        // should read as a lens, not as a glow filter.
        const bloom = new UnrealBloomPass(
            new THREE.Vector2(this.width, this.height),
            this.cfg.bloom ?? BLOOM_STRENGTH,
            0.30,
            // Threshold 2.6, not the usual 0.85.
            //
            // Bloom runs BEFORE OutputPass, so it sees LINEAR radiance, not the
            // tone-mapped image. At this exposure the snow face sits well above
            // 0.85 in linear terms, so the default threshold caught the whole
            // subject and turned it into a glow. Only the environment's hot
            // spot and the sharpest speculars belong above 2.6.
            this.cfg.bloomThreshold ?? 1.4
        )
        bloom.enabled = (this.cfg.bloom ?? BLOOM_STRENGTH) > 0
        composer.addPass(bloom)
        this.bloom = bloom
        // NO SMAA here. See NOTES: measured against a 4x supersampled reference
        // with the resolution-dependent passes removed, it came out 16.5% WORSE
        // than leaving it off. It smears the brick and sand detail — which is
        // most of what these faces are — without recovering enough edge to pay
        // for it. MSAA on the render target does the job without the smear.
        if (this.cfg.aa === "smaa") composer.addPass(new SMAAPass())
        composer.addPass(new OutputPass())

        this.composer = composer
        this.bokeh = bokeh
        this.renderer.setClearColor(0x000000, 0)
        // OutputPass reads renderer.toneMapping and applies it itself, so the
        // renderer must not also apply it to the RenderPass output.
        this.renderer.toneMapping = TONE_MAPS[this.cfg.tonemap ?? DEFAULT_TONEMAP] ?? THREE.AgXToneMapping
        this.renderer.toneMappingExposure = Math.pow(2, this.cfg.exposure ?? EXPOSURE_EV)
        composer.setSize(Math.max(1, this.width), Math.max(1, this.height))
    }

    updateConfig(cfg: Config) {
        if (this.disposed) return
        const prev = this.cfg
        this.cfg = cfg
        if (cfg.colorMode === "metallic") this.ensureMatcap()
        this.matcapMaterial.color.set(cfg.tint || "#ffffff")

        // Geometry only depends on these two; everything else is repaint.
        if (
            clampGrid(cfg.cubeGrid) !== clampGrid(prev.cubeGrid) ||
            Math.round(cfg.gap) !== Math.round(prev.gap) ||
            cfg.segments !== prev.segments
        ) {
            this.build()
        } else {
            if (cfg.colorMode !== prev.colorMode) {
                // materials mode needs face groups on the geometry, so a
                // move in or out of it is a rebuild, not a repaint.
                if (cfg.colorMode === "materials" || prev.colorMode === "materials") {
                    if (cfg.colorMode === "materials" && !this.faceMaterials) {
                        this.env = makeStudioEnv(this.renderer)
                        this.scene.environment = this.env
                        this.buildFaceMaterials()
                    }
                    this.build()
                } else {
                    const material = this.material()
                    for (const mesh of this.cubies) mesh.material = material
                }
            }
            this.applyStickers()
        }
        if (cfg.faceSets && cfg.faceSets !== prev.faceSets) {
            this.applyFaceSets(cfg.faceSets)
        }
        this.applyEnvSettings(cfg)
        this.applyBackdrop(cfg)
        this.applyAo(cfg)
        this.loadEnvironment(cfg.hdri ?? DEFAULT_HDRI)
        this.applyShading()
        this.updateCamera()
    }

    /**
     * Solid Cube frames the cube by scaling model units to pixels; the same
     * framing here is a distance and a field of view. Its projection magnifies
     * by (1 + z · PERSPECTIVE), and a camera at distance D magnifies by
     * 1/(1 - z/D), so D is that constant's reciprocal.
     */
    private updateCamera() {
        const w = Math.max(1, this.width)
        const h = Math.max(1, this.height)
        const aspect = w / h
        const distance = this.cfg.cameraDistance ?? CAMERA_DISTANCE_UNITS

        const sizePct = Math.max(20, Math.min(200, Math.round(this.cfg.sizePercent)))
        // A tumbling cube reaches sqrt(3) from its centre; frame that with a
        // margin, then let sizePercent open or close the crop.
        // sqrt(3) is the tumbling reach; the margin keeps it off the edges
        const halfExtent = Math.sqrt(3) * 1.42 * (100 / sizePct)
        const visibleHalf = aspect < 1 ? halfExtent / aspect : halfExtent
        const vfov = 2 * Math.atan(visibleHalf / distance) * (180 / Math.PI)

        const el = (CAMERA_ELEVATION_DEG * Math.PI) / 180
        this.camera.aspect = aspect
        this.camera.position.set(
            0,
            distance * Math.sin(el),
            distance * Math.cos(el)
        )
        // aim a little above centre so the cube sits high and the floor reads
        this.camera.lookAt(0, 0.28, 0)
        this.camera.fov = vfov
        this.camera.near = Math.max(0.1, distance - 6)
        this.camera.far = distance + 6
        this.camera.updateProjectionMatrix()

        // Stated the way a photographer would, and measured rather than assumed.
        // 24 mm is full-frame sensor height, so f = 12 / tan(vfov/2).
        const focal35 = 12 / Math.tan((vfov / 2) * (Math.PI / 180))
        const nearFace = distance - 1
        const farFace = distance + 1
        this.stats = {
            mmPerUnit: +MM_PER_UNIT.toFixed(2),
            cubeMM: +(2 * MM_PER_UNIT).toFixed(1),
            cameraDistanceMM: +(distance * MM_PER_UNIT).toFixed(0),
            vfovDeg: +vfov.toFixed(2),
            focalEquiv35mm: +focal35.toFixed(0),
            nearFarRatio: +(farFace / nearFace).toFixed(3),
            elevationDeg: CAMERA_ELEVATION_DEG,
            exposureEV: EXPOSURE_EV,
            toneMapping: "AgX",
            studioLights: this.studio.length,
        }
        if (typeof window !== "undefined") {
            ;(window as any).__cubeStats = this.stats
            // The scene itself, so a probe can read the GEOMETRY rather than be
            // told about it. Every "by construction" claim in the transition is
            // a claim about UVs, and none of them had ever been checked against
            // the actual attribute.
            ;(window as any).__rubics = this
        }
    }

    private stopTurn() {
        this.turnControls?.stop()
        this.turnControls = null
        // Anything still parented to the pivot goes back to the group with its
        // world transform intact, so a rebuild mid-turn leaves nothing stranded.
        for (let i = this.pivot.children.length - 1; i >= 0; i--)
            this.group.attach(this.pivot.children[i])
        this.pivot.rotation.set(0, 0, 0)
        this.turn = null
    }

    private pickMove() {
        const grid = clampGrid(this.cfg.cubeGrid)
        let m: Move
        let tries = 0
        do {
            m = {
                axis: Math.floor(Math.random() * 3),
                layer: Math.floor(Math.random() * grid),
                dir: Math.random() < 0.5 ? 1 : -1,
            }
            tries++
        } while (
            tries < 8 &&
            this.lastMove &&
            m.axis === this.lastMove.axis &&
            m.layer === this.lastMove.layer &&
            m.dir === -this.lastMove.dir
        )

        const axis = AXIS_NAMES[m.axis]
        this.pivot.rotation.set(0, 0, 0)
        for (const mesh of this.cubies) {
            if (centreIndex(mesh.position[axis], grid) !== m.layer) continue
            // attach keeps the world transform, so the cubie does not jump as
            // it changes parent.
            this.pivot.attach(mesh)
        }

        this.turn = m
        this.turnTarget = (m.dir * Math.PI) / 2
        this.lastMove = m

        this.turnControls = animate(0, 1, {
            ...(this.cfg.transition as any),
            onUpdate: (v: number) => {
                this.pivot.rotation[axis] = this.turnTarget * v
            },
            onComplete: () => {
                this.commitTurn()
                this.turnControls = null
            },
        })
    }

    /**
     * A spring overshoots and settles, so the turn is committed from the exact
     * quarter turn rather than from wherever the spring stopped.
     */
    private commitTurn() {
        const m = this.turn
        if (!m) return
        const grid = clampGrid(this.cfg.cubeGrid)
        this.pivot.rotation.set(0, 0, 0)
        this.pivot.rotation[AXIS_NAMES[m.axis]] = this.turnTarget
        this.pivot.updateMatrixWorld(true)

        for (let i = this.pivot.children.length - 1; i >= 0; i--) {
            const mesh = this.pivot.children[i]
            this.group.attach(mesh)
            // Rounding errors accumulate over hundreds of turns otherwise.
            mesh.position.set(
                snapCentre(mesh.position.x, grid),
                snapCentre(mesh.position.y, grid),
                snapCentre(mesh.position.z, grid)
            )
        }
        this.pivot.rotation.set(0, 0, 0)
        this.turn = null
    }

    private step() {
        if (this.disposed) return
        const now = performance.now()
        let dt = (now - this.lastT) / 1000
        this.lastT = now
        if (!isFinite(dt) || dt < 0) dt = 0
        if (dt > 0.05) dt = 0.05

        // Frozen: hold one pose so each face can actually be looked at. Still
        // rises off the floor once, so the contact shadow is correct.
        if (this.cfg.freeze) {
            this.age = Math.min(this.age + dt, REST_SECONDS + RISE_SECONDS + 1)
            const f = this.cfg.poseFace
            if (f !== undefined && FACE_POSE[f]) {
                this.ax = FACE_POSE[f][0]
                this.ay = FACE_POSE[f][1]
            } else {
                this.ax = MetallicCubeScene.VIEW_AX
                // `rotation.y` is honoured while frozen so a held pose can be
                // swept. Without it every "different angle" render came back
                // pixel-identical, which made it impossible to prove whether a
                // material changes as the cube turns — the exact thing being
                // tested.
                this.ay = 0.62 + THREE.MathUtils.degToRad((this.cfg.rotation?.y ?? 11) - 11)
            }
        } else {
            this.age += dt
        }

        // Rest, then hover. The cube sits on the plane long enough for the
        // contact shadow to prove the ground exists, then rises into its float
        // and only then starts tumbling and scrambling.
        const settled = this.age > REST_SECONDS
        const riseT = Math.min(1, Math.max(0, (this.age - REST_SECONDS) / RISE_SECONDS))
        const ease = riseT * riseT * (3 - 2 * riseT)
        if (this.cfg.colorMode === "materials") {
            const restY = GROUND_Y + 1
            this.group.position.y = restY + (FLOAT_HEIGHT - restY) * ease
            if (this.contact) {
                const m = this.contact.material as THREE.MeshBasicMaterial
                m.opacity = CONTACT_OPACITY_RESTING +
                    (CONTACT_OPACITY_FLOATING - CONTACT_OPACITY_RESTING) * ease
                const sc = CONTACT_SCALE_RESTING +
                    (CONTACT_SCALE_FLOATING - CONTACT_SCALE_RESTING) * ease
                this.contact.scale.setScalar(sc)
            }
        }

        /*
         * Hold the cube absolutely still for the whole trip, not just the dive.
         *
         * The camera flies to where the picked tile IS, and the cube's idle
         * tumble keeps turning underneath it — so by the time the camera
         * arrives, the tile has rotated away and the frame is the inside of the
         * object. Measured as six consecutive frames at value 0.01: black.
         *
         * This was gated on `phase === "diving"` and had to widen to the whole
         * portal, because the camera now STAYS on the tile and uses it as the
         * page background. The drift resumed the moment the dive ended, so the
         * tile slid out from under a parked camera and the cube's own black gap
         * walked into frame — and by a different amount on every run, which is
         * what gave it away: a framing fault that is not reproducible is not a
         * framing fault, it is something still moving.
         *
         * It is also the right cinematic answer. A viewer who pressed one square
         * is looking at that square; having it drift is the visual equivalent of
         * the floor moving.
         */
        const inWorld = !!this.portal?.active

        if (!this.isDragging && !this.cfg.freeze && !inWorld) {
            // Tip from square-on-the-floor into a three-quarter view as it
            // lifts, so the resting frame reads as contact and the floating one
            // reads as a product shot.
            const target = MetallicCubeScene.REST_AX +
                (MetallicCubeScene.VIEW_AX - MetallicCubeScene.REST_AX) * ease
            this.ax += (target - this.ax) * Math.min(1, dt * 2.2)
            if (this.cfg.pathTrace) {
                // v2 has to come to REST for the accumulation to be worth
                // anything, so it eases to a designed pose instead of turning
                // for ever. This is the same three-quarter angle `freeze=1`
                // holds — the one every comparison sheet in this project was
                // shot at — so v1 and v2 stay directly comparable, and it
                // stops the object settling square-on to the camera, which is
                // the one angle that hides the whole shape.
                const restAy = 0.62 + THREE.MathUtils.degToRad((this.cfg.rotation?.y ?? 11) - 11)
                this.ay += (restAy - this.ay) * Math.min(1, dt * 1.6)
            }
            if (settled && !this.cfg.pathTrace) {
                const rot = this.cfg.rotation
                const k = 0.06
                this.ay += clampSpin(rot?.y) * k * dt * ease
                this.az += clampSpin(rot?.z) * k * dt * ease
            }
        }
        this.group.rotation.set(this.ax, this.ay, this.az)

        // Flowing surfaces. Offsetting a shared texture moves it on every face
        // that uses it, which is exactly what we want — one water, one flow.
        //
        // `freeze` has to stop this too, not just the rotation. It did not, and
        // that quietly invalidated every measurement taken from two frozen
        // frames: the water and lava were at different phases each time, so an
        // A/B of an anti-aliasing setting was really an A/B of where the ripples
        // had got to. A worst-pixel difference of 222 on a supposedly identical
        // pose is what gave it away.
        if (this.animated.length && !this.cfg.freeze && !this.tracing) {
            for (const a of this.animated) {
                for (const t of a.maps) {
                    t.offset.x = (t.offset.x + a.v[0] * dt) % 1
                    t.offset.y = (t.offset.y + a.v[1] * dt) % 1
                }
            }
        }

        if (settled && !this.cfg.pathTrace && this.cfg.scramble !== false && !this.cfg.freeze &&
            !this.portal?.active && !this.turn && !this.turnControls)
            this.pickMove()

        // The self-shadow direction is view-space, so it is stale the moment
        // anything moves. Refresh it immediately before the draw.
        this.updateSunUniform()

        // --- the hybrid -------------------------------------------------
        //
        // Quality and interactivity are scheduled, not traded. While anything
        // moves the raster pipeline runs untouched; the frame a viewer actually
        // stops on gets real light transport spent on it.
        //
        // Movement is detected from the POSE rather than from a list of things
        // that might have moved. An accumulation buffer is only valid while the
        // world is identical, and every bug of this kind comes from a motion
        // source nobody remembered to declare — an easing tail, a spring
        // settling, a texture still drifting. Comparing the pose cannot miss one.
        if (this.tracer) {
            const pose = [
                this.ax, this.ay, this.az,
                this.group.position.y,
                this.camera.position.z,
                this.isDragging ? 1 : 0,
                this.turn ? 1 : 0,
                // The intro is motion even when the numbers happen to match.
                this.age < REST_SECONDS + RISE_SECONDS + 0.2 ? this.age : 0,
            ]
            const moved =
                pose.length !== this.lastPose.length ||
                pose.some((v, k) => Math.abs(v - this.lastPose[k]) > 1e-7)
            this.lastPose = pose
            if (moved) this.tracer.invalidate()
            this.stillFrames = moved ? 0 : this.stillFrames + 1
            // Do NOT start tracing the instant a frame happens not to move.
            //
            // Animation frames run faster than a pointer reports, so during an
            // ordinary drag many frames see an unchanged pose. Treating each of
            // those as "at rest" kicked off a full rebuild — slice, bake,
            // merge, BVH — mid-drag. Measured: p95 frame time 3217 ms against
            // v1's 9.3 ms, with 60 of 123 frames below 30 fps. It read as the
            // whole page hanging, because it was.
            //
            // A third of a second of genuine stillness is well beyond any gap
            // between pointer samples and still feels immediate on release.
            this.tracing = this.stillFrames > REST_FRAMES_BEFORE_TRACE
        }

        // `?world=sand` walks in by itself once the intro has finished, so the
        // transition can be filmed without a pointer.
        if (this.cfg.world && !this.autoEntered && this.age > REST_SECONDS + RISE_SECONDS + 0.3) {
            this.autoEntered = true
            const named: Record<string, number> = { grass: 0, lava: 1, snow: 2, ice: 3, sand: 4, brick: 5 }
            const face = named[this.cfg.world]
            if (face !== undefined) this.enterWorldByFace(face, this.cfg.tile9 ?? 4)
        }

        // --- the trip into a face ---------------------------------------
        //
        // While diving, the CUBE still paints: the whole point is that the tile
        // stays on screen, filling more of it each frame, until it is all there
        // is. Only once the cut happens does the portal take the frame over.
        //
        // It also has to run before the tracer gets a look in. A path-traced
        // frame of a cube that is 2 cm from the lens is both wrong and slow, and
        // the pose is changing every frame anyway.
        if (this.portal?.active) {
            // How far down the page the reader is. The background parallaxes
            // against it — see Portal's "there" branch for why that is the whole
            // justification for rendering a background in 3D.
            /*
             * Only drive the scroll when the document ACTUALLY scrolls.
             *
             * Reading `window.scrollY` unconditionally means a page with no
             * overflow reports 0 every frame, which silently overwrites anything
             * set from outside — a harness, a demo, a scrollytelling library
             * driving it by hand. The parallax then measures as dead when it is
             * merely being reset sixty times a second, which is exactly how it
             * first measured: mean pixel difference 0.00 between the top and the
             * bottom of the page.
             */
            if (typeof window !== "undefined") {
                const range = document.documentElement.scrollHeight - window.innerHeight
                if (range > 8) this.portal.setScroll(window.scrollY / range)
            }
            const painted = this.portal.update(dt, Math.max(1, this.width) / Math.max(1, this.height))
            this.frames++
            if (typeof window !== "undefined") {
                ;(window as any).__frames = this.frames
                ;(window as any).__portal = this.portal
            }
            if (painted) return
            // Pull focus onto the tile as we fall toward it. See
            // `Portal.focusDistance` — without this the cut hands a lens-blurred
            // frame to a sharp one, and it measures as a texel-density error.
            const focus = this.portal.focusDistance()
            if (focus > 0) this.setFocus(focus)
            // still diving: fall through and let the cube draw itself
            if (this.composer) this.composer.render()
            else this.renderer.render(this.scene, this.camera)
            return
        }

        if (this.tracing && this.tracer) {
            // The fake contact blob is a stand-in for a shadow we could not
            // afford. Traced, the shadow is real, so the stand-in has to go or
            // it doubles up as a dark disc.
            if (this.contact) this.contact.visible = false
            if (!this.tracer.renderSample()) {
                if (this.contact) this.contact.visible = true
                if (this.composer) this.composer.render()
                else this.renderer.render(this.scene, this.camera)
            }
        } else {
            if (this.contact) this.contact.visible = true
            if (this.composer) this.composer.render()
            else this.renderer.render(this.scene, this.camera)
        }
        this.frames++
        if (typeof window !== "undefined") {
            const info = this.renderer.info
            const w = window as any
            w.__frames = this.frames
            // A handle on the built scene, for offline bakes. Occlusion is a
            // property of the GEOMETRY, so it can be computed once against the
            // real meshes rather than approximated at runtime.
            // The camera comes with it, because a measurement that samples a
            // FIXED screen rectangle stops being about the material the moment
            // the object turns — and turning is the thing under test. With the
            // camera here the harness can project a specific tile's own centre
            // and follow it.
            // Built ONCE, not per frame.
            //
            // These are harness handles and every one of them was being rebuilt
            // sixty times a second — an object literal, plus a `.map()` over the
            // face sets allocating a fresh array of six strings. Measured after
            // adding it: a single v2 drag frame of 1738 ms against a previous
            // worst of 19. Garbage in the render loop is not a small cost, and
            // it is invisible until something profiles the loop rather than the
            // renderer.
            //
            // `handlesDirty` is set by build(), which is the only thing that can
            // change what these point at.
            if (this.handlesDirty) {
                this.handlesDirty = false
                w.__cube = { scene: this.scene, cubies: this.cubies, group: this.group, camera: this.camera, pivot: this.pivot }
                w.__cubeScene = this
                w.__cfg = { world: this.cfg.world, faces: this.cfg.faceSets?.map((f) => f.slug) }
            }
            // the harness waits on this, so it never shoots mid-rise
            w.__settled = this.age > REST_SECONDS + RISE_SECONDS + 0.4
            w.__pt = this.tracer
                ? {
                      tracing: this.tracing,
                      preparing: this.tracer.preparing,
                      samples: this.tracer.samples,
                      converged: this.tracer.converged,
                  }
                : null
            // Geometry cost, measured rather than assumed. A sweep over
            // tessellation is meaningless without it: four identical frames
            // could mean the setting does nothing, or that it never arrived.
            w.__render = {
                triangles: info.render.triangles,
                calls: info.render.calls,
                programs: info.programs?.length ?? 0,
                textures: info.memory.textures,
                geometries: info.memory.geometries,
                segments: this.cfg.segments ?? ROUND_SEGMENTS,
            }
            info.reset()
        }
    }

    dispose() {
        this.disposed = true
        this.composer?.dispose()
        this.ground?.geometry.dispose()
        this.contact?.geometry.dispose()
        ;(this.contact?.material as THREE.Material | undefined)?.dispose()
        ;(this.ground?.material as THREE.Material | undefined)?.dispose()
        cancelAnimationFrame(this.frameId)
        this.turnControls?.stop()
        this.turnControls = null
        this.disposeEvents()
        this.clearCubies()
        this.atlas?.dispose()
        this.env?.dispose()
        this.faceMats.forEach((f) => f.dispose())
        this.faceMaterials?.forEach((m) => m.dispose())
        this.matcapMaterial.dispose()
        this.stickerMaterial.dispose()
        this.renderer.dispose()
        const el = this.renderer.domElement
        if (el.parentNode === this.container) this.container.removeChild(el)
    }
}

interface MetallicCubeProps {
    colorMode?: "metallic" | "custom" | "materials"
    colors?: string[]
    tint?: string
    cubeGrid?: number
    gap?: number
    rotation?: { x: number; y: number; z: number }
    transition?: Transition
    sizePercent?: number
    dragSensitivity?: number
    faceLabels?: string[]
    cameraDistance?: number
    keyOn?: number
    rimOn?: number
    kickOn?: number
    scramble?: boolean
    freeze?: boolean
    poseFace?: number
    /** Six material sets, live. Omitted, the ones saved in faceSets.json win. */
    faceSets?: FaceSet[]
    hdri?: string
    envIntensity?: number
    envRotation?: number
    ao?: string
    aa?: string
    dof?: string
    exposure?: number
    /** Specular AA strength. 0 disables it, for measurement. */
    specAA?: number
    wear?: number
    tile?: number
    lod?: number
    /** "flat" restores the solid backdrop, for comparison. */
    bg?: string
    bgBlur?: number
    bgIntensity?: number
    bloom?: number
    bloomThreshold?: number
    tonemap?: string
    /** How much of the chamfer the tile covers. Lower = tile reaches further. */
    bevel?: number
    /** v2: converge a path-traced frame once the object comes to rest. */
    pathTrace?: boolean
    ptBounces?: number
    ptSamples?: number
    ptScale?: number
    fillOn?: number
    bounceOn?: number
    aoRadius?: number
    aoScale?: number
    aoThickness?: number
    pixelRatio?: number
    pixelBudget?: number
    world?: string
    tile9?: number
    segments?: number
    disp?: number
    pom?: number
    style?: React.CSSProperties
}

export default function MetallicCube(props: MetallicCubeProps) {
    const {
        colorMode = DEFAULTS.colorMode,
        colors = ["#B71234", "#FF5800", "#FFFFFF", "#FFD500", "#009B48", "#0046AD"],
        tint = DEFAULTS.tint,
        cubeGrid = DEFAULTS.cubeGrid,
        gap = DEFAULTS.gap,
        rotation = { x: 0, y: 11, z: 0 },
        transition = {
            type: "spring",
            stiffness: 200,
            damping: 20,
            mass: 1,
        } as Transition,
        sizePercent = DEFAULTS.sizePercent,
        dragSensitivity = DEFAULTS.dragSensitivity,
        faceLabels,
        cameraDistance,
        keyOn,
        rimOn,
        kickOn,
        scramble,
        freeze,
        poseFace,
        faceSets,
        hdri,
        envIntensity,
        envRotation,
        ao,
        aa,
        dof,
        exposure,
        specAA,
        wear,
        tile,
        lod,
        bg,
        bgBlur,
        bgIntensity,
        bloom,
        bloomThreshold,
        tonemap,
        bevel,
        pathTrace,
        ptBounces,
        ptSamples,
        ptScale,
        fillOn,
        bounceOn,
        aoRadius,
        aoScale,
        aoThickness,
        segments,
        pixelRatio,
        pixelBudget,
        world,
        tile9,
        disp,
        pom,
        style,
    } = props

    const containerRef = useRef<HTMLDivElement | null>(null)
    const sceneRef = useRef<MetallicCubeScene | null>(null)

    const cfgRef = useRef<Config>(null as any)
    cfgRef.current = {
        colorMode,
        colors,
        tint,
        cubeGrid,
        gap,
        rotation,
        transition,
        sizePercent,
        dragSensitivity,
        faceLabels,
        cameraDistance,
        keyOn,
        rimOn,
        kickOn,
        scramble,
        freeze,
        poseFace,
        faceSets,
        hdri,
        envIntensity,
        envRotation,
        ao,
        aa,
        dof,
        exposure,
        specAA,
        wear,
        tile,
        lod,
        bg,
        bgBlur,
        bgIntensity,
        bloom,
        bloomThreshold,
        tonemap,
        bevel,
        pathTrace,
        ptBounces,
        ptSamples,
        ptScale,
        fillOn,
        bounceOn,
        aoRadius,
        aoScale,
        aoThickness,
        segments,
        pixelRatio,
        pixelBudget,
        world,
        tile9,
        disp,
        pom,
    }

    useEffect(() => {
        const container = containerRef.current
        if (!container) return

        let scene: MetallicCubeScene
        try {
            scene = new MetallicCubeScene(container, cfgRef.current)
        } catch {
            // No WebGL — render nothing rather than throwing.
            return
        }
        sceneRef.current = scene
        scene.setSize(container.clientWidth, container.clientHeight)
        scene.start()

        const ro = new ResizeObserver(() => {
            scene.setSize(container.clientWidth, container.clientHeight)
        })
        ro.observe(container)

        return () => {
            ro.disconnect()
            scene.dispose()
            sceneRef.current = null
        }
    }, [])

    useEffect(() => {
        sceneRef.current?.updateConfig(cfgRef.current)
    }, [
        colorMode,
        // Joined, not the array: an Array control hands back a fresh identity
        // every render, which would re-push config on every render.
        (colors || []).join(","),
        tint,
        cubeGrid,
        gap,
        rotation?.x,
        rotation?.y,
        rotation?.z,
        transition,
        sizePercent,
        dragSensitivity,
        (faceLabels || []).join(","),
        cameraDistance,
        keyOn,
        rimOn,
        kickOn,
        scramble,
        freeze,
        poseFace,
        faceSets,
        hdri,
        envIntensity,
        envRotation,
        ao,
        aa,
        dof,
        exposure,
        specAA,
        wear,
        tile,
        lod,
        bg,
        bgBlur,
        bgIntensity,
        bloom,
        bloomThreshold,
        tonemap,
        bevel,
        pathTrace,
        ptBounces,
        ptSamples,
        ptScale,
        fillOn,
        bounceOn,
        aoRadius,
        aoScale,
        aoThickness,
        segments,
        pixelRatio,
        pixelBudget,
        world,
        tile9,
        disp,
        pom,
    ])

    return (
        <div
            ref={containerRef}
            role="img"
            aria-label="Metallic Rubik's cube"
            style={{
                position: "relative",
                width: "100%",
                height: "100%",
                minWidth: 200,
                minHeight: 200,
                overflow: "hidden",
                ...style,
            }}
        />
    )
}

MetallicCube.displayName = "Metallic Cube"
