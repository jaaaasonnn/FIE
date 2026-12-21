import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { Actor, freshIp, type World } from '../../lib/world'
import { AuthPage } from '../../pages'
import { runEmail } from '../../lib/runId'
import { recordShifts, shiftOf } from '../../lib/layoutShift'
import { audit } from '../../lib/phoneFit'

// listing-message-link: the listing page's booking card has a second "Message Host", under "No charge until booking
// confirmed" (or "Host must approve your request"), going where the host section's button goes: the thread with the
// host about this home, through log-in first when signed out. And sign-up on the log-in page now follows the
// `redirect` address as log-in does (it went to the dashboard whatever the address said), with the same check:
// a path on this site only (src/lib/safeRedirect.ts).

const card = (page: Page) => page.locator('.soft-panel-lg')
const cardMessageHost = (page: Page) => card(page).getByRole('button', { name: 'Message Host', exact: true })
const bookControl = (page: Page) => card(page).getByRole('button', { name: /^(Instant Book|Request to Book)$/ }).or(card(page).getByRole('link', { name: 'Log in to Book' }))
const FIELD = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true })

async function homeOf(world: World, o: { instantBook?: boolean } = {}) {
  const host = await world.host()
  const home = await world.listing(host, { instantBook: o.instantBook ?? true })
  return { host, home }
}

/** The thread with `host` about `title` is open and empty, ready for a first message; the address names both */
async function threadOpen(page: Page, host: Actor, home: { id: string; title: string }) {
  await page.waitForURL(/\/dashboard\/guest\/messages\?/)
  const url = new URL(page.url())
  expect(url.searchParams.get('hostId')).toBe(host.id)
  expect(url.searchParams.get('listingId')).toBe(home.id)
  await expect(page.getByText(`No messages yet. Say hello about ${home.title}.`, { exact: true })).toBeVisible()
  await expect(FIELD(page)).toBeEditable()
}

async function sendFirst(page: Page, text: string) {
  await FIELD(page).fill(text)
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/messages')
  await page.locator('form button[type="submit"]').click()
  expect((await sent).status()).toBe(201)
  await expect(page.locator('div.rounded-2xl', { hasText: new RegExp(`^${text}`) })).toBeVisible()
}

/** A person who signs up through the form: a run-tagged address, and the world removes them afterwards */
function newPerson(world: World): Actor {
  const tag = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36)
  const person = new Actor('', runEmail('signup', tag), `Signup-pass-${tag}`, `E2E Signup ${tag}`, 'GUEST')
  world.people.push(person)
  return person
}
async function adopt(person: Actor) {
  person.id = (await db.user.findUniqueOrThrow({ where: { email: person.email } })).id
}

async function topOf(l: Locator) { return (await l.boundingBox())!.y }

test.describe('the booking card\'s "Message Host"', () => {
  test('signed in: it sits under "No charge until booking confirmed", opens the thread and the first message goes @core', async ({ page, world, signIn }) => {
    const { host, home } = await homeOf(world)
    const guest = await world.guest()
    await signIn(guest)
    await page.goto(`/listings/${home.id}`)
    await expect(card(page).getByText('No charge until booking confirmed', { exact: true })).toBeVisible()
    // Two on the page: the host section's and the card's, same words
    await expect(page.getByRole('button', { name: 'Message Host', exact: true })).toHaveCount(2)
    await cardMessageHost(page).scrollIntoViewIfNeeded()
    await expect(cardMessageHost(page)).toBeVisible()
    await cardMessageHost(page).click()
    await threadOpen(page, host, home)
    await sendFirst(page, 'Is the home close to the beach?')
    const r = await host.call('GET', `/api/messages?otherUserId=${guest.id}`)
    expect((r.json.messages as { senderId: string; content: string }[]).filter((m) => m.senderId === guest.id).map((m) => m.content)).toEqual(['Is the home close to the beach?'])
  })

  test('on a home that takes requests it sits under "Host must approve your request" @core', async ({ page, world }) => {
    const { home } = await homeOf(world, { instantBook: false })
    await page.goto(`/listings/${home.id}`)
    const line = card(page).getByText('Host must approve your request', { exact: true })
    await expect(line).toBeVisible()
    await cardMessageHost(page).scrollIntoViewIfNeeded()
    expect(await topOf(cardMessageHost(page))).toBeGreaterThan(await topOf(line))
  })

  test('signed out: it goes to log in, and logging in lands in the thread @core', async ({ page, world }) => {
    const { host, home } = await homeOf(world)
    const guest = await world.guest()
    await page.goto(`/listings/${home.id}`)
    await cardMessageHost(page).scrollIntoViewIfNeeded()
    await cardMessageHost(page).click()
    await page.waitForURL(/\/login\?redirect=/)
    expect(new URL(page.url()).searchParams.get('redirect')).toBe(`/dashboard/guest/messages?hostId=${host.id}&listingId=${home.id}`)
    await new AuthPage(page).logIn(guest.email, guest.password)
    await threadOpen(page, host, home)
  })

  test('signed out: signing up instead lands in the new thread, and the first message goes @core', async ({ page, world }) => {
    const { host, home } = await homeOf(world)
    await page.goto(`/listings/${home.id}`)
    await cardMessageHost(page).scrollIntoViewIfNeeded()
    await cardMessageHost(page).click()
    await page.waitForURL(/\/login\?redirect=/)
    await page.getByRole('button', { name: 'Sign up free' }).click()
    const person = newPerson(world)
    await new AuthPage(page).signUp(person)
    await threadOpen(page, host, home)
    await adopt(person)
    await sendFirst(page, 'Hello, I have just joined. Is it free in March?')
    const r = await host.call('GET', `/api/messages?otherUserId=${person.id}`)
    expect((r.json.messages as { content: string }[]).map((m) => m.content)).toEqual(['Hello, I have just joined. Is it free in March?'])
  })

  test('the host section\'s "Message Host" still goes the same way, and signing up from it lands in the thread @core', async ({ page, world }) => {
    const { host, home } = await homeOf(world)
    await page.goto(`/listings/${home.id}`)
    const first = page.getByRole('button', { name: 'Message Host', exact: true }).first()
    await first.scrollIntoViewIfNeeded()
    await first.click()
    await page.waitForURL(/\/login\?redirect=/)
    await page.getByRole('button', { name: 'Sign up free' }).click()
    const person = newPerson(world)
    await new AuthPage(page).signUp(person)
    await threadOpen(page, host, home)
    await adopt(person)
  })

  test('the owner sees no "Message Host" in the card @core', async ({ page, world, signIn }) => {
    const { host, home } = await homeOf(world)
    await signIn(host)
    await page.goto(`/listings/${home.id}`)
    await expect(page.getByText('This is your listing').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Message Host', exact: true })).toHaveCount(0)
  })
})

test.describe('signing up follows the address, as logging in does', () => {
  test('sign-up with no address goes to the dashboard, as before @core', async ({ page, world }) => {
    await new AuthPage(page).gotoSignUp()
    const person = newPerson(world)
    await new AuthPage(page).signUp(person)
    await page.waitForURL(/\/dashboard\/guest$/)
    await adopt(person)
  })

  test('sign-up with an address on this site goes there @core', async ({ page, world }) => {
    await new AuthPage(page).gotoSignUp(`&redirect=${encodeURIComponent('/account')}`)
    const person = newPerson(world)
    await new AuthPage(page).signUp(person)
    await page.waitForURL(/\/account$/)
    await adopt(person)
  })

  // Every way of naming another website, through sign-up and through log-in: the person ends on their dashboard
  // and the browser never asks for the other site. "/\t/…" and "/\n/…": browsers drop tabs and newlines from an
  // address, so they read as "//…" (another site); the old check let them through.
  const EVIL = ['https://evil.example/steal', '//evil.example/steal', '/\\evil.example', '/\t/evil.example', '/\n/evil.example']

  test('sign-up never sends anyone to another website', async ({ page, world }) => {
    const asked: string[] = []
    await page.route((url) => url.hostname.endsWith('evil.example'), (route) => { asked.push(route.request().url()); return route.abort('blockedbyclient') })
    for (const evil of EVIL) {
      await page.context().clearCookies()
      // (sign-up allows 5 an hour from one address: each comes from its own)
      await page.context().setExtraHTTPHeaders({ 'x-vercel-forwarded-for': freshIp() })
      await new AuthPage(page).gotoSignUp(`&redirect=${encodeURIComponent(evil)}`)
      const person = newPerson(world)
      await new AuthPage(page).signUp(person)
      await expect(page, JSON.stringify(evil)).toHaveURL(/localhost:(3200|3443)\/dashboard\/guest$/)
      await adopt(person)
    }
    expect(asked).toEqual([])
  })

  test('log-in never sends anyone to another website, tabs and newlines included', async ({ page, world }) => {
    const guest = await world.guest()
    const asked: string[] = []
    await page.route((url) => url.hostname.endsWith('evil.example'), (route) => { asked.push(route.request().url()); return route.abort('blockedbyclient') })
    for (const evil of EVIL) {
      await page.context().clearCookies()
      await new AuthPage(page).gotoLogin(`?redirect=${encodeURIComponent(evil)}`)
      await new AuthPage(page).logIn(guest.email, guest.password)
      await expect(page, JSON.stringify(evil)).toHaveURL(/localhost:(3200|3443)\/dashboard\/guest$/)
    }
    expect(asked).toEqual([])
  })
})

test.describe('the card\'s "Message Host" fits and moves nothing', () => {
  const WIDTHS = [320, 360, 390, 430, 1280]

  test('at every width it is under the Book button, on one line, inside the card, with no layout shift, signed out and in', async ({ page, world, signIn }) => {
    test.setTimeout(180_000)
    const { home } = await homeOf(world)
    const guest = await world.guest()
    await recordShifts(page)
    // A desktop: every page has the header's own small shift at 1280 px (AS37, before this branch). Counted here
    // apart: any shift with a part outside the header
    await page.addInitScript(() => {
      const rec = { total: 0 }
      ;(window as unknown as { __shiftOutsideHeader: typeof rec }).__shiftOutsideHeader = rec
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node }[] })[]) {
          if (e.hadRecentInput) continue
          if ((e.sources ?? []).some((x) => !(x.node instanceof Element && x.node.closest('header')))) rec.total += e.value
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    for (const who of ['signed out', 'signed in'] as const) {
      if (who === 'signed in') await signIn(guest)
      for (const width of WIDTHS) {
        const where = `${who} at ${width} px`
        await page.setViewportSize({ width, height: width < 768 ? 740 : 800 })
        const shift = await shiftOf(page, `/listings/${home.id}`)
        if (width < 768) expect(shift.total, `${where}: ${shift.worst.join('; ')}`).toBe(0)
        else {
          expect(await page.evaluate(() => (window as unknown as { __shiftOutsideHeader: { total: number } }).__shiftOutsideHeader.total), `${where}: ${shift.worst.join('; ')}`).toBe(0)
          expect(shift.total, `${where} (AS37, the header only): ${shift.worst.join('; ')}`).toBeLessThan(0.005)
        }
        const button = cardMessageHost(page)
        await button.scrollIntoViewIfNeeded()
        const [b, book, line, box] = await Promise.all([button.boundingBox(), bookControl(page).boundingBox(), card(page).getByText('No charge until booking confirmed', { exact: true }).boundingBox(), card(page).boundingBox()])
        // Under the Book button and the line under it, so it cannot move the Book button
        expect(b!.y, where).toBeGreaterThanOrEqual(book!.y + book!.height)
        expect(b!.y, where).toBeGreaterThanOrEqual(line!.y + line!.height)
        // Inside the card, a full row, 44 px or more on a phone, its words on one line and not cut
        expect(b!.x, where).toBeGreaterThanOrEqual(box!.x)
        expect(b!.x + b!.width, where).toBeLessThanOrEqual(box!.x + box!.width + 0.5)
        if (width < 768) expect(b!.height, where).toBeGreaterThanOrEqual(44)
        const fit = await button.evaluate((el) => {
          const r = document.createRange(); r.selectNodeContents(el)
          const lines = new Set(Array.from(r.getClientRects()).filter((x) => x.width > 1).map((x) => Math.round(x.top))).size
          return { lines, cut: el.scrollWidth > el.clientWidth + 1 }
        })
        expect(fit, where).toEqual({ lines: 1, cut: false })
        if (width < 768) expect(await audit(page, `listing, ${where}`), where).toEqual([])
      }
    }
  })
})
