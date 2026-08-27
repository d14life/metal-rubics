/**
 * Sand, computed rather than photographed.
 *
 * The pack that was here is a 512 px photograph of about a square metre of
 * ground. On a 57 mm cube face it is magnified roughly 4.7x, and on a desert it
 * tiles — so the two failure modes are "blurry" close up and "obviously
 * repeating" far away, and no amount of grading fixes either. A procedural
 * surface has neither: it is evaluated per pixel, so it is sharp at any
 * magnification and never repeats.
 *
 * ## What the reference implementations actually do
 *
 * The canonical one is Journey (John Edwards, GDC 2013), and the thing worth
 * taking from it is the SPLIT rather than any single number. Sand is not one
 * material with one BRDF; it is four separate optical effects that happen to
 * share a surface, and leaving any of them out is what makes procedural sand
 * read as orange plastic:
 *
 *   diffuse       the bulk colour, Lambertian
 *   ocean spec    a broad Blinn-Phong sheen. Sand at a distance behaves like a
 *                 liquid surface, and this is what carries that
 *   rim           Fresnel at grazing angles, so a crest separates from the sky
 *   glitter       individual grains catching the sun — NOT a power function.
 *                 A random microfacet per pixel, fired only when its reflection
 *                 happens to point at the eye
 *
 * Two combination rules from the same source, both of which matter:
 * rim and ocean specular are combined with **max**, not added, or the two
 * saturate together and the dune goes white at the crest. Glitter IS added, and
 * is allowed to exceed 1 so the bloom pass can catch it.
 *
 * ## The geology, because guessing these is what makes it look wrong
 *
 * Aeolian ripples are a few centimetres to about 10 cm crest to crest, and
 * under 4 cm tall. They are ASYMMETRIC in exactly the way the dunes they sit on
 * are — a long windward slope of 1-8 degrees, a brink, then a lee face at the
 * angle of repose, 32-36 degrees. Crests run perpendicular to the wind.
 *
 * And the cue that does the most work for the least code: sediment climbs the
 * stoss slope, and at the brink it AVALANCHES. A slipface is freshly collapsed
 * sand, so it is smooth — **ripples must fade out on the steep side.** A dune
 * with ripples running evenly over its slipface reads as a noise field wrapped
 * round a hill, and that is the single most common tell in procedural sand.
 *
 * ## Why everything here is a function of UV
 *
 * The transition this scene is built around cuts from a cube tile to a desert
 * and the two frames have to be the same image. That works because both sides
 * read the same texture coordinate. A procedural surface driven by WORLD
 * position would break it instantly — the cube is 57 mm and the desert is 260 m
 * — so every function below takes `uv` and nothing else. One UV unit is one
 * cube face on the tile and the material's own repeat size in metres, and the
 * portal already guarantees those coincide at the cut.
 *
 * Sources:
 *   Sand Rendering in Journey, John Edwards, GDC 2013
 *   https://www.alanzucconi.com/2019/10/08/journey-sand-shader-1/  (breakdown)
 *   https://geo.libretexts.org/Bookshelves/Sedimentology/Introduction_to_Fluid_Motions_and_Sediment_Transport_(Southard)/12:_Bed_Configurations_Generated_by_Water_Flows_and_the_Wind/12.07:_Wind_Ripples_and_Eolian_Dunes
 */

/** Metres per UV unit on the ground. Kept in step with terrain.ts by the caller. */
export const SAND_UV_METRES = 0.9

/**
 * Ripples per UV unit.
 *
 * Solved from the geology rather than dialled: at 2.9 m per UV unit, a 9 cm
 * ripple wavelength is 2.9 / 0.09 = 32 crests across one unit.
 */
export const SAND_RIPPLES_PER_UV = Math.round(SAND_UV_METRES / 0.09)

/**
 * Ripple height, in UV units.
 *
 * 1.4 cm, which is inside the measured "under 4 cm" and toward the low end
 * because these are fine dune-crest ripples rather than coarse granule ripples.
 */
export const SAND_RIPPLE_HEIGHT = 0.014 / SAND_UV_METRES

export const SAND_GLSL = /* glsl */ `
uniform float uSand;
uniform vec2  uSandWind;
uniform float uSandRipples;
uniform float uSandRippleH;
uniform float uSandGrain;
uniform float uSandGlitter;
uniform float uSandSheen;
uniform float uSandRim;
uniform vec3  uSandPale;
uniform vec3  uSandDark;
uniform vec3  uSandSpecCol;

// --- noise ------------------------------------------------------------------
// Hash rather than a texture: a texture would reintroduce exactly the tiling
// and the resolution ceiling this file exists to remove.
float sHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p.yx + 45.32);
  return fract(p.x * p.y);
}
float sNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = sHash(i);
  float b = sHash(i + vec2(1.0, 0.0));
  float c = sHash(i + vec2(0.0, 1.0));
  float d = sHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 2.0 - 1.0;
}
float sFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * sNoise(p); p *= 2.03; a *= 0.5; }
  return v;
}

uniform vec3  uSandUp;

/**
 * How much this pixel is an avalanche face, 0 to 1.
 *
 * Wiping the ripples off the slipface is the cue that does the most work here
 * (see the header), and it needs to know which way is up — which a cube face
 * does not have. World up is meaningless on a 57 mm tile standing on its side:
 * measured against it, a tile on the +x face reads as a vertical cliff and
 * loses every ripple, and the cut breaks for five of the six squares.
 *
 * So the up axis is supplied. The desert passes world up in view space. The
 * cube passes nothing, and a zero vector means "this surface IS the ground" —
 * which is exactly what a tile is standing in for. At the cut the desert's
 * arrival pan is flat and the tile is flat, so both sides return 0 and agree
 * without either being special-cased.
 *
 * The fade runs from about 12 degrees to about 33 — the angle of repose, where
 * sand stops holding and starts avalanching.
 */
float sandSlipface(vec3 N) {
  if (dot(uSandUp, uSandUp) < 0.5) return 0.0;
  float steep = 1.0 - clamp(dot(normalize(N), normalize(uSandUp)), 0.0, 1.0);
  return smoothstep(0.02, 0.17, steep);
}

/**
 * One ripple across one wavelength: 0 in the trough, 1 at the crest.
 *
 * Asymmetric, because a ripple is a dune in miniature. LEE is the share of
 * the wavelength taken by the avalanche face; the rest is the long windward
 * climb. Squaring-ish the windward side puts the steepest part just below the
 * brink, which is where wind actually builds it.
 */
float sandRipple(float p) {
  const float LEE = 0.24;
  float brink = 1.0 - LEE;
  float stoss = pow(clamp(p / brink, 0.0, 1.0), 1.4);
  float lee = 1.0 - (p - brink) / LEE;
  float w = smoothstep(brink - 0.05, brink + 0.05, p);
  return mix(stoss, lee, w);
}

/**
 * Sand height at a UV, in UV units.
 *
 * smooth is the slipface mask: 0 on flat ground, 1 on a freshly avalanched
 * face, where the ripples are wiped out and only the grain remains.
 */
float sandHeight(vec2 uv, float smoothed) {
  vec2 w = uSandWind;
  vec2 a = vec2(-w.y, w.x);
  float along  = dot(uv, w) * uSandRipples;
  float across = dot(uv, a) * uSandRipples;

  // Crests wander. Driven by position ALONG the crest so a whole crest bends as
  // one line, which is what separates a ripple field from a noise field.
  along += sFbm(vec2(across * 0.10, along * 0.02)) * 0.75;

  // Ripples come in patches with bare sand between them.
  float amp = 0.40 + 0.60 * smoothstep(-0.4, 0.5, sFbm(vec2(across, along) * 0.055));
  float h = sandRipple(fract(along)) * amp;

  // A weaker second set at an angle: one wind never rules a whole dune field,
  // and a single perfectly parallel set reads as corrugated iron.
  vec2 w2 = normalize(w + vec2(0.55, -0.35));
  float along2 = dot(uv, w2) * uSandRipples * 0.63;
  h += sandRipple(fract(along2 + sFbm(uv * 3.0) * 0.4)) * 0.30;

  // The avalanche face wipes the ripples out.
  h *= 1.0 - smoothed;

  // Grain. Always present, including on a slipface.
  h += sFbm(uv * uSandRipples * 22.0) * uSandGrain;
  return h * uSandRippleH;
}

/** Tangent frame from screen derivatives — no tangent attribute needed. */
mat3 sandTBN(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)));
  return mat3(T * invmax, B * invmax, N);
}

/** Tangent-space normal from the analytic height. */
vec3 sandNormal(vec2 uv, float smoothed) {
  // The step follows the ripple spacing rather than being a constant, so the
  // gradient is sampled at the scale the structure actually lives at.
  float e = 0.35 / uSandRipples;
  float h0 = sandHeight(uv, smoothed);
  float hx = sandHeight(uv + vec2(e, 0.0), smoothed);
  float hy = sandHeight(uv + vec2(0.0, e), smoothed);
  return normalize(vec3(-(hx - h0) / e, -(hy - h0) / e, 1.0));
}

/**
 * Albedo.
 *
 * Sand is not one colour. It is mostly pale quartz with a scatter of darker
 * heavy minerals — magnetite, ilmenite — which is why real sand photographs as
 * speckled rather than flat. Two tones mixed by noise at grain scale, plus a
 * height term so troughs sit darker: light that reaches the bottom of a ripple
 * has bounced at least once.
 */
vec3 sandAlbedo(vec2 uv, float h) {
  /*
   * The mix is DELIBERATELY narrow, and the first version was not.
   *
   * A wide smoothstep over the noise gives hard two-tone speckle, and rendered
   * at the cut it came out as tiger fur — black and tan bands with white flecks.
   * The mistake is a category one rather than a numeric one: on real sand the
   * colour is nearly uniform and ALL the structure comes from the light. An
   * albedo that carries the structure competes with the shading instead of
   * receiving it, so the relief stops reading as relief.
   *
   * So the two tones are close together and the mix is gentle. The mineral
   * scatter is meant to be just visible at arm's length and invisible at ten
   * metres, which is what quartz with a little magnetite in it actually does.
   */
  float mineral = clamp(0.5 + 0.42 * sFbm(uv * uSandRipples * 14.0), 0.0, 1.0);
  vec3 base = mix(uSandDark, uSandPale, mineral);
  // Larger-scale tonal drift, so a wide shot is not one flat colour.
  base *= 0.96 + 0.08 * (sFbm(uv * 1.7) * 0.5 + 0.5);
  // Ambient occlusion from the relief itself. Shallow: a ripple trough is a
  // couple of centimetres deep, not a crevice.
  float ao = 0.90 + 0.10 * smoothstep(-0.4, 1.0, h / max(1e-5, uSandRippleH));
  return base * ao;
}

/**
 * The three specular layers, returned as light to ADD to the shaded colour.
 *
 * N and V are in view space; L points TO the key light in view space.
 */
vec3 sandSpecular(vec3 N, vec3 V, vec3 L, vec2 uv) {
  // Ocean specular: broad Blinn-Phong. The exponent is low on purpose — a tight
  // highlight reads as wet plastic, a broad one reads as a field of grains all
  // catching a little.
  vec3 H = normalize(V + L);
  float ocean = pow(max(0.0, dot(N, H)), 26.0) * uSandSheen;

  // Rim: Fresnel at grazing angles, which is what lets a crest separate from
  // the sky behind it.
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * uSandRim;

  // MAX, not sum. Adding them saturates the crest to white — this is the one
  // combination rule the reference implementation is emphatic about.
  vec3 broad = uSandSpecCol * max(ocean, rim);

  // Glitter: a random microfacet per pixel. Not a power function — a grain
  // either happens to be pointing at you or it does not, so the term is a
  // THRESHOLD. Using reflect() rather than a raw random keeps it stable frame
  // to frame instead of crawling.
  vec3 G = normalize(vec3(
    sNoise(uv * uSandRipples * 90.0),
    sNoise(uv * uSandRipples * 90.0 + 37.0),
    1.4
  ));
  G = normalize(sandTBN(N, -vViewPosition, uv) * G);
  float RdotV = max(0.0, dot(reflect(-L, G), V));
  // Rare and bright, not a general sparkle: a grain either happens to be
  // pointing at you or it does not. A wide threshold turns the whole surface to
  // static, which is what 0.86 did.
  float glitter = smoothstep(0.965, 1.0, RdotV) * uSandGlitter;

  return broad + uSandSpecCol * glitter;
}
`

