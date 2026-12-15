"use strict";

const ENTITIES = {
  "&#x2F;": "/",
  "&#x27;": "'",
  "&#39;": "'",
  "&quot;": '"',
  "&#34;": '"',
  "&amp;": "&",
  "&nbsp;": " ",
  "&lt;": "<",
  "&gt;": ">",
  "&hellip;": "…",
  "&mdash;": "—",
  "&ndash;": "–",
  "&rsquo;": "'",
  "&lsquo;": "'",
  "&ldquo;": '"',
  "&rdquo;": '"',
};

function decode(text) {
  let out = String(text || "");
  for (const [entity, char] of Object.entries(ENTITIES)) {
    out = out.split(entity).join(char);
  }
  return out.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function strip(html) {
  return decode(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function blob(...parts) {
  return parts
    .flat(4)
    .filter(Boolean)
    .map((part) => (Array.isArray(part) ? part.join(" ") : String(part)))
    .join(" ");
}

function tokenize(value) {
  return String(value || "")
    .toLowerCase()
    .split(/[^a-z0-9.+#]+/)
    .filter((token) => token.length > 1);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function parsePay(text) {
  const raw = String(text || "").replace(/\u00a0/g, " ");
  const match = raw.match(
    /[$€£]\s?[\d,.]+(?:\s?[kK])?|\b\d[\d,. ]*(?:\s?[kK])?\s?(?:\/\s?(?:hr|hour|yr|year|mo|month)|usd|eur|inr)\b/i
  );
  if (!match) return 0;
  const value = match[0];
  const digits = value.match(/[\d,.]+/);
  if (!digits) return 0;
  let amount = Number(digits[0].replace(/[, ]/g, ""));
  if (!Number.isFinite(amount)) return 0;
  if (/k\b/i.test(value) && amount < 1000) amount *= 1000;
  if (amount >= 5_000_000) return 0;
  return Math.round(amount);
}

function salaryText(min, max, unit = "yr") {
  const low = Number(min) || 0;
  const high = Number(max) || 0;
  const money = (value) => `$${value.toLocaleString("en-US")}`;
  if (!low && !high) return "Not listed";
  if (low && high && low !== high) return `${money(low)}–${money(high)}/${unit}`;
  return `${money(Math.max(low, high))}/${unit}`;
}

function formatCents(amount, currency = "USD") {
  const value = Number(amount);
  if (!value) return "See bounty";
  return `$${(value / 100).toLocaleString("en-US")} ${currency}`;
}

function daysSince(epoch) {
  if (!epoch) return null;
  return Math.round((Date.now() / 1000 - epoch) / 86400);
}

module.exports = {
  blob,
  clamp,
  daysSince,
  decode,
  formatCents,
  parsePay,
  salaryText,
  strip,
  tokenize,
};
