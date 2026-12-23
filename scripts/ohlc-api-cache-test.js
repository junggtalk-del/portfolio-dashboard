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
var answer = null;
require.cache[providerPath] = { id: providerPath, filename: providerPath, loaded: true, exports: {
  getHistoricalBars: function () { return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer); },
  fetchYahooBars: function () { return Promise.reject(new Error("not in this test")); }
} };
var H = require(path.join(ROOT, "api", "ohlc.js"));
function fakeRes() {
  var r = { statusCode: 0, headers: {}, body: null };
  r.setHeader = function (k, v) { r.headers[String(k).toLowerCase()] = v; };
  r.end = function (b) { r.body = b; };
  return r;
}
function call() {
  var res = fakeRes();
  return Promise.resolve(H({ url: "/api/ohlc?symbol=BTC-USD&days=420", method: "GET", query: { symbol: "BTC-USD", days: "420" } }, res)).then(function () {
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

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
