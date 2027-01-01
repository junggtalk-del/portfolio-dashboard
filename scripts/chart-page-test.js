// public/chart-page.js + chart.html — the /chart page (menu "🕯️ Price Chart", 2027-01-01, the user: "เอาส่วนของ price chart
// ขึ้นมาเป็นเมนูใหม่เลย ของเดิมก็ให้อยู่ไปนะ … จะมาใช้ที่นี่ ไม่ใช่ tradingview แล้ว" · "ทำ 1 + 2": type any symbol + arrows)
//   node scripts/chart-page-test.js
// Runs chart-page.js in a vm with the real ChartSymbols / AssetChartPicker / ForeignSleeve, a recorder AssetChart, a
// hand-driven fetch and a small fake DOM. What must stay true:
//   · the start symbol: /chart/<SYM> → the last opened → the first PM holding → QQQ · the daily answer mounts AssetChart
//   · typing a symbol + Enter opens it (aliases: btcusd → BTC on BTC-USD) · a refused input shows a hint and asks nothing
//   · no bars (unknown name / price source down) → one message + "ลองใหม่" · not kept in "เปิดล่าสุด"
//   · only the newest pick draws (Review Focus 1) · the symbol box sits inside the chart card (full screen, Review Focus 2)
//   · a short history still draws (Review Focus 3) · no snapshot / no BigCache never throws
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var ROOT = path.join(__dirname, "..");
var PUB = path.join(ROOT, "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 500) : "")); }
}
function read(f) { return fs.existsSync(path.join(PUB, f)) ? fs.readFileSync(path.join(PUB, f), "utf8") : ""; }
var unhandled = [];
process.on("unhandledRejection", function (e) { unhandled.push(String(e && e.stack || e)); });

// ---------- fake DOM (the style of asset-chart-mount-test.js)
function El(tag, attrs) {
  this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.listeners = {};
  this.style = {}; this.className = ""; this.innerHTML = ""; this._text = ""; this.disabled = false; this.hidden = false; this.title = ""; this.value = "";
  var self = this;
  this.classList = {
    add: function (c) { if (!self.classList.contains(c)) self.className = (self.className + " " + c).trim(); },
    remove: function (c) { self.className = self.className.split(/\s+/).filter(function (x) { return x && x !== c; }).join(" "); },
    contains: function (c) { return (" " + self.className + " ").indexOf(" " + c + " ") >= 0; },
    toggle: function (c, on) { var want = on == null ? !self.classList.contains(c) : !!on; if (want) self.classList.add(c); else self.classList.remove(c); return want; }
  };
  for (var k in attrs || {}) this.setAttribute(k, attrs[k]);
}
Object.defineProperty(El.prototype, "textContent", {
  get: function () { return this._text + this.children.map(function (c) { return c.textContent; }).join(""); },
  set: function (v) { this.children.forEach(function (c) { c.parentNode = null; }); this.children = []; this._text = String(v); }
});
El.prototype.appendChild = function (c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; };
El.prototype.insertBefore = function (c, ref) { if (c.parentNode) c.parentNode.removeChild(c); var i = this.children.indexOf(ref); c.parentNode = this; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; };
El.prototype.removeChild = function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; };
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); if (k === "id") this.id = String(v); if (k === "class") this.className = String(v); };
El.prototype.getAttribute = function (k) { if (k === "class") return this.className; return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; };
El.prototype.removeAttribute = function (k) { delete this.attrs[k]; };
El.prototype.hasAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); };
El.prototype.addEventListener = function (type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); };
El.prototype.removeEventListener = function (type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(function (f) { return f !== fn; }); };
El.prototype.contains = function (n) { while (n) { if (n === this) return true; n = n.parentNode; } return false; };
El.prototype.select = function () { this.selected = true; };
El.prototype.focus = function () { this.focused = true; };
El.prototype.blur = function () {};
El.prototype.scrollIntoView = function () {};
function matches(el, sel) {
  var m;
  if ((m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(sel))) return el.getAttribute(m[1]) != null && (m[2] == null || el.getAttribute(m[1]) === m[2]);
  if ((m = /^\.([\w-]+)$/.exec(sel))) return el.classList.contains(m[1]);
  if ((m = /^#([\w-]+)$/.exec(sel))) return el.id === m[1];
  return el.tagName === sel.toUpperCase();
}
El.prototype.querySelectorAll = function (sel) {
  var out = [];
  (function walk(n) { n.children.forEach(function (c) { if (matches(c, sel)) out.push(c); walk(c); }); })(this);
  return out;
};
El.prototype.querySelector = function (sel) { return this.querySelectorAll(sel)[0] || null; };
function fire(el, type, ev) {
  ev = ev || {};
  ev.type = type; ev.target = ev.target || el; ev.defaultPrevented = false;
  ev.preventDefault = function () { ev.defaultPrevented = true; };
  ev.stopPropagation = function () {};
  for (var n = el; n; n = n.parentNode) (n.listeners[type] || []).slice().forEach(function (f) { f(ev); });
  return ev;
}
function flush() { return new Promise(function (r) { setImmediate(r); }).then(function () { return new Promise(function (r) { setImmediate(r); }); }); }

var DAY = 86400000;
function bars(n, lastIso) {
  var out = [], last = Date.parse((lastIso || "2026-12-31") + "T00:00:00Z");
  for (var i = n - 1; i >= 0; i--) {
    var d = new Date(last - i * DAY).toISOString().slice(0, 10), c = 100 + Math.sin(i / 9) * 8;
    out.push({ date: d, open: c, high: c + 1, low: c - 1, close: Math.round(c * 100) / 100, volume: 1000 });
  }
  return out;
}
var IDS = { tf: "cpTf", readout: "cpReadout", lines: "cpLines", note: "cpNote", fs: "cpFs", card: "cpChartCard" };

// ---------- boot the page
//   o.path · o.recent (stored list) · o.holdings (snapshot rows; o.noSnapshot → read() null) ·
//   o.bigCache: undefined → BigCache missing · a function(key) → its answer (a value, a Promise, or throws)
function boot(o) {
  o = o || {};
  var log = { fetches: [], pending: [], mounts: [], disposes: 0, replace: [], bc: [] };
  var body = new El("body"), main = new El("main", { id: "chartPage", class: "asset-360 chart-page" });
  body.appendChild(main);
  var winL = {};
  var document = {
    body: body, readyState: "complete", title: "Price Chart · AI Investment Mission Control",
    getElementById: function (id) { return body.querySelector("#" + id); },
    createElement: function (tag) { return new El(tag); },
    addEventListener: function () {}, removeEventListener: function () {}
  };
  var store = {};
  if (o.recent) store.chartRecent_v1 = JSON.stringify(o.recent);
  var location = { pathname: o.path || "/chart", search: "", hostname: "localhost" };
  var snapshot = o.noSnapshot ? null : { portfolioHoldings: { data: o.holdings || [] } };
  var win = {
    document: document, location: location,
    history: { replaceState: function (s, ttl, url) { log.replace.push(url); location.pathname = String(url).split("?")[0]; } },
    localStorage: { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
    addEventListener: function (ty, fn) { (winL[ty] = winL[ty] || []).push(fn); }, removeEventListener: function () {},
    PortfolioDataSnapshot: { read: function () { return snapshot; } },
    AssetChart: o.noAssetChart ? undefined : {
      mount: function (host, opts) { log.mounts.push({ host: host, opts: opts }); },
      dispose: function () { log.disposes++; },
      isFullscreen: function () { return false; },
      data: { loadPrefs: function () { return { tf: "D", hidden: [] }; } }
    },
    fetch: function (url, opts) {
      log.fetches.push({ url: url, opts: opts });
      var d = {}; d.promise = new Promise(function (res, rej) { d.resolve = res; d.reject = rej; });
      log.pending.push({ url: url,
        answer: function (payload, status) { var st = status || 200; d.resolve({ ok: st < 400, status: st, json: function () { return Promise.resolve(payload); } }); },
        fail: function () { d.reject(new Error("network")); } });
      return d.promise;
    },
    setTimeout: setTimeout, clearTimeout: clearTimeout, console: console, Promise: Promise
  };
  if (typeof o.bigCache === "function") win.BigCache = { get: function (k) { log.bc.push(k); return o.bigCache(k); } };
  win.window = win; win.self = win;
  var ctx = vm.createContext(win), ok = true;
  ["foreign-sleeve.js", "asset-chart-picker.js", "chart-symbols.js", "chart-page.js"].forEach(function (f) {
    try { vm.runInContext(read(f), ctx, { filename: f }); } catch (e) { ok = false; console.log("   could not run " + f + ": " + e.message); }
  });
  function $(id) { return document.getElementById(id); }
  return {
    ok: ok, win: win, doc: document, log: log, store: store, location: location, $: $, fireWin: function (ty) { (winL[ty] || []).slice().forEach(function (f) { f({}); }); },
    setSnapshot: function (s) { snapshot = s; },
    ohlc: function (sym) { return log.pending.filter(function (p) { return p.url === "/api/ohlc?symbol=" + encodeURIComponent(sym) + "&days=1500"; }); },
    lastMount: function () { return log.mounts[log.mounts.length - 1] || null; },
    type: function (text) { var i = $("cpSym"); i.value = text; fire(i, "input"); },
    focusBox: function () { var i = $("cpSym"); document.activeElement = i; fire(i, "focus"); },
    blurBox: function () { var i = $("cpSym"); document.activeElement = body; fire(i, "blur"); },
    key: function (k) { return fire($("cpSym"), "keydown", { key: k }); },
    groups: function () { return $("cpSuggest").querySelectorAll(".cp-group").map(function (g) { return g.textContent; }); },
    options: function () { return $("cpSuggest").querySelectorAll("[role=\"option\"]").map(function (e) { return e.getAttribute("data-key"); }); }
  };
}
function walkAll(n, fn) { fn(n); n.children.forEach(function (c) { walkAll(c, fn); }); }

(async function () {
  console.log("== start symbol + mount ==");
  var P = boot({ path: "/chart/DDOG" });
  t("the page scripts run (ChartPage VERSION cp-1)", P.ok && P.win.ChartPage && P.win.ChartPage.VERSION === "cp-1", P.ok);
  if (!P.ok || !P.win.ChartPage) { console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed"); process.exit(1); }
  var askD = P.ohlc("DDOG");
  t("/chart/DDOG asks the daily OHLC of DDOG once, not cached (cache: no-store)", askD.length === 1 && P.log.fetches.filter(function (f) { return /\/api\/ohlc/.test(f.url); }).length === 1 &&
    P.log.fetches[0].opts && P.log.fetches[0].opts.cache === "no-store", P.log.fetches.map(function (f) { return f.url; }));
  var B300 = bars(300);
  askD[0].answer({ bars: B300.concat([{ date: "2027-01-01", close: null }]), fetchedAt: "2026-12-31T23:00:00.000Z" });
  await flush();
  var m0 = P.lastMount();
  t("…the answer mounts AssetChart on #cpChart: symbol DDOG · provider DDOG · the bars (a null close dropped) · fetchedAt · the page's ids",
    m0 && m0.host === P.$("cpChart") && m0.opts.symbol === "DDOG" && m0.opts.providerSymbol === "DDOG" && m0.opts.dailyBars.length === 300 &&
    m0.opts.dailyFetchedAt === "2026-12-31T23:00:00.000Z" && JSON.stringify(m0.opts.ids) === JSON.stringify(IDS), m0 && { sym: m0.opts.symbol, n: m0.opts.dailyBars.length, ids: m0.opts.ids });
  t("…the symbol box shows DDOG · the tab title says DDOG · Price Chart · DDOG heads \"เปิดล่าสุด\"",
    P.$("cpSym").value === "DDOG" && P.doc.title === "DDOG · Price Chart" && JSON.parse(P.store.chartRecent_v1)[0] === "DDOG", [P.$("cpSym").value, P.doc.title, P.store.chartRecent_v1]);
  t("every chart id exists in the card (tf · readout · lines · note · full screen · host)", ["cpTf", "cpReadout", "cpLines", "cpNote", "cpFs", "cpChart"].every(function (id) { return P.$(id) && P.$("cpChartCard").contains(P.$(id)); }));
  t("the lines bar has the four lines + the arrows toggle (data-line) · seven timeframe buttons (data-tf)",
    JSON.stringify(P.$("cpLines").querySelectorAll("[data-line]").map(function (b) { return b.getAttribute("data-line"); })) === JSON.stringify(["ema12", "ema26", "sma200", "sma225", "arrows"]) &&
    P.$("cpTf").querySelectorAll("[data-tf]").length === 7);

  var PR = boot({ path: "/chart", recent: ["TSLA"] });
  t("/chart with recent [TSLA] opens TSLA", PR.ohlc("TSLA").length === 1 && PR.log.fetches.length === 1, PR.log.fetches.map(function (f) { return f.url; }));
  var PH = boot({ path: "/chart", holdings: [{ canonicalSymbol: "NVDA", isHolding: true }] });
  t("no path, no recent, PM holds NVDA → NVDA", PH.ohlc("NVDA").length === 1, PH.log.fetches.map(function (f) { return f.url; }));
  var P0 = boot({ path: "/chart" });
  t("nothing at all → QQQ", P0.ohlc("QQQ").length === 1, P0.log.fetches.map(function (f) { return f.url; }));
  var PB = boot({ path: "/chart/bad$", recent: ["AAPL"] });
  t("a bad path falls through (→ the last opened AAPL)", PB.ohlc("AAPL").length === 1, PB.log.fetches.map(function (f) { return f.url; }));

  console.log("== typing a symbol ==");
  P.type("btcusd");
  P.key("Enter");
  var askB = P.ohlc("BTC-USD");
  t("typing \"btcusd\" + Enter asks BTC-USD", askB.length === 1, P.log.fetches.map(function (f) { return f.url; }));
  askB[0].answer({ bars: bars(400), fetchedAt: "2027-01-01T00:10:00.000Z" });
  await flush();
  var mB = P.lastMount();
  t("…mounts symbol BTC on provider BTC-USD · the path becomes /chart/BTC (replaceState) · \"เปิดล่าสุด\" starts with BTC",
    mB.opts.symbol === "BTC" && mB.opts.providerSymbol === "BTC-USD" && P.log.replace[P.log.replace.length - 1] === "/chart/BTC" &&
    JSON.stringify(JSON.parse(P.store.chartRecent_v1).slice(0, 2)) === JSON.stringify(["BTC", "DDOG"]), { sym: mB.opts.symbol, rep: P.log.replace, rec: P.store.chartRecent_v1 });
  var nF = P.log.fetches.length, nM = P.log.mounts.length;
  P.type("EURUSD=X");
  P.key("Enter");
  await flush();
  t("typing \"EURUSD=X\" + Enter: nothing asked, nothing mounted · the hint says ใช้ได้เฉพาะ A–Z 0–9 . ^ -",
    P.log.fetches.length === nF && P.log.mounts.length === nM && P.$("cpHint").textContent === "ใช้ได้เฉพาะ A–Z 0–9 . ^ -" && !P.$("cpHint").hidden, [P.$("cpHint").textContent, P.log.fetches.length - nF]);
  P.type("^ndx");
  t("…typing again clears the hint", P.$("cpHint").textContent === "" || P.$("cpHint").hidden === true, P.$("cpHint").textContent);
  P.type("");
  P.key("Enter");
  t("an empty box + Enter → the hint พิมพ์ชื่อหุ้นก่อน · nothing asked", P.$("cpHint").textContent === "พิมพ์ชื่อหุ้นก่อน" && P.log.fetches.length === nF);

  console.log("== no bars ==");
  // the first symbol of the visit fails: nothing is on screen, so the message takes the chart box
  var PZ = boot({ path: "/chart/ZZZZ" });
  PZ.ohlc("ZZZZ")[0].answer({ error: "no data" }, 502);
  await flush();
  var FAILTXT = "ดึงราคาของ ZZZZ ไม่ได้ — ไม่มีชื่อนี้ หรือแหล่งราคาขัดข้องอยู่";
  var retry = PZ.$("cpRetry");
  t("first symbol, a 502 with no bars → the exact message in the chart box + a ลองใหม่ button · nothing mounted, nothing disposed",
    PZ.$("cpChart").textContent.indexOf(FAILTXT) >= 0 && retry && retry.textContent === "ลองใหม่" && PZ.log.mounts.length === 0 && PZ.log.disposes === 0 &&
    PZ.$("cpChart").textContent.indexOf("กำลังโหลดกราฟ") < 0, [PZ.$("cpChart").textContent, PZ.log.disposes]);
  t("…ZZZZ is not kept in \"เปิดล่าสุด\" · the path stays /chart/ZZZZ (no replaceState)", !PZ.store.chartRecent_v1 && PZ.location.pathname === "/chart/ZZZZ" && PZ.log.replace.length === 0, [PZ.store.chartRecent_v1, PZ.log.replace]);
  fire(retry, "click");
  t("…ลองใหม่ asks ZZZZ again", PZ.ohlc("ZZZZ").length === 2);
  PZ.ohlc("ZZZZ")[1].answer({ bars: [], fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  t("…an empty bars list → the same message", PZ.$("cpChart").textContent.indexOf(FAILTXT) >= 0);
  fire(PZ.$("cpRetry"), "click");
  PZ.ohlc("ZZZZ")[2].fail();
  await flush();
  t("…a network error → the same message, no throw", PZ.$("cpChart").textContent.indexOf(FAILTXT) >= 0 && unhandled.length === 0, unhandled);
  fire(PZ.$("cpRetry"), "click");
  PZ.ohlc("ZZZZ")[3].answer({ bars: bars(250), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  t("…when it answers, the chart mounts in place of the message", PZ.lastMount().opts.symbol === "ZZZZ" && PZ.$("cpChart").textContent.indexOf(FAILTXT) < 0 && !PZ.$("cpRetry"));

  console.log("== final review 2027-01-01 ==");
  // Important 3 · a typo while a chart shows keeps that chart (full screen and the saved prefs with it): the message
  // sits over it, the way TradingView keeps the chart when a search finds nothing
  var PK = boot({ path: "/chart/DDOG" });
  PK.ohlc("DDOG")[0].answer({ bars: bars(300), fetchedAt: "2026-12-31T23:00:00.000Z" });
  await flush();
  var canvas = PK.$("cpChart").appendChild(new El("div", { class: "tv-lightweight-charts" }));   // stands in for the library's DOM
  PK.$("cpLines").querySelectorAll(".a360-lv").forEach(function (s) { s.textContent = "48,690"; });   // DDOG's numbers
  PK.type("ZZZZ"); PK.key("Enter");
  PK.ohlc("ZZZZ")[0].answer({ error: "no data" }, 502);
  await flush();
  var over = PK.$("cpChart").querySelector(".cp-fail");
  t("a typo while DDOG shows keeps DDOG's chart: nothing disposed · the chart DOM still in the box · one mount",
    PK.log.disposes === 0 && PK.log.mounts.length === 1 && canvas.parentNode === PK.$("cpChart"), { disposes: PK.log.disposes, mounts: PK.log.mounts.length });
  t("…the message + ลองใหม่ sit over the chart (cp-fail is-over, role alert)",
    over && over.classList.contains("is-over") && over.getAttribute("role") === "alert" && over.textContent.indexOf(FAILTXT) >= 0 && PK.$("cpRetry") && over.contains(PK.$("cpRetry")), over && over.className);
  var lvKept = PK.$("cpLines").querySelectorAll(".a360-lv").map(function (s) { return s.textContent; });
  t("…the legend keeps DDOG's numbers (DDOG is what the chart still shows)", lvKept.length === 4 && lvKept.every(function (v) { return v === "48,690"; }), lvKept);
  PK.blurBox();
  t("…leaving the box shows DDOG again · the path, the title and \"เปิดล่าสุด\" stay DDOG",
    PK.$("cpSym").value === "DDOG" && PK.location.pathname === "/chart/DDOG" && PK.doc.title === "DDOG · Price Chart" && JSON.parse(PK.store.chartRecent_v1).join(",") === "DDOG",
    [PK.$("cpSym").value, PK.location.pathname, PK.doc.title, PK.store.chartRecent_v1]);
  var xBtn = over && over.querySelector(".cp-fail-x");
  t("…the message has a close button (aria-label ปิดข้อความ) that takes it away", xBtn && xBtn.getAttribute("aria-label") === "ปิดข้อความ" && (fire(xBtn, "click"), !PK.$("cpChart").querySelector(".cp-fail")));
  PK.type("ZZZZ"); PK.key("Enter");
  PK.ohlc("ZZZZ")[1].answer({ bars: [] });
  await flush();
  PK.type("AAPL"); PK.key("Enter");
  PK.ohlc("AAPL")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  t("…the next symbol that loads takes the message away and mounts (AAPL)", PK.lastMount().opts.symbol === "AAPL" && !PK.$("cpChart").querySelector(".cp-fail") && PK.log.disposes === 0);

  // Important 2 · an answer that lands while the user types never overwrites the box
  var PT = boot({ path: "/chart/DDOG" });
  PT.focusBox(); PT.type("NV");
  PT.ohlc("DDOG")[0].answer({ bars: bars(300), fetchedAt: "2026-12-31T23:00:00.000Z" });
  await flush();
  t("an answer landing while the user types leaves the box alone (still NV) · the chart still mounts DDOG",
    PT.$("cpSym").value === "NV" && PT.lastMount() && PT.lastMount().opts.symbol === "DDOG", [PT.$("cpSym").value]);
  PT.type("NVDA"); PT.key("Enter");
  t("…typing on asks NVDA (not DDOGDA)", PT.ohlc("NVDA").length === 1 && PT.log.fetches.every(function (f) { return f.url.indexOf("DDOGDA") < 0; }), PT.log.fetches.map(function (f) { return f.url; }));
  var PT2 = boot({ path: "/chart/DDOG" });
  PT2.focusBox(); PT2.type("NV"); PT2.blurBox();
  PT2.ohlc("DDOG")[0].answer({ bars: bars(300), fetchedAt: "2026-12-31T23:00:00.000Z" });
  await flush();
  t("…a box the user has left is set to the symbol that loaded (DDOG)", PT2.$("cpSym").value === "DDOG", PT2.$("cpSym").value);

  // Important 1 · a PM holding keeps its Yahoo symbol (spec: "Each keeps its providerSymbol")
  var HOLD = [{ canonicalSymbol: "BRK.B", providerSymbol: "BRK-B", isHolding: true }];
  var PP = boot({ path: "/chart", holdings: HOLD });
  t("PM holding BRK.B (Yahoo BRK-B) as the start symbol asks BRK-B, never BRK.B", PP.ohlc("BRK-B").length === 1 && PP.ohlc("BRK.B").length === 0, PP.log.fetches.map(function (f) { return f.url; }));
  PP.ohlc("BRK-B")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  t("…mounts symbol BRK.B on provider BRK-B · the path is /chart/BRK.B", PP.lastMount().opts.symbol === "BRK.B" && PP.lastMount().opts.providerSymbol === "BRK-B" && PP.location.pathname === "/chart/BRK.B",
    PP.lastMount() && [PP.lastMount().opts.symbol, PP.lastMount().opts.providerSymbol, PP.location.pathname]);
  PP.type("brk.b"); PP.key("Enter");
  t("…typing brk.b + Enter asks BRK-B too", PP.ohlc("BRK-B").length === 2 && PP.ohlc("BRK.B").length === 0, PP.log.fetches.map(function (f) { return f.url; }));
  PP.focusBox();
  var brkOpt = PP.$("cpSuggest").querySelectorAll("[role=\"option\"]").filter(function (e) { return e.getAttribute("data-key") === "BRK.B"; })[0];
  if (brkOpt) fire(brkOpt, "mousedown");
  t("…picking BRK.B from the list asks BRK-B too", brkOpt && PP.ohlc("BRK-B").length === 3 && PP.ohlc("BRK.B").length === 0, PP.log.fetches.map(function (f) { return f.url; }));
  var PP2 = boot({ path: "/chart/BRK.B", holdings: HOLD });
  t("…/chart/BRK.B with the holding asks BRK-B", PP2.ohlc("BRK-B").length === 1 && PP2.ohlc("BRK.B").length === 0, PP2.log.fetches.map(function (f) { return f.url; }));

  console.log("== fast switching (Review Focus 1) ==");
  var PS = boot({ path: "/chart/DDOG" });
  PS.type("AAPL"); PS.key("Enter");
  PS.type("MSFT"); PS.key("Enter");
  PS.ohlc("MSFT")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  PS.ohlc("AAPL")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  PS.ohlc("DDOG")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  t("a slower answer for an older pick is dropped: only MSFT mounts · AAPL / DDOG never do · the path and recent follow MSFT only",
    PS.log.mounts.length === 1 && PS.lastMount().opts.symbol === "MSFT" && PS.location.pathname === "/chart/MSFT" && JSON.parse(PS.store.chartRecent_v1).join(",") === "MSFT" && PS.$("cpSym").value === "MSFT",
    { mounts: PS.log.mounts.map(function (m) { return m.opts.symbol; }), path: PS.location.pathname, rec: PS.store.chartRecent_v1 });

  console.log("== short history (Review Focus 3) ==");
  var PT = boot({ path: "/chart/NEWCO" });
  PT.ohlc("NEWCO")[0].answer({ bars: bars(100), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  t("100 bars still mount (the arrows are the chart's job)", PT.lastMount() && PT.lastMount().opts.dailyBars.length === 100);
  var PI = boot({ path: "/chart/%5ENDX" });
  t("/chart/%5ENDX asks ^NDX (escaped in the query)", PI.log.fetches[0] && PI.log.fetches[0].url === "/api/ohlc?symbol=%5ENDX&days=1500", PI.log.fetches.map(function (f) { return f.url; }));

  console.log("== the symbol box (Review Focus 2) ==");
  t("#cpSym and #cpSuggest sit inside #cpChartCard's header (full screen shows only the card)",
    P.$("cpChartCard").contains(P.$("cpSym")) && P.$("cpChartCard").contains(P.$("cpSuggest")) && P.$("cpChartCard").querySelector(".mc-panel-head").contains(P.$("cpSym")));
  t("the box is a combobox bound to its listbox", P.$("cpSym").getAttribute("role") === "combobox" && P.$("cpSym").getAttribute("aria-controls") === "cpSuggest" && P.$("cpSuggest").getAttribute("role") === "listbox");

  console.log("== suggestions ==");
  var PL = boot({ path: "/chart", recent: ["TSLA"], holdings: [{ canonicalSymbol: "NVDA", isHolding: true }, { canonicalSymbol: "DDOG", isHolding: true }],
    bigCache: function () { return Promise.resolve({ tickers: ["AAPL", "DDOG"] }); } });
  await flush();
  PL.ohlc("TSLA")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  fire(PL.$("cpSym"), "focus");
  t("focus opens the list: groups in order with the exact labels · aria-expanded true",
    !PL.$("cpSuggest").hidden && JSON.stringify(PL.groups()) === JSON.stringify(["หุ้นใน AI Portfolio Manager", "Watchlist ของ System Daily Trading", "คริปโต", "ดัชนี", "เปิดล่าสุด"]) &&
    PL.$("cpSym").getAttribute("aria-expanded") === "true", PL.groups());
  t("…all options: DDOG NVDA · AAPL · BTC ETH · QQQ · TSLA", JSON.stringify(PL.options()) === JSON.stringify(["DDOG", "NVDA", "AAPL", "BTC", "ETH", "QQQ", "TSLA"]), PL.options());
  PL.type("dd");
  t("typing \"dd\" filters to DDOG", JSON.stringify(PL.options()) === JSON.stringify(["DDOG"]) && JSON.stringify(PL.groups()) === JSON.stringify(["หุ้นใน AI Portfolio Manager"]), PL.options());
  PL.key("ArrowDown");
  var opt0 = PL.$("cpSuggest").querySelector("[role=\"option\"]");
  t("ArrowDown highlights it (aria-selected · aria-activedescendant)", opt0.getAttribute("aria-selected") === "true" && PL.$("cpSym").getAttribute("aria-activedescendant") === opt0.id && !!opt0.id);
  var ev = PL.key("Enter");
  t("Enter opens the highlighted item (DDOG) · the list closes", PL.ohlc("DDOG").length === 1 && ev.defaultPrevented && PL.$("cpSuggest").hidden, PL.log.fetches.map(function (f) { return f.url; }));
  fire(PL.$("cpSym"), "focus");
  PL.key("Escape");
  t("Esc closes the list · aria-expanded false", PL.$("cpSuggest").hidden && PL.$("cpSym").getAttribute("aria-expanded") === "false");
  fire(PL.$("cpSym"), "focus");
  var btcOpt = PL.$("cpSuggest").querySelectorAll("[role=\"option\"]").filter(function (e) { return e.getAttribute("data-key") === "BTC"; })[0];
  var md = fire(btcOpt, "mousedown");
  t("a press on an option opens it (BTC → BTC-USD) without losing focus first", PL.ohlc("BTC-USD").length === 1 && md.defaultPrevented);

  var PN = boot({ path: "/chart/DDOG", noSnapshot: true, bigCache: function () { return Promise.resolve(null); } });
  await flush();
  fire(PN.$("cpSym"), "focus");
  t("no snapshot → the chart still opens · no PM group · BigCache null → no Watchlist group", PN.ohlc("DDOG").length === 1 && PN.groups().indexOf("หุ้นใน AI Portfolio Manager") < 0 && PN.groups().indexOf("Watchlist ของ System Daily Trading") < 0, PN.groups());
  var PX = boot({ path: "/chart/DDOG" });
  await flush();
  fire(PX.$("cpSym"), "focus");
  t("BigCache missing → no Watchlist group, no throw", PX.ok && PX.groups().indexOf("Watchlist ของ System Daily Trading") < 0 && PX.groups().indexOf("คริปโต") >= 0, PX.groups());
  var PE = boot({ path: "/chart/DDOG", bigCache: function () { return Promise.reject(new Error("idb")); } });
  await flush();
  fire(PE.$("cpSym"), "focus");
  var PE2 = boot({ path: "/chart/DDOG", bigCache: function () { throw new Error("sync"); } });
  await flush();
  t("BigCache rejecting / throwing → no Watchlist group, no throw, no unhandled rejection", PE.ok && PE2.ok && PE.groups().indexOf("Watchlist ของ System Daily Trading") < 0 && unhandled.length === 0, unhandled);

  var resolveWL;
  var PW = boot({ path: "/chart/DDOG", bigCache: function () { return new Promise(function (r) { resolveWL = r; }); } });
  PW.ohlc("DDOG")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  fire(PW.$("cpSym"), "focus");
  var before = PW.groups().slice(), nFW = PW.log.fetches.length, nMW = PW.log.mounts.length;
  resolveWL({ tickers: ["AMD", "INTC"] });
  await flush();
  t("the watchlist arriving later adds its group to the open list · the chart is not asked or mounted again",
    before.indexOf("Watchlist ของ System Daily Trading") < 0 && PW.groups().indexOf("Watchlist ของ System Daily Trading") >= 0 && PW.options().indexOf("AMD") >= 0 &&
    PW.log.fetches.length === nFW && PW.log.mounts.length === nMW, { before: before, after: PW.groups() });
  PW.setSnapshot({ portfolioHoldings: { data: [{ canonicalSymbol: "PLTR", isHolding: true }] } });
  PW.fireWin("portfolio-data-snapshot");
  t("a new snapshot (Load Latest Data) refreshes the PM group", PW.options().indexOf("PLTR") >= 0 && PW.log.fetches.length === nFW, PW.options());

  var PA = boot({ path: "/chart/DDOG", noAssetChart: true });
  PA.ohlc("DDOG")[0].answer({ bars: bars(300), fetchedAt: "2027-01-01T00:00:00.000Z" });
  await flush();
  t("no AssetChart on the page → a Thai message in the chart box, no throw", /โหลดตัววาดกราฟไม่สำเร็จ/.test(PA.$("cpChart").textContent) && unhandled.length === 0, PA.$("cpChart").textContent);

  console.log("== no money ==");
  var bad = [];
  [P, PL, PZ].forEach(function (X) {
    walkAll(X.doc.body, function (n) {
      ["title", "aria-label", "placeholder"].forEach(function (a) { var v = a === "title" ? (n.title || n.getAttribute("title") || "") : (n.getAttribute(a) || ""); if (/฿/.test(v)) bad.push(a + ": " + v); });
    });
  });
  t("no ฿ in any title / aria-label / placeholder of the rendered page", bad.length === 0, bad);

  console.log("== chart.html · routes · menu ==");
  var H = read("chart.html");
  function at(s) { return H.indexOf(s); }
  t("chart.html exists · lang th · UTF-8 · title Price Chart", /<html lang="th">/.test(H) && /<meta charset="UTF-8" \/>/.test(H) && /<title>Price Chart · AI Investment Mission Control<\/title>/.test(H));
  t("the root: <main id=\"chartPage\" class=\"asset-360 chart-page\"> (the chart card's .asset-360 rules apply)", H.indexOf('<main id="chartPage" class="asset-360 chart-page">') > 0);
  t("api-auth.js (the app password) in head, before the page script", at('src="/api-auth.js?v=20260620-auth-1"') > 0 && at('src="/api-auth.js?v=20260620-auth-1"') < at("</head>") && at('src="/api-auth.js?v=20260620-auth-1"') < at('src="/chart-page.js?v=20270101-cp-1"'));
  t("head: mission-control.css → glass-cards.css → asset.css (asset-6) → chart.css (cp-1) · big-cache + data-snapshot + foreign-sleeve",
    at("/mission-control.css?v=") > 0 && at("/mission-control.css?v=") < at("/glass-cards.css?v=") && at("/glass-cards.css?v=") < at("/asset.css?v=20270101-asset-6") &&
    at("/asset.css?v=20270101-asset-6") < at("/chart.css?v=20270101-cp-1") && at('src="/big-cache.js?v=') > 0 && at('src="/data-snapshot.js?v=') > 0 && at('src="/foreign-sleeve.js?v=') > 0);
  var order = ['src="/technical-indicators.js?v=20260617-action-priority"', 'src="/model8-rules.js?v=20261230-r17-sdt-8"', 'src="/system-trading-engine.js?v=20261230-r17-sdt-8"',
    'src="/system-trading-crypto.js?v=20261230-r17-sdt-8"', 'src="/asset-chart-model.js?v=20270101-acm-2"', 'src="/vendor/lightweight-charts/lightweight-charts.standalone.production.js?v=5.4.0"',
    'src="/asset-chart.js?v=20270101-ac-2"', 'src="/asset-chart-picker.js?v=20270101-acp-1"', 'src="/chart-symbols.js?v=20270101-cs-1"', 'src="/chart-page.js?v=20270101-cp-1"', 'src="/app-navigation.js?v=20270101-nav-57"'];
  t("body scripts in order: indicators → model8-rules → engine → crypto (r17-sdt-8) → acm-2 → LW 5.4.0 (vendored) → ac-2 → picker → cs-1 → cp-1 → nav-57",
    order.every(function (s, i) { return at(s) > at("<body") && (i === 0 || at(s) > at(order[i - 1])); }) && !/<script[^>]+src="https?:/i.test(H), order.filter(function (s) { return at(s) < 0; }));
  var vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")), rw = (vj.rewrites || []), src = rw.map(function (r) { return r.source; });
  t("vercel.json: /chart and /chart/(.*) → /chart.html, before the catch-all (which stays last)",
    rw.some(function (r) { return r.source === "/chart" && r.destination === "/chart.html"; }) && rw.some(function (r) { return r.source === "/chart/(.*)" && r.destination === "/chart.html"; }) &&
    src.indexOf("/chart") < src.length - 1 && src.indexOf("/chart/(.*)") < src.length - 1 && src[src.length - 1] === "/((?!api/.*).*)", src.slice(-5));
  var SV = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  t("server.js serves chart.html for /chart and /chart/…", /requestUrl\.pathname\.startsWith\("\/chart\/"\) \|\| requestUrl\.pathname === "\/chart"\) \{\s*\n\s*sendFile\(res, path\.join\(PUBLIC_DIR, "chart\.html"\)\);/.test(SV));
  var NAV = read("app-navigation.js");
  var mc = NAV.slice(NAV.indexOf('{ label: "Mission Control"'), NAV.indexOf('{ label: "Portfolio"'));
  t("menu: Mission Control ends with 🕯️ Price Chart right after Macro Dashboard", /\{ p: "\/market-risk", i: "🌐", t: "Macro Dashboard" \},\s*\n(?:\s*\/\/[^\n]*\n)*\s*\{ p: "\/chart", i: "🕯️", t: "Price Chart" \}\s*\n\s*\] \},/.test(mc) && (NAV.match(/\{ p: "\/chart"/g) || []).length === 1, mc);
  t("PAGE_META[\"/chart\"]: Mission Control · 🕯️ Price Chart · its subtitle",
    NAV.indexOf('"/chart": { category: "Mission Control", title: "🕯️ Price Chart", subtitle: "กราฟราคา · พิมพ์ชื่อหุ้นตัวไหนก็ได้ · ลูกศรสัญญาณ Model 8 / 7C" }') > 0);
  var np = /function normalizePath\(pathname\) \{[\s\S]*?\n {2}\}/.exec(NAV), normalizePath = null;
  try { normalizePath = vm.runInNewContext("(" + np[0] + ")"); } catch (e) { normalizePath = null; }
  t("normalizePath: /chart/DDOG → /chart · /chart/ → /chart · /chart → /chart · /charts and /asset/DDOG unchanged · / stays /",
    !!normalizePath && normalizePath("/chart/DDOG") === "/chart" && normalizePath("/chart/") === "/chart" && normalizePath("/chart") === "/chart" &&
    normalizePath("/charts") === "/charts" && normalizePath("/asset/DDOG") === "/asset/DDOG" && normalizePath("/") === "/" && normalizePath("/index.html") === "/", np && np[0]);
  var CSS = read("chart.css").replace(/\/\*[\s\S]*?\*\//g, "");
  t("chart.css: the chart takes the screen (calc(100vh - 300px), at least 420px) · the listbox has its own face · a ≤ 480px rule for the phone",
    /\.chart-page \.a360-chart-wrap \{[^}]*height: calc\(100vh - 300px\);[^}]*min-height: 420px/.test(CSS) && /\.cp-suggest \{/.test(CSS) && /\.cp-opt/.test(CSS) && /@media \(max-width: 480px\)/.test(CSS));
  t("chart.css: a message over a kept chart floats above it (absolute · z-index · its own background) · the close button has a face",
    /\.cp-fail\.is-over \{[^}]*position: absolute;[^}]*z-index:[^}]*background:/.test(CSS) && /\.cp-fail-x \{/.test(CSS));
  t("chart.css: an open list stays above the chart (z-index) · the full-screen card keeps its own height (no calc override)",
    /\.cp-suggest \{[^}]*z-index:/.test(CSS) && /\.chart-page \.a360-chart-card:fullscreen \.a360-chart-wrap,\s*\.chart-page \.a360-chart-card\.a360-fs-on \.a360-chart-wrap \{[^}]*height: auto/.test(CSS));

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
