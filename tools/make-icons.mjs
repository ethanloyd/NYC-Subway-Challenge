// Draws the app icon and splash screen at every size Android and iPhone want.
// Usage: node tools/make-icons.mjs   (needs Playwright's Chromium)
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')

// The front of a train coming at you down the tracks. Drawn in a 100 by 100 box.
const rails = '<path d="M38 74 26 100M62 74 74 100M33 86H67" stroke="#8a8f99" stroke-width="3.5" stroke-linecap="round" fill="none"/>'
const train = `<rect x="28" y="20" width="44" height="56" rx="10" fill="#ffd400"/>
  <rect x="33" y="33" width="15.5" height="17" rx="3" fill="#16181d"/><rect x="51.5" y="33" width="15.5" height="17" rx="3" fill="#16181d"/>
  <rect x="40" y="24.5" width="20" height="4.5" rx="2.2" fill="#fff"/>
  <circle cx="36.5" cy="64" r="4" fill="#fff"/><circle cx="63.5" cy="64" r="4" fill="#fff"/><rect x="45" y="61" width="10" height="5" rx="2.5" fill="#16181d"/>`
const art = (w, h, size, back, clip = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" style="display:block;${clip}">
  ${back ? '<rect width="100%" height="100%" fill="#16181d"/>' : ''}<svg x="${(w - size) / 2}" y="${(h - size) / 2}" width="${size}" height="${size}" viewBox="0 0 100 100">${rails}${train}</svg></svg>`

const browser = await chromium.launch(process.env.PLAYWRIGHT ? { channel: 'chrome' } : {})
const page = await browser.newPage()
async function save(path, w, h, svg) {
  await page.setViewportSize({ width: w, height: h })
  await page.setContent(`<body style="margin:0">${svg}`)
  await page.screenshot({ path, omitBackground: true })
}
const res = 'android/app/src/main/res'
for (const [name, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  const dir = `${res}/mipmap-${name}`, s = 48 * k, f = 108 * k
  await save(`${dir}/ic_launcher.png`, s, s, art(s, s, s, true, 'border-radius:22%'))
  await save(`${dir}/ic_launcher_round.png`, s, s, art(s, s, s * 0.9, true, 'border-radius:50%'))
  await save(`${dir}/ic_launcher_foreground.png`, f, f, art(f, f, f * 0.62, false))
}
await save('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024, 1024, art(1024, 1024, 1024, true))
const { width, height } = { width: 2732, height: 2732 }
for (const f of readdirSync('ios/App/App/Assets.xcassets/Splash.imageset')) if (f.endsWith('.png')) await save(join('ios/App/App/Assets.xcassets/Splash.imageset', f), width, height, art(width, height, 700, true))
for (const d of readdirSync(res)) {
  const m = /^drawable(-(port|land)-(\w+))?$/.exec(d)
  if (!m || !readdirSync(`${res}/${d}`).includes('splash.png')) continue
  const k = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }[m[3]] ?? 1
  const [w, h] = m[2] === 'port' ? [320 * k, 480 * k] : [480 * k, 320 * k]
  await save(`${res}/${d}/splash.png`, w, h, art(w, h, 120 * k, true))
}
await browser.close()
