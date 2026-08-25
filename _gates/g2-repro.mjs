import { withServer } from './serve.mjs'
import { probe } from './probe.mjs'
const r = await withServer(8751, u => probe(u + '/badge_orbit.html'))
console.log('errVisible', r.errVisible, '| errText:', JSON.stringify(r.errText))
console.log('tris', r.tris, '| cspViolations', r.cspViolations.length)
r.cspViolations.slice(0, 3).forEach(v => console.log('   ', v))
if (r.errVisible && /failed to fetch/i.test(r.errText)) console.log('G2_OK_REPRODUCED')
else console.log('G2_NOT_REPRODUCED — hypothesis wrong, do not proceed on it')
