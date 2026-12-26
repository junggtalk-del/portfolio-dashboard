"use strict";
// ============================================================
// /signals — the phone page of Model 7C signals (public/signals-page.js · 2026-12-17 · round eight)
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
  ["technical-indicators.js", "system-trading-engine.js"].concat(o.crypto ? ["system-trading-crypto.js"] : [], ["foreign-sleeve.js", "system-trading-pm.js", "system-trading-ledger.js", "system-trading-store.js"]).forEach(function (f) { vm.runInContext(read(f), ctx, { filename: f }); });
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
  return { v: 1, series: series, failed: [], cached: false, scanAt: at, scannedAt: at, tickers: (tickers || COPY_TK).slice(), ok: true };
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
  t("it draws at once, before any answer: the title and a first-scan line", /สัญญาณ Model 7C/.test(firstHtml) && /กำลัง/.test(firstHtml), firstHtml.slice(0, 300));
  await A.P.open(A.root);
  var h = A.root.innerHTML;
  t("the copy was read (GET ?doc=sdt) and the copy's 6 tickers were scanned", A.log.indexOf("GET /api/portfolio?doc=sdt") >= 0 && A.calls.length === 6, { log: A.log.slice(0, 4), n: A.calls.length });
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
  t("สแกนใหม่ forces a scan (6 requests)", B.calls.length === 6, B.calls.length);

  // ---- the rescan rule ----
  console.log("== when the phone scans again ==");
  var C = load({ remote: COPY, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } }, big: { sdt_scan_v1: keptScan(null, Date.parse("2026-12-14T23:59:00Z")) } });
  await C.P.open(C.root);
  t("a kept scan from before Tuesday 00:00Z (Monday's close not final then) → scanned again", C.calls.length === 6, C.calls.length);
  var Cm = load({ remote: COPY, now: Date.parse("2026-12-14T03:00:00Z"), local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } }, big: { sdt_scan_v1: keptScan(null, Date.parse("2026-12-12T08:00:00Z")) } });
  await Cm.P.open(Cm.root);
  t("Monday morning with Saturday's scan → no scan (no close over the weekend)", Cm.calls.length === 0, Cm.calls.length);
  var more = JSON.parse(JSON.stringify(COPY)); more.config.tickers.push("NVDA"); more.config.gradeOf.NVDA = "C";
  var D = load({ remote: more, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } }, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await D.P.open(D.root);
  t("the copy now watches NVDA, which the kept scan lacks → scanned again with 7 tickers", D.calls.length === 7 && D.calls.some(function (u) { return u.indexOf("NVDA") > 0; }), D.calls.length);

  // ---- no copy on the server → defaults ----
  console.log("== no copy ==");
  var E = load({ remote: undefined, pm: PM_OK });
  await E.P.open(E.root);
  var eh = E.root.innerHTML;
  t("no copy on the server → Model 7C's 19 tickers are scanned", E.calls.length === 19, E.calls.length);
  t("…with a yellow note saying so and how to send one", /sg-note sg-note-warn/.test(eh) && /ใช้ค่าตั้งมาตรฐาน/.test(eh) && /System Daily Trading บนคอม/.test(eh), eh.slice(0, 600));
  t("…holdings from AI Portfolio Manager: META (held, crashing) is a SELL", /sg-kind">SELL</.test(card(eh, "META")) && /ถืออยู่ 18\.75%/.test(card(eh, "META")), text(card(eh, "META")));
  var Ek = load({ remote: undefined, pm: PM_OK, local: { sdtRemoteConfig_v1: { config: COPY.config, savedAt: 1, at: 1 } } });
  await Ek.P.open(Ek.root);
  t("the server says there is no copy any more → the kept one is dropped and the defaults are used", !Ek.store.sdtRemoteConfig_v1 && Ek.calls.length === 19 && /ใช้ค่าตั้งมาตรฐาน/.test(Ek.root.innerHTML));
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
  t("brought back after Wednesday 00:00 UTC (Tuesday's close final) → it scans again", R.calls.length === n0 + COPY_TK.length, R.calls.length - n0);
  t("…and the status line shows the new scan (16 ธ.ค. 08:00 น.)", /สแกน 16 ธ\.ค\. 08:00 น\./.test(R.root.innerHTML), R.root.innerHTML.slice(0, 300));
  var Q = load({ remote: COPY, big: { sdt_scan_v1: keptScan(null, AT_FRESH) } });
  await Q.P.open(Q.root);
  t("(a kept scan of 15 Dec 00:10Z, opened Tue → SELL META on day 1/3)", /วันที่ 1\/3/.test(card(Q.root.innerHTML, "META")), card(Q.root.innerHTML, "META"));
  var nq = Q.calls.length;
  Q.clock.now = Date.parse("2026-12-16T01:00:00.000Z");
  fire(Q.win.pageshow, { type: "pageshow", persisted: true });
  await settle(Q);
  t("pageshow from the back-forward cache → scans again too", Q.calls.length === nq + COPY_TK.length, Q.calls.length - nq);
  t("…and the day count moved: META SELL is now day 2/3", /วันที่ 2\/3/.test(card(Q.root.innerHTML, "META")), card(Q.root.innerHTML, "META"));

  // ---- 2026-12-18 · the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ" — this browser keeps settings of its
  // own (the full page judges with them) that differ from the copy this page judges with ----
  console.log("== two sets of settings ==");
  var MINE = { capitalThb: 500000, grades: GRADES, gradeOf: COPY.config.gradeOf, tickers: COPY_TK.concat(["CRWD"]), holdings: COPY.config.holdings, weights: COPY.config.weights, source: "manual" };
  var W = load({ remote: COPY, local: { sdtConfig_v2: MINE } });
  await W.P.open(W.root);
  var wh = W.root.innerHTML;
  t("own settings that differ from the copy: still judged with the copy (its 6 tickers scanned · META's SELL shown)", W.calls.length === 6 && /data-tk="META"/.test(wh), W.calls.length);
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
  var STALE = Date.parse("2026-12-14T23:59:00Z");   // before Tuesday 00:00Z: Monday's close was not final → /signals scans again
  var fullScan = keptScan(MINE.tickers, STALE);
  var X = load({ remote: COPY, local: { sdtConfig_v2: MINE }, big: { sdt_scan_v1: fullScan } });
  await X.P.open(X.root);
  t("own settings watch CRWD, the copy does not: /signals still scans the copy's 6", X.calls.length === 6 && !X.calls.some(function (u) { return u.indexOf("CRWD") > 0; }), X.calls.length);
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
  t("own settings that never named tickers watch Model 7C's 19: a scan of the copy's 6 is not kept for the full page",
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
  t("with the crypto module: one scan = the copy's 6 tickers + BTC-USD + ETH-USD (8 requests)", CA.calls.length === 8 && CA.calls.indexOf("/api/ohlc?symbol=BTC-USD&days=420") >= 0 && CA.calls.indexOf("/api/ohlc?symbol=ETH-USD&days=420") >= 0, CA.calls);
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
    same(CK.calls, ["/api/ohlc?symbol=BTC-USD&days=420", "/api/ohlc?symbol=ETH-USD&days=420"]), CK.calls);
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

  // ---- escaping ----
  var K = load();
  var evil = K.P.html({ list: [{ kind: "SELL", ticker: "<img>", grade: "<b>", day: 1, total: 3, since: "2026-12-14", close: 1, date: "2026-12-14", cur: 1, target: 0 }], scannedAt: NOW, asOf: LAST, watchedN: 1, heldN: 1, notes: [] });
  t("what came from storage is escaped", evil.indexOf("<img>") < 0 && evil.indexOf("&lt;img&gt;") >= 0, evil.slice(0, 300));

  // ---- 2026-12-26 · the Dip rule: grade A / B not held, −35% or more from the 1-year high → ซื้อ Dip 4% (the cash left last) ·
  // a dip bought (read from the journal's trades: the ledger) that closed above SMA 200 since, back at or under it → ขาย Dip ----
  console.log("== Dip ==");
  var DIPDROP = function () { return bars(chain(500, [[287, -0.5], [1, -70]])); };   // AMZN (B): −40.50% from its 1-year high today
  var DCRASH = function () { return bars(chain(100, [[287, 1], [1, -125]])); };     // META: above SMA 200 since its dip was bought, under it today
  function dipWorld(tk) { return tk === "AMZN" ? DIPDROP() : tk === "META" ? DCRASH() : world(tk); }
  var DIPFILL = { id: "t_metadip1", createdAt: "2026-11-02T02:00:00.000Z", updatedAt: "2026-11-02T02:00:00.000Z", date: "2026-11-02", symbol: "META", side: "buy", qty: 10, price: 300,
    currency: "USD", fee: 0, note: "", entryId: null, source: "sdt", thb: 102000, signal: { date: "2026-10-30", close: 300, action: "DIP", thb: 100000, shares: 10 } };
  var DQ = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [], trades: [DIPFILL] }, series: dipWorld });
  await DQ.P.open(DQ.root);
  var dq = DQ.root.innerHTML;
  var dk = JSON.parse(DQ.store.sdtDips_v1 || "null");
  t("the dip tranches are read from the journal's trades (the ledger) and kept for this phone (sdtDips_v1): META's from 2 พ.ย.",
    !!dk && !!dk.open && !!dk.open.META && dk.open.META.since === "2026-11-02" && dk.open.META.shares === 10, dk);
  t("ขาย Dip card for META: its whole holding is the dip (the copy has no baht: the holding is the measure) — armed, back under SMA 200 → all of it out",
    /sg-k-dipsell/.test(card(dq, "META")) && /sg-kind">ขาย Dip</.test(card(dq, "META")) && /ขายไม้ Dip ทั้งหมด · ไม้ Dip 15%/.test(text(card(dq, "META"))) && /Grade A/.test(card(dq, "META")) &&
      /วันที่ 1\/3/.test(card(dq, "META")) && !/sg-kind">SELL</.test(dq), text(card(dq, "META")));
  t("ซื้อ Dip card for AMZN (grade B, not held): ซื้อไม้ Dip 4% · ลงจาก High 1 ปี −40.50% · its close · day 1 of 3",
    /sg-k-dip"/.test(card(dq, "AMZN")) && /sg-kind">ซื้อ Dip</.test(card(dq, "AMZN")) && /ซื้อไม้ Dip 4% · ลงจาก High 1 ปี −40\.50%/.test(text(card(dq, "AMZN"))) && /Grade B/.test(card(dq, "AMZN")) &&
      /\$286\.50/.test(card(dq, "AMZN")) && /วันที่ 1\/3/.test(card(dq, "AMZN")), text(card(dq, "AMZN")));
  function dpos(tk) { return dq.indexOf('data-tk="' + tk + '"'); }
  t("order: REDUCE 50% (MSFT) → ขาย Dip (META) → BUY (SHOP) → เติมกลับ (HOOD) → ซื้อ Dip (AMZN: the cash left last)",
    dpos("MSFT") > 0 && dpos("MSFT") < dpos("META") && dpos("META") < dpos("SHOP") && dpos("SHOP") < dpos("HOOD") && dpos("HOOD") < dpos("AMZN"), [dpos("MSFT"), dpos("META"), dpos("SHOP"), dpos("HOOD"), dpos("AMZN")]);
  var dal = JSON.parse(DQ.store.sdtAlerts_v1 || "null");
  t("the alerts written for /home and the menu carry them: META DIPSELL · AMZN DIP (beside MSFT REDUCE · SHOP BUY · HOOD TOPUP)",
    !!dal && same(dal.items.map(function (a) { return a.ticker + ":" + a.kind; }).sort(), ["AMZN:DIP", "HOOD:TOPUP", "META:DIPSELL", "MSFT:REDUCE", "SHOP:BUY"]), dal && dal.items);
  t("…no baht, no share count, no ฿ / $ in a title or aria-label", dq.indexOf("฿") < 0 && !/\d[\d,.]*\s*หุ้น/.test(text(dq)) && !/(title|aria-label)="[^"]*[฿$]/.test(dq));
  var DN = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [], trades: [] }, series: dipWorld });
  await DN.P.open(DN.root);
  var dn = DN.root.innerHTML;
  t("…the same prices with no dip bought: META is the main rule's SELL (ขายทั้งหมด) — no ขาย Dip",
    /sg-kind">SELL</.test(card(dn, "META")) && /ขายทั้งหมด/.test(card(dn, "META")) && dn.indexOf("ขาย Dip") < 0, text(card(dn, "META")));
  var DS = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [skipE("e_skd", "AMZN", "DIP", LAST, "ไม่มีเงิน")], trades: [] }, series: dipWorld });
  await DS.P.open(DS.root);
  var ds = DS.root.innerHTML;
  t("a ซื้อ Dip set aside on the full page (บันทึกว่าไม่ทำ): no card here · the quiet line names it — ซื้อ Dip AMZN ไม่ซื้อ Dip (ไม่มีเงิน)",
    card(ds, "AMZN") === "" && /ซื้อ Dip AMZN ไม่ซื้อ Dip \(ไม่มีเงิน\)/.test(text(ds)), (/sg-skipped[^>]*>([\s\S]*?)<\/p>/.exec(ds) || [])[1]);
  // final review (I2): the main part sold off while already −35% or more → the DIP's run counts from the sale (a card, an alert)
  var DEEPRUN = function () { return bars(chain(500, [[248, -0.5], [1, -100], [39, 0]])); };
  function deepWorld(tk) { return tk === "AMZN" ? DEEPRUN() : world(tk); }
  function sfill(id, tk, date, side, qty, action) { return { id: id, createdAt: date + "T02:00:00.000Z", updatedAt: date + "T02:00:00.000Z", date: date, symbol: tk, side: side, qty: qty, price: 300,
    currency: "USD", fee: 0, note: "", entryId: null, source: "sdt", thb: qty * 10200, signal: { date: date, close: 300, action: action, thb: qty * 10000, shares: qty } }; }
  function sgAl(Q) { var a = JSON.parse(Q.store.sdtAlerts_v1 || "null"); return a ? a.items.filter(function (x) { return x.ticker === "AMZN"; }).map(function (x) { return x.kind; }) : []; }
  var DR0 = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [], trades: [] }, series: deepWorld });
  await DR0.P.open(DR0.root);
  t("I2: AMZN −42% for 40 days, never held → no card here (its run began long ago) · no alert", card(DR0.root.innerHTML, "AMZN") === "" && same(sgAl(DR0), []), text(card(DR0.root.innerHTML, "AMZN")));
  var DR1 = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [], trades: [sfill("t_ab1", "AMZN", "2026-11-02", "buy", 2, "BUY"), sfill("t_as1", "AMZN", "2026-12-13", "sell", 2, "SELL")] }, series: deepWorld });
  await DR1.P.open(DR1.root);
  t("I2: …its main part sold 13 ธ.ค. → the run counts from the sale: a ซื้อ Dip card · the alert (AMZN:DIP)",
    /sg-kind">ซื้อ Dip</.test(card(DR1.root.innerHTML, "AMZN")) && same(sgAl(DR1), ["DIP"]), [text(card(DR1.root.innerHTML, "AMZN")), sgAl(DR1)]);
  // final review (I1): a SELL that keeps a dip not armed says so, like the full page — not ขายทั้งหมด (META 15%: 20 shares
  // bought 2 พ.ย. + a 10-share dip bought 14 ธ.ค., the day it fell under SMA 200 → the dip is a third: 5%)
  var DKP = load({ remote: COPY, journal: { v: 1, updatedAt: "x", entries: [], trades: [sfill("t_mb1", "META", "2026-11-02", "buy", 20, "BUY"), sfill("t_md1", "META", "2026-12-14", "buy", 10, "DIP")] }, series: dipWorld });
  await DKP.P.open(DKP.root);
  t("I1: META's SELL keeps its dip → ขายส่วนที่ไม่ใช่ไม้ Dip · ถืออยู่ 15% → เหลือไม้ Dip 5% (no ขายทั้งหมด)",
    /sg-kind">SELL</.test(card(DKP.root.innerHTML, "META")) && /ขายส่วนที่ไม่ใช่ไม้ Dip · ถืออยู่ 15% → เหลือไม้ Dip 5%/.test(text(card(DKP.root.innerHTML, "META"))) &&
      text(card(DKP.root.innerHTML, "META")).indexOf("ขายทั้งหมด") < 0, text(card(DKP.root.innerHTML, "META")));
  t("I1: …a SELL with no dip still says ขายทั้งหมด (DN above)", /ขายทั้งหมด · ถืออยู่/.test(text(card(dn, "META"))), text(card(dn, "META")));

  // ---- the html file and the route ----
  console.log("== signals.html · route ==");
  var html = read("signals.html");
  var order = ["/api-auth.js?v=", "/big-cache.js?v=", "/technical-indicators.js?v=", "/system-trading-engine.js?v=", "/system-trading-crypto.js?v=", "/foreign-sleeve.js?v=", "/system-trading-pm.js?v=", "/system-trading-ledger.js?v=", "/system-trading-store.js?v=", "/signals-page.js?v="].map(function (s) { return html.indexOf(s); });
  t("signals.html loads api-auth (the password) → big-cache → indicators → engine → system-trading-crypto (2026-12-18) → foreign-sleeve → pm → ledger (2026-12-26: the dip tranches) → store → page", order.every(function (v, i, a) { return v > 0 && (i === 0 || v > a[i - 1]); }), order);
  t("…signals-page.js carries the new tag (sg-7, 2026-12-26: the Dip rule)", /\/signals-page\.js\?v=20261226-sg-7"/.test(html));
  t("…no menu shell, no privacy.js (nothing in baht to hide), no btc-value.js", html.indexOf("app-navigation.js") < 0 && html.indexOf("privacy.js") < 0 && html.indexOf("btc-value.js") < 0);
  t("…made for a phone: viewport, theme-color, add-to-home-screen meta, lang th, #sgRoot", /name="viewport" content="width=device-width, initial-scale=1/.test(html) && /name="theme-color"/.test(html) &&
    /name="apple-mobile-web-app-capable" content="yes"/.test(html) && /<html lang="th">/.test(html) && /id="sgRoot"/.test(html));
  var sdtHtml = read("system-daily-trading.html");
  ["system-trading-engine.js", "system-trading-crypto.js", "system-trading-pm.js", "system-trading-ledger.js", "system-trading-store.js", "foreign-sleeve.js", "technical-indicators.js"].forEach(function (f) {
    var re = new RegExp("/" + f.replace(/\./g, "\\.") + "\\?v=([\\w-]+)"), a = re.exec(html), b = re.exec(sdtHtml);
    t("…" + f + " is the very copy System Daily Trading loads (same tag)", !!a && !!b && a[1] === b[1], [a && a[1], b && b[1]]);
  });
  var vj = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8")), rw = (vj.rewrites || []).map(function (r) { return r.source; });
  t("vercel.json: /signals → /signals.html, before the catch-all (which stays last)", (vj.rewrites || []).some(function (r) { return r.source === "/signals" && r.destination === "/signals.html"; }) &&
    rw.indexOf("/signals") < rw.length - 1 && rw[rw.length - 1] === "/((?!api/.*).*)", rw.slice(-3));
  var css = "";
  try { css = read("signals.css"); } catch (e) { css = ""; }
  t("signals.css: ซื้อ Dip = BUY's green · ขาย Dip = SELL's red, each with a dashed edge (the full page's Dip look)",
    /\.sg-k-dip\b[^{]*\{[^}]*#34d399/.test(css) && /\.sg-k-dipsell\b[^{]*\{[^}]*#ff5c7a/.test(css) && /\.sg-k-dip\b[^{]*\{[^}]*dashed/.test(css) && /\.sg-k-dipsell\b[^{]*\{[^}]*dashed/.test(css));
  t("signals.css: kinds in System Daily Trading's colours · the scan button is a 44px target", /\.sg-k-sell\b[^{]*\{[^}]*#ff5c7a/.test(css) && /\.sg-k-reduce\b[^{]*\{[^}]*#fb923c/.test(css) && /\.sg-k-buy\b[^{]*\{[^}]*#34d399/.test(css) &&
    /\.sg-scan(?:,[^{]*)?\s*\{[^}]*min-height:\s*44px/.test(css));
  t("signals-page.js is ES5 (no let / const / arrow / template)", !/\b(let|const)\s|=>|`/.test(read("signals-page.js")));

  console.log((pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error("  ✗ test threw → " + (e && e.stack || e)); process.exit(1); });
