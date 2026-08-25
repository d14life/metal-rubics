import * as THREE from "three"

/**
 * Bake v1's albedo grade and edge wear into real textures.
 *
 * v1 does all of its colour work inside `onBeforeCompile` — saturation about
 * luma, then contrast, then gain, then a worn rim and a dark sticker lip. The
 * path tracer never runs `onBeforeCompile`; it reads `map`, `normalMap`,
 * `roughnessMap` and `metalnessMap` straight off the material and traces with
 * its own shader. So a traced frame showed the RAW pack colours: lava without
 * its 1.45 gain, brick without its 1.35 saturation, snow without the 0.5 that
 * stops it reading blue twice. That is the whole reason v2 looked flatter than
 * v1 despite computing better light.
 *
 * The fix is not to re-grade by eye for the tracer — that would leave two
 * definitions of the same look, free to drift apart. It is to run the SAME
 * arithmetic once, offline, into a texture, so both renderers are looking at
 * one source of truth.
 *
 * Two details make this exact rather than approximate:
 *
 * - The UVs span the whole face, so a texel's own UV is all the edge-wear term
 *   needs: `fract(uv * 3)` is position inside a tile. Baking it is not an
 *   approximation of the shader, it is the same expression.
 * - The grade is defined on LINEAR values, because in the shader it runs after
 *   the sRGB decode. Sampling an sRGB-tagged texture already returns linear and
 *   writing into an sRGB target re-encodes automatically, so the maths is
 *   applied unchanged and the round trip closes with no manual conversion at
 *   either end. Adding one is a double encode, and it looks like a bad grade
 *   rather than like the colour-space bug it is.
 */

const GRADE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uSrc;
uniform float uSat;
uniform float uContrast;
uniform float uGain;
uniform float uWear;
uniform float uIsColor;

void main() {
  vec4 src = texture2D(uSrc, vUv);

  // Distance to the nearest tile border, exactly as the live shader computes it.
  vec2 cell = fract(vUv * 3.0);
  float toEdge = min(min(cell.x, 1.0 - cell.x), min(cell.y, 1.0 - cell.y));
  float wear = (1.0 - smoothstep(0.0, 0.16, toEdge)) * uWear;

  if (uIsColor > 0.5) {
    vec3 c = src.rgb;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, uSat);
    c = (c - 0.5) * uContrast + 0.5;
    c = max(c * uGain, 0.0);
    // A worn rim is scuffed open, so it is paler.
    c *= 1.0 + wear * 0.22;
    // And a tile set into a frame has a thin dark self-shadow at the step.
    float lip = 1.0 - smoothstep(0.0, 0.014, toEdge);
    c *= 1.0 - lip * uWear * 0.34;
    // Write LINEAR. WebGL2 converts on the way into an sRGB framebuffer by
    // itself, so encoding here as well is a double encode — measured as lava
    // blown to yellow and sand washed pale, which reads exactly like a bad
    // grade rather than like a colour-space bug. Sampling an sRGB texture
    // already returned linear, so the round trip is closed either way.
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), src.a);
  } else {
    // Roughness is DATA. No colour space, no grade — only the worn rim, which
    // scatters wider than the polished middle.
    float r = min(1.0, src.r + wear * 0.30);
    gl_FragColor = vec4(r, r, r, 1.0);
  }
}
`

const GRADE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

export type GradeValues = { sat: number; contrast: number; gain: number; wear: number }

/** Everything this module allocates, so a rebuild can hand it all back. */
export class GradeBaker {
    private quad: THREE.Mesh
    private scene = new THREE.Scene()
    private camera = new THREE.Camera()
    private material: THREE.ShaderMaterial
    private targets: THREE.WebGLRenderTarget[] = []
    private cache = new Map<string, THREE.Texture>()
    /**
     * Graded material CLONES, kept by identity.
     *
     * Handing the tracer a fresh clone on every rebuild changes every material
     * uuid, which makes it re-collect and re-pack every texture into its array
     * — 30 maps at 1024 square, copied again for a rotation that changed
     * nothing about the materials. Returning the same instances lets it skip
     * the whole step.
     */
    private clones = new Map<string, THREE.Material>()

    constructor(private renderer: THREE.WebGLRenderer) {
        this.material = new THREE.ShaderMaterial({
            vertexShader: GRADE_VERT,
            fragmentShader: GRADE_FRAG,
            uniforms: {
                uSrc: { value: null },
                uSat: { value: 1 },
                uContrast: { value: 1 },
                uGain: { value: 1 },
                uWear: { value: 0 },
                uIsColor: { value: 1 },
            },
            depthTest: false,
            depthWrite: false,
        })
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
        this.quad.frustumCulled = false
        this.scene.add(this.quad)
    }

    private bake(src: THREE.Texture, g: GradeValues, isColor: boolean, key: string) {
        const hit = this.cache.get(key)
        if (hit) return hit

        const img = src.image as { width?: number; height?: number } | undefined
        const w = img?.width ?? 1024
        const h = img?.height ?? 1024
        const target = new THREE.WebGLRenderTarget(w, h, {
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
            // sRGB storage for colour so the tracer's decode is the inverse of
            // our encode; roughness stays raw because it is not a colour.
            colorSpace: isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace,
            depthBuffer: false,
            stencilBuffer: false,
        })
        target.texture.wrapS = src.wrapS
        target.texture.wrapT = src.wrapT
        target.texture.repeat.copy(src.repeat)
        target.texture.offset.copy(src.offset)
        target.texture.anisotropy = src.anisotropy
        target.texture.generateMipmaps = true
        target.texture.minFilter = THREE.LinearMipmapLinearFilter
        target.texture.magFilter = THREE.LinearFilter

        const u = this.material.uniforms
        u.uSrc.value = src
        u.uSat.value = isColor ? g.sat : 1
        u.uContrast.value = g.contrast
        u.uGain.value = g.gain
        u.uWear.value = g.wear
        u.uIsColor.value = isColor ? 1 : 0

        const prevTarget = this.renderer.getRenderTarget()
        this.renderer.setRenderTarget(target)
        this.renderer.render(this.scene, this.camera)
        this.renderer.setRenderTarget(prevTarget)
        // Mipmaps have to be built AFTER the draw, or the chain holds whatever
        // the target was cleared to and every distant tile reads as flat grey.
        this.renderer.initTexture(target.texture)

        this.targets.push(target)
        this.cache.set(key, target.texture)
        return target.texture
    }

    /**
     * A copy of `material` whose maps already carry the grade, safe to hand to
     * a renderer that cannot run our shader injection.
     */
    graded(material: THREE.Material, id: string): THREE.Material {
        const src = material as THREE.MeshPhysicalMaterial
        const grade = (material.userData?.grade ?? null) as
            | { uSat: { value: number }; uContrast: { value: number }; uGain: { value: number }; uWear: { value: number } }
            | null
        if (!grade || !src.map) return material

        const g: GradeValues = {
            sat: grade.uSat.value,
            contrast: grade.uContrast.value,
            gain: grade.uGain.value,
            wear: grade.uWear.value,
        }
        const cloneKey = `${src.uuid}|${g.sat}|${g.contrast}|${g.gain}|${g.wear}`
        const cached = this.clones.get(cloneKey)
        if (cached) return cached

        const out = src.clone()
        out.map = this.bake(src.map, g, true, `${id}|c|${g.sat}|${g.contrast}|${g.gain}|${g.wear}`)
        if (src.roughnessMap) {
            out.roughnessMap = this.bake(src.roughnessMap, g, false, `${id}|r|${g.wear}`)
        }
        this.clones.set(cloneKey, out)
        return out
    }

    dispose() {
        for (const m of this.clones.values()) m.dispose()
        this.clones.clear()
        for (const t of this.targets) t.dispose()
        this.targets = []
        this.cache.clear()
        this.quad.geometry.dispose()
        this.material.dispose()
    }
}
