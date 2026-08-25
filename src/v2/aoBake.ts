import * as THREE from "three"
import { MeshBVH } from "three-mesh-bvh"

/**
 * Bake the occlusion BETWEEN cubelets into a texture.
 *
 * This is the one thing the path tracer computes that the raster build cannot,
 * and it is the one thing that is safely bakeable: an AO bake freezes GEOMETRY,
 * not lighting. Lights may still move, the environment may still be swapped,
 * materials may still be re-graded — none of that changes which directions a
 * point on a tile can see the sky in.
 *
 * Screen-space AO was measured and removed from v1 because it drew a hard black
 * band at every tile edge: a screen-space method cannot tell a 3 mm gap from a
 * silhouette. A ray can.
 *
 * One face is enough. The object is a cube, so every face sees the same
 * arrangement of neighbours, and all six share the whole-face UV layout — six
 * maps would be six times the payload for the same numbers.
 *
 * Run from `tools/bake-ao.mjs`; the result ships as a PNG and costs nothing at
 * runtime.
 */
export type AoBakeOpts = {
    size?: number
    rays?: number
    /** Which face's material group to rasterise. 2 is +y, the top. */
    face?: number
    /**
     * How far a ray looks, in world units. About a third of a cubelet: far
     * enough to catch the neighbour across a gap, short enough that the whole
     * face is not simply shadowed by the rest of the object.
     */
    radius?: number
}

export function bakeCubeAO(
    cubies: THREE.Mesh[],
    scene: THREE.Scene,
    opts: AoBakeOpts = {}
): { dataUrl: string; covered: number; triangles: number } | null {
    const SIZE = opts.size ?? 512
    const RAYS = opts.rays ?? 48
    const FACE = opts.face ?? 2
    const RADIUS = opts.radius ?? 0.28

    // --- every cubelet becomes an occluder, in its resting pose -------------
    scene.updateMatrixWorld(true)
    const chunks: Float32Array[] = []
    for (const mesh of cubies) {
        const src = mesh.geometry as THREE.BufferGeometry
        const g = src.index ? src.toNonIndexed() : src.clone()
        g.applyMatrix4(mesh.matrixWorld)
        chunks.push(g.getAttribute("position").array as Float32Array)
        g.dispose()
    }
    let total = 0
    for (const a of chunks) total += a.length
    const positions = new Float32Array(total)
    let at = 0
    for (const a of chunks) { positions.set(a, at); at += a.length }
    const occluders = new THREE.BufferGeometry()
    occluders.setAttribute("position", new THREE.BufferAttribute(positions, 3))
    const bvh = new MeshBVH(occluders)

    // --- rasterise the face into UV space -----------------------------------
    // Walked from the REAL triangles, so nothing here has to know how the UV
    // convention works — it is read off the geometry rather than assumed.
    const posBuf = new Float32Array(SIZE * SIZE * 3)
    const nrmBuf = new Float32Array(SIZE * SIZE * 3)
    const filled = new Uint8Array(SIZE * SIZE)

    const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3()
    const nA = new THREE.Vector3(), nB = new THREE.Vector3(), nC = new THREE.Vector3()

    for (const mesh of cubies) {
        const geo = mesh.geometry as THREE.BufferGeometry
        const pos = geo.getAttribute("position")
        const nrm = geo.getAttribute("normal")
        const uv = geo.getAttribute("uv")
        if (!uv) continue
        const idx = geo.index
        for (const grp of geo.groups) {
            if (grp.materialIndex !== FACE) continue
            for (let i = grp.start; i < grp.start + grp.count; i += 3) {
                const a = idx ? idx.getX(i) : i
                const b = idx ? idx.getX(i + 1) : i + 1
                const c = idx ? idx.getX(i + 2) : i + 2
                vA.fromBufferAttribute(pos, a).applyMatrix4(mesh.matrixWorld)
                vB.fromBufferAttribute(pos, b).applyMatrix4(mesh.matrixWorld)
                vC.fromBufferAttribute(pos, c).applyMatrix4(mesh.matrixWorld)
                nA.fromBufferAttribute(nrm, a)
                nB.fromBufferAttribute(nrm, b)
                nC.fromBufferAttribute(nrm, c)
                const ax = uv.getX(a), ay = uv.getY(a)
                const bx = uv.getX(b), by = uv.getY(b)
                const cx = uv.getX(c), cy = uv.getY(c)

                const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx) * SIZE) - 1)
                const maxX = Math.min(SIZE - 1, Math.ceil(Math.max(ax, bx, cx) * SIZE) + 1)
                const minY = Math.max(0, Math.floor(Math.min(ay, by, cy) * SIZE) - 1)
                const maxY = Math.min(SIZE - 1, Math.ceil(Math.max(ay, by, cy) * SIZE) + 1)
                const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
                if (Math.abs(den) < 1e-12) continue

                for (let y = minY; y <= maxY; y++) {
                    for (let x = minX; x <= maxX; x++) {
                        const px = (x + 0.5) / SIZE, py = (y + 0.5) / SIZE
                        let w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den
                        let w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den
                        let w2 = 1 - w0 - w1
                        // A small negative tolerance closes the seam between
                        // triangles, which would otherwise leave a line of
                        // unbaked texels straight down the middle of a tile.
                        if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue
                        w0 = Math.max(0, w0); w1 = Math.max(0, w1); w2 = Math.max(0, w2)
                        const s = w0 + w1 + w2
                        w0 /= s; w1 /= s; w2 /= s
                        const o = (y * SIZE + x) * 3
                        posBuf[o] = vA.x * w0 + vB.x * w1 + vC.x * w2
                        posBuf[o + 1] = vA.y * w0 + vB.y * w1 + vC.y * w2
                        posBuf[o + 2] = vA.z * w0 + vB.z * w1 + vC.z * w2
                        nrmBuf[o] = nA.x * w0 + nB.x * w1 + nC.x * w2
                        nrmBuf[o + 1] = nA.y * w0 + nB.y * w1 + nC.y * w2
                        nrmBuf[o + 2] = nA.z * w0 + nB.z * w1 + nC.z * w2
                        filled[y * SIZE + x] = 1
                    }
                }
            }
        }
    }
    let covered = 0
    for (let i = 0; i < filled.length; i++) covered += filled[i]
    if (covered === 0) return null

    // --- cast ---------------------------------------------------------------
    // A golden-ratio spiral over the cosine-weighted hemisphere. Fixed, not
    // random: a bake that changes between runs cannot be compared against
    // itself, and this one has to be diffed against the traced frame.
    const dirs: [number, number, number][] = []
    for (let i = 0; i < RAYS; i++) {
        const r1 = (i + 0.5) / RAYS
        const r2 = (i * 0.618033988749895) % 1
        const r = Math.sqrt(r1)
        const phi = 2 * Math.PI * r2
        dirs.push([r * Math.cos(phi), Math.sqrt(Math.max(0, 1 - r1)), r * Math.sin(phi)])
    }

    const ray = new THREE.Ray()
    const out = new Uint8ClampedArray(SIZE * SIZE * 4)
    const n = new THREE.Vector3(), t = new THREE.Vector3(), bt = new THREE.Vector3(), o = new THREE.Vector3()
    const up = new THREE.Vector3(0, 1, 0), alt = new THREE.Vector3(1, 0, 0)
    const EPS = 0.004

    for (let i = 0; i < SIZE * SIZE; i++) {
        const p = i * 3
        if (!filled[i]) {
            // Unbaked texels must read as FULLY OPEN. Left at zero they are
            // fully occluded, and an aoMap multiplies — so every gap in the
            // bake would render as a black bar.
            out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = 255
            out[i * 4 + 3] = 255
            continue
        }
        n.set(nrmBuf[p], nrmBuf[p + 1], nrmBuf[p + 2]).normalize()
        t.copy(Math.abs(n.y) > 0.99 ? alt : up).cross(n).normalize()
        bt.copy(n).cross(t)
        o.set(posBuf[p], posBuf[p + 1], posBuf[p + 2]).addScaledVector(n, EPS)
        let hits = 0
        for (const d of dirs) {
            ray.origin.copy(o)
            ray.direction
                .set(
                    t.x * d[0] + n.x * d[1] + bt.x * d[2],
                    t.y * d[0] + n.y * d[1] + bt.y * d[2],
                    t.z * d[0] + n.z * d[1] + bt.z * d[2]
                )
                .normalize()
            const hit = bvh.raycastFirst(ray, THREE.DoubleSide)
            if (hit && hit.distance <= RADIUS) hits++
        }
        const v = Math.round((1 - hits / dirs.length) * 255)
        out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v
        out[i * 4 + 3] = 255
    }

    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = SIZE
    canvas.getContext("2d")!.putImageData(new ImageData(out, SIZE, SIZE), 0, 0)
    return { dataUrl: canvas.toDataURL("image/png"), covered, triangles: positions.length / 9 }
}
