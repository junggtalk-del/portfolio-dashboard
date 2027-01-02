// System Daily Trading · the page (/system-daily-trading), its menu entry and route — 2026-12-16
//   node scripts/system-daily-trading-page-test.js
// Spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md
//   · config: "Refresh / Scan Signals" + the EOD date · the grade editor
//   · holdings: a card of their own, two sources — AI Portfolio Manager (the default · read only: /api/portfolio-holdings +
//     /api/portfolio through system-trading-pm.js — weights, and the Portfolio Value the amounts are sized from) or typed
//     by hand (the capital in baht, 19 toggles by grade, and for a held stock the weight really held, blank = its grade's
//     target) · PM unreadable → the hand-typed ones, said out loud
//   · signals block: today's SELL / REDUCE 50% and BUY / เติมกลับ, large, above everything else
//   · editor: grades in priority order (name · target weight · OK band · add / remove / reorder) and each stock's grade
//   · summary cards: invested · Cash / SGOV · BUY / SELL / REDUCE / HOLD counts
//   · board: held · meets the conditions · does not yet — with which of the three conditions is missing
//   · Scale Out 50%: a held stock is SELL (Close ≤ SMA 200), REDUCE 50% (EMA 12 ≤ EMA 26, down to half its grade's target)
//     or HOLD — and a HOLD below its grade's OK band that meets the three conditions is topped back up to the target
//     ("เติมกลับ"), before any new entry · inside the band = nothing to do · above it = said, no sell signal ·
//     a held stock whose signals are not complete is not judged ("HOLD · สัญญาณไม่ครบ")
//   · table: Action · Ticker · Grade · Close · EMA 12 vs 26 · vs SMA 200 · ROC 3M · Target Weight · Target Allocation
//     (Est. Shares removed by the user 2026-12-17 — share counts stay with the amounts to trade)
//   · money in baht (round five): amount = capital × weight · shares = amount ÷ (close in $ × USD/THB, the ECB rate fetched
//     by the browser once a day) · in the code a grade's target weight is still called `cap`
//   · rows coloured by action · filter by action · the user's money (฿ and shares) is masked under Privacy Lock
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
function htmls0() { return fs.readdirSync(PUB).filter(function (f) { return /\.html$/.test(f); }); }   // every page in public/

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
  this.disabled = "disabled" in tag.attrs; this.hidden = "hidden" in tag.attrs; this.open = "open" in tag.attrs; this.checked = "checked" in tag.attrs;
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
Box.prototype.scrollIntoView = function () { this.scrolled = (this.scrolled || 0) + 1; };   // round seven: how often a slot was brought into view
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
// round six: an invested · cash card. Its big number is NOW (what is held · AI Portfolio Manager's own figures when that is
// the source); a second line gives the figure once today's signals are acted on, when they change it (after: null = none)
function card(html, key) {
  var i = html.indexOf("sdt-sum-" + key + '"'); if (i < 0) return null;
  var s = html.slice(i, html.indexOf("</article>", i));
  var m = /<b class="gc-num gc-num-m">([^<]*)<\/b><span class="sdt-sum-amt">([^<]*)<\/span><span class="sdt-sum-src">([^<]*)<\/span>/.exec(s);
  var a = /<span class="sdt-sum-after">หลังทำตามสัญญาณวันนี้ <b>([^<]*)<\/b>(?: · ([^<]*))?<\/span>/.exec(s);
  return m ? { pct: m[1], amt: m[2], src: m[3], after: a ? a[1] : null, afterAmt: a ? a[2] || null : null } : null;
}
// the cash once today's signals are acted on — the card's "after" line, or its big number when the signals change
// nothing — written the way the older checks write it (72% for 72.0%)
function afterCash(html) { var c = card(html, "cash"); return c ? (c.after || c.pct).replace(/\.0%$/, "%") : null; }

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
  if (o.storedFx !== undefined) store.sdtFx_v1 = typeof o.storedFx === "string" ? o.storedFx : JSON.stringify(o.storedFx);
  Object.keys(o.local || {}).forEach(function (k) { store[k] = typeof o.local[k] === "string" ? o.local[k] : JSON.stringify(o.local[k]); });
  // calls = the price requests only. AI Portfolio Manager's two reads are kept apart (pmCalls / pmOpts) and answered from
  // pm.answer (o.pm, the test may change it between reads): undefined = PM holds nothing · { holdings: rows, portfolio: body } ·
  // a number = that HTTP status · "throw" = offline · a function (which, url) → any of those, or a promise of one
  // (which = "holdings" | "portfolio")
  var calls = [], pmCalls = [], pmOpts = [], pm = { answer: o.pm }, clock = { now: o.now || NOW_ISO }, lock = { on: !!o.locked };
  // the USD/THB request (round five), answered from fx.answer (o.fx, the test may change it): undefined = 34 baht per dollar,
  // dated 2026-12-15 · a number = that rate · "throw" = offline · { status } = that HTTP status (with { body }: its JSON) · { body } = that JSON ·
  // { badJson: true } = an answer that is not JSON · a function → any of those, or a promise of one
  var fxCalls = [], fxOpts = [], fx = { answer: o.fx };
  // round seven: Decision Journal's document (/api/portfolio?doc=journal) — a server of its own, apart from AI Portfolio
  // Manager's two reads: jr.doc = what the server holds (o.journal · undefined = nothing yet → { data: null }) · GET answers
  // it, PUT replaces it · jr.fail = { get, put } — a number = that HTTP status, "throw" = offline (the test may change it) ·
  // jr.onPut(doc) runs before a PUT is stored (to play another device writing at the same moment)
  var jr = { doc: o.journal === undefined ? null : JSON.parse(JSON.stringify(o.journal)), fail: o.journalFail || {}, gets: 0, puts: [], onPut: null, onGet: null, bodyOf: null };
  // jr.bodyOf(n) → the JSON a GET answers instead of { data: jr.doc } (a server that answers without "data") ·
  // ls.fail[key] = true → localStorage.setItem(key) throws (a full or blocked store) — the test may change both
  var ls = { fail: {} };
  // round eight: the settings copy (/api/portfolio?doc=sdt) — a server of its own: sd.doc = what it holds (o.sdtCopy ·
  // undefined = nothing yet → { data: null }) · sd.fail = { get, put } like jr.fail · sd.gets / sd.puts
  var sd = { doc: o.sdtCopy === undefined ? null : JSON.parse(JSON.stringify(o.sdtCopy)), fail: o.sdtFail || {}, gets: 0, puts: [] };
  // 2026-12-19: the real vs system card's document (/api/portfolio?doc=sdtport) — vp.doc = what it holds (o.vsDoc ·
  // undefined = nothing yet) · vp.gets / vp.puts · its ECB rates (a frankfurter range "…/v1/<from>..") are kept apart from
  // the page's one rate a day (vsFx): every weekday at 35 baht, up to the day before the clock
  var vp = { doc: o.vsDoc === undefined ? null : JSON.parse(JSON.stringify(o.vsDoc)), gets: 0, puts: [] }, vsFx = [];
  // 2026-12-24: AI Portfolio Manager as a server that takes writes (o.pmServer = { holdings: rows, doc: the portfolio document }) —
  //   PM's two URLs are then answered from it (GET · PUT, the PM page's way) instead of pm.answer · pmSrv.fail = { hGet, hPut,
  //   pGet, pPut } an HTTP status (the test may change it) · pmSrv.hPuts / pPuts = what was PUT
  var pmSrv = o.pmServer ? JSON.parse(JSON.stringify(o.pmServer)) : null;
  if (pmSrv) { pmSrv.fail = pmSrv.fail || {}; pmSrv.hPuts = []; pmSrv.pPuts = []; }
  var doc = { readyState: o.ready ? "complete" : "loading", listeners: {}, rootEl: o.ready || null,
    getElementById: function (id) { return id === "sdtRoot" ? doc.rootEl : null; },
    addEventListener: function (ev, fn) { (doc.listeners[ev] = doc.listeners[ev] || []).push(fn); } };
  // round six: what is kept between visits (big-cache.js · IndexedDB) — o.big seeds it ({ key: value }); o.noBigCache = none.
  // Kept as JSON text, like IndexedDB's structured copy: what comes back is never the object that went in.
  var big = {}, events = [], winListeners = {};
  Object.keys(o.big || {}).forEach(function (k) { big[k] = JSON.stringify(o.big[k]); });
  function CustomEvt(type, init) { this.type = type; this.detail = init && init.detail; }
  var ctx = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean,
    isFinite: isFinite, RegExp: RegExp, Error: Error, Intl: Intl, Date: fakeDate(clock), Set: Set, Map: Map,
    location: o.hash !== undefined ? { hash: o.hash } : undefined,   // round seven: the address's #anchor (o.hash)
    document: doc,
    addEventListener: function (ev, fn) { (winListeners[ev] = winListeners[ev] || []).push(fn); },
    CustomEvent: CustomEvt,
    dispatchEvent: function (e) { events.push({ type: e.type, detail: e.detail }); return true; },
    BigCache: o.noBigCache ? undefined : {
      get: function (k) { return Promise.resolve(Object.prototype.hasOwnProperty.call(big, k) ? JSON.parse(big[k]) : null); },
      set: function (k, v) { big[k] = JSON.stringify(v); return Promise.resolve(true); }
    },
    localStorage: o.noStorage ? { getItem: function () { throw new Error("blocked"); }, setItem: function () { throw new Error("blocked"); } }
      : { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { if (ls.fail[k]) throw new Error("QuotaExceededError"); store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
    PortfolioPrivacy: { isLocked: function () { return lock.on; } },
    fetch: function (url, opts) {
      var range = /frankfurter.*\/v1\/(\d{4}-\d{2}-\d{2})\.\./.exec(String(url));
      if (range) {
        vsFx.push(String(url));
        var rates = {}, until = Date.parse(clock.now) - 864e5;
        for (var x = Date.parse(range[1] + "T00:00:00Z"); x <= until; x += 864e5) { var wd = new Date(x).getUTCDay(); if (wd > 0 && wd < 6) rates[new Date(x).toISOString().slice(0, 10)] = { THB: 35 }; }
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ base: "USD", rates: rates }); } });
      }
      if (String(url).indexOf("frankfurter") >= 0) {
        fxCalls.push(String(url)); fxOpts.push(opts);
        return Promise.resolve(typeof fx.answer === "function" ? fx.answer(String(url)) : fx.answer).then(function (a) {
          if (a === "throw") throw new TypeError("Failed to fetch");
          if (a && typeof a === "object" && a.status) return { ok: false, status: a.status, json: function () { return Promise.resolve(a.body || { message: "nope" }); } };   // { status, body }: an error that still carries JSON
          if (a && typeof a === "object" && a.badJson) return { ok: true, status: 200, json: function () { return Promise.reject(new SyntaxError("Unexpected token <")); } };
          var body = a && typeof a === "object" ? a.body : { amount: 1, base: "USD", date: "2026-12-15", rates: { THB: a === undefined ? 34 : a } };
          return { ok: true, status: 200, json: function () { return Promise.resolve(body); } };
        });
      }
      if (String(url) === "/api/portfolio?doc=journal") {
        var method = opts && opts.method ? opts.method : "GET", f = jr.fail[method === "PUT" ? "put" : "get"];
        return Promise.resolve().then(function () {
          if (f === "throw") throw new TypeError("Failed to fetch");
          if (typeof f === "number") return { ok: false, status: f, json: function () { return Promise.resolve({ error: "nope" }); } };
          if (method === "PUT") {
            var sent = JSON.parse(opts.body).data;
            jr.puts.push(sent);
            if (jr.onPut) jr.onPut(sent);
            jr.doc = JSON.parse(JSON.stringify(sent));
            return { ok: true, status: 200, json: function () { return Promise.resolve({ ok: true }); } };
          }
          jr.gets++;
          if (jr.onGet) jr.onGet(jr.gets);
          var copy = jr.doc == null ? null : JSON.parse(JSON.stringify(jr.doc));
          var answer = jr.bodyOf ? jr.bodyOf(jr.gets) : { data: copy };
          return { ok: true, status: 200, json: function () { return Promise.resolve(answer); } };
        });
      }
      if (String(url) === "/api/portfolio?doc=sdt") {
        var sdMethod = opts && opts.method ? opts.method : "GET", sf = sd.fail[sdMethod === "PUT" ? "put" : "get"];
        return Promise.resolve().then(function () {
          if (sf === "throw") throw new TypeError("Failed to fetch");
          if (typeof sf === "number") return { ok: false, status: sf, json: function () { return Promise.resolve({ error: "nope" }); } };
          if (sdMethod === "PUT") { var sentCopy = JSON.parse(opts.body).data; sd.puts.push(sentCopy); sd.doc = JSON.parse(JSON.stringify(sentCopy)); return { ok: true, status: 200, json: function () { return Promise.resolve({ ok: true }); } }; }
          sd.gets++;
          var held = sd.doc == null ? null : JSON.parse(JSON.stringify(sd.doc));
          return { ok: true, status: 200, json: function () { return Promise.resolve({ data: held }); } };
        });
      }
      if (String(url) === "/api/portfolio?doc=sdtport") {
        var vpMethod = opts && opts.method ? opts.method : "GET";
        return Promise.resolve().then(function () {
          if (vpMethod === "PUT") { var sentRun = JSON.parse(opts.body).data; vp.puts.push(sentRun); vp.doc = JSON.parse(JSON.stringify(sentRun)); return { ok: true, status: 200, json: function () { return Promise.resolve({ ok: true }); } }; }
          vp.gets++;
          var heldRun = vp.doc == null ? null : JSON.parse(JSON.stringify(vp.doc));
          return { ok: true, status: 200, json: function () { return Promise.resolve({ data: heldRun }); } };
        });
      }
      if (String(url).indexOf("/api/portfolio") === 0) {
        var which = String(url).indexOf("/api/portfolio-holdings") === 0 ? "holdings" : "portfolio";
        pmCalls.push(String(url)); pmOpts.push(opts);
        if (pmSrv && (which === "holdings" || String(url) === "/api/portfolio")) {
          var pmMethod = opts && opts.method ? opts.method : "GET", pf = pmSrv.fail || {};
          return Promise.resolve().then(function () {
            function no(code) { return { ok: false, status: code, json: function () { return Promise.resolve({ error: "nope" }); } }; }
            function yes(body) { return { ok: true, status: 200, json: function () { return Promise.resolve(body); } }; }
            if (which === "holdings") {
              if (pmMethod !== "PUT") return pf.hGet ? no(pf.hGet) : yes({ data: JSON.parse(JSON.stringify(pmSrv.holdings)) });
              if (pf.hPut) return no(pf.hPut);
              var rows = JSON.parse(opts.body).data;
              pmSrv.hPuts.push(rows);
              rows.forEach(function (r) { var k = -1; pmSrv.holdings.forEach(function (h, i) { if (h.canonicalSymbol === r.canonicalSymbol) k = i; }); if (k >= 0) pmSrv.holdings[k] = JSON.parse(JSON.stringify(r)); else pmSrv.holdings.push(JSON.parse(JSON.stringify(r))); });
              return yes({ ok: true });
            }
            if (pmMethod !== "PUT") return pf.pGet ? no(pf.pGet) : yes({ data: pmSrv.doc == null ? null : JSON.parse(JSON.stringify(pmSrv.doc)) });
            if (pf.pPut) return no(pf.pPut);
            var sentDoc = JSON.parse(opts.body).data;
            pmSrv.pPuts.push(sentDoc); pmSrv.doc = JSON.parse(JSON.stringify(sentDoc));
            return yes({ ok: true });
          });
        }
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
  // 2026-12-29: Model 8 — the engine scans with model8-rules.js (as system-daily-trading.html loads it, before the engine)
  vm.runInContext(read("model8-rules.js"), ctx, { filename: "model8-rules.js" });
  vm.runInContext(read("system-trading-engine.js"), ctx, { filename: "system-trading-engine.js" });
  // 2026-12-18: BTC + ETH (system-trading-crypto.js) — o.crypto loads it as system-daily-trading.html does. Left out, the
  // page is the stocks' page these older checks were written against (their request counts: 19 a scan, not 21).
  if (o.crypto) vm.runInContext(read("system-trading-crypto.js"), ctx, { filename: "system-trading-crypto.js" });
  vm.runInContext(read("foreign-sleeve.js"), ctx, { filename: "foreign-sleeve.js" });
  vm.runInContext(read("system-trading-pm.js"), ctx, { filename: "system-trading-pm.js" });
  vm.runInContext(read("system-trading-store.js"), ctx, { filename: "system-trading-store.js" });
  if (!o.noTrades) {
    vm.runInContext(read("decision-journal-engine.js"), ctx, { filename: "decision-journal-engine.js" });
    vm.runInContext(read("system-trading-ledger.js"), ctx, { filename: "system-trading-ledger.js" });
    // 2026-12-24: a fill goes into AI Portfolio Manager (portfolio-core.js + system-trading-pm-write.js) — o.pmWrite loads them as
    // system-daily-trading.html does. Left out, the page is the one the older trades checks were written against (PM untouched).
    if (o.pmWrite) {
      vm.runInContext(read("portfolio-core.js"), ctx, { filename: "portfolio-core.js" });
      vm.runInContext(read("system-trading-pm-write.js"), ctx, { filename: "system-trading-pm-write.js" });
    }
    vm.runInContext(read("system-daily-trading-trades.js"), ctx, { filename: "system-daily-trading-trades.js" });
  }
  // 2026-12-19: the real vs system card (system-trading-port.js + system-daily-trading-vs.js) — o.vs loads them as
  // system-daily-trading.html does. Left out, the page is the one these older checks were written against.
  if (o.vs) {
    vm.runInContext(read("system-trading-port.js"), ctx, { filename: "system-trading-port.js" });
    vm.runInContext(read("system-daily-trading-vs.js"), ctx, { filename: "system-daily-trading-vs.js" });
  }
  vm.runInContext(read("system-daily-trading-page.js"), ctx, { filename: "system-daily-trading-page.js" });
  return { ctx: ctx, P: ctx.SystemDailyTradingPage, ST: ctx.SystemTrading, S: ctx.SystemTradingStore, TR: ctx.SystemDailyTradingTrades, jr: jr, pmSrv: pmSrv, sd: sd, vp: vp, vsFx: vsFx, ls: ls, store: store, big: big, events: events,
    kept: function (k) { return Object.prototype.hasOwnProperty.call(big, k) ? JSON.parse(big[k]) : null; }, calls: calls, pmCalls: pmCalls, pmOpts: pmOpts, pm: pm, fxCalls: fxCalls, fxOpts: fxOpts, fx: fx, clock: clock, lock: lock, doc: doc,
    fire: function (ev) { (doc.listeners[ev] || []).forEach(function (fn) { fn({ type: ev }); }); },
    // a window event (holdings-revalued · storage …) → what each listener returned
    fireWin: function (type, e) { e = e || {}; e.type = type; return (winListeners[type] || []).map(function (fn) { return fn(e); }); },
    saved: function () { return JSON.parse(store.sdtConfig_v2); } };
}
var ALL = ["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML", "AVGO", "TSLA", "AMD", "HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"];
var DEF_GRADES = [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }];   // target + OK band (round five)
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
var P = A.P, ST7 = A.ST;
// 2026-12-29: the page draws Model 8 results only — the checks below scan the way the page does (model "8"), with QQQ falling
// (no half lot) unless a check hands its own model / QQQ
var ST = Object.create(ST7);
ST.scan = function (inp) { var o = {}; Object.keys(inp || {}).forEach(function (k) { o[k] = inp[k]; }); if (!("model" in o)) { o.model = "8"; if (!("qqq" in o)) o.qqq = DOWN(); } return ST7.scan(o); };
var NOW = Date.parse(NOW_ISO);
var RES = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: 10000, now: NOW });
var CFG = P.cleanConfig({ capitalThb: 10000, holdings: ["META", "PLTR"] });
function rowOf(html, tk) { var i = html.indexOf('data-ticker="' + tk + '"'); if (i < 0) return ""; var s = html.lastIndexOf("<tr", i); return html.slice(s, html.indexOf("</tr>", i)); }
function tileOf(html, tk) { var i = html.indexOf('data-board="' + tk + '"'); if (i < 0) return ""; return html.slice(html.lastIndexOf("<div", i), html.indexOf("</div>", i)); }
function groupOf(html, g) { var i = html.indexOf('data-group="' + g + '"'); if (i < 0) return ""; var e = html.indexOf('data-group="', i + 12); return html.slice(i, e < 0 ? html.indexOf("</section>", i) : e); }

console.log("== config: stored per browser ==");
t("no stored config → no capital (baht, not entered) · no holdings · Model 7C's grades (A 15 · B 8 · C 5, each with its OK band) with every stock in its own grade · no weights · holdings read from AI Portfolio Manager",
  same(P.loadConfig(), { capitalThb: null, grades: DEF_GRADES, gradeOf: DEF_OF, holdings: [], weights: {}, source: "pm", tickers: ALL, savedAt: 0 }), P.loadConfig());
var B = page({ stored: { capital: "25000", holdings: ["meta", "ZZZZ", "META", "NVDA", 5] } });
t("what the previous version stored (sdtConfig_v1: capital + holdings): the holdings are carried over and cleaned (upper-cased, known tickers only, no duplicates, watchlist order) · its capital was dollars — it is NOT read as baht",
  B.P.loadConfig().capitalThb === null && !("capital" in B.P.loadConfig()) && same(B.P.loadConfig().holdings, ["META", "NVDA"]) && same(B.P.loadConfig().grades, DEF_GRADES) && B.P.loadConfig().source === "pm", B.P.loadConfig());
t("broken JSON / capital <= 0 → defaults (no capital)", same(page({ stored: "{oops" }).P.loadConfig().holdings, []) && page({ stored: "{oops" }).P.loadConfig().capitalThb === null && page({ storedV2: { capitalThb: -5, holdings: "x" } }).P.loadConfig().capitalThb === null && page({ storedV2: "{oops" }).P.loadConfig().capitalThb === null);
t("storage blocked (private window) → defaults, no throw · saving does not throw either", (function () { var X = page({ noStorage: true }); var c = X.P.loadConfig(); X.P.saveConfig(c); return c.capitalThb === null && c.grades.length === 3; })());
var saveMe = B.P.cleanConfig({ capitalThb: 5000, holdings: ["SHOP"], weights: { SHOP: 12 }, source: "manual" });
B.P.saveConfig(saveMe);
var savedNoStamp = (function () { var o = JSON.parse(JSON.stringify(B.saved() || {})); delete o.savedAt; return o; })();
t("saveConfig writes sdtConfig_v2 with the capital in baht, grades, each stock's grade, holdings, weights, the source and when it was saved (round eight) — the old store is left alone",
  B.P.STORE === "sdtConfig_v2" && same(savedNoStamp, { capitalThb: 5000, grades: DEF_GRADES, gradeOf: DEF_OF, holdings: ["SHOP"], weights: { SHOP: 12 }, source: "manual" }) &&
  typeof (B.saved() || {}).savedAt === "number" && B.saved().savedAt > 0 && JSON.parse(B.store.sdtConfig_v1).capital === "25000", B.saved());
t("…and once sdtConfig_v2 exists it is the one that is read", same(B.P.loadConfig(), saveMe), B.P.loadConfig());
t("toggleHolding adds in watchlist order and removes", same(P.toggleHolding(["META"], "SPCX"), ["SPCX", "META"]) && same(P.toggleHolding(["SPCX", "META"], "META"), ["SPCX"]) && same(P.toggleHolding(["META"], "ZZZZ"), ["META"]));
t("parseCapital: a number above 0 · anything else null", P.parseCapital("12500.50") === 12500.5 && P.parseCapital(" 100 ") === 100 && P.parseCapital("") === null && P.parseCapital("0") === null && P.parseCapital("-3") === null && P.parseCapital("abc") === null);
t("parseWeight: blank = not entered (null) · above 0 up to 100 = the weight · anything else refused (undefined)",
  P.parseWeight("") === null && P.parseWeight("  ") === null && P.parseWeight("12.5") === 12.5 && P.parseWeight(" 100 ") === 100 && P.parseWeight(7) === 7 &&
  P.parseWeight("0") === undefined && P.parseWeight("-2") === undefined && P.parseWeight("100.01") === undefined && P.parseWeight("abc") === undefined);

console.log("== config: grades and weights are cleaned on the way in ==");
var C1 = P.cleanConfig({ capitalThb: 10000, holdings: ["PLTR", "META"], weights: { PLTR: "12", META: 0, SHOP: 9, AMZN: "x" },
  grades: [{ name: " S ", cap: "20" }, { name: "A", cap: 15 }, { name: "a", cap: 3 }, { name: "", cap: 5 }, { name: "TOOLONGX", cap: 5 }, { name: "B", cap: 0 }, { name: "C", cap: 150 }, null, { name: 5, cap: 5 }],
  gradeOf: { PLTR: "s", META: "B", NVDA: "S", ZZZZ: "S", SHOP: 7 } });
t("grades: names trimmed · a second \"a\" (same name, other case) dropped · empty / too long / cap 0 / cap above 100 / not an object dropped → S 20 (no band stored, not a Model 7C grade: the band is the target itself) · A 15 (Model 7C's band 10–15)",
  same(C1.grades, [{ name: "S", cap: 20, min: 20, max: 20 }, { name: "A", cap: 15, min: 10, max: 15 }]), C1.grades);
t("each stock's grade: the stored one when that grade exists (PLTR → S, any case · NVDA → S) · else its Model 7C grade when that exists (SHOP → A) · else the last grade (META asked for B, LLY and HOOD had B / C → A)",
  C1.gradeOf.PLTR === "S" && C1.gradeOf.NVDA === "S" && C1.gradeOf.SHOP === "A" && C1.gradeOf.SPCX === "A" && C1.gradeOf.META === "A" && C1.gradeOf.LLY === "A" && C1.gradeOf.HOOD === "A" && Object.keys(C1.gradeOf).length === 19 && !("ZZZZ" in C1.gradeOf), C1.gradeOf);
t("weights: kept only for held stocks and only when they are weights (PLTR 12 · META's 0 and SHOP's — not held — dropped)", same(C1.weights, { PLTR: 12 }), C1.weights);
t("no usable grade at all → Model 7C's three", same(P.cleanConfig({ grades: [{ name: "", cap: 1 }], gradeOf: { PLTR: "X" } }).grades, DEF_GRADES) && P.cleanConfig({ grades: "x" }).gradeOf.PLTR === "A");
t("watchlistOf: the engine's priority list — grade by grade in the user's order, each stock with its grade's target and OK band",
  same(P.watchlistOf(C1).slice(0, 3), [{ ticker: "PLTR", grade: "S", cap: 20, min: 20, max: 20 }, { ticker: "NVDA", grade: "S", cap: 20, min: 20, max: 20 }, { ticker: "SPCX", grade: "A", cap: 15, min: 10, max: 15 }]) && P.watchlistOf(C1).length === 19 &&
  same(P.watchlistOf(P.cleanConfig(null)), ST.WATCHLIST), P.watchlistOf(C1).slice(0, 4));

console.log("== grade edits (each says whether it changed anything) ==");
var G = P.grades, gc = P.cleanConfig(null);
t("setCap: a number above 0 up to 100 · 0, text, above 100 or a grade that is not there are refused", G.setCap(gc, 0, "12.5") === true && gc.grades[0].cap === 12.5 && G.setCap(gc, 0, "0") === false && G.setCap(gc, 0, "abc") === false && G.setCap(gc, 0, "101") === false && G.setCap(gc, 0, "") === false && G.setCap(gc, 9, "5") === false && gc.grades[0].cap === 12.5);
t("rename: the stocks follow the new name", G.rename(gc, 0, " S ") === true && gc.grades[0].name === "S" && gc.gradeOf.PLTR === "S" && gc.gradeOf.SPCX === "S" && gc.gradeOf.AMZN === "B");
t("rename: empty, longer than 6 characters, or another grade's name (any case) is refused · its own name again (or in another case) is fine",
  G.rename(gc, 0, "") === false && G.rename(gc, 0, "   ") === false && G.rename(gc, 0, "SEVENCH") === false && G.rename(gc, 0, "b") === false && gc.grades[0].name === "S" && G.rename(gc, 0, "s") === true && gc.grades[0].name === "s" && gc.gradeOf.PLTR === "s" && G.rename(gc, 0, "SIXCHR") === true);
G.rename(gc, 0, "A");
t("add: a new grade goes last, named with the first free letter, with the target and OK band of the one above it", G.add(gc) === true && same(gc.grades[3], { name: "D", cap: 5, min: 3, max: 6 }) && G.add(gc) === true && gc.grades[4].name === "E");
t("move: one step up or down · the ends are refused", G.move(gc, 4, -1) === true && gc.grades[3].name === "E" && gc.grades[4].name === "D" && G.move(gc, 0, -1) === false && G.move(gc, 4, 1) === false && G.move(gc, 0, 1) === true && gc.grades[0].name === "B" && gc.grades[1].name === "A");
G.move(gc, 1, -1);
t("assign: a stock moves to the grade at that position · a ticker or position that is not there is refused", G.assign(gc, "PLTR", 3) === true && gc.gradeOf.PLTR === "E" && G.assign(gc, "ZZZZ", 0) === false && G.assign(gc, "PLTR", 9) === false);
t("remove: only an empty grade can go (E now holds PLTR · A, B, C hold stocks) · D is empty → removed", G.remove(gc, 3) === false && G.remove(gc, 0) === false && G.remove(gc, 4) === true && same(gc.grades.map(function (g) { return g.name; }), ["A", "B", "C", "E"]));
var one = P.cleanConfig({ grades: [{ name: "X", cap: 10 }] });
t("…and the last remaining grade can never be removed (every stock sits in it anyway)", G.remove(one, 0) === false && one.grades.length === 1 && one.gradeOf.NVDA === "X");
var lone = { capitalThb: 10000, grades: [{ name: "X", cap: 10, min: 10, max: 10 }], gradeOf: {}, holdings: [], weights: {} };
t("…not even when no stock points at it (a config put together by hand): one grade always stays", G.remove(lone, 0) === false && lone.grades.length === 1);
gc.holdings = ["PLTR"]; gc.weights = { PLTR: 9 }; gc.capitalThb = 777;
t("reset: Model 7C's grades (targets and OK bands) and each stock's own grade are back · holdings, weights and capital stay", G.reset(gc) === true && same(gc.grades, DEF_GRADES) && same(gc.gradeOf, DEF_OF) && same(gc.holdings, ["PLTR"]) && gc.weights.PLTR === 9 && gc.capitalThb === 777);

console.log("== config bar ==");
var CFGW = P.cleanConfig({ capitalThb: 10000, holdings: ["META", "PLTR"], weights: { PLTR: 12 } });
var CH = P.configHtml(CFGW, { asOf: RES.asOf, locked: false });
t("the config card holds no capital field any more (it lives with the hand-typed holdings): every input in it belongs to the editor — the grades' fields and the one ticker to add (round six)", CH.indexOf("sdtCapital") < 0 && CH.indexOf("USD") < 0 && count(CH, /<input/g) > 0 && count(CH, /<input/g) === count(CH, /<input class="gc-field sdt-g-/g) + 1 && count(CH, /<input class="gc-field sdt-t-new" id="sdtNewTicker"/g) === 1, [count(CH, /<input/g), count(CH, /<input class="gc-field sdt-g-/g)]);
t("the scan button reads \"Refresh / Scan Signals\" and the EOD date sits beside it (14 ธ.ค. 2569)", /<button[^>]*id="sdtScan"[^>]*>Refresh \/ Scan Signals<\/button>/.test(CH) && /ข้อมูลปิดตลาด \(EOD\)[^<]*<b>14 ธ\.ค\. 2569<\/b>/.test(CH), CH.slice(CH.indexOf("sdtScan") - 80, CH.indexOf("sdtScan") + 260));
t("while scanning the button is disabled and says so", /<button[^>]*id="sdtScan"[^>]*disabled[^>]*>กำลังสแกน…<\/button>/.test(P.configHtml(CFG, { asOf: null, loading: true })));
t("no EOD date yet → a dash, not \"undefined\"", /ข้อมูลปิดตลาด \(EOD\)[^<]*<b>—<\/b>/.test(P.configHtml(CFG, { asOf: null })) && P.configHtml(CFG, { asOf: null }).indexOf("undefined") < 0);

console.log("== the grade editor (folded until opened) ==");
var ED = CH.slice(CH.indexOf("<details"));
t("the editor is a folded section — open only when asked", /<details class="sdt-editor" id="sdtEditor"><summary>จัดหุ้นที่ติดตาม เกรด น้ำหนักเป้า และช่วงโอเค<\/summary>/.test(ED) && /<details class="sdt-editor" id="sdtEditor" open>/.test(P.configHtml(CFG, { editorOpen: true })));
t("one row per grade in priority order: its name, its cap and how many stocks it holds (A 15 · 4 ตัว / B 8 · 9 ตัว / C 5 · 6 ตัว)",
  count(ED, /class="sdt-ed-grade"/g) === 3 && /sdt-g-name" data-g="0"[^>]*value="A"/.test(ED) && /sdt-g-cap" data-g="0"[^>]*value="15"/.test(ED) && /sdt-g-name" data-g="1"[^>]*value="B"/.test(ED) && /sdt-g-cap" data-g="2"[^>]*value="5"/.test(ED) &&
  same((ED.match(/<span class="sdt-ed-n">[^<]*/g) || []).map(text), ["4 ตัว", "9 ตัว", "6 ตัว"]), ED.match(/<span class="sdt-ed-n">[^<]*/g));
t("the top grade cannot move up, the bottom one cannot move down", /sdt-g-up" data-g="0"[^>]* disabled>/.test(ED) && !/sdt-g-up" data-g="1"[^>]* disabled>/.test(ED) && /sdt-g-down" data-g="2"[^>]* disabled>/.test(ED) && !/sdt-g-down" data-g="0"[^>]* disabled>/.test(ED));
t("a grade that still holds stocks cannot be removed (all three here)", count(ED, /sdt-g-del" data-g="\d" disabled/g) === 3);
t("19 stocks, each with a grade picker listing the three grades, its own selected (+ the add-a-ticker grade picker: 3 more options)", count(ED, /<select class="gc-field sdt-s-grade"/g) === 19 && count(ED, /<option /g) === 57 + 3 &&
  /data-tk="PLTR"[^>]*>(?:<option[^>]*>[^<]*<\/option>)*<option class="sdt-gname" data-g="0" value="0" selected>A</.test(ED) && /data-tk="NVDA"[^>]*>(?:<option[^>]*>[^<]*<\/option>)*<option class="sdt-gname" data-g="2" value="2" selected>C</.test(ED), ED.slice(ED.indexOf("sdt-ed-stocks"), ED.indexOf("sdt-ed-stocks") + 400));
t("add and reset buttons are there", /class="gc-btn sdt-g-add">\+ เพิ่มเกรด</.test(ED) && /sdt-g-reset">คืนค่าเริ่มต้นของ Model 8/.test(ED));
// Z sits in the middle and nobody is in it (stocks whose own grade is gone fall to the LAST grade, here A)
var CUSTOM = P.cleanConfig({ source: "manual", holdings: ["PLTR"], grades: [{ name: "<S>&\"", cap: 20 }, { name: "Z", cap: 3 }, { name: "A", cap: 15 }], gradeOf: { PLTR: "<S>&\"" } });
var CUH = P.configHtml(CUSTOM, { editorOpen: true });
t("a grade name is text, never markup: <S>&\" is escaped wherever it shows", CUH.indexOf("<S>") < 0 && CUH.indexOf('value="&lt;S&gt;&amp;&quot;"') > 0 && CUH.indexOf(">&lt;S&gt;&amp;&quot;<") > 0);
t("an empty grade says so (in the holdings card, where its stocks would stand — the name there is escaped too) and can be removed (Z holds nobody) · the others cannot", /ยังไม่มีหุ้นในเกรดนี้/.test(P.holdingsHtml(CUSTOM, {})) && P.holdingsHtml(CUSTOM, {}).indexOf("<S>") < 0 && P.holdingsHtml(CUSTOM, {}).indexOf(">&lt;S&gt;&amp;&quot;<") > 0 && /sdt-g-del" data-g="1" aria-label="ลบเกรดนี้">/.test(CUH) && /sdt-g-del" data-g="0" disabled/.test(CUH) && /sdt-g-del" data-g="2" disabled/.test(CUH) &&
  same((CUH.match(/<span class="sdt-ed-n">[^<]*/g) || []).map(text), ["1 ตัว", "0 ตัว", "18 ตัว"]), CUH.match(/<span class="sdt-ed-n">[^<]*/g));

console.log("== summary cards ==");
var RH = P.resultsHtml(RES, { filter: "ALL", locked: false });
t("fixture: META SELL · PLTR HOLD 15% · SHOP BUY 15% · NVDA BUY 5% → invested 35% · cash 65%", RES.totals.investedPct === 35 && RES.totals.cashPct === 65 && RES.totals.counts.SELL === 1 && RES.totals.counts.BUY === 2 && RES.totals.counts.HOLD === 1 && RES.totals.counts.WAIT === 0 && RES.totals.counts.WATCH === 15, RES.totals);
t("Total Invested in Stocks (round six): the big number is NOW — META 15 + PLTR 15 as held (no weight entered: each at its target) = 30.0% · ฿3,000 — and a second line once today's signals are acted on: 35.0% · ฿3,500",
  card(RH, "invested").pct === "30.0%" && card(RH, "invested").amt === "฿3,000" && card(RH, "invested").src === "ตอนนี้ · ตามที่ถือใน Current Holdings" && card(RH, "invested").after === "35.0%" && card(RH, "invested").afterAmt === "฿3,500", card(RH, "invested"));
t("Cash / SGOV Reserve: now 70.0% · ฿7,000 · after today's signals 65.0% · ฿6,500", card(RH, "cash").pct === "70.0%" && card(RH, "cash").amt === "฿7,000" && card(RH, "cash").after === "65.0%" && card(RH, "cash").afterAmt === "฿6,500", card(RH, "cash"));
t("action counts, in this order: BUY 2 · HALF 0 · SELL 1 · HALFSELL 0 · REDUCE 0 · HOLD 1", /data-count="BUY">2</.test(RH) && /data-count="SELL">1</.test(RH) && /data-count="REDUCE">0</.test(RH) && /data-count="HOLD">1</.test(RH) &&
  same((RH.match(/data-count="[A-Z]+"/g) || []), ['data-count="BUY"', 'data-count="HALF"', 'data-count="SELL"', 'data-count="HALFSELL"', 'data-count="REDUCE"', 'data-count="HOLD"']), RH.match(/data-count="[A-Z]+"/g));

console.log("== board: where every stock stands ==");
var full = ST.scan({ series: world(function () { return up(1); }), holdings: [], capital: 10000, now: NOW });
var FH = P.resultsHtml(full, { filter: "ALL" });
t("three groups with their counts: ถืออยู่ 2 · เข้าเงื่อนไข 2 · ยังไม่เข้าเงื่อนไข 15 — every stock is in exactly one",
  /ถืออยู่ <b>2<\/b>/.test(groupOf(RH, "held")) && /เข้าเงื่อนไข <b>2<\/b>/.test(groupOf(RH, "in")) && /ยังไม่เข้าเงื่อนไข <b>15<\/b>/.test(groupOf(RH, "out")) && count(RH, /data-board="/g) === 19 &&
  count(groupOf(RH, "held"), /data-board="/g) === 2 && count(groupOf(RH, "in"), /data-board="/g) === 2 && count(groupOf(RH, "out"), /data-board="/g) === 15, [count(groupOf(RH, "held"), /data-board="/g), count(groupOf(RH, "in"), /data-board="/g), count(groupOf(RH, "out"), /data-board="/g)]);
t("ถืออยู่: PLTR says HOLD and its weight (15%) · META says SELL and why (Close ≤ SMA 225) — both carry their grade",
  /sdt-t-hold/.test(tileOf(RH, "PLTR")) && text(tileOf(RH, "PLTR")).indexOf("HOLD · 15%") >= 0 && /sdt-t-sell/.test(tileOf(RH, "META")) && text(tileOf(RH, "META")).indexOf("SELL · Close ≤ SMA 225") >= 0 && /class="sdt-tile-g">A</.test(tileOf(RH, "PLTR")) &&
  groupOf(RH, "held").indexOf('data-board="PLTR"') > 0 && groupOf(RH, "held").indexOf('data-board="META"') > 0, [tileOf(RH, "PLTR"), tileOf(RH, "META")]);
t("เข้าเงื่อนไข: SHOP BUY · 15% · NVDA BUY · 5%", text(tileOf(RH, "SHOP")).indexOf("BUY · 15%") >= 0 && text(tileOf(RH, "NVDA")).indexOf("BUY · 5%") >= 0 && groupOf(RH, "in").indexOf('data-board="SHOP"') > 0);
var amzn = tileOf(RH, "AMZN"), spcx = tileOf(RH, "SPCX");
t("ยังไม่เข้าเงื่อนไข: AMZN shows the three conditions one by one — all three not met (✗)", /sdt-ck-n">EMA ✗</.test(amzn) && /sdt-ck-n">SMA 225 ✗</.test(amzn) && /sdt-ck-n">ROC ✗</.test(amzn) && groupOf(RH, "out").indexOf('data-board="AMZN"') > 0, amzn);
t("…SPCX (128 bars): EMA ✓ · ROC ✓ · SMA 225 — (cannot be computed, not \"failed\") and how much history it has", /sdt-ck-y">EMA ✓</.test(spcx) && /sdt-ck-u">SMA 225 —</.test(spcx) && /sdt-ck-y">ROC ✓</.test(spcx) && text(spcx).indexOf("ประวัติ 128 จาก 225 วัน") >= 0, spcx);
t("…CBRS (no price loaded): says so, no ticks invented", text(tileOf(RH, "CBRS")).indexOf("ไม่มีข้อมูลราคา") >= 0 && tileOf(RH, "CBRS").indexOf("sdt-ck") < 0, tileOf(RH, "CBRS"));
t("…and a legend says what ✓ ✗ — and the three names mean", /✓ ผ่าน · ✗ ไม่ผ่าน · — ยังคำนวณไม่ได้/.test(groupOf(RH, "out")) && /EMA = EMA 12 &gt; EMA 26 · SMA 225 = Close &gt; SMA 225 · ROC = ROC 63 วัน &gt; 0/.test(groupOf(RH, "out")));
t("a stock that passes but finds no cash sits under เข้าเงื่อนไข as รอเงิน (not under ยังไม่เข้าเงื่อนไข)", text(tileOf(FH, "HOOD")).indexOf("รอเงิน") >= 0 && /sdt-t-wait/.test(tileOf(FH, "HOOD")) && groupOf(FH, "in").indexOf('data-board="HOOD"') > 0 && /ยังไม่เข้าเงื่อนไข <b>0<\/b>/.test(groupOf(FH, "out")));
t("nothing held → the group says so instead of standing empty", /ถืออยู่ <b>0<\/b>/.test(groupOf(FH, "held")) && /ยังไม่ได้เลือกหุ้นที่ถือ/.test(groupOf(FH, "held")));
t("the board does not follow the table's filter (still all 19 with the BUY filter on)", count(P.resultsHtml(RES, { filter: "BUY" }), /data-board="/g) === 19);

console.log("== signals table ==");
var head = RH.slice(RH.indexOf("<thead"), RH.indexOf("</thead>"));
// the user (2026-12-17): "Est. Shares เอาออกได้เลย" — the column is gone; the amount to trade (with its shares) stays in the
// signal cards and under the REDUCE 50% / เติมกลับ tickers
var COLS = ["Action", "Ticker", "Grade", "Close ($)", "EMA 12 vs 26", "vs SMA 225 (%)", "ROC 3M (%)", "Target Weight (%)", "Target Allocation (฿)"];
t("columns in the spec's order — no Est. Shares column any more", same((head.match(/<th(?: [^>]*)?>([^<]*)</g) || []).map(function (s) { return s.replace(/<th(?: [^>]*)?>/, "").replace(/<$/, ""); }), COLS) && RH.indexOf("Est. Shares") < 0, head);
t("…every row has as many cells as there are columns (9) — stock rows, the outside row and the Cash / SGOV row",
  (RH.match(/<tr class="sdt-row[^"]*"[^>]*>[\s\S]*?<\/tr>/g) || []).every(function (tr) { return count(tr, /<td[ >]/g) === COLS.length; }) &&
  (function () { var o = P.resultsHtml(ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: 1000000, fx: 34, outside: 10, now: NOW }), { filter: "ALL", pm: true, fx: { thb: 34, date: "2026-12-15" } }); var tr = /<tr class="sdt-row sdt-outside">[\s\S]*?<\/tr>/.exec(o); return !!tr && count(tr[0], /<td[ >]/g) === COLS.length; })());
t("19 stock rows + the Cash / SGOV row", count(RH, /<tr class="sdt-row /g) === 20 && /<tr class="sdt-row sdt-cash"/.test(RH));
t("SELL row is red, BUY green, HOLD blue — class and badge · a stock that fails a condition is plain and says ไม่ครบเงื่อนไข", /class="sdt-row sdt-sell"/.test(rowOf(RH, "META")) && /sdt-badge sdt-b-sell">SELL</.test(rowOf(RH, "META")) && /class="sdt-row sdt-buy"/.test(rowOf(RH, "SHOP")) && /sdt-b-buy">BUY</.test(rowOf(RH, "SHOP")) &&
  /class="sdt-row sdt-hold"/.test(rowOf(RH, "PLTR")) && /sdt-b-hold">HOLD</.test(rowOf(RH, "PLTR")) && /class="sdt-row sdt-watch"/.test(rowOf(RH, "AMZN")) && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(RH, "AMZN")));
t("rows are grouped SELL → BUY → HOLD → the rest", RH.indexOf('data-ticker="META"') < RH.indexOf('data-ticker="SHOP"') && RH.indexOf('data-ticker="NVDA"') < RH.indexOf('data-ticker="PLTR"') && RH.indexOf('data-ticker="PLTR"') < RH.indexOf('data-ticker="AMZN"'));
var shop = rowOf(RH, "SHOP");
t("BUY row SHOP: grade A · close $676.00 · EMA 12 above 26 · vs SMA 225 +49.56% · ROC 3M +22.91% · 15% · ฿1,500 — the row ends there (no share count)",
  />A</.test(shop) && shop.indexOf("$676.00") >= 0 && /12 &gt; 26/.test(shop) && shop.indexOf("+49.56%") >= 0 && shop.indexOf("+22.91%") >= 0 && />15%</.test(shop) && /<td class="gc-cell-num">฿1,500<\/td>$/.test(shop) && !/>2\.22</.test(shop), shop);
var meta = rowOf(RH, "META");
t("SELL row META: says why (Close ≤ SMA 225) and that all of it goes · target 0% · ฿0 · 0 shares", meta.indexOf("Close ≤ SMA 225 — ขายออกทั้งหมด") >= 0 && />0%</.test(meta) && meta.indexOf(">฿0<") >= 0, meta);
t("…META's EMA 12 is below EMA 26 and its ROC 3M below 0 too — neither is what sells it, so neither is listed as a reason (the EMA column still shows 12 ≤ 26)",
  RES.rows.filter(function (r) { return r.ticker === "META"; })[0].roc63 < 0 && RES.rows.filter(function (r) { return r.ticker === "META"; })[0].emaBull === false && /12 ≤ 26/.test(meta) && meta.indexOf("EMA 12 ≤ EMA 26") < 0 && meta.indexOf("ROC 3M ≤ 0") < 0 && text(tileOf(RH, "META")).indexOf("ROC") < 0 && text(tileOf(RH, "META")).indexOf("EMA") < 0, meta);
t("ไม่ครบเงื่อนไข row AMZN: says which rules fail · no target figures (—)", rowOf(RH, "AMZN").indexOf("EMA 12 ≤ EMA 26") >= 0 && rowOf(RH, "AMZN").indexOf("Close ≤ SMA 225") >= 0 && rowOf(RH, "AMZN").indexOf("ROC 3M ≤ 0") >= 0 && count(rowOf(RH, "AMZN"), />—</g) === 2, rowOf(RH, "AMZN"));
t("SPCX (128 bars): ไม่ครบเงื่อนไข · says the history is too short for SMA 225", /ประวัติ 128 วันทำการ[^<]*SMA 225/.test(rowOf(RH, "SPCX")) && /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(RH, "SPCX")), rowOf(RH, "SPCX"));
t("CBRS (no data): the badge says ไม่มีข้อมูล — not \"conditions not met\" · every figure is —", /sdt-b-watch">ไม่มีข้อมูล</.test(rowOf(RH, "CBRS")) && rowOf(RH, "CBRS").indexOf("ไม่มีข้อมูลราคา") >= 0 && count(rowOf(RH, "CBRS"), />—</g) === 6, rowOf(RH, "CBRS"));
t("NVDA (last close 10 ธ.ค.): the row shows its own date", /ราคาล่าสุด 10 ธ\.ค\./.test(rowOf(RH, "NVDA")), rowOf(RH, "NVDA"));
t("Cash / SGOV row: 65% · ฿6,500", /65%[\s\S]*฿6,500/.test(RH.slice(RH.indexOf('<tr class="sdt-row sdt-cash"'))));
t("a stock that passes but finds no cash: badge รอเงิน, its own row class, the reason, no target figures", /class="sdt-row sdt-wait"/.test(rowOf(FH, "HOOD")) && /sdt-b-wait">รอเงิน</.test(rowOf(FH, "HOOD")) && /ผ่านเงื่อนไข[^<]*เงินจัดสรรครบแล้ว/.test(rowOf(FH, "HOOD")) && count(rowOf(FH, "HOOD"), />—</g) === 2, rowOf(FH, "HOOD"));

console.log("== the weight really held ==");
t("no weight entered: the HOLD row counts the grade's target and says so (PLTR 15%) — nothing is said about the OK band, the real weight is not known",
  />15%</.test(rowOf(RH, "PLTR")) && rowOf(RH, "PLTR").indexOf("ไม่ได้กรอกน้ำหนักที่ถือ — นับตามน้ำหนักเป้า 15%") >= 0 && rowOf(RH, "PLTR").indexOf("ช่วงโอเค") < 0 && rowOf(RH, "PLTR").indexOf("sdt-above") < 0, rowOf(RH, "PLTR"));
var RW = ST.scan({ series: world(holdSeries), holdings: ["META", "PLTR"], weights: { PLTR: 12, META: 30 }, capital: 10000, now: NOW });
var RWH = P.resultsHtml(RW, { filter: "ALL" });
t("PLTR really held at 12% (a HOLD that is not topped up): the row shows 12% · ฿1,200 · no \"target assumed\" note · cash is 68% (100 − 12 − 15 − 5)", />12%</.test(rowOf(RWH, "PLTR")) && rowOf(RWH, "PLTR").indexOf("฿1,200") >= 0 && rowOf(RWH, "PLTR").indexOf("นับตามน้ำหนักเป้า") < 0 && afterCash(RWH) === "68%" && text(tileOf(RWH, "PLTR")).indexOf("HOLD · 12%") >= 0, rowOf(RWH, "PLTR"));
t("META held at 30% and failing: SELL · target 0% · the row says what is held (ถืออยู่ 30%)", /sdt-b-sell">SELL</.test(rowOf(RWH, "META")) && rowOf(RWH, "META").indexOf("ถืออยู่ 30%") >= 0 && />0%</.test(rowOf(RWH, "META")), rowOf(RWH, "META"));
var RO = ST.scan({ series: world(demoSeries), holdings: ["PLTR"], weights: { PLTR: 22 }, capital: 10000, now: NOW });
t("held above the OK band (22% against 10–15%): shown as held at 22%, with a note that it is above the band and that this is no sell signal — never trimmed",
  />22%</.test(rowOf(P.resultsHtml(RO, { filter: "ALL" }), "PLTR")) && rowOf(P.resultsHtml(RO, { filter: "ALL" }), "PLTR").indexOf("<span>ถืออยู่ 22% เกินช่วงโอเค 10–15% — ไม่มีสัญญาณขาย</span>") >= 0 && /sdt-badge sdt-b-hold">HOLD</.test(rowOf(P.resultsHtml(RO, { filter: "ALL" }), "PLTR")) && rowIn(RO, "PLTR").weight === 22, rowOf(P.resultsHtml(RO, { filter: "ALL" }), "PLTR"));
var RX = P.resultsHtml(ST.scan({ series: world(demoSeries), holdings: ["PLTR"], weights: { PLTR: 15 }, capital: 10000, now: NOW }), { filter: "ALL" });
t("held at exactly the target (15%, the top of the band 10–15%): inside the band — said so, and nothing else (not \"above\", not \"target assumed\", not \"below\")",
  />15%</.test(rowOf(RX, "PLTR")) && rowOf(RX, "PLTR").indexOf("<span>ถืออยู่ 15% อยู่ในช่วงโอเค 10–15%</span>") >= 0 && rowOf(RX, "PLTR").indexOf("เกินช่วงโอเค") < 0 && rowOf(RX, "PLTR").indexOf("นับตามน้ำหนักเป้า") < 0 && rowOf(RX, "PLTR").indexOf("ต่ำกว่าช่วงโอเค") < 0 && rowOf(RX, "PLTR").indexOf("sdt-above") < 0 && count(rowOf(RX, "PLTR"), /<span>/g) === 1, rowOf(RX, "PLTR"));
var OV = ST.scan({ series: world(function () { return up(1); }), holdings: ["PLTR", "META"], weights: { PLTR: 70, META: 50 }, capital: 10000, now: NOW });
var OVH = P.resultsHtml(OV, { filter: "ALL" });
t("holdings adding up to 120%: a warning names the total and the 20% over · cash shows 0%", /class="sdt-warn sdt-over">[^<]*120%[^<]*เกิน 100% อยู่ 20%/.test(OVH) && card(OVH, "cash").pct === "0.0%" && afterCash(OVH) === "0%", OVH.slice(OVH.indexOf("sdt-over") - 30, OVH.indexOf("sdt-over") + 260));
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
t("…and the \"how it was judged\" line is for held stocks only: a stock that is not held has none — not the one that did not load (CBRS), not the one without SMA 225 (SPCX, which keeps its own \"ประวัติ 128 จาก 225 วัน\")",
  NH.indexOf("sdt-tile-why") < 0 && text(tileOf(NH, "CBRS")).indexOf("ยังตัดสินไม่ได้") < 0 && text(tileOf(NH, "SPCX")).indexOf("ประวัติ 128 จาก 225 วัน") >= 0 && text(tileOf(NH, "SPCX")).indexOf("สัญญาณไม่ครบ") < 0 && NH.indexOf("sdt-unjudged") < 0 && NH.indexOf("sdt-t-unjudged") < 0 && rowOf(NH, "SPCX").indexOf("ระบบยังไม่ตัดสิน") < 0 && rowOf(NH, "CBRS").indexOf("ระบบยังไม่ตัดสิน") < 0, [tileOf(NH, "CBRS"), tileOf(NH, "SPCX")]);

console.log("== Scale Out 50%: EMA 12 ≤ EMA 26 above SMA 200 → REDUCE 50% (down to half the grade's target weight) ==");
function rowIn(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
var RR = ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], capital: 10000, now: NOW });
var RRH = P.resultsHtml(RR, { filter: "ALL" }), red = rowOf(RRH, "META");
t("fixture: META REDUCE to 7.5% · PLTR HOLD 15% · SHOP BUY 15% · NVDA BUY 5% → invested 42.5% · cash 57.5%", RR.totals.investedPct === 42.5 && RR.totals.cashPct === 57.5 && RR.totals.counts.REDUCE === 1 && RR.totals.counts.SELL === 0 && RR.totals.counts.BUY === 2 && RR.totals.counts.HOLD === 1, RR.totals);
t("the cards follow: now 30% held (META 15 + PLTR 15) → after today's signals 42.5% · ฿4,250 invested · 57.5% · ฿5,750 cash · REDUCE 1 · SELL 0", card(RRH, "invested").pct === "30.0%" && card(RRH, "invested").after === "42.5%" && card(RRH, "invested").afterAmt === "฿4,250" && card(RRH, "cash").after === "57.5%" && card(RRH, "cash").afterAmt === "฿5,750" && /data-count="REDUCE">1</.test(RRH) && /data-count="SELL">0</.test(RRH));
t("REDUCE row META (no weight entered): its own row class and badge (REDUCE 50%) · why (EMA 12 ≤ EMA 26) · the target — down to 7.5%, half the grade's target weight — with no \"from\": the 15% it is counted at is only assumed",
  /class="sdt-row sdt-reduce"/.test(red) && /sdt-badge sdt-b-reduce">REDUCE 50%</.test(red) && red.indexOf("EMA 12 ≤ EMA 26") >= 0 && red.indexOf("<span>ลดให้เหลือ 7.5% (ครึ่งหนึ่งของน้ำหนักเป้า 15%)</span>") >= 0 && red.indexOf("ลดจาก") < 0, red);
t("…the target figures are what stays held: 7.5% · ฿750 at $298.00 (no share-count column)", />7\.5%</.test(red) && /<td class="gc-cell-num">฿750<\/td>$/.test(red) && !/>2\.52</.test(red) && red.indexOf("$298.00") >= 0, red);
t("…no weight was entered, so the row says the target was assumed — and asks for the new weight once the half is sold", red.indexOf("ไม่ได้กรอกน้ำหนักที่ถือ — นับตามน้ำหนักเป้า 15%") >= 0 && red.indexOf("ลดแล้วกรอกน้ำหนักใหม่ที่ Current Holdings") >= 0, red);
// the target columns are the whole position after acting — on a REDUCE the row must also say how much to SELL
// …but with the weight only assumed, that amount is what it WOULD be at the full target — said as such, never as a plain order
// (these scans pass no rate: the engine then counts the capital in the price's own unit — 750 ÷ 298 = 2.52)
t("…and how much to sell is given as what it would be at the full target weight, not as an order: ถ้าถือเต็มน้ำหนักเป้า: ขายออก 7.5% ≈ ฿750 · 2.52 หุ้น (750 ÷ 298)",
  red.indexOf("<span>ถ้าถือเต็มน้ำหนักเป้า: ขายออก 7.5% ≈ ฿750 · 2.52 หุ้น</span>") >= 0 && red.indexOf("<span>ขายออก") < 0, red);
var redLocked = rowOf(P.resultsHtml(RR, { filter: "ALL", locked: true }), "META");
t("…locked: the amount to sell hides its money and shares like the columns do (ขายออก 7.5% ≈ ฿XXX · XXX หุ้น) — no ฿750, no 2.52 anywhere in the row", redLocked.indexOf("ขายออก 7.5% ≈ ฿XXX · XXX หุ้น") >= 0 && redLocked.indexOf("฿750") < 0 && redLocked.indexOf("2.52 หุ้น") < 0 && !/>2\.52</.test(redLocked), redLocked);
var redNoCap = rowOf(P.resultsHtml(ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], capital: null, now: NOW }), { filter: "ALL" }), "META");
t("…no capital entered: the amount to sell is the weight alone (ขายออก 7.5%), nothing after it", /<span>ถ้าถือเต็มน้ำหนักเป้า: ขายออก 7\.5%<\/span>/.test(redNoCap), redNoCap);
t("the table explains its target columns once: the whole position after acting — a REDUCE 50% / เติมกลับ row names the amount to trade under the ticker",
  /<p class="sdt-legend sdt-tnote">Target Weight · Target Allocation = ขนาดของทั้งสถานะหลังทำตามสัญญาณ[^<]*REDUCE 50%[^<]*เติมกลับ[^<]*ใต้ชื่อหุ้น<\/p>/.test(RRH), RRH.slice(RRH.indexOf("</table>"), RRH.indexOf("</table>") + 400));
t("…ROC 3M below 0 is not a reason here either · \"Close ≤ SMA 225\" is not claimed (META is above it)", rowIn(RR, "META").roc63 < 0 && rowIn(RR, "META").vsSmaPct > 0 && red.indexOf("ROC 3M ≤ 0") < 0 && red.indexOf("Close ≤ SMA 225") < 0, red);
t("…its five notes are five spans with no loose separator between them (a long note wraps, and a \"·\" left alone on a line reads as a mistake) — the dot is drawn by the stylesheet at the start of each later note",
  count(red.slice(red.indexOf("sdt-note"), red.indexOf("</small>")), /<span/g) === 5 &&red.indexOf("</span> · <span") < 0 && red.indexOf("</span> <span") > 0, red.slice(red.indexOf("sdt-note"), red.indexOf("</small>")));
t("rows are grouped SELL → REDUCE → BUY → HOLD: META (REDUCE) stands before SHOP (BUY), PLTR (HOLD) after NVDA (BUY)", RRH.indexOf('data-ticker="META"') < RRH.indexOf('data-ticker="SHOP"') && RRH.indexOf('data-ticker="NVDA"') < RRH.indexOf('data-ticker="PLTR"'));
t("board: META sits under ถืออยู่ in its own colour, with its target (REDUCE 50% · เหลือ 7.5%) — no \"15% →\": that 15% was never entered", /sdt-t-reduce/.test(tileOf(RRH, "META")) && text(tileOf(RRH, "META")).indexOf("REDUCE 50% · เหลือ 7.5%") >= 0 && text(tileOf(RRH, "META")).indexOf("15% →") < 0 && groupOf(RRH, "held").indexOf('data-board="META"') > 0 && /ถืออยู่ <b>2<\/b>/.test(groupOf(RRH, "held")), tileOf(RRH, "META"));
t("filter: a REDUCE 50% button with its count, between SELL and BUY · pressed → only META's row", /data-filter="REDUCE" aria-pressed="false">REDUCE 50% <b>1<\/b>/.test(RRH) && RRH.indexOf('data-filter="SELL"') < RRH.indexOf('data-filter="REDUCE"') && RRH.indexOf('data-filter="REDUCE"') < RRH.indexOf('data-filter="BUY"') &&
  count(P.resultsHtml(RR, { filter: "REDUCE" }), /<tr class="sdt-row /g) === 1 && rowOf(P.resultsHtml(RR, { filter: "REDUCE" }), "META") !== "" && /data-filter="REDUCE" aria-pressed="true"/.test(P.resultsHtml(RR, { filter: "REDUCE" })));
t("…and with no REDUCE in the scan the empty table says so in the button's own words", /ไม่มีรายการ REDUCE 50%/.test(P.resultsHtml(RES, { filter: "REDUCE" })));
function scaled(w) { var res = ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], weights: { META: w }, capital: 10000, now: NOW }), h = P.resultsHtml(res, { filter: "ALL" }); return { res: res, row: rowOf(h, "META"), tile: tileOf(h, "META") }; }
var R30 = scaled(30), R75 = scaled(7.5), R3 = scaled(3);
t("META really held at 30%: reduce from 30% to 7.5% — half the TARGET, not half of what is held · no \"target assumed\" note", R30.row.indexOf("ลดจาก 30% เหลือ 7.5%") >= 0 && R30.row.indexOf("นับตามน้ำหนักเป้า") < 0 && />7\.5%</.test(R30.row) && text(R30.tile).indexOf("REDUCE 50% · 30% → 7.5%") >= 0, R30.row);
t("…the weight being known, the amount to sell is a plain figure (ขายออก 22.5% ≈ ฿2,250 · 7.55 หุ้น) — nothing conditional about it", R30.row.indexOf("<span>ขายออก 22.5% ≈ ฿2,250 · 7.55 หุ้น</span>") >= 0 && R30.row.indexOf("ถ้าถือเต็มน้ำหนักเป้า") < 0, R30.row);
t("META held at 7.5% (already half the target): the signal is still REDUCE 50%, but there is nothing more to sell — the row says so, is marked done, and no longer asks to reduce",
  /class="sdt-row sdt-reduce sdt-done"/.test(R75.row) && /sdt-b-reduce">REDUCE 50%</.test(R75.row) && R75.row.indexOf("ถืออยู่ 7.5% — ไม่เกินครึ่งหนึ่งของน้ำหนักเป้า 15% แล้ว ไม่ต้องลดเพิ่ม") >= 0 && R75.row.indexOf("ลดจาก") < 0 && R75.row.indexOf("ลดแล้วกรอก") < 0 && />7\.5%</.test(R75.row), R75.row);
t("…its tile too (REDUCE 50% · ถือ 7.5% · ไม่ต้องลดเพิ่ม), marked done · a REDUCE that still has to be done carries no such mark", /sdt-t-reduce sdt-t-done/.test(R75.tile) && text(R75.tile).indexOf("REDUCE 50% · ถือ 7.5% · ไม่ต้องลดเพิ่ม") >= 0 && red.indexOf("sdt-done") < 0 && tileOf(RRH, "META").indexOf("sdt-t-done") < 0, R75.tile);
t("…with nothing to sell there is no amount to sell (7.5% and 3% alike) · a REDUCE from 30% sells 22.5% ≈ ฿2,250", R75.row.indexOf("ขายออก") < 0 && R3.row.indexOf("ขายออก") < 0 && R30.row.indexOf("ขายออก 22.5% ≈ ฿2,250 · 7.55 หุ้น") >= 0, R30.row);
t("META held at 3% (below half the target): keeps its 3% — a REDUCE never raises a weight · cash 62%", />3%</.test(R3.row) && R3.row.indexOf("ถืออยู่ 3% — ไม่เกินครึ่งหนึ่งของน้ำหนักเป้า 15% แล้ว ไม่ต้องลดเพิ่ม") >= 0 && R3.res.totals.cashPct === 62, R3.row);

console.log("== Scale Out 50%: a HOLD below its grade's OK band is topped back up to the target (เติมกลับ) ==");
var RT = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], weights: { PLTR: 7.5 }, capital: 10000, now: NOW });
var RTH = P.resultsHtml(RT, { filter: "ALL" }), top = rowOf(RTH, "PLTR");
t("PLTR held at 7.5% and meeting all three conditions: still HOLD — the badge adds เติมกลับ · target 15% · ฿1,500", /class="sdt-row sdt-hold sdt-topup"/.test(top) && /sdt-badge sdt-b-hold sdt-b-topup">HOLD · เติมกลับ</.test(top) && />15%</.test(top) && top.indexOf("฿1,500") >= 0, top);
t("…the row says from what to what and why (below the OK band 10–15%), and asks for the new weight afterwards · no \"target assumed\" note", top.indexOf("<span>เติมกลับจาก 7.5% เป็น 15% (ต่ำกว่าช่วงโอเค 10–15%)</span>") >= 0 && top.indexOf("เติมแล้วกรอกน้ำหนักใหม่ที่ Current Holdings") >= 0 && top.indexOf("นับตามน้ำหนักเป้า") < 0, top);
// target 15% = ฿1,500 is the whole position: what to BUY is the 7.5% that is missing
var topSh = (Math.round(750 / rowIn(RT, "PLTR").close * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
t("…and how much to buy: ซื้อเพิ่ม 7.5% ≈ ฿750 · " + topSh + " หุ้น — half of the Target Allocation, not all of it", top.indexOf("ซื้อเพิ่ม 7.5% ≈ ฿750 · " + topSh + " หุ้น") >= 0 && rowIn(RT, "PLTR").allocation === 1500, top);
t("…locked: ซื้อเพิ่ม 7.5% ≈ ฿XXX · XXX หุ้น", rowOf(P.resultsHtml(RT, { filter: "ALL", locked: true }), "PLTR").indexOf("ซื้อเพิ่ม 7.5% ≈ ฿XXX · XXX หุ้น") >= 0 && rowOf(P.resultsHtml(RT, { filter: "ALL", locked: true }), "PLTR").indexOf("฿750") < 0, rowOf(P.resultsHtml(RT, { filter: "ALL", locked: true }), "PLTR"));
t("a BUY row has no such note (its target columns are the order) · neither has a plain HOLD or a SELL", rowOf(RTH, "SHOP").indexOf("ซื้อเพิ่ม") < 0 && /sdt-b-buy">BUY</.test(rowOf(RTH, "SHOP")) && rowOf(RH, "PLTR").indexOf("ซื้อเพิ่ม") < 0 && rowOf(RH, "META").indexOf("ขายออก 1") < 0 && /sdt-b-sell">SELL</.test(rowOf(RH, "META")), [rowOf(RTH, "SHOP"), rowOf(RH, "META")]);
t("…it is counted as HOLD, not as BUY (BUY 2 · HOLD 1) · invested 35% · cash 65%", /data-count="BUY">2</.test(RTH) && /data-count="HOLD">1</.test(RTH) && RT.totals.investedPct === 35 && afterCash(RTH) === "65%", RT.totals);
t("…its tile shows the move (HOLD · เติมกลับ 7.5% → 15%) and is marked as a top-up", /sdt-t-hold sdt-t-topup/.test(tileOf(RTH, "PLTR")) && text(tileOf(RTH, "PLTR")).indexOf("HOLD · เติมกลับ 7.5% → 15%") >= 0 && groupOf(RTH, "held").indexOf('data-board="PLTR"') > 0, tileOf(RTH, "PLTR"));
t("a HOLD that is not topped up keeps the plain badge and tile (the demo's PLTR, no weight entered)", /sdt-badge sdt-b-hold">HOLD</.test(rowOf(RH, "PLTR")) && rowOf(RH, "PLTR").indexOf("sdt-topup") < 0 && tileOf(RH, "PLTR").indexOf("sdt-t-topup") < 0 && rowOf(RH, "PLTR").indexOf("เติมกลับ") < 0);
// only PLTR and META are healthy · META's weight decides how much cash PLTR's top-up finds
function tops(wm, fn) {
  var res = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? (fn ? fn() : up(1)) : tk === "META" ? up(1) : DOWN(); }), holdings: ["PLTR", "META"], weights: { PLTR: 7.5, META: wm }, capital: 10000, now: NOW }), h = P.resultsHtml(res, { filter: "ALL" });
  return { res: res, html: h, row: rowOf(h, "PLTR"), tile: tileOf(h, "PLTR") };
}
var TP = tops(90), TN = tops(92.5), TR = tops(50, BULL_ROC_NEG), TS = tops(50, SHORT_UP);
t("only 2.5% cash left: the amount to buy is that 2.5% ≈ ฿250", TP.row.indexOf("ซื้อเพิ่ม 2.5% ≈ ฿250 · ") >= 0, TP.row);
t("only 2.5% cash left: topped up from 7.5% to 10% — the row says the cash ran short of the target", TP.row.indexOf("เติมกลับจาก 7.5% เป็น 10%") >= 0 && TP.row.indexOf("ได้น้ำหนักเท่าที่เงินเหลือ (เป้า 15%)") >= 0 && />10%</.test(TP.row) && /sdt-b-topup/.test(TP.row), TP.row);
t("no cash left: plain HOLD at 7.5% — the row says it is below the OK band and passes for a top-up but the cash is used up · the tile says it waits for cash",
  /sdt-badge sdt-b-hold">HOLD</.test(TN.row) && TN.row.indexOf("sdt-topup") < 0 && />7\.5%</.test(TN.row) && TN.row.indexOf("<span>ถืออยู่ 7.5% ต่ำกว่าช่วงโอเค 10–15% · ผ่านเงื่อนไขเติมกลับ แต่เงินจัดสรรครบแล้ว</span>") >= 0 && text(TN.tile).indexOf("HOLD · 7.5% · รอเงินเติมกลับ") >= 0, [TN.row, TN.tile]);
t("ROC 3M below 0 (EMA and SMA 200 fine): HOLD stays 7.5% and the row names the missing condition · the tile says where the weight stands (below the band)", /sdt-badge sdt-b-hold">HOLD</.test(TR.row) && />7\.5%</.test(TR.row) && TR.row.indexOf("<span>ถืออยู่ 7.5% ต่ำกว่าช่วงโอเค 10–15% · ยังไม่เติมกลับ — ROC 3M ≤ 0</span>") >= 0 && text(TR.tile).indexOf("HOLD · 7.5% · ต่ำกว่าช่วง 10–15%") >= 0 && text(TR.tile).indexOf("เติมกลับ") < 0, [TR.row, TR.tile]);
t("no SMA 200 yet: HOLD stays 7.5% — not judged, so never topped up · the row says the signals are not complete and where the weight stands (below the band), with nothing about a top-up or about ROC: no condition was judged",
  />7\.5%</.test(TS.row) && /sdt-b-hold">HOLD · สัญญาณไม่ครบ</.test(TS.row) && TS.row.indexOf("สัญญาณไม่ครบ ระบบยังไม่ตัดสิน — คงน้ำหนักที่ถือไว้") >= 0 && TS.row.indexOf("<span>ถืออยู่ 7.5% ต่ำกว่าช่วงโอเค 10–15%</span>") >= 0 && TS.row.indexOf("เติมกลับ") < 0 && TS.row.indexOf("ROC 3M ≤ 0") < 0, TS.row);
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
t("filter buttons carry the counts: ทั้งหมด 19 · SELL 1 · REDUCE 50% 0 · BUY 2 · HOLD 1 · ซื้อครึ่งไม้ 0 · SELL · ครึ่งไม้ 0 · รอเงิน 0 · ไม่ครบเงื่อนไข 15 — the active one is pressed",
  /data-filter="ALL" aria-pressed="true">ทั้งหมด <b>19<\/b>/.test(RH) && /data-filter="SELL" aria-pressed="false">SELL <b>1<\/b>/.test(RH) && /data-filter="REDUCE" aria-pressed="false">REDUCE 50% <b>0<\/b>/.test(RH) && /data-filter="BUY" aria-pressed="false">BUY <b>2<\/b>/.test(RH) && /data-filter="HOLD" aria-pressed="false">HOLD <b>1<\/b>/.test(RH) &&
  /data-filter="WAIT" aria-pressed="false">รอเงิน <b>0<\/b>/.test(RH) && /data-filter="WATCH" aria-pressed="false">ไม่ครบเงื่อนไข <b>15<\/b>/.test(RH) && /data-filter="HALF" aria-pressed="false">ซื้อครึ่งไม้ <b>0<\/b>/.test(RH) && /data-filter="HALFSELL" aria-pressed="false">SELL · ครึ่งไม้ <b>0<\/b>/.test(RH) && count(RH, /class="sdt-filter /g) === 9);
var FB = P.resultsHtml(RES, { filter: "BUY" });
t("filter BUY → only the 2 BUY rows (no cash row) · the BUY button is pressed · the cards do not change", count(FB, /<tr class="sdt-row /g) === 2 && rowOf(FB, "SHOP") !== "" && rowOf(FB, "NVDA") !== "" && /data-filter="BUY" aria-pressed="true"/.test(FB) && /Total Invested in Stocks/.test(FB));
t("filter รอเงิน → the 10 stocks that pass but found no cash", count(P.resultsHtml(full, { filter: "WAIT" }), /<tr class="sdt-row sdt-wait"/g) === 10 && count(P.resultsHtml(full, { filter: "WAIT" }), /<tr class="sdt-row /g) === 10);
var noSell = ST.scan({ series: world(function () { return DOWN(); }), holdings: [], capital: 10000, now: NOW });
t("filter with no rows → one line saying there is none, in the filter's own words", /ไม่มีรายการ SELL/.test(P.resultsHtml(noSell, { filter: "SELL" })) && /ไม่มีรายการ รอเงิน/.test(P.resultsHtml(noSell, { filter: "WAIT" })));

console.log("== Privacy Lock: the user's money is masked, market data is not ==");
var LH = P.resultsHtml(RES, { filter: "ALL", locked: true });
t("locked: no amount of the portfolio's money (฿3,500 · ฿1,500 · ฿6,500 gone) → ฿XXX · the signal tile has no share count at all (2026-12-18)", LH.indexOf("฿3,500") < 0 && LH.indexOf("฿1,500") < 0 && LH.indexOf("฿6,500") < 0 && LH.indexOf("฿XXX") >= 0 && />฿XXX</.test(rowOf(LH, "SHOP")) && sigOf(LH, "SHOP").indexOf("ซื้อ 15% ≈ ฿XXX<") >= 0 && sigOf(LH, "SHOP").indexOf("หุ้น") < 0 && LH.indexOf("2.22") < 0);
t("locked: prices, percentages and signals stay (close $676.00 · 15% · BUY)", rowOf(LH, "SHOP").indexOf("$676.00") >= 0 && />15%</.test(rowOf(LH, "SHOP")) && /sdt-b-buy">BUY</.test(rowOf(LH, "SHOP")) && card(LH, "invested").pct === "30.0%" && card(LH, "invested").after === "35.0%" && card(LH, "invested").amt === "฿XXX" && card(LH, "invested").afterAmt === "฿XXX");
var LC = P.configHtml(CFGW, { asOf: RES.asOf, locked: true });
t("locked: the config card is the same as unlocked — it holds no money (the capital field is on the holdings card now)", LC === CH && LC.indexOf("10000") < 0 && LC.indexOf("฿") < 0);
t("no title / aria-label attribute carries money (฿ or $) — the Privacy Lock cannot mask an attribute", !/(?:title|aria-label)="[^"]*[฿$]/.test(RH + CH + LH + RRH + RTH));
var nocap = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: null, now: NOW });
var NCH = P.resultsHtml(nocap, { filter: "ALL", noMoney: "manual" });
t("no capital → percentages only, the money cells show — and a line asks for the capital in baht, at Current Holdings", /<p class="sdt-warn">กรอกเงินทุนทั้งพอร์ต \(บาท\) ที่ Current Holdings/.test(NCH) && !/฿[\dX]/.test(NCH) && NCH.indexOf("NaN") < 0 && NCH.indexOf("null") < 0 && NCH.indexOf("undefined") < 0 && card(NCH, "invested").pct === "30.0%" && card(NCH, "invested").amt === "—" && card(NCH, "invested").after === "35.0%" && card(NCH, "invested").afterAmt === null, card(NCH, "invested"));
t("…and with a capital there is no such line, whatever the view says", P.resultsHtml(RES, { filter: "ALL", noMoney: "manual" }).indexOf("กรอกเงินทุน") < 0 && RH.indexOf("กรอกเงินทุน") < 0);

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
// `at` = when it was read (ms, round six) — by default 14:32 on the test's day, in this computer's time zone
var AT_1432 = (function () { var d = new Date(NOW); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 14, 32).getTime(); })();
function pmState(view, at) { return { state: "ok", view: view, at: at === undefined ? AT_1432 : at }; }
var CFGM = P.cleanConfig({ capitalThb: 250000, holdings: ["META", "PLTR"], weights: { PLTR: 12 }, source: "manual" });
t("config: the source of the holdings is stored — \"manual\" when chosen, AI Portfolio Manager (\"pm\") for anything else", CFGM.source === "manual" && P.cleanConfig({ source: "pm" }).source === "pm" && P.cleanConfig({ source: "x" }).source === "pm" && P.cleanConfig({ source: 5 }).source === "pm" && P.cleanConfig(null).source === "pm");
var HM = P.holdingsHtml(CFGM, {});
t("the holdings are a card of their own, no longer inside the config card", /^<section class="gc-card gc-neutral sdt-card sdt-holdings"/.test(HM) && CH.indexOf("sdt-holdings") < 0 && CH.indexOf("sdt-tk") < 0 && CH.indexOf("Current Holdings") < 0, HM.slice(0, 200));
t("two source buttons, the chosen one pressed: จาก AI Portfolio Manager · กรอกเอง", count(HM, /<button type="button" class="sdt-src"/g) === 2 && /class="sdt-src" data-src="pm" aria-pressed="false">จาก AI Portfolio Manager</.test(HM) && /class="sdt-src" data-src="manual" aria-pressed="true">กรอกเอง</.test(HM), HM.slice(0, 600));
// ---- source: manual (what the page did before)
t("กรอกเอง: 19 holding toggles, each a button with its ticker and pressed state", count(HM, /<button type="button" class="sdt-tk"/g) === 19 && ALL.every(function (tk) { return HM.indexOf('data-tk="' + tk + '" aria-pressed=') >= 0; }) &&
  /data-tk="META" aria-pressed="true"/.test(HM) && /data-tk="PLTR" aria-pressed="true"/.test(HM) && /data-tk="SHOP" aria-pressed="false"/.test(HM) && count(HM, /class="sdt-tk" data-tk="[A-Z]+" aria-pressed="true"/g) === 2 && />2<\/b> ตัว/.test(HM));
t("กรอกเอง: toggles are grouped by grade with the target written out (A 15% · B 8% · C 5%)", /Grade A · เป้า 15% ต่อตัว/.test(text(HM)) && /Grade B · เป้า 8% ต่อตัว/.test(text(HM)) && /Grade C · เป้า 5% ต่อตัว/.test(text(HM)) &&
  HM.indexOf('data-g="0">A<') < HM.indexOf('data-tk="SPCX"') && HM.indexOf('data-tk="SHOP"') < HM.indexOf('data-g="1">B<') && HM.indexOf('data-g="2">C<') < HM.indexOf('data-tk="HOOD"'), text(HM).slice(0, 300));
function wl(html, tk) { var m = new RegExp('<label class="sdt-wl" data-tk="' + tk + '"( hidden)?><input[^>]*>').exec(html); return m ? m[0] : ""; }
t("กรอกเอง: every stock has a weight field · only the held ones show it (META, PLTR) · the rest are hidden", count(HM, /<input class="gc-field sdt-w"/g) === 19 && wl(HM, "PLTR").indexOf(" hidden") < 0 && wl(HM, "META").indexOf(" hidden") < 0 && wl(HM, "SHOP").indexOf(" hidden") > 0 && count(HM, /<label class="sdt-wl" data-tk="[A-Z]+" hidden>/g) === 17);
t("กรอกเอง: PLTR's field holds the 12 that was entered · META's is blank and shows its grade's target (15) as the placeholder · each is labelled", /value="12"/.test(wl(HM, "PLTR")) && /value=""/.test(wl(HM, "META")) && /placeholder="15"/.test(wl(HM, "META")) && /placeholder="5"/.test(wl(HM, "NVDA")) && /aria-label="น้ำหนักที่ถือจริงของ PLTR เป็นเปอร์เซ็นต์"/.test(wl(HM, "PLTR")), [wl(HM, "PLTR"), wl(HM, "META")]);
t("กรอกเอง: nothing of AI Portfolio Manager is shown or claimed (no PM note, no outside line, no error) — whatever the PM read says", HM.indexOf("sdt-pm-") < 0 && HM.indexOf("sdt-warn") < 0 && P.holdingsHtml(CFGM, { pm: pmState(PV) }) === HM && P.holdingsHtml(CFGM, { pm: { state: "error", error: "x" } }) === HM);
function noCapField(h) { return h.replace(/<label class="sdt-field sdt-cap-f">[\s\S]*?<\/label>/, ""); }
t("กรอกเอง under the Privacy Lock: only the capital field differs (blank — 250000 is not in the page) · the weights are percentages and stay (PLTR 12)",
  noCapField(P.holdingsHtml(CFGM, { locked: true })) === noCapField(HM) && noCapField(HM) !== HM && P.holdingsHtml(CFGM, { locked: true }) !== HM && P.holdingsHtml(CFGM, { locked: true }).indexOf("250000") < 0 && HM.indexOf('value="250000"') > 0 && /value="12"/.test(wl(P.holdingsHtml(CFGM, { locked: true }), "PLTR")));
t("กรอกเอง: the card says how to use it — tap to choose · the field is the weight really held, blank = the grade's target", /แตะเพื่อเลือกหุ้นที่ถืออยู่/.test(HM) && /ช่องข้างชื่อ = น้ำหนักที่ถือจริง \(% ของพอร์ต\) · เว้นว่างได้ ระบบจะนับตามน้ำหนักเป้าของเกรด/.test(HM));
// ---- source: AI Portfolio Manager, read
var CFGP = P.cleanConfig({ capitalThb: 250000, holdings: ["SHOP"], weights: { SHOP: 3 } });   // what was typed by hand is NOT what shows
var HP = P.holdingsHtml(CFGP, { pm: pmState(PV) });
function chip(html, tk) { var m = new RegExp('<span class="sdt-tk sdt-tk-pm" data-tk="' + tk + '" data-held="(true|false)">(.*?)</span></span>').exec(html); return m ? { held: m[1] === "true", text: text(m[2]) } : null; }
t("จาก AI Portfolio Manager: the stocks PM holds are marked held with PM's weight — META 18.75% · PLTR 11.25% · count 2", chip(HP, "META").held && chip(HP, "META").text === "META 18.75%" && chip(HP, "PLTR").text === "PLTR 11.25%" && />2<\/b> ตัว/.test(HP) && /data-src="pm" aria-pressed="true"/.test(HP), [chip(HP, "META"), chip(HP, "PLTR")]);
t("…what was typed by hand is not shown: SHOP (held by hand, not in PM) is not held here · all 19 stocks are listed", chip(HP, "SHOP").held === false && chip(HP, "SHOP").text === "SHOP" && count(HP, /class="sdt-tk sdt-tk-pm"/g) === 19 && count(HP, /data-held="true"/g) === 2, chip(HP, "SHOP"));
t("…read only: no toggle button, no weight field — the chips are text", HP.indexOf('<button type="button" class="sdt-tk"') < 0 && HP.indexOf("<input") < 0 && count(HP, /<button/g) === 2);
t("…it says where the numbers come from, with a link to that page, when they were read, and how the weight is worked out (held stocks + the cash entered there)",
  /หุ้นที่ถือและน้ำหนักดึงจาก <a href="\/portfolio-manager">AI Portfolio Manager<\/a>/.test(HP) && /<span class="sdt-pm-at"> · อ่านเมื่อ 14:32 น\.<\/span>/.test(HP) && /น้ำหนัก = มูลค่าที่ถือ ÷ \(หุ้นต่างประเทศที่ถือ \+ เงินสดรอซื้อ\)/.test(text(HP)) && /หน้านี้อ่านอย่างเดียว/.test(text(HP)), text(HP).slice(0, 400));
t("…what PM holds outside the watchlist is named with its weight, and said to be neither a signal nor cash: QQQM 37.5%", /<p class="sdt-pm-out">[^<]*<b>QQQM<\/b> 37\.5%/.test(HP) && /ไม่มีสัญญาณในหน้านี้/.test(text(HP)) && /ไม่นับเป็นเงินสด/.test(text(HP)) && HP.slice(HP.indexOf("sdt-pm-out")).indexOf("SGOV") !== HP.slice(HP.indexOf("sdt-pm-out")).indexOf("QQQM"), HP.slice(HP.indexOf("sdt-pm-out"), HP.indexOf("sdt-pm-out") + 300));
t("…PM's cash and SGOV (the model's own cash): เงินสดรอซื้อ 25% · SGOV 7.5% นับเป็นเงินสด", /<p class="sdt-pm-cash">[^<]*เงินสดรอซื้อ[^<]*<b>25%<\/b>[^<]*SGOV 7\.5% นับเป็นเงินสด/.test(HP) && !/<p class="sdt-pm-out">[^<]*(?:<b>[A-Z]+<\/b>[^<]*)*<b>SGOV<\/b>/.test(HP), HP.slice(HP.indexOf("sdt-pm-cash"), HP.indexOf("sdt-pm-cash") + 200));
t("…one amount of money in the card and no other: the Portfolio Value the amounts are sized from (฿8,000,000) — no $, no holding's value, not the capital typed by hand", count(HP, /฿/g) === 1 && HP.indexOf("<b>฿8,000,000</b>") > 0 && HP.indexOf("$") < 0 && !/1500000|1,500,000|2000000|2,000,000|250000|250,000/.test(HP));
t("…under the Privacy Lock that one amount reads ฿XXX and nothing else changes — percentages are not the user's money (AI Portfolio Manager shows them locked too)", P.holdingsHtml(CFGP, { pm: pmState(PV), locked: true }) === HP.split("฿8,000,000").join("฿XXX") && P.holdingsHtml(CFGP, { pm: pmState(PV), locked: true }).indexOf("8,000,000") < 0);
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
t("fixture: META 18.75% REDUCE → 7.5% · PLTR 11.25% inside its band (10–15) → a plain HOLD, not topped up · outside 37.5% · SHOP 15 + NVDA 5 → invested 38.75% · cash 23.75%",
  rowIn2(RPM, "META").action === "REDUCE" && rowIn2(RPM, "META").weight === 7.5 && rowIn2(RPM, "PLTR").weight === 11.25 && rowIn2(RPM, "PLTR").band === "in" && RPM.totals.outsidePct === 37.5 && RPM.totals.investedPct === 38.75 && RPM.totals.cashPct === 23.75, RPM.totals);
function rowIn2(res, tk) { return res.rows.filter(function (r) { return r.ticker === tk; })[0]; }
// the same portfolio with PLTR at 0.6M (7.5%, below its band) and the cash at 2.3M — Portfolio Value still 8,000,000
var SPL75 = PMX.splitOf(PMX.viewOf([pmRow("META", 1500000), pmRow("PLTR", 600000), pmRow("QQQM", 3000000), pmRow("SGOV", 600000)], pmDoc(2300000), { now: NOW }), ALL);
var RPH75 = P.resultsHtml(ST.scan({ series: world(scaleSeries), holdings: SPL75.holdings, weights: SPL75.weights, outside: SPL75.outsidePct, capital: 10000, now: NOW }), { filter: "ALL", pm: true, outside: SPL75.outside });
t("the hints point at AI Portfolio Manager, not at a field that is not there: ลดแล้วแก้มูลค่าที่หน้า AI Portfolio Manager · เติมแล้วแก้มูลค่าที่หน้า AI Portfolio Manager (PLTR at 7.5% in PM, below its band)",
  rowOf(RPH, "META").indexOf("ลดแล้วแก้มูลค่าที่หน้า AI Portfolio Manager") >= 0 && SPL75.weights.PLTR === 7.5 && rowOf(RPH75, "PLTR").indexOf("เติมกลับจาก 7.5% เป็น 15% (ต่ำกว่าช่วงโอเค 10–15%)") >= 0 && rowOf(RPH75, "PLTR").indexOf("เติมแล้วแก้มูลค่าที่หน้า AI Portfolio Manager") >= 0 && (RPH + RPH75).indexOf("กรอกน้ำหนักใหม่ที่ Current Holdings") < 0, [rowOf(RPH, "META"), rowOf(RPH75, "PLTR")]);
t("…the weights are PM's, to two decimals: ลดจาก 18.75% เหลือ 7.5% · ขายออก 11.25% ≈ ฿1,125 · PLTR ถืออยู่ 11.25% อยู่ในช่วงโอเค 10–15% (nothing to buy)", rowOf(RPH, "META").indexOf("ลดจาก 18.75% เหลือ 7.5%") >= 0 && rowOf(RPH, "META").indexOf("ขายออก 11.25% ≈ ฿1,125") >= 0 && rowOf(RPH, "PLTR").indexOf("<span>ถืออยู่ 11.25% อยู่ในช่วงโอเค 10–15%</span>") >= 0 && rowOf(RPH, "PLTR").indexOf("เติมกลับ") < 0 && rowOf(RPH, "PLTR").indexOf("ซื้อเพิ่ม") < 0 && sigOf(RPH, "PLTR") === "", [rowOf(RPH, "META"), rowOf(RPH, "PLTR")]);
t("the stocks held outside the watchlist have a row of their own above the cash row: นอกระบบ · QQQM 37.5% · 37.5% · ฿3,750 — so the Target Weight column adds up to 100",
  /<tr class="sdt-row sdt-outside">/.test(RPH) && RPH.indexOf('<tr class="sdt-row sdt-outside">') < RPH.indexOf('<tr class="sdt-row sdt-cash"') && /sdt-b-watch">นอกระบบ</.test(outsideRow(RPH)) && outsideRow(RPH).indexOf("QQQM 37.5%") >= 0 && />37\.5%</.test(outsideRow(RPH)) && outsideRow(RPH).indexOf("฿3,750") >= 0 && outsideRow(RPH).indexOf("ไม่มีสัญญาณ") >= 0, outsideRow(RPH));
function outsideRow(html) { var i = html.indexOf('<tr class="sdt-row sdt-outside">'); return i < 0 ? "" : html.slice(i, html.indexOf("</tr>", i)); }
t("…locked: its money is masked like every other row's (฿XXX, no ฿3,750)", outsideRow(P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside, locked: true })).indexOf("฿XXX") >= 0 && P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside, locked: true }).indexOf("฿3,750") < 0);
t("…it is not a stock row: gone under any filter, and never counted in ทั้งหมด (still 19)", outsideRow(P.resultsHtml(RPM, { filter: "BUY", pm: true, outside: SPL.outside })) === "" && /data-filter="ALL" aria-pressed="true">ทั้งหมด <b>19<\/b>/.test(RPH));
// round six — the user: "ข้อมูลการลงทุน ให้ sync จากหน้า AI Portfolio เลย จำนวนเงินควรเท่ากัน ทั้งส่วนของการลงทุน และเงินสด".
// Sized as the live page sizes it: from PM's Portfolio Value (฿8,000,000), with PM's own figures for the cards.
var RPM8 = ST.scan({ series: world(scaleSeries), holdings: SPL.holdings, weights: SPL.weights, outside: SPL.outsidePct, capital: PV.baseValue, now: NOW });
var FIG8 = P.figuresOf(RPM8, PV), RPH8 = P.resultsHtml(RPM8, { filter: "ALL", pm: true, outside: SPL.outside, figures: FIG8 });
t("round six: the cards are AI Portfolio Manager's own figures — invested 75.0% · ฿6,000,000 (QQQM and SGOV are invested there, so here too) · cash 25.0% · ฿2,000,000 (the cash entered there) — and say so",
  PV.baseValue === 8000000 && card(RPH8, "invested").pct === "75.0%" && card(RPH8, "invested").amt === "฿6,000,000" && card(RPH8, "cash").pct === "25.0%" && card(RPH8, "cash").amt === "฿2,000,000" &&
  card(RPH8, "invested").src === "ตอนนี้ · ตรงกับหน้า AI Portfolio Manager" && card(RPH8, "cash").src === "ตอนนี้ · ตรงกับหน้า AI Portfolio Manager", [card(RPH8, "invested"), card(RPH8, "cash")]);
t("…after today's signals: + SHOP 15% + NVDA 5% − META's 11.25% = 8.75% more invested → 83.8% · ฿6,700,000 · cash 16.3% · ฿1,300,000 (the table's own cash row still says the model's 23.75%, SGOV included)",
  card(RPH8, "invested").after === "83.8%" && card(RPH8, "invested").afterAmt === "฿6,700,000" && card(RPH8, "cash").after === "16.3%" && card(RPH8, "cash").afterAmt === "฿1,300,000" && FIG8.after.investedPct === 83.75 && FIG8.after.cashPct === 16.25 && RPM8.totals.cashPct === 23.75, FIG8);
// independent review, round six: PM counts SGOV as invested, the model spends it as cash — buys beyond PM's cash are paid
// out of SGOV, which is invested on both sides, so they move nothing between the two cards
t("…when the buys need more than PM's cash, the rest comes out of SGOV: never above 100% invested, never below 0% cash (META 1.5M · PLTR 0.9M · QQQM 3M · SGOV 2.2M · cash 0.4M → now 95.0% · 5.0%, after 100.0% · ฿8,000,000 · 0.0% · ฿0)",
  (function () {
    var v = PMX.viewOf([pmRow("META", 1500000), pmRow("PLTR", 900000), pmRow("QQQM", 3000000), pmRow("SGOV", 2200000)], pmDoc(400000), { now: NOW }), sp = PMX.splitOf(v, ALL);
    var r = ST.scan({ series: world(scaleSeries), holdings: sp.holdings, weights: sp.weights, outside: sp.outsidePct, capital: v.baseValue, now: NOW }), f = P.figuresOf(r, v);
    var h = P.resultsHtml(r, { filter: "ALL", pm: true, outside: sp.outside, figures: f });
    return v.cashPct === 5 && card(h, "invested").pct === "95.0%" && card(h, "cash").pct === "5.0%" && f.after.investedPct === 100 && f.after.cashPct === 0 &&
      card(h, "invested").after === "100.0%" && card(h, "invested").afterAmt === "฿8,000,000" && card(h, "cash").after === "0.0%" && card(h, "cash").afterAmt === "฿0";
  })(), (function () { var v = PMX.viewOf([pmRow("META", 1500000), pmRow("PLTR", 900000), pmRow("QQQM", 3000000), pmRow("SGOV", 2200000)], pmDoc(400000), { now: NOW }), sp = PMX.splitOf(v, ALL);
    return P.figuresOf(ST.scan({ series: world(scaleSeries), holdings: sp.holdings, weights: sp.weights, outside: sp.outsidePct, capital: v.baseValue, now: NOW }), v); })());
t("…under the Privacy Lock all four amounts read ฿XXX — the percentages stay", (function () { var h = P.resultsHtml(RPM8,{ filter: "ALL", pm: true, outside: SPL.outside, figures: FIG8, locked: true }); return card(h, "invested").amt === "฿XXX" && card(h, "cash").afterAmt === "฿XXX" && card(h, "cash").pct === "25.0%" && h.indexOf("6,000,000") < 0 && h.indexOf("1,300,000") < 0; })());
t("…a held stock PM has no value for is left out of the 'after' line (what it would trade is not in PM's figures) · no cash total in PM → the cards say so, no 'after' line",
  (function () {
    var v = PMX.viewOf([pmRow("META", 1500000), pmRow("PLTR", 0)], pmDoc(500000), { now: NOW }), sp = PMX.splitOf(v, ALL);
    var r = ST.scan({ series: world(scaleSeries), holdings: sp.holdings, weights: sp.weights, outside: sp.outsidePct, capital: v.baseValue, now: NOW }), f = P.figuresOf(r, v);
    var nv = PMX.viewOf([pmRow("META", 1500000)], null, { now: NOW }), nf = P.figuresOf(ST.scan({ series: world(scaleSeries), holdings: ["META"], weights: {}, capital: null, now: NOW }), nv);
    var nh = P.resultsHtml(ST.scan({ series: world(scaleSeries), holdings: ["META"], weights: {}, capital: null, now: NOW }), { filter: "ALL", pm: true, figures: nf });
    var pltr = r.rows.filter(function (x) { return x.ticker === "PLTR"; })[0];
    return pltr.held && pltr.heldWeight == null && f.now.cashPct === 25 && nf.now === null && nf.changed === false && card(nh, "invested").pct === "—" && /ยังไม่มีเงินสดหรือมูลค่ารวมให้คิด/.test(card(nh, "cash").src) && card(nh, "cash").after === null;
  })());
t("nothing outside → no such row, no such line (the demo)", RH.indexOf("sdt-outside") < 0 && RH.indexOf("sdt-sum-out") < 0 && RH.indexOf("นอก watchlist") < 0);
var RNV = ST.scan({ series: world(scaleSeries), holdings: ["META", "PLTR"], capital: 10000, now: NOW });
t("a stock PM holds with no value: the row says the target was assumed because PM has no value — not \"ไม่ได้กรอก\"", rowOf(P.resultsHtml(RNV, { filter: "ALL", pm: true }), "META").indexOf("ไม่มีมูลค่าใน AI Portfolio Manager — นับตามน้ำหนักเป้า 15%") >= 0 && P.resultsHtml(RNV, { filter: "ALL", pm: true }).indexOf("ไม่ได้กรอกน้ำหนักที่ถือ") < 0 &&
  rowOf(P.resultsHtml(RNV, { filter: "ALL" }), "META").indexOf("ไม่ได้กรอกน้ำหนักที่ถือ — นับตามน้ำหนักเป้า 15%") >= 0, rowOf(P.resultsHtml(RNV, { filter: "ALL", pm: true }), "META"));
t("nothing of the watchlist held in PM: the board's ถืออยู่ group says that (not \"ยังไม่ได้เลือกหุ้นที่ถือ\")", /ไม่มีหุ้นใน watchlist ที่ถืออยู่ใน AI Portfolio Manager/.test(groupOf(P.resultsHtml(full, { filter: "ALL", pm: true }), "held")) && /ยังไม่ได้เลือกหุ้นที่ถือ/.test(groupOf(FH, "held")));
var OVP = ST.scan({ series: world(function () { return up(1); }), holdings: ["PLTR", "META"], weights: { PLTR: 50, META: 30 }, outside: 37.5, capital: 10000, now: NOW });
var ovp = /<p class="sdt-warn sdt-over">([^<]*)<\/p>/.exec(P.resultsHtml(OVP, { filter: "ALL", pm: true, outside: SPL.outside }));
t("held 80% + outside 37.5% = 117.5%: the warning counts both, says how much of it is outside the watchlist, and points at AI Portfolio Manager",
  !!ovp && ovp[1].indexOf("น้ำหนักของหุ้นที่ถือรวมกัน 117.5% (รวมหุ้นนอก watchlist 37.5%) — เกิน 100% อยู่ 17.5%") >= 0 && ovp[1].indexOf("ตรวจมูลค่าที่หน้า AI Portfolio Manager (ตัวที่ไม่มีมูลค่าถูกนับตามน้ำหนักเป้าของเกรด)") >= 0 && ovp[1].indexOf("Current Holdings") < 0 && ovp[1].indexOf("ไม่มีเงินเหลือให้ตัวใหม่หรือเติมกลับ") >= 0, ovp && ovp[1]);
// six stocks of equal value and no cash on the PM page: 16.666…% each, exactly 100% together
var SPL6 = PMX.splitOf(PMX.viewOf(["SPCX", "PLTR", "META", "SHOP", "AMZN", "LLY"].map(function (tk) { return pmRow(tk, 1000000); }), pmDoc(0), { now: NOW }), ALL);
var R6 = ST.scan({ series: world(function () { return up(1); }), holdings: SPL6.holdings, weights: SPL6.weights, outside: SPL6.outsidePct, capital: 10000, now: NOW });
t("PM weights that are exactly 100% together (six equal stocks, cash 0) raise no \"over 100%\" warning — the fractions are rounded together, not to 100.02%",
  SPL6.holdings.length === 6 && R6.totals.heldPct === 100 && R6.totals.overPct === 0 && P.resultsHtml(R6, { filter: "ALL", pm: true, outside: SPL6.outside }).indexOf("sdt-over") < 0 && card(P.resultsHtml(R6, { filter: "ALL", pm: true, outside: SPL6.outside }), "invested").pct === "100.0%" && card(P.resultsHtml(R6, { filter: "ALL", pm: true, outside: SPL6.outside }), "invested").after === null, R6.totals);

console.log("== the buy / sell signals, large, above everything else ==");
function sigOf(html, tk) { var i = html.indexOf('data-signal="' + tk + '"'); if (i < 0) return ""; return html.slice(html.lastIndexOf("<div", i), html.indexOf("</div>", i)); }
function sideOf(html, side) { var i = html.indexOf('data-side="' + side + '"'); if (i < 0) return ""; var e = html.indexOf('data-side="', i + 12); return html.slice(i, e < 0 ? html.indexOf("</section>", i) : e); }
function heroOf(html) { var i = html.indexOf('<section class="gc-card gc-neutral sdt-card sdt-signals'); return i < 0 ? "" : html.slice(i, html.indexOf("</section>", i)); }
t("the signals block is the first thing in the results — before the cards, the board and the table", RH.indexOf('<section class="gc-card gc-neutral sdt-card sdt-signals') === 0 && RH.indexOf("sdt-signals") < RH.indexOf("sdt-summary") && RH.indexOf("sdt-summary") < RH.indexOf("sdt-board") && /<h2 class="sdt-sig-h">สัญญาณซื้อ \/ ขายวันนี้/.test(heroOf(RH)), RH.slice(0, 200));
t("two sides with their counts — ขาย / ลด 1 (META) · ซื้อ / เติม 2 (SHOP, NVDA) — each stock once, on its side", /ขาย \/ ลด <b>1<\/b>/.test(sideOf(RH, "sell")) && /ซื้อ \/ เติม <b>2<\/b>/.test(sideOf(RH, "buy")) && count(heroOf(RH), /data-signal="/g) === 3 && sideOf(RH, "sell").indexOf('data-signal="META"') > 0 && sideOf(RH, "buy").indexOf('data-signal="SHOP"') > 0 && sideOf(RH, "buy").indexOf('data-signal="NVDA"') > 0, heroOf(RH));
t("SELL (no weight known): the action's own badge, the ticker, its grade, why (Close ≤ SMA 225) and \"all that is held\" — no invented amount",
  /sdt-sig sdt-sig-sell"/.test(sigOf(RH, "META")) && /sdt-badge sdt-b-sell">SELL</.test(sigOf(RH, "META")) && /<b class="sdt-sig-tk">META<\/b>/.test(sigOf(RH, "META")) && /<span class="sdt-sig-amt">ขายทั้งหมดที่ถืออยู่<\/span>/.test(sigOf(RH, "META")) && /<span class="sdt-sig-why">Close ≤ SMA 225<\/span>/.test(sigOf(RH, "META")) && text(sigOf(RH, "META")).indexOf("15%") < 0, sigOf(RH, "META"));
var metaClose = rowIn2(RW, "META").close;
// 2026-12-18 · the user: "ส่วนสัญญาณซื้อ / ขายวันนี้ ให้ตัด จำนวนหุ้นออกไป ไม่ต้องแสดง" — the tiles name the weight and the
// baht only (the share counts stay in the table's notes and the trades form)
t("SELL with the weight known (30%): ขายทั้งหมด 30% ≈ ฿3,000 — no share count", sigOf(RWH, "META").indexOf("ขายทั้งหมด 30% ≈ ฿3,000<") >= 0 && sigOf(RWH, "META").indexOf("หุ้น") < 0, sigOf(RWH, "META"));
t("BUY: ซื้อ 15% ≈ ฿1,500 (no share count) · why: all three conditions met", /sdt-sig sdt-sig-buy"/.test(sigOf(RH, "SHOP")) && /sdt-badge sdt-b-buy">BUY</.test(sigOf(RH, "SHOP")) && sigOf(RH, "SHOP").indexOf('<span class="sdt-sig-amt">ซื้อ 15% ≈ ฿1,500</span>') >= 0 && /<span class="sdt-sig-why">ผ่านครบ 3 เงื่อนไข<\/span>/.test(sigOf(RH, "SHOP")) && sigOf(RH, "NVDA").indexOf('<span class="sdt-sig-amt">ซื้อ 5% ≈ ฿500</span>') >= 0 && !/หุ้น/.test(sigOf(RH, "SHOP") + sigOf(RH, "NVDA")), sigOf(RH, "SHOP"));
t("REDUCE 50% still to do, the weight known (PM's 18.75%): on the sell side, with how much to sell and what stays — ขายออก 11.25% ≈ ฿1,125 → เหลือ 7.5% (no share count)",
  sideOf(RPH, "sell").indexOf('data-signal="META"') > 0 && /sdt-sig sdt-sig-reduce"/.test(sigOf(RPH, "META")) && /sdt-b-reduce">REDUCE 50%</.test(sigOf(RPH, "META")) && sigOf(RPH, "META").indexOf('<span class="sdt-sig-amt">ขายออก 11.25% ≈ ฿1,125 → เหลือ 7.5%</span>') >= 0 && sigOf(RPH, "META").indexOf("EMA 12 ≤ EMA 26") >= 0, sigOf(RPH, "META"));
t("…the table's note for that row still says the share count (ขายออก 11.25% ≈ ฿1,125 · 3.78 หุ้น)", text(rowOf(RPH, "META")).indexOf("ขายออก 11.25% ≈ ฿1,125 · 3.78 หุ้น") >= 0, text(rowOf(RPH, "META")));
t("REDUCE 50% still to do, the weight NOT known (left blank): the block gives the target — ลดให้เหลือ 7.5% — and no sell order of its own making (a SELL in the same state says \"all that is held\", not an amount)",
  sideOf(RRH, "sell").indexOf('data-signal="META"') > 0 && /sdt-sig sdt-sig-reduce"/.test(sigOf(RRH, "META")) && sigOf(RRH, "META").indexOf('<span class="sdt-sig-amt">ลดให้เหลือ 7.5%</span>') >= 0 && sigOf(RRH, "META").indexOf('sdt-sig-amt">ขายออก') < 0 && sigOf(RRH, "META").indexOf("EMA 12 ≤ EMA 26") >= 0, sigOf(RRH, "META"));
var R75H = P.resultsHtml(R75.res, { filter: "ALL" });
t("a REDUCE 50% with nothing left to sell is not a signal to act on: not in the block — the sell side says there is none", sigOf(R75H, "META") === "" && /ขาย \/ ลด <b>0<\/b>/.test(sideOf(R75H, "sell")) && /<p class="sdt-sig-none">ไม่มีสัญญาณขาย<\/p>/.test(sideOf(R75H, "sell")) && /sdt-b-reduce">REDUCE 50%</.test(rowOf(R75H, "META")), sideOf(R75H, "sell"));
t("เติมกลับ: on the buy side, listed BEFORE the new entries (the held stock gets the cash first) — ซื้อเพิ่ม 7.5% ≈ ฿750 → เป็น 15% (no share count)",
  /sdt-sig sdt-sig-topup"/.test(sigOf(RTH, "PLTR")) && /sdt-b-hold sdt-b-topup">เติมกลับ</.test(sigOf(RTH, "PLTR")) && sigOf(RTH, "PLTR").indexOf("ซื้อเพิ่ม 7.5% ≈ ฿750 → เป็น 15%") >= 0 && sigOf(RTH, "PLTR").indexOf("หุ้น") < 0 && sideOf(RTH, "buy").indexOf('data-signal="PLTR"') < sideOf(RTH, "buy").indexOf('data-signal="SHOP"') && /ซื้อ \/ เติม <b>3<\/b>/.test(sideOf(RTH, "buy")), sigOf(RTH, "PLTR"));
t("a plain HOLD is no signal: PLTR (HOLD 15%) is not in the block", sigOf(RH, "PLTR") === "" && heroOf(RH).indexOf("PLTR") < 0);
t("a BUY / top-up cut short by the cash says so (VRT-style partial): ได้เท่าที่เงินเหลือ", sigOf(TP.html, "PLTR").indexOf("ซื้อเพิ่ม 2.5% ≈ ฿250") >= 0 && sigOf(TP.html, "PLTR").indexOf("ได้เท่าที่เงินเหลือ") >= 0, sigOf(TP.html, "PLTR"));
t("an unconfirmed BUY is flagged in the block too (ยังไม่ยืนยัน) and looks different · a confirmed one is not", /sdt-sig sdt-sig-buy sdt-sig-unc"/.test(sigOf(UH, "TSLA")) && /<span class="sdt-sig-flag">ยังไม่ยืนยัน<\/span>/.test(sigOf(UH, "TSLA")) && sigOf(UH, "META").indexOf("sdt-sig-unc") < 0 && sigOf(UH, "META").indexOf("ยังไม่ยืนยัน") < 0, sigOf(UH, "TSLA"));
t("stocks that pass but found no cash are named under the buy side, apart from the signals: 10 of them in the all-rising world — and a held one waiting for its top-up says (เติมกลับ)",
  /<p class="sdt-sig-wait">ผ่านครบ 3 เงื่อนไข แต่เงินจัดสรรครบแล้ว:/.test(sideOf(FH, "buy")) && count(sideOf(FH, "buy").slice(sideOf(FH, "buy").indexOf("sdt-sig-wait")), /<b>[A-Z]+<\/b>/g) === 10 && /ซื้อ \/ เติม <b>9<\/b>/.test(sideOf(FH, "buy")) &&
  /<p class="sdt-sig-wait">[^<]*<b>PLTR<\/b> \(เติมกลับ\)/.test(TN.html), sideOf(FH, "buy").slice(sideOf(FH, "buy").indexOf("sdt-sig-wait")));
var QH = P.resultsHtml(noSell, { filter: "ALL" });
t("no signal at all: one calm line instead of two empty columns — ไม่มีสัญญาณซื้อหรือขาย", /sdt-signals sdt-sig-quiet"/.test(QH) && /<p class="sdt-sig-calm"><b>ไม่มีสัญญาณซื้อหรือขาย<\/b>/.test(heroOf(QH)) && heroOf(QH).indexOf("data-side=") < 0 && heroOf(QH).indexOf("data-signal=") < 0 && /sdt-signals sdt-sig-on"/.test(RH), heroOf(QH));
t("…a day with only stocks waiting for cash is still quiet, and names them", (function () { var h = heroOf(TN.html); return /sdt-sig-quiet/.test(TN.html.slice(0, 120)) && /sdt-sig-wait/.test(h) && h.indexOf("PLTR") > 0; })(), heroOf(TN.html));
var LHero = heroOf(LH);
t("locked: the block keeps the signals and the percentages, and masks the money (ซื้อ 15% ≈ ฿XXX — no share count)", sigOf(LH, "SHOP").indexOf('<span class="sdt-sig-amt">ซื้อ 15% ≈ ฿XXX</span>') >= 0 && LHero.indexOf("฿1,500") < 0 && LHero.indexOf("2.22") < 0 && LHero.indexOf("XXX หุ้น") < 0 && /sdt-b-buy">BUY</.test(sigOf(LH, "SHOP")), sigOf(LH, "SHOP"));
t("no capital: the weight alone (ซื้อ 15%)", /<span class="sdt-sig-amt">ซื้อ 15%<\/span>/.test(sigOf(P.resultsHtml(nocap, { filter: "ALL", noMoney: "manual" }), "SHOP")), sigOf(P.resultsHtml(nocap, { filter: "ALL", noMoney: "manual" }), "SHOP"));
t("the block does not follow the table's filter, and is not a table row (rowOf still finds the table's own row)", heroOf(P.resultsHtml(RES, { filter: "HOLD" })) === heroOf(RH) && rowOf(RH, "META").indexOf("<tr") === 0 && heroOf(RH).indexOf("data-ticker") < 0 && heroOf(RH).indexOf("data-board") < 0);
t("the block's heading says which close the signals stand on: จากราคาปิด " + RES.asOf, new RegExp('<h2 class="sdt-sig-h">สัญญาณซื้อ / ขายวันนี้ <span class="sdt-sig-asof">จากราคาปิด ' + (+RES.asOf.slice(8)) + " [^ <]+ " + (+RES.asOf.slice(0, 4) + 543) + "</span></h2>").test(heroOf(RH)) && /^\d{4}-\d\d-\d\d$/.test(RES.asOf), heroOf(RH).slice(0, 300));
t("each signal carries its grade beside the ticker: META Grade A · SHOP Grade A · NVDA Grade C", /<b class="sdt-sig-tk">META<\/b><span class="sdt-sig-g">Grade A<\/span>/.test(sigOf(RH, "META")) && /<b class="sdt-sig-tk">SHOP<\/b><span class="sdt-sig-g">Grade A<\/span>/.test(sigOf(RH, "SHOP")) && /<b class="sdt-sig-tk">NVDA<\/b><span class="sdt-sig-g">Grade C<\/span>/.test(sigOf(RH, "NVDA")), sigOf(RH, "NVDA"));
t("a signal on a close older than the others says so (NVDA: ราคาล่าสุด 10 ธ.ค.) · one on the latest close does not", /<span class="sdt-sig-note">ราคาล่าสุด 10 ธ\.ค\.<\/span>/.test(sigOf(RH, "NVDA")) && sigOf(RH, "SHOP").indexOf("ราคาล่าสุด") < 0, sigOf(RH, "NVDA"));
t("…the amount is there only as what it would be at the full target weight, with why it is not known: typed by hand → ไม่ได้กรอกน้ำหนักที่ถือ · from PM → ไม่มีมูลค่าใน AI Portfolio Manager · a known weight (PM's 18.75%) has no such note",
  sigOf(RRH, "META").indexOf('<span class="sdt-sig-note">ไม่ได้กรอกน้ำหนักที่ถือ — ถ้าถือเต็มน้ำหนักเป้า 15% คือขายออก 7.5% ≈ ฿750</span>') >= 0 &&
  sigOf(P.resultsHtml(RR, { filter: "ALL", pm: true }), "META").indexOf('<span class="sdt-sig-note">ไม่มีมูลค่าใน AI Portfolio Manager — ถ้าถือเต็มน้ำหนักเป้า 15% คือขายออก 7.5% ≈ ฿750</span>') >= 0 &&
  sigOf(RPH, "META").indexOf("ถ้าถือเต็มน้ำหนักเป้า") < 0 && sigOf(RPH, "META").indexOf("sdt-sig-note") < 0, sigOf(RRH, "META"));
t("…locked: that note hides its money too (คือขายออก 7.5% ≈ ฿XXX — no share count)", (function () { var s = sigOf(P.resultsHtml(RR, { filter: "ALL", locked: true }), "META"); return s.indexOf("คือขายออก 7.5% ≈ ฿XXX</span>") >= 0 && s.indexOf("฿750") < 0 && s.indexOf("2.52") < 0 && s.indexOf("หุ้น") < 0; })());
// what the amounts stand on is said in the block, under the two sides (the wording itself: "round five: money in baht")
function capNote(html) { var m = /<p class="sdt-sig-cap">(.*?)<\/p>/.exec(heroOf(html)); return m ? m[1] : ""; }
var RATE = { thb: 34, date: "2026-12-15" };
var RPHF = P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside, fx: RATE });
t("holdings from PM: the block says what its money stands on — AI Portfolio Manager's Portfolio Value × the weight, and the rate behind the share counts — after the two sides",
  capNote(RPHF) === "จำนวนเงิน (฿) = มูลค่าพอร์ตใน AI Portfolio Manager × น้ำหนัก" && heroOf(RPHF).indexOf("sdt-sig-cap") > heroOf(RPHF).indexOf('data-side="buy"'), heroOf(RPHF).slice(-400));
t("…the block has no share count, so its line names no rate (2026-12-18) — the rate stays in the line under the table, where the share counts are",
  heroOf(RPHF).indexOf("USD/THB") < 0 && /<p class="sdt-legend sdt-tnote sdt-money">จำนวนเงิน \(฿\) = มูลค่าพอร์ตใน AI Portfolio Manager × น้ำหนัก · จำนวนหุ้นคิดที่ USD\/THB 34\.00 \(ECB 15 ธ\.ค\.\)<\/p>/.test(RPHF));
t("…locked: the line stays as it is (it holds no amount of the user's) · typed by hand: it names the typed capital instead · no capital, or no signal: no such line in the block",
  capNote(P.resultsHtml(RPM, { filter: "ALL", pm: true, outside: SPL.outside, locked: true, fx: RATE })) === capNote(RPHF) && capNote(P.resultsHtml(RR, { filter: "ALL", fx: RATE })) === "จำนวนเงิน (฿) = เงินทุนทั้งพอร์ตที่กรอก × น้ำหนัก" &&
  capNote(P.resultsHtml(ST.scan({ series: world(scaleSeries), holdings: SPL.holdings, weights: SPL.weights, outside: SPL.outsidePct, capital: null, now: NOW }), { filter: "ALL", pm: true, noMoney: "pm", fx: RATE })) === "" &&
  capNote(P.resultsHtml(noSell, { filter: "ALL", pm: true, fx: RATE })) === "", capNote(P.resultsHtml(RR, { filter: "ALL", fx: RATE })));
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
t("…the row says why, and what happens to the weight: history too short for SMA 225 · not judged yet · weight kept", /ประวัติ 128 วันทำการ ยังไม่ครบ 225 — ยังไม่มี SMA 225 · สัญญาณไม่ครบ ระบบยังไม่ตัดสิน — คงน้ำหนักที่ถือไว้/.test(rowOf(TH, "META")) && rowOf(TH, "META").indexOf("ตัดสินจาก EMA") < 0 && TH.indexOf("ตัดสินจาก EMA") < 0, rowOf(TH, "META"));
t("…its tile: HOLD · 15%, then in plain ink \"สัญญาณไม่ครบ (ประวัติ 128 จาก 225 วัน) — ยังไม่ตัดสิน\"", text(tileOf(TH, "META")).indexOf("HOLD · 15%") >= 0 && /<span class="sdt-tile-s sdt-tile-why">สัญญาณไม่ครบ \(ประวัติ 128 จาก 225 วัน\) — ยังไม่ตัดสิน<\/span>/.test(tileOf(TH, "META")) && /sdt-t-hold sdt-t-unjudged/.test(tileOf(TH, "META")) && /ประวัติ 20 จาก 225 วัน/.test(tileOf(TH, "SPCX")), tileOf(TH, "META"));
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

console.log("== round five: the OK band of a grade — config ==");
// the user, 2026-12-16: "เกรด A ให้อยู่ในช่วง 10-15% ถือว่าโอเค · B 7-10% · C 3-6%" — targets stay 15 / 8 / 5
var DEF_BANDS = [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }];
t("a fresh config carries Model 7C's bands beside the targets: A 15 (10–15) · B 8 (7–10) · C 5 (3–6)", same(P.loadConfig().grades, DEF_BANDS) && same(DEF_GRADES, DEF_BANDS), P.loadConfig().grades);
var OLD5 = page({ storedV2: { capital: 10000, grades: [{ name: "A", cap: 15 }, { name: "B", cap: 8 }, { name: "C", cap: 5 }], gradeOf: DEF_OF, holdings: ["META"], weights: {}, source: "manual" } }).P.loadConfig();
t("what the previous version stored (grades with no band) gets the bands of Model 7C's grades of the same name", same(OLD5.grades, DEF_BANDS), OLD5.grades);
function gradesOf(list) { return P.cleanConfig({ grades: list }).grades; }
t("…a stored target that was changed keeps the default band stretched to hold it: A at 12 → 10–15 · a at 20 → 10–20 · B at 5 → 5–10 · C at 2 → 2–6",
  same(gradesOf([{ name: "A", cap: 12 }]), [{ name: "A", cap: 12, min: 10, max: 15 }]) && same(gradesOf([{ name: "a", cap: 20 }]), [{ name: "a", cap: 20, min: 10, max: 20 }]) &&
  same(gradesOf([{ name: "B", cap: 5 }]), [{ name: "B", cap: 5, min: 5, max: 10 }]) && same(gradesOf([{ name: "C", cap: 2 }]), [{ name: "C", cap: 2, min: 2, max: 6 }]), [gradesOf([{ name: "A", cap: 12 }]), gradesOf([{ name: "B", cap: 5 }])]);
t("…a grade of the user's own (no Model 7C grade of that name) has the target itself as its band: S 20 → 20–20", same(gradesOf([{ name: "S", cap: 20 }]), [{ name: "S", cap: 20, min: 20, max: 20 }]));
t("a stored band is kept when it holds the target (numbers or text): A 15 with 12–18 · S 20 with \"5\"–\"40\"", same(gradesOf([{ name: "A", cap: 15, min: 12, max: 18 }]), [{ name: "A", cap: 15, min: 12, max: 18 }]) && same(gradesOf([{ name: "S", cap: 20, min: "5", max: "40" }]), [{ name: "S", cap: 20, min: 5, max: 40 }]));
t("…a stored bound that is not one is replaced on its own, the other stays: A 15 with min 16 → 10 (max 18 kept) · max 14 → 15 (min 12 kept) · min 0 / \"x\" / max 101 → the defaults",
  same(gradesOf([{ name: "A", cap: 15, min: 16, max: 18 }]), [{ name: "A", cap: 15, min: 10, max: 18 }]) && same(gradesOf([{ name: "A", cap: 15, min: 12, max: 14 }]), [{ name: "A", cap: 15, min: 12, max: 15 }]) &&
  same(gradesOf([{ name: "A", cap: 15, min: 0, max: 101 }]), [{ name: "A", cap: 15, min: 10, max: 15 }]) && same(gradesOf([{ name: "S", cap: 20, min: "x", max: null }]), [{ name: "S", cap: 20, min: 20, max: 20 }]));
t("a band on the edge is a band: min = the target, max = 100", same(gradesOf([{ name: "S", cap: 20, min: 20, max: 100 }]), [{ name: "S", cap: 20, min: 20, max: 100 }]));
t("watchlistOf hands each stock its grade's band along with the target — the engine's own default list when nothing was changed", same(P.watchlistOf(P.cleanConfig(null)), ST.WATCHLIST) && same(P.watchlistOf(P.cleanConfig({ grades: [{ name: "A", cap: 15, min: 12, max: 18 }] }))[0], { ticker: "SPCX", grade: "A", cap: 15, min: 12, max: 18 }));
t("saveConfig stores the band with each grade", (function () { var X = page(); var c = X.P.cleanConfig(null); X.P.saveConfig(c); return same(X.saved().grades, DEF_BANDS); })());

console.log("== round five: band edits ==");
var gb = P.cleanConfig(null);
t("setMin: above 0 and no more than the target (A: 12.5 ✓ · 15 ✓) · 0, text, blank, above the target, a grade that is not there are refused",
  G.setMin(gb, 0, "12.5") === true && gb.grades[0].min === 12.5 && G.setMin(gb, 0, "15") === true && gb.grades[0].min === 15 && G.setMin(gb, 0, "15.01") === false && G.setMin(gb, 0, "0") === false && G.setMin(gb, 0, "abc") === false && G.setMin(gb, 0, "") === false && G.setMin(gb, 9, "5") === false && gb.grades[0].min === 15, gb.grades[0]);
t("setMax: no less than the target and no more than 100 (B: 8 ✓ · 12 ✓ · 100 ✓) · below the target, above 100, text, blank are refused",
  G.setMax(gb, 1, "8") === true && gb.grades[1].max === 8 && G.setMax(gb, 1, "12") === true && G.setMax(gb, 1, "100") === true && gb.grades[1].max === 100 && G.setMax(gb, 1, "7.99") === false && G.setMax(gb, 1, "100.5") === false && G.setMax(gb, 1, "x") === false && G.setMax(gb, 1, "") === false && G.setMax(gb, 9, "50") === false && gb.grades[1].max === 100, gb.grades[1]);
var gs = P.cleanConfig(null);
t("setCap keeps the target inside its band — the band is stretched, never left behind: C (3–6) target 8 → 3–8 · then target 2 → 2–8 · a target inside the band moves nothing (A 12: still 10–15)",
  G.setCap(gs, 2, "8") === true && same(gs.grades[2], { name: "C", cap: 8, min: 3, max: 8 }) && G.setCap(gs, 2, "2") === true && same(gs.grades[2], { name: "C", cap: 2, min: 2, max: 8 }) && G.setCap(gs, 0, "12") === true && same(gs.grades[0], { name: "A", cap: 12, min: 10, max: 15 }), gs.grades);
t("…a refused target changes nothing (band included)", G.setCap(gs, 0, "0") === false && same(gs.grades[0], { name: "A", cap: 12, min: 10, max: 15 }));
t("add: the new grade takes the target AND the band of the one above it", G.add(gs) === true && same(gs.grades[3], { name: "D", cap: 2, min: 2, max: 8 }));
t("reset: Model 7C's targets and bands are back", G.reset(gs) === true && same(gs.grades, DEF_BANDS));

console.log("== round five: the editor shows the band ==");
var ED5 = P.configHtml(P.cleanConfig(null), { editorOpen: true });
t("each grade row has three fields: the target and the two ends of its OK band (A 15 · 10 · 15 / B 8 · 7 · 10 / C 5 · 3 · 6)",
  /น้ำหนักเป้าต่อตัว \(%\)<input class="gc-field sdt-g-cap" data-g="0"[^>]*value="15"/.test(ED5) && /ช่วงโอเค ต่ำสุด \(%\)<input class="gc-field sdt-g-min" data-g="0"[^>]*value="10"/.test(ED5) && /ช่วงโอเค สูงสุด \(%\)<input class="gc-field sdt-g-max" data-g="0"[^>]*value="15"/.test(ED5) &&
  /sdt-g-min" data-g="1"[^>]*value="7"/.test(ED5) && /sdt-g-max" data-g="1"[^>]*value="10"/.test(ED5) && /sdt-g-min" data-g="2"[^>]*value="3"/.test(ED5) && /sdt-g-max" data-g="2"[^>]*value="6"/.test(ED5) && count(ED5, /class="gc-field sdt-g-min"/g) === 3 && count(ED5, /class="gc-field sdt-g-max"/g) === 3, ED5.slice(ED5.indexOf("sdt-ed-grade"), ED5.indexOf("sdt-ed-grade") + 900));
t("…they are number fields, 0–100", /<input class="gc-field sdt-g-min" data-g="0" type="number" min="0" max="100" step="any" inputmode="decimal"/.test(ED5) && /<input class="gc-field sdt-g-max" data-g="0" type="number" min="0" max="100" step="any" inputmode="decimal"/.test(ED5));
t("the section is titled for what it now holds, and says what a target and a band are",
  /<summary>จัดหุ้นที่ติดตาม เกรด น้ำหนักเป้า และช่วงโอเค<\/summary>/.test(ED5) && /น้ำหนักเป้า = น้ำหนักที่หุ้นเข้าใหม่และเติมกลับไปให้ถึง \(REDUCE 50% ลดให้เหลือครึ่งหนึ่งของค่านี้\)/.test(ED5) && /ช่วงโอเค = ถืออยู่ในช่วงนี้ไม่ต้องทำอะไร — ต่ำกว่าช่วงจึงเติมกลับจนถึงน้ำหนักเป้า · สูงกว่าช่วงแค่แจ้ง ไม่มีสัญญาณขาย/.test(ED5), ED5.slice(ED5.indexOf("sdt-ed-help"), ED5.indexOf("sdt-ed-help") + 500));
t("…no \"เพดาน\" (ceiling) left in the editor: with a band that can reach above the target, the target is not one", ED5.indexOf("เพดาน") < 0);
t("the reset button names what comes back: the 19 stocks (round six), targets and bands", /sdt-g-reset">คืนค่าเริ่มต้นของ Model 8 \(หุ้น 19 ตัว · เป้า A 15% · B 8% · C 5% · ช่วงโอเค 10–15 · 7–10 · 3–6\)</.test(ED5));

console.log("== round five: the holdings card — grade headings with the band · the capital in baht ==");
var CFG5 = P.cleanConfig({ capitalThb: 250000, holdings: ["META", "PLTR"], weights: { PLTR: 12 }, source: "manual" });
var HM5 = P.holdingsHtml(CFG5, {});
t("each grade's heading gives its target and its OK band (A เป้า 15% · ช่วงโอเค 10–15% / B 8% · 7–10% / C 5% · 3–6%)",
  /Grade A · เป้า 15% ต่อตัว · ช่วงโอเค 10–15%/.test(text(HM5)) && /Grade B · เป้า 8% ต่อตัว · ช่วงโอเค 7–10%/.test(text(HM5)) && /Grade C · เป้า 5% ต่อตัว · ช่วงโอเค 3–6%/.test(text(HM5)) &&
  /<b class="sdt-gcap" data-g="1">8<\/b>/.test(HM5) && /<b class="sdt-gband" data-g="1">7–10<\/b>/.test(HM5), text(HM5).slice(0, 400));
t("…a band that is a single point is written as that number, not as a range (S 20 → ช่วงโอเค 20%)", /Grade S · เป้า 20% ต่อตัว · ช่วงโอเค 20%/.test(text(P.holdingsHtml(P.cleanConfig({ source: "manual", grades: [{ name: "S", cap: 20 }] }), {}))));
t("กรอกเอง: the capital is typed here, in baht — a number field holding what is stored (250000)", /<label class="sdt-field sdt-cap-f">เงินทุนทั้งพอร์ต \(บาท\)<input class="gc-field" id="sdtCapital" name="capital" type="number" min="0" step="any" inputmode="decimal" value="250000"/.test(HM5), HM5.slice(HM5.indexOf("sdt-cap-f") - 30, HM5.indexOf("sdt-cap-f") + 330));
t("…it is no longer in the config card (which keeps the scan button, the EOD line and the editor)", P.configHtml(CFG5, {}).indexOf("sdtCapital") < 0 && P.configHtml(CFG5, {}).indexOf("Capital") < 0 && /id="sdtScan"/.test(P.configHtml(CFG5, {})) && /id="sdtEditor"/.test(P.configHtml(CFG5, {})));
t("…nothing stored → the field is empty with an example, never a made-up amount", /id="sdtCapital"[^>]*value=""[^>]*placeholder="เช่น 1000000"/.test(P.holdingsHtml(P.cleanConfig({ source: "manual" }), {})));
t("…under the Privacy Lock the amount is not put in the page at all (empty field, a placeholder that says so)", /id="sdtCapital"[^>]*value=""[^>]*placeholder="ล็อกอยู่ — ใส่ค่าใหม่ได้"/.test(P.holdingsHtml(CFG5, { locked: true })) && P.holdingsHtml(CFG5, { locked: true }).indexOf("250000") < 0);
t("a capital stored in dollars by the previous version is NOT read as baht: { capital: 10000 } → no capital (the user types it again, in baht)",
  P.cleanConfig({ capital: 10000 }).capitalThb === null && !("capital" in P.cleanConfig({ capital: 10000 })) && page({ stored: { capital: "25000", holdings: ["META"] } }).P.loadConfig().capitalThb === null && page({ storedV2: { capital: 5000, source: "manual" } }).P.loadConfig().capitalThb === null);
t("capitalThb: a number above 0 (or text that is one) · anything else = none", P.cleanConfig({ capitalThb: "1500000.5" }).capitalThb === 1500000.5 && P.cleanConfig({ capitalThb: 0 }).capitalThb === null && P.cleanConfig({ capitalThb: -1 }).capitalThb === null && P.cleanConfig({ capitalThb: "x" }).capitalThb === null && P.cleanConfig(null).capitalThb === null);
t("saveConfig writes capitalThb — and no dollar `capital` any more", (function () { var X = page(); X.P.saveConfig(X.P.cleanConfig({ capitalThb: 777, capital: 5 })); return X.saved().capitalThb === 777 && !("capital" in X.saved()); })());
// from AI Portfolio Manager: the value the weights are measured against is the capital — shown, never typed
var HP5 = P.holdingsHtml(P.cleanConfig({ capitalThb: 250000 }), { pm: pmState(PV) });
t("จาก AI Portfolio Manager: the card shows the Portfolio Value the amounts are sized from — ฿8,000,000 — and has no capital field (the typed 250,000 is not used, not shown)",
  /<p class="sdt-pm-val">มูลค่าพอร์ตที่ใช้คิดจำนวนเงิน <b>฿8,000,000<\/b> — ฐานเดียวกับน้ำหนัก<\/p>/.test(HP5) && HP5.indexOf("sdtCapital") < 0 && HP5.indexOf("250") < 0, HP5.slice(HP5.indexOf("sdt-pm-val") - 20, HP5.indexOf("sdt-pm-val") + 200));
t("…under the Privacy Lock: ฿XXX — the figure is not in the page", /<p class="sdt-pm-val">มูลค่าพอร์ตที่ใช้คิดจำนวนเงิน <b>฿XXX<\/b>/.test(P.holdingsHtml(P.cleanConfig(null), { pm: pmState(PV), locked: true })) && P.holdingsHtml(P.cleanConfig(null), { pm: pmState(PV), locked: true }).indexOf("8,000,000") < 0);
t("…PM holds stocks with no value at all → the card says the amounts cannot be worked out (weights only)", /<p class="sdt-pm-val">ยังไม่มีมูลค่าใน AI Portfolio Manager — หน้านี้แสดงได้เฉพาะน้ำหนัก \(%\)<\/p>/.test(P.holdingsHtml(P.cleanConfig(null), { pm: pmState(PMX.viewOf([pmRow("META", 0)], null, { now: NOW })) })));
t("…when the read failed the hand-typed holdings are used — and so is the hand-typed capital: its field is there",
  /id="sdtCapital"[^>]*value="250000"/.test(P.holdingsHtml(P.cleanConfig({ capitalThb: 250000 }), { pm: { state: "error", error: "HTTP 500" } })) && /sdt-pm-err/.test(P.holdingsHtml(P.cleanConfig({ capitalThb: 250000 }), { pm: { state: "error", error: "HTTP 500" } })));

console.log("== round five: results — a held stock against its band ==");
// PLTR 12% (A, in 10–15) healthy · AMZN 11% (B, above 7–10) healthy · NVDA 2.5% (C, below 3–6) healthy · LLY 5% (B, below) healthy but ROC < 0 ·
// META 15% held (no weight known) healthy · everything else fails
function bandSeries(tk) { return tk === "PLTR" || tk === "AMZN" || tk === "NVDA" || tk === "META" ? up(1) : tk === "LLY" ? BULL_ROC_NEG() : DOWN(); }
var BRES = ST.scan({ series: world(bandSeries), holdings: ["PLTR", "AMZN", "NVDA", "LLY", "META"], weights: { PLTR: 12, AMZN: 11, NVDA: 2.5, LLY: 5 }, capital: 1000000, fx: 34, now: NOW });
var FX34 = { thb: 34, date: "2026-12-15" };
var BH = P.resultsHtml(BRES, { filter: "ALL", locked: false, fx: FX34 });
t("fixture: PLTR in · AMZN above · NVDA below + topped up (2.5% → 5%) · LLY below, not topped up · META counted at its target", rowB("PLTR").band === "in" && rowB("AMZN").band === "above" && rowB("NVDA").band === "below" && rowB("NVDA").weight === 5 && rowB("LLY").band === "below" && rowB("LLY").weight === 5 && rowB("META").heldWeight === null, BRES.rows.filter(function (r) { return r.held; }).map(function (r) { return r.ticker + ":" + r.band + ":" + r.weight; }));
function rowB(tk) { return BRES.rows.filter(function (r) { return r.ticker === tk; })[0]; }
t("inside the band (PLTR 12% of 10–15): a plain HOLD row that says so — ถืออยู่ 12% อยู่ในช่วงโอเค 10–15% — and nothing to buy or sell", /sdt-badge sdt-b-hold">HOLD</.test(rowOf(BH, "PLTR")) && text(rowOf(BH, "PLTR")).indexOf("ถืออยู่ 12% อยู่ในช่วงโอเค 10–15%") >= 0 && rowOf(BH, "PLTR").indexOf("เติมกลับ") < 0 && rowOf(BH, "PLTR").indexOf("ซื้อเพิ่ม") < 0 && sigOf(BH, "PLTR") === "", rowOf(BH, "PLTR"));
t("…its tile: HOLD · 12% · ในช่วงโอเค", text(tileOf(BH, "PLTR")).indexOf("HOLD · 12% · ในช่วงโอเค") >= 0 && tileOf(BH, "PLTR").indexOf("sdt-t-above") < 0, tileOf(BH, "PLTR"));
t("above the band (AMZN 11% of 7–10): still HOLD, the row says it is above and that there is no sell signal — ถืออยู่ 11% เกินช่วงโอเค 7–10% — ไม่มีสัญญาณขาย",
  /sdt-badge sdt-b-hold">HOLD</.test(rowOf(BH, "AMZN")) && text(rowOf(BH, "AMZN")).indexOf("ถืออยู่ 11% เกินช่วงโอเค 7–10% — ไม่มีสัญญาณขาย") >= 0 && /class="sdt-row sdt-hold sdt-above"/.test(rowOf(BH, "AMZN")) && rowOf(BH, "AMZN").indexOf("ขายออก") < 0 && sigOf(BH, "AMZN") === "", rowOf(BH, "AMZN"));
t("…its tile is marked and says by how much it may weigh: HOLD · 11% · เกินช่วง 7–10%", text(tileOf(BH, "AMZN")).indexOf("HOLD · 11% · เกินช่วง 7–10%") >= 0 && /class="sdt-tile sdt-t-hold sdt-t-above"/.test(tileOf(BH, "AMZN")), tileOf(BH, "AMZN"));
function aboveOf(html) { var m = /<p class="sdt-sig-above">(.*?)<\/p>/.exec(heroOf(html)); return m ? m[1] : ""; }
t("…and the signals block names it, quietly, under the two sides — told, not ordered: ถือเกินช่วงโอเคของเกรด (ไม่มีสัญญาณขาย): AMZN 11% (ช่วง 7–10%)",
  aboveOf(BH) === "ถือเกินช่วงโอเคของเกรด (ไม่มีสัญญาณขาย): <b>AMZN</b> 11% (ช่วง 7–10%)" && sideOf(BH, "sell").indexOf("AMZN") < 0 && /data-count="SELL">0</.test(BH), heroOf(BH).slice(-400));
t("below the band and passing (NVDA 2.5% of 3–6): topped up to the TARGET — the signal says why and how far: ซื้อเพิ่ม 2.5% ≈ ฿25,000 · … หุ้น → เป็น 5% · ถืออยู่ 2.5% ต่ำกว่าช่วงโอเค 3–6%",
  sigOf(BH, "NVDA").indexOf("ซื้อเพิ่ม 2.5% ≈ ฿25,000 → เป็น 5%") >= 0 && text(rowOf(BH, "NVDA")).indexOf("ซื้อเพิ่ม 2.5% ≈ ฿25,000 · " + (Math.round(25000 / (388 * 34) * 100) / 100) + " หุ้น") >= 0 && sigOf(BH, "NVDA").indexOf("ผ่านครบ 3 เงื่อนไข · ถืออยู่ 2.5% ต่ำกว่าช่วงโอเค 3–6%") >= 0 && text(rowOf(BH, "NVDA")).indexOf("เติมกลับจาก 2.5% เป็น 5% (ต่ำกว่าช่วงโอเค 3–6%)") >= 0, sigOf(BH, "NVDA"));
t("below the band but ROC 3M ≤ 0 (LLY 5% of 7–10): HOLD, and the row says what is missing — ถืออยู่ 5% ต่ำกว่าช่วงโอเค 7–10% · ยังไม่เติมกลับ — ROC 3M ≤ 0 · tile: HOLD · 5% · ต่ำกว่าช่วง 7–10%",
  text(rowOf(BH, "LLY")).indexOf("ถืออยู่ 5% ต่ำกว่าช่วงโอเค 7–10% · ยังไม่เติมกลับ — ROC 3M ≤ 0") >= 0 && text(tileOf(BH, "LLY")).indexOf("HOLD · 5% · ต่ำกว่าช่วง 7–10%") >= 0 && sigOf(BH, "LLY") === "", [rowOf(BH, "LLY"), tileOf(BH, "LLY")]);
t("no weight known (META): counted at its target, and the row says so in the new words — ไม่ได้กรอกน้ำหนักที่ถือ — นับตามน้ำหนักเป้า 15% · no band claim on row or tile", text(rowOf(BH, "META")).indexOf("ไม่ได้กรอกน้ำหนักที่ถือ — นับตามน้ำหนักเป้า 15%") >= 0 && rowOf(BH, "META").indexOf("ช่วงโอเค") < 0 && text(tileOf(BH, "META")).indexOf("ช่วง") < 0, rowOf(BH, "META"));
t("a day with nothing above its band has no such line (the demo)", aboveOf(RH) === "" && heroOf(RH).indexOf("sdt-sig-above") < 0);
// nothing to trade, one stock above its band: the quiet block still names it
var ARES = ST.scan({ series: world(function (tk) { return tk === "AMZN" ? up(1) : DOWN(); }), holdings: ["AMZN"], weights: { AMZN: 11 }, capital: 1000000, fx: 34, now: NOW });
t("…on a day with no signal at all the quiet block still names the stock above its band", /sdt-sig-quiet/.test(heroOf(P.resultsHtml(ARES, { fx: FX34 })).slice(0, 120)) && aboveOf(P.resultsHtml(ARES, { fx: FX34 })).indexOf("<b>AMZN</b> 11% (ช่วง 7–10%)") > 0, heroOf(P.resultsHtml(ARES, { fx: FX34 })));
// a band that is one point (a watchlist without bands — a grade of the user's own)
var PRES = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? BULL_ROC_NEG() : DOWN(); }), holdings: ["PLTR"], weights: { PLTR: 12 }, capital: 1000000, fx: 34, now: NOW, watchlist: ST.WATCHLIST.map(function (w) { return { ticker: w.ticker, grade: w.grade, cap: w.cap }; }) });
t("a one-point band is written as one number: ถืออยู่ 12% ต่ำกว่าช่วงโอเค 15%", text(rowOf(P.resultsHtml(PRES, { fx: FX34 }), "PLTR")).indexOf("ถืออยู่ 12% ต่ำกว่าช่วงโอเค 15% · ยังไม่เติมกลับ — ROC 3M ≤ 0") >= 0, rowOf(P.resultsHtml(PRES, { fx: FX34 }), "PLTR"));
t("REDUCE 50% speaks of the target, not of a ceiling: ลดจาก 12% เหลือ 7.5% (ครึ่งหนึ่งของน้ำหนักเป้า 15%)", (function () {
  var r = ST.scan({ series: world(function (tk) { return tk === "PLTR" ? EMA_BEAR_ABOVE() : DOWN(); }), holdings: ["PLTR"], weights: { PLTR: 12 }, capital: 1000000, fx: 34, now: NOW });
  var h = P.resultsHtml(r, { fx: FX34 });
  return text(rowOf(h, "PLTR")).indexOf("ลดจาก 12% เหลือ 7.5% (ครึ่งหนึ่งของน้ำหนักเป้า 15%)") >= 0 && h.indexOf("เพดาน") < 0;
})());
// held, not judged (128 bars: no SMA 200), the weight known: where it stands against the band is a fact and is said — and
// nothing more. No condition was judged, so there is no "not topped up because…" and no "no sell signal" to report.
var URES = ST.scan({ series: world(function (tk) { return tk === "PLTR" || tk === "SPCX" || tk === "META" ? SHORT_UP() : DOWN(); }), holdings: ["PLTR", "SPCX", "META"], weights: { PLTR: 12, SPCX: 5, META: 20 }, capital: 1000000, fx: 34, now: NOW });
var UBH = P.resultsHtml(URES, { fx: FX34 });
t("held and not judged, the weight known — inside the band (PLTR 12%): the row says both — not judged · ถืออยู่ 12% อยู่ในช่วงโอเค 10–15% — and the tile too",
  /sdt-b-hold">HOLD · สัญญาณไม่ครบ</.test(rowOf(UBH, "PLTR")) && rowOf(UBH, "PLTR").indexOf("<span>ถืออยู่ 12% อยู่ในช่วงโอเค 10–15%</span>") >= 0 && text(tileOf(UBH, "PLTR")).indexOf("HOLD · 12% · ในช่วงโอเค") >= 0, [rowOf(UBH, "PLTR"), tileOf(UBH, "PLTR")]);
t("…below the band (SPCX 5%): said, with no reason given for not topping up — no condition was judged · the weight is kept",
  rowOf(UBH, "SPCX").indexOf("<span>ถืออยู่ 5% ต่ำกว่าช่วงโอเค 10–15%</span>") >= 0 && rowOf(UBH, "SPCX").indexOf("เติมกลับ") < 0 && rowOf(UBH, "SPCX").indexOf("ROC 3M ≤ 0") < 0 && rowIn(URES, "SPCX").weight === 5 && sigOf(UBH, "SPCX") === "", rowOf(UBH, "SPCX"));
t("…above the band (META 20%): said as a fact, WITHOUT \"no sell signal\" — nothing was judged, so that would read as an all-clear · not marked or listed as a judged stock above its band: it stands in the not-judged line",
  rowOf(UBH, "META").indexOf("<span>ถืออยู่ 20% เกินช่วงโอเค 10–15%</span>") >= 0 && rowOf(UBH, "META").indexOf("ไม่มีสัญญาณขาย") < 0 && rowOf(UBH, "META").indexOf("sdt-above") < 0 && tileOf(UBH, "META").indexOf("sdt-t-above") < 0 && text(tileOf(UBH, "META")).indexOf("HOLD · 20% · เกินช่วง 10–15%") >= 0 &&
  aboveOf(UBH) === "" && unjOf(UBH).indexOf("<b>META</b>") > 0 && /class="sdt-row sdt-hold sdt-unjudged"/.test(rowOf(UBH, "META")), [rowOf(UBH, "META"), tileOf(UBH, "META"), aboveOf(UBH)]);
// a stock above its band that DOES have a sell signal (REDUCE 50% · SELL): the "above the band — no sell signal" marker and
// line are for a HOLD only — on these they would contradict the signal beside them
var SRES = ST.scan({ series: world(function (tk) { return tk === "META" ? EMA_BEAR_ABOVE() : DOWN(); }), holdings: ["META", "PLTR"], weights: { META: 20, PLTR: 18 }, capital: 1000000, fx: 34, now: NOW });
var SBH = P.resultsHtml(SRES, { fx: FX34 });
t("a REDUCE 50% (META 20%) and a SELL (PLTR 18%) that weigh more than their band are not marked, and not listed, as \"above the band — no sell signal\": they have one",
  rowIn(SRES, "META").action === "REDUCE" && rowIn(SRES, "META").band === "above" && rowIn(SRES, "PLTR").action === "SELL" && rowIn(SRES, "PLTR").band === "above" &&
  rowOf(SBH, "META").indexOf("sdt-above") < 0 && rowOf(SBH, "PLTR").indexOf("sdt-above") < 0 && tileOf(SBH, "META").indexOf("sdt-t-above") < 0 && tileOf(SBH, "PLTR").indexOf("sdt-t-above") < 0 &&
  aboveOf(SBH) === "" && SBH.indexOf("sdt-sig-above") < 0 && sigOf(SBH, "META").indexOf("ขายออก 12.5%") >= 0 && sigOf(SBH, "PLTR").indexOf("ขายทั้งหมด 18%") >= 0, [rowOf(SBH, "META").slice(0, 200), aboveOf(SBH)]);
t("no \"เพดาน\" anywhere in the results or the holdings card any more", BH.indexOf("เพดาน") < 0 && HM5.indexOf("เพดาน") < 0 && HP5.indexOf("เพดาน") < 0 && P.resultsHtml(RES, { fx: FX34 }).indexOf("เพดาน") < 0);

console.log("== round five: money in baht ==");
var MRES = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: 1000000, fx: 34, now: NOW });
var MH = P.resultsHtml(MRES, { filter: "ALL", locked: false, fx: FX34 });
t("the cards are in baht, whole baht: now invested 30% = ฿300,000 · cash 70% = ฿700,000 → after today's signals 35% = ฿350,000 · 65% = ฿650,000",
  card(MH, "invested").amt === "฿300,000" && card(MH, "cash").amt === "฿700,000" && card(MH, "invested").after === "35.0%" && card(MH, "invested").afterAmt === "฿350,000" && card(MH, "cash").after === "65.0%" && card(MH, "cash").afterAmt === "฿650,000", MH.slice(MH.indexOf("sdt-summary"), MH.indexOf("sdt-summary") + 600));
t("the table's money column is baht (Target Allocation (฿)) · the price column stays dollars (Close ($))", /<th class="gc-cell-num">Target Allocation \(฿\)<\/th>/.test(MH) && /<th class="gc-cell-num">Close \(\$\)<\/th>/.test(MH) && MH.indexOf("Target Allocation ($)") < 0);
t("SHOP BUY 15%: the row's ฿150,000 · its card ซื้อ 15% ≈ ฿150,000 (no share count) · the close itself stays $676.00",
  /<td class="gc-cell-num">฿150,000<\/td>$/.test(rowOf(MH, "SHOP")) && sigOf(MH, "SHOP").indexOf('<span class="sdt-sig-amt">ซื้อ 15% ≈ ฿150,000</span>') >= 0 && rowOf(MH, "SHOP").indexOf(">$676.00<") > 0, [rowOf(MH, "SHOP"), sigOf(MH, "SHOP")]);
t("…the only dollar signs left in the results are closing prices (one per row with a price) and the Close ($) heading", count(MH, /\$/g) === count(MH, /<td class="gc-cell-num">\$[\d,]+\.\d\d<\/td>/g) + 1 && count(MH, /<td class="gc-cell-num">\$[\d,]+\.\d\d<\/td>/g) === 18, count(MH, /\$/g));
t("satang are not shown: ฿1,234.56 reads ฿1,235", (function () { var r = ST.scan({ series: world(demoSeries), holdings: [], capital: 8230.4, fx: 34, now: NOW }); return P.resultsHtml(r, { fx: FX34 }).indexOf(">฿1,235<") > 0; })());
t("handed a rate that is not one (0 · text · none) the results say there is no rate — never \"USD/THB 0.00\", never a text printed as a rate",
  [{ thb: 0, date: "2026-12-15" }, { thb: "34", date: "2026-12-15" }, null].every(function (fx) { var h = P.resultsHtml(MRES, { fx: fx }); return h.indexOf("ดึงอัตราแลกเปลี่ยน USD/THB ไม่ได้ — ยังไม่มีจำนวนหุ้น") > 0 && h.indexOf("USD/THB 0") < 0 && h.indexOf("USD/THB 34") < 0; }));
function noteOf(html, cls) { var m = new RegExp('<p class="' + cls + '">(.*?)</p>').exec(html); return m ? m[1] : null; }
t("where the money comes from is said beside the signals — typed capital: จำนวนเงิน (฿) = เงินทุนทั้งพอร์ตที่กรอก × น้ำหนัก (no rate: the block has no share count since 2026-12-18)",
  noteOf(MH, "sdt-sig-cap") === "จำนวนเงิน (฿) = เงินทุนทั้งพอร์ตที่กรอก × น้ำหนัก", noteOf(MH, "sdt-sig-cap"));
t("…from AI Portfolio Manager: จำนวนเงิน (฿) = มูลค่าพอร์ตใน AI Portfolio Manager × น้ำหนัก", noteOf(P.resultsHtml(MRES, { pm: true, fx: FX34 }), "sdt-sig-cap") === "จำนวนเงิน (฿) = มูลค่าพอร์ตใน AI Portfolio Manager × น้ำหนัก", noteOf(P.resultsHtml(MRES, { pm: true, fx: FX34 }), "sdt-sig-cap"));
t("…under the table the same line goes on to the rate behind the share counts there (· จำนวนหุ้นคิดที่ USD/THB 34.00 (ECB 15 ธ.ค.)) — on a day with no signal too",
  noteOf(MH, "sdt-legend sdt-tnote sdt-money") === noteOf(MH, "sdt-sig-cap") + " · จำนวนหุ้นคิดที่ USD/THB 34.00 (ECB 15 ธ.ค.)" && noteOf(P.resultsHtml(ARES, { fx: FX34 }), "sdt-legend sdt-tnote sdt-money") !== null && heroOf(P.resultsHtml(ARES, { fx: FX34 })).indexOf("sdt-sig-cap") < 0, noteOf(MH, "sdt-legend sdt-tnote sdt-money"));
var NFX = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: 1000000, fx: null, now: NOW });
var NFH = P.resultsHtml(NFX, { filter: "ALL", fx: null });
t("no exchange rate: the baht amounts are still there (SHOP ฿150,000), the card has no share count, and the line says why — ดึงอัตราแลกเปลี่ยน USD/THB ไม่ได้ — ยังไม่มีจำนวนหุ้น",
  /<td class="gc-cell-num">฿150,000<\/td><\/tr>/.test(rowOf(NFH, "SHOP") + "</tr>") && sigOf(NFH, "SHOP").indexOf("ซื้อ 15% ≈ ฿150,000<") >= 0 && sigOf(NFH, "SHOP").indexOf("หุ้น") < 0 &&
  noteOf(NFH, "sdt-legend sdt-tnote sdt-money") === "จำนวนเงิน (฿) = เงินทุนทั้งพอร์ตที่กรอก × น้ำหนัก · ดึงอัตราแลกเปลี่ยน USD/THB ไม่ได้ — ยังไม่มีจำนวนหุ้น", [rowOf(NFH, "SHOP"), noteOf(NFH, "sdt-legend sdt-tnote sdt-money")]);
t("a rate with no date is shown without one: USD/THB 34.50", noteOf(P.resultsHtml(MRES, { fx: { thb: 34.5, date: null } }), "sdt-legend sdt-tnote sdt-money").indexOf("จำนวนหุ้นคิดที่ USD/THB 34.50") > 0 && noteOf(P.resultsHtml(MRES, { fx: { thb: 34.5, date: null } }), "sdt-legend sdt-tnote sdt-money").indexOf("ECB") < 0);
// the rate line is how the user checks a share count by hand: baht ÷ USD/THB ÷ Close ($). Real ECB rates have 3 decimals
// (frankfurter, 2 Dec 2026: 34.055) — printed to 2 ("34.05") the check misses on a big count (651.67 vs 651.57)
// (2026-12-18: the signal tiles name no share count any more — the check is made on a table note that does: PLTR's เติมกลับ)
var R3 = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], weights: { PLTR: 7.5 }, capital: 100000000, fx: 34.055, now: NOW });
var H3 = P.resultsHtml(R3, { fx: { thb: 34.055, date: "2026-12-02" } });
var rate3 = (/USD\/THB ([0-9.,]+)/.exec(noteOf(H3, "sdt-legend sdt-tnote sdt-money") || "") || [])[1];
var c3 = []; rowOf(H3, "PLTR").replace(/<td[^>]*>([\s\S]*?)<\/td>/g, function (m, c) { c3.push(c.replace(/<[^>]+>/g, "")); });
var m3 = /ซื้อเพิ่ม [\d.]+% ≈ ฿([\d,]+) · ([\d,.]+) หุ้น/.exec(text(rowOf(H3, "PLTR"))) || [];
var byHand3 = Math.round(Number(String(m3[1]).replace(/,/g, "")) / Number(rate3) / Number(c3[3].replace(/[$,]/g, "")) * 100) / 100;
t("the rate is printed as the share counts used it — USD/THB 34.055 (not 34.05) — so PLTR's ซื้อเพิ่ม ฿ ÷ that rate ÷ Close ($), worked by hand from the page, is the share count in its note",
  rate3 === "34.055" && !!m3[2] && byHand3 === Number(String(m3[2]).replace(/,/g, "")) && byHand3 === Math.abs(rowIn(R3, "PLTR").deltaShares), [rate3, m3[1], c3[3], m3[2], byHand3]);
t("…a rate with more decimals keeps them (32.4567) · a round one still reads with two (34 → 34.00)",
  noteOf(P.resultsHtml(MRES, { fx: { thb: 32.4567, date: null } }), "sdt-legend sdt-tnote sdt-money").indexOf("USD/THB 32.4567") > 0 && noteOf(MH, "sdt-legend sdt-tnote sdt-money").indexOf("USD/THB 34.00 ") > 0);
var NOCAP = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], capital: null, fx: 34, now: NOW });
t("no money to size with — typed: the page asks for the capital, in baht, where it is typed · no money line, no ฿ figure",
  /<p class="sdt-warn">กรอกเงินทุนทั้งพอร์ต \(บาท\) ที่ Current Holdings เพื่อดูจำนวนเงินและจำนวนหุ้น — ตอนนี้แสดงเฉพาะน้ำหนัก \(%\)<\/p>/.test(P.resultsHtml(NOCAP, { noMoney: "manual", fx: FX34 })) && P.resultsHtml(NOCAP, { noMoney: "manual", fx: FX34 }).indexOf("sdt-sig-cap") < 0 && !/฿[\d,]/.test(P.resultsHtml(NOCAP, { noMoney: "manual", fx: FX34 })), P.resultsHtml(NOCAP, { noMoney: "manual", fx: FX34 }).slice(0, 300));
t("…from AI Portfolio Manager: it says that page has no value yet", /<p class="sdt-warn">AI Portfolio Manager ยังไม่มีมูลค่าของหุ้นต่างประเทศ — ตอนนี้แสดงเฉพาะน้ำหนัก \(%\)<\/p>/.test(P.resultsHtml(NOCAP, { pm: true, noMoney: "pm", fx: FX34 })));
t("…with money there is no such line", MH.indexOf("ตอนนี้แสดงเฉพาะน้ำหนัก") < 0);
var MLOCK = P.resultsHtml(MRES, { filter: "ALL", locked: true, fx: FX34 });
t("Privacy Lock: every baht amount reads ฿XXX and every share count XXX — no amount is in the page (350,000 · 650,000 · 150,000 · 6.53)", MLOCK.indexOf("฿XXX") > 0 && !/฿[\d,]/.test(MLOCK) && MLOCK.indexOf("350,000") < 0 && MLOCK.indexOf("650,000") < 0 && MLOCK.indexOf("150,000") < 0 && /<td class="gc-cell-num">฿XXX<\/td>$/.test(rowOf(MLOCK, "SHOP")) && rowOf(MLOCK, "SHOP").indexOf("6.53") < 0 && sigOf(MLOCK, "SHOP").indexOf('<span class="sdt-sig-amt">ซื้อ 15% ≈ ฿XXX</span>') >= 0 && rowOf(MLOCK, "SHOP").indexOf(">$676.00<") > 0, rowOf(MLOCK, "SHOP"));
var PVJ = require(path.join(PUB, "privacy.js"));
t("…privacy.js's own masker agrees with the page: it hides an unlocked ฿ amount, and leaves the rate line alone (USD/THB 34.00 is market data, not the user's money)",
  PVJ.maskText("ซื้อ 15% ≈ ฿150,000 · 6.53 หุ้น").indexOf("150,000") < 0 && PVJ.maskText(noteOf(MH, "sdt-sig-cap")) === noteOf(MH, "sdt-sig-cap") && PVJ.maskText("เงินทุนทั้งพอร์ต (บาท)") === "เงินทุนทั้งพอร์ต (บาท)");
t("no ฿ inside a title or an aria-label anywhere (a tooltip is not masked by the lock)", [MH, BH, HM5, HP5, ED5].every(function (h) { return !/(?:title|aria-label)="[^"]*฿/.test(h); }));
t("the outside row is in baht too (PM: QQQM 37.5% of ฿1,000,000 = ฿375,000)", (function () {
  var r = ST.scan({ series: world(demoSeries), holdings: ["META", "PLTR"], weights: { META: 18.75, PLTR: 11.25 }, outside: 37.5, capital: 1000000, fx: 34, now: NOW });
  var h = P.resultsHtml(r, { pm: true, fx: FX34, outside: [{ ticker: "QQQM", weightPct: 37.5 }] });
  return /class="sdt-row sdt-outside"[\s\S]*?>37\.5%<\/td><td class="gc-cell-num">฿375,000<\/td>/.test(h);
})());

(async function () {
  console.log("== loading: 19 series through the site's own /api/ohlc ==");
  var L = page({ series: holdSeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] } });
  var root = new Root();
  L.doc.rootEl = root;
  t("before the page runs there is no #sdtConfig / #sdtHoldings / #sdtResults (the page must put them there itself)", root.querySelector("#sdtConfig") === null && root.querySelector("#sdtHoldings") === null && root.querySelector("#sdtResults") === null);
  await L.P.load(root);
  t("first load mounts the alert banner (round six), the two-sets warning slot (2026-12-18), the config bar, the holdings card, the results, the real-trades card and its form slot (round seven) (in that order) and the rules — once", root.mounts === 1 && same(root.boxes.map(function (b) { return b.id; }), ["sdtAlert", "sdtSync", "sdtConfig", "sdtHoldings", "sdtResults", "sdtTrades", "sdtTrForm"]) && /<details class="[^"]*sdt-rules/.test(root.innerHTML), [root.mounts, root.boxes.map(function (b) { return b.id; })]);
  t("20 requests, one per ticker + QQQ (the half lot's market filter), to /api/ohlc with 800 days (SMA 225 + room for the half lot's cross)", L.calls.length === 20 && ALL.concat(["QQQ"]).every(function (tk) { return L.calls.indexOf("/api/ohlc?symbol=" + tk + "&days=800") >= 0; }), L.calls.slice(0, 3));
  t("…and, the holdings being typed by hand, AI Portfolio Manager is not asked anything", L.pmCalls.length === 0 && /data-src="manual" aria-pressed="true"/.test(holdingsOf(root)) && root.querySelector("#sdtHoldings").draws === 1, L.pmCalls);
  var res = resultsOf(root);
  t("after loading: the table is drawn with the stored holdings applied (META SELL · PLTR HOLD) and the EOD date shows, with when it was scanned", /sdt-b-sell">SELL</.test(rowOf(res, "META")) && /sdt-b-hold">HOLD</.test(rowOf(res, "PLTR")) && /<b>14 ธ\.ค\. 2569<\/b> · สแกนเมื่อ [^<]+ น\./.test(asofOf(root)), asofOf(root));
  t("…the config card was built once — the scan finishing rewrote the button and the date in place", root.querySelector("#sdtConfig").draws === 1 && root.querySelector("#sdtScan").disabled === false && root.querySelector("#sdtScan").textContent === "Refresh / Scan Signals", [root.querySelector("#sdtConfig").draws, root.querySelector("#sdtScan").textContent]);
  t("…the signals block comes first, then the cards, then the board, then the table", res.indexOf("sdt-signals") < res.indexOf("sdt-summary") && res.indexOf("sdt-summary") < res.indexOf("sdt-board") && sigOf(res, "META").indexOf("ขายทั้งหมดที่ถืออยู่") >= 0 && res.indexOf('class="gc-card gc-neutral sdt-card sdt-board"') > 0 && res.indexOf("sdt-board") < res.indexOf("<table") && count(res, /data-board="/g) === 19);
  t("one ticker failing (CBRS 502) does not break the page — its row says no data and a line names it", rowOf(res, "CBRS").indexOf("ไม่มีข้อมูลราคา") >= 0 && /โหลดราคาไม่ได้ 1 ตัว[^<]*CBRS/.test(res));
  var rulesAt = root.innerHTML.indexOf('<details class="gc-card gc-neutral sdt-card sdt-rules"'), rules = rulesAt < 0 ? "" : text(root.innerHTML.slice(rulesAt));
  t("the rules card is titled Scale Out 50% and states the three rules for a held stock: SELL on Close ≤ SMA 225 · REDUCE 50% on EMA 12 ≤ EMA 26 above it · HOLD otherwise",
    /กติกาของ Model 8 \(Daily EOD \+ Scale Out 50% \+ ครึ่งไม้\)/.test(rules) && /SELL เมื่อ Close ≤ SMA 225 — ขายออกทั้งหมด/.test(rules) && /REDUCE 50% เมื่อ EMA 12 ≤ EMA 26 แต่ Close ยังเหนือ SMA 225 — ลดให้เหลือครึ่งหนึ่งของน้ำหนักเป้า/.test(rules) && /HOLD เมื่อ EMA 12 &gt; EMA 26 และ Close &gt; SMA 225/.test(rules), rules.slice(0, 700));
  t("…and the top-up: a HOLD below its grade's OK band, all three conditions, cash left — up to the grade's target or what the cash allows · BEFORE any new entry, whatever its grade (the user's rule: a stock already held is filled first)",
    /เติมกลับ:[^:]*ถือต่ำกว่าช่วงโอเคของเกรด[^:]*EMA 12 &gt; EMA 26[^:]*Close &gt; SMA 225[^:]*ROC 63 วัน &gt; 0[^:]*จะได้เติมจนถึงน้ำหนักเป้าของเกรด หรือเท่าที่เงินเหลือ[^:]*ได้เติมก่อนหุ้นเข้าใหม่เสมอ ไม่ว่าเกรดไหน/.test(rules) && rules.indexOf("คิวเดียวกับหุ้นเข้าใหม่") < 0 && /เข้าใหม่:[^:]*หลังเติมกลับหุ้นที่ถืออยู่แล้ว/.test(rules), rules.slice(0, 1600));
  t("…where the holdings come from: AI Portfolio Manager by default, read only, the weight on that page's own base · what is held outside the watchlist gets no signal and is not cash · SGOV is cash · typed by hand when chosen or when PM cannot be read",
    /ที่มาของหุ้นที่ถือ:[^:]*AI Portfolio Manager[^:]*อ่านอย่างเดียว[^:]*น้ำหนัก = มูลค่าที่ถือ ÷ \(หุ้นต่างประเทศที่ถือ \+ เงินสดรอซื้อ\)[^:]*นอก watchlist ไม่มีสัญญาณและไม่นับเป็นเงินสด[^:]*SGOV นับเป็นเงินสด[^:]*กรอกเอง/.test(rules), rules.slice(rules.indexOf("ที่มาของหุ้นที่ถือ"), rules.indexOf("ที่มาของหุ้นที่ถือ") + 500));
  t("…a held stock whose signals are not complete is not judged: HOLD · สัญญาณไม่ครบ, weight kept, no SELL / REDUCE 50% / top-up — the old \"judged on EMA alone\" is gone from the rules and from the page",
    /ถ้าถืออยู่ ระบบยังไม่ตัดสิน[^:]*“HOLD · สัญญาณไม่ครบ”[^:]*คงน้ำหนักเดิม[^:]*ไม่ขึ้น SELL ไม่ขึ้น REDUCE 50% และไม่เติมกลับ/.test(rules) && rules.indexOf("ตัดสินจาก EMA") < 0 && read("system-daily-trading-page.js").indexOf("ตัดสินจาก EMA") < 0, rules.slice(rules.indexOf("ข้อมูล:"), rules.indexOf("ข้อมูล:") + 600));

  t("…the cash line gives a REDUCE 50%'s target as it is computed: half the grade's target weight — or what is held, when that is less", /REDUCE 50% = ครึ่งหนึ่งของน้ำหนักเป้า หรือเท่าที่ถืออยู่ถ้าน้อยกว่านั้น/.test(rules) && /ถ้าน้ำหนักที่ถือรวมกันเกิน 100% หน้าจะเตือน/.test(rules), rules.slice(rules.indexOf("เงินที่เหลือ"), rules.indexOf("เงินที่เหลือ") + 400));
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
  t("the capital field (in the holdings card, baht) shows the stored 10000 — SHOP's 15% is ฿1,500", cap.value === "10000" && holdingsOf(root).indexOf('id="sdtCapital"') > 0 && rowOf(resultsOf(root), "SHOP").indexOf("฿1,500") >= 0, rowOf(resultsOf(root), "SHOP"));
  cap.value = "20000"; cap.fire("input");
  t("type 20000 → saved · SHOP's 15% is now ฿3,000 · the field keeps what was typed", L.saved().capitalThb === 20000 && rowOf(resultsOf(root), "SHOP").indexOf("฿3,000") >= 0 && cap.value === "20000" && root.querySelector("#sdtCapital") === cap, rowOf(resultsOf(root), "SHOP"));
  cap.fire("change");
  t("…leaving the field (unlocked) changes nothing: still 20000 on screen and in store", cap.value === "20000" && L.saved().capitalThb === 20000);
  cap.value = ""; cap.fire("input");
  t("clear the field → a line asks for the capital · no baht figures · the saved 20000 is not thrown away", /กรอกเงินทุน/.test(resultsOf(root)) && rowOf(resultsOf(root), "SHOP").indexOf("฿3,000") < 0 && !/฿[\d,]/.test(resultsOf(root)) && L.saved().capitalThb === 20000);
  cap.value = "20000"; cap.fire("input");
  pick(root, ".sdt-filter", "data-filter", "BUY").fire("click");
  t("tap the BUY filter → only the 2 BUY rows, BUY pressed", count(resultsOf(root), /<tr class="sdt-row /g) === 2 && /data-filter="BUY" aria-pressed="true"/.test(resultsOf(root)), count(resultsOf(root), /<tr class="sdt-row /g));
  pick(root, ".sdt-filter", "data-filter", "ALL").fire("click");
  t("tap ทั้งหมด → all 19 + the cash row are back", count(resultsOf(root), /<tr class="sdt-row /g) === 20);
  L.lock.on = true; L.fire("portfolio-privacy-changed");
  t("lock → the money cells turn to ฿XXX and the capital field goes blank (20000 is in neither card)", resultsOf(root).indexOf("฿3,000") < 0 && resultsOf(root).indexOf("฿XXX") >= 0 && root.querySelector("#sdtCapital").value === "" && configOf(root).indexOf("20000") < 0 && holdingsOf(root).indexOf("20000") < 0);
  L.lock.on = false; L.fire("portfolio-privacy-changed");
  t("unlock → the figures and the capital come back", rowOf(resultsOf(root), "SHOP").indexOf("฿3,000") >= 0 && root.querySelector("#sdtCapital").value === "20000");
  t("after all those redraws every button still has exactly one click handler", root.querySelectorAll(".sdt-tk").length === 19 && root.querySelectorAll(".sdt-tk").every(function (b) { return (b.listeners.click || []).length === 1; }) && root.querySelectorAll(".sdt-filter").length === 9 && root.querySelectorAll(".sdt-filter").every(function (b) { return (b.listeners.click || []).length === 1; }) && (root.querySelector("#sdtScan").listeners.click || []).length === 1 &&
    root.querySelectorAll(".sdt-src").length === 2 && root.querySelectorAll(".sdt-src").every(function (b) { return (b.listeners.click || []).length === 1; }));
  t("none of this fetched anything again (still 20 requests, none to AI Portfolio Manager)", L.calls.length === 20 && L.pmCalls.length === 0);

  console.log("== using the page: the weight really held ==");
  cap = root.querySelector("#sdtCapital"); cap.value = "10000"; cap.fire("input");
  cfgDraws = cfgBox.draws; holdDraws = holdBox.draws;
  function wField(tk) { return pick(root, ".sdt-w", "data-tk", tk); }
  function wWrap(tk) { return pick(root, ".sdt-wl", "data-tk", tk); }
  function cashOf() { return afterCash(resultsOf(root)); }   // the cash once today's signals are acted on
  t("held stocks show their weight field (PLTR), the others keep it hidden (SHOP) · before any weight: PLTR 15 + SHOP 15 + NVDA 5 → cash 65%", wWrap("PLTR").hidden === false && wWrap("SHOP").hidden === true && cashOf() === "65%", cashOf());
  wField("PLTR").value = "8"; wField("PLTR").fire("input");
  t("type 8 beside PLTR → saved · PLTR's row is HOLD 8% · ฿800 · cash grows to 72% — no rescan, no redraw of the config bar", L.saved().weights.PLTR === 8 && />8%</.test(rowOf(resultsOf(root), "PLTR")) && rowOf(resultsOf(root), "PLTR").indexOf("฿800") >= 0 && cashOf() === "72%" && cfgBox.draws === cfgDraws && holdBox.draws === holdDraws && L.calls.length === 20, [L.saved().weights, cashOf()]);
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
  t("SHOP held at 10% (healthy, all three conditions met) — the bottom of Grade A's OK band (10–15): saved · a plain HOLD at 10% · ฿1,000, no top-up · cash 70% (PLTR 15 + SHOP 10 + NVDA 5)",
    L.saved().weights.SHOP === 10 && /sdt-badge sdt-b-hold">HOLD</.test(rowOf(resultsOf(root), "SHOP")) && />10%</.test(rowOf(resultsOf(root), "SHOP")) && rowOf(resultsOf(root), "SHOP").indexOf("฿1,000") >= 0 && rowOf(resultsOf(root), "SHOP").indexOf("ถืออยู่ 10% อยู่ในช่วงโอเค 10–15%") >= 0 && rowOf(resultsOf(root), "SHOP").indexOf("เติมกลับ") < 0 && cashOf() === "70%", [rowOf(resultsOf(root), "SHOP"), cashOf()]);
  wField("SHOP").value = "9.9"; wField("SHOP").fire("input");
  t("SHOP held at 9.9% (just below the band) → topped back up to the target: HOLD · เติมกลับ, target 15% · ฿1,500 · cash 65% (PLTR 15 + SHOP 15 + NVDA 5)", L.saved().weights.SHOP === 9.9 && /sdt-b-topup">HOLD · เติมกลับ</.test(rowOf(resultsOf(root), "SHOP")) && />15%</.test(rowOf(resultsOf(root), "SHOP")) && rowOf(resultsOf(root), "SHOP").indexOf("฿1,500") >= 0 && rowOf(resultsOf(root), "SHOP").indexOf("เติมกลับจาก 9.9% เป็น 15% (ต่ำกว่าช่วงโอเค 10–15%)") >= 0 && cashOf() === "65%", [rowOf(resultsOf(root), "SHOP"), cashOf()]);
  wField("SHOP").value = "20"; wField("SHOP").fire("input");
  t("SHOP held at 20% (above its band) → plain HOLD 20% · ฿2,000 · cash 60% — nothing is trimmed, nothing topped up, and the row says it is above the band with no sell signal", /sdt-badge sdt-b-hold">HOLD</.test(rowOf(resultsOf(root), "SHOP")) && />20%</.test(rowOf(resultsOf(root), "SHOP")) && rowOf(resultsOf(root), "SHOP").indexOf("฿2,000") >= 0 && rowOf(resultsOf(root), "SHOP").indexOf("ถืออยู่ 20% เกินช่วงโอเค 10–15% — ไม่มีสัญญาณขาย") >= 0 && cashOf() === "60%", [rowOf(resultsOf(root), "SHOP"), cashOf()]);
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("tap SHOP again (sold) → its weight is forgotten, the field is emptied and hidden · SHOP is a BUY at the cap again", !("SHOP" in L.saved().weights) && wWrap("SHOP").hidden === true && wField("SHOP").value === "" && /sdt-b-buy">BUY</.test(rowOf(resultsOf(root), "SHOP")) && />15%</.test(rowOf(resultsOf(root), "SHOP")), L.saved());
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("…bought back later: no old weight comes back (blank → the cap)", wField("SHOP").value === "" && !("SHOP" in L.saved().weights) && />15%</.test(rowOf(resultsOf(root), "SHOP")));
  pick(root, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("each weight field has exactly one input handler · still no rescan, and the card was never rebuilt under the typing", holdBox.draws === holdDraws && root.querySelectorAll(".sdt-w").length === 19 && root.querySelectorAll(".sdt-w").every(function (f) { return (f.listeners.input || []).length === 1; }) && L.calls.length === 20);

  console.log("== using the page: Scale Out 50% follows the weights as they are typed ==");
  var SO = page({ series: scaleSeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] } });
  var so = new Root();
  SO.doc.rootEl = so;
  await SO.P.load(so);
  function soRow(tk) { return rowOf(resultsOf(so), tk); }
  function soCash() { return afterCash(resultsOf(so)); }
  function soW(tk) { return pick(so, ".sdt-w", "data-tk", tk); }
  t("after loading: META is REDUCE 50%, down to 7.5% (its weight was not entered: counted at the target, 15%) · cash 57.5% · the filter row has 9 buttons", /sdt-b-reduce">REDUCE 50%</.test(soRow("META")) && soRow("META").indexOf("ลดให้เหลือ 7.5%") >= 0 && soRow("META").indexOf("นับตามน้ำหนักเป้า 15%") >= 0 && soCash() === "57.5%" && so.querySelectorAll(".sdt-filter").length === 9, [soRow("META"), soCash()]);
  soW("META").value = "7.5"; soW("META").fire("input");
  t("type 7.5 beside META (the half was sold) → still REDUCE 50%, now marked done: nothing more to sell · cash unchanged · no rescan", /class="sdt-row sdt-reduce sdt-done"/.test(soRow("META")) && soRow("META").indexOf("ไม่ต้องลดเพิ่ม") >= 0 && SO.saved().weights.META === 7.5 && soCash() === "57.5%" && SO.calls.length === 20, [soRow("META"), soCash()]);
  soW("META").value = "20"; soW("META").fire("input");
  t("type 20 → to be reduced again, from 20% to 7.5%", soRow("META").indexOf("ลดจาก 20% เหลือ 7.5%") >= 0 && soRow("META").indexOf("sdt-done") < 0 && soCash() === "57.5%", soRow("META"));
  soW("PLTR").value = "6"; soW("PLTR").fire("input");
  t("type 6 beside PLTR (healthy, below its OK band 10–15%) → HOLD · เติมกลับ, from 6% to the 15% target · cash still 57.5%", /sdt-b-hold sdt-b-topup">HOLD · เติมกลับ</.test(soRow("PLTR")) && soRow("PLTR").indexOf("เติมกลับจาก 6% เป็น 15%") >= 0 && />15%</.test(soRow("PLTR")) && soCash() === "57.5%", [soRow("PLTR"), soCash()]);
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
  t("…the scan finished (20 more requests): the button is usable again, the EOD line is rewritten", L.calls.length === 40 && scanB.disabled === false && scanB.textContent === "Refresh / Scan Signals" && /<b>14 ธ\.ค\. 2569<\/b> · สแกนเมื่อ/.test(asofOf(root)), [L.calls.length, asofOf(root)]);
  t("…and the half-typed grade name is still in its field — nothing the user was doing in the card was thrown away", cfgBox.draws === cfgDraws && pick(root, ".sdt-g-name", "data-g", "1") === half && half.value === "XY" && L.saved().grades[1].name === "B", [cfgBox.draws - cfgDraws, half.value]);
  t("…nor in the holdings card: typed by hand, a rescan does not rebuild it (and still asks AI Portfolio Manager nothing)", holdBox.draws === holdDraws && wField("LLY").value === "4" && L.pmCalls.length === 0, [holdBox.draws - holdDraws, L.pmCalls]);
  wField("LLY").value = "";
  half.value = "B";

  console.log("== using the page: caps and names (edited in place — the card is not rebuilt) ==");
  var E = page({ series: holdSeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] } });
  var er = new Root();
  E.doc.rootEl = er;
  await E.P.load(er);
  var eBox = er.querySelector("#sdtConfig"), eDraws = eBox.draws, eHold = er.querySelector("#sdtHoldings"), eHoldDraws = eHold.draws;
  function ed(sel, g) { return pick(er, sel, "data-g", g); }
  function msg() { return er.querySelector("#sdtEdMsg").textContent; }
  function names() { return E.saved().grades.map(function (g) { return g.name + ":" + g.cap; }).join(" "); }
  ed(".sdt-g-cap", 0).value = "10"; ed(".sdt-g-cap", 0).fire("change");
  t("Grade A's target 15 → 10: saved · SHOP's BUY is now 10% · ฿1,000 · PLTR (held, no weight entered) counts 10% too · the band (10–15) still holds the target, so it is left as it is", names() === "A:10 B:8 C:5" && />10%</.test(rowOf(resultsOf(er), "SHOP")) && rowOf(resultsOf(er), "SHOP").indexOf("฿1,000") >= 0 && />10%</.test(rowOf(resultsOf(er), "PLTR")) && rowOf(resultsOf(er), "PLTR").indexOf("นับตามน้ำหนักเป้า 10%") >= 0 && E.saved().grades[0].min === 10 && E.saved().grades[0].max === 15 && msg() === "", [names(), rowOf(resultsOf(er), "SHOP"), msg()]);
  t("…neither card was rebuilt: the heading and the weight placeholders of that grade were rewritten in place (A → 10 · C stays 5)", eBox.draws === eDraws && eHold.draws === eHoldDraws && pick(er, ".sdt-gcap", "data-g", "0").textContent === "10" && pick(er, ".sdt-gcap", "data-g", "2").textContent === "5" &&
    pick(er, ".sdt-w", "data-tk", "SHOP").getAttribute("placeholder") === "10" && pick(er, ".sdt-w", "data-tk", "SPCX").getAttribute("placeholder") === "10" && pick(er, ".sdt-w", "data-tk", "NVDA").getAttribute("placeholder") === "5" && pick(er, ".sdt-w", "data-tk", "LLY").getAttribute("placeholder") === "8");
  ["0", "abc", "101", ""].forEach(function (bad) {
    ed(".sdt-g-cap", 0).value = bad; ed(".sdt-g-cap", 0).fire("change");
    t("target " + JSON.stringify(bad) + " is refused: the field goes back to 10, a line says what a target weight must be, nothing is saved", ed(".sdt-g-cap", 0).value === "10" && msg() === "น้ำหนักเป้าต้องเป็นตัวเลขมากกว่า 0 และไม่เกิน 100" && names() === "A:10 B:8 C:5", [ed(".sdt-g-cap", 0).value, msg()]);
  });
  ed(".sdt-g-cap", 0).value = "15"; ed(".sdt-g-cap", 0).fire("change");
  t("a good cap clears the line", msg() === "" && names() === "A:15 B:8 C:5");
  ed(".sdt-g-name", 0).value = " S "; ed(".sdt-g-name", 0).fire("change");
  t("rename Grade A to S: saved · its stocks follow (PLTR, SHOP → S) · the field shows the trimmed name", names() === "S:15 B:8 C:5" && E.saved().gradeOf.PLTR === "S" && E.saved().gradeOf.SHOP === "S" && E.saved().gradeOf.NVDA === "C" && ed(".sdt-g-name", 0).value === "S", E.saved().gradeOf);
  t("…the table's Grade column says S · the heading, all 19 pickers' first option and the add-a-ticker grade picker's were rewritten in place (no rebuild)", /<td>S<\/td>/.test(rowOf(resultsOf(er), "SHOP")) && /<td>C<\/td>/.test(rowOf(resultsOf(er), "NVDA")) && eBox.draws === eDraws && eHold.draws === eHoldDraws &&
    er.querySelectorAll(".sdt-gname").filter(function (x) { return x.getAttribute("data-g") === "0"; }).length === 21 && er.querySelectorAll(".sdt-gname").filter(function (x) { return x.getAttribute("data-g") === "0"; }).every(function (x) { return x.textContent === "S"; }) &&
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
  t("put SHOP in S: it is the first BUY now, at 20% · ฿2,000", E.saved().gradeOf.SHOP === "S" && />20%</.test(rowOf(resultsOf(er), "SHOP")) && rowOf(resultsOf(er), "SHOP").indexOf("฿2,000") >= 0 && /<td>S<\/td>/.test(rowOf(resultsOf(er), "SHOP")) &&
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
  t("doing something else in between calls it off (the button reads as before)", /คืนค่าเริ่มต้นของ Model 8/.test(reset().textContent) && names() === "A:15 B:12 C:6");
  reset().fire("click");
  t("…so the next tap only asks again", /กดอีกครั้งเพื่อยืนยัน/.test(reset().textContent) && names() === "A:15 B:12 C:6");
  reset().fire("click");
  t("second tap: A 15 · B 8 · C 5 and every stock back in its own grade (NVDA → C) — holdings, PLTR's 9% and the capital stay", names() === "A:15 B:8 C:5" && same(E.saved().gradeOf, DEF_OF) && same(E.saved().holdings, ["PLTR", "META"]) && E.saved().weights.PLTR === 9 && E.saved().capitalThb === 10000 && same(E.saved().grades, DEF_GRADES) &&
    />5%</.test(rowOf(resultsOf(er), "NVDA")) && />9%</.test(rowOf(resultsOf(er), "PLTR")) && /คืนค่าเริ่มต้นของ Model 8/.test(reset().textContent), E.saved());
  // the capital field emptied (a line asks for it), then the card is rebuilt by an edit: the field shows the stored
  // capital again, so the "enter the capital" state must go with the text that caused it
  var capE = er.querySelector("#sdtCapital");
  capE.value = ""; capE.fire("input");
  var asked = /กรอกเงินทุน/.test(resultsOf(er)) && rowOf(resultsOf(er), "SHOP").indexOf("฿1,500") < 0;
  er.querySelector(".sdt-g-add").fire("click");
  t("capital emptied (a line asks for it), then + เพิ่มเกรด rebuilds the cards: the field shows the stored 10000 again — the line is gone and the baht figures are back", asked && er.querySelector("#sdtCapital").value === "10000" && !/กรอกเงินทุน/.test(resultsOf(er)) && rowOf(resultsOf(er), "SHOP").indexOf("฿1,500") >= 0, [asked, er.querySelector("#sdtCapital").value, rowOf(resultsOf(er), "SHOP")]);
  ed(".sdt-g-del", 3).fire("click");
  t("after all those rebuilds every editor control has exactly one handler", [[".sdt-g-up", "click", 3], [".sdt-g-down", "click", 3], [".sdt-g-del", "click", 3], [".sdt-g-add", "click", 1], [".sdt-g-reset", "click", 1], [".sdt-g-name", "change", 3], [".sdt-g-cap", "change", 3], [".sdt-g-min", "change", 3], [".sdt-g-max", "change", 3], [".sdt-s-grade", "change", 19]].every(function (c) {
    var els = er.querySelectorAll(c[0]); return els.length === c[2] && els.every(function (x) { return (x.listeners[c[1]] || []).length === 1; });
  }) && (er.querySelector("#sdtEditor").listeners.toggle || []).length === 1);
  t("none of the editing fetched anything (20 requests, the first scan)", E.calls.length === 20);
  det = er.querySelector("#sdtEditor"); det.open = false; det.fire("toggle");
  E.fire("portfolio-privacy-changed");
  t("the editor the user closed stays closed", /<details class="sdt-editor" id="sdtEditor"><summary>/.test(configOf(er)));
  var E2 = page({ series: holdSeries, storedV2: E.saved() });
  var er2 = new Root();
  await E2.P.load(er2);
  t("a new visit reads it all back: PLTR held at 9% → HOLD 9% · ฿900", />9%</.test(rowOf(resultsOf(er2), "PLTR")) && rowOf(resultsOf(er2), "PLTR").indexOf("฿900") >= 0 && /value="9"/.test(wl(holdingsOf(er2), "PLTR")) && E2.pmCalls.length === 0, rowOf(resultsOf(er2), "PLTR"));

  console.log("== typing while locked must not destroy the hidden capital ==");
  var K = page({ locked: true, series: demoSeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] } });
  var rk = new Root();
  await K.P.load(rk);
  var capK = rk.querySelector("#sdtCapital"), storedK = K.store.sdtConfig_v2;
  t("locked: the field is blank", capK.value === "" && holdingsOf(rk).indexOf("10000") < 0);
  capK.value = "5"; capK.fire("input");
  t("locked: one keystroke (\"5\", on the way to a bigger number) does not overwrite the stored 10000 — nothing is written at all", K.store.sdtConfig_v2 === storedK && K.P.loadConfig().capitalThb === 10000, K.store);
  capK.value = "50000"; capK.fire("input"); capK.fire("change");
  t("locked: leaving the field commits the finished number (50000)", K.saved().capitalThb === 50000, K.saved());
  t("…and the number goes back behind the lock: the field is blank again, 50000 is not left on screen", capK.value === "" && configOf(rk).indexOf("50000") < 0 && holdingsOf(rk).indexOf("50000") < 0 && resultsOf(rk).indexOf("50000") < 0, capK.value);
  capK.value = ""; capK.fire("input"); capK.fire("change");
  t("locked: an emptied field keeps the stored capital and raises no warning", K.saved().capitalThb === 50000 && !/กรอกเงินทุน/.test(resultsOf(rk)));
  capK.value = "-3"; capK.fire("input"); capK.fire("change");
  t("locked: a number that is not above 0 is refused with the hint · the stored capital stays", K.saved().capitalThb === 50000 && /กรอกเงินทุน/.test(resultsOf(rk)));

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
  t("a second tap / call while a scan is running starts no second scan (20 + 20 requests)", L2.calls.length === 40, L2.calls.length);
  t("after the retry the table is drawn and the button is usable again", /<table/.test(resultsOf(root2)) && root2.querySelector("#sdtScan").disabled === false);
  t("…and the page was not mounted a second time (a new scan redraws the parts, it does not rebuild the page)", root2.mounts === 1, root2.mounts);
  var Bt = page({ series: demoSeries });
  var rb = new Root();
  Bt.doc.rootEl = rb;
  t("a document still loading: nothing is fetched yet", Bt.calls.length === 0 && Bt.pmCalls.length === 0);
  Bt.fire("DOMContentLoaded");
  var openedT = Bt.pmCalls.length;
  await Bt.P.open(rb);
  // round six — the user: "เมื่อกดเข้ามาที่หน้า system daily trading ไม่ต้อง load ดึงค่าทุกครั้งที่เข้ามาให้จำค่าเดิมเอาไว้"
  t("round six: the page opens itself when the document is ready and fetches NO price — nothing is kept in this browser yet, so it says how to get a scan, with the button · the rate is not asked either",
    Bt.calls.length === 0 && Bt.fxCalls.length === 0 && /class="gc-card gc-neutral sdt-card sdt-empty"/.test(resultsOf(rb)) && /ยังไม่มีผลสแกนที่จำไว้ในเครื่องนี้/.test(resultsOf(rb)) && /<button type="button" class="gc-btn sdt-retry">Refresh \/ Scan Signals<\/button>/.test(resultsOf(rb)), [Bt.calls.length, resultsOf(rb).slice(0, 300)]);
  t("…AI Portfolio Manager alone is read, quietly, the moment the page opens (its two GETs — the answer is kept for the next visit)", openedT === 2 && Bt.pmCalls.length === 2 && !!Bt.kept("sdt_pm_v1") && Array.isArray(Bt.kept("sdt_pm_v1").view.positions), Bt.pmCalls);
  rb.querySelector(".sdt-retry").fire("click");
  var started = Bt.calls.length;
  await Bt.P.load(rb);
  t("…its button scans (5 requests in flight at once): 20 requests, the table drawn — and the scan is kept (sdt_scan_v1: every series, the failed one, when the bars were judged and when it ran)",
    started === 5 && Bt.calls.length === 20 && /<table/.test(resultsOf(rb)) && !!Bt.kept("sdt_scan_v1") && Object.keys(Bt.kept("sdt_scan_v1").series).length === 18 && same(Bt.kept("sdt_scan_v1").failed, ["CBRS"]) && Bt.kept("sdt_scan_v1").scanAt === NOW && Bt.kept("sdt_scan_v1").scannedAt === NOW, [started, Bt.calls.length]);
  var KEPT_SCAN = Bt.kept("sdt_scan_v1"), KEPT_PM = Bt.kept("sdt_pm_v1");
  var rd = new Root();
  var Bd = page({ series: demoSeries, ready: rd, big: { sdt_scan_v1: KEPT_SCAN, sdt_pm_v1: KEPT_PM }, now: "2026-12-15T09:30:00.000Z" });
  t("a document already loaded when the script runs: the page opens at once — and while the kept scan is read back it says so", /กำลังเปิดผลสแกนล่าสุดที่จำไว้…/.test(resultsOf(rd)) && Bd.calls.length === 0, resultsOf(rd).slice(0, 200));
  await Bd.P.open(rd);
  t("…a scan kept from an earlier visit is drawn with no price request: the same rows, the same EOD date, and when it ran (the kept moment, not the moment the page opened 6½ hours later)",
    Bd.calls.length === 0 && Bd.fxCalls.length === 0 && /<table/.test(resultsOf(rd)) && rowOf(resultsOf(rd), "SHOP") === rowOf(resultsOf(rb), "SHOP") && rowOf(resultsOf(rd), "META") === rowOf(resultsOf(rb), "META") &&
    /14 ธ\.ค\. 2569/.test(asofOf(rd)) && asofOf(rd) === asofOf(rb), [Bd.calls.length, asofOf(rd), asofOf(rb)]);
  t("…and AI Portfolio Manager is read again quietly (2 GETs) — the kept read stood in while it was asked", Bd.pmCalls.length === 2, Bd.pmCalls);
  // ---- independent review, round six
  function flushQ() { var p = Promise.resolve(); for (var i = 0; i < 40; i++) p = p.then(function () { return new Promise(function (r) { setTimeout(r, 0); }); }); return p; }
  // holding-revalue.js marks PM's values to the new close 1.5 s after Load Latest Data and saves them: the read made with
  // the scan can be a day behind — the page reads PM again when it hears so
  Bd.pm.answer = PM_OK;
  Bd.fireWin("holdings-revalued");
  await flushQ();
  t("review: holdings-revalued while the page is open → AI Portfolio Manager read again (2 GETs) and drawn (META 18.75% now held) — no price fetched",
    Bd.pmCalls.length === 4 && Bd.calls.length === 0 && chip(holdingsOf(rd), "META") && chip(holdingsOf(rd), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rd), "META")), [Bd.pmCalls.length, Bd.calls.length]);
  // Load Latest Data on another page, and the user clicked on to this page before its background scan finished: the
  // mark it left says the kept scan is out of date
  var rdue = new Root();
  var Du = page({ series: demoSeries, ready: rdue, big: { sdt_scan_v1: KEPT_SCAN, sdt_pm_v1: KEPT_PM }, local: { sdtScanDue_v1: { at: KEPT_SCAN.scannedAt + 3600e3 } }, now: "2026-12-15T09:30:00.000Z" });
  await Du.P.open(rdue);
  await flushQ();   // the scan open() started (P.load here would start one itself)
  t("review: Load Latest Data pressed after the kept scan (its background scan never finished) → opening the page scans: 20 requests, the new scan kept, the mark cleared",
    Du.calls.length === 20 && /<table/.test(resultsOf(rdue)) && Du.kept("sdt_scan_v1").scannedAt === Date.parse("2026-12-15T09:30:00.000Z") && Du.store.sdtScanDue_v1 === undefined, [Du.calls.length, Du.store.sdtScanDue_v1]);
  var rnd = new Root();
  var Dn = page({ series: demoSeries, ready: rnd, big: { sdt_scan_v1: KEPT_SCAN, sdt_pm_v1: KEPT_PM }, local: { sdtScanDue_v1: { at: KEPT_SCAN.scannedAt - 1000 } }, now: "2026-12-15T09:30:00.000Z" });
  await Dn.P.open(rnd);
  await flushQ();
  t("…pressed before the kept scan (that scan is its answer) → no price fetched", Dn.calls.length === 0 && /<table/.test(resultsOf(rnd)), Dn.calls.length);
  var L3 = page({ series: demoSeries, cached: true });
  var root3 = new Root();
  await L3.P.load(root3);
  t("prices served from the server's backup copy (Yahoo down) → the page says so", /ข้อมูลสำรอง/.test(resultsOf(root3)));

  console.log("== an open session's bar never becomes a close ==");
  function todaySeries(tk) { return tk === "META" ? WITH_TODAY() : DOWN(); }
  var C = page({ now: "2026-12-15T20:00:00.000Z", series: todaySeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META"] } });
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
  // 2026-12-30: a US close is final at 22:00 UTC of its own day (05:00 Thai) — the edge these checks sit on
  var F1 = await eodOf({ now: "2026-12-15T22:05:00.000Z", fetchedAt: "2026-12-15T21:55:00.000Z", series: todaySeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META"] } });
  t("a copy the server fetched at 21:55 UTC, delivered at 22:05 (CDN): judged at the server's time → 15 Dec is not final", /<b>14 ธ\.ค\. 2569<\/b>/.test(F1.cfg) && /sdt-b-hold">HOLD</.test(F1.meta), F1.meta);
  var F2 = await eodOf({ now: "2026-12-15T22:05:00.000Z", fetchedAt: "2026-12-15T22:01:00.000Z", series: todaySeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META"] } });
  t("fetched by the server after 22:00 UTC (05:00 Thai) → the 15 Dec bar is the close (EOD 15 ธ.ค. · META at $50.00 → SELL)", /<b>15 ธ\.ค\. 2569<\/b>/.test(F2.cfg) && /sdt-b-sell">SELL</.test(F2.meta) && F2.meta.indexOf("$50.00") >= 0, F2.meta);
  var F3 = await eodOf({ now: "2026-12-15T22:05:00.000Z", fetchedAt: null, series: todaySeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META"] } });
  t("no server stamp → the moment the answer arrived is used (22:05 UTC 15 Dec → 15 Dec counts)", /<b>15 ธ\.ค\. 2569<\/b>/.test(F3.cfg), F3.cfg.slice(0, 120));
  var F4 = await eodOf({ now: "2026-12-17T09:00:00.000Z", fetchedAt: "2026-12-15T20:00:00.000Z", series: todaySeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META"] } });
  t("this computer's clock a day fast (or the server's backup saved mid-session): the server's stamp wins → 15 Dec is not final", /<b>14 ธ\.ค\. 2569<\/b>/.test(F4.cfg) && /sdt-b-hold">HOLD</.test(F4.meta), F4.meta);
  var F5 = await eodOf({ now: "2026-12-15T22:05:00.000Z", fetchedAt: function (tk) { return tk === "META" ? "2026-12-15T21:55:00.000Z" : "2026-12-15T22:01:00.000Z"; },
    series: function (tk) { return tk === "META" || tk === "PLTR" ? WITH_TODAY() : DOWN(); }, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META"] } });
  t("each answer is judged at its OWN fetch time: PLTR (fetched 22:01) gives EOD 15 ธ.ค. · META's older copy (21:55) keeps its 14 Dec close — HOLD at $388.00, marked with its date",
    /<b>15 ธ\.ค\. 2569<\/b>/.test(F5.cfg) && /sdt-b-hold">HOLD</.test(F5.meta) && F5.meta.indexOf("$388.00") >= 0 && /ราคาล่าสุด 14 ธ\.ค\./.test(F5.meta), F5.meta);
  var S = page({ now: "2026-12-15T00:05:00.000Z", fetchedAt: "2026-12-16T00:01:00.000Z", series: todaySeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META"] } });
  var rs = new Root();
  await S.P.load(rs);
  t("this computer's clock a day slow: the server's stamp still decides → 15 Dec is the close (EOD 15 ธ.ค. · META SELL)", /<b>15 ธ\.ค\. 2569<\/b>/.test(asofOf(rs)) && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rs), "META")), rowOf(resultsOf(rs), "META"));
  var beforeS = resultsOf(rs);
  pick(rs, ".sdt-tk", "data-tk", "SHOP").fire("click");
  pick(rs, ".sdt-tk", "data-tk", "SHOP").fire("click");
  t("…and a redraw keeps it (the table is drawn from the scan's moment, not from this computer's clock)", resultsOf(rs) === beforeS, rowOf(resultsOf(rs), "META"));

  console.log("== the live page: holdings and weights read from AI Portfolio Manager (the default) ==");
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
  var HAND = { capitalThb: 10000, holdings: ["SHOP"], weights: { SHOP: 3 } };   // typed by hand earlier · nothing stored about the source
  var M = page({ series: scaleSeries, pm: PM_OK, storedV2: HAND });
  var storedM = M.store.sdtConfig_v2;
  var rm = new Root();
  M.doc.rootEl = rm;
  await M.P.load(rm);
  var mh = holdingsOf(rm), mr = resultsOf(rm);
  t("the page asks AI Portfolio Manager's two addresses once each — /api/portfolio-holdings and /api/portfolio — fresh (no-store), and only reads (no method, no body)",
    same(M.pmCalls.slice().sort(), ["/api/portfolio", "/api/portfolio-holdings"]) && M.pmOpts.every(function (o) { return !!o && o.cache === "no-store" && o.method === undefined && o.body === undefined; }), [M.pmCalls, M.pmOpts]);
  t("…beside the 20 price requests", M.calls.length === 20, M.calls.length);
  t("the holdings card shows what PM holds, with PM's weights: META 18.75% · PLTR 11.25% · 2 held · when it was read", chip(mh, "META").text === "META 18.75%" && chip(mh, "PLTR").text === "PLTR 11.25%" && rm.querySelector("#sdtHeldCount").textContent === "2" && /<span class="sdt-pm-at"> · อ่านเมื่อ [^<]+ น\.<\/span>/.test(mh) && /data-src="pm" aria-pressed="true"/.test(mh), mh.slice(0, 600));
  t("…SHOP, held only in what was typed by hand, is not held here — and is a BUY in the table", chip(mh, "SHOP").held === false && /sdt-b-buy">BUY</.test(rowOf(mr, "SHOP")), rowOf(mr, "SHOP"));
  t("the signals come from PM's weights: META REDUCE 50% from 18.75% to 7.5% · PLTR at 11.25% is inside its band (10–15) — a plain HOLD · QQQM (37.5%) outside · cash 23.75%",
    rowOf(mr, "META").indexOf("ลดจาก 18.75% เหลือ 7.5%") >= 0 && rowOf(mr, "PLTR").indexOf("ถืออยู่ 11.25% อยู่ในช่วงโอเค 10–15%") >= 0 && rowOf(mr, "PLTR").indexOf("เติมกลับ") < 0 && outsideRow(mr).indexOf("QQQM 37.5%") >= 0 && /<tr class="sdt-row sdt-cash">[\s\S]*?>23\.75%</.test(mr), [rowOf(mr, "META"), rowOf(mr, "PLTR"), outsideRow(mr)]);
  t("…round six: the invested · cash cards carry AI Portfolio Manager's own figures — 75.0% · 25.0% now, as that page prints them", card(mr, "invested").pct === "75.0%" && card(mr, "cash").pct === "25.0%" && card(mr, "cash").src === "ตอนนี้ · ตรงกับหน้า AI Portfolio Manager", [card(mr, "invested"), card(mr, "cash")]);
  t("…and the signals block leads with them, sized from PM's Portfolio Value (฿8,000,000): META on the sell side (ขายออก 11.25% ≈ ฿900,000) · SHOP then NVDA on the buy side · PLTR, a plain HOLD, is not in the block",
    sigOf(mr, "META").indexOf("ขายออก 11.25% ≈ ฿900,000") >= 0 && sideOf(mr, "buy").indexOf('data-signal="SHOP"') > 0 && sideOf(mr, "buy").indexOf('data-signal="SHOP"') < sideOf(mr, "buy").indexOf('data-signal="NVDA"') && sigOf(mr, "PLTR") === "" && /ซื้อ \/ เติม <b>2<\/b>/.test(sideOf(mr, "buy")), sigOf(mr, "META"));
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
  t("…nothing was fetched for it, and the config card was left alone", M.pmCalls.length === 2 && M.calls.length === 20 && mCfg.draws === mCfgDraws, [M.pmCalls.length, M.calls.length]);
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
  t("Refresh / Scan Signals asks PM again (2 more requests) along with the prices (20 more): META is no longer held · PLTR 11.25% · cash 51.25%",
    M.pmCalls.length === 4 && M.calls.length === 40 && chip(holdingsOf(rm), "META").held === false && chip(holdingsOf(rm), "PLTR").text === "PLTR 11.25%" && /เงินสดรอซื้อ[^<]*<b>51\.25%<\/b>/.test(holdingsOf(rm)) && rm.querySelector("#sdtHeldCount").textContent === "1" &&
    /sdt-b-watch">ไม่ครบเงื่อนไข</.test(rowOf(resultsOf(rm), "META")) && mCfg.draws === mCfgDraws, [M.pmCalls.length, M.calls.length, holdingsOf(rm).slice(0, 300)]);

  console.log("== grades and the lock, with PM's holdings on screen ==");
  mHoldDraws = mHold.draws;
  pick(rm, ".sdt-g-cap", "data-g", "0").value = "10"; pick(rm, ".sdt-g-cap", "data-g", "0").fire("change");
  t("Grade A's target 15 → 10 (its band 10–15 still holds it): PLTR (11.25% in PM) stays inside the band — a plain HOLD at 11.25% · the card's heading was rewritten in place (no rebuild, no request)",
    />11\.25%</.test(rowOf(resultsOf(rm), "PLTR")) && rowOf(resultsOf(rm), "PLTR").indexOf("ถืออยู่ 11.25% อยู่ในช่วงโอเค 10–15%") >= 0 && pick(rm, ".sdt-gcap", "data-g", "0").textContent === "10" && pick(rm, ".sdt-gband", "data-g", "0").textContent === "10–15" && mHold.draws === mHoldDraws && M.pmCalls.length === 4, rowOf(resultsOf(rm), "PLTR"));
  pick(rm, ".sdt-g-max", "data-g", "0").value = "11"; pick(rm, ".sdt-g-max", "data-g", "0").fire("change");
  t("…the band's upper end 15 → 11: PLTR is now above its band — still a plain HOLD at 11.25%, said so, with no sell signal · the heading follows (10–11), still no rebuild and no request",
    />11\.25%</.test(rowOf(resultsOf(rm), "PLTR")) && /sdt-badge sdt-b-hold">HOLD</.test(rowOf(resultsOf(rm), "PLTR")) && rowOf(resultsOf(rm), "PLTR").indexOf("ถืออยู่ 11.25% เกินช่วงโอเค 10–11% — ไม่มีสัญญาณขาย") >= 0 && /class="sdt-row sdt-hold sdt-above"/.test(rowOf(resultsOf(rm), "PLTR")) && sigOf(resultsOf(rm), "PLTR") === "" &&
    /<p class="sdt-sig-above">[^<]*<b>PLTR<\/b> 11\.25% \(ช่วง 10–11%\)<\/p>/.test(heroOf(resultsOf(rm))) && pick(rm, ".sdt-gband", "data-g", "0").textContent === "10–11" && mHold.draws === mHoldDraws && M.pmCalls.length === 4, [rowOf(resultsOf(rm), "PLTR"), heroOf(resultsOf(rm)).slice(-300)]);
  pick(rm, ".sdt-g-cap", "data-g", "0").value = "15"; pick(rm, ".sdt-g-cap", "data-g", "0").fire("change");
  t("…the target back to 15 takes the band with it (10–15 again): PLTR is inside once more", M.saved().grades[0].max === 15 && rowOf(resultsOf(rm), "PLTR").indexOf("ถืออยู่ 11.25% อยู่ในช่วงโอเค 10–15%") >= 0 && heroOf(resultsOf(rm)).indexOf("sdt-sig-above") < 0, M.saved().grades[0]);
  pick(rm, ".sdt-s-grade", "data-tk", "PLTR").value = "1"; pick(rm, ".sdt-s-grade", "data-tk", "PLTR").fire("change");
  t("move PLTR to Grade B: its chip moves to that grade's group, still PM's 11.25% and still not a button · PLTR (band 7–10% now) is above its band",
    holdingsOf(rm).indexOf('data-tk="PLTR" data-held="true"') > holdingsOf(rm).indexOf('data-g="1">B<') && holdingsOf(rm).indexOf('data-tk="PLTR" data-held="true"') < holdingsOf(rm).indexOf('data-g="2">C<') && chip(holdingsOf(rm), "PLTR").text === "PLTR 11.25%" &&
    rm.querySelectorAll(".sdt-tk").every(function (b) { return !(b.listeners.click || []).length; }) && rowOf(resultsOf(rm), "PLTR").indexOf("ถืออยู่ 11.25% เกินช่วงโอเค 7–10% — ไม่มีสัญญาณขาย") >= 0, rowOf(resultsOf(rm), "PLTR"));
  pick(rm, ".sdt-s-grade", "data-tk", "PLTR").value = "0"; pick(rm, ".sdt-s-grade", "data-tk", "PLTR").fire("change");
  var unlockedHold = holdingsOf(rm);
  M.lock.on = true; M.fire("portfolio-privacy-changed");
  t("lock → the card keeps PM's percentages (they are not money) and hides the one amount in it, the Portfolio Value · the signals block and the outside row hide theirs (฿XXX, no baht figure left)",
    holdingsOf(rm) === unlockedHold.split("฿8,000,000").join("฿XXX") && unlockedHold.indexOf("฿8,000,000") > 0 && heroOf(resultsOf(rm)).indexOf("฿XXX") >= 0 && !/฿[\d,]/.test(heroOf(resultsOf(rm))) && outsideRow(resultsOf(rm)).indexOf("฿XXX") >= 0 && !/฿[\d,]/.test(outsideRow(resultsOf(rm))), heroOf(resultsOf(rm)).slice(0, 600));
  M.lock.on = false; M.fire("portfolio-privacy-changed");
  t("unlock → the figures are back · still PM's holdings, still one handler per source button, no request for any of it",
    /฿[\d,]/.test(heroOf(resultsOf(rm))) && holdingsOf(rm) === unlockedHold && chip(holdingsOf(rm), "PLTR").text === "PLTR 11.25%" && rm.querySelectorAll(".sdt-src").every(function (b) { return (b.listeners.click || []).length === 1; }) && M.pmCalls.length === 4 && M.calls.length === 40, [M.pmCalls.length, M.calls.length]);

  console.log("== while AI Portfolio Manager has not answered ==");
  var release, gate = new Promise(function (r) { release = r; });
  var W = page({ series: demoSeries, pm: function () { return gate; }, storedV2: HAND });
  var rw = new Root();
  var wp = W.P.load(rw);
  await tick(); await tick();
  t("the prices are in (the scan button is usable again) but PM is not: the card says it is reading, and so do the results — no table is built from the hand-typed holdings in the meantime",
    W.calls.length === 20 && rw.querySelector("#sdtScan").disabled === false && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(holdingsOf(rw)) && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(resultsOf(rw)) && resultsOf(rw).indexOf("<table") < 0 && resultsOf(rw).indexOf("sdt-signals") < 0, resultsOf(rw).slice(0, 300));
  release(PM_OK);
  await wp;
  t("PM answers → the card and the table are drawn from it (META 18.75% held and below SMA 200: SELL, all 18.75% of it)", chip(holdingsOf(rw), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(rw), "META")) && sigOf(resultsOf(rw), "META").indexOf("ขายทั้งหมด 18.75% ≈ ฿1,500,000") >= 0, sigOf(resultsOf(rw), "META"));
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
  var SW = page({ series: demoSeries, pm: PM_OK, storedV2: { source: "manual", capitalThb: 10000, holdings: ["SHOP"], weights: { SHOP: 3 } } });
  var rsw = new Root();
  await SW.P.load(rsw);
  pick(rsw, ".sdt-src", "data-src", "pm").fire("click");
  t("a visit that started on กรอกเอง (PM never asked): tap จาก AI Portfolio Manager → it is asked now (2 requests, no price request) · the card and the results say they are reading",
    SW.pmCalls.length === 2 && SW.calls.length === 20 && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(holdingsOf(rsw)) && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(resultsOf(rsw)) && resultsOf(rsw).indexOf("<table") < 0, [SW.pmCalls.length, resultsOf(rsw).slice(0, 200)]);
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
  // round six — the user: "ให้จำค่าเดิมเอาไว้": a read that fails after a good one keeps the good one, said out loud
  t("…round six: a read that fails after a good one keeps that good one — the card says the re-read failed, why, and when the kept one was read · PM's holdings stay in use (META still SELL, nothing typed by hand shown)",
    /<p class="sdt-warn sdt-pm-kept" role="status">อ่านหุ้นที่ถือจาก AI Portfolio Manager ใหม่ไม่ได้ — เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ · ใช้ค่าที่อ่านไว้เมื่อ [^<]+ น\. · กด Refresh \/ Scan Signals เพื่อลองอ่านใหม่<\/p>/.test(holdingsOf(F401.r)) &&
    holdingsOf(F401.r).indexOf("sdt-pm-err") < 0 && chip(holdingsOf(F401.r), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(F401.r), "META")) && holdingsOf(F401.r).indexOf('<button type="button" class="sdt-tk"') < 0, holdingsOf(F401.r).slice(0, 500));
  // independent review, round six: the cards must not claim to match PM's page when they show a read that could not be renewed
  t("…and the two cards say they show PM's last read, not that they match PM's page now",
    card(resultsOf(F401.r), "invested").src === "ตามที่อ่านจาก AI Portfolio Manager ครั้งล่าสุด (อ่านใหม่ไม่ได้)" && card(resultsOf(F401.r), "cash").src === "ตามที่อ่านจาก AI Portfolio Manager ครั้งล่าสุด (อ่านใหม่ไม่ได้)",
    [card(resultsOf(F401.r), "invested").src]);
  // asked again while the kept read is up, PM takes its time:
  var relR, gateR = new Promise(function (r) { relR = r; });
  F401.X.pm.answer = function () { return gateR; };
  var retry = F401.X.P.load(F401.r);
  await tick(); await tick();
  t("a retry with a kept read on screen: the kept read stays (no \"reading…\" in its place) and so does the table while PM is asked again · the scan button is usable",
    chip(holdingsOf(F401.r), "META").text === "META 18.75%" && holdingsOf(F401.r).indexOf("กำลังอ่าน") < 0 && /<table/.test(resultsOf(F401.r)) && F401.r.querySelector("#sdtScan").disabled === false, holdingsOf(F401.r).slice(0, 300));
  relR(PM_OK);
  await retry;
  t("…and its answer is drawn — the 'could not re-read' line is gone (META 18.75% from PM) and the cards match PM's page again", chip(holdingsOf(F401.r), "META").text === "META 18.75%" && holdingsOf(F401.r).indexOf("sdt-pm-kept") < 0 && /sdt-b-sell">SELL</.test(rowOf(resultsOf(F401.r), "META")) &&
    card(resultsOf(F401.r), "cash").src === "ตอนนี้ · ตรงกับหน้า AI Portfolio Manager", holdingsOf(F401.r).slice(0, 300));
  // no good read ever (FHALF: HTTP 500 above). Asked again, PM takes its time:
  var relH, gateH = new Promise(function (r) { relH = r; });
  FHALF.X.pm.answer = function () { return gateH; };
  var retryH = FHALF.X.P.load(FHALF.r);
  await tick(); await tick();
  t("a retry after a failed read with no good one to keep: while PM is being asked again the card says it is reading — the old failure is not left up — and the results wait for the answer (the scan button is usable)",
    /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(holdingsOf(FHALF.r)) && holdingsOf(FHALF.r).indexOf("sdt-pm-err") < 0 && /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(resultsOf(FHALF.r)) && resultsOf(FHALF.r).indexOf("<table") < 0 && FHALF.r.querySelector("#sdtScan").disabled === false, holdingsOf(FHALF.r).slice(0, 300));
  relH(PM_OK);
  await retryH;
  t("…and its answer is drawn (META 18.75% from PM)", chip(holdingsOf(FHALF.r), "META").text === "META 18.75%" && /sdt-b-sell">SELL</.test(rowOf(resultsOf(FHALF.r), "META")), holdingsOf(FHALF.r).slice(0, 300));
  var D0 = page({ series: demoSeries }), rd0 = new Root();
  await D0.P.load(rd0);
  t("a first visit (nothing stored) asks AI Portfolio Manager · it holds no foreign stock: the card says so, nothing is held, and the board says the same — nothing is stored by looking",
    D0.pmCalls.length === 2 && /AI Portfolio Manager ยังไม่มีหุ้นต่างประเทศที่ถืออยู่/.test(holdingsOf(rd0)) && rd0.querySelector("#sdtHeldCount").textContent === "0" && /ไม่มีหุ้นใน watchlist ที่ถืออยู่ใน AI Portfolio Manager/.test(groupOf(resultsOf(rd0), "held")) && !("sdtConfig_v2" in D0.store), holdingsOf(rd0).slice(0, 400));

  console.log("== round five: the live page — money in baht, sized from AI Portfolio Manager's Portfolio Value ==");
  // PM_OK: Portfolio Value ฿8,000,000 · META 18.75% (EMA 12 ≤ EMA 26 → REDUCE to 7.5%) · PLTR 11.25% (inside 10–15 → plain HOLD) ·
  // QQQM 37.5% outside · 43.75% left → SHOP 15% · NVDA 5% · the capital typed by hand earlier (250,000) is not used
  var FX_URL = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=THB";
  var R5 = page({ series: scaleSeries, pm: PM_OK, storedV2: { capitalThb: 250000, holdings: ["SHOP"], weights: { SHOP: 3 } } });
  var r5 = new Root();
  R5.doc.rootEl = r5;
  await R5.P.load(r5);
  var r5h = holdingsOf(r5), r5r = resultsOf(r5);
  function sh2(baht, close, rate) { return Math.round(baht / (close * rate) * 100) / 100; }
  t("the page asks for USD/THB once — the ECB rate, the site's usual source — and sends nothing with it (no header, no body, no credentials)",
    same(R5.fxCalls, [FX_URL]) && R5.fxOpts.every(function (o) { return !!o && o.cache === "no-store" && o.method === undefined && o.body === undefined && o.headers === undefined && o.credentials === undefined; }) && R5.calls.length === 20 && R5.pmCalls.length === 2, [R5.fxCalls, R5.fxOpts]);
  t("the holdings card shows the value the amounts are sized from (฿8,000,000) and no capital field", /<p class="sdt-pm-val">มูลค่าพอร์ตที่ใช้คิดจำนวนเงิน <b>฿8,000,000<\/b>/.test(r5h) && r5.querySelector("#sdtCapital") === null, r5h.slice(0, 500));
  t("REDUCE 50% in baht: META's tile ขายออก 11.25% ≈ ฿900,000 → เหลือ 7.5% · its table note keeps the share count (· " + sh2(900000, 298, 34) + " หุ้น)",
    sigOf(r5r, "META").indexOf("ขายออก 11.25% ≈ ฿900,000 → เหลือ 7.5%") >= 0 && sigOf(r5r, "META").indexOf("หุ้น") < 0 && text(rowOf(r5r, "META")).indexOf("ขายออก 11.25% ≈ ฿900,000 · " + sh2(900000, 298, 34) + " หุ้น") >= 0 && sh2(900000, 298, 34) === 88.83, sigOf(r5r, "META"));
  t("PLTR at 11.25% is inside its band (10–15%): a plain HOLD that says so — no เติมกลับ any more, not on the buy side", text(rowOf(r5r, "PLTR")).indexOf("ถืออยู่ 11.25% อยู่ในช่วงโอเค 10–15%") >= 0 && rowOf(r5r, "PLTR").indexOf("เติมกลับ") < 0 && sigOf(r5r, "PLTR") === "" && /sdt-badge sdt-b-hold">HOLD</.test(rowOf(r5r, "PLTR")), rowOf(r5r, "PLTR"));
  t("a BUY in baht: SHOP ซื้อ 15% ≈ ฿1,200,000 · NVDA 5% ≈ ฿400,000 — no share count", sigOf(r5r, "SHOP").indexOf('<span class="sdt-sig-amt">ซื้อ 15% ≈ ฿1,200,000</span>') >= 0 && sigOf(r5r, "NVDA").indexOf('<span class="sdt-sig-amt">ซื้อ 5% ≈ ฿400,000</span>') >= 0, [sigOf(r5r, "SHOP"), sigOf(r5r, "NVDA")]);
  t("the cards (round six): AI Portfolio Manager's own figures — invested 75.0% = ฿6,000,000 · cash 25.0% = ฿2,000,000 — then after today's signals 83.8% = ฿6,700,000 · 16.3% = ฿1,300,000 · the outside row ฿3,000,000 · the table's cash row the model's 23.75% = ฿1,900,000",
    card(r5r, "invested").pct === "75.0%" && card(r5r, "invested").amt === "฿6,000,000" && card(r5r, "cash").pct === "25.0%" && card(r5r, "cash").amt === "฿2,000,000" &&
    card(r5r, "invested").afterAmt === "฿6,700,000" && card(r5r, "cash").afterAmt === "฿1,300,000" && outsideRow(r5r).indexOf("฿3,000,000") > 0 && /<tr class="sdt-row sdt-cash">[\s\S]*?>23\.75%<\/td><td class="gc-cell-num">฿1,900,000</.test(r5r), r5r.slice(r5r.indexOf("sdt-summary"), r5r.indexOf("sdt-summary") + 700));
  t("…the line beside the signals says where the money comes from · the one under the table the rate used too",
    /<p class="sdt-sig-cap">จำนวนเงิน \(฿\) = มูลค่าพอร์ตใน AI Portfolio Manager × น้ำหนัก<\/p>/.test(r5r) && /<p class="sdt-legend sdt-tnote sdt-money">จำนวนเงิน \(฿\) = มูลค่าพอร์ตใน AI Portfolio Manager × น้ำหนัก · จำนวนหุ้นคิดที่ USD\/THB 34\.00 \(ECB 15 ธ\.ค\.\)<\/p>/.test(r5r), heroOf(r5r).slice(-300));
  t("…the capital typed by hand (250,000) sizes nothing while PM is the source (15% of it would be ฿37,500) · no dollar amount anywhere but the closes", r5r.indexOf("37,500") < 0 && r5r.indexOf("250,000") < 0 && !/≈ \$/.test(r5r) && r5r.indexOf("Total Capital") < 0);
  t("the rate is kept for the day in this browser (sdtFx_v1: day · thb · the ECB's date)", same(JSON.parse(R5.store.sdtFx_v1), { day: "2026-12-15", thb: 34, date: "2026-12-15" }), R5.store.sdtFx_v1);
  r5.querySelector("#sdtScan").fire("click");
  await R5.P.load(r5);
  t("a rescan the same day does not ask for the rate again (1 request so far) — prices and PM are asked again", R5.fxCalls.length === 1 && R5.calls.length === 40 && R5.pmCalls.length === 4, [R5.fxCalls.length, R5.calls.length, R5.pmCalls.length]);
  R5.clock.now = "2026-12-16T03:00:00.000Z";
  R5.fx.answer = 35;
  r5.querySelector("#sdtScan").fire("click");
  await R5.P.load(r5);
  t("the next day it does (2 requests) and the new rate is used: USD/THB 35.00", R5.fxCalls.length === 2 && resultsOf(r5).indexOf("USD/THB 35.00") > 0 && JSON.parse(R5.store.sdtFx_v1).thb === 35 && JSON.parse(R5.store.sdtFx_v1).day === "2026-12-16", [R5.fxCalls.length, R5.store.sdtFx_v1]);
  R5.lock.on = true;
  R5.fire("portfolio-privacy-changed");
  t("Privacy Lock: the Portfolio Value and every amount read ฿XXX, the share counts XXX — none of the figures is in the page · weights and closes stay",
    /<p class="sdt-pm-val">มูลค่าพอร์ตที่ใช้คิดจำนวนเงิน <b>฿XXX<\/b>/.test(holdingsOf(r5)) && holdingsOf(r5).indexOf("8,000,000") < 0 && !/฿[\d,]/.test(resultsOf(r5)) && resultsOf(r5).indexOf("900,000") < 0 && sigOf(resultsOf(r5), "META").indexOf("ขายออก 11.25% ≈ ฿XXX → เหลือ 7.5%") >= 0 && text(rowOf(resultsOf(r5), "META")).indexOf("ขายออก 11.25% ≈ ฿XXX · XXX หุ้น") >= 0 && chip(holdingsOf(r5), "META").text === "META 18.75%", sigOf(resultsOf(r5), "META"));
  R5.lock.on = false;
  R5.fire("portfolio-privacy-changed");
  t("…unlocked again: the figures are back", holdingsOf(r5).indexOf("฿8,000,000") > 0 && sigOf(resultsOf(r5), "META").indexOf("≈ ฿900,000") > 0);

  console.log("== round five: the exchange rate cannot be read ==");
  async function fxPage(fx, storedFx, extra) { var o = { series: scaleSeries, pm: PM_OK, fx: fx, storedFx: storedFx }; Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); var X = page(o), r = new Root(); X.doc.rootEl = r; await X.P.load(r); return { X: X, r: r, res: resultsOf(r) }; }
  var NOFX = "ดึงอัตราแลกเปลี่ยน USD/THB ไม่ได้ — ยังไม่มีจำนวนหุ้น";
  var FXT = await fxPage("throw");
  t("offline for the rate only: the page still draws all 19 rows, the baht amounts are there, the share counts are not, and it says why",
    count(FXT.res, /<tr class="sdt-row sdt-(?:sell|reduce|buy|hold|wait|watch)/g) === 19 && sigOf(FXT.res, "META").indexOf("ขายออก 11.25% ≈ ฿900,000 → เหลือ 7.5%") >= 0 && FXT.res.indexOf(NOFX) > 0 && FXT.res.indexOf("USD/THB 3") < 0 && FXT.X.store.sdtFx_v1 === undefined, sigOf(FXT.res, "META"));
  var FX5 = await fxPage({ status: 500 }), FXB = await fxPage({ body: { rates: { THB: "abc" } } }), FXZ = await fxPage({ body: { rates: { THB: 0 } } }), FXE = await fxPage({ body: {} }), FXJ = await fxPage({ badJson: true });
  t("HTTP 500, a rate that is not a number, a rate of 0, an answer with no rate, an answer that is not JSON: all the same — no share counts, nothing stored", [FX5, FXB, FXZ, FXE, FXJ].every(function (f) { return f.res.indexOf(NOFX) > 0 && f.res.indexOf("≈ ฿900,000 → เหลือ") > 0 && f.X.store.sdtFx_v1 === undefined; }));
  var FX5B = await fxPage({ status: 500, body: { date: "2026-12-15", rates: { THB: 34 } } }), FXS = await fxPage({ body: { date: "2026-12-15", rates: { THB: "34" } } }), FXI = await fxPage({ body: { date: "2026-12-15", rates: { THB: Infinity } } });
  t("an error answer that still carries a rate (HTTP 500 with JSON), a rate sent as text (\"34\"), an infinite rate: none is taken for the rate — no share counts, nothing stored",
    [FX5B, FXS, FXI].every(function (f) { return f.res.indexOf(NOFX) > 0 && f.res.indexOf("USD/THB 34") < 0 && f.res.indexOf("USD/THB Infinity") < 0 && f.res.indexOf("≈ ฿900,000 → เหลือ") > 0 && f.X.store.sdtFx_v1 === undefined; }), [FX5B.X.store.sdtFx_v1, FXS.X.store.sdtFx_v1, FXI.X.store.sdtFx_v1]);
  var FXC = await fxPage("throw", { day: "2026-12-10", thb: 33, date: "2026-12-09" });
  t("…with an earlier day's rate in this browser that one is used, and its date is shown (USD/THB 33.00 · ECB 9 ธ.ค.) — " + sh2(900000, 298, 33) + " shares", FXC.res.indexOf("จำนวนหุ้นคิดที่ USD/THB 33.00 (ECB 9 ธ.ค.)") > 0 && text(rowOf(FXC.res, "META")).indexOf("≈ ฿900,000 · " + sh2(900000, 298, 33) + " หุ้น") > 0 && FXC.X.fxCalls.length === 1 && JSON.parse(FXC.X.store.sdtFx_v1).thb === 33, sigOf(FXC.res, "META"));
  var FXD = await fxPage(36, { day: "2026-12-15", thb: 35, date: "2026-12-12" });
  t("today's rate already in this browser → no request at all, that rate is used (35.00, not the 36 the source would say now)", FXD.X.fxCalls.length === 0 && FXD.res.indexOf("USD/THB 35.00 (ECB 12 ธ.ค.)") > 0, [FXD.X.fxCalls.length]);
  var FXG = await fxPage(34, "{oops"), FXN = await fxPage(34, { day: "2026-12-15", thb: -3 });
  t("a broken or impossible stored rate is not used: the page asks again and uses the answer (34.00)", FXG.X.fxCalls.length === 1 && FXG.res.indexOf("USD/THB 34.00") > 0 && FXN.X.fxCalls.length === 1 && FXN.res.indexOf("USD/THB 34.00") > 0);
  var FXQ = await fxPage(34, { day: "2026-12-15", thb: "35", date: "2026-12-12" });
  t("a stored rate that is text (\"35\") is not a rate either: the page asks again and uses the answer", FXQ.X.fxCalls.length === 1 && FXQ.res.indexOf("USD/THB 34.00") > 0 && FXQ.res.indexOf("USD/THB 35") < 0, [FXQ.X.fxCalls.length]);
  var FXW = await fxPage(36, { day: "2026-12-15", thb: 35, date: "garbage" });
  t("today's stored rate whose date is not a date: the rate is used and shown without a date — never \"NaN\" or \"undefined\" on the page", FXW.X.fxCalls.length === 0 && /USD\/THB 35\.00<\/p>/.test(FXW.res) && FXW.res.indexOf("NaN") < 0 && FXW.res.indexOf("undefined") < 0, (/<p class="sdt-sig-cap">.*?<\/p>/.exec(FXW.res) || [""])[0]);
  var FXP = await fxPage(34, undefined, { noStorage: true });
  t("storage blocked (private window): the rate still works for this visit, no throw", FXP.res.indexOf("USD/THB 34.00") > 0);
  FXP.r.querySelector("#sdtScan").fire("click");
  await FXP.X.P.load(FXP.r);
  t("…and a rescan that day does not ask for it again — with nowhere to keep it, the rate is remembered for the visit", FXP.X.fxCalls.length === 1 && resultsOf(FXP.r).indexOf("USD/THB 34.00") > 0, FXP.X.fxCalls.length);
  // the rate answers late — after the prices and PM are in
  var relFx, gateFx = new Promise(function (r) { relFx = r; });
  var LATE = page({ series: scaleSeries, pm: PM_OK, fx: function () { return gateFx; } }), rl = new Root();
  LATE.doc.rootEl = rl;
  var lateDone = LATE.P.load(rl);
  for (var li = 0; li < 40; li++) await tick();
  t("the rate still on its way: the scan is not held up — the results are drawn in baht, without share counts, and the button is usable", rl.querySelector("#sdtScan").disabled === false && sigOf(resultsOf(rl), "META").indexOf("≈ ฿900,000 → เหลือ") > 0 && resultsOf(rl).indexOf(NOFX) > 0, sigOf(resultsOf(rl), "META"));
  rl.querySelector("#sdtScan").fire("click");
  for (li = 0; li < 40; li++) await tick();
  t("a second scan while the rate is still on its way joins that request — the source is not asked twice", LATE.fxCalls.length === 1 && rl.querySelector("#sdtScan").disabled === false && resultsOf(rl).indexOf(NOFX) > 0, LATE.fxCalls.length);
  var drawsLate = rl.querySelector("#sdtHoldings").draws, cfgLate = rl.querySelector("#sdtConfig").draws;
  relFx(34);
  await lateDone;
  t("…when it arrives the results are redrawn with the share counts (the table's notes) — the config and holdings cards are left alone", text(rowOf(resultsOf(rl), "META")).indexOf("≈ ฿900,000 · 88.83 หุ้น") > 0 && rl.querySelector("#sdtHoldings").draws === drawsLate && rl.querySelector("#sdtConfig").draws === cfgLate, sigOf(resultsOf(rl), "META"));

  console.log("== round five: กรอกเอง — the capital is typed in baht, in the holdings card ==");
  var MN = page({ series: scaleSeries, storedV2: { source: "manual", capitalThb: 1000000, holdings: ["META"], weights: { META: 15 } } }), rn = new Root();
  MN.doc.rootEl = rn;
  await MN.P.load(rn);
  var capF = rn.querySelector("#sdtCapital"), holdDraws = rn.querySelector("#sdtHoldings").draws;
  t("the capital field sits in the holdings card and holds what is stored (1000000)", !!capF && capF.value === "1000000" && holdingsOf(rn).indexOf('id="sdtCapital"') > 0 && configOf(rn).indexOf("sdtCapital") < 0);
  t("amounts are that capital × the weight, shares at the rate: META's tile ขายออก 7.5% ≈ ฿75,000 → เหลือ 7.5% · its table note · " + sh2(75000, 298, 34) + " หุ้น · the line says the capital was typed",
    sigOf(resultsOf(rn), "META").indexOf("ขายออก 7.5% ≈ ฿75,000 → เหลือ 7.5%") >= 0 && text(rowOf(resultsOf(rn), "META")).indexOf("ขายออก 7.5% ≈ ฿75,000 · " + sh2(75000, 298, 34) + " หุ้น") >= 0 && resultsOf(rn).indexOf("จำนวนเงิน (฿) = เงินทุนทั้งพอร์ตที่กรอก × น้ำหนัก · จำนวนหุ้นคิดที่ USD/THB 34.00 (ECB 15 ธ.ค.)") > 0 && MN.pmCalls.length === 0 && MN.fxCalls.length === 1, sigOf(resultsOf(rn), "META"));
  capF.value = "2000000"; capF.fire("input");
  t("typing a new capital recomputes at once and saves it as baht (capitalThb 2000000) — the card is not rebuilt, the field keeps the keyboard", sigOf(resultsOf(rn), "META").indexOf("≈ ฿150,000") > 0 && MN.saved().capitalThb === 2000000 && !("capital" in MN.saved()) && rn.querySelector("#sdtHoldings").draws === holdDraws && rn.querySelector("#sdtCapital") === capF, MN.saved());
  capF.value = "abc"; capF.fire("input");
  t("text that is not an amount: the stored capital stays, the amounts are withdrawn and the page asks for the capital in baht", MN.saved().capitalThb === 2000000 && !/฿[\d,]/.test(resultsOf(rn)) && resultsOf(rn).indexOf("กรอกเงินทุนทั้งพอร์ต (บาท) ที่ Current Holdings เพื่อดูจำนวนเงินและจำนวนหุ้น") > 0 && rowOf(resultsOf(rn), "META").indexOf("ลดจาก 15% เหลือ 7.5%") > 0, resultsOf(rn).slice(0, 200));
  capF.value = "500000"; capF.fire("input");
  t("…a good amount again: back at once (7.5% of 500,000 = ฿37,500)", sigOf(resultsOf(rn), "META").indexOf("≈ ฿37,500") > 0 && resultsOf(rn).indexOf("ตอนนี้แสดงเฉพาะน้ำหนัก") < 0);
  var MZ = page({ series: scaleSeries, storedV2: { source: "manual", capital: 10000, holdings: ["META"], weights: { META: 15 } } }), rz = new Root();
  MZ.doc.rootEl = rz;
  await MZ.P.load(rz);
  t("a browser that only has the old dollar capital (10000): nothing is sized from it — weights only, and the page asks for the capital in baht · the field is empty",
    !/฿[\d,]/.test(resultsOf(rz)) && resultsOf(rz).indexOf("กรอกเงินทุนทั้งพอร์ต (บาท) ที่ Current Holdings") > 0 && rz.querySelector("#sdtCapital").value === "" && rowOf(resultsOf(rz), "META").indexOf("ลดจาก 15% เหลือ 7.5%") > 0 && resultsOf(rz).indexOf("10,000") < 0, resultsOf(rz).slice(0, 300));
  // switching the source swaps the money's source with it
  var SW5 = page({ series: scaleSeries, pm: PM_OK, storedV2: { source: "manual", capitalThb: 1000000, holdings: ["META"], weights: { META: 15 } } }), rs5 = new Root();
  SW5.doc.rootEl = rs5;
  await SW5.P.load(rs5);
  pick(rs5, ".sdt-src", "data-src", "pm").fire("click");
  for (var si = 0; si < 20; si++) await tick();
  t("กรอกเอง → จาก AI Portfolio Manager: the capital field goes, PM's Portfolio Value sizes the amounts (META 11.25% ≈ ฿900,000)", rs5.querySelector("#sdtCapital") === null && holdingsOf(rs5).indexOf("฿8,000,000") > 0 && sigOf(resultsOf(rs5), "META").indexOf("ขายออก 11.25% ≈ ฿900,000") >= 0, sigOf(resultsOf(rs5), "META"));
  pick(rs5, ".sdt-src", "data-src", "manual").fire("click");
  t("…and back: the field returns with the typed capital (1000000) and sizes them again (7.5% ≈ ฿75,000) — the typed capital was never overwritten by PM's", rs5.querySelector("#sdtCapital").value === "1000000" && sigOf(resultsOf(rs5), "META").indexOf("ขายออก 7.5% ≈ ฿75,000") >= 0 && SW5.saved().capitalThb === 1000000, sigOf(resultsOf(rs5), "META"));
  // the card is rebuilt while the field held text that is no amount: the new field shows the stored capital, so the amounts are back too
  var capS = rs5.querySelector("#sdtCapital");
  capS.value = "abc"; capS.fire("input");
  var badGone = !/฿[\d,]/.test(resultsOf(rs5));
  pick(rs5, ".sdt-src", "data-src", "pm").fire("click");
  for (si = 0; si < 20; si++) await tick();
  pick(rs5, ".sdt-src", "data-src", "manual").fire("click");
  t("unusable text in the capital field, then the card is rebuilt (to PM and back): the field shows the stored capital again (1000000) and the amounts are sized from it — the \"enter the capital\" state went with the old field",
    badGone && rs5.querySelector("#sdtCapital").value === "1000000" && sigOf(resultsOf(rs5), "META").indexOf("ขายออก 7.5% ≈ ฿75,000") >= 0 && resultsOf(rs5).indexOf("ตอนนี้แสดงเฉพาะน้ำหนัก") < 0, [badGone, sigOf(resultsOf(rs5), "META")]);
  // AI Portfolio Manager is the source and answers, but has no value at all: the typed capital must NOT step in — the two are never mixed
  var NV5 = page({ series: scaleSeries, pm: { holdings: [pmRow("META", 0), pmRow("PLTR", 0)], portfolio: { data: { currentQuarter: "2026-Q4", quarters: {} } } }, storedV2: { capitalThb: 250000, holdings: ["SHOP"], weights: { SHOP: 3 } } }), rv5 = new Root();
  NV5.doc.rootEl = rv5;
  await NV5.P.load(rv5);
  t("AI Portfolio Manager holds stocks but has no value: weights only — the capital typed earlier (250,000) does not step in, and both cards say whose value is missing",
    rv5.querySelector("#sdtHeldCount").textContent === "2" && rv5.querySelector("#sdtCapital") === null && !/฿[\dX,]/.test(resultsOf(rv5)) && resultsOf(rv5).indexOf("AI Portfolio Manager ยังไม่มีมูลค่าของหุ้นต่างประเทศ — ตอนนี้แสดงเฉพาะน้ำหนัก (%)") > 0 &&
    holdingsOf(rv5).indexOf("ยังไม่มีมูลค่าใน AI Portfolio Manager — หน้านี้แสดงได้เฉพาะน้ำหนัก (%)") > 0 && sigOf(resultsOf(rv5), "META").indexOf("ลดให้เหลือ 7.5%") >= 0, [sigOf(resultsOf(rv5), "META"), (resultsOf(rv5).match(/฿[\dX,]+/g) || []).slice(0, 4)]);
  // the same weight must read the same whatever else is held: PLTR worth 9.996% of the Portfolio Value (10.00% to the
  // basis point — on the lower bound of 10–15, so inside). Beside an unrelated holding the weights are rounded together
  // and PLTR's share of that is 9.99% — the band must not follow it into a เติมกลับ order.
  async function edgeOf(rows) {
    var X = page({ series: function (tk) { return tk === "PLTR" ? up(1) : DOWN(); }, pm: { holdings: rows, portfolio: pmDoc(10000000 - rows.reduce(function (s, r) { return s + r.marketValue; }, 0)) } }), r = new Root();
    X.doc.rootEl = r;
    await X.P.load(r);
    return resultsOf(r);
  }
  var EA = await edgeOf([pmRow("PLTR", 999600)]), EB = await edgeOf([pmRow("PLTR", 999600), pmRow("QQQM", 2000700)]);
  t("PLTR worth 9.996% of the Portfolio Value in AI Portfolio Manager (on the lower bound of its 10–15% band) is inside the band, with no signal — held alone…",
    sigOf(EA, "PLTR") === "" && rowOf(EA, "PLTR").indexOf("อยู่ในช่วงโอเค 10–15%") > 0 && rowOf(EA, "PLTR").indexOf("เติมกลับ") < 0, [sigOf(EA, "PLTR"), rowOf(EA, "PLTR")]);
  t("…and just the same beside a holding outside the watchlist (QQQM, 20.007%): no เติมกลับ order appears because of what else is held",
    sigOf(EB, "PLTR") === "" && rowOf(EB, "PLTR").indexOf("อยู่ในช่วงโอเค 10–15%") > 0 && rowOf(EB, "PLTR").indexOf("เติมกลับ") < 0 && rowOf(EB, "PLTR").indexOf("ซื้อเพิ่ม") < 0 && !/data-signal="/.test(EB), [sigOf(EB, "PLTR"), rowOf(EB, "PLTR")]);
  // PM cannot be read: the hand-typed holdings AND the hand-typed capital
  var F5 = page({ series: demoSeries, pm: 401, storedV2: { capitalThb: 500000, holdings: ["SHOP"], weights: { SHOP: 3 } } }), rf5 = new Root();
  F5.doc.rootEl = rf5;
  await F5.P.load(rf5);
  t("AI Portfolio Manager cannot be read → this round runs on what was typed by hand, the capital included: SHOP เติมกลับ 3% → 15% = ซื้อเพิ่ม 12% ≈ ฿60,000 · the field is there to edit (500000)",
    /sdt-pm-err/.test(holdingsOf(rf5)) && rf5.querySelector("#sdtCapital").value === "500000" && sigOf(resultsOf(rf5), "SHOP").indexOf("ซื้อเพิ่ม 12% ≈ ฿60,000") >= 0 && resultsOf(rf5).indexOf("เงินทุนทั้งพอร์ตที่กรอก") > 0, sigOf(resultsOf(rf5), "SHOP"));
  var F5L = page({ series: demoSeries, pm: 401, locked: true, storedV2: { capitalThb: 500000, holdings: ["SHOP"], weights: { SHOP: 3 } } }), rf5l = new Root();
  F5L.doc.rootEl = rf5l;
  await F5L.P.load(rf5l);
  var f5lAll = configOf(rf5l) + holdingsOf(rf5l) + resultsOf(rf5l);
  t("…the same under Privacy Lock: the fallback's capital field is empty — the stored amount (500000) is nowhere in the page — and every amount reads ฿XXX",
    /sdt-pm-err/.test(holdingsOf(rf5l)) && rf5l.querySelector("#sdtCapital").value === "" && f5lAll.indexOf("500000") < 0 && f5lAll.indexOf("500,000") < 0 && !/฿[\d,]/.test(f5lAll) && sigOf(resultsOf(rf5l), "SHOP").indexOf("ซื้อเพิ่ม 12% ≈ ฿XXX") >= 0, [rf5l.querySelector("#sdtCapital").value, sigOf(resultsOf(rf5l), "SHOP")]);
  // typing while locked (the field lives in the holdings card now)
  var LK5 = page({ series: scaleSeries, locked: true, storedV2: { source: "manual", capitalThb: 1000000, holdings: ["META"], weights: { META: 15 } } }), rk5 = new Root();
  LK5.doc.rootEl = rk5;
  await LK5.P.load(rk5);
  var capK = rk5.querySelector("#sdtCapital");
  capK.value = "3"; capK.fire("input");
  t("locked: the stored capital is hidden (empty field) and a half-typed number does not replace it", capK.value === "3" && LK5.store.sdtConfig_v2 === JSON.stringify({ source: "manual", capitalThb: 1000000, holdings: ["META"], weights: { META: 15 } }), LK5.store.sdtConfig_v2);
  capK.value = "3000000"; capK.fire("change");
  t("…committed (Enter / leaving the field): saved as baht, and the field is emptied again — the number does not stay on screen", LK5.saved().capitalThb === 3000000 && capK.value === "" && !/฿[\d,]/.test(resultsOf(rk5)) && resultsOf(rk5).indexOf("฿XXX") > 0, LK5.saved());

  console.log("== round five: using the page — the band fields ==");
  var BE = page({ series: scaleSeries, pm: PM_OK }), rb = new Root();
  BE.doc.rootEl = rb;
  await BE.P.load(rb);
  var cfgDrawsB = rb.querySelector("#sdtConfig").draws, holdDrawsB = rb.querySelector("#sdtHoldings").draws;
  var minA = pick(rb, ".sdt-g-min", "data-g", "0"), maxB = pick(rb, ".sdt-g-max", "data-g", "1"), capB = pick(rb, ".sdt-g-cap", "data-g", "1"), minB = pick(rb, ".sdt-g-min", "data-g", "1");
  t("before: PLTR 11.25% is inside A's band (10–15) — a plain HOLD", text(rowOf(resultsOf(rb), "PLTR")).indexOf("อยู่ในช่วงโอเค 10–15%") > 0);
  minA.value = "12"; minA.fire("change");
  t("raise A's lower bound to 12: PLTR is now below its band and passes → เติมกลับจาก 11.25% เป็น 15% (ต่ำกว่าช่วงโอเค 12–15%) · saved · the signals recompute without a scan",
    text(rowOf(resultsOf(rb), "PLTR")).indexOf("เติมกลับจาก 11.25% เป็น 15% (ต่ำกว่าช่วงโอเค 12–15%)") >= 0 && sigOf(resultsOf(rb), "PLTR").indexOf("ซื้อเพิ่ม 3.75% ≈ ฿300,000") >= 0 && BE.saved().grades[0].min === 12 && BE.calls.length === 20, rowOf(resultsOf(rb), "PLTR"));
  t("…the cards are not rebuilt (the keyboard stays where it is) and the heading in the holdings card follows: ช่วงโอเค 12–15", rb.querySelector("#sdtConfig").draws === cfgDrawsB && rb.querySelector("#sdtHoldings").draws === holdDrawsB && pick(rb, ".sdt-gband", "data-g", "0").textContent === "12–15", pick(rb, ".sdt-gband", "data-g", "0").textContent);
  minA.value = "20"; minA.fire("change");
  t("a lower bound above the target (20 against 15) is refused: the field goes back to 12, a line says what is allowed, nothing is saved",
    minA.value === "12" && rb.querySelector("#sdtEdMsg").textContent === "ค่าต่ำสุดของช่วงโอเคต้องมากกว่า 0 และไม่เกินน้ำหนักเป้า" && BE.saved().grades[0].min === 12, [minA.value, rb.querySelector("#sdtEdMsg").textContent]);
  maxB.value = "5"; maxB.fire("change");
  t("an upper bound below the target (5 against 8) is refused the same way", maxB.value === "10" && rb.querySelector("#sdtEdMsg").textContent === "ค่าสูงสุดของช่วงโอเคต้องไม่น้อยกว่าน้ำหนักเป้า และไม่เกิน 100" && BE.saved().grades[1].max === 10, [maxB.value, rb.querySelector("#sdtEdMsg").textContent]);
  maxB.value = "12"; maxB.fire("change");
  t("a good upper bound is saved and the message is cleared (B 7–12)", BE.saved().grades[1].max === 12 && rb.querySelector("#sdtEdMsg").textContent === "" && pick(rb, ".sdt-gband", "data-g", "1").textContent === "7–12");
  capB.value = "14"; capB.fire("change");
  t("a new target outside the band takes the band with it — and says so: B target 14 → band 7–14 · the max field and the heading show it",
    same(BE.saved().grades[1], { name: "B", cap: 14, min: 7, max: 14 }) && maxB.value === "14" && minB.value === "7" && pick(rb, ".sdt-gband", "data-g", "1").textContent === "7–14" && pick(rb, ".sdt-gcap", "data-g", "1").textContent === "14" && rb.querySelector("#sdtEdMsg").textContent === "ช่วงโอเคของเกรดนี้ถูกขยายเป็น 7–14% ให้ครอบน้ำหนักเป้าใหม่", [BE.saved().grades[1], rb.querySelector("#sdtEdMsg").textContent]);
  capB.value = "9"; capB.fire("change");
  t("…a target inside the band moves nothing and says nothing (B target 9, band still 7–14)", same(BE.saved().grades[1], { name: "B", cap: 9, min: 7, max: 14 }) && rb.querySelector("#sdtEdMsg").textContent === "");
  capB.value = "5"; capB.fire("change");
  t("a target below the band's lower end takes that end down with it, and the min field itself shows it: B target 5 → band 5–14",
    same(BE.saved().grades[1], { name: "B", cap: 5, min: 5, max: 14 }) && minB.value === "5" && maxB.value === "14" && pick(rb, ".sdt-gband", "data-g", "1").textContent === "5–14" && rb.querySelector("#sdtEdMsg").textContent === "ช่วงโอเคของเกรดนี้ถูกขยายเป็น 5–14% ให้ครอบน้ำหนักเป้าใหม่", [BE.saved().grades[1], minB.value, rb.querySelector("#sdtEdMsg").textContent]);
  var resetB = rb.querySelector(".sdt-g-reset"), resetLabel = resetB.textContent;
  resetB.fire("click");
  var armedLabel = resetB.textContent;
  minA.value = "11"; minA.fire("change");
  t("an armed reset is called off by a band edit: the button reads as before, and the edit is kept (A 11–15)", /กดอีกครั้งเพื่อยืนยัน/.test(armedLabel) && armedLabel !== resetLabel && resetB.textContent === resetLabel && BE.saved().grades[0].min === 11 && BE.saved().grades[1].cap === 5, [armedLabel, resetB.textContent]);
  t("none of this wrote anything to AI Portfolio Manager: two reads, no other request", BE.pmCalls.length === 2 && BE.pmOpts.every(function (o) { return o.method === undefined && o.body === undefined; }));

  console.log("== round five: the rules card ==");
  var rules5 = text(rb.innerHTML.slice(rb.innerHTML.indexOf('<details class="gc-card gc-neutral sdt-card sdt-rules"')));
  t("it states the band rule in the user's numbers: A 10–15% · B 7–10% · C 3–6% — inside = HOLD, nothing to do · below = เติมกลับ to the target · above = told only, no sell",
    /ช่วงโอเค:[^:]*Grade A 10–15% · Grade B 7–10% · Grade C 3–6%/.test(rules5) && /ถืออยู่ในช่วง = HOLD ไม่ต้องทำอะไร/.test(rules5) && /ต่ำกว่าช่วง[^·]*เติมกลับจนถึงน้ำหนักเป้า/.test(rules5) && /สูงกว่าช่วง[^·]*ไม่มีสัญญาณขาย/.test(rules5), rules5.slice(0, 900));
  t("…the targets are still 15 / 8 / 5 and REDUCE 50% still halves the target (7.5%)", /น้ำหนักเป้า[^:]*: ค่าเริ่มต้น Grade A 15% · Grade B 8% · Grade C 5% ต่อตัว/.test(rules5) && /ลดให้เหลือครึ่งหนึ่งของน้ำหนักเป้า \(เช่นเป้า 15% เหลือ 7\.5%\)/.test(rules5), rules5.slice(0, 600));
  t("…money is in baht, and it says where the amount and the rate come from", /จำนวนเงิน:[^:]*เป็นเงินบาท[^:]*มูลค่าพอร์ตหุ้นต่างประเทศในหน้า AI Portfolio Manager/.test(rules5) && /ราคาปิดเป็นดอลลาร์[^·]*USD\/THB ของธนาคารกลางยุโรป \(ECB\)/.test(rules5), rules5.slice(-900));
  // what the page really does (the FXC test above): today's rate cannot be had → an earlier day's, with its date ·
  // none at all → amounts without share counts. The card used to say "no rate, no share counts" for both.
  t("…and what happens when today's rate cannot be had: the last rate it ever read is used, with that rate's date — only with none at all are the share counts left out",
    /ถ้าดึงอัตราของวันนี้ไม่ได้ หน้าจะใช้อัตราล่าสุดที่เคยดึงได้และบอกวันที่ของอัตรานั้นไว้ · ถ้ายังไม่เคยดึงได้เลย จะแสดงจำนวนเงินโดยยังไม่มีจำนวนหุ้น/.test(rules5) && rules5.indexOf("ถ้าดึงอัตราไม่ได้ หน้าจะแสดงจำนวนเงิน") < 0, rules5.slice(-900));
  // the base is "held stocks + cash waiting" only when that cash can be used; otherwise the Quarterly Editor's total or the
  // held stocks alone (system-trading-pm.js base editor / stocks) — the card must not state the first as the only one
  t("…the Portfolio Value is not said to be \"held stocks + cash\" in every case: the other two bases are named, and the holdings card is pointed to for the one in use",
    rules5.indexOf("(หุ้นที่ถือ + เงินสดรอซื้อ ฐานเดียวกับน้ำหนัก)") < 0 && /ถ้าเงินสดรอซื้อในหน้านั้นยังใช้ไม่ได้ จะคิดเทียบกับมูลค่าหุ้นต่างประเทศใน Quarterly Editor หรือจากหุ้นที่ถือรวมกันแทน \(การ์ดหุ้นที่ถือบอกว่ารอบนี้ใช้ฐานไหน\)/.test(rules5) &&
    /จำนวนเงิน = มูลค่าพอร์ตหุ้นต่างประเทศในหน้า AI Portfolio Manager \(ฐานเดียวกับที่ใช้คิดน้ำหนัก การ์ดหุ้นที่ถือแสดงยอดไว้\) × น้ำหนัก/.test(rules5), rules5.slice(-1400));
  t("…and the word เพดาน is gone from it", rules5.indexOf("เพดาน") < 0);

  console.log("== round six: alerts — a signal that asks for a trade, at the top, for its first 3 trading days ==");
  // the user: "ให้มีการ alert เมื่อครบทุกเงื่อนไข โดยให้เน้นแสดงทันที และค้างไว้ 3 วันแรกที่สัญญาณที่ต้อง action ครบ"
  // META held, falls through its SMA 200 on the last close (Mon 14 Dec) → SELL, day 1 · SHOP's three conditions are met
  // for the first time on that close → BUY, day 1 · PLTR held and healthy all along → HOLD, nothing to alert
  var CRASH = function () { return bars(chain(100, [[287, 1], [1, -250]])); };
  var JUMP = function () { return bars(chain(300, [[287, -0.5], [1, 200]])); };
  function alertSeries(tk) { return tk === "META" ? CRASH() : tk === "SHOP" ? JUMP() : tk === "PLTR" ? up(1) : tk === "CBRS" ? undefined : DOWN(); }
  function alertOf(root) { return root.querySelector("#sdtAlert").innerHTML; }
  function alItem(html, tk) { var i = html.indexOf('data-alert="' + tk + '"'); return i < 0 ? "" : html.slice(html.lastIndexOf("<a", i), html.indexOf("</a>", i)); }
  var AL = page({ series: alertSeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] } });
  var ral = new Root();
  AL.doc.rootEl = ral;
  await AL.P.load(ral);
  var alh = alertOf(ral), alr = resultsOf(ral);
  t("fixture: META SELL and SHOP BUY, each on the first close its condition holds (runBars 1, since 14 Dec) · PLTR a HOLD whose run is long",
    /sdt-b-sell">SELL</.test(rowOf(alr, "META")) && /sdt-b-buy">BUY</.test(rowOf(alr, "SHOP")) && /sdt-b-hold">HOLD</.test(rowOf(alr, "PLTR")), [rowOf(alr, "META").slice(0, 160), rowOf(alr, "SHOP").slice(0, 160)]);
  t("the banner is at the very top of the page, above the config bar: สัญญาณใหม่ที่ต้องลงมือ 2 — META SELL · SHOP BUY, in the table's order",
    ral.boxes[0].id === "sdtAlert" && /<section class="gc-card gc-neutral sdt-card sdt-alert" aria-label="สัญญาณใหม่ที่ต้องลงมือ">/.test(alh) && /สัญญาณใหม่ที่ต้องลงมือ <b>2<\/b>/.test(alh) && count(alh, /class="sdt-alert-item /g) === 2 && alh.indexOf('data-alert="META"') < alh.indexOf('data-alert="SHOP"'), alh.slice(0, 400));
  t("…each says what to do, its grade, which of its 3 days today is, and the close its condition first held on — and links to its tile in the signals block",
    /sdt-badge sdt-b-sell">SELL</.test(alItem(alh, "META")) && /sdt-alert-g">Grade A</.test(alItem(alh, "META")) && /วันที่ 1 จาก 3/.test(alItem(alh, "META")) && /เงื่อนไขครบตั้งแต่ราคาปิด 14 ธ\.ค\./.test(alItem(alh, "META")) &&
    /href="#sdtSig-META"/.test(alItem(alh, "META")) && /sdt-badge sdt-b-buy">BUY</.test(alItem(alh, "SHOP")) && /class="sdt-alert-item sdt-al-sell"/.test(alItem(alh, "META")) && /class="sdt-alert-item sdt-al-buy"/.test(alItem(alh, "SHOP")), alItem(alh, "META"));
  t("…the tiles it links to carry that id and a chip of their own (ใหม่ · วันที่ 1/3) · PLTR, nothing new, has neither",
    /<div class="sdt-sig sdt-sig-sell sdt-sig-isnew" id="sdtSig-META"/.test(alr) && /id="sdtSig-SHOP"/.test(alr) && /<span class="sdt-sig-new">ใหม่ · วันที่ 1\/3<\/span>/.test(sigOf(alr, "META")) && /sdt-sig-new/.test(sigOf(alr, "SHOP")) && alr.indexOf('id="sdtSig-PLTR"') < 0, sigOf(alr, "META").slice(0, 300));
  var kept6 = JSON.parse(AL.store.sdtAlerts_v1 || "null");
  t("…and they are kept for the menu (sdtAlerts_v1): ticker · kind · grade · since · last close · bars · when it ends (Thu 17 Dec 22:00 UTC = 05:00 Thai Fri — Thursday's close is the 4th) · the model (8) · nothing of the user's money",
    !!kept6 && kept6.v === 1 && same(kept6.items.map(function (a) { return a.ticker + ":" + a.kind; }), ["META:SELL", "SHOP:BUY"]) && kept6.items[0].expiresAt === Date.parse("2026-12-17T22:00:00Z") && kept6.items[0].since === "2026-12-14" && kept6.items[0].bars === 1 &&
    same(Object.keys(kept6.items[0]).sort(), ["bars", "expiresAt", "grade", "kind", "last", "model", "since", "ticker", "unconfirmed"]) && kept6.items[0].model === "8" && AL.store.sdtAlerts_v1.indexOf("10000") < 0, kept6);
  t("…the menu is told once (sdt-alerts-changed, count 2) — a redraw that changes nothing tells it nothing", (function () {
    var n = AL.events.filter(function (e) { return e.type === "sdt-alerts-changed"; }).length;
    pick(ral, ".sdt-filter", "data-filter", "BUY").fire("click"); pick(ral, ".sdt-filter", "data-filter", "ALL").fire("click");
    return n === 1 && AL.events[AL.events.length - 1].detail.count === 2 && AL.events.filter(function (e) { return e.type === "sdt-alerts-changed"; }).length === 1;
  })(), AL.events);
  AL.clock.now = "2026-12-16T03:00:00.000Z"; AL.fire("portfolio-privacy-changed");
  t("a day later (Tuesday's close is final): the same alerts, on day 2 of 3 — nothing fetched", /วันที่ 2 จาก 3/.test(alItem(alertOf(ral), "META")) && /ใหม่ · วันที่ 2\/3/.test(sigOf(resultsOf(ral), "META")) && AL.calls.length === 20, alItem(alertOf(ral), "META"));
  AL.clock.now = "2026-12-17T21:59:00.000Z"; AL.fire("portfolio-privacy-changed");
  t("Thursday 21:59 UTC (04:59 Thai Fri), Wednesday's close final: day 3 of 3 — still up", /วันที่ 3 จาก 3/.test(alItem(alertOf(ral), "META")) && count(alertOf(ral), /class="sdt-alert-item /g) === 2);
  AL.clock.now = "2026-12-17T22:00:00.000Z"; AL.fire("portfolio-privacy-changed");
  t("once Thursday's close is final (22:00 UTC Thu = 05:00 Thai Fri) the red banner is gone (no alert item), the chips too, and the menu is told (0 kept) · the signals themselves stay in the block and the table",
    alertOf(ral).indexOf("sdt-alert-item") < 0 && resultsOf(ral).indexOf("sdt-sig-new") < 0 && same(JSON.parse(AL.store.sdtAlerts_v1).items, []) && AL.events[AL.events.length - 1].detail.count === 0 && /sdt-b-sell">SELL</.test(rowOf(resultsOf(ral), "META")) && sigOf(resultsOf(ral), "META") !== "", alertOf(ral));
  // the user (2026-12-17): "เพิ่ม card ที่เน้นเรื่อง จับเจอสัญญาณ ซื้อหรือขาย … ฉันหาไม่เจอนะ หรือ มันมี แต่ยังไม่เกิด" — the card
  // stays in its place once a scan has judged the stocks: with no new signal it says so (calm, not red) and names the
  // latest signal, past its 3 days, still waiting in the signals block below
  var alq = alertOf(ral);
  t("…in its place a calm card: ยังไม่มีสัญญาณใหม่ — what would show here (red, 3 trading days) — and the latest signal: SELL META, condition met from the close of 14 ธ.ค., past its first 3 trading days, linking to its tile",
    /<section class="gc-card gc-neutral sdt-card sdt-alert sdt-alert-empty" aria-label="สัญญาณใหม่ที่ต้องลงมือ">/.test(alq) && /<h2 class="sdt-alert-h">ยังไม่มีสัญญาณใหม่<\/h2>/.test(alq) &&
    alq.indexOf("ค้างไว้ 3 วันทำการแรก") > 0 && /<a class="sdt-alert-last" href="#sdtSig-META">/.test(alq) && /sdt-badge sdt-b-sell">SELL</.test(alq) && /<b>META<\/b>/.test(alq) &&
    alq.indexOf("เงื่อนไขครบตั้งแต่ราคาปิด 14 ธ.ค. — พ้น 3 วันทำการแรกแล้ว") > 0 && alq.indexOf("sdt-alert-item") < 0 && ral.boxes[0].id === "sdtAlert", alq);
  t("alertHtml with the scan's rows and no alert: the latest signal is the one whose condition was met most recently (SHOP 15 ธ.ค. over META 14 ธ.ค.) · a REDUCE already done, a WAIT and a plain HOLD are not signals",
    (function () {
      function r(tk, action, since, notes) { return { ticker: tk, grade: "A", action: action, since: since, runBars: 9, notes: notes || [] }; }
      var h = AL.P.alertHtml([], [r("META", "SELL", "2026-12-14"), r("AMZN", "REDUCE", "2026-12-16", ["reduced"]), r("NVDA", "WAIT", "2026-12-16"), r("PLTR", "HOLD", "2026-12-16"), r("SHOP", "HOLD", "2026-12-15", ["topup"])]);
      return /href="#sdtSig-SHOP"/.test(h) && /sdt-b-hold sdt-b-topup">เติมกลับ</.test(h) && h.indexOf("15 ธ.ค.") > 0 && h.indexOf("META") < 0 && h.indexOf("AMZN") < 0 && h.indexOf("NVDA") < 0 && h.indexOf("PLTR") < 0;
    })());
  t("…no signal at all in the rows: ตอนนี้ไม่มีสัญญาณซื้อ / ขายค้างอยู่ · and before any scan (no rows) still nothing — a card that says \"no new signal\" would be a guess",
    AL.P.alertHtml([], []).indexOf("ตอนนี้ไม่มีสัญญาณซื้อ / ขายค้างอยู่") > 0 && AL.P.alertHtml([], [{ ticker: "PLTR", grade: "A", action: "HOLD", since: null, runBars: null, notes: [] }]).indexOf("ตอนนี้ไม่มีสัญญาณซื้อ / ขายค้างอยู่") > 0 &&
    AL.P.alertHtml([]) === "" && AL.P.alertHtml([], null) === "");
  t("…with alerts running the red banner is drawn as before, whatever the rows (no calm card beside it)", (function () {
    var h = AL.P.alertHtml([{ ticker: "SHOP", kind: "BUY", grade: "A", since: "2026-12-14", last: "2026-12-14", bars: 1, day: 1, expiresAt: 1, unconfirmed: false }], []);
    return /class="gc-card gc-neutral sdt-card sdt-alert"/.test(h) && h.indexOf("sdt-alert-empty") < 0 && h.indexOf("ยังไม่มีสัญญาณใหม่") < 0;
  })());
  AL.clock.now = NOW_ISO; AL.fire("portfolio-privacy-changed");
  pick(ral, ".sdt-tk", "data-tk", "META").fire("click");
  t("META no longer held (tapped off): its SELL alert goes at once — only SHOP is left, on the page and in what the menu reads", count(alertOf(ral), /class="sdt-alert-item /g) === 1 && alItem(alertOf(ral), "SHOP") !== "" && same(JSON.parse(AL.store.sdtAlerts_v1).items.map(function (a) { return a.ticker; }), ["SHOP"]), alertOf(ral).slice(0, 300));
  t("alertHtml: no alert → nothing at all · a grade is text, never markup", AL.P.alertHtml([]) === "" && AL.P.alertHtml(null) === "" &&
    AL.P.alertHtml([{ ticker: "SHOP", kind: "TOPUP", grade: "<S>", since: "2026-12-14", last: "2026-12-14", bars: 1, day: 1, expiresAt: 1, unconfirmed: true }]).indexOf("<S>") < 0 &&
    /sdt-b-hold sdt-b-topup">เติมกลับ</.test(AL.P.alertHtml([{ ticker: "SHOP", kind: "TOPUP", grade: "A", since: "2026-12-14", last: "2026-12-14", bars: 1, day: 1, expiresAt: 1, unconfirmed: true }])) &&
    /sdt-sig-flag">ยังไม่ยืนยัน</.test(AL.P.alertHtml([{ ticker: "SHOP", kind: "REDUCE", grade: "A", since: "2026-12-14", last: "2026-12-14", bars: 1, day: 1, expiresAt: 1, unconfirmed: true }])));
  // the page opened again later: the alerts kept show at once, before (and without) any scan
  var AO = page({ series: alertSeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] } });
  AO.store.sdtAlerts_v1 = AL.store.sdtAlerts_v1;
  var rao = new Root();
  AO.doc.rootEl = rao;
  AO.fire("DOMContentLoaded");
  t("opened again with no scan kept: the alerts kept show at once, while the page says it has no scan yet", alItem(alertOf(rao), "SHOP") !== "" && AO.calls.length === 0, alertOf(rao).slice(0, 200));
  await AO.P.open(rao);
  t("…and still after it settles on the empty state (nothing fetched, nothing thrown away)", /sdt-empty/.test(resultsOf(rao)) && alItem(alertOf(rao), "SHOP") !== "" && AO.calls.length === 0 && same(JSON.parse(AO.store.sdtAlerts_v1).items.map(function (a) { return a.ticker; }), ["SHOP"]));
  // independent review, round six — two tabs. This one (ral) stays on its scan; another tab's Load Latest Data scans an
  // hour later (SHOP fell back: no BUY), keeps that scan and writes its alerts with that scan's time.
  var MINE = AL.kept("sdt_scan_v1"), NEWER = JSON.parse(JSON.stringify(MINE));
  NEWER.scannedAt = MINE.scannedAt + 3600e3; NEWER.series.SHOP = NEWER.series.AMZN;
  var shopBefore = alItem(alertOf(ral), "SHOP");
  var OTHER = JSON.stringify({ v: 1, items: [{ ticker: "LLY", kind: "BUY", grade: "B", since: "2026-12-14", last: "2026-12-14", bars: 1, expiresAt: Date.parse("2026-12-18T00:00:00Z"), unconfirmed: false }], from: NEWER.scannedAt });
  AL.store.sdtAlerts_v1 = OTHER; AL.big.sdt_scan_v1 = JSON.stringify(NEWER);
  pick(ral, ".sdt-filter", "data-filter", "BUY").fire("click"); pick(ral, ".sdt-filter", "data-filter", "ALL").fire("click");
  t("review: two tabs — a redraw in the tab left on the older scan does not wipe the alerts the newer scan wrote (the menu badge keeps them)", AL.store.sdtAlerts_v1 === OTHER, AL.store.sdtAlerts_v1);
  AL.fireWin("storage", { key: "sdtAlerts_v1", newValue: OTHER });
  await flushQ();
  t("…and on hearing of it (storage event) this tab takes up the newer scan kept: SHOP no longer BUY here either, its alert gone, the scan's time is the newer one — nothing fetched",
    shopBefore !== "" && !/sdt-b-buy">BUY</.test(rowOf(resultsOf(ral), "SHOP")) && alItem(alertOf(ral), "SHOP") === "" && AL.calls.length === 20 && JSON.parse(AL.store.sdtAlerts_v1).from === NEWER.scannedAt,
    [rowOf(resultsOf(ral), "SHOP").slice(0, 200), AL.store.sdtAlerts_v1]);
  AL.big.sdt_scan_v1 = JSON.stringify(MINE);   // an older scan kept: a stale event must not take it up
  var evS = AL.fireWin("storage", { key: "sdtAlerts_v1", newValue: JSON.stringify({ v: 1, items: [], from: 5 }) });
  AL.fireWin("storage", { key: "somethingElse", newValue: "x" });
  await flushQ();
  t("…an older scan's list, or another key, changes nothing here", evS.length === 1 && !/sdt-b-buy">BUY</.test(rowOf(resultsOf(ral), "SHOP")) && AL.calls.length === 20);

  console.log("== round six: the stocks watched — add one, stop watching one ==");
  // the user: "ให้สามารถเพิ่มหรือลดหุ้นที่จะ monitor ได้ด้วย"
  var TW = page({ series: function (tk) { return tk === "CRWD" ? up(1) : demoSeries(tk); }, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"], weights: { PLTR: 12 } } });
  var rtw = new Root();
  await TW.P.load(rtw);
  function tkMsg() { var m = rtw.querySelector("#sdtTkMsg"); return m ? m.textContent : null; }
  function addTk(text, grade, viaEnter) {
    var f = rtw.querySelector("#sdtNewTicker"), g = rtw.querySelector("#sdtNewGrade");
    f.value = text; if (grade != null) g.value = String(grade);
    if (viaEnter) (f.listeners.keydown || []).forEach(function (fn) { fn({ type: "keydown", key: "Enter", preventDefault: function () {} }); });
    else rtw.querySelector(".sdt-t-add").fire("click");
  }
  t("the editor lists 19 stocks, each with a × to stop watching it, and a field + grade picker + button to add one (Grade C picked by default)",
    rtw.querySelectorAll(".sdt-t-del").length === 19 && !!rtw.querySelector("#sdtNewTicker") && /<option class="sdt-gname" data-g="2" value="2" selected>C<\/option><\/select><\/label><button type="button" class="gc-btn sdt-t-add">\+ เพิ่มหุ้น<\/button>/.test(configOf(rtw)) &&
    /aria-label="เลิกติดตาม META"/.test(configOf(rtw)) && /หุ้นที่ติดตาม <b>19<\/b> ตัว \(สูงสุด 40\)/.test(configOf(rtw)), configOf(rtw).slice(configOf(rtw).indexOf("sdt-ed-sub"), configOf(rtw).indexOf("sdt-ed-sub") + 500));
  addTk(" crwd ", 1);
  t("add \" crwd \" in Grade B → saved as CRWD, last in the list, in B · the card is rebuilt and says to scan · the keyboard is back on the field",
    TW.saved().tickers.length === 20 && TW.saved().tickers[19] === "CRWD" && TW.saved().gradeOf.CRWD === "B" && tkMsg() === "เพิ่ม CRWD แล้ว — กด Refresh / Scan Signals เพื่อดึงราคาของตัวนี้" && focused && focused.attrs.id === "sdtNewTicker" &&
    /หุ้นที่ติดตาม <b>20<\/b> ตัว/.test(configOf(rtw)) && rtw.querySelectorAll(".sdt-t-del").length === 20, [TW.saved().tickers, tkMsg()]);
  t("…no price was fetched for it: the table has its row (no data), and a line says which ticker has no price yet and how to get one — not counted as a failed load",
    TW.calls.length === 20 && rowOf(resultsOf(rtw), "CRWD") !== "" && /<p class="sdt-warn sdt-unscanned">ยังไม่มีราคาของ CRWD \(เพิ่มเข้ามาหลังการสแกนครั้งล่าสุด\) — กด Refresh \/ Scan Signals เพื่อดึงราคา<\/p>/.test(resultsOf(rtw)) && /โหลดราคาไม่ได้ 1 ตัว: CBRS/.test(resultsOf(rtw)) &&
    pick(rtw, ".sdt-tk", "data-tk", "CRWD") && pick(rtw, ".sdt-tk", "data-tk", "CRWD").getAttribute("aria-pressed") === "false", resultsOf(rtw).slice(resultsOf(rtw).indexOf("sdt-unscanned") - 40, resultsOf(rtw).indexOf("sdt-unscanned") + 260));
  rtw.querySelector("#sdtScan").fire("click");
  await TW.P.load(rtw);
  t("Refresh → 21 requests this time (CRWD's included, beside QQQ) · the line is gone and CRWD has its signal", TW.calls.length === 41 && TW.calls.indexOf("/api/ohlc?symbol=CRWD&days=800") >= 0 && resultsOf(rtw).indexOf("sdt-unscanned") < 0 && /data-action="(BUY|WAIT)"/.test(rowOf(resultsOf(rtw), "CRWD")), rowOf(resultsOf(rtw), "CRWD").slice(0, 200));
  addTk("CRWD");
  t("adding it again is refused — said, nothing saved twice", tkMsg() === "CRWD ติดตามอยู่แล้ว" && TW.saved().tickers.length === 20);
  addTk("sgov", null, true);
  t("SGOV (via Enter) is refused: it is the model's cash", tkMsg() === "SGOV นับเป็นเงินสดของระบบ (Cash / SGOV) จึงไม่ติดตามเป็นหุ้น" && TW.saved().tickers.indexOf("SGOV") < 0);
  addTk("9X");
  t("a ticker that is not one is refused with the rule", /^ใส่ ticker หุ้นสหรัฐ เช่น CRWD หรือ BRK-B/.test(tkMsg()) && TW.saved().tickers.length === 20);
  pick(rtw, ".sdt-t-del", "data-tk", "META").fire("click");
  t("× on META (held by hand) → not watched any more: gone from the list, from the holdings and its grade · its row and signal are gone · said",
    TW.saved().tickers.indexOf("META") < 0 && TW.saved().holdings.indexOf("META") < 0 && !("META" in TW.saved().gradeOf) && rowOf(resultsOf(rtw), "META") === "" && tkMsg() === "เลิกติดตาม META แล้ว" && /หุ้นที่ติดตาม <b>19<\/b> ตัว/.test(configOf(rtw)), TW.saved());
  pick(rtw, ".sdt-t-del", "data-tk", "PLTR").fire("click");
  t("× on PLTR → its typed weight goes with it (it must not come back if PLTR is added again)", !("PLTR" in TW.saved().weights) && TW.saved().holdings.length === 0);
  pick(rtw, ".sdt-t-del", "data-tk", "CBRS").fire("click");
  t("× on CBRS (the one that failed to load) → it is no longer reported as failed", resultsOf(rtw).indexOf("โหลดราคาไม่ได้") < 0, resultsOf(rtw).indexOf("โหลดราคาไม่ได้"));
  t("every add / remove button still has exactly one handler after the rebuilds", rtw.querySelectorAll(".sdt-t-del").every(function (b) { return (b.listeners.click || []).length === 1; }) && (rtw.querySelector(".sdt-t-add").listeners.click || []).length === 1 && (rtw.querySelector("#sdtNewTicker").listeners.keydown || []).length === 1);
  var resetB = rtw.querySelector(".sdt-g-reset"); resetB.fire("click"); rtw.querySelector(".sdt-g-reset").fire("click");
  t("reset (two taps) → Model 7C's 19 again (META, PLTR, CBRS back · CRWD gone) — and the list is no longer stored (the default needs no copy)",
    same(TW.P.loadConfig().tickers, ALL) && !("tickers" in TW.saved()) && rtw.querySelectorAll(".sdt-t-del").length === 19, TW.saved());
  var ONE = page({ series: demoSeries, storedV2: { source: "manual", tickers: ["PLTR"] } }), rone = new Root();
  await ONE.P.load(rone);
  t("the last stock watched cannot be removed: its × is disabled and says why", ONE.P.loadConfig().tickers.length === 1 && /sdt-t-del" data-tk="PLTR" disabled aria-label="เลิกติดตาม PLTR ไม่ได้ — ต้องเหลืออย่างน้อยหนึ่งตัว"/.test(configOf(rone)) && ONE.calls.length === 2, configOf(rone).slice(configOf(rone).indexOf("sdt-ed-stocks"), configOf(rone).indexOf("sdt-ed-stocks") + 400));

  console.log("== round six: Load Latest Data, from any page ==");
  // the user: "จะมีการดึงข้อมูลใหม่ก็ต่อเมื่อ กด 'Load Latest Data' หรือ ... กด 'Refresh / Scan Signals' เท่านั้นพอ"
  var LD = page({ series: demoSeries, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] }, big: { sdt_scan_v1: KEPT_SCAN } });
  var rld = new Root();
  LD.doc.rootEl = rld;
  LD.fire("DOMContentLoaded");
  await LD.P.open(rld);
  t("this page open, a scan kept: drawn, nothing fetched", LD.calls.length === 0 && /<table/.test(resultsOf(rld)));
  LD.clock.now = "2026-12-16T01:00:00.000Z";
  await LD.S.onDataLoaded();
  t("Load Latest Data (system-trading-store.js onDataLoaded, which the menu calls) runs THIS page's scan while it is open: 20 requests, the page redrawn, the new scan kept",
    LD.calls.length === 20 && /<table/.test(resultsOf(rld)) && LD.kept("sdt_scan_v1").scannedAt === Date.parse("2026-12-16T01:00:00.000Z") && rld.mounts === 1, [LD.calls.length, LD.kept("sdt_scan_v1").scannedAt]);

  console.log("== round seven: the real trades card — fills kept with Decision Journal ==");
  // the user: "อยาก track ได้ด้วยว่า กำไร ขาดทุน แต่ละไม้เท่าไหร่ แล้วรวมทั้งหมด" — the fills live in Decision Journal's own
  // document (made-up rows here), tagged source "sdt", with the broker's baht and the signal they came from
  function tick() { return new Promise(function (r) { setTimeout(r, 5); }); }
  // the day a fill is dated is the US trading day (New York's date): 15:00 UTC on 15 ธ.ค. is 10:00 that morning in New York
  var TJ_NOW = "2026-12-15T15:00:00.000Z", TODAY = "2026-12-15";
  function jfill(id, date, tk, side, qty, price, thb, signal) {
    return { id: id, createdAt: date + "T02:00:00.000Z", updatedAt: date + "T02:00:00.000Z", date: date, symbol: tk, side: side, qty: qty, price: price, currency: "USD", fee: 0, note: "", entryId: null, source: "sdt", thb: thb, signal: signal };
  }
  var J_OTHER = { id: "t_other001", createdAt: "2026-11-01T01:00:00.000Z", updatedAt: "2026-11-01T01:00:00.000Z", date: "2026-11-01", symbol: "AAPL", side: "buy", qty: 1, price: 200, currency: "USD", fee: 0, note: "", entryId: null };
  var J_UNTAG = { id: "t_untag001", createdAt: "2026-12-03T01:00:00.000Z", updatedAt: "2026-12-03T01:00:00.000Z", date: "2026-12-03", symbol: "AMZN", side: "buy", qty: 3, price: 230, currency: "USD", fee: 1.5, note: "จาก Journal", entryId: null };
  var J_ENTRY = { id: "e_entry001", createdAt: "2026-11-02T01:00:00.000Z", updatedAt: "2026-11-02T01:00:00.000Z", date: "2026-11-02", symbol: "NVDA", action: "hold", note: "ดูต่อ" };
  var F1 = jfill("t_shopbuy1", "2026-11-10", "SHOP", "buy", 2, 600, 41000, { date: "2026-11-07", close: 598, action: "BUY", thb: 40000, shares: 1.9 });
  var F2 = jfill("t_shopsel1", "2026-12-01", "SHOP", "sell", 2, 650, 44500, { date: "2026-11-28", close: 655, action: "SELL", thb: 44000, shares: 2 });
  var F3 = jfill("t_pltrbuy1", "2026-12-02", "PLTR", "buy", 10, 380, 129000, null);
  var JDOC = { v: 1, updatedAt: "2026-12-03T01:00:00.000Z", entries: [J_ENTRY], trades: [J_OTHER, F1, F2, F3, J_UNTAG], haLaunchedAt: "2026-11-16" };
  var MANUAL = { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] };
  function trOf(r) { return r.querySelector("#sdtTrades").innerHTML; }
  function formOf(r) { return r.querySelector("#sdtTrForm").innerHTML; }
  function srv(J, id) { return (J.jr.doc && J.jr.doc.trades || []).filter(function (x) { return x.id === id; })[0] || null; }
  var noBahtAttr = function (h) { return !/(?:title|aria-label)="[^"]*฿/.test(h); };

  var TJ = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW }), rt = new Root();
  TJ.doc.rootEl = rt;
  await TJ.P.load(rt);
  await tick();
  var c0 = trOf(rt);
  t("the trades card sits after the results: Decision Journal's document is read once (one GET) — nothing is written when no fill waits", TJ.jr.gets === 1 && TJ.jr.puts.length === 0 && /id="sdtTradesCard"/.test(c0) && /ผลการเทรดจริง/.test(c0), [TJ.jr.gets, TJ.jr.puts.length]);
  t("…the big number is the total in the broker's baht: SHOP realized +฿3,500 (44,500 − 41,000) + PLTR floating ≈ +฿2,920 (10 × $388 × 34 − 129,000) = +฿6,420 · +3.78% of the ฿170,000 bought · the rate and the close it was marked at are named",
    /sdt-tr-total sdt-up">\+฿6,420</.test(c0) && /sdt-tr-pct sdt-up">\+3\.78%</.test(c0) && /รับรู้แล้ว \+฿3,500 · ลอยตัว ≈ \+฿2,920 \(ราคาปิด 14 ธ\.ค\. · USD\/THB 34\.00 ECB\)/.test(c0) && /% = กำไร ÷ เงินบาทที่ซื้อทั้งหมด/.test(c0), text(c0).slice(0, 700));
  t("…win rate over closed round trips only: ชนะ 1 จาก 1 — one green dot (the open PLTR is not counted)", /<b>ชนะ 1<\/b> จาก 1 ไม้ที่ปิดแล้ว/.test(c0) && count(c0, /sdt-dot sdt-dot-w/g) === 1 && count(c0, /sdt-dot-[lf]/g) === 0);
  t("…against the signal: bought 0.33% above its close ($600 vs $598) · sold 0.76% below ($650 vs $655) · size on average 102% of what the system said (41,000 ÷ 40,000 and 44,500 ÷ 44,000)",
    /ซื้อแพงกว่าสัญญาณ 0\.33%<\/span> โดยเฉลี่ย \(1 ครั้ง\)/.test(c0) && /ขายได้ต่ำกว่าสัญญาณ 0\.76%<\/span> โดยเฉลี่ย \(1 ครั้ง\)/.test(c0) && /ขนาดเฉลี่ย 102% ของที่ระบบบอก \(2 ครั้ง\)/.test(c0), text(c0).slice(0, 900));
  t("…round trips: PLTR held (≈ +฿2,920 +2.26%) listed before SHOP closed (+฿3,500 +8.54% · 10 พ.ย. – 1 ธ.ค. · 2 รายการ)",
    c0.indexOf('data-cy="PLTR|') > 0 && c0.indexOf('data-cy="PLTR|') < c0.indexOf('data-cy="SHOP|') && /ถืออยู่<\/span><b class="sdt-cy-tk">PLTR<\/b><span class="sdt-cy-pnl sdt-up">≈ \+฿2,920 <small>\+2\.26%<\/small>/.test(c0) &&
      /ปิดแล้ว<\/span><b class="sdt-cy-tk">SHOP<\/b><span class="sdt-cy-pnl sdt-up">\+฿3,500 <small>\+8\.54%<\/small>/.test(c0) && /10 พ\.ย\. – 1 ธ\.ค\. · 2 รายการ/.test(c0));
  t("…SHOP against the system, exactly (USD, price only): real +8.33% · at the signal's closes +9.53% · the system's sizes +9.53% — 1.2 points below the system · the gap is $14.00 of price and $5.70 of size",
    /ราคาหุ้นล้วน \(USD\) \+8\.33% · ถ้าได้ราคาสัญญาณ \+9\.53% · <b>ระบบเป๊ะ<\/b> \(ขนาดตามระบบ\) \+9\.53%/.test(c0) && /ต่ำกว่าระบบเป๊ะ 1\.2 จุด/.test(c0) && /ต่างเพราะราคา −\$14\.00 · เพราะขนาด \+\$5\.70/.test(c0), text(c0.slice(c0.indexOf('data-cy="SHOP|'))).slice(0, 900));
  t("…PLTR (bought before any signal was kept) cannot be set against the system, and says why · its fill reads ไม่มีราคาสัญญาณ",
    /เทียบกับระบบเป๊ะไม่ได้ — มีรายการที่ไม่มีราคาสัญญาณ/.test(c0) && /data-fill="t_pltrbuy1"[\s\S]*?ไม่มีราคาสัญญาณ/.test(c0) && /ถือ 10 หุ้น · ต้นทุนบาทที่เหลือ ฿129,000 · มูลค่า ≈ ฿131,920 \(ราคาปิด 14 ธ\.ค\. \$388\.00\)/.test(c0));
  t("…a journal trade of a watched stock that is not tagged (AMZN) is offered to be counted in · one of a stock not watched (AAPL) is not",
    /sdt-tr-tag" data-id="t_untag001"/.test(c0) && c0.indexOf("t_other001") < 0 && /ยังไม่ได้นับเป็นของระบบ <b>1<\/b>/.test(c0));
  t("…no ฿ in any title or aria-label, and every signal tile carries บันทึกว่าทำแล้ว (META SELL · SHOP BUY)",
    noBahtAttr(c0) && noBahtAttr(resultsOf(rt)) && ["META", "SHOP"].every(function (tk) { return !!pick(rt, ".sdt-sig-log", "data-log", tk); }) && rt.querySelectorAll(".sdt-sig-log").length === count(resultsOf(rt), /class="sdt-sig sdt-sig-/g),
    rt.querySelectorAll(".sdt-sig-log").map(function (b) { return b.getAttribute("data-log"); }));

  TJ.lock.on = true; TJ.fire("portfolio-privacy-changed");
  var cl = trOf(rt);
  t("lock → every baht and share count on the card is XXX — percentages, prices and the win rate stay (no 6,420 · 3,500 · 2,920 · 41,000 · 129,000 left)",
    cl.indexOf("฿XXX") >= 0 && !/฿\d/.test(cl) && !/6,420|3,500|2,920|41,000|129,000|131,920/.test(cl) && /\+3\.78%/.test(cl) && /\$600\.00/.test(cl) && /<b>ชนะ 1<\/b>/.test(cl) && /ถือ XXX หุ้น/.test(cl), text(cl).slice(0, 600));
  t("…dollar amounts too ($XXX) · edit and count-in buttons are disabled and say why (no ฿ in their labels)",
    /ต่างเพราะราคา \$XXX · เพราะขนาด \$XXX/.test(cl) && rt.querySelectorAll(".sdt-tr-edit").length === 3 && rt.querySelectorAll(".sdt-tr-edit").every(function (b) { return b.disabled && b.getAttribute("aria-label") === "ปลดล็อกก่อนแก้ไม้"; }) &&
      rt.querySelectorAll(".sdt-tr-tag").every(function (b) { return b.disabled; }) && noBahtAttr(cl));
  pick(rt, ".sdt-sig-log", "data-log", "SHOP").fire("click");
  // 2026-12-24 (the user: "ให้ใส่เป็นจำนวนเงินบาทไปเลย ไม่ต้องมีจำนวนหุ้น หรือ ราคาที่ได้") — the form takes the baht only: the
  //   shares are worked out from it at the signal's close × the rate, said on the line under the fields
  function calcOf(r) { var c = (r || rt).querySelector("#sdtTrCalc"); return c ? c.textContent : ""; }
  function pmTxtOf(r) { var c = (r || rt).querySelector("#sdtTrPmTxt"); return c ? c.textContent : ""; }
  function fillRowOf(html, id) { var m = new RegExp('<tr class="sdt-fill[^"]*" data-fill="' + id + '">[\\s\\S]*?</tr>').exec(html); return m ? m[0] : ""; }
  function q6(v) { return Math.round(v * 1e6) / 1e6; }
  t("locked: บันทึกว่าทำแล้ว on SHOP opens the form (baht only): the ticker, the side, a baht field — no share count, no price · the signal line and the hint mask the system's baht · the close the shares will be worked out at is named",
    rt.querySelector("#sdtTrTicker").value === "SHOP" && rt.querySelector("#sdtTrSide").value === "buy" && !rt.querySelector("#sdtTrQty") && !rt.querySelector("#sdtTrPrice") &&
      rt.querySelector("#sdtTrThb").value === "" && rt.querySelector("#sdtTrThb").getAttribute("placeholder") === "≈ XXX" && /ระบบบอก ≈ ฿XXX — ใส่ยอดบาทที่ซื้อขายได้จริง/.test(formOf(rt)) &&
      /ราคาปิดของสัญญาณ 14 ธ\.ค\. \$676\.00 × USD\/THB 34\.00/.test(calcOf()) && !/฿\d/.test(formOf(rt)) && noBahtAttr(formOf(rt)), [formOf(rt).slice(0, 500), calcOf()]);
  rt.querySelector(".sdt-trf-cancel").fire("click");
  t("ยกเลิก → the form goes, + บันทึกไม้ is back on the card", formOf(rt) === "" && !!rt.querySelector(".sdt-tr-new"));
  TJ.lock.on = false; TJ.fire("portfolio-privacy-changed");
  t("unlock → the figures come back", /\+฿6,420/.test(trOf(rt)) && rt.querySelectorAll(".sdt-tr-edit").every(function (b) { return !b.disabled; }));

  pick(rt, ".sdt-sig-log", "data-log", "SHOP").fire("click");
  var shopSh = 0.07;   // ฿1,500 ÷ ($676 × 34) = 0.0653 → the engine's share count, to 2 decimals — kept with the signal
  t("บันทึกว่าทำแล้ว on SHOP (unlocked): today, SHOP, buy, the baht field empty with the system's amount as its hint (≈ 1,500) and the keyboard on it · the line under the fields: the shares are worked out from the baht ÷ ($676 × 34)",
    rt.querySelector("#sdtTrDate").value === TODAY && rt.querySelector("#sdtTrThb").value === "" && rt.querySelector("#sdtTrThb").getAttribute("placeholder") === "≈ 1,500" &&
      /จากสัญญาณ <b>BUY<\/b> ราคาปิด 14 ธ\.ค\. \$676\.00 · ระบบบอก ≈ ฿1,500 — ใส่ยอดบาทที่ซื้อขายได้จริง/.test(formOf(rt)) && !!focused && focused.attrs.id === "sdtTrThb" &&
      calcOf() === "จำนวนหุ้นคิดให้จากยอดบาท ÷ (ราคาปิดของสัญญาณ 14 ธ.ค. $676.00 × USD/THB 34.00)" && !rt.querySelector(".sdt-tr-new"), [calcOf(), rt.querySelector("#sdtTrThb").getAttribute("placeholder")]);
  var shopQ = q6(1860 / (676 * 34));   // 0.080926
  var dType = rt.querySelector("#sdtTrForm").draws;
  rt.querySelector("#sdtTrThb").value = "1,860"; rt.querySelector("#sdtTrThb").fire("input");
  t("typing ฿1,860 → ≈ 0.080926 หุ้น (1,860 ÷ ($676 × 34)), said in place — the form is not rebuilt",
    calcOf() === "คิดเป็น ≈ 0.080926 หุ้น (ยอดบาท ÷ ราคาปิดของสัญญาณ 14 ธ.ค. $676.00 × USD/THB 34.00)" && rt.querySelector("#sdtTrForm").draws === dType, calcOf());
  t("…a page without the AI Portfolio Manager writer (the page these older checks were written against): the box is there, disabled, and says why",
    !!rt.querySelector("#sdtTrPm") && rt.querySelector("#sdtTrPm").disabled === true && /ยังปรับ AI Portfolio Manager ไม่ได้/.test(pmTxtOf()), pmTxtOf());
  rt.querySelector(".sdt-trf-save").fire("click");
  await tick();
  var put1 = TJ.jr.puts[0] || { trades: [], entries: [] }, mine = put1.trades.filter(function (x) { return x.symbol === "SHOP" && x.date === TODAY; })[0];
  t("บันทึก → the server's copy is read fresh, merged, PUT whole, then read again to see the fill there (1 PUT · 3 GETs in all)", TJ.jr.puts.length === 1 && TJ.jr.gets === 3, [TJ.jr.puts.length, TJ.jr.gets]);
  t("…the PUT keeps everything that was there, untouched: the journal entry, AAPL and AMZN, the three fills — and haLaunchedAt of the home action box",
    put1.haLaunchedAt === "2026-11-16" && put1.entries.length === 1 && same(put1.entries[0], J_ENTRY) && put1.trades.length === 6 &&
      [J_OTHER, F1, F2, F3, J_UNTAG].every(function (x) { return put1.trades.some(function (y) { return same(y, x); }); }), put1.trades.map(function (x) { return x.id; }));
  t("…the new fill: tagged sdt, the baht as typed (1,860 with a comma), the shares worked out (0.080926), the signal's close as its price ($676 · px signal · the rate 34 kept), USD, fee 0 — and the signal it came from (14 ธ.ค. · $676 · BUY · ฿1,500 · the system's shares)",
    !!mine && mine.source === "sdt" && mine.qty === shopQ && mine.price === 676 && mine.px === "signal" && mine.fx === 34 && mine.thb === 1860 && mine.currency === "USD" && mine.fee === 0 && /^t_/.test(mine.id) && mine.entryId === null &&
      mine.all === undefined && mine.pmWant === undefined && mine.pm === null &&
      !!mine.signal && mine.signal.date === "2026-12-14" && mine.signal.close === 676 && mine.signal.action === "BUY" && mine.signal.thb === 1500 && Math.abs(mine.signal.shares - shopSh) < 1e-9, mine);
  var shopCy = (function (h) { var i = h.indexOf('<details class="sdt-cy sdt-cy-open" data-cy="SHOP|'); return i < 0 ? "" : h.slice(i, h.indexOf("</details>", i)); })(trOf(rt));
  t("…the form closes · the card says it was saved and where it lives · the new SHOP round trip is opened: its shares read ≈ 0.080926 (worked out — said under the fills) · 124% of the size the system said · no price slip, no \"ถ้าได้ราคาสัญญาณ\", no \"เท่าราคาสัญญาณ\" on its summary (its price IS the signal's close) · nothing waits",
    formOf(rt) === "" && /บันทึกไม้ SHOP แล้ว \(อยู่ในรายการด้านล่าง และใน Decision Journal\)/.test(trOf(rt)) && TJ.store.sdtJournalPending_v1 === "[]" && count(trOf(rt), /data-cy="SHOP\|/g) === 2 &&
      /\sopen$/.test(shopCy.slice(0, shopCy.indexOf(">"))) && /≈ 0\.080926/.test(shopCy) && /sdt-cy-estnote/.test(shopCy) && /124% ของขนาดที่ระบบบอก/.test(shopCy) &&
      shopCy.indexOf("ถ้าได้ราคาสัญญาณ") < 0 && shopCy.indexOf("แพงกว่าสัญญาณ") < 0 && shopCy.indexOf("sdt-cy-sys") < 0, text(shopCy).slice(0, 700));

  // ---- the form refuses what it cannot keep — and says why
  function fset(id, v) { var el = rt.querySelector(id); el.value = v; return el; }
  function trMsg() { var m = rt.querySelector("#sdtTrMsg"); return m ? m.textContent : ""; }
  function trSave() { rt.querySelector(".sdt-trf-save").fire("click"); }
  function formDraws() { return rt.querySelector("#sdtTrForm").draws; }
  rt.querySelector(".sdt-tr-new").fire("click");
  t("+ บันทึกไม้ → an empty form dated today (buy), the keyboard on the ticker · three sides: ซื้อ · ขายบางส่วน · ขายหมด · no share or price field",
    formOf(rt).indexOf('id="sdtTrFormCard"') > 0 && rt.querySelector("#sdtTrDate").value === TODAY && rt.querySelector("#sdtTrSide").value === "buy" && rt.querySelector("#sdtTrTicker").value === "" && !!focused && focused.attrs.id === "sdtTrTicker" &&
      /<option value="buy" selected>ซื้อ<\/option><option value="sell">ขายบางส่วน<\/option><option value="sellall">ขายหมด<\/option>/.test(formOf(rt)) && !rt.querySelector("#sdtTrQty") && !rt.querySelector("#sdtTrPrice"));
  trSave();
  t("no ticker → refused, said, the field marked invalid", /ใส่ ticker หุ้นสหรัฐ/.test(trMsg()) && rt.querySelector("#sdtTrTicker").getAttribute("aria-invalid") === "true" && TJ.jr.puts.length === 1, trMsg());
  fset("#sdtTrTicker", "pltr"); var bBad = fset("#sdtTrThb", "26500"); bBad.validity = { badInput: true };
  trSave();
  t("a baht the browser could not read (validity.badInput — the field reports \"26500\" but holds a typo) → refused, not taken as 26,500", /ใส่ยอดบาทที่โบรกตัด/.test(trMsg()) && rt.querySelector("#sdtTrThb").getAttribute("aria-invalid") === "true" && TJ.jr.puts.length === 1, trMsg());
  bBad.validity = { badInput: false };
  var said0 = [];
  ["0", "-3", "1e3", "abc", " ", ""].forEach(function (v) { fset("#sdtTrThb", v); trSave(); said0.push(/ใส่ยอดบาทที่โบรกตัด/.test(trMsg())); });
  t("…0 · −3 · 1e3 · text · a space · nothing → each refused (never 0, never a guess): the broker's baht is what everything is counted from", said0.every(Boolean) && TJ.jr.puts.length === 1, said0);
  fset("#sdtTrThb", "13260"); fset("#sdtTrDate", "2026-12-20");
  trSave();
  t("a day after today → refused", /วันที่ซื้อขายต้องไม่เกินวันนี้/.test(trMsg()) && TJ.jr.puts.length === 1, trMsg());
  var dSide = formDraws(), q140 = q6(140000 / (388 * 34));
  fset("#sdtTrDate", TODAY).fire("change"); fset("#sdtTrSide", "sell").fire("change"); fset("#sdtTrThb", "140000").fire("input");
  t("sell PLTR (ขายบางส่วน) → its shares worked out at the close before the day traded (14 ธ.ค. $388) — said in place, the form not rebuilt (the keyboard stays where it was)",
    calcOf() === "คิดเป็น ≈ " + q140 + " หุ้น (ยอดบาท ÷ ราคาปิดของสัญญาณ 14 ธ.ค. $388.00 × USD/THB 34.00)" && formDraws() === dSide && rt.querySelector("#sdtTrTicker").value === "pltr", [calcOf(), formDraws() - dSide]);
  trSave();
  t("ขายบางส่วน for ฿140,000 — at least what the 10 held are worth (≈ ฿131,920 at $388 × 34) → refused: choose ขายหมด · the side marked",
    /ยอดนี้เท่ากับหรือมากกว่าที่ถืออยู่ \(≈ ฿131,920\) — เลือก “ขายหมด”/.test(trMsg()) && rt.querySelector("#sdtTrSide").getAttribute("aria-invalid") === "true" && TJ.jr.puts.length === 1, trMsg());
  fset("#sdtTrSide", "sellall").fire("change");
  t("ขายหมด → the line says what is sold: the 10 the record holds that day (not the baht ÷ the close)", calcOf() === "ขายหมด 10 หุ้น (ที่ถืออยู่ในบันทึก ณ วันนั้น)" && formDraws() === dSide, calcOf());
  var dKeys = formDraws();
  fset("#sdtTrSide", "sell").fire("change");
  ["M", "MS", "MSF", "MSFT"].forEach(function (v) { fset("#sdtTrTicker", v).fire("input"); });
  fset("#sdtTrThb", "13600");
  trSave();
  t("sell MSFT, never bought in the record (held from before) → refused: record the old buy first, with its date and baht", /ยังไม่มีไม้ซื้อของ MSFT ในบันทึก — บันทึกไม้ซื้อเดิมก่อน \(วันที่และยอดบาทที่ซื้อจริง\)/.test(trMsg()) && TJ.jr.puts.length === 1, trMsg());
  t("…typing the ticker one key at a time (M · MS · MSF · MSFT) and the refusal never rebuilt the form", formDraws() === dKeys, formDraws() - dKeys);
  fset("#sdtTrSide", "buy").fire("change"); fset("#sdtTrTicker", "PLTR").fire("input"); fset("#sdtTrThb", "13260").fire("input");
  var pltrQ = q6(13260 / (388 * 34));   // 1.005155
  trSave();
  await tick();
  var pltr2 = TJ.jr.doc.trades.filter(function (y) { return y.symbol === "PLTR" && y.thb === 13260; })[0];
  t("a PLTR buy typed by hand (no tile: nothing to set the baht against) → saved at once: ≈ 1.005155 shares at the close before the day traded · the PLTR round trip now has 2 fills",
    TJ.jr.puts.length === 2 && !!pltr2 && pltr2.qty === pltrQ && pltr2.price === 388 && pltr2.px === "signal" && /data-cy="PLTR\|[^"]*"[\s\S]*?ตั้งแต่ 2 ธ\.ค\. · 2 รายการ/.test(trOf(rt)), pltr2);
  t("…a fill typed by hand keeps the close the system acted on: the last kept bar before the day traded (PLTR 14 ธ.ค. $388), no action, no size",
    !!pltr2 && same(pltr2.signal, { date: "2026-12-14", close: 388, action: null, thb: null, shares: null }));
  pick(rt, ".sdt-sig-log", "data-log", "SHOP").fire("click");
  fset("#sdtTrThb", "44");
  trSave();
  t("baht far from what the system said (฿44 typed — dollars? — against ≈ ฿1,500, more than 5× apart): asked once more, the button reads ยืนยันบันทึก, nothing sent",
    /ยอดบาทต่างจากที่ระบบบอก \(≈ ฿1,500\) เกิน 5 เท่า — พิมพ์เป็นดอลลาร์หรือเปล่า\?/.test(trMsg()) && rt.querySelector(".sdt-trf-save").textContent === "ยืนยันบันทึก" && TJ.jr.puts.length === 2, trMsg());
  trSave();
  await tick();
  t("…ยืนยันบันทึก → kept as typed (the user knows their broker): PUT · ฿44 → ≈ 0.001914 shares", TJ.jr.puts.length === 3 && TJ.jr.doc.trades.some(function (x) { return x.symbol === "SHOP" && x.thb === 44 && x.qty === q6(44 / (676 * 34)); }), TJ.jr.puts.length);

  // ---- the server says no → the fill waits in this browser, is shown, and is sent again
  TJ.jr.fail.put = 401;
  rt.querySelector(".sdt-tr-new").fire("click");
  fset("#sdtTrTicker", "PLTR"); fset("#sdtTrSide", "sell").fire("change"); fset("#sdtTrThb", "67000");
  trSave();
  await tick();
  var waiting = JSON.parse(TJ.store.sdtJournalPending_v1 || "[]");
  t("a PUT refused (401) → the fill waits in localStorage sdtJournalPending_v1, already counted on the card · the card says it is not on the server yet, why, and offers ส่งอีกครั้ง",
    waiting.length === 1 && waiting[0].side === "sell" && waiting[0].qty === q6(67000 / (388 * 34)) && !srv(TJ, waiting[0].id) && /ยังไม่ถึงเซิร์ฟเวอร์ 1 ไม้ — ต้องเข้าสู่ระบบก่อน \(HTTP 401\)/.test(trOf(rt)) && !!rt.querySelector(".sdt-tr-retry") &&
      /data-cy="PLTR\|[^"]*"[\s\S]*?3 รายการ/.test(trOf(rt)), [waiting.length, waiting[0] && waiting[0].qty, text(trOf(rt)).slice(0, 300)]);
  t("…and the card does not also say it was saved (no green บันทึกไม้ PLTR แล้ว beside the red line)", trOf(rt).indexOf("บันทึกไม้ PLTR แล้ว") < 0 && trOf(rt).indexOf("sdt-tr-ok") < 0, text(trOf(rt)).slice(0, 300));
  TJ.jr.fail.put = undefined;
  rt.querySelector(".sdt-tr-retry").fire("click");
  await tick();
  t("ส่งอีกครั้ง → on the server, nothing waits, the warning is gone — the card says it arrived", !!srv(TJ, waiting[0].id) && TJ.store.sdtJournalPending_v1 === "[]" && trOf(rt).indexOf("ยังไม่ถึงเซิร์ฟเวอร์") < 0 && /ส่งถึงเซิร์ฟเวอร์แล้ว/.test(trOf(rt)), text(trOf(rt)).slice(0, 300));

  // ---- another device wrote at the same moment and its copy won: sent once more · lost twice: kept waiting
  var lose = 1;
  TJ.jr.onGet = function () { if (lose > 0 && TJ.jr.doc && TJ.jr.doc.trades.some(function (x) { return x.note === "race"; })) { lose--; TJ.jr.doc.trades = TJ.jr.doc.trades.filter(function (x) { return x.note !== "race"; }); } };
  var putsWas = TJ.jr.puts.length;
  rt.querySelector(".sdt-tr-new").fire("click");
  fset("#sdtTrTicker", "PLTR"); fset("#sdtTrThb", "13200"); fset("#sdtTrNote", "race");
  trSave();
  await tick();
  t("the check-read after the PUT does not find the fill (another device's copy won) → sent once more, then found: 2 PUTs, nothing waits",
    TJ.jr.puts.length === putsWas + 2 && TJ.jr.doc.trades.some(function (x) { return x.note === "race"; }) && TJ.store.sdtJournalPending_v1 === "[]", [TJ.jr.puts.length - putsWas]);
  lose = 99;
  TJ.jr.doc.trades = TJ.jr.doc.trades.filter(function (x) { return x.note !== "race"; });
  rt.querySelector(".sdt-tr-new").fire("click");
  fset("#sdtTrTicker", "PLTR"); fset("#sdtTrThb", "13200"); fset("#sdtTrNote", "race");
  trSave();
  await tick();
  t("…lost twice → not dropped: it waits, and the card says the server does not show it yet", JSON.parse(TJ.store.sdtJournalPending_v1).length === 1 && /ยังไม่เห็นไม้ที่ส่งบนเซิร์ฟเวอร์/.test(trOf(rt)));
  TJ.jr.onGet = null;
  rt.querySelector(".sdt-tr-retry").fire("click");
  await tick();
  t("…ส่งอีกครั้ง once the other device is quiet → there", TJ.store.sdtJournalPending_v1 === "[]" && TJ.jr.doc.trades.filter(function (x) { return x.note === "race"; }).length === 1);
  pick(rt, ".sdt-sig-log", "data-log", "SHOP").fire("click");
  fset("#sdtTrTicker", "PLTR").fire("input"); fset("#sdtTrThb", "13200"); fset("#sdtTrNote", "switched");
  trSave();
  await tick();
  t("opened from SHOP's tile but saved as PLTR → SHOP's signal is not PLTR's: the close before the day traded instead (14 ธ.ค. $388, no action, no size) — and no 5× question against SHOP's ฿1,500",
    (function () { var x = TJ.jr.doc.trades.filter(function (y) { return y.note === "switched"; })[0]; return !!x && x.symbol === "PLTR" && x.price === 388 && same(x.signal, { date: "2026-12-14", close: 388, action: null, thb: null, shares: null }); })(), trMsg());

  // ---- edit · count in · delete
  var f2Was = srv(TJ, "t_shopsel1");
  pick(rt, ".sdt-tr-edit", "data-id", "t_shopsel1").fire("click");
  t("แก้ on SHOP's sell (it sold all 2 held — recorded before ขายหมด was kept as such) → the form as ขายหมด, its baht 44500, ลบไม้นี้ · the line says the 2 held are sold",
    /<h2 class="sdt-tr-h">แก้ไม้<\/h2>/.test(formOf(rt)) && rt.querySelector("#sdtTrSide").value === "sellall" && rt.querySelector("#sdtTrThb").value === "44500" && !!rt.querySelector(".sdt-trf-del") &&
      calcOf() === "ขายหมด 2 หุ้น (ที่ถืออยู่ในบันทึก ณ วันนั้น)", [rt.querySelector("#sdtTrSide").value, calcOf()]);
  fset("#sdtTrThb", "44300");
  trSave();
  await tick();
  var f2Now = srv(TJ, "t_shopsel1");
  t("…changed baht saved: same id, same createdAt, a newer updatedAt, the signal kept · kept as ขายหมด (all) of the 2 held · recorded before baht-only with shares that match its baht (2 × $650 × 34 ≈ ฿44,300): its real price $650 stays (review I8) · SHOP's closed round trip now +฿3,300",
    f2Now.thb === 44300 && f2Now.qty === 2 && f2Now.all === true && f2Now.price === 650 && f2Now.px === undefined && f2Now.createdAt === f2Was.createdAt && f2Now.updatedAt > f2Was.updatedAt && same(f2Now.signal, F2.signal) &&
      /ปิดแล้ว<\/span><b class="sdt-cy-tk">SHOP<\/b><span class="sdt-cy-pnl sdt-up">\+฿3,300/.test(trOf(rt)), f2Now);
  pick(rt, ".sdt-tr-edit", "data-id", "t_shopbuy1").fire("click");
  rt.querySelector(".sdt-trf-del").fire("click");
  t("ลบไม้นี้ asks for a second tap", rt.querySelector(".sdt-trf-del").textContent === "กดอีกครั้งเพื่อลบไม้นี้" && !!srv(TJ, "t_shopbuy1").qty);
  rt.querySelector(".sdt-trf-del").fire("click");
  t("…deleting the buy the later sell stands on → refused, said", /ลบแล้วไม้ขายที่ตามมาจะขายเกินที่ถือ/.test(trMsg()) && !srv(TJ, "t_shopbuy1").deletedAt);
  rt.querySelector(".sdt-trf-cancel").fire("click");
  pick(rt, ".sdt-tr-edit", "data-id", "t_shopsel1").fire("click");
  rt.querySelector(".sdt-trf-del").fire("click"); rt.querySelector(".sdt-trf-del").fire("click");
  await tick();
  var tomb = srv(TJ, "t_shopsel1");
  t("…deleting the sell (two taps) → Decision Journal's tombstone: same id, deletedAt, its numbers gone (other devices will not bring it back) · SHOP is held again, one round trip",
    !!tomb && !!tomb.deletedAt && tomb.qty === undefined && tomb.thb === undefined && tomb.source === undefined && count(trOf(rt), /data-cy="SHOP\|/g) === 1 && /ลบไม้ SHOP แล้ว/.test(trOf(rt)));
  pick(rt, ".sdt-tr-tag", "data-id", "t_untag001").fire("click");
  t("นับเป็นของระบบ on the AMZN journal trade → its form: the journal's shares and price said (ซื้อ 3 หุ้น @ $230.00), the baht blank and the keyboard on it · ซื้อ / ขาย only (no ขายหมด) · the PM box unticked",
    /นับไม้จาก Decision Journal เป็นของระบบ/.test(formOf(rt)) && rt.querySelector("#sdtTrTicker").value === "AMZN" && calcOf() === "ไม้ใน Decision Journal: ซื้อ 3 หุ้น @ $230.00 — ใส่ยอดบาทที่โบรกตัด/จ่ายจริง" &&
      rt.querySelector("#sdtTrThb").value === "" && !!focused && focused.attrs.id === "sdtTrThb" && formOf(rt).indexOf('value="sellall"') < 0 && rt.querySelector("#sdtTrPm").checked === false, calcOf());
  fset("#sdtTrThb", "23500");
  trSave();
  await tick();
  var tagged = srv(TJ, "t_untag001");
  t("…saved on the same trade (no copy): tagged sdt with the baht, its own shares and price (3 @ $230 — not worked out), its note, its fee (Decision Journal's own profit counts it) and createdAt kept, the close before that day as its signal · no longer offered",
    tagged.source === "sdt" && tagged.thb === 23500 && tagged.qty === 3 && tagged.price === 230 && tagged.px === undefined && tagged.note === "จาก Journal" && tagged.fee === 1.5 && tagged.createdAt === J_UNTAG.createdAt &&
      same(tagged.signal, { date: "2026-12-02", close: 224, action: null, thb: null, shares: null }) &&
      TJ.jr.doc.trades.filter(function (x) { return x.id === "t_untag001"; }).length === 1 && trOf(rt).indexOf("sdt-tr-tag") < 0 && /data-cy="AMZN\|/.test(trOf(rt)), tagged);

  // ---- the lock closes a form showing a stored fill · an open form is not rebuilt by other redraws
  pick(rt, ".sdt-tr-edit", "data-id", "t_pltrbuy1").fire("click");
  TJ.lock.on = true; TJ.fire("portfolio-privacy-changed");
  t("lock while editing a fill → the form goes (its numbers would show)", formOf(rt) === "");
  rt.querySelector(".sdt-tr-new").fire("click");
  fset("#sdtTrTicker", "PLTR").fire("input"); fset("#sdtTrSide", "sellall").fire("change");
  t("locked: a new form still opens · ขายหมด PLTR → the line says the shares held as XXX (no count in plain sight)", calcOf() === "ขายหมด XXX หุ้น (ที่ถืออยู่ในบันทึก ณ วันนั้น)", calcOf());
  fset("#sdtTrSide", "sell").fire("change"); fset("#sdtTrThb", "5000").fire("input");
  t("…ขายบางส่วน with a baht typed → the shares worked out read XXX too", /^คิดเป็น ≈ XXX หุ้น/.test(calcOf()) && noBahtAttr(formOf(rt)), calcOf());
  TJ.fire("portfolio-privacy-changed");
  t("…a whole-page redraw while still locked keeps the form that was opened under the lock", formOf(rt) !== "" && rt.querySelector("#sdtTrTicker").value === "PLTR");
  rt.querySelector(".sdt-trf-cancel").fire("click");
  TJ.lock.on = false; TJ.fire("portfolio-privacy-changed");
  rt.querySelector(".sdt-tr-new").fire("click");
  fset("#sdtTrThb", "52000").fire("input");
  TJ.lock.on = true; TJ.fire("portfolio-privacy-changed");
  t("lock while a new form holds a typed baht → it goes too (what was typed would show)", formOf(rt) === "");
  TJ.lock.on = false; TJ.fire("portfolio-privacy-changed");
  if (rt.querySelector(".sdt-trf-cancel")) rt.querySelector(".sdt-trf-cancel").fire("click");   // (only if the check above failed)
  rt.querySelector(".sdt-tr-new").fire("click");
  fset("#sdtTrTicker", "PLTR").fire("input"); fset("#sdtTrThb", "30000").fire("input");
  var dT = rt.querySelector("#sdtTrades").draws, dF = rt.querySelector("#sdtTrForm").draws, resWas = resultsOf(rt);
  var wf = pick(rt, ".sdt-w", "data-tk", "PLTR"); wf.value = "9"; wf.fire("input");
  t("typing a weight redraws the results — not the trades card, not the half-typed form", resultsOf(rt) !== resWas && rt.querySelector("#sdtTrades").draws === dT && rt.querySelector("#sdtTrForm").draws === dF);
  await TJ.P.load(rt);
  await tick();
  t("Refresh / Scan Signals (the same closes) → neither redrawn either: the form keeps ฿30000", rt.querySelector("#sdtTrades").draws === dT && rt.querySelector("#sdtTrForm").draws === dF && rt.querySelector("#sdtTrThb").value === "30000");
  var dT2 = rt.querySelector("#sdtTrades").draws;
  TJ.fire("portfolio-privacy-changed");
  t("a whole-page redraw with the lock unchanged → the card is redrawn, the open form is not", rt.querySelector("#sdtTrades").draws > dT2 && rt.querySelector("#sdtTrForm").draws === dF && rt.querySelector("#sdtTrThb").value === "30000", [rt.querySelector("#sdtTrades").draws - dT2, rt.querySelector("#sdtTrForm").draws - dF]);
  t("every trades button has exactly one handler after all the redraws", ["sdt-tr-edit", "sdt-trf-save", "sdt-trf-cancel"].every(function (c) { return rt.querySelectorAll("." + c).every(function (b) { return (b.listeners.click || []).length === 1; }); }) && rt.querySelectorAll(".sdt-sig-log").every(function (b) { return (b.listeners.click || []).length === 1; }));
  t("without the AI Portfolio Manager writer on the page nothing went to PM in all of this, and the only document written is the journal's", TJ.pmCalls.length === 0 && TJ.jr.puts.every(function (d) { return d.v === 1 && Array.isArray(d.entries) && d.haLaunchedAt === "2026-11-16"; }));

  // ---- a fill left waiting by an earlier visit · one the server already has · a server that cannot be read
  var WAIT = jfill("t_waiting1", "2026-12-04", "AMZN", "buy", 1, 231, 7900, null);
  var TP = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, local: { sdtJournalPending_v1: [WAIT, F3] } }), rp = new Root();
  TP.doc.rootEl = rp;
  await TP.P.load(rp);
  await tick();
  t("open with a fill left waiting by an earlier visit → read, then sent: one PUT carrying it and everything that was there · the one the server already had (same updatedAt) is just dropped from the queue",
    TP.jr.puts.length === 1 && TP.jr.puts[0].trades.some(function (x) { return x.id === "t_waiting1"; }) && TP.jr.puts[0].trades.length === 6 && TP.jr.puts[0].haLaunchedAt === "2026-11-16" && TP.store.sdtJournalPending_v1 === "[]", [TP.jr.puts.length, TP.store.sdtJournalPending_v1]);
  var JF = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, journalFail: { get: 500 } }), rf = new Root();
  JF.doc.rootEl = rf;
  await JF.P.load(rf);
  await tick();
  t("Decision Journal unreadable (HTTP 500) → the card says so and why · no figures made up", /อ่าน Decision Journal ไม่ได้ — HTTP 500 · nope/.test(trOf(rf)) && /ยังไม่มีไม้ที่บันทึก/.test(trOf(rf)) && JF.jr.puts.length === 0);
  rf.querySelector(".sdt-tr-new").fire("click");
  rf.querySelector("#sdtTrTicker").value = "PLTR"; rf.querySelector("#sdtTrThb").value = "13200";
  rf.querySelector(".sdt-trf-save").fire("click");
  await tick();
  t("…a fill saved then is never PUT over a copy that could not be read: it waits, with why", JF.jr.puts.length === 0 && JSON.parse(JF.store.sdtJournalPending_v1).length === 1 && /อ่านสำเนาบนเซิร์ฟเวอร์ไม่ได้ · HTTP 500/.test(trOf(rf)));
  var JB = page({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "2026-12-01T00:00:00.000Z", entries: "broken", trades: [] } }), rb = new Root();
  JB.doc.rootEl = rb;
  await JB.P.load(rb);
  await tick();
  rb.querySelector(".sdt-tr-new").fire("click");
  rb.querySelector("#sdtTrTicker").value = "PLTR"; rb.querySelector("#sdtTrThb").value = "13200";
  rb.querySelector(".sdt-trf-save").fire("click");
  await tick();
  t("a journal document of the wrong shape on the server → said, and never written over", /ข้อมูลบนเซิร์ฟเวอร์ผิดรูป/.test(trOf(rb)) && JB.jr.puts.length === 0 && JB.jr.doc.entries === "broken");
  var JP = page({ series: demoSeries, pm: PM_OK, journal: JDOC, pmWrite: true }), rpm = new Root();
  JP.doc.rootEl = rpm;
  await JP.P.load(rpm);
  await tick();
  rpm.querySelector(".sdt-tr-new").fire("click");
  var boxP = rpm.querySelector("#sdtTrPm");
  t("2026-12-24: with the AI Portfolio Manager writer on the page, a new fill dated today has ปรับ AI Portfolio Manager ด้วย ticked", !!boxP && boxP.checked === true && boxP.disabled === false);
  rpm.querySelector("#sdtTrTicker").value = "PLTR"; rpm.querySelector("#sdtTrThb").value = "13200";
  boxP.checked = false; boxP.fire("change");
  t("…unticked → it says PM is not touched", pmTxtOf(rpm) === "ไม่แตะ AI Portfolio Manager", pmTxtOf(rpm));
  rpm.querySelector(".sdt-trf-save").fire("click");
  await tick();
  t("…saved unticked: the journal only — every request to PM is a plain read · the fill keeps pmWant false (no chip asks to send it)",
    JP.jr.puts.length === 1 && JP.pmCalls.length > 0 && JP.pmOpts.every(function (op) { return !op || !op.method || op.method === "GET"; }) && JP.pmCalls.every(function (u) { return u.indexOf("doc=journal") < 0; }) &&
      JP.jr.doc.trades.some(function (x) { return x.thb === 13200 && x.pmWant === false && !x.pm; }) && trOf(rpm).indexOf("sdt-fill-pm-out") < 0, JP.pmOpts);
  var JH = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, hash: "#sdtTrades" }), rh = new Root();
  JH.doc.rootEl = rh;
  await JH.P.load(rh);
  await tick();
  t("arrived from Decision Journal's link (#sdtTrades): once the journal is read the trades card is brought into view · without the anchor it is not",
    rh.querySelector("#sdtTrades").scrolled === 1 && !rp.querySelector("#sdtTrades").scrolled, [rh.querySelector("#sdtTrades").scrolled, rp.querySelector("#sdtTrades").scrolled]);
  var NT = page({ series: demoSeries, storedV2: MANUAL, noTrades: true }), rn = new Root();
  NT.doc.rootEl = rn;
  await NT.P.load(rn);
  t("without the trades scripts the page still works: its four slots, the table, no บันทึกว่าทำแล้ว, no journal request",
    same(rn.boxes.map(function (b) { return b.id; }), ["sdtAlert", "sdtSync", "sdtConfig", "sdtHoldings", "sdtResults"]) && /<table/.test(resultsOf(rn)) && resultsOf(rn).indexOf("sdt-sig-log") < 0 && NT.jr.gets === 0);

  console.log("== round seven: what the independent review found ==");
  function typeFill(r, tk, thb, note) {
    r.querySelector(".sdt-tr-new").fire("click");
    r.querySelector("#sdtTrTicker").value = tk; r.querySelector("#sdtTrThb").value = thb;
    if (note) r.querySelector("#sdtTrNote").value = note;
    r.querySelector(".sdt-trf-save").fire("click");
  }
  async function openPage(o) { var J = page(o), r = new Root(); J.doc.rootEl = r; await J.P.load(r); await tick(); return { J: J, r: r }; }

  // the close the system acted on is the bar right before the day traded — not whatever close was kept last
  var CB = { X: [["2026-12-01", 10], ["2026-12-02", 11], ["2026-12-03", 12]] };
  t("closeBefore: the last kept bar before the day traded — Fri 4 ธ.ค. → Thu 3rd · Mon 7th → still Thu 3rd (the Friday a holiday) · Thu 3rd → Wed 2nd",
    same(TJ.TR.closeBefore(CB, "X", "2026-12-04"), { date: "2026-12-03", close: 12 }) && same(TJ.TR.closeBefore(CB, "X", "2026-12-07"), { date: "2026-12-03", close: 12 }) && same(TJ.TR.closeBefore(CB, "X", "2026-12-03"), { date: "2026-12-02", close: 11 }),
    [TJ.TR.closeBefore(CB, "X", "2026-12-04"), TJ.TR.closeBefore(CB, "X", "2026-12-07"), TJ.TR.closeBefore(CB, "X", "2026-12-03")]);
  t("…a kept scan that ends before that is not the signal: Tue 8th · Thu 17th → none (a weeks-old close would show a slip that never happened) · nothing before → none",
    TJ.TR.closeBefore(CB, "X", "2026-12-08") === null && TJ.TR.closeBefore(CB, "X", "2026-12-17") === null && TJ.TR.closeBefore(CB, "X", "2026-12-01") === null,
    [TJ.TR.closeBefore(CB, "X", "2026-12-08"), TJ.TR.closeBefore(CB, "X", "2026-12-17")]);

  // the day of a fill is the US trading day: 03:00 UTC on the 15th is 10:00 in Bangkok but 22:00 on the 14th in New York
  var U = await openPage({ series: demoSeries, storedV2: MANUAL, journal: JDOC });
  U.r.querySelector(".sdt-tr-new").fire("click");
  t("the day a new fill starts at is New York's date (the evening of the 14th there), and the field says so", U.r.querySelector("#sdtTrDate").value === "2026-12-14" && /วันที่ซื้อขาย \(เวลาสหรัฐ\)/.test(U.r.querySelector("#sdtTrForm").innerHTML), U.r.querySelector("#sdtTrDate").value);
  ["#sdtTrTicker", "PLTR", "#sdtTrThb", "13200", "#sdtTrDate", "2026-12-15"].forEach(function (v, i, a) { if (i % 2 === 0) U.r.querySelector(v).value = a[i + 1]; });
  U.r.querySelector(".sdt-trf-save").fire("click");
  await tick();
  var uMsg = U.r.querySelector("#sdtTrMsg") ? U.r.querySelector("#sdtTrMsg").textContent : "(the form closed)";
  t("…the 15th is still tomorrow in New York → refused, said in US time", /ต้องไม่เกินวันนี้ \(เวลาสหรัฐ\)/.test(uMsg) && U.J.jr.puts.length === 0, [uMsg, U.J.jr.puts.length]);

  // two tabs of this browser share one waiting queue
  var TAB2 = jfill("t_tab2fill", "2026-12-04", "AMZN", "buy", 1, 231, 7900, null), TAB3 = jfill("t_tab3fill", "2026-12-04", "AMZN", "buy", 1, 232, 7950, null);
  var W = await openPage({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW, journalFail: { put: 401 } });
  W.J.store.sdtJournalPending_v1 = JSON.stringify([TAB2]);   // another tab queued a fill meanwhile
  typeFill(W.r, "PLTR", "13200", "tab1");
  await tick();
  var both = JSON.parse(W.J.store.sdtJournalPending_v1);
  t("two tabs: the fill another tab left waiting is kept when this tab queues its own — both wait, neither written over · the card counts 2",
    both.length === 2 && both.some(function (x) { return x.id === "t_tab2fill"; }) && both.some(function (x) { return x.note === "tab1"; }) && /ยังไม่ถึงเซิร์ฟเวอร์ 2 ไม้/.test(trOf(W.r)),
    [both.map(function (x) { return x.id; }), text(trOf(W.r)).slice(0, 200)]);
  var TAB4 = jfill("t_tab4fill", "2026-12-04", "AMZN", "buy", 1, 233, 8000, null);
  W.J.store.sdtJournalPending_v1 = JSON.stringify(JSON.parse(W.J.store.sdtJournalPending_v1).concat([TAB4]));   // …and one more after this tab's save
  W.J.jr.fail.put = undefined;
  W.J.jr.onPut = function () { W.J.store.sdtJournalPending_v1 = JSON.stringify(JSON.parse(W.J.store.sdtJournalPending_v1).concat([TAB3])); W.J.jr.onPut = null; };   // the other tab queues one more while the PUT is on its way
  W.r.querySelector(".sdt-tr-retry").fire("click");
  await tick();
  var left2 = JSON.parse(W.J.store.sdtJournalPending_v1);
  t("…ส่งอีกครั้ง → all three reach the server in one PUT (the one queued after this tab's save too) · the fill the other tab queued while it was on its way is not wiped from the queue: it still waits",
    W.J.jr.puts.length === 1 && !!srv(W.J, "t_tab2fill") && !!srv(W.J, "t_tab4fill") && W.J.jr.puts[0].trades.some(function (x) { return x.note === "tab1"; }) && left2.length === 1 && left2[0].id === "t_tab3fill",
    [W.J.jr.puts.length, left2.map(function (x) { return x.id; })]);

  // this browser cannot keep the waiting fill
  var LF = await openPage({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW, journalFail: { put: 401 } });
  LF.J.ls.fail.sdtJournalPending_v1 = true;
  typeFill(LF.r, "PLTR", "13200");
  await tick();
  t("the server said no and this browser cannot keep the fill either (localStorage full or blocked) → the card says plainly it is lost if the page is closed — nothing green",
    /เก็บไว้ในเบราว์เซอร์นี้ไม่ได้/.test(trOf(LF.r)) && trOf(LF.r).indexOf("sdt-tr-ok") < 0, text(trOf(LF.r)).slice(0, 400));
  LF.J.jr.fail.put = undefined;
  LF.r.querySelector(".sdt-tr-retry").fire("click");
  await tick();
  t("…sent again while the page is still open → on the server, the warning goes", LF.J.jr.puts.length === 1 && trOf(LF.r).indexOf("เก็บไว้ในเบราว์เซอร์นี้ไม่ได้") < 0 && trOf(LF.r).indexOf("ยังไม่ถึงเซิร์ฟเวอร์") < 0);

  // an answer that is not a journal is never read as an empty one (a PUT then would wipe it to one fill)
  var ND = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW }), rnd = new Root();
  ND.jr.bodyOf = function () { return { ok: true }; };   // no "data" key at all (a proxy's page, an API that changed)
  ND.doc.rootEl = rnd;
  await ND.P.load(rnd); await tick();
  t("a journal answer with no data key → the card says it could not read it — not \"no fills yet\"", /อ่าน Decision Journal ไม่ได้ — เซิร์ฟเวอร์ตอบกลับไม่มีข้อมูลบันทึก/.test(trOf(rnd)), text(trOf(rnd)).slice(0, 300));
  typeFill(rnd, "PLTR", "13200");
  await tick();
  t("…a fill saved then is never PUT over it: it waits, with why", ND.jr.puts.length === 0 && JSON.parse(ND.store.sdtJournalPending_v1).length === 1 && /ไม่มีข้อมูลบันทึก/.test(trOf(rnd)), ND.jr.puts.length);
  var NN = await openPage({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW });
  NN.J.jr.doc = null;   // the server now says "no journal" though this page read five trades a moment ago
  typeFill(NN.r, "PLTR", "13200");
  await tick();
  t("the server answers \"no journal\" after this page read one with trades in it → not written over with a journal of one fill: it waits, and says why",
    NN.J.jr.puts.length === 0 && JSON.parse(NN.J.store.sdtJournalPending_v1).length === 1 && /เซิร์ฟเวอร์ตอบว่าไม่มีบันทึก/.test(trOf(NN.r)), [NN.J.jr.puts.length, text(trOf(NN.r)).slice(0, 300)]);
  var NE = await openPage({ series: demoSeries, storedV2: MANUAL, now: TJ_NOW });
  typeFill(NE.r, "PLTR", "13200");
  await tick();
  t("…a journal never written before (no journal from the very first read) still takes the first fill", NE.J.jr.puts.length === 1 && NE.J.jr.puts[0].trades.length === 1 && NE.J.jr.puts[0].v === 1 && NE.J.store.sdtJournalPending_v1 === "[]");
  NE.J.jr.doc = null;   // …and then answers "no journal" again, though this page just wrote one there
  typeFill(NE.r, "PLTR", "13230");
  await tick();
  t("…once this page has written a journal there, a later \"no journal\" is not believed either: the second fill waits, nothing PUT over",
    NE.J.jr.puts.length === 1 && JSON.parse(NE.J.store.sdtJournalPending_v1).length === 1 && /เซิร์ฟเวอร์ตอบว่าไม่มีบันทึก/.test(trOf(NE.r)), [NE.J.jr.puts.length, text(trOf(NE.r)).slice(0, 200)]);

  // a fill the server confirmed is looked for again on the next visit (Decision Journal in another tab may write an older copy over it)
  var SN = await openPage({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW });
  typeFill(SN.r, "PLTR", "13200", "sent");
  await tick();
  var sentList = JSON.parse(SN.J.store.sdtJournalSent_v1 || "[]"), sentFill = SN.J.jr.doc.trades.filter(function (x) { return x.note === "sent"; })[0];
  t("a fill the server confirmed leaves the waiting queue for a sent list kept in this browser", SN.J.store.sdtJournalPending_v1 === "[]" && !!sentFill && sentList.length === 1 && sentList[0].id === sentFill.id, sentList);
  var wiped = JSON.parse(JSON.stringify(SN.J.jr.doc));
  wiped.trades = wiped.trades.filter(function (x) { return x.note !== "sent"; });
  var S2 = await openPage({ series: demoSeries, storedV2: MANUAL, journal: wiped, now: TJ_NOW, local: { sdtJournalSent_v1: SN.J.store.sdtJournalSent_v1 } });
  t("next visit: a sent fill the server no longer has (an older copy written over it) → sent again, back on the server", S2.J.jr.puts.length === 1 && !!srv(S2.J, sentFill.id) && srv(S2.J, sentFill.id).thb === 13200, S2.J.jr.puts.length);
  var S3 = await openPage({ series: demoSeries, storedV2: MANUAL, journal: SN.J.jr.doc, now: TJ_NOW, local: { sdtJournalSent_v1: SN.J.store.sdtJournalSent_v1 } });
  t("…a sent fill the server still has → nothing sent, and it leaves the sent list", S3.J.jr.puts.length === 0 && S3.J.store.sdtJournalSent_v1 === "[]", [S3.J.jr.puts.length, S3.J.store.sdtJournalSent_v1]);

  // a buy edited into a sell does not keep the BUY signal
  var F1B = jfill("t_shopbuy2", "2026-11-12", "SHOP", "buy", 1, 610, 21000, { date: "2026-11-11", close: 605, action: "BUY", thb: 20000, shares: 1 });
  var EX = await openPage({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "2026-12-03T01:00:00.000Z", entries: [], trades: [F1, F1B] }, now: TJ_NOW });
  pick(EX.r, ".sdt-tr-edit", "data-id", "t_shopbuy2").fire("click");
  EX.r.querySelector("#sdtTrSide").value = "sellall"; EX.r.querySelector("#sdtTrSide").fire("change");
  EX.r.querySelector(".sdt-trf-save").fire("click");
  await tick();
  var flipped = srv(EX.J, "t_shopbuy2"), shopBar = up(2).filter(function (b) { return b.date === "2026-11-11"; })[0];
  t("a buy edited into a sell (ขายหมด) → the BUY signal it was saved with is not the sell's: the close before that day instead (11 พ.ย., no action, no size) · it sells the 2 held",
    !!flipped && flipped.side === "sell" && flipped.qty === 2 && flipped.all === true && same(flipped.signal, { date: "2026-11-11", close: shopBar.close, action: null, thb: null, shares: null }), flipped);

  // a journal trade offered to be counted in, with numbers that are not numbers
  var BADQ = { id: "t_badqty01", createdAt: "2026-12-05T01:00:00.000Z", updatedAt: "2026-12-05T01:00:00.000Z", date: "2026-12-05", symbol: "AMZN", side: "buy", qty: "abc", price: null, currency: "USD", fee: 0, note: "", entryId: null };
  var BQ = await openPage({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "2026-12-05T01:00:00.000Z", entries: [], trades: [BADQ] }, now: TJ_NOW });
  t("a journal trade offered to be counted in whose share count or price is not a number shows —, never NaN", /AMZN<\/b> ซื้อ — หุ้น @ — ·/.test(trOf(BQ.r)) && trOf(BQ.r).indexOf("NaN") < 0, text(trOf(BQ.r)).slice(-300));

  console.log("== 2026-12-24: a fill goes into AI Portfolio Manager (แบบ ก: the stock's row and เงินสดรอซื้อ) ==");
  // the user: "กรอกแล้วควรเข้าไปอยู่ที่ AI portfolio manager ด้วยสิ" → แบบ ก: a buy of ฿X = the stock +฿X, เงินสดรอซื้อ −฿X ·
  //   a sell = the stock −฿X, เงินสดรอซื้อ +฿X. PM is a server here that takes writes (made-up rows), read as the page reads it.
  var LEG = jfill("t_tslaleg1", "2026-12-11", "TSLA", "buy", 20.48, 394.02, 216000, { date: "2026-12-10", close: 380, action: "BUY", thb: 274687, shares: 21.26 });
  var PJ = await openPage({ series: demoSeries, pmServer: { holdings: [pmRow("META", 1500000), pmRow("PLTR", 900000), pmRow("QQQM", 3000000), pmRow("SGOV", 600000)], doc: pmDoc(2000000).data },
    pmWrite: true, journal: { v: 1, updatedAt: "2026-12-03T01:00:00.000Z", entries: [], trades: [F3, LEG] }, now: TJ_NOW });
  var pr = PJ.r, PS = PJ.J.pmSrv;
  function pmRowOf(sym) { return PS.holdings.filter(function (h) { return h.canonicalSymbol === sym; })[0] || null; }
  function trP() { return trOf(pr); }
  function trMsgOf(r) { var m = r.querySelector("#sdtTrMsg"); return m ? m.textContent : ""; }
  // nothing left marked as a PM write on its way (pmAt · pmUnsure on the fill itself, review 2026-12-24)
  function noPmAt(id) { var x = srv(PJ.J, id); return !!x && !("pmAt" in x) && !("pmUnsure" in x); }
  async function settle() { for (var k = 0; k < 4; k++) await tick(); }
  t("a fill recorded before this round (TSLA 11 ธ.ค. — no PM marker, still held, within 7 days) says on its row it is not in AI Portfolio Manager yet, and how to send it · an older one (PLTR 2 ธ.ค.) says nothing",
    /ยังไม่เข้า AI Portfolio Manager — กด แก้ แล้วติ๊ก/.test(fillRowOf(trP(), "t_tslaleg1")) && fillRowOf(trP(), "t_pltrbuy1") !== "" && fillRowOf(trP(), "t_pltrbuy1").indexOf("sdt-fill-pm") < 0, [fillRowOf(trP(), "t_tslaleg1").slice(-400)]);
  pick(pr, ".sdt-sig-log", "data-log", "SHOP").fire("click");
  var boxS = pr.querySelector("#sdtTrPm");
  t("บันทึกว่าทำแล้ว on SHOP with the writer on the page → ปรับ AI Portfolio Manager ด้วย ticked · it says the stock and เงินสดรอซื้อ follow the baht",
    !!boxS && boxS.checked === true && boxS.disabled === false && pmTxtOf(pr) === "หุ้นใน PM และเงินสดรอซื้อจะปรับตามยอดบาท", pmTxtOf(pr));
  pr.querySelector("#sdtTrThb").value = "300000"; pr.querySelector("#sdtTrThb").fire("input");
  t("…typing ฿300,000 → SHOP +฿300,000 · เงินสดรอซื้อ −฿300,000 (the money comes from the cash waiting)", pmTxtOf(pr) === "SHOP +฿300,000 · เงินสดรอซื้อ −฿300,000", pmTxtOf(pr));
  var pmAt = PJ.J.pmCalls.length;
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  var sf = PJ.J.jr.doc.trades.filter(function (x) { return x.symbol === "SHOP" && x.thb === 300000; })[0];
  t("saved → AI Portfolio Manager: a SHOP row worth ฿300,000 (held, its price anchor cleared — the daily close moves it from here) · เงินสดรอซื้อ 2,000,000 → 1,700,000 · the document's other keys kept",
    !!pmRowOf("SHOP") && pmRowOf("SHOP").marketValue === 300000 && pmRowOf("SHOP").isHolding === true && pmRowOf("SHOP").latestPrice === null && PS.doc.foreignSleeve.cash === 1700000 &&
      PS.doc.currentQuarter === "2026-Q4" && !!PS.doc.quarters["2026-Q4"] && PS.hPuts.length === 1 && PS.pPuts.length === 1, [pmRowOf("SHOP"), PS.doc.foreignSleeve, PS.hPuts.length, PS.pPuts.length]);
  t("…the fill carries what PM got (SHOP +300,000 · cash −300,000 · a new row) and that it was meant for PM · ≈ 13.052558 shares at $676",
    !!sf && sf.pmWant === true && !!sf.pm && sf.pm.ticker === "SHOP" && sf.pm.stock === 300000 && sf.pm.cash === -300000 && sf.pm.created === true && sf.qty === q6(300000 / (676 * 34)), sf);
  t("…the card: saved, and where — ปรับ AI Portfolio Manager แล้ว: SHOP +฿300,000 (เพิ่มใหม่) · เงินสดรอซื้อ −฿300,000, with a link to the PM page · the fill's row says เข้า AI Portfolio Manager แล้ว · nothing left marked half-done",
    /บันทึกไม้ SHOP แล้ว/.test(trP()) && /ปรับ AI Portfolio Manager แล้ว: SHOP \+฿300,000 \(เพิ่มใหม่\) · เงินสดรอซื้อ −฿300,000/.test(trP()) && /href="\/portfolio-manager"/.test(trP()) &&
      /เข้า AI Portfolio Manager แล้ว/.test(fillRowOf(trP(), sf && sf.id)) && noPmAt(sf && sf.id), text(trP()).slice(0, 700));
  var after = PJ.J.pmCalls.slice(pmAt).map(function (u, i) { var op = PJ.J.pmOpts[pmAt + i]; return (op && op.method ? op.method : "GET") + " " + u; });
  var lastHPut = after.lastIndexOf("PUT /api/portfolio-holdings");
  t("…and the page read AI Portfolio Manager again after writing it (the signals follow what PM holds now)", lastHPut >= 0 && after.slice(lastHPut + 1).indexOf("GET /api/portfolio-holdings") >= 0, after);
  PJ.J.lock.on = true; PJ.J.fire("portfolio-privacy-changed");
  t("lock → what PM got is masked too (SHOP +฿XXX · เงินสดรอซื้อ −฿XXX) — no baht left on the card, none in a title or label", /SHOP \+฿XXX \(เพิ่มใหม่\) · เงินสดรอซื้อ −฿XXX/.test(trP()) && !/฿\d/.test(trP()) && noBahtAttr(trP()), text(trP()).slice(0, 400));
  PJ.J.lock.on = false; PJ.J.fire("portfolio-privacy-changed");

  pick(pr, ".sdt-tr-edit", "data-id", sf.id).fire("click");
  t("แก้ on that fill → the box ticked (it is in PM) · as it stands nothing PM holds changes, and it says so (review I4)",
    pr.querySelector("#sdtTrPm").checked === true && pmTxtOf(pr) === "AI Portfolio Manager มีไม้นี้ตามยอดนี้แล้ว — บันทึกแล้วไม่ต้องปรับ PM", pmTxtOf(pr));
  pr.querySelector("#sdtTrThb").value = "250000"; pr.querySelector("#sdtTrThb").fire("input");
  t("…typing ฿250,000 → the old one is taken back and the new one put in", /^ย้อนของเดิมแล้วใส่ใหม่: SHOP \+฿250,000/.test(pmTxtOf(pr)), pmTxtOf(pr));
  var hPutsWas = PS.hPuts.length;
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  var sf2 = srv(PJ.J, sf.id);
  t("…฿250,000 saved → PM: SHOP ฿250,000 (taken back and put in with one write of the row) · cash 1,750,000 · the fill's marker now 250,000 · its shares worked out again at the same close and rate",
    pmRowOf("SHOP").marketValue === 250000 && PS.hPuts.length === hPutsWas + 1 && PS.doc.foreignSleeve.cash === 1750000 && sf2.pm.stock === 250000 && sf2.pm.cash === -250000 && sf2.qty === q6(250000 / (676 * 34)) && sf2.fx === 34 && sf2.price === 676,
    [pmRowOf("SHOP"), PS.hPuts.length - hPutsWas, PS.doc.foreignSleeve, sf2.pm]);
  t("…the card says PM followed the edit", /ปรับ SHOP ใน PM ตามไม้ที่แก้แล้ว/.test(trP()), text(trP()).slice(0, 300));
  pick(pr, ".sdt-tr-edit", "data-id", sf.id).fire("click");
  var bx = pr.querySelector("#sdtTrPm"); bx.checked = false; bx.fire("change");
  t("untick on an edit → it says the fill will be taken out of PM", pmTxtOf(pr) === "เอาติ๊กออก = ย้อนไม้นี้ออกจาก AI Portfolio Manager", pmTxtOf(pr));
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  var sf3 = srv(PJ.J, sf.id);
  t("…saved → SHOP out of PM (its row no longer held, worth 0) · cash back to 2,000,000 · the fill: no marker, pmWant false — no chip asks to send it",
    pmRowOf("SHOP").isHolding === false && pmRowOf("SHOP").marketValue === 0 && PS.doc.foreignSleeve.cash === 2000000 && sf3.pm === null && sf3.pmWant === false && /เอาไม้ SHOP ออกจาก PM แล้ว/.test(trP()) &&
      fillRowOf(trP(), sf.id).indexOf("sdt-fill-pm") < 0, [pmRowOf("SHOP"), PS.doc.foreignSleeve, sf3.pm, sf3.pmWant]);
  pick(pr, ".sdt-tr-edit", "data-id", sf.id).fire("click");
  bx = pr.querySelector("#sdtTrPm");
  t("…edit again: unticked (not in PM, and the user said so)", bx.checked === false);
  bx.checked = true; bx.fire("change");
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  t("…ticked and saved → back in PM (SHOP ฿250,000 held again · cash 1,750,000)", pmRowOf("SHOP").isHolding === true && pmRowOf("SHOP").marketValue === 250000 && PS.doc.foreignSleeve.cash === 1750000 && srv(PJ.J, sf.id).pm.stock === 250000,
    [pmRowOf("SHOP"), PS.doc.foreignSleeve]);

  PS.fail = { hPut: 500 };
  pick(pr, ".sdt-tr-edit", "data-id", sf.id).fire("click");
  pr.querySelector(".sdt-trf-del").fire("click"); pr.querySelector(".sdt-trf-del").fire("click");
  await settle();
  t("ลบ a fill that is in PM while PM refuses the write (HTTP 500) → not deleted: it says taking it out of PM failed — the fill and PM stay as they were",
    /ย้อน AI Portfolio Manager ไม่สำเร็จ — ยังไม่ลบไม้นี้/.test(trMsgOf(pr)) && !srv(PJ.J, sf.id).deletedAt && pmRowOf("SHOP").marketValue === 250000 && noPmAt(sf.id) && pr.querySelector(".sdt-trf-del").textContent === "ลบไม้นี้", trMsgOf(pr));
  PS.fail = {};
  pr.querySelector(".sdt-trf-del").fire("click"); pr.querySelector(".sdt-trf-del").fire("click");
  await settle();
  t("…PM back → ลบ (two taps): taken out of PM first (SHOP no longer held · cash 2,000,000), then deleted (Decision Journal's tombstone) · the card says both",
    !!srv(PJ.J, sf.id).deletedAt && pmRowOf("SHOP").isHolding === false && PS.doc.foreignSleeve.cash === 2000000 && /ลบไม้ SHOP แล้ว/.test(trP()) && /เอาไม้ SHOP ออกจาก PM แล้ว/.test(trP()), [pmRowOf("SHOP"), PS.doc.foreignSleeve, text(trP()).slice(0, 300)]);

  PS.fail = { hGet: 503 };
  pr.querySelector(".sdt-tr-new").fire("click");
  pr.querySelector("#sdtTrTicker").value = "SHOP"; pr.querySelector("#sdtTrThb").value = "20000";
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  var sf4 = PJ.J.jr.doc.trades.filter(function (x) { return x.symbol === "SHOP" && x.thb === 20000; })[0];
  t("PM unreadable while saving (HTTP 503) → the fill is kept in the journal all the same (queued before PM is touched) · no marker, meant for PM · the card says PM was not adjusted and how to send it again · its row says it is not in PM yet",
    !!sf4 && !sf4.pm && sf4.pmWant === true && /บันทึกไม้แล้ว แต่ปรับ AI Portfolio Manager ไม่สำเร็จ/.test(trP()) && /กด แก้ ที่ไม้นี้แล้วบันทึกอีกครั้งเพื่อส่งใหม่/.test(trP()) &&
      /ยังไม่เข้า AI Portfolio Manager/.test(fillRowOf(trP(), sf4 && sf4.id)) && pmRowOf("SHOP").isHolding === false && noPmAt(sf4 && sf4.id), text(trP()).slice(0, 500));
  PS.fail = {};
  pick(pr, ".sdt-tr-edit", "data-id", sf4.id).fire("click");
  t("…แก้ on it → the box ticked (meant for PM, not there) · SHOP +฿20,000", pr.querySelector("#sdtTrPm").checked === true && /^SHOP \+฿20,000 · เงินสดรอซื้อ −฿20,000/.test(pmTxtOf(pr)), pmTxtOf(pr));
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  t("…saved again → in PM now (SHOP ฿20,000 · cash 1,980,000)", pmRowOf("SHOP").marketValue === 20000 && pmRowOf("SHOP").isHolding === true && PS.doc.foreignSleeve.cash === 1980000 && !!srv(PJ.J, sf4.id).pm,
    [pmRowOf("SHOP"), PS.doc.foreignSleeve]);

  pr.querySelector(".sdt-tr-new").fire("click");
  pr.querySelector("#sdtTrTicker").value = "PLTR"; pr.querySelector("#sdtTrSide").value = "sellall"; pr.querySelector("#sdtTrSide").fire("change");
  pr.querySelector("#sdtTrThb").value = "131000"; pr.querySelector("#sdtTrThb").fire("input");
  t("ขายหมด PLTR → PM: PLTR −฿131,000 · เงินสดรอซื้อ +฿131,000 (the whole row out only when PM's PLTR is all the record's)", /^PLTR −฿131,000 \(ขายหมด — ถ้าหุ้นนี้ใน PM มาจากไม้ในบันทึกทั้งหมด เอาออกทั้งแถว\) · เงินสดรอซื้อ \+฿131,000/.test(pmTxtOf(pr)), pmTxtOf(pr));
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  var ps1 = PJ.J.jr.doc.trades.filter(function (x) { return x.symbol === "PLTR" && x.thb === 131000; })[0];
  t("…saved: the record sells all 10 (all: true) · PM held more PLTR than the record (฿900,000) → its row goes down by the baht to ฿769,000, not out · cash +฿131,000",
    !!ps1 && ps1.all === true && ps1.qty === 10 && pmRowOf("PLTR").marketValue === 769000 && pmRowOf("PLTR").isHolding === true && PS.doc.foreignSleeve.cash === 2111000 && ps1.pm.removed === false && ps1.pm.stock === -131000,
    [ps1, pmRowOf("PLTR"), PS.doc.foreignSleeve]);

  pick(pr, ".sdt-tr-edit", "data-id", "t_tslaleg1").fire("click");
  var tslaQ = q6(216000 / (380 * 34));   // 16.718266 — not the 20.48 typed against it before
  t("แก้ on the TSLA fill recorded before this round (20.48 shares typed against ฿216,000 — the sizes did not match) → ticked (recent, never sent) · its shares will be worked out from ฿216,000 at its signal's close $380",
    pr.querySelector("#sdtTrPm").checked === true && pr.querySelector("#sdtTrThb").value === "216000" && calcOf(pr) === "คิดเป็น ≈ " + tslaQ + " หุ้น (ยอดบาท ÷ ราคาปิดของสัญญาณ 10 ธ.ค. $380.00 × USD/THB 34.00)", calcOf(pr));
  pr.querySelector(".sdt-trf-save").fire("click");
  await settle();
  var tl = srv(PJ.J, "t_tslaleg1");
  t("…saved as it is → its shares follow the baht (≈ 16.718266 at the signal's close — no made-up profit any more) · into PM: a TSLA row of ฿216,000 · cash −฿216,000",
    tl.qty === tslaQ && tl.price === 380 && tl.px === "signal" && tl.fx === 34 && !!tl.pm && tl.pm.stock === 216000 && pmRowOf("TSLA").marketValue === 216000 && PS.doc.foreignSleeve.cash === 2111000 - 216000 &&
      /เข้า AI Portfolio Manager แล้ว/.test(fillRowOf(trP(), "t_tslaleg1")), [tl, pmRowOf("TSLA"), PS.doc.foreignSleeve]);

  pr.querySelector(".sdt-tr-new").fire("click");
  t("a new fill: ticked (dated today)", pr.querySelector("#sdtTrPm").checked === true);
  pr.querySelector("#sdtTrDate").value = "2026-11-20"; pr.querySelector("#sdtTrDate").fire("change");
  t("…dated 20 พ.ย. (more than 7 days back — likely in PM already) → unticked by itself, saying PM is not touched", pr.querySelector("#sdtTrPm").checked === false && pmTxtOf(pr) === "ไม่แตะ AI Portfolio Manager", pmTxtOf(pr));
  pr.querySelector("#sdtTrPm").checked = true; pr.querySelector("#sdtTrPm").fire("change");
  pr.querySelector("#sdtTrDate").value = "2026-11-21"; pr.querySelector("#sdtTrDate").fire("change");
  t("…ticked by hand → a later date change leaves the user's choice alone · it warns that a backdated fill counts twice if PM already has the stock",
    pr.querySelector("#sdtTrPm").checked === true && /ไม้ย้อนหลัง: ถ้า PM มีหุ้นนี้อยู่แล้วให้เอาติ๊กออก/.test(pmTxtOf(pr)), pmTxtOf(pr));
  t("…no ฿ in any title or aria-label on the card or the form", noBahtAttr(trP()) && noBahtAttr(formOf(pr)));
  pr.querySelector(".sdt-trf-cancel").fire("click");

  // ---- the independent review (2026-12-24): AI Portfolio Manager is never written twice for one fill, never left out of step
  //   with it without the row saying so. Each of these failed before the fix.
  console.log("== review: a fill's PM write — in flight, cut off, unchanged, failed ==");
  function jx(base, extra) { var o = JSON.parse(JSON.stringify(base)); Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); return o; }
  var SHOP_SIG = { date: "2026-12-14", close: 676, action: "BUY", thb: 300000, shares: 13 };
  var SHOP_MK = { at: "2026-12-15T10:00:00.000Z", ticker: "SHOP", side: "buy", thb: 300000, all: false, stock: 300000, cash: -300000, removed: false, created: true, missing: false, units: null, whole: true };
  function shopIn(id, extra) { return jx(jfill(id, TODAY, "SHOP", "buy", q6(300000 / (676 * 34)), 676, 300000, SHOP_SIG), jx({ px: "signal", fx: 34, pmWant: true, pm: SHOP_MK }, extra)); }
  function rowsOf(J, sym) { return J.pmSrv.holdings.filter(function (h) { return h.canonicalSymbol === sym; })[0] || null; }
  function chipOf(r, id) { var m = /<span class="sdt-fill-pm[^"]*">([^<]*)</.exec(fillRowOf(trOf(r), id)); return m ? m[1] : ""; }
  function editBtn(r, id) { return pick(r, ".sdt-tr-edit", "data-id", id); }
  async function wait(n) { for (var k = 0; k < (n || 6); k++) await tick(); }
  var JD0 = { v: 1, updatedAt: "2026-12-15T03:00:00.000Z", entries: [] };

  // C1: แก้ while the first write is on its way (a real network: PM's holdings answer takes a moment)
  var RA = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW, pmServer: { holdings: [pmRow("META", 1500000)], doc: pmDoc(2000000).data }, journal: jx(JD0, { trades: [] }) });
  var slowFetch = RA.J.ctx.fetch;
  RA.J.ctx.fetch = function (u, op) {
    if (String(u).indexOf("/api/portfolio-holdings") === 0) return new Promise(function (res) { setTimeout(function () { res(slowFetch(u, op)); }, 60); });
    return slowFetch(u, op);
  };
  pick(RA.r, ".sdt-sig-log", "data-log", "SHOP").fire("click");
  RA.r.querySelector("#sdtTrThb").value = "300000"; RA.r.querySelector("#sdtTrThb").fire("input");
  RA.r.querySelector(".sdt-trf-save").fire("click");
  await wait(3);
  var raBtn = RA.r.querySelectorAll(".sdt-tr-edit")[0], raId = raBtn ? raBtn.getAttribute("data-id") : null;
  t("while PM is being written for a fill: its แก้ is disabled, its row says so", !!raBtn && raBtn.disabled === true && chipOf(RA.r, raId) === "กำลังปรับ AI Portfolio Manager…", [raBtn && raBtn.disabled, chipOf(RA.r, raId)]);
  raBtn.fire("click");
  t("…pressed anyway → no form opens · the card says it is still being written", !RA.r.querySelector("#sdtTrThb") && /ไม้ SHOP กำลังปรับ AI Portfolio Manager อยู่ — รอสักครู่/.test(trOf(RA.r)), text(trOf(RA.r)).slice(0, 300));
  t("…the journal's copy says a PM write is on its way (pmAt) — another tab or computer sees it too",
    RA.J.jr.puts.some(function (d) { return (d.trades || []).some(function (x) { return x.id === raId && typeof x.pmAt === "string"; }); }), RA.J.jr.puts.length);
  await wait(60);
  var raF = srv(RA.J, raId);
  t("…once written: PM SHOP ฿300,000 once · cash ฿1,700,000 · the fill carries its marker, no pmAt · แก้ enabled again",
    rowsOf(RA.J, "SHOP").marketValue === 300000 && RA.J.pmSrv.hPuts.length === 1 && RA.J.pmSrv.doc.foreignSleeve.cash === 1700000 && !!raF && !!raF.pm && raF.pm.stock === 300000 && !("pmAt" in raF) &&
      editBtn(RA.r, raId).disabled === false, [rowsOf(RA.J, "SHOP"), RA.J.pmSrv.hPuts.length, raF]);

  // C2: a write cut off by a page closed mid-way (pmAt left on the fill, an hour old) — PM already has it
  var SU = jx(shopIn("t_shop_u"), { pm: null, pmAt: "2026-12-15T14:00:00.000Z" });
  var RB = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW, pmServer: { holdings: [pmRow("META", 1500000), pmRow("SHOP", 300000, { portfolioBucket: "foreign-stock" })], doc: pmDoc(1700000).data },
    journal: jx(JD0, { trades: [SU] }) });
  t("a PM write left half-done (an hour ago) → its row says it is not sure PM got it all, and to check PM", chipOf(RB.r, "t_shop_u") === "ไม่แน่ใจว่า AI Portfolio Manager ถูกปรับครบ — ตรวจตัวเลขที่หน้า PM แล้วกด แก้", chipOf(RB.r, "t_shop_u"));
  editBtn(RB.r, "t_shop_u").fire("click");
  var rbBox = RB.r.querySelector("#sdtTrPm");
  t("…แก้ → PM is not touched from here any more: the box unticked and disabled · it says to set PM's numbers by hand",
    !!rbBox && rbBox.checked === false && rbBox.disabled === true && /^ไม่แน่ใจว่า AI Portfolio Manager ได้ไม้นี้ไปครบ — ตรวจและแก้ตัวเลขที่หน้า PM เอง/.test(pmTxtOf(RB.r)), pmTxtOf(RB.r));
  RB.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  var rbF = srv(RB.J, "t_shop_u");
  t("…saved → no PM write at all (SHOP ฿300,000 · cash ฿1,700,000 as they were) · the fill: no pmAt, no marker, not meant for PM — the warning is gone",
    RB.J.pmSrv.hPuts.length === 0 && RB.J.pmSrv.pPuts.length === 0 && rowsOf(RB.J, "SHOP").marketValue === 300000 && RB.J.pmSrv.doc.foreignSleeve.cash === 1700000 &&
      !("pmAt" in rbF) && rbF.pm === null && rbF.pmWant === false && chipOf(RB.r, "t_shop_u") === "" && /ไม่แตะ AI Portfolio Manager/.test(trOf(RB.r)), [RB.J.pmSrv.hPuts.length, rbF]);
  var SU3 = jx(shopIn("t_shop_z"), { pmAt: "2026-12-15T14:00:00.000Z" });   // its undo already ran in the closed tab: SHOP out, cash back
  var RB3 = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW,
    pmServer: { holdings: [pmRow("META", 1500000), pmRow("SHOP", 0, { isHolding: false, portfolioBucket: "foreign-stock" })], doc: pmDoc(2000000).data }, journal: jx(JD0, { trades: [SU3] }) });
  editBtn(RB3.r, "t_shop_z").fire("click");
  RB3.r.querySelector(".sdt-trf-del").fire("click"); RB3.r.querySelector(".sdt-trf-del").fire("click");
  await wait();
  t("…ลบ on such a fill → deleted without touching PM (no undo run twice: cash stays ฿2,000,000)",
    !!srv(RB3.J, "t_shop_z").deletedAt && RB3.J.pmSrv.pPuts.length === 0 && RB3.J.pmSrv.hPuts.length === 0 && RB3.J.pmSrv.doc.foreignSleeve.cash === 2000000, [srv(RB3.J, "t_shop_z"), RB3.J.pmSrv.doc.foreignSleeve]);
  var RB4 = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW, pmServer: { holdings: [pmRow("META", 1500000)], doc: pmDoc(2000000).data },
    journal: jx(JD0, { trades: [jx(shopIn("t_shop_w"), { pm: null, pmAt: "2026-12-15T14:59:30.000Z" })] }) });
  t("a PM write started 30 seconds ago (another tab or computer) → its row says it is being written there · แก้ disabled",
    chipOf(RB4.r, "t_shop_w") === "กำลังปรับ AI Portfolio Manager จากอีกหน้าต่างหรืออีกเครื่อง…" && editBtn(RB4.r, "t_shop_w").disabled === true, [chipOf(RB4.r, "t_shop_w")]);

  // I4: an edit that changes nothing PM holds (a note, the date) writes nothing to PM
  var RC = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW,
    pmServer: { holdings: [pmRow("META", 1500000), pmRow("SHOP", 270000, { portfolioBucket: "foreign-stock", latestPrice: 20683, latestPriceDate: "2026-12-14" })], doc: pmDoc(1700000).data },
    journal: jx(JD0, { trades: [shopIn("t_shop_n")] }) });
  editBtn(RC.r, "t_shop_n").fire("click");
  RC.r.querySelector("#sdtTrNote").value = "ตามสัญญาณ"; RC.r.querySelector("#sdtTrNote").fire("input");
  RC.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  t("a fill in PM (SHOP has fallen to ฿270,000) · only its note edited → nothing written to PM (still ฿270,000, its price anchor kept) · the marker kept · its row still says it is in PM",
    RC.J.pmSrv.hPuts.length === 0 && RC.J.pmSrv.pPuts.length === 0 && rowsOf(RC.J, "SHOP").marketValue === 270000 && rowsOf(RC.J, "SHOP").latestPrice === 20683 && srv(RC.J, "t_shop_n").note === "ตามสัญญาณ" &&
      srv(RC.J, "t_shop_n").pm.stock === 300000 && chipOf(RC.r, "t_shop_n") === "เข้า AI Portfolio Manager แล้ว", [RC.J.pmSrv.hPuts.length, rowsOf(RC.J, "SHOP"), chipOf(RC.r, "t_shop_n")]);
  editBtn(RC.r, "t_shop_n").fire("click");
  RC.r.querySelector("#sdtTrDate").value = "2026-12-14"; RC.r.querySelector("#sdtTrDate").fire("change");
  RC.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  t("…only its date edited → nothing written to PM either", RC.J.pmSrv.hPuts.length === 0 && RC.J.pmSrv.pPuts.length === 0 && srv(RC.J, "t_shop_n").date === "2026-12-14", RC.J.pmSrv.hPuts.length);

  // I5: an edit whose PM write failed → the row says PM still has the old amount, and saving again fixes it
  var RD = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW,
    pmServer: { holdings: [pmRow("META", 1500000), pmRow("SHOP", 300000, { portfolioBucket: "foreign-stock" })], doc: pmDoc(1700000).data }, journal: jx(JD0, { trades: [shopIn("t_shop_f")] }) });
  RD.J.pmSrv.fail = { hGet: 503 };
  editBtn(RD.r, "t_shop_f").fire("click");
  RD.r.querySelector("#sdtTrThb").value = "200000"; RD.r.querySelector("#sdtTrThb").fire("input");
  RD.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  t("edit ฿300,000 → ฿200,000 while PM cannot be read → the fill says ฿200,000, PM still ฿300,000 — and its row says so (not \"in PM\")",
    srv(RD.J, "t_shop_f").thb === 200000 && rowsOf(RD.J, "SHOP").marketValue === 300000 && chipOf(RD.r, "t_shop_f") === "AI Portfolio Manager ยังเป็นยอดเดิมของไม้นี้ — กด แก้ แล้วบันทึกเพื่อส่งใหม่", chipOf(RD.r, "t_shop_f"));
  RD.J.pmSrv.fail = {};
  editBtn(RD.r, "t_shop_f").fire("click");
  t("…แก้ → ticked, PM's old one taken back and the new one put in", RD.r.querySelector("#sdtTrPm").checked === true && /^ย้อนของเดิมแล้วใส่ใหม่: SHOP \+฿200,000/.test(pmTxtOf(RD.r)), pmTxtOf(RD.r));
  RD.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  t("…saved → PM SHOP ฿200,000 · cash ฿1,800,000 · in PM", rowsOf(RD.J, "SHOP").marketValue === 200000 && RD.J.pmSrv.doc.foreignSleeve.cash === 1800000 && chipOf(RD.r, "t_shop_f") === "เข้า AI Portfolio Manager แล้ว",
    [rowsOf(RD.J, "SHOP"), RD.J.pmSrv.doc.foreignSleeve, chipOf(RD.r, "t_shop_f")]);

  // I6: ลบ whose cash write is refused → not deleted; the fill keeps what PM still holds, and ลบ again finishes it
  var RE = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW,
    pmServer: { holdings: [pmRow("META", 1500000), pmRow("SHOP", 300000, { portfolioBucket: "foreign-stock" })], doc: pmDoc(1700000).data }, journal: jx(JD0, { trades: [shopIn("t_shop_d")] }) });
  RE.J.pmSrv.fail = { pPut: 500 };
  editBtn(RE.r, "t_shop_d").fire("click");
  RE.r.querySelector(".sdt-trf-del").fire("click"); RE.r.querySelector(".sdt-trf-del").fire("click");
  await wait();
  var reF = srv(RE.J, "t_shop_d");
  t("ลบ while the cash cannot be written → not deleted · SHOP out of PM, the −฿300,000 still in its cash is on the fill (not whole) · it says so",
    !reF.deletedAt && rowsOf(RE.J, "SHOP").isHolding === false && !!reF.pm && reF.pm.stock === 0 && reF.pm.cash === -300000 && reF.pm.whole === false &&
      /ย้อน AI Portfolio Manager ได้ไม่ครบ — ยังไม่ลบไม้นี้/.test(trMsgOf(RE.r) + trOf(RE.r)) && chipOf(RE.r, "t_shop_d") === "AI Portfolio Manager ปรับไม่ครบ — กด แก้ แล้วบันทึกอีกครั้ง", [reF, chipOf(RE.r, "t_shop_d")]);
  RE.J.pmSrv.fail = {};
  if (!RE.r.querySelector(".sdt-trf-del")) editBtn(RE.r, "t_shop_d").fire("click");
  RE.r.querySelector(".sdt-trf-del").fire("click"); RE.r.querySelector(".sdt-trf-del").fire("click");
  await wait();
  t("…ลบ again → the cash back to ฿2,000,000, then deleted", !!srv(RE.J, "t_shop_d").deletedAt && RE.J.pmSrv.doc.foreignSleeve.cash === 2000000, [srv(RE.J, "t_shop_d"), RE.J.pmSrv.doc.foreignSleeve]);

  // I10: undoing a sale whose cash was spent says what could not be taken back
  var PSELL = jx(jfill("t_pltrs1", "2026-12-14", "PLTR", "sell", 3, 400, 40800, null), { px: "signal", fx: 34, pmWant: true,
    pm: { at: "2026-12-14T10:00:00.000Z", ticker: "PLTR", side: "sell", thb: 40800, all: false, stock: -40800, cash: 40800, removed: false, created: false, missing: false, units: null, whole: true } });
  var RH = await openPage({ series: demoSeries, pmWrite: true, now: TJ_NOW, pmServer: { holdings: [pmRow("META", 1500000), pmRow("PLTR", 900000)], doc: pmDoc(10000).data }, journal: jx(JD0, { trades: [F3, PSELL] }) });
  editBtn(RH.r, "t_pltrs1").fire("click");
  RH.r.querySelector(".sdt-trf-del").fire("click"); RH.r.querySelector(".sdt-trf-del").fire("click");
  await wait();
  t("ลบ a sale of ฿40,800 whose cash is spent down to ฿10,000 → PLTR back (฿940,800) · cash ฿0 · the card says ฿30,800 could not be taken back",
    !!srv(RH.J, "t_pltrs1").deletedAt && rowsOf(RH.J, "PLTR").marketValue === 940800 && RH.J.pmSrv.doc.foreignSleeve.cash === 0 && /เงินสดรอซื้อมีไม่พอให้ย้อน ขาด ฿30,800/.test(trOf(RH.r)), text(trOf(RH.r)).slice(0, 400));

  // a page without the writer never leaves PM out of step with a fill it holds
  var RG = await openPage({ series: demoSeries, now: TJ_NOW, journal: jx(JD0, { trades: [shopIn("t_shop_g")] }) });
  editBtn(RG.r, "t_shop_g").fire("click");
  RG.r.querySelector("#sdtTrThb").value = "250000"; RG.r.querySelector("#sdtTrThb").fire("input");
  RG.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  t("no writer on the page: editing the baht of a fill PM holds → refused (reload first) · the fill unchanged", /หน้านี้ยังปรับ AI Portfolio Manager ไม่ได้ \(โหลดหน้าใหม่\)/.test(trMsgOf(RG.r)) && srv(RG.J, "t_shop_g").thb === 300000, trMsgOf(RG.r));
  RG.r.querySelector(".sdt-trf-del").fire("click"); RG.r.querySelector(".sdt-trf-del").fire("click");
  await wait();
  t("…ลบ it → refused too (PM would keep it)", !srv(RG.J, "t_shop_g").deletedAt && /หน้านี้ยังปรับ AI Portfolio Manager ไม่ได้ \(โหลดหน้าใหม่\)/.test(trMsgOf(RG.r)), trMsgOf(RG.r));
  var RG2 = await openPage({ series: demoSeries, now: TJ_NOW, journal: jx(JD0, { trades: [jx(shopIn("t_shop_gu"), { pmAt: "2026-12-15T14:00:00.000Z" })] }) });
  editBtn(RG2.r, "t_shop_gu").fire("click");
  RG2.r.querySelector("#sdtTrNote").value = "ตรวจแล้ว"; RG2.r.querySelector("#sdtTrNote").fire("input");
  RG2.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  var rg2 = srv(RG2.J, "t_shop_gu");
  t("…a fill not sure to be in PM, saved on such a page → cut off from PM the same way (no marker, not meant for PM) — its warning never just disappears",
    rg2.note === "ตรวจแล้ว" && rg2.pm === null && rg2.pmWant === false && !("pmAt" in rg2) && /ไม่แตะ AI Portfolio Manager/.test(trOf(RG2.r)), rg2);

  console.log("== review: a sell that emptied the holding keeps emptying it when an earlier buy is edited ==");
  var FB1 = jx(jfill("t_fb1", "2026-12-10", "SHOP", "buy", 10, 600, 204000, { date: "2026-12-09", close: 600, action: "BUY", thb: 204000, shares: 10 }), { px: "signal", fx: 34, pmWant: false });
  var FS1 = jx(jfill("t_fs1", "2026-12-12", "SHOP", "sell", 10, 650, 220000, { date: "2026-12-11", close: 650, action: "SELL", thb: 220000, shares: 10 }), { px: "signal", fx: 34, pmWant: false, all: true });
  var RF = await openPage({ series: demoSeries, now: TJ_NOW, journal: jx(JD0, { trades: [FB1, FS1] }) });
  editBtn(RF.r, "t_fb1").fire("click");
  RF.r.querySelector("#sdtTrThb").value = "240000"; RF.r.querySelector("#sdtTrThb").fire("input");
  RF.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  var rfQ = q6(240000 / (600 * 34));
  t("buy ฿204,000 (10) then ขายหมด · the buy edited to ฿240,000 (11.764706) → the sell-all's stored shares follow (Decision Journal counts the same) · the round trip stays closed",
    srv(RF.J, "t_fb1").qty === rfQ && srv(RF.J, "t_fs1").qty === rfQ && srv(RF.J, "t_fs1").all === true && trOf(RF.r).indexOf("ถืออยู่</span><b class=\"sdt-cy-tk\">SHOP") < 0, [srv(RF.J, "t_fb1").qty, srv(RF.J, "t_fs1").qty]);
  var LB = jfill("t_lb1", "2026-12-08", "SHOP", "buy", 2, 600, 41000, { date: "2026-12-05", close: 600, action: "BUY", thb: 40800, shares: 2 });
  var LS = jfill("t_ls1", "2026-12-11", "SHOP", "sell", 2, 650, 44000, null);
  var RL = await openPage({ series: demoSeries, now: TJ_NOW, journal: jx(JD0, { trades: [LB, LS] }) });
  editBtn(RL.r, "t_lb1").fire("click");
  RL.r.querySelector("#sdtTrNote").value = "ซื้อจริง"; RL.r.querySelector("#sdtTrNote").fire("input");
  RL.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  t("a fill recorded before baht-only whose shares match its baht (2 × $600 × 34 ≈ ฿41,000) · its note edited → its real shares and price stay (no phantom shares left open)",
    srv(RL.J, "t_lb1").note === "ซื้อจริง" && srv(RL.J, "t_lb1").qty === 2 && srv(RL.J, "t_lb1").price === 600 && srv(RL.J, "t_lb1").px === undefined && srv(RL.J, "t_ls1").qty === 2 &&
      trOf(RL.r).indexOf("ถืออยู่</span><b class=\"sdt-cy-tk\">SHOP") < 0, [srv(RL.J, "t_lb1"), srv(RL.J, "t_ls1")]);
  var TB = jfill("t_tb1", "2026-12-11", "TSLA", "buy", 20.48, 394.02, 216000, { date: "2026-12-10", close: 380, action: "BUY", thb: 274687, shares: 21.26 });
  var TS = jfill("t_ts1", "2026-12-14", "TSLA", "sell", 20.48, 400, 280000, null);
  var RT = await openPage({ series: demoSeries, now: TJ_NOW, journal: jx(JD0, { trades: [TB, TS] }) });
  editBtn(RT.r, "t_tb1").fire("click");
  RT.r.querySelector(".sdt-trf-save").fire("click");
  await wait();
  t("the TSLA kind (20.48 shares typed against ฿216,000 — 27% apart) sold out with a plain sell · re-saved → its shares follow the baht (16.718266) and the sell that emptied it follows (ขายหมด) — closed, nothing left",
    srv(RT.J, "t_tb1").qty === tslaQ && srv(RT.J, "t_ts1").qty === tslaQ && srv(RT.J, "t_ts1").all === true && trOf(RT.r).indexOf("ถืออยู่</span><b class=\"sdt-cy-tk\">TSLA") < 0,
    [srv(RT.J, "t_tb1"), srv(RT.J, "t_ts1"), trMsgOf(RT.r)]);

  console.log("== html · menu · route ==");
  var html = read("system-daily-trading.html");
  var iT = html.indexOf("/technical-indicators.js?v="), iE = html.indexOf("/system-trading-engine.js?v="), iF = html.indexOf("/foreign-sleeve.js?v="), iC = html.indexOf("/system-trading-crypto.js?v="), iM = html.indexOf("/system-trading-pm.js?v="), iS = html.indexOf("/system-trading-store.js?v="), iP = html.indexOf("/system-daily-trading-page.js?v="), iN = html.indexOf("/app-navigation.js?v=");
  var iB = html.indexOf("/big-cache.js?v="), iM8 = html.indexOf("/model8-rules.js?v=");
  t("system-daily-trading.html loads technical-indicators → model8-rules (2026-12-29) → engine → system-trading-crypto (2026-12-18) → foreign-sleeve → system-trading-pm → system-trading-store (round six) → page → shell, big-cache.js before them (what is kept between visits), and has #sdtRoot",
    iB > 0 && iT > iB && iM8 > iT && iE > iM8 && iC > iE && iF > iC && iM > iF && iS > iM && iP > iS && iN > iP && /id="sdtRoot"/.test(html), [iB, iT, iM8, iE, iC, iF, iM, iS, iP, iN]);
  t("…with glass-cards.css and its own stylesheet", /\/glass-cards\.css\?v=/.test(html) && /\/system-daily-trading\.css\?v=/.test(html) && /<title>System Daily Trading/.test(html));
  t("…api-auth.js is there (it puts the password on the two requests to AI Portfolio Manager) · foreign-sleeve.js is the very copy the PM page loads (same version tag)",
    /\/api-auth\.js\?v=/.test(html) && (function () { var a = /foreign-sleeve\.js\?v=([\w-]+)/.exec(html), b = /foreign-sleeve\.js\?v=([\w-]+)/.exec(read("portfolio-manager.html")); return !!a && !!b && a[1] === b[1]; })());
  var tags = [/system-daily-trading\.css\?v=([\w-]+)/, /model8-rules\.js\?v=([\w-]+)/, /system-trading-engine\.js\?v=([\w-]+)/, /system-trading-crypto\.js\?v=([\w-]+)/, /system-trading-pm\.js\?v=([\w-]+)/, /system-trading-store\.js\?v=([\w-]+)/, /system-daily-trading-page\.js\?v=([\w-]+)/].map(function (re) { var m = re.exec(html); return m ? m[1] : null; });
  t("…the page's seven files (2026-12-18: + system-trading-crypto.js · 2026-12-29: + model8-rules.js) carry one version tag, and it ends with the engine's version (" + ST.VERSION + ") — a browser never mixes old and new", tags[0] != null && tags.every(function (x) { return x === tags[0]; }) && tags[0].slice(-ST.VERSION.length) === ST.VERSION, tags);
  // round six: Load Latest Data on another page loads these same files from the menu — a stale tag there = an old engine scanning
  var navSrc = read("app-navigation.js"), sdtList = /const SDT_SCRIPTS = \[([\s\S]*?)\];/.exec(navSrc);
  var navPairs = sdtList ? (sdtList[1].match(/\["\w+", "[^"]+"\]/g) || []).map(function (s) { return JSON.parse(s); }) : [];
  t("the menu's lazy copy (SDT_SCRIPTS in app-navigation.js) loads the very files this page loads, same order, same version tags",
    navPairs.length === 7 && navPairs.every(function (p) { return html.indexOf('src="' + p[1] + '"') > 0; }) &&
      navPairs.map(function (p) { return html.indexOf('src="' + p[1] + '"'); }).every(function (v, i, a) { return i === 0 || v > a[i - 1]; }) &&
      navPairs.map(function (p) { return p[0]; }).join("|") === "AITechnicalIndicators|Model8Rules|SystemTrading|SystemTradingCrypto|ForeignSleeve|SystemTradingPM|SystemTradingStore",
    navPairs);
  var iDJ = html.indexOf("/decision-journal-engine.js?v="), iL = html.indexOf("/system-trading-ledger.js?v="), iTT = html.indexOf("/system-daily-trading-trades.js?v=");
  t("round seven: decision-journal-engine → system-trading-ledger → system-daily-trading-trades load after the store and before the page · the journal engine is the very copy Decision Journal's page loads · the menu's background scan does not load them",
    iDJ > iS && iL > iDJ && iTT > iL && iP > iTT &&
      (function () { var a = /decision-journal-engine\.js\?v=([\w-]+)/.exec(html), b = /decision-journal-engine\.js\?v=([\w-]+)/.exec(read("decision-journal.html")); return !!a && !!b && a[1] === b[1]; })() &&
      !/system-trading-ledger|system-daily-trading-trades|decision-journal-engine/.test(sdtList ? sdtList[1] : ""), [iS, iDJ, iL, iTT, iP]);
  var iCore = html.indexOf("/portfolio-core.js?v="), iPw = html.indexOf("/system-trading-pm-write.js?v="), coreTag = /portfolio-core\.js\?v=([\w-]+)/.exec(html);
  var pwTag = /system-trading-pm-write\.js\?v=([\w-]+)/.exec(html), ttTag = /system-daily-trading-trades\.js\?v=([\w-]+)/.exec(html), lTag = /system-trading-ledger\.js\?v=([\w-]+)/.exec(html);
  t("2026-12-24: portfolio-core.js (the very copy AI Portfolio Manager's page loads) and system-trading-pm-write.js load before the trades card · the trades, ledger and writer tags end with each module's own version",
    iCore >= 0 && iCore < iTT && iPw > iL && iPw < iTT && !!coreTag && (function () { var m = /portfolio-core\.js\?v=([\w-]+)/.exec(read("portfolio-manager.html")); return !!m && m[1] === coreTag[1]; })() &&
      !!pwTag && new RegExp("-" + A.ctx.SystemDailyTradingTrades.VERSION + "$").test(ttTag[1]) && /-sdtl-2$/.test(lTag[1]) && /-sdtpw-1$/.test(pwTag[1]) && /VERSION = "sdtpw-1"/.test(read("system-trading-pm-write.js")),
    [iCore, iPw, iL, iTT, coreTag && coreTag[1], pwTag && pwTag[1], ttTag && ttTag[1]]);
  // 2026-12-19: the real vs system card — system-trading-port.js → system-daily-trading-vs.js after the trades card, before the page
  var iPort = html.indexOf("/system-trading-port.js?v="), iVs = html.indexOf("/system-daily-trading-vs.js?v=");
  var portTag = /system-trading-port\.js\?v=([\w-]+)/.exec(html), vsTag = /system-daily-trading-vs\.js\?v=([\w-]+)/.exec(html);
  t("2026-12-19: system-trading-port.js → system-daily-trading-vs.js load after the trades card and before the page · each tag ends with its module's own version · the menu's background scan does not load them",
    iPort > iTT && iVs > iPort && iP > iVs && !!portTag && /-sdtp-5$/.test(portTag[1]) && !!vsTag && /-sdtv-4$/.test(vsTag[1]) &&
      !/system-trading-port|system-daily-trading-vs/.test(sdtList ? sdtList[1] : ""), [iTT, iPort, iVs, iP]);
  t("…the page's six files moved on from 20261218-r10-sdt-7 together (the page script changed) — no html still loads an r10 copy",
    tags[0] !== "20261218-r10-sdt-7" && htmls0().every(function (f) { return read(f).indexOf("r10-sdt-7") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r10-sdt-7") >= 0; })]);
  // 2026-12-23: the store (coins asked again after 30 minutes · an older answer never replaces a newer part · junk alerts
  // left out) + the crypto module (the expected close judged at when this computer asked) + the engine (alertDayOf) changed
  t("…and on from 20261219-r11-sdt-7 together (2026-12-23 · r12) — no html still loads an r11 copy",
    tags[0] !== "20261219-r11-sdt-7" && htmls0().every(function (f) { return read(f).indexOf("r11-sdt-7") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r11-sdt-7") >= 0; })]);
  // 2026-12-24: the stylesheet changed (QQQM bought and held — the real-vs-system chart's third line)
  t("…and on from 20261223-r12-sdt-7 together (2026-12-24 · r13) — no html still loads an r12 copy",
    tags[0] !== "20261223-r12-sdt-7" && htmls0().every(function (f) { return read(f).indexOf("r12-sdt-7") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r12-sdt-7") >= 0; })]);

  // 2026-12-24 (r14): the page script (a fill wrote AI Portfolio Manager → PM read again) and the stylesheet (the baht-only form) changed
  t("…and on from 20261224-r13-sdt-7 together (2026-12-24 · r14) — no html still loads an r13 copy",
    tags[0] !== "20261224-r13-sdt-7" && htmls0().every(function (f) { return read(f).indexOf("r13-sdt-7") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r13-sdt-7") >= 0; })]);
  // 2026-12-29 (r15 · Model 8): the engine (sdt-8), the store, the page and the stylesheet changed · model8-rules.js joins them
  t("…and on from 20261224-r14-sdt-7 together (2026-12-29 · r15 · Model 8) — no html still loads an r14 copy",
    tags[0] !== "20261224-r14-sdt-7" && htmls0().every(function (f) { return read(f).indexOf("r14-sdt-7") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r14-sdt-7") >= 0; })]);
  // 2026-12-29 (r16): the engine (Close ≤ SMA 225 = SELL before the broken half lot) and the page (SELL · ครึ่งไม้) changed
  t("…and on from 20261229-r15-sdt-8 together (2026-12-29 · r16) — no html still loads an r15 copy",
    tags[0] !== "20261229-r15-sdt-8" && htmls0().every(function (f) { return read(f).indexOf("r15-sdt-8") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r15-sdt-8") >= 0; })]);
  // 2026-12-30 (r17): a US stock's close counts from 22:00 UTC (05:00 Thai) — the engine, the crypto module (24-hour
  // rule kept), the store (latestFinal · coins cleaned by the 24-hour rule) and the page (the rule's text) changed
  t("…and on from 20261229-r16-sdt-8 together (2026-12-30 · r17) — no html still loads an r16 copy",
    tags[0] !== "20261229-r16-sdt-8" && htmls0().every(function (f) { return read(f).indexOf("r16-sdt-8") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r16-sdt-8") >= 0; })]);
  // 2027-01-01 (r18 · Model 9): BTC / ETH on Model 9 — the crypto module, the store (coin alerts need model "9") and the page
  // (the crypto card) changed · the engine did not (still sdt-8), so the family tag still ends with sdt-8
  t("…and on from 20261230-r17-sdt-8 together (2027-01-01 · r18 · Model 9 for BTC / ETH) — no html still loads an r17 copy",
    tags[0] !== "20261230-r17-sdt-8" && htmls0().every(function (f) { return read(f).indexOf("r17-sdt-8") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r17-sdt-8") >= 0; })]);
  // 2027-01-02 (r19 · the /chart model picker): the crypto module exports zonesOf (the chart's Model 9 reads the card's own
  // rule) — the engine did not change (still sdt-8), so the family tag still ends with sdt-8
  t("…and on from 20270101-r18-sdt-8 together (2027-01-02 · r19 · SystemTradingCrypto.zonesOf for the /chart picker) — no html still loads an r18 copy",
    tags[0] === "20270102-r19-sdt-8" && htmls0().every(function (f) { return read(f).indexOf("r18-sdt-8") < 0; }), [tags[0], htmls0().filter(function (f) { return read(f).indexOf("r18-sdt-8") >= 0; })]);
  var engPages = htmls0().filter(function (f) { return read(f).indexOf("/system-trading-engine.js?v=") >= 0; });
  t("2026-12-29: every page that loads the engine (" + engPages.join(" · ") + ") loads model8-rules.js after the indicators and right before the engine, with the engine's tag — the engine will not scan without it",
    // 2027-01-01: asset.html joined (the Price Chart's Model 8 / 7C label reads the same rule modules) — 4 → 5
    engPages.length === 6 && engPages.indexOf("asset.html") >= 0 && engPages.indexOf("chart.html") >= 0 && engPages.every(function (f) { var h = read(f), a = h.indexOf('/model8-rules.js?v=' + tags[0] + '"'), b = h.indexOf('/system-trading-engine.js?v=' + tags[0] + '"'), i = h.indexOf("/technical-indicators.js?v="); return i > 0 && a > i && b > a && h.slice(a, b).split("<script").length === 2; }),
    engPages.filter(function (f) { var h = read(f); return h.indexOf("/model8-rules.js?v=" + tags[0]) < 0; }));

  var nav = read("app-navigation.js");
  // the user, 2026-12-16 (round five): "ย้าย menu System Daily Trading ไปอยู่ใต้ AI Portfolio Manager"
  var pf = nav.slice(nav.indexOf('{ label: "Portfolio"'), nav.indexOf('{ label: "Bitcoin"'));
  // 2026-12-24: กลุ่ม Signals ถูกตัดทั้งกลุ่ม (Action Center · Market Scanner) — ไม่มีกลุ่มนั้นแล้ว = sig ว่าง
  var sigAt = nav.indexOf('{ label: "Signals"');
  var sig = sigAt < 0 ? "" : nav.slice(sigAt, nav.indexOf('{ label: "Research"'));
  t("menu: \"System Daily Trading\" sits in the Portfolio group, directly under AI Portfolio Manager", /\{ p: "\/portfolio-manager", i: "[^"]+", t: "AI Portfolio Manager" \},\s*\n(?:\s*\/\/[^\n]*\n)*\s*\{ p: "\/system-daily-trading", i: "[^"]+", t: "System Daily Trading" \},/.test(pf), pf);   // comment lines may sit between the two items, another item may not
  t("…and no longer in the Signals group — it is in the menu exactly once", sig.indexOf("/system-daily-trading") < 0 && (nav.match(/\{ p: "\/system-daily-trading"/g) || []).length === 1, sig);
  t("page title entry exists, under the Portfolio category", /"\/system-daily-trading": \{ category: "Portfolio",/.test(nav));
  var vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")), rw = (vj.rewrites || []).map(function (r) { return r.source; });
  t("vercel.json: /system-daily-trading → /system-daily-trading.html, before the SPA catch-all (which stays last)",
    (vj.rewrites || []).some(function (r) { return r.source === "/system-daily-trading" && r.destination === "/system-daily-trading.html"; }) && rw.indexOf("/system-daily-trading") < rw.length - 1 && rw[rw.length - 1] === "/((?!api/.*).*)", rw.slice(-4));
  var htmls = fs.readdirSync(PUB).filter(function (f) { return /\.html$/.test(f); });
  var old = htmls.filter(function (f) { return /app-navigation\.js\?v=(?:20261215-nav-39|20261216-nav-40|20261216-nav-41|20261217-nav-42|20261217-nav-43|20261218-nav-44|20261218-nav-45|20261218-nav-46|20261219-nav-47|20261223-nav-48|20261224-nav-49|20261224-nav-50|20261224-nav-51|20261224-nav-52|20261225-nav-53|20261229-nav-54|20261229-nav-55|20261230-nav-56|20270101-nav-57|20270101-nav-58)"/.test(read(f)); });
  t("every page loads the new menu (no nav-39 … nav-58 left · 2027-01-02 nav-59: the /chart model picker — SDT_SCRIPTS r19 · /chart subtitle names Model 7C / 8 / 9)", old.length === 0 && htmls.some(function (f) { return read(f).indexOf("app-navigation.js?v=20270102-nav-59") >= 0; }), old);
  var css = read("system-daily-trading.css");
  // is there a rule that names exactly this selector (alone or in a list) and whose declarations match?
  function ruleWith(sheet, sel, re) {
    return (sheet.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+\{[^}]*\}/g) || []).some(function (rule) {
      var i = rule.indexOf("{");
      return rule.slice(0, i).split(",").map(function (s) { return s.replace(/^\s+|\s+$/g, ""); }).indexOf(sel) >= 0 && re.test(rule.slice(i));
    });
  }
  // 2026-12-24: QQQM bought and held — grey and dotted, never red / green (loss / gain here) · placed before .sdt-vs-dot so
  // a single point still draws as a dot (same specificity — the later rule wins)
  t("stylesheet: the QQQM line is grey (--sdt-watch) and dotted, before .sdt-vs-dot · its legend key and headline label dotted grey",
    ruleWith(css, ".sdt-vs-l-qqq", /stroke:\s*var\(--sdt-watch\)[^}]*stroke-dasharray:\s*[\d.]+ [\d.]+/) && css.indexOf(".sdt-vs-l-qqq") < css.indexOf(".sdt-vs-dot") &&
    ruleWith(css, ".sdt-vs-key-qqq", /color:\s*var\(--sdt-watch\)/) && ruleWith(css, ".sdt-vs-key-qqq::before", /border-top-style:\s*dotted/) &&
    ruleWith(css, ".sdt-vs-qqq .sdt-vs-who", /color:\s*var\(--sdt-watch\)/) && ruleWith(css, ".sdt-vs-qqq .sdt-vs-who::before", /border-top-style:\s*dotted/) &&
    !/\.sdt-vs-l-qqq\s*\{[^}]*var\(--sdt-(?:up|dn|buy|sell)\)/.test(css));
  // 2026-12-29: Model 8 — the half lot wears BUY's colours (ซื้อครึ่งไม้) and SELL's (ขายครึ่งไม้), from the same tokens only:
  // its badge is outlined (a ring on a tint — the Thai label says "half"), and the counts card fits six counts in two rows of three
  t("stylesheet: ซื้อครึ่งไม้ / ขายครึ่งไม้ — badge (outlined ring on a tint), signal tile, alert, board tile, table row, filter and count, each in BUY's / SELL's token · the ครึ่งไม้ chip · no colour of its own",
    ruleWith(css, ".sdt-b-half", /background:\s*var\(--sdt-buy-bg\)[^}]*color:\s*var\(--sdt-buy\)[^}]*box-shadow:\s*inset 0 0 0 2px var\(--sdt-buy\)/) &&
    ruleWith(css, ".sdt-b-halfsell", /background:\s*var\(--sdt-sell-bg\)[^}]*color:\s*var\(--sdt-sell\)[^}]*box-shadow:\s*inset 0 0 0 2px var\(--sdt-sell\)/) &&
    ruleWith(css, ".sdt-sig-half", /background:\s*var\(--sdt-buy-bg\)[^}]*inset 5px 0 0 var\(--sdt-buy\)/) && ruleWith(css, ".sdt-sig-halfsell", /background:\s*var\(--sdt-sell-bg\)[^}]*inset 5px 0 0 var\(--sdt-sell\)/) &&
    ruleWith(css, ".sdt-al-half", /background:\s*var\(--sdt-buy-bg\)[^}]*inset 5px 0 0 var\(--sdt-buy\)/) && ruleWith(css, ".sdt-al-halfsell", /background:\s*var\(--sdt-sell-bg\)[^}]*inset 5px 0 0 var\(--sdt-sell\)/) &&
    ruleWith(css, ".sdt-t-half", /background:\s*var\(--sdt-buy-bg\)[^}]*inset 3px 0 0 var\(--sdt-buy\)/) && ruleWith(css, ".sdt-t-halfsell", /background:\s*var\(--sdt-sell-bg\)[^}]*inset 3px 0 0 var\(--sdt-sell\)/) &&
    ruleWith(css, ".sdt-t-half .sdt-tile-s", /color:\s*var\(--sdt-buy\)/) && ruleWith(css, ".sdt-t-halfsell .sdt-tile-s", /color:\s*var\(--sdt-sell\)/) &&
    ruleWith(css, ".sdt-row.sdt-half > td", /background:\s*var\(--sdt-buy-bg\)/) && ruleWith(css, ".sdt-row.sdt-halfsell > td", /background:\s*var\(--sdt-sell-bg\)/) &&
    ruleWith(css, ".sdt-row.sdt-half > td:first-child", /inset 3px 0 0 var\(--sdt-buy\)/) && ruleWith(css, ".sdt-row.sdt-halfsell > td:first-child", /inset 3px 0 0 var\(--sdt-sell\)/) &&
    ruleWith(css, '.sdt-f-half:not([aria-pressed="true"])', /color:\s*var\(--sdt-buy\)/) && ruleWith(css, '.sdt-f-halfsell:not([aria-pressed="true"])', /color:\s*var\(--sdt-sell\)/) &&
    ruleWith(css, ".sdt-c-half span", /color:\s*var\(--sdt-buy\)/) && ruleWith(css, ".sdt-c-halfsell span", /color:\s*var\(--sdt-sell\)/) &&
    ruleWith(css, ".sdt-chip-half", /color:\s*var\(--sdt-buy\)[^}]*box-shadow:\s*inset 0 0 0 1px var\(--sdt-buy\)/) &&
    ruleWith(css, ".sdt-counts", /grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/) &&
    !/\.sdt-(?:b|sig|al|t|f|c|chip)-half(?:sell)?[^{]*\{[^}]*#[0-9a-fA-F]{3,8}/.test(css.replace(/\/\*[\s\S]*?\*\//g, "")));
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
  t("stylesheet (round five): a HOLD above its band is marked on its row and its tile in HOLD's own colour — told, not ordered, so never in an action's or the warning's colour · the quiet line that names it is styled with the other quiet lines",
    /\.sdt-row\.sdt-hold\.sdt-above > td:first-child\s*\{[^}]*var\(--sdt-hold\)/.test(css) && /\.sdt-t-hold\.sdt-t-above\s*\{[^}]*var\(--sdt-hold\)/.test(css) && !/\.sdt-(?:row\.sdt-hold\.sdt-above|t-hold\.sdt-t-above)[^{]*\{[^}]*var\(--sdt-(?:sell|reduce|buy|warn|cash)\)/.test(css) &&
    ruleWith(css, ".sdt-sig-above", /margin:\s*0/) && ruleWith(css, ".sdt-sig-above", /color:\s*var\(--gc-ink-2\)/) && ruleWith(css, ".sdt-sig-above b", /color:\s*var\(--gc-ink\)/));
  t("stylesheet (round five): the capital field in the holdings card, PM's Portfolio Value line and the cards' amounts are styled — and the dollar-named class is gone from the stylesheet and the page",
    /\.sdt-cap-f\s*\{/.test(css) && ruleWith(css, ".sdt-pm-val", /margin:\s*0/) && ruleWith(css, ".sdt-pm-val b", /color:\s*var\(--gc-ink\)/) && /\.sdt-sum-amt\s*\{/.test(css) && css.indexOf("sdt-sum-usd") < 0 && read("system-daily-trading-page.js").indexOf("sdt-sum-usd") < 0);
  t("stylesheet (round five): the editor's three number fields of a grade (target · band low · band high) share one width, narrower than the name's", /\.sdt-ed-f \.sdt-g-cap, \.sdt-ed-f \.sdt-g-min, \.sdt-ed-f \.sdt-g-max\s*\{[^}]*width:\s*\d+px/.test(css));
  // round six — the user: "ให้มีการ alert เมื่อครบทุกเงื่อนไข โดยให้เน้นแสดงทันที"
  t("stylesheet (round six): the alert banner stands out — a ring of its own, each alert in its action's colour (SELL · REDUCE 50% · BUY · เติมกลับ), the ticker large",
    ruleWith(css, ".sdt-alert", /outline:\s*2px solid/) && ruleWith(css, ".sdt-al-sell", /var\(--sdt-sell\)/) && ruleWith(css, ".sdt-al-reduce", /var\(--sdt-reduce\)/) &&
    ruleWith(css, ".sdt-al-buy", /var\(--sdt-buy\)/) && ruleWith(css, ".sdt-al-topup", /var\(--sdt-buy\)/) && ruleWith(css, ".sdt-alert-tk", /font-size:\s*(?:2[2-9]|[3-9][0-9])px/) &&
    ruleWith(css, ".sdt-alert-item", /display:\s*(?:grid|flex)/) && ruleWith(css, ".sdt-alert-item:focus-visible", /outline:/));
  t("stylesheet (round six): the banner's dot pulses only where motion is welcome (prefers-reduced-motion: reduce stops it)",
    ruleWith(css, ".sdt-alert-dot", /animation:/) && /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.sdt-alert-dot\s*\{[^}]*animation:\s*none/.test(css));
  t("stylesheet: the calm card (no new signal) has no ring and no red pulsing dot · its latest-signal line is a link in the page's ink",
    ruleWith(css, ".sdt-alert-empty", /outline:\s*none/) && ruleWith(css, ".sdt-alert-empty .sdt-alert-dot", /animation:\s*none/) && ruleWith(css, ".sdt-alert-empty .sdt-alert-dot", /background:\s*var\(--gc-ink-2\)/) &&
    ruleWith(css, ".sdt-alert-last", /display:\s*flex/) && ruleWith(css, ".sdt-alert-last", /color:\s*var\(--gc-ink\)/) && ruleWith(css, ".sdt-alert-last:focus-visible", /outline:/));
  t("stylesheet (round six): a new signal's tile carries a ring and a ใหม่ chip · the cards' source line and their after-the-signals line are quiet lines",
    ruleWith(css, ".sdt-sig.sdt-sig-isnew", /outline:\s*2px solid/) && ruleWith(css, ".sdt-sig-new", /border-radius:\s*999px/) &&
    ruleWith(css, ".sdt-sum-src", /color:\s*var\(--gc-ink-2\)/) && ruleWith(css, ".sdt-sum-after", /color:\s*var\(--gc-ink-2\)/) && ruleWith(css, ".sdt-sum-after b", /color:\s*var\(--gc-ink\)/));
  t("stylesheet (round six): the empty state (nothing kept yet) reads on its glass card · the add / remove stock controls are laid out (× beside its stock, the add row on one line, the ticker typed in capitals)",
    ruleWith(css, ".sdt-empty p", /color:\s*var\(--gc-ink-2\)/) && ruleWith(css, ".sdt-ed-item", /display:\s*flex/) && ruleWith(css, ".sdt-ed-addt", /display:\s*flex/) &&
    ruleWith(css, ".sdt-t-new", /text-transform:\s*uppercase/) && ruleWith(css, ".sdt-t-del", /min-width:\s*36px/));

  t("stylesheet (round seven): the trades card's total is large and takes its sign's colour over the glass number's white (two classes) · the percentage too",
    ruleWith(css, ".sdt-tr-total", /font-size:\s*(?:3[2-9]|[4-9][0-9])px/) && ruleWith(css, ".sdt-tr-total.sdt-up", /color:\s*var\(--sdt-up\)/) && ruleWith(css, ".sdt-tr-total.sdt-dn", /color:\s*var\(--sdt-dn\)/) &&
      ruleWith(css, ".sdt-tr-pct.sdt-up", /color:\s*var\(--sdt-up\)/) && ruleWith(css, ".sdt-tr-pct.sdt-dn", /color:\s*var\(--sdt-dn\)/));
  t("stylesheet (round seven): win dots — won in BUY's green, lost in SELL's red, even hollow · a held round trip has HOLD's blue edge · a round trip's row is a 44px target with a focus ring",
    ruleWith(css, ".sdt-dot-w", /background:\s*var\(--sdt-buy\)/) && ruleWith(css, ".sdt-dot-l", /background:\s*var\(--sdt-sell\)/) && ruleWith(css, ".sdt-dot-f", /background:\s*transparent/) &&
      ruleWith(css, ".sdt-cy-open", /var\(--sdt-hold\)/) && ruleWith(css, ".sdt-cy-sum", /min-height:\s*44px/) && ruleWith(css, ".sdt-cy-sum:focus-visible", /outline:/));
  t("stylesheet (round seven): the form lays its fields out in a grid, marks an invalid one in red · its buttons and the tiles' บันทึกว่าทำแล้ว are ≥ 36px · warnings in the warning colour",
    ruleWith(css, ".sdt-trf-grid", /display:\s*grid/) && ruleWith(css, ".sdt-trf-f .gc-field[aria-invalid=\"true\"]", /var\(--sdt-sell\)/) && ruleWith(css, ".sdt-sig-log", /min-height:\s*36px/) &&
      ruleWith(css, ".sdt-tr-edit", /min-height:\s*36px/) && ruleWith(css, ".sdt-tr-retry", /min-height:\s*36px/) && ruleWith(css, ".sdt-tr-bad", /color:\s*var\(--sdt-warn\)/) && ruleWith(css, ".sdt-tr-warn", /color:\s*var\(--sdt-warn\)/));
  t("stylesheet (2026-12-24): the line of worked-out shares and the AI Portfolio Manager box sit under the fields · the box is a ≥ 36px target · a fill in PM in the up colour, not yet in PM in the warning colour · the old ขายหมด button's rule is gone",
    ruleWith(css, ".sdt-trf-calc", /font-size:/) && ruleWith(css, ".sdt-trf-pm", /min-height:\s*36px/) && ruleWith(css, ".sdt-fill-pm-in", /color:\s*var\(--sdt-up\)/) &&
      ruleWith(css, ".sdt-fill-pm-out", /color:\s*var\(--sdt-warn\)/) && css.indexOf(".sdt-trf-all") < 0);
  t("stylesheet (round seven): on a phone (≤ 560px) a fill is a block, not a table row to scroll sideways — no header row, the share count says หุ้น, the comparison on its own line",
    /@media \(max-width: 560px\)\s*\{[^@]*\.sdt-cy-fills thead\s*\{\s*display:\s*none/.test(css) && /@media \(max-width: 560px\)\s*\{[^@]*\.sdt-cy-fills tr\s*\{[^}]*display:\s*flex/.test(css) &&
      /@media \(max-width: 560px\)\s*\{[^@]*\.sdt-cy-fills \.sdt-fill-q::after\s*\{\s*content:\s*" หุ้น"/.test(css) && /@media \(max-width: 560px\)\s*\{[^@]*\.sdt-cy-fills \.sdt-fill-vs\s*\{[^}]*flex-basis:\s*100%/.test(css) &&
      count(read("system-daily-trading-trades.js"), /sdt-fill-q|sdt-fill-vs|sdt-fill-e/g) >= 3);

  // ---- round eight (2026-12-17): the settings copy the phone page /signals scans with ----
  console.log("== round eight: settings copy ==");
  function settle(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }
  var R8 = page({ series: demoSeries, storedV2: { capitalThb: 777777, holdings: ["META"], weights: { META: 9 }, source: "manual", savedAt: Date.parse(NOW_ISO) - 1000 } });
  var r8 = new Root();
  await R8.P.open(r8);
  await settle(5);
  var put8 = R8.sd.puts[0];
  t("round eight: opening the page with no copy on the server sends one (one GET, one PUT of ?doc=sdt)", R8.sd.gets === 1 && R8.sd.puts.length === 1, { gets: R8.sd.gets, puts: R8.sd.puts.length });
  t("…the copy carries the settings: the source, the holdings and their weights, the tickers, the grades and savedAt",
    !!put8 && put8.v === 1 && put8.config.source === "manual" && same(put8.config.holdings, ["META"]) && same(put8.config.weights, { META: 9 }) && put8.config.tickers.length === 19 &&
    same(put8.config.grades, DEF_GRADES) && put8.config.savedAt === Date.parse(NOW_ISO) - 1000, put8);
  t("…and never the capital in baht", !!put8 && JSON.stringify(put8).indexOf("capitalThb") < 0 && JSON.stringify(put8).indexOf("777777") < 0, put8);
  t("…AI Portfolio Manager is still only read (no doc=sdt among its calls, every call a GET)", R8.pmCalls.every(function (u) { return u.indexOf("doc=sdt") < 0; }) &&
    R8.pmOpts.every(function (op) { return !op || !op.method || op.method === "GET"; }), R8.pmCalls);
  var R8b = page({ series: demoSeries, storedV2: { source: "manual", savedAt: 5 }, sdtCopy: { v: 1, updatedAt: "2026-12-17T00:00:00.000Z", config: Object.assign({}, put8.config, { savedAt: 9 }) } });
  var r8b = new Root();
  await R8b.P.open(r8b); await settle(5);
  t("round eight: a copy on the server newer than this browser's settings is not overwritten (GET only)", R8b.sd.gets === 1 && R8b.sd.puts.length === 0, { gets: R8b.sd.gets, puts: R8b.sd.puts.length });
  var R8c = page({ series: demoSeries, sdtFail: { get: 401 } });
  var r8c = new Root();
  await R8c.P.open(r8c); await settle(5);
  t("round eight: the copy cannot be read (401) → nothing is sent and the page opens as before, with no word about it", R8c.sd.puts.length === 0 && /sdt-empty/.test(resultsOf(r8c)) && !/doc=sdt|สำเนา/.test(r8c.innerHTML || ""), R8c.sd.puts.length);
  // a setting changed on the page → the copy follows, once, after the saves stop
  var gradesBefore = R8.sd.puts.length;
  R8.P.saveConfig(Object.assign(R8.P.loadConfig(), { source: "pm" }));
  R8.P.saveConfig(Object.assign(R8.P.loadConfig(), { source: "pm" }));
  t("round eight: saves in a row send nothing at once", R8.sd.puts.length === gradesBefore);
  await settle(1700);
  var put8b = R8.sd.puts[R8.sd.puts.length - 1];
  t("…then one copy goes out with the new setting and a newer savedAt", R8.sd.puts.length === gradesBefore + 1 && put8b.config.source === "pm" && put8b.config.savedAt > put8.config.savedAt,
    { puts: R8.sd.puts.length, src: put8b && put8b.config.source });

  // ---- 2026-12-18 · the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ" — this browser's settings watch CRWD,
  // the copy /signals scans with does not, and it is not older: the full page judged with one set, the phone with the
  // other, and nothing said so. The page now names the difference and the user picks — nothing picks a side by itself.
  console.log("== 2026-12-18: two sets of settings ==");
  var DEF19 = R8.S.DEFAULT_TICKERS.slice(), COPY_AT = Date.parse("2026-12-14T07:05:00.000Z");
  function copyDoc(over) {
    return { v: 1, updatedAt: "2026-12-14T07:05:00.000Z",
      config: Object.assign({ savedAt: COPY_AT, grades: DEF_GRADES, gradeOf: {}, tickers: DEF19, holdings: [], weights: {}, source: "manual" }, over || {}) };
  }
  // settings saved before round eight (no savedAt → 1) with CRWD added · the copy (no CRWD) from another browser
  var MINE_CRWD = { source: "manual", capitalThb: 10000, tickers: DEF19.concat(["CRWD"]) };
  function syncOf(root) { var b = root.querySelector("#sdtSync"); return b ? b.innerHTML : null; }
  function twoSets(over) {
    var X = page(Object.assign({ series: function (tk) { return tk === "CRWD" ? up(1) : demoSeries(tk); }, storedV2: MINE_CRWD, sdtCopy: copyDoc() }, over || {})), r = new Root();
    return X.P.open(r).then(function () { return settle(5); }).then(function () { return { X: X, r: r }; });
  }
  var TS = await twoSets(), tsh = syncOf(TS.r);
  t("two sets: a slot for the warning is mounted between the alert banner and the config bar",
    same(TS.r.boxes.map(function (b) { return b.id; }).slice(0, 3), ["sdtAlert", "sdtSync", "sdtConfig"]), TS.r.boxes.map(function (b) { return b.id; }));
  t("…the copy is not overwritten (GET only) — and the page says so: a warning card naming the phone page and the ticker only this page watches",
    TS.X.sd.puts.length === 0 && /<section class="gc-card gc-warning sdt-card sdt-sync"/.test(tsh || "") &&
      text(tsh || "").indexOf("หน้า /signals (มือถือ) ใช้ค่าตั้งคนละชุดกับหน้านี้") >= 0 && /หน้านี้มี <b>CRWD<\/b> · ชุดนั้นไม่มี/.test(tsh || ""), { puts: TS.X.sd.puts.length, html: (tsh || "").slice(0, 600) });
  t("…it names when the other set was saved, and offers both ways out: ใช้ชุดของหน้านี้กับทุกเครื่อง · ใช้ชุดนั้นแทน, with a status line for the outcome",
    /14 ธ\.ค\./.test(text(tsh || "")) && TS.r.querySelectorAll(".sdt-sync-push").length === 1 && TS.r.querySelectorAll(".sdt-sync-push")[0].textContent === "ใช้ชุดของหน้านี้กับทุกเครื่อง" &&
      TS.r.querySelectorAll(".sdt-sync-adopt").length === 1 && TS.r.querySelectorAll(".sdt-sync-adopt")[0].textContent === "ใช้ชุดนั้นแทน" && /role="status"/.test(tsh || ""), tsh);
  t("…no ฿ in a title or an aria-label of the card", !/(title|aria-label)="[^"]*฿/.test(tsh || ""));
  // ใช้ชุดของหน้านี้กับทุกเครื่อง → this browser's set goes up, stamped newer than the copy, and is kept with that stamp
  var pushBtn = TS.r.querySelectorAll(".sdt-sync-push")[0];
  pushBtn.fire("click");
  var tsBusy = syncOf(TS.r);
  t("…pressing ใช้ชุดของหน้านี้กับทุกเครื่อง: both buttons are disabled while it runs", count(tsBusy, /<button[^>]*sdt-sync-(push|adopt)[^>]*disabled/g) === 2, tsBusy);
  await settle(5);
  var tsPut = TS.X.sd.puts[0], tsOwn = JSON.parse(TS.X.store.sdtConfig_v2), tsDone = syncOf(TS.r);
  t("…one PUT of ?doc=sdt carrying this page's 20 tickers (CRWD included), stamped after the copy, with no capital in it",
    TS.X.sd.puts.length === 1 && tsPut.config.tickers.length === 20 && tsPut.config.tickers.indexOf("CRWD") === 19 && tsPut.config.savedAt > COPY_AT && JSON.stringify(tsPut).indexOf("capitalThb") < 0,
    { puts: TS.X.sd.puts.length, put: tsPut });
  t("…this browser keeps the same stamp (the next publish finds the two the same) — and its capital",
    tsOwn.savedAt === tsPut.config.savedAt && tsOwn.capitalThb === 10000 && tsOwn.tickers.length === 20, tsOwn);
  t("…the warning gives way to a quiet line saying it is done — no buttons left",
    /sdt-sync-done/.test(tsDone) && /<section class="gc-card gc-neutral sdt-card sdt-sync sdt-sync-done"/.test(tsDone) && /role="status"/.test(tsDone) &&
      text(tsDone).indexOf("หน้า /signals จะใช้ชุดนี้") >= 0 && tsDone.indexOf("sdt-sync-push") < 0 && tsDone.indexOf("sdt-sync-adopt") < 0, tsDone);
  var tsAgain = await TS.X.S.publishConfig();
  t("…and the next publish finds the server holding these settings (\"same\")", tsAgain === "same", tsAgain);
  // ใช้ชุดนั้นแทน → the copy becomes this browser's settings; the page is redrawn with them
  var TA = await twoSets();
  TA.r.querySelectorAll(".sdt-sync-adopt")[0].fire("click");
  await settle(5);
  var taCfg = TA.X.P.loadConfig(), taDone = syncOf(TA.r);
  t("ใช้ชุดนั้นแทน: nothing is sent · this browser now watches the copy's 19 (no CRWD) and keeps its own capital",
    TA.X.sd.puts.length === 0 && taCfg.tickers.length === 19 && taCfg.tickers.indexOf("CRWD") < 0 && taCfg.capitalThb === 10000, { puts: TA.X.sd.puts.length, cfg: taCfg });
  t("…the page is redrawn with them (the config card watches 19 again — CRWD left only as the add field's example) and the card says it is done",
    /หุ้นที่ติดตาม <b>19<\/b> ตัว/.test(configOf(TA.r)) && configOf(TA.r).replace('placeholder="เช่น CRWD"', "").indexOf("CRWD") < 0 && /sdt-sync-done/.test(taDone) && text(taDone).indexOf("ใช้ค่าตั้งชุดเดียวกับหน้า /signals แล้ว") >= 0 && taDone.indexOf("sdt-sync-adopt") < 0, taDone);
  var taAgain = await TA.X.S.publishConfig();
  t("…and the next publish finds the two the same", taAgain === "same", taAgain);
  // the two the same → no card at all
  var TN = await twoSets({ sdtCopy: copyDoc({ tickers: DEF19.concat(["CRWD"]) }) });
  t("two sets: the copy holds the same settings → no warning (an empty slot), nothing sent", syncOf(TN.r) === "" && TN.X.sd.puts.length === 0, { html: syncOf(TN.r), puts: TN.X.sd.puts.length });
  // the copy cannot be read → no warning: nothing is known to differ
  var TF = await twoSets({ sdtFail: { get: 401 } });
  t("two sets: the copy cannot be read (401) → no warning", syncOf(TF.r) === "", syncOf(TF.r));
  // only the copy watches a ticker · or the tickers are the same and something else differs
  var TO = await twoSets({ storedV2: { source: "manual", capitalThb: 10000, tickers: DEF19.slice(0, 18) } });
  t("two sets: a ticker only the copy watches is named the other way round (ชุดนั้นมี … · หน้านี้ไม่มี)",
    new RegExp("ชุดนั้นมี <b>" + DEF19[18] + "</b> · หน้านี้ไม่มี").test(syncOf(TO.r) || ""), syncOf(TO.r));
  var TG = await twoSets({ storedV2: { source: "manual", capitalThb: 10000, holdings: [DEF19[0]], weights: {} } });
  var tgh = syncOf(TG.r) || "";
  t("two sets: the same tickers, another setting differs → the card says the list is the same but other settings differ",
    /gc-warning/.test(tgh) && text(tgh).indexOf("รายชื่อหุ้นตรงกัน แต่ค่าอื่นต่างกัน") >= 0 && tgh.indexOf("หน้านี้มี <b>") < 0, tgh);
  // a send that fails changes nothing and says so; the buttons come back
  var TP = await twoSets({ sdtFail: { put: 500 } });
  var tpBefore = TP.X.store.sdtConfig_v2;
  TP.r.querySelectorAll(".sdt-sync-push")[0].fire("click");
  await settle(5);
  var tph = syncOf(TP.r);
  t("ใช้ชุดของหน้านี้กับทุกเครื่อง that fails (500): this browser's settings are untouched, the warning stays with its buttons, the status line says it failed",
    TP.X.store.sdtConfig_v2 === tpBefore && /gc-warning/.test(tph) && count(tph, /<button[^>]*sdt-sync-(push|adopt)[^>]*disabled/g) === 0 && TP.r.querySelectorAll(".sdt-sync-push").length === 1 &&
      text(tph).indexOf("ส่งไม่สำเร็จ") >= 0, tph);
  // a copy that cannot be read when ใช้ชุดนั้นแทน is pressed changes nothing either
  var TR2 = await twoSets();
  TR2.X.sd.fail.get = 401;
  TR2.r.querySelectorAll(".sdt-sync-adopt")[0].fire("click");
  await settle(5);
  var tr2h = syncOf(TR2.r);
  t("ใช้ชุดนั้นแทน while the copy cannot be read (401): CRWD is still watched here, the warning stays, the status line says why",
    TR2.X.P.loadConfig().tickers.indexOf("CRWD") === 19 && /gc-warning/.test(tr2h) && /role="status"[^>]*>[^<]*\S/.test(tr2h) && text(tr2h).indexOf("อ่านค่าตั้งบนเซิร์ฟเวอร์ไม่ได้") >= 0, tr2h);
  // a save on this page makes its settings the newest: they go up as before, and the warning goes — the two are the same now
  var TV = await twoSets();
  TV.X.P.saveConfig(Object.assign(TV.X.P.loadConfig(), { source: "pm" }));
  await settle(1700);
  t("two sets: a setting changed on this page → its settings are the newest, go up as before, and the warning goes",
    TV.X.sd.puts.length === 1 && TV.X.sd.puts[0].config.tickers.indexOf("CRWD") === 19 && syncOf(TV.r) === "", { puts: TV.X.sd.puts.length, html: syncOf(TV.r) });
  t("stylesheet (2026-12-18): the two-sets card's buttons sit in a wrapping row and are ≥ 36px",
    ruleWith(css, ".sdt-sync-acts", /flex-wrap:\s*wrap/) && ruleWith(css, ".sdt-sync-btn", /min-height:\s*36px/));

  // ---- 2026-12-18 · the user: "ให้เพิ่ม บันทึกว่าไม่ทำ ด้วย เผื่ออยากจะถือ หรือ อยากจะไม่ทำตามกฎ อะไรก็ว่ากันไป" — picked (ก):
  // the card steps aside (a short line under the signals, with a way back), its alert goes from /home and the menu, until
  // the signal changes · kept as a Decision Journal entry (ถือต่อ / ไม่ทำอะไร) so the journal follows the price after it
  console.log("== 2026-12-18: บันทึกว่าไม่ทำ ==");
  function skSig(r, tk) { var h = resultsOf(r), i = h.indexOf('id="sdtSig-' + tk + '"'); if (i < 0) return ""; return h.slice(h.lastIndexOf("<div", i), h.indexOf("</div>", h.indexOf("sdt-sig-why", i))); }
  function skLine(r) { var h = resultsOf(r), i = h.indexOf('class="sdt-sig-skipped"'); return i < 0 ? "" : h.slice(i, h.indexOf("</div>", i)); }
  var MSER = null;
  var SK = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW }), rsk0 = new Root();
  SK.doc.rootEl = rsk0;
  await SK.P.load(rsk0);
  await tick();
  MSER = SK.ctx.Model8Rules.indicatorsOf(SK.ST.cleanSeries(demoSeries("META"), Date.parse(TJ_NOW)));
  var META_SINCE = MSER.runs.sell.since, META_DATE = MSER.date, META_CLOSE = MSER.close;
  t("every signal tile carries บันทึกว่าไม่ทำ next to บันทึกว่าทำแล้ว (META SELL · SHOP BUY) — no ฿ in its label",
    ["META", "SHOP"].every(function (tk) { var b = pick(rsk0, ".sdt-sig-skip", "data-skip", tk); return !!b && b.getAttribute("aria-label") === "บันทึกว่าไม่ทำ " + tk; }) &&
      rsk0.querySelectorAll(".sdt-sig-skip").length === rsk0.querySelectorAll(".sdt-sig-log").length && noBahtAttr(resultsOf(rsk0)));
  pick(rsk0, ".sdt-sig-skip", "data-skip", "META").fire("click");
  var skf = formOf(rsk0);
  t("บันทึกว่าไม่ทำ on META → a short form in the trades form's slot: which signal (SELL · since its first day · the close) · reasons to tap (อยากถือต่อ …) · a note · what will happen",
    /id="sdtSkipForm"/.test(skf) && /บันทึกว่าไม่ทำ/.test(skf) && /<b>META<\/b>/.test(skf) && /SELL/.test(skf) && skf.indexOf("ตั้งแต่ราคาปิด") > 0 &&
      rsk0.querySelectorAll(".sdt-skf-why").length >= 3 && !!pick(rsk0, ".sdt-skf-why", "data-why", "keep") && !pick(rsk0, ".sdt-skf-why", "data-why", "cash") && !!rsk0.querySelector("#sdtSkNote") &&
      /การ์ดของ META จะหลบไปจนกว่าสัญญาณจะเปลี่ยน/.test(text(skf)) && /Decision Journal/.test(skf) && noBahtAttr(skf) && !/฿/.test(skf), text(skf).slice(0, 600));
  // final review M1 (re-graded): the skip freezes Model 8's judgment (judge8) — the note must say so, not 7C
  t("…the note says the journal keeps what Model 8 says today (never 7C)", /พร้อมสิ่งที่ Model 8 บอกวันนี้/.test(text(skf)) && !/7C/.test(text(skf)), text(skf).slice(0, 600));
  t("…the keyboard goes to the note · the trades card's + บันทึกไม้ steps aside while it is open", focused && focused.attrs.id === "sdtSkNote" && !rsk0.querySelector(".sdt-tr-new"));
  pick(rsk0, ".sdt-skf-why", "data-why", "keep").fire("click");
  t("…a reason tapped is marked (aria-pressed) — one at a time", pick(rsk0, ".sdt-skf-why", "data-why", "keep").getAttribute("aria-pressed") === "true");
  rsk0.querySelector("#sdtSkNote").value = "  รองบ  ";
  rsk0.querySelector(".sdt-skf-save").fire("click");
  await tick();
  var sput = SK.jr.puts[0] || { entries: [], trades: [] }, sk = sput.entries.filter(function (e) { return e.source === "sdt"; })[0];
  t("บันทึก → the journal read fresh, merged, PUT whole, read again (1 PUT): the other entry, every trade and haLaunchedAt untouched",
    SK.jr.puts.length === 1 && sput.haLaunchedAt === "2026-11-16" && sput.entries.length === 2 && sput.entries.some(function (e) { return same(e, J_ENTRY); }) && sput.trades.length === 5, [SK.jr.puts.length, sput.entries.length]);
  t("…the new entry: META today (New York) · ถือต่อ with the reason as its plan · no view guessed (ไม่แน่ใจ · 30 วัน) · tagged sdt with the signal it answers { SELL, since, date, close }",
    !!sk && /^e_/.test(sk.id) && sk.date === TODAY && sk.symbol === "META" && sk.action.kind === "hold" && sk.action.plan === "อยากถือต่อ · รองบ" && same(sk.action.tradeIds, []) &&
      sk.view.direction === "unsure" && sk.view.horizonDays === 30 && sk.signal.kind === "SELL" && sk.signal.since === META_SINCE && sk.signal.date === META_DATE && sk.signal.close === META_CLOSE &&
      sk.deletedAt === null && sk.review.reviewedAt === null, sk);
  t("…Model 8's judgment of that day (2026-12-29: was Model 7C's), frozen like the journal's own (model m8 · in the list · state sell) — so the journal follows the price after it and never judges it again",
    !!sk && sk.rules.model === "m8" && sk.rules.inList === true && sk.rules.state === "sell" && sk.rules.close === META_CLOSE && !("ok" in sk.rules) && !("blocked" in sk.rules) &&
      sk.verdict.model === "m8" && sk.verdict.rulesSay === "sell" && /เหตุการณ์|สัญญาณ SELL/.test(sk.context.event), sk && { rules: sk.rules, verdict: sk.verdict, ev: sk.context.event });
  var rsk = resultsOf(rsk0);
  t("…META's tile steps aside: the sell side has no META · the line under the signals names it — SELL · ถือต่อ · the reason — with a way back",
    skSig(rsk0, "META") === "" && !!skSig(rsk0, "SHOP") && /บันทึกว่าไม่ทำ/.test(skLine(rsk0)) && /<b>META<\/b>/.test(skLine(rsk0)) && /อยากถือต่อ · รองบ/.test(skLine(rsk0)) &&
      !!pick(rsk0, ".sdt-sig-unskip", "data-unskip", sk && sk.id) && /สัญญาณเปลี่ยน/.test(text(skLine(rsk0))), text(skLine(rsk0)).slice(0, 400));
  t("…kept for every page (sdtSkips_v1: META SELL since its first day) · the form closed · the trades card says it was saved", (function () {
    var k = JSON.parse(SK.store.sdtSkips_v1 || "null"); return !!k && k.items.length === 1 && k.items[0].ticker === "META" && k.items[0].kind === "SELL" && k.items[0].since === META_SINCE && k.items[0].pending === false;
  })() && formOf(rsk0) === "" && /บันทึกว่าไม่ทำ META แล้ว/.test(trOf(rsk0)), SK.store.sdtSkips_v1);
  var keptAl = JSON.parse(SK.store.sdtAlerts_v1 || "null");
  t("…META's alert, if it is one, is kept as found but read no more (the banner · /home · the menu)",
    !!keptAl && SK.S.readAlerts().every(function (a) { return a.ticker !== "META"; }) && (keptAl.items.some(function (a) { return a.ticker === "META"; }) ? SK.S.readAlerts().length === keptAl.items.length - 1 : true));
  // a redraw (a scan, a weight typed) keeps it aside
  await SK.P.load(rsk0);
  await tick();
  t("a new scan of the same closes → META stays aside (the same run)", skSig(rsk0, "META") === "" && /<b>META<\/b>/.test(skLine(rsk0)));
  // seen in the preview: "ไม่มีสัญญาณขาย" under ขาย / ลด while the summary and the table still say SELL META — there is one,
  // set aside: the side says nothing is left to decide on it
  t("…the sell side, its one signal aside, says nothing is left to decide there — not that there is no sell signal · the buy side keeps its tiles",
    /data-side="sell"[^]*?<p class="sdt-sig-none">ไม่มีสัญญาณขายที่ยังต้องตัดสินใจ/.test(resultsOf(rsk0)) && resultsOf(rsk0).indexOf('<p class="sdt-sig-none">ไม่มีสัญญาณขาย</p>') < 0 && !!skSig(rsk0, "SHOP"),
    (resultsOf(rsk0).match(/data-side="sell"[^]*?<\/p>/) || [""])[0].slice(0, 300));

  // the way back: tapped once it asks, twice it deletes the entry (the journal's tombstone) and the card is back
  pick(rsk0, ".sdt-sig-unskip", "data-unskip", sk.id).fire("click");
  t("เอากลับมา tapped once → it asks (nothing sent)", SK.jr.puts.length === 1 && pick(rsk0, ".sdt-sig-unskip", "data-unskip", sk.id).textContent === "กดอีกครั้งเพื่อเอาการ์ดกลับมา");
  pick(rsk0, ".sdt-sig-unskip", "data-unskip", sk.id).fire("click");
  await tick();
  var tput = SK.jr.puts[1] || { entries: [] }, tomb = tput.entries.filter(function (e) { return e.id === sk.id; })[0];
  t("…twice → the entry is deleted as the journal deletes (a tombstone: id · date · symbol · stamps only) · META's tile is back · no skip kept",
    SK.jr.puts.length === 2 && !!tomb && !!tomb.deletedAt && !("signal" in tomb) && !("source" in tomb) && !!skSig(rsk0, "META") && skLine(rsk0) === "" &&
      JSON.parse(SK.store.sdtSkips_v1).items.length === 0, tomb);

  // the journal already holds a skip of this run (another device, an earlier visit) → aside from the first draw after the read
  var SKE = skipEntryOf("e_skpre001", "META", "SELL", META_SINCE);
  // barDate = the latest close the user saw when skipping (signal.date) — 12-14, META's latest here, unless said
  function skipEntryOf(id, tk, kind, since, barDate) {
    return { id: id, createdAt: "2026-12-15T02:00:00.000Z", updatedAt: "2026-12-15T02:00:00.000Z", deletedAt: null, date: "2026-12-15", symbol: tk, label: "",
      context: { event: "", feelings: [], note: "" }, view: { direction: "unsure", horizonDays: 30 }, action: { kind: kind === "BUY" ? "none" : "hold", plan: "รอดูอีกสักวันสองวัน", tradeIds: [] },
      rules: { model: "m7c", state: "sell" }, verdict: { model: "m7c", compliance: "n/a" }, review: { reviewedAt: null, selfVerdict: null, lesson: "" }, source: "sdt", signal: { kind: kind, since: since, date: barDate || "2026-12-14", close: 100 } };
  }
  var SP = page({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "x", entries: [SKE], trades: [] }, now: TJ_NOW }), rsk1 = new Root();
  SP.doc.rootEl = rsk1;
  await SP.P.load(rsk1);
  await tick();
  t("a skip already in the journal → after the read, META is aside and the list is kept (nothing written to the server)",
    skSig(rsk1, "META") === "" && /รอดูอีกสักวันสองวัน/.test(skLine(rsk1)) && SP.jr.puts.length === 0 && JSON.parse(SP.store.sdtSkips_v1).items[0].id === "e_skpre001");
  // an earlier run: begun 01-05, skipped on its close of 01-09 — today's run began after that (the fixture once paired a January
  // first day with a December close: a run in force on 12-14 since 01-05 would BE today's run)
  var SKO = page({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "x", entries: [skipEntryOf("e_skold001", "META", "SELL", "2026-01-05", "2026-01-09")], trades: [] }, now: TJ_NOW }), rsk2 = new Root();
  SKO.doc.rootEl = rsk2;
  await SKO.P.load(rsk2);
  await tick();
  t("a skip of an earlier run of META SELL (another first day) does not hide today's signal — a new run is a new signal", !!skSig(rsk2, "META") && skLine(rsk2) === "");
  // independent review C1: a run longer than the scan's judged bars (~90 of ~289) is cut at its first bar with SMA 200 — that
  // first day moves on with every scan. The skip was made when the window showed an earlier first day (09-01); today's scan
  // shows META_SINCE. The run was in force on the close the user saw (12-14) → the same run: still aside.
  var SKW = page({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "x", entries: [skipEntryOf("e_skwin01", "META", "SELL", "2026-09-01")], trades: [] }, now: TJ_NOW }), rskw = new Root();
  SKW.doc.rootEl = rskw;
  await SKW.P.load(rskw);
  await tick();
  t("C1: the same run, its first day seen earlier in an older window (09-01 → " + META_SINCE + ") → META stays aside, named in the list",
    skSig(rskw, "META") === "" && /<b>META<\/b>/.test(skLine(rskw)) && !!pick(rskw, ".sdt-sig-unskip", "data-unskip", "e_skwin01"), [META_SINCE, text(skLine(rskw)).slice(0, 200)]);
  // …but a skip made on a close this scan has not reached (another device scanned later) cannot be matched by date — only the
  // same first day would do
  var SKL = page({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "x", entries: [skipEntryOf("e_sklate1", "META", "SELL", "2026-12-15", "2026-12-16")], trades: [] }, now: TJ_NOW }), rskl = new Root();
  SKL.doc.rootEl = rskl;
  await SKL.P.load(rskl);
  await tick();
  t("…a skip of a run begun after this scan's latest close (another device, a later scan) does not hide this scan's META", !!skSig(rskl, "META") && skLine(rskl) === "");
  function entrySince(tk) { return SK.ctx.Model8Rules.indicatorsOf(SK.ST.cleanSeries(demoSeries(tk), Date.parse(TJ_NOW))).runs.entry.since; }
  var SA = page({ series: demoSeries, storedV2: MANUAL, journal: { v: 1, updatedAt: "x", entries: [SKE, skipEntryOf("e_skshop1", "SHOP", "BUY", entrySince("SHOP")), skipEntryOf("e_sknvda1", "NVDA", "BUY", entrySince("NVDA"))], trades: [] }, now: TJ_NOW }), rsk3 = new Root();
  SA.doc.rootEl = rsk3;
  await SA.P.load(rsk3);
  await tick();
  t("every signal skipped (META SELL · SHOP and NVDA BUY) → the signals card is calm (nothing left to decide), the three skipped named under it",
    !skSig(rsk3, "META") && !skSig(rsk3, "SHOP") && !skSig(rsk3, "NVDA") && !rsk3.querySelector(".sdt-sig-skip") &&
    /ไม่มีสัญญาณที่ยังต้องตัดสินใจ/.test(resultsOf(rsk3)) && ["META", "SHOP", "NVDA"].every(function (tk) { return skLine(rsk3).indexOf("<b>" + tk + "</b>") >= 0; }) && /ไม่ซื้อ/.test(skLine(rsk3)), text(resultsOf(rsk3)).slice(0, 300));

  // offline: kept in this browser (its own queue), aside at once, said not on the server yet — sent by ส่งอีกครั้ง
  var SF = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW, journalFail: { put: "throw" } }), rsk4 = new Root();
  SF.doc.rootEl = rsk4;
  await SF.P.load(rsk4);
  await tick();
  pick(rsk4, ".sdt-sig-skip", "data-skip", "SHOP").fire("click");
  t("SHOP (BUY) → the reasons are a buy's (ไม่มีเงิน …), not อยากถือต่อ", !!pick(rsk4, ".sdt-skf-why", "data-why", "cash") && !pick(rsk4, ".sdt-skf-why", "data-why", "keep"));
  rsk4.querySelector(".sdt-skf-save").fire("click");
  await tick();
  var qd = JSON.parse(SF.store.sdtJournalPendingEntries_v1 || "[]");
  t("nothing tapped or typed is fine (the reason is not required) · offline → the entry waits in this browser's queue (ไม่ซื้อ = ไม่ทำอะไร) · SHOP is aside at once, marked not on the server yet",
    qd.length === 1 && qd[0].symbol === "SHOP" && qd[0].action.kind === "none" && qd[0].action.plan === "" && skSig(rsk4, "SHOP") === "" && /ยังไม่ถึงเซิร์ฟเวอร์/.test(skLine(rsk4)) &&
      /ยังไม่ถึงเซิร์ฟเวอร์[^<]*1 บันทึกว่าไม่ทำ/.test(trOf(rsk4)) && JSON.parse(SF.store.sdtSkips_v1).items[0].pending === true, [qd.length, text(trOf(rsk4)).slice(0, 300)]);
  SF.jr.fail = {};
  rsk4.querySelector(".sdt-tr-retry").fire("click");
  await tick();
  t("ส่งอีกครั้ง once the server answers → sent (the PUT has it), the queue is empty, the mark goes",
    SF.jr.puts.length === 1 && SF.jr.puts[0].entries.some(function (e) { return e.id === qd[0].id && e.source === "sdt"; }) && SF.store.sdtJournalPendingEntries_v1 === "[]" &&
      !/ยังไม่ถึงเซิร์ฟเวอร์/.test(skLine(rsk4)) && JSON.parse(SF.store.sdtSkips_v1).items[0].pending === false, [SF.jr.puts.length, SF.store.sdtJournalPendingEntries_v1]);

  // the lock hides money — a skip carries none: the button works, the form shows no baht or share count
  var SL = page({ series: demoSeries, storedV2: MANUAL, journal: JDOC, now: TJ_NOW, locked: true }), rsk5 = new Root();
  SL.doc.rootEl = rsk5;
  await SL.P.load(rsk5);
  await tick();
  pick(rsk5, ".sdt-sig-skip", "data-skip", "META").fire("click");
  t("locked: บันทึกว่าไม่ทำ still opens its form (nothing in it to hide)", /id="sdtSkipForm"/.test(formOf(rsk5)) && !/฿|XXX/.test(formOf(rsk5)));
  t("stylesheet: the two buttons of a tile sit in a wrapping row · the skipped line is styled", ruleWith(css, ".sdt-sig-acts", /flex-wrap:\s*wrap/) && ruleWith(css, ".sdt-sig-skipped", /./));
  // seen in the preview (2026-12-18): a border a shade lighter was all that marked the reason picked — it must fill like
  // every other pressed toggle of this page (the holdings ✓ PLTR, the source, the table filter)
  t("stylesheet: the reason picked fills like the page's other pressed toggles (--sdt-on-bg / --sdt-on-ink)",
    ruleWith(css, '.sdt-skf-why[aria-pressed="true"]', /background:\s*var\(--sdt-on-bg\)/) && ruleWith(css, '.sdt-skf-why[aria-pressed="true"]', /color:\s*var\(--sdt-on-ink\)/));

  // ---- 2026-12-18 · the user: "ต้องการให้มีสัญาณ model7C กับ BTCUSD กับ ETHUSD ด้วย แต่เนื่อยงจากไม่ใช่หุ้น" — picked:
  // signal only (no %, no money, no size) · daily bars every day. A card of its own under the signals block; its alerts
  // join the banner (and the menu, /home) on calendar days.
  console.log("== 2026-12-18: BTC + ETH — signal only (Model 9 since 2027-01-01) ==");
  var CX_SELL1 = function () { return bars(chain(30000, [[287, 50], [1, -12000]])); };      // falls through its SMA 200 on 14 Dec's close → SELL, day 1
  var CX_HOLD = function () { return bars(chain(1000, [[225, 10], [30, -20], [33, 6]])); };  // EMA bull above SMA 200, ROC 63 < 0 → HOLD
  function cxSeries(tk) { return tk === "BTC-USD" ? CX_SELL1() : tk === "ETH-USD" ? CX_HOLD() : demoSeries(tk); }
  var CXCFG = { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR"] };
  function cxOf(root) { var h = resultsOf(root), i = h.indexOf('<section id="sdtCrypto"'); return i < 0 ? "" : h.slice(i, h.indexOf("</section>", i) + 10); }
  function coinOf(html, tk) { var i = html.indexOf('data-coin="' + tk + '"'); return i < 0 ? "" : html.slice(html.lastIndexOf("<div", i), html.indexOf("</div>", i)); }
  function cxAlert(root, tk) { var a = root.querySelector("#sdtAlert").innerHTML, i = a.indexOf('data-alert="' + tk + '"'); return i < 0 ? "" : a.slice(a.lastIndexOf("<a", i), a.indexOf("</a>", i)); }
  var CX = page({ crypto: true, series: cxSeries, storedV2: CXCFG }), rcx = new Root();
  CX.doc.rootEl = rcx;
  await CX.P.load(rcx);
  var NX = page({ series: demoSeries, storedV2: CXCFG }), rnx = new Root();
  NX.doc.rootEl = rnx;
  await NX.P.load(rnx);
  var cxh = cxOf(rcx);
  t("with the crypto module (as the page loads it): one scan = the 19 stocks + BTC-USD + ETH-USD + QQQ, QQQ last (22 requests)",
    CX.calls.length === 22 && CX.calls[19] === "/api/ohlc?symbol=BTC-USD&days=800" && CX.calls[20] === "/api/ohlc?symbol=ETH-USD&days=800" && CX.calls[21] === "/api/ohlc?symbol=QQQ&days=800", CX.calls.slice(-3));
  t("…the stocks' part is the very page without the coins — signals, cards, board and table unchanged; the crypto card is the only addition",
    cxh !== "" && resultsOf(rcx).replace(cxh, "") === resultsOf(rnx), [resultsOf(rcx).length, cxh.length, resultsOf(rnx).length]);
  t("the crypto card sits right under the signals block, before the summary cards: <section id=\"sdtCrypto\">",
    /<section id="sdtCrypto" class="gc-card gc-neutral sdt-card sdt-crypto" aria-label="สัญญาณ Model 9 ของคริปโต">/.test(cxh) &&
      resultsOf(rcx).indexOf("sdt-signals") < resultsOf(rcx).indexOf('id="sdtCrypto"') && resultsOf(rcx).indexOf('id="sdtCrypto"') < resultsOf(rcx).indexOf('class="sdt-summary"'), cxh.slice(0, 300));
  t("…its head: คริปโต · Model 9 — signal only, no money, bars every day — and the close it judged (14 ธ.ค. 2569)",
    /คริปโต · Model 9/.test(cxh) && /สัญญาณอย่างเดียว ไม่คิดเงิน/.test(cxh) && /นับแท่งทุกวัน/.test(cxh) && /จากราคาปิด 14 ธ\.ค\. 2569/.test(cxh), cxh.slice(0, 500));
  var btc = coinOf(cxh, "BTC-USD"), eth = coinOf(cxh, "ETH-USD");
  t("BTC: SELL · its close · new, day 1 of 3 · what it means held (ขายทั้งหมด) and not held (รอ) · why · the three checks",
    /class="sdt-cx sdt-cx-sell" id="sdtCx-BTC-USD" data-coin="BTC-USD"/.test(btc) && /<b class="sdt-cx-tk">BTC<\/b>/.test(btc) && /\$32,350\.00/.test(btc) && /sdt-badge sdt-b-sell">SELL</.test(btc) &&
      /ใหม่ · วันที่ 1 จาก 3/.test(btc) && /ถ้าถืออยู่: <b>ขายทั้งหมด<\/b>/.test(btc) && /ถ้ายังไม่ถือ: <b>รอ<\/b>/.test(btc) && /Close ≤ SMA 200/.test(btc) && /sdt-ck sdt-ck-n">SMA 200 ✗/.test(btc) && /ตั้งแต่ราคาปิด 14 ธ\.ค\./.test(btc), btc);
  t("ETH: HOLD — keep (ถือต่อ), no new entry (ยังไม่เข้าใหม่) · no day chip (HOLD never alerts) · since its first day",
    /class="sdt-cx sdt-cx-hold"/.test(eth) && /sdt-badge sdt-b-hold">HOLD</.test(eth) && /ถ้าถืออยู่: <b>ถือต่อ<\/b>/.test(eth) && /ถ้ายังไม่ถือ: <b>ยังไม่เข้าใหม่<\/b>/.test(eth) && eth.indexOf("วันที่") < 0 && /ตั้งแต่ราคาปิด \d+ /.test(eth) && /ROC 63 วัน ≤ 0/.test(eth), eth);
  t("no baht, no amount, no share count in it — nothing for Privacy Lock to hide (the same card under the lock)",
    !/฿|XXX|จำนวน/.test(cxh) && (function () { CX.lock.on = true; CX.fire("portfolio-privacy-changed"); var l = cxOf(rcx); CX.lock.on = false; CX.fire("portfolio-privacy-changed"); return l === cxh; })());
  var cxi = cxAlert(rcx, "BTC-USD"), cxa = rcx.querySelector("#sdtAlert").innerHTML;
  t("the banner at the top carries BTC: SELL · BTC · คริปโต (no Grade) · วันที่ 1 จาก 3 · links to its tile in the crypto card",
    cxi !== "" && /href="#sdtCx-BTC-USD"/.test(cxi) && /sdt-badge sdt-b-sell">SELL</.test(cxi) && /<b class="sdt-alert-tk">BTC<\/b>/.test(cxi) && /<span class="sdt-alert-g">คริปโต<\/span>/.test(cxi) && cxi.indexOf("Grade") < 0 && /วันที่ 1 จาก 3/.test(cxi) && /เงื่อนไขครบตั้งแต่ราคาปิด 14 ธ\.ค\./.test(cxi), cxa.slice(0, 700));
  t("…its line says the coins' days are calendar days (no amount to tap through to)", /คริปโต 3 วันแรก \(นับทุกวัน\)/.test(cxa), cxa.slice(0, 700));
  var kcx = JSON.parse(CX.store.sdtAlerts_v1);
  t("kept for the menu and /home: the coins' part (cal 7d · label BTC · day 1 · ends 18 Dec 00:00 UTC · cryptoFrom = this scan) beside the stocks'",
    kcx.items.some(function (a) { return a.ticker === "BTC-USD" && a.cal === "7d" && a.label === "BTC" && a.bars === 1 && a.expiresAt === Date.parse("2026-12-18T00:00:00Z") && !("grade" in a); }) &&
      kcx.cryptoFrom === CX.kept("sdt_scan_v1").crypto.scannedAt, kcx);
  t("the scan kept holds the coins' part (sdt_scan_v1.crypto) — the stocks' tickers do not list them",
    !!CX.kept("sdt_scan_v1").crypto && CX.kept("sdt_scan_v1").crypto.series["BTC-USD"].length === 288 && CX.kept("sdt_scan_v1").tickers.indexOf("BTC-USD") < 0);
  CX.clock.now = "2026-12-16T03:00:00.000Z"; CX.fire("portfolio-privacy-changed");
  t("a day later: BTC on day 2 of 3, in its tile and the banner — nothing fetched", /ใหม่ · วันที่ 2 จาก 3/.test(coinOf(cxOf(rcx), "BTC-USD")) && /วันที่ 2 จาก 3/.test(cxAlert(rcx, "BTC-USD")) && CX.calls.length === 22);
  CX.clock.now = "2026-12-18T00:00:00.000Z"; CX.fire("portfolio-privacy-changed");
  t("once day 4's close is final (18 Dec 00:00 UTC): out of the banner, no day chip — the tile stays SELL since 14 ธ.ค.",
    cxAlert(rcx, "BTC-USD") === "" && coinOf(cxOf(rcx), "BTC-USD").indexOf("วันที่") < 0 && /sdt-b-sell">SELL</.test(coinOf(cxOf(rcx), "BTC-USD")) && /ตั้งแต่ราคาปิด 14 ธ\.ค\./.test(coinOf(cxOf(rcx), "BTC-USD")), coinOf(cxOf(rcx), "BTC-USD"));
  CX.clock.now = NOW_ISO; CX.fire("portfolio-privacy-changed");

  var WK = page({ crypto: true, series: function (tk) { return tk === "BTC-USD" ? bars(chain(30000, [[287, 50], [1, -12000]]), "2026-12-18") : tk === "ETH-USD" ? CX_HOLD() : DOWN(); }, storedV2: CXCFG, now: "2026-12-19T03:00:00.000Z" }), rwk = new Root();
  WK.doc.rootEl = rwk;
  await WK.P.load(rwk);
  function wkDay() { var m = /วันที่ (\d) จาก 3/.exec(coinOf(cxOf(rwk), "BTC-USD")); return m ? +m[1] : null; }
  var wd = [wkDay()];
  ["2026-12-20T03:00:00.000Z", "2026-12-21T03:00:00.000Z", "2026-12-22T00:00:00.000Z"].forEach(function (when) { WK.clock.now = when; WK.fire("portfolio-privacy-changed"); wd.push(wkDay()); });
  t("a coin counts the weekend: SELL on Friday 18 Dec's close → Sat day 1 · Sun day 2 · Mon day 3 · Tue 00:00 UTC over", same(wd, [1, 2, 3, null]), wd);

  var PW = page({ crypto: true, series: cxSeries, pm: function () { return new Promise(function () {}); } }), rpw = new Root();
  PW.doc.rootEl = rpw;
  PW.P.load(rpw);   // AI Portfolio Manager never answers — the prices do
  await flushQ();
  t("AI Portfolio Manager not answered yet: the stocks wait (กำลังอ่านหุ้นที่ถือ…) — the crypto card does not (it needs no holdings)",
    /กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…/.test(resultsOf(rpw)) && /sdt-cx-sell/.test(cxOf(rpw)), resultsOf(rpw).slice(0, 400));
  var ER = page({ crypto: true, series: function (tk) { return tk === "BTC-USD" ? CX_SELL1() : tk === "ETH-USD" ? CX_HOLD() : undefined; }, storedV2: CXCFG }), rer = new Root();
  ER.doc.rootEl = rer;
  await ER.P.load(rer);
  t("no stock price at all: the error card — and the crypto card under it, the coins having come", /sdt-err/.test(resultsOf(rer)) && /sdt-cx-sell/.test(cxOf(rer)), resultsOf(rer).slice(0, 400));

  var OK0 = page({ crypto: true, series: cxSeries, storedV2: CXCFG, big: { sdt_scan_v1: KEPT_SCAN } }), rok = new Root();
  OK0.doc.rootEl = rok;
  await OK0.P.open(rok);
  t("opened with a scan kept from before the coins (no crypto part): the card says so and how to get them — nothing fetched",
    OK0.calls.length === 0 && /sdt-cx-empty/.test(cxOf(rok)) && /ผลสแกนที่จำไว้ยังไม่มี BTC \/ ETH/.test(cxOf(rok)) && /<button type="button" class="gc-btn sdt-retry">Refresh \/ Scan Signals<\/button>/.test(cxOf(rok)), cxOf(rok));
  rok.querySelectorAll(".sdt-retry")[0].fire("click");
  await OK0.P.load(rok);
  t("…its button scans: 22 requests, the card filled", OK0.calls.length === 22 && /sdt-cx-sell/.test(cxOf(rok)) && /sdt-cx-hold/.test(cxOf(rok)), OK0.calls.length);
  var OK1 = page({ crypto: true, series: cxSeries, storedV2: CXCFG, big: { sdt_scan_v1: CX.kept("sdt_scan_v1") } }), rok1 = new Root();
  OK1.doc.rootEl = rok1;
  await OK1.P.open(rok1);
  t("…a scan kept with the coins: the card is drawn at once from it — nothing fetched", OK1.calls.length === 0 && /sdt-cx-sell/.test(cxOf(rok1)) && /sdt-cx-hold/.test(cxOf(rok1)));

  var SB = page({ crypto: true, series: function (tk) { return tk === "BTC-USD" ? bars(chain(30000, [[288, 50]]), "2026-12-13") : tk === "ETH-USD" ? undefined : demoSeries(tk); }, storedV2: CXCFG }), rsb = new Root();
  SB.doc.rootEl = rsb;
  await SB.P.load(rsb);
  t("a coin whose latest close is behind (13 Dec, fetched 15 Dec 03:00 UTC when 14 Dec's is final): said on its tile",
    /ยังไม่มีราคาปิด 14 ธ\.ค\. จากแหล่งข้อมูล — ใช้ราคาปิด 13 ธ\.ค\./.test(coinOf(cxOf(rsb), "BTC-USD")), coinOf(cxOf(rsb), "BTC-USD"));
  t("a coin that brought nothing (ETH, nothing kept): its tile says no price data · the card names it", /ไม่มีข้อมูลราคา/.test(coinOf(cxOf(rsb), "ETH-USD")) && /ดึงราคา ETH รอบนี้ไม่ได้/.test(cxOf(rsb)), cxOf(rsb));
  // final review I2 follow-up: both coins failed and nothing kept — the part now records the attempt (tried), so the card
  // says the fetch failed this time, not that the kept scan predates the coins
  var BF = page({ crypto: true, series: function (tk) { return tk === "BTC-USD" || tk === "ETH-USD" ? undefined : demoSeries(tk); }, storedV2: CXCFG }), rbf = new Root();
  BF.doc.rootEl = rbf;
  await BF.P.load(rbf);
  t("both coins failed, nothing kept: the empty card says BTC / ETH could not be fetched this time (not 'kept scan has none') · retry button",
    /sdt-cx-empty/.test(cxOf(rbf)) && /ดึงราคา BTC \/ ETH รอบนี้ไม่ได้/.test(cxOf(rbf)) && !/ผลสแกนที่จำไว้ยังไม่มี/.test(cxOf(rbf)) && /sdt-retry/.test(cxOf(rbf)), cxOf(rbf));

  var nf = rcx.querySelector("#sdtNewTicker");
  nf.value = "btc-usd"; rcx.querySelector(".sdt-t-add").fire("click");
  var am = rcx.querySelector("#sdtTkMsg");
  t("the stock editor turns a coin away with the reason · nothing saved", !!am && am.textContent === "BTC-USD เป็นคริปโต — สัญญาณอยู่ในการ์ดคริปโตแล้ว ไม่ติดตามเป็นหุ้น" && (CX.saved().tickers || []).indexOf("BTC-USD") < 0, am && am.textContent);

  // another tab (or /signals) fetched the coins later: its newer cryptoFrom → this tab takes the coins' part kept
  var later = JSON.parse(JSON.stringify(CX.kept("sdt_scan_v1")));
  later.crypto.scannedAt += 3600e3; later.crypto.series["ETH-USD"] = later.crypto.series["BTC-USD"];
  CX.big.sdt_scan_v1 = JSON.stringify(later);
  var alNow = JSON.parse(CX.store.sdtAlerts_v1);
  alNow.cryptoFrom = later.crypto.scannedAt;
  CX.store.sdtAlerts_v1 = JSON.stringify(alNow);
  CX.fireWin("storage", { key: "sdtAlerts_v1", newValue: CX.store.sdtAlerts_v1 });
  await flushQ();
  t("another tab kept newer coins (cryptoFrom newer): this tab takes them up — ETH now SELL like BTC · nothing fetched", /sdt-cx-sell/.test(coinOf(cxOf(rcx), "ETH-USD")) && CX.calls.length === 22, coinOf(cxOf(rcx), "ETH-USD"));

  t("the rules card: a paragraph for the coins — Model 9 on the coin's daily bars, every day · signal only · 3 calendar days",
    /<li><b>คริปโต \(BTC · ETH\) — Model 9:<\/b>/.test(rcx.innerHTML) && /สัญญาณอย่างเดียว/.test(rcx.innerHTML.slice(rcx.innerHTML.indexOf("คริปโต (BTC · ETH)"))) && /วันปฏิทิน/.test(rcx.innerHTML));
  t("…no phrase the site bans (EMA12/26 · SMA200 · กฎ 1–3) on the page or in the card", !/EMA12\/26 · SMA200/.test(rcx.innerHTML + cxh) && !/กฎ [123]/.test(rcx.innerHTML + cxh));
  t("stylesheet: the crypto card's tiles laid out side by side, coloured by zone (sell · reduce · buy · hold)",
    ruleWith(css, ".sdt-cx-list", /display:\s*(grid|flex)/) && ruleWith(css, ".sdt-cx-sell", /--sdt-sell/) && ruleWith(css, ".sdt-cx-reduce", /--sdt-reduce/) && ruleWith(css, ".sdt-cx-buy", /--sdt-buy/) && ruleWith(css, ".sdt-cx-hold", /--sdt-hold/));

  // ---- 2027-01-01 · Model 9 replaces 7C for the coins (the user: "เพิ่ม model9 สำหรับ btc eth เป็นแบบ ข้อ 1 แล้วให้ btc กับ eth
  // ใช้ model9 แทนไปเลย"): EMA 12 <= EMA 26 sells it all, above SMA 200 too · no REDUCE · BUY has no "cut before" line
  console.log("== 2027-01-01: Model 9 on the crypto card ==");
  var CX9_EMA = function () { return bars(chain(1000, [[258, 10], [30, -20]])); };   // EMA 12 under EMA 26, still above SMA 200
  var CX9_UP = function () { return bars(chain(1000, [[288, 10]])); };               // all three → BUY
  var M9 = page({ crypto: true, series: function (tk) { return tk === "BTC-USD" ? CX9_EMA() : tk === "ETH-USD" ? CX9_UP() : demoSeries(tk); }, storedV2: CXCFG }), r9 = new Root();
  M9.doc.rootEl = r9;
  await M9.P.load(r9);
  var c9 = cxOf(r9), b9 = coinOf(c9, "BTC-USD"), e9 = coinOf(c9, "ETH-USD");
  t("EMA 12 ≤ EMA 26 above SMA 200: SELL (not REDUCE) · held: ขายทั้งหมด · why names the EMA test only · SMA 200 ✓",
    /class="sdt-cx sdt-cx-sell"/.test(b9) && /sdt-badge sdt-b-sell">SELL</.test(b9) && /ถ้าถืออยู่: <b>ขายทั้งหมด<\/b>/.test(b9) && /EMA 12 ≤ EMA 26/.test(b9) && b9.indexOf("Close ≤ SMA 200") < 0 &&
      /sdt-ck sdt-ck-y">SMA 200 ✓/.test(b9) && b9.indexOf("REDUCE") < 0 && b9.indexOf("ครึ่ง") < 0, b9);
  t("…under SMA 200 with EMA 12 ≤ EMA 26 too (the first card's BTC): why names both tests", /EMA 12 ≤ EMA 26 · Close ≤ SMA 200/.test(btc), btc);
  t("BUY: ถ้ายังไม่ถือ ซื้อ · ถ้าถืออยู่ ถือต่อ — no ถ้าเคยลดไว้ (Model 9 never cuts to half)",
    /sdt-b-buy">BUY</.test(e9) && /ถ้ายังไม่ถือ: <b>ซื้อ<\/b>/.test(e9) && /ถ้าถืออยู่: <b>ถือต่อ<\/b>/.test(e9) && e9.indexOf("ถ้าเคยลดไว้") < 0 && e9.indexOf("เติมกลับ") < 0, e9);
  t("the crypto card never says Model 7C", c9.indexOf("7C") < 0 && cxh.indexOf("7C") < 0, c9.slice(0, 300));
  var rules9 = r9.innerHTML.slice(r9.innerHTML.indexOf("<li><b>คริปโต (BTC · ETH)"));
  rules9 = rules9.slice(0, rules9.indexOf("</li>"));
  t("the rules card: Model 8's line says the coins use Model 9 · the coins' paragraph: SELL when Close ≤ SMA 200 or EMA 12 ≤ EMA 26 · no ลด 50% · under SMA 200 no buy",
    /คริปโตใช้ Model 9/.test(r9.innerHTML) && r9.innerHTML.indexOf("คริปโตยังใช้ Model 7C") < 0 && /Close ≤ SMA 200 หรือ EMA 12 ≤ EMA 26/.test(rules9) && /ไม่มีลด 50%/.test(rules9) &&
      rules9.indexOf("7C") < 0 && rules9.indexOf("REDUCE") < 0 && /ใต้ SMA 200/.test(rules9), rules9);
  // Review Focus 3: a scan kept in this browser before the switch (its coins' part) is judged by Model 9 the moment the page opens
  var K9 = page({ crypto: true, series: cxSeries, storedV2: CXCFG, big: { sdt_scan_v1: M9.kept("sdt_scan_v1") } }), rk9 = new Root();
  K9.doc.rootEl = rk9;
  await K9.P.open(rk9);
  t("a scan kept from before (its coins' part) opens as Model 9 at once — BTC SELL (EMA) · nothing fetched",
    K9.calls.length === 0 && /sdt-cx-sell/.test(coinOf(cxOf(rk9), "BTC-USD")) && /EMA 12 ≤ EMA 26/.test(coinOf(cxOf(rk9), "BTC-USD")), K9.calls);

  console.log("== 2026-12-19: พอร์ตจริง vs พอร์ตตามระบบ — the card on the page ==");
  function vsOf(r) { var b = r.querySelector("#sdtVs"); return b ? b.innerHTML : ""; }
  function vsWhy(r) { var w = r.querySelector(".sdt-vs-why"); return w ? w.textContent : ""; }
  function vsStart(r) { return r.querySelector(".sdt-vs-start"); }
  // without the card's two files: the page as before — no slot, no request of its own, and AI Portfolio Manager is not
  // read when the holdings are typed by hand
  var VN = page({ series: demoSeries, pm: PM_OK, storedV2: MANUAL }), rvn = new Root();
  VN.doc.rootEl = rvn;
  await VN.P.open(rvn);
  await flushQ();
  t("without system-trading-port.js + system-daily-trading-vs.js: no #sdtVs slot · no ?doc=sdtport request · no ECB range · กรอกเอง reads nothing of AI Portfolio Manager",
    rvn.innerHTML.indexOf('id="sdtVs"') < 0 && VN.vp.gets === 0 && VN.vsFx.length === 0 && VN.pmCalls.length === 0, { gets: VN.vp.gets, pm: VN.pmCalls });

  // with them, AI Portfolio Manager as the source · the demo world first (CBRS cannot be fetched · NVDA's closes stop on
  // 10 ธ.ค.), then every ticker with a close on 14 ธ.ค.
  var vsWorld = { full: false };
  var VS = page({ vs: true, series: function (tk) { return !vsWorld.full ? demoSeries(tk) : tk === "CBRS" ? DOWN() : tk === "NVDA" ? up(1) : demoSeries(tk); }, pm: PM_OK }), rvs = new Root();
  VS.doc.rootEl = rvs;
  await VS.P.open(rvs);
  await flushQ();
  t("with them: #sdtVs + #sdtVsForm sit right after the trades card's form, before the rules card",
    /<div id="sdtTrForm"><\/div><div id="sdtVs"><\/div><div id="sdtVsForm"><\/div><details class="gc-card gc-neutral sdt-card sdt-rules">/.test(rvs.innerHTML), rvs.innerHTML.slice(0, 400));
  t("…opening reads the card's document once (GET) · writes nothing · fetches no price", VS.vp.gets === 1 && VS.vp.puts.length === 0 && VS.calls.length === 0, { gets: VS.vp.gets, puts: VS.vp.puts.length, calls: VS.calls });
  t("…no scan kept in this browser: the card's start waits for one (กด Refresh / Scan Signals ก่อน)",
    /sdt-vs/.test(vsOf(rvs)) && !!vsStart(rvs) && vsStart(rvs).disabled && vsWhy(rvs) === "กด Refresh / Scan Signals ก่อน", text(vsOf(rvs)));
  await VS.P.load(rvs);
  await flushQ();
  t("after Refresh / Scan Signals (AI Portfolio Manager read on this visit): the start is open", !!vsStart(rvs) && !vsStart(rvs).disabled && vsWhy(rvs) === "", text(vsOf(rvs)));
  var vsExtra = VS.calls.slice(20).map(function (u) { return decodeURIComponent(/symbol=([^&]+)/.exec(u)[1]); }).sort();
  t("…the scan's 20 requests, then the card fetched the held stocks the scan does not watch (QQQM · SGOV) — none the scan has",
    VS.calls.length === 22 && same(vsExtra, ["QQQM", "SGOV"]), VS.calls.slice(20));
  t("…AI Portfolio Manager is still only read (no ?doc=sdtport among its calls · every call a GET)",
    VS.pmCalls.every(function (u) { return u.indexOf("sdtport") < 0; }) && VS.pmOpts.every(function (op) { return !op || !op.method || op.method === "GET"; }), VS.pmCalls);

  // locked: the card says so and its start is shut — unlocked, open again
  VS.lock.on = true; VS.fire("portfolio-privacy-changed");
  t("Privacy Lock on: the card says ปลดล็อกก่อน and the start is shut", /ปลดล็อกก่อน/.test(text(vsOf(rvs))) && vsStart(rvs).disabled, text(vsOf(rvs)));
  VS.lock.on = false; VS.fire("portfolio-privacy-changed");
  t("…unlocked: the start is open again", !vsStart(rvs).disabled, text(vsOf(rvs)));

  // the start, from the page: D0 = the scan's latest close · the settings the page judges with · PM's holdings
  vsStart(rvs).fire("click");
  await flushQ();
  var vform = rvs.querySelector("#sdtVsForm").innerHTML;
  t("start, tap 1: the confirmation lists AI Portfolio Manager's holdings (META · PLTR · QQQM · SGOV as cash) with its cash (฿2,000,000)",
    /META/.test(vform) && /PLTR/.test(vform) && /QQQM/.test(vform) && /SGOV/.test(vform) && /นับเป็นเงินสด/.test(text(vform)) && rvs.querySelector("#sdtVsCash").value === "2000000", text(vform));
  rvs.querySelector(".sdt-vs-go").fire("click");
  await flushQ();
  t("…tap 2 while a watched ticker could not be fetched (CBRS) and another's closes stop early (NVDA): nothing sent — the form names the first one in watchlist order it waits on (final review I3)",
    VS.vp.puts.length === 0 && (rvs.querySelector("#sdtVsMsg") || {}).textContent === "ยังบันทึกวันเริ่มไม่ได้ — รอราคาของ NVDA ก่อนบันทึกวันที่ 14 ธ.ค. — กด Refresh / Scan Signals", (rvs.querySelector("#sdtVsMsg") || {}).textContent);
  vsWorld.full = true;
  await VS.P.load(rvs);
  await flushQ();
  rvs.querySelector(".sdt-vs-go").fire("click");
  await flushQ();
  var vput = VS.vp.puts[0];
  t("…scanned again with every close in, tap 2 once more: one PUT of a run starting on the scan's latest close (14 ธ.ค.) — the ECB range asked",
    VS.vp.puts.length === 1 && !!vput.run && vput.run.d0 === "2026-12-14" && VS.vsFx.length >= 1, VS.vp.puts.length ? vput.run && vput.run.d0 : (rvs.querySelector("#sdtVsMsg") || {}).textContent);
  var vset = vput && vput.run.settings[0];
  t("…its settings are the page's: the 19 tickers watched in the page's order, each with its grade · the grades' targets and bands",
    !!vset && same(vset.watchlist.map(function (w) { return w.ticker; }), ALL) && vset.watchlist.every(function (w) { return w.grade === DEF_OF[w.ticker]; }) && same(vset.grades, DEF_GRADES), vset);
  t("…the card shows both portfolios now (คุณ · ระบบ) and what the system does next", /ระบบจะทำวันทำการถัดไป:/.test(text(vsOf(rvs))) && rvs.querySelector("#sdtVsForm").innerHTML === "", text(vsOf(rvs)).slice(0, 300));

  // AI Portfolio Manager: only this visit's read carries share counts — one kept from an earlier visit stands in for the
  // holdings card, never for the card's start
  var KEPT_SCAN2 = VS.kept("sdt_scan_v1"), KEPT_PM2 = VS.kept("sdt_pm_v1"), held = [];
  var VK = page({ vs: true, series: demoSeries, big: { sdt_scan_v1: KEPT_SCAN2, sdt_pm_v1: KEPT_PM2 }, now: "2026-12-15T09:30:00.000Z",
    pm: function () { return new Promise(function (res) { held.push(res); }); } }), rvk = new Root();
  VK.doc.rootEl = rvk;
  VK.P.open(rvk);
  await flushQ();
  t("a read of AI Portfolio Manager kept from an earlier visit (this visit's still on its way): the holdings card shows it — the card's start waits for this visit's read",
    /sdt-pm-/.test(holdingsOf(rvk)) && vsStart(rvk).disabled && vsWhy(rvk) === "กำลังอ่านหุ้นจากหน้า AI Portfolio Manager…", [vsWhy(rvk), held.length]);
  held.forEach(function (res) { res(PM_OK); });
  await flushQ();
  t("…this visit's read answers: the start opens — no price fetched to get there", !vsStart(rvk).disabled && VK.calls.length === 0, [vsWhy(rvk), VK.calls]);
  var VF = page({ vs: true, series: demoSeries, big: { sdt_scan_v1: KEPT_SCAN2, sdt_pm_v1: KEPT_PM2 }, now: "2026-12-15T09:30:00.000Z", pm: 401 }), rvf = new Root();
  VF.doc.rootEl = rvf;
  await VF.P.open(rvf);
  await flushQ();
  t("this visit's read fails (HTTP 401) with a kept one standing in: the card says it needs AI Portfolio Manager read, and why",
    vsStart(rvf).disabled && /^ต้องอ่านหุ้นจากหน้า AI Portfolio Manager ได้ก่อน — .*401/.test(vsWhy(rvf)), vsWhy(rvf));
  var VO = page({ vs: true, series: demoSeries, big: { sdt_scan_v1: KEPT_SCAN2 }, now: "2026-12-16T09:30:00.000Z", pm: PM_OK }), rvo = new Root();
  VO.doc.rootEl = rvo;
  await VO.P.open(rvo);
  await flushQ();
  t("a kept scan older than the newest close (a day later): the card's start waits for a scan", vsStart(rvo).disabled && vsWhy(rvo) === "กด Refresh / Scan Signals ก่อน", vsWhy(rvo));
  await VO.P.load(rvo);
  await flushQ();
  t("…scanned: the start opens", !vsStart(rvo).disabled, vsWhy(rvo));

  // กรอกเอง: the card still compares with AI Portfolio Manager — the page reads it (two GETs) without touching the typed holdings
  var VM = page({ vs: true, series: demoSeries, pm: PM_OK, storedV2: MANUAL }), rvm = new Root();
  VM.doc.rootEl = rvm;
  await VM.P.open(rvm);
  await flushQ();
  t("กรอกเอง with the card: AI Portfolio Manager is read (2 GETs, nothing written) — the holdings card stays the typed one, with no PM note",
    VM.pmCalls.length === 2 && VM.pmOpts.every(function (op) { return !op || !op.method || op.method === "GET"; }) && holdingsOf(rvm).indexOf("sdt-pm-") < 0 && /aria-pressed="true">กรอกเอง/.test(holdingsOf(rvm)), VM.pmCalls);
  await VM.P.load(rvm);
  await flushQ();
  t("…a scan reads it again (2 more GETs) · the start opens on it", VM.pmCalls.length === 4 && !vsStart(rvm).disabled, [VM.pmCalls.length, vsWhy(rvm)]);

  // two sets of settings: the card writes nothing until the user picks one
  var VC = page({ vs: true, series: function (tk) { return tk === "CRWD" ? up(1) : demoSeries(tk); }, storedV2: MINE_CRWD, sdtCopy: copyDoc(), pm: PM_OK }), rvc = new Root();
  VC.doc.rootEl = rvc;
  await VC.P.open(rvc);
  await flushQ();
  t("two sets of settings on screen: the card's start is shut and names the reason (เลือกชุดก่อน)",
    /sdt-sync-push/.test(rvc.querySelector("#sdtSync").innerHTML) && vsStart(rvc).disabled && /เลือกชุดก่อน/.test(vsWhy(rvc)), [vsWhy(rvc), rvc.querySelector("#sdtSync").innerHTML.slice(0, 120)]);
  // Task 9's screenshots: at 390 px the book's 9-column table widened the whole card (cut off at the right) — a grid's
  // automatic column grows to its widest child; minmax(0, 1fr) keeps the card's width and the table scrolls in gc-table-wrap
  t("stylesheet: the card's grids keep the card's width (minmax(0, 1fr)) — a wide table scrolls in its own wrap on a 390 px phone",
    [".sdt-vs", ".sdt-vs-chart", ".sdt-vs-money", ".sdt-vs-mores"].every(function (sel) { return ruleWith(css, sel, /grid-template-columns:\s*minmax\(0,\s*1fr\)/); }),
    [".sdt-vs", ".sdt-vs-chart", ".sdt-vs-money", ".sdt-vs-mores"].filter(function (sel) { return !ruleWith(css, sel, /grid-template-columns:\s*minmax\(0,\s*1fr\)/); }));
  // ---------------------------------------------------------------- 2026-12-29: Model 8 on the page
  // The user replaced Model 7C with Model 8 for stocks: SMA 225 + the half lot (EMA 12 crosses above EMA 26 · QQQ not below
  // its SMA 150 · half the grade's target · 3 days). The coins keep Model 7C.
  console.log("== Model 8 on the page ==");
  var TIv = A.ctx.AITechnicalIndicators, M8v = A.ctx.Model8Rules;
  function upFlags(cl) { var a = TIv.calculateEMA(cl, 12), b = TIv.calculateEMA(cl, 26); return cl.map(function (_, i) { return typeof a[i] === "number" && typeof b[i] === "number" ? a[i] > b[i] : null; }); }
  var BOUNCE = chain(300, [[200, 0.5], [60, -2], [40, 1.5]]), BF = upFlags(BOUNCE), BX = -1;   // a rise, a fall, a bounce
  for (var bi = 230; bi < BOUNCE.length && BX < 0; bi++) if (BF[bi] === true && BF[bi - 1] === false) BX = bi;
  function halfCloses(day) { return BOUNCE.slice(0, BX + day); }   // the cross is day 1
  function brokenCloses() { var c = halfCloses(3).slice(), k = 0; while (upFlags(c)[c.length - 1] !== false && k++ < 40) c.push(Math.round((c[c.length - 1] - 3) * 100) / 100); return c; }
  var QQQ_UP = bars(chain(100, [[288, 0.2]]));
  // 2026-12-29: LLY = a half lot broken while its close is still above SMA 225 (HALFSELL) · GOOG = one broken below it —
  // Close ≤ SMA 225 comes first, so GOOG is a plain SELL (the user's GOOG read "ขายครึ่งไม้" beside DDOG's SELL)
  var M8F = require("./fixtures/m8-cases.js");
  function brokenAbove() { return M8F.brokenAboveSma(0).series.map(function (p) { return p[1]; }); }
  function m8Series(tk) { return tk === "QQQ" ? QQQ_UP : tk === "AMZN" || tk === "DDOG" ? bars(halfCloses(2)) : tk === "LLY" ? bars(brokenAbove()) : tk === "GOOG" ? bars(brokenCloses()) : demoSeries(tk); }
  var epA = M8v ? M8v.halfEpisode(bars(halfCloses(2)), QQQ_UP) : null, epL = M8v ? M8v.halfEpisode(bars(brokenAbove()), QQQ_UP) : null, epG = M8v ? M8v.halfEpisode(bars(brokenCloses()), QQQ_UP) : null;
  t("Model 8 fixtures: the bounce's cross is fresh (day 2 · open) under SMA 225 · the two falling ones are broken", !!epA && epA.state === "open" && epA.day === 2 && !!epL && epL.state === "broken" && !!epG && epG.state === "broken", [BX, epA, epL, epG]);
  var R8 = ST.scan({ series: world(m8Series), holdings: ["META", "PLTR", "LLY", "DDOG", "GOOG"], weights: { LLY: 4, DDOG: 4, GOOG: 4 }, capital: 10000, now: NOW, model: "8", qqq: QQQ_UP });
  var H8 = P.resultsHtml(R8, { filter: "ALL" });
  t("…the engine says AMZN HALF · LLY HALFSELL (above SMA 225) · GOOG SELL (below it, note half-broken) · DDOG a held half lot (HOLD, note half)", rowIn(R8, "AMZN").action === "HALF" && rowIn(R8, "LLY").action === "HALFSELL" &&
    rowIn(R8, "LLY").checks.sma === true && rowIn(R8, "GOOG").action === "SELL" && rowIn(R8, "GOOG").notes.indexOf("half-broken") >= 0 &&
    rowIn(R8, "DDOG").action === "HOLD" && rowIn(R8, "DDOG").notes.indexOf("half") >= 0, [rowIn(R8, "AMZN").action, rowIn(R8, "LLY").action, rowIn(R8, "GOOG").action, rowIn(R8, "GOOG").notes, rowIn(R8, "DDOG").notes]);
  t("labels: the table's column says vs SMA 225 (%) · a row's checks say SMA 225 · the board's legend SMA 225 = Close > SMA 225",
    /<th class="gc-cell-num">vs SMA 225 \(%\)<\/th>/.test(H8) && /sdt-ck sdt-ck-[ynu]">SMA 225 /.test(H8) && /SMA 225 = Close &gt; SMA 225/.test(H8), H8.slice(H8.indexOf("<thead>"), H8.indexOf("<thead>") + 300));
  t("…a SELL says Close ≤ SMA 225 (its tile and its row)", /SELL · Close ≤ SMA 225/.test(tileOf(H8, "META")) && /Close ≤ SMA 225 — ขายออกทั้งหมด/.test(rowOf(H8, "META")), tileOf(H8, "META"));
  var RULES8 = (function () { var X = page({ series: m8Series }), r = new Root(); X.P.load(r); return r.innerHTML; })();
  var rulesCard = RULES8.slice(RULES8.indexOf('<details class="gc-card gc-neutral sdt-card sdt-rules">'));
  t("labels: the rules card starts กติกาของ Model 8 · names ครึ่งไม้, QQQ, SMA 150 · says the coins use Model 9 (2027-01-01)",
    /<summary>กติกาของ Model 8/.test(rulesCard) && /ครึ่งไม้/.test(rulesCard) && /QQQ/.test(rulesCard) && /SMA 150/.test(rulesCard) && /<li><b>คริปโต[^<]*Model 9[^<]*<\/b>/.test(rulesCard) && rulesCard.indexOf("คริปโตยังใช้ Model 7C") < 0, rulesCard.slice(0, 300));
  var cfg8 = P.configHtml(CFG, {});
  t("labels: the reset button says คืนค่าเริ่มต้นของ Model 8", /คืนค่าเริ่มต้นของ Model 8 \(/.test(cfg8) && cfg8.indexOf("Model 7C") < 0);
  var noCx = rulesCard.replace(/<li><b>คริปโต[\s\S]*?<\/li>/, "");
  t("labels: no SMA 200 left on the page outside the coins (results · rules but its coins paragraph · config)", !/SMA ?200/.test(H8 + noCx + cfg8),
    (H8 + noCx + cfg8).match(/.{60}SMA ?200.{30}/g));
  t("labels: the filter row has ซื้อครึ่งไม้ and SELL · ครึ่งไม้ (with their counts) · the counts card has HALF and HALFSELL under the same names",
    /data-filter="HALF" aria-pressed="false">ซื้อครึ่งไม้ <b>1<\/b>/.test(H8) && /data-filter="HALFSELL" aria-pressed="false">SELL · ครึ่งไม้ <b>1<\/b>/.test(H8) &&
    /data-count="HALF">1</.test(H8) && /data-count="HALFSELL">1</.test(H8) && /<span>ซื้อครึ่งไม้<\/span><b[^>]*data-count="HALF"/.test(H8) && /<span>SELL · ครึ่งไม้<\/span><b[^>]*data-count="HALFSELL"/.test(H8), H8.slice(H8.indexOf("sdt-filters"), H8.indexOf("sdt-filters") + 900));
  var sA = sigOf(H8, "AMZN");
  t("HALF tile: a buy-side signal labelled ซื้อครึ่งไม้ with its weight (4% = half of B's 8%) and its amount", /sdt-sig sdt-sig-half/.test(sA) && /sdt-b-half">ซื้อครึ่งไม้</.test(sA) &&
    /ซื้อ 4% ≈ ฿400/.test(sA) && sigOf(H8, "AMZN") !== "" && (function () { var i = H8.indexOf('data-side="buy"'), j = H8.indexOf('data-signal="AMZN"'); return i > 0 && j > i; })(), sA);
  var R8n = ST.scan({ series: world(m8Series), holdings: ["PLTR"], weights: { PLTR: 100 }, capital: 10000, now: NOW, model: "8", qqq: QQQ_UP });
  var sAn = sigOf(P.resultsHtml(R8n, { filter: "ALL" }), "AMZN");
  t("…no cash left: the tile still shows (the user decides) and says ระบบไม่มีเงินเหลือสำหรับครึ่งไม้นี้ — ซื้อได้ถ้าคุณเติมเงิน",
    rowIn(R8n, "AMZN").action === "HALF" && /ระบบไม่มีเงินเหลือสำหรับครึ่งไม้นี้ — ซื้อได้ถ้าคุณเติมเงิน/.test(sAn), [rowIn(R8n, "AMZN").notes, sAn]);
  var sL = sigOf(H8, "LLY");
  t("HALFSELL tile: a sell-side signal SELL · ครึ่งไม้ · ขายทั้งหมด · why: EMA 12 under EMA 26 before all three · why it counts as a half lot (4% ≤ 75% of the target)",
    /sdt-sig sdt-sig-halfsell/.test(sL) && /sdt-b-halfsell">SELL · ครึ่งไม้</.test(sL) && /sdt-sig-amt">ขายทั้งหมด /.test(sL) &&
    /ครึ่งไม้: EMA 12 ลงมาใต้ EMA 26 ก่อนครบ 3 ข้อ/.test(sL) && /นับเป็นครึ่งไม้: ถืออยู่ 4% ไม่เกิน 75% ของน้ำหนักเป้า \d+%/.test(sL) &&
    (function () { var i = H8.indexOf('data-side="sell"'), j = H8.indexOf('data-signal="LLY"'), k = H8.indexOf('data-side="buy"'); return i > 0 && j > i && j < k; })(), sL);
  t("held half chip: DDOG's row (a held half lot, HOLD) carries the chip ครึ่งไม้", /<span class="sdt-chip-half">ครึ่งไม้<\/span>/.test(rowOf(H8, "DDOG")) && rowOf(H8, "PLTR").indexOf("sdt-chip-half") < 0, rowOf(H8, "DDOG").slice(0, 400));
  var AL8 = P.alertHtml([{ ticker: "AMZN", grade: "B", kind: "HALF", model: "8", since: "2026-12-13", day: 2 }, { ticker: "LLY", grade: "B", kind: "HALFSELL", model: "8", since: "2026-12-14", day: 1 }], []);
  t("banner: an alert HALF reads ซื้อครึ่งไม้ · HALFSELL SELL · ครึ่งไม้ (badges of their own)", /sdt-b-half">ซื้อครึ่งไม้</.test(AL8) && /sdt-b-halfsell">SELL · ครึ่งไม้</.test(AL8), AL8);
  var sG = sigOf(H8, "GOOG");
  t("GOOG (a half lot broken below SMA 225): the same SELL tile as any stock under SMA 225 — SELL · ขายทั้งหมด · Close ≤ SMA 225 · no ครึ่งไม้ word on it",
    /sdt-sig sdt-sig-sell"/.test(sG) && /sdt-b-sell">SELL</.test(sG) && /sdt-sig-amt">ขายทั้งหมด /.test(sG) && /sdt-sig-why">Close ≤ SMA 225</.test(sG) && sG.indexOf("ครึ่งไม้") < 0, sG);
  t("DDOG's row (a held half lot, HOLD) says why it counts as one: ถืออยู่ 4% ไม่เกิน 75% ของน้ำหนักเป้า", /นับเป็นครึ่งไม้: ถืออยู่ 4% ไม่เกิน 75% ของน้ำหนักเป้า \d+%/.test(rowOf(H8, "DDOG")), rowOf(H8, "DDOG").slice(0, 900));
  // 2026-12-29 (the user: "GOOG บอกขายครึ่งไม้ แต่ด้านล่างบอกขายทั้งหมด จะเอายังไงกันแน่"): read as "sell half" — no page
  // says ขายครึ่งไม้ any more (the half lot sold whole is SELL · ครึ่งไม้ · /model8: ขาย · ครึ่งไม้). Comments left out.
  var banHits = [], pubDir = path.join(__dirname, "..", "public");
  fs.readdirSync(pubDir).filter(function (n) { return /\.(js|html)$/.test(n); }).forEach(function (n) {
    fs.readFileSync(path.join(pubDir, n), "utf8").split("\n").forEach(function (line, i) {
      var code = line.replace(/^\s*\/\/.*$/, "").replace(/\s\/\/\s.*$/, "").replace(/<!--.*?-->/g, "");
      if (/ขายครึ่งไม้/.test(code)) banHits.push(n + ":" + (i + 1));
    });
  });
  t("no page shows ขายครึ่งไม้ (read as “sell half”) — every string in public/*.js and *.html", banHits.length === 0, banHits);
  t("no ฿ in a title or an aria-label of the Model 8 results", !/(title|aria-label)="[^"]*฿/.test(H8 + AL8 + P.resultsHtml(R8n, { filter: "ALL" })));

  // the page's own scan hands the engine Model 8 and the scan's QQQ closes
  var N8 = page({ series: m8Series }), rn8 = new Root(), seen8 = [], realScan8 = N8.ST.scan;
  N8.doc.rootEl = rn8;
  N8.ST.scan = function (inp) { seen8.push(inp); return realScan8.apply(this, arguments); };
  await N8.P.load(rn8);
  t("scan is Model 8: every scan the page runs says model 8 and carries the kept record's QQQ closes (288)",
    seen8.length > 0 && seen8.every(function (x) { return x.model === "8" && Array.isArray(x.qqq) && x.qqq.length === 288; }) && N8.calls.indexOf("/api/ohlc?symbol=QQQ&days=800") >= 0,
    seen8.map(function (x) { return [x.model, x.qqq && x.qqq.length]; }));
  var KEPT8 = N8.kept("sdt_scan_v1");
  t("…the scan kept has days 800 and its QQQ part", !!KEPT8 && KEPT8.days === 800 && !!KEPT8.qqq && KEPT8.qqq.series.length === 288, KEPT8 && [KEPT8.days, KEPT8.qqq && KEPT8.qqq.series.length]);
  // a scan kept by the Model 7C page (no days 800, no QQQ part) is never drawn: the page scans again, and says why
  var OLD7 = JSON.parse(JSON.stringify(KEPT8));
  delete OLD7.days; delete OLD7.qqq;
  var OS = page({ series: m8Series, big: { sdt_scan_v1: OLD7, sdt_pm_v1: N8.kept("sdt_pm_v1") }, now: "2026-12-15T09:30:00.000Z" }), ros = new Root(), heldF = [], realF = OS.ctx.fetch;
  OS.ctx.fetch = function (url, opts) {
    if (String(url).indexOf("/api/ohlc") === 0) return new Promise(function (res) { heldF.push(function () { res(realF(url, opts)); }); });
    return realF(url, opts);
  };
  OS.doc.rootEl = ros;
  OS.P.open(ros);
  await flushQ();
  t("old scan is not drawn: a kept 7C-era record → the results say กำลังสแกนใหม่สำหรับ Model 8 (no table from it) and a scan has started",
    /กำลังสแกนใหม่สำหรับ Model 8/.test(resultsOf(ros)) && !/<table/.test(resultsOf(ros)) && heldF.length > 0, resultsOf(ros).slice(0, 300));
  for (var hk = 0; hk < 12; hk++) { while (heldF.length) heldF.shift()(); await flushQ(); }
  t("…one scan (19 stocks + QQQ = 20 requests): the table is drawn and the new scan kept (days 800)", OS.calls.length === 20 && /<table/.test(resultsOf(ros)) && OS.kept("sdt_scan_v1").days === 800,
    [OS.calls.length, OS.kept("sdt_scan_v1") && OS.kept("sdt_scan_v1").days]);

  // ---------------------------------------------------------------- 2026-12-29: Model 8 — the trades card and the half lot
  console.log("== Model 8: the trades card — ซื้อครึ่งไม้ · ขายครึ่งไม้ ==");
  function m8set(r, id, v) { var el = r.querySelector(id); el.value = v; return el; }
  // HALF with no cash left (PLTR takes the whole book): the tile's บันทึกว่าทำแล้ว → the form's hint = half the grade's target
  var HX = page({ series: m8Series, storedV2: { source: "manual", capitalThb: 10000, holdings: ["PLTR"], weights: { PLTR: 100 } }, journal: JDOC, now: TJ_NOW }), rhx = new Root();
  HX.doc.rootEl = rhx;
  await HX.P.load(rhx);
  await tick();
  var hxLog = pick(rhx, ".sdt-sig-log", "data-log", "AMZN");
  if (hxLog) hxLog.fire("click");
  t("HALF signal hint is half the cap: no cash left for AMZN's half lot → บันทึกว่าทำแล้ว opens a buy · the signal line says ซื้อครึ่งไม้ · the hint is ฿10,000 × 8% ÷ 2 = ฿400",
    !!hxLog && rhx.querySelector("#sdtTrSide").value === "buy" && rhx.querySelector("#sdtTrTicker").value === "AMZN" && /จากสัญญาณ <b>ซื้อครึ่งไม้<\/b>/.test(formOf(rhx)) &&
      /ระบบบอก ≈ ฿400 — ใส่ยอดบาทที่ซื้อขายได้จริง/.test(formOf(rhx)), formOf(rhx).slice(0, 600));
  rhx.querySelector(".sdt-trf-cancel").fire("click");
  // skip HALF → the journal entry: ไม่ทำอะไร (none) with Model 8's judgment of the day frozen (judge8 on the kept closes + QQQ)
  var hxSkip = pick(rhx, ".sdt-sig-skip", "data-skip", "AMZN");
  if (hxSkip) hxSkip.fire("click");
  var hxf = formOf(rhx);
  t("…บันทึกว่าไม่ทำ on AMZN's ซื้อครึ่งไม้ → the short form names the signal and what it means (ไม่ซื้อ) · a buy's reasons (cash), not a sell's",
    !!hxSkip && /id="sdtSkipForm"/.test(hxf) && /<b>ซื้อครึ่งไม้<\/b>/.test(hxf) && /บันทึกว่า<b>ไม่ซื้อ<\/b>/.test(hxf) && !!pick(rhx, ".sdt-skf-why", "data-why", "cash") && !pick(rhx, ".sdt-skf-why", "data-why", "keep"), text(hxf).slice(0, 400));
  if (pick(rhx, ".sdt-skf-why", "data-why", "cash")) pick(rhx, ".sdt-skf-why", "data-why", "cash").fire("click");
  if (rhx.querySelector(".sdt-skf-save")) rhx.querySelector(".sdt-skf-save").fire("click");
  await tick();
  var hxPut = HX.jr.puts[0] || { entries: [] }, hxE = hxPut.entries.filter(function (e) { return e.source === "sdt"; })[0];
  t("skip HALF stores action none and the m8 judgment: rules model m8 · state half · QQQ known · verdict m8 says buy · the event names ซื้อครึ่งไม้ of Model 8 · the signal { HALF, since = the cross }",
    !!hxE && hxE.action.kind === "none" && hxE.rules.model === "m8" && hxE.rules.state === "half" && hxE.rules.inList === true && !("ok" in hxE.rules) && !("blocked" in hxE.rules) &&
      hxE.verdict.model === "m8" && hxE.verdict.rulesSay === "buy" && /สัญญาณ ซื้อครึ่งไม้ ของ Model 8/.test(hxE.context.event) && hxE.context.event.indexOf("7C") < 0 &&
      hxE.signal.kind === "HALF" && hxE.signal.since === epA.cross,
    hxE && { rules: hxE.rules, verdict: hxE.verdict, ev: hxE.context.event, sig: hxE.signal });
  // HALFSELL from a held half lot (LLY, bought on its ซื้อครึ่งไม้): the tile's บันทึกว่าทำแล้ว → ขายหมด, and the fill is kept as all of it
  var LLY_X = bars(brokenCloses()), LLY_BUY = LLY_X[BX];
  var JLLY = JSON.parse(JSON.stringify(JDOC));
  JLLY.trades.push(jfill("t_llyhalf1", LLY_BUY.date, "LLY", "buy", 1, LLY_BUY.close, Math.round(LLY_BUY.close * 34), { date: LLY_BUY.date, close: LLY_BUY.close, action: "HALF", thb: 400, shares: null }));
  var HS8 = page({ series: m8Series, storedV2: { source: "manual", capitalThb: 10000, holdings: ["META", "PLTR", "LLY"], weights: { LLY: 4 } }, journal: JLLY, now: TJ_NOW }), rhs = new Root();
  HS8.doc.rootEl = rhs;
  await HS8.P.load(rhs);
  await tick();
  var hsLog = pick(rhs, ".sdt-sig-log", "data-log", "LLY");
  if (hsLog) hsLog.fire("click");
  t("HALFSELL prefill is ขายหมด: LLY's SELL · ครึ่งไม้ → บันทึกว่าทำแล้ว opens a sell of all the record holds (1 share) · the signal line says SELL · ครึ่งไม้",
    !!hsLog && rhs.querySelector("#sdtTrTicker").value === "LLY" && rhs.querySelector("#sdtTrSide").value === "sellall" && /จากสัญญาณ <b>SELL · ครึ่งไม้<\/b>/.test(formOf(rhs)), formOf(rhs).slice(0, 600));
  if (hsLog) {
    m8set(rhs, "#sdtTrThb", "400").fire("input");
    rhs.querySelector(".sdt-trf-save").fire("click");
    await tick();
  }
  var hsT = (HS8.jr.doc && HS8.jr.doc.trades || []).filter(function (x) { return x.symbol === "LLY" && x.side === "sell"; })[0];
  t("…saved: a sell of all of it (all: true · qty = the 1 share held) · thb 400 · its signal is the HALFSELL (the close it was priced at)",
    !!hsT && hsT.all === true && hsT.qty === 1 && hsT.thb === 400 && !!hsT.signal && hsT.signal.action === "HALFSELL" && hsT.source === "sdt", hsT || HS8.jr.puts.length);
  t("…and the trades card counts LLY's round as closed (bought on ซื้อครึ่งไม้, sold on SELL · ครึ่งไม้)", /ปิดแล้ว<\/span><b class="sdt-cy-tk">LLY<\/b>/.test(trOf(rhs)), text(trOf(rhs)).slice(0, 400));
  t("trades module: VERSION sdtt-5 · SKIP kinds and names cover the half lot (SELL · ครึ่งไม้)", A.ctx.SystemDailyTradingTrades.VERSION === "sdtt-5");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
