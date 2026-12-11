/**
 * The 101 solutions sign, wearing the cube's materials.
 *
 * This is the same FaceMaterial the cube uses — same POM march, same albedo
 * grading, same six face slots — pointed at a different object. The mapping
 * from the cube's six faces to a sign is direct and not a metaphor: the sign is
 * an extruded slab, so its triangles genuinely do face ±X, ±Y and ±Z, and
 * bucketing them by dominant normal lands the front plate on +Z, the back plate
 * on −Z, and the four extruded walls on ±X / ±Y. The picker needs no changes.
 *
 * Geometry comes from public/models/S101.glb — outlines traced off the source
 * render, `solutions` as true vector letterforms, standing upright on z = 0.
 */

import { useEffect, useRef } from "react"
import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js"
import { FaceMaterial, FACE_AXIS } from "./MetalRubics"
import type { Env, FaceSet } from "../../types"

type AnimatedMaps = { maps: THREE.Texture[]; v: [number, number] }
type Tracer = import("../../v2/PathTraceLayer").PathTraceLayer

/**
 * `?pt=1` path-traces the sign instead of rasterising it.
 *
 * This is the honest answer to "why does the Blender render look nicer". Raster
 * transmission is a screen-space cheat: it grabs what was already drawn behind
 * the surface and refracts that, so light never actually travels THROUGH the
 * solid — no bending across two surfaces, no caustic on the floor, no colour
 * picked up from depth. Path tracing does all three, which is what Cycles was
 * doing. It costs seconds per frame instead of milliseconds, so it accumulates
 * while the camera is still and drops back to raster the moment you drag.
 */
const qs = (k: string) => new URLSearchParams(location.search).get(k) ?? undefined
const TRACE = new URLSearchParams(location.search).get("pt") === "1"

const SPIN = new URLSearchParams(location.search).get("spin") !== "0"

type Props = {
    sets: FaceSet[]
    env: Env
    /** Global tiling multiplier, same meaning as on the cube. */
    tile?: number
    /** Global parallax-depth multiplier. */
    pomScale?: number
    className?: string
}

/**
 * Bucket every triangle into the axis its normal points hardest along, rebuild
 * the index in that order, and lay six groups over it — so material[f] paints
 * the triangles facing axis f.
 *
 * No chamfer split here, unlike the cube. The sign's bevel is 0.012 units on a
 * 1.5-unit object: it is a highlight-catcher, not a surface anyone reads a
 * material off, so letting it fall in with whichever face wins is correct.
 */
/**
 * Which of the six picker slots each axis feeds, per part.
 *
 * The naive mapping — axis f to slot f — puts the numerals' front plate and the
 * wordmark's front plate on the same slot, so `solutions` can never differ from
 * `101`. On the real sign they always do. The back of an upright sign is never
 * seen, so its slot is free: the wordmark takes it, and the two parts split the
 * four wall slots between them. Six slots, six things you can actually see.
 */
/**
 * Two materials, not six.
 *
 * Six slots is a cube's idea of itself: six faces you look at one at a time, each
 * its own world. This object is two signs. `101` is one piece of material and
 * `solutions` is another, and every face of each belongs to the same lump — so
 * they get one slot each and the other four go unused.
 */
const SLOT: Record<string, number> = { numerals: 0, wordmark: 1 }

/**
 * Bucket triangles into picker slots AND replace the UVs with a world-space box
 * projection.
 *
 * The UVs that ship in the GLB are a Smart-UV atlas: every letter is its own
 * island packed into 0..1, so a letter 0.1 units wide and the numeral beside it
 * 1.0 units wide get comparable UV areas. A texture pack mapped through that is
 * magnified by a different, arbitrary factor on every piece — which reads as
 * "the material is zoomed in", because on the small pieces it is, by 10x.
 *
 * Box projection from world position fixes the cause rather than the symptom:
 * one world unit is one UV unit everywhere, on every part, so `repeat` finally
 * means a real size and a pack looks the same size on the `s` as on the `0`.
 * Non-indexed, because each triangle needs the UV of its own dominant axis and
 * vertices are shared between axes at every corner.
 */
function rebuild(geometry: THREE.BufferGeometry, slot: number, uvScale: number) {
    const normal = geometry.getAttribute("normal")
    const position = geometry.getAttribute("position")
    let index = geometry.getIndex()
    if (!index) {
        const seq = new Uint32Array(position.count)
        for (let i = 0; i < position.count; i++) seq[i] = i
        index = new THREE.BufferAttribute(seq, 1)
    }

    const tris = index.count / 3
    const order: Array<{ t: number; slot: number; axis: number }> = []
    for (let t = 0; t < tris; t++) {
        const a = index.getX(t * 3), b = index.getX(t * 3 + 1), c = index.getX(t * 3 + 2)
        const nx = (normal.getX(a) + normal.getX(b) + normal.getX(c)) / 3
        const ny = (normal.getY(a) + normal.getY(b) + normal.getY(c)) / 3
        const nz = (normal.getZ(a) + normal.getZ(b) + normal.getZ(c)) / 3
        let axis = 0, best = -Infinity
        for (let f = 0; f < 6; f++) {
            const ax = FACE_AXIS[f]
            const d = nx * ax[0] + ny * ax[1] + nz * ax[2]
            if (d > best) { best = d; axis = f }
        }
        order.push({ t, slot, axis })
    }
    order.sort((p, q) => p.slot - q.slot)

    const P = new Float32Array(tris * 9)
    const N = new Float32Array(tris * 9)
    const U = new Float32Array(tris * 6)
    const counts = [0, 0, 0, 0, 0, 0]
    order.forEach(({ t, slot, axis }, k) => {
        counts[slot]++
        for (let v = 0; v < 3; v++) {
            const i = index!.getX(t * 3 + v)
            const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
            P[k * 9 + v * 3] = x; P[k * 9 + v * 3 + 1] = y; P[k * 9 + v * 3 + 2] = z
            N[k * 9 + v * 3] = normal.getX(i)
            N[k * 9 + v * 3 + 1] = normal.getY(i)
            N[k * 9 + v * 3 + 2] = normal.getZ(i)
            // Box projection, and the axis pairing is chosen so the SECOND
            // coordinate is continuous around every vertical edge: the front
            // uses (x, y) and the ±X walls use (z, y), sharing y. The material
            // flows around the corner instead of restarting.
            //
            // Projecting everything from the front instead — which reads well on
            // the front — leaves the walls with a UV that does not change along
            // their depth. The POM tangent frame is built from screen-space UV
            // derivatives, so a constant UV makes it singular, and a singular
            // frame is what tore the silhouette into a jagged edge.
            const pair = axis < 2 ? [z, y] : axis < 4 ? [x, z] : [x, y]
            U[k * 6 + v * 2] = pair[0] / uvScale
            U[k * 6 + v * 2 + 1] = pair[1] / uvScale
        }
    })

    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(P, 3))
    g.setAttribute("normal", new THREE.BufferAttribute(N, 3))
    g.setAttribute("uv", new THREE.BufferAttribute(U, 2))
    let at = 0
    counts.forEach((n, slot) => { if (n) { g.addGroup(at * 3, n * 3, slot); at += n } })
    return { geometry: g, counts }
}

/**
 * World units per texture tile. Chosen by looking, not by arithmetic:
 * `shots/s101-uvscale.png` is the same pack at 1.0 / 0.5 / 0.30 / 0.18 / 0.10.
 *
 * The cube's rule — "1 = one continuous image across the face" — is wrong here.
 * A cube face is one flat square you read as a picture; this sign's wordmark
 * letters are 0.15 units tall, so at one tile per unit each letter shows a tenth
 * of the pack and reads as arbitrary stripes. At 0.10 a tile is about a letter
 * high and sand reads as sand, brick as brick.
 *
 * Parallax depth is in UV units, so it scales with this: halve UV_SCALE and the
 * relief gets half as deep in world terms. pomScale below is set against 0.10.
 */
const UV_SCALE = Number(new URLSearchParams(location.search).get("uvs") ?? 0.45)

export default function S101Sign({ sets, env, tile = 1, pomScale = 1, className }: Props) {
    const host = useRef<HTMLDivElement>(null)
    // Live handles, so a change of `sets` re-applies without rebuilding the scene.
    const live = useRef<{
        faces: FaceMaterial[]
        animated: AnimatedMaps[]
        apply: (s: FaceSet[]) => void
        setEnvIntensity: (n: number) => void
    } | null>(null)

    useEffect(() => {
        const mount = host.current
        if (!mount) return

        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" })
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
        renderer.toneMapping = THREE.ACESFilmicToneMapping
        renderer.toneMappingExposure = 1.0
        renderer.outputColorSpace = THREE.SRGBColorSpace
        mount.appendChild(renderer.domElement)
        renderer.domElement.style.width = "100%"
        renderer.domElement.style.height = "100%"
        renderer.domElement.style.display = "block"

        const scene = new THREE.Scene()
        // A studio, not a void.
        //
        // Glass is only ever a picture of its surroundings — transmission at 0.92
        // against a near-black background shows you black, which is why the ice
        // read as wet slate. It needs a bright surround and a floor to sit on,
        // exactly like the Cycles turntable this is meant to match.
        // `?studio=0` puts the page's own dark ground back.
        const STUDIO = new URLSearchParams(location.search).get("studio") !== "0"
        scene.background = new THREE.Color(STUDIO ? 0x9aa8b2 : 0x06090d)
        const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200)
        const orbit = new OrbitControls(camera, renderer.domElement)
        orbit.enableDamping = true
        orbit.dampingFactor = 0.06
        orbit.minDistance = 0.9
        orbit.maxDistance = 16

        // Environment. The HDRI is doing most of the work on a glassy surface —
        // it is the only thing in the scene carrying values above white.
        const pmrem = new THREE.PMREMGenerator(renderer)
        pmrem.compileEquirectangularShader()
        let envTex: THREE.Texture = paintedEnv()
        function paintedEnv(): THREE.Texture {
            const w = 1024, h = 512
            const c = document.createElement("canvas")
            c.width = w; c.height = h
            const g = c.getContext("2d")!
            const grad = g.createLinearGradient(0, 0, 0, h)
            grad.addColorStop(0.0, "#d3ecf8")
            grad.addColorStop(0.40, "#5f8296")
            grad.addColorStop(0.50, "#22323e")
            grad.addColorStop(1.0, "#070f15")
            g.fillStyle = grad
            g.fillRect(0, 0, w, h)
            g.fillStyle = "#ffffff"
            g.globalAlpha = 0.95
            g.fillRect(w * 0.10, h * 0.15, w * 0.32, h * 0.05)
            g.globalAlpha = 0.4
            g.fillRect(w * 0.63, h * 0.23, w * 0.16, h * 0.028)
            g.globalAlpha = 1
            const eq = new THREE.CanvasTexture(c)
            eq.mapping = THREE.EquirectangularReflectionMapping
            eq.colorSpace = THREE.SRGBColorSpace
            const t = pmrem.fromEquirectangular(eq).texture
            t.userData.equirect = eq
            return t
        }
        scene.environment = envTex

        const faces: FaceMaterial[] = []
        const animated: AnimatedMaps[] = []
        let sign: THREE.Object3D | null = null
        let disposed = false
        let extent: THREE.Vector3 | null = null

        /**
         * Fit the whole sign, not a sphere around it: this object is five times
         * wider than it is deep, so a bounding-sphere fit frames it for depth it
         * does not have and crops the ends. Re-run on every resize, because the
         * picker takes half the width away and the required distance doubles.
         */
        function frame() {
            if (!extent) return
            const vFov = (camera.fov * Math.PI) / 180
            const aspect = Math.max(camera.aspect, 0.1)
            const dH = extent.x / 2 / Math.tan(vFov / 2) / aspect
            const dV = extent.y / 2 / Math.tan(vFov / 2)
            // 1.06, not 1.32. A sign is the subject, not an object on a table: it should
            // reach the edges of whatever space it is given. The picker halves that
            // space, which is exactly when a generous margin turns into a small sign.
            const margin = Number(new URLSearchParams(location.search).get("fit") ?? 1.06)
            const dist = Math.max(dH, dV) * margin + extent.z
            const dir = camera.position.length() > 1e-6
                ? camera.position.clone().normalize()
                : new THREE.Vector3(0.30, 0.16, 0.94).normalize()
            camera.position.copy(dir.multiplyScalar(dist))
            orbit.update()
        }

        function applySets(next: FaceSet[]) {
            animated.length = 0
            next.forEach((s, i) => {
                const f = faces[i]
                if (!f) return
                f.apply(s, animated, 1, pomScale, undefined, undefined, tile)
                // FaceMaterial has no idea about volume absorption — it is a
                // raster material and raster cannot express it. Set it here so
                // the path tracer can, and so the raster view is unaffected.
                if (s.attenuationColor) {
                    f.mat.attenuationColor = new THREE.Color(s.attenuationColor)
                    f.mat.attenuationDistance = s.attenuationDistance ?? 1
                } else {
                    f.mat.attenuationDistance = Infinity
                }
            })
        }

        // Six materials, one per axis, built against whatever env we have now.
        function buildMaterials(e: THREE.Texture) {
            faces.length = 0
            for (let i = 0; i < 6; i++) faces.push(new FaceMaterial(e))
            applySets(sets)
        }
        buildMaterials(envTex)

        new GLTFLoader().load(
            "models/S101.glb",
            (gltf) => {
                if (disposed) return
                const slots: Record<string, number[]> = {}
                const meshes: THREE.Mesh[] = []
                gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh) })
                for (const m of meshes) {
                    const part = /word/i.test(m.name) ? "wordmark" : "numerals"
                    const built = rebuild(m.geometry, SLOT[part], UV_SCALE)
                    m.geometry.dispose()
                    m.geometry = built.geometry
                    const counts = built.counts
                    m.material = faces.map((f) => f.mat)
                    m.castShadow = true; m.receiveShadow = true
                    slots[part] = counts
                    console.info(`[S101] ${m.name} -> ${part}, triangles per slot 0..5:`, counts)
                }
                const box = new THREE.Box3().setFromObject(gltf.scene)
                gltf.scene.position.sub(box.getCenter(new THREE.Vector3()))
                scene.add(gltf.scene)
                sign = gltf.scene
                // Floor + key light. The floor is what tells you the sign is a
                // solid object rather than a decal: it catches a contact shadow
                // and hands bounce back up into the underside of the glass.
                if (STUDIO) {
                    const size = box.getSize(new THREE.Vector3())
                    const floor = new THREE.Mesh(
                        new THREE.PlaneGeometry(size.length() * 14, size.length() * 14),
                        new THREE.MeshStandardMaterial({ color: 0xb9c4cc, roughness: 0.62, metalness: 0 })
                    )
                    floor.rotation.x = -Math.PI / 2
                    floor.position.y = -size.y / 2
                    floor.receiveShadow = true
                    scene.add(floor)

                    const key = new THREE.DirectionalLight(0xffffff, 2.4)
                    key.position.set(-size.x * 1.1, size.y * 2.2, size.z * 9)
                    key.castShadow = true
                    key.shadow.mapSize.set(2048, 2048)
                    const r = size.length()
                    const cam = key.shadow.camera as THREE.OrthographicCamera
                    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r
                    cam.near = 0.1; cam.far = r * 20
                    key.shadow.bias = -0.0012
                    scene.add(key)
                    scene.add(new THREE.DirectionalLight(0xdceaf5, 0.7).translateX(size.x))
                    renderer.shadowMap.enabled = true
                    renderer.shadowMap.type = THREE.PCFSoftShadowMap
                }
                extent = box.getSize(new THREE.Vector3())
                orbit.target.set(0, 0, 0)
                frame()
                console.info("[S101] extent", extent.toArray().map((n) => +n.toFixed(3)))
                // Handle for tools/s101-check.mjs: a fixed bearing beats a
                // screenshot of wherever the orbit happened to be.
                ;(window as any).__s101 = {
                    slots,
                    /**
                     * The measured UV footprint a screen pixel covers, and what
                     * pomFade() does with it. This is the number that decides
                     * whether parallax runs at all, and it is invisible in a
                     * render — a faded-out march looks exactly like a flat one.
                     */
                    uvFootprint() {
                        const m = meshes.find((x) => /word/i.test(x.name)) ?? meshes[0]
                        const g = m.geometry
                        const pos = g.getAttribute("position"), uv = g.getAttribute("uv")
                        const idx = g.getIndex()!
                        let uvPerWorld = 0, n = 0
                        for (let t = 0; t < Math.min(idx.count / 3, 4000); t++) {
                            const a = idx.getX(t * 3), b = idx.getX(t * 3 + 1), c = idx.getX(t * 3 + 2)
                            const wa = Math.hypot(pos.getX(b) - pos.getX(a), pos.getY(b) - pos.getY(a), pos.getZ(b) - pos.getZ(a))
                            const ua = Math.hypot(uv.getX(b) - uv.getX(a), uv.getY(b) - uv.getY(a))
                            if (wa > 1e-6 && ua > 1e-9) { uvPerWorld += ua / wa; n++ }
                        }
                        uvPerWorld /= Math.max(n, 1)
                        // world units covered by one screen pixel at this camera
                        const dist = camera.position.length()
                        const vFov = (camera.fov * Math.PI) / 180
                        const worldPerPx = (2 * dist * Math.tan(vFov / 2)) / renderer.domElement.height
                        const repeat = sets[0]?.repeat ?? 1
                        const fp = uvPerWorld * worldPerPx * repeat * tile
                        const near = 0.03, far = 0.09
                        const x = Math.min(Math.max((fp - near) / (far - near), 0), 1)
                        return { fp, near, far, uvPerWorld, worldPerPx, fade: 1 - x * x * (3 - 2 * x) }
                    },
                    view(az: number, el: number) {
                        const d = camera.position.length()
                        camera.position.set(
                            Math.sin(az) * Math.cos(el) * d,
                            Math.sin(el) * d,
                            Math.cos(az) * Math.cos(el) * d
                        )
                        orbit.update()
                    },
                }
            },
            undefined,
            (err) => console.error("[S101] model failed:", err)
        )

        // Swap in a real HDRI once it lands; the painted env carries the frame
        // until then rather than showing a black object.
        if (env.hdri) {
            new RGBELoader().load(
                env.hdri,
                (tex) => {
                    if (disposed) return
                    tex.mapping = THREE.EquirectangularReflectionMapping
                    const t = pmrem.fromEquirectangular(tex).texture
                    t.userData.equirect = tex
                    envTex = t
                    scene.environment = t
                    for (const f of faces) {
                        f.mat.envMap = t
                        f.mat.needsUpdate = true
                    }
                },
                undefined,
                () => console.warn("[S101] HDRI missing, keeping the painted environment:", env.hdri)
            )
        }

        live.current = {
            faces,
            animated,
            apply: applySets,
            setEnvIntensity: (n) => { for (const f of faces) f.mat.envMapIntensity = n },
        }

        const ro = new ResizeObserver(() => {
            const w = mount.clientWidth || 1
            const h = mount.clientHeight || 1
            renderer.setSize(w, h, false)
            camera.aspect = w / h
            camera.updateProjectionMatrix()
            frame()
        })
        ro.observe(mount)

        let tracer: Tracer | null = null
        if (TRACE) {
            void import("../../v2/PathTraceLayer").then(({ PathTraceLayer }) => {
                if (disposed) return
                tracer = new PathTraceLayer(renderer, scene, camera, {
                    // 5 bounces stops the ray inside the glass: a look through
                    // `solutions` into the `0` and out the back is already four
                    // surfaces, and every one it cannot afford turns black.
                    bounces: Number(qs("ptb") ?? 12),
                    maxSamples: Number(qs("pts") ?? 900),
                    // The single biggest noise lever on a scene that is mostly
                    // tight specular: blurs very sharp highlights a little so
                    // they converge in seconds rather than minutes.
                    filterGlossyFactor: Number(qs("ptg") ?? 0.6),
                    renderScale: Number(qs("ptr") ?? 0.85),
                })
                ;(window as any).__s101pt = tracer
            })
        }
        // Any camera move voids the accumulation; there is no point averaging
        // samples of two different views together.
        orbit.addEventListener("change", () => tracer?.invalidate())

        let last = performance.now()
        renderer.setAnimationLoop((t) => {
            const dt = Math.min((t - last) / 1000, 0.1)
            last = t
            for (const a of animated) {
                for (const m of a.maps) {
                    m.offset.x = (m.offset.x + a.v[0] * dt) % 1
                    m.offset.y = (m.offset.y + a.v[1] * dt) % 1
                }
            }
            // Parallax only reads when the camera moves relative to the surface,
            // so the sign turns by default. `?spin=0` holds it still for judging
            // a material against a fixed pose.
            if (sign && SPIN) sign.rotation.y += dt * 0.18
            orbit.update()
            // renderSample() returns false until the BVH is built; raster covers
            // the gap so the sign is never a blank frame.
            if (!tracer || !tracer.renderSample()) renderer.render(scene, camera)
        })

        return () => {
            disposed = true
            live.current = null
            renderer.setAnimationLoop(null)
            tracer?.dispose()
            ro.disconnect()
            orbit.dispose()
            pmrem.dispose()
            renderer.dispose()
            mount.removeChild(renderer.domElement)
        }
        // Scene is built once; `sets` and intensity are pushed in below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    useEffect(() => { live.current?.apply(sets) }, [sets])
    useEffect(() => { live.current?.setEnvIntensity(env.intensity) }, [env.intensity])

    return <div ref={host} className={className} style={{ width: "100%", height: "100%" }} />
}
