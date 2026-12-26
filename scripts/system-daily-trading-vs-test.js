// The real portfolio vs the system's portfolio — the card (public/system-daily-trading-vs.js)
//   node scripts/system-daily-trading-vs-test.js
// Spec: docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md ("The card", "Where it is stored", "Privacy Lock")
// What must stay true:
//   · a run starts only from a fresh scan and a PM read with share counts, after a confirmation the user can correct
//     the cash in · its start is PUT once (GET fresh → PUT → GET to confirm)
//   · new closes advance the book: one PUT adding the days · nothing is PUT on a settings conflict, or when the server
//     answers without data
//   · a restart keeps the old run as a summary in `past`
//   · money in / out sits on the card itself (not folded) · a used record cannot be deleted
//   · under the Privacy Lock share counts read XXX and baht ฿XXX, prices and % stay, start / restart / money are off
//   · the card is rewritten only when what it shows changed · an open form keeps what was typed
// The real engine + the real port module + the card in a vm · a small DOM · fetch is a stub (no network).
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600) : "")); }
}
function read(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }
function text(html) { return String(html).replace(/<[^>]+>/g, ""); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }

// ---- a small DOM (the page test's): boxes are the empty <div id> slots of the root; elements are read out of the HTML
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
  this.disabled = "disabled" in tag.attrs; this.open = "open" in tag.attrs;
}
Stub.prototype.addEventListener = function (ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); };
Stub.prototype.getAttribute = function (k) { return k in this.attrs ? this.attrs[k] : null; };
Stub.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
Stub.prototype.focus = function () {};
Stub.prototype.fire = function (ev) { (this.listeners[ev] || []).forEach(function (fn) { fn({ type: ev, preventDefault: function () {} }); }); };
function Box(id) { this.id = id; this._html = ""; this._els = null; this.draws = 0; }
Object.defineProperty(Box.prototype, "innerHTML", { get: function () { return this._html; }, set: function (v) { this._html = String(v); this._els = null; this.draws++; } });
Box.prototype.find = function (sel) {
  if (!this._els) this._els = parseTags(this._html).map(function (tg) { return new Stub(tg); });
  var k = sel.slice(1);
  return this._els.filter(function (e) { return sel.charAt(0) === "#" ? e.attrs.id === k : (" " + (e.attrs["class"] || "") + " ").indexOf(" " + k + " ") >= 0; });
};
function Root() { this._html = ""; this.boxes = []; }
Object.defineProperty(Root.prototype, "innerHTML", { get: function () { return this._html; }, set: function (v) {
  this._html = String(v); this.boxes = [];
  var re = /<div id="([A-Za-z]+)"><\/div>/g, m;
  while ((m = re.exec(this._html))) this.boxes.push(new Box(m[1]));
} });
Root.prototype.querySelectorAll = function (sel) { var out = []; this.boxes.forEach(function (b) { out = out.concat(b.find(sel)); }); return out; };
Root.prototype.querySelector = function (sel) {
  for (var i = 0; i < this.boxes.length; i++) if ("#" + this.boxes[i].id === sel) return this.boxes[i];
  var all = this.querySelectorAll(sel);
  return all.length ? all[0] : null;
};

// ---- fixtures: one bar a calendar day · AAA and BBB meet all three conditions all the way
function days(n, last) {
  var end = Date.parse(last + "T00:00:00Z"), out = [];
  for (var i = n - 1; i >= 0; i--) out.push(new Date(end - i * 864e5).toISOString().slice(0, 10));
  return out;
}
var FULL = days(300, "2026-12-31").map(function (d, i) { return [d, 100 + i]; });
function cut(bars, d) { return bars.filter(function (b) { return b[0] <= d; }); }
function flatTo(v, last) { return days(300, last).map(function (d) { return { date: d, close: v }; }); }
function finalAfter(d) { return Date.parse(d + "T00:00:00Z") + 864e5 + 3600e3; }
function closeOf(d) { for (var i = 0; i < FULL.length; i++) if (FULL[i][0] === d) return FULL[i][1]; return null; }
var SET = { watchlist: [{ ticker: "AAA", grade: "A" }, { ticker: "BBB", grade: "A" }], grades: [{ name: "A", cap: 15, min: 10, max: 15 }] };
var WATCH = [{ ticker: "AAA", grade: "A", cap: 15, min: 10, max: 15 }, { ticker: "BBB", grade: "A", cap: 15, min: 10, max: 15 }];
function sleeve(cash, aaa) {
  return { holdings: [{ ticker: "AAA", quantity: aaa == null ? 10 : aaa, valueThb: 1, priced: true }, { ticker: "SGOV", quantity: 100, valueThb: 350000, priced: true },
    { ticker: "7203.T", quantity: 5, valueThb: 9000, priced: false }], cashThb: cash == null ? 50000 : cash };
}
function seriesTo(d) { return { AAA: cut(FULL, d), BBB: cut(FULL, d) }; }
function fakeDate(clock) {
  var D = function (a) { return arguments.length ? new Date(a) : new Date(clock.now); };
  D.now = function () { return Date.parse(clock.now); }; D.parse = Date.parse; D.UTC = Date.UTC; D.prototype = Date.prototype;
  return D;
}
function weekdayRates(from, to) {
  var out = {}, a = Date.parse(from + "T00:00:00Z"), b = Date.parse(to + "T00:00:00Z");
  for (var x = a; x <= b; x += 864e5) { var dd = new Date(x); if (dd.getUTCDay() > 0 && dd.getUTCDay() < 6) out[dd.toISOString().slice(0, 10)] = { THB: 35 }; }
  return out;
}

// ---- the card in a vm: o.server = what ?doc=sdtport holds · o.local = localStorage seed · o.ctx = what the page hands it
function card(o) {
  o = o || {};
  var store = {}, big = {}, clock = { now: o.now || "2026-12-19T03:00:00.000Z" };
  Object.keys(o.local || {}).forEach(function (k) { store[k] = typeof o.local[k] === "string" ? o.local[k] : JSON.stringify(o.local[k]); });
  var srv = { doc: o.server === undefined ? null : clone(o.server), gets: 0, puts: [], bodyOf: o.bodyOf || null };
  var fxCalls = [], ohlcCalls = [], fx = { down: false };
  var c = { locked: false, series: seriesTo("2026-12-18"), scanAt: finalAfter("2026-12-18"), failed: [], watchlist: WATCH, settings: SET,
    pm: { state: "ok", sleeve: sleeve() }, conflict: false, stale: false };
  Object.keys(o.ctx || {}).forEach(function (k) { c[k] = o.ctx[k]; });
  var cx = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise,
    String: String, Number: Number, Boolean: Boolean, isFinite: isFinite, RegExp: RegExp, Error: Error, Intl: Intl, Date: fakeDate(clock), encodeURIComponent: encodeURIComponent,
    localStorage: { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
    BigCache: { get: function (k) { return Promise.resolve(Object.prototype.hasOwnProperty.call(big, k) ? JSON.parse(big[k]) : null); }, set: function (k, v) { big[k] = JSON.stringify(v); return Promise.resolve(true); } },
    fetch: function (url, opts) {
      var u = String(url), method = opts && opts.method ? opts.method : "GET";
      if (u === "/api/portfolio?doc=sdtport") {
        return Promise.resolve().then(function () {
          if (method === "PUT") { var sent = JSON.parse(opts.body).data; srv.puts.push(sent); srv.doc = clone(sent); return { ok: true, status: 200, json: function () { return Promise.resolve({ ok: true }); } }; }
          srv.gets++;
          var answer = srv.bodyOf ? srv.bodyOf(srv.gets) : { data: srv.doc == null ? null : clone(srv.doc) };
          return { ok: true, status: 200, json: function () { return Promise.resolve(answer); } };
        });
      }
      if (u.indexOf("frankfurter") >= 0) {
        fxCalls.push(u);
        if (fx.down) return Promise.resolve({ ok: false, status: 503, json: function () { return Promise.resolve({}); } });
        var m =/\/v1\/(\d{4}-\d{2}-\d{2})\.\./.exec(u);
        var body = { base: "USD", rates: weekdayRates(m ? m[1] : "2026-12-01", new Date(Date.parse(clock.now) - 864e5).toISOString().slice(0, 10)) };
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(body); } });
      }
      if (u.indexOf("/api/ohlc?symbol=") === 0) {
        var tk = decodeURIComponent(/symbol=([^&]+)/.exec(u)[1]);
        ohlcCalls.push(tk);
        var bars = (o.ohlc || {})[tk];
        if (!bars) return Promise.resolve({ ok: false, status: 502, json: function () { return Promise.resolve({ bars: [] }); } });
        return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve({ symbol: tk, bars: bars, fetchedAt: clock.now }); } });
      }
      return Promise.reject(new Error("unexpected fetch " + u));
    } };
  cx.window = cx;
  vm.createContext(cx);
  vm.runInContext(read("technical-indicators.js"), cx, { filename: "technical-indicators.js" });
  vm.runInContext(read("system-trading-engine.js"), cx, { filename: "system-trading-engine.js" });
  vm.runInContext(read("system-trading-port.js"), cx, { filename: "system-trading-port.js" });
  try { vm.runInContext(read("system-daily-trading-vs.js"), cx, { filename: "system-daily-trading-vs.js" }); } catch (e) { /* missing: the checks say so */ }
  var root = new Root();
  root.innerHTML = '<div id="sdtVs"></div><div id="sdtVsForm"></div>';
  var V = cx.SystemDailyTradingVs || null;
  var api = V ? V.attach(root, function () { return c; }) : null;
  return { V: V, api: api, root: root, c: c, srv: srv, store: store, big: big, clock: clock, fxCalls: fxCalls, ohlcCalls: ohlcCalls, fx: fx, P: cx.SystemTradingPort,
    html: function () { return root.querySelector("#sdtVs").innerHTML; }, form: function () { return root.querySelector("#sdtVsForm").innerHTML; },
    box: function (id) { return root.querySelector(id); }, el: function (sel) { return root.querySelector(sel); } };
}
// every promise chain the card started (stubs answer at once) has run
function settle() { return new Promise(function (r) { var k = 60; (function loop() { if (k-- <= 0) return r(); setImmediate(loop); })(); }); }
function click(H, sel) { var b = H.el(sel); if (!b) return false; b.fire("click"); return true; }
var OHLC = { SGOV: flatTo(100, "2026-12-31") };

var steps = [];
function step(fn) { steps.push(fn); }

// ---------------------------------------------------------------- module
step(function () {
  console.log("== the module ==");
  var H = card();
  t("public/system-daily-trading-vs.js loads → window.SystemDailyTradingVs sdtv-3 (2026-12-26: + the Dip rule)", !!H.V && H.V.VERSION === "sdtv-3");
  if (!H.V) return Promise.reject(new Error("module missing"));
  t("DOC_URL /api/portfolio?doc=sdtport · PENDING_KEY sdtPortPending_v1 · RATES_KEY sdtPortRates_v1",
    H.V.DOC_URL === "/api/portfolio?doc=sdtport" && H.V.PENDING_KEY === "sdtPortPending_v1" && H.V.RATES_KEY === "sdtPortRates_v1");
  t("cardHtml is pure: the same model → the same text, with the title", typeof H.V.cardHtml === "function" &&
    H.V.cardHtml({ read: "ok", run: null, start: { ok: false, why: "x" } }) === H.V.cardHtml({ read: "ok", run: null, start: { ok: false, why: "x" } }) &&
    /พอร์ตจริง vs พอร์ตตามระบบ/.test(H.V.cardHtml({ read: "ok", run: null, start: { ok: true, why: "" } })));
});

// ---------------------------------------------------------------- 2026-12-24: QQQM bought and held — the chart's third line
// the user: "ให้มี อีกกราฟคือเทียบกับ QQQM แบบซื้อแล้วถือด้วย" → แบบ ก, a third line on the same chart
function benchModel(bench, chart, locked) {
  return { read: "ok", locked: !!locked, start: { ok: true, why: "" }, past: [],
    run: { d0: "2026-12-17", startValue: 100000, real: { pct: 1, thb: 1000 }, system: { pct: 2, thb: 2000 }, verdict: { who: "system", points: 1 }, asOf: "2026-12-18", cost: 0,
      chart: chart || [{ date: "2026-12-17", r: 100, s: 100, q: 100 }, { date: "2026-12-18", r: 101, s: 102, q: 103.5 }], flows: [], flowTotal: 0, hints: [], orders: [], trades: [],
      you: [], held: [], flat: [], cash: { you: 1, sys: 1 }, bench: bench, openSet: {} } };
}
function pointsOf(html, cls) {
  var m = new RegExp('<polyline class="sdt-vs-l ' + cls + '" points="([^"]+)"').exec(html);
  return m ? m[1].split(" ").map(function (p) { return p.split(",").map(Number); }) : null;
}
step(function () {
  console.log("== 2026-12-24: QQQM bought and held (the card) ==");
  var V = card().V, h = V.cardHtml(benchModel({ ticker: "QQQM", pct: 3.5, date: "2026-12-18" })), x = text(h);
  var iq = h.indexOf("sdt-vs-l-qqq"), is = h.indexOf("sdt-vs-l-sys"), iy = h.indexOf("sdt-vs-l-you");
  t("the chart draws a third line, QQQM, under the other two (drawn first)", iq > 0 && is > iq && iy > is, [iq, is, iy]);
  var q = pointsOf(h, "sdt-vs-l-qqq");
  t("…on the same scale: QQQM's highest point (103.5) is inside the plot, the top of it", !!q && q.every(function (p) { return p[1] >= 0 && p[1] <= 160; }) &&
    q[1][1] <= Math.min.apply(null, pointsOf(h, "sdt-vs-l-sys").map(function (p) { return p[1]; })), q);
  t("…its legend QQQM 103.5 · the chart's aria-label names all three", /QQQM 103\.5/.test(x) && /aria-label="[^"]*คุณ[^"]*ระบบ[^"]*QQQM 103\.5[^"]*"/.test(h), x);
  t("the headline has a third number: QQQM ถือเฉย ๆ +3.50% — a percentage only, no ฿ beside it",
    /<div class="sdt-vs-side sdt-vs-qqq">[\s\S]*?QQQM ถือเฉย ๆ[\s\S]*?\+3\.50%[\s\S]*?<\/div>/.test(h) && !/<div class="sdt-vs-side sdt-vs-qqq">(?:(?!<\/div>)[\s\S])*฿/.test(h), h.slice(0, 900));
  t("…the verdict still compares คุณ and ระบบ only (ระบบนำ 1 จุด)", /ระบบนำ 1(\.00)? จุด/.test(x), x);
  t("…a line says what the QQQM line is: same start value, bought on the start day and held · no cost · no dividends",
    /QQQM ถือเฉย ๆ = ซื้อ QQQM ด้วยมูลค่าเริ่มต้นเดียวกันวันที่ 17 ธ\.ค\. แล้วถือ · ไม่หักค่าธรรมเนียม · ไม่รวมปันผล/.test(x), x);
  var hl = V.cardHtml(benchModel({ ticker: "QQQM", pct: 3.5, date: "2026-12-18" }, null, true));
  t("locked: QQQM's % stays (percentages are shown) · no title or aria-label carries ฿", /\+3\.50%/.test(text(hl)) && !/(title|aria-label)="[^"]*฿/.test(hl + h));
  var hn = V.cardHtml(benchModel({ ticker: "QQQM", pct: null, date: null }, [{ date: "2026-12-17", r: 100, s: 100, q: null }, { date: "2026-12-18", r: 101, s: 102, q: null }])), xn = text(hn);
  t("QQQM not known on the verdict's day → — in the headline · ยังไม่มีราคาปิด QQQM ของวันที่ 18 ธ.ค. — กด Refresh / Scan Signals · no QQQM line drawn",
    /QQQM ถือเฉย ๆ\s*—/.test(xn) && /ยังไม่มีราคาปิด QQQM ของวันที่ 18 ธ\.ค\. — กด Refresh \/ Scan Signals/.test(xn) && hn.indexOf("sdt-vs-l-qqq") < 0, xn);
  t("…while QQQM is known there, no such note", !/ยังไม่มีราคาปิด QQQM/.test(x));
  // final review: QQQM's closes stop at 18 Dec (Load Latest Data on another page moved the scan to 19 Dec, no Refresh yet) →
  // the legend and the aria-label say QQQM on the verdict's day like the headline (—), never 18 Dec's 100.4 beside 19 Dec's
  var ms = benchModel({ ticker: "QQQM", pct: null, date: null }, [{ date: "2026-12-17", r: 100, s: 100, q: 100 }, { date: "2026-12-18", r: 100.5, s: 100.6, q: 100.4 }, { date: "2026-12-19", r: 101, s: 102, q: null }]);
  ms.run.asOf = "2026-12-19";
  var hs = V.cardHtml(ms), xs = text(hs);
  t("final review: QQQM known only up to 18 Dec, the verdict on 19 Dec → legend QQQM — and aria-label QQQM — (the headline's day), the line still drawn to 18 Dec",
    /QQQM —/.test(xs) && !/QQQM 100\.4/.test(xs) && /aria-label="[^"]*QQQM —"/.test(hs) && hs.indexOf("sdt-vs-l-qqq") > 0, xs.slice(0, 600));
});

// ---------------------------------------------------------------- no run: the start button and why it is off
step(function () {
  console.log("== no run yet ==");
  var H = card({ ctx: { pm: { state: "error", sleeve: null, error: "HTTP 500" } } });
  return H.api.open().then(function () {
    var b = H.el(".sdt-vs-start");
    t("no run → the start button เริ่มเทียบจากพอร์ตตอนนี้", !!b && /เริ่มเทียบจากพอร์ตตอนนี้/.test(H.html()), H.html());
    t("…disabled, with the reason, when PM gave no share counts", !!b && b.disabled && /AI Portfolio Manager/.test(text(H.html())), text(H.html()));
    var H2 = card({ ctx: { series: {}, scanAt: null } });
    return H2.api.open().then(function () {
      var b2 = H2.el(".sdt-vs-start");
      t("no kept scan → disabled · กด Refresh / Scan Signals ก่อน", !!b2 && b2.disabled && /กด Refresh \/ Scan Signals ก่อน/.test(text(H2.html())), text(H2.html()));
    });
  });
});
step(function () {
  var H = card({ ctx: { stale: true } });
  return H.api.open().then(function () {
    var b = H.el(".sdt-vs-start");
    t("start refused on a stale scan: disabled · กด Refresh / Scan Signals ก่อน", !!b && b.disabled && /กด Refresh \/ Scan Signals ก่อน/.test(text(H.html())), text(H.html()));
    click(H, ".sdt-vs-start");
    return settle().then(function () {
      t("…a click opens nothing and PUTs nothing", H.form() === "" && H.srv.puts.length === 0, { form: H.form(), puts: H.srv.puts.length });
    });
  });
});
step(function () {
  var H = card({ bodyOf: function () { return { ok: true }; } });
  return H.api.open().then(function () {
    var b = H.el(".sdt-vs-start");
    t("the server answers without data → no start (disabled), nothing PUT", !!b && b.disabled && H.srv.puts.length === 0, text(H.html()));
  });
});

// ---------------------------------------------------------------- the main story: start → days → money → lock → conflict → restart
var M = card({ ohlc: OHLC });
var RUN_ID = null;
step(function () {
  console.log("== start ==");
  return M.api.open().then(function () {
    t("open reads the doc once (GET) · fetches no prices · no PUT", M.srv.gets === 1 && M.ohlcCalls.length === 0 && M.srv.puts.length === 0, { gets: M.srv.gets, ohlc: M.ohlcCalls });
    click(M, ".sdt-vs-start");
    return settle();
  }).then(function () {
    var f = M.form();
    t("tap 1 → the confirmation lists PM's holdings: AAA 10 หุ้น · SGOV as cash · 7203.T at PM's baht value",
      /AAA/.test(f) && /10 หุ้น/.test(text(f)) && /SGOV/.test(f) && /เงินสด/.test(text(f)) && /7203\.T/.test(f) && /ไม่มีราคา USD — ใช้มูลค่าจากหน้า PM/.test(text(f)), text(f));
    var cash = M.el("#sdtVsCash");
    t("…with the cash in an editable field (PM's ฿50,000)", !!cash && cash.value === "50000", cash && cash.value);
    t("…and nothing PUT yet", M.srv.puts.length === 0);
    cash.value = "60,000";
    click(M, ".sdt-vs-go");
    return settle();
  }).then(function () {
    var put = M.srv.puts[0];
    t("tap 2 → one PUT of a doc whose run starts on the scan's latest close (d0 2026-12-18)", M.srv.puts.length === 1 && !!put.run && put.run.d0 === "2026-12-18", M.srv.puts.length && put.run);
    RUN_ID = put && put.run ? put.run.id : null;
    t("…the cash typed (฿60,000) + SGOV 100 × $100 × 35 = ฿410,000 · AAA 10 · 7203.T flat ฿9,000",
      !!put && put.run.start.cashThb === 410000 && put.run.start.holdings.AAA === 10 && put.run.start.flat["7203.T"] === 9000, put && put.run.start);
    t("…D0 written with orders only (BUY BBB) · fetched SGOV's closes and the ECB rates for it",
      !!put && put.run.book.length === 1 && put.run.book[0].date === "2026-12-18" && put.run.book[0].system.trades.length === 0 &&
      put.run.book[0].system.orders.some(function (x) { return x.ticker === "BBB" && x.side === "buy"; }) && M.ohlcCalls.indexOf("SGOV") >= 0 && M.fxCalls.length >= 1, put && put.run.book);
    t("…GET fresh before the PUT and GET again after it", M.srv.gets >= 3, M.srv.gets);
    t("…D0's real half is the start as confirmed (the cash typed), not PM's cash read again → no real record on D0",
      !!put && put.run.book[0].real === null, put && put.run.book[0].real);
    t("…the form closes · the card shows both sides and the orders line", M.form() === "" && /ระบบจะทำวันทำการถัดไป:/.test(text(M.html())) && /BBB/.test(text(M.html())), text(M.html()).slice(0, 400));
    var h = text(M.html());
    t("the card says it all: ไม่รวมปันผล · ราคาปิดวันทำการถัดจากสัญญาณ · 0.3% · พอร์ตจริงตามหน้า PM",
      /ไม่รวมปันผล/.test(h) && /ระบบซื้อขายที่ราคาปิดวันทำการถัดจากสัญญาณ/.test(h) && /ระบบจ่ายค่าธรรมเนียม \+ slippage 0\.3% รวม ฿/.test(h) &&
      /พอร์ตจริงตามหน้า PM — เงินสดต้องอัปเดตที่หน้า PM ตัวเลขถึงจะถูก/.test(h), h);
    t("…and a verdict (เท่ากัน on day 0)", /เท่ากัน/.test(h), h);
  });
});
step(function () {
  console.log("== new closes ==");
  var before = M.srv.puts.length;
  M.c.series = seriesTo("2026-12-21"); M.c.scanAt = finalAfter("2026-12-21"); M.clock.now = "2026-12-22T03:00:00.000Z";
  return M.api.update().then(settle).then(function () {
    var put = M.srv.puts[M.srv.puts.length - 1];
    t("update with new closes → one PUT adding the days 19 · 20 · 21", M.srv.puts.length === before + 1 &&
      JSON.stringify(put.run.book.map(function (d) { return d.date; })) === JSON.stringify(["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"]), put && put.run.book.map(function (d) { return d.date; }));
    t("…day 1 carries out D0's BUY of BBB at day 1's close", put.run.book[1].system.trades.some(function (x) { return x.ticker === "BBB" && x.side === "buy" && x.price === closeOf("2026-12-19"); }), put.run.book[1].system.trades);
    t("…the rates were fetched again (21 Dec is after the last rate kept)", M.fxCalls.length >= 2, M.fxCalls);
    var box = M.box("#sdtVs"), n = box.draws;
    return M.api.update().then(settle).then(function () {
      t("a redraw with the same model does not rewrite the card's innerHTML", box.draws === n && M.srv.puts.length === before + 1, { draws: box.draws, was: n });
    });
  });
});
step(function () {
  console.log("== money in / out ==");
  var h = M.html(), i = h.indexOf("เงินเข้า / เงินออก");
  var before = h.slice(0, i);
  t("the money row is on the card itself, not inside <details>", i > 0 && (before.match(/<details/g) || []).length === (before.match(/<\/details>/g) || []).length, i);
  t("…with + เงินเข้า and + เงินออก", /\+ เงินเข้า/.test(h) && /\+ เงินออก/.test(h));
  click(M, ".sdt-vs-in");
  return settle().then(function () {
    var f = M.form();
    t("+ เงินเข้า opens the form: date, baht, note", !!M.el("#sdtVsFlowDate") && !!M.el("#sdtVsFlowThb") && !!M.el("#sdtVsFlowNote"), f);
    t("…a date on or before the last written day says when it lands: บันทึกแล้วถึง 21 ธ.ค. — เงินนี้จะเข้าวันที่ 22 ธ.ค.",
      /บันทึกแล้วถึง 21 ธ.ค\. — เงินนี้จะเข้าวันที่ 22 ธ.ค\./.test(text(f)), text(f));
    M.el("#sdtVsFlowThb").value = "5000";
    var fb = M.box("#sdtVsForm"), n = fb.draws;
    return M.api.update().then(settle).then(function () {
      t("an open money form keeps what was typed across update (not redrawn)", fb.draws === n && M.el("#sdtVsFlowThb").value === "5000", { draws: fb.draws, n: n });
      var before = M.srv.puts.length;
      click(M, ".sdt-vs-flow-save");
      return settle().then(function () {
        var put = M.srv.puts[M.srv.puts.length - 1];
        var f1 = put && put.run.flows.filter(function (x) { return x.thb === 5000; })[0];
        t("save → one PUT with the record (+฿5,000, dated 21 Dec) · the form closes", M.srv.puts.length === before + 1 && !!f1 && f1.date === "2026-12-21" && M.form() === "", put && put.run.flows);
        t("…the card lists it and the running total", /฿5,000/.test(text(M.html())), text(M.html()));
      });
    });
  });
});
step(function () {
  M.c.series = seriesTo("2026-12-22"); M.c.scanAt = finalAfter("2026-12-22"); M.clock.now = "2026-12-23T03:00:00.000Z";
  return M.api.update().then(settle).then(function () {
    var put = M.srv.puts[M.srv.puts.length - 1], d = put.run.book[put.run.book.length - 1];
    t("the record lands on the next day written (22 Dec)", d.date === "2026-12-22" && Array.isArray(d.flowIds) && d.flowIds.length === 1, d);
    var del = M.el(".sdt-vs-del");
    t("…a delete button is there", !!del);
    var n = M.srv.puts.length;
    click(M, ".sdt-vs-del");
    return settle().then(function () {
      t("a used record cannot be deleted: ใช้ไปแล้วในวันที่ 22 ธ.ค. — ลบไม่ได้ บันทึกรายการกลับทิศแทน · nothing PUT",
        /ใช้ไปแล้วในวันที่ 22 ธ\.ค\. — ลบไม่ได้ บันทึกรายการกลับทิศแทน/.test(text(M.html())) && M.srv.puts.length === n, text(M.html()));
    });
  });
});
step(function () {
  console.log("== Privacy Lock ==");
  M.c.locked = true;
  M.api.draw();
  var h = M.html(), x = text(h);
  t("locked card masks shares and baht: every ฿ reads ฿XXX · share counts XXX", !/฿\s*[\d,.]+/.test(x) && /฿XXX/.test(x) && /XXX หุ้น/.test(x), x);
  t("…prices and % stay", /\$\d/.test(x) && /%/.test(x), x);
  t("…start / restart / money are off (disabled) · ปลดล็อกก่อน", M.el(".sdt-vs-restart").disabled && M.el(".sdt-vs-in").disabled && M.el(".sdt-vs-out").disabled && /ปลดล็อกก่อน/.test(x));
  click(M, ".sdt-vs-in");
  return settle().then(function () {
    t("…a click on + เงินเข้า opens nothing while locked", M.form() === "");
    var all = M.html() + M.form();
    t("no title or aria-label carries ฿", !/(title|aria-label)="[^"]*฿/.test(all));
    M.c.locked = false;
    M.api.draw();
  });
});
step(function () {
  console.log("== settings conflict ==");
  var n = M.srv.puts.length;
  M.c.conflict = true;
  M.c.series = seriesTo("2026-12-24"); M.c.scanAt = finalAfter("2026-12-24"); M.clock.now = "2026-12-25T03:00:00.000Z";
  return M.api.update().then(settle).then(function () {
    t("conflict → no PUT · ค่าตั้งของเบราว์เซอร์นี้ต่างจากชุดที่ใช้ร่วม — เลือกชุดก่อน ระบบจึงจะบันทึกต่อ",
      M.srv.puts.length === n && /ค่าตั้งของเบราว์เซอร์นี้ต่างจากชุดที่ใช้ร่วม — เลือกชุดก่อน ระบบจึงจะบันทึกต่อ/.test(text(M.html())), text(M.html()));
    M.c.conflict = false;
  });
});
step(function () {
  console.log("== restart ==");
  var old = M.srv.doc.run, n = M.srv.puts.length;
  click(M, ".sdt-vs-restart");
  return settle().then(function () {
    t("tap 1 on เริ่มนับใหม่ → the confirmation (nothing PUT)", !!M.el(".sdt-vs-go") && M.srv.puts.length === n, M.form());
    click(M, ".sdt-vs-go");
    return settle();
  }).then(function () {
    var put = M.srv.puts[M.srv.puts.length - 1];
    t("tap 2 → a PUT whose past gains the old run's summary and whose run is a new start",
      M.srv.puts.length === n + 1 && put.past.length === 1 && put.past[0].id === old.id && put.past[0].trades >= 1 && put.run.id !== old.id && put.run.d0 === "2026-12-24", put && { past: put.past, id: put.run.id, d0: put.run.d0 });
    t("…the past summary is the old run's own (summaryOf)", typeof put.past[0].real.pct === "number" && typeof put.past[0].system.pct === "number" && put.past[0].d0 === "2026-12-18");
  });
});

// ---------------------------------------------------------------- the server moved under this browser
step(function () {
  console.log("== the server's answer decides ==");
  var mine = { v: 1, run: { id: "mine", startedAt: "x", d0: "2026-12-18", startRate: 35, start: { holdings: {}, cashThb: 1000, flat: {}, closes: {}, fromValue: [] }, settings: [], flows: [], splits: [], book: [] }, past: [] };
  var other = clone(mine); other.run.id = "other";
  var H = card({ server: other, local: { sdtPortPending_v1: mine } });
  return H.api.open().then(settle).then(function () {
    t("a waiting write for a run the server no longer has (another device restarted) → no PUT · เริ่มนับใหม่จากเครื่องอื่น · the server's run kept",
      H.srv.puts.length === 0 && /เริ่มนับใหม่จากเครื่องอื่น/.test(text(H.html())) && H.store.sdtPortPending_v1 === undefined, { puts: H.srv.puts.length, html: text(H.html()), pend: H.store.sdtPortPending_v1 });
    var H2 = card({ server: mine, local: { sdtPortPending_v1: mine }, bodyOf: function () { return { nothing: true }; } });
    return H2.api.open().then(settle).then(function () {
      t("a waiting write and a GET without data → no PUT · the write still waits", H2.srv.puts.length === 0 && typeof H2.store.sdtPortPending_v1 === "string", H2.srv.puts.length);
    });
  });
});
step(function () {
  console.log("== the cash reminder ==");
  var H = card({ ohlc: OHLC });
  return H.api.open().then(function () { click(H, ".sdt-vs-start"); return settle(); }).then(function () { click(H, ".sdt-vs-go"); return settle(); }).then(function () {
    H.c.pm = { state: "ok", sleeve: sleeve(100000) };   // PM's cash up ฿50,000 — no share change, no record
    H.c.series = seriesTo("2026-12-21"); H.c.scanAt = finalAfter("2026-12-21"); H.clock.now = "2026-12-22T03:00:00.000Z";
    return H.api.update().then(settle);
  }).then(function () {
    var x = text(H.html());
    t("PM's cash up with nothing to explain it → เงินสดหน้า PM เพิ่มขึ้น ≈ ฿50,000 ระหว่าง 18 ธ.ค.–21 ธ.ค. — เติมเงินเข้าหรือเปล่า",
      /เงินสดหน้า PM เพิ่มขึ้น ≈ ฿50,000 ระหว่าง 18 ธ\.ค\.–21 ธ\.ค\. — เติมเงินเข้าหรือเปล่า/.test(x), x);
    click(H, ".sdt-vs-hint-fill");
    return settle().then(function () {
      t("…its button fills the money-in form (฿50000, 21 Dec)", !!H.el("#sdtVsFlowThb") && H.el("#sdtVsFlowThb").value === "50000" && H.el("#sdtVsFlowDate").value === "2026-12-21", H.form());
    });
  });
});

step(function () {
  console.log("== a day waits for what it needs ==");
  var H = card({ ohlc: OHLC });
  return H.api.open().then(function () { click(H, ".sdt-vs-start"); return settle(); }).then(function () { click(H, ".sdt-vs-go"); return settle(); }).then(function () {
    var n = H.srv.puts.length;
    H.fx.down = true;   // the rates were fetched on 19 Dec (before 19–21 Dec's rates were out) and cannot be fetched now
    H.c.series = seriesTo("2026-12-21"); H.c.scanAt = finalAfter("2026-12-21"); H.clock.now = "2026-12-22T03:00:00.000Z";
    return H.api.update().then(settle).then(function () {
      t("no rate fetched after a day's ECB rate was out → that day is not written (no PUT) · รอค่าเงิน USD/THB ของวันที่ 19 ธ.ค.",
        H.srv.puts.length === n && /รอค่าเงิน USD\/THB ของวันที่ 19 ธ\.ค\./.test(text(H.html())), { puts: H.srv.puts.length - n, html: text(H.html()) });
      H.fx.down = false;
      H.c.pm = { state: "loading", sleeve: null };
      return H.api.update().then(settle);
    }).then(function () {
      t("PM still being read → nothing written yet (the real half would say unread)", H.srv.puts.length === n, H.srv.puts.length - n);
      H.c.pm = { state: "error", sleeve: null, error: "HTTP 500" };
      return H.api.update().then(settle);
    }).then(function () {
      var put = H.srv.puts[H.srv.puts.length - 1], last = put.run.book[put.run.book.length - 1];
      t("PM unreadable → the days are written, the newest marked unread · อ่านหน้า PM ไม่ได้ — ใช้ข้อมูลวันก่อน",
        H.srv.puts.length === n + 1 && last.date === "2026-12-21" && last.realNote === "pm-unread" && last.real === null &&
        /อ่านหน้า PM ไม่ได้ — ใช้ข้อมูลวันก่อน/.test(text(H.html())), { last: last, html: text(H.html()) });
    });
  });
});
step(function () {
  console.log("== the lock comes while a form is open ==");
  var H = card({ ohlc: OHLC });
  return H.api.open().then(function () { click(H, ".sdt-vs-start"); return settle(); }).then(function () { click(H, ".sdt-vs-go"); return settle(); }).then(function () {
    click(H, ".sdt-vs-in");
    H.el("#sdtVsFlowThb").value = "12345";
    H.c.locked = true;
    H.api.draw();
    t("a money form opened before the lock goes when it comes (its fields hold baht)", H.form() === "", H.form());
  });
});

// ---------------------------------------------------------------- the final review's fixes (I1–I4)
var FS = { holdings: [{ ticker: "AAA", quantity: 10, valueThb: 1, priced: true }], cashThb: 50000 };
function runTo17() {
  var P0 = card().P;
  var r = P0.startRun({ id: "run-f", now: 0, sleeve: FS, series: seriesTo("2026-12-17"), rates: { "2026-12-17": 35 }, d0: "2026-12-17" }).run;
  return clone(P0.advance(r, { series: seriesTo("2026-12-17"), scanAt: finalAfter("2026-12-17"), rates: { "2026-12-17": 35 }, settings: SET, failed: [], pm: FS, writtenAt: 1 }).run);
}
// the rates as kept: 17 + 18 Dec, fetched at `at`
function keptRates(at) { return { sdtPortRates_v1: { from: "2026-12-07", rates: { "2026-12-17": 35, "2026-12-18": 35 }, fetchedAt: Date.parse(at) } }; }
step(function () {
  // 2026-12-26 · the Dip rule in the system's book (sdtp-3): its trades and orders name the dip in the page's words · a SELL
  //   that leaves an unarmed tranche says how many shares it keeps
  console.log("== Dip in the system's book ==");
  var V = card().V, m = benchModel({ ticker: "QQQM", pct: 3.5, date: "2026-12-18" });
  m.run.trades = [{ date: "2026-12-18", ticker: "CCC", side: "buy", shares: 2.5, price: 10, thb: 875, cost: 2.63, why: "DIP" },
    { date: "2026-12-18", ticker: "BBB", side: "sell", shares: 3, price: 10, thb: 1050, cost: 3.15, why: "DIPSELL" }];
  m.run.orders = [{ ticker: "AAA", side: "sell", shares: 20, why: "SELL", keep: 10 }, { ticker: "CCC", side: "buy", shares: 2.5, why: "DIP" }];
  var x = text(V.cardHtml(m)), xl = text(V.cardHtml(Object.assign({}, m, { locked: true })));
  t("the book names its dip trades: ซื้อ Dip (CCC) · ขาย Dip (BBB) — not the bare DIP / DIPSELL", /ซื้อ Dip/.test(x) && /ขาย Dip/.test(x) && !/\bDIPSELL\b/.test(x) && !/\(DIP\)/.test(x), x.slice(0, 900));
  t("the orders line: ขาย AAA 20 หุ้น (SELL) · เก็บไม้ Dip 10 หุ้น · ซื้อ CCC 2.5 หุ้น (ซื้อ Dip)",
    /ขาย AAA 20 หุ้น \(SELL\) · เก็บไม้ Dip 10 หุ้น/.test(x) && /ซื้อ CCC 2\.5 หุ้น \(ซื้อ Dip\)/.test(x), (/ระบบจะทำวันทำการถัดไป:[^\n]*/.exec(x) || [""])[0].slice(0, 300));
  t("…locked: the shares kept are XXX like every share count", /เก็บไม้ Dip XXX หุ้น/.test(xl) && !/เก็บไม้ Dip 10/.test(xl));
  // the model passes keep through from the book (the card opened on a run whose last day ordered a SELL that keeps a tranche)
  var run = runTo17(), last = run.book[run.book.length - 1];
  last.system.orders = [{ ticker: "AAA", side: "sell", shares: 5, why: "SELL", keep: 5 }];
  var H = card({ server: { v: 1, run: run, past: [] }, local: keptRates("2026-12-17T23:00:00.000Z"), ctx: { pm: { state: "ok", sleeve: FS } } });
  return H.api.open().then(settle).then(function () {
    t("…read from the book: the orders line says เก็บไม้ Dip 5 หุ้น", /ขาย AAA 5 หุ้น \(SELL\) · เก็บไม้ Dip 5 หุ้น/.test(text(H.html())), text(H.html()).slice(0, 600));
  });
});
step(function () {
  console.log("== final review I4: a rate already kept is final ==");
  // fetched 18 Dec 15:30 UTC — after the ECB published 18 Dec's rate, before the 16:00 UTC rule — and Frankfurter down now
  var H = card({ server: { v: 1, run: runTo17(), past: [] }, local: keptRates("2026-12-18T15:30:00.000Z"), ctx: { pm: { state: "ok", sleeve: FS } } });
  H.fx.down = true;
  return H.api.open().then(function () { return H.api.update(); }).then(settle).then(function () {
    var put = H.srv.puts[H.srv.puts.length - 1];
    t("final review I4: the kept rates hold 18 Dec (fetched 15:30 UTC) → 18 Dec is written the next morning · no rate wait",
      !!put && put.run.book.map(function (d) { return d.date; }).join(",") === "2026-12-17,2026-12-18" && !/รอค่าเงิน/.test(text(H.html())),
      { puts: H.srv.puts.length, book: put && put.run.book.map(function (d) { return d.date; }), html: text(H.html()).slice(0, 300) });
  });
});
step(function () {
  console.log("== final review I3: the wait names the ticker ==");
  var H = card({ server: { v: 1, run: runTo17(), past: [] }, local: keptRates("2026-12-19T03:00:00.000Z"), ctx: { pm: { state: "ok", sleeve: FS }, failed: ["BBB"] } });
  return H.api.open().then(function () { return H.api.update(); }).then(settle).then(function () {
    t("final review I3: BBB failed to load → no PUT · รอราคาของ BBB ก่อนบันทึกวันที่ 18 ธ.ค. — กด Refresh / Scan Signals",
      H.srv.puts.length === 0 && /รอราคาของ BBB ก่อนบันทึกวันที่ 18 ธ\.ค\. — กด Refresh \/ Scan Signals/.test(text(H.html())), { puts: H.srv.puts.length, html: text(H.html()) });
  });
});
step(function () {
  console.log("== final review I1: PM gave no cash ==");
  var S = { holdings: [{ ticker: "AAA", quantity: 12, valueThb: 1, priced: true }], cashThb: null };
  var H = card({ server: { v: 1, run: runTo17(), past: [] }, local: keptRates("2026-12-19T03:00:00.000Z"), ctx: { pm: { state: "ok", sleeve: S } } });
  return H.api.open().then(function () { return H.api.update(); }).then(settle).then(function () {
    var put = H.srv.puts[H.srv.puts.length - 1], d = put && put.run.book[put.run.book.length - 1];
    t("final review I1: PM's cash unknown → 18 Dec records AAA 12 with the carried ฿50,000, realNote cash-kept",
      !!d && d.date === "2026-12-18" && d.realNote === "cash-kept" && d.real && d.real.holdings.AAA === 12 && d.real.cashThb === 50000, d);
    t("…the card says so: หน้า PM ยังไม่ได้กรอกเงินสด — พอร์ตจริงใช้เงินสดล่าสุดที่บันทึก + เงินเข้า / ออก",
      /หน้า PM ยังไม่ได้กรอกเงินสด — พอร์ตจริงใช้เงินสดล่าสุดที่บันทึก \+ เงินเข้า \/ ออก/.test(text(H.html())), text(H.html()));
  });
});
step(function () {
  console.log("== final review I2: both sides on the same day ==");
  // the real side now holds NEW, whose closes cannot be fetched → its value on 18 Dec is unknown
  var S = { holdings: [{ ticker: "AAA", quantity: 10, valueThb: 1, priced: true }, { ticker: "NEW", quantity: 5, valueThb: 1, priced: true }], cashThb: 50000 };
  var H = card({ server: { v: 1, run: runTo17(), past: [] }, local: keptRates("2026-12-19T03:00:00.000Z"), ctx: { pm: { state: "ok", sleeve: S } } });
  return H.api.open().then(function () { return H.api.update(); }).then(settle).then(function () {
    var x = text(H.html());
    t("final review I2: 18 Dec written but the real side unknown there → ณ ราคาปิด 17 ธ.ค. · มูลค่าวันที่ 18 ธ.ค. ยังคิดไม่ครบ (ราคาปิดบางตัวยังไม่มา) — เทียบกันที่ 17 ธ.ค.",
      H.srv.puts.length === 1 && /ณ ราคาปิด 17 ธ\.ค\./.test(x) && /มูลค่าวันที่ 18 ธ\.ค\. ยังคิดไม่ครบ \(ราคาปิดบางตัวยังไม่มา\) — เทียบกันที่ 17 ธ\.ค\./.test(x), { puts: H.srv.puts.length, html: x });
  });
});

step(function () {
  console.log("== 2026-12-24: QQQM's closes come with Refresh / Scan Signals ==");
  // QQQM 400 + 2 a day · 17 Dec 970 → 18 Dec 972 · the rate 35 both days → +0.2062%
  var QB = days(300, "2026-12-31").map(function (d, i) { return { date: d, close: 400 + 2 * i }; });
  var H = card({ server: { v: 1, run: runTo17(), past: [] }, local: keptRates("2026-12-19T03:00:00.000Z"), ctx: { pm: { state: "ok", sleeve: FS } }, ohlc: { QQQM: QB } });
  return H.api.open().then(settle).then(function () {
    t("opening the page fetches no QQQM (no prices on open — round six)", H.ohlcCalls.indexOf("QQQM") < 0, H.ohlcCalls);
    return H.api.refresh();
  }).then(settle).then(function () {
    var put = H.srv.puts[H.srv.puts.length - 1], d = put && put.run.book[put.run.book.length - 1], h = H.html(), x = text(h);
    t("Refresh / Scan Signals fetches QQQM with the outside closes · 18 Dec written", H.ohlcCalls.indexOf("QQQM") >= 0 && !!d && d.date === "2026-12-18", { ohlc: H.ohlcCalls, d: d });
    t("…QQQM is nothing the book keeps (not in the day's closes)", !!d && !(isObjT(d.closes) && Object.prototype.hasOwnProperty.call(d.closes, "QQQM")), d && d.closes);
    t("…the card: QQQM ถือเฉย ๆ +0.21% on the verdict's day (972 × 35 ÷ (970 × 35)) · its line and legend QQQM 100.2",
      /QQQM ถือเฉย ๆ\s*\+0\.21%/.test(x) && h.indexOf("sdt-vs-l-qqq") > 0 && /QQQM 100\.2/.test(x), x.slice(0, 500));
    var H2 = card({ server: { v: 1, run: runTo17(), past: [] }, local: keptRates("2026-12-19T03:00:00.000Z"), ctx: { pm: { state: "ok", sleeve: FS } } });
    return H2.api.open().then(function () { return H2.api.refresh(); }).then(settle).then(function () {
      var p2 = H2.srv.puts[H2.srv.puts.length - 1], d2 = p2 && p2.run.book[p2.run.book.length - 1];
      t("QQQM's fetch fails → 18 Dec is still written (QQQM never holds the book up) · ยังไม่มีราคาปิด QQQM ของวันที่ 18 ธ.ค.",
        H2.ohlcCalls.indexOf("QQQM") >= 0 && !!d2 && d2.date === "2026-12-18" && /ยังไม่มีราคาปิด QQQM ของวันที่ 18 ธ\.ค\./.test(text(H2.html())), { d: d2, html: text(H2.html()).slice(0, 400) });
    });
  });
});
function isObjT(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
