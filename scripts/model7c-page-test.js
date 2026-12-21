// The public Model 7C signals page — the phone page (public/model7c.html · model7c.js · model7c.css)
//   node scripts/model7c-page-test.js
// Spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
// What must stay true:
//   · no password: the page loads no auth / Privacy Lock / app menu script and asks /api/ohlc?mode=7c with no header
//   · signals grouped ซื้อ (with เติมกลับ) · ลด 50% · ขาย · a ลด 50% / ขาย says the system holds the stock
//   · three lights per signal — day 1 green · day 2 orange · day 3 yellow — only that day's lit, aria-label วันที่ N จาก 3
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
var DATA = { ok: true, v: 1, version: "p7c-1", computedAt: "2026-12-19T03:02:00.000Z", asOf: "2026-12-18", count: 22,
  signals: [{ ticker: "CRWD", kind: "BUY", date: "2026-12-18", day: 1, close: 412.3 }, { ticker: "AVGO", kind: "TOPUP", date: "2026-12-17", day: 2, close: 1234.5 },
    { ticker: "LLY", kind: "REDUCE", date: "2026-12-18", day: 1, close: 801 }, { ticker: "AMD", kind: "SELL", date: "2026-12-16", day: 3, close: 98.765 }],
  quiet: ["AAPL", "META", "MSFT"], stale: ["OLDX"], short: ["NEWX"], failed: ["BADX"] };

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
  t("light colours: 1 green · 2 orange · 3 yellow (CSS)", /\.m7-l1\s*\{[^}]*#34d399/.test(css) && /\.m7-l2\s*\{[^}]*#fb923c/.test(css) && /\.m7-l3\s*\{[^}]*#facc15/.test(css), css.slice(0, 400));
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
