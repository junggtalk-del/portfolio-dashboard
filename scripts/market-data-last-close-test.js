// Shared market-data provider (lib/backtest/marketDataProvider.js) — the last session's close
//   node scripts/market-data-last-close-test.js
// Yahoo's daily chart often sends the latest finished session with open / high / low / volume but `close: null`
// for hours after the bell, while the same answer's quote (meta.regularMarketPrice, stamped meta.regularMarketTime)
// already carries that session's last regular price. Seen 2026-12-16 06:22 UTC for META, SPCX, ASML: the 15 Dec bar
// had no close; every page on this provider was one session behind.
// What must stay true:
//   · a bar's missing close is taken from the quote only when the quote belongs to that bar's own day AND was
//     stamped at or after that session's end — a closing print, never a mid-session or pre-auction price
//   · a session still open never gets a close this way · a market that never closes (BTC-USD) never does
//   · a hole on any other day is never filled · a price far outside the bar's own range is not its close
//   · everything Yahoo sent complete is passed through untouched
// Fixtures are shaped like the real answer; no network (lib/http is replaced by a stub).
"use strict";
var path = require("path");
var ROOT = path.join(__dirname, "..");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600) : "")); }
}
function T(iso) { return Math.floor(Date.parse(iso) / 1000); }

// lib/http is the provider's only door to the network — swap it before the provider loads
var httpPath = require.resolve(path.join(ROOT, "lib", "http.js"));
var httpCalls = [], httpAnswer = null;
require.cache[httpPath] = { id: httpPath, filename: httpPath, loaded: true, exports: {
  // httpAnswer: the answer · or a function (url) → the answer (one that throws = the request failed)
  yahooChartJson: function (url) {
    httpCalls.push(String(url));
    try { return Promise.resolve(typeof httpAnswer === "function" ? httpAnswer(String(url)) : httpAnswer); } catch (e) { return Promise.reject(e); }
  },
  fetchWithTimeout: function () { return Promise.reject(new Error("no network in tests")); },
  sleep: function () { return Promise.resolve(); }
} };
var provider = null;
try { provider = require(path.join(ROOT, "lib", "backtest", "marketDataProvider.js")); } catch (e) { provider = null; }
var I = provider && provider.__internals;
if (!I || typeof I.barsFromYahooChart !== "function") {
  t("marketDataProvider exposes __internals.barsFromYahooChart(result)", false, "missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}

// META as Yahoo answered at 2026-12-16 06:22 UTC: 11, 14, 15 Dec (New York) — the 15 Dec bar has no close.
var NY = { start: "2026-12-15T14:30:00Z", end: "2026-12-15T21:00:00Z" };          // 15 Dec's regular session
var NY_NEXT = { start: "2026-12-16T14:30:00Z", end: "2026-12-16T21:00:00Z" };     // what Yahoo shows once it has moved on
function chart(o) {
  o = o || {};
  var period = o.period === undefined ? NY_NEXT : o.period;
  var meta = { currency: "USD", symbol: "META", gmtoffset: -18000, exchangeTimezoneName: "America/New_York",
    regularMarketPrice: 657.72, regularMarketTime: T("2026-12-15T21:00:01Z") };
  if (period) meta.currentTradingPeriod = { regular: { start: T(period.start), end: T(period.end) } };
  Object.keys(o.meta || {}).forEach(function (k) { if (o.meta[k] === undefined) delete meta[k]; else meta[k] = o.meta[k]; });
  return {
    meta: o.noMeta ? undefined : meta,
    timestamp: [T("2026-12-11T14:30:00Z"), T("2026-12-14T14:30:00Z"), T("2026-12-15T14:30:00Z")],
    indicators: { quote: [{
      open: [668.05, 687.56, 673.6], high: [688, 692.65, 678.4125], low: [660.53, 657.19, 657.71],
      close: o.close || [687.34, 659.14, null], volume: [22289800, 16389400, 11810259]
    }] }
  };
}
function at(iso, price) { var m = { regularMarketTime: T(iso) }; if (price !== undefined) m.regularMarketPrice = price; return m; }
function dates(bars) { return bars.map(function (b) { return b.date; }); }
function last(bars) { return bars[bars.length - 1]; }
function filled(bars, price) { return bars.length === 3 && last(bars).date === "2026-12-15" && last(bars).close === (price === undefined ? 657.72 : price); }
function left(bars) { return bars.length === 2 && last(bars).date === "2026-12-14"; }

console.log("== what Yahoo sent complete is passed through ==");
var full = I.barsFromYahooChart(chart({ close: [687.34, 659.14, 661.5] }));
t("three complete bars → three bars, dated by the exchange's own day, closes as sent", JSON.stringify(dates(full)) === JSON.stringify(["2026-12-11", "2026-12-14", "2026-12-15"]) && full[2].close === 661.5 && full[0].close === 687.34, full);
t("…a complete last bar is never replaced by the quote (661.5 stays, not 657.72)", last(full).close === 661.5);
var broken = chart({ close: [687.34, 659.14, 661.5] });
broken.indicators.quote[0].open[1] = null;
t("a row with a close but no open (a broken row) is left out, as it always was", JSON.stringify(dates(I.barsFromYahooChart(broken))) === JSON.stringify(["2026-12-11", "2026-12-15"]), I.barsFromYahooChart(broken));

console.log("== the last session's close, when Yahoo leaves it empty ==");
var real = I.barsFromYahooChart(chart());
t("the real case (16 Dec 06:22 UTC · quote of 15 Dec 21:00:01 · Yahoo already on 16 Dec's session): the 15 Dec bar comes back with close 657.72", filled(real), real);
t("…its open, high, low and volume are the bar's own", last(real).open === 673.6 && last(real).high === 678.4125 && last(real).low === 657.71 && last(real).volume === 11810259, last(real));
t("…the earlier bars are untouched", real[0].close === 687.34 && real[1].close === 659.14);
t("Yahoo still showing 15 Dec's own session (14:30 → 21:00 UTC), quote stamped a second after its end → filled", filled(I.barsFromYahooChart(chart({ period: NY }))));
t("a quote stamped exactly at the bell (21:00:00, as SPCX's was) → filled — Yahoo on the bar's day or already on the next", filled(I.barsFromYahooChart(chart({ period: NY, meta: at("2026-12-15T21:00:00Z") }))) && filled(I.barsFromYahooChart(chart({ meta: at("2026-12-15T21:00:00Z") }))));

console.log("== a quote from before the session's end is not a close ==");
t("15 Dec 18:00 UTC, New York trading, last close empty → the 15 Dec bar is left out (latest bar = 14 Dec)", left(I.barsFromYahooChart(chart({ period: NY, meta: at("2026-12-15T18:00:00Z", 670.1) }))));
t("a last trade one second before the bell (20:59:59) — the closing print has not come yet → not filled", left(I.barsFromYahooChart(chart({ period: NY, meta: at("2026-12-15T20:59:59Z") }))));
t("…the same once Yahoo has moved on to 16 Dec: a 20:59:59 quote is still not the close", left(I.barsFromYahooChart(chart({ meta: at("2026-12-15T20:59:59Z") }))));
t("a quote that stopped updating mid-session (15 Dec 17:00, price 670) while Yahoo is already on 16 Dec → not filled with 670", left(I.barsFromYahooChart(chart({ meta: at("2026-12-15T17:00:00Z", 670) }))));
t("an early close Yahoo's session times do not show (last trade 18:00, stated end 21:00) → waits for Yahoo's own close", left(I.barsFromYahooChart(chart({ period: NY, meta: at("2026-12-15T18:00:00Z") }))));
var liveBar = I.barsFromYahooChart(chart({ period: NY, close: [687.34, 659.14, 670.1], meta: at("2026-12-15T18:00:00Z", 670.1) }));
t("a bar Yahoo itself sends with a price while the session is open is passed through as before (unchanged behaviour)", liveBar.length === 3 && last(liveBar).close === 670.1);
// Bangkok (UTC+7): the session ends 16:30 local (09:30 UTC) and the official close comes from the closing auction a few
// minutes later — seen 2026-12-16: PTT.BK's close of 15 Dec was stamped 09:38:23 UTC
function bangkok(quoteAt, price) {
  return { meta: { gmtoffset: 25200, regularMarketPrice: price, regularMarketTime: T(quoteAt), currentTradingPeriod: { regular: { start: T("2026-12-16T03:00:00Z"), end: T("2026-12-16T09:30:00Z") } } },
    timestamp: [T("2026-12-15T03:00:00Z"), T("2026-12-16T03:00:00Z")],
    indicators: { quote: [{ open: [37.8, 37.5], high: [37.8, 37.75], low: [37.5, 37.25], close: [37.5, null], volume: [10, 20] }] } };
}
var preAuction = I.barsFromYahooChart(bangkok("2026-12-16T09:20:00Z", 37.25));
t("Bangkok, the last trade before the closing auction (16:20 local, session ends 16:30) → not the close: 16 Dec stays out", preAuction.length === 1 && last(preAuction).date === "2026-12-15", preAuction);
var auction = I.barsFromYahooChart(bangkok("2026-12-16T09:38:23Z", 37.5));
t("…the auction's own print (16:38 local) → 16 Dec closes at 37.5", auction.length === 2 && last(auction).date === "2026-12-16" && last(auction).close === 37.5, auction);
// Friday's bar on a Monday morning: Yahoo's session is three days on — Friday's end is the same clock time, three days back
function weekend(quoteAt) {
  var c = chart({ period: { start: "2026-12-14T14:30:00Z", end: "2026-12-14T21:00:00Z" }, close: [687.34, null], meta: at(quoteAt) });
  c.timestamp = [T("2026-12-10T14:30:00Z"), T("2026-12-11T14:30:00Z")];   // Thursday · Friday
  return I.barsFromYahooChart(c);
}
var friClose = weekend("2026-12-11T21:00:01Z"), friMid = weekend("2026-12-11T20:30:00Z");
t("Friday's empty close, read on Monday (Yahoo three days on): Friday's 21:00:01 quote fills it · a Friday 20:30 quote does not", friClose.length === 2 && last(friClose).date === "2026-12-11" && last(friClose).close === 657.72 && friMid.length === 1 && last(friMid).date === "2026-12-10", [friClose, friMid]);

console.log("== the quote must belong to the bar's own day ==");
t("quote stamped 14 Dec while the empty bar is 15 Dec → not filled", left(I.barsFromYahooChart(chart({ meta: at("2026-12-14T21:00:01Z", 659.14) }))));
t("quote stamped 16 Dec (the next session already trading) → the 15 Dec bar is not filled with a 16 Dec price", left(I.barsFromYahooChart(chart({ meta: at("2026-12-16T15:00:00Z", 640) }))));
t("Yahoo's session calendar is behind the bar (still on 14 Dec while the empty bar is 15 Dec) → it cannot vouch for it: not filled", left(I.barsFromYahooChart(chart({ period: { start: "2026-12-14T14:30:00Z", end: "2026-12-14T21:00:00Z" } }))));

console.log("== a market that never closes gets no close from the quote ==");
// BTC-USD shape: the "regular" session runs midnight to midnight UTC, so no quote of day D is ever at or after D's end
function always(period, quoteAt) {
  return { meta: { gmtoffset: 0, regularMarketPrice: 104000, regularMarketTime: T(quoteAt), currentTradingPeriod: { regular: { start: T(period.start), end: T(period.end) } } },
    timestamp: [T("2026-12-14T00:00:00Z"), T("2026-12-15T00:00:00Z")],
    indicators: { quote: [{ open: [101000, 102000], high: [103000, 105000], low: [100000, 101500], close: [102000, null], volume: [1, 2] }] } };
}
var btcOpen = I.barsFromYahooChart(always({ start: "2026-12-15T00:00:00Z", end: "2026-12-16T00:00:00Z" }, "2026-12-15T18:00:00Z"));
var btcNext = I.barsFromYahooChart(always({ start: "2026-12-16T00:00:00Z", end: "2026-12-17T00:00:00Z" }, "2026-12-15T23:59:30Z"));
t("a 24-hour session (00:00 → 00:00 UTC): a live price of 15 Dec is not 15 Dec's close — while that day runs, and after Yahoo has moved on", btcOpen.length === 1 && last(btcOpen).date === "2026-12-14" && btcNext.length === 1, [btcOpen, btcNext]);

console.log("== nothing to go on → nothing invented ==");
[["no quote price", { regularMarketPrice: undefined }], ["quote price 0", { regularMarketPrice: 0 }], ["quote price negative", { regularMarketPrice: -3 }], ["quote price as text", { regularMarketPrice: "abc" }],
  ["no quote time", { regularMarketTime: undefined }]].forEach(function (c) {
  t(c[0] + " → the bar stays out", left(I.barsFromYahooChart(chart({ meta: c[1] }))));
});
t("no session times in the answer → the bar stays out", left(I.barsFromYahooChart(chart({ period: null }))));
t("no meta at all → the bar stays out, no throw", (function () { try { return left(I.barsFromYahooChart(chart({ noMeta: true }))); } catch (e) { return false; } })());
t("an empty / missing chart result → [] (no throw)", (function () { try { return I.barsFromYahooChart(undefined).length === 0 && I.barsFromYahooChart({}).length === 0; } catch (e) { return false; } })());

console.log("== only the quote's own day, and only its close ==");
var hole = I.barsFromYahooChart(chart({ close: [687.34, null, 661.5] }));
t("an empty close in the middle (14 Dec) is never filled from the quote", JSON.stringify(dates(hole)) === JSON.stringify(["2026-12-11", "2026-12-15"]) && last(hole).close === 661.5, hole);
var twoHoles = I.barsFromYahooChart(chart({ close: [687.34, null, null] }));
t("…two empty closes: the last one takes the quote, the one before it stays out", JSON.stringify(dates(twoHoles)) === JSON.stringify(["2026-12-11", "2026-12-15"]) && last(twoHoles).close === 657.72, twoHoles);
var noOhl = chart();
noOhl.indicators.quote[0].open[2] = null; noOhl.indicators.quote[0].high[2] = null; noOhl.indicators.quote[0].low[2] = null;
t("a last bar with no open / high / low either (seen on BTC-USD) is not rebuilt from one price", left(I.barsFromYahooChart(noOhl)));
// seen 2026-12-16 07:36 UTC on ^VIX and ^VXN: the 15 Dec bar came as open 0 · high 0 · low 0 · close null, quote 25.4
var zeros = chart({ meta: { regularMarketPrice: 25.4, regularMarketTime: T("2026-12-15T21:15:01Z") } });
zeros.indicators.quote[0].open[2] = 0; zeros.indicators.quote[0].high[2] = 0; zeros.indicators.quote[0].low[2] = 0;
t("…nor one that came as open 0 · high 0 · low 0 (seen on ^VIX, ^VXN): no bar with an open of 0 is ever made up", left(I.barsFromYahooChart(zeros)), I.barsFromYahooChart(zeros));
// the next session has opened but nothing has traded yet: Yahoo has added an empty 16 Dec bar behind the 15 Dec one,
// and the quote is still 15 Dec's closing print — the 15 Dec bar is no longer the last entry, but that is still its close
var nextEmpty = chart();
nextEmpty.timestamp.push(T("2026-12-16T14:30:00Z"));
["open", "high", "low", "close", "volume"].forEach(function (k) { nextEmpty.indicators.quote[0][k].push(null); });
t("an empty bar for the next session behind it (16 Dec opened, nothing traded yet): the 15 Dec bar still takes its close from the quote of its own day", filled(I.barsFromYahooChart(nextEmpty)));

console.log("== the close must be a price that bar could have had ==");
var above = I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 680 } }));
var below = I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 655 } }));
t("a closing print just outside the bar's high–low widens the range to hold it (close 680 → high 680 · close 655 → low 655)", last(above).close === 680 && last(above).high === 680 && last(above).low === 657.71 && last(below).close === 655 && last(below).low === 655 && last(below).high === 678.4125, [last(above), last(below)]);
t("a quote ten times the bar's own prices (history already split-adjusted, the quote not) is not that bar's close → the bar stays out", left(I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 6577.2 } }))));
t("…nor one a tenth of them", left(I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 65.77 } }))));
// the bar: high 678.4125 · low 657.71 → up to 5% beyond either is still taken (712.33 / 624.82)
t("up to 5% beyond the bar's range is still a close (712 above a high of 678.41 · 625 below a low of 657.71) · further is not (713 · 624)",
  filled(I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 712 } })), 712) && filled(I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 625 } })), 625) &&
  left(I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 713 } }))) && left(I.barsFromYahooChart(chart({ meta: { regularMarketPrice: 624 } }))));

console.log("== exchanges east of UTC: the day is the exchange's day ==");
// Sydney: 15 Dec's session opens 14 Dec 23:00 UTC (10:00 local, UTC+11) and ends 15 Dec 05:00 UTC
function sydney(period, quoteAt) {
  return { meta: { gmtoffset: 39600, regularMarketPrice: 41.2, regularMarketTime: T(quoteAt), currentTradingPeriod: { regular: { start: T(period.start), end: T(period.end) } } },
    timestamp: [T("2026-12-13T23:00:00Z"), T("2026-12-14T23:00:00Z")],
    indicators: { quote: [{ open: [40, 41], high: [41.5, 41.6], low: [39.8, 40.7], close: [41, null], volume: [10, 20] }] } };
}
var syd = I.barsFromYahooChart(sydney({ start: "2026-12-15T23:00:00Z", end: "2026-12-16T05:00:00Z" }, "2026-12-15T05:10:00Z"));
t("bar opening 14 Dec 23:00 UTC is 15 Dec in Sydney · the quote of 15 Dec 05:10 UTC is the same local day, after that session's end → filled, dated 2026-12-15", syd.length === 2 && last(syd).date === "2026-12-15" && last(syd).close === 41.2, syd);
var sydOpen = I.barsFromYahooChart(sydney({ start: "2026-12-14T23:00:00Z", end: "2026-12-15T05:00:00Z" }, "2026-12-15T04:00:00Z"));
t("…the same session an hour before its end → not filled", sydOpen.length === 1 && last(sydOpen).date === "2026-12-14", sydOpen);

console.log("== a 24-hour market: an empty close is the next day's open (2026-12-18) ==");
// Yahoo answered BTC-USD / ETH-USD on 2026-12-18 with the 17 Dec bar's close null. A market that trades around the
// clock opens day D+1 at day D's close (one year of BTC/ETH: the two differ by at most 0.04%), so the next bar's open
// IS that close. Real numbers: BTC 17 Dec open 43,981.74 · high 46,411.39 · low 43,844.64 · 18 Dec open 44,769.47.
function crypto(o) {
  o = o || {};
  var ts = o.ts || ["2026-12-16T00:00:00Z", "2026-12-17T00:00:00Z", "2026-12-18T00:00:00Z"];
  var q = { open: [44234.39, 43981.74, 44769.47], high: [45168.18, 46411.39, 45415.12], low: [42477.93, 43844.64, 44324.97], close: [43988.54, null, 44700.57], volume: [3, 2, 1] };
  Object.keys(o.q || {}).forEach(function (k) { q[k] = o.q[k]; });
  return { meta: { gmtoffset: 0, regularMarketPrice: 44700.57, regularMarketTime: T("2026-12-18T04:40:00Z"),
      currentTradingPeriod: { regular: { start: T("2026-12-18T00:00:00Z"), end: T("2026-12-18T23:59:00Z") } } },
    timestamp: ts.slice(0, q.open.length).map(T), indicators: { quote: [q] } };
}
var cFill = I.barsFromYahooChart(crypto());
t("BTC 17 Dec's empty close → 18 Dec's open 44,769.47 (all three days kept)", cFill.length === 3 && cFill[1].date === "2026-12-17" && cFill[1].close === 44769.47, cFill);
var cGap = I.barsFromYahooChart(crypto({ ts: ["2026-12-16T00:00:00Z", "2026-12-17T00:00:00Z", "2026-12-19T00:00:00Z"] }));
t("…the next bar is not exactly one day on (19 Dec) → 17 Dec stays out", JSON.stringify(dates(cGap)) === JSON.stringify(["2026-12-16", "2026-12-19"]), cGap);
var cNoOpen = I.barsFromYahooChart(crypto({ q: { open: [44234.39, 43981.74, null] } }));
t("…the next bar has no open → 17 Dec stays out", JSON.stringify(dates(cNoOpen)) === JSON.stringify(["2026-12-16"]), cNoOpen);
var cLast = I.barsFromYahooChart(crypto({ q: { open: [44234.39, 43981.74], high: [45168.18, 46411.39], low: [42477.93, 43844.64], close: [43988.54, null], volume: [3, 2] } }));
t("…no next bar yet (07:00 Thai: 18 Dec not in the answer) → 17 Dec stays out", JSON.stringify(dates(cLast)) === JSON.stringify(["2026-12-16"]), cLast);
var cFar = I.barsFromYahooChart(crypto({ q: { open: [44234.39, 43981.74, 48800] } }));   // 46,411.39 × 1.05 = 48,731.96
t("…a next open more than 5% beyond 17 Dec's range (48,800) is not its close → stays out", JSON.stringify(dates(cFar)) === JSON.stringify(["2026-12-16", "2026-12-18"]), cFar);
var cBad = ["abc", 0, -5].map(function (v) { return I.barsFromYahooChart(crypto({ q: { open: [44234.39, 43981.74, v] } })); });
t("…a next open that is text / 0 / negative → 17 Dec stays out (never a close of 0)", cBad.every(function (b) { return b.every(function (r) { return r.date !== "2026-12-17"; }); }), cBad);
var stockHole = I.barsFromYahooChart(chart({ close: [687.34, null, 661.5] }));
t("a New York session is not a 24-hour market: 14 Dec's empty close is never 15 Dec's open (673.6)", JSON.stringify(dates(stockHole)) === JSON.stringify(["2026-12-11", "2026-12-15"]), stockHole);

console.log("== a 24-hour market: the cache must not stand in for a day the live answer held back ==");
t("provider exposes __internals.heldBackDays(result) and __internals.mergeLive(cached, bars, heldBack)", typeof I.heldBackDays === "function" && typeof I.mergeLive === "function");
if (typeof I.heldBackDays === "function" && typeof I.mergeLive === "function") {
  t("heldBackDays: 17 Dec came back empty with nothing to fill it → [\"2026-12-17\"]", JSON.stringify(I.heldBackDays(crypto({ q: { open: [44234.39, 43981.74], high: [45168.18, 46411.39], low: [42477.93, 43844.64], close: [43988.54, null], volume: [3, 2] } }))) === JSON.stringify(["2026-12-17"]));
  t("heldBackDays: filled from the next open → []", JSON.stringify(I.heldBackDays(crypto())) === "[]");
  t("heldBackDays: a New York session's empty close in the MIDDLE of the answer is not held back (stocks unchanged) → []", JSON.stringify(I.heldBackDays(chart({ close: [687.34, null, 661.5] }))) === "[]");
  // 2026-12-30: a US close counts from 22:00 UTC (05:00 Thai) and /api/ohlc asks for the day from then — a stock's NEWEST
  // day left without a close (the quote cannot vouch for it) is held back, so the server cache's mid-session copy of
  // that day cannot stand in for its close
  var openNull = chart({ period: NY, meta: at("2026-12-15T20:59:59Z") });
  t("heldBackDays: a stock's newest day with an empty close the quote cannot vouch for (20:59:59) → [\"2026-12-15\"]", JSON.stringify(I.heldBackDays(openNull)) === JSON.stringify(["2026-12-15"]), I.heldBackDays(openNull));
  t("…its newest day filled from the quote (the real case) → []", JSON.stringify(I.heldBackDays(chart())) === "[]", I.heldBackDays(chart()));
  t("…its newest day with a close Yahoo sent → []", JSON.stringify(I.heldBackDays(chart({ close: [687.34, 659.14, 661.5] }))) === "[]");
  var lastEmpty = chart({ period: NY, meta: at("2026-12-15T20:59:59Z") });
  ["open", "high", "low"].forEach(function (k) { lastEmpty.indicators.quote[0][k][2] = null; });
  t("…its newest day wholly empty → [\"2026-12-15\"] (no bar made up)", JSON.stringify(I.heldBackDays(lastEmpty)) === JSON.stringify(["2026-12-15"]) && JSON.stringify(dates(I.barsFromYahooChart(lastEmpty))) === JSON.stringify(["2026-12-11", "2026-12-14"]), I.heldBackDays(lastEmpty));
  var cachedMeta = [{ date: "2026-12-14", open: 687.56, high: 692.65, low: 657.19, close: 659.14, volume: 1 }, { date: "2026-12-15", open: 673.6, high: 676, low: 660, close: 670.1, volume: 1 }];
  var mMeta = I.mergeLive(cachedMeta, I.barsFromYahooChart(openNull), I.heldBackDays(openNull));
  t("mergeLive: the cache's mid-session 15 Dec (670.10) does not stand in for a close the live answer left empty → ends 14 Dec", JSON.stringify(dates(mMeta)) === JSON.stringify(["2026-12-11", "2026-12-14"]), mMeta);
  t("heldBackDays: nothing to read → [] (no throw)", (function () { try { return I.heldBackDays(undefined).length === 0 && I.heldBackDays({}).length === 0; } catch (e) { return false; } })());
  // what Yahoo really sent 2026-12-18 06:30 UTC: the WHOLE 17 Dec bar empty (open / high / low / close all null) with
  // 18 Dec behind it. No range to check the next open against → no close is made up, and the day is held back.
  var allNull = crypto({ q: { open: [44234.39, null, 44769.47], high: [45168.18, null, 45415.12], low: [42477.93, null, 44324.97], close: [43988.54, null, 44920.39] } });
  t("heldBackDays: the whole 17 Dec bar empty (as Yahoo sent it) → [\"2026-12-17\"]", JSON.stringify(I.heldBackDays(allNull)) === JSON.stringify(["2026-12-17"]), I.heldBackDays(allNull));
  var allNullBars = I.barsFromYahooChart(allNull);
  t("…and no 17 Dec bar is invented (16 + 18 Dec only)", JSON.stringify(dates(allNullBars)) === JSON.stringify(["2026-12-16", "2026-12-18"]), allNullBars);
  var stockEmpty = chart({ close: [687.34, null, 661.5] });
  ["open", "high", "low"].forEach(function (k) { stockEmpty.indicators.quote[0][k][1] = null; });
  t("heldBackDays: a New York session's wholly empty day is not held back (stocks unchanged) → []", JSON.stringify(I.heldBackDays(stockEmpty)) === "[]" && JSON.stringify(dates(I.barsFromYahooChart(stockEmpty))) === JSON.stringify(["2026-12-11", "2026-12-15"]), I.heldBackDays(stockEmpty));
  // the server cache as found 2026-12-18: 17 Dec saved mid-day (close 45,753.87 — 2.2% off the real close)
  var cachedBtc = [{ date: "2026-12-15", open: 45696.64, high: 46000, low: 44000, close: 44234.39, volume: 1 }, { date: "2026-12-17", open: 43981.74, high: 46411.39, low: 43844.64, close: 45753.87, volume: 1 }];
  var liveBtc = I.barsFromYahooChart(crypto({ q: { open: [44234.39, 43981.74], high: [45168.18, 46411.39], low: [42477.93, 43844.64], close: [43988.54, null], volume: [3, 2] } }));
  var m = I.mergeLive(cachedBtc, liveBtc, ["2026-12-17"]);
  t("mergeLive: the cache's mid-day 17 Dec (45,753.87) does not fill the day the live answer held back · 15 Dec from the cache stays", JSON.stringify(dates(m)) === JSON.stringify(["2026-12-15", "2026-12-16"]), m);
  var m2 = I.mergeLive(cachedBtc, cFill, []);
  var m2d17 = m2.filter(function (r) { return r.date === "2026-12-17"; });
  t("mergeLive: once filled, the live 17 Dec (44,769.47) replaces the cache's (15 Dec cache + 16–18 Dec live = 4 days)", m2.length === 4 && m2d17.length === 1 && m2d17[0].close === 44769.47, m2);
  t("mergeLive: heldBack missing / not a list → the plain merge", I.mergeLive(cachedBtc, liveBtc).length === 3 && I.mergeLive(cachedBtc, liveBtc, "2026-12-17").length === 3);
}

console.log("== through the fetcher and into the cache merge ==");
(async function () {
  httpAnswer = { chart: { result: [crypto({ q: { open: [44234.39, 43981.74], high: [45168.18, 46411.39], low: [42477.93, 43844.64], close: [43988.54, null], volume: [3, 2] } })] } };
  var gotBtc = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-18");
  t("fetchYahooBars carries heldBack for a 24-hour market (17 Dec)", JSON.stringify(gotBtc.heldBack) === JSON.stringify(["2026-12-17"]) && gotBtc.bars.length === 1, gotBtc);
  httpCalls = [];
  httpAnswer = { chart: { result: [chart()] } };
  var got = await I.fetchYahooBars("META", "2026-12-01", "2026-12-16");
  t("fetchYahooBars returns the filled 15 Dec bar and stamps when it fetched", got.bars.length === 3 && last(got.bars).date === "2026-12-15" && last(got.bars).close === 657.72 && typeof got.fetchedAt === "string" && isFinite(Date.parse(got.fetchedAt)), got);
  t("…one request, for daily bars of that symbol", httpCalls.length === 1 && /\/v8\/finance\/chart\/META\?/.test(httpCalls[0]) && /interval=1d/.test(httpCalls[0]), httpCalls);
  // a price saved while the session was open (another feature asked with an end date past today) must lose to the real close
  var merged = I.mergeBars([{ date: "2026-12-14", open: 687.56, high: 692.65, low: 657.19, close: 659.14, volume: 1 }, { date: "2026-12-15", open: 673.6, high: 675, low: 668, close: 670.1, volume: 5 }], got.bars);
  t("a mid-session copy of 15 Dec in the server's cache (close 670.10) is replaced by the session's close (657.72)", merged.length === 3 && last(merged).close === 657.72 && last(merged).high === 678.4125, merged);

  console.log("== a 24-hour market's empty day, rebuilt from that day's hours (2026-12-23) ==");
  // BTC-USD as Yahoo answered 2026-12-23 00:39 UTC (07:39 Thai): the 22 Dec daily bar wholly empty, the 23 Dec bar
  // 39 minutes old behind it — while Yahoo's hourly bars for 22 Dec were all there (00:00 open 44,990.08 · 23:00 close
  // 47,927.56). The same check on 21 Dec: the hours' close 44,990.98 vs the daily 44,984.32 (0.015%).
  function btcDaily(o) {
    o = o || {};
    var ts = o.ts || ["2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z", "2026-12-22T00:00:00Z", "2026-12-23T00:00:00Z"];
    var q = { open: [47046.84, 46406.33, null, 47973.51], high: [47361.46, 46439.32, null, 47973.51], low: [45711.89, 44472.09, null, 47324.54],
      close: [46406.33, 44984.32, null, 47294.15], volume: [10, 11, null, 1] };
    Object.keys(o.q || {}).forEach(function (k) { q[k] = o.q[k]; });
    var quoteAt = T(o.quoteAt || "2026-12-23T00:39:29Z"), dayStart = Math.floor(quoteAt / 86400) * 86400;
    return { chart: { result: [{ meta: { gmtoffset: 0, regularMarketPrice: 47294.15, regularMarketTime: quoteAt,
        currentTradingPeriod: { regular: { start: dayStart, end: dayStart + 86340 } } },
      timestamp: ts.slice(0, q.open.length).map(T), indicators: { quote: [q] } }] } };
  }
  // 22 Dec's 24 hours (00:00 → 23:00 UTC) + the 23 Dec 00:00 hour still trading, as Yahoo sends it
  function btcHours(edit) {
    var D = T("2026-12-22T00:00:00Z"), step = (47927.56 - 44990.08) / 24, q = { open: [], high: [], low: [], close: [], volume: [] }, ts = [];
    for (var h = 0; h < 24; h++) {
      var o = 44990.08 + h * step, c = h === 23 ? 47927.56 : o + step;
      ts.push(D + h * 3600); q.open.push(o); q.close.push(c); q.high.push(Math.max(o, c) + 10); q.low.push(Math.min(o, c) - 10); q.volume.push(100);
    }
    q.high[15] = 49473.4; q.low[2] = 44594.4;
    ts.push(D + 86400); q.open.push(47973.51); q.high.push(47973.51); q.low.push(47324.54); q.close.push(47294.15); q.volume.push(5);
    if (edit) edit(q);
    return { chart: { result: [{ meta: { gmtoffset: 0 }, timestamp: ts, indicators: { quote: [q] } }] } };
  }
  function byInterval(daily, hours) {
    return function (url) {
      if (/interval=1h/.test(url)) { if (hours instanceof Error) throw hours; return hours; }
      return daily;
    };
  }
  function dayOf(bars, d) { return bars.filter(function (b) { return b.date === d; })[0] || null; }

  httpCalls = [];
  httpAnswer = byInterval(btcDaily(), btcHours());
  var rb = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  var d22 = dayOf(rb.bars, "2026-12-22");
  t("BTC 22 Dec left wholly empty is rebuilt from its hours: open 44,990.08 · high 49,473.40 · low 44,594.40 · close 47,927.56",
    !!d22 && Math.abs(d22.open - 44990.08) < 1e-6 && d22.high === 49473.4 && d22.low === 44594.4 && d22.close === 47927.56, d22);
  t("…20–23 Dec all there · nothing held back any more", JSON.stringify(dates(rb.bars)) === JSON.stringify(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"]) &&
    Array.isArray(rb.heldBack) && rb.heldBack.length === 0, { dates: dates(rb.bars), heldBack: rb.heldBack });
  t("…the 23 Dec 00:00 hour (still trading) is not part of 22 Dec (its 47,294.15 is not the close · its volume not added)", !!d22 && d22.close !== 47294.15 && d22.volume === 2400, d22);
  t("…two requests: the daily answer, then hourly bars for just 22 Dec (period1 22 Dec 00:00 · period2 23 Dec 00:00 UTC)",
    httpCalls.length === 2 && /interval=1d/.test(httpCalls[0]) && /\/v8\/finance\/chart\/BTC-USD\?/.test(httpCalls[1]) && /interval=1h/.test(httpCalls[1]) &&
    new RegExp("period1=" + T("2026-12-22T00:00:00Z") + "(&|$)").test(httpCalls[1]) && new RegExp("period2=" + T("2026-12-23T00:00:00Z") + "(&|$)").test(httpCalls[1]), httpCalls);
  var cachedMid = [{ date: "2026-12-21", open: 46406.33, high: 46439.32, low: 44472.09, close: 44984.32, volume: 1 }, { date: "2026-12-22", open: 44990, high: 46000, low: 44600, close: 45800, volume: 1 }];
  var mr = I.mergeLive(cachedMid, rb.bars, rb.heldBack);
  t("…into the cache merge: the rebuilt 22 Dec (47,927.56) replaces the cache's mid-day copy (45,800)", (dayOf(mr, "2026-12-22") || {}).close === 47927.56, mr);

  function stillOut(name, daily, hours, wantCalls) {
    httpCalls = [];
    httpAnswer = byInterval(daily, hours);
    return I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23").then(function (got) {
      t(name, !dayOf(got.bars, "2026-12-22") && JSON.stringify(got.heldBack) === JSON.stringify(["2026-12-22"]) && (wantCalls == null || httpCalls.length === wantCalls),
        { dates: dates(got.bars), heldBack: got.heldBack, calls: httpCalls.length });
    }, function (e) { t(name + " (threw)", false, String(e && e.message || e)); });
  }
  await stillOut("the 23:00 hour has no close → 22 Dec stays out (held back) — no day without its last hour", btcDaily(), btcHours(function (q) { q.close[23] = null; }), 2);
  await stillOut("the 00:00 hour has no open → stays out (the day's open is its first hour's)", btcDaily(), btcHours(function (q) { q.open[0] = null; }), 2);
  await stillOut("only 18 of the 24 hours have a price → stays out", btcDaily(), btcHours(function (q) { for (var h = 3; h < 9; h++) q.close[h] = null; }), 2);
  await stillOut("the hourly request fails → stays out, no throw", btcDaily(), new Error("429"), 2);
  await stillOut("hours that are text / 0 / negative are not prices → stays out", btcDaily(), btcHours(function (q) { q.close[23] = "47927.56"; q.close[22] = 0; q.close[21] = -1; }), 2);
  await stillOut("the quote says 22 Dec is still trading (stamped 23:30 UTC) → no hourly request, held back",
    btcDaily({ ts: ["2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z", "2026-12-22T00:00:00Z"], quoteAt: "2026-12-22T23:30:00Z",
      q: { open: [47046.84, 46406.33, null], high: [47361.46, 46439.32, null], low: [45711.89, 44472.09, null], close: [46406.33, 44984.32, null], volume: [10, 11, null] } }), btcHours(), 1);
  httpCalls = [];
  httpAnswer = byInterval(btcDaily({ ts: ["2026-12-14T00:00:00Z", "2026-12-15T00:00:00Z", "2026-12-16T00:00:00Z", "2026-12-17T00:00:00Z"] }), btcHours());
  var old = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("an empty day more than 3 days before the quote (16 Dec, quote 23 Dec) → not rebuilt, no hourly request (stays held back)",
    httpCalls.length === 1 && JSON.stringify(old.heldBack) === JSON.stringify(["2026-12-16"]) && !dayOf(old.bars, "2026-12-16"), { calls: httpCalls, heldBack: old.heldBack });
  t("…and an answer whose rows stop at 17 Dec does not get 20–22 Dec made from hours (that would leave an 18–19 Dec gap) · nothing after 17 Dec",
    dates(old.bars).every(function (d) { return d <= "2026-12-17"; }) && old.rebuild == null, { dates: dates(old.bars), rebuild: old.rebuild });
  httpCalls = [];
  httpAnswer = byInterval(btcDaily({ ts: ["2026-12-17T00:00:00Z", "2026-12-18T00:00:00Z", "2026-12-19T00:00:00Z"],
    q: { open: [1, 2, 3], high: [1, 2, 3], low: [1, 2, 3], close: [1, 2, 3], volume: [1, 1, 1] } }), (function () {
    var h = { chart: { result: [{ meta: { gmtoffset: 0 }, timestamp: [], indicators: { quote: [{ open: [], high: [], low: [], close: [], volume: [] }] } }] } };
    var r = h.chart.result[0], q = r.indicators.quote[0];
    for (var i = 0; i < 72; i++) { r.timestamp.push(T("2026-12-20T00:00:00Z") + i * 3600); q.open.push(100 + i); q.high.push(101 + i); q.low.push(99 + i); q.close.push(101 + i); q.volume.push(1); }
    return h;
  })());
  var gapless = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("rows stop at 19 Dec (quote 23 Dec) → 20, 21, 22 Dec made from one hourly request — no gap (closes 124 · 148 · 172)",
    JSON.stringify(dates(gapless.bars)) === JSON.stringify(["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]) &&
    httpCalls.length === 2 && (dayOf(gapless.bars, "2026-12-20") || {}).close === 124 && (dayOf(gapless.bars, "2026-12-22") || {}).close === 172,
    { dates: dates(gapless.bars), calls: httpCalls.length, rebuild: gapless.rebuild });
  httpCalls = [];
  httpAnswer = byInterval({ chart: { result: [chart()] } }, btcHours());
  var meta1 = await I.fetchYahooBars("META", "2026-12-01", "2026-12-16");
  t("a stock never asks for hours (one request, as before)", httpCalls.length === 1, httpCalls);
  t("…and carries no rebuild note", meta1.rebuild == null, meta1.rebuild);

  console.log("== prod 2026-12-23: the same fix did nothing on the server — an empty day that is not even a row ==");
  // the 22 Dec row left out of the answer altogether (20, 21, 23 Dec): it is not "held back" (no row), so nothing tried it
  var noRow = function () { return btcDaily({ ts: ["2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z", "2026-12-23T00:00:00Z"],
    q: { open: [47046.84, 46406.33, 47973.51], high: [47361.46, 46439.32, 47973.51], low: [45711.89, 44472.09, 47324.54], close: [46406.33, 44984.32, 47294.15], volume: [10, 11, 1] } }); };
  httpCalls = [];
  httpAnswer = byInterval(noRow(), btcHours());
  var nr = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("22 Dec missing from the answer altogether (20, 21, 23 Dec) → rebuilt from its hours too (close 47,927.56) · nothing held back",
    (dayOf(nr.bars, "2026-12-22") || {}).close === 47927.56 && nr.heldBack.length === 0 && httpCalls.length === 2, { dates: dates(nr.bars), heldBack: nr.heldBack, calls: httpCalls.length });
  httpCalls = [];
  httpAnswer = byInterval(noRow(), new Error("Yahoo request failed (429)"));
  var nrFail = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("…its hours cannot be had → held back (so the cache's mid-day copy cannot fill it) · no bar made up",
    !dayOf(nrFail.bars, "2026-12-22") && JSON.stringify(nrFail.heldBack) === JSON.stringify(["2026-12-22"]), { dates: dates(nrFail.bars), heldBack: nrFail.heldBack });
  t("…and the answer says why: rebuild { tried [22 Dec], made [], missing [22 Dec], why mentions the 429 }",
    !!nrFail.rebuild && JSON.stringify(nrFail.rebuild.tried) === JSON.stringify(["2026-12-22"]) && nrFail.rebuild.made.length === 0 &&
    JSON.stringify(nrFail.rebuild.missing) === JSON.stringify(["2026-12-22"]) && /429/.test(String(nrFail.rebuild.why)), nrFail.rebuild);
  t("the rebuilt answer says so: rebuild { tried [22 Dec], made [22 Dec], missing [], why null }",
    !!nr.rebuild && JSON.stringify(nr.rebuild.made) === JSON.stringify(["2026-12-22"]) && nr.rebuild.missing.length === 0 && nr.rebuild.why === null, nr.rebuild);
  httpCalls = [];
  httpAnswer = byInterval(btcDaily(), btcHours(function (q) { q.close[23] = null; }));
  var inc = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("hours that don't make a whole day → the why names the day and what was missing (e.g. no 23:00 hour)",
    !!inc.rebuild && JSON.stringify(inc.rebuild.missing) === JSON.stringify(["2026-12-22"]) && /2026-12-22/.test(String(inc.rebuild.why)) && /23:00/.test(String(inc.rebuild.why)), inc.rebuild);
  httpCalls = [];
  httpAnswer = byInterval(btcDaily({ ts: ["2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z", "2026-12-23T00:00:00Z"],
    q: { open: [47046.84, 46406.33, 47973.51], high: [47361.46, 46439.32, 47973.51], low: [45711.89, 44472.09, 47324.54], close: [46406.33, 44984.32, 47294.15], volume: [10, 11, 1] } }), btcHours());
  // a quiet market (only the hole) stays a single hourly request — the rebuilt day is the only thing asked
  await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("…the hourly request asks just the missing day (period1 22 Dec 00:00 · period2 23 Dec 00:00)",
    httpCalls.length === 2 && new RegExp("period1=" + T("2026-12-22T00:00:00Z") + "(&|$)").test(httpCalls[1]) && new RegExp("period2=" + T("2026-12-23T00:00:00Z") + "(&|$)").test(httpCalls[1]), httpCalls);
  httpCalls = [];
  httpAnswer = byInterval(btcDaily({ ts: ["2026-12-18T00:00:00Z", "2026-12-19T00:00:00Z", "2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z"],
    q: { open: [1, 2, 3, 4], high: [1, 2, 3, 4], low: [1, 2, 3, 4], close: [1, 2, 3, 4], volume: [1, 1, 1, 1] } }), btcHours());
  var ended = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-21");
  t("days after the answer's last bar are not holes (an answer asked to end 21 Dec: no hourly request, nothing held back, no note)",
    httpCalls.length === 1 && ended.heldBack.length === 0 && ended.rebuild == null, { calls: httpCalls.length, heldBack: ended.heldBack, rebuild: ended.rebuild });
  // …but a finished day after the last row that the asked range does cover is missing all the same: /api/ohlc always asks up
  // to today, and Yahoo may leave 22 Dec out before it has started a 23 Dec row (rows end 21 Dec · quote 23 Dec 00:39)
  var tailRows = function () { return btcDaily({ ts: ["2026-12-19T00:00:00Z", "2026-12-20T00:00:00Z", "2026-12-21T00:00:00Z"],
    q: { open: [46900, 47046.84, 46406.33], high: [47100, 47361.46, 46439.32], low: [46500, 45711.89, 44472.09], close: [47046.84, 46406.33, 44984.32], volume: [9, 10, 11] } }); };
  httpCalls = [];
  httpAnswer = byInterval(tailRows(), btcHours());
  var tail = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("22 Dec left out with no 23 Dec row yet (asked up to 23 Dec) → rebuilt from its hours (close 47,927.56) · nothing held back · rows end 22 Dec",
    (dayOf(tail.bars, "2026-12-22") || {}).close === 47927.56 && tail.heldBack.length === 0 && httpCalls.length === 2 && last(tail.bars).date === "2026-12-22",
    { dates: dates(tail.bars), heldBack: tail.heldBack, calls: httpCalls.length, rebuild: tail.rebuild });
  httpCalls = [];
  httpAnswer = byInterval(tailRows(), new Error("Yahoo request failed (429)"));
  var tailFail = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("…its hours cannot be had → held back + the note says missing [22 Dec] (so /api/ohlc caches it only briefly)",
    !dayOf(tailFail.bars, "2026-12-22") && JSON.stringify(tailFail.heldBack) === JSON.stringify(["2026-12-22"]) &&
    !!tailFail.rebuild && JSON.stringify(tailFail.rebuild.missing) === JSON.stringify(["2026-12-22"]), { heldBack: tailFail.heldBack, rebuild: tailFail.rebuild });
  // hourly bars stamped a little off the hour still make the day (first inside the 00:00 hour, last inside the 23:00 hour)
  httpCalls = [];
  httpAnswer = byInterval(btcDaily(), (function () { var h = btcHours(); var r = h.chart.result[0]; r.timestamp = r.timestamp.map(function (x) { return x + 60; }); return h; })());
  var off = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("hourly bars stamped 1 minute past the hour → 22 Dec still rebuilt (close 47,927.56)", (dayOf(off.bars, "2026-12-22") || {}).close === 47927.56, { d22: dayOf(off.bars, "2026-12-22"), rebuild: off.rebuild });
  // an answer without the trading period still says what it is: instrumentType CRYPTOCURRENCY (Yahoo, BTC-USD / ETH-USD)
  var noPeriod = btcDaily();
  delete noPeriod.chart.result[0].meta.currentTradingPeriod;
  noPeriod.chart.result[0].meta.instrumentType = "CRYPTOCURRENCY";
  httpCalls = [];
  httpAnswer = byInterval(noPeriod, btcHours());
  var np = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("no trading period in the answer but instrumentType CRYPTOCURRENCY → still a 24-hour market: 22 Dec rebuilt", (dayOf(np.bars, "2026-12-22") || {}).close === 47927.56, { dates: dates(np.bars), rebuild: np.rebuild });
  var eqNoPeriod = btcDaily();
  delete eqNoPeriod.chart.result[0].meta.currentTradingPeriod;
  eqNoPeriod.chart.result[0].meta.instrumentType = "EQUITY";
  httpCalls = [];
  httpAnswer = byInterval(eqNoPeriod, btcHours());
  var eq = await I.fetchYahooBars("BTC-USD", "2026-12-01", "2026-12-23");
  t("…instrumentType EQUITY with no period → not a 24-hour market (no hourly request, no rebuild)", httpCalls.length === 1 && !dayOf(eq.bars, "2026-12-22") && eq.rebuild == null, { calls: httpCalls.length, rebuild: eq.rebuild });
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
