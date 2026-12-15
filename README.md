# Signalwork

A personal opportunity search for paid backend work: remote contract roles, paid
open-source bounties, and grants you can actually apply to. It pulls live listings
from 12 live sources (plus one optional aggregator), scores each one against your
stack and experience level, and explains why it matched.

Built for a backend developer with ~2–3 years of experience working in TypeScript,
Node/Express, Python/FastAPI, PostgreSQL/MySQL, Git, Docker and Linux.

## Quick start

```bash
npm install
npm start          # http://localhost:8787
```

Optional — raise the GitHub search rate limit (10 req/min unauthenticated):

```bash
GITHUB_TOKEN=ghp_... npm start
```

Optional — add Indeed/LinkedIn-style job coverage via Adzuna (free key):

```bash
ADZUNA_APP_ID=xxx ADZUNA_APP_KEY=yyy npm start
```

Without those variables the Adzuna source shows as `SETUP` in the Sources view
rather than failing.

Other scripts:

```bash
npm run dev        # restart on file change
npm test           # unit tests for parsing + ranking
```

## How it works

```
server.js            express app + HTTP routes
src/catalog.js       provider orchestration, in-memory cache, disk snapshot
src/sources.js       one adapter per source, normalised to a single shape
src/score.js         relevance gate + ranking + dedupe
src/profile.js       your stack vocabulary, seniority and geo signals
src/programs.js      hand-curated grants and programs
src/util.js          text, pay and date helpers
```

Every adapter returns the same object shape, so ranking and rendering never
special-case a source. A cold refresh takes a few seconds and is cached for 30
minutes; the result is also written to `data/catalog.json` so the UI still has
content after a restart or while a refresh is in flight.

### Sources

| Source | Kind | Notes |
| --- | --- | --- |
| Remote OK | job board | JSON API, filtered by stack tag |
| Remotive | job board | software-dev category + global feed |
| Arbeitnow | job board | 3 pages, remote-only |
| Jobicy | job board | software-development industry + backend/python tags |
| We Work Remotely | job board | RSS, two programming feeds |
| **Freelancer.com** | **freelance marketplace** | public API, no auth — bids, budgets, 6 currency normalised to USD |
| Hacker News | hiring thread | auto-discovers the newest "Who is hiring?" thread |
| Bounty Radar | bounties | aggregated OSS bounty feed |
| Opire | bounties | live escrow-style rewards API |
| GitHub | bounties | `label:bounty` issue search across 4 languages |
| Adzuna | aggregator | **optional** — needs a free API key, see below |
| Curated programs | grants | hand-maintained, see `src/programs.js` |

### Why not LinkedIn or Upwork?

They are the two hardest sources on the web and neither can be added the way the
others were. This is not an oversight:

- **Upwork** has a real API (`api.upwork.com/graphql`) but it returns
  `401 Authentication failed` without an approved OAuth application. You must
  register a developer app, get it approved, and complete the OAuth2 flow.
- **LinkedIn** has no public jobs API. Anonymous requests hit a `429` plus an
  obfuscated JS challenge, the logged-in HTML is an empty shell that loads jobs
  in the browser, and their terms prohibit scraping. The only reliable routes are
  an official Talent partner agreement or a paid scraping provider — both of
  which have their own cost and ToS risk.

**Freelancer.com is the substitute**, and it is a genuine Upwork-class marketplace
with a public read API: real budgets, bid counts, and per-currency exchange rates.
Competition is visible and brutal — projects routinely show 200+ bids — so the
app surfaces the bid count rather than hiding it.

If you want Upwork or LinkedIn specifically, the two clean paths are:

1. **Adzuna** (already wired up) — set `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` from
   [developer.adzuna.com](https://developer.adzuna.com/) and it pulls Indeed- and
   LinkedIn-style postings from 20+ country feeds. Free tier is generous.
2. **Upwork** — add an adapter to `src/sources.js` once you have an approved app;
   the query shape is GraphQL `marketplaceJobPostings`. Gate it on an env var the
   same way Adzuna is gated, so it stays invisible until configured.

### Sources that were evaluated and rejected

- **Himalayas** — ignores every filter parameter, serves 20 items per page from a
  125k feed, and a 200-item sample returned exactly **one** relevant backend role
  (the rest was healthcare, energy and HR). Not worth ten requests per refresh.
- **Working Nomads** — 38 live jobs, of which most were Lemon.io/Proxify recruiter
  ads rather than direct employers.
- **Jobspresso** — feed returned zero items.
- **Remotive** is kept but is thin: the software-dev feed often holds fewer than
  ten real engineering roles, the rest being sales and support.

### Ranking

A listing is dropped outright when it is clearly off-domain (a "Procurement
Specialist" that happens to mention Python), then scored on:

- **stack depth** — your skills, with aliases so Node ↔ Node.js and Postgres ↔
  PostgreSQL count once, plus a penalty when only incidental skills like `git`
  match;
- **role shape** — backend/platform/full-stack language in the title;
- **distributability** — contract, bounty or grant work scores above plain
  employment;
- **seniority** — 7+/8+/10+ years, staff/principal and engineering-manager roles
  are penalised; stated years near your own experience score well;
- **pay** — a stated figure helps, but "not listed" is not treated as "too low";
- **freshness** — newer listings rank higher, stale ones decay;
- **geography** — "remote / worldwide / India" helps, "US only / LATAM / onsite"
  hurts.

Each card shows the reasons it scored the way it did, so a high match is
explainable rather than mysterious.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/search` | `q`, `type`, `sort`, `minPay`, `skills`, `years`, `limit` |
| `GET /api/sources` | per-source health: ok, count, latency, error |
| `GET /api/health` | cache age, item count, live source count |
| `POST /api/refresh` | force a rebuild from every source |

## Trust and limitations

- **Bounties are the weakest category.** The paid-OSS-bounty market has largely
  collapsed; several platforms that still appear in listicles are dead or have
  pivoted. GitHub's `label:bounty` search returns volume but poor quality — many
  issues pay in tokens or credits, and the label is often self-applied. Treat
  bounties as a source of specific tasks, never as income you can plan on.
- **Curated programs are not an API.** They are the most likely thing to go
  stale, and each carries a `status` flag: `open` means recurring or rolling,
  `verify` means confirm the current cycle before investing time.
- **Pay figures are parsed, not verified.** We Work Remotely only reports a figure
  when the listing states a pay period, because scraped prose produces nonsense.
- **Scores are heuristics**, not a guarantee. Use the "why" chips to sanity-check
  them.
- `/api/refresh` is unauthenticated. This is a localhost tool; do not expose it
  publicly as-is.

## Extending

Add an adapter to `src/sources.js` that returns `item({ ... })`, then register it
in `PROVIDERS`. If the source reports seniority or country restrictions, pass
them through — the scorer uses both.
