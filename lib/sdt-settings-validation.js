"use strict";

// Server-side guard for the System Daily Trading settings copy (?doc=sdt, 2026-12-17).
// Shared by api/portfolio.js (Vercel) and server.js (local dev) so both stay in sync. A doc that fails here is answered
// with 400 and never written.
//
// spec: docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md §3
// The computer's System Daily Trading page sends a copy of its settings (localStorage sdtConfig_v2) so the phone page
// /signals scans with the same ones. The copy is SystemTradingStore.copyOf(cfg):
//   { v: 1, updatedAt: ISO, config: { savedAt, grades, gradeOf, tickers, holdings, weights, source } }
// The capital in baht (capitalThb) never leaves the computer: a config carrying it is refused.
//
// Valid doc: plain object · v === 1 · only the keys above, every one present · savedAt a number ≥ 0 (ms) ·
// grades 1–100 of { name (1–6 characters, not blank), cap / min / max (numbers above 0, at most 100) } ·
// tickers 1–40 distinct US symbols /^[A-Z][A-Z0-9-]{0,9}$/ (the page's parseTicker) · gradeOf { TICKER: grade name } ·
// holdings ≤ 40 symbols · weights { TICKER: number above 0, at most 100 } · source "pm" | "manual" ·
// serialised JSON at most SDT_MAX_BYTES UTF-8 bytes.
// The store's cleanConfig only ever holds values inside these rules (NAME_MAX 6 · MAX_TICKERS 40 · parseCap /
// parseWeight 0 < v ≤ 100), so a copy the page can send is never refused here —
// scripts/sdt-settings-validation-test.js locks the two sides together.
const SDT_STATE_ID = "sdt_settings_main";
const SDT_MAX_BYTES = 65536;
const DOC_KEYS = ["v", "updatedAt", "config"];
const CONFIG_KEYS = ["savedAt", "grades", "gradeOf", "tickers", "holdings", "weights", "source"];
const GRADE_KEYS = ["name", "cap", "min", "max"];
const SOURCES = ["pm", "manual"];
const TICKER_RE = /^[A-Z][A-Z0-9-]{0,9}$/;
const MAX_TICKERS = 40;
const MAX_GRADES = 100;
const NAME_MAX = 6;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function hasExactly(obj, keys) {
  const own = Object.keys(obj);
  return own.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}
function isPct(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100;
}
function isName(value) {
  return typeof value === "string" && value.length >= 1 && value.length <= NAME_MAX && value.trim() !== "";
}
function isTicker(value) {
  return typeof value === "string" && TICKER_RE.test(value);
}
function isTickerList(value, min) {
  if (!Array.isArray(value) || value.length < min || value.length > MAX_TICKERS) return false;
  const seen = {};
  for (const tk of value) {
    if (!isTicker(tk) || seen[tk]) return false;
    seen[tk] = true;
  }
  return true;
}
// an object keyed by ticker (gradeOf · weights): "__proto__" and anything else that is not a symbol is refused by the regex
function isTickerMap(value, isValue) {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  if (keys.length > MAX_TICKERS) return false;
  return keys.every((k) => isTicker(k) && isValue(value[k]));
}
function isGrade(g) {
  return isPlainObject(g) && hasExactly(g, GRADE_KEYS) && isName(g.name) && isPct(g.cap) && isPct(g.min) && isPct(g.max);
}
function isConfig(c) {
  if (!isPlainObject(c) || !hasExactly(c, CONFIG_KEYS)) return false;
  if (typeof c.savedAt !== "number" || !Number.isFinite(c.savedAt) || c.savedAt < 0) return false;
  if (!Array.isArray(c.grades) || c.grades.length < 1 || c.grades.length > MAX_GRADES || !c.grades.every(isGrade)) return false;
  if (!isTickerList(c.tickers, 1) || !isTickerList(c.holdings, 0)) return false;
  if (!isTickerMap(c.gradeOf, isName) || !isTickerMap(c.weights, isPct)) return false;
  return SOURCES.indexOf(c.source) >= 0;
}

// Never throws: a cyclic or otherwise unserialisable doc is simply invalid.
function isValidSdtSettingsDoc(data) {
  try {
    if (!isPlainObject(data) || !hasExactly(data, DOC_KEYS) || data.v !== 1) return false;
    if (typeof data.updatedAt !== "string" || data.updatedAt.length > 64 || !Number.isFinite(Date.parse(data.updatedAt))) return false;
    if (!isConfig(data.config)) return false;
    return Buffer.byteLength(JSON.stringify(data), "utf8") <= SDT_MAX_BYTES;
  } catch (error) {
    return false;
  }
}

module.exports = { isValidSdtSettingsDoc, SDT_STATE_ID, SDT_MAX_BYTES };
