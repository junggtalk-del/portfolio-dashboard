"use strict";
// ============================================================
// System Daily Trading — the real portfolio vs the system's portfolio, on the server (?doc=sdtport) (2026-12-19)
//   node scripts/sdt-port-validation-test.js
// Spec: docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md ("Where it is stored")
//   A. lib/sdt-port-validation.js: a doc the module writes is valid · each broken field is refused
//   B. the module and the validator locked together: every optional field the book writes is accepted
//   C. api/portfolio.js: ?doc=sdtport → row sdt_port_main · its own validator · ?doc=sdtportx 400 · 401 before I/O
// ============================================================
var path = require("path");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra !== undefined ? " — " + JSON.stringify(extra).slice(0, 600) : "")); }
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }

var V = null;
try { V = require(path.join(__dirname, "..", "lib", "sdt-port-validation.js")); } catch (e) { V = null; }
if (!V) {
  t("lib/sdt-port-validation.js loads", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}
var P = require(path.join(__dirname, "..", "public", "system-trading-port.js"));

// ---- a real doc, written by the module itself -----------------------------
function days(n, last) {
  var end = Date.parse(last + "T00:00:00Z"), out = [];
  for (var i = n - 1; i >= 0; i--) out.push(new Date(end - i * 864e5).toISOString().slice(0, 10));
  return out;
}
function up(last) { var ds = days(288, last); return ds.map(function (d, i) { return [d, 100 + i]; }); }
function cut(bars, d) { return bars.filter(function (b) { return b[0] <= d; }); }
function finalAfter(d) { return Date.parse(d + "T00:00:00Z") + 864e5 + 3600e3; }
var FULL = up("2026-12-22"), RATES = { "2026-12-01": 35 }, D0 = "2026-12-16";
var SET = { watchlist: [{ ticker: "AAA", grade: "A" }, { ticker: "BBB", grade: "B" }], grades: [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }] };
var SLEEVE = { holdings: [{ ticker: "AAA", quantity: 10, valueThb: 1, priced: true }, { ticker: "7203.T", quantity: 5, valueThb: 9000, priced: false }], cashThb: 100000 };
var start = P.startRun({ id: "run-1", now: Date.parse("2026-12-17T02:00:00Z"), sleeve: SLEEVE, series: { AAA: FULL }, rates: RATES, d0: D0 });
var run = start.run;
function adv(r, upTo, pm) {
  return P.advance(r, { series: { AAA: cut(FULL, upTo), BBB: cut(FULL, upTo) }, scanAt: finalAfter(upTo), rates: RATES, settings: SET, failed: [], pm: pm, writtenAt: finalAfter(upTo) }).run;
}
run = adv(run, D0, SLEEVE);
run.flows.push({ id: "f1", date: "2026-12-17", thb: 5000, note: "เติมเงิน", createdAt: "2026-12-17T03:00:00.000Z", updatedAt: "2026-12-17T03:00:00.000Z" });
run.flows.push({ id: "f2", date: "2026-12-17", thb: -100, createdAt: "2026-12-17T03:00:00.000Z", updatedAt: "2026-12-17T04:00:00.000Z", deletedAt: "2026-12-17T04:00:00.000Z" });
run = adv(run, "2026-12-19", null);   // caught up: late + pm-unread + flowIds
run = adv(run, "2026-12-20", { holdings: [{ ticker: "AAA", quantity: 12, valueThb: 1, priced: true }], cashThb: 90000 });
run.splits.push({ ticker: "AAA", date: "2026-12-21", ratio: 4, foundAt: "2026-12-21T02:00:00.000Z" });
var GOOD = { v: 1, run: run, past: [P.summaryOf(run, P.valuesOf(run, { AAA: FULL }, RATES), "2026-12-20")] };

console.log("== A. the validator ==");
t("SDT_PORT_STATE_ID sdt_port_main · SDT_PORT_MAX_BYTES 900000", V.SDT_PORT_STATE_ID === "sdt_port_main" && V.SDT_PORT_MAX_BYTES === 900000);
t("the fixture has what the module writes: trades, orders, flowIds, late, realNote, real, splits, settings, past",
  run.book.length === 5 && run.book.some(function (d) { return d.system.trades.length; }) && run.book.some(function (d) { return d.flowIds; }) &&
  run.book.some(function (d) { return d.late; }) && run.book.some(function (d) { return d.realNote; }) && run.book.some(function (d) { return d.real; }) &&
  run.splits.length === 1 && run.settings.length === 1, run.book.map(function (d) { return Object.keys(d); }));
t("a full doc written by the module is valid", V.isValidSdtPortDoc(GOOD) === true);
t("no run yet ({ v: 1, run: null, past: [] }) is valid", V.isValidSdtPortDoc({ v: 1, run: null, past: [] }) === true);
function bad(name, mutate) {
  var d = clone(GOOD);
  mutate(d);
  t(name + " → refused", V.isValidSdtPortDoc(d) === false);
}
bad("v: 2", function (d) { d.v = 2; });
bad("an unknown top-level key", function (d) { d.extra = 1; });
bad("past not an array", function (d) { d.past = {}; });
bad("book dates out of order", function (d) { var a = d.run.book[1]; d.run.book[1] = d.run.book[2]; d.run.book[2] = a; });
bad("the same book date twice", function (d) { d.run.book[2] = clone(d.run.book[1]); });
bad("a NaN share count", function (d) { d.run.start.holdings.AAA = NaN; });
bad("a share count as a string", function (d) { d.run.start.holdings.AAA = "10"; });
bad("a string thb in a trade", function (d) { var tr = d.run.book.filter(function (x) { return x.system.trades.length; })[0].system.trades[0]; tr.thb = "1000"; });
bad("a trade side that is not buy / sell", function (d) { var tr = d.run.book.filter(function (x) { return x.system.trades.length; })[0].system.trades[0]; tr.side = "hold"; });
bad("a book date that is not YYYY-MM-DD", function (d) { d.run.book[0].date = "2026-12-16T00:00"; });
bad("d0 missing", function (d) { delete d.run.d0; });
// ---- Model 8 (2026-12-29): each book day says which model wrote it — "7c" | "8" · books written before have no key
t("the book days the module writes carry model \"7c\" (before M8_FROM)", GOOD.run.book.every(function (d) { return d.model === "7c"; }), GOOD.run.book.map(function (d) { return d.model; }));
t("a day with model \"8\" is valid", (function () { var d = clone(GOOD); d.run.book[0].model = "8"; return V.isValidSdtPortDoc(d) === true; })());
t("a day without model (a book written before 2026-12-29) is valid", (function () { var d = clone(GOOD); d.run.book.forEach(function (x) { delete x.model; }); return V.isValidSdtPortDoc(d) === true; })());
bad("a day with model \"9\"", function (d) { d.run.book[0].model = "9"; });
bad("a day with model 8 (a number)", function (d) { d.run.book[0].model = 8; });
bad("a day with model null", function (d) { d.run.book[0].model = null; });
// final review M2 (re-graded: a tab opened before the deploy would write 7C days into Model 8's book for good) — a day
// dated on or after M8_FROM is Model 8's: without model "8" it is refused (400), so the old tab's PUT never lands
function withDayOn(date, model) {
  var d = clone(GOOD), last = d.run.book[d.run.book.length - 1], row = clone(last);
  row.date = date;
  if (model === undefined) delete row.model; else row.model = model;
  d.run.book.push(row);
  return d;
}
var DAY_BEFORE_M8 = new Date(Date.parse(P.M8_FROM + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
t("M8_FROM: the validator reads the module's own (SystemTradingPort.M8_FROM)", V.M8_FROM === P.M8_FROM, [V.M8_FROM, P.M8_FROM]);
t("a day on M8_FROM with model \"8\" is valid", GOOD.run.book[GOOD.run.book.length - 1].date < DAY_BEFORE_M8 && V.isValidSdtPortDoc(withDayOn(P.M8_FROM, "8")) === true);
t("a day on M8_FROM without model (a tab opened before the switch) is refused", V.isValidSdtPortDoc(withDayOn(P.M8_FROM, undefined)) === false);
t("a day after M8_FROM with model \"7c\" is refused", V.isValidSdtPortDoc(withDayOn(new Date(Date.parse(P.M8_FROM + "T00:00:00Z") + 864e5).toISOString().slice(0, 10), "7c")) === false);
t("…the day before M8_FROM without model or with \"7c\" stays valid", V.isValidSdtPortDoc(withDayOn(DAY_BEFORE_M8, undefined)) === true && V.isValidSdtPortDoc(withDayOn(DAY_BEFORE_M8, "7c")) === true);
bad("an unknown key in a book day", function (d) { d.run.book[0].weights = {}; });
bad("a key named capitalThb anywhere (no baht settings travel)", function (d) { d.run.settings[0].capitalThb = 1; });
bad("a flow with a non-number thb", function (d) { d.run.flows[0].thb = "5000"; });
bad("a split ratio of 0", function (d) { d.run.splits[0].ratio = 0; });
bad("a __proto__ key in holdings", function (d) { d.run.start.holdings = JSON.parse('{"__proto__": 1}'); });
bad("real.cashThb not a number", function (d) { var x = d.run.book.filter(function (y) { return y.real; })[0]; x.real.cashThb = null; });
t("over SDT_PORT_MAX_BYTES (900,000 bytes) → refused", (function () {
  var d = clone(GOOD), one = d.past[0];
  for (var i = 0; i < 6000; i++) { var p = clone(one); p.id = "old-run-" + i + "-padding-padding-padding"; d.past.push(p); }
  return Buffer.byteLength(JSON.stringify(d), "utf8") > 900000 && V.isValidSdtPortDoc(d) === false;
})());
t("never throws: a cyclic object is simply invalid", (function () { var d = clone(GOOD); d.run.start.self = d; try { return V.isValidSdtPortDoc(d) === false; } catch (e) { return false; } })());
t("null / a string / an array → refused", V.isValidSdtPortDoc(null) === false && V.isValidSdtPortDoc("x") === false && V.isValidSdtPortDoc([]) === false);

console.log("== B. module ↔ validator ==");
var negCash = clone(GOOD); negCash.run.book[1].system.cashThb = -12.5; negCash.run.book[1].real = { holdings: {}, cashThb: -3, flat: {} };
t("a negative cash (a withdrawal beyond everything) is still a valid book — the book must always be writable", V.isValidSdtPortDoc(negCash) === true);
var carried = clone(GOOD); carried.run.book[4].system.orders.push({ ticker: "AAA", side: "buy", shares: 1.5, why: "BUY", orderDate: "2026-12-19", note: "เลื่อน" });
// a book saved while the Dip rule was live (26–28 Dec 2026, removed 28 Dec): a SELL with keep and a DIP order still save
var dipBook = clone(GOOD); dipBook.run.book[4].system.orders.push({ ticker: "AAA", side: "sell", shares: 3, why: "SELL", keep: 1.25 }, { ticker: "BBB", side: "buy", shares: 2, why: "DIP" });
t("compat (Dip removed 2026-12-28): a book with keep on a SELL and a DIP order is still valid", V.isValidSdtPortDoc(dipBook) === true);
var badKeep = clone(GOOD); badKeep.run.book[4].system.orders.push({ ticker: "AAA", side: "sell", shares: 3, why: "SELL", keep: "1" });
t("…keep that is not a positive number is refused", V.isValidSdtPortDoc(badKeep) === false);
t("a carried order (orderDate + note เลื่อน) is valid", V.isValidSdtPortDoc(carried) === true);
var cut2 = clone(GOOD); cut2.run.book[1].system.trades.push({ ticker: "BBB", side: "buy", shares: 0.5, price: 10, rate: 35, thb: 175, costThb: 0.53, why: "BUY", orderDate: "2026-12-16", note: "ลดขนาด — เงินไม่พอ" });
t("a trade cut down for cash (note) is valid · a non-US flat holding key (7203.T) is valid", V.isValidSdtPortDoc(cut2) === true && "7203.T" in GOOD.run.start.flat);
var merged = P.mergeDocs(GOOD, clone(GOOD)).doc;
t("a doc that went through mergeDocs is still valid", V.isValidSdtPortDoc(merged) === true);

// ---- C. Vercel handler (api/portfolio.js) ---------------------------------
console.log("== C. api/portfolio.js ?doc=sdtport ==");
process.env.SUPABASE_URL = "https://sb.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
process.env.APP_PASSWORD = "pw";
var handler = require("../api/portfolio.js");
var calls = [];
global.fetch = function (url, init) {
  calls.push({ url: String(url), method: (init && init.method) || "GET", body: init && init.body });
  return Promise.resolve({ ok: true, json: function () { return Promise.resolve([{ data: GOOD }]); }, text: function () { return Promise.resolve(""); } });
};
function call(method, url, body, password) {
  calls = [];
  var req = { method: method, url: url, headers: { "x-portfolio-password": password === undefined ? "pw" : password }, body: body };
  var res = { statusCode: 0, headers: {}, setHeader: function (k, v) { this.headers[k] = v; }, end: function (s) { this.body = JSON.parse(s); } };
  return Promise.resolve(handler(req, res)).then(function () { return { res: res, calls: calls.slice() }; });
}
function postedRow(c) { try { return JSON.parse(c.body)[0]; } catch (e) { return null; } }
var MSG = "Refusing to save: System Daily Trading comparison is malformed.";
call("GET", "/api/portfolio?doc=sdtport").then(function (x) {
  t("GET ?doc=sdtport reads row sdt_port_main", x.res.statusCode === 200 && x.calls.length === 1 && x.calls[0].url.indexOf("id=eq.sdt_port_main&") > 0 && x.res.body.data.run.id === "run-1", x.calls);
  return call("PUT", "/api/portfolio?doc=sdtport", { data: GOOD });
}).then(function (x) {
  var row = x.calls.length === 1 ? postedRow(x.calls[0]) : null;
  t("PUT ?doc=sdtport valid → 200 · POST upsert row sdt_port_main with the same data", x.res.statusCode === 200 && !!row && x.calls[0].method === "POST" && row.id === "sdt_port_main" &&
    JSON.stringify(row.data) === JSON.stringify(GOOD), row && row.id);
  var b = clone(GOOD); b.v = 2;
  return call("PUT", "/api/portfolio?doc=sdtport", { data: b });
}).then(function (x) {
  t("PUT ?doc=sdtport invalid → 400 '" + MSG + "', nothing written", x.res.statusCode === 400 && x.res.body.error === MSG && x.calls.length === 0, x.res.body);
  return call("PUT", "/api/portfolio?doc=sdtport", { data: { v: 1, updatedAt: "2026-12-17T01:00:00.000Z", config: {} } });
}).then(function (x) {
  t("PUT ?doc=sdtport with a settings-copy doc → 400, nothing written", x.res.statusCode === 400 && x.calls.length === 0, x.res.body);
  return call("PUT", "/api/portfolio?doc=sdt", { data: GOOD });
}).then(function (x) {
  t("PUT ?doc=sdt with a comparison doc → 400 (separate validators)", x.res.statusCode === 400 && x.calls.length === 0, x.res.body);
  return call("GET", "/api/portfolio?doc=sdtport", undefined, "wrong");
}).then(function (x) {
  t("GET ?doc=sdtport wrong password → 401 before any I/O", x.res.statusCode === 401 && x.calls.length === 0, x.res.statusCode);
  return call("GET", "/api/portfolio?doc=sdtportx");
}).then(function (x) {
  t("?doc=sdtportx → 400 Unknown doc.", x.res.statusCode === 400 && x.res.body.error === "Unknown doc." && x.calls.length === 0, x.res.body);
}).catch(function (e) {
  fail++;
  console.log("  FAIL  section C threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
