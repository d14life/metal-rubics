import { withServer } from './serve.mjs'
import { probe } from './probe.mjs'
import fs from 'node:fs'
import sharp from 'sharp'
const OUT = 'C:/Users/D1/AppData/Local/Temp/claude/C--Users-D1-Downloads/643169b3-4f4c-46a4-a182-923c3df37ebe/scratchpad/g6_frame.png'
const r = await withServer(8754, u => probe(u + '/badge_orbit.html', { capture: true }))
if (!r.png) { console.log('G6_FAIL no frame captured'); process.exit(1) }
fs.writeFileSync(OUT, Buffer.from(r.png.split(',')[1], 'base64'))
const st = await sharp(OUT).flatten({ background: '#000' }).greyscale().stats()
const c = st.channels[0]
console.log(`frame stats  min ${c.min}  max ${c.max}  mean ${c.mean.toFixed(1)}  stdev ${c.stdev.toFixed(1)}`)
// A blank or flat-filled frame has almost no spread; a lit metal object has a lot.
if (c.max > 180 && c.stdev > 25) console.log('G6_OK'); else console.log('G6_FAIL flat frame')
