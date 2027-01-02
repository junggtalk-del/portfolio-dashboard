// public/asset-chart.js — AssetChart.mount: the asset page's TradingView-style chart, drawn with Lightweight Charts
//   node scripts/asset-chart-mount-test.js
// Runs asset-chart.js in a vm with a stub LightweightCharts, a hand-driven fetch and a small fake DOM. What must stay
// true (2026-12-31, the user: candles + volume · 15m 1h 4h 12h D W M · full screen · the Model 7C / 8 lines):
//   · D = closed daily bars + today's unfinished bar from 15m (flagged "ยังไม่ปิด") · candles, volume on its own pane,
//     EMA12 / EMA26 / SMA200 / SMA225 from technical-indicators.js
//   · a fund with closes only: a line, no volume, timeframes other than D disabled
//   · an older answer arriving after a newer click never replaces the newer chart
//   · no bars / a failed request → a Thai message in the chart box and a way back to D — never a throw
//   · the page re-renders often: the same symbol re-attaches the same chart (no new fetch, same timeframe)
// Vendored library: lightweight-charts 5.4.0 (Apache-2.0) from the npm tarball, sha512 checked against the registry's
// dist.integrity (sha512-DElrN5H4pUYve0///f+BlhfIZpR9jrBuFp/ti+sawcJZld/0Jy3ydlBg2iDExfYUKP7qyeAkrQtlDuhlMd8LKw==).
// sha256 of dist/lightweight-charts.standalone.production.js (LF): c46c8cf0ece6dbb2c827220ac3c4f530b839766b3f87ec604c6e4a4587f48cbd
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var crypto = require("crypto");
var ROOT = path.join(__dirname, "..");
var PUB = path.join(ROOT, "public");
var LWC_SHA256 = "c46c8cf0ece6dbb2c827220ac3c4f530b839766b3f87ec604c6e4a4587f48cbd";
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 500) : "")); }
}
var unhandled = [];
process.on("unhandledRejection", function (e) { unhandled.push(String(e && e.stack || e)); });

// ---------- fake DOM
function El(tag, attrs) {
  this.tagName = String(tag).toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.listeners = {};
  this.style = {}; this.className = ""; this.innerHTML = ""; this._text = ""; this.disabled = false; this.hidden = false; this.title = "";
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
El.prototype.removeChild = function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; };
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); if (k === "id") this.id = String(v); if (k === "class") this.className = String(v); };
El.prototype.getAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; };
El.prototype.removeAttribute = function (k) { delete this.attrs[k]; };
El.prototype.hasAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); };
El.prototype.addEventListener = function (type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); };
El.prototype.removeEventListener = function (type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(function (f) { return f !== fn; }); };
El.prototype.contains = function (n) { while (n) { if (n === this) return true; n = n.parentNode; } return false; };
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
function textOf(n) { return n.textContent + " " + n.innerHTML + " " + n.children.map(textOf).join(" "); }

// ---------- stub Lightweight Charts
function stubLW(log) {
  function series(kind, opts, pane) {
    return { kind: kind, opts: Object.assign({}, opts || {}), pane: pane || 0, data: null, sets: 0, applied: [],
      setData: function (d) { this.data = d; this.sets++; },
      applyOptions: function (o) { this.applied.push(o); Object.assign(this.opts, o); },
      priceScale: function () { return { applyOptions: function () {} }; },
      // 2027-01-02 · the measure tool (chart-measure.js): series primitives + price ↔ y (y = 500 − price)
      prims: [],
      attachPrimitive: function (p) { this.prims = this.prims.concat([p]); if (p && p.attached) p.attached({ requestUpdate: function () {} }); },
      detachPrimitive: function (p) { this.prims = this.prims.filter(function (x) { return x !== p; }); if (p && p.detached) p.detached(); },
      priceToCoordinate: function (p) { return 500 - p; }, coordinateToPrice: function (y) { return 500 - y; } };
  }
  return {
    CandlestickSeries: { type: "Candlestick" }, HistogramSeries: { type: "Histogram" }, LineSeries: { type: "Line" },
    LineStyle: { Solid: 0, Dotted: 1, Dashed: 2, LargeDashed: 3 }, CrosshairMode: { Normal: 0, Magnet: 1 },
    // 2027-01-01 · the arrows: the series markers plugin (lightweight-charts 5 createSeriesMarkers)
    createSeriesMarkers: function (series, list) { var api = { series: series, markers: list || [], sets: 0, setMarkers: function (m) { this.markers = m; this.sets++; } }; (log.markerApis = log.markerApis || []).push(api); return api; },
    createChart: function (node, opts) {
      var c = { node: node, opts: opts, series: [], removed: false, crosshair: [], range: null, tsOpts: [], stretch: [],
        addSeries: function (def, o, pane) { var s = series(def.type, o, pane); this.series.push(s); return s; },
        removeSeries: function (s) { this.series = this.series.filter(function (x) { return x !== s; }); },
        subscribeCrosshairMove: function (fn) { this.crosshair.push(fn); },
        unsubscribeCrosshairMove: function (fn) { this.crosshair = this.crosshair.filter(function (f) { return f !== fn; }); },
        clicks: [],
        subscribeClick: function (fn) { this.clicks = this.clicks.concat([fn]); },
        unsubscribeClick: function (fn) { this.clicks = this.clicks.filter(function (f) { return f !== fn; }); },
        timeScale: function () { var self = this; return { setVisibleLogicalRange: function (r) { self.range = r; }, getVisibleLogicalRange: function () { return self.range; }, applyOptions: function (o) { self.tsOpts.push(o); },
          logicalToCoordinate: function (l) { return l * 10; }, coordinateToLogical: function (x) { return x / 10; } }; },
        panes: function () { var self = this; return [0, 1].map(function (i) { return { setStretchFactor: function (f) { self.stretch[i] = f; }, setHeight: function () {} }; }); },
        applyOptions: function () {},
        remove: function () { this.removed = true; }
      };
      log.charts.push(c);
      return c;
    }
  };
}

var MODEL_FILES = ["model8-rules.js", "system-trading-engine.js", "system-trading-crypto.js", "asset-chart-model.js"];

// ---------- boot a fresh page
function boot(o) {
  o = o || {};
  var log = { charts: [], fetches: [], pending: [], fsChanges: [] };
  var body = new El("body");
  var docListeners = {};
  var document = {
    body: body, documentElement: new El("html"), fullscreenElement: null, fullscreenEnabled: true,
    getElementById: function (id) { return body.querySelector("#" + id); },
    createElement: function (tag) { return new El(tag); },
    createTextNode: function (s) { var n = new El("#text"); n._text = String(s); return n; },
    addEventListener: function (type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
    removeEventListener: function (type, fn) { docListeners[type] = (docListeners[type] || []).filter(function (f) { return f !== fn; }); },
    exitFullscreen: function () { document.fullscreenElement = null; fireDoc("fullscreenchange", {}); return Promise.resolve(); }
  };
  function fireDoc(type, ev) { (docListeners[type] || []).slice().forEach(function (f) { f(ev); }); }
  var store = {};
  var window = {
    document: document,
    localStorage: { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
    getComputedStyle: function () { return { color: "rgb(203, 213, 225)", getPropertyValue: function () { return ""; } }; },
    fetch: function (url) {
      log.fetches.push(url);
      if (o.responder) {
        var r = o.responder(url);
        if (r instanceof Error) return Promise.reject(r);
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(r); } });
      }
      var d = {}; d.promise = new Promise(function (res, rej) { d.resolve = res; d.reject = rej; });
      log.pending.push({ url: url, answer: function (payload) { d.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(payload); } }); }, fail: function (e) { d.reject(e || new Error("network")); } });
      return d.promise;
    },
    LightweightCharts: stubLW(log),
    setTimeout: setTimeout, clearTimeout: clearTimeout
  };
  window.window = window;
  var ctx = vm.createContext({ window: window, document: document, console: console, Promise: Promise, setTimeout: setTimeout, clearTimeout: clearTimeout });
  // o.model: the Model 8 / 7C label's modules too (asset.html's order) — off by default, so the request counts above stay
  if (o.noMarkers) delete window.LightweightCharts.createSeriesMarkers;   // an older library build: no markers plugin
  // o.measure: chart-measure.js too (chart.html loads it before asset-chart.js · asset.html does not)
  var files = ["technical-indicators.js"].concat(o.model ? MODEL_FILES : []).concat(o.measure ? ["chart-measure.js"] : []).concat(["asset-chart.js"]);
  files.forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(PUB, f), "utf8"), ctx, { filename: f }); });
  // o.now: the page's clock (ms) — Date.now inside the page only; setNow moves it
  if (o.now != null) { ctx.__now = o.now; vm.runInContext("Date.now = function () { return __now; };", ctx); }
  return { AC: window.AssetChart, window: window, document: document, body: body, log: log, store: store, fireDoc: fireDoc,
    setNow: function (ms) { ctx.__now = ms; } };
}
var TF = ["15m", "1h", "4h", "12h", "D", "W", "M"], LK = ["ema12", "ema26", "sma200", "sma225"];
var IDS = { tf: "a360Tf", readout: "a360Readout", lines: "a360Lines", note: "a360Note", fs: "a360Fs", card: "a360ChartCard" };
function page(P, withArrows) {
  P.body.children.slice().forEach(function (c) { P.body.removeChild(c); });
  var card = new El("section", { id: "a360ChartCard", class: "gc-card gc-neutral" });
  var tf = new El("div", { id: "a360Tf" });
  TF.forEach(function (k) { tf.appendChild(new El("button", { "data-tf": k })); });
  var readout = new El("div", { id: "a360Readout" });
  var lines = new El("div", { id: "a360Lines" });
  lines.appendChild(new El("span", { class: "a360-candle-key" }));
  LK.forEach(function (k) { var b = new El("button", { "data-line": k, "aria-pressed": "true" }); b.appendChild(new El("span", { class: "a360-lv" })); lines.appendChild(b); });
  if (withArrows) lines.appendChild(new El("button", { "data-line": "arrows", "aria-pressed": "true", class: "a360-line a360-arrow-btn" }));
  var host = new El("div", { id: "a360Chart" }), note = new El("div", { id: "a360Note" }), fsb = new El("button", { id: "a360Fs" });
  [tf, readout, lines, host, note, fsb].forEach(function (c) { card.appendChild(c); });
  P.body.appendChild(card);
  return { card: card, tf: tf, readout: readout, lines: lines, host: host, note: note, fs: fsb,
    btn: function (k) { return tf.querySelector('[data-tf="' + k + '"]'); }, line: function (k) { return lines.querySelector('[data-line="' + k + '"]'); } };
}
function click(el) {
  var ev = { type: "click", target: el, preventDefault: function () {}, stopPropagation: function () {} };
  for (var n = el; n; n = n.parentNode) (n.listeners.click || []).slice().forEach(function (f) { f(ev); });
}
function flush() { return new Promise(function (r) { setImmediate(r); }).then(function () { return new Promise(function (r) { setImmediate(r); }); }); }
function seriesOf(chart, kind) { return chart.series.filter(function (s) { return s.kind === kind; }); }

var DAY = 86400000;
function dailyBars(n, lastIso) {
  var out = [], last = Date.parse(lastIso + "T00:00:00Z");
  for (var i = n - 1; i >= 0; i--) {
    var d = new Date(last - i * DAY).toISOString().slice(0, 10), c = 100 + Math.sin(i / 9) * 8 + (n - i) * 0.2;
    out.push({ date: d, open: +(c - 0.5).toFixed(2), high: +(c + 1.5).toFixed(2), low: +(c - 1.5).toFixed(2), close: +c.toFixed(2), volume: 1000000 + i });
  }
  return out;
}
var DAILY = dailyBars(300, "2026-12-29");
var S = function (iso) { return Date.parse(iso) / 1000; };
var P15 = { symbol: "PLTR", interval: "15m", gmtoffset: -18000, allDay: false, partialLast: true, bars: [
  { t: S("2026-12-30T14:30:00Z"), open: 200.5, high: 203.25, low: 199.75, close: 202.1, volume: 1500000 },
  { t: S("2026-12-30T14:45:00Z"), open: 202.1, high: 204.4, low: 201, close: 203.9, volume: 900000 }] };
function p1h(base, n) { var out = []; for (var i = 0; i < n; i++) out.push({ t: S("2026-12-29T14:30:00Z") + i * 3600, open: base + i, high: base + i + 1, low: base + i - 1, close: base + i + 0.5, volume: 10 + i }); return { interval: "1h", gmtoffset: -18000, allDay: false, partialLast: false, bars: out }; }
function opts(extra) { var o = { symbol: "PLTR", providerSymbol: "PLTR", cur: "USD", dailyBars: DAILY, closesOnly: null, ids: IDS }; for (var k in extra || {}) o[k] = extra[k]; return o; }

// ---------- the real asset page in the same vm: its #asset360 root rebuilds the chart card on every render, as the
// browser does when innerHTML is replaced (only the chart card's ids matter here)
function bootPage(o) {
  o = o || {};
  var log = { charts: [], fetches: [] }, winL = {}, docL = {};
  var body = new El("body"), root = new El("main", { id: "asset360" });
  var html = "", renders = 0;
  Object.defineProperty(root, "innerHTML", {
    get: function () { return html; },
    set: function (v) {
      html = String(v); renders++;
      root.textContent = "";
      if (html.indexOf('id="a360Chart"') < 0) return;
      var card = new El("section", { id: "a360ChartCard" });
      var tf = new El("div", { id: "a360Tf" });
      TF.forEach(function (k) { tf.appendChild(new El("button", { "data-tf": k })); });
      var lines = new El("div", { id: "a360Lines" });
      LK.forEach(function (k) { var b = new El("button", { "data-line": k }); b.appendChild(new El("span", { class: "a360-lv" })); lines.appendChild(b); });
      var host = new El("div", { id: "a360Chart" }), wait = new El("div", { class: "a360-tv-wait" });
      wait.textContent = "กำลังโหลดกราฟ…"; host.appendChild(wait); // as the page's markup has it
      [tf, new El("div", { id: "a360Readout" }), lines, host, new El("div", { id: "a360Note" }), new El("button", { id: "a360Fs" })].forEach(function (c) { card.appendChild(c); });
      // the symbol menu (2027-01-01) + its "เปิดหน้า X ›" link, read back from the markup
      if (html.indexOf('id="a360Sym"') >= 0) {
        var sel = new El("select", { id: "a360Sym" }), sm = /<option value="([^"]*)" selected>/.exec(html);
        sel.value = sm ? sm[1] : "";
        card.appendChild(sel);
      }
      var lm = /<a class="a360-sym-page" id="a360SymPage" href="([^"]*)"( hidden)?>([^<]*)<\/a>/.exec(html);
      if (lm) { var lk = new El("a", { id: "a360SymPage" }); lk.href = lm[1]; lk.hidden = !!lm[2]; lk.textContent = lm[3]; card.appendChild(lk); }
      root.appendChild(card);
    }
  });
  body.appendChild(root);
  var daily = null, dailies = [];
  var document = {
    body: body, readyState: "complete", fullscreenElement: null, fullscreenEnabled: true,
    getElementById: function (id) { return id === "asset360" ? root : body.querySelector("#" + id); },
    createElement: function (tag) { return new El(tag); },
    addEventListener: function (ty, fn) { (docL[ty] = docL[ty] || []).push(fn); }, removeEventListener: function () {},
    querySelector: function () { return null; }, querySelectorAll: function () { return []; }
  };
  var closes = [], dates = [];
  for (var i = 0; i < 260; i++) { closes.push(Math.round((100 + i * 0.3) * 100) / 100); dates.push(new Date(Date.UTC(2025, 7, 1) + i * DAY).toISOString().slice(0, 10)); }
  var snapshot = {
    assets: [{ ticker: "NVDA", canonicalSymbol: "NVDA", displaySymbol: o.displaySymbol || "NVDA", name: "NVIDIA", asset_type: "US Stock" }],
    historicalData: { NVDA: { closes: closes, dates: dates, volumes: closes.map(function () { return 1000000; }), latestClose: closes[259] } },
    technicalSignals: { NVDA: { latestClose: closes[259], latestDate: dates[259] } }, rsiSignals: {}, portfolioHoldings: { data: o.holdings || [] }, exposureMap: {}, marketRisk: {}
  };
  if (o.pltrData) { // PLTR has its own asset page (snapshot data) — its closes are 2× NVDA's
    snapshot.historicalData.PLTR = { closes: closes.map(function (c) { return c * 2; }), dates: dates, latestClose: closes[259] * 2 };
    snapshot.technicalSignals.PLTR = { latestClose: closes[259] * 2, latestDate: dates[259] };
  }
  var store = {};
  var win = {
    document: document, location: { pathname: "/asset/NVDA", hostname: "localhost", search: "" },
    addEventListener: function (ty, fn) { (winL[ty] = winL[ty] || []).push(fn); }, removeEventListener: function () {},
    localStorage: { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); } },
    getComputedStyle: function () { return { color: "rgb(203, 213, 225)" }; },
    PortfolioDataSnapshot: { read: function () { return snapshot; }, freshness: function () { return { key: "fresh", thai: "ข้อมูลสด" }; } },
    fetch: function (url) {
      log.fetches.push(url);
      if (/days=1500/.test(url)) return new Promise(function (res, rej) { daily = { url: url, res: res, rej: rej }; dailies.push(daily); });
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve(/interval=15m/.test(url) ? P15 : { bars: [] }); } });
    },
    LightweightCharts: stubLW(log),
    console: { log: function () {}, debug: function () {}, warn: function () {}, error: console.error },
    setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, Intl: Intl
  };
  win.window = win; win.self = win;
  var ctx = vm.createContext(win), ok = true;
  ["technical-indicators.js"].concat(o.model ? MODEL_FILES : []).concat(["foreign-sleeve.js", "asset-chart-picker.js", "asset-chart.js", "asset-page.js"]).forEach(function (f) {
    try { vm.runInContext(fs.readFileSync(path.join(PUB, f), "utf8"), ctx, { filename: f }); } catch (e) { ok = false; console.log("   could not run " + f + ": " + e.message); }
  });
  // sym given → the newest daily request for that provider symbol · else the newest daily request
  function pendingOf(sym) {
    if (!sym) return daily;
    for (var i = dailies.length - 1; i >= 0; i--) if (dailies[i].url.indexOf("symbol=" + encodeURIComponent(sym) + "&") >= 0) return dailies[i];
    return null;
  }
  return {
    ok: ok, win: win, doc: document, log: log, snapshot: snapshot,
    get renders() { return renders; },
    get html() { return html; },
    fire: function (ty) { (winL[ty] || []).slice().forEach(function (fn) { fn({}); }); },
    fireDoc: function (ty, ev) { (docL[ty] || []).slice().forEach(function (fn) { fn(ev || {}); }); },
    answerDaily: function (payload, sym) {
      var d = pendingOf(sym);
      if (!d) return;
      if (o.dailyFails) d.res({ ok: false, json: function () { return Promise.resolve(null); } });
      else d.res({ ok: true, json: function () { return Promise.resolve(payload); } });
    },
    failDaily: function (sym) { var d = pendingOf(sym); if (d) d.res({ ok: false, json: function () { return Promise.resolve(null); } }); }
  };
}

(async function () {
  console.log("== vendored library ==");
  var V = path.join(PUB, "vendor", "lightweight-charts");
  var js = fs.existsSync(path.join(V, "lightweight-charts.standalone.production.js")) ? fs.readFileSync(path.join(V, "lightweight-charts.standalone.production.js"), "utf8").replace(/\r\n/g, "\n") : "";
  t("lightweight-charts.standalone.production.js sha256 = the 5.4.0 tarball's (line endings ignored)", crypto.createHash("sha256").update(js, "utf8").digest("hex") === LWC_SHA256);
  t("LICENSE (Apache 2.0) and NOTICE (TradingView attribution) beside it", fs.existsSync(path.join(V, "LICENSE")) && /Apache License/.test(fs.readFileSync(path.join(V, "LICENSE"), "utf8")) && /TradingView/.test(fs.existsSync(path.join(V, "NOTICE")) ? fs.readFileSync(path.join(V, "NOTICE"), "utf8") : ""));

  console.log("== mount D with daily OHLC ==");
  var A = boot(), pg = page(A);
  t("AssetChart.mount / setTimeframe / isFullscreen / dispose exist", typeof A.AC.mount === "function" && typeof A.AC.setTimeframe === "function" && typeof A.AC.isFullscreen === "function" && typeof A.AC.dispose === "function");
  if (typeof A.AC.mount !== "function") { console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed"); process.exit(1); }
  A.AC.mount(pg.host, opts());
  await flush();
  var ch = A.log.charts[0];
  var candle = ch && seriesOf(ch, "Candlestick")[0], vol = ch && seriesOf(ch, "Histogram")[0], lineS = ch ? seriesOf(ch, "Line") : [];
  t("one chart · attribution logo on · candles + a volume histogram on pane 1 + 4 lines on pane 0", A.log.charts.length === 1 && ch.opts.layout.attributionLogo === true && !!candle && !!vol && vol.pane === 1 && lineS.length === 4 && lineS.every(function (s) { return s.pane === 0; }), ch && ch.series.map(function (s) { return s.kind + "@" + s.pane; }));
  t("before the 15m answer: candles = the 300 closed daily bars, time YYYY-MM-DD", candle.data.length === 300 && candle.data[299].time === "2026-12-29", candle && candle.data && candle.data.length);
  t("D asks for 15m bars (today's unfinished bar): /api/ohlc?symbol=PLTR&interval=15m", A.log.fetches.length === 1 && A.log.fetches[0] === "/api/ohlc?symbol=PLTR&interval=15m", A.log.fetches);
  A.log.pending[0].answer(P15);
  await flush();
  var last = candle.data[candle.data.length - 1];
  t("…once it answers: 301 candles, the last 2026-12-30 built from the 15m bars", candle.data.length === 301 && last.time === "2026-12-30" && last.open === 200.5 && last.high === 204.4 && last.low === 199.75 && last.close === 203.9, last);
  t("volume aligned with the candles, values from the bars", vol.data.length === 301 && vol.data[300].value === 2400000 && vol.data[0].value === DAILY[0].volume, vol.data && vol.data[300]);
  var closes = DAILY.map(function (b) { return b.close; }).concat([203.9]);
  var TI = A.window.AITechnicalIndicators, e12 = TI.calculateEMA(closes, 12), s225 = TI.calculateSMA(closes, 225);
  var byColor = {}; lineS.forEach(function (s) { byColor[s.opts.color] = s; });
  var sEma12 = byColor["#f59e0b"], sSma200 = byColor["#64748b"], sSma225 = byColor["#0ea5e9"];
  t("EMA12 line = technical-indicators.js on the same closes · bars without a value sent as { time } only", !!sEma12 && sEma12.data.length === 301 && sEma12.data[300].value === e12[300] && !("value" in sEma12.data[0]) && sEma12.data[11].value === e12[11], sEma12 && sEma12.data.slice(10, 12));
  t("SMA225 #0ea5e9 · SMA200 #64748b dashed · EMA26 #a855f7 · none shows a price line or last value", !!sSma225 && sSma225.data[300].value === s225[300] && !!sSma200 && sSma200.opts.lineStyle === 2 && !!byColor["#a855f7"] && lineS.every(function (s) { return s.opts.priceLineVisible === false && s.opts.lastValueVisible === false; }));
  t("candle colours up #10b981 / down #f43f5e", candle.opts.upColor === "#10b981" && candle.opts.downColor === "#f43f5e", candle.opts);
  t("zoom on load: the last ~150 bars", ch.range && ch.range.to > 300 && ch.range.from >= 140 && ch.range.from <= 160, ch.range);
  var rd = textOf(pg.readout);
  t("readout of the last bar: symbol · O H L C · Vol · \"ยังไม่ปิด\"", /PLTR/.test(rd) && /200\.50/.test(rd) && /204\.40/.test(rd) && /199\.75/.test(rd) && /203\.90/.test(rd) && /2\.4M/.test(rd) && /ยังไม่ปิด/.test(rd), rd);
  t("note under the chart: the last closed bar the system uses + the last bar is unfinished", /แท่งปิดล่าสุดที่ระบบใช้ตัดสิน 29 ธ\.ค\. 2026/.test(pg.note.textContent) && /ยังไม่ปิด/.test(pg.note.textContent), pg.note.textContent);
  t("line values in the lines bar (EMA12 shown, SMA225 a number with 301 bars)", /\d/.test(pg.line("ema12").querySelector(".a360-lv").textContent) && /\d/.test(pg.line("sma225").querySelector(".a360-lv").textContent), pg.line("ema12").querySelector(".a360-lv").textContent);
  t("the D button is the active one (aria-pressed)", pg.btn("D").getAttribute("aria-pressed") === "true" && pg.btn("1h").getAttribute("aria-pressed") === "false");
  ch.crosshair.forEach(function (f) { f({ point: { x: 10, y: 10 }, logical: 0, time: DAILY[0].date }); });
  t("crosshair on bar 0 → readout shows bar 0 (no change %)", textOf(pg.readout).indexOf(DAILY[0].open.toFixed(2)) >= 0 && !/ยังไม่ปิด/.test(textOf(pg.readout)), textOf(pg.readout));
  ch.crosshair.forEach(function (f) { f({ point: undefined, logical: undefined }); });
  t("crosshair gone → back to the last bar", /203\.90/.test(textOf(pg.readout)));

  console.log("== timeframes ==");
  var B = boot({ responder: function (url) { return /interval=1h/.test(url) ? p1h(50, 20) : /interval=15m/.test(url) ? P15 : { bars: [] }; } }), pb = page(B);
  B.AC.mount(pb.host, opts());
  await flush();
  click(pb.btn("1h"));
  await flush();
  var cB = seriesOf(B.log.charts[0], "Candlestick")[0];
  t("click 1h → /api/ohlc?symbol=PLTR&interval=1h · candles at t + 7 h (Thai time)", B.log.fetches.indexOf("/api/ohlc?symbol=PLTR&interval=1h") >= 0 && cB.data.length === 20 && cB.data[0].time === S("2026-12-29T14:30:00Z") + 25200, cB.data && cB.data[0]);
  t("time axis shows hours on 1h", B.log.charts[0].tsOpts.some(function (x) { return x.timeVisible === true; }));
  t("note on 1h: Thai time · lines from 1h bars (signals use daily bars)", /เวลาไทย/.test(pb.note.textContent) && /Model 8/.test(pb.note.textContent), pb.note.textContent);
  t("the choice is remembered (assetChart_v1 tf 1h)", JSON.parse(B.store.assetChart_v1 || "{}").tf === "1h", B.store);
  var nFetch = B.log.fetches.length;
  click(pb.btn("D")); await flush(); click(pb.btn("1h")); await flush();
  t("back to 1h within 60 s → no new 1h request (kept in memory)", B.log.fetches.filter(function (u) { return /interval=1h/.test(u); }).length === 1, B.log.fetches.slice(nFetch));
  await B.AC.setTimeframe("2h");
  t("setTimeframe of an unknown timeframe → nothing happens", B.log.fetches.length === nFetch && pb.btn("1h").getAttribute("aria-pressed") === "true");

  console.log("== out-of-order answers ==");
  var C = boot(), pc = page(C);
  C.AC.mount(pc.host, opts());
  await flush();
  C.log.pending[0].answer(P15); await flush();
  click(pc.btn("1h")); click(pc.btn("4h"));
  await flush();
  var q1h = C.log.pending.filter(function (p) { return /interval=1h/.test(p.url); })[0], q4h = C.log.pending.filter(function (p) { return /interval=4h/.test(p.url); })[0];
  var four = p1h(400, 5); four.interval = "4h";
  q4h.answer(four); await flush();
  q1h.answer(p1h(50, 20)); await flush();
  var cC = seriesOf(C.log.charts[0], "Candlestick")[0];
  t("1h then 4h clicked, 1h answers last → the chart shows the 4h bars, 4h active", cC.data.length === 5 && cC.data[0].open === 400 && pc.btn("4h").getAttribute("aria-pressed") === "true" && pc.btn("1h").getAttribute("aria-pressed") === "false", { n: cC.data.length, open: cC.data[0] && cC.data[0].open });

  console.log("== no bars / failed request ==");
  var E = boot(), pe = page(E);
  E.AC.mount(pe.host, opts({ symbol: "PTT.BK", providerSymbol: "PTT.BK" }));
  await flush(); E.log.pending[0].answer({ bars: [] }); await flush();
  t("D still shows its closed bars when the 15m answer is empty (no unfinished bar)", seriesOf(E.log.charts[0], "Candlestick")[0].data.length === 300 && !/ยังไม่ปิด/.test(pe.note.textContent));
  click(pe.btn("W")); await flush();
  E.log.pending.filter(function (p) { return /interval=1wk/.test(p.url); })[0].answer({ interval: "1wk", bars: [], error: "Yahoo request failed (429)" });
  await flush();
  var box = textOf(pe.host);
  t("W answers no bars → \"ไม่มีราคาราย สัปดาห์ ของ PTT.BK\" in the chart box", /ไม่มีราคาราย/.test(box) && /สัปดาห์/.test(box) && /PTT\.BK/.test(box), box);
  var back = pe.host.querySelectorAll("button").filter(function (b) { return /รายวัน/.test(b.textContent); })[0];
  t("…with a button back to D · the old candles cleared (nothing misleading under the message)", !!back && seriesOf(E.log.charts[0], "Candlestick")[0].data.length === 0);
  if (back) click(back);
  await flush();
  t("the button → D again, candles back, message gone", pe.btn("D").getAttribute("aria-pressed") === "true" && seriesOf(E.log.charts[0], "Candlestick")[0].data.length === 300 && !/ไม่มีราคาราย/.test(textOf(pe.host)));
  click(pe.btn("15m")); await flush();
  var p15 = E.log.pending.filter(function (p) { return /interval=15m/.test(p.url); });
  if (p15.length > 1) p15[p15.length - 1].fail(new Error("offline"));
  await flush();
  t("15m from memory (the empty answer) → the same Thai message, no request, no throw", /ไม่มีราคาราย 15 นาที ของ PTT\.BK/.test(textOf(pe.host)) && unhandled.length === 0, { box: textOf(pe.host), unhandled: unhandled });
  var E2 = boot({ responder: function (url) { return /interval=1h/.test(url) ? new Error("offline") : { bars: [] }; } }), pe2 = page(E2);
  E2.AC.mount(pe2.host, opts({ symbol: "AAA", providerSymbol: "AAA" })); await flush();
  click(pe2.btn("1h")); await flush();
  t("a request that fails → the Thai message, no throw", /ไม่มีราคาราย 1 ชม\. ของ AAA/.test(textOf(pe2.host)) && unhandled.length === 0, { box: textOf(pe2.host), unhandled: unhandled });
  click(pe2.btn("1h")); await flush();
  t("…and the failure is not remembered: clicking again asks again", E2.log.fetches.filter(function (u) { return /interval=1h/.test(u); }).length === 2, E2.log.fetches);

  console.log("== closes only (a Thai fund's NAV) ==");
  var F = boot(), pf = page(F);
  var dates = DAILY.map(function (b) { return b.date; }), cl = DAILY.map(function (b) { return b.close; });
  F.AC.mount(pf.host, opts({ symbol: "K-FUND", providerSymbol: "K-FUND", dailyBars: null, closesOnly: { dates: dates, closes: cl } }));
  await flush();
  var cF = F.log.charts[0];
  t("a price line instead of candles · no volume pane · 4 indicator lines", seriesOf(cF, "Candlestick").length === 0 && seriesOf(cF, "Histogram").length === 0 && seriesOf(cF, "Line").length === 5);
  t("timeframes other than D disabled (with a reason) · D active · no request at all", TF.filter(function (k) { return k !== "D"; }).every(function (k) { return pf.btn(k).disabled === true && pf.btn(k).title; }) && pf.btn("D").disabled === false && F.log.fetches.length === 0, F.log.fetches);
  click(pf.btn("1h")); await flush();
  t("clicking a disabled timeframe does nothing", F.log.fetches.length === 0 && pf.btn("D").getAttribute("aria-pressed") === "true");
  t("the candle key (ขึ้น / ลง) is hidden — a price line has no up / down candles", pf.lines.querySelector(".a360-candle-key").hidden === true);
  var F3 = boot({ responder: function () { return { bars: [] }; } }), pf3 = page(F3);
  F3.AC.mount(pf3.host, opts({ dailyBars: null, closesOnly: { dates: dates, closes: cl } })); await flush();
  F3.AC.mount(pf3.host, opts()); await flush();
  t("…and shown again when the same box gets candles", pf3.lines.querySelector(".a360-candle-key").hidden === false && seriesOf(F3.log.charts[F3.log.charts.length - 1], "Candlestick").length === 1);

  console.log("== re-render (same symbol) ==");
  var G = boot({ responder: function (url) { return /interval=4h/.test(url) ? Object.assign(p1h(70, 8), { interval: "4h" }) : /interval=15m/.test(url) ? P15 : { bars: [] }; } }), pg1 = page(G);
  G.AC.mount(pg1.host, opts()); await flush();
  click(pg1.btn("4h")); await flush();
  var nG = G.log.fetches.length, node = pg1.host.children[0], rangeBefore = G.log.charts[0].range;
  var pg2 = page(G);
  G.AC.mount(pg2.host, opts());
  await flush();
  t("mount again with fresh markup → same chart node moved into the new box · no new chart · no new request", G.log.charts.length === 1 && pg2.host.children[0] === node && G.log.fetches.length === nG, { charts: G.log.charts.length, fetches: G.log.fetches.slice(nG) });
  t("…timeframe kept (4h active on the new buttons) · zoom untouched · readout and note filled again", pg2.btn("4h").getAttribute("aria-pressed") === "true" && G.log.charts[0].range === rangeBefore && /PLTR/.test(textOf(pg2.readout)) && pg2.note.textContent.length > 0);
  click(pg2.btn("12h")); await flush();
  t("the new buttons work (12h asked)", G.log.fetches.some(function (u) { return /interval=12h/.test(u); }));
  G.AC.mount(page(G).host, opts({ symbol: "MSFT", providerSymbol: "MSFT" }));
  await flush();
  t("another symbol → the old chart removed, a new one built", G.log.charts.length === 2 && G.log.charts[0].removed === true && G.log.charts[1].removed === false);
  var Wt = boot({ responder: function () { return P15; } }), pw1 = page(Wt);
  function waitText(host) { var w = new El("div", { class: "a360-tv-wait" }); w.textContent = "กำลังโหลดกราฟ…"; host.appendChild(w); }
  waitText(pw1.host);
  Wt.AC.mount(pw1.host, opts()); await flush();
  t("the page's \"กำลังโหลดกราฟ…\" placeholder is replaced by the chart (the box holds only the chart)", pw1.host.children.length === 1 && pw1.host.children[0].className === "a360-tv" && !/กำลังโหลดกราฟ/.test(textOf(pw1.host)), pw1.host.children.map(function (c) { return c.className; }));
  var pw2 = page(Wt); waitText(pw2.host);
  Wt.AC.mount(pw2.host, opts()); await flush();
  t("…and again when the same chart moves into fresh markup", pw2.host.children.length === 1 && pw2.host.children[0].className === "a360-tv" && Wt.log.charts.length === 1, pw2.host.children.map(function (c) { return c.className; }));
  var G2 = boot({ responder: function () { return { bars: [] }; } }), pq = page(G2);
  G2.AC.mount(pq.host, opts({ dailyBars: null, closesOnly: { dates: dates, closes: cl } })); await flush();
  G2.AC.mount(page(G2).host, opts()); await flush();
  t("same symbol but daily OHLC arrives after a closes-only mount → rebuilt with candles", G2.log.charts.length === 2 && seriesOf(G2.log.charts[1], "Candlestick").length === 1);

  console.log("== line toggle · prefs ==");
  var H = boot({ responder: function () { return P15; } }), ph = page(H);
  H.AC.mount(ph.host, opts()); await flush();
  click(ph.line("sma200"));
  var s200 = seriesOf(H.log.charts[0], "Line").filter(function (s) { return s.opts.color === "#64748b"; })[0];
  t("click SMA200 → that series hidden (visible:false) · button aria-pressed false · saved", s200.opts.visible === false && ph.line("sma200").getAttribute("aria-pressed") === "false" && JSON.stringify(JSON.parse(H.store.assetChart_v1).hidden) === "[\"sma200\"]", { opts: s200.opts, store: H.store });
  click(ph.line("sma200"));
  t("click again → shown, saved hidden []", s200.opts.visible === true && JSON.parse(H.store.assetChart_v1).hidden.length === 0);
  var H2 = boot({ responder: function (url) { return /interval=1wk/.test(url) ? { interval: "1wk", partialLast: true, bars: [{ t: 1, date: "2026-12-21", open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }, { t: 2, date: "2026-12-28", open: 1.5, high: 2.5, low: 1, close: 2, volume: 4 }] } : P15; } }), ph2 = page(H2);
  H2.store.assetChart_v1 = JSON.stringify({ tf: "W", hidden: ["ema26"] });
  H2.AC.mount(ph2.host, opts()); await flush();
  var cH2 = seriesOf(H2.log.charts[0], "Candlestick")[0], e26 = seriesOf(H2.log.charts[0], "Line").filter(function (s) { return s.opts.color === "#a855f7"; })[0];
  t("a saved choice (W, EMA26 hidden) is where the chart opens", ph2.btn("W").getAttribute("aria-pressed") === "true" && cH2.data.length === 2 && cH2.data[1].time === "2026-12-28" && e26.opts.visible === false && ph2.line("ema26").getAttribute("aria-pressed") === "false");
  t("W with partialLast → readout says ยังไม่ปิด · lines too short say แท่งไม่พอ", /ยังไม่ปิด/.test(textOf(ph2.readout)) && /แท่งไม่พอ/.test(ph2.line("sma225").querySelector(".a360-lv").textContent), [textOf(ph2.readout), ph2.line("sma225").querySelector(".a360-lv").textContent]);

  console.log("== full screen ==");
  var K = boot({ responder: function () { return P15; } }), pk = page(K), fsLog = [];
  K.AC.mount(pk.host, opts({ onFullscreenChange: function (on) { fsLog.push(on); } })); await flush();
  click(pk.fs);
  t("no requestFullscreen (iPhone Safari) → the card becomes a fixed overlay (a360-fs-on) · isFullscreen true", pk.card.classList.contains("a360-fs-on") && K.AC.isFullscreen() === true && pk.fs.getAttribute("aria-pressed") === "true", pk.card.className);
  t("…the button's label says how to leave (no ฿)", /ออก/.test(pk.fs.getAttribute("aria-label") || "") && !/฿/.test(pk.fs.getAttribute("aria-label") || ""), pk.fs.getAttribute("aria-label"));
  K.fireDoc("keydown", { key: "Escape", type: "keydown" });
  t("Esc → overlay off · isFullscreen false · page told both times", !pk.card.classList.contains("a360-fs-on") && K.AC.isFullscreen() === false && JSON.stringify(fsLog) === "[true,false]", fsLog);
  click(pk.fs); click(pk.fs);
  t("the button twice → on then off", !pk.card.classList.contains("a360-fs-on"));
  var asked = 0;
  pk.card.requestFullscreen = function () { asked++; K.document.fullscreenElement = pk.card; K.fireDoc("fullscreenchange", {}); return Promise.resolve(); };
  click(pk.fs); await flush();
  t("requestFullscreen present → used on the card · isFullscreen true", asked === 1 && K.AC.isFullscreen() === true && !pk.card.classList.contains("a360-fs-on"));
  click(pk.fs); await flush();
  t("…the button again → exitFullscreen", K.document.fullscreenElement === null && K.AC.isFullscreen() === false);
  pk.card.requestFullscreen = function () { return Promise.reject(new Error("not allowed in this frame")); };
  click(pk.fs); await flush();
  t("requestFullscreen refused (iframe) → falls back to the overlay", pk.card.classList.contains("a360-fs-on") && unhandled.length === 0, unhandled);
  K.AC.dispose();
  t("dispose → chart removed · overlay class cleared", K.log.charts[0].removed === true && !pk.card.classList.contains("a360-fs-on"));
  // 2027-01-01 symbol menu: picking another symbol rebuilds the chart inside the same card — full screen must survive it
  var Kp = boot({ responder: function () { return P15; } }), pkp = page(Kp);
  Kp.AC.mount(pkp.host, opts()); await flush();
  click(pkp.fs);
  Kp.AC.mount(pkp.host, opts({ symbol: "BTCUSD", providerSymbol: "BTC-USD" })); await flush();
  t("overlay full screen + mount another symbol → new chart, card still a360-fs-on, isFullscreen true, button says leave", Kp.log.charts.length === 2 && Kp.log.charts[0].removed === true && pkp.card.classList.contains("a360-fs-on") && Kp.AC.isFullscreen() === true && pkp.fs.getAttribute("aria-pressed") === "true", { charts: Kp.log.charts.length, cls: pkp.card.className });
  Kp.fireDoc("keydown", { key: "Escape", type: "keydown" });
  t("…Esc after the pick still leaves the overlay", !pkp.card.classList.contains("a360-fs-on") && Kp.AC.isFullscreen() === false, pkp.card.className);

  console.log("== odd input ==");
  var X = boot({ responder: function () { return { bars: [] }; } }), px = page(X);
  X.AC.mount(px.host, opts({ symbol: "<img src=x onerror=alert(1)>", providerSymbol: "BAD" })); await flush();
  t("the symbol is escaped in the readout (no markup from a URL parameter)", !/<img/i.test(px.readout.innerHTML) && /&lt;img/.test(px.readout.innerHTML), px.readout.innerHTML);
  var Y = boot(), py = page(Y);
  Y.AC.mount(py.host, opts({ symbol: "NONE", providerSymbol: "NONE", dailyBars: null, closesOnly: null }));
  await flush();
  t("no price data at all → a Thai message, no request, no throw", /ยังไม่มีราคา/.test(textOf(py.host)) && Y.log.fetches.length === 0, textOf(py.host));
  var Wn = boot(); delete Wn.window.LightweightCharts; var pw = page(Wn);
  Wn.AC.mount(pw.host, opts());
  t("library missing → a Thai message instead of a chart, no throw", /กราฟ/.test(textOf(pw.host)) && Wn.log.charts.length === 0, textOf(pw.host));
  // final review (2026-12-31): D judges "closed" at the payload's fetchedAt (the engine's rule), and a payload a cutoff
  // has passed since is asked again once — a tab left open overnight must not show a mid-day bar as the system's close
  console.log("== stale daily payload ==");
  var R = boot(), pr = page(R);
  R.AC.mount(pr.host, opts({ symbol: "BTC-USD", providerSymbol: "BTC-USD", dailyBars: dailyBars(300, "2019-12-31"), dailyFetchedAt: "2019-12-31T12:00:00.000Z" }));
  await flush();
  var candR = seriesOf(R.log.charts[0], "Candlestick")[0];
  t("payload fetched mid-day 31 Dec 2019 → 31 Dec not drawn as closed · note says 30 ธ.ค. 2019", candR.data[candR.data.length - 1].time === "2019-12-30" && /30 ธ\.ค\. 2019/.test(pr.note.textContent), [candR.data[candR.data.length - 1].time, pr.note.textContent]);
  var askR = R.log.pending.filter(function (p) { return /days=1500/.test(p.url) && !/interval=/.test(p.url); });
  t("…a cutoff has passed since fetchedAt → the daily payload is asked again, once", askR.length === 1 && /symbol=BTC-USD/.test(askR[0].url), R.log.fetches);
  askR[0].answer({ bars: dailyBars(301, "2020-01-01"), fetchedAt: "2020-01-02T00:05:00.000Z" });
  await flush();
  t("…the fresh answer redraws D: closed bars to 1 Jan 2020 · note says 1 ม.ค. 2020", candR.data[candR.data.length - 1].time === "2020-01-01" && /1 ม\.ค\. 2020/.test(pr.note.textContent), [candR.data[candR.data.length - 1].time, pr.note.textContent]);
  R.AC.mount(page(R).host, opts({ symbol: "BTC-USD", providerSymbol: "BTC-USD", dailyBars: dailyBars(300, "2019-12-31"), dailyFetchedAt: "2019-12-31T12:00:00.000Z" }));
  await flush();
  t("…a page re-render with the old payload keeps the fresh one (no new request, same chart)", R.log.fetches.filter(function (u) { return /days=1500/.test(u); }).length === 1 && R.log.charts.length === 1 && /1 ม\.ค\. 2020/.test(R.document.getElementById("a360Note").textContent), R.log.fetches);

  // 2027-01-01 (the user: "หน้ากราฟ อยากให้ขึ้นข้อมูลตาม model8 ของฉันด้วย … เห็นเป็นสัญลักษณ์ก็ได้ … BTC ETH จะเป็น model7c"):
  // one chip after "SYM · TF" — the zone on the closed daily bars (AssetChartModel), QQQ asked once for the half lot
  console.log("== Model 8 / 9 chip ==");
  var N0 = boot(), pn0 = page(N0);
  N0.AC.mount(pn0.host, opts()); await flush();
  t("no model module on the page → no chip, no QQQ request, the chart as before", !/a360-mz/.test(pn0.readout.innerHTML) && N0.log.fetches.every(function (u) { return !/QQQ/.test(u); }) && /PLTR · D/.test(pn0.readout.innerHTML), N0.log.fetches);
  function chipOf(h) { var m = /<span class="a360-mz is-([a-z]+)" title="([^"]*)"><b>([^<]+)<\/b> ([^<]+)<\/span>/.exec(h || ""); return m ? { tone: m[1], title: m[2], tag: m[3], text: m[4] } : null; }
  function qqqAsks(lg) { return lg.fetches.filter(function (u) { return /symbol=QQQ&days=1500/.test(u); }).length; }
  function rngT(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
  function pathT(seed, n) { var r = rngT(seed), c = 100, drift = 0, out = []; for (var i = 0; i < n; i++) { if (i % 40 === 0) drift = (r() - 0.5) * 0.012; if (i > n - 30 && i % 6 === 0) drift = (r() - 0.5) * 0.03; c = Math.max(1, c * (1 + drift + (r() - 0.5) * 0.03)); out.push(Math.round(c * 100) / 100); } return out; }
  var WD = (function () { var out = [], t0 = Date.parse("2026-12-29T00:00:00Z"); for (var ms = t0; out.length < 400; ms -= DAY) { var wd = new Date(ms).getUTCDay(); if (wd !== 0 && wd !== 6) out.unshift(new Date(ms).toISOString().slice(0, 10)); } return out; })();
  function barsT(cl) { return WD.map(function (d, i) { return { date: d, open: cl[i], high: cl[i] * 1.01, low: cl[i] * 0.99, close: cl[i], volume: 1000 }; }); }
  var FRESH = new Date(Date.now() - 1000).toISOString();   // a fresh payload (no cutoff since) — every bar to 29 Dec is final
  var QQQP = { bars: barsT(WD.map(function (_, i) { return Math.round((300 + i * 0.5) * 100) / 100; })), fetchedAt: FRESH };
  var K = boot({ model: true }), pk = page(K), ACM = K.window.AssetChartModel, hs = null;
  // a stock whose half lot is open on day 1–3 with QQQ above its SMA 150 (found with the module itself)
  for (var sd = 1; ACM && sd <= 400 && !hs; sd++) {
    var cb = barsT(pathT(sd, 400)), at = Date.parse(FRESH);
    var wq = ACM.badgeOf({ symbol: "X", bars: cb, asOf: at, qqq: { bars: QQQP.bars, asOf: at } }), nq = ACM.badgeOf({ symbol: "X", bars: cb, asOf: at, qqq: null });
    if (wq && wq.kind === "HALF" && nq && nq.kind && nq.kind !== "HALF") hs = { bars: cb, zone: nq };
  }
  t("the label's modules run in the page's window (AssetChartModel) · a half-lot stock found for the checks below", !!ACM && !!hs);
  K.AC.mount(pk.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  var c0 = chipOf(pk.readout.innerHTML);
  t("stock mount → one QQQ daily request · the chip right after \"NVDA · D\": M8 + the zone while QQQ is unanswered · hover: QQQ unknown",
    qqqAsks(K.log) === 1 && c0 && c0.tag === "M8" && c0.text === hs.zone.icon + " " + hs.zone.label && c0.tone === hs.zone.tone && /QQQ: ยังไม่รู้/.test(c0.title) &&
    pk.readout.innerHTML.indexOf('<b class="a360-rd-sym">NVDA · D</b><span class="a360-mz') === 0, { fetches: K.log.fetches, chip: c0, rd: pk.readout.innerHTML.slice(0, 120) });
  K.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0].answer(QQQP);
  await flush();
  var c1 = chipOf(pk.readout.innerHTML);
  t("…QQQ answers (above its SMA 150) → the chip turns ◑ ครึ่งไม้ (tone half) · the hover no longer says QQQ unknown", c1 && c1.tag === "M8" && c1.text === "◑ ครึ่งไม้" && c1.tone === "half" && !/ยังไม่รู้/.test(c1.title), c1);
  K.AC.setTimeframe("1h"); await flush();
  var a1h = K.log.pending.filter(function (p) { return /interval=1h/.test(p.url); })[0];
  if (a1h) a1h.answer(p1h(200, 30));
  await flush();
  t("…on 1h the chip stays — the label is always the closed daily bars (NVDA · 1h ◑ ครึ่งไม้)", /NVDA · 1h/.test(pk.readout.innerHTML) && (chipOf(pk.readout.innerHTML) || {}).text === "◑ ครึ่งไม้", pk.readout.innerHTML.slice(0, 200));
  K.AC.setTimeframe("D"); await flush();
  t("…no ฿ and no raw markup in the hover text", !/฿/.test(pk.readout.innerHTML) && !/[<>]/.test(c1.title));
  K.AC.mount(page(K).host, opts({ symbol: "BTCUSD", providerSymbol: "BTC-USD", dailyBars: dailyBars(300, "2026-12-29"), dailyFetchedAt: FRESH }));
  await flush();
  var cB = chipOf(K.document.getElementById("a360Readout").innerHTML);
  t("BTC mount → tag M9 · no new QQQ request (BTC / ETH are Model 9) · its hover names SMA200 and no QQQ", cB && cB.tag === "M9" && qqqAsks(K.log) === 1 && /SMA200/.test(cB.title) && !/QQQ/.test(cB.title), { chip: cB, q: qqqAsks(K.log) });
  K.AC.mount(page(K).host, opts({ symbol: "PLTR", providerSymbol: "PLTR", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  t("another stock in the same visit → QQQ is not asked again (kept for the page's life) · its chip uses it at once", qqqAsks(K.log) === 1 && (chipOf(K.document.getElementById("a360Readout").innerHTML) || {}).text === "◑ ครึ่งไม้", K.log.fetches);
  K.AC.mount(page(K).host, opts({ symbol: "<img src=x>", providerSymbol: "X", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  t("a symbol with markup → escaped in the head, never inside the chip", K.document.getElementById("a360Readout").innerHTML.indexOf("<img") < 0 && !!chipOf(K.document.getElementById("a360Readout").innerHTML));

  var KB = boot({ model: true }), pkb = page(KB);
  KB.AC.mount(pkb.host, opts({ symbol: "ETH-USD", providerSymbol: "ETH-USD", dailyBars: dailyBars(300, "2026-12-29"), dailyFetchedAt: FRESH }));
  await flush();
  t("a visit that opens on ETH (nothing cached) → M9 chip and no QQQ request at all", (chipOf(pkb.readout.innerHTML) || {}).tag === "M9" && qqqAsks(KB.log) === 0, KB.log.fetches);

  var KF = boot({ model: true }), pkf = page(KF);
  KF.AC.mount(pkf.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  KF.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0].fail();
  await flush();
  var cf = chipOf(pkf.readout.innerHTML);
  t("QQQ request fails → the zone stays, the hover says QQQ unknown, no throw", cf && cf.text === hs.zone.icon + " " + hs.zone.label && /QQQ: ยังไม่รู้/.test(cf.title), cf);
  KF.AC.mount(page(KF).host, opts({ symbol: "PLTR", providerSymbol: "PLTR", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  t("…the next stock asks QQQ again (a failure is not kept)", qqqAsks(KF.log) === 2, KF.log.fetches);

  var KS = boot({ model: true }), pks = page(KS), upB = barsT(WD.map(function (_, i) { return 50 + i * 0.4; }));
  KS.AC.mount(pks.host, opts({ symbol: "PLTR", providerSymbol: "PLTR", dailyBars: upB, dailyFetchedAt: "2026-12-29T12:00:00.000Z" }));
  await flush();
  var s0 = chipOf(pks.readout.innerHTML), askS = KS.log.pending.filter(function (p) { return /symbol=PLTR&days=1500/.test(p.url); });
  t("stale daily payload: the chip ▲ ซื้อ on the closes final at its fetchedAt · the chart asks the daily payload again once", s0 && s0.text === "▲ ซื้อ" && s0.tone === "buy" && askS.length === 1, { chip: s0, fetches: KS.log.fetches });
  askS[0].answer({ bars: upB.concat([{ date: "2026-12-30", open: 1, high: 1, low: 1, close: 1, volume: 1 }]), fetchedAt: "2026-12-31T00:00:00.000Z" });
  await flush();
  var s1 = chipOf(pks.readout.innerHTML);
  t("…the fresh payload (30 Dec crashes under SMA 225) → the chip is recomputed: ▼ ขาย (tone sell)", s1 && s1.text === "▼ ขาย" && s1.tone === "sell", s1);

  // final review (2027-01-01) I1: a tab left open past 22:00 UTC — the daily refresh brought the cross day, but the QQQ
  // copy (fetched before the cutoff) stopped a day short, so the chip said the zone + "QQQ unknown" while /model8 said HALF
  var half1 = null;
  for (var sd1 = 1; sd1 <= 2000 && !half1; sd1++) {
    var cb1 = barsT(pathT(sd1, 400)), atF = Date.parse("2026-12-29T22:30:00Z");
    var full = ACM.badgeOf({ symbol: "X", bars: cb1, asOf: atF, qqq: { bars: QQQP.bars, asOf: atF } });
    if (full && full.kind === "HALF" && full.day === 1) half1 = cb1;
  }
  t("(a stock whose half lot opens on the 29 Dec close — found with the module)", !!half1);
  var KR = boot({ model: true, now: Date.parse("2026-12-29T23:00:00Z") }), pkr = page(KR);
  KR.AC.mount(pkr.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: half1, dailyFetchedAt: "2026-12-29T12:00:00.000Z" }));
  await flush();
  KR.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0].answer({ bars: QQQP.bars.slice(0, -1), fetchedAt: "2026-12-29T12:00:00.000Z" });
  await flush();
  var r0 = chipOf(pkr.readout.innerHTML);
  KR.log.pending.filter(function (p) { return /symbol=NVDA&days=1500/.test(p.url); })[0].answer({ bars: half1, fetchedAt: "2026-12-29T22:30:00.000Z" });
  await flush();
  var qAfter = KR.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); });
  t("tab open past 22:00 UTC: the daily refresh brings the cross day → QQQ (fetched before the cutoff) is asked again once",
    r0 && r0.text.indexOf("ครึ่งไม้") < 0 && qAfter.length === 2, { before: r0, qqqAsks: qAfter.length });
  if (qAfter[1]) qAfter[1].answer({ bars: QQQP.bars, fetchedAt: "2026-12-29T22:40:00.000Z" });
  await flush();
  var r1 = chipOf(pkr.readout.innerHTML);
  t("…its answer reaches 29 Dec → the chip says ◑ ครึ่งไม้, as /model8 does on the same closes", r1 && r1.text === "◑ ครึ่งไม้" && r1.tone === "half", r1);

  // re-graded from the review's minor 1: a saved timeframe other than D never refreshed the daily closes → the chip kept
  // an old day on 1h until the user went back to D
  var KT = boot({ model: true }), pkt = page(KT);
  KT.store.assetChart_v1 = JSON.stringify({ tf: "1h", hidden: [] });
  KT.AC.mount(pkt.host, opts({ symbol: "PLTR", providerSymbol: "PLTR", dailyBars: upB, dailyFetchedAt: "2026-12-29T12:00:00.000Z" }));
  await flush();
  var askT = KT.log.pending.filter(function (p) { return /symbol=PLTR&days=1500/.test(p.url); });
  t("saved timeframe 1h + a stale daily payload → the daily payload is still asked again", /PLTR · 1h/.test(pkt.readout.innerHTML) && askT.length === 1, KT.log.fetches);
  if (askT[0]) askT[0].answer({ bars: upB.concat([{ date: "2026-12-30", open: 1, high: 1, low: 1, close: 1, volume: 1 }]), fetchedAt: "2026-12-31T00:00:00.000Z" });
  await flush();
  var t1 = chipOf(pkt.readout.innerHTML);
  t("…and the chip on 1h follows the fresh closes (▼ ขาย)", /PLTR · 1h/.test(pkt.readout.innerHTML) && t1 && t1.text === "▼ ขาย", t1);

  // 2027-01-01 (the user: "เอาส่วนของ price chart ขึ้นมาเป็นเมนูใหม่ … จะมาใช้ที่นี่ ไม่ใช่ tradingview แล้ว" · "ทำ 1 + 2"):
  // arrows on the candles = /model8's day-one events (stocks) or the crypto card's (BTC / ETH) — AssetChartModel.markersOf,
  // drawn with the vendored createSeriesMarkers, placed by AssetChart.data.marksFor
  console.log("== arrows (2027-01-01 · /chart) ==");
  function lastApi(lg) { var a = lg.markerApis || []; return a.length ? a[a.length - 1] : null; }
  function jsq(v) { return JSON.stringify(v); }
  var at0 = Date.parse(FRESH);
  var A1 = boot({ model: true }), pa1 = page(A1, true), ACM1 = A1.window.AssetChartModel, D1 = A1.AC.data;
  var moCalls = 0, realMO = ACM1.markersOf;
  ACM1.markersOf = function (inp) { moCalls++; return realMO(inp); };
  A1.AC.mount(pa1.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  var cb1 = D1.toChartBars("D", D1.finalDaily(hs.bars, at0, false));
  var noQ = D1.marksFor("D", cb1, realMO({ symbol: "NVDA", provider: "NVDA", bars: hs.bars, asOf: at0, qqq: null }), ACM1.ARROW);
  var mk1 = lastApi(A1.log), cand1 = seriesOf(A1.log.charts[0], "Candlestick")[0];
  t("D draws the arrows: one marker API on the candle series · markers = marksFor(D, bars, markersOf) · more than 0",
    (A1.log.markerApis || []).length === 1 && mk1.series === cand1 && noQ.length > 0 && jsq(mk1.markers) === jsq(noQ), { apis: (A1.log.markerApis || []).length, got: mk1 && mk1.markers.slice(-3), want: noQ.slice(-3) });
  t("…QQQ still unanswered: no half arrows · the arrows button's title says QQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้",
    noQ.every(function (m) { return m.kind !== "HALF" && m.kind !== "HALFSELL"; }) && /QQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้/.test(pa1.line("arrows").title), pa1.line("arrows").title);
  t("…the D note says what the arrows are (/model8's day one)", /ลูกศร = สัญญาณวันแรกแบบหน้า \/model8/.test(pa1.note.textContent), pa1.note.textContent);
  A1.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0].answer(QQQP);
  await flush();
  var withQ = D1.marksFor("D", cb1, realMO({ symbol: "NVDA", provider: "NVDA", bars: hs.bars, asOf: at0, qqq: { bars: QQQP.bars, asOf: at0 } }), ACM1.ARROW);
  t("QQQ arriving later adds the half arrows: markers recomputed with QQQ · a HALF among them · the title no longer says QQQ unknown",
    jsq(lastApi(A1.log).markers) === jsq(withQ) && withQ.some(function (m) { return m.kind === "HALF"; }) && !/ยังไม่รู้/.test(pa1.line("arrows").title), { got: lastApi(A1.log).markers.slice(-3), title: pa1.line("arrows").title });
  var hm = withQ.filter(function (m) { return m.kind === "HALF"; })[0], hi = cb1.map(function (b) { return b.time; }).indexOf(hm.time), AH = ACM1.ARROW.HALF;
  A1.log.charts[0].crosshair.forEach(function (f) { f({ point: { x: 1, y: 1 }, logical: hi }); });
  t("the readout names the arrow on the cursor bar: <span class=\"a360-rd-mark is-half\">◑ ครึ่งไม้ · Model 8</span>",
    pa1.readout.innerHTML.indexOf('<span class="a360-rd-mark is-' + AH.tone + '">' + AH.icon + " " + AH.label + " · Model 8</span>") > 0, pa1.readout.innerHTML.slice(-260));
  A1.log.charts[0].crosshair.forEach(function (f) { f({}); });
  click(pa1.line("arrows"));
  t("the arrows toggle hides and remembers: markers [] · prefs hidden has \"arrows\" · button aria-pressed false",
    lastApi(A1.log).markers.length === 0 && JSON.parse(A1.store.assetChart_v1 || "{}").hidden.indexOf("arrows") >= 0 && pa1.line("arrows").getAttribute("aria-pressed") === "false", { m: lastApi(A1.log).markers.length, prefs: A1.store.assetChart_v1 });
  var A2 = boot({ model: true }), pa2 = page(A2, true);
  A2.store.assetChart_v1 = A1.store.assetChart_v1;
  A2.AC.mount(pa2.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  t("…a fresh visit with that pref starts with no arrows (button off)", (A2.log.markerApis || []).length === 1 && lastApi(A2.log).markers.length === 0 && pa2.line("arrows").getAttribute("aria-pressed") === "false", { apis: (A2.log.markerApis || []).length });
  click(pa1.line("arrows"));
  t("…clicking again brings them back", jsq(lastApi(A1.log).markers) === jsq(withQ) && pa1.line("arrows").getAttribute("aria-pressed") === "true");
  // final review 2027-01-01: a 24-hour pair that is not BTC / ETH has no model here — no chip, no arrows, no QQQ
  var AS = boot({ model: true }), pas = page(AS, true);
  AS.AC.mount(pas.host, opts({ symbol: "SOL-USD", providerSymbol: "SOL-USD", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  t("SOL-USD → no chip · no arrows · no QQQ request · the arrows button says this asset has no signal · no arrows sentence in the note",
    !chipOf(pas.readout.innerHTML) && lastApi(AS.log) && lastApi(AS.log).markers.length === 0 && qqqAsks(AS.log) === 0 &&
    /ไม่มีสัญญาณสำหรับสินทรัพย์นี้ — Model 8 ใช้กับหุ้น · Model 9 ใช้กับ BTC \/ ETH/.test(pas.line("arrows").title) && !/ลูกศร =/.test(pas.note.textContent),
    { chip: chipOf(pas.readout.innerHTML), m: lastApi(AS.log) && lastApi(AS.log).markers.length, q: qqqAsks(AS.log), title: pas.line("arrows").title, note: pas.note.textContent });
  A1.AC.setTimeframe("1h"); await flush();
  var a1h1 = A1.log.pending.filter(function (p) { return /interval=1h/.test(p.url); })[0];
  if (a1h1) a1h1.answer(p1h(200, 30));
  await flush();
  t("intraday (1h): no arrows · the button's title says arrows show on D / W / M · the note names Model 8 / 9 (no 7C)", lastApi(A1.log).markers.length === 0 && /ลูกศรแสดงบนกราฟรายวัน สัปดาห์ และเดือน/.test(pa1.line("arrows").title) &&
    /สัญญาณ Model 8 \/ 9 ใช้แท่งรายวัน/.test(pa1.note.textContent) && !/7C/.test(pa1.note.textContent), { m: lastApi(A1.log).markers.length, title: pa1.line("arrows").title });
  var wPay = { bars: hs.bars.filter(function (b) { return new Date(b.date + "T00:00:00Z").getUTCDay() === 1; }) };
  A1.AC.setTimeframe("W"); await flush();
  var aW = A1.log.pending.filter(function (p) { return /interval=1wk/.test(p.url); })[0];
  if (aW) aW.answer(wPay);
  await flush();
  var wantW = D1.marksFor("W", D1.toChartBars("W", wPay), realMO({ symbol: "NVDA", provider: "NVDA", bars: hs.bars, asOf: at0, qqq: { bars: QQQP.bars, asOf: at0 } }), ACM1.ARROW);
  t("W: arrows on the week bars (marksFor W) · every one on a Monday bar", wantW.length > 0 && jsq(lastApi(A1.log).markers) === jsq(wantW) &&
    wantW.every(function (m) { return new Date(m.time + "T00:00:00Z").getUTCDay() === 1; }), { got: lastApi(A1.log).markers.length, want: wantW.length });
  A1.AC.setTimeframe("D"); await flush();
  t("…back to D → the day arrows again", jsq(lastApi(A1.log).markers) === jsq(withQ));
  A1.AC.mount(page(A1, true).host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  t("markersOf is not re-run on a timeframe switch or a re-mount of the same data (2 runs: before / after QQQ)", moCalls === 2, moCalls);
  var paB = page(A1, true);
  A1.AC.mount(paB.host, opts({ symbol: "BTCUSD", providerSymbol: "BTC-USD", dailyBars: dailyBars(300, "2026-12-29"), dailyFetchedAt: FRESH }));
  await flush();
  var bB = dailyBars(300, "2026-12-29"), wantB = D1.marksFor("D", D1.toChartBars("D", D1.finalDaily(bB, at0, true)), realMO({ symbol: "BTCUSD", provider: "BTC-USD", bars: bB, asOf: at0, qqq: { bars: QQQP.bars, asOf: at0 } }), ACM1.ARROW);
  t("BTC: the crypto card's arrows (Model 9) · the note says แบบการ์ดคริปโต · the button says Model 9 แบบการ์ดคริปโต", jsq(lastApi(A1.log).markers) === jsq(wantB) && /ลูกศร = สัญญาณวันแรกแบบการ์ดคริปโต/.test(A1.document.getElementById("a360Note").textContent) &&
    /ลูกศรสัญญาณ Model 9 แบบการ์ดคริปโต/.test(paB.line("arrows").title) && !/7C/.test(paB.line("arrows").title) &&
    !/7C/.test(A1.document.getElementById("a360Note").textContent) &&
    wantB.every(function (m) { return m.model === "9"; }), { title: paB.line("arrows").title, got: lastApi(A1.log).markers.length, want: wantB.length, note: A1.document.getElementById("a360Note").textContent });

  var A3 = boot({ model: true }), pa3 = page(A3, true);
  A3.AC.mount(pa3.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  A3.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0].fail();
  await flush();
  t("QQQ request fails → no half arrows · the title says QQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้", jsq(lastApi(A3.log).markers) === jsq(noQ) && /QQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้/.test(pa3.line("arrows").title), pa3.line("arrows").title);

  var A4 = boot({ model: true }), pa4 = page(A4, true);
  A4.AC.mount(pa4.host, opts({ symbol: "PLTR", providerSymbol: "PLTR", dailyBars: upB, dailyFetchedAt: "2026-12-29T12:00:00.000Z" }));
  await flush();
  var m4a = lastApi(A4.log).markers.slice(), ask4 = A4.log.pending.filter(function (p) { return /symbol=PLTR&days=1500/.test(p.url); });
  var upB2 = upB.concat([{ date: "2026-12-30", open: 1, high: 1, low: 1, close: 1, volume: 1 }]), at4 = Date.parse("2026-12-31T00:00:00.000Z");
  if (ask4[0]) ask4[0].answer({ bars: upB2, fetchedAt: "2026-12-31T00:00:00.000Z" });
  await flush();
  var want4 = D1.marksFor("D", D1.toChartBars("D", D1.finalDaily(upB2, at4, false)), realMO({ symbol: "PLTR", provider: "PLTR", bars: upB2, asOf: at4, qqq: null }), ACM1.ARROW);
  t("refreshDaily recomputes arrows (a tab left open past a cutoff): the fresh closes add SELL on 30 Dec",
    m4a.every(function (m) { return m.time !== "2026-12-30"; }) && jsq(lastApi(A4.log).markers) === jsq(want4) &&
    want4.some(function (m) { return m.time === "2026-12-30" && m.kind === "SELL"; }), { before: m4a.slice(-2), got: lastApi(A4.log).markers.slice(-2) });

  var A5 = boot({ model: true, noMarkers: true }), pa5 = page(A5, true), e5 = null;
  try { A5.AC.mount(pa5.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH })); await flush(); } catch (e) { e5 = e; }
  t("no createSeriesMarkers in the library → the chart draws, no arrows, no throw", !e5 && !(A5.log.markerApis || []).length && seriesOf(A5.log.charts[0], "Candlestick")[0].data.length > 0, String(e5));
  var A6 = boot(), pa6 = page(A6, true), e6 = null;
  try { A6.AC.mount(pa6.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH })); await flush(); } catch (e) { e6 = e; }
  t("no model module on the page → the marker API is there but empty · no throw", !e6 && (A6.log.markerApis || []).length === 1 && lastApi(A6.log).markers.length === 0, String(e6));

  // Task 5 (real data, 2027-01-01): BTC's 1,500 days take ~0.6 s to replay — in a browser the candles paint first, the
  // arrows follow one frame later (requestAnimationFrame → a task); a switch meanwhile drops the old symbol's work
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var A7 = boot({ model: true }), pa7 = page(A7, true), rafs = [];
  A7.window.requestAnimationFrame = function (f) { rafs.push(f); return rafs.length; };
  var moc7 = 0, mo7 = A7.window.AssetChartModel.markersOf;
  A7.window.AssetChartModel.markersOf = function (inp) { moc7++; return mo7(inp); };
  A7.AC.mount(pa7.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  var c7 = seriesOf(A7.log.charts[0], "Candlestick")[0];
  t("with frames: the mount draws the candles at once · no arrows worked out yet · one frame asked · the chip is there",
    c7.data && c7.data.length > 0 && moc7 === 0 && lastApi(A7.log).markers.length === 0 && rafs.length === 1 && /a360-mz/.test(pa7.readout.innerHTML), { moc: moc7, rafs: rafs.length });
  rafs.splice(0).forEach(function (f) { f(); });
  await wait(5);
  t("…after that frame (+ a task): the arrows = marksFor(D, bars, markersOf) · the title says QQQ unknown", moc7 === 1 && JSON.stringify(lastApi(A7.log).markers) === JSON.stringify(noQ) &&
    /QQQ: ยังไม่รู้ราคา/.test(pa7.line("arrows").title), { moc: moc7, n: lastApi(A7.log).markers.length });
  A7.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0].answer(QQQP);
  await flush();
  t("…QQQ answering asks one more frame (no work in the answer itself)", rafs.length === 1 && moc7 === 1, { rafs: rafs.length, moc: moc7 });
  rafs.splice(0).forEach(function (f) { f(); });
  await wait(5);
  t("…which brings the half arrows", JSON.stringify(lastApi(A7.log).markers) === JSON.stringify(withQ) && moc7 === 2);
  var apiN = lastApi(A7.log);
  A7.AC.mount(page(A7, true).host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars.slice(0, -1), dailyFetchedAt: FRESH }));
  var apiN2 = lastApi(A7.log);
  A7.AC.mount(page(A7, true).host, opts({ symbol: "BTCUSD", providerSymbol: "BTC-USD", dailyBars: dailyBars(300, "2026-12-29"), dailyFetchedAt: FRESH }));
  rafs.splice(0).forEach(function (f) { f(); });
  await wait(5);
  t("a switch before the frame runs: the dropped chart's work is skipped · only BTC's arrows are worked out, on BTC's chart",
    apiN2 !== apiN && apiN2.markers.length === 0 && JSON.stringify(lastApi(A7.log).markers) === JSON.stringify(wantB) && moc7 === 3, { moc: moc7, n2: apiN2.markers.length });

  // 2027-01-02 ac-4 — the /chart model picker (spec 2027-01-02-chart-model-picker-design.md): opts.model + setModel — the
  // lines, chip and arrows follow the model picked, no new request · no opts.model = the /asset chart above, unchanged
  console.log("== model picker (2027-01-02 · /chart) ==");
  var LCOL = { ema12: "#f59e0b", ema26: "#a855f7", sma200: "#64748b", sma225: "#0ea5e9" };
  function mpLine(ch, k) { return seriesOf(ch, "Line").filter(function (s) { return s.opts.color === LCOL[k]; })[0]; }
  function mpVis(ch, k) { var s = mpLine(ch, k); return !!s && s.opts.visible !== false; }
  function mpChip(h) { var m = /<span class="a360-mz is-([a-z]+)" title="([^"]*)"><b>([^<]+)<\/b> ([^<]+)(<i class="a360-mz-try">ลองดู<\/i>)?<\/span>/.exec(h || ""); return m ? { tone: m[1], title: m[2], tag: m[3], text: m[4], trial: !!m[5] } : null; }
  var hasSet = function (P) { return typeof P.AC.setModel === "function"; };
  var P1 = boot({ model: true }), pp1 = page(P1, true), ACMp = P1.window.AssetChartModel, Dp = P1.AC.data;
  P1.AC.mount(pp1.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH, model: "8" }));
  await flush();
  (P1.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0] || { answer: function () {} }).answer(QQQP);
  await flush();
  var ch1 = P1.log.charts[0], k8 = mpChip(pp1.readout.innerHTML);
  t("model 8 on NVDA → EMA12 · EMA26 · SMA225 drawn, SMA200 hidden (series + its button) · chip M8 with no ลองดู",
    mpVis(ch1, "ema12") && mpVis(ch1, "ema26") && mpVis(ch1, "sma225") && !mpVis(ch1, "sma200") && pp1.line("sma200").hidden === true && pp1.line("sma225").hidden === false &&
    k8 && k8.tag === "M8" && !k8.trial, { vis: LK.map(function (k) { return k + ":" + mpVis(ch1, k); }), chip: k8 });
  t("MODEL_LINES = 7C / 9 → EMA12 · EMA26 · SMA200 · 8 → EMA12 · EMA26 · SMA225", JSON.stringify(Dp.MODEL_LINES) === JSON.stringify({ "7C": ["ema12", "ema26", "sma200"], "8": ["ema12", "ema26", "sma225"], "9": ["ema12", "ema26", "sma200"] }), Dp.MODEL_LINES);
  var nF1 = P1.log.fetches.length, atP = Date.parse(FRESH), cbP = Dp.toChartBars("D", Dp.finalDaily(hs.bars, atP, false)), qP = { bars: QQQP.bars, asOf: atP };
  if (hasSet(P1)) P1.AC.setModel("9");
  await flush();
  var k9 = mpChip(pp1.readout.innerHTML), want9 = Dp.marksFor("D", cbP, ACMp.markersOf({ symbol: "NVDA", provider: "NVDA", bars: hs.bars, asOf: atP, qqq: qP, model: "9" }), ACMp.ARROW);
  t("setModel(\"9\") → no request · SMA200 drawn, SMA225 hidden (series + button) · chip M9 + ลองดู · hover: the system uses Model 8 on NVDA",
    hasSet(P1) && P1.log.fetches.length === nF1 && mpVis(ch1, "sma200") && !mpVis(ch1, "sma225") && pp1.line("sma200").hidden === false && pp1.line("sma225").hidden === true &&
    k9 && k9.tag === "M9" && k9.trial && k9.title.indexOf("ระบบใช้ Model 8 กับ NVDA") >= 0, { fetches: P1.log.fetches.slice(nF1), chip: k9 });
  t("…arrows = Model 9's (marksFor on markersOf model 9) · the button says Model 9 แบบการ์ดคริปโต · the D note says การ์ดคริปโต",
    jsq(lastApi(P1.log).markers) === jsq(want9) && want9.every(function (m) { return m.model === "9"; }) && /Model 9 แบบการ์ดคริปโต/.test(pp1.line("arrows").title) && /การ์ดคริปโต/.test(pp1.note.textContent),
    { got: lastApi(P1.log).markers.slice(-2), want: want9.slice(-2), title: pp1.line("arrows").title, note: pp1.note.textContent });
  if (hasSet(P1)) P1.AC.setModel("7C");
  await flush();
  var k7 = mpChip(pp1.readout.innerHTML), want7 = Dp.marksFor("D", cbP, ACMp.markersOf({ symbol: "NVDA", provider: "NVDA", bars: hs.bars, asOf: atP, qqq: qP, model: "7C" }), ACMp.ARROW);
  t("setModel(\"7C\") → chip 7C + ลองดู · SMA200 drawn · arrows = 7C's · the button says Model 7C แบบหน้า /model7c · the note แบบหน้า /model7c",
    k7 && k7.tag === "7C" && k7.trial && mpVis(ch1, "sma200") && !mpVis(ch1, "sma225") && jsq(lastApi(P1.log).markers) === jsq(want7) && want7.length > 0 &&
    /Model 7C แบบหน้า \/model7c/.test(pp1.line("arrows").title) && /แบบหน้า \/model7c/.test(pp1.note.textContent), { chip: k7, title: pp1.line("arrows").title, n: want7.length });
  var m7 = want7[want7.length - 1], i7 = cbP.map(function (b) { return b.time; }).indexOf(m7 ? m7.time : "");
  ch1.crosshair.forEach(function (f) { f({ point: { x: 1, y: 1 }, logical: i7 }); });
  t("…the readout names a 7C arrow under the cursor as · Model 7C", i7 >= 0 && pp1.readout.innerHTML.indexOf(" · Model 7C</span>") > 0, pp1.readout.innerHTML.slice(-200));
  ch1.crosshair.forEach(function (f) { f({}); });
  var sets7 = lastApi(P1.log).sets;
  if (hasSet(P1)) { P1.AC.setModel("7C"); P1.AC.setModel("x"); P1.AC.setModel(9); }
  await flush();
  t("setModel with the same model / an unknown one → nothing changes (chip 7C, no redraw of the arrows)", (mpChip(pp1.readout.innerHTML) || {}).tag === "7C" && lastApi(P1.log).sets === sets7, lastApi(P1.log).sets - sets7);
  P1.AC.mount(page(P1, true).host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH, model: "8" }));
  await flush();
  t("a re-mount of the same data with model 8 → re-attached (same chart, no request) and back on Model 8", P1.log.charts.length === 1 && P1.log.fetches.length === nF1 &&
    (mpChip(P1.document.getElementById("a360Readout").innerHTML) || {}).tag === "M8" && mpVis(ch1, "sma225") && !mpVis(ch1, "sma200"), { charts: P1.log.charts.length, rd: P1.document.getElementById("a360Readout").innerHTML.slice(0, 160) });
  if (hasSet(P1)) P1.AC.setModel("7C");
  P1.AC.setTimeframe("1h"); await flush();
  var p1h7 = P1.log.pending.filter(function (p) { return /interval=1h/.test(p.url); })[0];
  if (p1h7) p1h7.answer(p1h(200, 30));
  await flush();
  t("1h on 7C → the note says (สัญญาณ Model 7C ใช้แท่งรายวัน)", /\(สัญญาณ Model 7C ใช้แท่งรายวัน\)/.test(P1.document.getElementById("a360Note").textContent), P1.document.getElementById("a360Note").textContent);

  var P2 = boot({ model: true }), pp2 = page(P2, true);
  P2.AC.mount(pp2.host, opts({ symbol: "BTC-USD", providerSymbol: "BTC-USD", dailyBars: dailyBars(300, "2026-12-29"), dailyFetchedAt: FRESH, model: "9" }));
  await flush();
  var kb9 = mpChip(pp2.readout.innerHTML);
  t("BTC on 9 (its own model) → M9 with no ลองดู · no QQQ request", kb9 && kb9.tag === "M9" && !kb9.trial && qqqAsks(P2.log) === 0, { chip: kb9, q: qqqAsks(P2.log) });
  if (hasSet(P2)) P2.AC.setModel("8");
  await flush();
  var kb8 = mpChip(pp2.readout.innerHTML);
  t("BTC setModel(\"8\") → QQQ asked once · chip M8 + ลองดู (the system uses Model 9) · the arrows button says weekend / US-holiday crosses do not count",
    qqqAsks(P2.log) === 1 && kb8 && kb8.tag === "M8" && kb8.trial && kb8.title.indexOf("ระบบใช้ Model 9 กับ BTC-USD") >= 0 && /ครึ่งไม้ไม่นับวันที่ EMA ตัดขึ้นวันเสาร์-อาทิตย์หรือวันหยุดตลาดหุ้นสหรัฐ/.test(pp2.line("arrows").title),
    { q: qqqAsks(P2.log), chip: kb8, title: pp2.line("arrows").title });
  var P2s = boot({ model: true }), pp2s = page(P2s, true);
  P2s.AC.mount(pp2s.host, opts({ symbol: "SOL-USD", providerSymbol: "SOL-USD", dailyBars: dailyBars(300, "2026-12-29"), dailyFetchedAt: FRESH, model: "8" }));
  await flush();
  var ks = mpChip(pp2s.readout.innerHTML);
  t("SOL-USD on 8 (no system model) → a chip M8 + ลองดู · the hover says the system has no model for SOL-USD · QQQ asked", ks && ks.tag === "M8" && ks.trial && ks.title.indexOf("ระบบยังไม่ใช้ model กับ SOL-USD") >= 0 && qqqAsks(P2s.log) === 1, { chip: ks, q: qqqAsks(P2s.log) });

  // Review Focus 1: a switch while the arrows still wait for their frame → the last model's arrows, never the earlier one's
  var P3 = boot({ model: true }), pp3 = page(P3, true), rafs3 = [];
  P3.window.requestAnimationFrame = function (f) { rafs3.push(f); return rafs3.length; };
  P3.AC.mount(pp3.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH, model: "8" }));
  rafs3.splice(0).forEach(function (f) { f(); });
  await wait(5);
  if (hasSet(P3)) { P3.AC.setModel("7C"); P3.AC.setModel("9"); }
  rafs3.splice(0).forEach(function (f) { f(); });
  await wait(5);
  var want3 = Dp.marksFor("D", cbP, ACMp.markersOf({ symbol: "NVDA", provider: "NVDA", bars: hs.bars, asOf: atP, qqq: null, model: "9" }), ACMp.ARROW);
  t("setModel twice before the frame runs (7C then 9) → after the frame the arrows are Model 9's only", hasSet(P3) && want3.length > 0 && jsq(lastApi(P3.log).markers) === jsq(want3) &&
    lastApi(P3.log).markers.every(function (m) { return m.model === "9" && (m.kind === "BUY" || m.kind === "SELL"); }), { got: lastApi(P3.log).markers.slice(-2), want: want3.slice(-2) });

  // Review Focus 3: the user's hidden lines survive switches, and a switch never writes the prefs
  var P4 = boot({ model: true }), pp4 = page(P4, true);
  P4.store.assetChart_v1 = JSON.stringify({ tf: "D", hidden: ["sma225"] });
  var pref4 = P4.store.assetChart_v1;
  P4.AC.mount(pp4.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH, model: "9" }));
  await flush();
  if (hasSet(P4)) P4.AC.setModel("8");
  await flush();
  var ch4 = P4.log.charts[0];
  t("SMA225 hidden by the user + switch to 8 → SMA225 stays hidden, its button shown and off (aria-pressed false) · SMA200 hidden by the model",
    hasSet(P4) && !mpVis(ch4, "sma225") && pp4.line("sma225").hidden === false && pp4.line("sma225").classList.contains("is-off") && pp4.line("sma225").getAttribute("aria-pressed") === "false" &&
    !mpVis(ch4, "sma200") && pp4.line("sma200").hidden === true, { v225: mpVis(ch4, "sma225"), h225: pp4.line("sma225").hidden, v200: mpVis(ch4, "sma200") });
  if (hasSet(P4)) P4.AC.setModel("9");
  await flush();
  t("…switching never writes the prefs (assetChart_v1 unchanged)", P4.store.assetChart_v1 === pref4, P4.store.assetChart_v1);
  click(pp4.line("sma200"));
  t("…a line the user hides on 9 is remembered as before (SMA200 hidden · prefs hold sma200 + sma225)", !mpVis(ch4, "sma200") && JSON.parse(P4.store.assetChart_v1).hidden.indexOf("sma200") >= 0 && JSON.parse(P4.store.assetChart_v1).hidden.indexOf("sma225") >= 0, P4.store.assetChart_v1);

  var P5 = boot({ model: true }), pp5 = page(P5, true), e6b = null;
  try { P5.AC.setModel && P5.AC.setModel("9"); } catch (e) { e6b = e; }
  P5.AC.mount(pp5.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  var ch5 = P5.log.charts[0];
  t("setModel before any mount → no throw · a mount without opts.model (/asset) draws all four lines, hides no button, chip M8 without ลองดู",
    !e6b && LK.every(function (k) { return mpVis(ch5, k) && pp5.line(k).hidden === false; }) && (mpChip(pp5.readout.innerHTML) || {}).tag === "M8" && !(mpChip(pp5.readout.innerHTML) || {}).trial, { e: String(e6b), vis: LK.map(function (k) { return mpVis(ch5, k); }) });

  // 2027-01-02 ac-5 — QQQ's SMA 150 on /chart (spec 2027-01-02-chart-qqq-gate-design.md · the user: "ทำไมฉันไม่เห็น sma150
  // ใน qqq"): the line only on QQQ under Model 8 · the pill next to the chip on every asset under Model 8
  // (AssetChartModel.qqqGate on the chip's own QQQ copy) · /asset (no opts.model): neither
  console.log("== QQQ SMA150 line + pill (2027-01-02 · /chart) ==");
  var Q_COL = "#f472b6";
  function qLine(ch) { return seriesOf(ch, "Line").filter(function (x) { return x.opts.color === Q_COL; })[0]; }
  function qVis(ch) { var x = qLine(ch); return !!x && x.opts.visible !== false; }
  function pillOf(h) { var m = /<span class="a360-qqq is-([a-z]+)" title="([^"]*)">([^<]+)<\/span>/.exec(h || ""); return m ? { state: m[1], title: m[2], text: m[3] } : null; }
  function pageQ(P) { var pg = page(P, true), b = new El("button", { "data-line": "sma150", "aria-pressed": "true" }); b.appendChild(new El("span", { class: "a360-lv" })); pg.lines.appendChild(b); return pg; }
  function qqqPending(P) { return P.log.pending.filter(function (x) { return /symbol=QQQ&days=1500/.test(x.url); }).pop() || null; }
  var QDN = { bars: barsT(WD.map(function (_, i) { return Math.round((600 - i * 0.6) * 100) / 100; })), fetchedAt: FRESH };

  var QA = boot({ model: true }), pqa = pageQ(QA);
  QA.AC.mount(pqa.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  (qqqPending(QA) || { answer: function () {} }).answer(QQQP);
  await flush();
  var cqa = QA.log.charts[0];
  t("/asset (no opts.model) → no SMA150 series, no QQQ pill, its button hidden — the four lines and chip as before",
    !qLine(cqa) && seriesOf(cqa, "Line").length === 4 && !pillOf(pqa.readout.innerHTML) && pqa.line("sma150").hidden === true && (mpChip(pqa.readout.innerHTML) || {}).tag === "M8",
    { lines: seriesOf(cqa, "Line").length, rd: pqa.readout.innerHTML.slice(0, 240) });

  var QB = boot({ model: true }), pqb = pageQ(QB);
  QB.AC.mount(pqb.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH, model: "8" }));
  await flush();
  var pillWait = pillOf(pqb.readout.innerHTML), askB = qqqPending(QB);
  if (askB) askB.answer(QQQP);
  await flush();
  var cqb = QB.log.charts[0], pb = pillOf(pqb.readout.innerHTML);
  var wantB = QB.window.AssetChartModel.qqqGate ? QB.window.AssetChartModel.qqqGate({ bars: QQQP.bars, asOf: QB.AC.data.dailyAsOf(FRESH, Date.now()) }) : null;
  t("/chart NVDA on 8 → no pill while QQQ is being asked", !!askB && pillWait === null, pqb.readout.innerHTML.slice(0, 240));
  t("…QQQ answers → the pill = AssetChartModel.qqqGate on that copy (QQQ เหนือ SMA150 8.1% · EMA ตัดขึ้นใหม่นับครึ่งไม้ได้) · hover = its title",
    !!wantB && !!pb && pb.state === "above" && pb.text === wantB.text && pb.text === "QQQ เหนือ SMA150 8.1% · EMA ตัดขึ้นใหม่นับครึ่งไม้ได้" && pb.title === wantB.title.replace(/\n/g, "&#10;"), { pb: pb, want: wantB && wantB.text });
  t("…NVDA is not QQQ: the SMA150 series exists on /chart but is not drawn · its button hidden", !!qLine(cqb) && !qVis(cqb) && pqb.line("sma150").hidden === true, { has: !!qLine(cqb), vis: qVis(cqb), btn: pqb.line("sma150").hidden });
  var askN = qqqAsks(QB.log);
  QB.AC.setModel("9"); await flush();
  var p9 = pillOf(pqb.readout.innerHTML);
  QB.AC.setModel("7C"); await flush();
  var p7 = pillOf(pqb.readout.innerHTML);
  QB.AC.setModel("8"); await flush();
  t("…Model 9 / 7C → no pill (no QQQ in their rules) · back on 8 → the pill again, no new QQQ request", p9 === null && p7 === null && (pillOf(pqb.readout.innerHTML) || {}).text === (pb || {}).text && qqqAsks(QB.log) === askN,
    { p9: p9, p7: p7, asks: qqqAsks(QB.log) - askN });

  var QC = boot({ model: true }), pqc = pageQ(QC);
  QC.AC.mount(pqc.host, opts({ symbol: "QQQ", providerSymbol: "QQQ", dailyBars: QDN.bars, dailyFetchedAt: FRESH, model: "8" }));
  await flush();
  (qqqPending(QC) || { answer: function () {} }).answer(QDN);
  await flush();
  var cqc = QC.log.charts[0], lq = qLine(cqc), pc = pillOf(pqc.readout.innerHTML);
  var clq = seriesOf(cqc, "Candlestick")[0].data.map(function (d) { return d.close; }), smaW = QC.window.AITechnicalIndicators.calculateSMA(clq, 150);
  var lqLast = lq ? lq.data.filter(function (d) { return typeof d.value === "number"; }).pop() : null;
  t("/chart QQQ on 8 → the SMA150 line drawn (pink, long dashes) = SMA 150 of the chart's closes · its button shown with a value",
    !!lq && qVis(cqc) && lq.opts.lineStyle === 3 && !!lqLast && Math.abs(lqLast.value - smaW[smaW.length - 1]) < 1e-9 && pqc.line("sma150").hidden === false && /\d/.test(pqc.line("sma150").querySelector(".a360-lv").textContent),
    { vis: qVis(cqc), last: lqLast, want: smaW[smaW.length - 1], btn: pqc.line("sma150").hidden });
  t("…the pill says QQQ is below its SMA150 (QQQ ใต้ SMA150 … · EMA ตัดขึ้นใหม่ไม่นับครึ่งไม้)", !!pc && pc.state === "below" && /^QQQ ใต้ SMA150 [\d.]+% · EMA ตัดขึ้นใหม่ไม่นับครึ่งไม้$/.test(pc.text), pc);
  QC.AC.setModel("9"); await flush();
  t("…QQQ on 9 → SMA150 not drawn, its button hidden, no pill", !qVis(cqc) && pqc.line("sma150").hidden === true && !pillOf(pqc.readout.innerHTML), { vis: qVis(cqc), btn: pqc.line("sma150").hidden });
  QC.AC.setModel("8"); await flush();
  click(pqc.line("sma150"));
  var hidQ = JSON.parse(QC.store.assetChart_v1 || "{}").hidden || [];
  QC.AC.setModel("9"); await flush(); QC.AC.setModel("8"); await flush();
  t("…the user hides SMA150 → not drawn, remembered (prefs hold sma150) and still hidden after 9 → 8 (button shown, is-off)",
    hidQ.indexOf("sma150") >= 0 && !qVis(cqc) && pqc.line("sma150").hidden === false && pqc.line("sma150").classList.contains("is-off"), { hidden: hidQ, vis: qVis(cqc) });

  var QD = boot({ model: true }), pqd = pageQ(QD);
  QD.AC.mount(pqd.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH, model: "8" }));
  await flush();
  (qqqPending(QD) || { fail: function () {} }).fail();
  await flush();
  var pd = pillOf(pqd.readout.innerHTML);
  t("QQQ's request fails → the pill says QQQ: ยังไม่รู้ราคา · ยังบอกครึ่งไม้ไม่ได้ (never a guessed verdict)", !!pd && pd.state === "unknown" && pd.text === "QQQ: ยังไม่รู้ราคา · ยังบอกครึ่งไม้ไม่ได้", pd);
  var QE = boot({ model: true }), pqe = pageQ(QE);
  QE.AC.mount(pqe.host, opts({ symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH, model: "8" }));
  await flush();
  (qqqPending(QE) || { answer: function () {} }).answer({ bars: QQQP.bars.slice(0, -1), fetchedAt: FRESH });
  await flush();
  var pe = pillOf(pqe.readout.innerHTML);
  t("QQQ's copy ends a day before NVDA's latest close (29 Dec) → stale · QQQ: ยังไม่มีราคาปิด 29 ธ.ค. 2026 · ยังบอกครึ่งไม้ไม่ได้ (final review: never an older day's verdict)",
    !!pe && pe.state === "stale" && pe.text === "QQQ: ยังไม่มีราคาปิด 29 ธ.ค. 2026 · ยังบอกครึ่งไม้ไม่ได้", pe);
  t("no ฿ in the pill's text or hover (the SMA150 button's title: chart-page-test)", [pb, pc, pd, pe].every(function (p) { return !p || (p.text + p.title).indexOf("฿") < 0; }));

  console.log("== measure tool (2027-01-02 · /chart · chart-measure.js) ==");
  var IDS_M = Object.assign({}, IDS, { measure: "a360Measure" });
  function pageM(P) { var pg = page(P, true), b = new El("button", { id: "a360Measure", "aria-pressed": "false" }); pg.card.appendChild(b); pg.measure = b; return pg; }
  function mOf(h) { var m = /<span class="a360-measure is-([a-z]+)">([^<]*)<\/span>/.exec(h || ""); return m ? { state: m[1], text: m[2] } : null; }
  function prm(l, p, shift) { return { point: { x: l * 10, y: 500 - p }, logical: l, paneIndex: 0, sourceEvent: { shiftKey: !!shift } }; }
  function cClick(ch, l, p, shift) { ch.clicks.slice().forEach(function (f) { f(prm(l, p, shift)); }); }
  function cMove(ch, l, p) { ch.crosshair.slice().forEach(function (f) { f(prm(l, p)); }); }
  function primsOf(ch) { return ch.series.reduce(function (n, s) { return n + (s.prims ? s.prims.length : 0); }, 0); }

  var MA = boot({ measure: true }), pma = page(MA, true);
  MA.AC.mount(pma.host, opts());
  await flush();
  t("/asset-style mount (no ids.measure) even with chart-measure.js loaded → no primitive, no click subscription",
    primsOf(MA.log.charts[0]) === 0 && MA.log.charts[0].clicks.length === 0, { prims: primsOf(MA.log.charts[0]), clicks: MA.log.charts[0].clicks.length });

  var MB = boot({ measure: true }), pmb = pageM(MB);
  MB.AC.mount(pmb.host, opts({ ids: IDS_M }));
  await flush();
  var cmb = MB.log.charts[0], candB = seriesOf(cmb, "Candlestick")[0];
  t("/chart mount (ids.measure + module) → one primitive on the candle series · one click subscriber · button enabled, not pressed · no measure text yet",
    candB.prims.length === 1 && primsOf(cmb) === 1 && cmb.clicks.length === 1 && pmb.measure.disabled === false && pmb.measure.getAttribute("aria-pressed") === "false" && !mOf(pmb.readout.innerHTML),
    { prims: primsOf(cmb), clicks: cmb.clicks.length, dis: pmb.measure.disabled, rd: mOf(pmb.readout.innerHTML) });
  click(pmb.measure);
  t("the button arms the tool → aria-pressed true · is-active · readout 📏 คลิกจุดแรกบนกราฟ (is-hint)",
    pmb.measure.getAttribute("aria-pressed") === "true" && pmb.measure.classList.contains("is-active") && (mOf(pmb.readout.innerHTML) || {}).text === "📏 คลิกจุดแรกบนกราฟ" && (mOf(pmb.readout.innerHTML) || {}).state === "hint",
    mOf(pmb.readout.innerHTML));
  cClick(cmb, 280, 150);
  cMove(cmb, 285, 140);
  var liveB = mOf(pmb.readout.innerHTML);
  cClick(cmb, 290, 120);
  var wantDn = MB.window.ChartMeasure.measure(candB.data, { logical: 280, price: 150 }, { logical: 290, price: 120 }, "D");
  var doneB = mOf(pmb.readout.innerHTML);
  t("moving after click 1 → the live text in the readout (… · คลิกจุดที่สอง)", !!liveB && /· คลิกจุดที่สอง$/.test(liveB.text) && liveB.state === "down", liveB);
  t("click 2 → readout 📏 -30.00 (-20.00%) · 10 แท่ง · 10 วัน (is-down) = ChartMeasure.measure on the chart's own bars",
    !!wantDn && !!doneB && doneB.state === "down" && doneB.text === "📏 " + wantDn.text && wantDn.text === "-30.00 (-20.00%) · 10 แท่ง · 10 วัน", { doneB: doneB, want: wantDn && wantDn.text });
  // final review #8 (seen in headless Edge: the chart's top moved 437 → 457 px after click 1, 739 → 760 → 777 on a phone):
  // the text gets a row of its own, one line high (chart.css), so the chart stays put while the user aims
  t("the measure text sits in a row of its own in the readout (a360-measure-row) — its length no longer moves the chart",
    /<span class="a360-measure-row"><span class="a360-measure is-down">[^<]*<\/span><\/span>$/.test(pmb.readout.innerHTML), pmb.readout.innerHTML.slice(-160));
  var crossN = cmb.crosshair.length;
  cMove(cmb, 100, 50);
  t("the page's own crosshair readout still works while a box is shown (its O/H/L/C cells follow the pointer)", /a360-rd-k/.test(pmb.readout.innerHTML) && !!doneB && (mOf(pmb.readout.innerHTML) || {}).text === doneB.text && crossN === 2, crossN);
  var p15m = MB.log.pending.filter(function (x) { return /interval=15m/.test(x.url); })[0];
  if (p15m) p15m.answer(Object.assign({}, P15, { bars: [{ t: S("2026-12-30T14:30:00Z"), open: 100, high: 101, low: 99, close: 100.5, volume: 10 }] }));
  await flush();
  t("a data refresh that keeps the timeframe (15m adds today's unfinished bar → drawDay(false)) keeps the box", !!p15m && candB.data.length === 301 && (mOf(pmb.readout.innerHTML) || {}).state === "down" && pmb.measure.getAttribute("aria-pressed") === "true",
    { pending: !!p15m, rd: mOf(pmb.readout.innerHTML) });
  MB.fireDoc("keydown", { key: "Escape", type: "keydown" });
  t("Esc → the box is cleared and the tool is off (aria-pressed false · no measure text)", pmb.measure.getAttribute("aria-pressed") === "false" && !pmb.measure.classList.contains("is-active") && !mOf(pmb.readout.innerHTML),
    mOf(pmb.readout.innerHTML));
  click(pmb.measure); cClick(cmb, 280, 100); cClick(cmb, 290, 130);
  t("an up measure → is-up · +30.00 (+30.00%)", (mOf(pmb.readout.innerHTML) || {}).state === "up" && /^📏 \+30\.00 \(\+30\.00%\) · 10 แท่ง · 10 วัน$/.test((mOf(pmb.readout.innerHTML) || {}).text), mOf(pmb.readout.innerHTML));
  MB.AC.mount(pmb.host, opts({ ids: IDS_M }));
  await flush();
  t("the page re-renders (same symbol remount) → still one chart, one primitive, one click subscriber, the box kept",
    MB.log.charts.length === 1 && primsOf(cmb) === 1 && cmb.clicks.length === 1 && (mOf(pmb.readout.innerHTML) || {}).state === "up", { charts: MB.log.charts.length, prims: primsOf(cmb), clicks: cmb.clicks.length });
  var MBh = boot({ measure: true, responder: function (url) { return /interval=1h/.test(url) ? p1h(50, 30) : /interval=15m/.test(url) ? P15 : { bars: [] }; } }), pmh = pageM(MBh);
  MBh.AC.mount(pmh.host, opts({ ids: IDS_M }));
  await flush();
  var cmh = MBh.log.charts[0];
  click(pmh.measure); cClick(cmh, 280, 100); cClick(cmh, 290, 130);
  var hadBox = (mOf(pmh.readout.innerHTML) || {}).state === "up";
  click(pmh.btn("1h"));
  await flush(); await flush();
  t("a timeframe change (D → 1h) clears the box and turns the tool off", hadBox && seriesOf(cmh, "Candlestick")[0].data.length === 30 && pmh.measure.getAttribute("aria-pressed") === "false" && !mOf(pmh.readout.innerHTML),
    { hadBox: hadBox, n: seriesOf(cmh, "Candlestick")[0].data.length, rd: mOf(pmh.readout.innerHTML) });
  click(pmh.measure); cClick(cmh, 0, 50); cClick(cmh, 26, 60);
  t("on 1h bars the span is in days and hours (26 แท่ง · 1 วัน 2 ชม.)", /26 แท่ง · 1 วัน 2 ชม\.$/.test((mOf(pmh.readout.innerHTML) || {}).text || ""), mOf(pmh.readout.innerHTML));
  MBh.AC.mount(pmh.host, opts({ symbol: "DDOG", providerSymbol: "DDOG", ids: IDS_M }));
  await flush();
  var cmh2 = MBh.log.charts[1];
  t("another symbol → the old chart's tool is disposed (no primitive, no click subscriber) · the new chart has its own, off",
    primsOf(cmh) === 0 && cmh.clicks.length === 0 && !!cmh2 && primsOf(cmh2) === 1 && cmh2.clicks.length === 1 && pmh.measure.getAttribute("aria-pressed") === "false",
    { old: [primsOf(cmh), cmh.clicks.length], now: cmh2 && [primsOf(cmh2), cmh2.clicks.length] });
  // the arrow chip of the cursor bar ("◑ ครึ่งไม้ · Model 8") shares the measure row — alone it wrapped to a line of its own and
  // the chart still moved 457 → 477 px at 1280 while the pointer crossed an arrow bar
  var MK = boot({ model: true, measure: true }), pmk = pageM(MK);
  MK.AC.mount(pmk.host, opts({ ids: IDS_M, symbol: "NVDA", providerSymbol: "NVDA", dailyBars: hs.bars, dailyFetchedAt: FRESH }));
  await flush();
  MK.log.pending.filter(function (p) { return /symbol=QQQ/.test(p.url); })[0].answer(QQQP);
  await flush();
  var cmk = MK.log.charts[0];
  click(pmk.measure); cClick(cmk, hi - 5, 150); cMove(cmk, hi, 160);
  var chipMK = '<span class="a360-rd-mark is-' + AH.tone + '">' + AH.icon + " " + AH.label + " · Model 8</span>";
  t("measuring over an arrow bar: the arrow chip sits in the measure row, before the measure text (one row, not two)",
    pmk.readout.innerHTML.indexOf('<span class="a360-measure-row">' + chipMK + '<span class="a360-measure is-up">') > 0, pmk.readout.innerHTML.slice(-300));
  cClick(cmk, hi, 160); click(pmk.measure); cMove(cmk, hi, 160);
  t("…with the tool off the arrow chip is as before (no measure row)", pmk.readout.innerHTML.indexOf(chipMK) > 0 && pmk.readout.innerHTML.indexOf("a360-measure-row") < 0, pmk.readout.innerHTML.slice(-200));
  // final review #4: the days=1500 window is counted from "now", so a re-asked daily list can start a day later — the box's
  // stored bar places would then be other days (Fri → Mon "3 วัน" silently becoming "1 วัน")
  var MR = boot({ measure: true }), pmr = pageM(MR);
  MR.AC.mount(pmr.host, opts({ ids: IDS_M, symbol: "BTC-USD", providerSymbol: "BTC-USD", dailyBars: dailyBars(300, "2019-12-31"), dailyFetchedAt: "2019-12-31T12:00:00.000Z" }));
  await flush();
  var cmr = MR.log.charts[0], candMR = seriesOf(cmr, "Candlestick")[0], firstMR = candMR.data[0].time;
  click(pmr.measure); cClick(cmr, 280, 100); cClick(cmr, 290, 130);
  var hadMR = (mOf(pmr.readout.innerHTML) || {}).state === "up";
  var askMR = MR.log.pending.filter(function (p) { return /days=1500/.test(p.url) && !/interval=/.test(p.url); });
  if (askMR[0]) askMR[0].answer({ bars: dailyBars(300, "2020-01-01"), fetchedAt: "2020-01-02T00:05:00.000Z" });
  await flush();
  t("a same-timeframe refresh whose list starts a day later → the box's bars are other days now: cleared, tool off",
    hadMR && askMR.length === 1 && candMR.data[0].time !== firstMR && pmr.measure.getAttribute("aria-pressed") === "false" && !mOf(pmr.readout.innerHTML),
    { hadMR: hadMR, asks: askMR.length, first: [firstMR, candMR.data[0].time], rd: mOf(pmr.readout.innerHTML) });

  var MF = boot({ measure: true }), pmf = pageM(MF);
  MF.AC.mount(pmf.host, opts({ symbol: "K-FUND", providerSymbol: "K-FUND", dailyBars: null, closesOnly: { dates: dates, closes: cl }, ids: IDS_M }));
  await flush();
  var cmf = MF.log.charts[0], lineF = seriesOf(cmf, "Line").filter(function (s) { return s.prims.length; })[0];
  click(pmf.measure); cClick(cmf, 280, 100); cClick(cmf, 290, 90);
  t("closes only (a fund's NAV line) → the tool sits on the price line and measures", !!lineF && primsOf(cmf) === 1 && (mOf(pmf.readout.innerHTML) || {}).state === "down", { prims: primsOf(cmf), rd: mOf(pmf.readout.innerHTML) });

  var MN = boot({}), pmn = pageM(MN), errN = null;
  try { MN.AC.mount(pmn.host, opts({ ids: IDS_M })); await flush(); click(pmn.measure); } catch (e) { errN = e; }
  t("ids.measure given but chart-measure.js not loaded → no tool, the button stays disabled, a click does nothing, no throw",
    !errN && primsOf(MN.log.charts[0]) === 0 && pmn.measure.disabled === true && pmn.measure.getAttribute("aria-pressed") === "false", String(errN));
  t("no ฿ in the measure text", [liveB, doneB].every(function (m) { return !m || m.text.indexOf("฿") < 0; }));

  console.log("== the asset page (asset-page.js + asset-chart.js together) ==");
  var PG = bootPage();
  await flush();
  t("page loads with the chart card · the daily OHLC request goes out once · no chart yet (no closes-only line flashing before candles)", PG.ok && PG.log.fetches.filter(function (u) { return /days=1500/.test(u); }).length === 1 && PG.log.charts.length === 0 && !!PG.doc.getElementById("a360Chart"), { ok: PG.ok, fetches: PG.log.fetches, charts: PG.log.charts.length });
  PG.answerDaily({ bars: DAILY });
  await flush();
  var pc1 = PG.log.charts[0];
  t("the daily answer → one chart with candles (D)", PG.log.charts.length === 1 && seriesOf(pc1, "Candlestick").length === 1 && seriesOf(pc1, "Candlestick")[0].data.length >= 300);
  var nodeP = PG.doc.getElementById("a360Chart").children[0];
  PG.fire("portfolio-data-snapshot"); PG.fire("portfolio-data-snapshot"); PG.fire("watchlist-updated");
  await flush();
  t("snapshot ×2 + watchlist re-render → still one daily request, one chart, its node inside the new chart box (Review Focus 1)", PG.log.fetches.filter(function (u) { return /days=1500/.test(u); }).length === 1 && PG.log.charts.length === 1 && PG.doc.getElementById("a360Chart").children[0] === nodeP && PG.renders >= 4, { fetches: PG.log.fetches, charts: PG.log.charts.length, renders: PG.renders });
  t("…and the new timeframe buttons are wired (D active)", PG.doc.getElementById("a360Tf").querySelector('[data-tf="D"]').getAttribute("aria-pressed") === "true");
  click(PG.doc.getElementById("a360Fs"));
  var rendersBefore = PG.renders;
  PG.fire("portfolio-data-snapshot");
  t("full screen on → a re-render waits (the card is not replaced under the user)", PG.renders === rendersBefore && PG.win.AssetChart.isFullscreen() === true, { renders: PG.renders, before: rendersBefore });
  PG.fireDoc("keydown", { key: "Escape" });
  await flush();
  t("leaving full screen → the waiting render runs once", PG.renders === rendersBefore + 1 && PG.win.AssetChart.isFullscreen() === false && PG.log.charts.length === 1, { renders: PG.renders });
  var PF = bootPage({ dailyFails: true });
  await flush();
  PF.answerDaily(null);
  await flush();
  t("the daily OHLC request fails → the page falls back to the snapshot's closes (a line, D only)", PF.log.charts.length === 1 && seriesOf(PF.log.charts[0], "Candlestick").length === 0 && seriesOf(PF.log.charts[0], "Line").length === 5 && PF.doc.getElementById("a360Tf").querySelector('[data-tf="1h"]').disabled === true);

  var PS = bootPage();
  await flush();
  PS.answerDaily({ bars: dailyBars(300, "2019-12-31"), fetchedAt: "2019-12-31T12:00:00.000Z" });
  await flush();
  t("the page hands the daily answer's fetchedAt to the chart (an old one → the chart asks for the daily payload again)", PS.log.fetches.filter(function (u) { return /days=1500/.test(u); }).length === 2, PS.log.fetches);

  // 2027-01-01, the user: "เมื่อกดดูกราฟแล้ว ให้สามารถเลือกหุ้นที่อยู่ใน ai portfolio ได้เลย รวมถึง btcusd กับ ethusd ด้วย"
  console.log("== symbol menu (asset-chart-picker.js) ==");
  function change(el, value) { el.value = value; (el.listeners.change || []).slice().forEach(function (f) { f({ type: "change", target: el }); }); }
  function dailyAsks(PGx, sym) { return PGx.log.fetches.filter(function (u) { return /days=1500/.test(u) && u.indexOf("symbol=" + encodeURIComponent(sym) + "&") >= 0; }).length; }
  function rdOf(PGx) { return PGx.doc.getElementById("a360Readout").innerHTML; }
  var HOLD = [{ canonicalSymbol: "PLTR", isHolding: true }, { canonicalSymbol: "NVDA", isHolding: true }, { canonicalSymbol: "GULF.BK", isHolding: true }, { canonicalSymbol: "AMZN", isHolding: false }];
  var M = bootPage({ holdings: HOLD, pltrData: true });
  await flush();
  M.answerDaily({ bars: DAILY }, "NVDA");
  await flush();
  var selM = function () { return M.doc.getElementById("a360Sym"); }, lnkM = function () { return M.doc.getElementById("a360SymPage"); }, hostM = function () { return M.doc.getElementById("a360Chart"); };
  t("the chart card has the menu: หุ้นใน AI Portfolio Manager (NVDA selected, PLTR) · คริปโต (BTC, ETH) · no หน้านี้ (NVDA is held) · GULF / AMZN absent",
    /<optgroup label="หุ้นใน AI Portfolio Manager"><option value="NVDA" selected>NVDA<\/option><option value="PLTR">PLTR<\/option><\/optgroup><optgroup label="คริปโต"><option value="BTCUSD">BTC<\/option><option value="ETH-USD">ETH<\/option><\/optgroup>/.test(M.html) && !/หน้านี้/.test(M.html) && !/GULF|AMZN/.test(M.html) && !!selM(), M.html.slice(M.html.indexOf("a360Sym") - 40, M.html.indexOf("a360Sym") + 600));
  var selTag = (/<select[^>]*id="a360Sym"[^>]*>/.exec(M.html) || [""])[0];
  t("…the menu names itself (aria-label, no ฿) · the link is hidden while the chart shows the page's own symbol", /aria-label="[^"฿]+"/.test(selTag) && lnkM() && lnkM().hidden === true, [selTag, lnkM() && lnkM().hidden]);
  change(selM(), "PLTR"); await flush();
  t("pick PLTR → one daily request for PLTR · the old chart stays meanwhile, dimmed", dailyAsks(M, "PLTR") === 1 && M.log.charts.length === 1 && hostM().classList.contains("a360-chart-loading"), { fetches: M.log.fetches, charts: M.log.charts.length, cls: hostM().className });
  M.answerDaily({ bars: dailyBars(300, "2026-12-29") }, "PLTR"); await flush();
  t("…its answer → the chart rebuilt for PLTR (readout says PLTR) · no longer dimmed", M.log.charts.length === 2 && M.log.charts[0].removed === true && /PLTR · D/.test(rdOf(M)) && !hostM().classList.contains("a360-chart-loading"), [M.log.charts.length, rdOf(M)]);
  t("…link \"เปิดหน้า PLTR ›\" to /asset/PLTR (PLTR has its own asset page)", lnkM().hidden === false && lnkM().href === "/asset/PLTR" && lnkM().textContent === "เปิดหน้า PLTR ›", [lnkM().hidden, lnkM().href, lnkM().textContent]);
  var nodeM = hostM().children[0], asksM = M.log.fetches.length;
  M.fire("portfolio-data-snapshot"); M.fire("watchlist-updated"); await flush();
  t("re-renders keep the pick: menu on PLTR, link shown, the same chart node, no new request (Review Focus 4)", selM().value === "PLTR" && lnkM().hidden === false && hostM().children[0] === nodeM && M.log.charts.length === 2 && M.log.fetches.length === asksM, { value: selM().value, charts: M.log.charts.length, fetches: M.log.fetches.slice(asksM) });
  change(selM(), "ETH-USD"); await flush();
  t("pick ETH → a daily request for ETH-USD", dailyAsks(M, "ETH-USD") === 1, M.log.fetches);
  change(selM(), "BTCUSD"); await flush();
  M.answerDaily({ bars: dailyBars(300, "2026-12-30") }, "ETH-USD"); await flush();
  t("ETH's answer arriving after BTC was picked → no ETH chart (Review Focus 2)", M.log.charts.length === 2 && dailyAsks(M, "BTC-USD") === 1, { charts: M.log.charts.length, fetches: M.log.fetches });
  M.answerDaily({ bars: dailyBars(300, "2026-12-30") }, "BTC-USD"); await flush();
  t("…BTC's answer → the chart for BTCUSD, asking Yahoo's BTC-USD for 15m · no link (no BTC data in this snapshot)", M.log.charts.length === 3 && /BTCUSD · D/.test(rdOf(M)) && M.log.fetches.some(function (u) { return /symbol=BTC-USD&interval=15m/.test(u); }) && lnkM().hidden === true, [rdOf(M), M.log.fetches]);
  change(selM(), "ETH-USD"); await flush();
  t("ETH again → its remembered answer, no new request · chart ETH-USD · no link (ETH has no asset page)", dailyAsks(M, "ETH-USD") === 1 && M.log.charts.length === 4 && /ETH-USD · D/.test(rdOf(M)) && lnkM().hidden === true, [M.log.charts.length, rdOf(M)]);
  change(selM(), "NVDA"); await flush();
  t("back to the page's NVDA → remembered bars, no new daily request · link hidden", dailyAsks(M, "NVDA") === 1 && M.log.charts.length === 5 && /NVDA · D/.test(rdOf(M)) && lnkM().hidden === true, [M.log.charts.length, rdOf(M)]);
  click(M.doc.getElementById("a360Fs"));
  var rM = M.renders;
  change(selM(), "PLTR"); await flush();
  t("full screen + pick PLTR → chart swapped, still full screen, the page not re-rendered (Review Focus 3)", M.win.AssetChart.isFullscreen() === true && M.doc.getElementById("a360ChartCard").classList.contains("a360-fs-on") && M.log.charts.length === 6 && /PLTR · D/.test(rdOf(M)) && M.renders === rM, { fs: M.win.AssetChart.isFullscreen(), charts: M.log.charts.length, renders: M.renders - rM });
  M.fireDoc("keydown", { key: "Escape" }); await flush();
  t("…Esc → out of full screen, the chart still PLTR", M.win.AssetChart.isFullscreen() === false && /PLTR · D/.test(rdOf(M)) && selM().value === "PLTR");
  M.snapshot.portfolioHoldings.data = HOLD.filter(function (h) { return h.canonicalSymbol !== "PLTR"; });
  M.fire("portfolio-data-snapshot"); await flush();
  t("PLTR sold meanwhile (gone from the menu) → a re-render brings the chart back to NVDA", selM().value === "NVDA" && /NVDA · D/.test(rdOf(M)) && !/value="PLTR"/.test(M.html), [selM().value, rdOf(M)]);

  var MF = bootPage({ holdings: HOLD, pltrData: true });
  await flush();
  MF.answerDaily({ bars: DAILY }, "NVDA"); await flush();
  change(MF.doc.getElementById("a360Sym"), "PLTR"); await flush();
  MF.failDaily("PLTR"); await flush();
  var pLine = MF.log.charts[1] ? seriesOf(MF.log.charts[1], "Line")[0] : null, pLast = pLine && pLine.data && pLine.data.length ? pLine.data[pLine.data.length - 1].value : null;
  t("PLTR's daily request fails → the snapshot's PLTR closes (a line, D only · last 355.4 = PLTR's, not NVDA's 177.7)", MF.log.charts.length === 2 && seriesOf(MF.log.charts[1], "Candlestick").length === 0 && seriesOf(MF.log.charts[1], "Line").length === 5 && /PLTR · D/.test(rdOf(MF)) && Math.abs(pLast - 355.4) < 1e-9, [MF.log.charts.length, rdOf(MF), pLast]);
  change(MF.doc.getElementById("a360Sym"), "ETH-USD"); await flush();
  MF.failDaily("ETH-USD"); await flush();
  t("ETH's daily request fails and the snapshot has no ETH → the chart says ยังไม่มีราคาของ ETH-USD", /ยังไม่มีราคาของ ETH-USD/.test(textOf(MF.doc.getElementById("a360Chart"))), textOf(MF.doc.getElementById("a360Chart")));
  // final review (2027-01-01) #1: a failed request was remembered for the whole visit — choosing the symbol again never asked
  change(MF.doc.getElementById("a360Sym"), "NVDA"); await flush();
  MF.fire("portfolio-data-snapshot"); await flush();
  t("…a re-render does not ask ETH again (only a deliberate pick retries)", dailyAsks(MF, "ETH-USD") === 1, MF.log.fetches);
  change(MF.doc.getElementById("a360Sym"), "ETH-USD"); await flush();
  t("…choosing ETH again asks for it again (a failed request is retried by the next pick)", dailyAsks(MF, "ETH-USD") === 2, MF.log.fetches);
  MF.answerDaily({ bars: dailyBars(300, "2026-12-30") }, "ETH-USD"); await flush();
  var chMF = MF.log.charts[MF.log.charts.length - 1];
  t("…and its answer draws ETH-USD with candles", /ETH-USD · D/.test(rdOf(MF)) && seriesOf(chMF, "Candlestick").length === 1 && seriesOf(chMF, "Candlestick")[0].data.length >= 290, rdOf(MF));

  var ME = bootPage({ displaySymbol: "<b>NV</b>" });
  await flush();
  t("no holdings → หน้านี้ (the page's symbol) + คริปโต · the page's label escaped in the menu (Review Focus 5)", /<optgroup label="หน้านี้"><option value="NVDA" selected>&lt;b&gt;NV&lt;\/b&gt;<\/option><\/optgroup><optgroup label="คริปโต">/.test(ME.html) && !/<option[^>]*><b>/.test(ME.html), ME.html.slice(ME.html.indexOf("a360Sym") - 40, ME.html.indexOf("a360Sym") + 300));

  // the menu swaps symbols in place: each gets its own chip · BTC / ETH never ask for QQQ (Review Focus 4)
  var MM = bootPage({ holdings: HOLD, model: true });
  await flush();
  MM.answerDaily({ bars: hs.bars, fetchedAt: FRESH }, "NVDA"); await flush();
  t("asset page: NVDA's chart carries the M8 chip · one QQQ request", qqqAsks(MM.log) === 1 && (chipOf(rdOf(MM)) || {}).tag === "M8", { fetches: MM.log.fetches, rd: rdOf(MM).slice(0, 160) });
  change(MM.doc.getElementById("a360Sym"), "BTCUSD"); await flush();
  MM.answerDaily({ bars: dailyBars(300, "2026-12-30"), fetchedAt: FRESH }, "BTC-USD"); await flush();
  t("…pick BTC → M9 chip · QQQ not asked again", (chipOf(rdOf(MM)) || {}).tag === "M9" && qqqAsks(MM.log) === 1, { fetches: MM.log.fetches, rd: rdOf(MM).slice(0, 160) });
  change(MM.doc.getElementById("a360Sym"), "PLTR"); await flush();
  MM.answerDaily({ bars: hs.bars, fetchedAt: FRESH }, "PLTR"); await flush();
  t("…pick PLTR → M8 chip again, still one QQQ request", (chipOf(rdOf(MM)) || {}).tag === "M8" && qqqAsks(MM.log) === 1, { fetches: MM.log.fetches, rd: rdOf(MM).slice(0, 160) });

  t("no unhandled rejection anywhere", unhandled.length === 0, unhandled);

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
