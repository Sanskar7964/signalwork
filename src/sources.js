"use strict";

const {
  blob,
  formatCents,
  parsePay,
  salaryText,
  strip,
} = require("./util");
const { PROGRAMS } = require("./programs");

const UA = "signalwork-personal-search/0.3 (personal use)";

/** Fallback HN thread if discovery fails. Verified for December 2026. */
const HN_FALLBACK_STORY = "50716606";

const STACK_PROBE = [
  "typescript",
  "node",
  "node.js",
  "express",
  "python",
  "fastapi",
  "postgres",
  "mysql",
  "docker",
  "linux",
  "backend",
  "api",
];

const ROLE_RE =
  /(engineer|developer|dev\b|programmer|architect|scientist|designer|manager|analyst|consultant|founding|intern)/i;

/* -------------------------------------------------------------------------- */
/* helpers                                                                    */
/* -------------------------------------------------------------------------- */

async function request(url, { timeoutMs = 15000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": UA, Accept: "application/json", ...headers },
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function json(url, options) {
  const res = await request(url, options);
  if (!res.ok) throw new Error(`${new URL(url).host} → HTTP ${res.status}`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${new URL(url).host} → not JSON`);
  }
}

async function text(url, options) {
  const res = await request(url, { headers: { Accept: "text/xml, text/html" }, ...options });
  if (!res.ok) throw new Error(`${new URL(url).host} → HTTP ${res.status}`);
  return res.text();
}

/** True when the haystack mentions something in the day-to-day stack. */
function mentionsStack(value) {
  const hay = String(value || "").toLowerCase();
  return STACK_PROBE.some((term) => hay.includes(term));
}

function epochFrom(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return value > 1e12 ? Math.round(value / 1000) : value;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? Math.round(parsed / 1000) : 0;
}

/**
 * Only trust a figure when the listing states a pay period. Scraped prose
 * ("$425", "$190,800") is usually not a salary and poisons the pay filter.
 */
function explicitSalary(hay) {
  const match = String(hay || "").match(
    /[$€£]\s?[\d,.]+\s?[kK]?\s*(?:\/\s*(?:hr|hour|yr|year|mo|month)|\bper\s+(?:hour|year|month|week)|\s?k\b(?:\s*\/\s*(?:yr|year))?)/i
  );
  if (!match) return null;
  let value = parsePay(match[0]);
  if (!value) return null;
  if (/\/\s*(?:hr|hour)|\bper\s+hour/i.test(match[0])) value *= 2000; // crude annualisation
  return { text: match[0].replace(/\s+/g, " ").trim(), value };
}

/**
 * Single normalisation point. Every provider returns this shape so ranking,
 * filtering and rendering never have to special-case a source.
 */
function item(fields) {
  const payMin = Number(fields.payMin) || 0;
  return {
    id: fields.id,
    title: String(fields.title || "Untitled").replace(/\s+/g, " ").trim().slice(0, 180),
    org: String(fields.org || "Unknown").replace(/\s+/g, " ").trim().slice(0, 120),
    type: fields.type || "job",
    pay: fields.pay || (payMin ? `$${payMin.toLocaleString("en-US")}` : "Not listed"),
    payMin,
    payUnit: fields.payUnit || "year",
    label: fields.label || "listed pay",
    deadline: fields.deadline || "Open",
    tags: Array.isArray(fields.tags) ? [...new Set(fields.tags.filter(Boolean))].slice(0, 6) : [],
    desc: String(fields.desc || "").replace(/\s+/g, " ").trim().slice(0, 360),
    link: fields.link || "",
    source: fields.source,
    sourceKind: fields.sourceKind || "job-board",
    epoch: Number(fields.epoch) || 0,
    region: fields.region || "",
    seniority: fields.seniority || "",
    status: fields.status || "open",
    haystack: String(fields.haystack || fields.desc || "").slice(0, 4000),
  };
}

/* -------------------------------------------------------------------------- */
/* job boards                                                                 */
/* -------------------------------------------------------------------------- */

async function remoteOk() {
  const tags = ["typescript", "node", "python", "devops"];
  const rows = [];
  for (const tag of tags) {
    let data;
    try {
      data = await json(`https://remoteok.com/api?tag=${tag}`);
    } catch {
      continue;
    }
    if (!Array.isArray(data)) continue;
    for (const job of data.slice(1)) {
      if (!job || !job.position) continue;
      const hay = blob(job.position, job.company, job.tags, strip(job.description));
      if (!mentionsStack(hay)) continue;
      rows.push(
        item({
          id: `remoteok-${job.id}`,
          title: job.position,
          org: `${job.company || "Company"} · ${job.location || "Remote"}`,
          type: /\bcontract|freelance|part.?time\b/i.test(hay) ? "contract" : "job",
          pay: salaryText(job.salary_min, job.salary_max, "yr"),
          payMin: Number(job.salary_min) || 0,
          label: "listed salary",
          deadline: "Open listing",
          tags: (job.tags || []).slice(0, 6),
          desc: strip(job.description).slice(0, 360),
          link: job.url || job.apply_url,
          source: "Remote OK",
          epoch: Number(job.epoch) || 0,
          region: job.location || "Remote",
          haystack: hay,
        })
      );
    }
  }
  return rows;
}

async function remotive() {
  const urls = [
    "https://remotive.com/api/remote-jobs?category=software-dev&limit=100",
    "https://remotive.com/api/remote-jobs?limit=100",
  ];
  const seen = new Set();
  const rows = [];
  for (const url of urls) {
    let data;
    try {
      data = await json(url);
    } catch {
      continue;
    }
    for (const job of Array.isArray(data?.jobs) ? data.jobs : []) {
      if (!job?.id || seen.has(job.id)) continue;
      const hay = blob(job.title, job.company_name, job.tags, job.category, strip(job.description));
      if (!mentionsStack(hay)) continue;
      seen.add(job.id);
      const jobType = String(job.job_type || "").toLowerCase();
      rows.push(
        item({
          id: `remotive-${job.id}`,
          title: job.title,
          org: `${job.company_name} · ${job.candidate_required_location || "Remote"}`,
          type: /contract|freelance|part.?time/.test(jobType) ? "contract" : "job",
          pay: job.salary || "Not listed",
          payMin: parsePay(job.salary),
          label: jobType.includes("contract") ? "contract rate" : "listed pay",
          deadline: job.job_type ? job.job_type.replace(/_/g, " ") : "Open listing",
          tags: (job.tags || []).slice(0, 6),
          desc: strip(job.description).slice(0, 360),
          link: job.url,
          source: "Remotive",
          epoch: epochFrom(job.publication_date),
          region: job.candidate_required_location || "Remote",
          haystack: hay,
        })
      );
    }
  }
  return rows;
}

async function arbeitnow() {
  const rows = [];
  const seen = new Set();
  for (let page = 1; page <= 3; page += 1) {
    let data;
    try {
      data = await json(`https://www.arbeitnow.com/api/job-board-api?page=${page}`);
    } catch {
      break;
    }
    const jobs = Array.isArray(data?.data) ? data.data : [];
    if (!jobs.length) break;
    for (const job of jobs) {
      const hay = blob(job.title, job.company_name, job.tags, strip(job.description));
      if (!mentionsStack(hay)) continue;
      const isRemote = job.remote || /remote|anywhere|worldwide/i.test(job.location || "");
      if (!isRemote) continue;
      if (seen.has(job.slug)) continue;
      seen.add(job.slug);
      rows.push(
        item({
          id: `arbeitnow-${job.slug}`,
          title: job.title,
          org: `${job.company_name} · ${job.location || "Remote"}`,
          type: /contract|freelance|part.?time/i.test((job.job_types || []).join(" ")) ? "contract" : "job",
          pay: "Not listed",
          payMin: 0,
          label: "employer ATS",
          deadline: "Remote",
          tags: (job.tags || []).slice(0, 6),
          desc: strip(job.description).slice(0, 360),
          link: job.url,
          source: "Arbeitnow",
          epoch: epochFrom(job.created_at),
          region: job.location || "Remote",
          haystack: hay,
        })
      );
    }
  }
  return rows;
}

async function jobicy() {
  const rows = [];
  const seen = new Set();
  for (const url of [
    "https://jobicy.com/api/v2/remote-jobs?count=50&industry=software-development",
    "https://jobicy.com/api/v2/remote-jobs?count=50&tag=backend",
    "https://jobicy.com/api/v2/remote-jobs?count=50&tag=python",
  ]) {
    let data;
    try {
      data = await json(url);
    } catch {
      continue;
    }
    for (const job of Array.isArray(data?.jobs) ? data.jobs : []) {
      if (!job?.id || seen.has(job.id)) continue;
      const hay = blob(job.jobTitle, job.companyName, job.jobIndustry, job.jobLevel, strip(job.jobDescription));
      if (!mentionsStack(hay)) continue;
      seen.add(job.id);
      rows.push(
        item({
          id: `jobicy-${job.id}`,
          title: job.jobTitle,
          org: `${job.companyName} · ${job.jobGeo || "Remote"}`,
          type: /contract|part.?time|freelance/i.test((job.jobType || []).join(" ")) ? "contract" : "job",
          pay: salaryText(job.salaryMin, job.salaryMax, job.salaryPeriod === "hourly" ? "hr" : "yr"),
          payMin: Number(job.salaryMin) || 0,
          label: "listed salary",
          deadline: job.jobGeo || "Remote",
          tags: [...(job.jobType || []), job.jobLevel].filter(Boolean).slice(0, 6),
          desc: strip(job.jobDescription).slice(0, 360),
          link: job.url,
          source: "Jobicy",
          epoch: epochFrom(job.pubDate),
          region: job.jobGeo || "Remote",
          seniority: job.jobLevel || "",
          haystack: hay,
        })
      );
    }
  }
  return rows;
}

async function weWorkRemotely() {
  const feeds = [
    "https://weworkremotely.com/categories/remote-programming-jobs.rss",
    "https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss",
  ];
  const rows = [];
  const seen = new Set();
  for (const feed of feeds) {
    let xml;
    try {
      xml = await text(feed);
    } catch {
      continue;
    }
    const blocks = xml.split(/<item>/i).slice(1);
    for (const block of blocks) {
      const pick = (tag) => {
        const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
        return match ? strip(match[1].replace(/^<!\[CDATA\[|\]\]>$/g, "")) : "";
      };
      const rawTitle = pick("title");
      const description = pick("description");
      const hay = blob(rawTitle, description, pick("category"), pick("region"));
      if (!mentionsStack(hay) || seen.has(rawTitle)) continue;
      seen.add(rawTitle);
      const [company, role] = rawTitle.split(/\s*:\s*/);
      const salary = explicitSalary(hay);
      rows.push(
        item({
          id: `wwr-${rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80)}`,
          title: role && role.length > 3 ? role : rawTitle,
          org: `${company || "Company"} · ${pick("region") || "Remote"}`,
          type: /\bcontract|freelance|part.?time\b/i.test(hay) ? "contract" : "job",
          pay: salary ? salary.text : "Not listed",
          payMin: salary ? salary.value : 0,
          label: "from listing",
          deadline: pick("region") || "Remote",
          tags: [pick("category")].filter(Boolean),
          desc: description.slice(0, 360),
          link: pick("link"),
          source: "We Work Remotely",
          epoch: epochFrom(pick("pubDate")),
          region: pick("region") || "Remote",
          haystack: hay,
        })
      );
    }
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Hacker News "Who is hiring"                                                */
/* -------------------------------------------------------------------------- */

async function latestHiringThread() {
  try {
    const data = await json(
      "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=12"
    );
    const story = (data.hits || []).find((hit) => /who is hiring\?/i.test(hit.title || ""));
    if (story?.objectID) return { id: String(story.objectID), title: story.title, at: story.created_at };
  } catch {
    /* fall through to the pinned thread */
  }
  return { id: HN_FALLBACK_STORY, title: "Ask HN: Who is hiring?", at: "" };
}

/**
 * HN hiring comments are pipe-delimited: "Company | Role | Location | REMOTE".
 * The old code grabbed the first long segment, which is the company name — so
 * "half radiation llc" was showing up as a job title.
 */
function parseHiringPost(raw, author) {
  // URLs inside these posts wreck segment splitting, so drop them up front.
  const clean = strip(raw)
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const segments = clean
    .split(/\s*[|•]\s*|\s+[-–]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const roleish = (segment) =>
    Boolean(segment) && segment.length >= 6 && segment.length <= 78 && ROLE_RE.test(segment);

  let company = segments[0] || "";
  let role = "";

  // Some posts lead with the role, not the company.
  if (segments.length > 1 && roleish(segments[0]) && !roleish(segments[1])) {
    role = segments[0];
    company = segments[1];
  } else {
    role = segments.slice(1, 7).find(roleish) || "";
  }

  // "Two roles: Senior Mobile Engineer + Senior Backend Engineer" needs the
  // first concrete role, not the whole sentence.
  if (!role) {
    const candidate = segments
      .slice(1)
      .find(
        (segment) =>
          segment.length >= 8 &&
          segment.length <= 78 &&
          !/^(remote|onsite|on-site|hybrid|location|full[- ]time|part[- ]time|contract|intern)/i.test(segment)
      );
    role = candidate || segments[1] || clean.slice(0, 70);
  }

  // Keep the first concrete role when a post bundles several together.
  if (role.length > 72) role = role.split(/\s+\+\s+|\s*,\s*/)[0].trim();

  if (role.length > 80) role = `${role.slice(0, 77).trim()}…`;

  return {
    company: (company || "Hacker News").replace(/\s+/g, " ").slice(0, 60),
    role: (role || "Engineering role").replace(/\s+/g, " ").slice(0, 90),
    author,
  };
}

function isHiringPost(commentText) {
  const hay = String(commentText || "");
  if (hay.length < 180) return false;
  if (/seeking work|looking for work|for hire|willing to relocate and work|my resume/i.test(hay)) return false;
  if (/^location:\s/i.test(hay.trim())) return false;
  if (/who wants to be hired/i.test(hay)) return false;
  return true;
}

async function hackerNews() {
  const thread = await latestHiringThread();

  // Algolia paginates comments; fetch the first five pages concurrently. The
  // thread has a few thousand comments, so this is the slowest source and
  // serialising it added ~20s to every cold refresh.
  const pages = await Promise.allSettled(
    [0, 1, 2, 3, 4].map((page) =>
      json(`https://hn.algolia.com/api/v1/search?tags=comment,story_${thread.id}&hitsPerPage=100&page=${page}`)
    )
  );

  const hits = [];
  for (const page of pages) {
    if (page.status !== "fulfilled") continue;
    for (const hit of page.value?.hits || []) {
      if (Number(hit.parent_id) === Number(thread.id)) hits.push(hit);
    }
  }

  const rows = [];
  for (const hit of hits) {
    const raw = strip(hit.comment_text || "");
    if (!isHiringPost(raw) || !mentionsStack(raw)) continue;
    const { company, role, author } = parseHiringPost(raw, hit.author);
    const payMatch = raw.match(
      /\$[\d,]+(?:\s?[kK])?(?:\s*[-–]\s*\$?[\d,]+(?:\s?[kK])?)?(?:\s*(?:\/\s?(?:hr|hour)|\/hr))?/
    );
    rows.push(
      item({
        id: `hn-${hit.objectID}`,
        title: role,
        org: `${company} · HN @${author}`,
        type: /\bbounty\b/i.test(raw) && !/\bcontract\b/i.test(raw) ? "bounty" : /\b(contract|freelance|part.?time)\b/i.test(raw) ? "contract" : "job",
        pay: payMatch ? payMatch[0] : "See posting",
        payMin: parsePay(payMatch?.[0] || ""),
        label: "HN Who is hiring",
        deadline: thread.title?.replace(/^Ask HN:\s*/i, "") || "Latest thread",
        tags: [],
        desc: raw.slice(0, 360),
        link: `https://news.ycombinator.com/item?id=${hit.objectID}`,
        source: "Hacker News",
        epoch: Number(hit.created_at_i) || 0,
        region: raw.match(/\b(REMOTE|Remote|remote)\b/) ? "Remote" : "",
        haystack: raw,
      })
    );
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Paid open-source bounties                                                  */
/* -------------------------------------------------------------------------- */

async function bountyRadar() {
  const data = await json("https://muhib-karim.github.io/bounty-radar/bounties.json");
  const bounties = Array.isArray(data?.bounties) ? data.bounties : [];
  return bounties
    .filter((bounty) => mentionsStack(blob(bounty.title, bounty.org, bounty.repo)))
    .slice(0, 60)
    .map((bounty) =>
      item({
        id: `bountyradar-${bounty.org}-${bounty.repo}-${bounty.issue}`,
        title: bounty.title,
        org: `${bounty.org}/${bounty.repo} · ${bounty.source}`,
        type: "bounty",
        pay: bounty.amountUsd ? `$${Number(bounty.amountUsd).toLocaleString("en-US")}` : "Amount unverified",
        payMin: Number(bounty.amountUsd) || 0,
        payUnit: "one-time",
        label: bounty.escrow ? String(bounty.escrow).slice(0, 48) : "bounty",
        deadline: typeof bounty.ageDays === "number" ? `${bounty.ageDays}d old` : "Open issue",
        tags: [bounty.source, "Open source"].filter(Boolean),
        desc: `Live OSS bounty. Competing PRs: ${bounty.openCompetingPrs ?? "n/a"}. Verify escrow before investing time.`,
        link: bounty.url,
        source: "Bounty Radar",
        sourceKind: "bounty",
        epoch: epochFrom(bounty.last_seen || data.generatedAt),
        haystack: blob(bounty.title, bounty.org, bounty.repo, bounty.source),
      })
    );
}

async function opire() {
  const data = await json("https://api.opire.dev/rewards");
  if (!Array.isArray(data)) return [];
  return data
    .map((reward) => {
      const cents = Number(reward.pendingPrice?.value) || 0;
      const langs = Array.isArray(reward.programmingLanguages) ? reward.programmingLanguages : [];
      return item({
        id: `opire-${reward.id}`,
        title: reward.title,
        org: `${reward.organization?.name || "OSS"}/${reward.project?.name || "repo"} · Opire`,
        type: "bounty",
        pay: cents ? formatCents(cents) : "Pending funding",
        payMin: Math.round(cents / 100),
        payUnit: "one-time",
        label: "escrowed reward",
        deadline: `${(reward.claimerUsers || []).length} claimers`,
        tags: ["Opire", ...langs].slice(0, 6),
        desc: `Opire reward on ${reward.platform}. ${langs.length ? `Languages: ${langs.join(", ")}.` : ""} Check the issue thread before starting — rewards can be claimed by someone else.`,
        link: reward.url,
        source: "Opire",
        sourceKind: "bounty",
        epoch: epochFrom(reward.createdAt),
        haystack: blob(reward.title, langs, reward.project?.name, reward.organization?.name),
      });
    })
    .filter((row) => mentionsStack(blob(row.haystack, row.tags)));
}

/* -------------------------------------------------------------------------- */
/* freelance marketplaces                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Freelancer.com is the only Upwork-class marketplace with a public, unauthenticated
 * read API. Upwork's GraphQL endpoint requires an approved OAuth app (401 without
 * one) and LinkedIn blocks anonymous clients outright, so this is the realistic
 * substitute for that whole category.
 *
 * Budgets are quoted in the poster's own currency but the API supplies an
 * exchange rate, so everything is normalised to USD before scoring.
 */
const FREELANCER_QUERIES = ["typescript", "node", "python", "fastapi", "postgresql", "express"];

async function freelancerCom() {
  const rows = [];
  const seen = new Set();

  for (const query of FREELANCER_QUERIES) {
    let data;
    try {
      data = await json(
        `https://www.freelancer.com/api/projects/0.1/projects/active/?limit=50&query=${encodeURIComponent(query)}&job_details=true&sort=time_updated`
      );
    } catch {
      continue;
    }

    for (const project of data?.result?.projects || []) {
      if (!project?.id || seen.has(project.id)) continue;

      const skills = (project.jobs || []).map((job) => job.name).filter(Boolean);
      const hay = blob(project.title, project.preview_description, skills);
      if (!mentionsStack(hay)) continue;
      seen.add(project.id);

      const rate = Number(project.currency?.exchange_rate) || 1;
      const currency = project.currency?.code || "USD";
      const min = Number(project.budget?.minimum) || 0;
      const max = Number(project.budget?.maximum) || 0;
      const isHourly = project.type === "hourly";
      const bids = Number(project.bid_stats?.bid_count) || 0;

      const format = (value) => value.toLocaleString("en-US");
      const payText = isHourly
        ? `${currency} ${format(min)}–${format(max)}/hr`
        : min && max && min !== max
          ? `${currency} ${format(min)}–${format(max)} total`
          : `${currency} ${format(max || min)} total`;

      // Hourly work is annualised to a full-time month so it stays comparable
      // with salary figures elsewhere in the catalogue.
      const usdMax = Math.round((max || min) * rate);
      const payMin = isHourly ? usdMax * 160 : usdMax;

      rows.push(
        item({
          id: `freelancer-${project.id}`,
          title: project.title,
          org: `Freelancer.com · open project`,
          type: "contract",
          pay: payText,
          payMin,
          payUnit: isHourly ? "month" : "one-time",
          label: isHourly ? "hourly, you bid" : "fixed price, you bid",
          deadline: bids ? `${bids} competing bids` : "No bids yet",
          tags: skills.slice(0, 5),
          desc: project.preview_description || project.description || "",
          link: `https://www.freelancer.com/projects/${project.seo_url}`,
          source: "Freelancer.com",
          sourceKind: "freelance",
          epoch: Number(project.time_submitted) || 0,
          region: "Worldwide",
          haystack: hay,
        })
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  return rows;
}

const GITHUB_QUERIES = [
  "label:bounty state:open language:TypeScript",
  "label:bounty state:open language:Python",
  "label:bounty state:open language:JavaScript",
  "label:bounty state:open language:Go",
];

async function githubBounties() {
  const headers = { Accept: "application/vnd.github+json" };
  // Optional: a token lifts the 10 req/min unauthenticated search ceiling.
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const rows = [];
  const seen = new Set();
  for (const query of GITHUB_QUERIES) {
    const url = `https://api.github.com/search/issues?q=${encodeURIComponent(query)}&sort=created&order=desc&per_page=25`;
    let data;
    try {
      data = await json(url, { headers });
    } catch (err) {
      // Secondary rate limits are expected on the unauthenticated API.
      if (/HTTP 40[39]/.test(err.message)) break;
      continue;
    }
    for (const issue of Array.isArray(data?.items) ? data.items : []) {
      if (seen.has(issue.id)) continue;
      seen.add(issue.id);
      const repo = (issue.repository_url || "").split("/").slice(-2).join("/");
      rows.push(
        item({
          id: `github-${issue.id}`,
          title: issue.title,
          org: `${repo || "GitHub"} · bounty label`,
          type: "bounty",
          pay: "See issue",
          payMin: 0,
          payUnit: "one-time",
          label: "GitHub bounty tag",
          deadline: issue.comments ? `${issue.comments} comments` : "Open issue",
          tags: (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name)).slice(0, 5),
          desc: strip(issue.body || "No description provided.").slice(0, 360),
          link: issue.html_url,
          source: "GitHub",
          sourceKind: "bounty",
          epoch: epochFrom(issue.created_at),
          haystack: blob(issue.title, issue.body, repo),
        })
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* registry                                                                   */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* optional keyed sources                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Adzuna covers the "LinkedIn/Indeed" side of the market — millions of postings
 * including contract roles, with country feeds. It needs a free API key, so it
 * stays disabled until ADZUNA_APP_ID and ADZUNA_APP_KEY are set.
 * https://developer.adzuna.com/
 */
function adzunaConfigured() {
  return Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY);
}

async function adzuna() {
  const id = process.env.ADZUNA_APP_ID;
  const key = process.env.ADZUNA_APP_KEY;
  const countries = String(process.env.ADZUNA_COUNTRIES || "in,gb,us")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

  const rows = [];
  const seen = new Set();

  for (const country of countries) {
    const params = new URLSearchParams({
      app_id: id,
      app_key: key,
      results_per_page: "50",
      what_or: "typescript node fastapi postgresql express python",
      max_days_old: "30",
      "content-type": "application/json",
    });

    let data;
    try {
      data = await json(`https://api.adzuna.com/v1/api/jobs/${country}/search/1?${params}`);
    } catch {
      continue;
    }

    for (const job of Array.isArray(data?.results) ? data.results : []) {
      const url = job.redirect_url;
      if (!url || seen.has(url)) continue;
      const hay = blob(job.title, job.company?.display_name, job.description, job.category?.label);
      if (!mentionsStack(hay)) continue;
      seen.add(url);

      const isContract = /contract/i.test(`${job.contract_type} ${job.contract_time}`);
      rows.push(
        item({
          id: `adzuna-${country}-${Buffer.from(url).toString("base64").slice(-24)}`,
          title: job.title,
          org: `${job.company?.display_name || "Company"} · ${job.location?.display_name || country.toUpperCase()}`,
          type: isContract ? "contract" : "job",
          pay: salaryText(job.salary_min, job.salary_max, "yr"),
          payMin: Number(job.salary_min) || 0,
          label: "advertised salary",
          deadline: [job.contract_time?.replace(/_/g, " "), job.contract_type].filter(Boolean).join(" · ") || "Open",
          tags: [job.category?.label, country.toUpperCase()].filter(Boolean).slice(0, 4),
          desc: strip(job.description).slice(0, 360),
          link: url,
          source: "Adzuna",
          sourceKind: "aggregator",
          epoch: epochFrom(job.created),
          region: job.location?.display_name || country.toUpperCase(),
          haystack: hay,
        })
      );
    }
  }

  return rows;
}

const PROVIDERS = [
  { name: "Remote OK", fn: remoteOk },
  { name: "Remotive", fn: remotive },
  { name: "Arbeitnow", fn: arbeitnow },
  { name: "Jobicy", fn: jobicy },
  { name: "We Work Remotely", fn: weWorkRemotely },
  { name: "Freelancer.com", fn: freelancerCom },
  { name: "Hacker News", fn: hackerNews },
  { name: "Bounty Radar", fn: bountyRadar },
  { name: "Opire", fn: opire },
  { name: "GitHub", fn: githubBounties },
  {
    name: "Adzuna",
    fn: adzuna,
    enabled: adzunaConfigured,
    setupNote: "set ADZUNA_APP_ID and ADZUNA_APP_KEY for LinkedIn/Indeed-style coverage",
  },
];

function programRows() {
  const now = Math.floor(Date.now() / 1000);
  return PROGRAMS.map((program) =>
    item({
      ...program,
      epoch: now,
      payUnit: "one-time",
      haystack: blob(program.title, program.org, program.tags, program.desc, program.category),
    })
  );
}

module.exports = { PROVIDERS, latestHiringThread, parseHiringPost, programRows, item };
