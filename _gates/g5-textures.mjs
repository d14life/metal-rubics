import { withServer } from './serve.mjs'
import { probe } from './probe.mjs'
const r = await withServer(8753, u => probe(u + '/badge_orbit.html'))
console.log('maps:', JSON.stringify(r.maps))
const ok = ['map', 'normalMap', 'roughnessMap', 'aoMap'].every(k => Array.isArray(r.maps[k]) && r.maps[k][0] > 0)
if (ok) console.log('G5_OK'); else console.log('G5_FAIL')
