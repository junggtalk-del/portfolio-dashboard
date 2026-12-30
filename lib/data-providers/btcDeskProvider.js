"use strict";

// ESP32 desk display summary (2026-11-29) — ~1–2 KB of JSON, in two layers served by api/bitcoin.js:
//   ?lt=deskcore (buildDesk, CDN 10 min) reads OUR OWN cached endpoints (the merged /api/bitcoin · ?lt=history ·
//     ?lt=bgeo&m=<4 LTH keys>) so the CDN keeps BGeometrics a once-a-day pull, then runs the WEBSITE'S OWN panel model
//     (public/btc-lt-panel.js + btc-lt-signal.js, in a vm with a window of its own) — the desk shows the same
//     Long-term Signal, 5 answers and history picture.
//   ?lt=desk (buildDeskLive, CDN 30 s) = that core + the price fetched NOW from Binance's 24 h ticker — the board asks
//     every 2 minutes, so its price is never more than ~3 minutes old while the heavy model runs once per 10 minutes.
// The Valuation Zone (question 5) uses the page's rule from bitcoin-monitor-page.js cycleZoneOf (on-chain branch);
// the Intelligence cycle lives only in the browser, so the desk's question 5 rests on the zone alone.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { fetchBinanceTicker24h } = require("./binanceBtcProvider");
const NasdaqTrend = require("../../public/nasdaq-trend-engine.js");

const LTH_KEYS = ["lthRealizedPrice", "activeInvestorPrice", "lthSopr", "lthSupply"];
const TIMEOUT_MS = 20000;
const THIN_EPISODES = 3, THIN_DAYS = 60;   // the panel's floor: below it the page draws no picture
const ZONE_TH = { deep: "โซนสะสมลึก", accum: "โซนสะสม", recovery: "โซนฟื้นตัว", expansion: "โซนขาขึ้น", overheated: "โซนร้อนเกินไป" };

// the browser files are read on the first desk request, not when api/bitcoin.js loads: a deploy that lacks them costs
// the desk its signal parts (buildDesk catches the throw), never the whole Bitcoin function the page also reads
let PANEL = null;
function panel() {
  if (!PANEL) {
    const ctx = { console };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../../public/btc-lt-signal.js"), "utf8"), ctx, { filename: "btc-lt-signal.js" });
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../../public/btc-lt-panel.js"), "utf8"), ctx, { filename: "btc-lt-panel.js" });
    PANEL = ctx.BtcLtPanel;
  }
  return PANEL;
}

function num(x) { return typeof x === "number" && isFinite(x) ? x : null; }
function round(v, d) { const f = Math.pow(10, d); return Math.round(v * f) / f; }
function metric(m, k) { return m && m[k] ? num(m[k].value) : null; }

async function getJson(url) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetch(url, { headers: { accept: "application/json" }, signal: ctl ? ctl.signal : undefined });
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) { return null; } finally { if (timer) clearTimeout(timer); }
}

// bitcoin-monitor-page.js cycleZoneOf — the on-chain part (MVRV-Z / MVRV ratio / NUPL); no on-chain value → null
function zoneOf(m) {
  const z = metric(m, "mvrvZScore"), r = metric(m, "mvrvRatio"), n = metric(m, "nupl");
  if ((z != null && z < 0) || (r != null && r < 1) || (n != null && n < 0)) return "deep";
  if (n != null) return n < 0.25 ? "accum" : n < 0.5 ? "recovery" : n < 0.75 ? "expansion" : "overheated";
  if (z != null) return z < 2 ? "accum" : z < 3.5 ? "recovery" : z < 5 ? "expansion" : "overheated";
  if (r != null) return r < 2 ? "accum" : r < 3.5 ? "recovery" : "expansion";
  return null;
}
// the panel's upOf — never 0 or 100 unless exactly that
function upOf(p) { return p <= 0 ? 0 : p >= 100 ? 100 : Math.min(99, Math.max(1, Math.round(p))); }

function historyState(h) {
  if (!h || typeof h !== "object") return { series: {}, sources: {}, error: "unavailable", loading: false };
  const series = {}, sources = {};
  ["coinMetrics", "blockchain"].forEach((s) => {
    const x = h[s] || {};
    if (x.ok === true && x.series) Object.keys(x.series).forEach((k) => { series[k] = x.series[k]; });
    sources[s] = { at: x.ok === true ? h.at || null : null, ok: x.ok === true, error: x.ok === true ? null : x.error || "unavailable", asOf: x.asOf || null };
  });
  return { at: h.at || null, series, sources, error: null, loading: false };
}

// The desk's Nasdaq block (2026-11-29) — the /nasdaq-trend page's own engine on our own cached routes: 5 index series
// through /api/ohlc (CDN 5 min) + this month and the 6 before of CBOE put/call through /api/market-risk?mode=pc.
// → NasdaqTrend.deskBlock(rows, 126) · null when NDX has too few bars for a 200-day line across 126 days.
const NQ_SYMS = [["ndx", "^NDX"], ["vix", "^VIX"], ["vxn", "^VXN"], ["vvix", "^VVIX"], ["vix3m", "^VIX3M"]];
const NQ_DAYS = 520, NQ_ROWS = 126, NQ_MIN_BARS = 326, NQ_PC_MONTHS = 7;
const SIG_WAIT_MS = 5000;  // the page-8 signals block never holds the board's request longer than this (DESK_SIG_WAIT_MS overrides)
const NQ_WAIT_MS = 8000;   // the Nasdaq block never holds the Bitcoin parts longer than this (DESK_NQ_WAIT_MS overrides, e.g. tests)
function monthsBack(k) {
  const out = [], d = new Date();
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  for (let i = 0; i < k; i++) { out.push(y + "-" + String(m + 1).padStart(2, "0")); m--; if (m < 0) { m = 11; y--; } }
  return out;
}
async function buildNasdaqDesk(base) {
  const [bars, pcs] = await Promise.all([
    Promise.all(NQ_SYMS.map((s) => getJson(base + "/api/ohlc?symbol=" + encodeURIComponent(s[1]) + "&days=" + NQ_DAYS))),
    Promise.all(monthsBack(NQ_PC_MONTHS).map((m) => getJson(base + "/api/market-risk?mode=pc&m=" + m)))
  ]);
  const s = {};
  NQ_SYMS.forEach((sym, i) => { s[sym[0]] = NasdaqTrend.fromBars(bars[i] && bars[i].bars); });
  if (s.ndx.length < NQ_MIN_BARS) return null;
  s.pc = [].concat(...pcs.map((j) => (j && j.ok && Array.isArray(j.days) ? j.days : [])));
  return NasdaqTrend.deskBlock(NasdaqTrend.align(s), NQ_ROWS);
}

// { v, at, btc: { p, ch, t, sp, lo, hi, d }, fg, mz, nupl, rsi, vs200, sma, lt, q, acc, zone, asOf, nq } · null when nothing
// could be read · btc.t = the price's time (unix seconds): here, when the merged data fetched it · nq = the Nasdaq block
async function buildDesk(base) {
  const urls = [base + "/api/bitcoin", base + "/api/bitcoin?lt=history"].concat(LTH_KEYS.map((k) => base + "/api/bitcoin?lt=bgeo&m=" + k));
  let nqTimer = null;
  const nqP = Promise.race([buildNasdaqDesk(base).catch(() => null),
    new Promise((resolve) => { nqTimer = setTimeout(() => resolve(null), Number(process.env.DESK_NQ_WAIT_MS) || NQ_WAIT_MS); })])
    .finally(() => clearTimeout(nqTimer));
  const got = await Promise.all(urls.map(getJson));
  const merged = got[0], hist = got[1], bg = got.slice(2);
  if (!merged && !hist && bg.every((x) => !x)) return null;

  const m = (merged && merged.metrics) || {};
  const price = metric(m, "price"), priceDate = m.price && m.price.date ? m.price.date : null;
  const closes = merged && merged.history && Array.isArray(merged.history.closes) ? merged.history.closes.filter((x) => num(x) != null) : [];
  const fetchedMs = merged && merged.fetchedAt ? Date.parse(merged.fetchedAt) : NaN;
  let btc = null;
  if (price != null) {
    const sp = closes.slice(-60).map((x) => Math.round(x));
    const prev = closes.length >= 2 ? closes[closes.length - 2] : null;
    btc = { p: price, ch: prev ? round((price / prev - 1) * 100, 2) : null, t: Number.isFinite(fetchedMs) ? Math.floor(fetchedMs / 1000) : null,
      sp, lo: sp.length ? Math.min.apply(null, sp) : null, hi: sp.length ? Math.max.apply(null, sp) : null, d: priceDate };
  }
  const sma = metric(m, "sma200"), rsi = metric(m, "rsi14"), mz = metric(m, "mvrvZScore"), nupl = metric(m, "nupl");

  const series = {};
  let lthAsOf = null;
  LTH_KEYS.forEach((k, i) => {
    const b = bg[i];
    if (b && b.ok === true && Array.isArray(b.series) && b.series.length) { series[k] = b.series; if (!lthAsOf || b.date > lthAsOf) lthAsOf = b.date; }
  });
  const zone = zoneOf(m);
  const today = new Date().toISOString().slice(0, 10);
  let M = null;
  try {
    M = panel().model({
      onchain: { series, metrics: {}, fetchedAt: null, error: null, loading: false },
      history: historyState(hist),
      livePrice: price != null ? { value: price, at: priceDate, source: (m.price && m.price.source) || null } : null,
      valuationZone: zone ? { key: zone, thai: ZONE_TH[zone] } : null,
      intelCycle: null,
      today
    });
  } catch (e) { M = null; }

  const sig = M && M.signal;
  const lt = sig && num(sig.total) != null ? { s: sig.total, k: sig.state && sig.state.key ? sig.state.key : null, d30: M.trend && num(M.trend.delta) != null ? M.trend.delta : null } : null;
  const q = M && Array.isArray(M.answers) ? M.answers.map((a) => ({ id: a.id, s: num(a.score), t: a.tone || "gray", a: a.a || "" })) : [];
  let acc = null;
  const core = M && M.hist && M.hist.core;
  const rows = core && Array.isArray(core.rows) ? core.rows : [];
  const last = rows.length ? rows[rows.length - 1] : null;
  const bs = last && core.backtest && core.backtest.byState ? core.backtest.byState[last[2]] : null;
  if (last && bs) {
    const r = bs.h365 && num(bs.h365.n) > 0 && num(bs.h365.posPct) != null ? bs.h365 : null;
    const eps = num(bs.episodes);
    acc = { k: last[2], d: last[0], up: r ? upOf(r.posPct) : null, med: r && num(r.median) != null ? round(r.median, 3) : null,
      dd: r && num(r.medianMaxDD) != null ? round(r.medianMaxDD, 3) : null, eps, n: r ? r.n : 0,
      thin: !r || (eps != null && eps < THIN_EPISODES) || r.n < THIN_DAYS };
  }

  return {
    v: 1, at: new Date().toISOString(), btc,
    fg: metric(m, "fearGreed"), mz: mz != null ? round(mz, 3) : null, nupl: nupl != null ? round(nupl, 3) : null,
    rsi: rsi != null ? round(rsi, 1) : null, vs200: price != null && sma ? round((price / sma - 1) * 100, 1) : null, sma: sma ? round(sma, 2) : null,
    lt, q, acc, zone,
    asOf: { price: priceDate, cm: hist && hist.coinMetrics ? hist.coinMetrics.asOf || null : null, bc: hist && hist.blockchain ? hist.blockchain.asOf || null : null, lth: lthAsOf },
    nq: await nqP
  };
}

// ?lt=desk — the board's one request: the cached core (through our CDN) + the price fetched now. Ticker down → the
// core's own price with ITS time (the board prints the time, so it never claims a fresh price) · core down → null
// (502: the board keeps its last screen — a bare price would blank the other pages)
// + `sig` (2026-12-30): the page-8 signals block, ?lt=desksig through our CDN (deskSignalsProvider) · unreadable or not
// v 1 → no `sig` key (the board keeps the block it has and judges its age itself) — the desk never fails because of it
async function buildDeskLive(base) {
  let sigTimer = null;
  const sigP = Promise.race([getJson(base + "/api/bitcoin?lt=desksig"),
    new Promise((resolve) => { sigTimer = setTimeout(() => resolve(null), Number(process.env.DESK_SIG_WAIT_MS) || SIG_WAIT_MS); })])
    .finally(() => clearTimeout(sigTimer));
  const [core, tick, sig] = await Promise.all([getJson(base + "/api/bitcoin?lt=deskcore"), fetchBinanceTicker24h().catch(() => null), sigP]);
  if (!core || typeof core !== "object" || core.ok === false) return null;
  const out = Object.assign({}, core, { at: new Date().toISOString(), coreAt: core.at || null });
  if (tick) {
    const c = core.btc || { sp: [], lo: null, hi: null };
    out.btc = Object.assign({}, c, { p: tick.price, ch: tick.changePct != null ? round(tick.changePct, 2) : num(c.ch),
      t: Math.floor(tick.closeTime / 1000), d: new Date(tick.closeTime).toISOString().slice(0, 10) });
    if (num(core.sma) != null && core.sma > 0) out.vs200 = round((tick.price / core.sma - 1) * 100, 1);
  }
  delete out.sig;
  if (sig && typeof sig === "object" && sig.v === 1) out.sig = sig;
  return out;
}

module.exports = { buildDesk, buildDeskLive, zoneOf, getJson };
