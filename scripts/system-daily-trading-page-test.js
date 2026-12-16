// System Daily Trading · the page (/system-daily-trading), its menu entry and route — 2026-12-16
//   node scripts/system-daily-trading-page-test.js
// Spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md
//   · config: capital (USD, default 10,000) · "Refresh / Scan Signals" + the EOD date
//   · holdings: a card of their own, two sources — AI Portfolio Manager (the default · read only: /api/portfolio-holdings +
//     /api/portfolio through system-trading-pm.js, percentages only) or typed by hand (19 toggles by grade, and for a
//     held stock the weight really held, blank = its grade cap) · PM unreadable → the hand-typed ones, said out loud
//   · signals block: today's SELL / REDUCE 50% and BUY / เติมกลับ, large, above everything else
//   · editor: grades in priority order (name · cap · add / remove / reorder) and each stock's grade
//   · summary cards: invested · Cash / SGOV · BUY / SELL / REDUCE / HOLD counts
//   · board: held · meets the conditions · does not yet — with which of the three conditions is missing
//   · Scale Out 50%: a held stock is SELL (Close ≤ SMA 200), REDUCE 50% (EMA 12 ≤ EMA 26, down to half its grade cap)
//     or HOLD — and a HOLD below its cap that meets the three conditions is topped back up ("เติมกลับ"), before any
//     new entry · a held stock whose signals are not complete is not judged ("HOLD · สัญญาณไม่ครบ")
//   · table: Action · Ticker · Grade · Close · EMA 12 vs 26 · vs SMA 200 · ROC 3M · Target Weight · Target Allocation · Est. Shares
//   · rows coloured by action · filter by action · the user's money ($ and shares) is masked under Privacy Lock
//   · a bar is judged final ONCE, when it arrives (against the server's fetch time) — a later redraw never turns an
//     intraday bar into a close
//   · the page is driven the way a browser drives it: clicks, typing, lock / unlock, retry
// Real engine + real page in a vm; synthetic prices; the fetch is a stub (no network) — AI Portfolio Manager's two
// answers included: made-up rows, never the real addresses.
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");
var ROOT = path.join(__dirname, ".."), PUB = path.join(ROOT, "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
function read(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }
function count(s, re) { return (s.match(re) || []).length; }
function text(html) { return html.replace(/<[^>]+>/g, ""); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---- fixtures (same shapes as system-trading-engine-test)
var LAST = "2026-12-14", NOW_ISO = "2026-12-15T03:00:00.000Z";
function chain(start, parts) { var out = [], p = start; parts.forEach(function (s) { for (var i = 0; i < s[0]; i++) { p += s[1]; out.push(Math.round(p * 100) / 100); } }); return out; }
function bars(closes, last) {
  var end = Date.parse((last || LAST) + "T00:00:00Z");
  return closes.map(function (c, i) { return { date: new Date(end - (closes.length - 1 - i) * 864e5).toISOString().slice(0, 10), close: c }; });
}
function up(step) { return bars(chain(100, [[288, step]])); }
var DOWN = function () { return bars(chain(500, [[288, -1]])); };
var EMA_BEAR_ABOVE = function () { return bars(chain(100, [[258, 1], [30, -2]])); };                  // EMA 12 < EMA 26 · still above SMA 200 · last close $298
var BULL_ROC_NEG = function () { return bars(chain(100, [[225, 1], [30, -2], [33, 0.6]])); };         // EMA bull · above SMA 200 · ROC 63 < 0
var SHORT_UP = function () { return bars(chain(100, [[128, 1]])); };
var SHORT_DOWN = function () { return bars(chain(300, [[128, -1]])); };                               // 128 bars: EMA bear · no SMA 200
// 288 rising closes to 14 Dec ($388) + a bar dated 15 Dec at $50 — what an open session's bar looks like when it is wrong
var WITH_TODAY = function () { return up(1).concat([{ date: "2026-12-15", close: 50 }]); };

// ---- a small DOM. #sdtConfig / #sdtHoldings / #sdtResults exist only once the page has mounted them; buttons and inputs are read out
//      of the HTML the page wrote and live until their container is drawn again — like the real thing.
var focused = null;   // the last element the page put the keyboard on
function parseTags(html) {
  var out = [], re = /<([a-z0-9]+)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*\/?>/g, m;
  while ((m = re.exec(html))) {
    var attrs = {}, ra = /([a-zA-Z-]+)(?:="([^"]*)")?/g, a;
    while ((a = ra.exec(m[2]))) attrs[a[1]] = a[2] === undefined ? "" : a[2];
    var end = html.indexOf("<", re.lastIndex);
    out.push({ tag: m[1], attrs: attrs, text: html.slice(re.lastIndex, end < 0 ? html.length : end) });
  }
  return out;
}
function Stub(tag) {
  this.tag = tag.tag; this.attrs = tag.attrs; this.value = tag.attrs.value || ""; this.textContent = tag.text; this.listeners = {};
  this.disabled = "disabled" in tag.attrs; this.hidden = "hidden" in tag.attrs; this.open = "open" in tag.attrs;
}
Stub.prototype.addEventListener = function (ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); };
Stub.prototype.getAttribute = function (k) { return k in this.attrs ? this.attrs[k] : null; };
Stub.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
Stub.prototype.focus = function () { focused = this; };
Stub.prototype.fire = function (ev) { (this.listeners[ev] || []).forEach(function (fn) { fn({ type: ev }); }); };
function Box(id) { this.id = id; this._html = ""; this._els = null; this.draws = 0; }
Object.defineProperty(Box.prototype, "innerHTML", { get: function () { return this._html; }, set: function (v) { this._html = String(v); this._els = null; this.draws++; } });
Box.prototype.find = function (sel) {
  if (!this._els) this._els = parseTags(this._html).map(function (tg) { return new Stub(tg); });
  var k = sel.slice(1);
  return this._els.filter(function (e) { return sel.charAt(0) === "#" ? e.attrs.id === k : (" " + (e.attrs["class"] || "") + " ").indexOf(" " + k + " ") >= 0; });
};
function Root() { this._html = ""; this.boxes = []; this.mounts = 0; }
Object.defineProperty(Root.prototype, "innerHTML", { get: function () { return this._html; }, set: function (v) {
  this._html = String(v); this.boxes = []; this.mounts++;
  var re = /<div id="([A-Za-z]+)"><\/div>/g, m;
  while ((m = re.exec(this._html))) this.boxes.push(new Box(m[1]));
} });
Root.prototype.querySelectorAll = function (sel) { var out = []; this.boxes.forEach(function (b) { out = out.concat(b.find(sel)); }); return out; };
Root.prototype.querySelector = function (sel) {
  for (var i = 0; i < this.boxes.length; i++) if ("#" + this.boxes[i].id === sel) return this.boxes[i];
  var all = this.querySelectorAll(sel);
  return all.length ? all[0] : null;
};
function pick(root, sel, attr, val) { return root.querySelectorAll(sel).filter(function (b) { return b.getAttribute(attr) === String(val); })[0]; }
function resultsOf(root) { return root.querySelector("#sdtResults").innerHTML; }
function configOf(root) { return root.querySelector("#sdtConfig").innerHTML; }
function holdingsOf(root) { return root.querySelector("#sdtHoldings").innerHTML; }
// the EOD line is rewritten in place when a scan ends (the card around it is not rebuilt) — read it off its element
function asofOf(root) { var a = root.querySelector(".sdt-asof"); return a && a.innerHTML ? a.innerHTML : ""; }

// ---- a page in a vm: its clock, its lock and its document are the test's to move
function fakeDate(clock) {
  var D = function (a) { return arguments.length ? new Date(a) : new Date(clock.now); };
  D.now = function () { return Date.parse(clock.now); }; D.parse = Date.parse; D.UTC = Date.UTC; D.prototype = Date.prototype;
  return D;
}
// o.stored = what sdt-2 left behind (sdtConfig_v1) · o.storedV2 = this version's own store
function page(o) {
  o = o || {};
  var store = {};
  if (o.stored !== undefined) store.sdtConfig_v1 = typeof o.stored === "string" ? o.stored : JSON.stringify(o.stored);
  if (o.storedV2 !== undefined) store.sdtConfig_v2 = typeof o.storedV2 === "string" ? o.storedV2 : JSON.stringify(o.storedV2);
  // calls = the price requests only. AI Portfolio Manager's two reads are kept apart (pmCalls / pmOpts) and answered from
  // pm.answer (o.pm, the test may change it between reads): undefined = PM holds nothing · { holdings: rows, portfolio: body } ·
  // a number = that HTTP status · "throw" = offline · a function (which, url) → any of those, or a promise of one
  // (which = "holdings" | "portfolio")
  var calls = [], pmCalls = [], pmOpts = [], pm = { answer: o.pm }, clock = { now: o.now || NOW_ISO }, lock = { on: !!o.locked };
  var doc = { readyState: o.ready ? "complete" : "loading", listeners: {}, rootEl: o.ready || null,
    getElementById: function (id) { return id === "sdtRoot" ? doc.rootEl : null; },
    addEventListener: function (ev, fn) { (doc.listeners[ev] = doc.listeners[ev] || []).push(fn); } };
  var ctx = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean,
    isFinite: isFinite, RegExp: RegExp, Error: Error, Intl: Intl, Date: fakeDate(clock),
    document: doc,
    addEventListener: function () {},
    localStorage: o.noStorage ? { getItem: function () { throw new Error("blocked"); }, setItem: function () { throw new Error("blocked"); } }
      : { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); } },
    PortfolioPrivacy: { isLocked: function () { return lock.on; } },
    fetch: function (url, opts) {
      if (String(url).indexOf("/api/portfolio") === 0) {
        var which = String(url).indexOf("/api/portfolio-holdings") === 0 ? "holdings" : "portfolio";
        pmCalls.push(String(url)); pmOpts.push(opts);
        return Promise.resolve(typeof pm.answer === "function" ? pm.answer(which, String(url)) : pm.answer).then(function (a) {
          if (a === "throw") throw new TypeError("Failed to fetch");
          if (typeof a === "number") return { ok: false, status: a, json: function () { return Promise.resolve({ error: "nope" }); } };
          var body = a ? (which === "holdings" ? { data: a.holdings } : a.portfolio) : (which === "holdings" ? { data: [] } : { data: null });
          return { ok: true, status: 200, json: function () { return Promise.resolve(body); } };
        });
      }
      calls.push(String(url));
      var m = /symbol=([^&]+)/.exec(String(url)), tk = m ? decodeURIComponent(m[1]) : "";
      var b = o.series ? o.series(tk) : undefined;
      if (b === "throw") return Promise.reject(new TypeError("offline"));
      if (b === undefined) return Promise.resolve({ ok: false, status: 502, json: function () { return Promise.resolve({ error: "boom", bars: [] }); } });
      // the server stamps when IT fetched the bars (default: right now) — a CDN copy or the server's backup carries an older stamp
      var at = typeof o.fetchedAt === "function" ? o.fetchedAt(tk) : o.fetchedAt === undefined ? clock.now : o.fetchedAt;
      return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ symbol: tk, bars: b, sourceType: o.cached ? "SERVER_CACHED_DATA" : "LIVE_MARKET_DATA", fetchedAt: at }); } });
    } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("technical-indicators.js"), ctx, { filename: "technical-indicators.js" });
  vm.runInContext(read("system-trading-engine.js"), ctx, { filename: "system-trading-engine.js" });
  vm.runInContext(read("foreign-sleeve.js"), ctx, { filename: "foreign-sleeve.js" });
  vm.runInContext(read("system-trading-pm.js"), ctx, { filename: "system-trading-pm.js" });
  vm.runInContext(read("system-daily-trading-page.js"), ctx, { filename: "system-daily-trading-page.js" });
  return { ctx: ctx, P: ctx.SystemDailyTradingPage, ST: ctx.SystemTrading, store: store, calls: calls, pmCalls: pmCalls, pmOpts: pmOpts, pm: pm, clock: clock, lock: lock, doc: doc,
    fire: function (ev) { (doc.listeners[ev] || []).forEach(function (fn) { fn({ type: ev }); }); },
    saved: function () { return JSON.parse(store.sdtConfig_v2); } };
}
var ALL = ["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML", "AVGO", "TSLA", "AMD", "HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"];
var DEF_GRADES = [{ name: "A", cap: 15 }, { name: "B", cap: 8 }, { name: "C", cap: 5 }];
var DEF_OF = {};
ALL.forEach(function (tk, i) { DEF_OF[tk] = i < 4 ? "A" : i < 13 ? "B" : "C"; });
function world(fn) { var s = {}; ALL.forEach(function (tk) { var b = fn(tk); if (b !== undefined) s[tk] = b; }); return s; }
// META held and below SMA 200 (SELL) · PLTR held and healthy (HOLD) · SHOP + NVDA qualify (BUY) · SPCX short history · CBRS no data · rest down
function demoSeries(tk) { return tk === "PLTR" ? up(1) : tk === "SHOP" ? up(2) : tk === "NVDA" ? bars(chain(100, [[288, 1]]), "2026-12-10") : tk === "SPCX" ? SHORT_UP() : tk === "CBRS" ? undefined : DOWN(); }
// the same world with META above SMA 200 and only its EMA rule broken → REDUCE 50%
function scaleSeries(tk) { return tk === "META" ? EMA_BEAR_ABOVE() : demoSeries(tk); }
// the same world with PLTR healthy but its ROC 3M below 0 → a HOLD that is never topped up: it weighs exactly what was entered
function holdSeries(tk) { return tk === "PLTR" ? BULL_ROC_NEG() : demoSeries(tk); }

var A = page();
var P = A.P, ST = A.ST;
var NOW = Date.parse(NOW_ISO);
var RES = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: 10000, now: NOW });
var CFG = P.cleanConfig({ capital: 10000, holdings: ["META", "PLTR"] });
function rowOf(html, tk) { var i = html.indexOf('data-ticker="' + tk + '"'); if (i < 0) return ""; var s = html.lastIndexOf("<tr", i); return html.slice(s, html.indexOf("</tr>", i)); }
function tileOf(html, tk) { var i = html.indexOf('data-board="' + tk + '"'); if (i < 0) return ""; return html.slice(html.lastIndexOf("<div", i), html.indexOf("</div>", i)); }
function groupOf(html, g) { var i = html.indexOf('data-group="' + g + '"'); if (i < 0) return ""; var e = html.indexOf('data-group="', i + 12); return html.slice(i, e < 0 ? html.indexOf("</section>", i) : e); }

console.log("== config: stored per browser ==");
t("no stored config → capital 10,000 USD · no holdings · Model 7C's grades (A 15 · B 8 · C 5) with every stock in its own grade · no weights · holdings read from AI Portfolio Manager",
  same(P.loadConfig(), { capital: 10000, grades: DEF_GRADES, gradeOf: DEF_OF, holdings: [], weights: {}, source: "pm" }), P.loadConfig());
var B = page({ stored: { capital: "25000", holdings: ["meta", "ZZZZ", "META", "NVDA", 5] } });
t("what the previous version stored (sdtConfig_v1: capital + holdings) is carried over and cleaned: capital as a number · holdings upper-cased, known tickers only, no duplicates, watchlist order",
  B.P.loadConfig().capital === 25000 && same(B.P.loadConfig().holdings, ["META", "NVDA"]) && same(B.P.loadConfig().grades, DEF_GRADES) && B.P.loadConfig().source === "pm", B.P.loadConfig());
t("broken JSON / capital <= 0 → defaults", same(page({ stored: "{oops" }).P.loadConfig().holdings, []) && page({ stored: "{oops" }).P.loadConfig().capital === 10000 && page({ stored: { capital: -5, holdings: "x" } }).P.loadConfig().capital === 10000 && page({ storedV2: "{oops" }).P.loadConfig().capital === 10000);
t("storage blocked (private window) → defaults, no throw · saving does not throw either", (function () { var X = page({ noStorage: true }); var c = X.P.loadConfig(); X.P.saveConfig(c); return c.capital === 10000 && c.grades.length === 3; })());
var saveMe = B.P.cleanConfig({ capital: 5000, holdings: ["SHOP"], weights: { SHOP: 12 }, source: "manual" });
B.P.saveConfig(saveMe);
t("saveConfig writes sdtConfig_v2 with capital, grades, each stock's grade, holdings, weights and the source — the old store is left alone",
  B.P.STORE === "sdtConfig_v2" && same(B.saved(), { capital: 5000, grades: DEF_GRADES, gradeOf: DEF_OF, holdings: ["SHOP"], weights: { SHOP: 12 }, source: "manual" }) && JSON.parse(B.store.sdtConfig_v1).capital === "25000", B.saved());
t("…and once sdtConfig_v2 exists it is the one that is read", same(B.P.loadConfig(), saveMe), B.P.loadConfig());
t("toggleHolding adds in watchlist order and removes", same(P.toggleHolding(["META"], "SPCX"), ["SPCX", "META"]) && same(P.toggleHolding(["SPCX", "META"], "META"), ["SPCX"]) && same(P.toggleHolding(["META"], "ZZZZ"), ["META"]));
t("parseCapital: a number above 0 · anything else null", P.parseCapital("12500.50") === 12500.5 && P.parseCapital(" 100 ") === 100 && P.parseCapital("") === null && P.parseCapital("0") === null && P.parseCapital("-3") === null && P.parseCapital("abc") === null);
t("parseWeight: blank = not entered (null) · above 0 up to 100 = the weight · anything else refused (undefined)",
  P.parseWeight("") === null && P.parseWeight("  ") === null && P.parseWeight("12.5") === 12.5 && P.parseWeight(" 100 ") === 100 && P.parseWeight(7) === 7 &&
  P.parseWeight("0") === undefined && P.parseWeight("-2") === undefined && P.parseWeight("100.01") === undefined && P.parseWeight("abc") === undefined);

console.log("== config: grades and weights are cleaned on the way in ==");
var C1 = P.cleanConfig({ capital: 10000, holdings: ["PLTR", "META"], weights: { PLTR: "12", META: 0, SHOP: 9, AMZN: "x" },
  grades: [{ name: " S ", cap: "20" }, { name: "A", cap: 15 }, { name: "a", cap: 3 }, { name: "", cap: 5 }, { name: "TOOLONGX", cap: 5 }, { name: "B", cap: 0 }, { name: "C", cap: 150 }, null, { name: 5, cap: 5 }],
  gradeOf: { PLTR: "s", META: "B", NVDA: "S", ZZZZ: "S", SHOP: 7 } });
t("grades: names trimmed · a second \"a\" (same name, other case) dropped · empty / too long / cap 0 / cap above 100 / not an object dropped → S 20 · A 15",
  same(C1.grades, [{ name: "S", cap: 20 }, { name: "A", cap: 15 }]), C1.grades);
t("each stock's grade: the stored one when that grade exists (PLTR → S, any case · NVDA → S) · else its Model 7C grade when that exists (SHOP → A) · else the last grade (META asked for B, LLY and HOOD had B / C → A)",
  C1.gradeOf.PLTR === "S" && C1.gradeOf.NVDA === "S" && C1.gradeOf.SHOP === "A" && C1.gradeOf.SPCX === "A" && C1.gradeOf.META === "A" && C1.gradeOf.LLY === "A" && C1.gradeOf.HOOD === "A" && Object.keys(C1.gradeOf).length === 19 && !("ZZZZ" in C1.gradeOf), C1.gradeOf);
t("weights: kept only for held stocks and only when they are weights (PLTR 12 · META's 0 and SHOP's — not held — dropped)", same(C1.weights, { PLTR: 12 }), C1.weights);
t("no usable grade at all → Model 7C's three", same(P.cleanConfig({ grades: [{ name: "", cap: 1 }], gradeOf: { PLTR: "X" } }).grades, DEF_GRADES) && P.cleanConfig({ grades: "x" }).gradeOf.PLTR === "A");
t("watchlistOf: the engine's priority list — grade by grade in the user's order, each stock with its grade's cap",
  same(P.watchlistOf(C1).slice(0, 3), [{ ticker: "PLTR", grade: "S", cap: 20 }, { ticker: "NVDA", grade: "S", cap: 20 }, { ticker: "SPCX", grade: "A", cap: 15 }]) && P.watchlistOf(C1).length === 19 &&
  same(P.watchlistOf(P.cleanConfig(null)), ST.WATCHLIST), P.watchlistOf(C1).slice(0, 4));

console.log("== grade edits (each says whether it changed anything) ==");
var G = P.grades, gc = P.cleanConfig(null);
t("setCap: a number above 0 up to 100 · 0, text, above 100 or a grade that is not there are refused", G.setCap(gc, 0, "12.5") === true && gc.grades[0].cap === 12.5 && G.setCap(gc, 0, "0") === false && G.setCap(gc, 0, "abc") === false && G.setCap(gc, 0, "101") === false && G.setCap(gc, 0, "") === false && G.setCap(gc, 9, "5") === false && gc.grades[0].cap === 12.5);
t("rename: the stocks follow the new name", G.rename(gc, 0, " S ") === true && gc.grades[0].name === "S" && gc.gradeOf.PLTR === "S" && gc.gradeOf.SPCX === "S" && gc.gradeOf.AMZN === "B");
t("rename: empty, longer than 6 characters, or another grade's name (any case) is refused · its own name again (or in another case) is fine",
  G.rename(gc, 0, "") === false && G.rename(gc, 0, "   ") === false && G.rename(gc, 0, "SEVENCH") === false && G.rename(gc, 0, "b") === false && gc.grades[0].name === "S" && G.rename(gc, 0, "s") === true && gc.grades[0].name === "s" && gc.gradeOf.PLTR === "s" && G.rename(gc, 0, "SIXCHR") === true);
G.rename(gc, 0, "A");
t("add: a new grade goes last, named with the first free letter, capped like the one above it", G.add(gc) === true && same(gc.grades[3], { name: "D", cap: 5 }) && G.add(gc) === true && gc.grades[4].name === "E");
t("move: one step up or down · the ends are refused", G.move(gc, 4, -1) === true && gc.grades[3].name === "E" && gc.grades[4].name === "D" && G.move(gc, 0, -1) === false && G.move(gc, 4, 1) === false && G.move(gc, 0, 1) === true && gc.grades[0].name === "B" && gc.grades[1].name === "A");
G.move(gc, 1, -1);
t("assign: a stock moves to the grade at that position · a ticker or position that is not there is refused", G.assign(gc, "PLTR", 3) === true && gc.gradeOf.PLTR === "E" && G.assign(gc, "ZZZZ", 0) === false && G.assign(gc, "PLTR", 9) === false);
t("remove: only an empty grade can go (E now holds PLTR · A, B, C hold stocks) · D is empty → removed", G.remove(gc, 3) === false && G.remove(gc, 0) === false && G.remove(gc, 4) === true && same(gc.grades.map(function (g) { return g.name; }), ["A", "B", "C", "E"]));
var one = P.cleanConfig({ grades: [{ name: "X", cap: 10 }] });
t("…and the last remaining grade can never be removed (every stock sits in it anyway)", G.remove(one, 0) === false && one.grades.length === 1 && one.gradeOf.NVDA === "X");
var lone = { capital: 10000, grades: [{ name: "X", cap: 10 }], gradeOf: {}, holdings: [], weights: {} };
t("…not even when no stock points at it (a config put together by hand): one grade always stays", G.remove(lone, 0) === false && lone.grades.length === 1);
gc.holdings = ["PLTR"]; gc.weights = { PLTR: 9 }; gc.capital = 777;
t("reset: Model 7C's grades and each stock's own grade are back · holdings, weights and capital stay", G.reset(gc) === true && same(gc.grades, DEF_GRADES) && same(gc.gradeOf, DEF_OF) && same(gc.holdings, ["PLTR"]) && gc.weights.PLTR === 9 && gc.capital === 777);

console.log("== config bar ==");
var CFGW = P.cleanConfig({ capital: 10000, holdings: ["META", "PLTR"], weights: { PLTR: 12 } });
var CH = P.configHtml(CFGW, { asOf: RES.asOf, locked: false });
t("capital input holds 10000 (USD, number field)", /<input[^>]*id="sdtCapital"[^>]*value="10000"/.test(CH) && /Total Portfolio Capital \(USD\)/.test(CH), CH.slice(0, 300));
t("the scan button reads \"Refresh / Scan Signals\" and the EOD date sits beside it (14 ธ.ค. 2569)", /<button[^>]*id="sdtScan"[^>]*>Refresh \/ Scan Signals<\/button>/.test(CH) && /ข้อมูลปิดตลาด \(EOD\)[^<]*<b>14 ธ\.ค\. 2569<\/b>/.test(CH), CH.slice(CH.indexOf("sdtScan") - 80, CH.indexOf("sdtScan") + 260));
t("while scanning the button is disabled and says so", /<button[^>]*id="sdtScan"[^>]*disabled[^>]*>กำลังสแกน…<\/button>/.test(P.configHtml(CFG, { asOf: null, loading: true })));
t("no EOD date yet → a dash, not \"undefined\"", /ข้อมูลปิดตลาด \(EOD\)[^<]*<b>—<\/b>/.test(P.configHtml(CFG, { asOf: null })) && P.configHtml(CFG, { asOf: null }).indexOf("undefined") < 0);

console.log("== the grade editor (folded until opened) ==");
var ED = CH.slice(CH.indexOf("<details"));
t("the editor is a folded section — open only when asked", /<details class="sdt-editor" id="sdtEditor"><summary>จัดเกรดและเพดานน้ำหนัก<\/summary>/.test(ED) && /<details class="sdt-editor" id="sdtEditor" open>/.test(P.configHtml(CFG, { editorOpen: true })));
t("one row per grade in priority order: its name, its cap and how many stocks it holds (A 15 · 4 ตัว / B 8 · 9 ตัว / C 5 · 6 ตัว)",
  count(ED, /class="sdt-ed-grade"/g) === 3 && /sdt-g-name" data-g="0"[^>]*value="A"/.test(ED) && /sdt-g-cap" data-g="0"[^>]*value="15"/.test(ED) && /sdt-g-name" data-g="1"[^>]*value="B"/.test(ED) && /sdt-g-cap" data-g="2"[^>]*value="5"/.test(ED) &&
  same((ED.match(/<span class="sdt-ed-n">[^<]*/g) || []).map(text), ["4 ตัว", "9 ตัว", "6 ตัว"]), ED.match(/<span class="sdt-ed-n">[^<]*/g));
t("the top grade cannot move up, the bottom one cannot move down", /sdt-g-up" data-g="0"[^>]* disabled>/.test(ED) && !/sdt-g-up" data-g="1"[^>]* disabled>/.test(ED) && /sdt-g-down" data-g="2"[^>]* disabled>/.test(ED) && !/sdt-g-down" data-g="0"[^>]* disabled>/.test(ED));
t("a grade that still holds stocks cannot be removed (all three here)", count(ED, /sdt-g-del" data-g="\d" disabled/g) === 3);
t("19 stocks, each with a grade picker listing the three grades, its own selected", count(ED, /<select class="gc-field sdt-s-grade"/g) === 19 && count(ED, /<option /g) === 57 &&
  /data-tk="PLTR"[^>]*>(?:<option[^>]*>[^<]*<\/option>)*<option class="sdt-gname" data-g="0" value="0" selected>A</.test(ED) && /data-tk="NVDA"[^>]*>(?:<option[^>]*>[^<]*<\/option>)*<option class="sdt-gname" data-g="2" value="2" selected>C</.test(ED), ED.slice(ED.indexOf("sdt-ed-stocks"), ED.indexOf("sdt-ed-stocks") + 400));
t("add and reset buttons are there", /class="gc-btn sdt-g-add">\+ เพิ่มเกรด</.test(ED) && /sdt-g-reset">คืนค่าเริ่มต้นของ Model 7C/.test(ED));
// Z sits in the middle and nobody is in it (stocks whose own grade is gone fall to the LAST grade, here A)
var CUSTOM = P.cleanConfig({ source: "manual", holdings: ["PLTR"], grades: [{ name: "<S>&\"", cap: 20 }, { name: "Z", cap: 3 }, { name: "A", cap: 15 }], gradeOf: { PLTR: "<S>&\"" } });
var CUH = P.configHtml(CUSTOM, { editorOpen: true });
t("a grade name is text, never markup: <S>&\" is escaped wherever it shows", CUH.indexOf("<S>") < 0 && CUH.indexOf('value="&lt;S&gt;&amp;&quot;"') > 0 && CUH.indexOf(">&lt;S&gt;&amp;&quot;<") > 0);
t("an empty grade says so (in the holdings card, where its stocks would stand — the name there is escaped too) and can be removed (Z holds nobody) · the others cannot", /ยังไม่มีหุ้นในเกรดนี้/.test(P.holdingsHtml(CUSTOM, {})) && P.holdingsHtml(CUSTOM, {}).indexOf("<S>") < 0 && P.holdingsHtml(CUSTOM, {}).indexOf(">&lt;S&gt;&amp;&quot;<") > 0 && /sdt-g-del" data-g="1" aria-label="ลบเกรดนี้">/.test(CUH) && /sdt-g-del" data-g="0" disabled/.test(CUH) && /sdt-g-del" data-g="2" disabled/.test(CUH) &&
  same((CUH.match(/<span class="sdt-ed-n">[^<]*/g) || []).map(text), ["1 ตัว", "0 ตัว", "18 ตัว"]), CUH.match(/<span class="sdt-ed-n">[^<]*/g));

console.log("== summary cards ==");
var RH = P.resultsHtml(RES, { filter: "ALL", locked: false });
t("fixture: META SELL · PLTR HOLD 15% · SHOP BUY 15% · NVDA BUY 5% → invested 35% · cash 65%", RES.totals.investedPct === 35 && RES.totals.cashPct === 65 && RES.totals.counts.SELL === 1 && RES.totals.counts.BUY === 2 && RES.totals.counts.HOLD === 1 && RES.totals.counts.WAIT === 0 && RES.totals.counts.WATCH === 15, RES.totals);
t("Total Invested in Stocks: 35% and $3,500", /Total Invested in Stocks[\s\S]{0,200}?35%[\s\S]{0,160}?\$3,500/.test(RH), RH.slice(0, 500));
t("Cash / SGOV Reserve: 65% and $6,500", /Cash \/ SGOV Reserve[\s\S]{0,200}?65%[\s\S]{0,160}?\$6,500/.test(RH));
t("action counts, in this order: BUY 2 · SELL 1 · REDUCE 0 · HOLD 1", /data-count="BUY">2</.test(RH) && /data-count="SELL">1</.test(RH) && /data-count="REDUCE">0</.test(RH) && /data-count="HOLD">1</.test(RH) &&
  same((RH.match(/data-count="[A-Z]+"/g) || []), ['data-count="BUY"', 'data-count="SELL"', 'data-count="REDUCE"', 'data-count="HOLD"']), RH.match(/data-count="[A-Z]+"/g));

console.log("== board: where every stock stands ==");
var full = ST.scan({ series: world(function () { return up(1); }), holdings: [], capital: 10000, now: NOW });
var FH = P.resultsHtml(full, { filter: "ALL" });
t("three groups with their counts: ถืออยู่ 2 · เข้าเงื่อนไข 2 · ยังไม่เข้าเงื่อนไข 15 — every stock is in exactly one",
  /ถืออยู่ <b>2<\/b>/.test(groupOf(RH, "held")) && /เข้าเงื่อนไข <b>2<\/b>/.test(groupOf(RH, "in")) && /ยังไม่เข้าเงื่อนไข <b>15<\/b>/.test(groupOf(RH, "out")) && count(RH, /data-board="/g) === 19 &&
  count(groupOf(RH, "held"), /data-board="/g) === 2 && count(groupOf(RH, "in"), /data-board="/g) === 2 && count(groupOf(RH, "out"), /data-board="/g) === 15, [count(groupOf(RH, "held"), /data-board="/g), count(groupOf(RH, "in"), /data-board="/g), count(groupOf(RH, "out"), /data-board="/g)]);
t("ถืออยู่: PLTR says HOLD and its weight (15%) · META says SELL and why (Close ≤ SMA 200) — both carry their grade",
  /sdt-t-hold/.test(tileOf(RH, "PLTR")) && text(tileOf(RH, "PLTR")).indexOf("HOLD · 15%") >= 0 && /sdt-t-sell/.test(tileOf(RH, "META")) && text(tileOf(RH, "META")).indexOf("SELL · Close ≤ SMA 200") >= 0 && /class="sdt-tile-g">A</.test(tileOf(RH, "PLTR")) &&
  groupOf(RH, "held").indexOf('data-board="PLTR"') > 0 && groupOf(RH, "held").indexOf('data-board="META"') > 0, [tileOf(RH, "PLTR"), tileOf(RH, "META")]);
t("เข้าเงื่อนไข: SHOP BUY · 15% · NVDA BUY · 5%", text(tileOf(RH, "SHOP")).indexOf("BUY · 15%") >= 0 && text(tileOf(RH, "NVDA")).indexOf("BUY · 5%") >= 0 && groupOf(RH, "in").indexOf('data-board="SHOP"') > 0);
var amzn = tileOf(RH, "AMZN"), spcx = tileOf(RH, "SPCX");
t("ยังไม่เข้าเงื่อนไข: AMZN shows the three conditions one by one — all three not met (✗)", /sdt-ck-n">EMA ✗</.test(amzn) && /sdt-ck-n">SMA 200 ✗</.test(amzn) && /sdt-ck-n">ROC ✗</.test(amzn) && groupOf(RH, "out").indexOf('data-board="AMZN"') > 0, amzn);
t("…SPCX (128 bars): EMA ✓ · ROC ✓ · SMA 200 — (cannot be computed, not \"failed\") and how much history it has", /sdt-ck-y">EMA ✓</.test(spcx) && /sdt-ck-u">SMA 200 —</.test(spcx) && /sdt-ck-y">ROC ✓</.test(spcx) && text(spcx).indexOf("ประวัติ 128 จาก 200 วัน") >= 0, spcx);
t("…CBRS (no price loaded): says so, no ticks invented", text(tileOf(RH, "CBRS")).indexOf("ไม่มีข้อมูลราคา") >= 0 && tileOf(RH, "CBRS").indexOf("sdt-ck") < 0, tileOf(RH, "CBRS"));
t("…and a legend says what ✓ ✗ — and the three names mean", /✓ ผ่าน · ✗ ไม่ผ่าน · — ยังคำนวณไม่ได้/.test(groupOf(RH, "out")) && /EMA = EMA 12 &gt; EMA 26 · SMA 200 = Close &gt; SMA 200 · ROC = ROC 63 วัน &gt; 0/.test(groupOf(RH, "out")));
t("a stock that passes but finds no cash sits under เข้าเงื่อนไข as รอเงิน (not under ยังไม่เข้าเงื่อนไข)", text(tileOf(FH, "HOOD")).indexOf("รอเงิน") >= 0 && /sdt-t-wait/.test(tileOf(FH, "HOOD")) && groupOf(FH, "in").indexOf('data-board="HOOD"') > 0 && /ยังไม่เข้าเงื่อนไข <b>0<\/b>/.test(groupOf(FH, "out")));
t("nothing held → the group says so instead of standing empty", /ถืออยู่ <b>0<\/b>/.test(groupOf(FH, "held")) && /ยังไม่ได้เลือกหุ้นที่ถือ/.test(groupOf(FH, "held")));
t("the board does not follow the table's filter (still all 19 with the BUY filter on)", count(P.resultsHtml(RES, { filter: "BUY" }), /data-board="/g) === 19);

console.log("== signals table ==");
var head = RH.slice(RH.indexOf("<thead"), RH.indexOf("</thead>"));
var COLS = ["Action", "Ticker", "Grade", "Close ($)", "EMA 12 vs 26", "vs SMA 200 (%)", "ROC 3M (%)", "Target Weight (%)", "Target Allocation ($)", "Est. Shares"];
t("columns in the spec's order", same((head.match(/<th(?: [^>]*)?>([^<]*)</g) || []).map(function (s) { return s.replace(/<th(?: [^>]*)?>/, "").replace(/<$/, ""); }), COLS), head);
t("19 stock rows + the Cash / SGOV row", count(RH, /<tr class="sdt-row /g) === 20 && /<tr class="sdt-row sdt-cash"/.test(RH));
t("SELL row is red, BUY green, HOLD blue — class and badge · a stock that fails a condition is plain and says ไม่ครบเงื่อนไข", /class="sdt-row sdt-sell"/.test(rowOf(RH, "META")) && /sdt-badge sdt-b-sell">SELL</.test(rowOf(RH, "META")) && /class="sdt-row sdt-buy"/.test(rowOf(RH, "SHOP")) && /sdt-b-buy">BUY</.test(rowOf(RH, "SHOP")) &&
  /class="sdt-row sdt-hold"/.test(rowOf(RH, "PLTR")) && /sdt-b-hold">HOLD</.test(rowOf(RH, "PLTR")) && /class="sdt-row sdt-watch"/.test(rowOf(RH, "AMZN")) && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(RH, "AMZN")));
t("rows are grouped SELL → BUY → HOLD → the rest", RH.indexOf('data-ticker="META"') < RH.indexOf('data-ticker="SHOP"') && RH.indexOf('data-ticker="NVDA"') < RH.indexOf('data-ticker="PLTR"') && RH.indexOf('data-ticker="PLTR"') < RH.indexOf('data-ticker="AMZN"'));
var shop = rowOf(RH, "SHOP");
t("BUY row SHOP: grade A · close $676.00 · EMA 12 above 26 · vs SMA 200 +41.72% · ROC 3M +22.91% · 15% · $1,500 · 2.22 shares",
  />A</.test(shop) && shop.indexOf("$676.00") >= 0 && /12 &gt; 26/.test(shop) && shop.indexOf("+41.72%") >= 0 && shop.indexOf("+22.91%") >= 0 && />15%</.test(shop) && shop.indexOf("$1,500") >= 0 && />2\.22</.test(shop), shop);
var meta = rowOf(RH, "META");
t("SELL row META: says why (Close ≤ SMA 200) and that all of it goes · target 0% · $0 · 0 shares", meta.indexOf("Close ≤ SMA 200 — ขายออกทั้งหมด") >= 0 && />0%</.test(meta) && meta.indexOf(">$0<") >= 0, meta);
t("…META's EMA 12 is below EMA 26 and its ROC 3M below 0 too — neither is what sells it, so neither is listed as a reason (the EMA column still shows 12 ≤ 26)",
  RES.rows.filter(function (r) { return r.ticker === "META"; })[0].roc63 < 0 && RES.rows.filter(function (r) { return r.ticker === "META"; })[0].emaBull === false && /12 ≤ 26/.test(meta) && meta.indexOf("EMA 12 ≤ EMA 26") < 0 && meta.indexOf("ROC 3M ≤ 0") < 0 && text(tileOf(RH, "META")).indexOf("ROC") < 0 && text(tileOf(RH, "META")).indexOf("EMA") < 0, meta);
t("ไม่ครบเงื่อนไข row AMZN: says which rules fail · no target figures (—)", rowOf(RH, "AMZN").indexOf("EMA 12 ≤ EMA 26") >= 0 && rowOf(RH, "AMZN").indexOf("Close ≤ SMA 200") >= 0 && rowOf(RH, "AMZN").indexOf("ROC 3M ≤ 0") >= 0 && count(rowOf(RH, "AMZN"), />—</g) === 3, rowOf(RH, "AMZN"));
t("SPCX (128 bars): ไม่ครบเงื่อนไข · says the history is too short for SMA 200", /ประวัติ 128 วันทำการ[^<]*SMA 200/.test(rowOf(RH, "SPCX")) && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(RH, "SPCX")), rowOf(RH, "SPCX"));
t("CBRS (no data): the badge says ไม่มีข้อมูล — not \"conditions not met\" · every figure is —", /sdt-b-watch">ไม่มีข้อมูล</.test(rowOf(RH, "CBRS")) && rowOf(RH, "CBRS").indexOf("ไม่มีข้อมูลราคา") >= 0 && count(rowOf(RH, "CBRS"), />—</g) === 7, rowOf(RH, "CBRS"));
t("NVDA (last close 10 ธ.ค.): the row shows its own date", /ราคาล่าสุด 10 ธ\.ค\./.test(rowOf(RH, "NVDA")), rowOf(RH, "NVDA"));
t("Cash / SGOV row: 65% · $6,500", /65%[\s\S]*\$6,500/.test(RH.slice(RH.indexOf('<tr class="sdt-row sdt-cash"'))));
t("a stock that passes but finds no cash: badge รอเงิน, its own row class, the reason, no target figures", /class="sdt-row sdt-wait"/.test(rowOf(FH, "HOOD")) && /sdt-b-wait">รอเงิน</.test(rowOf(FH, "HOOD")) && /ผ่านเงื่อนไข[^<]*เงินจัดสรรครบแล้ว/.test(rowOf(FH, "HOOD")) && count(rowOf(FH, "HOOD"), />—</g) === 3, rowOf(FH, "HOOD"));

console.log("== the weight really held ==");
t("no weight entered: the HOLD row counts the grade cap and says so (PLTR 15%)", />15%</.test(rowOf(RH, "PLTR")) && rowOf(RH, "PLTR").indexOf("ไม่ได้กรอกน้ำหนักที่ถือ — นับตามเพดานเกรด 15%") >= 0, rowOf(RH, "PLTR"));
var RW = ST.scan({ series: world(holdSeries), holdings: ["META", "PLTR"], weights: { PLTR: 12, META: 30 }, capital: 10000, now: NOW });
var RWH = P.resultsHtml(RW, { filter: "ALL" });
t("PLTR really held at 12% (a HOLD that is not topped up): the row shows 12% · $1,200 · no \"cap assumed\" note · cash is 68% (100 − 12 − 15 − 5)", />12%</.test(rowOf(RWH, "PLTR")) && rowOf(RWH, "PLTR").indexOf("$1,200") >= 0 && rowOf(RWH, "PLTR").indexOf("นับตามเพดานเกรด") < 0 && /Cash \/ SGOV Reserve[\s\S]{0,200}?68%/.test(RWH) && text(tileOf(RWH, "PLTR")).indexOf("HOLD · 12%") >= 0, rowOf(RWH, "PLTR"));
t("META held at 30% and failing: SELL · target 0% · the row says what is held (ถืออยู่ 30%)", /sdt-b-sell">SELL</.test(rowOf(RWH, "META")) && rowOf(RWH, "META").indexOf("ถืออยู่ 30%") >= 0 && />0%</.test(rowOf(RWH, "META")), rowOf(RWH, "META"));
var RO = ST.scan({ series: world(demoSeries), holdings: ["PLTR"], weights: { PLTR: 22 }, capital: 10000, now: NOW });
t("held above the grade cap (22% against 15%): shown as held, with a note — never trimmed", />22%</.test(rowOf(P.resultsHtml(RO, { filter: "ALL" }), "PLTR")) && rowOf(P.resultsHtml(RO, { filter: "ALL" }), "PLTR").indexOf("ถือเกินเพดานเกรด 15%") >= 0);
var RX = P.resultsHtml(ST.scan({ series: world(demoSeries), holdings: ["PLTR"], weights: { PLTR: 15 }, capital: 10000, now: NOW }), { filter: "ALL" });
t("held at exactly the grade cap (15% against 15%): no note at all — neither \"over the cap\" nor \"cap assumed\" nor \"below the cap\"", />15%</.test(rowOf(RX, "PLTR")) && rowOf(RX, "PLTR").indexOf("ถือเกินเพดานเกรด") < 0 && rowOf(RX, "PLTR").indexOf("นับตามเพดานเกรด") < 0 && rowOf(RX, "PLTR").indexOf("ต่ำกว่าเพดานเกรด") < 0 && rowOf(RX, "PLTR").indexOf("sdt-note") < 0, rowOf(RX, "PLTR"));
var OV = ST.scan({ series: world(function () { return up(1); }), holdings: ["PLTR", "META"], weights: { PLTR: 70, META: 50 }, capital: 10000, now: NOW });
var OVH = P.resultsHtml(OV, { filter: "ALL" });
t("holdings adding up to 120%: a warning names the total and the 20% over · cash shows 0%", /class="sdt-warn sdt-over">[^<]*120%[^<]*เกิน 100% อยู่ 20%/.test(OVH) && /Cash \/ SGOV Reserve[\s\S]{0,200}?>0%</.test(OVH), OVH.slice(OVH.indexOf("sdt-over") - 30, OVH.indexOf("sdt-over") + 260));
t("…and no such warning when the holdings fit", RH.indexOf("sdt-over") < 0 && RWH.indexOf("sdt-over") < 0);
t("…nor when one holding is the whole portfolio: exactly 100% held is not \"over\"", P.resultsHtml(ST.scan({ series: world(function () { return up(1); }), holdings: ["PLTR"], weights: { PLTR: 100 }, capital: 10000, now: NOW }), { filter: "ALL" }).indexOf("sdt-over") < 0);
t("…with no SELL / REDUCE among them the warning does not talk about one, and says there is no cash for an entry or a top-up", (function () { var w = /<p class="sdt-warn sdt-over">([^<]*)<\/p>/.exec(OVH)[1]; return w.indexOf("หลัง SELL") < 0 && w.indexOf("ไม่มีเงินเหลือให้ตัวใหม่หรือเติมกลับ") >= 0; })());
// ten held with no weight entered = 108% (4 × 15 + 6 × 8) — the warning is about what is HELD, whatever today's signals free
var TEN = ["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML"];
function overOf(bear) {
  var res = ST.scan({ series: world(function (tk) { return bear.indexOf(tk) >= 0 ? EMA_BEAR_ABOVE() : up(1); }), holdings: TEN, capital: 10000, now: NOW });
  var m = /<p class="sdt-warn sdt-over">([^<]*)<\/p>/.exec(P.resultsHtml(res, { filter: "ALL" }));
  return { res: res, warn: m ? m[1] : "" };
}
var OV1 = overOf(["SPCX"]), OV2 = overOf(["SPCX", "PLTR"]);
t("108% held and one REDUCE (kept 100.5%): the warning still names the 108% that is held and the 8% over — and adds that 100.5% is left after SELL / REDUCE 50%, so there is no cash",
  OV1.warn.indexOf("น้ำหนักของหุ้นที่ถือรวมกัน 108% — เกิน 100% อยู่ 8%") >= 0 && OV1.warn.indexOf("หลัง SELL / REDUCE 50% ยังเหลือ 100.5%") >= 0 && OV1.warn.indexOf("ไม่มีเงินเหลือให้ตัวใหม่หรือเติมกลับ") >= 0 && OV1.res.totals.counts.BUY === 0, OV1.warn);
t("108% held and two REDUCEs (kept 93%): the warning does not vanish — 108% held, 8% over — and says this round's cash is counted from the 93% left after SELL / REDUCE 50% (never \"no cash\": 7% is handed out)",
  OV2.warn.indexOf("น้ำหนักของหุ้นที่ถือรวมกัน 108% — เกิน 100% อยู่ 8%") >= 0 && OV2.warn.indexOf("เงินที่เหลือรอบนี้คิดจากน้ำหนักหลัง SELL / REDUCE 50% (93%)") >= 0 && OV2.warn.indexOf("ไม่มีเงินเหลือ") < 0 && OV2.res.totals.counts.BUY > 0, OV2.warn || "(no warning)");

console.log("== a held stock whose price did not load ==");
// held, and its price did not load: the weight is kept, but nothing was checked — HOLD must not read as "both rules passed"
var ND = P.resultsHtml(ST.scan({ series: world(function (tk) { return tk === "CBRS" ? undefined : DOWN(); }), holdings: ["CBRS"], weights: { CBRS: 2 }, capital: 10000, now: NOW }), { filter: "ALL", failed: ["CBRS"] });
t("held, no price loaded: the badge reads HOLD · ไม่มีข้อมูล (still a HOLD row keeping its 2%, marked as not judged) · the row says the price is missing and that the weight is kept", /class="sdt-row sdt-hold sdt-unjudged"/.test(rowOf(ND, "CBRS")) && rowOf(ND, "CBRS").indexOf("ไม่มีข้อมูลราคา — ระบบยังไม่ตัดสิน คงน้ำหนักที่ถือไว้") >= 0 && /sdt-badge sdt-b-hold">HOLD · ไม่มีข้อมูล</.test(rowOf(ND, "CBRS")) && rowOf(ND, "CBRS").indexOf("ไม่มีข้อมูลราคา") >= 0 && />2%</.test(rowOf(ND, "CBRS")), rowOf(ND, "CBRS"));
t("…its tile too: HOLD · 2% · ไม่มีข้อมูลราคา — ยังตัดสินไม่ได้", text(tileOf(ND, "CBRS")).indexOf("HOLD · 2%") >= 0 && text(tileOf(ND, "CBRS")).indexOf("ไม่มีข้อมูลราคา — ยังตัดสินไม่ได้") >= 0 && /sdt-t-hold sdt-t-unjudged/.test(tileOf(ND, "CBRS")), tileOf(ND, "CBRS"));
var NH = P.resultsHtml(ST.scan({ series: world(function (tk) { return tk === "CBRS" ? undefined : tk === "SPCX" ? SHORT_UP() : DOWN(); }), holdings: [], capital: 10000, now: NOW }), { filter: "ALL" });
t("…a stock that is not held and did not load keeps its own badge (ไม่มีข้อมูล, no HOLD)", /sdt-b-watch">ไม่มีข้อมูล</.test(rowOf(NH, "CBRS")));
t("…and the \"how it was judged\" line is for held stocks only: a stock that is not held has none — not the one that did not load (CBRS), not the one without SMA 200 (SPCX, which keeps its own \"ประวัติ 128 จาก 200 วัน\")",
  NH.indexOf("sdt-tile-why") < 0 && text(tileOf(NH, "CBRS")).indexOf("ยังตัดสินไม่ได้") < 0 && text(tileOf(NH, "SPCX")).indexOf("ประวัติ 128 จาก 200 วัน") >= 0 && text(tileOf(NH, "SPCX")).indexOf("สัญญาณไม่ครบ") < 0 && NH.indexOf("sdt-unjudged") < 0 && NH.indexOf("sdt-t-unjudged") < 0 && rowOf(NH, "SPCX").indexOf("ระบบยังไม่ตัดสิน") < 0 && rowOf(NH, "CBRS").indexOf("ระบบยังไม่ตัดสิน") < 0, [tileOf(NH, "CBRS"), tileOf(NH, "SPCX")]);

console.log("== Scale Out 50%: EMA 12 ≤ EMA 26 above SMA 200 → REDUCE 50% (down to half the grade cap) ==");
function rowIn(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
var RR = ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], capital: 10000, now: NOW });
var RRH = P.resultsHtml(RR, { filter: "ALL" }), red = rowOf(RRH, "META");
t("fixture: META REDUCE to 7.5% · PLTR HOLD 15% · SHOP BUY 15% · NVDA BUY 5% → invested 42.5% · cash 57.5%", RR.totals.investedPct === 42.5 && RR.totals.cashPct === 57.5 && RR.totals.counts.REDUCE === 1 && RR.totals.counts.SELL === 0 && RR.totals.counts.BUY === 2 && RR.totals.counts.HOLD === 1, RR.totals);
t("the cards follow: 42.5% · $4,250 invested · 57.5% · $5,750 cash · REDUCE 1 · SELL 0", /Total Invested in Stocks[\s\S]{0,200}?42\.5%[\s\S]{0,160}?\$4,250/.test(RRH) && /Cash \/ SGOV Reserve[\s\S]{0,200}?57\.5%[\s\S]{0,160}?\$5,750/.test(RRH) && /data-count="REDUCE">1</.test(RRH) && /data-count="SELL">0</.test(RRH));
t("REDUCE row META (no weight entered): its own row class and badge (REDUCE 50%) · why (EMA 12 ≤ EMA 26) · the target — down to 7.5%, half the grade cap — with no \"from\": the 15% it is counted at is only assumed",
  /class="sdt-row sdt-reduce"/.test(red) && /sdt-badge sdt-b-reduce">REDUCE 50%</.test(red) && red.indexOf("EMA 12 ≤ EMA 26") >= 0 && red.indexOf("<span>ลดให้เหลือ 7.5% (ครึ่งหนึ่งของเพดานเกรด 15%)</span>") >= 0 && red.indexOf("ลดจาก") < 0, red);
t("…the target figures are what stays held: 7.5% · $750 · 2.52 shares at $298.00", />7\.5%</.test(red) && red.indexOf("$750") >= 0 && />2\.52</.test(red) && red.indexOf("$298.00") >= 0, red);
t("…no weight was entered, so the row says the cap was assumed — and asks for the new weight once the half is sold", red.indexOf("ไม่ได้กรอกน้ำหนักที่ถือ — นับตามเพดานเกรด 15%") >= 0 && red.indexOf("ลดแล้วกรอกน้ำหนักใหม่ที่ Current Holdings") >= 0, red);
// the target columns are the whole position after acting — on a REDUCE the row must also say how much to SELL
// …but with the weight only assumed, that amount is what it WOULD be at the full cap — said as such, never as a plain order
t("…and how much to sell is given as what it would be at the full cap, not as an order: ถ้าถือเต็มเพดาน: ขายออก 7.5% ≈ $750 · 2.52 หุ้น (−$750 ÷ $298 — not the Est. Shares column read as an order by luck)",
  red.indexOf("<span>ถ้าถือเต็มเพดาน: ขายออก 7.5% ≈ $750 · 2.52 หุ้น</span>") >= 0 && red.indexOf("<span>ขายออก") < 0, red);
var redLocked = rowOf(P.resultsHtml(RR, { filter: "ALL", locked: true }), "META");
t("…locked: the amount to sell hides its money and shares like the columns do (ขายออก 7.5% ≈ $XXX · XXX หุ้น) — no $750, no 2.52 anywhere in the row", redLocked.indexOf("ขายออก 7.5% ≈ $XXX · XXX หุ้น") >= 0 && redLocked.indexOf("$750") < 0 && redLocked.indexOf("2.52 หุ้น") < 0 && !/>2\.52</.test(redLocked), redLocked);
var redNoCap = rowOf(P.resultsHtml(ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], capital: null, now: NOW }), { filter: "ALL" }), "META");
t("…no capital entered: the amount to sell is the weight alone (ขายออก 7.5%), nothing after it", /<span>ถ้าถือเต็มเพดาน: ขายออก 7\.5%<\/span>/.test(redNoCap), redNoCap);
t("the table explains its target columns once: the whole position after acting — a REDUCE 50% / เติมกลับ row names the amount to trade under the ticker",
  /<p class="sdt-legend sdt-tnote">Target Weight · Target Allocation · Est\. Shares = ขนาดของทั้งสถานะหลังทำตามสัญญาณ[^<]*REDUCE 50%[^<]*เติมกลับ[^<]*ใต้ชื่อหุ้น<\/p>/.test(RRH), RRH.slice(RRH.indexOf("</table>"), RRH.indexOf("</table>") + 400));
t("…ROC 3M below 0 is not a reason here either · \"Close ≤ SMA 200\" is not claimed (META is above it)", rowIn(RR, "META").roc63 < 0 && rowIn(RR, "META").vsSma200Pct > 0 && red.indexOf("ROC 3M ≤ 0") < 0 && red.indexOf("Close ≤ SMA 200") < 0, red);
t("…its five notes are five spans with no loose separator between them (a long note wraps, and a \"·\" left alone on a line reads as a mistake) — the dot is drawn by the stylesheet at the start of each later note",
  count(red.slice(red.indexOf("sdt-note"), red.indexOf("</small>")), /<span/g) === 5 &&red.indexOf("</span> · <span") < 0 && red.indexOf("</span> <span") > 0, red.slice(red.indexOf("sdt-note"), red.indexOf("</small>")));
t("rows are grouped SELL → REDUCE → BUY → HOLD: META (REDUCE) stands before SHOP (BUY), PLTR (HOLD) after NVDA (BUY)", RRH.indexOf('data-ticker="META"') < RRH.indexOf('data-ticker="SHOP"') && RRH.indexOf('data-ticker="NVDA"') < RRH.indexOf('data-ticker="PLTR"'));
t("board: META sits under ถืออยู่ in its own colour, with its target (REDUCE 50% · เหลือ 7.5%) — no \"15% →\": that 15% was never entered", /sdt-t-reduce/.test(tileOf(RRH, "META")) && text(tileOf(RRH, "META")).indexOf("REDUCE 50% · เหลือ 7.5%") >= 0 && text(tileOf(RRH, "META")).indexOf("15% →") < 0 && groupOf(RRH, "held").indexOf('data-board="META"') > 0 && /ถืออยู่ <b>2<\/b>/.test(groupOf(RRH, "held")), tileOf(RRH, "META"));
t("filter: a REDUCE 50% button with its count, between SELL and BUY · pressed → only META's row", /data-filter="REDUCE" aria-pressed="false">REDUCE 50% <b>1<\/b>/.test(RRH) && RRH.indexOf('data-filter="SELL"') < RRH.indexOf('data-filter="REDUCE"') && RRH.indexOf('data-filter="REDUCE"') < RRH.indexOf('data-filter="BUY"') &&
  count(P.resultsHtml(RR, { filter: "REDUCE" }), /<tr class="sdt-row /g) === 1 && rowOf(P.resultsHtml(RR, { filter: "REDUCE" }), "META") !== "" && /data-filter="REDUCE" aria-pressed="true"/.test(P.resultsHtml(RR, { filter: "REDUCE" })));
t("…and with no REDUCE in the scan the empty table says so in the button's own words", /ไม่มีรายการ REDUCE 50%/.test(P.resultsHtml(RES, { filter: "REDUCE" })));
function scaled(w) { var res = ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], weights: { META: w }, capital: 10000, now: NOW }), h = P.resultsHtml(res, { filter: "ALL" }); return { res: res, row: rowOf(h, "META"), tile: tileOf(h, "META") }; }
var R30 = scaled(30), R75 = scaled(7.5), R3 = scaled(3);
t("META really held at 30%: reduce from 30% to 7.5% — half the CAP, not half of what is held · no \"cap assumed\" note", R30.row.indexOf("ลดจาก 30% เหลือ 7.5%") >= 0 && R30.row.indexOf("นับตามเพดานเกรด") < 0 && />7\.5%</.test(R30.row) && text(R30.tile).indexOf("REDUCE 50% · 30% → 7.5%") >= 0, R30.row);
t("…the weight being known, the amount to sell is a plain figure (ขายออก 22.5% ≈ $2,250 · 7.55 หุ้น) — nothing conditional about it", R30.row.indexOf("<span>ขายออก 22.5% ≈ $2,250 · 7.55 หุ้น</span>") >= 0 && R30.row.indexOf("ถ้าถือเต็มเพดาน") < 0, R30.row);
t("META held at 7.5% (already half the cap): the signal is still REDUCE 50%, but there is nothing more to sell — the row says so, is marked done, and no longer asks to reduce",
  /class="sdt-row sdt-reduce sdt-done"/.test(R75.row) && /sdt-b-reduce">REDUCE 50%</.test(R75.row) && R75.row.indexOf("ถืออยู่ 7.5% — ไม่เกินครึ่งหนึ่งของเพดานเกรด 15% แล้ว ไม่ต้องลดเพิ่ม") >= 0 && R75.row.indexOf("ลดจาก") < 0 && R75.row.indexOf("ลดแล้วกรอก") < 0 && />7\.5%</.test(R75.row), R75.row);
t("…its tile too (REDUCE 50% · ถือ 7.5% · ไม่ต้องลดเพิ่ม), marked done · a REDUCE that still has to be done carries no such mark", /sdt-t-reduce sdt-t-done/.test(R75.tile) && text(R75.tile).indexOf("REDUCE 50% · ถือ 7.5% · ไม่ต้องลดเพิ่ม") >= 0 && red.indexOf("sdt-done") < 0 && tileOf(RRH, "META").indexOf("sdt-t-done") < 0, R75.tile);
t("…with nothing to sell there is no amount to sell (7.5% and 3% alike) · a REDUCE from 30% sells 22.5% ≈ $2,250", R75.row.indexOf("ขายออก") < 0 && R3.row.indexOf("ขายออก") < 0 && R30.row.indexOf("ขายออก 22.5% ≈ $2,250 · 7.55 หุ้น") >= 0, R30.row);
t("META held at 3% (below half the cap): keeps its 3% — a REDUCE never raises a weight · cash 62%", />3%</.test(R3.row) && R3.row.indexOf("ถืออยู่ 3% — ไม่เกินครึ่งหนึ่งของเพดานเกรด 15% แล้ว ไม่ต้องลดเพิ่ม") >= 0 && R3.res.totals.cashPct === 62, R3.row);

console.log("== Scale Out 50%: a HOLD below its grade cap is topped back up (เติมกลับ) ==");
var RT = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], weights: { PLTR: 7.5 }, capital: 10000, now: NOW });
var RTH = P.resultsHtml(RT, { filter: "ALL" }), top = rowOf(RTH, "PLTR");
t("PLTR held at 7.5% and meeting all three conditions: still HOLD — the badge adds เติมกลับ · target 15% · $1,500", /class="sdt-row sdt-hold sdt-topup"/.test(top) && /sdt-badge sdt-b-hold sdt-b-topup">HOLD · เติมกลับ</.test(top) && />15%</.test(top) && top.indexOf("$1,500") >= 0, top);
t("…the row says from what to what, and asks for the new weight afterwards · no \"cap assumed\" note", top.indexOf("เติมกลับจาก 7.5% เป็น 15%") >= 0 && top.indexOf("เติมแล้วกรอกน้ำหนักใหม่ที่ Current Holdings") >= 0 && top.indexOf("นับตามเพดานเกรด") < 0, top);
// target 15% = $1,500 is the whole position: what to BUY is the 7.5% that is missing
var topSh = (Math.round(750 / rowIn(RT, "PLTR").close * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
t("…and how much to buy: ซื้อเพิ่ม 7.5% ≈ $750 · " + topSh + " หุ้น — half of the Target Allocation, not all of it", top.indexOf("ซื้อเพิ่ม 7.5% ≈ $750 · " + topSh + " หุ้น") >= 0 && rowIn(RT, "PLTR").allocation === 1500, top);
t("…locked: ซื้อเพิ่ม 7.5% ≈ $XXX · XXX หุ้น", rowOf(P.resultsHtml(RT, { filter: "ALL", locked: true }), "PLTR").indexOf("ซื้อเพิ่ม 7.5% ≈ $XXX · XXX หุ้น") >= 0 && rowOf(P.resultsHtml(RT, { filter: "ALL", locked: true }), "PLTR").indexOf("$750") < 0, rowOf(P.resultsHtml(RT, { filter: "ALL", locked: true }), "PLTR"));
t("a BUY row has no such note (its target columns are the order) · neither has a plain HOLD or a SELL", rowOf(RTH, "SHOP").indexOf("ซื้อเพิ่ม") < 0 && /sdt-b-buy">BUY</.test(rowOf(RTH, "SHOP")) && rowOf(RH, "PLTR").indexOf("ซื้อเพิ่ม") < 0 && rowOf(RH, "META").indexOf("ขายออก 1") < 0 && /sdt-b-sell">SELL</.test(rowOf(RH, "META")), [rowOf(RTH, "SHOP"), rowOf(RH, "META")]);
t("…it is counted as HOLD, not as BUY (BUY 2 · HOLD 1) · invested 35% · cash 65%", /data-count="BUY">2</.test(RTH) && /data-count="HOLD">1</.test(RTH) && RT.totals.investedPct === 35 && /Cash \/ SGOV Reserve[\s\S]{0,200}?65%/.test(RTH), RT.totals);
t("…its tile shows the move (HOLD · เติมกลับ 7.5% → 15%) and is marked as a top-up", /sdt-t-hold sdt-t-topup/.test(tileOf(RTH, "PLTR")) && text(tileOf(RTH, "PLTR")).indexOf("HOLD · เติมกลับ 7.5% → 15%") >= 0 && groupOf(RTH, "held").indexOf('data-board="PLTR"') > 0, tileOf(RTH, "PLTR"));
t("a HOLD that is not topped up keeps the plain badge and tile (the demo's PLTR, no weight entered)", /sdt-badge sdt-b-hold">HOLD</.test(rowOf(RH, "PLTR")) && rowOf(RH, "PLTR").indexOf("sdt-topup") < 0 && tileOf(RH, "PLTR").indexOf("sdt-t-topup") < 0 && rowOf(RH, "PLTR").indexOf("เติมกลับ") < 0);
// only PLTR and META are healthy · META's weight decides how much cash PLTR's top-up finds
function tops(wm, fn) {
  var res = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? (fn ? fn() : up(1)) : tk === "META" ? up(1) : DOWN(); }), holdings: ["PLTR", "META"], weights: { PLTR: 7.5, META: wm }, capital: 10000, now: NOW }), h = P.resultsHtml(res, { filter: "ALL" });
  return { res: res, html: h, row: rowOf(h, "PLTR"), tile: tileOf(h, "PLTR") };
}
var TP = tops(90), TN = tops(92.5), TR = tops(50, BULL_ROC_NEG), TS = tops(50, SHORT_UP);
t("only 2.5% cash left: the amount to buy is that 2.5% ≈ $250", TP.row.indexOf("ซื้อเพิ่ม 2.5% ≈ $250 · ") >= 0, TP.row);
t("only 2.5% cash left: topped up from 7.5% to 10% — the row says the cash ran short of the cap", TP.row.indexOf("เติมกลับจาก 7.5% เป็น 10%") >= 0 && TP.row.indexOf("ได้น้ำหนักเท่าที่เงินเหลือ (เพดาน 15%)") >= 0 && />10%</.test(TP.row) && /sdt-b-topup/.test(TP.row), TP.row);
t("no cash left: plain HOLD at 7.5% — the row says it passes for a top-up but the cash is used up · the tile says it waits for cash",
  /sdt-badge sdt-b-hold">HOLD</.test(TN.row) && TN.row.indexOf("sdt-topup") < 0 && />7\.5%</.test(TN.row) && TN.row.indexOf("ถืออยู่ 7.5% ต่ำกว่าเพดานเกรด 15% · ผ่านเงื่อนไขเติมกลับ แต่เงินจัดสรรครบแล้ว") >= 0 && text(TN.tile).indexOf("HOLD · 7.5% · รอเงินเติมกลับ") >= 0, [TN.row, TN.tile]);
t("ROC 3M below 0 (EMA and SMA 200 fine): HOLD stays 7.5% and the row names the missing condition", /sdt-badge sdt-b-hold">HOLD</.test(TR.row) && />7\.5%</.test(TR.row) && TR.row.indexOf("ถืออยู่ 7.5% ต่ำกว่าเพดานเกรด 15% · ยังไม่เติมกลับ — ROC 3M ≤ 0") >= 0 && text(TR.tile).indexOf("HOLD · 7.5%") >= 0 && text(TR.tile).indexOf("เติมกลับ") < 0, [TR.row, TR.tile]);
t("no SMA 200 yet: HOLD stays 7.5% — not judged, so never topped up · the row says the signals are not complete, with no second line about the top-up",
  />7\.5%</.test(TS.row) && /sdt-b-hold">HOLD · สัญญาณไม่ครบ</.test(TS.row) && TS.row.indexOf("สัญญาณไม่ครบ ระบบยังไม่ตัดสิน — คงน้ำหนักที่ถือไว้") >= 0 && TS.row.indexOf("เติมกลับ") < 0 && TS.row.indexOf("ROC 3M ≤ 0") < 0 && TS.row.indexOf("ต่ำกว่าเพดานเกรด") < 0, TS.row);
// XXX is held (50%) and did not load · YYY is held at 20% and passes: its top-up takes the 30% that is left — which XXX
// (same grade, held too, below its cap) would have been offered first
var TWO = [{ ticker: "XXX", grade: "A", cap: 60 }, { ticker: "YYY", grade: "A", cap: 60 }];
var UTP = ST.scan({ series: { YYY: up(1) }, holdings: ["XXX", "YYY"], weights: { XXX: 50, YYY: 20 }, capital: 10000, now: NOW, watchlist: TWO });
var UTH = P.resultsHtml(UTP, { filter: "ALL", failed: ["XXX"] });
t("a top-up another HELD stock with no data could have taken: the row and the tile say \"ยังไม่ยืนยัน\" and carry the unconfirmed class · the failed-load line points at it without calling it a BUY",
  /class="sdt-row sdt-hold sdt-topup sdt-unconfirmed"/.test(rowOf(UTH, "YYY")) && rowOf(UTH, "YYY").indexOf("ยังไม่ยืนยัน") >= 0 && /sdt-t-unconfirmed/.test(tileOf(UTH, "YYY")) && text(tileOf(UTH, "YYY")).indexOf("HOLD · เติมกลับ 20% → 50% · ยังไม่ยืนยัน") >= 0 &&
  /โหลดราคาไม่ได้ 1 ตัว: XXX[^<]*รายการที่ขึ้นว่า “ยังไม่ยืนยัน”/.test(UTH), [rowOf(UTH, "YYY"), tileOf(UTH, "YYY")]);
t("…and the signals block flags it the same way (a top-up, not settled)", /sdt-sig sdt-sig-topup sdt-sig-unc"/.test(sigOf(UTH, "YYY")) && /<span class="sdt-sig-flag">ยังไม่ยืนยัน<\/span>/.test(sigOf(UTH, "YYY")), sigOf(UTH, "YYY"));
// the held stock is served before any stock that is not held: a missing stock that is NOT held takes nothing from it
var UTN = P.resultsHtml(ST.scan({ series: { YYY: up(1) }, holdings: ["YYY"], weights: { YYY: 20 }, capital: 10000, now: NOW, watchlist: TWO }), { filter: "ALL", failed: ["XXX"] });
t("a stock that is not held and did not load cannot take a top-up's cash (the held stock is filled first): YYY 20% → 60%, settled — no \"ยังไม่ยืนยัน\" anywhere",
  rowOf(UTN, "YYY").indexOf("เติมกลับจาก 20% เป็น 60%") >= 0 && UTN.indexOf("ยังไม่ยืนยัน") < 0 && UTN.indexOf("sdt-unconfirmed") < 0 && UTN.indexOf("sdt-sig-unc") < 0, rowOf(UTN, "YYY"));

console.log("== a BUY that a stock with no data could have taken ==");
// SPCX fails · PLTR (Grade A) did not load · the rest all qualify with the same score → cash runs out inside Grade B:
// as scanned META 15 + SHOP 15 + 8 B × 8 + AMD 6 = 100 · had PLTR loaded: A 45 + 6 B × 8 + AVGO 7 → TSLA and AMD get nothing
var unc = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? undefined : tk === "SPCX" ? DOWN() : up(1); }), holdings: [], capital: 10000, now: NOW });
var UH = P.resultsHtml(unc, { filter: "ALL", failed: ["PLTR"] });
t("the BUY rows PLTR could displace (AVGO · TSLA · AMD) say \"ยังไม่ยืนยัน\" and carry the unconfirmed class", ["AVGO", "TSLA", "AMD"].every(function (tk) { var r = rowOf(UH, tk); return /sdt-b-buy">BUY</.test(r) && r.indexOf("ยังไม่ยืนยัน") >= 0 && /class="sdt-row sdt-buy sdt-unconfirmed"/.test(r); }), rowOf(UH, "TSLA"));
t("…the BUY rows that stand either way (META · SHOP · AMZN · ASML) do not", ["META", "SHOP", "AMZN", "ASML"].every(function (tk) { var r = rowOf(UH, tk); return /sdt-b-buy">BUY</.test(r) && r.indexOf("ยังไม่ยืนยัน") < 0 && r.indexOf("sdt-unconfirmed") < 0; }), rowOf(UH, "META"));
t("…and the line naming the failed ticker points at them", /โหลดราคาไม่ได้ 1 ตัว: PLTR[^<]*ยังไม่ยืนยัน/.test(UH), UH.slice(UH.indexOf("sdt-warn"), UH.indexOf("sdt-warn") + 300));
t("…the board marks them too (TSLA's tile) and leaves the others alone (META's)", text(tileOf(UH, "TSLA")).indexOf("ยังไม่ยืนยัน") >= 0 && /sdt-t-unconfirmed/.test(tileOf(UH, "TSLA")) && text(tileOf(UH, "META")).indexOf("ยังไม่ยืนยัน") < 0);
t("a failed ticker that displaces nobody (CBRS in the demo) → no \"ยังไม่ยืนยัน\" anywhere", P.resultsHtml(RES, { filter: "ALL", failed: ["CBRS"] }).indexOf("ยังไม่ยืนยัน") < 0);

console.log("== filter by action ==");
t("filter buttons carry the counts: ทั้งหมด 19 · SELL 1 · REDUCE 50% 0 · BUY 2 · HOLD 1 · รอเงิน 0 · ไม่ครบเงื่อนไข 15 — the active one is pressed",
  /data-filter="ALL" aria-pressed="true">ทั้งหมด <b>19<\/b>/.test(RH) && /data-filter="SELL" aria-pressed="false">SELL <b>1<\/b>/.test(RH) && /data-filter="REDUCE" aria-pressed="false">REDUCE 50% <b>0<\/b>/.test(RH) && /data-filter="BUY" aria-pressed="false">BUY <b>2<\/b>/.test(RH) && /data-filter="HOLD" aria-pressed="false">HOLD <b>1<\/b>/.test(RH) &&
  /data-filter="WAIT" aria-pressed="false">รอเงิน <b>0<\/b>/.test(RH) && /data-filter="WATCH" aria-pressed="false">ไม่ครบเงื่อนไข <b>15<\/b>/.test(RH) && count(RH, /class="sdt-filter /g) === 7);
var FB = P.resultsHtml(RES, { filter: "BUY" });
t("filter BUY → only the 2 BUY rows (no cash row) · the BUY button is pressed · the cards do not change", count(FB, /<tr class="sdt-row /g) === 2 && rowOf(FB, "SHOP") !== "" && rowOf(FB, "NVDA") !== "" && /data-filter="BUY" aria-pressed="true"/.test(FB) && /Total Invested in Stocks/.test(FB));
t("filter รอเงิน → the 10 stocks that pass but found no cash", count(P.resultsHtml(full, { filter: "WAIT" }), /<tr class="sdt-row sdt-wait"/g) === 10 && count(P.resultsHtml(full, { filter: "WAIT" }), /<tr class="sdt-row /g) === 10);
var noSell = ST.scan({ series: world(function () { return DOWN(); }), holdings: [], capital: 10000, now: NOW });
t("filter with no rows → one line saying there is none, in the filter's own words", /ไม่มีรายการ SELL/.test(P.resultsHtml(noSell, { filter: "SELL" })) && /ไม่มีรายการ รอเงิน/.test(P.resultsHtml(noSell, { filter: "WAIT" })));

console.log("== Privacy Lock: the user's money is masked, market data is not ==");
var LH = P.resultsHtml(RES, { filter: "ALL", locked: true });
t("locked: no dollar amounts of the portfolio ($3,500 · $1,500 · $6,500 gone) → $XXX · share counts → XXX", LH.indexOf("$3,500") < 0 && LH.indexOf("$1,500") < 0 && LH.indexOf("$6,500") < 0 && LH.indexOf("$XXX") >= 0 && />XXX</.test(rowOf(LH, "SHOP")) && !/>2\.22</.test(LH));
t("locked: prices, percentages and signals stay (close $676.00 · 15% · BUY)", rowOf(LH, "SHOP").indexOf("$676.00") >= 0 && />15%</.test(rowOf(LH, "SHOP")) && /sdt-b-buy">BUY</.test(rowOf(LH, "SHOP")) && /35%/.test(LH));
var LC = P.configHtml(CFGW, { asOf: RES.asOf, locked: true });
t("locked: the capital field is blank with a placeholder (10000 not in the HTML)", /<input[^>]*id="sdtCapital"[^>]*value=""/.test(LC) && /placeholder="ล็อกอยู่ — ใส่ค่าใหม่ได้"/.test(LC) && LC.indexOf("10000") < 0, LC.slice(0, 300));
t("no ฿ anywhere · no title attribute carrying money", (RH + CH + LH).indexOf("฿") < 0 && !/title="[^"]*\$/.test(RH + CH));
var nocap = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: null, now: NOW });
t("no valid capital → percentages only, dollar cells show — and a hint asks for the capital", /กรอกเงินทุน/.test(P.resultsHtml(nocap, { filter: "ALL", capitalInvalid: true })) && P.resultsHtml(nocap, { filter: "ALL", capitalInvalid: true }).indexOf("$NaN") < 0 && P.resultsHtml(nocap, { filter: "ALL", capitalInvalid: true }).indexOf("null") < 0);

console.log("== Current Holdings: its own card · two sources ==");
// AI Portfolio Manager's two answers. Portfolio Value 8,000,000 = held 6,000,000 + cash 2,000,000:
//   META 1.5M (18.75%) · PLTR 0.9M (11.25%) · QQQM 3M (37.5%, not in the watchlist) · SGOV 0.6M (7.5%, the model's cash) · cash 25%
function pmRow(sym, mv, extra) { var o = { canonicalSymbol: sym, isHolding: true, marketValue: mv, assetName: sym + " Inc", assetType: "stock", portfolioBucket: "" }; Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return o; }
function pmDoc(cash) {
  var d = { currentQuarter: "2026-Q4", quarters: { "2026-Q4": { assets: [{ type: "foreign-stock", name: "หุ้นนอก", manualValue: 7500000 }] } } };
  if (cash != null) d.foreignSleeve = { cash: cash, updatedAt: "2026-12-14T10:00:00.000Z" };
  return { data: d };
}
var PM_ROWS = [pmRow("META", 1500000), pmRow("PLTR", 900000), pmRow("QQQM", 3000000), pmRow("SGOV", 600000)];
var PM_OK = { holdings: PM_ROWS, portfolio: pmDoc(2000000) };
var PMX = A.ctx.SystemTradingPM;
var PV = PMX.viewOf(PM_ROWS, pmDoc(2000000), { now: NOW });
function pmState(view, at) { return { state: "ok", view: view, at: at === undefined ? "14:32" : at }; }
var CFGM = P.cleanConfig({ capital: 10000, holdings: ["META", "PLTR"], weights: { PLTR: 12 }, source: "manual" });
t("config: the source of the holdings is stored — \"manual\" when chosen, AI Portfolio Manager (\"pm\") for anything else", CFGM.source === "manual" && P.cleanConfig({ source: "pm" }).source === "pm" && P.cleanConfig({ source: "x" }).source === "pm" && P.cleanConfig({ source: 5 }).source === "pm" && P.cleanConfig(null).source === "pm");
var HM = P.holdingsHtml(CFGM, {});
t("the holdings are a card of their own, no longer inside the config card", /^<section class="gc-card gc-neutral sdt-card sdt-holdings"/.test(HM) && CH.indexOf("sdt-holdings") < 0 && CH.indexOf("sdt-tk") < 0 && CH.indexOf("Current Holdings") < 0, HM.slice(0, 200));
t("two source buttons, the chosen one pressed: จาก AI Portfolio Manager · กรอกเอง", count(HM, /<button type="button" class="sdt-src"/g) === 2 && /class="sdt-src" data-src="pm" aria-pressed="false">จาก AI Portfolio Manager</.test(HM) && /class="sdt-src" data-src="manual" aria-pressed="true">กรอกเอง</.test(HM), HM.slice(0, 600));
// ---- source: manual (what the page did before)
t("กรอกเอง: 19 holding toggles, each a button with its ticker and pressed state", count(HM, /<button type="button" class="sdt-tk"/g) === 19 && ALL.every(function (tk) { return HM.indexOf('data-tk="' + tk + '" aria-pressed=') >= 0; }) &&
  /data-tk="META" aria-pressed="true"/.test(HM) && /data-tk="PLTR" aria-pressed="true"/.test(HM) && /data-tk="SHOP" aria-pressed="false"/.test(HM) && count(HM, /class="sdt-tk" data-tk="[A-Z]+" aria-pressed="true"/g) === 2 && />2<\/b> ตัว/.test(HM));
t("กรอกเอง: toggles are grouped by grade with the cap written out (A 15% · B 8% · C 5%)", /Grade A · สูงสุด 15% ต่อตัว/.test(text(HM)) && /Grade B · สูงสุด 8% ต่อตัว/.test(text(HM)) && /Grade C · สูงสุด 5% ต่อตัว/.test(text(HM)) &&
  HM.indexOf('data-g="0">A<') < HM.indexOf('data-tk="SPCX"') && HM.indexOf('data-tk="SHOP"') < HM.indexOf('data-g="1">B<') && HM.indexOf('data-g="2">C<') < HM.indexOf('data-tk="HOOD"'), text(HM).slice(0, 300));
function wl(html, tk) { var m = new RegExp('<label class="sdt-wl" data-tk="' + tk + '"( hidden)?><input[^>]*>').exec(html); return m ? m[0] : ""; }
t("กรอกเอง: every stock has a weight field · only the held ones show it (META, PLTR) · the rest are hidden", count(HM, /<input class="gc-field sdt-w"/g) === 19 && wl(HM, "PLTR").indexOf(" hidden") < 0 && wl(HM, "META").indexOf(" hidden") < 0 && wl(HM, "SHOP").indexOf(" hidden") > 0 && count(HM, /<label class="sdt-wl" data-tk="[A-Z]+" hidden>/g) === 17);
t("กรอกเอง: PLTR's field holds the 12 that was entered · META's is blank and shows its grade cap (15) as the placeholder · each is labelled", /value="12"/.test(wl(HM, "PLTR")) && /value=""/.test(wl(HM, "META")) && /placeholder="15"/.test(wl(HM, "META")) && /placeholder="5"/.test(wl(HM, "NVDA")) && /aria-label="น้ำหนักที่ถือจริงของ PLTR เป็นเปอร์เซ็นต์"/.test(wl(HM, "PLTR")), [wl(HM, "PLTR"), wl(HM, "META")]);
t("กรอกเอง: nothing of AI Portfolio Manager is shown or claimed (no PM note, no outside line, no error) — whatever the PM read says", HM.indexOf("sdt-pm-") < 0 && HM.indexOf("sdt-warn") < 0 && P.holdingsHtml(CFGM, { pm: pmState(PV) }) === HM && P.holdingsHtml(CFGM, { pm: { state: "error", error: "x" } }) === HM);
t("กรอกเอง: the same under the Privacy Lock — weights are percentages and stay (PLTR 12)", P.holdingsHtml(CFGM, { locked: true }) === HM && /value="12"/.test(wl(HM, "PLTR")));
t("กรอกเอง: the card says how to use it — tap to choose · the field is the weight really held, blank = the grade cap", /แตะเพื่อเลือกหุ้นที่ถืออยู่/.test(HM) && /ช่องข้างชื่อ = น้ำหนักที่ถือจริง \(% ของพอร์ต\) · เว้นว่างได้ ระบบจะนับตามเพดานของเกรด/.test(HM));
// ---- source: AI Portfolio Manager, read
var CFGP = P.cleanConfig({ capital: 10000, holdings: ["SHOP"], weights: { SHOP: 3 } });   // what was typed by hand is NOT what shows
var HP = P.holdingsHtml(CFGP, { pm: pmState(PV) });
function chip(html, tk) { var m = new RegExp('<span class="sdt-tk sdt-tk-pm" data-tk="' + tk + '" data-held="(true|false)">(.*?)</span></span>').exec(html); return m ? { held: m[1] === "true", text: text(m[2]) } : null; }
t("จาก AI Portfolio Manager: the stocks PM holds are marked held with PM's weight — META 18.75% · PLTR 11.25% · count 2", chip(HP, "META").held && chip(HP, "META").text === "META 18.75%" && chip(HP, "PLTR").text === "PLTR 11.25%" && />2<\/b> ตัว/.test(HP) && /data-src="pm" aria-pressed="true"/.test(HP), [chip(HP, "META"), chip(HP, "PLTR")]);
t("…what was typed by hand is not shown: SHOP (held by hand, not in PM) is not held here · all 19 stocks are listed", chip(HP, "SHOP").held === false && chip(HP, "SHOP").text === "SHOP" && count(HP, /class="sdt-tk sdt-tk-pm"/g) === 19 && count(HP, /data-held="true"/g) === 2, chip(HP, "SHOP"));
t("…read only: no toggle button, no weight field — the chips are text", HP.indexOf('<button type="button" class="sdt-tk"') < 0 && HP.indexOf("<input") < 0 && count(HP, /<button/g) === 2);
t("…it says where the numbers come from, with a link to that page, when they were read, and how the weight is worked out (held stocks + the cash entered there)",
  /หุ้นที่ถือและน้ำหนักดึงจาก <a href="\/portfolio-manager">AI Portfolio Manager<\/a>/.test(HP) && /<span class="sdt-pm-at"> · อ่านเมื่อ 14:32 น\.<\/span>/.test(HP) && /น้ำหนัก = มูลค่าที่ถือ ÷ \(หุ้นต่างประเทศที่ถือ \+ เงินสดรอซื้อ\)/.test(text(HP)) && /หน้านี้อ่านอย่างเดียว/.test(text(HP)), text(HP).slice(0, 400));
t("…what PM holds outside the watchlist is named with its weight, and said to be neither a signal nor cash: QQQM 37.5%", /<p class="sdt-pm-out">[^<]*<b>QQQM<\/b> 37\.5%/.test(HP) && /ไม่มีสัญญาณในหน้านี้/.test(text(HP)) && /ไม่นับเป็นเงินสด/.test(text(HP)) && HP.slice(HP.indexOf("sdt-pm-out")).indexOf("SGOV") !== HP.slice(HP.indexOf("sdt-pm-out")).indexOf("QQQM"), HP.slice(HP.indexOf("sdt-pm-out"), HP.indexOf("sdt-pm-out") + 300));
t("…PM's cash and SGOV (the model's own cash): เงินสดรอซื้อ 25% · SGOV 7.5% นับเป็นเงินสด", /<p class="sdt-pm-cash">[^<]*เงินสดรอซื้อ[^<]*<b>25%<\/b>[^<]*SGOV 7\.5% นับเป็นเงินสด/.test(HP) && !/<p class="sdt-pm-out">[^<]*(?:<b>[A-Z]+<\/b>[^<]*)*<b>SGOV<\/b>/.test(HP), HP.slice(HP.indexOf("sdt-pm-cash"), HP.indexOf("sdt-pm-cash") + 200));
t("…no money anywhere in the card: percentages only (no ฿, no $, none of the amounts)", HP.indexOf("฿") < 0 && HP.indexOf("$") < 0 && !/1500000|1,500,000|8000000|2000000|2,000,000/.test(HP));
t("…the same under the Privacy Lock — percentages are not the user's money (AI Portfolio Manager shows them locked too)", P.holdingsHtml(CFGP, { pm: pmState(PV), locked: true }) === HP);
var HE = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf(PM_ROWS, pmDoc(null), { now: NOW })) });
t("no cash entered on the PM page: the weights stand on the Quarterly Editor's total (META 20%) and the card says which base it used", chip(HE, "META").text === "META 20%" && /มูลค่าหุ้นต่างประเทศใน Quarterly Editor/.test(text(HE)) && /เงินสดรอซื้อ[^<]*<b>20%<\/b>/.test(HE), text(HE).slice(0, 400));
var HS2 = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf(PM_ROWS, null, { now: NOW })) });
t("no portfolio total at all: % of the held stocks themselves (META 25%) — the card says there is no waiting cash to count this round, and shows none · SGOV (10%) is still the model's cash",
  chip(HS2, "META").text === "META 25%" && /น้ำหนักคิดจากหุ้นที่ถือรวมกัน/.test(text(HS2)) && /ไม่มีเงินสดรอซื้อให้นับ/.test(text(HS2)) && !/<p class="sdt-pm-cash">[^<]*เงินสดรอซื้อ/.test(HS2) && /<p class="sdt-pm-cash">SGOV 10% นับเป็นเงินสด/.test(HS2), text(HS2).slice(0, 400));
var HQ = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf(PM_ROWS, { data: { currentQuarter: "2026-Q3", quarters: { "2026-Q3": { assets: [{ type: "foreign-stock", manualValue: 7500000 }] } }, foreignSleeve: { cash: 2000000 } } }, { now: NOW })) });
t("cash entered on the PM page but the Editor's latest quarter has ended: the Editor's total is the base, and the card says why", chip(HQ, "META").text === "META 20%" && /ไตรมาสล่าสุดใน Quarterly Editor จบแล้วตามปฏิทิน/.test(text(HQ)) && /มูลค่าหุ้นต่างประเทศใน Quarterly Editor/.test(text(HQ)), text(HQ).slice(0, 400));
t("the cash line says where its number comes from: entered on the PM page (base pm) · the Editor's total minus the stocks held (base editor)",
  /<p class="sdt-pm-cash">เงินสดรอซื้อ \(กรอกในหน้า AI Portfolio Manager\) <b>25%<\/b>/.test(HP) && /<p class="sdt-pm-cash">เงินสดรอซื้อ \(มูลค่าใน Quarterly Editor − หุ้นที่ถือ\) <b>20%<\/b>/.test(HE), [HP.slice(HP.indexOf("sdt-pm-cash"), HP.indexOf("sdt-pm-cash") + 120), HE.slice(HE.indexOf("sdt-pm-cash"), HE.indexOf("sdt-pm-cash") + 120)]);
// the Editor is looking at an older quarter (2026-Q3 · 10,000,000) while 2026-Q4 exists
var HPAST = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf(PM_ROWS, { data: { currentQuarter: "2026-Q3", quarters: { "2026-Q3": { assets: [{ type: "foreign-stock", manualValue: 10000000 }] }, "2026-Q4": { assets: [{ type: "foreign-stock", manualValue: 7500000 }] } }, foreignSleeve: { cash: 2000000 } } }, { now: NOW })) });
t("cash entered on the PM page but the Editor is open on an older quarter: the card says that — not that no cash was entered, not that the quarter has ended (META 15% of that quarter's total)",
  chip(HPAST, "META").text === "META 15%" && /Quarterly Editor เปิดไตรมาสเก่าอยู่ เงินสดรอซื้อที่กรอกไว้จึงยังไม่ถูกใช้ — น้ำหนักคิดเทียบกับมูลค่าหุ้นต่างประเทศใน Quarterly Editor/.test(text(HPAST)) && text(HPAST).indexOf("ยังไม่ได้กรอกเงินสดรอซื้อ") < 0 && text(HPAST).indexOf("จบแล้วตามปฏิทิน") < 0, text(HPAST).slice(0, 400));
// two holdings outside the watchlist: Portfolio Value 8,000,000 = 6.5M held (QQQM 3M · VOO 0.5M among them) + 1.5M cash
var HO2 = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf(PM_ROWS.concat([pmRow("VOO", 500000)]), pmDoc(1500000), { now: NOW })) });
t("several holdings outside the watchlist: each with its weight, heaviest first, then what they add up to (QQQM 37.5% · VOO 6.25% · รวม 43.75%) — a single one has no total to add",
  /<p class="sdt-pm-out">[^<]*<b>QQQM<\/b> 37\.5% · <b>VOO<\/b> 6\.25% · รวม 43\.75% — ไม่มีสัญญาณในหน้านี้/.test(HO2) && /<p class="sdt-pm-out">[^<]*<b>QQQM<\/b> 37\.5% — ไม่มีสัญญาณในหน้านี้/.test(HP), [HO2.slice(HO2.indexOf("sdt-pm-out"), HO2.indexOf("sdt-pm-out") + 260), HP.slice(HP.indexOf("sdt-pm-out"), HP.indexOf("sdt-pm-out") + 200)]);
var PVD = PMX.viewOf([pmRow("GOOG", 600000), pmRow("GOOGL", 400000), pmRow("META", 1000000)], null, { now: NOW });
t("both Alphabet share classes held in PM: one chip, GOOG, with the two together (50%) — and it says GOOGL is in it", chip(P.holdingsHtml(CFGP, { pm: pmState(PVD) }), "GOOG").text === "GOOG 50% · รวม GOOGL" && chip(P.holdingsHtml(CFGP, { pm: pmState(PVD) }), "META").text === "META 50%", chip(P.holdingsHtml(CFGP, { pm: pmState(PVD) }), "GOOG"));
var HN = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf([pmRow("META", 0), pmRow("PLTR", null)], null, { now: NOW })) });
t("held in PM with no value entered: still marked held, and the chip says so instead of a weight (ไม่มีมูลค่า)", chip(HN, "META").held && chip(HN, "META").text === "META ไม่มีมูลค่า" && chip(HN, "PLTR").text === "PLTR ไม่มีมูลค่า", [chip(HN, "META"), chip(HN, "PLTR")]);
var H0 = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf([], pmDoc(2000000), { now: NOW })) });
t("PM holds no foreign stock at all: nothing is held (0), and the card says so — no outside line, no cash line", />0<\/b> ตัว/.test(H0) && /AI Portfolio Manager ยังไม่มีหุ้นต่างประเทศที่ถืออยู่/.test(text(H0)) && H0.indexOf("sdt-pm-out") < 0 && count(H0, /data-held="true"/g) === 0, text(H0).slice(0, 300));
t("no read time known → the card simply does not show one", P.holdingsHtml(CFGP, { pm: pmState(PV, null) }).indexOf("อ่านเมื่อ") < 0);
t("a ticker PM holds is text, never markup (<b>X</b> as a symbol is escaped)", (function () { var h = P.holdingsHtml(CFGP, { pm: pmState(PMX.viewOf([pmRow("<I>X", 5)], null, { now: NOW })) }); return h.indexOf("<I>") < 0 && h.indexOf("&lt;I&gt;X") > 0; })());
// ---- source: AI Portfolio Manager, not read (yet)
var HW = P.holdingsHtml(CFGP, { pm: { state: "loading" } });
t("PM not answered yet: the card says it is reading — no chips, no count, nothing typed by hand shown as if it were PM's", /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(HW) && HW.indexOf("sdt-tk") < 0 && /id="sdtHeldCount">—</.test(HW) && P.holdingsHtml(CFGP, {}).indexOf("กำลังอ่าน") > 0, HW);
var HF = P.holdingsHtml(CFGP, { pm: { state: "error", error: "ต้องใส่รหัสผ่านก่อน (HTTP 401)" } });
t("PM could not be read: a warning names the reason and says the hand-typed holdings are used this round — and how to try again",
  /<p class="sdt-warn sdt-pm-err" role="status">อ่านหุ้นที่ถือจาก AI Portfolio Manager ไม่ได้ — ต้องใส่รหัสผ่านก่อน \(HTTP 401\) · รอบนี้ใช้หุ้นและน้ำหนักที่กรอกเองในเครื่องนี้แทน · กด Refresh \/ Scan Signals เพื่อลองอ่านใหม่<\/p>/.test(HF), HF.slice(0, 700));
t("…then the hand-typed holdings are shown and can be edited (SHOP held, its 3 in the field) — the source button still says AI Portfolio Manager", /data-tk="SHOP" aria-pressed="true"/.test(HF) && /value="3"/.test(wl(HF, "SHOP")) && count(HF, /<button type="button" class="sdt-tk"/g) === 19 && /data-src="pm" aria-pressed="true"/.test(HF) && />1<\/b> ตัว/.test(HF));
t("…an error text is text, never markup", P.holdingsHtml(CFGP, { pm: { state: "error", error: "<b>x</b>" } }).indexOf("<b>x</b>") < 0);

console.log("== results when the holdings come from AI Portfolio Manager ==");
var SPL = PMX.splitOf(PV, ALL);
var RPM = ST.scan({ series: world(scaleSeries), holdings: SPL.holdings, weights: SPL.weights, outside: SPL.outsidePct, capital: 10000, now: NOW });
var RPH = P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside });
t("fixture: META 18.75% REDUCE → 7.5% · PLTR 11.25% topped up → 15% · outside 37.5% · SHOP 15 + NVDA 5 → invested 42.5% · cash 20%",
  rowIn2(RPM, "META").action === "REDUCE" && rowIn2(RPM, "META").weight === 7.5 && rowIn2(RPM, "PLTR").weight === 15 && RPM.totals.outsidePct === 37.5 && RPM.totals.investedPct === 42.5 && RPM.totals.cashPct === 20, RPM.totals);
function rowIn2(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
t("the hints point at AI Portfolio Manager, not at a field that is not there: ลดแล้วแก้มูลค่าที่หน้า AI Portfolio Manager · เติมแล้วแก้มูลค่าที่หน้า AI Portfolio Manager",
  rowOf(RPH, "META").indexOf("ลดแล้วแก้มูลค่าที่หน้า AI Portfolio Manager") >= 0 && rowOf(RPH, "PLTR").indexOf("เติมแล้วแก้มูลค่าที่หน้า AI Portfolio Manager") >= 0 && RPH.indexOf("กรอกน้ำหนักใหม่ที่ Current Holdings") < 0, [rowOf(RPH, "META"), rowOf(RPH, "PLTR")]);
t("…the weights are PM's, to two decimals: ลดจาก 18.75% เหลือ 7.5% · ขายออก 11.25% ≈ $1,125 · เติมกลับจาก 11.25% เป็น 15% · ซื้อเพิ่ม 3.75% ≈ $375", rowOf(RPH, "META").indexOf("ลดจาก 18.75% เหลือ 7.5%") >= 0 && rowOf(RPH, "META").indexOf("ขายออก 11.25% ≈ $1,125") >= 0 && rowOf(RPH, "PLTR").indexOf("เติมกลับจาก 11.25% เป็น 15%") >= 0 && rowOf(RPH, "PLTR").indexOf("ซื้อเพิ่ม 3.75% ≈ $375") >= 0, rowOf(RPH, "META"));
t("the stocks held outside the watchlist have a row of their own above the cash row: นอกระบบ · QQQM 37.5% · 37.5% · $3,750 — so the Target Weight column adds up to 100",
  /<tr class="sdt-row sdt-outside">/.test(RPH) && RPH.indexOf('<tr class="sdt-row sdt-outside">') < RPH.indexOf('<tr class="sdt-row sdt-cash"') && /sdt-b-watch">นอกระบบ</.test(outsideRow(RPH)) && outsideRow(RPH).indexOf("QQQM 37.5%") >= 0 && />37\.5%</.test(outsideRow(RPH)) && outsideRow(RPH).indexOf("$3,750") >= 0 && outsideRow(RPH).indexOf("ไม่มีสัญญาณ") >= 0, outsideRow(RPH));
function outsideRow(html) { var i = html.indexOf('<tr class="sdt-row sdt-outside">'); return i < 0 ? "" : html.slice(i, html.indexOf("</tr>", i)); }
t("…locked: its money is masked like every other row's ($XXX, no $3,750)", outsideRow(P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside, locked: true })).indexOf("$XXX") >= 0 && P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside, locked: true }).indexOf("$3,750") < 0);
t("…it is not a stock row: gone under any filter, and never counted in ทั้งหมด (still 19)", outsideRow(P.resultsHtml(RPM, { filter: "BUY", pm: true, outside: SPL.outside })) === "" && /data-filter="ALL" aria-pressed="true">ทั้งหมด <b>19<\/b>/.test(RPH));
t("…and the invested card says it beside the model's own 42.5%: + นอก watchlist 37.5% · cash card 20% · $2,000", /Total Invested in Stocks[\s\S]{0,260}?42\.5%[\s\S]{0,200}?<span class="sdt-sum-out">\+ นอก watchlist 37\.5%<\/span>/.test(RPH) && /Cash \/ SGOV Reserve[\s\S]{0,200}?20%[\s\S]{0,160}?\$2,000/.test(RPH), RPH.slice(RPH.indexOf("Total Invested"), RPH.indexOf("Total Invested") + 400));
t("nothing outside → no such row, no such line (the demo)", RH.indexOf("sdt-outside") < 0 && RH.indexOf("sdt-sum-out") < 0 && RH.indexOf("นอก watchlist") < 0);
var RNV = ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], capital: 10000, now: NOW });
t("a stock PM holds with no value: the row says the cap was assumed because PM has no value — not \"ไม่ได้กรอก\"", rowOf(P.resultsHtml(RNV, { filter: "ALL", pm: true }), "META").indexOf("ไม่มีมูลค่าใน AI Portfolio Manager — นับตามเพดานเกรด 15%") >= 0 && P.resultsHtml(RNV, { filter: "ALL", pm: true }).indexOf("ไม่ได้กรอกน้ำหนักที่ถือ") < 0 &&
  rowOf(P.resultsHtml(RNV, { filter: "ALL" }), "META").indexOf("ไม่ได้กรอกน้ำหนักที่ถือ — นับตามเพดานเกรด 15%") >= 0, rowOf(P.resultsHtml(RNV, { filter: "ALL", pm: true }), "META"));
t("nothing of the watchlist held in PM: the board's ถืออยู่ group says that (not \"ยังไม่ได้เลือกหุ้นที่ถือ\")", /ไม่มีหุ้นใน watchlist ที่ถืออยู่ใน AI Portfolio Manager/.test(groupOf(P.resultsHtml(full, { filter: "ALL", pm: true }), "held")) && /ยังไม่ได้เลือกหุ้นที่ถือ/.test(groupOf(FH, "held")));
var OVP = ST.scan({ series: world(function () { return up(1); }), holdings: ["PLTR", "META"], weights: { PLTR: 50, META: 30 }, outside: 37.5, capital: 10000, now: NOW });
var ovp = /<p class="sdt-warn sdt-over">([^<]*)<\/p>/.exec(P.resultsHtml(OVP, { filter: "ALL", pm: true, outside: SPL.outside }));
t("held 80% + outside 37.5% = 117.5%: the warning counts both, says how much of it is outside the watchlist, and points at AI Portfolio Manager",
  !!ovp && ovp[1].indexOf("น้ำหนักของหุ้นที่ถือรวมกัน 117.5% (รวมหุ้นนอก watchlist 37.5%) — เกิน 100% อยู่ 17.5%") >= 0 && ovp[1].indexOf("ตรวจมูลค่าที่หน้า AI Portfolio Manager (ตัวที่ไม่มีมูลค่าถูกนับตามเพดานเกรด)") >= 0 && ovp[1].indexOf("Current Holdings") < 0 && ovp[1].indexOf("ไม่มีเงินเหลือให้ตัวใหม่หรือเติมกลับ") >= 0, ovp && ovp[1]);
// six stocks of equal value and no cash on the PM page: 16.666…% each, exactly 100% together
var SPL6 = PMX.splitOf(PMX.viewOf(["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY"].map(function (tk) { return pmRow(tk, 1000000); }), pmDoc(0), { now: NOW }), ALL);
var R6 = ST.scan({ series: world(function () { return up(1); }), holdings: SPL6.holdings, weights: SPL6.weights, outside: SPL6.outsidePct, capital: 10000, now: NOW });
t("PM weights that are exactly 100% together (six equal stocks, cash 0) raise no \"over 100%\" warning — the fractions are rounded together, not to 100.02%",
  SPL6.holdings.length === 6 && R6.totals.heldPct === 100 && R6.totals.overPct === 0 && P.resultsHtml(R6, { filter: "ALL", pm: true, outside: SPL6.outside }).indexOf("sdt-over") < 0 && /Total Invested in Stocks[\s\S]{0,200}?>100%</.test(P.resultsHtml(R6, { filter: "ALL", pm: true, outside: SPL6.outside })), R6.totals);

console.log("== the buy / sell signals, large, above everything else ==");
function sigOf(html, tk) { var i = html.indexOf('data-signal="' + tk + '"'); if (i < 0) return ""; return html.slice(html.lastIndexOf("<div", i), html.indexOf("</div>", i)); }
function sideOf(html, side) { var i = html.indexOf('data-side="' + side + '"'); if (i < 0) return ""; var e = html.indexOf('data-side="', i + 12); return html.slice(i, e < 0 ? html.indexOf("</section>", i) : e); }
function heroOf(html) { var i = html.indexOf('<section class="gc-card gc-neutral sdt-card sdt-signals'); return i < 0 ? "" : html.slice(i, html.indexOf("</section>", i)); }
t("the signals block is the first thing in the results — before the cards, the board and the table", RH.indexOf('<section class="gc-card gc-neutral sdt-card sdt-signals') === 0 && RH.indexOf("sdt-signals") < RH.indexOf("sdt-summary") && RH.indexOf("sdt-summary") < RH.indexOf("sdt-board") && /<h2 class="sdt-sig-h">สัญญาณซื้อ \/ ขายวันนี้/.test(heroOf(RH)), RH.slice(0, 200));
t("two sides with their counts — ขาย / ลด 1 (META) · ซื้อ / เติม 2 (SHOP, NVDA) — each stock once, on its side", /ขาย \/ ลด <b>1<\/b>/.test(sideOf(RH, "sell")) && /ซื้อ \/ เติม <b>2<\/b>/.test(sideOf(RH, "buy")) && count(heroOf(RH), /data-signal="/g) === 3 && sideOf(RH, "sell").indexOf('data-signal="META"') > 0 && sideOf(RH, "buy").indexOf('data-signal="SHOP"') > 0 && sideOf(RH, "buy").indexOf('data-signal="NVDA"') > 0, heroOf(RH));
t("SELL (no weight known): the action's own badge, the ticker, its grade, why (Close ≤ SMA 200) and \"all that is held\" — no invented amount",
  /sdt-sig sdt-sig-sell"/.test(sigOf(RH, "META")) && /sdt-badge sdt-b-sell">SELL</.test(sigOf(RH, "META")) && /<b class="sdt-sig-tk">META<\/b>/.test(sigOf(RH, "META")) && /<span class="sdt-sig-amt">ขายทั้งหมดที่ถืออยู่<\/span>/.test(sigOf(RH, "META")) && /<span class="sdt-sig-why">Close ≤ SMA 200<\/span>/.test(sigOf(RH, "META")) && text(sigOf(RH, "META")).indexOf("15%") < 0, sigOf(RH, "META"));
var metaClose = rowIn2(RW, "META").close;
t("SELL with the weight known (30%): ขายทั้งหมด 30% ≈ $3,000 · shares at its close", sigOf(RWH, "META").indexOf("ขายทั้งหมด 30% ≈ $3,000 · " + (Math.round(3000 / metaClose * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " หุ้น") >= 0, sigOf(RWH, "META"));
t("BUY: ซื้อ 15% ≈ $1,500 · 2.22 หุ้น · why: all three conditions met", /sdt-sig sdt-sig-buy"/.test(sigOf(RH, "SHOP")) && /sdt-badge sdt-b-buy">BUY</.test(sigOf(RH, "SHOP")) && sigOf(RH, "SHOP").indexOf("ซื้อ 15% ≈ $1,500 · 2.22 หุ้น") >= 0 && /<span class="sdt-sig-why">ผ่านครบ 3 เงื่อนไข<\/span>/.test(sigOf(RH, "SHOP")) && sigOf(RH, "NVDA").indexOf("ซื้อ 5% ≈ $500 · 1.29 หุ้น") >= 0, sigOf(RH, "SHOP"));
t("REDUCE 50% still to do, the weight known (PM's 18.75%): on the sell side, with how much to sell and what stays — ขายออก 11.25% ≈ $1,125 · 3.78 หุ้น → เหลือ 7.5%",
  sideOf(RPH, "sell").indexOf('data-signal="META"') > 0 && /sdt-sig sdt-sig-reduce"/.test(sigOf(RPH, "META")) && /sdt-b-reduce">REDUCE 50%</.test(sigOf(RPH, "META")) && sigOf(RPH, "META").indexOf('<span class="sdt-sig-amt">ขายออก 11.25% ≈ $1,125 · 3.78 หุ้น → เหลือ 7.5%</span>') >= 0 && sigOf(RPH, "META").indexOf("EMA 12 ≤ EMA 26") >= 0, sigOf(RPH, "META"));
t("REDUCE 50% still to do, the weight NOT known (left blank): the block gives the target — ลดให้เหลือ 7.5% — and no sell order of its own making (a SELL in the same state says \"all that is held\", not an amount)",
  sideOf(RRH, "sell").indexOf('data-signal="META"') > 0 && /sdt-sig sdt-sig-reduce"/.test(sigOf(RRH, "META")) && sigOf(RRH, "META").indexOf('<span class="sdt-sig-amt">ลดให้เหลือ 7.5%</span>') >= 0 && sigOf(RRH, "META").indexOf('sdt-sig-amt">ขายออก') < 0 && sigOf(RRH, "META").indexOf("EMA 12 ≤ EMA 26") >= 0, sigOf(RRH, "META"));
var R75H = P.resultsHtml(R75.res, { filter: "ALL" });
t("a REDUCE 50% with nothing left to sell is not a signal to act on: not in the block — the sell side says there is none", sigOf(R75H, "META") === "" && /ขาย \/ ลด <b>0<\/b>/.test(sideOf(R75H, "sell")) && /<p class="sdt-sig-none">ไม่มีสัญญาณขาย<\/p>/.test(sideOf(R75H, "sell")) && /sdt-b-reduce">REDUCE 50%</.test(rowOf(R75H, "META")), sideOf(R75H, "sell"));
t("เติมกลับ: on the buy side, listed BEFORE the new entries (the held stock gets the cash first) — ซื้อเพิ่ม 7.5% ≈ $750 · " + topSh + " หุ้น → เป็น 15%",
  /sdt-sig sdt-sig-topup"/.test(sigOf(RTH, "PLTR")) && /sdt-b-hold sdt-b-topup">เติมกลับ</.test(sigOf(RTH, "PLTR")) && sigOf(RTH, "PLTR").indexOf("ซื้อเพิ่ม 7.5% ≈ $750 · " + topSh + " หุ้น → เป็น 15%") >= 0 && sideOf(RTH, "buy").indexOf('data-signal="PLTR"') < sideOf(RTH, "buy").indexOf('data-signal="SHOP"') && /ซื้อ \/ เติม <b>3<\/b>/.test(sideOf(RTH, "buy")), sigOf(RTH, "PLTR"));
t("a plain HOLD is no signal: PLTR (HOLD 15%) is not in the block", sigOf(RH, "PLTR") === "" && heroOf(RH).indexOf("PLTR") < 0);
t("a BUY / top-up cut short by the cash says so (VRT-style partial): ได้เท่าที่เงินเหลือ", sigOf(TP.html, "PLTR").indexOf("ซื้อเพิ่ม 2.5% ≈ $250") >= 0 && sigOf(TP.html, "PLTR").indexOf("ได้เท่าที่เงินเหลือ") >= 0, sigOf(TP.html, "PLTR"));
t("an unconfirmed BUY is flagged in the block too (ยังไม่ยืนยัน) and looks different · a confirmed one is not", /sdt-sig sdt-sig-buy sdt-sig-unc"/.test(sigOf(UH, "TSLA")) && /<span class="sdt-sig-flag">ยังไม่ยืนยัน<\/span>/.test(sigOf(UH, "TSLA")) && sigOf(UH, "META").indexOf("sdt-sig-unc") < 0 && sigOf(UH, "META").indexOf("ยังไม่ยืนยัน") < 0, sigOf(UH, "TSLA"));
t("stocks that pass but found no cash are named under the buy side, apart from the signals: 10 of them in the all-rising world — and a held one waiting for its top-up says (เติมกลับ)",
  /<p class="sdt-sig-wait">ผ่านครบ 3 เงื่อนไข แต่เงินจัดสรรครบแล้ว:/.test(sideOf(FH, "buy")) && count(sideOf(FH, "buy").slice(sideOf(FH, "buy").indexOf("sdt-sig-wait")), /<b>[A-Z]+<\/b>/g) === 10 && /ซื้อ \/ เติม <b>9<\/b>/.test(sideOf(FH, "buy")) &&
  /<p class="sdt-sig-wait">[^<]*<b>PLTR<\/b> \(เติมกลับ\)/.test(TN.html), sideOf(FH, "buy").slice(sideOf(FH, "buy").indexOf("sdt-sig-wait")));
var QH = P.resultsHtml(noSell, { filter: "ALL" });
t("no signal at all: one calm line instead of two empty columns — ไม่มีสัญญาณซื้อหรือขาย", /sdt-signals sdt-sig-quiet"/.test(QH) && /<p class="sdt-sig-calm"><b>ไม่มีสัญญาณซื้อหรือขาย<\/b>/.test(heroOf(QH)) && heroOf(QH).indexOf("data-side=") < 0 && heroOf(QH).indexOf("data-signal=") < 0 && /sdt-signals sdt-sig-on"/.test(RH), heroOf(QH));
t("…a day with only stocks waiting for cash is still quiet, and names them", (function () { var h = heroOf(TN.html); return /sdt-sig-quiet/.test(TN.html.slice(0, 120)) && /sdt-sig-wait/.test(h) && h.indexOf("PLTR") > 0; })(), heroOf(TN.html));
var LHero = heroOf(LH);
t("locked: the block keeps the signals and the percentages, and masks the money and the shares (ซื้อ 15% ≈ $XXX · XXX หุ้น)", sigOf(LH, "SHOP").indexOf("ซื้อ 15% ≈ $XXX · XXX หุ้น") >= 0 && LHero.indexOf("$1,500") < 0 && LHero.indexOf("2.22") < 0 && /sdt-b-buy">BUY</.test(sigOf(LH, "SHOP")), sigOf(LH, "SHOP"));
t("no capital: the weight alone (ซื้อ 15%)", /<span class="sdt-sig-amt">ซื้อ 15%<\/span>/.test(sigOf(P.resultsHtml(nocap, { filter: "ALL", capitalInvalid: true }), "SHOP")), sigOf(P.resultsHtml(nocap, { filter: "ALL", capitalInvalid: true }), "SHOP"));
t("the block does not follow the table's filter, and is not a table row (rowOf still finds the table's own row)", heroOf(P.resultsHtml(RES, { filter: "HOLD" })) === heroOf(RH) && rowOf(RH, "META").indexOf("<tr") === 0 && heroOf(RH).indexOf("data-ticker") < 0 && heroOf(RH).indexOf("data-board") < 0);
t("the block's heading says which close the signals stand on: จากราคาปิด " + RES.asOf, new RegExp('<h2 class="sdt-sig-h">สัญญาณซื้อ / ขายวันนี้ <span class="sdt-sig-asof">จากราคาปิด ' + (+RES.asOf.slice(8)) + " [^ <]+ " + (+RES.asOf.slice(0, 4) + 543) + "</span></h2>").test(heroOf(RH)) && /^\d{4}-\d\d-\d\d$/.test(RES.asOf), heroOf(RH).slice(0, 300));
t("each signal carries its grade beside the ticker: META Grade A · SHOP Grade A · NVDA Grade C", /<b class="sdt-sig-tk">META<\/b><span class="sdt-sig-g">Grade A<\/span>/.test(sigOf(RH, "META")) && /<b class="sdt-sig-tk">SHOP<\/b><span class="sdt-sig-g">Grade A<\/span>/.test(sigOf(RH, "SHOP")) && /<b class="sdt-sig-tk">NVDA<\/b><span class="sdt-sig-g">Grade C<\/span>/.test(sigOf(RH, "NVDA")), sigOf(RH, "NVDA"));
t("a signal on a close older than the others says so (NVDA: ราคาล่าสุด 10 ธ.ค.) · one on the latest close does not", /<span class="sdt-sig-note">ราคาล่าสุด 10 ธ\.ค\.<\/span>/.test(sigOf(RH, "NVDA")) && sigOf(RH, "SHOP").indexOf("ราคาล่าสุด") < 0, sigOf(RH, "NVDA"));
t("…the amount is there only as what it would be at the full cap, with why it is not known: typed by hand → ไม่ได้กรอกน้ำหนักที่ถือ · from PM → ไม่มีมูลค่าใน AI Portfolio Manager · a known weight (PM's 18.75%) has no such note",
  sigOf(RRH, "META").indexOf('<span class="sdt-sig-note">ไม่ได้กรอกน้ำหนักที่ถือ — ถ้าถือเต็มเพดานเกรด 15% คือขายออก 7.5% ≈ $750 · 2.52 หุ้น</span>') >= 0 &&
  sigOf(P.resultsHtml(RR, { filter: "ALL", pm: true }), "META").indexOf('<span class="sdt-sig-note">ไม่มีมูลค่าใน AI Portfolio Manager — ถ้าถือเต็มเพดานเกรด 15% คือขายออก 7.5% ≈ $750 · 2.52 หุ้น</span>') >= 0 &&
  sigOf(RPH, "META").indexOf("ถ้าถือเต็มเพดาน") < 0 && sigOf(RPH, "META").indexOf("sdt-sig-note") < 0, sigOf(RRH, "META"));
t("…locked: that note hides its money and shares too (คือขายออก 7.5% ≈ $XXX · XXX หุ้น)", (function () { var s = sigOf(P.resultsHtml(RR, { filter: "ALL", locked: true }), "META"); return s.indexOf("คือขายออก 7.5% ≈ $XXX · XXX หุ้น") >= 0 && s.indexOf("$750") < 0 && s.indexOf("2.52") < 0; })());
// the weights are AI Portfolio Manager's; the money and the shares are not — they come from Total Capital, typed on this page
function capNote(html) { var m = /<p class="sdt-sig-cap">(.*?)<\/p>/.exec(heroOf(html)); return m ? m[1] : ""; }
t("holdings from PM: the block says what its money stands on — ≈ $ and shares come from the Total Capital typed above, PM gave the weights (%) only, not the portfolio's value",
  capNote(RPH) === "≈ $ และจำนวนหุ้นคิดจาก Total Capital ที่กรอกด้านบน — AI Portfolio Manager ให้มาเฉพาะน้ำหนัก (%) ไม่ได้ดึงมูลค่าพอร์ตมา" && heroOf(RPH).indexOf("sdt-sig-cap") > heroOf(RPH).indexOf('data-side="buy"'), heroOf(RPH).slice(-400));
t("…locked: the note stays (it holds no amount) · typed by hand: no such note — the capital and the weights are both the user's own · no capital, or no signal: nothing in $ to explain",
  capNote(P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside, locked: true })) === capNote(RPH) && capNote(RRH) === "" && capNote(RH) === "" &&
  capNote(P.resultsHtml(ST.scan({ series: world(scaleSeries), holdings: SPL.holdings, weights: SPL.weights, outside: SPL.outsidePct, capital: null, now: NOW }), { filter: "ALL", pm: true, capitalInvalid: true })) === "" &&
  capNote(P.resultsHtml(noSell, { filter: "ALL", pm: true })) === "", capNote(RRH));
t("…and the stylesheet has that line (.sdt-sig-cap)", /\.sdt-sig-cap\s*[,{]/.test(read("system-daily-trading.css")));

console.log("== a held stock whose signals are not complete is not judged ==");
var tiny = ST.scan({ series: world(function (tk) { return tk === "SPCX" ? bars(chain(100, [[20, 1]])) : tk === "PLTR" ? SHORT_UP() : tk === "META" ? SHORT_DOWN() : DOWN(); }), holdings: ["SPCX", "PLTR", "META"], capital: 10000, now: NOW });
var TH = P.resultsHtml(tiny, { filter: "ALL" });
["PLTR", "META", "SPCX"].forEach(function (tk) {
  t("held, " + (tk === "SPCX" ? "20 bars" : tk === "META" ? "128 bars and EMA 12 ≤ EMA 26" : "128 bars and EMA 12 > EMA 26") + " (" + tk + "): the badge reads HOLD · สัญญาณไม่ครบ — a HOLD row keeping its 15%, marked as not judged",
    /class="sdt-row sdt-hold sdt-unjudged"/.test(rowOf(TH, tk)) && /sdt-badge sdt-b-hold">HOLD · สัญญาณไม่ครบ</.test(rowOf(TH, tk)) && />15%</.test(rowOf(TH, tk)), rowOf(TH, tk));
});
t("…EMA 12 ≤ EMA 26 without an SMA 200 is NOT a REDUCE 50% any more (the user: a stock whose signals are not complete is left out) — no \"ลดจาก\", no \"ขายออก\", REDUCE count 0",
  rowOf(TH, "META").indexOf("ลดจาก") < 0 && rowOf(TH, "META").indexOf("ขายออก") < 0 && rowOf(TH, "META").indexOf("REDUCE") < 0 && /data-count="REDUCE">0</.test(TH) && /data-count="SELL">0</.test(TH) && /data-count="HOLD">3</.test(TH), rowOf(TH, "META"));
t("…the row says why, and what happens to the weight: history too short for SMA 200 · not judged yet · weight kept", /ประวัติ 128 วันทำการ ยังไม่ครบ 200 — ยังไม่มี SMA 200 · สัญญาณไม่ครบ ระบบยังไม่ตัดสิน — คงน้ำหนักที่ถือไว้/.test(rowOf(TH, "META")) && rowOf(TH, "META").indexOf("ตัดสินจาก EMA") < 0 && TH.indexOf("ตัดสินจาก EMA") < 0, rowOf(TH, "META"));
t("…its tile: HOLD · 15%, then in plain ink \"สัญญาณไม่ครบ (ประวัติ 128 จาก 200 วัน) — ยังไม่ตัดสิน\"", text(tileOf(TH, "META")).indexOf("HOLD · 15%") >= 0 && /<span class="sdt-tile-s sdt-tile-why">สัญญาณไม่ครบ \(ประวัติ 128 จาก 200 วัน\) — ยังไม่ตัดสิน<\/span>/.test(tileOf(TH, "META")) && /sdt-t-hold sdt-t-unjudged/.test(tileOf(TH, "META")) && /ประวัติ 20 จาก 200 วัน/.test(tileOf(TH, "SPCX")), tileOf(TH, "META"));
t("…none of them is a buy / sell signal: the block is quiet", /sdt-sig-quiet/.test(TH.slice(0, 120)) && heroOf(TH).indexOf("data-signal=") < 0);
function unjOf(html) { var m = /<p class="sdt-sig-unj">(.*?)<\/p>/.exec(heroOf(html)); return m ? m[1] : ""; }
t("…but the quiet block names them, so \"no signal\" is not read as \"all clear\": ถืออยู่แต่ระบบยังไม่ตัดสิน (สัญญาณไม่ครบ / ไม่มีข้อมูลราคา): SPCX · PLTR · META",
  unjOf(TH).indexOf("ถืออยู่แต่ระบบยังไม่ตัดสิน (สัญญาณไม่ครบ / ไม่มีข้อมูลราคา): ") === 0 && count(unjOf(TH), /<b>[A-Z]+<\/b>/g) === 3 && ["SPCX", "PLTR", "META"].every(function (tk) { return unjOf(TH).indexOf("<b>" + tk + "</b>") > 0; }), heroOf(TH));
// a day with signals AND a held stock that is not judged (SPCX, 20 bars): the demo's META SELL · SHOP / NVDA BUY
var mixed = ST.scan({ series: world(function (tk) { return tk === "SPCX" ? bars(chain(100, [[20, 1]])) : demoSeries(tk); }), holdings: ["SPCX", "META", "PLTR"], capital: 10000, now: NOW });
var MXH = P.resultsHtml(mixed, { filter: "ALL" });
t("…on a day with signals the line is still there, under the two sides (SPCX) — and a day with every held stock judged has no such line",
  /sdt-sig-on/.test(MXH.slice(0, 120)) && sigOf(MXH, "META").indexOf("ขายทั้งหมด") >= 0 && unjOf(MXH).indexOf("<b>SPCX</b>") > 0 && count(unjOf(MXH), /<b>[A-Z]+<\/b>/g) === 1 && heroOf(MXH).indexOf("sdt-sig-unj") > heroOf(MXH).indexOf('data-side="buy"') && heroOf(RH).indexOf("sdt-sig-unj") < 0 && heroOf(QH).indexOf("sdt-sig-unj") < 0, heroOf(MXH).slice(-300));
t("…a held stock with its full history has no such mark (the demo's PLTR)", rowOf(RH, "PLTR").indexOf("sdt-unjudged") < 0 && /sdt-badge sdt-b-hold">HOLD</.test(rowOf(RH, "PLTR")) && text(tileOf(RH, "PLTR")).indexOf("สัญญาณไม่ครบ") < 0 && tileOf(RH, "PLTR").indexOf("sdt-t-unjudged") < 0, tileOf(RH, "PLTR"));

(async function () {
  console.log("== loading: 19 series through the site's own /api/ohlc ==");
  var L = page({ series: holdSeries, stored: { source: "manual", capital: 10000, holdings: ["META", "PLTR"] } });
  var root = new Root();
  L.doc.rootEl = root;
  t("before the page runs there is no #sdtConfig / #sdtHoldings / #sdtResults (the page must put them there itself)", root.querySelector("#sdtConfig") === null && root.querySelector("#sdtHoldings") === null && root.querySelector("#sdtResults") === null);
  await L.P.load(root);
  t("first load mounts the config bar, the holdings card, the results (in that order) and the rules — once", root.mounts === 1 && same(root.boxes.map(function (b) { return b.id; }), ["sdtConfig", "sdtHoldings", "sdtResults"]) && /<details class="[^"]*sdt-rules/.test(root.innerHTML), root.mounts);
  t("19 requests, one per ticker, to /api/ohlc with 420 days (≥ 250 trading days)", L.calls.length === 19 && ALL.every(function (tk) { return L.calls.indexOf("/api/ohlc?symbol=" + tk + "&days=420") >= 0; }), L.calls.slice(0, 3));
  t("…and, the holdings being typed by hand, AI Portfolio Manager is not asked anything", L.pmCalls.length === 0 && /data-src="manual" aria-pressed="true"/.test(holdingsOf(root)) && root.querySelector("#sdtHoldings").draws === 1, L.pmCalls);
  var res = resultsOf(root);
  t("after loading: the table is drawn with the stored holdings applied (META SELL · PLTR HOLD) and the EOD date shows, with when it was scanned", /sdt-b-sell">SELL</.test(rowOf(res, "META")) && /sdt-b-hold">HOLD</.test(rowOf(res, "PLTR")) && /<b>14 ธ\.ค\. 2569<\/b> · สแกนเมื่อ [^<]+ น\./.test(asofOf(root)), asofOf(root));
  t("…the config card was built once — the scan finishing rewrote the button and the date in place", root.querySelector("#sdtConfig").draws === 1 && root.querySelector("#sdtScan").disabled === false && root.querySelector("#sdtScan").textContent === "Refresh / Scan Signals", [root.querySelector("#sdtConfig").draws, root.querySelector("#sdtScan").textContent]);
  t("…the signals block comes first, then the cards, then the board, then the table", res.indexOf("sdt-signals") < res.indexOf("sdt-summary") && res.indexOf("sdt-summary") < res.indexOf("sdt-board") && sigOf(res, "META").indexOf("ขายทั้งหมดที่ถืออยู่") >= 0 && res.indexOf('class="gc-card gc-neutral sdt-card sdt-board"') > 0 && res.indexOf("sdt-board") < res.indexOf("<table") && count(res, /data-board="/g) === 19);
  t("one ticker failing (CBRS 502) does not break the page — its row says no data and a line names it", rowOf(res, "CBRS").indexOf("ไม่มีข้อมูลราคา") >= 0 && /โหลดราคาไม่ได้ 1 ตัว[^<]*CBRS/.test(res));
  var rulesAt = root.innerHTML.indexOf('<details class="gc-card gc-neutral sdt-card sdt-rules"'), rules = rulesAt < 0 ? "" : text(root.innerHTML.slice(rulesAt));
  t("the rules card is titled Scale Out 50% and states the three rules for a held stock: SELL on Close ≤ SMA 200 · REDUCE 50% on EMA 12 ≤ EMA 26 above it · HOLD otherwise",
    /กติกาของ Model 7C \(Daily EOD \+ Scale Out 50%\)/.test(rules) && /SELL เมื่อ Close ≤ SMA 200 — ขายออกทั้งหมด/.test(rules) && /REDUCE 50% เมื่อ EMA 12 ≤ EMA 26 แต่ Close ยังเหนือ SMA 200 — ลดให้เหลือครึ่งหนึ่งของเพดานเกรด/.test(rules) && /HOLD เมื่อ EMA 12 &gt; EMA 26 และ Close &gt; SMA 200/.test(rules), rules.slice(0, 700));
  t("…and the top-up: a HOLD below its grade cap, all three conditions, cash left — up to the cap and no more than the cash · BEFORE any new entry, whatever its grade (the user's rule: a stock already held is filled first)",
    /เติมกลับ:[^:]*ต่ำกว่าเพดานเกรด[^:]*EMA 12 &gt; EMA 26[^:]*Close &gt; SMA 200[^:]*ROC 63 วัน &gt; 0[^:]*ไม่เกินเพดานเกรดและไม่เกินเงินที่เหลือ[^:]*ได้เติมก่อนหุ้นเข้าใหม่เสมอ ไม่ว่าเกรดไหน/.test(rules) && rules.indexOf("คิวเดียวกับหุ้นเข้าใหม่") < 0 && /เข้าใหม่:[^:]*หลังเติมกลับหุ้นที่ถืออยู่แล้ว/.test(rules), rules.slice(0, 1600));
  t("…where the holdings come from: AI Portfolio Manager by default, read only, the weight on that page's own base · what is held outside the watchlist gets no signal and is not cash · SGOV is cash · typed by hand when chosen or when PM cannot be read",
    /ที่มาของหุ้นที่ถือ:[^:]*AI Portfolio Manager[^:]*อ่านอย่างเดียว[^:]*น้ำหนัก = มูลค่าที่ถือ ÷ \(หุ้นต่างประเทศที่ถือ \+ เงินสดรอซื้อ\)[^:]*นอก watchlist ไม่มีสัญญาณและไม่นับเป็นเงินสด[^:]*SGOV นับเป็นเงินสด[^:]*กรอกเอง/.test(rules), rules.slice(rules.indexOf("ที่มาของหุ้นที่ถือ"), rules.indexOf("ที่มาของหุ้นที่ถือ") + 500));
  t("…a held stock whose signals are not complete is not judged: HOLD · สัญญาณไม่ครบ, weight kept, no SELL / REDUCE 50% / top-up — the old \"judged on EMA alone\" is gone from the rules and from the page",
    /ถ้าถืออยู่ ระบบยังไม่ตัดสิน[^:]*“HOLD · สัญญาณไม่ครบ”[^:]*คงน้ำหนักเดิม[^:]*ไม่ขึ้น SELL ไม่ขึ้น REDUCE 50% และไม่เติมกลับ/.test(rules) && rules.indexOf("ตัดสินจาก EMA") < 0 && read("system-daily-trading-page.js").indexOf("ตัดสินจาก EMA") < 0, rules.slice(rules.indexOf("ข้อมูล:"), rules.indexOf("ข้อมูล:") + 600));

  t("…the cash line gives a REDUCE 50%'s target as it is computed: half the grade cap — or what is held, when that is less", /REDUCE 50% = ครึ่งหนึ่งของเพดานเกรด หรือเท่าที่ถืออยู่ถ้าน้อยกว่านั้น/.test(rules) && /ถ้าน้ำหนักที่ถือรวมกันเกิน 100% หน้าจะเตือน/.test(rules), rules.slice(rules.indexOf("เงินที่เหลือ"), rules.indexOf("เงินที่เหลือ") + 400));
  t("…a stock that did not load: no BUY / SELL / REDUCE 50% — and if it is held, the rules say what it shows (HOLD · ไม่มีข้อมูล, weight kept)", /โหลดราคาไม่ได้จะไม่ขึ้น BUY ไม่ขึ้น SELL และไม่ขึ้น REDUCE 50% — ถ้าถืออยู่จะขึ้น “HOLD · ไม่มีข้อมูล” และนับน้ำหนักเท่าเดิม/.test(rules), rules.slice(rules.indexOf("โหลดราคาไม่ครบ")));
  t("…the old exit rule is gone from everything a user reads: no \"Hold Buffer\", no \"SELL เมื่อ EMA 12 ≤ EMA 26\" (the rules card · the page's texts · the menu's subtitle)",
    rules.indexOf("Hold Buffer") < 0 && rules.indexOf("SELL เมื่อ EMA 12 ≤ EMA 26") < 0 && read("system-daily-trading-page.js").indexOf("Hold Buffer") < 0 && read("app-navigation.js").indexOf("Hold Buffer") < 0 && /"\/system-daily-trading": \{[^}]*Scale Out 50%/.test(read("app-navigation.js")));

  console.log("== using the page: holdings · capital · filter · lock ==");
  var cfgBox = root.querySelector("#sdtConfig"), cfgDraws = cfgBox.draws, holdBox = root.querySelector("#sdtHoldings"), holdDraws = holdBox.draws;
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("tap SHOP → saved as held (watchlist order) · the button is pressed · the count reads 3", same(L.saved().holdings, ["PLTR", "META", "SHOP"]) && pick(root, ".sdt-tk", "data-tk", "SHOP").getAttribute("aria-pressed") === "true" && root.querySelector("#sdtHeldCount").textContent === "3", L.saved());
  t("…the table follows at once: SHOP is now HOLD, not BUY", /sdt-b-hold">HOLD</.test(rowOf(resultsOf(root), "SHOP")), rowOf(resultsOf(root), "SHOP"));
  t("…and neither the config bar nor the holdings card was redrawn (the tapped button keeps the focus)", cfgBox.draws === cfgDraws && holdBox.draws === holdDraws);
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("tap SHOP again → not held · BUY again · count 2", same(L.saved().holdings, ["PLTR", "META"]) && pick(root, ".sdt-tk", "data-tk", "SHOP").getAttribute("aria-pressed") === "false" && root.querySelector("#sdtHeldCount").textContent === "2" && /sdt-b-buy">BUY</.test(rowOf(resultsOf(root), "SHOP")));
  var cap = root.querySelector("#sdtCapital");
  t("the capital field shows the stored 10000", cap.value === "10000");
  cap.value = "20000"; cap.fire("input");
  t("type 20000 → saved · SHOP's 15% is now $3,000 · the field keeps what was typed", L.saved().capital === 20000 && rowOf(resultsOf(root), "SHOP").indexOf("$3,000") >= 0 && cap.value === "20000", rowOf(resultsOf(root), "SHOP"));
  cap.fire("change");
  t("…leaving the field (unlocked) changes nothing: still 20000 on screen and in store", cap.value === "20000" && L.saved().capital === 20000);
  cap.value = ""; cap.fire("input");
  t("clear the field → a line asks for the capital · no dollar figures · the saved 20000 is not thrown away", /กรอกเงินทุน/.test(resultsOf(root)) && rowOf(resultsOf(root), "SHOP").indexOf("$3,000") < 0 && L.saved().capital === 20000);
  cap.value = "20000"; cap.fire("input");
  pick(root, ".sdt-filter", "data-filter", "BUY").fire("click");
  t("tap the BUY filter → only the 2 BUY rows, BUY pressed", count(resultsOf(root), /<tr class="sdt-row /g) === 2 && /data-filter="BUY" aria-pressed="true"/.test(resultsOf(root)), count(resultsOf(root), /<tr class="sdt-row /g));
  pick(root, ".sdt-filter", "data-filter", "ALL").fire("click");
  t("tap ทั้งหมด → all 19 + the cash row are back", count(resultsOf(root), /<tr class="sdt-row /g) === 20);
  L.lock.on = true; L.fire("portfolio-privacy-changed");
  t("lock → the money cells turn to $XXX and the capital field goes blank", resultsOf(root).indexOf("$3,000") < 0 && resultsOf(root).indexOf("$XXX") >= 0 && root.querySelector("#sdtCapital").value === "" && configOf(root).indexOf("20000") < 0);
  L.lock.on = false; L.fire("portfolio-privacy-changed");
  t("unlock → the figures and the capital come back", rowOf(resultsOf(root), "SHOP").indexOf("$3,000") >= 0 && root.querySelector("#sdtCapital").value === "20000");
  t("after all those redraws every button still has exactly one click handler", root.querySelectorAll(".sdt-tk").length === 19 && root.querySelectorAll(".sdt-tk").every(function (b) { return (b.listeners.click || []).length === 1; }) && root.querySelectorAll(".sdt-filter").length === 7 && root.querySelectorAll(".sdt-filter").every(function (b) { return (b.listeners.click || []).length === 1; }) && (root.querySelector("#sdtScan").listeners.click || []).length === 1 &&
    root.querySelectorAll(".sdt-src").length === 2 && root.querySelectorAll(".sdt-src").every(function (b) { return (b.listeners.click || []).length === 1; }));
  t("none of this fetched anything again (still 19 requests, none to AI Portfolio Manager)", L.calls.length === 19 && L.pmCalls.length === 0);

  console.log("== using the page: the weight really held ==");
  cap = root.querySelector("#sdtCapital"); cap.value = "10000"; cap.fire("input");
  cfgDraws = cfgBox.draws; holdDraws = holdBox.draws;
  function wField(tk) { return pick(root, ".sdt-w", "data-tk", tk); }
  function wWrap(tk) { return pick(root, ".sdt-wl", "data-tk", tk); }
  function cashOf() { var m = /Cash \/ SGOV Reserve[\s\S]{0,200}?>([\d.]+%)</.exec(resultsOf(root)); return m ? m[1] : null; }
  t("held stocks show their weight field (PLTR), the others keep it hidden (SHOP) · before any weight: PLTR 15 + SHOP 15 + NVDA 5 → cash 65%", wWrap("PLTR").hidden === false && wWrap("SHOP").hidden === true && cashOf() === "65%", cashOf());
  wField("PLTR").value = "8"; wField("PLTR").fire("input");
  t("type 8 beside PLTR → saved · PLTR's row is HOLD 8% · $800 · cash grows to 72% — no rescan, no redraw of the config bar", L.saved().weights.PLTR === 8 && />8%</.test(rowOf(resultsOf(root), "PLTR")) && rowOf(resultsOf(root), "PLTR").indexOf("$800") >= 0 && cashOf() === "72%" && cfgBox.draws === cfgDraws && holdBox.draws === holdDraws && L.calls.length === 19, [L.saved().weights, cashOf()]);
  wField("PLTR").value = "150"; wField("PLTR").fire("input");
  t("type 150 (not a weight) → the field is marked invalid · the stored 8 stays and so does the table", wField("PLTR").getAttribute("aria-invalid") === "true" && L.saved().weights.PLTR === 8 && cashOf() === "72%", L.saved().weights);
  wField("PLTR").value = "abc"; wField("PLTR").fire("input");
  t("…text or 0 the same", wField("PLTR").getAttribute("aria-invalid") === "true" && L.saved().weights.PLTR === 8 && (function () { wField("PLTR").value = "0"; wField("PLTR").fire("input"); return L.saved().weights.PLTR === 8; })());
  // a browser's number field hands over "" for text it cannot read (a lone "-", "1e", "12,5") and flags it badInput —
  // on a Thai keyboard the 3 key types "-". That is a typo, not "I cleared the field".
  wField("PLTR").value = ""; wField("PLTR").validity = { badInput: true }; wField("PLTR").fire("input");
  t("text the number field cannot read (it reports an empty value, flagged as bad input) is not \"cleared\": marked invalid · the stored 8 stays · the table too", wField("PLTR").getAttribute("aria-invalid") === "true" && L.saved().weights.PLTR === 8 && cashOf() === "72%", [L.saved().weights, cashOf()]);
  wField("PLTR").validity = { badInput: false };
  wField("PLTR").value = "8.5"; wField("PLTR").fire("input");
  t("a valid number again clears the mark (8.5 → cash 71.5%)", wField("PLTR").getAttribute("aria-invalid") === "false" && L.saved().weights.PLTR === 8.5 && cashOf() === "71.5%", cashOf());
  wField("PLTR").value = ""; wField("PLTR").fire("input");
  t("empty the field → the weight is forgotten, the cap counts again (15% · cash 65%)", !("PLTR" in L.saved().weights) && />15%</.test(rowOf(resultsOf(root), "PLTR")) && cashOf() === "65%", L.saved().weights);
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("tap SHOP (now held) → its weight field appears", wWrap("SHOP").hidden === false && wField("SHOP").value === "");
  wField("SHOP").value = "10"; wField("SHOP").fire("input");
  t("SHOP held at 10% (healthy, all three conditions met) → saved · topped back up: HOLD · เติมกลับ, target 15% · $1,500 · cash stays 65% (PLTR 15 + SHOP 15 + NVDA 5)", L.saved().weights.SHOP === 10 && /sdt-b-topup">HOLD · เติมกลับ</.test(rowOf(resultsOf(root), "SHOP")) && />15%</.test(rowOf(resultsOf(root), "SHOP")) && rowOf(resultsOf(root), "SHOP").indexOf("$1,500") >= 0 && rowOf(resultsOf(root), "SHOP").indexOf("เติมกลับจาก 10% เป็น 15%") >= 0 && cashOf() === "65%", [rowOf(resultsOf(root), "SHOP"), cashOf()]);
  wField("SHOP").value = "20"; wField("SHOP").fire("input");
  t("SHOP held at 20% (above its cap) → plain HOLD 20% · $2,000 · cash 60% — nothing is trimmed, nothing topped up", /sdt-badge sdt-b-hold">HOLD</.test(rowOf(resultsOf(root), "SHOP")) && />20%</.test(rowOf(resultsOf(root), "SHOP")) && rowOf(resultsOf(root), "SHOP").indexOf("$2,000") >= 0 && cashOf() === "60%", [rowOf(resultsOf(root), "SHOP"), cashOf()]);
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("tap SHOP again (sold) → its weight is forgotten, the field is emptied and hidden · SHOP is a BUY at the cap again", !("SHOP" in L.saved().weights) && wWrap("SHOP").hidden === true && wField("SHOP").value === "" && /sdt-b-buy">BUY</.test(rowOf(resultsOf(root), "SHOP")) && />15%</.test(rowOf(resultsOf(root), "SHOP")), L.saved());
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("…bought back later: no old weight comes back (blank → the cap)", wField("SHOP").value === "" && !("SHOP" in L.saved().weights) && />15%</.test(rowOf(resultsOf(root), "SHOP")));
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("each weight field has exactly one input handler · still no rescan, and the card was never rebuilt under the typing", holdBox.draws === holdDraws && root.querySelectorAll(".sdt-w").length === 19 && root.querySelectorAll(".sdt-w").every(function (f) { return (f.listeners.input || []).length === 1; }) && L.calls.length === 19);

  console.log("== using the page: Scale Out 50% follows the weights as they are typed ==");
  var SO = page({ series: scaleSeries, stored: { source: "manual", capital: 10000, holdings: ["META", "PLTR"] } });
  var so = new Root();
  SO.doc.rootEl = so;
  await SO.P.load(so);
  function soRow(tk) { return rowOf(resultsOf(so), tk); }
  function soCash() { var m = /Cash \/ SGOV Reserve[\s\S]{0,200}?>([\d.]+%)</.exec(resultsOf(so)); return m ? m[1] : null; }
  function soW(tk) { return pick(so, ".sdt-w", "data-tk", tk); }
  t("after loading: META is REDUCE 50%, down to 7.5% (its weight was not entered: counted at the cap, 15%) · cash 57.5% · the filter row has 7 buttons", /sdt-b-reduce">REDUCE 50%</.test(soRow("META")) && soRow("META").indexOf("ลดให้เหลือ 7.5%") >= 0 && soRow("META").indexOf("นับตามเพดานเกรด 15%") >= 0 && soCash() === "57.5%" && so.querySelectorAll(".sdt-filter").length === 7, [soRow("META"), soCash()]);
  soW("META").value = "7.5"; soW("META").fire("input");
  t("type 7.5 beside META (the half was sold) → still REDUCE 50%, now marked done: nothing more to sell · cash unchanged · no rescan", /class="sdt-row sdt-reduce sdt-done"/.test(soRow("META")) && soRow("META").indexOf("ไม่ต้องลดเพิ่ม") >= 0 && SO.saved().weights.META === 7.5 && soCash() === "57.5%" && SO.calls.length === 19, [soRow("META"), soCash()]);
  soW("META").value = "20"; soW("META").fire("input");
  t("type 20 → to be reduced again, from 20% to 7.5%", soRow("META").indexOf("ลดจาก 20% เหลือ 7.5%") >= 0 && soRow("META").indexOf("sdt-done") < 0 && soCash() === "57.5%", soRow("META"));
  soW("PLTR").value = "6"; soW("PLTR").fire("input");
  t("type 6 beside PLTR (healthy, below its 15% cap) → HOLD · เติมกลับ, from 6% to 15% · cash still 57.5%", /sdt-b-hold sdt-b-topup">HOLD · เติมกลับ</.test(soRow("PLTR")) && soRow("PLTR").indexOf("เติมกลับจาก 6% เป็น 15%") >= 0 && />15%</.test(soRow("PLTR")) && soCash() === "57.5%", [soRow("PLTR"), soCash()]);
  pick(so, ".sdt-filter", "data-filter", "REDUCE").fire("click");
  t("tap the REDUCE 50% filter → only META's row, the button pressed", count(resultsOf(so), /<tr class="sdt-row /g) === 1 && soRow("META") !== "" && /data-filter="REDUCE" aria-pressed="true"/.test(resultsOf(so)), count(resultsOf(so), /<tr class="sdt-row /g));
  pick(so, ".sdt-filter", "data-filter", "ALL").fire("click");
  pick(so, ".sdt-tk", "data-tk", "META").fire("click");
  t("tap META (not held any more) → an ordinary stock that fails a condition again: ไม่ครบเงื่อนไข · REDUCE count 0 · cash 65%", /sdt-b-watch">ไม่ครบเงื่อนไข</.test(soRow("META")) && /data-count="REDUCE">0</.test(resultsOf(so)) && soCash() === "65%", [soRow("META"), soCash()]);

  console.log("== a rescan redraws the results — the config card is left as the user has it ==");
  var half = pick(root, ".sdt-g-name", "data-g", "1"), scanB = root.querySelector("#sdtScan");
  half.value = "XY";                       // typed into Grade B's name, not committed yet (no change event)
  wField("LLY").value = "4";                // …and into a weight field (LLY is not held: nothing is stored)
  cfgDraws = cfgBox.draws; holdDraws = holdBox.draws;
  scanB.fire("click");
  t("tap Refresh / Scan Signals → the same button is disabled and says กำลังสแกน… (the card is not rebuilt, so the keyboard stays on it)", cfgBox.draws === cfgDraws && root.querySelector("#sdtScan") === scanB && scanB.disabled === true && scanB.textContent === "กำลังสแกน…", [cfgBox.draws - cfgDraws, scanB.textContent]);
  await L.P.load(root);
  t("…the scan finished (19 more requests): the button is usable again, the EOD line is rewritten", L.calls.length === 38 && scanB.disabled === false && scanB.textContent === "Refresh / Scan Signals" && /<b>14 ธ\.ค\. 2569<\/b> · สแกนเมื่อ/.test(asofOf(root)), [L.calls.length, asofOf(root)]);
  t("…and the half-typed grade name is still in its field — nothing the user was doing in the card was thrown away", cfgBox.draws === cfgDraws && pick(root, ".sdt-g-name", "data-g", "1") === half && half.value === "XY" && L.saved().grades[1].name === "B", [cfgBox.draws - cfgDraws, half.value]);
  t("…nor in the holdings card: typed by hand, a rescan does not rebuild it (and still asks AI Portfolio Manager nothing)", holdBox.draws === holdDraws && wField("LLY").value === "4" && L.pmCalls.length === 0, [holdBox.draws - holdDraws, L.pmCalls]);
  wField("LLY").value = "";
  half.value = "B";

  console.log("== using the page: caps and names (edited in place — the card is not rebuilt) ==");
  var E = page({ series: holdSeries, stored: { source: "manual", capital: 10000, holdings: ["META", "PLTR"] } });
  var er = new Root();
  E.doc.rootEl = er;
  await E.P.load(er);
  var eBox = er.querySelector("#sdtConfig"), eDraws = eBox.draws, eHold = er.querySelector("#sdtHoldings"), eHoldDraws = eHold.draws;
  function ed(sel, g) { return pick(er, sel, "data-g", g); }
  function msg() { return er.querySelector("#sdtEdMsg").textContent; }
  function names() { return E.saved().grades.map(function (g) { return g.name + ":" + g.cap; }).join(" "); }
  ed(".sdt-g-cap", 0).value = "10"; ed(".sdt-g-cap", 0).fire("change");
  t("Grade A's cap 15 → 10: saved · SHOP's BUY is now 10% · $1,000 · PLTR (held, no weight entered) counts 10% too", names() === "A:10 B:8 C:5" && />10%</.test(rowOf(resultsOf(er), "SHOP")) && rowOf(resultsOf(er), "SHOP").indexOf("$1,000") >= 0 && />10%</.test(rowOf(resultsOf(er), "PLTR")) && rowOf(resultsOf(er), "PLTR").indexOf("นับตามเพดานเกรด 10%") >= 0, [names(), rowOf(resultsOf(er), "SHOP")]);
  t("…neither card was rebuilt: the heading and the weight placeholders of that grade were rewritten in place (A → 10 · C stays 5)", eBox.draws === eDraws && eHold.draws === eHoldDraws && pick(er, ".sdt-gcap", "data-g", "0").textContent === "10" && pick(er, ".sdt-gcap", "data-g", "2").textContent === "5" &&
    pick(er, ".sdt-w", "data-tk", "SHOP").getAttribute("placeholder") === "10" && pick(er, ".sdt-w", "data-tk", "SPCX").getAttribute("placeholder") === "10" && pick(er, ".sdt-w", "data-tk", "NVDA").getAttribute("placeholder") === "5" && pick(er, ".sdt-w", "data-tk", "LLY").getAttribute("placeholder") === "8");
  ["0", "abc", "101", ""].forEach(function (bad) {
    ed(".sdt-g-cap", 0).value = bad; ed(".sdt-g-cap", 0).fire("change");
    t("cap " + JSON.stringify(bad) + " is refused: the field goes back to 10, a line says what a cap must be, nothing is saved", ed(".sdt-g-cap", 0).value === "10" && /เพดานต้องเป็นตัวเลขมากกว่า 0 และไม่เกิน 100/.test(msg()) && names() === "A:10 B:8 C:5", [ed(".sdt-g-cap", 0).value, msg()]);
  });
  ed(".sdt-g-cap", 0).value = "15"; ed(".sdt-g-cap", 0).fire("change");
  t("a good cap clears the line", msg() === "" && names() === "A:15 B:8 C:5");
  ed(".sdt-g-name", 0).value = " S "; ed(".sdt-g-name", 0).fire("change");
  t("rename Grade A to S: saved · its stocks follow (PLTR, SHOP → S) · the field shows the trimmed name", names() === "S:15 B:8 C:5" && E.saved().gradeOf.PLTR === "S" && E.saved().gradeOf.SHOP === "S" && E.saved().gradeOf.NVDA === "C" && ed(".sdt-g-name", 0).value === "S", E.saved().gradeOf);
  t("…the table's Grade column says S · the heading and all 19 pickers' first option were rewritten in place (no rebuild)", /<td>S<\/td>/.test(rowOf(resultsOf(er), "SHOP")) && /<td>C<\/td>/.test(rowOf(resultsOf(er), "NVDA")) && eBox.draws === eDraws && eHold.draws === eHoldDraws &&
    er.querySelectorAll(".sdt-gname").filter(function (x) { return x.getAttribute("data-g") === "0"; }).length === 20 && er.querySelectorAll(".sdt-gname").filter(function (x) { return x.getAttribute("data-g") === "0"; }).every(function (x) { return x.textContent === "S"; }) &&
    er.querySelectorAll(".sdt-gname").filter(function (x) { return x.getAttribute("data-g") === "1"; }).every(function (x) { return x.textContent === "B"; }), er.querySelectorAll(".sdt-gname").length);
  [["b", "another grade's name"], ["", "empty"], ["SEVENCH", "longer than 6 characters"]].forEach(function (c) {
    ed(".sdt-g-name", 0).value = c[0]; ed(".sdt-g-name", 0).fire("change");
    t("rename to " + JSON.stringify(c[0]) + " (" + c[1] + ") is refused: the field goes back to S and a line says why", ed(".sdt-g-name", 0).value === "S" && /ชื่อเกรดต้องไม่ว่าง ไม่ซ้ำกับเกรดอื่น/.test(msg()) && names() === "S:15 B:8 C:5", [ed(".sdt-g-name", 0).value, msg()]);
  });
  ed(".sdt-g-name", 0).value = "<x>&\""; ed(".sdt-g-name", 0).fire("change");
  t("a name with markup characters is kept as text: escaped in the table", names().indexOf("<x>&\":15") === 0 && resultsOf(er).indexOf("<x>") < 0 && rowOf(resultsOf(er), "SHOP").indexOf("<td>&lt;x&gt;&amp;&quot;</td>") > 0 && msg() === "", rowOf(resultsOf(er), "SHOP"));
  E.fire("portfolio-privacy-changed");
  t("…and in the rebuilt cards (the editor's field · the holdings card's heading)", configOf(er).indexOf("<x>") < 0 && configOf(er).indexOf('value="&lt;x&gt;&amp;&quot;"') > 0 && holdingsOf(er).indexOf("<x>") < 0 && holdingsOf(er).indexOf('data-g="0">&lt;x&gt;&amp;&quot;<') > 0);
  ed(".sdt-g-name", 0).value = "A"; ed(".sdt-g-name", 0).fire("change");
  t("back to A", names() === "A:15 B:8 C:5" && E.saved().gradeOf.PLTR === "A");

  console.log("== using the page: moving stocks and grades (the card is rebuilt, the keyboard stays put) ==");
  var det = er.querySelector("#sdtEditor");
  det.open = true; det.fire("toggle");
  E.fire("portfolio-privacy-changed");
  t("the editor the user opened stays open through a redraw", /<details class="sdt-editor" id="sdtEditor" open>/.test(configOf(er)));
  eDraws = eBox.draws; eHoldDraws = eHold.draws;
  function sel(tk) { return pick(er, ".sdt-s-grade", "data-tk", tk); }
  focused = null;
  sel("NVDA").value = "0"; sel("NVDA").fire("change");
  t("move NVDA from C to A: saved · it now enters at A's cap (BUY 15% instead of 5%) · its toggle sits in Grade A's group", E.saved().gradeOf.NVDA === "A" && />15%</.test(rowOf(resultsOf(er), "NVDA")) && /<td>A<\/td>/.test(rowOf(resultsOf(er), "NVDA")) &&
    holdingsOf(er).indexOf('data-tk="NVDA" aria-pressed') > 0 && holdingsOf(er).indexOf('data-tk="NVDA" aria-pressed') < holdingsOf(er).indexOf('data-g="1">B<'), rowOf(resultsOf(er), "NVDA"));
  t("…both cards were rebuilt once, the editor is still open, and the keyboard is back on NVDA's picker", eBox.draws === eDraws + 1 && eHold.draws === eHoldDraws + 1 && /id="sdtEditor" open>/.test(configOf(er)) && focused === sel("NVDA") && /value="0" selected/.test(configOf(er).slice(configOf(er).indexOf('sdt-s-grade" data-tk="NVDA"'), configOf(er).indexOf('sdt-s-grade" data-tk="NVDA"') + 200)));
  t("…Grade A now holds 5 stocks, C holds 5", same((configOf(er).match(/<span class="sdt-ed-n">[^<]*/g) || []).map(text), ["5 ตัว", "9 ตัว", "5 ตัว"]));
  er.querySelector(".sdt-g-add").fire("click");
  t("+ เพิ่มเกรด: a fourth grade D appears last, capped like C (5%), empty — the keyboard goes to its name", names() === "A:15 B:8 C:5 D:5" && count(configOf(er), /class="sdt-ed-grade"/g) === 4 && focused === ed(".sdt-g-name", 3) && ed(".sdt-g-name", 3).value === "D" && /ยังไม่มีหุ้นในเกรดนี้/.test(holdingsOf(er)), names());
  t("…only the empty grade can be removed", ed(".sdt-g-del", 3).disabled === false && ed(".sdt-g-del", 0).disabled === true && ed(".sdt-g-del", 2).disabled === true);
  ed(".sdt-g-del", 0).fire("click");
  t("…a tap that reaches a grade still holding stocks removes nothing", names() === "A:15 B:8 C:5 D:5");
  ed(".sdt-g-name", 3).value = "S"; ed(".sdt-g-name", 3).fire("change");
  ed(".sdt-g-cap", 3).value = "20"; ed(".sdt-g-cap", 3).fire("change");
  ed(".sdt-g-up", 3).fire("click");
  t("name it S, cap 20, ▲ once: S is third now and the keyboard follows it", names() === "A:15 B:8 S:20 C:5" && focused === ed(".sdt-g-up", 2), names());
  ed(".sdt-g-up", 2).fire("click"); ed(".sdt-g-up", 1).fire("click");
  t("▲ twice more: S is the top grade · at the top ▲ is disabled, so the keyboard lands on its ▼", names() === "S:20 A:15 B:8 C:5" && ed(".sdt-g-up", 0).disabled === true && focused === ed(".sdt-g-down", 0), names());
  ed(".sdt-g-up", 0).fire("click");
  t("…a tap on the disabled ▲ changes nothing", names() === "S:20 A:15 B:8 C:5");
  sel("SHOP").value = "0"; sel("SHOP").fire("change");
  t("put SHOP in S: it is the first BUY now, at 20% · $2,000", E.saved().gradeOf.SHOP === "S" && />20%</.test(rowOf(resultsOf(er), "SHOP")) && rowOf(resultsOf(er), "SHOP").indexOf("$2,000") >= 0 && /<td>S<\/td>/.test(rowOf(resultsOf(er), "SHOP")) &&
    resultsOf(er).indexOf('data-ticker="SHOP"') < resultsOf(er).indexOf('data-ticker="NVDA"'), rowOf(resultsOf(er), "SHOP"));
  ed(".sdt-g-down", 0).fire("click");
  t("▼ on S: A is first again, S second · the keyboard stays on S's ▼", names() === "A:15 S:20 B:8 C:5" && focused === ed(".sdt-g-down", 1), names());
  ed(".sdt-g-down", 1).fire("click"); ed(".sdt-g-down", 2).fire("click");
  t("▼ to the bottom: S is last · ▼ is disabled there, the keyboard lands on its ▲", names() === "A:15 B:8 C:5 S:20" && ed(".sdt-g-down", 3).disabled === true && focused === ed(".sdt-g-up", 3), names());
  sel("SHOP").value = "0"; sel("SHOP").fire("change");
  ed(".sdt-g-del", 3).fire("click");
  t("SHOP back in A, then ลบ on the empty S: three grades again · the keyboard goes to + เพิ่มเกรด", names() === "A:15 B:8 C:5" && count(configOf(er), /class="sdt-ed-grade"/g) === 3 && focused === er.querySelector(".sdt-g-add") && E.saved().gradeOf.SHOP === "A", names());

  console.log("== using the page: back to Model 7C's grades ==");
  ed(".sdt-g-cap", 1).value = "12"; ed(".sdt-g-cap", 1).fire("change");
  pick(er, ".sdt-w", "data-tk", "PLTR").value = "9"; pick(er, ".sdt-w", "data-tk", "PLTR").fire("input");
  var reset = function () { return er.querySelector(".sdt-g-reset"); };
  reset().fire("click");
  t("first tap on คืนค่าเริ่มต้น only asks (the button says tap again) — nothing changes yet", /กดอีกครั้งเพื่อยืนยัน/.test(reset().textContent) && names() === "A:15 B:12 C:5" && E.saved().gradeOf.NVDA === "A", reset().textContent);
  ed(".sdt-g-cap", 2).value = "6"; ed(".sdt-g-cap", 2).fire("change");
  t("doing something else in between calls it off (the button reads as before)", /คืนค่าเริ่มต้นของ Model 7C/.test(reset().textContent) && names() === "A:15 B:12 C:6");
  reset().fire("click");
  t("…so the next tap only asks again", /กดอีกครั้งเพื่อยืนยัน/.test(reset().textContent) && names() === "A:15 B:12 C:6");
  reset().fire("click");
  t("second tap: A 15 · B 8 · C 5 and every stock back in its own grade (NVDA → C) — holdings, PLTR's 9% and the capital stay", names() === "A:15 B:8 C:5" && same(E.saved().gradeOf, DEF_OF) && same(E.saved().holdings, ["PLTR", "META"]) && E.saved().weights.PLTR === 9 && E.saved().capital === 10000 &&
    />5%</.test(rowOf(resultsOf(er), "NVDA")) && />9%</.test(rowOf(resultsOf(er), "PLTR")) && /คืนค่าเริ่มต้นของ Model 7C/.test(reset().textContent), E.saved());
  // the capital field emptied (a line asks for it), then the card is rebuilt by an edit: the field shows the stored
  // capital again, so the "enter the capital" state must go with the text that caused it
  var capE = er.querySelector("#sdtCapital");
  capE.value = ""; capE.fire("input");
  var asked = /กรอกเงินทุน/.test(resultsOf(er)) && rowOf(resultsOf(er), "SHOP").indexOf("$1,500") < 0;
  er.querySelector(".sdt-g-add").fire("click");
  t("capital emptied (a line asks for it), then + เพิ่มเกรด rebuilds the card: the field shows the stored 10000 again — the line is gone and the dollar figures are back", asked && er.querySelector("#sdtCapital").value === "10000" && !/กรอกเงินทุน/.test(resultsOf(er)) && rowOf(resultsOf(er), "SHOP").indexOf("$1,500") >= 0, [asked, er.querySelector("#sdtCapital").value, rowOf(resultsOf(er), "SHOP")]);
  ed(".sdt-g-del", 3).fire("click");
  t("after all those rebuilds every editor control has exactly one handler", [[".sdt-g-up", "click", 3], [".sdt-g-down", "click", 3], [".sdt-g-del", "click", 3], [".sdt-g-add", "click", 1], [".sdt-g-reset", "click", 1], [".sdt-g-name", "change", 3], [".sdt-g-cap", "change", 3], [".sdt-s-grade", "change", 19]].every(function (c) {
    var els = er.querySelectorAll(c[0]); return els.length === c[2] && els.every(function (x) { return (x.listeners[c[1]] || []).length === 1; });
  }) && (er.querySelector("#sdtEditor").listeners.toggle || []).length === 1);
  t("none of the editing fetched anything (19 requests, the first scan)", E.calls.length === 19);
  det = er.querySelector("#sdtEditor"); det.open = false; det.fire("toggle");
  E.fire("portfolio-privacy-changed");
  t("the editor the user closed stays closed", /<details class="sdt-editor" id="sdtEditor"><summary>/.test(configOf(er)));
  var E2 = page({ series: holdSeries, storedV2: E.saved() });
  var er2 = new Root();
  await E2.P.load(er2);
  t("a new visit reads it all back: PLTR held at 9% → HOLD 9% · $900", />9%</.test(rowOf(resultsOf(er2), "PLTR")) && rowOf(resultsOf(er2), "PLTR").indexOf("$900") >= 0 && /value="9"/.test(wl(holdingsOf(er2), "PLTR")) && E2.pmCalls.length === 0, rowOf(resultsOf(er2), "PLTR"));

  console.log("== typing while locked must not destroy the hidden capital ==");
  var K = page({ locked: true, series: demoSeries, stored: { source: "manual", capital: 10000, holdings: ["META", "PLTR"] } });
  var rk = new Root();
  await K.P.load(rk);
  var capK = rk.querySelector("#sdtCapital");
  t("locked: the field is blank", capK.value === "");
  capK.value = "5"; capK.fire("input");
  t("locked: one keystroke (\"5\", on the way to a bigger number) does not overwrite the stored 10000", !("sdtConfig_v2" in K.store) && K.P.loadConfig().capital === 10000, K.store);
  capK.value = "50000"; capK.fire("input"); capK.fire("change");
  t("locked: leaving the field commits the finished number (50000)", K.saved().capital === 50000, K.saved());
  t("…and the number goes back behind the lock: the field is blank again, 50000 is not left on screen", capK.value === "" && configOf(rk).indexOf("50000") < 0, capK.value);
  capK.value = ""; capK.fire("input"); capK.fire("change");
  t("locked: an emptied field keeps the stored capital and raises no warning", K.saved().capital === 50000 && !/กรอกเงินทุน/.test(resultsOf(rk)));
  capK.value = "-3"; capK.fire("input"); capK.fire("change");
  t("locked: a number that is not above 0 is refused with the hint · the stored capital stays", K.saved().capital === 50000 && /กรอกเงินทุน/.test(resultsOf(rk)));

  console.log("== failures: error card · retry · one scan at a time ==");
  var failing = true;
  var L2 = page({ series: function (tk) { return failing ? "throw" : demoSeries(tk); } });
  var root2 = new Root();
  await L2.P.load(root2);
  t("every request failing → an error card with a retry button, no table", /โหลดราคาไม่ได้/.test(resultsOf(root2)) && /class="[^"]*sdt-retry/.test(resultsOf(root2)) && resultsOf(root2).indexOf("<table") < 0);
  failing = false;
  root2.querySelectorAll(".sdt-retry")[0].fire("click");
  t("tap ลองใหม่ → the error card gives way to the scanning message at once", /กำลังสแกน/.test(resultsOf(root2)) && !/sdt-retry/.test(resultsOf(root2)), resultsOf(root2).slice(0, 200));
  t("…and the scan button is disabled while it runs", root2.querySelector("#sdtScan").disabled === true);
  root2.querySelector("#sdtScan").fire("click");
  await L2.P.load(root2);
  t("a second tap / call while a scan is running starts no second scan (19 + 19 requests)", L2.calls.length === 38, L2.calls.length);
  t("after the retry the table is drawn and the button is usable again", /<table/.test(resultsOf(root2)) && root2.querySelector("#sdtScan").disabled === false);
  t("…and the page was not mounted a second time (a new scan redraws the parts, it does not rebuild the page)", root2.mounts === 1, root2.mounts);
  var Bt = page({ series: demoSeries });
  var rb = new Root();
  Bt.doc.rootEl = rb;
  t("a document still loading: nothing is fetched yet", Bt.calls.length === 0);
  Bt.fire("DOMContentLoaded");
  var started = Bt.calls.length;
  await Bt.P.load(rb);
  t("the page starts itself when the document is ready (5 requests in flight at once) — one scan, the table drawn", started === 5 && Bt.calls.length === 19 && /<table/.test(resultsOf(rb)), [started, Bt.calls.length]);
  var rd = new Root();
  var Bd = page({ series: demoSeries, ready: rd });
  var startedD = Bd.calls.length;
  await Bd.P.load(rd);
  t("a document already loaded when the script runs: the scan starts right away", startedD === 5 && Bd.calls.length === 19 && /<table/.test(resultsOf(rd)), [startedD, Bd.calls.length]);
  var L3 = page({ series: demoSeries, cached: true });
  var root3 = new Root();
  await L3.P.load(root3);
  t("prices served from the server's backup copy (Yahoo down) → the page says so", /ข้อมูลสำรอง/.test(resultsOf(root3)));

  console.log("== an open session's bar never becomes a close ==");
  function todaySeries(tk) { return tk === "META" ? WITH_TODAY() : DOWN(); }
  var C = page({ now: "2026-12-15T20:00:00.000Z", series: todaySeries, stored: { source: "manual", capital: 10000, holdings: ["META"] } });
  var rc = new Root();
  C.doc.rootEl = rc;
  await C.P.load(rc);
  var before = resultsOf(rc);
  t("scanned at 20:00 UTC on 15 Dec (New York still trading): the 15 Dec bar is ignored → EOD 14 ธ.ค. · META HOLD at $388.00", /<b>14 ธ\.ค\. 2569<\/b>/.test(asofOf(rc)) && /sdt-b-hold">HOLD</.test(rowOf(before, "META")) && rowOf(before, "META").indexOf("$388.00") >= 0, rowOf(before, "META"));
  C.clock.now = "2026-12-16T03:00:00.000Z";
  pick(rc, ".sdt-filter", "data-filter", "ALL").fire("click");
  t("the same scan redrawn 7 hours later (past midnight UTC) is unchanged — that bar is still not a close", resultsOf(rc) === before, rowOf(resultsOf(rc), "META"));
  C.fire("portfolio-privacy-changed");
  t("…a full redraw too: EOD date still 14 ธ.ค. · META still HOLD", /<b>14 ธ\.ค\. 2569<\/b>/.test(configOf(rc)) && /sdt-b-hold">HOLD</.test(rowOf(resultsOf(rc), "META")), configOf(rc).slice(configOf(rc).indexOf("sdt-asof"), configOf(rc).indexOf("sdt-asof") + 120));
  pick(rc, ".sdt-g-cap", "data-g", "0").value = "10"; pick(rc, ".sdt-g-cap", "data-g", "0").fire("change");
  t("…and editing a grade hours later recomputes from the same closes (META still HOLD at $388.00, now 10%)", /sdt-b-hold">HOLD</.test(rowOf(resultsOf(rc), "META")) && rowOf(resultsOf(rc), "META").indexOf("$388.00") >= 0 && />10%</.test(rowOf(resultsOf(rc), "META")), rowOf(resultsOf(rc), "META"));
  async function eodOf(o) { var X = page(o), r = new Root(); await X.P.load(r); return { cfg: asofOf(r), meta: rowOf(resultsOf(r), "META") }; }
  var F1 = await eodOf({ now: "2026-12-16T00:05:00.000Z", fetchedAt: "2026-12-15T23:55:00.000Z", series: todaySeries, stored: { source: "manual", capital: 10000, holdings: ["META"] } });
  t("a copy the server fetched at 23:55 UTC, delivered at 00:05 (CDN): judged at the server's time → 15 Dec is not final", /<b>14 ธ\.ค\. 2569<\/b>/.test(F1.cfg) && /sdt-b-hold">HOLD</.test(F1.meta), F1.meta);
  var F2 = await eodOf({ now: "2026-12-16T00:05:00.000Z", fetchedAt: "2026-12-16T00:01:00.000Z", series: todaySeries, stored: { source: "manual", capital: 10000, holdings: ["META"] } });
  t("fetched by the server after midnight UTC → the 15 Dec bar is the close (EOD 15 ธ.ค. · META at $50.00 → SELL)", /<b>15 ธ\.ค\. 2569<\/b>/.test(F2.cfg) && /sdt-b-sell">SELL</.test(F2.meta) && F2.meta.indexOf("$50.00") >= 0, F2.meta);
  var F3 = await eodOf({ now: "2026-12-16T00:05:00.000Z", fetchedAt: null, series: todaySeries, stored: { source: "manual", capital: 10000, holdings: ["META"] } });
  t("no server stamp → the moment the answer arrived is used (00:05 UTC 16 Dec → 15 Dec counts)", /<b>15 ธ\.ค\. 2569<\/b>/.test(F3.cfg), F3.cfg.slice(0, 120));
  var F4 = await eodOf({ now: "2026-12-17T09:00:00.000Z", fetchedAt: "2026-12-15T20:00:00.000Z", series: todaySeries, stored: { source: "manual", capital: 10000, holdings: ["META"] } });
  t("this computer's clock a day fast (or the server's backup saved mid-session): the server's stamp wins → 15 Dec is not final", /<b>14 ธ\.ค\. 2569<\/b>/.test(F4.cfg) && /sdt-b-hold">HOLD</.test(F4.meta), F4.meta);
  var F5 = await eodOf({ now: "2026-12-16T00:05:00.000Z", fetchedAt: function (tk) { return tk === "META" ? "2026-12-15T23:55:00.000Z" : "2026-12-16T00:01:00.000Z"; },
    series: function (tk) { return tk === "META" || tk === "PLTR" ? WITH_TODAY() : DOWN(); }, stored: { source: "manual", capital: 10000, holdings: ["META"] } });
  t("each answer is judged at its OWN fetch time: PLTR (fetched 00:01) gives EOD 15 ธ.ค. · META's older copy (23:55) keeps its 14 Dec close — HOLD at $388.00, marked with its date",
    /<b>15 ธ\.ค\. 2569<\/b>/.test(F5.cfg) && /sdt-b-hold">HOLD</.test(F5.meta) && F5.meta.indexOf("$388.00") >= 0 && /ราคาล่าสุด 14 ธ\.ค\./.test(F5.meta), F5.meta);
  var S = page({ now: "2026-12-15T00:05:00.000Z", fetchedAt: "2026-12-16T00:01:00.000Z", series: todaySeries, stored: { source: "manual", capital: 10000, holdings: ["META"] } });
  var rs = new Root();
  await S.P.load(rs);
  t("this computer's clock a day slow: the server's stamp still decides → 15 Dec is the close (EOD 15 ธ.ค. · META SELL)", /<b>15 ธ\.ค\. 2569<\/b>/.test(asofOf(rs)) && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rs), "META")), rowOf(resultsOf(rs), "META"));
  var beforeS = resultsOf(rs);
  pick(rs, ".sdt-tk", "data-tk", "SHOP").fire("click");
  pick(rs, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("…and a redraw keeps it (the table is drawn from the scan's moment, not from this computer's clock)", resultsOf(rs) === beforeS, rowOf(resultsOf(rs), "META"));

  console.log("== the live page: holdings and weights read from AI Portfolio Manager (the default) ==");
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
  var HAND = { capital: 10000, holdings: ["SHOP"], weights: { SHOP: 3 } };   // typed by hand earlier · nothing stored about the source
  var M = page({ series: scaleSeries, pm: PM_OK, storedV2: HAND });
  var storedM = M.store.sdtConfig_v2;
  var rm = new Root();
  M.doc.rootEl = rm;
  await M.P.load(rm);
  var mh = holdingsOf(rm), mr = resultsOf(rm);
  t("the page asks AI Portfolio Manager's two addresses once each — /api/portfolio-holdings and /api/portfolio — fresh (no-store), and only reads (no method, no body)",
    same(M.pmCalls.slice().sort(), ["/api/portfolio", "/api/portfolio-holdings"]) && M.pmOpts.every(function (o) { return !!o && o.cache === "no-store" && o.method === undefined && o.body === undefined; }), [M.pmCalls, M.pmOpts]);
  t("…beside the 19 price requests", M.calls.length === 19, M.calls.length);
  t("the holdings card shows what PM holds, with PM's weights: META 18.75% · PLTR 11.25% · 2 held · when it was read", chip(mh, "META").text === "META 18.75%" && chip(mh, "PLTR").text === "PLTR 11.25%" && rm.querySelector("#sdtHeldCount").textContent === "2" && /<span class="sdt-pm-at"> · อ่านเมื่อ [^<]+ น\.<\/span>/.test(mh) && /data-src="pm" aria-pressed="true"/.test(mh), mh.slice(0, 600));
  t("…SHOP, held only in what was typed by hand, is not held here — and is a BUY in the table", chip(mh, "SHOP").held === false && /sdt-b-buy">BUY</.test(rowOf(mr, "SHOP")), rowOf(mr, "SHOP"));
  t("the signals come from PM's weights: META REDUCE 50% from 18.75% to 7.5% · PLTR topped up from 11.25% to 15% · QQQM (37.5%) outside · cash 20%",
    rowOf(mr, "META").indexOf("ลดจาก 18.75% เหลือ 7.5%") >= 0 && rowOf(mr, "PLTR").indexOf("เติมกลับจาก 11.25% เป็น 15%") >= 0 && outsideRow(mr).indexOf("QQQM 37.5%") >= 0 && /Cash \/ SGOV Reserve[\s\S]{0,200}?>20%</.test(mr), [rowOf(mr, "META"), outsideRow(mr)]);
  t("…and the signals block leads with them: META on the sell side (ขายออก 11.25% ≈ $1,125) · PLTR first on the buy side, then SHOP and NVDA",
    sigOf(mr, "META").indexOf("ขายออก 11.25% ≈ $1,125") >= 0 && sideOf(mr, "buy").indexOf('data-signal="PLTR"') > 0 && sideOf(mr, "buy").indexOf('data-signal="PLTR"') < sideOf(mr, "buy").indexOf('data-signal="SHOP"') && sideOf(mr, "buy").indexOf('data-signal="NVDA"') > 0, sigOf(mr, "META"));
  t("…the rows point at AI Portfolio Manager for what to do afterwards (there is no field to fill on this page)", rowOf(mr, "META").indexOf("ลดแล้วแก้มูลค่าที่หน้า AI Portfolio Manager") >= 0 && mr.indexOf("กรอกน้ำหนักใหม่ที่ Current Holdings") < 0, rowOf(mr, "META"));
  t("read only: the chips are not buttons — no click handler on any, no weight field · nothing was written to this browser's store",
    rm.querySelectorAll(".sdt-tk").length === 19 && rm.querySelectorAll(".sdt-tk").every(function (b) { return b.tag === "span" && !(b.listeners.click || []).length; }) && rm.querySelectorAll(".sdt-w").length === 0 && M.store.sdtConfig_v2 === storedM);
  t("the config card was built once; the holdings card twice (reading… → read)", rm.querySelector("#sdtConfig").draws === 1 && rm.querySelector("#sdtHoldings").draws === 2, [rm.querySelector("#sdtConfig").draws, rm.querySelector("#sdtHoldings").draws]);

  console.log("== switching the source: AI Portfolio Manager ⇄ กรอกเอง ==");
  var mCfg = rm.querySelector("#sdtConfig"), mHold = rm.querySelector("#sdtHoldings"), mCfgDraws = mCfg.draws, mHoldDraws;
  function src(k) { return pick(rm, ".sdt-src", "data-src", k); }
  focused = null;
  src("manual").fire("click");
  t("tap กรอกเอง → saved · the card shows what was typed by hand (SHOP held, 3 in its field), editable · the button is pressed and keeps the keyboard",
    M.saved().source === "manual" && pick(rm, ".sdt-tk", "data-tk", "SHOP").getAttribute("aria-pressed") === "true" && pick(rm, ".sdt-w", "data-tk", "SHOP").value === "3" && src("manual").getAttribute("aria-pressed") === "true" && src("pm").getAttribute("aria-pressed") === "false" &&
    focused === src("manual") && rm.querySelector("#sdtHeldCount").textContent === "1", holdingsOf(rm).slice(0, 500));
  t("…the table follows at once: SHOP held at 3% is topped up · META and PLTR are not held any more · no outside row",
    rowOf(resultsOf(rm), "SHOP").indexOf("เติมกลับจาก 3% เป็น 15%") >= 0 && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(resultsOf(rm), "META")) && /sdt-b-buy">BUY</.test(rowOf(resultsOf(rm), "PLTR")) && outsideRow(resultsOf(rm)) === "" && rowOf(resultsOf(rm), "SHOP").indexOf("เติมแล้วกรอกน้ำหนักใหม่ที่ Current Holdings") >= 0, [rowOf(resultsOf(rm), "SHOP"), rowOf(resultsOf(rm), "META")]);
  t("…nothing was fetched for it, and the config card was left alone", M.pmCalls.length === 2 && M.calls.length === 19 && mCfg.draws === mCfgDraws, [M.pmCalls.length, M.calls.length]);
  pick(rm, ".sdt-tk", "data-tk", "NVDA").fire("click");
  t("…and the hand-typed list works as it always did: tap NVDA → held, saved, HOLD in the table", same(M.saved().holdings, ["SHOP", "NVDA"]) && /sdt-b-hold">HOLD</.test(rowOf(resultsOf(rm), "NVDA")), M.saved().holdings);
  pick(rm, ".sdt-tk", "data-tk", "NVDA").fire("click");
  mHoldDraws = mHold.draws;
  src("manual").fire("click");
  t("tap the source that is already on → nothing is redrawn", mHold.draws === mHoldDraws && M.saved().source === "manual");
  focused = null;
  src("pm").fire("click");
  t("tap จาก AI Portfolio Manager → saved · PM's holdings are back from the read already made (no new request) · the hand-typed list is kept for later",
    M.saved().source === "pm" && same(M.saved().holdings, ["SHOP"]) && M.saved().weights.SHOP === 3 && chip(holdingsOf(rm), "META").text === "META 18.75%" && M.pmCalls.length === 2 && rowOf(resultsOf(rm), "META").indexOf("ลดจาก 18.75% เหลือ 7.5%") >= 0 && focused === src("pm"), [M.saved(), M.pmCalls.length]);
  t("each source button has exactly one click handler · the chips still have none", rm.querySelectorAll(".sdt-src").length === 2 && rm.querySelectorAll(".sdt-src").every(function (b) { return (b.listeners.click || []).length === 1; }) && rm.querySelectorAll(".sdt-tk").every(function (b) { return !(b.listeners.click || []).length; }));

  console.log("== a rescan reads AI Portfolio Manager again ==");
  // META was sold on the PM page: Portfolio Value 8,000,000 = PLTR 0.9M + QQQM 3M held + 4.1M cash
  M.pm.answer = { holdings: [pmRow("PLTR", 900000), pmRow("QQQM", 3000000)], portfolio: pmDoc(4100000) };
  rm.querySelector("#sdtScan").fire("click");
  await M.P.load(rm);
  t("Refresh / Scan Signals asks PM again (2 more requests) along with the prices (19 more): META is no longer held · PLTR 11.25% · cash 51.25%",
    M.pmCalls.length === 4 && M.calls.length === 38 && chip(holdingsOf(rm), "META").held === false && chip(holdingsOf(rm), "PLTR").text === "PLTR 11.25%" && /เงินสดรอซื้อ[^<]*<b>51\.25%<\/b>/.test(holdingsOf(rm)) && rm.querySelector("#sdtHeldCount").textContent === "1" &&
    /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(resultsOf(rm), "META")) && mCfg.draws === mCfgDraws, [M.pmCalls.length, M.calls.length, holdingsOf(rm).slice(0, 300)]);

  console.log("== grades and the lock, with PM's holdings on screen ==");
  mHoldDraws = mHold.draws;
  pick(rm, ".sdt-g-cap", "data-g", "0").value = "10"; pick(rm, ".sdt-g-cap", "data-g", "0").fire("change");
  t("Grade A's cap 15 → 10: PLTR (11.25% in PM) is now above its cap — a plain HOLD at 11.25%, said so · the card's heading was rewritten in place (no rebuild, no request)",
    />11\.25%</.test(rowOf(resultsOf(rm), "PLTR")) && rowOf(resultsOf(rm), "PLTR").indexOf("ถือเกินเพดานเกรด 10%") >= 0 && pick(rm, ".sdt-gcap", "data-g", "0").textContent === "10" && mHold.draws === mHoldDraws && M.pmCalls.length === 4, rowOf(resultsOf(rm), "PLTR"));
  pick(rm, ".sdt-g-cap", "data-g", "0").value = "15"; pick(rm, ".sdt-g-cap", "data-g", "0").fire("change");
  pick(rm, ".sdt-s-grade", "data-tk", "PLTR").value = "1"; pick(rm, ".sdt-s-grade", "data-tk", "PLTR").fire("change");
  t("move PLTR to Grade B: its chip moves to that grade's group, still PM's 11.25% and still not a button · PLTR (cap 8% now) is above its cap",
    holdingsOf(rm).indexOf('data-tk="PLTR" data-held="true"') > holdingsOf(rm).indexOf('data-g="1">B<') && holdingsOf(rm).indexOf('data-tk="PLTR" data-held="true"') < holdingsOf(rm).indexOf('data-g="2">C<') && chip(holdingsOf(rm), "PLTR").text === "PLTR 11.25%" &&
    rm.querySelectorAll(".sdt-tk").every(function (b) { return !(b.listeners.click || []).length; }) && rowOf(resultsOf(rm), "PLTR").indexOf("ถือเกินเพดานเกรด 8%") >= 0, rowOf(resultsOf(rm), "PLTR"));
  pick(rm, ".sdt-s-grade", "data-tk", "PLTR").value = "0"; pick(rm, ".sdt-s-grade", "data-tk", "PLTR").fire("change");
  var unlockedHold = holdingsOf(rm);
  M.lock.on = true; M.fire("portfolio-privacy-changed");
  t("lock → the card is the same (PM's percentages are not money) · the signals block and the outside row hide theirs ($XXX, no $ figure left in the block)",
    holdingsOf(rm) === unlockedHold && heroOf(resultsOf(rm)).indexOf("$XXX") >= 0 && !/\$[0-9]/.test(heroOf(resultsOf(rm))) && outsideRow(resultsOf(rm)).indexOf("$XXX") >= 0 && !/\$[0-9]/.test(outsideRow(resultsOf(rm))), heroOf(resultsOf(rm)).slice(0, 600));
  M.lock.on = false; M.fire("portfolio-privacy-changed");
  t("unlock → the figures are back · still PM's holdings, still one handler per source button, no request for any of it",
    /\$[0-9]/.test(heroOf(resultsOf(rm))) && chip(holdingsOf(rm), "PLTR").text === "PLTR 11.25%" && rm.querySelectorAll(".sdt-src").every(function (b) { return (b.listeners.click || []).length === 1; }) && M.pmCalls.length === 4 && M.calls.length === 38, [M.pmCalls.length, M.calls.length]);

  console.log("== while AI Portfolio Manager has not answered ==");
  var release, gate = new Promise(function (r) { release = r; });
  var W = page({ series: demoSeries, pm: function () { return gate; }, storedV2: HAND });
  var rw = new Root();
  var wp = W.P.load(rw);
  await tick(); await tick();
  t("the prices are in (the scan button is usable again) but PM is not: the card says it is reading, and so do the results — no table is built from the hand-typed holdings in the meantime",
    W.calls.length === 19 && rw.querySelector("#sdtScan").disabled === false && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(holdingsOf(rw)) && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(resultsOf(rw)) && resultsOf(rw).indexOf("<table") < 0 && resultsOf(rw).indexOf("sdt-signals") < 0, resultsOf(rw).slice(0, 300));
  release(PM_OK);
  await wp;
  t("PM answers → the card and the table are drawn from it (META 18.75% held and below SMA 200: SELL, all 18.75% of it)", chip(holdingsOf(rw), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rw), "META")) && sigOf(resultsOf(rw), "META").indexOf("ขายทั้งหมด 18.75% ≈ $1,875") >= 0, sigOf(resultsOf(rw), "META"));
  var release2, gate2 = new Promise(function (r) { release2 = r; });
  var W2 = page({ series: demoSeries, pm: function () { return gate2; }, storedV2: HAND });
  var rw2 = new Root();
  var wp2 = W2.P.load(rw2);
  await tick();
  pick(rw2, ".sdt-src", "data-src", "manual").fire("click");
  var holdDraws2 = rw2.querySelector("#sdtHoldings").draws;
  t("tap กรอกเอง while PM is still being read: no waiting — the hand-typed holdings are on screen and the table is drawn from them", pick(rw2, ".sdt-tk", "data-tk", "SHOP").getAttribute("aria-pressed") === "true" && rowOf(resultsOf(rw2), "SHOP").indexOf("เติมกลับจาก 3% เป็น 15%") >= 0, resultsOf(rw2).slice(0, 300));
  release2(PM_OK);
  await wp2;
  t("…PM answering afterwards changes nothing on screen (the source is กรอกเอง)", pick(rw2, ".sdt-tk", "data-tk", "SHOP").getAttribute("aria-pressed") === "true" && holdingsOf(rw2).indexOf("sdt-tk-pm") < 0 && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(resultsOf(rw2), "META")));
  t("…and the holdings card is not rebuilt by that answer (a weight being typed in it keeps the keyboard)", rw2.querySelector("#sdtHoldings").draws === holdDraws2, [rw2.querySelector("#sdtHoldings").draws, holdDraws2]);
  pick(rw2, ".sdt-src", "data-src", "pm").fire("click");
  t("…and going back to AI Portfolio Manager uses that answer, without asking again", chip(holdingsOf(rw2), "META").text === "META 18.75%" && W2.pmCalls.length === 2 && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rw2), "META")), W2.pmCalls.length);
  // an old read that answers after a newer one must not overwrite it
  var relOld, old = new Promise(function (r) { relOld = r; }), asked = 0;
  var Q = page({ series: demoSeries, pm: function () { return asked++ < 2 ? old : PM_OK; }, storedV2: HAND });
  var rq = new Root();
  var q1 = Q.P.load(rq);
  await tick();
  rq.querySelector("#sdtScan").fire("click");
  await tick(); await tick();
  var shownNew = chip(holdingsOf(rq), "META");
  relOld({ holdings: [pmRow("SHOP", 100)], portfolio: { data: null } });
  await q1; await tick();
  t("a slow first read that answers after the rescan's read is ignored: the newer answer stays (META 18.75%, SHOP not held)", !!shownNew && shownNew.text === "META 18.75%" && chip(holdingsOf(rq), "META").text === "META 18.75%" && chip(holdingsOf(rq), "SHOP").held === false && Q.pmCalls.length === 4, [shownNew, chip(holdingsOf(rq), "SHOP")]);
  // switching to AI Portfolio Manager on a page that never read it (the visit started on กรอกเอง)
  var SW = page({ series: demoSeries, pm: PM_OK, storedV2: { source: "manual", capital: 10000, holdings: ["SHOP"], weights: { SHOP: 3 } } });
  var rsw = new Root();
  await SW.P.load(rsw);
  pick(rsw, ".sdt-src", "data-src", "pm").fire("click");
  t("a visit that started on กรอกเอง (PM never asked): tap จาก AI Portfolio Manager → it is asked now (2 requests, no price request) · the card and the results say they are reading",
    SW.pmCalls.length === 2 && SW.calls.length === 19 && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(holdingsOf(rsw)) && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(resultsOf(rsw)) && resultsOf(rsw).indexOf("<table") < 0, [SW.pmCalls.length, resultsOf(rsw).slice(0, 200)]);
  await tick();
  t("…then both are drawn from PM", chip(holdingsOf(rsw), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rsw), "META")) && SW.saved().source === "pm");
  // away to กรอกเอง and back while the first read is still out
  var relB, gateB = new Promise(function (r) { relB = r; });
  var SB = page({ series: demoSeries, pm: function () { return gateB; }, storedV2: HAND });
  var rsb = new Root();
  var sbp = SB.P.load(rsb);
  await tick();
  pick(rsb, ".sdt-src", "data-src", "manual").fire("click");
  pick(rsb, ".sdt-src", "data-src", "pm").fire("click");
  t("back to AI Portfolio Manager while its first read is still out: it is not asked a second time (still 2 requests) — the card says it is reading", SB.pmCalls.length === 2 && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(holdingsOf(rsb)) && holdingsOf(rsb).indexOf("sdt-tk") < 0, [SB.pmCalls.length, holdingsOf(rsb).slice(0, 300)]);
  relB(PM_OK);
  await sbp;
  t("…and that one answer is what gets drawn (META 18.75%)", chip(holdingsOf(rsb), "META").text === "META 18.75%" && SB.pmCalls.length === 2 && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rsb), "META")), holdingsOf(rsb).slice(0, 300));
  // a rescan while PM's holdings are on screen: the new read takes its time
  var relK, gateK = new Promise(function (r) { relK = r; }), askedK = 0;
  var KP = page({ series: demoSeries, pm: function () { return askedK++ < 2 ? PM_OK : gateK; }, storedV2: HAND });
  var rkp = new Root();
  await KP.P.load(rkp);
  var kDraws = rkp.querySelector("#sdtHoldings").draws;
  rkp.querySelector("#sdtScan").fire("click");
  var kAgain = KP.P.load(rkp);
  await tick(); await tick();
  t("a rescan while PM's holdings are on screen: they stay until the new answer is in — the card is not blanked to \"reading…\", and the table is not taken away (PM asked again: 4 requests)",
    KP.pmCalls.length === 4 && chip(holdingsOf(rkp), "META") && chip(holdingsOf(rkp), "META").text === "META 18.75%" && holdingsOf(rkp).indexOf("กำลังอ่าน") < 0 && resultsOf(rkp).indexOf("กำลังอ่านหุ้นที่ถือ") < 0 && rowOf(resultsOf(rkp), "META").indexOf("<tr") === 0 && rkp.querySelector("#sdtHoldings").draws === kDraws,
    [KP.pmCalls.length, holdingsOf(rkp).slice(0, 200), resultsOf(rkp).slice(0, 200)]);
  relK({ holdings: [pmRow("PLTR", 900000), pmRow("QQQM", 3000000)], portfolio: pmDoc(4100000) });
  await kAgain;
  t("…then the new answer replaces them (META no longer held · PLTR 11.25%)", chip(holdingsOf(rkp), "META").held === false && chip(holdingsOf(rkp), "PLTR").text === "PLTR 11.25%", holdingsOf(rkp).slice(0, 300));

  console.log("== AI Portfolio Manager cannot be read: said out loud, the hand-typed holdings are used ==");
  async function pmPage(answer) { var X = page({ series: demoSeries, pm: answer, storedV2: HAND }), r = new Root(); await X.P.load(r); return { X: X, r: r }; }
  var F401 = await pmPage(401);
  t("HTTP 401 → the card says why (ต้องใส่รหัสผ่านก่อน) and that the hand-typed holdings are used this round · they are shown, editable (SHOP held, 3)",
    /<p class="sdt-warn sdt-pm-err" role="status">อ่านหุ้นที่ถือจาก AI Portfolio Manager ไม่ได้ — ต้องใส่รหัสผ่านก่อน \(HTTP 401\) · รอบนี้ใช้หุ้นและน้ำหนักที่กรอกเองในเครื่องนี้แทน/.test(holdingsOf(F401.r)) && pick(F401.r, ".sdt-tk", "data-tk", "SHOP").getAttribute("aria-pressed") === "true" && pick(F401.r, ".sdt-w", "data-tk", "SHOP").value === "3", holdingsOf(F401.r).slice(0, 500));
  t("…the table is drawn from them (SHOP topped up from 3%) and its hint points at the field on this page", rowOf(resultsOf(F401.r), "SHOP").indexOf("เติมกลับจาก 3% เป็น 15%") >= 0 && rowOf(resultsOf(F401.r), "SHOP").indexOf("เติมแล้วกรอกน้ำหนักใหม่ที่ Current Holdings") >= 0 && /ถืออยู่ <b>1<\/b>/.test(groupOf(resultsOf(F401.r), "held")) && groupOf(resultsOf(F401.r), "held").indexOf('data-board="SHOP"') > 0, rowOf(resultsOf(F401.r), "SHOP"));
  pick(F401.r, ".sdt-tk", "data-tk", "NVDA").fire("click");
  t("…a tap works (NVDA held, saved) — and the source stays AI Portfolio Manager for the next visit", same(F401.X.saved().holdings, ["SHOP", "NVDA"]) && F401.X.saved().source === "pm" && /sdt-b-hold">HOLD</.test(rowOf(resultsOf(F401.r), "NVDA")), F401.X.saved());
  var FOFF = await pmPage("throw");
  t("offline → เชื่อมต่อเซิร์ฟเวอร์ไม่ได้", /ไม่ได้ — เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ · รอบนี้/.test(holdingsOf(FOFF.r)), holdingsOf(FOFF.r).slice(0, 300));
  var FHALF = await pmPage(function (which) { return which === "portfolio" ? 500 : PM_OK; });
  t("the holdings answer but the portfolio document does not (HTTP 500): no half-read weights — the same fallback, with the status",
    /ไม่ได้ — HTTP 500 · รอบนี้/.test(holdingsOf(FHALF.r)) && holdingsOf(FHALF.r).indexOf("sdt-tk-pm") < 0 && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(resultsOf(FHALF.r), "META")), holdingsOf(FHALF.r).slice(0, 300));
  var FBAD = await pmPage({ holdings: "nope", portfolio: { data: null } });
  t("an answer that is not a list of holdings → รูปแบบคำตอบไม่ถูกต้อง", /ไม่ได้ — รูปแบบคำตอบไม่ถูกต้อง · รอบนี้/.test(holdingsOf(FBAD.r)), holdingsOf(FBAD.r).slice(0, 300));
  var offAsked = FOFF.X.pmCalls.length;
  pick(FOFF.r, ".sdt-src", "data-src", "manual").fire("click");
  t("PM could not be read, tap กรอกเอง: the warning goes (it was about PM) and PM is NOT asked again — choosing the hand-typed list is not a retry",
    FOFF.X.pmCalls.length === offAsked && offAsked === 2 && holdingsOf(FOFF.r).indexOf("sdt-pm-err") < 0 && FOFF.X.saved().source === "manual" && pick(FOFF.r, ".sdt-tk", "data-tk", "SHOP").getAttribute("aria-pressed") === "true", [FOFF.X.pmCalls.length, offAsked]);
  F401.X.pm.answer = PM_OK;
  F401.r.querySelector("#sdtScan").fire("click");
  await F401.X.P.load(F401.r);
  t("PM readable again on the next scan → the warning is gone and PM's holdings are used", holdingsOf(F401.r).indexOf("sdt-pm-err") < 0 && chip(holdingsOf(F401.r), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(F401.r), "META")), holdingsOf(F401.r).slice(0, 300));
  F401.X.pm.answer = "throw";
  F401.r.querySelector("#sdtScan").fire("click");
  await F401.X.P.load(F401.r);
  t("…and a read that fails after a good one is not papered over with the old answer: the warning is back, the hand-typed holdings are used",
    /sdt-pm-err/.test(holdingsOf(F401.r)) && holdingsOf(F401.r).indexOf("sdt-tk-pm") < 0 && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(resultsOf(F401.r), "META")) && /sdt-b-hold">HOLD/.test(rowOf(resultsOf(F401.r), "NVDA")), holdingsOf(F401.r).slice(0, 300));
  // the read has just failed (the warning is up). Asked again, PM takes its time:
  var relR, gateR = new Promise(function (r) { relR = r; });
  F401.X.pm.answer = function () { return gateR; };
  var retry = F401.X.P.load(F401.r);
  await tick(); await tick();
  t("a retry after a failed read: while PM is being asked again the card says it is reading — the old failure is not left up — and the results wait for the answer (the scan button is usable)",
    /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(holdingsOf(F401.r)) && holdingsOf(F401.r).indexOf("sdt-pm-err") < 0 && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(resultsOf(F401.r)) && resultsOf(F401.r).indexOf("<table") < 0 && F401.r.querySelector("#sdtScan").disabled === false, holdingsOf(F401.r).slice(0, 300));
  relR(PM_OK);
  await retry;
  t("…and its answer is drawn (META 18.75% from PM)", chip(holdingsOf(F401.r), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(F401.r), "META")), holdingsOf(F401.r).slice(0, 300));
  var D0 = page({ series: demoSeries }), rd0 = new Root();
  await D0.P.load(rd0);
  t("a first visit (nothing stored) asks AI Portfolio Manager · it holds no foreign stock: the card says so, nothing is held, and the board says the same — nothing is stored by looking",
    D0.pmCalls.length === 2 && /AI Portfolio Manager ยังไม่มีหุ้นต่างประเทศที่ถืออยู่/.test(holdingsOf(rd0)) && rd0.querySelector("#sdtHeldCount").textContent === "0" && /ไม่มีหุ้นใน watchlist ที่ถืออยู่ใน AI Portfolio Manager/.test(groupOf(resultsOf(rd0), "held")) && !("sdtConfig_v2" in D0.store), holdingsOf(rd0).slice(0, 400));

  console.log("== html · menu · route ==");
  var html = read("system-daily-trading.html");
  var iT = html.indexOf("/technical-indicators.js?v="), iE = html.indexOf("/system-trading-engine.js?v="), iF = html.indexOf("/foreign-sleeve.js?v="), iM = html.indexOf("/system-trading-pm.js?v="), iP = html.indexOf("/system-daily-trading-page.js?v="), iN = html.indexOf("/app-navigation.js?v=");
  t("system-daily-trading.html loads technical-indicators → engine → foreign-sleeve → system-trading-pm → page → shell, and has #sdtRoot", iT > 0 && iE > iT && iF > iE && iM > iF && iP > iM && iN > iP && /id="sdtRoot"/.test(html), [iT, iE, iF, iM, iP, iN]);
  t("…with glass-cards.css and its own stylesheet", /\/glass-cards\.css\?v=/.test(html) && /\/system-daily-trading\.css\?v=/.test(html) && /<title>System Daily Trading/.test(html));
  t("…api-auth.js is there (it puts the password on the two requests to AI Portfolio Manager) · foreign-sleeve.js is the very copy the PM page loads (same version tag)",
    /\/api-auth\.js\?v=/.test(html) && (function () { var a = /foreign-sleeve\.js\?v=([\w-]+)/.exec(html), b = /foreign-sleeve\.js\?v=([\w-]+)/.exec(read("portfolio-manager.html")); return !!a && !!b && a[1] === b[1]; })());
  var tags = [/system-daily-trading\.css\?v=([\w-]+)/, /system-trading-engine\.js\?v=([\w-]+)/, /system-trading-pm\.js\?v=([\w-]+)/, /system-daily-trading-page\.js\?v=([\w-]+)/].map(function (re) { var m = re.exec(html); return m ? m[1] : null; });
  t("…the page's four files carry one version tag, and it ends with the engine's version (" + ST.VERSION + ") — a browser never mixes old and new", tags[0] != null && tags[0] === tags[1] && tags[1] === tags[2] && tags[2] === tags[3] && tags[0].slice(-ST.VERSION.length) === ST.VERSION, tags);

  var nav = read("app-navigation.js");
  var sig = nav.slice(nav.indexOf('{ label: "Signals"'), nav.indexOf('{ label: "Research"'));
  t("menu: \"System Daily Trading\" sits in the Signals group after Market Scanner", /p: "\/scanner"[^\n]*\n\s*\{ p: "\/system-daily-trading", i: "[^"]+", t: "System Daily Trading" \}/.test(sig), sig);
  t("page title entry exists", nav.indexOf('"/system-daily-trading": {') >= 0);
  var vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")), rw = (vj.rewrites || []).map(function (r) { return r.source; });
  t("vercel.json: /system-daily-trading → /system-daily-trading.html, before the SPA catch-all (which stays last)",
    (vj.rewrites || []).some(function (r) { return r.source === "/system-daily-trading" && r.destination === "/system-daily-trading.html"; }) && rw.indexOf("/system-daily-trading") < rw.length - 1 && rw[rw.length - 1] === "/((?!api/.*).*)", rw.slice(-4));
  var htmls = fs.readdirSync(PUB).filter(function (f) { return /\.html$/.test(f); });
  var old = htmls.filter(function (f) { return read(f).indexOf("app-navigation.js?v=20261215-nav-39") >= 0; });
  t("every page loads the new menu (no nav-39 left)", old.length === 0, old);
  var css = read("system-daily-trading.css");
  t("stylesheet colours the three actions and has light-theme values", /\.sdt-sell/.test(css) && /\.sdt-buy/.test(css) && /\.sdt-hold/.test(css) && /html\[data-theme="light"\]/.test(css));
  t("stylesheet: REDUCE has its own colour everywhere it shows (row · badge · tile · count · filter) — and a REDUCE with nothing left to sell, and a top-up, look different from the plain ones",
    /--sdt-reduce:/.test(css) && /\.sdt-row\.sdt-reduce > td\s*\{[^}]*background:\s*var\(--sdt-reduce-bg\)/.test(css) && /\.sdt-b-reduce\s*\{[^}]*background:\s*var\(--sdt-reduce\)/.test(css) && /\.sdt-t-reduce\s*\{[^}]*background:\s*var\(--sdt-reduce-bg\)/.test(css) &&
    /\.sdt-c-reduce span\s*\{[^}]*var\(--sdt-reduce\)/.test(css) && /\.sdt-f-reduce[^{]*\{[^}]*var\(--sdt-reduce\)/.test(css) && /\.sdt-row\.sdt-reduce\.sdt-done > td\s*\{[^}]*var\(--sdt-reduce-bg-done\)/.test(css) && /\.sdt-row\.sdt-done \.sdt-b-reduce\s*\{[^}]*background:\s*transparent/.test(css) &&
    /\.sdt-t-reduce\.sdt-t-done\s*\{[^}]*var\(--sdt-reduce-bg-done\)/.test(css) && /\.sdt-b-topup\s*\{[^}]*var\(--sdt-buy\)/.test(css) && /\.sdt-t-hold\.sdt-t-topup\s*\{[^}]*var\(--sdt-buy\)/.test(css) && /\.sdt-row\.sdt-hold\.sdt-topup > td:first-child\s*\{[^}]*var\(--sdt-buy\)/.test(css));
  t("stylesheet: every note after the first starts with its own \"·\" (so the dot wraps together with its note)", /\.sdt-note span \+ span::before\s*\{[^}]*content:\s*"· "/.test(css));
  t("stylesheet: the scanning message is readable on the glass card in both themes (glass ink, not the theme's text colour)", /\.sdt-page \.mc-empty\.gc-card strong\s*\{[^}]*color:\s*var\(--gc-ink\)/.test(css));
  t("stylesheet: an unconfirmed BUY looks different from a confirmed one — warning edge on the row, outlined badge",
    /\.sdt-row\.sdt-unconfirmed > td:first-child[^{]*\{[^}]*var\(--sdt-warn\)/.test(css) && /\.sdt-row\.sdt-unconfirmed \.sdt-b-buy\s*\{[^}]*background:\s*transparent/.test(css));
  // a top-up's green edge is a more specific rule than the plain unconfirmed edge — the warning edge needs its own, later, at least as specific
  t("stylesheet: an unconfirmed top-up keeps the warning edge (row and tile) — the top-up's green edge must not win · and keeps HOLD's own tint (the faint BUY tint is for a BUY)",
    css.indexOf(".sdt-row.sdt-hold.sdt-topup.sdt-unconfirmed > td:first-child") > css.indexOf(".sdt-row.sdt-hold.sdt-topup > td:first-child") && /\.sdt-row\.sdt-hold\.sdt-topup\.sdt-unconfirmed > td:first-child\s*\{[^}]*var\(--sdt-warn\)/.test(css) &&
    css.indexOf(".sdt-t-hold.sdt-t-topup.sdt-t-unconfirmed") > css.indexOf(".sdt-t-hold.sdt-t-topup {") && /\.sdt-t-hold\.sdt-t-topup\.sdt-t-unconfirmed\s*\{[^}]*var\(--sdt-warn\)/.test(css) &&
    /\.sdt-row\.sdt-buy\.sdt-unconfirmed > td\s*\{[^}]*background/.test(css) && !/\.sdt-row\.sdt-unconfirmed > td\s*\{[^}]*background/.test(css) && /\.sdt-t-buy\.sdt-t-unconfirmed\s*\{[^}]*background/.test(css) && !/(?:^|[\s,}])\.sdt-t-unconfirmed\s*\{[^}]*background/m.test(css));
  t("stylesheet: the second line of a held tile (why it could not be fully judged) is in the plain ink, not the action's colour", /\.sdt-tile \.sdt-tile-why\s*\{[^}]*color:\s*var\(--gc-ink-2\)/.test(css));
  t("stylesheet: a hidden weight field really is hidden (its own display rule must not win over [hidden])", /\.sdt-wl\[hidden\]\s*\{[^}]*display:\s*none/.test(css));
  t("stylesheet: the three states of a condition (met · not met · unknown), an invalid weight and the board's tiles are styled", /\.sdt-ck-y/.test(css) && /\.sdt-ck-n/.test(css) && /\.sdt-ck-u/.test(css) && /\.sdt-w\[aria-invalid="true"\]/.test(css) && /\.sdt-tile/.test(css) && /\.sdt-t-sell/.test(css) && /\.sdt-b-wait/.test(css));

  t("stylesheet: the signals block — each kind in its action's colour (SELL · REDUCE 50% · BUY · เติมกลับ), the ticker large, an unconfirmed one with the warning edge",
    /\.sdt-sig-sell\s*\{[^}]*var\(--sdt-sell\)/.test(css) && /\.sdt-sig-reduce\s*\{[^}]*var\(--sdt-reduce\)/.test(css) && /\.sdt-sig-buy\s*\{[^}]*var\(--sdt-buy\)/.test(css) && /\.sdt-sig-topup\s*\{[^}]*var\(--sdt-buy\)/.test(css) &&
    (css.match(/\.sdt-sig-tk\s*\{[^}]*\}/g) || []).length >= 1 && (css.match(/\.sdt-sig-tk\s*\{[^}]*\}/g) || []).every(function (rule) { return /font-size:\s*(?:2[0-9]|[3-9][0-9])px/.test(rule); }) &&
    /\.sdt-sig\.sdt-sig-unc\s*\{[^}]*var\(--sdt-warn\)/.test(css) && css.indexOf(".sdt-sig.sdt-sig-unc") > css.indexOf(".sdt-sig-topup {"));
  t("stylesheet: the source switch shows which one is on · a PM chip is not a button (no pointer) and a held one looks held · a row / tile that was not judged is dimmed · the outside row is set apart",
    /\.sdt-src\[aria-pressed="true"\]\s*\{/.test(css) && /\.sdt-tk-pm\s*\{[^}]*cursor:\s*default/.test(css) && /\.sdt-tk-pm\[data-held="true"\]\s*\{/.test(css) && /\.sdt-row\.sdt-hold\.sdt-unjudged > td\s*\{/.test(css) && /\.sdt-t-hold\.sdt-t-unjudged\s*\{/.test(css) && /\.sdt-row\.sdt-outside > td\s*\{/.test(css));

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
