// The link-preview picture a page shows when it has none of its own (lib/seo.ts, DEFAULT_OG_IMAGE): the mark from
// src/app/icon.png, centred on the brand's off-white, 1200 x 630 (the size Open Graph and Twitter's large card ask
// for). No words. Drawn with Chromium's canvas, as scripts/app-icons.mjs draws the app icons.
//
//   node scripts/og-image.mjs     writes public/og-image.png
import { chromium } from 'playwright'
import { readFileSync, writeFileSync } from 'fs'
// The app icons' background (ICON_BACKGROUND in scripts/app-icons.mjs, which draws when imported)
const ICON_BACKGROUND = '#FAF7F2'

export const OG_WIDTH = 1200
export const OG_HEIGHT = 630
/** The mark's height as a share of the picture's: room around it, as a preview crops the edges */
const MARK_SHARE = 0.48

const source = `data:image/png;base64,${readFileSync('src/app/icon.png').toString('base64')}`

const browser = await chromium.launch()
const page = await browser.newPage()
const b64 = await page.evaluate(async ({ source, background, W, H, share }) => {
  const img = new Image()
  img.src = source
  await img.decode()
  const S = img.width
  const probe = Object.assign(document.createElement('canvas'), { width: S, height: S }).getContext('2d')
  probe.drawImage(img, 0, 0)
  const data = probe.getImageData(0, 0, S, S).data
  let x0 = S, y0 = S, x1 = 0, y1 = 0
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (data[(y * S + x) * 4 + 3] > 0) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const w = x1 - x0 + 1, h = y1 - y0 + 1
  const k = (H * share) / h
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H })
  const g = c.getContext('2d')
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.fillStyle = background
  g.fillRect(0, 0, W, H)
  g.drawImage(img, x0, y0, w, h, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k)
  return c.toDataURL('image/png').split(',')[1]
}, { source, background: ICON_BACKGROUND, W: OG_WIDTH, H: OG_HEIGHT, share: MARK_SHARE })

writeFileSync('public/og-image.png', Buffer.from(b64, 'base64'))
console.log('wrote public/og-image.png')
await browser.close()
