"use strict";
// ============================================================
// System Daily Trading — the settings copy on the server (?doc=sdt) — storage-layer tests (2026-12-17)
//   node scripts/sdt-settings-validation-test.js
//
// spec: docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md §3
//   A. lib/sdt-settings-validation.js — the shapes accepted / refused · no baht (capitalThb) ever
//   B. every config System Daily Trading can write (SystemTradingStore.cleanConfig → copyOf) passes the validator
//   C. api/portfolio.js: ?doc=sdt → row sdt_settings_main · its own validator · ?doc=xyz still 400 · 401 before I/O
//   (server.js: scripts/server-portfolio-test.js section G)
// ============================================================
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  console.error("  ✗ " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : ""));
}
function clone(v) { return JSON.parse(JSON.stringify(v)); }

var V = null;
try { V = require("../lib/sdt-settings-validation.js"); } catch (e) { V = null; }
t("lib/sdt-settings-validation.js loads", !!V);
var ok = V && typeof V.isValidSdtSettingsDoc === "function" ? V.isValidSdtSettingsDoc : function () { return null; };

var GOOD = {
  v: 1,
  updatedAt: "2026-12-17T01:00:00.000Z",
  config: {
    savedAt: 1797000000000,
    grades: [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }],
    gradeOf: { PLTR: "A", MSFT: "B", HOOD: "C" },
    tickers: ["PLTR", "MSFT", "HOOD"],
    holdings: ["MSFT"],
    weights: { MSFT: 8.1 },
    source: "pm"
  }
};

// ---- A. validator ------------------------------------------------------------
console.log("== A. validator ==");
t("SDT_STATE_ID = sdt_settings_main", V && V.SDT_STATE_ID === "sdt_settings_main", V && V.SDT_STATE_ID);
t("SDT_MAX_BYTES = 65536", V && V.SDT_MAX_BYTES === 65536, V && V.SDT_MAX_BYTES);
t("a full doc is valid", ok(GOOD) === true);
var manual = clone(GOOD); manual.config.source = "manual"; manual.config.holdings = []; manual.config.weights = {};
t("source manual with no holdings is valid", ok(manual) === true);
var zero = clone(GOOD); zero.config.savedAt = 0;
t("savedAt 0 (settings saved before round eight) is valid", ok(zero) === true);
var thai = clone(GOOD); thai.config.grades[0].name = "หลัก"; thai.config.gradeOf.PLTR = "หลัก";
t("a Thai grade name of ≤ 6 characters is valid", ok(thai) === true);
var dash = clone(GOOD); dash.config.tickers.push("BRK-B"); dash.config.gradeOf["BRK-B"] = "C";
t("a ticker with a dash (BRK-B) is valid", ok(dash) === true);

function bad(label, edit) {
  var d = clone(GOOD);
  edit(d);
  t("refused: " + label, ok(d) === false, d);
}
[null, undefined, 1, "x", [], [GOOD]].forEach(function (v) { t("refused: not a plain object (" + JSON.stringify(v) + ")", ok(v) === false); });
bad("v 2", function (d) { d.v = 2; });
bad("v missing", function (d) { delete d.v; });
bad("an extra top-level key", function (d) { d.extra = 1; });
bad("config missing", function (d) { delete d.config; });
bad("config an array", function (d) { d.config = []; });
bad("updatedAt not a date", function (d) { d.updatedAt = "yesterday"; });
bad("updatedAt a number", function (d) { d.updatedAt = 5; });
bad("config with capitalThb (baht never leaves the computer)", function (d) { d.config.capitalThb = 500000; });
bad("config with an unknown key", function (d) { d.config.fx = 33; });
["savedAt", "grades", "gradeOf", "tickers", "holdings", "weights", "source"].forEach(function (k) {
  bad("config without " + k, function (d) { delete d.config[k]; });
});
bad("savedAt negative", function (d) { d.config.savedAt = -1; });
bad("savedAt NaN", function (d) { d.config.savedAt = NaN; });
bad("savedAt a string", function (d) { d.config.savedAt = "1797000000000"; });
bad("grades empty", function (d) { d.config.grades = []; });
bad("grades not an array", function (d) { d.config.grades = { A: 15 }; });
bad("a grade with an extra key", function (d) { d.config.grades[0].color = "red"; });
bad("a grade name empty", function (d) { d.config.grades[0].name = ""; });
bad("a grade name blank", function (d) { d.config.grades[0].name = "   "; });
bad("a grade name of 7 characters", function (d) { d.config.grades[0].name = "ABCDEFG"; });
bad("a grade name a number", function (d) { d.config.grades[0].name = 1; });
bad("a cap of 0", function (d) { d.config.grades[0].cap = 0; });
bad("a cap of 101", function (d) { d.config.grades[0].cap = 101; });
bad("a cap as text", function (d) { d.config.grades[0].cap = "15"; });
bad("a cap null", function (d) { d.config.grades[0].cap = null; });
bad("a min of 0", function (d) { d.config.grades[0].min = 0; });
bad("a max of 101", function (d) { d.config.grades[0].max = 101; });
bad("a min missing", function (d) { delete d.config.grades[0].min; });
bad("101 grades", function (d) { d.config.grades = []; for (var i = 0; i < 101; i++) d.config.grades.push({ name: "G" + i, cap: 5, min: 3, max: 6 }); });
bad("tickers empty", function (d) { d.config.tickers = []; });
bad("a ticker in lower case", function (d) { d.config.tickers.push("aapl"); });
bad("a ticker with a dot (foreign listing)", function (d) { d.config.tickers.push("TSM.TW"); });
bad("a ticker of 11 characters", function (d) { d.config.tickers.push("ABCDEFGHIJK"); });
bad("a ticker twice", function (d) { d.config.tickers.push("PLTR"); });
bad("41 tickers", function (d) { d.config.tickers = []; for (var i = 0; i < 41; i++) d.config.tickers.push("T" + i); });
bad("gradeOf an array", function (d) { d.config.gradeOf = []; });
bad("gradeOf value not a string", function (d) { d.config.gradeOf.PLTR = 1; });
bad("gradeOf value of 7 characters", function (d) { d.config.gradeOf.PLTR = "ABCDEFG"; });
bad("gradeOf key not a ticker", function (d) { d.config.gradeOf["not a ticker"] = "A"; });
bad("gradeOf with a __proto__ key", function (d) { d.config.gradeOf = JSON.parse('{"__proto__":"A"}'); });
bad("holdings not an array", function (d) { d.config.holdings = "MSFT"; });
bad("a holding not a ticker", function (d) { d.config.holdings = ["msft"]; });
bad("41 holdings", function (d) { d.config.holdings = []; for (var i = 0; i < 41; i++) d.config.holdings.push("T" + i); });
bad("weights an array", function (d) { d.config.weights = [8]; });
bad("a weight of 0", function (d) { d.config.weights.MSFT = 0; });
bad("a weight of 101", function (d) { d.config.weights.MSFT = 101; });
bad("a weight as text", function (d) { d.config.weights.MSFT = "8"; });
bad("a weight NaN", function (d) { d.config.weights.MSFT = NaN; });
bad("a weight under a key that is not a ticker", function (d) { d.config.weights["m s"] = 5; });
bad("source other than pm / manual", function (d) { d.config.source = "both"; });
bad("over 65536 bytes", function (d) { d.config.grades[0].pad = new Array(70000).join("x"); });
var cyc = clone(GOOD); cyc.config.self = cyc;
t("refused, never thrown: a cyclic doc", (function () { try { return ok(cyc) === false; } catch (e) { return false; } })());

// ---- B. what System Daily Trading can write -------------------------------------------------------
console.log("== B. configs the store can write ==");
global.window = {};
global.window.AITechnicalIndicators = require("../public/technical-indicators.js");
global.window.SystemTrading = require("../public/system-trading-engine.js");
global.window.SystemTradingPM = { CASH_LIKE: ["SGOV"], splitOf: function () { return { holdings: [], weights: {}, outsidePct: 0, outside: [] }; } };
var S = null;
try { S = require("../public/system-trading-store.js"); } catch (e) { S = null; }
t("system-trading-store.js loads in Node", !!S);
var hasCopy = !!S && typeof S.copyOf === "function";
t("SystemTradingStore.copyOf exists", hasCopy);
function docOf(cfg) { return { v: 1, updatedAt: new Date(1797000000000).toISOString(), config: S.copyOf(cfg) }; }
if (hasCopy) {
  var dflt = S.cleanConfig(null);
  t("the default config's copy is valid", ok(docOf(dflt)) === true, docOf(dflt));
  t("the copy carries no capitalThb", !("capitalThb" in S.copyOf(S.cleanConfig({ capitalThb: 900000 }))));
  t("the copy always lists the tickers (the 19 of Model 7C included)", S.copyOf(dflt).tickers.length === 19);
  // the most the page allows: 40 tickers, renamed / Thai / added grades, hand-typed weights everywhere, a manual source
  var many = []; for (var i = 0; i < 45; i++) many.push("Z" + i);
  var raw = { capitalThb: 1234567, source: "manual", tickers: many, grades: [], gradeOf: {}, holdings: many, weights: {} };
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach(function (L) { raw.grades.push({ name: L, cap: 100, min: 0.01, max: 100 }); });
  raw.grades.push({ name: " หลักๆๆ ", cap: 0.01, min: 0.01, max: 0.01 });
  many.forEach(function (tk, k) { raw.gradeOf[tk] = k % 2 ? "หลักๆๆ" : "Z"; raw.weights[tk] = k % 3 ? 100 : 0.01; });
  var big = S.cleanConfig(raw);
  t("the widest config the page can hold has 40 tickers and 27 grades", big.tickers.length === 40 && big.grades.length === 27, { tk: big.tickers.length, g: big.grades.length });
  t("…and its copy is valid", ok(docOf(big)) === true, S.copyOf(big));
  var stamped = S.cleanConfig({ savedAt: 1797000000123 });
  t("cleanConfig keeps a stored savedAt", stamped.savedAt === 1797000000123, stamped.savedAt);
  t("cleanConfig: savedAt missing / bad → 0", S.cleanConfig({}).savedAt === 0 && S.cleanConfig({ savedAt: "x" }).savedAt === 0 && S.cleanConfig({ savedAt: -5 }).savedAt === 0);
  t("the copy carries savedAt", S.copyOf(stamped).savedAt === 1797000000123);
}

// ---- C. Vercel handler (api/portfolio.js) ------------------------------------
console.log("== C. api/portfolio.js ?doc=sdt ==");
process.env.SUPABASE_URL = "https://sb.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
process.env.APP_PASSWORD = "pw";
var handler = require("../api/portfolio.js");
var calls = [];
global.fetch = function (url, init) {
  calls.push({ url: String(url), method: (init && init.method) || "GET", body: init && init.body });
  return Promise.resolve({ ok: true, json: function () { return Promise.resolve([{ data: GOOD }]); }, text: function () { return Promise.resolve(""); } });
};
function run(method, url, body, password) {
  calls = [];
  var req = { method: method, url: url, headers: { "x-portfolio-password": password === undefined ? "pw" : password }, body: body };
  var res = { statusCode: 0, headers: {}, setHeader: function (k, v) { this.headers[k] = v; }, end: function (s) { this.body = JSON.parse(s); } };
  return Promise.resolve(handler(req, res)).then(function () { return { res: res, calls: calls.slice() }; });
}
function postedRow(c) { try { return JSON.parse(c.body)[0]; } catch (e) { return null; } }
var MSG = "Refusing to save: System Daily Trading settings are malformed.";
run("GET", "/api/portfolio?doc=sdt").then(function (x) {
  t("GET ?doc=sdt reads row sdt_settings_main", x.res.statusCode === 200 && x.calls.length === 1 && x.calls[0].url.indexOf("id=eq.sdt_settings_main&") > 0, x.calls);
  t("GET ?doc=sdt returns the row data", x.res.body && x.res.body.data && x.res.body.data.config && x.res.body.data.config.source === "pm", x.res.body);
  return run("PUT", "/api/portfolio?doc=sdt", { data: GOOD });
}).then(function (x) {
  var row = x.calls.length === 1 ? postedRow(x.calls[0]) : null;
  t("PUT ?doc=sdt valid → 200 · POST upsert row sdt_settings_main with the same data", x.res.statusCode === 200 && !!row && x.calls[0].method === "POST" && row.id === "sdt_settings_main" &&
    JSON.stringify(row.data) === JSON.stringify(GOOD), row);
  var bad1 = clone(GOOD); bad1.config.capitalThb = 1;
  return run("PUT", "/api/portfolio?doc=sdt", { data: bad1 });
}).then(function (x) {
  t("PUT ?doc=sdt with capitalThb → 400 '" + MSG + "', nothing written", x.res.statusCode === 400 && x.res.body.error === MSG && x.calls.length === 0, x.res.body);
  return run("PUT", "/api/portfolio?doc=sdt", { data: { v: 1, megaStance: "bearish" } });
}).then(function (x) {
  t("PUT ?doc=sdt with a PM settings doc → 400, nothing written", x.res.statusCode === 400 && x.res.body.error === MSG && x.calls.length === 0, x.res.body);
  return run("PUT", "/api/portfolio?doc=pm", { data: GOOD });
}).then(function (x) {
  t("PUT ?doc=pm with an sdt doc → 400 (separate validators)", x.res.statusCode === 400 && x.calls.length === 0, x.res.body);
  return run("PUT", "/api/portfolio?doc=sdt", { data: null });
}).then(function (x) {
  t("PUT ?doc=sdt null → 400", x.res.statusCode === 400 && x.calls.length === 0, x.res.body);
  return run("GET", "/api/portfolio?doc=sdt", undefined, "wrong");
}).then(function (x) {
  t("GET ?doc=sdt wrong password → 401 before any I/O", x.res.statusCode === 401 && x.calls.length === 0, x.res.statusCode);
  return run("GET", "/api/portfolio?doc=xyz");
}).then(function (x) {
  t("?doc=xyz still → 400 Unknown doc.", x.res.statusCode === 400 && x.res.body.error === "Unknown doc." && x.calls.length === 0, x.res.body);
}).catch(function (e) {
  fail++;
  console.error("  ✗ section C threw → " + (e && e.stack || e));
}).then(function () {
  console.log((pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
