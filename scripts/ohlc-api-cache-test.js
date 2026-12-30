// /api/ohlc (api/ohlc.js) — what it passes on about a day the provider could not price, and how long the CDN keeps it
//   node scripts/ohlc-api-cache-test.js
// 2026-12-23: the fix that rebuilds a 24-hour market's empty day from hours did nothing on the production server, and
// nothing in the answer said why; the CDN then kept that answer up to 15 minutes (s-maxage 300 + stale 600), so
// "Load Latest Data" kept showing 21 Dec. What must stay true:
//   · the provider's rebuild note ({ tried, made, missing, why }) reaches the page as `rebuild` (null when none)
//   · an answer still missing a finished day is kept 60 s, no stale copy — a normal answer keeps its usual cache
// No network: the provider module is replaced by a stub before api/ohlc.js loads.
"use strict";
var path = require("path");
var ROOT = path.join(__dirname, "..");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600) : "")); }
}
var providerPath = require.resolve(path.join(ROOT, "lib", "backtest", "marketDataProvider.js"));
var answer = null, asked = [];
require.cache[providerPath] = { id: providerPath, filename: providerPath, loaded: true, exports: {
  getHistoricalBars: function (symbol, start, end) { asked.push({ symbol: symbol, start: start, end: end }); return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer); },
  fetchYahooBars: function () { return Promise.reject(new Error("not in this test")); }
} };
var H = require(path.join(ROOT, "api", "ohlc.js"));
function fakeRes() {
  var r = { statusCode: 0, headers: {}, body: null };
  r.setHeader = function (k, v) { r.headers[String(k).toLowerCase()] = v; };
  r.end = function (b) { r.body = b; };
  return r;
}
function call(symbol) {
  var res = fakeRes();
  symbol = symbol || "BTC-USD";
  return Promise.resolve(H({ url: "/api/ohlc?symbol=" + symbol + "&days=420", method: "GET", query: { symbol: symbol, days: "420" } }, res)).then(function () {
    return { res: res, body: JSON.parse(res.body) };
  });
}
var BARS = [{ date: "2026-12-21", open: 46406.33, high: 46439.32, low: 44472.09, close: 44984.32, volume: 1 }];
function base(extra) {
  var a = { symbol: "BTCUSD", providerSymbol: "BTC-USD", source: "Yahoo Finance", sourceType: "LIVE_MARKET_DATA", fetchedAt: "2026-12-23T01:47:44.452Z", bars: BARS };
  Object.keys(extra || {}).forEach(function (k) { a[k] = extra[k]; });
  return a;
}
var NORMAL = "s-maxage=300, stale-while-revalidate=600";

(async function () {
  console.log("== a finished day still missing ==");
  var why = "hourly request failed: Yahoo request failed (429)";
  answer = base({ rebuild: { tried: ["2026-12-22"], made: [], missing: ["2026-12-22"], why: why } });
  var a = await call();
  t("the rebuild note reaches the page as `rebuild` (tried · made · missing · why)", a.res.statusCode === 200 && !!a.body.rebuild &&
    JSON.stringify(a.body.rebuild.missing) === JSON.stringify(["2026-12-22"]) && a.body.rebuild.why === why && JSON.stringify(a.body.rebuild.tried) === JSON.stringify(["2026-12-22"]), a.body);
  t("…and the CDN keeps it 60 s with no stale copy (not 5 + 10 minutes)", a.res.headers["cache-control"] === "s-maxage=60", a.res.headers);

  console.log("== rebuilt, or nothing to rebuild ==");
  answer = base({ rebuild: { tried: ["2026-12-22"], made: ["2026-12-22"], missing: [], why: null } });
  var b = await call();
  t("rebuilt (missing []) → the note passed on · the usual cache", !!b.body.rebuild && b.body.rebuild.made[0] === "2026-12-22" && b.res.headers["cache-control"] === NORMAL, { body: b.body.rebuild, h: b.res.headers });
  answer = base();
  var c = await call();
  t("no note at all (a stock, or nothing tried) → rebuild null · the usual cache", c.body.rebuild === null && c.res.headers["cache-control"] === NORMAL, { rebuild: c.body.rebuild, h: c.res.headers });
  answer = base({ rebuild: { tried: "x", made: null, missing: "2026-12-22", why: 5 } });
  var d = await call();
  t("a malformed note (missing not a list) → not treated as missing (usual cache) and no crash", d.res.statusCode === 200 && d.res.headers["cache-control"] === NORMAL, { status: d.res.statusCode, h: d.res.headers });
  t("the bars and fetchedAt pass through unchanged", JSON.stringify(c.body.bars) === JSON.stringify(BARS) && c.body.fetchedAt === "2026-12-23T01:47:44.452Z");

  // 2026-12-30 (the user): a US stock's close from 05:00 Thai (22:00 UTC) — the provider is asked through tomorrow from
  // then · BTC / ETH stay through today (lib/ohlc-end-date.js)
  console.log("== the last day asked for ==");
  var realNow = Date.now;
  async function endAt(iso, symbol) { asked = []; Date.now = function () { return Date.parse(iso); }; try { await call(symbol); } finally { Date.now = realNow; } return asked[0] && asked[0].end; }
  answer = base();
  t("META at 21:59 UTC Tue 15 Dec → end 2026-12-15 · at 22:00 UTC → 2026-12-16 (15 Dec's bar comes in the answer)",
    await endAt("2026-12-15T21:59:00Z", "META") === "2026-12-15" && await endAt("2026-12-15T22:00:00Z", "META") === "2026-12-16", asked);
  t("BTC-USD at 22:00 UTC and 23:59 UTC → end 2026-12-15 (as before) · ETH-USD the same",
    await endAt("2026-12-15T22:00:00Z", "BTC-USD") === "2026-12-15" && await endAt("2026-12-15T23:59:00Z", "BTC-USD") === "2026-12-15" && await endAt("2026-12-15T23:00:00Z", "ETH-USD") === "2026-12-15", asked);

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
