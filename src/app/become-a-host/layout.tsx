import { BottomBar } from '@/components/layout/BottomBar'
import { pageMeta, pageTitle } from '@/lib/seo'

// The page's own heading and opening line (lib/seo.ts)
export const metadata = pageMeta({
  title: pageTitle('Become a host'),
  description: 'Your account switches from guest to host. Your bookings, favourites and messages stay exactly as they are.',
  path: '/become-a-host',
})

// Becoming a host: the phone's bottom bar (components/layout/BottomBar.tsx), drawn on the server around the page.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}<BottomBar /></>
}
