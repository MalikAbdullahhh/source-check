// The deterministic half of the checker: every number in the claim has to exist on the page.
// The model never decides this part.

export interface Num {
  raw: string
  value: number
  percent: boolean
  money: boolean
  index: number
}

const NUM_RE = /([$£€]\s?)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(\s?(?:%|percent\b|per cent\b)|\s?(?:k|K)\b|\s?(?:m|M|mn|million)\b|\s?(?:bn|b|B|billion)\b|\s?(?:thousand)\b)?/g

export function extractNumbers(text: string): Num[] {
  const out: Num[] = []
  for (const m of text.matchAll(NUM_RE)) {
    const [raw, cur, digits, suffixRaw] = m
    let value = Number(digits.replace(/,/g, ''))
    if (!Number.isFinite(value)) continue
    const suffix = (suffixRaw ?? '').trim().toLowerCase()
    const percent = suffix === '%' || suffix.startsWith('percent') || suffix.startsWith('per cent')
    if (suffix === 'k' || suffix === 'thousand') value *= 1e3
    else if (suffix === 'm' || suffix === 'mn' || suffix === 'million') value *= 1e6
    else if (suffix === 'bn' || suffix === 'b' || suffix === 'billion') value *= 1e9
    out.push({ raw: raw.trim(), value, percent, money: !!cur, index: m.index ?? 0 })
  }
  return out
}

/** Numbers worth checking in a claim: skip lone small ordinals like "1" or "2" that are usually list markers. */
export function claimNumbers(claim: string): Num[] {
  const seen = new Set<string>()
  return extractNumbers(claim).filter((n) => {
    if (!n.percent && !n.money && n.value < 10 && !/\./.test(n.raw)) return false
    const k = `${n.value}|${n.percent}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export type Match = 'exact' | 'close' | 'missing'
export interface NumberCheck {
  raw: string
  match: Match
  found?: string // how the page wrote it
}

/** Is a claim number on the page? "close" covers rounding: $172k vs $171,911, "about 90,000" vs 89,600. */
export function checkNumbers(claim: string, pageText: string): NumberCheck[] {
  const pageNums = extractNumbers(pageText)
  return claimNumbers(claim).map((c) => {
    const sameKind = pageNums.filter((p) => p.percent === c.percent || (!c.percent && !p.percent))
    const exact = sameKind.find((p) => p.value === c.value && p.percent === c.percent)
    if (exact) return { raw: c.raw, match: 'exact' as const, found: exact.raw }
    const close = sameKind.find((p) => p.percent === c.percent && c.value !== 0 && Math.abs(p.value - c.value) / Math.abs(c.value) <= 0.02)
    if (close) return { raw: c.raw, match: 'close' as const, found: close.raw }
    return { raw: c.raw, match: 'missing' as const }
  })
}
