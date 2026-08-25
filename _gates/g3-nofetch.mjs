import fs from 'node:fs'
const P = 'C:/Users/D1/AppData/Local/Temp/claude/C--Users-D1-Downloads/643169b3-4f4c-46a4-a182-923c3df37ebe/scratchpad/badge_orbit.html'
const s = fs.readFileSync(P, 'utf8')
const hasParse = s.includes('loader.parse(')
const hasMarker = s.includes('GLTF_PARSE_MARKER')
const stillFetches = /loader\.load\(\s*MODEL_URI/.test(s)
console.log('loader.parse present :', hasParse)
console.log('marker present       :', hasMarker)
console.log('loader.load(MODEL_URI):', stillFetches)
if (hasParse && hasMarker && !stillFetches) console.log('G3_OK'); else console.log('G3_FAIL')
