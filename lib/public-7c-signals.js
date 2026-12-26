"use strict";
// The public Model 7C signals page (/model7c, 2026-12-21) — the signals, worked out on the server.
// spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
//
// The user: "แค่บอกว่า สัญญาณ ซื้อ หรือ ขาย หรือ reduce (ให้เข้าใจว่า มีอยู่ เพราะถ้าเล่นตามระบบ ลงมาแบบนี้ แปลว่า
// ก่อนหน้าควรมีหุ้นนี้อยู่)" — so each stock is walked from its first bar with an SMA 200, nothing held, as the system
// would have traded it:
//   nothing + BUY zone → BUY (ซื้อ) → full · half + BUY → TOPUP (เติมกลับ) → full · full + REDUCE → REDUCE (ลด 50%) → half ·
//   full / half + SELL → SELL (ขาย) → nothing · anything else changes nothing
// The zones are Model 7C's, unchanged — the same tests as system-trading-crypto.js on the engine's closes:
//   SELL close <= SMA 200 · REDUCE EMA 12 <= EMA 26 and close > SMA 200 · BUY + ROC 63 > 0 · HOLD otherwise
// Only a stock's newest signal counts, on the page while its day is 1–3: the stock's own final closes from the signal's
// bar to its newest one, both counted (eventBars) — a market holiday has no bar, so it is never a day, the same count
// as the private page's runBars. A stock whose closes stop before the page's close date (the newest across the list) is
// stale and shows no signal.
// 2026-12-23 (p7c-2 · docs/superpowers/specs/2026-12-23-model7c-roc-lights-track-design.md): each signal carries ROC 63 and
// a group is ordered by it (ซื้อ / เติมกลับ highest first · ลด 50% / ขาย lowest first) · the answer carries the track record
// of following the same walk — equal money in each stock, filled at the next close, 0.3% a trade — with the same stocks
// held still and QQQ bought and held as the two comparison lines.
// 2026-12-24 (p7c-3): the bought-and-held index is QQQM (the user: "QQQM ก็เหมือนกัน คือ ซื้อแล้วถือ") and the answer names it
// (track.bench) so the page labels the line by what the server measured — never QQQM over an older answer's QQQ.
// 2026-12-26 (p7c-6 · spec 2026-12-26-model7c-dip-design.md): + the Dip rule — a stock of grade A / B (the settings copy's
// grades and gradeOf, read here on the server and never sent) that the system holds none of at all, its close −35% or more
// from its highest close of 252 bars, with a reset since its last dip (a close above that line on or after the dip's sale) →
// ซื้อ Dip (DIP) · the dip is armed by a close above SMA 200 dated after its fill · armed and back at or under SMA 200 →
// ขาย Dip (DIPSELL) — or, with a main part held too, one ขาย (SELL) of everything · not armed: a ขาย sells the main part and
// the dip stays (keep) · the dip counts inside the slot: a BUY zone then tops it up to the full slot (เติมกลับ) · a ลด 50%
// never goes below the dip · in the track record the dip takes 4 ÷ the grade's target of the slot (the whole slot when that
// target is 4% or less)
// Node only (the handler in api/ohlc.js and the tests). No network, no storage.

const T = require("../public/technical-indicators.js");
const E = require("../public/system-trading-engine.js");

// 2026-12-24 (p7c-5 · the user: "เอาผลตอบแทนย้อนหลังออกไปดีกว่า เอาแค่ ตั้งแต่ 22/12"): the back-tested windows (1 เดือน … 10 ปี,
// p7c-2 – p7c-4) are gone — the track record is "since 22 Dec" only, on closes fetched from a fixed day (historyStart) —
// spec 2026-12-24-model7c-since-live-only-design.md
const VERSION = "p7c-6";
const ALERT_DAYS = 3;
const DAY_MS = 86400000;
const TICKER_RE = /^[A-Z][A-Z0-9-]{0,9}$/;
const MAX_TICKERS = 40;
const KINDS = ["BUY", "TOPUP", "REDUCE", "SELL", "DIP", "DIPSELL"];
const ROC_BARS = 63;
const FEE = 0.003;                 // each fill pays 0.3% of its size
const LIVE_FROM = "2026-12-22";    // the track record "ตั้งแต่ 22 ธ.ค." counts from this close on (the day it went live)
const BENCHMARK = "QQQM";

function isObj(v) { return Boolean(v) && typeof v === "object"; }
function finite(v) { return typeof v === "number" && Number.isFinite(v) ? v : null; }
function r4(x) { return Math.round(x * 1e4) / 1e4; }

// closes oldest first → Model 7C's zone per bar (null before EMA 26 / SMA 200 exist) — the one place the zones are worked
// out, for the signals (rowOf) and the track record (simulate) alike:
//   SELL close <= SMA 200 · REDUCE EMA 12 <= EMA 26 · BUY + close above its close 63 bars back · HOLD otherwise
function zonesOf(closes) {
  const e12 = T.calculateEMA(closes, 12), e26 = T.calculateEMA(closes, 26), s200 = T.calculateSMA(closes, 200);
  return closes.map((c, i) => {
    const a = finite(e12[i]), b = finite(e26[i]), m = finite(s200[i]);
    if (a == null || b == null || m == null) return null;
    if (c <= m) return "SELL";
    if (a <= b) return "REDUCE";
    return i >= ROC_BARS && c / closes[i - ROC_BARS] > 1 ? "BUY" : "HOLD";
  });
}
// ROC 63 of the newest close, in % (raw) — null with fewer than 64 closes or a close that is not a price
function rocOf(closes) {
  const n = closes.length;
  if (n < ROC_BARS + 1) return null;
  const a = finite(closes[n - 1]), b = finite(closes[n - 1 - ROC_BARS]);
  return a != null && b != null && a > 0 && b > 0 ? (a / b - 1) * 100 : null;
}

// closes oldest first → each close's fall from the highest close of the last 252 bars (itself counted), in % (≤ 0) · null
// before 252 closes — the engine's drawPct (system-trading-engine.js dipFacts), the same arithmetic
function drawsOf(closes) {
  const H = E.DIP.HIGH_BARS, n = closes.length, out = new Array(n).fill(null);
  for (let i = H - 1; i < n; i++) {
    let hi = 0;
    for (let k = i - H + 1; k <= i; k++) if (closes[k] > hi) hi = closes[k];
    out[i] = hi > 0 ? (closes[i] / hi - 1) * 100 : null;
  }
  return out;
}

// [{ date, zone, draw? }] oldest first, frac (the dip's share of the slot — a number above 0 = the stock may take a dip,
// anything else = it never does: grade C, a stock the copy does not grade A / B, or no slots given) →
// { held: "none" | "half" | "full" | "dip", events: [{ date, kind, keep?, fromDip? }] }
//   main part: nothing + BUY → BUY (full) · half + BUY → TOPUP · full + REDUCE → REDUCE (half) · held + SELL → SELL
//   each day, in order:
//   1) a dip signalled yesterday fills today: its fill day (since) · a close above SMA 200 (any zone but SELL) on a later
//      day arms it · a dip sold yesterday: today is its exit day — the reset starts over
//   2) the main rule — SELL with an armed dip: everything goes (SELL, or DIPSELL when the dip is all that is held) · SELL
//      with a dip not armed: the main part goes, the dip stays (keep: true) · BUY with only a dip held: TOPUP to the full slot
//      (fromDip: true — nothing was halved, final review M3)
//   3) the reset: a close above the −35% line on or after the exit day
//   4) the dip: held nothing at all when the day began, no signal today, a slot, the close at or under the −35% line, the reset met
function walk(days, frac) {
  const canDip = finite(frac) != null && frac > 0, LINE = -E.DIP.DRAW;
  let main = "none", dip = null, sold = false, reset = true;
  const events = [];
  (Array.isArray(days) ? days : []).forEach((d) => {
    if (!isObj(d) || typeof d.date !== "string") return;
    const draw = finite(d.draw);
    if (dip) {
      if (dip.since == null) dip.since = d.date;
      else if (d.zone && d.zone !== "SELL") dip.armed = true;
    }
    if (sold) { sold = false; reset = false; }
    const heldNothing = main === "none" && !dip;
    let ev = null;
    if (d.zone === "SELL") {
      if (dip && dip.armed) { ev = { date: d.date, kind: main !== "none" ? "SELL" : "DIPSELL" }; main = "none"; dip = null; sold = true; }
      else if (main !== "none") { ev = dip ? { date: d.date, kind: "SELL", keep: true } : { date: d.date, kind: "SELL" }; main = "none"; }
    } else if (d.zone === "REDUCE" && main === "full") { ev = { date: d.date, kind: "REDUCE" }; main = "half"; }
    else if (d.zone === "BUY" && heldNothing) { ev = { date: d.date, kind: "BUY" }; main = "full"; }
    else if (d.zone === "BUY" && (main === "half" || (main === "none" && dip))) { ev = main === "half" ? { date: d.date, kind: "TOPUP" } : { date: d.date, kind: "TOPUP", fromDip: true }; main = "full"; }
    if (!reset && !sold && draw != null && draw > LINE) reset = true;
    if (!ev && heldNothing && canDip && reset && draw != null && draw <= LINE) { ev = { date: d.date, kind: "DIP" }; dip = { since: null, armed: false }; }
    if (ev) events.push(ev);
  });
  return { held: main !== "none" ? main : dip ? "dip" : "none", events };
}

// one stock's final closes ([[date, close]] oldest first), frac (its dip slot — see walk) → { ticker, date, close, roc, zone, held, event, eventBars, note }
//   roc: ROC 63 of the newest close in % (raw, null with fewer than 64 closes)
//   eventBars: closes from the newest signal's bar to the newest bar, both counted (null with no signal)
//   note: no-data (no closes) · short (no SMA 200 yet)
function rowOf(ticker, series, frac) {
  const r = { ticker, date: null, close: null, roc: null, zone: null, held: "none", event: null, eventBars: null, note: null };
  const s = Array.isArray(series) ? series : [];
  if (!s.length) { r.note = "no-data"; return r; }
  const closes = s.map((p) => p[1]), n = closes.length;
  r.date = s[n - 1][0]; r.close = closes[n - 1]; r.roc = rocOf(closes);
  const zones = zonesOf(closes), draws = finite(frac) != null && frac > 0 ? drawsOf(closes) : null;
  const days = [];
  for (let i = 0; i < n; i++) { if (zones[i]) days.push({ date: s[i][0], zone: zones[i], draw: draws ? draws[i] : null }); }
  if (!days.length) { r.note = "short"; return r; }
  r.zone = days[days.length - 1].zone;
  const w = walk(days, frac);
  r.held = w.held;
  r.event = w.events.length ? w.events[w.events.length - 1] : null;
  if (r.event) { for (let i = n - 1; i >= 0; i--) if (s[i][0] === r.event.date) { r.eventBars = n - i; break; } }
  return r;
}

// ซื้อ / เติมกลับ / ซื้อ Dip · ลด 50% · ขาย / ขาย Dip — inside a group by ROC 63 (the user, 2026-12-23): ซื้อ / เติมกลับ highest first (the
// strongest push), ลด 50% / ขาย lowest first (the weakest) · a signal with no ROC after those with one · then A–Z
const GROUP = { BUY: 0, TOPUP: 0, DIP: 0, REDUCE: 1, SELL: 2, DIPSELL: 2 };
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

// ---------------------------------------------------------------- the track record
// One stock's slot from its first close, as the system would have traded it: it starts as 1 in cash · a signal fills at the
// close of the next bar (none yet = not filled) paying FEE of the size: ซื้อ / เติมกลับ = all the slot's cash in · ลด 50% =
// half the shares out (never below the dip's) · ขาย = all out (keep: all but the dip's) · ซื้อ Dip = frac of the slot's cash
// in (held nothing, so the whole slot is cash) · ขาย Dip = all out. Idle cash earns nothing.
// series [[date, close]] oldest first, frac (the dip slot — see walk) → { dates, closes, values, fills: [{ i, kind }], held, zoned }
//   held = the walk's position after the newest signal (what the page says the system holds) · zoned = it has a 7C zone
function simulate(series, frac) {
  const s = (Array.isArray(series) ? series : []).filter((p) => Array.isArray(p) && typeof p[0] === "string" && finite(p[1]) != null && p[1] > 0);
  const dates = s.map((p) => p[0]), closes = s.map((p) => p[1]);
  const canDip = finite(frac) != null && frac > 0;
  const zones = zonesOf(closes), draws = canDip ? drawsOf(closes) : null, days = [], at = new Map();
  dates.forEach((d, i) => { at.set(d, i); if (zones[i]) days.push({ date: d, zone: zones[i], draw: draws ? draws[i] : null }); });
  const w = walk(days, frac), fillAt = new Map();
  w.events.forEach((e) => { const i = at.get(e.date); if (i != null && i + 1 < closes.length) fillAt.set(i + 1, e); });
  let cash = 1, shares = 0, dipShares = 0;
  const values = new Array(closes.length), fills = [];
  for (let j = 0; j < closes.length; j++) {
    const px = closes[j], e = fillAt.get(j), kind = e ? e.kind : null;
    if (kind === "BUY" || kind === "TOPUP") { shares += (cash * (1 - FEE)) / px; cash = 0; }
    else if (kind === "DIP") { const put = cash * frac, got = (put * (1 - FEE)) / px; shares += got; dipShares += got; cash -= put; }
    else if (kind === "REDUCE") { const keep = Math.max(dipShares, shares / 2); cash += (shares - keep) * px * (1 - FEE); shares = keep; }
    else if (kind === "SELL" && e.keep) { cash += (shares - dipShares) * px * (1 - FEE); shares = dipShares; }
    else if (kind === "SELL" || kind === "DIPSELL") { cash += shares * px * (1 - FEE); shares = 0; dipShares = 0; }
    if (kind) fills.push({ i: j, kind });
    values[j] = cash + shares * px;
  }
  return { dates, closes, values, fills, held: w.held, zoned: days.length > 0 };
}
// the index of the last date on or before `day` (-1 when none)
function lastOn(dates, day) {
  let lo = 0, hi = dates.length - 1, out = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= day) { out = mid; lo = mid + 1; } else hi = mid - 1; }
  return out;
}
// { series: { T: [[date, close]] }, qqq: [[date, close]] | null, asOf, dips?: { T: frac } (each stock's dip slot — see walk) } →
// { fee, live, held, of, periods: [{ key: "live", from, to, n, sys, hold, qqq, ddSys, ddHold, ddQqq, trades, curve: [[date, sys, hold, qqq]] }] } | null
//   one window: from LIVE_FROM to asOf (p7c-5 — the back-tested windows are gone) · it starts at each stock's last close on or
//   before LIVE_FROM, holding what the system held then (no entry fee) · a stock with no close by then is left out of it (n
//   counts the rest) · system = the average of value ÷ start value · hold = the average of close ÷ start close · qqq = the
//   index's (BENCHMARK) close ÷ its start close (null without a close on the window's last day) · returns and curve values
//   rounded to 4 places (display) · dd = the deepest fall from a running peak (≤ 0)
function trackRecord(input) {
  if (!isObj(input) || !isObj(input.series)) return null;
  const dips = isObj(input.dips) ? input.dips : {};
  const sims = Object.keys(input.series).sort().map((tk) => simulate(input.series[tk], own(dips, tk) ? dips[tk] : null)).filter((x) => x.zoned);
  if (!sims.length) return null;
  let asOf = typeof input.asOf === "string" ? input.asOf : null;
  if (!asOf) sims.forEach((x) => { const d = x.dates[x.dates.length - 1]; if (!asOf || d > asOf) asOf = d; });
  const qs = (Array.isArray(input.qqq) ? input.qqq : []).filter((p) => Array.isArray(p) && typeof p[0] === "string" && finite(p[1]) != null && p[1] > 0);
  const q = qs.length ? { dates: qs.map((p) => p[0]), closes: qs.map((p) => p[1]) } : null;
  function periodOf(key, from) {
    if (!from) return null;
    const members = sims.map((s) => ({ s, b: lastOn(s.dates, from) })).filter((x) => x.b >= 0);
    if (!members.length) return null;
    const days = new Set();
    members.forEach((x) => { for (let i = x.b + 1; i < x.s.dates.length; i++) if (x.s.dates[i] <= asOf) days.add(x.s.dates[i]); });
    const list = Array.from(days).sort(), ptr = members.map((x) => x.b);
    // the index line needs a close on the window's last day (no close after the start yet → the stocks' newest start close):
    // closes that stop earlier (its newest row missing, or it ended before the window) would be measured to an earlier day, or
    // read 0.0% · DD 0.0% — so its numbers are null (the page says ไม่มีข้อมูล · the answer gets the short cache) — p7c-3 review
    const end = list.length ? list[list.length - 1] : members.reduce((m, x) => (x.s.dates[x.b] > m ? x.s.dates[x.b] : m), "");
    const qb = q ? lastOn(q.dates, from) : -1, qe = q ? lastOn(q.dates, end) : -1;
    const hasQ = qb >= 0 && qe >= 0 && q.dates[qe] === end;
    let qp = qb, sys = 1, hold = 1, qv = hasQ ? 1 : null;
    const peak = { s: 1, h: 1, q: 1 }, dd = { s: 0, h: 0, q: 0 };
    const curve = [[from, 1, 1, hasQ ? 1 : null]];
    list.forEach((d) => {
      let ss = 0, hh = 0;
      members.forEach((x, k) => {
        const s = x.s;
        while (ptr[k] + 1 < s.dates.length && s.dates[ptr[k] + 1] <= d) ptr[k] += 1;
        ss += s.values[ptr[k]] / s.values[x.b];
        hh += s.closes[ptr[k]] / s.closes[x.b];
      });
      sys = ss / members.length; hold = hh / members.length;
      if (hasQ) { while (qp + 1 < q.dates.length && q.dates[qp + 1] <= d) qp += 1; qv = q.closes[qp] / q.closes[qb]; }
      peak.s = Math.max(peak.s, sys); dd.s = Math.min(dd.s, sys / peak.s - 1);
      peak.h = Math.max(peak.h, hold); dd.h = Math.min(dd.h, hold / peak.h - 1);
      if (hasQ) { peak.q = Math.max(peak.q, qv); dd.q = Math.min(dd.q, qv / peak.q - 1); }
      curve.push([d, r4(sys), r4(hold), hasQ ? r4(qv) : null]);
    });
    let trades = 0;
    members.forEach((x) => x.s.fills.forEach((f) => { if (f.i > x.b && x.s.dates[f.i] <= asOf) trades += 1; }));
    return { key, from, to: list.length ? list[list.length - 1] : from, n: members.length,
      sys: r4(sys - 1), hold: r4(hold - 1), qqq: hasQ ? r4(qv - 1) : null,
      ddSys: r4(dd.s), ddHold: r4(dd.h), ddQqq: hasQ ? r4(dd.q) : null, trades, curve };
  }
  const periods = [periodOf("live", LIVE_FROM)].filter(Boolean);
  return { fee: FEE, live: LIVE_FROM, held: sims.filter((x) => x.held !== "none").length, of: sims.length, periods };
}

function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

// the settings copy's grades → each stock's dip slot (server only: grades never leave). The same reading as the full page's
// (system-trading-store.js cleanConfig): a grade = a name of 1–6 characters (once, any case) with a target above 0 up to 100 ·
// none valid → the engine's defaults · a stock's grade = gradeOf's when that grade exists, else the engine's own for it,
// else the last grade · only grades named exactly as the engine's E.DIP.GRADES (A, B) take a dip →
// { T: min(1, 4 ÷ its target) }
function capOf(v) {
  if (typeof v !== "number" && typeof v !== "string") return null;
  const t = String(v).trim();
  if (t === "") return null;
  const x = Number(t);
  return Number.isFinite(x) && x > 0 && x <= 100 ? x : null;
}
function dipSlotsOf(config, tickers) {
  const c = isObj(config) ? config : {}, grades = [];
  (Array.isArray(c.grades) ? c.grades : []).forEach((g) => {
    if (!isObj(g) || typeof g.name !== "string") return;
    const name = g.name.trim(), cap = capOf(g.cap);
    if (name === "" || name.length > 6 || cap == null || grades.some((x) => x.name.toUpperCase() === name.toUpperCase())) return;
    grades.push({ name, cap });
  });
  if (!grades.length) E.DEFAULT_GRADES.forEach((g) => grades.push({ name: g.name, cap: g.cap }));
  const idx = (name) => { const want = String(name).toUpperCase(); for (let i = 0; i < grades.length; i++) if (grades[i].name.toUpperCase() === want) return i; return -1; };
  const stored = isObj(c.gradeOf) ? c.gradeOf : {}, dflt = {};
  E.WATCHLIST.forEach((w) => { dflt[w.ticker] = w.grade; });
  const out = {};
  (Array.isArray(tickers) ? tickers : []).forEach((tk) => {
    if (typeof tk !== "string" || own(out, tk)) return;
    let i = own(stored, tk) && typeof stored[tk] === "string" ? idx(stored[tk]) : -1;
    if (i < 0 && own(dflt, tk)) i = idx(dflt[tk]);
    const g = grades[i < 0 ? grades.length - 1 : i];
    if (E.DIP.GRADES.indexOf(g.name) >= 0) out[tk] = Math.min(1, E.DIP.SIZE / g.cap);
  });
  return out;
}

function cleanTickers(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((tk) => { if (typeof tk === "string" && TICKER_RE.test(tk) && out.indexOf(tk) < 0 && out.length < MAX_TICKERS) out.push(tk); });
  return out;
}

// { tickers, data: { T: { bars, fetchedAt, error } }, now (ms), benchmark?: { bars, fetchedAt } (BENCHMARK), dips?: { T: frac } } →
// { asOf, count, signals: [{ ticker, kind, date, day, close, roc, keep?, fromDip? }], quiet, stale, short, failed, track }
//   keep: true on a ขาย that leaves the dip held (not armed yet) · fromDip: true on a เติมกลับ of a stock held only as a dip
//   each bar counts once final at the time it was fetched (else `now`) · failed = no closes at all (a fetch that failed
//   or answered nothing usable) · stale = closes stop before asOf · short = no SMA 200 yet · quiet = no signal in days 1–3
function compute(input) {
  input = isObj(input) ? input : {};
  const tickers = cleanTickers(input.tickers), data = isObj(input.data) ? input.data : {}, dips = isObj(input.dips) ? input.dips : {};
  const now = finite(input.now) != null ? input.now : Date.now();
  function closesOf(d) {
    d = isObj(d) ? d : {};
    const at = Date.parse(d.fetchedAt);
    return E.cleanSeries(d.bars, Number.isFinite(at) ? at : now);
  }
  const seriesOf = {};
  const rows = tickers.map((tk) => { seriesOf[tk] = closesOf(data[tk]); return rowOf(tk, seriesOf[tk], own(dips, tk) ? dips[tk] : null); });
  let asOf = null;
  rows.forEach((r) => { if (r.date && (asOf == null || r.date > asOf)) asOf = r.date; });
  const out = { asOf, count: tickers.length, signals: [], quiet: [], stale: [], short: [], failed: [] };
  rows.forEach((r) => {
    if (r.note === "no-data") { out.failed.push(r.ticker); return; }
    if (r.date < asOf) { out.stale.push(r.ticker); return; }
    if (r.note === "short") { out.short.push(r.ticker); return; }
    const day = r.event ? r.eventBars : null;
    if (day != null && day >= 1 && day <= ALERT_DAYS) {
      const sig = { ticker: r.ticker, kind: r.event.kind, date: r.event.date, day, close: r.close, roc: r.roc };
      if (r.event.keep) sig.keep = true;
      if (r.event.fromDip) sig.fromDip = true;
      out.signals.push(sig);
    }
    else out.quiet.push(r.ticker);
  });
  // ordered on the raw ROC, then rounded to 2 places for the page
  out.signals = sortSignals(out.signals).map((s) => Object.assign({}, s, { roc: s.roc == null ? null : Math.round(s.roc * 100) / 100 }));
  ["quiet", "stale", "short", "failed"].forEach((k) => out[k].sort());
  // the track record: every stock with closes (the failed ones have none) · the index line = input.benchmark ({ bars, fetchedAt }) of BENCHMARK
  const picked = {};
  tickers.forEach((tk) => { if (seriesOf[tk].length) picked[tk] = seriesOf[tk]; });
  const bench = input.benchmark ? closesOf(input.benchmark) : [];
  out.track = asOf ? trackRecord({ series: picked, qqq: bench.length ? bench : null, asOf, dips }) : null;
  if (out.track) out.track.bench = BENCHMARK;
  return out;
}

// ---------------------------------------------------------------- GET /api/ohlc?mode=7c (api/ohlc.js hands it here)
// No password: the page is public. The stock list is the System Daily Trading settings copy (?doc=sdt, row
// sdt_settings_main) — its `tickers`, and (p7c-6) its grades / gradeOf for the dip slots, are read; holdings, weights and
// grades never leave. One answer per CDN window
// (15 minutes), so everyone sees the same signals.
const SDT_STATE_ID = "sdt_settings_main";
// closes are fetched from HISTORY_DAYS before LIVE_FROM — a fixed day (13 Oct 2024), not one that slides with today: the system's
// position on 22 Dec, where the track record opens, is then worked out from the same closes every day, and 22 Dec never drops out
// of reach (the old 800-days-back-from-today window lost it ~2029) · a clock before LIVE_FROM still gets HISTORY_DAYS of closes
const HISTORY_DAYS = 800;
function historyStart(nowMs) {
  const live = Date.parse(`${LIVE_FROM}T00:00:00Z`);
  return new Date(Math.min(live, nowMs) - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10);
}
const PARALLEL = 6;
const CACHE_OK = "s-maxage=900, stale-while-revalidate=86400";
const CACHE_ERR = "s-maxage=60";

function send(res, status, payload, cache) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", cache);
  res.end(JSON.stringify(payload));
}
// the settings copy: from Supabase when it is configured, else the local server's file (.local-data/sdt-settings.json)
async function readDocDefault() {
  const url = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, ""), key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const schema = process.env.SUPABASE_SCHEMA || "portfolio_dashboard";
    const response = await fetch(`${url}/rest/v1/app_state?id=eq.${SDT_STATE_ID}&select=data`, {
      headers: { apikey: key, authorization: `Bearer ${key}`, "accept-profile": schema }
    });
    if (!response.ok) throw new Error("settings read failed: " + response.status);
    const rows = await response.json();
    return Array.isArray(rows) && rows[0] ? rows[0].data || null : null;
  }
  const fs = require("fs"), path = require("path");
  const dir = process.env.LOCAL_DATA_DIR ? path.resolve(process.env.LOCAL_DATA_DIR) : path.join(__dirname, "..", ".local-data");
  const file = path.join(dir, "sdt-settings.json");
  if (!fs.existsSync(file)) return null;
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  return isObj(parsed) ? parsed.data || null : null;
}
// prices straight from Yahoo, no cache file: the provider's cached path reads and rewrites one file holding every symbol on
// each call (117 MB on the local server — ~3 s a stock, one after another). A stock Yahoo has not closed yet is stale.
function defaultDeps() {
  const { fetchYahooBars } = require("./backtest/marketDataProvider");
  return {
    readDoc: readDocDefault,
    getBars: (tk) => {
      const end = new Date().toISOString().slice(0, 10), start = historyStart(Date.now());
      return fetchYahooBars(tk, start, end);
    },
    now: () => Date.now()
  };
}
const CACHE_BAD_QUERY = "s-maxage=3600";
const MEMO_MS = 5 * 60 * 1000;

// the page asks exactly /api/ohlc?mode=7c — anything else (an extra or repeated parameter) would be a new CDN entry
// that works the whole list out again, so it is turned away before anything is read or fetched
function onlyMode7c(req) {
  let params;
  try { params = new URL(String((req && req.url) || ""), "http://local").searchParams; } catch (error) { return false; }
  const keys = Array.from(params.keys());
  return keys.length === 1 && keys[0] === "mode" && params.get("mode") === "7c";
}

// deps { readDoc() → doc | null, getBars(ticker) → { bars, fetchedAt, error }, now() → ms } → async (req, res)
//   GET / HEAD only (no method = GET) · a full answer (every stock fetched) is kept 5 minutes in this instance, so a warm
//   instance behind a CDN miss answers from memory · a partial one is cached 60 s · none at all = 503, never cached
function makeHandler(deps) {
  let memo = null;
  return async function (req, res) {
    const method = String((req && req.method) || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      res.setHeader("allow", "GET, HEAD");
      send(res, 405, { ok: false, error: "method-not-allowed" }, "no-store");
      return;
    }
    if (!onlyMode7c(req)) { send(res, 400, { ok: false, error: "bad-query" }, CACHE_BAD_QUERY); return; }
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
    const config = isObj(doc) && isObj(doc.config) ? doc.config : {};
    const tickers = cleanTickers(config.tickers), dips = dipSlotsOf(config, tickers);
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
    // BENCHMARK (QQQM) for the track record's comparison line, alongside the list (reused when the list has it) — a failure only drops the line
    const benchP = !tickers.length ? Promise.resolve(null) : tickers.indexOf(BENCHMARK) >= 0 ? null
      : Promise.resolve().then(() => deps.getBars(BENCHMARK)).then((d) => d, () => null);
    await Promise.all(workers);
    const benchmark = !tickers.length ? null : benchP ? await benchP : data[BENCHMARK];
    const r = compute({ tickers, data, now, benchmark, dips });
    if (r.count > 0 && r.asOf == null) { send(res, 503, { ok: false, error: "prices-unavailable" }, "no-store"); return; }
    const body = JSON.stringify({ ok: true, v: 1, version: VERSION, computedAt: new Date(now).toISOString(), asOf: r.asOf, count: r.count,
      signals: r.signals, quiet: r.quiet, stale: r.stale, short: r.short, failed: r.failed, track: r.track });
    // every stock fetched and, with a track record, its index line too — anything less is cached briefly and not kept in memory
    const benchOk = !r.track || r.track.periods.every((p) => p.qqq != null);
    const full = r.failed.length === 0 && benchOk;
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

module.exports = { VERSION, ALERT_DAYS, KINDS, TICKER_RE, MAX_TICKERS, FEE, LIVE_FROM, BENCHMARK, HISTORY_DAYS, historyStart, walk, zonesOf, drawsOf, rowOf,
  sortSignals, simulate, trackRecord, cleanTickers, dipSlotsOf, compute, makeHandler, handle };
