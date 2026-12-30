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
// p7c-4 (2026-12-24) added 2 · 3 · 4 · 5 · 10 year windows · p7c-5 (the same day, the user: "เอาผลตอบแทนย้อนหลังออกไปดีกว่า
// เอาแค่ ตั้งแต่ 22/12") took every back-tested window away — the record is "since 22 Dec" only, measured on QQQM
t("lib/public-7c-signals.js loads · VERSION p7c-5 · ALERT_DAYS 3 · BENCHMARK QQQM · no QQQ stand-in any more",
  L.VERSION === "p7c-5" && L.ALERT_DAYS === 3 && L.BENCHMARK === "QQQM" && L.ALT_BENCHMARK === undefined);
// the fetch starts at a fixed day — 800 days before 22 Dec 2026 — so the system's position on 22 Dec (where the record opens) is
// worked out from the same closes every day; a start that slid with today would move it (and drop 22 Dec out of reach ~2029)
var SRC7 = require("fs").readFileSync(require("path").join(__dirname, "..", "lib", "public-7c-signals.js"), "utf8");
t("p7c-5: closes fetched from 13 Oct 2024 (800 days before 22 Dec 2026) — on 24 Dec 2026 and in 2030 alike · the fetch uses it",
  typeof L.historyStart === "function" && L.historyStart(Date.parse("2026-12-24T03:00:00Z")) === "2024-10-13" &&
  L.historyStart(Date.parse("2030-06-01T00:00:00Z")) === "2024-10-13" && /historyStart\(/.test(SRC7.slice(SRC7.indexOf("function defaultDeps"))),
  typeof L.historyStart === "function" ? [L.historyStart(Date.parse("2026-12-24T03:00:00Z")), L.historyStart(Date.parse("2030-06-01T00:00:00Z"))] : null);
t("the fetch's last day is ohlcEndDate(tk, now) — a stock through tomorrow from 22:00 UTC (2026-12-30 · lib/ohlc-end-date.js)",
  SRC7.indexOf('require("./ohlc-end-date")') >= 0 && SRC7.slice(SRC7.indexOf("function defaultDeps")).indexOf("ohlcEndDate(tk, now)") >= 0);
t("…a clock before 22 Dec still gets 800 days of closes (the earlier of the two starts)",
  typeof L.historyStart === "function" && L.historyStart(Date.parse("2026-01-01T00:00:00Z")) === new Date(Date.parse("2026-01-01T00:00:00Z") - 800 * DAY).toISOString().slice(0, 10));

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

console.log("== the track record: since 22 Dec — the only window (p7c-5) ==");
// 2026-12-24 (the user): "เอาผลตอบแทนย้อนหลังออกไปดีกว่า เอาแค่ ตั้งแต่ 22/12" — the 1 month … 10 year windows are gone; the record
// counts from the close the page went live (LIVE_FROM) and grows by itself every day
var LIVE = L.LIVE_FROM, END = "2027-01-29";                    // a Friday, 27 closes after 22 Dec
var D2 = weekdays(340, END);
function ser(dates, f) { return dates.map(function (d, i) { return [d, f(i)]; }); }
function at(s, day) { var r = null; s.forEach(function (p) { if (p[0] <= day) r = p; }); return r; }
function r4(x) { return Math.round(x * 1e4) / 1e4; }
var TA = ser(D2, function (i) { return 100 + i; });          // bought on bar 199, filled bar 200 (mid 2026), held since
var TB = ser(D2, function (i) { return 500 - i; });          // always under its SMA 200: never bought (cash 1)
var TQ = ser(D2, function (i) { return 200 + i; });          // QQQM
var TE = ser(D2.slice(-245), function (i) { return 100 + i; });   // 245 closes: its ซื้อ filled late Nov, held through the window
var TR = L.trackRecord({ series: { AAA: TA, BBB: TB, EEE: TE }, qqq: TQ, asOf: END });
t("one window only — live, from 22 Dec 2026 to the page's close (no 1 เดือน … 10 ปี, though the closes reach back far enough for 1 เดือน)",
  !!TR && same(TR.periods.map(function (p) { return [p.key, p.from, p.to]; }), [["live", LIVE, END]]), TR && TR.periods.map(function (p) { return [p.key, p.from, p.to]; }));
var P1 = TR.periods[0];
var rA = at(TA, END)[1] / at(TA, LIVE)[1], rB = at(TB, END)[1] / at(TB, LIVE)[1], rQ = at(TQ, END)[1] / at(TQ, LIVE)[1], rE = at(TE, END)[1] / at(TE, LIVE)[1];
t("three stocks: AAA and EEE held through the window, BBB cash → system = (rAAA + rEEE + 1) / 3 − 1 · hold = (rAAA + rBBB + rEEE) / 3 − 1 · n 3",
  P1.n === 3 && P1.sys === r4((rA + rE + 1) / 3 - 1) && P1.hold === r4((rA + rB + rE) / 3 - 1), { sys: P1.sys, want: r4((rA + rE + 1) / 3 - 1), hold: P1.hold, n: P1.n });
t("…QQQM line = its 29 Jan close ÷ its 22 Dec close − 1 · no trades inside the window (EEE's ซื้อ filled before 22 Dec)",
  P1.qqq === r4(rQ - 1) && P1.trades === 0, { qqq: P1.qqq, want: r4(rQ - 1), trades: P1.trades });
t("held / of: the system holds AAA and EEE now, not BBB → 2 of 3", TR.held === 2 && TR.of === 3, { held: TR.held, of: TR.of });
var P1two = L.trackRecord({ series: { AAA: TA, BBB: TB }, qqq: TQ, asOf: END }).periods[0];
t("two stocks only: system = (AAA + cash) / 2 · hold = (AAA + BBB) / 2 · n 2",
  P1two.sys === r4((rA + 1) / 2 - 1) && P1two.hold === r4((rA + rB) / 2 - 1) && P1two.trades === 0 && P1two.n === 2, P1two);
t("…the curve starts at 22 Dec (1, 1, 1) and ends on the page's close with the same numbers as the summary",
  same(P1two.curve[0], [LIVE, 1, 1, 1]) && P1two.curve[P1two.curve.length - 1][0] === END &&
  Math.abs(P1two.curve[P1two.curve.length - 1][1] - (P1two.sys + 1)) < 1.5e-4 && Math.abs(P1two.curve[P1two.curve.length - 1][3] - (P1two.qqq + 1)) < 1.5e-4,
  [P1two.curve[0], P1two.curve[P1two.curve.length - 1]]);
t("…deepest fall: the system only rises (0) · hold only falls (BBB falls faster) → its deepest fall is where it ends",
  P1two.ddSys === 0 && P1two.ddHold < 0 && Math.abs(P1two.ddHold - P1two.hold) < 2e-4, { ddSys: P1two.ddSys, ddHold: P1two.ddHold, hold: P1two.hold });
var TN = ser(D2.slice(-210), function (i) { return 100 + i; });   // its ซื้อ fills on its bar 200 — inside the window
var fillDay = D2[D2.length - 210 + 200];
var PN = L.trackRecord({ series: { AAA: TA, NNN: TN }, qqq: TQ, asOf: END }).periods[0];
t("a ซื้อ filled inside the window counts as a trade · that slot is cash until the fill, then 0.997 × close ÷ the fill's close",
  fillDay > LIVE && PN.trades === 1 && PN.sys === r4((rA + 0.997 * at(TN, END)[1] / at(TN, fillDay)[1]) / 2 - 1),
  { fillDay: fillDay, trades: PN.trades, sys: PN.sys, want: r4((rA + 0.997 * at(TN, END)[1] / at(TN, fillDay)[1]) / 2 - 1) });
var TX = ser(D2, function (i) { return i < 336 ? 100 + i : i === 336 ? 150 : 140; });
var PX = L.trackRecord({ series: { AAA: TX }, qqq: null, asOf: END }).periods[0];
t("a ขาย inside the window (26 Jan) fills at the next close (140) paying 0.3% → system = 140 × 0.997 / its 22 Dec close − 1 · one trade",
  PX.sys === r4(140 * 0.997 / at(TX, LIVE)[1] - 1) && PX.trades === 1, { sys: PX.sys, want: r4(140 * 0.997 / at(TX, LIVE)[1] - 1), trades: PX.trades });
t("no QQQM closes → its numbers are null (never 0) and the curve's third value is null", PX.qqq === null && PX.ddQqq === null && PX.curve.every(function (c) { return c[3] === null; }), PX);
// p7c-3 final review: the index's closes stop before the stocks' — measured to an earlier day, or not at all — so it needs a close on the window's last day
var PQ1 = L.trackRecord({ series: { AAA: TA, BBB: TB }, qqq: TQ.slice(0, -1), asOf: END }).periods[0];
t("the index has no close on the window's last day (its newest row missing) → null (ไม่มีข้อมูล, never measured to an earlier day)",
  PQ1.qqq === null && PQ1.ddQqq === null && PQ1.curve.every(function (c) { return c[3] === null; }), { qqq: PQ1.qqq, ddQqq: PQ1.ddQqq });
var PQ2 = L.trackRecord({ series: { AAA: TA, BBB: TB }, qqq: TQ.filter(function (p) { return p[0] < "2026-12-10"; }), asOf: END }).periods[0];
t("…the index ended before the window started → null (never 0.0% · DD 0.0%)", PQ2.qqq === null && PQ2.ddQqq === null, { qqq: PQ2.qqq, ddQqq: PQ2.ddQqq });
t("…the stocks' numbers do not move when the index is missing (same as with it)", PQ1.sys === P1two.sys && PQ1.hold === P1two.hold && PQ1.ddHold === P1two.ddHold, { sys: PQ1.sys, want: P1two.sys });
function upTo(s) { return s.filter(function (p) { return p[0] <= LIVE; }); }
var P0 = L.trackRecord({ series: { AAA: upTo(TA), BBB: upTo(TB) }, qqq: upTo(TQ), asOf: LIVE }).periods[0];
t("no close after 22 Dec yet → one point, all 0 (the index too, when it has the 22 Dec close), no trades",
  P0.curve.length === 1 && P0.sys === 0 && P0.hold === 0 && P0.qqq === 0 && P0.trades === 0, P0);
t("no stock with a closes series → no track (null)", L.trackRecord({ series: {}, qqq: TQ, asOf: END }) === null && L.trackRecord(null) === null);
// final review ruling: a stock with no 7C zone yet (fewer than 200 closes, shown as ข้อมูลยังไม่ถึง 200 วัน) is left out of BOTH lines
var TS = ser(D2.slice(-150), function (i) { return 50 + 2 * i; });
var PS = L.trackRecord({ series: { AAA: TA, BBB: TB, SSS: TS }, qqq: TQ, asOf: END });
t("a stock with fewer than 200 closes counts in neither line: same numbers as without it · n 2 · of 2",
  same(PS.periods[0], P1two) && PS.of === 2 && PS.periods[0].n === 2, { with: PS.periods[0].hold, without: P1two.hold, of: PS.of });
// a stock listed after 22 Dec (once it has 200 closes, mid 2028 on) has no close on the window's start → left out, n counts the rest
var DF = weekdays(800, "2028-06-30");
var PF = L.trackRecord({ series: { AAA: ser(DF, function (i) { return 100 + i; }), NEW: ser(DF.filter(function (d) { return d >= "2027-02-01"; }), function (i) { return 50 + i; }) }, qqq: null, asOf: "2028-06-30" });
t("a stock listed in Feb 2027 (with 200+ closes by mid 2028) has no close on 22 Dec → left out of the window: n 1 · of 2",
  PF.periods.length === 1 && PF.periods[0].n === 1 && PF.of === 2, { n: PF.periods[0].n, of: PF.of });
var NOW2 = Date.parse("2027-01-30T03:00:00Z");
function bars2(s) { return { bars: bars(s.map(function (p) { return p[0]; }), s.map(function (p) { return p[1]; })), fetchedAt: new Date(NOW2).toISOString() }; }
var CT = L.compute({ tickers: ["AAA", "BBB"], now: NOW2, data: { AAA: bars2(TA), BBB: bars2(TB) }, benchmark: bars2(TQ) });
t("compute hands back the track record for the stocks it worked out, with QQQM as the benchmark, named (bench QQQM · fee 0.003 · live 22 Dec)",
  !!CT.track && CT.track.bench === "QQQM" && CT.track.fee === 0.003 && CT.track.live === LIVE && CT.track.periods.length === 1 &&
  CT.track.periods[0].sys === P1two.sys && CT.track.periods[0].qqq === P1two.qqq, CT.track && CT.track.periods[0]);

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
  getBars: function (tk) { asked.push(tk); return Promise.resolve(tk === "AAA" ? data(crash) : tk === "BBB" ? data(rise) : tk === "QQQM" ? data(rise) : { bars: [], error: "x" }); },
  now: function () { return NOW; } };
var steps = [];
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c", headers: {} }, res, deps).then(function () {
    var body = JSON.parse(res.body);
    t("200 with no password · ok · asOf 18 Dec · AAA ขาย day 1 (ROC −49.49%) · BBB quiet", res.statusCode === 200 && body.ok === true && body.asOf === LAST &&
      same(body.signals, [{ ticker: "AAA", kind: "SELL", date: LAST, day: 1, close: 150, roc: -49.49 }]) && same(body.quiet, ["BBB"]), body);
    t("fetched the watchlist tickers (AAA, BBB) + QQQM for the comparison line — not the held one, not QQQ", same(asked.slice().sort(), ["AAA", "BBB", "QQQM"]), asked);
    t("the answer carries the track record: live only (since 22 Dec) · QQQM number present, named · version p7c-5",
      !!body.track && same(body.track.periods.map(function (p) { return p.key; }), ["live"]) && typeof body.track.periods[0].qqq === "number" && body.track.bench === "QQQM" &&
      body.version === "p7c-5", body.track && body.track.periods.map(function (p) { return p.key; }));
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
    t("final review 3: a warm instance answers again within 5 minutes from memory (2 stocks + QQQM fetched once) · the same body", n === 3 && r2.statusCode === 200 && r2.body === r1.body, { n: n });
    clock = NOW + 6 * 60e3;
    return h({ url: "/api/ohlc?mode=7c", method: "GET" }, r3);
  }).then(function () {
    t("…after 5 minutes it works it out again (6 fetches)", n === 6 && r3.statusCode === 200, n);
  });
});

steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
