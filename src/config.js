"use strict";

/**
 * Read the browser-safe Supabase configuration from the environment.
 * The service-role key is intentionally never read here: it must not reach the
 * browser, and this app does not need it.
 */
function readSupabaseConfig(env = process.env) {
  const url = normalizeSupabaseUrl(env.SUPABASE_URL);
  const anonKey = String(env.SUPABASE_ANON_KEY || "").trim();
  const configured = Boolean(url && anonKey);
  return {
    configured,
    supabaseUrl: configured ? url : "",
    supabaseAnonKey: configured ? anonKey : "",
  };
}

/**
 * People often paste the REST endpoint from the Supabase dashboard
 * (`https://ref.supabase.co/rest/v1/`). The SDK expects the project origin;
 * otherwise auth calls become `/rest/v1/auth/v1/signup` and fail.
 */
function normalizeSupabaseUrl(value) {
  let url = String(value || "").trim();
  if (!url) return "";
  url = url.replace(/\/+$/, "");
  url = url.replace(/\/(?:rest|auth)\/v1$/i, "");
  return url.replace(/\/+$/, "");
}

module.exports = { normalizeSupabaseUrl, readSupabaseConfig };
