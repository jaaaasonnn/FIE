// npx vitest run -c scripts/preview-seed.vitest.mts
// The beta seed without any database: its guards (each refusal, and that a refusal never repeats a secret), the rows
// it would write (counts, ids, dates, no contact details, the app's own rules for a live, checked, rated home, and
// Explore's rows) and the photos it draws (to a temporary folder, never uploaded).
import { describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import {
  AVG_RATING, BACKGROUND, BCRYPT_COST, BOOKINGS_CREATED, CHECK_ITEMS, CHECK_METHOD, CHECK_NOTE, CITIES, ID_PREFIX,
  NEW_CREATED, OLD_CREATED, PHOTO_HEIGHT, PHOTO_WIDTH, REFUSALS, SAFETY_FLAG, buildSeed, checkExpiry, checkGuards,
  drawPhoto, isSeedEmail, listingIds, parseArgs, passwordRefusal, photoPath, photoUrl, refsInDatabaseUrl, safeError,
  seedPeople, summarise,
} from './preview-seed.mjs'
import { blockerRefusal, findBlockers } from './preview-unseed.mjs'
import * as exploreRows from '@/lib/exploreRows'
import { CHECK_ITEM_KEYS, CHECK_METHODS, MIN_CHECK_NOTE, checkExpiry as appCheckExpiry, liveCheck, markRefusal } from '@/lib/listingCheckRules'
import { hasContactDetails } from '@/lib/moderation'
import { parseDigitalAddress } from '@/lib/digitalAddress'
import { AMENITIES_LIST, GHANA_REGIONS, PROPERTY_TYPES } from '@/lib/utils'
import { depositIsSound, parseListingDetails, parseListingMoney } from '@/lib/listingInput'

const ROOT = path.resolve(__dirname, '..')
const REF = 'abcdefghijklmnopqrst'
const OTHER = 'zyxwvutsrqponmlkjihg'
const LIVE = 'livelivelivelivelive'
const PW = 'pooler-secret-pw'
const KEY = 'service-role-secret-key'
const BASE = 'jasondanquah40@gmail.com'
const NOW = new Date('2026-12-13T10:00:00.000Z')
const SUPABASE_URL = `https://${REF}.supabase.co`

const pooler = (ref) => `postgresql://postgres.${ref}:${PW}@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1`
const direct = (ref) => `postgresql://postgres:${PW}@db.${ref}.supabase.co:5432/postgres`
const goodEnv = () => ({
  DATABASE_URL: pooler(REF), DIRECT_URL: direct(REF), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: KEY, NEXTAUTH_URL: 'https://beta.fiegh.com',
})
const goodArgv = () => ['--ref', REF, '--email-base', BASE, SAFETY_FLAG]
const LIVE_ENV_FILE = `DATABASE_URL="${pooler(LIVE)}"\nDIRECT_URL="${direct(LIVE)}"\nSUPABASE_URL="https://${LIVE}.supabase.co"\n`
const guard = (argv = goodArgv(), env = goodEnv(), envFileText = LIVE_ENV_FILE) => checkGuards({ args: parseArgs(argv), env, envFileText })
const SECRETS = [REF, OTHER, LIVE, PW, KEY, 'pooler.supabase.com', 'supabase.co', 'jasondanquah40']

describe('guards', () => {
  it('passes with the preview project, the beta address, the flag and a Gmail base', () => {
    const g = guard()
    expect(g.refusal).toBeUndefined()
    expect(g.config).toMatchObject({ ref: REF, supabaseUrl: SUPABASE_URL, emailBase: BASE, dryRun: false })
  })

  it('reads --ref=value and --dry-run', () => {
    expect(guard([`--ref=${REF}`, `--email-base=${BASE}`, SAFETY_FLAG, '--dry-run']).config.dryRun).toBe(true)
  })

  it('refuses an option it does not know', () => {
    expect(guard([...goodArgv(), '--force']).refusal).toBe(REFUSALS.unknownOption)
    expect(guard([...goodArgv(), '--ref']).refusal).toBe(REFUSALS.unknownOption)
  })

  it('refuses without --i-mean-fiegh-preview', () => {
    expect(guard(['--ref', REF, '--email-base', BASE]).refusal).toBe(REFUSALS.noFlag)
    expect(guard(['--ref', REF, '--email-base', BASE, '--i-mean-fiegh']).refusal).toBe(REFUSALS.unknownOption)
  })

  it('refuses a missing or malformed --ref', () => {
    expect(guard(['--email-base', BASE, SAFETY_FLAG]).refusal).toBe(REFUSALS.noRef)
    expect(guard(['--ref', 'short', '--email-base', BASE, SAFETY_FLAG]).refusal).toBe(REFUSALS.noRef)
    expect(guard(['--ref', REF.toUpperCase(), '--email-base', BASE, SAFETY_FLAG]).refusal).toBe(REFUSALS.noRef)
  })

  it('refuses a DATABASE_URL for another project', () => {
    expect(guard(goodArgv(), { ...goodEnv(), DATABASE_URL: undefined }).refusal).toBe(REFUSALS.noDatabaseUrl)
    expect(guard(goodArgv(), { ...goodEnv(), DATABASE_URL: pooler(OTHER) }).refusal).toBe(REFUSALS.databaseRef)
    expect(guard(goodArgv(), { ...goodEnv(), DATABASE_URL: direct(OTHER) }).refusal).toBe(REFUSALS.databaseRef)
    expect(guard(goodArgv(), { ...goodEnv(), DATABASE_URL: 'postgresql://postgres:pw@localhost:5432/postgres' }).refusal).toBe(REFUSALS.databaseRef)
    expect(guard(goodArgv(), { ...goodEnv(), DATABASE_URL: 'not a url' }).refusal).toBe(REFUSALS.databaseRef)
    // A pooler user for one project on another project's direct host names two projects
    expect(guard(goodArgv(), { ...goodEnv(), DATABASE_URL: `postgresql://postgres.${REF}:pw@db.${OTHER}.supabase.co:5432/postgres` }).refusal).toBe(REFUSALS.databaseRef)
  })

  it('takes the ref from the pooler user and the direct host alike', () => {
    expect(refsInDatabaseUrl(pooler(REF))).toEqual([REF])
    expect(refsInDatabaseUrl(direct(REF))).toEqual([REF])
    expect(guard(goodArgv(), { ...goodEnv(), DATABASE_URL: direct(REF) }).refusal).toBeUndefined()
  })

  it('refuses a DIRECT_URL for another project, and runs without one', () => {
    expect(guard(goodArgv(), { ...goodEnv(), DIRECT_URL: direct(OTHER) }).refusal).toBe(REFUSALS.directRef)
    expect(guard(goodArgv(), { ...goodEnv(), DIRECT_URL: undefined }).refusal).toBeUndefined()
  })

  it('refuses a SUPABASE_URL for another project', () => {
    expect(guard(goodArgv(), { ...goodEnv(), SUPABASE_URL: undefined }).refusal).toBe(REFUSALS.noSupabaseUrl)
    expect(guard(goodArgv(), { ...goodEnv(), SUPABASE_URL: `https://${OTHER}.supabase.co` }).refusal).toBe(REFUSALS.supabaseRef)
    expect(guard(goodArgv(), { ...goodEnv(), SUPABASE_URL: `http://${REF}.supabase.co` }).refusal).toBe(REFUSALS.supabaseRef)
    expect(guard(goodArgv(), { ...goodEnv(), SUPABASE_URL: `https://${REF}.supabase.co.evil.example` }).refusal).toBe(REFUSALS.supabaseRef)
    expect(guard(goodArgv(), { ...goodEnv(), SUPABASE_URL: `https://${REF}.supabase.co/rest` }).refusal).toBe(REFUSALS.supabaseRef)
    expect(guard(goodArgv(), { ...goodEnv(), SUPABASE_URL: `${SUPABASE_URL}/` }).config.supabaseUrl).toBe(SUPABASE_URL)
  })

  it('refuses without the service role key', () => {
    expect(guard(goodArgv(), { ...goodEnv(), SUPABASE_SERVICE_ROLE_KEY: '' }).refusal).toBe(REFUSALS.noServiceKey)
  })

  it('refuses the project named in the repository .env', () => {
    const env = { ...goodEnv(), DATABASE_URL: pooler(LIVE), DIRECT_URL: direct(LIVE), SUPABASE_URL: `https://${LIVE}.supabase.co` }
    expect(guard(['--ref', LIVE, '--email-base', BASE, SAFETY_FLAG], env).refusal).toBe(REFUSALS.liveEnv)
    expect(guard(['--ref', LIVE, '--email-base', BASE, SAFETY_FLAG], env, `export SUPABASE_URL=https://${LIVE}.supabase.co`).refusal).toBe(REFUSALS.liveEnv)
    expect(guard(['--ref', LIVE, '--email-base', BASE, SAFETY_FLAG], env, null).refusal).toBeUndefined()
  })

  it('refuses any NEXTAUTH_URL but exactly the beta address', () => {
    for (const NEXTAUTH_URL of [undefined, '', 'https://beta.fiegh.com/', 'http://beta.fiegh.com', 'https://fiegh.com', 'https://BETA.fiegh.com', 'http://localhost:3000']) {
      expect(guard(goodArgv(), { ...goodEnv(), NEXTAUTH_URL }).refusal).toBe(REFUSALS.nextauthUrl)
    }
  })

  it('refuses an email base that is not plain Gmail', () => {
    for (const base of [undefined, 'admin@fiegh.demo', 'jason@fiegh.com', 'jasondanquah40@googlemail.com', 'jasondanquah40+x@gmail.com', 'Jason@gmail.com', 'a..b@gmail.com', 'jasondanquah40@gmail.com.evil.example']) {
      const argv = ['--ref', REF, SAFETY_FLAG, ...(base ? ['--email-base', base] : [])]
      expect(guard(argv).refusal).toBe(REFUSALS.emailBase)
    }
  })

  it('accepts only the base plus a seed tag as a seed address', () => {
    expect(isSeedEmail('jasondanquah40+seed-host-accra@gmail.com', BASE)).toBe(true)
    for (const email of ['jasondanquah40@gmail.com', 'jasondanquah40+host@gmail.com', 'jasondanquah40+seed-@gmail.com', 'jasondanquah40+seed-x@fiegh.demo',
      'other+seed-x@gmail.com', 'jasondanquah40+seed-x@gmail.com.evil', 'jasondanquah40+seed-X@gmail.com', 'jasondanquahX40+seed-x@gmail.com']) {
      expect(isSeedEmail(email, BASE)).toBe(false)
    }
    expect(seedPeople(BASE).every((p) => isSeedEmail(p.email, BASE))).toBe(true)
  })

  it('unseed needs no email base', () => {
    const g = checkGuards({ args: parseArgs(['--ref', REF, SAFETY_FLAG], { emailBase: false }), env: goodEnv(), envFileText: LIVE_ENV_FILE, needsEmailBase: false })
    expect(g.refusal).toBeUndefined()
    expect(parseArgs(['--ref', REF, SAFETY_FLAG, '--email-base', BASE], { emailBase: false }).unknown).toBe(true)
  })

  it('never repeats a secret in a refusal', () => {
    const cases = [
      guard(['--ref', REF, '--email-base', BASE]),
      guard(goodArgv(), { ...goodEnv(), DATABASE_URL: pooler(OTHER) }),
      guard(goodArgv(), { ...goodEnv(), DIRECT_URL: direct(OTHER) }),
      guard(goodArgv(), { ...goodEnv(), SUPABASE_URL: `https://${OTHER}.supabase.co` }),
      guard(goodArgv(), { ...goodEnv(), NEXTAUTH_URL: 'https://fiegh.com' }),
      guard(['--ref', REF, SAFETY_FLAG, '--email-base', 'jason@fiegh.demo']),
      guard(['--ref', LIVE, '--email-base', BASE, SAFETY_FLAG], { ...goodEnv(), DATABASE_URL: pooler(LIVE), DIRECT_URL: direct(LIVE), SUPABASE_URL: `https://${LIVE}.supabase.co` }),
    ]
    for (const c of cases) {
      expect(c.refusal).toBeTruthy()
      for (const s of SECRETS) expect(c.refusal).not.toContain(s)
    }
    for (const sentence of Object.values(REFUSALS)) for (const s of SECRETS) expect(sentence).not.toContain(s)
  })

  it('an error is reported by its kind and code only', () => {
    const e = Object.assign(new Error(`Can't reach database server at aws-0-eu-west-1.pooler.supabase.com:6543 ${PW}`), { code: 'P1001' })
    expect(safeError(e)).toBe('Error (code P1001)')
    expect(safeError({ code: `x ${PW}` })).toBe('Object')
  })

  it('refuses a password the site would refuse', () => {
    expect(passwordRefusal('short')).toBe(REFUSALS.password)
    expect(passwordRefusal('x'.repeat(201))).toBe(REFUSALS.password)
    expect(passwordRefusal(undefined)).toBe(REFUSALS.password)
    expect(passwordRefusal('long enough')).toBeNull()
  })

  it('hashes at the cost sign-up uses', () => {
    const signup = fs.readFileSync(path.join(ROOT, 'src/app/api/auth/signup/route.ts'), 'utf8')
    expect(signup).toContain(`bcrypt.hash(password, ${BCRYPT_COST})`)
  })
})

describe('the scripts from the command line', () => {
  const run = (script, argv, env) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...argv], {
    cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  })

  it('the seed refuses with exit code 2 and one fixed sentence', () => {
    const cases = [
      [goodArgv().filter((a) => a !== SAFETY_FLAG), goodEnv(), REFUSALS.noFlag],
      [goodArgv(), { ...goodEnv(), DATABASE_URL: pooler(OTHER) }, REFUSALS.databaseRef],
      [goodArgv(), { ...goodEnv(), SUPABASE_URL: `https://${OTHER}.supabase.co` }, REFUSALS.supabaseRef],
      [goodArgv(), { ...goodEnv(), NEXTAUTH_URL: 'https://fiegh.com' }, REFUSALS.nextauthUrl],
      [['--ref', REF, SAFETY_FLAG, '--email-base', 'demo@fiegh.demo'], goodEnv(), REFUSALS.emailBase],
    ]
    for (const [argv, env, sentence] of cases) {
      const r = run('preview-seed.mjs', argv, env)
      expect(r.status).toBe(2)
      expect(r.stderr.trim()).toBe(sentence)
      expect(r.stdout).toBe('')
      for (const s of SECRETS) expect(r.stderr).not.toContain(s)
    }
  })

  it('the seed dry run checks every guard and reads nothing', () => {
    const r = run('preview-seed.mjs', [...goodArgv(), '--dry-run'], goodEnv())
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('Nothing was read or written')
    expect(r.stdout).toContain('homes: 40 (Accra 12, Kumasi 10, Takoradi 10, Tamale 8)')
    for (const s of [PW, KEY, 'pooler.supabase.com', REF]) expect(r.stdout + r.stderr).not.toContain(s)
  })

  it('the unseed refuses with exit code 2 before connecting', () => {
    for (const [argv, env, sentence] of [
      [['--ref', REF], goodEnv(), REFUSALS.noFlag],
      [['--ref', REF, SAFETY_FLAG], { ...goodEnv(), DATABASE_URL: pooler(OTHER) }, REFUSALS.databaseRef],
      [['--ref', REF, SAFETY_FLAG], { ...goodEnv(), NEXTAUTH_URL: undefined }, REFUSALS.nextauthUrl],
    ]) {
      const r = run('preview-unseed.mjs', argv, env)
      expect(r.status).toBe(2)
      expect(r.stderr.trim()).toBe(sentence)
    }
  })
})

describe('the rows', () => {
  const ADMIN = 'admin_cuid_1'
  const seed = buildSeed({ emailBase: BASE, supabaseUrl: SUPABASE_URL, adminId: ADMIN, now: NOW })
  const modes = (l) => JSON.parse(l.rentalModes)
  const count = (f) => seed.listings.filter(f).length

  it('has the planned counts', () => {
    expect(seed.listings).toHaveLength(40)
    expect(Object.fromEntries(CITIES.map((c) => [c.city, count((l) => l.city === c.city)]))).toEqual({ Accra: 12, Kumasi: 10, Takoradi: 10, Tamale: 8 })
    expect({ A: count((l) => l.propertyType === 'Apartment'), H: count((l) => l.propertyType === 'House'), V: count((l) => l.propertyType === 'Villa') }).toEqual({ A: 18, H: 12, V: 10 })
    expect(seed.listings.every((l) => modes(l).length === 1)).toBe(true)
    expect(count((l) => modes(l)[0] === 'SHORT_STAY')).toBe(16)
    expect(count((l) => modes(l)[0] === 'SHORT_STAY' && l.instantBook)).toBe(8)
    expect(count((l) => modes(l)[0] === 'SHORT_STAY' && !l.instantBook)).toBe(8)
    expect(count((l) => modes(l)[0] === 'TEMP_STAY')).toBe(12)
    expect(count((l) => modes(l)[0] === 'PERMANENT')).toBe(12)
    expect(count((l) => l.instantBook && modes(l)[0] !== 'SHORT_STAY')).toBe(0)
    expect(count((l) => l.createdAt.getTime() === NEW_CREATED.getTime())).toBe(8)
    expect(count((l) => l.createdAt.getTime() === OLD_CREATED.getTime())).toBe(32)
    expect(seed.checks).toHaveLength(8)
    expect(count((l) => l.reviewCount > 0)).toBe(8)
    expect(seed.bookings).toHaveLength(24)
    expect(seed.reviews).toHaveLength(24)
    expect(summarise(seed)).toContain('homes: 40 (Accra 12, Kumasi 10, Takoradi 10, Tamale 8)')
  })

  it('has four hosts, one per city, and three guests, confirmed, with no phone or payout details', () => {
    const hosts = seed.users.filter((u) => u.role === 'HOST')
    const guests = seed.users.filter((u) => u.role === 'GUEST')
    expect(hosts).toHaveLength(4)
    expect(guests).toHaveLength(3)
    expect(seed.users.some((u) => u.role === 'ADMIN')).toBe(false)
    for (const u of seed.users) {
      expect(u.emailVerifiedAt).toBeInstanceOf(Date)
      expect(isSeedEmail(u.email, BASE)).toBe(true)
      expect(Object.keys(u).filter((k) => /payout|paystack|phone|isVerified|suspended/i.test(k))).toEqual([])
    }
    for (const h of hosts) expect(new Set(seed.listings.filter((l) => l.hostId === h.id).map((l) => l.city)).size).toBe(1)
    expect(new Set(seed.listings.map((l) => l.hostId)).size).toBe(4)
    expect(seed.users.every((u) => !/@fiegh\.demo|example/.test(u.email))).toBe(true)
  })

  it('gives every row an id starting with seed_, each one different', () => {
    const ids = [...seed.users, ...seed.listings, ...seed.checks, ...seed.bookings, ...seed.reviews].map((r) => r.id)
    expect(ids.every((id) => id.startsWith('seed_') && id.startsWith(ID_PREFIX))).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    expect(seed.listings.map((l) => l.id)).toEqual(listingIds())
  })

  it('every home is live and as a host could have made it', () => {
    for (const l of seed.listings) {
      expect(l).toMatchObject({ isActive: true, moderationHold: false, damageDeposit: 0, minStayNights: 1, cancellationPolicy: 'MODERATE', isFeatured: false })
      expect(depositIsSound(l.damageDeposit)).toBe(true)
      expect(JSON.parse(l.photos)).toEqual([photoUrl(SUPABASE_URL, l.id)])
      expect(PROPERTY_TYPES).toContain(l.propertyType)
      expect(GHANA_REGIONS).toContain(l.region)
      for (const a of JSON.parse(l.amenities)) expect(AMENITIES_LIST).toContain(a)
      const body = {
        title: l.title, description: l.description, propertyType: l.propertyType, region: l.region, city: l.city, neighbourhood: l.neighbourhood,
        lat: l.lat, lng: l.lng, bedrooms: l.bedrooms, bathrooms: l.bathrooms, maxGuests: l.maxGuests,
        rentalModes: modes(l), amenities: JSON.parse(l.amenities), rules: JSON.parse(l.rules), instantBook: l.instantBook,
      }
      const details = parseListingDetails(body, { creating: true })
      expect(details.ok, `${l.id}: ${details.ok ? '' : details.error}`).toBe(true)
      const money = parseListingMoney({ priceNightly: l.priceNightly, priceMonthly: l.priceMonthly, priceAnnual: l.priceAnnual })
      expect(money.ok).toBe(true)
      const price = { SHORT_STAY: l.priceNightly, TEMP_STAY: l.priceMonthly, PERMANENT: l.priceAnnual }[modes(l)[0]]
      expect(price).toBeGreaterThan(0)
      expect(exploreRows.cardPrice({ rentalModes: modes(l), priceNightly: l.priceNightly, priceMonthly: l.priceMonthly, priceAnnual: l.priceAnnual })).not.toBeNull()
    }
  })

  it('titles end with (Demo home) and no text carries contact details', () => {
    const contact = /@|whats\s*app|wa\.me|https?:|www\.|\.com|phone|call me|\+233|\d{7,}|\d[\d\s-]{8,}\d/i
    for (const l of seed.listings) {
      expect(l.title.endsWith('(Demo home)')).toBe(true)
      expect(l.title.length).toBeLessThanOrEqual(120)
      for (const text of [l.title, l.description]) {
        expect(hasContactDetails(text)).toBe(false)
        expect(text).not.toMatch(contact)
      }
    }
    for (const r of seed.reviews) {
      expect(hasContactDetails(r.comment)).toBe(false)
      expect(r.comment).not.toMatch(contact)
    }
    expect(new Set(seed.listings.map((l) => l.title)).size).toBe(40)
  })

  it('the eight checked homes have a check that stands, made by the admin as markChecked would record it', () => {
    expect(CHECK_ITEMS).toEqual(CHECK_ITEM_KEYS)
    expect(Object.keys(CHECK_METHODS)).toContain(CHECK_METHOD)
    expect(CHECK_NOTE.length).toBeGreaterThanOrEqual(MIN_CHECK_NOTE)
    const byId = new Map(seed.listings.map((l) => [l.id, l]))
    expect(new Set(seed.checks.map((c) => c.listingId)).size).toBe(8)
    for (const c of seed.checks) {
      const l = byId.get(c.listingId)
      expect(c.checkedById).toBe(ADMIN)
      expect(markRefusal(l, { method: c.method, checks: JSON.parse(c.checks), note: c.note })).toBeNull()
      expect(parseDigitalAddress(l.digitalAddress)).toEqual({ ok: true, value: l.digitalAddress })
      expect(c.digitalAddress).toBe(l.digitalAddress)
      expect(c.photos).toBe(l.photos)
      expect(c.checkedAt.getTime()).toBeGreaterThanOrEqual(l.createdAt.getTime())
      expect(liveCheck([c], NOW)).toBe(c)
      expect(c.expiresAt).toEqual(appCheckExpiry(c.checkedAt))
    }
    // Only checked homes carry a digital address
    expect(count((l) => l.digitalAddress !== null)).toBe(8)
  })

  it('works out a check\'s expiry as the app does', () => {
    for (const iso of ['2026-12-13T10:00:00.000Z', '2027-02-28T23:59:59.999Z', '2028-02-29T12:00:00.000Z', '2026-01-31T00:00:00.000Z']) {
      expect(checkExpiry(new Date(iso))).toEqual(appCheckExpiry(new Date(iso)))
    }
  })

  it('the top-rated homes are older homes with three completed paid past stays and three published reviews', () => {
    const top = seed.listings.filter((l) => l.reviewCount > 0)
    for (const l of top) {
      expect(l.createdAt).toEqual(OLD_CREATED)
      expect(modes(l)).toEqual(['SHORT_STAY'])
      const stays = seed.bookings.filter((b) => b.listingId === l.id)
      const reviews = seed.reviews.filter((r) => r.listingId === l.id)
      expect(stays).toHaveLength(3)
      expect(reviews).toHaveLength(3)
      expect(new Set(stays.map((b) => b.guestId)).size).toBe(3)
      for (const b of stays) {
        expect(b).toMatchObject({ status: 'COMPLETED', paymentStatus: 'PAID', hostId: l.hostId, rentalMode: 'SHORT_STAY', serviceFee: 0, damageDeposit: 0, cancellationPolicy: 'MODERATE' })
        expect(b.createdAt).toEqual(BOOKINGS_CREATED)
        expect(b.checkIn.getTime()).toBeGreaterThan(b.createdAt.getTime())
        expect(b.checkOut.getTime()).toBeLessThan(NOW.getTime())
        expect(b.checkOut.getUTCHours()).toBe(12)
        expect(b.totalPrice).toBe(b.nightsOrMonths * l.priceNightly)
        expect('payBy' in b || 'paymentReference' in b).toBe(false)
      }
      // No two stays of one home overlap
      const sorted = [...stays].sort((a, b) => a.checkIn - b.checkIn)
      for (let i = 1; i < sorted.length; i++) expect(sorted[i].checkIn.getTime()).toBeGreaterThanOrEqual(sorted[i - 1].checkOut.getTime())
      for (const r of reviews) {
        const b = stays.find((s) => s.id === r.bookingId)
        expect(r).toMatchObject({ type: 'GUEST_TO_HOST', isPublished: true, reviewerId: b.guestId, revieweeId: l.hostId })
        expect(r.createdAt.getTime()).toBeGreaterThan(b.checkOut.getTime())
      }
      // The stored average is the one the app would store from these reviews (src/app/api/reviews/route.ts)
      const avg = reviews.reduce((s, r) => s + r.rating, 0) / reviews.length
      expect(l.avgRating).toBe(parseFloat(avg.toFixed(2)))
      expect(l.reviewCount).toBe(reviews.length)
    }
    expect(AVG_RATING).toBeGreaterThanOrEqual(4.5)
    expect(seed.listings.filter((l) => l.reviewCount === 0).every((l) => l.avgRating === 0)).toBe(true)
  })

  it('fills Explore: every city has its row, and each row of the explore-rows branch has enough homes', () => {
    const picks = exploreRows.pickCities(seed.listings.map((l) => l.city))
    expect(picks.map((p) => p.label)).toEqual(['Accra', 'Kumasi', 'Takoradi', 'Tamale'])
    expect(picks.every((p) => p.count >= exploreRows.MIN_HOMES_PER_CITY)).toBe(true)

    // The thresholds of src/lib/exploreRows.ts on the explore-rows-2 branch; read from the module once it has them
    const t = {
      MIN_HOMES_PER_ROW: exploreRows.MIN_HOMES_PER_ROW ?? 3, NEW_DAYS: exploreRows.NEW_DAYS ?? 30, NEW_MIN_LIVE: exploreRows.NEW_MIN_LIVE ?? 12,
      TOP_MIN_RATING: exploreRows.TOP_MIN_RATING ?? 4.5, TOP_MIN_REVIEWS: exploreRows.TOP_MIN_REVIEWS ?? 3,
    }
    const since = NOW.getTime() - t.NEW_DAYS * 86_400_000
    expect(seed.listings.length).toBeGreaterThanOrEqual(t.NEW_MIN_LIVE)
    expect(count((l) => l.createdAt.getTime() >= since)).toBeGreaterThanOrEqual(t.MIN_HOMES_PER_ROW)
    expect(count((l) => l.avgRating >= t.TOP_MIN_RATING && l.reviewCount >= t.TOP_MIN_REVIEWS)).toBeGreaterThanOrEqual(t.MIN_HOMES_PER_ROW)
    expect(seed.checks.length).toBeGreaterThanOrEqual(t.MIN_HOMES_PER_ROW)
    for (const m of ['SHORT_STAY', 'TEMP_STAY', 'PERMANENT']) expect(count((l) => modes(l).includes(m))).toBeGreaterThanOrEqual(t.MIN_HOMES_PER_ROW)
    for (const type of ['Apartment', 'House', 'Villa']) expect(count((l) => l.propertyType === type)).toBeGreaterThanOrEqual(t.MIN_HOMES_PER_ROW)

    if (typeof exploreRows.planRows === 'function') {
      const checked = new Set(seed.checks.map((c) => c.listingId))
      const rows = exploreRows.planRows(seed.listings.map((l) => ({
        id: l.id, city: l.city, propertyType: l.propertyType, rentalModes: modes(l), createdAt: l.createdAt,
        avgRating: l.avgRating, reviewCount: l.reviewCount, isFeatured: l.isFeatured, checked: checked.has(l.id),
      })), NOW)
      expect(rows).toHaveLength(exploreRows.MAX_ROWS)
      expect(rows[0]).toMatchObject({ kind: 'city', city: 'Accra' })
      for (const kind of ['city', 'mode', 'new', 'checked', 'top', 'type']) expect(rows.some((r) => r.kind === kind)).toBe(true)
      expect(rows.every((r) => r.ids.length >= t.MIN_HOMES_PER_ROW)).toBe(true)
    }
  })

  it('every booking and review points at a seed home and seed accounts', () => {
    const ids = new Set([...seed.users, ...seed.listings, ...seed.bookings].map((r) => r.id))
    for (const b of seed.bookings) for (const k of ['listingId', 'guestId', 'hostId']) expect(ids.has(b[k])).toBe(true)
    for (const r of seed.reviews) for (const k of ['bookingId', 'listingId', 'reviewerId', 'revieweeId']) expect(ids.has(r[k])).toBe(true)
  })

  it('writes the photo address supabase-js would give', async () => {
    const { WebSocket } = await import('ws')
    if (!globalThis.WebSocket) globalThis.WebSocket = WebSocket
    const { createClient } = await import('@supabase/supabase-js')
    const storage = createClient(SUPABASE_URL, 'key', { auth: { persistSession: false } }).storage.from('listing-photos')
    const id = listingIds()[0]
    expect(storage.getPublicUrl(photoPath(id)).data.publicUrl).toBe(photoUrl(SUPABASE_URL, id))
    expect(photoPath(id)).toBe(`${id}/1.jpg`)
  })
})

describe('the scripts send nothing and touch nothing else', () => {
  // The code only: the comments may name what is not done
  const read = (f) => fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n')
  const both = read('preview-seed.mjs') + read('preview-unseed.mjs')

  it('never calls notify, a message provider or fetch, and never uses the old seed or its demo domain', () => {
    for (const word of ['notify', 'messaging', 'resend', 'arkesel', 'fetch(', 'sendMail', 'prisma/seed', 'db:seed', '@fiegh.demo', 'messageLog', 'notification.']) {
      expect(both.toLowerCase()).not.toContain(word.toLowerCase())
    }
  })

  it('never prints the password or an environment value', () => {
    for (const line of both.split('\n').filter((l) => /console\.|refuse\(/.test(l))) {
      expect(line).not.toMatch(/\b(password|passwordHash|config\.(databaseUrl|supabaseUrl|serviceKey|ref))\b/)
      expect(line).not.toMatch(/process\.env|\benv\[|error\.message|\$\{e(rr|rror)?\}/)
    }
  })
})

describe('the removal', () => {
  const fakeDb = (counts) => new Proxy({}, {
    get: (_, model) => ({ count: async () => counts[model] ?? 0 }),
  })

  it('finds nothing in the way when only the seed points at the seed', async () => {
    expect(blockerRefusal(await findBlockers(fakeDb({})))).toBeNull()
  })

  it('stops when a booking that is not the seed one points at a seed home', async () => {
    const refusal = blockerRefusal(await findBlockers(fakeDb({ booking: 1 })))
    expect(refusal).toMatch(/^Refused: a booking that is not the seed's points at the seed\. Nothing was deleted\./)
  })

  it('stops for messages, reviews, homes, disputes and payouts too', async () => {
    for (const model of ['message', 'review', 'listing', 'dispute', 'payout', 'payment', 'instalment']) {
      expect(blockerRefusal(await findBlockers(fakeDb({ [model]: 2 }))), model).toMatch(/^Refused: rows that are not the seed's point at the seed/)
    }
  })

  it('looks only at bookings that are not the seed one, on seed homes or with seed accounts', async () => {
    const seen = {}
    const db = new Proxy({}, { get: (_, model) => ({ count: async ({ where }) => { seen[model] = where; return 0 } }) })
    await findBlockers(db)
    expect(seen.booking).toEqual({ NOT: { id: { startsWith: ID_PREFIX } }, OR: [{ listingId: { startsWith: ID_PREFIX } }, { guestId: { startsWith: ID_PREFIX } }, { hostId: { startsWith: ID_PREFIX } }] })
  })

  it('deletes in the planned order, only by the seed prefix, and checks again inside the transaction', () => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts/preview-unseed.mjs'), 'utf8')
    const deletes = [...src.matchAll(/tx\.(\w+)\.deleteMany\(\{ where: \{ id: seedId \} \}\)/g)].map((m) => m[1])
    expect(deletes).toEqual(['review', 'listingCheck', 'booking', 'listing', 'user'])
    expect(src.match(/deleteMany\(/g)).toHaveLength(5)
    const tx = src.slice(src.indexOf('db.$transaction('))
    const recheck = tx.indexOf('if (again) throw new Blocked(again)')
    expect(tx.indexOf('const again = blockerRefusal(await findBlockers(tx))')).toBeGreaterThan(-1)
    expect(recheck).toBeGreaterThan(-1)
    expect(recheck).toBeLessThan(tx.indexOf('deleteMany'))
  })

  it('removes only the seed photo paths', () => {
    const paths = listingIds().map(photoPath)
    expect(paths).toHaveLength(40)
    expect(paths.every((p) => /^seed_pv_listing_[a-z]+_\d{2}\/1\.jpg$/.test(p))).toBe(true)
  })
})

describe('the photos', () => {
  it('draws one flat off-white JPEG per home, to a temporary folder', async () => {
    const { default: sharp } = await import('sharp')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-seed-photos-'))
    try {
      const seed = buildSeed({ emailBase: BASE, supabaseUrl: SUPABASE_URL, adminId: 'a', now: NOW })
      const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
      const bg = hex(BACKGROUND)
      for (const l of seed.listings) {
        const body = await drawPhoto({ city: l.city, type: l.propertyType })
        const file = path.join(dir, `${l.id}.jpg`)
        fs.writeFileSync(file, body)
        expect([...body.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff])
        const meta = await sharp(file).metadata()
        expect(meta).toMatchObject({ format: 'jpeg', width: PHOTO_WIDTH, height: PHOTO_HEIGHT })
        const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        const px = (x, y) => { const o = (y * info.width + x) * 3; return [data[o], data[o + 1], data[o + 2]] }
        for (const [x, y] of [[5, 5], [info.width - 5, info.height - 5], [5, info.height - 5], [info.width / 2, 40]]) {
          px(x, y).forEach((v, k) => expect(Math.abs(v - bg[k])).toBeLessThanOrEqual(3))
        }
        // The words are drawn: dark pixels across the middle band
        let dark = 0
        for (let y = Math.floor(info.height * 0.35); y < info.height * 0.62; y += 2) for (let x = 0; x < info.width; x += 2) if (px(x, y)[0] < 120) dark++
        expect(dark).toBeGreaterThan(500)
      }
      expect(fs.readdirSync(dir)).toHaveLength(40)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('draws the city and the type only, escaped', async () => {
    const a = await drawPhoto({ city: 'Accra', type: 'Villa' })
    const b = await drawPhoto({ city: 'Accra', type: 'Villa' })
    const c = await drawPhoto({ city: 'Tamale', type: 'Villa' })
    expect(a.equals(b)).toBe(true)
    expect(a.equals(c)).toBe(false)
    await expect(drawPhoto({ city: '<&>"\'', type: 'House' })).resolves.toBeInstanceOf(Buffer)
  })
})
