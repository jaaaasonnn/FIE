'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { Calendar, CheckCircle, Clock, XCircle, MessageSquare } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { ScrollHintRow } from '@/components/ui/ScrollHintRow'
import { ReviewModal } from '@/components/reviews/ReviewModal'
import { formatStayDate } from '@/lib/stayDates'
import { CancelDialog } from '@/components/booking/CancelDialog'
import { problemLinkLabel } from '@/lib/disputes'
import { payState } from '@/lib/payDeadline'
import { guestRefundLine, hostEarningLine } from '@/lib/hostEarningLine'
import { hasTrustScore } from '@/lib/ratings'
import { RentSchedule, type ScheduleInstalment } from '@/components/booking/RentSchedule'
import { endTenancyQuote, rentStatus } from '@/lib/rentRules'

type ApiBooking = {
  id: string
  rentalMode: string
  checkIn: string
  checkOut: string
  nightsOrMonths: number
  /** The stay price or rent alone: what the host's share is worked out from */
  subtotal: number
  totalPrice: number
  status: string
  paymentStatus: string
  payBy?: string | null
  cancelledBy?: string | null
  cancelReason?: string | null
  disputes?: { raisedByRole: string; status: string }[]
  refund?: unknown
  /** Rent instalments, on a monthly or long-term booking. Empty on any other. */
  instalments?: ScheduleInstalment[]
  endedEarlyAt?: string | null
  guest: {
    id: string
    name: string
    profilePhoto: string | null
    trustScore: number | null
    isVerified: boolean
  }
  listing: {
    id: string
    title: string
  }
}

const STATUS_UI: Record<string, { bg: string; color: string; label: string }> = {
  CONFIRMED: { bg: '#D1FAE5', color: '#065F46', label: 'Confirmed' },
  PENDING:   { bg: '#FEF3C7', color: '#92400E', label: 'Awaiting Approval' },
  COMPLETED: { bg: '#DBEAFE', color: '#1E40AF', label: 'Completed' },
  CANCELLED: { bg: '#FEE2E2', color: '#991B1B', label: 'Cancelled' },
  DECLINED:  { bg: '#FEE2E2', color: '#991B1B', label: 'Declined' },
}

// An accepted or instant booking is not the guest's until it is paid for,
// and one that ran out of time is shown as expired rather than cancelled
const PAY_STATE_UI: Record<string, { bg: string; color: string; label: string }> = {
  AWAITING_PAYMENT:   { bg: '#FEF3C7', color: '#92400E', label: 'Awaiting payment' },
  PAY_WINDOW_PASSED:  { bg: '#FEF3C7', color: '#92400E', label: 'Awaiting payment' },
  EXPIRED_UNPAID:     { bg: '#FEE2E2', color: '#991B1B', label: 'Expired, not paid' },
  EXPIRED_UNANSWERED: { bg: '#FEE2E2', color: '#991B1B', label: 'Expired, not answered' },
  HOME_UNAVAILABLE:   { bg: '#FEE2E2', color: '#991B1B', label: 'No longer available' },
}

const MODE_LABELS: Record<string, string> = {
  SHORT_STAY: 'Short Stay', TEMP_STAY: 'Monthly', PERMANENT: 'Long-Term',
}

const FILTERS = ['All', 'PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'DECLINED']

export default function HostBookingsPage() {
  const { user } = useAuth()
  const [allBookings, setAllBookings] = useState<ApiBooking[]>([])
  const [loading, setLoading]         = useState(true)
  const [filter, setFilter]           = useState('All')
  const [respondingId, setRespondingId] = useState<string | null>(null)
  const [reviewModalBookingId, setReviewModalBookingId] = useState<string | null>(null)
  const [reviewedBookingIds, setReviewedBookingIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!user) return
    Promise.all([
      fetch(`/api/bookings?hostId=${user.id}`).then((r) => r.json()),
      fetch('/api/reviews?mine=true').then((r) => r.json()),
    ])
      .then(([bData, mineData]) => {
        setAllBookings(Array.isArray(bData.bookings) ? bData.bookings : [])
        const myReviews: Array<{ bookingId: string }> = Array.isArray(mineData.reviews) ? mineData.reviews : []
        setReviewedBookingIds(new Set(myReviews.map((r) => r.bookingId)))
      })
      .catch(() => setAllBookings([]))
      .finally(() => setLoading(false))
  }, [user])

  const bookings = filter === 'All' ? allBookings : allBookings.filter((b) => b.status === filter)

  // The booking a host is in the middle of cancelling, if any
  const [cancelId, setCancelId] = useState<string | null>(null)
  const cancelBooking = allBookings.find((b) => b.id === cancelId)

  // Ending a tenancy early: the host is shown the end date before confirming
  const [ending, setEnding] = useState<{ id: string; endsOn: string; busy: boolean; error: string } | null>(null)

  async function previewEnd(bookingId: string) {
    try {
      const res = await fetch(`/api/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'end-tenancy', preview: true }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'This tenancy cannot be ended')
      setEnding({ id: bookingId, endsOn: data.preview.endsOn, busy: false, error: '' })
    } catch (err) {
      alert(err instanceof Error ? err.message : 'This tenancy cannot be ended')
    }
  }

  async function confirmEnd() {
    if (!ending) return
    setEnding({ ...ending, busy: true, error: '' })
    try {
      const res = await fetch(`/api/bookings/${ending.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'end-tenancy', expectedEnd: ending.endsOn }),
      })
      const data = await res.json()
      if (!res.ok) {
        // The date moved (a month was paid for in the meantime): show the new one
        setEnding({ ...ending, endsOn: data.preview?.endsOn ?? ending.endsOn, busy: false, error: data.error || 'The tenancy could not be ended' })
        return
      }
      // Read the bookings again: the end date and the months still owed have changed
      const fresh = await fetch(`/api/bookings?hostId=${user!.id}`).then((r) => r.json())
      if (Array.isArray(fresh.bookings)) setAllBookings(fresh.bookings)
      setEnding(null)
    } catch {
      setEnding({ ...ending, busy: false, error: 'Network error. Please try again.' })
    }
  }

  async function handleRespond(bookingId: string, action: 'accept' | 'decline') {
    setRespondingId(bookingId)
    try {
      const res = await fetch(`/api/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Failed to ${action} booking`)
      setAllBookings((prev) => prev.map((b) => (b.id === bookingId ? { ...b, status: data.booking.status } : b)))
    } catch (err) {
      alert(err instanceof Error ? err.message : `Failed to ${action} booking`)
    } finally {
      setRespondingId(null)
    }
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--color-bg)' }}>
      <div style={{ backgroundColor: 'var(--brown-dark)' }} className="py-10 px-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4 max-md:flex-wrap">
          <div className="flex items-center gap-3">
            <Calendar size={22} style={{ color: 'var(--color-accent)' }} />
            <div>
              <h1 className="text-2xl font-bold" style={{ color: 'var(--cream)' }}>All Bookings</h1>
              <p className="text-sm mt-0.5" style={{ color: 'rgba(250,247,242,0.6)' }}>Manage guest reservations</p>
            </div>
          </div>
          <Link href="/dashboard/host" className="text-sm px-4 py-2 rounded-full"
            style={{ backgroundColor: 'rgba(245,192,106,0.2)', color: 'var(--color-accent)', border: '1px solid rgba(245,192,106,0.3)' }}>
            Back to dashboard
          </Link>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 py-8">
        {/* Status filter tabs */}
        <ScrollHintRow className="mb-6" rowClassName="gap-2 pb-1" fadeColor="var(--color-bg)">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)}
              className="flex-shrink-0 px-4 py-2 rounded-full text-sm font-medium transition-all"
              style={{
                backgroundColor: filter === f ? 'var(--brown-dark)' : '#fff',
                color: filter === f ? 'var(--gold)' : '#374151',
                border: filter === f ? 'none' : '1px solid #E5E7EB',
              }}>
              {f === 'All'
                ? `All (${allBookings.length})`
                : `${f.charAt(0) + f.slice(1).toLowerCase()} (${allBookings.filter((b) => b.status === f).length})`}
            </button>
          ))}
        </ScrollHintRow>

        {/* Loading skeleton */}
        {loading && (
          <div className="space-y-4">
            {[1, 2, 3].map((n) => (
              <div key={n} className="soft-panel p-5 animate-pulse">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-full bg-stone-100 flex-shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 bg-stone-100 rounded w-1/3" />
                    <div className="h-3 bg-stone-100 rounded w-1/2" />
                    <div className="h-3 bg-stone-100 rounded w-2/5" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Bookings */}
        {!loading && (
          <div className="space-y-4">
            {bookings.map((b) => {
              const pay       = payState(b)
              const s         = (pay && PAY_STATE_UI[pay]) ?? STATUS_UI[b.status] ?? STATUS_UI['PENDING']
              const trustScore = b.guest.trustScore
              // What the payout code will do: nothing on a cancelled or declined booking (lib/hostEarningLine.ts)
              const earning   = hostEarningLine(b)
              const refunded  = guestRefundLine(b)
              const rent      = rentStatus(b.instalments, b)
              // Shown only where ending would do something; the server decides again
              const canEnd    = endTenancyQuote({
                booking: { ...b, checkIn: new Date(b.checkIn), checkOut: new Date(b.checkOut), endedEarlyAt: b.endedEarlyAt ? new Date(b.endedEarlyAt) : null },
                instalments: b.instalments ?? [],
              }).ok
              return (
                <div key={b.id} className="soft-panel p-5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      {/* Guest avatar */}
                      <div className="w-12 h-12 rounded-full flex items-center justify-center font-bold text-sm flex-shrink-0"
                        style={{ backgroundColor: 'var(--gold-light)', color: 'var(--color-text-primary)' }}>
                        {b.guest.name[0]}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <h3 className="font-bold text-sm" style={{ color: 'var(--color-text-primary)' }}>{b.guest.name}</h3>
                          {b.guest.isVerified && (
                            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full" style={{ backgroundColor: '#DBEAFE', color: '#1E40AF' }}><CheckCircle size={11} aria-hidden /> ID checked</span>
                          )}
                          {/* No score yet (0 or none) is not shown (lib/ratings.ts) */}
                          {hasTrustScore(trustScore) && (
                            <span className="text-xs px-2 py-0.5 rounded-full"
                              style={{ backgroundColor: trustScore >= 80 ? '#D1FAE5' : '#FEF3C7', color: trustScore >= 80 ? '#065F46' : '#92400E' }}>
                              Trust: {trustScore}/100
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#6B645C] mb-1">{b.listing.title} · {MODE_LABELS[b.rentalMode] ?? b.rentalMode}</p>
                        <p className="text-xs text-[#736D62]">
                          {formatStayDate(b.checkIn, { day: 'numeric', month: 'short' })}
                          {' to '}
                          {formatStayDate(b.checkOut, { day: 'numeric', month: 'short', year: 'numeric' })}
                          {b.rentalMode === 'SHORT_STAY' && ` · ${b.nightsOrMonths} night${b.nightsOrMonths !== 1 ? 's' : ''}`}
                          {b.rentalMode === 'TEMP_STAY'  && ` · ${b.nightsOrMonths} month${b.nightsOrMonths !== 1 ? 's' : ''}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-row sm:flex-col items-start sm:items-end gap-3 sm:gap-2">
                      <span className="px-3 py-1 rounded-full text-xs font-medium"
                        style={{ backgroundColor: s.bg, color: s.color }}>
                        {s.label}
                      </span>
                      <p className="font-bold text-sm" style={{ color: 'var(--color-text-primary)' }}>
                        ${b.totalPrice.toLocaleString('en-US')}
                        <span className="text-xs font-normal text-[#736D62] block">
                          {earning.text}{rent && !earning.noPayout ? ', month by month' : ''}
                        </span>
                        {refunded && (
                          <span className="text-xs font-normal text-[#736D62] block">{refunded}</span>
                        )}
                        {rent?.kind === 'NEXT' && (
                          <span className="text-xs font-normal block" style={{ color: rent.overdue ? '#991B1B' : '#6B645C' }}>
                            {rent.overdue ? 'Rent late, was due' : 'Next rent due'} {formatStayDate(rent.instalment.dueDate, { day: 'numeric', month: 'short' })}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Rent, month by month, on a monthly or long-term stay */}
                  {b.instalments && b.instalments.length > 0 && b.status !== 'DECLINED' && (
                    <details className="mt-4 pt-3 border-t border-stone-50">
                      <summary className="text-xs font-semibold cursor-pointer" style={{ color: 'var(--color-text-primary)' }}>
                        Rent payments{b.endedEarlyAt ? ' (tenancy ended early)' : ''}
                      </summary>
                      <RentSchedule instalments={b.instalments} booking={b} role="HOST" className="mt-1" />
                      <p className="text-xs mt-2" style={{ color: 'var(--color-text-secondary)' }}>
                        You are paid for the first payment 48 hours after move-in, and for each later month once its rent has been paid and has fallen due.
                      </p>
                    </details>
                  )}

                  {ending?.id === b.id && (
                    <div className="mt-4 p-4 rounded-xl text-sm" style={{ backgroundColor: '#FEF3C7', color: '#78350F' }}>
                      <p className="font-semibold">End this tenancy on {formatStayDate(`${ending.endsOn}T12:00:00.000Z`, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}?</p>
                      <p className="mt-1 text-xs leading-relaxed">
                        That is the end of the last month paid for. No more rent is owed after it, nothing already paid is refunded, and the later dates open for booking again. You are still paid for every month already paid for. This cannot be undone.
                      </p>
                      {ending.error && <p className="mt-2 text-xs font-semibold" style={{ color: '#991B1B' }}>{ending.error}</p>}
                      <div className="flex gap-2 mt-3">
                        <button onClick={confirmEnd} disabled={ending.busy}
                          className="px-4 py-2 rounded-full text-xs font-semibold disabled:opacity-50"
                          style={{ backgroundColor: '#991B1B', color: '#FFFFFF' }}>
                          {ending.busy ? 'Ending…' : 'End tenancy'}
                        </button>
                        <button onClick={() => setEnding(null)} disabled={ending.busy}
                          className="px-4 py-2 rounded-full text-xs font-semibold border border-stone-300">
                          Keep tenancy
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex gap-2 mt-4 pt-4 border-t border-stone-50 flex-wrap">
                    {b.status === 'PENDING' && (
                      <>
                        <button onClick={() => handleRespond(b.id, 'accept')} disabled={respondingId === b.id}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold disabled:opacity-50"
                          style={{ backgroundColor: '#D1FAE5', color: '#065F46' }}>
                          <CheckCircle size={13} /> Accept Booking
                        </button>
                        <button onClick={() => handleRespond(b.id, 'decline')} disabled={respondingId === b.id}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold disabled:opacity-50"
                          style={{ backgroundColor: '#FEE2E2', color: '#991B1B' }}>
                          <XCircle size={13} /> Decline
                        </button>
                      </>
                    )}
                    {/* Opens this booking's thread with the guest, ready for a first message (AS49) */}
                    <Link href={`/dashboard/host/messages?guestId=${encodeURIComponent(b.guest.id)}&bookingId=${encodeURIComponent(b.id)}&listingId=${encodeURIComponent(b.listing.id)}`}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold border border-stone-200 text-[#6B645C] hover:bg-stone-50">
                      <MessageSquare size={13} /> Message Guest
                    </Link>
                    {problemLinkLabel('HOST', b) && (
                      <Link href={`/bookings/${b.id}/problem`}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold border border-stone-200 text-[#6B645C] hover:bg-stone-50">
                        {problemLinkLabel('HOST', b)}
                      </Link>
                    )}
                    {canEnd && ending?.id !== b.id && (
                      <button onClick={() => previewEnd(b.id)}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold border border-stone-200 text-[#6B645C] hover:bg-stone-50">
                        End tenancy
                      </button>
                    )}
                    {b.status === 'CONFIRMED' && (
                      <button onClick={() => setCancelId(b.id)}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold"
                        style={{ backgroundColor: '#FEE2E2', color: '#991B1B' }}>
                        <XCircle size={13} /> Cancel booking
                      </button>
                    )}
                    {b.status === 'COMPLETED' && (
                      reviewedBookingIds.has(b.id) ? (
                        <span className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold"
                          style={{ backgroundColor: '#F3F4F6', color: '#6B645C' }}>
                          You&apos;ve already reviewed this stay
                        </span>
                      ) : (
                        <button onClick={() => setReviewModalBookingId(b.id)}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold"
                          style={{ backgroundColor: '#FBE8BB', color: '#92400E' }}>
                          Leave Review
                        </button>
                      )
                    )}
                  </div>
                </div>
              )
            })}

            {bookings.length === 0 && (
              <div className="text-center py-16">
                <p className="font-semibold" style={{ color: 'var(--color-text-primary)' }}>
                  {filter === 'All' ? 'No bookings yet' : `No ${filter.toLowerCase()} bookings`}
                </p>
                {filter === 'All' && (
                  <p className="text-sm mt-1 max-w-sm mx-auto" style={{ color: 'var(--color-text-secondary)' }}>
                    Bookings for your homes will gather here once guests start arriving.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {reviewModalBookingId && (() => {
        const b = allBookings.find((bk) => bk.id === reviewModalBookingId)
        if (!b) return null
        return (
          <ReviewModal
            open={!!reviewModalBookingId}
            onOpenChange={(o) => { if (!o) setReviewModalBookingId(null) }}
            bookingId={b.id}
            type="HOST_TO_GUEST"
            revieweeName={b.guest.name ?? 'your guest'}
            onSubmitted={(id) => setReviewedBookingIds((prev) => new Set(prev).add(id))}
            onAlreadyReviewed={(id) => setReviewedBookingIds((prev) => new Set(prev).add(id))}
          />
        )
      })()}
      {cancelBooking && (
        <CancelDialog
          bookingId={cancelBooking.id}
          listingTitle={cancelBooking.listing?.title ?? 'This booking'}
          role="HOST"
          onClose={() => setCancelId(null)}
          onDone={() => {
            setAllBookings((prev) => prev.map((b) => (b.id === cancelBooking.id ? { ...b, status: 'CANCELLED' } : b)))
            setCancelId(null)
          }}
        />
      )}
    </div>
  )
}
