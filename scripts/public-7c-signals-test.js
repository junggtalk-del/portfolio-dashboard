// The public Model 7C signals page — the server side (lib/public-7c-signals.js + api/ohlc.js ?mode=7c)
//   node scripts/public-7c-signals-test.js
// Spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
// What must stay true:
//   · signals read as if the visitor followed the system all along: ซื้อ from nothing · เติมกลับ from half · ลด 50% from
//     full · ขาย from full or half — a REDUCE / SELL zone on a stock the system never bought is no signal
//   · only the newest signal of a stock counts, on the page for days 1–3 (weekdays to the page's close date)
//   · a stock whose closes stop before the page's close date gets no signal (stale) · a failed fetch is named
//   · the answer carries tickers only — never the settings copy's holdings or weights · no password · a CDN cache header
"use strict";
var L = require("../lib/public-7c-signals.js");
var T = require("../public/technical-indicators.js");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 600) : "")); }
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
var DAY = 864e5;
// n weekdays ending on `last` (a weekday), oldest first
function weekdays(n, last) {
  var out = [], x = Date.parse(last + "T00:00:00Z");
  while (out.length < n) { var d = new Date(x); if (d.getUTCDay() > 0 && d.getUTCDay() < 6) out.unshift(d.toISOString().slice(0, 10)); x -= DAY; }
  return out;
}
function bars(dates, closes) { return dates.map(function (d, i) { return { date: d, open: closes[i], high: closes[i], low: closes[i], close: closes[i], volume: 1 }; }); }
var LAST = "2026-12-18";   // a Friday
var NOW = Date.parse("2026-12-19T03:00:00Z");   // Friday's close is final

console.log("== the module ==");
// p7c-2 (2026-12-23): signals carry ROC 63 and are ordered by it · the answer carries the track record (+ QQQ)
// p7c-3 (2026-12-24): the comparison line is QQQM (the user: "QQQM ก็เหมือนกัน คือ ซื้อแล้วถือ") and the answer names it (track.bench)
// p7c-4 (2026-12-24 · the user: "ขอผลตอบแทนย้อนหลัง 2,3,4,5.10 ปี ด้วยสิ"): windows of 2 · 3 · 4 · 5 · 10 years · QQQM began
// 13 Oct 2020, so a window that starts before its first close is measured on QQQ (the same Nasdaq-100) and says so
t("lib/public-7c-signals.js loads · VERSION p7c-4 · ALERT_DAYS 3 · BENCHMARK QQQM · ALT_BENCHMARK QQQ",
  L.VERSION === "p7c-4" && L.ALERT_DAYS === 3 && L.BENCHMARK === "QQQM" && L.ALT_BENCHMARK === "QQQ");
t("p7c-4: closes fetched far enough back for 10 years + SMA 200 + the walk settling (HISTORY_DAYS ≥ 4,200, used for the fetch's start)",
  typeof L.HISTORY_DAYS === "number" && L.HISTORY_DAYS >= 4200 &&
  /HISTORY_DAYS \* DAY_MS/.test(require("fs").readFileSync(require("path").join(__dirname, "..", "lib", "public-7c-signals.js"), "utf8")), L.HISTORY_DAYS);

// (final review 1) a signal's day = trading days in the stock's own closes from its date to the page's close, both counted —
// the full page's runBars — never weekdays: a market holiday has no bar and must not use up a day

console.log("== walk: the system's position from nothing held ==");
function Z(list) { return list.map(function (z, i) { return { date: "d" + i, zone: z }; }); }
var W1 = L.walk(Z([null, "HOLD", "BUY", "BUY", "REDUCE", "REDUCE", "BUY", "SELL", "SELL", "BUY"]));
t("BUY from nothing → ซื้อ · REDUCE from full → ลด 50% · BUY from half → เติมกลับ · SELL → ขาย · BUY again → ซื้อ",
  same(W1.events, [{ date: "d2", kind: "BUY" }, { date: "d4", kind: "REDUCE" }, { date: "d6", kind: "TOPUP" }, { date: "d7", kind: "SELL" }, { date: "d9", kind: "BUY" }]) && W1.held === "full", W1);
var W2 = L.walk(Z(["SELL", "REDUCE", "REDUCE", "HOLD", "SELL"]));
t("REDUCE and SELL zones on a stock the system never bought → no signal at all · nothing held", W2.events.length === 0 && W2.held === "none", W2);
var W3 = L.walk(Z(["BUY", "REDUCE", "SELL"]));
t("SELL from half → ขาย", same(W3.events.map(function (e) { return e.kind; }), ["BUY", "REDUCE", "SELL"]) && W3.held === "none", W3);
var W4 = L.walk(Z(["BUY", "HOLD", "HOLD", "REDUCE", "HOLD", "REDUCE"]));
t("HOLD changes nothing · a second REDUCE run while half → no second ลด 50%", same(W4.events.map(function (e) { return e.kind; }), ["BUY", "REDUCE"]) && W4.held === "half", W4);
t("nothing / junk in → no events, nothing held", same(L.walk(null), { held: "none", events: [] }) && same(L.walk([null, 5, { zone: "BUY" }]), { held: "none", events: [] }));

console.log("== one stock's closes → its newest signal ==");
// 260 weekdays rising 100 → 359: BUY on the first bar with an SMA 200 (old) · then a crash on the last bar → ขาย
var D = weekdays(261, LAST);
var rise = D.map(function (d, i) { return 100 + i; });
var crash = rise.slice(0, 260).concat([150]);
var R1 = L.rowOf("AAA", D.map(function (d, i) { return [d, crash[i]]; }));
t("a steady rise then a crash under SMA 200 on the last close → newest signal ขาย on 18 Dec · the close kept",
  R1.zone === "SELL" && R1.event && R1.event.kind === "SELL" && R1.event.date === LAST && R1.close === 150 && R1.date === LAST, R1);
var R2 = L.rowOf("AAA", D.map(function (d, i) { return [d, rise[i]]; }));
t("the steady rise alone → newest signal ซื้อ on the first bar with an SMA 200 (long ago)", R2.event && R2.event.kind === "BUY" && R2.event.date === D[199], R2.event);
// rise 300 weekdays then fall 1% a day: the first bar EMA 12 ≤ EMA 26 (still above SMA 200) → ลด 50%
var D3 = weekdays(320, LAST), c3 = [];
for (var i = 0; i < 320; i++) c3.push(i < 300 ? 100 + i : c3[i - 1] * 0.99);
var e12 = T.calculateEMA(c3, 12), e26 = T.calculateEMA(c3, 26), s200 = T.calculateSMA(c3, 200), cross = -1;
for (var j = 300; j < 320; j++) if (e12[j] <= e26[j]) { cross = j; break; }
var R3 = L.rowOf("AAA", D3.map(function (d, k) { return [d, c3[k]]; }));
t("a rise then a 1%-a-day fall → ลด 50% on the first bar EMA 12 ≤ EMA 26 while above SMA 200 (worked out here from the indicators)",
  cross > 300 && c3[cross] > s200[cross] && R3.event && R3.event.kind === "REDUCE" && R3.event.date === D3[cross], { cross: cross, ev: R3.event });
t("fewer than 200 closes → no zone, no signal, note short", L.rowOf("AAA", D.slice(0, 150).map(function (d, i) { return [d, rise[i]]; })).note === "short");
t("no closes → note no-data", L.rowOf("AAA", []).note === "no-data");

console.log("== compute: the whole list ==");
function data(closes, dates) { return { bars: bars(dates || D, closes), fetchedAt: new Date(NOW).toISOString() }; }
var C1 = L.compute({ tickers: ["AAA", "BBB", "CCC", "DDD", "EEE"], now: NOW, data: {
  AAA: data(crash),                                   // ขาย today (day 1)
  BBB: data(rise),                                    // ซื้อ long ago → quiet
  CCC: { bars: [], fetchedAt: null, error: "Yahoo 404" },   // failed
  DDD: data(rise.slice(0, 259), D.slice(0, 259)),    // closes stop on 16 Dec → stale
  EEE: data(rise.slice(0, 150), D.slice(-150)) } });     // 150 closes up to 18 Dec → no SMA 200 yet
t("asOf = the newest final close across the list (18 Dec)", C1.asOf === LAST, C1.asOf);
// ROC 63 of the newest close: 150 against the close 63 bars back (100 + 197 = 297) → −49.49%
t("signals: AAA ขาย, day 1, with its close and ROC 63 (−49.49%) · BBB quiet · CCC failed · DDD stale · EEE short",
  same(C1.signals, [{ ticker: "AAA", kind: "SELL", date: LAST, day: 1, close: 150, roc: -49.49 }]) && same(C1.quiet, ["BBB"]) && same(C1.failed, ["CCC"]) && same(C1.stale, ["DDD"]) && same(C1.short, ["EEE"]), C1);
// the same crash on Wednesday 16 Dec, the page's close Friday 18 Dec → day 3 · on Monday 21 Dec → gone
var DW = weekdays(259, "2026-12-16"), crashW = DW.map(function (d, i) { return i < 258 ? 100 + i : 150; });
var extra = [crashW[258] * 0.99, crashW[258] * 0.98];
var C2 = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: data(crashW.concat(extra), DW.concat(["2026-12-17", "2026-12-18"])) } });
t("a ขาย on Wed 16 Dec, the page's close Fri 18 Dec → still listed, day 3", C2.signals.length === 1 && C2.signals[0].day === 3 && C2.signals[0].date === "2026-12-16", C2.signals);
var C3 = L.compute({ tickers: ["AAA"], now: Date.parse("2026-12-22T03:00:00Z"),
  data: { AAA: { bars: bars(DW.concat(["2026-12-17", "2026-12-18", "2026-12-21"]), crashW.concat(extra, [extra[1] * 0.99])), fetchedAt: "2026-12-22T03:00:00.000Z" } } });
t("…on Mon 21 Dec it is day 4 → off the page, quiet", C3.signals.length === 0 && same(C3.quiet, ["AAA"]), C3);
var CW = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: data(crashW, DW) } });
t("Wed's ขาย seen on Fri 18 Dec when the stock's own closes stop on Wed but no other stock is newer → asOf 16 Dec, day 1", CW.asOf === "2026-12-16" && CW.signals[0].day === 1, CW);
var CU = L.compute({ tickers: ["AAA"], now: Date.parse("2026-12-18T20:00:00Z"), data: { AAA: { bars: bars(D, crash), fetchedAt: "2026-12-18T20:00:00.000Z" } } });
t("18 Dec's bar not final yet (fetched 20:00 UTC that day) → not counted: asOf 17 Dec, no ขาย", CU.asOf === "2026-12-17" && CU.signals.length === 0, CU);
var CJ = L.compute({ tickers: ["AAA", "", null, "aaa", "AAA"], now: NOW, data: { AAA: data(crash) } });
t("tickers: blanks / junk / lower case / repeats dropped (only real symbols, once)", CJ.signals.length === 1 && CJ.count === 1, CJ);
var CN = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: { bars: [{ date: LAST, close: null }, { date: "2026-12-17", close: "" }, { date: "2026-12-16", close: "abc" }], fetchedAt: null } } });
t("closes null / '' / text never read as 0 → no-data, listed failed (no closes at all)", same(CN.failed, ["AAA"]) && CN.signals.length === 0, CN);
// 2026-12-23 (the user): inside a group the signals are ordered by ROC 63 — ซื้อ / เติมกลับ highest first, ลด 50% / ขาย
// lowest first (weakest first) · equal ROC → A–Z
var CO = L.compute({ tickers: ["BBB", "AAA", "CCC"], now: NOW, data: { AAA: data(crash), BBB: data(crash), CCC: data(rise.slice(0, 258).concat([358, 359, 120]), D) } });
t("order: ขาย lowest ROC first (CCC 120/297 −59.6%) · equal ROC → A–Z (AAA, BBB at −49.49%)",
  same(CO.signals.map(function (s) { return s.ticker; }), ["CCC", "AAA", "BBB"]) && CO.signals[0].roc === -59.6, CO.signals);
var CN2 = L.compute({ tickers: ["AAA", "WWW"], now: NOW, data: { AAA: data(crashW.concat(extra), DW.concat(["2026-12-17", "2026-12-18"])), WWW: data(crash) } });
t("order: ROC, not the date — AAA (16 Dec, 147/297 −50.51%) before WWW (18 Dec, −49.49%)",
  same(CN2.signals.map(function (s) { return s.ticker; }), ["AAA", "WWW"]) && CN2.signals[0].roc === -50.51, CN2.signals);
var SO = L.sortSignals([{ ticker: "L", kind: "BUY", roc: 5 }, { ticker: "S1", kind: "SELL", roc: 2 }, { ticker: "H", kind: "TOPUP", roc: 40 }, { ticker: "R", kind: "REDUCE", roc: -3 },
  { ticker: "N", kind: "BUY", roc: null }, { ticker: "M", kind: "BUY", roc: 12 }, { ticker: "S2", kind: "SELL", roc: -8 }, { ticker: "R2", kind: "REDUCE", roc: 1 }, { ticker: "A", kind: "BUY", roc: 12 }]);
t("sortSignals: ซื้อ + เติมกลับ ROC high → low (H 40 · A 12 · M 12 · L 5 · no ROC last N) · ลด 50% low → high (R −3 · R2 1) · ขาย low → high (S2 −8 · S1 2)",
  same(SO.map(function (s) { return s.ticker; }), ["H", "A", "M", "L", "N", "R", "R2", "S2", "S1"]), SO.map(function (s) { return s.ticker; }));
t("rowOf: ROC 63 null with fewer than 64 closes · never from junk", L.rowOf("AAA", D.slice(0, 63).map(function (d, i) { return [d, rise[i]]; })).roc === null);

console.log("== the track record: one stock's slot (simulate) ==");
// rise 100 + i: ซื้อ on bar 199 (the first SMA 200) → filled at bar 200's close (300) paying 0.3%: shares 0.997 / 300
var SR = L.simulate(D.map(function (d, i) { return [d, rise[i]]; }));
t("simulate: cash 1 until the fill · bar 200 = 0.997 (filled at the close after the signal, 0.3% paid) · bar 260 = 0.997 × 360 / 300",
  SR.values[199] === 1 && Math.abs(SR.values[200] - 0.997) < 1e-12 && Math.abs(SR.values[260] - 0.997 * 360 / 300) < 1e-12, { v199: SR.values[199], v200: SR.values[200], v260: SR.values[260] });
t("…one fill: BUY at bar 200 · the system holds it (full)", same(SR.fills, [{ i: 200, kind: "BUY" }]) && SR.held === "full", { fills: SR.fills, held: SR.held });
var SC = L.simulate(D.map(function (d, i) { return [d, crash[i]]; }));
t("a ขาย on the newest bar has no next close yet → not filled (still valued at 150) · the walk says nothing held",
  Math.abs(SC.values[260] - 0.997 * 150 / 300) < 1e-12 && SC.fills.length === 1 && SC.held === "none", { v: SC.values[260], fills: SC.fills, held: SC.held });
// rise 300 weekdays · dip 1% a day for 18 · rise 3% a day (the same shape as the เติมกลับ test further down)
var DTs = weekdays(330, LAST), cT = [];
for (var qs = 0; qs < 330; qs++) cT.push(qs < 300 ? 100 + qs : qs < 318 ? cT[qs - 1] * 0.99 : cT[qs - 1] * 1.03);
var STp = L.simulate(DTs.map(function (d, k) { return [d, cT[k]]; }));
var kinds = STp.fills.map(function (f) { return f.kind; });
var red = STp.fills.filter(function (f) { return f.kind === "REDUCE"; })[0], top = STp.fills.filter(function (f) { return f.kind === "TOPUP"; })[0];
t("rise → dip → rise: fills BUY · REDUCE · TOPUP, each on the close after its signal", same(kinds, ["BUY", "REDUCE", "TOPUP"]), STp.fills);
t("…ลด 50% sells half at that close paying 0.3% on the half: value = shares × close × (1 − 0.0015)",
  !!red && Math.abs(STp.values[red.i] - STp.values[red.i - 1] / cT[red.i - 1] * cT[red.i] * 0.9985) < 1e-12, red);
t("…after เติมกลับ the slot is all in shares again (the next bar moves with the price, no cash left)",
  !!top && top.i + 1 < cT.length && Math.abs(STp.values[top.i + 1] / STp.values[top.i] - cT[top.i + 1] / cT[top.i]) < 1e-12, top);
t("simulate: junk / short in → no fills, nothing held, no throw", L.simulate(null).fills.length === 0 && L.simulate([["2026-01-02", 5]]).held === "none");

console.log("== the track record: periods ==");
t("monthsBefore: 18 Dec −1 → 18 Nov · 31 Mar −1 → 28 Feb (29 in 2024) · 31 Dec −6 → 30 Jun · 15 Jan −1 → 15 Dec last year · junk → null",
  L.monthsBefore("2026-12-18", 1) === "2026-11-18" && L.monthsBefore("2026-03-31", 1) === "2026-02-28" && L.monthsBefore("2024-03-31", 1) === "2024-02-29" &&
  L.monthsBefore("2026-12-31", 6) === "2026-06-30" && L.monthsBefore("2026-01-15", 1) === "2025-12-15" && L.monthsBefore("x", 1) === null);
var D2 = weekdays(320, LAST);
function ser(dates, f) { return dates.map(function (d, i) { return [d, f(i)]; }); }
function at(s, day) { var r = null; s.forEach(function (p) { if (p[0] <= day) r = p; }); return r; }
function r4(x) { return Math.round(x * 1e4) / 1e4; }
var TA = ser(D2, function (i) { return 100 + i; });          // bought on bar 199, filled bar 200 (~early Jul), held since
var TB = ser(D2, function (i) { return 500 - i; });          // always under its SMA 200: never bought (cash 1)
var TQ = ser(D2, function (i) { return 200 + i; });          // QQQ
var TE = ser(D2.slice(-230), function (i) { return 100 + i; });   // only 230 closes: none on the 1-year start
var TR = L.trackRecord({ series: { AAA: TA, BBB: TB, EEE: TE }, qqq: TQ, asOf: LAST });
t("periods 1m · 3m · 6m · 1y · live, starting 18 Nov · 18 Sep · 18 Jun · 18 Dec 2025 · 22 Dec 2026", !!TR &&
  same(TR.periods.map(function (p) { return p.key; }), ["1m", "3m", "6m", "1y", "live"]) &&
  same(TR.periods.map(function (p) { return p.from; }), ["2026-11-18", "2026-09-18", "2026-06-18", "2025-12-18", "2026-12-22"]), TR && TR.periods.map(function (p) { return [p.key, p.from]; }));
var P1 = TR.periods[0], bA = at(TA, "2026-11-18")[1], bB = at(TB, "2026-11-18")[1], bQ = at(TQ, "2026-11-18")[1];
var rA = 419 / bA, rB = 181 / bB, rQ = 519 / bQ, rE = 329 / at(TE, "2026-11-18")[1];
// EEE's ซื้อ filled early Nov (its bar 200), so it is held all month too
t("1m, three stocks: AAA and EEE held all month, BBB cash → system = (rAAA + rEEE + 1) / 3 − 1 · hold = (rAAA + rBBB + rEEE) / 3 − 1",
  P1.n === 3 && P1.sys === r4((rA + rE + 1) / 3 - 1) && P1.hold === r4((rA + rB + rE) / 3 - 1), { sys: P1.sys, want: r4((rA + rE + 1) / 3 - 1), hold: P1.hold, n: P1.n });
t("…QQQ line = 519 / its 18 Nov close − 1", P1.qqq === r4(rQ - 1), { qqq: P1.qqq, want: r4(rQ - 1) });
var P1two = L.trackRecord({ series: { AAA: TA, BBB: TB }, qqq: TQ, asOf: LAST }).periods[0];
t("two stocks only: system = (AAA + cash) / 2 · hold = (AAA + BBB) / 2 · no trades in the month",
  P1two.sys === r4((rA + 1) / 2 - 1) && P1two.hold === r4((rA + rB) / 2 - 1) && P1two.trades === 0 && P1two.n === 2, P1two);
t("…the curve starts at the start date (1, 1, 1) and ends on the page's close date with the same numbers as the summary",
  same(P1two.curve[0], ["2026-11-18", 1, 1, 1]) && P1two.curve[P1two.curve.length - 1][0] === LAST &&
  Math.abs(P1two.curve[P1two.curve.length - 1][1] - (P1two.sys + 1)) < 1.5e-4 && Math.abs(P1two.curve[P1two.curve.length - 1][3] - (P1two.qqq + 1)) < 1.5e-4,
  [P1two.curve[0], P1two.curve[P1two.curve.length - 1]]);
t("…deepest fall: the system only rises (0) · hold only falls (BBB falls faster) → its deepest fall is where it ends",
  P1two.ddSys === 0 && P1two.ddHold < 0 && Math.abs(P1two.ddHold - P1two.hold) < 2e-4, { ddSys: P1two.ddSys, ddHold: P1two.ddHold, hold: P1two.hold });
var P6 = TR.periods[2], P12 = TR.periods[3];
t("6m (from 18 Jun): AAA was still cash then — its ซื้อ filled inside the window counts as a trade (EEE's too)",
  P6.trades === 2 && P6.n === 3, { trades: P6.trades, n: P6.n });
t("1y: EEE has no close on the start date → left out of that window (n 2)", P12.n === 2, P12.n);
t("held / of: the system holds AAA and EEE now, not BBB → 2 of 3", TR.held === 2 && TR.of === 3, { held: TR.held, of: TR.of });
var PL = TR.periods[4];
t("live (22 Dec) with no close after it yet → one point, all 0, no trades", PL.curve.length === 1 && PL.sys === 0 && PL.hold === 0 && PL.trades === 0, PL);
var TX = ser(D2, function (i) { return i < 318 ? 100 + i : i === 318 ? 150 : 140; });
var PX = L.trackRecord({ series: { AAA: TX }, qqq: null, asOf: LAST }).periods[0];
t("a ขาย inside the month (bar 318) fills at the next close (140) paying 0.3% → system = 140 × 0.997 / start close − 1 · one trade",
  PX.sys === r4(140 * 0.997 / at(TX, "2026-11-18")[1] - 1) && PX.trades === 1, { sys: PX.sys, want: r4(140 * 0.997 / at(TX, "2026-11-18")[1] - 1), trades: PX.trades });
t("no QQQ closes → the QQQ numbers are null (never 0) and the curve's third value is null", PX.qqq === null && PX.ddQqq === null && PX.curve.every(function (c) { return c[3] === null; }), PX);
// p7c-3 final review: the index's closes stop before the stocks' (its newest row missing, or ended before the window) — it was measured
// to an earlier day, or not at all (0.0%, DD 0.0%) under the window's "→ 18 ธ.ค." · the index line needs a close on the window's last day
var TQlate = TQ.slice(0, -1);                                   // QQQM's 18 Dec row missing — the stocks have it
var PQ1 = L.trackRecord({ series: { AAA: TA, BBB: TB }, qqq: TQlate, asOf: LAST }).periods;
t("the index has no close on the window's last day (its newest row missing) → its numbers are null in every window (ไม่มีข้อมูล, never measured to an earlier day)",
  PQ1.length === 5 && PQ1.every(function (p) { return p.qqq === null && p.ddQqq === null && p.curve.every(function (c) { return c[3] === null; }); }), PQ1.map(function (p) { return [p.key, p.qqq, p.ddQqq]; }));
var TQold = TQ.filter(function (p) { return p[0] < "2026-11-10"; });   // the index ended before the 1-month window (18 Nov)
var PQ2 = L.trackRecord({ series: { AAA: TA, BBB: TB }, qqq: TQold, asOf: LAST }).periods[0];
t("…the index ended before the window started → null (never 0.0% · DD 0.0%)", PQ2.qqq === null && PQ2.ddQqq === null, { qqq: PQ2.qqq, ddQqq: PQ2.ddQqq });
t("…the stocks' numbers do not move when the index is missing (same as with it)", PQ1[0].sys === P1two.sys && PQ1[0].hold === P1two.hold && PQ1[0].ddHold === P1two.ddHold, { sys: PQ1[0].sys, want: P1two.sys });
t("…a window with no close after its start yet (live, one point) keeps the index at 0 when the index has the start close (nothing has moved)",
  L.trackRecord({ series: { AAA: TA, BBB: TB }, qqq: TQ, asOf: LAST }).periods[4].qqq === 0);
t("no stock with a closes series → no track (null)", L.trackRecord({ series: {}, qqq: TQ, asOf: LAST }) === null && L.trackRecord(null) === null);
// final review ruling: a stock with no 7C zone yet (fewer than 200 closes, shown as ข้อมูลยังไม่ถึง 200 วัน) is left out of BOTH lines —
// the system cannot trade it, so counting it would add idle cash to the system line and its price moves to the hold line only
var TS = ser(D2.slice(-150), function (i) { return 50 + 2 * i; });
var PS = L.trackRecord({ series: { AAA: TA, BBB: TB, SSS: TS }, qqq: TQ, asOf: LAST });
t("a stock with fewer than 200 closes counts in neither line: same numbers as without it · n 2 · of 2",
  same(PS.periods[0], P1two) && PS.of === 2 && PS.periods[0].n === 2, { with: PS.periods[0].hold, without: P1two.hold, of: PS.of });
var CT = L.compute({ tickers: ["AAA", "BBB"], now: NOW, data: { AAA: { bars: bars(D2, TA.map(function (p) { return p[1]; })), fetchedAt: new Date(NOW).toISOString() },
  BBB: { bars: bars(D2, TB.map(function (p) { return p[1]; })), fetchedAt: new Date(NOW).toISOString() } }, benchmark: { bars: bars(D2, TQ.map(function (p) { return p[1]; })), fetchedAt: new Date(NOW).toISOString() } });
t("compute hands back the track record for the stocks it worked out, with QQQM as the benchmark, named (bench QQQM · fee 0.003 · live 22 Dec)",
  !!CT.track && CT.track.bench === "QQQM" && CT.track.fee === 0.003 && CT.track.live === "2026-12-22" && CT.track.periods[0].sys === P1two.sys && CT.track.periods[0].qqq === P1two.qqq, CT.track && CT.track.periods[0]);
t("…every window names its index (period.bench QQQM)", CT.track.periods.every(function (p) { return p.bench === "QQQM"; }), CT.track.periods.map(function (p) { return p.bench; }));

console.log("== p7c-4: 2 · 3 · 4 · 5 · 10 years ==");
var DL = weekdays(2800, LAST);                                         // ~10.7 years of weekdays up to 18 Dec 2026
var LA = ser(DL, function (i) { return 100 + i; });
var LQ = ser(DL, function (i) { return 1000 + 2 * i; });                // QQQ: the whole span
var LM = ser(DL, function (i) { return 50 + i; }).filter(function (p) { return p[0] >= "2020-10-13"; });   // QQQM from 13 Oct 2020
function per(tr, key) { return tr.periods.filter(function (p) { return p.key === key; })[0]; }
var TRL = L.trackRecord({ series: { AAA: LA }, qqq: LM, alt: LQ, asOf: LAST });
t("periods 1m · 3m · 6m · 1y · 2y · 3y · 4y · 5y · 10y · live — the long ones from 18 Dec 2024 · 2023 · 2022 · 2021 · 2016", !!TRL &&
  same(TRL.periods.map(function (p) { return p.key; }), ["1m", "3m", "6m", "1y", "2y", "3y", "4y", "5y", "10y", "live"]) &&
  same(TRL.periods.slice(4, 9).map(function (p) { return p.from; }), ["2024-12-18", "2023-12-18", "2022-12-18", "2021-12-18", "2016-12-18"]),
  TRL && TRL.periods.map(function (p) { return [p.key, p.from]; }));
var L5 = per(TRL, "5y"), L10 = per(TRL, "10y");
t("5 ปี: QQQM has a close by 18 Dec 2021 → measured on QQQM, named QQQM",
  !!L5 && L5.bench === "QQQM" && L5.qqq === r4(at(LM, LAST)[1] / at(LM, "2021-12-18")[1] - 1), L5 && { bench: L5.bench, qqq: L5.qqq, want: r4(at(LM, LAST)[1] / at(LM, "2021-12-18")[1] - 1) });
t("10 ปี: QQQM's first close (13 Oct 2020) is after 18 Dec 2016 → measured on QQQ, named QQQ · its line drawn the whole way",
  !!L10 && L10.bench === "QQQ" && L10.qqq === r4(at(LQ, LAST)[1] / at(LQ, "2016-12-18")[1] - 1) && L10.ddQqq === 0 && L10.curve.every(function (c) { return typeof c[3] === "number"; }),
  L10 && { bench: L10.bench, qqq: L10.qqq, want: r4(at(LQ, LAST)[1] / at(LQ, "2016-12-18")[1] - 1) });
t("…every other window names QQQM", TRL.periods.filter(function (p) { return p.key !== "10y"; }).every(function (p) { return p.bench === "QQQM"; }), TRL.periods.map(function (p) { return [p.key, p.bench]; }));
t("…the stock's numbers: 10 ปี hold = its 18 Dec 2026 close ÷ its 16 Dec 2016 close − 1 · n 1",
  L10.n === 1 && L10.hold === r4(at(LA, LAST)[1] / at(LA, "2016-12-18")[1] - 1), { hold: L10.hold, n: L10.n });
var TRn = L.trackRecord({ series: { AAA: LA }, qqq: null, alt: LQ, asOf: LAST });
t("QQQM with no closes at all (its fetch failed) → never QQQ instead: every window ไม่มีข้อมูล (null), named QQQM",
  TRn.periods.every(function (p) { return p.qqq === null && p.ddQqq === null && p.bench === "QQQM"; }), TRn.periods.map(function (p) { return [p.key, p.bench, p.qqq]; }));
var TRm = L.trackRecord({ series: { AAA: LA }, qqq: LM.slice(0, -1), alt: LQ, asOf: LAST });
t("QQQM reaches back but its 18 Dec row is missing → 5 ปี null (the p7c-3 rule), never switched to QQQ",
  per(TRm, "5y").qqq === null && per(TRm, "5y").bench === "QQQM", { q: per(TRm, "5y").qqq, b: per(TRm, "5y").bench });
var TRa = L.trackRecord({ series: { AAA: LA }, qqq: LM, alt: null, asOf: LAST });
t("10 ปี needs QQQ but it has no closes → null (ไม่มีข้อมูล, never 0), named QQQ · 5 ปี still QQQM",
  per(TRa, "10y").qqq === null && per(TRa, "10y").ddQqq === null && per(TRa, "10y").bench === "QQQ" && typeof per(TRa, "5y").qqq === "number",
  { q10: per(TRa, "10y").qqq, b10: per(TRa, "10y").bench, q5: per(TRa, "5y").qqq });
var LS = ser(DL.filter(function (d) { return d >= "2021-07-29"; }), function (i) { return 30 + i; });   // listed 29 Jul 2021
var TRs = L.trackRecord({ series: { AAA: LA, NEW: LS }, qqq: LM, alt: LQ, asOf: LAST });
t("a stock listed in Jul 2021 counts from 5 ปี down (n 2) but not in 10 ปี (n 1) · of 2",
  per(TRs, "5y").n === 2 && per(TRs, "10y").n === 1 && TRs.of === 2, { n5: per(TRs, "5y").n, n10: per(TRs, "10y").n, of: TRs.of });
function lbars(s) { return { bars: bars(s.map(function (p) { return p[0]; }), s.map(function (p) { return p[1]; })), fetchedAt: new Date(NOW).toISOString() }; }
var CL = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: lbars(LA) }, benchmark: lbars(LM), alt: lbars(LQ) });
t("compute: alt ({ bars, fetchedAt } of QQQ) reaches the track record — 10 ปี named QQQ with QQQ's number · track.bench stays QQQM",
  !!CL.track && CL.track.bench === "QQQM" && per(CL.track, "10y").bench === "QQQ" && per(CL.track, "10y").qqq === L10.qqq, CL.track && per(CL.track, "10y"));

console.log("== final review 1: a market holiday does not use up a day ==");
// Fri 25 Dec 2026 is a US market holiday: no bar. A ขาย on Wed 23 Dec, the page's close Mon 28 Dec = bars 23 · 24 · 28 → day 3
var DH = weekdays(262, "2026-12-28").filter(function (d) { return d !== "2026-12-25"; });
function crashOn(day) { return DH.map(function (d, i) { return d < day ? 100 + i : 150 - (i - DH.indexOf(day)); }); }
var HN = Date.parse("2026-12-29T03:00:00Z");
var CH1 = L.compute({ tickers: ["AAA"], now: HN, data: { AAA: { bars: bars(DH, crashOn("2026-12-23")), fetchedAt: "2026-12-29T03:00:00.000Z" } } });
t("ขาย on Wed 23 Dec, closed Fri 25 Dec, page Mon 28 Dec → still on the page, day 3 (not day 4)", CH1.signals.length === 1 && CH1.signals[0].date === "2026-12-23" && CH1.signals[0].day === 3, CH1);
var CH2 = L.compute({ tickers: ["AAA"], now: HN, data: { AAA: { bars: bars(DH, crashOn("2026-12-24")), fetchedAt: "2026-12-29T03:00:00.000Z" } } });
t("ขาย on Thu 24 Dec, page Mon 28 Dec → day 2 (the orange light is not skipped)", CH2.signals.length === 1 && CH2.signals[0].day === 2, CH2.signals);
t("rowOf gives the trading days since the newest signal (eventBars): 23 Dec → 28 Dec = 3", L.rowOf("AAA", DH.map(function (d, i) { return [d, crashOn("2026-12-23")[i]]; })).eventBars === 3);
var DT = weekdays(330, LAST), cT = [];
for (var q = 0; q < 330; q++) cT.push(q < 300 ? 100 + q : q < 318 ? cT[q - 1] * 0.99 : cT[q - 1] * 1.03);
var RT = L.rowOf("AAA", DT.map(function (d, k) { return [d, cT[k]]; }));
t("TOPUP through rowOf: a rise, a dip (ลด 50%), a rise again → the newest signal เติมกลับ, the system full", RT.event && RT.event.kind === "TOPUP" && RT.held === "full", { ev: RT.event, held: RT.held });

console.log("== the handler: GET /api/ohlc?mode=7c ==");
// the live closes come straight from Yahoo (the provider's fetchYahooBars) — not through getHistoricalBars, whose one-file
// cache is read and rewritten whole on every call (117 MB on the local server: ~3 s a stock, one after another)
var PROV = require("../lib/backtest/marketDataProvider.js");
var SRC = require("fs").readFileSync(require("path").join(__dirname, "..", "lib", "public-7c-signals.js"), "utf8");
t("the provider exports fetchYahooBars · the signals read it, never getHistoricalBars (no cache file per stock)",
  typeof PROV.fetchYahooBars === "function" && /fetchYahooBars/.test(SRC) && !/getHistoricalBars/.test(SRC));
var VJF = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "vercel.json"), "utf8"));
t("vercel.json gives api/ohlc.js up to 60 s (24–40 stocks in one call)", !!VJF.functions && !!VJF.functions["api/ohlc.js"] && VJF.functions["api/ohlc.js"].maxDuration === 60, VJF.functions);
var H = require("../api/ohlc.js");
t("api/ohlc.js exports sevenC(req, res, deps)", typeof H.sevenC === "function");
function fakeRes() {
  var r = { statusCode: 0, headers: {}, body: null };
  r.setHeader = function (k, v) { r.headers[k.toLowerCase()] = v; };
  r.end = function (b) { r.body = b; };
  return r;
}
var DOC = { v: 1, updatedAt: "2026-12-18T10:00:00.000Z", config: { savedAt: 1, grades: [{ name: "A", cap: 15, min: 10, max: 15 }], gradeOf: { AAA: "A", BBB: "A" },
  tickers: ["AAA", "BBB"], holdings: ["ZZHELD"], weights: { AAA: 12.5, ZZHELD: 7 }, source: "pm" } };
var asked = [];
var deps = { readDoc: function () { return Promise.resolve(DOC); },
  getBars: function (tk) { asked.push(tk); return Promise.resolve(tk === "AAA" ? data(crash) : tk === "BBB" ? data(rise) : tk === "QQQM" || tk === "QQQ" ? data(rise) : { bars: [], error: "x" }); },
  now: function () { return NOW; } };
var steps = [];
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c", headers: {} }, res, deps).then(function () {
    var body = JSON.parse(res.body);
    t("200 with no password · ok · asOf 18 Dec · AAA ขาย day 1 (ROC −49.49%) · BBB quiet", res.statusCode === 200 && body.ok === true && body.asOf === LAST &&
      same(body.signals, [{ ticker: "AAA", kind: "SELL", date: LAST, day: 1, close: 150, roc: -49.49 }]) && same(body.quiet, ["BBB"]), body);
    t("fetched the watchlist tickers (AAA, BBB) + QQQM and QQQ for the comparison line — not the held one", same(asked.slice().sort(), ["AAA", "BBB", "QQQ", "QQQM"]), asked);
    // these closes begin 19 Dec 2025, after the 1-year start (18 Dec 2025): no stock has a close there, so 1y is left out
    t("the answer carries the track record: 1m · 3m · 6m · live (no 1y: no close on its start) · QQQM numbers present, named on each window · version p7c-4",
      !!body.track && same(body.track.periods.map(function (p) { return p.key; }), ["1m", "3m", "6m", "live"]) && typeof body.track.periods[0].qqq === "number" && body.track.bench === "QQQM" &&
      body.track.periods.every(function (p) { return p.bench === "QQQM"; }) && body.version === "p7c-4",
      body.track && body.track.periods.map(function (p) { return p.key; }));
    t("the answer never carries holdings, weights, grades or the held ticker", !/ZZHELD|weights|holdings|gradeOf|grades|12\.5/.test(res.body), res.body);
    t("cache: s-maxage=900, stale-while-revalidate=86400 · JSON", res.headers["cache-control"] === "s-maxage=900, stale-while-revalidate=86400" && /application\/json/.test(res.headers["content-type"]), res.headers);
    t("computedAt is the server's time (ISO)", body.computedAt === new Date(NOW).toISOString(), body.computedAt);
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: function () { return Promise.reject(new Error("https://secret.example/rest/v1 failed")); }, getBars: deps.getBars, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("the settings copy cannot be read → 502 · ok false · a plain reason with no server detail · short cache (60 s)",
      res.statusCode === 502 && body.ok === false && body.error === "settings-unreadable" && !/secret|rest\/v1/.test(res.body) && res.headers["cache-control"] === "s-maxage=60", { status: res.statusCode, body: res.body, h: res.headers });
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: function () { return Promise.resolve(null); }, getBars: deps.getBars, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("no settings copy yet → 200 · ok true · count 0 · empty lists", res.statusCode === 200 && body.ok === true && body.count === 0 && body.signals.length === 0, body);
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: deps.readDoc, getBars: function (tk) { return tk === "AAA" ? Promise.reject(new Error("boom")) : deps.getBars(tk); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("one fetch throws → that stock listed failed, the others still worked out", same(body.failed, ["AAA"]) && same(body.quiet, ["BBB"]), body);
    t("final review 2: some stocks failed → a short cache (60 s), not 15 minutes", res.headers["cache-control"] === "s-maxage=60", res.headers);
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: deps.readDoc, getBars: function (tk) { return tk === "QQQM" ? Promise.reject(new Error("429")) : deps.getBars(tk); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("QQQM cannot be fetched → the signals and the track record still come · QQQM numbers null (never 0) · a short cache (60 s)",
      res.statusCode === 200 && same(body.failed, []) && !!body.track && body.track.periods[0].qqq === null && res.headers["cache-control"] === "s-maxage=60",
      { status: res.statusCode, q: body.track && body.track.periods[0].qqq, h: res.headers });
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: deps.readDoc, getBars: function (tk) { return tk === "QQQ" ? Promise.reject(new Error("429")) : deps.getBars(tk); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("p7c-4: QQQ cannot be fetched but no window needs it (QQQM reaches back far enough) → nothing missing · the full cache (900 s)",
      res.statusCode === 200 && body.track.periods.every(function (p) { return typeof p.qqq === "number"; }) && res.headers["cache-control"] === "s-maxage=900, stale-while-revalidate=86400",
      { h: res.headers, q: body.track && body.track.periods.map(function (p) { return p.qqq; }) });
  });
});
steps.push(function () {
  var res = fakeRes();
  var DOC1 = { config: { tickers: ["AAA"] } };
  var long = { AAA: lbars(LA), QQQM: lbars(LM) };
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: function () { return Promise.resolve(DOC1); },
    getBars: function (tk) { return long[tk] ? Promise.resolve(long[tk]) : Promise.reject(new Error("429")); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body), p10 = per(body.track, "10y");
    t("p7c-4: 10 ปี needs QQQ and QQQ cannot be fetched → 10 ปี ไม่มีข้อมูล (null), named QQQ · a short cache (60 s) · the rest of the answer still comes",
      res.statusCode === 200 && !!p10 && p10.qqq === null && p10.bench === "QQQ" && typeof per(body.track, "5y").qqq === "number" && res.headers["cache-control"] === "s-maxage=60",
      { h: res.headers, p10: p10 && { q: p10.qqq, b: p10.bench } });
  });
});
steps.push(function () {
  console.log("== final review 2: Yahoo down for every stock ==");
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: deps.readDoc, getBars: function () { return Promise.reject(new Error("429")); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("no stock produced a close → 503 · ok false · prices-unavailable · no-store (the CDN never keeps it as the page)",
      res.statusCode === 503 && body.ok === false && body.error === "prices-unavailable" && res.headers["cache-control"] === "no-store", { status: res.statusCode, body: body, h: res.headers });
  });
});
steps.push(function () {
  console.log("== final review 3: only the one address is worked out ==");
  var res = fakeRes();
  return H({ url: "/api/ohlc?mode=7c&x=1", method: "GET", headers: {} }, res).then(function () {
    var body = JSON.parse(res.body);
    t("api/ohlc.js hands ?mode=7c to the signals · any other query (?mode=7c&x=1) → 400 bad-query, cacheable, nothing read or fetched",
      res.statusCode === 400 && body.ok === false && body.error === "bad-query" && res.headers["cache-control"] === "s-maxage=3600", { status: res.statusCode, body: res.body, h: res.headers });
    var res2 = fakeRes(), read = 0;
    return H.sevenC({ url: "/api/ohlc?mode=7c", method: "POST" }, res2, { readDoc: function () { read++; return deps.readDoc(); }, getBars: deps.getBars, now: deps.now }).then(function () {
      t("…POST → 405, the settings copy not read", res2.statusCode === 405 && read === 0, { status: res2.statusCode, read: read });
    });
  });
});
steps.push(function () {
  var n = 0, clock = NOW;
  var h = L.makeHandler({ readDoc: deps.readDoc, getBars: function (tk) { n++; return deps.getBars(tk); }, now: function () { return clock; } });
  var r1 = fakeRes(), r2 = fakeRes(), r3 = fakeRes();
  return h({ url: "/api/ohlc?mode=7c", method: "GET" }, r1).then(function () {
    clock = NOW + 4 * 60e3;
    return h({ url: "/api/ohlc?mode=7c", method: "GET" }, r2);
  }).then(function () {
    t("final review 3: a warm instance answers again within 5 minutes from memory (2 stocks + QQQM + QQQ fetched once) · the same body", n === 4 && r2.statusCode === 200 && r2.body === r1.body, { n: n });
    clock = NOW + 6 * 60e3;
    return h({ url: "/api/ohlc?mode=7c", method: "GET" }, r3);
  }).then(function () {
    t("…after 5 minutes it works it out again (8 fetches)", n === 8 && r3.statusCode === 200, n);
  });
});

steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
