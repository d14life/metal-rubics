/**
 * Material picker.
 *
 * The rule this exists to enforce: nothing goes on the cube that has not been
 * looked at first. It browses 2,854 CC0 materials from Poly Haven and
 * ambientCG using each library's own rendered preview — the honest "before" —
 * bakes the chosen one on demand, and applies it to a face live.
 *
 * Dev-only. It talks to the endpoints in tools/vite-textures.mjs, which is not
 * present in a production build.
 */

import { useEffect, useMemo, useRef, useState } from "react"
import type { Env, FaceSet } from "../types"

type Hdri = {
    id: string
    name: string
    file: string
    kb: number
    ev: number | null
    thumb: string
    author: string
}

type Asset = {
    s: "ph" | "acg"
    i: string
    n: string
    c: string
    t: string
    m: number | null
    p: number
    k: string
    th: string
}

/** The maps a material needs. AO is derived at bake time where a pack ships none. */
const COMPLETE = ["color", "roughness", "normal", "height"]

/**
 * Slot labels. The cube's are its six faces; the sign routes the same six slots
 * differently (its wordmark takes the never-seen back slot so it can differ from
 * the numerals), so cube names on the sign point at the wrong thing — which is
 * exactly how you end up unable to find where `solutions` is set.
 */
const CUBE_FACES = ["+X right", "−X left", "+Y top", "−Y bottom", "+Z front", "−Z back"]
const SIGN_FACES = ["101", "solutions"]
const FACE_NAMES =
    new URLSearchParams(location.search).get("model") === "s101" ? SIGN_FACES : CUBE_FACES

/** Sliders, in the order they matter when a material looks wrong. */
const KNOBS: Array<{ key: keyof FaceSet; label: string; min: number; max: number; step: number; hint: string }> = [
    { key: "sat", label: "saturation", min: 0, max: 2.5, step: 0.01, hint: "about luma, so it cannot brighten" },
    { key: "gain", label: "exposure", min: 0.2, max: 2.5, step: 0.01, hint: "applied after saturation" },
    { key: "contrast", label: "contrast", min: 0.4, max: 2, step: 0.01, hint: "albedo only, about mid grey" },
    { key: "repeat", label: "tiling", min: 0.25, max: 8, step: 0.25, hint: "tiles across the whole face" },
    { key: "rough", label: "roughness", min: 0.05, max: 1, step: 0.01, hint: "multiplies the roughness map" },
    { key: "normal", label: "normal", min: 0, max: 6, step: 0.1, hint: "relief in the shading" },
    { key: "pom", label: "parallax depth", min: 0, max: 0.3, step: 0.005, hint: "real depth, without moving a vertex" },
    { key: "height", label: "displacement", min: 0, max: 3, step: 0.05, hint: "moves vertices — warps the cubelet, use parallax instead" },
    { key: "metal", label: "metalness", min: 0, max: 1, step: 0.01, hint: "0 for anything natural" },
    { key: "envInt", label: "environment", min: 0, max: 2, step: 0.01, hint: "how much of the studio it reflects" },
    { key: "clearcoat", label: "clearcoat", min: 0, max: 1, step: 0.01, hint: "a wet or lacquered layer" },
    { key: "transmission", label: "transmission", min: 0, max: 1, step: 0.01, hint: "see-through — goes dark on a dark stage" },
    { key: "sheen", label: "sheen", min: 0, max: 1, step: 0.01, hint: "grazing-angle halo: grass, snow, cloth" },
]

/**
 * The pack exactly as its library shot it: no grading, no extra effects.
 *
 * `metal: 1` looks alarming and is correct — it MULTIPLIES the metalness map,
 * which the baker now always writes (black for dielectrics, the real thing for
 * conductors). Anything below 1 mutes a genuine metal, which is why a gold pack
 * used to render as flat cream paint.
 *
 * `rough: 1` likewise multiplies the roughness map rather than overriding it.
 */
const NEUTRAL: Partial<FaceSet> = {
    gain: 1, sat: 1, contrast: 1, repeat: 1, rough: 1, normal: 1, height: 0.8,
    metal: 1, envInt: 1.0, clearcoat: 0, transmission: 0, sheen: 0, pom: 0.08,
    flow: [0, 0], windNormal: [0, 0],
}

export default function Picker({
    sets,
    onChange,
    env,
    onEnv,
    onClose,
}: {
    sets: FaceSet[]
    onChange: (next: FaceSet[]) => void
    env: Env
    onEnv: (next: Env) => void
    onClose: () => void
}) {
    const [hdris, setHdris] = useState<Hdri[]>([])
    const [tab, setTab] = useState<"material" | "light">("material")
    const [catalog, setCatalog] = useState<Asset[]>([])
    const [cats, setCats] = useState<Array<[string, number]>>([])
    const [face, setFace] = useState(0)
    const [q, setQ] = useState("")
    const [cat, setCat] = useState("")
    const [src, setSrc] = useState<"" | "ph" | "acg">("")
    const [busy, setBusy] = useState<string | null>(null)
    const [note, setNote] = useState<string>("")
    const [limit, setLimit] = useState(120)
    const gridRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        fetch("catalog-lite.json")
            .then((r) => r.json())
            .then((j) => {
                setCatalog(j.assets)
                setCats(j.categories)
                setNote(`${j.assets.length} materials · ${j.sources.ph} Poly Haven · ${j.sources.acg} ambientCG`)
            })
            .catch(() => setNote("catalog-lite.json missing — run: node tools/catalog.mjs"))
        fetch("hdri/index.json")
            .then((r) => r.json())
            .then(setHdris)
            .catch(() => {/* no HDRIs downloaded yet; the gradient still lights it */})
    }, [])

    const results = useMemo(() => {
        const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
        const pool = catalog.filter((a) => {
            // A pack without these four cannot make a correct material, so it
            // is never offered. 2,820 of 2,854 qualify.
            if (!COMPLETE.every((m) => a.k.includes(m))) return false
            if (src && a.s !== src) return false
            if (cat && a.c !== cat) return false
            return true
        })
        if (!words.length) return pool

        // Where a word matches decides the rank, not just whether it matches.
        // Searching "water" and getting Rubber Tiles first — because the pack
        // happens to be tagged waterproof and is popular — is the failure this
        // scoring exists to prevent. A hit in the name beats a hit in a tag by
        // more than any popularity gap can close.
        const rank = (a: Asset, w: string) => {
            const name = a.n.toLowerCase()
            if (name === w) return 200
            if (name.startsWith(w)) return 120
            if (new RegExp(`\\b${w}`).test(name)) return 90
            if (name.includes(w)) return 45
            if (new RegExp(`\\b${w}\\b`).test(a.c.toLowerCase())) return 40
            if (new RegExp(`\\b${w}\\b`).test(a.t.toLowerCase())) return 22
            if (a.t.toLowerCase().includes(w) || a.c.toLowerCase().includes(w)) return 6
            if (a.i.toLowerCase().includes(w)) return 6
            return 0
        }
        const scored: Array<[number, Asset]> = []
        for (const a of pool) {
            let total = 0
            let all = true
            for (const w of words) {
                const r = rank(a, w)
                if (!r) { all = false; break }
                total += r
            }
            // Popularity only ever breaks a tie between equal matches; it can
            // never lift a tag hit above a name hit.
            if (all) scored.push([total - a.p / 4000, a])
        }
        return scored.sort((x, y) => y[0] - x[0]).map(([, a]) => a)
    }, [catalog, q, cat, src])

    // A new query starts at the top of the list, or the grid keeps whatever
    // scroll offset the previous, longer result set had.
    useEffect(() => {
        setLimit(120)
        gridRef.current?.scrollTo({ top: 0 })
    }, [q, cat, src])

    const set = sets[face]

    function patch(part: Partial<FaceSet>) {
        const next = sets.map((s, i) => (i === face ? { ...s, ...part } : s))
        onChange(next)
    }

    async function choose(a: Asset) {
        const slug = `${a.s}-${a.i}`
        setBusy(slug)
        setNote(`baking ${a.n}…`)
        try {
            const res = await fetch("/api/bake", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ src: a.s, id: a.i }),
            })
            const entry = await res.json()
            if (!res.ok) throw new Error(entry.error)
            // Reset the grade with the pack.
            //
            // Carrying the previous material's saturation, exposure and
            // roughness across meant a newly chosen pack never looked like its
            // own preview — pick gold after snow and you got snow's numbers
            // wearing a gold texture. A material should arrive as itself; tune
            // it afterwards.
            patch({ slug, ...NEUTRAL })
            setNote(
                `${entry.name} · ${Object.keys(entry.maps).join(", ")} · ` +
                    `${(entry.bytes / 1024).toFixed(0)} KB · ${entry.ms} ms` +
                    (entry.derivedAO ? " · AO derived from height" : "")
            )
        } catch (e) {
            setNote(`could not bake ${a.n}: ${(e as Error).message}`)
        } finally {
            setBusy(null)
        }
    }

    async function save() {
        const res = await fetch("/api/faces", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(sets),
        })
        const j = await res.json()
        setNote(res.ok ? `saved to ${j.saved}` : `save failed: ${j.error}`)
    }

    return (
        <div className="picker">
            <div className="pk-bar">
                <strong>MATERIALS</strong>
                <input
                    className="pk-search"
                    placeholder="search 2,854 materials — grass, water, marble, rust…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    autoFocus
                />
                <div className="pk-srcs">
                    {([["", "both"], ["ph", "poly haven"], ["acg", "ambientcg"]] as const).map(([v, l]) => (
                        <button key={v} aria-pressed={src === v} onClick={() => setSrc(v as typeof src)}>
                            {l}
                        </button>
                    ))}
                </div>
                <div className="pk-srcs">
                    {(["material", "light"] as const).map((t) => (
                        <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>
                    ))}
                </div>
                <button className="pk-save" onClick={save}>save six</button>
                <button className="pk-close" onClick={onClose} aria-label="close">✕</button>
            </div>

            <div className="pk-faces">
                {sets.slice(0, FACE_NAMES.length).map((s, i) => (
                    <button key={i} className="pk-face" aria-pressed={i === face} onClick={() => setFace(i)}>
                        <img src={thumbFor(s.slug)} alt="" />
                        <span className="pk-face-n">{FACE_NAMES[i]}</span>
                        <span className="pk-face-p">{s.slug.replace(/^(ph|acg)-/, "")}</span>
                    </button>
                ))}
            </div>

            <div className="pk-body">
                {tab === "light" ? (
                    <div className="pk-grid">
                        <p className="pk-count">
                            {hdris.length
                                ? `${hdris.length} HDR environments · the only thing in the scene brighter than white`
                                : "no environments yet — run: node tools/hdri.mjs"}
                        </p>
                        <div className="pk-tiles">
                            {hdris.map((h) => (
                                <button
                                    key={h.id}
                                    className="pk-tile"
                                    aria-pressed={env.hdri === h.file}
                                    onClick={() => onEnv({ ...env, hdri: h.file })}
                                    title={`${h.name} · ${h.kb} KB · by ${h.author}`}
                                >
                                    <img src={h.thumb} alt="" loading="lazy" />
                                    <span className="pk-tile-n">{h.name}</span>
                                    <span className="pk-tile-m">
                                        {h.ev != null ? `EV ${h.ev}` : "—"} · {h.kb} KB
                                    </span>
                                </button>
                            ))}
                            <button
                                className="pk-tile"
                                aria-pressed={env.hdri === ""}
                                onClick={() => onEnv({ ...env, hdri: "" })}
                                title="the hand-painted 8-bit gradient this replaced"
                            >
                                <span className="pk-nograd" />
                                <span className="pk-tile-n">painted gradient</span>
                                <span className="pk-tile-m">LDR · nothing above white</span>
                            </button>
                        </div>
                    </div>
                ) : (
                <div className="pk-grid" ref={gridRef} onScroll={(e) => {
                    const el = e.currentTarget
                    if (el.scrollTop + el.clientHeight > el.scrollHeight - 600) {
                        setLimit((n) => (n < results.length ? n + 120 : n))
                    }
                }}>
                    <div className="pk-cats">
                        <button aria-pressed={cat === ""} onClick={() => setCat("")}>all</button>
                        {cats.slice(0, 26).map(([c, n]) => (
                            <button key={c} aria-pressed={cat === c} onClick={() => setCat(c)}>
                                {c} <i>{n}</i>
                            </button>
                        ))}
                    </div>
                    <p className="pk-count">
                        {results.length} match{results.length === 1 ? "" : "es"} · showing {Math.min(limit, results.length)}
                    </p>
                    <div className="pk-tiles">
                        {results.slice(0, limit).map((a) => {
                            const slug = `${a.s}-${a.i}`
                            return (
                                <button
                                    key={slug}
                                    className="pk-tile"
                                    aria-pressed={set?.slug === slug}
                                    data-busy={busy === slug || undefined}
                                    onClick={() => choose(a)}
                                    title={`${a.n} · ${a.c}${a.m ? ` · ${a.m} mm` : ""}`}
                                >
                                    <img src={a.th} alt="" loading="lazy" />
                                    <span className="pk-tile-n">{a.n}</span>
                                    <span className="pk-tile-m">
                                        {a.s === "ph" ? "PH" : "ACG"} · {a.m ? `${fmtmm(a.m)}` : "—"}
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                </div>
                )}

                {tab === "light" ? (
                <div className="pk-knobs">
                    <h3>ENVIRONMENT</h3>
                    <p className="pk-slug">{env.hdri.replace("hdri/", "") || "painted gradient"}</p>
                    <label className="pk-knob">
                        <span>intensity<b>{env.intensity.toFixed(2)}</b></span>
                        <input type="range" min={0} max={3} step={0.01} value={env.intensity}
                            onChange={(e) => onEnv({ ...env, intensity: Number(e.target.value) })} />
                        <i>scene-wide, on top of each face's own environment slider</i>
                    </label>
                    <label className="pk-knob">
                        <span>rotation<b>{Math.round(env.rotation)}°</b></span>
                        <input type="range" min={0} max={360} step={1} value={env.rotation}
                            onChange={(e) => onEnv({ ...env, rotation: Number(e.target.value) })} />
                        <i>turns every highlight on every face at once — the cheapest real lighting control there is</i>
                    </label>
                    <p className="pk-why">
                        A specular highlight is the reflection of something brighter than the
                        surface. An 8-bit gradient tops out at white, so there is nothing to
                        reflect and no material setting can invent one. An HDRI carries real
                        softboxes in the hundreds. Switch to the painted gradient to see the
                        difference.
                    </p>
                </div>
                ) : (
                <div className="pk-knobs">
                    <h3>{FACE_NAMES[face]}</h3>
                    <img className="pk-ref" src={thumbFor(set?.slug ?? "", 360)} alt="" />
                    <p className="pk-slug">
                        {set?.slug}
                        <button className="pk-reset" onClick={() => patch(NEUTRAL)}>reset</button>
                    </p>
                    <p className="pk-ref-cap">the pack, as its library renders it</p>
                    {KNOBS.map((k) => (
                        <label key={String(k.key)} className="pk-knob">
                            <span>
                                {k.label}
                                <b>{Number(set?.[k.key] ?? 0).toFixed(2)}</b>
                            </span>
                            <input
                                type="range"
                                min={k.min}
                                max={k.max}
                                step={k.step}
                                value={Number(set?.[k.key] ?? 0)}
                                onChange={(e) => patch({ [k.key]: Number(e.target.value) } as Partial<FaceSet>)}
                            />
                            <i>{k.hint}</i>
                        </label>
                    ))}
                    <label className="pk-knob pk-flow">
                        <span>movement</span>
                        <div>
                            <button onClick={() => patch({ flow: [0, 0], windNormal: [0, 0] })}
                                aria-pressed={!set?.flow?.[0] && !set?.windNormal?.[0]}>still</button>
                            <button onClick={() => patch({ flow: [0.013, 0.0075], windNormal: [0, 0] })}
                                aria-pressed={!!set?.flow?.[0]}>flow</button>
                            <button onClick={() => patch({ flow: [0, 0], windNormal: [0.006, 0.0035] })}
                                aria-pressed={!!set?.windNormal?.[0]}>wind</button>
                        </div>
                        <i>flow drifts every map; wind drifts only the normal</i>
                    </label>
                </div>
                )}
            </div>

            <p className="pk-note">{note}</p>
        </div>
    )
}

/** Reconstruct a library thumbnail URL from a baked slug, with no extra fetch. */
function thumbFor(slug: string, px = 128) {
    const [src, ...rest] = slug.split("-")
    const id = rest.join("-")
    return src === "ph"
        ? `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=${px}&height=${px}`
        // ambientCG serves fixed sizes, so this snaps to the nearest one up.
        : `https://acg-media.struffelproductions.com/file/ambientCG-Web/media/thumbnail/${px > 256 ? 512 : 256}-WEBP/${id}.webp`
}

/** Real-world coverage, which is what decides whether tiling reads. */
function fmtmm(mm: number) {
    return mm >= 1000 ? `${(mm / 1000).toFixed(mm >= 10000 ? 0 : 1)} m` : `${Math.round(mm)} mm`
}
