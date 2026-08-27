import * as THREE from "three"

/**
 * The environment a material world sits in, derived from the material itself.
 *
 * There is no table in this file mapping "lava" to a red sky. A table is
 * authoring, and authoring six of them is authoring 2,854 of them the moment
 * anyone uses the picker. Everything below is computed from two things the pack
 * already carries: **its own albedo, and its own tags.**
 *
 * ## What is derived, and from what
 *
 *   backdrop hue     the albedo's hue, rotated toward its complement. A surface
 *                    photographs against a ground that is NOT the same colour as
 *                    it, or the subject disappears into it. Complement rather
 *                    than an arbitrary shift, so the relationship holds whatever
 *                    the material is.
 *   backdrop value   inverse of the albedo's. A pale material gets a dark
 *                    surround and a dark one gets a light surround, which is the
 *                    only reliable way to keep a silhouette readable without
 *                    knowing what the silhouette is.
 *   warmth           the albedo's own warmth, kept. Sand stays warm, ice stays
 *                    cold, and the key light follows it so the surface is lit by
 *                    something plausibly in the same world as it.
 *   emission         from TAGS, and only from tags. A material that is a light
 *                    source is not something a pixel average can tell you: lava
 *                    and embers glow, red brick does not, and they can have
 *                    almost identical albedo. `fire`, `lava`, `magma`, `ember`
 *                    are the only cue that separates them.
 *
 * ## The one thing not derived
 *
 * Exposure. It is set once, globally, for correctness — that rule is already in
 * NOTES and it is the reason the whole set of materials is comparable. A
 * per-material exposure would make each world look fine on its own and make the
 * six of them look like six different renderers.
 */

export type MaterialFacts = {
    slug: string
    /** Metres one texture repeat covers. From pack.mm, never guessed here. */
    repeatMetres: number
    /** Mean albedo of the pack, linear. */
    albedo: THREE.Color
    tags: string[]
    category: string | null
}

export type DerivedEnvironment = {
    /** Two-stop gradient for the backdrop dome. */
    near: THREE.Color
    far: THREE.Color
    /** Colour of the light that fades in after the cut. */
    keyColour: THREE.Color
    keyIntensity: number
    /** Ambient fill. Sand in shadow is not dark; nor is anything else outdoors. */
    fillSky: THREE.Color
    fillGround: THREE.Color
    fillIntensity: number
    /** Above zero only for materials whose tags say they emit. */
    emissive: number
    emissiveColour: THREE.Color
}

/** Tags that mean "this material is a light source", not "this material is red". */
const EMISSIVE_TAGS = ["lava", "magma", "fire", "ember", "molten", "glow", "vulcan"]
/** Tags that mean "this is cold", which shifts the fill toward sky rather than bounce. */
const COLD_TAGS = ["ice", "snow", "frozen", "frost", "glacier", "winter"]

const hsl = (c: THREE.Color) => {
    const o = { h: 0, s: 0, l: 0 }
    c.getHSL(o)
    return o
}

/**
 * Build an environment for a material.
 *
 * Deterministic: the same pack always produces the same world, so a page's
 * background does not change between visits.
 */
export function deriveEnvironment(m: MaterialFacts): DerivedEnvironment {
    const { h, s, l } = hsl(m.albedo)
    const tags = m.tags.map((t) => t.toLowerCase())
    const emissive = tags.some((t) => EMISSIVE_TAGS.includes(t))
    const cold = tags.some((t) => COLD_TAGS.includes(t))

    /*
     * The backdrop.
     *
     * Hue rotated 40% of the way to the complement rather than the whole way:
     * a full complement is a colour-wheel exercise and reads as a poster, while
     * a partial rotation reads as light of a different temperature falling on
     * the same scene. Saturation is pulled well down because a backdrop that
     * competes with the subject is not a backdrop.
     */
    const backHue = (h + 0.2) % 1
    const backSat = Math.min(0.34, s * 0.55 + 0.06)
    // Inverse value, clamped away from both ends so nothing crushes or blows.
    const backLum = THREE.MathUtils.clamp(0.86 - l * 0.72, 0.10, 0.80)

    const near = new THREE.Color().setHSL(backHue, backSat * 0.7, backLum)
    const far = new THREE.Color().setHSL(backHue, backSat, THREE.MathUtils.clamp(backLum * 0.55, 0.05, 0.7))

    /*
     * The key keeps the material's own warmth but never its saturation — a light
     * as saturated as the surface it falls on cancels the surface's own colour,
     * which is how a red material under a red light reads as grey.
     */
    const keyColour = new THREE.Color().setHSL(h, Math.min(0.16, s * 0.3), 0.82)

    /*
     * Fill. Cold materials take more of theirs from the sky and less from
     * bounce, because snow and ice sit under an open sky and reflect it; warm
     * ones take more from the ground, because that is where their light has
     * been. This is the one place a tag changes a number rather than a colour,
     * and it is doing physics rather than styling.
     */
    const fillSky = new THREE.Color().setHSL(cold ? 0.58 : backHue, 0.16, 0.72)
    const fillGround = new THREE.Color().setHSL(h, Math.min(0.30, s * 0.6), THREE.MathUtils.clamp(l * 1.1, 0.15, 0.7))

    return {
        near,
        far,
        keyColour,
        // A dark material needs more light to reach the same place on the tone
        // curve. Solved from its own luminance instead of dialled per material.
        keyIntensity: THREE.MathUtils.clamp(2.6 / Math.max(0.18, l + 0.25), 1.6, 6.0),
        fillSky,
        fillGround,
        fillIntensity: cold ? 2.1 : 1.7,
        emissive: emissive ? 0.55 : 0,
        emissiveColour: new THREE.Color().setHSL(h, Math.min(0.9, s * 1.3 + 0.25), 0.5),
    }
}

/**
 * The backdrop dome.
 *
 * A gradient rather than an image, so it costs no bytes in a build that is
 * already over its payload budget, and so it can be any colour the material
 * asks for without shipping one HDRI per material.
 */
export function buildBackdrop(env: DerivedEnvironment, radius: number) {
    const geo = new THREE.SphereGeometry(radius, 32, 24)
    const mat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        toneMapped: true,
        uniforms: {
            uNear: { value: env.near },
            uFar: { value: env.far },
        },
        vertexShader: /* glsl */ `
            varying vec3 vDir;
            void main() {
              vDir = normalize(position);
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: /* glsl */ `
            uniform vec3 uNear;
            uniform vec3 uFar;
            varying vec3 vDir;
            void main() {
              // Vertical gradient, eased so the join has no visible band.
              float t = clamp(normalize(vDir).y * 0.5 + 0.5, 0.0, 1.0);
              t = t * t * (3.0 - 2.0 * t);
              gl_FragColor = vec4(mix(uFar, uNear, t), 1.0);
              // A ShaderMaterial gets NEITHER of these by default, and without
              // them linear values go into a buffer read as sRGB — which reads
              // as a badly chosen colour rather than a colour-space fault.
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }`,
    })
    const dome = new THREE.Mesh(geo, mat)
    dome.frustumCulled = false
    return { dome, geo, mat }
}
