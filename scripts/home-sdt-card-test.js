"use strict";
// ============================================================
// /home — the Model 7C signals card (public/home-sdt-card.js · 2026-12-17)
//   node scripts/home-sdt-card-test.js
//
// spec: docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md §1
//   the card reads ONLY the alert list the menu badge reads (SystemTradingStore.alertsInfo) · SELL → REDUCE 50% → BUY →
//   เติมกลับ · day N of 3 (SystemTrading.alertDayOf) · never-scanned / no-signal states · first card of #mcRoot, kept there
//   after redraws and after the action box re-mounts · redraws on sdt-alerts-changed / storage · no baht anywhere
// ============================================================
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  console.error("  ✗ " + name + (extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 600) : ""));
}
function read(f) { return fs.readFileSync(path.join(__dirname, "..", "public", f), "utf8"); }

// ---- a tiny DOM: elements with children, insertBefore, innerHTML (on #mcRoot it clears the children, as a redraw does)
function El(id, tag) { this.id = id || ""; this.tagName = tag || "DIV"; this.children = []; this.parentNode = null; this._html = ""; this.listeners = {}; }
El.prototype.insertBefore = function (n, ref) {
  if (n.parentNode) n.parentNode.children.splice(n.parentNode.children.indexOf(n), 1);
  var i = ref ? this.children.indexOf(ref) : -1;
  if (i < 0) this.children.push(n); else this.children.splice(i, 0, n);
  n.parentNode = this;
  return n;
};
El.prototype.appendChild = function (n) { return this.insertBefore(n, null); };
El.prototype.removeChild = function (n) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = null; return n; };
Object.defineProperty(El.prototype, "firstChild", { get: function () { return this.children[0] || null; } });
Object.defineProperty(El.prototype, "innerHTML", {
  get: function () { return this._html; },
  set: function (v) { this._html = String(v); if (this.id === "mcRoot") { this.children.forEach(function (c) { c.parentNode = null; }); this.children = []; } }
});
El.prototype.addEventListener = function (ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); };
El.prototype.querySelectorAll = function () { return []; };
function find(el, id) { if (el.id === id) return el; for (var i = 0; i < el.children.length; i++) { var f = find(el.children[i], id); if (f) return f; } return null; }

var D = function (iso) { return Date.parse(iso); };
var NOW = D("2026-12-16T10:00:00Z");   // a Wednesday: Tuesday's bar is final, Wednesday's is not
// 2026-12-29 (Model 8 · final review I1): a stock alert the readers show carries model "8"
function alert(o) { return Object.assign({ model: "8", grade: "B", since: "2026-12-14", last: "2026-12-14", bars: 1, expiresAt: NOW + 3 * 864e5, unconfirmed: false }, o); }

function load(o) {
  o = o || {};
  var store = {};
  if (o.alerts !== undefined) store.sdtAlerts_v1 = typeof o.alerts === "string" ? o.alerts : JSON.stringify(o.alerts);
  var body = new El("body"), mc = new El("mcRoot");
  body.appendChild(mc);
  var observers = [], winL = {}, timers = [], clock = { now: o.now || NOW };
  var doc = { readyState: "complete", body: body, listeners: {},
    getElementById: function (id) { return find(body, id); },
    createElement: function (tag) { return new El("", String(tag).toUpperCase()); },
    addEventListener: function (ev, fn) { (doc.listeners[ev] = doc.listeners[ev] || []).push(fn); } };
  var RealDate = Date;
  var FakeDate = function (a) { return arguments.length ? new RealDate(a) : new RealDate(clock.now); };
  FakeDate.now = function () { return clock.now; }; FakeDate.parse = RealDate.parse; FakeDate.UTC = RealDate.UTC; FakeDate.prototype = RealDate.prototype;
  var ctx = { console: console, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean, isFinite: isFinite, RegExp: RegExp, Error: Error,
    Intl: Intl, Date: FakeDate, document: doc,
    setTimeout: function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length; }, clearTimeout: function (id) { if (timers[id - 1]) timers[id - 1].fn = null; },
    addEventListener: function (ev, fn) { (winL[ev] = winL[ev] || []).push(fn); },
    dispatchEvent: function () { return true; }, CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    MutationObserver: function (cb) { observers.push(cb); this.observe = function () {}; this.disconnect = function () {}; },
    localStorage: { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("technical-indicators.js"), ctx, { filename: "technical-indicators.js" });
  vm.runInContext(read("system-trading-engine.js"), ctx, { filename: "system-trading-engine.js" });
  vm.runInContext(read("system-trading-store.js"), ctx, { filename: "system-trading-store.js" });
  var src = null;
  try { src = read("home-sdt-card.js"); } catch (e) { src = null; }
  if (src) vm.runInContext(src, ctx, { filename: "home-sdt-card.js" });
  return { ctx: ctx, C: ctx.HomeSdtCard, mc: mc, body: body, store: store, observers: observers, winL: winL, timers: timers, clock: clock,
    observe: function () { observers.forEach(function (cb) { cb([]); }); },
    fireWin: function (type, e) { e = e || {}; e.type = type; (winL[type] || []).forEach(function (fn) { fn(e); }); },
    card: function () { var el = find(body, "hsRoot"); return el ? el.innerHTML : ""; } };
}

// ---- the module loads and draws on its own ----
var A = load({ alerts: { v: 1, items: [
  alert({ ticker: "PLTR", kind: "BUY", grade: "A", since: "2026-12-16", last: "2026-12-16", bars: 1, expiresAt: NOW + 5 * 864e5 }),
  alert({ ticker: "SHOP", kind: "TOPUP", grade: "A", since: "2026-12-15", last: "2026-12-15", bars: 1 }),
  alert({ ticker: "MSFT", kind: "REDUCE", grade: "B", since: "2026-12-11", last: "2026-12-14", bars: 2, unconfirmed: true }),
  alert({ ticker: "AMZN", kind: "SELL", grade: "B", since: "2026-12-14", last: "2026-12-14", bars: 1 }),
  alert({ ticker: "OLD", kind: "SELL", expiresAt: NOW - 1 })
], from: D("2026-12-16T00:12:00Z"), model: "8" } });
t("home-sdt-card.js loads: window.HomeSdtCard", !!A.C && typeof A.C.html === "function" && typeof A.C.render === "function");
if (!A.C) { console.log((pass + fail) + " checks · " + pass + " passed · " + fail + " failed"); process.exit(1); }
// 2026-12-23 (review bug 4): an alert whose last is not a date threw in alertDayOf inside the first draw — the card stayed
// blank and its listeners were never added (a later clean write could not bring it back)
var J4 = (function () { try { return load({ alerts: { v: 1, items: [
  alert({ ticker: "BTC-USD", kind: "SELL", label: "BTC", since: "2026-12-14", last: "22/12/2026", bars: 1, cal: "7d" }),
  alert({ ticker: "AMZN", kind: "SELL", grade: "B", since: "2026-12-14", last: "2026-12-14", bars: 1 })
], from: D("2026-12-16T00:12:00Z"), model: "8" } }); } catch (e) { return { threw: String(e && e.message || e) }; } })();
t("a junk alert (last \"22/12/2026\") in storage → /home still draws: the good alert listed, the junk one not · its listeners added",
  !J4.threw && /AMZN/.test(J4.card()) && !/BTC/.test(J4.card()) && !!(J4.winL["sdt-alerts-changed"] || []).length, J4.threw || J4.card().slice(0, 300));
var h = A.card();
t("on load the card is the first child of #mcRoot (id hsRoot)", A.mc.firstChild && A.mc.firstChild.id === "hsRoot", A.mc.children.map(function (c) { return c.id; }));
function pos(s, needle) { return s.indexOf(needle); }
t("order: SELL → REDUCE 50% → BUY → เติมกลับ (whatever order they were kept in)",
  pos(h, ">AMZN<") > 0 && pos(h, ">AMZN<") < pos(h, ">MSFT<") && pos(h, ">MSFT<") < pos(h, ">PLTR<") && pos(h, ">PLTR<") < pos(h, ">SHOP<"), h);
t("labels are the page's: SELL · REDUCE 50% · BUY · เติมกลับ", /hs-badge[^>]*>SELL</.test(h) && /hs-badge[^>]*>REDUCE 50%</.test(h) && /hs-badge[^>]*>BUY</.test(h) && /hs-badge[^>]*>เติมกลับ</.test(h), h);
t("an expired alert is not shown", h.indexOf("OLD") < 0);
t("each row says its ticker's grade", /AMZN<\/b>\s*<span class="hs-grade">B</.test(h) && /PLTR<\/b>\s*<span class="hs-grade">A</.test(h), h);
// AMZN: day 1 = 14 Dec (Mon) · 15 Dec's bar final at 16 Dec 00:00Z → day 2 at Wed 10:00Z · 16 Dec's not yet
function rowOf(html, tk) { var i = html.indexOf(">" + tk + "<"); if (i < 0) return ""; var s = html.lastIndexOf("<li", i); return html.slice(s, html.indexOf("</li>", i)); }
t("day N of 3 from the engine's clock rule: AMZN (first close Mon 14) is on day 2 on Wednesday morning UTC", /วันที่ 2\/3/.test(rowOf(h, "AMZN")) && /●●○/.test(rowOf(h, "AMZN")), rowOf(h, "AMZN"));
t("MSFT (2nd day at its scan, 14 Dec) is on day 3", /วันที่ 3\/3/.test(rowOf(h, "MSFT")) && /●●●/.test(rowOf(h, "MSFT")), rowOf(h, "MSFT"));
t("PLTR (first close 16 Dec, not final yet but scanned) is on day 1", /วันที่ 1\/3/.test(rowOf(h, "PLTR")) && /●○○/.test(rowOf(h, "PLTR")), rowOf(h, "PLTR"));
t("the dots carry a text alternative (aria-label วันที่ N จาก 3)", /aria-label="วันที่ 2 จาก 3"/.test(rowOf(h, "AMZN")), rowOf(h, "AMZN"));
t("the date the run began, in Thai (เริ่ม 11 ธ.ค.)", /เริ่ม 11 ธ\.ค\./.test(rowOf(h, "MSFT")), rowOf(h, "MSFT"));
t("an unconfirmed alert says รอยืนยัน", /รอยืนยัน/.test(rowOf(h, "MSFT")) && !/รอยืนยัน/.test(rowOf(h, "AMZN")));
t("with a SELL / REDUCE the card is red (gc-danger)", /class="hs-card gc-card gc-danger/.test(h), h.slice(0, 200));
t("it names where the list comes from (the scan's day and time) and links to the full page", /จากผลสแกน 16 ธ\.ค\./.test(h) && /href="\/system-daily-trading"/.test(h), h);
t("the count of signals is in the heading", /4 สัญญาณ/.test(h), h);
t("no baht anywhere, and no title / aria-label carrying ฿", h.indexOf("฿") < 0 && !/(title|aria-label)="[^"]*฿/.test(h));

// ---- states ----
var none = A.C.html({ items: [], from: 0, scanned: false }, NOW);
t("never scanned in this browser → neutral card telling how to get a scan", /gc-neutral/.test(none) && /ยังไม่มีผลสแกน Model 8 ในเบราว์เซอร์นี้/.test(none) && /Load Latest Data/.test(none) && none.indexOf("<li") < 0, none);
var quiet = A.C.html({ items: [], from: D("2026-12-16T00:12:00Z"), scanned: true }, NOW);
t("scanned, no live signal → calm neutral line + the scan's time", /gc-neutral/.test(quiet) && /ไม่มีสัญญาณใหม่ใน 3 วันทำการ/.test(quiet) && /16 ธ\.ค\./.test(quiet) && quiet.indexOf("<li") < 0, quiet);
var buys = A.C.html({ items: [alert({ ticker: "PLTR", kind: "BUY" })], from: NOW - 1000, scanned: true }, NOW);
t("only buys → the calm green card (gc-calm)", /class="hs-card gc-card gc-calm/.test(buys), buys.slice(0, 200));
// 2026-12-25 — the user: "หน้า home ส่วน card วันนี้ต้องทำอะไร ให้ดูข้อมูลจาก System Daily Trading เป็นหลักเลย" + chose
//   "7C อย่างเดียว รวมเป็นการ์ดเดียว": this card IS card 1 of /home — its eyebrow says so, in every state, above the heading
var EYEBROW = '<p class="mc-eyebrow hs-eyebrow">1 · วันนี้ต้องทำอะไร</p><div class="hs-head">';
t("card 1 of /home: eyebrow \"1 · วันนี้ต้องทำอะไร\" right above the heading — with signals, scanned-quiet, never scanned",
  [h, quiet, none].every(function (x) { return x.indexOf('aria-labelledby="hsTitle">' + EYEBROW) >= 0 && (x.match(/วันนี้ต้องทำอะไร/g) || []).length === 1; }),
  [h, quiet, none].map(function (x) { return x.slice(0, 220); }));
var evil = A.C.html({ items: [alert({ ticker: "<img src=x>", kind: "SELL", grade: "<b>", since: "<s>" })], from: NOW, scanned: true }, NOW);
t("what comes out of localStorage is escaped", evil.indexOf("<img") < 0 && evil.indexOf("&lt;img") >= 0 && evil.indexOf("<b>") < 0, evil);

// ---- 2026-12-18 · BTC + ETH: a coin's alert (cal "7d" — calendar days, no grade) ----
var FRI_SELL = { ticker: "BTC-USD", kind: "SELL", label: "BTC", since: "2026-12-18", last: "2026-12-18", bars: 1, expiresAt: D("2026-12-22T00:00:00Z"), cal: "7d", model: "9" };
var coinAt = function (when) { return A.C.html({ items: [FRI_SELL], from: D("2026-12-19T00:10:00Z"), scanned: true }, D(when)); };
var cSun = coinAt("2026-12-20T03:00:00Z");
t("a coin's alert: its name (BTC, not BTC-USD) · คริปโต where a stock says its grade · red (a SELL)",
  />BTC</.test(cSun) && cSun.indexOf("BTC-USD") < 0 && /BTC<\/b>\s*<span class="hs-grade hs-coin">คริปโต</.test(cSun) && /class="hs-card gc-card gc-danger/.test(cSun) && cSun.indexOf("฿") < 0, cSun);
t("…its days are calendar days: Friday's SELL is on day 2 on Sunday, day 3 on Monday", /วันที่ 2\/3/.test(cSun) && /วันที่ 3\/3/.test(coinAt("2026-12-21T03:00:00Z")), cSun);
t("…the line under the heading says the coins count every day — and that they use Model 9 (2027-01-01 · the stocks are Model 8)", /คริปโต \(Model 9\) 3 วันแรก \(นับทุกวัน\)/.test(cSun) && cSun.indexOf("7C") < 0 && !/คริปโต/.test(buys.slice(buys.indexOf("hs-sub"), buys.indexOf("</p>", buys.indexOf("hs-sub")))), cSun);
// final review I1: the coins scanned, the stocks never judged here (AI Portfolio Manager unreadable on /signals) — the card
// lists the coin and says the stocks were never scanned; with no coin alert either, it is the never-scanned card
var onlyCoin = A.C.html({ items: [FRI_SELL], from: 0, scanned: false, cryptoFrom: D("2026-12-19T00:10:00Z") }, D("2026-12-20T03:00:00Z"));
t("only the coins scanned, BTC SELL live: the coin is listed · the stocks are said never scanned (no 'no new signal', no stocks' scan time)",
  />BTC</.test(onlyCoin) && /หุ้นยังไม่มีผลสแกน Model 8 ในเบราว์เซอร์นี้/.test(onlyCoin) && !/ไม่มีสัญญาณใหม่/.test(onlyCoin), onlyCoin);
var coinsQuiet = A.C.html({ items: [], from: 0, scanned: false, cryptoFrom: D("2026-12-19T00:10:00Z") }, D("2026-12-20T03:00:00Z"));
t("…no coin alert either → the never-scanned card (not ไม่มีสัญญาณใหม่)", /ยังไม่มีผลสแกน Model 8 ในเบราว์เซอร์นี้/.test(coinsQuiet) && !/ไม่มีสัญญาณใหม่/.test(coinsQuiet), coinsQuiet);
var mixed = A.C.html({ items: [FRI_SELL], from: D("2026-12-15T00:12:00Z"), scanned: true, cryptoFrom: D("2026-12-19T00:10:00Z") }, D("2026-12-20T03:00:00Z"));
t("…stocks judged 15 ธ.ค., coins 19 ธ.ค.: the stocks' scan time stays theirs · the coins' named apart", /จากผลสแกน 15 ธ\.ค\./.test(mixed) && /คริปโต 19 ธ\.ค\./.test(mixed), mixed);

// ---- staying first in #mcRoot ----
A.ctx.HomeSdtCard.render();
t("drawing again does not add a second card", A.mc.children.filter(function (c) { return c.id === "hsRoot"; }).length === 1);
A.mc.innerHTML = "<section>redrawn</section>";   // mission-control-page.js render()
t("after a redraw of #mcRoot the card is gone…", !find(A.body, "hsRoot"));
A.observe();
t("…and the observer puts it back first", A.mc.firstChild && A.mc.firstChild.id === "hsRoot");
var other = new El("otherRoot");
A.mc.insertBefore(other, A.mc.firstChild);   // any other script mounting itself first
A.observe();
t("anything mounting itself first → the card moves back above it", A.mc.children[0].id === "hsRoot" && A.mc.children[1].id === "otherRoot", A.mc.children.map(function (c) { return c.id; }));
A.observe();
t("…and stays put (one card, one other)", A.mc.children.length === 2);

// ---- 2026-12-29 (Model 8 · final review I1): a list kept from 7C — its items have no model, the list no model mark ----
A.store.sdtAlerts_v1 = JSON.stringify({ v: 1, items: [{ ticker: "AMZN", kind: "SELL", grade: "B", since: "2026-12-14", last: "2026-12-14", bars: 1, expiresAt: NOW + 3 * 864e5, unconfirmed: false }], from: NOW });
A.fireWin("sdt-alerts-changed");
t("Model 8: a list kept from 7C (a 7C SELL AMZN, no model mark) → not drawn as Model 8: no AMZN, never \"no new signal\" — asks for a scan",
  A.card().indexOf(">AMZN<") < 0 && /ยังไม่มีผลสแกน Model 8 ในเบราว์เซอร์นี้/.test(A.card()) && !/ไม่มีสัญญาณใหม่/.test(A.card()), A.card());

// ---- redraws ----
A.store.sdtAlerts_v1 = JSON.stringify({ v: 1, items: [alert({ ticker: "NVDA", kind: "BUY", grade: "C" })], from: NOW, model: "8" });
A.fireWin("sdt-alerts-changed");
t("sdt-alerts-changed (a scan wrote new alerts) → redrawn", />NVDA</.test(A.card()) && A.card().indexOf(">AMZN<") < 0, A.card());
A.store.sdtAlerts_v1 = JSON.stringify({ v: 1, items: [alert({ ticker: "TSLA", kind: "SELL" })], from: NOW, model: "8" });
A.fireWin("storage", { key: "unrelated" });
t("a storage event for another key → not redrawn", />NVDA</.test(A.card()));
A.fireWin("storage", { key: "sdtAlerts_v1" });
t("a storage event for sdtAlerts_v1 (another tab) → redrawn", />TSLA</.test(A.card()));
// 2026-12-18 · บันทึกว่าไม่ทำ: another tab set TSLA's SELL aside (sdtSkips_v1) — its alert is kept as found, the card leaves it out
A.store.sdtSkips_v1 = JSON.stringify({ v: 1, items: [{ id: "e_x", ticker: "TSLA", kind: "SELL", since: "2026-12-14", date: "2026-12-14", close: 1, at: "2026-12-15", why: "", pending: false }] });
A.fireWin("storage", { key: "sdtSkips_v1" });
t("บันทึกว่าไม่ทำ: a storage event for sdtSkips_v1 (another tab set TSLA's SELL aside) → redrawn without it", A.card().indexOf(">TSLA<") < 0 && /ไม่มีสัญญาณใหม่ใน 3 วันทำการ/.test(A.card()), A.card().slice(0, 300));
delete A.store.sdtSkips_v1;
A.fireWin("storage", { key: "sdtSkips_v1" });
t("…undone there (เอากลับมา) → TSLA is back", />TSLA</.test(A.card()), A.card().slice(0, 300));

// ---- the clock ----
var live = A.timers.filter(function (x) { return x.fn; });
var last = live[live.length - 1];
// 2026-12-30: a US close is final at 22:00 UTC (05:00 Thai) and a coin's at 00:00 UTC (07:00 Thai) — the card's day count
// moves at whichever comes first. NOW = Wed 10:00 UTC → Wed 22:00 UTC (12 h on), not Thu 00:00 UTC (14 h)
var next22 = Math.floor(NOW / 864e5) * 864e5 + 22 * 3600e3;
t("a timer redraws by itself no later than the next 22:00 UTC (a stock's day count moves then · Wed 22:00 UTC, before Thu 00:00 UTC)", !!last && last.ms > 0 && last.ms <= next22 - NOW + 1000, last && last.ms);
A.clock.now = NOW + 4 * 864e5;
if (last) last.fn();
t("…and when it fires after the alert ran out, the card says there is no live signal", /ไม่มีสัญญาณใหม่ใน 3 วันทำการ/.test(A.card()), A.card().slice(0, 300));

// ---- home.html loads it ----
var home = read("home.html");
var iT = home.indexOf("/technical-indicators.js?v="), iM8 = home.indexOf("/model8-rules.js?v="), iE = home.indexOf("/system-trading-engine.js?v="), iS = home.indexOf("/system-trading-store.js?v="), iC = home.indexOf("/home-sdt-card.js?v="), iN = home.indexOf("/app-navigation.js?v=");
t("home.html loads model8-rules (2026-12-29: the engine scans with it), the engine, the store and the card — after technical-indicators, before app-navigation", iT > 0 && iM8 > iT && iE > iM8 && iS > iE && iC > iS && iN > iC, { iT: iT, iM8: iM8, iE: iE, iS: iS, iC: iC, iN: iN });
t("home.html links the card's stylesheet", /<link rel="stylesheet" href="\/home-sdt-card\.css\?v=[^"]+" \/>/.test(home));
// Model 7C (2026-12-18): กล่อง "ต้องทำอะไรวันนี้" (กฎ 3 ข้อเดิม) ถูกยกเลิก — การ์ดนี้เป็นการแจ้งเตือนเดียวบน /home
t("home.html no longer loads the old action box (home-action-*) nor the journal engine only it used",
  home.indexOf("home-action-") < 0 && home.indexOf("decision-journal-engine.js") < 0 && home.indexOf("haRoot") < 0);
t("the old box's files are deleted (engine · page · their tests)",
  ["public/home-action-engine.js", "public/home-action-page.js", "scripts/home-action-engine-test.js", "scripts/home-action-test.js"].every(function (f) {
    return !fs.existsSync(path.join(__dirname, "..", f)); }));
t("the card's own comment no longer speaks of the old box", read("home-sdt-card.js").indexOf("home-action") < 0);
var nav = read("app-navigation.js"), list = /const SDT_SCRIPTS = \[([\s\S]*?)\];/.exec(nav);
function tagOf(src, file) { var m = new RegExp("/" + file.replace(/\./g, "\\.") + "\\?v=([^\"']+)").exec(src); return m ? m[1] : null; }
t("the engine and store tags on /home are the ones the menu's lazy copy uses (SDT_SCRIPTS)", !!list &&
  tagOf(home, "system-trading-engine.js") === tagOf(list[1], "system-trading-engine.js") && tagOf(home, "system-trading-store.js") === tagOf(list[1], "system-trading-store.js"),
  { home: [tagOf(home, "system-trading-engine.js"), tagOf(home, "system-trading-store.js")], nav: list && [tagOf(list[1], "system-trading-engine.js"), tagOf(list[1], "system-trading-store.js")] });
var css = "";
try { css = read("home-sdt-card.css"); } catch (e) { css = ""; }
t("stylesheet: kinds take the page's colours (SELL red · REDUCE orange · BUY green · เติมกลับ blue with a green ring)",
  /\.hs-k-sell \.hs-badge\s*\{[^}]*#ff5c7a/.test(css) && /\.hs-k-reduce \.hs-badge\s*\{[^}]*#fb923c/.test(css) && /\.hs-k-buy \.hs-badge\s*\{[^}]*#34d399/.test(css) && /\.hs-k-topup \.hs-badge\s*\{[^}]*#60a5fa[^}]*#34d399/.test(css));
// 2026-12-25: .mc-eyebrow has no style of its own outside the old card — the eyebrow takes that card's look (cyan, small,
//   spaced capitals, no paragraph margin) so card 1 still reads "1 · วันนี้ต้องทำอะไร" like before
var eyeRule = (/\.hs-eyebrow\s*\{([^}]*)\}/.exec(css) || [])[1] || "";
t("stylesheet: .hs-eyebrow = the old card 1 eyebrow (margin 0 · 12px · 700 · letter-spacing .16em · uppercase · var(--mc-cyan))",
  /margin:\s*0[;\s]/.test(eyeRule) && /font-size:\s*12px/.test(eyeRule) && /font-weight:\s*700/.test(eyeRule) &&
  /letter-spacing:\s*0?\.16em/.test(eyeRule) && /text-transform:\s*uppercase/.test(eyeRule) && /color:\s*var\(--mc-cyan\)/.test(eyeRule), eyeRule);
t("home.html no longer links the card's stylesheet at 20261225-hs-2 (eyebrow rule · 2026-12-29: hs-3)", home.indexOf('/home-sdt-card.css?v=20261225-hs-2"') < 0);

// ---- 2026-12-29: Model 8 — the half lot on /home (ซื้อครึ่งไม้ · ขายครึ่งไม้) · the menu counts them · titles say Model 8
console.log("== Model 8 ==");
var H8 = A.C.html({ items: [
  alert({ ticker: "AAA", kind: "HALF", model: "8" }), alert({ ticker: "BBB", kind: "BUY", model: "8" }), alert({ ticker: "CCC", kind: "TOPUP", model: "8" }),
  alert({ ticker: "DDD", kind: "HALFSELL", model: "8" }), alert({ ticker: "EEE", kind: "REDUCE", model: "8" }), alert({ ticker: "FFF", kind: "SELL", model: "8" })
], from: NOW - 1000, scanned: true }, NOW);
t("HALF and HALFSELL label and order: SELL → SELL · ครึ่งไม้ → REDUCE 50% → BUY → ซื้อครึ่งไม้ → เติมกลับ · their own kind classes",
  [">FFF<", ">DDD<", ">EEE<", ">BBB<", ">AAA<", ">CCC<"].every(function (k, i, a) { return pos(H8, k) > 0 && (i === 0 || pos(H8, k) > pos(H8, a[i - 1])); }) &&
    /<li class="hs-item hs-k-halfsell"><span class="hs-badge">SELL · ครึ่งไม้</.test(H8) && /<li class="hs-item hs-k-half"><span class="hs-badge">ซื้อครึ่งไม้</.test(H8) && /6 สัญญาณ/.test(H8), H8);
var HS1 = A.C.html({ items: [alert({ ticker: "DDD", kind: "HALFSELL", model: "8" })], from: NOW - 1000, scanned: true }, NOW);
var HB1 = A.C.html({ items: [alert({ ticker: "AAA", kind: "HALF", model: "8" })], from: NOW - 1000, scanned: true }, NOW);
t("…a ขายครึ่งไม้ alone is a sell (the red card) · a ซื้อครึ่งไม้ alone is a buy (the calm card)", /class="hs-card gc-card gc-danger/.test(HS1) && /class="hs-card gc-card gc-calm/.test(HB1), [HS1.slice(0, 120), HB1.slice(0, 120)]);
t("home subtitle \"Model 8\": the card says Model 8 and names the half lot · no Model 7C on it", /<p class="hs-sub">Model 8 · /.test(H8) && /ครึ่งไม้/.test(H8.slice(H8.indexOf('class="hs-sub"'), H8.indexOf("</p>", H8.indexOf('class="hs-sub"')))) &&
  H8.indexOf("7C") < 0 && quiet.indexOf("7C") < 0 && none.indexOf("7C") < 0, H8.slice(H8.indexOf('class="hs-sub"'), H8.indexOf('class="hs-sub"') + 200));
t("stylesheet: ซื้อครึ่งไม้ = BUY's green, outlined · ขายครึ่งไม้ = SELL's red, outlined (a ring, not a filled badge)",
  /\.hs-k-half\s*\{[^}]*--hs-k:\s*#34d399/.test(css) && /\.hs-k-halfsell\s*\{[^}]*--hs-k:\s*#ff5c7a/.test(css) &&
    /\.hs-k-half \.hs-badge\s*\{[^}]*color:\s*#34d399[^}]*box-shadow:\s*inset 0 0 0 2px #34d399/.test(css) && /\.hs-k-halfsell \.hs-badge\s*\{[^}]*color:\s*#ff5c7a[^}]*box-shadow:\s*inset 0 0 0 2px #ff5c7a/.test(css));
var kindsList = (/const SDT_ALERT_KINDS = \[([^\]]*)\]/.exec(nav) || [])[1] || "";
t("nav: SDT_ALERT_KINDS includes HALF and HALFSELL (the menu badge counts the half lot's alerts)", /"HALF"/.test(kindsList) && /"HALFSELL"/.test(kindsList), kindsList);
var pairs8 = list ? (list[1].match(/\["\w+", "[^"]+"\]/g) || []).map(function (s) { return JSON.parse(s)[0]; }) : [];
t("nav: SDT_SCRIPTS loads model8-rules.js before the engine (the background scan runs Model 8)", pairs8.indexOf("Model8Rules") >= 0 && pairs8.indexOf("Model8Rules") < pairs8.indexOf("SystemTrading"), pairs8);
t("nav: the System Daily Trading page's subtitle says Model 8", /"\/system-daily-trading": \{ category: "Portfolio", title: "[^"]+", subtitle: "Model 8 · /.test(nav), (/"\/system-daily-trading": \{[^}]*\}/.exec(nav) || [""])[0]);
t("home.html loads the card at 20270101-hs-8 (the subline names Model 9 for crypto) and its stylesheet at 20261229-hs-3 (the half lot)", home.indexOf('/home-sdt-card.js?v=20270101-hs-8"') >= 0 && home.indexOf('/home-sdt-card.css?v=20261229-hs-3"') >= 0);

console.log((pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
