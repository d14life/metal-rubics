// Every frame of the transition as a page you can actually look at.
//
// The contact sheets are fine for a machine and useless for a person: 200 px
// tiles hide the exact detail the transition is judged on. This renders each
// frame large, embeds it, and labels it with its time — so a fault can be
// pointed at by number instead of described.
//
//   node tools/frames-page.mjs
import puppeteer from "puppeteer"
import sharp from "sharp"
import fs from "node:fs"

const BASE = process.env.SHOOT_URL ?? "http://127.0.0.1:5177/"
// Anything on the command line is appended to the query, so a one-variable
// A/B needs no edit here:  node tools/portal-frames.mjs rig=0 pomshadow=0.75
// Command-line pairs are MERGED over the defaults rather than appended, because
// URLSearchParams.get returns the FIRST match — so an appended `world=ice` is
// silently ignored behind the default `world=sand`, and the tool reports on the
// scene you were trying to replace while looking like it worked.
function query() {
    const q = new URLSearchParams({ world: "sand", fx: "0", scramble: "0" })
    for (const a of process.argv.slice(2)) {
        const i = a.indexOf("=")
        if (i > 0) q.set(a.slice(0, i), a.slice(i + 1))
    }
    return q.toString()
}
const W = 720, H = 620
// More frames, because the fault the eye finds is between two of them and a
// coarse sheet steps straight over it.
const N = 24

const b = await puppeteer.launch({
  headless: true, userDataDir: "./.cache/pt-profile",
  args: ["--use-gl=angle", "--use-angle=d3d11", "--enable-gpu", "--no-sandbox"],
})
const p = await b.newPage()
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 })
await p.goto(`${BASE}?${query()}`, { waitUntil: "networkidle2", timeout: 120000 })
await p.waitForFunction(() => window.__portal && window.__portal.phase !== "idle", { timeout: 120000, polling: 20 })

async function shoot(phase, t) {
  await p.evaluate(([ph, tt]) => window.__portal.seek(ph, tt), [phase, t])
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const png = await p.screenshot()
  const jpg = await sharp(png).resize(520, 448).jpeg({ quality: 78 }).toBuffer()
  const st = await sharp(png).greyscale().stats()
  return { uri: "data:image/jpeg;base64," + jpg.toString("base64"), sd: st.channels[0].stdev }
}

async function section(phase, title, note) {
  let html = `<h2>${title}</h2><p class="note">${note}</p><div class="grid">`
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1)
    const f = await shoot(phase, t)
    html += `<figure><img src="${f.uri}" alt="${title} frame ${i + 1}">` +
      `<figcaption><b>${i + 1}</b> &nbsp; t = ${t.toFixed(2)} &nbsp;&middot;&nbsp; contrast ${f.sd.toFixed(1)}</figcaption></figure>`
  }
  return html + "</div>"
}

const dive = await section(
  "diving",
  "The dive",
  "Falling into the square you clicked. Distance moves linearly in its LOGARITHM, so apparent size grows at a constant rate. The LAST frame here and the FIRST frame of the arrival are meant to be the same image — that is the entire trick, and it is the pair to check first."
)
const arrive = await section(
  "arriving",
  "The arrival",
  "The dive played backwards: rising away from the sand on the same logarithmic law, so the scale changes at the same constant rate going out as coming in. Pitching up and flying forward was a different move bolted onto the end, and it read as one."
)
await p.close()
await b.close()

fs.writeFileSync("shots/frames.html", `<title>Transition Frames</title>
<style>
  :root { --bg:#faf8f5; --ink:#181513; --dim:#6d645c; --line:#e2ddd6; --accent:#b4622a; }
  :root:not([data-theme="light"]) { --bg:#100e0c; --ink:#f3f0ec; --dim:#9b928a; --line:#2c2825; --accent:#e08b4d; }
  @media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) { --bg:#faf8f5; --ink:#181513; --dim:#6d645c; --line:#e2ddd6; --accent:#b4622a; } }
  :root[data-theme="dark"] { --bg:#100e0c; --ink:#f3f0ec; --dim:#9b928a; --line:#2c2825; --accent:#e08b4d; }
  body { background:var(--bg); color:var(--ink); margin:0; padding:44px 26px 72px;
         font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; }
  .wrap { max-width:1240px; margin:0 auto; }
  h1 { font-size:1.75rem; margin:0 0 8px; letter-spacing:-.021em; }
  .sub { color:var(--dim); margin:0; max-width:66ch; }
  h2 { font-size:1.15rem; margin:46px 0 6px; font-weight:650; letter-spacing:-.01em; }
  h2::before { content:""; display:block; height:1px; background:var(--line); margin-bottom:16px; }
  .note { color:var(--dim); margin:0 0 18px; max-width:72ch; font-size:.94rem; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(268px,1fr)); gap:18px 16px; }
  figure { margin:0; }
  img { width:100%; height:auto; display:block; border-radius:8px; border:1px solid var(--line); background:#000; }
  figcaption { color:var(--dim); font-size:.8rem; margin-top:6px; font-variant-numeric:tabular-nums; }
  figcaption b { color:var(--accent); font-weight:650; }
</style>
<div class="wrap">
<h1>Every frame of the transition</h1>
<p class="sub">Rendered at exact times by stopping the portal's clock rather than catching frames with a timer, so the same 28 frames come back on every run. Contrast is the standard deviation of frame brightness.</p>
${dive}
${arrive}
</div>`)
console.log("wrote shots/frames.html", (fs.statSync("shots/frames.html").size / 1024 / 1024).toFixed(2), "MB")
