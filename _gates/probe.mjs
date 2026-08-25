// Loads a page under the CSP server and reports what the app actually did.
import puppeteer from 'puppeteer'
export async function probe(url, { capture = false } = {}) {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--use-gl=angle', '--enable-unsafe-swiftshader', '--no-sandbox']
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 800, height: 800 })
  const cspViolations = []
  page.on('console', m => { if (/Content Security Policy/i.test(m.text())) cspViolations.push(m.text().slice(0, 160)) })
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForFunction(
    () => window.__settled === true || (document.getElementById('err') && getComputedStyle(document.getElementById('err')).display !== 'none'),
    { timeout: 60000 }
  ).catch(() => {})
  const r = await page.evaluate(async (cap) => {
    const err = document.getElementById('err')
    const d = window.__dbg
    const out = {
      errVisible: err ? getComputedStyle(err).display !== 'none' : false,
      errText: err ? err.textContent.trim() : '',
      stat: document.getElementById('stat')?.textContent || '',
      tris: 0, mats: d ? d.mats.length : 0, maps: {}
    }
    const m = d?.mats?.[0]
    if (m) {
      for (const k of ['map', 'normalMap', 'roughnessMap', 'aoMap']) {
        out.maps[k] = m[k] && m[k].image ? [m[k].image.width || 0, m[k].image.height || 0] : null
      }
    }
    const n = out.stat.match(/([\d,]+)\s*tris/)
    if (n) out.tris = parseInt(n[1].replace(/,/g, ''), 10)
    if (cap && d) {
      d.controls.autoRotate = false
      d.renderer.setSize(560, 560, false)
      d.camera.aspect = 1; d.camera.updateProjectionMatrix()
      window.__view(20, 8, 1.0)
      d.renderer.render(d.scene, d.camera)
      out.png = document.getElementById('gl').toDataURL('image/png')
    }
    return out
  }, capture)
  await browser.close()
  r.cspViolations = cspViolations
  return r
}
