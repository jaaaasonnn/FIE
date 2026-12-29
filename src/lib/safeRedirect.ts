// Where the log-in page may send someone after logging in or signing up: a path on this site, never another
// website. Imports nothing, so the log-in page (a browser file) can use it.
//
// The `redirect` value is read from the address, so anyone can write it. Refused:
// - anything that does not start with one "/" ("https://x", "//x" are other sites);
// - a backslash anywhere ("/\x" is read by browsers as "//x");
// - control characters, tab and newline included (browsers drop them from an address, so "/\t/x" becomes "//x");
// - anything that does not stay on this site once read as an address (the last word, whatever slipped past above);
// - the log-in page itself (it would only send the person on again).
// What is left is given back as path, query and fragment, read the way the browser will read it.

const HERE = 'https://fiegh.invalid'

export function safeRedirectPath(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null
  if (raw[0] !== '/' || raw.startsWith('//')) return null
  if (/[\\\u0000-\u001F\u007F]/.test(raw)) return null
  let url: URL
  try { url = new URL(raw, HERE) } catch { return null }
  if (url.origin !== HERE) return null
  if (/^\/login(?:\/|$)/.test(url.pathname)) return null
  return url.pathname + url.search + url.hash
}
