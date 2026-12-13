import fs from 'fs'
import path from 'path'
import type { Page } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { comparePng } from '../../lib/png'
import { measured } from '../../lib/race'
import type { Actor } from '../../lib/world'

// AS45: the Messages pages look exactly as they did on main wherever they already fitted. Not a check of the normal
// runs: only with E2E_MSG_SHOTS=<label>, which saves e2e/.reports/messages-shots/<label>/; with E2E_MSG_BASE=<label>
// as well, each picture is compared with that label's picture of the same name (the stage 4 rule: same size, no pixel
// more than one colour level apart). Run once on a clean build of main, once on the branch, with the same font files.
// Desktop (Chromium, 1280 and 768 px): both inboxes with a conversation open, one of them holding a long unbroken word
// and a long link. Phones (Chromium, iPhone and Android set-ups at 320, 390 and 430 px): both inbox lists, and at 390
// and 430 px a conversation that already fitted (short title, no unbroken word). The same people, words and dates
// each time.

const LABEL = process.env.E2E_MSG_SHOTS
const BASE = process.env.E2E_MSG_BASE
const ROOT = path.join(__dirname, '..', '..', '.reports', 'messages-shots')
const NOISE = 1

test.skip(!LABEL, 'pictures for the AS45 comparison: E2E_MSG_SHOTS=<label>')
test.beforeEach(() => { test.skip(!['chromium', 'iphone', 'android'].includes(test.info().project.name), 'three set-ups') })

const differences: string[] = []
async function shoot(page: Page, name: string) {
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(800)
  const file = `${test.info().project.name}-${page.viewportSize()!.width}-${name}.png`
  const dir = path.join(ROOT, LABEL!)
  fs.mkdirSync(dir, { recursive: true })
  const covered = test.info().project.name === 'iphone' ? ['.logo-mark', '.bottom-bar-mark'] : []
  const shot = await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide', mask: covered.map((c) => page.locator(c)) })
  fs.writeFileSync(path.join(dir, file), shot)
  if (!BASE) return
  const before = path.join(ROOT, BASE, file)
  if (!fs.existsSync(before)) { differences.push(`${file}: no picture in ${BASE}`); return }
  const compared = comparePng(fs.readFileSync(before), shot, NOISE)
  if (!compared) { differences.push(`${file}: a different size from ${BASE}`); return }
  if (compared.withinNoise) measured(`${file}: ${compared.withinNoise} pixels one colour level apart (edge noise)`)
  if (compared.differ > 0 || compared.withinNoise) fs.writeFileSync(path.join(dir, file.replace(/\.png$/, '.diff.png')), compared.picture)
  if (compared.differ > 0) differences.push(`${file}: ${compared.differ} pixels differ from ${BASE} by more than ${NOISE} colour level`)
}

test('the Messages pages look as they did on main where they already fitted @core', async ({ page, world, signIn }) => {
  test.setTimeout(600_000)
  const host = await world.host({ name: 'Kofi Boateng' })
  const ama = await world.guest({ name: 'Ama Mensah' })
  const yaw = await world.guest({ name: 'Yaw Owusu' })
  const studio = await world.listing(host, { title: 'Beach studio' })
  const house = await world.listing(host, { title: 'Family house by the lagoon' })
  const thread = async (guest: Actor, home: { id: string }, words: [Actor, string][], day: number) => {
    const bookingId = await world.mustBook(guest, home.id)
    for (const [from, content] of words) {
      const to = from.id === host.id ? guest : host
      expect((await from.call('POST', '/api/messages', { receiverId: to.id, content, bookingId, listingId: home.id })).status).toBe(201)
    }
    // Fixed dates, read: every time label is a date ("5 Jan") and no row carries an unread count
    const sent = await db.message.findMany({ where: { bookingId }, orderBy: { createdAt: 'asc' }, select: { id: true } })
    for (const [i, m] of sent.entries()) await db.message.update({ where: { id: m.id }, data: { createdAt: new Date(Date.UTC(2026, 0, day, 9, i * 7)), isRead: true } })
  }
  await thread(ama, studio, [
    [host, 'Welcome!'],
    [ama, 'Thank you'],
    [host, 'The key is with the caretaker at the gate. He is there from seven in the morning until late in the evening.'],
    [ama, 'We land at about six in the evening and will come straight from the airport, so around eight.'],
  ], 6)
  await thread(yaw, house, [
    [host, 'Directions: https://www.example.com/directions/to/the/house/by/the/lagoon?from=kotoka-international-airport&by=car'],
    [yaw, `My booking note says ${'Supercalifragilisticexpialidocious'.repeat(3)}`],
  ], 5)
  differences.length = 0

  const project = test.info().project.name
  if (project === 'chromium') {
    for (const width of [1280, 768]) {
      await page.setViewportSize({ width, height: 900 })
      for (const [who, url, name] of [[ama, '/dashboard/guest/messages', 'guest-plain'], [yaw, '/dashboard/guest/messages', 'guest-long'], [host, '/dashboard/host/messages', 'host']] as const) {
        await page.context().clearCookies()
        await signIn(who)
        await page.goto(url, { waitUntil: 'load' })
        await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
        await shoot(page, name)
      }
    }
  }
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    for (const [who, url, other, name] of [[ama, '/dashboard/guest/messages', host, 'guest'], [host, '/dashboard/host/messages', yaw, 'host']] as const) {
      await page.context().clearCookies()
      await signIn(who)
      await page.goto(url, { waitUntil: 'load' })
      const row = page.getByRole('button').filter({ hasText: other.name })
      await expect(row).toBeVisible()
      await shoot(page, `${name}-list`)
      if (who === ama && width >= 390) {
        await row.click()
        await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
        await shoot(page, 'guest-thread')
      }
    }
  }
  expect(differences).toEqual([])
})
