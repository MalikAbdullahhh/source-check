// Fetch a cited page safely and turn it into plain text with its links kept.

export interface Page {
  ok: true
  url: string // final URL after redirects
  host: string
  title: string
  text: string // markdown-ish text, links as [anchor](url)
  kind: 'html' | 'pdf' | 'text'
}
export interface PageError {
  ok: false
  url: string
  reason: 'blocked' | 'not_found' | 'timeout' | 'too_big' | 'unsupported' | 'bad_url' | 'error'
  detail: string
}

const MAX_BYTES = 8 * 1024 * 1024
const MAX_REDIRECTS = 4
const UA = 'Mozilla/5.0 (compatible; SourceCheck/1.0; +https://sourcecheck.abdullahmalik.work)'

/** Only public http(s) pages. No IP literals, no localhost, no internal names. */
export function validateUrl(raw: string): URL | null {
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  if (u.username || u.password) return null
  if (u.port && u.port !== '80' && u.port !== '443') return null
  const h = u.hostname.toLowerCase()
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost') || h === 'localhost') return null
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.startsWith('[') || h.includes(':')) return null
  return u
}

async function readCapped(res: Response): Promise<ArrayBuffer | null> {
  const len = Number(res.headers.get('content-length') || 0)
  if (len > MAX_BYTES) return null
  const reader = res.body?.getReader()
  if (!reader) return new ArrayBuffer(0)
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_BYTES) { await reader.cancel(); return null }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.byteLength }
  return out.buffer
}

export async function fetchPage(ai: Ai, raw: string): Promise<Page | PageError> {
  let url = validateUrl(raw)
  if (!url) return { ok: false, url: raw, reason: 'bad_url', detail: 'Only public http(s) links can be checked.' }

  let res: Response | null = null
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      res = await fetch(url.toString(), {
        redirect: 'manual',
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5', 'accept-language': 'en' },
        signal: AbortSignal.timeout(12000),
      })
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const next = validateUrl(new URL(res.headers.get('location')!, url).toString())
        if (!next) return { ok: false, url: url.toString(), reason: 'bad_url', detail: 'The page redirects somewhere that can’t be checked.' }
        url = next
        continue
      }
      break
    }
  } catch (e) {
    const name = (e as Error)?.name
    return { ok: false, url: url.toString(), reason: name === 'TimeoutError' ? 'timeout' : 'error', detail: name === 'TimeoutError' ? 'The site took longer than 12 s to answer.' : 'The site could not be reached.' }
  }
  if (!res) return { ok: false, url: url.toString(), reason: 'error', detail: 'No response.' }
  if (res.status === 401 || res.status === 403 || res.status === 429)
    return { ok: false, url: url.toString(), reason: 'blocked', detail: `The site refused automated reading (HTTP ${res.status}). Check it in a browser.` }
  if (res.status === 404 || res.status === 410) return { ok: false, url: url.toString(), reason: 'not_found', detail: `The page doesn't exist (HTTP ${res.status}).` }
  if (!res.ok) return { ok: false, url: url.toString(), reason: 'error', detail: `The site answered HTTP ${res.status}.` }

  const type = (res.headers.get('content-type') || '').toLowerCase()
  const kind: Page['kind'] | null = type.includes('pdf') ? 'pdf' : type.includes('html') || type.includes('xml') ? 'html' : type.includes('text/plain') ? 'text' : null
  if (!kind) return { ok: false, url: url.toString(), reason: 'unsupported', detail: `Can't read this kind of file (${type || 'unknown type'}).` }

  const buf = await readCapped(res)
  if (!buf) return { ok: false, url: url.toString(), reason: 'too_big', detail: 'The file is larger than 8 MB.' }

  let text = ''
  let title = ''
  if (kind === 'text') {
    text = new TextDecoder().decode(buf)
  } else {
    const html = kind === 'html' ? new TextDecoder().decode(buf) : ''
    if (kind === 'html') title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim())
    try {
      const conv = (await ai.toMarkdown(
        { name: kind === 'pdf' ? 'source.pdf' : 'source.html', blob: new Blob([buf], { type: kind === 'pdf' ? 'application/pdf' : 'text/html' }) },
        { conversionOptions: { html: { hostname: url.origin } } } as any,
      )) as any
      const r = Array.isArray(conv) ? conv[0] : conv
      if (r?.format === 'error') throw new Error(r?.error || 'conversion failed')
      text = String(r?.data ?? '')
    } catch {
      if (kind === 'pdf') return { ok: false, url: url.toString(), reason: 'unsupported', detail: 'The PDF could not be converted to text.' }
      text = roughHtmlToText(html)
    }
  }
  text = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  if (text.length < 200) return { ok: false, url: url.toString(), reason: 'unsupported', detail: 'The page has almost no readable text (it may need JavaScript or a login).' }
  if (!title) title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? url.hostname
  return { ok: true, url: url.toString(), host: url.hostname.replace(/^www\./, ''), title: title.slice(0, 200), text, kind }
}

function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…' }
  return s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m }
    return named[e.toLowerCase()] ?? m
  })
}

/** Fallback if the converter fails: strip tags, keep links in markdown form. */
function roughHtmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, inner) => `[${inner.replace(/<[^>]+>/g, '')}](${href})`)
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
}
