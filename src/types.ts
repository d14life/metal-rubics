/**
 * One face's material, as data. Every field is live-editable from the picker,
 * and the six that ship live in `src/faceSets.json` — so the choice of material
 * is a decision on disk, not a constant buried in the renderer.
 *
 * `slug` names a baked pack folder under public/textures, namespaced by source
 * (`ph-` Poly Haven, `acg-` ambientCG).
 */
export type FaceSet = {
  face?: string
  slug: string
  /** Tiles across the WHOLE cube face, not per cubelet: 1 = one continuous image. */
  repeat: number
  /** Albedo exposure. Applied in-shader AFTER saturation, so it cannot desaturate. */
  gain: number
  /** Saturation about luma. Above 1 puts back what the tone curve takes out. */
  sat: number
  /** Contrast about mid grey, applied to the albedo only. */
  contrast: number
  rough: number
  normal: number
  height: number
  metal: number
  envInt: number
  clearcoat: number
  clearcoatRough: number
  transmission: number
  thickness: number
  ior: number
  sheen: number
  sheenTint: string
  /**
   * Parallax occlusion depth, in UV units. Real surface relief that never
   * moves a vertex — the only way to get depth here without changing the
   * cubelet's dimensions. 0 disables the march entirely.
   */
  pom?: number
  /**
   * How hard the relief shadows itself, 0-1. Parallax alone gives depth with no
   * weight: every crevice stays as bright as every ridge. This is what puts a
   * dark side on the ridges.
   */
  pomShadow?: number
  /**
   * Volume absorption, the way Blender's Volume Absorption node does it: light
   * loses this colour the further it travels INSIDE the solid, so a thick part
   * goes deep blue while a thin edge stays clear. It is the difference between
   * glass that happens to be tinted and ice that has depth — and it is the one
   * thing a surface-only material cannot fake, because the effect depends on
   * path length through the object, not on which pixel you are looking at.
   *
   * Raster ignores both; the path tracer honours them.
   */
  attenuationColor?: string
  /** Distance in world units over which attenuationColor is fully absorbed. */
  attenuationDistance?: number
  /** UV drift per second: [u, v]. Moves every map, so relief moves too. */
  flow: [number, number]
  /** UV drift on the normal map only — reads as wind, not as sliding. */
  windNormal: [number, number]
}

/**
 * The lighting environment. One HDRI does more for a render than any material
 * slider: it is the only thing in the scene carrying values above white, which
 * is what a specular highlight is a reflection of.
 */
export type Env = {
  /** Path under public/. Empty string keeps the painted gradient fallback. */
  hdri: string
  intensity: number
  /** Yaw in degrees — turns every highlight on every face at once. */
  rotation: number
}
