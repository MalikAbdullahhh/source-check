# Decisions

Notes on why Source Check works the way it does, including what broke along the way.

## The model points, code decides

The obvious version is "send the page and the claim to an LLM and ask if it's supported". I didn't do that, for two reasons:

1. **The most important check shouldn't depend on a model's reading.** "Is 136% on this page?" has an exact answer, and a page that says 163% is close enough to look right at a glance. So numbers are checked in plain code first. Every number in the claim is extracted (with currency, commas, %, k/m/bn handled) and looked up on the page as exact, close (within 2%, same unit), or missing. A missing number caps the verdict at "partly", or "not supported" if every number is missing, whatever the model says.
2. **A model asked to quote can write a quote instead of copying one.** So the model never writes the quote. It sees numbered passages and returns the *ids* of the ones that support the claim. The quote shown to the user is copied from the page by code. If the model says "supported" but points at nothing, the verdict drops to "partly".

The two halves cover each other. In the test set, changing 163% to 136% was caught by the number check; swapping "Robert Half" for "LinkedIn" left every number matching, and only the model caught it ("page says Robert Half, not LinkedIn"). The model is needed for everything that isn't a number: is "Andela's analysis" the same thing as "a report by Andela", does the period match, and who does the page credit for the figure.

## Passages, not the whole page

Pages run to tens of thousands of words. Sending all of it is slow, expensive and makes the model worse at finding the one sentence that matters. The page is split into sentences and scored (+4 for an exact number hit, +2.5 for a close one, plus IDF-weighted word overlap). The top 8 go to the model, each with the sentence before it for context.

## Following the trail

Many "sources" AI tools cite are blogs repeating a figure from a survey. The blog does say it, so a naive check passes. Source Check asks the model who the page credits. If that's someone other than the page's own publisher, it looks for a link to them and checks that page too, one hop only.

Rules that came out of testing:

- **Only follow a link that matches the credited name.** Early on it followed the first off-site link in the passage, which was once an unrelated article. A random outbound link proves nothing.
- **Only follow document-like links** (a path with depth, or a PDF). Homepages and search pages can't confirm a figure.
- **"Is this the page's own source?"** compares tokens of the credited name with the hostname ("Robert Half" on roberthalf.com counts as its own). Tokens shorter than 4 characters, pure numbers and generic words (survey, report, data…) are ignored. See the bug below.
- **If the original can't be read, don't hide a worse finding.** If the cited page was already only partly right, the answer stays "partly" rather than becoming "secondhand".

## Bugs the test set caught

- **"2026" matched the page title.** A credited source like "PwC 2026 AI Agent Survey" was judged to be the page's own because the token "2026" appeared in the page title. Fixed by dropping digit tokens and no longer comparing against the title at all.
- **Test data leaked into the prompt.** An early system prompt used examples taken from my own test claims. That makes the eval meaningless, so the examples were replaced with made-up ones ("Acme 2025 Workforce Survey").
- **The eval counted errors as agreement.** When I hit my own rate limit, an error response landed in the "doesn't hold up" bucket and counted as agreeing. Errors now count as disagreement and requests are paced 7 s apart.
- **Leading punctuation in mismatch strings** (", the page says…") from the model. Stripped in code.

## Safety of fetching arbitrary URLs

The Worker fetches whatever URL a stranger pastes, so: http(s) only, no IP literals, no localhost / .local / .internal, no credentials in the URL, default ports only, redirects followed manually (max 4) with every hop re-validated, a 12 s timeout and an 8 MB cap, and only HTML, PDF or plain text are processed. Requests are rate limited per IP and there's a global daily cap so a bad day can't run up the Workers AI bill.

## Limits

- Sites that block automated readers (Upwork, PwC in my tests) return 403. The tool says "couldn't read" and links the page for a human to check.
- One hop only. A blog citing a news story citing a survey stops at the news story.
- It checks whether a source says something, not whether the source is right.
- 12 test cases. Good enough to catch the bugs above, not enough to quote an accuracy figure.
