"use strict";

const SAVED_KEY = "signalwork-saved-v2";
const PROFILE_KEY = "signalwork-profile-v2";
const OWNER_KEY = "signalwork-account-v1";
const DEFAULTS = {
  skills:
    "TypeScript, Node.js, Express, Python, FastAPI, PostgreSQL, MySQL, Git, Docker, Linux",
  workTypes: "all",
  distribution: "Independent delivery, GitHub, can ship and maintain APIs",
  minimum: 1000,
  years: 3,
};

const guard = window.SignalworkAuth;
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
  facets: {},
  lastListHash: "#discover",
  config: { configured: false, supabaseUrl: "", supabaseAnonKey: "" },
  supabase: null,
  session: null,
  user: null,
  userDataPromise: null,
  authMode: "signin",
  authNext: null,
  authBusy: false,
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
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`Could not persist ${key}:`, err.message);
  }
}

/* -------------------------------------------------------------------------- */
/* supabase auth                                                              */
/* -------------------------------------------------------------------------- */

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(script);
  });
}

function createSupabaseClient() {
  try {
    return window.supabase.createClient(
      state.config.supabaseUrl,
      state.config.supabaseAnonKey,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      }
    );
  } catch (err) {
    console.warn("Supabase client could not start:", err.message);
    setAccountHint("Supabase client could not start. Check SUPABASE_URL.");
    return null;
  }
}

async function initAuth() {
  try {
    const res = await fetch("/api/config", { cache: "no-store" });
    if (res.ok) state.config = { ...state.config, ...(await res.json()) };
  } catch (err) {
    console.warn("Supabase config unavailable:", err.message);
  }

  renderAccount();
  if (!state.config.configured) return;

  if (!window.supabase) {
    try {
      await loadScript("/vendor/supabase.js");
    } catch (err) {
      console.warn(err.message);
      setAccountHint("Supabase client failed to load.");
      return;
    }
  }
  if (!window.supabase) return;

  state.supabase = createSupabaseClient();
  if (!state.supabase) return;

  const { data, error } = await state.supabase.auth.getSession();
  if (error) console.warn("Could not read Supabase session:", error.message);
  applySession(data?.session || null);

  state.supabase.auth.onAuthStateChange((event, session) => {
    const previousUser = state.user?.id;
    applySession(session || null);

    if (event === "SIGNED_OUT") {
      renderRoute();
      return;
    }
    // Never await Supabase inside this callback: it holds the auth lock.
    if (session && session.user?.id !== previousUser) {
      setTimeout(() => {
        loadUserData()
          .catch((err) => console.warn("User data sync failed:", err.message))
          .finally(renderRoute);
      }, 0);
    }
  });

  // A returning session does not emit SIGNED_IN, so hydrate explicitly. Do not
  // block first paint on the user-data round trip.
  if (state.user) loadUserData().finally(renderRoute);
}

function applySession(session) {
  state.session = session || null;
  state.user = session?.user || null;
  if (!state.user) setAccountHint("");
  renderAccount();
}

function renderAccount() {
  const label = el("#account-label");
  const action = el("#account-action");
  const avatar = el("#avatar");
  if (!label || !action || !avatar) return;

  if (state.user) {
    label.textContent = state.user.email || "Signed in";
    action.textContent = "Sign out";
    action.href = "#";
    action.dataset.action = "signout";
    avatar.textContent = initials(state.user.email);
    avatar.title = "Signed in — edit your signal profile";
    return;
  }

  label.textContent = state.config.configured ? "Browsing as guest" : "Accounts not configured";
  action.textContent = state.config.configured ? "Sign in" : "Setup needed";
  action.href = state.config.configured
    ? guard.authHref("signin", currentRouteHash())
    : "#/signin";
  delete action.dataset.action;
  avatar.textContent = "SK";
  avatar.title = "Edit your signal profile";
}

function setAccountHint(message) {
  const hint = el("#account-hint");
  if (hint) hint.textContent = message || "";
}

function initials(email) {
  const base = String(email || "SK").split("@")[0];
  const parts = base.split(/[._-]+/).filter(Boolean);
  const value =
    parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : base.replace(/[^a-z0-9]/gi, "").slice(0, 2);
  return (value || "SK").toUpperCase();
}

async function signOut() {
  if (!state.supabase) return;
  try {
    await state.supabase.auth.signOut();
  } catch (err) {
    console.warn("Global sign out failed:", err.message);
    // If the auth server is unreachable, still drop the local session so the
    // UI does not silently stay signed in.
    try {
      await state.supabase.auth.signOut({ scope: "local" });
    } catch (localErr) {
      console.warn("Local sign out failed:", localErr.message);
    }
  }
  applySession(null);
  location.hash = "#discover";
  renderRoute();
}

async function submitAuth(event) {
  event.preventDefault();
  if (state.authBusy) return;

  const errorNode = el("#auth-error");
  const email = el("#auth-email").value.trim();
  const password = el("#auth-password").value;
  const problem = guard.emailProblem(email) || guard.passwordProblem(password);
  if (problem) {
    showAuthError(problem);
    return;
  }
  if (!state.supabase) {
    showAuthError("Supabase is not configured on this server. See README.md.");
    return;
  }

  state.authBusy = true;
  const submit = el("#auth-submit");
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = state.authMode === "signup" ? "Creating account…" : "Signing in…";
  errorNode.hidden = true;

  try {
    if (state.authMode === "signup") {
      const { data, error } = await state.supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: `${location.origin}${location.pathname}` },
      });
      if (error) throw error;
      if (!data.session) {
        errorNode.className = "auth-error ok";
        errorNode.textContent =
          "Account created. Check your email to confirm it, then sign in. Browsing stays available while you wait.";
        errorNode.hidden = false;
        return;
      }
      applySession(data.session);
    } else {
      const { data, error } = await state.supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      applySession(data.session);
    }

    await loadUserData();
    const next = guard.safeNext(state.authNext) || "#discover";
    state.authNext = null;
    location.replace(next);
    renderRoute();
  } catch (err) {
    errorNode.className = "auth-error";
    errorNode.textContent = friendlyAuthError(err);
    errorNode.hidden = false;
  } finally {
    state.authBusy = false;
    submit.disabled = !state.config.configured;
    submit.textContent = label;
  }
}

function showAuthError(message) {
  const errorNode = el("#auth-error");
  errorNode.className = "auth-error";
  errorNode.textContent = message;
  errorNode.hidden = false;
}

function friendlyAuthError(err) {
  const message = String(err?.message || err || "").toLowerCase();
  if (message.includes("invalid login credentials")) {
    return "Email or password is incorrect. If you just signed up, confirm your email first.";
  }
  if (message.includes("email not confirmed")) {
    return "Confirm your email address before signing in. Check your inbox for the Supabase link.";
  }
  if (message.includes("user already registered")) {
    return "That email already has an account. Sign in instead.";
  }
  if (message.includes("password")) {
    return "Supabase rejected that password. Use at least 8 characters.";
  }
  if (message.includes("rate limit") || message.includes("too many")) {
    return "Too many attempts. Wait a minute and try again.";
  }
  return err?.message || "Authentication failed. Try again.";
}

async function loadUserData() {
  if (!state.supabase || !state.user) return;
  if (state.userDataPromise) return state.userDataPromise;

  state.userDataPromise = (async () => {
    const user = state.user;
    adoptLocalData(user.id);
    const [profileRes, savedRes] = await Promise.all([
      state.supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      state.supabase
        .from("saved_opportunities")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false }),
    ]);
    if (profileRes.error) throw profileRes.error;
    if (savedRes.error) throw savedRes.error;

    const localCustomized = hasPersistedProfile();
    if (profileRes.data) {
      if (localCustomized && isPristineProfile(profileRes.data)) {
        // The signup trigger wrote defaults; keep the profile the user already
        // tuned in this browser and push it up.
        await saveProfileRemote();
      } else {
        state.profile = {
          skills: profileRes.data.skills || state.profile.skills,
          years: profileRes.data.years ?? state.profile.years,
          workTypes: profileRes.data.work_types || state.profile.workTypes,
          distribution: profileRes.data.distribution || state.profile.distribution,
          minimum: profileRes.data.minimum ?? state.profile.minimum,
        };
        persist(PROFILE_KEY, state.profile);
        applyProfileToForm();
      }
    } else {
      await saveProfileRemote();
    }

    const remote = (savedRes.data || []).map(guard.savedItem).filter(Boolean);
    const remoteKeys = new Set(remote.map((item) => item.id || item.title));
    const localOnly = state.saved.filter((item) => !remoteKeys.has(item.id || item.title));
    state.saved = mergeByKey(remote, state.saved);
    persist(SAVED_KEY, state.saved);
    el("#saved-count").textContent = state.saved.length;
    setAccountHint("");

    if (localOnly.length) {
      try {
        await uploadSaved(localOnly);
      } catch (err) {
        console.warn("Could not upload local saves:", err.message);
        setAccountHint("Some saved items are still local; Supabase sync failed.");
      }
    }
  })()
    .catch((err) => {
      console.warn("Could not load Supabase user data:", err.message);
      setAccountHint("Signed in, but user tables are missing. Run supabase/schema.sql.");
    })
    .finally(() => {
      state.userDataPromise = null;
    });

  return state.userDataPromise;
}

/**
 * Local saves belong to whichever account last used them. Anonymous saves are
 * adopted by the first account that signs in, but a different account on the
 * same browser must not inherit the previous user's rows.
 */
function adoptLocalData(userId) {
  let owner = null;
  try {
    owner = localStorage.getItem(OWNER_KEY);
  } catch {
    owner = null;
  }
  if (owner && owner !== userId) {
    state.saved = [];
    state.profile = { ...DEFAULTS };
    try {
      localStorage.removeItem(SAVED_KEY);
      localStorage.removeItem(PROFILE_KEY);
    } catch {
      /* storage unavailable: in-memory data was still cleared */
    }
  }
  try {
    localStorage.setItem(OWNER_KEY, userId);
  } catch {
    /* storage unavailable */
  }
}

function hasPersistedProfile() {
  try {
    return localStorage.getItem(PROFILE_KEY) !== null;
  } catch {
    return false;
  }
}

function isPristineProfile(row) {
  return (
    row.skills === DEFAULTS.skills &&
    Number(row.years) === DEFAULTS.years &&
    row.work_types === "all" &&
    row.distribution === DEFAULTS.distribution &&
    Number(row.minimum) === DEFAULTS.minimum
  );
}

async function uploadSaved(items) {
  if (!state.supabase || !state.user || !items.length) return;
  const rows = items.map((item) => guard.savedRow(state.user.id, item));
  const { error } = await state.supabase
    .from("saved_opportunities")
    .upsert(rows, { onConflict: "user_id,opportunity_id" });
  if (error) throw error;
}

async function saveProfileRemote() {
  if (!state.supabase || !state.user) return;
  try {
    const row = guard.profileRow(state.user, state.profile);
    const { error } = await state.supabase.from("profiles").upsert(row, { onConflict: "id" });
    if (error) throw error;
    setAccountHint("");
  } catch (err) {
    console.warn("Could not save profile:", err.message);
    setAccountHint("Profile saved locally; Supabase sync failed.");
  }
}

function mergeByKey(primary, secondary) {
  const seen = new Set();
  const merged = [];
  for (const item of [...primary, ...secondary]) {
    const key = item.id || item.title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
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
    renderRoute();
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
  state.facets = facets;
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
/* routing                                                                    */
/* -------------------------------------------------------------------------- */

function currentRouteHash() {
  const route = guard.parseHash(location.hash);
  if (route.name === "opportunity") return route.canonical;
  if (["saved", "sources", "profile"].includes(route.name)) return `#${route.name}`;
  return "#discover";
}

function renderRoute() {
  const decision = guard.decide({
    hash: location.hash,
    authenticated: Boolean(state.user),
    configured: Boolean(state.config.configured),
  });

  if (decision.view === "redirect") {
    location.replace(decision.to);
    return;
  }

  if (decision.view === "auth") {
    renderAuthView(decision);
    return;
  }

  el("#app-view").hidden = false;
  el("#auth-view").hidden = true;
  document.body.classList.remove("auth-mode");
  renderAccount();
  setNav();

  if (decision.view === "detail") {
    el("#discover-view").hidden = true;
    el("#detail-view").hidden = false;
    renderDetail(decision.route.id);
    return;
  }

  el("#discover-view").hidden = false;
  el("#detail-view").hidden = true;
  renderList(decision.route);
}

function renderList(route) {
  const showingSaved = route.name === "saved";
  const showingSources = route.name === "sources";

  el("#sources-section").hidden = !showingSources;
  el("#results-section").hidden = showingSources;

  if (!showingSources) {
    state.lastListHash = showingSaved ? "#saved" : "#discover";
  }

  const list = showingSaved ? state.saved : state.items;
  results.innerHTML = "";

  if (showingSources) {
    el("#result-count").textContent = state.facets.all ?? state.items.length;
    return;
  }

  el("#result-count").textContent = showingSaved
    ? String(list.length)
    : String(state.facets.all ?? state.items.length);

  if (!list.length) {
    results.innerHTML = showingSaved
      ? '<div class="empty">Nothing saved yet. Star a listing to keep it here — signed-in saves sync to Supabase, and anonymous saves stay in this browser.</div>'
      : '<div class="empty">No in-domain paid work matched that filter. Clear the search or switch type.</div>';
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of list) {
    fragment.appendChild(card(item));
  }
  results.appendChild(fragment);
}

function renderDetail(id) {
  const container = el("#detail-view");
  const item = findItem(id);
  const back = state.lastListHash || "#discover";

  if (!item) {
    container.innerHTML = `<div class="detail-card">
      <a class="detail-back" href="${escapeAttr(back)}">← Back to results</a>
      <p class="eyebrow">OPPORTUNITY</p>
      <h2>That opportunity is not in this result set.</h2>
      <p class="auth-copy">It may have rolled out of the cache, or the link is out of date. Run a fresh search, then open it again.</p>
      <div class="detail-actions"><a class="button-link primary" href="#discover">Search again</a></div>
    </div>`;
    return;
  }

  const why = (item.why || [])
    .map((reason) => `<span>${escapeHtml(reason)}</span>`)
    .join("");
  const tags = (item.tags || [])
    .map((tag) => `<span>${escapeHtml(tag)}</span>`)
    .join("");
  const key = item.id || item.title;
  const isSaved = state.saved.some((entry) => (entry.id || entry.title) === key);
  const verify = item.status === "verify"
    ? '<span class="status-flag warn">verify before applying</span>'
    : "";

  container.innerHTML = `<div class="detail-card">
    <a class="detail-back" href="${escapeAttr(back)}">← Back to results</a>
    <div class="detail-head">
      <div>
        <div class="title-row">
          <span class="type-badge">${escapeHtml(item.type)}</span>
          <span class="freshness">${escapeHtml(item.fresh || freshness(item.epoch))}</span>
          ${verify}
        </div>
        <h2>${escapeHtml(item.title)}</h2>
        <p class="org">${escapeHtml(item.org)} · via ${escapeHtml(item.source)}</p>
      </div>
      <div class="match"><strong>${escapeHtml(item.match ?? "—")}</strong><small>MATCH</small></div>
    </div>
    <p class="detail-description">${escapeHtml(item.desc || "No description supplied by the source.")}</p>
    ${why ? `<div class="why">${why}</div>` : ""}
    ${tags ? `<div class="tags">${tags}</div>` : ""}
    <div class="detail-meta">
      <div><small>PAY</small><strong>${escapeHtml(item.pay || "Not listed")}</strong><span>${escapeHtml(item.label || "")}</span></div>
      <div><small>DEADLINE</small><strong>${escapeHtml(item.deadline || "Not listed")}</strong></div>
      <div><small>SOURCE</small><strong>${escapeHtml(item.source || "Unknown")}</strong></div>
    </div>
    <div class="detail-actions">
      <a class="button-link primary detail-apply" href="${escapeAttr(item.link || "")}" target="_blank" rel="noreferrer noopener">Open original posting ↗</a>
      <button class="save-button detail-save ${isSaved ? "saved" : ""}">${isSaved ? "★ Saved" : "☆ Save"}</button>
    </div>
    <p class="detail-note">Signed-in view. Your saved opportunities and signal profile sync to your account; listings and scores still come from the live sources.</p>
  </div>`;

  const apply = container.querySelector(".detail-apply");
  if (!item.link) {
    apply.removeAttribute("href");
    apply.removeAttribute("target");
    apply.textContent = "No direct link supplied by the source";
    apply.setAttribute("aria-disabled", "true");
  }
  container.querySelector(".detail-save").addEventListener("click", () => toggleSave(item));
}

function findItem(id) {
  const key = String(id);
  return (
    [...state.items, ...state.saved].find((item) => String(item.id || item.title) === key) || null
  );
}

function setNav() {
  const route = guard.parseHash(location.hash);
  const activeName = route.name === "opportunity" ? "discover" : route.name;
  document.querySelectorAll(".sidebar nav a").forEach((a) => {
    a.classList.toggle("active", a.getAttribute("href") === `#${activeName}`);
  });
  const titles = {
    "#saved": "Saved signals",
    "#sources": "Source health",
    "#profile": "Your signal profile",
  };
  el("#heading-title").textContent = titles[`#${route.name}`] || "Top signals for you";
}

/* -------------------------------------------------------------------------- */
/* auth view                                                                  */
/* -------------------------------------------------------------------------- */

function renderAuthView(decision) {
  state.authMode = decision.mode;
  state.authNext = decision.next;
  el("#app-view").hidden = true;
  el("#auth-view").hidden = false;
  document.body.classList.add("auth-mode");

  const signup = decision.mode === "signup";
  el("#auth-eyebrow").textContent = signup ? "CREATE ACCOUNT" : "WELCOME BACK";
  el("#auth-title").textContent = signup
    ? "Create your Signalwork account"
    : "Sign in to Signalwork";
  el("#auth-copy").textContent = signup
    ? "An account keeps your signal profile and saved opportunities in sync. Browsing stays free — you only need to sign in to open an opportunity."
    : "Sign in to open opportunity details. Search, saved items, and source health stay available without an account.";
  el("#auth-submit").textContent = signup ? "Create account" : "Sign in";
  el("#auth-password").autocomplete = signup ? "new-password" : "current-password";
  el("#auth-switch").innerHTML = signup
    ? `Already have an account? <a href="${guard.authHref("signin", state.authNext)}">Sign in</a>`
    : `New here? <a href="${guard.authHref("signup", state.authNext)}">Create an account</a>`;
  el("#auth-note").textContent = signup
    ? "Use at least 8 characters. Supabase hashes and stores credentials; this app never sees your password."
    : "";

  const errorNode = el("#auth-error");
  errorNode.hidden = true;
  errorNode.textContent = "";
  errorNode.className = "auth-error";

  const notice = el("#auth-notice");
  if (decision.notice === "unconfigured") {
    notice.hidden = false;
    notice.innerHTML =
      "<strong>Supabase is not configured.</strong> Opportunity details stay locked until <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> are set in <code>.env</code> and <code>supabase/schema.sql</code> is applied. See <code>README.md</code>.";
  } else if (state.authNext) {
    notice.hidden = false;
    notice.textContent = "Sign in to continue to the opportunity you picked.";
  } else {
    notice.hidden = true;
  }

  const disabled = !state.config.configured;
  el("#auth-form")
    .querySelectorAll("input, button")
    .forEach((node) => {
      node.disabled = disabled;
    });
  el("#auth-submit").textContent = disabled
    ? "Supabase setup required"
    : signup
      ? "Create account"
      : "Sign in";
}

/* -------------------------------------------------------------------------- */
/* results                                                                    */
/* -------------------------------------------------------------------------- */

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

  // Every card routes through the gated detail view instead of opening the
  // source directly, so authentication is checked before the opportunity opens.
  const link = node.querySelector(".apply-link");
  link.href = `#/opportunity/${encodeURIComponent(key)}`;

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
  renderRoute();
  syncSaved(item, exists);
}

async function syncSaved(item, removed) {
  if (!state.supabase || !state.user) return;
  try {
    const row = guard.savedRow(state.user.id, item);
    const query = removed
      ? state.supabase
          .from("saved_opportunities")
          .delete()
          .eq("user_id", row.user_id)
          .eq("opportunity_id", row.opportunity_id)
      : state.supabase
          .from("saved_opportunities")
          .upsert(row, { onConflict: "user_id,opportunity_id" });
    const { error } = await query;
    if (error) throw error;
  } catch (err) {
    console.warn("Could not sync saved item:", err.message);
    setAccountHint("Saved locally; Supabase sync failed.");
  }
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

el("#account-action").addEventListener("click", (event) => {
  if (event.currentTarget.dataset.action !== "signout") return;
  event.preventDefault();
  signOut();
});

el("#auth-form").addEventListener("submit", submitAuth);

el("#profile-form").addEventListener("submit", async (event) => {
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
  await saveProfileRemote();
  search();
});

window.addEventListener("hashchange", () => {
  renderRoute();
  if (guard.parseHash(location.hash).name === "profile") dialog.showModal();
});

/* -------------------------------------------------------------------------- */
/* boot                                                                       */
/* -------------------------------------------------------------------------- */

async function boot() {
  applyProfileToForm();
  state.active = state.profile.workTypes || "all";
  document.querySelectorAll(".chip").forEach((chip) =>
    chip.classList.toggle("selected", chip.dataset.filter === state.active)
  );
  el("#saved-count").textContent = state.saved.length;
  renderAccount();
  await initAuth();
  renderRoute();
  await search();
}

boot();
