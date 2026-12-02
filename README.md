# Source Check

**Live: https://sourcecheck.abdullahmalik.work**

You asked an AI for a statistic and it gave you one, with a link. Does the page at that link actually say it?

Paste the claim and the link. Source Check opens the page, checks every number in the claim against the page **in code**, shows the exact sentence it relies on (one click opens the page scrolled to that sentence), and if the page credits someone else for the figure ("a PwC survey found…"), it follows that link and checks again.

## Why I built it

On 2 Dec 2026 I was handed an AI-written plan with 7 statistics, each with a source. I checked them by hand. 3 of the 7 didn't hold up: one page had every number but credited a report it never linked, one had the growth figure but said $188k where the claim said $172k, and one was a blog repeating a survey number whose original I couldn't reach. Two of the three "sources" were real, relevant pages that sounded right. That is the hard case: the link isn't fake, it just doesn't say what the AI says it says.

## Results

I ran the same 7 claims through Source Check and compared with my manual verdicts. Because I used those 7 while building, I also wrote 5 versions I never tuned on: true claims (A, E, G) with exactly one detail changed (a number, a year, or the named source). All 5 should fail.

| ID | Cited page | My manual check | Source Check | |
|---|---|---|---|---|
| A | dev.to | holds up | supported | ✓ |
| B | scaler.com | doesn't hold up | secondhand: credits Lightcast / Stanford AI Index, no link | ✓ |
| C | fortune.com | doesn't hold up | partly: page says $188k, not $172k | ✓ |
| D | upwork.com | couldn't read (403) | couldn't read | ✓ |
| E | codersera.com | holds up | supported | ✓ |
| F | dev.to | doesn't hold up | secondhand: credits PwC, the original returns 403 | ✓ |
| G | roberthalf.com | holds up | supported | ✓ |
| A-m | dev.to | 71% → 77% | partly | ✓ |
| E-m | codersera.com | 50,000 → 15,000 | not supported | ✓ |
| G-m1 | roberthalf.com | 163% → 136% | partly | ✓ |
| G-m2 | roberthalf.com | 2025/2024 → 2024/2023 | partly | ✓ |
| G-m3 | roberthalf.com | Robert Half → LinkedIn | partly | ✓ |

**12 of 12 agree** (any verdict other than "supported" counts as "doesn't hold up"). Raw output: [`results/eval-2026-12-02.json`](results/eval-2026-12-02.json). Run it yourself with `npm run eval`.

Honest caveats: 12 cases is a small test, not a benchmark. The 7 originals shaped the design, so only the 5 mutations are held out. Pages change, so a rerun next month may differ.

## How it works

```
claim + url
   │
   ▼
1. fetch          validate URL (no private IPs, no odd ports), follow ≤4 redirects, 12 s / 8 MB limits
   │              HTML or PDF → markdown with Workers AI toMarkdown()
   ▼
2. numbers        every number in the claim is looked up on the page (exact / within 2% / missing)
   │              ── in code, no model
   ▼
3. passages       the 8 sentences most likely to matter (number hits + IDF word overlap), each with context
   ▼
4. the model      Llama 3.3 70B reads the numbered passages and returns JSON:
   │              verdict, which passage ids support it, mismatches, who the page credits
   ▼
5. guard rails    a missing number can never be "supported"; "supported" with no passage ids becomes "partly"
   │              quotes are copied from the passages the model pointed at, never written by the model
   ▼
6. trail          if the page credits an outside source and links it, open that link and run 1–5 again (one hop)
```

The verdicts: **supported**, **partly**, **not supported**, **secondhand** (the page repeats someone else's figure and doesn't link it, or the original can't be read), **couldn't read**.

What it isn't: a truth machine. It checks whether a source *says* something, not whether the source is right. Sites that block automated readers (Upwork, PwC) need a human with a browser, and it says so instead of guessing.

## Stack

Cloudflare Workers (static assets + one API route), Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast` and `toMarkdown`), D1 for a daily cap and anonymous stats (hostname and verdict only), the Workers rate-limit binding. No framework on the front end.

```
src/
  index.ts      POST /api/check, GET /api/stats, rate limit + daily cap
  fetchPage.ts  safe fetch, redirects, PDF/HTML → text
  numbers.ts    number extraction and matching
  passages.ts   sentence scoring
  judge.ts      the one model call (JSON schema)
  check.ts      guard rails, quotes, trail following, final verdict
scripts/eval.mjs   the 12-case comparison above
```

## Run it

```bash
npm install
wrangler d1 create source-check        # put the id in wrangler.jsonc
wrangler d1 execute source-check --remote --file schema.sql
npm run dev                            # Workers AI runs remotely even in dev
npm run deploy
npm run eval -- http://localhost:8787  # or against the live site
```

See [DECISIONS.md](DECISIONS.md) for why it's built this way and the bugs the test set caught.

---

Built by [Abdullah Malik](https://abdullahmalik.work) · [LinkedIn](https://www.linkedin.com/in/abdullahmalik7) · MIT licence
