import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import texturePicker from "./tools/vite-textures.mjs"

export default defineConfig({
  // The picker plugin is dev-only: it bakes materials on demand and writes the
  // chosen six back to src/faceSets.json. A production build never sees it.
  plugins: [react(), texturePicker()],
  server: { host: "127.0.0.1", port: 5177, strictPort: true },
})
