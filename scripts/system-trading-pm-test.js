// System Daily Trading ← AI Portfolio Manager — what is held and what it weighs (public/system-trading-pm.js)
//   node scripts/system-trading-pm-test.js
// Spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md ("Fourth round"). What must stay true:
//   · the same stocks AI Portfolio Manager shows: flagged as held + the foreign-stock sleeve (ForeignSleeve.bucketOf),
//     GOOGL merged into GOOG
//   · the same weight that page shows: market value ÷ the sleeve's Portfolio Value — held stocks + the cash entered on
//     that page (mode pm), else the Quarterly Editor's foreign-stock total, never less than the stocks themselves
//   · read only: nothing here writes, and no money figure leaves the module — only percentages
//   · onto the watchlist: its stocks with their weights · everything else held is "outside" (counted, never traded) ·
//     SGOV is the model's own cash, not a stock held outside
// Real ForeignSleeve + real PMEngine (cross-check) in Node; made-up holdings; no network.
"use strict";
var path = require("path");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600) : "")); }
}
var FS = require(path.join(PUB, "foreign-sleeve.js"));
var PME = require(path.join(PUB, "portfolio-manager-engine.js"));
var PM = null;
try { PM = require(path.join(PUB, "system-trading-pm.js")); } catch (e) { PM = null; }
if (!PM) {
  t("public/system-trading-pm.js loads", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}

// ---- fixtures
var NOW = Date.parse("2026-12-16T05:00:00Z");   // inside 2026-Q4
var WATCH = ["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML", "AVGO", "TSLA", "AMD", "HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"];
function h(sym, mv, extra) {
  var o = { canonicalSymbol: sym, isHolding: true, marketValue: mv, assetName: sym + " Inc", assetType: "stock", portfolioBucket: "" };
  Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
  return o;
}
// the /api/portfolio answer: Q4 is the current quarter · the Quarterly Editor's foreign-stock rows add up to `editor`
function ps(cash, editor, quarter) {
  var d = { currentQuarter: quarter || "2026-Q4", quarters: { "2026-Q3": { assets: [{ type: "foreign-stock", name: "หุ้นนอก", manualValue: 1 }] } } };
  d.quarters[quarter || "2026-Q4"] = { assets: [{ type: "foreign-stock", name: "หุ้นนอก", manualValue: editor == null ? 5000000 : editor }, { type: "thai-stock", name: "หุ้นไทย", manualValue: 900000 }] };
  if (cash != null) d.foreignSleeve = { cash: cash, updatedAt: "2026-12-15T10:00:00.000Z" };
  return { data: d };
}
var ROWS = [h("META", 1500000), h("PLTR", 900000), h("QQQM", 3000000), h("SGOV", 600000)];
function pos(v, tk) { return v.positions.filter(function (p) { return p.ticker === tk; })[0]; }
function near(a, b) { return typeof a === "number" && Math.abs(a - b) < 1e-9; }
function view(rows, doc) { return PM.viewOf(rows, doc, { now: NOW }); }

console.log("== the weight AI Portfolio Manager shows ==");
// cash entered on the PM page: Portfolio Value = 6,000,000 held + 2,000,000 cash
var V = view(ROWS, ps(2000000));
t("cash entered on the PM page (mode pm): weight = market value ÷ (held stocks + that cash) — META 18.75% · PLTR 11.25% · QQQM 37.5% · SGOV 7.5%",
  V.base === "pm" && near(pos(V, "META").weightPct, 18.75) && near(pos(V, "PLTR").weightPct, 11.25) && near(pos(V, "QQQM").weightPct, 37.5) && near(pos(V, "SGOV").weightPct, 7.5), V);
t("…cash = the rest: 25% (2,000,000 of 8,000,000) · the positions keep PM's order and names", near(V.cashPct, 25) && V.positions.map(function (p) { return p.ticker; }).join(",") === "META,PLTR,QQQM,SGOV" && pos(V, "META").name === "META Inc", V);
t("cash entered as 0 is still mode pm: the stocks are the whole 100% · cash 0%", (function () { var v = view(ROWS, ps(0)); return v.base === "pm" && near(pos(v, "QQQM").weightPct, 50) && near(v.cashPct, 0); })());
// no cash entered: the base is what the Quarterly Editor says the foreign-stock sleeve is worth
var VE = view(ROWS, ps(null, 7500000));
t("no cash entered on the PM page → the base is the Quarterly Editor's foreign-stock total (7,500,000): META 20% · QQQM 40% · cash 20% · base \"editor\", reason no-cash",
  VE.base === "editor" && VE.reason === "no-cash" && near(pos(VE, "META").weightPct, 20) && near(pos(VE, "QQQM").weightPct, 40) && near(VE.cashPct, 20), VE);
t("…that total is PMEngine.quarterlyBuckets' own (cross-check with the real PM engine on the same document)",
  near(6000000 / PME.quarterlyBuckets({ portfolioStatus: ps(null, 7500000) })["foreign-stock"] * 100, 100 - VE.cashPct) && near(PME.quarterlyBuckets({ portfolioStatus: ps(null, 7500000) })["foreign-stock"], 7500000));
t("the Editor's rows are summed the way PM sums them: manualValue first, else snapshotValue, only what is above 0 — two rows 2,000,000 + 6,000,000 → base 8,000,000 (META 18.75%)", (function () {
  var d = ps(null, 0);
  d.data.quarters["2026-Q4"].assets = [{ type: "foreign-stock", manualValue: 2000000, snapshotValue: 99 }, { type: "foreign-stock", snapshotValue: 6000000 }, { type: "foreign-stock", manualValue: -5 }, { type: "thai-stock", manualValue: 1e9 }];
  return near(pos(view(ROWS, d), "META").weightPct, 18.75) && near(PME.quarterlyBuckets({ portfolioStatus: d })["foreign-stock"], 8000000);
})());
var VS = view(ROWS, ps(null, 4000000));
t("the base is never less than the stocks themselves (Editor says 4,000,000, the stocks are worth 6,000,000) → % of the stocks: META 25% · cash 0%", VS.base === "editor" && near(pos(VS, "META").weightPct, 25) && near(VS.cashPct, 0), VS);
[null, { data: null }, {}, "x"].forEach(function (doc) {
  var v = view(ROWS, doc);
  t("no portfolio document (" + JSON.stringify(doc) + ") → base \"stocks\": % of the held stocks themselves (META 25%) · cash unknown (null)", v.base === "stocks" && near(pos(v, "META").weightPct, 25) && v.cashPct === null, v);
});
t("the Editor's quarter already over on the calendar (document still on 2026-Q3 in December) → the cash entered is not used: base \"editor\", reason quarter-ended",
  (function () { var v = view(ROWS, ps(2000000, 7500000, "2026-Q3")); return v.base === "editor" && v.reason === "quarter-ended" && near(pos(v, "META").weightPct, 20); })());
t("…the mode is ForeignSleeve.sleeveOf's own decision (same answer on the same input)", FS.sleeveOf(ps(2000000), ROWS, { now: NOW }).source === "pm" && FS.sleeveOf(ps(2000000, 7500000, "2026-Q3"), ROWS, { now: NOW }).reason === "quarter-ended");
// the Editor is looking at an older quarter (2026-Q3, worth 10,000,000) while 2026-Q4 (7,500,000) exists
var PAST = { data: { currentQuarter: "2026-Q3", quarters: { "2026-Q3": { assets: [{ type: "foreign-stock", manualValue: 10000000 }] }, "2026-Q4": { assets: [{ type: "foreign-stock", manualValue: 7500000 }] } }, foreignSleeve: { cash: 2000000 } } };
t("the Editor open on an older quarter → the cash entered is not used (reason past-quarter), and the base is the total of the quarter that is open (10,000,000 → META 15%), not the latest one's (7,500,000 → 20%) — as PMEngine.quarterlyBuckets reads it",
  (function () { var v = view(ROWS, PAST); return v.base === "editor" && v.reason === "past-quarter" && near(pos(v, "META").weightPct, 15) && near(v.cashPct, 40) && near(PME.quarterlyBuckets({ portfolioStatus: PAST })["foreign-stock"], 10000000); })(), view(ROWS, PAST));
// "today" is whatever the caller pins: a document on 2020-Q1 read on 10 Feb 2020 is not over — on this computer's own clock it always is
var Q2020 = { data: { currentQuarter: "2020-Q1", quarters: { "2020-Q1": { assets: [{ type: "foreign-stock", manualValue: 7500000 }] } }, foreignSleeve: { cash: 2000000 } } };
t("opts.now reaches ForeignSleeve: a 2020-Q1 document read on 10 Feb 2020 is in its own quarter → base \"pm\" (META 18.75%) · read on the fixture's 16 Dec 2026 it has ended → base \"editor\"",
  (function () { var a = PM.viewOf(ROWS, Q2020, { now: new Date(2020, 1, 10).getTime() }), b = view(ROWS, Q2020); return a.base === "pm" && near(pos(a, "META").weightPct, 18.75) && b.base === "editor" && b.reason === "quarter-ended"; })(), PM.viewOf(ROWS, Q2020, { now: new Date(2020, 1, 10).getTime() }));
t("no market value anywhere → the weight is unknown (null), never 0 or NaN", (function () { var v = view([h("META", 0), h("PLTR", null)], null); return pos(v, "META").weightPct === null && pos(v, "PLTR").weightPct === null && v.cashPct === null; })());
t("a held stock with no value among valued ones weighs 0% (PM shows 0%)", near(pos(view([h("META", 1000), h("PLTR", null)], null), "PLTR").weightPct, 0) && near(pos(view([h("META", 1000), h("PLTR", "")], null), "META").weightPct, 100));
t("market value given as text works (\"1500000\")", near(pos(view([h("META", "1500000"), h("PLTR", 500000)], null), "META").weightPct, 75));

console.log("== which rows count: PM's own filter ==");
var MIX = [h("META", 100), h("NVDA", 100, { isHolding: false }), h("GULF.BK", 100), h("BTC-USD", 100), h("K-GTECHRMF", 100), h("KFSDIV", 100, { assetType: "THAI_MUTUAL_FUND" }),
  h("AAPL", 100, { portfolioBucket: "thai-stock" }), h("XYZ.BK", 100, { portfolioBucket: "foreign-stock" }), null, "junk", h("", 100)];
var VM = view(MIX, null);
t("only flagged holdings of the foreign-stock sleeve: watch-only rows, .BK, BTC, RMF / Thai funds are out · a bucket set by hand wins either way (AAPL → thai-stock out · XYZ.BK → foreign-stock in)",
  VM.positions.map(function (p) { return p.ticker; }).join(",") === "META,XYZ.BK" && near(pos(VM, "META").weightPct, 50), VM.positions);
t("…exactly the rows ForeignSleeve counts (same rule, same module)", MIX.filter(function (x) { return x && typeof x === "object" && x.isHolding && FS.bucketOf(x) === "foreign-stock" && x.canonicalSymbol; }).length === VM.positions.length);
var VG = view([h("GOOGL", 300), h("GOOG", 100), h("META", 600)], null);
t("GOOG and GOOGL are one position called GOOG, their values added (40%) — placed where the first of them stood", VG.positions.map(function (p) { return p.ticker; }).join(",") === "GOOG,META" && near(pos(VG, "GOOG").weightPct, 40) && pos(VG, "GOOG").dual === true && !pos(VG, "META").dual, VG.positions);
t("the same symbol twice → the first row counts (PortfolioCore.dedupeHoldings)", near(pos(view([h("META", 100), h("META", 900), h("PLTR", 100)], null), "META").weightPct, 50));
t("symbols are trimmed and upper-cased · `ticker` is read when canonicalSymbol is missing", view([{ ticker: " meta ", isHolding: true, marketValue: 5 }], null).positions[0].ticker === "META");
[null, undefined, "x", {}, 5].forEach(function (bad) {
  var v = view(bad, ps(2000000));
  t("holdings " + JSON.stringify(bad) + " (not a list) → nothing held · no weight · never a throw", v.positions.length === 0 && v.cashPct === null && v.base === "editor", v);
});
t("no holdings at all with cash entered → still nothing invented: no positions, cash unknown (PM itself falls back to the Editor then)", (function () { var v = view([], ps(2000000)); return v.positions.length === 0 && v.reason === "no-holdings"; })());

console.log("== onto the watchlist ==");
var SP = PM.splitOf(V, WATCH);
t("the watchlist's own stocks, in watchlist order, with their weights: PLTR 11.25 · META 18.75", JSON.stringify(SP.holdings) === JSON.stringify(["PLTR", "META"]) && near(SP.weights.PLTR, 11.25) && near(SP.weights.META, 18.75) && Object.keys(SP.weights).length === 2, SP);
t("everything else held is outside the watchlist — counted, never traded: QQQM 37.5% → outsidePct 37.5", SP.outside.length === 1 && SP.outside[0].ticker === "QQQM" && near(SP.outside[0].weightPct, 37.5) && near(SP.outsidePct, 37.5), SP);
t("SGOV is the model's own cash (\"Cash / SGOV\"): not outside, listed apart — cashLikePct 7.5", SP.cashLike.length === 1 && SP.cashLike[0].ticker === "SGOV" && near(SP.cashLikePct, 7.5) && SP.outside.every(function (o) { return o.ticker !== "SGOV"; }), SP);
t("…so what the engine will see as cash = 100 − 30 − 37.5 = 32.5 = PM's cash 25 + SGOV 7.5", near(100 - SP.weights.PLTR - SP.weights.META - SP.outsidePct, V.cashPct + SP.cashLikePct));
var SP2 = PM.splitOf(view([h("TSM", 100), h("QQQM", 700), h("AAPL", 200)], null), WATCH);
t("outside stocks are listed heaviest first (QQQM 70 · AAPL 20 · TSM 10) · nothing of the watchlist held", SP2.outside.map(function (o) { return o.ticker; }).join(",") === "QQQM,AAPL,TSM" && near(SP2.outsidePct, 100) && SP2.holdings.length === 0, SP2);
var SP3 = PM.splitOf(view([h("META", 0), h("PLTR", null), h("QQQM", 0)], null), WATCH);
t("held in PM with no value: still held (the signal is still worked out) · no weight handed on — listed in noValue · outsidePct 0", JSON.stringify(SP3.holdings) === JSON.stringify(["PLTR", "META"]) && Object.keys(SP3.weights).length === 0 && JSON.stringify(SP3.noValue) === JSON.stringify(["PLTR", "META"]) && SP3.outsidePct === 0 && SP3.outside.length === 1, SP3);
var SP4 = PM.splitOf(view([h("META", 1000), h("PLTR", null)], null), WATCH);
t("…a weight of 0% beside valued stocks is \"no value\" too (the engine cannot take 0 as a weight)", JSON.stringify(SP4.noValue) === JSON.stringify(["PLTR"]) && near(SP4.weights.META, 100) && !("PLTR" in SP4.weights), SP4);
t("GOOGL held in PM is the watchlist's GOOG", JSON.stringify(PM.splitOf(view([h("GOOGL", 100)], null), WATCH).holdings) === JSON.stringify(["GOOG"]));
t("an empty view / no watchlist → empty answer, never a throw", PM.splitOf(view([], null), WATCH).holdings.length === 0 && PM.splitOf(null, WATCH).outsidePct === 0 && PM.splitOf(V, null).holdings.length === 0 && PM.splitOf(V, null).outside.length === 4 - 1);

console.log("== read only · percentages only ==");
var frozenRows = JSON.stringify(ROWS), doc0 = ps(2000000), frozenDoc = JSON.stringify(doc0);
view(ROWS, doc0); PM.splitOf(view(ROWS, doc0), WATCH);
t("neither the holdings nor the portfolio document is changed", JSON.stringify(ROWS) === frozenRows && JSON.stringify(doc0) === frozenDoc);
// round five (the user: "เปลี่ยนเป็นเงินบาท"): the page sizes its orders in baht from the sleeve's own Portfolio Value.
// Round six (the user: "จำนวนเงินควรเท่ากัน ทั้งส่วนของการลงทุน และเงินสด"): the two figures PM prints beside it —
// "ลงทุน ฿… · เงินสดพร้อมวาง ฿…" — leave too (the page masks all three under the Privacy Lock). No stock's own value does.
t("three money figures leave the module, and only these: baseValue · investedValue · cashValue — no market value of a single stock (no 1500000, 900000, 3000000, 600000 anywhere in the view)",
  V.baseValue === 8000000 && !/\b(1500000|900000|3000000|600000)\b/.test(JSON.stringify(V)) && Object.keys(V).sort().join(",") === "base,baseValue,cashPct,cashValue,investedValue,positions,reason" &&
  V.positions.every(function (p) { return Object.keys(p).filter(function (k) { return k !== "dual"; }).sort().join(",") === "name,ticker,weightPct"; }), JSON.stringify(V));
t("…and none at all leaves splitOf: tickers and percentages only", !/1500000|8000000|2000000|baseValue/.test(JSON.stringify(SP)), JSON.stringify(SP));

console.log("== baseValue: what the percentages are measured against, in baht ==");
t("mode pm: held stocks + the cash entered on the PM page (6,000,000 + 2,000,000 = 8,000,000)", V.baseValue === 8000000 && V.base === "pm");
t("…a weight × baseValue is that stock's market value again (META 18.75% × 8,000,000 = 1,500,000)", near(pos(V, "META").weightPct / 100 * V.baseValue, 1500000));
t("base \"editor\": the Quarterly Editor's foreign-stock total (7,500,000)", VE.baseValue === 7500000);
t("…never less than the stocks themselves: the Editor says 4,000,000, the stocks are worth 6,000,000 → 6,000,000", VS.baseValue === 6000000);
t("base \"stocks\" (no document): the held stocks' own total (6,000,000)", view(ROWS, null).baseValue === 6000000 && view(ROWS, null).base === "stocks");
t("cash entered as 0: the stocks are the whole value (6,000,000)", view(ROWS, ps(0)).baseValue === 6000000);
t("nothing held, the Editor has a total: that total is still the value there is to invest (5,000,000) — everything in cash", (function () { var v = view([], ps(2000000)); return v.positions.length === 0 && v.baseValue === 5000000; })());
t("no value anywhere → null, never 0 (the page then shows weights only)", view([h("META", 0), h("PLTR", null)], null).baseValue === null && view([], null).baseValue === null && view(null, {}).baseValue === null);
t("text values add up as numbers (\"1500000\" + 500000 = 2,000,000)", view([h("META", "1500000"), h("PLTR", 500000)], null).baseValue === 2000000);
console.log("== investedValue · cashValue: the two baht figures AI Portfolio Manager prints (round six) ==");
// portfolio-manager-page.js buildInputs: "ลงทุน " + baht(flagSum) · cash = sleeve.cash (mode pm) else max(0, gross − flagSum)
t("mode pm: ลงทุน = the held stocks (6,000,000) · เงินสดพร้อมวาง = the cash entered on that page (2,000,000)", V.investedValue === 6000000 && V.cashValue === 2000000, V);
t("…invested + cash = baseValue, and cashPct is cashValue ÷ baseValue (25%)", V.investedValue + V.cashValue === V.baseValue && near(V.cashValue / V.baseValue * 100, V.cashPct));
t("mode pm, cash entered as 0 → cashValue 0 (not null) · investedValue 6,000,000", (function () { var v = view(ROWS, ps(0)); return v.cashValue === 0 && v.investedValue === 6000000; })());
t("base \"editor\": cash = the Editor's total − the held stocks (7,500,000 − 6,000,000 = 1,500,000) — PM's \"เงินสดใน sleeve\"", VE.investedValue === 6000000 && VE.cashValue === 1500000, VE);
t("…the Editor's total below the stocks (4,000,000 < 6,000,000) → cash 0, never negative", VS.cashValue === 0 && VS.investedValue === 6000000, VS);
t("base \"stocks\" (no document): invested is known (6,000,000), cash is not (null — as cashPct)", (function () { var v = view(ROWS, null); return v.investedValue === 6000000 && v.cashValue === null && v.cashPct === null; })());
t("the cash amount entered on the PM page is used as entered, not re-derived (a negative market value among the rows does not move it)", (function () {
  var v = view([h("META", 1000000), h("PLTR", -50)], ps(400000)); return v.base === "pm" && v.cashValue === 400000 && near(v.cashPct, 400000 / 1400000 * 100);
})(), view([h("META", 1000000), h("PLTR", -50)], ps(400000)));
t("nothing held: no invested amount (0) and cash unknown (null), like cashPct", (function () { var v = view([], ps(2000000)); return v.investedValue === 0 && v.cashValue === null; })());
t("text values add up as numbers for investedValue too (\"1500000\" + 500000)", view([h("META", "1500000"), h("PLTR", 500000)], null).investedValue === 2000000);
console.log("== sharesOf: share counts for the real vs system comparison (2026-12-19) ==");
// the same rows as viewOf, with what the comparison needs to value them: share counts and baht values
var SROWS = [h("AMD", 50000, { quantity: "10" }), h("GOOGL", 20000, { quantity: 2 }), h("GOOG", 30000, { quantity: 3 }), h("7203.T", 9000, { quantity: 5 }),
  h("SGOV", 350000, { quantity: 100 }), h("NVDA", 40000, { quantity: null }), h("PTT.BK", 7000, { quantity: 4 }), h("BAD", 1000, { quantity: "1e2" }),
  h("AMD", 99999, { quantity: 999 }), h("BLANK", 1000, { quantity: " " }), h("WATCHED", 0, { quantity: 1, isHolding: false }), h("BTCUSD", 5000, { quantity: 1, portfolioBucket: "foreign-stock" })];
var SH = typeof PM.sharesOf === "function" ? PM.sharesOf(SROWS, ps(2000000), { now: NOW }) : null;
function shOf(tk) { return SH ? SH.holdings.filter(function (x) { return x.ticker === tk; })[0] : null; }
t("sharesOf exists", !!SH, typeof PM.sharesOf);
t("sharesOf: AMD 10 shares (text \"10\" read as a number) · ฿50,000 · priced in USD · the first AMD row wins (dedupe like viewOf)", !!SH && JSON.stringify(shOf("AMD")) === JSON.stringify({ ticker: "AMD", quantity: 10, valueThb: 50000, priced: true }), SH);
t("sharesOf: GOOGL folds into GOOG — 2 + 3 = 5 shares · ฿20,000 + ฿30,000 · one row", !!SH && shOf("GOOG").quantity === 5 && shOf("GOOG").valueThb === 50000 && SH.holdings.filter(function (x) { return x.ticker === "GOOGL"; }).length === 0, SH);
t("sharesOf: a symbol with an exchange suffix (7203.T) is not priced in USD", !!SH && shOf("7203.T").priced === false && shOf("7203.T").quantity === 5, SH);
t("sharesOf: a symbol ending in USD is not priced in USD either", !!SH && shOf("BTCUSD").priced === false, SH);
t("sharesOf: SGOV is listed as it is (the comparison folds it into cash)", !!SH && shOf("SGOV").quantity === 100 && shOf("SGOV").priced === true, SH);
t("sharesOf: no quantity → null (never 0) · the value stays", !!SH && shOf("NVDA").quantity === null && shOf("NVDA").valueThb === 40000, SH);
t("sharesOf: \"1e2\" and \" \" are not numbers → null", !!SH && shOf("BAD").quantity === null && shOf("BLANK").quantity === null, SH);
t("sharesOf: Thai stocks (.BK) and rows not held are left out", !!SH && !shOf("PTT.BK") && !shOf("WATCHED"), SH);
t("sharesOf: cashThb = the cash viewOf works out (mode pm: 2,000,000 as entered)", !!SH && SH.cashThb === PM.viewOf(SROWS, ps(2000000), { now: NOW }).cashValue && SH.cashThb === 2000000, SH);
t("sharesOf: cash unknown → null (base \"stocks\")", typeof PM.sharesOf === "function" && PM.sharesOf(SROWS, null, { now: NOW }).cashThb === null);
// final review I1: when PM falls back to the Editor (the quarter ended on the calendar, or the cash was never entered) its
// cash is what the Editor's total leaves over the stocks — a plug that moves against every price move, not cash.
// The comparison takes PM's cash only as entered on the PM page (base "pm"); otherwise null, and says which base it was.
var SHQ = typeof PM.sharesOf === "function" ? PM.sharesOf(SROWS, ps(2000000, 7500000, "2026-Q3"), { now: NOW }) : null;
t("final review I1: base \"editor\" (quarter ended) → cashThb null — the Editor's leftover is not cash · cashBase says \"editor\" · the share counts stay",
  !!SHQ && SHQ.cashThb === null && SHQ.cashBase === "editor" && SHQ.holdings.length === SH.holdings.length, SHQ && { cashThb: SHQ.cashThb, cashBase: SHQ.cashBase });
t("…base \"pm\" → cashBase \"pm\" with the cash as entered", !!SH && SH.cashBase === "pm" && SH.cashThb === 2000000, SH && SH.cashBase);
t("sharesOf: rows that are not an array → no holdings", typeof PM.sharesOf === "function" && PM.sharesOf(null, null).holdings.length === 0);
t("sharesOf does not change the rows it is given", typeof PM.sharesOf === "function" && (function () { var r = JSON.parse(JSON.stringify(SROWS)); PM.sharesOf(r, ps(2000000), { now: NOW }); return JSON.stringify(r) === JSON.stringify(SROWS); })());

t("the version says sdtpm-4", PM.VERSION === "sdtpm-4");
t("the same input gives the same output", JSON.stringify(view(ROWS, ps(2000000))) === JSON.stringify(V));
t("CASH_LIKE is SGOV only", JSON.stringify(PM.CASH_LIKE) === JSON.stringify(["SGOV"]));

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
