"use strict";

const fs = require("fs/promises");
const path = require("path");
const { PROVIDERS, latestHiringThread, programRows } = require("./sources");

const CACHE_MS = 30 * 60 * 1000;
const DATA_DIR = path.join(__dirname, "..", "data");
const SNAPSHOT = path.join(DATA_DIR, "catalog.json");

let memory = { at: 0, payload: null };
let inflight = null;

async function readSnapshot() {
  try {
    const raw = await fs.readFile(SNAPSHOT, "utf8");
    const payload = JSON.parse(raw);
    if (payload && Array.isArray(payload.items)) return payload;
  } catch {
    /* no snapshot yet */
  }
  return null;
}

async function writeSnapshot(payload) {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(SNAPSHOT, JSON.stringify(payload), "utf8");
  } catch (err) {
    console.warn("could not persist snapshot:", err.message);
  }
}

async function runProvider(provider) {
  // Keyed sources stay visible in the UI as "needs setup" rather than failing.
  if (typeof provider.enabled === "function" && !provider.enabled()) {
    return {
      status: {
        name: provider.name,
        ok: true,
        skipped: true,
        count: 0,
        ms: 0,
        error: provider.setupNote || "not configured",
      },
      rows: [],
    };
  }

  const startedAt = Date.now();
  try {
    const rows = await provider.fn();
    return {
      status: { name: provider.name, ok: true, count: rows.length, ms: Date.now() - startedAt },
      rows,
    };
  } catch (err) {
    return {
      status: {
        name: provider.name,
        ok: false,
        count: 0,
        ms: Date.now() - startedAt,
        error: err.message || "unknown error",
      },
      rows: [],
    };
  }
}

async function refresh() {
  const settled = await Promise.allSettled(PROVIDERS.map(runProvider));
  const items = [];
  const sources = [];

  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    items.push(...result.value.rows);
    sources.push(result.value.status);
  }

  const programs = programRows();
  items.push(...programs);
  sources.push({
    name: "Curated grants & programs",
    ok: true,
    count: programs.length,
    ms: 0,
    note: "hand-maintained seeds",
  });

  let thread = { title: "Ask HN: Who is hiring?" };
  try {
    thread = await latestHiringThread();
  } catch {
    /* optional */
  }

  const payload = {
    items,
    sources,
    thread: { id: thread.id, title: thread.title, at: thread.at },
    updatedAt: new Date().toISOString(),
  };

  memory = { at: Date.now(), payload };
  await writeSnapshot(payload);
  return payload;
}

/**
 * Returns the merged catalogue. Serves from memory, then from the last
 * on-disk snapshot while a refresh runs, so the UI is never empty.
 */
async function getCatalog({ force = false } = {}) {
  if (!force && memory.payload && Date.now() - memory.at < CACHE_MS) {
    return memory.payload;
  }

  if (!force) {
    const snapshot = await readSnapshot();
    if (snapshot) {
      memory = { at: Date.now(), payload: snapshot };
      return snapshot;
    }
  }

  if (inflight) return inflight;

  inflight = refresh().finally(() => {
    inflight = null;
  });
  return inflight;
}

function cacheAge() {
  return memory.at ? Date.now() - memory.at : null;
}

module.exports = { CACHE_MS, cacheAge, getCatalog, refresh };
