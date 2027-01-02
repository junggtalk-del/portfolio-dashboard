// public/asset-chart.js — AssetChart.data: the pure helpers behind the asset page's TradingView-style chart (2026-12-31)
//   node scripts/asset-chart-data-test.js
// What must stay true:
//   · D shows only closed daily bars (the engine rule: a stock's from 22:00 UTC of its date, BTC / ETH from 00:00 UTC
//     next day) plus today's unfinished bar built from the latest day of 15m bars, flagged partial ("ยังไม่ปิด")
//   · bad prices (null / "" / NaN / ≤ 0) are dropped, never drawn at 0
//   · 15m … 12h are drawn in Thai time (t + 7 h) · D / W / M by date
//   · the four lines are the site's own EMA / SMA (technical-indicators.js), nothing re-derived
"use strict";
var path = require("path");
var AC = require(path.join(__dirname, "..", "public", "asset-chart.js"));
var TI = require(path.join(__dirname, "..", "public", "technical-indicators.js"));
var D = AC && AC.data;
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 500) : "")); }
}
var Z = function (iso) { return Date.parse(iso); };
var S = function (iso) { return Date.parse(iso) / 1000; };
function day(date, c, extra) { var b = { date: date, open: c - 1, high: c + 2, low: c - 2, close: c, volume: 100 }; for (var k in extra || {}) b[k] = extra[k]; return b; }

console.log("== constants ==");
t("TIMEFRAMES = 15m 1h 4h 12h D W M", JSON.stringify(D.TIMEFRAMES) === JSON.stringify(["15m", "1h", "4h", "12h", "D", "W", "M"]));
t("API_INTERVAL maps W → 1wk · M → 1mo · no D", D.API_INTERVAL.W === "1wk" && D.API_INTERVAL.M === "1mo" && D.API_INTERVAL["4h"] === "4h" && !("D" in D.API_INTERVAL));

console.log("== finalDaily ==");
var DAYS = [day("2026-12-28", 10), day("2026-12-29", 11), day("2026-12-30", 12)];
var f1 = D.finalDaily(DAYS, Z("2026-12-30T21:59:00Z"), false);
var f2 = D.finalDaily(DAYS, Z("2026-12-30T22:00:00Z"), false);
t("stock: the 2026-12-30 bar is dropped at 21:59Z and kept from 22:00Z", f1.length === 2 && f1[1].date === "2026-12-29" && f2.length === 3 && f2[2].date === "2026-12-30", [f1.length, f2.length]);
var f3 = D.finalDaily(DAYS, Z("2026-12-30T23:59:00Z"), true), f4 = D.finalDaily(DAYS, Z("2026-12-31T00:00:00Z"), true);
t("allDay: the 2026-12-30 bar is dropped until 2026-12-31T00:00Z", f3.length === 2 && f4.length === 3, [f3.length, f4.length]);
var messy = [day("2026-12-29", 11), day("2026-12-24", 7, { close: null }), day("2026-12-23", 7, { close: "" }), day("2026-12-22", 7, { close: NaN }), day("2026-12-21", 7, { close: -1 }), day("2026-12-26", 9, { close: 0 }), day("2026-12-28", 10), day("2026-12-28", 10.5)];
var f5 = D.finalDaily(messy, Z("2026-12-31T00:00:00Z"), false);
t("close null / \"\" / NaN / −1 / 0 dropped (never 0) · oldest first · same date twice → last wins", f5.map(function (b) { return b.date + ":" + b.close; }).join() === "2026-12-28:10.5,2026-12-29:11", f5);
var f6 = D.finalDaily([{ date: "2026-12-29", open: null, high: "x", low: undefined, close: 5, volume: null }], Z("2026-12-31T00:00:00Z"), false);
t("a fund bar with only a close → O = H = L = C, volume 0", f6.length === 1 && f6[0].open === 5 && f6[0].high === 5 && f6[0].low === 5 && f6[0].volume === 0, f6);
t("not an array / null → []", D.finalDaily(null, Z("2026-12-31T00:00:00Z"), false).length === 0);

console.log("== formingDay ==");
var GMT_NY = -18000;
function q(iso, o, h, l, c, v) { return { t: S(iso), open: o, high: h, low: l, close: c, volume: v }; }
var IN = { gmtoffset: GMT_NY, bars: [q("2026-12-30T20:45:00Z", 9, 9, 9, 9, 1), q("2026-12-31T14:30:00Z", 20, 22, 19, 21, 100), q("2026-12-31T14:45:00Z", 21, 25, 20, 24, 50), q("2026-12-31T15:00:00Z", 24, 24, 18, 19, 25)] };
var fd = D.formingDay([day("2026-12-29", 11), day("2026-12-30", 12)], IN);
t("15m bars of 2026-12-31 after final 2026-12-30 → one bar: O first open · H max · L min · C last · V sum · partial", !!fd && fd.date === "2026-12-31" && fd.open === 20 && fd.high === 25 && fd.low === 18 && fd.close === 19 && fd.volume === 175 && fd.partial === true, fd);
t("latest 15m day ≤ last final date → null (weekend: Saturday, the last 15m day is Friday's, already final)", D.formingDay([day("2026-12-31", 12)], IN) === null);
var IN2 = { gmtoffset: GMT_NY, bars: [q("2026-12-29T20:45:00Z", 9, 9, 9, 9, 1), q("2026-12-30T14:30:00Z", 30, 31, 29, 30.5, 10), q("2026-12-30T20:45:00Z", 30.5, 33, 30, 32, 20)] };
var fd2 = D.formingDay([day("2026-12-28", 10), day("2026-12-29", 11)], IN2);
t("after the close but before 22:00Z — final ends 12-29, 15m ends 12-30 → forming = 12-30", !!fd2 && fd2.date === "2026-12-30" && fd2.open === 30 && fd2.close === 32 && fd2.volume === 30, fd2);
var IN3 = { gmtoffset: 0, bars: [q("2026-12-30T23:45:00Z", 1, 1, 1, 1, 1), q("2026-12-31T00:00:00Z", 50, 51, 49, 50.5, 3), q("2026-12-31T11:15:00Z", 50.5, 52, 48, 51, 4)] };
var fd3 = D.formingDay([day("2026-12-30", 49)], IN3);
t("BTC (gmtoffset 0): the UTC day 2026-12-31 from 00:00", !!fd3 && fd3.date === "2026-12-31" && fd3.open === 50 && fd3.high === 52 && fd3.low === 48 && fd3.close === 51, fd3);
t("intraday null / bars [] / no bars key → null", D.formingDay([day("2026-12-30", 1)], null) === null && D.formingDay([day("2026-12-30", 1)], { bars: [] }) === null && D.formingDay([day("2026-12-30", 1)], {}) === null);
t("no final bars at all → forming from the latest 15m day", (D.formingDay([], IN) || {}).date === "2026-12-31");

// final review (2026-12-31): which daily bars are closed is judged at the payload's fetchedAt — the engine's own rule
// (SystemTrading.cleanSeries(bars, fetchedAt)) — never at the clock: a tab left open overnight, a CDN copy fetched
// before 00:00Z or the server's cached copy while Yahoo is down would label a mid-day bar "closed"
console.log("== judged at fetchedAt (engine rule) ==");
var ENGINE = require(path.join(__dirname, "..", "public", "system-trading-engine.js"));
var NOW_NEXT = Z("2027-01-01T00:30:00Z");
t("dailyAsOf: fetchedAt parsed · missing / garbage / in the future → now", D.dailyAsOf("2026-12-31T12:32:00.000Z", NOW_NEXT) === Z("2026-12-31T12:32:00Z") &&
  D.dailyAsOf(undefined, NOW_NEXT) === NOW_NEXT && D.dailyAsOf("soon", NOW_NEXT) === NOW_NEXT && D.dailyAsOf(null, NOW_NEXT) === NOW_NEXT && D.dailyAsOf("2027-02-01T00:00:00Z", NOW_NEXT) === NOW_NEXT);
var BTCP = { fetchedAt: "2026-12-31T12:32:00.000Z", bars: [day("2026-12-29", 49), day("2026-12-30", 50), day("2026-12-31", 50.9)] };
var fb = D.finalDaily(BTCP.bars, D.dailyAsOf(BTCP.fetchedAt, NOW_NEXT), true);
var eb = ENGINE.cleanSeries(BTCP.bars, Z(BTCP.fetchedAt), { allDay: true }); // ms, as every real caller passes it (the engine's nowOf reads a number / Date only — a string would mean the clock)
t("BTC payload fetched 12:32Z on 31 Dec, looked at 00:30Z on 1 Jan → closed bars end 30 Dec, exactly the engine's", fb.map(function (b) { return b.date; }).join() === eb.map(function (r) { return r[0]; }).join() && fb[fb.length - 1].date === "2026-12-30", [fb.map(function (b) { return b.date; }), eb]);
var USP = { fetchedAt: "2026-12-31T18:00:00.000Z", bars: [day("2026-12-29", 11), day("2026-12-30", 12), day("2026-12-31", 12.4)] };
var fu = D.finalDaily(USP.bars, D.dailyAsOf(USP.fetchedAt, NOW_NEXT), false);
var eu = ENGINE.cleanSeries(USP.bars, Z(USP.fetchedAt), {});
t("US stock fetched mid-session, looked at after 22:00Z → the mid-session bar is not closed (engine agrees)", fu.map(function (b) { return b.date; }).join() === eu.map(function (r) { return r[0]; }).join() && fu[fu.length - 1].date === "2026-12-30", [fu.map(function (b) { return b.date; }), eu]);
t("dailyStale: BTC fetched 12:32Z → fresh until 23:59:59Z, stale from 00:00Z", D.dailyStale(Z("2026-12-31T12:32:00Z"), Z("2026-12-31T23:59:59Z"), true) === false && D.dailyStale(Z("2026-12-31T12:32:00Z"), Z("2027-01-01T00:00:00Z"), true) === true);
t("dailyStale: stock fetched 18:00Z → fresh until 21:59:59Z, stale from 22:00Z · fetched 22:30Z → fresh until the next 22:00Z", D.dailyStale(Z("2026-12-31T18:00:00Z"), Z("2026-12-31T21:59:59Z"), false) === false &&
  D.dailyStale(Z("2026-12-31T18:00:00Z"), Z("2026-12-31T22:00:00Z"), false) === true && D.dailyStale(Z("2026-12-31T22:30:00Z"), Z("2027-01-01T21:59:00Z"), false) === false);
var IN4 = { gmtoffset: 0, bars: [q("2026-12-31T00:00:00Z", 50, 52, 49, 51, 3), q("2026-12-31T23:45:00Z", 51, 53, 50, 52, 4), q("2027-01-01T00:00:00Z", 52, 52.5, 51.5, 52.2, 5), q("2027-01-01T00:15:00Z", 52.2, 54, 52, 53, 6)] };
var fds = D.formingDays(fb, IN4);
t("formingDays: closed bars end 30 Dec, 15m covers 31 Dec + 1 Jan → two days (no gap): 31 Dec complete, 1 Jan ยังไม่ปิด", fds.length === 2 && fds[0].date === "2026-12-31" && !fds[0].partial && fds[0].open === 50 && fds[0].close === 52 && fds[1].date === "2027-01-01" && fds[1].partial === true && fds[1].close === 53, fds);
t("formingDay = the last of formingDays", (D.formingDay(fb, IN4) || {}).date === "2027-01-01" && D.formingDays([day("2026-12-31", 12)], IN).length === 0);

console.log("== toChartBars ==");
var cbD = D.toChartBars("D", [day("2026-12-29", 11), Object.assign(day("2026-12-30", 12), { partial: true })], GMT_NY);
t("D: time \"YYYY-MM-DD\" · the partial flag kept", cbD.length === 2 && cbD[0].time === "2026-12-29" && cbD[1].time === "2026-12-30" && cbD[1].partial === true && cbD[0].partial !== true, cbD);
var cbH = D.toChartBars("1h", { gmtoffset: GMT_NY, partialLast: false, bars: [q("2026-12-30T14:30:00Z", 1, 2, 0.5, 1.5, 9)] }, GMT_NY);
t("1h: time = t + 25200 (Thai time) · OHLCV copied", cbH.length === 1 && cbH[0].time === S("2026-12-30T14:30:00Z") + 25200 && cbH[0].close === 1.5 && cbH[0].volume === 9, cbH);
var cbP = D.toChartBars("15m", { partialLast: true, bars: [q("2026-12-31T14:30:00Z", 1, 2, 0.5, 1.5, 9), q("2026-12-31T14:45:00Z", 1, 2, 0.5, 1.6, 9)] }, GMT_NY);
t("15m with partialLast: only the newest bar is partial", cbP[1].partial === true && cbP[0].partial !== true, cbP);
var cbW = D.toChartBars("W", { bars: [{ t: S("2026-12-28T05:00:00Z"), date: "2026-12-28", open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }] }, GMT_NY);
t("W: time = bar.date", cbW.length === 1 && cbW[0].time === "2026-12-28", cbW);
var cbU = D.toChartBars("1h", { bars: [q("2026-12-30T16:30:00Z", 3, 3, 3, 3, 1), q("2026-12-30T14:30:00Z", 1, 1, 1, 1, 1), q("2026-12-30T16:30:00Z", 4, 4, 4, 4, 1), q("2026-12-30T15:30:00Z", 2, 2, 2, 2, 1), q("2026-12-30T17:30:00Z", 5, 5, 5, null, 1)] }, GMT_NY);
t("unsorted / duplicate times → ascending and unique, last wins (Lightweight Charts throws otherwise) · bad close dropped", cbU.map(function (b) { return b.close; }).join() === "1,2,4", cbU);
t("garbage input → []", D.toChartBars("D", null).length === 0 && D.toChartBars("1h", { bars: null }).length === 0 && D.toChartBars("W", "x").length === 0);

console.log("== lines ==");
var many = [];
for (var i = 0; i < 260; i++) many.push({ time: "d" + i, open: 1, high: 1, low: 1, close: 100 + Math.sin(i / 7) * 10 + i * 0.1, volume: 1 });
var L = D.lines(many), closes = many.map(function (b) { return b.close; });
t("EMA12 / EMA26 / SMA200 / SMA225 equal technical-indicators.js on the same closes", JSON.stringify(L.ema12) === JSON.stringify(TI.calculateEMA(closes, 12)) && JSON.stringify(L.ema26) === JSON.stringify(TI.calculateEMA(closes, 26)) && JSON.stringify(L.sma200) === JSON.stringify(TI.calculateSMA(closes, 200)) && JSON.stringify(L.sma225) === JSON.stringify(TI.calculateSMA(closes, 225)));
t("aligned to the bars (same length)", L.ema12.length === 260 && L.sma225.length === 260);
var few = D.lines(many.slice(0, 210));
t("fewer than 225 bars → sma225 all null · sma200 starts at bar 200", few.sma225.every(function (v) { return v === null; }) && few.sma200[198] === null && typeof few.sma200[199] === "number");
t("SMA150 (QQQ's half-lot line on /chart · ac-5) equals technical-indicators.js SMA 150 on the same closes", JSON.stringify(L.sma150) === JSON.stringify(TI.calculateSMA(closes, 150)) && L.sma150.length === 260);
t("no bars → five empty arrays (EMA12 · EMA26 · SMA200 · SMA225 · SMA150)", JSON.stringify(D.lines([])) === JSON.stringify({ ema12: [], ema26: [], sma200: [], sma225: [], sma150: [] }));

console.log("== availability ==");
var a0 = D.availability(false), a1 = D.availability(true);
t("availability(false) → only D", Object.keys(a0).filter(function (k) { return a0[k]; }).join() === "D" && Object.keys(a0).length === 7);
t("availability(true) → all seven", D.TIMEFRAMES.every(function (k) { return a1[k] === true; }));

console.log("== readout ==");
var RB = [{ time: "a", open: 10, high: 12, low: 9, close: 10, volume: 5 }, { time: "b", open: 10, high: 13, low: 10, close: 11, volume: 6, partial: true }];
var RL = { ema12: [null, 10.5], ema26: [null, null], sma200: [null, null], sma225: [null, null], sma150: [null, 10.8] };
var r1 = D.readout(RB, RL, 1), r0 = D.readout(RB, RL, 0);
t("chgPct = c / prevC − 1 (in %) · lines at that bar · partial passed through", Math.abs(r1.chgPct - 10) < 1e-9 && r1.o === 10 && r1.h === 13 && r1.l === 10 && r1.c === 11 && r1.vol === 6 && r1.ema12 === 10.5 && r1.ema26 === null && r1.partial === true, r1);
t("i = 0 → chgPct null · partial false", r0.chgPct === null && r0.partial === false, r0);
t("the readout carries SMA150 at that bar (null before it has one)", r1.sma150 === 10.8 && r0.sma150 === null, [r1.sma150, r0.sma150]);
t("i out of range / no bars → null", D.readout(RB, RL, 5) === null && D.readout([], RL, 0) === null && D.readout(RB, RL, -1) === null);

console.log("== prefs ==");
function store(init) { var m = {}; if (init != null) m.assetChart_v1 = init; return { getItem: function (k) { return k in m ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, _m: m }; }
t("garbage / unknown tf / no storage → { tf: \"D\", hidden: [] }", JSON.stringify(D.loadPrefs(store("{not json"))) === JSON.stringify({ tf: "D", hidden: [] }) && D.loadPrefs(store(JSON.stringify({ tf: "2h" }))).tf === "D" && JSON.stringify(D.loadPrefs(null)) === JSON.stringify({ tf: "D", hidden: [] }));
var st = store(); D.savePrefs(st, { tf: "4h", hidden: ["sma200"] });
t("round trip keeps tf \"4h\" and hidden [\"sma200\"] under assetChart_v1", JSON.stringify(D.loadPrefs(st)) === JSON.stringify({ tf: "4h", hidden: ["sma200"] }) && "assetChart_v1" in st._m, st._m);
t("hidden keeps only known line keys (junk and unknown names dropped)", JSON.stringify(D.loadPrefs(store(JSON.stringify({ tf: "W", hidden: ["sma225", "rsi", 3, null] }))).hidden) === JSON.stringify(["sma225"]));
var thrower = { getItem: function () { throw new Error("blocked"); }, setItem: function () { throw new Error("blocked"); } };
var ok = true; try { D.savePrefs(thrower, { tf: "1h", hidden: [] }); } catch (e) { ok = false; }
t("storage that throws (private mode) → defaults, save does not throw", ok && D.loadPrefs(thrower).tf === "D");

console.log("== arrows: marksFor + the arrows pref (2027-01-01 · /chart) ==");
var ARW = require(path.join(__dirname, "..", "public", "asset-chart-model.js")).ARROW;
var hasMF = typeof D.marksFor === "function";
var mf = function () { return hasMF ? D.marksFor.apply(null, arguments) : null; };
var dBars = [{ time: "2026-12-28" }, { time: "2026-12-29" }, { time: "2026-12-30" }, { time: "2026-12-31", partial: true }];
var m1 = mf("D", dBars, [{ date: "2026-12-29", kind: "BUY", model: "8" }, { date: "2026-12-30", kind: "SELL", model: "8" }], ARW);
t("D: one marker on the matching day bar — BUY below / green / arrowUp / 'ซื้อ' · SELL above / red / arrowDown / 'ขาย'", hasMF && JSON.stringify(m1) === JSON.stringify([
  { time: "2026-12-29", position: "belowBar", color: "#10b981", shape: "arrowUp", text: "ซื้อ", kind: "BUY", model: "8" },
  { time: "2026-12-30", position: "aboveBar", color: "#f43f5e", shape: "arrowDown", text: "ขาย", kind: "SELL", model: "8" }]), m1);
var m2 = mf("D", dBars, [{ date: "2026-12-25", kind: "BUY", model: "8" }, { date: "2026-12-31", kind: "SELL", model: "8" }], ARW);
t("D: a date with no bar gets nothing · the unfinished (partial) bar gets nothing", hasMF && JSON.stringify(m2) === "[]", m2);
var m3 = mf("D", dBars, [{ date: "2026-12-28", kind: "HALF", model: "8" }, { date: "2026-12-29", kind: "REDUCE", model: "8" }, { date: "2026-12-30", kind: "HALFSELL", model: "8" }, { date: "2026-12-30", kind: "TOPUP", model: "8" }], ARW);
t("HALF light green circle below · REDUCE amber circle above · HALFSELL red arrowDown 'ขาย · ครึ่งไม้' · TOPUP green 'เติมกลับ'", hasMF && m3.length === 4 &&
  m3[0].color === "#6ee7b7" && m3[0].shape === "circle" && m3[0].position === "belowBar" && m3[0].text === "ครึ่งไม้" &&
  m3[1].color === "#f59e0b" && m3[1].shape === "circle" && m3[1].position === "aboveBar" && m3[1].text === "ลด 50%" &&
  m3[2].text === "ขาย · ครึ่งไม้" && m3[2].shape === "arrowDown" && m3[3].text === "เติมกลับ" && m3[3].color === "#10b981", m3);
var wBars = [{ time: "2026-12-14" }, { time: "2026-12-21" }, { time: "2026-12-28" }];
var m4 = mf("W", wBars, [{ date: "2026-12-24", kind: "SELL", model: "8" }, { date: "2026-12-22", kind: "BUY", model: "8" }, { date: "2026-12-31", kind: "REDUCE", model: "8" }, { date: "2026-12-10", kind: "BUY", model: "8" }], ARW);
t("W: Tue + Thu land on that week's bar in date order · a date after the last bar's start lands on it · before the first bar → nothing", hasMF &&
  JSON.stringify(m4.map(function (m) { return m.time + ":" + m.kind; })) === JSON.stringify(["2026-12-21:BUY", "2026-12-21:SELL", "2026-12-28:REDUCE"]), m4);
var m5 = mf("M", [{ time: "2026-11-01" }, { time: "2026-12-01" }], [{ date: "2026-11-20", kind: "BUY", model: "7C" }], ARW);
t("M: a date lands on its month bar · the 7C tag is kept", hasMF && m5.length === 1 && m5[0].time === "2026-11-01" && m5[0].model === "7C", m5);
t("intraday (1h) → []", hasMF && JSON.stringify(mf("1h", [{ time: 1767000000 }], [{ date: "2026-12-29", kind: "BUY", model: "8" }], ARW)) === "[]");
var junk = [];
[[null, null], [dBars, null], [dBars, [null, 5, { kind: "BUY" }, { date: "2026-12-29", kind: "WAT" }, { date: 7, kind: "BUY" }]], [[null, { time: null }], [{ date: "2026-12-29", kind: "BUY" }]]].forEach(function (a) {
  try { var r = mf("D", a[0], a[1], ARW); junk.push(Array.isArray(r) && r.length === 0 ? "[]" : JSON.stringify(r)); } catch (e) { junk.push("threw " + e.message); }
});
t("junk bars / marks / unknown kind → skipped, never a throw", hasMF && junk.every(function (x) { return x === "[]"; }), junk);
t("PREF_KEYS = the five lines (SMA150 since ac-5) + arrows", JSON.stringify(D.PREF_KEYS) === JSON.stringify(["ema12", "ema26", "sma200", "sma225", "sma150", "arrows"]));
t("a hidden SMA150 is remembered like the other lines", JSON.stringify(D.loadPrefs(store(JSON.stringify({ tf: "D", hidden: ["sma150", "sma151"] }))).hidden) === JSON.stringify(["sma150"]));
t("prefs keep arrows next to the lines, drop unknown / junk / repeats", JSON.stringify(D.loadPrefs(store(JSON.stringify({ tf: "W", hidden: ["arrows", "ema12", "bogus", "arrows", 7] })))) === JSON.stringify({ tf: "W", hidden: ["arrows", "ema12"] }));

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
