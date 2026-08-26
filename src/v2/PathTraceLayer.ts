import * as THREE from "three"
import { WebGLPathTracer } from "three-gpu-pathtracer"
import { GradeBaker } from "./bakeGrade"

/**
 * The idle half of the raster/trace hybrid.
 *
 * The handbook's claim is that you do not choose between quality and
 * interactivity, you SCHEDULE them: nobody judges image quality while they are
 * dragging, so the frame that actually gets judged is the one they stopped on.
 * That is the only frame worth spending real light transport on.
 *
 * So: while anything moves, the existing raster pipeline runs untouched. The
 * moment everything comes to rest, this takes over and accumulates path-traced
 * samples into the same canvas until the image stops changing. Touch it again
 * and it drops back to raster instantly.
 *
 * What this buys that the raster path could not:
 *
 * - Occlusion between cubelets that is TRACED rather than guessed. Screen-space
 *   AO was measured and removed from v1 because it drew a hard black band at
 *   every tile edge — a screen-space method cannot tell a 3 mm gap from a
 *   silhouette. A ray either reaches the sky or it does not.
 * - A real contact shadow, so the fake blob under the object can be switched
 *   off entirely.
 * - Indirect light. The handbook notes face-to-face bounce on a CONVEX object
 *   is worth nothing, and that is right — but object-to-floor is not, and that
 *   is the bounce a hemisphere light was standing in for.
 *
 * What it cannot do: the tracer reads `map`, `normalMap`, `roughnessMap`,
 * `metalnessMap`, clearcoat and sheen out of each material into its own texture
 * and traces with its own shader. It never sees `onBeforeCompile`, so the
 * parallax march does not exist in a traced frame. That trade is measured in
 * NOTES rather than assumed.
 */
/**
 * One material per mesh, because the tracer cannot read anything else.
 *
 * This scene draws each cubelet as ONE mesh carrying seven materials split by
 * geometry groups — six worlds plus the dark body. The path tracer merges the
 * whole scene into a single buffer and writes the material id as a PER-VERTEX
 * attribute, and measured on this scene that merge collapsed every
 * multi-material mesh down to one material: 28 groups for 28 objects, with the
 * vertex histogram showing four whole cubelets sharing each id. On screen that
 * was a different world on every cubelet and a grass-green floor, because even
 * the ground plane had been handed a face material.
 *
 * Promoting each group to its own mesh costs no draw calls — a geometry group
 * was already a draw call — and the result is only ever fed to the BVH.
 */
function sliceGroup(geo: THREE.BufferGeometry, start: number, count: number) {
    const out = new THREE.BufferGeometry()
    for (const name of ["position", "normal", "uv"]) {
        const attr = geo.getAttribute(name) as THREE.BufferAttribute | undefined
        if (!attr) continue
        const n = attr.itemSize
        const src = attr.array as Float32Array
        out.setAttribute(name, new THREE.BufferAttribute(src.slice(start * n, (start + count) * n), n))
    }
    out.userData.sliced = true
    return out
}

/**
 * How many frames to wait for the driver to admit the shader is ready before
 * giving up on being asked nicely.
 *
 * `KHR_parallel_shader_compile` is present on this machine and simply never
 * reports completion — three's own `compileAsync` polls the same
 * `COMPLETION_STATUS_KHR` and its promise never settles either, which is why
 * the tracer rendered nothing at all until this was found. Waiting forever on a
 * signal that does not come is worse than a bounded wait, so after roughly four
 * seconds the gate is forced.
 *
 * Forcing it means the next `update()` compiles synchronously: measured 35.2 s
 * on a cold ANGLE profile and 0 ms once its on-disk program cache is warm. So
 * it is a once-per-machine cost, and the frame of notice before it lets the
 * readout say so.
 */
const COMPILE_GRACE_FRAMES = 240

/**
 * How many pixels a single traced pass may cover.
 *
 * Path tracing cost is per PIXEL, not per triangle — the same reason the raster
 * build caps its pixel ratio at 1.75 rather than 2. `renderScale` was left at 1,
 * which is fine at 900x820 in a harness and ruinous on a full-window canvas: at
 * 2560x1440 that is 3.7M pixels a pass, every frame, at 100% GPU.
 *
 * Budgeting pixels instead of fixing a scale means the cost is the same on a
 * laptop and on a large monitor, and only the sharpness of the accumulating
 * frame changes. 1.2M is roughly a 1280x940 trace, upscaled to fit.
 */
const TRACE_PIXEL_BUDGET = 1_200_000

/**
 * How long to wait for a GPU fence before issuing the next tile anyway.
 *
 * The fence below is the real gate, and this is what stops it becoming another
 * signal that never comes. This project has already been bitten once by exactly
 * that: `KHR_parallel_shader_compile` is present on this machine and simply
 * never reports completion, so a wait with no bound rendered nothing, for ever,
 * in silence. Any driver signal gets a bounded wait now, on principle.
 *
 * 16 ms is one frame at 60 Hz, so if the fence never signals the behaviour
 * degrades to exactly the fixed rate limit it replaced — never to a stall.
 */
const TILE_FENCE_TIMEOUT_MS = 1000 / 60

export type TraceOpts = {
    /** Bounces of indirect light. 3 is enough for floor bounce; 5+ is for interiors. */
    bounces?: number
    /** Fraction of canvas resolution to trace at. 0 derives it from a pixel budget. */
    renderScale?: number
    /** Stop accumulating here — past convergence it is just heat. */
    maxSamples?: number
    /** Blur very tight highlights slightly; the single biggest noise lever. */
    filterGlossyFactor?: number
}

export class PathTraceLayer {
    private tracer: WebGLPathTracer | null = null
    private built = false
    private building = false
    /** Set whenever the world changed under us, so the accumulation is void. */
    private stale = true
    readonly opts: Required<TraceOpts>

    constructor(
        private renderer: THREE.WebGLRenderer,
        private scene: THREE.Scene,
        private camera: THREE.Camera,
        opts: TraceOpts = {}
    ) {
        this.opts = {
            bounces: opts.bounces ?? 3,
            renderScale: opts.renderScale ?? 0,
            maxSamples: opts.maxSamples ?? 240,
            filterGlossyFactor: opts.filterGlossyFactor ?? 0.25,
        }
    }

    get samples() {
        return this.tracer && this.built ? Math.floor(this.tracer.samples) : 0
    }

    get converged() {
        return this.samples >= this.opts.maxSamples
    }

    get ready() {
        return this.built
    }

    /** Anything moved: the samples so far describe a world that no longer exists. */
    invalidate() {
        this.stale = true
    }

    /**
     * Build, or rebuild, the acceleration structure and material tables.
     *
     * This is the expensive call — it walks the scene, bakes every material
     * into a data texture and builds a BVH — so it happens once when the object
     * comes to rest, never per frame.
     */
    private build() {
        if (this.building) return
        this.building = true
        try {
            if (!this.tracer) {
                const t = new WebGLPathTracer(this.renderer)
                t.bounces = this.opts.bounces
                t.renderScale = this.scaleForCanvas()
                t.filterGlossyFactor = this.opts.filterGlossyFactor
                // Sample the environment AND the analytic lights as explicit
                // light sources rather than hoping rays wander into them. With
                // five small area lights, hoping is thousands of samples slower.
                t.multipleImportanceSampling = true
                // Show the traced frame as soon as there is anything to show,
                // rather than holding a blank canvas while it converges.
                t.renderDelay = 0
                t.minSamples = 1
                this.tracer = t
            }
            // One material per mesh, world transforms baked, and the raw
            // equirect for the environment. See buildTraceScene.
            const traced = this.buildTraceScene()
            // The acceleration structure is built SYNCHRONOUSLY, on purpose.
            //
            // This blocked for 3.6 s and was moved to a ParallelMeshBVHWorker,
            // which fixed it in dev and broke the self-contained build — a
            // single file has nowhere to fetch a worker script FROM, so it 404s
            // and the page silently never traces. Falling back is not possible
            // either: the worker transfers the geometry buffers, so by the time
            // it fails they are detached.
            //
            // The worker turned out to be treating the symptom. The real cost
            // was handing the tracer freshly cloned materials each rebuild,
            // which changed every uuid and made it re-pack all 30 maps. Caching
            // those clones took the synchronous rebuild to a measured 205 ms
            // worst case against v1's 120 ms — close enough that a worker buys
            // nothing and costs a code path that only works in one of the two
            // builds.
            this.tracer.setScene(traced, this.camera)
            this.disposeTraceScene()
            this.traced = traced
            this.built = true
            this.stale = false
            // A handle for the harness. The accumulation is invisible from
            // outside otherwise, and 'samples stayed at 0' is not a
            // diagnosis of anything on its own.
            if (typeof window !== "undefined") (window as any).__tracer = this.tracer
        } finally {
            this.building = false
        }
    }

    /**
     * Draw one accumulated frame. Returns false if the caller should raster
     * this frame instead — i.e. the tracer has nothing to show yet.
     */
    renderSample(): boolean {
        if (this.stale || !this.built) {
            this.build()
            // The first frame after a rebuild has zero samples; rastering it
            // would flash. Trace it immediately instead.
        }
        if (!this.tracer || !this.built) return false
        // Still compiling: say so, and let the caller raster this frame. This
        // is the difference between a 35 s freeze and an invisible delay.
        if (!this.pollCompile()) return false
        // Converged: keep presenting the accumulated buffer but stop TRACING
        // into it. Without this the GPU stays pinned at 100% forever on an
        // image that is no longer changing, and the next drag has to queue
        // behind all of it — which is what "it lags" actually was.
        //
        // The same pause also RATE-LIMITS the tiles. One `renderSample()` is
        // one tile of a 3x3 sample, issued once per animation frame — so the
        // page issues tiles at the display's refresh rate while the GPU retires
        // them at whatever they actually cost. Those two numbers are unrelated,
        // and when the first is larger the difference piles up in the driver
        // queue. Grabbing the object then waits for that whole backlog to drain
        // before the first raster frame can present: measured 8 frames of
        // 33-55 ms on a harness running rAF at ~178 fps, against ZERO on the
        // same build once it had converged and stopped issuing.
        //
        // It is not a headless artifact — a 144 or 240 Hz monitor is the same
        // machine issuing three or four tiles for every one it can retire.
        //
        // A fixed cap fixes it and throws away throughput on any machine faster
        // than the cap. The GPU already knows the right rate, so ask it: issue
        // the next tile only once a fence placed after the last one has
        // signalled. Issue rate then TRACKS retire rate exactly, with no
        // backlog and no arbitrary number.
        const t = this.tracer as unknown as { pausePathTracing: boolean }
        const due = this.tileRetired()
        t.pausePathTracing = this.converged || !due
        this.tracer.renderSample()
        if (due && !this.converged) this.fence()
        return true
    }

    private sync: WebGLSync | null = null
    private fenceAt = 0
    /** True when the GPU has finished the last tile — or waited long enough. */
    private tileRetired(): boolean {
        const gl = this.renderer.getContext() as WebGL2RenderingContext
        if (!this.sync) return true
        const r = gl.clientWaitSync(this.sync, 0, 0)
        const done = r === gl.ALREADY_SIGNALED || r === gl.CONDITION_SATISFIED
        // A driver that never answers must not stop the image converging, so
        // the wait is bounded and then forced. See TILE_FENCE_TIMEOUT_MS.
        if (!done && performance.now() - this.fenceAt < TILE_FENCE_TIMEOUT_MS) return false
        gl.deleteSync(this.sync)
        this.sync = null
        return true
    }

    private fence() {
        const gl = this.renderer.getContext() as WebGL2RenderingContext
        if (typeof gl.fenceSync !== "function") return
        this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        this.fenceAt = performance.now()
        // Without a flush the fence can sit unsubmitted, and a poll for it then
        // reports "not done" for ever regardless of what the GPU is doing.
        gl.flush()
    }

    /**
     * Wait for the tracer's shader WITHOUT blocking, and without trusting a
     * promise that never settles.
     *
     * `PathTracingRenderer.update()` refuses to run while `isCompiling`, which
     * is driven by `renderer.compileAsync()`. On this machine (ANGLE / D3D11,
     * Radeon RX 6650 XT) that promise never resolves: measured zero
     * recompilation events with `isCompiling === true` still set after 20 s, no
     * shader error, and `KHR_parallel_shader_compile` present. Left alone the
     * tracer renders nothing at all, forever, in silence.
     *
     * Clearing the gate immediately is the obvious fix and it is the wrong one:
     * the first `update()` then compiles synchronously and blocks the page for
     * a measured **35.2 s** on a cold GPU profile. What proved the better route
     * was leaving the gate alone for 75 s and then clearing it — the first
     * `update()` took **1 ms**, so the driver HAD finished all along and only
     * the completion reporting was broken.
     *
     * So ask the driver directly. While it is still working the page keeps
     * rastering at full rate and the delay is invisible; the moment the program
     * is ready, tracing begins. With ANGLE's on-disk program cache warm this
     * returns true on the first poll.
     */
    private compileReady = false
    private compilePolls = 0
    /** True while the shader is being waited on, for the readout. */
    preparing = false

    private pollCompile(): boolean {
        if (this.compileReady) return true
        const inner = (this.tracer as unknown as { _pathTracer?: { material?: THREE.Material } })?._pathTracer
        const material = inner?.material
        if (!material) return false

        const gl = this.renderer.getContext() as WebGL2RenderingContext
        const ext = gl.getExtension("KHR_parallel_shader_compile") as { COMPLETION_STATUS_KHR: number } | null
        const props = (this.renderer as unknown as {
            properties: { get(m: THREE.Material): { currentProgram?: { program?: WebGLProgram } } }
        }).properties.get(material)
        const program = props?.currentProgram?.program
        let done = false
        if (program && ext) {
            try { done = Boolean(gl.getProgramParameter(program, ext.COMPLETION_STATUS_KHR)) } catch { done = false }
        }

        this.compilePolls++
        if (!done) {
            // The driver is entitled to take its time, but this one never
            // answers at all, so the wait cannot be open-ended. One frame of
            // notice first, so the readout can paint "preparing" BEFORE the
            // main thread stops — otherwise the page freezes with no
            // explanation of why.
            if (this.compilePolls < COMPILE_GRACE_FRAMES) return false
            if (!this.preparing) { this.preparing = true; return false }
        }

        const gate = inner as unknown as {
            compileMaterial?: () => Promise<unknown>
            _compilePromise?: unknown
        }
        gate.compileMaterial = () => Promise.resolve()
        gate._compilePromise = null
        this.compileReady = true
        this.preparing = false
        return true
    }

    private baker: GradeBaker | null = null

    /**
     * Trace at whatever scale keeps one pass inside the pixel budget. An
     * explicit `renderScale` option still wins, for sweeping it.
     */
    private scaleForCanvas() {
        if (this.opts.renderScale > 0) return this.opts.renderScale
        const size = new THREE.Vector2()
        this.renderer.getDrawingBufferSize(size)
        const px = Math.max(1, size.x * size.y)
        return Math.min(1, Math.max(0.35, Math.sqrt(TRACE_PIXEL_BUDGET / px)))
    }

    /**
     * Sliced geometry, kept between rebuilds.
     *
     * Turning the object changes transforms, not topology, so re-slicing 26
     * cubelets on every release is pure waste — and it lands exactly when the
     * user has just let go and is most likely to grab it again.
     */
    private slices = new Map<string, THREE.BufferGeometry>()

    /** The throwaway scene handed to the BVH, kept only so it can be freed. */
    private traced: THREE.Scene | null = null

    /**
     * Flatten the live scene into something the tracer reads correctly: one
     * material per mesh, world transforms baked, and the ORIGINAL
     * equirectangular environment rather than the PMREM result.
     *
     * PMREM output is a packed, prefiltered atlas built for a raster lookup.
     * Handing it over throws inside `updateEnvironment` rather than degrading,
     * because there is no `.image.data` to build an importance-sampling
     * distribution from. The raw texture is kept alive on the PMREM result's
     * `userData` at build time for exactly this.
     */
    private buildTraceScene(): THREE.Scene {
        const out = new THREE.Scene()
        const env = this.scene.environment as THREE.Texture | null
        out.environment = (env?.userData?.equirect as THREE.Texture | undefined) ?? env
        out.environmentIntensity = this.scene.environmentIntensity
        out.environmentRotation.copy(this.scene.environmentRotation)
        // The backdrop is part of the look, not scenery: v1 deliberately sits it
        // at 2% intensity so the object is the only bright thing in frame.
        // Leaving it null here made the tracer draw no background at all.
        out.background = this.scene.background
        out.backgroundBlurriness = this.scene.backgroundBlurriness
        out.backgroundIntensity = this.scene.backgroundIntensity
        out.backgroundRotation.copy(this.scene.backgroundRotation)

        this.baker ??= new GradeBaker(this.renderer)
        const baker = this.baker
        const grade = (m: THREE.Material, id: string) => baker.graded(m, id)

        this.scene.updateMatrixWorld(true)
        this.scene.traverse((o) => {
            if (!o.visible) return
            const mesh = o as THREE.Mesh
            if ((mesh as unknown as { isMesh?: boolean }).isMesh) {
                const geo = mesh.geometry as THREE.BufferGeometry
                const mats = mesh.material
                const put = (g: THREE.BufferGeometry, m: THREE.Material) => {
                    const part = new THREE.Mesh(g, m)
                    part.matrixAutoUpdate = false
                    part.matrix.copy(mesh.matrixWorld)
                    part.castShadow = mesh.castShadow
                    part.receiveShadow = mesh.receiveShadow
                    out.add(part)
                }
                if (Array.isArray(mats) && geo.groups.length > 0 && !geo.index) {
                    for (const g of geo.groups) {
                        const idx = g.materialIndex ?? 0
                        const m = mats[idx]
                        if (!m) continue
                        const key = `${mesh.uuid}|${g.start}|${g.count}`
                        let part = this.slices.get(key)
                        if (!part) {
                            part = sliceGroup(geo, g.start, g.count)
                            this.slices.set(key, part)
                        }
                        put(part, grade(m, `f${idx}`))
                    }
                } else {
                    const m = (Array.isArray(mats) ? mats[0] : mats) as THREE.Material
                    put(geo, grade(m, m.uuid))
                }
                return
            }
            const light = o as THREE.Light
            if ((light as unknown as { isLight?: boolean }).isLight) {
                // A hemisphere light has no path-traced equivalent and needs
                // none: it was standing in for floor bounce, which the tracer
                // now computes for real.
                if ((light as unknown as { isHemisphereLight?: boolean }).isHemisphereLight) return
                const clone = light.clone()
                o.matrixWorld.decompose(clone.position, clone.quaternion, clone.scale)
                out.add(clone)
            }
        })
        return out
    }

    /**
     * Drop the previous trace scene. The sliced geometries deliberately survive
     * — they are cached in `slices` and reused by the next rebuild.
     */
    private disposeTraceScene() {
        this.traced = null
    }

    dispose() {
        for (const g of this.slices.values()) g.dispose()
        this.slices.clear()
        this.baker?.dispose()
        this.baker = null
        this.tracer?.dispose()
        this.tracer = null
        this.built = false
    }
}
