"use strict";
// ============================================================
// /signals — the phone page of Model 8 signals (public/signals-page.js · 2026-12-17 · round eight · Model 8 2026-12-29;
//   the coins keep Model 7C)
//   node scripts/signals-page-test.js
//
// spec: docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md §2
//   · draws at once from what this phone kept (settings copy · scan · AI Portfolio Manager read) — before any fetch answers
//   · reads the copy (?doc=sdt) and AI Portfolio Manager (two GETs) · scans again only when a newer final close can exist
//     or the copy watches a ticker the scan lacks (SystemTradingStore.needsScan) · "สแกนใหม่" forces it
//   · SELL → REDUCE 50% → BUY → เติมกลับ, each with day N of 3, the weights (now → target), the close in dollars
//   · no copy on the server → Model 7C's defaults, said in a yellow note · a manual source uses the copy's holdings
//   · source AI Portfolio Manager and no read at all → no list (a red card, a retry) — never judged on empty holdings
//   · writes the alerts (so /home and the menu badge on this phone agree) · never writes anything to the server
//   · no baht, no share counts
// Real engine + store + page in a vm; synthetic prices; fetch is a stub (no network).
// ============================================================
var fs = require("fs"), path = require("path"), vm = require("vm");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  console.error("  ✗ " + name + (extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 700) : ""));
}
function read(f) { return fs.readFileSync(path.join(__dirname, "..", "public", f), "utf8"); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---- fixtures: closes to Mon 14 Dec 2026 · the clock Tue 15 Dec 03:00Z (Monday's bar final at 00:00Z)
var LAST = "2026-12-14", NOW = Date.parse("2026-12-15T03:00:00.000Z");
function chain(start, parts) { var out = [], p = start; parts.forEach(function (s) { for (var i = 0; i < s[0]; i++) { p += s[1]; out.push(Math.round(p * 100) / 100); } }); return out; }
function bars(closes) { var end = Date.parse(LAST + "T00:00:00Z"); return closes.map(function (c, i) { return { date: new Date(end - (closes.length - 1 - i) * 864e5).toISOString().slice(0, 10), close: c }; }); }
var CRASH = function () { return bars(chain(100, [[287, 1], [1, -250]])); };   // held → SELL, day 1 ($137)
var DIP90 = function () { return bars(chain(100, [[287, 1], [1, -90]])); };    // held → REDUCE 50%, day 1 ($297)
var JUMP = function () { return bars(chain(300, [[287, -0.5], [1, 200]])); };  // not held → BUY · held below its band → เติมกลับ ($356.50)
var UP = function () { return bars(chain(100, [[288, 1]])); };                  // held, healthy all along → HOLD
var DOWN = function () { return bars(chain(500, [[288, -1]])); };               // not held, below SMA 200 → nothing
function world(tk) { return tk === "META" ? CRASH() : tk === "MSFT" ? DIP90() : tk === "SHOP" || tk === "HOOD" ? JUMP() : tk === "PLTR" ? UP() : DOWN(); }

var GRADES = [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }];
var COPY_TK = ["PLTR", "META", "SHOP", "MSFT", "AMZN", "HOOD"];
var COPY = { v: 1, updatedAt: "2026-12-14T12:00:00.000Z", config: { savedAt: 1797000000000, grades: GRADES,
  gradeOf: { PLTR: "A", META: "A", SHOP: "A", MSFT: "B", AMZN: "B", HOOD: "C" }, tickers: COPY_TK,
  holdings: ["PLTR", "META", "MSFT", "HOOD"], weights: { PLTR: 15, META: 15, MSFT: 8, HOOD: 2 }, source: "manual" } };

// AI Portfolio Manager's two answers (the System Daily Trading test's shapes): META 18.75% · PLTR 11.25% held
function pmRow(sym, mv) { return { canonicalSymbol: sym, isHolding: true, marketValue: mv, assetName: sym + " Inc", assetType: "stock", portfolioBucket: "" }; }
function pmDoc(cash) { return { data: { currentQuarter: "2026-Q4", quarters: { "2026-Q4": { assets: [{ type: "foreign-stock", name: "หุ้นนอก", manualValue: 7500000 }] } }, foreignSleeve: { cash: cash, updatedAt: "2026-12-14T10:00:00.000Z" } } }; }
var PM_OK = { holdings: [pmRow("META", 1500000), pmRow("PLTR", 900000), pmRow("QQQM", 3000000), pmRow("SGOV", 600000)], portfolio: pmDoc(2000000) };

// ---- a page in a vm
function Root() { this._html = ""; this.draws = 0; this.listeners = {}; this.id = "sgRoot"; }
Object.defineProperty(Root.prototype, "innerHTML", { get: function () { return this._html; }, set: function (v) { this._html = String(v); this.draws++; } });
Root.prototype.addEventListener = function (ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); };
Root.prototype.click = function (act) {
  var target = { closest: function (sel) { return sel === "[data-sg]" ? { getAttribute: function (k) { return k === "data-sg" ? act : null; }, disabled: false } : null; } };
  (this.listeners.click || []).forEach(function (fn) { fn({ type: "click", target: target }); });
};
function load(o) {
  o = o || {};
  var store = {}, big = {}, clock = { now: o.now || NOW };
  Object.keys(o.local || {}).forEach(function (k) { store[k] = typeof o.local[k] === "string" ? o.local[k] : JSON.stringify(o.local[k]); });
  Object.keys(o.big || {}).forEach(function (k) { big[k] = JSON.stringify(o.big[k]); });
  // answers.journal = Decision Journal's document (2026-12-18 · บันทึกว่าไม่ทำ): undefined = none yet → { data: null } · a number
  // = that HTTP status · "throw" = offline
  var calls = [], log = [], answers = { remote: o.remote, pm: o.pm, journal: o.journal }, gate = o.gate || null;
  var root = new Root(), win = {};
  var doc = { readyState: o.ready === false ? "loading" : "complete", listeners: {},
    getElementById: function (id) { return id === "sgRoot" ? root : null; },
    addEventListener: function (ev, fn) { (doc.listeners[ev] = doc.listeners[ev] || []).push(fn); } };
  var RealDate = Date;
  var FakeDate = function (a) { return arguments.length ? new RealDate(a) : new RealDate(clock.now); };
  FakeDate.now = function () { return clock.now; }; FakeDate.parse = RealDate.parse; FakeDate.UTC = RealDate.UTC; FakeDate.prototype = RealDate.prototype;
  function res(status, body) { return { ok: status >= 200 && status < 300, status: status, json: function () { return Promise.resolve(body); } }; }
  function answer(a, okBody) {
    if (a === "throw") return Promise.reject(new TypeError("Failed to fetch"));
    if (typeof a === "number") return Promise.resolve(res(a, { error: "nope" }));
    return Promise.resolve(res(200, okBody(a)));
  }
  var ctx = { console: console, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean, isFinite: isFinite, RegExp: RegExp, Error: Error,
    TypeError: TypeError, Intl: Intl, Date: FakeDate, document: doc, setTimeout: setTimeout, clearTimeout: clearTimeout,
    addEventListener: function (ev, fn) { (win[ev] = win[ev] || []).push(fn); }, dispatchEvent: function () { return true }, CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    BigCache: { get: function (k) { return Promise.resolve(Object.prototype.hasOwnProperty.call(big, k) ? JSON.parse(big[k]) : null); }, set: function (k, v) { big[k] = JSON.stringify(v); return Promise.resolve(true); } },
    localStorage: { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
    fetch: function (url, opts) {
      var u = String(url), method = opts && opts.method ? opts.method : "GET";
      log.push(method + " " + u);
      var go = function () {
        if (u === "/api/portfolio?doc=sdt") return answer(answers.remote, function (a) { return { data: a === undefined ? null : JSON.parse(JSON.stringify(a)) }; });
        if (u === "/api/portfolio?doc=journal") return answer(answers.journal, function (a) { return { data: a === undefined ? null : JSON.parse(JSON.stringify(a)) }; });
        if (u.indexOf("/api/portfolio-holdings") === 0) return answer(answers.pm, function (a) { return { data: a ? a.holdings : [] }; });
        if (u.indexOf("/api/portfolio") === 0) return answer(answers.pm, function (a) { return a ? a.portfolio : { data: null }; });
        if (u.indexOf("/api/ohlc") === 0) {
          calls.push(u);
          var m = /symbol=([^&]+)/.exec(u), tk = m ? decodeURIComponent(m[1]) : "", b = (o.series || world)(tk);
          if (b === "throw") return Promise.reject(new TypeError("offline"));
          if (b === undefined) return Promise.resolve(res(502, { error: "boom", bars: [] }));
          return Promise.resolve(res(200, { symbol: tk, bars: b, sourceType: "LIVE_MARKET_DATA", fetchedAt: new RealDate(clock.now).toISOString() }));
        }
        return Promise.reject(new Error("unexpected " + u));
      };
      return gate ? gate.then(go) : go();
    } };
  ctx.window = ctx;
  vm.createContext(ctx);
  // 2026-12-18: o.crypto loads system-trading-crypto.js (BTC + ETH) as signals.html does — left out, the page is the
  // stocks' page the older checks were written against (their request counts have no coin in them)
  ["technical-indicators.js", "model8-rules.js", "system-trading-engine.js"].concat(o.crypto ? ["system-trading-crypto.js"] : [], ["foreign-sleeve.js", "system-trading-pm.js", "system-trading-store.js"]).forEach(function (f) { vm.runInContext(read(f), ctx, { filename: f }); });
  var src = null;
  try { src = read("signals-page.js"); } catch (e) { src = null; }
  if (src) vm.runInContext(src, ctx, { filename: "signals-page.js" });
  return { ctx: ctx, P: ctx.SignalsPage, S: ctx.SystemTradingStore, root: root, store: store, big: big, calls: calls, log: log, answers: answers, clock: clock, doc: doc, win: win,
    kept: function (k) { return Object.prototype.hasOwnProperty.call(big, k) ? JSON.parse(big[k]) : null; } };
}
function card(html, tk) { var i = html.indexOf('data-tk="' + tk + '"'); if (i < 0) return ""; return html.slice(html.lastIndexOf("<article", i), html.indexOf("</article>", i)); }
function text(h) { return h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "); }

// a scan that is already kept (what the page saved on an earlier visit): the world above, fetched at 15 Dec 00:10Z
function keptScan(tickers, at) {
  var ST = load().ctx.SystemTrading, series = {};
  (tickers || COPY_TK).forEach(function (tk) { series[tk] = ST.cleanSeries(world(tk), at); });
  // 2026-12-29 (Model 8): days 800 and a QQQ part — a kept scan without them is a 7C one (isOldScan) and is scanned again
  return { v: 1, series: series, failed: [], cached: false, scanAt: at, scannedAt: at, tickers: (tickers || COPY_TK).slice(), ok: true, days: 800,
    qqq: { series: ST.cleanSeries(world("QQQ"), at), at: at, tried: at } };
}
var AT_FRESH = Date.parse("2026-12-15T00:10:00Z");

(async function () {
  var A = load({ remote: COPY, ready: false });
  t("signals-page.js loads: window.SignalsPage", !!A.P && typeof A.P.open === "function" && typeof A.P.modelOf === "function" && typeof A.P.html === "function");
  if (!A.P) { console.log((pass + fail) + " checks · " + pass + " passed · " + fail + " failed"); process.exit(1); }

  // ---- first visit: nothing kept → reads the copy, scans, draws ----
  console.log("== first visit ==");
  t("a document still loading: nothing fetched yet", A.log.length === 0);
  (A.doc.listeners.DOMContentLoaded || []).forEach(function (fn) { fn({}); });
  var firstHtml = A.root.innerHTML;
  t("it draws at once, before any answer: the title and a first-scan line", /สัญญาณ Model 8/.test(firstHtml) && !/Model 7C/.test(firstHtml) && /กำลัง/.test(firstHtml), firstHtml.slice(0, 300));
  await A.P.open(A.root);
  var h = A.root.innerHTML;
  t("the copy was read (GET ?doc=sdt) and the copy's 6 tickers were scanned, then QQQ (Model 8's half lot · days 800)", A.log.indexOf("GET /api/portfolio?doc=sdt") >= 0 && A.calls.length === 7 &&
    A.calls[6] === "/api/ohlc?symbol=QQQ&days=800", { log: A.log.slice(0, 4), n: A.calls.length });
  t("nothing was written to the server (every call a GET)", A.log.every(function (l) { return l.indexOf("GET ") === 0; }), A.log);
  t("source manual: AI Portfolio Manager is still read (harmless), but the copy's holdings are the ones judged", /data-tk="META"/.test(h) && /data-tk="HOOD"/.test(h));
  function pos(s) { return h.indexOf('data-tk="' + s + '"'); }
  t("order: SELL (META) → REDUCE 50% (MSFT) → BUY (SHOP) → เติมกลับ (HOOD)", pos("META") > 0 && pos("META") < pos("MSFT") && pos("MSFT") < pos("SHOP") && pos("SHOP") < pos("HOOD"), [pos("META"), pos("MSFT"), pos("SHOP"), pos("HOOD")]);
  t("PLTR (HOLD) and AMZN (nothing) have no card", pos("PLTR") < 0 && pos("AMZN") < 0);
  t("SELL card: the word, the grade, ขายทั้งหมด with what is held, the close in dollars", /sg-kind">SELL</.test(card(h, "META")) && /Grade A/.test(card(h, "META")) && /ขายทั้งหมด/.test(card(h, "META")) && /ถืออยู่ 15%/.test(card(h, "META")) && /\$137\.00/.test(card(h, "META")), card(h, "META"));
  t("REDUCE card: held 8% → ลดเหลือ 4%", /sg-kind">REDUCE 50%</.test(card(h, "MSFT")) && /ถืออยู่ 8% → ลดเหลือ 4%/.test(text(card(h, "MSFT"))), text(card(h, "MSFT")));
  t("BUY card: ซื้อถึง 15% · $356.50", /sg-kind">BUY</.test(card(h, "SHOP")) && /ซื้อถึง 15%/.test(card(h, "SHOP")) && /\$356\.50/.test(card(h, "SHOP")), text(card(h, "SHOP")));
  t("เติมกลับ card: held 2% → เติมกลับถึง 5%", /sg-kind">เติมกลับ</.test(card(h, "HOOD")) && /ถืออยู่ 2% → เติมกลับถึง 5%/.test(text(card(h, "HOOD"))), text(card(h, "HOOD")));
  t("each card says day 1 of 3 with dots and a text alternative", /aria-label="วันที่ 1 จาก 3"/.test(card(h, "META")) && /●○○/.test(card(h, "META")) && /วันที่ 1\/3/.test(card(h, "SHOP")));
  t("…and the close its condition first held on (เงื่อนไขครบตั้งแต่ 14 ธ.ค.)", /เงื่อนไขครบตั้งแต่ 14 ธ\.ค\./.test(card(h, "META")), text(card(h, "META")));
  t("the status line says the close's date and the scan's time", /ราคาปิด 14 ธ\.ค\./.test(h) && /สแกน 15 ธ\.ค\. 10:00 น\./.test(h), (/sg-status[^>]*>([^<]*)/.exec(h) || [])[1]);
  t("no baht anywhere · no share count · no title / aria-label with ฿ or $", h.indexOf("฿") < 0 && !/\d[\d,.]*\s*หุ้น/.test(text(h)) &&!/(title|aria-label)="[^"]*[฿$]/.test(h));
  t("the scan is kept for the next visit (sdt_scan_v1) and the copy too (sdtRemoteConfig_v1)", !!A.kept("sdt_scan_v1") && A.kept("sdt_scan_v1").tickers.length === 6 && !!A.store.sdtRemoteConfig_v1);
  var al = JSON.parse(A.store.sdtAlerts_v1 || "null");
  t("the alerts are written (so /home and the menu on this phone agree): META SELL · MSFT REDUCE · SHOP BUY · HOOD TOPUP", !!al && same(al.items.map(function (a) { return a.ticker + ":" + a.kind; }).sort(), ["HOOD:TOPUP", "META:SELL", "MSFT:REDUCE", "SHOP:BUY"]), al);
  t("the footer links to the full page", /href="\/system-daily-trading"/.test(h));

  // ---- second visit: kept scan is fresh → no price fetched, drawn from what is kept before any answer ----
  console.log("== a later visit ==");
  var gateOpen;
  var B = load({ remote: COPY, pm: PM_OK, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: COPY.config.savedAt, at: NOW - 3600e3 } }, big: { sdt_scan_v1: keptScan(null, AT_FRESH) },
    gate: new Promise(function (r) { gateOpen = r; }) });
  var opening = B.P.open(B.root);
  await new Promise(function (r) { setTimeout(r, 5); });
  t("drawn from what is kept while every request is still on its way (META's SELL is there already)", /data-tk="META"/.test(B.root.innerHTML) && /sg-kind">SELL</.test(card(B.root.innerHTML, "META")), B.root.innerHTML.slice(0, 400));
  gateOpen();
  await opening;
  t("a kept scan fetched after the newest final bar → no price fetched", B.calls.length === 0, B.calls.length);
  B.root.click("scan");
  await B.P.state.busy;
  await new Promise(function (r) { setTimeout(r, 5); });
  t("สแกนใหม่ forces a scan (6 requests + QQQ)", B.calls.length === 7, B.calls.length);

  // ---- the rescan rule ----
  console.log("== when the phone scans again ==");
  var C = load({ remote: COPY, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } }, big: { sdt_scan_v1: keptScan(null, Date.parse("2026-12-14T21:59:00Z")) } });
  await C.P.open(C.root);
  // 2026-12-30: a US close is final at 22:00 UTC of its own day (05:00 Thai) — Monday's from Mon 22:00Z
  t("a kept scan from before Monday 22:00Z (Monday's close not final then) → scanned again", C.calls.length === 7, C.calls.length);
  var Cm = load({ remote: COPY, now: Date.parse("2026-12-14T03:00:00Z"), local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } }, big: { sdt_scan_v1: keptScan(null, Date.parse("2026-12-12T08:00:00Z")) } });
  await Cm.P.open(Cm.root);
  t("Monday morning with Saturday's scan → no scan (no close over the weekend)", Cm.calls.length === 0, Cm.calls.length);
  var more = JSON.parse(JSON.stringify(COPY)); more.config.tickers.push("NVDA"); more.config.gradeOf.NVDA = "C";
  var D = load({ remote: more, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } }, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await D.P.open(D.root);
  t("the copy now watches NVDA, which the kept scan lacks → scanned again with 7 tickers (+ QQQ)", D.calls.length === 8 && D.calls.some(function (u) { return u.indexOf("NVDA") > 0; }), D.calls.length);

  // ---- no copy on the server → defaults ----
  console.log("== no copy ==");
  var E = load({ remote: undefined, pm: PM_OK });
  await E.P.open(E.root);
  var eh = E.root.innerHTML;
  t("no copy on the server → the default 19 tickers are scanned (+ QQQ)", E.calls.length === 20, E.calls.length);
  t("…with a yellow note saying so and how to send one", /sg-note sg-note-warn/.test(eh) && /ใช้ค่าตั้งมาตรฐาน/.test(eh) && /System Daily Trading บนคอม/.test(eh), eh.slice(0, 600));
  t("…holdings from AI Portfolio Manager: META (held, crashing) is a SELL", /sg-kind">SELL</.test(card(eh, "META")) && /ถืออยู่ 18\.75%/.test(card(eh, "META")), text(card(eh, "META")));
  var Ek = load({ remote: undefined, pm: PM_OK, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } } });
  await Ek.P.open(Ek.root);
  t("the server says there is no copy any more → the kept one is dropped and the defaults are used", !Ek.store.sdtRemoteConfig_v1 && Ek.calls.length === 20 && /ใช้ค่าตั้งมาตรฐาน/.test(Ek.root.innerHTML));
  var Ee = load({ remote: 500, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } }, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await Ee.P.open(Ee.root);
  t("the copy cannot be read → the kept one is used, with a quiet note", /data-tk="HOOD"/.test(Ee.root.innerHTML) && /อ่านค่าตั้งล่าสุดไม่ได้/.test(Ee.root.innerHTML) && !/sg-note-warn/.test(Ee.root.innerHTML), Ee.root.innerHTML.slice(0, 500));

  // ---- source AI Portfolio Manager and no read ----
  console.log("== AI Portfolio Manager unreadable ==");
  var pmCopy = JSON.parse(JSON.stringify(COPY)); pmCopy.config.source = "pm"; pmCopy.config.holdings = []; pmCopy.config.weights = {};
  var F = load({ remote: pmCopy, pm: 401, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await F.P.open(F.root);
  var fh = F.root.innerHTML;
  t("source PM, the read fails (401) and nothing is kept → no signal list at all", !/<article/.test(fh), fh.slice(0, 500));
  t("…a red card says why, with a retry button", /sg-block/.test(fh) && /อ่านหุ้นที่ถือจาก AI Portfolio Manager ไม่ได้/.test(fh) && /รหัสผ่าน|401/.test(fh) && /data-sg="retry"/.test(fh), fh.slice(0, 600));
  t("…and no alert list is written from it", !F.store.sdtAlerts_v1);
  F.answers.pm = PM_OK;
  F.root.click("retry");
  await F.P.state.busy;
  await new Promise(function (r) { setTimeout(r, 5); });
  t("retry after logging in → read, judged: META SELL", /sg-kind">SELL</.test(card(F.root.innerHTML, "META")) && !/sg-block/.test(F.root.innerHTML), F.root.innerHTML.slice(0, 400));
  var G = load({ remote: pmCopy, pm: "throw", big: { sdt_scan_v1: keptScan(null, AT_FRESH), sdt_pm_v1: { view: load().ctx.SystemTradingPM.viewOf(PM_OK.holdings, PM_OK.portfolio, { now: NOW }), at: NOW - 864e5 } } });
  await G.P.open(G.root);
  t("offline, but a read is kept → judged on it, with a quiet note", /sg-kind">SELL</.test(card(G.root.innerHTML, "META")) && /ใช้หุ้นที่ถือจากครั้งก่อน/.test(G.root.innerHTML), G.root.innerHTML.slice(0, 500));

  // ---- nothing to do / no price ----
  console.log("== quiet day · no price ==");
  var calm = JSON.parse(JSON.stringify(COPY)); calm.config.tickers = ["PLTR", "AMZN"]; calm.config.holdings = ["PLTR"]; calm.config.weights = { PLTR: 12 }; calm.config.gradeOf = { PLTR: "A", AMZN: "B" };
  var H = load({ remote: calm });
  await H.P.open(H.root);
  t("no live signal → a calm card: วันนี้ไม่มีสัญญาณ — ถือตามเดิม, and what is watched / held", /sg-calm/.test(H.root.innerHTML) && /วันนี้ไม่มีสัญญาณ — ถือตามเดิม/.test(H.root.innerHTML) && /ติดตาม 2 ตัว · ถืออยู่ 1 ตัว/.test(H.root.innerHTML), H.root.innerHTML.slice(0, 600));
  var I = load({ remote: COPY, series: function () { return undefined; } });
  await I.P.open(I.root);
  t("no price at all and nothing kept → a red card with a retry, no list", /sg-block/.test(I.root.innerHTML) && /ดึงราคาไม่ได้/.test(I.root.innerHTML) && /data-sg="retry"/.test(I.root.innerHTML) && !/<article/.test(I.root.innerHTML), I.root.innerHTML.slice(0, 500));
  var J = load({ remote: COPY, series: function (tk) { return tk === "AMZN" ? undefined : world(tk); } });
  await J.P.open(J.root);
  t("a ticker without prices is named (ดึงราคาไม่ได้: AMZN) and the rest are judged", /ดึงราคาไม่ได้: AMZN/.test(J.root.innerHTML) && /data-tk="META"/.test(J.root.innerHTML), J.root.innerHTML.slice(0, 600));

  // ---- the page left open overnight (independent review, round eight): a phone resumes a home-screen app without a
  // reload — brought back on screen, the page draws again (the day count moves) and scans when a newer close can exist
  console.log("== left open overnight ==");
  function fire(list, ev) { (list || []).forEach(function (fn) { fn(ev); }); }
  async function settle(X) { await new Promise(function (r) { setTimeout(r, 5); }); await (X.P.state.busy || Promise.resolve()); await new Promise(function (r) { setTimeout(r, 5); }); }
  var R = load({ remote: COPY });
  await R.P.open(R.root);
  var n0 = R.calls.length;
  R.clock.now = Date.parse("2026-12-15T15:00:00.000Z");
  R.doc.visibilityState = "visible";
  fire(R.doc.listeners.visibilitychange, { type: "visibilitychange" });
  await settle(R);
  t("brought back the same day (no newer close) → no price fetched", R.calls.length === n0, R.calls.length - n0);
  R.clock.now = Date.parse("2026-12-16T01:00:00.000Z");
  R.doc.visibilityState = "hidden";
  fire(R.doc.listeners.visibilitychange, { type: "visibilitychange" });
  await settle(R);
  t("hidden → nothing fetched", R.calls.length === n0, R.calls.length - n0);
  R.doc.visibilityState = "visible";
  fire(R.doc.listeners.visibilitychange, { type: "visibilitychange" });
  await settle(R);
  t("brought back after Wednesday 00:00 UTC (Tuesday's close final) → it scans again", R.calls.length === n0 + COPY_TK.length + 1, R.calls.length - n0);
  t("…and the status line shows the new scan (16 ธ.ค. 08:00 น.)", /สแกน 16 ธ\.ค\. 08:00 น\./.test(R.root.innerHTML), R.root.innerHTML.slice(0, 300));
  var Q = load({ remote: COPY, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await Q.P.open(Q.root);
  t("(a kept scan of 15 Dec 00:10Z, opened Tue → SELL META on day 1/3)", /วันที่ 1\/3/.test(card(Q.root.innerHTML, "META")), card(Q.root.innerHTML, "META"));
  var nq = Q.calls.length;
  Q.clock.now = Date.parse("2026-12-16T01:00:00.000Z");
  fire(Q.win.pageshow, { type: "pageshow", persisted: true });
  await settle(Q);
  t("pageshow from the back-forward cache → scans again too", Q.calls.length === nq + COPY_TK.length + 1, Q.calls.length - nq);
  t("…and the day count moved: META SELL is now day 2/3", /วันที่ 2\/3/.test(card(Q.root.innerHTML, "META")), card(Q.root.innerHTML, "META"));

  // ---- 2026-12-18 · the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ" — this browser keeps settings of its
  // own (the full page judges with them) that differ from the copy this page judges with ----
  console.log("== two sets of settings ==");
  var MINE = { capitalThb: 500000, grades: GRADES, gradeOf: COPY.config.gradeOf, tickers: COPY_TK.concat(["CRWD"]), holdings: COPY.config.holdings, weights: COPY.config.weights, source: "manual" };
  var W = load({ remote: COPY, local: { sdtConfig_v2: MINE } });
  await W.P.open(W.root);
  var wh = W.root.innerHTML;
  t("own settings that differ from the copy: still judged with the copy (its 6 tickers + QQQ scanned · META's SELL shown)", W.calls.length === 7 && /data-tk="META"/.test(wh), W.calls.length);
  t("…a yellow note says the full page on this browser uses another set, and how they differ: หน้าเต็มมี CRWD · ชุดนี้ไม่มี",
    /sg-note-warn/.test(wh) && text(wh).indexOf("หน้าเต็มในเครื่องนี้ใช้ค่าตั้งอีกชุด") >= 0 && text(wh).indexOf("หน้าเต็มมี CRWD · ชุดนี้ไม่มี") >= 0, text(wh).slice(0, 500));
  t("…and sends the user to the full page to pick", text(wh).indexOf("เปิดหน้าเต็มเพื่อเลือกชุดที่จะใช้") >= 0);
  t("…no alert list is written from it: /home and the menu keep what the full page wrote", !W.store.sdtAlerts_v1, W.store.sdtAlerts_v1);
  t("…nothing written to the server, and this browser's settings untouched", W.log.every(function (l) { return l.indexOf("GET ") === 0; }) && W.store.sdtConfig_v2 === JSON.stringify(MINE));
  // the user picks on the full page (another tab): brought back on screen, the note goes and the alerts are written again
  W.store.sdtConfig_v2 = JSON.stringify(Object.assign({}, COPY.config, { capitalThb: 500000 }));
  W.doc.visibilityState = "visible";
  fire(W.doc.listeners.visibilitychange, { type: "visibilitychange" });
  await settle(W);
  t("…the user picks the same set on the full page → brought back, the note is gone and the alerts are written",
    text(W.root.innerHTML).indexOf("หน้าเต็มในเครื่องนี้") < 0 && !!W.store.sdtAlerts_v1, text(W.root.innerHTML).slice(0, 300));
  var WO = load({ remote: COPY, local: { sdtConfig_v2: Object.assign({}, MINE, { tickers: COPY_TK.slice(0, 5) }) } });
  await WO.P.open(WO.root);
  t("own settings lacking a ticker of the copy → ชุดนี้มี HOOD · หน้าเต็มไม่มี", text(WO.root.innerHTML).indexOf("ชุดนี้มี HOOD · หน้าเต็มไม่มี") >= 0, text(WO.root.innerHTML).slice(0, 400));
  var WG = load({ remote: COPY, local: { sdtConfig_v2: Object.assign({}, MINE, { tickers: COPY_TK, source: "pm" }) } });
  await WG.P.open(WG.root);
  t("the same tickers, another setting differs → รายชื่อหุ้นตรงกัน แต่ค่าอื่นต่างกัน", text(WG.root.innerHTML).indexOf("รายชื่อหุ้นตรงกัน แต่ค่าอื่นต่างกัน") >= 0, text(WG.root.innerHTML).slice(0, 400));
  var WS = load({ remote: COPY, local: { sdtConfig_v2: Object.assign({}, COPY.config, { capitalThb: 500000, savedAt: 5 }) } });
  await WS.P.open(WS.root);
  t("own settings the same as the copy (the capital and savedAt are not settings of the copy) → no note, the alerts written as before",
    text(WS.root.innerHTML).indexOf("หน้าเต็มในเครื่องนี้") < 0 && !!WS.store.sdtAlerts_v1);

  // ---- 2026-12-18 · the user: the full page showed "ไม่มีข้อมูลราคา" for CRWD MRVL ORCL DUOL ANET — the tickers only this
  // browser's own settings watch. /signals scanned the copy's narrower list and kept it in the one scan slot the full page
  // reads back on open (it fetches nothing on open), so those tickers had no price there ----
  console.log("== the scan kept for the full page ==");
  var STALE = Date.parse("2026-12-14T21:59:00Z");   // before Monday 22:00Z (2026-12-30: a US close at 05:00 Thai): Monday's close was not final → /signals scans again
  var fullScan = keptScan(MINE.tickers, STALE);
  var X = load({ remote: COPY, local: { sdtConfig_v2: MINE }, big: { sdt_scan_v1: fullScan } });
  await X.P.open(X.root);
  t("own settings watch CRWD, the copy does not: /signals still scans the copy's 6", X.calls.length === 7 && !X.calls.some(function (u) { return u.indexOf("CRWD") > 0; }), X.calls.length);
  t("…and shows what it scanned (META's SELL)", /data-tk="META"/.test(X.root.innerHTML));
  var xk = X.kept("sdt_scan_v1");
  t("…but the scan the full page reads back is NOT replaced by the narrower one: CRWD's prices stay kept",
    !!xk && xk.tickers.indexOf("CRWD") >= 0 && !!xk.series.CRWD && xk.scannedAt === STALE, xk && { tickers: xk.tickers, scannedAt: xk.scannedAt });
  var XO = load({ remote: COPY, local: { sdtConfig_v2: Object.assign({}, MINE, { tickers: COPY_TK.slice(0, 5) }) }, big: { sdt_scan_v1: keptScan(COPY_TK.slice(0, 5), STALE) } });
  await XO.P.open(XO.root);
  var xok = XO.kept("sdt_scan_v1");
  t("own settings watching fewer than the copy (no HOOD): the copy's scan covers them all → kept as before",
    !!xok && xok.tickers.length === 6 && xok.scannedAt > STALE, xok && { n: xok.tickers.length, scannedAt: xok.scannedAt });
  var XD = load({ remote: COPY, local: { sdtConfig_v2: { capitalThb: 500000 } }, big: { sdt_scan_v1: keptScan(null, STALE) } });
  await XD.P.open(XD.root);
  var xdk = XD.kept("sdt_scan_v1");
  t("own settings that never named tickers watch the default 19: a scan of the copy's 6 is not kept for the full page",
    !!xdk && xdk.scannedAt === STALE, xdk && xdk.scannedAt);

  // ---- 2026-12-18 · บันทึกว่าไม่ทำ (the user: "เผื่ออยากจะถือ หรือ อยากจะไม่ทำตามกฎ"): a signal the user chose not to act on
  // is an entry the full page wrote in Decision Journal. Read here too (GET ?doc=journal — nothing written): its card steps
  // aside into a quiet line, its alert is kept as found (every reader leaves it out), undone only on the full page ----
  console.log("== signals the user chose not to act on ==");
  // barDate = the close the user saw when skipping (12-14 unless said) — a run in force on it is the run skipped
  function skipE(id, tk, kind, since, why, barDate) {
    return { id: id, createdAt: "2026-12-15T02:00:00.000Z", updatedAt: "2026-12-15T02:00:00.000Z", deletedAt: null, date: "2026-12-14", symbol: tk, label: "",
      context: { event: "", feelings: [], note: "" }, view: { direction: "unsure", horizonDays: 30 }, action: { kind: kind === "BUY" ? "none" : "hold", plan: why || "", tradeIds: [] },
      rules: { model: "m7c", state: "sell" }, verdict: { model: "m7c", compliance: "n/a" }, review: { reviewedAt: null, selfVerdict: null, lesson: "" }, source: "sdt",
      signal: { kind: kind, since: since, date: barDate || "2026-12-14", close: 137 } };
  }
  var Y = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [skipE("e_skm", "META", "SELL", LAST, "อยากถือต่อ")], trades: [] }, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await Y.P.open(Y.root);
  var yh = Y.root.innerHTML;
  t("Decision Journal is read (GET ?doc=journal) — nothing is written", Y.log.indexOf("GET /api/portfolio?doc=journal") >= 0 && Y.log.every(function (l) { return l.indexOf("GET ") === 0; }), Y.log);
  t("META's SELL (บันทึกว่าไม่ทำ on the full page) has no card · MSFT's REDUCE, SHOP's BUY and HOOD's เติมกลับ still do",
    card(yh, "META") === "" && !!card(yh, "MSFT") && !!card(yh, "SHOP") && !!card(yh, "HOOD"), text(yh).slice(0, 500));
  t("…a quiet line names it — SELL META · ถือต่อ · the reason — and says the full page is where to undo it",
    /บันทึกว่าไม่ทำ/.test(text(yh)) && /SELL META ถือต่อ/.test(text(yh)) && /อยากถือต่อ/.test(text(yh)) && /หน้าเต็ม/.test(text(yh)), text(yh).slice(0, 900));
  t("…kept for /home and the menu on this phone (sdtSkips_v1) · the alerts kept as found (META in them) — the reader leaves META out",
    JSON.parse(Y.store.sdtSkips_v1).items[0].ticker === "META" && JSON.parse(Y.store.sdtAlerts_v1).items.some(function (a) { return a.ticker === "META"; }) &&
      Y.S.readAlerts(NOW).every(function (a) { return a.ticker !== "META"; }) && Y.S.readAlerts(NOW).length === 3);
  var YO = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [skipE("e_old", "META", "SELL", "2026-11-02", "", "2026-11-05")], trades: [] }, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await YO.P.open(YO.root);
  t("a skip of an earlier run of META SELL (another first day) hides nothing — a new run is a new signal", !!card(YO.root.innerHTML, "META") && !/บันทึกว่าไม่ทำ/.test(YO.root.innerHTML));
  var YE = load({ remote: COPY, journal: 401, big: { sdt_scan_v1: keptScan(null, AT_FRESH) },
    local: { sdtSkips_v1: { v: 1, items: [{ id: "e_skm", ticker: "META", kind: "SELL", since: LAST, date: LAST, close: 137, at: "2026-12-14", why: "", pending: false }] } } });
  await YE.P.open(YE.root);
  t("Decision Journal cannot be read (401) → the skips kept on this phone stand (META still aside)", card(YE.root.innerHTML, "META") === "" && /SELL META/.test(text(YE.root.innerHTML)) && !!YE.store.sdtSkips_v1);
  var YA = load({ remote: COPY, big: { sdt_scan_v1: keptScan(null, AT_FRESH) }, journal: { v: 1, updatedAt: "x", trades: [],
    entries: [skipE("a1", "META", "SELL", LAST), skipE("a2", "MSFT", "REDUCE", LAST), skipE("a3", "SHOP", "BUY", LAST), skipE("a4", "HOOD", "TOPUP", LAST)] } });
  await YA.P.open(YA.root);
  t("every signal skipped → no card · the calm card says nothing is left to decide (not วันนี้ไม่มีสัญญาณ) · the four are named",
    !/<article/.test(YA.root.innerHTML) && /ไม่มีสัญญาณที่ยังต้องตัดสินใจ/.test(YA.root.innerHTML) && !/วันนี้ไม่มีสัญญาณ/.test(YA.root.innerHTML) &&
      /ไม่ซื้อ/.test(text(YA.root.innerHTML)) && /ไม่เติม/.test(text(YA.root.innerHTML)) && /REDUCE 50% MSFT ถือต่อ/.test(text(YA.root.innerHTML)), text(YA.root.innerHTML).slice(0, 700));
  // undone on the computer meanwhile (เอากลับมา: the journal's tombstone) → brought back on screen, read again, META is back
  Y.answers.journal = { v: 1, updatedAt: "y", trades: [], entries: [{ id: "e_skm", createdAt: "2026-12-15T02:00:00.000Z", updatedAt: "2026-12-15T05:00:00.000Z", deletedAt: "2026-12-15T05:00:00.000Z", date: "2026-12-14", symbol: "META" }] };
  Y.doc.visibilityState = "visible";
  fire(Y.doc.listeners.visibilitychange, { type: "visibilitychange" });
  await settle(Y);
  t("undone on the computer → brought back on screen, the journal is read again and META's card is back",
    !!card(Y.root.innerHTML, "META") && !/SELL META ถือต่อ/.test(text(Y.root.innerHTML)) && JSON.parse(Y.store.sdtSkips_v1).items.length === 0, text(Y.root.innerHTML).slice(0, 400));

  // ---- 2026-12-18 · BTC + ETH: Model 7C, signal only, daily bars every day ----
  console.log("== BTC + ETH ==");
  var CSELL = function () { return bars(chain(30000, [[287, 50], [1, -12000]])); };      // BTC falls through its SMA 200 on 14 Dec → SELL, day 1
  var CHOLD = function () { return bars(chain(1000, [[225, 10], [30, -20], [33, 6]])); };  // ETH: EMA bull above SMA 200, ROC 63 < 0 → HOLD
  function cworld(tk) { return tk === "BTC-USD" ? CSELL() : tk === "ETH-USD" ? CHOLD() : world(tk); }
  function coinOf(h, tk) { var i = h.indexOf('data-coin="' + tk + '"'); return i < 0 ? "" : h.slice(h.lastIndexOf("<div", i), h.indexOf("</p></div>", i)); }
  function cxSec(h) { var i = h.indexOf('<section class="sg-crypto'); return i < 0 ? "" : h.slice(i, h.indexOf("</section>", i)); }
  var CA = load({ crypto: true, remote: COPY, series: cworld });
  await CA.P.open(CA.root);
  var ch = CA.root.innerHTML, cs = cxSec(ch);
  t("with the crypto module: one scan = the copy's 6 tickers + BTC-USD + ETH-USD + QQQ last (9 requests)", CA.calls.length === 9 && CA.calls.indexOf("/api/ohlc?symbol=BTC-USD&days=800") >= 0 && CA.calls.indexOf("/api/ohlc?symbol=ETH-USD&days=800") >= 0 &&
    CA.calls[8] === "/api/ohlc?symbol=QQQ&days=800", CA.calls);
  t("a crypto section under the stocks' cards: คริปโต · signal only · no money · the close judged", cs !== "" && ch.indexOf("sg-list") < ch.indexOf('<section class="sg-crypto') &&
    /คริปโต/.test(cs) && /สัญญาณอย่างเดียว ไม่คิดเงิน/.test(cs) && /นับแท่งทุกวัน/.test(cs) && /ราคาปิด 14 ธ\.ค\./.test(cs), cs.slice(0, 400));
  var cb = coinOf(cs, "BTC-USD"), ce = coinOf(cs, "ETH-USD");
  t("BTC: SELL · day 1 of 3 (dots) · held → ขายทั้งหมด, not held → รอ · its close · since 14 ธ.ค.",
    /sg-cx sg-k-sell/.test(cb) && /<span class="sg-kind">SELL<\/span>/.test(cb) && /วันที่ 1\/3/.test(cb) && /●○○/.test(cb) && /<b class="sg-tk">BTC<\/b>/.test(cb) &&
      /ถ้าถืออยู่: ขายทั้งหมด · ถ้ายังไม่ถือ: รอ/.test(text(cb)) && /\$32350\.00/.test(cb) && /ตั้งแต่ 14 ธ\.ค\./.test(cb), cb);
  t("ETH: HOLD — keep, no new entry · no day count (HOLD is never an alert)", /sg-cx sg-k-hold/.test(ce) && /<span class="sg-kind">HOLD<\/span>/.test(ce) && /ถ้าถืออยู่: ถือต่อ · ถ้ายังไม่ถือ: ยังไม่เข้าใหม่/.test(text(ce)) && !/วันที่/.test(ce), ce);
  t("no baht, no Grade in the section — a coin says คริปโต", !/฿|Grade/.test(cs) && /<span class="sg-grade">คริปโต<\/span>/.test(cb));
  var ca = JSON.parse(CA.store.sdtAlerts_v1 || "null");
  t("the coin's alert is kept for /home and the menu (cal 7d · BTC · cryptoFrom = the coins' scan) beside the stocks'",
    !!ca && ca.items.some(function (a) { return a.ticker === "BTC-USD" && a.cal === "7d" && a.label === "BTC" && a.kind === "SELL"; }) && ca.items.some(function (a) { return a.ticker === "META"; }) &&
      ca.cryptoFrom === CA.kept("sdt_scan_v1").crypto.scannedAt, ca);
  // AI Portfolio Manager unreadable, nothing kept: the stocks are blocked (never judged on empty holdings) — the coins need no holdings
  var CB2 = load({ crypto: true, remote: { v: 1, updatedAt: COPY.updatedAt, config: Object.assign({}, COPY.config, { source: "pm" }) }, pm: 500, series: cworld });
  await CB2.P.open(CB2.root);
  var cbh = CB2.root.innerHTML, cba = JSON.parse(CB2.store.sdtAlerts_v1 || "null");
  t("AI Portfolio Manager unreadable: the red card for the stocks — and the crypto section still there, BTC SELL", /sg-block/.test(cbh) && /sg-k-sell/.test(coinOf(cxSec(cbh), "BTC-USD")), cbh.slice(0, 500));
  t("…the coins' alert is kept; no stock alert is written from a list never judged", !!cba && cba.items.length === 1 && cba.items[0].ticker === "BTC-USD" && !cba.from, cba);
  // final review I1: /home reads alertsInfo — the stocks were never judged here, so it must not say "scanned" (no "no new signal")
  var cbi = CB2.S.alertsInfo(CB2.clock.now);
  t("…alertsInfo after a coins-only write: scanned false · from 0 · cryptoFrom set · the coin item listed", cbi.scanned === false && cbi.from === 0 && cbi.cryptoFrom > 0 && cbi.items.length === 1, cbi);
  // a scan kept from before the coins: the stocks need nothing (fetched after Monday's close was final) — only the two coins are fetched
  var CK = load({ crypto: true, remote: COPY, series: cworld, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await CK.P.open(CK.root);
  var ckept = CK.kept("sdt_scan_v1");
  t("a kept scan with no coins in it: only BTC-USD and ETH-USD are fetched (2 requests) — the stocks are not fetched again",
    same(CK.calls, ["/api/ohlc?symbol=BTC-USD&days=800", "/api/ohlc?symbol=ETH-USD&days=800"]), CK.calls);
  t("…the coins are kept on that scan (its stocks untouched) · drawn", !!ckept.crypto && ckept.crypto.series["BTC-USD"].length > 200 && same(ckept.tickers, COPY_TK) && ckept.scanAt === AT_FRESH && /sg-k-sell/.test(coinOf(cxSec(CK.root.innerHTML), "BTC-USD")), ckept.tickers);
  var CF = load({ crypto: true, remote: COPY, series: cworld, big: { sdt_scan_v1: ckept } });
  await CF.P.open(CF.root);
  t("…opened again the same day: nothing fetched — stocks and coins both fresh", CF.calls.length === 0 && /sg-k-sell/.test(coinOf(cxSec(CF.root.innerHTML), "BTC-USD")), CF.calls);
  var CQ = load({ crypto: true, remote: COPY, series: function (tk) { return tk === "BTC-USD" ? CSELL() : tk === "ETH-USD" ? CHOLD() : UP(); } });
  await CQ.P.open(CQ.root);
  t("no stock signal but BTC's SELL is new: the calm card says it is the stocks that have none (not วันนี้ไม่มีสัญญาณ)",
    /หุ้นวันนี้ไม่มีสัญญาณ — ถือตามเดิม/.test(CQ.root.innerHTML) && !/>วันนี้ไม่มีสัญญาณ/.test(CQ.root.innerHTML) && /sg-k-sell/.test(coinOf(cxSec(CQ.root.innerHTML), "BTC-USD")), text(CQ.root.innerHTML).slice(0, 400));
  var CN = load({ crypto: true, remote: COPY, series: function (tk) { return tk === "BTC-USD" || tk === "ETH-USD" ? undefined : world(tk); } });
  await CN.P.open(CN.root);
  t("the coins could not be fetched (nothing kept): the section says so, with no tile", /ยังไม่มีราคา BTC \/ ETH/.test(cxSec(CN.root.innerHTML)) && !/data-coin/.test(CN.root.innerHTML), cxSec(CN.root.innerHTML));
  // 2026-12-23 (review bug 2): the server's backup copy for a coin was warned of on the full page only
  var cachedScan = JSON.parse(JSON.stringify(CA.kept("sdt_scan_v1")));
  cachedScan.crypto.cached = true;
  var CC = load({ crypto: true, remote: COPY, series: cworld, big: { sdt_scan_v1: cachedScan } });
  await CC.P.open(CC.root);
  t("the coins' prices are the server's backup copy → the crypto section says so (as the full page does)",
    /ข้อมูลสำรองของเซิร์ฟเวอร์/.test(cxSec(CC.root.innerHTML)) && !/ข้อมูลสำรองของเซิร์ฟเวอร์/.test(cxSec(CA.root.innerHTML)), cxSec(CC.root.innerHTML).slice(0, 600));

  // ---- 2026-12-29 · Model 8 (the user replaced Model 7C for stocks): SMA 225 + the half lot (EMA 12 crosses above EMA 26
  // · QQQ not below its SMA 150 · half the grade's target · 3 days). The phone scans with it — QQQ fetched last — and a scan
  // kept from the 7C days (no days 800, no QQQ part) is never drawn: it is scanned again. The coins keep Model 7C. ----
  console.log("== Model 8 ==");
  var M = load({ remote: COPY }), seen = [], realScan = M.ctx.SystemTrading.scan;
  M.ctx.SystemTrading.scan = function (inp) { seen.push(inp); return realScan.apply(this, arguments); };
  await M.P.open(M.root);
  var lastIn = seen[seen.length - 1];
  t("scans with model 8: every engine call says model \"8\" and hands it QQQ's closes (the scan's QQQ part)",
    seen.length > 0 && seen.every(function (i) { return i.model === "8"; }) && !!lastIn && Array.isArray(lastIn.qqq) && lastIn.qqq.length === 288,
    seen.map(function (i) { return [i.model, Array.isArray(i.qqq) ? i.qqq.length : i.qqq]; }));
  t("…QQQ is the last request (days 800) and the scan kept has its QQQ part and days 800",
    M.calls[M.calls.length - 1] === "/api/ohlc?symbol=QQQ&days=800" && M.kept("sdt_scan_v1").days === 800 && M.kept("sdt_scan_v1").qqq.series.length === 288, M.calls);
  var mal = JSON.parse(M.store.sdtAlerts_v1 || "null");
  t("…the alerts written carry model 8", !!mal && mal.items.length === 4 && mal.items.every(function (a) { return a.model === "8"; }), mal);

  var OLD = keptScan(null, AT_FRESH);
  delete OLD.days; delete OLD.qqq;
  var gateO;
  var O = load({ remote: COPY, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: COPY.config.savedAt, at: NOW - 3600e3 } }, big: { sdt_scan_v1: OLD },
    gate: new Promise(function (r) { gateO = r; }) });
  var openingO = O.P.open(O.root);
  await new Promise(function (r) { setTimeout(r, 5); });
  var oh = O.root.innerHTML;
  t("old scan triggers a scan: a scan kept from Model 7C (fresh by the clock, no days 800, no QQQ) is not drawn — กำลังสแกนใหม่สำหรับ Model 8…, no card",
    /กำลังสแกนใหม่สำหรับ Model 8/.test(oh) && !/<article/.test(oh), oh.slice(0, 500));
  gateO();
  await openingO;
  t("…it is scanned again at once (the copy's 6 + QQQ), then judged: META's SELL", O.calls.length === 7 && /sg-kind">SELL</.test(card(O.root.innerHTML, "META")), O.calls.length);
  t("…the scan kept is a Model 8 one now (days 800 · a QQQ part)", O.kept("sdt_scan_v1").days === 800 && Array.isArray(O.kept("sdt_scan_v1").qqq.series));
  var OF = load({ remote: COPY, big: { sdt_scan_v1: OLD }, series: function () { return undefined; } });
  await OF.P.open(OF.root);
  t("…a Model 7C scan and no price now: still no card from it — a red card with a retry · no alert list written",
    /sg-block/.test(OF.root.innerHTML) && /data-sg="retry"/.test(OF.root.innerHTML) && !/<article/.test(OF.root.innerHTML) && !OF.store.sdtAlerts_v1, OF.root.innerHTML.slice(0, 500));

  // the half lot: AMZN (B, not held) on a fresh bounce cross → HALF · HOOD (C, held 2% — a half-sized lot) whose cross broke → HALFSELL
  var L8 = load(), TIx = L8.ctx.AITechnicalIndicators, M8x = L8.ctx.Model8Rules;
  function upF(cl) { var a = TIx.calculateEMA(cl, 12), b = TIx.calculateEMA(cl, 26); return cl.map(function (_, i) { return typeof a[i] === "number" && typeof b[i] === "number" ? a[i] > b[i] : null; }); }
  var BOUNCE = chain(300, [[200, 0.5], [60, -2], [40, 1.5]]), BF = upF(BOUNCE), BX = -1;   // a rise, a fall, a bounce
  for (var bi = 230; bi < BOUNCE.length && BX < 0; bi++) if (BF[bi] === true && BF[bi - 1] === false) BX = bi;
  function halfC(day) { return BOUNCE.slice(0, BX + day); }   // the cross is day 1
  function brokenC() { var c = halfC(3).slice(), k = 0; while (upF(c)[c.length - 1] !== false && k++ < 40) c.push(Math.round((c[c.length - 1] - 3) * 100) / 100); return c; }
  var QQQ_UP = bars(chain(100, [[288, 0.2]]));
  // 2026-12-29: Close ≤ SMA 225 comes first — HOOD is a half lot broken while its close is still above SMA 225 (HALFSELL);
  // brokenC (under SMA 225) would now be a plain SELL
  var M8F = require("./fixtures/m8-cases.js");
  function brokenAboveC() { return M8F.brokenAboveSma(0).series.map(function (p) { return p[1]; }); }
  function world8(tk) { return tk === "QQQ" ? QQQ_UP : tk === "AMZN" ? bars(halfC(2)) : tk === "HOOD" ? bars(brokenAboveC()) : world(tk); }
  var ep8 = M8x ? M8x.halfEpisode(bars(halfC(2)), QQQ_UP) : null, epH = M8x ? M8x.halfEpisode(bars(brokenAboveC()), QQQ_UP) : null;
  t("Model 8 fixtures: AMZN's cross is fresh (open · day 2) · HOOD's is broken", !!ep8 && ep8.state === "open" && ep8.day === 2 && !!epH && epH.state === "broken", [BX, ep8, epH]);
  var H8 = load({ remote: COPY, series: world8 });
  await H8.P.open(H8.root);
  var h8 = H8.root.innerHTML;
  function pos8(s) { return h8.indexOf('data-tk="' + s + '"'); }
  t("HALF row label and detail — order: SELL (META) → SELL · ครึ่งไม้ (HOOD) → REDUCE 50% (MSFT) → BUY (SHOP) → ซื้อครึ่งไม้ (AMZN)",
    pos8("META") > 0 && pos8("META") < pos8("HOOD") && pos8("HOOD") < pos8("MSFT") && pos8("MSFT") < pos8("SHOP") && pos8("SHOP") < pos8("AMZN"),
    [pos8("META"), pos8("HOOD"), pos8("MSFT"), pos8("SHOP"), pos8("AMZN")]);
  var cA = card(h8, "AMZN"), cH = card(h8, "HOOD");
  function dm(ymd) { return Number(String(ymd).slice(8, 10)) + " ธ.ค."; }
  t("…HALF card: ซื้อครึ่งไม้ · Grade B · ยังไม่ถือ → ซื้อครึ่งไม้ 4% (half of B's 8%) · buy-side class · since the cross",
    /sg-sig sg-k-half"/.test(cA) && /sg-kind">ซื้อครึ่งไม้</.test(cA) && /Grade B/.test(cA) && /ยังไม่ถือ → ซื้อครึ่งไม้ 4%/.test(text(cA)) &&
      !!ep8 && text(cA).indexOf("เงื่อนไขครบตั้งแต่ " + dm(ep8.cross)) >= 0 && /aria-label="วันที่ [123] จาก 3"/.test(cA), text(cA));
  t("…HALFSELL card: SELL · ครึ่งไม้ · Grade C · ถืออยู่ 2% → ขายหมด · sell-side class · since EMA turned down",
    /sg-sig sg-k-halfsell"/.test(cH) && /sg-kind">SELL · ครึ่งไม้</.test(cH) && /Grade C/.test(cH) && /ถืออยู่ 2% → ขายหมด/.test(text(cH)) &&
      !!epH && text(cH).indexOf("เงื่อนไขครบตั้งแต่ " + dm(epH.since)) >= 0, text(cH));
  var al8 = JSON.parse(H8.store.sdtAlerts_v1 || "null");
  t("…the alerts written: AMZN HALF (since the cross) and HOOD HALFSELL beside the others",
    !!al8 && !!ep8 && al8.items.some(function (a) { return a.ticker === "AMZN" && a.kind === "HALF" && a.since === ep8.cross; }) &&
      al8.items.some(function (a) { return a.ticker === "HOOD" && a.kind === "HALFSELL"; }), al8 && al8.items.map(function (a) { return a.ticker + ":" + a.kind + ":" + a.since; }));
  var Y8 = load({ remote: COPY, series: world8, journal: { v: 1, updatedAt: "x", trades: [], entries: [skipE("h1", "AMZN", "HALF", ep8 ? ep8.cross : LAST)] } });
  await Y8.P.open(Y8.root);
  t("…a HALF the user chose not to act on: no card · the quiet line says ซื้อครึ่งไม้ AMZN ไม่ซื้อ",
    card(Y8.root.innerHTML, "AMZN") === "" && /ซื้อครึ่งไม้ AMZN ไม่ซื้อ/.test(text(Y8.root.innerHTML)), text(Y8.root.innerHTML).slice(0, 700));
  var nc = load().P.html({ list: [{ kind: "HALF", ticker: "AMZN", grade: "B", day: 1, total: 3, since: LAST, close: 10, date: LAST, cur: 0, target: 0, noCash: true }], scannedAt: NOW, asOf: LAST, watchedN: 1, heldN: 0, notes: [] });
  t("…a HALF with no cash left (weight 0) still shows and says so — the user decides (never ซื้อครึ่งไม้ 0%)",
    /ยังไม่ถือ → ซื้อครึ่งไม้ — ระบบไม่มีเงินเหลือสำหรับครึ่งไม้นี้ ซื้อได้ถ้าคุณเติมเงิน/.test(text(nc)) && !/ซื้อครึ่งไม้ 0%/.test(nc), text(nc));
  t("the coins use Model 9 (2027-01-01): the crypto section is named so · no REDUCE / ลด among the coins' labels", /aria-label="สัญญาณ Model 9 ของคริปโต"/.test(read("signals-page.js")) && !/aria-label="สัญญาณ Model 7C/.test(read("signals-page.js")));
  var C9 = load({ crypto: true, remote: COPY, series: function (tk) { return tk === "BTC-USD" ? bars(chain(1000, [[258, 10], [30, -20]])) : tk === "ETH-USD" ? bars(chain(1000, [[288, 10]])) : world(tk); } });
  await C9.P.open(C9.root);
  var c9s = cxSec(C9.root.innerHTML), c9b = coinOf(c9s, "BTC-USD"), c9e = coinOf(c9s, "ETH-USD");
  t("Model 9 on the phone: BTC with EMA 12 ≤ EMA 26 above SMA 200 → SELL (held: ขายทั้งหมด) · ETH BUY: no ถ้าเคยลดไว้ · no REDUCE anywhere in the section",
    /<span class="sg-kind">SELL<\/span>/.test(c9b) && /ถ้าถืออยู่: ขายทั้งหมด/.test(text(c9b)) && /<span class="sg-kind">BUY<\/span>/.test(c9e) && !/ถ้าเคยลดไว้/.test(c9e) && !/REDUCE|ลด 50%|ลดให้เหลือ/.test(c9s), [text(c9b), text(c9e)]);
  t("no copy on the server: the yellow note names Model 8's defaults", /ใช้ค่าตั้งมาตรฐาน \(Model 8 19 ตัว/.test(eh) && !/Model 7C/.test(eh), eh.slice(0, 400));
  t("the footer says the rules are Model 8's", /ตามกฎ Model 8 ที่คุณตั้งไว้/.test(h8) && !/ตามกฎ Model 7C/.test(h8));

  // ---- escaping ----
  var K = load();
  var evil = K.P.html({ list: [{ kind: "SELL", ticker: "<img>", grade: "<b>", day: 1, total: 3, since: "2026-12-14", close: 1, date: "2026-12-14", cur: 1, target: 0 }], scannedAt: NOW, asOf: LAST, watchedN: 1, heldN: 1, notes: [] });
  t("what came from storage is escaped", evil.indexOf("<img>") < 0 && evil.indexOf("&lt;img&gt;") >= 0, evil.slice(0, 300));

  // ---- the html file and the route ----
  console.log("== signals.html · route ==");
  var html = read("signals.html");
  var order = ["/api-auth.js?v=", "/big-cache.js?v=", "/technical-indicators.js?v=", "/model8-rules.js?v=", "/system-trading-engine.js?v=", "/system-trading-crypto.js?v=", "/foreign-sleeve.js?v=", "/system-trading-pm.js?v=", "/system-trading-store.js?v=", "/signals-page.js?v="].map(function (s) { return html.indexOf(s); });
  t("signals.html loads api-auth (the password) → big-cache → indicators → model8-rules (2026-12-29) → engine → system-trading-crypto (2026-12-18) → foreign-sleeve → pm → store → page", order.every(function (v, i, a) { return v > 0 && (i === 0 || v > a[i - 1]); }), order);
  t("…signals-page.js and signals.css carry the new tags (sg-10 / sg-3, 2027-01-01: the crypto part on Model 9)", /\/signals-page\.js\?v=20270101-sg-10"/.test(html) && /\/signals\.css\?v=20261229-sg-3"/.test(html));
  t("…the page's title says Model 8", /<title>สัญญาณ Model 8 · /.test(html) && html.indexOf("Model 7C") < 0, (/<title>[^<]*/.exec(html) || [])[0]);
  // final review M1 (re-graded: the name under the phone's home-screen icon) — Model 8, not 7C
  t("…the home-screen name (apple-mobile-web-app-title) says M8, not 7C", /name="apple-mobile-web-app-title" content="สัญญาณ M8"/.test(html) && !/content="[^"]*7C[^"]*"/.test(html), (/apple-mobile-web-app-title" content="[^"]*"/.exec(html) || [])[0]);
  t("…no menu shell, no privacy.js (nothing in baht to hide), no btc-value.js", html.indexOf("app-navigation.js") < 0 && html.indexOf("privacy.js") < 0 && html.indexOf("btc-value.js") < 0);
  t("…made for a phone: viewport, theme-color, add-to-home-screen meta, lang th, #sgRoot", /name="viewport" content="width=device-width, initial-scale=1/.test(html) && /name="theme-color"/.test(html) &&
    /name="apple-mobile-web-app-capable" content="yes"/.test(html) && /<html lang="th">/.test(html) && /id="sgRoot"/.test(html));
  var sdtHtml = read("system-daily-trading.html");
  ["model8-rules.js", "system-trading-engine.js", "system-trading-crypto.js", "system-trading-pm.js", "system-trading-store.js", "foreign-sleeve.js", "technical-indicators.js"].forEach(function (f) {
    var re = new RegExp("/" + f.replace(/\./g, "\\.") + "\\?v=([\\w-]+)"), a = re.exec(html), b = re.exec(sdtHtml);
    t("…" + f + " is the very copy System Daily Trading loads (same tag)", !!a && !!b && a[1] === b[1], [a && a[1], b && b[1]]);
  });
  var vj = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8")), rw = (vj.rewrites || []).map(function (r) { return r.source; });
  t("vercel.json: /signals → /signals.html, before the catch-all (which stays last)", (vj.rewrites || []).some(function (r) { return r.source === "/signals" && r.destination === "/signals.html"; }) &&
    rw.indexOf("/signals") < rw.length - 1 && rw[rw.length - 1] === "/((?!api/.*).*)", rw.slice(-3));
  var css = "";
  try { css = read("signals.css"); } catch (e) { css = ""; }
  t("signals.css: kinds in System Daily Trading's colours · the scan button is a 44px target", /\.sg-k-sell\b[^{]*\{[^}]*#ff5c7a/.test(css) && /\.sg-k-reduce\b[^{]*\{[^}]*#fb923c/.test(css) && /\.sg-k-buy\b[^{]*\{[^}]*#34d399/.test(css) &&
    /\.sg-scan(?:,[^{]*)?\s*\{[^}]*min-height:\s*44px/.test(css));
  t("signals.css (Model 8): ซื้อครึ่งไม้ in the buy colour, ขายครึ่งไม้ in the sell colour", /\.sg-k-half\b[^{]*\{[^}]*#34d399/.test(css) && /\.sg-k-halfsell\b[^{]*\{[^}]*#ff5c7a/.test(css));
  t("signals-page.js is ES5 (no let / const / arrow / template)", !/\b(let|const)\s|=>|`/.test(read("signals-page.js")));

  console.log((pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error("  ✗ test threw → " + (e && e.stack || e)); process.exit(1); });
