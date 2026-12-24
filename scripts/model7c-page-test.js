// The public Model 7C signals page — the phone page (public/model7c.html · model7c.js · model7c.css)
//   node scripts/model7c-page-test.js
// Spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
// What must stay true:
//   · no password: the page loads no auth / Privacy Lock / app menu script and asks /api/ohlc?mode=7c with no header
//   · signals grouped ซื้อ (with เติมกลับ) · ลด 50% · ขาย · a ลด 50% / ขาย says the system holds the stock
//   · three lights per signal, only that day's lit, aria-label วันที่ N จาก 3 — 2026-12-23 (the user): coloured by the
//     kind, deep on day 1 → lightest on day 3 (ซื้อ / เติมกลับ green · ลด 50% orange · ขาย red)
//   · each card shows ROC 63 · the server's order (by ROC) is kept · each group says how it is ordered
//   · a button opens the track record: periods 1 เดือน … ตั้งแต่ 22 ธ.ค. · ทำตามระบบ / ถือเฉย ๆ / QQQM ซื้อแล้วถือ · three
//     lines · each % with its DD (deepest fall) in brackets beside it — 2026-12-24 (the user) · the index named by the answer
//     (track.bench; an older answer without it measured QQQ) · trades · the caveats · the open box and the period survive a redraw
//   · a day with no signal says so · stocks with no signal fold away · failed / stale / short are named · never ฿
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");
var PUB = path.join(__dirname, "..", "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + String(typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600) : "")); }
}
function read(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }
function text(h) { return String(h).replace(/<[^>]+>/g, " ").replace(/\s+/g, " "); }
function exists(f) { return fs.existsSync(path.join(PUB, f)); }

console.log("== the files ==");
t("public/model7c.html · model7c.js · model7c.css exist", exists("model7c.html") && exists("model7c.js") && exists("model7c.css"));
if (!exists("model7c.html") || !exists("model7c.js")) { console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + (fail + 1) + " failed"); process.exit(1); }
var HTML = read("model7c.html");
t("the page loads model7c.js and model7c.css with a ?v= tag · lang th · phone viewport",
  /<script src="\/model7c\.js\?v=[^"]+"><\/script>/.test(HTML) && /<link rel="stylesheet" href="\/model7c\.css\?v=[^"]+"/.test(HTML) && /<html lang="th">/.test(HTML) && /width=device-width/.test(HTML));
t("2026-12-24: both carry the new tag 20261224-m7-4 (2 · 3 · 4 · 5 · 10 ปี)",
  /model7c\.js\?v=20261224-m7-4"/.test(HTML) && /model7c\.css\?v=20261224-m7-4"/.test(HTML), HTML);
t("no password, lock or menu: no api-auth.js · privacy.js · app-navigation.js · portfolio-core.js", !/api-auth\.js|privacy\.js|app-navigation\.js|portfolio-core\.js/.test(HTML), HTML);
var VJ = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8"));
var rw = VJ.rewrites.map(function (r) { return r.source; });
t("vercel.json rewrites /model7c → /model7c.html before the catch-all", rw.indexOf("/model7c") >= 0 && rw.indexOf("/model7c") < rw.indexOf("/((?!api/.*).*)") &&
  VJ.rewrites[rw.indexOf("/model7c")].destination === "/model7c.html");
var ALL = HTML + read("model7c.js") + (exists("model7c.css") ? read("model7c.css") : "");
t("never the banned copy (EMA12/26 · SMA200 · กฎ 1/2/3)", !/EMA12\/26 · SMA200/.test(ALL) && !/กฎ [123]/.test(ALL));

// ---- the module in a vm
var calls = [];
function load(answer) {
  var root = { innerHTML: "", listeners: {}, addEventListener: function (k, fn) { this.listeners[k] = fn; } };
  var doc = { visibilityState: "visible", listeners: {}, getElementById: function (id) { return id === "m7Root" ? root : null; },
    addEventListener: function (k, fn) { this.listeners[k] = fn; } };
  var cx = { console: console, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean,
    isFinite: isFinite, RegExp: RegExp, Error: Error, Date: Date, setTimeout: setTimeout, document: doc,
    fetch: function (url, opts) { calls.push({ url: url, opts: opts || null }); return typeof answer === "function" ? answer(url) : Promise.resolve(answer); } };
  cx.window = cx;
  vm.createContext(cx);
  vm.runInContext(read("model7c.js"), cx, { filename: "model7c.js" });
  return { M: cx.Model7c, root: root, doc: doc };
}
function ok(body) { return { ok: true, status: 200, json: function () { return Promise.resolve(body); } }; }
function period(key, from, to, sys, hold, qqq, dd, trades, curve) {
  return { key: key, from: from, to: to, n: 22, sys: sys, hold: hold, qqq: qqq, ddSys: dd[0], ddHold: dd[1], ddQqq: dd[2], trades: trades, curve: curve };
}
var TRACK = { bench: "QQQM", fee: 0.003, live: "2026-12-22", held: 10, of: 22, periods: [
  period("1m", "2026-11-18", "2026-12-18", 0.044, 0.198, 0.051, [-0.013, -0.065, -0.02], 19, [["2026-11-18", 1, 1, 1], ["2026-12-01", 1.02, 1.1, 1.03], ["2026-12-18", 1.044, 1.198, 1.051]]),
  period("3m", "2026-09-18", "2026-12-18", -0.082, -0.08, 0.02, [-0.137, -0.246, -0.09], 76, [["2026-09-18", 1, 1, 1], ["2026-11-01", 0.9, 0.85, 0.95], ["2026-12-18", 0.918, 0.92, 1.02]]),
  period("6m", "2026-06-18", "2026-12-18", -0.098, 0.033, 0.06, [-0.143, -0.237, -0.1], 128, [["2026-06-18", 1, 1, 1], ["2026-12-18", 0.902, 1.033, 1.06]]),
  period("1y", "2025-12-18", "2026-12-18", 0.128, 0.204, 0.15, [-0.185, -0.305, -0.12], 204, [["2025-12-18", 1, 1, 1], ["2026-06-01", 1.3, 1.4, 1.1], ["2026-12-18", 1.128, 1.204, 1.15]]),
  period("live", "2026-12-22", "2026-12-22", 0, 0, 0, [0, 0, 0], 0, [["2026-12-22", 1, 1, 1]])] };
var DATA = { ok: true, v: 1, version: "p7c-3", computedAt: "2026-12-19T03:02:00.000Z", asOf: "2026-12-18", count: 22,
  signals: [{ ticker: "CRWD", kind: "BUY", date: "2026-12-18", day: 1, close: 412.3, roc: 12.3 }, { ticker: "AVGO", kind: "TOPUP", date: "2026-12-17", day: 2, close: 1234.5, roc: 4.5 },
    { ticker: "LLY", kind: "REDUCE", date: "2026-12-18", day: 1, close: 801, roc: -3.21 }, { ticker: "AMD", kind: "SELL", date: "2026-12-16", day: 3, close: 98.765, roc: null }],
  quiet: ["AAPL", "META", "MSFT"], stale: ["OLDX"], short: ["NEWX"], failed: ["BADX"], track: TRACK };

var steps = [];
steps.push(function () {
  console.log("== the signals ==");
  var P = load(ok(DATA));
  t("window.Model7c with html(data) and boot()", !!P.M && typeof P.M.html === "function" && typeof P.M.boot === "function");
  var h = P.M.html(DATA), x = text(h);
  t("title สัญญาณ Model 7C · ราคาปิด 18 ธ.ค. · คำนวณเมื่อ 19 ธ.ค. 10:02 น. (Bangkok)", /สัญญาณ Model 7C/.test(x) && /ราคาปิด 18 ธ\.ค\./.test(x) && /คำนวณเมื่อ 19 ธ\.ค\. 10:02 น\./.test(x), x.slice(0, 300));
  var iBuy = x.indexOf("ซื้อ ("), iRed = x.indexOf("ลด 50% ("), iSell = x.indexOf("ขาย (");
  t("groups in order: ซื้อ (2) · ลด 50% (1) · ขาย (1)", iBuy >= 0 && iBuy < iRed && iRed < iSell && /ซื้อ \(2\)/.test(x) && /ลด 50% \(1\)/.test(x) && /ขาย \(1\)/.test(x), x);
  t("ซื้อ: CRWD · ครบ 3 เงื่อนไข → ซื้อ · ราคาปิด $412.30", /CRWD/.test(x) && /ครบ 3 เงื่อนไข → ซื้อ/.test(x) && /\$412\.30/.test(x), x);
  t("เติมกลับ inside ซื้อ: AVGO · เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม · $1,234.50", /เติมกลับ/.test(x) && /เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม/.test(x) && /\$1,234\.50/.test(x) && x.indexOf("AVGO") < iRed, x);
  t("ลด 50%: LLY · ระบบถืออยู่ → ขายครึ่งหนึ่ง", /LLY/.test(x) && /ระบบถืออยู่ → ขายครึ่งหนึ่ง/.test(x));
  t("ขาย: AMD · ระบบถืออยู่ → ขายทั้งหมด · $98.77", /AMD/.test(x) && /ระบบถืออยู่ → ขายทั้งหมด/.test(x) && /\$98\.77/.test(x));
  t("each signal says its date: สัญญาณวันที่ 16 ธ.ค. (AMD)", /สัญญาณวันที่ 16 ธ\.ค\./.test(x));
  console.log("== the three lights ==");
  var lights = h.match(/<span class="m7-lights"[^>]*>[\s\S]*?<\/span>/g) || [];
  t("one set of three lights per signal (4)", lights.length === 4 && lights.every(function (l) { return (l.match(/class="m7-l /g) || []).length === 3; }), lights);
  function litOf(l) { var out = [], re = /m7-l(\d) m7-on/g, m; while ((m = re.exec(l))) out.push(m[1]); return out; }
  t("only that day's light is on: CRWD day 1 → light 1 · AVGO day 2 → light 2 · AMD day 3 → light 3",
    JSON.stringify(lights.map(litOf)) === JSON.stringify([["1"], ["2"], ["1"], ["3"]]), lights.map(litOf));
  t("…each set says it in words: role img · aria-label วันที่ N จาก 3", /role="img" aria-label="วันที่ 1 จาก 3"/.test(lights[0]) && /aria-label="วันที่ 2 จาก 3"/.test(lights[1]) && /aria-label="วันที่ 3 จาก 3"/.test(lights[3]), lights[0]);
  var css = read("model7c.css");
  // 2026-12-23 (the user): the kind's own colour, deep → light — ซื้อ / เติมกลับ green · ลด 50% orange · ขาย red
  function lc(sel, hex) { return new RegExp(sel.replace(/\./g, "\\.").replace(/ /g, "\\s+") + "\\s*[,{][^}]*" + hex).test(css); }
  t("lights by kind (CSS): ซื้อ #16a34a → #4ade80 → #bbf7d0 · ลด 50% #ea580c → #fb923c → #fed7aa · ขาย #dc2626 → #f87171 → #fecaca",
    lc(".m7-k-buy .m7-l1", "#16a34a") && lc(".m7-k-buy .m7-l2", "#4ade80") && lc(".m7-k-buy .m7-l3", "#bbf7d0") &&
    lc(".m7-k-reduce .m7-l1", "#ea580c") && lc(".m7-k-reduce .m7-l2", "#fb923c") && lc(".m7-k-reduce .m7-l3", "#fed7aa") &&
    lc(".m7-k-sell .m7-l1", "#dc2626") && lc(".m7-k-sell .m7-l2", "#f87171") && lc(".m7-k-sell .m7-l3", "#fecaca"), css.slice(css.indexOf("lights"), css.indexOf("lights") + 900));
  t("…the yellow day-3 light is gone (#facc15 not used for the lights)", !/\.m7-l3\s*\{[^}]*#facc15/.test(css));
  t("the legend shows each kind's three shades: ซื้อ / เติมกลับ · ลด 50% · ขาย · ดวงเข้ม = วันแรก",
    /m7-lg[\s\S]*ซื้อ \/ เติมกลับ/.test(h) && /m7-lo[\s\S]*ลด 50%/.test(h) && /m7-lr[\s\S]*ขาย/.test(h) && /ดวงเข้ม = วันแรก/.test(x), x.slice(0, 400));
  // final review: the explaining sentence sat in a nowrap .m7-key (~319px) → a 320px phone scrolled sideways
  var lh = (h.match(/<span class="([^"]+)">ไฟบอกวันของสัญญาณ/) || [])[1] || "";
  var lhCss = (css.match(new RegExp("\\." + (lh.split(" ")[0] || "none") + "\\s*\\{[^}]*\\}")) || [""])[0];
  t("…the legend's sentence may wrap (its own .m7-legend-h, a full line, not the nowrap .m7-key)",
    lh === "m7-legend-h" && /flex-basis:\s*100%/.test(lhCss) && !/nowrap/.test(lhCss), { cls: lh, css: lhCss });
  console.log("== ROC 63 ==");
  t("each card shows its ROC 63: CRWD ROC63 +12.3% · LLY ROC63 −3.2% (minus sign) · AMD (no ROC) shows none",
    /CRWD[\s\S]*?ROC63 \+12\.3%/.test(x) && /LLY[\s\S]*?ROC63 −3\.2%/.test(x) && !/AMD[^]*?ROC63/.test(x.slice(x.indexOf("AMD"), x.indexOf("AMD") + 120)), x);
  t("the server's order is kept (CRWD before AVGO in ซื้อ)", x.indexOf("CRWD") < x.indexOf("AVGO"));
  t("each group says how it is ordered: ซื้อ ROC63 มาก → น้อย · ลด 50% / ขาย ROC63 น้อย → มาก",
    /ซื้อ \(2\)[^]*?เรียงตาม ROC63 มาก → น้อย/.test(x) && /ลด 50% \(1\)[^]*?เรียงตาม ROC63 น้อย → มาก/.test(x) && /ขาย \(1\)[^]*?เรียงตาม ROC63 น้อย → มาก/.test(x), x);
  var jr = P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: "2026-12-18", count: 1, signals: [{ ticker: "ZZ", kind: "BUY", date: "2026-12-18", day: 1, close: 5, roc: "12" }] });
  t("a ROC that is not a number (text) shows no pill (never NaN)", !/m7-roc/.test(jr) && !/ROC63 [+−]/.test(text(jr)) && !/NaN/.test(jr), text(jr));
  console.log("== the rest of the list ==");
  t("stocks with no signal fold away: <details> อีก 3 ตัวไม่มีสัญญาณใหม่ · AAPL META MSFT", /<details[\s\S]*อีก 3 ตัวไม่มีสัญญาณใหม่[\s\S]*AAPL[\s\S]*META[\s\S]*MSFT[\s\S]*<\/details>/.test(h), h.slice(-1200));
  t("named: ดึงราคาไม่ได้: BADX · ราคาไม่อัปเดต: OLDX · ข้อมูลยังไม่ถึง 200 วัน: NEWX", /ดึงราคาไม่ได้: BADX/.test(x) && /ราคาไม่อัปเดต: OLDX/.test(x) && /ข้อมูลยังไม่ถึง 200 วัน: NEWX/.test(x), x);
  t("ถือว่าเล่นตามระบบมาตลอด · ไม่ใช่คำแนะนำการลงทุน", /เล่นตามระบบมาตลอด/.test(x) && /ไม่ใช่คำแนะนำการลงทุน/.test(x));
  t("never ฿ · no title / aria-label with ฿", !/฿/.test(h) && !/(title|aria-label)="[^"]*฿/.test(h));
  var e = P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: "2026-12-18", count: 5, signals: [], quiet: ["A", "B", "C", "D", "E"], stale: [], short: [], failed: [] });
  t("no signal today → วันนี้ไม่มีสัญญาณใหม่ · no empty group headings", /วันนี้ไม่มีสัญญาณใหม่/.test(text(e)) && !/ซื้อ \(/.test(text(e)) && !/ขาย \(/.test(text(e)), text(e));
  var pf = text(P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: "2026-12-18", count: 5, signals: [], quiet: ["A", "B", "C"], stale: [], short: [], failed: ["D", "E"] }));
  t("final review 2: no signal but some stocks failed → ไม่มีสัญญาณใหม่ในหุ้นที่ดึงราคาได้ (not a plain 'no signal today') · the failed ones named",
    /ไม่มีสัญญาณใหม่ในหุ้นที่ดึงราคาได้/.test(pf) && !/วันนี้ไม่มีสัญญาณใหม่/.test(pf) && /ดึงราคาไม่ได้: D, E/.test(pf), pf);
  var z = P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: null, count: 0, signals: [], quiet: [], stale: [], short: [], failed: [] });
  t("no stock list yet → ยังไม่มีรายชื่อหุ้น", /ยังไม่มีรายชื่อหุ้น/.test(text(z)), text(z));
  var junk = P.M.html({ ok: true, computedAt: "x", asOf: "bad", count: 1, signals: [{ ticker: "<b>X</b>", kind: "NOPE", date: "?", day: 9, close: null }], quiet: null });
  t("junk in → no crash, the tag escaped, an unknown kind dropped, no $ for a missing close", typeof junk === "string" && !/<b>X<\/b>/.test(junk) && !/\$NaN|\$null|\$0\.00/.test(junk), junk.slice(0, 400));
});
steps.push(function () {
  console.log("== the track record ==");
  var P = load(ok(DATA));
  var closed = P.M.html(DATA);
  t("a button under the signals opens it: data-m7=trk · aria-expanded false · ดูผลตอบแทนย้อนหลังของระบบ · the box hidden",
    /<button[^>]*data-m7="trk"[^>]*aria-expanded="false"[^>]*>[^<]*ดูผลตอบแทนย้อนหลังของระบบ/.test(closed) && /<section class="m7-trk"[^>]*hidden/.test(closed) &&
    closed.indexOf('data-m7="trk"') > closed.indexOf("AMD"), closed.slice(closed.indexOf("m7-trk") - 200, closed.indexOf("m7-trk") + 300));
  var open = P.M.html(DATA, { open: true, key: "1y" }), ox = text(open);
  t("open: the box shows (no hidden) · the button says ซ่อน · aria-expanded true", !/<section class="m7-trk"[^>]*hidden/.test(open) && /aria-expanded="true"/.test(open) && /ซ่อนผลตอบแทนย้อนหลัง/.test(ox));
  var chips = open.match(/<button[^>]*data-m7="p:[^"]+"[^>]*>[^<]*<\/button>/g) || [];
  t("five period buttons: 1 เดือน · 3 เดือน · 6 เดือน · 1 ปี · ตั้งแต่ 22 ธ.ค. · 1 ปี pressed",
    chips.length === 5 && /1 เดือน/.test(chips[0]) && /3 เดือน/.test(chips[1]) && /6 เดือน/.test(chips[2]) && /1 ปี/.test(chips[3]) && /ตั้งแต่ 22 ธ\.ค\./.test(chips[4]) &&
    /aria-pressed="true"/.test(chips[3]) && chips.filter(function (c) { return /aria-pressed="true"/.test(c); }).length === 1, chips);
  // 2026-12-24 (the user): "ให้มีส่วนของ dd ให้เห็นคู่กันด้วย ทำเป็นวงเล็บข้างๆ ตัวเลข %" · the index is QQQM ("QQQM ก็เหมือนกัน คือ ซื้อแล้วถือ")
  t("1 ปี: each % with its DD beside it — ทำตามระบบ +12.8% (DD −18.5%) · ถือเฉย ๆ (หุ้นชุดเดียวกัน) +20.4% (DD −30.5%) · QQQM ซื้อแล้วถือ +15.0% (DD −12.0%)",
    /ทำตามระบบ \+12\.8% \(DD −18\.5%\)/.test(ox) && /ถือเฉย ๆ \(หุ้นชุดเดียวกัน\) \+20\.4% \(DD −30\.5%\)/.test(ox) && /QQQM ซื้อแล้วถือ \+15\.0% \(DD −12\.0%\)/.test(ox), ox);
  t("…three lines in the chart (system · hold · QQQM) with a key for each · the chart's aria-label names QQQM", (open.match(/<polyline/g) || []).length === 3 && /ทำตามระบบ[\s\S]*ถือเฉย ๆ[\s\S]*QQQM/.test(ox) &&
    /aria-label="กราฟผลตอบแทน ทำตามระบบ เทียบถือเฉย ๆ และ QQQM"/.test(open) && !/\bQQQ\b/.test(ox));
  // 2026-12-23 (real page at 390px): "−21.0%" did not fit left of the chart and lost its minus sign → whole-number labels, a wider margin
  function yLabels(svg) { var out = [], re = /<text x="(\d+(?:\.\d+)?)" y="(\d+(?:\.\d+)?)"[^>]*text-anchor="end">([^<]*)<\/text>/g, m; while ((m = re.exec(svg))) out.push({ x: +m[1], y: +m[2], s: m[3] }); return out.filter(function (l) { return /%$/.test(l.s); }); }
  var yl = yLabels(P.M.html(DATA, { open: true, key: "3m" }));
  t("…the y-axis labels are whole percents (3 เดือน: 0% · +2% · −15%) and end ≥ 38px in so the minus sign fits",
    JSON.stringify(yl.map(function (l) { return l.s; })) === JSON.stringify(["0%", "+2%", "−15%"]) && yl.every(function (l) { return l.x >= 38; }), yl);
  // final review: the labels named the padded edge of the plot (−21%) where no line went below −15.8% — with no gridlines a visitor reads it as the low
  var y1 = P.M.html(DATA, { open: true, key: "1y" }), l1 = yLabels(y1);
  var ptsY = (y1.match(/points="[^"]+"/g) || []).join(" ").match(/,(\d+(?:\.\d+)?)/g).map(function (s) { return +s.slice(1); });
  t("…the top label names the highest point any line reached (1 ปี: +40%, the hold line's peak) and sits level with it",
    JSON.stringify(l1.map(function (l) { return l.s; })) === JSON.stringify(["0%", "+40%"]) && Math.abs(l1[1].y - 4 - Math.min.apply(null, ptsY)) < 0.2, { l1: l1, top: Math.min.apply(null, ptsY) });
  var flat = JSON.parse(JSON.stringify(DATA));
  flat.track.periods[0].curve = [["2026-11-18", 1, 1, 1], ["2026-12-01", 0.95, 0.9, 0.93], ["2026-12-18", 1.002, 0.94, 0.96]];
  var fl = yLabels(P.M.html(flat, { open: true, key: "1m" }));
  t("…a top that rounds to 0% (or sits on the 0% line) gets no label of its own — never two labels on top of each other",
    fl.length === 2 && fl[0].s === "0%" && fl[1].s === "−10%" && Math.abs(fl[1].y - fl[0].y) >= 14, fl);
  function apart(ls) { for (var i = 0; i < ls.length; i++) for (var j = i + 1; j < ls.length; j++) if (Math.abs(ls[i].y - ls[j].y) < 13) return false; return true; }
  var near = JSON.parse(JSON.stringify(DATA));
  near.track.periods[0].curve = [["2026-11-18", 1, 1, 1], ["2026-12-01", 1.0289, 1, 1], ["2026-12-18", 0.5, 0.6, 0.7]];
  var nl = yLabels(P.M.html(near, { open: true, key: "1m" }));
  t("…labels are judged where their text sits (baselines ≥ 13 apart) — a +3% top just over 0% is dropped, never drawn on top of it",
    apart(yl) && apart(fl) && apart(nl) && apart(l1) && nl.map(function (l) { return l.s; }).join(" ") === "0% −50%", nl);
  t("…the separate deepest-fall line is gone (each DD sits by its %) · one line says what DD is: ลดลงหนักสุดระหว่างทาง วัดจากจุดสูงสุดก่อนหน้า",
    !/ลดลงหนักสุดระหว่างทาง: ระบบ/.test(ox) && /DD = ลดลงหนักสุดระหว่างทาง วัดจากจุดสูงสุดก่อนหน้า/.test(ox), ox);
  var css7 = read("model7c.css");
  t("…the number and its DD sit in one row that may wrap (a narrow phone puts the DD under the %) · the DD smaller and quieter",
    /<div class="m7-num"><b class="m7-(?:pos|neg|flat)">[^<]+<\/b><span class="m7-dd">\(DD [^<]+\)<\/span><\/div>/.test(open) &&
    /\.m7-num\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap/.test(css7) && /\.m7-dd\s*\{[^}]*font-size:\s*1[2-4](?:\.\d+)?px/.test(css7), open.slice(open.indexOf("m7-big"), open.indexOf("m7-big") + 700));
  t("…ช่วง 18 ธ.ค. 2568 → 18 ธ.ค. 2569 · ซื้อขาย 204 ไม้ · ตอนนี้ระบบถือ 10 จาก 22 ตัว",
    /ช่วง 18 ธ\.ค\. 2568 → 18 ธ\.ค\. 2569/.test(ox) && /ซื้อขาย 204 ไม้/.test(ox) && /ตอนนี้ระบบถือ 10 จาก 22 ตัว/.test(ox), ox);
  t("…how it is counted (equal money · next close · 0.3% a trade) and the caveats (today's list · past ≠ future)",
    /แบ่งเงินเท่ากัน/.test(ox) && /ราคาปิดวันถัดไป/.test(ox) && /0\.3% ต่อไม้/.test(ox) && /ใช้รายชื่อหุ้นชุดปัจจุบัน/.test(ox) && /ผลในอดีตไม่รับประกันอนาคต/.test(ox), ox);
  var m3 = text(P.M.html(DATA, { open: true, key: "3m" }));
  t("3 เดือน: a loss shows with a minus sign: ทำตามระบบ −8.2% · ถือเฉย ๆ −8.0%", /ทำตามระบบ −8\.2%/.test(m3) && /ถือเฉย ๆ \(หุ้นชุดเดียวกัน\) −8\.0%/.test(m3), m3);
  var live = text(P.M.html(DATA, { open: true, key: "live" }));
  t("ตั้งแต่ 22 ธ.ค. with no close after it yet → เริ่มนับจากราคาปิด 22 ธ.ค. (no chart, no 0% shown as a result)",
    /เริ่มนับจากราคาปิด 22 ธ\.ค\./.test(live) && !/<polyline/.test(P.M.html(DATA, { open: true, key: "live" })), live);
  var noQ = JSON.parse(JSON.stringify(DATA));
  noQ.track.periods.forEach(function (p) { p.qqq = null; p.ddQqq = null; p.curve.forEach(function (c) { c[3] = null; }); });
  var nq = P.M.html(noQ, { open: true, key: "1y" });
  t("no QQQM closes → two lines · QQQM ซื้อแล้วถือ ไม่มีข้อมูล (never 0%) · no DD for it", (nq.match(/<polyline/g) || []).length === 2 && /QQQM ซื้อแล้วถือ ไม่มีข้อมูล/.test(text(nq)) &&
    !/QQQM ซื้อแล้วถือ \+?0\.0%/.test(text(nq)) && (nq.match(/m7-dd/g) || []).length === 2, text(nq));
  // a return with no DD beside it (ddQqq null) → the % alone — a missing DD is never drawn as "DD 0.0%"
  var noDd = JSON.parse(JSON.stringify(DATA)); noDd.track.periods.forEach(function (p) { p.ddQqq = null; });
  var nd = text(P.M.html(noDd, { open: true, key: "1y" }));
  t("the index's % with no DD in the answer → QQQM ซื้อแล้วถือ +15.0% and no bracket after it (never DD 0.0%)",
    /QQQM ซื้อแล้วถือ \+15\.0%/.test(nd) && !/QQQM ซื้อแล้วถือ \+15\.0% \(DD/.test(nd) && !/DD 0\.0%/.test(nd), nd.slice(nd.indexOf("QQQM ซื้อแล้วถือ"), nd.indexOf("QQQM ซื้อแล้วถือ") + 60));
  // an answer from before p7c-3 (cached for up to a day) has no track.bench and measured QQQ — say QQQ, never QQQM over it
  var oldA = JSON.parse(JSON.stringify(DATA)); delete oldA.track.bench; oldA.version = "p7c-2";
  var junkB = JSON.parse(JSON.stringify(DATA)); junkB.track.bench = "<b>x</b>";
  var ot = text(P.M.html(oldA, { open: true, key: "1y" })), jt = P.M.html(junkB, { open: true, key: "1y" });
  t("an older answer without track.bench → its line is labelled QQQ (what it measured) · junk in bench → QQQ too, escaped, never drawn as HTML",
    /QQQ ซื้อแล้วถือ \+15\.0%/.test(ot) && !/QQQM/.test(ot) && /QQQ ซื้อแล้วถือ/.test(text(jt)) && !/<b>x<\/b>/.test(jt), ot.slice(ot.indexOf("ทำตามระบบ"), ot.indexOf("ทำตามระบบ") + 300));
  var unknown = P.M.html(DATA, { open: true, key: "9y" });
  t("an unknown period falls back to 1 ปี", /aria-pressed="true"[^>]*>1 ปี/.test(unknown) || /data-m7="p:1y"[^>]*aria-pressed="true"/.test(unknown), unknown.slice(unknown.indexOf("m7-chips"), unknown.indexOf("m7-chips") + 600));
  var bad = [null, "x", { periods: "x" }, { periods: [{ key: "1y", sys: "a", curve: [] }] }];
  t("no / junk track → no button, no crash", bad.every(function (tr) {
    var d = JSON.parse(JSON.stringify(DATA)); d.track = tr; var hh = P.M.html(d, { open: true, key: "1y" });
    return typeof hh === "string" && !/data-m7="trk"/.test(hh) && !/NaN/.test(hh);
  }));
  t("never ฿ in the track record", !/฿/.test(open));
});
steps.push(function () {
  // p7c-4 / m7-4 (2026-12-24 · the user: "ขอผลตอบแทนย้อนหลัง 2,3,4,5.10 ปี ด้วยสิ") — real numbers at 23 Dec close
  console.log("== m7-4: 2 · 3 · 4 · 5 · 10 years ==");
  var P = load(ok(DATA));
  var D4 = JSON.parse(JSON.stringify(DATA));
  function lp(key, from, n, bench, sys, hold, q, dd) {
    var p = period(key, from, "2026-12-18", sys, hold, q, dd, 300, [[from, 1, 1, 1], ["2021-11-19", 3, 21.5, 3.2], ["2026-12-18", 1 + sys, 1 + hold, 1 + q]]);
    p.n = n; p.bench = bench; return p;
  }
  var longs = [lp("2y", "2024-12-18", 22, "QQQM", 0.359, 0.678, 0.295, [-0.177, -0.318, -0.228]), lp("3y", "2023-12-18", 22, "QQQM", 0.97, 1.891, 0.66, [-0.18, -0.343, -0.228]),
    lp("4y", "2022-12-18", 22, "QQQM", 1.762, 5.553, 1.535, [-0.176, -0.352, -0.228]), lp("5y", "2021-12-18", 22, "QQQM", 1.393, 2.26, 0.708, [-0.176, -0.464, -0.355]),
    lp("10y", "2016-12-18", 15, "QQQ", 4.964, 18.926, 4.634, [-0.243, -0.58, -0.356])];
  D4.track.periods = D4.track.periods.slice(0, 4).concat(longs, D4.track.periods.slice(4));
  D4.track.periods.slice(0, 4).concat(D4.track.periods.slice(9)).forEach(function (p) { p.bench = "QQQM"; });
  var o10 = P.M.html(D4, { open: true, key: "10y" }), x10 = text(o10);
  var chips = o10.match(/<button[^>]*data-m7="p:[^"]+"[^>]*>[^<]*<\/button>/g) || [];
  t("ten period buttons in order: 1 เดือน · 3 เดือน · 6 เดือน · 1 ปี · 2 ปี · 3 ปี · 4 ปี · 5 ปี · 10 ปี · ตั้งแต่ 22 ธ.ค. · 10 ปี pressed",
    JSON.stringify(chips.map(function (c) { return text(c).trim(); })) === JSON.stringify(["1 เดือน", "3 เดือน", "6 เดือน", "1 ปี", "2 ปี", "3 ปี", "4 ปี", "5 ปี", "10 ปี", "ตั้งแต่ 22 ธ.ค."]) &&
    /data-m7="p:10y"[^>]*aria-pressed="true"/.test(o10), chips.map(function (c) { return text(c).trim(); }));
  t("10 ปี: big returns get thousands separators — ทำตามระบบ +496.4% (DD −24.3%) · ถือเฉย ๆ +1,892.6% (DD −58.0%) · QQQ ซื้อแล้วถือ +463.4% (DD −35.6%)",
    /ทำตามระบบ \+496\.4% \(DD −24\.3%\)/.test(x10) && /ถือเฉย ๆ \(หุ้นชุดเดียวกัน\) \+1,892\.6% \(DD −58\.0%\)/.test(x10) && /QQQ ซื้อแล้วถือ \+463\.4% \(DD −35\.6%\)/.test(x10), x10);
  t("…the window's own index (period.bench QQQ) names the line, the chart and its key — never QQQM over it",
    !/QQQM ซื้อแล้วถือ/.test(x10) && /aria-label="กราฟผลตอบแทน ทำตามระบบ เทียบถือเฉย ๆ และ QQQ"/.test(o10) && /<i class="m7-key-q"><\/i>QQQ</.test(o10), x10);
  t("…and says why: QQQM ยังไม่มีราคาตอนต้นช่วงนี้ จึงใช้ QQQ ซึ่งตามดัชนี Nasdaq-100 ตัวเดียวกัน",
    /QQQM ยังไม่มีราคาตอนต้นช่วงนี้ จึงใช้ QQQ ซึ่งตามดัชนี Nasdaq-100 ตัวเดียวกัน/.test(x10), x10);
  t("…a long window warns plainly: ยิ่งย้อนนาน … ดูดีเกินจริง · นับเฉพาะ 15 จาก 22 ตัวที่เข้าตลาดแล้วตอนต้นช่วง (n 15 < of 22)",
    /class="m7-note m7-note-warn m7-long"/.test(o10) && /ยิ่งย้อนนาน[^<]*ดูดีเกินจริง/.test(x10) && /นับเฉพาะ 15 จาก 22 ตัวที่เข้าตลาดแล้วตอนต้นช่วง/.test(x10), x10);
  var x5 = text(P.M.html(D4, { open: true, key: "5y" }));
  t("5 ปี: QQQM ซื้อแล้วถือ +70.8% · no why-QQQ line · the long warning without นับเฉพาะ (all 22 counted)",
    /QQQM ซื้อแล้วถือ \+70\.8%/.test(x5) && !/จึงใช้ QQQ/.test(x5) && /ยิ่งย้อนนาน/.test(x5) && !/นับเฉพาะ/.test(x5), x5);
  var x2 = text(P.M.html(D4, { open: true, key: "2y" })), x1 = text(P.M.html(D4, { open: true, key: "1y" }));
  t("2 ปี carries the long warning · 1 ปี does not (and still never says QQQ)", /ยิ่งย้อนนาน/.test(x2) && !/ยิ่งย้อนนาน/.test(x1) && !/\bQQQ\b/.test(x1), { x2: x2.slice(0, 200), x1: x1.slice(0, 200) });
  function yLabels(svg) { var out = [], re = /<text x="(\d+(?:\.\d+)?)" y="(\d+(?:\.\d+)?)"[^>]*text-anchor="end">([^<]*)<\/text>/g, m; while ((m = re.exec(svg))) out.push({ x: +m[1], y: +m[2], s: m[3] }); return out.filter(function (l) { return /%$/.test(l.s); }); }
  var yl = yLabels(o10), firstX = +((o10.match(/points="(\d+(?:\.\d+)?),/) || [])[1]);
  t("…the chart's top label +2,050% (the hold line's peak) has a comma and room: it ends ≥ its own width in, the lines start right of it",
    yl.some(function (l) { return l.s === "+2,050%"; }) && yl.every(function (l) { return l.x >= l.s.length * 6.2 && firstX > l.x; }), { yl: yl, firstX: firstX });
  var jb = JSON.parse(JSON.stringify(D4)); jb.track.periods[8].bench = "<b>x</b>";
  var jbh = P.M.html(jb, { open: true, key: "10y" });
  t("junk in period.bench → the answer's track.bench (QQQM), escaped, no why-line", /QQQM ซื้อแล้วถือ/.test(text(jbh)) && !/<b>x<\/b>/.test(jbh) && !/จึงใช้/.test(text(jbh)), text(jbh).slice(0, 300));
  t("never ฿ · no NaN in any window", ["2y", "3y", "4y", "5y", "10y"].every(function (k) { var hh = P.M.html(D4, { open: true, key: k }); return !/฿|NaN/.test(hh); }));
});
steps.push(function () {
  console.log("== the track record: clicks ==");
  calls.length = 0;
  var P = load(ok(DATA));
  function el(v) { return { className: "", getAttribute: function (k) { return k === "data-m7" ? v : null; } }; }
  return P.M.boot().then(function () {
    t("after boot the box is closed", /<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML));
    P.root.listeners.click({ target: el("trk") });
    t("click the button → the box opens on 1 ปี", !/<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML) && /data-m7="p:1y"[^>]*aria-pressed="true"/.test(P.root.innerHTML));
    P.root.listeners.click({ target: el("p:3m") });
    t("click 3 เดือน → its numbers (ทำตามระบบ −8.2%) · 3 เดือน pressed", /ทำตามระบบ −8\.2%/.test(text(P.root.innerHTML)) && /data-m7="p:3m"[^>]*aria-pressed="true"/.test(P.root.innerHTML));
    P.root.listeners.click({ target: el("p:bogus") });
    t("a period the answer does not have changes nothing", /data-m7="p:3m"[^>]*aria-pressed="true"/.test(P.root.innerHTML));
    return P.M.boot();
  }).then(function () {
    t("a fresh read (boot again) keeps the box open on 3 เดือน", !/<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML) && /data-m7="p:3m"[^>]*aria-pressed="true"/.test(P.root.innerHTML));
    P.root.listeners.click({ target: el("trk") });
    t("click the button again → closed", /<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML));
  });
});
steps.push(function () {
  console.log("== boot ==");
  calls.length = 0;
  var P = load(ok(DATA));
  return P.M.boot().then(function () {
    t("boot asks GET /api/ohlc?mode=7c once, with no password header", calls.length === 1 && calls[0].url === "/api/ohlc?mode=7c" && !(calls[0].opts && calls[0].opts.headers && /password|authorization/i.test(JSON.stringify(calls[0].opts.headers))), calls);
    t("…and draws the signals into #m7Root", /CRWD/.test(P.root.innerHTML) && /m7-lights/.test(P.root.innerHTML));
  });
});
steps.push(function () {
  calls.length = 0;
  var P = load({ ok: false, status: 502, json: function () { return Promise.resolve({ ok: false, error: "settings-unreadable" }); } });
  return P.M.boot().then(function () {
    var x = text(P.root.innerHTML);
    t("the server answers an error → โหลดสัญญาณไม่ได้ · a retry button", /โหลดสัญญาณไม่ได้/.test(x) && /class="[^"]*m7-retry/.test(P.root.innerHTML), x);
    var P2 = load(function () { return Promise.reject(new Error("offline")); });
    return P2.M.boot().then(function () {
      t("offline → โหลดสัญญาณไม่ได้ (no crash)", /โหลดสัญญาณไม่ได้/.test(text(P2.root.innerHTML)), P2.root.innerHTML);
    });
  });
});

steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
