// ESP32 desk display · the signals block (2026-12-30)
//   node scripts/desk-signals-test.js
// lib/data-providers/deskSignalsProvider.js sigBlock(): the site's own /api/ohlc?mode=8 answer (Model 8 stocks, days
// 1–3) + the BTC / ETH bars run through public/system-trading-crypto.js (the website's crypto card, Model 9 since 2027-01-01) → the small
// `sig` block the board's page 8 shows. Spec: docs/superpowers/specs/2026-12-30-esp32-signal-dial-design.md
// All data below is SYNTHETIC; no network.
"use strict";
var path = require("path");
var ROOT = path.join(__dirname, "..");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
var DAY = 86400000;
function ymd(ms) { return new Date(ms).toISOString().slice(0, 10); }
var C = require(path.join(ROOT, "public/system-trading-crypto.js"));
var P = require(path.join(ROOT, "lib/data-providers/deskSignalsProvider.js"));

// ---- synthetic crypto closes: a long climb, a dip that crosses EMA 12 under EMA 26 (still above SMA 200), then a
// recovery — cut where BTC's BUY run is on its 2nd day; ETH = a gentle climb that never leaves its zone near the end
function wave(n) {
  var out = [];
  for (var i = 0; i < n; i++) {
    var base = 20000 + 40 * i;
    var dip = i > n - 60 && i < n - 25 ? -2500 * Math.sin(Math.PI * (i - (n - 60)) / 35) : 0;
    out.push(base + dip);
  }
  return out;
}
var LAST = Date.parse("2026-12-29T00:00:00Z");
function barsOf(closes, lastMs) {
  return closes.map(function (c, k) { return { date: ymd(lastMs - (closes.length - 1 - k) * DAY), open: c, high: c, low: c, close: c, volume: 1 }; });
}
var NOW = LAST + DAY + 3600000;   // 01:00 UTC the day after the last bar: that bar is final, nothing is stale
function cryptoInput(btcCloses, ethCloses, ethLastMs) {
  return {
    "BTC-USD": { bars: barsOf(btcCloses, LAST), fetchedAt: new Date(NOW).toISOString() },
    "ETH-USD": { bars: barsOf(ethCloses, ethLastMs || LAST), fetchedAt: new Date(NOW).toISOString() }
  };
}
function alertsFor(input) {
  var series = {}, ats = {};
  Object.keys(input).forEach(function (k) { series[k] = input[k].bars; ats[k] = Date.parse(input[k].fetchedAt); });
  return C.alertsOf(C.scan({ series: series, ats: ats, now: NOW }));
}
// find a cut of the wave where BTC's newest alert is BUY on day 2 (the test must hold real Model 9 output, not a guess)
var full = wave(460), btc = null;
for (var cut = 300; cut <= full.length; cut++) {
  var a = alertsFor(cryptoInput(full.slice(0, cut), wave(400).map(function (x) { return x * 0.05; })));
  var b = a.filter(function (x) { return x.ticker === "BTC-USD"; })[0];
  if (b && b.kind === "BUY" && b.bars === 2) { btc = full.slice(0, cut); break; }
}
t("fixture: a cut exists where BTC is on day 2 of a BUY run (real Model 9 output)", !!btc);
var ETH = [];
for (var e = 0; e < 400; e++) ETH.push(1000 + 2 * e);   // steady climb: BUY for months → no alert in days 1–3
var CRYPTO = cryptoInput(btc || full, ETH);
var expCrypto = alertsFor(CRYPTO);
// Model 9 (2027-01-01): the dip's first close with EMA 12 ≤ EMA 26 while still above SMA 200 — the card says SELL (7C said REDUCE)
var bearCut = null;
for (var cut2 = 300; cut2 <= full.length && !bearCut; cut2++) {
  var inp2 = cryptoInput(full.slice(0, cut2), ETH), ser2 = {}, ats2 = {};
  Object.keys(inp2).forEach(function (k) { ser2[k] = inp2[k].bars; ats2[k] = Date.parse(inp2[k].fetchedAt); });
  var row2 = C.scan({ series: ser2, ats: ats2, now: NOW }).rows.filter(function (r) { return r.ticker === "BTC-USD"; })[0];
  if (row2 && row2.zone === "SELL" && row2.conds.ema === false && row2.conds.sma === true && row2.day === 1) bearCut = inp2;
}
t("fixture: a cut exists where BTC turns EMA-down above SMA 200 — SELL on day 1 (real Model 9 output)", !!bearCut);

var M8 = {
  ok: true, v: 1, version: "p8-2", computedAt: new Date(NOW).toISOString(), asOf: "2026-12-29", count: 24,
  signals: [
    { ticker: "NVDA", kind: "BUY", date: "2026-12-29", day: 1, close: 190.5, roc: 12.3 },
    { ticker: "DDOG", kind: "HALFSELL", date: "2026-12-26", day: 2, close: 120.1, roc: -3.2 }
  ],
  quiet: ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "A11", "A12", "A13", "A14", "A15", "A16", "A17", "A18", "A19", "A20"],
  stale: [], short: ["CBRS", "SPCX"], failed: [], qqqOk: true
};
function clone(x) { return JSON.parse(JSON.stringify(x)); }

console.log("== sigBlock: Model 8 stocks + crypto Model 9 → the board's block ==");
var s = P.sigBlock({ m8: M8, crypto: CRYPTO, now: NOW });
t("v 1 · at = now as ISO", s && s.v === 1 && s.at === new Date(NOW).toISOString(), s && { v: s.v, at: s.at });
t("stocks map 1:1 (m 8 · ticker · kind · date · day)", s && JSON.stringify(s.list[0]) === JSON.stringify({ m: "8", t: "NVDA", k: "BUY", d: "2026-12-29", n: 1 }) && s.list[1].k === "HALFSELL" && s.list[1].t === "DDOG" && s.list[1].n === 2, s && s.list);
t("s = ok · asOf · n 24 · j 22 · short · ns 2", s && JSON.stringify(s.s) === JSON.stringify({ ok: true, asOf: "2026-12-29", n: 24, j: 22, short: ["CBRS", "SPCX"], ns: 2 }), s && s.s);
var cr = s ? s.list.filter(function (r) { return r.m === "9"; }) : [];
t("crypto alerts after the stocks · m 9 · t = label · d = since · n = day (the crypto card's own alertsOf)",
  expCrypto.length >= 1 && cr.length === expCrypto.length && s.list.indexOf(cr[0]) === 2 &&
  cr.every(function (r, i) { var x = expCrypto[i]; return r.t === x.label && r.k === x.kind && r.d === x.since && r.n === x.bars; }), { got: cr, exp: expCrypto });
t("BTC's alert is BUY day 2 · ETH (months into its run) has none", cr.length === 1 && cr[0].t === "BTC" && cr[0].k === "BUY" && cr[0].n === 2, cr);
t("c = ok · asOf of the coins", s && s.c && s.c.ok === true && s.c.asOf === "2026-12-29", s && s.c);
t("more 0 when the list fits", s && s.more === 0, s && s.more);

var m2 = clone(M8); m2.stale = ["AAA"]; m2.failed = ["BBB"];
t("…every crypto row is BUY or SELL — never REDUCE (Model 9 has no half step)", cr.length >= 1 && cr.every(function (r) { return r.k === "BUY" || r.k === "SELL"; }), cr);
var sBear = bearCut ? P.sigBlock({ m8: M8, crypto: bearCut, now: NOW }) : null, bearRows = sBear ? sBear.list.filter(function (r) { return r.t === "BTC"; }) : [];
t("BTC's EMA-down day above SMA 200 → one row m 9 · k SELL · n 1 (not REDUCE)", bearRows.length === 1 && bearRows[0].m === "9" && bearRows[0].k === "SELL" && bearRows[0].n === 1, bearRows);
var s2 = P.sigBlock({ m8: m2, crypto: CRYPTO, now: NOW });
t("j leaves out stale + failed + short (24 − 2 − 1 − 1 = 20)", s2 && s2.s.j === 20, s2 && s2.s);
var m3 = clone(M8); m3.short = ["S1", "S2", "S3", "S4", "S5"];
var s3 = P.sigBlock({ m8: m3, crypto: CRYPTO, now: NOW });
t("short capped at 3 names · ns keeps the count", s3 && s3.s.short.length === 3 && s3.s.ns === 5 && s3.s.short[0] === "S1", s3 && s3.s);

var staleEth = cryptoInput(btc || full, ETH, LAST - 3 * DAY);
var s4 = P.sigBlock({ m8: M8, crypto: staleEth, now: NOW });
t("a stale coin (last close 3 days old): c.ok false · no ETH row · BTC rows stay",
  s4 && s4.c.ok === false && !s4.list.some(function (r) { return r.t === "ETH"; }) && s4.list.some(function (r) { return r.t === "BTC"; }), s4 && { c: s4.c, list: s4.list });
var s4b = P.sigBlock({ m8: M8, crypto: { "BTC-USD": CRYPTO["BTC-USD"], "ETH-USD": { bars: [], fetchedAt: null } }, now: NOW });
t("a coin with no closes: c.ok false · the other coin's alert stays", s4b && s4b.c.ok === false && s4b.list.some(function (r) { return r.t === "BTC"; }), s4b && { c: s4b.c, list: s4b.list });

var m5 = clone(M8); m5.signals = [];
for (var i = 0; i < 10; i++) m5.signals.push({ ticker: "T" + i, kind: "BUY", date: "2026-12-29", day: 1, close: 10, roc: 10 - i });
var s5 = P.sigBlock({ m8: m5, crypto: CRYPTO, now: NOW });
t("10 stock signals + 1 coin → 8 rows · more 3 · stocks first", s5 && s5.list.length === 8 && s5.more === 3 && s5.list.every(function (r) { return r.m === "8"; }), s5 && { n: s5.list.length, more: s5.more });

[null, { ok: false }, { ok: true }, { ok: true, asOf: 7 }, "x"].forEach(function (bad) {
  var sb = P.sigBlock({ m8: bad, crypto: CRYPTO, now: NOW });
  t("unusable mode=8 answer " + JSON.stringify(bad) + " → s.ok false · j 0 · crypto still there",
    sb && sb.s.ok === false && sb.s.j === 0 && sb.s.n === 0 && sb.s.asOf === null && sb.list.some(function (r) { return r.m === "9"; }), sb && sb.s);
});

var m6 = clone(M8);
m6.signals = [
  { ticker: "HOLDX", kind: "HOLD", date: "2026-12-29", day: 1 },
  { ticker: "DAY4", kind: "BUY", date: "2026-12-23", day: 4 },
  { ticker: "STR", kind: "BUY", date: "2026-12-29", day: "1" },
  { kind: "SELL", date: "2026-12-29", day: 1 },
  { ticker: "NODATE", kind: "SELL", day: 1 },
  null,
  { ticker: "OK", kind: "REDUCE", date: "2026-12-28", day: 2 }
];
var s6 = P.sigBlock({ m8: m6, crypto: CRYPTO, now: NOW });
t("garbage stock rows ignored (HOLD · day 4 · day \"1\" · no ticker · no date · null) · the good one kept",
  s6 && s6.list.filter(function (r) { return r.m === "8"; }).length === 1 && s6.list[0].t === "OK", s6 && s6.list);

t("nothing readable (no mode=8 answer · no closes for either coin) → null",
  P.sigBlock({ m8: null, crypto: { "BTC-USD": { bars: [] }, "ETH-USD": null }, now: NOW }) === null);
t("missing crypto object → c.ok false, no throw", (function () { var r = P.sigBlock({ m8: M8, now: NOW }); return r && r.c.ok === false && r.s.ok === true; })());
t("no input at all → null, no throw", P.sigBlock() === null && P.sigBlock({}) === null);

// final review (2026-12-30): partly failed answers must not read as "all clear"
// · a coin body cached at 23:55 UTC (that day's bar still open) read at 00:20 UTC: the close that should be there is
//   judged when desksig asks (the card's `asked` rule), so both coins are stale → c.ok false, no coin rows
var late = { bars: barsOf(wave(400), LAST), fetchedAt: new Date(LAST + DAY - 5 * 60000).toISOString() };
var s7 = P.sigBlock({ m8: M8, crypto: { "BTC-USD": late, "ETH-USD": late }, now: LAST + DAY + 20 * 60000 });
t("coins cached before midnight UTC, read after it → c.ok false · no coin rows (judged at the ask, like the card)",
  s7 && s7.c.ok === false && !s7.list.some(function (r) { return r.m === "9" || r.m === "7c"; }), s7 && { c: s7.c, list: s7.list });
// · QQQ missing = mode=8 cannot see half-lot events (its own page warns) → the stock part is not "checked"
var m8q = clone(M8); m8q.qqqOk = false;
var s8 = P.sigBlock({ m8: m8q, crypto: CRYPTO, now: NOW });
t("qqqOk false → s.ok false · asOf, n, j and the stock rows kept",
  s8 && s8.s.ok === false && s8.s.asOf === M8.asOf && s8.s.n === 24 && s8.s.j === 22 && s8.list.some(function (r) { return r.m === "8"; }), s8 && s8.s);
var m8q2 = clone(M8); delete m8q2.qqqOk;
t("qqqOk missing → s.ok false", (function () { var r = P.sigBlock({ m8: m8q2, crypto: CRYPTO, now: NOW }); return r && r.s.ok === false; })());
var m8q3 = clone(M8); m8q3.qqqOk = false; m8q3.count = 0; m8q3.signals = []; m8q3.short = [];
t("an empty list needs no QQQ → s.ok true (the site's own `full` rule)", (function () { var r = P.sigBlock({ m8: m8q3, crypto: CRYPTO, now: NOW }); return r && r.s.ok === true; })());
// · an old mode=8 answer (the CDN keeps a copy up to a day) under a fresh desksig `at` must not pass as fresh
var m8old = clone(M8); m8old.computedAt = new Date(NOW - 6 * 3600000 - 60000).toISOString();
var s9 = P.sigBlock({ m8: m8old, crypto: CRYPTO, now: NOW });
t("mode=8 computed more than 6 h before now → s.ok false · asOf kept", s9 && s9.s.ok === false && s9.s.asOf === M8.asOf, s9 && s9.s);
var m8ok = clone(M8); m8ok.computedAt = new Date(NOW - 6 * 3600000 + 60000).toISOString();
t("mode=8 computed 5 h 59 min before now → s.ok true", (function () { var r = P.sigBlock({ m8: m8ok, crypto: CRYPTO, now: NOW }); return r && r.s.ok === true; })());
var m8nc = clone(M8); delete m8nc.computedAt;
t("mode=8 without computedAt → s.ok false", (function () { var r = P.sigBlock({ m8: m8nc, crypto: CRYPTO, now: NOW }); return r && r.s.ok === false; })());

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
