"use strict";
// ============================================================
// DECISION JOURNAL — เทสต์ชั้นแสดงผล (VM sandbox ไม่ต้องใช้เบราว์เซอร์)
//   node scripts/decision-journal-view-test.js
//
// harness แบบเดียวกับ scripts/thai-dr-monitor-view-test.js:
//   · โหลดสคริปต์ตามลำดับที่ public/decision-journal.html โหลดจริง (อ่านจาก HTML ไม่ hardcode)
//   · fakeNodes เข้าใจแค่ selector แบบ [data-attr] เปล่า ๆ → หน้าต้อง wire ผ่าน
//     root.querySelectorAll('[data-dj-*]') ทีละ attribute และอ่านค่าฟอร์มด้วย document.getElementById
//   · fetch ปลอมทั้งหมด — เทสต์นี้ห้ามออกเน็ตและห้ามแตะ .local-data ของ repo
//
// โครงไฟล์: แต่ละงานเพิ่ม section(...) ใหม่ "เหนือ" บรรทัด
//   "==== งานถัดไปต่อ section ใหม่เหนือบรรทัดนี้ ====" ห้ามเขียนทับ section เดิม
// ============================================================
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var E = require("../public/decision-journal-engine.js");   // ใช้ทำ fixture (ymdAdd) และอ่านค่าคงที่เพื่อเทียบ

var ROOT = path.join(__dirname, "..");
var PUB = path.join(ROOT, "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  console.error("  ✗ " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : ""));
}
function finish() {
  console.log("");
  console.log(pass + fail + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
}

// ---------- fixture: แท่งราคา (helper เดียวกับเทสต์เอนจิน) ----------
function rep(v, n) { var a = []; for (var i = 0; i < n; i++) a.push(v); return a; }
function isWeekend(ymd) { var dow = new Date(ymd + "T00:00:00Z").getUTCDay(); return dow === 0 || dow === 6; }
function mkBars(startYmd, closes, lows) {
  var out = [], d = startYmd;
  for (var i = 0; i < closes.length; i++) {
    while (isWeekend(d)) d = E.ymdAdd(d, 1);
    var low = (lows && lows[i] != null) ? lows[i] : closes[i];
    out.push({ date: d, open: closes[i], high: closes[i], low: low, close: closes[i], volume: 1000 });
    d = E.ymdAdd(d, 1);
  }
  return out;
}
// แท่งวันทำการ (จ–ศ) ที่ "จบ" ที่ endYmd — ใช้ทำชุด 260 แท่งที่จบ 2026-10-23 (ศุกร์)
function mkBarsEnding(endYmd, closes) {
  var dates = [], d = endYmd;
  while (dates.length < closes.length) { if (!isWeekend(d)) dates.unshift(d); d = E.ymdAdd(d, -1); }
  return mkBars(dates[0], closes);
}
var RISE8 = [101, 102, 103, 104, 105, 106, 107, 108];
var BARS = {
  NVDA: mkBarsEnding("2026-10-23", rep(100, 252).concat(RISE8)),
  "BTC-USD": mkBarsEnding("2026-10-23", rep(60000, 252).concat([60100, 60200, 60300, 60400, 60500, 60600, 60700, 60800])),
  "K-GTECHRMF": [],
  // Model 8 (2026-12-29): QQQ rising 300 days — above its SMA 150 on every cross, so a half lot passes the QQQ gate
  QQQ: mkBarsEnding("2026-10-23", (function () { var a = []; for (var i = 0; i < 300; i++) a.push(400 + i * 0.5); return a; })())
};

// ---------- fixture: เอกสารบันทึก (2 entries + 2 trades ตามแผน Task 8/10/12) ----------
// 2026-12-18: entry ปกติเป็นรูปของ Model 7C (judge7C แช่แข็ง) · rules แบบกฎ 3 ข้อเดิม (dj-rules-1) ใช้ legacyRules() เฉพาะเทสต์ตัดสินใหม่
function m7cRules(o) {
  return {
    model: "m7c", version: "m7c-1", reason: null, inList: true, grade: o.grade || null,
    asOfDate: o.asOfBar, close: o.close, sma200: o.close * 0.9, ema12: o.close * 0.98, ema26: o.close * 0.96, roc63: 5,
    bars: 500, aboveSma: true, emaUp: true, rocUp: true, state: "entry", partialBarDropped: false, staleSource: false
  };
}
function legacyRules(o) {
  return {
    version: "dj-rules-1", source: "yahoo:/api/ohlc", asOfBar: o.asOfBar, barsUsed: 500, partialBarDropped: false,
    close: o.close, ema12: null, ema26: null, sma200: null, high1y: null, high1yDate: null, high1yWindowBars: null,
    r1: { state: "bull", crossDir: null, crossBarsAgo: null, buy: true, sell: false },
    r2: { state: "above", consecutive: 30, crossDir: null, crossBarsAgo: null, breakConfirmed: false, reclaimHeld: false,
      touchBounce: { met: false, touchDate: null, touchLow: null, touchSma: null }, buy: false, sell: false },
    r3: { dd1yPct: -5, dipMet: false, conviction: !!o.conviction, buy: false }
  };
}
function mkEntry(o) {
  var action = { kind: o.action, plan: "", tradeIds: [] };
  if (o.legacy) action.conviction = !!o.conviction;
  return {
    id: o.id, createdAt: o.createdAt, updatedAt: o.createdAt, deletedAt: o.deletedAt || null,
    date: o.date, symbol: o.symbol, label: "",
    context: { event: o.event || "", feelings: o.feelings || [], note: "" },
    view: { direction: o.direction, horizonDays: o.horizonDays },
    action: action,
    rules: o.legacy ? legacyRules(o) : m7cRules(o),
    verdict: o.verdict,
    review: { reviewedAt: null, selfVerdict: null, lesson: "" }
  };
}
function mkTrade(o) {
  return {
    id: o.id, createdAt: o.createdAt, updatedAt: o.createdAt, deletedAt: null,
    date: o.date, symbol: o.symbol, side: o.side, qty: o.qty, price: o.price,
    currency: o.currency, fee: o.fee || 0, note: "", entryId: o.entryId || null
  };
}
function freshJournal() {
  return {
    v: 1, updatedAt: "2026-10-20T10:00:00.000Z",
    entries: [
      mkEntry({ id: "e_fix1", createdAt: "2026-09-01T03:00:00.000Z", date: "2026-09-01", symbol: "NVDA",
        event: "ข่าวร้าย ตลาดลง", feelings: ["fear"], direction: "down", horizonDays: 7, action: "sell",
        asOfBar: "2026-08-31", close: 100, grade: "C",
        verdict: { model: "m7c", compliance: "against", supports: [], opposes: ["uptrend"], rulesSay: "buy",
          why: "เหนือ SMA200 · EMA12 เหนือ EMA26 · ROC 63 วันเป็นบวก → ENTRY · ยังเป็นขาขึ้น" } }),
      // แช่แข็งไว้ตอนที่ PTT.BK ยังอยู่ในรายชื่อ (ผู้ใช้เพิ่ม/ลบหุ้นได้) — คำตัดสินที่ล็อกแล้วไม่เปลี่ยนตามรายชื่อวันนี้
      mkEntry({ id: "e_fix2", createdAt: "2026-10-20T10:00:00.000Z", date: "2026-10-20", symbol: "PTT.BK",
        event: "ย่อมาแรง", feelings: ["calm"], direction: "up", horizonDays: 90, action: "buy",
        asOfBar: "2026-10-17", close: 32, grade: "B",
        verdict: { model: "m7c", compliance: "per-rule", supports: ["sma", "ema", "roc"], opposes: [], rulesSay: "buy",
          why: "เหนือ SMA200 · EMA12 เหนือ EMA26 · ROC 63 วันเป็นบวก → ENTRY" } })
    ],
    trades: [
      mkTrade({ id: "t_fix1", createdAt: "2026-01-05T03:00:00.000Z", date: "2026-01-05", symbol: "NVDA", side: "buy", qty: 10, price: 100, currency: "USD" }),
      mkTrade({ id: "t_fix2", createdAt: "2026-03-01T03:00:00.000Z", date: "2026-03-01", symbol: "NVDA", side: "sell", qty: 4, price: 130, currency: "USD" })
    ]
  };
}
var JOURNAL = freshJournal();
// /api/portfolio-holdings คืน { data: [shapeRow(...)] } — ชื่อฟิลด์ตาม api/portfolio-holdings.js shapeRow
var HOLDINGS = [
  { canonicalSymbol: "NVDA", displaySymbol: "NVDA", isHolding: true, watchlistOnly: false },
  { canonicalSymbol: "PTT.BK", displaySymbol: "PTT", isHolding: true, watchlistOnly: false },
  { canonicalSymbol: "K-GTECHRMF", displaySymbol: "K-GTECHRMF", isHolding: true, watchlistOnly: false },
  // watchlist อย่างเดียว — สเปก §5.2 ใช้เฉพาะ isHolding จึงต้องไม่ขึ้นในรายการสัญลักษณ์
  { canonicalSymbol: "AMD", displaySymbol: "AMD", isHolding: false, watchlistOnly: true }
];

// ---------- sandbox ที่มี DOM พอให้หน้าเว็บทำงานจริง ----------
var els = {};
function mkEl(tag) {
  return {
    tagName: (tag || "div").toUpperCase(), innerHTML: "", value: "", checked: false, disabled: false,
    type: "", style: {}, attributes: {}, files: null, href: "", download: "",
    appendChild: function () {}, removeChild: function () {}, click: function () {},
    focus: function () {}, setSelectionRange: function () {},
    setAttribute: function (k, v) { this.attributes[k] = v; },
    getAttribute: function (k) { return this.attributes[k] === undefined ? null : this.attributes[k]; },
    removeAttribute: function (k) { delete this.attributes[k]; },
    addEventListener: function (ev, fn) {
      this._on = this._on || {};
      (this._on[ev] = this._on[ev] || []).push(fn);
    },
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    closest: function () { return null; },
    classList: { add: function () {}, remove: function () {}, contains: function () { return false; }, toggle: function () {} }
  };
}
// querySelectorAll ปลอม: คืน element หนึ่งตัวต่อค่าของ attribute ที่พบใน HTML ที่ render แล้ว
// เพื่อให้ handler ถูกผูกจริง แล้วเทสต์กดได้เหมือนผู้ใช้ (คืน [] เปล่า ๆ = เทสต์เขียวบนเส้นทางปลอม)
var handlers = {};
var nodes = {};
function html() { return (els.djRoot && els.djRoot.innerHTML) || ""; }
function collectAttr(attr) {
  var h = html();
  var re = new RegExp(attr + '="([^"]*)"', "g"), m, out = [], seen = {};
  while ((m = re.exec(h)) !== null) {
    if (seen[m[1]]) continue;
    seen[m[1]] = 1;
    out.push(m[1]);
  }
  return out;
}
function tagFor(attr, val) {
  var h = html();
  var i = h.indexOf(attr + '="' + val + '"');
  if (i < 0) return "DIV";
  var open = h.lastIndexOf("<", i);
  var m = /^<([a-zA-Z]+)/.exec(h.slice(open, i));
  return m ? m[1].toUpperCase() : "DIV";
}
function fakeNodes(sel) {
  var m = /^\[([a-z-]+)\]$/.exec(sel);
  if (!m) return [];
  var attr = m[1];
  return collectAttr(attr).map(function (val) {
    var tag = tagFor(attr, val);
    var el = mkEl(tag);
    el.attributes[attr] = val;
    el.addEventListener = function (ev, fn) { handlers[attr + "|" + val + "|" + ev] = fn; };
    nodes[attr + "|" + val] = el;
    return el;
  });
}
function nodeOf(attr, val) { return nodes[attr + "|" + val] || null; }
function clickAttr(attr, val) {
  var fn = handlers[attr + "|" + val + "|click"];
  if (!fn) return false;
  fn({ stopPropagation: function () {}, preventDefault: function () {}, target: nodeOf(attr, val) });
  return true;
}
function changeAttr(attr, val, value) {
  var el = nodeOf(attr, val);
  var fn = handlers[attr + "|" + val + "|change"];
  if (!el || !fn) return false;
  el.value = value;
  fn({ stopPropagation: function () {}, preventDefault: function () {}, target: el });
  return true;
}
function setVal(id, v) { doc.getElementById(id).value = v; }
function getVal(id) { return doc.getElementById(id).value; }

var docListeners = {};
var doc = {
  readyState: "complete", body: mkEl("body"), head: mkEl("head"),
  createElement: function (tag) { return mkEl(tag); },
  addEventListener: function (type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  removeEventListener: function () {},
  dispatchEvent: function (ev) {
    (docListeners[ev && ev.type] || []).slice().forEach(function (fn) { fn(ev); });
    return true;
  },
  getElementById: function (id) {
    if (!els[id]) {
      els[id] = mkEl(id === "djRoot" ? "main" : "input");
      els[id].id = id;
      els[id].querySelectorAll = function (sel) { return fakeNodes(sel); };
    }
    return els[id];
  },
  querySelector: function () { return null; },
  querySelectorAll: function (sel) { return fakeNodes(sel); }
};
function fireDoc(type, detail) { doc.dispatchEvent(new win.CustomEvent(type, { detail: detail || null })); }

var store = {};
var sessionStore = {};
var fetchCalls = [];
var puts = [];
var failGet = null;        // null · เลข HTTP status · "reject" (เน็ตหลุด)
var failPut = null;
var failHoldings = null;
var getDelays = [];        // หน่วงคำตอบ GET journal ทีละครั้ง (ms) — ใช้เทสต์คำตอบเก่ามาทีหลัง
var unrouted = [];
var privacyLocked = false;
// Model 7C (2026-12-18): the server copy of the Model 7C settings (GET /api/portfolio?doc=sdt) · null = none there
var SDT_COPY = null;
var failSdt = null;
var sdtGets = 0;
// BigCache (IndexedDB) stand-in — big-cache.js is skipped below; backups before the purge / re-judge land here
var bigStore = {};
var bigSets = [];
// purge / re-judge (2026-12-18): PUT updates the served journal when echoPut · journalGetBodies = queued answers for the next journal GETs
//   (null = the normal answer · { status, body } = that answer instead)
var echoPut = false;
var journalGetBodies = [];
function resp(status, body) {
  return Promise.resolve({
    ok: status >= 200 && status < 300, status: status,
    json: function () { return Promise.resolve(JSON.parse(JSON.stringify(body))); },
    text: function () { return Promise.resolve(JSON.stringify(body)); }
  });
}
function failResp(x) {
  if (x === "reject") return Promise.reject(new TypeError("Failed to fetch"));
  return resp(x, { error: "fixture HTTP " + x });
}
function lastPut() { return puts.length ? puts[puts.length - 1].data : null; }

var win = {
  document: doc,
  location: { search: "", pathname: "/decision-journal", origin: "http://localhost" },
  history: { pushState: function () {}, replaceState: function () {} },
  localStorage: {
    getItem: function (k) { return store[k] === undefined ? null : store[k]; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; },
    key: function (i) { var ks = Object.keys(store); return i >= 0 && i < ks.length ? ks[i] : null; },
    get length() { return Object.keys(store).length; }
  },
  sessionStorage: {
    getItem: function (k) { return sessionStore[k] === undefined ? null : sessionStore[k]; },
    setItem: function (k, v) { sessionStore[k] = String(v); },
    removeItem: function (k) { delete sessionStore[k]; }
  },
  addEventListener: function () {},
  CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
  PortfolioPrivacy: { isLocked: function () { return privacyLocked; } },
  BigCache: {
    get: function (k) { return Promise.resolve(Object.prototype.hasOwnProperty.call(bigStore, k) ? JSON.parse(JSON.stringify(bigStore[k])) : null); },
    set: function (k, v) { bigSets.push(k); bigStore[k] = JSON.parse(JSON.stringify(v)); return Promise.resolve(true); }
  },
  fetch: function (url, init) {
    var u = String(url);
    var method = String((init && init.method) || "GET").toUpperCase();
    fetchCalls.push({ url: u, method: method, body: init && init.body });
    if (/^\/api\/portfolio\?doc=sdt(&|$)/.test(u)) {
      sdtGets++;
      if (failSdt) return failResp(failSdt);
      return resp(200, { data: SDT_COPY == null ? null : JSON.parse(JSON.stringify(SDT_COPY)) });
    }
    if (/^\/api\/portfolio\?doc=journal(&|$)/.test(u)) {
      if (method === "PUT") {
        if (failPut) return failResp(failPut);
        puts.push(JSON.parse(init.body));
        if (echoPut) JOURNAL = JSON.parse(init.body).data;
        return resp(200, { ok: true });
      }
      if (journalGetBodies.length) {
        var queued = journalGetBodies.shift();
        if (queued) return resp(queued.status, queued.body);
      }
      if (failGet) return failResp(failGet);
      var body = { data: JOURNAL == null ? null : JSON.parse(JSON.stringify(JOURNAL)), mode: "supabase" };
      var delay = getDelays.length ? getDelays.shift() : 0;
      if (!delay) return resp(200, body);
      return new Promise(function (r) { setTimeout(r, delay); }).then(function () { return resp(200, body); });
    }
    if (/^\/api\/portfolio-holdings(\?|$)/.test(u)) {
      if (failHoldings) return failResp(failHoldings);
      return resp(200, { data: HOLDINGS, mode: "supabase" });
    }
    if (/^\/api\/ohlc\?/.test(u)) {
      var sym = decodeURIComponent((/[?&]symbol=([^&]+)/.exec(u) || [])[1] || "");
      return resp(200, { bars: BARS[sym] || [], sourceType: "LIVE" });
    }
    unrouted.push(u);
    return resp(404, { error: "not routed in test: " + u });
  },
  URL: { createObjectURL: function () { return "blob:x"; }, revokeObjectURL: function () {} },
  Blob: function () {},
  FileReader: function () {},
  console: console, Math: Math, JSON: JSON, Date: Date, Number: Number, String: String,
  Object: Object, Array: Array, Boolean: Boolean, encodeURIComponent: encodeURIComponent,
  decodeURIComponent: decodeURIComponent, isFinite: isFinite, isNaN: isNaN, parseInt: parseInt,
  parseFloat: parseFloat, Promise: Promise, RegExp: RegExp, Error: Error, TypeError: TypeError,
  setTimeout: setTimeout, clearTimeout: clearTimeout,
  Intl: typeof Intl !== "undefined" ? Intl : undefined
};
win.window = win; win.self = win;
// เวลาคงที่ของเทสต์ — หน้าอ่าน window.__DJ_NOW ก่อนนาฬิกาจริง
win.__DJ_NOW = "2026-10-25T12:00";
var ctx = vm.createContext(win);

// ---------- โหลดสคริปต์ชุดเดียวกับที่ HTML โหลดจริง ----------
// big-cache.js (2026-11-10) = โครงของเปลือก app-navigation (cache ของ engine ที่เปลือกฉีดเข้าหน้า) — หน้านี้ไม่ได้ใช้เอง
var SKIP = ["theme.js", "api-auth.js", "privacy.js", "big-cache.js", "app-navigation.js"];
var DJ_HTML_PATH = path.join(PUB, "decision-journal.html");
var DJ_HTML = null;
try { DJ_HTML = fs.readFileSync(DJ_HTML_PATH, "utf8"); }
catch (e) {
  t("อ่าน public/decision-journal.html ได้", false, e.message);
  finish();
}
var HTML_SCRIPTS = (function () {
  var out = [], re = /<script src="\/([A-Za-z0-9._-]+\.js)/g, m;
  while ((m = re.exec(DJ_HTML)) !== null) if (SKIP.indexOf(m[1]) < 0) out.push(m[1]);
  return out;
})();
var bootOk = true;
HTML_SCRIPTS.forEach(function (f) {
  try { vm.runInContext(fs.readFileSync(path.join(PUB, f), "utf8"), ctx, { filename: f }); }
  catch (e) { bootOk = false; console.error("   boot " + f + ": " + e.message); }
});
var P = win.DecisionJournalPage;

// ---------- helpers ----------
function flush() {
  return new Promise(function (r) { setTimeout(r, 30); })
    .then(function () { return new Promise(function (r) { setTimeout(r, 30); }); });
}
function countOf(re) { return (html().match(re) || []).length; }
// HTML ของ section เดียว (section ไม่ซ้อนกัน)
function sec(id) {
  var h = html();
  var i = h.indexOf('id="' + id + '"');
  if (i < 0) return "";
  var start = h.lastIndexOf("<section", i);
  var end = h.indexOf("</section>", i);
  return h.slice(start, end < 0 ? h.length : end + 10);
}
function tileValue(label) {
  // dj-8 (2026-11-22): ตัวเลขกล่องสรุปเป็น gc-num (การ์ดแก้ว) — ยังตรวจเฉพาะตัวเลขที่ไม่ลงสีเหมือนเดิม
  var re = new RegExp('<div class="dj-tile-n gc-num">([^<]*)</div><div class="dj-tile-l">' + label + "</div>");
  var m = re.exec(sec("djSummary"));
  return m ? m[1] : null;
}
// dj-3 (2026-10-26 ปรับหน้าตามภาพที่ผู้ใช้ส่งมา): กล่อง "บันทึก" · "ไม้จริง" · "รอทบทวน" รวมเป็นกล่องแรก "บันทึกทั้งหมด"
//   ตัวเลข = จำนวนบันทึก · บรรทัดเล็ก = "ไม้จริง N · รอทบทวน M" — เทสต์เดิมตรวจความหมายเดิม แค่อ่านจากที่ใหม่
function entriesN() { return tileValue("บันทึกทั้งหมด"); }
function entriesSub() {
  var m = /<div class="dj-tile-l">บันทึกทั้งหมด<\/div><div class="dj-tile-s">([^<]*)<\/div>/.exec(sec("djSummary"));
  return m ? m[1] : null;
}
function subCount(word) { var m = new RegExp(word + " ([0-9]+|—)").exec(entriesSub() || ""); return m ? m[1] : null; }
function tradesN() { return subCount("ไม้จริง"); }
function dueTileN() { return subCount("รอทบทวน"); }
function stripComments(s) { return s.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, ""); }
// กติกา ES5 ชุดเดียวกับเทสต์เอนจิน (scripts/decision-journal-test.js R2.7)
var ES5_RULES = [
  ["arrow", /=>/], ["const", /\bconst\s/], ["let", /\blet\s/], ["template literal", /`/], ["class", /\bclass\s/], ["optional chaining", /\?\./],
  ["Array includes/fill/find", /\.(includes|fill|find)\(/],
  ["ES2015+ library", /Object\.(assign|entries|values)|\.repeat\(|\.startsWith\(|\.endsWith\(|\.padStart\(|\.padEnd\(|\.findIndex\(|Number\.is(Finite|NaN|Integer)|Array\.from/]
];
function es5Problems(code) {
  var out = [];
  ES5_RULES.forEach(function (r) { var m = r[1].exec(code); if (m) out.push(r[0] + ": " + m[0]); });
  return out;
}
var ADVISORY_TH = /ควรซื้อ|ควรขาย|น่าซื้อ|น่าขาย|น่าเข้า|แนะนำซื้อ|จุดเข้า|ตัดขาดทุน/;
var ADVISORY_EN = /\b(Buy|Sell)\b/;
var LEAK = /(NaN|undefined|Infinity|\[object )/;
function readPub(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }

// ---------- ตัวเดิน section ----------
var SECTIONS = [];
function section(name, fn) { SECTIONS.push({ name: name, fn: fn }); }

// ============================================================
// Task 8 — โครงหน้า · HTML · CSS · เมนู · rewrite · privacy event · boot
// ============================================================
section("boot (Task 8)", function () {
  t("boots", bootOk);
  // dj-7 (2026-11-19): เอนจินของกล่อง Action (pure) โหลดก่อนหน้า — การ์ดสรุปผลใช้ summary() ตัวเดียวกับกล่องบนหน้าแรก
  // dj-11 (2026-12-18): Model 7C — เอนจิน + store ของ System Daily Trading โหลดก่อนเอนจินของ journal
  // 2026-12-29: Model 8 — model8-rules.js before the system-trading engine (it scans with it; the journal judges with it)
  t("scripts from HTML: technical-indicators → model8-rules → system-trading engine → store → journal engine → page (no home-action engine)",
    HTML_SCRIPTS.join() === "technical-indicators.js,model8-rules.js,system-trading-engine.js,system-trading-store.js,decision-journal-engine.js,decision-journal-page.js", HTML_SCRIPTS);
  t("globals", !!win.DecisionJournal && !!win.DecisionJournalPage && !!win.AITechnicalIndicators);
  t("page API: render / load / _nowBangkok are functions, _state is an object",
    !!P && typeof P.render === "function" && typeof P.load === "function" &&
    typeof P._nowBangkok === "function" && !!P._state && typeof P._state === "object");
  var S = P ? P._state : {};
  var keys = ["doc", "holdings", "symbols", "form", "preview", "outcomesById", "pricesBySymbol", "syncState", "syncNote", "draft", "filters", "locked", "loadError"];
  t("_state has every key the plan pins", keys.every(function (k) { return Object.prototype.hasOwnProperty.call(S, k); }),
    keys.filter(function (k) { return !Object.prototype.hasOwnProperty.call(S, k); }));
  t("_state types", Array.isArray(S.holdings) && Array.isArray(S.symbols) && !!S.form && typeof S.form === "object" &&
    S.preview === null && !!S.outcomesById && !!S.pricesBySymbol && !!S.filters && typeof S.locked === "boolean" && S.draft === null);
  return null;
});

section("load + skeleton (Task 8)", function () {
  return P.load(false).then(function () {
    var gets = fetchCalls.filter(function (c) { return /\/api\/portfolio\?doc=journal/.test(c.url) && c.method === "GET"; });
    t("GET journal doc on load", gets.length >= 1);
    // boot() เรียก load(false) ไปแล้ว — load(false) ซ้ำระหว่างรอต้องคืน promise เดิม ไม่ยิงซ้ำ
    t("load(false) while loading reuses the in-flight request (one GET)", gets.length === 1, gets.length);
    t("GET holdings on load", fetchCalls.some(function (c) { return /^\/api\/portfolio-holdings/.test(c.url) && c.method === "GET"; }));
    t("load never writes (no PUT)", fetchCalls.every(function (c) { return c.method !== "PUT"; }));
    t("no unrouted fetch", unrouted.length === 0, unrouted);

    // dj-3: จอกว้างสองคอลัมน์ — ฟอร์มบันทึกใหม่ซ้าย · บันทึกทั้งหมด + สถิติขวา → ใน DOM สถิติจึงมาก่อนไม้จริง
    // dj-7 เพิ่มการ์ดของกล่อง Action (djHaOut) · 2026-12-18 เอาออกพร้อมกล่อง → 7 section
    var order = ["djSummary", "djReview", "djNew", "djLog", "djStats", "djTrades", "djMethod"].map(function (id) { return html().indexOf('id="' + id + '"'); });
    t("sections in order: summary → review → new | log + stats → trades → method · no home-action card", order.every(function (p, i) { return p >= 0 && (i === 0 || p > order[i - 1]); }) && html().indexOf('id="djHaOut"') < 0, order);
    var heads = { djSummary: "ภาพรวม", djReview: "ถึงกำหนดทบทวน", djNew: "บันทึกใหม่", djLog: "บันทึกทั้งหมด", djTrades: "ไม้จริง", djStats: "สถิติ", djMethod: "วิธีคิด" };
    t("each section has its Thai heading", Object.keys(heads).every(function (id) {
      return new RegExp("<h2[^>]*>[^<]*" + heads[id]).test(sec(id));
    }), Object.keys(heads).filter(function (id) { return !new RegExp("<h2[^>]*>[^<]*" + heads[id]).test(sec(id)); }));
    t("sections are <section> elements with dj-block", countOf(/<section id="dj[A-Za-z]+" class="dj-block/g) === 7);
    // dj-3: หน้าวาดหัวของตัวเอง (ชื่อ · ค้นหา · ธีม · บันทึกใหม่) และเอา PAGE_META ออก → ไม่มีหัว shell ซ้ำ
    t("own page header before the summary: one h1, search box, jump to the form · no hero",
      countOf(/<header class="dj-head">/g) === 1 && countOf(/<h1[ >]/g) === 1 && /<h1 class="dj-head-t">Decision Journal<\/h1>/.test(html()) &&
      /<input id="djSearch"[^>]*data-dj-search="1"/.test(html()) && /data-dj-jump="new"/.test(html()) &&
      html().indexOf('<header class="dj-head">') < html().indexOf('id="djSummary"') &&
      html().indexOf("dj-hero") < 0 && html().indexOf("mc-page-hero") < 0);
    t("disclaimer present", html().indexOf("ไม่ใช่คำแนะนำการลงทุน") >= 0);
    t("no NaN/undefined", !LEAK.test(html()), (LEAK.exec(html()) || [])[0]);
    t("no advisory wording", !ADVISORY_TH.test(html()) && !ADVISORY_EN.test(html()));
    t("no money in title/aria-label", !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()));

    var S = P._state;
    t("after load: syncState idle, no loadError", S.syncState === "idle" && S.loadError === null, [S.syncState, S.loadError]);
    t("sync status says the page matches the server (not 'saved' — nothing was saved)",
      /ตรงกับเซิร์ฟเวอร์/.test(sec("djSummary")) && !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()));
    t("doc loaded from server", !!S.doc && S.doc.entries.length === 2 && S.doc.trades.length === 2);
    t("summary counts live entries and trades", entriesN() === "2" && tradesN() === "2", [entriesN(), entriesSub()]);
    t("holdings kept = isHolding rows only", S.holdings.length === 3 && S.holdings.every(function (h) { return h.isHolding; }));
    t("symbols = holdings ∪ entries ∪ trades, canonical, sorted, no watchlist-only",
      S.symbols.join() === "K-GTECHRMF,NVDA,PTT.BK", S.symbols);
    t("no holdings note when holdings loaded", !/รายการหุ้นในพอร์ตโหลดไม่สำเร็จ/.test(html()));
  });
});

section("load: failures are honest (Task 8)", function () {
  // holdings ล่ม = ไม่ร้ายแรง: สัญลักษณ์มาจากบันทึกเท่านั้น และบอกตรง ๆ
  failHoldings = 500;
  return P.load(true).then(function () {
    var S = P._state;
    t("holdings failure is non-fatal", S.syncState === "idle" && S.loadError === null && S.doc.entries.length === 2, [S.syncState, S.loadError]);
    t("holdings failure → symbols from entries/trades only", S.symbols.join() === "NVDA,PTT.BK", S.symbols);
    t("holdings failure is said plainly", /รายการหุ้นในพอร์ตโหลดไม่สำเร็จ/.test(sec("djSummary")));
    failHoldings = null;
    // GET journal ล่ม (HTTP 500) หลังเคยโหลดได้ → เก็บ doc เดิม บอกว่าล้มเหลว มีปุ่มลองใหม่
    failGet = 500;
    return P.load(true);
  }).then(function () {
    var S = P._state;
    t("GET 500 → syncState error with the HTTP status", S.syncState === "error" && /HTTP 500/.test(S.loadError || ""), [S.syncState, S.loadError]);
    t("GET 500 → visible failure text", /โหลดบันทึกจากเซิร์ฟเวอร์ไม่สำเร็จ/.test(sec("djSummary")) && /HTTP 500/.test(sec("djSummary")));
    t("GET 500 → previous doc kept (not replaced by an empty one)", !!S.doc && S.doc.entries.length === 2);
    t("GET 500 → never claims to match/saved", !/ตรงกับเซิร์ฟเวอร์|บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()));
    t("GET 500 → retry button rendered", /data-dj-reload="/.test(html()));
    t("still no PUT", fetchCalls.every(function (c) { return c.method !== "PUT"; }));
    failGet = null;
    var before = fetchCalls.length;
    var clicked = clickAttr("data-dj-reload", "1");
    t("retry button is wired", clicked);
    return flush().then(function () {
      t("retry → GET again and recovers", fetchCalls.length > before && P._state.syncState === "idle" && P._state.loadError === null, [P._state.syncState, P._state.loadError]);
      t("retry button gone after recovery", !/data-dj-reload="/.test(html()));
    });
  }).then(function () {
    // เปิดหน้าครั้งแรกแล้วเน็ตหลุด: ยังไม่รู้ข้อมูล → ตัวเลขเป็น — ไม่ใช่ 0
    P._state.doc = null;
    failGet = "reject";
    return P.load(true);
  }).then(function () {
    var S = P._state;
    t("network reject → error, readable reason", S.syncState === "error" && /เชื่อมต่อเซิร์ฟเวอร์ไม่ได้/.test(S.loadError || ""), S.loadError);
    t("unknown counts show — not 0", entriesN() === "—" && tradesN() === null && !/\d/.test(entriesSub() || ""), [entriesN(), entriesSub()]);
    failGet = 401;
    return P.load(true);
  }).then(function () {
    t("401 → asks to sign in", /เข้าสู่ระบบ/.test(P._state.loadError || ""), P._state.loadError);
    failGet = null;
    // เซิร์ฟเวอร์ยังไม่มีแถวนี้ (data: null) = เอกสารว่างจริง → นับ 0 ได้
    JOURNAL = null;
    return P.load(true);
  }).then(function () {
    var S = P._state;
    t("data null → empty doc, idle, counts 0", S.syncState === "idle" && S.doc && S.doc.entries.length === 0 && entriesN() === "0", [S.syncState, entriesN()]);
    t("empty doc still renders all sections without leaks", countOf(/<section id="dj/g) === 7 && !LEAK.test(html()));
    // เอกสารผิดรูปจากเซิร์ฟเวอร์ → ไม่เอามาแสดง บอกว่าผิดรูป
    JOURNAL = { v: 1, entries: "x", trades: [] };
    return P.load(true);
  }).then(function () {
    var S = P._state;
    t("malformed server doc → error 'ผิดรูป', not shown as data", S.syncState === "error" && /ผิดรูป/.test(S.loadError || "") && S.doc && S.doc.entries.length === 0, [S.syncState, S.loadError]);
    // เวอร์ชันเอกสารที่หน้านี้ไม่รู้จัก (v ≠ เอนจิน VERSION) — ห้ามเอามาแสดงเป็นของจริง (เซิร์ฟเวอร์ก็บังคับ v === 1)
    JOURNAL = freshJournal();
    JOURNAL.v = 2;
    return P.load(true);
  }).then(function () {
    var S = P._state;
    t("unknown doc version → error 'ผิดรูป', entries not shown", S.syncState === "error" && /ผิดรูป/.test(S.loadError || "") && S.doc.entries.length === 0, [S.syncState, S.loadError, S.doc.entries.length]);
    // tombstone ไม่นับในภาพรวม
    JOURNAL = freshJournal();
    JOURNAL.entries[0].deletedAt = "2026-10-21T00:00:00.000Z";
    JOURNAL.trades[1].deletedAt = "2026-10-21T00:00:00.000Z";
    return P.load(true);
  }).then(function () {
    t("tombstoned entries/trades are not counted", entriesN() === "1" && tradesN() === "1", [entriesN(), entriesSub()]);
    // คำตอบของรอบเก่าที่มาถึงทีหลังต้องไม่ทับรอบใหม่
    JOURNAL = freshJournal();
    JOURNAL.entries = JOURNAL.entries.slice(0, 1);   // รอบเก่า: 1 รายการ (ตอบช้า 80ms)
    getDelays = [80, 0];
    var older = P.load(true);
    JOURNAL = freshJournal();                         // รอบใหม่: 2 รายการ (ตอบทันที)
    var newer = P.load(true);
    return Promise.all([older, newer]);
  }).then(function () {
    t("a stale response that arrives late does not overwrite the newer load", P._state.doc.entries.length === 2 && P._state.syncState === "idle", P._state.doc.entries.length);
    getDelays = [];
    JOURNAL = freshJournal();
    return P.load(true);
  });
});

section("privacy event (Task 8)", function () {
  t("page listens for portfolio-privacy-changed on document", (docListeners["portfolio-privacy-changed"] || []).length >= 1);
  privacyLocked = true;
  fireDoc("portfolio-privacy-changed", { locked: true });
  t("event → re-render reads PortfolioPrivacy.isLocked() (locked)", P._state.locked === true);
  privacyLocked = false;
  fireDoc("portfolio-privacy-changed", { locked: false });
  t("event → re-render reads PortfolioPrivacy.isLocked() (unlocked)", P._state.locked === false);
  privacyLocked = true; P.render();
  t("render() itself refreshes _state.locked", P._state.locked === true);
  var saved = win.PortfolioPrivacy;
  win.PortfolioPrivacy = undefined;
  var threw = false;
  try { P.render(); } catch (e) { threw = true; }
  t("no PortfolioPrivacy → render does not throw, locked false", !threw && P._state.locked === false);
  win.PortfolioPrivacy = saved; privacyLocked = false; P.render();
  return null;
});

section("_nowBangkok (Task 8)", function () {
  t("uses window.__DJ_NOW when present", P._nowBangkok() === "2026-10-25T12:00");
  P._state.nowOverride = "2026-01-02T03:04";
  t("_state.nowOverride wins", P._nowBangkok() === "2026-01-02T03:04");
  P._state.nowOverride = null;
  var savedNow = win.__DJ_NOW;
  delete win.__DJ_NOW;
  function expectNear(s) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return false;
    var ms = Date.parse(s + ":00Z") - 7 * 3600000;   // เวลากรุงเทพ → UTC
    return Math.abs(ms - Date.now()) < 120000;
  }
  var real = P._nowBangkok();
  t("real clock via Intl: YYYY-MM-DDTHH:mm in Asia/Bangkok", expectNear(real), real);
  var savedIntl = win.Intl;
  win.Intl = undefined;
  var fb = P._nowBangkok();
  t("no Intl → UTC+7 fallback gives the same minute format", expectNear(fb), fb);
  win.Intl = { DateTimeFormat: function () { throw new Error("boom"); } };
  var fb2 = P._nowBangkok();
  t("Intl throws → fallback still works", expectNear(fb2), fb2);
  win.Intl = savedIntl;
  win.__DJ_NOW = savedNow;
  t("restored fixture clock", P._nowBangkok() === "2026-10-25T12:00");
  return null;
});

section("method copy reads engine constants (Task 8 · Model 7C 2026-12-18 · Model 8 2026-12-29)", function () {
  P.render();
  var D = win.DecisionJournal;
  var m = sec("djMethod");
  t("method explains Model 8: ENTRY · SELL · REDUCE 50% · HOLD from SMA225 · EMA12/EMA26 · ROC 63 วัน · ซื้อครึ่งไม้ / SELL · ครึ่งไม้",
    /Model 8/.test(m) && /ENTRY/.test(m) && /SELL/.test(m) && /REDUCE 50%/.test(m) && /HOLD/.test(m) &&
    /SMA225/.test(m) && /EMA12/.test(m) && /EMA26/.test(m) && /ROC 63 วัน/.test(m) && /ซื้อครึ่งไม้/.test(m) && /SELL · ครึ่งไม้/.test(m) && !/ขายครึ่งไม้/.test(m));
  t("method shows flat band ±FLAT_BAND_PCT% for both prediction and action result",
    m.indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0 && D.FLAT_BAND_PCT === 2 && /คาดถูก/.test(m) && /ผลของ/.test(m));
  t("method shows the minimum history Model8Rules.SMA_N แท่ง", m.indexOf(win.Model8Rules.SMA_N + " แท่ง") >= 0 && win.Model8Rules.SMA_N === 225);
  t("method has none of the cancelled three-rule copy", !/กฎ 1|กฎ 2|กฎ 3|ย่อ ≥|ศึกษามาดี|แตะเส้น|ยืนยัน ≥/.test(m));
  // 2026-12-30: System Daily Trading counts a US close from 05:00 Thai and a coin's from 07:00 — the same cutoffs as
  // this page (closedBarCutoff), so the line says so without typing an hour (it used to say 00:00 UTC)
  t("method says System Daily Trading counts US stocks and crypto at these same times (no 00:00 UTC any more)",
    /System Daily Trading นับแท่งหุ้นสหรัฐและคริปโตตามเวลาเดียวกันนี้/.test(m) && !/00:00 UTC/.test(m));
  t("method shows every horizon", D.HORIZONS.every(function (h) { return m.indexOf("+" + h) >= 0; }));
  t("method shows stale limit and min-n", m.indexOf(D.MAX_STALE_DAYS + " วัน") >= 0 && m.indexOf(String(D.MIN_STAT_N)) >= 0);
  t("method shows closed-bar hours derived from closedBarCutoff (TH 17:00 · US 05:00 · CRYPTO 07:00)",
    /17:00/.test(m) && /05:00/.test(m) && /07:00/.test(m));
  t("method has FIFO and split note", /FIFO/.test(m) && /แตกพาร์/.test(m));
  t("method has the disclaimer", /ไม่ใช่คำแนะนำการลงทุน/.test(m));

  // พิสูจน์ว่าไม่ได้พิมพ์ตัวเลขตาย: เปลี่ยนค่าคงที่ใน sandbox แล้วตัวเลขบนจอต้องเปลี่ยนตาม
  // Model 8 (2026-12-29): the minimum history is Model8Rules.SMA_N (the journal engine's MIN_SMA_BARS stays 7C's 200)
  var saved = { FLAT_BAND_PCT: D.FLAT_BAND_PCT,
    HORIZONS: D.HORIZONS, MAX_STALE_DAYS: D.MAX_STALE_DAYS, MIN_STAT_N: D.MIN_STAT_N, closedBarCutoff: D.closedBarCutoff };
  var savedSmaN = win.Model8Rules.SMA_N;
  win.Model8Rules.SMA_N = 150; D.FLAT_BAND_PCT = 4.5; D.HORIZONS = [5, 60];
  D.MAX_STALE_DAYS = 11; D.MIN_STAT_N = 9;
  D.closedBarCutoff = function (market, now) {
    var h = Number(String(now).slice(11, 13)), ymd = String(now).slice(0, 10);
    if (market === "TH" || market === "ASIA") return h >= 16 ? ymd : E.ymdAdd(ymd, -1);
    return saved.closedBarCutoff(market, now);
  };
  P.render();
  var m2 = sec("djMethod");
  t("mutated constants flow into the copy", m2.indexOf("150 แท่ง") >= 0 && m2.indexOf("±4.5%") >= 0 &&
    m2.indexOf("+5") >= 0 && m2.indexOf("+60") >= 0 && m2.indexOf("11 วัน") >= 0 && /16:00/.test(m2));
  t("old numbers gone after mutation", m2.indexOf("225 แท่ง") < 0 && m2.indexOf("±2%") < 0 &&
    m2.indexOf("+90") < 0 && !/17:00/.test(m2));
  Object.keys(saved).forEach(function (k) { D[k] = saved[k]; });
  win.Model8Rules.SMA_N = savedSmaN;
  P.render();
  t("constants restored", sec("djMethod").indexOf("±2%") >= 0 && sec("djMethod").indexOf("225 แท่ง") >= 0);

  var code = stripComments(readPub("decision-journal-page.js"));
  t("page source has no typed copies of the band/dip numbers",
    ["±3", "±2", "20%", "≥ 2 วัน", "17:00", "05:00", "07:00"].every(function (s) { return code.indexOf(s) < 0; }),
    ["±3", "±2", "20%", "≥ 2 วัน", "17:00", "05:00", "07:00"].filter(function (s) { return code.indexOf(s) >= 0; }));
  return null;
});

section("source hygiene (Task 8)", function () {
  var pageSrc = readPub("decision-journal-page.js");
  var engineSrc = readPub("decision-journal-engine.js");
  t("page is ES5", es5Problems(stripComments(pageSrc)).length === 0 && es5Problems(stripComments(engineSrc)).length === 0,
    es5Problems(stripComments(pageSrc)).concat(es5Problems(stripComments(engineSrc))));
  t("page source has no advisory wording", !ADVISORY_TH.test(pageSrc) && !ADVISORY_EN.test(stripComments(pageSrc)));
  // นาฬิกาจริงมีจุดเดียว (wallClock() ที่ _nowBangkok ใช้) — new Date(x) ที่มีอาร์กิวเมนต์คือการแปลงค่า ไม่ใช่อ่านนาฬิกา
  t("page source: wall clock read in one place only",
    (stripComments(pageSrc).match(/new Date\(\)|Date\.now\(/g) || []).length <= 1,
    stripComments(pageSrc).match(/new Date\(\)|Date\.now\(/g));
  return null;
});

section("files: HTML · CSS · nav · rewrite · privacy · versions (Task 8)", function () {
  var dj = DJ_HTML;
  var dr = readPub("thai-dr-monitor.html");
  function headRefs(src) {
    var head = src.slice(0, src.indexOf("</head>"));
    var re = /(?:src|href)="([^"]+)"/g, m, out = [];
    while ((m = re.exec(head)) !== null) out.push(m[1]);
    return out;
  }
  // dj-2 (2026-10-26): CSS แก้หน้ากว้างเกินจอมือถือ + ป้ายนำเข้าไฟล์ — bump เพื่อไม่ให้เบราว์เซอร์ใช้ไฟล์เก่าในแคช
  // dj-3 (2026-10-26): ปรับสีและเลย์เอาต์ตามภาพที่ผู้ใช้ส่งมา
  // dj-4 (2026-10-29): บันทึกทั้งหมดเป็นรายการแถวย่อ แตะแล้วกางรายละเอียด
  // dj-6 (2026-11-06): รู้จัก entry จากกล่อง Action บนหน้าแรก (ชิปที่มา · ไม่นับในสถิติ · คง haLaunchedAt)
  // dj-7 (2026-11-19): ช่อง "ทำอะไร" = สิ่งที่ทำจริง + การ์ดผลของการทำตามกฎ (โหลด home-action-engine.js เพิ่ม)
  // dj-8 (2026-11-22): journal โหลด glass-cards.css เหมือน thai-dr-monitor → เทียบหัวเข้มเต็มที่ (บังคับด้วยว่าต้องมีไฟล์นั้นในหัว)
  var djHasGlass = headRefs(dj).some(function (r) { return r.indexOf("/glass-cards.css") === 0; });
  // dj-11 (2026-12-18): Model 7C — CSS ของชิป/แถวสถานะใหม่
  var want = headRefs(dr).map(function (r) { return r.indexOf("/thai-dr-monitor.css") === 0 ? "/decision-journal.css?v=20261218-dj-11" : r; });
  t("head = thai-dr-monitor head with the page CSS swapped", djHasGlass && headRefs(dj).join("|") === want.join("|"), headRefs(dj));
  t("title", /<title>Decision Journal · AI Investment Mission Control<\/title>/.test(dj));
  t("nothing after privacy.js in head", /privacy\.js\?v=[^"]+"><\/script>\s*<\/head>/.test(dj));
  t("body root + loading text", dj.indexOf('<main id="djRoot" class="dj-page"><div class="dj-empty gc-card gc-neutral"><strong>กำลังโหลด Decision Journal…</strong></div></main>') >= 0);
  t("body scripts exact order and versions", (function () {
    var body = dj.slice(dj.indexOf("<body"));
    var re = /<script src="([^"]+)"/g, m, out = [];
    while ((m = re.exec(body)) !== null) out.push(m[1]);
    return out.join("|") === ["/technical-indicators.js?v=20260617-action-priority",
      "/model8-rules.js?v=20270102-r19-sdt-8",
      "/system-trading-engine.js?v=20270102-r19-sdt-8", "/system-trading-store.js?v=20270102-r19-sdt-8",
      "/decision-journal-engine.js?v=20261230-dj-16",
      "/decision-journal-page.js?v=20261230-dj-16", "/big-cache.js?v=20261110-bc-2",
      "/app-navigation.js?v=20270102-nav-59"].join("|");
  })(), dj.slice(dj.indexOf("<body")).match(/<script src="[^"]+"/g));
  t("lang th + viewport", /<html lang="th">/.test(dj) && /name="viewport"[^>]*width=device-width/.test(dj));

  var css = readPub("decision-journal.css");
  var cssCode = css.replace(/\/\*[\s\S]*?\*\//g, "");
  t("CSS uses --mc-* tokens", (cssCode.match(/var\(--mc-/g) || []).length >= 10);
  // dj-3: ชุดสีพาสเทลตามภาพที่ผู้ใช้ส่งมา ประกาศเป็นตัวแปร --dj-* ในบล็อกที่มีแต่ตัวแปร (ธีมมืดเป็นค่าเริ่มต้น + ธีมสว่าง)
  //   นอกบล็อกตัวแปรห้ามมีค่าสีตรง ๆ (hex / rgb / hsl …) — ทุกที่อ้าง var() เหมือนเดิม
  var tokenRules = [];
  var restCss = cssCode.replace(/([^{}]+)\{([^{}]*)\}/g, function (all, selector, body) {
    var decls = body.split(";").map(function (d) { return d.trim(); }).filter(Boolean);
    if (decls.length && decls.every(function (d) { return d.indexOf("--dj-") === 0; })) {
      tokenRules.push({ sel: selector.trim(), decls: decls });
      return "";
    }
    return all;
  });
  var COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|oklch|oklab|lab|lch)\(/;
  // dj-8 (2026-11-22 · การ์ดแก้ว): เจตนาเดิมคงไว้ — ไม่มีค่าสีกระจัดกระจายในไฟล์ของหน้า · สีบนแก้วของหน้าก็เป็น token (บล็อก .dj-page .gc-card)
  //   ส่วนสี/ไล่สีของตัวการ์ดมาจาก glass-cards.css (ไม่ใช่ไฟล์นี้)
  t("CSS: colour literals only inside --dj-* token blocks (on-glass values too)", tokenRules.length >= 3 && !COLOR_LITERAL.test(restCss) &&
    tokenRules.some(function (r) { return r.sel === ".dj-page .gc-card"; }), (COLOR_LITERAL.exec(restCss) || [])[0]);
  function tokenNames(selRe) {
    var out = {};
    tokenRules.forEach(function (r) { if (selRe.test(r.sel)) r.decls.forEach(function (d) { out[d.split(":")[0].trim()] = 1; }); });
    return Object.keys(out);
  }
  var darkTok = tokenNames(/^\.dj-page$/).filter(function (k) { return k !== "--dj-h" && k !== "--dj-i"; });
  var lightTok = tokenNames(/^html\[data-theme="light"\] \.dj-page$/);
  var missingLight = darkTok.filter(function (k) { return lightTok.indexOf(k) < 0; });
  t("CSS: the light theme redefines every colour token of the dark default", darkTok.length >= 30 && missingLight.length === 0, missingLight);
  // dj-8: ไฟล์ของหน้ายังไม่มี gradient ของตัวเอง — ไล่สีของการ์ดแก้วมาจาก glass-cards.css ที่โหลดก่อนไฟล์นี้
  t("CSS has no decorative gradients of its own (glass washes come from glass-cards.css, loaded first)", !/gradient\(/.test(cssCode) &&
    dj.indexOf("/glass-cards.css?v=") >= 0 && dj.indexOf("/glass-cards.css?v=") < dj.indexOf("/decision-journal.css?v="));
  t("CSS sets no new font family", !/font-family:\s*(?!inherit|var\(--mc-font\))/.test(cssCode));
  // ตัวขยายสถานะ is-* ใช้ได้เมื่อเกาะกับคลาส dj- (แบบ .aa-status.is-ahead ของโปรเจกต์) — ห้ามยืนเดี่ยว
  // dj-8 (2026-11-22): อ้างคลาสกลางของการ์ดแก้ว (gc-*) ได้ เฉพาะชื่อที่มีจริงใน glass-cards.css (ปรับแก้วบนหน้านี้) — คลาสของหน้ายังต้องเป็น dj-
  var gcCss = readPub("glass-cards.css").replace(/\/\*[\s\S]*?\*\//g, "");
  t("CSS class selectors are dj- prefixed", (function () {
    var bad = [], re = /\.([A-Za-z_][\w-]*)/g, m;
    var sel = cssCode.replace(/\{[^}]*\}/g, "{}");
    while ((m = re.exec(sel)) !== null) {
      var name = m[1];
      if (name.indexOf("dj-") === 0) continue;
      if (name.indexOf("is-") === 0 && /\.dj-[\w-]+(\.is-[\w-]+)*$/.test(sel.slice(0, m.index))) continue;
      if (name.indexOf("gc-") === 0 && new RegExp("\\." + name + "(?![\\w-])").test(gcCss)) continue;
      bad.push(name);
    }
    return bad.length === 0 || (console.error("   non-dj classes: " + bad.join(",")), false);
  })());
  t("CSS: .dj-table-wrap scrolls horizontally", /\.dj-table-wrap\s*\{[^}]*overflow-x:\s*auto/.test(cssCode));
  t("CSS: mobile ≤600px block exists with single column + 40px touch targets", (function () {
    var i = cssCode.indexOf("@media (max-width: 600px)");
    if (i < 0) return false;
    var blk = cssCode.slice(i, i + 4000);
    return /grid-template-columns:\s*1fr/.test(blk) && /min-height:\s*4[0-9]px/.test(blk);
  })());
  t("CSS: numbers use tabular-nums", /tabular-nums/.test(cssCode));
  t("CSS: dj-hidden hides", /\.dj-hidden\s*\{[^}]*display:\s*none/.test(cssCode));

  var nav = readPub("app-navigation.js");
  // nav-31 (2026-11-11): กลุ่มเดียวชื่อ Portfolio — AI Portfolio Manager › Portfolio Position › Quarterly Editor › Investment Thesis › Decision Journal
  t("nav: SIDEBAR has one Portfolio group in the user's order, Decision Journal last", (function () {
    var groups = nav.match(/\{ label: "[^"]+", items: \[/g) || [];
    var labels = groups.map(function (g) { return /label: "([^"]+)"/.exec(g)[1]; });
    var i = nav.indexOf('{ label: "Portfolio", items: [');
    var blk = i >= 0 ? nav.slice(i, nav.indexOf("] },", i)) : "";
    var paths = (blk.match(/\{ p: "[^"]*"/g) || []).map(function (s) { return s.slice(6, -1); });
    // nav-32 (2026-11-11): กลุ่ม Bitcoin ต่อท้ายกลุ่ม Portfolio ทันที
    return labels.filter(function (l) { return l === "Portfolio"; }).length === 1 && labels.indexOf("AI Portfolio Manager") < 0 &&
      labels.indexOf("Portfolio") === 1 && labels.indexOf("Bitcoin") === 2 && labels.filter(function (l) { return l === "Bitcoin"; }).length === 1 &&
      // nav-41 (2026-12-16): System Daily Trading ใต้ AI Portfolio Manager (ผู้ใช้สั่ง)
      paths.join("|") === ["/portfolio-manager", "/system-daily-trading", "/portfolio", "/", "/thesis", "/decision-journal"].join("|") &&
      /\{ p: "\/decision-journal", i: "📓", t: "Decision Journal" \}/.test(blk);
  })());
  // dj-3: หน้าวาดหัวของตัวเอง — ถ้ายังมี PAGE_META เปลือกเว็บจะวาดหัวซ้ำ (ชื่อหน้า 2 ครั้ง)
  t("nav: no PAGE_META entry (the page draws its own header)", !/"\/decision-journal":\s*\{\s*category/.test(nav));
  t("nav: /decision-journal appears once (SIDEBAR only)", (nav.match(/"\/decision-journal"/g) || []).length === 1);

  var vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  var rw = vercel.rewrites || [];
  var iDj = -1, iCatch = -1;
  rw.forEach(function (r, i) {
    if (r.source === "/decision-journal" && r.destination === "/decision-journal.html") iDj = i;
    if (r.source === "/((?!api/.*).*)") iCatch = i;
  });
  t("vercel: rewrite present before the catch-all, catch-all still last", iDj >= 0 && iCatch === rw.length - 1 && iDj < iCatch, [iDj, iCatch, rw.length]);

  // privacy.js ทำงานจริงใน sandbox: lock()/doUnlock() ต้องยิง event หลังตั้งค่า locked แล้ว
  var privacyDone = (function () {
    var events = [];
    var pdoc = {
      readyState: "loading", body: {}, documentElement: {},
      addEventListener: function () {},
      getElementById: function () { return null; },
      dispatchEvent: function (ev) { events.push({ type: ev.type, locked: ev.detail && ev.detail.locked, now: pwin.PortfolioPrivacy.isLocked() }); return true; }
    };
    var pss = {};
    var pwin = {
      document: pdoc,
      sessionStorage: { getItem: function (k) { return pss[k] === undefined ? null : pss[k]; }, setItem: function (k, v) { pss[k] = String(v); }, removeItem: function (k) { delete pss[k]; } },
      PortfolioAuth: { getPassword: function () { return "pw"; } },
      CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
      Promise: Promise, Map: Map, console: console, setTimeout: setTimeout
    };
    pwin.window = pwin;
    var pctx = vm.createContext(pwin);
    vm.runInContext(readPub("privacy.js"), pctx, { filename: "privacy.js" });
    var PV = pwin.PortfolioPrivacy;
    PV.lock();
    t("privacy.js: lock() dispatches portfolio-privacy-changed with locked true",
      events.length === 1 && events[0].type === "portfolio-privacy-changed" && events[0].locked === true && events[0].now === true, events);
    return PV.unlock("pw").then(function (ok) {
      t("privacy.js: unlock dispatches portfolio-privacy-changed with locked false",
        ok === true && events.length === 2 && events[1].type === "portfolio-privacy-changed" && events[1].locked === false && events[1].now === false, events);
      return PV.unlock("wrong");
    }).then(function (ok) {
      t("privacy.js: a wrong passcode dispatches nothing", ok === false && events.length === 2, events.length);
      var noEv = vm.createContext({ window: null, document: { readyState: "loading", addEventListener: function () {}, getElementById: function () { return null; } },
        sessionStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} }, Map: Map, Promise: Promise });
      noEv.window = noEv;
      vm.runInContext(readPub("privacy.js"), noEv, { filename: "privacy.js" });
      var threw = false;
      try { noEv.PortfolioPrivacy.lock(); } catch (e) { threw = true; }
      t("privacy.js: no CustomEvent support → lock() still works", !threw && noEv.PortfolioPrivacy.isLocked() === true);
    });
  })();
  return privacyDone.then(function () {
    var htmls = fs.readdirSync(PUB).filter(function (f) { return /\.html$/.test(f); });
    var navRefs = htmls.filter(function (f) { return readPub(f).indexOf("app-navigation.js?v=") >= 0; });
    var pvRefs = htmls.filter(function (f) { return readPub(f).indexOf("privacy.js?v=") >= 0; });
    // nav-27 (dj-3): เอา PAGE_META ของ /decision-journal ออก — ทุกหน้าต้องโหลดไฟล์ใหม่ (เวอร์ชันเดียวทั้งเว็บ)
    // nav-28 (2026-11-09): ย้ายกลุ่ม Portfolio ไปต่อท้ายกลุ่ม AI Portfolio Manager
    // nav-29 (2026-11-10): snapshot fallback ไม่ล้มเงียบเมื่อพื้นที่เต็ม + engine เวอร์ชัน BigCache
    // nav-31 (2026-11-11): รวมกลุ่ม AI Portfolio Manager + Portfolio เป็นกลุ่มเดียว "Portfolio"
    // nav-32 (2026-11-11): กลุ่ม Bitcoin ต่อท้ายกลุ่ม Portfolio · nav-33 (2026-11-21): ensureStylesheet ไม่โหลดซ้ำ + ปิดลิ้นชักเมนู
    // nav-34 (2026-11-22): ฉีด mission-control-v2.css เวอร์ชัน mcx-12 (การ์ดแก้วของ Home)
    // nav-35 (2026-11-22): ฉีด mission-control.css เวอร์ชัน mc-11 (ไม่ทาหน้าขาวธีมสว่างบนการ์ดแก้ว · ซ่อน Retry Failed ตอนไม่มีตัวล้มเหลว)
    // nav-36 (2026-11-24): ฉีด portfolio-core.js + holding-revalue.js ทุกหน้า (มูลค่าหุ้นใน PM ขยับตามราคาปิด)
    // nav-37 (2026-11-25): + btc-value.js (Bitcoin กรอกเป็นจำนวน BTC · มูลค่าบาทตามราคา)
    // nav-38 (2026-11-29): + Nasdaq Trend ในกลุ่ม Mission Control ใต้ Home · เอา Adaptive Position ออกจากเมนู
    // nav-39 (2026-12-15): btc-value.js btc-2 (Bitcoin = BTC ที่ถือ + เงินสดรอซื้อ แยกกัน · % คิดให้)
    // nav-40 (2026-12-16): + System Daily Trading ในกลุ่ม Signals
    // nav-41 (2026-12-16): ย้าย System Daily Trading ไปกลุ่ม Portfolio ใต้ AI Portfolio Manager (ผู้ใช้สั่ง)
    // nav-42 (2026-12-17): ป้ายนับสัญญาณใหม่ของ System Daily Trading บนเมนู + Load Latest Data สแกนสัญญาณให้ด้วย (รอบหก)
    // nav-43 (2026-12-17): SDT_SCRIPTS โหลด system-trading-store.js sdt-8 (รอบแปด: สำเนาค่าตั้งให้หน้ามือถือ /signals + การ์ดบน /home)
    // nav-44 (2026-12-18): SDT_SCRIPTS โหลด engine · pm · store แท็ก 20261218-r8b-sdt-7 (ค่าตั้งสองชุด: หน้าเต็มบอกว่าต่างจากชุดของ /signals ยังไง ให้ผู้ใช้เลือก)
    // nav-45 (2026-12-18): บันทึกว่าไม่ทำ — ป้ายบนเมนูไม่นับสัญญาณที่ผู้ใช้เลือกไม่ทำ (sdtSkips_v1) · SDT_SCRIPTS แท็ก 20261218-r9-sdt-7
    // nav-46 (2026-12-18): BTC + ETH — SDT_SCRIPTS โหลด system-trading-crypto.js ด้วย (สแกนเบื้องหลังได้สัญญาณคริปโต) · ป้ายนับ alert คริปโต · แท็ก 20261218-r10-sdt-7
    // nav-47 (2026-12-19): พอร์ตจริง vs พอร์ตตามระบบ — หน้า /system-daily-trading เปลี่ยน · SDT_SCRIPTS แท็ก 20261219-r11-sdt-7
    // nav-48 (2026-12-23): ป้ายบนเมนูไม่นับ alert ที่ last ไม่ใช่วันที่ · SDT_SCRIPTS แท็ก 20261223-r12-sdt-7 (คริปโตถามใหม่หลัง 30 นาที · คำตอบเก่ากว่าไม่ทับ)
    // nav-49 (2026-12-24): พอร์ตจริง vs พอร์ตตามระบบ เพิ่มเส้น QQQM ซื้อแล้วถือ — สไตล์ชีตของหน้าเปลี่ยน · SDT_SCRIPTS แท็ก 20261224-r13-sdt-7
    // nav-50 (2026-12-24): บันทึกไม้เป็นบาทอย่างเดียว + เข้า AI Portfolio Manager — SDT_SCRIPTS แท็ก 20261224-r14-sdt-7
    // nav-51 (2026-12-24): ตัด Action Center · Thai Catalyst Hunter · AI Cycle Intelligence · Market Scanner · Accumulation Center
    //   ออกจากเมนู (ลบหน้าแล้ว) — html ที่โหลดเมนู / privacy.js เหลือ 16 ไฟล์
    // nav-52 (2026-12-24): Load Latest Data ตัวสำรองดึงบริษัทใน Thesis แทนหุ้นที่เคยเพิ่มใน Action Center (ไม่เรียก /api/ai-universe แล้ว)
    // nav-53 (2026-12-25): เมนูตัด Compare · Backtest Lab · Magic Formula · Data Snapshot · Settings + กล่อง AI Investment Assistant ·
    //   ลบหน้า Backtest Lab — html ที่โหลดเมนู / privacy.js เหลือ 15 ไฟล์
    // nav-54 (2026-12-29): Model 8 — ป้ายบนเมนูนับ HALF / HALFSELL (ไม่มี DIP / DIPSELL แล้ว) · SDT_SCRIPTS โหลด model8-rules.js ·
    //   แท็ก 20261229-r15-sdt-8 · คำอธิบายหน้า System Daily Trading = Model 8 · SMA 225
    // nav-55 (2026-12-29): SDT_SCRIPTS แท็ก 20261229-r16-sdt-8 — Close ≤ SMA 225 = SELL ก่อนครึ่งไม้ · ป้าย "SELL · ครึ่งไม้"
    // nav-56 (2026-12-30): SDT_SCRIPTS แท็ก 20261230-r17-sdt-8 — ราคาปิดหุ้นสหรัฐนับตั้งแต่ 05:00 ไทย (22:00 UTC) · คริปโตคง 07:00
    // nav-57 (2027-01-01): เมนู 🕯️ Price Chart (/chart) ท้ายกลุ่ม Mission Control · /chart/<SYM> นับเป็น /chart — html ที่โหลดเมนู 16 ไฟล์
    // nav-58 (2027-01-01): Model 9 ของ BTC / ETH — SDT_SCRIPTS แท็ก 20270101-r18-sdt-8 · ป้ายเมนูนับเฉพาะ alert คริปโตที่มี model "9" · คำอธิบาย /chart "Model 8 / 9"
    // nav-59 (2027-01-02): ปุ่มเลือก Model บน /chart — SDT_SCRIPTS แท็ก 20270102-r19-sdt-8 · คำอธิบาย /chart "เลือก Model 7C / 8 / 9"
    t("every HTML that references app-navigation.js uses 20270102-nav-59",
      navRefs.length >= 16 && navRefs.every(function (f) { return /app-navigation\.js\?v=20270102-nav-59"/.test(readPub(f)) && !/app-navigation\.js\?v=(?!20270102-nav-59")/.test(readPub(f)); }),
      navRefs.filter(function (f) { return !/app-navigation\.js\?v=20270102-nav-59"/.test(readPub(f)); }));
    t("every HTML that references privacy.js uses 20261025-pv-2",
      pvRefs.length >= 15 && pvRefs.every(function (f) { return /privacy\.js\?v=20261025-pv-2"/.test(readPub(f)) && !/privacy\.js\?v=(?!20261025-pv-2")/.test(readPub(f)); }),
      pvRefs.filter(function (f) { return !/privacy\.js\?v=20261025-pv-2"/.test(readPub(f)); }));
  });
});

// ============================================================
// Task 9 — ฟอร์มบันทึกใหม่ · แผงกฎ · บันทึก (GET สด → merge → PUT) · ร่างในเครื่อง
// ============================================================
function putCalls() { return fetchCalls.filter(function (c) { return c.method === "PUT"; }); }
function ohlcCalls(providerSym) {
  return fetchCalls.filter(function (c) { return c.url.indexOf("/api/ohlc?symbol=" + providerSym + "&") === 0; });
}
function saveDisabled() { return /data-dj-save[^>]*disabled/.test(html()); }
function fillForm(o) {
  setVal("djSymbol", o.symbol || ""); setVal("djDate", o.date || "");
  setVal("djEvent", o.event || ""); setVal("djDirection", o.direction || "");
  setVal("djHorizon", o.horizon || ""); setVal("djAction", o.action || "");
  setVal("djPlan", o.plan || "");
  doc.getElementById("djWithTrade").checked = !!o.withTrade;
  setVal("djQty", o.qty || ""); setVal("djPrice", o.price || ""); setVal("djFee", o.fee || ""); setVal("djCurrency", o.currency || "");
}
function selectHtml(id) {
  var h = html(), i = h.indexOf('<select id="' + id + '"');
  if (i < 0) return "";
  return h.slice(i, h.indexOf("</select>", i));
}
function isIso(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s); }
function newEntryOf(body, pred) { return (body ? body.entries : []).filter(pred)[0] || null; }
// รายการที่เพิ่งเพิ่มใน PUT ล่าสุด เทียบกับ PUT ที่สำเร็จก่อนหน้า (ไม่พึ่งลำดับ createdAt ที่อาจชนกันในมิลลิวินาทีเดียว)
function addedEntries() {
  var cur = lastPut();
  var prev = puts.length > 1 ? puts[puts.length - 2].data : { entries: [] };
  var had = {};
  prev.entries.forEach(function (x) { had[x.id] = 1; });
  return cur ? cur.entries.filter(function (x) { return !had[x.id]; }) : [];
}
// เส้นทาง /api/ohlc เพิ่มเฉพาะ section (ไม่แตะ router กลาง): สัญลักษณ์ที่กำหนด → ฟังก์ชันคืน Promise ของ response
var BASE_FETCH = win.fetch;
function routeOhlc(extra) {
  win.fetch = function (url, init) {
    var u = String(url);
    var m = /^\/api\/ohlc\?symbol=([^&]+)&/.exec(u);
    var sym = m ? decodeURIComponent(m[1]) : null;
    if (sym && Object.prototype.hasOwnProperty.call(extra, sym)) {
      fetchCalls.push({ url: u, method: "GET", body: undefined });
      return extra[sym]();
    }
    return BASE_FETCH(url, init);
  };
}
function restoreFetch() { win.fetch = BASE_FETCH; }

section("form + preview + save (Task 9)", function () {
  var D = win.DecisionJournal;
  var S = P._state;
  var putsBefore = putCalls().length;
  P.render();
  t("form fields present with datalist from holdings",
    /id="djSymbol"[^>]*list="djSymbols"/.test(html()) && /<option value="NVDA">/.test(html()) && /<option value="PTT\.BK">/.test(html()));
  t("datalist keeps a no-price holding, labelled, and skips watchlist-only rows",
    /<option value="K-GTECHRMF">ในพอร์ต/.test(html()) && !/<option value="AMD">/.test(html()));
  t("feelings chips rendered from engine list", countOf(/data-dj-feel="/g) === 8 &&
    D.FEELINGS.every(function (f) { return html().indexOf('data-dj-feel="' + f.key + '"') >= 0 && sec("djNew").indexOf(f.thai) >= 0; }));
  t("chips are buttons with aria-pressed", countOf(/<button type="button" class="dj-chip" aria-pressed="false" data-dj-feel="/g) === 8);
  t("direction select built from engine DIRECTIONS",
    D.DIRECTIONS.every(function (x) { return selectHtml("djDirection").indexOf('value="' + x.key + '">' + x.thai) >= 0; }));
  t("horizon select built from engine HORIZONS",
    D.HORIZONS.every(function (h) { return selectHtml("djHorizon").indexOf('value="' + h + '"') >= 0; }) &&
    (selectHtml("djHorizon").match(/<option value="\d+"/g) || []).length === D.HORIZONS.length);
  t("action select built from engine ACTIONS",
    D.ACTIONS.every(function (x) { return selectHtml("djAction").indexOf('value="' + x.key + '">' + x.thai) >= 0; }));
  t("required selects start unselected (no silent default)",
    /<option value="" selected/.test(selectHtml("djDirection")) && /<option value="" selected/.test(selectHtml("djHorizon")) && /<option value="" selected/.test(selectHtml("djAction")));
  t("record date defaults to today (Bangkok) and cannot pick the future",
    /id="djDate"[^>]*value="2026-10-25"/.test(html()) && /id="djDate"[^>]*max="2026-10-25"/.test(html()));
  t("save disabled before preview", saveDisabled());
  t("panel invites the preview first", /id="djRulePanel"/.test(html()) && /ดูว่ากฎบอกอะไร/.test(sec("djNew")));
  t("no conviction box on the form (Model 7C has no ศึกษามาดี)", !/djConvictionWrap/.test(html()));
  t("trade fields hidden until ticked", /id="djTradeFields" class="[^"]*dj-hidden/.test(html()));

  fillForm({ symbol: "nvda", date: "2026-10-24", event: "ข่าวร้าย ตลาดลง", direction: "down", horizon: "30", action: "sell" });
  clickAttr("data-dj-feel", "fear");
  var chip = nodeOf("data-dj-feel", "fear");
  t("feeling chip toggles on (state + class + aria-pressed)",
    S.form.feelings.join() === "fear" && /\bis-on\b/.test(chip.className || "") && chip.getAttribute("aria-pressed") === "true");
  clickAttr("data-dj-feel", "fear");
  t("feeling chip toggles off", S.form.feelings.length === 0 && chip.getAttribute("aria-pressed") === "false");
  clickAttr("data-dj-feel", "fear");
  var callsBefore = fetchCalls.length;
  return P._previewRules().then(function () {
    var oh = fetchCalls.slice(callsBefore).filter(function (c) { return /^\/api\/ohlc\?/.test(c.url); });
    t("fetched /api/ohlc for NVDA with start ~2 years back", fetchCalls.some(function (c) { return /\/api\/ohlc\?symbol=NVDA&start=2024-10-2/.test(c.url); }));
    // 2026-10-24 − 730 วัน = 2024-10-24 (2025 และ 2026 ไม่ใช่ปีอธิกสุรทิน: 365 + 365)
    // Model 8 (2026-12-29): the half lot reads QQQ too — fetched with the same start, after the stock
    t("ohlc start = record date − 730 days, cache-busted, NVDA then QQQ (one call each)",
      oh.length === 2 && /^\/api\/ohlc\?symbol=NVDA&start=2024-10-24&_ts=\d+$/.test(oh[0].url) &&
        /^\/api\/ohlc\?symbol=QQQ&start=2024-10-24&_ts=\d+$/.test(oh[1].url), oh);
    var c = S.pricesBySymbol.NVDA;
    t("prices cached in _state by canonical symbol with Bangkok day",
      !!c && c.at === "2026-10-25" && c.bars.length === 260 && c.sourceType === "LIVE");
    var ls = null;
    try { ls = JSON.parse(store.decision_journal_ohlc_v1); } catch (e) { ls = null; }
    t("localStorage ohlc cache keyed by canonical with Bangkok day", !!ls && !!ls.NVDA && ls.NVDA.at === "2026-10-25");
    t("panel shows as-of bar and the Model 8 conditions (SMA225 · EMA · ROC · ครึ่งไม้)",
      /ใช้ราคาปิด 2026-10-23/.test(html()) && /เหนือ SMA225/.test(sec("djNew")) && /EMA12 เหนือ EMA26/.test(sec("djNew")) && /ROC 63 วัน/.test(sec("djNew")) &&
        />ครึ่งไม้</.test(sec("djNew")));
    t("panel lives in #djRulePanel inside djNew", /id="djRulePanel"/.test(sec("djNew")) && /ใช้ราคาปิด 2026-10-23/.test(sec("djNew")));
    t("panel shows the as-of close for an eyeball check", /108\.00/.test(sec("djNew")));
    t("user case (sell while Model 8 says ENTRY) → แหกกฎ with why", /แหกกฎ/.test(html()) && /→ ENTRY · ยังเป็นขาขึ้น/.test(sec("djNew")));
    t("แหกกฎ pill is red", /class="dj-pill is-bad">แหกกฎ</.test(sec("djNew")));
    t("SMA225 and EMA conditions pass and are marked as opposing this sell · ROC stays grey",
      countOf(/class="dj-pill is-bad">✓ ผ่าน</g) === 2 && countOf(/class="dj-pill is-muted">✓ ผ่าน</g) === 1);
    t("no partial-bar note when nothing was dropped", !/แท่งวันนี้ยังไม่ปิด/.test(html()));
    t("save enabled after preview", !/data-dj-save[^>]*disabled/.test(html()));
    t("preview never writes", putCalls().length === putsBefore);
    return P._save();
  }).then(function (ok) {
    var all = putCalls();
    var put = all[all.length - 1];
    t("PUT to ?doc=journal", ok === true && all.length === putsBefore + 1 && put && /\?doc=journal/.test(put.url));
    var iPut = fetchCalls.lastIndexOf(put);
    t("fresh GET of the journal right before the PUT (merge with the server copy)",
      iPut > 0 && fetchCalls[iPut - 1].method === "GET" && /^\/api\/portfolio\?doc=journal/.test(fetchCalls[iPut - 1].url));
    var body = JSON.parse(put.body).data;
    var e = body.entries[0];
    t("merged doc keeps fixture entries + new one", body.entries.length === 3 && body.trades.length === 2);
    t("new entry frozen fields", e.symbol === "NVDA" && e.date === "2026-10-24" && e.context.feelings.join() === "fear" &&
      e.view.direction === "down" && e.view.horizonDays === 30 && e.action.kind === "sell" && e.rules.model === "m8" && e.rules.version === "m8-2" &&
      e.rules.asOfDate === "2026-10-23" && e.verdict.compliance === "against" && e.review.reviewedAt === null, e);
    t("entry stamps, id and the rest of the §5.1 shape",
      /^e_[0-9a-z]{8}$/.test(e.id) && isIso(e.createdAt) && e.updatedAt === e.createdAt && e.deletedAt === null && e.label === "" &&
      e.context.event === "ข่าวร้าย ตลาดลง" && e.context.note === "" && e.action.plan === "" && !("conviction" in e.action) &&
      e.action.tradeIds.length === 0 && e.review.selfVerdict === null && e.review.lesson === "", e);
    var direct = E.judge8(BARS.NVDA, { date: "2026-10-24", nowBangkok: "2026-10-25T12:00", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    delete direct.ok; delete direct.blocked;
    direct.staleSource = false;
    t("rules = engine judge8 output minus ok/blocked", JSON.stringify(e.rules) === JSON.stringify(direct) &&
      !("ok" in e.rules) && !("blocked" in e.rules) && e.rules.staleSource === false && e.rules.close === 108);
    t("verdict = verdict8(action, frozen rules)", JSON.stringify(e.verdict) === JSON.stringify(E.verdict8("sell", e.rules)));
    t("doc-level updatedAt is the save stamp", body.updatedAt === e.createdAt && body.v === 1);
    t("new entry passes the server rules (itemProblems)", D.itemProblems(e).length === 0);
    t("sync note says saved on server", /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()));
    t("syncState saved, no draft written", S.syncState === "saved" && S.syncNote === "บันทึกบนเซิร์ฟเวอร์แล้ว" && !store.decision_journal_draft_v1 && S.draft === null);
    t("form reset after save", getVal("djEvent") === "" && /data-dj-save[^>]*disabled/.test(html()));
    t("reset clears symbol, selects, feelings and preview; date back to today",
      getVal("djSymbol") === "" && getVal("djAction") === "" && getVal("djDate") === "2026-10-25" &&
      S.form.feelings.length === 0 && S.preview === null && countOf(/dj-chip is-on/g) === 0);
    t("summary counts the new entry", entriesN() === "3", entriesN());
    t("no leaks after save", !LEAK.test(html()), (LEAK.exec(html()) || [])[0]);
  });
});

section("buy outside the Model 7C list + real trade (Task 9)", function () {
  var D = win.DecisionJournal;
  fillForm({ symbol: "btc", date: "2026-10-24", event: "ราคาย่อ", direction: "up", horizon: "90", action: "buy",
    withTrade: true, qty: "0.0123", price: "80,000", fee: "2" });
  return P._previewRules().then(function () {
    t("BTC fetched with provider symbol BTC-USD", ohlcCalls("BTC-USD").length === 1, ohlcCalls("BTC-USD"));
    t("BTC is not in the Model 7C list → นอกรายชื่อ grey (not judged)", /class="dj-pill is-muted">นอกรายชื่อ</.test(sec("djNew")));
    t("trade fields visible when ticked for buy", !/id="djTradeFields" class="[^"]*dj-hidden/.test(html()));
    return P._save();
  }).then(function (ok) {
    var b = lastPut();
    var e = newEntryOf(b, function (x) { return x.symbol === "BTCUSD"; });
    var tr = b ? b.trades.filter(function (x) { return e && x.entryId === e.id; })[0] : null;
    t("saved", ok === true && !!e && !!tr);
    t("entry canonical BTCUSD, no conviction key, outside the list",
      !!e && !("conviction" in e.action) && e.rules.state === "outside" && e.view.horizonDays === 90 && e.verdict.compliance === "outside", e && e.verdict);
    t("trade saved canonical symbol, decimals kept, USD, comma stripped from price",
      !!tr && tr.symbol === "BTCUSD" && tr.qty === 0.0123 && tr.price === 80000 && tr.fee === 2 && tr.currency === "USD" &&
      tr.side === "buy" && tr.date === "2026-10-24", tr);
    t("trade ↔ entry linked both ways", !!tr && e.action.tradeIds.length === 1 && e.action.tradeIds[0] === tr.id && /^t_[0-9a-z]{8}$/.test(tr.id));
    t("trade stamps + shape", !!tr && tr.createdAt === e.createdAt && tr.updatedAt === e.createdAt && tr.deletedAt === null && tr.note === "");
    t("trade passes itemProblems", !!tr && D.itemProblems(tr).length === 0);
    t("trade fields hidden again after reset", /id="djTradeFields" class="[^"]*dj-hidden/.test(html()) && getVal("djQty") === "");

    // ขาย NVDA ตอน Model 7C บอก ENTRY → แหกกฎ (ไม่มีช่องมั่นใจให้ติ๊กแล้ว)
    fillForm({ symbol: "NVDA", date: "2026-10-24", direction: "down", horizon: "7", action: "sell" });
    return P._previewRules().then(function () { return P._save(); });
  }).then(function (ok) {
    var add = addedEntries();
    var e = add[0];
    t("sell saves against the uptrend, no conviction key", ok === true && add.length === 1 && e.action.kind === "sell" && !("conviction" in e.action) &&
      e.verdict.compliance === "against" && e.verdict.opposes.join() === "uptrend");

    // ถือต่อ + ติ๊กไม้จริงค้างไว้ → ไม่มีไม้ ไม่ตัดสิน
    var nTrades = lastPut().trades.length;
    fillForm({ symbol: "NVDA", date: "2026-10-24", direction: "unsure", horizon: "30", action: "hold", withTrade: true, qty: "1", price: "100" });
    return P._previewRules().then(function () {
      t("hold → ไม่เกี่ยว pill", /class="dj-pill is-muted">ไม่เกี่ยว</.test(sec("djNew")));
      t("hold → trade option hidden", /id="djWithTradeWrap" class="[^"]*dj-hidden/.test(html()));
      return P._save();
    }).then(function (ok2) {
      var add = addedEntries();
      var e = add[0];
      t("hold saves with n/a and no trade", ok2 === true && add.length === 1 && e.action.kind === "hold" && e.verdict.compliance === "n/a" &&
        e.action.tradeIds.length === 0 && lastPut().trades.length === nTrades);
    });
  }).then(function () {
    // ไม้ที่ข้อมูลผิด → ไม่ส่ง และบอกว่าผิดตรงไหน
    var n = putCalls().length;
    fillForm({ symbol: "NVDA", date: "2026-10-24", direction: "up", horizon: "30", action: "buy", withTrade: true, qty: "0", price: "abc", fee: "-1" });
    return P._previewRules().then(function () { return P._save(); }).then(function (ok) {
      t("bad trade numbers → refused, no PUT, reasons shown", ok === false && putCalls().length === n &&
        /จำนวนต้องมากกว่า 0/.test(sec("djNew")) && /ราคาต่อหน่วยต้องมากกว่า 0/.test(sec("djNew")) && /ค่าธรรมเนียม/.test(sec("djNew")));
      t("refused save keeps what was typed", getVal("djQty") === "0" && !/data-dj-save[^>]*disabled/.test(html()));
      // หุ้นไทย + ไม้จริง (ไม่มีราคาย้อนหลังใน fixture) → สกุล THB จากตลาด
      fillForm({ symbol: "ptt.bk", date: "2026-10-24", direction: "up", horizon: "30", action: "buy", withTrade: true, qty: "100", price: "32.5" });
      return P._previewRules().then(function () { return P._save(); });
    }).then(function (ok) {
      var b = lastPut();
      var e = newEntryOf(b, function (x) { return x.symbol === "PTT.BK" && x.action.tradeIds.length === 1; });
      var tr = e ? b.trades.filter(function (x) { return x.id === e.action.tradeIds[0]; })[0] : null;
      t("Thai symbol trade defaults to THB", ok === true && !!tr && tr.currency === "THB" && tr.qty === 100 && tr.price === 32.5 && tr.fee === 0, tr);
    });
  });
});

section("blocked states (Task 9)", function () {
  var D = win.DecisionJournal;
  var S = P._state;
  fillForm({ symbol: "K-GTECHRMF", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
  return P._previewRules().then(function () {
    t("0 bars → unknown notice and save enabled", /ไม่มีราคาย้อนหลังพอ/.test(html()) && !/data-dj-save[^>]*disabled/.test(html()));
    t("0 bars, outside the list → นอกรายชื่อ grey pill", /class="dj-pill is-muted">นอกรายชื่อ</.test(sec("djNew")));
    return P._save();
  }).then(function (ok) {
    var e = newEntryOf(lastPut(), function (x) { return x.symbol === "K-GTECHRMF"; });
    t("0-bar entry outside the list saved as outside, nothing judged", ok === true && !!e && e.verdict.compliance === "outside" &&
      e.rules.state === "outside" && e.rules.bars === 0 && e.rules.asOfDate === null && e.rules.aboveSma === null && e.rules.emaUp === null && e.rules.rocUp === null, e && e.rules);
    // ในรายชื่อแต่ไม่มีราคาเลย (fixture ไม่มีแท่งของ INTC) → ตัดสินไม่ได้ แต่ยังบันทึกได้
    fillForm({ symbol: "INTC", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules();
  }).then(function () {
    t("0 bars, in the list → ตัดสินไม่ได้ grey pill and save enabled", /class="dj-pill is-muted">ตัดสินไม่ได้</.test(sec("djNew")) && !saveDisabled());
    return P._save();
  }).then(function (ok) {
    var e = newEntryOf(lastPut(), function (x) { return x.symbol === "INTC"; });
    t("…saved unjudged (no-bars) · verdict unknown", ok === true && !!e && e.rules.state === "unjudged" && e.rules.reason === "no-bars" &&
      e.rules.bars === 0 && e.verdict.compliance === "unknown", e && e.rules);

    BARS.STALE = mkBars("2025-01-06", rep(100, 260)).slice(0, 200);   // จบก่อน 2026-10-24 นานมาก
    fillForm({ symbol: "STALE", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules();
  }).then(function () {
    t("stale → blocked, save disabled", /ราคายังไม่มาถึงวันที่บันทึก/.test(html()) && /data-dj-save[^>]*disabled/.test(html()));
    t("stale names the last bar", html().indexOf("ล่าสุด " + BARS.STALE[199].date) >= 0, BARS.STALE[199].date);
    var n = putCalls().length;
    return P._save().then(function (ok) { t("stale → _save refuses without PUT", ok === false && putCalls().length === n); });
  }).then(function () {
    var n = fetchCalls.length;
    fillForm({ symbol: "AMD", date: "2026-10-26", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () {
      t("future date → วันที่บันทึกอยู่ในอนาคต, no fetch, save disabled",
        /วันที่บันทึกอยู่ในอนาคต/.test(html()) && fetchCalls.length === n && saveDisabled());
      return P._save();
    }).then(function (ok) { t("future → _save refuses", ok === false && fetchCalls.length === n); });
  }).then(function () {
    var n = fetchCalls.length;
    fillForm({ symbol: "AMD", date: "2026-02-30", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () {
      t("impossible date (bad-input) → message, no fetch, save disabled", /วันที่ไม่ถูกต้อง/.test(html()) && fetchCalls.length === n && saveDisabled());
      fillForm({ symbol: "AMD", date: "", direction: "up", horizon: "30", action: "buy" });
      return P._previewRules();
    }).then(function () {
      t("empty date (bad-input) → message, no fetch", /วันที่ไม่ถูกต้อง/.test(html()) && fetchCalls.length === n && saveDisabled());
      fillForm({ symbol: "ปตท", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
      return P._previewRules();
    }).then(function () {
      t("symbol with empty canonical form → refused, no fetch",
        /สัญลักษณ์ต้องเป็นตัวอักษรภาษาอังกฤษ เช่น PTT\.BK/.test(html()) && fetchCalls.length === n && saveDisabled());
      return P._save().then(function (ok) { t("empty canonical → _save refuses", ok === false && fetchCalls.length === n); });
    });
  }).then(function () {
    // พิมพ์ ptt ไม่มี .BK แต่ในรายการมี PTT.BK → ชี้ให้เห็น
    fillForm({ symbol: "ptt", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () {
      t("ptt without .BK → hint to PTT.BK", /PTT\.BK/.test(sec("djNew")) && /\.BK/.test(sec("djNew")) && /หมายถึง PTT\.BK/.test(sec("djNew")));
    });
  }).then(function () {
    routeOhlc({
      NOPE: function () { return resp(502, { error: "Yahoo request failed (404)", bars: [] }); },
      DOWN: function () { return resp(502, { error: "Yahoo request failed (500)", bars: [] }); },
      OFFLINE: function () { return Promise.reject(new TypeError("Failed to fetch")); },
      SLOW: function () { return new Promise(function (r) { setTimeout(r, 60); }).then(function () { return resp(200, { bars: BARS["BTC-USD"], sourceType: "LIVE" }); }); },
      CACHED: function () { return resp(200, { bars: BARS.NVDA, sourceType: "SERVER_CACHED_DATA" }); }
    });
    fillForm({ symbol: "NOPE", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () {
      t("Yahoo 404 = explicit 0 bars → savable as unknown with a not-found note",
        /ไม่มีราคาย้อนหลังพอ/.test(html()) && /ไม่พบราคา/.test(sec("djNew")) && !saveDisabled());
      fillForm({ symbol: "DOWN", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
      return P._previewRules();
    }).then(function () {
      t("price fetch failure → ดึงราคาไม่สำเร็จ with status, save disabled",
        /ดึงราคาไม่สำเร็จ/.test(sec("djNew")) && /HTTP 502/.test(sec("djNew")) && saveDisabled());
      var n = putCalls().length;
      return P._save().then(function (ok) { t("failed fetch → _save refuses", ok === false && putCalls().length === n); });
    }).then(function () {
      var before = ohlcCalls("DOWN").length;
      return P._previewRules().then(function () { t("failed fetch is not cached (retry fetches again)", ohlcCalls("DOWN").length === before + 1); });
    }).then(function () {
      fillForm({ symbol: "OFFLINE", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
      return P._previewRules();
    }).then(function () {
      t("network reject → ดึงราคาไม่สำเร็จ, save disabled", /ดึงราคาไม่สำเร็จ/.test(sec("djNew")) && /เชื่อมต่อ/.test(sec("djNew")) && saveDisabled());
      fillForm({ symbol: "CACHED", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
      return P._previewRules();
    }).then(function () {
      t("server-cached prices → savable with a visible warning", /สำเนาบนเซิร์ฟเวอร์/.test(sec("djNew")) && !saveDisabled());
      return P._save();
    }).then(function (ok) {
      var e = newEntryOf(lastPut(), function (x) { return x.symbol === "CACHED"; });
      t("server-cached prices → rules.staleSource true", ok === true && !!e && e.rules.staleSource === true);
      // คำตอบเก่าที่มาถึงทีหลังต้องไม่ทับแผงของคำขอใหม่
      fillForm({ symbol: "SLOW", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
      var slow = P._previewRules();
      fillForm({ symbol: "NVDA", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
      var fast = P._previewRules();
      return Promise.all([slow, fast]);
    }).then(function () {
      t("a slow preview answering late does not replace the newer one", S.preview && S.preview.symbol === "NVDA" && !/SLOW/.test(sec("djNew")) && !saveDisabled());
      restoreFetch();
    }, function (e) { restoreFetch(); throw e; });
  }).then(function () {
    // เปลี่ยนสัญลักษณ์/วันที่หลังดูกฎ → ปุ่มบันทึกปิด และ _save ปฏิเสธ
    setVal("djSymbol", "AMD");
    P.render();
    t("symbol changed after preview → save disabled + outdated note", saveDisabled() && /เปลี่ยนหลังดูกฎ/.test(sec("djNew")));
    var n = putCalls().length;
    return P._save().then(function (ok) {
      t("symbol changed → _save refuses and asks to preview again", ok === false && putCalls().length === n && /ดูว่ากฎบอกอะไร/.test(sec("djNew")));
      setVal("djSymbol", "NVDA"); setVal("djDate", "2026-10-22");
      P.render();
      t("date changed after preview → save disabled", saveDisabled());
    });
  }).then(function () {
    // แท่งที่ยังไม่ปิดถูกทิ้งและบอกตรง ๆ: 2026-10-24 03:00 กรุงเทพ → US ปิดถึง 2026-10-22 เท่านั้น
    P._state.nowOverride = "2026-10-24T03:00";
    fillForm({ symbol: "NVDA", date: "2026-10-23", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () {
      t("unclosed bar dropped and said so", /ใช้ราคาปิด 2026-10-22/.test(html()) && /แท่งวันนี้ยังไม่ปิด จึงไม่ใช้/.test(html()));
      P._state.nowOverride = null;
    }, function (e) { P._state.nowOverride = null; throw e; });
  }).then(function () {
    var D2 = win.DecisionJournal;
    t("still no leaks / advisory words / money in titles", !LEAK.test(html()) && !ADVISORY_TH.test(html()) && !ADVISORY_EN.test(html()) &&
      !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()), (LEAK.exec(html()) || [])[0]);
    t("engine untouched", D2 === D);
  });
});

section("save failures keep a draft (Task 9)", function () {
  var S = P._state;
  function saveOnce(kind, label) {
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ " + label, direction: "up", horizon: "7", action: "buy" });
    return P._previewRules().then(function () { failPut = kind; return P._save(); })
      .then(function (ok) { failPut = null; return ok; }, function (e) { failPut = null; throw e; });
  }
  function draftDoc() { try { return JSON.parse(store.decision_journal_draft_v1).doc; } catch (e) { return null; } }
  function draftHas(label) {
    var d = draftDoc();
    return !!d && d.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ " + label; });
  }
  var chain = Promise.resolve();
  [[500, "500"], [413, "413"], [400, "400"], ["reject", "reject"]].forEach(function (k) {
    chain = chain.then(function () {
      var n = putCalls().length;
      return saveOnce(k[0], k[1]).then(function (ok) {
        t("PUT fails (" + k[1] + ") → draft kept, honest note", ok === false && !!store.decision_journal_draft_v1 &&
          /ยังไม่ถึงเซิร์ฟเวอร์/.test(html()) && !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()), [ok, S.syncState]);
        t("PUT fails (" + k[1] + ") → it really tried to PUT", putCalls().length === n + 1);
        t("PUT fails (" + k[1] + ") → syncState draft + pinned note", S.syncState === "draft" &&
          S.syncNote === "ยังไม่ถึงเซิร์ฟเวอร์ — เก็บร่างไว้ในเครื่องนี้ จะลองส่งใหม่เมื่อเปิดหน้า", [S.syncState, S.syncNote]);
        t("PUT fails (" + k[1] + ") → the new entry is in the draft and on screen", draftHas(k[1]) &&
          S.doc.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ " + k[1]; }));
        t("PUT fails (" + k[1] + ") → reason shown + retry button", (k[0] === "reject" ? /เชื่อมต่อเซิร์ฟเวอร์ไม่ได้/ : new RegExp("HTTP " + k[0])).test(sec("djSummary")) &&
          /data-dj-retry="1"/.test(sec("djSummary")));
        t("PUT fails (" + k[1] + ") → form reset (entry is safe in the draft)", getVal("djEvent") === "");
      });
    });
  });
  return chain.then(function () {
    // GET สดก่อน PUT ล้มเหลว → ห้าม PUT ทับแบบไม่ได้ merge
    var n = putCalls().length;
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ get", direction: "up", horizon: "7", action: "buy" });
    return P._previewRules().then(function () { failGet = 500; return P._save(); }).then(function (ok) {
      failGet = null;
      t("fresh GET fails → no blind PUT, draft kept", ok === false && putCalls().length === n && draftHas("get") && S.syncState === "draft");
    }, function (e) { failGet = null; throw e; });
  }).then(function () {
    // เขียนร่างลงเครื่องไม่ได้ (โหมดส่วนตัว / เต็ม) → บอกว่าล้มเหลว ไม่ใช่ "เก็บร่างแล้ว"
    var ls = win.localStorage;
    var realSet = ls.setItem;
    ls.setItem = function (k, v) { if (k === "decision_journal_draft_v1") throw new Error("QuotaExceededError"); return realSet.call(ls, k, v); };
    delete store.decision_journal_draft_v1;
    return saveOnce(500, "nodraft").then(function (ok) {
      ls.setItem = realSet;
      t("draft cannot be written → error state, says so plainly", ok === false && S.syncState === "error" &&
        /ยังไม่ถึงเซิร์ฟเวอร์/.test(html()) && /เก็บร่างในเครื่องนี้ไม่ได้/.test(html()) && !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()));
      t("…and the entry is still held in memory", S.doc.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ nodraft"; }));
    }, function (e) { ls.setItem = realSet; throw e; });
  }).then(function () {
    // สร้างร่างใหม่ (ที่รวมรายการค้างในหน่วยความจำไว้ด้วย) ให้ section ถัดไปลองส่งตอนโหลด
    return saveOnce(500, "last").then(function (ok) {
      t("next failure writes a draft that also carries the memory-only entry", ok === false && draftHas("last") && draftHas("nodraft"));
    });
  });
});

section("draft retried on load and by button (Task 9)", function () {
  var S = P._state;
  var draft = JSON.parse(store.decision_journal_draft_v1).doc;
  var ids = draft.entries.map(function (x) { return x.id; });
  failPut = null;
  fetchCalls.length = 0;
  return P.load(true).then(function () {
    t("draft re-sent on load and cleared", fetchCalls.some(function (c) { return c.method === "PUT"; }) && !store.decision_journal_draft_v1);
    var body = lastPut();
    t("re-sent doc = server ∪ draft (every draft id + the fixture entries)",
      ids.every(function (id) { return body.entries.some(function (x) { return x.id === id; }); }) &&
      body.entries.some(function (x) { return x.id === "e_fix1"; }) && body.trades.some(function (x) { return x.id === "t_fix2"; }));
    t("after resend: saved + note, no retry button", S.syncState === "saved" && /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()) && S.draft === null &&
      !/data-dj-retry/.test(html()));
    t("page shows the re-sent entries", ids.every(function (id) { return S.doc.entries.some(function (x) { return x.id === id; }); }));
    // ปุ่ม "ลองส่งอีกครั้ง"
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ retry", direction: "up", horizon: "7", action: "buy" });
    return P._previewRules().then(function () { failPut = 500; return P._save(); });
  }).then(function (ok) {
    failPut = null;
    t("draft made for the retry test", ok === false && !!store.decision_journal_draft_v1 && /data-dj-retry="1"/.test(html()));
    var n = putCalls().length;
    var clicked = clickAttr("data-dj-retry", "1");
    return flush().then(function () {
      t("retry button re-sends and clears the draft", clicked && putCalls().length === n + 1 && !store.decision_journal_draft_v1 && S.syncState === "saved" &&
        lastPut().entries.some(function (x) { return x.context && x.context.event === "ทดสอบ retry"; }));
    });
  }).then(function () {
    // ร่างที่อ่านไม่ได้ ไม่ทำให้หน้าพัง และไม่ถูกส่ง
    store.decision_journal_draft_v1 = "{bad json";
    var n = putCalls().length;
    return P.load(true).then(function () {
      t("unreadable draft ignored: no PUT, page idle", putCalls().length === n && S.syncState === "idle" && countOf(/<section id="dj/g) === 7);
      t("_readDraft() returns null for it", P._readDraft() === null);
      P._clearDraft();
      t("_clearDraft() removes it", !store.decision_journal_draft_v1 && S.draft === null);
    });
  });
});

section("client-side server rules before PUT (Task 9)", function () {
  var D = win.DecisionJournal;
  var savedNewId = D.newId;
  D.newId = function () { return ""; };   // id ว่าง = ที่เซิร์ฟเวอร์จะปฏิเสธ (journalItemProblems "id")
  var n = putCalls().length;
  fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ id", direction: "up", horizon: "7", action: "buy" });
  return P._previewRules().then(function () { return P._save(); }).then(function (ok) {
    D.newId = savedNewId;
    t("itemProblems guard: invalid item never sent", ok === false && putCalls().length === n && !store.decision_journal_draft_v1);
    t("itemProblems guard: says why and that nothing was sent", /รหัสรายการ/.test(sec("djNew")) && /ยังไม่ได้ส่ง/.test(sec("djNew")));
    t("itemProblems guard: entry not added to the page", !P._state.doc.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ id"; }));
    var savedMax = D.MAX_DOC_BYTES;
    D.MAX_DOC_BYTES = 10;
    return P._save().then(function (ok2) {
      D.MAX_DOC_BYTES = savedMax;
      t("size guard: doc over MAX_DOC_BYTES never sent", ok2 === false && putCalls().length === n && /พื้นที่บันทึก/.test(sec("djNew")));
      return P._save();
    }, function (e) { D.MAX_DOC_BYTES = savedMax; throw e; });
  }, function (e) { D.newId = savedNewId; throw e; }).then(function (ok3) {
    t("after the guards: the same form saves normally", ok3 === true && putCalls().length === n + 1);
  });
});

section("panel copy reads engine constants (Task 9 · Model 7C 2026-12-18 · Model 8 2026-12-29)", function () {
  var D = win.DecisionJournal;
  // HOOD อยู่ในรายชื่อ · ราคา 150 แท่ง < Model8Rules.SMA_N → คิด SMA225 ไม่ได้ · ข้อความ "ต้องมีอย่างน้อย N แท่ง" ต้องอ่านค่าคงที่
  BARS.HOOD = mkBarsEnding("2026-10-23", rep(50, 150));
  fillForm({ symbol: "HOOD", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
  return P._previewRules().then(function () {
    var m = sec("djNew");
    t("short history: condition row says ต้องมีอย่างน้อย Model8Rules.SMA_N แท่ง · ตัดสินไม่ได้",
      m.indexOf("ต้องมีอย่างน้อย " + win.Model8Rules.SMA_N + " แท่ง") >= 0 && win.Model8Rules.SMA_N === 225 && /class="dj-pill is-muted">ตัดสินไม่ได้</.test(m));
    t("condition hints say what a failing condition means (SELL / REDUCE 50%)",
      /ปิดไม่เกิน SMA225 = SELL ขายทั้งหมด/.test(m) && /REDUCE 50%/.test(m));
    t("horizon labels derived from HORIZONS", /1 สัปดาห์/.test(selectHtml("djHorizon")) && /3 เดือน/.test(selectHtml("djHorizon")));
    var saved = { HORIZONS: D.HORIZONS }, savedSmaN = win.Model8Rules.SMA_N;
    win.Model8Rules.SMA_N = 150; D.HORIZONS = [5, 60];
    // Model 8: rules.smaN is frozen when the preview is made (judge8 reads Model8Rules.SMA_N) → preview again
    return P._previewRules().then(function () {
      var m2 = sec("djNew");
      t("mutated constants flow into the form/panel copy", m2.indexOf("ต้องมีอย่างน้อย 150 แท่ง") >= 0 &&
        /value="5"/.test(selectHtml("djHorizon")) && /value="60"/.test(selectHtml("djHorizon")));
      t("old numbers gone after mutation", m2.indexOf("ต้องมีอย่างน้อย 225 แท่ง") < 0 && !/value="90"/.test(selectHtml("djHorizon")));
      Object.keys(saved).forEach(function (k) { D[k] = saved[k]; });
      win.Model8Rules.SMA_N = savedSmaN;
      return P._previewRules();
    }, function (e) { D.HORIZONS = saved.HORIZONS; win.Model8Rules.SMA_N = savedSmaN; throw e; }).then(function () {
      t("constants restored", sec("djNew").indexOf("ต้องมีอย่างน้อย 225 แท่ง") >= 0);
      delete BARS.HOOD;
      return null;
    });
  });
});

section("price cache (Task 9)", function () {
  var S = P._state;
  fillForm({ symbol: "NVDA", date: "2026-10-24", direction: "up", horizon: "30", action: "buy" });
  var n0 = ohlcCalls("NVDA").length;
  return P._previewRules().then(function () {
    t("same day, same closed bar → memory cache, no fetch", ohlcCalls("NVDA").length === n0 && S.preview.status === "ok");
    S.pricesBySymbol = {};
    return P._previewRules();
  }).then(function () {
    t("memory cleared → localStorage cache, no fetch", ohlcCalls("NVDA").length === n0 && S.preview.status === "ok" &&
      S.pricesBySymbol.NVDA && S.pricesBySymbol.NVDA.bars.length === 260 && /ใช้ราคาปิด 2026-10-23/.test(html()));
    P._state.nowOverride = "2026-10-26T06:00";   // US ปิดถึง 2026-10-25 แล้ว — แท่งที่ดึงไว้อาจยังไม่ปิดตอนดึง
    return P._previewRules();
  }).then(function () {
    t("closed-bar cutoff moved → fetch again", ohlcCalls("NVDA").length === n0 + 1 && S.pricesBySymbol.NVDA.at === "2026-10-26");
    P._state.nowOverride = null;
    return P._previewRules();   // กลับมาเวลาเทสต์ปกติ → ดึงใหม่ 1 ครั้ง (cache เป็นของวันอื่น)
  }, function (e) { P._state.nowOverride = null; throw e; }).then(function () {
    var n1 = ohlcCalls("NVDA").length;
    return P._previewRules().then(function () {
      t("back on the fixture day: cached again", ohlcCalls("NVDA").length === n1);
      fillForm({ symbol: "NVDA", date: "2026-01-05", direction: "up", horizon: "30", action: "buy" });
      return P._previewRules();
    }).then(function () {
      t("needs older history than cached → fetch with the earlier start",
        ohlcCalls("NVDA").length === n1 + 1 && ohlcCalls("NVDA").slice(-1)[0].url.indexOf("start=2024-01-06&") > 0);
    });
  }, function (e) { P._state.nowOverride = null; throw e; }).then(function () {
    // วันเดียวกัน แต่แท่ง "ปิดแล้ว" เลื่อน: 2026-10-25 04:00 → US ปิดถึง 10-23 · 06:00 → ปิดถึง 10-24
    // แท่งที่ดึงมาตอน 04:00 อาจเป็นแท่งที่ยังไม่ปิด ห้ามใช้ต่อหลัง 05:00
    P._state.nowOverride = "2026-10-25T04:00";
    fillForm({ symbol: "NVDA", date: "2026-10-23", direction: "up", horizon: "30", action: "buy" });
    var n3;
    return P._previewRules().then(function () {
      n3 = ohlcCalls("NVDA").length;
      P._state.nowOverride = "2026-10-25T06:00";
      return P._previewRules();
    }).then(function () {
      t("same Bangkok day but the closed-bar cutoff moved → fetch again",
        ohlcCalls("NVDA").length === n3 + 1 && S.pricesBySymbol.NVDA.at === "2026-10-25" && S.pricesBySymbol.NVDA.cutoff === "2026-10-24");
      P._state.nowOverride = null;
    }, function (e) { P._state.nowOverride = null; throw e; });
  }).then(function () {
    store.decision_journal_ohlc_v1 = "{broken";
    S.pricesBySymbol = {};
    var n2 = ohlcCalls("NVDA").length;
    var threw = false;
    return P._previewRules().then(null, function () { threw = true; }).then(function () {
      t("broken localStorage cache → fetch, no throw", !threw && ohlcCalls("NVDA").length === n2 + 1 && S.preview.status === "ok");
      return P._fetchBars("nvda", "2024-01-06").then(function (r) {
        t("_fetchBars returns { bars, sourceType } by canonical symbol", Array.isArray(r.bars) && r.bars.length === 260 && r.sourceType === "LIVE");
      });
    });
  });
});

// ============================================================
// Task 9 — แก้ตามรีวิว: ร่างหาย · merge กับสำเนาสด · error หลัง PUT สำเร็จ · วาดใหม่ระหว่างพิมพ์
// ============================================================
function hasId(list, id) { return (list || []).some(function (x) { return x && x.id === id; }); }
function draftObj() { try { return JSON.parse(store.decision_journal_draft_v1).doc; } catch (e) { return null; } }
function fixtureIdsIn(b) {
  return !!b && hasId(b.entries, "e_fix1") && hasId(b.entries, "e_fix2") && hasId(b.trades, "t_fix1") && hasId(b.trades, "t_fix2");
}

section("save merges with the FRESH server copy (Task 9 review fix)", function () {
  var S = P._state;
  delete store.decision_journal_draft_v1;
  S.pendingDoc = null;
  JOURNAL = freshJournal();
  return P.load(true).then(function () {
    // อีกเครื่องบันทึกหลังหน้านี้โหลดไปแล้ว — หน้านี้ไม่เคยเห็นรายการนี้
    JOURNAL.entries.push(mkEntry({ id: "e_otherDevice", createdAt: "2026-10-25T04:00:00.000Z", date: "2026-10-25", symbol: "NVDA",
      event: "จากอีกเครื่อง", direction: "up", horizonDays: 30, action: "hold", asOfBar: "2026-10-23", close: 108,
      verdict: { compliance: "n/a", supports: [], opposes: [], rulesSay: "buy", why: "" } }));
    JOURNAL.trades.push(mkTrade({ id: "t_otherDevice", createdAt: "2026-10-25T04:00:00.000Z", date: "2026-10-24", symbol: "NVDA",
      side: "buy", qty: 1, price: 108, currency: "USD" }));
    t("precondition: the page has not seen the other device's items",
      !hasId(S.doc.entries, "e_otherDevice") && !hasId(S.doc.trades, "t_otherDevice"));
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ merge สด", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () { return P._save(); });
  }).then(function (ok) {
    var b = lastPut();
    var mine = newEntryOf(b, function (x) { return x.context && x.context.event === "ทดสอบ merge สด"; });
    t("PUT carries the other device's entry + trade (merged with the fresh GET, not the page copy)",
      ok === true && hasId(b.entries, "e_otherDevice") && hasId(b.trades, "t_otherDevice"), b && b.entries.map(function (x) { return x.id; }));
    t("…plus the new entry and every fixture item", !!mine && fixtureIdsIn(b));
    t("page now shows the other device's entry", hasId(S.doc.entries, "e_otherDevice") && hasId(S.doc.trades, "t_otherDevice"));
    JOURNAL = freshJournal();
  }, function (e) { JOURNAL = freshJournal(); throw e; });
});

section("draft survives a failed first load (Task 9 review fix)", function () {
  var S = P._state;
  var X = mkEntry({ id: "e_draftX", createdAt: "2026-10-24T05:00:00.000Z", date: "2026-10-24", symbol: "NVDA",
    event: "ร่างค้าง X", direction: "up", horizonDays: 30, action: "buy", asOfBar: "2026-10-23", close: 108,
    verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "" } });
  var tX = mkTrade({ id: "t_draftX", createdAt: "2026-10-24T05:00:00.000Z", date: "2026-10-24", symbol: "NVDA",
    side: "buy", qty: 2, price: 108, currency: "USD", entryId: "e_draftX" });
  X.action.tradeIds = ["t_draftX"];
  function seed() {
    store.decision_journal_draft_v1 = JSON.stringify({
      doc: { v: 1, updatedAt: "2026-10-24T05:00:00.000Z", entries: [X], trades: [tX] }, savedAt: "2026-10-24T05:00:00.000Z" });
    S.pendingDoc = null;
    S.doc = null;          // เปิดหน้ามาแล้ว GET แรกล้ม → ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีอะไร
  }
  seed();
  var n0 = putCalls().length;
  failGet = 500;
  return P.load(true).then(function () {
    failGet = null;
    t("first load fails → no PUT, draft untouched, doc unknown", putCalls().length === n0 && !!draftObj() &&
      hasId(draftObj().entries, "e_draftX") && S.doc === null && S.syncState === "error");
    t("…and the page says a draft is waiting", /data-dj-retry="1"/.test(sec("djSummary")) && /ยังไม่ถึงเซิร์ฟเวอร์/.test(sec("djSummary")));
    // ผู้ใช้บันทึกรายการใหม่ (สำเนาสดตอน save โหลดได้แล้ว)
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ หลังโหลดล้ม", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () { return P._save(); });
  }, function (e) { failGet = null; throw e; }).then(function (ok) {
    var b = lastPut();
    t("save after a failed load: the PUT carries the draft entry + trade",
      ok === true && putCalls().length === n0 + 1 && hasId(b.entries, "e_draftX") && hasId(b.trades, "t_draftX"),
      b && b.entries.map(function (x) { return x.id; }));
    t("…and the new entry and the server's items",
      !!newEntryOf(b, function (x) { return x.context && x.context.event === "ทดสอบ หลังโหลดล้ม"; }) && fixtureIdsIn(b));
    t("draft cleared only after it reached the server", !store.decision_journal_draft_v1 && S.draft === null && S.pendingDoc === null &&
      S.syncState === "saved" && hasId(S.doc.entries, "e_draftX"));

    // แบบที่สอง: GET สดตอนบันทึกก็ล้มด้วย → ร่างที่เขียนใหม่ต้องยังมี X (ห้ามเขียนทับด้วย doc ที่ไม่มี X)
    seed();
    failGet = 500;
    return P.load(true).then(function () {
      fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ get ล้มสองรอบ", direction: "up", horizon: "30", action: "buy" });
      return P._previewRules().then(function () { return P._save(); });
    }).then(function (ok2) {
      var d = draftObj();
      t("GET fails at save too → no PUT, rewritten draft still has X + the new entry",
        ok2 === false && putCalls().length === n0 + 1 && !!d && hasId(d.entries, "e_draftX") && hasId(d.trades, "t_draftX") &&
        d.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ get ล้มสองรอบ"; }));
      failGet = null;
      return P.load(true);
    }).then(function () {
      var b2 = lastPut();
      t("next load re-sends both and clears the draft", putCalls().length === n0 + 2 && hasId(b2.entries, "e_draftX") &&
        b2.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ get ล้มสองรอบ"; }) && !store.decision_journal_draft_v1);
    }, function (e) { failGet = null; throw e; });
  }).then(function () {
    // แท็บอื่นเขียนร่างเพิ่มระหว่างที่หน้านี้กำลัง PUT → ห้ามลบร่างนั้น (ยังไม่ถึงเซิร์ฟเวอร์)
    var late = mkEntry({ id: "e_lateTab", createdAt: "2026-10-25T05:00:00.000Z", date: "2026-10-25", symbol: "NVDA",
      event: "จากอีกแท็บ", direction: "up", horizonDays: 7, action: "hold", asOfBar: "2026-10-23", close: 108,
      verdict: { compliance: "n/a", supports: [], opposes: [], rulesSay: "buy", why: "" } });
    win.fetch = function (url, init) {
      if (/^\/api\/portfolio\?doc=journal/.test(String(url)) && init && init.method === "PUT") {
        store.decision_journal_draft_v1 = JSON.stringify({
          doc: { v: 1, updatedAt: "2026-10-25T05:00:00.000Z", entries: [late], trades: [] }, savedAt: "2026-10-25T05:00:00.000Z" });
      }
      return BASE_FETCH(url, init);
    };
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ แท็บอื่น", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () { return P._save(); }).then(function (ok) {
      restoreFetch();
      var b = lastPut();
      t("draft written by another tab mid-PUT is kept (not in what was sent)", ok === true && !hasId(b.entries, "e_lateTab") &&
        !!draftObj() && hasId(draftObj().entries, "e_lateTab"));
      t("…saved state for this entry, but the waiting draft is still shown with retry",
        P._state.syncState === "saved" && /data-dj-retry="1"/.test(sec("djSummary")));
      clickAttr("data-dj-retry", "1");
      return flush();
    }, function (e) { restoreFetch(); throw e; }).then(function () {
      t("retry sends the other tab's draft and only then clears it", hasId(lastPut().entries, "e_lateTab") && !store.decision_journal_draft_v1);
    });
  });
});

section("an error after a successful PUT is not reported as not saved (Task 9 review fix)", function () {
  var S = P._state;
  var D = win.DecisionJournal;
  var realLive = D.liveEntries;
  var realErr = console.error;
  var logged = 0;
  var n = putCalls().length;
  win.fetch = function (url, init) {
    var p = BASE_FETCH(url, init);
    if (/^\/api\/portfolio\?doc=journal/.test(String(url)) && init && init.method === "PUT") {
      // PUT ผ่านแล้ว → การวาดหน้าหลังจากนั้นพัง
      return p.then(function (r) { D.liveEntries = function () { throw new Error("render boom"); }; return r; });
    }
    return p;
  };
  function undo() { restoreFetch(); D.liveEntries = realLive; console.error = realErr; }
  fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ วาดพัง", direction: "up", horizon: "30", action: "buy" });
  return P._previewRules().then(function () {
    console.error = function () { logged++; };
    return P._save();
  }).then(function (ok) {
    undo();
    t("render throws after a 200 PUT → save still resolves true", ok === true && putCalls().length === n + 1);
    t("…state says saved, no draft written, nothing pending", S.syncState === "saved" && S.syncNote === "บันทึกบนเซิร์ฟเวอร์แล้ว" &&
      !store.decision_journal_draft_v1 && S.pendingDoc === null && S.draft === null);
    t("…and the error is logged, not swallowed silently", logged >= 1);
    P.render();
    t("next render shows saved, not ยังไม่ถึงเซิร์ฟเวอร์", /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djSummary")) && !/ยังไม่ถึงเซิร์ฟเวอร์/.test(html()));
  }, function (e) { undo(); throw e; });
});

section("async completions do not rebuild the form while typing (Task 9 review fix)", function () {
  var S = P._state;
  var MARK = "<!--typing-marker-->";
  P.render();
  fillForm({ symbol: "NVDA", date: "2026-10-24", event: "กำลังพิม", direction: "up", horizon: "30", action: "buy" });
  doc.activeElement = doc.getElementById("djEvent");
  els.djRoot.innerHTML = html() + MARK;
  doc.getElementById("djSummary").innerHTML = "";
  function cleanup() { doc.activeElement = null; }
  return P.load(true).then(function () {
    t("load while typing: #djRoot not rebuilt", html().indexOf(MARK) >= 0);
    t("…summary updated in place (inner content only)", /ตรงกับเซิร์ฟเวอร์/.test(els.djSummary.innerHTML) &&
      /โหลดเมื่อ/.test(els.djSummary.innerHTML) && !/<section/.test(els.djSummary.innerHTML) && /<h2 id="djSummaryH"[^>]*>ภาพรวม<\/h2>/.test(els.djSummary.innerHTML));
    t("…typed text untouched", getVal("djEvent") === "กำลังพิม");
    return P._previewRules();
  }).then(function () {
    t("preview result lands in #djRulePanel without rebuilding", html().indexOf(MARK) >= 0 &&
      /ใช้ราคาปิด 2026-10-23/.test(els.djRulePanel.innerHTML) && els.djSaveBtn.disabled === false && els.djPreviewBtn.disabled === false);
    setVal("djAction", "");
    return P._save();
  }).then(function (ok) {
    t("refusal while typing shows in #djFormMsgBox", ok === false && html().indexOf(MARK) >= 0 && /ยังไม่ได้เลือก/.test(els.djFormMsgBox.innerHTML));
    setVal("djAction", "buy");
    return P._save();
  }).then(function (ok) {
    t("save completion while typing: status updated in place", ok === true && html().indexOf(MARK) >= 0 &&
      /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(els.djSaveStatus.innerHTML) && /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(els.djSummary.innerHTML) &&
      els.djSaveBtn.disabled === true && els.djFormMsgBox.innerHTML === "");
    t("…form chrome follows the reset form (trade option hidden)", /dj-hidden/.test(els.djWithTradeWrap.className || ""));
    cleanup();
    P.render();
    t("focus left the form → full render again", html().indexOf(MARK) < 0 && /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djSummary")) &&
      countOf(/<section id="dj/g) === 7);
  }).then(null, function (e) { cleanup(); throw e; });
});

section("draft written by another tab while this tab's save fails is kept (Task 9 review-2 fix)", function () {
  var S = P._state;
  JOURNAL = freshJournal();
  delete store.decision_journal_draft_v1;
  S.draft = null;
  S.pendingDoc = null;
  function lateEntry(id, ev) {
    return mkEntry({ id: id, createdAt: "2026-10-25T06:00:00.000Z", date: "2026-10-25", symbol: "NVDA",
      event: ev, direction: "up", horizonDays: 7, action: "hold", asOfBar: "2026-10-23", close: 108,
      verdict: { compliance: "n/a", supports: [], opposes: [], rulesSay: "buy", why: "" } });
  }
  function otherTabWrites(entry) {
    store.decision_journal_draft_v1 = JSON.stringify({
      doc: { v: 1, updatedAt: "2026-10-25T06:00:00.000Z", entries: [entry], trades: [] }, savedAt: "2026-10-25T06:00:00.000Z" });
  }
  function isJournal(url) { return /^\/api\/portfolio\?doc=journal/.test(String(url)); }
  var n0 = putCalls().length;
  // แบบ 1: แท็บอื่นเขียนร่างระหว่าง PUT แล้ว PUT ได้ 500
  win.fetch = function (url, init) {
    if (isJournal(url) && init && init.method === "PUT") otherTabWrites(lateEntry("e_lateFail", "จากอีกแท็บ ตอน PUT ล้ม"));
    return BASE_FETCH(url, init);
  };
  fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ PUT ล้ม แท็บอื่น", direction: "up", horizon: "30", action: "buy" });
  return P._previewRules().then(function () { failPut = 500; return P._save(); }).then(function (ok) {
    failPut = null;
    restoreFetch();
    var d = draftObj();
    t("PUT 500 while another tab wrote a draft → draft keeps the other tab's entry",
      ok === false && putCalls().length === n0 + 1 && !!d && hasId(d.entries, "e_lateFail"), d && d.entries.map(function (x) { return x.id; }));
    t("…and this tab's new entry", !!d && d.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ PUT ล้ม แท็บอื่น"; }));
    t("…the page shows draft kept, not saved", S.syncState === "draft" && /ยังไม่ถึงเซิร์ฟเวอร์/.test(sec("djSummary")) &&
      !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djSummary")) && hasId(S.doc.entries, "e_lateFail"));

    // แบบ 2: แท็บอื่นเขียนร่างระหว่าง GET สดตอนบันทึก แล้ว GET ได้ 500
    var armed = true;
    win.fetch = function (url, init) {
      var isGet = !(init && init.method && String(init.method).toUpperCase() !== "GET");
      if (armed && isJournal(url) && isGet) {
        armed = false;
        otherTabWrites(lateEntry("e_lateGetFail", "จากอีกแท็บ ตอน GET ล้ม"));
        failGet = 500;
      }
      return BASE_FETCH(url, init);
    };
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ GET ล้ม แท็บอื่น", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () { return P._save(); });
  }, function (e) { failPut = null; restoreFetch(); throw e; }).then(function (ok) {
    failGet = null;
    restoreFetch();
    var d = draftObj();
    t("GET 500 while another tab wrote a draft → draft keeps the other tab's entry",
      ok === false && putCalls().length === n0 + 1 && !!d && hasId(d.entries, "e_lateGetFail"), d && d.entries.map(function (x) { return x.id; }));
    t("…plus this tab's earlier and new entries (in-memory pending carried over)", !!d &&
      d.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ GET ล้ม แท็บอื่น"; }) &&
      d.entries.some(function (x) { return x.context && x.context.event === "ทดสอบ PUT ล้ม แท็บอื่น"; }));
    return P.load(true);
  }, function (e) { failGet = null; restoreFetch(); throw e; }).then(function () {
    var b = lastPut();
    t("next load sends everything and clears the draft", putCalls().length === n0 + 2 && hasId(b.entries, "e_lateFail") &&
      hasId(b.entries, "e_lateGetFail") && !store.decision_journal_draft_v1 && S.pendingDoc === null && S.syncState === "saved");
  });
});

section("failed first load + failed save: summary never passes the local draft off as server data (Task 9 review-2 fix)", function () {
  var S = P._state;
  var D = win.DecisionJournal;
  JOURNAL = freshJournal();
  delete store.decision_journal_draft_v1;
  S.draft = null;
  S.pendingDoc = null;
  S.doc = null;
  S.serverLoaded = false;    // เหมือนเปิดหน้าใหม่: ยังไม่เคยได้สำเนาจากเซิร์ฟเวอร์
  failGet = 500;
  return P.load(true).then(function () {
    t("first load fails → counts unknown (—)", entriesN() === "—" && tradesN() === null && !/\d/.test(entriesSub() || ""), [entriesN(), entriesSub()]);
    t("…alert says the server content is unknown", /ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีบันทึกอะไรบ้าง/.test(sec("djSummary")) &&
      !/โหลดได้ครั้งก่อน/.test(sec("djSummary")));
    fillForm({ symbol: "NVDA", date: "2026-10-24", event: "ทดสอบ โหลดล้ม บันทึกล้ม", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules().then(function () { return P._save(); });
  }).then(function (ok) {
    var sum = sec("djSummary");
    t("save with GET 500 → not saved, draft kept", ok === false && !!draftObj() && S.syncState === "draft" && /HTTP 500/.test(S.loadError || ""),
      [ok, S.syncState, S.loadError]);
    t("…summary does not say โหลดได้ครั้งก่อน", !/โหลดได้ครั้งก่อน/.test(sum) && /ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีบันทึกอะไรบ้าง/.test(sum));
    t("…the local count is not shown as the server total", entriesN() === "—" && tradesN() === null && !/\d/.test(entriesSub() || ""),
      [entriesN(), entriesSub()]);
    t("…it is labelled as local draft only", /เฉพาะร่างในเครื่องนี้: บันทึก 1 · ไม้จริง 0 — ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีอะไร/.test(sum));
    failGet = null;
    return P.load(true);
  }, function (e) { failGet = null; throw e; }).then(function () {
    var want = String(D.liveEntries(JOURNAL).length + 1);
    var sum = sec("djSummary");
    t("after the server is back: draft sent, real total shown", S.serverLoaded === true && S.syncState === "saved" &&
      !store.decision_journal_draft_v1 && entriesN() === want && !/เฉพาะร่างในเครื่องนี้/.test(sum),
      [entriesN(), want, S.syncState]);
  }, function (e) { failGet = null; throw e; });
});

// ============================================================
// Task 10 — ไทม์ไลน์บันทึก · ผลจริง +7/+30/+90 · ตัวกรอง · ลบ (ยืนยันก่อน)
// ============================================================
// HTML ของการ์ดบันทึกเดียว (<article> ไม่ซ้อนกัน)
function cardOf(id) {
  var h = html();
  var i = h.indexOf('data-dj-entry="' + id + '"');
  if (i < 0) return "";
  var start = h.lastIndexOf("<article", i);
  var end = h.indexOf("</article>", i);
  return h.slice(start, end < 0 ? h.length : end + 10);
}
function logIds() { return collectAttr("data-dj-entry"); }
function logCount() { return countOf(/data-dj-entry="/g); }
// ช่องผลจริงของช่วง h ในการ์ด (ในช่องมีแต่ <span> จึงจบที่ </div> ตัวแรก)
function hzCell(card, h) {
  var i = card.indexOf('data-hz="' + h + '"');
  if (i < 0) return "";
  var s = card.lastIndexOf("<div", i);
  return card.slice(s, card.indexOf("</div>", i) + 6);
}
function filterSel(key) {
  var h = sec("djLog");
  var i = h.indexOf('data-dj-filter="' + key + '"');
  if (i < 0) return "";
  return h.slice(h.lastIndexOf("<select", i), h.indexOf("</select>", i));
}
function setBarClose(sym, ymd, close) {
  BARS[sym].forEach(function (b) { if (b.date === ymd) { b.open = close; b.high = close; b.low = close; b.close = close; } });
}
function barClose(sym, ymd) {
  var b = BARS[sym].filter(function (x) { return x.date === ymd; })[0];
  return b ? b.close : null;
}
// เริ่มจากสำเนาเซิร์ฟเวอร์ (JOURNAL) ล้วน ๆ: ไม่มีร่าง · ไม่มี cache ราคา · ไม่มีผลเก่า · ไม่มีตัวกรอง
function freshLogPage() {
  var S = P._state;
  delete store.decision_journal_draft_v1;
  delete store.decision_journal_ohlc_v1;
  S.draft = null;
  S.pendingDoc = null;
  S.pricesBySymbol = {};
  S.outcomesById = {};
  if (S.priceErrBySymbol) S.priceErrBySymbol = {};
  S.filters = {};
  S.confirmDelId = null;
  fetchCalls.length = 0;
  return P.load(true);
}

section("log: timeline cards + outcomes (Task 10)", function () {
  var S = P._state;
  // แผน Task 10: BARS.NVDA มี 2026-08-31 ปิด 100 และ 2026-09-08 ปิด 103 — แท่งอื่นคงเดิม
  // (ค้างไว้ให้งานถัดไป: Task 11 ใช้ผล +7 ของ e_fix1 ชุดเดียวกัน)
  setBarClose("NVDA", "2026-09-08", 103);
  t("fixture: NVDA 2026-08-31 = 100 · 2026-09-08 = 103", barClose("NVDA", "2026-08-31") === 100 && barClose("NVDA", "2026-09-08") === 103);
  t("page API: _loadOutcomes / _deleteEntry / _setFilter", typeof P._loadOutcomes === "function" &&
    typeof P._deleteEntry === "function" && typeof P._setFilter === "function");
  JOURNAL = freshJournal();
  return freshLogPage().then(function () {
    return P._loadOutcomes();
  }).then(function () {
    t("cards rendered for live entries", logCount() === 2);
    t("cards live in djLog as <article class=\"dj-card …\">, newest first",
      logIds().join() === "e_fix2,e_fix1" && /<article class="dj-card[^"]*" data-dj-entry="e_fix1"/.test(sec("djLog")), logIds());
    var c1 = cardOf("e_fix1"), c2 = cardOf("e_fix2");
    // +7 จาก 2026-09-01 (อังคาร) = 2026-09-08 (อังคาร) · ref = ปิด 2026-08-31 ของชุดสด = 100
    // pct = (103 − 100) × 100 / 100 = +3.0 · US ณ 2026-10-25 12:00 ปิดถึง 2026-10-24 ≥ เป้า → scored
    // คาดลง แต่ +3.0 > +FLAT_BAND_PCT (2) → คาดผิด · ขายแล้วราคาขึ้น → ผลของการขาย ไม่ดี
    t("e_fix1 shows +7 = +3.0% and คาดผิด (predicted down, price up)", /\+3\.0%/.test(c1) && /คาดผิด/.test(c1));
    t("e_fix2 +90 pending shows รอ", /รอ/.test(c2));
    t("compliance pills", /แหกกฎ/.test(c1) && /ตามกฎ/.test(c2));
    t("compliance pill colours: แหกกฎ red · ตามกฎ green", /class="dj-pill is-bad">แหกกฎ</.test(c1) && /class="dj-pill is-good">ตามกฎ</.test(c2));
    var want1 = E.outcomes(JOURNAL.entries[0], BARS.NVDA, "2026-10-25T12:00");
    t("_state.outcomesById[id] = engine outcomes(entry, bars, nowBangkok)",
      !!S.outcomesById.e_fix1 && JSON.stringify(S.outcomesById.e_fix1) === JSON.stringify(want1) && !!S.outcomesById.e_fix2, S.outcomesById.e_fix1);
    t("+7 cell of e_fix1 is the own horizon (is-due) with +3.0% and the close 103.00",
      /is-due/.test(hzCell(c1, 7)) && /\+3\.0%/.test(hzCell(c1, 7)) && /103\.00/.test(hzCell(c1, 7)) && /2026-09-08/.test(hzCell(c1, 7)));
    t("+3.0% is outside the flat band → coloured up", /dj-up/.test(hzCell(c1, 7)));
    t("only the own horizon is marked", (c1.match(/is-due/g) || []).length === 1 && (c2.match(/is-due/g) || []).length === 1 && /is-due/.test(hzCell(c2, 90)));
    // +30 = 2026-10-01 (พฤหัส) ปิด 100 → (100 − 100) × 100 / 100 = 0.0% · +90 = 2026-11-30 ยังไม่ปิด → รอ
    t("e_fix1 +30 = 0.0% · +90 รอ (2026-11-30 not closed yet)",
      /0\.0%/.test(hzCell(c1, 30)) && /รอ/.test(hzCell(c1, 90)) && !/%/.test(hzCell(c1, 90)) && /2026-11-30/.test(hzCell(c1, 90)));
    // TH ณ 2026-10-25 12:00 ปิดถึง 2026-10-24 < 2026-10-27 (+7) → ทุกช่วง pending ไม่มีตัวเลข
    t("e_fix2: every horizon pending, no number, and the own result says ยังไม่ถึงกำหนด",
      [7, 30, 90].every(function (h) { return /รอ/.test(hzCell(c2, h)) && !/%/.test(hzCell(c2, h)); }) && /ยังไม่ถึงกำหนด/.test(c2));
    t("action result: ขาย then price up → ผลของการขาย ไม่ดี", /ผลของการขาย/.test(c1) && /class="dj-pill is-bad">ไม่ดี</.test(c1) && /ขายแล้วราคาขึ้น/.test(c1));
    t("card: date · symbol · action chip · view · event · feelings",
      /2026-09-01/.test(c1) && /NVDA/.test(c1) && /class="dj-act" data-hue="violet">ขาย</.test(c1) && /class="dj-act" data-hue="blue">ซื้อ</.test(c2) &&
      /คาดว่า/.test(c1) && /ลง/.test(c1) && /1 สัปดาห์/.test(c1) && /3 เดือน/.test(c2) &&
      /ข่าวร้าย ตลาดลง/.test(c1) && /class="dj-tag" data-hue="rose"><svg[^>]*>[\s\S]*?<\/svg>กลัว</.test(c1) &&
      /class="dj-tag" data-hue="teal"><svg[^>]*>[\s\S]*?<\/svg>นิ่ง</.test(c2));
    t("Model 7C บอกว่า: three condition chips + state + grade",
      /Model 7C บอกว่า/.test(c1) && /เหนือ SMA200</.test(c1) && /EMA12 เหนือ EMA26</.test(c1) && /ROC 63 วัน \+5\.0%</.test(c1) &&
      /dj-rchip is-good">ENTRY</.test(c1) && /เกรด C</.test(c1) && /จากราคาปิด 2026-08-31/.test(c1));
    t("condition chip colours follow the frozen verdict (sell on an uptrend: SMA200 + EMA red, ROC grey · buy on ENTRY: all green)",
      /class="dj-rchip is-bad">เหนือ SMA200</.test(c1) && /class="dj-rchip is-bad">EMA12 เหนือ EMA26</.test(c1) && /class="dj-rchip is-muted">ROC 63 วัน/.test(c1) &&
      /class="dj-rchip is-good">เหนือ SMA200</.test(c2) && /class="dj-rchip is-good">EMA12 เหนือ EMA26</.test(c2) && /class="dj-rchip is-good">ROC 63 วัน/.test(c2));
    t("frozen why shown", /→ ENTRY · ยังเป็นขาขึ้น/.test(c1));
    t("ref close + as-of bar shown for an eyeball check", /ราคาตั้งต้น 100\.00 \(2026-08-31\)/.test(c1) && /ราคาถึง 2026-10-23/.test(c1));
    // fixture ไม่มีราคา PTT.BK (0 แท่ง) → บอกตรง ๆ ว่ายังไม่มีราคา ไม่ปล่อยให้ "—" โผล่มาเงียบ ๆ ทีหลัง
    t("symbol with no price data says so on its card (only there)", /ยังไม่มีราคาปิดของ PTT\.BK/.test(c2) && !/ยังไม่มีราคาปิดของ/.test(c1));
    t("delete button on every card, no confirm before a click",
      /data-dj-del="e_fix1"/.test(c1) && /data-dj-del="e_fix2"/.test(c2) && !/data-dj-del-confirm=/.test(html()));
    t("no lesson block when not reviewed", !/บทเรียน/.test(c1));
    t("no NaN/undefined, advisory words or money in titles", !LEAK.test(html()) && !ADVISORY_TH.test(html()) && !ADVISORY_EN.test(html()) &&
      !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()), (LEAK.exec(html()) || [])[0]);
  });
});

section("log: filters (Task 10)", function () {
  var D = win.DecisionJournal;
  t("four filter selects in djLog", ["symbol", "feeling", "compliance", "action"].every(function (k) {
    return new RegExp('<select[^>]*data-dj-filter="' + k + '"').test(sec("djLog"));
  }));
  t("filters have visible labels", (sec("djLog").match(/<label class="dj-field-l" for="djFilter_/g) || []).length === 4);
  t("symbol options = symbols of live entries", /<option value="NVDA"/.test(filterSel("symbol")) && /<option value="PTT\.BK"/.test(filterSel("symbol")) &&
    (filterSel("symbol").match(/<option value="[^"]+"/g) || []).length === 2);
  t("feeling options from engine FEELINGS", D.FEELINGS.every(function (f) { return filterSel("feeling").indexOf('value="' + f.key + '">' + f.thai) >= 0; }));
  t("compliance options", /value="per-rule">ตามกฎ/.test(filterSel("compliance")) && /value="against">แหกกฎ/.test(filterSel("compliance")) &&
    /value="unknown">ตัดสินไม่ได้/.test(filterSel("compliance")) && /value="n\/a">/.test(filterSel("compliance")));
  t("action options from engine ACTIONS", D.ACTIONS.every(function (a) { return filterSel("action").indexOf('value="' + a.key + '">' + a.thai) >= 0; }));
  t("filter by symbol hides others", (changeAttr("data-dj-filter", "symbol", "PTT.BK"), logCount() === 1));
  t("…the remaining card is PTT.BK and the count says 1 of 2", logIds().join() === "e_fix2" && /แสดง 1 จาก 2/.test(sec("djLog")));
  t("…the chosen option stays selected, _state.filters records it",
    /<option value="PTT\.BK" selected/.test(filterSel("symbol")) && P._state.filters.symbol === "PTT.BK");
  changeAttr("data-dj-filter", "symbol", "");
  t("clearing the symbol filter shows both", logCount() === 2 && !P._state.filters.symbol);
  changeAttr("data-dj-filter", "feeling", "fear");
  t("feeling fear → e_fix1 only", logIds().join() === "e_fix1");
  changeAttr("data-dj-filter", "feeling", "");
  changeAttr("data-dj-filter", "compliance", "per-rule");
  t("compliance per-rule → e_fix2 only", logIds().join() === "e_fix2");
  changeAttr("data-dj-filter", "compliance", "against");
  t("compliance against → e_fix1 only", logIds().join() === "e_fix1");
  changeAttr("data-dj-filter", "action", "buy");
  t("against + buy → no cards, says so, offers a clear button",
    logCount() === 0 && /ไม่มีบันทึกที่ตรงกับตัวกรอง/.test(sec("djLog")) && /data-dj-filter-clear="1"/.test(sec("djLog")));
  clickAttr("data-dj-filter-clear", "1");
  t("clear button resets every filter", logCount() === 2 && Object.keys(P._state.filters).every(function (k) { return !P._state.filters[k]; }));
  t("no clear button when nothing is filtered", !/data-dj-filter-clear=/.test(html()));
  P._setFilter("action", "sell");
  t("_setFilter(key, value) works directly", logIds().join() === "e_fix1");
  P._setFilter("bogus", "x");
  t("unknown filter key ignored", logIds().join() === "e_fix1" && !Object.prototype.hasOwnProperty.call(P._state.filters, "bogus"));
  P._setFilter("action", "");
  t("back to both", logCount() === 2);
  return null;
});

section("log: delete with confirm (Task 10)", function () {
  var S = P._state;
  var n0 = putCalls().length;
  clickAttr("data-dj-del", "e_fix1");
  t("first click shows a confirm step, nothing sent, card still there",
    /data-dj-del-confirm="e_fix1"/.test(cardOf("e_fix1")) && putCalls().length === n0 && logCount() === 2);
  t("confirm says what happens (gone everywhere, real trades kept)", /ทุกเครื่อง/.test(cardOf("e_fix1")) && /ไม้จริง/.test(cardOf("e_fix1")));
  t("only that card asks for confirmation", !/data-dj-del-confirm=/.test(cardOf("e_fix2")));
  clickAttr("data-dj-del-cancel", "e_fix1");
  t("cancel hides the confirm, nothing sent", !/data-dj-del-confirm=/.test(html()) && putCalls().length === n0 && logCount() === 2);
  t("delete requires confirm then tombstones and PUTs", (function () {
    clickAttr("data-dj-del", "e_fix1");
    var confirmShown = /data-dj-del-confirm="e_fix1"/.test(html());
    clickAttr("data-dj-del-confirm", "e_fix1");
    return confirmShown;
  })());
  return flush().then(function () {
    var put = lastPut();
    var e1 = put.entries.filter(function (x) { return x.id === "e_fix1"; })[0];
    t("deleted entry kept as tombstone in PUT, hidden from log", !!e1.deletedAt && logCount() === 1);
    var all = putCalls();
    var iPut = fetchCalls.lastIndexOf(all[all.length - 1]);
    t("exactly one PUT to ?doc=journal, right after a fresh GET", all.length === n0 + 1 && /\?doc=journal/.test(all[all.length - 1].url) &&
      fetchCalls[iPut - 1].method === "GET" && /^\/api\/portfolio\?doc=journal/.test(fetchCalls[iPut - 1].url));
    t("tombstone keeps only the merge keys and passes itemProblems",
      Object.keys(e1).sort().join() === "createdAt,date,deletedAt,id,symbol,updatedAt" && win.DecisionJournal.itemProblems(e1).length === 0, Object.keys(e1));
    var e2 = put.entries.filter(function (x) { return x.id === "e_fix2"; })[0];
    t("the other entry and every trade untouched", !!e2 && !e2.deletedAt && put.trades.length === 2 && put.trades.every(function (x) { return !x.deletedAt; }));
    t("saved on the server after delete", S.syncState === "saved" && /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djSummary")) && entriesN() === "1");
    t("ohlc fetched at most once per symbol with concurrency pool",
      fetchCalls.filter(function (c) { return /\/api\/ohlc\?symbol=NVDA/.test(c.url); }).length === 1);
    // ช่วงราคาที่ดึง = วันที่บันทึกเก่าสุดของสัญลักษณ์นั้น − MAX_STALE_DAYS (7): 2026-09-01 − 7 = 2026-08-25 · 2026-10-20 − 7 = 2026-10-13
    t("ohlc start = earliest entry date of that symbol − MAX_STALE_DAYS",
      ohlcCalls("NVDA").length === 1 && ohlcCalls("NVDA")[0].url.indexOf("start=2026-08-25&") > 0 &&
      ohlcCalls("PTT.BK").length === 1 && ohlcCalls("PTT.BK")[0].url.indexOf("start=2026-10-13&") > 0 && E.MAX_STALE_DAYS === 7,
      fetchCalls.filter(function (c) { return /\/api\/ohlc/.test(c.url); }).map(function (c) { return c.url; }));
    return P._deleteEntry("e_nope");
  }).then(function (ok) {
    var n1 = putCalls().length;
    t("_deleteEntry(unknown id) → false, nothing sent", ok === false && putCalls().length === n1);
    // ลบตอนเซิร์ฟเวอร์ล่ม → tombstone อยู่ในร่าง รายการซ่อน และบอกตรง ๆ ว่ายังไม่ถึงเซิร์ฟเวอร์
    failPut = 500;
    clickAttr("data-dj-del", "e_fix2");
    clickAttr("data-dj-del-confirm", "e_fix2");
    return flush();
  }).then(function () {
    failPut = null;
    var d = draftObj();
    var t2 = d ? d.entries.filter(function (x) { return x.id === "e_fix2"; })[0] : null;
    t("delete with PUT 500 → tombstone kept in the draft, entry hidden, honest status",
      !!t2 && !!t2.deletedAt && logCount() === 0 && S.syncState === "draft" && !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djSummary")));
    t("empty log says so (no filter row)", /ยังไม่มีบันทึก/.test(sec("djLog")) && !/data-dj-filter=/.test(sec("djLog")));
    return P.load(true);
  }, function (e) { failPut = null; throw e; }).then(function () {
    var b = lastPut();
    var t2 = b.entries.filter(function (x) { return x.id === "e_fix2"; })[0];
    t("next load re-sends the tombstone and clears the draft", !!t2 && !!t2.deletedAt && !store.decision_journal_draft_v1 && logCount() === 0);
  });
});

section("log: horizons come from H.status / H.pct only · ทรงตัว band from the engine (Task 10)", function () {
  var D = win.DecisionJournal;
  var realOutcomes = D.outcomes;
  JOURNAL = freshJournal();
  return freshLogPage().then(function () {
    // ตัวปลอม: pending ที่มี date/close/pct ปนมา (ห้ามแสดง) · no-data · scored ติดลบ · คาด/ผล = flat
    D.outcomes = function (entry) {
      if (entry.id !== "e_fix1") return realOutcomes.apply(null, arguments);
      return { refClose: 100, refSource: "fresh", priceBasisChanged: true, lastClosedBar: "2026-10-23", dueDate: "2026-09-08",
        horizons: {
          "7": { target: "2026-09-08", status: "pending", date: "2026-09-08", close: 155.5, pct: 55.5 },
          "30": { target: "2026-10-01", status: "no-data", date: null, close: null, pct: null },
          "90": { target: "2026-11-30", status: "scored", date: "2026-11-27", close: 95.74, pct: -4.26 }
        },
        predicted: "flat", actionResult: "flat" };
    };
    return P._loadOutcomes();
  }).then(function () {
    D.outcomes = realOutcomes;
    var c1 = cardOf("e_fix1");
    t("pending → รอ; the stray date/close/pct are not shown", /รอ/.test(hzCell(c1, 7)) && !/55\.5|155\.50/.test(c1));
    t("no-data → — (no number)", /—/.test(hzCell(c1, 30)) && !/%/.test(hzCell(c1, 30)) && /ไม่มีราคา/.test(hzCell(c1, 30)));
    t("scored → pct from H.pct, red for a fall outside the band", /−4\.3%/.test(hzCell(c1, 90)) && /dj-down/.test(hzCell(c1, 90)) && /95\.74/.test(hzCell(c1, 90)));
    t("priceBasisChanged note", /ราคาย้อนหลังถูกปรับ \(เช่น แตกพาร์\) เทียบจากชุดราคาปัจจุบัน/.test(c1));
    t("flat prediction + flat action result say ทรงตัว with ±FLAT_BAND_PCT% read from the engine",
      /class="dj-pill is-muted">ทรงตัว</.test(c1) && c1.indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0 && D.FLAT_BAND_PCT === 2 && /ผลของการขาย/.test(c1));
    var saved = D.FLAT_BAND_PCT;
    D.FLAT_BAND_PCT = 4.5;
    P.render();
    var m = cardOf("e_fix1");
    t("mutated FLAT_BAND_PCT flows into the log copy (and the colour band)", m.indexOf("±4.5%") >= 0 && m.indexOf("±2%") < 0 && !/dj-down/.test(hzCell(m, 90)));
    D.FLAT_BAND_PCT = saved;
    P.render();
    t("constant restored", cardOf("e_fix1").indexOf("±2%") >= 0);
    // HORIZONS เปลี่ยน → ช่องตามค่าคงที่ ช่วงที่ไม่มีในผล = — ไม่ใช่ undefined
    var savedH = D.HORIZONS;
    D.HORIZONS = [5, 60];
    P.render();
    var h2 = cardOf("e_fix1");
    t("horizon cells follow HORIZONS; a horizon missing from the outcome shows —",
      /data-hz="5"/.test(h2) && /data-hz="60"/.test(h2) && !/data-hz="90"/.test(h2) && /—/.test(hzCell(h2, 5)) && !LEAK.test(html()));
    D.HORIZONS = savedH;
    P.render();
  }, function (e) { D.outcomes = realOutcomes; throw e; });
});

section("log: loading · buy-back line · price fetch failure is honest (Task 10)", function () {
  var S = P._state;
  JOURNAL = freshJournal();
  // e_fix1 (ขาย 2026-09-01) ผูกไม้ขาย 2 @100 และไม้ซื้อกลับ 2 @104 (2026-09-04)
  // → (104 − 100) × 100 / 100 = +4.0% · 104 − 100 = +$4.00 ต่อหน่วย
  JOURNAL.entries[0].action.tradeIds = ["t_sell1", "t_back1"];
  JOURNAL.trades.push(mkTrade({ id: "t_sell1", createdAt: "2026-09-01T03:00:00.000Z", date: "2026-09-01", symbol: "NVDA", side: "sell", qty: 2, price: 100, currency: "USD", entryId: "e_fix1" }));
  JOURNAL.trades.push(mkTrade({ id: "t_back1", createdAt: "2026-09-04T03:00:00.000Z", date: "2026-09-04", symbol: "NVDA", side: "buy", qty: 2, price: 104, currency: "USD", entryId: "e_fix1" }));
  routeOhlc({
    NVDA: function () { return new Promise(function (r) { setTimeout(r, 80); }).then(function () { return resp(200, { bars: BARS.NVDA, sourceType: "LIVE" }); }); },
    "PTT.BK": function () { return resp(500, { error: "upstream down" }); }
  });
  var loading = freshLogPage();
  return new Promise(function (r) { setTimeout(r, 30); }).then(function () {
    t("while prices load the card says so (no blank, no fake number)", /กำลังดึงราคา/.test(cardOf("e_fix1")) && !/data-hz=/.test(cardOf("e_fix1")));
    return loading;
  }).then(function () {
    restoreFetch();
    var c1 = cardOf("e_fix1"), c2 = cardOf("e_fix2");
    t("buy-back line: ซื้อกลับแพงกว่าที่ขาย +4.0% (+$4.00 ต่อหน่วย)", /ซื้อกลับแพงกว่าที่ขาย \+4\.0% \(\+\$4\.00 ต่อหน่วย\)/.test(c1), c1);
    t("buying back higher is red", /class="dj-buyback is-bad"/.test(c1));
    t("no buy-back line on a buy entry", !/ซื้อกลับ/.test(c2));
    t("price fetch failure → card says so with the status, no fake outcome",
      /ดึงราคาไม่สำเร็จ/.test(c2) && /HTTP 500/.test(c2) && !/data-hz=/.test(c2) && !S.outcomesById.e_fix2);
    t("…with a retry button", /data-dj-outcomes-retry="1"/.test(c2));
    t("the other symbol is unaffected", /\+3\.0%/.test(c1));
    clickAttr("data-dj-outcomes-retry", "1");
    return flush();
  }, function (e) { restoreFetch(); throw e; }).then(function () {
    var c2 = cardOf("e_fix2");
    t("retry after recovery → outcomes shown, error gone", !/ดึงราคาไม่สำเร็จ/.test(c2) && /รอ/.test(hzCell(c2, 90)) && !!S.outcomesById.e_fix2);
  });
});

section("log: lesson shown when reviewed (Task 10)", function () {
  JOURNAL = freshJournal();
  JOURNAL.entries[0].review = { reviewedAt: "2026-09-10T03:00:00.000Z", selfVerdict: "wrong", lesson: "ขายเพราะกลัว แล้วเด้ง" };
  return freshLogPage().then(function () {
    var c1 = cardOf("e_fix1");
    t("lesson + self verdict on the card", /บทเรียน/.test(c1) && /ขายเพราะกลัว แล้วเด้ง/.test(c1) && /ตัดสินใจผิด/.test(c1));
    t("not on the unreviewed card", !/บทเรียน/.test(cardOf("e_fix2")));
  });
});

section("log: ohlc pool — once per symbol, at most 4 in flight (Task 10)", function () {
  var S = P._state;
  var syms = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"];
  JOURNAL = freshJournal();
  JOURNAL.entries = [];
  JOURNAL.trades = [];
  syms.forEach(function (s) {
    [1, 2].forEach(function (k) {
      JOURNAL.entries.push(mkEntry({ id: "e_pool_" + s + k, createdAt: "2026-10-0" + k + "T03:00:00.000Z", date: "2026-10-0" + k, symbol: s,
        direction: "up", horizonDays: 7, action: "hold", asOfBar: "2026-09-30", close: 100,
        verdict: { compliance: "n/a", supports: [], opposes: [], rulesSay: "none", why: "" } }));
    });
  });
  var inflight = 0, maxInflight = 0, routes = {};
  syms.forEach(function (s) {
    routes[s] = function () {
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      return new Promise(function (r) { setTimeout(r, 15); }).then(function () {
        inflight--;
        return resp(200, { bars: BARS.NVDA, sourceType: "LIVE" });
      });
    };
  });
  routeOhlc(routes);
  return freshLogPage().then(function () {
    restoreFetch();
    t("12 entries over 6 symbols rendered", logCount() === 12);
    t("each symbol fetched exactly once (two entries share one fetch)", syms.every(function (s) { return ohlcCalls(s).length === 1; }),
      syms.map(function (s) { return ohlcCalls(s).length; }));
    // วันที่เก่าสุดของแต่ละสัญลักษณ์ 2026-10-01 − 7 = 2026-09-24
    t("start = earliest entry of that symbol − MAX_STALE_DAYS", syms.every(function (s) { return ohlcCalls(s)[0].url.indexOf("start=2026-09-24&") > 0; }));
    t("never more than 4 requests in flight (page's own pool)", maxInflight === 4, maxInflight);
    t("every entry got an outcome", syms.every(function (s) { return !!S.outcomesById["e_pool_" + s + "1"] && !!S.outcomesById["e_pool_" + s + "2"]; }));
    var calls = [];
    win.mapWithConcurrency = function (items, limit, worker) {
      calls.push({ n: items.length, limit: limit });
      return Promise.all(items.map(function (x, i) { return worker(x, i); }));
    };
    S.pricesBySymbol = {};
    delete store.decision_journal_ohlc_v1;
    return P._loadOutcomes().then(function () {
      delete win.mapWithConcurrency;
      t("uses window.mapWithConcurrency(items, 4, worker) when present (api-auth.js)", calls.length === 1 && calls[0].limit === 4 && calls[0].n === 6, calls);
    }, function (e) { delete win.mapWithConcurrency; throw e; });
  }, function (e) { restoreFetch(); throw e; }).then(function () {
    JOURNAL = freshJournal();
    return freshLogPage();
  });
});

section("log: CSS (Task 10)", function () {
  var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
  t("CSS: log card, horizon grid, own-horizon and filters styled",
    /\.dj-entry\b/.test(css) && /\.dj-hzs\s*\{[^}]*grid-template-columns/.test(css) && /\.dj-hz\.is-due\s*\{/.test(css) && /\.dj-filters\s*\{/.test(css));
  t("CSS: horizon values are tabular-nums and right-aligned", /\.dj-hz-v\s*\{[^}]*tabular-nums[^}]*\}/.test(css) && /\.dj-hz-v\s*\{[^}]*text-align:\s*right/.test(css));
  var i = css.indexOf("@media (max-width: 600px)");
  var blk = i < 0 ? "" : css.slice(i);
  t("CSS: mobile filters drop to two columns", /\.dj-filters\s*\{[^}]*grid-template-columns:\s*repeat\(2/.test(blk));
  t("CSS: long event text wraps (no horizontal page scroll)", /\.dj-entry-event\s*\{[^}]*overflow-wrap:\s*anywhere/.test(css));
  return null;
});

// ============================================================
// Task 11 — คิวทบทวน (ถึงกำหนดทบทวน)
// ============================================================
// HTML ของการ์ดทบทวนเดียว (<article data-dj-review> ไม่ซ้อนกัน)
function reviewCard(id) {
  var h = html();
  var i = h.indexOf('data-dj-review="' + id + '"');
  if (i < 0) return "";
  var start = h.lastIndexOf("<article", i);
  var end = h.indexOf("</article>", i);
  return h.slice(start, end < 0 ? h.length : end + 10);
}
function reviewIds() { return collectAttr("data-dj-review"); }
function reviewCount() { return countOf(/data-dj-review="/g); }
function textOf(s) { return String(s).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " "); }
function reviewHidden() { return /<section id="djReview" class="dj-block[^"]*\bdj-hidden\b/.test(html()); }
function entryIn(body, id) { return (body ? body.entries : []).filter(function (x) { return x && x.id === id; })[0] || null; }

section("review (Task 11)", function () {
  var S = P._state;
  var D = win.DecisionJournal;
  t("page API: _saveReview", typeof P._saveReview === "function");
  JOURNAL = freshJournal();
  var before = JSON.parse(JSON.stringify(JOURNAL.entries[0]));
  // Task 10 ตั้ง NVDA 2026-09-08 = 103 ไว้แล้ว (ชุดเดียวกัน)
  t("fixture: NVDA 2026-08-31 = 100 · 2026-09-08 = 103", barClose("NVDA", "2026-08-31") === 100 && barClose("NVDA", "2026-09-08") === 103);
  return freshLogPage().then(function () {
    // เวลา fixture 2026-10-25T12:00
    //   e_fix1: +7 จาก 2026-09-01 = 2026-09-08 · US ปิดถึง 2026-10-24 ≥ เป้า → scored → ถึงกำหนด
    //   e_fix2: +90 จาก 2026-10-20 = 2027-01-18 > cutoff → pending → ยังไม่ถึงกำหนด
    t("review queue lists only due entries", countOf(/data-dj-review="/g) === 1 && /data-dj-review="e_fix1"/.test(html()), reviewIds());
    t("summary says รอทบทวน 1", /รอทบทวน<\/[^>]+>\s*<[^>]+>1/.test(html()) || /รอทบทวน 1/.test(html()));
    t("summary: รอทบทวน 1 on the first tile, and the callout above the tiles links to #djReview",
      dueTileN() === "1" && sec("djSummary").indexOf('class="dj-due gc-card gc-strip gc-warning"') >= 0 &&
      sec("djSummary").indexOf('class="dj-due gc-card gc-strip gc-warning"') < sec("djSummary").indexOf('class="dj-tiles"') &&
      /<a [^>]*href="#djReview"[^>]*>[\s\S]*รอทบทวน 1 รายการ/.test(sec("djSummary")), entriesSub());
    t("review section visible and the card lives in djReview", !reviewHidden() && /data-dj-review="e_fix1"/.test(sec("djReview")));
    t("review card is not a log card (log still counts 2)", logCount() === 2 && !/data-dj-entry=/.test(reviewCard("e_fix1")));
    var r = reviewCard("e_fix1"), rt = textOf(r);
    t("card: date · symbol · action · compliance pill · due date",
      /2026-09-01/.test(r) && /NVDA/.test(r) && /class="dj-act" data-hue="violet">ขาย</.test(r) && /class="dj-pill is-bad">แหกกฎ</.test(r) && /2026-09-08/.test(rt));
    t("card: what was thought (direction + horizon, event, feelings)",
      /คาดว่าราคาจะลง ภายใน 1 สัปดาห์/.test(rt) && /ข่าวร้าย ตลาดลง/.test(r) && /class="dj-tag" data-hue="rose"><svg[^>]*>[\s\S]*?<\/svg>กลัว</.test(r));
    t("card: Model 7C บอกว่า chips + frozen why", /Model 7C บอกว่า/.test(r) && /class="dj-rchip is-bad">เหนือ SMA200/.test(r) && /ยังเป็นขาขึ้น/.test(r));
    // ref = ปิด 2026-08-31 = 100 · ที่กำหนด = ปิด 2026-09-08 = 103 · (103 − 100) × 100 / 100 = +3.0
    t("price line: ราคาตอนนั้น 100.00 → ที่กำหนด 103.00 (+3.0%)", /ราคาตอนนั้น 100\.00 → ที่กำหนด 103\.00 \(\+3\.0%\)/.test(rt), rt);
    t("price line names both bars (2026-08-31 → 2026-09-08)", /2026-08-31/.test(rt) && /2026-09-08/.test(rt));
    // ราคาปิดล่าสุด = 2026-10-23 ปิด 108 (RISE8 ตัวสุดท้าย) — ราคาตลาด ไม่ใช่เงินส่วนตัว
    t("latest close shown for context (no extra % computed by the page)", /ล่าสุด 108\.00 \(2026-10-23\)/.test(rt), rt);
    t("+3.0% is coloured up", /class="dj-up"[^>]*>\(\+3\.0%\)/.test(r));
    t("auto result from outcomes(): คาดผิด + ผลของการขาย ไม่ดี",
      /class="dj-pill is-bad">คาดผิด</.test(r) && /ผลของการขาย/.test(r) && /class="dj-pill is-bad">ไม่ดี</.test(r));
    t("lesson textarea with a visible label", /<textarea id="djLesson-e_fix1"/.test(r) && /<label[^>]*for="djLesson-e_fix1"[^>]*>บทเรียน/.test(r));
    t("three self-verdict buttons + one save button",
      ["right", "wrong", "mixed"].every(function (k) { return new RegExp('<button type="button"[^>]*data-dj-review-verdict="e_fix1:' + k + '"').test(r); }) &&
      /<button type="button"[^>]*data-dj-review-save="e_fix1"/.test(r) && (r.match(/dj-btn-primary/g) || []).length === 1);
    t("verdict buttons read ตัดสินใจถูก / ตัดสินใจผิด / ก้ำกึ่ง and none is pressed yet",
      /ตัดสินใจถูก/.test(r) && /ตัดสินใจผิด/.test(r) && /ก้ำกึ่ง/.test(r) && !/aria-pressed="true"/.test(r));
    t("no NaN/undefined, advisory words or money in titles",
      !LEAK.test(html()) && !ADVISORY_TH.test(html()) && !ADVISORY_EN.test(html()) && !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()),
      (LEAK.exec(html()) || [])[0]);

    // บันทึกโดยยังไม่เลือกถูก/ผิด/ก้ำกึ่ง → ไม่ส่ง และบอกเหตุผลที่การ์ดนั้น
    var n0 = putCalls().length;
    clickAttr("data-dj-review-save", "e_fix1");
    return flush().then(function () {
      t("save without a self-verdict → nothing sent, the card says why",
        putCalls().length === n0 && /เลือกก่อน/.test(reviewCard("e_fix1")) && reviewCount() === 1);

      // ขั้นตามแผน
      setVal("djLesson-e_fix1", "ขายเพราะกลัว แล้วเด้ง"); clickAttr("data-dj-review-verdict", "e_fix1:wrong");
      var r2 = reviewCard("e_fix1");
      t("chosen verdict is pressed (aria-pressed) and the typed lesson survives the re-render",
        /aria-pressed="true"[^>]*data-dj-review-verdict="e_fix1:wrong"/.test(r2) && (r2.match(/aria-pressed="true"/g) || []).length === 1 &&
        />ขายเพราะกลัว แล้วเด้ง<\/textarea>/.test(r2) && !/เลือกก่อน/.test(r2));
      clickAttr("data-dj-review-save", "e_fix1");
      return flush();
    }).then(function () {
      var e1 = lastPut().entries.filter(function (x) { return x.id === "e_fix1"; })[0];
      t("review saved with stamp, verdict, lesson; frozen fields untouched", e1.review.reviewedAt && e1.review.selfVerdict === "wrong" && e1.review.lesson === "ขายเพราะกลัว แล้วเด้ง" && e1.rules.asOfDate === "2026-08-31" && e1.verdict.compliance === "against");
      t("queue empties and log card shows the lesson", countOf(/data-dj-review="/g) === 0 && /ขายเพราะกลัว แล้วเด้ง/.test(cardOf("e_fix1")));
      // ช่องที่แช่แข็งตามสเปก §5.1 ต้องเหมือนเดิมทุกตัวอักษร
      var frozen = ["id", "createdAt", "date", "symbol", "label", "context", "view", "action", "rules", "verdict"];
      t("every frozen field byte-identical to the stored entry", frozen.every(function (k) { return JSON.stringify(e1[k]) === JSON.stringify(before[k]); }),
        frozen.filter(function (k) { return JSON.stringify(e1[k]) !== JSON.stringify(before[k]); }));
      t("updatedAt bumped (merge picks this copy), reviewedAt is an ISO stamp",
        isIso(e1.updatedAt) && e1.updatedAt > before.updatedAt && isIso(e1.review.reviewedAt) && e1.review.reviewedAt === e1.updatedAt);
      t("reviewed entry passes the server rules", D.itemProblems(e1).length === 0);
      t("the other entry and every trade untouched",
        JSON.stringify(entryIn(lastPut(), "e_fix2")) === JSON.stringify(JOURNAL.entries[1]) && lastPut().trades.length === 2);
      var all = putCalls();
      var iPut = fetchCalls.lastIndexOf(all[all.length - 1]);
      t("one PUT to ?doc=journal right after a fresh GET", all.length === n0 + 1 && /\?doc=journal/.test(all[all.length - 1].url) &&
        fetchCalls[iPut - 1].method === "GET" && /^\/api\/portfolio\?doc=journal/.test(fetchCalls[iPut - 1].url));
      t("log card: lesson + ตัดสินใจผิด + ทบทวนแล้ว", /ตัดสินใจผิด/.test(cardOf("e_fix1")) && /ทบทวนแล้ว/.test(cardOf("e_fix1")));
      t("summary: รอทบทวน 0, no callout, saved on server",
        dueTileN() === "0" && !/href="#djReview"/.test(sec("djSummary")) && S.syncState === "saved" && /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djSummary")));
      t("right after saving, the review section says what was saved (not hidden yet)",
        !reviewHidden() && /ทบทวน NVDA · 2026-09-01/.test(textOf(sec("djReview"))) && /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djReview")));
      // เซิร์ฟเวอร์จำสิ่งที่ PUT ไปแล้ว → เปิดหน้าใหม่ไม่มีอะไรรอทบทวน → section ซ่อน (หัวข้อยังอยู่ใน DOM)
      JOURNAL = JSON.parse(JSON.stringify(lastPut()));
      return freshLogPage();
    }).then(function () {
      t("nothing due → djReview hidden with dj-hidden (heading kept)", reviewHidden() && reviewCount() === 0 && /ถึงกำหนดทบทวน/.test(sec("djReview")));
      t("…and the summary still says รอทบทวน 0", dueTileN() === "0", entriesSub());
      t("a reviewed entry from the server is never due again", !D.reviewDue(entryIn(JOURNAL, "e_fix1"), S.outcomesById.e_fix1) && !!S.outcomesById.e_fix1);
    });
  });
});

section("review: guards and failures (Task 11)", function () {
  var S = P._state;
  JOURNAL = freshJournal();
  return freshLogPage().then(function () {
    var n0 = putCalls().length;
    return P._saveReview("e_nope", { selfVerdict: "wrong", lesson: "x" }).then(function (ok) {
      t("_saveReview(unknown id) → false, nothing sent", ok === false && putCalls().length === n0);
      return P._saveReview("e_fix1", { selfVerdict: "maybe", lesson: "x" });
    }).then(function (ok) {
      t("_saveReview with an unknown self-verdict → false, nothing sent, says why",
        ok === false && putCalls().length === n0 && /เลือกก่อน/.test(reviewCard("e_fix1")));
      // ยังไม่ถึงกำหนด (pending) → ไม่ให้ทบทวนล่วงหน้า (คิวมาจาก reviewDue ของเอนจินเท่านั้น)
      return P._saveReview("e_fix2", { selfVerdict: "right", lesson: "เร็วไป" });
    }).then(function (ok) {
      t("_saveReview on an entry that is not due → false, nothing sent", ok === false && putCalls().length === n0);
      failPut = 500;
      return P._saveReview("e_fix1", { selfVerdict: "mixed", lesson: "  ครึ่ง ๆ  " });
    }).then(function (ok) {
      failPut = null;
      var d = draftObj();
      var e1 = d ? entryIn(d, "e_fix1") : null;
      t("PUT 500 → false, the review is kept in the local draft (lesson trimmed)",
        ok === false && !!e1 && e1.review.selfVerdict === "mixed" && e1.review.lesson === "ครึ่ง ๆ" && !!e1.review.reviewedAt);
      t("…honest status: draft, never 'saved', in the summary and in the review section",
        S.syncState === "draft" && !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()) && /ยังไม่ถึงเซิร์ฟเวอร์/.test(sec("djReview")));
      t("…the entry leaves the queue (the review exists locally) and the log shows it", reviewCount() === 0 && /ครึ่ง ๆ/.test(cardOf("e_fix1")) && /ก้ำกึ่ง/.test(cardOf("e_fix1")));
      return P.load(true);
    }, function (e) { failPut = null; throw e; }).then(function () {
      var e1 = entryIn(lastPut(), "e_fix1");
      t("next load re-sends the review and clears the draft",
        !!e1 && e1.review.selfVerdict === "mixed" && !store.decision_journal_draft_v1 && reviewCount() === 0, e1 && e1.review);
    });
  });
});

section("review: horizons from H.status · no-data · ทรงตัว band from the engine (Task 11)", function () {
  var D = win.DecisionJournal;
  var realOutcomes = D.outcomes;
  JOURNAL = freshJournal();
  return freshLogPage().then(function () {
    // ตัวปลอม: e_fix1 ช่วงของตัวเอง (7) = no-data · e_fix2 ช่วงของตัวเอง (90) = scored +1.5% (ในแถบทรงตัว) · flat ทั้งคาดและผล
    D.outcomes = function (entry) {
      if (entry.id === "e_fix1") {
        return { refClose: 100, refSource: "fresh", priceBasisChanged: false, lastClosedBar: "2026-10-23", dueDate: "2026-09-08",
          horizons: {
            "7": { target: "2026-09-08", status: "no-data", date: null, close: null, pct: null },
            "30": { target: "2026-10-01", status: "scored", date: "2026-10-01", close: 100, pct: 0 },
            "90": { target: "2026-11-30", status: "pending", date: "2026-11-27", close: 155.5, pct: 55.5 }
          },
          predicted: "no-data", actionResult: "no-data" };
      }
      return { refClose: 32, refSource: "fresh", priceBasisChanged: true, lastClosedBar: "2026-10-23", dueDate: "2027-01-18",
        horizons: {
          "7": { target: "2026-10-27", status: "scored", date: "2026-10-27", close: 32, pct: 0 },
          "30": { target: "2026-11-19", status: "scored", date: "2026-11-19", close: 32, pct: 0 },
          "90": { target: "2027-01-18", status: "scored", date: "2027-01-18", close: 32.48, pct: 1.5 }
        },
        predicted: "flat", actionResult: "flat" };
    };
    return P._loadOutcomes();
  }).then(function () {
    D.outcomes = realOutcomes;
    t("no-data own horizon is still due (engine reviewDue) · oldest due first", reviewIds().join() === "e_fix1,e_fix2", reviewIds());
    var r1 = textOf(reviewCard("e_fix1")), r2 = reviewCard("e_fix2");
    t("no-data → ที่กำหนด — with ไม่มีราคา, no % (the stray pending pct is not shown)",
      /ราคาตอนนั้น 100\.00 → ที่กำหนด —/.test(r1) && /ไม่มีราคา/.test(r1) && !/%\)/.test(r1) && !/55\.5|155\.50/.test(r1), r1);
    // (32.48 − 32) × 100 / 32 = 1.5 → |1.5| ≤ FLAT_BAND_PCT (2) → ไม่ลงสี
    t("scored +1.5% inside the band: price line uncoloured, ทรงตัว with ±FLAT_BAND_PCT% from the engine",
      /ราคาตอนนั้น 32\.00 → ที่กำหนด 32\.48 \(\+1\.5%\)/.test(textOf(r2)) && !/class="dj-up"[^>]*>\(\+1\.5%\)/.test(r2) &&
      /class="dj-pill is-muted">ทรงตัว</.test(r2) && r2.indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0 && D.FLAT_BAND_PCT === 2, textOf(r2));
    t("priceBasisChanged note on the review card", /ราคาย้อนหลังถูกปรับ \(เช่น แตกพาร์\)/.test(r2));
    t("summary tile counts both", dueTileN() === "2", entriesSub());
    var saved = D.FLAT_BAND_PCT;
    D.FLAT_BAND_PCT = 4.5;
    P.render();
    var m = reviewCard("e_fix2");
    t("mutated FLAT_BAND_PCT flows into the review copy", m.indexOf("±4.5%") >= 0 && m.indexOf("±2%") < 0);
    D.FLAT_BAND_PCT = saved;
    P.render();
    t("constant restored", reviewCard("e_fix2").indexOf("±2%") >= 0);
    t("no NaN/undefined in the stubbed cards", !LEAK.test(html()), (LEAK.exec(html()) || [])[0]);
  }, function (e) { D.outcomes = realOutcomes; throw e; });
});

section("review: price fetch failure and loading are honest (Task 11)", function () {
  JOURNAL = freshJournal();
  routeOhlc({
    NVDA: function () { return new Promise(function (r) { setTimeout(r, 80); }).then(function () { return resp(500, { error: "upstream down" }); }); }
  });
  var loading = freshLogPage();
  return new Promise(function (r) { setTimeout(r, 30); }).then(function () {
    t("while prices load, the first tile says the review count is still loading", /รอทบทวน [0-9]+ · กำลังดึงราคา/.test(entriesSub() || ""), entriesSub());
    return loading;
  }).then(function () {
    restoreFetch();
    var rv = sec("djReview");
    t("NVDA prices failed → no fake due card, but the section warns which symbol and offers a retry",
      reviewCount() === 0 && !reviewHidden() && /ดึงราคาไม่สำเร็จ/.test(rv) && /NVDA/.test(rv) && /data-dj-outcomes-retry="1"/.test(rv), textOf(rv));
    clickAttr("data-dj-outcomes-retry", "1");
    return flush();
  }, function (e) { restoreFetch(); throw e; }).then(function () {
    t("retry after recovery → e_fix1 due, warning gone", reviewIds().join() === "e_fix1" && !/ดึงราคาไม่สำเร็จ/.test(sec("djReview")));
  });
});

section("review: CSS (Task 11)", function () {
  var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
  t("CSS: review card, price line, verdict buttons styled",
    /\.dj-rv\b/.test(css) && /\.dj-rv-price\s*\{/.test(css) && /\.dj-rv-verdicts\s*\{/.test(css) && /\.dj-rv-v\.is-on/.test(css));
  t("CSS: price numbers tabular-nums", /\.dj-rv-price\s*\{[^}]*tabular-nums/.test(css));
  t("CSS: summary callout to the review queue", /\.dj-due\s*\{/.test(css));
  var i = css.indexOf("@media (max-width: 600px)");
  var blk = i < 0 ? "" : css.slice(i);
  t("CSS: on mobile the three verdict buttons share one row, each ≥ 44px tall",
    /\.dj-rv-verdicts\s*\{[^}]*grid-template-columns:\s*repeat\(3/.test(blk) && /\.dj-rv-v\s*\{[^}]*min-height:\s*44px/.test(blk));
  t("CSS: no colored border-left on the review card", !/\.dj-rv[^{]*\{[^}]*border-left:\s*[2-9]/.test(css));
  return null;
});

// ============================================================
// Task 12 — ไม้จริง (FIFO) · Privacy Lock
// ============================================================
// HTML ของแถวตารางเดียว (<tr> ไม่ซ้อนกัน) — แถวไม้เปิดอยู่ / แถวไม้ทั้งหมด
function rowOf(marker) {
  var h = html();
  var i = h.indexOf(marker);
  if (i < 0) return "";
  var s = h.lastIndexOf("<tr", i);
  var e = h.indexOf("</tr>", i);
  return h.slice(s, e < 0 ? h.length : e + 5);
}
function openRow(sym) { return rowOf('data-dj-open-row="' + sym + '"'); }
function tradeRow(id) { return rowOf('data-dj-trade="' + id + '"'); }
// ช่องจำนวนในแถว (คลาส dj-qty) — \b10\b ของแผนจับวันที่ 2026-10-23 ได้ด้วย จึงเช็กช่องนี้ตรง ๆ เพิ่ม
function qtyCell(row) { var m = /class="dj-num dj-qty">([^<]*)</.exec(row); return m ? m[1] : null; }
function tradeIn(body, id) { return (body ? body.trades : []).filter(function (x) { return x && x.id === id; })[0] || null; }
function fillTrade(o) {
  setVal("djTDate", o.date || ""); setVal("djTSymbol", o.symbol || ""); setVal("djTSide", o.side || "");
  setVal("djTQty", o.qty || ""); setVal("djTPrice", o.price || ""); setVal("djTFee", o.fee || "");
  setVal("djTCurrency", o.currency || ""); setVal("djTNote", o.note || ""); setVal("djTEntry", o.entryId || "");
}
function tradeMsg() { var m = /<div id="djTFormMsgBox">([\s\S]*?)<\/div><div class="dj-actions/.exec(sec("djTrades")); return m ? textOf(m[1]) : ""; }
function freshTradesPage() {
  var S = P._state;
  S.tradeEditId = null;
  S.tradeConfirmDelId = null;
  S.tradeMsg = null;
  S.lastTrade = null;
  fillTrade({});
  privacyLocked = false;
  return freshLogPage();
}

section("trades: open positions · add · privacy · delete (Task 12)", function () {
  var S = P._state;
  var D = win.DecisionJournal;
  t("page API: _addTrade / _updateTrade / _deleteTrade / _lastCloses / _money",
    typeof P._addTrade === "function" && typeof P._updateTrade === "function" && typeof P._deleteTrade === "function" &&
    typeof P._lastCloses === "function" && typeof P._money === "function");
  JOURNAL = freshJournal();
  return freshTradesPage().then(function () {
    // fixture: t_fix1 ซื้อ NVDA 10 @100 (2026-01-05) · t_fix2 ขาย 4 @130 (2026-03-01) · NVDA ปิดล่าสุด 108 (2026-10-23 = RISE8 ตัวสุดท้าย)
    var lc = P._lastCloses();
    t("_lastCloses: NVDA = last bar 108 on 2026-10-23, closed (US cutoff at 2026-10-25T12:00 = 2026-10-24)",
      !!lc.NVDA && lc.NVDA.close === 108 && lc.NVDA.date === "2026-10-23" && lc.NVDA.closed === true, lc.NVDA);
    t("open position NVDA 6 @100 with floating vs last close", /data-dj-open-row="NVDA"/.test(html()) && /\b6\b/.test(openRow("NVDA")));
    var o = openRow("NVDA"), ot = textOf(o);
    t("open row: qty cell is exactly 6 (10 − 4)", qtyCell(o) === "6", qtyCell(o));
    // ต้นทุน 6 × 100 = 600 · ลอยตัว 108 × 6 − 600 = +48 · 48 × 100 / 600 = +8.0%
    t("open row: avg $100.00 · last $108.00 (2026-10-23) · cost $600.00 · floating +$48.00 (+8.0%) coloured up",
      /\$100\.00/.test(ot) && /\$108\.00/.test(ot) && /2026-10-23/.test(ot) && /\$600\.00/.test(ot) &&
      /\+\$48\.00/.test(ot) && /\+8\.0%/.test(ot) && /class="dj-num dj-up"/.test(o), ot);
    t("realized pnl for the sell = +120", /\+\$120/.test(tradeRow("t_fix2")));
    // (130 − 100) × 4 = 120 · ค่าธรรมเนียม 0 · 120 × 100 / (100 × 4) = +30.0%
    t("sell row: +$120.00 (+30.0%) coloured up · buy row has no realized amount",
      /\+\$120\.00/.test(textOf(tradeRow("t_fix2"))) && /\+30\.0%/.test(textOf(tradeRow("t_fix2"))) && /dj-up/.test(tradeRow("t_fix2")) &&
      !/\+\$/.test(textOf(tradeRow("t_fix1"))), textOf(tradeRow("t_fix2")));
    t("trade rows show side, unit price (market price) and date",
      /ซื้อ/.test(tradeRow("t_fix1")) && /\$100\.00/.test(tradeRow("t_fix1")) && /2026-01-05/.test(tradeRow("t_fix1")) &&
      /ขาย/.test(tradeRow("t_fix2")) && /\$130\.00/.test(tradeRow("t_fix2")));
    t("trades newest first", html().indexOf('data-dj-trade="t_fix2"') < html().indexOf('data-dj-trade="t_fix1"'));
    var tt = textOf(sec("djTrades"));
    t("totals per currency: USD realized +$120.00 · floating +$48.00", /USD/.test(tt) && /รับรู้[^+−]*\+\$120\.00/.test(tt) && /ลอยตัว[^+−]*\+\$48\.00/.test(tt), tt);
    t("clean fixture → no warning box", !/class="dj-warn"/.test(sec("djTrades")));
    t("wide tables live in .dj-table-wrap", (sec("djTrades").match(/<div class="dj-table-wrap">/g) || []).length === 2);
    t("add form: every pinned id + one primary add button",
      ["djTDate", "djTSymbol", "djTSide", "djTQty", "djTPrice", "djTFee", "djTCurrency", "djTNote", "djTEntry"].every(function (id) {
        return new RegExp('id="' + id + '"').test(sec("djTrades"));
      }) && /<button[^>]*data-dj-trade-add="1"/.test(sec("djTrades")) && (sec("djTrades").match(/dj-btn-primary/g) || []).length === 1);
    t("symbol field shares the holdings datalist", /id="djTSymbol"[^>]*list="djSymbols"/.test(html()));
    t("entry select offers live entries", /<select id="djTEntry"[\s\S]*?value="e_fix1"[\s\S]*?<\/select>/.test(html()));

    var n0 = putCalls().length;
    setVal("djTDate", "2026-10-01"); setVal("djTSymbol", "btc"); setVal("djTSide", "buy"); setVal("djTQty", "0.0123"); setVal("djTPrice", "80000"); setVal("djTFee", "2"); clickAttr("data-dj-trade-add", "1");
    return flush().then(function () { return n0; });
  }).then(function (n0) {
    var tr = lastPut().trades.filter(function (x) { return x.symbol === "BTCUSD"; })[0];
    t("trade saved canonical symbol, decimals kept, USD", tr && tr.qty === 0.0123 && tr.currency === "USD" && tr.fee === 2);
    t("new trade: §5.1 shape (id t_, ISO stamps, side, price, date, no entry link) and passes the server rules",
      !!tr && /^t_/.test(tr.id) && isIso(tr.createdAt) && tr.createdAt === tr.updatedAt && tr.deletedAt === null &&
      tr.side === "buy" && tr.price === 80000 && tr.date === "2026-10-01" && tr.note === "" && tr.entryId === null && D.itemProblems(tr).length === 0, tr);
    var all = putCalls();
    var iPut = fetchCalls.lastIndexOf(all[all.length - 1]);
    t("one PUT to ?doc=journal right after a fresh GET, fixture kept", all.length === n0 + 1 && /\?doc=journal/.test(all[all.length - 1].url) &&
      fetchCalls[iPut - 1].method === "GET" && lastPut().trades.length === 3 && lastPut().entries.length === 2);
    t("form reset after add (date back to today)", getVal("djTQty") === "" && getVal("djTSymbol") === "" && getVal("djTPrice") === "" &&
      getVal("djTFee") === "" && getVal("djTDate") === "2026-10-25");
    t("status next to the add button: saved on server", /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djTrades")) && /เพิ่มไม้ BTCUSD · 2026-10-01/.test(textOf(sec("djTrades"))));
    t("BTC price fetched once for the new open position", ohlcCalls("BTC-USD").length === 1, ohlcCalls("BTC-USD").map(function (c) { return c.url; }));
    // ราคาปิดล่าสุด BTC-USD = 60800 (2026-10-23) · 60800 × 0.0123 = 747.84 · ต้นทุน 80000 × 0.0123 = 984 · 747.84 − 984 = −236.16
    t("BTCUSD open row: qty 0.0123 (not rounded) · floating −$236.16 coloured down",
      qtyCell(openRow("BTCUSD")) === "0.0123" && /−\$236\.16/.test(openRow("BTCUSD")) && /class="dj-num dj-down"/.test(openRow("BTCUSD")), textOf(openRow("BTCUSD")));
    t("BTC unit price shown as a market price", /\$80,000\.00/.test(tradeRow(tr.id)));

    privacyLocked = true; fireDoc("portfolio-privacy-changed");
    t("locked: personal amounts XXX, market price still visible", /XXX/.test(openRow("NVDA")) && !/\$120/.test(tradeRow("t_fix2")) && /100\.00|\$100/.test(html()));
    t("no money in title attributes", !/title="[^"]*[฿$]\s?[\d,]/.test(html()));
    var st = sec("djTrades");
    t("locked: qty cells XXX (NVDA and BTCUSD), 0.0123 nowhere on the page",
      qtyCell(openRow("NVDA")) === "XXX" && qtyCell(openRow("BTCUSD")) === "XXX" && qtyCell(tradeRow("t_fix1")) === "XXX" && html().indexOf("0.0123") < 0);
    t("locked: cost, floating, realized, fee and totals hidden (no $ amount left except unit prices)",
      !/\$600\.00|\+\$48\.00|\+8\.0%|\+30\.0%|−\$236\.16|\$2\.00/.test(st) && !/รับรู้[^X]*\$/.test(textOf(st)), textOf(st));
    t("locked: no up/down colour leaks the sign", !/dj-up|dj-down/.test(st));
    t("locked: unit prices stay ($100.00 · $130.00 · $80,000.00 · last $108.00)",
      /\$100\.00/.test(st) && /\$130\.00/.test(st) && /\$80,000\.00/.test(st) && /\$108\.00/.test(st));
    t("locked: no edit buttons (an edit would prefill personal amounts)", !/data-dj-trade-edit="/.test(st));
    t("no money in title/aria-label", !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()));
    privacyLocked = false; fireDoc("portfolio-privacy-changed");
    t("unlocked again shows amounts", /\+\$120/.test(tradeRow("t_fix2")));
    t("no NaN/undefined, advisory words", !LEAK.test(html()) && !ADVISORY_TH.test(html()) && !ADVISORY_EN.test(html()), (LEAK.exec(html()) || [])[0]);

    var n1 = putCalls().length;
    clickAttr("data-dj-trade-del", "t_fix2");
    t("delete asks first (confirm + cancel), nothing sent yet",
      /data-dj-trade-del-confirm="t_fix2"/.test(html()) && /data-dj-trade-del-cancel="t_fix2"/.test(html()) && putCalls().length === n1);
    clickAttr("data-dj-trade-del-cancel", "t_fix2");
    t("cancel hides the confirm", !/data-dj-trade-del-confirm=/.test(html()) && putCalls().length === n1);
    clickAttr("data-dj-trade-del", "t_fix2"); clickAttr("data-dj-trade-del-confirm", "t_fix2"); return flush();
  }).then(function () {
    t("deleted trade tombstoned and open qty back to 10", lastPut().trades.filter(function (x) { return x.id === "t_fix2"; })[0].deletedAt && /\b10\b/.test(openRow("NVDA")));
    var tomb = tradeIn(lastPut(), "t_fix2");
    t("…qty cell exactly 10 and the row is gone", qtyCell(openRow("NVDA")) === "10" && tradeRow("t_fix2") === "");
    t("…tombstone keeps only the keys merge/server need", Object.keys(tomb).sort().join() === "createdAt,date,deletedAt,id,symbol,updatedAt" && D.itemProblems(tomb).length === 0, Object.keys(tomb));
    // ไม่มีไม้ขายแล้ว: NVDA ลอยตัว 108 × 10 − 1000 = +80 · BTCUSD ยังเปิดอยู่ −236.16 → รวม USD 80 − 236.16 = −156.16
    t("…NVDA floating +$80.00 and the USD floating total −$156.16",
      /\+\$80\.00/.test(openRow("NVDA")) && /ลอยตัว[^+−]*−\$156\.16/.test(textOf(sec("djTrades"))), textOf(sec("djTrades")));
  });
});

section("trades: refusals before PUT and failures (Task 12)", function () {
  var S = P._state;
  var D = win.DecisionJournal;
  JOURNAL = freshJournal();
  return freshTradesPage().then(function () {
    var n0 = putCalls().length;
    function tryForm(o) { fillTrade(o); clickAttr("data-dj-trade-add", "1"); return tradeMsg(); }
    var m1 = tryForm({ date: "2026-10-01", symbol: "ปตท", side: "buy", qty: "100", price: "32" });
    t("Thai symbol → refused with the English-symbol hint", /สัญลักษณ์ต้องเป็นตัวอักษรภาษาอังกฤษ เช่น PTT\.BK/.test(m1), m1);
    var m2 = tryForm({ date: "2026-10-01", symbol: "NVDA", side: "buy", qty: "0", price: "-5", fee: "-1" });
    t("qty 0 · negative price · negative fee → all three reasons", /จำนวนต้องมากกว่า 0/.test(m2) && /ราคาต่อหน่วยต้องมากกว่า 0/.test(m2) && /ค่าธรรมเนียม/.test(m2), m2);
    var m3 = tryForm({ date: "2026-10-26", symbol: "NVDA", side: "buy", qty: "1", price: "100" });
    t("future date (today is 2026-10-25) → refused", /วันที่อยู่ในอนาคต/.test(m3), m3);
    var m4 = tryForm({ date: "2026-02-30", symbol: "NVDA", side: "buy", qty: "1", price: "100" });
    t("impossible date 2026-02-30 → refused", /วันที่ไม่ถูกต้อง/.test(m4), m4);
    var m5 = tryForm({ date: "2026-10-01", symbol: "NVDA", qty: "1", price: "100" });
    t("no side → refused", /เลือกว่าซื้อหรือขาย/.test(m5), m5);
    var m6 = tryForm({ date: "2026-10-01", symbol: "NVDA", side: "buy", qty: "1", price: "3500", currency: "THB" });
    t("NVDA already in USD, new trade in THB → refused (fifo would skip it)", /USD/.test(m6) && /สกุลเดียวกัน/.test(m6), m6);
    var m7 = tryForm({ date: "2026-10-01", symbol: "NVDA", side: "buy", qty: "1", price: "100", entryId: "e_fix2" });
    t("linking an entry of another symbol → refused", /PTT\.BK/.test(m7) && /ไม่ใช่ NVDA/.test(m7), m7);
    t("refusals sent nothing and kept the typed values", putCalls().length === n0 && getVal("djTQty") === "1" && getVal("djTSymbol") === "NVDA");
    t("refusal message is an alert", /<div[^>]*class="dj-form-msg"[^>]*role="alert"/.test(sec("djTrades")));
    return P._addTrade({ date: "2026-10-21", symbol: "ptt.bk", side: "buy", qty: 100, price: 32.25, entryId: "e_fix2" });
  }).then(function (ok) {
    var tr = lastPut().trades.filter(function (x) { return x.symbol === "PTT.BK"; })[0];
    var e2 = entryIn(lastPut(), "e_fix2"), was = JOURNAL.entries[1];
    t("_addTrade with entryId → true, THB from .BK, linked both ways", ok === true && !!tr && tr.currency === "THB" && tr.entryId === "e_fix2" &&
      !!e2 && e2.action.tradeIds.join() === tr.id, e2 && e2.action);
    t("…entry touched (updatedAt bumped) but its frozen fields are identical",
      e2.updatedAt > was.updatedAt && ["context", "view", "rules", "verdict", "date", "symbol"].every(function (k) { return JSON.stringify(e2[k]) === JSON.stringify(was[k]); }) &&
      e2.action.kind === was.action.kind && e2.action.conviction === was.action.conviction);
    t("…trade row shows the linked entry", /2026-10-20/.test(textOf(tradeRow(tr.id))) && /ซื้อ/.test(textOf(tradeRow(tr.id))));
    // THB: ต้นทุน 100 × 32.25 = ฿3,225 (ไม่มีทศนิยม) · ราคาต่อหน่วย ฿32.25
    t("THB money as ฿3,225 and unit price ฿32.25, never 'บาท' after a number",
      /฿3,225(?![\d.])/.test(textOf(openRow("PTT.BK"))) && /฿32\.25/.test(openRow("PTT.BK")) && !/\d บาท/.test(html()), textOf(openRow("PTT.BK")));
    failPut = 500;
    return P._addTrade({ date: "2026-10-22", symbol: "NVDA", side: "sell", qty: 1, price: 120 });
  }).then(function (ok) {
    failPut = null;
    var d = draftObj();
    t("PUT 500 → false, trade kept in the local draft", ok === false && !!d && d.trades.some(function (x) { return x.symbol === "NVDA" && x.date === "2026-10-22"; }));
    t("…honest status: draft, never 'saved'", S.syncState === "draft" && !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(html()) && /ยังไม่ถึงเซิร์ฟเวอร์/.test(sec("djTrades")));
    return P.load(true);
  }, function (e) { failPut = null; throw e; }).then(function () {
    t("next load re-sends the trade and clears the draft",
      lastPut().trades.some(function (x) { return x.symbol === "NVDA" && x.date === "2026-10-22"; }) && !store.decision_journal_draft_v1);
    return P._deleteTrade("t_nope");
  }).then(function (ok) {
    t("_deleteTrade(unknown) → false with a reason", ok === false && /ไม่พบไม้นี้/.test(tradeMsg()));
    return P._updateTrade("t_fix1", { qty: "-3" });
  }).then(function (ok) {
    t("_updateTrade with an invalid patch → false, nothing sent", ok === false && /จำนวนต้องมากกว่า 0/.test(tradeMsg()));
  });
});

section("trades: edit (Task 12)", function () {
  var S = P._state;
  JOURNAL = freshJournal();
  return freshTradesPage().then(function () {
    clickAttr("data-dj-trade-edit", "t_fix2");
    t("edit prefills the form from the trade", getVal("djTQty") === "4" && getVal("djTPrice") === "130" && getVal("djTSide") === "sell" &&
      getVal("djTSymbol") === "NVDA" && getVal("djTDate") === "2026-03-01" && getVal("djTCurrency") === "USD", [getVal("djTQty"), getVal("djTPrice")]);
    t("edit mode: update + cancel buttons, no add button, row highlighted",
      /data-dj-trade-update="t_fix2"/.test(html()) && /data-dj-trade-edit-cancel="1"/.test(html()) && !/data-dj-trade-add="/.test(html()) &&
      /class="dj-trow is-editing"[^>]*data-dj-trade="t_fix2"/.test(html()));
    setVal("djTQty", "5");
    clickAttr("data-dj-trade-update", "t_fix2");
    return flush();
  }).then(function () {
    var tr = tradeIn(lastPut(), "t_fix2"), was = JOURNAL.trades[1];
    t("update PUTs the same id: qty 5, createdAt kept, updatedAt bumped", tr.qty === 5 && tr.createdAt === was.createdAt && tr.updatedAt > was.updatedAt && tr.price === 130);
    // ขาย 5: (130 − 100) × 5 = +150 · เหลือ 10 − 5 = 5
    t("table follows: realized +$150.00, open qty 5", /\+\$150\.00/.test(tradeRow("t_fix2")) && qtyCell(openRow("NVDA")) === "5");
    t("form back to add mode and empty", /data-dj-trade-add="1"/.test(html()) && !/data-dj-trade-update=/.test(html()) && getVal("djTQty") === "");
    clickAttr("data-dj-trade-edit", "t_fix1");
    clickAttr("data-dj-trade-edit-cancel", "1");
    t("cancel edit → add mode, fields cleared", /data-dj-trade-add="1"/.test(html()) && getVal("djTQty") === "" && getVal("djTPrice") === "");
    clickAttr("data-dj-trade-edit", "t_fix1");
    privacyLocked = true; fireDoc("portfolio-privacy-changed");
    t("locking while editing cancels the edit (prefilled amounts cleared)", S.tradeEditId === null && getVal("djTQty") === "" && !/data-dj-trade-update=/.test(html()));
    privacyLocked = false; fireDoc("portfolio-privacy-changed");
    return P._updateTrade("t_fix1", { entryId: "e_fix1" });
  }).then(function (ok) {
    var e1 = entryIn(lastPut(), "e_fix1");
    t("_updateTrade links an entry later (entry.action.tradeIds gets the id)", ok === true && tradeIn(lastPut(), "t_fix1").entryId === "e_fix1" &&
      e1.action.tradeIds.indexOf("t_fix1") >= 0);
    return P._updateTrade("t_fix1", { entryId: "" });
  }).then(function (ok) {
    var e1 = entryIn(lastPut(), "e_fix1");
    t("…and unlinks it (id removed from the entry)", ok === true && tradeIn(lastPut(), "t_fix1").entryId === null && e1.action.tradeIds.indexOf("t_fix1") < 0);
  });
});

section("trades: warnings · missing price · unclosed bar · _money (Task 12)", function () {
  var S = P._state;
  JOURNAL = freshJournal();
  JOURNAL.trades = [
    mkTrade({ id: "t_fix1", createdAt: "2026-01-05T03:00:00.000Z", date: "2026-01-05", symbol: "NVDA", side: "buy", qty: 10, price: 100, currency: "USD" }),
    mkTrade({ id: "t_over", createdAt: "2026-04-01T03:00:00.000Z", date: "2026-04-01", symbol: "NVDA", side: "sell", qty: 20, price: 110, currency: "USD", fee: 20 }),
    mkTrade({ id: "t_thb", createdAt: "2026-05-01T03:00:00.000Z", date: "2026-05-01", symbol: "NVDA", side: "sell", qty: 1, price: 3500, currency: "THB" }),
    mkTrade({ id: "t_bad", createdAt: "2026-05-02T03:00:00.000Z", date: "2026-05-02", symbol: "NVDA", side: "buy", qty: "abc", price: 100, currency: "USD" }),
    mkTrade({ id: "t_amd", createdAt: "2026-06-01T03:00:00.000Z", date: "2026-06-01", symbol: "AMD", side: "buy", qty: 2, price: 150, currency: "USD" })
  ];
  return freshTradesPage().then(function () {
    var st = sec("djTrades"), tt = textOf(st);
    t("fifo warnings rendered in .dj-warn: oversell · currency · invalid trade",
      /class="dj-warn"[^>]*>[^<]*ขายมากกว่าที่บันทึกซื้อไว้/.test(st) && /class="dj-warn"[^>]*>[^<]*สกุลเงินไม่ตรงกับไม้ก่อนหน้า/.test(st) &&
      /class="dj-warn"[^>]*>[^<]*ข้อมูลไม้ไม่ครบหรือไม่ถูกต้อง/.test(st), tt);
    // ขาย 20 ถือ 10: จับได้ 10 · (110 − 100) × 10 = 100 · ค่าธรรมเนียมขายตามสัดส่วน 20 × 10 / 20 = 10 · 100 − 10 = +90
    t("oversell row: +$90.00 with ขายเกิน", /\+\$90\.00/.test(tradeRow("t_over")) && /ขายเกิน/.test(tradeRow("t_over")), textOf(tradeRow("t_over")));
    t("skipped sell (other currency) says ไม่นำมาคิด", /ไม่นำมาคิด/.test(tradeRow("t_thb")) && !/\+฿|−฿/.test(tradeRow("t_thb")));
    t("NVDA fully sold → no NVDA open row; AMD open", openRow("NVDA") === "" && qtyCell(openRow("AMD")) === "2");
    t("AMD has no price → last price ไม่มีราคา, floating —", /ไม่มีราคา/.test(openRow("AMD")) && !/[+−]\$/.test(openRow("AMD")), textOf(openRow("AMD")));
    t("AMD price was requested once (open trade without an entry)", ohlcCalls("AMD").length === 1);
    t("USD floating total unknown (a price is missing), realized +$90.00", /ลอยตัว[^$]*ยังไม่รู้/.test(tt) && /รับรู้[^+−]*\+\$90\.00/.test(tt), tt);
    t("no NaN/undefined from the bad trade", !LEAK.test(html()), (LEAK.exec(html()) || [])[0]);

    JOURNAL = freshJournal();
    return freshTradesPage();
  }).then(function () {
    // 2026-10-24 04:00 กรุงเทพ: US ปิดถึง 2026-10-22 → แท่ง 2026-10-23 ยังไม่ปิด แต่ใช้ได้พร้อมป้าย (สเปก §5.5)
    S.nowOverride = "2026-10-24T04:00";
    var lc = P._lastCloses();
    P.render();
    var o = openRow("NVDA");
    S.nowOverride = null;
    t("_lastCloses: unclosed last bar → closed false (still the 108 close)", lc.NVDA && lc.NVDA.close === 108 && lc.NVDA.closed === false, lc.NVDA);
    t("open row labels the unclosed bar and still shows floating", /แท่งยังไม่ปิด/.test(o) && /\+\$48\.00/.test(o), textOf(o));
    P.render();
    t("closed again at the fixture time → no label", !/แท่งยังไม่ปิด/.test(openRow("NVDA")));

    t("_money THB = ฿1,234 · USD = $1,234.56 · negative uses −", P._money(1234.4, "THB", false) === "฿1,234" &&
      P._money(1234.56, "USD", false) === "$1,234.56" && P._money(-236.16, "USD", false) === "−$236.16", [P._money(1234.4, "THB", false), P._money(-236.16, "USD", false)]);
    privacyLocked = true; P.render();
    t("_money while locked: personal → XXX, market price → shown", P._money(5, "USD", true) === "XXX" && P._money(5, "USD", false) === "$5.00");
    privacyLocked = false; P.render();
    t("_money unlocked: personal shown", P._money(5, "USD", true) === "$5.00");
  });
});

section("trades: typing is never interrupted · CSS (Task 12)", function () {
  JOURNAL = freshJournal();
  return freshTradesPage().then(function () {
    var MARK = "<!--trade-typing-->";
    fillTrade({ date: "2026-10-02", symbol: "NVDA", side: "buy", qty: "7" });
    doc.activeElement = doc.getElementById("djTQty");
    els.djRoot.innerHTML = html() + MARK;
    doc.getElementById("djTradesTop").innerHTML = "";
    P.render();
    var kept = html().indexOf(MARK) >= 0, top = els.djTradesTop.innerHTML;
    doc.activeElement = null;
    t("render while typing in the trade form: #djRoot not rebuilt, typed qty kept", kept && getVal("djTQty") === "7");
    t("…open positions updated in place", /data-dj-open-row="NVDA"/.test(top));
    P.render();
    t("after leaving the field a full render keeps the typed values", /id="djTQty"[^>]*value="7"/.test(html()));
    fillTrade({});
    P.render();

    var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    t("CSS: trade form grid, totals, editing row styled", /\.dj-tform-grid\s*\{/.test(css) && /\.dj-ttotals\s*\{/.test(css) && /\.dj-trow\.is-editing/.test(css));
    var i = css.indexOf("@media (max-width: 600px)");
    var blk = i < 0 ? "" : css.slice(i);
    t("CSS: mobile trade form single column + sticky first table column",
      /\.dj-tform-grid\s*\{[^}]*grid-template-columns:\s*1fr/.test(blk) && /\.dj-table td:first-child[^{]*\{[^}]*position:\s*sticky/.test(blk));
    t("CSS: table numbers tabular-nums and right-aligned", /\.dj-table \.dj-num\s*\{[^}]*text-align:\s*right[^}]*tabular-nums/.test(css));
  });
});

// ============================================================
// Task 13 — แถบภาพรวม · สถิติ · วิธีคิด · ส่งออก/นำเข้า
// ============================================================
function reEsc(s) { return String(s).replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&"); }
// ตัวเลขของกล่องสรุป (ยอมให้ตัวเลขมีคลาสสี เช่น dj-tile-n dj-up)
function tileNum(label) {
  var m = new RegExp('<div class="dj-tile-n[^"]*">([^<]*)</div><div class="dj-tile-l">' + reEsc(label) + "</div>").exec(sec("djSummary"));
  return m ? m[1] : null;
}
function tileBox(label) {
  var h = sec("djSummary");
  var i = h.indexOf('<div class="dj-tile-l">' + label + "</div>");
  if (i < 0) return "";
  var s = h.lastIndexOf('<div class="dj-tile', h.lastIndexOf('<div class="dj-tile-n', i) - 1);
  return h.slice(s, h.indexOf("</div></div>", i) + 12);
}
function tileSub(label) {
  var m = new RegExp('<div class="dj-tile-l">' + reEsc(label) + '</div><div class="dj-tile-s">([^<]*)</div>').exec(sec("djSummary"));
  return m ? m[1] : null;
}
function statRow(key) { return rowOf('data-dj-stat="' + key + '"'); }
function cellOf(row, col) {
  var i = row.indexOf('data-col="' + col + '"');
  if (i < 0) return null;
  var s = row.lastIndexOf("<td", i);
  return textOf(row.slice(s, row.indexOf("</td>", i) + 5)).trim();
}
function cellHtml(row, col) {
  var i = row.indexOf('data-col="' + col + '"');
  if (i < 0) return "";
  var s = row.lastIndexOf("<td", i);
  return row.slice(s, row.indexOf("</td>", i) + 5);
}
// กล่องข้อความของส่วนสำรองข้อมูล (มีแต่ <p>/<span> ข้างใน จึงจบที่ </div> ตัวแรก)
function ioText() {
  var h = html(), i = h.indexOf('id="djIoBox"');
  if (i < 0) return "";
  return textOf(h.slice(i, h.indexOf("</div>", i)));
}

section("summary · stats · method · export/import — plan checks (Task 13)", function () {
  var D = win.DecisionJournal;
  t("page API: _exportPayload / _importPayload", typeof P._exportPayload === "function" && typeof P._importPayload === "function");
  JOURNAL = freshJournal();
  return freshTradesPage().then(function () {
    t("summary tiles", /รอทบทวน/.test(sec("djSummary")) && /ตามกฎ/.test(sec("djSummary")) && /คาดถูก/.test(sec("djSummary")) && /ไม้เปิดอยู่/.test(sec("djSummary")));
    t("stats shows ยังน้อยเกินสรุป when n < 3", /ยังน้อยเกินสรุป/.test(sec("djStats")));
    // แผนเขียน /2%/ ตอนแถบแตะยังเป็น 2 — ผู้ใช้ยืนยัน 2026-10-26: แตะ ±3 · ทรงตัว ±2 → เช็กทั้งสองแถบ และเลขต้องตรงกับค่าคงที่ของเอนจิน
    var m = sec("djMethod");
    t("method shows constants, not hardcoded copies",
      /2%/.test(m) && /225 แท่ง/.test(m) && /แตกพาร์/.test(m) &&
      m.indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0 && m.indexOf(win.Model8Rules.SMA_N + " แท่ง") >= 0 &&
      D.FLAT_BAND_PCT === 2 && win.Model8Rules.SMA_N === 225);
    var payload = P._exportPayload();
    t("export payload has doc with entries and trades", payload.v === 1 && payload.doc && payload.doc.entries.length >= 1 && E.isYmd(payload.exportedAt.slice(0, 10)));
    return P._importPayload({ v: 1, doc: { v: 1, entries: [{ id: "e_imp", date: "2026-10-01", symbol: "AMD", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", context: { feelings: [] }, view: { direction: "up", horizonDays: 7 }, action: { kind: "none" }, rules: {}, verdict: { compliance: "n/a" }, review: {} }], trades: [] } });
  }).then(function (ok) {
    t("import merges by id and PUTs", ok && lastPut().entries.some(function (x) { return x.id === "e_imp"; }));
    t("…fixture kept next to the imported entry", lastPut().entries.length === 3 && lastPut().trades.length === 2);
    t("…imported entry with sparse fields renders without leaks", logIds().indexOf("e_imp") >= 0 && !LEAK.test(html()), (LEAK.exec(html()) || [])[0]);
    var n = putCalls().length;
    return P._importPayload({ nope: 1 }).then(function (ok2) { return [ok2, n]; });
  }).then(function (r) {
    t("bad import rejected without PUT", r[0] === false && putCalls().length === r[1]);
    t("…and says why", /ไม่ใช่ไฟล์สำรองของ Decision Journal/.test(ioText()), ioText());
  });
});

section("summary strip: ตามกฎ · คาดถูก · ไม้เปิดอยู่ · รับรู้ · privacy · doc size (Task 13)", function () {
  var D = win.DecisionJournal;
  var S = P._state;
  JOURNAL = freshJournal();
  return freshTradesPage().then(function () {
    // ตามกฎ: e_fix1 against · e_fix2 per-rule → ตามกฎ 1 จากที่ตัดสินได้ 2
    t("ตามกฎ x / y = per-rule / (per-rule + against) = 1 / 2", tileNum("ตามกฎ") === "1 / 2", tileNum("ตามกฎ"));
    // คาดถูก: e_fix1 +7 = (103 − 100) × 100 / 100 = +3.0 > FLAT 2 และคาดลง → คาดผิด · e_fix2 ยัง pending → ถูก 0 จากที่ตัดสินได้ 1
    t("คาดถูก a / b = right / judged = 0 / 1", tileNum("คาดถูก") === "0 / 1", tileNum("คาดถูก"));
    t("คาดถูก sub explains the flat band from the constant", (tileSub("คาดถูก") || "").indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0, tileSub("คาดถูก"));
    // ไม้เปิดอยู่: NVDA ซื้อ 10 ขาย 4 → เหลือ 6 → 1 สัญลักษณ์
    t("ไม้เปิดอยู่ = 1 (NVDA 10 − 4 = 6)", tileNum("ไม้เปิดอยู่") === "1", tileNum("ไม้เปิดอยู่"));
    // รับรู้ USD: (130 − 100) × 4 − 0 = +120
    t("กำไร/ขาดทุนที่รับรู้ · USD = +$120.00 coloured up", tileNum("กำไร/ขาดทุนที่รับรู้ · USD") === "+$120.00" &&
      /class="dj-tile-n dj-up gc-num"/.test(tileBox("กำไร/ขาดทุนที่รับรู้ · USD")), tileNum("กำไร/ขาดทุนที่รับรู้ · USD"));
    t("no THB realized tile when there are no THB trades", tileNum("กำไร/ขาดทุนที่รับรู้ · THB") === null);
    t("entries / trades counters kept", entriesN() === "2" && tradesN() === "2", [entriesN(), entriesSub()]);
    t("tile order: บันทึกทั้งหมด → ตามกฎ → คาดถูก → ไม้เปิดอยู่ → รับรู้", (function () {
      var h = sec("djSummary");
      var at = ["บันทึกทั้งหมด", "ตามกฎ", "คาดถูก", "ไม้เปิดอยู่", "กำไร/ขาดทุนที่รับรู้"].map(function (l) { return h.indexOf('<div class="dj-tile-l">' + l); });
      return at.every(function (p, i) { return p >= 0 && (i === 0 || p > at[i - 1]); });
    })());
    t("sync status text in the summary", /ตรงกับเซิร์ฟเวอร์/.test(sec("djSummary")));
    t("no doc-size warning on a small doc", !/พื้นที่บันทึกใช้ไปแล้ว/.test(html()));

    privacyLocked = true; fireDoc("portfolio-privacy-changed");
    t("locked: realized tile XXX, uncoloured, no $ amount anywhere in the summary",
      tileNum("กำไร/ขาดทุนที่รับรู้ · USD") === "XXX" && !/dj-up|dj-down/.test(tileBox("กำไร/ขาดทุนที่รับรู้ · USD")) && !/[$฿]\s?\d/.test(sec("djSummary")));
    t("locked: counts are not money and stay visible", tileNum("ตามกฎ") === "1 / 2" && tileNum("ไม้เปิดอยู่") === "1");
    t("no money in title/aria-label", !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()));
    privacyLocked = false; fireDoc("portfolio-privacy-changed");
    t("unlocked: realized back", tileNum("กำไร/ขาดทุนที่รับรู้ · USD") === "+$120.00");

    // ตอนกำลังดึงราคา ตัวเลขคาดถูกอาจยังไม่ครบ → บอกตรง ๆ
    S.outcomesLoading = true; P.render();
    t("while prices load the คาดถูก tile says so", /กำลังดึงราคา/.test(tileSub("คาดถูก") || ""), tileSub("คาดถูก"));
    S.outcomesLoading = false; P.render();

    // ขอบ 80%: เปลี่ยน MAX_DOC_BYTES ใน sandbox ให้ขนาดจริงอยู่เหนือ/ใต้ 80% เล็กน้อย
    //   floor(b / 0.8) − 1 ≤ 1.25b − 1 → b / MAX > 0.8 และ < 0.8 + 2/b → แสดง 80%
    //   ceil(b / 0.8) + 2 ≥ 1.25b + 2 → b / MAX < 0.8 → ไม่เตือน
    var saved = D.MAX_DOC_BYTES;
    var b = Buffer.byteLength(JSON.stringify(S.doc), "utf8");
    D.MAX_DOC_BYTES = Math.floor(b / 0.8) - 1; P.render();
    var warnAt80 = /พื้นที่บันทึกใช้ไปแล้ว 80%/.test(sec("djSummary"));
    D.MAX_DOC_BYTES = Math.ceil(b / 0.8) + 2; P.render();
    var quietBelow = !/พื้นที่บันทึกใช้ไปแล้ว/.test(sec("djSummary"));
    D.MAX_DOC_BYTES = saved; P.render();
    t("doc size ≥ 0.8 × MAX_DOC_BYTES → พื้นที่บันทึกใช้ไปแล้ว 80%", warnAt80);
    t("doc size just under 0.8 × MAX_DOC_BYTES → no warning", quietBelow);

    // ไทย 250,000 ตัว × 3 ไบต์ = 750,000 ไบต์ ≥ 0.8 × 900,000 = 720,000 → ต้องเตือน
    // (นับเป็นตัวอักษรจะได้ ~253,000 ≈ 28% แล้วเงียบ — เทสต์นี้จับการนับผิดหน่วย)
    JOURNAL = freshJournal();
    JOURNAL.entries[0].context.event = new Array(250001).join("ก");
    return freshTradesPage();
  }).then(function () {
    var b = Buffer.byteLength(JSON.stringify(S.doc), "utf8");
    var want = Math.floor(b * 100 / 900000);
    t("Thai doc counted in UTF-8 bytes → พื้นที่บันทึกใช้ไปแล้ว " + want + "%", want >= 83 && want < 100 &&
      sec("djSummary").indexOf("พื้นที่บันทึกใช้ไปแล้ว " + want + "%") >= 0, [want, textOf(sec("djSummary")).slice(0, 400)]);
    t("…warning is amber (warning, not failure)", /<div class="dj-alert is-warn gc-card gc-strip gc-warning"[^>]*>[\s\S]*?พื้นที่บันทึกใช้ไปแล้ว/.test(sec("djSummary")));
    JOURNAL = freshJournal();
    return freshTradesPage();
  });
});

section("stats: three tables from stats() · hand-computed · ยังน้อยเกินสรุป (Task 13)", function () {
  var D = win.DecisionJournal;
  var S = P._state;
  // สัญลักษณ์ STATX (ตลาด US) ราคาคงที่ 100 ยกเว้นวันเป้าหมาย +7 ของแต่ละบันทึก
  BARS.STATX = mkBarsEnding("2026-10-23", rep(100, 260));
  [["2026-09-08", 105], ["2026-09-09", 103], ["2026-09-10", 96], ["2026-09-11", 102],
    ["2026-09-28", 106], ["2026-09-29", 99], ["2026-09-30", 97]].forEach(function (p) { setBarClose("STATX", p[0], p[1]); });
  function sx(id, date, asOf, action, dir, comp, feelings) {
    return mkEntry({ id: id, createdAt: date + "T03:00:00.000Z", date: date, symbol: "STATX", feelings: feelings, direction: dir,
      horizonDays: 7, action: action, asOfBar: asOf, close: 100,
      verdict: { model: "m7c", compliance: comp, supports: comp === "per-rule" ? ["sma", "ema", "roc"] : [], opposes: comp === "against" ? ["uptrend"] : [], rulesSay: "buy", why: "" } });
  }
  // ขาย/คาดลง (แหกกฎ · กลัว):  a +5 คาดผิด/ไม่ดี · b +3 คาดผิด/ไม่ดี · c −4 คาดถูก/ดี · d +2.0 ทรงตัว (|2| ≤ FLAT 2)
  // ซื้อ/คาดขึ้น (ตามกฎ · นิ่ง): e +6 คาดถูก/ดี · f −1 ทรงตัว · g −3 คาดผิด/ไม่ดี
  // pct = (close − 100) × 100 / 100 ตรง ๆ (ราคาตั้งต้นทุกตัว = 100 ที่แท่ง as-of)
  JOURNAL = { v: 1, updatedAt: "2026-10-01T00:00:00.000Z", trades: [], entries: [
    sx("s_a", "2026-09-01", "2026-08-31", "sell", "down", "against", ["fear", "regret"]),
    sx("s_b", "2026-09-02", "2026-09-01", "sell", "down", "against", ["fear"]),
    sx("s_c", "2026-09-03", "2026-09-02", "sell", "down", "against", ["fear"]),
    sx("s_d", "2026-09-04", "2026-09-03", "sell", "down", "against", ["fear"]),
    sx("s_e", "2026-09-21", "2026-09-18", "buy", "up", "per-rule", ["calm"]),
    sx("s_f", "2026-09-22", "2026-09-21", "buy", "up", "per-rule", ["calm"]),
    sx("s_g", "2026-09-23", "2026-09-22", "buy", "up", "per-rule", ["calm"]),
    // ไม่เข้ากลุ่มตามกฎ/แหกกฎ และไม่ได้คาดทิศ: ถือต่อ (n/a) · ซื้อแต่ข้อมูลไม่พอ (unknown) — ราคา +0 ที่ +7 → "คาดว่าไม่แน่ใจ" 2 รายการ
    sx("s_h", "2026-10-05", "2026-10-02", "hold", "unsure", "n/a", []),
    sx("s_i", "2026-10-06", "2026-10-05", "buy", "unsure", "unknown", [])
  ] };
  return freshTradesPage().then(function () {
    var o = S.outcomesById;
    t("fixture: own-horizon pct and judgements as hand-computed",
      o.s_a && o.s_a.horizons["7"].pct === 5 && o.s_a.predicted === "wrong" && o.s_a.actionResult === "bad" &&
      o.s_c.horizons["7"].pct === -4 && o.s_c.predicted === "right" && o.s_c.actionResult === "good" &&
      o.s_d.horizons["7"].pct === 2 && o.s_d.predicted === "flat" && o.s_d.actionResult === "flat" &&
      o.s_f.horizons["7"].pct === -1 && o.s_f.predicted === "flat" && o.s_g.predicted === "wrong" && o.s_e.actionResult === "good",
      o.s_a && [o.s_a.horizons["7"], o.s_d.horizons["7"]]);
    var st = sec("djStats");
    t("three tables in .dj-table-wrap", (st.match(/<div class="dj-table-wrap"><table class="dj-table/g) || []).length === 3);

    // แหกกฎ: n 4 · ผลดี 1 จาก 4 = 25% · เฉลี่ยในทิศที่ทำ (ขาย = −pct) = (−5 − 3 + 4 − 2) / 4 = −1.5 · คาดถูก 1 จาก 4 = 25%
    var ag = statRow("comp:against");
    t("แหกกฎ row: n 4 · ผลดี 25% (1 จาก 4) · เฉลี่ย −1.5% red · คาดถูก 25% (1 จาก 4)",
      cellOf(ag, "n") === "4" && /^25%\s*1 จาก 4$/.test(cellOf(ag, "good")) && cellOf(ag, "avg") === "−1.5%" && /dj-down/.test(cellHtml(ag, "avg")) &&
      /^25%\s*1 จาก 4$/.test(cellOf(ag, "right")), [cellOf(ag, "n"), cellOf(ag, "good"), cellOf(ag, "avg"), cellOf(ag, "right")]);
    // ตามกฎ: n 3 · ผลดี 1 จาก 3 = 33% · เฉลี่ย (6 − 1 − 3) / 3 = +0.67 → +0.7% · คาดถูก 1 จาก 3 (judged = ถูก e + ผิด g + ทรงตัว f) = 33%
    var pr = statRow("comp:per-rule");
    t("ตามกฎ row: n 3 · ผลดี 33% (1 จาก 3) · เฉลี่ย +0.7% green · คาดถูก 33% (1 จาก 3)",
      cellOf(pr, "n") === "3" && /^33%\s*1 จาก 3$/.test(cellOf(pr, "good")) && cellOf(pr, "avg") === "+0.7%" && /dj-up/.test(cellHtml(pr, "avg")) &&
      /^33%\s*1 จาก 3$/.test(cellOf(pr, "right")), [cellOf(pr, "n"), cellOf(pr, "good"), cellOf(pr, "avg"), cellOf(pr, "right")]);
    t("compliance labels are the verdict pills", /class="dj-pill is-good">ตามกฎ</.test(pr) && /class="dj-pill is-bad">แหกกฎ</.test(ag));
    t("insight line compares the two groups (both have enough)",
      /ตามกฎ ดี 33%/.test(textOf(st)) && /แหกกฎ ดี 25%/.test(textOf(st)), textOf(st).slice(0, 300));

    // อารมณ์: กลัว = ขายทั้ง 4 (เท่ากับแหกกฎ) · นิ่ง = ซื้อทั้ง 3 · เสียดาย = s_a ตัวเดียว → ยังน้อยเกินสรุป
    var fear = statRow("feel:fear"), calm = statRow("feel:calm"), reg = statRow("feel:regret");
    t("feeling กลัว row = แหกกฎ numbers", /กลัว/.test(fear) && cellOf(fear, "n") === "4" && /^25%/.test(cellOf(fear, "good")) && cellOf(fear, "avg") === "−1.5%" && /^25%/.test(cellOf(fear, "right")));
    t("feeling นิ่ง row = ตามกฎ numbers", /นิ่ง/.test(calm) && cellOf(calm, "n") === "3" && /^33%/.test(cellOf(calm, "good")) && cellOf(calm, "avg") === "+0.7%");
    t("feeling เสียดาย (n 1 < MIN_STAT_N) → count only + ยังน้อยเกินสรุป, no ratio/average",
      cellOf(reg, "n") === "1" && /ยังน้อยเกินสรุป/.test(cellOf(reg, "good")) && cellOf(reg, "avg") === null &&
      /ยังน้อยเกินสรุป/.test(cellOf(reg, "right")) && !/%/.test(textOf(reg)), textOf(reg));
    t("feelings never picked are not listed", statRow("feel:greed") === "" && statRow("feel:fomo") === "");

    // คาดการณ์: ถูก c, e = 2 · ผิด a, b, g = 3 · ทรงตัว d, f = 2 · ตัดสินได้ 7 → 2/7 = 28.6 → 29% · 3/7 = 42.9 → 43%
    var pRight = statRow("pred:right"), pWrong = statRow("pred:wrong"), pFlat = statRow("pred:flat"), pAll = statRow("pred:judged");
    t("prediction table: ถูก 2 (29%) · ผิด 3 (43%) · ทรงตัว 2 (29%) · ตัดสินได้ 7",
      cellOf(pRight, "n") === "2" && cellOf(pRight, "share") === "29%" && cellOf(pWrong, "n") === "3" && cellOf(pWrong, "share") === "43%" &&
      cellOf(pFlat, "n") === "2" && cellOf(pFlat, "share") === "29%" && cellOf(pAll, "n") === "7",
      [cellOf(pRight, "share"), cellOf(pWrong, "share"), cellOf(pFlat, "share"), cellOf(pAll, "n")]);
    t("ทรงตัว row explains the band from FLAT_BAND_PCT", textOf(pFlat).indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0, textOf(pFlat));
    t("คาดว่าไม่แน่ใจ row: 2 (s_h, s_i) with no share — not part of the denominator",
      cellOf(statRow("pred:unjudged"), "n") === "2" && cellOf(statRow("pred:unjudged"), "share") === "—", textOf(statRow("pred:unjudged")));
    t("numbers right-aligned (dj-num) in stats tables", /<td class="dj-num[^"]*" data-col="n">/.test(ag) && /<td class="dj-num[^"]*" data-col="share">/.test(pRight));

    // แถบภาพรวมใช้ชุดเดียวกัน: ตามกฎ 3 จาก 7 (n/a และ unknown ไม่อยู่ในตัวหาร) · คาดถูก 2 จาก 7 · รอทบทวน 9 (ครบกำหนดทุกรายการ ยังไม่ทบทวน)
    t("summary agrees with the stats: ตามกฎ 3 / 7 (n/a · unknown excluded) · คาดถูก 2 / 7 · รอทบทวน 9",
      tileNum("ตามกฎ") === "3 / 7" && tileNum("คาดถูก") === "2 / 7" && dueTileN() === "9" && entriesN() === "9",
      [tileNum("ตามกฎ"), tileNum("คาดถูก"), dueTileN(), entriesN()]);
    t("stats copy reads MIN_STAT_N", sec("djStats").indexOf("น้อยกว่า " + D.MIN_STAT_N + " รายการ") >= 0);
    // ตัวเลขในคำอธิบายมาจากค่าคงที่ (เปลี่ยนใน sandbox แล้วจอต้องเปลี่ยนตาม)
    var saved = { FLAT_BAND_PCT: D.FLAT_BAND_PCT, MIN_STAT_N: D.MIN_STAT_N };
    D.FLAT_BAND_PCT = 4.5; D.MIN_STAT_N = 9; P.render();
    var st2 = sec("djStats"), sum2 = sec("djSummary");
    var moved = st2.indexOf("±4.5%") >= 0 && st2.indexOf("น้อยกว่า 9 รายการ") >= 0 && st2.indexOf("±2%") < 0 && sum2.indexOf("±4.5%") >= 0;
    D.FLAT_BAND_PCT = saved.FLAT_BAND_PCT; D.MIN_STAT_N = saved.MIN_STAT_N; P.render();
    t("mutated FLAT_BAND_PCT / MIN_STAT_N flow into the stats + summary copy", moved);

    // ระหว่างดึงราคา บอกว่าอาจยังไม่ครบ
    S.outcomesLoading = true; P.render();
    t("stats say prices are still loading", /กำลังดึงราคา/.test(sec("djStats")));
    S.outcomesLoading = false; P.render();
    t("no NaN/undefined/advisory in stats", !LEAK.test(sec("djStats")) && !ADVISORY_TH.test(sec("djStats")) && !ADVISORY_EN.test(sec("djStats")));

    JOURNAL = freshJournal();
    return freshTradesPage();
  }).then(function () {
    // แผน: n < 3 → ยังน้อยเกินสรุป · ไม่มีตัวเลขสัดส่วน/เฉลี่ยในกลุ่มที่น้อยเกิน
    var ag = statRow("comp:against");
    t("small groups: count only + ยังน้อยเกินสรุป", cellOf(ag, "n") === "1" && /ยังน้อยเกินสรุป/.test(cellOf(ag, "good")) && cellOf(ag, "avg") === null);
    t("no insight line when a group is too small", !/ตามกฎ ดี/.test(textOf(sec("djStats"))));
    t("prediction shares hidden when judged < MIN_STAT_N", /ยังน้อยเกินสรุป/.test(textOf(sec("djStats"))) && cellOf(statRow("pred:wrong"), "share") === "—",
      cellOf(statRow("pred:wrong"), "share"));
    JOURNAL = { v: 1, updatedAt: null, entries: [], trades: [] };
    return freshTradesPage();
  }).then(function () {
    t("empty journal → stats placeholder, no tables", /ยังไม่มีบันทึก/.test(sec("djStats")) && !/<table/.test(sec("djStats")));
    t("empty journal → ตามกฎ / คาดถูก show — (nothing to judge yet), not 0 / 0", tileNum("ตามกฎ") === "—" && tileNum("คาดถูก") === "—");
    JOURNAL = freshJournal();
    return freshTradesPage();
  });
});

section("method: stats explained · backup box (Task 13)", function () {
  var D = win.DecisionJournal;
  P.render();
  var m = sec("djMethod");
  t("method explains the stats ratios with the constants", /<h3>สถิติ<\/h3>/.test(m) && /คาดถูก ÷/.test(m) && /ผลดี ÷|ผลดี =/.test(m) &&
    m.indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0 && m.indexOf("น้อยกว่า " + D.MIN_STAT_N + " รายการ") >= 0);
  t("backup box: export button + file input (data-dj-import), neither is primary",
    /<button[^>]*data-dj-export="1"/.test(m) && /<input[^>]*type="file"[^>]*data-dj-import="1"/.test(m) && !/dj-btn-primary/.test(m));
  t("file input sits inside a visible label button", /<label class="dj-btn dj-file gc-btn gc-btn-ghost">[^<]*<input/.test(m));
  t("<details> wired for open state", /<details class="dj-method" data-dj-method="1"/.test(m));
  var mNode = nodeOf("data-dj-method", "1");
  if (mNode) mNode.open = true;
  var tg = handlers["data-dj-method|1|toggle"];
  if (tg) tg({});
  P.render();
  t("details stay open after a re-render once the user opened them", /<details class="dj-method" data-dj-method="1" open>/.test(sec("djMethod")));
  mNode = nodeOf("data-dj-method", "1");
  if (mNode) mNode.open = false;
  if (handlers["data-dj-method|1|toggle"]) handlers["data-dj-method|1|toggle"]({});
  P.render();
  t("…and closed again when the user closes them", /<details class="dj-method" data-dj-method="1">/.test(sec("djMethod")));
  t("backup box shows usage of the server cap", /ใช้พื้นที่/.test(sec("djMethod")));
  var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
  t("CSS: stats, backup and file input styled", /\.dj-backup\s*\{/.test(css) && /\.dj-file-input\s*\{/.test(css) && /\.dj-file:focus-within/.test(css) &&
    /\.dj-insight\s*\{/.test(css) && /\.dj-thin\s*\{/.test(css));
  return null;
});

section("export / import: file round trip · refusals · merge rules · failures (Task 13)", function () {
  var S = P._state;
  var blobs = [], created = [];
  var savedBlob = win.Blob, savedReader = win.FileReader, savedCreate = doc.createElement;
  win.Blob = function (parts, opts) { blobs.push({ text: parts.join(""), type: opts && opts.type }); };
  doc.createElement = function (tag) { var el = mkEl(tag); created.push(el); return el; };
  win.FileReader = function () {
    var self = this;
    this.readAsText = function (f) { setTimeout(function () { self.result = f._text; if (self.onload) self.onload({ target: self }); }, 0); };
  };
  function restore() { win.Blob = savedBlob; win.FileReader = savedReader; doc.createElement = savedCreate; }
  JOURNAL = freshJournal();
  JOURNAL.entries.push(mkEntry({ id: "e_gone", createdAt: "2026-08-01T03:00:00.000Z", date: "2026-08-01", symbol: "NVDA", direction: "up", horizonDays: 7, action: "buy",
    asOfBar: "2026-07-31", close: 100, verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "" } }));
  JOURNAL.entries[2].deletedAt = "2026-09-01T00:00:00.000Z";
  return freshTradesPage().then(function () {
    var n0 = putCalls().length;
    var p = P._exportPayload();
    t("export payload = whole doc incl. tombstones (a restore elsewhere must not resurrect deleted items)",
      p.doc.entries.length === 3 && p.doc.entries.some(function (x) { return x.id === "e_gone" && !!x.deletedAt; }) && p.doc.trades.length === 2);
    t("exportedAt is an ISO stamp", isIso(p.exportedAt), p.exportedAt);
    p.doc.entries[0].context.event = "แก้ในไฟล์";
    t("payload is a copy (editing it does not touch the page state)", S.doc.entries.every(function (x) { return !x.context || x.context.event !== "แก้ในไฟล์"; }));
    clickAttr("data-dj-export", "1");
    var a = created.filter(function (el) { return el.tagName === "A"; })[0];
    var file = blobs.length ? JSON.parse(blobs[blobs.length - 1].text) : null;
    t("export button downloads decision-journal-<today>.json with the doc", !!a && a.download === "decision-journal-2026-10-25.json" &&
      !!file && file.v === 1 && file.doc.entries.length === 3 && file.doc.trades.length === 2 && blobs[blobs.length - 1].type === "application/json", a && a.download);
    t("export never PUTs", putCalls().length === n0);
    t("export says what was saved to the file", /ส่งออก/.test(ioText()) && /บันทึก 2/.test(ioText()) && /ไม้จริง 2/.test(ioText()), ioText());

    privacyLocked = true; fireDoc("portfolio-privacy-changed");
    var nb = blobs.length;
    t("locked: export button disabled with the reason", /<button[^>]*data-dj-export="1"[^>]*disabled/.test(html()) && /ปลดล็อก/.test(sec("djMethod")));
    clickAttr("data-dj-export", "1");
    t("locked: a click (if one gets through) does not write a file", blobs.length === nb);
    privacyLocked = false; fireDoc("portfolio-privacy-changed");

    // นำเข้าไฟล์ผ่านช่องเลือกไฟล์จริง (change → FileReader → JSON → _importPayload)
    var fileDoc = { v: 1, exportedAt: "2026-10-20T00:00:00.000Z", doc: { v: 1, updatedAt: "2026-10-20T00:00:00.000Z", entries: [
      mkEntry({ id: "e_file", createdAt: "2026-10-02T03:00:00.000Z", date: "2026-10-02", symbol: "NVDA", direction: "up", horizonDays: 30, action: "hold",
        asOfBar: "2026-10-01", close: 100, verdict: { compliance: "n/a", supports: [], opposes: [], rulesSay: "buy", why: "" } })
    ], trades: [] } };
    var el = nodeOf("data-dj-import", "1");
    t("file input wired on change", !!el && typeof handlers["data-dj-import|1|change"] === "function");
    el.files = [{ name: "backup.json", _text: JSON.stringify(fileDoc) }];
    el.value = "C:\\fakepath\\backup.json";
    handlers["data-dj-import|1|change"]({ target: el });
    return flush().then(flush).then(function () { return [n0, el]; });
  }).then(function (r) {
    t("file import → one PUT with the new entry", putCalls().length === r[0] + 1 && lastPut().entries.some(function (x) { return x.id === "e_file"; }));
    t("…input cleared so the same file can be picked again", r[1].value === "");
    t("…status next to the buttons: saved on the server", /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(ioText()) && /นำเข้า/.test(ioText()), ioText());
    t("…tombstone kept in the PUT", lastPut().entries.some(function (x) { return x.id === "e_gone" && !!x.deletedAt; }));
    var el = nodeOf("data-dj-import", "1");
    el.files = [{ name: "broken.json", _text: "{ not json" }];
    var n = putCalls().length;
    handlers["data-dj-import|1|change"]({ target: el });
    return flush().then(function () { return n; });
  }).then(function (n) {
    t("broken JSON file → readable message, no PUT", putCalls().length === n && /อ่านไฟล์ไม่ได้/.test(ioText()), ioText());

    // ไฟล์มีรายการที่เซิร์ฟเวอร์ไม่รับ → ข้ามเฉพาะตัวนั้น (บอกเหตุผล) ตัวที่ดีนำเข้าได้
    return P._importPayload({ v: 1, doc: { v: 1, entries: [
      { id: "e_ok2", date: "2026-10-03", symbol: "NVDA", createdAt: "2026-10-03T00:00:00Z", updatedAt: "2026-10-03T00:00:00Z", context: { feelings: [] }, view: { direction: "up", horizonDays: 7 }, action: { kind: "none" }, rules: {}, verdict: { compliance: "n/a" }, review: {} },
      { id: "e_bad", date: "2026-02-30", symbol: "NVDA", updatedAt: "2026-10-03T00:00:00Z" }
    ], trades: [{ id: "t_bad", date: "2026-10-01", symbol: "  ", side: "buy", qty: 1, price: 1, updatedAt: "2026-10-03T00:00:00Z" }] } });
  }).then(function (ok) {
    var b = lastPut();
    t("invalid items skipped, valid one imported", ok === true && b.entries.some(function (x) { return x.id === "e_ok2"; }) &&
      !b.entries.some(function (x) { return x.id === "e_bad"; }) && !b.trades.some(function (x) { return x.id === "t_bad"; }));
    t("…and the message says how many were skipped and why (วันที่ · สัญลักษณ์)", /ข้าม 2 รายการ/.test(ioText()) && /วันที่/.test(ioText()) && /สัญลักษณ์/.test(ioText()), ioText());
    var n = putCalls().length;
    return P._importPayload({ v: 1, doc: { v: 1, entries: [{ id: 5, date: "2026-10-01", symbol: "X" }], trades: [] } }).then(function (ok2) { return [ok2, n]; });
  }).then(function (r) {
    t("nothing importable → false, no PUT, reason shown", r[0] === false && putCalls().length === r[1] && /ไม่มีรายการที่นำเข้าได้/.test(ioText()), ioText());
    // สำเนาเก่าของ e_fix1 (updatedAt เก่ากว่า) ต้องไม่ทับของบนเซิร์ฟเวอร์ · ไม่มีอะไรใหม่ = ไม่ส่ง
    var old = JSON.parse(JSON.stringify(freshJournal().entries[0]));
    old.updatedAt = "2026-08-01T00:00:00.000Z";
    old.context.event = "สำเนาเก่า";
    var n = putCalls().length;
    return P._importPayload({ v: 1, doc: { v: 1, entries: [old], trades: [] } }).then(function (ok3) { return [ok3, n]; });
  }).then(function (r) {
    t("older copy only → nothing new, no PUT, says so", r[0] === true && putCalls().length === r[1] && /ไม่มีอะไรใหม่/.test(ioText()), ioText());
    t("…page copy not overwritten by the older one", S.doc.entries.filter(function (x) { return x.id === "e_fix1"; })[0].context.event === "ข่าวร้าย ตลาดลง");
    // ไฟล์ที่มีทั้งของใหม่ + สำเนาที่ตราประทับเท่ากัน + สำเนาเก่า → ส่ง แต่ตัวที่เท่ากัน/เก่ากว่าต้องไม่ทับของในหน้า
    var fx = freshJournal();
    var tie = JSON.parse(JSON.stringify(fx.entries[0]));
    tie.context.event = "สำเนาตราประทับเท่ากัน";
    var older = JSON.parse(JSON.stringify(fx.entries[1]));
    older.updatedAt = "2026-01-01T00:00:00.000Z";
    older.action.plan = "สำเนาเก่า";
    return P._importPayload({ v: 1, doc: { v: 1, entries: [tie, older,
      { id: "e_mix", date: "2026-10-05", symbol: "NVDA", createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z", context: { feelings: [] },
        view: { direction: "up", horizonDays: 7 }, action: { kind: "none" }, rules: {}, verdict: { compliance: "n/a" }, review: {} }], trades: [] } });
  }).then(function (ok) {
    var b = lastPut();
    t("mixed file: new item sent; same-stamp and older copies do not replace the page copies", ok === true && !!entryIn(b, "e_mix") &&
      entryIn(b, "e_fix1").context.event === "ข่าวร้าย ตลาดลง" && entryIn(b, "e_fix2").action.plan === "" &&
      /ใหม่ 1/.test(ioText()) && /อัปเดต 0/.test(ioText()), [entryIn(b, "e_fix1").context.event, entryIn(b, "e_fix2").action.plan, ioText()]);
    var newer = JSON.parse(JSON.stringify(freshJournal().entries[1]));
    newer.updatedAt = "2026-10-24T00:00:00.000Z";
    newer.action.plan = "แผนจากเครื่องอื่น";
    return P._importPayload({ v: 1, doc: { v: 1, entries: [newer], trades: [] } });
  }).then(function (ok) {
    t("newer copy of an existing id wins (merge by id, newer updatedAt)", ok === true &&
      entryIn(lastPut(), "e_fix2").action.plan === "แผนจากเครื่องอื่น" && /อัปเดต 1/.test(ioText()), ioText());
    return P._importPayload({ v: 1, doc: { v: 2, entries: [], trades: [] } });
  }).then(function (ok) {
    t("doc version ≠ engine VERSION → false with a reason", ok === false && /ไม่ใช่ไฟล์สำรองของ Decision Journal|เวอร์ชัน/.test(ioText()), ioText());
    failPut = 500;
    return P._importPayload({ v: 1, doc: { v: 1, entries: [{ id: "e_draft_imp", date: "2026-10-04", symbol: "NVDA", createdAt: "2026-10-04T00:00:00Z", updatedAt: "2026-10-04T00:00:00Z",
      context: { feelings: [] }, view: { direction: "up", horizonDays: 7 }, action: { kind: "none" }, rules: {}, verdict: { compliance: "n/a" }, review: {} }], trades: [] } });
  }).then(function (ok) {
    failPut = null;
    t("PUT fails → false, kept as a local draft, never 'saved'", ok === false && !!draftObj() && draftObj().entries.some(function (x) { return x.id === "e_draft_imp"; }) &&
      !/บันทึกบนเซิร์ฟเวอร์แล้ว/.test(ioText()) && /ยังไม่ถึงเซิร์ฟเวอร์|ร่าง/.test(ioText()), ioText());
    t("no NaN/undefined/advisory after imports", !LEAK.test(html()) && !ADVISORY_TH.test(html()) && !ADVISORY_EN.test(html()), (LEAK.exec(html()) || [])[0]);
    restore();
    JOURNAL = freshJournal();
    return freshTradesPage();
  }, function (e) { failPut = null; restore(); throw e; });
});

section("browser-probe fixes (2026-10-26): mobile width · import copy · disabled file label", function () {
  var S = P._state;
  // Chrome จริงที่จอ 390: ข้อความโปรแกรมอ่านจอ (.dj-sr, position:absolute) ในคอลัมน์ "จัดการ" ของตารางไม้จริง
  // ไม่มีบรรพบุรุษที่ position ภายในกล่องเลื่อน จึงถูกวางนอกกล่องและถ่างหน้าเป็น 635px
  // VM วาดเลย์เอาต์ไม่ได้ จึงล็อกที่ต้นเหตุ: กล่องตารางต้องเป็น containing block ของ .dj-sr
  var cssRaw = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
  var wrapRule = (/\.dj-table-wrap\s*\{([^}]*)\}/.exec(cssRaw) || [])[1] || "";
  t("table wrapper is the containing block for its absolute .dj-sr (page stays 390px wide on a phone)",
    /position\s*:\s*relative/.test(wrapRule) && /overflow-x\s*:\s*auto/.test(wrapRule), wrapRule);
  t("…and .dj-sr is still absolutely positioned (the reason the wrapper must be relative)", /\.dj-sr\s*\{[^}]*position\s*:\s*absolute/.test(cssRaw));
  // ข้อความนำเข้าต้องไม่สัญญาว่า "ไม่ลบของที่มีอยู่" — การลบที่ใหม่กว่าในไฟล์ลบที่นี่ด้วย (merge ตาม id)
  P.render();
  var m = sec("djMethod");
  t("import copy no longer promises it never deletes", m.indexOf("ไม่ลบของที่มีอยู่") < 0 && /รวมถึงการลบ/.test(m), (/สำรองข้อมูล[\s\S]{0,260}/.exec(m) || [""])[0]);
  // ระหว่างบันทึก ช่องไฟล์ปิด → ป้ายที่มองเห็นต้องปิดตาม (aria-disabled + class) ไม่ใช่กดแล้วเงียบ
  var was = S.saving;
  S.saving = true; P.render();
  var busy = sec("djMethod");
  S.saving = was; P.render();
  var idle = sec("djMethod");
  t("saving: file label looks and announces disabled", /<label class="dj-btn dj-file is-disabled gc-btn gc-btn-ghost" aria-disabled="true">/.test(busy) &&
    /<input[^>]*data-dj-import="1"[^>]*disabled/.test(busy), (/<label class="dj-btn dj-file[^>]*>/.exec(busy) || [""])[0]);
  t("idle: file label enabled again", /<label class="dj-btn dj-file gc-btn gc-btn-ghost">/.test(idle) && !/aria-disabled/.test((/<label class="dj-btn dj-file[^>]*>/.exec(idle) || [""])[0]));
  t("CSS: disabled file label styled", /\.dj-file\.is-disabled\s*\{/.test(cssRaw));
  // จอมือถือ: วันที่ในช่องผลจริงเคยถูกตัดกลางคำ ("ครบ 2026-10-" / "31") เพราะ .dj-hz-s ตัดได้ทุกที่
  t("CSS: .dj-nw keeps a date/price on one line", /\.dj-nw\s*\{[^}]*white-space\s*:\s*nowrap/.test(cssRaw));
  // ไม้เปิดอยู่: fixture ไม้จริง NVDA ซื้อ 10 ขาย 4 → เปิดอยู่ 1 สัญลักษณ์ = NVDA → บรรทัดใต้ป้ายต้องบอกชื่อ ไม่ใช่คำว่า "สัญลักษณ์" เฉย ๆ
  t("open-positions tile names the symbol(s)", /<div class="dj-tile-l">ไม้เปิดอยู่<\/div><div class="dj-tile-s">NVDA<\/div>/.test(sec("djSummary")),
    (/ไม้เปิดอยู่<\/div>[\s\S]{0,80}/.exec(sec("djSummary")) || [""])[0]);
  JOURNAL = freshJournal();
  return freshLogPage().then(function () { return P._loadOutcomes(); }).then(function () {
    var c = cardOf("e_fix1");
    // e_fix1 = 2026-09-01: +7 → 2026-09-08 ปิด 103 (scored) · +90 → 2026-11-30 ยังไม่ปิด (pending)
    t("scored cell: price and date each kept whole", /ปิด <span class="dj-nw">103\.00<\/span> · <span class="dj-nw">2026-09-08<\/span>/.test(hzCell(c, 7)), hzCell(c, 7));
    t("pending cell: 'ครบ' + a date that never splits", /ครบ <span class="dj-nw">2026-11-30<\/span>/.test(hzCell(c, 90)), hzCell(c, 90));
    t("no NaN/undefined in the cards after the change", !LEAK.test(sec("djLog")));
    JOURNAL = freshJournal();
    return freshTradesPage();
  });
});

// ============================================================
// dj-3 (2026-10-26) — ปรับหน้าตามภาพที่ผู้ใช้ส่งมา: หัวหน้า · ค้นหา · ธีม · สองคอลัมน์ · ขั้น 1–5 · สีประจำหมวด
//   พฤติกรรมเดิมทุกอย่าง (id · data-dj-* · ข้อความ) ต้องอยู่ครบ — เทสต์ชุดเดิมด้านบนยังผ่าน
// ============================================================
function typeSearch(v) {
  var el = nodeOf("data-dj-search", "1");
  var fn = handlers["data-dj-search|1|input"];
  if (!el || !fn) return false;
  el.value = v;
  fn({ target: el });
  return true;
}
function headerHtml() {
  var h = html(), i = h.indexOf('<header class="dj-head">');
  return i < 0 ? "" : h.slice(i, h.indexOf("</header>", i) + 9);
}

section("restyle dj-3: layout · tiles · section icons · steps · colour hooks", function () {
  var D = win.DecisionJournal;
  var S = P._state;
  JOURNAL = freshJournal();
  return freshLogPage().then(function () {
    var h = html();
    // เลย์เอาต์: ฟอร์มซ้าย · บันทึกทั้งหมด + สถิติขวา (DOM: cols → djNew → col-log → djLog → djStats → djTrades)
    var at = {
      cols: h.indexOf('<div class="dj-cols">'), formCol: h.indexOf('<div class="dj-col dj-col-form">'), news: h.indexOf('id="djNew"'),
      logCol: h.indexOf('<div class="dj-col dj-col-log">'), log: h.indexOf('id="djLog"'), stats: h.indexOf('id="djStats"'), trades: h.indexOf('id="djTrades"')
    };
    t("two columns: the form column holds djNew · the log column holds djLog then djStats · trades below",
      at.cols >= 0 && at.cols < at.formCol && at.formCol < at.news && at.news < at.logCol && at.logCol < at.log && at.log < at.stats &&
      at.stats < at.trades && h.slice(at.formCol, at.logCol).indexOf('id="djLog"') < 0, at);
    // dj-8: ส่วนที่เป็นการ์ดทั้งส่วน = การ์ดแก้วใบเดียว (gc-card gc-neutral) — ดู decision-journal-glass-test.js
    t("djNew and djLog are whole-card sections · the summary heading is for screen readers only",
      /<section id="djNew" class="dj-block is-card gc-card gc-neutral"/.test(h) && /<section id="djLog" class="dj-block is-card gc-card gc-neutral"/.test(h) &&
      /<h2 id="djSummaryH" class="dj-sr">ภาพรวม<\/h2>/.test(h));
    var heads = { djReview: "amber", djNew: "green", djLog: "indigo", djStats: "violet", djTrades: "sky", djMethod: "slate" };
    var noIcon = Object.keys(heads).filter(function (id) {
      return !new RegExp('<div class="dj-block-head"><span class="dj-ico" data-hue="' + heads[id] + '"><svg').test(sec(id));
    });
    t("each section heading carries its coloured icon", noIcon.length === 0, noIcon);

    // กล่องสรุป: สีตามภาพ (ม่วงคราม · เขียว · ชมพู · เหลือง · ฟ้า) · ใบแรกเป็นลิงก์ไปบันทึกทั้งหมด
    var sum = sec("djSummary");
    t("first tile links to the log, with a chevron", /<a class="dj-tile is-link gc-card gc-tile gc-neutral" data-hue="indigo" href="#djLog">/.test(sum) && /class="dj-tile-go"/.test(sum));
    t("tile colours: indigo · green · pink · amber · sky", ["indigo", "green", "pink", "amber", "sky"].every(function (hue) {
      return new RegExp('class="dj-tile[^"]*" data-hue="' + hue + '"').test(sum);
    }));
    t("every tile has its icon before the number",
      (sum.match(/<span class="dj-ico"><svg/g) || []).length === (sum.match(/<div class="dj-tile-n/g) || []).length &&
      (sum.match(/<div class="dj-tile-n/g) || []).length === 5);

    // ไอคอนเป็นของประกอบ · ไม่มีอีโมจิแทนไอคอน
    t("every svg icon is aria-hidden and unfocusable", countOf(/<svg class="dj-svg"/g) > 20 &&
      countOf(/<svg class="dj-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">/g) === countOf(/<svg /g));
    var EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    t("no emoji standing in for icons", !EMOJI.test(h), (EMOJI.exec(h) || [])[0]);

    // ฟอร์ม: 5 ขั้นมีลำดับจริง (กรอก → ดูกฎ → บันทึก)
    var nw = sec("djNew");
    var stepHues = [], re = /<div class="dj-step" data-hue="([a-z]+)">/g, m;
    while ((m = re.exec(nw)) !== null) stepHues.push(m[1]);
    t("form = five numbered steps: blue → green → sky → amber → violet", stepHues.join() === "blue,green,sky,amber,violet", stepHues);
    t("each step title is an h3 that also says its number to screen readers", [1, 2, 3, 4, 5].every(function (k) {
      return new RegExp('<h3 class="dj-step-t" id="djStep' + k + 'T"><span class="dj-sr">ขั้นที่ ' + k + " · </span>").test(nw);
    }));
    function stepOf(id) {
      var i = nw.indexOf('id="' + id + '"');
      var s = nw.lastIndexOf('<div class="dj-step" data-hue="', i);
      return i < 0 || s < 0 ? null : (/data-hue="([a-z]+)"/.exec(nw.slice(s)) || [])[1];
    }
    t("every field sits in its step",
      stepOf("djSymbol") === "blue" && stepOf("djDate") === "blue" && stepOf("djEvent") === "green" && stepOf("djFeel_fear") === "green" &&
      stepOf("djDirection") === "sky" && stepOf("djHorizon") === "sky" && stepOf("djAction") === "sky" && stepOf("djConviction") === null &&
      stepOf("djWithTrade") === "sky" && stepOf("djQty") === "sky" && stepOf("djCurrency") === "sky" && stepOf("djPlan") === "amber" &&
      stepOf("djRulePanel") === "violet",
      [stepOf("djSymbol"), stepOf("djEvent"), stepOf("djAction"), stepOf("djQty"), stepOf("djPlan"), stepOf("djRulePanel")]);
    t("textareas without a visible label are named by their step title",
      /<textarea id="djEvent"[^>]*aria-labelledby="djStep2T"/.test(nw) && /<textarea id="djPlan"[^>]*aria-labelledby="djStep4T"/.test(nw));
    t("the five fields save() requires are marked and announced required",
      (nw.match(/<span class="dj-req" aria-hidden="true">\*<\/span>/g) || []).length === 5 &&
      ["djSymbol", "djDate"].every(function (id) { return new RegExp('<input id="' + id + '"[^>]*aria-required="true"').test(nw); }) &&
      ["djDirection", "djHorizon", "djAction"].every(function (id) { return new RegExp('<select id="' + id + '"[^>]*aria-required="true"').test(nw); }));
    t("save row: บันทึก (primary) → ดูว่ากฎบอกอะไร → status, both buttons with an icon", (function () {
      var i = nw.indexOf('class="dj-actions dj-save-row"'), a = nw.indexOf('id="djSaveBtn"'), b = nw.indexOf('id="djPreviewBtn"'), c = nw.indexOf('id="djSaveStatus"');
      return i >= 0 && i < a && a < b && b < c &&
        /id="djSaveBtn" class="dj-btn dj-btn-primary gc-btn"[^>]*><svg[^>]*>[\s\S]*?<\/svg><span>บันทึก<\/span>/.test(nw) &&
        /id="djPreviewBtn"[^>]*><svg[^>]*>[\s\S]*?<\/svg><span>ดูว่ากฎบอกอะไร<\/span>/.test(nw);
    })());

    // ชิปอารมณ์: สีเฉพาะตัว + ไอคอน · คลาสยังเป็น dj-chip / dj-chip is-on (syncFormChrome ตั้งคลาสใหม่ทั้งก้อน)
    var FEEL_HUE = { fear: "rose", greed: "amber", fomo: "blue", confident: "green", unsure: "indigo", bored: "slate", regret: "violet", calm: "teal" };
    t("feeling chips: own colour + icon, Thai label kept", D.FEELINGS.every(function (f) {
      return new RegExp('class="dj-chip" aria-pressed="false" data-dj-feel="' + f.key + '" data-hue="' + FEEL_HUE[f.key] +
        '" id="djFeel_' + f.key + '"><svg[^>]*>[\\s\\S]*?</svg>' + f.thai + "</button>").test(nw);
    }));
    var distinct = {};
    D.FEELINGS.forEach(function (f) { distinct[FEEL_HUE[f.key]] = 1; });
    t("eight feelings, eight distinct colours", D.FEELINGS.length === 8 && Object.keys(distinct).length === 8);
    clickAttr("data-dj-feel", "fear");
    P.render();
    t("a picked chip keeps its colour hook", /class="dj-chip is-on" aria-pressed="true" data-dj-feel="fear" data-hue="rose"/.test(html()));
    clickAttr("data-dj-feel", "fear");
    P.render();
    t("…and unpicking clears it", S.form.feelings.length === 0 && countOf(/dj-chip is-on/g) === 0);

    // สถิติ: การ์ดต่อกลุ่ม · แถวอารมณ์มีไอคอนสีเดียวกับชิป
    var st = sec("djStats");
    t("stats: one card per group (ตามกฎ vs แหกกฎ · อารมณ์ · ที่คาดไว้)",
      /<div class="dj-stat-card" data-hue="green"><div class="dj-stat-head"><span class="dj-ico"><svg[\s\S]*?<\/svg><\/span><h3 class="dj-sub-h">ตามกฎ vs แหกกฎ/.test(st) &&
      /<div class="dj-stat-card" data-hue="orange">[\s\S]*?<h3 class="dj-sub-h">ตามอารมณ์ตอนตัดสินใจ/.test(st) &&
      /<div class="dj-stat-card" data-hue="pink">[\s\S]*?<h3 class="dj-sub-h">ตามที่คาดไว้/.test(st));
    t("feeling rows carry the chip's colour + icon", /data-dj-stat="feel:fear"><th scope="row"><span class="dj-feel" data-hue="rose"><svg/.test(st));

    // CSS: ทุกสีที่หน้าวาดมีที่มา · สองคอลัมน์จาก container query · ไม่มีเส้นสีหนาด้านข้าง · ธีมคุมตัวควบคุมของเบราว์เซอร์
    var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    var used = {};
    (html().match(/data-hue="[a-z]+"/g) || []).forEach(function (s) { used[s.slice(10, -1)] = 1; });
    var noMap = Object.keys(used).filter(function (hue) { return css.indexOf('.dj-page [data-hue="' + hue + '"] {') < 0; });
    t("CSS: every colour the page draws has a data-hue mapping", Object.keys(used).length >= 10 && noMap.length === 0, [Object.keys(used), noMap]);
    t("CSS: two columns from a container query on the page",
      /\.dj-page\s*\{[^}]*container:\s*dj \/ inline-size/.test(css) &&
      /@container dj \(min-width: \d+px\)\s*\{\s*\.dj-cols\s*\{[^}]*grid-template-columns:\s*minmax/.test(css));
    t("CSS: no coloured border-left/right above 1px anywhere", !/border-(left|right):\s*[2-9]/.test(css));
    t("CSS: native controls follow the theme (color-scheme)",
      /color-scheme:\s*dark/.test(css) && /html\[data-theme="light"\] \.dj-page\s*\{\s*color-scheme:\s*light/.test(css));
    // dj-8 (2026-11-22): เลขขั้น/ไอคอนหัวส่วน/ไอคอนสถิติอยู่บนการ์ดแก้วเสมอ (แก้วเข้มทั้งสองธีม) — เจตนาเดิม "ตัวเลข/ไอคอนอ่านออก"
    //   = พื้นสีสดทึบ + เส้นเข้ม (--dj-on-s เข้มบนแก้ว) เหมือนกันทั้งสองธีม ไม่มีกฎธีมสว่างทับ
    t("CSS: step numbers · heading icons · stat icons = solid hue + dark glyph on the glass, same in both themes",
      /\.dj-step-n\s*\{[^}]*background:\s*var\(--dj-h\);\s*color:\s*var\(--dj-on-s\)/.test(css) &&
      /\.dj-block-head > \.dj-ico\s*\{[^}]*background:\s*var\(--dj-h\);\s*color:\s*var\(--dj-on-s\)/.test(css) &&
      /\.dj-stat-head > \.dj-ico\s*\{[^}]*background:\s*var\(--dj-h\);\s*color:\s*var\(--dj-on-s\)/.test(css) &&
      /\.dj-page \.gc-card\s*\{[^}]*--dj-on-s:\s*#0b1220/.test(css) &&
      !/html\[data-theme="light"\] \.dj-(step-n|block-head > \.dj-ico|stat-head > \.dj-ico)/.test(css));
    t("CSS: picked chip, search box and new button styled · reduced motion respected",
      /\.dj-chip\.is-on\s*\{/.test(css) && /\.dj-search-input\s*\{/.test(css) && /\.dj-new-btn\s*\{/.test(css) && /prefers-reduced-motion:\s*reduce/.test(css));
    t("no NaN/undefined, advisory words or money in titles after the restyle", !LEAK.test(html()) && !ADVISORY_TH.test(html()) &&
      !ADVISORY_EN.test(html()) && !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()), (LEAK.exec(html()) || [])[0]);
  });
});

section("restyle dj-3: header search · theme buttons · jump to the form", function () {
  var S = P._state;
  JOURNAL = freshJournal();
  return freshLogPage().then(function () {
    t("search box empty at start", /<input id="djSearch"[^>]*value=""/.test(headerHtml()) && !S.filters.q);
    t("typing searches the log (event text)", typeSearch("ข่าวร้าย") && logIds().join() === "e_fix1" &&
      /แสดง 1 จาก 2/.test(sec("djLog")) && /ค้นหา “ข่าวร้าย”/.test(sec("djLog")), logIds());
    t("…the typed text is kept in the header box", /<input id="djSearch"[^>]*value="ข่าวร้าย"/.test(headerHtml()));
    // 2026-12-18: ทั้งสองบันทึกมี "SMA200" ในเหตุผลแล้ว → ค้นส่วนที่มีเฉพาะ e_fix1 ("ENTRY · ยังเป็นขาขึ้น") ด้วยตัวพิมพ์เล็ก
    typeSearch("entry · ยังเป็น");
    t("search reaches the frozen rule reason (ENTRY · ยังเป็นขาขึ้น), case-insensitive", logIds().join() === "e_fix1", logIds());
    typeSearch("ptt   ซื้อ");
    t("several words must all match (symbol + action)", logIds().join() === "e_fix2", logIds());
    // แยก "ทุกคำ" ออกจาก "คำไหนก็ได้": NVDA เป็นไม้ขาย · ซื้อเป็นของ PTT → ทุกคำ = ไม่เจอ (คำไหนก็ได้ = เจอทั้งคู่)
    typeSearch("nvda ซื้อ");
    t("…one word from each of two entries matches neither", logCount() === 0, logIds());
    typeSearch("ไม่มีคำนี้แน่นอน");
    t("no match → says so for the search and offers the clear button", logCount() === 0 &&
      /ไม่มีบันทึกที่ตรงกับคำค้น “ไม่มีคำนี้แน่นอน”/.test(sec("djLog")) && /data-dj-filter-clear="1"/.test(sec("djLog")));
    changeAttr("data-dj-filter", "symbol", "NVDA");
    t("search + a filter → the message names both", /ไม่มีบันทึกที่ตรงกับตัวกรองและคำค้น/.test(sec("djLog")));
    clickAttr("data-dj-filter-clear", "1");
    t("clear resets the search too (state and the header box)", logCount() === 2 && !S.filters.q && !S.filters.symbol &&
      /<input id="djSearch"[^>]*value=""/.test(headerHtml()));
    typeSearch("   ");
    t("spaces only = no search", !S.filters.q && logCount() === 2);

    // พิมพ์อยู่ในช่องค้นหา: หน้าไม่ถูกวาดใหม่ทั้งก้อน (เคอร์เซอร์/IME ไม่หลุด) — วาดใหม่เฉพาะบันทึกทั้งหมด
    var MARK = "<!--search-typing-->";
    doc.activeElement = doc.getElementById("djSearch");
    els.djRoot.innerHTML = html() + MARK;
    typeSearch("NVDA");
    var logNow = els.djLog.innerHTML;
    t("typing with focus in the box: page not rebuilt, only the log redrawn", html().indexOf(MARK) >= 0 &&
      /data-dj-entry="e_fix1"/.test(logNow) && !/data-dj-entry="e_fix2"/.test(logNow) && !/<section/.test(logNow));
    P.render();
    t("…an async render while typing leaves the header (and the box) alone", html().indexOf(MARK) >= 0);
    doc.activeElement = null;
    typeSearch("");
    t("…blur + clear → full page again with both entries", html().indexOf(MARK) < 0 && logCount() === 2);

    // ปุ่มธีม: ใช้ตัวคุมธีมของทั้งเว็บ (theme.js) · ไม่มีตัวคุม = ไม่แสดงปุ่ม
    t("no theme buttons without the site theme controller", !/data-dj-theme=/.test(headerHtml()));
    var calls = [], cur = "dark";
    win.AppTheme = { get: function () { return cur; }, set: function (x) { calls.push(x); cur = x; }, toggle: function () {} };
    P.render();
    var hh = headerHtml();
    t("with the controller: sun + moon buttons, the current theme pressed",
      /role="group" aria-label="ธีมของหน้า"/.test(hh) &&
      /<button type="button" id="djTheme_light" class="dj-theme-b" data-dj-theme="light" aria-pressed="false" aria-label="ธีมสว่าง">/.test(hh) &&
      /<button type="button" id="djTheme_dark" class="dj-theme-b" data-dj-theme="dark" aria-pressed="true" aria-label="ธีมมืด">/.test(hh));
    clickAttr("data-dj-theme", "light");
    t("clicking the sun sets the site theme and flips the pressed state in place",
      calls.join() === "light" && els.djTheme_light.attributes["aria-pressed"] === "true" && els.djTheme_dark.attributes["aria-pressed"] === "false",
      [calls, els.djTheme_light.attributes["aria-pressed"], els.djTheme_dark.attributes["aria-pressed"]]);
    P.render();
    t("…and a re-render keeps the new state", /data-dj-theme="light" aria-pressed="true"/.test(headerHtml()));
    delete win.AppTheme;
    P.render();

    // + บันทึกใหม่ → ไปที่ฟอร์ม แล้วโฟกัสช่องสัญลักษณ์
    var focused = 0;
    var sym = doc.getElementById("djSymbol"), oldFocus = sym.focus;
    sym.focus = function () { focused++; };
    t("+ บันทึกใหม่ jumps to the form and focuses the symbol box", clickAttr("data-dj-jump", "new") && focused === 1, focused);
    sym.focus = oldFocus;
    t("no leaks in the header", !LEAK.test(headerHtml()));
  });
});

// ============================================================
// dj-4 (2026-10-29) — บันทึกทั้งหมดเป็นรายการ: แถวย่อบอกแค่สิ่งที่ต้องสแกน · แตะแล้วกางรายละเอียด
//   ผู้ใช้: "ดูยากมาก เพราะข้อมูลแสดงเยอะ อยากให้เป็น list แล้วถ้าอยากดูรายละเอียดค่อยกดเข้าไป"
// ============================================================
function rowOfEntry(id) {   // <summary> ของแถวนั้น
  var c = cardOf(id), i = c.indexOf("<summary"), j = c.indexOf("</summary>");
  return i < 0 || j < 0 ? "" : c.slice(i, j + 10);
}
function detOf(id) { var m = /<details class="dj-entry-det"[^>]*>/.exec(cardOf(id)); return m ? m[0] : ""; }
function toggleEntry(id, open) {
  var el = nodeOf("data-dj-open", id), fn = handlers["data-dj-open|" + id + "|toggle"];
  if (!el || !fn) return false;
  el.open = open;
  fn({ target: el });
  return true;
}

section("log as a list: compact rows · tap to expand (dj-4)", function () {
  var S = P._state;
  S.openEntries = {};
  JOURNAL = freshJournal();
  return freshLogPage().then(function () { return P._loadOutcomes(); }).then(function () {
    var r1 = rowOfEntry("e_fix1"), r2 = rowOfEntry("e_fix2");
    t("every log card is a <details> row, collapsed by default",
      detOf("e_fix1") === '<details class="dj-entry-det" data-dj-open="e_fix1">' && detOf("e_fix2") === '<details class="dj-entry-det" data-dj-open="e_fix2">',
      [detOf("e_fix1"), detOf("e_fix2")]);
    t("row line 1: date · symbol · action · compliance",
      /2026-09-01/.test(r1) && /NVDA/.test(r1) && /class="dj-act" data-hue="violet">ขาย</.test(r1) && /class="dj-pill is-bad">แหกกฎ</.test(r1));
    t("row shows feelings as coloured icons, named for screen readers",
      /class="dj-row-feel" data-hue="rose"><svg[\s\S]*?<\/svg><span class="dj-sr">กลัว<\/span>/.test(r1));
    // e_fix1: คาดลง 1 สัปดาห์ · +7 = 103 เทียบ 100 = +3.0% (เกิน ±2%) → ขึ้น = คาดผิด
    t("row line 2: expectation → result at the own horizon (scored = % + คาดถูก/ผิด)",
      /คาดลง · 1 สัปดาห์/.test(textOf(r1)) && /\+3\.0%/.test(r1) && /class="dj-row-pct dj-up"/.test(r1) && /class="dj-pill is-bad">คาดผิด</.test(r1), textOf(r1));
    // e_fix2: คาดขึ้น 3 เดือน · ครบ 2026-10-20 + 90 = 2027-01-18 ยังไม่ถึง
    t("pending row says รอผล with the due date kept whole",
      /คาดขึ้น · 3 เดือน/.test(textOf(r2)) && /รอผล · ครบ <span class="dj-nw">2027-01-18<\/span>/.test(r2), textOf(r2));
    t("row is short: no rule chips, event text, horizon cells or delete button in the summary",
      r1.length > 0 && !/dj-rchip|ข่าวร้าย|data-hz=|data-dj-del/.test(r1));
    t("details stay in the DOM under the row (rules · event · horizon cells · delete)",
      /Model 7C บอกว่า/.test(cardOf("e_fix1")) && /ข่าวร้าย ตลาดลง/.test(cardOf("e_fix1")) && /data-hz="7"/.test(cardOf("e_fix1")) && /data-dj-del="e_fix1"/.test(cardOf("e_fix1")));
    t("summary has an id (keyboard focus survives a re-render)", /<summary class="dj-entry-sum" id="djRow-e_fix1">/.test(cardOf("e_fix1")));
    t("log header says rows open on tap", /แตะรายการเพื่อดูรายละเอียด/.test(sec("djLog")));
    // กาง → จำไว้ · วาดใหม่แล้วยังกาง · พับ → ลืม
    t("expanding a row is remembered", toggleEntry("e_fix1", true) && S.openEntries.e_fix1 === true);
    P.render();
    t("…a re-render keeps it open, the other stays closed",
      detOf("e_fix1") === '<details class="dj-entry-det" data-dj-open="e_fix1" open>' && detOf("e_fix2").indexOf(" open") < 0);
    t("collapsing forgets it", toggleEntry("e_fix1", false) && !S.openEntries.e_fix1);
    P.render();
    t("…and it renders closed again", detOf("e_fix1").indexOf(" open") < 0);
    // ถามยืนยันลบ → แถวต้องกางให้เห็นปุ่มยืนยัน · ยกเลิก → พับกลับ (ไม่ได้จำว่ากาง)
    clickAttr("data-dj-del", "e_fix1");
    t("delete confirm opens its row", detOf("e_fix1").indexOf(" open") > 0 && /data-dj-del-confirm="e_fix1"/.test(cardOf("e_fix1")));
    clickAttr("data-dj-del-cancel", "e_fix1");
    t("…cancel closes it again", detOf("e_fix1").indexOf(" open") < 0);
    t("no NaN/undefined in rows", !LEAK.test(sec("djLog")), (LEAK.exec(sec("djLog")) || [])[0]);
    var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    t("CSS: summary marker hidden, open row highlighted, chevron turns",
      /\.dj-entry-sum::-webkit-details-marker\s*\{[^}]*display:\s*none/.test(css) && /\.dj-entry-sum\s*\{[^}]*list-style:\s*none/.test(css) &&
      /\.dj-entry-det\[open\] > \.dj-entry-sum\s*\{/.test(css) && /\.dj-entry-det\[open\] \.dj-row-chev\s*\{[^}]*rotate/.test(css));
  });
});

// ============================================================
// Model 7C (2026-12-18 · สเปก §4) — ล้างบันทึกของกล่อง "ต้องทำอะไรวันนี้" เดิม (source "home-action")
//   ผู้ใช้: "ลบออกไปด้วยเลย เริ่มใหม่กับ model7C" → ทุก entry ของกล่องเป็น tombstone + ลบ haLaunchedAt ระดับเอกสาร
//   · สำรองก่อนลบครั้งเดียว (BigCache dj_purge_home_action_v1) · บันทึกของผู้ใช้ + ไม้จริงไม่ถูกแตะ
//   · คำตอบ GET ที่น่าสงสัย ({} · data ผิดรูป · data null หลังเคยเห็นของ) → ไม่ PUT · ของกล่องเดิมไม่ขึ้นบนหน้าเลย
// ============================================================
function es5ok(f) { return es5Problems(stripComments(readPub(f))).length === 0; }
var OLD_NVDA = "ha_NVDA_2_sell_2026-10-21", OLD_PTT = "ha_PTT.BK_1_buy_2026-10-22";
function oldBoxEntry(id, sym, date, extra) {
  var e = {
    id: id, createdAt: date + "T03:00:00.000Z", updatedAt: date + "T03:00:00.000Z", deletedAt: null, date: date, symbol: sym,
    source: "home-action", label: "", context: { event: "หลุด SMA200 ยืนยัน 2 วัน", feelings: [], note: "" },
    action: { kind: "sell", plan: "", tradeIds: [] }, rules: { version: "dj-rules-1", asOfBar: date, close: 90 },
    ha: { rule: 2, side: "sell", response: "done", execPrice: 91, positionValue: 50000, positionCurrency: "THB" },
    review: { reviewedAt: null, selfVerdict: null, lesson: "" }
  };
  var k;
  for (k in (extra || {})) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
  return e;
}
function purgeJournal() {
  var j = freshJournal();
  j.entries = [j.entries[0], oldBoxEntry(OLD_NVDA, "NVDA", "2026-10-21"),
    oldBoxEntry(OLD_PTT, "PTT.BK", "2026-10-22", { action: { kind: "buy", plan: "", tradeIds: [] } })];
  j.haLaunchedAt = "2026-10-19";
  return j;
}
function entryIn(body, id) { return (body ? body.entries : []).filter(function (x) { return x.id === id; })[0] || null; }
function purgeSets() { return bigSets.filter(function (k) { return k === "dj_purge_home_action_v1"; }).length; }

section("purge the old home box's entries (Model 7C 2026-12-18)", function () {
  var S = P._state;
  var before = JSON.parse(JSON.stringify(purgeJournal()));
  JOURNAL = purgeJournal();
  echoPut = true;
  bigStore = {}; bigSets.length = 0;
  store.home_action_launched_v1 = "2026-10-19";
  store.home_action_recent_v1 = "[]";
  store.keep_me_v1 = "1";
  S.openEntries = {};
  var p0 = puts.length;
  return freshLogPage().then(function () {
    t("exactly one purge PUT on load", puts.length === p0 + 1, puts.length - p0);
    var b = lastPut();
    var t1 = entryIn(b, OLD_NVDA), t2 = entryIn(b, OLD_PTT);
    var tombKeys = ["id", "date", "symbol", "createdAt", "updatedAt", "deletedAt"].join();
    t("both old-box entries are tombstones (only id · date · symbol · createdAt · updatedAt · deletedAt)",
      !!t1 && !!t2 && Object.keys(t1).sort().join() === tombKeys.split(",").sort().join() && Object.keys(t2).sort().join() === tombKeys.split(",").sort().join() &&
      isIso(t1.deletedAt) && t1.updatedAt === t1.deletedAt && isIso(t2.deletedAt), [t1, t2]);
    t("the purge drops haLaunchedAt from the document", !!b && !Object.prototype.hasOwnProperty.call(b, "haLaunchedAt"), b && Object.keys(b));
    t("the doc-level updatedAt is the purge stamp", !!b && b.updatedAt === t1.deletedAt);
    t("the user's own entry is sent back byte-identical", JSON.stringify(entryIn(b, "e_fix1")) === JSON.stringify(before.entries[0]));
    t("trades are sent back byte-identical", JSON.stringify(b.trades) === JSON.stringify(before.trades));
    var iPut = -1;
    fetchCalls.forEach(function (c, i) { if (c.method === "PUT" && /\?doc=journal/.test(c.url)) iPut = i; });
    t("a fresh GET right before the PUT and a confirm GET right after it",
      iPut > 0 && fetchCalls[iPut - 1].method === "GET" && /\?doc=journal/.test(fetchCalls[iPut - 1].url) &&
      !!fetchCalls[iPut + 1] && fetchCalls[iPut + 1].method === "GET" && /\?doc=journal/.test(fetchCalls[iPut + 1].url),
      fetchCalls.map(function (c) { return c.method + " " + c.url.slice(0, 40); }));
    var bk = bigStore.dj_purge_home_action_v1;
    t("a backup of the old-box entries was written to BigCache once, whole",
      purgeSets() === 1 && !!bk && isIso(bk.at) && Array.isArray(bk.entries) && bk.entries.length === 2 &&
      bk.entries.every(function (x) { return x.source === "home-action" && !!x.ha && !!x.context; }), bk);
    t("this browser's home_action_* keys are removed · other keys kept",
      store.home_action_launched_v1 === undefined && store.home_action_recent_v1 === undefined && store.keep_me_v1 === "1");
    t("the page's doc has no live old-box entry and no haLaunchedAt",
      !S.doc.entries.some(function (x) { return x.source === "home-action" && !x.deletedAt; }) && !Object.prototype.hasOwnProperty.call(S.doc, "haLaunchedAt"));
    t("log shows only the user's entry · nothing says จากกล่อง Action", logIds().join() === "e_fix1" && !/จากกล่อง Action/.test(html()), logIds());
    t("tile บันทึกทั้งหมด counts only the user's entries", entriesN() === "1", entriesN());

    // เครื่องที่ยังเปิด /home แบบเก่าค้างไว้เขียน entry ของกล่องกลับมา (updatedAt ใหม่กว่า tombstone) → ซ่อน + ล้างอีกรอบ · สำรองไม่เขียนซ้ำ
    JOURNAL.entries = JOURNAL.entries.map(function (x) {
      return x.id === OLD_NVDA ? oldBoxEntry(OLD_NVDA, "NVDA", "2026-10-21", { updatedAt: "2099-01-01T00:00:00.000Z" }) : x;
    });
    JOURNAL.haLaunchedAt = "2026-10-19";
    return freshLogPage();
  }).then(function () {
    var b = lastPut();
    var t1 = entryIn(b, OLD_NVDA);
    t("a resurrected live old-box entry is tombstoned again on the next load", puts.length === p0 + 2 && !!t1 && typeof t1.deletedAt === "string" && !t1.source, t1);
    // ตราประทับของ tombstone ต้องใหม่กว่าของที่ฟื้นมา (นาฬิกาอีกเครื่องเดินเร็ว) ไม่งั้น mergeDocs ให้ตัวที่ฟื้นชนะ
    var mine = (S.doc.entries || []).filter(function (x) { return x.id === OLD_NVDA; })[0];
    t("…its tombstone stamp is later than the resurrected copy, so the page's own doc keeps the tombstone",
      !!t1 && t1.updatedAt > "2099-01-01T00:00:00.000Z" && !!mine && typeof mine.deletedAt === "string", [t1 && t1.updatedAt, mine]);
    t("…the backup is not rewritten", purgeSets() === 1 && bigStore.dj_purge_home_action_v1.entries.length === 2);
    t("…and the log never showed it", logIds().join() === "e_fix1" && !/ha_NVDA/.test(sec("djLog")));

    // PUT ล้มเหลว: ของกล่องเดิมยังอยู่ใน doc ของหน้า แต่ไม่ขึ้นบนหน้า · ไม่มีร่างค้าง (งานอัตโนมัติไม่เขียนร่าง)
    JOURNAL = purgeJournal();
    failPut = 500;
    return freshLogPage();
  }).then(function () {
    failPut = null;
    t("purge PUT fails → old-box entries still hidden, no draft written",
      logIds().join() === "e_fix1" && !/จากกล่อง Action/.test(html()) && !store.decision_journal_draft_v1 && S.syncState !== "draft", [logIds(), S.syncState]);

    // GET ของงานล้างตอบ {} (ไม่มีคีย์ data) → ไม่ PUT
    JOURNAL = purgeJournal();
    journalGetBodies = [null, { status: 200, body: {} }];
    var n = puts.length;
    return freshLogPage().then(function () {
      t("purge GET answers {} → no PUT", puts.length === n, puts.length - n);
      journalGetBodies = [null, { status: 200, body: { data: null, mode: "supabase" } }];
      return freshLogPage();
    }).then(function () {
      t("purge GET answers data: null after a non-empty load → no PUT", puts.length === n, puts.length - n);
      journalGetBodies = [null, { status: 200, body: { data: { v: 1, entries: "x", trades: [] } } }];
      return freshLogPage();
    }).then(function () {
      t("purge GET answers a malformed doc → no PUT", puts.length === n, puts.length - n);
      journalGetBodies = [null, { status: 500, body: { error: "down" } }];
      return freshLogPage();
    }).then(function () {
      t("purge GET fails → no PUT · page still shows only the user's entry", puts.length === n && logIds().join() === "e_fix1", [puts.length - n, logIds()]);
      journalGetBodies = [];
    });
  }).then(function () {
    // สัญญาของ autoWrite เอง (build ที่ส่งเอกสารเสมอ — งานล้าง/ตัดสินใหม่ไม่มีอะไรทำบนสำเนาว่างอยู่แล้ว จึงต้องเทสต์ตรงนี้)
    function always(server) { return { doc: { v: 1, updatedAt: "2026-10-25T05:00:00.000Z", entries: [], trades: [] }, changed: [] }; }
    var n = puts.length;
    S.seenEntries = true;
    journalGetBodies = [{ status: 200, body: {} }];
    return P._autoWrite("test", always).then(function (r) {
      t("autoWrite: GET answers {} → refused (no-data), no PUT", r.ok === false && r.reason === "no-data" && puts.length === n, r);
      journalGetBodies = [{ status: 200, body: { data: null } }];
      return P._autoWrite("test", always);
    }).then(function (r) {
      t("autoWrite: data null after a non-empty doc was seen → refused (null-after-data), no PUT", r.ok === false && r.reason === "null-after-data" && puts.length === n, r);
      journalGetBodies = [{ status: 200, body: { data: [] } }];
      return P._autoWrite("test", always);
    }).then(function (r) {
      t("autoWrite: data not a doc → refused (malformed), no PUT", r.ok === false && r.reason === "malformed" && puts.length === n, r);
      journalGetBodies = [];
      var savedMax = win.DecisionJournal.MAX_DOC_BYTES;
      win.DecisionJournal.MAX_DOC_BYTES = 10;
      return P._autoWrite("test", always).then(function (r) { win.DecisionJournal.MAX_DOC_BYTES = savedMax; return r; },
        function (e) { win.DecisionJournal.MAX_DOC_BYTES = savedMax; throw e; });
    }).then(function (r) {
      t("autoWrite: doc over MAX_DOC_BYTES → refused (size), no PUT", r.ok === false && r.reason === "size" && puts.length === n, r);
      journalGetBodies = [];
    });
  }).then(function () {
    // บันทึกปกติจากหน้านี้ไม่ก๊อป haLaunchedAt กลับแล้ว (คีย์หายไปพร้อมกล่อง)
    JOURNAL = freshJournal();
    return freshLogPage();
  }).then(function () {
    JOURNAL.haLaunchedAt = "2026-10-19";
    fillForm({ symbol: "nvda", date: "2026-10-24", event: "ทดสอบหลังล้าง", direction: "up", horizon: "7", action: "hold" });
    return P._previewRules().then(function () { return P._save(); });
  }).then(function (ok) {
    t("a normal save no longer carries haLaunchedAt", ok === true && !Object.prototype.hasOwnProperty.call(lastPut(), "haLaunchedAt"), lastPut() && Object.keys(lastPut()));
    t("HTML no longer loads home-action-engine.js", DJ_HTML.indexOf("home-action-engine.js") < 0);
    var code = stripComments(readPub("decision-journal-page.js"));
    var gone = ["HomeActionEngine", "djHaOut", "dj-ha-chip", "dj-hao", "haoShowAll", "launchOf", "withLaunch", "จากกล่อง Action", "actionKindOf"];
    t("page source forgot the old box (engine · card · chip · launch-date copy)", gone.every(function (s) { return code.indexOf(s) < 0; }),
      gone.filter(function (s) { return code.indexOf(s) >= 0; }));
    var css = readPub("decision-journal.css");
    t("journal CSS has no .dj-ha-chip / .dj-ha-note / .dj-hao-* rules", !/\.dj-ha-chip|\.dj-ha-note|\.dj-hao/.test(css));
    t("page is still ES5", es5ok("decision-journal-page.js"));
    echoPut = false;
    JOURNAL = freshJournal();
    return freshLogPage();
  }, function (e) { echoPut = false; failPut = null; journalGetBodies = []; JOURNAL = freshJournal(); throw e; });
});

// ============================================================
// Model 7C (2026-12-18 · สเปก §5) — ตัดสินบันทึกเก่าของผู้ใช้ใหม่ครั้งเดียวด้วย Model 7C
//   ผู้ใช้เลือก "(1) ตัดสินใหม่ด้วย Model 7C" → rules/verdict ของบันทึก dj-rules-1 ถูกแทนด้วยของ Model 7C
//   จากราคาที่รู้ได้ตอนเขียน (createdAt เวลากรุงเทพ · createdAt เสีย → 23:59 ของวันที่บันทึก) · ส่วนอื่นของบันทึกไม่แตะ
//   · หุ้นนอกรายชื่อก็ดึงราคา (ราคาอ้างอิงของผลลัพธ์ +7/+30/+90 — ผู้ตรวจรอบสุดท้าย C1) · ดึงราคาไม่ได้ / ราคาไม่ถึงวันของบันทึก /
//     อ่านรายชื่อไม่ได้ → คงของเดิม + ชิปบอกเหตุ · บันทึกที่เซฟตอนอ่านรายชื่อไม่ได้ก็ตัดสินทีหลัง (I1) · สำรองก่อนครั้งเดียว
// ============================================================
function legacyEntry(o) {
  var e = mkEntry(Object.assign({ legacy: true }, o));
  if (o.createdAtRaw !== undefined) e.createdAt = o.createdAtRaw;
  return e;
}
function rejudgeJournal() {
  var j = freshJournal();
  // createdAt 2026-10-23 12:00Z = 19:00 กรุงเทพ — แท่ง US ของ 2026-10-23 ยังไม่ปิด (ปิด 05:00 ของวันถัดไป) → ใช้แท่ง 2026-10-22
  j.entries.push(legacyEntry({ id: "e_old1", createdAt: "2026-10-23T12:00:00.000Z", date: "2026-10-23", symbol: "NVDA", event: "old buy",
    feelings: ["greed"], direction: "up", horizonDays: 30, action: "buy", asOfBar: "2026-10-22", close: 107, conviction: true,
    verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "กฎ 1: EMA12 เหนือ EMA26" } }));
  // PTT.BK มีราคา 0 แท่งใน fixture → กฎเดิมก็ไม่มีราคาอ้างอิง (asOfBar/close ว่าง) — เคสที่มีราคาอ้างอิงอยู่ใน C1 ข้างล่าง
  j.entries.push(legacyEntry({ id: "e_old2", createdAt: "2026-10-20T04:00:00.000Z", date: "2026-10-20", symbol: "PTT.BK", event: "old sell",
    feelings: [], direction: "down", horizonDays: 7, action: "sell", asOfBar: null, close: null,
    verdict: { compliance: "against", supports: [], opposes: ["r1"], rulesSay: "buy", why: "กฎ 1: EMA12 ยังเหนือ EMA26" } }));
  return j;
}
function ruleTile() { return tileNum("ตามกฎ"); }
function pick(e) {
  return JSON.stringify({ id: e.id, createdAt: e.createdAt, deletedAt: e.deletedAt, date: e.date, symbol: e.symbol, label: e.label,
    context: e.context, view: e.view, action: e.action, review: e.review });
}
function backupSets() { return bigSets.filter(function (k) { return k === "dj_backup_before_m8_v1"; }).length; }

section("re-judge older entries (Model 7C 2026-12-18 · now with Model 8 2026-12-29)", function () {
  var S = P._state;
  var before = rejudgeJournal();
  JOURNAL = rejudgeJournal();
  echoPut = true;
  bigStore = {}; bigSets.length = 0;
  SDT_COPY = null; failSdt = null;
  delete store.sdtConfig_v2; delete store.sdtConfig_v1;
  var seenRunning = null;
  var realSet = win.BigCache.set;
  win.BigCache.set = function (k, v) { if (k === "dj_backup_before_m8_v1" && seenRunning === null) seenRunning = sec("djLog"); return realSet(k, v); };
  var p0 = puts.length;
  return freshLogPage().then(function () {
    win.BigCache.set = realSet;
    t("exactly one re-judge PUT on load", puts.length === p0 + 1, puts.length - p0);
    var b = lastPut();
    var o1 = entryIn(b, "e_old1"), o2 = entryIn(b, "e_old2");
    t("NVDA buy re-judged: rules + verdict are Model 8 (ENTRY → ตามกฎ)", !!o1 && o1.rules.model === "m8" && o1.verdict.model === "m8" &&
      o1.rules.state === "entry" && o1.verdict.compliance === "per-rule" && o1.rules.grade === "C", o1 && [o1.rules, o1.verdict]);
    var direct = E.judge8(BARS.NVDA, { date: "2026-10-23", nowBangkok: "2026-10-23T19:00", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    delete direct.ok; delete direct.blocked;
    direct.staleSource = false;
    t("…judged as of the time it was written: createdAt 19:00 Bangkok → the 2026-10-23 US bar is not used (asOfDate 2026-10-22)",
      !!o1 && o1.rules.asOfDate === "2026-10-22" && JSON.stringify(o1.rules) === JSON.stringify(direct), o1 && o1.rules);
    t("…verdict = verdict8(stored action, new rules)", !!o1 && JSON.stringify(o1.verdict) === JSON.stringify(E.verdict8("buy", o1.rules)));
    t("PTT.BK sell re-judged as outside the list (not counted)", !!o2 && o2.rules.model === "m8" && o2.rules.state === "outside" && o2.verdict.compliance === "outside", o2 && o2.rules);
    t("context · view · action (conviction kept) · review · label · date · createdAt untouched",
      !!o1 && !!o2 && pick(o1) === pick(before.entries[2]) && pick(o2) === pick(before.entries[3]) && o1.action.conviction === true);
    t("…updatedAt is the re-judge stamp (newer than before)", !!o1 && isIso(o1.updatedAt) && o1.updatedAt > before.entries[2].updatedAt);
    t("the user's Model 7C entries and the trades are sent back byte-identical",
      JSON.stringify(entryIn(b, "e_fix1")) === JSON.stringify(before.entries[0]) && JSON.stringify(entryIn(b, "e_fix2")) === JSON.stringify(before.entries[1]) &&
      JSON.stringify(b.trades) === JSON.stringify(before.trades));
    t("NVDA history fetched once from the earliest date − HISTORY_DAYS (2024-10-23)", ohlcCalls("NVDA").some(function (c) { return /start=2024-10-23&/.test(c.url); }),
      ohlcCalls("NVDA").map(function (c) { return c.url; }));
    t("PTT.BK (outside the list) history fetched too — the price reference its outcomes read (final review C1)", ohlcCalls("PTT.BK").some(function (c) { return /start=2024-10-20&/.test(c.url); }),
      ohlcCalls("PTT.BK").map(function (c) { return c.url; }));
    var bk = bigStore.dj_backup_before_m8_v1;
    t("backup of the old entries (whole, old rules) written to BigCache once before the PUT",
      backupSets() === 1 && !!bk && isIso(bk.at) && Array.isArray(bk.entries) && bk.entries.length === 2 &&
      bk.entries.every(function (x) { return x.rules && x.rules.version === "dj-rules-1"; }), bk);
    t("progress line while running: กำลังตัดสินบันทึกเก่าใหม่ด้วย Model 8 (2 รายการ)",
      !!seenRunning && /กำลังตัดสินบันทึกเก่าใหม่ด้วย Model 8 \(2 รายการ\)/.test(seenRunning), seenRunning && textOf(seenRunning).slice(0, 200));
    t("…then ตัดสินใหม่แล้ว 2 รายการ", /ตัดสินใหม่แล้ว 2 รายการ/.test(sec("djLog")) && S.rejudge.status === "done" && S.rejudge.n === 2, S.rejudge);
    t("tile ตามกฎ counts only judged verdicts (Model 8 + Model 7C): per-rule e_fix2 + e_old1 of against e_fix1 → 2 / 3 (outside not counted)", ruleTile() === "2 / 3", ruleTile());
    t("the re-judged entry shows Model 8 chips, not รอตัดสินใหม่", /dj-rchip is-good">ENTRY</.test(cardOf("e_old1")) && !/รอตัดสินใหม่/.test(sec("djLog")));
    var n = puts.length;
    return freshLogPage().then(function () {
      t("next load: nothing left to re-judge → no PUT · backup not rewritten", puts.length === n && backupSets() === 1, puts.length - n);
    });
  }).then(function () {
    // createdAt เสีย → 23:59 ของวันที่บันทึก · GOOGL อยู่ในรายชื่อ (เป็น GOOG)
    BARS.GOOGL = mkBarsEnding("2026-10-23", rep(100, 252).concat(RISE8));
    JOURNAL = freshJournal();
    JOURNAL.entries.push(legacyEntry({ id: "e_old3", createdAt: "2026-10-22T03:00:00.000Z", createdAtRaw: "ไม่ใช่เวลา", date: "2026-10-22", symbol: "NVDA",
      direction: "up", horizonDays: 7, action: "buy", asOfBar: "2026-10-21", close: 106,
      verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "กฎ 1" } }));
    JOURNAL.entries.push(legacyEntry({ id: "e_old4", createdAt: "2026-10-23T12:00:00.000Z", date: "2026-10-23", symbol: "GOOGL",
      direction: "up", horizonDays: 7, action: "buy", asOfBar: "2026-10-22", close: 107,
      verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "กฎ 1" } }));
    // 2026-10-22 22:30Z = 2026-10-23 05:30 กรุงเทพ — แท่ง US ของ 2026-10-22 ปิดแล้ว (05:00) · ถ้าลืมบวก 7 ชม. จะกลายเป็น 22:30 ของ 10-22
    JOURNAL.entries.push(legacyEntry({ id: "e_old5", createdAt: "2026-10-22T22:30:00.000Z", date: "2026-10-23", symbol: "NVDA",
      direction: "up", horizonDays: 7, action: "buy", asOfBar: "2026-10-22", close: 107,
      verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "กฎ 1" } }));
    return freshLogPage();
  }).then(function () {
    var b = lastPut();
    var o3 = entryIn(b, "e_old3"), o4 = entryIn(b, "e_old4"), o5 = entryIn(b, "e_old5");
    var d5 = E.judge8(BARS.NVDA, { date: "2026-10-23", nowBangkok: "2026-10-23T05:30", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    t("createdAt is read in Bangkok time: 22:30Z = 05:30 next day Bangkok → the 2026-10-22 US bar is closed and used",
      !!o5 && o5.rules.model === "m8" && d5.asOfDate === "2026-10-22" && o5.rules.asOfDate === "2026-10-22" && o5.rules.state === d5.state, o5 && o5.rules);
    var d3 = E.judge8(BARS.NVDA, { date: "2026-10-22", nowBangkok: "2026-10-22T23:59", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    t("bad createdAt → judged as of 23:59 Bangkok of the entry date (US bar of that day not closed yet → 2026-10-21)",
      !!o3 && o3.rules.model === "m8" && o3.rules.asOfDate === d3.asOfDate && d3.asOfDate === "2026-10-21", o3 && o3.rules);
    t("GOOGL is in the list (as GOOG) · grade B", !!o4 && o4.rules.inList === true && o4.rules.grade === "B" && o4.rules.state === "entry", o4 && o4.rules);
    delete BARS.GOOGL;
  }).then(function () {
    // final review C1: an entry outside the list (BTC) keeps its price reference — re-judged from fetched prices, so
    // its outcomes (+7/+30/+90 · คาดถูก) read exactly the same before and after
    var now = P._nowBangkok(), bb = BARS["BTC-USD"];
    var ref = E.judge7C(bb, { date: "2026-10-20", nowBangkok: "2026-10-20T11:00", symbol: "BTCUSD", watchlist: m7cDefaultList() });
    JOURNAL = freshJournal();
    var old6 = legacyEntry({ id: "e_old6", createdAt: "2026-10-20T04:00:00.000Z", date: "2026-10-20", symbol: "BTCUSD", event: "old btc buy",
      direction: "up", horizonDays: 7, action: "buy", asOfBar: ref.asOfDate, close: ref.close,
      verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "กฎ 1" } });
    JOURNAL.entries.push(old6);
    var beforeOut = E.outcomes(old6, bb, now);
    var n = puts.length;
    return freshLogPage().then(function () {
      var o6 = entryIn(lastPut(), "e_old6");
      t("C1: BTC (outside the list) re-judged from its fetched prices: outside · as-of bar and close recorded",
        puts.length === n + 1 && !!o6 && o6.rules.model === "m8" && o6.rules.state === "outside" && ref.asOfDate !== null &&
          o6.rules.asOfDate === ref.asOfDate && o6.rules.close === ref.close && ohlcCalls("BTC-USD").some(function (c) { return /start=2024-10-20&/.test(c.url); }),
        o6 && o6.rules);
      var afterOut = o6 ? E.outcomes(o6, bb, now) : null;
      t("…its outcomes read the same before and after (refClose · every horizon)", beforeOut.refClose !== null && !!afterOut &&
        JSON.stringify(afterOut) === JSON.stringify(beforeOut), [beforeOut, afterOut]);
    });
  }).then(function () {
    // C1, the other way the reference can go: prices that no longer reach the entry (0 bars now · a short server cache)
    // → the entry is NOT replaced: it keeps its rules (and the reference) and is tried again on the next load
    JOURNAL = freshJournal();
    JOURNAL.entries.push(legacyEntry({ id: "e_old7", createdAt: "2026-10-20T04:00:00.000Z", date: "2026-10-20", symbol: "PTT.BK", event: "old sell",
      direction: "down", horizonDays: 7, action: "sell", asOfBar: "2026-10-17", close: 32,
      verdict: { compliance: "against", supports: [], opposes: ["r1"], rulesSay: "buy", why: "กฎ 1" } }));
    var n = puts.length;
    return freshLogPage().then(function () {
      var mine = JOURNAL.entries.filter(function (x) { return x.id === "e_old7"; })[0];
      t("C1: a re-judge that would lose the entry's price reference (PTT.BK now 0 bars · old close 32) is not written",
        puts.length === n && !!mine && mine.rules.version === "dj-rules-1" && mine.rules.close === 32, [puts.length - n, mine && mine.rules.version]);
      t("…chip says why — the prices came, but not as far back as the entry (not ดึงราคาไม่ได้) · status waiting (tried again next load)",
        /ยังตัดสินใหม่ไม่ได้ — ราคาที่ได้ไม่ถึงวันของบันทึก/.test(cardOf("e_old7")) && !/ดึงราคาไม่ได้/.test(cardOf("e_old7")) &&
          S.rejudge.failed["PTT.BK"] === "ref" && S.rejudge.status === "waiting", S.rejudge);
    });
  }).then(function () {
    // final review I1: an entry saved while the Model 7C list could not be read (rules m7c · unjudged · list-unknown) is
    // judged once the list can be read — as of when it was written, like the form would have
    JOURNAL = freshJournal();
    var lu = E.judge7C(BARS.NVDA, { date: "2026-10-23", nowBangkok: "2026-10-23T19:00", symbol: "NVDA" });
    delete lu.ok; delete lu.blocked; lu.staleSource = false;
    var e8 = mkEntry({ id: "e_lu8", createdAt: "2026-10-23T12:00:00.000Z", date: "2026-10-23", symbol: "NVDA", direction: "up", horizonDays: 30, action: "buy", asOfBar: "2026-10-22", close: 107 });
    e8.rules = lu;
    e8.verdict = E.verdict7C("buy", lu);
    JOURNAL.entries.push(e8);
    var n = puts.length;
    return freshLogPage().then(function () {
      var o8 = entryIn(lastPut(), "e_lu8");
      var want = E.judge8(BARS.NVDA, { date: "2026-10-23", nowBangkok: "2026-10-23T19:00", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
      t("I1: (fixture) the entry was saved unjudged for list-unknown", lu.state === "unjudged" && lu.reason === "list-unknown" && e8.verdict.compliance === "unknown", [lu.state, lu.reason, e8.verdict]);
      t("I1: list readable now → re-judged as of when it was written (ENTRY · ตามกฎ · asOfDate 2026-10-22)",
        puts.length === n + 1 && !!o8 && o8.rules.model === "m8" && o8.rules.state === want.state && o8.rules.state === "entry" && o8.rules.reason === null &&
          o8.rules.asOfDate === "2026-10-22" && o8.verdict.compliance === "per-rule", o8 && [o8.rules.state, o8.rules.reason, o8.verdict]);
      var m = puts.length;
      return freshLogPage().then(function () {
        t("…next load: nothing left (a judged Model 8 entry is not judged again) → no PUT", puts.length === m, puts.length - m);
      });
    });
  }).then(function () {
    // …but only list-unknown: an entry unjudged for another reason (too little history) would come out the same every
    // time — judging it again would PUT on every load
    JOURNAL = freshJournal();
    var sh = E.judge7C(BARS.NVDA.slice(-40), { date: "2026-10-23", nowBangkok: "2026-10-23T19:00", symbol: "NVDA", watchlist: m7cDefaultList() });
    delete sh.ok; delete sh.blocked; sh.staleSource = false;
    var e9 = mkEntry({ id: "e_sh9", createdAt: "2026-10-23T12:00:00.000Z", date: "2026-10-23", symbol: "NVDA", direction: "up", horizonDays: 30, action: "buy", asOfBar: "2026-10-22", close: 107 });
    e9.rules = sh;
    e9.verdict = E.verdict7C("buy", sh);
    JOURNAL.entries.push(e9);
    var n = puts.length;
    return freshLogPage().then(function () {
      t("I1: an entry unjudged for too little history (reason short) is left alone → no PUT on load",
        sh.state === "unjudged" && sh.reason === "short" && puts.length === n, [sh.state, sh.reason, puts.length - n]);
    });
  }).then(function () {
    // ดึงราคา NVDA ไม่ได้ → บันทึก NVDA คงเดิม + ชิปบอกเหตุ · PTT.BK (นอกรายชื่อ) ยังตัดสินได้ · ไม่นับในกล่องตามกฎ
    JOURNAL = rejudgeJournal();
    routeOhlc({ NVDA: function () { return resp(502, { error: "Yahoo request failed (500)", bars: [] }); } });
    var n = puts.length;
    return freshLogPage().then(function () {
      restoreFetch();
      var b = lastPut();
      var o1 = entryIn(b, "e_old1"), o2 = entryIn(b, "e_old2");
      t("NVDA fetch fails → one PUT, NVDA entry left as it was · PTT.BK re-judged", puts.length === n + 1 && !!o1 && o1.rules.version === "dj-rules-1" &&
        !o1.rules.model && !!o2 && o2.rules.state === "outside", [puts.length - n, o1 && o1.rules.version]);
      t("…chip on the NVDA entry: ยังตัดสินใหม่ไม่ได้ — ดึงราคาไม่ได้", /ยังตัดสินใหม่ไม่ได้ — ดึงราคาไม่ได้/.test(cardOf("e_old1")) && S.rejudge.failed.NVDA === "fetch", S.rejudge);
      t("…status waiting (not done): ตัดสินใหม่แล้ว 1 รายการ · ที่เหลือจะลองอีกครั้งเมื่อเปิดหน้านี้ครั้งถัดไป",
        S.rejudge.status === "waiting" && S.rejudge.done === 1 && /ตัดสินใหม่แล้ว 1 รายการ · ที่เหลือจะลองอีกครั้งเมื่อเปิดหน้านี้ครั้งถัดไป/.test(sec("djLog")), S.rejudge);
      t("…the old verdict is not counted in tile ตามกฎ (1 / 2: e_fix2 of e_fix1 + e_fix2)", ruleTile() === "1 / 2", ruleTile());
      P._setFilter("compliance", "per-rule");
      t("…and the ตามกฎ filter shows only judged verdicts (e_fix2, not the old e_old1)", logIds().join() === "e_fix2", logIds());
      P._setFilter("compliance", "");
    }, function (e) { restoreFetch(); throw e; });
  }).then(function () {
    // อ่านรายชื่อ Model 8 ไม่ได้ (?doc=sdt 500) และเครื่องนี้ไม่มีค่าตั้ง → ไม่ PUT · ทุกบันทึกเก่ามีชิปบอกเหตุ
    JOURNAL = rejudgeJournal();
    failSdt = 500;
    var n = puts.length;
    return freshLogPage().then(function () {
      failSdt = null;
      t("list unknown → no re-judge PUT", puts.length === n, puts.length - n);
      t("…chips: ยังตัดสินใหม่ไม่ได้ — อ่านรายชื่อ Model 8 ไม่ได้ (both old entries)",
        /อ่านรายชื่อ Model 8 ไม่ได้/.test(cardOf("e_old1")) && /อ่านรายชื่อ Model 8 ไม่ได้/.test(cardOf("e_old2")) &&
        S.rejudge.failed.NVDA === "list" && S.rejudge.failed["PTT.BK"] === "list", S.rejudge);
      t("…no history fetch for re-judging while the list is unknown", !ohlcCalls("NVDA").some(function (c) { return /start=2024-10-23&/.test(c.url); }));
    }, function (e) { failSdt = null; throw e; });
  }).then(function () {
    // two sets of settings (2026-12-18): this browser's list ≠ the copy's → the re-judge waits for the user's pick
    JOURNAL = rejudgeJournal();
    SDT_COPY = sdtCopy(["NVDA", "AMD"], { NVDA: "C", AMD: "B" }, 1000);
    store.sdtConfig_v2 = JSON.stringify({ tickers: ["AMD"], gradeOf: { AMD: "B" }, grades: [{ name: "B", cap: 8 }], savedAt: 2000 });
    var n = puts.length;
    return freshLogPage().then(function () {
      SDT_COPY = null; delete store.sdtConfig_v2;
      t("two sets of settings → no re-judge PUT (nothing frozen against a list the user has not picked)", puts.length === n, puts.length - n);
      t("…chip: ยังตัดสินใหม่ไม่ได้ — ค่าตั้ง Model 8 สองชุดไม่ตรงกัน (เลือกที่หน้า System Daily Trading)",
        /ยังตัดสินใหม่ไม่ได้ — ค่าตั้ง Model 8 สองชุดไม่ตรงกัน \(เลือกที่หน้า System Daily Trading\)/.test(cardOf("e_old1")) && S.rejudge.failed.NVDA === "split", S.rejudge);
    }, function (e) { SDT_COPY = null; delete store.sdtConfig_v2; throw e; });
  }).then(function () {
    // บันทึกถูกแก้บนเซิร์ฟเวอร์ระหว่างตัดสินกับ PUT (updatedAt สดต่างจากตอนตัดสิน) → ไม่ทับ
    JOURNAL = rejudgeJournal();
    var edited = rejudgeJournal();
    edited.entries[2].review = { reviewedAt: "2026-10-25T04:00:00.000Z", selfVerdict: "right", lesson: "แก้จากอีกเครื่อง" };
    edited.entries[2].updatedAt = "2026-10-25T04:00:00.000Z";
    journalGetBodies = [null, { status: 200, body: { data: edited, mode: "supabase" } }];
    var n = puts.length;
    return freshLogPage().then(function () {
      journalGetBodies = [];
      var b = lastPut();
      var o1 = entryIn(b, "e_old1"), o2 = entryIn(b, "e_old2");
      t("an entry edited on the server meanwhile is not overwritten (the edit survives) · the other one is re-judged",
        puts.length === n + 1 && !!o1 && o1.review.lesson === "แก้จากอีกเครื่อง" && o1.rules.version === "dj-rules-1" && !!o2 && o2.rules.model === "m8",
        o1 && [o1.review, o1.rules.version]);
    });
  }).then(function () {
    // สำเนาสดตอน PUT: e_old1 ถูกลบแล้ว (updatedAt เท่าเดิม) · e_old2 เป็น Model 7C แล้ว (updatedAt เท่าเดิม) → ไม่มีอะไรให้แทน = ไม่ PUT
    JOURNAL = rejudgeJournal();
    var fresh = rejudgeJournal();
    fresh.entries[2].deletedAt = "2026-10-24T00:00:00.000Z";
    var m7 = E.judge7C([], { date: "2026-10-20", nowBangkok: "2026-10-20T11:00", symbol: "PTT.BK", watchlist: m7cDefaultList() });
    delete m7.ok; delete m7.blocked; m7.staleSource = false;
    fresh.entries[3].rules = m7;
    fresh.entries[3].verdict = E.verdict7C("sell", m7);
    journalGetBodies = [null, { status: 200, body: { data: fresh, mode: "supabase" } }];
    var n = puts.length;
    return freshLogPage().then(function () {
      journalGetBodies = [];
      t("fresh copy: deleted entry and an entry already Model 7C are left alone → no PUT · status waiting", puts.length === n && S.rejudge.status === "waiting",
        [puts.length - n, S.rejudge]);
    }, function (e) { journalGetBodies = []; throw e; });
  }).then(function () {
    // ราคาจากแคชเซิร์ฟเวอร์ → rules.staleSource true (รูปเดียวกับที่ฟอร์มบันทึก)
    JOURNAL = rejudgeJournal();
    routeOhlc({ NVDA: function () { return resp(200, { bars: BARS.NVDA, sourceType: "SERVER_CACHED_DATA" }); } });
    return freshLogPage().then(function () {
      restoreFetch();
      var o1 = entryIn(lastPut(), "e_old1"), o2 = entryIn(lastPut(), "e_old2");
      t("server-cached prices → re-judged rules.staleSource true · outside entry (live prices) → false",
        !!o1 && o1.rules.model === "m8" && o1.rules.staleSource === true && !!o2 && o2.rules.staleSource === false, [o1 && o1.rules.staleSource, o2 && o2.rules.staleSource]);
    }, function (e) { restoreFetch(); throw e; });
  }).then(function () {
    echoPut = false;
    JOURNAL = freshJournal();
    return freshLogPage();
  }, function (e) { win.BigCache.set = realSet; echoPut = false; failSdt = null; journalGetBodies = []; JOURNAL = freshJournal(); restoreFetch(); throw e; });
});

section("System Daily Trading fills on the journal (sdt round seven)", function () {
  // ไม้ที่หน้า /system-daily-trading บันทึกไว้ใน doc เดียวกัน: source "sdt" + ยอดบาทจริง (thb) + สัญญาณ (signal)
  var SDT = { id: "t_sdt1", createdAt: "2026-10-02T03:00:00.000Z", updatedAt: "2026-10-02T03:00:00.000Z", deletedAt: null, date: "2026-10-02", symbol: "NVDA",
    side: "buy", qty: 2, price: 110, currency: "USD", fee: 0, note: "", entryId: null, source: "sdt", thb: 7500,
    signal: { date: "2026-10-01", close: 108, action: "BUY", thb: 7400, shares: 2 } };
  JOURNAL = freshJournal();
  JOURNAL.trades.push(SDT);
  var n0;
  return freshLogPage().then(function () {
    var r = tradeRow("t_sdt1"), r1 = tradeRow("t_fix1");
    t("an sdt fill is listed with the other trades, a System Trading chip beside its symbol", /dj-sdt-chip" data-hue="blue">System Trading</.test(r), r);
    t("…its edit and delete become one link to System Daily Trading's trades card", /href="\/system-daily-trading#sdtTrades"[^>]*>แก้ที่หน้า System Daily Trading</.test(r) && !/data-dj-trade-edit="t_sdt1"/.test(r) && !/data-dj-trade-del="t_sdt1"/.test(r), r);
    // 2026-12-18: ชิปนี้เคยยืมสไตล์ .dj-ha-chip ของกล่อง Action — กล่องถูกเอาออก ชิปจึงต้องมีกฎ CSS ของตัวเอง
    var cssNoComments = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    t("the System Trading chip has its own CSS rule (hue tokens) and no longer borrows the old box's class",
      /\.dj-sdt-chip\s*\{[^}]*var\(--dj-i\)/.test(cssNoComments) && /class="dj-sdt-chip" data-hue="blue">System Trading</.test(r), r);
    t("…a trade typed on the journal keeps its own edit and delete, and no chip", /data-dj-trade-edit="t_fix1"/.test(r1) && /data-dj-trade-del="t_fix1"/.test(r1) && r1.indexOf("dj-sdt-chip") < 0);
    t("…fifo counts it as before: NVDA open 8 (10 − 4 + 2)", qtyCell(openRow("NVDA")) === "8", qtyCell(openRow("NVDA")));
    t("…no money in a title or aria-label", !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()));
    n0 = putCalls().length;
    return Promise.resolve(P._updateTrade("t_sdt1", { qty: "3" }));
  }).then(function (ok) {
    t("_updateTrade on an sdt fill → refused with where to edit it, nothing sent", ok === false && /มาจาก System Daily Trading/.test(tradeMsg()) && putCalls().length === n0, tradeMsg());
    return Promise.resolve(P._deleteTrade("t_sdt1"));
  }).then(function (ok) {
    t("_deleteTrade on an sdt fill → refused, nothing sent", ok === false && /มาจาก System Daily Trading/.test(tradeMsg()) && putCalls().length === n0, tradeMsg());
    return Promise.resolve(P._updateTrade("t_fix1", { note: "แก้จาก Journal" }));
  }).then(function () {
    var kept = tradeIn(lastPut(), "t_sdt1");
    t("saving another trade on the journal sends the sdt fill back whole (source · thb · signal untouched)",
      putCalls().length === n0 + 1 && !!kept && kept.source === "sdt" && kept.thb === 7500 && JSON.stringify(kept.signal) === JSON.stringify(SDT.signal), kept);
    JOURNAL = freshJournal();
    return freshLogPage();
  }, function (e) { JOURNAL = freshJournal(); throw e; });
});

section("บันทึกว่าไม่ทำ from System Daily Trading (2026-12-18)", function () {
  // หน้า /system-daily-trading บันทึกสัญญาณที่ผู้ใช้เลือกไม่ทำเป็น entry: source "sdt" + signal ที่ตอบ { kind, since, date, close }
  //   (ถือต่อ / ไม่ทำอะไร · กฎ Model 7C ของวันนั้นแช่แข็ง) — บนหน้านี้: ชิป System Trading + ป้ายบอกว่าไม่ได้ทำตามสัญญาณอะไร
  var SKIP = { id: "e_sdtskip1", createdAt: "2026-10-02T03:00:00.000Z", updatedAt: "2026-10-02T03:00:00.000Z", deletedAt: null, date: "2026-10-02", symbol: "NVDA", label: "",
    context: { event: "สัญญาณ SELL ของ Model 7C (เงื่อนไขครบตั้งแต่ราคาปิด 2026-09-30) — บันทึกว่าไม่ทำ", feelings: [], note: "" }, view: { direction: "unsure", horizonDays: 30 },
    action: { kind: "hold", plan: "อยากถือต่อ", tradeIds: [] },
    rules: { model: "m7c", state: "sell", inList: true, grade: "B", aboveSma: false, emaUp: false, rocUp: false, roc63: -3, asOfDate: "2026-10-01", close: 108 },
    verdict: { model: "m7c", compliance: "n/a", supports: [], opposes: [], rulesSay: "sell", why: "หลุด SMA200 → SELL" }, review: { reviewedAt: null, selfVerdict: null, lesson: "" },
    source: "sdt", signal: { kind: "SELL", since: "2026-09-30", date: "2026-10-01", close: 108 } };
  JOURNAL = freshJournal();
  JOURNAL.entries.push(SKIP);
  return freshLogPage().then(function () {
    var c = cardOf("e_sdtskip1");
    t("a skip from System Daily Trading carries the System Trading chip and says what it was: ไม่ทำตามสัญญาณ SELL (not ไม่เกี่ยว)",
      /class="dj-sdt-chip" data-hue="blue">System Trading</.test(c) && /class="dj-pill is-bad">ไม่ทำตามสัญญาณ SELL</.test(c) && c.indexOf(">ไม่เกี่ยว<") < 0, c.slice(0, 1500));
    var own = logIds().filter(function (id) { return id !== "e_sdtskip1"; })[0], oc = own ? cardOf(own) : "";
    t("…an entry typed on the journal has no chip and its own pill", !!oc && oc.indexOf("dj-sdt-chip") < 0 && oc.indexOf("ไม่ทำตามสัญญาณ") < 0, own);
    // independent review I1: /home and the menu read the skips this browser keeps (sdtSkips_v1) — this page keeps them too, from
    // the journal it shows, so a skip deleted here brings the alert back everywhere at once (not on the next visit to System
    // Daily Trading)
    function keptSkips() { try { return JSON.parse(store.sdtSkips_v1 || "null").items.map(function (s) { return s.ticker + " " + s.kind + " " + s.since; }); } catch (e) { return null; } }
    t("after the read, the skips kept for /home and the menu hold NVDA SELL since 2026-09-30", JSON.stringify(keptSkips()) === JSON.stringify(["NVDA SELL 2026-09-30"]), keptSkips());
    return P._deleteEntry("e_sdtskip1").then(function () {
      t("…deleted here → out of the skips kept at once (its alert counts again on /home and the menu)", JSON.stringify(keptSkips()) === "[]", keptSkips());
    });
  }).then(function () {
    JOURNAL = freshJournal();
    return freshLogPage();
  }, function (e) { JOURNAL = freshJournal(); throw e; });
});

// ============================================================
// Model 7C แทนกฎ 3 ข้อ (2026-12-18 · สเปก docs/superpowers/specs/2026-12-18-model7c-only-design.md §3)
//   ฟอร์ม "ดูว่ากฎบอกอะไร" ถาม Model 7C · ไม่มีช่อง ศึกษามาดี · รายชื่อ = ค่าตั้งของเครื่องนี้หรือสำเนาบนเซิร์ฟเวอร์ (ใหม่กว่าชนะ)
// ============================================================
function m7cDefaultList() {
  var ST = win.SystemTradingStore;
  return ST.watchlistOf(ST.cleanConfig(null)).map(function (w) { return { ticker: w.ticker, grade: w.grade }; });
}
function sdtCopy(tickers, gradeOf, savedAt) {
  return { v: 1, config: { savedAt: savedAt, grades: [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }],
    gradeOf: gradeOf, tickers: tickers, holdings: [], weights: {}, source: "pm" } };
}
section("Model 7C form check (2026-12-18) · now Model 8 (2026-12-29)", function () {
  var S = P._state;
  P.render();
  t("no ศึกษามาดี checkbox on the form", !/djConviction/.test(html()) && !/ศึกษามาดี/.test(html()));
  t("step 5 says it asks Model 8 (no Model 7C on the new-entry form)", /Model 8/.test(sec("djNew")) && !/Model 7C/.test(sec("djNew")));
  t("the short form of the rules is on the form", /ตามกฎ Model 8: ซื้อเมื่อเหนือ SMA225 \+ EMA12 เหนือ EMA26 \+ ROC 63 วันเป็นบวก · ซื้อครึ่งไม้เมื่อ EMA12 เพิ่งตัดขึ้น EMA26 \(3 วันแรก\) และ QQQ ไม่ต่ำกว่า SMA150/.test(sec("djNew")));
  fillForm({ symbol: "nvda", date: "2026-10-24", event: "m7c-buy", direction: "up", horizon: "30", action: "buy" });
  return P._previewRules().then(function () {
    var n = sec("djNew");
    t("the list was read from the server (GET ?doc=sdt) — none there, no own settings → the 19 defaults",
      sdtGets > 0 && S.m7c && S.m7c.status === "ok" && S.m7c.source === "default" && S.m7c.watchlist.length === 19, S.m7c && S.m7c.source);
    t("preview shows the Model 8 conditions (SMA225 · EMA · ROC · ครึ่งไม้)", /เหนือ SMA225/.test(n) && /EMA12 เหนือ EMA26/.test(n) && /ROC 63 วัน/.test(n) && />ครึ่งไม้</.test(n));
    t("preview shows state ENTRY and grade C (NVDA)", /ENTRY/.test(n) && /เกรด C/.test(n));
    t("buy on entry → ตามกฎ (green)", /class="dj-pill is-good">ตามกฎ</.test(n));
    t("no old rule names in the panel", !/กฎ 1|กฎ 2|กฎ 3|ย่อจากจุดสูงสุด|สนับสนุน ซื้อ/.test(n));
    return P._save();
  }).then(function (ok) {
    var e = (lastPut() ? lastPut().entries : []).filter(function (x) { return x.context && x.context.event === "m7c-buy"; })[0];
    t("saved", ok === true && !!e);
    if (!e) return;
    var direct = E.judge8(BARS.NVDA, { date: "2026-10-24", nowBangkok: "2026-10-25T12:00", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    delete direct.ok; delete direct.blocked;
    direct.staleSource = false;
    t("rules = judge8 on the same bars, minus ok/blocked, plus staleSource", JSON.stringify(e.rules) === JSON.stringify(direct) &&
      e.rules.model === "m8" && e.rules.state === "entry" && e.rules.grade === "C", [e.rules, direct]);
    t("verdict = verdict8(buy, frozen rules) → per-rule · model m8",
      JSON.stringify(e.verdict) === JSON.stringify(E.verdict8("buy", e.rules)) && e.verdict.compliance === "per-rule" && e.verdict.model === "m8");
    t("the entry has no conviction key", !Object.prototype.hasOwnProperty.call(e.action, "conviction"), e.action);
    fillForm({ symbol: "nvda", date: "2026-10-24", event: "m7c-sell", direction: "down", horizon: "7", action: "sell" });
    return P._previewRules();
  }).then(function () {
    var n = sec("djNew");
    t("sell on an uptrend → แหกกฎ · ยังเป็นขาขึ้น", /class="dj-pill is-bad">แหกกฎ</.test(n) && /ยังเป็นขาขึ้น/.test(n));
    fillForm({ symbol: "PTT.BK", date: "2026-10-24", event: "m7c-out", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules();
  }).then(function () {
    var n = sec("djNew");
    t("a stock outside the list → ไม่อยู่ในรายชื่อ Model 8 · pill นอกรายชื่อ", /ไม่อยู่ในรายชื่อ Model 8/.test(n) && /dj-pill is-muted">นอกรายชื่อ</.test(n));
    return P._save();
  }).then(function () {
    var e = lastPut().entries.filter(function (x) { return x.context && x.context.event === "m7c-out"; })[0];
    t("…saved as outside (not counted)", !!e && e.rules.state === "outside" && e.verdict.compliance === "outside", e && e.verdict);
    // the list cannot be read and this browser has no settings of its own → unknown: the entry is still written, unjudged
    failSdt = 500;
    return P._m7cLoad();
  }).then(function () {
    t("server copy unreadable + no own settings → list unknown", S.m7c.status === "unknown" && S.m7c.watchlist === null, S.m7c);
    fillForm({ symbol: "nvda", date: "2026-10-24", event: "m7c-unknown", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules();
  }).then(function () {
    t("panel warns the list could not be read", /class="dj-warn">อ่านรายชื่อ Model 8 ไม่ได้/.test(sec("djNew")));
    t("…the warning says it will be judged once the list can be read (final review I1: it is, on a later load)",
      /class="dj-warn">[^<]*จะตัดสินให้เมื่ออ่านรายชื่อได้/.test(sec("djNew")) && !/คำตัดสินจะเป็น “ตัดสินไม่ได้”/.test(sec("djNew")), sec("djNew").match(/class="dj-warn">[^<]*/g));
    return P._save();
  }).then(function (ok) {
    var e = lastPut().entries.filter(function (x) { return x.context && x.context.event === "m7c-unknown"; })[0];
    t("…the entry saves as unjudged · verdict unknown", ok === true && !!e && e.rules.state === "unjudged" && e.rules.reason === "list-unknown" &&
      e.verdict.compliance === "unknown", e && [e.rules.state, e.verdict.compliance]);
    // 2026-12-18 (two sets of settings — the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ"): this browser's own
    // list and the server copy's differ → neither is assumed ("newer" can be the stale one: settings saved before round
    // eight are stamped 1) — the list is unknown until the user picks a set at System Daily Trading: nothing is frozen
    failSdt = null;
    SDT_COPY = sdtCopy(["NVDA", "AMD"], { NVDA: "C", AMD: "B" }, 1000);
    store.sdtConfig_v2 = JSON.stringify({ tickers: ["AMD"], gradeOf: { AMD: "B" }, grades: [{ name: "B", cap: 8 }], savedAt: 2000 });
    return P._m7cLoad();
  }).then(function () {
    t("own list ≠ the server copy's (own newer) → list unknown (split) · it says to pick at System Daily Trading",
      S.m7c.status === "unknown" && S.m7c.split === true && S.m7c.watchlist === null && /System Daily Trading/.test(S.m7c.error), S.m7c);
    SDT_COPY = sdtCopy(["NVDA"], { NVDA: "A" }, 3000);
    return P._m7cLoad();
  }).then(function () {
    t("…and the same when the copy is the newer one", S.m7c.status === "unknown" && S.m7c.split === true, S.m7c);
    fillForm({ symbol: "nvda", date: "2026-10-24", event: "m7c-split", direction: "up", horizon: "30", action: "buy" });
    return P._previewRules();
  }).then(function () {
    var n = sec("djNew");
    t("…the form says which: this browser's settings differ from the copy · pick at System Daily Trading · it will be judged then",
      /class="dj-warn">[^<]*ค่าตั้งของเครื่องนี้ไม่ตรงกับชุดบนเซิร์ฟเวอร์[^<]*เลือกชุดที่หน้า System Daily Trading/.test(n) && !/class="dj-warn">อ่านรายชื่อ Model 8 ไม่ได้/.test(n),
      [(n.match(/class="dj-warn">[^<]*/g) || []), S.preview && S.preview.status, S.preview && S.preview.m7cSplit, S.m7c]);
    // the same list on both sides — other settings (holdings · source) may differ: the Journal reads only the list → ok
    SDT_COPY = sdtCopy(["AMD"], { AMD: "B" }, 1000);
    SDT_COPY.config.grades = [{ name: "B", cap: 8 }];
    store.sdtConfig_v2 = JSON.stringify({ tickers: ["AMD"], gradeOf: { AMD: "B" }, grades: [{ name: "B", cap: 8 }], holdings: ["AMD"], source: "manual", savedAt: 2000 });
    return P._m7cLoad();
  }).then(function () {
    t("own and the copy hold the same list (other settings differ) → ok, that list", S.m7c.status === "ok" && !S.m7c.split &&
      S.m7c.watchlist.map(function (w) { return w.ticker + ":" + w.grade; }).join() === "AMD:B", S.m7c);
    store.sdtConfig_v2 = JSON.stringify({ tickers: ["AMD"], gradeOf: { AMD: "B" }, grades: [{ name: "B", cap: 8 }] });   // legacy: no savedAt → 1
    SDT_COPY = null;
    return P._m7cLoad();
  }).then(function () {
    t("no server copy + own settings (legacy, no savedAt) → own", S.m7c.source === "own" && S.m7c.watchlist[0].ticker === "AMD");
    delete store.sdtConfig_v2;
    delete store.sdtRemoteConfig_v1;
    return P._m7cLoad();
  }).then(function () {
    t("back to defaults for the sections after this one", S.m7c.source === "default");
  });
});

// Model 7C (2026-12-18 · แผน Task 6): กฎ 3 ข้อเดิมหายจากทุกหน้า — ผู้ใช้: "ต่อไปใช้ model7c เท่านั้น"
//   รวมคอมเมนต์ในเอนจิน · "ย่อ ≥" ตรวจเฉพาะ ≥20 (ของกฎ 3 เดิม) — intelligence-engine.js นับ "ย่อ ≥5%" เป็นเรื่องอื่น
section("Copy: the old three rules are gone from every page (Model 7C 2026-12-18)", function () {
  var OLD = [/กฎ [123](?![0-9])/, /ย่อ ≥ ?20/, /EMA12\/26 · SMA200/, /ศึกษามาดี/, /กฎ 3 ข้อ/];
  var hits = [];
  fs.readdirSync(PUB).filter(function (f) { return /\.(html|js)$/.test(f); }).forEach(function (f) {
    var s = readPub(f);
    OLD.forEach(function (re) { var m = re.exec(s); if (m) hits.push(f + " · " + m[0] + " · …" + s.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, " ") + "…"); });
  });
  t("no กฎ 1/2/3 · ย่อ ≥20 · EMA12/26 · SMA200 · ศึกษามาดี · กฎ 3 ข้อ in public/*.html|js", hits.length === 0, hits);
  var sdt = readPub("system-daily-trading.html");
  // dj-12 (2026-12-29): Model 8 — judge8 / verdict8 in the journal engine
  t("System Daily Trading loads the same journal engine tag as the journal (20261230-dj-16 · a US close from 05:00 Thai)",
    /\/decision-journal-engine\.js\?v=20261230-dj-16"/.test(sdt) && /\/decision-journal-engine\.js\?v=20261230-dj-16"/.test(DJ_HTML));
});

// ============================================================
// Model 8 (2026-12-29 · สเปก docs/superpowers/specs/2026-12-29-model8-design.md) — ผู้ใช้เปลี่ยนหุ้นเป็น Model 8:
//   บันทึกใหม่ + การตัดสินใหม่ใช้ judge8 / verdict8 (ราคา QQQ ดึงคู่กัน — ครึ่งไม้ต้องดู QQQ เหนือ SMA150) ·
//   บันทึก m7c ที่ตัดสินแล้วคงคำตัดสินเดิม (ตัดสินใหม่เฉพาะ list-unknown) · m8 ที่ list-unknown / qqq-unknown ตัดสินใหม่ ·
//   การ์ดแสดงตาม model ของบันทึก: m7c = Model 7C + SMA200 · m8 = Model 8 + SMA225 + ครึ่งไม้
// ============================================================
function m8Of(bars, o) { var r = E.judge8(bars, o); delete r.ok; delete r.blocked; r.staleSource = false; return r; }
function m8Entry(o) {
  var e = mkEntry(o);
  e.rules = { model: "m8", version: E.M8_VERSION, reason: o.reason || null, inList: true, grade: o.grade || null, asOfDate: o.asOfBar, close: o.close,
    sma: o.close * 0.9, smaN: 225, ema12: o.close * 0.98, ema26: o.close * 0.96, roc63: 5, bars: 500, aboveSma: true, emaUp: true, rocUp: true,
    half: o.half || null, state: o.state, partialBarDropped: false, staleSource: false };
  if (o.state === "unjudged") { e.rules.reason = o.reason; }
  e.verdict = E.verdict8(o.action, e.rules);
  return e;
}
function m8Backups() { return bigSets.filter(function (k) { return k === "dj_backup_before_m8_v1"; }).length; }

section("Model 8: new judgments · old verdicts kept (2026-12-29)", function () {
  var S = P._state;
  var D = win.DecisionJournal;
  JOURNAL = freshJournal();
  SDT_COPY = null; failSdt = null; echoPut = false;
  delete store.sdtConfig_v2; delete store.sdtConfig_v1;
  bigStore = {}; bigSets.length = 0;
  var newId = null, q0 = 0, p1 = 0, p2 = 0, p3 = 0, beforeQ = null, eLu = null, eQu = null, eSh = null;
  return freshLogPage().then(function () {
    S.preview = null;   // an earlier section's preview would stand in for the hint
    P.render();
    var n0 = sec("djNew");
    t("the form asks Model 8: step 5 and the short rules (SMA225 · ครึ่งไม้ · QQQ SMA150) — no Model 7C left on the form",
      /Model 8/.test(n0) && /ตามกฎ Model 8: ซื้อเมื่อเหนือ SMA225 \+ EMA12 เหนือ EMA26 \+ ROC 63 วันเป็นบวก/.test(n0) && /ครึ่งไม้/.test(n0) && /QQQ/.test(n0) &&
        /SMA150/.test(n0) && !/Model 7C/.test(n0), n0.indexOf("Model 7C") >= 0 ? n0.slice(Math.max(0, n0.indexOf("Model 7C") - 300), n0.indexOf("Model 7C") + 80) : textOf(n0).slice(0, 600));
    fillForm({ symbol: "nvda", date: "2026-10-24", event: "m8-buy", direction: "up", horizon: "30", action: "buy" });
    q0 = ohlcCalls("QQQ").length;
    return P._previewRules();
  }).then(function () {
    var qc = ohlcCalls("QQQ").slice(q0);
    t("preview fetches QQQ: one call, from the symbol's start (record date − 730 days)", qc.length === 1 && /start=2024-10-24&/.test(qc[0].url), qc);
    var n = sec("djNew");
    t("preview shows Model 8's rows: เหนือ SMA225 · EMA12 เหนือ EMA26 · ROC 63 วัน · ครึ่งไม้ — no SMA200",
      /เหนือ SMA225/.test(n) && /EMA12 เหนือ EMA26/.test(n) && /ROC 63 วัน/.test(n) && /ครึ่งไม้/.test(n) && !/SMA200/.test(n), textOf(n).slice(0, 900));
    t("…Model 8 บอกว่า: ENTRY (NVDA's cross met all three — a full buy, not a half lot)", /Model 8 บอกว่า:/.test(n) && /ENTRY — ซื้อเข้ากฎ/.test(n));
    return P._save();
  }).then(function (ok) {
    var b = lastPut(), e = b ? b.entries.filter(function (x) { return x.context && x.context.event === "m8-buy"; })[0] : null;
    newId = e ? e.id : null;
    var want = m8Of(BARS.NVDA, { date: "2026-10-24", nowBangkok: "2026-10-25T12:00", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    t("save freezes m8 rules: judge8 on the bars + QQQ's bars, minus ok/blocked, plus staleSource · model m8 · SMA 225 · ENTRY",
      ok === true && !!e && JSON.stringify(e.rules) === JSON.stringify(want) && e.rules.model === "m8" && e.rules.smaN === 225 && e.rules.state === "entry", e && e.rules);
    t("…verdict = verdict8(buy, frozen rules) → ตามกฎ · model m8", !!e && JSON.stringify(e.verdict) === JSON.stringify(E.verdict8("buy", e.rules)) &&
      e.verdict.compliance === "per-rule" && e.verdict.model === "m8", e && e.verdict);
    t("…the new entry passes the server rules (itemProblems)", !!e && D.itemProblems(e).length === 0, e && D.itemProblems(e));
    var c = newId ? cardOf(newId) : "";
    t("m7c entry shows Model 7C / SMA200, m8 entry shows Model 8 / SMA225: the new card says Model 8 บอกว่า · เหนือ SMA225",
      /Model 8 บอกว่า/.test(c) && /เหนือ SMA225/.test(c) && !/SMA200/.test(c) && !/Model 7C/.test(c), textOf(c).slice(0, 500));
    t("…the fixture's m7c entry keeps Model 7C บอกว่า · เหนือ SMA200", /Model 7C บอกว่า/.test(cardOf("e_fix1")) && /SMA200/.test(cardOf("e_fix1")) && !/SMA225/.test(cardOf("e_fix1")));

    // half state tag text — entries Model 8 judged on a half signal
    JOURNAL = freshJournal();
    JOURNAL.entries.push(m8Entry({ id: "e_h1", createdAt: "2026-10-21T03:00:00.000Z", date: "2026-10-21", symbol: "NVDA", direction: "up", horizonDays: 30, action: "buy",
      asOfBar: "2026-10-20", close: 105, grade: "C", state: "half", half: { state: "open", cross: "2026-10-14", day: 3 } }));
    JOURNAL.entries.push(m8Entry({ id: "e_h2", createdAt: "2026-10-22T03:00:00.000Z", date: "2026-10-22", symbol: "NVDA", direction: "up", horizonDays: 30, action: "hold",
      asOfBar: "2026-10-21", close: 106, grade: "C", state: "half-hold", half: { state: "open", cross: "2026-10-14", day: 6 } }));
    JOURNAL.entries.push(m8Entry({ id: "e_h3", createdAt: "2026-10-23T03:00:00.000Z", date: "2026-10-23", symbol: "NVDA", direction: "down", horizonDays: 30, action: "sell",
      asOfBar: "2026-10-22", close: 104, grade: "C", state: "halfsell", half: { state: "broken", cross: "2026-10-14", since: "2026-10-22", bars: 1 } }));
    var sk = m8Entry({ id: "e_sk8", createdAt: "2026-10-23T04:00:00.000Z", date: "2026-10-23", symbol: "NVDA", direction: "unsure", horizonDays: 30, action: "none",
      asOfBar: "2026-10-22", close: 107, grade: "C", state: "half", half: { state: "open", cross: "2026-10-20", day: 3 } });
    sk.source = "sdt"; sk.signal = { kind: "HALF", since: "2026-10-20", date: "2026-10-22", close: 107 };
    JOURNAL.entries.push(sk);
    p1 = puts.length;
    return freshLogPage();
  }).then(function () {
    t("half state tag text: half → ซื้อครึ่งไม้ · half-hold → ถือครึ่งไม้ · halfsell → SELL · ครึ่งไม้",
      /class="dj-rchip [^"]*">ซื้อครึ่งไม้</.test(cardOf("e_h1")) && /class="dj-rchip [^"]*">ถือครึ่งไม้</.test(cardOf("e_h2")) && /class="dj-rchip [^"]*">SELL · ครึ่งไม้</.test(cardOf("e_h3")),
      [textOf(cardOf("e_h1")).slice(0, 300), textOf(cardOf("e_h2")).slice(0, 300), textOf(cardOf("e_h3")).slice(0, 300)]);
    t("…a buy on a half signal is ตามกฎ · a sell on halfsell is ตามกฎ (verdict8)", /class="dj-pill is-good">ตามกฎ</.test(cardOf("e_h1")) && /class="dj-pill is-good">ตามกฎ</.test(cardOf("e_h3")));
    t("…the m8 cards say Model 8 บอกว่า with SMA225 chips", ["e_h1", "e_h2", "e_h3"].every(function (id) { return /Model 8 บอกว่า/.test(cardOf(id)) && /SMA225/.test(cardOf(id)) && !/SMA200/.test(cardOf(id)); }));
    t("…a half lot skipped on System Daily Trading says ไม่ทำตามสัญญาณ ซื้อครึ่งไม้", /class="dj-pill is-bad">ไม่ทำตามสัญญาณ ซื้อครึ่งไม้</.test(cardOf("e_sk8")), textOf(cardOf("e_sk8")).slice(0, 300));
    t("judged entries (m7c and m8) are not judged again → no PUT on load", puts.length === p1, puts.length - p1);

    // re-judge: m7c list-unknown → judge8 · m8 qqq-unknown → judge8 · m7c short (frozen) → left alone
    JOURNAL = freshJournal();
    var lu = E.judge7C(BARS.NVDA, { date: "2026-10-23", nowBangkok: "2026-10-23T19:00", symbol: "NVDA" });
    delete lu.ok; delete lu.blocked; lu.staleSource = false;
    eLu = mkEntry({ id: "e_lu", createdAt: "2026-10-23T12:00:00.000Z", date: "2026-10-23", symbol: "NVDA", direction: "up", horizonDays: 30, action: "buy", asOfBar: "2026-10-22", close: 107 });
    eLu.rules = lu; eLu.verdict = E.verdict7C("buy", lu);
    var qu = m8Of(BARS.NVDA, { date: "2026-10-22", nowBangkok: "2026-10-22T23:59", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: [] });
    eQu = mkEntry({ id: "e_qu", createdAt: "2026-10-22T16:59:00.000Z", date: "2026-10-22", symbol: "NVDA", direction: "up", horizonDays: 30, action: "buy", asOfBar: "2026-10-21", close: 106 });
    eQu.rules = qu; eQu.verdict = E.verdict8("buy", qu);
    var sh = E.judge7C(BARS.NVDA.slice(-40), { date: "2026-10-23", nowBangkok: "2026-10-23T19:00", symbol: "NVDA", watchlist: m7cDefaultList() });
    delete sh.ok; delete sh.blocked; sh.staleSource = false;
    eSh = mkEntry({ id: "e_sh", createdAt: "2026-10-23T12:30:00.000Z", date: "2026-10-23", symbol: "NVDA", direction: "up", horizonDays: 30, action: "buy", asOfBar: "2026-10-22", close: 107 });
    eSh.rules = sh; eSh.verdict = E.verdict7C("buy", sh);
    t("re-judge fixtures: m7c list-unknown · m8 qqq-unknown (no QQQ bars) · m7c short", lu.model === "m7c" && lu.reason === "list-unknown" && qu.model === "m8" &&
      qu.state === "unjudged" && qu.reason === "qqq-unknown" && sh.model === "m7c" && sh.reason === "short", [lu.reason, qu.state, qu.reason, sh.reason]);
    JOURNAL.entries.push(eLu, eQu, eSh);
    beforeQ = JSON.parse(JSON.stringify(JOURNAL));
    echoPut = true;
    p2 = puts.length;
    return freshLogPage();
  }).then(function () {
    t("one re-judge PUT on load", puts.length === p2 + 1, puts.length - p2);
    var b = lastPut(), oLu = entryIn(b, "e_lu"), oQu = entryIn(b, "e_qu"), oSh = entryIn(b, "e_sh");
    var wLu = m8Of(BARS.NVDA, { date: "2026-10-23", nowBangkok: "2026-10-23T19:00", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    var wQu = m8Of(BARS.NVDA, { date: "2026-10-22", nowBangkok: "2026-10-22T23:59", symbol: "NVDA", watchlist: m7cDefaultList(), qqqBars: BARS.QQQ });
    t("a list-unknown m7c entry is rejudged with judge8 (as of when it was written) → m8 ENTRY · verdict8",
      !!oLu && JSON.stringify(oLu.rules) === JSON.stringify(wLu) && oLu.rules.model === "m8" && oLu.rules.state === "entry" &&
        JSON.stringify(oLu.verdict) === JSON.stringify(E.verdict8("buy", oLu.rules)), oLu && [oLu.rules.model, oLu.rules.state, oLu.rules.reason]);
    t("a qqq-unknown m8 entry is rejudged with QQQ's bars → m8 ENTRY", !!oQu && JSON.stringify(oQu.rules) === JSON.stringify(wQu) && oQu.rules.state === "entry" &&
      JSON.stringify(oQu.verdict) === JSON.stringify(E.verdict8("buy", oQu.rules)), oQu && [oQu.rules.state, oQu.rules.reason]);
    t("a frozen m7c entry is never rejudged: the short one and the fixture entries come back byte-identical",
      JSON.stringify(oSh) === JSON.stringify(entryIn(beforeQ, "e_sh")) && JSON.stringify(entryIn(b, "e_fix1")) === JSON.stringify(entryIn(beforeQ, "e_fix1")) &&
        JSON.stringify(entryIn(b, "e_fix2")) === JSON.stringify(entryIn(beforeQ, "e_fix2")));
    t("QQQ fetched once for the re-judge, from the earliest date − 730 days (2024-10-22)", ohlcCalls("QQQ").length === 1 && /start=2024-10-22&/.test(ohlcCalls("QQQ")[0].url),
      ohlcCalls("QQQ").map(function (c) { return c.url; }));
    var bk = bigStore.dj_backup_before_m8_v1;
    t("backup before the re-judge: dj_backup_before_m8_v1 (the two entries as they were) — not the 7C key",
      m8Backups() === 1 && !!bk && Array.isArray(bk.entries) && bk.entries.length === 2 && !bigStore.dj_backup_before_m7c_v1, bk && bk.entries && bk.entries.map(function (x) { return x.id; }));

    // QQQ cannot be fetched: the entry whose judgment needs QQQ keeps its rules (no PUT churn) and its chip says why
    JOURNAL = freshJournal();
    JOURNAL.entries.push(JSON.parse(JSON.stringify(eLu)));
    routeOhlc({ QQQ: function () { return failResp(500); } });
    p3 = puts.length;
    return freshLogPage().then(function (r) { restoreFetch(); return r; }, function (err) { restoreFetch(); throw err; });
  }).then(function () {
    t("QQQ unreadable: the entry whose Model 8 judgment needs QQQ is not written (no PUT) — its chip: ยังตัดสินใหม่ไม่ได้ — ยังไม่มีราคา QQQ ถึงวันที่ใช้ตัดสินครึ่งไม้",
      puts.length === p3 && /ยังตัดสินใหม่ไม่ได้ — ยังไม่มีราคา QQQ ถึงวันที่ใช้ตัดสินครึ่งไม้/.test(cardOf("e_lu")) && !/ดึงราคา QQQ ไม่ได้/.test(cardOf("e_lu")), [puts.length - p3, textOf(cardOf("e_lu")).slice(0, 300)]);
    echoPut = false;
    P.render();
    var m = sec("djMethod");
    t("the method describes Model 8 (SMA225 · ครึ่งไม้ · QQQ SMA150) with one line: บันทึกก่อนวันเปลี่ยนตัดสินด้วย Model 7C และคงคำตัดสินเดิมไว้",
      /<h3>Model 8/.test(m) && /SMA225/.test(m) && /ครึ่งไม้/.test(m) && /SMA150/.test(m) && /บันทึกก่อนวันเปลี่ยนตัดสินด้วย Model 7C และคงคำตัดสินเดิมไว้/.test(m) &&
        (m.match(/Model 7C/g) || []).length === 1, textOf(m).slice(0, 900));
  });
});

// ==== งานถัดไปต่อ section ใหม่เหนือบรรทัดนี้ ====

var watchdog = setTimeout(function () {
  console.error("  ✗ timeout (หน้าเว็บค้าง)");
  fail++;
  finish();
}, 20000);

(function runAll() {
  var i = 0;
  function next() {
    if (i >= SECTIONS.length) { clearTimeout(watchdog); finish(); return; }
    var s = SECTIONS[i++];
    console.log("== " + s.name + " ==");
    var r;
    try { r = s.fn(); }
    catch (e) { fail++; console.error("  ✗ " + s.name + " threw: " + (e && e.stack || e)); next(); return; }
    Promise.resolve(r).then(next, function (e) {
      fail++; console.error("  ✗ " + s.name + " rejected: " + (e && e.stack || e)); next();
    });
  }
  if (!P) { t("window.DecisionJournalPage exists", false); clearTimeout(watchdog); finish(); return; }
  next();
})();
