import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import texturePicker from "./tools/vite-textures.mjs"

export default defineConfig({
  // The picker plugin is dev-only: it bakes materials on demand and writes the
  // chosen six back to src/faceSets.json. A production build never sees it.
  plugins: [react(), texturePicker()],
  server: { host: "127.0.0.1", port: 5177, strictPort: true },
  // Two entries, so v1 stays reachable and unchanged while v2 is worked on.
  // Comparing two builds means being able to load both at once.
  // A self-contained artifact has to be ONE file, and two entries make
  // Rollup hoist the shared code into a third chunk that the inliner would
  // silently drop. ARTIFACT_ENTRY builds a single entry for that reason.
  build: {
    rollupOptions: {
      input: process.env.ARTIFACT_ENTRY
        ? { app: process.env.ARTIFACT_ENTRY }
        : { main: "index.html", v2: "v2.html" },
      // The path tracer is a dynamic import so v1 never downloads it. A
      // single-file artifact has nowhere to fetch that chunk FROM, so for an
      // artifact build it is folded back into the one bundle.
      output: process.env.ARTIFACT_ENTRY ? { inlineDynamicImports: true } : undefined,
    },
  },
})
