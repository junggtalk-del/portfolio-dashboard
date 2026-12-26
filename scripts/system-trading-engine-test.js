// System Daily Trading · Model 7C (Daily EOD + Scale Out 50%) — the pure engine (public/system-trading-engine.js)
//   node scripts/system-trading-engine-test.js
// Spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md. What must stay true:
//   · held stock: SELL (everything) only when Close <= SMA 200 · REDUCE to half its grade cap when EMA 12 <= EMA 26 while
//     Close is still above SMA 200 · otherwise HOLD — never because of ROC or another stock's score
//   · a REDUCE never raises a weight and never repeats: a stock already at or below half the cap keeps what it has
//   · a HOLD below its grade cap that meets the three entry conditions is topped back up to the cap while cash is left —
//     BEFORE any new entry (the user, 2026-12-16: a stock already held is filled first) · among top-ups, and among
//     entries: grade, then momentum
//   · a held stock whose signals are not complete (no SMA 200 yet, or no data) is not judged: HOLD at what it weighs,
//     note "unjudged" — never SELL, never REDUCE, never topped up
//   · weight held outside the watchlist (`outside`) is neither cash nor a signal: it only leaves less to hand out
//   · remaining cash = 100 − Σ targets of the held stocks (the weight the user entered, else the grade cap) · entries and
//     top-ups only while cash > 0.1%
//   · grades, their order and their caps come from the watchlist handed in (the user edits them on the page)
//   · entries grade by grade in watchlist order, highest momentum first inside a grade · BUY needs EMA 12 > EMA 26, Close > SMA 200, ROC 63 > 0
//   · passes the three conditions but no cash left = WAIT · fails one = WATCH, and the row says which (checks)
//   · each entry gets min(grade cap, remaining cash) · what is left is Cash / SGOV
//   · EOD only: a bar counts from 00:00 UTC of the day after its date · each ticker uses its own latest valid close
//   · a BUY or top-up that a higher-priority stock with no data could displace is marked "unconfirmed"
//   · missing SMA 200 / missing data never produces a BUY and never a SELL by itself
// Synthetic prices only; no network.
"use strict";
var path = require("path"), fs = require("fs"), vm = require("vm");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
var TI = require(path.join(PUB, "technical-indicators.js"));
var ST = null;
try { ST = require(path.join(PUB, "system-trading-engine.js")); } catch (e) { ST = null; }
if (!ST) {
  t("public/system-trading-engine.js loads", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}

// ---- fixtures: closes built from (count, step) segments · dates = consecutive days ending LAST
var LAST = "2026-12-14", NOW = Date.parse("2026-12-15T03:00:00Z");   // Dec 14's bar is final, Dec 15's session has not closed
function chain(start, parts) { var out = [], p = start; parts.forEach(function (s) { for (var i = 0; i < s[0]; i++) { p += s[1]; out.push(Math.round(p * 100) / 100); } }); return out; }
function bars(closes, last) {
  var end = Date.parse((last || LAST) + "T00:00:00Z");
  return closes.map(function (c, i) { return { date: new Date(end - (closes.length - 1 - i) * 864e5).toISOString().slice(0, 10), close: c }; });
}
function up(step) { return bars(chain(100, [[288, step == null ? 1 : step]])); }                    // EMA bull · above SMA 200 · ROC 63 > 0
var DOWN = function () { return bars(chain(500, [[288, -0.5]])); };                                   // EMA bear · below SMA 200 · −26% from its high (2026-12-26: no dip)
var EMA_BEAR_ABOVE = function () { return bars(chain(100, [[258, 1], [30, -2]])); };                  // EMA 12 < EMA 26 · still above SMA 200
var EMA_BULL_BELOW = function () { return bars(chain(500, [[258, -1], [30, 2]])); };                  // EMA 12 > EMA 26 · below SMA 200
var BULL_ROC_NEG = function () { return bars(chain(100, [[225, 1], [30, -2], [33, 0.6]])); };         // EMA bull · above SMA 200 · ROC 63 < 0
var FLAT = function () { return bars(chain(100, [[288, 0]])); };                                      // everything equal
var SHORT_UP = function () { return bars(chain(100, [[128, 1]])); };                                  // 128 bars: no SMA 200
var SHORT_DOWN = function () { return bars(chain(300, [[128, -1]])); };
var ALL = ST.WATCHLIST.map(function (w) { return w.ticker; });
function world(fn) { var s = {}; ALL.forEach(function (tk, i) { var b = fn(tk, i); if (b !== undefined) s[tk] = b; }); return s; }
function row(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
function has(r, note) { return r.notes.indexOf(note) >= 0; }

console.log("== the watchlist ==");
t("19 tickers in priority order with their grade caps (A 15% · B 8% · C 5%)",
  JSON.stringify(ST.WATCHLIST.map(function (w) { return w.ticker + ":" + w.grade + ":" + w.cap; })) === JSON.stringify(
    ["SPCX:A:15", "PLTR:A:15", "META:A:15", "SHOP:A:15", "AMZN:B:8", "LLY:B:8", "DDOG:B:8", "MSFT:B:8", "GOOG:B:8", "ASML:B:8", "AVGO:B:8", "TSLA:B:8", "AMD:B:8",
      "HOOD:C:5", "RBLX:C:5", "INTC:C:5", "VRT:C:5", "NVDA:C:5", "CBRS:C:5"]), ST.WATCHLIST);

console.log("== EOD closes only ==");
var mixed = [{ date: "2026-12-11", close: 3 }, ["2026-12-09", 1], { date: "2026-12-10", close: null }, { date: "2026-12-10", close: "x" }, { date: "2026-12-11", close: 4 }, { date: "2026-12-12", close: -5 }, { date: "2026-12-14", close: 6 }, { date: "2026-12-15", close: 7 }];
t("cleanSeries: sorted · objects or pairs · bad closes skipped (latest valid close) · same date = the last one wins · today's unfinished bar dropped",
  JSON.stringify(ST.cleanSeries(mixed, NOW)) === JSON.stringify([["2026-12-09", 1], ["2026-12-11", 4], ["2026-12-14", 6]]), ST.cleanSeries(mixed, NOW));
// our /api/ohlc asks Yahoo for day D only once the UTC date has passed D — before that a bar for D can only be a
// leftover intraday copy from the server's cache, so it must not count as a close
t("a bar is final from 00:00 UTC of the next day — not at 21:30 or 23:59 UTC of its own day",
  ST.cleanSeries(mixed, Date.parse("2026-12-15T21:30:00Z")).length === 3 && ST.cleanSeries(mixed, Date.parse("2026-12-15T23:59:59Z")).length === 3 && ST.cleanSeries(mixed, Date.parse("2026-12-16T00:00:00Z")).length === 4);
t("cleanSeries(null) = []", Array.isArray(ST.cleanSeries(null, NOW)) && ST.cleanSeries(null, NOW).length === 0);

console.log("== indicators (EMA / SMA = the site's own functions) ==");
var upc = chain(100, [[288, 1]]);
var I = ST.indicatorsOf(ST.cleanSeries(up(), NOW));
t("EMA 12 / EMA 26 / SMA 200 equal AITechnicalIndicators on the same closes", I.ema12 === TI.calculateEMA(upc, 12)[287] && I.ema26 === TI.calculateEMA(upc, 26)[287] && I.sma200 === TI.calculateSMA(upc, 200)[287] && I.sma200 === 288.5, I);
t("ROC 63 = close ÷ close 63 bars ago − 1 (388 ÷ 325) · ROC 126 (388 ÷ 262) · momentum = the mean of the two",
  Math.abs(I.roc63 - (388 / 325 - 1) * 100) < 1e-9 && Math.abs(I.roc126 - (388 / 262 - 1) * 100) < 1e-9 && Math.abs(I.momentum - (I.roc63 + I.roc126) / 2) < 1e-9, I);
t("close, date and bar count come from the last final bar", I.close === 388 && I.date === LAST && I.bars === 288);
var Is = ST.indicatorsOf(ST.cleanSeries(SHORT_UP(), NOW));
t("128 bars: SMA 200 is null · EMAs and both ROCs exist", Is.sma200 === null && Is.ema12 != null && Is.ema26 != null && Is.roc63 != null && Is.roc126 != null && Is.bars === 128, Is);
var I100 = ST.indicatorsOf(ST.cleanSeries(bars(chain(100, [[100, 1]])), NOW));
t("100 bars: ROC 126 null → momentum null (never a made-up score)", I100.roc126 === null && I100.momentum === null && I100.roc63 != null);
var I20 = ST.indicatorsOf(ST.cleanSeries(bars(chain(100, [[20, 1]])), NOW));
t("20 bars: EMA 26 null", I20.ema26 === null && I20.ema12 != null);
t("no bars → null", ST.indicatorsOf([]) === null);

console.log("== entries: A → B → C, highest momentum first, min(cap, remaining cash) ==");
// every stock qualifies · inside B the momentum order is deliberately NOT the watchlist order · C has the highest momentum of all
var STEP = { SPCX: 1.0, PLTR: 1.3, META: 1.1, SHOP: 1.2, AMZN: 0.5, LLY: 2.0, DDOG: 0.6, MSFT: 1.9, GOOG: 0.7, ASML: 1.8, AVGO: 0.8, TSLA: 1.7, AMD: 1.6, HOOD: 3, RBLX: 3.1, INTC: 3.2, VRT: 3.3, NVDA: 3.4, CBRS: 3.5 };
var S1 = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: [], capital: 10000, now: NOW });
var buys = S1.rows.filter(function (r) { return r.action === "BUY"; });
t("no holdings, all 19 qualify → the 4 A stocks get 15% each, then the 5 highest-momentum B stocks get 8% each = 100%",
  JSON.stringify(buys.map(function (r) { return r.ticker + ":" + r.weight; })) === JSON.stringify(["PLTR:15", "SHOP:15", "META:15", "SPCX:15", "LLY:8", "MSFT:8", "ASML:8", "TSLA:8", "AMD:8"]), buys.map(function (r) { return r.ticker + ":" + r.weight; }));
t("…the other 4 B stocks and all 6 C stocks (highest momentum of all) are WAIT: they pass the rules but the cash is used up",
  ["AMZN", "DDOG", "GOOG", "AVGO", "HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"].every(function (tk) { var r = row(S1, tk); return r.action === "WAIT" && r.qualifies === true && has(r, "no-cash") && r.weight === 0; }));
t("totals: invested 100% · cash 0% · 9 BUY · 10 WAIT · 0 WATCH · 0 SELL · 0 REDUCE · 0 HOLD · nothing over 100%", S1.totals.investedPct === 100 && S1.totals.cashPct === 0 && S1.totals.overPct === 0 && S1.totals.counts.BUY === 9 && S1.totals.counts.WAIT === 10 && S1.totals.counts.WATCH === 0 && S1.totals.counts.SELL === 0 && S1.totals.counts.REDUCE === 0 && S1.totals.counts.HOLD === 0, S1.totals);
t("rows come grouped SELL → REDUCE → BUY → HOLD → WAIT → WATCH (here: 9 BUY then 10 WAIT)", S1.rows.slice(0, 9).every(function (r) { return r.action === "BUY"; }) && S1.rows.slice(9).every(function (r) { return r.action === "WAIT"; }) &&
  JSON.stringify(ST.ACTIONS) === JSON.stringify(["SELL", "REDUCE", "BUY", "HOLD", "WAIT", "WATCH"]));
t("asOf = the newest EOD date", S1.asOf === LAST);
// partial last slice: META only in A (15) + all 9 B (72) = 87 → C by momentum: CBRS 5, NVDA 5, VRT 3 (what is left)
var S2 = ST.scan({ series: world(function (tk) { return /^(SPCX|PLTR|SHOP)$/.test(tk) ? DOWN() : up(STEP[tk]); }), holdings: [], capital: 10000, now: NOW });
t("cash runs out mid-grade: CBRS 5% · NVDA 5% · VRT gets the last 3% (marked partial) · INTC / RBLX / HOOD are WAIT",
  row(S2, "CBRS").weight === 5 && row(S2, "NVDA").weight === 5 && row(S2, "VRT").weight === 3 && row(S2, "VRT").action === "BUY" && has(row(S2, "VRT"), "partial") &&
  ["INTC", "RBLX", "HOOD"].every(function (tk) { return row(S2, tk).action === "WAIT" && has(row(S2, tk), "no-cash"); }), [row(S2, "CBRS").weight, row(S2, "NVDA").weight, row(S2, "VRT")]);
t("…a stock that fails the rules is WATCH (never WAIT), without the cash note", row(S2, "SPCX").action === "WATCH" && row(S2, "SPCX").qualifies === false && !has(row(S2, "SPCX"), "no-cash") && S2.totals.investedPct === 100 && S2.totals.counts.WAIT === 3 && S2.totals.counts.WATCH === 3);
// only 2 qualify → the rest is Cash / SGOV
var S3 = ST.scan({ series: world(function (tk) { return tk === "META" || tk === "NVDA" ? up(1) : DOWN(); }), holdings: [], capital: 10000, now: NOW });
t("only META (A) and NVDA (C) qualify → 15% + 5% invested · 80% Cash / SGOV", S3.totals.investedPct === 20 && S3.totals.cashPct === 80 && row(S3, "META").weight === 15 && row(S3, "NVDA").weight === 5, S3.totals);

console.log("== the three entry conditions ==");
var E = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? EMA_BEAR_ABOVE() : tk === "META" ? EMA_BULL_BELOW() : tk === "SHOP" ? BULL_ROC_NEG() : tk === "AMZN" ? FLAT() : DOWN(); }), holdings: [], capital: 10000, now: NOW });
t("fixture check: PLTR = EMA bear above SMA 200 · META = EMA bull below SMA 200 · SHOP = EMA bull, above, ROC 63 < 0",
  row(E, "PLTR").emaBull === false && row(E, "PLTR").vsSma200Pct > 0 && row(E, "META").emaBull === true && row(E, "META").vsSma200Pct < 0 && row(E, "SHOP").emaBull === true && row(E, "SHOP").vsSma200Pct > 0 && row(E, "SHOP").roc63 < 0,
  [row(E, "PLTR"), row(E, "META"), row(E, "SHOP")]);
t("EMA 12 below EMA 26 → no BUY · Close below SMA 200 → no BUY · ROC 63 below 0 → no BUY", row(E, "PLTR").action === "WATCH" && row(E, "META").action === "WATCH" && row(E, "SHOP").action === "WATCH" && E.totals.counts.BUY === 0);
t("exactly equal (flat prices: EMA 12 = EMA 26, Close = SMA 200, ROC 63 = 0) is not an entry — the rules say >", row(E, "AMZN").action === "WATCH" && row(E, "AMZN").qualifies === false);
function chk(r) { return [r.checks.ema, r.checks.sma, r.checks.roc].join(","); }
t("each row says which of the three conditions it meets: PLTR fails EMA (and ROC) · META fails only SMA 200 · SHOP fails only ROC · AMZN (all equal) fails all three",
  chk(row(E, "PLTR")) === "false,true,false" && chk(row(E, "META")) === "true,false,true" && chk(row(E, "SHOP")) === "true,true,false" && chk(row(E, "AMZN")) === "false,false,false",
  [chk(row(E, "PLTR")), chk(row(E, "META")), chk(row(E, "SHOP")), chk(row(E, "AMZN"))]);
t("a BUY meets all three · qualifies is exactly \"all three true\" on every row", chk(row(S3, "META")) === "true,true,true" &&
  [S1, S2, S3, E].every(function (res) { return res.rows.every(function (r) { return r.qualifies === (r.checks.ema === true && r.checks.sma === true && r.checks.roc === true); }); }));

console.log("== each rule boundary on its own (indicators stubbed: only ONE condition sits at equality) ==");
var SRC_ENGINE = fs.readFileSync(path.join(PUB, "system-trading-engine.js"), "utf8");
function engineWith(v) {   // v = { ema12, ema26, sma200 } → the engine with those as the latest indicator values
  var ctx = { console: console, Math: Math, Object: Object, Array: Array, Date: Date, String: String, Number: Number, JSON: JSON, isFinite: isFinite };
  ctx.window = ctx;
  ctx.AITechnicalIndicators = {
    calculateEMA: function (c, p) { var a = new Array(c.length).fill(null); a[c.length - 1] = p === 12 ? v.ema12 : v.ema26; return a; },
    calculateSMA: function (c) { var a = new Array(c.length).fill(null); a[c.length - 1] = v.sma200; return a; }
  };
  vm.createContext(ctx);
  vm.runInContext(SRC_ENGINE, ctx, { filename: "system-trading-engine.js" });
  return ctx.SystemTrading;
}
// 130 bars: every close = base, the last = close → ROC 63 = ROC 126 = close ÷ base − 1
function flatThen(base, close, n) { var c = []; for (var i = 0; i < (n || 130) - 1; i++) c.push(base); c.push(close); return bars(c); }
var ONE = [{ ticker: "TTT", grade: "A", cap: 15 }];
function act(v, base, close, held) { return engineWith(v).scan({ series: { TTT: flatThen(base, close) }, holdings: held ? ["TTT"] : [], capital: 10000, now: NOW, watchlist: ONE }).rows[0].action; }
t("held · EMA 12 above EMA 26 · Close exactly = SMA 200 → SELL (Close <= SMA 200)", act({ ema12: 101, ema26: 100, sma200: 200 }, 100, 200, true) === "SELL");
t("held · EMA 12 exactly = EMA 26 · Close above SMA 200 → REDUCE (EMA 12 <= EMA 26) — not a SELL", act({ ema12: 100, ema26: 100, sma200: 150 }, 100, 200, true) === "REDUCE");
t("held · EMA 12 below EMA 26 · Close a cent above SMA 200 → REDUCE", act({ ema12: 99, ema26: 100, sma200: 199.99 }, 100, 200, true) === "REDUCE");
t("held · EMA 12 below EMA 26 · Close exactly = SMA 200 → SELL (the SMA 200 rule comes first)", act({ ema12: 99, ema26: 100, sma200: 200 }, 100, 200, true) === "SELL");
t("held · EMA 12 above EMA 26 · Close a cent above SMA 200 → HOLD", act({ ema12: 100.01, ema26: 100, sma200: 199.99 }, 100, 200, true) === "HOLD");
// a held stock at 5% of a 15% grade: the top-up needs all three entry conditions, each strictly
function topped(v, base, close) { return engineWith(v).scan({ series: { TTT: flatThen(base, close) }, holdings: ["TTT"], weights: { TTT: 5 }, capital: 10000, now: NOW, watchlist: ONE }).rows[0]; }
t("held below the cap · everything strictly above → HOLD, topped up to the cap (5% → 15%)", topped({ ema12: 101, ema26: 100, sma200: 150 }, 100, 200).action === "HOLD" && topped({ ema12: 101, ema26: 100, sma200: 150 }, 100, 200).weight === 15);
t("held below the cap · ROC 63 exactly 0 (the other two pass) → HOLD, no top-up (stays 5%)", topped({ ema12: 101, ema26: 100, sma200: 150 }, 200, 200).action === "HOLD" && topped({ ema12: 101, ema26: 100, sma200: 150 }, 200, 200).weight === 5);
t("not held · everything strictly above → BUY", act({ ema12: 101, ema26: 100, sma200: 150 }, 100, 200, false) === "BUY");
t("not held · Close exactly = SMA 200 (the other two pass) → no BUY", act({ ema12: 101, ema26: 100, sma200: 200 }, 100, 200, false) === "WATCH");
t("not held · EMA 12 exactly = EMA 26 (the other two pass) → no BUY", act({ ema12: 100, ema26: 100, sma200: 150 }, 100, 200, false) === "WATCH");
t("not held · ROC 63 exactly 0 (the other two pass) → no BUY", act({ ema12: 101, ema26: 100, sma200: 150 }, 200, 200, false) === "WATCH");
var NM = engineWith({ ema12: 101, ema26: 100, sma200: 50 }).scan({ series: { XXX: flatThen(100, 200, 100), YYY: flatThen(100, 150, 130) }, holdings: [], capital: 10000, now: NOW,
  watchlist: [{ ticker: "XXX", grade: "A", cap: 60 }, { ticker: "YYY", grade: "A", cap: 60 }] });
t("inside a grade an entry with no momentum score (too little history) ranks after the scored ones: YYY 60% · XXX the remaining 40%",
  NM.rows.filter(function (r) { return r.ticker === "XXX"; })[0].momentum === null && NM.rows.filter(function (r) { return r.ticker === "YYY"; })[0].weight === 60 && NM.rows.filter(function (r) { return r.ticker === "XXX"; })[0].weight === 40, NM.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.momentum; }));

console.log("== a stock that failed to load must not silently hand its cash to lower-priority stocks ==");
// SPCX fails the rules · PLTR (Grade A) has no data · META + SHOP and every B / C stock qualify
var U = ST.scan({ series: world(function (tk) { return tk === "SPCX" ? DOWN() : tk === "PLTR" ? undefined : up(STEP[tk]); }), holdings: [], capital: 10000, now: NOW });
// as scanned: SHOP 15 + META 15 + B top-8 × 8 = 94 + the 9th B (AMZN, lowest momentum) 6 = 100
// if PLTR had loaded and qualified: PLTR 15 + SHOP 15 + META 15 = 45 → B: 6 × 8 = 48 (LLY … AVGO) → GOOG gets the last 7 → DDOG, AMZN get nothing
t("as scanned (PLTR missing): META + SHOP 15% each · 8 B stocks 8% · AMZN the last 6% = 100%", row(U, "META").weight === 15 && row(U, "SHOP").weight === 15 && row(U, "LLY").weight === 8 && row(U, "AMZN").weight === 6 && U.totals.investedPct === 100, U.rows.filter(function (r) { return r.action === "BUY"; }).map(function (r) { return r.ticker + ":" + r.weight; }));
var unconf = U.rows.filter(function (r) { return has(r, "unconfirmed"); }).map(function (r) { return r.ticker; }).sort();
t("the BUYs PLTR would have displaced are marked unconfirmed: GOOG (8 → 7) · DDOG and AMZN (→ 0) — and only those",
  JSON.stringify(unconf) === JSON.stringify(["AMZN", "DDOG", "GOOG"]), unconf);
t("…the BUYs that stand either way are not marked (META, SHOP, LLY, MSFT, ASML, TSLA, AMD, AVGO)", ["META", "SHOP", "LLY", "MSFT", "ASML", "TSLA", "AMD", "AVGO"].every(function (tk) { return row(U, tk).action === "BUY" && !has(row(U, tk), "unconfirmed"); }));
var U2 = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? undefined : tk === "SHOP" || tk === "LLY" ? up(1) : DOWN(); }), holdings: [], capital: 10000, now: NOW });
t("plenty of cash left (SHOP 15 + LLY 8, 77% cash): PLTR missing displaces nobody → nothing is unconfirmed", U2.rows.every(function (r) { return !has(r, "unconfirmed"); }) && row(U2, "SHOP").action === "BUY" && row(U2, "LLY").action === "BUY");
var U3 = ST.scan({ series: world(function (tk) { return tk === "CBRS" ? undefined : up(STEP[tk]); }), holdings: [], capital: 10000, now: NOW });
t("a missing Grade C stock cannot displace A or B: with A + B using all the cash, nothing is unconfirmed", U3.totals.investedPct === 100 && U3.rows.every(function (r) { return !has(r, "unconfirmed"); }));
var U4 = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? undefined : up(STEP[tk]); }), holdings: ["PLTR"], capital: 10000, now: NOW });
t("a HELD stock with no data keeps its weight as HOLD — its cash was never handed out, so nothing is unconfirmed", row(U4, "PLTR").action === "HOLD" && row(U4, "PLTR").weight === 15 && U4.rows.every(function (r) { return !has(r, "unconfirmed"); }));
var U6 = ST.scan({ series: { YYY: up(1) }, holdings: [], capital: 10000, now: NOW, watchlist: [{ ticker: "YYY", grade: "A", cap: 60 }, { ticker: "XXX", grade: "A", cap: 60 }] });
t("inside one grade the missing stock is assumed to come FIRST (its score is unknown — it could be the highest): YYY 60% as scanned, 40% if XXX had loaded → unconfirmed",
  U6.rows.filter(function (r) { return r.ticker === "YYY"; })[0].weight === 60 && has(U6.rows.filter(function (r) { return r.ticker === "YYY"; })[0], "unconfirmed") && U6.rows.filter(function (r) { return r.ticker === "XXX"; })[0].action === "WATCH", U6.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
// PLTR held with no data (HOLD 15) + CBRS not held with no data: as scanned SPCX, META, SHOP 45 + 5 B × 8 = 100.
// CBRS is Grade C, behind everyone — and PLTR already has its weight, so it must not be imagined entering a second time.
var U7 = ST.scan({ series: world(function (tk) { return tk === "PLTR" || tk === "CBRS" ? undefined : up(STEP[tk]); }), holdings: ["PLTR"], capital: 10000, now: NOW });
t("a HELD stock with no data is never imagined as a new entry, even when a not-held stock is missing too", row(U7, "PLTR").action === "HOLD" && U7.totals.investedPct === 100 && U7.totals.counts.BUY === 8 && U7.rows.every(function (r) { return !has(r, "unconfirmed"); }),
  U7.rows.filter(function (r) { return has(r, "unconfirmed"); }).map(function (r) { return r.ticker; }));
// META held and healthy (HOLD 15) → 85% to hand out · PLTR missing: as scanned SPCX, SHOP 30 + 6 B × 8 = 78 + GOOG the last 7.
// Had PLTR loaded: PLTR, SPCX, SHOP 45 + 5 B × 8 = 85 → AVGO (the 6th B) and GOOG get nothing.
var U8 = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? undefined : up(STEP[tk]); }), holdings: ["META"], capital: 10000, now: NOW });
t("the what-if starts from the cash left AFTER the HOLD stocks (85%, not 100%): AVGO and GOOG are unconfirmed", row(U8, "META").action === "HOLD" && row(U8, "AVGO").weight === 8 && row(U8, "GOOG").weight === 7 &&
  JSON.stringify(U8.rows.filter(function (r) { return has(r, "unconfirmed"); }).map(function (r) { return r.ticker; }).sort()) === JSON.stringify(["AVGO", "GOOG"]), U8.rows.filter(function (r) { return r.action === "BUY"; }).map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
var U5 = ST.scan({ series: world(function (tk) { return tk === "SPCX" ? SHORT_UP() : up(STEP[tk]); }), holdings: [], capital: 10000, now: NOW });
t("a stock with data but no SMA 200 yet is not \"missing\" — it simply does not qualify, nothing is unconfirmed", U5.rows.every(function (r) { return !has(r, "unconfirmed"); }));

console.log("== held stocks: scale out 50% ==");
var HS = world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : tk === "AMZN" ? EMA_BULL_BELOW() : tk === "PLTR" ? BULL_ROC_NEG() : tk === "SHOP" ? up(0.5) : tk === "MSFT" ? FLAT() : up(3); });
var H = ST.scan({ series: HS, holdings: ["META", "AMZN", "PLTR", "SHOP", "MSFT"], capital: 10000, now: NOW });
t("held + Close <= SMA 200 → SELL everything, even while EMA 12 > EMA 26 (AMZN) · weight 0", row(H, "AMZN").action === "SELL" && row(H, "AMZN").emaBull === true && row(H, "AMZN").weight === 0 && row(H, "AMZN").allocation === 0, row(H, "AMZN"));
t("held + exactly equal (Close = SMA 200 · EMA 12 = EMA 26) → SELL (the rules say <=, and the SMA 200 rule comes first)", row(H, "MSFT").action === "SELL" && row(H, "MSFT").weight === 0, row(H, "MSFT"));
t("held + EMA 12 <= EMA 26 while Close > SMA 200 → REDUCE to half the grade cap (META 15% → 7.5% · $750) — the rest stays held",
  row(H, "META").action === "REDUCE" && row(H, "META").vsSma200Pct > 0 && row(H, "META").weight === 7.5 && row(H, "META").currentWeight === 15 && row(H, "META").allocation === 750 && !has(row(H, "META"), "reduced"), row(H, "META"));
t("held + ROC 63 below 0 but EMA bull and above SMA 200 → HOLD (PLTR) — a falling ROC is not an exit", row(H, "PLTR").action === "HOLD" && row(H, "PLTR").roc63 < 0 && row(H, "PLTR").weight === 15, row(H, "PLTR"));
t("held + weakest momentum of all (SHOP) while 14 others score higher → still HOLD, never swapped out", row(H, "SHOP").action === "HOLD" && row(H, "SHOP").weight === 15 && S1.rows.length === 19);
// remaining cash = 100 − held targets (HOLD 15 + 15 · REDUCE 7.5) = 62.5 · the cash of the 2 SELLs and of META's sold half
// is redeployed in the same scan: SPCX 15 → 47.5 left · the 7 non-held B stocks tie on momentum → watchlist order:
// 5 × 8 = 40 → TSLA gets the last 7.5 → AMD nothing
t("remaining cash = 100 − held targets = 62.5 → SPCX 15% · LLY, DDOG, GOOG, ASML, AVGO 8% each · TSLA the last 7.5% (ties keep the watchlist order) · AMD waits",
  H.totals.investedPct === 100 && H.totals.cashPct === 0 && row(H, "SPCX").action === "BUY" && row(H, "SPCX").weight === 15 &&
  ["LLY", "DDOG", "GOOG", "ASML", "AVGO"].every(function (tk) { return row(H, tk).action === "BUY" && row(H, tk).weight === 8; }) &&
  row(H, "TSLA").action === "BUY" && row(H, "TSLA").weight === 7.5 && has(row(H, "TSLA"), "partial") && row(H, "AMD").action === "WAIT" && row(H, "NVDA").action === "WAIT",
  H.rows.map(function (r) { return r.ticker + ":" + r.action + ":" + r.weight; }));
t("…a held stock is never also a BUY · SELL rows come first, then REDUCE, then BUY", H.rows[0].action === "SELL" && H.rows[1].action === "SELL" && H.rows[2].action === "REDUCE" && H.rows[2].ticker === "META" && H.rows[3].action === "BUY" &&
  H.rows.filter(function (r) { return r.held && r.action === "BUY"; }).length === 0 && H.totals.counts.SELL === 2 && H.totals.counts.REDUCE === 1 && H.totals.counts.HOLD === 2 && H.totals.counts.BUY === 7 && H.totals.counts.WAIT === 7, H.totals.counts);
var H2 = ST.scan({ series: world(function () { return DOWN(); }), holdings: ["META"], capital: 10000, now: NOW });
t("held + both rules broken (EMA 12 <= EMA 26 and Close <= SMA 200) → SELL, not REDUCE · nothing qualifies → 100% Cash / SGOV", H2.totals.cashPct === 100 && H2.totals.investedPct === 0 && row(H2, "META").action === "SELL" && row(H2, "META").emaBull === false && H2.totals.counts.REDUCE === 0);

console.log("== REDUCE: down to half the grade cap — never raised, never repeated ==");
// META held with EMA 12 <= EMA 26 above SMA 200 · everything else fails → what META weighs is all that is invested
function heldMeta(w, list) { return ST.scan({ series: world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : DOWN(); }), holdings: ["META"], weights: w === undefined ? undefined : { META: w }, capital: 10000, now: NOW, watchlist: list }); }
[[undefined, 15, 7.5, false], [15, 15, 7.5, false], [10, 10, 7.5, false], [30, 30, 7.5, false], [7.51, 7.51, 7.5, false], [7.5, 7.5, 7.5, true], [3, 3, 3, true]].forEach(function (c) {
  var res = heldMeta(c[0]), r = row(res, "META");
  t("META (cap 15%) held at " + (c[0] === undefined ? "— (not entered → the cap, 15%)" : c[0] + "%") + " → REDUCE · target " + c[2] + "%" + (c[3] ? " · already at or below half: nothing more to sell (note reduced)" : ""),
    r.action === "REDUCE" && r.currentWeight === c[1] && r.weight === c[2] && has(r, "reduced") === c[3] && res.totals.investedPct === c[2] && res.totals.cashPct === 100 - c[2] && res.totals.counts.REDUCE === 1, [r.action, r.currentWeight, r.weight, r.notes, res.totals]);
});
t("…heldWeight still says what was entered (30) — the page shows \"from 30% to 7.5%\" · $750 · shares = 750 ÷ close", row(heldMeta(30), "META").heldWeight === 30 && row(heldMeta(30), "META").allocation === 750 && row(heldMeta(30), "META").shares === Math.round(750 / 298 * 100) / 100 && row(heldMeta(30), "META").close === 298, row(heldMeta(30), "META"));
var HB = ST.scan({ series: world(function (tk) { return tk === "AMZN" || tk === "NVDA" ? EMA_BEAR_ABOVE() : DOWN(); }), holdings: ["AMZN", "NVDA"], capital: 10000, now: NOW });
t("half of the stock's OWN grade cap: AMZN (B, 8%) → 4% · NVDA (C, 5%) → 2.5% · a 12.5% grade → 6.25%", row(HB, "AMZN").action === "REDUCE" && row(HB, "AMZN").weight === 4 && row(HB, "NVDA").weight === 2.5 && HB.totals.investedPct === 6.5 &&
  heldMeta(undefined, [{ ticker: "META", grade: "A", cap: 12.5 }]).rows[0].weight === 6.25, [row(HB, "AMZN").weight, row(HB, "NVDA").weight]);

console.log("== HOLD below the grade cap: topped back up while cash is left ==");
// PLTR held and healthy · everything else fails
function heldPl(w, fn) { return ST.scan({ series: world(function (tk) { return tk === "PLTR" ? (fn ? fn() : up(1.3)) : DOWN(); }), holdings: ["PLTR"], weights: w === undefined ? undefined : { PLTR: w }, capital: 10000, now: NOW }); }
var T1 = heldPl(7.5), p1 = row(T1, "PLTR");
t("PLTR held at 7.5% of a 15% grade and meeting all three conditions → HOLD with target 15% (note topup) · it stays a HOLD, not a BUY",
  p1.action === "HOLD" && p1.qualifies === true && p1.weight === 15 && p1.currentWeight === 7.5 && p1.heldWeight === 7.5 && has(p1, "topup") && !has(p1, "partial") && p1.allocation === 1500 &&
  T1.totals.investedPct === 15 && T1.totals.cashPct === 85 && T1.totals.counts.HOLD === 1 && T1.totals.counts.BUY === 0, [p1, T1.totals]);
var T2 = heldPl(7.5, BULL_ROC_NEG), p2 = row(T2, "PLTR");
t("…with ROC 63 below 0 (EMA and SMA 200 fine) → HOLD stays at 7.5%: no top-up without all three conditions", p2.action === "HOLD" && p2.roc63 < 0 && p2.weight === 7.5 && !has(p2, "topup") && !has(p2, "topup-no-cash") && T2.totals.cashPct === 92.5, [p2.weight, p2.notes, T2.totals]);
[[undefined, 15, "no weight entered → the cap is assumed"], [15, 15, "held exactly at the cap"], [22, 22, "held above the cap"]].forEach(function (c) {
  var r = row(heldPl(c[0]), "PLTR");
  t(c[2] + " → HOLD " + c[1] + "% · nothing to top up", r.action === "HOLD" && r.weight === c[1] && r.currentWeight === c[1] && !has(r, "topup") && !has(r, "topup-no-cash"), [r.weight, r.notes]);
});
var T3 = row(heldPl(5, SHORT_UP), "PLTR"), T4 = row(ST.scan({ series: {}, holdings: ["PLTR"], weights: { PLTR: 5 }, capital: 10000, now: NOW }), "PLTR");
t("held below the cap with no SMA 200 yet / with no data at all → HOLD keeps its 5%, never topped up (unjudged): the three conditions cannot be shown to hold", T3.action === "HOLD" && T3.weight === 5 && !has(T3, "topup") && !has(T3, "topup-no-cash") && has(T3, "unjudged") && T4.action === "HOLD" && T4.weight === 5 && !has(T4, "topup") && has(T4, "unjudged"), [T3.notes, T4.notes]);
// two stocks in one 60% grade, both held and healthy · YYY scores higher
var TWO = [{ ticker: "XXX", grade: "A", cap: 60 }, { ticker: "YYY", grade: "A", cap: 60 }];
function two(wx, wy) { return ST.scan({ series: { XXX: up(1), YYY: up(2) }, holdings: ["XXX", "YYY"], weights: { XXX: wx, YYY: wy }, capital: 10000, now: NOW, watchlist: TWO }); }
function tw(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
var L1 = two(20, 70);
t("a top-up gets no more than the cash that is left: XXX 20% + YYY 70% held → 10% left → XXX 30% (room was 40%) · notes topup + partial · cash 0%",
  tw(L1, "XXX").weight === 30 && has(tw(L1, "XXX"), "topup") && has(tw(L1, "XXX"), "partial") && tw(L1, "YYY").weight === 70 && !has(tw(L1, "YYY"), "topup") && L1.totals.investedPct === 100 && L1.totals.cashPct === 0, L1.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
var L2 = two(20, 80);
t("no cash left (20% + 80%): XXX stays HOLD at 20% with the note topup-no-cash — a held stock never turns into WAIT", tw(L2, "XXX").action === "HOLD" && tw(L2, "XXX").weight === 20 && has(tw(L2, "XXX"), "topup-no-cash") && !has(tw(L2, "XXX"), "topup") && L2.totals.counts.WAIT === 0 && L2.totals.counts.HOLD === 2, tw(L2, "XXX"));
t("the 0.1% cash gate holds for a top-up too: exactly 0.1% left → none · 0.2% left → topped up by 0.2%", tw(two(20, 79.9), "XXX").weight === 20 && has(tw(two(20, 79.9), "XXX"), "topup-no-cash") && two(20, 79.9).totals.cashPct === 0.1 &&
  tw(two(20, 79.8), "XXX").weight === 20.2 && has(tw(two(20, 79.8), "XXX"), "topup") && two(20, 79.8).totals.cashPct === 0, [tw(two(20, 79.9), "XXX"), tw(two(20, 79.8), "XXX")]);
var L3 = two(20, 30);
t("two top-ups compete like entries do — highest momentum first: YYY 30% → 60% takes 30 of the 50% left · XXX gets the last 20% (20% → 40%, partial)",
  tw(L3, "YYY").weight === 60 && !has(tw(L3, "YYY"), "partial") && tw(L3, "XXX").weight === 40 && has(tw(L3, "XXX"), "partial") && L3.totals.investedPct === 100, L3.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));

console.log("== the stocks already held are topped up first, then the new entries ==");
function allUp(h, w) { return ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: h, weights: w, capital: 10000, now: NOW }); }
function wts(res) { return res.rows.filter(function (r) { return r.weight > 0; }).map(function (r) { return r.ticker + ":" + r.action + ":" + r.weight; }); }
// SPCX (A, the weakest A) held at 5%: 95 left → SPCX +10 → PLTR, SHOP, META 45 → 40 left → the 5 strongest B × 8
var Q1 = allUp(["SPCX"], { SPCX: 5 });
t("SPCX held at 5% → topped up to 15% · PLTR, SHOP, META 15% · LLY, MSFT, ASML, TSLA, AMD 8% each · AVGO waits",
  row(Q1, "SPCX").action === "HOLD" && row(Q1, "SPCX").weight === 15 && has(row(Q1, "SPCX"), "topup") && ["PLTR", "SHOP", "META"].every(function (tk) { return row(Q1, tk).action === "BUY" && row(Q1, tk).weight === 15; }) &&
  ["LLY", "MSFT", "ASML", "TSLA", "AMD"].every(function (tk) { return row(Q1, tk).action === "BUY" && row(Q1, tk).weight === 8; }) && row(Q1, "AVGO").action === "WAIT" && Q1.totals.investedPct === 100 && Q1.totals.counts.BUY === 8 && Q1.totals.counts.HOLD === 1, wts(Q1));
// the same with cash for only 50% (AMZN really held at 45%): SPCX +10 first → 40 left → PLTR 15, SHOP 15 → META the last 10
var Q1b = allUp(["SPCX", "AMZN"], { SPCX: 5, AMZN: 45 });
t("the weakest A, held, is filled before the stronger A entries: with only 50% of cash SPCX goes 5% → 15% (not partial) · PLTR, SHOP 15% · META gets the last 10% (partial) · no B entry",
  row(Q1b, "SPCX").action === "HOLD" && row(Q1b, "SPCX").weight === 15 && has(row(Q1b, "SPCX"), "topup") && !has(row(Q1b, "SPCX"), "partial") && ["PLTR", "SHOP"].every(function (tk) { return row(Q1b, tk).action === "BUY" && row(Q1b, tk).weight === 15; }) &&
  row(Q1b, "META").action === "BUY" && row(Q1b, "META").weight === 10 && has(row(Q1b, "META"), "partial") && row(Q1b, "LLY").action === "WAIT" && row(Q1b, "AMZN").weight === 45 && Q1b.totals.investedPct === 100 && Q1b.totals.counts.BUY === 3, wts(Q1b));
// AMD (B, 5th by momentum) held at 3% · NVDA held (5%, the cap): 92 left → AMD +5 → A 60 → LLY, MSFT, ASML 24 → TSLA the last 3
var Q2 = allUp(["AMD", "NVDA"], { AMD: 3 });
t("a Grade B top-up comes before every A entry: AMD 3% → 8% · the 4 A stocks 15% · LLY, MSFT, ASML 8% · TSLA only the last 3% (partial)",
  row(Q2, "AMD").action === "HOLD" && row(Q2, "AMD").weight === 8 && has(row(Q2, "AMD"), "topup") && !has(row(Q2, "AMD"), "topup-no-cash") && ["SPCX", "PLTR", "META", "SHOP"].every(function (tk) { return row(Q2, tk).weight === 15; }) &&
  row(Q2, "TSLA").action === "BUY" && row(Q2, "TSLA").weight === 3 && has(row(Q2, "TSLA"), "partial") && row(Q2, "NVDA").weight === 5 && Q2.totals.investedPct === 100, wts(Q2));
// HOOD (C) held at 2%: 98 left → HOOD +3 → A 60 → LLY, MSFT, ASML, TSLA 32 → AMD the last 3
var Q4 = allUp(["HOOD"], { HOOD: 2 });
t("…and so does a Grade C top-up: HOOD 2% → 5% · AMD, the last entry in, gets 3% (it got 6% when HOOD had to queue behind it)", row(Q4, "HOOD").action === "HOLD" && row(Q4, "HOOD").weight === 5 && has(row(Q4, "HOOD"), "topup") && row(Q4, "AMD").action === "BUY" && row(Q4, "AMD").weight === 3 && Q4.totals.investedPct === 100, wts(Q4));
// three top-ups and 10% of cash (PLTR really held at 80%): the grades still rank them — SPCX (A) takes all of it
var Q6 = allUp(["PLTR", "SPCX", "AMD", "HOOD"], { PLTR: 80, SPCX: 5, AMD: 3, HOOD: 2 });
t("among the top-ups themselves the grade order holds: 10% of cash → SPCX (A) 5% → 15% · AMD (B) and HOOD (C) find none (topup-no-cash) · no entry at all",
  row(Q6, "SPCX").weight === 15 && has(row(Q6, "SPCX"), "topup") && row(Q6, "AMD").weight === 3 && has(row(Q6, "AMD"), "topup-no-cash") && row(Q6, "HOOD").weight === 2 && has(row(Q6, "HOOD"), "topup-no-cash") && Q6.totals.counts.BUY === 0 && Q6.totals.investedPct === 100, wts(Q6));
t("…and inside one grade the higher momentum is topped up first (L3: YYY before XXX)", tw(L3, "YYY").weight === 60 && tw(L3, "XXX").weight === 40);
// META reduced (its half is cash again) and PLTR topped up, in one scan: 100 − 7.5 − 7.5 = 85 left → PLTR +7.5
var Q5 = ST.scan({ series: world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : tk === "PLTR" ? up(1.3) : DOWN(); }), holdings: ["META", "PLTR"], weights: { META: 15, PLTR: 7.5 }, capital: 10000, now: NOW });
t("one scan can REDUCE one stock and top another back up: META 15% → 7.5% · PLTR 7.5% → 15% · invested 22.5%", row(Q5, "META").action === "REDUCE" && row(Q5, "META").weight === 7.5 && row(Q5, "PLTR").action === "HOLD" && row(Q5, "PLTR").weight === 15 && Q5.totals.investedPct === 22.5 && Q5.totals.cashPct === 77.5, Q5.totals);

console.log("== a top-up that a stock with no data could have taken ==");
var UT1 = ST.scan({ series: { YYY: up(1) }, holdings: ["YYY"], weights: { YYY: 20 }, capital: 10000, now: NOW, watchlist: TWO });
t("XXX (not held) did not load · YYY is topped up 20% → 60% either way — a held stock is served before any entry, so its top-up is NOT unconfirmed",
  tw(UT1, "YYY").action === "HOLD" && tw(UT1, "YYY").weight === 60 && has(tw(UT1, "YYY"), "topup") && !has(tw(UT1, "YYY"), "unconfirmed") && tw(UT1, "XXX").action === "WATCH", UT1.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
var UT2 = ST.scan({ series: { YYY: up(1) }, holdings: ["XXX"], weights: { XXX: 20 }, capital: 10000, now: NOW, watchlist: TWO });
t("a HELD stock below its cap that did not load could have asked for its top-up first: XXX keeps its 20% (HOLD, no-data) · YYY's BUY of 60% (40% had XXX loaded) is unconfirmed",
  tw(UT2, "XXX").action === "HOLD" && tw(UT2, "XXX").weight === 20 && has(tw(UT2, "XXX"), "no-data") && !has(tw(UT2, "XXX"), "topup") && tw(UT2, "YYY").action === "BUY" && tw(UT2, "YYY").weight === 60 && has(tw(UT2, "YYY"), "unconfirmed"), UT2.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
// YYY is Grade A, the held XXX Grade B: as scanned YYY takes 60 of the 80% left · had XXX loaded its top-up (+40) comes first → 40 for YYY
var UT4 = ST.scan({ series: { YYY: up(1) }, holdings: ["XXX"], weights: { XXX: 20 }, capital: 10000, now: NOW, watchlist: [{ ticker: "YYY", grade: "A", cap: 60 }, { ticker: "XXX", grade: "B", cap: 60 }] });
t("…even from a LOWER grade: the held XXX (Grade B, no data) would be topped up before YYY (Grade A) enters → YYY's BUY is unconfirmed",
  tw(UT4, "YYY").action === "BUY" && tw(UT4, "YYY").weight === 60 && has(tw(UT4, "YYY"), "unconfirmed") && tw(UT4, "XXX").weight === 20, UT4.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
// two held stocks in one grade, 30% of cash: YYY (loaded) is topped up 20 → 50 · had XXX loaded it comes first in the grade (+10) → YYY +20 only
var UT5 = ST.scan({ series: { YYY: up(1) }, holdings: ["XXX", "YYY"], weights: { XXX: 50, YYY: 20 }, capital: 10000, now: NOW, watchlist: TWO });
t("a top-up can still be unconfirmed — against another HELD stock that did not load (same grade): YYY 20% → 50% as scanned, → 40% had XXX loaded",
  tw(UT5, "YYY").weight === 50 && has(tw(UT5, "YYY"), "topup") && has(tw(UT5, "YYY"), "unconfirmed") && tw(UT5, "XXX").weight === 50 && has(tw(UT5, "XXX"), "no-data"), UT5.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
var UT3 = ST.scan({ series: { YYY: up(1) }, holdings: ["XXX"], weights: { XXX: 20 }, capital: 10000, now: NOW, watchlist: [{ ticker: "XXX", grade: "A", cap: 30 }, { ticker: "YYY", grade: "A", cap: 30 }] });
t("…with cash to spare (caps 30%: XXX could take 10 more, YYY 30, 80 left) nothing is unconfirmed", tw(UT3, "YYY").weight === 30 && UT3.rows.every(function (r) { return !has(r, "unconfirmed"); }) && UT3.totals.cashPct === 50, UT3.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));

console.log("== the 0.1% cash gate ==");
function wl(capX) { return [{ ticker: "XXX", grade: "A", cap: capX }, { ticker: "YYY", grade: "B", cap: 8 }]; }
var G1 = ST.scan({ series: { XXX: up(1), YYY: up(2) }, holdings: ["XXX"], capital: 10000, now: NOW, watchlist: wl(99.9) });
t("remaining cash exactly 0.1% → no entry (must be more than 0.1%): the stock that passes is WAIT", G1.rows.filter(function (r) { return r.ticker === "YYY"; })[0].action === "WAIT" && G1.totals.cashPct === 0.1, G1.totals);
var G2 = ST.scan({ series: { XXX: up(1), YYY: up(2) }, holdings: ["XXX"], capital: 10000, now: NOW, watchlist: wl(99.8) });
t("remaining cash 0.2% → the entry gets 0.2%", G2.rows.filter(function (r) { return r.ticker === "YYY"; })[0].action === "BUY" && G2.rows.filter(function (r) { return r.ticker === "YYY"; })[0].weight === 0.2 && G2.totals.cashPct === 0, G2.totals);

console.log("== data problems never invent a signal ==");
var D = ST.scan({ series: world(function (tk) { return tk === "SPCX" ? SHORT_UP() : tk === "CBRS" ? undefined : tk === "NVDA" ? bars(chain(100, [[288, 1]]), "2026-12-10") : tk === "HOOD" ? [] : DOWN(); }), holdings: [], capital: 10000, now: NOW });
t("SPCX with 128 bars (no SMA 200), rising → WATCH, not BUY · note no-sma200 · bars 128", row(D, "SPCX").action === "WATCH" && row(D, "SPCX").qualifies === false && has(row(D, "SPCX"), "no-sma200") && row(D, "SPCX").bars === 128 && row(D, "SPCX").sma200 === null && row(D, "SPCX").vsSma200Pct === null, row(D, "SPCX"));
t("CBRS with no series / HOOD with an empty one → WATCH · note no-data · no numbers", ["CBRS", "HOOD"].every(function (tk) { var r = row(D, tk); return r.action === "WATCH" && has(r, "no-data") && r.close === null && r.ema12 === null && r.weight === 0; }), row(D, "CBRS"));
t("a condition that cannot be computed is null, never false: SPCX (128 bars) → EMA true · SMA 200 null · ROC true · CBRS (no data) → all null",
  row(D, "SPCX").checks.ema === true && row(D, "SPCX").checks.sma === null && row(D, "SPCX").checks.roc === true && row(D, "CBRS").checks.ema === null && row(D, "CBRS").checks.sma === null && row(D, "CBRS").checks.roc === null, [row(D, "SPCX").checks, row(D, "CBRS").checks]);
t("NVDA last traded 2026-12-10 while the rest closed 2026-12-14 → judged on its own latest close · note stale · asOf stays 2026-12-14",
  D.asOf === "2026-12-14" && row(D, "NVDA").date === "2026-12-10" && has(row(D, "NVDA"), "stale") && row(D, "NVDA").action === "BUY" && row(D, "NVDA").close === 388, row(D, "NVDA"));
var DH = ST.scan({ series: world(function (tk) { return tk === "SPCX" ? SHORT_UP() : tk === "PLTR" ? SHORT_DOWN() : tk === "CBRS" ? undefined : DOWN(); }), holdings: ["SPCX", "PLTR", "CBRS"], capital: 10000, now: NOW });
t("held, no SMA 200 yet → not judged at all (the user, 2026-12-16): EMA bull (SPCX) and EMA bear (PLTR) alike stay HOLD at what they weigh, note unjudged — no REDUCE on the EMA rule alone, no SELL",
  row(DH, "SPCX").action === "HOLD" && has(row(DH, "SPCX"), "unjudged") && has(row(DH, "SPCX"), "no-sma200") && row(DH, "SPCX").weight === 15 && row(DH, "PLTR").emaBull === false && row(DH, "PLTR").action === "HOLD" && row(DH, "PLTR").weight === 15 && has(row(DH, "PLTR"), "unjudged") &&
  !has(row(DH, "PLTR"), "reduced") && row(DH, "PLTR").deltaWeight === 0 && DH.totals.counts.SELL === 0 && DH.totals.counts.REDUCE === 0, [row(DH, "SPCX"), row(DH, "PLTR")]);
t("held, no data at all → HOLD with notes no-data + unjudged, keeps its 5% (a failed fetch never sells and never frees its cash) · cash = 100 − 15 − 15 − 5", row(DH, "CBRS").action === "HOLD" && has(row(DH, "CBRS"), "no-data") && has(row(DH, "CBRS"), "unjudged") && row(DH, "CBRS").weight === 5 && DH.totals.cashPct === 65 && DH.totals.keptPct === 35, DH.totals);
t("unjudged is only ever said of a HELD stock that could not be judged: never of a stock that is not held (SPCX with 128 bars, CBRS with no data), never of one with all its signals (H)",
  D.rows.every(function (r) { return !has(r, "unjudged"); }) && H.rows.every(function (r) { return !has(r, "unjudged"); }) && Q1.rows.every(function (r) { return !has(r, "unjudged"); }));
var DH2 = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? SHORT_DOWN() : DOWN(); }), holdings: ["PLTR"], weights: { PLTR: 30 }, capital: 10000, now: NOW });
t("…the weight it keeps is the one entered (30%, twice its cap) — nothing is shed", row(DH2, "PLTR").action === "HOLD" && row(DH2, "PLTR").weight === 30 && DH2.totals.investedPct === 30 && DH2.totals.cashPct === 70, DH2.totals);
var D0 = ST.scan({ series: {}, holdings: [], capital: 10000, now: NOW });
t("nothing loaded → asOf null · 19 WATCH no-data · 100% cash", D0.asOf === null && D0.rows.length === 19 && D0.rows.every(function (r) { return r.action === "WATCH" && has(r, "no-data"); }) && D0.totals.cashPct === 100);

console.log("== the weight really held ==");
// PLTR held and healthy, but with ROC 63 below 0 — a HOLD that is not topped up, so it weighs exactly what was entered ·
// everything else qualifies → what PLTR weighs decides how much cash is left for entries
function heldPltr(w) { return ST.scan({ series: world(function (tk) { return tk === "PLTR" ? BULL_ROC_NEG() : up(STEP[tk]); }), holdings: ["PLTR"], weights: w, capital: 10000, now: NOW }); }
var W0 = heldPltr(undefined);
t("no weight entered → a HOLD counts its grade cap (PLTR 15%) · heldWeight null · cash for entries 85%", row(W0, "PLTR").action === "HOLD" && row(W0, "PLTR").weight === 15 && row(W0, "PLTR").heldWeight === null && W0.totals.investedPct === 100, row(W0, "PLTR"));
var W1 = heldPltr({ PLTR: 8 });
// 92% for entries: SPCX, META, SHOP 45 → 47 left → 5 B × 8 = 40 → the 6th B (AVGO) gets the last 7
t("PLTR really held at 8% → HOLD weighs 8% (not the 15% cap) · 92% goes to entries: 3 A × 15 + 5 B × 8 + AVGO the last 7",
  row(W1, "PLTR").weight === 8 && row(W1, "PLTR").heldWeight === 8 && row(W1, "PLTR").allocation === 800 && row(W1, "AVGO").action === "BUY" && row(W1, "AVGO").weight === 7 && W1.totals.investedPct === 100 && W1.totals.counts.BUY === 9,
  W1.rows.filter(function (r) { return r.weight > 0; }).map(function (r) { return r.ticker + ":" + r.weight; }));
t("…with the cap assumed (15%) AVGO would get nothing — the entered weight is what frees that 7%", row(W0, "AVGO").action === "WAIT" && row(W0, "AVGO").weight === 0);
var W2 = heldPltr({ PLTR: 22 });
t("held above its cap (22% against 15%) → HOLD keeps 22% as entered — never trimmed to the cap · 78% left", row(W2, "PLTR").action === "HOLD" && row(W2, "PLTR").weight === 22 && row(W2, "PLTR").cap === 15 && row(W2, "TSLA").weight === 8 && row(W2, "AMD").weight === 1 && W2.totals.investedPct === 100, W2.rows.filter(function (r) { return r.weight > 0; }).map(function (r) { return r.ticker + ":" + r.weight; }));
t("weights may be text or fractions: \"12.5\" → 12.5% · $1,250", row(heldPltr({ PLTR: "12.5" }), "PLTR").weight === 12.5 && row(heldPltr({ PLTR: "12.5" }), "PLTR").allocation === 1250);
["abc", 0, -5, 150, null, NaN, ""].forEach(function (bad) {
  var r = row(heldPltr({ PLTR: bad }), "PLTR");
  t("weight " + JSON.stringify(bad) + " is not a weight → the cap (15%) is used · heldWeight null", r.action === "HOLD" && r.weight === 15 && r.heldWeight === null, r);
});
t("exactly 100 is a weight (one stock is the whole portfolio) → nothing left to enter", (function () { var r = heldPltr({ PLTR: 100 }); return row(r, "PLTR").weight === 100 && r.totals.cashPct === 0 && r.totals.overPct === 0 && r.totals.counts.BUY === 0; })());
t("the weights map is matched like the holdings: \" pltr \" → PLTR", row(heldPltr({ " pltr ": 9 }), "PLTR").weight === 9);
var W3 = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: ["PLTR"], weights: { PLTR: 8, SHOP: 3 }, capital: 10000, now: NOW });
t("a weight for a stock that is NOT held is ignored: SHOP enters at its cap (15%), heldWeight null", row(W3, "SHOP").action === "BUY" && row(W3, "SHOP").weight === 15 && row(W3, "SHOP").heldWeight === null && row(W3, "SHOP").held === false);
// META held at 30% and below SMA 200 → SELL: its 30% is cash again in the same scan
var W4 = ST.scan({ series: world(function (tk) { return tk === "META" ? DOWN() : tk === "SHOP" || tk === "LLY" ? up(1) : DOWN(); }), holdings: ["META"], weights: { META: 30 }, capital: 10000, now: NOW });
t("a SELL frees what it weighed: META held 30% → target 0% · heldWeight and currentWeight stay 30 for the page · SHOP 15 + LLY 8 → cash 77%",
  row(W4, "META").action === "SELL" && row(W4, "META").weight === 0 && row(W4, "META").heldWeight === 30 && row(W4, "META").currentWeight === 30 && W4.totals.investedPct === 23 && W4.totals.cashPct === 77, W4.totals);
// …and with only its EMA rule broken → REDUCE: what it sheds (30 − 7.5) is cash again in the same scan
var W4R = ST.scan({ series: world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : tk === "SHOP" || tk === "LLY" ? up(1) : DOWN(); }), holdings: ["META"], weights: { META: 30 }, capital: 10000, now: NOW });
t("a REDUCE frees what it sheds: META held 30% → target 7.5% · SHOP 15 + LLY 8 → invested 30.5% · cash 69.5%",
  row(W4R, "META").action === "REDUCE" && row(W4R, "META").weight === 7.5 && row(W4R, "SHOP").weight === 15 && row(W4R, "LLY").weight === 8 && W4R.totals.investedPct === 30.5 && W4R.totals.cashPct === 69.5, W4R.totals);
var W5 = ST.scan({ series: world(function (tk) { return tk === "CBRS" ? undefined : DOWN(); }), holdings: ["CBRS"], weights: { CBRS: 2.5 }, capital: 10000, now: NOW });
t("held, no data, weight entered → HOLD keeps the entered 2.5% (a failed fetch frees nothing)", row(W5, "CBRS").action === "HOLD" && row(W5, "CBRS").weight === 2.5 && W5.totals.cashPct === 97.5, W5.totals);

console.log("== holdings adding up to more than 100% ==");
var O = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: ALL, capital: 10000, now: NOW });
t("all 19 held, no weights entered → every one HOLD at its cap (4 × 15 + 9 × 8 + 6 × 5 = 162%) — nobody is silently cut to make 100",
  O.totals.counts.HOLD === 19 && O.totals.counts.SELL === 0 && O.rows.every(function (r) { return r.weight === r.cap && r.notes.indexOf("no-cash") < 0; }) && O.totals.investedPct === 162, O.totals);
t("…the totals say so: 62% over · cash 0% (never negative) · invested $16,200 of $10,000", O.totals.overPct === 62 && O.totals.cashPct === 0 && O.totals.cashValue === 0 && O.totals.investedValue === 16200, O.totals);
var O2 = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: ["PLTR", "META"], weights: { PLTR: 70, META: 50 }, capital: 10000, now: NOW });
t("entered weights 70% + 50% → 20% over · no entry: every other stock is WAIT (passes, no cash)", O2.totals.overPct === 20 && O2.totals.investedPct === 120 && O2.totals.counts.BUY === 0 && O2.totals.counts.WAIT === 17 && row(O2, "PLTR").weight === 70, O2.totals);

// ten held with no weight entered: 4 × 15 + 6 × 8 = 108% — and exits among them
var TEN = ["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML"];
function ten(bear) { return ST.scan({ series: world(function (tk) { return bear.indexOf(tk) >= 0 ? EMA_BEAR_ABOVE() : up(STEP[tk]); }), holdings: TEN, capital: 10000, now: NOW }); }
var O3 = ten([]), O4 = ten(["SPCX"]), O5 = ten(["SPCX", "PLTR"]);
t("totals.heldPct = what the held stocks weigh now · keptPct = what stays after SELL / REDUCE — no exit: both 108% · 8% over", O3.totals.heldPct === 108 && O3.totals.keptPct === 108 && O3.totals.overPct === 8, O3.totals);
t("one REDUCE among them (SPCX 15 → 7.5): still 108% held · 100.5% kept · 0.5% over → nothing bought", O4.totals.heldPct === 108 && O4.totals.keptPct === 100.5 && O4.totals.overPct === 0.5 && O4.totals.counts.BUY === 0 && O4.totals.cashPct === 0, O4.totals);
t("two REDUCEs (SPCX, PLTR): still 108% held · 93% kept · not over → the 7% they free goes to the queue (TSLA, the strongest B that is not held, gets 7% of its 8%)",
  O5.totals.heldPct === 108 && O5.totals.keptPct === 93 && O5.totals.overPct === 0 && O5.totals.investedPct === 100 && row(O5, "TSLA").action === "BUY" && row(O5, "TSLA").weight === 7 && has(row(O5, "TSLA"), "partial"), O5.totals);
var O6 = ST.scan({ series: world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : up(STEP[tk]); }), holdings: ["META", "PLTR", "SHOP"], weights: { META: 70, PLTR: 50, SHOP: 50 }, capital: 10000, now: NOW });
t("entered 70% (REDUCE) + 50% + 50%: 170% held · 107.5% kept · 7.5% over", O6.totals.heldPct === 170 && O6.totals.keptPct === 107.5 && O6.totals.overPct === 7.5 && O6.totals.cashPct === 0, O6.totals);
t("a SELL counts in heldPct, not in keptPct (META held 30%, sold: 30% held · 0% kept) · nothing held: both 0", W4.totals.heldPct === 30 && W4.totals.keptPct === 0 && S1.totals.heldPct === 0 && S1.totals.keptPct === 0, [W4.totals, S1.totals]);
t("top-ups and entries are not in keptPct (Q5: META 15 → 7.5 kept, PLTR 7.5 kept, +7.5 topped up → 22.5% held · 15% kept · 22.5% invested)", Q5.totals.heldPct === 22.5 && Q5.totals.keptPct === 15 && Q5.totals.investedPct === 22.5, Q5.totals);

console.log("== weight held outside the watchlist (read from AI Portfolio Manager) ==");
function withOutside(o, h, w) { return ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: h || [], weights: w, capital: 10000, now: NOW, outside: o }); }
// 30% sits in stocks the watchlist does not have: 70 left → PLTR, SHOP, META, SPCX 60 → LLY 8 → MSFT the last 2
var X1 = withOutside(30);
t("outside 30% is not cash: 70% to hand out → 4 A × 15% · LLY 8% · MSFT the last 2% (partial) · invested 70% · cash 0% · totals.outsidePct 30",
  X1.totals.outsidePct === 30 && X1.totals.investedPct === 70 && X1.totals.cashPct === 0 && X1.totals.overPct === 0 && row(X1, "LLY").weight === 8 && row(X1, "MSFT").weight === 2 && has(row(X1, "MSFT"), "partial") && row(X1, "ASML").action === "WAIT" && X1.totals.counts.BUY === 6, X1.totals);
t("…it is no stock of the model: heldPct / keptPct stay 0, the money figures are the watchlist's ($7,000 invested · $0 cash)", X1.totals.heldPct === 0 && X1.totals.keptPct === 0 && X1.totals.investedValue === 7000 && X1.totals.cashValue === 0, X1.totals);
var X2 = ST.scan({ series: world(function (tk) { return tk === "META" ? up(1) : DOWN(); }), holdings: [], capital: 10000, now: NOW, outside: 30 });
t("with little to buy: META 15% · outside 30% · cash 55% — the three add up to 100", X2.totals.investedPct === 15 && X2.totals.outsidePct === 30 && X2.totals.cashPct === 55 && X2.totals.cashValue === 5500, X2.totals);
var X3 = withOutside(30, ["PLTR"], { PLTR: 80 });
t("outside 30% + PLTR held at 80% = 110% → 10% over · nothing bought, nothing topped up", X3.totals.overPct === 10 && X3.totals.heldPct === 80 && X3.totals.outsidePct === 30 && X3.totals.cashPct === 0 && X3.totals.counts.BUY === 0, X3.totals);
var X4 = withOutside(99.9), X5 = withOutside(99.8);
t("the 0.1% cash gate counts it: outside 99.9% → no entry (cash 0.1%) · outside 99.8% → PLTR gets 0.2%", X4.totals.counts.BUY === 0 && X4.totals.cashPct === 0.1 && row(X5, "PLTR").action === "BUY" && row(X5, "PLTR").weight === 0.2 && X5.totals.cashPct === 0, [X4.totals, X5.totals]);
console.log("== weights that add up to exactly 100% (AI Portfolio Manager's fractions do not round evenly) ==");
// six stocks worth the same and nothing else: 16.666…% each. Rounded one by one that is 6 × 16.67 = 100.02% — "over 100%"
var SIX = ["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY"], sixW = {};
SIX.forEach(function (tk) { sixW[tk] = 100 / 6; });
var E6 = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: SIX, weights: sixW, capital: 10000, now: NOW });
t("six held stocks of 16.666…% each are exactly 100% together: heldPct 100 · nothing over · cash 0 · invested 100 — not 100.02%",
  E6.totals.heldPct === 100 && E6.totals.overPct === 0 && E6.totals.cashPct === 0 && E6.totals.investedPct === 100 && E6.totals.keptPct === 100, E6.totals);
t("…each row still shows its own weight to the nearest 0.01 (16.67 or 16.66), and the rows add up to the total (10,000 basis points)",
  SIX.every(function (tk) { var w = row(E6, tk).currentWeight; return (w === 16.67 || w === 16.66) && row(E6, tk).weight === w; }) && SIX.reduce(function (s, tk) { return s + Math.round(row(E6, tk).currentWeight * 100); }, 0) === 10000,
  SIX.map(function (tk) { return row(E6, tk).currentWeight; }));
// three of them in the watchlist, the other half outside it: 3 × 16.666…% + 50%
var E3 = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: ["PLTR", "META", "SHOP"], weights: { PLTR: 100 / 6, META: 100 / 6, SHOP: 100 / 6 }, outside: 100 / 6 * 3, capital: 10000, now: NOW });
t("three at 16.666…% + 50% outside the watchlist: held 50 · outside 50 · nothing over (not 100.01%)", E3.totals.heldPct === 50 && E3.totals.outsidePct === 50 && E3.totals.overPct === 0 && E3.totals.cashPct === 0, E3.totals);
var E7 = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: SIX, weights: { SPCX: 100 / 7, PLTR: 100 / 7, META: 100 / 7, SHOP: 100 / 7, AMZN: 100 / 7, LLY: 100 / 7 }, outside: 100 / 7, capital: 10000, now: NOW });
t("six at 14.2857…% + the same outside (7 equal parts): held 85.71 · outside 14.29 or held 85.72 · outside 14.28 — 100 together, nothing over, no cash invented",
  Math.round((E7.totals.heldPct + E7.totals.outsidePct) * 100) === 10000 && E7.totals.overPct === 0 && E7.totals.cashPct === 0 && Math.abs(E7.totals.outsidePct - 100 / 7) < 0.01, E7.totals);
var EO = ST.scan({ series: { XXX: up(1), YYY: up(2) }, holdings: ["XXX", "YYY"], weights: { XXX: 50.01, YYY: 50.01 }, capital: 10000, now: NOW, watchlist: TWO });
t("…weights that really are over 100% still say so: 50.01% + 50.01% → held 100.02 · 0.02 over", EO.totals.heldPct === 100.02 && EO.totals.overPct === 0.02 && tw(EO, "XXX").currentWeight === 50.01, EO.totals);
var E33 = ST.scan({ series: world(function (tk) { return up(STEP[tk]); }), holdings: ["PLTR", "META", "SHOP"], weights: { PLTR: 33.336, META: 33.336, SHOP: 33.328 }, capital: 10000, now: NOW });
t("…the hundredths left over go where the fraction cut off is largest: 33.336 · 33.336 · 33.328 (100 together) → 33.34 · 33.33 · 33.33 — never 33.34 · 33.34 · 33.32",
  E33.totals.heldPct === 100 && row(E33, "SHOP").currentWeight === 33.33 && [row(E33, "PLTR").currentWeight, row(E33, "META").currentWeight].sort().join() === "33.33,33.34", [row(E33, "PLTR").currentWeight, row(E33, "META").currentWeight, row(E33, "SHOP").currentWeight]);
t("…binary fractions lose nothing: 1.15% + 2.3% (114.999… and 229.999… basis points in floating point) are 1.15 and 2.3 — 3.45 together",
  (function () { var r = ST.scan({ series: { XXX: up(1), YYY: up(2) }, holdings: ["XXX", "YYY"], weights: { XXX: 1.15, YYY: 2.3 }, capital: 10000, now: NOW, watchlist: TWO }); return tw(r, "XXX").currentWeight === 1.15 && tw(r, "YYY").currentWeight === 2.3 && r.totals.heldPct === 3.45; })());
t("…and a weight on its own is rounded as before (12.346 → 12.35 · 7.504 → 7.5)", heldPl(12.346).totals.heldPct === 12.35 && heldPl(7.504).totals.heldPct === 7.5, [heldPl(12.346).totals.heldPct, heldPl(7.504).totals.heldPct]);
["abc", -5, null, NaN, undefined, ""].forEach(function (bad) {
  var r = withOutside(bad);
  t("outside " + (bad === undefined ? "not given" : JSON.stringify(bad)) + " → nothing outside (0%) · all of the 100% is handed out", r.totals.outsidePct === 0 && r.totals.investedPct === 100 && r.totals.counts.BUY === 9, r.totals);
});
t("outside given as text \"12.5\" works", withOutside("12.5").totals.outsidePct === 12.5 && withOutside("12.5").totals.investedPct === 87.5);
// PLTR (A) did not load · outside 40%: as scanned SPCX, META, SHOP 45 → LLY 8 → MSFT the last 7 · had PLTR loaded: 4 A = 60 → B nothing
var X6 = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? undefined : up(STEP[tk]); }), holdings: [], capital: 10000, now: NOW, outside: 40 });
t("the what-if starts from the cash left after it too: outside 40%, PLTR missing → LLY (8%) and MSFT (7%) are unconfirmed",
  row(X6, "LLY").weight === 8 && row(X6, "MSFT").weight === 7 && JSON.stringify(X6.rows.filter(function (r) { return has(r, "unconfirmed"); }).map(function (r) { return r.ticker; }).sort()) === JSON.stringify(["LLY", "MSFT"]), X6.rows.filter(function (r) { return r.action === "BUY"; }).map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));

console.log("== grades, their order and their caps are the watchlist's ==");
// the user's own list: a new top grade S (cap 20) holding PLTR · A capped at 10 · C listed BEFORE B
var MY = [{ ticker: "PLTR", grade: "S", cap: 20 }, { ticker: "META", grade: "A", cap: 10 }, { ticker: "SHOP", grade: "A", cap: 10 },
  { ticker: "NVDA", grade: "C", cap: 30 }, { ticker: "HOOD", grade: "C", cap: 30 }, { ticker: "LLY", grade: "B", cap: 25 }, { ticker: "MSFT", grade: "B", cap: 25 }];
// momentum on purpose the other way round: PLTR (S) the weakest, the B stocks the strongest
var MYSTEP = { PLTR: 0.3, META: 0.5, SHOP: 0.6, NVDA: 1, HOOD: 1.1, LLY: 3, MSFT: 3.1 };
var G = ST.scan({ series: world(function (tk) { return MYSTEP[tk] ? up(MYSTEP[tk]) : undefined; }), holdings: [], capital: 10000, now: NOW, watchlist: MY });
function g(tk) { return G.rows.filter(function (r) { return r.ticker === tk; })[0]; }
// S: PLTR 20 → A: SHOP 10, META 10 → C (listed before B): HOOD 30, NVDA 30 → B gets nothing
t("only the listed stocks are scanned (7 rows) · a grade named S works like any other", G.rows.length === 7 && g("PLTR").grade === "S" && g("PLTR").action === "BUY" && g("PLTR").weight === 20, G.rows.map(function (r) { return r.ticker + ":" + r.action + ":" + r.weight; }));
t("the cap is the watchlist's: Grade A at 10% (not the default 15)", g("META").weight === 10 && g("SHOP").weight === 10 && g("META").cap === 10);
t("grade order = the order the grades appear in the watchlist: S → A → C → B — C (30% each) takes the last 60%, the stronger B stocks are WAIT",
  g("HOOD").weight === 30 && g("NVDA").weight === 30 && g("LLY").action === "WAIT" && g("MSFT").action === "WAIT" && G.totals.investedPct === 100, G.rows.map(function (r) { return r.ticker + ":" + r.action + ":" + r.weight; }));
t("…rows inside one action follow that same order (BUY: PLTR, SHOP, META, HOOD, NVDA)", JSON.stringify(G.rows.filter(function (r) { return r.action === "BUY"; }).map(function (r) { return r.ticker; })) === JSON.stringify(["PLTR", "SHOP", "META", "HOOD", "NVDA"]));
var G2 = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? undefined : MYSTEP[tk] ? up(MYSTEP[tk]) : undefined; }), holdings: [], capital: 10000, now: NOW, watchlist: MY });
// as scanned: A 20 + C 60 + MSFT (the stronger B) the last 20 = 100 · had PLTR (S, 20) loaded: S 20 + A 20 + C 60 = 100 → MSFT gets nothing
t("the \"what if it had loaded\" check uses that order too: PLTR (Grade S) missing → MSFT, the last one in, is unconfirmed",
  G2.rows.filter(function (r) { return r.ticker === "MSFT"; })[0].weight === 20 && has(G2.rows.filter(function (r) { return r.ticker === "MSFT"; })[0], "unconfirmed") &&
  JSON.stringify(G2.rows.filter(function (r) { return has(r, "unconfirmed"); }).map(function (r) { return r.ticker; })) === JSON.stringify(["MSFT"]), G2.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
// a grade ranks where its FIRST stock sits, even when its stocks are not listed together — and a name that happens
// to be an object property ("constructor", "toString") is still just a name
t("grades named \"constructor\" and \"toString\", listed interleaved: both \"constructor\" stocks (ZZZ, XXX) come before YYY, the strongest of the three", (function () {
  var r = ST.scan({ series: { XXX: up(1), YYY: up(3), ZZZ: up(2) }, holdings: [], capital: 10000, now: NOW,
    watchlist: [{ ticker: "XXX", grade: "constructor", cap: 40 }, { ticker: "YYY", grade: "toString", cap: 40 }, { ticker: "ZZZ", grade: "constructor", cap: 40 }] });
  var w = {};
  r.rows.forEach(function (x) { w[x.ticker] = x.weight; });
  return w.ZZZ === 40 && w.XXX === 40 && w.YYY === 20 && r.rows[0].ticker === "ZZZ";
})());
t("the default list is still Model 7C's: grades A, B, C with targets 15 / 8 / 5 — each with its OK band (A 10–15 · B 7–10 · C 3–6)",
  JSON.stringify(ST.DEFAULT_GRADES) === JSON.stringify([{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }]), ST.DEFAULT_GRADES);

console.log("== the OK band of a grade (the user, round five: A 10–15% · B 7–10% · C 3–6% \"ถือว่าโอเค\") ==");
// The target (cap) stays 15 / 8 / 5: what a BUY and a top-up aim at, and what REDUCE 50% halves. The band only says
// when a stock that is held needs nothing: inside it = plain HOLD · below it = topped up to the TARGET · above it = HOLD
// with band "above" (never a sell).
t("the default watchlist carries each grade's band", ST.WATCHLIST.every(function (w) { return w.grade === "A" ? w.min === 10 && w.max === 15 : w.grade === "B" ? w.min === 7 && w.max === 10 : w.min === 3 && w.max === 6; }), ST.WATCHLIST.slice(0, 5));
// one held stock, healthy (all three conditions), everything else fails → plenty of cash
function heldOne(tk, w, fn, list) { var res = ST.scan({ series: world(function (x) { return x === tk ? (fn ? fn() : up(1.3)) : DOWN(); }), holdings: [tk], weights: w === undefined ? undefined : (function () { var o = {}; o[tk] = w; return o; })(), capital: 10000, now: NOW, watchlist: list }); return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
[["PLTR", 12], ["PLTR", 10], ["PLTR", 15], ["AMZN", 7], ["AMZN", 9], ["AMZN", 10], ["NVDA", 3], ["NVDA", 6]].forEach(function (c) {
  var r = heldOne(c[0], c[1]);
  t(c[0] + " (Grade " + r.grade + ", band " + r.min + "–" + r.max + "%) held at " + c[1] + "% and meeting all three conditions, with cash to spare → plain HOLD at " + c[1] + "%: no top-up, nothing to trade",
    r.action === "HOLD" && r.qualifies === true && r.weight === c[1] && r.currentWeight === c[1] && r.deltaWeight === 0 && r.band === "in" && !has(r, "topup") && !has(r, "topup-no-cash"), [r.weight, r.band, r.notes]);
});
[["PLTR", 9.99, 15], ["PLTR", 7.5, 15], ["AMZN", 6.99, 8], ["AMZN", 4, 8], ["NVDA", 2.99, 5], ["NVDA", 2.5, 5]].forEach(function (c) {
  var r = heldOne(c[0], c[1]);
  t(c[0] + " held at " + c[1] + "% — below its band's lower bound (" + r.min + "%) — and meeting all three → topped up to the TARGET " + c[2] + "% (not to the bound, not to the top of the band)",
    r.action === "HOLD" && r.weight === c[2] && r.cap === c[2] && has(r, "topup") && r.band === "below" && r.deltaWeight === Math.round((c[2] - c[1]) * 100) / 100, [r.weight, r.band, r.notes]);
});
[["PLTR", 15.01], ["PLTR", 22], ["AMZN", 10.01], ["AMZN", 11], ["NVDA", 6.01], ["NVDA", 9]].forEach(function (c) {
  var r = heldOne(c[0], c[1]);
  t(c[0] + " held at " + c[1] + "% — above its band's upper bound (" + r.max + "%) → HOLD keeps " + c[1] + "%, band \"above\": never a sell, never trimmed", r.action === "HOLD" && r.weight === c[1] && r.deltaWeight === 0 && r.band === "above" && !has(r, "topup"), [r.action, r.weight, r.band]);
});
var BN = heldOne("AMZN", 5, BULL_ROC_NEG);
t("below the band but ROC 63 is not above 0 → HOLD stays where it is (5%), band \"below\", no top-up note of any kind", BN.action === "HOLD" && BN.roc63 < 0 && BN.weight === 5 && BN.band === "below" && !has(BN, "topup") && !has(BN, "topup-no-cash"), [BN.weight, BN.band, BN.notes]);
t("REDUCE 50% is still half the TARGET, whatever the band: AMZN (B, target 8) held at 9% → 4% · PLTR (A) at 12% → 7.5% · NVDA (C) at 6% → 2.5%",
  heldOne("AMZN", 9, EMA_BEAR_ABOVE).action === "REDUCE" && heldOne("AMZN", 9, EMA_BEAR_ABOVE).weight === 4 && heldOne("PLTR", 12, EMA_BEAR_ABOVE).weight === 7.5 && heldOne("NVDA", 6, EMA_BEAR_ABOVE).weight === 2.5);
t("…and the half is below every default band, so a reduced stock that recovers is topped back up: AMZN at 4% → 8% · NVDA at 2.5% → 5%", heldOne("AMZN", 4).weight === 8 && heldOne("NVDA", 2.5).weight === 5 && heldOne("PLTR", 7.5).weight === 15);
t("a SELL is a SELL whatever the band says (PLTR at 12%, inside its band, Close <= SMA 200 → target 0)", heldOne("PLTR", 12, DOWN).action === "SELL" && heldOne("PLTR", 12, DOWN).weight === 0);
t("no weight known → the target is assumed (15%), which sits inside the band: HOLD, band \"in\"", heldOne("PLTR", undefined).weight === 15 && heldOne("PLTR", undefined).band === "in" && heldOne("PLTR", undefined).heldWeight === null);
t("a held stock that is not judged (no SMA 200 yet) still says where it stands against the band — and is never topped up", heldOne("PLTR", 5, SHORT_UP).band === "below" && heldOne("PLTR", 5, SHORT_UP).weight === 5 && has(heldOne("PLTR", 5, SHORT_UP), "unjudged") && !has(heldOne("PLTR", 5, SHORT_UP), "topup"));
// S1 = everything qualifies, nothing held: BUYs and WAITs · S3 = only META and NVDA qualify: BUYs and WATCHes
t("a stock that is not held has no band state (null) — a BUY, a WAIT and a WATCH alike · but its row still carries the band's bounds",
  S1.totals.counts.BUY > 0 && S1.totals.counts.WAIT > 0 && S3.totals.counts.WATCH > 0 &&
  S1.rows.concat(S3.rows).every(function (r) { return r.band === null && typeof r.min === "number" && typeof r.max === "number"; }) && row(S1, "LLY").min === 7 && row(S1, "LLY").max === 10, [S1.totals.counts, S3.totals.counts]);
t("a BUY is sized by the target, not by the band: LLY (B, band 7–10) enters at 8% · META (A) at 15% · NVDA (C, band 3–6) at 5%", row(S1, "LLY").weight === 8 && row(S1, "META").weight === 15 && row(S3, "NVDA").weight === 5);
// a watchlist that gives no band: the band is the target itself — exactly what the page did before the bands existed
var NB = [{ ticker: "PLTR", grade: "A", cap: 15 }];
t("no band in the watchlist → the band is the target itself (min = max = cap): 12% of 15% is below → topped up · 15% in · 15.01% above",
  heldOne("PLTR", 12, null, NB).weight === 15 && heldOne("PLTR", 12, null, NB).band === "below" && heldOne("PLTR", 12, null, NB).min === 15 && heldOne("PLTR", 12, null, NB).max === 15 && heldOne("PLTR", 15, null, NB).band === "in" && heldOne("PLTR", 15.01, null, NB).band === "above");
function withBand(min, max) { return heldOne("PLTR", 12, null, [{ ticker: "PLTR", grade: "A", cap: 15, min: min, max: max }]); }
t("the watchlist's own band is used: 12% in a 12–20 band → HOLD (in) · in a 12.01–20 band → topped up to 15 · held 12% against 5–11.99… the band must contain the target, so max 11.99 counts as 15",
  withBand(12, 20).band === "in" && withBand(12, 20).weight === 12 && withBand(12.01, 20).weight === 15 && withBand(5, 11.99).band === "in" && withBand(5, 11.99).max === 15);
[[0, 15], [-3, 15], ["abc", 15], [null, 15], [16, 15], [NaN, 15]].forEach(function (c) {
  var r = withBand(c[0], 20);
  t("a lower bound of " + JSON.stringify(c[0]) + " is not one (it must be above 0 and no more than the target) → the target is the bound: min " + c[1] + " · 12% is below it → topped up", r.min === c[1] && r.band === "below" && r.weight === 15, [r.min, r.band, r.weight]);
});
[[14, 15], [0, 15], ["x", 15], [null, 15], [101, 15], [NaN, 15]].forEach(function (c) {
  var r = heldOne("PLTR", 18, null, [{ ticker: "PLTR", grade: "A", cap: 15, min: 10, max: c[0] }]);
  t("an upper bound of " + JSON.stringify(c[0]) + " is not one (no less than the target, no more than 100) → the target is the bound: max " + c[1] + " · 18% is above it", r.max === c[1] && r.band === "above" && r.weight === 18, [r.max, r.band]);
});
t("bounds may be text (\"10\" / \"20\") and may equal the target", withBand("10", "20").min === 10 && withBand("10", "20").max === 20 && heldOne("PLTR", 15, null, [{ ticker: "PLTR", grade: "A", cap: 15, min: 15, max: 100 }]).band === "in");
// the cash a top-up could have taken: only a stock BELOW its band has any claim — one inside the band asks for nothing
var BAND2 = [{ ticker: "XXX", grade: "A", cap: 60, min: 40, max: 60 }, { ticker: "YYY", grade: "A", cap: 60, min: 40, max: 60 }];
var UB1 = ST.scan({ series: { YYY: up(1) }, holdings: ["XXX"], weights: { XXX: 50 }, capital: 10000, now: NOW, watchlist: BAND2 });
var UB2 = ST.scan({ series: { YYY: up(1) }, holdings: ["XXX"], weights: { XXX: 30 }, capital: 10000, now: NOW, watchlist: BAND2 });
t("a held stock with no data INSIDE its band (50% of 40–60) would ask for nothing: YYY's BUY of 50% stands, not unconfirmed", tw(UB1, "YYY").action === "BUY" && tw(UB1, "YYY").weight === 50 && !has(tw(UB1, "YYY"), "unconfirmed"), UB1.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
t("…BELOW its band (30%) it could have asked for 30 more first: YYY's BUY of 60% (40% had XXX loaded) is unconfirmed", tw(UB2, "YYY").weight === 60 && has(tw(UB2, "YYY"), "unconfirmed"), UB2.rows.map(function (r) { return r.ticker + ":" + r.weight + ":" + r.notes.join("+"); }));
// held and inside the band is not in the queue at all: the cash goes on to the entries
var QB = allUp(["SPCX"], { SPCX: 12 });
t("a held stock inside its band takes no cash: SPCX stays 12% · the 88% left goes to the entries (PLTR, SHOP, META 15% · 5 B × 8% · AVGO the last 3%)",
  row(QB, "SPCX").weight === 12 && !has(row(QB, "SPCX"), "topup") && ["PLTR", "SHOP", "META"].every(function (tk) { return row(QB, tk).weight === 15; }) && row(QB, "AVGO").action === "BUY" && row(QB, "AVGO").weight === 3 && QB.totals.investedPct === 100, wts(QB));
var QN = allUp(["PLTR", "SPCX"], { PLTR: 80, SPCX: 12 });
t("…and with no cash left it carries no \"waiting for cash\" note either (it asked for none): SPCX 12% plain HOLD beside PLTR at 80% · the 8% left goes to an entry (SHOP)", row(QN, "SPCX").weight === 12 && row(QN, "SPCX").notes.length === 0 && row(QN, "SHOP").action === "BUY" && row(QN, "SHOP").weight === 8 && QN.totals.counts.WAIT === 16, [row(QN, "SPCX"), QN.totals.counts]);
// Where a stock stands against its band is the business of its OWN weight. The weights are rounded together for the
// totals (largest remainder), and that hands the odd basis point to whichever holding was cut the most — judged on it,
// the same 9.996% (10.00%: on the bound, inside) was inside the band alone and below it, with a top-up order, beside
// an unrelated holding.
function pair(wP, wS) { return ST.scan({ series: world(function (tk) { return tk === "PLTR" || tk === "SHOP" ? up(STEP[tk]) : DOWN(); }), holdings: ["PLTR", "SHOP"], weights: { PLTR: wP, SHOP: wS }, capital: 10000, now: NOW }); }
t("PLTR at 9.996% (10.00% to the basis point — on the lower bound, so inside 10–15) is inside the band on its own…", heldOne("PLTR", 9.996).band === "in" && !has(heldOne("PLTR", 9.996), "topup"), heldOne("PLTR", 9.996));
t("…and just the same beside SHOP at 20.007%, whose larger cut-off takes the odd basis point: still inside, no top-up, nothing to trade",
  row(pair(9.996, 20.007), "PLTR").band === "in" && !has(row(pair(9.996, 20.007), "PLTR"), "topup") && row(pair(9.996, 20.007), "PLTR").deltaWeight === 0 && row(pair(9.996, 20.007), "PLTR").weight === row(pair(9.996, 20.007), "PLTR").currentWeight,
  [row(pair(9.996, 20.007), "PLTR").band, row(pair(9.996, 20.007), "PLTR").currentWeight, row(pair(9.996, 20.007), "PLTR").weight, row(pair(9.996, 20.007), "PLTR").notes]);
t("…and beside 20.007% held OUTSIDE the watchlist: still inside, no top-up", (function () {
  var r = row(ST.scan({ series: world(function (tk) { return tk === "PLTR" ? up(1.3) : DOWN(); }), holdings: ["PLTR"], weights: { PLTR: 9.996 }, outside: 20.007, capital: 10000, now: NOW }), "PLTR");
  return r.band === "in" && !has(r, "topup") && r.deltaWeight === 0;
})());
t("the upper bound the same way: PLTR at 15.004% (15.00%) beside SHOP at 20.003% — the odd basis point lands on PLTR, and it is still inside its band (not \"above\")",
  row(pair(15.004, 20.003), "PLTR").band === "in" && heldOne("PLTR", 15.004).band === "in", [row(pair(15.004, 20.003), "PLTR").band, row(pair(15.004, 20.003), "PLTR").currentWeight]);
t("and the other way round: 9.994% (9.99%) is BELOW the band alone and beside SHOP at 20.003% alike — the odd basis point does not lift it into the band: topped up to 15%",
  heldOne("PLTR", 9.994).band === "below" && row(pair(9.994, 20.003), "PLTR").band === "below" && has(row(pair(9.994, 20.003), "PLTR"), "topup") && row(pair(9.994, 20.003), "PLTR").weight === 15,
  [row(pair(9.994, 20.003), "PLTR").band, row(pair(9.994, 20.003), "PLTR").currentWeight, row(pair(9.994, 20.003), "PLTR").weight]);
// no weight handed in = counted at the target, which is inside the band by definition — also when the target has a
// fraction of a basis point (12.345) and the rounding beside another holding cuts it down to 12.34
t("a held stock with no weight entered is never topped up, even at a target of 12.345% beside a holding of 20.006%: inside its band, nothing to trade", (function () {
  var r = ST.scan({ series: { XXX: up(1), YYY: up(2) }, holdings: ["XXX", "YYY"], weights: { YYY: 20.006 }, capital: 10000, now: NOW,
    watchlist: [{ ticker: "XXX", grade: "A", cap: 12.345 }, { ticker: "YYY", grade: "B", cap: 60, min: 10, max: 60 }] });
  var x = tw(r, "XXX");
  return x.heldWeight === null && x.band === "in" && !has(x, "topup") && x.deltaWeight === 0;
})());

console.log("== money: allocation and estimated shares ==");
t("capital 10,000: META 15% = 1,500 · shares = 1,500 ÷ close, 2 decimals (no rate given = capital and prices in the same currency)", row(S3, "META").allocation === 1500 && row(S3, "META").shares === Math.round(1500 / 388 * 100) / 100, row(S3, "META"));
t("totals: invested 2,000 + cash 8,000 = capital", S3.totals.investedValue === 2000 && S3.totals.cashValue === 8000 && S3.totals.capital === 10000);
// the user, round five: "เปลี่ยนเป็นเงินบาท" — the capital is baht, the closes are dollars: fx = baht per dollar
function thb(fx, cap) { return ST.scan({ series: world(function (tk) { return tk === "META" ? up(1) : DOWN(); }), holdings: [], capital: cap == null ? 1000000 : cap, fx: fx, now: NOW }); }
t("capital ฿1,000,000 at 34 baht per dollar: META 15% = ฿150,000 (the money is in the capital's currency) · shares = 150,000 ÷ (388 × 34) = 11.37",
  row(thb(34), "META").allocation === 150000 && row(thb(34), "META").shares === Math.round(150000 / (388 * 34) * 100) / 100 && row(thb(34), "META").shares === 11.37 && thb(34).totals.investedValue === 150000 && thb(34).totals.cashValue === 850000, row(thb(34), "META"));
t("…the amount to trade follows the same rate: a BUY's deltaShares = its shares · deltaAllocation = its allocation", row(thb(34), "META").deltaShares === 11.37 && row(thb(34), "META").deltaAllocation === 150000);
t("the rate may be text (\"34.5\")", row(thb("34.5"), "META").shares === Math.round(150000 / (388 * 34.5) * 100) / 100);
[null, 0, -34, "abc", NaN, ""].forEach(function (bad) {
  var r = row(thb(bad), "META");
  t("a rate of " + JSON.stringify(bad) + " is not a rate → the money is still there (฿150,000), the share counts are not (null) — never a count at a made-up rate", r.allocation === 150000 && r.shares === null && r.deltaAllocation === 150000 && r.deltaShares === null, [r.allocation, r.shares, r.deltaShares]);
});
t("a REDUCE at a rate: META 15% → 7.5% of ฿1,000,000 at 34 → −฿75,000 · −(75,000 ÷ (298 × 34)) shares", (function () {
  var r = row(ST.scan({ series: world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : DOWN(); }), holdings: ["META"], weights: { META: 15 }, capital: 1000000, fx: 34, now: NOW }), "META");
  return r.deltaAllocation === -75000 && r.deltaShares === -(Math.round(75000 / (298 * 34) * 100) / 100) && r.shares === Math.round(75000 / (298 * 34) * 100) / 100;
})());
// a held stock whose price could not be loaded keeps its weight, so it has an amount — but no close to turn it into shares
t("a held stock with no price, at a rate: its weight still has an amount (10% of ฿1,000,000 = ฿100,000) but no share count — never a division by a missing close", (function () {
  var r = row(ST.scan({ series: world(function (tk) { return tk === "META" ? undefined : DOWN(); }), holdings: ["META"], weights: { META: 10 }, capital: 1000000, fx: 34, now: NOW }), "META");
  return r.close === null && r.weight === 10 && r.allocation === 100000 && r.shares === null && r.deltaShares === null;
})());
t("VRT's partial 3% = $300", row(S2, "VRT").allocation === 300);
["abc", 0, -5, null, NaN].forEach(function (c) {
  var r = ST.scan({ series: world(function (tk) { return tk === "META" ? up(1) : DOWN(); }), holdings: [], capital: c, now: NOW });
  t("capital " + JSON.stringify(c) + " → weights still computed · no dollar figures (null), never NaN", row(r, "META").weight === 15 && row(r, "META").allocation === null && row(r, "META").shares === null && r.totals.investedValue === null && r.totals.cashValue === null && r.totals.capital === null);
});
t("capital given as text \"25000\" works", ST.scan({ series: world(function (tk) { return tk === "META" ? up(1) : DOWN(); }), holdings: [], capital: "25000", now: NOW }).totals.investedValue === 3750);

console.log("== input hygiene ==");
var HY = ST.scan({ series: HS, holdings: [" meta ", "META", "ZZZZ", null, "shop"], capital: 10000, now: NOW });
t("holdings: trimmed, upper-cased, de-duplicated, unknown tickers ignored", row(HY, "META").held === true && row(HY, "SHOP").held === true && HY.rows.filter(function (r) { return r.held; }).length === 2 && HY.rows.length === 19);
var frozen = JSON.stringify(HS);
ST.scan({ series: HS, holdings: ["META"], capital: 10000, now: NOW });
var wIn = { META: 9 }, wlIn = JSON.stringify(ST.WATCHLIST);
ST.scan({ series: HS, holdings: ["META"], weights: wIn, capital: 10000, now: NOW });
t("the weights map and the default watchlist are not mutated either", JSON.stringify(wIn) === JSON.stringify({ META: 9 }) && JSON.stringify(ST.WATCHLIST) === wlIn);
t("the input is not mutated · the same input gives the same output", JSON.stringify(HS) === frozen && JSON.stringify(ST.scan({ series: HS, holdings: ["META"], capital: 10000, now: NOW })) === JSON.stringify(ST.scan({ series: HS, holdings: ["META"], capital: 10000, now: NOW })));
t("every row carries the table's fields", S1.rows.every(function (r) { return ["ticker", "grade", "cap", "held", "action", "close", "date", "bars", "ema12", "ema26", "emaBull", "sma200", "vsSma200Pct", "roc63", "roc126", "momentum", "qualifies", "checks", "heldWeight", "currentWeight", "weight", "allocation", "shares", "notes"].every(function (k) { return k in r; }); }));
// how much to trade to get from what is held to the target: + = buy · − = sell (the table's target columns are the whole position)
function sh(usd, r) { return Math.round(Math.abs(usd) / r.close * 100) / 100 * (usd < 0 ? -1 : 1); }
t("every row carries deltaWeight · deltaAllocation · deltaShares", S1.rows.every(function (r) { return "deltaWeight" in r && "deltaAllocation" in r && "deltaShares" in r; }));
t("REDUCE 15% → 7.5% of $10,000: delta −7.5% · −$750 · −($750 ÷ close) shares", row(Q5, "META").deltaWeight === -7.5 && row(Q5, "META").deltaAllocation === -750 && row(Q5, "META").deltaShares === sh(-750, row(Q5, "META")) && row(Q5, "META").deltaShares < 0, row(Q5, "META"));
t("top-up 7.5% → 15%: delta +7.5% · +$750 · $750 ÷ close shares — half of the target's $1,500", row(Q5, "PLTR").deltaWeight === 7.5 && row(Q5, "PLTR").deltaAllocation === 750 && row(Q5, "PLTR").deltaShares === sh(750, row(Q5, "PLTR")) && row(Q5, "PLTR").allocation === 1500, row(Q5, "PLTR"));
t("BUY: the delta is the whole target · WAIT / WATCH: 0", S1.rows.every(function (r) { return r.action === "BUY" ? r.deltaWeight === r.weight && r.deltaAllocation === r.allocation && r.deltaShares === r.shares : r.deltaWeight === 0 && r.deltaAllocation === 0 && r.deltaShares === 0; }), S1.rows.map(function (r) { return r.ticker + ":" + r.deltaWeight; }));
t("SELL: minus everything held (META 30% → −30% · −$3,000) · a plain HOLD and a REDUCE with nothing left to sell: 0",
  row(W4, "META").deltaWeight === -30 && row(W4, "META").deltaAllocation === -3000 && row(W4, "META").deltaShares === sh(-3000, row(W4, "META")) && row(H, "PLTR").deltaWeight === 0 && row(H, "PLTR").deltaAllocation === 0 && row(heldMeta(7.5), "META").deltaWeight === 0, [row(W4, "META").deltaWeight, row(H, "PLTR").deltaWeight]);
t("no capital entered: the weight is still there, the money and the shares are not · no price: no shares",
  (function () { var r = ST.scan({ series: world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : DOWN(); }), holdings: ["META"], now: NOW }); return row(r, "META").deltaWeight === -7.5 && row(r, "META").deltaAllocation === null && row(r, "META").deltaShares === null; })() &&
  row(W5, "CBRS").deltaWeight === 0 && row(W5, "CBRS").deltaShares === null, row(W5, "CBRS"));
t("currentWeight = what the stock is counted as weighing before this scan's signal: 0 for a stock that is not held (a BUY, a WAIT, a WATCH alike)", S1.rows.every(function (r) { return r.currentWeight === 0; }) && row(E, "PLTR").currentWeight === 0);
t("no working field leaks into a row (nothing starting with an underscore)", [S1, H, Q1, UT1].every(function (res) { return res.rows.every(function (r) { return Object.keys(r).every(function (k) { return k.charAt(0) !== "_"; }); }); }));
t("vs SMA 200 % = (close ÷ SMA 200 − 1) × 100", Math.abs(row(S3, "META").vsSma200Pct - (388 / 288.5 - 1) * 100) < 1e-9);

// ---------------------------------------------------------------- round six: when did today's signal begin?
// The user (2026-12-17): "ให้มีการ alert เมื่อครบทุกเงื่อนไข โดยให้เน้นแสดงทันที และค้างไว้ 3 วันแรกที่สัญญาณที่ต้อง action ครบ"
// + answer "3 trading days": the signal day and the next 2 market days (a Friday signal stays through Tuesday's close).
// A row carries the unbroken run of bars, ending at its latest close, on which the condition behind its action held:
//   SELL → Close <= SMA 200 · REDUCE → EMA 12 <= EMA 26 with Close > SMA 200 · meets all three (BUY / WAIT / a qualifying
//   HOLD) → EMA 12 > EMA 26, Close > SMA 200, ROC 63 > 0 · anything else → none (since / runBars null)
console.log("== the run behind each action (round six) ==");
// an independent count, bar by bar, straight from technical-indicators.js
function runRef(series, kind) {
  var cl = ST.cleanSeries(series, NOW), closes = cl.map(function (p) { return p[1]; }), n = closes.length;
  var e12 = TI.calculateEMA(closes, 12), e26 = TI.calculateEMA(closes, 26), s = TI.calculateSMA(closes, 200);
  function ok(i) {
    if (s[i] == null) return false;
    if (kind === "sell") return closes[i] <= s[i];
    if (e12[i] == null || e26[i] == null) return false;
    if (kind === "reduce") return e12[i] <= e26[i] && closes[i] > s[i];
    return i >= 63 && e12[i] > e26[i] && closes[i] > s[i] && closes[i] / closes[i - 63] > 1;
  }
  var k = 0;
  for (var i = n - 1; i >= 0 && ok(i); i--) k++;
  return { bars: k, since: k ? cl[n - k][0] : null };
}
var DROP2 = function () { return bars(chain(100, [[286, 1], [2, -110]])); };     // two closes under SMA 200 at the end → SELL, 2 bars
var JUMP1 = function () { return bars(chain(500, [[286, -1], [1, 150]])); };     // the last close is the first to meet all three → BUY, 1 bar
var JUMP2 = function () { return bars(chain(500, [[285, -1], [1, 150], [1, 1]])); };
var RN = ST.scan({ series: world(function (tk) { return tk === "META" ? DROP2() : tk === "PLTR" ? EMA_BEAR_ABOVE() : tk === "SHOP" ? JUMP1() : tk === "AMZN" ? JUMP2() : tk === "LLY" ? up(1) : tk === "DDOG" ? BULL_ROC_NEG() : DOWN(); }),
  holdings: ["META", "PLTR", "DDOG"], weights: { META: 10, PLTR: 15, DDOG: 8 }, capital: 10000, now: NOW });
t("SELL: the run of closes at or under SMA 200 — 2 bars, since the first of them (the independent count agrees)",
  row(RN, "META").action === "SELL" && row(RN, "META").runBars === 2 && row(RN, "META").since === DROP2()[286].date && JSON.stringify(runRef(DROP2(), "sell")) === JSON.stringify({ bars: 2, since: row(RN, "META").since }), row(RN, "META"));
t("REDUCE: the run of EMA 12 <= EMA 26 above SMA 200 — as the independent count says", row(RN, "PLTR").action === "REDUCE" && row(RN, "PLTR").runBars === runRef(EMA_BEAR_ABOVE(), "reduce").bars && row(RN, "PLTR").since === runRef(EMA_BEAR_ABOVE(), "reduce").since && row(RN, "PLTR").runBars > 3, row(RN, "PLTR"));
t("BUY: the run of bars meeting all three conditions — 1 bar (the last close is the first), since that close", row(RN, "SHOP").action === "BUY" && row(RN, "SHOP").runBars === 1 && row(RN, "SHOP").since === LAST && runRef(JUMP1(), "entry").bars === 1, row(RN, "SHOP"));
t("…2 bars when the bar before met them too", row(RN, "AMZN").action === "BUY" && row(RN, "AMZN").runBars === 2 && row(RN, "AMZN").since === JUMP2()[JUMP2().length - 2].date && runRef(JUMP2(), "entry").bars === 2, row(RN, "AMZN"));
t("…a long run counts every bar (up 288 days: from the first bar where ROC 63 and SMA 200 exist)", row(RN, "LLY").runBars === runRef(up(1), "entry").bars && row(RN, "LLY").runBars > 3, row(RN, "LLY"));
t("a HOLD that does not meet all three (ROC 3M < 0) has no run · a stock failing a condition (WATCH) has none", row(RN, "DDOG").action === "HOLD" && row(RN, "DDOG").runBars === null && row(RN, "DDOG").since === null && row(RN, "HOOD").action === "WATCH" && row(RN, "HOOD").runBars === null, [row(RN, "DDOG"), row(RN, "HOOD")]);
var RNX = ST.scan({ series: world(function (tk) { return tk === "META" ? SHORT_DOWN() : tk === "PLTR" ? undefined : DOWN(); }), holdings: ["META", "PLTR"], capital: 10000, now: NOW });
t("a held stock that is not judged (no SMA 200 · no data) has no run", row(RNX, "META").runBars === null && row(RNX, "PLTR").runBars === null && row(RNX, "PLTR").since === null);
var RNW = ST.scan({ series: world(function (tk) { return tk === "SHOP" ? JUMP1() : up(1); }), holdings: ["LLY"], weights: { LLY: 100 }, capital: 10000, now: NOW });
t("WAIT (meets all three, no cash left) carries its run too — the page decides what to alert", row(RNW, "SHOP").action === "WAIT" && row(RNW, "SHOP").runBars === 1, row(RNW, "SHOP"));

console.log("== alertsOf: what needs acting on, for the first 3 trading days of its signal ==");
// bars on weekdays only, the last one on `last`
function wbars(closes, last) {
  var out = [], d = Date.parse(last + "T00:00:00Z");
  for (var i = closes.length - 1; i >= 0; i--) {
    while (new Date(d).getUTCDay() === 0 || new Date(d).getUTCDay() === 6) d -= 864e5;
    out.unshift({ date: new Date(d).toISOString().slice(0, 10), close: closes[i] });
    d -= 864e5;
  }
  return out;
}
var FRI = "2026-12-11";   // a Friday
function z(iso) { return Date.parse(iso + "T00:00:00Z"); }
var RA = ST.scan({ series: world(function (tk) {
  return tk === "META" ? wbars(chain(100, [[286, 1], [2, -110]]), FRI) : tk === "SHOP" ? wbars(chain(500, [[286, -1], [1, 150]]), FRI) : tk === "LLY" ? wbars(chain(100, [[288, 1]]), FRI) : wbars(chain(500, [[288, -0.5]]), FRI);
}), holdings: ["META", "LLY"], weights: { META: 10, LLY: 8 }, capital: 10000, now: NOW });
var AL = ST.alertsOf(RA);
function al(list, tk) { return list.filter(function (a) { return a.ticker === tk; })[0]; }
t("ALERT_DAYS is 3 · the version says sdt-8 (2026-12-26: Dip)", ST.ALERT_DAYS === 3 && ST.VERSION === "sdt-8");
t("a SELL whose run is 2 bars (Thu + Fri) is an alert: kind SELL · since Thu 10 Dec · last Fri 11 Dec · day 2 of 3",
  !!al(AL, "META") && al(AL, "META").kind === "SELL" && al(AL, "META").since === "2026-12-10" && al(AL, "META").last === FRI && al(AL, "META").bars === 2 && al(AL, "META").grade === "A", AL);
t("…its third trading day is Monday 14 Dec → it lasts until Tuesday's close is final (Wed 16 Dec 00:00 UTC)", al(AL, "META").expiresAt === z("2026-12-16"), al(AL, "META") && new Date(al(AL, "META").expiresAt).toISOString());
t("a BUY on Friday's close (1 bar) lasts through Monday and Tuesday — until Wednesday's close is final (Thu 17 Dec 00:00 UTC)", !!al(AL, "SHOP") && al(AL, "SHOP").kind === "BUY" && al(AL, "SHOP").bars === 1 && al(AL, "SHOP").expiresAt === z("2026-12-17"), al(AL, "SHOP"));
t("a HOLD inside its band (nothing to do) is no alert · a long-running BUY condition that is a HOLD is none either", !al(AL, "LLY") && AL.every(function (a) { return a.ticker !== "HOOD"; }), AL);
t("only the four kinds that ask for a trade: SELL · REDUCE · BUY · TOPUP", AL.every(function (a) { return ["SELL", "REDUCE", "BUY", "TOPUP"].indexOf(a.kind) >= 0; }) && AL.length === 2, AL);
// hand-made rows: alertsOf reads only action · notes · date · runBars · since · ticker · grade
function rw(o) { var r = { ticker: "X", grade: "B", action: "HOLD", notes: [], date: FRI, runBars: 1, since: FRI }; Object.keys(o).forEach(function (k) { r[k] = o[k]; }); return r; }
function alertsFor(rows) { return ST.alertsOf({ rows: rows }); }
t("a run longer than 3 bars is past its 3 days: no alert (SELL with runBars 4)", alertsFor([rw({ action: "SELL", runBars: 4 })]).length === 0);
t("…exactly 3 bars: still its third day — lasts until the next weekday's close is final", (function () { var a = alertsFor([rw({ action: "SELL", runBars: 3 })])[0]; return a && a.expiresAt === z("2026-12-15"); })());
t("a REDUCE already done (note reduced: nothing more to sell) is no alert · one still to do is", alertsFor([rw({ action: "REDUCE", notes: ["reduced"] })]).length === 0 && alertsFor([rw({ action: "REDUCE" })])[0].kind === "REDUCE");
t("a HOLD topped back up (note topup) is a TOPUP alert · a HOLD waiting for cash (topup-no-cash) is none · WAIT is none · WATCH is none",
  alertsFor([rw({ notes: ["topup"] })])[0].kind === "TOPUP" && alertsFor([rw({ notes: ["topup-no-cash"] })]).length === 0 && alertsFor([rw({ action: "WAIT" })]).length === 0 && alertsFor([rw({ action: "WATCH" })]).length === 0);
t("an unconfirmed BUY is still an alert, flagged unconfirmed · others are not flagged", alertsFor([rw({ action: "BUY", notes: ["unconfirmed"] })])[0].unconfirmed === true && alertsFor([rw({ action: "BUY" })])[0].unconfirmed === false);
t("no run (null) / no date / nothing at all → no alert, never a throw", alertsFor([rw({ action: "SELL", runBars: null }), rw({ action: "SELL", date: null })]).length === 0 && ST.alertsOf(null).length === 0 && ST.alertsOf({}).length === 0);
t("a Wednesday signal (1 bar) → its third day is Friday → lasts until Monday's close is final (Tue 00:00 UTC)", alertsFor([rw({ action: "BUY", date: "2026-12-09" })])[0].expiresAt === z("2026-12-15"));

console.log("== alertDayOf: which of its 3 days an alert is on, as the clock moves ==");
var FA = alertsFor([rw({ action: "BUY", date: FRI, runBars: 1 })])[0];
t("Friday's BUY read on Saturday, or on Monday before Monday's close is final → day 1", ST.alertDayOf(FA, Date.parse("2026-12-12T05:00:00Z")) === 1 && ST.alertDayOf(FA, Date.parse("2026-12-14T23:59:00Z")) === 1);
t("…once Monday's close is final (Tue 00:00 UTC) → day 2 · once Tuesday's is → day 3", ST.alertDayOf(FA, z("2026-12-15")) === 2 && ST.alertDayOf(FA, z("2026-12-16") + 1) === 3);
t("…when Wednesday's close is final it is over → null", ST.alertDayOf(FA, z("2026-12-17")) === null && ST.alertDayOf(FA, z("2026-12-17") - 1) === 3);
t("an alert that started on its second bar is day 2 at once", ST.alertDayOf(alertsFor([rw({ action: "SELL", runBars: 2 })])[0], Date.parse("2026-12-12T05:00:00Z")) === 2);
t("not an alert → null, never a throw", ST.alertDayOf(null, Date.now()) === null && ST.alertDayOf({}, Date.now()) === null);

// ---------------------------------------------------------------- 2026-12-26: Dip (docs/superpowers/specs/2026-12-26-model7c-dip-design.md)
// The user: grades A and B only (never C) · close ≥ 35% under the 1-year high · no dip open in that stock · 4% of NAV a dip ·
// armed once a close is above SMA 200 · all of the dip out when armed and the close is back at or under SMA 200 · answers:
// the dip counts INSIDE the grade target · a new dip only after a close back above the −35% line (reset) · dips take the
// cash last · 1-year high = the highest close of the last 252 bars (my call: closes only, like every other input).
console.log("== Dip (2026-12-26) ==");
function D1(grade, cap) { return [{ ticker: "XXX", grade: grade || "A", cap: cap || 15, min: 10, max: 15 }]; }
function rx(res) { return res.rows.filter(function (r) { return r.ticker === "XXX"; })[0]; }
// an independent count of the 1-year high, the draw and the closes above SMA 200
function drawRef(series) {
  var cl = ST.cleanSeries(series, NOW), c = cl.map(function (p) { return p[1]; }), n = c.length;
  if (n < 252) return { high: null, draw: null, cl: cl, c: c };
  var hi = 0; for (var i = n - 252; i < n; i++) hi = Math.max(hi, c[i]);
  return { high: hi, draw: (c[n - 1] / hi - 1) * 100, cl: cl, c: c };
}
function lastAboveRef(series) { var r = drawRef(series), s = TI.calculateSMA(r.c, 200); for (var i = r.c.length - 1; i >= 0; i--) if (typeof s[i] === "number" && isFinite(s[i]) && r.c[i] > s[i]) return i; return -1; }
var DEEP1 = function () { return bars(chain(100, [[200, 1], [66, -1.6]])); };      // peak 300 → 194.4: −35.2% on the last close only (a 1-bar run)
var DEEP = function () { return bars(chain(100, [[200, 1], [88, -1.6]])); };       // → 159.2: −46.9%, a 23-bar run, under SMA 200
var DEEPER = function () { return bars(chain(100, [[200, 1], [88, -2]])); };       // → 124: −58.7%
var SPIKE = function () { var c = []; for (var i = 0; i < 200; i++) c.push(100); c.push(300); for (var k = 1; k <= 85; k++) c.push(150 + 0.1 * k); return bars(c); };  // above SMA 200, meets all three, −47% from the spike
var ARMED = function () { return bars(chain(100, [[250, 0.2], [10, -6], [10, 8], [3, -22]])); };   // down, back above SMA 200, under it again
var UNARMED = function () { return bars(chain(100, [[250, 0.2], [30, -3]])); };                    // down and under SMA 200 since
t("the rule's numbers: 35% · 4% of NAV · grades A and B · 252 bars", ST.DIP && ST.DIP.DRAW === 35 && ST.DIP.SIZE === 4 && JSON.stringify(ST.DIP.GRADES) === '["A","B"]' && ST.DIP.HIGH_BARS === 252, ST.DIP);
var DR = drawRef(DEEP()), R0 = rx(ST.scan({ series: { XXX: DEEP() }, holdings: [], capital: 10000, now: NOW, watchlist: D1("A") }));
t("high252 = the highest close of the last 252 bars · drawPct = close ÷ high − 1 (the independent count agrees)", R0.high252 === DR.high && Math.abs(R0.drawPct - DR.draw) < 1e-9 && DR.draw < -35, [R0.high252, R0.drawPct, DR]);
var RSH = rx(ST.scan({ series: { XXX: SHORT_DOWN() }, holdings: [], capital: 10000, now: NOW, watchlist: D1("A") }));
t("fewer than 252 bars: no high, no draw, no dip — never 0", RSH.high252 === null && RSH.drawPct === null && RSH.dip === null, RSH);
t("Grade A, not held, −47%: a DIP of 4% (฿400 of ฿10,000) · the row stays WATCH for the main rule · the target is the dip",
  R0.dip && R0.dip.open === false && R0.dip.action === "DIP" && R0.dip.deltaWeight === 4 && R0.dip.deltaAllocation === 400 && R0.action === "WATCH" && R0.weight === 4 && R0.deltaWeight === 4 && R0.allocation === 400, R0);
var RB = rx(ST.scan({ series: { XXX: DEEP() }, holdings: [], capital: 10000, now: NOW, watchlist: D1("B", 8) }));
var RC = ST.scan({ series: { XXX: DEEP() }, holdings: [], capital: 10000, now: NOW, watchlist: D1("C", 5) });
t("Grade B too · Grade C never (no dip, nothing bought, all cash)", RB.dip && RB.dip.action === "DIP" && RB.dip.deltaWeight === 4 && rx(RC).dip === null && rx(RC).weight === 0 && RC.totals.cashPct === 100, [RB.dip, rx(RC).dip]);
var T0 = ST.scan({ series: { XXX: DEEP() }, holdings: [], capital: 10000, now: NOW, watchlist: D1("A") });
t("totals count the dip: invested 4% · cash 96% · counts.DIP 1 · counts.DIPSELL 0", T0.totals.investedPct === 4 && T0.totals.cashPct === 96 && T0.totals.counts.DIP === 1 && T0.totals.counts.DIPSELL === 0, T0.totals);
t("the dip's run: the closes at or under the −35% line, ending at the latest — 23 bars here, 1 bar on DEEP1", R0.dip.runBars === 23 && R0.dip.since === DEEP()[265].date && rx(ST.scan({ series: { XXX: DEEP1() }, holdings: [], capital: 10000, now: NOW, watchlist: D1("A") })).dip.runBars === 1, R0.dip);
// an open dip: held through its dip part, under SMA 200, never above it since the buy
var UA = UNARMED(), UAs = UA[UA.length - 10].date;
var RU = rx(ST.scan({ series: { XXX: UA }, holdings: ["XXX"], weights: { XXX: 4 }, dips: { XXX: { weight: 4, since: UAs } }, capital: 10000, now: NOW, watchlist: D1("A") }));
t("(fixture) UNARMED: no close above SMA 200 after the buy date · the stock is deep under its high", lastAboveRef(UA) < UA.length - 10 && drawRef(UA).draw < -35, [lastAboveRef(UA), drawRef(UA).draw]);
t("an open dip not armed, under SMA 200: no SELL (the holding is the dip) · HOLD note dip · kept at 4% · no second dip", RU.action === "HOLD" && has(RU, "dip") && RU.weight === 4 && RU.deltaWeight === 0 && RU.dip.open === true && RU.dip.armed === false && RU.dip.action === "HOLD" && RU.dip.weight === 4 && RU.dip.boughtOn === UAs, RU);
t("…and no alert", ST.alertsOf(ST.scan({ series: { XXX: UA }, holdings: ["XXX"], weights: { XXX: 4 }, dips: { XXX: { weight: 4, since: UAs } }, capital: 10000, now: NOW, watchlist: D1("A") })).length === 0);
var AR = ARMED(), ARs = AR[255].date, la = lastAboveRef(AR);
var RS = ST.scan({ series: { XXX: AR }, holdings: ["XXX"], weights: { XXX: 4 }, dips: { XXX: { weight: 4, since: ARs } }, capital: 10000, now: NOW, watchlist: D1("A") }), RSr = rx(RS);
t("(fixture) ARMED: a close above SMA 200 after the buy date, the last ones at or under it again (1–3 of them)", la > 255 && la < AR.length - 1 && AR.length - 1 - la <= 3, [la, AR.length]);
t("armed and back at or under SMA 200: DIPSELL — all of the dip (−4%), the run since the first close under it", RSr.dip.action === "DIPSELL" && RSr.dip.armed === true && RSr.dip.deltaWeight === -4 && RSr.dip.deltaAllocation === -400 && RSr.dip.since === AR[la + 1].date && RSr.dip.runBars === AR.length - 1 - la && RSr.weight === 0 && RSr.action === "HOLD" && has(RSr, "dip") && RS.totals.counts.DIPSELL === 1, RSr);
var ALD = ST.alertsOf(RS);
t("…an alert of kind DIPSELL, its days counted like the others", ALD.length === 1 && ALD[0].kind === "DIPSELL" && ALD[0].ticker === "XXX" && ALD[0].bars === RSr.dip.runBars && ALD[0].since === RSr.dip.since && ALD[0].grade === "A" && typeof ALD[0].expiresAt === "number", ALD);
var RS2 = rx(ST.scan({ series: { XXX: AR }, holdings: ["XXX"], weights: { XXX: 4 }, dips: { XXX: { weight: 4, since: AR[la].date } }, capital: 10000, now: NOW, watchlist: D1("A") }));
t("armed counts only a close AFTER the buy date: bought on that last close above → not armed, kept", RS2.dip.armed === false && RS2.dip.action === "HOLD" && RS2.weight === 4, RS2.dip);
// a holding of a main part and a dip part (w = 12 · dip 4 · Grade A)
var MX = rx(ST.scan({ series: { XXX: UA }, holdings: ["XXX"], weights: { XXX: 12 }, dips: { XXX: { weight: 4, since: UAs } }, capital: 10000, now: NOW, watchlist: D1("A") }));
t("main 8% + unarmed dip 4% under SMA 200: SELL the main part (−8%), the dip stays (target 4%)", MX.action === "SELL" && MX.weight === 4 && MX.deltaWeight === -8 && MX.dip.weight === 4 && MX.dip.action === "HOLD" && MX.dip.deltaWeight === 0, MX);
var MXA = rx(ST.scan({ series: { XXX: AR }, holdings: ["XXX"], weights: { XXX: 12 }, dips: { XXX: { weight: 4, since: ARs } }, capital: 10000, now: NOW, watchlist: D1("A") }));
t("…armed: SELL and DIPSELL the same day — everything out (−12%), the dip part −4%", MXA.action === "SELL" && MXA.weight === 0 && MXA.deltaWeight === -12 && MXA.dip.action === "DIPSELL" && MXA.dip.deltaWeight === -4, MXA);
var MXAres = ST.scan({ series: { XXX: AR }, holdings: ["XXX"], weights: { XXX: 12 }, dips: { XXX: { weight: 4, since: ARs } }, capital: 10000, now: NOW, watchlist: D1("A") });
var MXAal = ST.alertsOf(MXAres).filter(function (a) { return a.ticker === "XXX"; });
t("…one trade, one signal: the main SELL sells the tranche with it — dipKindOf null · one alert (SELL) · counts.DIPSELL 0 · counts.SELL 1",
  ST.dipKindOf(rx(MXAres)) === null && MXAal.length === 1 && MXAal[0].kind === "SELL" && MXAres.totals.counts.DIPSELL === 0 && MXAres.totals.counts.SELL === 1, [MXAal, MXAres.totals.counts]);
function redu(w, dw, grade, cap) { return rx(ST.scan({ series: { XXX: EMA_BEAR_ABOVE() }, holdings: ["XXX"], weights: { XXX: w }, dips: { XXX: { weight: dw, since: EMA_BEAR_ABOVE()[200].date } }, capital: 10000, now: NOW, watchlist: D1(grade, cap) })); }
var RD1 = redu(8, 4, "B", 8), RD2 = redu(15, 4, "A", 15), RD3 = redu(6, 4, "B", 8), RD4 = redu(4, 4, "B", 8);
t("REDUCE with a dip: never below the dip part — B 8% with dip 4% → 4% (the whole main part out)", RD1.action === "REDUCE" && RD1.weight === 4 && RD1.deltaWeight === -4, RD1);
t("…A 15% with dip 4% → 7.5% (half the target) · B 6% with dip 4% → 4% · B dip-only 4% → nothing more to sell (reduced)",
  RD2.weight === 7.5 && RD3.weight === 4 && RD3.deltaWeight === -2 && RD4.weight === 4 && RD4.deltaWeight === 0 && has(RD4, "reduced"), [RD2.weight, RD3.weight, RD4]);
// reset: a dip exit while the close stayed under the −35% line → none · a close back above it on or after the exit → a new dip
var DP = DEEP(), runStart = 265;
function withExit(d) { return rx(ST.scan({ series: { XXX: DP }, holdings: [], dipExits: { XXX: d }, capital: 10000, now: NOW, watchlist: D1("A") })); }
t("reset: exited inside the current run (no close above −35% since) → no dip", withExit(DP[runStart + 5].date).dip === null, withExit(DP[runStart + 5].date).dip);
t("…exited on the bar before the run, which closed above the line → a dip (on or after the exit counts)", withExit(DP[runStart - 1].date).dip && withExit(DP[runStart - 1].date).dip.action === "DIP");
t("…exited long before → a dip · junk in dipExits is ignored (a dip)", withExit(DP[100].date).dip.action === "DIP" && withExit("12/12/2026").dip.action === "DIP" && rx(ST.scan({ series: { XXX: DP }, holdings: [], dipExits: { XXX: null }, capital: 10000, now: NOW, watchlist: D1("A") })).dip.action === "DIP");
// size: inside the grade target, the cash left last
var SP = SPIKE(), SPd = drawRef(SP);
t("(fixture) SPIKE: −47% from the spike, above SMA 200, meets all three", SPd.draw < -35 && lastAboveRef(SP) === SP.length - 1, SPd.draw);
var SZ1 = rx(ST.scan({ series: { XXX: SP }, holdings: ["XXX"], weights: { XXX: 13 }, capital: 10000, now: NOW, watchlist: D1("A") }));
var SZ2 = rx(ST.scan({ series: { XXX: SP }, holdings: [], capital: 10000, now: NOW, watchlist: D1("A") }));
t("the main part held (13%), −47% from the high: no DIP while it is held (the user, 2026-12-26: ยังไม่ซื้อ Dip จนกว่าส่วนหลักหมด)", SZ1.action === "HOLD" && SZ1.dip === null && SZ1.weight === 13, SZ1);
var MH = rx(ST.scan({ series: { XXX: DEEP() }, holdings: ["XXX"], weights: { XXX: 12 }, capital: 10000, now: NOW, watchlist: D1("A") }));
t("…a main part under SMA 200 at −47%: SELL it, no DIP the same day (the next close, once it is gone)", MH.action === "SELL" && MH.weight === 0 && MH.dip === null, MH);
t("…not held: the main BUY takes the whole 15% → no room for a dip (WAIT · room)", SZ2.action === "BUY" && SZ2.weight === 15 && SZ2.dip.action === "WAIT" && SZ2.dip.reason === "room" && SZ2.dip.deltaWeight === 0, SZ2);
function DW2(capA) { return [{ ticker: "AAA", grade: "A", cap: capA || 15, min: 10, max: 15 }, { ticker: "XXX", grade: "B", cap: 8, min: 7, max: 10 }]; }
var RM = rx(ST.scan({ series: { XXX: DEEP() }, holdings: [], capital: 10000, now: NOW, watchlist: [{ ticker: "XXX", grade: "A", cap: 3, min: 2, max: 3 }] }));
t("inside the target: a grade whose target is 3% gets a dip of 3% (partial)", RM.dip.action === "DIP" && RM.dip.deltaWeight === 3 && RM.dip.partial === true && RM.weight === 3, RM.dip);
var CA1 = ST.scan({ series: { AAA: up(1), XXX: DEEP() }, holdings: [], outside: 83, capital: 10000, now: NOW, watchlist: DW2() });
var CA2 = ST.scan({ series: { AAA: up(1), XXX: DEEP() }, holdings: [], outside: 85, capital: 10000, now: NOW, watchlist: DW2() });
t("the cash last: 17% left → BUY AAA 15% first, the dip gets the 2% left", rx(CA1).dip.deltaWeight === 2 && CA1.rows.filter(function (r) { return r.ticker === "AAA"; })[0].weight === 15 && CA1.totals.cashPct === 0, rx(CA1).dip);
t("…15% left → BUY takes it all, the dip waits (WAIT · cash) · no alert for a waiting dip", rx(CA2).dip.action === "WAIT" && rx(CA2).dip.reason === "cash" && rx(CA2).weight === 0 && ST.alertsOf(CA2).every(function (a) { return a.kind !== "DIP"; }), rx(CA2).dip);
var DW3 = [{ ticker: "A40", grade: "A", cap: 15 }, { ticker: "B40", grade: "B", cap: 8 }, { ticker: "B50", grade: "B", cap: 8 }];
function deepTo(drop) { return bars(chain(100, [[200, 1], [88, -drop]])); }
var DQ = ST.scan({ series: { B40: deepTo(1.4), B50: deepTo(1.8), A40: deepTo(1.4) }, holdings: [], outside: 91, capital: 10000, now: NOW, watchlist: DW3 });
function dq(tk) { return DQ.rows.filter(function (r) { return r.ticker === tk; })[0]; }
t("several dips, cash short (9%): grade A first, then inside B the deepest first", dq("A40").dip.deltaWeight === 4 && dq("B50").dip.deltaWeight === 4 && dq("B40").dip.deltaWeight === 1 && dq("B40").dip.partial === true, [dq("A40").dip, dq("B50").dip, dq("B40").dip]);
var DA = ST.alertsOf(ST.scan({ series: { XXX: DEEP1() }, holdings: [], capital: 10000, now: NOW, watchlist: D1("A") }));
t("a DIP on its first bar is an alert: kind DIP · 1 bar · since its close", DA.length === 1 && DA[0].kind === "DIP" && DA[0].bars === 1 && DA[0].since === LAST && DA[0].unconfirmed === false, DA);
t("…its 23rd bar is not (past 3 days)", ST.alertsOf(T0).length === 0);
// what is not a dip input is ignored — never a 0, never a throw
function junk(d) { return rx(ST.scan({ series: { XXX: UA }, holdings: ["XXX"], weights: { XXX: 4 }, dips: { XXX: d }, capital: 10000, now: NOW, watchlist: D1("A") })); }
t("junk dips (weight \"abc\" / 0 / null / \" \" / 101 / no since / since not a date / the old fraction) → no dip tranche: the holding is the main part → SELL, and no DIP while it is held",
  [{ weight: "abc", since: UAs }, { weight: 0, since: UAs }, { weight: null, since: UAs }, { weight: " ", since: UAs }, { weight: 101, since: UAs }, { weight: 4 }, { weight: 4, since: "" }, { weight: 4, since: "20/12/2026" }, { fraction: 1, since: UAs }, null, "x"].every(function (d) { var r = junk(d); return r.action === "SELL" && r.weight === 0 && r.dip === null; }),
  junk({ weight: "abc", since: UAs }));
t("a dip weight above what the stock weighs counts as all of it (4%)", junk({ weight: 7, since: UAs }).dip.weight === 4 && junk({ weight: 7, since: UAs }).action === "HOLD");
t("a dip given for a stock not held is ignored (nothing held, nothing kept)", rx(ST.scan({ series: { XXX: UA }, holdings: [], dips: { XXX: { weight: 4, since: UAs } }, capital: 10000, now: NOW, watchlist: D1("A") })).dip.open === false);
// final review (C1): the tranche and the stock's weight are measured apart (shares × close × rate against AI Portfolio
// Manager's value) and the stock's share of the joint rounding can carry the odd basis point — a few basis points of
// "main part" is the same holding measured two ways, never a SELL / REDUCE of it
var WL2 = [{ ticker: "XXX", grade: "A", cap: 15, min: 10, max: 15 }, { ticker: "YYY", grade: "B", cap: 8, min: 7, max: 10 }];
function c1(series, wx, wy, dw, since, wl) {
  var res = ST.scan({ series: { XXX: series, YYY: up() }, holdings: ["XXX", "YYY"], weights: { XXX: wx, YYY: wy }, dips: { XXX: { weight: dw, since: since } }, capital: 10000, now: NOW, watchlist: wl || WL2 });
  return { r: rx(res), alerts: ST.alertsOf(res).filter(function (a) { return a.ticker === "XXX"; }) };
}
var C1a = c1(UA, 4.0049, 10.0049, 4.0049, UAs);
t("C1: the dip = the whole holding, the joint rounding hands this stock the odd basis point (4.01) → still all dip: HOLD note dip · nothing sold · no alert",
  C1a.r.currentWeight === 4.01 && C1a.r.action === "HOLD" && has(C1a.r, "dip") && C1a.r.deltaWeight === 0 && C1a.alerts.length === 0, { r: [C1a.r.action, C1a.r.notes, C1a.r.currentWeight, C1a.r.deltaWeight], a: C1a.alerts });
var C1b = c1(UA, 4, 10, 3.97, UAs), C1c = c1(UA, 4, 10, 3.62, UAs);
t("C1: a dip measured 0.03 / 0.38 points under the stock's weight (under a tenth of it) → all dip: HOLD · nothing sold · no alert",
  [C1b, C1c].every(function (x) { return x.r.action === "HOLD" && has(x.r, "dip") && x.r.deltaWeight === 0 && x.alerts.length === 0; }), [C1b.r.action, C1b.r.deltaWeight, C1c.r.action, C1c.r.deltaWeight]);
var C1d = c1(UA, 4, 10, 3.5, UAs);
t("C1: …a main part of 0.5 points on 4 (more than a tenth and more than 0.25) is a main part: SELL it, the dip stays (3.5)",
  C1d.r.action === "SELL" && C1d.r.weight === 3.5 && C1d.r.deltaWeight === -0.5, [C1d.r.action, C1d.r.weight, C1d.r.deltaWeight]);
// grade B: half its target (4) is under what it weighs, so REDUCE would sell down to the dip part
var C1e = c1(EMA_BEAR_ABOVE(), 5.0049, 10.0049, 5.0049, EMA_BEAR_ABOVE()[200].date, [{ ticker: "XXX", grade: "B", cap: 8, min: 7, max: 10 }, { ticker: "YYY", grade: "A", cap: 15, min: 10, max: 15 }]);
t("C1: the REDUCE zone (grade B), all dip with the odd basis point (5.01) → no REDUCE order (delta 0) · no alert",
  C1e.r.currentWeight === 5.01 && C1e.r.action === "REDUCE" && C1e.r.deltaWeight === 0 && C1e.alerts.length === 0, [C1e.r.action, C1e.r.currentWeight, C1e.r.deltaWeight, C1e.alerts]);
var C1f = redu(5, 4.97, "B", 8);
t("C1: the REDUCE zone, a dip 0.03 under the stock (grade B, half its target 4 < 5) → nothing to sell (delta 0, reduced)", C1f.action === "REDUCE" && C1f.deltaWeight === 0 && has(C1f, "reduced"), [C1f.action, C1f.deltaWeight, C1f.notes]);

// final review (I2): the main part sold while the close was already under the −35% line — the run of a DIP counts from the
// day the holding was sold off (soldOut, from the fills), so the alert comes on days 1–3 like any signal
var DPS = DEEP(), SO = DPS[DPS.length - 2].date;
function i2(so) { var res = ST.scan({ series: { XXX: DPS }, holdings: [], soldOut: so === undefined ? undefined : { XXX: so }, capital: 10000, now: NOW, watchlist: D1("A") }); return { r: rx(res), alerts: ST.alertsOf(res) }; }
var I2a = i2(SO), I2b = i2(DPS[100].date), I2c = i2("2026-12-15");
t("I2: sold off 2 closes ago, under the line all along → DIP since the sale day, runBars 2 · alert DIP day 2",
  I2a.r.dip && I2a.r.dip.action === "DIP" && I2a.r.dip.since === SO && I2a.r.dip.runBars === 2 && I2a.alerts.some(function (a) { return a.kind === "DIP" && a.bars === 2; }), [I2a.r.dip, I2a.alerts]);
t("I2: …sold off before the run began → the run as before (23 bars, no alert) · sold after the newest close → no dip yet",
  I2b.r.dip && I2b.r.dip.runBars === 23 && I2b.alerts.length === 0 && I2c.r.dip === null, [I2b.r.dip && I2b.r.dip.runBars, I2c.r.dip]);
t("I2: junk soldOut (\"x\" · 5 · null · \"\") is ignored → the run as before (23 bars)",
  ["x", 5, null, ""].every(function (v) { var x = i2(v); return x.r.dip && x.r.dip.runBars === 23; }));
t("dipKindOf: DIP · DIPSELL · null for a waiting dip, a kept dip and no dip", ST.dipKindOf(R0) === "DIP" && ST.dipKindOf(RSr) === "DIPSELL" && ST.dipKindOf(rx(CA2)) === null && ST.dipKindOf(RU) === null && ST.dipKindOf(rx(RC)) === null);
t("no working field leaks from a dip scan", [T0, RS, CA1, DQ].every(function (res) { return res.rows.every(function (r) { return Object.keys(r).every(function (k) { return k.charAt(0) !== "_"; }) && (!r.dip || Object.keys(r.dip).every(function (k) { return k.charAt(0) !== "_"; })); }); }));
// nothing changes where there is no dip: the rows of sdt-7 (95af014) on worlds with no −35% drop, field for field
(function () {
  var old = null;
  try {
    var src = require("child_process").execSync("git show 95af014:public/system-trading-engine.js", { cwd: path.join(__dirname, ".."), encoding: "utf8" });
    var sb = { AITechnicalIndicators: TI, module: { exports: {} } }; sb.window = undefined; sb.exports = sb.module.exports;
    vm.runInNewContext(src, sb); old = sb.module.exports;
  } catch (e) { old = null; }
  t("(fixture) the sdt-7 engine loads from git 95af014", !!old && old.VERSION === "sdt-7");
  if (!old) return;
  var worlds = [
    { series: world(function (tk) { return up(STEP[tk]); }), holdings: ["PLTR", "META"], weights: { PLTR: 12, META: 7 }, capital: 10000, now: NOW },
    { series: world(function (tk, i) { return i % 3 === 0 ? EMA_BEAR_ABOVE() : i % 3 === 1 ? BULL_ROC_NEG() : up(1); }), holdings: ["PLTR", "AMZN", "HOOD"], capital: 50000, fx: 34, now: NOW },
    { series: world(function (tk) { return tk === "META" ? undefined : up(1); }), holdings: ["META"], capital: 10000, now: NOW, outside: 20 }
  ];
  var same = worlds.every(function (w) {
    var a = old.scan(w), b = ST.scan(w);
    var strip = function (r) { var o = {}; Object.keys(r).forEach(function (k) { if (k !== "high252" && k !== "drawPct" && k !== "dip") o[k] = r[k]; }); return o; };
    var ca = JSON.parse(JSON.stringify(a.totals)), cb = JSON.parse(JSON.stringify(b.totals));
    delete cb.counts.DIP; delete cb.counts.DIPSELL;
    return JSON.stringify(a.rows) === JSON.stringify(b.rows.map(strip)) && JSON.stringify(ca) === JSON.stringify(cb) && b.rows.every(function (r) { return r.dip === null; });
  });
  t("no dip anywhere → every row and total exactly as sdt-7 gave them (only high252 · drawPct · dip added)", same);
})();

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
