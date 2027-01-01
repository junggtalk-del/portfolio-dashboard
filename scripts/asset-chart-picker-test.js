// public/asset-chart-picker.js — the asset page chart's symbol menu (2027-01-01, the user: "เมื่อกดดูกราฟแล้ว ให้สามารถเลือก
// หุ้นที่อยู่ใน ai portfolio ได้เลย รวมถึง btcusd กับ ethusd ด้วย")
//   node scripts/asset-chart-picker-test.js
// What must stay true:
//   · "หุ้นใน AI Portfolio Manager" = the rows PM counts as held: isHolding + ForeignSleeve.bucketOf === "foreign-stock" · A–Z
//   · "คริปโต" = BTC + ETH always · "หน้านี้" = the page's own symbol only when it is in neither group
//   · odd rows (null / "" / spaces / not an array) never make an empty option and never throw
"use strict";
var path = require("path");
var P = require(path.join(__dirname, "..", "public", "asset-chart-picker.js"));
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 400) : "")); }
}
function keysOf(groups, id) {
  var g = (groups || []).filter(function (x) { return x.id === id; })[0];
  return g ? g.items.map(function (i) { return i.key; }) : null;
}

var ROWS = [
  { canonicalSymbol: "PLTR", isHolding: true, assetName: "Palantir" },
  { canonicalSymbol: "nvda ", isHolding: true },
  { canonicalSymbol: "AMZN", isHolding: false },                                   // in the table, not held
  { canonicalSymbol: "GULF.BK", isHolding: true },                                 // Thai stock sleeve
  { canonicalSymbol: "BTCUSD", isHolding: true },                                  // bitcoin sleeve
  { canonicalSymbol: "K-GTECHRMF", isHolding: true, assetType: "THAI_MUTUAL_FUND" }, // Thai fund
  { canonicalSymbol: "GOOGL", isHolding: true },
  { canonicalSymbol: "GOOG", isHolding: true },
  { canonicalSymbol: "PLTR", isHolding: true },                                    // the same symbol twice
  { canonicalSymbol: "TSM", isHolding: true, providerSymbol: "TSM" },
  { canonicalSymbol: "META", isHolding: true, portfolioBucket: "foreign-stock" }
];

console.log("== listOf ==");
var g = P.listOf(ROWS, { key: "NVDA", label: "NVDA", provider: "NVDA" });
t("groups in order pm · crypto (the page's NVDA is held → no \"หน้านี้\")", JSON.stringify(g.map(function (x) { return x.id; })) === '["pm","crypto"]', g.map(function (x) { return x.id; }));
t("pm = held foreign stocks only, A–Z, one per symbol, trimmed + upper-cased", JSON.stringify(keysOf(g, "pm")) === '["GOOG","GOOGL","META","NVDA","PLTR","TSM"]', keysOf(g, "pm"));
t("group labels exactly as designed", g[0].label === "หุ้นใน AI Portfolio Manager" && g[1].label === "คริปโต", g.map(function (x) { return x.label; }));
t("crypto = BTC (BTCUSD → Yahoo BTC-USD) + ETH (ETH-USD)", JSON.stringify(g[1].items) === JSON.stringify([{ key: "BTCUSD", label: "BTC", provider: "BTC-USD" }, { key: "ETH-USD", label: "ETH", provider: "ETH-USD" }]), g[1].items);
var pltr = P.find(g, "PLTR");
t("an item = { key, label, provider } · provider = the row's providerSymbol, else the key", pltr && pltr.key === "PLTR" && pltr.label === "PLTR" && pltr.provider === "PLTR" && P.find(g, "TSM").provider === "TSM", pltr);

var gp = P.listOf(ROWS, { key: "PTT.BK", label: "PTT", provider: "PTT.BK" });
t("the page's PTT.BK is in neither group → \"หน้านี้\" first, with its own label and provider", gp[0].id === "page" && gp[0].label === "หน้านี้" && JSON.stringify(gp[0].items) === JSON.stringify([{ key: "PTT.BK", label: "PTT", provider: "PTT.BK" }]), gp[0]);
var gb = P.listOf(ROWS, { key: "BTCUSD", label: "BTCUSD", provider: "BTC-USD" });
t("the page's BTCUSD is the crypto BTC → no \"หน้านี้\", BTC listed once", gb[0].id === "pm" && keysOf(gb, "crypto").filter(function (k) { return k === "BTCUSD"; }).length === 1, gb.map(function (x) { return x.id; }));

console.log("== no holdings / odd input ==");
var gn = P.listOf(null, { key: "NVDA", label: "NVDA", provider: "NVDA" });
t("no holdings (snapshot not loaded) → the page's symbol + BTC + ETH", JSON.stringify(gn.map(function (x) { return x.id; })) === '["page","crypto"]' && keysOf(gn, "page")[0] === "NVDA", gn);
var odd = [null, 5, "PLTR", {}, { canonicalSymbol: null, isHolding: true }, { canonicalSymbol: "", isHolding: true }, { canonicalSymbol: "   ", isHolding: true }, { ticker: "amd", isHolding: true }];
var go;
try { go = P.listOf(odd, { key: "NVDA", label: "NVDA" }); } catch (e) { go = null; }
t("rows null / a number / a string / {} / symbol null, \"\", spaces → skipped · ticker used when canonicalSymbol is missing", go && JSON.stringify(keysOf(go, "pm")) === '["AMD"]', go);
var allKeys = [];
(go || []).forEach(function (x) { x.items.forEach(function (i) { allKeys.push(i.key); }); });
t("…no empty key anywhere", allKeys.length > 0 && allKeys.every(function (k) { return typeof k === "string" && k.length > 0; }), allKeys);
t("the page given with no provider → provider = its key", P.find(go, "NVDA") && P.find(go, "NVDA").provider === "NVDA", go);
var gx;
try { gx = P.listOf({ data: ROWS }, null); } catch (e) { gx = "threw " + e.message; }
t("rows not an array, page missing → crypto only, no throw", Array.isArray(gx) && JSON.stringify(gx.map(function (x) { return x.id; })) === '["crypto"]', gx);
var gs;
try { gs = P.listOf([], { key: "", label: "" }); } catch (e) { gs = null; }
t("the page's key empty → no \"หน้านี้\" group", Array.isArray(gs) && gs.every(function (x) { return x.id !== "page"; }), gs);

console.log("== find ==");
t("find across groups (pm · crypto · page) and a miss → null", P.find(gp, "PTT.BK").label === "PTT" && P.find(g, "ETH-USD").label === "ETH" && P.find(g, "AMZN") === null && P.find(null, "X") === null && P.find(g, null) === null);

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
