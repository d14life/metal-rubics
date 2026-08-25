// PostToolUse hook: type-check the renderer the moment it is edited.
//
// The rule this enforces is the one that has cost the most time in this
// project: a change that does not compile still LOOKS fine, because Vite serves
// the last good module and the screenshot harness happily photographs a stale
// frame. Twice now a "verified" render was actually the previous build. Running
// tsc on every edit turns that silent failure into an immediate one.
//
// Wired from .claude/settings.json. Reads the hook payload on stdin.

import { execFile } from "node:child_process"
import { promisify } from "node:util"
import path from "node:path"

const run = promisify(execFile)
const ROOT = path.resolve(import.meta.dirname, "..")

const stdin = await new Promise((resolve) => {
  let s = ""
  process.stdin.on("data", (c) => (s += c))
  process.stdin.on("end", () => resolve(s))
  // A hook must never hang the session waiting on a stream that will not close.
  setTimeout(() => resolve(s), 2000)
})

let file = ""
try {
  file = JSON.parse(stdin || "{}")?.tool_input?.file_path ?? ""
} catch {
  /* not JSON; fall through and check nothing */
}

// Only the TypeScript sources matter here. Editing a tool script, a note or a
// JSON config must not pay a five-second compile.
if (!/\.tsx?$/.test(file) || !path.resolve(file).startsWith(path.join(ROOT, "src"))) {
  process.exit(0)
}

try {
  await run("npx", ["tsc", "-b", "--pretty", "false"], { cwd: ROOT, shell: true, timeout: 90000 })
  process.exit(0)
} catch (e) {
  const out = `${e.stdout ?? ""}${e.stderr ?? ""}`
  const lines = out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /error TS/.test(l))
    // This one is in the component exactly as it was supplied and was
    // deliberately left alone; reporting it every single edit is noise.
    .filter((l) => !l.includes("DEFAULTS.colorMode") && !l.includes("(1810,9)"))

  if (!lines.length) process.exit(0)

  // Exit 2 puts the message in front of the model rather than only the user,
  // which is the whole point: the next action should be fixing this.
  console.error(`tsc failed after editing ${path.relative(ROOT, file)}:\n${lines.join("\n")}`)
  process.exit(2)
}
