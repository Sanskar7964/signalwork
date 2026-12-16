"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const guard = require("../auth-guard.js");
const { readSupabaseConfig } = require("../src/config.js");

/* -------------------------------------------------------------------------- */
/* route parsing                                                              */
/* -------------------------------------------------------------------------- */

test("parseHash understands legacy sidebar hashes", () => {
  const route = guard.parseHash("#saved");
  assert.equal(route.name, "saved");
  assert.equal(route.known, true);
  assert.equal(route.canonical, "#saved");
});

test("parseHash defaults to discover", () => {
  assert.equal(guard.parseHash("").name, "discover");
  assert.equal(guard.parseHash("#nonsense").name, "discover");
  assert.equal(guard.parseHash("#nonsense").known, false);
});

test("parseHash round-trips encoded opportunity ids", () => {
  const route = guard.parseHash("#/opportunity/remoteok%2Fabc%3D");
  assert.equal(route.name, "opportunity");
  assert.equal(route.id, "remoteok/abc=");
  assert.equal(route.canonical, "#/opportunity/remoteok%2Fabc%3D");
});

test("parseHash reads the next parameter on auth routes", () => {
  const route = guard.parseHash("#/signin?next=%23%2Fopportunity%2Fabc");
  assert.equal(route.name, "signin");
  assert.equal(route.params.get("next"), "#/opportunity/abc");
});

/* -------------------------------------------------------------------------- */
/* open-redirect protection                                                   */
/* -------------------------------------------------------------------------- */

test("safeNext accepts internal app and opportunity routes", () => {
  assert.equal(guard.safeNext("#/opportunity/abc"), "#/opportunity/abc");
  assert.equal(guard.safeNext("#saved"), "#saved");
  assert.equal(guard.safeNext("#sources"), "#sources");
});

test("safeNext rejects external, auth, and malformed destinations", () => {
  for (const value of [
    "https://evil.example",
    "//evil.example",
    "javascript:alert(1)",
    "#/signin",
    "#/signup?next=%23saved",
    "#/opportunity/",
    "",
    null,
    undefined,
  ]) {
    assert.equal(guard.safeNext(value), null, `expected ${String(value)} to be rejected`);
  }
});

/* -------------------------------------------------------------------------- */
/* routing decisions                                                          */
/* -------------------------------------------------------------------------- */

test("anonymous visitors are redirected to sign in before an opportunity opens", () => {
  const decision = guard.decide({
    hash: "#/opportunity/abc",
    authenticated: false,
    configured: true,
  });
  assert.equal(decision.view, "redirect");
  assert.equal(decision.reason, "auth-required");
  assert.equal(decision.to, "#/signin?next=%23%2Fopportunity%2Fabc");
});

test("signed-in users reach the opportunity detail view", () => {
  const decision = guard.decide({
    hash: "#/opportunity/abc",
    authenticated: true,
    configured: true,
  });
  assert.equal(decision.view, "detail");
  assert.equal(decision.route.id, "abc");
});

test("configured auth routes render the auth view and keep the destination", () => {
  const decision = guard.decide({
    hash: "#/signup?next=%23%2Fopportunity%2Fabc",
    authenticated: false,
    configured: true,
  });
  assert.equal(decision.view, "auth");
  assert.equal(decision.mode, "signup");
  assert.equal(decision.next, "#/opportunity/abc");
  assert.equal(decision.notice, null);
});

test("an unconfigured server shows setup guidance instead of redirect looping", () => {
  const decision = guard.decide({
    hash: "#/opportunity/abc",
    authenticated: false,
    configured: false,
  });
  assert.equal(decision.view, "auth");
  assert.equal(decision.mode, "signin");
  assert.equal(decision.notice, "unconfigured");
  assert.equal(decision.next, "#/opportunity/abc");
});

test("signed-in users hitting sign-in are sent to the intended route", () => {
  const decision = guard.decide({
    hash: "#/signin?next=%23saved",
    authenticated: true,
    configured: true,
  });
  assert.equal(decision.view, "redirect");
  assert.equal(decision.to, "#saved");
});

test("signed-in users with no next parameter land on discover", () => {
  const decision = guard.decide({
    hash: "#/signin",
    authenticated: true,
    configured: true,
  });
  assert.equal(decision.to, "#discover");
});

test("anonymous browsing routes never require auth", () => {
  for (const hash of ["#discover", "#saved", "#sources", "#profile", ""]) {
    const decision = guard.decide({ hash, authenticated: false, configured: true });
    assert.equal(decision.view, "app", hash);
  }
});

test("sign-in and sign-up links preserve the destination", () => {
  assert.equal(
    guard.authHref("signup", "#/opportunity/abc"),
    "#/signup?next=%23%2Fopportunity%2Fabc"
  );
  assert.equal(
    guard.authHref("signin", "#/opportunity/abc"),
    "#/signin?next=%23%2Fopportunity%2Fabc"
  );
  assert.equal(guard.authHref("signin", "https://evil.example"), "#/signin");
});

/* -------------------------------------------------------------------------- */
/* row mapping                                                                */
/* -------------------------------------------------------------------------- */

test("profileRow clamps values and normalises work types", () => {
  const row = guard.profileRow(
    { id: "user-1", email: "dev@example.com" },
    { skills: "Node", years: "99", workTypes: "nope", distribution: "x", minimum: -5 }
  );
  assert.equal(row.id, "user-1");
  assert.equal(row.years, 60);
  assert.equal(row.work_types, "all");
  assert.equal(row.minimum, 0);
});

test("savedRow and savedItem round-trip a listing", () => {
  const item = {
    id: "hn-123",
    title: "Backend Engineer",
    org: "Acme · Remote",
    type: "job",
    source: "Hacker News",
    link: "https://example.com/jobs/1",
    pay: "$120k",
    match: 81,
    desc: "Node and Postgres",
    tags: ["node"],
    why: ["stack match"],
  };
  const row = guard.savedRow("user-1", item);
  assert.equal(row.user_id, "user-1");
  assert.equal(row.opportunity_id, "hn-123");
  assert.equal(row.match, 81);
  assert.equal(row.type, "job");

  const restored = guard.savedItem(row);
  assert.equal(restored.id, "hn-123");
  assert.equal(restored.title, "Backend Engineer");
  assert.equal(restored.desc, "Node and Postgres");
  assert.equal(restored.match, 81);
});

test("savedItem tolerates a row without a payload", () => {
  const restored = guard.savedItem({
    opportunity_id: "x",
    title: "T",
    org: "O",
    type: "grant",
    source: "Curated",
    link: "https://example.com",
    pay: "Not listed",
    match: 40,
  });
  assert.equal(restored.id, "x");
  assert.equal(restored.type, "grant");
  assert.equal(restored.match, 40);
});

/* -------------------------------------------------------------------------- */
/* credentials                                                                */
/* -------------------------------------------------------------------------- */

test("emailProblem rejects obvious nonsense", () => {
  assert.equal(guard.emailProblem("dev@example.com"), null);
  assert.ok(guard.emailProblem(""));
  assert.ok(guard.emailProblem("not-an-email"));
  assert.ok(guard.emailProblem("a@b"));
});

test("passwordProblem enforces the Supabase 8-character floor", () => {
  assert.equal(guard.passwordProblem("longenough"), null);
  assert.ok(guard.passwordProblem("short"));
  assert.ok(guard.passwordProblem("x".repeat(201)));
});

/* -------------------------------------------------------------------------- */
/* server config                                                              */
/* -------------------------------------------------------------------------- */

test("readSupabaseConfig trims URLs and hides partial config", () => {
  const configured = readSupabaseConfig({
    SUPABASE_URL: "https://proj.supabase.co/",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "must-not-leak",
  });
  assert.equal(configured.configured, true);
  assert.equal(configured.supabaseUrl, "https://proj.supabase.co");
  assert.equal(configured.supabaseAnonKey, "anon-key");
  assert.equal("serviceRoleKey" in configured, false);

  const partial = readSupabaseConfig({ SUPABASE_URL: "https://proj.supabase.co" });
  assert.equal(partial.configured, false);
  assert.equal(partial.supabaseUrl, "");
  assert.equal(partial.supabaseAnonKey, "");
});

test("readSupabaseConfig strips pasted REST/auth API paths", () => {
  for (const raw of [
    "https://proj.supabase.co/rest/v1/",
    "https://proj.supabase.co/rest/v1",
    "https://proj.supabase.co/auth/v1/",
    "https://proj.supabase.co/auth/v1",
  ]) {
    const config = readSupabaseConfig({ SUPABASE_URL: raw, SUPABASE_ANON_KEY: "anon-key" });
    assert.equal(config.supabaseUrl, "https://proj.supabase.co", raw);
  }

  // A path prefix for self-hosted deployments is preserved.
  assert.equal(
    readSupabaseConfig({
      SUPABASE_URL: "https://example.com/supabase/rest/v1/",
      SUPABASE_ANON_KEY: "anon-key",
    }).supabaseUrl,
    "https://example.com/supabase"
  );
});
