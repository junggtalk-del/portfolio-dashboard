// The public Model 8 signals page — the phone page (public/model8.html · model8.js · model8.css)
//   node scripts/model8-page-test.js
// Spec: docs/superpowers/specs/2026-12-29-model8-design.md (§ /model8) · plan Task 10
// What must stay true:
//   · no password: no auth / Privacy Lock / app menu script · one GET /api/ohlc?mode=8 with no header
//   · /model7c's layout: groups ซื้อ (with เติมกลับ and ครึ่งไม้) · ลด 50% · ขาย (with ขายครึ่งไม้) · three day-lights per signal
//   · a half signal says only "เข้าเงื่อนไข ซื้อครึ่งไม้" (the user: "ก็๋ให้บอกไปว่าเข้าเงื่อนไข ซื้อครึ่งไม้ ก็แค่นั้นเอง")
//   · no returns / track-record box at all (not asked) · the model is named Model 8 with SMA 225 · never ฿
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
t("public/model8.html · model8.js · model8.css exist", exists("model8.html") && exists("model8.js") && exists("model8.css"));
if (!exists("model8.html") || !exists("model8.js") || !exists("model8.css")) { console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + (fail + 1) + " failed"); process.exit(1); }
var HTML = read("model8.html"), JS = read("model8.js"), CSS = read("model8.css");
t("the page loads model8.js at 20261229-m8-2 (ขาย · ครึ่งไม้) and model8.css at 20261229-m8-1 · lang th · phone viewport · title สัญญาณ Model 8",
  /<script src="\/model8\.js\?v=20261229-m8-2"><\/script>/.test(HTML) && /<link rel="stylesheet" href="\/model8\.css\?v=20261229-m8-1"/.test(HTML) &&
  /<html lang="th">/.test(HTML) && /width=device-width/.test(HTML) && /<title>สัญญาณ Model 8<\/title>/.test(HTML) && /id="m8Root"/.test(HTML), HTML);
t("no password, lock or menu: no api-auth.js · privacy.js · app-navigation.js · portfolio-core.js", !/api-auth\.js|privacy\.js|app-navigation\.js|portfolio-core\.js/.test(HTML), HTML);
var VJ = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8"));
var rw = VJ.rewrites.map(function (r) { return r.source; });
t("vercel rewrite /model8 → /model8.html before the catch-all (after /model7c)", rw.indexOf("/model8") >= 0 && rw.indexOf("/model8") < rw.indexOf("/((?!api/.*).*)") &&
  rw.indexOf("/model7c") >= 0 && rw.indexOf("/model7c") < rw.indexOf("/model8") && VJ.rewrites[rw.indexOf("/model8")].destination === "/model8.html", rw);
var API = fs.readFileSync(path.join(__dirname, "..", "api", "ohlc.js"), "utf8");
t("api/ohlc mode 8 routes to public-8 (lib/public-8-signals.js)", /require\("\.\.\/lib\/public-8-signals"\)\.handle/.test(API) && /mode === "8"\) return eight\(req, res\)/.test(API) &&
  require("../api/ohlc.js").eight === require("../lib/public-8-signals.js").handle);
var ALL = HTML + JS + CSS;
t("never the banned copy (EMA12/26 · SMA200 · กฎ 1/2/3) · never ฿", !/EMA12\/26 · SMA200/.test(ALL) && !/กฎ [123]/.test(ALL) && !/฿/.test(ALL));
t("no track code at all: no SHOW_TRACK · trackHtml · trackBody · onTrack · ผลตอบแทน · m8-trk", !/SHOW_TRACK|trackHtml|trackBody|onTrack|ผลตอบแทน|m8-trk|track/.test(JS + CSS),
  (JS.match(/.{0,30}(SHOW_TRACK|track|ผลตอบแทน).{0,30}/g) || []).slice(0, 4));

// ---- the module in a vm
var calls = [];
function load(answer) {
  var root = { innerHTML: "", listeners: {}, addEventListener: function (k, fn) { this.listeners[k] = fn; } };
  var doc = { visibilityState: "visible", listeners: {}, getElementById: function (id) { return id === "m8Root" ? root : null; },
    addEventListener: function (k, fn) { this.listeners[k] = fn; } };
  var cx = { console: console, JSON: JSON, Math: Math, Object: Object, Array: Array, Promise: Promise, String: String, Number: Number, Boolean: Boolean,
    isFinite: isFinite, RegExp: RegExp, Error: Error, Date: Date, setTimeout: setTimeout, document: doc,
    fetch: function (url, opts) { calls.push({ url: url, opts: opts || null }); return typeof answer === "function" ? answer(url) : Promise.resolve(answer); } };
  cx.window = cx;
  vm.createContext(cx);
  vm.runInContext(JS, cx, { filename: "model8.js" });
  return { M: cx.Model8, root: root, doc: doc };
}
function ok(body) { return { ok: true, status: 200, json: function () { return Promise.resolve(body); } }; }
var DATA = { ok: true, v: 1, version: "p8-1", computedAt: "2026-12-30T03:02:00.000Z", asOf: "2026-12-29", count: 22, qqqOk: true,
  signals: [{ ticker: "CRWD", kind: "BUY", date: "2026-12-29", day: 1, close: 412.3, roc: 12.3 }, { ticker: "AMZN", kind: "HALF", date: "2026-12-28", day: 2, close: 201.5, roc: -4.2 },
    { ticker: "AVGO", kind: "TOPUP", date: "2026-12-26", day: 3, close: 1234.5, roc: -6 }, { ticker: "LLY", kind: "REDUCE", date: "2026-12-29", day: 1, close: 801, roc: -3.21 },
    { ticker: "HOOD", kind: "HALFSELL", date: "2026-12-29", day: 1, close: 31.5, roc: -12.5 }, { ticker: "AMD", kind: "SELL", date: "2026-12-26", day: 3, close: 98.765, roc: null }],
  quiet: ["AAPL", "META", "MSFT"], stale: ["OLDX"], short: ["NEWX"], failed: ["BADX"] };
function cardOf(h, tk) { var m = h.match(new RegExp('<article[^>]*>(?:(?!</article>)[\\s\\S])*' + tk + '(?:(?!</article>)[\\s\\S])*</article>')); return m ? m[0] : ""; }

var steps = [];
steps.push(function () {
  console.log("== the signals ==");
  var P = load(ok(DATA));
  t("window.Model8 with html(data) and boot() · VERSION m8-2 · URL /api/ohlc?mode=8", !!P.M && typeof P.M.html === "function" && typeof P.M.boot === "function" &&
    P.M.VERSION === "m8-2" && P.M.URL === "/api/ohlc?mode=8");
  var h = P.M.html(DATA), x = text(h);
  t("title สัญญาณ Model 8 · ราคาปิด 29 ธ.ค. · คำนวณเมื่อ 30 ธ.ค. 10:02 น. · no Model 7C", /สัญญาณ Model 8/.test(x) && /ราคาปิด 29 ธ\.ค\./.test(x) && /คำนวณเมื่อ 30 ธ\.ค\. 10:02 น\./.test(x) && !/Model 7C/.test(x), x.slice(0, 300));
  t("the header names what Model 8 reads: EMA 12/26 · SMA 225 · ROC 63", /EMA 12\/26 · SMA 225 · ROC 63/.test(x), x.slice(0, 400));
  var iBuy = x.indexOf("ซื้อ ("), iRed = x.indexOf("ลด 50% ("), iSell = x.indexOf("ขาย (");
  t("groups in order: ซื้อ (3: BUY · HALF · TOPUP) · ลด 50% (1) · ขาย (2: HALFSELL · SELL)", iBuy >= 0 && iBuy < iRed && iRed < iSell &&
    /ซื้อ \(3\)/.test(x) && /ลด 50% \(1\)/.test(x) && /ขาย \(2\)/.test(x), x);
  var half = cardOf(h, "AMZN");
  t("HALF card says เข้าเงื่อนไข ซื้อครึ่งไม้ · chip ซื้อครึ่งไม้ · in the buy colours (m8-k-buy m8-k-half) · day 2 light",
    /เข้าเงื่อนไข ซื้อครึ่งไม้/.test(text(half)) && /class="m8-chip">ซื้อครึ่งไม้</.test(half) && /class="m8-sig m8-k-buy m8-k-half"/.test(half) && /m8-l2 m8-on/.test(half), half);
  t("…and nothing more: no amount, no ฿, no weight on the half card", !/[0-9]+%(?! ·)|฿|น้ำหนัก|จำนวน/.test(text(half).replace(/ROC63 [−+][0-9.]+%/, "")), text(half));
  var hs = cardOf(h, "HOOD");
  t("HALFSELL card: chip ขาย · ครึ่งไม้ · says ขายทั้งหมด · in the sell colours (m8-k-sell m8-k-halfsell)", /class="m8-chip">ขาย · ครึ่งไม้</.test(hs) && /ครึ่งไม้: EMA12 ลงมาใต้ EMA26 ก่อนครบ 3 ข้อ → ขายทั้งหมด/.test(text(hs)) &&
    /class="m8-sig m8-k-sell m8-k-halfsell"/.test(hs), hs);
  t("BUY / TOPUP / REDUCE / SELL read as on /model7c", /ครบ 3 เงื่อนไข → ซื้อ/.test(text(cardOf(h, "CRWD"))) && /เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม/.test(text(cardOf(h, "AVGO"))) &&
    /ระบบถืออยู่ → ขายครึ่งหนึ่ง/.test(text(cardOf(h, "LLY"))) && /ระบบถืออยู่ → ขายทั้งหมด/.test(text(cardOf(h, "AMD"))));
  t("the server's order is kept (CRWD · AMZN · AVGO in ซื้อ · HOOD before AMD in ขาย)", x.indexOf("CRWD") < x.indexOf("AMZN") && x.indexOf("AMZN") < x.indexOf("AVGO") && x.indexOf("HOOD") < x.indexOf("AMD"));
  var lights = h.match(/<span class="m8-lights"[^>]*>[\s\S]*?<\/span>/g) || [];
  t("one set of three day-lights per signal (6) · aria-label วันที่ N จาก 3", lights.length === 6 && /role="img" aria-label="วันที่ 2 จาก 3"/.test(half), lights.length);
  function lc(sel, hex) { return new RegExp(sel.replace(/\./g, "\\.").replace(/ /g, "\\s+") + "\\s*[,{][^}]*" + hex).test(CSS); }
  t("lights by group (CSS): ซื้อ #16a34a → #4ade80 → #bbf7d0 · ลด 50% #ea580c … · ขาย #dc2626 …", lc(".m8-k-buy .m8-l1", "#16a34a") && lc(".m8-k-buy .m8-l3", "#bbf7d0") &&
    lc(".m8-k-reduce .m8-l1", "#ea580c") && lc(".m8-k-sell .m8-l1", "#dc2626") && lc(".m8-k-sell .m8-l3", "#fecaca"));
  t("the half chips are outlined (a ring on a tint), not filled: .m8-k-half .m8-chip / .m8-k-halfsell .m8-chip",
    /\.m8-k-half \.m8-chip\s*\{[^}]*inset 0 0 0 2px #34d399/.test(CSS) && /\.m8-k-halfsell \.m8-chip\s*\{[^}]*inset 0 0 0 2px #ff5c7a/.test(CSS));
  t("the legend: ไฟบอกวันของสัญญาณ · ซื้อ / เติมกลับ / ซื้อครึ่งไม้ · ลด 50% · ขาย / ขาย · ครึ่งไม้", /ไฟบอกวันของสัญญาณ/.test(x) && /m8-lg[\s\S]*ซื้อ \/ เติมกลับ \/ ซื้อครึ่งไม้/.test(h) &&
    /m8-lo[\s\S]*ลด 50%/.test(h) && /m8-lr[\s\S]*ขาย \/ ขาย · ครึ่งไม้/.test(h), x.slice(0, 500));
  t("named: ดึงราคาไม่ได้: BADX · ราคาไม่อัปเดต: OLDX · ข้อมูลยังไม่ถึง 225 วัน: NEWX · the rest fold away (อีก 3 ตัว)",
    /ดึงราคาไม่ได้: BADX/.test(x) && /ราคาไม่อัปเดต: OLDX/.test(x) && /ข้อมูลยังไม่ถึง 225 วัน: NEWX/.test(x) && /<details[\s\S]*อีก 3 ตัวไม่มีสัญญาณใหม่/.test(h), x);
  t("the rules in the footer: กติกา Model 8 · SMA 225 · ซื้อครึ่งไม้ when EMA 12 crosses up and QQQ ≥ SMA 150 · ขาย · ครึ่งไม้ (above SMA 225; under it ขาย) · ไม่ใช่คำแนะนำการลงทุน",
    /กติกา Model 8/.test(x) && /225 วัน/.test(x) && /ซื้อครึ่งไม้/.test(x) && /QQQ/.test(x) && /150 วัน/.test(x) && /ขาย · ครึ่งไม้ = EMA12 กลับลงมาอยู่ใต้ EMA26 ก่อนครบ 3 ข้อ ขณะราคายังเหนือ SMA225/.test(x) && !/ขายครึ่งไม้/.test(x) && /ไม่ใช่คำแนะนำการลงทุน/.test(x), x.slice(x.indexOf("กติกา")));
  t("no track button or box in the page (no ผลตอบแทน)", !/ผลตอบแทน|data-m8="trk"|m8-trk/.test(h));
  var nq = text(P.M.html(Object.assign({}, DATA, { qqqOk: false })));
  t("qqqOk false → ดึงราคา QQQ ไม่ได้ — ยังบอกสัญญาณครึ่งไม้ไม่ได้ · qqqOk true / missing (older answer) → no such note",
    /ดึงราคา QQQ ไม่ได้ — ยังบอกสัญญาณครึ่งไม้ไม่ได้/.test(nq) && !/ดึงราคา QQQ ไม่ได้/.test(x) && !/ดึงราคา QQQ ไม่ได้/.test(text(P.M.html(Object.assign({}, DATA, { qqqOk: undefined })))), nq);
  var e = P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: "2026-12-29", count: 5, signals: [], quiet: ["A", "B", "C", "D", "E"], stale: [], short: [], failed: [], qqqOk: true });
  t("no signal today → วันนี้ไม่มีสัญญาณใหม่ · no empty group headings", /วันนี้ไม่มีสัญญาณใหม่/.test(text(e)) && !/ซื้อ \(/.test(text(e)) && !/ขาย \(/.test(text(e)));
  var z = P.M.html({ ok: true, computedAt: DATA.computedAt, asOf: null, count: 0, signals: [] });
  t("no stock list yet → ยังไม่มีรายชื่อหุ้น", /ยังไม่มีรายชื่อหุ้น/.test(text(z)), text(z));
  var junk = P.M.html({ ok: true, computedAt: "x", asOf: "bad", count: 1, signals: [{ ticker: "<b>X</b>", kind: "DIP", date: "?", day: 9, close: null }, { ticker: "Y", kind: "HALF", date: "2026-12-29", day: 4, close: 5 }], quiet: null });
  t("junk in → no crash, the tag escaped, an unknown kind or a day 4 dropped, no $ for a missing close", typeof junk === "string" && !/<b>X<\/b>/.test(junk) && !/m8-sig/.test(junk) && !/\$NaN|\$null/.test(junk), junk.slice(0, 400));
});
steps.push(function () {
  console.log("== boot ==");
  calls.length = 0;
  var P = load(ok(DATA));
  return P.M.boot().then(function () {
    t("fetches /api/ohlc?mode=8 once, with no password header", calls.length === 1 && calls[0].url === "/api/ohlc?mode=8" &&
      !(calls[0].opts && calls[0].opts.headers && /password|authorization/i.test(JSON.stringify(calls[0].opts.headers))), calls);
    t("…and draws the signals into #m8Root (the half card included)", /AMZN/.test(P.root.innerHTML) && /เข้าเงื่อนไข ซื้อครึ่งไม้/.test(P.root.innerHTML));
  });
});
steps.push(function () {
  calls.length = 0;
  var P = load({ ok: false, status: 503, json: function () { return Promise.resolve({ ok: false, error: "prices-unavailable" }); } });
  return P.M.boot().then(function () {
    var x = text(P.root.innerHTML);
    t("the server answers an error → โหลดสัญญาณไม่ได้ · a retry button that loads again", /โหลดสัญญาณไม่ได้/.test(x) && /class="[^"]*m8-retry/.test(P.root.innerHTML), x);
    var n = calls.length;
    P.root.listeners.click({ target: { className: "m8-retry" } });
    t("…the retry asks again", calls.length === n + 1, calls.length - n);
  });
});
steps.push(function () {
  console.log("== /model7c untouched ==");
  t("model7c.html still carries m7-8 and asks /api/ohlc?mode=7c", /model7c\.js\?v=20261228-m7-8"/.test(read("model7c.html")) && /var URL = "\/api\/ohlc\?mode=7c";/.test(read("model7c.js")));
});

steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
