// Headless screenshot harness.
//
// The brief's first rule is "verify by looking", and the corollary is that every
// effect needs to be switchable so it can be killed and compared. Scenarios are
// passed to the page as query params; the page reads them and configures itself.
//
//   node tools/shoot.mjs                    # every scenario
//   node tools/shoot.mjs hero grey          # named scenarios only
//   node tools/shoot.mjs --url http://...   # against another origin

import { mkdir, writeFile } from "node:fs/promises"
import { chmod } from "node:fs/promises"
import puppeteer from "puppeteer"

const OUT = "shots"
const BASE = (() => {
  const i = process.argv.indexOf("--url")
  return i > -1 ? process.argv[i + 1] : (process.env.SHOOT_URL || "http://127.0.0.1:5177/")
})()

// One scenario per effect, so each can be switched off and compared.
const SCENARIOS = {
  // the shipping frame
  hero: { q: "", w: 1400, h: 1000 },
  // value check: greyscale, per the brief's separation test
  grey: { q: "", w: 1400, h: 1000, grey: true },
  // 1:1 crop on the chamfers — the specular line is the whole moulded-part read
  chamfer: { q: "", w: 1400, h: 1000, clip: { x: 400, y: 250, width: 330, height: 330 } },
  // each lighting element alone
  envonly: { q: "?key=0&rim=0&kick=0", w: 1000, h: 1000 },
  nokick: { q: "?kick=0", w: 1000, h: 1000 },
  // the camera tell: wide lens shoved into the subject vs a real product lens
  wide: { q: "?dist=6.7", w: 1000, h: 1000 },
  long: { q: "?dist=26", w: 1000, h: 1000 },
  // a clean pose: no scrambling, so a still is never caught mid-turn
  still: { q: "?scramble=0", w: 1400, h: 1000 },
  frozen: { q: "?freeze=1", w: 1400, h: 1000 },
  face0: { q: "?freeze=1&face=0", w: 900, h: 900 },
  face1: { q: "?freeze=1&face=1", w: 900, h: 900 },
  face2: { q: "?freeze=1&face=2", w: 900, h: 900 },
  face3: { q: "?freeze=1&face=3", w: 900, h: 900 },
  face4: { q: "?freeze=1&face=4", w: 900, h: 900 },
  face5: { q: "?freeze=1&face=5", w: 900, h: 900 },
  // the material picker: the whole point is that a pack is looked at BEFORE it
  // goes on the cube, so this shot is a deliverable, not a debug view
  pick: { q: "?pick=1", w: 1680, h: 1000 },
  // The lighting A/B. `ldr` is the hand-painted 8-bit gradient; `hdr` is a real
  // 32-bit environment. Everything else is identical, so any difference between
  // these two frames is what HDR lighting is worth on its own.
  ldr: { q: "?scramble=0&hdri=none", w: 1000, h: 1000 },
  hdr: { q: "?scramble=0", w: 1000, h: 1000 },
  hdrstudio: { q: "?scramble=0&hdri=studio_small_03", w: 1000, h: 1000 },
  hdrsun: { q: "?scramble=0&hdri=kloofendal_43d_clear", w: 1000, h: 1000 },
  // Environment ONLY, both ways. Analytic lights off, so these two frames
  // isolate exactly what the probe is contributing and nothing else.
  // AO isolated: what the pass alone contributes, and the beauty pass without
  // it, so the crevice darkening can be judged rather than assumed.
  aoonly: { q: "?scramble=0&ao=view", w: 1000, h: 1000 },
  noao: { q: "?scramble=0&ao=0", w: 1000, h: 1000 },
  ldronly: { q: "?scramble=0&hdri=none&key=0&rim=0&kick=0&envi=1", w: 1000, h: 1000 },
  hdronly: { q: "?scramble=0&key=0&rim=0&kick=0&envi=1", w: 1000, h: 1000 },
  stillcrop: { q: "?scramble=0", w: 1400, h: 1000, clip: { x: 400, y: 250, width: 330, height: 330 } },
}

const wanted = process.argv.slice(2).filter((a) => !a.startsWith("--") && SCENARIOS[a])
const list = wanted.length ? wanted : Object.keys(SCENARIOS)

await mkdir(OUT, { recursive: true })

const browser = await puppeteer.launch({
  headless: true,
  args: [
    "--use-gl=angle",
    "--use-angle=default",
    "--enable-unsafe-swiftshader", // so WebGL works with no GPU in headless
    "--no-sandbox",
  ],
})

const report = []

for (const name of list) {
  const s = SCENARIOS[name]
  const page = await browser.newPage()
  await page.setViewport({ width: s.w, height: s.h, deviceScaleFactor: 2 })

  const errors = []
  page.on("pageerror", (e) => errors.push(String(e)))
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text())
  })

  await page.goto(BASE + s.q, { waitUntil: "networkidle2", timeout: 30000 })

  // Wait for the renderer to have actually drawn, not just for the DOM. A
  // frame counter on window is the only honest signal; a fixed sleep lies.
  await page.waitForFunction(
    () => (window.__frames || 0) > 30 && window.__settled === true,
    { timeout: 25000 }
  ).catch(() => errors.push("renderer never settled"))

  if (s.grey) {
    await page.addStyleTag({ content: "html{filter:grayscale(1) !important}" })
  }

  const path = `${OUT}/${name}.png`
  await page.screenshot({ path, clip: s.clip })

  // read back what the page says about itself, so numbers in the report are
  // measured rather than assumed
  const stats = await page.evaluate(() => window.__cubeStats || null)
  report.push({ name, path, errors, stats })
  await page.close()
}

await browser.close()

await writeFile(`${OUT}/report.json`, JSON.stringify(report, null, 2))
for (const r of report) {
  const bad = r.errors.length ? ` ERRORS: ${r.errors.join(" | ")}` : ""
  console.log(`${r.name.padEnd(9)} -> ${r.path}${bad}`)
  if (r.stats) console.log(`          ${JSON.stringify(r.stats)}`)
}
