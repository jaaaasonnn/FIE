// Explore's rows to look at (explore-rows): puts a known set of homes in the LOCAL test database, waits for the
// kept home page to show them, saves the page at 390 px, prints the home document's size, and takes the homes away
// again. Run with the stack up and no tests running (Explore shows every live home in the database):
//   node e2e/run.mjs exec node e2e/tools/explore-rows-shots.mjs <beta|forty|full> <label>
// Pictures: e2e/.reports/explore-rows/<label>/. Nothing is left behind: its people and homes are deleted at the end,
// and `--clean <set>` deletes those of a run that was stopped part way (their ids are in e2e/.state). `--keep` leaves
// them in place for another tool (explore-rows-cpu.mjs); `--clean <set>` then takes them away.
import { PrismaClient } from '@prisma/client'
import { chromium } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
if (!process.env.DATABASE_URL?.includes('127.0.0.1:54329/fiegh_e2e')) throw new Error('not the test database')
const db = new PrismaClient()
const B = 'http://localhost:3200'
const [set, label = set] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const STATE = new URL(`../.state/explore-rows-${set}.json`, import.meta.url)
const tag = Date.now().toString(36)
const ip = () => `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
const DAY = 86_400_000
async function call(cookie, method, url, body) {
  const r = await fetch(B + url, { method, headers: { origin: B, 'content-type': 'application/json', 'x-vercel-forwarded-for': ip(), ...(cookie ? { cookie: `fiegh_session=${cookie}` } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' })
  const text = await r.text(); let json = null; try { json = JSON.parse(text) } catch {}
  return { status: r.status, json, text, headers: r.headers }
}

async function clean() {
  if (!fs.existsSync(STATE)) return
  const { users } = JSON.parse(fs.readFileSync(STATE, 'utf8'))
  await db.listing.deleteMany({ where: { hostId: { in: users } } })
  await db.user.deleteMany({ where: { id: { in: users } } })
  fs.rmSync(STATE)
  console.log(`cleaned ${users.length} people and their homes`)
}
if (process.argv.includes('--clean')) { await clean(); await db.$disconnect(); process.exit(0) }

// Homes: [city, region, type, modes, title, nightly USD, { rating, reviews, checked, daysOld }]
const SH = ['SHORT_STAY'], SM = ['SHORT_STAY', 'TEMP_STAY'], MO = ['TEMP_STAY'], LT = ['PERMANENT'], ML = ['TEMP_STAY', 'PERMANENT']
const BETA = [
  ['Accra', 'Greater Accra', 'Apartment', SM, 'Bright flat in Osu near the market', 75, {}],
  ['Accra', 'Greater Accra', 'Apartment', SM, 'Quiet one-bedroom in East Legon', 60, {}],
  ['Accra', 'Greater Accra', 'Apartment', SM, 'Airport Residential studio flat', 85, {}],
  ['Accra', 'Greater Accra', 'House', SM, 'Family house in Dzorwulu with a garden', 140, {}],
  ['Accra', 'Greater Accra', 'Villa', SH, 'Villa with a pool in Cantonments', 260, {}],
  ['Kumasi', 'Ashanti', 'House', ['SHORT_STAY', 'PERMANENT'], 'Ahodwo house near the golf course', 90, {}],
  ['Kumasi', 'Ashanti', 'Studio', LT, 'Nhyiaeso studio for a long stay', 30, {}],
]
const CITIES = [['Accra', 'Greater Accra', 14], ['Kumasi', 'Ashanti', 9], ['Takoradi', 'Western', 6], ['Cape Coast', 'Central', 5], ['Tamale', 'Northern', 3], ['Ho', 'Volta', 3]]
const KINDS = [['Apartment', 'flat'], ['House', 'house'], ['Apartment', 'apartment'], ['Studio', 'studio'], ['Villa', 'villa'], ['Townhouse', 'townhouse'], ['Serviced apartment', 'serviced flat']]
const MODESET = [SH, SM, MO, LT, ML, SH, SM]
const WORDS = ['Sunny', 'Quiet', 'Spacious', 'Cosy', 'Modern', 'Breezy', 'Leafy', 'Bright', 'Calm', 'Airy']
function forty() {
  const out = []
  let i = 0
  for (const [city, region, n] of CITIES) for (let k = 0; k < n; k++, i++) {
    const [type, noun] = KINDS[i % KINDS.length]
    out.push([city, region, type, MODESET[i % MODESET.length], `${WORDS[i % WORDS.length]} ${noun} in ${city}`, 45 + (i * 17) % 180, {
      rating: i % 6 === 0 ? 4.6 + (i % 4) / 10 : i % 3 === 0 ? 4.1 : 0, reviews: i % 6 === 0 ? 3 + (i % 9) : i % 3 === 0 ? 2 : 0,
      checked: i % 7 === 2, daysOld: i % 4 === 0 ? 3 + i % 20 : 60 + i,
    }])
  }
  return out
}
function full() {
  const types = ['Villa', 'House', 'Studio'], modes = [SH, MO, LT]
  return Array.from({ length: 48 }, (_, i) => [`Full${i % 4}`, 'Central', types[i % 3], modes[Math.floor(i / 4) % 3], `A home of ${i % 2 ? 'four' : 'two'} rooms with a long name to fill its card ${i}`, 80 + i, { rating: i % 4 === 1 ? 4.8 : 0, reviews: i % 4 === 1 ? 5 : 0, checked: i % 4 === 2, daysOld: 0 }])
}
const HOMES = { beta: BETA, forty: forty(), full: full() }[set]
if (!HOMES) throw new Error('set: beta, forty or full')

const others = await db.listing.count({ where: { isActive: true, moderationHold: false, NOT: { photos: '[]' } } })
console.log(`live homes already in the database: ${others}`)
await clean()

const people = {}
for (const [who, role] of [['host', 'HOST'], ['admin', 'GUEST']]) {
  const email = `e2e-rows-${who}-${tag}@fiegh.test`, password = `Rows-pass-${tag}`
  const r = await call(null, 'POST', '/api/auth/signup', { name: who === 'host' ? 'Abena Owusu' : 'E2E Rows admin', email, password, role })
  if (r.status !== 201 && r.status !== 200) throw new Error(`sign-up ${r.status} ${r.text}`)
  const s = await call(null, 'POST', '/api/auth/signin', { identifier: email, password })
  people[who] = { id: r.json.user.id, cookie: /fiegh_session=([^;]+)/.exec(s.headers.get('set-cookie'))[1] }
}
fs.writeFileSync(STATE, JSON.stringify({ users: [people.host.id, people.admin.id] }))
await db.user.update({ where: { id: people.admin.id }, data: { role: 'ADMIN' } })

const ids = []
for (const [i, [city, region, propertyType, rentalModes, title, nightly, o]] of HOMES.entries()) {
  const r = await call(people.host.cookie, 'POST', '/api/listings', {
    title, description: 'A home made to look at Explore with. Not a real home.', propertyType, region, city, neighbourhood: null,
    bedrooms: 1 + (i % 4), bathrooms: 1, maxGuests: 2 + (i % 4), rentalModes, priceNightly: nightly, priceMonthly: nightly * 22, priceAnnual: nightly * 240,
    instantBook: true, lat: 5.6 + i / 100, lng: -0.18 - i / 100,
  })
  if (r.status !== 201) throw new Error(`listing ${r.status} ${r.text}`)
  const id = r.json.listing.id
  ids.push(id)
  const photo = `https://images.unsplash.com/photo-15${String(20_000_000 + i * 7919)}-1c1ef2d93688?w=1200&q=80`
  await db.listing.update({ where: { id }, data: { photos: JSON.stringify([photo]), avgRating: o.rating ?? 0, reviewCount: o.reviews ?? 0, createdAt: new Date(Date.now() - (o.daysOld ?? 0) * DAY) } })
  if (o.checked) await db.listingCheck.create({ data: { listingId: id, checkedById: people.admin.id, expiresAt: new Date(Date.now() + 300 * DAY), method: 'VISIT', checks: '[]', note: 'Made to look at Explore with.', digitalAddress: 'GA-183-8164', photos: JSON.stringify([photo]) } })
}
// An edit through the app, so the kept home page is drawn again
await call(people.host.cookie, 'PATCH', `/api/listings/${ids[0]}`, { title: HOMES[0][4] })

const dir = path.join('e2e/.reports/explore-rows', label)
fs.mkdirSync(dir, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'en-GH', timezoneId: 'Africa/Accra' })
  const last = HOMES.at(-1)[4]
  for (let t = 0; t < 40; t++) {
    await page.goto(B + '/', { waitUntil: 'load' })
    if (await page.locator('.explore-phone').getByText(last, { exact: false }).count()) break
    await page.waitForTimeout(3000)
  }
  const rows = await page.locator('.explore-row').evaluateAll((els) => els.map((el) => `${el.querySelector('h2').textContent} (${el.querySelectorAll('.explore-card').length})`))
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 300) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 150)) } window.scrollTo(0, 0) })
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(800)
  await page.screenshot({ path: path.join(dir, `390-${set}-full-page.png`), fullPage: true })
  await page.screenshot({ path: path.join(dir, `390-${set}-first-screen.png`) })
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  const html = await (await fetch(B + '/')).text()
  const report = { set, label, homes: HOMES.length, otherLiveHomes: others, rows, pageHeightPx: height, screens: +(height / 844).toFixed(1), htmlKB: +(Buffer.byteLength(html) / 1000).toFixed(3), htmlGzipKB: +(zlib.gzipSync(Buffer.from(html)).length / 1000).toFixed(3), cards: await page.locator('.explore-card').count() }
  fs.writeFileSync(path.join(dir, `${set}.json`), JSON.stringify(report, null, 1))
  console.log(JSON.stringify(report, null, 1))
} finally {
  await browser.close()
  if (!process.argv.includes('--keep')) await clean()
  await db.$disconnect()
}
