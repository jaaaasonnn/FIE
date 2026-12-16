import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../../lib/test'

// AS46 (seen on the beta on a phone): sending a message in an open conversation moved the page so the message field
// jumped to the top of the screen and the newest message went above it. The cause was scrollIntoView on the end of
// the thread: it scrolled the page too, putting that end (just above the field) at the top of the screen. On a phone
// now only the thread's own box scrolls, and the field keeps the focus (read-only while sending, and a tap on Send
// does not take the focus), so the keyboard stays open. Here, at 320 to 430 px: after sending with the Send button,
// the newest bubble and the field are both on screen and not covered, the page has not moved, and the field still has
// the focus. @core: it sets its own widths.

const WIDTHS = [320, 360, 390, 430]
const onlyIn = () => test.skip(!['chromium', 'iphone', 'android'].includes(test.info().project.name), 'widths are set by the test; three set-ups are enough')

/** On screen and the top element at its middle (not under the header, the bar or off the edge) */
async function seen(page: Page, el: Locator, what: string): Promise<string[]> {
  return el.evaluate((node, what) => {
    const b = node.getBoundingClientRect()
    const out: string[] = []
    if (b.top < 0 || b.bottom > window.innerHeight) out.push(`${what} is not on screen (${Math.round(b.top)} to ${Math.round(b.bottom)} of ${window.innerHeight})`)
    const at = document.elementFromPoint(b.left + b.width / 2, Math.min(Math.max(b.top + b.height / 2, 0), window.innerHeight - 1))
    if (!at || !(node === at || node.contains(at))) out.push(`${what} is covered by ${at?.tagName.toLowerCase()}.${at?.className}`)
    return out
  }, what)
}

test('a phone: after sending, the newest message and the field are on screen and the field keeps the focus @core', async ({ page, world, signIn }) => {
  onlyIn()
  test.setTimeout(180_000)
  const host = await world.host()
  const guest = await world.guest()
  const home = await world.listing(host)
  const bookingId = await world.mustBook(guest, home.id)
  // Enough messages that the thread scrolls
  for (let i = 0; i < 8; i++) {
    expect((await host.call('POST', '/api/messages', { receiverId: guest.id, content: `Host note ${i}: the gate code and the caretaker's hours`, bookingId, listingId: home.id })).status).toBe(201)
    expect((await guest.call('POST', '/api/messages', { receiverId: host.id, content: `Guest reply ${i}`, bookingId, listingId: home.id })).status).toBe(201)
  }
  await signIn(guest)
  const touch = test.info().project.name !== 'chromium'
  const found: string[] = []
  for (const width of WIDTHS) {
    // About a phone's visible height with the keyboard open
    await page.setViewportSize({ width, height: 600 })
    await page.goto('/dashboard/guest/messages', { waitUntil: 'load' })
    await page.getByRole('button').filter({ hasText: host.name }).click()
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    await expect(field).toBeVisible()
    await field.click()
    const text = `Sent at ${width} px ${Date.now()}`
    await field.fill(text)
    const before = await page.evaluate(() => window.scrollY)
    const send = page.locator('form button[type="submit"]')
    if (touch) await send.tap()
    else await send.click()
    const bubble = page.locator('div.rounded-2xl.text-sm', { hasText: text })
    await expect(bubble).toHaveCount(1)
    await expect(field).toHaveValue('')
    // The thread's smooth scroll has finished: its position stops changing
    let last = -1
    await expect.poll(async () => {
      const now = await bubble.evaluate((el) => Math.round(el.getBoundingClientRect().top))
      const still = now === last
      last = now
      return still
    }, { intervals: [150] }).toBe(true)
    const where = `${width}px`
    found.push(...(await seen(page, bubble, `${where}: the newest message`)).concat(await seen(page, field, `${where}: the field`)))
    const after = await page.evaluate(() => window.scrollY)
    if (after !== before) found.push(`${where}: the page moved from ${before} to ${after}`)
    if (!(await field.evaluate((el) => el === document.activeElement))) found.push(`${where}: the field lost the focus (the keyboard would close)`)
  }
  expect(found).toEqual([])
})
