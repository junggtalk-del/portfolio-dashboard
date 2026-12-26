// The public Model 7C signals page — the phone page (public/model7c.html · model7c.js · model7c.css)
//   node scripts/model7c-page-test.js
// Spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
// What must stay true:
//   · no password: the page loads no auth / Privacy Lock / app menu script and asks /api/ohlc?mode=7c with no header
//   · signals grouped ซื้อ (with เติมกลับ) · ลด 50% · ขาย · a ลด 50% / ขาย says the system holds the stock
//   · three lights per signal, only that day's lit, aria-label วันที่ N จาก 3 — 2026-12-23 (the user): coloured by the
//     kind, deep on day 1 → lightest on day 3 (ซื้อ / เติมกลับ green · ลด 50% orange · ขาย red)
//   · each card shows ROC 63 · the server's order (by ROC) is kept · each group says how it is ordered
//   · a button opens the track record — since 22 Dec only (m7-5: the back-tested windows are gone) · ทำตามระบบ / ถือเฉย ๆ / QQQM ซื้อแล้วถือ · three
//     lines · each % with its DD (deepest fall) in brackets beside it — 2026-12-24 (the user) · the index named by the answer
//     (track.bench; an older answer without it measured QQQ) · trades · the caveats · the open box and the period survive a redraw
//   · a day with no signal says so · stocks with no signal fold away · failed / stale / short are named · never ฿
//   · 2026-12-26 (m7-6 · the Dip rule): ซื้อ Dip in ซื้อ · ขาย Dip in ขาย (dashed chips, the group's lights) · a ขาย that keeps the
//     dip (keep: true) never says ขายทั้งหมด · the rules explain both · never the dip's size, never a grade per stock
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
t("2026-12-26: both carry the new tag 20261226-m7-7 (m7-6 the Dip rule · m7-7 the track record hidden)",
  /model7c\.js\?v=20261226-m7-7"/.test(HTML) && /model7c\.css\?v=20261226-m7-7"/.test(HTML), HTML);
t("no password, lock or menu: no api-auth.js · privacy.js · app-navigation.js · portfolio-core.js", !/api-auth\.js|privacy\.js|app-navigation\.js|portfolio-core\.js/.test(HTML), HTML);
var VJ = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8"));
var rw = VJ.rewrites.map(function (r) { return r.source; });
t("vercel.json rewrites /model7c → /model7c.html before the catch-all", rw.indexOf("/model7c") >= 0 && rw.indexOf("/model7c") < rw.indexOf("/((?!api/.*).*)") &&
  VJ.rewrites[rw.indexOf("/model7c")].destination === "/model7c.html");
var ALL = HTML + read("model7c.js") + (exists("model7c.css") ? read("model7c.css") : "");
t("never the banned copy (EMA12/26 · SMA200 · กฎ 1/2/3)", !/EMA12\/26 · SMA200/.test(ALL) && !/กฎ [123]/.test(ALL));

// ---- the module in a vm
var calls = [];
// opts.track: the track record switched back on (m7-7 hides it, the code kept) — the old track checks run the kept code
function load(answer, opts) {
  var root = { innerHTML: "", listeners: {}, addEventListener: function (k, fn) { this.listeners[k] = fn; } };
  var doc = { visibilityState: "visible", listeners: {}, getElementById: function (id) { return id === "m7Root" ? root : null; },
    addEventListener: function (k, fn) { this.listeners[k] = fn; } };
  var cx = { console: console, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean,
    isFinite: isFinite, RegExp: RegExp, Error: Error, Date: Date, setTimeout: setTimeout, document: doc,
    fetch: function (url, opts) { calls.push({ url: url, opts: opts || null }); return typeof answer === "function" ? answer(url) : Promise.resolve(answer); } };
  cx.window = cx;
  vm.createContext(cx);
  var src = read("model7c.js");
  if (opts && opts.track) src = src.replace("var SHOW_TRACK = false;", "var SHOW_TRACK = true;");
  vm.runInContext(src, cx, { filename: "model7c.js" });
  return { M: cx.Model7c, root: root, doc: doc };
}
function ok(body) { return { ok: true, status: 200, json: function () { return Promise.resolve(body); } }; }
function period(key, from, to, sys, hold, qqq, dd, trades, curve) {
  return { key: key, from: from, to: to, n: 22, sys: sys, hold: hold, qqq: qqq, ddSys: dd[0], ddHold: dd[1], ddQqq: dd[2], trades: trades, curve: curve };
}
// m7-5 (2026-12-24 · the user: "เอาผลตอบแทนย้อนหลังออกไปดีกว่า เอาแค่ ตั้งแต่ 22/12"): the record is since 22 Dec only
var LIVEP = period("live", "2026-12-22", "2027-01-15", 0.128, 0.204, 0.15, [-0.185, -0.305, -0.12], 19,
  [["2026-12-22", 1, 1, 1], ["2027-01-05", 1.3, 1.4, 1.1], ["2027-01-15", 1.128, 1.204, 1.15]]);
var TRACK = { bench: "QQQM", fee: 0.003, live: "2026-12-22", held: 10, of: 22, periods: [LIVEP] };
// the answer the CDN may still hold for up to a day (p7c-4): back-tested windows before the live one
function oldWindows() {
  var t4 = JSON.parse(JSON.stringify(TRACK));
  t4.periods = [period("1m", "2026-11-18", "2026-12-18", 0.044, 0.198, 0.051, [-0.013, -0.065, -0.02], 19, [["2026-11-18", 1, 1, 1], ["2026-12-18", 1.044, 1.198, 1.051]]),
    period("1y", "2025-12-18", "2026-12-18", 0.5, 0.6, 0.7, [-0.1, -0.2, -0.3], 204, [["2025-12-18", 1, 1, 1], ["2026-12-18", 1.5, 1.6, 1.7]]),
    period("10y", "2016-12-18", "2026-12-18", 4.964, 18.926, 4.634, [-0.243, -0.58, -0.356], 1291, [["2016-12-18", 1, 1, 1], ["2026-12-18", 5.964, 19.926, 5.634]])].concat(t4.periods);
  t4.periods[2].bench = "QQQ"; t4.periods[2].n = 15;
  return t4;
}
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
  console.log("== the track record: since 22 Dec only (m7-5 · hidden since m7-7: run with the switch on) ==");
  var P = load(ok(DATA), { track: true });
  var closed = P.M.html(DATA);
  t("a button under the signals opens it: data-m7=trk · aria-expanded false · ดูผลตอบแทนของระบบ ตั้งแต่ 22 ธ.ค. · the box hidden",
    /<button[^>]*data-m7="trk"[^>]*aria-expanded="false"[^>]*>[^<]*ดูผลตอบแทนของระบบ ตั้งแต่ 22 ธ\.ค\./.test(closed) && /<section class="m7-trk"[^>]*hidden/.test(closed) &&
    closed.indexOf('data-m7="trk"') > closed.indexOf("AMD"), closed.slice(closed.indexOf("m7-trk") - 200, closed.indexOf("m7-trk") + 300));
  var open = P.M.html(DATA, { open: true }), ox = text(open);
  t("open: the box shows (no hidden) · the button says ซ่อนผลตอบแทน · aria-expanded true · the heading says ตั้งแต่ 22 ธ.ค.",
    !/<section class="m7-trk"[^>]*hidden/.test(open) && /aria-expanded="true"/.test(open) && /ซ่อนผลตอบแทน/.test(ox) && /ผลตอบแทนถ้าเข้า-ออกตามระบบ ตั้งแต่ 22 ธ\.ค\./.test(ox), ox);
  // real page at 390px: the heading broke between "22" and "ธ.ค." — "ตั้งแต่ 22 ธ.ค." stays on one line (a nowrap span)
  var css5 = read("model7c.css");
  t("…the heading keeps ตั้งแต่ 22 ธ.ค. on one line (inside .m7-nw, white-space: nowrap)",
    /<h2 class="m7-trk-h">[^<]*<span class="m7-nw">ตั้งแต่ 22 ธ\.ค\.<\/span><\/h2>/.test(open) && /\.m7-nw\s*\{[^}]*white-space:\s*nowrap/.test(css5), open.slice(open.indexOf("m7-trk-h") - 10, open.indexOf("m7-trk-h") + 160));
  t("no period buttons and no back-tested window anywhere (the user: เอาผลตอบแทนย้อนหลังออก) — never the word ย้อนหลัง",
    !/data-m7="p:/.test(open) && !/m7-chips/.test(open) && !/ย้อนหลัง/.test(text(closed)) && !/ย้อนหลัง/.test(ox) && !/\b1 ปี\b|10 ปี|1 เดือน/.test(ox), ox);
  t("each % with its DD beside it — ทำตามระบบ +12.8% (DD −18.5%) · ถือเฉย ๆ (หุ้นชุดเดียวกัน) +20.4% (DD −30.5%) · QQQM ซื้อแล้วถือ +15.0% (DD −12.0%)",
    /ทำตามระบบ \+12\.8% \(DD −18\.5%\)/.test(ox) && /ถือเฉย ๆ \(หุ้นชุดเดียวกัน\) \+20\.4% \(DD −30\.5%\)/.test(ox) && /QQQM ซื้อแล้วถือ \+15\.0% \(DD −12\.0%\)/.test(ox), ox);
  t("…three lines in the chart (system · hold · QQQM) with a key for each · the chart's aria-label names QQQM", (open.match(/<polyline/g) || []).length === 3 && /ทำตามระบบ[\s\S]*ถือเฉย ๆ[\s\S]*QQQM/.test(ox) &&
    /aria-label="กราฟผลตอบแทน ทำตามระบบ เทียบถือเฉย ๆ และ QQQM"/.test(open) && !/\bQQQ\b/.test(ox));
  function yLabels(svg) { var out = [], re = /<text x="(\d+(?:\.\d+)?)" y="(\d+(?:\.\d+)?)"[^>]*text-anchor="end">([^<]*)<\/text>/g, m; while ((m = re.exec(svg))) out.push({ x: +m[1], y: +m[2], s: m[3] }); return out.filter(function (l) { return /%$/.test(l.s); }); }
  function withLive(f) { var d = JSON.parse(JSON.stringify(DATA)); f(d.track.periods[0]); return d; }
  // a losing stretch (the old 3 เดือน numbers) — 2026-12-23 (real page at 390px): "−21.0%" lost its minus sign → whole-number labels, a wider margin
  var LOSS = withLive(function (p) { p.sys = -0.082; p.hold = -0.08; p.qqq = 0.02; p.ddSys = -0.137; p.ddHold = -0.246; p.ddQqq = -0.09;
    p.curve = [["2026-12-22", 1, 1, 1], ["2027-01-05", 0.9, 0.85, 0.95], ["2027-01-15", 0.918, 0.92, 1.02]]; });
  var yl = yLabels(P.M.html(LOSS, { open: true }));
  t("…the y-axis labels are whole percents (0% · +2% · −15%) and end ≥ 38px in so the minus sign fits",
    JSON.stringify(yl.map(function (l) { return l.s; })) === JSON.stringify(["0%", "+2%", "−15%"]) && yl.every(function (l) { return l.x >= 38; }), yl);
  var lx = text(P.M.html(LOSS, { open: true }));
  t("…a loss shows with a minus sign: ทำตามระบบ −8.2% · ถือเฉย ๆ −8.0%", /ทำตามระบบ −8\.2%/.test(lx) && /ถือเฉย ๆ \(หุ้นชุดเดียวกัน\) −8\.0%/.test(lx), lx);
  var l1 = yLabels(open);
  var ptsY = (open.match(/points="[^"]+"/g) || []).join(" ").match(/,(\d+(?:\.\d+)?)/g).map(function (s) { return +s.slice(1); });
  t("…the top label names the highest point any line reached (+40%, the hold line's peak) and sits level with it",
    JSON.stringify(l1.map(function (l) { return l.s; })) === JSON.stringify(["0%", "+40%"]) && Math.abs(l1[1].y - 4 - Math.min.apply(null, ptsY)) < 0.2, { l1: l1, top: Math.min.apply(null, ptsY) });
  var fl = yLabels(P.M.html(withLive(function (p) { p.curve = [["2026-12-22", 1, 1, 1], ["2027-01-05", 0.95, 0.9, 0.93], ["2027-01-15", 1.002, 0.94, 0.96]]; }), { open: true }));
  t("…a top that rounds to 0% (or sits on the 0% line) gets no label of its own — never two labels on top of each other",
    fl.length === 2 && fl[0].s === "0%" && fl[1].s === "−10%" && Math.abs(fl[1].y - fl[0].y) >= 14, fl);
  function apart(ls) { for (var i = 0; i < ls.length; i++) for (var j = i + 1; j < ls.length; j++) if (Math.abs(ls[i].y - ls[j].y) < 13) return false; return true; }
  var nl = yLabels(P.M.html(withLive(function (p) { p.curve = [["2026-12-22", 1, 1, 1], ["2027-01-05", 1.0289, 1, 1], ["2027-01-15", 0.5, 0.6, 0.7]]; }), { open: true }));
  t("…labels are judged where their text sits (baselines ≥ 13 apart) — a +3% top just over 0% is dropped, never drawn on top of it",
    apart(yl) && apart(fl) && apart(nl) && apart(l1) && nl.map(function (l) { return l.s; }).join(" ") === "0% −50%", nl);
  var big = P.M.html(withLive(function (p) { p.hold = 18.926; p.curve = [["2026-12-22", 1, 1, 1], ["2027-01-05", 1.3, 21.5, 1.1], ["2027-01-15", 1.128, 19.926, 1.15]]; }), { open: true });
  var bl = yLabels(big), firstX = +((big.match(/points="(\d+(?:\.\d+)?),/) || [])[1]);
  t("…a big number keeps its thousands separator (+1,892.6%) and the chart's +2,050% label fits left of the lines",
    /ถือเฉย ๆ \(หุ้นชุดเดียวกัน\) \+1,892\.6%/.test(text(big)) && bl.some(function (l) { return l.s === "+2,050%"; }) && bl.every(function (l) { return l.x >= l.s.length * 6.2 && firstX > l.x; }), { bl: bl, firstX: firstX });
  t("…one line says what DD is: ลดลงหนักสุดระหว่างทาง วัดจากจุดสูงสุดก่อนหน้า", /DD = ลดลงหนักสุดระหว่างทาง วัดจากจุดสูงสุดก่อนหน้า/.test(ox), ox);
  var css7 = read("model7c.css");
  t("…the number and its DD sit in one row that may wrap (a narrow phone puts the DD under the %) · the DD smaller and quieter",
    /<div class="m7-num"><b class="m7-(?:pos|neg|flat)">[^<]+<\/b><span class="m7-dd">\(DD [^<]+\)<\/span><\/div>/.test(open) &&
    /\.m7-num\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap/.test(css7) && /\.m7-dd\s*\{[^}]*font-size:\s*1[2-4](?:\.\d+)?px/.test(css7), open.slice(open.indexOf("m7-big"), open.indexOf("m7-big") + 700));
  t("…ช่วง 22 ธ.ค. 2569 → 15 ม.ค. 2570 · ซื้อขาย 19 ไม้ · ตอนนี้ระบบถือ 10 จาก 22 ตัว",
    /ช่วง 22 ธ\.ค\. 2569 → 15 ม\.ค\. 2570/.test(ox) && /ซื้อขาย 19 ไม้/.test(ox) && /ตอนนี้ระบบถือ 10 จาก 22 ตัว/.test(ox), ox);
  t("…how it is counted (equal money · next close · 0.3% a trade) and the caveats: a stock added or removed later moves the numbers back to 22 Dec · past ≠ future",
    /แบ่งเงินเท่ากัน/.test(ox) && /ราคาปิดวันถัดไป/.test(ox) && /0\.3% ต่อไม้/.test(ox) && /หุ้นที่เพิ่มหรือเอาออกทีหลังจะเปลี่ยนตัวเลขย้อนไปถึง 22 ธ\.ค\. ด้วย/.test(ox) &&
    /ผลในอดีตไม่รับประกันอนาคต/.test(ox) && !/ผลย้อนหลังจึงมักดูดีกว่า/.test(ox), ox);
  var one = withLive(function (p) { p.to = "2026-12-22"; p.sys = 0; p.hold = 0; p.qqq = 0; p.ddSys = 0; p.ddHold = 0; p.ddQqq = 0; p.trades = 0; p.curve = [["2026-12-22", 1, 1, 1]]; });
  var oh = P.M.html(one, { open: true });
  t("no close after 22 Dec yet → เริ่มนับจากราคาปิด 22 ธ.ค. (no chart, no 0% shown as a result)", /เริ่มนับจากราคาปิด 22 ธ\.ค\./.test(text(oh)) && !/<polyline/.test(oh), text(oh));
  var noQ = withLive(function (p) { p.qqq = null; p.ddQqq = null; p.curve.forEach(function (c) { c[3] = null; }); });
  var nq = P.M.html(noQ, { open: true });
  t("no QQQM closes → two lines · QQQM ซื้อแล้วถือ ไม่มีข้อมูล (never 0%) · no DD for it", (nq.match(/<polyline/g) || []).length === 2 && /QQQM ซื้อแล้วถือ ไม่มีข้อมูล/.test(text(nq)) &&
    !/QQQM ซื้อแล้วถือ \+?0\.0%/.test(text(nq)) && (nq.match(/m7-dd/g) || []).length === 2, text(nq));
  var nd = text(P.M.html(withLive(function (p) { p.ddQqq = null; }), { open: true }));
  t("the index's % with no DD in the answer → QQQM ซื้อแล้วถือ +15.0% and no bracket after it (never DD 0.0%)",
    /QQQM ซื้อแล้วถือ \+15\.0%/.test(nd) && !/QQQM ซื้อแล้วถือ \+15\.0% \(DD/.test(nd) && !/DD 0\.0%/.test(nd), nd);
  // an answer from before p7c-3 has no track.bench and measured QQQ — say QQQ, never QQQM over it
  var oldA = JSON.parse(JSON.stringify(DATA)); delete oldA.track.bench; oldA.version = "p7c-2";
  var junkB = JSON.parse(JSON.stringify(DATA)); junkB.track.bench = "<b>x</b>";
  var ot = text(P.M.html(oldA, { open: true })), jt = P.M.html(junkB, { open: true });
  t("an older answer without track.bench → its line is labelled QQQ (what it measured) · junk in bench → QQQ too, escaped, never drawn as HTML",
    /QQQ ซื้อแล้วถือ \+15\.0%/.test(ot) && !/QQQM/.test(ot) && /QQQ ซื้อแล้วถือ/.test(text(jt)) && !/<b>x<\/b>/.test(jt), ot);
  // the CDN may hold a p7c-4 answer for up to a day: only its live window is drawn
  var d4 = JSON.parse(JSON.stringify(DATA)); d4.track = oldWindows(); d4.version = "p7c-4";
  var o4 = P.M.html(d4, { open: true }), x4 = text(o4), c4 = P.M.html(d4);
  t("an older answer with back-tested windows (1 เดือน · 1 ปี · 10 ปี before live) → only since 22 Dec is drawn: its numbers, no buttons, no 10 ปี, no QQQ",
    /ทำตามระบบ \+12\.8%/.test(x4) && !/data-m7="p:/.test(o4) && !/10 ปี|1 ปี|1 เดือน|\+496\.4%|\+50\.0%/.test(x4.split("กติกา Model 7C")[0]) && !/\bQQQ\b/.test(x4) &&
    /ดูผลตอบแทนของระบบ ตั้งแต่ 22 ธ\.ค\./.test(text(c4)), x4);
  var onlyOld = JSON.parse(JSON.stringify(d4)); onlyOld.track.periods = onlyOld.track.periods.slice(0, 3);
  t("…an answer with no live window at all → no button (nothing to show), no crash", !/data-m7="trk"/.test(P.M.html(onlyOld, { open: true })));
  var bad = [null, "x", { periods: "x" }, { periods: [{ key: "live", sys: "a", curve: [] }] }];
  t("no / junk track → no button, no crash", bad.every(function (tr) {
    var d = JSON.parse(JSON.stringify(DATA)); d.track = tr; var hh = P.M.html(d, { open: true });
    return typeof hh === "string" && !/data-m7="trk"/.test(hh) && !/NaN/.test(hh);
  }));
  t("never ฿ in the track record", !/฿/.test(open));
});
steps.push(function () {
  console.log("== the track record: clicks (the switch on) ==");
  calls.length = 0;
  var P = load(ok(DATA), { track: true });
  function el(v) { return { className: "", getAttribute: function (k) { return k === "data-m7" ? v : null; } }; }
  return P.M.boot().then(function () {
    t("after boot the box is closed", /<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML));
    P.root.listeners.click({ target: el("trk") });
    t("click the button → the box opens on since 22 Dec (ทำตามระบบ +12.8%)", !/<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML) && /ทำตามระบบ \+12\.8%/.test(text(P.root.innerHTML)));
    P.root.listeners.click({ target: el("p:1y") });
    t("an old period click (p:1y) changes nothing", /ทำตามระบบ \+12\.8%/.test(text(P.root.innerHTML)) && !/<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML));
    return P.M.boot();
  }).then(function () {
    t("a fresh read (boot again) keeps the box open", !/<section class="m7-trk"[^>]*hidden/.test(P.root.innerHTML));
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

steps.push(function () {
  console.log("== Dip (m7-6 · 2026-12-26) ==");
  var P = load(ok(DATA));
  t("VERSION m7-7", P.M.VERSION === "m7-7", P.M.VERSION);
  var D = JSON.parse(JSON.stringify(DATA));
  D.signals = [{ ticker: "CRWD", kind: "BUY", date: "2026-12-18", day: 1, close: 412.3, roc: 12.3 }, { ticker: "DDOG", kind: "DIP", date: "2026-12-18", day: 1, close: 101.5, roc: -38.2 },
    { ticker: "META", kind: "DIPSELL", date: "2026-12-17", day: 2, close: 512, roc: -9.1 }, { ticker: "AMD", kind: "SELL", date: "2026-12-16", day: 3, close: 98.77, roc: -12, keep: true }];
  var h = P.M.html(D), x = text(h);
  t("ซื้อ Dip is a ซื้อ: ซื้อ (2) · chip ซื้อ Dip then DDOG · ลงจากราคาปิดสูงสุด 1 ปี 35% ขึ้นไป → ซื้อไม้ Dip · $101.50 · ROC63 −38.2%",
    /ซื้อ \(2\)/.test(x) && /ซื้อ Dip DDOG/.test(x) && /DDOG[\s\S]*?ลงจากราคาปิดสูงสุด 1 ปี 35% ขึ้นไป → ซื้อไม้ Dip/.test(x) && /\$101\.50/.test(x) && /ROC63 −38\.2%/.test(x) &&
    x.indexOf("ซื้อ (2)") < x.indexOf("DDOG") && x.indexOf("DDOG") < x.indexOf("ขาย (2)"), x);
  t("ขาย Dip is a ขาย: ขาย (2) · chip ขาย Dip then META · ไม้ Dip เคยปิดเหนือ SMA 200 แล้วกลับลงมา → ขายไม้ Dip ทั้งหมด",
    /ขาย \(2\)/.test(x) && /ขาย Dip META/.test(x) && /META[\s\S]*?ไม้ Dip เคยปิดเหนือ SMA 200 แล้วกลับลงมา → ขายไม้ Dip ทั้งหมด/.test(x) && x.indexOf("ขาย (2)") < x.indexOf("META"), x);
  var amd = x.slice(x.indexOf("AMD"), x.indexOf("AMD") + 160);
  t("a ขาย that keeps the dip: ระบบถือส่วนหลัก → ขายส่วนนั้น · ไม้ Dip ถือต่อ — never ขายทั้งหมด", /ระบบถือส่วนหลัก → ขายส่วนนั้น · ไม้ Dip ถือต่อ/.test(amd) && !/ขายทั้งหมด/.test(amd), amd);
  var junkKeep = text(P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: "2026-12-18", count: 1, signals: [{ ticker: "AMD", kind: "SELL", date: "2026-12-18", day: 1, close: 9, roc: -1, keep: "true" }] }));
  junkKeep = junkKeep.split("กติกา Model 7C")[0];
  t("…keep that is not true (a string) → the plain ขาย (ขายทั้งหมด)", /ระบบถืออยู่ → ขายทั้งหมด/.test(junkKeep) && !/ไม้ Dip ถือต่อ/.test(junkKeep), junkKeep);
  // final review (M3): a เติมกลับ on a stock the system held only as a dip — never "เคยลดไว้ครึ่งหนึ่ง"
  function topOf(fromDip) {
    var s = { ticker: "ASML", kind: "TOPUP", date: "2026-12-18", day: 1, close: 1200, roc: 4.2 };
    if (fromDip !== undefined) s.fromDip = fromDip;
    var tx = text(P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: "2026-12-18", count: 1, signals: [s] })).split("กติกา Model 7C")[0];
    return tx.slice(tx.indexOf("ASML"), tx.indexOf("ASML") + 160);
  }
  t("M3: a เติมกลับ after holding only the dip (fromDip: true) → ระบบถือแต่ไม้ Dip → ซื้อส่วนหลักให้เต็ม (no เคยลดไว้ครึ่งหนึ่ง)",
    /ระบบถือแต่ไม้ Dip → ซื้อส่วนหลักให้เต็ม/.test(topOf(true)) && !/เคยลดไว้ครึ่งหนึ่ง/.test(topOf(true)), topOf(true));
  t("M3: …no fromDip, or one that is not true (a string) → the plain เติมกลับ (เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม)",
    /เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม/.test(topOf()) && /เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม/.test(topOf("true")) && !/ไม้ Dip/.test(topOf("true")), [topOf(), topOf("true")]);
  t("cards: DDOG m7-k-buy m7-k-dip (the green lights) · META m7-k-sell m7-k-dipsell (the red) · AMD plain m7-k-sell",
    /<article class="m7-sig m7-k-buy m7-k-dip">[\s\S]*?DDOG/.test(h) && /<article class="m7-sig m7-k-sell m7-k-dipsell">[\s\S]*?META/.test(h) &&
    /<article class="m7-sig m7-k-sell">(?:(?!<\/article>)[\s\S])*AMD/.test(h), h);
  var lights = h.match(/<span class="m7-lights"[^>]*>[\s\S]*?<\/span>/g) || [];
  function litOf(l) { var out = [], re = /m7-l(\d) m7-on/g, m; while ((m = re.exec(l))) out.push(m[1]); return out; }
  t("…their lights: CRWD 1 · DDOG 1 · META 2 · AMD 3", JSON.stringify(lights.map(litOf)) === JSON.stringify([["1"], ["1"], ["2"], ["3"]]), lights.map(litOf));
  var css = read("model7c.css");
  t("CSS: the Dip chips are dashed (.m7-k-dip .m7-chip · .m7-k-dipsell .m7-chip)",
    /\.m7-k-dip\s+\.m7-chip[^{]*\{[^}]*dashed/.test(css) && /\.m7-k-dipsell\s+\.m7-chip[^{]*\{[^}]*dashed/.test(css), css.slice(-800));
  t("the legend: ซื้อ / เติมกลับ / ซื้อ Dip (green) · ขาย / ขาย Dip (red)", /m7-lg[\s\S]*?ซื้อ \/ เติมกลับ \/ ซื้อ Dip/.test(h) && /m7-lr[\s\S]*?ขาย \/ ขาย Dip/.test(h), x.slice(0, 500));
  var foot = x.slice(x.indexOf("กติกา Model 7C"));
  t("the rules explain ซื้อ Dip (เกรด A / B · ระบบไม่ได้ถือเลย · ราคาปิดสูงสุด 1 ปี · 35% · the reset) and ขาย Dip (SMA 200 after the buy · ถือต่อ when not yet)",
    /ซื้อ Dip = [^]*?เกรด A \/ B[^]*?ไม่ได้ถือเลย[^]*?ราคาปิดสูงสุด 1 ปี[^]*?35%/.test(foot) && /−35%/.test(foot) && /ขาย Dip = [^]*?เส้นเฉลี่ย 200 วัน/.test(foot) && /ไม้ Dip ถือต่อ/.test(foot) &&
    /ลด 50% ขาย หรือขาย Dip จะขึ้นเฉพาะหุ้นที่ระบบซื้อไว้แล้ว/.test(foot), foot);
  t("never the dip's size (4%) or money on the page", !/4%/.test(x) && !/฿/.test(h), x);
});

steps.push(function () {
  // 2026-12-26 (m7-7 · the user: "หน้า model7c เอาส่วนของผลตอบแทนออกไปก่อนดีกว่า แต่ยังไม่ต้องลบ code นะ ซ่อนไว้ก่อน")
  console.log("== m7-7: the track record hidden, its code kept ==");
  var P = load(ok(DATA));
  return P.M.boot().then(function () {
    var h = P.root.innerHTML;
    t("the page as shipped: no track record — no button (data-m7=\"trk\" · m7-trk) · no ผลตอบแทน · the signals still there (ซื้อ / ขาย groups)",
      h.indexOf('data-m7="trk"') < 0 && h.indexOf("m7-trk") < 0 && h.indexOf("ผลตอบแทน") < 0 && /m7-group/.test(h), text(h).slice(0, 400));
    P.root.listeners.click({ target: { getAttribute: function (k) { return k === "data-m7" ? "trk" : null; }, className: "" } });
    t("…a click that names the track box (none drawn) does nothing", P.root.innerHTML.indexOf("ผลตอบแทน") < 0 && P.root.innerHTML.indexOf("m7-trk") < 0);
    var src = read("model7c.js");
    t("…the code is kept: the switch (var SHOW_TRACK = false;) · trackHtml · trackBody · the click handler", /var SHOW_TRACK = false;/.test(src) &&
      /function trackHtml\(/.test(src) && /function trackBody\(/.test(src) && /function onTrack\(/.test(src));
    var Q = load(ok(DATA), { track: true });
    return Q.M.boot().then(function () { t("…the switch on → the button is back (📈 ดูผลตอบแทนของระบบ ตั้งแต่ 22 ธ.ค.)", /ดูผลตอบแทนของระบบ ตั้งแต่ 22 ธ\.ค\./.test(text(Q.root.innerHTML)), text(Q.root.innerHTML).slice(0, 300)); });
  });
});
steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
