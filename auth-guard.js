"use strict";

/**
 * Shared routing/auth rules for Signalwork.
 *
 * This file is deliberately dependency-free and works both in the browser
 * (`window.SignalworkAuth`) and in Node (`require("./auth-guard")`) so the
 * guard can be unit tested without a DOM or a live Supabase project.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SignalworkAuth = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const APP_ROUTES = ["discover", "saved", "sources", "profile"];
  const AUTH_ROUTES = ["signin", "signup"];
  const WORK_TYPES = ["all", "job", "contract", "bounty", "grant", "program"];
  const MAX_NEXT_LENGTH = 2048;

  function decodeSegment(segment) {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }

  /**
   * Parse a location hash into a route. Supports the legacy `#saved` links and
   * the newer `#/opportunity/<id>` style. Unknown routes collapse to discover.
   */
  function parseHash(hash) {
    const raw = String(hash || "").trim();
    const body = raw.replace(/^#/, "");
    const [pathPart, queryPart = ""] = body.split("?");
    const segments = pathPart
      .split("/")
      .filter(Boolean)
      .map(decodeSegment);
    const params = new URLSearchParams(queryPart);
    const name = (segments[0] || "discover").toLowerCase();

    if (name === "opportunity" && segments[1]) {
      return {
        name: "opportunity",
        id: segments[1],
        params,
        canonical: `#/opportunity/${encodeURIComponent(segments[1])}`,
        known: true,
      };
    }
    if (AUTH_ROUTES.includes(name)) {
      return { name, params, canonical: `#/${name}`, known: true };
    }
    if (APP_ROUTES.includes(name)) {
      return { name, params, canonical: `#${name}`, known: true };
    }
    return { name: "discover", params, canonical: "#discover", known: false };
  }

  /**
   * Only internal, non-auth hashes are valid post-login destinations. This
   * blocks open redirects such as `?next=https://evil.example`.
   */
  function safeNext(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > MAX_NEXT_LENGTH) return null;
    if (!trimmed.startsWith("#")) return null;
    const route = parseHash(trimmed);
    if (!route.known) return null;
    if (route.name === "opportunity" && !route.id) return null;
    if (AUTH_ROUTES.includes(route.name)) return null;
    return route.canonical;
  }

  function authHref(mode, next) {
    const target = mode === "signup" ? "signup" : "signin";
    const destination = safeNext(next);
    return destination
      ? `#/${target}?next=${encodeURIComponent(destination)}`
      : `#/${target}`;
  }

  /**
   * The single decision point for routing. `authenticated` means a live
   * Supabase session; `configured` means the server has Supabase env vars.
   */
  function decide({ hash, authenticated = false, configured = true } = {}) {
    const route = parseHash(hash);

    if (AUTH_ROUTES.includes(route.name)) {
      const next = safeNext(route.params.get("next"));
      if (authenticated) {
        return { view: "redirect", to: next || "#discover", reason: "already-authenticated" };
      }
      return {
        view: "auth",
        mode: route.name,
        route,
        next,
        notice: configured ? null : "unconfigured",
      };
    }

    if (route.name === "opportunity") {
      if (authenticated) return { view: "detail", route };
      if (!configured) {
        return {
          view: "auth",
          mode: "signin",
          route,
          next: route.canonical,
          notice: "unconfigured",
        };
      }
      return {
        view: "redirect",
        to: authHref("signin", route.canonical),
        reason: "auth-required",
      };
    }

    return { view: "app", route };
  }

  function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  /** Shape a browser profile into a `public.profiles` row. */
  function profileRow(user, profile = {}) {
    if (!user || !user.id) throw new Error("profileRow needs a signed-in user");
    return {
      id: user.id,
      email: typeof user.email === "string" ? user.email : null,
      skills: String(profile.skills || "").slice(0, 2000),
      years: clampInt(profile.years, 0, 60, 0),
      work_types: WORK_TYPES.includes(profile.workTypes) ? profile.workTypes : "all",
      distribution: String(profile.distribution || "").slice(0, 500),
      minimum: clampInt(profile.minimum, 0, 1000000000, 0),
    };
  }

  /** Shape a ranked listing into a `public.saved_opportunities` row. */
  function savedRow(userId, item) {
    if (!userId) throw new Error("savedRow needs a user id");
    const key = item.id || item.title;
    if (!key) throw new Error("savedRow needs an item id or title");
    return {
      user_id: userId,
      opportunity_id: String(key).slice(0, 500),
      title: String(item.title || "Untitled").slice(0, 500),
      org: item.org || null,
      type: item.type || null,
      source: item.source || null,
      link: item.link || null,
      pay: item.pay || null,
      match: Number.isFinite(Number(item.match)) ? clampInt(item.match, 0, 100, 0) : null,
      payload: item,
    };
  }

  /** Turn a saved row back into the listing shape the cards expect. */
  function savedItem(row) {
    if (!row || typeof row !== "object") return null;
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    const id = payload.id || row.opportunity_id;
    if (!id) return null;
    return {
      ...payload,
      id,
      title: row.title || payload.title || "Untitled",
      org: row.org || payload.org || "",
      type: row.type || payload.type || "job",
      source: row.source || payload.source || "Saved",
      link: row.link || payload.link || "",
      pay: row.pay || payload.pay || "Not listed",
      match: row.match ?? payload.match ?? 0,
    };
  }

  function emailProblem(email) {
    const value = String(email || "").trim();
    if (!value) return "Enter your email address.";
    if (value.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      return "That email address does not look right.";
    }
    return null;
  }

  function passwordProblem(password) {
    const value = String(password || "");
    if (value.length < 8) return "Use at least 8 characters for your password.";
    if (value.length > 200) return "That password is too long.";
    return null;
  }

  return {
    APP_ROUTES,
    AUTH_ROUTES,
    authHref,
    decide,
    emailProblem,
    parseHash,
    passwordProblem,
    profileRow,
    safeNext,
    savedItem,
    savedRow,
  };
});
