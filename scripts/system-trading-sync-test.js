"use strict";
// ============================================================
// System Daily Trading — settings copy + phone helpers in system-trading-store.js (2026-12-17)
//   node scripts/system-trading-sync-test.js
//
// spec: docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md §2 · §3
//   A. savedAt: kept by cleanConfig, stamped by saveConfig when the settings the copy carries change
//   B. publishConfig: GET → PUT only when the server has none, or this browser's savedAt is newer and the copy differs ·
//      never over an answer it does not understand · never capitalThb
//   C. schedulePublish: many saves in a row → one publish
//   D. readRemoteConfig / keptRemoteConfig (localStorage sdtRemoteConfig_v1)
//   E. latestFinal / needsScan — the phone's rescan rule at the 22:00 UTC edge (05:00 Thai · a US close, 2026-12-30)
//   F. alertsInfo — what the home card reads
// ============================================================
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  console.error("  ✗ " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : ""));
}

// ---- environment -------------------------------------------------------------
var store = {};
var ls = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem: function (k, v) { store[k] = String(v); },
  removeItem: function (k) { delete store[k]; }
};
var timers = [];
var calls = [];
var answer = null;   // function (url, init) → a fake Response (or a rejection)
global.window = {
  localStorage: ls,
  setTimeout: function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length; },
  clearTimeout: function (id) { if (timers[id - 1]) timers[id - 1].fn = null; },
  addEventListener: function () {}
};
global.window.AITechnicalIndicators = require("../public/technical-indicators.js");
global.window.SystemTrading = require("../public/system-trading-engine.js");
global.window.SystemTradingPM = { CASH_LIKE: ["SGOV"], splitOf: function () { return { holdings: [], weights: {}, outsidePct: 0, outside: [] }; } };
global.fetch = function (url, init) {
  calls.push({ url: String(url), method: (init && init.method) || "GET", body: init && init.body ? JSON.parse(init.body) : null, headers: init && init.headers });
  return answer ? answer(String(url), init) : Promise.reject(new Error("offline"));
};
function json(status, body) { return Promise.resolve({ ok: status >= 200 && status < 300, status: status, json: function () { return Promise.resolve(body); } }); }
var realNow = Date.now;
function at(ms) { Date.now = function () { return ms; }; }

var S = require("../public/system-trading-store.js");
var ST = global.window.SystemTrading;
["copyOf", "publishConfig", "schedulePublish", "readRemoteConfig", "keptRemoteConfig", "latestFinal", "needsScan", "alertsInfo"].forEach(function (k) {
  t("SystemTradingStore." + k + " exists", typeof S[k] === "function");
});
t("KEYS.remote = sdtRemoteConfig_v1", S.KEYS && S.KEYS.remote === "sdtRemoteConfig_v1", S.KEYS);
function fn(k) { return typeof S[k] === "function" ? S[k] : function () { return Promise.resolve(null); }; }
var DOC_URL = "/api/portfolio?doc=sdt";

function seq(list) { return list.reduce(function (p, f) { return p.then(f); }, Promise.resolve()); }

seq([
  // ---- A. savedAt ----
  function () {
    console.log("== A. savedAt ==");
    store = {};
    at(1797000000000);
    var cfg = S.cleanConfig(null);
    t("a fresh config has savedAt 0", cfg.savedAt === 0, cfg.savedAt);
    cfg.grades[0].cap = 14;   // a change to the settings
    S.saveConfig(cfg);
    var raw = JSON.parse(store.sdtConfig_v2 || "{}");
    t("saveConfig stamps savedAt with this computer's clock", raw.savedAt === 1797000000000, raw.savedAt);
    t("saveConfig sets the config's own savedAt too", cfg.savedAt === 1797000000000, cfg.savedAt);
    t("loadConfig reads savedAt back", S.loadConfig().savedAt === 1797000000000);
  },
  // ---- B. publishConfig ----
  function () {
    console.log("== B. publishConfig ==");
    store = {};
    at(1797000000000);
    var cfg = S.cleanConfig({ capitalThb: 900000 });
    cfg.grades[0].cap = 14;
    S.saveConfig(cfg);   // savedAt 1797000000000
    answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: null }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      var put = calls.filter(function (c) { return c.method === "PUT"; })[0];
      t("server has no copy → GET then PUT, result 'sent'", r === "sent" && calls.length === 2 && calls[0].method === "GET" && calls[0].url === DOC_URL && !!put && put.url === DOC_URL, { r: r, calls: calls });
      t("the PUT carries { data: { v: 1, updatedAt, config } }", !!put && put.body && put.body.data && put.body.data.v === 1 && typeof put.body.data.updatedAt === "string" && !!put.body.data.config, put && put.body);
      t("the PUT carries savedAt and the 19 tickers", !!put && put.body.data.config.savedAt === 1797000000000 && put.body.data.config.tickers.length === 19, put && put.body.data.config);
      t("the PUT never carries capitalThb (anywhere in the body)", !!put && JSON.stringify(put.body).indexOf("capitalThb") < 0 && JSON.stringify(put.body).indexOf("900000") < 0);
      t("the PUT says it is JSON", !!put && put.headers && /json/.test(put.headers["content-type"] || put.headers["Content-Type"] || ""), put && put.headers);
      var V = require("../lib/sdt-settings-validation.js");
      t("what is PUT passes the server's validator", !!put && V.isValidSdtSettingsDoc(put.body.data) === true);
    });
  },
  function () {
    // server copy older + different → PUT
    var local = S.loadConfig();
    var older = { v: 1, updatedAt: "2026-12-01T00:00:00.000Z", config: Object.assign(S.copyOf(local), { savedAt: 1796000000000, source: "manual" }) };
    answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: older }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      t("server copy older and different → PUT ('sent')", r === "sent" && calls.length === 2 && calls[1].method === "PUT", { r: r, calls: calls.length });
    });
  },
  function () {
    // server copy older + same content → no PUT
    var local = S.loadConfig();
    var same = { v: 1, updatedAt: "2026-12-01T00:00:00.000Z", config: Object.assign(S.copyOf(local), { savedAt: 1796000000000 }) };
    answer = function () { return json(200, { data: same }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      t("server copy older but the same settings → no PUT ('same')", r === "same" && calls.length === 1, { r: r, calls: calls.length });
    });
  },
  function () {
    // server copy newer → no PUT
    var local = S.loadConfig();
    var newer = { v: 1, updatedAt: "2026-12-18T00:00:00.000Z", config: Object.assign(S.copyOf(local), { savedAt: 1798000000000, source: "manual" }) };
    answer = function () { return json(200, { data: newer }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      t("server copy newer (another computer) → no PUT ('older')", r === "older" && calls.length === 1, { r: r, calls: calls.length });
    });
  },
  function () {
    // equal savedAt, different content → no PUT
    var local = S.loadConfig();
    var tie = { v: 1, updatedAt: "2026-12-18T00:00:00.000Z", config: Object.assign(S.copyOf(local), { source: "manual" }) };
    answer = function () { return json(200, { data: tie }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      t("same savedAt on both sides → no PUT ('older')", r === "older" && calls.length === 1, { r: r, calls: calls.length });
    });
  },
  function () {
    // settings never stamped (saved before round eight) + server has a copy → no PUT
    store = { sdtConfig_v2: JSON.stringify({ grades: [{ name: "A", cap: 12, min: 9, max: 12 }] }) };
    var anyCopy = { v: 1, updatedAt: "2026-12-01T00:00:00.000Z", config: Object.assign(S.copyOf(S.cleanConfig(null)), { savedAt: 1 }) };
    answer = function () { return json(200, { data: anyCopy }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      t("settings with no savedAt never overwrite a copy that exists", r === "older" && calls.length === 1, { r: r, calls: calls.length });
      answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: null }); };
      calls = [];
      return fn("publishConfig")();
    }).then(function (r) {
      t("…but are sent when the server has none (as savedAt 1)", r === "sent" && calls.length === 2 && calls[1].body.data.config.savedAt === 1 && calls[1].body.data.config.grades[0].cap === 12, { r: r, calls: calls });
    });
  },
  function () {
    // answers it does not understand → no PUT
    store = {}; at(1797000000000); var c0 = S.cleanConfig(null); c0.grades[0].cap = 14; S.saveConfig(c0);
    var cases = [
      ["401", function () { return json(401, { error: "Unauthorized" }); }],
      ["500", function () { return json(500, { error: "x" }); }],
      ["offline", function () { return Promise.reject(new Error("offline")); }],
      ["an answer without data", function () { return json(200, { ok: true }); }],
      ["not JSON", function () { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.reject(new Error("bad json")); } }); }],
      ["a copy of another version", function () { return json(200, { data: { v: 2, config: {} } }); }],
      ["a copy without config", function () { return json(200, { data: { v: 1 } }); }],
      ["an array", function () { return json(200, { data: [] }); }]
    ];
    return seq(cases.map(function (c) {
      return function () {
        answer = c[1]; calls = [];
        return fn("publishConfig")().then(function (r) {
          t("GET answer: " + c[0] + " → no PUT ('error')", r === "error" && calls.filter(function (x) { return x.method === "PUT"; }).length === 0, { r: r, calls: calls.length });
        }, function (e) { t("GET answer: " + c[0] + " → never throws", false, String(e)); });
      };
    }));
  },
  function () {
    answer = function (url, init) { return (init && init.method === "PUT") ? json(400, { error: "no" }) : json(200, { data: null }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      t("a PUT the server refuses → 'error'", r === "error" && calls.length === 2, { r: r });
    });
  },
  function () {
    // two publishes at once share one round
    answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: null }); };
    calls = [];
    var p1 = fn("publishConfig")(), p2 = fn("publishConfig")();
    return Promise.all([p1, p2]).then(function () {
      t("a publish while one runs joins it (one GET)", calls.filter(function (c) { return c.method === "GET"; }).length === 1, calls.length);
    });
  },
  // ---- C. schedulePublish ----
  function () {
    console.log("== C. schedulePublish ==");
    timers = []; calls = [];
    answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: null }); };
    fn("schedulePublish")(); fn("schedulePublish")(); fn("schedulePublish")();
    var live = timers.filter(function (x) { return x.fn; });
    t("three saves in a row leave one timer", live.length === 1, timers.length);
    t("nothing is sent before the timer fires", calls.length === 0);
    t("the wait is at least one second", live.length === 1 && live[0].ms >= 1000, live[0] && live[0].ms);
    if (live.length) live[0].fn();
    return new Promise(function (r) { setImmediate(r); }).then(function () { return new Promise(function (r) { setImmediate(r); }); }).then(function () {
      t("when it fires, one publish runs (GET then PUT)", calls.length === 2 && calls[0].method === "GET" && calls[1].method === "PUT", calls.map(function (c) { return c.method; }));
    });
  },
  // ---- D. readRemoteConfig / keptRemoteConfig ----
  function () {
    console.log("== D. remote copy on the phone ==");
    store = {};
    at(1797100000000);
    var copy = { v: 1, updatedAt: "2026-12-17T01:00:00.000Z", config: { savedAt: 1797000000000, grades: [{ name: "A", cap: 12, min: 9, max: 12 }], gradeOf: { PLTR: "A", MSFT: "A" },
      tickers: ["PLTR", "MSFT"], holdings: ["MSFT"], weights: { MSFT: 6 }, source: "manual" } };
    t("keptRemoteConfig with nothing kept → null", fn("keptRemoteConfig")() === null);
    answer = function () { return json(200, { data: copy }); };
    calls = [];
    return fn("readRemoteConfig")().then(function (r) {
      t("a copy on the server → state ok, cleaned config", r && r.state === "ok" && r.config && r.config.tickers.join() === "PLTR,MSFT" && r.config.source === "manual" && r.config.grades[0].cap === 12, r);
      t("…with its savedAt", r && r.savedAt === 1797000000000, r && r.savedAt);
      t("only a GET of ?doc=sdt was made", calls.length === 1 && calls[0].method === "GET" && calls[0].url === DOC_URL, calls);
      var kept = fn("keptRemoteConfig")();
      t("the copy is kept on the phone (sdtRemoteConfig_v1)", !!store.sdtRemoteConfig_v1 && kept && kept.config.tickers.join() === "PLTR,MSFT" && kept.at === 1797100000000, kept);
      t("…and never as the phone's own settings (sdtConfig_v2 untouched)", !("sdtConfig_v2" in store));
      answer = function () { return json(500, {}); };
      return fn("readRemoteConfig")();
    }).then(function (r) {
      t("a failed read → state error", r && r.state === "error" && typeof r.error === "string", r);
      t("…and the kept copy stays", !!fn("keptRemoteConfig")());
      answer = function () { return json(200, { ok: 1 }); };
      return fn("readRemoteConfig")();
    }).then(function (r) {
      t("an answer without data → state error, kept copy stays", r && r.state === "error" && !!fn("keptRemoteConfig")(), r);
      answer = function () { return json(200, { data: { v: 2 } }); };
      return fn("readRemoteConfig")();
    }).then(function (r) {
      t("a copy of another version → state error", r && r.state === "error", r);
      answer = function () { return json(200, { data: null }); };
      return fn("readRemoteConfig")();
    }).then(function (r) {
      t("no copy on the server → state none", r && r.state === "none", r);
      t("…and the kept copy is dropped (the computer's copy is gone)", fn("keptRemoteConfig")() === null);
      store.sdtRemoteConfig_v1 = "{not json";
      t("a broken kept copy → null", fn("keptRemoteConfig")() === null);
      store.sdtRemoteConfig_v1 = JSON.stringify({ config: "x", at: 1 });
      t("a kept copy of the wrong shape → null", fn("keptRemoteConfig")() === null);
    });
  },
  // ---- E. latestFinal / needsScan ----
  function () {
    console.log("== E. latestFinal / needsScan ==");
    var D = function (y, m, d, h, mi, s, ms) { return Date.UTC(y, m - 1, d, h || 0, mi || 0, s || 0, ms || 0); };
    var lf = fn("latestFinal");
    [
      ["Wed 16 Dec 10:00Z → Tue 15 Dec 22:00Z (Tuesday's bar)", D(2026, 12, 16, 10), D(2026, 12, 15, 22)],
      ["Tue 15 Dec 00:00:00.000Z → Mon 14 Dec 22:00Z (Monday's bar)", D(2026, 12, 15), D(2026, 12, 14, 22)],
      ["Mon 14 Dec 22:00:00.000Z → Mon 14 Dec 22:00Z (Monday's bar, final this instant = Tue 05:00 Thai)", D(2026, 12, 14, 22), D(2026, 12, 14, 22)],
      ["Mon 14 Dec 21:59:59.999Z → Fri 11 Dec 22:00Z (Friday's bar)", D(2026, 12, 14, 21, 59, 59, 999), D(2026, 12, 11, 22)],
      ["Mon 14 Dec 03:00Z → Fri 11 Dec 22:00Z", D(2026, 12, 14, 3), D(2026, 12, 11, 22)],
      ["Sun 13 Dec → Fri 11 Dec 22:00Z", D(2026, 12, 13, 12), D(2026, 12, 11, 22)],
      ["Sat 12 Dec 05:00Z → Fri 11 Dec 22:00Z", D(2026, 12, 12, 5), D(2026, 12, 11, 22)],
      ["Fri 11 Dec 23:00Z → Fri 11 Dec 22:00Z (Friday's bar)", D(2026, 12, 11, 23), D(2026, 12, 11, 22)],
      ["Fri 11 Dec 21:00Z → Thu 10 Dec 22:00Z (Thursday's bar)", D(2026, 12, 11, 21), D(2026, 12, 10, 22)]
    ].forEach(function (c) { t("latestFinal: " + c[0], lf(c[1]) === c[2], { got: lf(c[1]) && new Date(lf(c[1])).toISOString(), want: new Date(c[2]).toISOString() }); });

    var ns = fn("needsScan"), now = D(2026, 12, 16, 10), TK = ["PLTR", "MSFT"];
    // a Model 8 record (2026-12-29: days 800 + a QQQ part) — one from the 7C days is out of date whatever its time
    var rec = { ok: true, scanAt: D(2026, 12, 16, 0, 5), scannedAt: D(2026, 12, 16, 0, 6), tickers: ["PLTR", "MSFT", "HOOD"], days: 800, qqq: { series: [], at: null, tried: null } };
    t("needsScan: no scan kept → true", ns(null, TK, now) === true);
    t("needsScan: a fresh scan kept from the 7C days (no days 800 / no QQQ part) → true (Model 8 rescans)", ns({ ok: true, scanAt: D(2026, 12, 16, 0, 5), scannedAt: D(2026, 12, 16, 0, 6), tickers: ["PLTR", "MSFT", "HOOD"] }, TK, now) === true && ns(Object.assign({}, rec, { days: 420 }), TK, now) === true && ns(Object.assign({}, rec, { qqq: null }), TK, now) === true);
    t("needsScan: kept scan fetched after the newest final bar → false", ns(rec, TK, now) === false);
    t("needsScan: kept scan fetched before it (Tue 21:00Z) → true", ns(Object.assign({}, rec, { scanAt: D(2026, 12, 15, 21) }), TK, now) === true);
    t("needsScan: fetched exactly at it (Tue 22:00Z) → false", ns(Object.assign({}, rec, { scanAt: D(2026, 12, 15, 22) }), TK, now) === false);
    t("needsScan: Monday morning with Saturday's scan → false (no new close over the weekend)", ns(Object.assign({}, rec, { scanAt: D(2026, 12, 12, 8) }), TK, D(2026, 12, 14, 3)) === false);
    t("needsScan: Monday 22:00Z (Tue 05:00 Thai) with Saturday's scan → true (Monday's close) · 21:59Z → false", ns(Object.assign({}, rec, { scanAt: D(2026, 12, 12, 8) }), TK, D(2026, 12, 14, 22)) === true && ns(Object.assign({}, rec, { scanAt: D(2026, 12, 12, 8) }), TK, D(2026, 12, 14, 21, 59)) === false);
    t("needsScan: the copy watches a ticker the scan lacks → true", ns(rec, ["PLTR", "NVDA"], now) === true);
    t("needsScan: a kept scan that got nothing (ok false) → true", ns(Object.assign({}, rec, { ok: false }), TK, now) === true);
    t("needsScan: no scanAt → its scannedAt is used", ns(Object.assign({}, rec, { scanAt: null }), TK, now) === false);
    t("needsScan: neither stamp → true", ns(Object.assign({}, rec, { scanAt: null, scannedAt: null }), TK, now) === true);
    t("needsScan: scan with no ticker list → true", ns(Object.assign({}, rec, { tickers: null }), TK, now) === true);
  },
  // ---- F. alertsInfo ----
  function () {
    console.log("== F. alertsInfo ==");
    store = {};
    var ai = fn("alertsInfo");
    var none = ai(1797000000000);
    t("never scanned → { items: [], from: 0, scanned: false }", none && none.items.length === 0 && none.from === 0 && none.scanned === false, none);
    var a1 = { ticker: "AMZN", kind: "SELL", model: "8", grade: "B", since: "2026-12-15", last: "2026-12-15", bars: 1, expiresAt: 1797000000000 + 1000, unconfirmed: false };
    var a2 = { ticker: "MSFT", kind: "REDUCE", model: "8", grade: "B", since: "2026-12-10", last: "2026-12-10", bars: 3, expiresAt: 1797000000000 - 1, unconfirmed: false };
    store.sdtAlerts_v1 = JSON.stringify({ v: 1, items: [a1, a2], from: 1796990000000, model: "8" });
    var some = ai(1797000000000);
    t("live alerts only (an expired one is dropped)", some.items.length === 1 && some.items[0].ticker === "AMZN", some.items);
    t("from = the scan they came from · scanned true", some.from === 1796990000000 && some.scanned === true, some);
    store.sdtAlerts_v1 = JSON.stringify({ v: 1, items: [], from: 1796990000000, model: "8" });
    var empty = ai(1797000000000);
    t("a scan with no alert → scanned true, no items", empty.scanned === true && empty.items.length === 0 && empty.from === 1796990000000, empty);
    store.sdtAlerts_v1 = "{broken";
    var broken = ai(1797000000000);
    t("a broken list → scanned false, nothing", broken.scanned === false && broken.items.length === 0, broken);
  },
  // ---- G. the independent review (round eight) ----
  // 1. a browser that never saved settings of its own (the phone opening the full page) must not send Model 7C's defaults:
  //    the computer's settings, saved before round eight (savedAt 0), would then be 'older' for ever
  function () {
    console.log("== G. review: who may publish ==");
    store = {}; at(1797000000000);
    answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: null }); };
    calls = [];
    return fn("publishConfig")(S.loadConfig()).then(function (r) {
      t("G1 nothing saved in this browser → nothing sent, not even a GET ('unsaved')", r === "unsaved" && calls.length === 0, { r: r, calls: calls });
      var cfg = S.loadConfig(); cfg.capitalThb = 500000; S.saveConfig(cfg);
      t("G2 the capital typed on Model 7C's defaults is no change to the settings → savedAt stays 0", JSON.parse(store.sdtConfig_v2).savedAt === 0, store.sdtConfig_v2);
      calls = [];
      return fn("publishConfig")();
    }).then(function (r) {
      t("G2 …so the defaults are still not sent ('unsaved')", r === "unsaved" && calls.length === 0, { r: r, calls: calls });
      // settings saved before round eight (no savedAt at all) were the user's own edit: they load as savedAt 1 and are sent
      store = { sdtConfig_v2: JSON.stringify({ grades: [{ name: "A", cap: 12, min: 9, max: 12 }] }) };
      t("G3 settings saved before round eight load with savedAt 1", S.loadConfig().savedAt === 1, S.loadConfig().savedAt);
      calls = [];
      return fn("publishConfig")();
    }).then(function (r) {
      t("G3 …and are sent when the server has none", r === "sent" && calls.length === 2 && calls[1].body.data.config.savedAt === 1 && calls[1].body.data.config.grades[0].cap === 12, { r: r, calls: calls.length });
    });
  },
  // 3. a change to the capital alone (or anything the copy does not carry) is no change to the settings
  function () {
    console.log("== G. review: savedAt moves only with the settings ==");
    store = { sdtConfig_v2: JSON.stringify({ grades: [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }], savedAt: 1797000000000, capitalThb: 100000 }) };
    at(1797100000000);
    var cfg = S.loadConfig(); cfg.capitalThb = 777000; S.saveConfig(cfg);
    var raw = JSON.parse(store.sdtConfig_v2);
    t("G4 the capital alone changed → savedAt stays (1797000000000), the capital is kept", raw.savedAt === 1797000000000 && raw.capitalThb === 777000 && cfg.savedAt === 1797000000000, raw);
    at(1797200000000);
    cfg = S.loadConfig(); cfg.grades[0].cap = 14; S.saveConfig(cfg);
    t("G4 a target changed → savedAt stamped now (1797200000000)", JSON.parse(store.sdtConfig_v2).savedAt === 1797200000000, store.sdtConfig_v2);
    // two computers: B saved Grade A 12 later than A's last change; A then retypes only its capital → B's copy stays
    store = { sdtConfig_v2: JSON.stringify({ grades: [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }], savedAt: 1797000000000 }) };
    var bCopy = { v: 1, updatedAt: "2026-12-17T00:00:00.000Z", config: Object.assign(S.copyOf(S.loadConfig()), { savedAt: 1797050000000 }) };
    bCopy.config.grades[0] = { name: "A", cap: 12, min: 9, max: 12 };
    at(1797300000000);
    var a = S.loadConfig(); a.capitalThb = 123000; S.saveConfig(a);
    answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: bCopy }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      t("G5 computer A changed only its capital → B's newer copy is not overwritten ('older', no PUT)", r === "older" && calls.filter(function (c) { return c.method === "PUT"; }).length === 0, { r: r, calls: calls.map(function (c) { return c.method; }) });
    });
  },
  // 2. a browser with no settings of its own judges with the computer's copy it keeps (the phone after /signals read it):
  //    Load Latest Data there, and the full page opened there, must not fall back to Model 7C's defaults
  function () {
    console.log("== G. review: the phone judges with the copy ==");
    var copyCfg = { savedAt: 1797000000000, grades: [{ name: "A", cap: 12, min: 9, max: 12 }], gradeOf: { PLTR: "A", HOOD: "A" }, tickers: ["PLTR", "HOOD"], holdings: ["PLTR"], weights: { PLTR: 10 }, source: "manual" };
    store = { sdtRemoteConfig_v1: JSON.stringify({ config: copyCfg, savedAt: 1797000000000, at: 1797000100000 }) };
    var c = S.loadConfig();
    t("G6 no settings of its own + a kept copy → loadConfig gives the copy (PLTR, HOOD · manual · Grade A 12 · savedAt kept)", JSON.stringify(c.tickers) === JSON.stringify(["PLTR", "HOOD"]) && c.source === "manual" && c.grades[0].cap === 12 && c.savedAt === 1797000000000, c);
    store.sdtConfig_v2 = JSON.stringify({ grades: [{ name: "A", cap: 15, min: 10, max: 15 }], savedAt: 1796000000000 });
    t("G6 settings of its own win over the copy", S.loadConfig().grades[0].cap === 15 && S.loadConfig().tickers.length === 19, S.loadConfig().tickers);
    delete store.sdtConfig_v2;
    calls = [];
    answer = function (url, init) {
      if (url.indexOf("/api/ohlc") === 0) return json(200, { bars: [{ date: "2026-12-14", close: 10 }], fetchedAt: "2026-12-15T01:00:00.000Z" });
      if (init && init.method === "PUT") return json(200, { ok: true });
      return json(200, { data: null });
    };
    return fn("publishConfig")().then(function (r) {
      t("G6 a kept copy is not published back from the phone ('unsaved', nothing fetched)", r === "unsaved" && calls.length === 0, { r: r, calls: calls.map(function (x) { return x.method + " " + x.url; }) });
      calls = [];
      return S.backgroundScan();
    }).then(function () {
      var ohlc = calls.filter(function (x) { return x.url.indexOf("/api/ohlc") === 0; }).map(function (x) { return decodeURIComponent(/symbol=([^&]+)/.exec(x.url)[1]); }).sort();
      t("G7 Load Latest Data on the phone scans the copy's tickers (HOOD, PLTR) — not the 19 defaults (+ QQQ for Model 8)", JSON.stringify(ohlc) === JSON.stringify(["HOOD", "PLTR", "QQQ"]), ohlc);
      t("G7 …and, the copy being manual, reads nothing from AI Portfolio Manager", calls.every(function (x) { return x.url.indexOf("/api/portfolio") !== 0; }), calls.map(function (x) { return x.url; }));
    });
  },
  // 6. one fresh ticker must not make a scan of stale ones look current: the scan is as old as its oldest series
  function () {
    console.log("== G. review: a scan is as old as its oldest ticker ==");
    store = {};
    var stale = "2026-12-14T21:58:00.000Z", fresh = "2026-12-14T22:03:00.000Z";
    answer = function (url) {
      var tk = decodeURIComponent(/symbol=([^&]+)/.exec(url)[1]);
      return json(200, { bars: [{ date: "2026-12-11", close: 10 }, { date: "2026-12-12", close: 11 }], fetchedAt: tk === "NEW" ? fresh : stale });
    };
    return S.fetchSeries(["AAA", "BBB", "NEW"]).then(function (rec) {
      t("G8 fetchSeries keeps the oldest fetch time (oldestAt) beside the newest (scanAt)", rec.oldestAt === Date.parse(stale) && rec.scanAt === Date.parse(fresh), { oldestAt: rec.oldestAt, scanAt: rec.scanAt });
      var tue20 = Date.parse("2026-12-15T20:00:00.000Z");
      t("G8 needsScan judges by the oldest: AAA / BBB were fetched before Monday's bar was final → scan again", S.needsScan(rec, ["AAA", "BBB", "NEW"], tue20) === true);
      var allFresh = Object.assign({}, rec, { oldestAt: Date.parse(fresh) });
      t("G8 …all fetched after 22:00 UTC → no scan", S.needsScan(allFresh, ["AAA", "BBB", "NEW"], tue20) === false);
      var legacy = Object.assign({}, rec); delete legacy.oldestAt; legacy.scanAt = Date.parse(fresh);
      t("G8 a scan kept before this change (no oldestAt) is judged by scanAt as before", S.needsScan(legacy, ["AAA", "BBB", "NEW"], tue20) === false);
    });
  },
  // ---- H. two sets of settings (2026-12-18 · the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ") ----
  //   This browser's own settings (CRWD added) are not newer than the copy on the server (another browser's · or a tie),
  //   so publishConfig answers 'older' and /signals keeps judging with the copy — two pages, two lists, nothing said.
  //   conflictOf names the difference · lastCopy is what publishConfig read · pushMine sends this browser's settings
  //   stamped newer than the copy · adoptCopy takes the copy's settings (keeping this browser's capital) · ownConfig
  function () {
    console.log("== H. two sets of settings ==");
    ["conflictOf", "lastCopy", "pushMine", "adoptCopy", "ownConfig"].forEach(function (k) { t("H0 SystemTradingStore." + k + " exists", typeof S[k] === "function"); });
    if (typeof S.conflictOf !== "function") return;
    store = {};
    at(1797000000000);
    var base = S.cleanConfig(null);
    var mine = S.cleanConfig(null); mine.capitalThb = 500000;
    S.TickerOps.add(mine, "CRWD", 2);
    var theirsCfg = S.copyOf(base); theirsCfg.savedAt = 1798000000000;
    var c = S.conflictOf(mine, theirsCfg);
    t("H1 CRWD only here → { onlyHere: [CRWD], onlyThere: [], other: false, savedAt of the copy }",
      !!c && JSON.stringify(c.onlyHere) === '["CRWD"]' && c.onlyThere.length === 0 && c.other === false && c.savedAt === 1798000000000, c);
    t("H2 the same settings → null (the capital and savedAt are not settings of the copy)", S.conflictOf(S.cleanConfig({ capitalThb: 1 }), S.copyOf(base)) === null);
    t("H2 …no copy (null / undefined) → null", S.conflictOf(mine, null) === null && S.conflictOf(mine, undefined) === null);
    var g = S.copyOf(base); g.grades[0].cap = 12; g.grades[0].min = 9; g.grades[0].max = 12;
    var cg = S.conflictOf(base, g);
    t("H3 only a grade differs → { onlyHere: [], onlyThere: [], other: true }", !!cg && cg.onlyHere.length === 0 && cg.onlyThere.length === 0 && cg.other === true, cg);
    var x = S.copyOf(base); x.tickers = x.tickers.concat(["CRWD", "NET"]); x.gradeOf.CRWD = "C"; x.gradeOf.NET = "C";
    var cx = S.conflictOf(base, x);
    t("H4 tickers only on the copy → onlyThere [CRWD, NET] · nothing else differs", !!cx && JSON.stringify(cx.onlyThere) === '["CRWD","NET"]' && cx.onlyHere.length === 0 && cx.other === false, cx);
    var cw = S.conflictOf(base, Object.assign(S.copyOf(base), { source: "manual" }));
    t("H5 where the holdings come from differs → other", !!cw && cw.other === true, cw);
    var junk = S.conflictOf(mine, { tickers: "x", grades: 5 });
    t("H5 a copy that is not one (junk) → judged as Model 7C's defaults after cleaning, never a throw", !!junk && JSON.stringify(junk.onlyHere) === '["CRWD"]', junk);
    t("H6 ownConfig: nothing saved in this browser → null", S.ownConfig() === null);
    S.saveConfig(mine);
    var own = S.ownConfig();
    t("H6 …saved → the cleaned own settings (CRWD, capital kept)", !!own && own.tickers.indexOf("CRWD") >= 0 && own.capitalThb === 500000, own && own.tickers);
    // publishConfig: the copy is newer → 'older' · lastCopy() hands the copy it read
    var copyDoc = { v: 1, updatedAt: "2026-12-18T00:00:00.000Z", config: theirsCfg };
    answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: copyDoc }); };
    calls = [];
    return fn("publishConfig")().then(function (r) {
      var lc = S.lastCopy();
      t("H7 publishConfig → 'older' (the copy is newer) · lastCopy() = that copy's settings", r === "older" && !!lc && lc.savedAt === 1798000000000 && lc.tickers.indexOf("CRWD") < 0, { r: r, lc: lc && lc.savedAt });
      t("H7 …and the two sets differ: CRWD only here", JSON.stringify((S.conflictOf(S.loadConfig(), lc) || {}).onlyHere) === '["CRWD"]');
      calls = [];
      return S.pushMine(S.loadConfig());
    }).then(function (r) {
      var put = calls.filter(function (q) { return q.method === "PUT"; })[0];
      t("H8 pushMine → GET then PUT ('sent')", r === "sent" && calls.length === 2 && calls[0].method === "GET" && !!put, { r: r, calls: calls.map(function (q) { return q.method; }) });
      t("H8 …stamped newer than the copy even on a slow clock (copy 1798000000000 · clock 1797000000000 → 1798000000001)", !!put && put.body.data.config.savedAt === 1798000000001, put && put.body.data.config.savedAt);
      t("H8 …carries CRWD, never the capital", !!put && put.body.data.config.tickers.indexOf("CRWD") >= 0 && JSON.stringify(put.body).indexOf("capitalThb") < 0 && JSON.stringify(put.body).indexOf("500000") < 0);
      t("H8 …and this browser's settings carry the same stamp (so it is not 'older' next time)", JSON.parse(store.sdtConfig_v2).savedAt === 1798000000001 && JSON.parse(store.sdtConfig_v2).capitalThb === 500000);
      var V = require("../lib/sdt-settings-validation.js");
      t("H8 …what is PUT passes the server's validator", !!put && V.isValidSdtSettingsDoc(put.body.data) === true);
      var sent = put.body.data;
      answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: sent }); };
      calls = [];
      return fn("publishConfig")();
    }).then(function (r) {
      t("H8 …then publishConfig finds the same settings ('same', no PUT)", r === "same" && calls.length === 1, { r: r, calls: calls.length });
      // pushMine when the copy cannot be read → nothing sent, this browser's stamp untouched
      var before = store.sdtConfig_v2;
      answer = function () { return json(500, { error: "x" }); };
      calls = [];
      return S.pushMine(S.loadConfig()).then(function (r2) {
        t("H9 pushMine: the copy cannot be read → 'error', no PUT, own settings untouched", r2 === "error" && calls.length === 1 && store.sdtConfig_v2 === before, { r: r2, calls: calls.length });
      });
    }).then(function () {
      // adoptCopy: the copy's settings replace this browser's — the capital stays (it is never in the copy)
      var other = S.copyOf(S.cleanConfig(null)); other.savedAt = 1799000000000; other.grades[2].cap = 4; other.grades[2].min = 3; other.grades[2].max = 6;
      answer = function (url, init) { return (init && init.method === "PUT") ? json(200, { ok: true }) : json(200, { data: { v: 1, updatedAt: "2026-12-18T01:00:00.000Z", config: other } }); };
      calls = [];
      return S.adoptCopy(S.loadConfig());
    }).then(function (r) {
      var raw = JSON.parse(store.sdtConfig_v2);
      t("H10 adoptCopy → { ok: true, cfg }: the copy's tickers (no CRWD) and grades, this browser's capital", !!r && r.ok === true && r.cfg.tickers.indexOf("CRWD") < 0 && r.cfg.grades[2].cap === 4 && r.cfg.capitalThb === 500000, r && r.cfg && r.cfg.tickers);
      t("H10 …stored with the copy's savedAt (equal → publishConfig says 'same', sends nothing)", raw.savedAt === 1799000000000 && raw.capitalThb === 500000 && !raw.tickers, raw);
      t("H10 …no PUT", calls.every(function (q) { return q.method === "GET"; }));
      calls = [];
      return fn("publishConfig")();
    }).then(function (r) {
      t("H10 …and the next publish finds them the same", r === "same" && calls.length === 1, { r: r, calls: calls.length });
      var before = store.sdtConfig_v2;
      answer = function () { return json(200, { data: null }); };
      return S.adoptCopy(S.loadConfig()).then(function (r2) {
        t("H11 adoptCopy when the server has no copy → { ok: false }, own settings untouched", !!r2 && r2.ok === false && store.sdtConfig_v2 === before, r2);
        answer = function () { return json(401, { error: "x" }); };
        return S.adoptCopy(S.loadConfig());
      }).then(function (r3) {
        t("H11 …or cannot be read → { ok: false, error }", !!r3 && r3.ok === false && typeof r3.error === "string" && store.sdtConfig_v2 === before, r3);
      });
    });
  }
]).catch(function (e) {
  fail++;
  console.error("  ✗ suite threw → " + (e && e.stack || e));
}).then(function () {
  Date.now = realNow;
  console.log((pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
