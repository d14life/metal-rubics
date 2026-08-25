import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
const here = dirname(fileURLToPath(import.meta.url))
export async function withServer(port, fn) {
  const root = 'C:/Users/D1/AppData/Local/Temp/claude/C--Users-D1-Downloads/643169b3-4f4c-46a4-a182-923c3df37ebe/scratchpad'
  const p = spawn(process.execPath, [resolve(here, 'csp-server.mjs'), root, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] })
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server did not start')), 10000)
    p.stdout.on('data', d => { if (String(d).includes('csp server on')) { clearTimeout(t); res() } })
  })
  try { return await fn(`http://127.0.0.1:${port}`) } finally { p.kill() }
}
