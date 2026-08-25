import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import App from "./App"
import "./index.css"

// v2 is the same scene and the same materials as v1. The only difference is
// what happens when it stops moving.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App v2 />
  </StrictMode>
)
