// Find the few sentences on a long page that could support the claim, so the model reads
// 8 passages instead of 40,000 words. Numbers count far more than words.

import { claimNumbers, extractNumbers } from './numbers'

export interface Passage {
  id: number
  text: string // plain sentence(s), links removed
  links: { text: string; href: string }[]
}

const STOP = new Set('the a an and or of to in on for at by with from as is are was were be been that this these those it its their than more less about over under into per vs via between during while has have had not no yes will would can could found shows show says said according data report survey study new year years us'.split(' '))

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/s$/, ''))

const LINK_RE = /\[([^\]]{0,200})\]\((https?:\/\/[^)\s]+)\)/g

function splitSentences(text: string): string[] {
  const out: string[] = []
  for (const block of text.split(/\n+/)) {
    const b = block.replace(/^[#>*\-\s|]+/, '').trim()
    if (b.length < 25) continue
    // split on sentence ends, but not inside numbers like 1.5 or abbreviations like U.S.
    const parts = b.split(/(?<=[.!?]["”’)]?)\s+(?=[A-Z0-9"“(\[])/)
    for (const p of parts) if (p.trim().length >= 25) out.push(p.trim())
  }
  return out
}

export function findPassages(claim: string, pageText: string, k = 8): Passage[] {
  const sentences = splitSentences(pageText)
  if (!sentences.length) return []
  const cNums = claimNumbers(claim)
  const cWords = new Set(words(claim))
  // document frequency, so rare claim words ("forward-deployed") outweigh common ones ("engineer")
  const df = new Map<string, number>()
  for (const s of sentences) for (const w of new Set(words(s))) df.set(w, (df.get(w) ?? 0) + 1)

  const scored = sentences.map((s, i) => {
    const plain = s.replace(LINK_RE, '$1')
    const sNums = extractNumbers(plain)
    let score = 0
    for (const c of cNums) {
      if (sNums.some((n) => n.value === c.value && n.percent === c.percent)) score += 4
      else if (sNums.some((n) => n.percent === c.percent && c.value && Math.abs(n.value - c.value) / c.value <= 0.02)) score += 2.5
    }
    for (const w of new Set(words(plain))) if (cWords.has(w)) score += Math.log(1 + sentences.length / (df.get(w) ?? 1))
    return { i, score }
  })
  const top = scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, k).sort((a, b) => a.i - b.i)

  return top.map((t, n) => {
    // include the previous sentence: "That far outpaces the market…" needs what came before it
    const prev = t.i > 0 && !top.some((o) => o.i === t.i - 1) ? sentences[t.i - 1] : ''
    const raw = (prev ? prev + ' ' : '') + sentences[t.i]
    const links = [...raw.matchAll(LINK_RE)].map((m) => ({ text: m[1].trim(), href: m[2] }))
    return { id: n + 1, text: raw.replace(LINK_RE, '$1').replace(/[*_`]+/g, '').slice(0, 900), links }
  })
}
