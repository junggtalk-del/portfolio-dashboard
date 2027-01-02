"use strict";

// ESP32 desk display · the signals block for page 8 (2026-12-30) — the board's watch-dial page shows the Model 8 stock
// signals and the crypto Model 9 signals (7C until 2027-01-01) in their first 3 days, jumps to itself when one is new, and blinks it until tapped.
// spec: docs/superpowers/specs/2026-12-30-esp32-signal-dial-design.md
//
// Served as ?lt=desksig (api/bitcoin.js · CDN 5 min) and attached as `sig` by ?lt=desk (the board's one request):
//   · stocks = the site's own /api/ohlc?mode=8 — the public /model8 page's answer (its list = the System Daily Trading
//     settings copy · signals on days 1–3 by each stock's own closes) · read through our CDN, never recomputed here
//   · crypto = /api/ohlc?symbol=BTC-USD|ETH-USD&days=800 (the URLs the website's crypto card reads → one CDN entry) run
//     through public/system-trading-crypto.js — the card's own Model 9 code (calendar days · day 4's close ends an alert ·
//     BUY / SELL only) · rows tagged m "9" (was "7c": a board on older firmware drops "9" rows until it is reflashed)
// Chart signals only: no portfolio, no money (the user: "ไม่ต้องยึดกับ port เพราะระบบมันตามสัญญาณกราฟ").

const Crypto = require("../../public/system-trading-crypto.js");
const { getJson } = require("./btcDeskProvider");

const MAX_ROWS = 8;            // the board keeps 8 rows; `more` counts the rest
const SHORT_NAMES = 3;         // short-history tickers named on the quiet screen
const STOCK_KINDS = ["BUY", "TOPUP", "HALF", "REDUCE", "SELL", "HALFSELL"];
const COIN_DAYS = 800;

function isObj(v) { return Boolean(v) && typeof v === "object"; }
function isDay(v) { return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v); }
function list(v) { return Array.isArray(v) ? v : []; }

// the mode=8 answer → { s, rows } · unusable (not ok / no asOf) → s.ok false, no rows — the board then says it does not
// know, never "no signal" · usable but partly blind → s.ok false with its rows and counts kept (the board shows the rows
// and says it does not know the rest):
//   · QQQ missing (qqqOk not true) on a non-empty list = no half-lot events at all (the /model8 page warns the same)
//   · computed more than M8_FRESH_MS before now (or no computedAt) = an old copy the CDN kept (stale-while-revalidate is
//     a day) — desksig's own `at` is fresh, so the age has to be judged here
const M8_FRESH_MS = 6 * 3600 * 1000;
function stocksOf(m8, now) {
  if (!isObj(m8) || m8.ok !== true || !isDay(m8.asOf)) return { s: { ok: false, asOf: null, n: 0, j: 0, short: [], ns: 0 }, rows: [] };
  const n = Number.isInteger(m8.count) && m8.count >= 0 ? m8.count : 0;
  const short = list(m8.short).filter((x) => typeof x === "string");
  const j = Math.max(0, n - short.length - list(m8.stale).length - list(m8.failed).length);
  const rows = [];
  list(m8.signals).forEach((x) => {
    if (!isObj(x) || typeof x.ticker !== "string" || !x.ticker || STOCK_KINDS.indexOf(x.kind) < 0 || !isDay(x.date)) return;
    if (!Number.isInteger(x.day) || x.day < 1 || x.day > 3) return;
    rows.push({ m: "8", t: x.ticker, k: x.kind, d: x.date, n: x.day });
  });
  const computed = typeof m8.computedAt === "string" ? Date.parse(m8.computedAt) : NaN;
  const fresh = Number.isFinite(computed) && now - computed <= M8_FRESH_MS;
  const sees = n === 0 || m8.qqqOk === true;
  return { s: { ok: fresh && sees, asOf: m8.asOf, n, j, short: short.slice(0, SHORT_NAMES), ns: short.length }, rows };
}

// the two coins' bars → { c, rows, any } · a coin that is stale (its newest close is not the one that should be there)
// or has no close at all makes c.ok false and gives no row — the others keep theirs · any = some coin had a close
function cryptoOf(crypto, now) {
  const series = {}, ats = {}, asked = {};
  const src = isObj(crypto) ? crypto : {};
  Crypto.TICKERS.forEach((tk) => {
    const d = isObj(src[tk]) ? src[tk] : {};
    series[tk] = list(d.bars);
    const at = Date.parse(d.fetchedAt);
    if (Number.isFinite(at)) ats[tk] = at;
    asked[tk] = now;   // the card's rule: the close that should be there is judged when we asked, not when the CDN fetched
  });
  const res = Crypto.scan({ series, ats, asked, now });
  const rowsIn = list(res.rows);
  const good = rowsIn.filter((r) => isObj(r) && isDay(r.date) && !r.stale && r.note !== "no-data");
  const ok = rowsIn.length === Crypto.TICKERS.length && good.length === rowsIn.length;
  const rows = Crypto.alertsOf({ rows: good }).map((a) => ({ m: "9", t: a.label, k: a.kind, d: a.since, n: a.bars }));
  return { c: { ok, asOf: isDay(res.asOf) ? res.asOf : null }, rows, any: rowsIn.some((r) => isObj(r) && isDay(r.date)) };
}

// { m8, crypto: { "BTC-USD": { bars, fetchedAt }, "ETH-USD": {...} }, now } →
// { v:1, at, s:{ ok, asOf, n, j, short, ns }, c:{ ok, asOf }, list:[{ m, t, k, d, n }], more } · null when nothing at all
// could be read (no usable mode=8 answer and no close for either coin)
function sigBlock(input) {
  const inp = isObj(input) ? input : {};
  const now = typeof inp.now === "number" && Number.isFinite(inp.now) ? inp.now : null;
  if (now == null) return null;
  const st = stocksOf(inp.m8, now);
  const cr = cryptoOf(inp.crypto, now);
  if (!st.s.ok && !cr.any) return null;
  const all = st.rows.concat(cr.rows);
  return { v: 1, at: new Date(now).toISOString(), s: st.s, c: cr.c, list: all.slice(0, MAX_ROWS), more: Math.max(0, all.length - MAX_ROWS) };
}

// ?lt=desksig — the three reads through our own CDN, in parallel · null when nothing is readable (502 upstream)
async function buildDeskSig(base) {
  const coinUrl = (tk) => base + "/api/ohlc?symbol=" + encodeURIComponent(tk) + "&days=" + COIN_DAYS;
  const got = await Promise.all([getJson(base + "/api/ohlc?mode=8")].concat(Crypto.TICKERS.map((tk) => getJson(coinUrl(tk)))));
  const crypto = {};
  Crypto.TICKERS.forEach((tk, i) => { crypto[tk] = got[i + 1]; });
  return sigBlock({ m8: got[0], crypto, now: Date.now() });
}

module.exports = { sigBlock, buildDeskSig, MAX_ROWS };
