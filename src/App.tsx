import { useEffect, useState } from "react"
import MetalRubics from "./components/fx/MetalRubics"
import S101Sign from "./components/fx/S101Sign"
import S101Turntable from "./components/fx/S101Turntable"
import Picker from "./picker/Picker"
import DEFAULT_FACE_SETS from "./faceSets.json"
import SIGN_LOOKS from "./signLooks.json"
import type { Env, FaceSet } from "./types"

const COPY = {
  ru: { main: ["Изменим ", "ДНК", " ваших инструментов"], sub: "We change the DNA of your instruments", enter: "Войти" },
  en: { main: ["We change the ", "DNA", " of your instruments"], sub: "Изменим ДНК ваших инструментов", enter: "Enter" },
}

// Scenario switches, so the screenshot harness can kill one effect at a time
// and compare. Read once at load; the shipping frame passes none of them.
const q = new URLSearchParams(location.search)
const num = (k: string, d?: number) => (q.has(k) ? Number(q.get(k)) : d)
// `?model=s101` puts the 101 solutions sign in the cube's place, wearing the
// same six FaceMaterials so the picker works on it unchanged.
const MODEL = q.get("model") ?? "cube"

export default function App({ v2 = false }: { v2?: boolean }) {
  const [lang, setLang] = useState<"ru" | "en">("ru")
  // `?look=ice` starts the sign on glass rather than on the cube's six worlds.
  // The cube's sets are a terrible first impression for a sign — grass and lava
  // on a piece of signage — and ice is what this one is actually made of.
  const LOOK = q.get("look") ?? (MODEL === "s101" ? "ice" : "")
  const START = (SIGN_LOOKS.find((l) => l.name === LOOK)?.sets as FaceSet[] | undefined)
    ?? (DEFAULT_FACE_SETS as FaceSet[])
  const [sets, setSets] = useState<FaceSet[]>(START)
  // `?hdri=none` falls back to the painted gradient, which is the A/B that
  // shows what real HDR lighting is actually worth.
  const [env, setEnv] = useState<Env>({
    hdri: q.get("hdri") === "none" ? "" : `hdri/${q.get("hdri") ?? "photo_studio_01"}.hdr`,
    intensity: num("envi", 1)!,
    rotation: num("envr", 0)!,
  })
  const DEV = import.meta.env.DEV
  const [picking, setPicking] = useState(DEV && q.get("pick") === "1")
  const t = COPY[lang]

  // `M` opens the picker, Escape closes it. A query param alone would mean
  // reloading to get at it, and a reload loses whatever was being tuned.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if ((e.key === "m" || e.key === "M") && DEV) setPicking((v) => !v)
      if (e.key === "Escape") setPicking(false)
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [])

  return (
    <main className="door" data-picking={picking || undefined}>
      <header>
        <div className="wordmark">Solutions<span>101</span></div>
        <div className="lang">
          {(["ru", "en"] as const).map((l) => (
            <button key={l} onClick={() => setLang(l)} aria-pressed={lang === l}>
              {l.toUpperCase()}
            </button>
          ))}
          {DEV && <button className="pk-open" onClick={() => setPicking(true)}>MATERIALS</button>}
        </div>
      </header>

      <div className="stage">
        {MODEL === "s101" && q.get("render") === "1" ? (
          <S101Turntable />
        ) : MODEL === "s101" ? (
          <S101Sign sets={sets} env={env} tile={num("tile", 1)} pomScale={num("pom", 1)} />
        ) : (
        <MetalRubics
          colorMode="materials"
          gap={3}
          rotation={{ x: num("pitch", 0)!, y: num("yaw", 11)!, z: 0 }}
          sizePercent={100}
          faceSets={sets}
          hdri={env.hdri}
          envIntensity={env.intensity}
          envRotation={env.rotation}
          ao={q.get("ao") ?? undefined}
          aa={q.get("aa") ?? undefined}
          dof={q.get("dof") ?? undefined}
          exposure={num("ev")}
          specAA={num("saa")}
          wear={num("wear")}
          tile={num("tile")}
          lod={num("lod")}
          bg={q.get("bg") ?? undefined}
          bgBlur={num("bgblur")}
          bgIntensity={num("bgi")}
          bloom={num("bloom")}
          bloomThreshold={num("bloomt")}
          tonemap={q.get("tm") ?? undefined}
          bevel={num("bevel")}
          pathTrace={v2 || q.get("pt") === "1"}
          ptBounces={num("ptb")}
          ptSamples={num("pts")}
          ptScale={num("ptr")}
          fillOn={num("fill")}
          bounceOn={num("bounce")}
          aoRadius={num("aor")}
          aoScale={num("aos")}
          aoThickness={num("aot")}
          segments={num("seg")}
          pixelRatio={num("pr")}
          pixelBudget={num("pxbudget")}
          world={q.get("world") ?? undefined}
          tile9={num("tile9")}
          disp={num("disp")}
          pom={num("pom")}
          cameraDistance={num("dist")}
          keyOn={num("key")}
          rimOn={num("rim")}
          kickOn={num("kick")}
          scramble={q.get("scramble") !== "0" && !picking}
          freeze={q.get("freeze") === "1"}
          poseFace={q.has("face") ? Number(q.get("face")) : undefined}
        />
        )}
      </div>

      {/* Photographic finish. Deliberately CSS and not a render pass: anything
          composited on top must bypass the tone mapper, or the grade lands
          twice — which is the one regression no material work can recover. */}
      {/* `?fx=0` removes both. The grain is a fixed-size CSS tile, so it does
          NOT scale with deviceScaleFactor — a 4x reference render downsamples
          it to mush while a 2x render keeps it at full strength. Any metric
          comparing the two then measures grain, not the render. That
          invalidated an anti-aliasing measurement before it was noticed. */}
      {(v2 || q.get("pt") === "1") && <TraceHud />}
      {q.get("fx") !== "0" && <div className="vignette" aria-hidden="true" />}
      {q.get("fx") !== "0" && <div className="grain" aria-hidden="true" />}

      <footer>
        <p className="line">
          {t.main[0]}
          <b>{t.main[1]}</b>
          {t.main[2]}
        </p>
        <p className="sub">{t.sub}</p>
        <button className="enter">{t.enter}</button>
      </footer>

      {DEV && picking && (
        <Picker
          sets={sets}
          onChange={setSets}
          env={env}
          onEnv={setEnv}
          onClose={() => setPicking(false)}
        />
      )}
    </main>
  )
}

/**
 * Sample counter for the traced frame.
 *
 * Without it the hybrid is invisible: the image simply gets quietly better and
 * a viewer cannot tell whether anything is happening, or whether it has
 * finished. Showing the count also makes the demo falsifiable — if it says
 * converged and the image is still noisy, the claim is wrong on its face.
 */
function TraceHud() {
  const [pt, setPt] = useState<{ tracing: boolean; samples: number; converged: boolean; preparing: boolean } | null>(null)
  useEffect(() => {
    let id = 0
    const tick = () => {
      setPt((window as any).__pt ?? null)
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [])
  if (!pt) return null
  return (
    <div className="trace-hud" data-state={pt.preparing ? "prep" : pt.converged ? "done" : pt.tracing ? "tracing" : "raster"}>
      <span className="dot" aria-hidden="true" />
      {pt.preparing
        ? "preparing renderer · first visit only"
        : pt.tracing
          ? pt.converged
            ? `converged · ${pt.samples} samples`
            : `tracing · ${pt.samples}`
          : "raster · drag to move"}
    </div>
  )
}
