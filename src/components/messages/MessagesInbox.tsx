'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Loader2, Search, Send } from 'lucide-react'
import { PhoneEmpty } from '@/components/ui/PhoneEmpty'
import {
  type ApiMessage,
  type ChatMessage,
  type Conversation,
  apiMessagesToChat,
  conversationKey,
  formatRelativeTime,
  groupConversations,
  mergeChatMessages,
} from '@/lib/messages'

const POLL_MS = 8000

/** Below 640 px the list and a thread are never on screen together. There nothing is opened, so nothing is marked
 *  read, until the person taps a conversation (AS27); wider, the first conversation opens beside the list as before. */
const THREAD_BESIDE_LIST = '(min-width: 640px)'
const threadBesideList = () => window.matchMedia(THREAD_BESIDE_LIST).matches

/** A phone (AS46): sending scrolls only the thread, never the page, and the field keeps the keyboard open. Desktop as it was. */
const PHONE = '(max-width: 767px)'
const onPhone = () => window.matchMedia(PHONE).matches

type SeedPeer = {
  otherUserId: string
  otherName?: string
  otherPhoto?: string | null
  listingId?: string | null
  listingTitle?: string | null
  bookingId?: string | null
}

type Props = {
  userId: string
  /** guest | host — only affects empty-state copy */
  role: 'guest' | 'host'
  /** Open / create a thread from query params (Message Host entry) */
  seed?: SeedPeer | null
  nav?: React.ReactNode
}

async function markReadOnServer(conv: Conversation): Promise<void> {
  try {
    await fetch('/api/messages', {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        otherUserId: conv.otherUserId,
        listingId:   conv.listingId,
        bookingId:   conv.bookingId,
      }),
    })
  } catch { /* ignore */ }
}

export function MessagesInbox({ userId, role, seed = null, nav }: Props) {
  const [rawConversations, setConversations] = useState<Conversation[]>([])
  const [loading, setLoading] = useState(true)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [mobileThread, setMobileThread] = useState(false)
  const [newMsg, setNewMsg] = useState('')
  const [sending, setSending] = useState(false)
  // A send started on a phone keeps the field focused (read-only, not disabled) so the keyboard stays open (AS46)
  const [phoneSend, setPhoneSend] = useState(false)
  const [sendError, setSendError] = useState('')
  const [search, setSearch] = useState('')
  // Seed peer display info, tagged with the seed conversation it was resolved
  // for, so a missing or changed seed derives to null instead of being reset.
  const [resolvedSeed, setResolvedSeed] = useState<{
    key: string
    meta: { otherName: string; otherPhoto: string | null; listingTitle: string }
  } | null>(null)
  const seedKey = seed?.otherUserId
    ? conversationKey(seed.otherUserId, { bookingId: seed.bookingId, listingId: seed.listingId })
    : null
  const seedMeta = resolvedSeed && resolvedSeed.key === seedKey ? resolvedSeed.meta : null

  // Open the seed thread on mobile when arriving from "Message Host" (adjusted
  // during render when the seed peer changes, rather than in an effect)
  const seedUserId = seed?.otherUserId ?? null
  const [openedForSeed, setOpenedForSeed] = useState<string | null>(null)
  if (seedUserId && seedUserId !== openedForSeed) {
    setOpenedForSeed(seedUserId)
    setMobileThread(true)
  }

  // Empty seed thread shows resolved labels once they arrive (derived)
  const conversations = useMemo(() => {
    if (!seedMeta || !seedKey) return rawConversations
    return rawConversations.map((c) =>
      c.id === seedKey && c.messages.length === 0
        ? { ...c, otherName: seedMeta.otherName, otherPhoto: seedMeta.otherPhoto, listingTitle: seedMeta.listingTitle }
        : c,
    )
  }, [rawConversations, seedMeta, seedKey])

  const threadEndRef = useRef<HTMLDivElement>(null)
  const activeIdRef = useRef<string | null>(null)
  const activePeerRef = useRef<{
    otherUserId: string
    listingId: string | null
    bookingId: string | null
  } | null>(null)

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  )

  useEffect(() => {
    activePeerRef.current = activeConv
      ? {
          otherUserId: activeConv.otherUserId,
          listingId:   activeConv.listingId,
          bookingId:   activeConv.bookingId,
        }
      : null
  }, [activeConv])

  // Resolve seed peer display info (listing title / host name)
  useEffect(() => {
    if (!seed?.otherUserId || !seedKey) return
    const key = seedKey
    let cancelled = false

    async function resolve() {
      let otherName = seed!.otherName ?? 'User'
      let otherPhoto = seed!.otherPhoto ?? null
      let listingTitle = seed!.listingTitle ?? 'Conversation'

      if (seed!.listingId && !seed!.listingTitle) {
        try {
          const res = await fetch(`/api/listings/${seed!.listingId}`)
          const data = await res.json()
          const l = data.listing ?? data
          if (l?.title) listingTitle = l.title
          if (l?.host?.name && seed!.otherUserId === l.host.id) {
            otherName = l.host.name
            otherPhoto = l.host.profilePhoto ?? null
          }
        } catch { /* ignore */ }
      }

      if (!seed!.otherName || seed!.otherName === 'User') {
        try {
          const res = await fetch(`/api/users/${seed!.otherUserId}`)
          if (res.ok) {
            const data = await res.json()
            const u = data.user ?? data
            if (u?.name) otherName = u.name
            if (u?.profilePhoto) otherPhoto = u.profilePhoto
          }
        } catch { /* ignore */ }
      }

      if (!cancelled) {
        setResolvedSeed({ key, meta: { otherName, otherPhoto, listingTitle } })
      }
    }

    resolve()
    return () => { cancelled = true }
  }, [seed, seedKey])

  const ensureSeedConversation = useCallback(
    (grouped: Conversation[]): Conversation[] => {
      if (!seed?.otherUserId) return grouped
      const id = conversationKey(seed.otherUserId, {
        bookingId: seed.bookingId,
        listingId: seed.listingId,
      })
      if (grouped.some((c) => c.id === id)) return grouped

      const empty: Conversation = {
        id,
        otherUserId:  seed.otherUserId,
        otherName:    seedMeta?.otherName ?? seed.otherName ?? 'User',
        otherPhoto:   seedMeta?.otherPhoto ?? seed.otherPhoto ?? null,
        listingTitle: seedMeta?.listingTitle ?? seed.listingTitle ?? 'Conversation',
        listingId:    seed.listingId ?? null,
        bookingId:    seed.bookingId ?? null,
        lastMessage:  'Start the conversation…',
        time:         '',
        lastAt:       Date.now(),
        unread:       0,
        messages:     [],
      }
      return [empty, ...grouped]
    },
    [seed, seedMeta],
  )

  const clearUnread = useCallback((convId: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, unread: 0 } : c)),
    )
  }, [])

  const markRead = useCallback(async (conv: Conversation) => {
    if (conv.unread === 0) return
    await markReadOnServer(conv)
    clearUnread(conv.id)
  }, [clearUnread])

  // Fetches and groups the inbox without touching state (null = request failed)
  const fetchInbox = useCallback(async (): Promise<Conversation[] | null> => {
    const res = await fetch('/api/messages')
    const data = await res.json()
    if (!res.ok) return null
    const msgs = Array.isArray(data.messages) ? (data.messages as ApiMessage[]) : []
    return ensureSeedConversation(groupConversations(msgs, userId))
  }, [userId, ensureSeedConversation])

  const applyInbox = useCallback((grouped: Conversation[] | null) => {
    if (!grouped) {
      setConversations(ensureSeedConversation([]))
      return
    }

    // While a thread is open, refresh its messages from the full inbox grouping
    setConversations((prev) => {
      const currentId = activeIdRef.current
      if (!currentId) return grouped
      const fresh = grouped.find((c) => c.id === currentId)
      const old = prev.find((c) => c.id === currentId)
      if (fresh && old) {
        return grouped.map((c) =>
          c.id === currentId
            ? { ...c, messages: mergeChatMessages(old.messages, fresh.messages), unread: c.unread }
            : c,
        )
      }
      return grouped
    })

    setActiveId((prev) => {
      if (prev && grouped.some((c) => c.id === prev)) return prev
      if (seed?.otherUserId) {
        return conversationKey(seed.otherUserId, {
          bookingId: seed.bookingId,
          listingId: seed.listingId,
        })
      }
      return threadBesideList() ? grouped[0]?.id ?? null : null
    })
  }, [ensureSeedConversation, seed])

  // Initial load + when seed meta arrives (to refresh empty thread labels)
  useEffect(() => {
    let active = true
    fetchInbox()
      .then((grouped) => { if (active) applyInbox(grouped) })
      .catch(() => { if (active) applyInbox(null) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [fetchInbox, applyInbox])

  // Poll while a conversation is open
  useEffect(() => {
    if (!activeId) return

    const tick = async () => {
      const peer = activePeerRef.current
      const convId = activeIdRef.current
      if (!peer || !convId) return
      try {
        const q = new URLSearchParams({ otherUserId: peer.otherUserId })
        if (peer.listingId) q.set('listingId', peer.listingId)
        if (peer.bookingId) q.set('bookingId', peer.bookingId)
        const res = await fetch(`/api/messages?${q}`)
        const data = await res.json()
        if (!res.ok) return
        const msgs = Array.isArray(data.messages) ? (data.messages as ApiMessage[]) : []
        const chat = apiMessagesToChat(msgs, userId)
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== convId) return c
            const merged = mergeChatMessages(c.messages, chat)
            const last = merged[merged.length - 1]
            return {
              ...c,
              messages:    merged,
              lastMessage: last?.text ?? c.lastMessage,
              time:        last ? formatRelativeTime(last.createdAt) : c.time,
              lastAt:      last ? new Date(last.createdAt).getTime() : c.lastAt,
              unread:      0,
            }
          }),
        )
      } catch { /* ignore */ }
    }

    const id = window.setInterval(tick, POLL_MS)
    return () => window.clearInterval(id)
  }, [activeId, userId])

  // Mark read when opening a conversation
  useEffect(() => {
    if (!activeConv || activeConv.unread === 0) return
    const convId = activeConv.id
    markReadOnServer(activeConv).then(() => clearUnread(convId))
  }, [activeConv?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll to bottom on new messages. On a phone only the thread's own box scrolls: scrollIntoView also scrolled the
  // page, bringing the end of the thread (just above the field) to the top of the screen, so the field jumped to the
  // top and the newest message went above it (AS46). Desktop keeps scrollIntoView as it was.
  useEffect(() => {
    const end = threadEndRef.current
    if (!end) return
    if (onPhone()) {
      const box = end.parentElement
      box?.scrollTo({ top: box.scrollHeight, behavior: 'smooth' })
    } else end.scrollIntoView({ behavior: 'smooth' })
  }, [activeConv?.messages.length])

  const filtered = useMemo(() => {
    if (!search.trim()) return conversations
    const q = search.toLowerCase()
    return conversations.filter(
      (c) =>
        c.otherName.toLowerCase().includes(q) ||
        c.listingTitle.toLowerCase().includes(q) ||
        c.lastMessage.toLowerCase().includes(q),
    )
  }, [conversations, search])

  function selectConv(conv: Conversation) {
    setActiveId(conv.id)
    setMobileThread(true)
    setSendError('')
    markRead(conv)
  }

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault()
    if (!newMsg.trim() || !activeConv || sending) return
    setPhoneSend(onPhone())
    setSending(true)
    setSendError('')
    const text = newMsg.trim()
    try {
      const res = await fetch('/api/messages', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receiverId: activeConv.otherUserId,
          listingId:  activeConv.listingId,
          bookingId:  activeConv.bookingId,
          content:    text,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setSendError(data.error || `Failed to send (${res.status})`)
        return
      }

      const msg = data.message as ApiMessage
      const chatMsg: ChatMessage = {
        id:        msg.id,
        mine:      true,
        text:      msg.content,
        time:      'Just now',
        createdAt: msg.createdAt,
      }

      setConversations((prev) => {
        const updated = prev.map((c) =>
          c.id === activeConv.id
            ? {
                ...c,
                lastMessage: chatMsg.text,
                time:        'Just now',
                lastAt:      Date.now(),
                messages:    mergeChatMessages(c.messages, [chatMsg]),
              }
            : c,
        )
        return updated.sort((a, b) => b.lastAt - a.lastAt)
      })
      setNewMsg('')
    } catch {
      setSendError('Network error. Please check your connection and try again.')
    } finally {
      setSending(false)
    }
  }

  const emptyCopy =
    role === 'guest'
      ? 'When you reach out to a host, or they reply, your chats will show up here.'
      : 'When a guest messages you about a stay, the conversation will land here.'

  if (loading) {
    return (
      <div key="loading">
        <div className="soft-panel flex items-center justify-center max-md:hidden" style={{ height: '600px' }}>
          <div className="flex flex-col items-center gap-3">
            <Loader2 size={28} className="animate-spin" style={{ color: 'var(--color-accent)' }} />
            <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>Loading messages…</p>
          </div>
        </div>
        <InboxPlaceholder />
      </div>
    )
  }

  const showEmpty = conversations.length === 0

  return (
    <div>
      {nav}

      {showEmpty ? (
        <>
        {role === 'guest' && <PhoneEmpty title="No messages yet." text="Questions to a host land here." action={{ label: 'Explore homes', href: '/' }} />}
        <div className={`soft-panel flex items-center justify-center ${role === 'guest' ? 'max-md:hidden' : ''}`} style={{ height: '600px' }}>
          <div className="text-center px-4">
            <h3 className="text-xl font-bold mb-2" style={{ color: 'var(--color-text-primary)' }}>Your inbox is quiet</h3>
            <p className="text-sm max-w-sm mx-auto" style={{ color: 'var(--color-text-secondary)' }}>{emptyCopy}</p>
          </div>
        </div>
        </>
      ) : (
        <div className="soft-panel overflow-hidden" style={{ height: '600px', display: 'flex' }}>
          {/* Sidebar */}
          <div
            className={`w-full sm:w-72 flex-shrink-0 border-r border-stone-100 flex-col ${
              mobileThread ? 'hidden sm:flex' : 'flex'
            }`}
          >
            <div className="p-4 border-b border-stone-100">
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-stone-50">
                <Search size={14} className="text-stone-400" />
                <input
                  aria-label={role === 'guest' ? 'Search messages' : 'Search guests'}
                  placeholder={role === 'guest' ? 'Search messages...' : 'Search guests...'}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="flex-1 text-sm bg-transparent border-none outline-none"
                />
              </div>
            </div>
            <div className="overflow-y-auto flex-1">
              {filtered.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => selectConv(conv)}
                  className="w-full p-4 flex items-start gap-3 text-left transition-all hover:bg-stone-50 border-b border-stone-50"
                  style={{ backgroundColor: activeConv?.id === conv.id ? '#FFF8EE' : undefined }}
                >
                  <div className="relative flex-shrink-0">
                    {conv.otherPhoto ? (
                      <img src={conv.otherPhoto} alt={conv.otherName} className="w-10 h-10 rounded-full object-cover" />
                    ) : (
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold"
                        style={{ backgroundColor: 'var(--gold-light)', color: 'var(--color-text-primary)' }}
                      >
                        {(conv.otherName || '?')[0]}
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-0.5">
                      {/* On a phone a name with one long word breaks inside it rather than pushing the time out of the
                          row (AS40, 320 px); a name that fits is drawn as before */}
                      <span className="font-semibold text-sm max-md:[overflow-wrap:anywhere]" style={{ color: 'var(--color-text-primary)' }}>
                        {conv.otherName}
                      </span>
                      {/* A fixed width, right-aligned: "Just now" turning into "1m ago" as the conversation loads does
                          not move the label's edge (AS9) */}
                      {/* Drawn fresh when its words change ("Just now" to "1m ago" at a poll), so the words are not
                          moved inside the box (AS27) */}
                      <span key={conv.time} className="text-xs text-[#736D62] flex-shrink-0 min-w-[4.5rem] text-right">{conv.time}</span>
                    </div>
                    <p className="text-xs text-[#6B645C] truncate">{conv.listingTitle}</p>
                    <p className="text-xs text-[#736D62] truncate mt-0.5">{conv.lastMessage}</p>
                  </div>
                  {conv.unread > 0 && (
                    <div
                      className="w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0"
                      style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-text-primary)' }}
                    >
                      {conv.unread}
                    </div>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Thread. On a phone it may be narrower than its widest line (the header's name and listing title, cut with
              an ellipsis, never wrap), or the whole conversation was wider than the screen (AS45) */}
          <div
            className={`flex-col flex-1 max-md:min-w-0 ${
              mobileThread ? 'flex' : 'hidden sm:flex'
            }`}
          >
            {activeConv ? (
              <>
                <div className="p-4 border-b border-stone-100 flex items-center gap-3">
                  <button
                    type="button"
                    className="sm:hidden p-1.5 rounded-lg hover:bg-stone-50"
                    onClick={() => setMobileThread(false)}
                    aria-label="Back to conversations"
                  >
                    <ArrowLeft size={18} style={{ color: 'var(--color-text-primary)' }} />
                  </button>
                  {activeConv.otherPhoto ? (
                    <img src={activeConv.otherPhoto} alt={activeConv.otherName} className="w-10 h-10 rounded-full object-cover" />
                  ) : (
                    <div
                      className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold"
                      style={{ backgroundColor: 'var(--gold-light)', color: 'var(--color-text-primary)' }}
                    >
                      {(activeConv.otherName || '?')[0]}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-sm truncate" style={{ color: 'var(--color-text-primary)' }}>
                      {activeConv.otherName}
                    </p>
                    <p className="text-xs text-[#6B645C] truncate">{activeConv.listingTitle}</p>
                  </div>
                  {activeConv.listingId && (
                    <Link
                      href={`/listings/${activeConv.listingId}`}
                      className="text-xs px-3 py-1.5 rounded-full border border-stone-200 text-[#6B645C] hover:bg-stone-50 flex-shrink-0"
                    >
                      View Listing
                    </Link>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-3" style={{ backgroundColor: 'var(--color-bg)' }}>
                  <div
                    className="p-3 rounded-xl text-center text-xs"
                    style={{ backgroundColor: '#FBE8BB', color: '#92400E' }}
                  >
                    Never share payment details outside FieGH. Report suspicious requests.
                  </div>

                  {activeConv.messages.length === 0 && (
                    <p className="text-center text-sm py-8" style={{ color: 'var(--color-text-secondary)' }}>
                      No messages yet. Say hello about {activeConv.listingTitle}.
                    </p>
                  )}

                  {/* On a phone a long word or link breaks inside the bubble, so the bubble can be narrower than it (AS45) */}
                  {activeConv.messages.map((m) => (
                    <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-xs lg:max-w-sm px-4 py-2.5 rounded-2xl text-sm leading-relaxed max-md:[overflow-wrap:anywhere] ${
                          m.mine ? 'rounded-br-md' : 'rounded-bl-md'
                        }`}
                        style={
                          m.mine
                            ? { backgroundColor: 'var(--brown-dark)', color: 'var(--cream)' }
                            : { backgroundColor: '#fff', color: '#1F2937', border: '1px solid #E5E7EB' }
                        }
                      >
                        {m.text}
                        <div className={`text-xs mt-1 ${m.mine ? 'text-right opacity-60' : 'text-[#736D62]'}`}>
                          {m.time}
                        </div>
                      </div>
                    </div>
                  ))}
                  <div ref={threadEndRef} />
                </div>

                {sendError && (
                  <div
                    className="mx-4 mt-2 rounded-xl px-3 py-2 text-xs font-medium"
                    style={{ backgroundColor: '#FEE2E2', color: '#991B1B' }}
                    role="alert"
                  >
                    {sendError}
                  </div>
                )}

                {/* On a phone the field may be narrower than its default width, so the send button stays on screen (AS45) */}
                <form onSubmit={sendMessage} className="p-4 border-t border-stone-100 flex items-center gap-3 bg-white">
                  <input
                    aria-label="Message"
                    value={newMsg}
                    onChange={(e) => setNewMsg(e.target.value)}
                    placeholder={role === 'guest' ? 'Type a message...' : 'Type a message to your guest...'}
                    className="flex-1 max-md:min-w-0 px-4 py-2.5 rounded-xl border border-stone-200 text-sm focus:outline-none focus:border-amber-400"
                    disabled={sending && !phoneSend}
                    readOnly={sending && phoneSend}
                  />
                  <button
                    type="submit"
                    // On a phone a tap on Send leaves the focus in the field, so the keyboard stays open (AS46)
                    onMouseDown={(e) => { if (onPhone()) e.preventDefault() }}
                    disabled={sending || !newMsg.trim()}
                    className="w-10 h-10 rounded-xl flex items-center justify-center transition-all hover:opacity-90"
                    style={{ backgroundColor: 'var(--color-accent)', opacity: sending || !newMsg.trim() ? 0.6 : 1 }}
                  >
                    {sending ? (
                      <Loader2 size={16} className="animate-spin" style={{ color: '#fff' }} />
                    ) : (
                      <Send size={16} style={{ color: '#fff' }} />
                    )}
                  </button>
                </form>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                Select a conversation
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * The inbox while it loads, on a phone: its own panel, search field and conversation rows, empty until the
 * conversations come (app shell, stage 2). Desktop keeps its spinner.
 */
export function InboxPlaceholder() {
  return (
    <div className="soft-panel overflow-hidden md:hidden" style={{ height: '600px' }} aria-busy="true" aria-label="Loading messages">
      <div className="p-4 border-b border-stone-100"><span className="ph-block h-11 w-full rounded-xl" /></div>
      {[0, 1, 2, 3].map((n) => (
        <div key={n} className="p-4 flex items-start gap-3 border-b border-stone-50">
          <span className="ph-block w-10 h-10 flex-shrink-0" style={{ borderRadius: 999 }} />
          <span className="flex-1 min-w-0">
            <span className="ph-block h-4 w-1/2 mb-1.5" />
            <span className="ph-block h-3 w-3/4 mb-1.5" />
            <span className="ph-block h-3 w-2/3" />
          </span>
        </div>
      ))}
    </div>
  )
}
