import fs from 'node:fs'
import sharp from 'sharp'
const CAND = 'C:/Users/D1/Downloads/bakeoff/reference.png'
if (!fs.existsSync(CAND)) { console.log('G1_FAIL not found:', CAND); process.exit(1) }
const meta = await sharp(CAND).metadata()
const st = await sharp(CAND).stats()
const [r, g, b] = st.channels.slice(0, 3).map(c => c.mean)
const sz = fs.statSync(CAND).size
// The plate is a red ramp behind an achromatic subject: red must dominate clearly.
const redDominant = r > g * 1.6 && r > b * 1.6
console.log(`reference: ${CAND}`)
console.log(`  ${meta.width}x${meta.height}  ${meta.format}  ${(sz/1024).toFixed(0)} KB`)
console.log(`  mean rgb ${r.toFixed(1)} ${g.toFixed(1)} ${b.toFixed(1)}  redDominant=${redDominant}`)
await sharp(CAND).resize(700, 700, { fit: 'inside' }).jpeg({ quality: 90 }).toFile('C:/Users/D1/AppData/Local/Temp/claude/C--Users-D1-Downloads/643169b3-4f4c-46a4-a182-923c3df37ebe/scratchpad/g1_reference_view.jpg')
if (meta.width > 0 && redDominant) console.log('G1_OK'); else console.log('G1_FAIL')
