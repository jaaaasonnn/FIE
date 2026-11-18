import type { Metadata } from 'next'
import { BottomBar } from '@/components/layout/BottomBar'
import { db } from '@/lib/db'
import { profileVisible } from '@/lib/privacy'
import { NEVER_INDEX, pageMeta, pageTitle } from '@/lib/seo'

// A public profile's tags (lib/seo.ts): a host's name, as the page's heading shows it, only for a profile anyone
// may open (profileVisible for a visitor who is signed out: a host who is not suspended). Any other profile, or one
// that does not exist, gets "Profile" and is never indexed, so the tags never name a guest or an admin.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  try {
    const user = await db.user.findUnique({ where: { id }, select: { id: true, name: true, role: true, suspendedAt: true } })
    if (user && profileVisible({ id: user.id, role: user.role, suspended: !!user.suspendedAt }, null, false)) {
      return pageMeta({ title: pageTitle(user.name ?? 'FieGH User'), path: `/profile/${user.id}` })
    }
  } catch {
    // the page's own fallback below
  }
  return { title: pageTitle('Profile'), robots: NEVER_INDEX }
}

// A public profile: the phone's bottom bar (components/layout/BottomBar.tsx), drawn on the server around the page.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}<BottomBar /></>
}
