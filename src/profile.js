"use strict";

/**
 * Default signal profile. Mirrors the editable fields in the UI so the server
 * can rank sensibly before the browser sends its saved profile.
 */
const DEFAULT_PROFILE = {
  skills:
    "TypeScript, Node.js, Express, Python, FastAPI, PostgreSQL, MySQL, Git, Docker, Linux",
  workTypes: "all",
  minimum: 1000,
  years: 2,
};

/**
 * Weighted stack vocabulary. Longer/more specific terms score higher so a
 * "FastAPI" hit beats a generic "api" hit.
 */
const STACK_TERMS = {
  typescript: 7,
  javascript: 4,
  "node.js": 6,
  nodejs: 6,
  node: 4,
  express: 6,
  fastapi: 7,
  nestjs: 6,
  python: 5,
  django: 4,
  flask: 4,
  postgresql: 7,
  postgres: 7,
  mysql: 6,
  sql: 3,
  redis: 4,
  prisma: 5,
  drizzle: 5,
  trpc: 5,
  graphql: 4,
  "rest api": 5,
  "restful": 4,
  api: 3,
  docker: 5,
  kubernetes: 3,
  linux: 4,
  backend: 5,
  "back-end": 5,
  "full-stack": 4,
  fullstack: 4,
  "server-side": 4,
  devops: 3,
  "ci/cd": 3,
  terraform: 2,
};

/**
 * Spellings that mean the same skill. Only the canonical (profile) term is
 * counted, so "Node" and "Node.js" do not double-score a listing.
 */
const ALIASES = {
  "node.js": ["node.js", "nodejs", "node"],
  node: ["node.js", "nodejs", "node"],
  postgresql: ["postgresql", "postgres", "psql"],
  postgres: ["postgresql", "postgres", "psql"],
  typescript: ["typescript", "ts"],
  javascript: ["javascript", "js"],
  express: ["express", "expressjs", "express.js"],
  fastapi: ["fastapi", "fast api"],
  mysql: ["mysql", "mariadb"],
  git: ["git", "github", "gitlab"],
  docker: ["docker", "containerised", "containerized"],
  linux: ["linux", "ubuntu", "debian", "unix"],
  "rest api": ["rest api", "restful"],
  api: ["api", "apis"],
};

/** Words that mean the role is doing the work this person actually does. */
const ROLE_TERMS = [
  "backend",
  "back-end",
  "back end",
  "full-stack",
  "full stack",
  "fullstack",
  "api engineer",
  "platform engineer",
  "software engineer",
  "software developer",
  "web developer",
  "server engineer",
  "devops",
  "infrastructure engineer",
  "node developer",
  "python developer",
  "typescript developer",
  "integrator",
];

/** Seniority signals that put a listing out of reach for a 2-YoE dev. */
const OUT_OF_REACH = [
  "10+ years",
  "8+ years",
  "7+ years",
  "staff engineer",
  "staff software",
  "principal engineer",
  "principal software",
  "engineering manager",
  "director of engineering",
  "head of engineering",
  "vp of engineering",
  "tech lead manager",
  "distinguished engineer",
];

/** Seniority signals that are still plausible but a stretch. */
const STRETCH = ["senior engineer", "senior software", "senior developer", "lead engineer"];

/** Phrases that indicate a good fit for this experience level. */
const LEVEL_FIT = [
  "2+ years",
  "2-4 years",
  "2–4 years",
  "mid-level",
  "mid level",
  "midlevel",
  "junior",
  "intermediate",
  "1-3 years",
  "1–3 years",
  "3+ years",
  "early career",
];

/** Work arrangements that are self-distributable rather than pure employment. */
const DISTRIBUTABLE = [
  "contract",
  "contractor",
  "freelance",
  "bounty",
  "grant",
  "part-time",
  "part time",
  "project-based",
  "project based",
  "independent",
  "consulting",
  "retainer",
  "fixed price",
  "statement of work",
];

/** Geographies that are realistically open to a globally-remote contractor. */
const GLOBAL_GEO = [
  "anywhere",
  "worldwide",
  "world wide",
  "global",
  "remote",
  "india",
  "asia",
  "emea",
  "apac",
  "utc+",
  "any timezone",
  "any time zone",
  "international",
  "work from anywhere",
];

/** Geographies that usually exclude non-residents. */
const RESTRICTED_GEO = [
  "us only",
  "usa only",
  "u.s. only",
  "united states only",
  "must be located in the us",
  "must reside in the us",
  "us-based only",
  "eu only",
  "europe only",
  "uk only",
  "canada only",
  "latam",
  "latin america",
  "americas only",
  "onsite",
  "on-site",
  "in-office",
  "hybrid",
  "visa sponsorship",
];

/**
 * The skills that actually define this profile. A listing that only mentions
 * git/docker/api in passing is adjacent work, not a stack match.
 */
const CORE_SKILLS = [
  "typescript",
  "javascript",
  "python",
  "node.js",
  "node",
  "express",
  "fastapi",
  "postgresql",
  "postgres",
  "mysql",
];

module.exports = {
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
};
