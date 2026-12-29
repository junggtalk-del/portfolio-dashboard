"use strict";
// The fixed inputs behind scripts/fixtures/sdt7-golden.json (see scripts/make-sdt7-golden.js). Changing anything here
// changes what the golden test feeds the engine — the recorded answers would no longer match: re-record ONLY from an
// engine whose 7C path is known to be unchanged (git stash the engine change first).
var F = require("./m8-cases.js");

var END = "2026-12-23";                       // a Wednesday
var NOW = Date.parse("2026-12-24T06:00:00Z"); // its close is final
var DAYS = F.weekdays(900, "2023-07-03").filter(function (d) { return d <= END; });
function endOn(closes) { var d = DAYS.slice(DAYS.length - closes.length); return closes.map(function (c, i) { return [d[i], c]; }); }

var TI = require("../../public/technical-indicators.js");
// rise, then fall until the first close at or below SMA 200, then `more` closes → a SELL run of 1 + more closes
function freshSell(more) {
  var c = F.closesOf([{ bars: 400, pct: 0.2 }, { bars: 200, pct: -0.5 }]);
  var s = TI.calculateSMA(c, 200);
  for (var i = 400; i < c.length; i++) if (c[i] <= s[i]) return c.slice(0, i + 1 + more);
  throw new Error("freshSell: never crossed");
}
// rise, then fall until EMA 12 first drops under EMA 26 (still above SMA 200), then `more` closes → REDUCE run of 1 + more
function freshReduce(more) {
  var c = F.closesOf([{ bars: 450, pct: 0.25 }, { bars: 20, pct: -0.6 }]);
  var up = F.emaUp(c);
  for (var i = 450; i < c.length; i++) if (up[i] === false) return c.slice(0, i + 1 + more);
  throw new Error("freshReduce: never turned");
}
function seriesSet() {
  return {
    T1: endOn(F.closesOf([{ bars: 600, pct: 0.15 }])),                                  // steady rise → BUY / HOLD
    T2: endOn(freshReduce(1)),                                                          // EMA down above SMA 200 → REDUCE (day 2)
    T3: endOn(F.closesOf([{ bars: 300, pct: 0.2 }, { bars: 250, pct: -0.25 }])),         // below SMA 200 → SELL
    T4: endOn(F.crossBelowSma(1).series.map(function (p) { return p[1]; })),             // bounce below SMA
    T5: endOn(F.crossAboveSmaRocNeg(1).series.map(function (p) { return p[1]; })),       // EMA up, ROC 63 < 0
    T6: endOn(F.closesOf([{ bars: 150, pct: 0.3 }])),                                   // < 200 closes
    T7: endOn(F.closesOf([{ bars: 600, pct: 0.1 }])),                                   // another steady rise
    T8: endOn(F.allThreeDay2(1).series.map(function (p) { return p[1]; })),             // all three met for 2 closes → BUY day 2
    T9: endOn(freshSell(2))                                                             // just under SMA 200 → SELL day 3
  };
}
var WL = [
  { ticker: "T1", grade: "A", cap: 15, min: 10, max: 15 }, { ticker: "T2", grade: "A", cap: 15, min: 10, max: 15 },
  { ticker: "T3", grade: "B", cap: 8, min: 7, max: 10 }, { ticker: "T4", grade: "B", cap: 8, min: 7, max: 10 },
  { ticker: "T5", grade: "C", cap: 5, min: 3, max: 6 }, { ticker: "T6", grade: "C", cap: 5, min: 3, max: 6 },
  { ticker: "T7", grade: "C", cap: 5, min: 3, max: 6 }, { ticker: "T8", grade: "C", cap: 5, min: 3, max: 6 },
  { ticker: "T9", grade: "B", cap: 8, min: 7, max: 10 }
];
function base(extra) {
  var o = { series: seriesSet(), holdings: [], watchlist: WL, capital: 1000000, fx: 35.5, now: NOW };
  Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
  return o;
}
function cases() {
  var noT1 = seriesSet(); delete noT1.T1;
  return [
    { name: "nothing held", input: base() },
    { name: "held mixed with weights", input: base({ holdings: ["T1", "T3", "T7"], weights: { T1: 12, T3: 6, T7: 2 } }) },
    { name: "held unknown weights", input: base({ holdings: ["T1", "T2", "T3"] }) },
    { name: "reduced (already at half)", input: base({ holdings: ["T2"], weights: { T2: 7.5 } }) },
    { name: "REDUCE to do", input: base({ holdings: ["T2"], weights: { T2: 14 } }) },
    { name: "no cash left (WAIT)", input: base({ holdings: ["T2"], weights: { T2: 7.5 }, outside: 92.5 }) },
    { name: "a held ticker with no data", input: base({ series: noT1, holdings: ["T7"], weights: { T7: 1 } }) },
    { name: "a ticker with no data (unconfirmed)", input: base({ series: noT1, outside: 90 }) },
    { name: "fresh SELL + REDUCE + BUY alerts", input: base({ holdings: ["T9", "T2"], weights: { T9: 8, T2: 14 } }) },
    { name: "top-up alert (entered weight below band)", input: base({ holdings: ["T8"], weights: { T8: 1 } }) },
    { name: "a short ticker held (unjudged)", input: base({ holdings: ["T6"], weights: { T6: 4 } }) },
    { name: "outside 12%", input: base({ holdings: ["T5"], weights: { T5: 2 }, outside: 12 }) },
    { name: "default watchlist, no capital, no fx", input: { series: { PLTR: seriesSet().T1, META: seriesSet().T2, AMZN: seriesSet().T3 }, holdings: ["META"], now: NOW } }
  ];
}
function indicatorSeries() {
  var s = seriesSet();
  return [{ name: "T1", series: s.T1 }, { name: "T2", series: s.T2 }, { name: "T6", series: s.T6 }];
}
module.exports = { END: END, NOW: NOW, WL: WL, seriesSet: seriesSet, cases: cases, indicatorSeries: indicatorSeries };
