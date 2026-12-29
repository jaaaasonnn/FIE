import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { safeRedirectPath } from './safeRedirect'

describe('safeRedirectPath: where log-in and sign-up may send someone', () => {
  it('keeps a path on this site, with its query and fragment', () => {
    expect(safeRedirectPath('/account')).toBe('/account')
    expect(safeRedirectPath('/listings/abc')).toBe('/listings/abc')
    const thread = '/dashboard/guest/messages?hostId=h1&listingId=l1'
    expect(safeRedirectPath(thread)).toBe(thread)
    expect(safeRedirectPath('/search?q=Accra#map')).toBe('/search?q=Accra#map')
    expect(safeRedirectPath('/')).toBe('/')
  })

  it('refuses nothing, empty and over-long values', () => {
    expect(safeRedirectPath(null)).toBeNull()
    expect(safeRedirectPath(undefined)).toBeNull()
    expect(safeRedirectPath('')).toBeNull()
    expect(safeRedirectPath('/' + 'a'.repeat(2048))).toBeNull()
  })

  it('refuses every way of naming another website', () => {
    for (const evil of [
      'https://evil.example/steal',
      'http://evil.example',
      'javascript:alert(1)',
      'evil.example',
      '//evil.example/steal',
      '///evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      '/\\/evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
      '/\u0000/evil.example',
      '/x\\..\\..\\/evil.example',
      ' /evil',
    ]) expect(safeRedirectPath(evil), JSON.stringify(evil)).toBeNull()
  })

  it('refuses the log-in page itself, however it is written', () => {
    expect(safeRedirectPath('/login')).toBeNull()
    expect(safeRedirectPath('/login?redirect=%2Faccount')).toBeNull()
    expect(safeRedirectPath('/login#x')).toBeNull()
    expect(safeRedirectPath('/login/')).toBeNull()
    expect(safeRedirectPath('/x/../login')).toBeNull()
    expect(safeRedirectPath('/logins')).toBe('/logins')
  })

  it('gives back the path as the browser will read it', () => {
    expect(safeRedirectPath('/a/../account')).toBe('/account')
    expect(safeRedirectPath('/search?q=a b')).toBe('/search?q=a%20b')
  })

  it('the log-in page uses it for logging in, signing up and an already signed-in visit, and nothing else', () => {
    const page = readFileSync('src/app/login/page.tsx', 'utf8')
    expect(page).toContain("safeRedirectPath(searchParams.get('redirect'))")
    expect(page).not.toMatch(/searchParams\.get\('redirect'\)\s*\?\?/)
    // Sign-up follows it like log-in does (it used to go to the dashboard whatever the address said)
    const signup = page.slice(page.indexOf('async function handleSignup'), page.indexOf('if (authLoading) return'))
    expect(signup).toMatch(/router\.replace\(redirect \?\?/)
  })
})
