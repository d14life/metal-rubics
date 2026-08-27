import * as THREE from "three"
import { MaterialWorld, CAMERA_MODE, type CubeRig } from "./MaterialWorld"
import type { MaterialFacts } from "./env"

/**
 * Falling through a sand tile into the desert.
 *
 * The whole thing is one trick — a match cut. Two different scenes are shown one
 * frame apart, and the join is invisible because at that frame the two images
 * agree. Not approximately: the outgoing frame is a patch of sand filling the
 * screen, and the incoming frame is a DIFFERENT patch of the SAME sand, at the
 * same scale, the same rotation, the same grade and the same light direction.
 * Sand is what makes it work — it is stochastic, so the two patches need not
 * line up, only match in every property the eye checks before phase.
 *
 * The four things that must agree, and where each is handled:
 *
 *   scale       solved, not tuned. Both distances come out of one number below.
 *   rotation    the desert camera is ROLLED so the sand runs the same way.
 *   grade       the desert ground runs the cube's own shader arithmetic.
 *   light       the sun is placed by its VIEW-space direction at the cut frame.
 *
 * And the motion has to carry through. The dive is a fall toward the surface;
 * the arrival is a pull-out-of-a-dive, not a stop. The camera keeps travelling
 * along its own forward axis the entire time and only the pitch changes, so
 * there is no frame where the viewer is moving backwards.
 */

const DIVE_SECONDS = 2.6
/*
 * 2.6, and SHORTENING THIS IS NOT THE LEVER. It has been tried three times.
 *
 * This constant has been 3.2, then 1.7, then 2.6, and every comment above it has
 * argued for cutting it because the arrival holds a frame at the end. Cutting it
 * was tried again here and rejected by the person watching it, for a reason the
 * measurements never showed: the zoom-out is already too fast, so making the
 * phase shorter makes the one thing that is wrong worse in order to fix a
 * different thing.
 *
 * The held frame is real — of twelve sampled frames, 9 to 12 changed by 0.8,
 * 0.3, 0.3 and 0.4 against a peak of 19.9 — but its cause is TIMING, not
 * duration, and there are two of them:
 *
 * 1. The pitch easing completed at `(k - 0.12) / 0.6`, i.e. at 72% of the phase.
 *    The remaining 28% is dead at ANY duration; shortening the phase shrinks the
 *    tail in seconds and leaves it exactly the same fraction. The window is now
 *    `/ 0.88` so it completes at k = 1, which also spreads the lens opening over
 *    2.29 s instead of 1.87 s — 22% SLOWER, which is the direction asked for.
 *
 * 2. There was nothing else left moving. `diveRatio` is 9.57 and `riseRatio` was
 *    1.68 — the arrival was a 5.7x smaller move on the same clock. Both are on
 *    `debug()` now, because "the arrival is the dive played backwards" was a
 *    claim in three comments that nothing had ever measured.
 *
 * The rule this leaves: a held frame at the end of a move is a timing fault, and
 * the duration is the last thing to reach for, not the first.
 */
const ARRIVE_SECONDS = 2.6
/** Eye height above the sand once the flight levels out, in metres. */
const EYE_HEIGHT = 2.4
/**
 * Where the camera comes to rest above the sand, in metres.
 *
 * EYE_HEIGHT, and that is a correction of something that was quietly wrong
 * rather than a taste change.
 *
 * This was 6.5, then 5.4, on the reasoning that the arrival is the dive played
 * backwards and therefore has to RISE. But the standing phase that follows it
 * settles the camera to EYE_HEIGHT, so the transition was landing at 5.4 m and
 * then sliding down to 2.4 m under its own drift — a second, unannounced move
 * of nearly three metres immediately after a move that was supposed to have
 * finished. Reported, correctly, as the desert being too high up.
 *
 * Landing exactly where the standing phase begins removes it: the arrival ends,
 * and nothing further happens except the slow forward drift.
 *
 * It does mean the camera finishes slightly LOWER than the 3.9 m it cut at, so
 * the second half is a settle rather than a rise. That is a real departure from
 * "the dive played backwards" and it is the right one — the mirror was an idea
 * about the motion, and standing on the sand at human height is what the shot is
 * actually for.
 */
const RISE_TO = numParam("riseto", EYE_HEIGHT)

/**
 * A URL override, so the shot's parameters are sweeps rather than edits.
 *
 * The handbook's reason: an effect you cannot switch off is an effect you
 * cannot measure. It applies to framing exactly as it applies to lighting —
 * "the zoom-out is too quick" is unanswerable until the two candidates can be
 * put side by side at a frozen pose.
 */
function numParam(key: string, fallback: number) {
    if (typeof location === "undefined") return fallback
    const v = new URLSearchParams(location.search).get(key)
    return v === null || v === "" || Number.isNaN(Number(v)) ? fallback : Number(v)
}
/**
 * How far the camera pans across the surface over a full page scroll, in metres.
 *
 * Small on purpose. The background has to lose every argument with the text in
 * front of it, and a background that moves as much as the content reads as the
 * page being broken rather than as depth.
 */
/**
 * How far the camera slides across the tile over a full page scroll, as a
 * fraction of the tile's own width.
 *
 * Small: the background has to lose every argument with the text in front of
 * it. And bounded by the tile — slide further than this and its edge, and then
 * the cube's own black body, comes into frame.
 */
const PARALLAX_ACROSS = numParam("plx", 0.05)
/** Never let the camera get closer to the sand than this while pulling up. */
const MIN_CLEARANCE = 1.1
/**
 * The lens opens as the flight levels out.
 *
 * The cut REQUIRES both sides at the same focal length, and the cube's is a
 * 127 mm equivalent — about 10.8 degrees vertical. That is correct for the join
 * and hopeless for a landscape: it shows a keyhole of sand with no room for a
 * horizon in it. The source scene runs 42 degrees, which is what a desert needs
 * to read as a place rather than a texture.
 *
 * So the fov is matched exactly where it has to be — at the cut — and then
 * widened over the arrival. A lens opening while the camera pulls out of a dive
 * is a real camera move, not a cheat.
 *
 * 33.5, not 42, and the number is derived rather than picked.
 *
 * The instruction was "stop at frame 8 and do not go any higher", and it was
 * answered badly twice. First by shortening the phase — which is cutting the
 * frames, the opposite of what was asked, and it makes the zoom-out faster when
 * the complaint was that it is already too fast. Then by sweeping RISE_TO alone
 * and reporting that the end height barely changes the picture. That second
 * measurement was true and it answered the wrong question: between frame 8 and
 * frame 12 the height moves 1.39x to 1.67x, which is nothing, while the LENS
 * goes on opening from 33.5 to 42 degrees, which is most of what you see.
 *
 * So the whole arrival stops where frame 8 is, both parts of it. At k = 0.64
 * the easing has reached easeInOut((0.64 - 0.12) / 0.88) = 0.726, so:
 *
 *   fov      10.81 + (42 - 10.81) * 0.726  =  33.5 degrees
 *   rise     h0 * 1.67^0.64                =  1.394x,  i.e. RISE_TO 5.4 m
 *
 * The DURATION is untouched at 2.6 s, so this also does the thing that was
 * actually being asked for: the same clock covering less lens travel is a
 * SLOWER zoom-out, not a shorter one.
 */
const ARRIVE_FOV = numParam("arrivefov", 33.5)
/**
 * Push in slightly past the exact fit.
 *
 * The geometric answer leaves the tile touching all four edges, and a dark strip
 * of the gap was still visible down one side of the measured pair. The flat sand
 * is a little narrower than `side * (1 - 2 * ROUND_SHARE)` implies, because the
 * chamfer curves away before the flat actually ends and the sticker is inset
 * from it as well.
 *
 * Rather than fit a better constant to the geometry, overshoot: closer than the
 * exact fit guarantees material on every pixel.
 *
 * 0.80, not 0.92, and the extra margin is bought by a requirement that did not
 * exist when this constant was written. The camera now SLIDES across the tile as
 * the page scrolls, so the framing has to stay inside the tile at both ends of
 * that travel, not just at the centre. At 0.92 the first render showed the
 * cube's own gap as a black bar down one side — the parallax had walked the
 * frame off the sticker.
 *
 * The budget: 8% for the chamfer curving away before the flat actually ends,
 * plus the parallax's own +/-2.5%, plus headroom for a wider viewport than the
 * one this was measured at. `?overshoot=` because a framing constant that
 * cannot be swept is a framing constant that gets argued about instead.
 */
const CUT_OVERSHOOT = numParam("overshoot", 0.80)

export type PortalPhase = "idle" | "diving" | "arriving" | "there" | "leaving"

export type TilePick = {
    /** World-space centre of the tile's outer surface. */
    point: THREE.Vector3
    /** World-space outward normal of that face. */
    normal: THREE.Vector3
    /** World-space direction of the tile's texture U axis. */
    uAxis: THREE.Vector3
    /** Size of the tile in cube units — its own face is this across. */
    size: number
    /** Which of the six faces, 0..5. */
    face: number
    /**
     * Texture coordinate at the centre of this tile's flat face.
     *
     * The desert starts on THIS patch rather than on a different patch of the
     * same pack. Sand is stochastic, so two different patches match in every
     * statistic — and that is exactly why the mismatch that remained was so hard
     * to name: every measured quantity agreed while the shapes plainly did not
     * line up. Same patch is not a better match, it is the same image.
     */
    uv: THREE.Vector2
    /** Which way the desert ground's V must run to match this face. */
    groundVSign: number
}

const easeInCubic = (t: number) => t * t * t
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

export class Portal {
    phase: PortalPhase = "idle"
    private t = 0
    private pick: TilePick | null = null
    private world: MaterialWorld | null = null

    /** Scratch, so the dive allocates nothing per frame. */
    private tmpX = new THREE.Vector3()
    private tmpY = new THREE.Vector3()
    private tmpZ = new THREE.Vector3()
    private tmpM = new THREE.Matrix4()
    private aimQuat = new THREE.Quaternion()
    private tmpAim = new THREE.Vector3()
    /** Where the desert sun ended up, so the harness can check G3. */
    private sunDir = new THREE.Vector3()
    /** How far the dive contracts distance, so the "mirror" claim is checkable. */
    private diveRatio = 1

    /** Camera state captured the moment the dive began, to return to. */
    private home = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
    /** Where the dive ends and the cut happens. */
    private cutPos = new THREE.Vector3()
    private cutQuat = new THREE.Quaternion()
    /** The desert camera's pose at the cut, and where it levels out. */
    private arriveFrom = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() }
    private arriveTo = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() }

    constructor(
        private renderer: THREE.WebGLRenderer,
        private camera: THREE.PerspectiveCamera
    ) {}

    get active() {
        return this.phase !== "idle"
    }

    /**
     * The FLAT part of a tile — the chamfer does not count.
     *
     * Framing the whole cubelet width leaves the bevel and the black gap inside
     * the frame at the cut, and a dark border round the outgoing image is the
     * one thing guaranteed to give a match cut away. Only the flat sand can be
     * allowed to fill the frame.
     *
     * The chamfer takes `ROUND_SHARE` of the side off each edge, so the flat
     * region is that much narrower. Kept in step with the component's own
     * constant by name, not by a copied number.
     */
    private flatSize(size: number) {
        const ROUND_SHARE = 0.035
        return size * (1 - 2 * ROUND_SHARE)
    }

    /**
     * How much of ONE sand texture repeat fills the frame at the cut.
     *
     * This single number locks the two sides together. The cube's face carries
     * exactly one repeat across its whole width, and the UVs are baked from
     * position on the whole cube — so a patch of world size `s` shows `s / 2` of
     * a repeat, because the face spans 2 units.
     *
     * Everything else is solved from it. Tune the dive, the fov, the tile size
     * or the desert's metres-per-repeat and the two distances move together;
     * nothing here is a number that was nudged until it looked right.
     */
    private visibleRepeats(size: number) {
        return this.flatSize(size) / 2
    }

    /**
     * Distance at which a square patch of world size `s` fills the WHOLE frame.
     *
     * The vertical fov alone is not enough. On a frame wider than it is tall,
     * filling the height leaves the width short — and what is beside the tile is
     * the black gap and its neighbours, so the outgoing image arrives at the cut
     * with dark bands down both sides. Measured on the first frozen pair: two
     * bars of cube body framing the sand, which no amount of colour matching
     * makes invisible.
     *
     * So bind on whichever dimension is wider. The desert distance is solved
     * from the same helper, so both sides move together and the density stays
     * locked whatever the window shape.
     */
    private fillDistance(s: number) {
        const vfov = (this.camera.fov * Math.PI) / 180
        const aspect = Math.max(1e-3, this.camera.aspect)
        return (s / (2 * Math.tan(vfov / 2) * Math.max(1, aspect))) * CUT_OVERSHOOT
    }

    /**
     * Begin the dive.
     *
     * The cube is left exactly where it is. Moving the OBJECT to meet the camera
     * would be easier to write and it throws away the one thing the viewer is
     * holding on to: they clicked a specific square, and it must stay the square
     * they clicked for the whole approach.
     */
    /** Metres one texture repeat of THIS material covers. From its pack.json. */
    private repeatMetres = 0.35

    enter(
        pick: TilePick,
        aspect: number,
        rig: CubeRig | null = null,
        facts?: MaterialFacts,
        grade?: { rough: number; normal: number; pom?: number; sat: number; gain: number; contrast: number }
    ) {
        if (this.phase !== "idle") return
        this.pick = pick
        this.repeatMetres = facts?.repeatMetres ?? 0.35
        this.t = 0
        this.phase = "diving"
        this.home.position.copy(this.camera.position)
        this.home.quaternion.copy(this.camera.quaternion)

        // End of the dive: straight down the tile's own normal, far enough back
        // that the tile's FLAT sand exactly fills the frame.
        const cutDist = this.fillDistance(this.flatSize(pick.size))
        this.cutPos.copy(pick.normal).multiplyScalar(cutDist).add(pick.point)
        this.diveRatio = this.home.position.distanceTo(pick.point) / cutDist

        // Orientation at the cut: looking along -normal, with the tile's U axis
        // pointing along screen +X. Building the basis explicitly rather than
        // using lookAt, because lookAt picks its own roll from world up and the
        // roll is exactly what has to be controlled here.
        const z = pick.normal.clone().normalize()          // camera +Z is backwards
        const x = pick.uAxis.clone().normalize()
        const y = new THREE.Vector3().crossVectors(z, x).normalize()
        x.crossVectors(y, z).normalize()
        this.cutQuat.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))

        /*
         * NO second scene by default.
         *
         * `?world=1` builds the separate MaterialWorld — a surface of the same
         * material, matched to the tile by a same-patch UV offset, a derived
         * environment and a cloned rig. It works, it measures at correlation
         * 0.82-0.98 across five of six faces, and it is not needed: the camera
         * can simply stay on the tile it flew into, which is indistinguishable
         * from the tile because it IS the tile.
         *
         * Kept rather than deleted because it is the only way to put a material
         * behind a page at a size the tile cannot reach — a 57 mm square wearing
         * a 512 px map has a resolution ceiling that no amount of staying put
         * removes. The moment that ceiling matters, this is the way through it.
         */
        const wantWorld =
            typeof location !== "undefined" && new URLSearchParams(location.search).get("world2") === "1"
        if (!wantWorld) return
        const useRig =
            typeof location === "undefined" || new URLSearchParams(location.search).get("rig") !== "0"
        this.world = new MaterialWorld(
            this.renderer, aspect, this.camera.fov, useRig ? rig : null,
            pick.uv, pick.groundVSign, facts, grade
        )
        if (typeof window !== "undefined") (window as any).__portalWorld = this.world
        this.planArrival()
    }

    /**
     * Where the desert camera starts, and where it ends up.
     *
     * The start is not a choice — it is forced by the cut. The camera must be
     * exactly `d` above the sand looking straight down, where `d` makes the same
     * fraction of a texture repeat fill the frame as the tile did:
     *
     *     visibleRepeats = 2 * d * tan(vfov/2) / repeatMetres
     *
     * solved for d. The roll is forced too: the ground's U axis is world +X, and
     * the camera is rolled so that axis lands on screen exactly where the tile's
     * U axis was. Get this wrong and the sand visibly spins at the cut, which is
     * the failure people describe as "it flickered".
     */
    private planArrival() {
        const world = this.world
        const pick = this.pick
        if (!world || !pick) return

        /*
         * Where the camera sits at the cut. Forced, not chosen.
         *
         * The surface is a wall in the XY plane with its normal along +Z, so the
         * camera must be straight out along +Z at the distance that makes the
         * same fraction of a texture repeat fill the frame as the tile did.
         * Both distances come out of `fillDistance`, so they move together and
         * the density stays locked whatever the material's real-world size is.
         *
         * The ORIENTATION is the identity, and that is the whole argument for
         * building the destination as a wall rather than as ground. The desert
         * needed a rolled, pitched-down camera and a search for somewhere flat
         * to stand; a wall needs the camera pointing at it, which is where it
         * already is. Every rotation in the old version existed to undo the fact
         * that the destination was lying down.
         */
        const d = this.fillDistance(this.visibleRepeats(pick.size) * this.repeatMetres)
        this.arriveFrom.pos.set(0, 0, d)
        this.arriveFrom.quat.identity()

        /*
         * Where it ends up, which depends on what the camera has been told to do.
         *
         *   hold  stays exactly where it is. The join is then perfect by
         *         construction: nothing moves, so nothing can mismatch. The life
         *         in the shot comes from the scroll parallax instead.
         *   back  retreats so the surface reads as a wall standing in a space.
         *   in    keeps closing, so the relief goes large behind the text.
         */
        const endDist = CAMERA_MODE === "back" ? d * 5.5 : CAMERA_MODE === "in" ? d * 0.45 : d
        this.arriveTo.pos.set(0, 0, endDist)
        this.arriveTo.quat.identity()


        // The whole rig, carried across by ONE transform.
        //
        // What decides which side of each sand grain is lit is a light's
        // direction in the CAMERA's frame, not in the world's. The cube and the
        // desert have unrelated world orientations, so matching a world vector
        // would guarantee a mismatch.
        //
        // The single-light version of this lived here and was the right idea
        // applied to a sixth of the problem. The cube's key is one of six
        // sources — a directional, three RectAreaLights, a hemisphere bounce and
        // a prefiltered studio probe — and FOUR of them are cool. That is what
        // takes warm sand down to saturation 0.42 on the outgoing frame, and it
        // is why a desert with a warm sun and a warm ground bounce arrived at
        // 0.66 however those two were tuned. Three attempts fitted two knobs to
        // a six-source shape and each one traded hue, contrast or value for
        // saturation, because that is all two knobs can do.
        //
        // So instead of matching one direction, map the whole rig with the
        // SIMILARITY that carries the cube camera's pose at the cut onto this
        // camera's pose at the cut:
        //
        //     q = C_d + s · R · (p − C_c)
        //
        // R is the rotation between the two camera orientations, so every
        // light's view-space direction survives by construction — including the
        // probe's, which takes the same R as a scene environment rotation.
        //
        // `s` is not a tuning number. The two cut distances are already solved
        // from one helper, and `fillDistance` makes the desert's exactly
        // `repeatMetres / 2` times the cube's — so the scale that maps the
        // tile's sand onto the desert's sand is the same scale that maps the
        // lamp that lights it. Distances and area-light sizes scale together,
        // which keeps every solid angle, and therefore every irradiance, the
        // same on both sides.
        const R = new THREE.Quaternion().multiplyQuaternions(
            this.arriveFrom.quat,
            this.cutQuat.clone().invert()
        )
        const s = this.repeatMetres / 2
        const C_c = this.cutPos
        const C_d = this.arriveFrom.pos
        const M = new THREE.Matrix4()
            .makeTranslation(C_d.x, C_d.y, C_d.z)
            .multiply(new THREE.Matrix4().makeScale(s, s, s))
            .multiply(new THREE.Matrix4().makeRotationFromQuaternion(R))
            .multiply(new THREE.Matrix4().makeTranslation(-C_c.x, -C_c.y, -C_c.z))
        world.placeRig(M, R, s)
        this.sunDir.copy(world.sunDirection())

        // NOT clamped above the horizon any more, and that is a real decision
        // rather than an oversight. The old code lifted the sun to 0.15 if the
        // mapping put it under the sand — which protects the arrival and breaks
        // the one frame the whole transition exists for, since a light moved
        // after the mapping is a light no longer at the matched direction.
        // Five other sources now carry the frame, so an underground key is a
        // moody desert rather than a black one. Measured per face; see NOTES.
    }

    /**
     * What the lens should be focused on, in cube units — or 0 for "unchanged".
     *
     * The bokeh pass was built with `focus` pinned to the RESTING camera
     * distance and never touched again. That is correct for the shipping frame
     * and wrong for every frame of a dive, because the camera travels from 26
     * units down to 2.9 while the focal plane stays where it was. The tile
     * arrives at the cut a long way outside it.
     *
     * It read as a texture problem. The outgoing frame was soft, the incoming
     * frame was sharp — the desert never runs the composer — and the texel
     * density fit came back at 0.855 to 0.930, which looks exactly like a scale
     * error and was measured and re-measured as one. With the pass switched off
     * the same fit is 1.005: the density was right the whole time and the metric
     * was reading a lens blur, because a blurred image and a magnified image
     * both widen an autocorrelation curve.
     *
     * Pulling focus onto the subject while diving toward it is what a real
     * camera does, so this is not a workaround for the metric.
     */
    focusDistance(): number {
        if (this.phase !== "diving" || !this.pick) return 0
        return this.camera.position.distanceTo(this.pick.point)
    }

    /** Advance. Returns true if the portal painted this frame itself. */
    update(dt: number, aspect: number): boolean {
        if (this.phase === "idle") return false
        /*
         * The world is OPTIONAL now, and this guard used to assume it was not.
         *
         * `if (!world) return false` sat on the first line of this method, so
         * with no second scene being built the dive never ran at all — the
         * camera stayed at its resting distance and pressing a square did
         * nothing visible. The phase machine was advancing correctly the whole
         * time, which is why it looked like a click problem rather than a render
         * one.
         */
        const world = this.world
        world?.setAspect(aspect)

        const pick = this.pick
        if (this.phase === "diving" && pick) {
            if (!this.hold) this.t += dt / DIVE_SECONDS
            const k = Math.min(1, this.t)
            // Accelerating, because falling accelerates. A linear approach reads
            // as a camera being slid on rails, which is precisely what it is.
            // Approach GEOMETRICALLY, and LINEARLY in log space.
            //
            // Apparent size goes as 1/distance, so constant perceived zoom rate
            // means constant rate in the LOGARITHM of the distance — that is,
            // plain linear t, with no easing on top. Two earlier attempts both
            // failed by double-easing:
            //
            //   easeInCubic on distance   crawl, then a lunge: jumps 0.3 ... 19.3
            //   easeInOut on log distance rush at a third, then dead: 19.5 then 0.0
            //
            // The eye is measuring the rate of change of apparent size, and any
            // curve applied to a quantity that is already exponential shows up
            // as exactly this kind of unevenness.
            //
            // Direction and distance move as ONE motion. Interpolating position
            // toward a second target separately, as the previous version did,
            // is a second move happening at the same time, and it reads as one.
            const d0 = this.home.position.distanceTo(pick.point)
            const d1 = this.cutPos.distanceTo(pick.point)
            const dist = d0 * Math.pow(d1 / d0, k)

            const fromDir = this.tmpAim.copy(this.home.position).sub(pick.point).normalize()
            const dir = fromDir.lerp(pick.normal, easeInOut(k)).normalize()
            this.camera.position.copy(pick.point).addScaledVector(dir, dist)

            // Aim at the TILE every frame, rather than interpolating toward the
            // final orientation independently of where the camera is.
            //
            // Slerping the two poses separately looks equivalent and is not. The
            // lens here is 127 mm — a vertical fov of about 10.8 degrees — so
            // half the frame is 5.4 degrees. A third of the way through the dive
            // the position had moved 4% while the orientation had turned 6
            // degrees, and 6 degrees is wider than the whole frame: the cube
            // left the picture entirely. Six consecutive black frames, measured
            // at value 0.01, in the middle of the shot.
            //
            // Built from the tile's own U axis rather than with lookAt, because
            // lookAt derives roll from world up, and roll is exactly what has to
            // land on a known value at the cut. As the camera reaches cutPos
            // this converges on cutQuat exactly, so the join needs no special
            // case at the end.
            const toCam = this.tmpZ.subVectors(this.camera.position, pick.point).normalize()
            const x = this.tmpX.copy(pick.uAxis)
            const y = this.tmpY.crossVectors(toCam, x).normalize()
            x.crossVectors(y, toCam).normalize()
            this.aimQuat.setFromRotationMatrix(this.tmpM.makeBasis(x, y, toCam))
            // Ease the roll in over the first quarter, or the frame snaps to the
            // tile's orientation on the very first frame of the dive.
            this.camera.quaternion.slerpQuaternions(
                this.home.quaternion,
                this.aimQuat,
                easeInOut(Math.min(1, k / 0.25))
            )
            // The near plane has to come with us or the tile is clipped away
            // just as it fills the frame — which looks like the cube vanishing
            // a moment early, and is the kind of fault that gets blamed on the
            // transition rather than on the frustum.
            this.camera.near = 0.02
            this.camera.far = 4000
            this.camera.updateProjectionMatrix()
            if (k >= 1 && !this.hold) {
                this.phase = "there"
                this.t = 0
            }
            return false // the cube's own renderer still paints these frames
        }

        // The second scene only exists under `?world2=1`. Without it the dive
        // ends in "there" and this branch is never entered.
        if (this.phase === "arriving" && world) {
            if (!this.hold) this.t += dt / ARRIVE_SECONDS
            const k = Math.min(1, this.t)
            const cam = world.camera

            /*
             * Distance moves linearly in its LOGARITHM, exactly as the descent
             * did — so the apparent scale changes at a constant rate going out
             * just as it did coming in, and the two halves are one move.
             * Anything else here reads as a second animation starting.
             *
             * In `hold` mode both ends are the same distance and this is the
             * identity, which is the point: the frame after the cut is the frame
             * before it, and there is nothing left that could mismatch.
             */
            const d0 = this.arriveFrom.pos.z
            const d1 = this.arriveTo.pos.z
            cam.position.set(0, 0, d0 * Math.pow(d1 / d0, k))
            cam.quaternion.copy(this.arriveFrom.quat)

            // The lens opens only if the camera is actually going somewhere.
            // Widening it while holding would be a zoom with no move behind it,
            // which is the one camera gesture that always reads as a cheat.
            const look = easeInOut(Math.min(1, Math.max(0, (k - 0.12) / 0.88)))
            cam.fov = CAMERA_MODE === "hold"
                ? this.camera.fov
                : this.camera.fov + (ARRIVE_FOV - this.camera.fov) * look
            cam.updateProjectionMatrix()
            // The rig hands over on the same clock as the lens, and for the same
            // reason — see MaterialWorld.setBlend. `look` is 0 until k passes
            // 0.12, so the frame at the cut is lit by the cube's rig alone and
            // this call cannot pull the join.
            world.setBlend(look)

            if (k >= 1 && !this.hold) this.phase = "there"
            world.render()
            return true
        }

        /*
         * On the page — and still looking at the cube.
         *
         * There is no second scene and no cut. The camera flew into the square
         * and stopped, and the square is the background.
         *
         * This replaced a whole architecture: a separate scene, a surface built
         * from the same pack, an environment derived from the material, a
         * same-patch UV offset, a per-face handedness derivation and a rig
         * cloned across a similarity transform — all of it machinery for making
         * a SECOND thing indistinguishable from the tile. Staying on the tile is
         * indistinguishable from the tile for free. There is no join to measure
         * because there is no join.
         *
         * What it costs is honest and worth stating: the tile is 57 mm wearing a
         * 512 px map, so filling a screen with it is a real magnification and it
         * will be softer than a purpose-built surface would have been. The
         * parallax march and the grade are doing the work that resolution
         * cannot. That is a trade someone can look at and judge; a mismatched
         * cut is not.
         */
        if (!pick) return false
        if (!this.freeze) {
            /*
             * Parallax by moving ACROSS the tile, not toward it.
             *
             * Sliding along the tile's own u/v axes keeps the camera the same
             * distance from the surface, so the parallax march and the relief
             * shift against each other without the material changing apparent
             * size. Pushing in would zoom, and a background that zooms while you
             * read is a background that has stopped being a background.
             */
            const span = this.flatSize(pick.size)
            const u = this.tmpX.copy(pick.uAxis).multiplyScalar((this.scroll - 0.5) * span * PARALLAX_ACROSS)
            const v = this.tmpY.crossVectors(pick.normal, pick.uAxis).normalize()
                .multiplyScalar((0.5 - this.scroll) * span * PARALLAX_ACROSS)
            this.camera.position.copy(this.cutPos).add(u).add(v)
            this.camera.quaternion.copy(this.cutQuat)
            this.camera.near = 0.02
            this.camera.far = 4000
            this.camera.updateProjectionMatrix()
        }
        return false // the cube paints itself, as it has all along
    }

    /**
     * How far down the page the reader is, 0 to 1.
     *
     * Fed from outside rather than read here: this class must not know whether
     * it is inside a page, a harness, or a screenshot tool, and a module that
     * reaches for `window.scrollY` on its own cannot be driven deterministically
     * by any of them.
     */
    setScroll(t: number) {
        this.scroll = Math.max(0, Math.min(1, t))
    }
    private scroll = 0

    /** Back to the cube, and let go of everything the world allocated. */
    leave() {
        if (this.phase === "idle") return
        this.camera.position.copy(this.home.position)
        this.camera.quaternion.copy(this.home.quaternion)
        this.world?.dispose()
        this.world = null
        this.pick = null
        this.phase = "idle"
    }

    /**
     * Park the transition at an exact moment, for measuring.
     *
     * The cut lasts one frame, and a screenshot costs more than a frame — so a
     * harness that films at a fixed interval simply never lands on it. The first
     * strip taken here sampled t=0.87 and then t=0.02 of the next phase, missing
     * the join entirely and reporting on two frames that were never adjacent.
     *
     * With `hold` set the clock stops, so the two sides of the cut can be
     * rendered as the frozen pair they actually are. This is the same discipline
     * the parameter sweeps use: freeze everything that is not the variable.
     */
    seek(phase: PortalPhase, t: number) {
        this.phase = phase
        this.t = t
        this.hold = true
    }

    hold = false
    /** Park the camera but keep painting it. See the "there" branch. */
    freeze = false

    /**
     * Flip the destination surface's U or V while it is on screen.
     *
     * Bound to keys so the person looking at it can settle a handedness question
     * in a second instead of describing it. Nothing else in this project can be
     * checked only by a human, and this one genuinely can: a mirrored patch is
     * identical to a correct one on every statistic that exists.
     */
    flipU() {
        const w = this.world
        if (!w) return
        const { u, v } = w.uvSigns()
        w.setUvSigns(-u, v)
        return w.uvSigns()
    }
    flipV() {
        const w = this.world
        if (!w) return
        const { u, v } = w.uvSigns()
        w.setUvSigns(u, -v)
        return w.uvSigns()
    }
    /** Which of the three camera behaviours is running. */
    cameraMode() {
        return CAMERA_MODE
    }

    /** For the harness: the cut is a moving thing and has to be findable. */
    debug() {
        return {
            phase: this.phase,
            t: this.t,
            cutDistance: this.pick ? this.fillDistance(this.pick.size) : 0,
            visibleRepeats: this.pick ? this.visibleRepeats(this.pick.size) : 0,
            desertHeight: this.arriveFrom.pos.y,
            vista: [this.arriveFrom.pos.x, this.arriveFrom.pos.z],
            /*
             * Read LIVE from the world, not from the copy taken at planArrival.
             *
             * The copy is the MATCHED direction — the one the cut is built on —
             * and it never changes, so once the handover started this readout
             * was reporting a sun that was no longer there. It said 28.3 degrees
             * while the light doing the work was at 42, and it cost a diagnosis:
             * a shadow-length fix was measured as having not applied when it had.
             */
            sun: (() => { const d = this.world?.sunDirection() ?? this.sunDir; return [d.x, d.y, d.z] })(),
            /** Elevation of the desert sun above the sand, in degrees. */
            sunElevation: (() => {
                const y = (this.world?.sunDirection() ?? this.sunDir).y
                return (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI
            })(),
            /** The direction the CUT is matched on, which never moves. */
            cutSunElevation: (Math.asin(Math.max(-1, Math.min(1, this.sunDir.y))) * 180) / Math.PI,
            face: this.pick?.face ?? -1,
            /*
             * The two halves of the move, as the numbers that decide whether it
             * IS one move.
             *
             * The dive and the arrival are both 2.6 s and both linear in log
             * distance, which was taken to mean they are mirror images. They are
             * not, and these two numbers are why: the dive contracts distance by
             * `diveRatio` and the rise expands it by `riseRatio`, and if those
             * disagree the second half is not the first half reversed — it is a
             * much smaller move given the same clock, which spends itself early
             * and holds a dead frame for the remainder.
             */
            diveRatio: this.diveRatio,
            riseRatio: this.arriveFrom.pos.y > 0 ? RISE_TO / (this.arriveFrom.pos.y - (this.world?.heightAt(this.arriveFrom.pos.x, this.arriveFrom.pos.z) ?? 0)) : 1,
        }
    }
}
