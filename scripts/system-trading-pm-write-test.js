// System Daily Trading → AI Portfolio Manager: a recorded fill moves PM's stock row and its cash (public/system-trading-pm-write.js)
//   node scripts/system-trading-pm-write-test.js
// Spec: docs/superpowers/specs/2026-12-24-sdt-fill-baht-pm-design.md. What must stay true:
//   · แบบ ก (the user's choice): a buy of ฿X = the stock's row +฿X and เงินสดรอซื้อ −฿X (never below 0) · a sell = row −฿X and cash +฿X
//   · a sell-all takes the stock out of PM when the record's shares at the row's own price are ≥ 95% of it (no price anchor:
//     < 25% left after the baht) · PM without the stock = the row is not touched
//   · cash never entered in PM (null) = cash not touched · the document is never PUT without quarters
//   · the row is written the PM page's way (PortfolioCore.updateHolding: fresh GET, one row PUT) — its price anchor cleared
//   · the document PUT keeps every other key and rewrites the latest quarter's foreign-stock row as PM does (applyToDoc, mark:false)
//   · undo = what the marker says PM got — by its shares at the row's price now when anchored (else the baht) · the 5% rule
//     takes out only a row the fill created · an edit = undo + apply, one PUT per row / document
//   · a cash write that failed leaves the marker holding what PM still has · a PUT whose answer was lost = uncertain
//   · nothing that is not a number becomes 0
// Made-up rows; no network.
"use strict";
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 700) : "")); }
}
function read(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
var NOW_ISO = "2026-12-24T03:00:00.000Z", NOW_MS = Date.parse(NOW_ISO);

if (!fs.existsSync(path.join(PUB, "system-trading-pm-write.js"))) {
  t("public/system-trading-pm-write.js exists", false, "module missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}

// a browser with PortfolioCore, ForeignSleeve and the writer · server = { holdings: [rows], doc: document | null, fail: { hGet, hPut, pGet, pPut } }
function world(server) {
  var store = {}, events = [], calls = [];
  var snap = { v: null };
  var ctx = {
    console: console, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean,
    isFinite: isFinite, RegExp: RegExp, Error: Error, Date: Date, Set: Set, Map: Map, setTimeout: setTimeout,
    localStorage: { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    dispatchEvent: function (e) { events.push(e.type); return true; },
    PortfolioDataSnapshot: { read: function () { return snap.v ? clone(snap.v) : null; }, write: function (v) { snap.v = clone(v); return true; } },
    fetch: function (url, opts) {
      var method = opts && opts.method ? opts.method : "GET";
      calls.push(method + " " + url);
      var f = server.fail || {};
      return Promise.resolve().then(function () {
        if (url === "/api/portfolio-holdings") {
          if (method === "GET") {
            if (f.hGet) return { ok: false, status: f.hGet, json: function () { return Promise.resolve({ error: "nope" }); } };
            return { ok: true, status: 200, json: function () { return Promise.resolve({ data: clone(server.holdings) }); } };
          }
          server.hTry = (server.hTry || 0) + 1;
          if (f.hPut || (f.hPutNth && server.hTry === f.hPutNth)) return { ok: false, status: f.hPut || 500, json: function () { return Promise.resolve({ error: "nope" }); } };
          var rows = JSON.parse(opts.body).data;
          server.hPuts = (server.hPuts || []).concat([rows]);
          rows.forEach(function (r) {
            var i = -1;
            server.holdings.forEach(function (h, k) { if (h.canonicalSymbol === r.canonicalSymbol) i = k; });
            if (i >= 0) server.holdings[i] = clone(r); else server.holdings.push(clone(r));
          });
          // the server took it, the answer never came back (a network that dropped mid-way)
          if (f.hPutLost) throw new TypeError("Failed to fetch");
          return { ok: true, status: 200, json: function () { return Promise.resolve({ ok: true }); } };
        }
        if (url === "/api/portfolio") {
          if (method === "GET") {
            if (f.pGet) return { ok: false, status: f.pGet, json: function () { return Promise.resolve({ error: "nope" }); } };
            return { ok: true, status: 200, json: function () { return Promise.resolve({ data: server.doc == null ? null : clone(server.doc) }); } };
          }
          if (f.pPut) return { ok: false, status: f.pPut, json: function () { return Promise.resolve({ error: "nope" }); } };
          server.pPuts = (server.pPuts || []).concat([JSON.parse(opts.body).data]);
          server.doc = JSON.parse(opts.body).data;
          if (f.pPutLost) throw new TypeError("Failed to fetch");
          return { ok: true, status: 200, json: function () { return Promise.resolve({ ok: true }); } };
        }
        throw new Error("unexpected " + url);
      });
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("portfolio-core.js"), ctx, { filename: "portfolio-core.js" });
  vm.runInContext(read("foreign-sleeve.js"), ctx, { filename: "foreign-sleeve.js" });
  vm.runInContext(read("system-trading-pm-write.js"), ctx, { filename: "system-trading-pm-write.js" });
  return { ctx: ctx, W: ctx.SystemTradingPmWrite, core: ctx.PortfolioCore, FS: ctx.ForeignSleeve, store: store, events: events, calls: calls, snap: snap, server: server };
}
// thb = { TICKER: THB per share now } — what the page knows of each stock's latest close × USD/THB (run's thbOf)
function run(w, undo, apply, thb) {
  return w.W.run({ undo: undo, apply: apply, core: w.core, FS: w.FS, fetch: w.ctx.fetch, snapshot: w.ctx.PortfolioDataSnapshot, now: function () { return NOW_ISO; },
    thbOf: function (tk) { return thb && Object.prototype.hasOwnProperty.call(thb, tk) ? thb[tk] : null; } });
}
function row(sym, mv, extra) {
  var o = { canonicalSymbol: sym, displaySymbol: sym, assetName: sym, assetType: "stock", providerSymbol: sym, isHolding: mv > 0, watchlistOnly: !(mv > 0),
    quantity: null, averageCost: null, costValue: null, marketValue: mv, currency: "THB", latestPrice: 9000, latestPriceDate: "2026-12-22",
    targetWeight: null, portfolioBucket: "foreign-stock", accountType: "", notes: "", createdAt: null, updatedAt: "2026-12-01T00:00:00.000Z" };
  if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
  return o;
}
// the portfolio document: Q3 closed, Q4 current (the latest) · a foreign-stock row the PM page keeps in step · cash entered
function pdoc(cash) {
  var d = {
    currentQuarter: "2026-Q4",
    quarters: {
      "2026-Q3": { assets: [{ id: "q3f", type: "foreign-stock", name: "หุ้นต่างประเทศ", manualValue: 800000, snapshotValue: 800000 }] },
      "2026-Q4": { assets: [{ id: "q4f", type: "foreign-stock", name: "หุ้นต่างประเทศ", manualValue: 900000, snapshotValue: 900000, netFlow: 50000 },
        { id: "q4t", type: "thai-stock", name: "หุ้นไทย", manualValue: 100000 }] }
    },
    allocationPlan: { cashBand: [5, 10] },
    retirement: { target: 10 }
  };
  if (cash !== undefined) d.foreignSleeve = { cash: cash, updatedAt: "2026-12-20T00:00:00.000Z" };
  return d;
}
function srvRow(w, sym) { return w.server.holdings.filter(function (h) { return h.canonicalSymbol === sym; })[0] || null; }
function q4f(doc) { return doc.quarters["2026-Q4"].assets.filter(function (a) { return a.type === "foreign-stock"; })[0]; }

(async function () {
  var W = world({ holdings: [], doc: null }).W;
  console.log("== the module ==");
  t("window.SystemTradingPmWrite with run · effectOf · applyRow · undoRow · cashMove · applied · SNAP 5% · SNAP_ALL 25% (a sell-all on a row with no price anchor)",
    !!W && typeof W.run === "function" && typeof W.effectOf === "function" && typeof W.applyRow === "function" && typeof W.undoRow === "function" &&
      typeof W.cashMove === "function" && typeof W.applied === "function" && W.SNAP === 0.05 && W.SNAP_ALL === 0.25);

  console.log("== effectOf: a fill → what PM gets ==");
  var e1 = W.effectOf({ symbol: "tsla", side: "buy", thb: 216000 }, false);
  t("a buy of ฿216,000 TSLA → { ticker TSLA, side buy, thb 216000, sellAll false }", !!e1 && e1.ticker === "TSLA" && e1.side === "buy" && e1.thb === 216000 && e1.sellAll === false, e1);
  t("GOOGL is GOOG (the watchlist's spelling)", W.effectOf({ symbol: "GOOGL", side: "buy", thb: 5 }).ticker === "GOOG");
  var e2 = W.effectOf({ symbol: "TSLA", side: "sell", thb: "270000" }, true);
  t("a sell-all of ฿270,000 (text that is a number) → sellAll true, thb 270000", !!e2 && e2.side === "sell" && e2.sellAll === true && e2.thb === 270000, e2);
  t("baht that is not a number > 0 (null · '' · ' ' · NaN · 0 · −5 · '1e3' · [] · {}) → no effect, never ฿0",
    [null, "", " ", NaN, 0, -5, "1e3", [], {}].every(function (v) { return W.effectOf({ symbol: "TSLA", side: "buy", thb: v }) === null; }));
  t("no ticker / a side that is neither → no effect", W.effectOf({ symbol: "", side: "buy", thb: 5 }) === null && W.effectOf({ symbol: "TSLA", side: "hold", thb: 5 }) === null && W.effectOf(null) === null);

  console.log("== applyRow: the stock's row ==");
  var a1 = W.applyRow(null, e1, NOW_ISO);
  t("a buy with no row → a new held row ฿216,000 in foreign-stock, no price anchor (holding-revalue anchors it as if typed on the PM page) · stock +216000 · created",
    a1.row && a1.row.canonicalSymbol === "TSLA" && a1.row.isHolding === true && a1.row.watchlistOnly === false && a1.row.marketValue === 216000 && a1.row.portfolioBucket === "foreign-stock" &&
      a1.row.latestPrice === null && a1.row.latestPriceDate === null && a1.row.updatedAt === NOW_ISO && a1.stock === 216000 && a1.created === true && a1.removed === false, a1);
  var a2 = W.applyRow(row("TSLA", 100000), e1, NOW_ISO);
  t("a buy on a held row ฿100,000 → ฿316,000, the anchor cleared, every other field kept · not created",
    a2.row.marketValue === 316000 && a2.row.latestPrice === null && a2.row.latestPriceDate === null && a2.row.displaySymbol === "TSLA" && a2.row.portfolioBucket === "foreign-stock" && a2.stock === 216000 && a2.created === false, a2);
  var a3 = W.applyRow(row("TSLA", 0, { isHolding: false, watchlistOnly: true, portfolioBucket: "" }), e1, NOW_ISO);
  t("a buy on a watchlist row (not held, ฿0) → held at ฿216,000, bucket foreign-stock · counted as created (nothing was held)", a3.row.isHolding === true && a3.row.marketValue === 216000 && a3.row.portfolioBucket === "foreign-stock" && a3.created === true, a3);
  var a4 = W.applyRow(row("TSLA", 300000), W.effectOf({ symbol: "TSLA", side: "sell", thb: 100000 }, false), NOW_ISO);
  t("a partial sell ฿100,000 of a ฿300,000 row → ฿200,000 · stock −100000", a4.row.marketValue === 200000 && a4.row.isHolding === true && a4.stock === -100000 && a4.removed === false, a4);
  var a5 = W.applyRow(row("TSLA", 274000), e2, NOW_ISO);
  t("a sell-all ฿270,000 of a ฿274,000 row (฿4,000 left < 5%) → out of PM (not held, ฿0) · stock −274000 (what the row held) · removed",
    a5.row.isHolding === false && a5.row.watchlistOnly === true && a5.row.marketValue === 0 && a5.stock === -274000 && a5.removed === true, a5);
  var a6 = W.applyRow(row("TSLA", 500000), e2, NOW_ISO);
  t("a sell-all ฿270,000 of a ฿500,000 row (shares held outside the record) → ฿230,000 stays · stock −270000", a6.row.marketValue === 230000 && a6.row.isHolding === true && a6.stock === -270000 && a6.removed === false, a6);
  var a7 = W.applyRow(row("TSLA", 80000), W.effectOf({ symbol: "TSLA", side: "sell", thb: 100000 }, false), NOW_ISO);
  t("a partial sell larger than the row (฿100,000 of ฿80,000) → out of PM · stock −80000", a7.row.isHolding === false && a7.row.marketValue === 0 && a7.stock === -80000 && a7.removed === true, a7);
  var a8 = W.applyRow(null, e2, NOW_ISO), a9 = W.applyRow(row("TSLA", 0, { isHolding: false }), e2, NOW_ISO);
  t("a sell of a stock PM does not hold (no row · a watchlist row) → the row is not touched (null) · stock 0 · missing", a8.row === null && a8.stock === 0 && a8.missing === true && a9.row === null && a9.missing === true, [a8, a9]);
  var a10 = W.applyRow(row("TSLA", "abc"), e1, NOW_ISO);
  t("a row whose value is not a number counts as ฿0 held — a buy sets it to the baht bought, not NaN", a10.row.marketValue === 216000, a10.row);

  console.log("== undoRow: back by the baht the marker says ==");
  var mBuy = { at: NOW_ISO, ticker: "TSLA", side: "buy", thb: 216000, stock: 216000, cash: -216000, removed: false, created: true };
  var u1 = W.undoRow(row("TSLA", 220000), mBuy, NOW_ISO);
  t("undo a ฿216,000 buy on a row now worth ฿220,000 (it moved) → ฿4,000 left < 5% → out of PM · stock −220000", u1.row.isHolding === false && u1.row.marketValue === 0 && u1.stock === -220000 && u1.removed === true, u1);
  var u2 = W.undoRow(row("TSLA", 600000), mBuy, NOW_ISO);
  t("undo it on a ฿600,000 row (other shares) → ฿384,000 · anchor cleared", u2.row.marketValue === 384000 && u2.row.isHolding === true && u2.row.latestPrice === null && u2.stock === -216000, u2);
  var mSell = { at: NOW_ISO, ticker: "TSLA", side: "sell", thb: 270000, stock: -274000, cash: 270000, removed: true, created: false };
  var u3 = W.undoRow(row("TSLA", 0, { isHolding: false, watchlistOnly: true }), mSell, NOW_ISO);
  t("undo a sell-all that took it out (stock −274,000) → held again at ฿274,000", u3.row.isHolding === true && u3.row.marketValue === 274000 && u3.stock === 274000, u3);
  var u4 = W.undoRow(null, mBuy, NOW_ISO);
  t("undo a buy when PM no longer has the row → nothing to take back (null · missing)", u4.row === null && u4.missing === true, u4);
  t("applied(): a marker with a ticker and a numeric stock is one · null / {} / a marker of a sell PM did not hold (stock 0, missing) with no cash is not",
    W.applied(mBuy) && W.applied(mSell) && !W.applied(null) && !W.applied({}) && !W.applied({ ticker: "X", stock: 0, cash: null, missing: true }) && W.applied({ ticker: "X", stock: 0, cash: 5000, missing: true }));

  console.log("== cashMove: เงินสดรอซื้อ ==");
  var c1 = W.cashMove(300000, null, e1);
  t("cash ฿300,000, buy ฿216,000 → ฿84,000 · applied −216000 · short 0", c1.cash === 84000 && c1.applied === -216000 && c1.short === 0, c1);
  var c2 = W.cashMove(100000, null, e1);
  t("cash ฿100,000, buy ฿216,000 → ฿0 · applied −100000 · short 116000 (the rest is new money)", c2.cash === 0 && c2.applied === -100000 && c2.short === 116000, c2);
  var c3 = W.cashMove(null, null, e1);
  t("cash never entered (null) → untouched: cash null · applied null", c3.cash === null && c3.applied === null, c3);
  var c4 = W.cashMove(84000, mBuy, null);
  t("undo the buy (its cash −216,000) → ฿300,000 · undone +216000", c4.cash === 300000 && c4.undone === 216000 && c4.applied === null, c4);
  var c5 = W.cashMove(84000, mBuy, W.effectOf({ symbol: "TSLA", side: "buy", thb: 200000 }));
  t("an edit: undo −216,000 then buy ฿200,000 → ฿100,000 · applied −200000", c5.cash === 100000 && c5.applied === -200000 && c5.undone === 216000, c5);
  var c6 = W.cashMove(10000, null, e2);
  t("a sell ฿270,000 → cash +฿270,000", c6.cash === 280000 && c6.applied === 270000, c6);
  var c7 = W.cashMove(50000, { ticker: "TSLA", stock: -50000, cash: 270000 }, null);
  t("undo a sell's +฿270,000 when only ฿50,000 is left → ฿0 (never below) · undone −50000", c7.cash === 0 && c7.undone === -50000, c7);
  t("cash that is not a number ≥ 0 (−1 · '5' · NaN) counts as never entered", [-1, "5", NaN].every(function (v) { return W.cashMove(v, null, e1).cash === null; }));

  console.log("== run: a new buy ==");
  var w1 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  var r1 = await run(w1, null, e1);
  var t1 = srvRow(w1, "TSLA");
  t("TSLA ฿216,000: one row PUT — TSLA held ฿216,000, foreign-stock, no anchor · NVDA untouched",
    (w1.server.hPuts || []).length === 1 && w1.server.hPuts[0].length === 1 && !!t1 && t1.isHolding === true && t1.marketValue === 216000 && t1.portfolioBucket === "foreign-stock" && t1.latestPrice === null &&
      srvRow(w1, "NVDA").marketValue === 600000, w1.server.hPuts);
  var d1 = w1.server.doc;
  t("…the document: read fresh, PUT once — เงินสดรอซื้อ ฿84,000 (updatedAt now) · every other key as it was (Q3 · allocationPlan · retirement · Q4's Thai row)",
    (w1.server.pPuts || []).length === 1 && d1.foreignSleeve.cash === 84000 && d1.foreignSleeve.updatedAt === NOW_ISO && same(d1.quarters["2026-Q3"], pdoc(0).quarters["2026-Q3"]) &&
      same(d1.allocationPlan, { cashBand: [5, 10] }) && same(d1.retirement, { target: 10 }) && same(d1.quarters["2026-Q4"].assets[1], pdoc(0).quarters["2026-Q4"].assets[1]), d1);
  var f1 = q4f(d1);
  t("…the latest quarter's foreign-stock row = PM's sleeve (NVDA 600,000 + TSLA 216,000 + cash 84,000 = 900,000) as the PM page writes it: same id and name, netFlow kept, no fromPM",
    f1.id === "q4f" && f1.name === "หุ้นต่างประเทศ" && f1.manualValue === 900000 && f1.snapshotValue === 900000 && f1.netFlow === 50000 && !("fromPM" in f1) && Math.abs(f1.investedPercent - 816000 / 9000) < 1e-9, f1);
  t("…the marker: TSLA buy ฿216,000 · not a sell-all · stock +216000 · cash −216000 · created · no share count known (no price given) · whole (everything meant was done) · at now",
    same(r1.marker, { at: NOW_ISO, ticker: "TSLA", side: "buy", thb: 216000, all: false, stock: 216000, cash: -216000, removed: false, created: true, missing: false, units: null, whole: true }), r1.marker);
  t("…the result says the cash moved (done) with nothing short", r1.cash.state === "done" && r1.cash.short === 0 && r1.stock.state === "done", r1);
  t("…this browser's copies follow: PortfolioCore's local holdings have TSLA · portfolio-holdings-updated fired · no snapshot to patch (none kept)",
    JSON.parse(w1.store.portfolioHoldingsDraft).some(function (h) { return h.canonicalSymbol === "TSLA" && h.marketValue === 216000; }) && w1.events.indexOf("portfolio-holdings-updated") >= 0);
  t("…the calls, in order: holdings GET → PUT, then the document GET → PUT", same(w1.calls, ["GET /api/portfolio-holdings", "PUT /api/portfolio-holdings", "GET /api/portfolio", "PUT /api/portfolio"]), w1.calls);

  var w1b = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  w1b.snap.v = { dataVersion: 3, portfolioStatus: { mode: "server", data: pdoc(300000) }, portfolioHoldings: { data: [row("NVDA", 600000)] } };
  await run(w1b, null, e1);
  t("a snapshot kept in this browser → its portfolio document gets the new cash (the wrapper's other keys stay) and its holdings get TSLA",
    w1b.snap.v.portfolioStatus.mode === "server" && w1b.snap.v.portfolioStatus.data.foreignSleeve.cash === 84000 && w1b.snap.v.portfolioHoldings.data.some(function (h) { return h.canonicalSymbol === "TSLA"; }), w1b.snap.v);

  console.log("== run: what it must not do ==");
  var w2 = world({ holdings: [row("NVDA", 600000)], doc: pdoc() });
  var r2 = await run(w2, null, e1);
  t("cash never entered in PM → the row is written, the document is NOT PUT · marker cash null · result says not-entered",
    srvRow(w2, "TSLA").marketValue === 216000 && !(w2.server.pPuts || []).length && r2.marker.cash === null && r2.cash.state === "not-entered", r2);
  var w3 = world({ holdings: [row("NVDA", 600000)], doc: { foreignSleeve: { cash: 300000 } } });
  var r3 = await run(w3, null, e1);
  t("a document with no quarters (a server that lost it) → never PUT · the cash is said to be still to move (−216000) · marker cash null",
    !(w3.server.pPuts || []).length && r3.cash.state === "failed" && r3.cash.todo === -216000 && r3.marker.cash === null && r3.marker.stock === 216000, r3);
  var w3b = world({ holdings: [row("NVDA", 600000)], doc: null });
  var r3b = await run(w3b, null, e1);
  t("…nor one answered as null", !(w3b.server.pPuts || []).length && r3b.cash.state === "failed", r3b.cash);
  var w4 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000), fail: { hGet: 500 } });
  var threw = null;
  try { await run(w4, null, e1); } catch (e) { threw = e; }
  t("the holdings cannot be read → it fails, and nothing is written anywhere (no row, no document)", !!threw && !(w4.server.hPuts || []).length && !(w4.server.pPuts || []).length, w4.calls);
  var w5 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000), fail: { pPut: 500 } });
  var r5 = await run(w5, null, e1);
  t("the document PUT refused → the row stays written · cash failed with −216000 still to move · marker cash null", srvRow(w5, "TSLA").marketValue === 216000 && r5.cash.state === "failed" && r5.cash.todo === -216000 && r5.marker.cash === null, r5);
  var w6 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  var r6 = await run(w6, null, W.effectOf({ symbol: "TSLA", side: "sell", thb: 50000 }, false));
  t("a sell of a stock PM does not hold → no row PUT (no empty row made) · cash +฿50,000 · marker stock 0, missing",
    !(w6.server.hPuts || []).length && !srvRow(w6, "TSLA") && w6.server.doc.foreignSleeve.cash === 350000 && r6.marker.stock === 0 && r6.marker.missing === true && r6.marker.cash === 50000, r6);
  var w7 = world({ holdings: [row("GOOGL", 400000)], doc: pdoc(300000) });
  var r7 = await run(w7, null, W.effectOf({ symbol: "GOOG", side: "buy", thb: 10000 }));
  t("GOOG bought when PM keeps the row as GOOGL → the GOOGL row (฿410,000), no second row · marker ticker GOOGL", srvRow(w7, "GOOGL").marketValue === 410000 && !srvRow(w7, "GOOG") && r7.marker.ticker === "GOOGL", w7.server.holdings);

  console.log("== run: undo (delete) and edit ==");
  var w8 = world({ holdings: [row("NVDA", 600000), row("TSLA", 220000)], doc: pdoc(84000) });
  var r8 = await run(w8, mBuy, null);
  t("delete the ฿216,000 buy: TSLA (now ฿220,000) out of PM · cash back to ฿300,000 · no marker", srvRow(w8, "TSLA").isHolding === false && w8.server.doc.foreignSleeve.cash === 300000 && r8.marker === null, r8);
  var w9 = world({ holdings: [row("NVDA", 600000), row("TSLA", 216000)], doc: pdoc(84000) });
  var r9 = await run(w9, mBuy, W.effectOf({ symbol: "TSLA", side: "buy", thb: 200000 }));
  t("edit ฿216,000 → ฿200,000 on the same stock: ONE row PUT (฿200,000) and ONE document PUT (cash ฿100,000) · the new marker",
    w9.server.hPuts.length === 1 && srvRow(w9, "TSLA").marketValue === 200000 && srvRow(w9, "TSLA").isHolding === true && w9.server.pPuts.length === 1 && w9.server.doc.foreignSleeve.cash === 100000 &&
      r9.marker.stock === 200000 && r9.marker.cash === -200000, [w9.server.hPuts, r9.marker]);
  var w10 = world({ holdings: [row("NVDA", 600000), row("TSLA", 216000)], doc: pdoc(84000) });
  var r10 = await run(w10, mBuy, W.effectOf({ symbol: "AMZN", side: "buy", thb: 216000 }));
  t("edit the stock TSLA → AMZN: TSLA taken back out, AMZN in at ฿216,000 · cash unchanged (฿84,000 → back ฿300,000 → ฿84,000) · marker on AMZN",
    srvRow(w10, "TSLA").isHolding === false && srvRow(w10, "AMZN").marketValue === 216000 && w10.server.doc.foreignSleeve.cash === 84000 && r10.marker.ticker === "AMZN", [w10.server.holdings, w10.server.doc.foreignSleeve]);
  var w11 = world({ holdings: [row("NVDA", 600000), row("TSLA", 280000)], doc: pdoc(10000) });
  var r11 = await run(w11, null, e2);
  t("a sell-all ฿270,000 of a ฿280,000 row → out of PM · cash ฿280,000 · marker removed, stock −280000",
    srvRow(w11, "TSLA").isHolding === false && w11.server.doc.foreignSleeve.cash === 280000 && r11.marker.removed === true && r11.marker.stock === -280000 && r11.marker.cash === 270000, r11.marker);
  var w12 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  var r12 = await run(w12, null, null);
  t("nothing to undo and nothing to apply → no request at all", w12.calls.length === 0 && r12.marker === null, w12.calls);
  var w13 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  var r13 = await run(w13, { ticker: "TSLA", stock: 0, cash: null, missing: true }, null);
  t("undo a marker that changed nothing in PM → no request", w13.calls.length === 0 && r13.marker === null, w13.calls);

  // ---- the independent review (2026-12-24) — each of these failed before the fix
  console.log("== review: effectOf carries the shares and the THB price ==");
  var eq = W.effectOf({ symbol: "TSLA", side: "buy", thb: 216000, qty: 16.718266, price: 380, fx: 34 });
  t("a fill with shares, price and rate → qty 16.718266 · THB per share 12,920 (price × rate)", eq.qty === 16.718266 && Math.abs(eq.pxThb - 12920) < 1e-9, eq);
  var eqBad = W.effectOf({ symbol: "TSLA", side: "buy", thb: 216000, qty: "abc", price: null, fx: " " });
  t("…shares / price / rate that are not numbers → null (never 0)", eqBad.qty === null && eqBad.pxThb === null, eqBad);
  var ua = W.applyRow(null, eq, NOW_ISO, null), ub = W.applyRow(null, eq, NOW_ISO, 12000), uc = W.applyRow(row("TSLA", 100000), eq, NOW_ISO, 12000);
  t("the marker's share count = baht ÷ the THB price the row's value stands at: the row's own anchor (฿9,000 → 24) · else the page's latest close (฿12,000 → 18) · else the fill's own (12,920 → 16.718266)",
    uc.units === 24 && ub.units === 18 && Math.abs(ua.units - 16.718266) < 1e-6, [ua.units, ub.units, uc.units]);

  console.log("== review: undo never wipes what PM held before the fill (I3) ==");
  var wA = world({ holdings: [row("NVDA", 600000), row("TSLA", 10000)], doc: pdoc(300000) });
  var rA1 = await run(wA, null, W.effectOf({ symbol: "TSLA", side: "buy", thb: 216000 }));
  t("PM had TSLA ฿10,000 · buy ฿216,000 → ฿226,000 · the marker: not created · 24 shares (฿9,000 the row stood at)", srvRow(wA, "TSLA").marketValue === 226000 && rA1.marker.created === false && rA1.marker.units === 24, rA1.marker);
  await run(wA, rA1.marker, null);
  t("…delete it → TSLA ฿10,000 stays held (the user's own) · cash back to ฿300,000", srvRow(wA, "TSLA").isHolding === true && srvRow(wA, "TSLA").marketValue === 10000 && wA.server.doc.foreignSleeve.cash === 300000,
    [srvRow(wA, "TSLA"), wA.server.doc.foreignSleeve]);
  var wA2 = world({ holdings: [row("NVDA", 600000), row("TSLA", 10000)], doc: pdoc(300000) });
  var rA21 = await run(wA2, null, W.effectOf({ symbol: "TSLA", side: "buy", thb: 216000 }));
  await run(wA2, rA21.marker, W.effectOf({ symbol: "TSLA", side: "buy", thb: 215000 }));
  t("…a typo fix ฿216,000 → ฿215,000 → TSLA ฿225,000 · cash ฿85,000 (PM's total unchanged)", srvRow(wA2, "TSLA").marketValue === 225000 && wA2.server.doc.foreignSleeve.cash === 85000,
    [srvRow(wA2, "TSLA").marketValue, wA2.server.doc.foreignSleeve.cash]);
  var u5 = W.undoRow(row("TSLA", 220000, { latestPrice: null, latestPriceDate: null }), { ticker: "TSLA", side: "buy", thb: 216000, stock: 216000, cash: -216000, created: false }, NOW_ISO);
  t("undo a ฿216,000 buy that did not create the row (฿220,000 now) → ฿4,000 stays — only a row the fill made is taken out by the 5% rule", u5.row.isHolding === true && u5.row.marketValue === 4000 && u5.removed === false, u5);

  console.log("== review: undo follows the price the row moved by (I3) ==");
  var wB = world({ holdings: [row("NVDA", 600000), row("TSLA", 50000)], doc: pdoc(300000) });
  var rB1 = await run(wB, null, W.effectOf({ symbol: "TSLA", side: "buy", thb: 216000 }));
  var tB = srvRow(wB, "TSLA"); tB.marketValue = 212800; tB.latestPrice = 7200; tB.latestPriceDate = "2026-12-30";   // the daily close −20%
  await run(wB, rB1.marker, null);
  t("PM had ฿50,000 · buy ฿216,000 (24 shares) · the price −20% (row ฿212,800 at ฿7,200) · delete → ฿40,000 stays (the user's ฿50,000 after −20%), not wiped",
    srvRow(wB, "TSLA").isHolding === true && srvRow(wB, "TSLA").marketValue === 40000, srvRow(wB, "TSLA"));
  var wB2 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  var rB21 = await run(wB2, null, W.effectOf({ symbol: "TSLA", side: "buy", thb: 216000 }), { TSLA: 12000 });
  var tB2 = srvRow(wB2, "TSLA"); tB2.marketValue = 259200; tB2.latestPrice = 14400; tB2.latestPriceDate = "2026-12-30";   // +20%
  await run(wB2, rB21.marker, null);
  t("a buy that made the row (18 shares at ฿12,000) · the price +20% (฿259,200) · delete → out of PM, nothing left behind · cash back to ฿300,000",
    rB21.marker.units === 18 && srvRow(wB2, "TSLA").isHolding === false && srvRow(wB2, "TSLA").marketValue === 0 && wB2.server.doc.foreignSleeve.cash === 300000, [rB21.marker, srvRow(wB2, "TSLA")]);
  var mS = { ticker: "TSLA", side: "buy", thb: 216000, stock: 216000, cash: -216000, created: true, units: 18 };
  var u6 = W.undoRow(row("TSLA", 216000, { latestPrice: 3000 }), mS, NOW_ISO);
  t("the row's price a quarter of the fill's (a 4:1 split, not a −75% day) → undone by the baht (−216,000), not by shares", u6.stock === -216000 && u6.removed === true, u6);
  var u7 = W.undoRow(row("TSLA", 240000, { latestPrice: 12000 }), { ticker: "TSLA", side: "buy", thb: 100000, stock: 100000, cash: -100000, created: true, units: 10 }, NOW_ISO);
  t("two buys of ฿100,000 (10 shares each, the first made the row) · +20% (฿240,000) · delete the first → ฿120,000 stays (the second's)", u7.row.isHolding === true && u7.row.marketValue === 120000 && u7.stock === -120000, u7);

  console.log("== review: a sell-all takes the stock out of PM by shares, not by the baht it got (I9) ==");
  var s1 = W.applyRow(row("TSLA", 260000, { latestPrice: 13000 }), W.effectOf({ symbol: "TSLA", side: "sell", thb: 240000, qty: 20 }, true), NOW_ISO);
  t("PM: TSLA ฿260,000 at ฿13,000 (20 shares) · ขายหมด the record's 20 for ฿240,000 (−7.7% on a SELL day) → out of PM · stock −260000 · 20 shares",
    s1.row.isHolding === false && s1.removed === true && s1.stock === -260000 && s1.units === 20, s1);
  var s2 = W.applyRow(row("TSLA", 390000, { latestPrice: 13000 }), W.effectOf({ symbol: "TSLA", side: "sell", thb: 240000, qty: 20 }, true), NOW_ISO);
  t("…PM holds 30 (฿390,000) and the record sells its 20 → the 10 outside the record stay (฿130,000) · stock −260000", s2.row.isHolding === true && s2.row.marketValue === 130000 && s2.stock === -260000, s2);
  var s3 = W.applyRow(row("TSLA", 260000, { latestPrice: null, latestPriceDate: null }), W.effectOf({ symbol: "TSLA", side: "sell", thb: 240000, qty: 20 }, true), NOW_ISO);
  var s4 = W.applyRow(row("TSLA", 400000, { latestPrice: null, latestPriceDate: null }), W.effectOf({ symbol: "TSLA", side: "sell", thb: 240000, qty: 20 }, true), NOW_ISO);
  t("…a row with no price anchor (just written): ฿20,000 left of ฿260,000 (< 25%) → out · ฿160,000 left of ฿400,000 → stays", s3.removed === true && s3.row.isHolding === false && s4.row.marketValue === 160000 && s4.removed === false, [s3, s4]);
  var u8 = W.undoRow(row("TSLA", 0, { isHolding: false, watchlistOnly: true, latestPrice: null }), { ticker: "TSLA", side: "sell", thb: 240000, all: true, stock: -260000, cash: 240000, removed: true, units: 20 }, NOW_ISO, 14300);
  var u9 = W.undoRow(row("TSLA", 0, { isHolding: false, watchlistOnly: true, latestPrice: null }), { ticker: "TSLA", side: "sell", thb: 240000, all: true, stock: -260000, cash: 240000, removed: true, units: 20 }, NOW_ISO, null);
  t("undo that sell-all with the price now ฿14,300 → the 20 shares back at ฿286,000 · no price known → the ฿260,000 it took", u8.row.isHolding === true && u8.row.marketValue === 286000 && u9.row.marketValue === 260000, [u8.row, u9.row]);
  var wS = world({ holdings: [row("NVDA", 600000), row("TSLA", 260000, { latestPrice: 13000 })], doc: pdoc(10000) });
  var rS = await run(wS, null, W.effectOf({ symbol: "TSLA", side: "sell", thb: 240000, qty: 20 }, true));
  t("run: that sell-all → TSLA out of PM · cash +฿240,000 · the marker says sell-all with 20 shares", srvRow(wS, "TSLA").isHolding === false && wS.server.doc.foreignSleeve.cash === 250000 && rS.marker.all === true && rS.marker.units === 20, rS.marker);

  console.log("== review: a cash write that failed is never forgotten (I6) ==");
  var wF = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  var rF1 = await run(wF, null, W.effectOf({ symbol: "TSLA", side: "buy", thb: 216000 }));
  wF.server.fail = { pPut: 500 };
  var rF2 = await run(wF, rF1.marker, W.effectOf({ symbol: "TSLA", side: "buy", thb: 100000 }));
  t("buy ฿216,000 (cash ฿84,000) · edit to ฿100,000 while the document PUT is refused → TSLA ฿100,000 · cash still ฿84,000 · the marker keeps the −216,000 PM still has in cash · not whole",
    srvRow(wF, "TSLA").marketValue === 100000 && wF.server.doc.foreignSleeve.cash === 84000 && rF2.marker.stock === 100000 && rF2.marker.cash === -216000 && rF2.marker.whole === false && rF2.cash.state === "failed", rF2);
  wF.server.fail = {};
  await run(wF, rF2.marker, null);
  t("…then delete it → TSLA out · cash back to ฿300,000 (not ฿84,000 — no ฿216,000 lost)", srvRow(wF, "TSLA").isHolding === false && wF.server.doc.foreignSleeve.cash === 300000, [srvRow(wF, "TSLA"), wF.server.doc.foreignSleeve]);
  t("a new buy whose document PUT was refused → the marker is not whole (cash null: nothing moved)", r5.marker.whole === false && r5.marker.cash === null && r5.marker.stock === 216000, r5.marker);
  var mB2 = { at: NOW_ISO, ticker: "TSLA", side: "buy", thb: 216000, stock: 216000, cash: -216000, removed: false, created: true, missing: false };
  var wR = world({ holdings: [row("NVDA", 600000), row("TSLA", 216000, { latestPrice: null })], doc: pdoc(84000), fail: { pPut: 500 } });
  var rR = await run(wR, mB2, null);
  t("undo (delete) whose cash PUT is refused → TSLA out, but a marker stays: stock 0 · cash −216000 (still in PM) · not whole · applied", srvRow(wR, "TSLA").isHolding === false && !!rR.marker &&
    rR.marker.stock === 0 && rR.marker.cash === -216000 && rR.marker.whole === false && W.applied(rR.marker), rR.marker);
  wR.server.fail = {};
  var rR2 = await run(wR, rR.marker, null);
  t("…undo that marker → cash ฿300,000 · nothing left (no marker)", wR.server.doc.foreignSleeve.cash === 300000 && rR2.marker === null, [wR.server.doc.foreignSleeve, rR2.marker]);
  var wP = world({ holdings: [row("NVDA", 600000), row("TSLA", 216000, { latestPrice: null })], doc: pdoc(84000), fail: { hPutNth: 2 } });
  var rP = await run(wP, mB2, W.effectOf({ symbol: "AMZN", side: "buy", thb: 216000 }));
  t("edit TSLA → AMZN where AMZN's row PUT is refused → TSLA taken out, cash back (฿300,000) · partial · a marker on AMZN with nothing in PM, not whole",
    rP.stock.state === "partial" && srvRow(wP, "TSLA").isHolding === false && !srvRow(wP, "AMZN") && wP.server.doc.foreignSleeve.cash === 300000 && !!rP.marker && rP.marker.ticker === "AMZN" &&
      rP.marker.stock === 0 && rP.marker.whole === false && !W.applied(rP.marker), rP);

  console.log("== review: cash too short to undo a sale is said (I10) ==");
  var wC = world({ holdings: [row("NVDA", 600000), row("TSLA", 300000)], doc: pdoc(0) });
  var rC1 = await run(wC, null, W.effectOf({ symbol: "TSLA", side: "sell", thb: 100000 }, false));
  wC.server.doc.foreignSleeve.cash = 20000;   // ฿80,000 spent on the PM page since
  var rC2 = await run(wC, rC1.marker, null);
  t("sell ฿100,000 (cash ฿100,000) · ฿80,000 of it spent · delete the sell → cash ฿0 · the result says ฿80,000 could not be taken back", wC.server.doc.foreignSleeve.cash === 0 && rC2.cash.undoShort === 80000, rC2.cash);

  console.log("== review: the quarter's foreign-stock row follows a cash-only undo ==");
  var wD = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000) });
  var rD1 = await run(wD, null, W.effectOf({ symbol: "TSLA", side: "sell", thb: 50000 }, false));
  await run(wD, rD1.marker, null);
  t("a sell of a stock PM did not hold (cash +฿50,000), then undone → cash ฿300,000 and the quarter's row NVDA 600,000 + cash 300,000 = 900,000 (holdings read fresh)",
    wD.server.doc.foreignSleeve.cash === 300000 && q4f(wD.server.doc).manualValue === 900000, [wD.server.doc.foreignSleeve, q4f(wD.server.doc)]);

  console.log("== review: a write whose answer was lost is unsure, not failed ==");
  var wU = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000), fail: { hPutLost: true } });
  var eU = null;
  try { await run(wU, null, e1); } catch (e) { eU = e; }
  t("the row PUT's answer lost (the server took it) → it rejects as unsure", !!eU && eU.uncertain === true && !!srvRow(wU, "TSLA"), eU && String(eU.message));
  var wU2 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000), fail: { hPut: 500 } });
  var eU2 = null;
  try { await run(wU2, null, e1); } catch (e) { eU2 = e; }
  t("…refused with HTTP 500 → rejects, and not as unsure (nothing was written)", !!eU2 && !eU2.uncertain && !srvRow(wU2, "TSLA"), eU2 && String(eU2.message));
  var wU3 = world({ holdings: [row("NVDA", 600000)], doc: pdoc(300000), fail: { pPutLost: true } });
  var rU3 = await run(wU3, null, e1);
  t("the document PUT's answer lost → the result is unsure", rU3.uncertain === true, rU3);
  t("a write that went through is not unsure", !r1.uncertain && !r9.uncertain);

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
