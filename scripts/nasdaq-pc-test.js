// Nasdaq Trend · CBOE Equity Put/Call through our server, one month per request (2026-11-29)
//   node scripts/nasdaq-pc-test.js
// Why: the browser cannot read CBOE's daily statistics files (no CORS header), so api/market-risk.js gets a mode
//   ?mode=pc&m=YYYY-MM → { ok, month, days: [[date, value]], errors, fetchedAt }
// A finished month never changes → CDN 30 days (+1 year stale) · the current month or one with errors → 1 h ·
// nothing readable → 502 no-store · a bad month → 400. All CBOE responses below are SYNTHETIC; no network.
"use strict";
var path = require("path");
var ROOT = path.join(__dirname, "..");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400) : "")); }
}
var BASE = "https://cdn.cboe.com/data/us/options/market_statistics/daily/";
var LONG = "public, s-maxage=2592000, stale-while-revalidate=31536000", SHORT = "public, s-maxage=3600, stale-while-revalidate=86400";
// scenario(date) → { status, body } | { throws } — every request is recorded
var scenario = null, asked = [];
global.fetch = function (url) {
  url = String(url);
  var m = url.match(/daily\/(\d{4}-\d{2}-\d{2})_daily_options$/);
  if (url.indexOf(BASE) !== 0 || !m) return Promise.reject(new TypeError("unexpected url " + url));
  asked.push(m[1]);
  var r = scenario(m[1]);
  if (r.throws) return Promise.reject(new TypeError(r.throws));
  return Promise.resolve({ ok: r.status === 200, status: r.status, json: function () { return Promise.resolve(JSON.parse(JSON.stringify(r.body))); } });
};
function okDay(v) { return { status: 200, body: { ratios: [{ name: "TOTAL PUT/CALL RATIO", value: "0.83" }, { name: "EQUITY PUT/CALL RATIO", value: String(v) }] } }; }
var handler = require(path.join(ROOT, "api/market-risk.js"));
function call(qs) {
  return new Promise(function (resolve) {
    var res = { statusCode: 200, headers: {}, setHeader: function (k, v) { this.headers[String(k).toLowerCase()] = v; },
      end: function (b) { var body = null; try { body = JSON.parse(b); } catch (e) { body = b; } resolve({ status: this.statusCode, cc: this.headers["cache-control"], body: body }); } };
    Promise.resolve(handler({ method: "GET", url: "/api/market-risk" + qs, headers: {} }, res)).catch(function (e) { resolve({ status: "threw", body: String(e && e.stack || e) }); });
  });
}

(async function () {
  console.log("== ?mode=pc&m=YYYY-MM ==");
  scenario = function () { return okDay(0.61); }; asked = [];
  var r = await call("?mode=pc&m=2026-10");
  t("finished month, every weekday published → 200 · 22 weekdays of Oct 2026 · first = [2026-10-01, 0.61] · cached 30 days",
    r.status === 200 && r.body.ok === true && r.body.month === "2026-10" && r.body.days.length === 22 && r.body.days[0][0] === "2026-10-01" && r.body.days[0][1] === 0.61 && r.body.errors === 0 && r.cc === LONG,
    { status: r.status, cc: r.cc, n: r.body && r.body.days && r.body.days.length, first: r.body && r.body.days && r.body.days[0] });
  t("asks weekdays only (no Saturday 2026-10-03 · no Sunday 2026-10-04)", asked.length === 22 && asked.indexOf("2026-10-03") < 0 && asked.indexOf("2026-10-04") < 0, asked.length);
  t("days come sorted, oldest first", r.body.days.every(function (d, i, a) { return !i || a[i - 1][0] < d[0]; }));

  scenario = function (d) { return d === "2026-07-03" ? { status: 404, body: {} } : okDay(0.61); };
  r = await call("?mode=pc&m=2026-07");   // each scenario its own month: a complete month is kept in memory
  t("a 404 day (holiday / not published) is simply missing — not an error, still cached 30 days", r.status === 200 && r.body.days.length === 22 && r.body.errors === 0 && r.cc === LONG, { n: r.body.days && r.body.days.length, errors: r.body.errors, cc: r.cc });

  scenario = function (d) { return d === "2026-06-10" ? { status: 500, body: {} } : okDay(0.61); };
  r = await call("?mode=pc&m=2026-06");
  t("a 500 day counts as an error → short cache (try again in an hour), the other days still served", r.status === 200 && r.body.days.length === 21 && r.body.errors === 1 && r.cc === SHORT, { errors: r.body.errors, cc: r.cc });

  scenario = function () { return { status: 403, body: {} }; };
  r = await call("?mode=pc&m=2026-05");
  t("no published day at all (all 403/404) → 200 with days: [] and the SHORT cache — never 502, never cached 30 days", r.status === 200 && Array.isArray(r.body.days) && r.body.days.length === 0 && r.body.errors === 0 && r.cc === SHORT, { status: r.status, cc: r.cc, body: r.body });

  scenario = function () { return { throws: "ECONNRESET" }; };
  r = await call("?mode=pc&m=2026-04");
  t("every request fails → 502 no-store", r.status === 502 && r.cc === "no-store", { status: r.status, cc: r.cc });

  scenario = function (d) { return d === "2026-03-05" ? okDay(9.9) : d === "2026-03-06" ? okDay("x") : okDay(0.7); };
  r = await call("?mode=pc&m=2026-03");
  t("an implausible value (outside 0.1–5, or not a number) is skipped, not served", r.status === 200 && r.body.days.length === 20 && r.body.days.every(function (d) { return d[1] === 0.7; }), r.body.days && r.body.days.length);

  console.log("== bad month → 400 no-store ==");
  var bad = ["2026-13", "2019-10", "2099-01", "abc", ""];
  for (var i = 0; i < bad.length; i++) {
    asked = [];
    r = await call("?mode=pc&m=" + bad[i]);
    t("m=" + JSON.stringify(bad[i]) + " → 400 no-store · nothing asked of CBOE", r.status === 400 && r.cc === "no-store" && asked.length === 0, { status: r.status, cc: r.cc, asked: asked.length });
  }

  console.log("== the current month ==");
  var today = new Date().toISOString().slice(0, 10), cur = today.slice(0, 7);
  var due = require(path.join(ROOT, "lib/data-providers/cboePutCallProvider.js")).weekdays(cur).length;   // 0 on the 1st–2nd of a month that starts on a weekend
  scenario = function () { return okDay(0.6); }; asked = [];
  r = await call("?mode=pc&m=" + cur);
  t("current month: asks exactly its weekdays up to today (none yet = nothing asked) · short cache even with 0 errors",
    r.status === 200 && asked.length === due && asked.every(function (d) { return d <= today && d.slice(0, 7) === cur; }) && r.cc === SHORT && r.body.days.length === due,
    { due: due, asked: asked.length, today: today, cc: r.cc });

  console.log("== the provider on its own (a fixed clock) ==");
  var P = require(path.join(ROOT, "lib/data-providers/cboePutCallProvider.js"));
  t("monthOk: 2019-11 … this month only", P.monthOk("2019-11", new Date("2026-11-29T00:00:00Z")) && P.monthOk("2026-11", new Date("2026-11-29T00:00:00Z")) &&
    !P.monthOk("2026-12", new Date("2026-11-29T00:00:00Z")) && !P.monthOk("2019-10", new Date("2026-11-29T00:00:00Z")) && !P.monthOk("2026-1", new Date("2026-11-29T00:00:00Z")));
  var wd = P.weekdays("2026-11", new Date("2026-11-11T12:00:00Z"));
  t("weekdays(2026-11, clock 2026-11-11) = Nov 2, 3, 4, 5, 6, 9, 10, 11", JSON.stringify(wd) === JSON.stringify(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11"]), wd);
  scenario = function () { return okDay(0.66); };
  var pm = await P.fetchPutCallMonth("2026-10", new Date("2026-11-29T00:00:00Z"));
  t("fetchPutCallMonth → { ok, month, days, errors, complete, fetchedAt } · a finished error-free month is complete", pm.ok === true && pm.month === "2026-10" && pm.days.length === 22 && pm.errors === 0 && pm.complete === true && typeof pm.fetchedAt === "string", pm);

  console.log("== a month is final only 2 days after it ends, with at most 3 weekdays missing ==");
  // CBOE's file for a month's last day can appear late, and a busy CDN can answer 403: neither may be cached for 30 days
  scenario = function (d) { return d === "2025-06-30" ? { status: 404, body: {} } : okDay(0.6); };
  var early = await P.fetchPutCallMonth("2025-06", new Date("2025-07-01T00:05:00Z"));
  t("5 minutes after June ends, June 30 not published yet → NOT complete (short cache, asked again later)", early.complete === false && early.days.length === 20, { complete: early.complete, n: early.days.length });
  scenario = function (d) { return d === "2025-05-26" ? { status: 404, body: {} } : okDay(0.6); };
  var settled = await P.fetchPutCallMonth("2025-05", new Date("2025-06-10T00:00:00Z"));
  t("a settled month with one holiday (Memorial Day) → complete", settled.complete === true && settled.days.length === 21, { complete: settled.complete, n: settled.days.length });
  scenario = function (d) { return ["2025-04-07", "2025-04-08", "2025-04-09", "2025-04-10"].indexOf(d) >= 0 ? { status: 403, body: {} } : okDay(0.6); };
  var holes = await P.fetchPutCallMonth("2025-04", new Date("2025-05-20T00:00:00Z"));
  t("4 weekdays missing (more than holidays ever close) → NOT complete", holes.complete === false && holes.days.length === 18, { complete: holes.complete, n: holes.days.length });

  console.log("== a finished month is kept in memory (it never changes) ==");
  scenario = function () { return okDay(0.66); }; asked = [];
  var m1 = await P.fetchPutCallMonth("2026-09", new Date("2026-11-29T00:00:00Z"));
  var firstAsk = asked.length; asked = [];
  var m2 = await P.fetchPutCallMonth("2026-09", new Date("2026-11-29T00:00:00Z"));
  t("2nd call for a complete month asks CBOE nothing and returns the same days", firstAsk > 0 && asked.length === 0 && JSON.stringify(m1.days) === JSON.stringify(m2.days), { firstAsk: firstAsk, second: asked.length });
  console.log("== a month that is not final yet is kept 10 minutes only ==");
  // a link with an extra ?x=… skips the CDN — memory keeps such repeats from turning into ~21 CBOE requests each
  scenario = function (d) { return d === "2026-08-12" ? { status: 500, body: {} } : okDay(0.66); }; asked = [];
  var t0 = new Date("2026-11-29T00:00:00Z");
  await P.fetchPutCallMonth("2026-08", t0);
  var a1 = asked.length; asked = [];
  await P.fetchPutCallMonth("2026-08", new Date(t0.getTime() + 5 * 60000));
  var a2 = asked.length; asked = [];
  await P.fetchPutCallMonth("2026-08", new Date(t0.getTime() + 11 * 60000));
  t("a month with an error: kept 10 minutes (5 min later asks nothing) · asked again after (11 min later)", a1 > 0 && a2 === 0 && asked.length === a1, { first: a1, at5: a2, at11: asked.length });
  scenario = function () { return okDay(0.6); }; asked = [];
  var nowC = new Date("2026-11-20T12:00:00Z");
  await P.fetchPutCallMonth("2026-11", nowC); var c1 = asked.length; asked = [];
  await P.fetchPutCallMonth("2026-11", new Date(nowC.getTime() + 9 * 60000)); var c2 = asked.length; asked = [];
  await P.fetchPutCallMonth("2026-11", new Date(nowC.getTime() + 10 * 60000 + 1000));
  t("the current month: kept 10 minutes, then asked again (more days are coming)", c1 > 0 && c2 === 0 && asked.length === c1, { first: c1, at9: c2, at10: asked.length });

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
