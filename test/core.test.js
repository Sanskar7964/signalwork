"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parseHiringPost } = require("../src/sources");
const { parsePay, salaryText, strip } = require("../src/util");
const { rankAndFilter, scoreItem } = require("../src/score");

const PROFILE = {
  skills: "TypeScript, Node.js, Express, Python, FastAPI, PostgreSQL, MySQL, Git, Docker, Linux",
  years: 3,
  minimum: 0,
  workTypes: "all",
};

function listing(overrides = {}) {
  return {
    id: overrides.id || Math.random().toString(36),
    title: "Backend Engineer",
    org: "Acme · Remote",
    type: "job",
    pay: "Not listed",
    payMin: 0,
    label: "listed pay",
    deadline: "Open",
    tags: [],
    desc: "",
    link: "https://example.com",
    source: "Test",
    epoch: Math.floor(Date.now() / 1000),
    region: "Worldwide",
    haystack: "",
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Hacker News parsing                                                        */
/* -------------------------------------------------------------------------- */

test("parseHiringPost reads company then role", () => {
  const parsed = parseHiringPost("Acme Corp | Senior Backend Engineer | Remote | $120k", "alice");
  assert.equal(parsed.company, "Acme Corp");
  assert.equal(parsed.role, "Senior Backend Engineer");
});

test("parseHiringPost keeps the first role when several are bundled", () => {
  const parsed = parseHiringPost(
    "Serendy | Two roles: Senior Mobile Engineer (React Native/Expo) + Senior Backend Engineer (Supabase/Postgres) | REMOTE",
    "bob"
  );
  assert.equal(parsed.company, "Serendy");
  assert.equal(parsed.role, "Two roles: Senior Mobile Engineer (React Native/Expo)");
});

test("parseHiringPost does not use the company name as the title", () => {
  const parsed = parseHiringPost(
    "half radiation llc | offensive security / red team engineer (full-time or fractional) | REMOTE",
    "carol"
  );
  assert.equal(parsed.company, "half radiation llc");
  assert.match(parsed.role, /security/i);
  assert.notEqual(parsed.role, parsed.company);
});

test("parseHiringPost drops URLs before splitting", () => {
  const parsed = parseHiringPost(
    "Taskdesk | Software Engineer | REMOTE | https://github.com/taskdeskdev/taskdesk",
    "dave"
  );
  assert.equal(parsed.company, "Taskdesk");
  assert.equal(parsed.role, "Software Engineer");
});

/* -------------------------------------------------------------------------- */
/* text + pay helpers                                                         */
/* -------------------------------------------------------------------------- */

test("strip decodes entities and removes markup", () => {
  assert.equal(strip("<p>Node&#x2F;Express &amp; Postgres</p>"), "Node/Express & Postgres");
});

test("parsePay understands k-suffixed and hourly figures", () => {
  assert.equal(parsePay("$120k"), 120000);
  assert.equal(parsePay("£80k"), 80000);
  assert.equal(parsePay("$3.5k-$5k/month"), 3500);
  assert.equal(parsePay("no money here"), 0);
});

test("salaryText collapses an identical range", () => {
  assert.equal(salaryText(10000, 10000, "yr"), "$10,000/yr");
  assert.equal(salaryText(100, 200, "yr"), "$100–$200/yr");
  assert.equal(salaryText(0, 0, "yr"), "Not listed");
});

/* -------------------------------------------------------------------------- */
/* ranking                                                                    */
/* -------------------------------------------------------------------------- */

test("off-domain titles are rejected", () => {
  const scored = scoreItem(
    listing({
      title: "Procurement Specialist",
      desc: "Python reporting dashboards",
      haystack: "procurement specialist python",
    }),
    PROFILE,
    []
  );
  assert.equal(scored, null);
});

test("in-domain contract work outranks a 10+ year senior role", () => {
  const good = scoreItem(
    listing({
      type: "contract",
      title: "Backend Engineer",
      pay: "$60/hr",
      payMin: 120000,
      desc: "TypeScript, PostgreSQL and Docker. Part-time contract.",
      haystack: "typescript postgresql docker contract part-time",
    }),
    PROFILE,
    []
  );

  const bad = scoreItem(
    listing({
      title: "Principal Engineer",
      desc: "Requires 10+ years. TypeScript and PostgreSQL.",
      haystack: "principal engineer 10+ years typescript postgresql",
    }),
    PROFILE,
    []
  );

  assert.ok(good, "expected the contract role to be scored");
  assert.ok(bad, "expected the senior role to be scored");
  assert.ok(good.match > bad.match, `expected ${good.match} > ${bad.match}`);
});

test("adjacent-stack listings score lower than core-stack listings", () => {
  const core = scoreItem(
    listing({ title: "Node.js Developer", desc: "Node.js and MySQL", haystack: "node.js mysql" }),
    PROFILE,
    []
  );
  const adjacent = scoreItem(
    listing({ title: "C++ Code Reviewer", desc: "Uses git and docker", haystack: "c++ git docker" }),
    PROFILE,
    []
  );
  assert.ok(core.match > adjacent.match);
});

test("rankAndFilter dedupes the same role from two boards", () => {
  const a = listing({ id: "a", title: "Backend Engineer", org: "Acme · Remote OK", haystack: "typescript postgresql" });
  const b = listing({ id: "b", title: "Backend Engineer", org: "Acme · Remotive", haystack: "typescript postgresql" });
  const ranked = rankAndFilter([a, b], { type: "all", skills: PROFILE.skills, years: 3 });
  assert.equal(ranked.length, 1);
});

test("minPay filters only listings that state a figure", () => {
  const paid = listing({ id: "p", org: "Paid Co · Remote", link: "https://example.com/p", payMin: 5000, haystack: "typescript postgresql" });
  const unknown = listing({ id: "u", org: "Unknown Co · Remote", link: "https://example.com/u", payMin: 0, haystack: "typescript postgresql" });
  const lowball = listing({ id: "l", org: "Lowball Co · Remote", link: "https://example.com/l", payMin: 100, haystack: "typescript postgresql" });

  const ranked = rankAndFilter([paid, unknown, lowball], {
    type: "all",
    skills: PROFILE.skills,
    years: 3,
    minPay: 1000,
  });

  const ids = ranked.map((row) => row.id);
  assert.ok(ids.includes("p"));
  assert.ok(ids.includes("u"), "unknown pay should be kept");
  assert.ok(!ids.includes("l"), "a stated figure below the floor should be dropped");
});

test("the same URL from two boards is only counted once", () => {
  const a = listing({ id: "a", org: "Acme · Remote OK", link: "https://acme.dev/jobs/1" });
  const b = listing({ id: "b", org: "A different mirror", title: "Backend Engineer (Remote)", link: "https://acme.dev/jobs/1?ref=board" });
  const ranked = rankAndFilter([a, b], { type: "all", skills: PROFILE.skills });
  assert.equal(ranked.length, 1);
});

test("free-text queries must match", () => {
  const hit = listing({ title: "FastAPI Engineer", haystack: "fastapi postgres" });
  const miss = listing({ title: "Frontend Engineer", haystack: "react css" });
  const ranked = rankAndFilter([hit, miss], { type: "all", skills: PROFILE.skills, query: "fastapi" });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].title, "FastAPI Engineer");
});
