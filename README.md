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

Browsing works immediately. Accounts — and therefore opportunity-detail views —
need Supabase; see [Accounts](#accounts-supabase) below.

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
npm test           # unit tests for parsing, ranking, auth routing
```

## Accounts (Supabase)

The app stays browsable without an account. Opening an **opportunity detail**
requires a session: anonymous visitors are redirected to `#/signin` with the
intended opportunity kept as `next`, then returned there after signing in.
Sign-in and sign-up link to each other and preserve that destination.

### 1. Create the Supabase project

1. Create a project at [supabase.com](https://supabase.com).
2. Project Settings → API: copy the **Project URL** and the **anon public** key.
   Do **not** put the service-role key in this app — it never needs it.
3. Authentication → Providers → Email: enable it. For local development you can
   turn email confirmation off; with it on, a new user must click the emailed
   link before signing in.
4. Authentication → URL Configuration: set **Site URL** to your origin
   (`http://localhost:8787` locally) and add it to **Redirect URLs**.
5. SQL Editor → run [`supabase/schema.sql`](supabase/schema.sql). It is
   idempotent and creates the profile/saved tables, triggers, and RLS policies.

### 2. Configure and run

```bash
cp .env.example .env       # Windows: copy .env.example .env
# edit .env with SUPABASE_URL and SUPABASE_ANON_KEY
npm install
npm start
```

`.env` is gitignored. The server loads it with `dotenv` and exposes only the
public configuration at `GET /api/config`. The anon key is designed to be
public; Postgres RLS — not key secrecy — protects user rows.

### What is stored where

| Data | Storage |
| --- | --- |
| Email + password hash | `auth.users`, managed by Supabase Auth. The app never sees the password. |
| Sessions + refresh tokens | `auth.sessions` / `auth.refresh_tokens`, managed by Supabase Auth. The browser keeps its own session under `sb-<project-ref>-auth-token` in `localStorage`. |
| Signal profile | `public.profiles`, one row per user, owner-only RLS. |
| Saved opportunities | `public.saved_opportunities`, one row per user + listing, owner-only RLS. |

Access and refresh tokens are deliberately **not** copied into an application
table. They are short-lived credentials; duplicating them in a readable table
turns a contained leak into a permanent one. Supabase Auth already persists the
session and refresh-token records.

### Auth flow

```
#/opportunity/<id>  →  no session?  →  #/signin?next=%23%2Fopportunity%2F<id>
                                     →  sign in / sign up
                                     →  back to #/opportunity/<id>
```

- `auth-guard.js` is shared by the browser and the tests. It parses hashes,
  rejects external `next` targets, and decides between `app`, `auth`, `detail`,
  and `redirect`.
- Saved items and the signal profile write to localStorage first, then sync to
  Supabase when a session exists. Anonymous saves stay in the browser and are
  adopted by the first account that signs in; a different account on the same
  browser starts clean instead of inheriting the previous user's rows.
- If Supabase is not configured, the auth screen explains the missing setup
  instead of redirect-looping, and detail views stay locked.


## How it works

```
server.js            express app + HTTP routes
auth-guard.js        shared route/auth rules (browser + tests)
src/config.js        public Supabase config from environment
src/catalog.js       provider orchestration, in-memory cache, disk snapshot
src/sources.js       one adapter per source, normalised to a single shape
src/score.js         relevance gate + ranking + dedupe
src/profile.js       your stack vocabulary, seniority and geo signals
src/programs.js      hand-curated grants and programs
src/util.js          text, pay and date helpers
supabase/schema.sql  profiles, saved opportunities, triggers, RLS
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
| `GET /api/config` | public Supabase URL + anon key, or `{ configured: false }` |
| `GET /api/search` | `q`, `type`, `sort`, `minPay`, `skills`, `years`, `limit` |
| `GET /api/sources` | per-source health: ok, count, latency, error |
| `GET /api/health` | cache age, item count, live source count |
| `POST /api/refresh` | force a rebuild from every source |
| `GET /vendor/supabase.js` | self-hosted Supabase browser client (no CDN) |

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
- **Email/password only.** There is no password-reset screen yet; use the
  Supabase Auth dashboard (or add `resetPasswordForEmail`) until one is built.
- **Gating is at the UI and row level.** Search results and source links stay
  public so browsing works without an account; the opportunity detail route
  requires a session, and user rows are protected by RLS. If the listings
  themselves must be private, protect `/api/search` too.
- **Without Supabase env vars**, the app still browses, but detail views stay
  locked and the auth screen shows setup instructions instead of pretending to
  work.
- `/api/refresh` is unauthenticated. This is a localhost tool; do not expose it
  publicly as-is.

## Extending

Add an adapter to `src/sources.js` that returns `item({ ... })`, then register it
in `PROVIDERS`. If the source reports seniority or country restrictions, pass
them through — the scorer uses both.
