// ESP32 desk display · the page-8 dial assets (2026-12-30)
//   node scripts/esp32-dial-assets-test.js
// Reads the GENERATED files the board compiles — esp32-desk/dial_assets.c/.h (gen-dial-assets.js: the watch-dial
// background as RGB565 + the Sitka clock digits as 4-bit alpha) and thai_text.h/thai-strings.js (the new Thai words) —
// and checks what the board will really draw. No Chrome, no network.
// spec: docs/superpowers/specs/2026-12-30-esp32-signal-dial-design.md
"use strict";
var fs = require("fs");
var path = require("path");
var ROOT = path.join(__dirname, "..");
var DESK = path.join(ROOT, "esp32-desk");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400) : "")); }
}
function read(f) { try { return fs.readFileSync(path.join(DESK, f), "utf8"); } catch (e) { return null; } }

// a generated C file → { name: { cf, w, h, size, bytes } } for every `const lv_img_dsc_t name = {...}` with its map
function images(src) {
  var out = {};
  if (!src) return out;
  var maps = {}, re = /static const uint8_t (\w+)_map\[\d*\] = \{([^}]*)\};/g, m;
  while ((m = re.exec(src))) maps[m[1]] = m[2].split(",").map(function (x) { return parseInt(x, 16); }).filter(function (x) { return !isNaN(x); });
  var rd = /const lv_img_dsc_t (\w+) = \{ \.header = \{ \.cf = (\w+), \.always_zero = 0, \.reserved = 0, \.w = (\d+), \.h = (\d+) \}, \.data_size = (\d+), \.data = (\w+)_map \};/g;
  while ((m = rd.exec(src))) out[m[1]] = { cf: m[2], w: +m[3], h: +m[4], size: +m[5], bytes: maps[m[6]] || [] };
  return out;
}

var C = read("dial_assets.c"), H = read("dial_assets.h");
t("dial_assets.c and dial_assets.h exist", !!C && !!H);
var I = images(C);
var bg = I.dial_bg;
t("dial_bg: 320×240 true colour · 153600 bytes in the map", bg && bg.cf === "LV_IMG_CF_TRUE_COLOR" && bg.w === 320 && bg.h === 240 && bg.size === 153600 && bg.bytes.length === 153600, bg && { cf: bg.cf, w: bg.w, h: bg.h, size: bg.size, n: bg.bytes.length });
var M = H && /#define DIAL_M (\d+)/.exec(H);
var DM = M ? +M[1] : null;
t("DIAL_M 8 (the track margin the seconds dot shares)", DM === 8, M && M[0]);
// little-endian RGB565 (LV_COLOR_16_SWAP 0) → [r, g, b] 0–255
function px(x, y) {
  if (!bg || bg.bytes.length !== 153600) return [0, 0, 0];
  var i = (y * 320 + x) * 2, v = bg.bytes[i] | (bg.bytes[i + 1] << 8);
  return [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31].map(Math.round);
}
function avg(x0, y0, w, h) {   // the dither makes single pixels jumpy — judge small patches
  var s = [0, 0, 0], n = 0;
  for (var y = y0; y < y0 + h; y++) for (var x = x0; x < x0 + w; x++) { var p = px(x, y); s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; n++; }
  return s.map(function (v) { return v / n; });
}
var corner = avg(0, 0, 4, 4);
t("corner (0,0) is dark navy", corner[0] < 30 && corner[1] < 40 && corner[2] >= 15 && corner[2] <= 70, corner);
var line = px(DM == null ? 8 : DM, 120);
t("the track frame line at (DIAL_M, 120) is champagne-ish (r > g > b · r − b > 25)", line[0] > line[1] && line[1] > line[2] && line[0] - line[2] > 25, line);
var centre = avg(158, 90, 4, 4);
t("the glow: centre (160, 92) brighter than the corner", centre[0] + centre[1] + centre[2] > corner[0] + corner[1] + corner[2] + 30, { centre: centre, corner: corner });

var digits = [];
for (var d = 0; d < 10; d++) digits.push(I["dg_" + d]);
t("dg_0 … dg_9 exist as 4-bit alpha", digits.every(function (g) { return g && g.cf === "LV_IMG_CF_ALPHA_4BIT" && g.bytes.length === g.size && g.size === ((g.w + 1) >> 1) * g.h; }), digits.map(function (g) { return g && [g.cf, g.w, g.h, g.size]; }));
t("the digits share one cell (same width and height — the clock never jiggles)", digits.every(function (g) { return g && digits[0] && g.w === digits[0].w && g.h === digits[0].h; }), digits.map(function (g) { return g && [g.w, g.h]; }));
t("big digits (cell at least 30 px wide, 45 px tall)", digits[0] && digits[0].w >= 30 && digits[0].h >= 45, digits[0] && [digits[0].w, digits[0].h]);
t("dg_colon has the digits' height", I.dg_colon && digits[0] && I.dg_colon.h === digits[0].h && I.dg_colon.w < digits[0].w, I.dg_colon && [I.dg_colon.w, I.dg_colon.h]);
t("every digit has ink", digits.every(function (g) { return g && g.bytes.some(function (b) { return b > 0; }); }));
["dial_bg", "dg_0", "dg_9", "dg_colon"].forEach(function (n) { t("dial_assets.h declares " + n, !!H && H.indexOf("extern const lv_img_dsc_t " + n + ";") >= 0); });

console.log("== the new Thai words (thai-strings.js → thai_text.h) ==");
var TH = read("thai_text.h") || "";
var STR = require(path.join(DESK, "tools/thai-strings.js"));
var ids = ["q_none", "q_close", "q_chk", "q_of", "q_stk", "q_stk0", "q_cnc", "q_short", "u_title", "u_have", "u_retry", "ack", "k_buy", "k_topup", "k_reduce", "k_sell", "k_half", "pg7"];
for (var k = 0; k < 7; k++) ids.push("dd" + k);
for (var mo = 1; mo <= 12; mo++) { ids.push("dm" + mo); ids.push("ms" + mo); }
for (var n = 0; n < 10; n++) ids.push("dn" + n);
var missing = ids.filter(function (id) { return TH.indexOf("extern const lv_img_dsc_t tx_" + id + ";") < 0; });
t("all " + ids.length + " new ids are in thai_text.h", missing.length === 0, missing);
var byId = {};
STR.forEach(function (s) { byId[s[0]] = s; });
t("exact copy: HALF / HALFSELL second line \"ครึ่งไม้\" · sell \"ขาย\" · reduce \"ลด 50%\" · new-signal tap line",
  byId.k_half && byId.k_half[1] === "ครึ่งไม้" && byId.k_sell && byId.k_sell[1] === "ขาย" && byId.k_reduce && byId.k_reduce[1] === "ลด 50%" && byId.ack && byId.ack[1] === "แตะจอเพื่อรับทราบ");
t("the quiet / unknown lines read as agreed", byId.q_none && byId.q_none[1] === "ไม่มีสัญญาณใหม่" && byId.u_title && byId.u_title[1] === "ยังไม่รู้สัญญาณล่าสุด" && byId.u_retry && byId.u_retry[1] === "จะลองดึงใหม่ทุก 2 นาที");
t("no string says \"ขายครึ่งไม้\" (the site's rule: SELL · ครึ่งไม้)", !STR.some(function (s) { return String(s[1]).replace(/\s+/g, "").indexOf("ขายครึ่งไม้") >= 0; }));
t("weekday words: Sunday first (tm_wday order)", byId.dd0 && byId.dd0[1] === "วันอาทิตย์ที่" && byId.dd3 && byId.dd3[1] === "วันพุธที่" && byId.dd6 && byId.dd6[1] === "วันเสาร์ที่");
t("month words: January = 1", byId.dm1 && byId.dm1[1] === "มกราคม" && byId.dm12 && byId.dm12[1] === "ธันวาคม" && byId.ms1 && byId.ms1[1] === "ม.ค." && byId.ms12 && byId.ms12[1] === "ธ.ค.");

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
