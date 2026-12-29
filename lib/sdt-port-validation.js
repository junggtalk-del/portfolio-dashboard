"use strict";

// Server-side guard for System Daily Trading's comparison — the real portfolio vs the system's own (?doc=sdtport,
// 2026-12-19). Shared by api/portfolio.js (Vercel) and server.js (local dev) so both stay in sync. A doc that fails here
// is answered with 400 and never written.
//
// spec: docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md ("Where it is stored")
// The doc is what public/system-trading-port.js writes (startRun / advance / mergeDocs / summaryOf):
//   { v: 1, run: null | { id, startedAt, d0, startRate, start, settings, flows, splits, book }, past: [summary] }
// Every number is a finite JS number (a string, null, NaN is refused where a number belongs); dates are YYYY-MM-DD;
// book dates strictly increase (a day is written once, never replaced); no key named capitalThb anywhere (the baht
// capital never leaves the computer); keys of a ticker map are plain strings, never __proto__ / constructor /
// prototype; serialised JSON at most SDT_PORT_MAX_BYTES UTF-8 bytes.
// Cash may be negative (a withdrawal beyond everything the system holds): the book must always be writable.
// scripts/sdt-port-validation-test.js locks the module and this guard together.
const SDT_PORT_STATE_ID = "sdt_port_main";
const SDT_PORT_MAX_BYTES = 900000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const BAD_KEYS = ["__proto__", "constructor", "prototype"];   // a list: an object literal's __proto__ sets the prototype, not a key
const SIDES = ["buy", "sell"];
// Model 8 (2026-12-29 · final review M2): a book day dated on or after M8_FROM is Model 8's — public/system-trading-port.js
// writes model "8" on it. One without it was written by a tab opened before the switch (7C code) and is refused, so a
// stale tab can never put 7C days into Model 8's book. The date is the module's own (one place to set it at push).
let M8_FROM = null;
try { M8_FROM = require("../public/system-trading-port.js").M8_FROM || null; } catch (error) { M8_FROM = null; }

function isObj(v) { return Boolean(v) && typeof v === "object" && !Array.isArray(v); }
function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
// every required key present · nothing outside required + optional
function keysOk(o, required, optional) {
  if (!isObj(o)) return false;
  for (const k of required) if (!own(o, k)) return false;
  const all = required.concat(optional || []);
  return Object.keys(o).every((k) => all.indexOf(k) >= 0);
}
function isNum(v) { return typeof v === "number" && Number.isFinite(v); }
function isPos(v) { return isNum(v) && v > 0; }
function isNonNeg(v) { return isNum(v) && v >= 0; }
function isDay(v) { return typeof v === "string" && DAY_RE.test(v); }
function isStr(v, max) { return typeof v === "string" && v.length <= (max || 200); }
function isId(v) { return typeof v === "string" && v.length >= 1 && v.length <= 120; }
function isStamp(v) { return typeof v === "string" && v.length <= 64; }
function isKey(k) { return typeof k === "string" && k.length >= 1 && k.length <= 40 && BAD_KEYS.indexOf(k) < 0; }
function isMap(v, isValue) {
  if (!isObj(v)) return false;
  const keys = Object.keys(v);
  if (keys.length > 200) return false;
  return keys.every((k) => isKey(k) && isValue(v[k]));
}
function isList(v, isItem, max) { return Array.isArray(v) && v.length <= (max || 100000) && v.every(isItem); }
function isTickers(v) { return isList(v, isKey, 200); }

function isStart(s) {
  return keysOk(s, ["holdings", "cashThb", "flat", "closes", "fromValue"]) &&
    isMap(s.holdings, isPos) && isNum(s.cashThb) && isMap(s.flat, isNonNeg) && isMap(s.closes, isPos) && isTickers(s.fromValue);
}
function isGrade(g) {
  return keysOk(g, ["name", "cap", "min", "max"]) && isStr(g.name, 40) && g.name.length >= 1 &&
    [g.cap, g.min, g.max].every((n) => isNonNeg(n) && n <= 100);
}
function isSettings(e) {
  return keysOk(e, ["id", "from", "watchlist", "grades"]) && isId(e.id) && isDay(e.from) &&
    isList(e.watchlist, (w) => keysOk(w, ["ticker", "grade"]) && isKey(w.ticker) && isStr(w.grade, 40), 200) &&
    isList(e.grades, isGrade, 100);
}
function isFlow(f) {
  return keysOk(f, ["id", "date", "thb", "createdAt", "updatedAt"], ["note", "deletedAt"]) && isId(f.id) && isDay(f.date) && isNum(f.thb) &&
    isStamp(f.createdAt) && isStamp(f.updatedAt) && (!own(f, "note") || isStr(f.note, 200)) && (!own(f, "deletedAt") || isStamp(f.deletedAt));
}
function isSplit(s) {
  return keysOk(s, ["ticker", "date", "ratio", "foundAt"]) && isKey(s.ticker) && isDay(s.date) && isPos(s.ratio) && isStamp(s.foundAt);
}
function isTrade(tr) {
  return keysOk(tr, ["ticker", "side", "shares", "price", "rate", "thb", "costThb", "why", "orderDate"], ["note"]) &&
    isKey(tr.ticker) && SIDES.indexOf(tr.side) >= 0 && isPos(tr.shares) && isPos(tr.price) && isPos(tr.rate) &&
    isNonNeg(tr.thb) && isNonNeg(tr.costThb) && isStr(tr.why, 40) && isDay(tr.orderDate) && (!own(tr, "note") || isStr(tr.note, 80));
}
function isOrder(o) {
  // keep: written by the Dip rule while it was live (26–28 Dec 2026 · removed) — a book saved then must still save
  return keysOk(o, ["ticker", "side", "shares", "why"], ["orderDate", "note", "keep"]) && isKey(o.ticker) && SIDES.indexOf(o.side) >= 0 &&
    isPos(o.shares) && isStr(o.why, 40) && (!own(o, "orderDate") || isDay(o.orderDate)) && (!own(o, "note") || isStr(o.note, 80)) && (!own(o, "keep") || isPos(o.keep));
}
function isReal(r) {
  return keysOk(r, ["holdings", "cashThb", "flat"]) && isMap(r.holdings, isPos) && isNum(r.cashThb) && isMap(r.flat, isNonNeg);
}
function isDayRow(d) {
  // model: which model wrote the day — "7c" | "8" (2026-12-29: Model 8 from M8_FROM · days written before have none)
  if (!keysOk(d, ["date", "settingsId", "writtenAt", "closes", "system", "real"], ["realNote", "late", "flowIds", "model"])) return false;
  if (own(d, "model") && d.model !== "7c" && d.model !== "8") return false;
  if (!isDay(d.date) || !isId(d.settingsId) || !isStamp(d.writtenAt) || !isMap(d.closes, isPos)) return false;
  if (M8_FROM && d.date >= M8_FROM && d.model !== "8") return false;
  const s = d.system;
  if (!keysOk(s, ["value", "cashThb", "trades", "orders"]) || !isNum(s.value) || !isNum(s.cashThb)) return false;
  if (!isList(s.trades, isTrade, 500) || !isList(s.orders, isOrder, 500)) return false;
  if (d.real !== null && !isReal(d.real)) return false;
  if (own(d, "realNote") && !isStr(d.realNote, 40)) return false;
  if (own(d, "late") && typeof d.late !== "boolean") return false;
  return !own(d, "flowIds") || isList(d.flowIds, isId, 500);
}
function isRun(r) {
  if (!keysOk(r, ["id", "startedAt", "d0", "startRate", "start", "settings", "flows", "splits", "book"])) return false;
  if (!isId(r.id) || !isStamp(r.startedAt) || !isDay(r.d0) || !isPos(r.startRate) || !isStart(r.start)) return false;
  if (!isList(r.settings, isSettings, 1000) || !isList(r.flows, isFlow, 5000) || !isList(r.splits, isSplit, 1000)) return false;
  if (!isList(r.book, isDayRow)) return false;
  for (let i = 1; i < r.book.length; i++) if (!(r.book[i].date > r.book[i - 1].date)) return false;
  return true;
}
function isSide(x) { return keysOk(x, ["pct", "thb"]) && (x.pct === null || isNum(x.pct)) && (x.thb === null || isNum(x.thb)); }
function isPast(p) {
  return keysOk(p, ["id", "d0", "end", "real", "system", "trades"]) && isId(p.id) && isDay(p.d0) && (p.end === null || isDay(p.end)) &&
    isSide(p.real) && isSide(p.system) && Number.isInteger(p.trades) && p.trades >= 0;
}
// a key named capitalThb anywhere in the doc
function carriesCapital(v, depth) {
  if (depth > 12 || !v || typeof v !== "object") return false;
  if (!Array.isArray(v) && own(v, "capitalThb")) return true;
  return Object.keys(v).some((k) => carriesCapital(v[k], depth + 1));
}

// Never throws: a cyclic or otherwise unserialisable doc is simply invalid.
function isValidSdtPortDoc(data) {
  try {
    if (!keysOk(data, ["v", "run", "past"]) || data.v !== 1) return false;
    if (data.run !== null && !isRun(data.run)) return false;
    if (!isList(data.past, isPast, 1000)) return false;
    if (carriesCapital(data, 0)) return false;
    return Buffer.byteLength(JSON.stringify(data), "utf8") <= SDT_PORT_MAX_BYTES;
  } catch (error) {
    return false;
  }
}

module.exports = { isValidSdtPortDoc, SDT_PORT_STATE_ID, SDT_PORT_MAX_BYTES, M8_FROM };
