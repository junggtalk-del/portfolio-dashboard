// lib/intraday-bars.js — Yahoo 15m / 1h / 1wk / 1mo answers → clean bars, 4h / 12h built from 1h (asset chart, 2026-12-31)
//   node scripts/intraday-bars-test.js
// No network: Yahoo-shaped fixtures built here, modelled on real answers of 2026-12-31 (AAPL / PTT.BK / BTC-USD):
//   · a row at or after the day's trading-period end is Yahoo's "last price" (US 16:00 · SET 16:30), not a bar
//   · BTC's newest row sits off the grid (11:26) — also the last price
//   · currentTradingPeriod after the close already points at the NEXT session, so it cannot cut those rows
//   · 1wk / 1mo end with a last-price row whose time is not the local midnight of a period start
"use strict";
var path = require("path");
var IB = require(path.join(__dirname, "..", "lib", "intraday-bars.js"));
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 500) : "")); }
}
var Z = function (iso) { return Date.parse(iso) / 1000; };
// rows: [t, o, h, l, c, v]
function chart(meta, rows) {
  return {
    meta: meta,
    timestamp: rows.map(function (r) { return r[0]; }),
    indicators: { quote: [{
      open: rows.map(function (r) { return r[1]; }), high: rows.map(function (r) { return r[2]; }),
      low: rows.map(function (r) { return r[3]; }), close: rows.map(function (r) { return r[4]; }), volume: rows.map(function (r) { return r[5]; })
    }] }
  };
}
function period(startIso, endIso, gmt) { return [{ start: Z(startIso), end: Z(endIso), gmtoffset: gmt }]; }
function hours(dayIso, firstHm, n, stepMin, base) {   // n rows from dayIso T firstHm every stepMin, prices around base
  var out = [], t0 = Z(dayIso + "T" + firstHm + ":00Z");
  for (var i = 0; i < n; i++) { var p = base + i; out.push([t0 + i * stepMin * 60, p, p + 2, p - 1, p + 1, 1000 + i]); }
  return out;
}

// ---------- US stock (EST, gmt −18000) · 30 Dec 2026 1h + the 16:00 last-price row
var US_META = { gmtoffset: -18000, exchangeTimezoneName: "America/New_York",
  currentTradingPeriod: { regular: { start: Z("2026-12-31T14:30:00Z"), end: Z("2026-12-31T21:00:00Z"), gmtoffset: -18000 } },
  tradingPeriods: [period("2026-12-29T14:30:00Z", "2026-12-29T21:00:00Z", -18000), period("2026-12-30T14:30:00Z", "2026-12-30T21:00:00Z", -18000)] };
var US_1H = hours("2026-12-29", "14:30", 7, 60, 100).concat(hours("2026-12-30", "14:30", 7, 60, 200)).concat([[Z("2026-12-30T21:00:00Z"), 210, 210, 210, 210, 0]]);

console.log("== parseChart · rows ==");
var a = IB.parseChart(chart(US_META, US_1H), "1h", Z("2026-12-31T03:00:00Z"));
t("US 1h: the 16:00 last-price row (at the trading-period end) is dropped · 14 bars left", a.bars.length === 14 && a.bars[a.bars.length - 1].t === Z("2026-12-30T20:30:00Z"), a.bars.map(function (b) { return b.t; }));
t("US 1h: gmtoffset / timezone / allDay false passed on", a.gmtoffset === -18000 && a.timezone === "America/New_York" && a.allDay === false, a);
t("US 1h after the close: partialLast false (15:30 bar ends at 16:00, before now)", a.partialLast === false);
var a2 = IB.parseChart(chart(US_META, US_1H.slice(0, 7).concat(hours("2026-12-30", "14:30", 7, 60, 200))), "1h", Z("2026-12-30T20:45:00Z"));
t("US 1h at 15:45 ET: the 15:30 bar is unfinished → partialLast true", a2.partialLast === true, a2.bars.slice(-1));

var nullRows = US_1H.slice();
nullRows[3] = [nullRows[3][0], 1, 1, 1, null, 5]; nullRows[4] = [nullRows[4][0], 1, 1, 1, 0, 5]; nullRows[5] = [nullRows[5][0], 1, 1, 1, "", 5];
var b = IB.parseChart(chart(US_META, nullRows), "1h", Z("2026-12-31T03:00:00Z"));
t("close null / 0 / \"\" rows are dropped, never priced 0", b.bars.length === 11 && b.bars.every(function (x) { return x.close > 0; }), b.bars.length);

var SET_META = { gmtoffset: 25200, exchangeTimezoneName: "Asia/Bangkok",
  currentTradingPeriod: { regular: { start: Z("2026-12-31T03:00:00Z"), end: Z("2026-12-31T09:30:00Z"), gmtoffset: 25200 } },
  tradingPeriods: [period("2026-12-30T03:00:00Z", "2026-12-30T09:30:00Z", 25200)] };
var c = IB.parseChart(chart(SET_META, hours("2026-12-30", "03:00", 7, 60, 38).concat([[Z("2026-12-30T09:30:00Z"), 38.7, 38.7, 38.7, 38.7, 0]])), "1h", Z("2026-12-30T12:00:00Z"));
t("SET 1h: the 16:30 last-price row is dropped (10:00 … 16:00 kept)", c.bars.length === 7 && c.bars[6].t === Z("2026-12-30T09:00:00Z"), c.bars.map(function (x) { return x.t; }));

var BTC_META = { gmtoffset: 0, exchangeTimezoneName: "UTC", instrumentType: "CRYPTOCURRENCY",
  currentTradingPeriod: { regular: { start: Z("2026-12-31T00:00:00Z"), end: Z("2026-12-31T23:59:00Z"), gmtoffset: 0 } },
  tradingPeriods: [period("2026-12-31T00:00:00Z", "2026-12-31T23:59:00Z", 0)] };
var BTC_1H = hours("2026-12-31", "00:00", 12, 60, 50000).concat([[Z("2026-12-31T11:26:00Z"), 50011, 50020, 50000, 50015, 7]]);
var d = IB.parseChart(chart(BTC_META, BTC_1H), "1h", Z("2026-12-31T11:26:30Z"));
t("BTC 1h: the off-grid 11:26 row is dropped · 12 bars 00:00 … 11:00", d.bars.length === 12 && d.bars[11].t === Z("2026-12-31T11:00:00Z"), d.bars.map(function (x) { return x.t; }));
t("BTC: allDay true (trading period ≥ 86,340 s)", d.allDay === true);
t("BTC 1h at 11:26: the 11:00 bar is unfinished → partialLast true", d.partialLast === true);

console.log("== groupHours ==");
var g4 = IB.parseChart(chart(US_META, US_1H), "4h", Z("2026-12-31T03:00:00Z"));
var day2 = g4.bars.filter(function (x) { return x.t >= Z("2026-12-30T00:00:00Z"); });
t("US 4h: 2 bars a day, at 09:30 and 13:30 New York", g4.bars.length === 4 && day2.length === 2 && day2[0].t === Z("2026-12-30T14:30:00Z") && day2[1].t === Z("2026-12-30T18:30:00Z"), g4.bars.map(function (x) { return x.t; }));
// day 2 rows i = 0..6, prices base 200 + i: o = 200+i, h = 202+i, l = 199+i, c = 201+i, v = 1000+i
t("US 4h 13:30 bar: O of 13:30 · H/L max/min · C of 15:30 · V sum", day2[1].open === 204 && day2[1].high === 208 && day2[1].low === 203 && day2[1].close === 207 && day2[1].volume === 1004 + 1005 + 1006, day2[1]);
var g12 = IB.parseChart(chart(US_META, US_1H), "12h", Z("2026-12-31T03:00:00Z"));
t("US 12h: one bar a day", g12.bars.length === 2 && g12.bars[1].open === 200 && g12.bars[1].close === 207, g12.bars);
var BTC_DAY = hours("2026-12-30", "00:00", 24, 60, 49000);
var BTC_META2 = Object.assign({}, BTC_META, { tradingPeriods: [period("2026-12-30T00:00:00Z", "2026-12-30T23:59:00Z", 0)] });
var b4 = IB.parseChart(chart(BTC_META2, BTC_DAY), "4h", Z("2026-12-31T05:00:00Z"));
t("BTC 4h: 6 bars a UTC day at 00/04/08/12/16/20", b4.bars.length === 6 && b4.bars.every(function (x, i) { return x.t === Z("2026-12-30T00:00:00Z") + i * 4 * 3600; }), b4.bars.map(function (x) { return x.t; }));
var b12 = IB.parseChart(chart(BTC_META2, BTC_DAY), "12h", Z("2026-12-31T05:00:00Z"));
t("BTC 12h: 00:00 and 12:00", b12.bars.length === 2 && b12.bars[1].t === Z("2026-12-30T12:00:00Z"));
var DST_META = Object.assign({}, US_META, { tradingPeriods: [period("2026-07-15T13:30:00Z", "2026-07-15T20:00:00Z", -14400), period("2026-12-30T14:30:00Z", "2026-12-30T21:00:00Z", -18000)] });
var dst = IB.parseChart(chart(DST_META, hours("2026-07-15", "13:30", 7, 60, 100).concat(hours("2026-12-30", "14:30", 7, 60, 200))), "4h", Z("2026-12-31T03:00:00Z"));
t("DST: a 13:30Z (summer) day and a 14:30Z (winter) day both give 2 bars (4h)", dst.bars.length === 4 && dst.bars[0].t === Z("2026-07-15T13:30:00Z") && dst.bars[1].t === Z("2026-07-15T17:30:00Z") && dst.bars[2].t === Z("2026-12-30T14:30:00Z"), dst.bars.map(function (x) { return new Date(x.t * 1000).toISOString(); }));
// live 2026-12-31: BTC days whose 00:00 row had close null gave 4h bars at 07:00 / 10:00 / 19:00 … when chunks started
// at the first bar present — they start at the day's trading-period start instead (US 09:30 · SET 10:00 · BTC 00:00)
var late = IB.parseChart(chart(US_META, hours("2026-12-30", "16:30", 5, 60, 300)), "4h", Z("2026-12-31T03:00:00Z"));
t("a day missing its first hours still chunks from its trading-period start (09:30 · 13:30 ET)", late.bars.length === 2 && late.bars[0].t === Z("2026-12-30T14:30:00Z") && late.bars[1].t === Z("2026-12-30T18:30:00Z") && late.bars[0].open === 300 && late.bars[0].close === 302, late.bars);
var btcHole = BTC_DAY.slice(); btcHole[0] = [btcHole[0][0], 1, 1, 1, null, 0]; btcHole[1] = [btcHole[1][0], 1, 1, 1, null, 0];
var bh = IB.parseChart(chart(BTC_META2, btcHole), "4h", Z("2026-12-31T05:00:00Z"));
t("BTC day whose 00:00 and 01:00 closes are null: 4h bars still at 00/04/…/20 UTC", bh.bars.length === 6 && bh.bars.every(function (x, i) { return x.t === Z("2026-12-30T00:00:00Z") + i * 4 * 3600; }) && bh.bars[0].open === 49002, bh.bars.map(function (x) { return new Date(x.t * 1000).toISOString(); }));
var bh1 = IB.parseChart(chart(BTC_META2, btcHole), "1h", Z("2026-12-31T05:00:00Z"));
t("…and its 1h bars stay on the hour (22 bars, 02:00 first)", bh1.bars.length === 22 && bh1.bars[0].t === Z("2026-12-30T02:00:00Z"), bh1.bars.length);
var nf = IB.parseChart(chart({ gmtoffset: -18000 }, hours("2026-12-30", "16:30", 5, 60, 300)), "4h", Z("2026-12-31T03:00:00Z"));
t("no tradingPeriods: chunks fall back to the day's first bar (11:30 ET)", nf.bars.length === 2 && nf.bars[0].t === Z("2026-12-30T16:30:00Z") && nf.bars[1].t === Z("2026-12-30T20:30:00Z"), nf.bars.map(function (x) { return x.t; }));
var p4 = IB.parseChart(chart(US_META, US_1H.slice(0, 7).concat(hours("2026-12-30", "14:30", 7, 60, 200))), "4h", Z("2026-12-30T20:45:00Z"));
t("US 4h at 15:45 ET: the 13:30 chunk is unfinished → partialLast true", p4.partialLast === true);

console.log("== 1wk / 1mo ==");
var W_META = { gmtoffset: -18000, exchangeTimezoneName: "America/New_York", currentTradingPeriod: US_META.currentTradingPeriod };
var wk = IB.parseChart(chart(W_META, [[Z("2026-12-14T05:00:00Z"), 1, 2, 0.5, 1.5, 10], [Z("2026-12-21T05:00:00Z"), 1.5, 3, 1, 2, 11], [Z("2026-12-28T05:00:00Z"), 2, 2.5, 1.8, 2.2, 12], [Z("2026-12-30T21:00:01Z"), 2.1, 2.9, 1.7, 2.4, 5]]), "1wk", Z("2026-12-31T03:00:00Z"));
t("1wk: each bar carries its exchange-local date", wk.bars.map(function (x) { return x.date; }).join() === "2026-12-14,2026-12-21,2026-12-28", wk.bars.map(function (x) { return x.date; }));
t("1wk: the last-price row folds into its week (close 2.4 · high 2.9 · low 1.7 · volume kept)", wk.bars.length === 3 && wk.bars[2].close === 2.4 && wk.bars[2].high === 2.9 && wk.bars[2].low === 1.7 && wk.bars[2].volume === 12 && wk.bars[2].open === 2, wk.bars[2]);
t("1wk: this week is not over → partialLast true", wk.partialLast === true);
var mo = IB.parseChart(chart(W_META, [[Z("2026-07-01T04:00:00Z"), 1, 2, 0.5, 1.5, 10], [Z("2026-08-01T04:00:00Z"), 1.5, 3, 1, 2, 11]]), "1mo", Z("2026-12-31T03:00:00Z"));
t("1mo: a summer month (04:00Z = EDT midnight, meta gmtoffset is EST) is still dated the 1st", mo.bars.map(function (x) { return x.date; }).join() === "2026-07-01,2026-08-01", mo.bars.map(function (x) { return x.date; }));
t("1mo: August 2026 ended long ago → partialLast false", mo.partialLast === false);
var moNew = IB.parseChart(chart(W_META, [[Z("2026-11-01T04:00:00Z"), 1, 2, 0.5, 1.5, 10], [Z("2026-12-31T15:00:00Z"), 1.5, 3, 1, 2, 11]]), "1mo", Z("2026-12-31T16:00:00Z"));
t("1mo: a last-price row outside the last month's span (no December row yet) is dropped", moNew.bars.length === 1 && moNew.bars[0].date === "2026-11-01", moNew.bars);
// final review (2026-12-31): a 24-hour market's last-price row asked between 23:00 and 01:00 UTC sits near "midnight"
// and used to stay as a bar of its own (an extra one-day candle every morning 06:00–08:00 Thai) — it is told apart by
// its time not being a whole hour (Yahoo's period rows always are), then folded by calendar period
var B_META = { gmtoffset: 0, exchangeTimezoneName: "UTC", currentTradingPeriod: { regular: { start: Z("2026-12-31T00:00:00Z"), end: Z("2026-12-31T23:59:00Z"), gmtoffset: 0 } } };
var BW = [[Z("2026-12-21T00:00:00Z"), 40, 45, 39, 44, 100], [Z("2026-12-28T00:00:00Z"), 44, 50, 43, 49, 200]];
var bThu = IB.parseChart(chart(B_META, BW.concat([[Z("2026-12-31T00:20:13Z"), 49.5, 52, 49, 51, 7]])), "1wk", Z("2026-12-31T00:20:13Z"));
t("BTC 1wk, row at Thu 00:20Z → folded into the 28 Dec week (2 bars · close 51 · high 52)", bThu.bars.length === 2 && bThu.bars[1].date === "2026-12-28" && bThu.bars[1].close === 51 && bThu.bars[1].high === 52, bThu.bars.map(function (x) { return x.date + " C" + x.close; }));
var bWed = IB.parseChart(chart(B_META, BW.concat([[Z("2026-12-30T23:30:41Z"), 49.5, 52, 42, 51, 7]])), "1wk", Z("2026-12-30T23:30:41Z"));
t("BTC 1wk, row at Wed 23:30Z → folded into the 28 Dec week (no 31 Dec / 1 Jan bar · low 42)", bWed.bars.length === 2 && bWed.bars[1].date === "2026-12-28" && bWed.bars[1].low === 42, bWed.bars.map(function (x) { return x.date + " C" + x.close; }));
var bSun = IB.parseChart(chart(B_META, BW.concat([[Z("2027-01-03T23:30:41Z"), 49.5, 52, 42, 51, 7]])), "1wk", Z("2027-01-03T23:30:41Z"));
t("BTC 1wk, row at Sun 23:30Z → still the 28 Dec week (not a 4 Jan bar)", bSun.bars.length === 2 && bSun.bars[1].date === "2026-12-28" && bSun.bars[1].close === 51, bSun.bars.map(function (x) { return x.date + " C" + x.close; }));
var bMon = IB.parseChart(chart(B_META, BW.concat([[Z("2027-01-04T00:20:13Z"), 49.5, 52, 49, 51, 7]])), "1wk", Z("2027-01-04T00:20:13Z"));
t("BTC 1wk, row at Mon 00:20Z with no 4 Jan row yet → a new week dated 2027-01-04 (its own OHLCV · partial)", bMon.bars.length === 3 && bMon.bars[2].date === "2027-01-04" && bMon.bars[2].open === 49.5 && bMon.bars[2].close === 51 && bMon.bars[2].volume === 7 && bMon.partialLast === true, bMon.bars.map(function (x) { return x.date + " C" + x.close; }));
var bMo = IB.parseChart(chart(B_META, [[Z("2026-11-01T00:00:00Z"), 40, 45, 39, 44, 100], [Z("2026-12-01T00:00:00Z"), 44, 50, 43, 49, 200], [Z("2026-12-15T00:30:09Z"), 49.5, 53, 49, 52, 7]]), "1mo", Z("2026-12-15T00:30:09Z"));
t("BTC 1mo, row at 00:30Z on 15 Dec → folded into December (no 15 Dec bar · close 52 · high 53)", bMo.bars.length === 2 && bMo.bars[1].date === "2026-12-01" && bMo.bars[1].close === 52 && bMo.bars[1].high === 53, bMo.bars.map(function (x) { return x.date + " C" + x.close; }));

console.log("== odd input ==");
var e = IB.parseChart(null, "1h", Z("2026-12-31T00:00:00Z"));
t("no result → bars [] (no throw)", Array.isArray(e.bars) && e.bars.length === 0);
var f = IB.parseChart(chart({ gmtoffset: -18000 }, hours("2026-12-30", "14:30", 3, 60, 10)), "1h", Z("2026-12-31T00:00:00Z"));
t("no tradingPeriods → grid rule only, meta gmtoffset (3 bars)", f.bars.length === 3, f.bars);
t("INTERVALS has exactly 15m 1h 4h 12h 1wk 1mo", Object.keys(IB.INTERVALS).sort().join() === ["12h", "15m", "1h", "1mo", "1wk", "4h"].join());

console.log("== fetchIntraday ==");
(async function () {
  var http = require(path.join(__dirname, "..", "lib", "http.js"));
  var realY = http.yahooChartJson, asked = [];
  http.yahooChartJson = function (p, s) { asked.push({ p: p, s: s }); return Promise.resolve({ chart: { result: [chart(US_META, US_1H)] } }); };
  try {
    var r = await IB.fetchIntraday("PLTR", "4h", Z("2026-12-31T03:00:00Z"));
    t("4h asks Yahoo for 1h over 730 days, regular hours only, generic UA", /interval=1h/.test(asked[0].p) && /range=730d/.test(asked[0].p) && /includePrePost=false/.test(asked[0].p) && asked[0].s.userAgent === "portfolio-dashboard/1.0", asked[0]);
    t("…and answers { symbol, interval, bars, partialLast, fetchedAt }", r.interval === "4h" && r.bars.length === 4 && typeof r.fetchedAt === "string" && r.partialLast === false, r);
    asked = [];
    await IB.fetchIntraday("AAPL", "1mo", 1798700000);
    t("1mo asks with period1=0&period2=<now>, never range=max", /interval=1mo/.test(asked[0].p) && /period1=0&period2=1798700000/.test(asked[0].p) && !/range=max/.test(asked[0].p), asked[0].p);
    asked = [];
    await IB.fetchIntraday("BTCUSD", "15m", 1798700000);
    t("15m: range=60d · BTCUSD asked as BTC-USD", /\/BTC-USD\?/.test(asked[0].p) && /interval=15m/.test(asked[0].p) && /range=60d/.test(asked[0].p), asked[0].p);
    http.yahooChartJson = function () { return Promise.reject(new Error("Yahoo request failed (429)")); };
    var x = await IB.fetchIntraday("PLTR", "1h", 1798700000);
    t("Yahoo fails → resolves bars [] with the error (no throw)", Array.isArray(x.bars) && x.bars.length === 0 && /429/.test(x.error), x);
  } finally { http.yahooChartJson = realY; }
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (err) { console.log("  FAIL  test threw — " + (err && err.stack || err)); process.exit(1); });
