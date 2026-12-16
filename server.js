"use strict";

require("dotenv").config({ quiet: true });

const express = require("express");
const path = require("path");

const { getCatalog, refresh, cacheAge, CACHE_MS } = require("./src/catalog");
const { rankAndFilter } = require("./src/score");
const { DEFAULT_PROFILE } = require("./src/profile");
const { readSupabaseConfig } = require("./src/config");

const PORT = Number(process.env.PORT) || 8787;
const STATIC_FILES = ["index.html", "styles.css", "app.js", "auth-guard.js"];
const SUPABASE_CLIENT = path.join(
  __dirname,
  "node_modules",
  "@supabase",
  "supabase-js",
  "dist",
  "umd",
  "supabase.js"
);
const SUPABASE = readSupabaseConfig();

const app = express();
app.use(express.json({ limit: "32kb" }));

/* -------------------------------------------------------------------------- */
/* static frontend (explicit allow-list — never serve node_modules or src)    */
/* -------------------------------------------------------------------------- */

app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
for (const file of STATIC_FILES) {
  app.get(`/${file}`, (_req, res) => res.sendFile(path.join(__dirname, file)));
}

/**
 * The Supabase browser client is served from node_modules so the app works
 * offline and does not depend on a CDN at runtime.
 */
app.get("/vendor/supabase.js", (_req, res) => {
  res.sendFile(SUPABASE_CLIENT, (err) => {
    if (err && !res.headersSent) {
      res.status(404).json({ error: "supabase client not installed — run npm install" });
    }
  });
});

/**
 * Public browser configuration. The anon key is designed to be public; access
 * control lives in Postgres RLS policies, not in this key. The service-role key
 * is never read or returned.
 */
app.get("/api/config", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(SUPABASE);
});

/* -------------------------------------------------------------------------- */
/* api                                                                        */
/* -------------------------------------------------------------------------- */

app.get("/api/health", async (_req, res) => {
  const catalog = await getCatalog();
  const live = catalog.sources.filter((source) => source.ok && !source.skipped).length;
  res.json({
    ok: true,
    cacheAgeMs: cacheAge(),
    cacheTtlMs: CACHE_MS,
    items: catalog.items.length,
    sources: `${live}/${catalog.sources.length}`,
    setup: catalog.sources.filter((source) => source.skipped).map((source) => source.name),
    updatedAt: catalog.updatedAt,
  });
});

app.get("/api/sources", async (_req, res) => {
  const catalog = await getCatalog();
  res.json({
    updatedAt: catalog.updatedAt,
    cacheAgeMs: cacheAge(),
    thread: catalog.thread,
    sources: catalog.sources,
  });
});

app.get("/api/search", async (req, res) => {
  try {
    const catalog = await getCatalog();
    const options = {
      query: String(req.query.q || ""),
      type: String(req.query.type || "all"),
      sort: String(req.query.sort || "match"),
      minPay: Number(req.query.minPay || 0),
      skills: String(req.query.skills || DEFAULT_PROFILE.skills),
      years: Number(req.query.years || DEFAULT_PROFILE.years),
    };

    // Facet counts come from the unfiltered-by-type ranking so the chips stay
    // stable while the user switches between them.
    const all = rankAndFilter(catalog.items, { ...options, type: "all" });

    const facets = { all: all.length, job: 0, contract: 0, bounty: 0, grant: 0, program: 0 };
    for (const entry of all) {
      facets[entry.type] = (facets[entry.type] || 0) + 1;
    }

    const limit = Math.min(Number(req.query.limit) || 60, 200);
    const ranked = options.type === "all"
      ? all.slice(0, limit)
      : all.filter((entry) => entry.type === options.type).slice(0, limit);

    res.json({
      count: ranked.length,
      available: options.type === "all" ? all.length : facets[options.type] || 0,
      limit,
      facets,
      thread: catalog.thread,
      updatedAt: catalog.updatedAt,
      sources: catalog.sources,
      items: ranked,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || "search failed" });
  }
});

app.post("/api/refresh", async (_req, res) => {
  try {
    const payload = await refresh();
    res.json({ ok: true, items: payload.items.length, updatedAt: payload.updatedAt });
  } catch (err) {
    res.status(500).json({ error: err.message || "refresh failed" });
  }
});

app.use((_req, res) => res.status(404).json({ error: "not found" }));

app.listen(PORT, () => {
  console.log(`Signalwork running at http://localhost:${PORT}`);
  console.log(
    SUPABASE.configured
      ? "Supabase: configured (accounts enabled)"
      : "Supabase: not configured (browsing works; opportunity details stay locked)"
  );
  // Warm the cache in the background so the first search is instant.
  getCatalog().catch((err) => console.warn("warm-up failed:", err.message));
});
