// The beta's demo homes: 40 listings in Accra, Kumasi, Takoradi and Tamale, four hosts, three guests, eight checked
// homes and eight top-rated homes with past stays and reviews, written to the PREVIEW Supabase project (fiegh-preview)
// only. SEED.md has the commands, step by step. scripts/preview-unseed.mjs takes it all away again.
//
//   node scripts/preview-seed.mjs --ref <project ref> --email-base <you@gmail.com> --i-mean-fiegh-preview [--dry-run]
//
// Nothing is written until every guard has passed (checkGuards): --ref equals the project ref in DATABASE_URL and in
// SUPABASE_URL (and in DIRECT_URL when it is set), that ref is not the project in the repository's .env (the live
// database), NEXTAUTH_URL is exactly https://beta.fiegh.com, --i-mean-fiegh-preview is given, and every seed address
// is the Gmail base plus a +seed- tag. A refusal is one fixed sentence: no address, host, key, password or project ref
// is ever printed.
//
// Every id starts with seed_pv_ (ID_PREFIX). The password for the seed accounts is typed when the script asks for it,
// or read from SEED_PASSWORD, and hashed as sign-up hashes it (bcrypt, cost 12); it is never written anywhere. No
// message is sent: nothing here calls notify, email or SMS. prisma/seed.mjs is not used.
//
// The pure parts (guards, data, photos) are exported for scripts/preview-seed.test.mjs; the run starts only when this
// file is the one node was asked to run.
import fs from 'fs'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

export const ID_PREFIX = 'seed_pv_'
export const BETA_URL = 'https://beta.fiegh.com'
export const SAFETY_FLAG = '--i-mean-fiegh-preview'
export const PASSWORD_ENV = 'SEED_PASSWORD'
export const PHOTO_BUCKET = 'listing-photos'
export const BACKGROUND = '#FAF7F2'
/** As sign-up hashes a password (src/app/api/auth/signup/route.ts) */
export const BCRYPT_COST = 12
/** As sign-up allows (8 characters at least, MAX_PASSWORD_LENGTH at most) */
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 200

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ── Refusals: fixed sentences, nothing from the environment in them ─────────────────────────────

export const REFUSALS = {
  unknownOption: 'Refused: an option was not recognised. Nothing was written. See SEED.md for the exact command.',
  noFlag: `Refused: ${SAFETY_FLAG} was not given. Nothing was written.`,
  noRef: 'Refused: --ref was not given or is not a Supabase project ref (20 letters and digits). Nothing was written.',
  noDatabaseUrl: 'Refused: DATABASE_URL is not set in this shell. Nothing was written.',
  databaseRef: 'Refused: the project ref in DATABASE_URL is not the one given with --ref. Nothing was written.',
  directRef: 'Refused: the project ref in DIRECT_URL is not the one given with --ref. Nothing was written.',
  noSupabaseUrl: 'Refused: SUPABASE_URL is not set in this shell. Nothing was written.',
  supabaseRef: 'Refused: SUPABASE_URL is not the project given with --ref. Nothing was written.',
  noServiceKey: 'Refused: SUPABASE_SERVICE_ROLE_KEY is not set in this shell. Nothing was written.',
  liveEnv: 'Refused: --ref is the project in this repository\'s .env file, which is the live database. Nothing was written.',
  nextauthUrl: `Refused: NEXTAUTH_URL is not exactly ${BETA_URL}. Nothing was written.`,
  emailBase: 'Refused: --email-base must be a plain Gmail address (letters, digits and dots before @gmail.com, no +). Nothing was written.',
  emailPattern: 'Refused: a seed address is not the Gmail base plus a +seed- tag. Nothing was written.',
  tooEarly: 'Refused: the seed\'s past stays end on 23 Nov 2026, so it cannot run before 24 Nov 2026. Nothing was written.',
  password: `Refused: the password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters. Nothing was written.`,
  passwordMismatch: 'Refused: the two passwords typed were not the same. Nothing was written.',
  noPassword: `Refused: no password. Set ${PASSWORD_ENV} or run this in a terminal that can ask for one. Nothing was written.`,
}

// ── Guards ──────────────────────────────────────────────────────────────────────────────────────

/** The options both scripts take. Unknown options are refused, so a typo never runs with a default. */
export function parseArgs(argv, { emailBase = true } = {}) {
  const out = { ref: null, emailBase: null, adminEmail: null, flag: false, dryRun: false, unknown: false }
  const valued = { '--ref': 'ref', '--admin-email': 'adminEmail', ...(emailBase ? { '--email-base': 'emailBase' } : {}) }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const [name, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, null]
    if (name in valued) {
      const v = inline ?? argv[++i]
      if (v === undefined || v.startsWith('--')) { out.unknown = true; continue }
      out[valued[name]] = v
    } else if (a === SAFETY_FLAG) out.flag = true
    else if (a === '--dry-run') out.dryRun = true
    else out.unknown = true
  }
  return out
}

const REF = /^[a-z0-9]{20}$/

/** The Supabase project refs a Postgres address names: postgres.<ref> as the pooler's user, db.<ref>.supabase.co as the direct host. */
export function refsInDatabaseUrl(value) {
  let u
  try { u = new URL(value) } catch { return [] }
  if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') return []
  const refs = new Set()
  const user = /^postgres\.([a-z0-9]{20})$/.exec(decodeURIComponent(u.username))
  if (user) refs.add(user[1])
  const host = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname)
  if (host) refs.add(host[1])
  return [...refs]
}

/** The ref of https://<ref>.supabase.co, or null for anything else */
export function refInSupabaseUrl(value) {
  let u
  try { u = new URL(value) } catch { return null }
  if (u.protocol !== 'https:' || (u.pathname !== '/' && u.pathname !== '') || u.search || u.username || u.port) return null
  const m = /^([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname)
  return m ? m[1] : null
}

/** Every project ref named by the database and Supabase lines of a .env file's text */
export function refsInEnvFile(text) {
  const refs = new Set()
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(DATABASE_URL|DIRECT_URL|SUPABASE_URL)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    const value = m[2].trim().replace(/^(['"])(.*)\1$/, '$2')
    if (m[1] === 'SUPABASE_URL') { const r = refInSupabaseUrl(value); if (r) refs.add(r) } else for (const r of refsInDatabaseUrl(value)) refs.add(r)
  }
  return [...refs]
}

/** user+seed-tag@gmail.com for a base user@gmail.com */
export function seedEmail(base, tag) {
  const [local, domain] = base.split('@')
  return `${local}+seed-${tag}@${domain}`
}

const GMAIL_BASE = /^[a-z0-9][a-z0-9.]{0,62}@gmail\.com$/

export function emailBaseOk(base) {
  return typeof base === 'string' && GMAIL_BASE.test(base) && !base.includes('..')
}

/** True when an address is exactly the base with a +seed- tag: lower case letters, digits and hyphens */
export function isSeedEmail(email, base) {
  if (!emailBaseOk(base)) return false
  const [local] = base.split('@')
  const escaped = local.replace(/[.]/g, '\\.')
  return new RegExp(`^${escaped}\\+seed-[a-z0-9]+(?:-[a-z0-9]+)*@gmail\\.com$`).test(email)
}

/**
 * Every check before anything is read or written. Returns { refusal } with one of REFUSALS, or { ok: true, config }
 * holding the values the run will use (read here once, so nothing loaded later can change them).
 * `envFileText` is the repository's .env (null when there is none).
 */
export function checkGuards({ args, env, envFileText = null, needsEmailBase = true }) {
  if (args.unknown) return { refusal: REFUSALS.unknownOption }
  if (!args.flag) return { refusal: REFUSALS.noFlag }
  if (!args.ref || !REF.test(args.ref)) return { refusal: REFUSALS.noRef }
  if (!env.DATABASE_URL) return { refusal: REFUSALS.noDatabaseUrl }
  const dbRefs = refsInDatabaseUrl(env.DATABASE_URL)
  if (dbRefs.length !== 1 || dbRefs[0] !== args.ref) return { refusal: REFUSALS.databaseRef }
  if (env.DIRECT_URL) {
    const directRefs = refsInDatabaseUrl(env.DIRECT_URL)
    if (directRefs.length !== 1 || directRefs[0] !== args.ref) return { refusal: REFUSALS.directRef }
  }
  if (!env.SUPABASE_URL) return { refusal: REFUSALS.noSupabaseUrl }
  if (refInSupabaseUrl(env.SUPABASE_URL) !== args.ref) return { refusal: REFUSALS.supabaseRef }
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return { refusal: REFUSALS.noServiceKey }
  if (refsInEnvFile(envFileText).includes(args.ref)) return { refusal: REFUSALS.liveEnv }
  if (env.NEXTAUTH_URL !== BETA_URL) return { refusal: REFUSALS.nextauthUrl }
  if (needsEmailBase) {
    if (!emailBaseOk(args.emailBase)) return { refusal: REFUSALS.emailBase }
    const people = seedPeople(args.emailBase)
    if (!people.every((p) => isSeedEmail(p.email, args.emailBase))) return { refusal: REFUSALS.emailPattern }
  }
  return {
    ok: true,
    config: {
      ref: args.ref,
      databaseUrl: env.DATABASE_URL,
      supabaseUrl: env.SUPABASE_URL.replace(/\/$/, ''),
      serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
      emailBase: args.emailBase,
      adminEmail: args.adminEmail,
      dryRun: args.dryRun,
    },
  }
}

export function passwordRefusal(pw) {
  return typeof pw !== 'string' || pw.length < PASSWORD_MIN || pw.length > PASSWORD_MAX ? REFUSALS.password : null
}

// ── The data ────────────────────────────────────────────────────────────────────────────────────

const day = (iso) => new Date(`${iso}T12:00:00.000Z`)
export const OLD_CREATED = new Date('2026-01-15T09:00:00.000Z')
export const NEW_CREATED = new Date('2026-12-01T09:00:00.000Z')
export const GUESTS_CREATED = new Date('2026-10-01T09:00:00.000Z')
export const BOOKINGS_CREATED = new Date('2026-11-01T09:00:00.000Z')
/** The three past stays of each top-rated home, one per seed guest (stay dates are at 12:00 UTC, as the app stores them) */
export const STAYS = [
  { checkIn: day('2026-11-03'), checkOut: day('2026-11-06') },
  { checkIn: day('2026-11-10'), checkOut: day('2026-11-13') },
  { checkIn: day('2026-11-20'), checkOut: day('2026-11-23') },
]
/** Never before every stay is over */
export const EARLIEST_RUN = new Date('2026-11-24T00:00:00.000Z')
/** The ratings of each top-rated home's three reviews; the listing's avgRating is their average as the app stores it */
export const RATINGS = [5, 5, 4]
export const AVG_RATING = parseFloat((RATINGS.reduce((a, b) => a + b, 0) / RATINGS.length).toFixed(2))
export const REVIEW_COMMENTS = [
  'Clean, quiet and just as the listing said. The host answered quickly and check-in was easy.',
  'Comfortable stay in a good area. Water and power were steady the whole time.',
  'Good value and a friendly host. The kitchen could use a few more pots, otherwise very good.',
]

const A = 'Apartment', H = 'House', V = 'Villa'

/** One row per city: its homes' types in order, how many are short stays (the first ones) and how many of those book instantly */
export const CITIES = [
  { key: 'accra', city: 'Accra', region: 'Greater Accra', lat: 5.6037, lng: -0.187, area: 'GA',
    neighbourhoods: ['East Legon', 'Osu', 'Cantonments', 'Airport Residential', 'Labone', 'Dzorwulu'],
    types: [A, H, V, A, H, V, A, H, V, A, H, A], short: 6, instant: 3 },
  { key: 'kumasi', city: 'Kumasi', region: 'Ashanti', lat: 6.6885, lng: -1.6244, area: 'AK',
    neighbourhoods: ['Ahodwo', 'Nhyiaeso', 'Danyame', 'Asokwa', 'Bantama'],
    types: [A, H, V, A, H, V, A, H, A, A], short: 4, instant: 2 },
  { key: 'takoradi', city: 'Takoradi', region: 'Western', lat: 4.8975, lng: -1.7603, area: 'WS',
    neighbourhoods: ['Anaji', 'Beach Road', 'Effia', 'Airport Ridge', 'New Takoradi'],
    types: [A, H, V, A, H, V, A, H, V, A], short: 4, instant: 2 },
  { key: 'tamale', city: 'Tamale', region: 'Northern', lat: 9.4008, lng: -0.8393, area: 'NT',
    neighbourhoods: ['Vittin', 'Kalpohin', 'Lamashegu', 'Choggu'],
    types: [A, H, V, A, H, V, A, A], short: 2, instant: 1 },
]
const MONTHLY_PER_CITY = 3

const HOST_NAMES = { accra: 'Akosua (demo host)', kumasi: 'Kwame (demo host)', takoradi: 'Efua (demo host)', tamale: 'Fuseini (demo host)' }
const GUEST_NAMES = ['Kojo (demo guest)', 'Adjoa (demo guest)', 'Yaw (demo guest)']

/** The seven seed accounts: a host per city, then three guests */
export function seedPeople(base) {
  return [
    ...CITIES.map((c) => ({ id: `${ID_PREFIX}user_host_${c.key}`, name: HOST_NAMES[c.key], email: seedEmail(base, `host-${c.key}`), role: 'HOST', createdAt: OLD_CREATED })),
    ...GUEST_NAMES.map((name, i) => ({ id: `${ID_PREFIX}user_guest_${i + 1}`, name, email: seedEmail(base, `guest-${i + 1}`), role: 'GUEST', createdAt: GUESTS_CREATED })),
  ]
}

const ADJECTIVES = ['Bright', 'Quiet', 'Airy', 'Cosy', 'Spacious', 'Modern', 'Leafy', 'Calm', 'Sunny', 'Neat', 'Homely', 'Breezy']
const TYPE_FACTS = {
  Apartment: { beds: [1, 2, 3], nightly: 45, monthly: 700, annual: 7800 },
  House: { beds: [3, 4], nightly: 75, monthly: 1100, annual: 12000 },
  Villa: { beds: [4, 5], nightly: 150, monthly: 2200, annual: 24000 },
}
const BASE_AMENITIES = ['WiFi', 'Generator/Inverter', 'Water Storage Tank', 'Kitchen', 'Parking']
const MODE_WORDS = { SHORT_STAY: 'short stays', TEMP_STAY: 'monthly stays', PERMANENT: 'long-term renting' }

export const CHECK_ITEMS = ['ADDRESS_MATCHES', 'PHOTOS_MATCH', 'HOST_HAD_ACCESS']
export const CHECK_METHOD = 'VIDEO_CALL'
export const CHECK_NOTE = 'Demo home made by the beta seed (scripts/preview-seed.mjs). Nothing real was checked.'

/** A check lasts 12 months from the moment it is made (checkExpiry in src/lib/listingCheckRules.ts) */
export function checkExpiry(checkedAt) {
  const month = checkedAt.getUTCMonth() + 12
  const lastDay = new Date(Date.UTC(checkedAt.getUTCFullYear(), month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(
    checkedAt.getUTCFullYear(), month, Math.min(checkedAt.getUTCDate(), lastDay),
    checkedAt.getUTCHours(), checkedAt.getUTCMinutes(), checkedAt.getUTCSeconds(), checkedAt.getUTCMilliseconds(),
  ))
}

export function photoPath(listingId) {
  return `${listingId}/1.jpg`
}

/** The public address of a photo, as supabase-js's getPublicUrl writes it */
export function photoUrl(supabaseUrl, listingId) {
  return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${PHOTO_BUCKET}/${photoPath(listingId)}`
}

/** The ids of the 40 homes, the same every time: also what preview-unseed.mjs removes from storage */
export function listingIds() {
  return CITIES.flatMap((c) => c.types.map((_, i) => `${ID_PREFIX}listing_${c.key}_${String(i + 1).padStart(2, '0')}`))
}

/**
 * Every row the seed writes. Pure: the same base, Supabase address, admin and moment give the same rows.
 * `now` is when the run happens (the checks are made then); `adminId` is the admin who checked the eight homes.
 */
export function buildSeed({ emailBase, supabaseUrl, adminId, now }) {
  const people = seedPeople(emailBase)
  const users = people.map((p) => ({
    id: p.id, name: p.name, email: p.email, role: p.role, emailVerifiedAt: p.createdAt, createdAt: p.createdAt,
  }))
  const guests = people.filter((p) => p.role === 'GUEST')
  const listings = []
  const checks = []
  const bookings = []
  const reviews = []
  let n = 0

  for (const c of CITIES) {
    const hostId = `${ID_PREFIX}user_host_${c.key}`
    const idx = c.types.map((_, i) => i)
    const top = idx.slice(0, 2) // the first two short stays
    const rest = idx.filter((i) => !top.includes(i))
    const fresh = [rest[1], rest[4]]
    const checked = [rest[2], rest[5]]

    c.types.forEach((type, i) => {
      const id = `${ID_PREFIX}listing_${c.key}_${String(i + 1).padStart(2, '0')}`
      const mode = i < c.short ? 'SHORT_STAY' : i < c.short + MONTHLY_PER_CITY ? 'TEMP_STAY' : 'PERMANENT'
      const facts = TYPE_FACTS[type]
      const bedrooms = facts.beds[i % facts.beds.length]
      const neighbourhood = c.neighbourhoods[i % c.neighbourhoods.length]
      const adjective = ADJECTIVES[(n + i) % ADJECTIVES.length]
      const isTop = top.includes(i)
      const isChecked = checked.includes(i)
      const photos = JSON.stringify([photoUrl(supabaseUrl, id)])
      const listing = {
        id, hostId,
        title: `${adjective} ${type.toLowerCase()} in ${neighbourhood} (Demo home)`,
        description: `${adjective} ${type.toLowerCase()} with ${bedrooms} ${bedrooms === 1 ? 'bedroom' : 'bedrooms'} in ${neighbourhood}, ${c.city}, offered for ${MODE_WORDS[mode]}. `
          + 'This is a demo home for trying FieGH during the beta: the home, its photo and any reviews are made up.',
        propertyType: type, region: c.region, city: c.city, neighbourhood,
        digitalAddress: isChecked ? `${c.area}-${String(100 + n * 7 + i * 13).slice(-3)}-${String(1000 + n * 31 + i * 97).slice(-4)}` : null,
        lat: Math.round((c.lat + ((i % 4) - 1.5) * 0.012) * 1e6) / 1e6,
        lng: Math.round((c.lng + (Math.floor(i / 4) - 1) * 0.012) * 1e6) / 1e6,
        bedrooms, bathrooms: Math.max(1, bedrooms - 1), maxGuests: bedrooms * 2,
        amenities: JSON.stringify([...BASE_AMENITIES, ...(type === 'Villa' ? ['Swimming Pool', 'Security Guard'] : ['Air Conditioning']), mode === 'PERMANENT' ? 'Unfurnished' : 'Furnished']),
        rentalModes: JSON.stringify([mode]),
        priceNightly: mode === 'SHORT_STAY' ? facts.nightly + 5 * i : null,
        priceMonthly: mode === 'TEMP_STAY' ? facts.monthly + 50 * i : null,
        priceAnnual: mode === 'PERMANENT' ? facts.annual + 600 * i : null,
        advanceMonthsRequired: null,
        photos,
        rules: JSON.stringify(['No smoking indoors', 'No parties or events']),
        cancellationPolicy: 'MODERATE',
        instantBook: mode === 'SHORT_STAY' && i < c.instant,
        minStayNights: 1,
        isActive: true,
        moderationHold: false,
        isFeatured: false,
        avgRating: isTop ? AVG_RATING : 0,
        reviewCount: isTop ? RATINGS.length : 0,
        damageDeposit: 0,
        createdAt: fresh.includes(i) ? NEW_CREATED : OLD_CREATED,
      }
      listings.push(listing)

      if (isChecked) {
        checks.push({
          id: `${ID_PREFIX}check_${c.key}_${String(i + 1).padStart(2, '0')}`,
          listingId: id, checkedById: adminId, checkedAt: now, expiresAt: checkExpiry(now),
          method: CHECK_METHOD, checks: JSON.stringify(CHECK_ITEMS), note: CHECK_NOTE,
          digitalAddress: listing.digitalAddress, photos,
        })
      }

      if (isTop) {
        STAYS.forEach((stay, s) => {
          const nights = Math.round((stay.checkOut - stay.checkIn) / 86_400_000)
          const subtotal = nights * listing.priceNightly
          const bookingId = `${ID_PREFIX}booking_${c.key}_${String(i + 1).padStart(2, '0')}_${s + 1}`
          bookings.push({
            id: bookingId, listingId: id, guestId: guests[s].id, hostId, rentalMode: 'SHORT_STAY',
            checkIn: stay.checkIn, checkOut: stay.checkOut, nightsOrMonths: nights, pricePerUnit: listing.priceNightly,
            subtotal, serviceFee: 0, damageDeposit: 0, totalPrice: subtotal,
            status: 'COMPLETED', paymentStatus: 'PAID', cancellationPolicy: 'MODERATE', createdAt: BOOKINGS_CREATED,
          })
          reviews.push({
            id: `${ID_PREFIX}review_${c.key}_${String(i + 1).padStart(2, '0')}_${s + 1}`,
            bookingId, listingId: id, reviewerId: guests[s].id, revieweeId: hostId,
            rating: RATINGS[s], comment: REVIEW_COMMENTS[s], type: 'GUEST_TO_HOST', isPublished: true,
            createdAt: new Date(stay.checkOut.getTime() + 86_400_000),
          })
        })
      }
    })
    n += c.types.length
  }
  return { users, listings, checks, bookings, reviews }
}

/** The counts a run prints */
export function summarise(seed) {
  const count = (f) => seed.listings.filter(f).length
  const mode = (m) => count((l) => JSON.parse(l.rentalModes).includes(m))
  return [
    `accounts: ${seed.users.filter((u) => u.role === 'HOST').length} hosts, ${seed.users.filter((u) => u.role === 'GUEST').length} guests`,
    `homes: ${seed.listings.length} (${CITIES.map((c) => `${c.city} ${count((l) => l.city === c.city)}`).join(', ')})`,
    `types: ${[A, H, V].map((t) => `${t} ${count((l) => l.propertyType === t)}`).join(', ')}`,
    `short stays ${mode('SHORT_STAY')} (${count((l) => l.instantBook)} instant), monthly ${mode('TEMP_STAY')}, long-term ${mode('PERMANENT')}`,
    `new (1 Dec 2026): ${count((l) => l.createdAt.getTime() === NEW_CREATED.getTime())}, checked: ${seed.checks.length}, top-rated: ${count((l) => l.reviewCount > 0)}`,
    `past stays: ${seed.bookings.length}, reviews: ${seed.reviews.length}`,
  ]
}

// ── Photos ──────────────────────────────────────────────────────────────────────────────────────

export const PHOTO_WIDTH = 1200
export const PHOTO_HEIGHT = 800

const xml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch])

/** One flat picture: the brand's off-white with the city and the home type in type, nothing else */
export async function drawPhoto({ city, type }) {
  const { default: sharp } = await import('sharp')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PHOTO_WIDTH}" height="${PHOTO_HEIGHT}">
  <rect width="100%" height="100%" fill="${BACKGROUND}"/>
  <text x="50%" y="46%" text-anchor="middle" font-family="Manrope, Helvetica, Arial, sans-serif" font-size="112" font-weight="700" fill="#2B2620">${xml(city)}</text>
  <text x="50%" y="60%" text-anchor="middle" font-family="Manrope, Helvetica, Arial, sans-serif" font-size="56" font-weight="500" fill="#8A6420">${xml(type)}</text>
</svg>`
  return sharp(Buffer.from(svg)).flatten({ background: BACKGROUND }).jpeg({ quality: 85, mozjpeg: true }).toBuffer()
}

// ── The run ─────────────────────────────────────────────────────────────────────────────────────

export function readEnvFile() {
  try { return fs.readFileSync(path.join(ROOT, '.env'), 'utf8') } catch { return null }
}

/** A message for an error that never repeats the error's own text (it can name the database host) */
export function safeError(error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' && /^[A-Z0-9_]{1,12}$/.test(error.code) ? ` (code ${error.code})` : ''
  const kind = error && error.constructor && /^[A-Za-z]{1,60}$/.test(error.constructor.name) ? error.constructor.name : 'Error'
  return `${kind}${code}`
}

export function refuse(sentence) {
  console.error(sentence)
  process.exit(2)
}

/** Reads a line from the terminal without showing it */
function askHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin
    process.stdout.write(question)
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    let value = ''
    const done = (result) => {
      stdin.setRawMode(false)
      stdin.pause()
      stdin.removeListener('data', onData)
      process.stdout.write('\n')
      resolve(result)
    }
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(value)
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130) }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1)
        else if (ch >= ' ') value += ch
      }
    }
    stdin.on('data', onData)
  })
}

/** The seed accounts' password: SEED_PASSWORD, or typed twice. Never printed or stored. */
export async function readPassword(env) {
  if (env[PASSWORD_ENV]) {
    const refusal = passwordRefusal(env[PASSWORD_ENV])
    if (refusal) refuse(refusal)
    console.log(`Password for the seed accounts: read from ${PASSWORD_ENV}.`)
    return env[PASSWORD_ENV]
  }
  if (!process.stdin.isTTY) refuse(REFUSALS.noPassword)
  const first = await askHidden('Password for the seed hosts and guests (not shown): ')
  const refusal = passwordRefusal(first)
  if (refusal) refuse(refusal)
  const second = await askHidden('Type it again: ')
  if (first !== second) refuse(REFUSALS.passwordMismatch)
  return first
}

/** Prisma and the storage client, made only from the values the guards accepted */
export async function connect(config) {
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: config.databaseUrl })
  const { WebSocket } = await import('ws')
  if (!globalThis.WebSocket) globalThis.WebSocket = WebSocket
  const { createClient } = await import('@supabase/supabase-js')
  const storage = createClient(config.supabaseUrl, config.serviceKey, { auth: { persistSession: false } }).storage.from(PHOTO_BUCKET)
  return { db, storage }
}

const startsSeed = { startsWith: ID_PREFIX }

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const guard = checkGuards({ args, env: process.env, envFileText: readEnvFile() })
  if (guard.refusal) refuse(guard.refusal)
  const { config } = guard
  const now = new Date()
  if (now < EARLIEST_RUN) refuse(REFUSALS.tooEarly)

  if (config.dryRun) {
    const seed = buildSeed({ emailBase: config.emailBase, supabaseUrl: config.supabaseUrl, adminId: '(the admin)', now })
    console.log('Dry run: every guard passed. Nothing was read or written. This run would add:')
    for (const line of summarise(seed)) console.log(`  ${line}`)
    console.log(`  accounts: ${seed.users.map((u) => u.email).join(', ')}`)
    return
  }

  const password = await readPassword(process.env)
  const { db, storage } = await connect(config)
  try {
    // Nothing from an earlier seed may be there: run preview-unseed.mjs first
    const [users, listings, bookings, reviews, checks] = await Promise.all([
      db.user.count({ where: { id: startsSeed } }), db.listing.count({ where: { id: startsSeed } }),
      db.booking.count({ where: { id: startsSeed } }), db.review.count({ where: { id: startsSeed } }),
      db.listingCheck.count({ where: { id: startsSeed } }),
    ])
    if (users + listings + bookings + reviews + checks > 0) refuse('Refused: seed rows are already in this database. Run scripts/preview-unseed.mjs first. Nothing was written.')

    const emails = seedPeople(config.emailBase).map((p) => p.email)
    if (await db.user.count({ where: { email: { in: emails } } })) refuse('Refused: an account already uses one of the seed addresses. Nothing was written.')

    const admins = await db.user.findMany({
      where: { role: 'ADMIN', suspendedAt: null, NOT: { id: startsSeed }, ...(config.adminEmail ? { email: config.adminEmail.trim().toLowerCase() } : {}) },
      select: { id: true },
    })
    if (admins.length !== 1) refuse('Refused: there is not exactly one admin account to record the checks. Name it with --admin-email. Nothing was written.')
    const adminId = admins[0].id

    const seed = buildSeed({ emailBase: config.emailBase, supabaseUrl: config.supabaseUrl, adminId, now })
    const { default: bcrypt } = await import('bcryptjs')
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST)

    // The photos first: a home is never written without its picture. A run stopped here leaves only files whose
    // paths start with seed_pv_, which preview-unseed.mjs removes.
    let uploaded = 0
    for (const l of seed.listings) {
      const body = await drawPhoto({ city: l.city, type: l.propertyType })
      const { error } = await storage.upload(photoPath(l.id), body, { contentType: 'image/jpeg', upsert: true, cacheControl: '3600' })
      if (error) refuse(`Stopped: a photo could not be uploaded (${uploaded} of ${seed.listings.length} were). No database row was written. Run scripts/preview-unseed.mjs to remove them.`)
      const { data } = storage.getPublicUrl(photoPath(l.id))
      if (data.publicUrl !== JSON.parse(l.photos)[0]) refuse('Stopped: the storage address is not the one expected. No database row was written. Run scripts/preview-unseed.mjs to remove the photos.')
      uploaded++
    }
    console.log(`Photos uploaded: ${uploaded}.`)

    // Every row in one transaction: all of it or none of it
    await db.$transaction([
      db.user.createMany({ data: seed.users.map((u) => ({ ...u, passwordHash })) }),
      db.listing.createMany({ data: seed.listings }),
      db.listingCheck.createMany({ data: seed.checks }),
      db.booking.createMany({ data: seed.bookings }),
      db.review.createMany({ data: seed.reviews }),
    ])
    console.log('Seed written:')
    for (const line of summarise(seed)) console.log(`  ${line}`)
    console.log(`  the checks are recorded as made by admin ${adminId}`)
  } catch (error) {
    console.error(`Stopped: ${safeError(error)}. Database rows are written in one transaction, so none were kept. Run scripts/preview-unseed.mjs to remove any photos uploaded.`)
    process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
