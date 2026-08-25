import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import App from "./App"
import "./index.css"

// The occlusion bake is a BUILD step, not a runtime feature: it runs once from
// tools/bake-ao.mjs and ships as a PNG. Exposing it only in dev keeps it out of
// the shipped bundle entirely.
if (import.meta.env.DEV) {
  void import("./v2/aoBake").then(({ bakeCubeAO }) => {
    ;(window as unknown as Record<string, unknown>).__bakeAO = (opts: unknown) => {
      const c = (window as unknown as { __cube?: { cubies: never[]; scene: never } }).__cube
      if (!c) return null
      return bakeCubeAO(c.cubies, c.scene, opts as never)
    }
  })
}

// v2 is the same scene and the same materials as v1. The only difference is
// what happens when it stops moving.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App v2 />
  </StrictMode>
)
