// System Daily Trading — real fills, round trips and their profit (public/system-trading-ledger.js)
//   node scripts/system-trading-ledger-test.js
// Spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md ("Seventh round"). What must stay true:
//   · a fill is one Decision Journal trade tagged source "sdt", carrying the baht the broker actually took / paid (thb)
//   · one "ไม้" = a round trip: from the first buy until the shares are back to 0 — REDUCE / top-ups inside it
//   · a closed round trip's profit is exactly the baht in minus the baht out · an open one adds an estimate at the
//     latest close × today's USD/THB, and an unknown price makes the whole floating sum unknown (never a partial sum)
//   · the win rate counts closed round trips only
//   · against the signal: price slip (+ = worse) and size (baht ÷ what the system said) · "the system, exactly":
//     the same decisions at the signal's close and the system's sizes
//   · nothing that is not a number becomes 0
// Made-up fills; no network.
"use strict";
var path = require("path");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600) : "")); }
}
function near(a, b, eps) { return typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= (eps == null ? 1e-6 : eps); }
var L = null;
try { L = require(path.join(PUB, "system-trading-ledger.js")); } catch (e) { L = null; }
if (!L) {
  t("public/system-trading-ledger.js loads", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}
var DJ = require(path.join(PUB, "decision-journal-engine.js"));

var seq = 0;
function tr(id, date, side, qty, price, thb, extra) {
  seq++;
  var o = { id: id, createdAt: "2026-12-01T00:00:" + (seq < 10 ? "0" : "") + seq + ".000Z", updatedAt: "2026-12-01T00:00:00.000Z",
    date: date, symbol: "AAA", side: side, qty: qty, price: price, currency: "USD", fee: 0, note: "", entryId: null,
    source: "sdt", thb: thb, signal: null };
  if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
  return o;
}
function sig(close, shares, thb, action, date) { return { date: date || "2026-11-30", close: close, action: action || "BUY", thb: thb == null ? null : thb, shares: shares == null ? null : shares }; }
function run(trades, opts) { return L.cycles(trades, opts || {}); }

// ---- 1. the module
t("VERSION is sdtl-3 (2026-12-24: baht-only fills · 2026-12-26: dipsOf)", L.VERSION === "sdtl-3", L.VERSION);
t("exports cycles · check · untagged · isSdt", typeof L.cycles === "function" && typeof L.check === "function" && typeof L.untagged === "function" && typeof L.isSdt === "function");

// ---- 2. one closed round trip = baht in − baht out, exactly
(function () {
  var r = run([tr("t1", "2026-12-01", "buy", 10, 100, 34000), tr("t2", "2026-12-10", "sell", 10, 110, 37000)]);
  var c = r.cycles[0];
  t("one round trip", r.cycles.length === 1, r.cycles.length);
  t("closed · start 12-01 · end 12-10", c && c.open === false && c.start === "2026-12-01" && c.end === "2026-12-10", c);
  t("pnl ฿3,000 = 37,000 − 34,000", c && c.pnlThb === 3000, c && c.pnlThb);
  t("pnl % = 3,000 ÷ 34,000 (baht bought)", c && near(c.pnlPct, 3000 / 34000 * 100), c && c.pnlPct);
  t("bought / sold / held", c && c.boughtThb === 34000 && c.soldThb === 37000 && c.qty === 0, c);
  t("closed: unrealized 0, realized = pnl", c && c.unrealizedThb === 0 && c.realizedThb === 3000, c);
  t("two fills listed in order", c && c.fills.length === 2 && c.fills[0].id === "t1" && c.fills[1].id === "t2", c && c.fills);
})();

// ---- 3. a Scale Out round trip: buy · reduce half · top up · sell all = one ไม้
(function () {
  var r = run([
    tr("a", "2026-12-01", "buy", 10, 100, 34000),
    tr("b", "2026-12-05", "sell", 5, 105, 17800),
    tr("c", "2026-12-08", "buy", 3, 108, 11100),
    tr("d", "2026-12-12", "sell", 8, 112, 30500)
  ]);
  var c = r.cycles[0];
  t("scale out: still one round trip", r.cycles.length === 1 && c.fills.length === 4, r.cycles.length);
  t("scale out: pnl = (17,800 + 30,500) − (34,000 + 11,100) = ฿3,200", c && near(c.pnlThb, 3200), c && c.pnlThb);
  t("scale out: % on all the baht bought (45,100)", c && near(c.pnlPct, 3200 / 45100 * 100), c && c.pnlPct);
})();

// ---- 4. an open round trip: an estimate at the latest close × today's rate
(function () {
  var r = run([tr("o1", "2026-12-01", "buy", 10, 100, 34000)], { prices: { AAA: { close: 120, date: "2026-12-16" } }, fx: 34.5 });
  var c = r.cycles[0];
  t("open", c && c.open === true && c.end === null && c.qty === 10, c);
  t("mark = 10 × 120 × 34.5 = ฿41,400", c && near(c.markThb, 41400), c && c.markThb);
  t("unrealized ฿7,400 · pnl ฿7,400", c && near(c.unrealizedThb, 7400) && near(c.pnlThb, 7400), c);
  t("the price it was marked at travels with it", c && c.price && c.price.close === 120 && c.price.date === "2026-12-16", c && c.price);
})();

// ---- 5. open after a partial sell: realized by average baht cost, the rest floating
(function () {
  var r = run([tr("p1", "2026-12-01", "buy", 10, 100, 34000), tr("p2", "2026-12-04", "sell", 4, 104, 15000)],
    { prices: { AAA: { close: 110, date: "2026-12-16" } }, fx: 34 });
  var c = r.cycles[0];
  t("partial: realized = 15,000 − 34,000 × 4/10 = ฿1,400", c && near(c.realizedThb, 1400), c && c.realizedThb);
  t("partial: 6 left costing ฿20,400", c && near(c.qty, 6) && near(c.costThb, 20400), c);
  t("partial: floating = 6 × 110 × 34 − 20,400 = ฿2,040", c && near(c.unrealizedThb, 2040), c && c.unrealizedThb);
  t("partial: pnl = 1,400 + 2,040", c && near(c.pnlThb, 3440), c && c.pnlThb);
})();

// ---- 6. unknown price or rate → floating unknown, and so is the total — never a partial sum
(function () {
  var trades = [
    tr("u1", "2026-12-01", "buy", 10, 100, 34000),
    tr("u2", "2026-12-01", "buy", 5, 50, 8500, { symbol: "BBB" }),
    tr("u3", "2026-11-01", "buy", 2, 10, 680, { symbol: "CCC" }), tr("u4", "2026-11-10", "sell", 2, 12, 800, { symbol: "CCC" })
  ];
  var r = run(trades, { prices: { AAA: { close: 110, date: "2026-12-16" } }, fx: 34 });
  var bbb = r.cycles.filter(function (c) { return c.ticker === "BBB"; })[0];
  t("no price: that round trip's floating and pnl are null", bbb && bbb.unrealizedThb === null && bbb.pnlThb === null && bbb.pnlPct === null, bbb);
  t("no price: summary floating null, total null", r.summary.unrealizedThb === null && r.summary.totalThb === null, r.summary);
  t("no price: realized still counted (฿120 from CCC)", near(r.summary.realizedThb, 120), r.summary.realizedThb);
  [0, -1, "34", null, NaN, undefined, [], {}].forEach(function (fx) {
    var x = run([tr("f1", "2026-12-01", "buy", 1, 100, 3400)], { prices: { AAA: { close: 110, date: "2026-12-16" } }, fx: fx });
    t("rate " + JSON.stringify(fx) + " is not a rate → floating null", x.cycles[0].unrealizedThb === null && x.cycles[0].markThb === null, x.cycles[0]);
  });
  [0, -5, "110", null, NaN].forEach(function (close) {
    var x = run([tr("g1", "2026-12-01", "buy", 1, 100, 3400)], { prices: { AAA: { close: close, date: "2026-12-16" } }, fx: 34 });
    t("close " + JSON.stringify(close) + " is not a price → floating null", x.cycles[0].unrealizedThb === null, x.cycles[0]);
  });
  var none = run([tr("n1", "2026-12-01", "buy", 1, 100, 3400), tr("n2", "2026-12-02", "sell", 1, 101, 3500)]);
  t("nothing open: floating 0, total = realized", none.summary.unrealizedThb === 0 && none.summary.totalThb === 100, none.summary);
})();

// ---- 7. a new round trip after the shares went back to 0
(function () {
  var r = run([tr("r1", "2026-11-01", "buy", 4, 50, 6800), tr("r2", "2026-11-20", "sell", 4, 55, 7400), tr("r3", "2026-12-01", "buy", 2, 60, 4100)]);
  t("two round trips of one stock", r.cycles.length === 2, r.cycles.length);
  t("first closed (+฿600), second open", r.cycles[0].open === false && r.cycles[0].pnlThb === 600 && r.cycles[1].open === true, r.cycles);
})();

// ---- 8. same day: the order they were typed in (createdAt) — unless that would sell what is not held yet, then buys first
(function () {
  var s = tr("s1", "2026-12-03", "sell", 3, 101, 10300);
  var b = tr("b1", "2026-12-03", "buy", 3, 100, 10200);
  var r = run([s, b]);
  t("same day: a sell typed before its buy (typed order would oversell) still closes the buy — buys first", r.cycles.length === 1 && r.cycles[0].open === false && !r.cycles[0].oversold && r.warnings.length === 0, r);
  // the review's case: sold out at 14:31, bought back at 15:40 the same day — two round trips, not one
  var o1 = tr("o1", "2026-12-01", "buy", 10, 100, 34000);
  var o2 = tr("o2", "2026-12-10", "sell", 10, 109, 37000, { createdAt: "2026-12-10T14:31:00.000Z" });
  var o3 = tr("o3", "2026-12-10", "buy", 5, 106, 18000, { createdAt: "2026-12-10T15:40:00.000Z" });
  var r2 = run([o3, o1, o2]);
  t("same day: sold out then bought back (typed in that order) → the closed round trip (+฿3,000, a win) and a new one costing ฿18,000",
    r2.cycles.length === 2 && r2.cycles[0].open === false && r2.cycles[0].pnlThb === 3000 && r2.cycles[1].open === true && r2.cycles[1].costThb === 18000 && r2.summary.wins === 1 && r2.warnings.length === 0, r2.cycles);
  var list = [tr("x3", "2026-12-02", "sell", 1, 1, 1), tr("x1", "2026-12-01", "buy", 1, 1, 1), tr("x2", "2026-12-02", "buy", 1, 1, 1), tr("x4", "2026-12-02", "sell", 1, 1, 1)];
  var mine = L._internal.sorted(list).map(function (f) { return f.id; });
  t("order: date · then the typed order when it holds (x1 · x3 sells the 1 held · x2 · x4)", JSON.stringify(mine) === JSON.stringify(["x1", "x3", "x2", "x4"]), mine);
  // two stocks on one day do not decide each other's order
  var other = tr("y1", "2026-12-02", "buy", 1, 1, 1, { symbol: "BBB" });
  var withOther = L._internal.sorted(list.concat([other])).filter(function (f) { return f.ticker === "AAA"; }).map(function (f) { return f.id; });
  t("…another stock's fills on the same day change nothing", JSON.stringify(withOther) === JSON.stringify(["x1", "x3", "x2", "x4"]), withOther);
})();

// ---- 9. fractional dust is zero
(function () {
  var r = run([tr("d1", "2026-12-01", "buy", 0.3, 100, 1000), tr("d2", "2026-12-02", "buy", 0.6, 100, 2000), tr("d3", "2026-12-03", "sell", 0.9, 101, 3050)]);
  t("0.3 + 0.6 sold as 0.9 closes the round trip", r.cycles.length === 1 && r.cycles[0].open === false && !r.cycles[0].oversold, r.cycles);
})();

// ---- 10. selling more than held (edited elsewhere): counted up to what was held, flagged, warned
(function () {
  var r = run([tr("v1", "2026-12-01", "buy", 5, 100, 17000), tr("v2", "2026-12-05", "sell", 6, 110, 22000)]);
  var c = r.cycles[0];
  t("oversell: flagged, closed", c && c.oversold === true && c.open === false, c);
  t("oversell: only 5/6 of the baht counts", c && near(c.soldThb, 22000 * 5 / 6) && near(c.pnlThb, 22000 * 5 / 6 - 17000), c);
  t("oversell: warned", r.warnings.length === 1 && /AAA/.test(r.warnings[0]), r.warnings);
  var lone = run([tr("w1", "2026-12-05", "sell", 1, 110, 3700)]);
  t("a sell with nothing held: no round trip, warned", lone.cycles.length === 0 && lone.warnings.length === 1, lone);
})();

// ---- 11. broken fills are skipped with a warning — never read as 0 · deleted / untagged ones skipped silently
(function () {
  var bad = [
    tr("e1", "2026-12-01", "buy", 1, 100, null), tr("e2", "2026-12-01", "buy", 1, 100, 0), tr("e3", "2026-12-01", "buy", 1, 100, ""),
    tr("e4", "2026-12-01", "buy", "", 100, 3400), tr("e5", "2026-12-01", "buy", " ", 100, 3400), tr("e6", "2026-12-01", "buy", [], 100, 3400),
    tr("e7", "2026-12-01", "buy", 1, NaN, 3400), tr("e8", "2026-12-01", "buy", 1, 0, 3400), tr("e9", "2026-13-01", "buy", 1, 100, 3400),
    tr("e10", "2026-12-01", "hold", 1, 100, 3400), tr("e11", "2026-12-01", "buy", -1, 100, 3400), tr("e12", "2026-12-01", "buy", 1, 100, " "),
    tr("e13", "2026-12-01", "buy", 1, 100, {}), tr("e14", "2026-12-01", "buy", 1, 100, 3400, { symbol: "  " }), tr("", "2026-12-01", "buy", 1, 100, 3400)
  ];
  var r = run(bad);
  t("15 broken fills → no round trip", r.cycles.length === 0, r.cycles);
  t("15 broken fills → 15 warnings", r.warnings.length === 15, r.warnings);
  var quiet = run([tr("q1", "2026-12-01", "buy", 1, 100, 3400, { deletedAt: "2026-12-02T00:00:00.000Z" }), tr("q2", "2026-12-01", "buy", 1, 100, 3400, { source: undefined }),
    tr("q3", "2026-12-01", "buy", 1, 100, 3400, { source: "journal" }), null, 5, "x"]);
  t("deleted / untagged / not objects: skipped without a warning", quiet.cycles.length === 0 && quiet.warnings.length === 0, quiet);
  var strings = run([tr("k1", "2026-12-01", "buy", "10", "100", "34000"), tr("k2", "2026-12-02", "sell", "10", "110", "37000")]);
  t("numbers written as text still count (the journal's rule)", strings.cycles.length === 1 && strings.cycles[0].pnlThb === 3000, strings.cycles);
  // text that only a programmer reads as a number (hex · exponent · Infinity) is not a share count or a price
  var odd = run([tr("h1", "2026-12-01", "buy", "0x10", 100, 3400), tr("h2", "2026-12-01", "buy", 2, "1e2", 6800), tr("h3", "2026-12-01", "buy", 2, 100, "Infinity"),
    tr("h4", "2026-12-01", "buy", 2, 100, 6800, { signal: { date: "2026-11-30", close: "1e2", action: "BUY", thb: "0x10", shares: "0x2" } })]);
  t("\"0x10\" shares · a \"1e2\" price · \"Infinity\" baht → warned and not counted (never 16 · 100 · ∞)", odd.warnings.length === 3 && odd.cycles.length === 1 && odd.cycles[0].fills.length === 1, odd.warnings);
  t("…and a signal whose close is \"1e2\" is no signal (no slip made up from it)", odd.cycles[0].fills[0].signal === null && odd.cycles[0].fills[0].slipPct === null, odd.cycles[0].fills[0]);
  t("…plain decimals with spaces or a leading dot still count (\" 2.5 \" · \".5\")", L._internal.toNum(" 2.5 ") === 2.5 && L._internal.toNum(".5") === 0.5 && L._internal.toNum("-3") === -3 && L._internal.toNum("1e2") === null && L._internal.toNum("0x10") === null && L._internal.toNum("1,000") === null);
})();

// ---- 12. the win rate counts closed round trips only
(function () {
  var r = run([
    tr("w1", "2026-11-01", "buy", 1, 100, 3400), tr("w2", "2026-11-05", "sell", 1, 110, 6400),
    tr("l1", "2026-11-01", "buy", 1, 100, 3400, { symbol: "BBB" }), tr("l2", "2026-11-05", "sell", 1, 90, 2900, { symbol: "BBB" }),
    tr("z1", "2026-11-01", "buy", 1, 100, 3400, { symbol: "CCC" }), tr("z2", "2026-11-05", "sell", 1, 100, 3400, { symbol: "CCC" }),
    tr("o1", "2026-12-01", "buy", 1, 100, 3400, { symbol: "DDD" })
  ], { prices: { DDD: { close: 200, date: "2026-12-16" } }, fx: 34 });
  var s = r.summary;
  t("closed 3 · won 1 · lost 1 · flat 1 · open 1", s.closed === 3 && s.wins === 1 && s.losses === 1 && s.flats === 1 && s.open === 1, s);
  t("avg win +฿3,000 (+88.2%) · avg loss −฿500 (−14.7%)", s.avgWinThb === 3000 && near(s.avgWinPct, 3000 / 3400 * 100) && s.avgLossThb === -500 && near(s.avgLossPct, -500 / 3400 * 100), s);
  var none = run([tr("o2", "2026-12-01", "buy", 1, 100, 3400)]);
  t("no closed round trip: averages null", none.summary.closed === 0 && none.summary.avgWinThb === null && none.summary.avgLossThb === null, none.summary);
})();

// ---- 13. against the signal: price slip (+ = worse) and size
(function () {
  var r = run([
    tr("s1", "2026-12-01", "buy", 9, 101, 30600, { signal: sig(100, 10, 34000, "BUY") }),
    tr("s2", "2026-12-05", "sell", 4, 109, 14900, { signal: sig(110, 4.5, 16000, "REDUCE") }),
    tr("s3", "2026-12-09", "sell", 5, 111, 18900, { signal: sig(110, 5, 18000, "SELL") })
  ]);
  var f = r.cycles[0].fills;
  t("buy 101 vs signal 100 → +1% (paid more)", near(f[0].slipPct, 1), f[0].slipPct);
  t("sell 109 vs signal 110 → +0.909% (got less)", near(f[1].slipPct, (1 - 109 / 110) * 100), f[1].slipPct);
  t("sell 111 vs signal 110 → −0.909% (got more)", near(f[2].slipPct, (1 - 111 / 110) * 100), f[2].slipPct);
  t("size: ฿30,600 of the ฿34,000 the system said = 0.9", near(f[0].sizeRatio, 0.9), f[0].sizeRatio);
  t("summary: buys avg +1% (1) · sells avg 0 (2)", near(r.summary.buySlipPct, 1) && r.summary.buySlipN === 1 && near(r.summary.sellSlipPct, 0) && r.summary.sellSlipN === 2, r.summary);
  t("summary: avg size of the three", near(r.summary.sizeRatio, (0.9 + 14900 / 16000 + 18900 / 18000) / 3) && r.summary.sizeN === 3, r.summary);
  var bare = run([tr("n1", "2026-12-01", "buy", 1, 100, 3400), tr("n2", "2026-12-01", "buy", 1, 100, 3400, { signal: { close: 0 } }), tr("n3", "2026-12-01", "buy", 1, 100, 3400, { signal: { close: "x", thb: 5 } })]);
  t("no signal / a signal without a price: no slip, no size, not averaged", bare.cycles[0].fills.every(function (x) { return x.slipPct === null && x.sizeRatio === null; }) && bare.summary.buySlipPct === null && bare.summary.sizeRatio === null, bare.cycles[0].fills);
  var noThb = run([tr("m1", "2026-12-01", "buy", 1, 101, 3400, { signal: sig(100, null, null) })]);
  t("a signal price without the system's baht: slip yes, size no", near(noThb.cycles[0].fills[0].slipPct, 1) && noThb.cycles[0].fills[0].sizeRatio === null, noThb.cycles[0].fills[0]);
})();

// ---- 14. the system, exactly — same decisions, the signal's price, the system's size
(function () {
  var r = run([
    tr("x1", "2026-12-01", "buy", 10, 101, 34300, { signal: sig(100, 12, 40800) }),
    tr("x2", "2026-12-09", "sell", 10, 109, 37100, { signal: sig(110, 10, 37400, "SELL") })
  ]);
  var e = r.cycles[0].exact;
  t("actual (price only, USD): 10 × (109 − 101) = $80 · 7.92%", e && near(e.actual.pnlUsd, 80) && near(e.actual.pct, 80 / 1010 * 100), e && e.actual);
  t("at the signal's price: 10 × (110 − 100) = $100 · 10%", e && near(e.atSignal.pnlUsd, 100) && near(e.atSignal.pct, 10), e && e.atSignal);
  t("the system: 12 × (110 − 100) = $120 · 10%", e && near(e.system.pnlUsd, 120) && near(e.system.pct, 10), e && e.system);
  t("price cost −$20 · size −$20", e && near(e.priceEffectUsd, -20) && near(e.sizeEffectUsd, -20), e);
  var so = run([
    tr("y1", "2026-12-01", "buy", 10, 100, 34000, { signal: sig(100, 8, 27200) }),
    tr("y2", "2026-12-05", "sell", 5, 105, 17800, { signal: sig(104, 4, 14000, "REDUCE") }),
    tr("y3", "2026-12-08", "buy", 3, 108, 11100, { signal: sig(107, 2, 7300, "BUY") }),
    tr("y4", "2026-12-12", "sell", 8, 112, 30500, { signal: sig(113, 8, 30700, "SELL") })
  ]);
  var es = so.cycles[0].exact;
  // the system's sells are the same fraction of its own holding: half of 8 at 104, then all 6 at 113
  t("scale out, the system: (4 × 104 + 6 × 113) − (8 × 100 + 2 × 107) = $80 on $1,014", es && near(es.system.pnlUsd, 80) && near(es.system.pct, 80 / 1014 * 100), es && es.system);
  var gap = run([tr("z1", "2026-12-01", "buy", 1, 100, 3400, { signal: sig(100, 1, 3400) }), tr("z2", "2026-12-02", "sell", 1, 110, 3700)]);
  t("one fill without a signal: no comparison", gap.cycles[0].exact === null, gap.cycles[0].exact);
  var noSize = run([tr("h1", "2026-12-01", "buy", 1, 101, 3400, { signal: sig(100, null, null) }), tr("h2", "2026-12-02", "sell", 1, 110, 3700, { signal: sig(111, null, null, "SELL") })]);
  t("signal prices but no system size: at-signal yes, system no", noSize.cycles[0].exact && noSize.cycles[0].exact.atSignal && noSize.cycles[0].exact.system === null && noSize.cycles[0].exact.sizeEffectUsd === null, noSize.cycles[0].exact);
  var open = run([tr("j1", "2026-12-01", "buy", 2, 101, 6900, { signal: sig(100, 3, 10200) })], { prices: { AAA: { close: 120, date: "2026-12-16" } }, fx: 34 });
  var eo = open.cycles[0].exact;
  t("open: all three marked at the latest close (2 × 19 · 2 × 20 · 3 × 20)", eo && near(eo.actual.pnlUsd, 38) && near(eo.atSignal.pnlUsd, 40) && near(eo.system.pnlUsd, 60), eo);
  var openNoPx = run([tr("j2", "2026-12-01", "buy", 2, 101, 6900, { signal: sig(100, 3, 10200) })]);
  t("open without a price: no comparison", openNoPx.cycles[0].exact === null, openNoPx.cycles[0].exact);
})();

// ---- 15. checking a fill before it is saved
(function () {
  var base = [tr("c1", "2026-12-01", "buy", 5, 100, 17000)];
  var over = L.check(base, tr("c2", "2026-12-05", "sell", 6, 110, 22000));
  t("check: sell 6 of 5 → refused, 5 held", over.ok === false && over.why === "oversell" && near(over.held, 5), over);
  var all = L.check(base, tr("c3", "2026-12-05", "sell", 5, 110, 18000));
  t("check: sell exactly what is held → ok", all.ok === true, all);
  var later = L.check(base.concat([tr("c4", "2026-12-05", "sell", 5, 110, 18000)]), tr("c1", "2026-12-01", "buy", 3, 100, 10200));
  t("check: editing a buy smaller so a later sell oversells → refused", later.ok === false && later.why === "breaks-later", later);
  var broken = L.check(base, tr("c5", "2026-12-05", "sell", "", 110, 18000));
  t("check: a broken fill → invalid", broken.ok === false && broken.why === "invalid", broken);
  var nothing = L.check([], tr("c6", "2026-12-05", "sell", 1, 110, 3700));
  t("check: sell with nothing held → oversell, 0 held", nothing.ok === false && nothing.why === "oversell" && nothing.held === 0, nothing);
  var heldNow = L.check(base, tr("c7", "2026-12-06", "buy", 1, 100, 3400));
  t("check: a buy is ok", heldNow.ok === true, heldNow);
})();

// ---- 16. tickers, inputs, purity
(function () {
  var g = run([tr("g1", "2026-12-01", "buy", 1, 100, 3400, { symbol: " googl " }), tr("g2", "2026-12-02", "sell", 1, 101, 3500, { symbol: "GOOG" })]);
  t("GOOGL is GOOG (as the watchlist keeps it)", g.cycles.length === 1 && g.cycles[0].ticker === "GOOG" && g.cycles[0].open === false, g.cycles);
  [null, undefined, "x", 5, {}].forEach(function (v) {
    var x = L.cycles(v, null);
    t("cycles(" + JSON.stringify(v) + ") → empty, no throw", x && x.cycles.length === 0 && x.warnings.length === 0 && x.summary.closed === 0, x);
  });
  var input = [tr("p1", "2026-12-01", "buy", 10, 100, 34000, { signal: sig(100, 10, 34000) }), tr("p2", "2026-12-04", "sell", 4, 104, 15000)];
  var before = JSON.stringify(input);
  run(input, { prices: { AAA: { close: 110, date: "2026-12-16" } }, fx: 34 });
  t("does not change what it was given", JSON.stringify(input) === before);
  var order = run([tr("o1", "2026-12-05", "buy", 1, 1, 1, { symbol: "ZZZ" }), tr("o2", "2026-12-01", "buy", 1, 1, 1, { symbol: "MMM" }), tr("o3", "2026-12-01", "buy", 1, 1, 1, { symbol: "AAA" })]);
  t("round trips in order of start, then ticker", order.cycles.map(function (c) { return c.ticker; }).join() === "AAA,MMM,ZZZ", order.cycles.map(function (c) { return c.ticker; }));
  t("isSdt: tagged and not deleted", L.isSdt({ source: "sdt" }) && !L.isSdt({ source: "sdt", deletedAt: "x" }) && !L.isSdt({}) && !L.isSdt(null));
  var total = run([tr("a1", "2026-11-01", "buy", 1, 100, 3000), tr("a2", "2026-11-02", "sell", 1, 110, 3300), tr("a3", "2026-12-01", "buy", 1, 100, 2000, { symbol: "BBB" })],
    { prices: { BBB: { close: 80, date: "2026-12-16" } }, fx: 20 });
  t("summary: total = realized + floating · % on all the baht bought", total.summary.realizedThb === 300 && near(total.summary.unrealizedThb, -400) && near(total.summary.totalThb, -100) && near(total.summary.totalPct, -100 / 5000 * 100), total.summary);
})();

// ---- 17. fills in the journal not yet counted as the system's
(function () {
  var list = [
    { id: "j1", date: "2026-12-01", symbol: "AMZN", side: "buy", qty: 1, price: 200, currency: "USD" },
    { id: "j2", date: "2026-12-01", symbol: "AMZN", side: "buy", qty: 1, price: 200, currency: "USD", source: "sdt", thb: 6800 },
    { id: "j3", date: "2026-12-01", symbol: "PTT", side: "buy", qty: 100, price: 34, currency: "THB" },
    { id: "j4", date: "2026-12-01", symbol: "XYZ", side: "buy", qty: 1, price: 10, currency: "USD" },
    { id: "j5", date: "2026-12-01", symbol: "googl", side: "sell", qty: 1, price: 150 },
    { id: "j6", date: "2026-12-01", symbol: "MSFT", side: "buy", qty: 1, price: 400, deletedAt: "2026-12-02T00:00:00.000Z" },
    null
  ];
  var u = L.untagged(list, ["AMZN", "GOOG", "MSFT"]).map(function (x) { return x.id; });
  t("untagged: watchlist stocks in USD, not tagged, not deleted (GOOGL → GOOG)", u.join() === "j1,j5", u);
  t("untagged: nothing to look at → []", L.untagged(null, ["AMZN"]).length === 0 && L.untagged(list, null).length === 0);
})();

// ---- 18. fills recorded in baht only (2026-12-24 · px "signal"): the price IS the signal's close — no price slip to tell
//   spec: docs/superpowers/specs/2026-12-24-sdt-fill-baht-pm-design.md · the user: "ใส่เป็นจำนวนเงินบาทไปเลย ไม่ต้องมีจำนวนหุ้น หรือ ราคาที่ได้"
(function () {
  var mark = { at: "2026-12-24T03:00:00.000Z", ticker: "AAA", side: "buy", thb: 3400, stock: 3400, cash: -3400, removed: false, created: true, missing: false };
  var b = tr("p1", "2026-12-02", "buy", 1, 100, 3400, { px: "signal", fx: 34, signal: sig(100, 1.2, 4000), pm: mark, pmWant: true });
  var s1 = tr("p2", "2026-12-05", "sell", 1, 110, 3700, { px: "signal", fx: 34, signal: sig(110, null, null, "SELL", "2026-12-04") });
  var res = L.cycles([b, s1]), f = res.cycles[0].fills;
  t("a baht-only fill: no price slip (its price is the signal's close — always 'at the signal', saying so means nothing) · the size against the system still counts (3,400 ÷ 4,000)",
    f[0].slipPct === null && f[1].slipPct === null && res.summary.buySlipN === 0 && res.summary.sellSlipN === 0 && res.summary.buySlipPct === null && near(f[0].sizeRatio, 0.85), f);
  t("…marked est on the fill view · its PM marker and pmWant come along (the card says whether it is in AI Portfolio Manager)",
    f[0].est === true && f[1].est === true && JSON.stringify(f[0].pm) === JSON.stringify(mark) && f[0].pmWant === true && f[1].pm === null && f[1].pmWant === null, f);
  t("…the round trip against the system: the price part cannot be told (priceReal false) — the size part still can", res.cycles[0].exact && res.cycles[0].exact.priceReal === false, res.cycles[0].exact);
  var real = L.cycles([tr("q1", "2026-12-02", "buy", 1, 101, 3400, { signal: sig(100, 1, 3400) }), tr("q2", "2026-12-05", "sell", 1, 110, 3700, { px: "signal", signal: sig(110, null, null, "SELL") })]);
  t("…one fill with a real price in the round trip → priceReal true · that fill keeps its slip (+1%)", real.cycles[0].exact.priceReal === true && near(real.cycles[0].fills[0].slipPct, 1) && real.cycles[0].fills[0].est === false, real.cycles[0].exact);
  t("…a marker that is not an object is no marker (pm null) · pmWant true / false as stored, anything else (absent: a fill from before) null", L.cycles([tr("r1", "2026-12-02", "buy", 1, 100, 3400, { pm: "yes", pmWant: "true" })]).cycles[0].fills[0].pm === null &&
    L.cycles([tr("r2", "2026-12-02", "buy", 1, 100, 3400, { pm: "yes", pmWant: "true" })]).cycles[0].fills[0].pmWant === null && L.cycles([tr("r3", "2026-12-02", "buy", 1, 100, 3400, { pmWant: false })]).cycles[0].fills[0].pmWant === false);
})();

// ---- 19. ขายหมด (all: true · 2026-12-24): sells what is held then — shares worked out from baht move when an earlier fill
//   is edited, and a sell-all must still close the round trip (the stored qty is only what was held when it was saved)
(function () {
  var b1 = tr("a1", "2026-12-02", "buy", 10, 100, 34000);
  var sAll = tr("a2", "2026-12-05", "sell", 10, 110, 37400, { all: true });
  var r0 = L.cycles([b1, sAll]);
  t("a sell-all of the 10 held closes the round trip (as any sell of 10 would)", r0.cycles.length === 1 && r0.cycles[0].open === false && r0.problems.length === 0, r0.cycles[0]);
  var b1b = tr("a1", "2026-12-02", "buy", 10.5, 100, 35700);
  var r1 = L.cycles([b1b, sAll]);
  t("…the buy edited to 10.5 shares → the sell-all sells 10.5, not its stored 10: closed, nothing left over · the fill shows 10.5 · profit on all of it (37,400 − 35,700)",
    r1.cycles[0].open === false && r1.cycles[0].fills[1].qty === 10.5 && r1.cycles[0].fills[1].usedQty === 10.5 && near(r1.cycles[0].pnlThb, 1700) && r1.problems.length === 0, r1.cycles[0]);
  var b1c = tr("a1", "2026-12-02", "buy", 9.5, 100, 32300);
  var r2 = L.cycles([b1c, sAll]);
  t("…edited down to 9.5 → it sells 9.5: no oversell, no problem", r2.cycles[0].open === false && r2.cycles[0].fills[1].qty === 9.5 && r2.cycles[0].fills[1].oversold === false && r2.problems.length === 0, r2);
  t("…check() lets that edit through (a plain sell of 10 after it would break)", L.check([b1, sAll], b1c).ok === true && L.check([b1, tr("a3", "2026-12-05", "sell", 10, 110, 37400)], b1c).why === "breaks-later",
    [L.check([b1, sAll], b1c), L.check([b1, tr("a3", "2026-12-05", "sell", 10, 110, 37400)], b1c)]);
  var late = tr("a4", "2026-12-07", "buy", 2, 120, 8160);
  var r3 = L.cycles([b1, sAll, late]);
  t("…a buy after the sell-all opens a new round trip (2 held) — the sell-all took only what was held before it", r3.cycles.length === 2 && r3.cycles[0].open === false && r3.cycles[1].open === true && r3.cycles[1].qty === 2, r3.cycles);
  var orphan = L.cycles([tr("a5", "2026-12-05", "sell", 3, 110, 11220, { all: true })]);
  t("…a sell-all with nothing held is still an orphan (said, not counted)", orphan.cycles.length === 0 && orphan.problems.length === 1 && orphan.problems[0].why === "orphan", orphan);
  t("…all only means something on a sell, and only when it is true (\"true\" · 1 · a buy with all: plain)",
    L.cycles([b1, tr("a6", "2026-12-05", "sell", 5, 110, 18700, { all: "true" })]).cycles[0].qty === 5 && L.cycles([b1, tr("a7", "2026-12-05", "sell", 5, 110, 18700, { all: 1 })]).cycles[0].qty === 5 &&
      L.cycles([tr("a8", "2026-12-02", "buy", 4, 100, 13600, { all: true })]).cycles[0].qty === 4);
  // review (2026-12-24): the card tells a marker that matches its fill from one PM got before an edit — the sell-all flag is part of that
  t("…the view of a fill says whether it is a sell-all (true on that sell · false on the buy and on a plain sell)",
    r0.cycles[0].fills[1].all === true && r0.cycles[0].fills[0].all === false && L.cycles([b1, tr("a9", "2026-12-05", "sell", 5, 110, 18700)]).cycles[0].fills[1].all === false, r0.cycles[0].fills);
})();

// ---------------------------------------------------------------- 2026-12-26: the dip tranches the fills hold
// (docs/superpowers/specs/2026-12-26-model7c-dip-design.md) — a fill from a DIP tile (signal.action "DIP") opens or adds to
// its stock's tranche · one from a DIPSELL tile closes it whole (baht fills never net the shares to exactly 0) · a sell that
// empties the stock closes it too · the dip part is never more than what is held · exits = the date each stock's last
// tranche closed (the reset)
console.log("== dipsOf (2026-12-26) ==");
(function () {
  t("dipsOf exists", typeof L.dipsOf === "function");
  if (typeof L.dipsOf !== "function") return;
  var d1 = tr("d1", "2026-12-01", "buy", 10, 100, 34000, { signal: sig(100, 10, 34000, "DIP", "2026-11-30") });
  var r1 = L.dipsOf([d1]);
  t("a DIP buy opens a tranche: its shares · its buy date · its baht cost · no exit yet", near(r1.open.AAA.shares, 10) && r1.open.AAA.since === "2026-12-01" && r1.open.AAA.costThb === 34000 && Object.keys(r1.exits).length === 0, r1);
  var d2 = tr("d2", "2026-12-03", "buy", 5, 90, 15300, { signal: sig(90, 5, 15300, "DIP", "2026-12-02") });
  var r2 = L.dipsOf([d1, d2]);
  t("a second DIP buy adds to it (the first buy date stays)", near(r2.open.AAA.shares, 15) && r2.open.AAA.since === "2026-12-01" && r2.open.AAA.costThb === 49300, r2.open.AAA);
  var s1 = tr("s1", "2026-12-10", "sell", 9.9, 120, 40000, { signal: sig(120, 10, 40000, "DIPSELL", "2026-12-09") });
  var r3 = L.dipsOf([d1, s1]);
  t("a DIPSELL closes the whole tranche even when its shares (from baht) are a little short · exit = its date", !r3.open.AAA && r3.exits.AAA === "2026-12-10", r3);
  var m1 = tr("m1", "2026-12-15", "buy", 20, 130, 88400, { signal: sig(130, 20, 88400, "TOPUP", "2026-12-14") });
  var m2 = tr("m2", "2026-12-20", "sell", 20, 110, 74800, { signal: sig(110, 20, 74800, "SELL", "2026-12-19") });
  var r4 = L.dipsOf([d1, m1, m2]);
  t("a main buy and a main sell of the same size leave the dip part alone", near(r4.open.AAA.shares, 10) && r4.open.AAA.since === "2026-12-01" && !r4.exits.AAA, r4);
  var all = tr("a1", "2026-12-20", "sell", 5, 110, 20000, { all: true, signal: sig(110, 30, 99000, "SELL", "2026-12-19") });
  var r5 = L.dipsOf([d1, m1, all]);
  t("a ขายหมด closes it (exit = its date)", !r5.open.AAA && r5.exits.AAA === "2026-12-20", r5);
  var big = tr("b1", "2026-12-20", "sell", 25, 110, 93500, { signal: sig(110, 25, 93500, "SELL", "2026-12-19") });
  var r6 = L.dipsOf([d1, m1, big]);
  t("a main sell that cuts into it: the dip part is never more than what is held (5 of 30 left) · its cost in step", near(r6.open.AAA.shares, 5) && near(r6.open.AAA.costThb, 17000), r6.open.AAA);
  var gone = tr("g1", "2026-12-04", "buy", 10, 100, 34000, { signal: sig(100, 10, 34000, "DIP", "2026-12-03"), deletedAt: "2026-12-05T00:00:00.000Z" });
  t("a deleted fill counts for nothing · no DIP fill at all → { open: {}, exits: {} } · junk → the same", JSON.stringify(L.dipsOf([gone])) === '{"open":{},"exits":{},"soldOut":{}}' && JSON.stringify(L.dipsOf([m1, m2]).open) === '{}' && JSON.stringify(L.dipsOf(null)) === '{"open":{},"exits":{},"soldOut":{}}' && JSON.stringify(L.dipsOf("x")) === '{"open":{},"exits":{},"soldOut":{}}');
  var re = tr("r1", "2026-12-22", "buy", 8, 70, 19040, { signal: sig(70, 8, 19040, "DIP", "2026-12-21") });
  var r7 = L.dipsOf([d1, s1, re]);
  t("a new tranche after an exit: open again from its own date · the last exit is still told (the reset is the engine's)", near(r7.open.AAA.shares, 8) && r7.open.AAA.since === "2026-12-22" && r7.exits.AAA === "2026-12-10", r7);
  var other = tr("o1", "2026-12-01", "buy", 3, 50, 5100, { symbol: "GOOGL", signal: sig(50, 3, 5100, "DIP") });
  t("each stock on its own, in the watchlist's spelling (GOOGL → GOOG)", near(L.dipsOf([d1, other]).open.GOOG.shares, 3) && near(L.dipsOf([d1, other]).open.AAA.shares, 10));
  // final review (C1): each tranche tells the shares the fills hold of its stock (held) — the tranche's share of the holding,
  // measured in shares of the same stock: no price, no rate
  var h1 = L.dipsOf([d1]), h2 = L.dipsOf([d1, m1]), h4 = L.dipsOf([d1, m1, m2]);
  t("C1: held = the stock's shares the fills hold: the dip alone 10 · + a main buy of 20 → 30 · that main part sold again → 10", near(h1.open.AAA.held, 10) && near(h2.open.AAA.held, 30) && near(h4.open.AAA.held, 10), [h1.open.AAA, h2.open.AAA, h4.open.AAA]);
  // final review (I2): soldOut = the date each stock's holding was last sold off (a DIP's run counts from then)
  t("I2: a main sell back to 0 → soldOut its date · a ขายหมด → its date too (with the exit)", L.dipsOf([m1, m2]).soldOut.AAA === "2026-12-20" && r5.soldOut.AAA === "2026-12-20" && r5.exits.AAA === "2026-12-20", [L.dipsOf([m1, m2]).soldOut, r5.soldOut]);
  t("I2: a ขาย Dip of the whole holding typed in baht (9.9 of 10) sold it off → soldOut its date, nothing left held (a new tranche is then all of it)",
    r3.soldOut.AAA === "2026-12-10" && near(L.dipsOf([d1, s1, re]).open.AAA.held, 8), [r3.soldOut, L.dipsOf([d1, s1, re]).open.AAA]);
  var s2 = tr("s2", "2026-12-21", "sell", 10, 120, 40000, { signal: sig(120, 10, 40000, "DIPSELL", "2026-12-20") });
  t("I2: …a ขาย Dip with a main part still held is no sell-off (no soldOut) · a stock still held has none", !L.dipsOf([d1, m1, s2]).soldOut.AAA && !h2.soldOut.AAA, L.dipsOf([d1, m1, s2]));
})();

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
