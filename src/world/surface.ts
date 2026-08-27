import * as THREE from "three"

/**
 * The surface a material world is made of.
 *
 * A plane, near enough flat, facing the camera at the cut and running out past
 * the edges of frame. It is the tile continued — so it is deliberately NOT a
 * landscape, and there is nothing here that knows what material it will wear.
 *
 * ## Why it rolls slightly rather than being dead flat
 *
 * A mathematically flat plane lit by a directional key has exactly one shading
 * value across its whole width, so all its apparent depth has to come from the
 * normal map. That reads as a photograph pinned to a board. A metre or so of
 * roll over the span gives the light something to graze across, so the surface
 * has form at a scale ABOVE the texture as well as below it — and form at two
 * scales is most of what separates a surface from an image of one.
 *
 * The roll is kept far away from the arrival point on purpose. At the cut the
 * camera looks straight at the surface and the tile it is matching is exactly
 * perpendicular to the view; ground with a slope under it has a tilted normal,
 * and every lighting term moves with it. So the centre is held flat and the
 * roll fades in with distance — the same shape of solution the desert's pan
 * had, for the same reason, and the only part of the desert worth keeping.
 */

/** Metres across. Large enough that the edge is never in frame. */
export const SURFACE_SPAN = 60

/** Metres of roll, peak to peak, at full strength. */
const ROLL_HEIGHT = 0.55
/** Metres per roll wavelength. Deliberately far above any texture repeat. */
const ROLL_SCALE = 11
/** Radius held perfectly flat, so the cut cannot be tilted. */
const FLAT_RADIUS = 1.6
/** Distance over which the roll fades in beyond that. */
const FLAT_FADE = 5

const smoothstep = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
}

/** Deterministic, so a world is the same world on every visit. */
function seeded(seed: number): () => number {
    let s = seed >>> 0
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0
        return s / 4294967296
    }
}

/** Small gradient noise, written out rather than pulled in as a dependency. */
function makeNoise(seed: number) {
    const rnd = seeded(seed)
    const perm = new Uint8Array(512)
    const p = new Uint8Array(256)
    for (let i = 0; i < 256; i++) p[i] = i
    for (let i = 255; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1))
        const t = p[i]; p[i] = p[j]; p[j] = t
    }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255]
    const grad = (hash: number, x: number, y: number) => {
        const h = hash & 7
        const u = h < 4 ? x : y
        const v = h < 4 ? y : x
        return ((h & 1) ? -u : u) + ((h & 2) ? -2 * v : 2 * v)
    }
    // Quintic fade: first AND second derivatives vanish at the ends, so cells
    // meet without the faint grid a cubic fade leaves under a grazing light.
    const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
    const lerp = (a: number, b: number, t: number) => a + t * (b - a)
    return (x: number, y: number): number => {
        const xi = Math.floor(x) & 255
        const yi = Math.floor(y) & 255
        const xf = x - Math.floor(x)
        const yf = y - Math.floor(y)
        const u = fade(xf)
        const v = fade(yf)
        const aa = perm[perm[xi] + yi]
        const ab = perm[perm[xi] + yi + 1]
        const ba = perm[perm[xi + 1] + yi]
        const bb = perm[perm[xi + 1] + yi + 1]
        const x1 = lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u)
        const x2 = lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u)
        return lerp(x1, x2, v) * 0.5
    }
}
const noise2D = makeNoise(20260826)

/**
 * Height of the surface at a point on it, in metres.
 *
 * `u`/`v` are metres across the surface, with the arrival at the origin.
 */
export function surfaceHeight(u: number, v: number): number {
    const open = smoothstep(FLAT_RADIUS, FLAT_RADIUS + FLAT_FADE, Math.hypot(u, v))
    let h = noise2D(u / ROLL_SCALE, v / ROLL_SCALE) * ROLL_HEIGHT
    h += noise2D(u / (ROLL_SCALE * 0.37) + 31, v / (ROLL_SCALE * 0.37) - 17) * ROLL_HEIGHT * 0.3
    return h * open
}

/**
 * The plane, displaced by that height and UV'd in METRES.
 *
 * UVs are metres divided by the material's own repeat size, so the caller hands
 * in one number — how many metres one texture repeat covers — and the surface
 * is correctly scaled for any material without knowing which one it is.
 *
 * `uvOrigin` offsets those UVs so the arrival point lands on exactly the patch
 * the tile was showing. Two patches of one material match on every statistic and
 * still visibly fail to line up; the same patch is not a closer match, it is the
 * same image.
 *
 * Resolution is graded toward the centre for the reason the desert learned the
 * hard way: at the cut the camera sees under a metre of surface, and a uniform
 * grid at this span would put that entire view inside one quad, throwing away
 * all the geometric relief the tile is being matched against.
 */
export function buildSurface(
    repeatMetres: number,
    uvOrigin: THREE.Vector2,
    uSign: number,
    vSign: number
): THREE.BufferGeometry {
    const SEG = 320
    const geo = new THREE.PlaneGeometry(SURFACE_SPAN, SURFACE_SPAN, SEG, SEG)
    const pos = geo.attributes.position as THREE.BufferAttribute
    const half = SURFACE_SPAN / 2

    for (let i = 0; i < pos.count; i++) {
        // |t|^1.6 keeps the sign and concentrates rows near the origin without
        // folding any over.
        const px = Math.sign(pos.getX(i)) * Math.pow(Math.abs(pos.getX(i)) / half, 1.6) * half
        const py = Math.sign(pos.getY(i)) * Math.pow(Math.abs(pos.getY(i)) / half, 1.6) * half
        pos.setX(i, px)
        pos.setY(i, py)
        pos.setZ(i, surfaceHeight(px, py))
    }
    pos.needsUpdate = true
    geo.computeVertexNormals()

    // UVs follow POSITION, not the plane's parameter space. After the squashing
    // above, parameter space is no longer uniform, and a uv straight off the
    // plane would stretch the material exactly where the grid was compressed —
    // worst at the centre, which is the one place the cut is judged.
    const uv = geo.attributes.uv as THREE.BufferAttribute
    for (let i = 0; i < uv.count; i++) {
        uv.setXY(
            i,
            (uSign * pos.getX(i)) / repeatMetres + uvOrigin.x,
            (vSign * pos.getY(i)) / repeatMetres + uvOrigin.y
        )
    }
    uv.needsUpdate = true
    if (!geo.attributes.uv1) geo.setAttribute("uv1", geo.attributes.uv)
    return geo
}
