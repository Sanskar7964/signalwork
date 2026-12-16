"use strict";

/**
 * Read the browser-safe Supabase configuration from the environment.
 * The service-role key is intentionally never read here: it must not reach the
 * browser, and this app does not need it.
 */
function readSupabaseConfig(env = process.env) {
  const url = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const anonKey = String(env.SUPABASE_ANON_KEY || "").trim();
  const configured = Boolean(url && anonKey);
  return {
    configured,
    supabaseUrl: configured ? url : "",
    supabaseAnonKey: configured ? anonKey : "",
  };
}

module.exports = { readSupabaseConfig };
