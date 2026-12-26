// System Daily Trading — what is kept between visits, and the scan Load Latest Data runs from any page
//   node scripts/system-trading-store-test.js        (public/system-trading-store.js · window.SystemTradingStore)
// Spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md ("Sixth round"). The user, 2026-12-17:
//   · "ไม่ต้อง load ดึงค่าทุกครั้งที่เข้ามาให้จำค่าเดิมเอาไว้ จะมีการดึงข้อมูลใหม่ก็ต่อเมื่อ กด 'Load Latest Data' หรือ … 'Refresh / Scan Signals'"
//     + answer: Load Latest Data from ANY page rescans in the background and keeps the result
//   · "ให้มีการ alert เมื่อครบทุกเงื่อนไข … ค้างไว้ 3 วันแรก" + answer: banner on the page + a count on its menu item
//   · "ให้สามารถเพิ่มหรือลดหุ้นที่จะ monitor ได้ด้วย"
// What must stay true:
//   · the config (sdtConfig_v2) carries the tickers watched — the 19 of Model 7C unless the user changed them · a ticker
//     added is checked (US symbol shape, not twice, GOOGL = GOOG, SGOV is cash, at most 40) · one always stays
//   · a scan is kept whole in IndexedDB (BigCache sdt_scan_v1) · AI Portfolio Manager's last good read too (sdt_pm_v1)
//   · alerts live in localStorage sdtAlerts_v1 (small · the menu reads it on every page) · a change says so once
//     ("sdt-alerts-changed") · expired ones are not counted
//   · Load Latest Data: the page's own scan when System Daily Trading is open, else a background scan that keeps the
//     result and the alerts · a scan that got no price at all keeps the previous one
//   · AI Portfolio Manager is only READ (GET) · nothing of the user's goes to the exchange-rate site
// Real engine, real ForeignSleeve + PM module in a vm; synthetic prices; fetch / localStorage / BigCache are stubs.
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
function read(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }
if (!fs.existsSync(path.join(PUB, "system-trading-store.js"))) {
  t("public/system-trading-store.js exists", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}

// ---- fixtures
var ALL = ["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML", "AVGO", "TSLA", "AMD", "HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"];
var FRI = "2026-12-11", SAT_ISO = "2026-12-12T05:00:00.000Z";
function chain(start, parts) { var out = [], p = start; parts.forEach(function (s) { for (var i = 0; i < s[0]; i++) { p += s[1]; out.push(Math.round(p * 100) / 100); } }); return out; }
function wbars(closes, last) {
  var out = [], d = Date.parse(last + "T00:00:00Z");
  for (var i = closes.length - 1; i >= 0; i--) {
    while (new Date(d).getUTCDay() === 0 || new Date(d).getUTCDay() === 6) d -= 864e5;
    out.unshift({ date: new Date(d).toISOString().slice(0, 10), close: closes[i] });
    d -= 864e5;
  }
  return out;
}
var DOWN = function () { return wbars(chain(500, [[288, -1]]), FRI); };
var JUMP1 = function () { return wbars(chain(500, [[286, -1], [1, 150]]), FRI); };     // meets all three on Friday's close only → BUY, day 1
var DROP2 = function () { return wbars(chain(100, [[286, 1], [2, -110]]), FRI); };     // under SMA 200 on Thu + Fri → SELL, day 2
function dbars(closes, last) { var end = Date.parse(last + "T00:00:00Z"); return closes.map(function (c, i) { return { date: new Date(end - (closes.length - 1 - i) * 864e5).toISOString().slice(0, 10), close: c }; }); }
var CDOWN = function () { return dbars(chain(60000, [[420, -50]]), FRI); };
function demo(tk) { return tk === "BTC-USD" || tk === "ETH-USD" ? CDOWN() : tk === "SHOP" ? JUMP1() : tk === "META" ? DROP2() : tk === "CBRS" ? undefined : DOWN(); }
// AI Portfolio Manager: META held · cash entered on that page
var PM_ROWS = [{ canonicalSymbol: "META", isHolding: true, marketValue: 1000000, assetName: "Meta", assetType: "stock" }, { canonicalSymbol: "QQQM", isHolding: true, marketValue: 3000000, assetType: "etf" }];
var PM_DOC = { data: { currentQuarter: "2026-Q4", quarters: { "2026-Q4": { assets: [{ type: "foreign-stock", manualValue: 5000000 }] } }, foreignSleeve: { cash: 1000000 } } };

function env(o) {
  o = o || {};
  var store = {}, big = {}, events = [], calls = [], jrCalls = [], pmCalls = [], pmOpts = [], fxCalls = [], fxOpts = [], clock = { now: o.now || SAT_ISO }, listeners = {};
  Object.keys(o.local || {}).forEach(function (k) { store[k] = typeof o.local[k] === "string" ? o.local[k] : JSON.stringify(o.local[k]); });
  Object.keys(o.big || {}).forEach(function (k) { big[k] = o.big[k]; });
  var D = function (a) { return arguments.length ? new Date(a) : new Date(clock.now); };
  D.now = function () { return Date.parse(clock.now); }; D.parse = Date.parse; D.UTC = Date.UTC; D.prototype = Date.prototype;
  var ctx = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean,
    isFinite: isFinite, RegExp: RegExp, Error: Error, TypeError: TypeError, Intl: Intl, Date: D,
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    dispatchEvent: function (e) { events.push(e.type); return true; },
    addEventListener: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    localStorage: o.noStorage ? { getItem: function () { throw new Error("blocked"); }, setItem: function () { throw new Error("blocked"); } }
      : { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
    fetch: function (url, opts) {
      url = String(url);
      if (url.indexOf("frankfurter") >= 0) {
        fxCalls.push(url); fxOpts.push(opts);
        var fa = typeof o.fx === "function" ? o.fx() : o.fx;
        if (fa === "throw") return Promise.reject(new TypeError("Failed to fetch"));
        if (fa === "hang") return new Promise(function () {});   // never answers
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ amount: 1, base: "USD", date: "2026-12-11", rates: { THB: fa === undefined ? 34 : fa } }); } });
      }
      // 2026-12-18: Decision Journal's document (o.journal: a doc · null = none yet · a number = that HTTP status · "throw")
      if (url === "/api/portfolio?doc=journal") {
        jrCalls.push({ url: url, opts: opts });
        var jv = typeof o.journal === "function" ? o.journal() : o.journal;
        if (jv === "throw") return Promise.reject(new TypeError("Failed to fetch"));
        if (typeof jv === "number") return Promise.resolve({ ok: false, status: jv, json: function () { return Promise.resolve({ error: "nope" }); } });
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ data: jv === undefined ? null : JSON.parse(JSON.stringify(jv)) }); } });
      }
      if (url.indexOf("/api/portfolio") === 0) {
        var which = url.indexOf("/api/portfolio-holdings") === 0 ? "holdings" : "portfolio";
        pmCalls.push(url); pmOpts.push(opts);
        var a = typeof o.pm === "function" ? o.pm(which) : o.pm;
        if (a === "throw") return Promise.reject(new TypeError("Failed to fetch"));
        if (typeof a === "number") return Promise.resolve({ ok: false, status: a, json: function () { return Promise.resolve({}); } });
        var body = a ? (which === "holdings" ? { data: a.holdings } : a.portfolio) : (which === "holdings" ? { data: [] } : { data: null });
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(body); } });
      }
      calls.push(url);
      var m = /symbol=([^&]+)/.exec(url), tk = m ? decodeURIComponent(m[1]) : "";
      var b = (o.series || demo)(tk);
      if (b === undefined) return Promise.resolve({ ok: false, status: 502, json: function () { return Promise.resolve({ bars: [] }); } });
      return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ symbol: tk, bars: b, sourceType: o.cached ? "SERVER_CACHED_DATA" : "LIVE_MARKET_DATA", fetchedAt: o.fetchedAt || clock.now }); } });
    } };
  if (!o.noBigCache) ctx.BigCache = {
    get: function (k) { return Promise.resolve(Object.prototype.hasOwnProperty.call(big, k) ? JSON.parse(JSON.stringify(big[k])) : null); },
    set: function (k, v) { big[k] = JSON.parse(JSON.stringify(v)); return Promise.resolve(true); }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ["technical-indicators.js", "system-trading-engine.js"].concat(o.noCrypto ? [] : ["system-trading-crypto.js"]).concat(o.ledger ? ["system-trading-ledger.js"] : []).concat(["foreign-sleeve.js", "system-trading-pm.js", "system-trading-store.js"]).forEach(function (f) { vm.runInContext(read(f), ctx, { filename: f }); });
  // fire(type) → what each window listener of that type returned (the store's are promises)
  function fire(type) { return (listeners[type] || []).map(function (fn) { return fn({ type: type }); }); }
  return { ctx: ctx, S: ctx.SystemTradingStore, ST: ctx.SystemTrading, C: ctx.SystemTradingCrypto, store: store, big: big, events: events, calls: calls, jrCalls: jrCalls, pmCalls: pmCalls, pmOpts: pmOpts, fxCalls: fxCalls, fxOpts: fxOpts, clock: clock, fire: fire, listeners: listeners };
}
function alertsIn(e) { return JSON.parse(e.store.sdtAlerts_v1 || "null"); }

(async function () {
  var E = env(), S = E.S;
  console.log("== the module ==");
  t("window.SystemTradingStore · version sdts-4 (2026-12-26: Dip) · its keys", !!S && S.VERSION === "sdts-4" && S.KEYS.config === "sdtConfig_v2" && S.KEYS.remote === "sdtRemoteConfig_v1" && S.KEYS.alerts === "sdtAlerts_v1" && S.KEYS.scan === "sdt_scan_v1" && S.KEYS.pm === "sdt_pm_v1" && S.KEYS.fx === "sdtFx_v1" && S.MAX_TICKERS === 40);

  console.log("== the tickers watched ==");
  var C0 = S.cleanConfig(null);
  t("nothing stored → the 19 of Model 7C, in their order, each in its grade", JSON.stringify(C0.tickers) === JSON.stringify(ALL) && C0.gradeOf.SHOP === "A" && C0.gradeOf.AMD === "B" && C0.gradeOf.CBRS === "C", C0.tickers);
  t("S.DEFAULT_TICKERS is that list (a copy: changing a config never changes it)", (function () { var c = S.cleanConfig(null); c.tickers.push("X"); return JSON.stringify(S.DEFAULT_TICKERS) === JSON.stringify(ALL); })());
  var CS = S.cleanConfig({ tickers: [" crwd ", "META", "meta", "GOOGL", "GOOG", "BRK-B", "7203.T", "", 5, null, "TOOLONGTICKER1", "PLTR"], gradeOf: { CRWD: "B" } });
  t("stored tickers are read the way they are typed: trimmed, upper-cased, once each · GOOGL is GOOG · a symbol that is not a US ticker (7203.T, too long, not text) is dropped",
    JSON.stringify(CS.tickers) === JSON.stringify(["CRWD", "META", "GOOG", "BRK-B", "PLTR"]), CS.tickers);
  t("…an added ticker keeps the grade stored for it (CRWD → B) · one without a stored grade goes to the last grade (BRK-B → C)", CS.gradeOf.CRWD === "B" && CS.gradeOf["BRK-B"] === "C" && CS.gradeOf.META === "A", CS.gradeOf);
  t("an empty list, or not a list, is the 19 again", S.cleanConfig({ tickers: [] }).tickers.length === 19 && S.cleanConfig({ tickers: "META" }).tickers.length === 19 && S.cleanConfig({ tickers: ["???"] }).tickers.length === 19);
  var many = []; for (var i = 0; i < 45; i++) many.push("T" + i);
  t("at most 40 are kept (the first 40)", S.cleanConfig({ tickers: many }).tickers.length === 40 && S.cleanConfig({ tickers: many }).tickers[39] === "T39");
  t("holdings typed by hand follow the list: a ticker no longer watched is not held (and its weight goes)", (function () { var c = S.cleanConfig({ tickers: ["META", "PLTR"], holdings: ["META", "SHOP"], weights: { META: 12, SHOP: 5 } }); return JSON.stringify(c.holdings) === JSON.stringify(["META"]) && JSON.stringify(c.weights) === JSON.stringify({ META: 12 }); })());
  t("the engine's priority list follows them: grade by grade, in the list's order", JSON.stringify(S.watchlistOf(CS).map(function (w) { return w.ticker + ":" + w.grade; })) === JSON.stringify(["META:A", "PLTR:A", "CRWD:B", "GOOG:B", "BRK-B:C"]), S.watchlistOf(CS));
  S.saveConfig(CS);
  t("saveConfig keeps the tickers · loadConfig reads them back", JSON.stringify(JSON.parse(E.store.sdtConfig_v2).tickers) === JSON.stringify(CS.tickers) && JSON.stringify(S.loadConfig().tickers) === JSON.stringify(CS.tickers));

  console.log("== adding and removing a ticker ==");
  var T = S.TickerOps, c1 = S.cleanConfig(null);
  var r1 = T.add(c1, " crwd ", 1);
  t("add \" crwd \" to grade B (index 1) → CRWD, last in the list, grade B", r1.ok === true && r1.ticker === "CRWD" && c1.tickers[c1.tickers.length - 1] === "CRWD" && c1.gradeOf.CRWD === "B" && c1.tickers.length === 20, r1);
  t("…no grade given → the last grade", (function () { var c = S.cleanConfig(null), r = T.add(c, "NET"); return r.ok && c.gradeOf.NET === "C"; })());
  t("the same ticker twice → refused (why: already)", (function () { var r = T.add(c1, "crwd", 0); return r.ok === false && r.why === "already" && c1.tickers.length === 20; })());
  t("GOOGL when GOOG is watched → refused as the same stock", (function () { var r = T.add(c1, "GOOGL", 0); return r.ok === false && r.why === "already"; })());
  t("not a US ticker (\"7203.T\", \"\", \"12AB\", \"ABCDEFGHIJK\") → refused (why: format)", ["7203.T", "", "  ", "12AB", "ABCDEFGHIJK", null].every(function (x) { var r = T.add(c1, x, 0); return r.ok === false && r.why === "format"; }));
  t("SGOV → refused: it is the system's cash (why: cash)", (function () { var r = T.add(c1, "sgov", 0); return r.ok === false && r.why === "cash"; })());
  t("the 41st → refused (why: full)", (function () { var c = S.cleanConfig({ tickers: many.slice(0, 40) }), r = T.add(c, "ZZZ", 0); return r.ok === false && r.why === "full" && c.tickers.length === 40; })());
  t("a grade index that does not exist → the last grade", (function () { var c = S.cleanConfig(null), r = T.add(c, "NET", 9); return r.ok && c.gradeOf.NET === "C"; })());
  var c2 = S.cleanConfig({ source: "manual", holdings: ["META", "PLTR"], weights: { META: 12, PLTR: 9 } });
  t("remove META → gone from the list, its grade, the hand-typed holdings and its weight", T.remove(c2, "META") === true && c2.tickers.indexOf("META") < 0 && !("META" in c2.gradeOf) && JSON.stringify(c2.holdings) === JSON.stringify(["PLTR"]) && !("META" in c2.weights) && c2.weights.PLTR === 9, c2);
  t("…a ticker not in the list → false, nothing changes", T.remove(c2, "ZZZ") === false && c2.tickers.length === 18);
  t("the last one stays: removing it is refused", (function () { var c = S.cleanConfig({ tickers: ["META"] }); return T.remove(c, "META") === false && c.tickers.length === 1; })());
  t("a grade with no stock left may now be removed (GradeOps reads the list)", (function () { var c = S.cleanConfig(null); ["SPCX", "PLTR", "META", "SHOP"].forEach(function (tk) { T.remove(c, tk); }); return S.GradeOps.remove(c, 0) === true && c.grades[0].name === "B"; })());
  t("GradeOps.reset → Model 7C again: the 19 tickers, their grades, targets and bands · a hand-typed holding of a ticker added is dropped", (function () {
    var c = S.cleanConfig({ source: "manual", holdings: ["META"], weights: { META: 10 } }); T.add(c, "CRWD", 0); c.holdings.push("CRWD"); c.weights.CRWD = 4; T.remove(c, "PLTR");
    S.GradeOps.reset(c);
    return JSON.stringify(c.tickers) === JSON.stringify(ALL) && c.gradeOf.PLTR === "A" && !("CRWD" in c.gradeOf) && JSON.stringify(c.holdings) === JSON.stringify(["META"]) && !("CRWD" in c.weights) && c.grades.length === 3;
  })());

  console.log("== alerts: kept in this browser for the menu ==");
  var A1 = [{ ticker: "SHOP", kind: "BUY", grade: "A", since: FRI, last: FRI, bars: 1, expiresAt: Date.parse("2026-12-17T00:00:00Z"), unconfirmed: false },
    { ticker: "META", kind: "SELL", grade: "A", since: "2026-12-10", last: FRI, bars: 2, expiresAt: Date.parse("2026-12-16T00:00:00Z"), unconfirmed: false }];
  var Ea = env();
  t("writeAlerts keeps them and says so once (sdt-alerts-changed) → true", Ea.S.writeAlerts(A1) === true && alertsIn(Ea).items.length === 2 && Ea.events.filter(function (x) { return x === "sdt-alerts-changed"; }).length === 1, Ea.events);
  t("…the same list again changes nothing: no second event → false", Ea.S.writeAlerts(JSON.parse(JSON.stringify(A1))) === false && Ea.events.length === 1);
  t("readAlerts(now): the ones still running — on Saturday both, on Wednesday 16 Dec 00:00 UTC only SHOP, on Thursday none",
    Ea.S.readAlerts(Date.parse(SAT_ISO)).length === 2 && JSON.stringify(Ea.S.readAlerts(Date.parse("2026-12-16T00:00:00Z")).map(function (a) { return a.ticker; })) === JSON.stringify(["SHOP"]) && Ea.S.readAlerts(Date.parse("2026-12-17T00:00:00Z")).length === 0);
  t("an empty list replaces them (a later scan with nothing to do) and says so", Ea.S.writeAlerts([]) === true && alertsIn(Ea).items.length === 0 && Ea.events.length === 2);
  t("what is kept holds nothing of the user's money: tickers, kinds, grades, dates", (function () { Ea.S.writeAlerts(A1); var s = Ea.store.sdtAlerts_v1; return !/฿|capital|allocation|weight|value/i.test(s); })());
  var Eb = env({ noStorage: true });
  t("storage blocked → writeAlerts false, readAlerts [] — never a throw", Eb.S.writeAlerts(A1) === false && Eb.S.readAlerts(Date.now()).length === 0);
  var Ec = env({ local: { sdtAlerts_v1: "{nope" } });
  t("something unreadable stored → no alerts", Ec.S.readAlerts(Date.now()).length === 0 && env({ local: { sdtAlerts_v1: { items: [{ ticker: "X" }, null, 5] } } }).S.readAlerts(Date.now()).length === 0);

  console.log("== prices: one scan's worth ==");
  var Ef = env({ cached: false });
  var pending = Ef.S.fetchSeries(ALL);
  var inFlight = Ef.calls.length;
  var rec = await pending;
  t("19 requests + BTC-USD and ETH-USD last (21), 5 in flight at once · stocks /api/ohlc?symbol=…&days=760 (Dip 2026-12-26: a 1-year high needs 252 bars behind the newest) · the coins stay at 420",
    inFlight === 5 && Ef.calls.length === 21 && Ef.calls[0] === "/api/ohlc?symbol=SPCX&days=760" && Ef.calls[18] === "/api/ohlc?symbol=CBRS&days=760" && Ef.calls[19] === "/api/ohlc?symbol=BTC-USD&days=420" && Ef.calls[20] === "/api/ohlc?symbol=ETH-USD&days=420", [inFlight, Ef.calls[0], Ef.calls[18], Ef.calls.length]);
  t("the record: series cleaned on arrival · failed = CBRS · scanAt = when the server fetched · ok", rec.ok === true && JSON.stringify(rec.failed) === JSON.stringify(["CBRS"]) && rec.series.SHOP.length === 287 && rec.series.SHOP[286][0] === FRI && rec.scanAt === Date.parse(SAT_ISO) && rec.cached === false && rec.v === 1 && JSON.stringify(rec.tickers) === JSON.stringify(ALL), { failed: rec.failed, scanAt: rec.scanAt });
  t("…scannedAt = this computer's clock at the end", rec.scannedAt === Date.parse(SAT_ISO));
  var Eg = env({ series: function () { return undefined; } });
  t("no price at all → ok false (nothing to keep)", (await Eg.S.fetchSeries(["META", "PLTR"])).ok === false);
  var Eh = env({ cached: true });
  t("the server's backup copy → cached true", (await Eh.S.fetchSeries(["META"])).cached === true);

  console.log("== kept between visits: the scan and AI Portfolio Manager's last read ==");
  await Ef.S.saveScan(rec);
  t("saveScan → BigCache sdt_scan_v1 · loadScan gives it back", !!Ef.big.sdt_scan_v1 && (await Ef.S.loadScan()).series.SHOP.length === 287);
  var Ei = env({ big: { sdt_scan_v1: { v: 1, series: "nope", scanAt: 5 } } });
  t("a stored record of the wrong shape → null", (await Ei.S.loadScan()) === null && (await env({ big: { sdt_scan_v1: { v: 1, series: {}, scanAt: "x" } } }).S.loadScan()) === null);
  var Ej = env({ noBigCache: true });
  t("no BigCache on the page → saveScan false · loadScan null — never a throw", (await Ej.S.saveScan(rec)) === false && (await Ej.S.loadScan()) === null);

  var Ep = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC } });
  var got = await Ep.S.readPm();
  t("readPm: two GETs, no-store, nothing sent · the view of system-trading-pm.js · at = now (ms)", got.state === "ok" && Ep.pmCalls.length === 2 && Ep.pmOpts.every(function (op) { return op && op.cache === "no-store" && !op.method && !op.body; }) && got.view.base === "pm" && got.view.cashValue === 1000000 && got.at === Date.parse(SAT_ISO), got);
  t("…401 → state error, said in Thai", (await env({ pm: 401 }).S.readPm()).error === "ต้องใส่รหัสผ่านก่อน (HTTP 401)");
  t("…offline → \"เชื่อมต่อเซิร์ฟเวอร์ไม่ได้\" · a holdings answer that is not a list → \"รูปแบบคำตอบไม่ถูกต้อง\"", (await env({ pm: "throw" }).S.readPm()).error === "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" && (await env({ pm: function (w) { return w === "holdings" ? { holdings: "x", portfolio: {} } : { holdings: [], portfolio: { data: null } }; } }).S.readPm()).error === "รูปแบบคำตอบไม่ถูกต้อง");
  t("readPm: the answer also carries sleeve — system-trading-pm.js sharesOf of the same two answers (share counts for the real vs system card, 2026-12-19)", !!got.sleeve && Array.isArray(got.sleeve.holdings) && got.sleeve.cashThb === 1000000, got.sleeve);
  t("…an error answer has sleeve null", (await env({ pm: 401 }).S.readPm()).sleeve === null);
  await Ep.S.savePm(got);
  t("savePm → BigCache sdt_pm_v1 { view, at } · loadPm gives it back", !!Ep.big.sdt_pm_v1 && (await Ep.S.loadPm()).view.cashValue === 1000000 && (await Ep.S.loadPm()).at === got.at && !("state" in Ep.big.sdt_pm_v1) && !("sleeve" in Ep.big.sdt_pm_v1));
  t("…a stored read of the wrong shape → null", (await env({ big: { sdt_pm_v1: { view: { positions: "x" } } } }).S.loadPm()) === null);

  console.log("== USD/THB: once a day ==");
  var Ex = env({ fx: 35.5 });
  var fx1 = await Ex.S.loadFx();
  t("no rate kept → one GET to frankfurter (no-store) · kept in sdtFx_v1 with the UTC day", fx1 && fx1.thb === 35.5 && Ex.fxCalls.length === 1 && Ex.fxOpts[0].cache === "no-store" && JSON.parse(Ex.store.sdtFx_v1).day === "2026-12-12", fx1);
  t("…asked again the same day → no request, the kept rate", (await Ex.S.loadFx()).thb === 35.5 && Ex.fxCalls.length === 1);
  t("storedFx: whatever day's rate is kept (null when none)", Ex.S.storedFx().thb === 35.5 && env().S.storedFx() === null);
  t("offline → null, the kept rate is not touched", (await env({ fx: "throw", local: { sdtFx_v1: { day: "2026-12-01", thb: 33, date: "2026-12-01" } } }).S.loadFx()) === null);

  console.log("== what is held: AI Portfolio Manager's view or what was typed ==");
  var cPm = S.cleanConfig(null), cMan = S.cleanConfig({ source: "manual", holdings: ["PLTR"], weights: { PLTR: 11 } });
  var hv = S.heldOf(cPm, got);
  t("source pm + a view → its watchlist stocks and weights, the rest outside", hv.pm === true && JSON.stringify(hv.holdings) === JSON.stringify(["META"]) && Math.abs(hv.weights.META - 20) < 1e-9 && Math.abs(hv.outsidePct - 60) < 1e-9, hv);
  t("source pm, no view (or a failed read) → what was typed · source manual → what was typed", S.heldOf(cPm, null).pm === false && S.heldOf(cPm, { state: "error" }).pm === false && JSON.stringify(S.heldOf(cMan, got).holdings) === JSON.stringify(["PLTR"]) && S.heldOf(cMan, got).weights.PLTR === 11);

  console.log("== Load Latest Data from another page: the background scan ==");
  var Eq = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC } });
  var res = await Eq.S.backgroundScan();
  t("prices (19 + BTC + ETH), AI Portfolio Manager (2 GETs) and the rate (1) are fetched", Eq.calls.length === 21 && Eq.pmCalls.length === 2 && Eq.fxCalls.length === 1, [Eq.calls.length, Eq.pmCalls.length, Eq.fxCalls.length]);
  t("the scan and the read are kept for the next visit", !!Eq.big.sdt_scan_v1 && Eq.big.sdt_scan_v1.series.SHOP.length === 287 && !!Eq.big.sdt_pm_v1 && Eq.big.sdt_pm_v1.view.base === "pm");
  var al = alertsIn(Eq);
  t("the alerts are worked out the way the page does: META held in PM and under SMA 200 two days → SELL · SHOP meets all three on Friday → BUY",
    al && JSON.stringify(al.items.map(function (a) { return a.ticker + ":" + a.kind + ":" + a.bars; }).sort()) === JSON.stringify(["META:SELL:2", "SHOP:BUY:1"]) && Eq.events.indexOf("sdt-alerts-changed") >= 0, al);
  t("…and it hands back the scan's result", !!res && Array.isArray(res.rows) && res.rows.length === 19);
  t("a second call while one runs joins it (one scan)", (function () { var Ez = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC } }), p1 = Ez.S.backgroundScan(), p2 = Ez.S.backgroundScan(); return p1 === p2; })());
  var OLD = { v: 1, series: { META: DROP2().map(function (b) { return [b.date, b.close]; }) }, failed: [], cached: false, scanAt: Date.parse(SAT_ISO), scannedAt: Date.parse(SAT_ISO) - 864e5, tickers: ALL };
  var Er = env({ series: function () { return undefined; }, pm: { holdings: PM_ROWS, portfolio: PM_DOC }, big: { sdt_scan_v1: OLD } });
  await Er.S.backgroundScan();
  t("no price at all → the scan kept before stays (not replaced by an empty one) and the alerts come from it", Er.big.sdt_scan_v1.scannedAt === OLD.scannedAt && JSON.stringify(alertsIn(Er).items.map(function (a) { return a.ticker; })) === JSON.stringify(["META"]), alertsIn(Er));
  var Es = env({ pm: 500, big: { sdt_pm_v1: { view: got.view, at: got.at } } });
  await Es.S.backgroundScan();
  t("AI Portfolio Manager unreadable → its last good read is used (META still held → SELL) and kept as it was", JSON.stringify(alertsIn(Es).items.map(function (a) { return a.ticker; }).sort()) === JSON.stringify(["META", "SHOP"]) && Es.big.sdt_pm_v1.at === got.at, alertsIn(Es));
  var Et = env({ local: { sdtConfig_v2: { source: "manual", holdings: [], tickers: ["SHOP", "META"] } } });
  await Et.S.backgroundScan();
  // META not held, −57% from its 1-year high on Friday's close (DROP2): a grade-A dip, day 1 (the Dip rule, 2026-12-26)
  t("typed by hand → AI Portfolio Manager is not asked · only the tickers watched are fetched (2 + BTC + ETH) · META not held → its dip (DIP day 1)", Et.pmCalls.length === 0 && Et.calls.length === 4 && JSON.stringify(alertsIn(Et).items.map(function (a) { return a.ticker + ":" + a.kind; })) === JSON.stringify(["SHOP:BUY", "META:DIP"]), [Et.pmCalls.length, Et.calls, alertsIn(Et).items]);

  // ---- independent review, round six
  var PREV = { v: 1, items: [{ ticker: "META", kind: "SELL", grade: "A", since: "2026-12-10", last: "2026-12-11", bars: 2, expiresAt: Date.parse(SAT_ISO) + 3 * 864e5, unconfirmed: false }], from: 1 };
  var Ev = env({ noCrypto: true, pm: 503, local: { sdtAlerts_v1: PREV, sdtConfig_v2: { source: "pm", holdings: ["SHOP"], weights: {} } } });
  var rv = await Ev.S.backgroundScan();
  t("review: AI Portfolio Manager unreadable and no read kept → no alerts are worked out from the hand-typed holdings: the list kept stays, no event · the scan is still kept",
    rv === null && JSON.stringify(alertsIn(Ev).items.map(function (a) { return a.ticker; })) === JSON.stringify(["META"]) && Ev.events.indexOf("sdt-alerts-changed") < 0 && !!Ev.big.sdt_scan_v1 && Ev.calls.length === 19, [rv && rv.rows && rv.rows.length, alertsIn(Ev)]);
  var Ew = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC }, fx: "hang" });
  var rw = await Promise.race([Ew.S.backgroundScan(), new Promise(function (r) { setTimeout(function () { r("still waiting"); }, 1500); })]);
  t("review: the rate is asked for (kept for the page) but not waited on — the background scan uses none, and a slow rate must not hold it up",
    rw !== "still waiting" && !!rw && Ew.fxCalls.length === 1 && alertsIn(Ew).items.length === 2, rw === "still waiting" ? rw : alertsIn(Ew));

  console.log("== alerts written from the newest scan only (two tabs) ==");
  var Ea = env();
  t("writeAlerts(items, from) keeps the scan they came from", Ea.S.writeAlerts(PREV.items, 200) === true && alertsIn(Ea).from === 200 && alertsIn(Ea).items.length === 1);
  var evA = Ea.events.length;
  t("…a list from an OLDER scan (a tab left open since yesterday, redrawn) does not replace it — no event", Ea.S.writeAlerts([], 100) === false && alertsIn(Ea).items.length === 1 && alertsIn(Ea).from === 200 && Ea.events.length === evA);
  t("…the same scan may rewrite it (a stock tapped off) · a newer one may", Ea.S.writeAlerts([], 200) === true && alertsIn(Ea).items.length === 0 && Ea.S.writeAlerts(PREV.items, 300) === true && alertsIn(Ea).from === 300);
  t("…a list kept before this (no `from`) counts as the oldest · a write that names no scan counts as the oldest too",
    (function () { var Eb = env({ local: { sdtAlerts_v1: { v: 1, items: PREV.items } } }); return Eb.S.writeAlerts([], 5) === true && Eb.S.writeAlerts(PREV.items) === false && alertsIn(Eb).items.length === 0; })());
  t("the background scan writes with its own scan's time", alertsIn(Eq).from === Eq.big.sdt_scan_v1.scannedAt);

  console.log("== a scan asked for by Load Latest Data that did not finish (the page was left) ==");
  var DUE = Date.parse(SAT_ISO) - 60000;
  var Ed = env({ local: { sdtScanDue_v1: { at: DUE } } });
  t("scanDue(scannedAt): Load Latest Data was pressed after the scan kept → due · before it → not · nothing kept → due",
    Ed.S.scanDue(DUE - 1) === true && Ed.S.scanDue(DUE + 1) === false && Ed.S.scanDue(null) === true && Ed.S.KEYS.due === "sdtScanDue_v1");
  t("…no mark, or a broken one → never due · clearDue removes the mark", env().S.scanDue(null) === false && env({ local: { sdtScanDue_v1: "{oops" } }).S.scanDue(null) === false && (Ed.S.clearDue(), Ed.S.scanDue(null) === false && Ed.store.sdtScanDue_v1 == null));

  console.log("== AI Portfolio Manager's values moved after the scan (holding-revalue.js marks them to the new close) ==");
  var pmNow = { holdings: PM_ROWS, portfolio: PM_DOC };
  var Er2 = env({ pm: function () { return pmNow; } });
  await Er2.S.backgroundScan();
  var callsBefore = Er2.calls.length, pmBefore = Er2.pmCalls.length;
  pmNow = { holdings: [{ canonicalSymbol: "QQQM", isHolding: true, marketValue: 3000000, assetType: "etf" }], portfolio: PM_DOC };   // META sold since
  var fired = Er2.fire("holdings-revalued");
  await Promise.all(fired);
  t("holdings-revalued on another page → PM read again (2 GETs) and the alerts worked out again from the scan kept — no price fetched (META no longer held: its SELL is gone · a dip now, DIP day 1)",
    fired.length === 1 && Er2.pmCalls.length === pmBefore + 2 && Er2.calls.length === callsBefore && JSON.stringify(alertsIn(Er2).items.map(function (a) { return a.ticker + ":" + a.kind; })) === JSON.stringify(["SHOP:BUY", "META:DIP"]) &&
      Er2.big.sdt_pm_v1.view.positions.every(function (p) { return p.ticker !== "META"; }), [Er2.pmCalls.length - pmBefore, Er2.calls.length - callsBefore, alertsIn(Er2)]);
  var Er3 = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC } });
  Er3.S.setPageScan(function () { return Promise.resolve("page"); });
  await Promise.all(Er3.fire("holdings-revalued"));
  t("…with System Daily Trading open (it re-reads PM itself) the store does nothing · typed by hand → nothing either", Er3.pmCalls.length === 0 && Er3.calls.length === 0 &&
    await (async function () { var Em = env({ local: { sdtConfig_v2: { source: "manual" } } }); await Promise.all(Em.fire("holdings-revalued")); return Em.pmCalls.length === 0; })());
  var Er4 = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC } });
  await Promise.all(Er4.fire("holdings-revalued"));
  t("…nothing scanned yet → nothing to work out (PM not asked for nothing)", Er4.pmCalls.length === 0 && alertsIn(Er4) === null);

  console.log("== onDataLoaded: the page's own scan when it is open ==");
  var Eu = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC } }), hooked = 0;
  Eu.S.setPageScan(function () { hooked++; return Promise.resolve("page"); });
  var fromPage = await Eu.S.onDataLoaded();
  t("a page scan registered → it runs instead (nothing fetched here)", hooked === 1 && fromPage === "page" && Eu.calls.length === 0);
  Eu.S.setPageScan(null);
  await Eu.S.onDataLoaded();
  t("none registered → the background scan", Eu.calls.length === 21);

  // ---- 2026-12-18 · the user: "ให้เพิ่ม บันทึกว่าไม่ทำ ด้วย เผื่ออยากจะถือ หรือ อยากจะไม่ทำตามกฎ" — picked (ก): the card
  // steps aside and its alert on /home and the menu goes, until the signal changes. A skip is a Decision Journal entry
  // tagged source "sdt" with the signal it answers { kind, since, date, close }; every page reads the list kept here.
  console.log("== 2026-12-18: signals the user chose not to act on (บันทึกว่าไม่ทำ) ==");
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function skipE(id, tk, kind, since, extra) {
    var e = { id: id, createdAt: "2026-12-16T02:00:00.000Z", updatedAt: "2026-12-16T02:00:00.000Z", deletedAt: null, date: "2026-12-15", symbol: tk,
      action: { kind: kind === "BUY" ? "none" : "hold", plan: "อยากถือต่อ", tradeIds: [] }, source: "sdt", signal: { kind: kind, since: since, date: "2026-12-14", close: 100.5 } };
    Object.keys(extra || {}).forEach(function (k) { e[k] = extra[k]; });
    return e;
  }
  var K1 = skipE("e_sk1", "META", "SELL", "2026-12-10"), K2 = skipE("e_sk2", "shop", "BUY", "2026-12-11");
  var NOT = [
    { id: "e_plain", createdAt: "x", updatedAt: "x", date: "2026-12-15", symbol: "META", action: { kind: "hold" } },     // the user's own entry
    skipE("e_dead", "AMZN", "SELL", "2026-12-10", { deletedAt: "2026-12-17T00:00:00.000Z" }),                     // deleted
    skipE("e_hold", "AMZN", "HOLD", "2026-12-10"),                                                               // not a kind that asks for a trade
    skipE("e_nosince", "AMZN", "SELL", null),                                                                    // no first day: no run to match
    skipE("e_other", "AMZN", "SELL", "2026-12-10", { source: "home-action" }),                                   // another source
    skipE("e_badtk", "???", "SELL", "2026-12-10")                                                                // no ticker
  ];
  var Ek = env(), Sk = Ek.S;
  t("the module says its keys: the skips kept (sdtSkips_v1) and the waiting queue it reads (sdtJournalPendingEntries_v1)",
    Sk.KEYS.skips === "sdtSkips_v1" && Sk.KEYS.skipQueue === "sdtJournalPendingEntries_v1" && typeof Sk.skipsOf === "function" && typeof Sk.writeSkips === "function" && typeof Sk.readSkips === "function" && typeof Sk.refreshSkips === "function");
  var L1 = Sk.skipsOf([K1, K2].concat(NOT), []);
  t("skipsOf: live entries tagged sdt whose signal asks for a trade → { id, ticker, kind, since, date, close, at, why, pending } — anything else is not a skip (own entry · deleted · HOLD · no since · other source · bad ticker)",
    L1.length === 2 && same(L1[0], { id: "e_sk1", ticker: "META", kind: "SELL", since: "2026-12-10", date: "2026-12-14", close: 100.5, at: "2026-12-15", why: "อยากถือต่อ", pending: false }) &&
      L1[1].ticker === "SHOP" && L1[1].kind === "BUY", L1);
  var tombK1 = { id: "e_sk1", createdAt: K1.createdAt, updatedAt: "2026-12-17T03:00:00.000Z", deletedAt: "2026-12-17T03:00:00.000Z", date: K1.date, symbol: "META" };
  var K3 = skipE("e_sk3", "LLY", "REDUCE", "2026-12-16", { updatedAt: "2026-12-17T03:00:00.000Z" });
  var L2 = Sk.skipsOf([K1, K2], [tombK1, K3]);
  t("…the waiting queue lies over the server's entries (by id, the newer wins): an undo waiting takes META away · a skip waiting (LLY) is in, marked pending",
    L2.map(function (s) { return s.ticker + ":" + s.pending; }).join(",") === "SHOP:false,LLY:true", L2);
  t("…an older copy in the queue does not undo a newer one on the server", Sk.skipsOf([skipE("e_sk1", "META", "SELL", "2026-12-10", { updatedAt: "2026-12-18T00:00:00.000Z" })], [tombK1]).length === 1);
  var kept = Sk.skipsOf([K1, K2], []);
  t("…no journal read (entries null): what was kept stays, with the queue laid over it", same(Sk.skipsOf(null, [tombK1, K3], kept).map(function (s) { return s.ticker; }), ["SHOP", "LLY"]) &&
    same(Sk.skipsOf(null, [], kept), kept) && same(Sk.skipsOf(null, [], null), []));
  t("…input that is not a list → no skip, no throw", same(Sk.skipsOf("x", {}), []) && same(Sk.skipsOf([null, 3, "e", []], null), []));

  var ev0 = Ek.events.length;
  t("writeSkips of none when none was ever kept → nothing written, nothing said (a page opening with no skip tells the menu nothing)",
    Sk.writeSkips([]) === false && !("sdtSkips_v1" in Ek.store) && Ek.events.length === ev0);
  var w1 = Sk.writeSkips(L1);
  t("writeSkips → localStorage sdtSkips_v1 (tickers, kinds, dates, the reason — no money) · says so once (sdt-alerts-changed: the menu and /home redraw)",
    w1 === true && same(JSON.parse(Ek.store.sdtSkips_v1).items, L1) && Ek.events.length === ev0 + 1 && Ek.events[ev0] === "sdt-alerts-changed");
  t("…the same list again → nothing written, nothing said", Sk.writeSkips(L1) === false && Ek.events.length === ev0 + 1);
  t("readSkips → what was written · a broken store → none", same(Sk.readSkips(), L1) && (function () { Ek.store.sdtSkips_v1 = "{oops"; var r = Sk.readSkips(); Sk.writeSkips(L1); return same(r, []); })());

  // alerts: kept as found (an undo brings them back) — every reader leaves out the skipped ones
  var FAR = Date.parse("2026-12-20T00:00:00Z");
  function skAl(tk, kind, since, last) { return { ticker: tk, kind: kind, grade: "A", since: since, last: last || "2026-12-11", bars: 1, expiresAt: FAR, unconfirmed: false }; }
  Sk.writeAlerts([skAl("META", "SELL", "2026-12-10"), skAl("SHOP", "BUY", "2026-12-11"), skAl("AMZN", "SELL", "2026-12-10")], 5);
  t("the alert list is kept whole (META · SHOP · AMZN) …", JSON.parse(Ek.store.sdtAlerts_v1).items.length === 3);
  t("…readAlerts and alertsInfo (the page's banner, /home) leave out META SELL and SHOP BUY, which the user chose not to act on",
    same(Sk.readAlerts().map(function (a) { return a.ticker; }), ["AMZN"]) && same(Sk.alertsInfo().items.map(function (a) { return a.ticker; }), ["AMZN"]) && Sk.alertsInfo().scanned === true);
  Sk.writeAlerts([skAl("META", "SELL", "2026-12-16", "2026-12-17"), skAl("META", "REDUCE", "2026-12-10")], 6);
  t("…a new run of the same signal (begun after the bar the user saw) or another kind is a new signal: not left out", Sk.readAlerts().length === 2);

  // independent review C1 (2026-12-18): a run longer than the scan window's judged bars is cut at its first bar with SMA 200,
  // and that first day moves on with every scan (420 days ≈ 289 bars → ~90 judged). The skip still covers it: the run in
  // force now was already in force on the bar the user saw when skipping — a new run can only begin after that bar.
  var RUN = { id: "e_run", ticker: "META", kind: "SELL", since: "2026-08-07", date: "2026-12-14" };
  t("isSkipped: the same run seen through a later window (its first day moved 08-07 → 08-12, latest close 12-18) → still skipped (a row's date · an alert's last)",
    Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-08-12", date: "2026-12-18" }, [RUN]) === true &&
      Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-08-12", last: "2026-12-18" }, [RUN]) === true);
  t("…a run begun after the bar the user saw is a new signal → not skipped (its first day the day after · or later)",
    Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-12-15", date: "2026-12-18" }, [RUN]) === false &&
      Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-12-17", last: "2026-12-18" }, [RUN]) === false);
  t("…a run begun ON that bar (a skip of a brand-new signal) → the same run",
    Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-12-14", date: "2026-12-18" }, [{ id: "e_new", ticker: "META", kind: "SELL", since: "2026-12-14", date: "2026-12-14" }]) === true);
  t("…a scan that has not reached that bar (latest close 12-11 < 12-14) cannot tell the runs apart → only the same first day counts",
    Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-08-12", date: "2026-12-11" }, [RUN]) === false &&
      Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-08-07", date: "2026-12-11" }, [RUN]) === true &&
      Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-08-12" }, [RUN]) === false);
  t("…another kind or another stock → not skipped · a skip with no bar date → only the same first day",
    Sk.isSkipped({ ticker: "META", kind: "REDUCE", since: "2026-08-12", date: "2026-12-18" }, [RUN]) === false &&
      Sk.isSkipped({ ticker: "SHOP", kind: "SELL", since: "2026-08-12", date: "2026-12-18" }, [RUN]) === false &&
      Sk.isSkipped({ ticker: "META", kind: "SELL", since: "2026-08-12", date: "2026-12-18" }, [{ id: "e_nd", ticker: "META", kind: "SELL", since: "2026-08-07", date: null }]) === false);

  console.log("== /signals reads the skips from Decision Journal (GET only) ==");
  var Ej = env({ journal: { v: 1, updatedAt: "x", entries: [K1, K2], trades: [] } });
  var rs = await Ej.S.refreshSkips();
  t("refreshSkips → one GET of ?doc=journal, no-store, nothing written to the server · the skips kept", rs.state === "ok" && Ej.jrCalls.length === 1 && (!Ej.jrCalls[0].opts || !Ej.jrCalls[0].opts.method || Ej.jrCalls[0].opts.method === "GET") &&
    Ej.jrCalls[0].opts && Ej.jrCalls[0].opts.cache === "no-store" && same(Ej.S.readSkips().map(function (s) { return s.ticker; }), ["META", "SHOP"]), [rs, Ej.jrCalls]);
  var Eq = env({ journal: { v: 1, updatedAt: "x", entries: [K1], trades: [] }, local: { sdtJournalPendingEntries_v1: [K3] } });
  await Eq.S.refreshSkips();
  t("…a skip still waiting in this browser's queue is in too", same(Eq.S.readSkips().map(function (s) { return s.ticker; }), ["META", "LLY"]));
  var En = env({ journal: null, local: { sdtSkips_v1: { v: 1, items: L1 } } });
  await En.S.refreshSkips();
  t("…no journal on the server ({ data: null }) → no skip", same(En.S.readSkips(), []));
  var Ex = env({ journal: 401, local: { sdtSkips_v1: { v: 1, items: L1 } } });
  var rx = await Ex.S.refreshSkips();
  var Et = env({ journal: "throw", local: { sdtSkips_v1: { v: 1, items: L1 } } });
  var rt2 = await Et.S.refreshSkips();
  t("…401 or offline → the skips kept stay, and it says it could not read", rx.state === "error" && rt2.state === "error" && same(Ex.S.readSkips(), L1) && same(Et.S.readSkips(), L1), [rx, rt2]);
  var Eb = env({ journal: function () { return { v: 1, entries: "x" }; }, local: { sdtSkips_v1: { v: 1, items: L1 } } });
  t("…an answer that is not a journal → kept as they were", (await Eb.S.refreshSkips()).state === "error" && same(Eb.S.readSkips(), L1));

  // independent review I1 (2026-12-18): Decision Journal's page keeps the list too — a skip deleted there brings its alert back
  // on /home and the menu at once. keepSkipsOf(entries) = the journal's entries + this browser's waiting queue → the list kept.
  var Ed = env({ local: { sdtSkips_v1: { v: 1, items: L1 }, sdtJournalPendingEntries_v1: [K3] } });
  var tombOfK1 = { id: "e_sk1", createdAt: K1.createdAt, updatedAt: "2026-12-17T03:00:00.000Z", deletedAt: "2026-12-17T03:00:00.000Z", date: K1.date, symbol: "META", source: "sdt", signal: K1.signal };
  var kd = Ed.S.keepSkipsOf([tombOfK1, K2]);
  t("keepSkipsOf: META's skip deleted in the journal (a tombstone) → out of the list · SHOP stays · LLY still waiting in this browser's queue stays · says it changed",
    kd === true && same(Ed.S.readSkips().map(function (s) { return s.ticker + ":" + s.pending; }), ["SHOP:false", "LLY:true"]), Ed.S.readSkips());
  t("…not a list → nothing written (the list stays)", Ed.S.keepSkipsOf(null) === false && Ed.S.keepSkipsOf("x") === false && Ed.S.readSkips().length === 2);

  // ---- 2026-12-18 · the user: "ต้องการให้มีสัญญาณ model7C กับ BTCUSD กับ ETHUSD ด้วย" — picked: signal only (no money) ·
  // daily bars every day. The coins are a part of the scan of their own (never a row of the stock list), their alerts a
  // part of sdtAlerts_v1 of their own (cal "7d", cryptoFrom) — a writer that knows nothing of them keeps them.
  console.log("== 2026-12-18: BTC + ETH — signal only, a part of the scan of their own ==");
  var CSELL2 = function () { return dbars(chain(100, [[418, 1], [2, -150]]), FRI); };   // under SMA 200 on Thu + Fri → SELL, day 2
  function coins(btc, eth) { return function (tk) { return tk === "BTC-USD" ? btc : tk === "ETH-USD" ? eth : demo(tk); }; }
  var sat = Date.parse(SAT_ISO);
  var Cc = env(), Sc = Cc.S;
  t("cleanTickers: a coin stored in the stock list (an old config · the server's copy) is dropped — BTC-USD · btcusd · ETH · eth-usd",
    same(Sc.cleanConfig({ tickers: ["META", "BTC-USD", "btcusd", "ETH", "eth-usd", "PLTR"] }).tickers, ["META", "PLTR"]), Sc.cleanConfig({ tickers: ["META", "BTC-USD", "btcusd", "ETH", "eth-usd", "PLTR"] }).tickers);
  t("…a list of coins only → the 19", Sc.cleanConfig({ tickers: ["BTC-USD", "ETH-USD"] }).tickers.length === 19);
  t("TickerOps.add a coin → refused (why: crypto) — it has a card of its own", ["btc-usd", "ETH", "ethusd", " BTC "].every(function (x) { var c = Sc.cleanConfig(null), r = Sc.TickerOps.add(c, x, 0); return r.ok === false && r.why === "crypto" && c.tickers.length === 19; }));
  t("…without the crypto module on the page the coins are still turned away", (function () { var Sn = env({ noCrypto: true }).S, c = Sn.cleanConfig(null); return Sn.TickerOps.add(c, "BTC-USD", 0).why === "crypto" && same(Sn.cleanConfig({ tickers: ["META", "ETH-USD"] }).tickers, ["META"]); })());

  var Cf = env({ series: coins(CSELL2(), CDOWN()) });
  var rc = await Cf.S.fetchSeries(ALL);
  t("fetchSeries: the coins are a part of their own — not in the stocks' tickers · series · failed", same(rc.tickers, ALL) && !("BTC-USD" in rc.series) && !("ETH-USD" in rc.series) && same(rc.failed, ["CBRS"]), rc.failed);
  t("…rec.crypto = { v 1, series cleaned on arrival (Friday's bar final), ats (the server's fetch time), failed [], scannedAt }",
    !!rc.crypto && rc.crypto.v === 1 && rc.crypto.series["BTC-USD"].length === 420 && rc.crypto.series["BTC-USD"][419][0] === FRI && rc.crypto.ats["BTC-USD"] === sat && rc.crypto.ats["ETH-USD"] === sat && same(rc.crypto.failed, []) && rc.crypto.scannedAt === sat, rc.crypto && { failed: rc.crypto.failed, ats: rc.crypto.ats });
  var rg = await env({ series: coins(undefined, undefined) }).S.fetchSeries(["META"]);
  // final review I2: what is remembered is the attempt (tried), not only what came — a coin that keeps failing is not
  // asked for again on every visit
  t("coins that bring nothing, nothing kept → a part with no series, both failed, the attempt kept (tried) · no result to draw · the stocks' scan is not touched (ok)",
    rg.ok === true && !!rg.crypto && same(Object.keys(rg.crypto.series), []) && same(rg.crypto.failed, ["BTC-USD", "ETH-USD"]) && rg.crypto.tried["BTC-USD"] === sat && rg.crypto.tried["ETH-USD"] === sat &&
      rg.crypto.scannedAt === 0 && same(rg.failed, []) && env().S.cryptoResult(rg) === null && env().S.cryptoNeedsScan(rg, sat) === false, rg.crypto);
  var KEPT = { v: 1, series: { META: [["2026-12-10", 1]] }, failed: [], cached: false, scanAt: 1, scannedAt: 1, tickers: ["META"],
    crypto: { v: 1, series: { "BTC-USD": [["2026-12-09", 50000]], "ETH-USD": [["2026-12-09", 3000]] }, ats: { "BTC-USD": 111, "ETH-USD": 111 }, failed: [], scannedAt: 111 } };
  var rh = await env({ series: coins(undefined, CDOWN()), big: { sdt_scan_v1: KEPT } }).S.fetchSeries(["META"]);
  t("BTC brings nothing, ETH does → BTC keeps what was fetched before (and when) · ETH the new · failed [BTC-USD] · scannedAt now",
    rh.crypto.series["BTC-USD"][0][1] === 50000 && rh.crypto.ats["BTC-USD"] === 111 && rh.crypto.series["ETH-USD"].length === 420 && rh.crypto.ats["ETH-USD"] === sat && same(rh.crypto.failed, ["BTC-USD"]) && rh.crypto.scannedAt === sat, rh.crypto);
  var ri = await env({ series: coins(undefined, undefined), big: { sdt_scan_v1: KEPT } }).S.fetchSeries(["META"]);
  t("neither brings anything → the part kept stays as it was (its scannedAt: its alerts are no newer) · both named failed",
    ri.crypto.scannedAt === 111 && ri.crypto.series["BTC-USD"][0][1] === 50000 && same(ri.crypto.failed, ["BTC-USD", "ETH-USD"]), ri.crypto);
  t("…the server's backup copy for a coin → crypto.cached true", (await env({ cached: true }).S.fetchSeries(["META"])).crypto.cached === true);

  await Cf.S.saveScan(rc);
  var lc = await Cf.S.loadScan();
  t("saveScan / loadScan keep the coins' part", !!lc.crypto && lc.crypto.series["BTC-USD"].length === 420 && lc.crypto.scannedAt === rc.crypto.scannedAt && lc.crypto.ats["ETH-USD"] === sat && same(lc.crypto.failed, []));
  t("…a scan kept from before (no coins) → crypto null · a coins' part of the wrong shape → null, the stocks' part still read",
    (await env({ big: { sdt_scan_v1: OLD } }).S.loadScan()).crypto === null &&
      await (async function () { var r = await env({ big: { sdt_scan_v1: Object.assign({}, OLD, { crypto: { series: "x", scannedAt: 5 } }) } }).S.loadScan(); return r.crypto === null && !!r.series.META; })());

  t("cryptoNeedsScan: no scan · a scan with no coins' part → true", Sc.cryptoNeedsScan(null, sat) === true && Sc.cryptoNeedsScan(OLD, sat) === true);
  t("…both fetched by the server today → false (Saturday 05:00 · and 23:59 UTC)", Sc.cryptoNeedsScan(rc, sat) === false && Sc.cryptoNeedsScan(rc, Date.parse("2026-12-12T23:59:00Z")) === false);
  t("…Sunday 00:00 UTC (Saturday's close is final) → true — a 24-hour market has a close every day", Sc.cryptoNeedsScan(rc, Date.parse("2026-12-13T00:00:00Z")) === true);
  t("…while the stocks' needsScan stays false all weekend (no new stock close)", Sc.needsScan(rc, ALL, Date.parse("2026-12-13T05:00:00Z")) === false && Sc.needsScan(rc, ALL, Date.parse("2026-12-14T23:00:00Z")) === false);
  t("…one coin that failed today (its series from earlier · tried today) → false — asked again once the next close is final, not on every visit",
    rh.crypto.tried["BTC-USD"] === sat && Sc.cryptoNeedsScan(rh, sat) === false && Sc.cryptoNeedsScan(rh, Date.parse("2026-12-13T00:00:00Z")) === true, rh.crypto.tried);
  var rcb = await env({ cached: true, fetchedAt: "2026-12-11T09:00:00.000Z" }).S.fetchSeries(["META"]);
  t("…the server answering from its backup (yesterday's fetch time) → the coins' bars judged at that time · not asked again today",
    rcb.crypto.ats["BTC-USD"] === Date.parse("2026-12-11T09:00:00.000Z") && rcb.crypto.tried["BTC-USD"] === sat && Sc.cryptoNeedsScan(rcb, sat) === false, rcb.crypto.ats);
  t("…a part kept before the attempt was remembered (no tried) → judged by the server's fetch time, as before", Sc.cryptoNeedsScan(KEPT, sat) === true);

  // 2026-12-23 (the user: "กด load data แล้วข้อมูลยังเก่าอยู่" — review bug 1): one early attempt that came back without
  // the newest close left /signals (and so /home and the menu on a phone) on the day before until the next 00:00 UTC.
  // A coin whose kept series still lacks yesterday's close is asked again — 30 minutes after the last attempt, not on
  // every visit and not tomorrow.
  console.log("== 2026-12-23: the newest close still missing — asked again after 30 minutes, not tomorrow ==");
  var plus = function (min) { return sat + min * 60e3; };
  t("cryptoNeedsScan: BTC's kept series ends 9 Dec (no Friday close on Saturday), tried 05:00 → not asked again at 05:29",
    rh.crypto.tried["BTC-USD"] === sat && Sc.cryptoNeedsScan(rh, plus(29)) === false);
  t("…asked again at 05:31 (30 minutes on) — not left until Sunday 00:00 UTC", Sc.cryptoNeedsScan(rh, plus(31)) === true);
  t("…the server's backup (bars judged at Fri 09:00 → ends Thu) tried 05:00 → asked again at 05:31", Sc.cryptoNeedsScan(rcb, plus(31)) === true, rcb.crypto.series["BTC-USD"].slice(-1));
  t("…both coins have Friday's close → not asked again all Saturday (05:31 · 23:59)", Sc.cryptoNeedsScan(rc, plus(31)) === false && Sc.cryptoNeedsScan(rc, Date.parse("2026-12-12T23:59:00Z")) === false);
  t("…a coin with no series at all, tried 05:00 → asked again at 05:31 (not at 05:29)", Sc.cryptoNeedsScan(rg, plus(29)) === false && Sc.cryptoNeedsScan(rg, plus(31)) === true);

  // review bug 3: a second fetch that gets an OLDER answer (a CDN copy made before Friday's close, or another server's
  // backup) replaced the part kept — its alerts too, with a newer cryptoFrom
  console.log("== 2026-12-23: an older answer never replaces a newer kept part ==");
  var fresh1 = JSON.parse(JSON.stringify(await env({ series: coins(CSELL2(), CDOWN()) }).S.fetchSeries(ALL)));
  var Co = env({ series: coins(CSELL2(), CDOWN()), fetchedAt: "2026-12-11T23:55:00.000Z", big: { sdt_scan_v1: fresh1 }, now: "2026-12-12T05:10:00.000Z" });
  var older = await Co.S.fetchSeries(ALL);
  var lastOf = function (s) { return Array.isArray(s) && s.length ? s[s.length - 1][0] : null; };
  t("a copy made Fri 23:55 (Friday not final in it) fetched at 05:10 → BTC + ETH still end Fri 11 Dec, with their 05:00 fetch time",
    lastOf(older.crypto.series["BTC-USD"]) === FRI && lastOf(older.crypto.series["ETH-USD"]) === FRI && older.crypto.ats["BTC-USD"] === sat && older.crypto.ats["ETH-USD"] === sat,
    { btc: lastOf(older.crypto.series["BTC-USD"]), ats: older.crypto.ats });
  t("…scannedAt stays 05:00 (nothing newer came — its alerts are no newer) · nothing failed · the attempt remembered (tried 05:10)",
    older.crypto.scannedAt === sat && same(older.crypto.failed, []) && older.crypto.tried["BTC-USD"] === Date.parse("2026-12-12T05:10:00.000Z"), older.crypto);
  var Cl = env({ series: coins(CSELL2(), CDOWN()), big: { sdt_scan_v1: fresh1 }, now: "2026-12-12T05:20:00.000Z" });
  var later = await Cl.S.fetchSeries(ALL);
  t("…a newer answer with the same last day (fetched 05:20) does replace it · scannedAt 05:20",
    later.crypto.ats["BTC-USD"] === Date.parse("2026-12-12T05:20:00.000Z") && later.crypto.scannedAt === Date.parse("2026-12-12T05:20:00.000Z"), later.crypto.ats);

  // review bug 2: "ยังไม่มีราคาปิด X" was judged at the server's fetch time — a CDN copy made before 00:00 UTC and handed
  // out after showed no flag at all. The close that should be there is judged at when THIS computer asked (tried).
  console.log("== 2026-12-23: the close that should be there — judged at when this computer asked ==");
  var Cx = env({ series: coins(CSELL2(), CDOWN()), fetchedAt: "2026-12-11T23:55:00.000Z", now: "2026-12-12T00:05:00.000Z" });
  var cx = await Cx.S.fetchSeries(ALL);
  var cxr = Cx.S.cryptoResult(cx), cxBtc = cxr && cxr.rows.filter(function (r) { return r.ticker === "BTC-USD"; })[0];
  t("a copy made Fri 23:55 handed out Sat 00:05 → BTC ends Thu 10 Dec · expected Fri 11 Dec · flagged (stale)",
    !!cxBtc && cxBtc.date === "2026-12-10" && cxBtc.expected === FRI && cxBtc.stale === true, cxBtc && { date: cxBtc.date, expected: cxBtc.expected, stale: cxBtc.stale });

  // review bug 4: an alert whose `last` is not a date passed isAlert, and alertDayOf threw on it (a blank /home)
  var Cj4 = env({ local: { sdtAlerts_v1: { v: 1, from: sat, cryptoFrom: sat, items: [
    { ticker: "BTC-USD", kind: "SELL", label: "BTC", since: "2026-12-11", last: "22/12/2026", bars: 1, expiresAt: sat + 3 * 864e5, cal: "7d" },
    { ticker: "META", kind: "SELL", grade: "A", since: "2026-12-11", last: "2026-12-11", bars: 1, expiresAt: sat + 3 * 864e5, unconfirmed: false }] } } });
  var ra4 = (function () { try { return Cj4.S.readAlerts(); } catch (e) { return "threw " + e.message; } })();
  t("readAlerts: an alert whose last is not YYYY-MM-DD (\"22/12/2026\") is left out · the good one kept · no throw",
    Array.isArray(ra4) && ra4.length === 1 && ra4[0].ticker === "META", ra4);
  t("…no crypto module on the page → false (nothing it could fetch)", env({ noCrypto: true }).S.cryptoNeedsScan(null, sat) === false);

  var Cj = env({ series: coins(CSELL2(), CDOWN()), big: { sdt_scan_v1: OLD } });
  var cj = await Cj.S.fetchCrypto();
  t("fetchCrypto: the two coins only (2 requests) → the coins' part", Cj.calls.length === 2 && /symbol=BTC-USD&/.test(Cj.calls[0]) && /symbol=ETH-USD&/.test(Cj.calls[1]) && cj.series["BTC-USD"].length === 420 && cj.scannedAt === sat, Cj.calls);
  var kj = await Cj.S.keepCrypto(cj);
  t("keepCrypto: put on the scan kept (its stocks untouched) and saved", !!kj && kj.crypto.scannedAt === cj.scannedAt && Cj.big.sdt_scan_v1.crypto.scannedAt === cj.scannedAt && Cj.big.sdt_scan_v1.scannedAt === OLD.scannedAt && same(Cj.big.sdt_scan_v1.series, OLD.series));
  t("…no scan kept → nothing saved (null) · no part → null", (await env().S.keepCrypto(cj)) === null && (await Cj.S.keepCrypto(null)) === null);

  var cr = Cf.S.cryptoResult(rc);
  t("cryptoResult: the crypto module's scan of the part kept (BTC SELL day 2 · ETH SELL for months)", !!cr && cr.rows[0].ticker === "BTC-USD" && cr.rows[0].zone === "SELL" && cr.rows[0].day === 2 && cr.rows[1].zone === "SELL" && cr.rows[1].day > 3, cr && cr.rows.map(function (x) { return [x.ticker, x.zone, x.day]; }));
  t("…no part → null", Cf.S.cryptoResult(OLD) === null && Cf.S.cryptoResult(null) === null && env({ noCrypto: true }).S.cryptoResult(rc) === null);

  var Cw = env(), Sw = Cw.S;
  var BTCA = { ticker: "BTC-USD", kind: "SELL", label: "BTC", since: "2026-12-10", last: FRI, bars: 2, expiresAt: Date.parse("2026-12-14T00:00:00Z"), cal: "7d" };
  Sw.writeAlerts(PREV.items, 200);
  var ev1 = Cw.events.length;
  t("writeAlerts(null, 0, { items, from }) → the coins' part kept beside the stocks' (from stays 200 · cryptoFrom 300) · said once",
    Sw.writeAlerts(null, 0, { items: [BTCA], from: 300 }) === true && same(alertsIn(Cw).items.map(function (a) { return a.ticker; }), ["META", "BTC-USD"]) && alertsIn(Cw).from === 200 && alertsIn(Cw).cryptoFrom === 300 && Cw.events.length === ev1 + 1, alertsIn(Cw));
  t("…a coin's alert is kept as { ticker, kind, label, since, last, bars, expiresAt, cal } · a stock's keeps its 8 keys",
    same(Object.keys(alertsIn(Cw).items[1]).sort(), ["bars", "cal", "expiresAt", "kind", "label", "last", "since", "ticker"]) && same(Object.keys(alertsIn(Cw).items[0]), ["ticker", "kind", "grade", "since", "last", "bars", "expiresAt", "unconfirmed"]), alertsIn(Cw).items);
  t("a stocks' write that says nothing of the coins keeps them (the page's redraw · onRevalued · /home's background scan)",
    Sw.writeAlerts([], 250) === true && same(alertsIn(Cw).items.map(function (a) { return a.ticker; }), ["BTC-USD"]) && alertsIn(Cw).from === 250 && alertsIn(Cw).cryptoFrom === 300, alertsIn(Cw));
  t("…the coins' part from an OLDER scan does not replace it → false", Sw.writeAlerts(null, 0, { items: [], from: 299 }) === false && alertsIn(Cw).items.length === 1);
  t("…an older stocks' part with a newer coins' part: only the coins' part changes", Sw.writeAlerts(PREV.items, 100, { items: [], from: 400 }) === true && alertsIn(Cw).items.length === 0 && alertsIn(Cw).from === 250 && alertsIn(Cw).cryptoFrom === 400, alertsIn(Cw));
  t("…a crypto alert handed in as the stocks' part, and a stock alert as the coins', are each turned away", (function () { Sw.writeAlerts([BTCA], 500, { items: [PREV.items[0]], from: 500 }); return alertsIn(Cw).items.length === 0; })(), alertsIn(Cw));
  Sw.writeAlerts(PREV.items, 600, { items: [BTCA], from: 600 });
  t("readAlerts / alertsInfo count the coins with the stocks (the menu badge · /home · the banner)", Sw.readAlerts(sat).length === 2 && Sw.alertsInfo(sat).items.length === 2);
  t("…a coin's alert ends when its day 4 close is final (Mon 14 Dec 00:00 UTC) — on Sunday it is still there",
    Sw.readAlerts(Date.parse("2026-12-13T12:00:00Z")).some(function (a) { return a.ticker === "BTC-USD"; }) && !Sw.readAlerts(Date.parse("2026-12-14T00:00:00Z")).some(function (a) { return a.ticker === "BTC-USD"; }));
  Sw.writeSkips([{ id: "e_x", ticker: "BTC-USD", kind: "SELL", since: "2026-12-10", date: FRI }]);
  t("…a skip never covers a coin's alert (no บันทึกว่าไม่ทำ for the coins)", Sw.readAlerts(sat).some(function (a) { return a.ticker === "BTC-USD"; }) && Sw.alertsInfo(sat).items.length === 2 && Sw.isSkipped(BTCA, Sw.readSkips()) === false);
  // final review I1: /home says "no new signal" only for stocks that were judged — the coins' scan does not stand in for theirs
  var Ck = env({ local: { sdtAlerts_v1: { v: 1, items: [BTCA], from: 0, cryptoFrom: 700 } } });
  t("alertsInfo: only the coins scanned so far → scanned false (the stocks never were) · from 0 · cryptoFrom 700 · the coin's alert listed",
    Ck.S.alertsInfo(sat).scanned === false && Ck.S.alertsInfo(sat).from === 0 && Ck.S.alertsInfo(sat).cryptoFrom === 700 && Ck.S.alertsInfo(sat).items.length === 1, Ck.S.alertsInfo(sat));
  var Ck2 = env({ local: { sdtAlerts_v1: { v: 1, items: [], from: 200, cryptoFrom: 900 } } });
  t("…stocks judged at 200, coins at 900 → from = the stocks' 200 (how old the stocks' list is) · cryptoFrom 900", Ck2.S.alertsInfo(sat).scanned === true && Ck2.S.alertsInfo(sat).from === 200 && Ck2.S.alertsInfo(sat).cryptoFrom === 900, Ck2.S.alertsInfo(sat));

  var Cb = env({ series: coins(CSELL2(), CDOWN()), pm: { holdings: PM_ROWS, portfolio: PM_DOC } });
  await Cb.S.backgroundScan();
  var ab = alertsIn(Cb);
  t("backgroundScan: the coins' alerts are written with the stocks' (BTC SELL day 2 · cal 7d) · cryptoFrom = the part's scannedAt · the part is kept",
    same(ab.items.map(function (a) { return a.ticker + ":" + a.kind + ":" + a.bars + ":" + (a.cal || ""); }).sort(), ["BTC-USD:SELL:2:7d", "META:SELL:2:", "SHOP:BUY:1:"]) && !!Cb.big.sdt_scan_v1.crypto && ab.cryptoFrom === Cb.big.sdt_scan_v1.crypto.scannedAt, ab);
  var Cv = env({ series: coins(CSELL2(), CDOWN()), pm: 503, local: { sdtAlerts_v1: PREV, sdtConfig_v2: { source: "pm", holdings: ["SHOP"], weights: {} } } });
  await Cv.S.backgroundScan();
  t("…AI Portfolio Manager unreadable (no read kept): the stocks' list kept stays · the coins' alerts are written anyway (they need no holdings)",
    same(alertsIn(Cv).items.map(function (a) { return a.ticker; }), ["META", "BTC-USD"]) && alertsIn(Cv).from === 1, alertsIn(Cv));
  var Cx = env({ series: function (tk) { return tk === "BTC-USD" ? CSELL2() : tk === "ETH-USD" ? CDOWN() : undefined; }, pm: { holdings: PM_ROWS, portfolio: PM_DOC }, big: { sdt_scan_v1: OLD } });
  await Cx.S.backgroundScan();
  t("…no stock price at all but the coins came: the stocks' scan kept stays · the coins' part is put on it and kept · their alert written",
    Cx.big.sdt_scan_v1.scannedAt === OLD.scannedAt && !!Cx.big.sdt_scan_v1.crypto && Cx.big.sdt_scan_v1.crypto.series["BTC-USD"].length === 420 && alertsIn(Cx).items.some(function (a) { return a.ticker === "BTC-USD"; }), alertsIn(Cx));
  var pmC = { holdings: PM_ROWS, portfolio: PM_DOC };
  var Co = env({ series: coins(CSELL2(), CDOWN()), pm: function () { return pmC; } });
  await Co.S.backgroundScan();
  pmC = { holdings: [{ canonicalSymbol: "QQQM", isHolding: true, marketValue: 3000000, assetType: "etf" }], portfolio: PM_DOC };
  await Promise.all(Co.fire("holdings-revalued"));
  t("holdings-revalued (the stocks' alerts worked out again) leaves the coins' alerts as they were (META sold → its dip, DIP)", same(alertsIn(Co).items.map(function (a) { return a.ticker + ":" + a.kind; }), ["SHOP:BUY", "META:DIP", "BTC-USD:SELL"]), alertsIn(Co));

  // ---- Dip (2026-12-26 · docs/superpowers/specs/2026-12-26-model7c-dip-design.md). The user: "ขายออก 100% ของไม้ Dip
  // เมื่อเคย armed แล้วและราคากลับมา <= SMA 200" — the scan has to know which part of a holding is its dip tranche. The
  // tranches come from the fills in Decision Journal (SystemTradingLedger.dipsOf); whoever read the journal last keeps
  // them here (localStorage sdtDips_v1, like the skips) for every page's scan.
  console.log("== Dip: the tranches kept for every page's scan ==");
  var NOWD = Date.parse(SAT_ISO), EMPTYD = { open: {}, exits: {}, soldOut: {} };
  var Ed = env();
  t("KEYS.dips = sdtDips_v1", Ed.S.KEYS.dips === "sdtDips_v1");
  t("readDips: nothing kept → no tranche, no exit", same(Ed.S.readDips(), EMPTYD), Ed.S.readDips());
  var D1 = { open: { AMD: { shares: 100, since: "2026-11-02", costThb: 340000 } }, exits: { PLTR: "2026-10-01" }, soldOut: {} };
  t("keepDips keeps them → true · the same again → false (nothing written twice)",
    Ed.S.keepDips(D1) === true && Ed.S.keepDips(JSON.parse(JSON.stringify(D1))) === false && same(JSON.parse(Ed.store.sdtDips_v1), { v: 1, open: D1.open, exits: D1.exits, soldOut: {} }), Ed.store.sdtDips_v1);
  t("readDips reads them back", same(Ed.S.readDips(), D1), Ed.S.readDips());
  var Ej2 = env();
  t("keepDips: not an object (null, [], \"x\", 5) → false, nothing written", [null, [], "x", 5].every(function (x) { return Ej2.S.keepDips(x) === false; }) && !("sdtDips_v1" in Ej2.store));
  t("…none kept and none to keep → false, nothing written", Ej2.S.keepDips(EMPTYD) === false && !("sdtDips_v1" in Ej2.store));
  Ej2.S.keepDips({ open: { amd: { shares: 5, since: "2026-11-02", costThb: 1 }, X1: { shares: 0, since: "2026-11-02" }, X2: { shares: "5", since: "2026-11-02" }, X3: { shares: 5, since: "02/11/2026" }, X4: null,
    "7203.T": { shares: 5, since: "2026-11-02" }, X5: { shares: 5, since: "2026-11-02", costThb: "abc" }, X6: { shares: NaN, since: "2026-11-02" } }, exits: { PLTR: "2026-10-01", X7: "yesterday", X8: null } });
  var rj2 = Ej2.S.readDips();
  t("what is kept is cleaned: a ticker read as typed (amd → AMD) · shares a number above 0 · since a real date · a cost that is not a number → null · an exit that is not a date dropped",
    same(Object.keys(rj2.open).sort(), ["AMD", "X5"]) && rj2.open.AMD.shares === 5 && rj2.open.AMD.costThb === 1 && rj2.open.X5.costThb === null && same(rj2.exits, { PLTR: "2026-10-01" }), rj2);
  t("something unreadable kept → no tranche", same(env({ local: { sdtDips_v1: "{nope" } }).S.readDips(), EMPTYD) && same(env({ local: { sdtDips_v1: { v: 1, open: [1], exits: "x" } } }).S.readDips(), EMPTYD));
  t("storage blocked → keepDips false, readDips empty — never a throw", env({ noStorage: true }).S.keepDips(D1) === false && same(env({ noStorage: true }).S.readDips(), EMPTYD));

  var TRD = [{ id: "t1", source: "sdt", createdAt: "2026-11-02T10:00:00Z", date: "2026-11-02", symbol: "AMD", side: "buy", qty: 100, price: 100, thb: 340000, px: "signal",
    signal: { date: "2026-11-02", close: 100, action: "DIP", thb: 340000, shares: 100 } }];
  var El = env({ ledger: true });
  t("keepDipsOf(journal trades) = keepDips(SystemTradingLedger.dipsOf(trades)) → AMD's tranche from 2 Nov",
    El.S.keepDipsOf(TRD) === true && same(El.S.readDips().open.AMD, { shares: 100, since: "2026-11-02", costThb: 340000, held: 100 }), El.S.readDips());
  t("…not a list → false, nothing changes · no ledger on the page → false", El.S.keepDipsOf(null) === false && El.S.readDips().open.AMD.shares === 100 && env().S.keepDipsOf(TRD) === false);
  var Er3 = env({ ledger: true, journal: { entries: [], trades: TRD } });
  await Er3.S.refreshSkips();
  t("refreshSkips (/signals reads the journal) keeps the dip tranches too", !!Er3.S.readDips().open.AMD, Er3.store.sdtDips_v1);
  var Er4 = env({ ledger: true, journal: 503, local: { sdtDips_v1: { v: 1, open: D1.open, exits: D1.exits } } });
  await Er4.S.refreshSkips();
  t("…a read that fails keeps the tranches as they were", same(Er4.S.readDips(), D1), Er4.S.readDips());

  // dipsInput → the engine's { dips: { TICKER: { weight, since } }, dipExits } · weight in % of the portfolio, measured in money
  var SERD = { AMD: [{ date: "2026-12-10", close: 90 }, { date: FRI, close: 100 }] };
  var HD = { holdings: ["AMD"], weights: { AMD: 6 } };
  var KD = { open: { AMD: { shares: 100, since: "2026-11-02", costThb: 300000 } }, exits: { PLTR: "2026-10-01" } };
  function dipW(o) { var r = Ed.S.dipsInput(o); return r.dips.AMD ? r.dips.AMD.weight : null; }
  var di = Ed.S.dipsInput({ held: HD, kept: KD, series: SERD, now: NOWD, fx: 34, base: 1e7 });
  t("dipsInput: weight = dip shares × the latest close × USD/THB ÷ the base × 100 (100 × 100 × 34 ÷ 10,000,000 = 3.4%) · since as kept · the exits passed on",
    Math.abs(di.dips.AMD.weight - 3.4) < 1e-9 && di.dips.AMD.since === "2026-11-02" && same(di.dipExits, { PLTR: "2026-10-01" }), di);
  t("…never more than the stock weighs (AMD at 2% → 2)", dipW({ held: { holdings: ["AMD"], weights: { AMD: 2 } }, kept: KD, series: SERD, now: NOWD, fx: 34, base: 1e7 }) === 2);
  t("…no rate (null, undefined, 0, −1, NaN, \"34\") → the dip's baht cost ÷ the base (300,000 ÷ 10,000,000 = 3%)",
    [null, undefined, 0, -1, NaN, "34"].every(function (fx) { var w = dipW({ held: HD, kept: KD, series: SERD, now: NOWD, fx: fx, base: 1e7 }); return w != null && Math.abs(w - 3) < 1e-9; }));
  t("…no close for it → the cost too", Math.abs(dipW({ held: HD, kept: KD, series: {}, now: NOWD, fx: 34, base: 1e7 }) - 3) < 1e-9);
  t("…a bar not closed at `now` is not the close (Friday 15:00 UTC: Thursday's 90 → 3.06%)", Math.abs(dipW({ held: HD, kept: KD, series: SERD, now: Date.parse(FRI + "T15:00:00Z"), fx: 34, base: 1e7 }) - 3.06) < 1e-9);
  t("…no base to measure against (null, 0, −5, \"\", NaN) → the whole holding is its dip (AMD's 6%)",
    [null, 0, -5, "", NaN].every(function (b) { return dipW({ held: HD, kept: KD, series: SERD, now: NOWD, fx: 34, base: b }) === 6; }));
  t("…and no weight known for the stock either → 100 (the engine holds a tranche to what the stock weighs)", dipW({ held: { holdings: ["AMD"], weights: {} }, kept: KD, series: SERD, now: NOWD, fx: 34, base: null }) === 100);
  t("…no cost and no rate → the whole holding (never a weight of 0)", dipW({ held: HD, kept: { open: { AMD: { shares: 100, since: "2026-11-02", costThb: null } }, exits: {} }, series: SERD, now: NOWD, fx: null, base: 1e7 }) === 6);
  var dn = Ed.S.dipsInput({ held: { holdings: ["META"], weights: { META: 10 } }, kept: KD, series: SERD, now: NOWD, fx: 34, base: 1e7 });
  t("…a tranche on a stock not held is not passed (the engine counts one only on a stock held) · the exits still are", same(dn.dips, {}) && same(dn.dipExits, { PLTR: "2026-10-01" }), dn);
  Ed.S.keepDips(KD);
  t("…kept left out → what this browser kept (readDips)", Math.abs(dipW({ held: HD, series: SERD, now: NOWD, fx: 34, base: 1e7 }) - 3.4) < 1e-9);
  t("…nothing held / nothing given → empty, never a throw", same(Ed.S.dipsInput({ held: null, kept: null }), { dips: {}, dipExits: KD.exits, soldOut: {} }) && same(env().S.dipsInput(), { dips: {}, dipExits: {}, soldOut: {} }));
  // final review (C1): a tranche that tells its stock's shares (held) is measured as its share of the holding, in shares —
  // the same units as what the stock weighs, no price, no rate, no base: all of it = the stock's own weight exactly
  var KH = function (held) { return { open: { AMD: { shares: 100, since: "2026-11-02", costThb: 300000, held: held } }, exits: {} }; };
  t("C1: money first when it can measure (100 of 100 shares, the stock 6%, the money 3.4% → 3.4: the rest of the 6% is a main part bought outside these fills — the engine's slack takes the noise)",
    Math.abs(dipW({ held: HD, kept: KH(100), series: SERD, now: NOWD, fx: 34, base: 1e7 }) - 3.4) < 1e-9);
  t("C1: no rate or no close → its share of the shares held, before the cost: all (100 of 100) → the stock's own weight (6) · a third (100 of 300) → 2 · no base either → the same",
    dipW({ held: HD, kept: KH(100), series: SERD, now: NOWD, fx: null, base: 1e7 }) === 6 && dipW({ held: HD, kept: KH(100), series: {}, now: NOWD, fx: 34, base: 1e7 }) === 6 &&
    Math.abs(dipW({ held: HD, kept: KH(300), series: SERD, now: NOWD, fx: null, base: 1e7 }) - 2) < 1e-9 && dipW({ held: HD, kept: KH(100), series: {}, now: NOWD, fx: null, base: null }) === 6);
  t("C1: no weight known (none typed): all the shares → 100 even when money can measure (the engine only assumes a weight for it) · a part → the money measure (3.4) · a part, no rate → the cost (3)",
    dipW({ held: { holdings: ["AMD"], weights: {} }, kept: KH(100), series: SERD, now: NOWD, fx: 34, base: 1e7 }) === 100 &&
    Math.abs(dipW({ held: { holdings: ["AMD"], weights: {} }, kept: KH(300), series: SERD, now: NOWD, fx: 34, base: 1e7 }) - 3.4) < 1e-9 &&
    Math.abs(dipW({ held: { holdings: ["AMD"], weights: {} }, kept: KH(300), series: SERD, now: NOWD, fx: null, base: 1e7 }) - 3) < 1e-9);
  var Eh = env();
  Eh.S.keepDips({ open: { AMD: { shares: 5, since: "2026-11-02", held: 8 }, B1: { shares: 5, since: "2026-11-02", held: 0 }, B2: { shares: 5, since: "2026-11-02", held: "8" }, B3: { shares: 5, since: "2026-11-02", held: NaN } },
    exits: {}, soldOut: { amd: "2026-12-01", X9: "no", X8: 5 } });
  var rh = Eh.S.readDips();
  t("C1 / I2: kept held = a number above 0, else left out (the money measure) · soldOut cleaned like the exits (a ticker as typed, a real date)",
    rh.open.AMD.held === 8 && !("held" in rh.open.B1) && !("held" in rh.open.B2) && !("held" in rh.open.B3) && same(rh.soldOut, { AMD: "2026-12-01" }), rh);
  t("I2: dipsInput passes soldOut on (for every stock, held or not)", same(Ed.S.dipsInput({ held: HD, kept: { open: {}, exits: {}, soldOut: { META: "2026-12-01" } } }).soldOut, { META: "2026-12-01" }));

  // final review (I2): the scan every page runs is told when each holding was sold off — META not held, under the −35% line on
  // Friday: sold off on Friday → its dip day 1 as before · sold off after Friday's close → no dip yet (the run starts at the sale)
  var Eso = env({ local: { sdtConfig_v2: { source: "manual", holdings: [], tickers: ["SHOP", "META"] }, sdtDips_v1: { v: 1, open: {}, exits: {}, soldOut: { META: FRI } } } });
  await Eso.S.backgroundScan();
  var Eso2 = env({ local: { sdtConfig_v2: { source: "manual", holdings: [], tickers: ["SHOP", "META"] }, sdtDips_v1: { v: 1, open: {}, exits: {}, soldOut: { META: SAT_ISO.slice(0, 10) } } } });
  await Eso2.S.backgroundScan();
  t("I2: backgroundScan passes soldOut to the scan: sold off Friday → META:DIP · sold off Saturday (after the newest close) → no META alert",
    same(alertsIn(Eso).items.map(function (a) { return a.ticker + ":" + a.kind; }), ["SHOP:BUY", "META:DIP"]) && same(alertsIn(Eso2).items.map(function (a) { return a.ticker + ":" + a.kind; }), ["SHOP:BUY"]),
    [alertsIn(Eso).items, alertsIn(Eso2).items]);

  // the scan every page runs (backgroundScan · holdings-revalued) is told of them: META held in AI Portfolio Manager, under
  // SMA 200 on Thursday and Friday (DROP2) — the main rule says SELL day 2
  var DIPSM = function (since) { return { v: 1, open: { META: { shares: 1e9, since: since, costThb: 1e12 } }, exits: {} }; };
  function metaAlerts(e) { return alertsIn(e).items.filter(function (a) { return a.ticker === "META"; }).map(function (a) { return a.kind + ":" + a.bars; }); }
  var Eb0 = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC } });
  await Eb0.S.backgroundScan();
  t("no tranche kept → META SELL day 2 (as before)", same(metaAlerts(Eb0), ["SELL:2"]), metaAlerts(Eb0));
  var Eb1 = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC }, local: { sdtDips_v1: DIPSM("2026-12-01") } });
  await Eb1.S.backgroundScan();
  t("META's whole holding a dip bought 1 Dec, above SMA 200 since (armed), back under it Thursday → DIPSELL day 2 · no SELL", same(metaAlerts(Eb1), ["DIPSELL:2"]), metaAlerts(Eb1));
  var Eb2 = env({ pm: { holdings: PM_ROWS, portfolio: PM_DOC }, local: { sdtDips_v1: DIPSM("2026-12-10") } });
  await Eb2.S.backgroundScan();
  t("…a dip bought Thursday (never above SMA 200 since: not armed) → no alert for META at all (the main rule never sells a dip)", same(metaAlerts(Eb2), []), metaAlerts(Eb2));
  var pmD = { holdings: PM_ROWS, portfolio: PM_DOC };
  var Eb3 = env({ pm: function () { return pmD; }, local: { sdtDips_v1: DIPSM("2026-12-10") } });
  await Eb3.S.backgroundScan();
  await Promise.all(Eb3.fire("holdings-revalued"));
  t("…holdings-revalued (worked out again) is told of them too", same(metaAlerts(Eb3), []), metaAlerts(Eb3));

  console.log("== Dip: its alerts and skips ==");
  var ADP = [{ ticker: "DDOG", kind: "DIP", grade: "B", since: FRI, last: FRI, bars: 1, expiresAt: Date.parse("2026-12-17T00:00:00Z"), unconfirmed: false },
    { ticker: "AMD", kind: "DIPSELL", grade: "B", since: "2026-12-10", last: FRI, bars: 2, expiresAt: Date.parse("2026-12-16T00:00:00Z"), unconfirmed: true }];
  var Ea3 = env();
  t("a dip's alerts (DIP · DIPSELL) are kept and read like the others", Ea3.S.writeAlerts(ADP, 5) === true && same(Ea3.S.readAlerts(NOWD).map(function (a) { return a.ticker + ":" + a.kind + ":" + a.unconfirmed; }), ["DDOG:DIP:false", "AMD:DIPSELL:true"]), alertsIn(Ea3));
  t("…a skip covers a dip's alert the same way (the stock, the kind, the run) · a skip of its BUY does not",
    Ea3.S.isSkipped(ADP[0], [{ id: "s1", ticker: "DDOG", kind: "DIP", since: FRI }]) === true && Ea3.S.isSkipped(ADP[0], [{ id: "s1", ticker: "DDOG", kind: "BUY", since: FRI }]) === false);
  t("…a journal entry skipping a DIP is read as a skip", Ea3.S.skipsOf([{ id: "e1", source: "sdt", symbol: "DDOG", signal: { kind: "DIP", since: FRI } }]).length === 1 && Ea3.S.skipsOf([{ id: "e2", source: "sdt", symbol: "AMD", signal: { kind: "DIPSELL", since: FRI } }])[0].kind === "DIPSELL");

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  the test itself threw — " + (e && e.stack || e)); process.exit(1); });
