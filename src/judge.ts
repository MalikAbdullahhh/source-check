// The model's job is narrow: read numbered passages and point at the ones that support the claim.
// It never writes the quote itself, so it can't invent one.

import type { Passage } from './passages'

export const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'

export interface Judgement {
  verdict: 'supported' | 'partly' | 'not_supported'
  support_ids: number[]
  explanation: string
  mismatches: string[]
  credited_source: string | null // who the PAGE says the figure comes from, if not itself
}

const SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['supported', 'partly', 'not_supported'] },
    support_ids: { type: 'array', items: { type: 'integer' } },
    explanation: { type: 'string' },
    mismatches: { type: 'array', items: { type: 'string' } },
    credited_source: { type: ['string', 'null'] },
  },
  required: ['verdict', 'support_ids', 'explanation', 'mismatches', 'credited_source'],
}

const SYSTEM = `You check whether a web page supports a claim. You see the claim and numbered passages from the page.
Be strict:
- Every number, time period, place and named source in the claim must match the passages. A different number, period or source is a mismatch.
- "supported": the passages state the whole claim. "partly": some parts match and at least one part is missing or different. "not_supported": the passages don't state it.
- support_ids: the passage numbers that state the matching parts. Empty if none.
- mismatches: short plain phrases, e.g. "page says 45% for 2023, not 54% for 2024" or "the salary figure is not on this page". Empty if none.
- credited_source: if the page is REPORTING someone else's figure (e.g. "according to Gartner data", "a Deloitte survey found"), give that organisation or report's name, e.g. "Acme 2025 Workforce Survey". If the page's own authors did the analysis ("we analysed…", "our data shows"), it is null, even if they name where their raw data came from. If the claim itself names a source that the passages don't mention, that is a mismatch.
- explanation: one or two plain sentences for a non-expert.
Only use the passages. Do not use outside knowledge.`

export async function judge(ai: Ai, claim: string, pageTitle: string, host: string, passages: Passage[]): Promise<Judgement> {
  const body = passages.map((p) => `[${p.id}] ${p.text}`).join('\n\n')
  const user = `Claim: "${claim}"\n\nPage: ${pageTitle} (${host})\n\nPassages:\n${body || '(no relevant passages found)'}`
  const run = (withSchema: boolean) =>
    ai.run(MODEL as any, {
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
      max_tokens: 500,
      temperature: 0,
      ...(withSchema ? { response_format: { type: 'json_schema', json_schema: SCHEMA } } : {}),
    } as any)

  let res: any
  try { res = await run(true) } catch { res = await run(false) } // "JSON Mode couldn't be met" → plain run + parse
  const raw = res?.response
  let j: any = typeof raw === 'object' && raw ? raw : null
  if (!j) {
    const m = String(raw ?? '').match(/\{[\s\S]*\}/)
    try { j = m ? JSON.parse(m[0]) : null } catch { j = null }
  }
  if (!j) return { verdict: 'not_supported', support_ids: [], explanation: 'The checker could not read the model output.', mismatches: [], credited_source: null }
  const verdict = ['supported', 'partly', 'not_supported'].includes(j.verdict) ? j.verdict : 'not_supported'
  const ids = Array.isArray(j.support_ids) ? j.support_ids.map(Number).filter((n: number) => passages.some((p) => p.id === n)) : []
  return {
    verdict,
    support_ids: ids,
    explanation: String(j.explanation ?? '').slice(0, 400),
    mismatches: Array.isArray(j.mismatches) ? j.mismatches.map((m: unknown) => String(m).replace(/^[\s,;.\-]+/, '').trim()).filter(Boolean).slice(0, 5) : [],
    credited_source: j.credited_source ? String(j.credited_source).slice(0, 120) : null,
  }
}
