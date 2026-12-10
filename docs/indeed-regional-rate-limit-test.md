# Are www.indeed.com and ca.indeed.com rate-limited separately? (tested 2026-12-10)

Owner's belief: job sites' limits are per region, so www.indeed.com and ca.indeed.com (indeed.ca) could scrape at the same time.

**Result: not confirmed, and the evidence points the other way for Indeed.** The two sites share Indeed's Cloudflare bot-management state. So the app treats every Indeed country site as ONE scrape slot by default. A setting splits them if a later measurement shows they really are independent.

## Run 1 and run 2: automated page loads (inconclusive)
A script loaded 10 search-result pages per site at the app's Indeed pacing (1.5–3 s between pages) in three phases:
1. www.indeed.com alone
2. ca.indeed.com alone
3. both at once, in separate Chrome folders, from the same IP

| Phase | Pages | Cloudflare "Just a moment" (HTTP 403) | 429 | Job cards |
|---|---|---|---|---|
| Run 1 (fresh Chrome folders, system Chrome): www alone | 10 | 10 | 0 | 0 |
| Run 1: ca alone | 10 | 10 | 0 | 0 |
| Run 1: paired www / ca | 10 / 10 | 10 / 10 | 0 | 0 |
| Run 2 (copies of the app's warmed `browser-data-indeed`, the app's Chrome for Testing 1217 build and launch flags): www alone | 10 | 10 | 0 | 0 |
| Run 2: ca alone | 10 | 10 | 0 | 0 |
| Run 2: paired www / ca | 10 / 10 | 10 / 10 | 0 | 0 |

A single-page probe in run 2's setup stayed on the interactive Cloudflare check for 25 s and never cleared. Every page was blocked from the first request, alone or paired. That is a block on automated browsers, which the app already handles by handing the check to the person's own Chrome. It is not a rate limit, so these runs cannot tell whether the two sites share a rate budget.

## Run 3: where Indeed keeps its bot-check state (decisive)
These are the cookies in the app's own Indeed folder (`browser-data-indeed/Default/Cookies`), read from a copy:

| Cookie | Domain | Shared by www and ca? |
|---|---|---|
| `cf_clearance` (Cloudflare's "this browser passed the check") | `.indeed.com` | yes |
| `__cf_bm` (Cloudflare bot management) | `.indeed.com` | yes |
| `_cfuvid` (Cloudflare's visitor id, used by its rate-limiting rules) | `.indeed.com` | yes |
| `CTK`, `SURF` (Indeed's tracking and session keys) | `.indeed.com` | yes |
| `INDEED_CSRF_TOKEN` | `www.indeed.com`, `ca.indeed.com` | no, one per site |

`ca.indeed.com` and `www.indeed.com` are subdomains of one Cloudflare zone, `indeed.com`. They share the clearance, the bot score and the visitor id, and they come from the same IP. Cloudflare applies its rate-limiting and bot rules per zone. So a burst on one country site counts against, and can challenge, the other. Splitting them across two Chrome folders would also put one signed-in Indeed session live in two folders at once, which is the sign-out risk noted in `parallel-browser-scrape-design.md` (Decision 1).

Glassdoor is different on paper: `glassdoor.com` and `glassdoor.ca` are separate registrable domains, with separate cookies and separate Cloudflare zones. That did not make them independent, and it was not measured. From a Canadian connection a `www.glassdoor.com` search is redirected to `www.glassdoor.ca`. A .com walk and a .ca walk running at once would then both scrape `www.glassdoor.ca`. So Glassdoor also shares one slot and folder by default (owner decision 2026-12-10). ZipRecruiter and Google search one host for every country.

## What the app does
- Every Indeed country site uses the one slot `indeed@*` and the one Indeed folder. Two Coordinators' Indeed scrapes take turns, whatever their country.
- Glassdoor works the same way: `glassdoor@*` and the one Glassdoor folder, with each run's .com and .ca tasks walked as one. Setting `INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1` splits them, which is only sensible from a connection outside Canada.
- Setting `INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1` gives each Indeed country site its own slot and folder. Turn it on only after a live run shows no extra challenges or 429s when both run at once.

## How to measure it properly later
The automated loads above can't get past Cloudflare's check. A real measurement needs a run inside the app after a person clears each site's check:
1. Turn on the setting above.
2. Run two Coordinators, one US and one Canada, at the same time.
3. Compare each site's challenge and 429 counts per page (the bug report's scrape-pace lines) against the same Coordinators run one after the other.
