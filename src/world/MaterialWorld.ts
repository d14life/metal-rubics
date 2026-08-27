import * as THREE from "three"
import { assetUrl, gradeAlbedo } from "../components/fx/MetalRubics"
import { buildBackdrop, deriveEnvironment, type MaterialFacts } from "./env"
import { buildSurface, surfaceHeight, SURFACE_SPAN } from "./surface"

/**
 * The world behind a tile — any tile.
 *
 * The cube is navigation. Six faces, six pages, and pressing a square lands you
 * on a page whose background IS that square's material, rendered in 3D so it has
 * real depth rather than being a picture of a surface.
 *
 * So what sits behind a tile is not a place. **It is the tile, continued.** That
 * one decision is what makes this general: there is nothing to author per
 * material, because the destination is defined entirely by the square you
 * pressed. It also makes the match cut correct by construction for all six
 * faces rather than only for the one the scene happened to be built around.
 *
 * This replaced a hand-built Sahara. The desert was a real place with dunes,
 * a vista search, a banded sky and a horizon fog, and every one of those was a
 * decision that only applied to sand — which is why five of the six squares
 * opened onto a dissolve instead of a cut. None of it survives. What does
 * survive is everything that was never about sand in the first place: the rig
 * clone, the light handover, the same-patch start, the focus pull and the
 * parallax footprint fade. Those were general all along and are untouched.
 *
 * Every number describing a material comes from its `pack.json`, which records
 * where each number came from. No number about a material is written here.
 */

/** A URL override, for the sweeps. Node-safe: there may be no `location`. */
function numParam(key: string, fallback: number) {
    if (typeof location === "undefined") return fallback
    const v = new URLSearchParams(location.search).get(key)
    return v === null || v === "" || Number.isNaN(Number(v)) ? fallback : Number(v)
}

/**
 * How the camera behaves once the cut has happened.
 *
 * All three are wanted, so it is a runtime switch rather than a constant: the
 * only way to choose between framings is to watch them.
 *
 *   hold   the surface fills the frame and stays. The join is then literally
 *          perfect, because nothing moves and nothing can therefore mismatch.
 *   back   pulls away so the surface reads as a wall standing in a space.
 *   in     keeps closing, so the relief goes large and abstract behind the text.
 */
export type CameraMode = "hold" | "back" | "in"
export const CAMERA_MODE = (() => {
    const v = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("cam")
    return (v === "back" || v === "in" || v === "hold" ? v : "hold") as CameraMode
})()

/**
 * Everything the cube lights itself with, handed over rather than described.
 *
 * The light OBJECTS, not a copy of their numbers. A second list of intensities
 * and colours would be a second definition of one rig, free to drift the moment
 * anyone touches `buildStudio` — and the whole point of this transition is that
 * the two sides cannot drift, because they are the same rig.
 */
export type CubeRig = {
    lights: THREE.Light[]
    /** The prefiltered probe, and the two scene-level knobs that aim it. */
    environment: THREE.Texture | null
    environmentIntensity: number
    environmentRotation: THREE.Euler
}

export class MaterialWorld {
    readonly scene = new THREE.Scene()
    readonly camera: THREE.PerspectiveCamera
    /** Whichever cloned light is the key, so the self-shadow can march at it. */
    sun: THREE.DirectionalLight | null = null
    /** Where that key points, in world space. */
    private sunDir = new THREE.Vector3(0.6, 0.7, 0.4).normalize()
    private rig: CubeRig | null
    /** The cloned rig, and the derived pair, each with its full strength. */
    private cloned: Array<{ light: THREE.Light; base: number }> = []
    private own: Array<{ light: THREE.Light; base: number }> = []
    private ownSun: THREE.DirectionalLight | null = null
    /** The key's direction at the cut, and the one it hands over to. */
    private matchedDir = new THREE.Vector3(0.6, 0.7, 0.4).normalize()
    private ownDir = new THREE.Vector3(0.6, 0.7, 0.4).normalize()
    private blend = 0
    private envBase = 1
    private skyUniforms: { uSun: { value: THREE.Vector3 } } | null = null
    private disposables: Array<{ dispose: () => void }> = []
    private ground!: THREE.Mesh
    private grade: Record<string, { value: unknown }> | null = null
    /** The environment computed from the material. See env.ts. */
    private env: import("./env").DerivedEnvironment

    constructor(
        private renderer: THREE.WebGLRenderer,
        aspect: number,
        vfov: number,
        /** The cube's own rig. Null falls back to the two hand-set lights. */
        rig: CubeRig | null = null,
        /**
         * The texture coordinate the tile was showing at its centre.
         *
         * The ground is offset so that the arrival point sits on exactly this
         * patch. Two different patches of a stochastic material match in every
         * statistic that can be computed — hue, saturation, contrast,
         * autocorrelation, energy in every spatial band — and still fail to
         * line up, because none of those measure WHERE the shapes are. Starting
         * on the same patch is not a closer match; it is the same image.
         */
        private uvOrigin: THREE.Vector2 | null = null,
        /** Which way this surface's V must run. See `faceUvFrame` on the cube. */
        private groundVSign: number = -1,
        /**
         * Everything known about the material, from its own pack.json.
         *
         * Passed in rather than looked up so this class never reads a file and
         * never has an opinion about any specific material. `repeatMetres` is
         * `pack.mm / 1000`, and `pack.mmSource` records whether that came from
         * ambientCG, from a category median, or from a judgement.
         */
        private facts: MaterialFacts = {
            slug: "acg-Ground054", repeatMetres: 0.35,
            albedo: new THREE.Color(0.55, 0.45, 0.30), tags: [], category: null,
        },
        /** The face's grade, straight off the cube's own face set. */
        private grade0: { rough: number; normal: number; pom?: number; sat: number; gain: number; contrast: number } = {
            rough: 0.66, normal: 2.8, pom: 0.24, sat: 1.3, gain: 1, contrast: 1,
        }
    ) {
        this.camera = new THREE.PerspectiveCamera(vfov, aspect, 0.02, SURFACE_SPAN * 8)
        this.rig = rig
        this.env = deriveEnvironment(facts)

        // The SAME environment the cube is lit by.
        //
        // Without this the desert had lights and nothing else, and a PBR
        // material with no environment loses its entire specular ambient — the
        // half of the response that is not the key light. Same maps, same grade,
        // same parallax, and it still read as a different substance, because
        // half of what makes a surface look like a surface was missing.
        //
        // A studio probe over a desert is not physically the right sky. It is
        // the right ANSWER, because the job of this scene at the instant of the
        // cut is to be indistinguishable from the tile, and it is already in
        // memory so it costs nothing. Its ROTATION is not set here: it depends
        // on the cut, and is applied with the rest of the rig in `placeRig`.
        if (rig?.environment) {
            this.scene.environment = rig.environment
            this.scene.environmentIntensity = rig.environmentIntensity
            this.envBase = rig.environmentIntensity
        }

        this.buildBackdropDome()
        this.buildSurfaceMesh()
        this.buildOwnLights(rig ? 0 : 1)

        /*
         * Aerial perspective, tinted to the backdrop.
         *
         * Thin — this is a surface a few metres across, not a landscape — but
         * not absent: without it the far part of the surface stays exactly as
         * contrasty as the near part, and equal contrast at every distance is
         * one of the reliable tells that a picture is flat. The colour is the
         * backdrop's far tone, so the surface dissolves into its surround
         * instead of ending on a line against it.
         *
         * It cannot pull the join: at the cut the camera is centimetres to a
         * metre from the surface, where the fog factor is under 0.001.
         */
        this.scene.fog = new THREE.FogExp2(this.env.far.getHex(), 0.012)
    }

    /**
     * The desert's OWN two lights — the ones the cloned rig hands back to.
     *
     * They are always built now, at intensity zero while a rig is in charge.
     * See `setBlend` for why they still exist at all.
     */
    private buildOwnLights(strength: number) {
        const sun = new THREE.DirectionalLight(this.env.keyColour, this.env.keyIntensity * strength)
        /*
         * THIS one casts, and the cloned rig does not.
         *
         * A dune is read from its slipface shadow more than from its shape. The
         * profile can be measured correct — 10.5 degrees rising against -20.1
         * falling, asymmetry 1.91x — and the field still renders as a flat tan
         * sheet from above, because with no cast shadow the only cue left is
         * N.L on slopes of a few degrees.
         *
         * It is safe here for a reason that is structural rather than lucky: this
         * light's intensity is zero at the cut and only rises as the handover
         * runs, so its shadow fades in with it and cannot reach the join. The
         * cloned rig stays shadowless because ITS frustum is sized for a 57 mm
         * cube — over 260 m of sand that covers a patch and clamps its edge
         * texel across everything else.
         */
        sun.castShadow = true
        sun.shadow.mapSize.set(2048, 2048)
        // Orthographic and sized to the ground the camera can actually see.
        // The horizon is 130 m out; beyond that the fog has taken over.
        const S = SURFACE_SPAN * 0.6
        sun.shadow.camera.left = -S
        sun.shadow.camera.right = S
        sun.shadow.camera.top = S
        sun.shadow.camera.bottom = -S
        sun.shadow.camera.near = 1
        sun.shadow.camera.far = SURFACE_SPAN * 6
        // A 300 m frustum in a 2048 map is 15 cm per texel, so the bias has to
        // be generous or every ripple shadows itself. `normalBias` rather than a
        // large constant bias: it offsets along the surface normal, which is
        // what stops acne on a rolling surface without lifting the shadow off
        // the sand where it meets it.
        sun.shadow.bias = -0.0008
        sun.shadow.normalBias = 0.6
        sun.shadow.camera.updateProjectionMatrix()
        this.ownSun = sun
        this.own.push({ light: sun, base: this.env.keyIntensity })
        this.scene.add(sun, sun.target)

        const sky = new THREE.HemisphereLight(this.env.fillSky, this.env.fillGround, this.env.fillIntensity * strength)
        this.own.push({ light: sky, base: this.env.fillIntensity })
        this.scene.add(sky)

        if (strength >= 1) {
            // No rig: this IS the rig. Point it where it always pointed.
            this.matchedDir.set(180, 220, 120).normalize()
            this.ownDir.copy(this.matchedDir)
            this.aimOwnSun()
            this.sun = sun
            this.blend = 1
            this.sunDir.copy(this.matchedDir)
            this.aimSkyGlare()
        }
    }

    /**
     * Hand the desert back its own light as the flight levels out.
     *
     * `f` runs 0 at the cut to 1 once the camera is up and looking out, driven
     * by the same easing that opens the lens. The reasoning is the lens's,
     * exactly: the cut REQUIRES both sides identical, and a studio rig ten
     * metres across is the right answer at the join and the wrong answer the
     * moment a horizon is in frame. So it is matched precisely where it has to
     * be and released everywhere else. At `f = 0` this function changes nothing,
     * which is why the join cannot be pulled by it — measured, not asserted:
     * the cut numbers are identical with the blend in and out.
     *
     * Without it the desert arrives bleached. The cube's rig is calibrated for a
     * 57 mm object at EV -0.5 under a cold studio probe, and pointed at 260
     * metres of sand it reads as midday overexposure: mean 186.9 against the
     * hand-set desert's 168.7, with the far dunes going to near-white.
     *
     * The DIRECTION is the part that must not swing. Shadows turning during an
     * arrival is a far louder fault than a colour warming, so both sides use the
     * matched direction and only the elevation is allowed to move — and only
     * upward, and only on the light that fades IN.
     */
    setBlend(f: number) {
        // With no rig there is nothing to hand over FROM, and the desert's own
        // lights are already the whole rig — so a blend of 0 would switch off
        // the only lights in the scene. It did, and `?rig=0` rendered a black
        // frame at value 0.00: caught by measuring the fallback rather than
        // assuming a path that used to work still does.
        if (!this.rig) return
        const k = Math.max(0, Math.min(1, f))
        if (k === this.blend) return
        this.blend = k
        for (const e of this.cloned) e.light.intensity = e.base * (1 - k)
        for (const e of this.own) e.light.intensity = e.base * k
        if (this.rig?.environment) {
            this.scene.environmentIntensity = this.envBase * (1 - k)
        }
        // The self-shadow marches at whichever key is currently carrying the
        // frame, so it has to follow the handover rather than either end of it.
        this.sunDir.lerpVectors(this.matchedDir, this.ownDir, k).normalize()
        this.aimSkyGlare()
    }

    /** Point the desert's own sun down the direction it fades in along. */
    private aimOwnSun() {
        const sun = this.ownSun
        if (!sun) return
        sun.position.copy(this.ownDir).multiplyScalar(SURFACE_SPAN * 3)
        sun.target.position.set(0, 0, 0)
        sun.target.updateMatrixWorld()
    }

    /**
     * The cube's rig, rebuilt here and re-aimed at the cut.
     *
     * `M` is the SIMILARITY that carries the cube's camera pose at the cut onto
     * this camera's pose at the cut:
     *
     *     q = C_d + s · R · (p − C_c)
     *
     * with `s = repeatMetres / 2`, the same scale that already maps the tile's
     * sand onto the desert's sand — it is not a new number, it falls out of the
     * two cut distances both being solved from `fillDistance`.
     *
     * Applying it to a light does three things at once, and all three are
     * required for the join. The light's direction in the CAMERA's frame is
     * unchanged, which is what decides which side of each sand grain is lit.
     * Its DISTANCE scales with the scene, so a lamp seven cube-units away is ten
     * metres away out here. And its ORIENTATION comes along, which matters for
     * the kicker: it is 1.2 x 0.8, so a rectangle that rolls is a different
     * light. `lookAt` could not have done that last one — it derives roll from
     * world up, and world up on this side is not world up on that side.
     *
     * Three things that had to be handled by TYPE rather than by the matrix:
     *
     *   RectAreaLight  three reads `width`/`height` and takes the rotation of
     *                  matrixWorld with `extractRotation`, which NORMALISES the
     *                  basis. Object scale is therefore ignored, and the sizes
     *                  have to be scaled by hand — otherwise the solid angle
     *                  shrinks by s and the irradiance with it. This one is
     *                  silent: everything still renders, just dimmer.
     *   Hemisphere     is aimed by its POSITION read as a DIRECTION from the
     *                  origin, so it takes R and never the translation. Sent
     *                  through the full matrix it lands 10 m off the origin and
     *                  its up axis points at the horizon.
     *   Directional    is aimed by position MINUS target, so the target has to
     *                  be mapped too and kept in this scene's graph.
     */
    placeRig(M: THREE.Matrix4, R: THREE.Quaternion, s: number) {
        const rig = this.rig
        if (!rig) return
        const pos = new THREE.Vector3()
        const quat = new THREE.Quaternion()
        const scl = new THREE.Vector3()
        const tmp = new THREE.Matrix4()

        for (const src of rig.lights) {
            src.updateMatrixWorld(true)
            const light = src.clone() as THREE.Light
            // No shadow map out here. The cube's frustum is sized for a 57 mm
            // object; over 260 m of sand it would cover a patch and clamp its
            // edge texel across everything else. The tile at the cut is on the
            // cube's OUTSIDE facing its own key, so it receives no shadow worth
            // reproducing — verified by rendering, not assumed.
            light.castShadow = false

            if ((light as THREE.HemisphereLight).isHemisphereLight) {
                light.position.copy(src.position).normalize().applyQuaternion(R)
            } else {
                tmp.multiplyMatrices(M, src.matrixWorld).decompose(pos, quat, scl)
                light.position.copy(pos)
                light.quaternion.copy(quat)
                // Scale is meaningless to every light type here and misleading
                // to read back later. The size it stood for is applied below.
                light.scale.set(1, 1, 1)

                const area = light as THREE.RectAreaLight
                if (area.isRectAreaLight) {
                    area.width = (src as THREE.RectAreaLight).width * s
                    area.height = (src as THREE.RectAreaLight).height * s
                }

                const dir = light as THREE.DirectionalLight
                if (dir.isDirectionalLight) {
                    const srcDir = src as THREE.DirectionalLight
                    srcDir.target.updateMatrixWorld(true)
                    dir.target.position
                        .setFromMatrixPosition(srcDir.target.matrixWorld)
                        .applyMatrix4(M)
                    this.scene.add(dir.target)
                    // The first directional light is the key: it is the only
                    // type that can carry a single direction, which is what the
                    // parallax self-shadow marches along.
                    if (!this.sun) {
                        this.sun = dir
                        this.matchedDir
                            .subVectors(dir.position, dir.target.position)
                            .normalize()
                    }
                }
            }
            this.scene.add(light)
            this.cloned.push({ light, base: light.intensity })
        }

        // Where the desert's own sun fades IN.
        //
        // Same azimuth, elevation lifted above the sand if the mapping put the
        // key underneath it. That clamp used to sit on the MATCHED direction,
        // which is the one place it must never be: a light moved after the
        // mapping is a light no longer at the matched direction, and it breaks
        // the only frame the whole transition exists for. It belongs here, on
        // the light that arrives after the cut is over.
        //
        // It is not hypothetical. The key's desert elevation is
        // `asin(keyWorld · faceNormal)`, so diving into the cube's UNDERSIDE
        // puts it about 46 degrees below the horizon. At the cut that is
        // correct — the tile is lit from behind there too, by the other four
        // sources — and for the arrival it is a night scene nobody asked for.
        /*
         * The own-sun's elevation floor: sin 42 degrees, not sin 8.6.
         *
         * The floor used to exist only to stop an underground sun rendering a
         * night scene. Once the dunes went to 33 m it acquired a second job that
         * matters more. At the cut's inherited 28 degrees a 33 m dune throws a
         * 61 m shadow, the pan puts that dune 40-80 m out, and the shadow lands
         * squarely across the viewer — measured on the resting frame, the
         * FOREGROUND sand came out at luma 86 against the far dune's 144 and
         * the sky's 186. Near sand under direct sun being darker than the
         * distance is backwards for a desert, and it is what makes the shot read
         * as murky.
         *
         * 42 degrees cuts that shadow to 37 m, so it falls behind the dune
         * instead of over the camera, and the near ground goes back to being the
         * brightest thing in frame.
         *
         * Free to do, because this is the light that fades IN after the join —
         * the matched direction the cut is built on is never touched.
         */
        // No horizon to fall below on a wall, so the floor is only a guard
        // against a key pointing straight into the back of the surface, where
        // it would light nothing at all.
        const OWN_SUN_MIN_SIN = 0.10
        this.ownDir.copy(this.matchedDir)
        if (this.ownDir.y < OWN_SUN_MIN_SIN) {
            this.ownDir.y = OWN_SUN_MIN_SIN
            this.ownDir.normalize()
        }
        this.aimOwnSun()
        this.sunDir.copy(this.matchedDir)

        // The probe has to turn with everything else.
        //
        // three looks the environment up with `envMapRotation * reflectVec`,
        // where that uniform is the TRANSPOSE of the scene's rotation — i.e.
        // the inverse. So matching the cube's lookup for a direction that is
        // itself rotated by R needs E_desert = R · E_cube, and the studio's
        // cold ceiling lands on the sand from the same side it lands on the
        // tile. Left at identity, the probe is the one source still lit from
        // the wrong direction, which is exactly the fault the rest of this
        // function exists to remove.
        if (rig.environment) {
            this.scene.environmentRotation.setFromRotationMatrix(
                tmp
                    .makeRotationFromQuaternion(R)
                    .multiply(new THREE.Matrix4().makeRotationFromEuler(rig.environmentRotation))
            )
        }

        this.aimSkyGlare()
    }

    /**
     * Flip the surface's U or V, live, and rebuild its UVs in place.
     *
     * Handedness has cost this project more time than any other single thing,
     * and the reason is that a mirrored patch is invisible to measurement: it
     * has identical histograms, identical autocorrelation, identical energy in
     * every spatial band. Only a person looking at it can tell, and only if they
     * can flip it and watch what changes.
     *
     * So it is a live control rather than a constant to rebuild against. The UV
     * attribute is rewritten from the positions already on the geometry — no
     * reallocation, no reload, materials and textures untouched — so the change
     * lands on the very next frame.
     */
    setUvSigns(u: number, v: number) {
        this.uSign = u < 0 ? -1 : 1
        this.vSign = v < 0 ? -1 : 1
        const geo = this.ground?.geometry
        if (!geo) return
        const pos = geo.attributes.position as THREE.BufferAttribute
        const uv = geo.attributes.uv as THREE.BufferAttribute
        const off = this.uvOrigin ?? new THREE.Vector2()
        const r = this.facts.repeatMetres
        for (let i = 0; i < uv.count; i++) {
            uv.setXY(
                i,
                (this.uSign * pos.getX(i)) / r + off.x,
                (this.vSign * this.groundVSign * pos.getY(i)) / r + off.y
            )
        }
        uv.needsUpdate = true
    }
    uvSigns() { return { u: this.uSign, v: this.vSign, derivedV: this.groundVSign } }
    private uSign = 1
    private vSign = 1

    /** Direction TO the key, in world space. */
    sunDirection() {
        return this.sunDir
    }

    /**
     * Put the sky dome's glare where the key actually ended up.
     *
     * It was built with the hand-set sun's direction baked in and never updated,
     * so once the key was re-aimed the hot spot sat somewhere else entirely —
     * a desert with its glare in one place and its shadows pointing at another.
     * Invisible at the cut, where no sky is in frame, and the first thing the
     * eye finds once the camera tips up.
     */
    private aimSkyGlare() {
        this.skyUniforms?.uSun.value.copy(this.sunDir)
    }

    /**
     * The backdrop, derived from the material rather than authored for it.
     *
     * The desert had a four-band sky with hand-picked degrees and colours, and
     * every one of those numbers was a statement about sand. `deriveEnvironment`
     * computes the equivalent from the pack's own albedo and tags, so a material
     * nobody has ever looked at still arrives with a surround that separates it.
     */
    private buildBackdropDome() {
        const { dome, geo, mat } = buildBackdrop(this.env, SURFACE_SPAN * 3)
        this.scene.add(dome)
        this.disposables.push(geo, mat)
    }

    /**
     * The surface itself, wearing the material the tile wore.
     *
     * Everything about scale comes from `facts.repeatMetres`, which comes from
     * `pack.mm`, which records where it came from. Nothing here knows or cares
     * which material it is building.
     */
    private buildSurfaceMesh() {
        // `?uflip=1` / `?vflip=1` negate the derived signs. A mirrored patch is
        // invisible to every statistic — it has identical histograms, identical
        // autocorrelation and identical band energy — so the only way to settle
        // a handedness question is to render both and align them.
        this.uSign = numParam("uflip", 0) > 0 ? -1 : 1
        this.vSign = numParam("vflip", 0) > 0 ? -1 : 1
        const geo = buildSurface(
            this.facts.repeatMetres,
            this.uvOrigin ?? new THREE.Vector2(),
            this.uSign,
            this.groundVSign * this.vSign
        )

        const loader = new THREE.TextureLoader()
        const map = this.load(loader, "color", true)
        const roughnessMap = this.load(loader, "roughness", false)
        const normalMap = this.load(loader, "normal", false)
        const aoMap = this.load(loader, "ao", false)
        const heightMap = this.load(loader, "height", false, 1)

        // The cube's material treatment, applied WHOLE — the same call the cube
        // makes with the same grade object, rather than a second implementation
        // free to drift. The grade arrives from the face set; it is not written
        // here, because a number about a material written in world code is the
        // thing this rebuild exists to remove.
        const mat = new THREE.MeshPhysicalMaterial({
            map,
            roughnessMap,
            normalMap,
            aoMap,
            roughness: this.grade0.rough,
            metalness: 0,
            normalScale: new THREE.Vector2(this.grade0.normal, this.grade0.normal),
        })
        if (this.env.emissive > 0) {
            // Only for materials whose TAGS say they emit. Lava and red brick
            // can have near-identical albedo; nothing but the tag separates
            // "this is lit" from "this is a light".
            mat.emissive = this.env.emissiveColour
            mat.emissiveIntensity = this.env.emissive
            mat.emissiveMap = map
        }
        gradeAlbedo(mat, this.grade0 as never, heightMap)

        // Edge wear OFF. It keys off `fract(uv * 3)`, which is a tile edge on a
        // cubelet and an arbitrary grid line out here — the same uniform, the
        // same code, a completely different meaning once the UVs span hundreds
        // of repeats instead of one.
        const grade = mat.userData.grade as Record<string, { value: unknown }>
        grade.uWear.value = 0
        this.grade = grade

        const mesh = new THREE.Mesh(geo, mat)
        mesh.frustumCulled = false
        mesh.castShadow = true
        mesh.receiveShadow = true
        // The plane is authored in XY; the world looks at it along -Z, so it
        // needs no rotation at all. That is the whole point of it being a wall.
        this.ground = mesh
        this.scene.add(mesh)
        this.disposables.push(geo, mat, map, roughnessMap, normalMap, aoMap, heightMap)
    }

    private load(loader: THREE.TextureLoader, name: string, isColour: boolean, aniso?: number) {
        const t = loader.load(assetUrl(`textures/${this.facts.slug}/${name}.webp`))
        t.colorSpace = isColour ? THREE.SRGBColorSpace : THREE.NoColorSpace
        t.wrapS = t.wrapT = THREE.RepeatWrapping
        // The surface runs away from the camera, so most of it is seen at a
        // grazing angle. Anisotropy is what keeps it from smearing into mush,
        // and it is the cheapest quality in the scene.
        // The height map opts out: the parallax march reads it up to 16 times a
        // pixel, and anisotropic filtering multiplies every one of those.
        t.anisotropy = aniso ?? this.renderer.capabilities.getMaxAnisotropy()
        return t
    }

    /**
     * Height of the surface at a point on it. The camera rides it, exactly as
     * it rode the desert, so a drifting camera never clips through.
     *
     * There is no vista search any more. The desert had one because a dune field
     * has good places and bad places to stand and the arrival had to find one;
     * a surface that is the tile continued has neither, and the arrival is
     * always the origin — which is also the one point the mesh is dense at and
     * the one point held flat for the cut. Three separate requirements landing
     * on the same answer is the sign the shape is right.
     */
    heightAt(u: number, v: number) {
        return surfaceHeight(u, v)
    }

    /**
     * Aspect only. The fov belongs to the transition, which widens it as the
     * flight levels out — stamping the cube's value back every frame here undid
     * that silently, and the desert stayed a keyhole.
     */
    setAspect(aspect: number) {
        if (this.camera.aspect === aspect) return
        this.camera.aspect = aspect
        this.camera.updateProjectionMatrix()
    }

    render() {
        // The parallax self-shadow marches toward the key in VIEW space, so the
        // direction is stale the moment the camera moves. Refreshed immediately
        // before the draw, exactly as the cube does it.
        //
        // From `sunDir`, not from `sun.position`. A cloned key has its target
        // mapped along with it and lands nowhere near the origin, so a position
        // read as a direction from the origin is simply a different vector —
        // and it would have been wrong by tens of degrees while still producing
        // a perfectly plausible-looking frame.
        if (this.grade) {
            this.camera.updateMatrixWorld()
            const d = this.tmpDir
                .copy(this.sunDir)
                .transformDirection(this.camera.matrixWorldInverse)
            ;(this.grade.uSunView.value as THREE.Vector3).copy(d)
            // World up, in view space. The procedural sand measures slipface
            // steepness against it so the ripples wipe off the avalanche faces.
            ;(this.grade.uSandUp.value as THREE.Vector3)
                .set(0, 1, 0)
                .transformDirection(this.camera.matrixWorldInverse)
        }
        this.renderer.render(this.scene, this.camera)
    }

    /** Scratch, so nothing is allocated in the render loop. */
    private tmpDir = new THREE.Vector3()

    dispose() {
        for (const d of this.disposables) d.dispose()
        this.disposables = []
        this.scene.clear()
    }
}
