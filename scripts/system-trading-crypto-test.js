// System Daily Trading — Model 9 signals for BTC + ETH, signal only (public/system-trading-crypto.js)
//   node scripts/system-trading-crypto-test.js
// Spec: docs/superpowers/specs/2026-12-18-sdt-crypto-signals-design.md. The user (2026-12-18): "ต้องการให้มีสัญญาณ
// model7C กับ BTCUSD กับ ETHUSD ด้วย" — picked: signal only (no %, no money, no size) · daily bars every day of the week.
// 2027-01-01 — Model 9 replaces 7C for the coins (docs/superpowers/specs/2027-01-01-model9-crypto-design.md · the user:
// "เพิ่ม model9 สำหรับ btc eth เป็นแบบ ข้อ 1 แล้วให้ btc กับ eth ใช้ model9 แทนไปเลย"): EMA 12 <= EMA 26 sells it all.
// What must stay true:
//   · the indicators of the stocks, on the coin's own daily closes (EMA 12 / EMA 26 / SMA 200 / ROC 63 — one bar = one day)
//   · one zone per coin, whether or not it is held: SELL EMA 12 <= EMA 26 OR Close <= SMA 200 · BUY all three entry
//     conditions · HOLD EMA 12 > EMA 26 above SMA 200 but ROC 63 <= 0 · null = signals not complete · never REDUCE
//   · BUY starts on the engine's entry run · SELL above SMA 200 starts on the engine's reduce run (one run with the SMA break)
//   · the day of a signal is counted by DATE (calendar days, weekends too) — a missing bar does not shift it
//   · an alert lasts days 1–3 and ends when day 4's close is final · no money, no grade, no weight in it · HOLD never alerts
//   · a series that is not data never becomes a price of 0
// Synthetic prices only; no network.
"use strict";
var path = require("path");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
var ST = require(path.join(PUB, "system-trading-engine.js"));
var C = null;
try { C = require(path.join(PUB, "system-trading-crypto.js")); } catch (e) { C = null; }
if (!C) {
  t("public/system-trading-crypto.js loads", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}

// ---- fixtures (the engine test's): closes from (count, step) segments · dates = consecutive CALENDAR days ending LAST
var DAY = 864e5, LAST = "2026-12-14", NOW = Date.parse("2026-12-15T03:00:00Z");
function chain(start, parts) { var out = [], p = start; parts.forEach(function (s) { for (var i = 0; i < s[0]; i++) { p += s[1]; out.push(Math.round(p * 100) / 100); } }); return out; }
function bars(closes, last) {
  var end = Date.parse((last || LAST) + "T00:00:00Z");
  return closes.map(function (c, i) { return { date: new Date(end - (closes.length - 1 - i) * DAY).toISOString().slice(0, 10), close: c }; });
}
function iso(ms) { return new Date(ms).toISOString().slice(0, 10); }
function dms(d) { return Date.parse(d + "T00:00:00Z"); }
var UP = function () { return bars(chain(100, [[288, 1]])); };
var DOWN = function () { return bars(chain(500, [[288, -1]])); };
var EMA_BEAR_ABOVE = function () { return bars(chain(100, [[258, 1], [30, -2]])); };
var EMA_BULL_BELOW = function () { return bars(chain(500, [[258, -1], [30, 2]])); };
var BULL_ROC_NEG = function () { return bars(chain(100, [[225, 1], [30, -2], [33, 0.6]])); };
var SHORT_UP = function () { return bars(chain(100, [[128, 1]])); };
function only(btc, eth, opt) { opt = opt || {}; var s = { "BTC-USD": btc }; if (eth !== undefined) s["ETH-USD"] = eth; return C.scan({ series: s, now: opt.now || NOW, ats: opt.ats }); }
function rowOf(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
// the engine's own runs, on the same closes
function runsOf(b, now) { return ST.indicatorsOf(ST.cleanSeries(b, now || NOW)).runs; }

console.log("== the coins ==");
t("MODEL \"9\" · two coins, fixed: BTC-USD (BTC) · ETH-USD (ETH)", C.MODEL === "9" && JSON.stringify(C.COINS) === JSON.stringify([{ ticker: "BTC-USD", label: "BTC" }, { ticker: "ETH-USD", label: "ETH" }]), C.COINS);
t("isCrypto: BTC-USD · ETH-USD · BTCUSD · ETHUSD · BTC · ETH — any case, spaces trimmed", ["BTC-USD", "eth-usd", " BTCUSD ", "ethusd", "btc", "ETH"].every(C.isCrypto));
t("isCrypto: a stock / nothing / not text → false", !["AAPL", "BTCX", "ETHE", "", null, undefined, 5, {}, []].some(C.isCrypto));

console.log("== one zone per coin (signal only: held or not) ==");
var r;
r = rowOf(only(UP()), "BTC-USD");
t("rising: BUY (EMA 12 > 26 · above SMA 200 · ROC 63 > 0) · all three conditions true", r.zone === "BUY" && r.conds.ema === true && r.conds.sma === true && r.conds.roc === true, r);
t("…the row carries its close, its date (the latest final bar), the label and the indicators", r.label === "BTC" && r.date === LAST && r.close === 388 && typeof r.ema12 === "number" && typeof r.sma200 === "number" && typeof r.roc63 === "number", r);
r = rowOf(only(DOWN()), "BTC-USD");
t("falling: SELL (Close <= SMA 200)", r.zone === "SELL" && r.conds.sma === false, r);
r = rowOf(only(EMA_BULL_BELOW()), "BTC-USD");
t("EMA bull but below SMA 200: SELL (SMA 200 comes first, as for a stock)", r.zone === "SELL" && r.conds.ema === true && r.conds.sma === false, r);
r = rowOf(only(EMA_BEAR_ABOVE()), "BTC-USD");
t("EMA 12 <= EMA 26 above SMA 200: SELL (Model 9 sells it all — no REDUCE)", r.zone === "SELL" && r.conds.ema === false && r.conds.sma === true, r);
r = rowOf(only(BULL_ROC_NEG()), "BTC-USD");
t("EMA bull above SMA 200, ROC 63 <= 0: HOLD (keep · no new entry)", r.zone === "HOLD" && r.conds.ema === true && r.conds.sma === true && r.conds.roc === false, r);
r = rowOf(only(SHORT_UP()), "BTC-USD");
t("128 bars: no SMA 200 → zone null, note no-sma200 · bars counted · SMA check null (never false)", r.zone === null && r.note === "no-sma200" && r.bars === 128 && r.conds.sma === null && r.sma200 === null, r);
var both = only(UP());
r = rowOf(both, "ETH-USD");
t("ETH with no series → zone null, note no-data, close null (not 0) · both coins always listed, BTC first", both.rows.length === 2 && both.rows[0].ticker === "BTC-USD" && r.zone === null && r.note === "no-data" && r.close === null && r.date === null, both.rows);

console.log("== runs against the engine's (BUY = entry · SELL above SMA 200 = reduce · SELL under = from the EMA turn) ==");
[["BUY", UP, "entry"], ["SELL", EMA_BEAR_ABOVE, "reduce"]].forEach(function (c) {
  var b = c[1](), row = rowOf(only(b), "BTC-USD"), run = runsOf(b)[c[2]];
  t(c[0] + " (" + c[1].name + "): since and bars = the engine's " + c[2] + " run (" + (run ? run.since + " · " + run.bars : "none") + ")", !!run && row.zone === c[0] && row.since === run.since && row.runBars === run.bars, { row: [row.zone, row.since, row.runBars], run: run });
});
[DOWN, EMA_BULL_BELOW].forEach(function (f) {
  var b = f(), row = rowOf(only(b), "BTC-USD"), run = runsOf(b).sell, at = -1;
  b.forEach(function (x, i) { if (x.date === row.since) at = i; });
  var before = at > 0 ? rowOf(only(b.slice(0, at), undefined, { now: NOW }), "BTC-USD").zone : "none";
  t("SELL (" + f.name + "): starts no later than the engine's sell run (" + (run ? run.since : "none") + ") · the bar before it is not SELL",
    !!run && row.zone === "SELL" && row.since <= run.since && at >= 0 && before !== "SELL", { since: row.since, run: run, before: before });
});
r = rowOf(only(BULL_ROC_NEG()), "BTC-USD");
t("HOLD has its own run: since = a real date in the series · runBars ≥ 1 · the bar before it is not HOLD",
  typeof r.since === "string" && r.runBars >= 1 && rowOf(only(BULL_ROC_NEG().slice(0, -r.runBars), undefined, { now: NOW }), "BTC-USD").zone !== "HOLD", r);

console.log("== the day of a signal, by date ==");
// SELL (EMA 12 <= EMA 26, still above SMA 200) begins on a bar inside the falling tail of EMA_BEAR_ABOVE: cut the series
// there and walk it forward a day at a time
var full = EMA_BEAR_ABOVE(), since = rowOf(only(full), "BTC-USD").since, at = -1;
full.forEach(function (b, i) { if (b.date === since) at = i; });
function upTo(i) { return full.slice(0, i + 1); }
function nowAfter(i) { return dms(full[i].date) + DAY + 3600e3; }
var d1 = rowOf(only(upTo(at), undefined, { now: nowAfter(at) }), "BTC-USD"), d3 = rowOf(only(upTo(at + 2), undefined, { now: nowAfter(at + 2) }), "BTC-USD");
t("the run's first bar: day 1 (" + since + ")", at > 0 && d1.zone === "SELL" && d1.since === since && d1.day === 1 && d1.runBars === 1, d1);
t("two bars on: day 3", d3.zone === "SELL" && d3.since === since && d3.day === 3 && d3.runBars === 3, d3);
var gap = upTo(at + 2).filter(function (b, i) { return i !== at + 1; });   // the middle day missing (Yahoo's empty 17 Dec)
var dg = rowOf(only(gap, undefined, { now: nowAfter(at + 2) }), "BTC-USD");
t("a day missing in between: still day 3 (counted by date) · 2 bars", dg.zone === "SELL" && dg.since === since && dg.day === 3 && dg.runBars === 2, dg);
var long = rowOf(only(UP()), "BTC-USD");
t("a long run: day = calendar days from since to the close, inclusive", long.day === (dms(long.date) - dms(long.since)) / DAY + 1, long);

console.log("== alerts: days 1–3 · no money · end when day 4's close is final ==");
function alertsAt(i, list) { return C.alertsOf(only(list || upTo(i), undefined, { now: nowAfter(i) })); }
var a1 = alertsAt(at), a3 = alertsAt(at + 2), a4 = alertsAt(at + 3);
t("day 1: one alert { ticker, kind, label, since, last, bars, expiresAt, cal, model } — nothing else (no grade · value · weight)",
  a1.length === 1 && JSON.stringify(Object.keys(a1[0]).sort()) === JSON.stringify(["bars", "cal", "expiresAt", "kind", "label", "last", "model", "since", "ticker"]), a1);
t("…SELL · BTC-USD · BTC · since = last = day 1 · bars 1 · cal 7d · model 9", a1[0].model === "9" && a1[0].kind === "SELL" && a1[0].ticker === "BTC-USD" && a1[0].label === "BTC" && a1[0].since === since && a1[0].last === since && a1[0].bars === 1 && a1[0].cal === "7d", a1[0]);
t("…ends at 00:00 UTC four days after since (day 4's close final)", a1[0].expiresAt === dms(since) + 4 * DAY, [iso(a1[0].expiresAt), since]);
t("day 3: still an alert, bars 3, the same end", a3.length === 1 && a3[0].bars === 3 && a3[0].expiresAt === a1[0].expiresAt, a3);
t("day 4: no alert", a4.length === 0, a4);
t("a day missing in between: day 3 by date, still an alert", alertsAt(at + 2, gap).length === 1 && alertsAt(at + 2, gap)[0].bars === 3);
t("HOLD never alerts (whatever its run)", C.alertsOf(only(BULL_ROC_NEG())).length === 0);
t("no signal (no SMA 200 / no data) never alerts", C.alertsOf(only(SHORT_UP(), [])).length === 0);
var sellNew = (function () {
  var b = DOWN(), s = rowOf(only(b), "BTC-USD");   // SELL from bar 199: a run far past day 3
  return C.alertsOf(only(b)).length === 0 && s.day > 3;
})();
t("a SELL running for months: no alert (past its three days)", sellNew);
t("alertsOf(nothing usable) → [] (no throw)", (function () { try { return C.alertsOf(null).length === 0 && C.alertsOf({}).length === 0 && C.alertsOf({ rows: [null, 5, { zone: "SELL" }] }).length === 0; } catch (e) { return false; } })());

console.log("== Model 9: the EMA turn above SMA 200, then the SMA break = one SELL run, one alert ==");
// 258 up · 20 down by 1 (EMA 12 turns under EMA 26 on bar 272, still above SMA 200) · 60 down by 4 (under SMA 200 from bar 291)
var turn = bars(chain(100, [[258, 1], [20, -1], [60, -4]]));
var TI = require(path.join(PUB, "technical-indicators.js"));
function z9Of(list) {   // the rule, worked out here on its own from the indicator arrays
  var c = list.map(function (b) { return b.close; }), e12 = TI.calculateEMA(c, 12), e26 = TI.calculateEMA(c, 26), s200 = TI.calculateSMA(c, 200);
  return c.map(function (x, i) {
    var a = e12[i], b = e26[i], s = s200[i];
    if (typeof s !== "number" || !isFinite(s) || typeof a !== "number" || typeof b !== "number") return null;
    if (x <= s || a <= b) return "SELL";
    return i >= 63 && x / c[i - 63] > 1 ? "BUY" : "HOLD";
  });
}
var tz = z9Of(turn), kTurn = -1, kSma = -1;
turn.forEach(function (b, i) {
  if (i >= 258 && kTurn < 0 && tz[i] === "SELL") kTurn = i;
  if (i >= 258 && kSma < 0 && b.close <= TI.calculateSMA(turn.slice(0, i + 1).map(function (x) { return x.close; }), 200)[i]) kSma = i;
});
t("fixture: EMA turns first (bar " + kTurn + "), the close breaks SMA 200 later (bar " + kSma + ") — more than 3 days apart", kTurn > 258 && kSma > kTurn + 3, [kTurn, kSma]);
var oneRun = true, oneSince = turn[kTurn] ? turn[kTurn].date : null, lateAlerts = 0;
for (var q = kTurn; q < turn.length; q++) {
  var rq = rowOf(only(turn.slice(0, q + 1), undefined, { now: dms(turn[q].date) + DAY + 3600e3 }), "BTC-USD");
  if (rq.zone !== "SELL" || rq.since !== oneSince) oneRun = false;
  if (q >= kTurn + 3) lateAlerts += C.alertsOf(only(turn.slice(0, q + 1), undefined, { now: dms(turn[q].date) + DAY + 3600e3 })).length;
}
t("every close from the EMA turn on: SELL since the turn (" + oneSince + ") — the SMA break starts no new run", oneRun);
t("…no alert after its three days (no second SELL alert at the SMA break)", lateAlerts === 0, lateAlerts);

console.log("== Model 9 on every close of a zigzag: the zone = the rule worked out here · never REDUCE ==");
var zig = bars(chain(100, [[150, 1], [60, -1.5], [90, 1.2], [40, -2], [120, 1], [70, -1], [170, 0.8]]));
var zz = z9Of(zig), zBad = [], zSeen = {}, kinds = {};
for (var zi = 200; zi < zig.length; zi++) {
  var nowZ = dms(zig[zi].date) + DAY + 3600e3, resZ = only(zig.slice(0, zi + 1), undefined, { now: nowZ }), rz = rowOf(resZ, "BTC-USD");
  zSeen[rz.zone] = true;
  if (rz.zone !== zz[zi]) zBad.push([zig[zi].date, rz.zone, zz[zi]]);
  C.alertsOf(resZ).forEach(function (a) { kinds[a.kind] = true; });
}
t("each close 200…" + (zig.length - 1) + ": the module's zone = the rule (EMA 12 ≤ 26 or Close ≤ SMA 200 → SELL · all three → BUY · else HOLD)", zBad.length === 0, zBad.slice(0, 5));
t("…the zigzag visits SELL, BUY and HOLD · never REDUCE", zSeen.SELL && zSeen.BUY && zSeen.HOLD && !zSeen.REDUCE, Object.keys(zSeen));
t("…its alerts are SELL / BUY only", Object.keys(kinds).length > 0 && Object.keys(kinds).every(function (k) { return k === "SELL" || k === "BUY"; }), Object.keys(kinds));

console.log("== the engine's alertDayOf counts a crypto alert by calendar days ==");
// a crypto alert whose day 1 is Friday 11 Dec 2026 (its close final Saturday 00:00 UTC)
var fri = { ticker: "BTC-USD", kind: "SELL", label: "BTC", since: "2026-12-11", last: "2026-12-11", bars: 1, expiresAt: dms("2026-12-11") + 4 * DAY, cal: "7d" };
t("Sat 12 Dec 03:00 UTC → day 1", ST.alertDayOf(fri, Date.parse("2026-12-12T03:00:00Z")) === 1);
t("Sun 13 Dec 01:00 UTC (Saturday's close final) → day 2 — a weekend day counts", ST.alertDayOf(fri, Date.parse("2026-12-13T01:00:00Z")) === 2);
t("Mon 14 Dec 01:00 UTC → day 3", ST.alertDayOf(fri, Date.parse("2026-12-14T01:00:00Z")) === 3);
t("Tue 15 Dec 00:00 UTC (day 4's close final) → over (null)", ST.alertDayOf(fri, Date.parse("2026-12-15T00:00:00Z")) === null);
var friStock = { ticker: "META", kind: "SELL", grade: "A", since: "2026-12-11", last: "2026-12-11", bars: 1, expiresAt: dms("2026-12-16") + DAY, unconfirmed: false };
t("a stock alert from the same Friday still counts weekdays: Mon 14 Dec 01:00 UTC → day 1 · Tue 15 Dec 01:00 → day 2",
  ST.alertDayOf(friStock, Date.parse("2026-12-14T01:00:00Z")) === 1 && ST.alertDayOf(friStock, Date.parse("2026-12-15T01:00:00Z")) === 2);
t("cal other than 7d is a stock alert (weekdays)", ST.alertDayOf({ ticker: "X", kind: "SELL", last: "2026-12-11", bars: 1, expiresAt: dms("2026-12-16") + DAY, cal: "x" }, Date.parse("2026-12-14T01:00:00Z")) === 1);

console.log("== the date it should be: a close that has not come ==");
// fetched 18 Dec 06:30 UTC: 17 Dec's close is final by then — a series ending 16 Dec is behind (Yahoo's empty 17 Dec)
var fetched = Date.parse("2026-12-18T06:30:00Z");
var behind = rowOf(only(bars(chain(100, [[288, 1]]), "2026-12-16"), undefined, { now: fetched, ats: { "BTC-USD": fetched } }), "BTC-USD");
t("ending 16 Dec, fetched 18 Dec 06:30 UTC → expected 17 Dec · behind (stale true)", behind.date === "2026-12-16" && behind.expected === "2026-12-17" && behind.stale === true, behind);
var onTime = rowOf(only(bars(chain(100, [[288, 1]]), "2026-12-17"), undefined, { now: fetched, ats: { "BTC-USD": fetched } }), "BTC-USD");
t("ending 17 Dec → not behind", onTime.date === "2026-12-17" && onTime.stale === false, onTime);
var todayBar = bars(chain(100, [[288, 1]]), "2026-12-18");
var cut = rowOf(only(todayBar, undefined, { now: fetched, ats: { "BTC-USD": fetched } }), "BTC-USD");
t("18 Dec's bar fetched 18 Dec 06:30 UTC is not final → dropped (latest 17 Dec)", cut.date === "2026-12-17" && cut.stale === false, cut);
// 2026-12-30: a US stock's close counts from 22:00 UTC of its own day (05:00 Thai) — a coin's stays at 00:00 UTC of the
// next day (07:00 Thai). 18 Dec's coin bar fetched at 22:00 UTC and at 23:59 UTC of 18 Dec is still the open day.
var at22 = Date.parse("2026-12-18T22:00:00Z"), at2359 = Date.parse("2026-12-18T23:59:59Z"), at00 = Date.parse("2026-12-19T00:00:00Z");
t("a coin's bar is NOT final at 22:00 UTC (a stock's would be) nor at 23:59:59 UTC · it is at 00:00 UTC of the next day",
  rowOf(only(todayBar, undefined, { now: at22, ats: { "BTC-USD": at22 } }), "BTC-USD").date === "2026-12-17" &&
  rowOf(only(todayBar, undefined, { now: at2359, ats: { "BTC-USD": at2359 } }), "BTC-USD").date === "2026-12-17" &&
  rowOf(only(todayBar, undefined, { now: at00, ats: { "BTC-USD": at00 } }), "BTC-USD").date === "2026-12-18");
var perCoin = C.scan({ series: { "BTC-USD": bars(chain(100, [[288, 1]]), "2026-12-16"), "ETH-USD": bars(chain(100, [[288, 1]]), "2026-12-16") }, ats: { "BTC-USD": fetched, "ETH-USD": Date.parse("2026-12-17T06:30:00Z") }, now: fetched });
t("each coin is judged against its own fetch time (ETH fetched 17 Dec: 16 Dec is on time)", rowOf(perCoin, "BTC-USD").stale === true && rowOf(perCoin, "ETH-USD").stale === false, perCoin.rows);
t("asOf = the newest close of the two", perCoin.asOf === "2026-12-16", perCoin.asOf);
// 2026-12-23 (review bug 2): the close that should be there is judged at when this computer ASKED (asked) — a copy
// the server made 17 Dec 23:55 and handed out 18 Dec 00:05 is a day behind; its bars are still judged at 23:55
var made = Date.parse("2026-12-17T23:55:00Z"), askedAt = Date.parse("2026-12-18T00:05:00Z");
var viaCdn = C.scan({ series: { "BTC-USD": bars(chain(100, [[288, 1]]), "2026-12-17"), "ETH-USD": bars(chain(100, [[288, 1]]), "2026-12-16") },
  ats: { "BTC-USD": made, "ETH-USD": made }, asked: { "BTC-USD": askedAt, "ETH-USD": askedAt }, now: askedAt });
t("a copy made 17 Dec 23:55, asked 18 Dec 00:05 → 17 Dec's bar not final in it (BTC ends 16 Dec) · expected 17 Dec · behind",
  rowOf(viaCdn, "BTC-USD").date === "2026-12-16" && rowOf(viaCdn, "BTC-USD").expected === "2026-12-17" && rowOf(viaCdn, "BTC-USD").stale === true, rowOf(viaCdn, "BTC-USD"));
var noAsk = C.scan({ series: { "BTC-USD": bars(chain(100, [[288, 1]]), "2026-12-16"), "ETH-USD": bars(chain(100, [[288, 1]]), "2026-12-16") }, ats: { "BTC-USD": made, "ETH-USD": made }, now: askedAt });
t("…no asked time → judged at the fetch time, as before (16 Dec on time at 23:55)", rowOf(noAsk, "BTC-USD").stale === false && rowOf(noAsk, "BTC-USD").expected === "2026-12-16", rowOf(noAsk, "BTC-USD"));
var askBefore = C.scan({ series: { "BTC-USD": bars(chain(100, [[288, 1]]), "2026-12-16"), "ETH-USD": bars(chain(100, [[288, 1]]), "2026-12-16") },
  ats: { "BTC-USD": made, "ETH-USD": made }, asked: { "BTC-USD": made - 864e5, "ETH-USD": "x" }, now: askedAt });
t("…an asked time before the fetch time (or not a number) never moves the expected day back", rowOf(askBefore, "BTC-USD").expected === "2026-12-16" && rowOf(askBefore, "ETH-USD").expected === "2026-12-16", askBefore.rows.map(function (r) { return r.expected; }));
// review bug 4: an alert whose last is not a date → null, never a throw (it blanked /home)
var junkDay = (function () { try { return ST.alertDayOf({ ticker: "X", kind: "SELL", last: "22/12/2026", bars: 1, expiresAt: Date.parse("2026-12-30T00:00:00Z"), cal: "7d" }, Date.parse("2026-12-23T01:00:00Z")); } catch (e) { return "threw " + e.message; } })();
var junkDay2 = (function () { try { return ST.alertDayOf({ ticker: "X", kind: "SELL", last: "", bars: 1, expiresAt: Date.parse("2026-12-30T00:00:00Z") }, Date.parse("2026-12-23T01:00:00Z")); } catch (e) { return "threw " + e.message; } })();
t("alertDayOf: last \"22/12/2026\" (coin) or \"\" (stock) → null, no throw", junkDay === null && junkDay2 === null, [junkDay, junkDay2]);

console.log("== input that is not data ==");
var junk = [{ date: "2026-12-10", close: null }, { date: "2026-12-11", close: "" }, { date: "2026-12-12", close: NaN }, { date: "2026-12-13", close: " " }, { date: "2026-12-14", close: [] }];
var j = rowOf(only(junk), "BTC-USD");
t("closes null / '' / NaN / ' ' / [] → no data (close null, never 0)", j.zone === null && j.note === "no-data" && j.close === null, j);
t("scan(nothing) / scan({ series: null }) → both coins, no data, no throw", (function () {
  try { var a = C.scan(), b = C.scan({ series: null }); return a.rows.length === 2 && b.rows.length === 2 && a.rows.every(function (x) { return x.zone === null && x.note === "no-data"; }) && a.asOf === null; } catch (e) { return false; }
})());
t("ats that are not times → the scan's now (no throw)", (function () { try { return rowOf(only(UP(), undefined, { ats: { "BTC-USD": "x" } }), "BTC-USD").zone === "BUY"; } catch (e) { return false; } })());

// 2027-01-02 sdtc-3 (/chart model picker · docs/superpowers/specs/2027-01-02-chart-model-picker-design.md): Model 9's
// per-bar zone is exported so the chart reads the card's own rule for any asset — one source, no copy
console.log("== zonesOf (Model 9 per bar — the card's own rule) ==");
t("zonesOf is exported", typeof C.zonesOf === "function");
function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
function walkPath(seed, n) {
  var r = rng(seed), c = 100, drift = 0, out = [];
  for (var i = 0; i < n; i++) { if (i % 35 === 0) drift = (r() - 0.5) * 0.014; c = Math.max(1, c * (1 + drift + (r() - 0.5) * 0.035)); out.push(Math.round(c * 100) / 100); }
  return out;
}
var replaySame = typeof C.zonesOf === "function" && [11, 29, 47].every(function (seed) {
  var b = bars(walkPath(seed, 420)), closes = b.map(function (x) { return x.close; }), z = C.zonesOf(closes);
  if (!Array.isArray(z) || z.length !== closes.length) return false;
  for (var i = 0; i < b.length; i++) {
    var row = rowOf(only(b.slice(0, i + 1)), "BTC-USD");
    if (z[i] !== row.zone) { console.log("    seed " + seed + " bar " + i + ": zonesOf " + z[i] + " · scan " + row.zone); return false; }
  }
  return true;
});
t("zonesOf(closes)[i] = the card's zone on the closes up to bar i (3 generated paths × 420 bars · replay)", replaySame);
t("zonesOf(null) / zonesOf([]) / zonesOf('x') → []", typeof C.zonesOf === "function" && [null, [], "x"].every(function (v) { var z = C.zonesOf(v); return Array.isArray(z) && z.length === 0; }));
t("150 closes (no SMA 200 yet) → 150 × null", typeof C.zonesOf === "function" && (function () { var z = C.zonesOf(chain(100, [[150, 1]])); return z.length === 150 && z.every(function (v) { return v === null; }); })());
t("a close that is not a number → null at that bar, length kept (never a zone from 0)", typeof C.zonesOf === "function" && (function () {
  var c = chain(100, [[288, 1]]); c[250] = NaN; c[260] = null;
  var z = C.zonesOf(c);
  return z.length === 288 && z[250] === null && z[260] === null;
})());
t("VERSION sdtc-3", C.VERSION === "sdtc-3", C.VERSION);

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
