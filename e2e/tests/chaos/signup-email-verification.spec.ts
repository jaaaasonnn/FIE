import { spawnSync } from 'child_process'
import path from 'path'
import { test, expect } from '../../lib/test'
import { db } from '../../lib/db'
import { Actor, freshIp } from '../../lib/world'
import { AuthPage } from '../../pages'
import { runEmail } from '../../lib/runId'

// listing-message-link: someone who taps the listing's "Message Host", then signs up, with EMAIL_VERIFICATION_REQUIRED
// switched on. That switch stops booking, listing a home and paying for an account whose email is not confirmed
// (requireVerifiedEmail, src/lib/roles.ts); it does not stop messages, and a new account is signed in at once. So the
// person lands in the new thread straight after signing up and can write before confirming. Confirming later ends on
// the home page ("Continue to FieGH"), and the thread is in their inbox. Here because it restarts the app on 3201 with
// the switch on; the browser uses that server.

const RUN = path.resolve(__dirname, '../../run.mjs')
const launcher = (...args: string[]) => { const r = spawnSync('node', [RUN, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv }); if (r.status !== 0) throw new Error(`launcher ${args.join(' ')} failed: ${r.stdout}${r.stderr}`) }
const ON = 'http://localhost:3201'

test.describe('with EMAIL_VERIFICATION_REQUIRED on', () => {
  test.beforeAll(() => { launcher('app:kill', '3201'); launcher('app:start', '3201', '--email-verification') })
  test.afterAll(() => { launcher('app:kill', '3201'); launcher('app:start', '3201') })

  test('Message Host, then sign up: the new thread opens, the first message goes, booking waits for the email, the thread is still there after confirming', async ({ page, world }) => {
    const host = await world.host()
    const home = await world.listing(host, { instantBook: true })
    await page.context().setExtraHTTPHeaders({ 'x-vercel-forwarded-for': freshIp() })
    await page.goto(`${ON}/listings/${home.id}`)
    const button = page.locator('.soft-panel-lg').getByRole('button', { name: 'Message Host', exact: true })
    await button.scrollIntoViewIfNeeded()
    await button.click()
    await page.waitForURL(/\/login\?redirect=/)
    await page.getByRole('button', { name: 'Sign up free' }).click()
    const tag = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36)
    const person = new Actor('', runEmail('signup', tag), `Signup-pass-${tag}`, `E2E Signup ${tag}`, 'GUEST')
    world.people.push(person)
    await new AuthPage(page).signUp(person)

    // In the thread at once, on the server with the switch on
    await page.waitForURL(/\/dashboard\/guest\/messages\?/)
    expect(new URL(page.url()).origin).toBe(ON)
    expect(new URL(page.url()).searchParams.get('hostId')).toBe(host.id)
    await expect(page.getByText(`No messages yet. Say hello about ${home.title}.`, { exact: true })).toBeVisible()
    const row = await db.user.findUniqueOrThrow({ where: { email: person.email } })
    person.id = row.id
    expect(row.emailVerifiedAt).toBeNull()
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    await field.fill('Hello before confirming my email')
    const sent = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/messages')
    await page.locator('form button[type="submit"]').click()
    expect((await sent).status()).toBe(201)

    // The switch is on there: booking is refused until the email is confirmed
    person.cookie = (await page.context().cookies()).find((c) => c.name === 'fiegh_session')!.value
    const refused = await person.call('POST', '/api/bookings', { listingId: home.id, rentalMode: 'SHORT_STAY', ...world.dates(2) }, { server: 1 })
    expect(refused.status).toBe(403)
    expect(refused.json.code).toBe('EMAIL_NOT_VERIFIED')

    // Confirming: the link from the email, then "Continue to FieGH" (the home page); the thread is in the inbox
    const link = await person.linkFrom('Confirm your email')
    await page.goto(link)
    await page.getByRole('button', { name: 'Confirm my email' }).click()
    await page.getByRole('button', { name: 'Continue to FieGH' }).click()
    await page.waitForURL((url) => url.pathname === '/')
    await page.goto(`${ON}/dashboard/guest/messages`)
    await expect(page.locator('button', { hasText: host.name }).filter({ hasText: home.title })).toHaveCount(1)
    const after = await person.call('POST', '/api/bookings', { listingId: home.id, rentalMode: 'SHORT_STAY', ...world.dates(2) }, { server: 1 })
    expect(after.status, after.text).toBeLessThan(300)
  })
})
