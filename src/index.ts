import { checkClaim } from './check'
import { validateUrl } from './fetchPage'

export interface Env {
  AI: Ai
  DB: D1Database
  RL: RateLimit
  ASSETS: Fetcher
  DAILY_CAP: string
}

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function check(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local'
  if (!(await env.RL.limit({ key: ip })).success) return json({ error: 'Slow down a little: max 10 checks a minute.' }, 429)

  let body: { claim?: string; url?: string; sid?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad JSON' }, 400) }
  const claim = String(body.claim ?? '').trim().slice(0, 600)
  const url = String(body.url ?? '').trim().slice(0, 2000)
  if (claim.length < 10) return json({ error: 'Write the claim you want to check (at least a few words).' }, 400)
  if (!validateUrl(url)) return json({ error: 'That link can’t be checked. Use a full public http(s) URL.' }, 400)

  const day = new Date().toISOString().slice(0, 10)
  const row = await env.DB.prepare('INSERT INTO daily (day, n) VALUES (?1, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 RETURNING n').bind(day).first<{ n: number }>()
  if ((row?.n ?? 0) > Number(env.DAILY_CAP || 1500)) return json({ error: "Today's free checking budget is used up. Back tomorrow (UTC)." }, 503)

  let result
  try {
    result = await checkClaim(env.AI, claim, url)
  } catch (e) {
    console.error('check_error', (e as Error)?.message)
    return json({ error: 'Something went wrong while checking. Try again in a moment.' }, 502)
  }
  const sid = await sha(`${String(body.sid ?? '')}|${ip}`)
  ctx.waitUntil(
    env.DB.prepare('INSERT INTO checks (ts, sid, host, verdict, hops, ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(Date.now(), sid, result.cited.host, result.verdict, result.original ? 1 : 0, result.ms).run().then(() => undefined),
  )
  return json(result)
}

async function stats(env: Env): Promise<Response> {
  const r = await env.DB.prepare('SELECT verdict, COUNT(*) AS n FROM checks GROUP BY verdict').all<{ verdict: string; n: number }>()
  const by = Object.fromEntries((r.results ?? []).map((x) => [x.verdict, x.n]))
  const total = Object.values(by).reduce((a, b) => a + (b as number), 0)
  return json({ total, by })
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname === '/api/check' && req.method === 'POST') return check(req, env, ctx)
    if (url.pathname === '/api/stats' && req.method === 'GET') return stats(env)
    if (url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404)
    return env.ASSETS.fetch(req)
  },
} satisfies ExportedHandler<Env>
