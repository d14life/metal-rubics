/**
 * The Cycles render, made draggable.
 *
 * Not a 3D scene. This is 72 path-traced stills, one every 5°, and dragging
 * steps through them. That sounds like a downgrade and is the opposite: every
 * frame carries real refraction through the solid, caustics on the floor and
 * volume absorption, none of which a browser can afford in 16 ms. The picture
 * you are looking at IS the Blender render.
 *
 * What it costs: one fixed elevation, one fixed material, no zoom past what was
 * rendered. Use `?model=s101` for the live scene when you need to change any of
 * those, and this when you want the sign to look its best.
 */

import { useEffect, useRef, useState } from "react"

const FRAMES = 72
const src = (i: number) => `turntable/f${String(i).padStart(2, "0")}.png`

type Props = { className?: string }

export default function S101Turntable({ className }: Props) {
    const host = useRef<HTMLDivElement>(null)
    const [frame, setFrame] = useState(0)
    const [ready, setReady] = useState(0)
    const [missing, setMissing] = useState<number[]>([])
    const drag = useRef<{ x: number; f: number } | null>(null)
    // Held outside state: the spin loop writes it every frame and re-rendering
    // React 60 times a second to move an integer is the wrong tool.
    const spin = useRef(true)

    // Decode every frame up front. A turntable that pops white on the first drag
    // is worse than one that takes a moment to arrive.
    //
    // A failure is counted separately from a success on purpose. Treating them
    // the same — `onload = onerror = done++` — makes a missing frame indis-
    // tinguishable from a present one, so the viewer reports itself ready and
    // then shows a blank at whatever angle happens to be broken. That is the
    // failure mode you never find, because everything says it worked.
    useEffect(() => {
        let alive = true
        let ok = 0
        let bad: number[] = []
        for (let i = 0; i < FRAMES; i++) {
            const img = new Image()
            img.onload = () => { if (alive) setReady(++ok) }
            img.onerror = () => {
                if (!alive) return
                bad = [...bad, i]
                setMissing(bad)
                console.error(`[S101Turntable] frame ${i} failed to load: ${src(i)}`)
            }
            img.src = src(i)
        }
        return () => { alive = false }
    }, [])

    useEffect(() => {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) spin.current = false
        let raf = 0
        let last = performance.now()
        let acc = 0
        const tick = (t: number) => {
            const dt = (t - last) / 1000; last = t
            if (spin.current) {
                acc += dt * 9                       // frames per second of spin
                if (acc >= 1) { const n = Math.floor(acc); acc -= n; setFrame((f) => (f + n) % FRAMES) }
            }
            raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(raf)
    }, [])

    useEffect(() => {
        const el = host.current
        if (!el) return
        const down = (e: PointerEvent) => {
            spin.current = false
            drag.current = { x: e.clientX, f: frameRef.current }
            el.setPointerCapture(e.pointerId)
        }
        const move = (e: PointerEvent) => {
            const d = drag.current
            if (!d) return
            // A full turn across roughly one and a half screen widths, so the
            // sign tracks the hand rather than whipping round.
            const perFrame = (el.clientWidth * 1.5) / FRAMES
            const steps = Math.round((e.clientX - d.x) / perFrame)
            setFrame(((d.f - steps) % FRAMES + FRAMES) % FRAMES)
        }
        const up = (e: PointerEvent) => {
            drag.current = null
            try { el.releasePointerCapture(e.pointerId) } catch { /* already released */ }
        }
        el.addEventListener("pointerdown", down)
        el.addEventListener("pointermove", move)
        el.addEventListener("pointerup", up)
        el.addEventListener("pointercancel", up)
        return () => {
            el.removeEventListener("pointerdown", down)
            el.removeEventListener("pointermove", move)
            el.removeEventListener("pointerup", up)
            el.removeEventListener("pointercancel", up)
        }
    }, [])

    // Keep a ref in step with the state so pointerdown can read it without
    // re-binding the listener on every frame.
    const frameRef = useRef(0)
    frameRef.current = frame

    const loaded = ready + missing.length >= FRAMES && ready > 0
    return (
        <div
            ref={host}
            className={className}
            style={{
                width: "100%", height: "100%", position: "relative",
                cursor: "grab", touchAction: "none", userSelect: "none",
                display: "grid", placeItems: "center", overflow: "hidden",
            }}
        >
            {Array.from({ length: FRAMES }, (_, i) => (
                <img
                    key={i}
                    src={src(i)}
                    alt={i === 0 ? "101 solutions, path-traced" : ""}
                    draggable={false}
                    style={{
                        gridArea: "1 / 1",
                        maxWidth: "100%", maxHeight: "100%",
                        objectFit: "contain",
                        // Every frame stays in the DOM and only visibility changes:
                        // swapping one img's src re-decodes on each step and the
                        // drag stutters at exactly the moment it must not.
                        visibility: i === frame && loaded ? "visible" : "hidden",
                    }}
                />
            ))}
            {!loaded && (
                <div style={{
                    gridArea: "1 / 1", font: "12px/1.5 ui-monospace, monospace",
                    color: "#8fa6b4", letterSpacing: ".04em", textAlign: "center",
                }}>
                    path-traced frames&hellip; {ready}/{FRAMES}
                </div>
            )}
            {loaded && (
                <div style={{
                    position: "absolute", left: 0, right: 0, bottom: 14,
                    textAlign: "center", pointerEvents: "none",
                    font: "11px/1 ui-monospace, monospace", letterSpacing: ".08em",
                    color: missing.length ? "#e39264" : "#6d8494",
                }}>
                    {missing.length
                        ? `${missing.length} of ${FRAMES} frames missing — re-run tools/turntable`
                        : `drag to turn · ${FRAMES} Cycles frames`}
                </div>
            )}
        </div>
    )
}
