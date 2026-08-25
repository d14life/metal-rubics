// Drive the picker the way a person does, and photograph the result.
//
// A picker that renders is not a picker that works: the click has to reach the
// bake endpoint, the bake has to land on disk, and the cube has to pick the new
// maps up without a reload. This exercises that whole chain and fails loudly if
// any link is missing.
//
//   node tools/pick-test.mjs "water"  [faceIndex]

import { mkdir } from "node:fs/promises"
import puppeteer from "puppeteer"

const QUERY = process.argv[2] ?? "water"
const FACE = Number(process.argv[3] ?? 0)
const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5188/"

await mkdir("shots", { recursive: true })

const browser = await puppeteer.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-unsafe-swiftshader", "--no-sandbox"],
})
const page = await browser.newPage()
await page.setViewport({ width: 1680, height: 1000, deviceScaleFactor: 2 })

const errors = []
page.on("pageerror", (e) => errors.push(String(e)))
page.on("console", (m) => m.type() === "error" && errors.push(m.text()))

await page.goto(`${BASE}?pick=1`, { waitUntil: "networkidle2" })
await page.waitForFunction(() => (window.__frames || 0) > 30, { timeout: 25000 })

// pick the face being reassigned
await page.evaluate((i) => document.querySelectorAll(".pk-face")[i].click(), FACE)

await page.type(".pk-search", QUERY)
await page.waitForFunction(
  (n) => document.querySelectorAll(".pk-tile").length > 0 && !document.querySelector(".pk-search").value.localeCompare(n),
  {},
  QUERY
)

const hits = await page.$$eval(".pk-tile", (els) =>
  els.slice(0, 6).map((e) => e.querySelector(".pk-tile-n")?.textContent)
)
console.log(`"${QUERY}" -> ${hits.join(" · ")}`)
await page.screenshot({ path: `shots/pick-${QUERY}.png` })

// Choose the first hit that is not already on this face — clicking the one
// that is already there proves nothing and looks like a failure.
const before = await page.$eval(".pk-slug", (e) => e.textContent.replace("reset", "").trim())
const picked = await page.evaluate(() => {
  const tiles = [...document.querySelectorAll(".pk-tile")]
  const fresh = tiles.find((t) => t.getAttribute("aria-pressed") !== "true") ?? tiles[0]
  fresh?.click()
  return fresh?.querySelector(".pk-tile-n")?.textContent ?? null
})
console.log(`clicking: ${picked}`)
await page.waitForFunction(
  (b) => document.querySelector(".pk-slug").textContent.replace("reset", "").trim() !== b,
  { timeout: 60000 },
  before
).catch(() => errors.push("slug never changed — the bake did not land"))

// let the new maps decode and a few frames go by
await page.waitForFunction(
  (n) => (window.__frames || 0) > n + 40,
  {},
  await page.evaluate(() => window.__frames || 0)
)

const note = await page.$eval(".pk-note", (e) => e.textContent)
const after = await page.$eval(".pk-slug", (e) => e.textContent)
console.log(`face ${FACE}: ${before} -> ${after.replace("reset", "").trim()}`)
console.log(`note: ${note}`)
await page.screenshot({ path: `shots/pick-applied.png` })

if (errors.length) console.log(`ERRORS: ${errors.join(" | ")}`)
await browser.close()
