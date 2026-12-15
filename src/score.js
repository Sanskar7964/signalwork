"use strict";

const { clamp, daysSince, tokenize } = require("./util");
const {
  ALIASES,
  CORE_SKILLS,
  DEFAULT_PROFILE,
  DISTRIBUTABLE,
  GLOBAL_GEO,
  LEVEL_FIT,
  OUT_OF_REACH,
  RESTRICTED_GEO,
  ROLE_TERMS,
  STACK_TERMS,
  STRETCH,
} = require("./profile");

/** Roles that mention our stack but are not engineering work. */
const OFF_DOMAIN = [
  "sales",
  "account executive",
  "account manager",
  "recruiter",
  "talent acquisition",
  "customer success",
  "marketing manager",
  "video editor",
  "content writer",
  "copywriter",
  "graphic designer",
  "nurse",
  "teacher",
  "data entry",
  "procurement",
  "sourcing",
  "supply chain",
  "bookkeeper",
  "paralegal",
  "office manager",
  "virtual assistant",
  "translator",
  "customer support",
];

const INTERN = ["intern", "internship", "trainee"];

function escapeTerm(term) {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match a term on a word boundary so "api" does not match "capital". */
function matchTerm(hay, term) {
  if (!term) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeTerm(term)}([^a-z0-9]|$)`, "i").test(hay);
}

/** Match a profile skill against any of its accepted spellings. */
function matchSkill(hay, skill) {
  const variants = ALIASES[skill] || [skill];
  return variants.some((variant) => matchTerm(hay, variant));
}

function normalizeProfile(input = {}) {
  return {
    skills: String(input.skills || DEFAULT_PROFILE.skills),
    years: Number(input.years || DEFAULT_PROFILE.years) || 2,
    minimum: Number(input.minimum || 0) || 0,
    workTypes: String(input.workTypes || "all"),
  };
}

function skillList(skills) {
  const raw = String(skills || "")
    .toLowerCase()
    .split(/[,\n;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  // If the profile is written as prose, fall back to tokenising it.
  const terms = raw.length ? raw : tokenize(skills);
  return [...new Set(terms.filter((term) => term.length > 1))];
}

/**
 * Score one item 0–99 against the profile.
 * Returns null when the item is not plausibly in-domain.
 */
function scoreItem(raw, profile, queryTokens) {
  const hay = `${raw.haystack || ""} ${raw.title} ${raw.org} ${raw.desc} ${(raw.tags || []).join(" ")}`.toLowerCase();

  const isProgram = raw.type === "grant" || raw.type === "program";
  const isBounty = raw.type === "bounty";

  const skills = profile.skills ? skillList(profile.skills) : [];
  const matchedSkills = skills.filter((term) => matchSkill(hay, term));

  const genericHits = Object.keys(STACK_TERMS).filter((term) => matchTerm(hay, term));

  // ---- hard relevance gate -------------------------------------------------
  const titleHay = String(raw.title || "").toLowerCase();
  const isEngineeringRole = ROLE_TERMS.some((term) => hay.includes(term));
  const titleIsRole = ROLE_TERMS.some((term) => titleHay.includes(term));

  const offDomain = OFF_DOMAIN.find((term) => matchTerm(titleHay, term));
  if (!isProgram && offDomain) return null;

  // A "job" with a non-engineering title is almost always a mislabelled board
  // entry (procurement analyst, sourcing specialist) rather than real dev work.
  if (raw.type === "job" && !titleIsRole && !genericHits.length) return null;

  if (!isProgram && !isBounty && !matchedSkills.length && !genericHits.length && !isEngineeringRole) {
    return null;
  }

  // ---- optional free-text query -------------------------------------------
  if (queryTokens.length) {
    const hits = queryTokens.filter((token) => hay.includes(token)).length;
    if (!hits) return null;
  }

  let score = 22;
  const why = [];

  // ---- stack depth ---------------------------------------------------------
  score += Math.min(34, matchedSkills.length * 7);
  score += Math.min(10, genericHits.length * 2);
  if (matchedSkills.length) {
    why.push(matchedSkills.slice(0, 3).join(" + "));
  }
  if (!matchedSkills.length && !genericHits.length && !isProgram) score -= 10;

  // Matching only on git/docker/api is adjacent work, not this stack.
  const coreMatch = matchedSkills.some((term) => CORE_SKILLS.includes(term));
  if (!coreMatch && !isProgram && !isBounty) {
    score -= 8;
    if (matchedSkills.length) why.push("adjacent stack");
  }

  // ---- role shape ----------------------------------------------------------
  if (isEngineeringRole) score += 7;
  else if (raw.type === "job") score -= 7;

  // ---- can it be distributed / delivered independently ---------------------
  if (isProgram || isBounty || raw.type === "contract") {
    score += 8;
    if (isBounty) why.push("paid bounty");
    else if (isProgram) why.push("grant / program");
    else why.push("contract work");
  } else if (DISTRIBUTABLE.some((term) => hay.includes(term))) {
    score += 5;
    why.push("open to contract");
  }

  // ---- seniority fit -------------------------------------------------------
  const tooSenior = OUT_OF_REACH.find((term) => hay.includes(term));
  const stretch = STRETCH.find((term) => hay.includes(term));
  const levelFit =
    LEVEL_FIT.find((term) => hay.includes(term)) ||
    (raw.seniority && /mid|junior|intermediate/i.test(raw.seniority) ? raw.seniority : "");

  if (tooSenior) {
    score -= 16;
    why.push(`asks ${tooSenior}`);
  } else if (levelFit) {
    score += 9;
    why.push("mid-level friendly");
  } else if (stretch) {
    score -= 5;
    why.push("senior-leaning");
  }

  if (INTERN.some((term) => matchTerm(hay.slice(0, 160), term))) score -= 10;

  // ---- stated years of experience -----------------------------------------
  const statedYears = Number(
    (hay.match(/\b(\d{1,2})\s*\+?\s*(?:[-–]\s*\d{1,2}\s*\+?\s*)?years?\b/) || [])[1]
  );
  if (statedYears && profile.years) {
    if (statedYears > profile.years + 2) {
      score -= 12;
      why.push(`asks ${statedYears}+ yrs`);
    } else if (statedYears <= profile.years + 1) {
      score += 6;
      if (!why.includes("mid-level friendly")) why.push(`${statedYears}+ yrs fits`);
    }
  }

  // ---- money ---------------------------------------------------------------
  if (raw.payMin > 0) score += 5;

  // ---- freshness -----------------------------------------------------------
  const age = daysSince(raw.epoch);
  if (age !== null) {
    if (age <= 3) score += 9;
    else if (age <= 7) score += 6;
    else if (age <= 30) score += 2;
    else if (age > 120) score -= 5;
  }

  // ---- geography -----------------------------------------------------------
  const geoText = `${raw.region} ${hay}`.toLowerCase();
  const isGlobal = GLOBAL_GEO.some((term) => geoText.includes(term));
  const isRestricted = RESTRICTED_GEO.some((term) => geoText.includes(term));
  if (isGlobal && !isRestricted) {
    score += 5;
    why.push("remote-friendly");
  } else if (isRestricted && !isGlobal) {
    score -= 6;
    why.push("geo-restricted");
  }

  // ---- curated programs get a floor ---------------------------------------
  if (isProgram) score += 6;

  if (queryTokens.length) {
    const hits = queryTokens.filter((token) => hay.includes(token)).length;
    score += Math.min(15, hits * 5);
  }

  return {
    ...raw,
    match: Math.round(clamp(score, 12, 98)),
    why: why.slice(0, 3),
  };
}

/** Drop the same listing republished on several boards. */
function dedupe(items) {
  const byTitle = new Map();
  const byLink = new Set();
  const out = [];

  for (const entry of items) {
    const link = String(entry.link || "").replace(/[?#].*$/, "");
    if (link && byLink.has(link)) continue;

    const titleCompact = String(entry.title || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .slice(0, 70);
    const company = String(entry.org || "")
      .toLowerCase()
      .split(/[·|@]/)[0]
      .replace(/[^a-z0-9]+/g, "");

    const key = `${titleCompact}::${company}`;
    const existing = byTitle.get(key);

    // Keep the richer record (larger pay figure, or a bounty/program over a job).
    if (existing) {
      const rank = (row) => (row.type === "bounty" || row.type === "grant" ? 2 : 1) * 1000 + (row.payMin || 0);
      if (rank(entry) <= rank(existing)) continue;
    }

    byTitle.set(key, entry);
    if (link) byLink.add(link);
    out.push(entry);
  }
  return out;
}

function rankAndFilter(items, options = {}) {
  const profile = normalizeProfile(options);
  const type = options.type || "all";
  const sort = options.sort || "match";
  const minPay = Number(options.minPay) || 0;
  const queryTokens = tokenize(options.query || "");

  const scored = [];
  for (const entry of items) {
    const scoredItem = scoreItem(entry, profile, queryTokens);
    if (!scoredItem) continue;
    if (type !== "all" && scoredItem.type !== type) continue;

    if (minPay > 0) {
      const isCashProgram = scoredItem.type === "grant" || scoredItem.type === "program" || scoredItem.type === "bounty";
      // Only drop listings that state a figure below the floor. Unknown pay is
      // kept, because "not listed" is not the same as "too low".
      if (!isCashProgram && scoredItem.payMin > 0 && scoredItem.payMin < minPay) continue;
    }
    scored.push(scoredItem);
  }

  const deduped = dedupe(scored);

  if (sort === "pay") {
    deduped.sort((a, b) => b.payMin - a.payMin || b.match - a.match);
  } else if (sort === "newest") {
    deduped.sort((a, b) => (b.epoch || 0) - (a.epoch || 0) || b.match - a.match);
  } else {
    deduped.sort((a, b) => b.match - a.match || (b.epoch || 0) - (a.epoch || 0));
  }

  const limit = Number(options.limit) > 0 ? Number(options.limit) : deduped.length;
  return deduped.slice(0, limit).map(({ haystack, ...rest }) => rest);
}

module.exports = { rankAndFilter, normalizeProfile, scoreItem };
