// หน้าที่ผู้ใช้สั่งตัดออก (2026-12-24)
//   node scripts/removed-pages-test.js
//
// ผู้ใช้: "ตัดหน้า Action center, Thai Catalyst Hunter, AI Cycle Intelligence, Market Scanner, Accumulation Center ออก
//          แต่ก่อนตัดออก เช็คว่า ข้อมูลพวกนี้ใช้กับส่วนของ portfolio ฉันหรือไม่"
// ตรวจแล้ว: ไม่มีหน้าพอร์ตตัวไหนอ่านข้อมูลที่ 5 หน้านี้สร้าง — ของที่ใช้ร่วม (portfolio-manager-engine · thesis-* ·
// ai-rotation-engine · ai-boom-universe-* · lib/discovery/thaiDrAdapter.js
// ของ Thai DR Monitor) ต้องอยู่ต่อ · /api/ai-universe ถูกลบตามมาทีหลัง (Load Latest Data ดึงบริษัทใน Thesis แทน — snapshot-universe-test.js)
//
// สิ่งที่ต้องจริงเสมอ:
//   · ไฟล์หน้า + สคริปต์/สไตล์ที่มีแต่ 5 หน้านี้ใช้ + API ของ Scanner / Catalyst Hunter + โค้ดฝั่งเซิร์ฟเวอร์ที่มีแต่ API นั้นใช้ = ลบแล้ว
//   · ไม่มีหน้าไหนที่เหลือโหลดไฟล์ที่ลบ · ไม่มีลิงก์ / เมนู / ชื่อหน้าไปหา 5 หน้านี้
//   · URL เก่า (รวมชื่อเก่าที่เคย redirect มา) พาไป /home ทั้งบน Vercel และ server.js — ไม่ตกไปหน้า Quarterly Editor
//   · ปุ่ม Ask AI Assistant ในเมนูไปที่ /portfolio-manager
//   · ของที่ใช้ร่วมยังอยู่ และ server.js require ได้ครบ
"use strict";
var fs = require("fs");
var path = require("path");

var ROOT = path.join(__dirname, "..");
var PUB = path.join(ROOT, "public");
var pass = 0, fail = 0;
function t(name, ok, detail) {
  if (ok) { pass++; console.log("  ok  " + name); }
  else { fail++; console.log("  FAIL " + name + (detail !== undefined ? "  → " + JSON.stringify(detail) : "")); }
}
function exists(rel) { return fs.existsSync(path.join(ROOT, rel)); }
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), "utf8"); }

var CUT_PATHS = ["/action-center", "/catalyst-hunter", "/ai-cycle", "/scanner", "/accumulation-center"];
var OLD_ALIASES = ["/ai-boom-universe", "/watchlist", "/technical-signals", "/signal-hot", "/thai-stock-scanner"];
var CUT_PAGES = CUT_PATHS.map(function (p) { return "public" + p + ".html"; });
var CUT_ASSETS = ["accumulation-page.js", "accumulation.css", "action-center-page.js", "action-center.css",
  "ai-cycle-enhance.js", "ai-cycle-page.js", "ai-cycle.css", "catalyst-data.js", "catalyst-engine.js", "catalyst-hunter.css",
  "catalyst-page.js", "catalyst-qualification.js", "discovery-inbox.js", "discovery-plane.js", "evidence-classifier.js",
  "evidence-model.js", "financial-inflection.js", "insider-activity.js", "scanner-page.js", "scanner.css", "sma200-reclaim.js",
  "value-trap-thai.js", "why-fell-thai.js"];
var CUT_SERVER = ["api/catalyst-scan.js", "api/thai-stock-scanner.js", "lib/evidence", "lib/discovery/registry.js",
  "lib/discovery/kaohoonAdapter.js", "lib/discovery/thaiviAdapter.js", "lib/discovery/userProvidedAdapter.js",
  "lib/thaiUniverseFull.js", "lib/config/thaiStockUniverse.js", "lib/config/thaiStockUniverse.ts"];
var KEPT = ["api/thai-dr.js", "lib/discovery/thaiDrAdapter.js", "public/portfolio-manager-engine.js",
  "public/thesis-engine.js", "public/thesis-data.js", "public/thesis-reconcile.js", "public/ai-rotation-engine.js",
  "public/ai-boom-universe-data.js", "public/ai-boom-universe-scoring.js", "public/signal-quality.js",
  "public/technical-indicators.js", "public/intelligence-engine.js", "public/valuation-engine.js", "public/data-snapshot.js"];

// ---- ไฟล์ ----
t("5 หน้าถูกลบ", CUT_PAGES.every(function (f) { return !exists(f); }), CUT_PAGES.filter(exists));
t("สคริปต์/สไตล์ที่มีแต่ 5 หน้านี้ใช้ถูกลบ (" + CUT_ASSETS.length + " ไฟล์)",
  CUT_ASSETS.every(function (f) { return !exists("public/" + f); }), CUT_ASSETS.filter(function (f) { return exists("public/" + f); }));
t("API ของ Scanner / Catalyst Hunter + โค้ดเซิร์ฟเวอร์ที่มีแต่ API นั้นใช้ถูกลบ",
  CUT_SERVER.every(function (f) { return !exists(f); }), CUT_SERVER.filter(exists));
t("ของที่หน้าพอร์ต / Load Latest Data / Thai DR Monitor ใช้ยังอยู่", KEPT.every(exists), KEPT.filter(function (f) { return !exists(f); }));
t("lib/discovery เหลือแค่ thaiDrAdapter.js", exists("lib/discovery") &&
  JSON.stringify(fs.readdirSync(path.join(ROOT, "lib/discovery"))) === JSON.stringify(["thaiDrAdapter.js"]),
  exists("lib/discovery") ? fs.readdirSync(path.join(ROOT, "lib/discovery")) : null);

// ---- หน้าที่เหลือไม่โหลดไฟล์ที่ลบ ไม่มีลิงก์ไปหา ----
var htmls = fs.readdirSync(PUB).filter(function (f) { return /\.html$/.test(f); });
var loadsCut = [];
htmls.forEach(function (h) {
  var s = read("public/" + h);
  CUT_ASSETS.forEach(function (a) { if (s.indexOf("/" + a + "?") >= 0 || s.indexOf("/" + a + "\"") >= 0) loadsCut.push(h + " → " + a); });
});
t("ไม่มีหน้าไหนโหลดไฟล์ที่ลบ", loadsCut.length === 0, loadsCut);

function stripComments(src) { return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/[^\n]*/g, "$1").replace(/<!--[\s\S]*?-->/g, ""); }
var LINK_RE = new RegExp("[\"'`(]((?:" + CUT_PATHS.concat(OLD_ALIASES).map(function (p) { return p.replace(/[-/]/g, "\\$&"); }).join("|") + "))(?=[\"'`?#)])", "g");
var linkHits = [];
fs.readdirSync(PUB).filter(function (f) { return /\.(js|html)$/.test(f); }).forEach(function (f) {
  if (f === "home-page.js") return;   // ไฟล์เก่าที่ไม่มีหน้าไหนโหลดแล้ว (home.html ใช้ mission-control-page.js)
  var s = stripComments(read("public/" + f)), m;
  LINK_RE.lastIndex = 0;
  while ((m = LINK_RE.exec(s)) !== null) linkHits.push(f + ": " + m[1]);
});
t("ไม่มีลิงก์ / เมนู / ชื่อหน้า ไปหา 5 หน้านี้หรือชื่อเก่าของมันใน public/", linkHits.length === 0, linkHits);
t("home-page.js ยังไม่มีหน้าไหนโหลด (ถ้ามีหน้าโหลด ต้องแก้ลิงก์ในไฟล์นั้นด้วย)",
  htmls.every(function (h) { return read("public/" + h).indexOf("/home-page.js") < 0; }));

var nav = read("public/app-navigation.js");
t("เมนูไม่มีกลุ่ม Signals / Strategic Intelligence แล้ว · กลุ่ม Thai Market เหลือ Thai DR Monitor",
  nav.indexOf('{ label: "Signals"') < 0 && nav.indexOf('{ label: "Strategic Intelligence"') < 0 &&
  /\{ label: "Thai Market", items: \[\s*\{ p: "\/thai-dr-monitor", i: "[^"]+", t: "Thai DR Monitor" \}\s*\] \}/.test(nav));
t("ปุ่ม Ask AI Assistant ไปที่ /portfolio-manager", nav.indexOf("window.location.href='/portfolio-manager'\">Ask AI Assistant</button>") >= 0);

// ---- URL เก่าพาไป /home ----
var vj = JSON.parse(read("vercel.json"));
var rw = (vj.rewrites || []).map(function (r) { return r.source; });
t("vercel.json: ไม่มี rewrite ของ 5 หน้า", CUT_PATHS.every(function (p) { return rw.indexOf(p) < 0; }), rw.filter(function (p) { return CUT_PATHS.indexOf(p) >= 0; }));
var red = {};
(vj.redirects || []).forEach(function (r) { red[r.source] = r.destination; });
var wantHome = CUT_PATHS.concat(OLD_ALIASES);
t("vercel.json: 5 หน้า + ชื่อเก่า redirect ไป /home (ไม่ถาวร)", wantHome.every(function (p) {
  return (vj.redirects || []).some(function (r) { return r.source === p && r.destination === "/home" && r.permanent === false; });
}), wantHome.filter(function (p) { return red[p] !== "/home"; }).map(function (p) { return p + " → " + red[p]; }));
t("vercel.json: ไม่มี redirect ปลายทางเป็นหน้าที่ลบ", (vj.redirects || []).every(function (r) { return CUT_PATHS.indexOf(r.destination) < 0; }));

var srv = read("server.js");
var reqs = [], rm, RQ = /require\("(\.\/api\/[^"]+)"\)/g;
while ((rm = RQ.exec(srv)) !== null) reqs.push(rm[1]);
t("server.js: require ./api/* ได้ครบทุกตัว (ไม่มีไฟล์ที่ลบ)", reqs.length > 5 && reqs.every(function (r) {
  try { require.resolve(path.join(ROOT, r)); return true; } catch (e) { return false; }
}), reqs.filter(function (r) { try { require.resolve(path.join(ROOT, r)); return false; } catch (e) { return true; } }));
t("server.js: ไม่มี route ของ /api/catalyst-scan · /api/thai-stock-scanner", srv.indexOf("/api/catalyst-scan") < 0 && srv.indexOf("/api/thai-stock-scanner\"") < 0);
var srvRedirect = /if \(\[([^\]]+)\]\.includes\(requestUrl\.pathname\)\) \{\s*res\.writeHead\(302, \{ Location: "\/home" \}\);/.exec(srv);
var srvList = srvRedirect ? srvRedirect[1].split(",").map(function (s) { return s.trim().replace(/^"|"$/g, ""); }) : [];
t("server.js: 5 หน้า + ชื่อเก่า redirect 302 ไป /home", wantHome.every(function (p) { return srvList.indexOf(p) >= 0; }), srvList);
t("server.js: ไม่มี redirect ไปหน้าที่ลบ", !/Location: "\/(action-center|scanner|catalyst-hunter|ai-cycle|accumulation-center)"/.test(srv));

// ---- Thai DR Monitor ยังโหลดได้ ----
var drOk = true, drErr = null;
try { require(path.join(ROOT, "api/thai-dr.js")); } catch (e) { drOk = false; drErr = e.message; }
t("api/thai-dr.js ยัง require ได้ (ใช้ lib/discovery/thaiDrAdapter.js ตัวเดียว)", drOk, drErr);

console.log("");
console.log(pass + fail + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
