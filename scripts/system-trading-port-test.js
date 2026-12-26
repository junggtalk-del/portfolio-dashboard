// The real portfolio vs the system's own portfolio — the math (public/system-trading-port.js)
//   node scripts/system-trading-port-test.js
// Spec: docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md · plan: docs/superpowers/plans/2026-12-19-sdt-real-vs-system.md
// What must stay true:
//   · both portfolios start from what AI Portfolio Manager holds, valued at D0's closes × D0's ECB rate · SGOV is cash ·
//     a holding with no US-dollar close stays at PM's baht value
//   · the system carries out the orders it wrote on the previous trading day at today's close, 0.3% on every trade,
//     sells before buys, a buy cut down when the cash does not cover it — then decides today's orders with the engine
//     as it is (weights from its own holdings at today's close)
//   · nothing that is not a number becomes 0
// Real engine + technical indicators in Node; made-up closes; no network.
"use strict";
var path = require("path");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 700) : "")); }
}
var ST = require(path.join(PUB, "system-trading-engine.js"));
var P = null;
try { P = require(path.join(PUB, "system-trading-port.js")); } catch (e) { P = null; }
if (!P) {
  t("public/system-trading-port.js loads", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}
function near(a, b, eps) { return typeof a === "number" && Math.abs(a - b) < (eps || 1e-6); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---- closes: one bar a calendar day ending on `last` (like the engine test) · [[date, close]] oldest first
var D = "2026-12-18";
function days(n, last) {
  var end = Date.parse((last || D) + "T00:00:00Z"), out = [];
  for (var i = n - 1; i >= 0; i--) out.push(new Date(end - i * 864e5).toISOString().slice(0, 10));
  return out;
}
function chain(start, parts) { var out = [], p = start; parts.forEach(function (s) { for (var i = 0; i < s[0]; i++) { p += s[1]; out.push(Math.round(p * 100) / 100); } }); return out; }
function ser(closes, last) { var ds = days(closes.length, last); return closes.map(function (c, i) { return [ds[i], c]; }); }
function flat(v, n, last) { var c = []; for (var i = 0; i < (n || 10); i++) c.push(v); return ser(c, last); }
var UP = function (last) { return ser(chain(100, [[288, 1]]), last); };                            // meets all three
var EMA_BEAR_ABOVE = function (last) { return ser(chain(100, [[258, 1], [30, -2]]), last); };      // REDUCE when held (last close 298)
var W1 = [{ ticker: "AAA", grade: "A", cap: 15, min: 10, max: 15 }];
var W2 = W1.concat([{ ticker: "BBB", grade: "B", cap: 8, min: 7, max: 10 }]);

console.log("== rateOn · closeOn ==");
var RATES = { "2026-12-17": 35.1, "2026-12-19": 35.3, "2026-12-15": 0, "2026-12-16": "abc" };
t("rateOn: the rate on the day, or the last earlier one (a weekend / ECB holiday)", P.rateOn(RATES, "2026-12-18") === 35.1 && P.rateOn(RATES, "2026-12-19") === 35.3);
t("rateOn: nothing on or before the day → null · 0 and \"abc\" are not rates", P.rateOn(RATES, "2026-12-16") === null && P.rateOn(null, D) === null);
var CS = { AAA: [["2026-12-15", 10], ["2026-12-16", "abc"], ["2026-12-17", 12]] };
t("closeOn: the close on the day or the last earlier one · a bad close is skipped", P.closeOn(CS, "AAA", "2026-12-17") === 12 && P.closeOn(CS, "AAA", "2026-12-16") === 10 && P.closeOn(CS, "AAA", "2026-12-14") === null && P.closeOn(CS, "ZZZ", D) === null);
t("COST = 0.003 (the user: fees + slippage 0.3% a trade) · version sdtp-3 (2026-12-26: + the Dip rule)", P.COST === 0.003 && P.VERSION === "sdtp-3");

console.log("== startRun: both portfolios from what PM holds ==");
var SLEEVE = { holdings: [
  { ticker: "AAA", quantity: 10, valueThb: 35000, priced: true },
  { ticker: "SGOV", quantity: 100, valueThb: 350000, priced: true },
  { ticker: "7203.T", quantity: 5, valueThb: 9000, priced: false },
  { ticker: "NVDA", quantity: null, valueThb: 40000, priced: true }], cashThb: 100000 };
var SSER = { AAA: flat(100, 5), SGOV: flat(100, 5), NVDA: flat(200, 5) };
var RUN = P.startRun({ id: "r1", now: Date.parse("2026-12-19T02:00:00Z"), sleeve: SLEEVE, series: SSER, rates: { "2026-12-18": 40 }, d0: D });
var R = RUN && RUN.run;
t("startRun ok · id · d0 · startRate 40 · startedAt", !!RUN && RUN.ok === true && R.id === "r1" && R.d0 === D && R.startRate === 40 && R.startedAt === "2026-12-19T02:00:00.000Z", RUN);
t("SGOV is cash: 100 shares × $100 × 40 = ฿400,000 added to PM's ฿100,000 → ฿500,000 · no SGOV holding", !!R && R.start.cashThb === 500000 && !("SGOV" in R.start.holdings), R && R.start);
t("a holding with no US-dollar close (7203.T) keeps PM's baht value: flat ฿9,000", !!R && same(R.start.flat, { "7203.T": 9000 }), R && R.start);
t("no share count (NVDA): PM's value ÷ (close × rate) = 40000 ÷ (200 × 40) = 5 shares · listed in fromValue", !!R && R.start.holdings.NVDA === 5 && same(R.start.fromValue, ["NVDA"]) && R.start.holdings.AAA === 10, R && R.start);
t("start.closes = D0's close of every priced holding · empty settings, flows, splits, book", !!R && same(R.start.closes, { AAA: 100, NVDA: 200 }) && same(R.settings, []) && same(R.flows, []) && same(R.splits, []) && same(R.book, []), R);
t("a cash amount given on the confirmation replaces PM's", P.startRun({ id: "r", now: 0, sleeve: SLEEVE, series: SSER, rates: { "2026-12-18": 40 }, d0: D, cashThb: 1000 }).run.start.cashThb === 401000);
t("no cash known and none given → why no-cash", P.startRun({ id: "r", now: 0, sleeve: { holdings: SLEEVE.holdings, cashThb: null }, series: SSER, rates: { "2026-12-18": 40 }, d0: D }).why === "no-cash");
t("no rate on or before D0 → why no-rate", P.startRun({ id: "r", now: 0, sleeve: SLEEVE, series: SSER, rates: {}, d0: D }).why === "no-rate");
t("a priced holding with no close on or before D0 → why no-price:NVDA", P.startRun({ id: "r", now: 0, sleeve: SLEEVE, series: { AAA: SSER.AAA, SGOV: SSER.SGOV }, rates: { "2026-12-18": 40 }, d0: D }).why === "no-price:NVDA");
t("nothing held and no cash → why no-holdings", P.startRun({ id: "r", now: 0, sleeve: { holdings: [], cashThb: 0 }, series: {}, rates: { "2026-12-18": 40 }, d0: D }).why === "no-holdings");
t("a cash amount that is not a number (\"1e2\", NaN, \"\") is refused, never 0", P.startRun({ id: "r", now: 0, sleeve: SLEEVE, series: SSER, rates: { "2026-12-18": 40 }, d0: D, cashThb: "1e2" }).why === "bad-cash" && P.startRun({ id: "r", now: 0, sleeve: SLEEVE, series: SSER, rates: { "2026-12-18": 40 }, d0: D, cashThb: NaN }).why === "bad-cash");
t("startRun does not change the sleeve it is given", (function () { var s = JSON.parse(JSON.stringify(SLEEVE)); P.startRun({ id: "r", now: 0, sleeve: s, series: SSER, rates: { "2026-12-18": 40 }, d0: D }); return same(s, SLEEVE); })());

console.log("== stepSystem: carry out yesterday's orders at today's close ==");
function st(shares, cash, orders) { return { shares: shares, cash: cash, flat: {}, orders: orders || [], lastDate: "2026-12-17" }; }
var S1 = P.stepSystem(st({ AAA: 10 }, 0, [{ ticker: "AAA", side: "sell", shares: 10, why: "SELL" }]), { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("SELL 10 at $50 × 35: ฿17,500 − 0.3% (฿52.50) → cash ฿17,447.50 · nothing left held", near(S1.cash, 17447.5) && !S1.shares.AAA, S1);
t("…the trade as written: side, shares, price, rate, thb, costThb, why, orderDate", same(S1.trades[0], { ticker: "AAA", side: "sell", shares: 10, price: 50, rate: 35, thb: 17500, costThb: 52.5, why: "SELL", orderDate: "2026-12-17" }), S1.trades);
var S2 = P.stepSystem(st({ AAA: 3 }, 0, [{ ticker: "AAA", side: "sell", shares: 4, why: "REDUCE" }]), { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("REDUCE asks for 4 but 3 are held → sells 3", S2.trades.length === 1 && S2.trades[0].shares === 3 && !S2.shares.AAA, S2);
var S3 = P.stepSystem(st({}, 10000, [{ ticker: "AAA", side: "buy", shares: 10, why: "BUY" }]), { date: D, series: { AAA: flat(20, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("BUY 10 at $20 × 35: ฿7,000 + 0.3% (฿21) → cash ฿2,979 · 10 held", near(S3.cash, 2979) && S3.shares.AAA === 10 && S3.trades[0].thb === 7000 && S3.trades[0].costThb === 21, S3);
var S4 = P.stepSystem(st({}, 5000, [{ ticker: "AAA", side: "buy", shares: 10, why: "BUY" }]), { date: D, series: { AAA: flat(20, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("the cash no longer covers it: as many as ฿5,000 buys with the cost — floor2(5000 ÷ 702.1) = 7.12 · noted ลดขนาด — เงินไม่พอ · cash never below 0",
  S4.trades.length === 1 && S4.trades[0].shares === 7.12 && S4.trades[0].note === "ลดขนาด — เงินไม่พอ" && S4.cash >= 0 && near(S4.cash, 5000 - 4984 - 14.95), S4);
var S5 = P.stepSystem(st({ AAA: 5 }, 0, [{ ticker: "BBB", side: "buy", shares: 1, why: "BUY" }, { ticker: "AAA", side: "sell", shares: 5, why: "SELL" }]), { date: D, series: { AAA: flat(10, 3), BBB: flat(10, 3) }, rates: { "2026-12-18": 10 }, watchlist: [], flowThb: 0 });
t("sells before buys: the sale pays for the buy written before it", S5.trades.map(function (x) { return x.side; }).join(",") === "sell,buy" && S5.shares.BBB === 1, S5);
var S6 = P.stepSystem(st({}, 10000, [{ ticker: "BBB", side: "buy", shares: 1, why: "BUY" }]), { date: D, series: { BBB: flat(10, 3, "2026-12-17") }, rates: { "2026-12-18": 10 }, watchlist: [], flowThb: 0 });
t("no close for the stock on the day → no trade · its order goes on with note เลื่อน", S6.trades.length === 0 && S6.orders.length === 1 && S6.orders[0].ticker === "BBB" && S6.orders[0].note === "เลื่อน", S6);

console.log("== stepSystem: decide today's orders with the engine as it is ==");
// held AAA at about 20% on an EMA-bear-above-SMA series → the engine says REDUCE to 7.5% · the order = its deltaShares
var RSER = { AAA: EMA_BEAR_ABOVE() };
var last = RSER.AAA[RSER.AAA.length - 1][1];   // 298
var S7 = P.stepSystem(st({ AAA: 10 }, 417200), { date: D, series: RSER, rates: { "2026-12-18": 35 }, watchlist: W1, flowThb: 0 });
var value7 = 10 * last * 35 + 417200;
var E7 = ST.scan({ series: RSER, holdings: ["AAA"], weights: { AAA: 10 * last * 35 / value7 * 100 }, outside: 0, capital: value7, fx: 35, now: Date.parse(D + "T00:00:00Z") + 864e5, watchlist: W1 });
var r7 = E7.rows[0];
t("REDUCE: one sell order of |deltaShares| the engine gives for the system's own weight, capital and rate", r7.action === "REDUCE" && S7.orders.length === 1 && same(S7.orders[0], { ticker: "AAA", side: "sell", shares: Math.abs(r7.deltaShares), why: "REDUCE" }), { S7: S7.orders, r7: [r7.action, r7.deltaShares] });
t("…today's value is reported (after today's trades): ฿" + value7, near(S7.value, value7), S7.value);
var S8 = P.stepSystem(st({ AAA: 1 }, 417200), { date: D, series: RSER, rates: { "2026-12-18": 35 }, watchlist: W1, flowThb: 0 });
t("already at or below half its target (note reduced) → no order", S8.orders.length === 0, S8.orders);
var S9 = P.stepSystem(st({ BBB: 10 }, 417200), { date: D, series: { AAA: UP(), BBB: EMA_BEAR_ABOVE("2026-12-17") }, rates: { "2026-12-18": 35 }, watchlist: W2, flowThb: 0 });
t("a stock whose latest close is not today's (stale) gets no order", S9.orders.filter(function (o) { return o.ticker === "BBB"; }).length === 0, S9.orders);
var USER = { AAA: UP(), BBB: UP() };
var lastUp = USER.AAA[USER.AAA.length - 1][1];
var S10 = P.stepSystem(st({ AAA: 5 }, 1000000), { date: D, series: USER, rates: { "2026-12-18": 35 }, watchlist: W2, flowThb: 0 });
var value10 = 5 * lastUp * 35 + 1000000;
var E10 = ST.scan({ series: USER, holdings: ["AAA"], weights: { AAA: 5 * lastUp * 35 / value10 * 100 }, outside: 0, capital: value10, fx: 35, now: Date.parse(D + "T00:00:00Z") + 864e5, watchlist: W2 });
function rowOf(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
t("held below its band and meeting all three → a TOPUP buy of deltaShares · not held → a BUY of deltaShares",
  same(S10.orders, [{ ticker: "AAA", side: "buy", shares: rowOf(E10, "AAA").deltaShares, why: "TOPUP" }, { ticker: "BBB", side: "buy", shares: rowOf(E10, "BBB").deltaShares, why: "BUY" }]) && rowOf(E10, "AAA").notes.indexOf("topup") >= 0,
  { got: S10.orders, eng: [rowOf(E10, "AAA").action, rowOf(E10, "AAA").deltaShares, rowOf(E10, "BBB").action, rowOf(E10, "BBB").deltaShares] });
// outside the watchlist (ZZZ) and a holding with no USD close (flat) weigh on the engine as `outside`
var S11 = P.stepSystem({ shares: { AAA: 5, ZZZ: 10 }, cash: 1000000, flat: { "7203.T": 50000 }, orders: [], lastDate: "2026-12-17" },
  { date: D, series: { AAA: USER.AAA, BBB: USER.BBB, ZZZ: flat(30, 5) }, rates: { "2026-12-18": 35 }, watchlist: W2, flowThb: 0 });
var value11 = 5 * lastUp * 35 + 10 * 30 * 35 + 50000 + 1000000;
var E11 = ST.scan({ series: USER, holdings: ["AAA"], weights: { AAA: 5 * lastUp * 35 / value11 * 100 }, outside: (10 * 30 * 35 + 50000) / value11 * 100, capital: value11, fx: 35, now: Date.parse(D + "T00:00:00Z") + 864e5, watchlist: W2 });
t("what is held outside the watchlist + flat holdings reach the engine as outside % · value counts them",
  near(S11.value, value11) && same(S11.orders.map(function (o) { return [o.ticker, o.shares]; }), [["AAA", rowOf(E11, "AAA").deltaShares], ["BBB", rowOf(E11, "BBB").deltaShares]]), { got: S11.orders, value: S11.value, want: value11 });
t("an empty watchlist decides nothing (the engine's own default list is never used)", P.stepSystem(st({ AAA: 1 }, 100), { date: D, series: USER, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 }).orders.length === 0);

console.log("== stepSystem: money out, bad input ==");
var S12 = P.stepSystem(st({ AAA: 10, BBB: 10, ZZZ: 10 }, 1000), { date: D, series: { AAA: flat(100, 3), BBB: flat(100, 3), ZZZ: flat(100, 3) }, rates: { "2026-12-18": 10 }, watchlist: W2, flowThb: -5000 });
t("…a stock held outside the watchlist is never sold for it", S12.trades.filter(function (x) { return x.ticker === "ZZZ"; }).length === 0 && S12.shares.ZZZ === 10, S12);
var fA = S12.trades.filter(function (x) { return x.ticker === "AAA"; })[0], fB = S12.trades.filter(function (x) { return x.ticker === "BBB"; })[0];
t("a withdrawal larger than the cash sells the same fraction of each holding (with cost), why เงินออก · cash not below 0",
  !!fA && !!fB && fA.why === "เงินออก" && fB.why === "เงินออก" && near(fA.shares, fB.shares, 1e-4) && S12.cash >= 0 && S12.cash < 5, S12);
var S13 = P.stepSystem(st({ AAA: 10 }, 1000), { date: D, series: { AAA: flat(100, 3) }, rates: { "2026-12-18": 10 }, watchlist: [], flowThb: 2000 });
t("money in is cash: ฿1,000 + ฿2,000 = ฿3,000 · value ฿13,000", S13.cash === 3000 && near(S13.value, 13000), S13);
var S14 = P.stepSystem(st({ AAA: 10 }, 1000, [{ ticker: "AAA", side: "sell", shares: 10, why: "SELL" }]), { date: D, series: { AAA: [[D, "abc"]] }, rates: { "2026-12-18": 10 }, watchlist: W1, flowThb: 0 });
t("a held stock with no usable close at all → notes no-price:AAA · no trades · no orders · value null", same(S14.notes, ["no-price:AAA"]) && S14.trades.length === 0 && S14.orders.length === 0 && S14.value === null, S14);
var S15 = P.stepSystem(st({ AAA: 10 }, 1000, [{ ticker: "AAA", side: "sell", shares: 10, why: "SELL" }]), { date: D, series: { AAA: flat(100, 3) }, rates: { "2026-12-18": 0 }, watchlist: W1, flowThb: 0 });
t("no rate → notes no-rate · nothing traded or decided", same(S15.notes, ["no-rate"]) && S15.trades.length === 0 && S15.orders.length === 0, S15);
t("stepSystem does not change the state it is given", (function () { var s = st({ AAA: 10 }, 0, [{ ticker: "AAA", side: "sell", shares: 10, why: "SELL" }]), c = JSON.stringify(s); P.stepSystem(s, { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 }); return JSON.stringify(s) === c; })());
t("stepSystem reports the closes it used (for the split check): every stock held or traded that day", same(S5.closes, { AAA: 10, BBB: 10 }), S5.closes);

console.log("== systemState: start + the book ==");
var RUN2 = JSON.parse(JSON.stringify(R));
RUN2.book = [
  { date: D, settingsId: "s1", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 500000, trades: [], orders: [{ ticker: "AAA", side: "sell", shares: 10, why: "SELL" }] }, real: null },
  { date: "2026-12-21", settingsId: "s1", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 535000, trades: [{ ticker: "AAA", side: "sell", shares: 10, price: 100, rate: 35, thb: 35000, costThb: 105, why: "SELL", orderDate: D }], orders: [{ ticker: "NVDA", side: "buy", shares: 2, why: "TOPUP" }] }, real: null }];
var SS = P.systemState(RUN2);
t("systemState: start shares + every book trade · cash = the last day's · orders = the last day's · lastDate", same(SS.shares, { NVDA: 5 }) && SS.cash === 535000 && SS.orders[0].ticker === "NVDA" && SS.lastDate === "2026-12-21" && same(SS.flat, { "7203.T": 9000 }), SS);
var SS0 = P.systemState(R);
t("systemState of a run with no book yet: the start · no orders · lastDate null", same(SS0.shares, { AAA: 10, NVDA: 5 }) && SS0.cash === 500000 && SS0.orders.length === 0 && SS0.lastDate === null, SS0);
t("systemState(run, upTo) stops at that day", same(P.systemState(RUN2, D).shares, { AAA: 10, NVDA: 5 }) && P.systemState(RUN2, D).lastDate === D);

console.log("== tradingDays · realOf ==");
var TD = P.tradingDays({ AAA: [["2026-12-15", 1], ["2026-12-17", 1], ["2026-12-18", "x"]], BBB: [["2026-12-16", 1]], CCC: [["2026-12-19", 1]] }, ["AAA", "BBB"], "2026-12-15");
t("tradingDays: dates after `after` with a close in any listed ticker's series, sorted · other tickers and bad closes ignored", same(TD, ["2026-12-16", "2026-12-17"]), TD);
var RS = { holdings: [
  { ticker: "AAA", quantity: 5, valueThb: 1, priced: true },
  { ticker: "SGOV", quantity: 10, valueThb: 1, priced: true },
  { ticker: "7203.T", quantity: 5, valueThb: 9000, priced: false },
  { ticker: "NVDA", quantity: null, valueThb: 40000, priced: true }], cashThb: 1000 };
var RSER = { AAA: flat(100, 3), SGOV: flat(100, 3), NVDA: flat(200, 3) };
var RO = P.realOf(RS, RSER, { "2026-12-18": 40 }, D);
t("realOf: PM's share counts · SGOV folded into cash (10 × $100 × 40 + ฿1,000 = ฿41,000) · unpriced flat at PM's value · no share count → from value",
  same(RO, { holdings: { AAA: 5, NVDA: 5 }, cashThb: 41000, flat: { "7203.T": 9000 } }), RO);
var RON = P.realOf({ holdings: RS.holdings, cashThb: null }, RSER, { "2026-12-18": 40 }, D);
t("realOf: PM's cash unknown → cashThb null (the book carries the last one) · holdings still read", !!RON && RON.cashThb === null && RON.holdings.AAA === 5, RON);
t("realOf: no sleeve, or a share count it cannot work out (no quantity, no close) → null",
  P.realOf(null, RSER, { "2026-12-18": 40 }, D) === null && P.realOf({ holdings: [{ ticker: "NVDA", quantity: null, valueThb: 40000, priced: true }], cashThb: 0 }, {}, { "2026-12-18": 40 }, D) === null);

console.log("== advance: writing the book day by day ==");
// one calendar-day bar a day; AAA / BBB / CCC meet all three conditions all the way (a BUY when not held)
var FULL = UP("2026-12-22");
function cut(bars, d) { return bars.filter(function (b) { return b[0] <= d; }); }
function closeOf(bars, d) { for (var i = 0; i < bars.length; i++) if (bars[i][0] === d) return bars[i][1]; return null; }
function finalAfter(d) { return Date.parse(d + "T00:00:00Z") + 864e5 + 3600e3; }   // an hour after d's bar is final
var GR = [{ name: "A", cap: 15, min: 10, max: 15 }];
var SET1 = { watchlist: [{ ticker: "AAA", grade: "A" }], grades: GR };
var RATE = { "2026-12-01": 35 };
var D0 = "2026-12-16";
var START = P.startRun({ id: "run1", now: 0, sleeve: { holdings: [], cashThb: 100000 }, series: {}, rates: RATE, d0: D0 }).run;
var PM0 = { holdings: [], cashThb: 100000 };
function adv(run, upTo, extra) {
  var o = { series: { AAA: cut(FULL, upTo) }, scanAt: finalAfter(upTo), rates: RATE, settings: SET1, failed: [], pm: PM0, writtenAt: finalAfter(upTo) };
  Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
  return P.advance(run, o);
}
var A1 = adv(START, D0), B0 = A1.run.book[0];
t("empty book → D0 written with no trades, only orders (the signals at the start)",
  same(A1.added, [D0]) && A1.waiting === null && A1.run.book.length === 1 && B0.date === D0 && B0.system.trades.length === 0 &&
  B0.system.orders.length === 1 && B0.system.orders[0].ticker === "AAA" && B0.system.orders[0].side === "buy" && B0.system.orders[0].why === "BUY", A1);
t("D0: value = cash = ฿100,000 · writtenAt ISO · not late", B0.system.value === 100000 && B0.system.cashThb === 100000 && B0.writtenAt === new Date(finalAfter(D0)).toISOString() && !B0.late, B0);
t("the first write appends the settings { id, from: D0, watchlist, grades } · the day names it",
  A1.run.settings.length === 1 && A1.run.settings[0].from === D0 && same(A1.run.settings[0].watchlist, SET1.watchlist) && same(A1.run.settings[0].grades, GR) &&
  typeof B0.settingsId === "string" && B0.settingsId.length > 0 && B0.settingsId === A1.run.settings[0].id, A1.run.settings);
t("PM unchanged since the start → real null, no note", B0.real === null && !("realNote" in B0), B0);
t("advance returns a new run · the run it is given is not changed", START.book.length === 0 && START.settings.length === 0 && A1.run !== START);
var A2 = adv(A1.run, "2026-12-18"), B1 = A2.run.book[1];
t("two more trading days → both written · day 1 carries out D0's BUY at day 1's close, orderDate D0",
  same(A2.added, ["2026-12-17", "2026-12-18"]) && B1.system.trades.length === 1 && B1.system.trades[0].ticker === "AAA" && B1.system.trades[0].side === "buy" &&
  B1.system.trades[0].orderDate === D0 && B1.system.trades[0].price === closeOf(FULL, "2026-12-17") && near(B1.system.trades[0].shares, B0.system.orders[0].shares), A2.run.book);
t("same settings → no new entry · every day names the one in force", A2.run.settings.length === 1 && B1.settingsId === B0.settingsId && A2.run.book[2].settingsId === B0.settingsId);
t("never rewrite: the day already written stays deep-equal", same(A2.run.book[0], B0));
t("a caught-up day (a later day was already final when it was written) is late · the newest is not", A2.run.book[1].late === true && !A2.run.book[2].late, A2.run.book.map(function (d) { return d.late; }));
t("a day keeps the closes it used: AAA (bought) on day 1", B1.closes.AAA === closeOf(FULL, "2026-12-17"), B1.closes);
var AF1 = adv(A1.run, "2026-12-17"), AF2 = adv(AF1.run, "2026-12-18", { writtenAt: Date.parse("2026-12-21T01:00:00Z"), scanAt: Date.parse("2026-12-21T01:00:00Z") });
t("Friday's close written on Monday morning (no later day yet) is not late", same(AF2.added, ["2026-12-18"]) && !AF2.run.book[2].late, AF2.run.book[2]);
var AT = adv(A1.run, "2026-12-18", { scanAt: Date.parse("2026-12-18T20:00:00Z") });
t("a bar not final when the scan was taken (its session still open) is not a trading day yet", same(AT.added, ["2026-12-17"]) && AT.waiting === null, AT.added);

console.log("== advance: settings by day ==");
var SET2 = { watchlist: [{ ticker: "BBB", grade: "A" }], grades: GR };
var A3 = adv(A2.run, "2026-12-19", { series: { AAA: cut(FULL, "2026-12-19"), BBB: cut(FULL, "2026-12-19") }, settings: SET2 });
var E2 = A3.run.settings[1], B3 = A3.run.book[3];
t("settings differ from the latest entry → a new entry from the first day written in this call · the day names it",
  A3.run.settings.length === 2 && !!E2 && E2.from === "2026-12-19" && same(E2.watchlist, SET2.watchlist) && B3.settingsId === E2.id && E2.id !== B0.settingsId, A3.run.settings);
t("a stock removed from the watchlist stays held by the system — never sold, no order for it",
  (P.systemState(A3.run).shares.AAA || 0) > 0 && B3.system.trades.concat(B3.system.orders).every(function (x) { return x.ticker !== "AAA"; }), B3.system);
var aaaThb = P.systemState(A2.run).shares.AAA * closeOf(FULL, "2026-12-19") * 35;
var EXP3 = ST.scan({ series: { BBB: cut(FULL, "2026-12-19") }, holdings: [], weights: {}, outside: aaaThb / B3.system.value * 100, capital: B3.system.value, fx: 35,
  now: Date.parse("2026-12-20T00:00:00Z"), watchlist: [{ ticker: "BBB", grade: "A", cap: 15, min: 10, max: 15 }] }).rows.filter(function (r) { return r.ticker === "BBB"; })[0];
var o3 = B3.system.orders.filter(function (x) { return x.ticker === "BBB"; })[0];
t("…and counted outside: BBB's BUY is the engine's own answer with AAA's weight as outside", !!o3 && !!EXP3 && EXP3.action === "BUY" && o3.shares === EXP3.deltaShares, { o3: o3, exp: EXP3 && EXP3.deltaShares });
var A3b = adv(A3.run, "2026-12-20", { series: { AAA: cut(FULL, "2026-12-20"), BBB: cut(FULL, "2026-12-20") }, settings: SET2 });
t("the same settings next time → no third entry", A3b.run.settings.length === 2 && A3b.run.book[4].settingsId === E2.id);

console.log("== advance: the real portfolio from PM ==");
var PMC = { holdings: [{ ticker: "CCC", quantity: 5, valueThb: 1, priced: true }], cashThb: 90000 };
var CS3 = { AAA: cut(FULL, "2026-12-19"), CCC: cut(FULL, "2026-12-19") };
var A4 = adv(A1.run, "2026-12-19", { series: CS3, pm: PMC });
t("pm read lands on the newest added day: three days caught up → real only on the third, null on the first two",
  same(A4.added, ["2026-12-17", "2026-12-18", "2026-12-19"]) && A4.run.book[1].real === null && A4.run.book[2].real === null &&
  same(A4.run.book[3].real, { holdings: { CCC: 5 }, cashThb: 90000, flat: {} }), A4.run.book.map(function (d) { return d.real; }));
t("…the newest day keeps the real holdings' closes too (the split check needs them)", A4.run.book[3].closes.CCC === closeOf(FULL, "2026-12-19"), A4.run.book[3].closes);
var CS4 = { AAA: cut(FULL, "2026-12-20"), CCC: cut(FULL, "2026-12-20") };
var A5 = adv(A4.run, "2026-12-20", { series: CS4, pm: PMC });
t("PM equal to the last recorded real → real null, no note", A5.run.book[4].real === null && !("realNote" in A5.run.book[4]), A5.run.book[4]);
var A6 = adv(A4.run, "2026-12-20", { series: CS4, pm: null });
t("PM not read → the day is written, real null, realNote pm-unread", same(A6.added, ["2026-12-20"]) && A6.run.book[4].real === null && A6.run.book[4].realNote === "pm-unread", A6.run.book[4]);
var A7 = adv(A4.run, "2026-12-20", { series: CS4, pm: { holdings: [{ ticker: "CCC", quantity: 6, valueThb: 1, priced: true }], cashThb: null } });
t("PM's cash unknown → the changed holdings are recorded with the last recorded cash", same(A7.run.book[4].real, { holdings: { CCC: 6 }, cashThb: 90000, flat: {} }), A7.run.book[4].real);
var A8 = adv(A4.run, "2026-12-20", { series: CS4, pm: { state: "ok", sleeve: { holdings: [{ ticker: "CCC", quantity: 7, valueThb: 1, priced: true }], cashThb: 80000 } } });
t("a readPm answer is taken by its sleeve", same(A8.run.book[4].real, { holdings: { CCC: 7 }, cashThb: 80000, flat: {} }), A8.run.book[4].real);
// final review I1: PM's cash unknown (null — not entered on the PM page) → the real cash carried is the last recorded cash
// PLUS the money in / out the book applied since that record; the day says so (realNote cash-kept)
t("final review I1: PM's cash unknown → the day is marked realNote cash-kept (the card says the real cash is carried)", A7.run.book[4].realNote === "cash-kept", A7.run.book[4]);
var A4F = JSON.parse(JSON.stringify(A4.run));
A4F.flows.push({ id: "dep1", date: "2026-12-20", thb: 25000, createdAt: "2026-12-20T01:00:00.000Z", updatedAt: "2026-12-20T01:00:00.000Z" });
var A9 = adv(A4F, "2026-12-20", { series: CS4, pm: { holdings: [{ ticker: "CCC", quantity: 5, valueThb: 1, priced: true }], cashThb: null } });
t("…a deposit of ฿25,000 the book applied since the last record → the carried cash is 90,000 + 25,000 = 115,000 (money in is not a loss on the real side)",
  A9.run.book[4].flowIds && A9.run.book[4].flowIds[0] === "dep1" && same(A9.run.book[4].real, { holdings: { CCC: 5 }, cashThb: 115000, flat: {} }) && A9.run.book[4].realNote === "cash-kept", A9.run.book[4]);
var A9V = P.valuesOf(A9.run, CS4, RATE);
t("…so the real side's return on that day counts the deposit as money in, not as ฿25,000 gone (same shares, its pct follows CCC only)",
  near(A9V.days[4].real - A9V.days[3].real - 25000, 5 * (closeOf(FULL, "2026-12-20") - closeOf(FULL, "2026-12-19")) * 35, 0.01), [A9V.days[3].real, A9V.days[4].real]);

console.log("== advance: when a day waits ==");
var WF = adv(A1.run, "2026-12-18", { failed: ["AAA"] });
t("a watchlist ticker whose fetch failed → waits on the first unwritten day, why prices:AAA (final review I3: the ticker is named) · nothing added",
  same(WF.added, []) && same(WF.waiting, { date: "2026-12-17", why: "prices:AAA" }) && WF.run.book.length === 1, WF);
var WN = adv(A1.run, "2026-12-18", { settings: { watchlist: [{ ticker: "AAA", grade: "A" }, { ticker: "NEW", grade: "A" }], grades: GR } });
t("a watchlist ticker with no bars at all and not failed (a listing with no data yet) → the days are written", same(WN.added, ["2026-12-17", "2026-12-18"]) && WN.waiting === null, WN.waiting);
var SETAB = { watchlist: [{ ticker: "AAA", grade: "A" }, { ticker: "BBB", grade: "A" }], grades: GR };
var WL = adv(A1.run, "2026-12-18", { series: { AAA: cut(FULL, "2026-12-18"), BBB: cut(FULL, "2026-12-17") }, settings: SETAB });
t("a watchlist ticker whose closes stop before D → written up to its last close, then waits on D, why prices:BBB",
  same(WL.added, ["2026-12-17"]) && same(WL.waiting, { date: "2026-12-18", why: "prices:BBB" }), WL);
var RZ = P.startRun({ id: "rz", now: 0, sleeve: { holdings: [{ ticker: "ZZZ", quantity: 1, valueThb: 1, priced: true }], cashThb: 1000 }, series: { ZZZ: flat(10, 3, D0) }, rates: RATE, d0: D0 }).run;
var WZ = adv(RZ, D0, { pm: null });
t("a held stock with no close on or before D → waits, why prices:ZZZ · nothing written, no settings appended",
  same(WZ.waiting, { date: D0, why: "prices:ZZZ" }) && WZ.run.book.length === 0 && WZ.run.settings.length === 0, WZ);
var WR = adv(START, D0, { rates: {} });
t("no rate → waits, why rate", same(WR.waiting, { date: D0, why: "rate" }) && WR.added.length === 0, WR.waiting);
var WS = adv(START, D0, { settings: null });
t("no settings kept and none given → waits, why settings — never a day decided on an empty watchlist", same(WS.waiting, { date: D0, why: "settings" }) && WS.added.length === 0, WS.waiting);
t("nothing new → nothing added, no waiting", (function () { var r = adv(A2.run, "2026-12-18"); return same(r.added, []) && r.waiting === null && same(r.run, A2.run); })());

console.log("== splits: found from the kept closes, applied in the math ==");
// a run that holds 10 AAA since D0 (2026-12-14) with three book days; the kept closes are `mult` × today's series
var SPF = UP("2026-12-22"), SD0 = "2026-12-14", SDAYS = ["2026-12-15", "2026-12-16", "2026-12-17"];
var c4 = closeOf(SPF, "2026-12-18");
var CASH4 = Math.round(40 * c4 * 35 * 0.88 / 0.12);   // 40 shares at day 4's close = 12% of the value: inside A's 10–15 band
function bookDay(d, closes, cash) { return { date: d, settingsId: "s", writtenAt: "x", closes: closes, system: { value: 1, cashThb: cash, trades: [], orders: [] }, real: null }; }
function splitRun(mult) {
  var run = { id: "sp", startedAt: "x", d0: SD0, startRate: 35,
    start: { holdings: { AAA: 10 }, cashThb: CASH4, flat: {}, closes: { AAA: closeOf(SPF, SD0) * mult }, fromValue: [] },
    settings: [{ id: "s", from: SD0, watchlist: [{ ticker: "AAA", grade: "A" }], grades: GR }], flows: [], splits: [], book: [] };
  SDAYS.forEach(function (d) { run.book.push(bookDay(d, { AAA: closeOf(SPF, d) * mult }, CASH4)); });
  return run;
}
var SPS = { AAA: cut(SPF, "2026-12-18") };
var FS4 = P.findSplits(splitRun(4), SPS);
t("4:1 after day 3 — every kept close 4× today's series for days ≤ 3 → { AAA, date: day 4, ratio 4 }", same(FS4, { found: [{ ticker: "AAA", date: "2026-12-18", ratio: 4 }], stop: null }), FS4);
var advS = function (run) { return P.advance(run, { series: SPS, scanAt: finalAfter("2026-12-18"), rates: RATE, settings: SET1, failed: [], pm: null, writtenAt: finalAfter("2026-12-18") }); };
var AS4 = advS(splitRun(4)), SP0 = AS4.run.splits[0];
t("advance records the split (with foundAt) before stepping · the day is written",
  same(AS4.added, ["2026-12-18"]) && AS4.run.splits.length === 1 && SP0.ticker === "AAA" && SP0.date === "2026-12-18" && SP0.ratio === 4 && typeof SP0.foundAt === "string", AS4.run.splits);
t("the system's 10 shares count as 40 from day 4 — no collapsed weight, no TOPUP · value = cash + 40 × close × 35",
  P.systemState(AS4.run).shares.AAA === 40 && AS4.run.book[3].system.orders.every(function (o) { return o.why !== "TOPUP"; }) && near(AS4.run.book[3].system.value, CASH4 + 40 * c4 * 35, 0.01), AS4.run.book[3].system);
var CF = P.stepSystem({ shares: { AAA: 10 }, cash: CASH4, flat: {}, orders: [], lastDate: "2026-12-17" }, { date: "2026-12-18", series: SPS, rates: RATE, watchlist: W1, flowThb: 0 });
t("…(the fixture can tell: on 10 unadjusted shares the engine would have topped up)", CF.orders.some(function (o) { return o.why === "TOPUP"; }), CF.orders);
t("a split already recorded is not found again", same(P.findSplits(AS4.run, { AAA: cut(SPF, "2026-12-19") }), { found: [], stop: null }));
var FS10 = P.findSplits(splitRun(0.1), SPS);
t("a 1:10 reverse split → ratio 0.1", FS10.stop === null && FS10.found.length === 1 && FS10.found[0].ratio === 0.1 && FS10.found[0].date === "2026-12-18", FS10);
t("0.5% revision is ignored → found [], stop null", same(P.findSplits(splitRun(1.005), SPS), { found: [], stop: null }));
t("a 1.25× jump (no split ratio) → stop AAA", same(P.findSplits(splitRun(1.25), SPS), { found: [], stop: "AAA" }));
var ASJ = advS(splitRun(1.25));
t("…advance adds nothing, records nothing, waits on the first unwritten day, why split:AAA",
  same(ASJ.added, []) && same(ASJ.waiting, { date: "2026-12-18", why: "split:AAA" }) && ASJ.run.splits.length === 0 && ASJ.run.book.length === 3, ASJ.waiting);
var SR2 = splitRun(2);
SR2.start.closes.AAA = closeOf(SPF, SD0) * 4; SR2.book[0].closes.AAA = closeOf(SPF, "2026-12-15") * 4;
var FS2 = P.findSplits(SR2, SPS);
t("two splits seen at once (2:1 on day 2, 2:1 on day 4) → both found, the later first",
  same(FS2, { found: [{ ticker: "AAA", date: "2026-12-18", ratio: 2 }, { ticker: "AAA", date: "2026-12-16", ratio: 2 }], stop: null }), FS2);
var SRZ = splitRun(1); SRZ.book[1].closes.ZZZ = 999;
t("a ticker no one holds or has an order for is not checked (its old close may be anything)", same(P.findSplits(SRZ, { AAA: SPS.AAA, ZZZ: flat(10, 10, "2026-12-18") }), { found: [], stop: null }));

console.log("== splits: systemState · realAt ==");
var SS4R = splitRun(4);
SS4R.splits = [{ ticker: "AAA", date: "2026-12-18", ratio: 4, foundAt: "x" }];
SS4R.book[1].system.trades = [{ ticker: "AAA", side: "buy", shares: 2, price: 1, rate: 35, thb: 1, costThb: 0, why: "BUY", orderDate: "2026-12-15" }];
SS4R.book[2].system.orders = [{ ticker: "AAA", side: "buy", shares: 1.5, why: "TOPUP" }];
var SSS = P.systemState(SS4R);
t("systemState: start and trades before the split × 4 → (10 + 2) × 4 = 48 · the last day's order × 4 = 6", SSS.shares.AAA === 48 && SSS.orders[0].shares === 6, SSS);
t("…the book itself is not rewritten", SS4R.book[1].system.trades[0].shares === 2 && SS4R.book[2].system.orders[0].shares === 1.5);
var RA = JSON.parse(JSON.stringify(SS4R));
t("realAt: the start's 10 AAA (before the split) count as 40 — on any date, since every close is back-adjusted", P.realAt(RA, "2026-12-15").holdings.AAA === 40 && P.realAt(RA, "2026-12-18").holdings.AAA === 40);
RA.book.push(bookDay("2026-12-18", {}, CASH4)); RA.book[3].real = { holdings: { AAA: 10 }, cashThb: 5, flat: {} };
var RAU = P.realAt(RA, "2026-12-18");
t("realAt: a record after the split with the same count as before (PM not updated) → × 4 = 40 · its cash", RAU.holdings.AAA === 40 && RAU.cashThb === 5 && RAU.date === "2026-12-18", RAU);
RA.book[3].real.holdings.AAA = 40;
t("realAt: PM updated to 40 → 40 as is", P.realAt(RA, "2026-12-18").holdings.AAA === 40);
RA.book[3].real.holdings.AAA = 12;
t("realAt: a different count after the split → as is (12)", P.realAt(RA, "2026-12-19").holdings.AAA === 12);
t("realAt: before D0 → null", P.realAt(RA, "2026-12-01") === null);

console.log("== money in / out on the book ==");
function fl(id, date, thb, extra) { var f = { id: id, date: date, thb: thb, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }; Object.keys(extra || {}).forEach(function (k) { f[k] = extra[k]; }); return f; }
var MR = JSON.parse(JSON.stringify(A1.run));
MR.flows = [fl("f1", "2026-12-17", 5000), fl("fdel", "2026-12-17", 7000, { deletedAt: "2026-12-02T00:00:00.000Z" }), fl("flate", D0, -1000)];
var MA = adv(MR, "2026-12-18"), MB = MA.run.book[1], NB = A2.run.book[1];
t("a live flow dated on or before D lands on D: day 1 lists f1 (+฿5,000) and the late D0 one (−฿1,000) · the deleted one never",
  same(MB.flowIds, ["f1", "flate"]) && !("flowIds" in MA.run.book[2]) && near(MB.system.cashThb - NB.system.cashThb, 4000, 0.01), { ids: MB.flowIds, d: MB.system.cashThb - NB.system.cashThb });
t("a flow used once is never applied again", (function () { var r = adv(MA.run, "2026-12-19"); return r.run.book.slice(3).every(function (d) { return !d.flowIds; }); })());
t("flowEditable: false once a book day lists it · true for a live one not used · false for an unknown id",
  P.flowEditable(MA.run, "f1") === false && P.flowEditable(MA.run, "flate") === false && P.flowEditable(MR, "f1") === true && P.flowEditable(MR, "nope") === false);

console.log("== valuesOf: time-weighted returns ==");
// rate 100 · AAA 10 → 10.5 → 10.5 → 11 · CCC has closes only from day 3 · a deposit of ฿5,000 on day 1
var VD = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"];
var VS = { AAA: [[VD[0], 10], [VD[1], 10.5], [VD[2], 10.5], [VD[3], 11]], CCC: [[VD[3], 20]] };
var VR = { "2026-12-01": 100 };
var VRUN = { id: "v", startedAt: "x", d0: VD[0], startRate: 100,
  start: { holdings: { AAA: 100 }, cashThb: 0, flat: {}, closes: { AAA: 10 }, fromValue: [] },
  settings: [], flows: [fl("dep", VD[1], 5000)], splits: [],
  book: [
    { date: VD[0], settingsId: "s", writtenAt: "x", closes: {}, system: { value: 100000, cashThb: 0, trades: [], orders: [] }, real: null },
    { date: VD[1], settingsId: "s", writtenAt: "x", closes: {}, flowIds: ["dep"], system: { value: 110000, cashThb: 5000, trades: [], orders: [] }, real: { holdings: { AAA: 100 }, cashThb: 5000, flat: {} } },
    { date: VD[2], settingsId: "s", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 988, trades: [{ ticker: "CCC", side: "buy", shares: 2, price: 20, rate: 100, thb: 4000, costThb: 12, why: "BUY", orderDate: VD[1] }], orders: [] }, real: null },
    { date: VD[3], settingsId: "s", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 988, trades: [], orders: [] }, real: null }] };
var VV = P.valuesOf(VRUN, VS, VR);
t("each day's value: system 100,000 · 110,000 · null (CCC has no close yet) · 114,988 — real 100,000 · 110,000 · 110,000 · 115,000",
  same(VV.days.map(function (d) { return d.system; }), [100000, 110000, null, 114988]) && same(VV.days.map(function (d) { return d.real; }), [100000, 110000, 110000, 115000]) &&
  same(VV.days.map(function (d) { return d.flow; }), [0, 5000, 0, 0]), VV.days);
t("TWR with a deposit: day 1 = (110,000 − 5,000) ÷ 100,000 − 1 = 5% (the real side)", near(P.valuesOf(JSON.parse(JSON.stringify(VRUN)), { AAA: VS.AAA.slice(0, 2), CCC: [] }, VR).real.pct, 5, 1e-9));
t("a null middle day is skipped: system = 1.05 × 114,988 ÷ 110,000 − 1 = 9.7613%", near(VV.system.pct, (1.05 * 114988 / 110000 - 1) * 100, 1e-9) && VV.system.value === 114988, VV.system);
t("real = 1.05 × 1 × 115,000 ÷ 110,000 − 1 = 9.7727%", near(VV.real.pct, (1.05 * 115000 / 110000 - 1) * 100, 1e-9), VV.real);
t("profit ฿ = value − start − net money in: system 114,988 − 100,000 − 5,000 = 9,988 · real 10,000", VV.system.thb === 9988 && VV.real.thb === 10000, [VV.system.thb, VV.real.thb]);
t("systemCostThb = Σ costThb of the book's trades = ฿12", VV.systemCostThb === 12);
t("each day carries both index lines from 100 (the chart): system 100 · 105 · null · 109.76 — real 100 · 105 · 105 · 109.77",
  VV.days[0].systemIdx === 100 && near(VV.days[1].systemIdx, 105, 1e-9) && VV.days[2].systemIdx === null && near(VV.days[3].systemIdx, 100 + VV.system.pct, 1e-9) &&
  near(VV.days[2].realIdx, 105, 1e-9) && near(VV.days[3].realIdx, 100 + VV.real.pct, 1e-9), VV.days);
var VOLD = P.valuesOf(VRUN, { AAA: VS.AAA.slice(1), CCC: VS.CCC }, VR);
t("a day older than today's series falls back to the closes the book kept (start.closes at D0) — a run longer than the scan's year keeps its start",
  VOLD.days[0].system === 100000 && VOLD.days[0].real === 100000 && near(VOLD.system.pct, VV.system.pct, 1e-9), VOLD.days[0]);
t("verdict: within 0.1 point → even (gap ≈ 0.011)", VV.verdict.who === "even", VV.verdict);
// final review I2: the real side holds a stock with no close yet on the newest day (bought outside the watchlist, the
// extra closes not fetched) → its value is unknown there. Both sides and the verdict are compared on the last day BOTH are
// known — never the real side's 16 Dec against the system's 17 Dec
var VLAG = JSON.parse(JSON.stringify(VRUN));
VLAG.book[3].real = { holdings: { AAA: 100, NEW: 10 }, cashThb: 0, flat: {} };
var VVL = P.valuesOf(VLAG, VS, VR);
t("final review I2: the real side unknown on the newest day (NEW has no close) → both sides and the verdict as of the last day both are known (16 Dec · system skipped that day too → 15 Dec)",
  VVL.days[3].real === null && VVL.real.date === VVL.system.date && VVL.real.date === VD[1] && near(VVL.system.pct, 5, 1e-9) && near(VVL.real.pct, 5, 1e-9) && VVL.verdict.who === "even",
  { real: VVL.real, system: VVL.system, verdict: VVL.verdict });
t("…the chart still draws every day each side knows (system 17 Dec stays on its line)", near(VVL.days[3].systemIdx, 100 + VV.system.pct, 1e-9) && VVL.days[3].realIdx === null, VVL.days[3]);
t("verdict band: 0.09 → even · 0.11 → the side ahead, points = the gap",
  P.verdictOf(5.09, 5).who === "even" && P.verdictOf(5.11, 5).who === "system" && P.verdictOf(5, 5.11).who === "you" && near(P.verdictOf(5, 5.11).points, 0.11, 1e-9) && P.verdictOf(null, 5).who === null);

console.log("== benchOf: QQQM bought and held (2026-12-24) ==");
// the user: "ให้มี อีกกราฟคือเทียบกับ QQQM แบบซื้อแล้วถือด้วย" → a third line on the same chart (แบบ ก)
// QQQM 400 · 404 · (no bar on 16 Dec) · 420 — the rate 100 until 17 Dec's 105 · VRUN's days, with its ฿5,000 deposit on day 1
var BS = { QQQM: [[VD[0], 400], [VD[1], 404], [VD[3], 420]] }, BR = { "2026-12-14": 100, "2026-12-17": 105 };
var BB = typeof P.benchOf === "function" ? P.benchOf(VRUN, BS, BR, "QQQM") : null;
t("benchOf: one point for D0 and every book day — the very dates valuesOf gives the chart",
  Array.isArray(BB) && same(BB.map(function (d) { return d.date; }), VV.days.map(function (d) { return d.date; })), BB);
t("…an index from 100 in baht, close × rate ÷ (D0's close × D0's rate): 100 · 101 · null · 420 × 105 ÷ 40,000 × 100 = 110.25",
  !!BB && BB[0].idx === 100 && near(BB[1].idx, 101, 1e-9) && near(BB[3].idx, 110.25, 1e-9), BB);
t("…no close ON 16 Dec → a gap (null), never 15 Dec's close standing in for it (a close not refreshed would draw a flat line that looks current)",
  !!BB && BB[2].idx === null, BB && BB[2]);
var BNF = JSON.parse(JSON.stringify(VRUN)); BNF.flows = []; delete BNF.book[1].flowIds;
t("…money in / out does not move it (bought and sold at the same day's price — its time-weighted return is the price ratio)",
  !!BB && same(P.benchOf(BNF, BS, BR, "QQQM"), BB));
// the series starts a day after D0 (a run older than the window) — the close the book kept at the start, in that day's basis
var BK = JSON.parse(JSON.stringify(VRUN));
BK.start.closes.QQQM = 400; BK.splits = [{ ticker: "QQQM", date: VD[1], ratio: 2, foundAt: "x" }];
var BKB = typeof P.benchOf === "function" ? P.benchOf(BK, { QQQM: [[VD[1], 202], [VD[3], 210]] }, BR, "QQQM") : null;
t("…the series shorter than the run → D0 from the start's kept close ÷ the split after it (400 ÷ 2 = 200): 100 · 101",
  !!BKB && BKB[0].idx === 100 && near(BKB[1].idx, 101, 1e-9), BKB);
var BKD = JSON.parse(JSON.stringify(VRUN)); BKD.book[2].closes = { QQQM: 410 };
t("…a book day missing from the series takes the close the book kept that day (410 → 102.5)",
  typeof P.benchOf === "function" && near(P.benchOf(BKD, BS, BR, "QQQM")[2].idx, 102.5, 1e-9));
t("…no D0 close (nothing kept) · no rate on D0 · the ticker not in the series → every point null, never 0",
  typeof P.benchOf === "function" &&
  P.benchOf(VRUN, { QQQM: BS.QQQM.slice(1) }, BR, "QQQM").every(function (d) { return d.idx === null; }) &&
  P.benchOf(VRUN, BS, { "2026-12-17": 105 }, "QQQM").every(function (d, i) { return d.idx === null; }) &&
  P.benchOf(VRUN, BS, BR, "ZZZ").every(function (d) { return d.idx === null; }));
t("…junk closes (\"abc\", 0, null, \" \") are not closes → null on those days · a bad run → []",
  typeof P.benchOf === "function" &&
  same(P.benchOf(VRUN, { QQQM: [[VD[0], 400], [VD[1], "abc"], [VD[2], 0], [VD[3], null]] }, BR, "QQQM").map(function (d) { return d.idx; }), [100, null, null, null]) &&
  P.benchOf(VRUN, { QQQM: [[VD[0], " "]] }, BR, "QQQM")[0].idx === null && same(P.benchOf(null, BS, BR, "QQQM"), []) && same(P.benchOf({ d0: "x" }, BS, BR, "QQQM"), []));

console.log("== the real side: cash hints · what you did · matching ==");
var HR = JSON.parse(JSON.stringify(VRUN));
HR.flows = [];
HR.book[1].flowIds = undefined; delete HR.book[1].flowIds;
HR.book[3].real = { holdings: { AAA: 100 }, cashThb: 55000, flat: {} };   // +฿50,000 cash, no share change, no record
var HH = P.cashHints(HR, VS, VR);
t("cashHints: PM's cash up ฿5,000 (day 1) and ฿50,000 (day 3) with no share change and no money record → two hints",
  same(HH, [{ from: VD[0], to: VD[1], thb: 5000 }, { from: VD[1], to: VD[3], thb: 50000 }]), HH);
HR.flows = [fl("x", VD[2], 50000)];
var HH2 = P.cashHints(HR, VS, VR);
t("…a money record dated inside the stretch covers it (from < date ≤ to) → no hint there", same(HH2, [{ from: VD[0], to: VD[1], thb: 5000 }]), HH2);
// final review I1: a record whose cash was carried (PM did not give its cash) is no evidence of money moving — buying shares
// with a carried cash would read as "cash rose by what was bought"
var HK = JSON.parse(JSON.stringify(VRUN));
HK.flows = []; delete HK.book[1].flowIds;
HK.book[1].real = { holdings: { AAA: 100 }, cashThb: 0, flat: {} };
HK.book[3].real = { holdings: { AAA: 150 }, cashThb: 0, flat: {} }; HK.book[3].realNote = "cash-kept";   // +50 AAA, cash carried
t("final review I1: no cash hint on a record whose cash was carried (realNote cash-kept) — +50 AAA with the cash unchanged is not ฿55,000 of money in",
  P.cashHints(HK, VS, VR).length === 0, P.cashHints(HK, VS, VR));
// …and the next TYPED cash is compared with the last typed one (not the carried one), over every share change between them:
// 100 AAA + ฿100,000 typed (day 1) → 150 AAA, cash carried (day 2) → 150 AAA + ฿45,000 typed (day 3) = 50 × 11 × 100 bought, no hint
var HK2 = JSON.parse(JSON.stringify(VRUN));
HK2.flows = []; delete HK2.book[1].flowIds;
HK2.start.cashThb = 100000;
HK2.book[1].real = { holdings: { AAA: 100 }, cashThb: 100000, flat: {} };
HK2.book[2].real = { holdings: { AAA: 150 }, cashThb: 100000, flat: {} }; HK2.book[2].realNote = "cash-kept";
HK2.book[3].real = { holdings: { AAA: 150 }, cashThb: 45000, flat: {} };
var HK3 = JSON.parse(JSON.stringify(HK2));
HK3.book[3].real.cashThb = 95000;   // ฿50,000 more than the buy explains
t("final review I1: a typed cash after a carried one is compared with the last typed cash (day 1), over the +50 AAA → no hint · ฿50,000 unexplained → one hint from day 1",
  P.cashHints(HK2, VS, VR).length === 0 && same(P.cashHints(HK3, VS, VR), [{ from: VD[1], to: VD[3], thb: 50000 }]), [P.cashHints(HK2, VS, VR), P.cashHints(HK3, VS, VR)]);
var HB = JSON.parse(JSON.stringify(VRUN));
HB.book[2].real = { holdings: { AAA: 90 }, cashThb: 15500, flat: {} };   // sold 10 AAA at ~10.5 × 100 = ฿10,500
t("a share sale explains its cash: no hint for 100 → 90 AAA with cash +฿10,500", P.cashHints(HB, VS, VR).every(function (h) { return h.to !== VD[2]; }), P.cashHints(HB, VS, VR));
var YD = P.youDid(HB, VS, VR);
t("youDid: AAA −10 between day 1 and day 2, ≈ −10 × 10.5 × 100 = −฿10,500", same(YD, [{ from: VD[1], to: VD[2], ticker: "AAA", deltaShares: -10, approxThb: -10500 }]), YD);

// matching: a book with a SELL carried out on day 2 (ordered day 1), and real records
var MT = JSON.parse(JSON.stringify(VRUN));
MT.book.push({ date: "2026-12-18", settingsId: "s", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 988, trades: [], orders: [] }, real: null });
MT.book.push({ date: "2026-12-21", settingsId: "s", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 988, trades: [], orders: [] }, real: null });
MT.book[2].system.trades.push({ ticker: "AAA", side: "sell", shares: 50, price: 10.5, rate: 100, thb: 52500, costThb: 157.5, why: "REDUCE", orderDate: VD[1] });
MT.book[3].real = { holdings: { AAA: 50, ZZZ: 3 }, cashThb: 57000, flat: {} };   // the user sold 50 AAA (day 3, within 3 days of day 1) and bought ZZZ
var MO = P.matchOf(MT);
t("matchOf: the system's REDUCE of AAA (ordered day 1) is matched by the user's sale on day 3 → done",
  MO.book[VD[2] + "|AAA|sell"] === "done", MO);
t("…the CCC buy with no real buy within 3 trading days → not · the user's sale → system · ZZZ bought on their own → own",
  MO.book[VD[2] + "|CCC|buy"] === "not" && MO.you[VD[3] + "|AAA"] === "system" && MO.you[VD[3] + "|ZZZ"] === "own", MO);
var MW = JSON.parse(JSON.stringify(MT));
MW.book = MW.book.slice(0, 4);
MW.book[3].real = null;
t("a book trade whose 3-day window is still open and not matched yet → wait (not 'not')", P.matchOf(MW).book[VD[2] + "|AAA|sell"] === "wait", P.matchOf(MW));

console.log("== mergeDocs · summaryOf ==");
function doc(run) { return { v: 1, run: run, past: [] }; }
var SV = JSON.parse(JSON.stringify(VRUN)), LC = JSON.parse(JSON.stringify(VRUN));
SV.book = SV.book.slice(0, 3);
LC.book[2].system.trades = [];          // the other device wrote day 2 differently
LC.book[2].system.cashThb = 4988;
var MG = P.mergeDocs(doc(SV), doc(LC));
t("same date on both with different trades → the server's kept, the date dropped · the local day after it dropped too (built on the other history)",
  same(MG.doc.run.book[2], SV.book[2]) && same(MG.dropped, [VD[2], VD[3]]) && MG.doc.run.book.length === 3 && MG.restarted === false, MG.dropped);
var LC2 = JSON.parse(JSON.stringify(VRUN));
LC2.book[2].writtenAt = "another device's time";
var MG2 = P.mergeDocs(doc(SV), doc(LC2));
t("the same day written by two devices (only writtenAt differs) is not a conflict · the local-only day after it is appended",
  same(MG2.dropped, []) && MG2.doc.run.book.length === 4 && MG2.doc.run.book[3].date === VD[3] && MG2.doc.run.book[2].writtenAt === "x", MG2.dropped);
var S3 = JSON.parse(JSON.stringify(VRUN)), L3 = JSON.parse(JSON.stringify(VRUN));
S3.flows = [fl("a", VD[1], 100, { updatedAt: "2026-12-05T00:00:00.000Z" }), fl("b", VD[1], 200)];
L3.flows = [fl("a", VD[1], 150, { updatedAt: "2026-12-04T00:00:00.000Z" }), fl("b", VD[1], 200, { updatedAt: "2026-12-06T00:00:00.000Z", deletedAt: "2026-12-06T00:00:00.000Z" }), fl("c", VD[2], 300)];
S3.settings = [{ id: "s", from: VD[0], watchlist: [], grades: [] }];
L3.settings = [{ id: "s", from: VD[0], watchlist: [], grades: [] }, { id: "s2", from: VD[2], watchlist: [], grades: [] }];
S3.splits = [{ ticker: "AAA", date: VD[2], ratio: 2, foundAt: "x" }];
L3.splits = [{ ticker: "AAA", date: VD[2], ratio: 2, foundAt: "y" }, { ticker: "BBB", date: VD[3], ratio: 3, foundAt: "y" }];
var MG3 = P.mergeDocs(doc(S3), doc(L3)).doc.run;
var byId = {}; MG3.flows.forEach(function (f) { byId[f.id] = f; });
t("flows by id: the newer updatedAt wins (a: server's 100) · a tombstone is kept (b deleted) · a local-only flow added (c)",
  byId.a.thb === 100 && !!byId.b.deletedAt && byId.c.thb === 300 && MG3.flows.length === 3, MG3.flows);
t("settings unioned by id (append only) · splits unioned by ticker + date",
  same(MG3.settings.map(function (s) { return s.id; }), ["s", "s2"]) && MG3.splits.length === 2, { s: MG3.settings, sp: MG3.splits });
var RS2 = JSON.parse(JSON.stringify(VRUN)); RS2.id = "other";
var MG4 = P.mergeDocs(doc(RS2), doc(VRUN));
t("a different run id on the server (another device restarted) → restarted, the server's doc untouched", MG4.restarted === true && same(MG4.doc, doc(RS2)));
t("no run on the server yet → the local doc · no local doc → the server's", same(P.mergeDocs({ v: 1, run: null, past: [] }, doc(VRUN)).doc.run, VRUN) && same(P.mergeDocs(doc(VRUN), null).doc, doc(VRUN)));
var SUM = P.summaryOf(VRUN, VV, VD[3]);
t("summaryOf: the past entry a restart keeps — id, d0, end, both pct + thb, the number of book trades",
  SUM.id === "v" && SUM.d0 === VD[0] && SUM.end === VD[3] && near(SUM.system.pct, VV.system.pct) && SUM.real.thb === 10000 && SUM.trades === 1, SUM);


// ============================================================
// 2026-12-26 · the Dip rule in the system's own portfolio (spec 2026-12-26-model7c-dip-design.md · sdtp-3): the tranches come
//   from the book's own trades (why DIP opens / adds · DIPSELL or a sell to 0 closes, the exit kept for the reset) · the
//   engine gets them in money (tranche shares × close × rate ÷ value) · DIP / DIPSELL orders · a main SELL keeps an
//   unarmed tranche (keep) · fills as today (next close · 0.3%)
// ============================================================
console.log("== Dip ==");
t("VERSION sdtp-3", P.VERSION === "sdtp-3", P.VERSION);
var DROPS = function (last) { return ser(chain(500, [[287, -0.5], [1, -70]]), last); };   // −40.5% from its 1-year high today · under SMA 200 all along
var ARMED = function (last) { return ser(chain(100, [[287, 1], [1, -125]]), last); };   // above SMA 200 for months, under it today
function dst(shares, cash, dip, exits, orders) { return { shares: shares, cash: cash, flat: {}, orders: orders || [], lastDate: "2026-12-17", dip: dip || {}, dipExits: exits || {} }; }
function ordersOf(res, why) { return res.orders.filter(function (o) { return o.why === why; }); }
var DS1 = P.stepSystem(dst({}, 1000000), { date: D, series: { AAA: DROPS() }, rates: { "2026-12-18": 35 }, watchlist: W1, flowThb: 0 });
var DE1 = rowOf(ST.scan({ series: { AAA: DROPS() }, holdings: [], weights: {}, outside: 0, capital: 1000000, fx: 35, now: Date.parse(D + "T00:00:00Z") + 864e5, watchlist: W1 }), "AAA");
t("not held, grade A, −40.5% from its high → one order: buy (why DIP) the engine's dip shares (4% of the value) — no BUY",
  DS1.orders.length === 1 && DS1.orders[0].side === "buy" && DS1.orders[0].why === "DIP" && DE1.dip.action === "DIP" && near(DS1.orders[0].shares, DE1.dip.deltaShares) &&
    near(DS1.orders[0].shares, Math.round(40000 / (286.5 * 35) * 100) / 100), { o: DS1.orders, e: DE1.dip });
// under the −35% line since its drop on 1 Nov (−31% before it) — a tranche closed on 12-10 has seen no close back above the line since
var DIPLONG = function (last) { return ser(chain(500, [[450, -0.5], [1, -100], [47, -0.1]]), last); };   // 498 bars: a full 252-bar window before the drop (the reset reads closes with one)
function dipOrders(exits) { return P.stepSystem(dst({}, 1000000, {}, exits), { date: D, series: { AAA: DIPLONG() }, rates: { "2026-12-18": 35 }, watchlist: W1, flowThb: 0 }).orders; }
t("…the reset: a tranche of AAA closed on 12-10 (dipExits) with no close back above the −35% line since → no new dip · no exit → a dip · an exit before the drop (the closes after it were above the line) → a dip",
  dipOrders({ AAA: "2026-12-10" }).length === 0 && dipOrders({}).length === 1 && dipOrders({}).every(function (o) { return o.why === "DIP"; }) &&
    dipOrders({ AAA: "2026-10-01" }).length === 1, [dipOrders({ AAA: "2026-12-10" }), dipOrders({}), dipOrders({ AAA: "2026-10-01" })]);
var DS3 = P.stepSystem(dst({}, 1000000, {}, {}, [{ ticker: "AAA", side: "buy", shares: 3.99, why: "DIP" }]), { date: D, series: { AAA: flat(300, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("the DIP order carried out at today's close (0.3% as every trade) · the tranche opens: { shares 3.99, since today }",
  DS3.trades.length === 1 && DS3.trades[0].why === "DIP" && DS3.trades[0].side === "buy" && DS3.trades[0].shares === 3.99 && DS3.trades[0].costThb === Math.round(3.99 * 300 * 35 * 0.003 * 100) / 100 &&
    same(DS3.dip, { AAA: { shares: 3.99, since: D } }) && same(DS3.dipExits, {}), DS3);
var DS4 = P.stepSystem(dst({ AAA: 10 }, 5000, { AAA: { shares: 10, since: "2026-11-02" } }), { date: D, series: { AAA: ARMED() }, rates: { "2026-12-18": 35 }, watchlist: W1, flowThb: 0 });
t("held 10, all of it a dip bought 2 พ.ย. (armed: closed above SMA 200 since), under SMA 200 today → one order: sell 10 (why DIPSELL) — no SELL",
  DS4.orders.length === 1 && DS4.orders[0].side === "sell" && DS4.orders[0].why === "DIPSELL" && DS4.orders[0].shares === 10, DS4.orders);
var DS5 = P.stepSystem(dst({ AAA: 30 }, 5000, { AAA: { shares: 10, since: "2026-12-10" } }), { date: D, series: { AAA: DROPS() }, rates: { "2026-12-18": 35 }, watchlist: W1, flowThb: 0 });
t("held 30 with a 10-share dip not armed yet, under SMA 200 → SELL the 20 that are not the dip (keep 10) · no DIPSELL",
  DS5.orders.length === 1 && DS5.orders[0].why === "SELL" && DS5.orders[0].shares === 20 && DS5.orders[0].keep === 10, DS5.orders);
var DS6 = P.stepSystem(dst({ AAA: 30 }, 5000, { AAA: { shares: 10, since: "2026-11-02" } }), { date: D, series: { AAA: ARMED() }, rates: { "2026-12-18": 35 }, watchlist: W1, flowThb: 0 });
t("held 30 with an armed 10-share dip, under SMA 200 → ONE SELL of all 30 (the dip with it — one trade, one signal) · no keep · no DIPSELL",
  DS6.orders.length === 1 && DS6.orders[0].why === "SELL" && DS6.orders[0].shares === 30 && !("keep" in DS6.orders[0]), DS6.orders);
var DS7 = P.stepSystem(dst({ AAA: 30 }, 0, { AAA: { shares: 10, since: "2026-12-10" } }, {}, [{ ticker: "AAA", side: "sell", shares: 20, why: "SELL", keep: 10 }]),
  { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("a SELL order with keep 10 carried out on 30 held → sells 20 · the tranche stays (10)", DS7.trades.length === 1 && DS7.trades[0].shares === 20 && DS7.shares.AAA === 10 && same(DS7.dip, { AAA: { shares: 10, since: "2026-12-10" } }), DS7);
var DS8 = P.stepSystem(dst({ AAA: 30 }, 0, { AAA: { shares: 10, since: "2026-12-10" } }, {}, [{ ticker: "AAA", side: "sell", shares: 30, why: "SELL" }]),
  { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("a SELL order with no keep (the armed case, or a book written before the Dip rule) sells all · the tranche closes, its exit today",
  DS8.trades[0].shares === 30 && !("AAA" in DS8.shares) && same(DS8.dip, {}) && same(DS8.dipExits, { AAA: D }), DS8);
var DS9 = P.stepSystem(dst({ AAA: 6 }, 0, { AAA: { shares: 10, since: "2026-11-02" } }, {}, [{ ticker: "AAA", side: "sell", shares: 10, why: "DIPSELL" }]),
  { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("a DIPSELL order sells min(its shares, what is held) — 6 · the tranche closes, its exit today", DS9.trades[0].shares === 6 && DS9.trades[0].why === "DIPSELL" && same(DS9.dip, {}) && same(DS9.dipExits, { AAA: D }), DS9);
var DS10 = P.stepSystem(dst({ AAA: 30 }, 0, { AAA: { shares: 10, since: "2026-12-10" } }, {}, [{ ticker: "AAA", side: "sell", shares: 25, why: "REDUCE" }]),
  { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("a sell that is not the dip's, past the main part (REDUCE 25 of 30 with a 10-share dip) → the tranche is cut to what is left: 5, since unchanged",
  !!DS10.dip && same(DS10.dip, { AAA: { shares: 5, since: "2026-12-10" } }) && DS10.shares.AAA === 5, DS10);
var DS11 = P.stepSystem(dst({ AAA: 30 }, 0, { AAA: { shares: 10, since: "2026-12-10" } }, {}, [{ ticker: "AAA", side: "sell", shares: 20, why: "SELL", keep: 10 }]),
  { date: D, series: { AAA: flat(50, 3, "2026-12-17") }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 });
t("a SELL with keep that cannot be carried out today (no close) waits — still with its keep", DS11.orders.length === 1 && DS11.orders[0].keep === 10 && DS11.orders[0].note === "เลื่อน", DS11.orders);
var DS12 = P.stepSystem(dst({ AAA: 10 }, 0, { AAA: { shares: 10, since: "2026-11-02" } }), { date: D, series: { AAA: flat(100, 3) }, rates: { "2026-12-18": 10 }, watchlist: W1, flowThb: -5000 });
t("money out beyond the cash sells part of the holding — the tranche shrinks with it (never more dip than shares)",
  DS12.trades.length === 1 && DS12.trades[0].why === "เงินออก" && !!DS12.dip && !!DS12.dip.AAA && DS12.dip.AAA.shares === DS12.shares.AAA && DS12.shares.AAA < 10, DS12);
t("stepSystem does not change the dip state it is given", (function () { var x = dst({ AAA: 30 }, 0, { AAA: { shares: 10, since: "2026-12-10" } }, { BBB: "2026-12-01" }, [{ ticker: "AAA", side: "sell", shares: 30, why: "SELL" }]), c = JSON.stringify(x);
  P.stepSystem(x, { date: D, series: { AAA: flat(50, 3) }, rates: { "2026-12-18": 35 }, watchlist: [], flowThb: 0 }); return JSON.stringify(x) === c; })());

// the book → the tranches (systemState)
var RUND = JSON.parse(JSON.stringify(R));
RUND.book = [
  { date: D, settingsId: "s1", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 1, trades: [], orders: [] }, real: null },
  { date: "2026-12-21", settingsId: "s1", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 1, trades: [
    { ticker: "BBB", side: "buy", shares: 4, price: 10, rate: 35, thb: 1400, costThb: 4.2, why: "DIP", orderDate: D },
    { ticker: "CCC", side: "buy", shares: 2, price: 10, rate: 35, thb: 700, costThb: 2.1, why: "DIP", orderDate: D }], orders: [] }, real: null },
  { date: "2026-12-22", settingsId: "s1", writtenAt: "x", closes: {}, system: { value: 1, cashThb: 1, trades: [
    { ticker: "BBB", side: "buy", shares: 6, price: 10, rate: 35, thb: 2100, costThb: 6.3, why: "BUY", orderDate: "2026-12-21" },
    { ticker: "CCC", side: "sell", shares: 2, price: 10, rate: 35, thb: 700, costThb: 2.1, why: "DIPSELL", orderDate: "2026-12-21" }], orders: [] }, real: null }];
var SSD = P.systemState(RUND);
t("systemState: a DIP buy opens the tranche (since its day) · a BUY after it adds to the holding, not the tranche · a DIPSELL closes it, its exit kept",
  same(SSD.dip, { BBB: { shares: 4, since: "2026-12-21" } }) && same(SSD.dipExits, { CCC: "2026-12-22" }) && SSD.shares.BBB === 10, SSD);
t("…systemState(run, upTo) stops there too (CCC's tranche still open on 12-21)", same(P.systemState(RUND, "2026-12-21").dip, { BBB: { shares: 4, since: "2026-12-21" }, CCC: { shares: 2, since: "2026-12-21" } }), P.systemState(RUND, "2026-12-21").dip);
t("…a run with no book: no tranche, no exit", same(P.systemState(R).dip, {}) && same(P.systemState(R).dipExits, {}));

// advance: the tranche carried from day to day inside one write (without it, day 2 sees a plain holding under SMA 200 → SELL)
var DROPF = ser(chain(500, [[283, -0.5], [1, -70], [6, -0.5]]), "2026-12-22");   // the −40% drop on D0 (12-16), still falling after
var AD = P.advance(START, { series: { AAA: DROPF }, scanAt: finalAfter("2026-12-22"), rates: RATE, settings: SET1, failed: [], pm: PM0, writtenAt: finalAfter("2026-12-22") });
var ADB = AD.run.book;
t("advance over a dip: D0 orders the DIP · day 1 buys it (why DIP) · no day after sells AAA (an unarmed dip under SMA 200 is kept) · no second dip",
  ADB.length >= 3 && ADB[0].system.orders.length === 1 && ADB[0].system.orders[0].why === "DIP" &&
    ADB[1].system.trades.length === 1 && ADB[1].system.trades[0].why === "DIP" &&
    ADB.slice(1).every(function (d) { return d.system.orders.every(function (o) { return o.ticker !== "AAA"; }); }), ADB.map(function (d) { return [d.date, d.system.trades.map(function (x) { return x.why; }), d.system.orders.map(function (o) { return o.why + ":" + o.shares; })]; }));
t("…the book read back: AAA's tranche open since day 1", !!(P.systemState(AD.run).dip || {}).AAA && P.systemState(AD.run).dip.AAA.since === ADB[1].date, P.systemState(AD.run).dip);

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
