"use strict";
// ============================================================
// Load Latest Data — ดึงราคาหุ้นชุดไหน (2026-12-24)
//   node scripts/snapshot-universe-test.js
//
// ผู้ใช้: "เลิกดึงราคาหุ้นที่เคยเพิ่มใน Action Center ด้วย" แล้วเลือก "ดึงบริษัทใน Thesis แทน"
//   เพราะหน้า Thesis / PM อ่านราคา + สัญญาณเทคนิคของแต่ละบริษัทจาก snapshot นี้ — บริษัทที่ไม่ได้ถือเคยได้ราคา
//   จากรายชื่อที่เพิ่มใน Action Center (หน้าถูกตัดแล้ว) ซึ่งตอนนี้แก้ไม่ได้
// ชุดที่ดึง = รายชื่อตั้งต้น (window.AIBoomUniverseSeed ถ้าหน้าโหลด) + บริษัทใน Thesis + หุ้นที่ถือ + สัญลักษณ์บังคับ
//   · บริษัทใน Thesis: หน้าที่โหลด thesis-data.js แล้วใช้ window.ThesisData · หน้าอื่นอ่าน /thesis-data.js เป็นข้อความ
//     (cache: "no-cache") แล้ว JSON.parse — ไม่รันสคริปต์ · ทุกหน้าที่กด Load Latest Data จึงได้ชุดเดียวกัน
//   · อ่านไม่ได้ (404 / ข้อความเพี้ยน / fetch พัง) → ไม่ throw · ดึงชุดที่เหลือตามเดิม
//   · ไม่เรียก /api/ai-universe อีก (ลบ endpoint แล้ว)
// ตรวจทั้งสองตัว: data-snapshot.js (14 หน้า) และตัวสำรองใน app-navigation.js (หน้าที่ไม่โหลด data-snapshot.js)
// ============================================================
var fs = require("fs");
var path = require("path");
var vm = require("vm");

var ROOT = path.join(__dirname, "..");
var PUB = path.join(ROOT, "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); return; }
  fail++;
  console.log("  ✗ " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : ""));
}
function read(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }
function norm(s) { return String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }

var THESIS_TEXT = read("thesis-data.js");
var THESIS_LF = THESIS_TEXT.replace(/\r\n/g, "\n");
var THESIS_CRLF = THESIS_LF.replace(/\n/g, "\r\n");
var THESIS = require(path.join(PUB, "thesis-data.js"));
var THESIS_TICKERS = Object.keys(THESIS.companies).map(function (k) { return THESIS.companies[k].ticker || k; });

function mkStorage() {
  var m = {};
  var api = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function (k, v) { m[k] = String(v); },
    removeItem: function (k) { delete m[k]; },
    key: function (i) { var ks = Object.keys(m); return i < ks.length ? ks[i] : null; }
  };
  Object.defineProperty(api, "length", { get: function () { return Object.keys(m).length; } });
  return api;
}
function mkEvents() {
  var handlers = {};
  return {
    add: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    dispatch: function (ev) { (handlers[ev.type] || []).forEach(function (fn) { fn(ev); }); return true; }
  };
}
function CustomEventShim(type, init) { this.type = type; this.detail = init && init.detail; }
function fakeResponse(status, body) {
  var text = typeof body === "string" ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status: status, text: function () { return Promise.resolve(text); }, json: function () { return Promise.resolve(JSON.parse(text)); } };
}
function marketPayload(sym) {
  var closes = [], dates = [], volumes = [];
  for (var i = 0; i < 230; i++) { closes.push(100 + Math.sin(i / 9) * 5 + i * 0.05); volumes.push(1000 + i); dates.push(new Date(Date.UTC(2025, 9, 1) + i * 86400000).toISOString().slice(0, 10)); }
  return { symbol: sym, dates: dates, closes: closes, volumes: volumes, latestClose: closes[229], latestDate: dates[229], source: "fixture", sourceType: "LIVE_MARKET_DATA" };
}
// thesisMode: "lf" | "crlf" | "404" | "garbage" | "throw"
function mkFetch(thesisMode, log) {
  return function (url, init) {
    var u = String(url);
    log.push({ url: u, cache: init && init.cache });
    if (u.indexOf("/thesis-data.js") === 0) {
      if (thesisMode === "throw") return Promise.reject(new Error("offline"));
      if (thesisMode === "404") return Promise.resolve(fakeResponse(404, "not found"));
      if (thesisMode === "garbage") return Promise.resolve(fakeResponse(200, "(function(){ var ThesisData = {oops; })();"));
      return Promise.resolve(fakeResponse(200, thesisMode === "crlf" ? THESIS_CRLF : THESIS_LF));
    }
    if (/^\/api\/ai-universe/.test(u)) return Promise.resolve(fakeResponse(200, { data: { userAssets: [{ ticker: "ACUSER" }] } }));
    if (/^\/api\/portfolio-holdings/.test(u)) return Promise.resolve(fakeResponse(200, { data: [{ canonicalSymbol: "HOLDX", assetName: "Held X", assetType: "US_STOCK", providerSymbol: "HOLDX" }] }));
    if (/^\/api\/market-risk/.test(u)) return Promise.resolve(fakeResponse(200, { risk: { score: 40 } }));
    if (/^\/api\/portfolio(\?|$)/.test(u)) return Promise.resolve(fakeResponse(200, { data: null }));
    var m = /^\/api\/market-data\?symbol=([^&]+)/.exec(u);
    if (m) return Promise.resolve(fakeResponse(200, marketPayload(decodeURIComponent(m[1]))));
    return Promise.resolve(fakeResponse(404, { error: "no fixture " + u }));
  };
}
function baseWin(fetchFn) {
  var ev = mkEvents();
  var win = {
    console: { log: function () {}, warn: function () {}, error: function () {}, info: function () {} },
    setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, URL: URL, Intl: Intl,
    Response: typeof Response !== "undefined" ? Response : function () {}, CustomEvent: CustomEventShim,
    localStorage: mkStorage(), location: { origin: "http://localhost:4173", pathname: "/portfolio" },
    addEventListener: ev.add, dispatchEvent: ev.dispatch, fetch: fetchFn
  };
  win.window = win; win.self = win;
  return win;
}
function mkFakeEl(tag) {
  var el = {
    tagName: String(tag || "div").toUpperCase(), children: [], textContent: "", innerHTML: "", hidden: false, disabled: false, id: "",
    dataset: {}, style: {}, attributes: {}, title: "", className: "",
    classList: { _s: {}, add: function (c) { this._s[c] = 1; }, remove: function (c) { delete this._s[c]; }, toggle: function (c) { if (this._s[c]) { delete this._s[c]; return false; } this._s[c] = 1; return true; }, contains: function (c) { return !!this._s[c]; } },
    appendChild: function (c) { this.children.push(c); return c; },
    insertBefore: function (c) { this.children.push(c); return c; },
    prepend: function (c) { this.children.unshift(c); },
    append: function (c) { this.children.push(c); },
    setAttribute: function (k, v) { this.attributes[k] = String(v); },
    removeAttribute: function (k) { delete this.attributes[k]; },
    getAttribute: function (k) { return this.attributes[k] === undefined ? null : this.attributes[k]; },
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    addEventListener: function () {}, removeEventListener: function () {}, blur: function () {}, remove: function () {}
  };
  Object.defineProperty(el, "firstElementChild", { get: function () { return this.children[0] || null; } });
  return el;
}

// data-snapshot.js · win.ThesisData = thesisGlobal (ถ้าให้)
async function runSnapshot(thesisMode, thesisGlobal) {
  var log = [];
  var win = baseWin(mkFetch(thesisMode, log));
  if (thesisGlobal) win.ThesisData = thesisGlobal;
  var ctx = vm.createContext(win);
  vm.runInContext(read("big-cache.js"), ctx, { filename: "big-cache.js" });
  vm.runInContext(read("data-snapshot.js"), ctx, { filename: "data-snapshot.js" });
  var snap = null, err = null;
  try { snap = await win.PortfolioDataSnapshot.loadLatestData(); } catch (e) { err = e; }
  return { log: log, snap: snap, err: err };
}
// app-navigation.js ตัวสำรอง (หน้าไม่มี data-snapshot.js)
async function runNav(thesisMode, thesisGlobal) {
  var log = [];
  var win = baseWin(mkFetch(thesisMode, log));
  if (thesisGlobal) win.ThesisData = thesisGlobal;
  var byId = {};
  ["appDataLoadedAt", "appDataFreshness", "appDataCounts", "appRetryFailedButton", "appLoadDataButton"].forEach(function (id) { byId[id] = mkFakeEl(); byId[id].id = id; });
  win.document = {
    readyState: "complete",
    getElementById: function (id) { return byId[id] || null; },
    querySelector: function (sel) { var m = /^#([A-Za-z0-9_-]+)$/.exec(sel); return m ? (byId[m[1]] || null) : null; },
    querySelectorAll: function () { return []; },
    createElement: function (tag) { return mkFakeEl(tag); },
    head: mkFakeEl("head"), body: mkFakeEl("body"), documentElement: mkFakeEl("html"),
    addEventListener: function () {}
  };
  win.setTimeout = function () { return 0; };
  win.clearTimeout = function () {};
  var ctx = vm.createContext(win);
  vm.runInContext(read("big-cache.js"), ctx, { filename: "big-cache.js" });
  vm.runInContext(read("app-navigation.js"), ctx, { filename: "app-navigation.js" });
  var api = win.PortfolioDataSnapshot;
  var snap = null, err = null;
  try {
    if (!api || typeof api.loadLatestData !== "function") throw new Error("no fallback loadLatestData");
    snap = await api.loadLatestData();
  } catch (e) { err = e; }
  return { log: log, snap: snap, err: err };
}

function assetsOf(r) { return (r.snap && Array.isArray(r.snap.assets)) ? r.snap.assets : []; }
function hasTicker(r, tk) { return assetsOf(r).some(function (a) { return norm(a.ticker) === norm(tk) || norm(a.canonicalSymbol) === norm(tk); }); }
function missingThesis(r) { return THESIS_TICKERS.filter(function (tk) { return !hasTicker(r, tk); }); }
function calls(r, prefix) { return r.log.filter(function (c) { return c.url.indexOf(prefix) === 0; }); }

(async function () {
  t("fixture: thesis-data.js มีบริษัท ≥ 20 ตัว", THESIS_TICKERS.length >= 20, THESIS_TICKERS.length);

  var runners = [["data-snapshot.js", runSnapshot], ["app-navigation.js (ตัวสำรอง)", runNav]];
  for (var i = 0; i < runners.length; i++) {
    var label = runners[i][0], run = runners[i][1];
    console.log("== " + label + " ==");

    var a = await run("lf");
    t(label + ": โหลดสำเร็จ", !a.err && !!a.snap, a.err && String(a.err.stack || a.err));
    t(label + ": ดึงบริษัทใน Thesis ครบทุกตัว (" + THESIS_TICKERS.length + ")", missingThesis(a).length === 0, missingThesis(a));
    t(label + ": หุ้นที่ถือยังอยู่ (HOLDX) + สัญลักษณ์บังคับ (QQQM · ^VIX)", hasTicker(a, "HOLDX") && hasTicker(a, "QQQM") && hasTicker(a, "^VIX"));
    t(label + ": ไม่เรียก /api/ai-universe แล้ว · ไม่มีหุ้นจากรายชื่อ Action Center", calls(a, "/api/ai-universe").length === 0 && !hasTicker(a, "ACUSER"), calls(a, "/api/ai-universe"));
    var th = calls(a, "/thesis-data.js");
    t(label + ": อ่าน /thesis-data.js ครั้งเดียว แบบ cache: no-cache (ตรวจกับเซิร์ฟเวอร์ทุกครั้ง ไม่ใช้ของเก่าในเครื่อง)",
      th.length === 1 && th[0].cache === "no-cache", th);
    t(label + ": ไม่มีสัญลักษณ์ซ้ำ", (function () { var s = {}; return assetsOf(a).every(function (x) { var k = x.canonicalSymbol; if (s[k]) return false; s[k] = 1; return true; }); })());

    var c = await run("crlf");
    t(label + ": ไฟล์ปลายบรรทัด CRLF ก็อ่านได้ครบ", !c.err && missingThesis(c).length === 0, missingThesis(c));

    var g = await run("lf", { companies: { ZZZT: { ticker: "ZZZT", name: "Test Co" } } });
    t(label + ": หน้าที่มี window.ThesisData แล้ว → ใช้ตัวนั้น ไม่ดึงไฟล์ซ้ำ", !g.err && hasTicker(g, "ZZZT") && calls(g, "/thesis-data.js").length === 0 && !hasTicker(g, "ANET"),
      { zzzt: hasTicker(g, "ZZZT"), fetched: calls(g, "/thesis-data.js").length });

    var bad = [["404", "404"], ["garbage", "ข้อความเพี้ยน"], ["throw", "fetch พัง"]];
    for (var j = 0; j < bad.length; j++) {
      var b = await run(bad[j][0]);
      t(label + ": /thesis-data.js " + bad[j][1] + " → ไม่ throw · ยังดึงหุ้นที่ถือ + สัญลักษณ์บังคับ · ไม่มีบริษัทปลอม",
        !b.err && !!b.snap && hasTicker(b, "HOLDX") && hasTicker(b, "^VIX") && !hasTicker(b, "ANET"), b.err && String(b.err));
    }
    var e = await run("lf", { companies: null });
    t(label + ": window.ThesisData ที่ companies ไม่ใช่ object → อ่านไฟล์แทน", !e.err && missingThesis(e).length === 0, missingThesis(e));
  }

  console.log("== ซอร์ส + endpoint ==");
  var pubJs = fs.readdirSync(PUB).filter(function (f) { return /\.(js|html)$/.test(f); });
  var hits = pubJs.filter(function (f) { return read(f).indexOf("/api/ai-universe") >= 0; });
  t("public/ ไม่มีที่ไหนเรียก /api/ai-universe", hits.length === 0, hits);
  t("api/ai-universe.js ถูกลบ", !fs.existsSync(path.join(ROOT, "api", "ai-universe.js")));
  var srv = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  t("server.js ไม่มี route /api/ai-universe และไม่มี handleAiUniverse / LOCAL_AI_UNIVERSE_FILE",
    srv.indexOf("/api/ai-universe") < 0 && srv.indexOf("handleAiUniverse") < 0 && srv.indexOf("LOCAL_AI_UNIVERSE_FILE") < 0 && srv.indexOf("AI_UNIVERSE_STATE_ID") < 0);
  var tags = {};
  fs.readdirSync(PUB).filter(function (f) { return /\.html$/.test(f); }).forEach(function (f) {
    var m = /\/data-snapshot\.js\?v=([^"]+)"/.exec(read(f));
    if (m) tags[m[1]] = (tags[m[1]] || 0) + 1;
  });
  // 2026-12-25: backtest.html ถูกตัด → เหลือ 13 หน้า · 2027-01-01: chart.html (/chart · Price Chart) → 14 หน้า
  t("ทุกหน้าที่โหลด data-snapshot.js ใช้แท็กใหม่ 20261224-snapshot-18", JSON.stringify(tags) === JSON.stringify({ "20261224-snapshot-18": 14 }), tags);

  console.log("");
  console.log(pass + fail + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  ✗ crashed: " + (e && e.stack || e)); process.exit(1); });
