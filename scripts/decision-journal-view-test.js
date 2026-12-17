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
  "K-GTECHRMF": []
};

// ---------- fixture: เอกสารบันทึก (2 entries + 2 trades ตามแผน Task 8/10/12) ----------
function mkEntry(o) {
  return {
    id: o.id, createdAt: o.createdAt, updatedAt: o.createdAt, deletedAt: o.deletedAt || null,
    date: o.date, symbol: o.symbol, label: "",
    context: { event: o.event || "", feelings: o.feelings || [], note: "" },
    view: { direction: o.direction, horizonDays: o.horizonDays },
    action: { kind: o.action, plan: "", conviction: !!o.conviction, tradeIds: [] },
    rules: {
      version: "dj-rules-1", source: "yahoo:/api/ohlc", asOfBar: o.asOfBar, barsUsed: 500, partialBarDropped: false,
      close: o.close, ema12: null, ema26: null, sma200: null, high1y: null, high1yDate: null, high1yWindowBars: null,
      r1: { state: "bull", crossDir: null, crossBarsAgo: null, buy: true, sell: false },
      r2: { state: "above", consecutive: 30, crossDir: null, crossBarsAgo: null, breakConfirmed: false, reclaimHeld: false,
        touchBounce: { met: false, touchDate: null, touchLow: null, touchSma: null }, buy: false, sell: false },
      r3: { dd1yPct: -5, dipMet: false, conviction: !!o.conviction, buy: false }
    },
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
        asOfBar: "2026-08-31", close: 100,
        verdict: { compliance: "against", supports: [], opposes: ["r1"], rulesSay: "buy",
          why: "กฎ 1: EMA12 ยังเหนือ EMA26 · กฎ 2: ยังไม่หลุด SMA200" } }),
      mkEntry({ id: "e_fix2", createdAt: "2026-10-20T10:00:00.000Z", date: "2026-10-20", symbol: "PTT.BK",
        event: "ย่อมาแรง", feelings: ["calm"], direction: "up", horizonDays: 90, action: "buy",
        asOfBar: "2026-10-17", close: 32, conviction: true,
        verdict: { compliance: "per-rule", supports: ["r1"], opposes: [], rulesSay: "buy", why: "กฎ 1: EMA12 เหนือ EMA26" } })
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
    removeItem: function (k) { delete store[k]; }
  },
  sessionStorage: {
    getItem: function (k) { return sessionStore[k] === undefined ? null : sessionStore[k]; },
    setItem: function (k, v) { sessionStore[k] = String(v); },
    removeItem: function (k) { delete sessionStore[k]; }
  },
  addEventListener: function () {},
  CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
  PortfolioPrivacy: { isLocked: function () { return privacyLocked; } },
  fetch: function (url, init) {
    var u = String(url);
    var method = String((init && init.method) || "GET").toUpperCase();
    fetchCalls.push({ url: u, method: method, body: init && init.body });
    if (/^\/api\/portfolio\?doc=journal(&|$)/.test(u)) {
      if (method === "PUT") {
        if (failPut) return failResp(failPut);
        puts.push(JSON.parse(init.body));
        return resp(200, { ok: true });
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
  t("scripts from HTML: technical-indicators → engine → home-action engine → page",
    HTML_SCRIPTS.join() === "technical-indicators.js,decision-journal-engine.js,home-action-engine.js,decision-journal-page.js", HTML_SCRIPTS);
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
    // dj-7: การ์ด "ผลของการทำตามกฎ (จากกล่อง Action)" (djHaOut) ต่อจากสถิติในคอลัมน์ขวา → 8 section
    var order = ["djSummary", "djReview", "djNew", "djLog", "djStats", "djHaOut", "djTrades", "djMethod"].map(function (id) { return html().indexOf('id="' + id + '"'); });
    t("sections in order: summary → review → new | log + stats + home-action card → trades → method", order.every(function (p, i) { return p >= 0 && (i === 0 || p > order[i - 1]); }), order);
    var heads = { djSummary: "ภาพรวม", djReview: "ถึงกำหนดทบทวน", djNew: "บันทึกใหม่", djLog: "บันทึกทั้งหมด", djTrades: "ไม้จริง", djStats: "สถิติ", djMethod: "วิธีคิด" };
    t("each section has its Thai heading", Object.keys(heads).every(function (id) {
      return new RegExp("<h2[^>]*>[^<]*" + heads[id]).test(sec(id));
    }), Object.keys(heads).filter(function (id) { return !new RegExp("<h2[^>]*>[^<]*" + heads[id]).test(sec(id)); }));
    t("sections are <section> elements with dj-block", countOf(/<section id="dj[A-Za-z]+" class="dj-block/g) === 8);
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
    t("empty doc still renders all sections without leaks", countOf(/<section id="dj/g) === 8 && !LEAK.test(html()));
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

section("method copy reads engine constants (Task 8)", function () {
  P.render();
  var D = win.DecisionJournal;
  var m = sec("djMethod");
  t("method shows touch band ±TOUCH_BAND_PCT%", m.indexOf("±" + D.TOUCH_BAND_PCT + "%") >= 0 && D.TOUCH_BAND_PCT === 3);
  t("method shows flat band ±FLAT_BAND_PCT% for both prediction and action result",
    m.indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0 && D.FLAT_BAND_PCT === 2 && /คาดถูก/.test(m) && /ผลของ/.test(m));
  t("method shows dip |DIP_PCT|%", m.indexOf(Math.abs(D.DIP_PCT) + "%") >= 0);
  t("method shows ≥ CONFIRM_BARS วัน", m.indexOf("≥ " + D.CONFIRM_BARS + " วัน") >= 0);
  t("method shows every horizon", D.HORIZONS.every(function (h) { return m.indexOf("+" + h) >= 0; }));
  t("method shows stale limit and min-n", m.indexOf(D.MAX_STALE_DAYS + " วัน") >= 0 && m.indexOf(String(D.MIN_STAT_N)) >= 0);
  t("method shows closed-bar hours derived from closedBarCutoff (TH 17:00 · US 05:00 · CRYPTO 07:00)",
    /17:00/.test(m) && /05:00/.test(m) && /07:00/.test(m));
  t("method has FIFO and split note", /FIFO/.test(m) && /แตกพาร์/.test(m));
  t("method has the disclaimer", /ไม่ใช่คำแนะนำการลงทุน/.test(m));

  // พิสูจน์ว่าไม่ได้พิมพ์ตัวเลขตาย: เปลี่ยนค่าคงที่ใน sandbox แล้วตัวเลขบนจอต้องเปลี่ยนตาม
  var saved = { TOUCH_BAND_PCT: D.TOUCH_BAND_PCT, FLAT_BAND_PCT: D.FLAT_BAND_PCT, DIP_PCT: D.DIP_PCT, CONFIRM_BARS: D.CONFIRM_BARS,
    HORIZONS: D.HORIZONS, MAX_STALE_DAYS: D.MAX_STALE_DAYS, MIN_STAT_N: D.MIN_STAT_N, closedBarCutoff: D.closedBarCutoff };
  D.TOUCH_BAND_PCT = 7; D.FLAT_BAND_PCT = 4.5; D.DIP_PCT = -33; D.CONFIRM_BARS = 5; D.HORIZONS = [5, 60];
  D.MAX_STALE_DAYS = 11; D.MIN_STAT_N = 9;
  D.closedBarCutoff = function (market, now) {
    var h = Number(String(now).slice(11, 13)), ymd = String(now).slice(0, 10);
    if (market === "TH" || market === "ASIA") return h >= 16 ? ymd : E.ymdAdd(ymd, -1);
    return saved.closedBarCutoff(market, now);
  };
  P.render();
  var m2 = sec("djMethod");
  t("mutated constants flow into the copy", m2.indexOf("±7%") >= 0 && m2.indexOf("±4.5%") >= 0 && m2.indexOf("33%") >= 0 &&
    m2.indexOf("≥ 5 วัน") >= 0 && m2.indexOf("+5") >= 0 && m2.indexOf("+60") >= 0 && m2.indexOf("11 วัน") >= 0 && /16:00/.test(m2));
  t("old numbers gone after mutation", m2.indexOf("±3%") < 0 && m2.indexOf("±2%") < 0 && m2.indexOf("20%") < 0 &&
    m2.indexOf("≥ 2 วัน") < 0 && m2.indexOf("+90") < 0 && !/17:00/.test(m2));
  Object.keys(saved).forEach(function (k) { D[k] = saved[k]; });
  P.render();
  t("constants restored", sec("djMethod").indexOf("±3%") >= 0);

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
  var want = headRefs(dr).map(function (r) { return r.indexOf("/thai-dr-monitor.css") === 0 ? "/decision-journal.css?v=20261122-dj-8" : r; });
  t("head = thai-dr-monitor head with the page CSS swapped", djHasGlass && headRefs(dj).join("|") === want.join("|"), headRefs(dj));
  t("title", /<title>Decision Journal · AI Investment Mission Control<\/title>/.test(dj));
  t("nothing after privacy.js in head", /privacy\.js\?v=[^"]+"><\/script>\s*<\/head>/.test(dj));
  t("body root + loading text", dj.indexOf('<main id="djRoot" class="dj-page"><div class="dj-empty gc-card gc-neutral"><strong>กำลังโหลด Decision Journal…</strong></div></main>') >= 0);
  t("body scripts exact order and versions", (function () {
    var body = dj.slice(dj.indexOf("<body"));
    var re = /<script src="([^"]+)"/g, m, out = [];
    while ((m = re.exec(body)) !== null) out.push(m[1]);
    return out.join("|") === ["/technical-indicators.js?v=20260617-action-priority", "/decision-journal-engine.js?v=20261030-dj-5",
      "/home-action-engine.js?v=20261119-ha-2", "/decision-journal-page.js?v=20261217-dj-10", "/big-cache.js?v=20261110-bc-2",
      "/app-navigation.js?v=20261217-nav-43"].join("|");
  })());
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
    t("every HTML that references app-navigation.js uses 20261217-nav-43",
      navRefs.length >= 19 && navRefs.every(function (f) { return /app-navigation\.js\?v=20261217-nav-43"/.test(readPub(f)) && !/app-navigation\.js\?v=(?!20261217-nav-43")/.test(readPub(f)); }),
      navRefs.filter(function (f) { return !/app-navigation\.js\?v=20261217-nav-43"/.test(readPub(f)); }));
    t("every HTML that references privacy.js uses 20261025-pv-2",
      pvRefs.length >= 19 && pvRefs.every(function (f) { return /privacy\.js\?v=20261025-pv-2"/.test(readPub(f)) && !/privacy\.js\?v=(?!20261025-pv-2")/.test(readPub(f)); }),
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
  doc.getElementById("djConviction").checked = !!o.conviction;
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
  t("conviction box hidden until action = buy", /id="djConvictionWrap" class="[^"]*dj-hidden/.test(html()));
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
    t("ohlc start = record date − 730 days, cache-busted, exactly one call",
      oh.length === 1 && /^\/api\/ohlc\?symbol=NVDA&start=2024-10-24&_ts=\d+$/.test(oh[0].url), oh);
    var c = S.pricesBySymbol.NVDA;
    t("prices cached in _state by canonical symbol with Bangkok day",
      !!c && c.at === "2026-10-25" && c.bars.length === 260 && c.sourceType === "LIVE");
    var ls = null;
    try { ls = JSON.parse(store.decision_journal_ohlc_v1); } catch (e) { ls = null; }
    t("localStorage ohlc cache keyed by canonical with Bangkok day", !!ls && !!ls.NVDA && ls.NVDA.at === "2026-10-25");
    t("panel shows as-of bar and three rules", /ใช้ราคาปิด 2026-10-23/.test(html()) && /กฎ 1/.test(html()) && /กฎ 2/.test(html()) && /กฎ 3/.test(html()));
    t("panel lives in #djRulePanel inside djNew", /id="djRulePanel"/.test(sec("djNew")) && /ใช้ราคาปิด 2026-10-23/.test(sec("djNew")));
    t("panel shows the as-of close for an eyeball check", /108\.00/.test(sec("djNew")));
    t("user case → แหกกฎ with why", /แหกกฎ/.test(html()) && /EMA12 ยังเหนือ EMA26/.test(html()));
    t("แหกกฎ pill is red", /class="dj-pill is-bad">แหกกฎ</.test(sec("djNew")));
    t("rules 1 and 2 show สนับสนุน ซื้อ, marked as opposing this sell",
      countOf(/class="dj-pill is-bad">สนับสนุน ซื้อ</g) === 2);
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
      e.view.direction === "down" && e.view.horizonDays === 30 && e.action.kind === "sell" && e.rules.version === "dj-rules-1" &&
      e.rules.asOfBar === "2026-10-23" && e.verdict.compliance === "against" && e.review.reviewedAt === null, e);
    t("entry stamps, id and the rest of the §5.1 shape",
      /^e_[0-9a-z]{8}$/.test(e.id) && isIso(e.createdAt) && e.updatedAt === e.createdAt && e.deletedAt === null && e.label === "" &&
      e.context.event === "ข่าวร้าย ตลาดลง" && e.context.note === "" && e.action.plan === "" && e.action.conviction === false &&
      e.action.tradeIds.length === 0 && e.review.selfVerdict === null && e.review.lesson === "", e);
    var direct = E.evaluateRules(BARS.NVDA, { date: "2026-10-24", nowBangkok: "2026-10-25T12:00", symbol: "NVDA", conviction: false });
    delete direct.ok; delete direct.blocked;
    t("rules = engine evaluateRules output minus ok/blocked", JSON.stringify(e.rules) === JSON.stringify(direct) &&
      !("ok" in e.rules) && !("blocked" in e.rules) && e.rules.staleSource === false && e.rules.close === 108);
    t("verdict = verdictFor(action, frozen rules)", JSON.stringify(e.verdict) === JSON.stringify(E.verdictFor("sell", e.rules)));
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

section("buy with conviction + real trade (Task 9)", function () {
  var D = win.DecisionJournal;
  fillForm({ symbol: "btc", date: "2026-10-24", event: "ราคาย่อ", direction: "up", horizon: "90", action: "buy",
    conviction: true, withTrade: true, qty: "0.0123", price: "80,000", fee: "2" });
  return P._previewRules().then(function () {
    t("BTC fetched with provider symbol BTC-USD", ohlcCalls("BTC-USD").length === 1, ohlcCalls("BTC-USD"));
    t("buy while rules 1+2 support → ตามกฎ green", /class="dj-pill is-good">ตามกฎ</.test(sec("djNew")));
    t("conviction box visible for buy", !/id="djConvictionWrap" class="[^"]*dj-hidden/.test(html()));
    t("trade fields visible when ticked for buy", !/id="djTradeFields" class="[^"]*dj-hidden/.test(html()));
    return P._save();
  }).then(function (ok) {
    var b = lastPut();
    var e = newEntryOf(b, function (x) { return x.symbol === "BTCUSD"; });
    var tr = b ? b.trades.filter(function (x) { return e && x.entryId === e.id; })[0] : null;
    t("saved", ok === true && !!e && !!tr);
    t("entry canonical BTCUSD, conviction frozen, per-rule",
      !!e && e.action.conviction === true && e.rules.r3.conviction === true && e.view.horizonDays === 90 && e.verdict.compliance === "per-rule", e && e.verdict);
    t("trade saved canonical symbol, decimals kept, USD, comma stripped from price",
      !!tr && tr.symbol === "BTCUSD" && tr.qty === 0.0123 && tr.price === 80000 && tr.fee === 2 && tr.currency === "USD" &&
      tr.side === "buy" && tr.date === "2026-10-24", tr);
    t("trade ↔ entry linked both ways", !!tr && e.action.tradeIds.length === 1 && e.action.tradeIds[0] === tr.id && /^t_[0-9a-z]{8}$/.test(tr.id));
    t("trade stamps + shape", !!tr && tr.createdAt === e.createdAt && tr.updatedAt === e.createdAt && tr.deletedAt === null && tr.note === "");
    t("trade passes itemProblems", !!tr && D.itemProblems(tr).length === 0);
    t("trade fields hidden again after reset", /id="djTradeFields" class="[^"]*dj-hidden/.test(html()) && getVal("djQty") === "");

    // ขาย + ติ๊กมั่นใจไว้ → ช่องนั้นใช้กับซื้อเท่านั้น จึงไม่ถูกบันทึก
    fillForm({ symbol: "NVDA", date: "2026-10-24", direction: "down", horizon: "7", action: "sell", conviction: true });
    return P._previewRules().then(function () { return P._save(); });
  }).then(function (ok) {
    var add = addedEntries();
    var e = add[0];
    t("conviction ignored for sell", ok === true && add.length === 1 && e.action.kind === "sell" && e.action.conviction === false && e.rules.r3.conviction === false);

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
    t("0 bars → ตัดสินไม่ได้ grey pill", /class="dj-pill is-muted">ตัดสินไม่ได้</.test(sec("djNew")));
    return P._save();
  }).then(function (ok) {
    var e = newEntryOf(lastPut(), function (x) { return x.symbol === "K-GTECHRMF"; });
    t("0-bar entry saved as unknown with every rule na", ok === true && !!e && e.verdict.compliance === "unknown" &&
      e.rules.barsUsed === 0 && e.rules.asOfBar === null && e.rules.r1.state === "na" && e.rules.r2.state === "na" && e.rules.r3.dd1yPct === null, e && e.rules);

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
      t("unreadable draft ignored: no PUT, page idle", putCalls().length === n && S.syncState === "idle" && countOf(/<section id="dj/g) === 8);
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

section("panel copy reads engine constants (Task 9)", function () {
  var D = win.DecisionJournal;
  // action ขาย: คำอธิบาย why ของเอนจินสำหรับขายไม่มีกฎ 3 (ข้อความ why เป็นของเอนจิน ใช้ค่าคงที่ภายในของเอนจินเอง
  // ซึ่งการแก้ property ใน sandbox ไม่กระทบ) — ตัวเลขที่เหลือในส่วนนี้จึงต้องมาจากหน้าเว็บอ่านค่าคงที่เท่านั้น
  fillForm({ symbol: "NVDA", date: "2026-10-24", direction: "down", horizon: "30", action: "sell" });
  return P._previewRules().then(function () {
    var m = sec("djNew");
    t("rule 2 hint shows ±TOUCH_BAND_PCT% and ≥ CONFIRM_BARS วัน", m.indexOf("±" + D.TOUCH_BAND_PCT + "%") >= 0 && m.indexOf("≥ " + D.CONFIRM_BARS + " วัน") >= 0 && D.TOUCH_BAND_PCT === 3);
    t("rule 3 hint + conviction label show |DIP_PCT|%", (m.match(new RegExp(Math.abs(D.DIP_PCT) + "%", "g")) || []).length >= 2);
    t("horizon labels derived from HORIZONS", /1 สัปดาห์/.test(selectHtml("djHorizon")) && /3 เดือน/.test(selectHtml("djHorizon")));
    var saved = { TOUCH_BAND_PCT: D.TOUCH_BAND_PCT, CONFIRM_BARS: D.CONFIRM_BARS, DIP_PCT: D.DIP_PCT, HORIZONS: D.HORIZONS };
    D.TOUCH_BAND_PCT = 7; D.CONFIRM_BARS = 5; D.DIP_PCT = -33; D.HORIZONS = [5, 60];
    P.render();
    var m2 = sec("djNew");
    t("mutated constants flow into the form/panel copy", m2.indexOf("±7%") >= 0 && m2.indexOf("≥ 5 วัน") >= 0 && m2.indexOf("33%") >= 0 &&
      /value="5"/.test(selectHtml("djHorizon")) && /value="60"/.test(selectHtml("djHorizon")));
    t("old numbers gone after mutation", m2.indexOf("±3%") < 0 && m2.indexOf("≥ 2 วัน") < 0 && m2.indexOf("20%") < 0 && !/value="90"/.test(selectHtml("djHorizon")));
    Object.keys(saved).forEach(function (k) { D[k] = saved[k]; });
    P.render();
    t("constants restored", sec("djNew").indexOf("±3%") >= 0);
    return null;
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
    t("…form chrome follows the reset form (conviction hidden)", /dj-hidden/.test(els.djConvictionWrap.className || ""));
    cleanup();
    P.render();
    t("focus left the form → full render again", html().indexOf(MARK) < 0 && /บันทึกบนเซิร์ฟเวอร์แล้ว/.test(sec("djSummary")) &&
      countOf(/<section id="dj/g) === 8);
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
    t("กฎบอกว่า: three chips (กฎ 1 EMA · กฎ 2 SMA200 · กฎ 3 −x.x%)",
      /กฎบอกว่า/.test(c1) && /กฎ 1 [^<]*ขาขึ้น/.test(c1) && /กฎ 2 [^<]*เหนือ SMA200/.test(c1) && /กฎ 3 −5\.0%/.test(c1));
    t("rule chip colours follow the frozen verdict (r1 opposed this sell = red, supported that buy = green)",
      /class="dj-rchip is-bad">กฎ 1/.test(c1) && /class="dj-rchip is-good">กฎ 1/.test(c2) && /class="dj-rchip is-muted">กฎ 2/.test(c1));
    t("frozen why shown", /EMA12 ยังเหนือ EMA26/.test(c1));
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
    t("card: กฎบอกว่า chips + frozen why", /กฎบอกว่า/.test(r) && /class="dj-rchip is-bad">กฎ 1/.test(r) && /EMA12 ยังเหนือ EMA26/.test(r));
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
      t("review saved with stamp, verdict, lesson; frozen fields untouched", e1.review.reviewedAt && e1.review.selfVerdict === "wrong" && e1.review.lesson === "ขายเพราะกลัว แล้วเด้ง" && e1.rules.asOfBar === "2026-08-31" && e1.verdict.compliance === "against");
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
      /≥ 2 วัน/.test(m) && /2%/.test(m) && /20%/.test(m) && /แตกพาร์/.test(m) &&
      m.indexOf("≥ " + D.CONFIRM_BARS + " วัน") >= 0 && m.indexOf("±" + D.TOUCH_BAND_PCT + "%") >= 0 &&
      m.indexOf("±" + D.FLAT_BAND_PCT + "%") >= 0 && m.indexOf(Math.abs(D.DIP_PCT) + "%") >= 0 &&
      D.TOUCH_BAND_PCT === 3 && D.FLAT_BAND_PCT === 2 && D.DIP_PCT === -20 && D.CONFIRM_BARS === 2);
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
      verdict: { compliance: comp, supports: comp === "per-rule" ? ["r1"] : [], opposes: comp === "against" ? ["r1"] : [], rulesSay: "buy", why: "" } });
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
      stepOf("djDirection") === "sky" && stepOf("djHorizon") === "sky" && stepOf("djAction") === "sky" && stepOf("djConviction") === "sky" &&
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
    typeSearch("sma200");
    t("search reaches the frozen rule reason (SMA200), case-insensitive", logIds().join() === "e_fix1", logIds());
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
      /กฎบอกว่า/.test(cardOf("e_fix1")) && /ข่าวร้าย ตลาดลง/.test(cardOf("e_fix1")) && /data-hz="7"/.test(cardOf("e_fix1")) && /data-dj-del="e_fix1"/.test(cardOf("e_fix1")));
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
// dj-6 (2026-11-06) — entry จาก "กล่อง Action ประจำวัน" บนหน้าแรก (source "home-action")
//   ไม่มี view / verdict → แถวแสดงชิป "จากกล่อง Action · กฎ N · ทำแล้ว|ไม่ทำ|ไม่ได้ตอบ" แทนป้ายตามกฎ/แหกกฎ
//   · ไม่นับในสถิติ (D.stats ได้เฉพาะบันทึกที่เขียนเอง) · ไม่เข้าคิวทบทวน · ลบได้เหมือนบันทึกอื่น
//   · haLaunchedAt ระดับเอกสาร (กล่อง Action เขียน) ต้องรอดการบันทึกจากหน้านี้ (mergeDocs ทิ้งคีย์ที่ไม่รู้จัก)
// ============================================================
var HA = require("../public/home-action-engine.js");
var HA_ID = "ha_NVDA_2_sell_2026-10-28";
function haEntryOf(response, execPrice) {
  var ev = { symbol: "NVDA", rule: 2, side: "sell", date: "2026-10-28", close: 90, kind: "break", detail: { crossDate: "2026-10-27" } };
  return HA.makeEntry(ev, { response: response, nowIso: "2026-10-28T03:00:00.000Z", respondedAt: response === "unanswered" ? null : "2026-10-28T03:00:00.000Z",
    execPrice: execPrice, positionValue: 50000, positionCurrency: "THB", amount: null, D: E });
}
// บันทึกที่เขียนเอง 1 ตัว (e_fix1 · แหกกฎ · ครบ +7 แล้ว → อยู่ในคิวทบทวน) + entry จากกล่อง Action 1 ตัว
function haJournal(response, execPrice) {
  var j = freshJournal();
  j.entries = [j.entries[0], haEntryOf(response || "done", execPrice === undefined ? 91 : execPrice)];
  j.haLaunchedAt = "2026-10-29";
  return j;
}
function es5ok(f) { return es5Problems(stripComments(readPub(f))).length === 0; }
function haRow() { return rowOfEntry(HA_ID); }

section("home-action entries on the journal (dj-6)", function () {
  var D = win.DecisionJournal;
  var S = P._state;
  var origStats = D.stats;
  var statsSeen = { n: null, calls: 0 };
  D.stats = function (entries) {
    statsSeen.n = Array.isArray(entries) ? entries.length : null;
    statsSeen.calls++;
    return origStats.apply(this, arguments);
  };
  function restore() { D.stats = origStats; }
  var thrown = null;
  S.openEntries = {};
  JOURNAL = haJournal("done", 91);
  t("fixture: makeEntry built the home-action entry (no view / verdict)", !!JOURNAL.entries[1] && JOURNAL.entries[1].id === HA_ID &&
    JOURNAL.entries[1].source === "home-action" && JOURNAL.entries[1].view === undefined && JOURNAL.entries[1].verdict === undefined);
  return freshLogPage().then(function () { return P._loadOutcomes(); }).then(function () {
    S.openEntries[HA_ID] = true;
    try { P.render(); } catch (e) { thrown = e; }
    t("journal renders a home-action entry without throwing, with the source chip", !thrown && /dj-ha-chip[^>]*>จากกล่อง Action · กฎ 2 · ทำแล้ว</.test(html()), thrown && String(thrown));
    t("home-action entries are excluded from stats (byCompliance counts only the manual entry)", statsSeen.n === 1, statsSeen);
    t("home-action entries never enter the review queue", !/data-dj-review="ha_/.test(html()));
    t("…while the manual entry that is due is in the queue (the queue really rendered)", reviewIds().join() === "e_fix1", reviewIds());
    t("delete control exists for the home-action entry", /data-dj-delete="ha_NVDA_2_sell_2026-10-28"/.test(html()) || /data-dj-del[^=]*="ha_NVDA_2_sell_2026-10-28"/.test(html()));
    // ตามเวอร์ชันปัจจุบัน (dj-6 → dj-7 ตอนเพิ่มการ์ดผลของการทำตามกฎ 2026-11-19 → dj-8 การ์ดแก้ว 2026-11-22)
    t("decision-journal.html bumped and page is ES5", /decision-journal-page\.js\?v=20261217-dj-10/.test(DJ_HTML) && es5ok("decision-journal-page.js"));

    // แถว: วันที่ · สัญลักษณ์ · ฝั่งที่กฎบอก · ชิปสีตามคำตอบ (แทนป้ายตามกฎ/แหกกฎ) · บรรทัดย่อยจาก context.event + ราคา
    var r = haRow();
    t("row keeps date · symbol · action pill", /2026-10-28/.test(r) && /NVDA/.test(r) && /class="dj-act" data-hue="violet">ขาย</.test(r));
    t("row chip: done → green hue · no compliance pill on the row",
      /<span class="dj-ha-chip" data-hue="green">จากกล่อง Action · กฎ 2 · ทำแล้ว<\/span>/.test(r) && !/class="dj-pill/.test(r), r);
    t("row sub-line = context.event · ราคาสัญญาณ · ทำจริงที่",
      textOf(r).indexOf("กล่อง Action · กฎ 2 · หลุด SMA200 ยืนยัน · ราคาสัญญาณ 90.00 · ทำจริงที่ 91.00") >= 0, textOf(r));
    t("row has no expectation text and no dangling result arrow (no view)", !/คาด|ไม่แน่ใจทิศทาง|dj-row-arrow/.test(r), textOf(r));

    // รายละเอียด: ไม่มี "กฎบอกว่า" (ไม่มี r1/r2/r3) · ไม่มี "คาดว่า" · ไม่มีบทเรียน · มีผลจริงและปุ่มลบ
    var c = cardOf(HA_ID);
    t("details skip rules-say, thoughts and lesson", c.length > 0 && !/กฎบอกว่า|dj-entry-rules|dj-entry-view|dj-lesson/.test(c), textOf(c));
    t("details keep the outcome block and the delete button",
      /class="dj-out"/.test(c) && /data-dj-del="ha_NVDA_2_sell_2026-10-28"/.test(c) && /ราคาตั้งต้น 90\.00 \(2026-10-28\)/.test(c), textOf(c));
    t("details say where the entry came from and that stats skip it", /บันทึกจากกล่อง Action บนหน้าแรก/.test(c) && /ไม่นับในสถิติ/.test(c), textOf(c));
    // ตัวเลขรวม: กล่องบันทึกทั้งหมด = ทุกแถวในบันทึก · ตามกฎ/คาดถูก/สถิติ = เฉพาะที่เขียนเอง
    t("summary tile counts every log row (2) · ตามกฎ counts only the manual entry (0 / 1)",
      entriesN() === "2" && tileValue("ตามกฎ") === "0 / 1" && logCount() === 2, [entriesN(), tileValue("ตามกฎ"), logCount()]);
    t("stats: per-rule 0 · against 1 (the home-action sell is not counted) + a note that says so",
      /data-dj-stat="comp:against"><th[^>]*>[\s\S]*?<\/th><td class="dj-num" data-col="n">1</.test(sec("djStats")) &&
      /data-dj-stat="comp:per-rule"><th[^>]*>[\s\S]*?<\/th><td class="dj-num" data-col="n">0</.test(sec("djStats")) &&
      /ไม่นับรายการจากกล่อง Action/.test(sec("djStats")));
    t("no NaN/undefined, advisory words or money in titles with a home-action entry",
      !LEAK.test(html()) && !ADVISORY_TH.test(html()) && !ADVISORY_EN.test(html()) && !/(title|aria-label)="[^"]*[฿$]\s?[\d,]/.test(html()),
      (LEAK.exec(html()) || ADVISORY_TH.exec(html()) || ADVISORY_EN.exec(html()) || [])[0]);
    t("the home-action box's haLaunchedAt survives the load into the page's doc", S.doc.haLaunchedAt === "2026-10-29", S.doc.haLaunchedAt);

    // ชิปอีกสองคำตอบ: ไม่ทำ = เหลือง · ไม่ได้ตอบ = เทา · ไม่มีราคาที่ทำจริง = —
    JOURNAL = haJournal("skipped", null);
    return freshLogPage();
  }).then(function () {
    var r = haRow();
    t("skipped → amber chip · ทำจริงที่ —", /<span class="dj-ha-chip" data-hue="amber">จากกล่อง Action · กฎ 2 · ไม่ทำ<\/span>/.test(r) &&
      /ทำจริงที่ —/.test(textOf(r)), textOf(r));
    JOURNAL = haJournal("unanswered", null);
    return freshLogPage();
  }).then(function () {
    var r = haRow();
    t("unanswered → slate chip", /<span class="dj-ha-chip" data-hue="slate">จากกล่อง Action · กฎ 2 · ไม่ได้ตอบ<\/span>/.test(r), textOf(r));
    var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    t("CSS: .dj-ha-chip styled from the hue tokens and decision-journal.css bumped",
      /\.dj-ha-chip\s*\{[^}]*var\(--dj-i\)/.test(css) && /decision-journal\.css\?v=20261122-dj-8/.test(DJ_HTML));

    // บันทึกปกติจากหน้านี้ (GET สด → merge → PUT): haLaunchedAt + entry ของกล่อง Action ต้องไปครบ
    JOURNAL = haJournal("done", 91);
    return freshLogPage();
  }).then(function () {
    var before = puts.length;
    fillForm({ symbol: "nvda", date: "2026-10-24", event: "ทดสอบ haLaunchedAt", direction: "up", horizon: "7", action: "hold" });
    return P._previewRules().then(function () { return P._save(); }).then(function (ok) {
      var b = lastPut();
      t("a normal journal save still carries haLaunchedAt in the PUT body",
        ok === true && puts.length === before + 1 && !!b && b.haLaunchedAt === "2026-10-29", [ok, b && b.haLaunchedAt]);
      var ha = entryIn(b, HA_ID);
      t("…and the home-action entry goes back untouched (source · ha block · no view/verdict)",
        !!ha && ha.source === "home-action" && ha.ha.response === "done" && ha.ha.execPrice === 91 && ha.view === undefined && ha.verdict === undefined,
        ha);
      t("…the page's doc keeps haLaunchedAt after the save", S.doc.haLaunchedAt === "2026-10-29", S.doc.haLaunchedAt);
      // สำเนาบนเซิร์ฟเวอร์ไม่มีคีย์นี้ (เช่น เขียนทับจากที่อื่น) → ใช้ค่าที่หน้านี้โหลดไว้
      JOURNAL = b;
      delete JOURNAL.haLaunchedAt;
      fillForm({ symbol: "nvda", date: "2026-10-23", event: "ทดสอบรอบสอง", direction: "down", horizon: "7", action: "hold" });
      return P._previewRules().then(function () { return P._save(); });
    }).then(function (ok) {
      t("server copy lost haLaunchedAt → the page's loaded value is written back", ok === true && lastPut().haLaunchedAt === "2026-10-29",
        lastPut() && lastPut().haLaunchedAt);
      // ไม่มีค่าที่ไหนเลย → ไม่ใส่คีย์ (ไม่ส่ง null / undefined)
      JOURNAL = freshJournal();
      return freshLogPage();
    }).then(function () {
      fillForm({ symbol: "nvda", date: "2026-10-22", event: "ไม่มีวันเริ่มกล่อง", direction: "up", horizon: "7", action: "hold" });
      return P._previewRules().then(function () { return P._save(); });
    }).then(function (ok) {
      t("no haLaunchedAt anywhere → the PUT body has no such key", ok === true && !Object.prototype.hasOwnProperty.call(lastPut(), "haLaunchedAt"),
        Object.keys(lastPut() || {}));
      // ลบ entry ของกล่อง Action ได้ (ยืนยันก่อน) → tombstone ไปเซิร์ฟเวอร์ (กล่องจับคู่ id เดิม ไม่บันทึกซ้ำ)
      JOURNAL = haJournal("done", 91);
      return freshLogPage();
    }).then(function () {
      delete JOURNAL.haLaunchedAt;   // สำเนาเซิร์ฟเวอร์ตอน GET ก่อน PUT ไม่มีคีย์ → ต้องมาจากเอกสารของหน้า (ผ่านการ merge ตอนลบ)
      clickAttr("data-dj-del", HA_ID);
      var confirmed = clickAttr("data-dj-del-confirm", HA_ID);
      return flush().then(function () {
        var tomb = entryIn(lastPut(), HA_ID);
        t("deleting a home-action entry sends a tombstone with the same id (and keeps haLaunchedAt)",
          confirmed && !!tomb && typeof tomb.deletedAt === "string" && lastPut().haLaunchedAt === "2026-10-29" && logIds().join() === "e_fix1",
          [confirmed, tomb, logIds()]);
      });
    });
  }).then(function () {
    // ตอนโหลด: ร่างในเครื่อง (ไม่มี haLaunchedAt) ถูก merge เข้าเอกสารที่โหลด → คีย์ของเซิร์ฟเวอร์ต้องไม่หาย
    //   GET รอบสอง (ก่อนส่งร่าง) ล้ม → หน้าเหลือเอกสารจากขั้น merge ตอนโหลดให้ตรวจได้ตรง ๆ
    JOURNAL = haJournal("done", 91);
    var gets = 0;
    win.fetch = function (url, init) {
      var u = String(url), method = String((init && init.method) || "GET").toUpperCase();
      if (/^\/api\/portfolio\?doc=journal(&|$)/.test(u) && method === "GET" && ++gets === 2) {
        fetchCalls.push({ url: u, method: method, body: undefined });
        return resp(500, { error: "fixture HTTP 500" });
      }
      return BASE_FETCH(url, init);
    };
    var p = freshLogPage();
    store.decision_journal_draft_v1 = JSON.stringify({ doc: { v: 1, updatedAt: "2026-10-25T05:00:00.000Z", entries: [freshJournal().entries[1]], trades: [] },
      savedAt: "2026-10-25T05:00:00.000Z" });
    return p.then(function () { return flush(); }).then(function () {
      restoreFetch();
      t("load merges a local draft without losing the server's haLaunchedAt", gets === 2 && S.doc.haLaunchedAt === "2026-10-29" &&
        logIds().indexOf("e_fix2") >= 0 && S.syncState === "draft", [gets, S.doc.haLaunchedAt, logIds(), S.syncState]);
    }, function (e) { restoreFetch(); throw e; });
  }).then(function () {
    restore();
    S.openEntries = {};
    JOURNAL = freshJournal();
    return freshLogPage();
  }, function (e) { restore(); JOURNAL = freshJournal(); throw e; });
});

// ============================================================
// dj-7 (2026-11-19) — ช่อง "ทำอะไร" ของ entry จากกล่อง Action = สิ่งที่ทำจริงตามคำตอบ (แสดงผลเท่านั้น)
//   action.kind ที่เก็บ = ฝั่งของกฎเสมอ (makeEntry) · หน้าคิดสิ่งที่ทำจริงจาก ha.response + ha.side:
//   ทำแล้ว → ฝั่งของกฎ · ไม่ทำ/ไม่ได้ตอบ + ซื้อ → ไม่ทำอะไร · + ขาย → ถือต่อ · ไม่รู้คำตอบ/ไม่รู้ฝั่ง → action.kind เดิม
//   ใช้ทุกที่ที่แสดง/กรอง "ทำอะไร" (แถว · หัวการ์ดทบทวน · ตัวกรอง · ค้นหา · บรรทัด "ผลของการ…" · ส่วนไม้จริง)
//   · ชิป "จากกล่อง Action · กฎ n · คำตอบ" คงเดิม · ค่าที่เก็บ (และที่ PUT กลับ) ไม่เปลี่ยน
// ============================================================
var HA_BUY_ID = "ha_NVDA_3_buy_2026-10-28";
// entry ฝั่งซื้อ (กฎ 3 · ย่อ) — opts เหมือน haEntryOf แต่มี amount (ฝั่งซื้อผู้ใช้กรอกเป็นบาท)
function haBuyOf(response) {
  var ev = { symbol: "NVDA", rule: 3, side: "buy", date: "2026-10-28", close: 90, kind: "dip", detail: {} };
  return HA.makeEntry(ev, { response: response, nowIso: "2026-10-28T03:00:00.000Z", respondedAt: response === "unanswered" ? null : "2026-10-28T03:00:00.000Z",
    execPrice: response === "done" ? 91 : null, positionValue: 50000, positionCurrency: "THB", amount: 20000, D: E });
}
// ขายตามกฎ 2 วันอื่น (id ต่างจาก HA_ID) — ให้มีทั้งตัวที่ทำแล้วและตัวที่ไม่ทำในเอกสารเดียว
function haSellOn(date, response, close) {
  var ev = { symbol: "NVDA", rule: 2, side: "sell", date: date, close: close, kind: "break", detail: {} };
  return HA.makeEntry(ev, { response: response, nowIso: date + "T03:00:00.000Z", respondedAt: response === "unanswered" ? null : date + "T03:00:00.000Z",
    execPrice: response === "done" ? close : null, positionValue: 50000, positionCurrency: "THB", amount: null, D: E });
}
// เอกสาร = e_fix1 (เขียนเอง · ขาย · ครบ +7 แล้ว) + entry จากกล่องที่ส่งมา
function journalWith(haEntries, manual) {
  var j = freshJournal();
  j.entries = [manual || j.entries[0]].concat(haEntries);
  return j;
}
// ป้าย "ทำอะไร" (.dj-act) ตัวแรกใน HTML ที่ส่งมา → { hue, text } | null
function actPill(h) {
  var m = /class="dj-act" data-hue="([^"]*)">([^<]*)</.exec(h || "");
  return m ? { hue: m[1], text: m[2] } : null;
}
function sortedIds() { return logIds().slice().sort(); }

section("home-action entries show what was actually done (dj-7)", function () {
  var S = P._state;
  var CASES = [
    { side: "sell", response: "done", text: "ขาย", hue: "violet", chip: "ทำแล้ว" },
    { side: "sell", response: "skipped", text: "ถือต่อ", hue: "slate", chip: "ไม่ทำ" },
    { side: "sell", response: "unanswered", text: "ถือต่อ", hue: "slate", chip: "ไม่ได้ตอบ" },
    { side: "buy", response: "done", text: "ซื้อ", hue: "blue", chip: "ทำแล้ว" },
    { side: "buy", response: "skipped", text: "ไม่ทำอะไร", hue: "amber", chip: "ไม่ทำ" },
    { side: "buy", response: "unanswered", text: "ไม่ทำอะไร", hue: "amber", chip: "ไม่ได้ตอบ" }
  ];
  var DONE_ID = "ha_NVDA_2_sell_2026-10-21";
  var seen = [];
  S.openEntries = {};
  doc.activeElement = null;
  t("fixture: haBuyOf builds a rule-3 buy entry whose stored action.kind is buy even when skipped",
    !!haBuyOf("skipped") && haBuyOf("skipped").id === HA_BUY_ID && haBuyOf("skipped").action.kind === "buy" &&
    haBuyOf("skipped").ha.side === "buy" && haBuyOf("skipped").ha.amount === 20000 && haEntryOf("skipped", null).action.kind === "sell");

  // 1) วาดทีละกรณี: เอกสาร = e_fix1 + entry จากกล่อง 1 ตัว
  var chain = Promise.resolve();
  CASES.forEach(function (c) {
    var id = c.side === "sell" ? HA_ID : HA_BUY_ID;
    chain = chain.then(function () {
      JOURNAL = journalWith([c.side === "sell" ? haEntryOf(c.response, c.response === "done" ? 91 : null) : haBuyOf(c.response)]);
      return freshLogPage();
    }).then(function () {
      var row = c.side === "sell" ? haRow() : rowOfEntry(id);
      var live = S.doc ? S.doc.entries.filter(function (x) { return x && x.id === id; })[0] : null;
      seen.push({
        c: c, pill: actPill(row), manual: actPill(rowOfEntry("e_fix1")),
        chipOk: row.indexOf(">จากกล่อง Action · กฎ " + (c.side === "sell" ? 2 : 3) + " · " + c.chip + "</span>") >= 0,
        stored: live ? live.action.kind : null
      });
    });
  });
  return chain.then(function () {
    function off(key) {
      return seen.filter(function (s) { return !s.pill || s.pill[key] !== s.c[key]; })
        .map(function (s) { return [s.c.side, s.c.response, s.pill]; });
    }
    t("row action pill follows the answer for all 6 cases", seen.length === 6 && off("text").length === 0, off("text"));
    t("data-hue of the pill follows the shown action (hold → slate · none → amber)", seen.length === 6 && off("hue").length === 0, off("hue"));
    t("…the source chip (จากกล่อง Action · กฎ n · คำตอบ) is unchanged in every case",
      seen.length === 6 && seen.every(function (s) { return s.chipOk; }), seen.map(function (s) { return s.chipOk; }));
    t("…the page's loaded doc keeps action.kind = the rule's side in every case",
      seen.length === 6 && seen.every(function (s) { return s.stored === s.c.side; }), seen.map(function (s) { return s.stored; }));

    // 2) ข้อมูลเก่า/เสีย: ไม่รู้ฝั่ง หรือไม่รู้คำตอบ → ใช้ action.kind ที่เก็บไว้ (ไม่เดาฝั่ง)
    //    + บันทึกที่เขียนเอง (ไม่มี source) แม้มีก้อน ha ติดมา → ไม่ถูกแปล
    var noSide = haEntryOf("skipped", null);
    delete noSide.ha.side;
    var oddSide = haBuyOf("skipped");
    oddSide.ha.side = "hold";
    var oddResp = haSellOn("2026-10-21", "skipped", 95);
    oddResp.ha.response = "maybe";
    var manual = freshJournal().entries[0];
    manual.ha = { response: "skipped", side: "sell" };
    JOURNAL = journalWith([noSide, oddSide, oddResp], manual);
    return freshLogPage();
  }).then(function () {
    var manualPills = seen.map(function (s) { return s.manual; }).concat([actPill(rowOfEntry("e_fix1"))]);
    t("manual entries are unchanged (e_fix1 still shows its stored action)",
      manualPills.length === 7 && manualPills.every(function (p) { return !!p && p.text === "ขาย" && p.hue === "violet"; }), manualPills);
    var p1 = actPill(haRow()), p2 = actPill(rowOfEntry(HA_BUY_ID)), p3 = actPill(rowOfEntry(DONE_ID));
    t("ha.side missing → falls back to the stored action.kind (Review Focus 1)",
      !!p1 && p1.text === "ขาย" && p1.hue === "violet" && !!p2 && p2.text === "ซื้อ" && p2.hue === "blue", [p1, p2]);
    t("…an unknown answer also falls back to the stored action.kind", !!p3 && p3.text === "ขาย" && p3.hue === "violet", p3);
    t("…no NaN/undefined in rows with odd home-action data", !LEAK.test(sec("djLog")), (LEAK.exec(sec("djLog")) || [])[0]);

    // 3) ตัวกรอง + คำค้น: e_fix1 (ขาย) · ขาย/ไม่ทำ (HA_ID) · ขาย/ทำแล้ว (DONE_ID) · ซื้อ/ไม่ทำ (HA_BUY_ID)
    JOURNAL = journalWith([haEntryOf("skipped", null), haSellOn("2026-10-21", "done", 95), haBuyOf("skipped")]);
    return freshLogPage();
  }).then(function () {
    var all = sortedIds();
    t("fixture: four rows before filtering", all.join() === [DONE_ID, HA_ID, HA_BUY_ID, "e_fix1"].sort().join(), all);
    changeAttr("data-dj-filter", "action", "hold");
    var hold = sortedIds();
    t("filter ทำอะไร = hold shows the skipped sell and hides the done sell", hold.join() === HA_ID, hold);
    changeAttr("data-dj-filter", "action", "sell");
    var sell = sortedIds();
    t("…filter sell = the manual sell + the done sell (not the skipped one)", sell.join() === [DONE_ID, "e_fix1"].sort().join(), sell);
    changeAttr("data-dj-filter", "action", "none");
    var none = sortedIds();
    changeAttr("data-dj-filter", "action", "buy");
    var buy = sortedIds();
    t("…filter none = the skipped buy · filter buy = nothing", none.join() === HA_BUY_ID && buy.length === 0, [none, buy]);
    changeAttr("data-dj-filter", "action", "");
    typeSearch("ถือต่อ");
    var q1 = sortedIds();
    t("search 'ถือต่อ' finds the skipped sell", q1.join() === HA_ID, q1);
    typeSearch("ขาย");
    var q2 = sortedIds();
    typeSearch("ไม่ทำอะไร");
    var q3 = sortedIds();
    t("…search 'ขาย' skips it · 'ไม่ทำอะไร' finds the skipped buy",
      q2.join() === [DONE_ID, "e_fix1"].sort().join() && q3.join() === HA_BUY_ID, [q2, q3]);
    typeSearch("");

    // 4) รายละเอียดที่กางแล้วของขายที่ไม่ทำ: ไม่มี "ผลของการขาย"
    S.openEntries[HA_ID] = true;
    return P._loadOutcomes();
  }).then(function () {
    P.render();
    var c = cardOf(HA_ID);
    t("expanded detail of a skipped sell has no 'ผลของการขาย' line",
      / open>/.test(detOf(HA_ID)) && /class="dj-out"/.test(c) && /ราคาตั้งต้น 90\.00/.test(c) && c.indexOf("ผลของการ") < 0, textOf(c));
    // makeEntry ไม่มี view → ownResult ออกก่อนถึงบรรทัดนี้อยู่แล้ว · ใส่ view ให้ (ข้อมูลสมมุติ) เพื่อพิสูจน์ว่าเงื่อนไขอ่านสิ่งที่ทำจริง
    //   ทำแล้ว 2026-09-01 (คุม: บรรทัดต้องขึ้น) · ไม่ทำ 2026-09-02 (บรรทัดต้องไม่ขึ้น) · ทั้งคู่ครบ +7 แล้ว → ขึ้นคิวทบทวนด้วย (หัวการ์ดทบทวน)
    var vDone = haSellOn("2026-09-01", "done", 100), vSkip = haSellOn("2026-09-02", "skipped", 100);
    vDone.view = { direction: "down", horizonDays: 7 };
    vSkip.view = { direction: "down", horizonDays: 7 };
    JOURNAL = journalWith([vDone, vSkip]);
    return freshLogPage();
  }).then(function () { return P._loadOutcomes(); }).then(function () {
    var V_DONE = "ha_NVDA_2_sell_2026-09-01", V_SKIP = "ha_NVDA_2_sell_2026-09-02";
    S.openEntries[V_DONE] = true;
    S.openEntries[V_SKIP] = true;
    P.render();
    var cd = cardOf(V_DONE), cs = cardOf(V_SKIP);
    var arDone = (S.outcomesById[V_DONE] || {}).actionResult, arSkip = (S.outcomesById[V_SKIP] || {}).actionResult;
    t("…with a view: the done sell shows 'ผลของการขาย', the skipped one does not (engine still judged both as a sell)",
      /good|bad|flat/.test(String(arDone)) && /good|bad|flat/.test(String(arSkip)) &&
      cd.indexOf("ผลของการขาย") >= 0 && cs.indexOf("ผลของการ") < 0, [arDone, arSkip, textOf(cs)]);
    var rd = actPill(reviewCard(V_DONE)), rs = actPill(reviewCard(V_SKIP));
    t("…the review card head shows what was done too (ขาย · ถือต่อ) and no 'ผลของการ' for the skipped one",
      !!rd && rd.text === "ขาย" && !!rs && rs.text === "ถือต่อ" && rs.hue === "slate" && reviewCard(V_SKIP).indexOf("ผลของการ") < 0, [rd, rs]);

    // 5) ส่วนไม้จริง (ไม้ที่ผูก · รายการเลือกบันทึก) + PUT ถัดไปจากหน้า: ข้อมูลที่เก็บไม่เปลี่ยน
    S.openEntries = {};
    JOURNAL = journalWith([haEntryOf("skipped", null), haBuyOf("skipped")]);
    JOURNAL.trades.push(mkTrade({ id: "t_ha1", createdAt: "2026-10-24T03:00:00.000Z", date: "2026-10-24", symbol: "NVDA", side: "buy",
      qty: 1, price: 100, currency: "USD", entryId: HA_BUY_ID }));
    return freshLogPage();
  }).then(function () {
    var tr = sec("djTrades");
    t("real-trades section labels a home-action entry by what was done (linked cell + entry picker)",
      tr.indexOf("<td>2026-10-28 · ไม่ทำอะไร</td>") >= 0 &&
      tr.indexOf('<option value="' + HA_ID + '">2026-10-28 · NVDA · ถือต่อ</option>') >= 0 &&
      tr.indexOf('<option value="' + HA_BUY_ID + '">2026-10-28 · NVDA · ไม่ทำอะไร</option>') >= 0, textOf(tr).slice(0, 600));
    var wantSell = JSON.stringify(haEntryOf("skipped", null)), wantBuy = JSON.stringify(haBuyOf("skipped"));
    var before = puts.length;
    clickAttr("data-dj-del", "e_fix1");
    var confirmed = clickAttr("data-dj-del-confirm", "e_fix1");
    return flush().then(function () {
      var b = lastPut(), hs = entryIn(b, HA_ID), hb = entryIn(b, HA_BUY_ID);
      t("a later PUT from the page sends the home-action entry with action.kind still 'sell'",
        confirmed && puts.length === before + 1 && !!hs && hs.action.kind === "sell" && hs.ha.response === "skipped" && hs.ha.side === "sell" &&
        !!hb && hb.action.kind === "buy", [confirmed, puts.length - before, hs && hs.action, hb && hb.action]);
      t("…both home-action entries go back byte-for-byte as stored", !!hs && JSON.stringify(hs) === wantSell && !!hb && JSON.stringify(hb) === wantBuy,
        [hs && JSON.stringify(hs), wantSell]);
    });
  }).then(function () {
    S.openEntries = {};
    JOURNAL = freshJournal();
    return freshLogPage();
  }, function (e) { S.openEntries = {}; JOURNAL = freshJournal(); throw e; });
});

// ============================================================
// dj-7 (2026-11-19) — การ์ด "ผลของการทำตามกฎ (จากกล่อง Action)" (section djHaOut ต่อจากสถิติในคอลัมน์ขวา)
//   ทุกช่อง = HomeActionEngine.summary(…, { allTime: true }) ตัวเดียวกับกล่องบนหน้าแรก × ช่วง 7 · 30 · 90
//   กับ state.outcomesById ชุดเดียวกับบันทึกทั้งหมด — หน้าแค่ปัดและใส่ป้าย (คาดหวังในเทสต์คิดด้วย HA.summary อีกตัว)
//   แถว: ทำแล้ว (followed) · ไม่ทำ / ไม่ได้ตอบ (ถ้าทำจะได้) (missed) · เงินแยกสกุล ไม่บวกข้ามสกุล · ล็อกอยู่ = XXX
// ============================================================
var HAO = {
  SELL_THB: "ha_PTT.BK_2_sell_2026-10-14",   // ขาย · ทำแล้ว · ฐาน 50,000 THB
  SELL_USD: "ha_NVDA_1_sell_2026-10-15",     // ขาย · ไม่ทำ · ฐาน 2,000 USD
  BUY_NOBASE: "ha_NVDA_1_buy_2026-10-16",    // ซื้อ · ทำแล้ว · ไม่มีฐานเงิน
  BUY_UNANS: "ha_NVDA_3_buy_2026-10-19",     // ซื้อ · ไม่ได้ตอบ · ฐาน 20,000 บาท
  DELETED: "ha_PTT.BK_2_sell_2026-10-07"     // ขาย · ทำแล้ว · ถูกลบแล้ว (ห้ามนับ)
};
var HAO_HZ = [7, 30, 90];
var HAO_GROUPS = ["followed", "missed"];
function haoEntry(o) {
  var ev = { symbol: o.symbol, rule: o.rule, side: o.side, date: o.date, close: 100, kind: o.kind, detail: {} };
  return HA.makeEntry(ev, { response: o.response, nowIso: o.date + "T03:00:00.000Z",
    respondedAt: o.response === "unanswered" ? null : o.date + "T03:00:00.000Z", execPrice: null,
    positionValue: o.positionValue == null ? null : o.positionValue, positionCurrency: o.currency || null,
    amount: o.amount == null ? null : o.amount, D: E });
}
// e_fix1 (เขียนเอง) + entry จากกล่อง 4 ตัว + entry จากกล่องที่ถูกลบ 1 ตัว
function haoJournal() {
  var del = haoEntry({ symbol: "PTT.BK", rule: 2, side: "sell", date: "2026-10-07", kind: "break", response: "done", positionValue: 50000, currency: "THB" });
  del.deletedAt = "2026-10-20T03:00:00.000Z";
  del.updatedAt = del.deletedAt;
  return journalWith([
    haoEntry({ symbol: "PTT.BK", rule: 2, side: "sell", date: "2026-10-14", kind: "break", response: "done", positionValue: 50000, currency: "THB" }),
    haoEntry({ symbol: "NVDA", rule: 1, side: "sell", date: "2026-10-15", kind: "cross-down", response: "skipped", positionValue: 2000, currency: "USD" }),
    haoEntry({ symbol: "NVDA", rule: 1, side: "buy", date: "2026-10-16", kind: "cross-up", response: "done" }),
    haoEntry({ symbol: "NVDA", rule: 3, side: "buy", date: "2026-10-19", kind: "dip", response: "unanswered", amount: 20000 }),
    del
  ]);
}
// ผลวัดที่รู้ค่า: pct = % ที่ราคาขยับจากราคาปิดวันสัญญาณ · null = ยังไม่ครบ (pending)
function haoOc(p7, p30, p90) {
  function hz(p) { return p === null ? { status: "pending", pct: null } : { status: "scored", pct: p }; }
  return { horizons: { "7": hz(p7), "30": hz(p30), "90": hz(p90) } };
}
function haoOutcomes() {
  var o = {};
  o[HAO.SELL_THB] = haoOc(-4, -10, -12);     // ขาย → ผลต่อพอร์ต +4 / +10 / +12 · +฿2,000 / +฿5,000 / +฿6,000
  o[HAO.SELL_USD] = haoOc(5, 2, null);       // ขาย → −5 / −2 / รอ · −$100.00 / −$40.00
  o[HAO.BUY_NOBASE] = haoOc(3, 6, null);     // ซื้อ → +3 / +6 / รอ · ไม่มีฐานเงิน
  o[HAO.BUY_UNANS] = haoOc(-1, null, null);  // ซื้อ → −1 / รอ / รอ · −฿200
  o[HAO.DELETED] = haoOc(-50, -50, -50);     // ถูกลบ — ถ้าถูกนับจะเห็นทันที (+50% · +฿25,000)
  return o;
}
function haoCard() { return sec("djHaOut"); }
// <td> ของกลุ่ม × ช่วง (data-dj-hao="followed:7") — ในช่องไม่มี <td> ซ้อน
function haoCellIn(h, group, days) {
  var i = h.indexOf('data-dj-hao="' + group + ":" + days + '"');
  if (i < 0) return "";
  var s = h.lastIndexOf("<td", i);
  return h.slice(s, h.indexOf("</td>", i) + 5);
}
function haoCell(group, days) { return haoCellIn(haoCard(), group, days); }
function haoPct(cell) { var m = /class="dj-hao-pct[^"]*">([^<]*)</.exec(cell); return m ? m[1] : null; }
function haoN(cell) { var m = /class="dj-hao-n">([^<]*)</.exec(cell); return m ? m[1] : null; }
function haoWait(cell) { return /<span class="dj-hao-wait">รอผล<\/span>/.test(cell) && haoPct(cell) === null; }
// เงินในช่อง → [{ ccy, amt, base }] ตามลำดับที่แสดง
function haoMoney(cell) {
  var re = /<span class="dj-hao-m"><span class="dj-hao-ccy">([A-Z]+)<\/span> <span class="dj-hao-amt[^"]*">([^<]*)<\/span>(?:<span class="dj-hao-base">([^<]*)<\/span>)?<\/span>/g;
  var out = [], m;
  while ((m = re.exec(cell)) !== null) out.push({ ccy: m[1], amt: m[2], base: m[3] || null });
  return out;
}
// fmtPct(n, 1) ของหน้า (เครื่องหมายลบ U+2212 · 0 ไม่มีเครื่องหมาย)
function pct1(n) {
  var r = Number(Math.abs(n).toFixed(1));
  return (r === 0 ? "" : (n > 0 ? "+" : "−")) + Math.abs(n).toFixed(1) + "%";
}
// ช่องตรงกับก้อน followed/missed ของ summary ไหม → [] = ตรง · อื่น ๆ = รายการที่ไม่ตรง
function haoMismatch(h, sums) {
  var bad = [];
  HAO_HZ.forEach(function (days, k) {
    HAO_GROUPS.forEach(function (g) {
      var acc = sums[k][g], cell = haoCellIn(h, g, days);
      var ok = acc.n > 0 ? (haoPct(cell) === pct1(acc.avgPct) && haoN(cell) === acc.n + " รายการ") : haoWait(cell);
      if (!ok) bad.push([g, days, acc.n, acc.avgPct, haoPct(cell), haoN(cell)]);
    });
  });
  return bad;
}
function haoSums(entries, ocs, extra) {
  return HAO_HZ.map(function (days) {
    var o = { nowBangkok: "2026-10-25T12:00", horizonDays: days, D: E };
    if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    return HA.summary(entries, ocs, o);
  });
}
function plain(s) { return textOf(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"); }
// บล็อก @media ทั้งก้อน (นับวงเล็บปีกกา)
function mediaBlock(css, head) {
  var i = css.indexOf(head);
  if (i < 0) return "";
  var j = css.indexOf("{", i), depth = 0, k;
  for (k = j; k < css.length; k++) {
    if (css[k] === "{") depth++;
    else if (css[k] === "}" && --depth === 0) break;
  }
  return css.slice(i, k + 1);
}

section("home-action outcome card (dj-7)", function () {
  var S = P._state;
  S.openEntries = {};
  doc.activeElement = null;
  JOURNAL = haoJournal();
  var ids = JOURNAL.entries.map(function (x) { return x && x.id; });
  t("fixture: e_fix1 + 4 home-action entries + 1 deleted home-action entry (makeEntry built them all)",
    ids.join() === ["e_fix1", HAO.SELL_THB, HAO.SELL_USD, HAO.BUY_NOBASE, HAO.BUY_UNANS, HAO.DELETED].join() &&
    JOURNAL.entries[2].ha.positionCurrency === "USD" && JOURNAL.entries[3].ha.amount === null && JOURNAL.entries[4].ha.amount === 20000 &&
    typeof JOURNAL.entries[5].deletedAt === "string", ids);
  t("…the page loaded window.HomeActionEngine (the Home box's engine) from decision-journal.html",
    !!win.HomeActionEngine && typeof win.HomeActionEngine.summary === "function");
  return freshLogPage().then(function () {
    var oc = haoOutcomes();
    Object.keys(oc).forEach(function (k) { S.outcomesById[k] = oc[k]; });
    P.render();
    var card = haoCard();
    var all = haoSums(S.doc.entries, S.outcomesById, { allTime: true });

    // 1) โครงการ์ด: หัว · บรรทัดรอง · 2 แถว × 3 คอลัมน์ · อยู่ในคอลัมน์ขวาต่อจากสถิติ
    var h = html();
    var heads = [], re = /<th scope="col" class="dj-num">([^<]*)<\/th>/g, m;
    while ((m = re.exec(card)) !== null) heads.push(m[1]);
    var rows = [], re2 = /<th scope="row">([^<]*)<\/th>/g;
    while ((m = re2.exec(card)) !== null) rows.push(m[1]);
    t("card renders with 2 rows × 3 columns and the fixed labels",
      card.length > 0 && /<h2 id="djHaOutH">ผลของการทำตามกฎ \(จากกล่อง Action\)<\/h2>/.test(card) &&
      textOf(card).indexOf("ทุกสัญญาณที่บันทึกไว้ · ผลต่อพอร์ตเฉลี่ยนับจากราคาปิดวันสัญญาณ") >= 0 &&
      rows.join("|") === "ทำแล้ว|ไม่ทำ / ไม่ได้ตอบ (ถ้าทำจะได้)" && heads.join("|") === "1 สัปดาห์|1 เดือน|3 เดือน" &&
      (card.match(/data-dj-hao="/g) || []).length === 6 &&
      h.indexOf('<div class="dj-col dj-col-log">') < h.indexOf('id="djStats"') && h.indexOf('id="djStats"') < h.indexOf('id="djHaOut"') &&
      h.indexOf('id="djHaOut"') < h.indexOf('id="djTrades"'), [rows, heads, textOf(card).slice(0, 200)]);

    // 2) ทุกช่อง = summary(allTime) ของช่วงนั้น · ค่าคิดมือ (คุมว่า fixture ได้ตัวเลขที่คิดไว้จริง)
    t("each cell equals HomeActionEngine.summary(allTime) for that horizon (avg % and n)",
      all.every(function (s) { return s.allTime === true; }) && haoMismatch(card, all).length === 0, haoMismatch(card, all));
    var hand = [["followed", 7, "+3.5%", "2 รายการ"], ["followed", 30, "+8.0%", "2 รายการ"], ["followed", 90, "+12.0%", "1 รายการ"],
      ["missed", 7, "−3.0%", "2 รายการ"], ["missed", 30, "−2.0%", "1 รายการ"]];
    var handOff = hand.filter(function (x) { var c = haoCell(x[0], x[1]); return haoPct(c) !== x[2] || haoN(c) !== x[3]; });
    t("…hand-computed: ทำแล้ว +3.5% (2) · +8.0% (2) · +12.0% (1) · ไม่ทำ −3.0% (2) · −2.0% (1) · positive green, negative red",
      handOff.length === 0 && /class="dj-hao-pct dj-up">\+3\.5%/.test(haoCell("followed", 7)) && /class="dj-hao-pct dj-down">−3\.0%/.test(haoCell("missed", 7)), handOff);

    // 3) ช่วง 7/30 ของการ์ด = สรุปของกล่องบนหน้าแรก (กรอบ 90 วัน) เมื่อทุกรายการอยู่ใน 90 วัน
    var home = [7, 30].map(function (d) { return HA.summary(S.doc.entries, S.outcomesById, { nowBangkok: "2026-10-25T12:00", horizonDays: d, D: E }); });
    var homeOff = [];
    [7, 30].forEach(function (d, k) {
      HAO_GROUPS.forEach(function (g) {
        var acc = home[k][g], c = haoCell(g, d);
        if (!(acc.n > 0 && haoPct(c) === pct1(acc.avgPct) && haoN(c) === acc.n + " รายการ")) homeOff.push([g, d, acc.n, haoPct(c)]);
      });
    });
    t("7 and 30 equal the Home box's windowed summary when every entry is within 90 days",
      home[0].since === "2026-07-27" && home[0].counts.total === all[0].counts.total && home[1].counts.total === 4 &&
      !("allTime" in home[0]) && homeOff.length === 0, [home[0].since, home[0].counts, homeOff]);

    // 4) ช่องที่ยังไม่มีผลที่ครบ = รอผล · ท้ายการ์ดบอกจำนวนที่รอที่ 3 เดือน
    //    final fix wave: นับเฉพาะแถวที่ช่วง 90 วัน status "pending" จริง — no-data (ยังไม่มีผล/ดึงราคาไม่ได้) ไม่ใช่ "ยังไม่ครบ"
    //    (counts.pending ของ summary นับรวม no-data ด้วย จึงใช้ตรง ๆ ไม่ได้)
    var foot = plain(card);
    t("a horizon with no scored rows shows 'รอผล' · footer counts pending at 3 months",
      haoWait(haoCell("missed", 90)) && all[2].missed.n === 0 && all[2].counts.pending === 3 &&
      foot.indexOf("รอผล 3 รายการ (ยังไม่ครบ 3 เดือน)") >= 0 &&
      foot.indexOf('ขาย = ราคาลงคือได้ · แถว "ไม่ทำ" อ่านว่าถ้าทำตามกฎจะได้เท่านี้') >= 0, [haoCell("missed", 90), foot.slice(-220)]);
    var keepUnans = S.outcomesById[HAO.BUY_UNANS], keepNobase = S.outcomesById[HAO.BUY_NOBASE];
    S.outcomesById[HAO.BUY_UNANS] = { horizons: { "7": keepUnans.horizons["7"], "30": keepUnans.horizons["30"], "90": { status: "no-data", pct: null } } };
    P.render();
    var footNoData = plain(haoCard());
    var pendNoData = haoSums(S.doc.entries, S.outcomesById, { allTime: true })[2].counts.pending;
    delete S.outcomesById[HAO.BUY_NOBASE];
    P.render();
    var footNoOc = plain(haoCard());
    S.outcomesById[HAO.BUY_UNANS] = keepUnans;
    S.outcomesById[HAO.BUY_NOBASE] = keepNobase;
    P.render();
    t("…the 3-month footer counts only rows whose 90-day status is 'pending' — a no-data row or a row with no outcome yet is not counted",
      pendNoData === 3 && footNoData.indexOf("รอผล 2 รายการ (ยังไม่ครบ 3 เดือน)") >= 0 && footNoData.indexOf("รอผล 3 รายการ") < 0 &&
      footNoOc.indexOf("รอผล 1 รายการ (ยังไม่ครบ 3 เดือน)") >= 0 && plain(haoCard()).indexOf("รอผล 3 รายการ (ยังไม่ครบ 3 เดือน)") >= 0,
      [pendNoData, footNoData.slice(-160), footNoOc.slice(-160)]);

    // 5) entry จากกล่องที่ถูกลบไม่นับ (Review Focus 2) — ถ้านับ ทำแล้ว 7 วันจะเป็น 3 รายการ เฉลี่ย +19.0%
    var undeleted = S.doc.entries.map(function (x) { return x.id === HAO.DELETED ? Object.assign({}, x, { deletedAt: null }) : x; });
    var withDel = haoSums(undeleted, S.outcomesById, { allTime: true });
    t("deleted home-action entry is not counted (Review Focus 2)",
      S.doc.entries.some(function (x) { return x.id === HAO.DELETED && typeof x.deletedAt === "string"; }) && withDel[0].followed.n === 3 &&
      haoN(haoCell("followed", 7)) === "2 รายการ" && haoPct(haoCell("followed", 7)) === "+3.5%" && all[0].counts.total === 4 &&
      haoMoney(card).every(function (x) { return x.amt.indexOf("25,000") < 0 && x.amt.indexOf("27,000") < 0; }) &&
      logIds().indexOf(HAO.DELETED) < 0, [haoCell("followed", 7), withDel[0].followed]);

    // 6) เงินรวมมาจากบางแถว → บอก "จาก k รายการที่มีฐานเงิน" (ซื้อทำแล้วไม่มีฐาน → ทำแล้ว THB มาจาก 1 ใน 2)
    var f7 = haoMoney(haoCell("followed", 7)), f90 = haoMoney(haoCell("followed", 90)), m30 = haoMoney(haoCell("missed", 30));
    t("partial money base says 'จาก k รายการที่มีฐานเงิน'",
      all[0].followed.moneyN.THB === 1 && all[0].followed.n === 2 &&
      f7.length === 1 && f7[0].ccy === "THB" && f7[0].amt === "+฿2,000" && f7[0].base === "จาก 1 รายการที่มีฐานเงิน" &&
      f90.length === 1 && f90[0].amt === "+฿6,000" && f90[0].base === null &&
      m30.length === 1 && m30[0].ccy === "USD" && m30[0].amt === "−$40.00" && m30[0].base === null, [f7, f90, m30]);

    // 7) USD แยกจาก THB ในช่องเดียวกัน (ไม่ทำ 7 วัน: −฿200 + −$100.00 — ห้ามรวมเป็น 300)
    var m7 = haoMoney(haoCell("missed", 7));
    t("USD money is shown separately from THB (never added together)",
      m7.length === 2 && m7[0].ccy === "THB" && m7[0].amt === "−฿200" && m7[0].base === "จาก 1 รายการที่มีฐานเงิน" &&
      m7[1].ccy === "USD" && m7[1].amt === "−$100.00" && m7[1].base === "จาก 1 รายการที่มีฐานเงิน" &&
      haoCell("missed", 7).indexOf("300") < 0 && HAO_HZ.every(function (d) { return haoCell("followed", d).indexOf("$") < 0; }), m7);
    t("…money cells colour by sign (gain green · loss red) and no NaN/undefined/advisory words in the card",
      /class="dj-hao-amt dj-up">\+฿2,000/.test(haoCell("followed", 7)) && /class="dj-hao-amt dj-down">−\$100\.00/.test(haoCell("missed", 7)) &&
      !LEAK.test(card) && !ADVISORY_TH.test(card) && !ADVISORY_EN.test(card), (LEAK.exec(card) || [])[0]);
    // ดึงราคาไม่สำเร็จ: ผลจากรอบก่อนยังอยู่ = ใช้ผลเดิม (ยังนับ) · ไม่มีผลเลย = ยังไม่นับ — ท้ายการ์ดต้องบอกตามจริง
    S.priceErrBySymbol["PTT.BK"] = "HTTP 500";
    P.render();
    var errOld = plain(haoCard()), f7old = haoCell("followed", 7);
    var keepOc = S.outcomesById[HAO.SELL_THB];
    delete S.outcomesById[HAO.SELL_THB];
    P.render();
    var errNew = plain(haoCard()), f7new = haoCell("followed", 7);
    S.outcomesById[HAO.SELL_THB] = keepOc;
    delete S.priceErrBySymbol["PTT.BK"];
    P.render();
    t("…price fetch failure: kept outcomes still count ('ใช้ผลจากราคาที่ดึงได้ก่อนหน้า') · no outcome yet → 'ยังไม่นับในตาราง'",
      errOld.indexOf("ดึงราคาใหม่ไม่สำเร็จ: PTT.BK — ใช้ผลจากราคาที่ดึงได้ก่อนหน้า") >= 0 && errOld.indexOf("ยังไม่นับ") < 0 && haoPct(f7old) === "+3.5%" &&
      errNew.indexOf("ดึงราคาไม่สำเร็จ: PTT.BK — รายการของสัญลักษณ์นี้ที่ยังไม่มีผลยังไม่นับในตาราง") >= 0 &&
      haoPct(f7new) === "+3.0%" && haoN(f7new) === "1 รายการ" && plain(haoCard()).indexOf("ดึงราคา") < 0,
      [errOld.slice(-200), errNew.slice(-200), haoPct(f7new)]);

    // 8) ล็อก Privacy: เงินทุกสกุลเป็น XXX · เงินไม่ลงสี · ไม่มีเงินใน title/aria-label (Review Focus 4)
    //    % ไม่ใช่เงินและมีเครื่องหมายในข้อความอยู่แล้ว → ลงสีตามเครื่องหมายเหมือนตารางสถิติ ไม่ว่าล็อกหรือไม่ (fix round 1)
    function pctClsAll(h) {
      var out = {};
      HAO_HZ.forEach(function (d) {
        HAO_GROUPS.forEach(function (g) { var m = /class="(dj-hao-pct[^"]*)"/.exec(haoCellIn(h, g, d)); out[g + ":" + d] = m ? m[1] : null; });
      });
      return out;
    }
    var ul = haoCard();
    privacyLocked = true;
    P.render();
    var lk = haoCard();
    var lkMoney = HAO_HZ.map(function (d) { return haoMoney(haoCellIn(lk, "followed", d)).concat(haoMoney(haoCellIn(lk, "missed", d))); })
      .reduce(function (a, b) { return a.concat(b); }, []);
    privacyLocked = false;
    P.render();
    t("locked privacy: no ฿/USD amounts in the card ('XXX' instead) and no money in title/aria-label (Review Focus 4)",
      lkMoney.length === 6 && lkMoney.every(function (x) { return x.amt === "XXX"; }) &&
      lkMoney.some(function (x) { return x.ccy === "USD"; }) && lkMoney.some(function (x) { return x.ccy === "THB"; }) &&
      lk.indexOf("฿") < 0 && !/\$\s?[\d,]/.test(lk) && !/(USD|THB)\s?[−+-]?[\d,]/.test(textOf(lk)) &&
      !/2,000|5,000|6,000|100\.00|40\.00|฿200/.test(lk) && !/class="dj-hao-amt[^"]*dj-(up|down)/.test(lk) &&
      !/(title|aria-label)="[^"]*([฿$\d]|XXX|USD|THB)/.test(lk) && haoPct(haoCellIn(lk, "followed", 7)) === "+3.5%", lkMoney);
    var pcUl = pctClsAll(ul), pcLk = pctClsAll(lk);
    t("…locked privacy keeps the % sign colour (same classes as unlocked: + green · − red) — only money loses its colour",
      JSON.stringify(pcLk) === JSON.stringify(pcUl) &&
      pcLk["followed:7"] === "dj-hao-pct dj-up" && pcLk["followed:30"] === "dj-hao-pct dj-up" && pcLk["followed:90"] === "dj-hao-pct dj-up" &&
      pcLk["missed:7"] === "dj-hao-pct dj-down" && pcLk["missed:30"] === "dj-hao-pct dj-down" && pcLk["missed:90"] === null &&
      /class="dj-hao-amt dj-up">\+฿2,000/.test(ul) && /class="dj-hao-amt">XXX</.test(lk), [pcUl, pcLk]);

    // 9) ราคายังไม่มา → บอกว่ากำลังดึง · ทุกช่องรอผล · ไม่มี NaN/undefined (Review Focus 3)
    S.outcomesById = {};
    S.outcomesLoading = true;
    P.render();
    var ld = haoCard();
    S.outcomesLoading = false;
    // final fix wave: ระหว่างดึงราคา ยังไม่รู้ว่ารายการไหนยังไม่ครบ → ไม่แสดงบรรทัด "รอผล m รายการ (ยังไม่ครบ …)"
    var loadingOk = textOf(ld).indexOf("กำลังดึงราคา… ตัวเลขอาจยังไม่ครบ") >= 0 && (ld.match(/<span class="dj-hao-wait">รอผล<\/span>/g) || []).length === 6 &&
      !LEAK.test(ld) && !/รอผล \d+ รายการ \(ยังไม่ครบ/.test(plain(ld));
    // …แล้วราคามาถึงระหว่างที่ผู้ใช้พิมพ์ในฟอร์ม → หน้าวาดเฉพาะบางส่วน (renderAroundForm) — การ์ดต้องวาดใหม่ด้วย ไม่ค้างที่ "รอผล"
    var MARK = "<!--hao-typing-->";
    doc.activeElement = doc.getElementById("djEvent");
    els.djRoot.innerHTML = html() + MARK;
    doc.getElementById("djHaOut").innerHTML = "<!--hao-stale-->";
    return P._loadOutcomes().then(function () {
      var inner = els.djHaOut.innerHTML;
      var after = haoSums(S.doc.entries, S.outcomesById, { allTime: true });
      var scored = after.reduce(function (n, s) { return n + s.followed.n + s.missed.n; }, 0);
      var partial = html().indexOf(MARK) >= 0;
      doc.activeElement = null;
      t("outcomes loading → 'กำลังดึงราคา…' and no NaN/undefined; card redraws when outcomes arrive (Review Focus 3)",
        loadingOk && partial && inner.indexOf("hao-stale") < 0 && !/<section/.test(inner) && /<h2 id="djHaOutH">/.test(inner) &&
        scored > 0 && haoMismatch(inner, after).length === 0 && inner.indexOf("กำลังดึงราคา") < 0 && !LEAK.test(inner),
        [loadingOk, partial, scored, haoMismatch(inner, after), textOf(inner).slice(0, 160)]);
      // ทางวาดบางส่วนอีกสามทาง (พิมพ์บทเรียน · ค้นหา · ฟอร์มไม้จริง) วาดการ์ดด้วยเหมือนสถิติ
      var paths = [["djLesson-e_fix1", "review"], ["djSearch", "search"], ["djTQty", "trade form"]];
      var missed = [];
      paths.forEach(function (p) {
        doc.activeElement = doc.getElementById(p[0]);
        els.djRoot.innerHTML = html() + MARK;
        doc.getElementById("djHaOut").innerHTML = "<!--hao-stale-->";
        doc.getElementById("djStats").innerHTML = "<!--stats-stale-->";
        P.render();
        var hi = els.djHaOut.innerHTML;
        if (html().indexOf(MARK) < 0 || hi.indexOf("hao-stale") >= 0 || haoMismatch(hi, after).length !== 0 ||
          els.djStats.innerHTML.indexOf("stats-stale") >= 0) missed.push(p[1]);
        doc.activeElement = null;
      });
      t("…every partial re-render path that redraws djStats redraws djHaOut too (review lesson · search · trade form)", missed.length === 0, missed);
      P.render();

      // 10) ไม่มี entry จากกล่องเลย → ประโยคว่าง (สถิติยังวาดตามเดิม)
      JOURNAL = freshJournal();
      return freshLogPage();
    }).then(null, function (e) { doc.activeElement = null; throw e; });
  }).then(function () {
    var card = haoCard();
    t("no home-action entries → the empty-state sentence",
      plain(card).indexOf('ยังไม่มีรายการจากกล่อง Action — ตอบในกล่อง "ต้องทำอะไรวันนี้" บนหน้าแรกแล้วผลจะสรุปที่นี่') >= 0 &&
      !/data-dj-hao=/.test(card) && /<h2 id="djHaOutH">/.test(card) && /data-dj-stat="comp:against"/.test(sec("djStats")), textOf(card));
    // โหลดเอกสารไม่ได้ (ยังไม่รู้ว่ามีอะไร) → ข้อความแบบเดียวกับสถิติ
    S.doc = null;
    failGet = "reject";
    return P.load(true);
  }).then(function () {
    failGet = null;
    var want = "ยังโหลดบันทึกจากเซิร์ฟเวอร์ไม่ได้ — ดูสถานะที่ด้านบนของหน้า";
    t("…load failure → the same placeholder as สถิติ, no table", textOf(haoCard()).indexOf(want) >= 0 && textOf(sec("djStats")).indexOf(want) >= 0 &&
      !/data-dj-hao=/.test(haoCard()), textOf(haoCard()));

    // 10b) final fix wave: กลุ่มที่ไม่มีรายการเลย (ไม่เคยตอบ "ทำแล้ว") → "—" ไม่ใช่ "รอผล" (ไม่มีผลอะไรจะมา)
    //      · กลุ่มที่มีรายการแต่ยังไม่มีที่ครบ → "รอผล" ตามเดิม · จำนวนรายการของกลุ่ม = counts ของ summary เดียวกัน
    JOURNAL = journalWith([
      haoEntry({ symbol: "NVDA", rule: 1, side: "sell", date: "2026-10-15", kind: "cross-down", response: "skipped", positionValue: 2000, currency: "USD" }),
      haoEntry({ symbol: "NVDA", rule: 3, side: "buy", date: "2026-10-19", kind: "dip", response: "unanswered", amount: 20000 })
    ]);
    return freshLogPage();
  }).then(function () {
    var oc = haoOutcomes();
    Object.keys(oc).forEach(function (k) { S.outcomesById[k] = oc[k]; });
    P.render();
    var s = haoSums(S.doc.entries, S.outcomesById, { allTime: true });
    function none(c) { return /<span class="dj-hao-none">—<\/span>/.test(c) && haoPct(c) === null && c.indexOf("รอผล") < 0; }
    t("a group with no entries at all shows '—' (not 'รอผล') · a group with entries but none due yet keeps 'รอผล'",
      s[0].counts.done === 0 && s[0].counts.skipped + s[0].counts.unanswered === 2 &&
      HAO_HZ.every(function (d) { return none(haoCell("followed", d)); }) &&
      haoPct(haoCell("missed", 7)) === "−3.0%" && haoPct(haoCell("missed", 30)) === "−2.0%" && haoWait(haoCell("missed", 90)) &&
      !LEAK.test(haoCard()), HAO_HZ.map(function (d) { return [haoCell("followed", d), haoCell("missed", d)]; }));

    // 11) ไม่มีเอนจินของกล่อง → บอกตรง ๆ ในการ์ด · ส่วนอื่นของหน้ายังวาดครบ
    JOURNAL = haoJournal();
    return freshLogPage();
  }).then(function () {
    var savedHA = win.HomeActionEngine, thrown = null;
    win.HomeActionEngine = undefined;
    try { P.render(); } catch (e) { thrown = e; }
    var card = haoCard();
    var rest = countOf(/<section id="dj/g) === 8 && logCount() === 5 && /data-dj-stat="comp:against"/.test(sec("djStats")) &&
      /id="djSymbol"/.test(sec("djNew")) && /id="djTrades"/.test(html()) && !LEAK.test(html());
    win.HomeActionEngine = savedHA;
    P.render();
    t("HomeActionEngine missing → 'โหลดตัวคำนวณสรุปไม่สำเร็จ' and the rest of the page still renders",
      !thrown && /โหลดตัวคำนวณสรุปไม่สำเร็จ/.test(card) && !/data-dj-hao=/.test(card) && rest && /data-dj-hao="followed:7"/.test(haoCard()),
      [thrown && String(thrown), textOf(card), rest]);

    // 12) CSS: คลาส dj-hao ที่การ์ดใช้มีกฎ · สีผ่าน var() เท่านั้น · จอ ≤600px ตารางเลื่อนในกล่องตัวเอง/ตัดบรรทัด
    //     (ใส่ผลวัดที่รู้ค่าก่อน ให้การ์ดมีครบทุกแบบ: % · จำนวน · เงินสองสกุล · ฐานบางแถว · รอผล · ท้ายการ์ด)
    var oc = haoOutcomes();
    Object.keys(oc).forEach(function (k) { S.outcomesById[k] = oc[k]; });
    P.render();
    var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    var used = {};
    (haoCard().match(/dj-hao-[a-z-]+/g) || []).forEach(function (c) { used[c] = 1; });
    var noRule = Object.keys(used).filter(function (c) { return !new RegExp("\\." + c + "(?![\\w-])").test(css); });
    var bodies = [];
    css.replace(/([^{}]+)\{([^{}]*)\}/g, function (all, sel, body) { if (/\.dj-hao-/.test(sel)) bodies.push(body); return all; });
    var colourDecls = [];
    bodies.forEach(function (b) {
      b.split(";").forEach(function (d) { if (/^\s*(color|background(-color)?|border(-[a-z]+)*|box-shadow|outline)\s*:/.test(d)) colourDecls.push(d.trim()); });
    });
    var badColour = colourDecls.filter(function (d) { return /#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|oklch|oklab|lab|lch)\(/.test(d) || (/^(color|background)/.test(d) && !/var\(--(dj|mc)-/.test(d)); });
    var mob = mediaBlock(css, "@media (max-width: 600px)");
    t("CSS: dj-hao classes exist, colours only via var(), card scrolls or stacks at ≤600px",
      Object.keys(used).length >= 6 && noRule.length === 0 && bodies.length >= 6 && colourDecls.length >= 3 && badColour.length === 0 &&
      /<div class="dj-table-wrap"><table class="dj-table dj-hao-table">/.test(haoCard()) &&
      /\.dj-hao-table th,\s*\.dj-hao-table td\s*\{[^}]*white-space:\s*normal/.test(css) && /\.dj-hao-[\w-]+[^{]*\{/.test(mob) &&
      /decision-journal\.css\?v=20261122-dj-8/.test(DJ_HTML), [Object.keys(used), noRule, badColour, mob.length]);
    t("…decision-journal-page.js bumped (dj-10) and still ES5", /decision-journal-page\.js\?v=20261217-dj-10/.test(DJ_HTML) && es5ok("decision-journal-page.js"));
    JOURNAL = freshJournal();
    return freshLogPage();
  }).then(null, function (e) { privacyLocked = false; failGet = null; doc.activeElement = null; JOURNAL = freshJournal(); throw e; });
});

// ============================================================
// dj-7 items (Addendum A · 2026-11-19) — รายการรายตัวใต้ตารางสรุปในการ์ด djHaOut
//   แถวเดียวกับที่ summary(allTime) นับ (ใหม่→เก่า · ไม่รวมที่ถูกลบ) · บรรทัด 1 = กล่องบอกอะไร · บรรทัด 2 = คุณทำอะไรจริง
//   · ตารางเล็ก 3 ช่วง = ผลต่อพอร์ต % จาก HA.impactPct ตัวเดียวกับ summary (ค่าเฉลี่ยของรายการ = ช่องในตารางสรุป)
//   · ประโยคสรุปจากช่วงยาวสุดที่มีผล (เกณฑ์ทรงตัว ±FLAT_BAND_PCT ของ Journal) · 10 รายการแรก + ปุ่มดูทั้งหมด/ย่อ
// ============================================================
function haoItemIds(h) {
  var re = /data-dj-hao-item="([^"]*)"/g, m, out = [];
  while ((m = re.exec(h)) !== null) out.push(m[1]);
  return out;
}
// <li> ของรายการเดียว (ในรายการไม่มี <li> ซ้อน)
function haoItemIn(h, id) {
  var i = h.indexOf('data-dj-hao-item="' + id + '"');
  if (i < 0) return "";
  var s = h.lastIndexOf("<li", i);
  return h.slice(s, h.indexOf("</li>", i) + 5);
}
function haoICellIn(h, id, days) {
  var i = h.indexOf('data-dj-hao-icell="' + id + ":" + days + '"');
  if (i < 0) return "";
  var s = h.lastIndexOf("<td", i);
  return h.slice(s, h.indexOf("</td>", i) + 5);
}
// ข้อความ 3 ช่องของรายการ (1 สัปดาห์ · 1 เดือน · 3 เดือน) · ไม่มีช่อง = null
function haoICellTexts(h, id) {
  return HAO_HZ.map(function (d) { var c = haoICellIn(h, id, d); return c ? plain(c).trim() : null; });
}
function haoIPctCls(cell) { var m = /class="(dj-hao-ipct[^"]*)"/.exec(cell); return m ? m[1] : null; }
function haoLineIn(item, cls) {
  var m = new RegExp('<p class="' + cls + '">([\\s\\S]*?)</p>').exec(item);
  return m ? plain(m[1]).trim() : null;
}
function haoVerdictIn(item) {
  var m = /<p class="dj-hao-verdict" data-tone="([a-z]+)">([\s\S]*?)<\/p>/.exec(item);
  return m ? { tone: m[1], text: plain(m[2]).trim() } : null;
}
function haoILabelIn(item) { var m = /<th scope="row" class="dj-hao-ilabel">([^<]*)<\/th>/.exec(item); return m ? m[1] : null; }
// เงินในประโยคสรุปของทุกรายการ ตามลำดับที่แสดง → ["−฿200", …]
function haoIAmts(h) {
  var re = /<span class="dj-hao-iamt[^"]*">([^<]*)<\/span>/g, m, out = [];
  while ((m = re.exec(h)) !== null) out.push(m[1]);
  return out;
}
function haoMoreIn(h) {
  var m = /<button type="button" class="dj-btn dj-hao-more gc-btn gc-btn-ghost" data-dj-hao-more="1"[^>]*>([^<]*)<\/button>/.exec(h);
  return m ? m[1] : null;
}

section("home-action items in the outcome card (dj-7 items)", function () {
  var S = P._state;
  var ORDER = [HAO.BUY_UNANS, HAO.BUY_NOBASE, HAO.SELL_USD, HAO.SELL_THB];
  var GROUP = { done: "followed", skipped: "missed", unanswered: "missed" };
  S.openEntries = {};
  doc.activeElement = null;
  S.haoShowAll = false;
  JOURNAL = haoJournal();
  function entryOf(id) { return (S.doc ? S.doc.entries : []).filter(function (x) { return x && x.id === id; })[0] || null; }
  function setOcs(o) { S.outcomesById = {}; Object.keys(o).forEach(function (k) { S.outcomesById[k] = o[k]; }); }
  function verdictOf(id) { return haoVerdictIn(haoItemIn(haoCard(), id)); }
  function cleanup() { privacyLocked = false; doc.activeElement = null; S.haoShowAll = false; S.outcomesLoading = false; JOURNAL = freshJournal(); }
  var many = [];
  return freshLogPage().then(function () {
    setOcs(haoOutcomes());
    P.render();
    var card = haoCard();
    var ids = haoItemIds(card);
    var rowIds = haoSums(S.doc.entries, S.outcomesById, { allTime: true })[0].rows.map(function (r) { return r.id; });

    // 1) ชุดรายการ = rows ของ summary(allTime) · ใหม่→เก่า · ไม่มีตัวที่ถูกลบ · อยู่ใต้ตารางสรุป
    t("items: 4 live entries newest first, deleted one absent",
      ids.join() === ORDER.join() && rowIds.join() === ORDER.join() && card.indexOf(HAO.DELETED) < 0 &&
      /<h3 class="dj-hao-ititle">รายตัว \(ใหม่สุดก่อน\)<\/h3>/.test(card) && /<ol class="dj-hao-items">/.test(card) &&
      card.indexOf('<ol class="dj-hao-items">') > card.indexOf('<table class="dj-table dj-hao-table">') &&
      ORDER.every(function (id) { return card.indexOf('<li class="dj-hao-item" data-dj-hao-item="' + id + '">') >= 0; }) &&
      haoMoreIn(card) === null && !/data-dj-hao-more/.test(card), [ids, rowIds]);

    // 2) บรรทัด 1 (กล่องบอกอะไร) + บรรทัด 2 (คุณทำอะไรจริง — actionKindOf)
    var LINES = {};
    LINES[HAO.BUY_UNANS] = ["2026-10-19 · NVDA · กฎ 3 ย่อ ≥20% · ระบบบอก: ซื้อ (ย่อถึง 20% จาก high 1 ปี)", "คุณ: ไม่ได้ตอบ (ไม่ทำอะไร)"];
    LINES[HAO.BUY_NOBASE] = ["2026-10-16 · NVDA · กฎ 1 EMA12/26 · ระบบบอก: ซื้อ (EMA12 ตัดขึ้น EMA26)", "คุณ: ทำแล้ว (ซื้อ)"];
    LINES[HAO.SELL_USD] = ["2026-10-15 · NVDA · กฎ 1 EMA12/26 · ระบบบอก: ขาย (EMA12 ตัดลง EMA26)", "คุณ: ไม่ทำ (ถือต่อ)"];
    LINES[HAO.SELL_THB] = ["2026-10-14 · PTT.BK · กฎ 2 SMA200 · ระบบบอก: ขาย (หลุด SMA200 ยืนยัน)", "คุณ: ทำแล้ว (ขาย)"];
    var lineOff = ORDER.map(function (id) {
      var it = haoItemIn(card, id);
      return [id, haoLineIn(it, "dj-hao-isig"), haoLineIn(it, "dj-hao-iyou")];
    }).filter(function (x) { return x[1] !== LINES[x[0]][0] || x[2] !== LINES[x[0]][1]; });
    t("item line 1 + line 2 text per entry (rule label · ระบบบอก · คุณ: … (สิ่งที่ทำจริง))", ids.length === 4 && lineOff.length === 0, lineOff);

    // 3) ช่อง = fmtPct(HA.impactPct(entry, pct), 1) · ยังไม่ครบ = รอผล · ป้ายแถว ได้/เสีย (ทำแล้ว) · ถ้าทำจะได้ (ไม่ทำ/ไม่ได้ตอบ)
    var CELLS = {}, LABEL = {};
    CELLS[HAO.SELL_THB] = ["+4.0%", "+10.0%", "+12.0%"];
    CELLS[HAO.SELL_USD] = ["−5.0%", "−2.0%", "รอผล"];
    CELLS[HAO.BUY_NOBASE] = ["+3.0%", "+6.0%", "รอผล"];
    CELLS[HAO.BUY_UNANS] = ["−1.0%", "รอผล", "รอผล"];
    LABEL[HAO.SELL_THB] = "ได้/เสีย";
    LABEL[HAO.SELL_USD] = "ถ้าทำจะได้";
    LABEL[HAO.BUY_NOBASE] = "ได้/เสีย";
    LABEL[HAO.BUY_UNANS] = "ถ้าทำจะได้";
    var cellOff = [];
    ORDER.forEach(function (id) {
      var e = entryOf(id), got = haoICellTexts(card, id);
      var want = HAO_HZ.map(function (d) {
        var hz = S.outcomesById[id].horizons[String(d)];
        return hz.status === "scored" ? pct1(HA.impactPct(e, hz.pct)) : "รอผล";
      });
      var lab = haoILabelIn(haoItemIn(card, id));
      if (got.join("|") !== want.join("|") || want.join("|") !== CELLS[id].join("|") || lab !== LABEL[id]) cellOff.push([id, got, want, lab]);
    });
    t("item cells = fmtPct(HA.impactPct(entry, pct), 1) per horizon · รอผล for pending",
      cellOff.length === 0 && (card.match(/data-dj-hao-icell="/g) || []).length === 12 &&
      haoIPctCls(haoICellIn(card, HAO.SELL_THB, 90)) === "dj-hao-ipct dj-up" && haoIPctCls(haoICellIn(card, HAO.SELL_USD, 7)) === "dj-hao-ipct dj-down" &&
      /<span class="dj-hao-wait">รอผล<\/span>/.test(haoICellIn(card, HAO.BUY_UNANS, 30)), cellOff);

    // 4) ต้องตรงกัน: ค่าเฉลี่ยของรายการที่มีผลในแต่ละกลุ่ม/ช่วง = ช่องในตารางสรุปเดียวกัน (คิดในเทสต์ด้วย HA.impactPct)
    var meanOff = [];
    HAO_HZ.forEach(function (d) {
      HAO_GROUPS.forEach(function (g) {
        var vals = [];
        ids.forEach(function (id) {
          var e = entryOf(id), hz = S.outcomesById[id].horizons[String(d)];
          if (GROUP[e.ha.response] !== g || hz.status !== "scored") return;
          var ip = HA.impactPct(e, hz.pct);
          if (plain(haoICellIn(card, id, d)).trim() !== pct1(ip)) meanOff.push(["item", id, d]);
          vals.push(ip);
        });
        var c = haoCell(g, d);
        if (vals.length) {
          var mean = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
          if (haoPct(c) !== pct1(mean) || haoN(c) !== vals.length + " รายการ") meanOff.push([g, d, pct1(mean), haoPct(c), haoN(c)]);
        } else if (!haoWait(c)) meanOff.push([g, d, "want รอผล", c]);
      });
    });
    t("per group and horizon, the mean of the items' impacts equals the summary table cell", meanOff.length === 0, meanOff);

    // 5) ประโยคสรุป: ช่วงยาวสุดที่มีผล · ทรงตัว ±2% · ราคาขยับจริง · เงินเมื่อมีฐาน
    var V = {};
    V[HAO.SELL_THB] = ["up", "ทำแล้วได้ +12.0% ใน 3 เดือน (ราคาลง 12.0%) · ≈ +฿6,000"];
    V[HAO.SELL_USD] = ["flat", "ราคาแทบไม่ขยับ (±2%) ใน 1 เดือน — ทำหรือไม่ทำผลใกล้กัน (ราคาขึ้น 2.0%) · ≈ −$40.00"];
    V[HAO.BUY_NOBASE] = ["up", "ทำแล้วได้ +6.0% ใน 1 เดือน (ราคาขึ้น 6.0%)"];
    V[HAO.BUY_UNANS] = ["flat", "ราคาแทบไม่ขยับ (±2%) ใน 1 สัปดาห์ — ทำหรือไม่ทำผลใกล้กัน (ราคาลง 1.0%) · ≈ −฿200"];
    var vOff = ORDER.map(function (id) { return [id, haoVerdictIn(haoItemIn(card, id))]; })
      .filter(function (x) { return !x[1] || x[1].tone !== V[x[0]][0] || x[1].text !== V[x[0]][1]; });
    t("verdict sentences match the 4 expected strings above (tone up/flat/up/flat)",
      vOff.length === 0 && /<span class="dj-hao-iamt dj-up">\+฿6,000<\/span>/.test(haoItemIn(card, HAO.SELL_THB)) &&
      /<span class="dj-hao-iamt dj-down">−\$40\.00<\/span>/.test(haoItemIn(card, HAO.SELL_USD)) &&
      haoIAmts(haoItemIn(card, HAO.BUY_NOBASE)).length === 0 &&
      !LEAK.test(card) && !ADVISORY_TH.test(card) && !ADVISORY_EN.test(card), vOff);

    // 6) คำของแต่ละกรณี (แทนผลวัดในเทสต์) · ช่วงที่ใช้ = ยาวสุดที่มีผล (90 > 30 > 7)
    S.outcomesById[HAO.SELL_USD] = haoOc(5, -9, null); P.render(); var miss = verdictOf(HAO.SELL_USD);
    S.outcomesById[HAO.SELL_USD] = haoOc(5, 8, null); P.render(); var good = verdictOf(HAO.SELL_USD);
    S.outcomesById[HAO.BUY_NOBASE] = haoOc(3, -5, null); P.render(); var loss = verdictOf(HAO.BUY_NOBASE);
    S.outcomesById[HAO.BUY_UNANS] = haoOc(5, null, null); P.render(); var uMiss = verdictOf(HAO.BUY_UNANS);
    S.outcomesById[HAO.BUY_UNANS] = haoOc(-6, null, null); P.render(); var uGood = verdictOf(HAO.BUY_UNANS);
    S.outcomesById[HAO.SELL_THB] = haoOc(-10, 3, null); P.render(); var mid = verdictOf(HAO.SELL_THB);
    S.outcomesById[HAO.BUY_NOBASE] = haoOc(3, 1234.5, null); P.render();
    var big = verdictOf(HAO.BUY_NOBASE), bigCell = plain(haoICellIn(haoCard(), HAO.BUY_NOBASE, 30)).trim();
    setOcs(haoOutcomes());
    P.render();
    // fix wave 6 (ruling): ตัวเลขในวงเล็บราคาขยับใช้รูปแบบเดียวกับช่องและ % ในประโยค (fmtPct — ไม่มีคอมมาหลักพัน)
    var bigM = big ? /^ทำแล้วได้ \+([\d.,]+)% ใน 1 เดือน \(ราคาขึ้น ([\d.,]+)%\)$/.exec(big.text) : null;
    t("…a move ≥ 1000%: the cell, the sentence's % and the price-move bracket all show the same digits '1234.5' (fix wave 6 ruling)",
      !!big && big.tone === "up" && bigCell === "+1234.5%" && !!bigM && bigM[1] === "1234.5" && bigM[2] === "1234.5" &&
      big.text.indexOf(",") < 0 && !LEAK.test(big.text), [big, bigCell]);
    t("miss / good / loss wording: skipped sell pct −9 at 30 → 'ไม่ทำแล้วพลาด: ถ้าทำจะได้ +9.0% ใน 1 เดือน (ราคาลง 9.0%)' · skipped sell pct +8 → 'ไม่ทำแล้วดี: ถ้าทำจะเสีย −8.0% …' · done buy pct −5 → 'ทำแล้วเสีย −5.0% …' · unanswered uses 'ไม่ได้ตอบแล้ว…'",
      !!miss && miss.tone === "down" && miss.text === "ไม่ทำแล้วพลาด: ถ้าทำจะได้ +9.0% ใน 1 เดือน (ราคาลง 9.0%) · ≈ +$180.00" &&
      !!good && good.tone === "up" && good.text === "ไม่ทำแล้วดี: ถ้าทำจะเสีย −8.0% ใน 1 เดือน (ราคาขึ้น 8.0%) · ≈ −$160.00" &&
      !!loss && loss.tone === "down" && loss.text === "ทำแล้วเสีย −5.0% ใน 1 เดือน (ราคาลง 5.0%)" &&
      !!uMiss && uMiss.tone === "down" && uMiss.text === "ไม่ได้ตอบแล้วพลาด: ถ้าทำจะได้ +5.0% ใน 1 สัปดาห์ (ราคาขึ้น 5.0%) · ≈ +฿1,000" &&
      !!uGood && uGood.tone === "up" && uGood.text === "ไม่ได้ตอบแล้วดี: ถ้าทำจะเสีย −6.0% ใน 1 สัปดาห์ (ราคาลง 6.0%) · ≈ −฿1,200",
      [miss, good, loss, uMiss, uGood]);
    t("…the sentence uses the longest scored horizon (7 scored +10% but 30 scored −3% → the 1-month sentence)",
      !!mid && mid.tone === "down" && mid.text === "ทำแล้วเสีย −3.0% ใน 1 เดือน (ราคาขึ้น 3.0%) · ≈ −฿1,500", mid);

    // 7) ขอบเกณฑ์ทรงตัว: ผลต่อพอร์ต +2.0 / −2.0 พอดี = ทรงตัว · 2.1 = ไม่ทรงตัว · ราคาไม่ขยับเลย = (ราคาไม่ขยับ)
    S.outcomesById[HAO.SELL_THB] = haoOc(-4, -10, -2);
    S.outcomesById[HAO.BUY_NOBASE] = haoOc(3, -2, null);
    P.render();
    var b1 = verdictOf(HAO.SELL_THB), b2 = verdictOf(HAO.BUY_NOBASE), b1c = haoIPctCls(haoICellIn(haoCard(), HAO.SELL_THB, 90));
    S.outcomesById[HAO.SELL_THB] = haoOc(-4, -10, -2.1);
    S.outcomesById[HAO.BUY_NOBASE] = haoOc(3, 0, null);
    P.render();
    var b3 = verdictOf(HAO.SELL_THB), b4 = verdictOf(HAO.BUY_NOBASE), b4cell = haoICellIn(haoCard(), HAO.BUY_NOBASE, 30);
    setOcs(haoOutcomes());
    P.render();
    t("boundary: impact exactly +2.0 / −2.0 → flat sentence (Review Focus 2)",
      !!b1 && b1.tone === "flat" && b1.text === "ราคาแทบไม่ขยับ (±2%) ใน 3 เดือน — ทำหรือไม่ทำผลใกล้กัน (ราคาลง 2.0%) · ≈ +฿1,000" &&
      !!b2 && b2.tone === "flat" && b2.text === "ราคาแทบไม่ขยับ (±2%) ใน 1 เดือน — ทำหรือไม่ทำผลใกล้กัน (ราคาลง 2.0%)" &&
      b1c === "dj-hao-ipct dj-up" &&
      !!b3 && b3.tone === "up" && b3.text === "ทำแล้วได้ +2.1% ใน 3 เดือน (ราคาลง 2.1%) · ≈ +฿1,050" &&
      !!b4 && b4.tone === "flat" && b4.text === "ราคาแทบไม่ขยับ (±2%) ใน 1 เดือน — ทำหรือไม่ทำผลใกล้กัน (ราคาไม่ขยับ)" &&
      plain(b4cell).trim() === "0.0%" && haoIPctCls(b4cell) === "dj-hao-ipct", [b1, b2, b1c, b3, b4, b4cell]);

    // 8) ไม่มีผล: ดึงราคาไม่สำเร็จ · กำลังดึง · ยังไม่ครบ · ครบแล้วแต่ไม่มีราคา (no-data ไม่ใช่ "ยังไม่ครบ")
    S.priceErrBySymbol["PTT.BK"] = "HTTP 500";
    P.render();
    var keptV = verdictOf(HAO.SELL_THB);
    delete S.outcomesById[HAO.SELL_THB];
    P.render();
    var errItem = haoItemIn(haoCard(), HAO.SELL_THB), errV = haoVerdictIn(errItem), errCells = haoICellTexts(haoCard(), HAO.SELL_THB);
    delete S.priceErrBySymbol["PTT.BK"];
    S.outcomesLoading = true;
    P.render();
    var ldItem = haoItemIn(haoCard(), HAO.SELL_THB), ldV = haoVerdictIn(ldItem), ldCells = haoICellTexts(haoCard(), HAO.SELL_THB);
    S.outcomesLoading = false;
    P.render();
    // fix wave: ไม่มีผลเลย · ไม่ได้กำลังดึง · ไม่มี error → ยังไม่รู้ผล (สัญญาณเก่าก็ได้ — ห้ามเดาว่า "ยังไม่ครบ")
    var noItem = haoItemIn(haoCard(), HAO.SELL_THB), noV = haoVerdictIn(noItem), noCells = haoICellTexts(haoCard(), HAO.SELL_THB);
    S.outcomesById[HAO.SELL_THB] = haoOc(null, null, null);
    P.render();
    var pdV = verdictOf(HAO.SELL_THB), pdCells = haoICellTexts(haoCard(), HAO.SELL_THB);
    S.outcomesById[HAO.SELL_THB] = { horizons: { "7": { status: "no-data", pct: null }, "30": { status: "pending", pct: null }, "90": { status: "pending", pct: null } } };
    P.render();
    var ndItem = haoItemIn(haoCard(), HAO.SELL_THB), ndV = haoVerdictIn(ndItem), ndCells = haoICellTexts(haoCard(), HAO.SELL_THB);
    setOcs(haoOutcomes());
    P.render();
    t("no outcome + price error for the symbol → 'ดึงราคาไม่สำเร็จ — ยังไม่รู้ผล', cells '—', no NaN/undefined (Review Focus 1)",
      !!keptV && keptV.text === "ทำแล้วได้ +12.0% ใน 3 เดือน (ราคาลง 12.0%) · ≈ +฿6,000" &&
      !!errV && errV.tone === "bad" && errV.text === "ดึงราคาไม่สำเร็จ — ยังไม่รู้ผล" && errCells.join("|") === "—|—|—" &&
      !LEAK.test(errItem) && haoIAmts(errItem).length === 0, [keptV, errV, errCells]);
    t("…no outcome while fetching → 'กำลังดึงราคา…' (wait) · every horizon pending → 'ยังไม่ครบ 1 สัปดาห์ — รอผล' (wait) with รอผล cells",
      !!ldV && ldV.tone === "wait" && ldV.text === "กำลังดึงราคา…" && ldCells.join("|") === "—|—|—" && !LEAK.test(ldItem) &&
      !!pdV && pdV.tone === "wait" && pdV.text === "ยังไม่ครบ 1 สัปดาห์ — รอผล" && pdCells.join("|") === "รอผล|รอผล|รอผล", [ldV, ldCells, pdV, pdCells]);
    t("…no outcome object, not fetching, no price error → 'ยังไม่รู้ผล — ยังไม่ได้ดึงราคา' (wait) · never 'ยังไม่ครบ' (fix wave 3)",
      !!noV && noV.tone === "wait" && noV.text === "ยังไม่รู้ผล — ยังไม่ได้ดึงราคา" && noCells.join("|") === "—|—|—" &&
      noItem.indexOf("ยังไม่ครบ") < 0 && !LEAK.test(noItem), [noV, noCells]);
    t("…a due horizon with no price (no-data) is not called 'ยังไม่ครบ' → 'ไม่มีราคาที่ใช้คิดผล — ยังไม่รู้ผล' (bad) and '—' (fix wave 4)",
      !!ndV && ndV.tone === "bad" && ndV.text === "ไม่มีราคาที่ใช้คิดผล — ยังไม่รู้ผล" && ndCells.join("|") === "—|รอผล|รอผล" &&
      !LEAK.test(ndItem), [ndV, ndCells]);

    // 9) ล็อก Privacy: เงินในทุกรายการ = XXX (THB และ USD) ไม่ลงสี · ไม่มีเงินใน title/aria-label · % ยังลงสีตามเครื่องหมาย
    var ul = haoCard();
    privacyLocked = true;
    P.render();
    var lk = haoCard();
    privacyLocked = false;
    P.render();
    function iPctClasses(h) {
      var out = [];
      ORDER.forEach(function (id) { HAO_HZ.forEach(function (d) { out.push(haoIPctCls(haoICellIn(h, id, d))); }); });
      return out;
    }
    var amUl = haoIAmts(ul), amLk = haoIAmts(lk);
    var lkV = haoVerdictIn(haoItemIn(lk, HAO.SELL_THB));
    t("locked: every item amount is XXX (THB and USD), no money in title/aria-label, % still coloured (Review Focus 4)",
      amUl.join("|") === "−฿200|−$40.00|+฿6,000" && amLk.length === 3 && amLk.every(function (x) { return x === "XXX"; }) &&
      lk.indexOf("฿") < 0 && !/\$\s?[\d,]/.test(lk) && !/(title|aria-label)="[^"]*([฿$\d]|XXX|USD|THB)/.test(lk) &&
      !/class="dj-hao-iamt[^"]*dj-(up|down)/.test(lk) && /class="dj-hao-iamt dj-up"/.test(ul) &&
      JSON.stringify(iPctClasses(lk)) === JSON.stringify(iPctClasses(ul)) && iPctClasses(lk).indexOf("dj-hao-ipct dj-up") >= 0 &&
      iPctClasses(lk).indexOf("dj-hao-ipct dj-down") >= 0 &&
      !!lkV && lkV.tone === "up" && lkV.text === "ทำแล้วได้ +12.0% ใน 3 เดือน (ราคาลง 12.0%) · ≈ XXX", [amUl, amLk, lkV]);
    // fix wave 1: XXX ต้องไม่รับสีเขียว/แดงของประโยค — span ล็อกอยู่ไม่มีคลาสสี และกฎฐาน .dj-hao-iamt ตั้งสีกลางเอง (แบบ .dj-hao-amt)
    var iamtCss = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    var lockedSpans = lk.match(/<span class="dj-hao-iamt[^"]*">XXX<\/span>/g) || [];
    t("…locked 'XXX' is neutral: the span has no dj-up/dj-down and the base .dj-hao-iamt rule sets color: var(--mc-text) (fix wave 1)",
      lockedSpans.length === 3 && lockedSpans.every(function (s) { return s === '<span class="dj-hao-iamt">XXX</span>'; }) &&
      /(^|\})\s*\.dj-hao-iamt\s*\{[^}]*\bcolor:\s*var\(--mc-text\)/.test(iamtCss) &&
      /\.dj-hao-iamt\.dj-up\s*\{[^}]*color:\s*var\(--dj-green-i\)/.test(iamtCss) && /\.dj-hao-iamt\.dj-down\s*\{[^}]*color:\s*var\(--dj-rose-i\)/.test(iamtCss),
      [lockedSpans, (/\.dj-hao-iamt\s*\{[^}]*\}/.exec(iamtCss) || [])[0]]);

    // 10) ไม่รู้ฝั่ง (ha.side หาย) — เตรียมเอกสารใหม่
    var noSide = haoEntry({ symbol: "NVDA", rule: 1, side: "sell", date: "2026-10-15", kind: "cross-down", response: "skipped", positionValue: 2000, currency: "USD" });
    delete noSide.ha.side;
    var withPx = haoEntry({ symbol: "PTT.BK", rule: 2, side: "sell", date: "2026-10-14", kind: "break", response: "done", positionValue: 50000, currency: "THB" });
    withPx.ha.execPrice = 1234.5;
    withPx.ha.kind = "zzz";
    // ข้อมูลเก่า/เสีย: คำตอบที่ไม่รู้จัก + กฎที่ไม่มีชื่อ (ไม่ใช่ 1/2/3)
    var oddResp = haoEntry({ symbol: "NVDA", rule: 3, side: "buy", date: "2026-10-19", kind: "dip", response: "done", amount: 20000 });
    oddResp.ha.response = "maybe";
    oddResp.ha.rule = 9;
    JOURNAL = journalWith([noSide, withPx, oddResp]);
    return freshLogPage();
  }).then(function () {
    setOcs(haoOutcomes());
    S.outcomesById[HAO.BUY_UNANS] = haoOc(5, null, null);
    P.render();
    var card = haoCard();
    var odd = haoItemIn(card, HAO.BUY_UNANS), oddV = haoVerdictIn(odd);
    t("…unknown answer → 'คุณ: ไม่รู้คำตอบ (stored action)' · label ผลต่อพอร์ต (in neither table group · fix wave 5) · neutral 'ถ้าทำตามกฎจะได้ …' (flat) · unnamed rule → 'กฎ <n>'",
      haoLineIn(odd, "dj-hao-isig") === "2026-10-19 · NVDA · กฎ 9 · ระบบบอก: ซื้อ (ย่อถึง 20% จาก high 1 ปี)" &&
      haoLineIn(odd, "dj-hao-iyou") === "คุณ: ไม่รู้คำตอบ (ซื้อ)" && haoILabelIn(odd) === "ผลต่อพอร์ต" &&
      !!oddV && oddV.tone === "flat" && oddV.text === "ถ้าทำตามกฎจะได้ +5.0% ใน 1 สัปดาห์ (ราคาขึ้น 5.0%) · ≈ +฿1,000" &&
      haoICellTexts(card, HAO.BUY_UNANS).join("|") === "+5.0%|รอผล|รอผล" && !LEAK.test(odd),
      [haoLineIn(odd, "dj-hao-isig"), haoLineIn(odd, "dj-hao-iyou"), haoILabelIn(odd), oddV]);
    var item = haoItemIn(card, HAO.SELL_USD), v = haoVerdictIn(item), cells = haoICellTexts(card, HAO.SELL_USD);
    t("ha.side missing → cells '—' and 'ไม่รู้ฝั่งของสัญญาณ — คิดผลไม่ได้' (Review Focus 5)",
      !!item && cells.join("|") === "—|—|—" && !!v && v.tone === "bad" && v.text === "ไม่รู้ฝั่งของสัญญาณ — คิดผลไม่ได้" &&
      haoLineIn(item, "dj-hao-isig") === "2026-10-15 · NVDA · กฎ 1 EMA12/26 · ระบบบอก: ไม่รู้ฝั่ง (EMA12 ตัดลง EMA26)" &&
      !LEAK.test(item) && haoIAmts(item).length === 0, [cells, v, haoLineIn(item, "dj-hao-isig")]);
    var px = haoItemIn(card, HAO.SELL_THB);
    t("…done with execPrice → 'คุณ: ทำแล้ว (ขาย ที่ 1,234.50)' · unknown event kind → no brackets after ระบบบอก",
      haoLineIn(px, "dj-hao-iyou") === "คุณ: ทำแล้ว (ขาย ที่ 1,234.50)" &&
      haoLineIn(px, "dj-hao-isig") === "2026-10-14 · PTT.BK · กฎ 2 SMA200 · ระบบบอก: ขาย" && !LEAK.test(px),
      [haoLineIn(px, "dj-hao-iyou"), haoLineIn(px, "dj-hao-isig")]);

    // 11) มากกว่า 10 รายการ: 10 แรก + ดูทั้งหมด (12) · กด → 12 + ย่อ · วาดบางส่วน (พิมพ์ในฟอร์ม) แล้วยังกางอยู่ · กดอีกที → 10
    for (var i = 1; i <= 12; i++) {
      many.push(haoEntry({ symbol: "NVDA", rule: 1, side: "buy", date: "2026-10-" + (i < 10 ? "0" + i : String(i)), kind: "cross-up", response: "done" }));
    }
    JOURNAL = journalWith(many);
    return freshLogPage();
  }).then(function () {
    var card = haoCard(), ids = haoItemIds(card);
    var want = [];
    for (var i = 12; i >= 1; i--) want.push("ha_NVDA_1_buy_2026-10-" + (i < 10 ? "0" + i : String(i)));
    var putsBefore = puts.length, fetchBefore = fetchCalls.length;
    var outEl = doc.getElementById("djHaOut");
    outEl.innerHTML = "";
    var c1 = clickAttr("data-dj-hao-more", "1");
    var opened = outEl.innerHTML, showAll1 = S.haoShowAll;
    P.render();
    var full = haoCard();
    // fix wave 2: วาดบางส่วน (พิมพ์ในฟอร์ม) ต้องผูกปุ่มของการ์ดใหม่จริง — ลบ handler เดิมก่อน และให้ querySelectorAll ของทุก element
    //   หาเฉพาะใน innerHTML ของตัวเอง (ปกติ fake DOM สแกนทั้ง root จึงได้ปุ่มเดิมกลับมาจากการผูกส่วนอื่น = ปุ่มตายก็ยังผ่าน)
    var MARK = "<!--hao-items-typing-->";
    doc.activeElement = doc.getElementById("djEvent");
    els.djRoot.innerHTML = html() + MARK;
    outEl.innerHTML = "<!--hao-items-stale-->";
    var savedQsa = {};
    Object.keys(els).forEach(function (k) {
      if (k === "djRoot") return;
      savedQsa[k] = els[k].querySelectorAll;
      els[k].querySelectorAll = (function (el) {
        return function (sel) {
          var m = /^\[([a-z-]+)\]$/.exec(sel);
          if (!m) return [];
          var re = new RegExp(m[1] + '="([^"]*)"', "g"), mm, out = [], seen = {};
          while ((mm = re.exec(String(el.innerHTML))) !== null) {
            if (seen[mm[1]]) continue;
            seen[mm[1]] = 1;
            var n = mkEl("button");
            n.attributes[m[1]] = mm[1];
            n.addEventListener = (function (a, v) { return function (ev, fn) { handlers[a + "|" + v + "|" + ev] = fn; }; })(m[1], mm[1]);
            nodes[m[1] + "|" + mm[1]] = n;
            out.push(n);
          }
          return out;
        };
      })(els[k]);
    });
    delete handlers["data-dj-hao-more|1|click"];
    var around, partial, rewired, c2, closed, showAll2, rootKept;
    try {
      P.render();   // renderAroundForm
      around = outEl.innerHTML;
      partial = html().indexOf(MARK) >= 0;
      rewired = typeof handlers["data-dj-hao-more|1|click"] === "function";
      c2 = clickAttr("data-dj-hao-more", "1");   // ปุ่มที่ผูกจากการวาดบางส่วน → ย่อ
      closed = outEl.innerHTML;
      showAll2 = S.haoShowAll;
      rootKept = html().indexOf(MARK) >= 0;       // การกดวาดแค่การ์ด ไม่วาดทั้งหน้า
    } finally {
      Object.keys(savedQsa).forEach(function (k) { els[k].querySelectorAll = savedQsa[k]; });
      doc.activeElement = null;
    }
    P.render();
    var fullClosed = haoCard();
    t(">10 items: shows 10 + 'ดูทั้งหมด (12)' · click → 12 items + 'ย่อ' · survives renderAroundForm · ≤10 → no button (Review Focus 3)",
      ids.join() === want.slice(0, 10).join() && haoMoreIn(card) === "ดูทั้งหมด (12)" && /data-dj-hao-more="1" aria-expanded="false"/.test(card) &&
      c1 && showAll1 === true && haoItemIds(opened).join() === want.join() && haoMoreIn(opened) === "ย่อ" &&
      /data-dj-hao-more="1" aria-expanded="true"/.test(opened) &&
      haoItemIds(full).join() === want.join() && haoMoreIn(full) === "ย่อ" &&
      partial && haoItemIds(around).join() === want.join() && haoMoreIn(around) === "ย่อ" &&
      haoItemIds(fullClosed).length === 10 && haoMoreIn(fullClosed) === "ดูทั้งหมด (12)" &&
      puts.length === putsBefore && fetchCalls.length === fetchBefore,
      [ids.length, haoMoreIn(card), c1, showAll1, haoItemIds(opened).length, haoItemIds(around).length, partial, haoItemIds(fullClosed).length,
        puts.length - putsBefore, fetchCalls.length - fetchBefore]);
    t("…after a partial render (handler deleted first, element-scoped lookup) the card's button is wired again and the click collapses it (fix wave 2)",
      rewired === true && c2 === true && showAll2 === false && haoItemIds(closed).join() === want.slice(0, 10).join() &&
      haoMoreIn(closed) === "ดูทั้งหมด (12)" && /data-dj-hao-more="1" aria-expanded="false"/.test(closed) && rootKept === true,
      [rewired, c2, showAll2, closed ? haoItemIds(closed).length : null, rootKept]);
    JOURNAL = journalWith(many.slice(2));
    return freshLogPage();
  }).then(function () {
    var card = haoCard();
    t("…exactly 10 items → all 10 shown and no button", haoItemIds(card).length === 10 && haoMoreIn(card) === null && !/data-dj-hao-more/.test(card),
      [haoItemIds(card).length, haoMoreIn(card)]);

    // 12) CSS: คลาสใหม่มีกฎ · สีผ่าน var() เท่านั้น · ประโยคลงสีตาม data-tone · จอ ≤600px มีกฎของตารางเล็กและปุ่ม
    JOURNAL = haoJournal();
    return freshLogPage();
  }).then(function () {
    setOcs(haoOutcomes());
    P.render();
    var css = readPub("decision-journal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    var need = ["dj-hao-ititle", "dj-hao-items", "dj-hao-item", "dj-hao-isig", "dj-hao-iyou", "dj-hao-itable", "dj-hao-ilabel", "dj-hao-icell",
      "dj-hao-ipct", "dj-hao-verdict", "dj-hao-iamt", "dj-hao-more"];
    var noRule = need.filter(function (c) { return !new RegExp("\\." + c + "(?![\\w-])").test(css); });
    var usedNoRule = [];
    (haoCard().match(/dj-hao-[a-z-]+/g) || []).forEach(function (c) { if (!new RegExp("\\." + c + "(?![\\w-])").test(css) && usedNoRule.indexOf(c) < 0) usedNoRule.push(c); });
    var tonesOff = ["up", "down", "flat", "wait", "bad"].filter(function (tn) {
      return !new RegExp('\\.dj-hao-verdict\\[data-tone="' + tn + '"\\][^{]*\\{[^}]*color:\\s*var\\(--(dj|mc)-').test(css);
    });
    var bodies = [];
    css.replace(/([^{}]+)\{([^{}]*)\}/g, function (all, sel, body) { if (/\.dj-hao-(i|verdict|more)/.test(sel)) bodies.push(body); return all; });
    var badColour = [];
    bodies.forEach(function (b) {
      b.split(";").forEach(function (d) {
        d = d.trim();
        if (!/^(color|background(-color)?|border(-[a-z]+)*|box-shadow|outline)\s*:/.test(d)) return;
        if (/#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|oklch|oklab|lab|lch)\(|gradient/.test(d) || (/^(color|background)/.test(d) && !/var\(--(dj|mc)-/.test(d))) badColour.push(d);
      });
    });
    var mob = mediaBlock(css, "@media (max-width: 600px)");
    t("CSS: dj-hao-item* classes exist, colours only via var(), ≤600px rules for the item table",
      noRule.length === 0 && usedNoRule.length === 0 && tonesOff.length === 0 && bodies.length >= 8 && badColour.length === 0 &&
      /\.dj-hao-itable[^{]*\{/.test(mob) && /\.dj-hao-more[^{]*\{/.test(mob) && !/font-family/.test(bodies.join(";")) &&
      es5ok("decision-journal-page.js"), [noRule, usedNoRule, tonesOff, bodies.length, badColour, mob.length]);
    cleanup();
    return freshLogPage();
  }).then(null, function (e) { cleanup(); throw e; });
});

// ============================================================
// dj-7 final fix wave — คำค้นของ entry จากกล่อง Action รวมคำตอบ (ทำแล้ว · ไม่ทำ · ไม่ได้ตอบ)
//   เดิมค้น "ไม่ทำ" เจอแค่ฝั่งซื้อที่ไม่ทำ (ผ่าน "ไม่ทำอะไร") แต่ไม่เจอฝั่งขายที่ไม่ทำ (แสดงเป็น "ถือต่อ")
// ============================================================
section("home-action search finds the answer text (dj-7 final fix)", function () {
  var S = P._state;
  var DONE_ID = "ha_NVDA_2_sell_2026-10-21";
  S.openEntries = {};
  doc.activeElement = null;
  JOURNAL = journalWith([haEntryOf("skipped", null), haSellOn("2026-10-21", "done", 95), haBuyOf("skipped")]);
  return freshLogPage().then(function () {
    var all = sortedIds();
    typeSearch("ไม่ทำ");
    var q1 = sortedIds();
    typeSearch("ทำแล้ว");
    var q2 = sortedIds();
    typeSearch("");
    t("fixture: e_fix1 + skipped sell + done sell + skipped buy", all.join() === [DONE_ID, HA_ID, HA_BUY_ID, "e_fix1"].sort().join(), all);
    t("search 'ไม่ทำ' finds both a skipped buy and a skipped sell, and not a done entry", q1.join() === [HA_ID, HA_BUY_ID].sort().join(), q1);
    t("…search 'ทำแล้ว' finds only the done entry (the answer text is searchable)", q2.join() === DONE_ID, q2);
    JOURNAL = freshJournal();
    return freshLogPage();
  }, function (e) { JOURNAL = freshJournal(); throw e; });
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
