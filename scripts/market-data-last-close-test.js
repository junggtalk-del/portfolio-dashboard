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
  yahooChartJson: function (url) { httpCalls.push(String(url)); return Promise.resolve(httpAnswer); },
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

console.log("== through the fetcher and into the cache merge ==");
(async function () {
  httpAnswer = { chart: { result: [chart()] } };
  var got = await I.fetchYahooBars("META", "2026-12-01", "2026-12-16");
  t("fetchYahooBars returns the filled 15 Dec bar and stamps when it fetched", got.bars.length === 3 && last(got.bars).date === "2026-12-15" && last(got.bars).close === 657.72 && typeof got.fetchedAt === "string" && isFinite(Date.parse(got.fetchedAt)), got);
  t("…one request, for daily bars of that symbol", httpCalls.length === 1 && /\/v8\/finance\/chart\/META\?/.test(httpCalls[0]) && /interval=1d/.test(httpCalls[0]), httpCalls);
  // a price saved while the session was open (another feature asked with an end date past today) must lose to the real close
  var merged = I.mergeBars([{ date: "2026-12-14", open: 687.56, high: 692.65, low: 657.19, close: 659.14, volume: 1 }, { date: "2026-12-15", open: 673.6, high: 675, low: 668, close: 670.1, volume: 5 }], got.bars);
  t("a mid-session copy of 15 Dec in the server's cache (close 670.10) is replaced by the session's close (657.72)", merged.length === 3 && last(merged).close === 657.72 && last(merged).high === 678.4125, merged);
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
