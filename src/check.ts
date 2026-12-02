// One claim + one cited URL → a verdict a person can verify in one click.
// Code decides the guard rails; the model only reads and points.

import { fetchPage, type PageError } from './fetchPage'
import { checkNumbers, type NumberCheck } from './numbers'
import { findPassages } from './passages'
import { judge } from './judge'

export type Verdict = 'supported' | 'partly' | 'not_supported' | 'secondhand' | 'unreachable'

export interface Quote { text: string; link: string | null }

export interface PageResult {
  url: string
  host: string
  title: string
  verdict: Verdict
  numbers: NumberCheck[]
  quotes: Quote[]
  explanation: string
  mismatches: string[]
  credited_source: string | null
  credit_external: boolean
  unreachable?: { reason: PageError['reason']; detail: string }
}

export interface CheckResult {
  claim: string
  verdict: Verdict // the headline answer
  headline: string
  cited: PageResult
  original?: PageResult // the page the cited page credits, if we could follow it
  ms: number
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !['survey', 'report', 'data', 'index', 'analysis', 'study', 'research', 'institute', 'group'].includes(t))

/** Is the credited source just the page's own publisher? ("Robert Half" on roberthalf.com → yes) */
function isOwnSource(credited: string, host: string): boolean {
  const h = squash(host)
  if (h.includes(squash(credited))) return true
  return tokens(credited).some((t) => h.includes(t))
}

/** A link worth following is a document (article, report, PDF), not a homepage or a search/app page. */
function looksLikeDocument(href: string): boolean {
  try {
    const u = new URL(href)
    const parts = u.pathname.split('/').filter(Boolean)
    if (!parts.length) return false
    if (u.search && !/\.pdf$/i.test(u.pathname)) return false
    return parts.length >= 2 || /\.pdf$/i.test(u.pathname) || parts[0].length > 20
  } catch { return false }
}

/** Text fragment link: opens the page scrolled to the quote and highlights it (Chrome, Edge, Safari). */
function fragmentLink(url: string, text: string): string {
  const w = text.split(/\s+/).filter(Boolean)
  if (w.length < 4) return url
  const start = w.slice(0, 5).join(' ')
  const end = w.slice(-4).join(' ')
  const enc = (s: string) => encodeURIComponent(s).replace(/-/g, '%2D').replace(/,/g, '%2C')
  return `${url.split('#')[0]}#:~:text=${enc(start)},${enc(end)}`
}

async function checkPage(ai: Ai, claim: string, url: string): Promise<{ result: PageResult; followLinks: { text: string; href: string }[] }> {
  const page = await fetchPage(ai, url)
  if (!page.ok) {
    let host = url
    try { host = new URL(url).hostname.replace(/^www\./, '') } catch { /* keep raw */ }
    return {
      result: { url, host, title: '', verdict: 'unreachable', numbers: [], quotes: [], explanation: page.detail, mismatches: [], credited_source: null, credit_external: false, unreachable: { reason: page.reason, detail: page.detail } },
      followLinks: [],
    }
  }
  const plain = page.text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '')
  const numbers = checkNumbers(claim, plain)
  const passages = findPassages(claim, page.text)
  const j = await judge(ai, claim, page.title, page.host, passages)

  // Guard 1: a number that isn't on the page can't be "supported", whatever the model says.
  const missing = numbers.filter((n) => n.match === 'missing')
  let verdict: Verdict = j.verdict
  const mismatches = [...j.mismatches]
  if (missing.length && verdict === 'supported') verdict = missing.length === numbers.length ? 'not_supported' : 'partly'
  for (const n of missing) if (!mismatches.some((m) => m.includes(n.raw))) mismatches.push(`${n.raw} is not on this page`)
  // Guard 2: "supported" with nothing to point at isn't supported.
  if (verdict === 'supported' && !j.support_ids.length) verdict = 'partly'

  const support = passages.filter((p) => j.support_ids.includes(p.id))
  const quotes: Quote[] = support.slice(0, 3).map((p) => ({ text: p.text, link: page.kind === 'html' ? fragmentLink(page.url, p.text) : null }))
  const credit_external = !!j.credited_source && !isOwnSource(j.credited_source, page.host)

  // Links the page gives for its own source: prefer ones in the supporting passages, off-site, matching the credited name.
  let followLinks: { text: string; href: string }[] = []
  if (credit_external) {
    const pool = [...support, ...passages.filter((p) => !support.includes(p))].flatMap((p) => p.links)
    const offsite = pool.filter((l) => { try { return new URL(l.href).hostname.replace(/^www\./, '') !== page.host } catch { return false } })
    // only follow a link that is plausibly THE credited source; a random outbound link proves nothing
    followLinks = offsite.filter((l) => looksLikeDocument(l.href) && tokens(j.credited_source!).some((t) => squash(l.text + l.href).includes(t)))
  }

  return {
    result: { url: page.url, host: page.host, title: page.title, verdict, numbers, quotes, explanation: j.explanation, mismatches: mismatches.slice(0, 5), credited_source: j.credited_source, credit_external },
    followLinks,
  }
}

const HEADLINES: Record<Verdict, string> = {
  supported: 'The source says this.',
  partly: 'Only part of this is on the page.',
  not_supported: "The source doesn't say this.",
  secondhand: 'The page repeats it, but credits someone else and gives no link to check.',
  unreachable: "Couldn't read the source.",
}

export async function checkClaim(ai: Ai, claim: string, url: string): Promise<CheckResult> {
  const t0 = Date.now()
  const { result: cited, followLinks } = await checkPage(ai, claim, url)
  let original: PageResult | undefined
  let verdict = cited.verdict
  let headline = HEADLINES[verdict]

  if (cited.credit_external && (cited.verdict === 'supported' || cited.verdict === 'partly')) {
    if (followLinks.length) {
      // Follow the trail one hop: does the original say it too?
      original = (await checkPage(ai, claim, followLinks[0].href)).result
      if (original.verdict === 'unreachable') {
        // keep the more important finding: if the cited page is already only partly right, say that
        verdict = cited.verdict === 'partly' ? 'partly' : 'secondhand'
        headline = cited.verdict === 'partly'
          ? `Only part of this is on the page, and the original (${cited.credited_source}) couldn't be read.`
          : `The page credits ${cited.credited_source}, but the original couldn't be read.`
      } else {
        verdict = original.verdict === 'supported' && cited.verdict === 'supported' ? 'supported' : original.verdict === 'supported' ? 'partly' : original.verdict
        headline =
          original.verdict === 'supported'
            ? `Confirmed at the original: ${cited.credited_source}.`
            : `The page credits ${cited.credited_source}, but the original doesn't say it.`
      }
    } else if (cited.verdict === 'supported') {
      verdict = 'secondhand'
      headline = `The page repeats it, but credits ${cited.credited_source} and gives no link to check.`
    }
  }
  return { claim, verdict, headline, cited, original, ms: Date.now() - t0 }
}
