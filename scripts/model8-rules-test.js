// Model 8 — the pure rules (public/model8-rules.js)
//   node scripts/model8-rules-test.js
// Spec: docs/superpowers/specs/2026-12-29-model8-design.md §"The rule" + Design A. What must stay true:
//   · indicatorsOf = SystemTrading.indicatorsOf with SMA 225 in place of SMA 200 (same EMA / ROC / momentum / runs maths)
//   · zonesOf = /model7c's zones on SMA 225
//   · qqqOkOn: QQQ's last close on or before the date is NOT below its SMA 150 (equal passes) · null when it cannot say
//   · halfEpisode: the latest fresh EMA cross C · QQQ ok on C · no all-three close from C to today → open (day N, C = 1)
//     or broken (since = first EMA-down close after C) · all three seen → graduated · QQQ unknown → qqq-unknown ·
//     QQQ below on the latest cross → null even when an older cross was alive · junk never becomes 0 or a signal
// Synthetic prices only (scripts/fixtures/m8-cases.js); no network.
"use strict";
var path = require("path");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
var TI = require(path.join(PUB, "technical-indicators.js"));
var ST = require(path.join(PUB, "system-trading-engine.js"));
var F = require("./fixtures/m8-cases.js");
var M8 = null;
try { M8 = require(path.join(PUB, "model8-rules.js")); } catch (e) { M8 = null; }
if (!M8) {
  t("public/model8-rules.js loads", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
// 30 closes at 200, 199 at 100, then 105: SMA 200 ≈ 100.03 < 105 <= SMA 225 ≈ 111.1 (EMA 12 > EMA 26 at the end)
function between225() { var out = [], i; for (i = 0; i < 30; i++) out.push(200); for (i = 0; i < 199; i++) out.push(100); out.push(105); return out; }
function close(a, b) { return typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9; }

console.log("== constants ==");
t("VERSION m8r-1 · SMA 225 · QQQ SMA 150 · 3 days · 75%", M8.VERSION === "m8r-1" && M8.SMA_N === 225 && M8.QQQ_SMA_N === 150 && M8.HALF_DAYS === 3 && M8.HALF_MAX_SHARE === 0.75);

console.log("== indicatorsOf ==");
var long = F.rampThen([{ bars: 300, pct: 0.25 }, { bars: 150, pct: -0.2 }, { bars: 150, pct: 0.3 }]);
var a = M8.indicatorsOf(long), b = ST.indicatorsOf(long), closes = long.map(function (p) { return p[1]; });
var s225 = TI.calculateSMA(closes, 225);
t("indicatorsOf matches the 7C engine except the SMA", a && b && a.date === b.date && a.close === b.close && a.bars === b.bars &&
  close(a.ema12, b.ema12) && close(a.ema26, b.ema26) && close(a.roc63, b.roc63) && close(a.roc126, b.roc126) && close(a.momentum, b.momentum), { a: a, b: b });
t("…sma is SMA 225 (smaN 225) · no sma200 key", a && close(a.sma, s225[s225.length - 1]) && a.smaN === 225 && !("sma200" in a), a);
var short = long.slice(0, 224), aShort = M8.indicatorsOf(short);
t("224 closes → sma null · runs.sell null · runs.reduce null · runs.entry null", aShort && aShort.sma === null && aShort.runs.sell === null && aShort.runs.reduce === null && aShort.runs.entry === null, aShort);
t("empty / null → null", M8.indicatorsOf([]) === null && M8.indicatorsOf(null) === null);
// runs on SMA 225: a close between SMA 200 and SMA 225 → sell run under Model 8, not under 7C
(function () {
  var c = F.zip(between225());
  var cl = c.map(function (p) { return p[1]; }), n = cl.length;
  var s200 = TI.calculateSMA(cl, 200)[n - 1], s225b = TI.calculateSMA(cl, 225)[n - 1], last = cl[n - 1];
  var between = last > s200 && last <= s225b;
  var m = M8.indicatorsOf(c);
  t("fixture: last close sits between SMA 200 and SMA 225", between, { last: last, s200: s200, s225: s225b });
  t("runs.sell counts Close <= SMA 225", between && m.runs.sell && m.runs.sell.bars >= 1 && ST.indicatorsOf(c).runs.sell === null, m.runs);
})();

console.log("== zonesOf ==");
(function () {
  var c = between225();
  var z = M8.zonesOf(c);
  t("same length · first 224 null", z.length === c.length && z.slice(0, 224).every(function (v) { return v === null; }) && z[224] !== null, z.slice(220, 226));
  t("a close between SMA 200 and SMA 225 reads SELL", z[z.length - 1] === "SELL", z[z.length - 1]);
  var up = F.rampThen([{ bars: 300, pct: 0.3 }]).map(function (p) { return p[1]; });
  t("steady rise → BUY", M8.zonesOf(up)[299] === "BUY");
})();

console.log("== qqqOkOn ==");
(function () {
  var flat = F.qqqFlat(200);
  var lastD = flat[199][0];
  t("close exactly on its SMA 150 → true", M8.qqqOkOn(flat, lastD) === true);
  var dip = flat.slice(0, 199).concat([[lastD, 299.99]]);
  t("one cent below → false", M8.qqqOkOn(dip, lastD) === false);
  t("149 closes up to the date → null", M8.qqqOkOn(flat, flat[148][0]) === null && M8.qqqOkOn(flat, flat[149][0]) === true);
  t("a date before QQQ's first close → null", M8.qqqOkOn(flat, "2023-06-01") === null);
  // 2026-12-29 (final review I2): QQQ must reach the date — a series that ends before it (a kept QQQ when today's fetch
  // failed) cannot say what QQQ did that day → null (qqq-unknown), never its older close read as that day's
  var down = F.qqqDown(201), fri = down[199][0];             // 2024-10-04 is a Friday · down[200] is the Monday after
  var sat = new Date(Date.parse(fri + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  t("a weekend date reads Friday's close (QQQ goes on past it)", new Date(Date.parse(fri + "T00:00:00Z")).getUTCDay() === 5 && M8.qqqOkOn(down, sat) === false && M8.qqqOkOn(F.qqqUp(201), sat) === true);
  var up200 = F.qqqUp(200), last200 = up200[199][0];
  var later = new Date(Date.parse(last200 + "T00:00:00Z") + 3 * 86400000).toISOString().slice(0, 10);
  t("QQQ ending before the date → null (stale QQQ is not that day's)", M8.qqqOkOn(up200, last200) === true && M8.qqqOkOn(up200, later) === null && M8.qqqOkOn(F.qqqDown(200), later) === null && M8.qqqOkOn(F.qqqUp(200), sat) === null);
  t("junk → null", M8.qqqOkOn(null, fri) === null && M8.qqqOkOn([], fri) === null && M8.qqqOkOn(flat, "") === null && M8.qqqOkOn(flat, null) === null);
})();

console.log("== halfEpisode ==");
(function () {
  var c1 = F.crossBelowSma(0), up = F.qqqUp(500);
  var crossD = c1.series[c1.cross][0];
  var e1 = M8.halfEpisode(c1.series, up);
  t("halfEpisode open on day 1 (cross close)", e1 && e1.state === "open" && e1.day === 1 && e1.cross === crossD, e1);
  var e3 = M8.halfEpisode(F.crossBelowSma(2).series, up);
  t("…day 3 two closes later", e3 && e3.state === "open" && e3.day === 3 && e3.cross === crossD, e3);
  var e4 = M8.halfEpisode(F.crossBelowSma(3).series, up);
  t("…day 4 three closes later (still open — the engine decides the window)", e4 && e4.state === "open" && e4.day === 4, e4);

  var br = F.brokenAfterCross(0), eb = M8.halfEpisode(br.series, up);
  t("halfEpisode broken: since = first EMA-down close · bars from since to today", eb && eb.state === "broken" && eb.cross === crossD && eb.since === br.series[br.since][0] && eb.bars === br.series.length - br.since, { eb: eb, since: br.since, n: br.series.length });
  var br5 = F.brokenAfterCross(5), eb5 = M8.halfEpisode(br5.series, up);
  t("…5 closes later: same since, bars + 5", eb5 && eb5.state === "broken" && eb5.since === eb.since && eb5.bars === eb.bars + 5, eb5);

  var g1 = F.allThreeDay2(0), eg1 = M8.halfEpisode(g1.series.slice(0, g1.cross + 1), up), eg2 = M8.halfEpisode(g1.series, up);
  t("halfEpisode graduated: open on day 1, graduated once all three are met on day 2", eg1 && eg1.state === "open" && eg1.day === 1 && eg2 && eg2.state === "graduated" && eg2.cross === g1.series[g1.cross][0], { eg1: eg1, eg2: eg2 });
  var eg3 = M8.halfEpisode(F.allThreeDay2(3).series, up);
  t("…and stays graduated later", eg3 && eg3.state === "graduated", eg3);

  t("halfEpisode with QQQ below its SMA 150 on the cross → null", M8.halfEpisode(c1.series, F.qqqDown(500)) === null);
  var eu = M8.halfEpisode(c1.series, null), eu2 = M8.halfEpisode(c1.series, []);
  t("halfEpisode with QQQ null / [] → qqq-unknown", eu && eu.state === "qqq-unknown" && eu.cross === crossD && eu2 && eu2.state === "qqq-unknown", { eu: eu, eu2: eu2 });
  t("QQQ exactly on its SMA 150 on the cross → open (not below = allowed)", (M8.halfEpisode(c1.series, F.qqqFlat(500)) || {}).state === "open");
  // final review I2: a kept QQQ that stops the close before the cross (rising — the old read said open) → qqq-unknown
  var qStale = up.filter(function (p) { return p[0] < crossD; });
  var es = M8.halfEpisode(c1.series, qStale);
  t("halfEpisode with QQQ ending before the cross → qqq-unknown (not open from an older close)", qStale.length >= 150 && es && es.state === "qqq-unknown" && es.cross === crossD, { n: qStale.length, es: es });

  // two crosses: the older one with QQQ ok (alive, broken), the newer one with QQQ below → no episode
  var b = F.brokenAfterCross(3);
  var cl = b.series.map(function (p) { return p[1]; });
  for (var k = 0; k < 30; k++) cl.push(cl[cl.length - 1] * 1.03);
  var c2 = F.crossFrom(cl, b.since + 1);
  var two = F.zip(cl.slice(0, c2 + 1));
  var q = F.qqqUp(500).map(function (p) { return p.slice(); });
  // QQQ rising, then falling hard from the close after the older cross: below its SMA 150 on the newer cross only
  for (var j = b.cross + 1; j < q.length; j++) q[j][1] = q[j - 1][1] * 0.98;
  t("fixture: the older cross is QQQ-ok, the newer QQQ-below", M8.qqqOkOn(q, two[b.cross][0]) === true && M8.qqqOkOn(q, two[c2][0]) === false);
  t("a newer cross with QQQ below replaces an older alive one → null", M8.halfEpisode(two, q) === null);
  t("…the same prices with QQQ rising throughout → open on the newer cross", (M8.halfEpisode(two, up) || {}).cross === two[c2][0]);

  t("junk: null / undefined / 200 closes → null, never a throw", M8.halfEpisode(null, up) === null && M8.halfEpisode(undefined, up) === null && M8.halfEpisode(c1.series.slice(0, 200), up) === null);
  var dirty = c1.series.map(function (p) { return p.slice(); });
  dirty.splice(100, 0, ["2024-05-20x", ""], [dirty[100][0], NaN]);
  dirty.splice(50, 0, [dirty[50][0].replace(/.$/, "9"), -5]);
  var ed;
  try { ed = M8.halfEpisode(dirty, up); } catch (e) { ed = "throw " + e.message; }
  t("series with \"\" / NaN / negative closes: those rows skipped, never 0", ed && typeof ed === "object", ed);
})();

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
