// public/chart-symbols.js — the /chart page's symbol list and input rules (2027-01-01, the user: "เอาส่วนของ price chart
// ขึ้นมาเป็นเมนูใหม่เลย … จะมาใช้ที่นี่ ไม่ใช่ tradingview แล้ว" · "ทำ 1 + 2": type any symbol + arrows)
//   node scripts/chart-symbols-test.js
// What must stay true:
//   · input = A–Z 0–9 . ^ - after trim + upper-case, 1–15 long (length judged before characters) · BTC / BTCUSD / BTC-USD
//     → key BTC (Yahoo BTC-USD), ETH likewise · anything else is refused with a Thai hint, never requested
//   · suggestion groups in order: PM holdings · SDT watchlist (minus PM and coins) · crypto · index · recently opened (≤ 8)
//   · junk in storage (non-strings, repeats, 40 characters) is cleaned, never shown
//   · the start symbol: the path → the last opened → the first PM holding → QQQ
"use strict";
var path = require("path");
var CS = require(path.join(__dirname, "..", "public", "chart-symbols.js"));
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 400) : "")); }
}
function js(v) { return JSON.stringify(v); }
function store(raw) { var m = {}; if (raw != null) m.chartRecent_v1 = raw; return { _m: m, getItem: function (k) { return k in m ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); } }; }

console.log("== normalize / hint ==");
t("VERSION cs-1 · RECENT_KEY chartRecent_v1", CS.VERSION === "cs-1" && CS.RECENT_KEY === "chartRecent_v1", [CS.VERSION, CS.RECENT_KEY]);
t("\" ddog \" → { ok, key DDOG, provider DDOG, label DDOG }", js(CS.normalize(" ddog ")) === js({ ok: true, key: "DDOG", provider: "DDOG", label: "DDOG" }), CS.normalize(" ddog "));
t("btcusd → key BTC · provider BTC-USD · label BTC", CS.normalize("btcusd").key === "BTC" && CS.normalize("btcusd").provider === "BTC-USD" && CS.normalize("btcusd").label === "BTC", CS.normalize("btcusd"));
t("BTC and BTC-USD → the same BTC", CS.normalize("BTC").key === "BTC" && CS.normalize("btc-usd").key === "BTC" && CS.normalize("BTC-USD").provider === "BTC-USD");
t("ETHUSD → provider ETH-USD · eth → key ETH", CS.normalize("ETHUSD").provider === "ETH-USD" && CS.normalize("eth").key === "ETH" && CS.normalize("ETH-USD").key === "ETH");
t("PTT.BK and ^NDX are fine", CS.normalize("PTT.BK").ok === true && CS.normalize("^NDX").ok === true && CS.normalize("^ndx").key === "^NDX");
t("EURUSD=X → chars ('=' is not allowed)", CS.normalize("EURUSD=X").ok === false && CS.normalize("EURUSD=X").reason === "chars", CS.normalize("EURUSD=X"));
t("\"\" and spaces → empty", CS.normalize("").reason === "empty" && CS.normalize("   ").reason === "empty");
t("16 characters → length (even with a bad character in it: length first)", CS.normalize("A".repeat(16)).reason === "length" && CS.normalize("A".repeat(15) + "$").reason === "length" && CS.normalize("A".repeat(15)).ok === true);
t("null / 42 / {} → { ok: false, reason: empty }", js(CS.normalize(null)) === js({ ok: false, reason: "empty" }) && js(CS.normalize(42)) === js({ ok: false, reason: "empty" }) && js(CS.normalize({})) === js({ ok: false, reason: "empty" }));
t("Thai text / a space inside / a slash → chars", CS.normalize("ปตท").reason === "chars" && CS.normalize("BRK B").reason === "chars" && CS.normalize("A/B").reason === "chars");
t("hints: empty · chars · length", CS.hint("empty") === "พิมพ์ชื่อหุ้นก่อน" && CS.hint("chars") === "ใช้ได้เฉพาะ A–Z 0–9 . ^ -" && CS.hint("length") === "ยาวได้ไม่เกิน 15 ตัว", [CS.hint("empty"), CS.hint("chars"), CS.hint("length")]);

console.log("== groupsOf / filter / find ==");
var HOLD = [
  { canonicalSymbol: "NVDA", isHolding: true },
  { canonicalSymbol: "DDOG", isHolding: true },
  { canonicalSymbol: "K-GTECHRMF", isHolding: true, assetType: "THAI_MUTUAL_FUND" }, // a Thai fund: not in the PM group
  { canonicalSymbol: "AMZN", isHolding: false }                                     // in the table, not held
];
var g = CS.groupsOf({ holdings: HOLD, watchlist: ["DDOG", "AAPL", "BTC-USD", "aapl"], recent: ["QQQ", "TSLA"] });
function it(k, p, l) { return { key: k, provider: p || k, label: l || k }; }
var WANT = [
  { id: "pm", label: "หุ้นใน AI Portfolio Manager", items: [it("DDOG"), it("NVDA")] },
  { id: "sdt", label: "Watchlist ของ System Daily Trading", items: [it("AAPL")] },
  { id: "crypto", label: "คริปโต", items: [it("BTC", "BTC-USD"), it("ETH", "ETH-USD")] },
  { id: "index", label: "ดัชนี", items: [it("QQQ")] },
  { id: "recent", label: "เปิดล่าสุด", items: [it("QQQ"), it("TSLA")] }
];
t("groups exactly: pm [DDOG NVDA] · sdt [AAPL] (PM's DDOG, BTC, a repeat dropped) · crypto [BTC ETH] · index [QQQ] · recent [QQQ TSLA]", js(g) === js(WANT), g);
var g0 = CS.groupsOf({});
t("groupsOf({}) → crypto + index only", js(g0.map(function (x) { return x.id; })) === js(["crypto", "index"]), g0);
var gj;
try { gj = CS.groupsOf({ holdings: "x", watchlist: [null, 7, "", "bad$", "x".repeat(40), "msft"], recent: { a: 1 } }); } catch (e) { gj = null; }
t("junk inputs → no throw · only valid keys (MSFT) · no empty group", gj && js(gj.map(function (x) { return x.id; })) === js(["sdt", "crypto", "index"]) && gj[0].items.length === 1 && gj[0].items[0].key === "MSFT", gj);
var fd = CS.filter(g, "dd");
t("filter \"dd\" → only DDOG (groups without a match dropped)", js(fd) === js([{ id: "pm", label: "หุ้นใน AI Portfolio Manager", items: [it("DDOG")] }]), fd);
t("filter \"\" → everything", js(CS.filter(g, "")) === js(g) && js(CS.filter(g, "   ")) === js(g));
t("filter \"btcusd\" → BTC (the alias is the query's normalised key)", js(CS.filter(g, "btcusd").map(function (x) { return x.id; })) === js(["crypto"]) && CS.filter(g, "btcusd")[0].items[0].key === "BTC", CS.filter(g, "btcusd"));
t("filter with no match → []", js(CS.filter(g, "ZZZZ")) === "[]");
t("find DDOG → its item · find XYZ → null · find on junk → null", js(CS.find(g, "DDOG")) === js(it("DDOG")) && CS.find(g, "XYZ") === null && CS.find(null, "DDOG") === null && CS.find(g, 5) === null);

console.log("== recently opened ==");
t("pushRecent([A, B], b) → [B, A]", js(CS.pushRecent(["A", "B"], "b")) === js(["B", "A"]), CS.pushRecent(["A", "B"], "b"));
var r9 = [];
["A", "B", "C", "D", "E", "F", "G", "H", "I"].forEach(function (k) { r9 = CS.pushRecent(r9, k); });
t("nine pushes keep the newest 8", js(r9) === js(["I", "H", "G", "F", "E", "D", "C", "B"]), r9);
t("pushRecent([null, 5, 40 chars, A], C) → [C, A]", js(CS.pushRecent([null, 5, "x".repeat(40), "A"], "C")) === js(["C", "A"]), CS.pushRecent([null, 5, "x".repeat(40), "A"], "C"));
t("pushRecent with a bad key → the cleaned list, unchanged otherwise", js(CS.pushRecent(["A"], "bad$")) === js(["A"]) && js(CS.pushRecent("x", "A")) === js(["A"]));
t("pushRecent(btcusd) → BTC (aliases stored once)", js(CS.pushRecent(["BTC"], "btcusd")) === js(["BTC"]));
t("readRecent \"{bad\" → [] · nothing stored → [] · no storage → []", js(CS.readRecent(store("{bad"))) === "[]" && js(CS.readRecent(store(null))) === "[]" && js(CS.readRecent(null)) === "[]");
t("readRecent [BTC, BTC, 7] → [BTC] · an object → []", js(CS.readRecent(store(js(["BTC", "BTC", 7])))) === js(["BTC"]) && js(CS.readRecent(store(js({ a: 1 })))) === "[]");
var st = store(null);
CS.writeRecent(st, ["TSLA", "tsla", null, "QQQ"]);
t("writeRecent keeps the cleaned list under chartRecent_v1", st._m.chartRecent_v1 === js(["TSLA", "QQQ"]), st._m);
var okW = true;
try { CS.writeRecent({ setItem: function () { throw new Error("quota"); } }, ["A"]); CS.writeRecent(null, ["A"]); CS.readRecent({ getItem: function () { throw new Error("denied"); } }); } catch (e) { okW = false; }
t("storage that throws (private mode / full) → no throw", okW);

console.log("== the path / the start symbol ==");
t("/chart/DDOG → DDOG", CS.symbolFromPath("/chart/DDOG") === "DDOG");
t("/chart/%5ENDX → ^NDX", CS.symbolFromPath("/chart/%5ENDX") === "^NDX");
t("/chart and /chart/ → null", CS.symbolFromPath("/chart") === null && CS.symbolFromPath("/chart/") === null);
t("/chart/bad$ → null · /chart/%E0%A4%A → null (bad escape) · /chart/A/B → null", CS.symbolFromPath("/chart/bad$") === null && CS.symbolFromPath("/chart/%E0%A4%A") === null && CS.symbolFromPath("/chart/A/B") === null);
t("/chart/btcusd → BTC · /chart/ddog/ → DDOG · not a /chart path → null", CS.symbolFromPath("/chart/btcusd") === "BTC" && CS.symbolFromPath("/chart/ddog/") === "DDOG" && CS.symbolFromPath("/asset/DDOG") === null && CS.symbolFromPath(null) === null);
t("startSymbol: the path wins", CS.startSymbol({ path: "/chart/TSLA", recent: ["AAPL"], holdings: HOLD }) === "TSLA");
t("…then the last opened", CS.startSymbol({ path: "/chart", recent: ["AAPL", "MSFT"], holdings: HOLD }) === "AAPL");
t("…then the first PM holding (A–Z)", CS.startSymbol({ path: "/chart", recent: [], holdings: HOLD }) === "DDOG");
t("…then QQQ", CS.startSymbol({ path: "/chart" }) === "QQQ" && CS.startSymbol({}) === "QQQ" && CS.startSymbol(null) === "QQQ");
t("a bad path falls through to the next · junk in recent is skipped", CS.startSymbol({ path: "/chart/bad$", recent: [7, "", "AAPL"], holdings: HOLD }) === "AAPL");

console.log("== no money ==");
var strings = js([CS.LABELS, CS.hint("empty"), CS.hint("chars"), CS.hint("length"), g]);
t("no ฿ in any label or hint", strings.indexOf("฿") < 0);

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
