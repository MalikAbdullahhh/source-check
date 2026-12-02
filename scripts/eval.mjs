// The 7 sourced statistics an AI-written plan gave me on 2 Dec 2026, with the verdict I reached by
// checking each source by hand. Runs them through the live Source Check and compares.
// Usage: node scripts/eval.mjs [baseUrl]
import { writeFileSync, mkdirSync } from 'node:fs'
import net from 'node:net'
net.setDefaultAutoSelectFamilyAttemptTimeout(3000)

const BASE = process.argv[2] || 'https://sourcecheck.abdullahmalik.work'

// manual: ok = the claim stands as written; fail = it doesn't (wrong source, number not there, original doesn't say it); unread = couldn't be read
export const CASES = [
  { id: 'A', manual: 'ok', claim: 'An analysis of 3,449 active AI Engineer postings (May 2026) found Python in 71% and LLMs in 66%.', url: 'https://dev.to/gnana_6392e836fd500a957dc/ai-engineer-skills-companies-want-in-2026-3449-posting-analysis-5f9l' },
  { id: 'B', manual: 'fail', claim: "Lightcast data in Stanford's 2026 AI Index shows the agentic AI skill cluster grew more than 280% from 2024 to 2025, to about 90,000 US postings.", url: 'https://www.scaler.com/topics/agentic-ai-skill/' },
  { id: 'C', manual: 'fail', claim: 'Lightcast data reported by Fortune shows forward-deployed engineer postings up more than 1,000% (Jan–Aug 2026, year on year), while tech postings overall rose 13%. Indeed data put the average base salary at about $172k.', url: 'https://fortune.com/2026/09/03/forward-deployed-engineers-fast-growing-six-figure-silicon-valley-job-integrate-ai-with-customers-tech-careers-palantir/' },
  { id: 'D', manual: 'unread', claim: 'Upwork In-Demand Skills 2026: demand for skills that explicitly mention AI grew 109% year on year vs 23% for other skills.', url: 'https://upwork.com/research/in-demand-skills-2026' },
  { id: 'E', manual: 'ok', claim: "Andela's analysis of almost 50,000 postings describes the new 'LLM application engineer' as someone who handles LLM APIs plus harnesses, evals and guardrails.", url: 'https://codersera.com/blog/hire-llm-application-engineer-2026/' },
  { id: 'F', manual: 'fail', claim: "A PwC 2026 survey found 79% of organisations running agents in production can't trace agent failures systematically.", url: 'https://dev.to/gabrielanhaia/the-senior-ai-engineer-interview-question-nobodys-asking-yet-but-should-be-15bd' },
  { id: 'G', manual: 'ok', claim: 'Robert Half counted 49,200 US postings for AI, ML and data science roles in 2025, up 163% on 2024.', url: 'https://www.roberthalf.com/us/en/insights/landing-job/the-state-of-us-tech-hiring' },
  // Mutations: true claims (A, E, G) with ONE detail changed. Not used while tuning. All should fail.
  { id: 'A-m', manual: 'fail', claim: 'An analysis of 3,449 active AI Engineer postings (May 2026) found Python in 77% and LLMs in 66%.', url: 'https://dev.to/gnana_6392e836fd500a957dc/ai-engineer-skills-companies-want-in-2026-3449-posting-analysis-5f9l' },
  { id: 'E-m', manual: 'fail', claim: "Andela's analysis of almost 15,000 postings describes the new 'LLM application engineer' as someone who handles LLM APIs plus harnesses, evals and guardrails.", url: 'https://codersera.com/blog/hire-llm-application-engineer-2026/' },
  { id: 'G-m1', manual: 'fail', claim: 'Robert Half counted 49,200 US postings for AI, ML and data science roles in 2025, up 136% on 2024.', url: 'https://www.roberthalf.com/us/en/insights/landing-job/the-state-of-us-tech-hiring' },
  { id: 'G-m2', manual: 'fail', claim: 'Robert Half counted 49,200 US postings for AI, ML and data science roles in 2024, up 163% on 2023.', url: 'https://www.roberthalf.com/us/en/insights/landing-job/the-state-of-us-tech-hiring' },
  { id: 'G-m3', manual: 'fail', claim: 'LinkedIn counted 49,200 US postings for AI, ML and data science roles in 2025, up 163% on 2024.', url: 'https://www.roberthalf.com/us/en/insights/landing-job/the-state-of-us-tech-hiring' },
]

const bucket = (v) => (v === 'supported' ? 'ok' : v === 'unreachable' ? 'unread' : 'fail')
const rows = []
for (const c of CASES) {
  const t0 = Date.now()
  let r
  try {
    const res = await fetch(`${BASE}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ claim: c.claim, url: c.url, sid: 'eval' }), signal: AbortSignal.timeout(120000) })
    r = await res.json()
  } catch (e) { r = { error: String(e) } }
  const row = { id: c.id, manual: c.manual, claim: c.claim, url: c.url, verdict: r.verdict, agrees: !r.error && bucket(r.verdict) === c.manual, headline: r.headline, numbers: r.cited?.numbers, mismatches: r.cited?.mismatches, credited: r.cited?.credited_source, original: r.original ? { url: r.original.url, verdict: r.original.verdict, mismatches: r.original.mismatches } : null, quote: r.cited?.quotes?.[0]?.text?.slice(0, 200), ms: Date.now() - t0, error: r.error }
  rows.push(row)
  console.log(`${c.id}  manual=${c.manual.padEnd(6)} tool=${String(r.verdict).padEnd(13)} ${row.agrees ? 'AGREE' : 'DIFF '}  ${(row.ms / 1000).toFixed(1)}s  ${r.headline ?? r.error}`)
  for (const n of r.cited?.numbers ?? []) process.stdout.write(`      ${n.raw}:${n.match}${n.found ? '(' + n.found + ')' : ''}`)
  console.log()
  if (r.cited?.mismatches?.length) console.log('      mismatches:', r.cited.mismatches.join(' | '))
  if (r.original) console.log(`      original: ${r.original.url} → ${r.original.verdict} ${r.original.mismatches?.join(' | ') ?? ''}`)
  await new Promise((ok) => setTimeout(ok, Math.max(0, 7000 - (Date.now() - t0)))) // stay under 10/min
}
mkdirSync('results', { recursive: true })
const file = `results/eval-${new Date().toISOString().slice(0, 10)}.json`
writeFileSync(file, JSON.stringify({ base: BASE, at: new Date().toISOString(), agree: rows.filter((r) => r.agrees).length, total: rows.length, rows }, null, 2))
console.log(`\nagree ${rows.filter((r) => r.agrees).length}/${rows.length} → ${file}`)
