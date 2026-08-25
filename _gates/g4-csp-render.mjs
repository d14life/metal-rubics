import { withServer } from './serve.mjs'
import { probe } from './probe.mjs'
const r = await withServer(8752, u => probe(u + '/badge_orbit.html'))
console.log('errVisible', r.errVisible, JSON.stringify(r.errText))
console.log('stat      ', JSON.stringify(r.stat))
console.log('tris      ', r.tris, '| csp violations', r.cspViolations.length)
r.cspViolations.slice(0, 4).forEach(v => console.log('   ', v))
if (!r.errVisible && r.tris > 1000) console.log('G4_OK'); else console.log('G4_FAIL')
