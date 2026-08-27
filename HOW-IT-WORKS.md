# How it works, in plain language

No maths in this file. `PARALLAX.md` has the shader code and the exact numbers —
this one is the picture you need in your head before that file makes sense.

---

## 1. The cube is a menu

Six faces. Six web pages. You press a square, the camera flies into that square,
and it stops. Whatever material was on that square is now the background of the
page you are reading.

That is the whole product. Everything below is about making that one move
convincing.

---

## 2. The three different "parallaxes" — do not mix them up

The word gets used for three unrelated things in this project. Confusing them
cost real time, so here they are separately.

### Parallax A — depth *inside* the material (the resin look)

**The problem.** A texture is a photograph. Glue a photograph of bricks onto a
flat surface and it looks like wallpaper, because it is. Move your head and
nothing shifts. Your eyes know instantly.

**The old fix, and why it fails here.** Actually push the geometry in and out —
"displacement". Chop the surface into thousands of tiny triangles and raise each
one by how bright the height map is at that spot. Real bumps, real silhouette.

That does not work on a Rubik's cube. The cubelets have to be *exactly* the same
size or the cube stops looking assembled. Displacement makes each face swell
outward by however bright its height map happens to average — and six different
materials average six different amounts. Result: visibly different-sized
cubelets and uneven gaps. Pull the bias the other way and every cubelet shrinks
instead, opening the gaps. Push the scale up and it tears the rounded bevel
apart. More triangles does not help; 10 segments and 24 segments measured
pixel-identical, because the problem was never resolution.

**What is actually used: Parallax Occlusion Mapping.** The surface stays
perfectly flat. Not one vertex moves. Instead the shader **lies about which part
of the photograph to look at.**

Here is the trick in one sentence: *for every pixel, before reading the colour,
first walk a little way into the surface along the direction you are looking
from, and read the colour from where you end up instead.*

```
        your eye
          \
           \        <- the direction you're looking
            \
   ──────────x──────────   the flat surface. Normally you'd read the
             \             texture right here at point x.
      ░░░░░░░░\░░░░░░
      ▓▓▓▓▓▓▓▓▓X▓▓▓▓▓      the imaginary height field, from height.webp
                 ^
                 but the ray hits the "surface" HERE, so read the
                 colour, roughness, normal and shadow at this spot
```

Why that reads as depth: when you move, the high parts slide one way and the low
parts slide the other, by different amounts. In the real world *only depth
produces that*. Your visual system has no other explanation available, so it
concludes depth. It is not a shading trick — it is a motion trick, which is why
it survives movement when a normal map does not.

**The march.** The shader takes 16 fixed steps down that ray, checking at each
one whether it has gone below the height field yet. When it crosses, it stops
and reads there.

Two details that look like they should be optimisations and are actually bugs:

- **You may not `break` out of the loop early.** It feels obviously right — once
  you have hit, stop stepping. But the GPU works out texture sharpness by
  comparing neighbouring pixels, and it can only do that if every pixel ran the
  *same* instructions. Let one pixel exit at step 4 and its neighbour at step 11
  and the sharpness calculation becomes garbage. The whole surface goes
  shimmery. So all 16 steps always run and the result is just kept in a
  variable.
- **You may not fade the effect out at glancing angles.** The standard fix for
  the stretching you get when looking along a surface is to fade the parallax
  away near the edges. It fades *visibly* — you can watch the depth drain out of
  the face as it turns. Instead the maths is clamped so the offset can never
  blow up, and the depth stays constant right to the edge.

**Self-shadowing.** After finding the hit point, the shader takes 6 more steps
back toward the sun. If anything is in the way, that pixel is in shadow. This is
what stops the surface looking like a sticker of a bumpy thing and starts it
looking like an actually bumpy thing — mortar lines go dark on the side away
from the light, and they change as the cube turns.

**The fade with distance.** How much of the screen one texture pixel covers is
measured every frame. Far away, one texture pixel is smaller than a screen
pixel, and marching into detail nobody can see is pure cost and pure shimmer. So
the effect fades out with that measurement, and the same measurement drives the
texture sharpening. Both are keyed to *apparent* size, not to distance, so it
behaves correctly however you scale the cube.

### Parallax B — the cube turning (this one is real)

When you drag the cube, you genuinely move the camera around a genuinely 3D
object. This is not a trick at all and needs no explanation. It matters only
because it is what makes Parallax A convincing: A only pays off when B is
happening.

### Parallax C — the page background moving as you scroll

You have landed. The tile fills the screen. As you scroll the article, the
camera **slides sideways across the tile** by 5% of the tile's width.

Note *sideways*, not closer. Sliding keeps the camera the same distance from the
surface, so the relief shifts against itself — Parallax A doing its job — while
the material never changes apparent size. Push in instead and it zooms, and a
background that zooms while you read has stopped being a background.

5% is deliberately tiny. A background has to lose every argument with the text in
front of it. It is also bounded: slide further than the tile's own edge and the
cube's black body comes into frame.

---

## 3. What a "depth texture" actually is

A material pack from ambientCG is not one image. It is five or six greyscale and
colour images that describe different physical properties of the same patch of
the world:

| file | what it means | who reads it |
|---|---|---|
| `color` | what colour it is | everything |
| `roughness` | polished vs matte, per pixel | the lighting |
| `normal` | which way each point *faces* | the lighting |
| **`height`** | **how high or low each point is** | **the parallax march** |
| `ao` | crevices that self-darken | the lighting |
| `metalness` | metal vs not | the lighting |

`height.webp` is just a black-and-white image. White = high, black = low. It
never moves anything. It is only ever *read* — it is the imaginary landscape the
view ray walks down into.

**One rule about these files is silent when you break it.** Only `color` may be
tagged as sRGB. The others are *data*, not pictures. Tag a roughness map sRGB
and every value in it is quietly bent through a colour curve. Nothing errors.
The surface just looks subtly wrong forever.

**A second one.** Always ship a metalness map even for materials that have no
metal in them — a black one. Then bind it always and let the map decide. Skip it
and a gold pack renders as flat cream paint, because the code path that makes
metal reflect the environment never runs.

---

## 4. Why there is no "second scene" any more

The original design cut from the cube to a separate 3D world. The two frames
either side of that cut had to be *identical* or you see a jump instead of a
match cut.

An enormous amount of machinery was built to make that true: a wall built at the
material's real physical size, lights cloned out of the cube scene and re-aimed,
an environment computed from the material's own colour, the exact patch of
texture the pressed square was showing used as the starting point, per-face
handedness worked out from the geometry. It got to correlation 0.82–0.98 on five
faces of six.

Then the obvious thing: **stop flying to a copy of the tile and just stay on the
tile.** Nothing to match, so nothing can mismatch. That deleted the desert, the
terrain generator, the vista search, the sky, the fog and three tools.

The honest cost, stated plainly: a real square is 57 mm wearing a 512-pixel
texture, so filling a screen with it is a genuine magnification and it is softer
than a purpose-built surface would have been. The parallax and the colour grade
carry what resolution cannot. `?world2=1` still builds the old separate world if
you ever want that ceiling raised — it works, it is just no longer the default.

---

## 5. The thing that went wrong most often

Numbers passing while the picture was obviously wrong. Every single time, the
metric was too narrow — not the render being fine.

- A curve-fitting check reported a 36-pixel *shift* as a 19% *scale error*,
  because that particular metric has no concept of position at all. An afternoon
  went into hunting a scale bug that did not exist.
- Ice scored 0.082 correlation — apparent total failure. Its actual brightness
  is 0.09; the frame is nearly black. A correlation coefficient on a near-black
  image measures nothing whatsoever.
- Five different tests returned byte-identical results and it looked like a
  finding. The dev server had died, and every test was silently re-measuring the
  previous run's screenshots still sitting on disk.

So: **render it, open the image, and look at it.** If a person says it looks
wrong and the numbers disagree, the numbers are measuring the wrong thing — go
find out which band or which transform they are blind to.
