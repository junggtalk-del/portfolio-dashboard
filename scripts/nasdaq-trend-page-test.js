// Nasdaq Trend · the page (/nasdaq-trend), the menu and the routes — 2026-11-29
//   node scripts/nasdaq-trend-page-test.js
// The user's final scope: NDX + its 50/200-day lines + a 2-row strip (above 200 · above 50) · 5 fear charts (VXN · VIX ·
// VVIX · VIX÷VIX3M · Put/Call), each opening a compare view against NDX on one time axis · ranges 3M/6M/1Y/2Y.
// Removed by the user and never to come back: Nasdaq-100 breadth · "how many passed" · state words · advice.
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");
var ROOT = path.join(__dirname, ".."), PUB = path.join(ROOT, "public");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400) : "")); }
}
function read(f) { return fs.readFileSync(path.join(PUB, f), "utf8"); }
function day(i) { return new Date(Date.UTC(2024, 0, 1) + i * 864e5).toISOString().slice(0, 10); }
function series(n, fn) { var out = []; for (var i = 0; i < n; i++) { var v = fn(i); if (v != null) out.push([day(i), v]); } return out; }

// ---- page + engine in a vm (no network: the boot fetch never answers)
var root = { id: "ntRoot", innerHTML: "" };
var ctx = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout,
  document: { readyState: "loading", getElementById: function (id) { return id === "ntRoot" ? root : null; }, addEventListener: function () {} },
  addEventListener: function () {}, fetch: function (u) { return fetchImpl(u); }, localStorage: null };
var fetchImpl = function () { return new Promise(function () {}); };   // the boot fetch never answers unless a test says so
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(read("nasdaq-trend-engine.js"), ctx, { filename: "nasdaq-trend-engine.js" });
vm.runInContext(read("nasdaq-trend-page.js"), ctx, { filename: "nasdaq-trend-page.js" });
var P = ctx.NasdaqTrendPage, NT = ctx.NasdaqTrend;

console.log("== render ==");
var rows = NT.align({ ndx: series(600, function (i) { return 20000 + 10 * i + 400 * Math.sin(i / 20); }), vix: series(600, function (i) { return 18 + 4 * Math.sin(i / 15); }),
  vxn: series(600, function (i) { return 23 + 5 * Math.sin(i / 15); }), vvix: series(600, function (i) { return 95 + 10 * Math.sin(i / 9); }),
  vix3m: series(600, function (i) { return 19 + 2 * Math.sin(i / 30); }), pc: series(600, function (i) { return 0.6 + 0.1 * Math.sin(i / 7); }) });
var el = { innerHTML: "" };
P.render(el, rows, { n: 252 });
var H = el.innerHTML;
t("NDX chart is drawn (svg with the NDX line + both moving averages)", /id="ntNdx"/.test(H) && /nt-s-ndx/.test(H) && /nt-s-m50/.test(H) && /nt-s-m200/.test(H));
t("the strip has exactly 2 rows: NDX above the 200-day line · above the 50-day line", H.indexOf("NDX เหนือเส้น 200 วัน") >= 0 && H.indexOf("NDX เหนือเส้น 50 วัน") >= 0 && (H.match(/class="nt-strip-row"/g) || []).length === 2);
var keys = ["vxn", "vix", "vvix", "term", "pc"];
t("5 fear charts, each clickable to compare (data-k = vxn · vix · vvix · term · pc)", keys.every(function (k) { return H.indexOf('data-k="' + k + '"') >= 0; }) && (H.match(/data-k="/g) || []).length === 5);
t("each fear chart says it opens a comparison with NDX", (H.match(/เทียบ NDX/g) || []).length >= 5);
var banned = ["หุ้นเหนือ MA", "ผ่านกี่ข้อ", "ควร", "ขาลง", "ขาขึ้น", "ก้ำกึ่ง", "อ่อนแรง"];
t("nothing the user removed: no breadth · no count · no state word · no advice", banned.every(function (w) { return H.indexOf(w) < 0; }), banned.filter(function (w) { return H.indexOf(w) >= 0; }));
t("the data date is shown (ข้อมูลปิดตลาด …)", H.indexOf("ข้อมูลปิดตลาด") >= 0);
t("range buttons: 3 เดือน (63) · 6 เดือน (126) · 1 ปี (252) · 2 ปี (504) — the chosen one marked", JSON.stringify(P.RANGES.map(function (r) { return r[0]; })) === "[63,126,252,504]" && /data-n="252"[^>]*aria-pressed="true"/.test(H), P.RANGES);
t("252 rows drawn for 1 ปี", P.rangeRows(rows, 252).length === 252);

console.log("== compare view ==");
var C = P.compareSvg(P.rangeRows(rows, 252), "vxn");
t("compare = NDX pane on top + the indicator pane below, one svg, one time axis", /nt-s-ndx/.test(C) && /nt-s-vxn/.test(C) && /<svg[^>]*id="ntCmpSvg"/.test(C));
t("a crosshair line exists (#ntXh)", /id="ntXh"/.test(C));
t("the 200-day red shading is drawn in both panes when NDX is below it", (C.match(/class="nt-shade"/g) || []).length >= 2 || !/nt-shade/.test(P.compareSvg(P.rangeRows(rows, 252), "vix")));
t("Put/Call compare carries the daily line too (faint)", /nt-s-pcday/.test(P.compareSvg(P.rangeRows(rows, 252), "pc")));

console.log("== short history: lines start later, never break the page ==");
var shortRows = NT.align({ ndx: series(120, function (i) { return 100 + i; }) });   // no MA200 at all, no fear data
var el2 = { innerHTML: "" };
var threw = null;
try { P.render(el2, shortRows, { n: 504 }); } catch (e) { threw = e; }
t("2 ปี on 120 rows renders without throwing", !threw, threw && String(threw));
t("strip cells with no 200-day line yet are dark (#1f2937 class nt-c-na), never red", /nt-c-na/.test(el2.innerHTML) && !/nt-c-dn[^"]*"[^>]*data-r="0"/.test(el2.innerHTML));
t("a fear chart with no data says ไม่มีข้อมูล", el2.innerHTML.indexOf("ไม่มีข้อมูล") >= 0);

console.log("== html · menu · routes ==");
var html = read("nasdaq-trend.html");
t("nasdaq-trend.html loads the engine, the page and the shell", /nasdaq-trend-engine\.js\?v=/.test(html) && /nasdaq-trend-page\.js\?v=/.test(html) && /app-navigation\.js\?v=/.test(html) && /id="ntRoot"/.test(html));
var nav = read("app-navigation.js");
var mc = nav.slice(nav.indexOf('{ label: "Mission Control"'), nav.indexOf('{ label: "Portfolio"'));
t("menu: Nasdaq Trend sits in Mission Control right after Home", /p: "\/home"[^\n]*\n\s*\{ p: "\/nasdaq-trend"/.test(mc), mc);
t("menu: Adaptive Position is gone from the sidebar and its page title", nav.indexOf('p: "/adaptive-position"') < 0 && nav.indexOf('"/adaptive-position": {') < 0);
t("page title entry for /nasdaq-trend exists", nav.indexOf('"/nasdaq-trend": {') >= 0);
var vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
t("vercel.json: /nasdaq-trend → /nasdaq-trend.html", (vj.rewrites || []).some(function (r) { return r.source === "/nasdaq-trend" && r.destination === "/nasdaq-trend.html"; }));
var rw = (vj.rewrites || []).map(function (r) { return r.source; });
t("vercel.json: the rewrite sits before the SPA catch-all, which stays last (else Vercel serves index.html)",
  rw.indexOf("/nasdaq-trend") >= 0 && rw.indexOf("/nasdaq-trend") < rw.length - 1 && rw[rw.length - 1] === "/((?!api/.*).*)", rw.slice(-3));
t("vercel.json: /adaptive-position redirects to /nasdaq-trend", (vj.redirects || []).some(function (r) { return r.source === "/adaptive-position" && r.destination === "/nasdaq-trend"; }));
var htmls = fs.readdirSync(PUB).filter(function (f) { return /\.html$/.test(f); });
var old = htmls.filter(function (f) { return read(f).indexOf("app-navigation.js?v=20261125-nav-37") >= 0; });
t("no page still loads the old menu (nav-37)", old.length === 0, old);
t("the engine stays: adaptive-position-engine.js still exists (6 pages use it)", fs.existsSync(path.join(PUB, "adaptive-position-engine.js")));

console.log("== strip lines up with the chart's time axis ==");
var stripSvg = H.slice(H.indexOf('<div class="nt-strip">'));
stripSvg = stripSvg.slice(0, stripSvg.indexOf("</svg>"));
var xs = [], re = /<rect class="nt-c-[a-z]+" data-r="\d" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g, mm;
while ((mm = re.exec(stripSvg)) !== null) xs.push([+mm[1], +mm[1] + +mm[2]]);
var minX = Math.min.apply(null, xs.map(function (a) { return a[0]; })), maxX = Math.max.apply(null, xs.map(function (a) { return a[1]; }));
t("strip cells span exactly the chart's plot width (x 6 → 896, like the NDX lines above) — no label column shifting the days",
  xs.length > 0 && Math.abs(minX - 6) < 0.6 && Math.abs(maxX - 896) < 0.6, { minX: minX, maxX: maxX, cells: xs.length });

console.log("== compare dialog: focus moves in and back · the page behind stops scrolling ==");
function FakeEl(name) { this.name = name; this.innerHTML = ""; this.hidden = true; this.style = {}; this.kids = {}; this.attrs = {}; }
FakeEl.prototype.querySelector = function (sel) { return this.kids[sel] || (this.kids[sel] = new FakeEl(sel)); };
FakeEl.prototype.querySelectorAll = function () { return []; };
FakeEl.prototype.addEventListener = function () {};
FakeEl.prototype.focus = function () { ctx.document.activeElement = this; };
FakeEl.prototype.setAttribute = function (k, v) { this.attrs[k] = v; };
FakeEl.prototype.getAttribute = function (k) { return this.attrs[k]; };
ctx.document.body = { style: { overflow: "auto" } };
var froot = new FakeEl("root"), opener = new FakeEl("opener");
P.render(froot, rows, { n: 252 });
ctx.document.activeElement = opener;
P.openCompare(froot, "vxn");
var modal = froot.querySelector("#ntCmp");
t("opening: the dialog shows · focus moves to its close button · the page behind stops scrolling",
  modal.hidden === false && ctx.document.activeElement === modal.querySelector(".nt-x-btn") && ctx.document.body.style.overflow === "hidden",
  { hidden: modal.hidden, focus: ctx.document.activeElement && ctx.document.activeElement.name, overflow: ctx.document.body.style.overflow });
P.closeCompare(froot);
t("closing: focus goes back to the chart that opened it · scrolling comes back", modal.hidden === true && ctx.document.activeElement === opener && ctx.document.body.style.overflow === "auto",
  { hidden: modal.hidden, focus: ctx.document.activeElement && ctx.document.activeElement.name, overflow: ctx.document.body.style.overflow });

(async function () {
  console.log("== load: NDX draws as soon as the index series land — put/call never holds it ==");
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
  var SER = { "^NDX": function (i) { return 20000 + 10 * i + 400 * Math.sin(i / 20); }, "^VIX": function (i) { return 18 + 4 * Math.sin(i / 15); },
    "^VXN": function (i) { return 23 + 5 * Math.sin(i / 15); }, "^VVIX": function (i) { return 95 + 10 * Math.sin(i / 9); }, "^VIX3M": function (i) { return 19 + 2 * Math.sin(i / 30); } };
  var pending = [];
  fetchImpl = function (u) {
    var m = /^\/api\/ohlc\?symbol=([^&]+)/.exec(u);
    if (m) {
      var fn = SER[decodeURIComponent(m[1])], bars = [];
      for (var i = 0; i < 600; i++) bars.push({ date: day(i), close: fn(i) });
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ bars: bars }); } });
    }
    var mo = /m=(\d{4}-\d{2})/.exec(u)[1];
    return new Promise(function (resolve) {
      pending.push(function () {
        var days = []; for (var i = 0; i < 600; i++) if (day(i).slice(0, 7) === mo) days.push([day(i), Math.round((0.6 + 0.1 * Math.sin(i / 7)) * 1000) / 1000]);
        resolve({ ok: true, json: function () { return Promise.resolve({ ok: true, month: mo, days: days, errors: 0 }); } });
      });
    });
  };
  var lr = { innerHTML: "" };
  P.load(lr);
  for (var k = 0; k < 10; k++) await tick();
  t("before any put/call month answers, the NDX chart and the volatility charts are already drawn", /id="ntNdx"/.test(lr.innerHTML) && /nt-s-vxn/.test(lr.innerHTML) && pending.length > 0,
    { loading: lr.innerHTML.indexOf("กำลังโหลด") >= 0, pending: pending.length });
  t("…and the Put/Call chart waits with ไม่มีข้อมูล (not a broken page)", !/nt-s-pc"/.test(lr.innerHTML) && lr.innerHTML.indexOf("ไม่มีข้อมูล") >= 0);
  for (var round = 0; round < 40 && pending.length; round++) { var f = pending.shift(); f(); for (k = 0; k < 4; k++) await tick(); }
  for (k = 0; k < 10; k++) await tick();
  t("when the put/call months land, the page redraws with the Put/Call line", /class="nt-s-pc"/.test(lr.innerHTML) && /id="ntNdx"/.test(lr.innerHTML));

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
