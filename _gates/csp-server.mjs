// Serves the scratchpad with a CSP that mimics the artifact sandbox:
// connect-src is 'self' only, so fetch() to a data: URI is blocked.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const ROOT = process.argv[2]
const PORT = Number(process.argv[3] || 8750)
const TYPES = { '.html':'text/html', '.js':'text/javascript', '.jpg':'image/jpeg', '.png':'image/png', '.json':'application/json' }
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",          // <- the restriction that breaks data: fetch
  "worker-src 'self' blob:",
  "font-src 'self' data:"
].join('; ')
http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]))
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('nf') }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP })
  fs.createReadStream(p).pipe(res)
}).listen(PORT, '127.0.0.1', () => console.log('csp server on', PORT, 'root', ROOT))
