// Takes the beta's demo homes away again: every row scripts/preview-seed.mjs wrote (ids starting seed_pv_) and the
// 40 photos it uploaded, from the PREVIEW project only. SEED.md has the commands.
//
//   node scripts/preview-unseed.mjs --ref <project ref> --i-mean-fiegh-preview [--dry-run]
//
// The same guards as the seed (checkGuards in preview-seed.mjs), before anything is read. Then, before deleting
// anything, it looks for rows that are not the seed's but point at the seed's homes, accounts or stays. A booking
// that does stops it; so does anything else the database would refuse to delete past or would delete with it (a
// message, a review, a dispute, a payout, a home listed by a seed account). It then stops without deleting anything
// and says what it found. A tester's wishlist entry for a demo home is the one thing removed with the home, by the
// database itself; the dry run counts them.
//
// Order, all in one transaction: reviews, listing checks, past stays, homes, accounts (their sessions, sign-in links
// and notices go with them; a message log row keeps its text and loses its user). Then the photos.
import path from 'path'
import { pathToFileURL } from 'url'
import { ID_PREFIX, checkGuards, connect, listingIds, parseArgs, photoPath, readEnvFile, refuse, safeError } from './preview-seed.mjs'

const seedId = { startsWith: ID_PREFIX }
const notSeed = { NOT: { id: seedId } }

/** What is not the seed's but points at it, by kind: what has to be dealt with by hand before the seed can go */
export async function findBlockers(db) {
  const seedListing = { listingId: seedId }
  const seedBooking = { bookingId: seedId }
  const [bookings, messages, reviews, listings, disputes, payouts, payments, instalments] = await Promise.all([
    db.booking.count({ where: { ...notSeed, OR: [seedListing, { guestId: seedId }, { hostId: seedId }] } }),
    db.message.count({ where: { OR: [{ senderId: seedId }, { receiverId: seedId }, seedListing, seedBooking] } }),
    db.review.count({ where: { ...notSeed, OR: [seedListing, seedBooking, { reviewerId: seedId }, { revieweeId: seedId }] } }),
    db.listing.count({ where: { ...notSeed, hostId: seedId } }),
    db.dispute.count({ where: { OR: [seedBooking, { raisedById: seedId }] } }),
    db.payout.count({ where: { OR: [seedBooking, { hostId: seedId }] } }),
    db.payment.count({ where: seedBooking }),
    db.instalment.count({ where: seedBooking }),
  ])
  return { bookings, messages, reviews, listings, disputes, payouts, payments, instalments }
}

const BLOCKER_WORDS = {
  bookings: 'bookings that are not the seed\'s on a seed home or with a seed account',
  messages: 'messages to or from a seed account, or about a seed home or stay',
  reviews: 'reviews that are not the seed\'s about a seed home, stay or account',
  listings: 'homes that are not the seed\'s listed by a seed account',
  disputes: 'disputes on a seed stay or raised by a seed account',
  payouts: 'payouts on a seed stay or to a seed host',
  payments: 'payments on a seed stay',
  instalments: 'rent instalments on a seed stay',
}

/** The refusal for what was found (counts only), or null when nothing is in the way */
export function blockerRefusal(found) {
  const lines = Object.entries(found).filter(([, n]) => n > 0).map(([k, n]) => `  ${n} ${BLOCKER_WORDS[k]}`)
  if (lines.length === 0) return null
  const lead = found.bookings > 0
    ? 'Refused: a booking that is not the seed\'s points at the seed. Nothing was deleted.'
    : 'Refused: rows that are not the seed\'s point at the seed. Nothing was deleted.'
  return [lead, ...lines, 'See SEED.md, "If the removal refuses".'].join('\n')
}

async function main() {
  const args = parseArgs(process.argv.slice(2), { emailBase: false })
  const guard = checkGuards({ args, env: process.env, envFileText: readEnvFile(), needsEmailBase: false })
  if (guard.refusal) refuse(guard.refusal)
  const { config } = guard

  const { db, storage } = await connect(config)
  try {
    const counts = async (client) => ({
      reviews: await client.review.count({ where: { id: seedId } }),
      checks: await client.listingCheck.count({ where: { id: seedId } }),
      bookings: await client.booking.count({ where: { id: seedId } }),
      listings: await client.listing.count({ where: { id: seedId } }),
      users: await client.user.count({ where: { id: seedId } }),
    })
    const before = await counts(db)
    const wishlists = await db.wishlist.count({ where: { listingId: seedId, NOT: { userId: seedId } } })
    const refusal = blockerRefusal(await findBlockers(db))
    if (refusal) refuse(refusal)

    const what = `${before.users} accounts, ${before.listings} homes, ${before.bookings} past stays, ${before.reviews} reviews, ${before.checks} listing checks`
    if (config.dryRun) {
      console.log(`Dry run: every guard passed and nothing is in the way. Nothing was deleted. This run would remove ${what}, and the photos.`)
      if (wishlists) console.log(`  ${wishlists} wishlist entries by other accounts for demo homes would go with the homes.`)
      return
    }

    await db.$transaction(async (tx) => {
      // Looked at again inside the transaction: a booking made a moment ago still stops it
      const again = blockerRefusal(await findBlockers(tx))
      if (again) throw new Blocked(again)
      await tx.review.deleteMany({ where: { id: seedId } })
      await tx.listingCheck.deleteMany({ where: { id: seedId } })
      await tx.booking.deleteMany({ where: { id: seedId } })
      await tx.listing.deleteMany({ where: { id: seedId } })
      await tx.user.deleteMany({ where: { id: seedId } })
      const left = await counts(tx)
      if (Object.values(left).some((n) => n > 0)) throw new Blocked('Stopped: seed rows were still there after deleting. Nothing was deleted.')
    }, { timeout: 60_000, maxWait: 10_000 })
    console.log(`Removed ${what}.`)

    // The photos: the 40 paths the seed uses, whether or not their rows were there
    const paths = listingIds().map(photoPath)
    const { error } = await storage.remove(paths)
    console.log(error
      ? 'The database rows are gone, but the photos could not be removed. Run this again to try once more.'
      : `Photos removed (${paths.length} paths under ${ID_PREFIX}).`)
    if (error) process.exitCode = 1
  } catch (error) {
    if (error instanceof Blocked) refuse(error.sentence)
    console.error(`Stopped: ${safeError(error)}. The rows are deleted in one transaction, so nothing was deleted.`)
    process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}

/** A fixed sentence that stops the removal, carried out of the transaction so it is rolled back */
class Blocked extends Error {
  constructor(sentence) {
    super('blocked')
    this.sentence = sentence
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
