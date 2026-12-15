"use strict";

const SAVED_KEY = "signalwork-saved-v2";
const PROFILE_KEY = "signalwork-profile-v2";
const DEFAULTS = {
  skills:
    "TypeScript, Node.js, Express, Python, FastAPI, PostgreSQL, MySQL, Git, Docker, Linux",
  workTypes: "all",
  distribution: "Independent delivery, GitHub, can ship and maintain APIs",
  minimum: 1000,
  years: 3,
};

const el = (selector) => document.querySelector(selector);
const results = el("#results");
const template = el("#result-template");
const dialog = el("#profile-dialog");

const state = {
  items: [],
  saved: load(SAVED_KEY, []),
  profile: { ...DEFAULTS, ...load(PROFILE_KEY, {}) },
  active: "all",
  query: "",
  sources: [],
  updatedAt: null,
};

/* -------------------------------------------------------------------------- */
/* storage                                                                    */
/* -------------------------------------------------------------------------- */

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function persist(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

/* -------------------------------------------------------------------------- */
/* search                                                                     */
/* -------------------------------------------------------------------------- */

async function search() {
  const params = new URLSearchParams({
    q: state.query,
    type: state.active,
    sort: el("#sort").value,
    minPay: String(state.profile.minimum || 0),
    skills: state.profile.skills,
    years: String(state.profile.years || 0),
    limit: "60",
  });

  setStatus("searching");
  try {
    const res = await fetch(`/api/search?${params}`);
    if (!res.ok) throw new Error(`Search failed (${res.status})`);
    const data = await res.json();

    state.items = data.items || [];
    state.sources = data.sources || [];
    state.updatedAt = data.updatedAt;

    renderFacets(data.facets || {});
    renderSources();
    renderSignal(data);

    el("#last-updated").textContent = `${data.available ?? state.items.length} matches · ${formatTime(data.updatedAt)}`;
    render();
  } catch (err) {
    results.innerHTML = `<div class="empty">${escapeHtml(err.message)}.<br />Start the server with <code>npm start</code>, then refresh this page.</div>`;
    el("#last-updated").textContent = "offline";
  }
}

function setStatus(text) {
  results.innerHTML = `<div class="empty">${escapeHtml(text)}…</div>`;
}

/* -------------------------------------------------------------------------- */
/* chrome                                                                     */
/* -------------------------------------------------------------------------- */

function renderFacets(facets) {
  document.querySelectorAll("[data-facet]").forEach((node) => {
    node.textContent = facets[node.dataset.facet] ?? 0;
  });
  const count = el("#result-count");
  if (count) count.textContent = facets.all ?? 0;
}

function renderSources() {
  const total = state.sources.length;
  const live = state.sources.filter((source) => source.ok && !source.skipped).length;

  el("#coverage-label").textContent = `${live}/${total} sources live`;
  el("#coverage-detail").textContent = state.sources
    .map((source) => `${source.name}${source.skipped ? " (needs key)" : source.ok ? "" : " (down)"}`)
    .join(" · ");

  const bars = el("#coverage-bars");
  bars.innerHTML = state.sources
    .slice(0, 10)
    .map(
      (source) =>
        `<span class="${source.ok && !source.skipped ? "" : "muted-dot"}" title="${escapeAttr(source.name)}: ${
          source.skipped ? "needs an API key" : source.ok ? `${source.count} items` : source.error
        }"></span>`
    )
    .join("");

  el("#source-links").innerHTML = state.sources
    .map(
      (source) =>
        `<span class="source-pill" title="${escapeAttr(source.error || `${source.ms}ms`)}">${escapeHtml(source.name)} ${
          source.skipped ? "needs key" : source.count
        }</span>`
    )
    .join("");

  renderSourceTable();
}

function renderSourceTable() {
  const table = el("#sources-table");
  if (!table) return;
  el("#sources-updated").textContent = formatTime(state.updatedAt);
  table.innerHTML = state.sources
    .map((source) => {
      const status = source.skipped ? "setup" : source.ok ? "ok" : "down";
      const glyph = source.skipped ? "·" : source.ok ? "✓" : "✕";
      const detail = source.skipped
        ? source.error
        : source.ok
          ? `${source.count} listings returned`
          : source.error;
      return `<article class="opportunity-card source-card">
        <div class="match ${status}"><strong>${glyph}</strong><small>${status.toUpperCase()}</small></div>
        <div class="opportunity-main">
          <h3>${escapeHtml(source.name)}</h3>
          <p class="description">${escapeHtml(detail)}</p>
        </div>
        <div class="opportunity-side"><strong class="pay">${source.count}</strong><small class="pay-label">items · ${source.ms ?? 0}ms</small></div>
      </article>`;
    })
    .join("");
}

function renderSignal(data) {
  const strong = state.items.filter((item) => item.match >= 75).length;
  const score = el("#signal-score");
  score.innerHTML = `${strong}<span>strong fits</span>`;
  el("#signal-copy").textContent = `${data.available ?? 0} in-domain leads across ${state.sources.filter((s) => s.ok).length} live sources, ranked for a ${state.profile.years}+ YOE backend dev.`;
}

/* -------------------------------------------------------------------------- */
/* results                                                                    */
/* -------------------------------------------------------------------------- */

function render() {
  const showingSaved = location.hash === "#saved";
  const showingSources = location.hash === "#sources";

  el("#sources-section").hidden = !showingSources;
  el("#results-section").hidden = showingSources;

  const list = showingSaved ? state.saved : state.items;
  results.innerHTML = "";
  el("#result-count").textContent = showingSaved ? list.length : el("#result-count").textContent;

  if (!list.length) {
    results.innerHTML = showingSaved
      ? '<div class="empty">Nothing saved yet. Star a listing to keep it here — saved items survive a restart.</div>'
      : '<div class="empty">No in-domain paid work matched that filter. Clear the search or switch type.</div>';
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of list) {
    fragment.appendChild(card(item));
  }
  results.appendChild(fragment);
}

function card(item) {
  const node = template.content.cloneNode(true);
  const key = item.id || item.title;

  node.querySelector(".match strong").textContent = item.match ?? "—";
  node.querySelector(".type-badge").textContent = item.type;
  node.querySelector(".freshness").textContent = item.fresh || freshness(item.epoch);

  const flag = node.querySelector(".status-flag");
  if (item.status === "verify") {
    flag.textContent = "verify before applying";
    flag.className = "status-flag warn";
  }

  node.querySelector("h3").textContent = item.title;
  node.querySelector(".org").textContent = `${item.org} · via ${item.source}`;
  node.querySelector(".description").textContent = item.desc || "No description supplied by the source.";

  const why = node.querySelector(".why");
  why.innerHTML = (item.why || [])
    .map((reason) => `<span>${escapeHtml(reason)}</span>`)
    .join("");

  node.querySelector(".pay").textContent = item.pay || "Not listed";
  node.querySelector(".pay-label").textContent = item.label || "";
  node.querySelector(".deadline").textContent = item.deadline || "";

  const link = node.querySelector(".apply-link");
  link.href = item.link || "#";
  link.addEventListener("click", (event) => {
    if (!item.link) event.preventDefault();
  });

  node.querySelector(".tags").innerHTML = (item.tags || [])
    .map((tag) => `<span>${escapeHtml(tag)}</span>`)
    .join("");

  const save = node.querySelector(".save-button");
  const isSaved = state.saved.some((entry) => (entry.id || entry.title) === key);
  save.textContent = isSaved ? "★ Saved" : "☆ Save";
  save.classList.toggle("saved", isSaved);
  save.addEventListener("click", () => toggleSave(item));

  return node;
}

function toggleSave(item) {
  const key = item.id || item.title;
  const exists = state.saved.some((entry) => (entry.id || entry.title) === key);
  state.saved = exists
    ? state.saved.filter((entry) => (entry.id || entry.title) !== key)
    : [item, ...state.saved];
  persist(SAVED_KEY, state.saved);
  el("#saved-count").textContent = state.saved.length;
  render();
}

/* -------------------------------------------------------------------------- */
/* formatting helpers                                                         */
/* -------------------------------------------------------------------------- */

function freshness(epoch) {
  if (!epoch) return "Listed";
  const days = Math.round((Date.now() / 1000 - epoch) / 86400);
  if (days <= 0) return "Posted today";
  if (days === 1) return "Posted yesterday";
  if (days < 7) return `Posted ${days}d ago`;
  if (days < 31) return `Posted ${Math.round(days / 7)}w ago`;
  return `Posted ${Math.round(days / 30)}mo ago`;
}

function formatTime(iso) {
  if (!iso) return "not yet refreshed";
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 1) return "updated just now";
  if (mins < 60) return `updated ${mins}m ago`;
  return `updated ${Math.round(mins / 60)}h ago`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const escapeAttr = escapeHtml;

/* -------------------------------------------------------------------------- */
/* navigation                                                                 */
/* -------------------------------------------------------------------------- */

function setNav() {
  const hash = location.hash || "#discover";
  document.querySelectorAll(".sidebar nav a").forEach((a) => {
    a.classList.toggle("active", a.getAttribute("href") === hash);
  });
  const titles = {
    "#saved": "Saved signals",
    "#sources": "Source health",
    "#profile": "Your signal profile",
  };
  el("#heading-title").textContent = titles[hash] || "Top signals for you";
}

/* -------------------------------------------------------------------------- */
/* wiring                                                                     */
/* -------------------------------------------------------------------------- */

function applyProfileToForm() {
  el("#skills").value = state.profile.skills;
  el("#years").value = state.profile.years;
  el("#work-types").value = state.profile.workTypes;
  el("#distribution").value = state.profile.distribution;
  el("#minimum").value = state.profile.minimum;
  if (!el("#search-input").value) el("#search-input").value = state.profile.skills;
}

document.querySelectorAll(".chip").forEach((button) => {
  button.addEventListener("click", () => {
    state.active = button.dataset.filter;
    document.querySelectorAll(".chip").forEach((chip) => chip.classList.toggle("selected", chip === button));
    search();
  });
});

el("#search-button").addEventListener("click", () => {
  state.query = el("#search-input").value.trim();
  search();
});

el("#search-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    state.query = event.currentTarget.value.trim();
    search();
  }
});

el("#sort").addEventListener("change", search);

document.querySelectorAll(".suggestions button").forEach((button) => {
  button.addEventListener("click", () => {
    state.query = button.textContent;
    el("#search-input").value = state.query;
    search();
  });
});

el("#refresh-button").addEventListener("click", async () => {
  const button = el("#refresh-button");
  button.disabled = true;
  button.textContent = "↻ Refreshing…";
  try {
    await fetch("/api/refresh", { method: "POST" });
    await search();
  } catch (err) {
    el("#last-updated").textContent = "refresh failed";
  } finally {
    button.disabled = false;
    button.textContent = "↻ Refresh";
  }
});

el("#edit-profile").addEventListener("click", () => dialog.showModal());
el("#avatar").addEventListener("click", () => dialog.showModal());

el("#profile-form").addEventListener("submit", (event) => {
  if (event.submitter?.id !== "save-profile") return;
  event.preventDefault();
  state.profile = {
    skills: el("#skills").value,
    years: Number(el("#years").value) || 0,
    workTypes: el("#work-types").value,
    distribution: el("#distribution").value,
    minimum: Number(el("#minimum").value) || 0,
  };
  persist(PROFILE_KEY, state.profile);

  state.query = "";
  el("#search-input").value = state.profile.skills;
  state.active = state.profile.workTypes;
  document.querySelectorAll(".chip").forEach((chip) =>
    chip.classList.toggle("selected", chip.dataset.filter === state.active)
  );
  dialog.close();
  search();
});

window.addEventListener("hashchange", () => {
  setNav();
  if (location.hash === "#profile") dialog.showModal();
  render();
});

/* -------------------------------------------------------------------------- */
/* boot                                                                       */
/* -------------------------------------------------------------------------- */

applyProfileToForm();
state.active = state.profile.workTypes || "all";
document.querySelectorAll(".chip").forEach((chip) =>
  chip.classList.toggle("selected", chip.dataset.filter === state.active)
);
el("#saved-count").textContent = state.saved.length;
setNav();
search();
