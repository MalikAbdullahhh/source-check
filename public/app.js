// Source Check: front end. No framework, no build step.
const $ = (s) => document.querySelector(s)
const form = $('#form'), claimEl = $('#claim'), urlEl = $('#url'), go = $('#go'), out = $('#out')
const sid = localStorage.sc_sid || (localStorage.sc_sid = crypto.randomUUID())

const LABEL = { supported: 'supported', partly: 'partly', not_supported: 'not supported', secondhand: 'secondhand', unreachable: "couldn't read" }
const MANUAL = { ok: ['supported', 'holds up'], fail: ['not_supported', "doesn't hold up"], unread: ['unreachable', "couldn't read it"] }

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const pill = (v) => `<span class="pill v-${v}">${LABEL[v] ?? v}</span>`
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u } }

function numbersHtml(nums) {
  if (!nums?.length) return ''
  const chip = (n) => n.match === 'exact' ? `<span class="num exact">✓ ${esc(n.raw)}</span>`
    : n.match === 'close' ? `<span class="num close">≈ ${esc(n.raw)} <small>(page: ${esc(n.found)})</small></span>`
    : `<span class="num missing">✗ ${esc(n.raw)} not on page</span>`
  return `<div class="sec"><h4>NUMBERS, CHECKED IN CODE</h4><div class="nums">${nums.map(chip).join('')}</div></div>`
}
function quotesHtml(page) {
  if (!page.quotes?.length) return ''
  return `<div class="sec"><h4>WHAT THE PAGE ACTUALLY SAYS</h4>${page.quotes.map((q) => `<div class="quote">"${esc(q.text)}"${q.link ? `<br><a href="${esc(q.link)}" target="_blank" rel="noopener">open the page at this sentence ↗</a>` : ''}</div>`).join('')}</div>`
}
function mismatchHtml(page) {
  return page.mismatches?.length ? `<div class="sec"><h4>WHAT DOESN'T MATCH</h4><ul class="mis">${page.mismatches.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''
}

function render(r) {
  const c = r.cited
  let trail = ''
  if (c.credit_external) {
    trail = `<div class="sec"><h4>FOLLOWING THE TRAIL</h4><div class="trail">
      <div class="hop"><b>${esc(c.host)}</b> ${pill(c.verdict)} <span class="arrow">credits →</span> <b>${esc(c.credited_source)}</b></div>
      ${r.original ? `<div class="hop" style="margin-top:10px"><span class="arrow">opened</span> <a href="${esc(r.original.url)}" target="_blank" rel="noopener">${esc(r.original.url)}</a> ${pill(r.original.verdict)}</div>
        ${r.original.verdict === 'unreachable' ? `<p class="expl" style="margin-top:6px">${esc(r.original.explanation)}</p>` : numbersHtml(r.original.numbers) + quotesHtml(r.original) + mismatchHtml(r.original)}`
      : `<p class="expl" style="margin-top:8px">The page doesn't link to it, so there's nothing to check it against.</p>`}
    </div></div>`
  }
  out.className = 'card result'
  out.innerHTML = `
    <div class="verdict">${pill(r.verdict)}<span class="mono small muted">${esc(c.host)}</span></div>
    <div class="headline">${esc(r.headline)}</div>
    <p class="claim-echo">Claim: "${esc(r.claim)}"</p>
    ${c.verdict === 'unreachable' ? `<div class="sec"><p class="expl">${esc(c.explanation)}</p></div>` : `
    ${numbersHtml(c.numbers)}
    ${quotesHtml(c)}
    ${mismatchHtml(c)}
    ${c.explanation ? `<div class="sec"><h4>IN PLAIN WORDS</h4><p class="expl">${esc(c.explanation)}</p></div>` : ''}`}
    ${trail}
    <p class="meta">checked in ${(r.ms / 1000).toFixed(1)} s · page: <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.title || c.url)}</a></p>
    <button type="button" class="btn ghostbtn" id="share" style="margin-top:14px">Copy a link to this check</button>`
  $('#share').addEventListener('click', async (e) => {
    const link = `${location.origin}/?claim=${encodeURIComponent(r.claim)}&url=${encodeURIComponent(c.url)}`
    try { await navigator.clipboard.writeText(link); e.target.textContent = 'Link copied ✓' } catch { prompt('Copy this link:', link) }
  })
}

function loading() {
  out.className = 'card result'
  out.innerHTML = `<div class="loading">
    <div class="ln on">opening the page</div><div class="ln">checking every number in code</div>
    <div class="ln">finding the sentences that matter</div><div class="ln">asking the model which ones support it</div>
    <div class="ln">following the page's own source, if it has one</div></div>`
  const lines = [...out.querySelectorAll('.ln')]
  let i = 0
  return setInterval(() => { if (i < lines.length - 1) lines[++i].classList.add('on') }, 1400)
}

async function run() {
  const claim = claimEl.value.trim(), url = urlEl.value.trim()
  if (!claim || !url) return
  go.disabled = true
  const t = loading()
  if (window.innerWidth < 1000) out.scrollIntoView({ behavior: 'smooth', block: 'start' })
  try {
    const res = await fetch('/api/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ claim, url, sid }) })
    const data = await res.json().catch(() => ({ error: 'Unexpected response.' }))
    if (!res.ok) { out.innerHTML = `<p class="err">${esc(data.error || 'Error ' + res.status)}</p>`; return }
    render(data)
    loadCount()
  } catch { out.innerHTML = `<p class="err">Network error. Try again.</p>` }
  finally { clearInterval(t); go.disabled = false }
}
form.addEventListener('submit', (e) => { e.preventDefault(); run() })

// real examples + the test table
let CASES = []
function load(c, autorun = true) {
  claimEl.value = c.claim; urlEl.value = c.url
  if (autorun) { window.scrollTo({ top: form.getBoundingClientRect().top + scrollY - 80, behavior: 'smooth' }); run() }
}
async function loadEval() {
  try {
    const ev = await (await fetch('/eval.json')).json()
    CASES = ev.rows
    const real = CASES.filter((r) => !r.id.includes('-m'))
    $('#chips').innerHTML = real.map((r) => `<button type="button" class="chip" data-id="${r.id}">${r.id} · ${esc(hostOf(r.url))}</button>`).join('')
    document.querySelectorAll('#chips .chip').forEach((b) => b.addEventListener('click', () => load(CASES.find((c) => c.id === b.dataset.id))))
    const row = (r) => `<tr><td>${r.id}</td><td>${esc(r.claim.length > 120 ? r.claim.slice(0, 118) + '…' : r.claim)}<br><button class="try" data-id="${r.id}">run it live →</button></td><td class="host">${esc(hostOf(r.url))}</td><td>${pill(MANUAL[r.manual][0])}<br><span class="small muted">${MANUAL[r.manual][1]}</span></td><td>${pill(r.verdict)}<br><span class="small muted">${r.agrees ? '✓ agrees' : '✗ differs'}</span></td></tr>`
    const muts = CASES.filter((r) => r.id.includes('-m'))
    $('#evalTable tbody').innerHTML = real.map(row).join('') + `<tr class="sep"><td colspan="5">ONE DETAIL CHANGED · NOT USED WHILE BUILDING · ALL SHOULD FAIL</td></tr>` + muts.map(row).join('')
    document.querySelectorAll('#evalTable .try').forEach((b) => b.addEventListener('click', () => load(CASES.find((c) => c.id === b.dataset.id))))
    $('#evalNote').textContent = `agreed with my manual check on ${ev.agree} of ${ev.total} (run on ${ev.at.slice(0, 10)})`
  } catch { /* table is optional */ }
}
async function loadCount() {
  try { const s = await (await fetch('/api/stats')).json(); if (s.total) $('#count').textContent = `${s.total.toLocaleString()} claims checked so far` } catch {}
}

// how-to popup on first visit
const intro = $('#intro')
const openIntro = () => { intro.hidden = false; intro.querySelector('.modal').scrollTop = 0; $('#introGo').focus({ preventScroll: true }) }
const closeIntro = () => { intro.hidden = true; localStorage.sc_intro = '1' }
$('#helpBtn').addEventListener('click', openIntro)
$('#introGo').addEventListener('click', () => { closeIntro(); claimEl.focus() })
$('#introTry').addEventListener('click', () => { closeIntro(); const f = CASES.find((c) => c.id === 'F'); if (f) load(f) })
intro.addEventListener('click', (e) => { if (e.target === intro) closeIntro() })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !intro.hidden) closeIntro() })
// shared check links: /?claim=…&url=… fills the form and runs it
const qs = new URLSearchParams(location.search)
if (qs.get('claim') && qs.get('url')) { claimEl.value = qs.get('claim'); urlEl.value = qs.get('url'); run() }
else if (!localStorage.sc_intro) openIntro()

loadEval()
loadCount()
