"use strict";
// The public Model 8 signals page (/model8, 2026-12-29) — the signals, worked out on the server.
// spec: docs/superpowers/specs/2026-12-29-model8-design.md (§ /model8) · plan Task 10
//
// /model7c's page with Model 8's rules (the user replaced 7C with Model 8 for stocks; /model7c stays as it is):
//   · the zones are Model8Rules.zonesOf — /model7c's zones on SMA 225 — walked by /model7c's own walk (one walk in the
//     repo, plan-level ruling): nothing + BUY → BUY (ซื้อ) · half + BUY → TOPUP (เติมกลับ) · full + REDUCE → REDUCE
//     (ลด 50%) · full / half + SELL → SELL (ขาย)
//   · the half lot (Model8Rules.halfEpisode on the stock's closes and QQQ's): an open episode → HALF on its cross close
//     ("เข้าเงื่อนไข ซื้อครึ่งไม้" — the user: "ก็๋ให้บอกไปว่าเข้าเงื่อนไข ซื้อครึ่งไม้ ก็แค่นั้นเอง") · a broken one → HALFSELL
//     (ขายครึ่งไม้) on its first EMA-down close · graduated / QQQ under its SMA 150 / QQQ unknown → no half event
//   · per stock the newest of the two (a tie on one date → the half event), on the page while its day is 1–3: the
//     stock's own final closes from the event's bar to its newest one, both counted (as /model7c)
//   · groups: ซื้อ (BUY · TOPUP · HALF) highest ROC 63 first · ลด 50% · ขาย (SELL · HALFSELL) lowest ROC first
// QQQ is fetched once per answer; without it there is no half event and the answer says so (qqqOk false — the page tells
// the visitor it cannot say ครึ่งไม้ now). No returns box (not asked). Node only. No network in the module, no storage.

const E = require("../public/system-trading-engine.js");
const R8 = require("../public/model8-rules.js");
const P7 = require("./public-7c-signals");

const VERSION = "p8-2";   // 2026-12-29 p8-2: a broken half lot under SMA 225 says SELL (Close ≤ SMA 225 first)
const ALERT_DAYS = 3;
const DAY_MS = 86400000;
const KINDS = ["BUY", "TOPUP", "HALF", "REDUCE", "SELL", "HALFSELL"];
const ROC_BARS = 63;
const HISTORY_DAYS = 1000;       // closes from the last 1000 days (sliding) — SMA 225 + a long enough walk
const QQQ = "QQQ";

function isObj(v) { return Boolean(v) && typeof v === "object"; }
function finite(v) { return typeof v === "number" && Number.isFinite(v) ? v : null; }

// ROC 63 of the newest close, in % (raw) — null with fewer than 64 closes or a close that is not a price
function rocOf(closes) {
  const n = closes.length;
  if (n < ROC_BARS + 1) return null;
  const a = finite(closes[n - 1]), b = finite(closes[n - 1 - ROC_BARS]);
  return a != null && b != null && a > 0 && b > 0 ? (a / b - 1) * 100 : null;
}

// the walk's newest event vs the half event → the newer one · the same date → the half event · none → null
function newestOf(walkEvent, halfEvent) {
  const w = isObj(walkEvent) && typeof walkEvent.date === "string" ? walkEvent : null;
  const h = isObj(halfEvent) && typeof halfEvent.date === "string" ? halfEvent : null;
  if (!w) return h;
  if (!h) return w;
  return w.date > h.date ? w : h;
}

// a half episode → its event: open → HALF on the cross · broken → HALFSELL on since · anything else → none
function halfEventOf(ep) {
  if (!isObj(ep)) return null;
  if (ep.state === "open" && typeof ep.cross === "string") return { date: ep.cross, kind: "HALF" };
  if (ep.state === "broken" && typeof ep.since === "string") return { date: ep.since, kind: "HALFSELL" };
  return null;
}

// one stock's final closes ([[date, close]] oldest first) + QQQ's → { ticker, date, close, roc, zone, held, half, event,
// eventBars, note }
//   held: the walk's position (none / half / full — the walk knows no half lot) · half: Model8Rules.halfEpisode's answer
//   eventBars: closes from the event's bar to the newest bar, both counted (null with no event)
//   note: no-data (no closes) · short (no SMA 225 yet)
function rowOf(ticker, series, qqqSeries) {
  const r = { ticker, date: null, close: null, roc: null, zone: null, held: "none", half: null, event: null, eventBars: null, note: null };
  const s = Array.isArray(series) ? series : [];
  if (!s.length) { r.note = "no-data"; return r; }
  const closes = s.map((p) => p[1]), n = closes.length;
  r.date = s[n - 1][0]; r.close = closes[n - 1]; r.roc = rocOf(closes);
  const zones = R8.zonesOf(closes);
  const days = [];
  for (let i = 0; i < n; i++) { if (zones[i]) days.push({ date: s[i][0], zone: zones[i] }); }
  if (!days.length) { r.note = "short"; return r; }
  r.zone = days[days.length - 1].zone;
  const w = P7.walk(days);
  r.held = w.held;
  r.half = R8.halfEpisode(s, Array.isArray(qqqSeries) ? qqqSeries : []);
  // Close ≤ SMA 225 comes first, as in the engine (2026-12-29, the user): a broken half lot under SMA 225 today is a SELL
  // (ขาย) from the later of its SELL run's first close and its EMA-down close — sell all either way
  let hev = halfEventOf(r.half);
  if (hev && hev.kind === "HALFSELL" && r.zone === "SELL") {
    let k = days.length - 1;
    while (k > 0 && days[k - 1].zone === "SELL") k--;
    hev = { date: days[k].date > hev.date ? days[k].date : hev.date, kind: "SELL" };
  }
  r.event = newestOf(w.events.length ? w.events[w.events.length - 1] : null, hev);
  if (r.event) { for (let i = n - 1; i >= 0; i--) if (s[i][0] === r.event.date) { r.eventBars = n - i; break; } }
  return r;
}

// ซื้อ / เติมกลับ / ครึ่งไม้ · ลด 50% · ขาย / ขายครึ่งไม้ — inside a group by ROC 63: the buy group highest first, the
// others lowest first · a signal with no ROC after those with one · then A–Z (as /model7c)
const GROUP = { BUY: 0, TOPUP: 0, HALF: 0, REDUCE: 1, SELL: 2, HALFSELL: 2 };
function sortSignals(list) {
  const g = (s) => (Object.prototype.hasOwnProperty.call(GROUP, s.kind) ? GROUP[s.kind] : 9);
  return (Array.isArray(list) ? list.filter(isObj) : []).sort((a, b) => {
    const ga = g(a), gb = g(b);
    if (ga !== gb) return ga - gb;
    const ra = finite(a.roc), rb = finite(b.roc);
    if (ra != null && rb != null && ra !== rb) return ga === 0 ? rb - ra : ra - rb;
    if (ra != null && rb == null) return -1;
    if (ra == null && rb != null) return 1;
    return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
  });
}

// { tickers, data: { T: { bars, fetchedAt, error } }, now (ms), qqq: { bars, fetchedAt } | null } →
// { asOf, count, signals: [{ ticker, kind, date, day, close, roc }], quiet, stale, short, failed, qqqOk }
//   each bar counts once final at the time it was fetched (else `now`) · failed = no closes at all · stale = closes stop
//   before asOf · short = no SMA 225 yet · quiet = no event in days 1–3 · qqqOk = QQQ has the closes its SMA 150 needs
function compute(input) {
  input = isObj(input) ? input : {};
  const tickers = P7.cleanTickers(input.tickers), data = isObj(input.data) ? input.data : {};
  const now = finite(input.now) != null ? input.now : Date.now();
  function closesOf(d) {
    d = isObj(d) ? d : {};
    const at = Date.parse(d.fetchedAt);
    return E.cleanSeries(d.bars, Number.isFinite(at) ? at : now);
  }
  const qqq = input.qqq ? closesOf(input.qqq) : [];
  const rows = tickers.map((tk) => rowOf(tk, closesOf(data[tk]), qqq));
  let asOf = null;
  rows.forEach((r) => { if (r.date && (asOf == null || r.date > asOf)) asOf = r.date; });
  const out = { asOf, count: tickers.length, signals: [], quiet: [], stale: [], short: [], failed: [], qqqOk: qqq.length >= R8.QQQ_SMA_N };
  rows.forEach((r) => {
    if (r.note === "no-data") { out.failed.push(r.ticker); return; }
    if (r.date < asOf) { out.stale.push(r.ticker); return; }
    if (r.note === "short") { out.short.push(r.ticker); return; }
    const day = r.event ? r.eventBars : null;
    if (day != null && day >= 1 && day <= ALERT_DAYS) out.signals.push({ ticker: r.ticker, kind: r.event.kind, date: r.event.date, day, close: r.close, roc: r.roc });
    else out.quiet.push(r.ticker);
  });
  out.signals = sortSignals(out.signals).map((s) => Object.assign({}, s, { roc: s.roc == null ? null : Math.round(s.roc * 100) / 100 }));
  ["quiet", "stale", "short", "failed"].forEach((k) => out[k].sort());
  return out;
}

// ---------------------------------------------------------------- GET /api/ohlc?mode=8 (api/ohlc.js hands it here)
// No password: the page is public. The stock list is the System Daily Trading settings copy (?doc=sdt) — only its
// `tickers` are read (P7.readDocDefault, the same reader as /model7c). One answer per CDN window (15 minutes).
function historyStart(nowMs) {
  return new Date(nowMs - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10);
}
const PARALLEL = 6;
const CACHE_OK = "s-maxage=900, stale-while-revalidate=86400";
const CACHE_ERR = "s-maxage=60";
const CACHE_BAD_QUERY = "s-maxage=3600";
const MEMO_MS = 5 * 60 * 1000;

function send(res, status, payload, cache) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", cache);
  res.end(JSON.stringify(payload));
}
// prices straight from Yahoo, no cache file (as /model7c)
function defaultDeps() {
  const { fetchYahooBars } = require("./backtest/marketDataProvider");
  // a stock through tomorrow from 22:00 UTC: its close counts from 05:00 Thai (2026-12-30)
  const { ohlcEndDate } = require("./ohlc-end-date");
  return {
    readDoc: P7.readDocDefault,
    getBars: (tk) => {
      const now = Date.now();
      return fetchYahooBars(tk, historyStart(now), ohlcEndDate(tk, now));
    },
    now: () => Date.now()
  };
}

// the page asks exactly /api/ohlc?mode=8 — anything else would be a new CDN entry that works the list out again
function onlyMode8(req) {
  let params;
  try { params = new URL(String((req && req.url) || ""), "http://local").searchParams; } catch (error) { return false; }
  const keys = Array.from(params.keys());
  return keys.length === 1 && keys[0] === "mode" && params.get("mode") === "8";
}

// deps { readDoc() → doc | null, getBars(ticker) → { bars, fetchedAt, error }, now() → ms } → async (req, res)
//   GET / HEAD only · a full answer (every stock and QQQ fetched) is kept 5 minutes in this instance · a partial one is
//   cached 60 s · no close at all = 503, never cached
function makeHandler(deps) {
  let memo = null;
  return async function (req, res) {
    const method = String((req && req.method) || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      res.setHeader("allow", "GET, HEAD");
      send(res, 405, { ok: false, error: "method-not-allowed" }, "no-store");
      return;
    }
    if (!onlyMode8(req)) { send(res, 400, { ok: false, error: "bad-query" }, CACHE_BAD_QUERY); return; }
    const now = deps.now();
    if (memo && now >= memo.at && now - memo.at < MEMO_MS) {
      res.statusCode = 200;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.setHeader("cache-control", CACHE_OK);
      res.end(memo.body);
      return;
    }
    let doc;
    try { doc = await deps.readDoc(); } catch (error) {
      send(res, 502, { ok: false, error: "settings-unreadable" }, CACHE_ERR);
      return;
    }
    const tickers = P7.cleanTickers(isObj(doc) && isObj(doc.config) ? doc.config.tickers : []);
    const data = {};
    let next = 0;
    async function worker() {
      while (next < tickers.length) {
        const tk = tickers[next++];
        try { data[tk] = await deps.getBars(tk); } catch (error) { data[tk] = { bars: [], error: "fetch" }; }
      }
    }
    const workers = [];
    for (let i = 0; i < Math.min(PARALLEL, tickers.length); i++) workers.push(worker());
    // QQQ once per answer, alongside the list (reused when the list has it) — a failure only drops the half events
    const qqqP = !tickers.length ? Promise.resolve(null) : tickers.indexOf(QQQ) >= 0 ? null
      : Promise.resolve().then(() => deps.getBars(QQQ)).then((d) => d, () => null);
    await Promise.all(workers);
    const qqq = !tickers.length ? null : qqqP ? await qqqP : data[QQQ];
    const r = compute({ tickers, data, now, qqq });
    if (r.count > 0 && r.asOf == null) { send(res, 503, { ok: false, error: "prices-unavailable" }, "no-store"); return; }
    const body = JSON.stringify({ ok: true, v: 1, version: VERSION, computedAt: new Date(now).toISOString(), asOf: r.asOf, count: r.count,
      signals: r.signals, quiet: r.quiet, stale: r.stale, short: r.short, failed: r.failed, qqqOk: r.qqqOk });
    const full = r.failed.length === 0 && (r.count === 0 || r.qqqOk);
    memo = full ? { at: now, body } : null;
    res.statusCode = 200;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", full ? CACHE_OK : CACHE_ERR);
    res.end(body);
  };
}

// (req, res, deps?) — the live handler (one per instance, so its memory lasts) unless the tests hand their own deps
let liveHandler = null;
function handle(req, res, deps) {
  if (deps) return makeHandler(deps)(req, res);
  if (!liveHandler) liveHandler = makeHandler(defaultDeps());
  return liveHandler(req, res);
}

module.exports = { VERSION, ALERT_DAYS, KINDS, HISTORY_DAYS, historyStart, newestOf, rowOf, sortSignals, compute, makeHandler, handle };
