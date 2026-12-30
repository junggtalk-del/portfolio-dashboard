// Page 8 (the watch dial, 2026-12-30): renders the dial's fixed artwork in headless Chrome and writes it as LVGL 8 images
// the board keeps in flash — esp32-desk/dial_assets.c + dial_assets.h:
//   dial_bg        320×240 true colour (RGB565, little-endian = LV_COLOR_16_SWAP 0): midnight-blue sunburst, a soft glow
//                  behind the clock, a darker edge, the champagne minute track (60 ticks, clockwise from top-centre) and
//                  its double frame — 4×4 ordered dither so the dark gradient does not band on a 16-bit panel
//   dg_0 … dg_9    the clock digits, Sitka Banner 70 px, 4-bit alpha, every digit in one fixed cell (the time never
//   dg_colon       jiggles) · all cropped to one ink band so they share a baseline · recoloured at run time
//   DIAL_M         the track's margin — the board's seconds dot runs on the same rectangle
//   node esp32-desk/tools/gen-dial-assets.js [--preview out.png]
// Needs Google Chrome and the Windows font Sitka (C:\Windows\Fonts\SitkaVF.ttf). No network.
// spec: docs/superpowers/specs/2026-12-30-esp32-signal-dial-design.md (mockup: style A)
"use strict";
var fs = require("fs"), path = require("path"), zlib = require("zlib");
var evalInChrome = require("./chrome-eval").evalInChrome;
var OUT = path.join(__dirname, "..");
var DIAL_M = 8;
var PAGE = "data:text/html;charset=utf-8," + encodeURIComponent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');

// runs inside Chrome · returns { bg: [153600 bytes], glyphs: [{ id, w, h, alpha }] }
var RENDER = function (M) {
  var W = 320, H = 240, CX = 160, CY = 92;
  var c = document.createElement("canvas"); c.width = W; c.height = H;
  var g = c.getContext("2d");
  // midnight blue, darker towards the bottom
  var lin = g.createLinearGradient(0, 0, 0, H); lin.addColorStop(0, "#0e1f3d"); lin.addColorStop(1, "#050b19");
  g.fillStyle = lin; g.fillRect(0, 0, W, H);
  // the sunburst: 1.5° wedges, light / dark, around the clock's centre
  for (var a = 0; a < 360; a += 3) {
    [[a, "rgba(255,255,255,0.035)"], [a + 1.5, "rgba(0,0,0,0.05)"]].forEach(function (w) {
      var r0 = w[0] * Math.PI / 180, r1 = (w[0] + 1.5) * Math.PI / 180;
      g.beginPath(); g.moveTo(CX, CY); g.arc(CX, CY, 420, r0, r1); g.closePath(); g.fillStyle = w[1]; g.fill();
    });
  }
  // the glow behind the clock: an ellipse 224 × 192, fading out at 62 %
  g.save(); g.translate(CX, CY); g.scale(224 / 192, 1);
  var rad = g.createRadialGradient(0, 0, 0, 0, 0, 192);
  rad.addColorStop(0, "rgba(70,105,170,0.42)"); rad.addColorStop(0.62, "rgba(70,105,170,0)");
  g.fillStyle = rad; g.fillRect(-200, -200, 400, 400); g.restore();
  // the track: a crisp 1-px double frame and 60 ticks pointing inward (major every 5)
  var w = W - 2 * M, h = H - 2 * M, P = 2 * (w + h);
  g.lineWidth = 1;
  g.strokeStyle = "rgba(205,176,122,0.55)"; g.strokeRect(M + 0.5, M + 0.5, w - 1, h - 1);
  g.strokeStyle = "rgba(205,176,122,0.26)"; g.strokeRect(M + 9.5, M + 9.5, w - 19, h - 19);
  function at(d) {   // clockwise from top-centre along the frame → { x, y, nx, ny } (inward normal)
    d = ((d % P) + P) % P; var half = w / 2;
    if (d < half) return { x: W / 2 + d, y: M, nx: 0, ny: 1 };
    if (d < half + h) return { x: M + w, y: M + (d - half), nx: -1, ny: 0 };
    if (d < half + h + w) return { x: M + w - (d - half - h), y: M + h, nx: 0, ny: -1 };
    if (d < half + 2 * h + w) return { x: M, y: M + h - (d - half - h - w), nx: 1, ny: 0 };
    return { x: M + (d - half - 2 * h - w), y: M, nx: 0, ny: 1 };
  }
  for (var i = 0; i < 60; i++) {
    var p = at(i * P / 60), major = i % 5 === 0, L = major ? 7 : 4;
    g.strokeStyle = major ? "rgba(205,176,122,0.92)" : "rgba(205,176,122,0.55)";
    g.lineWidth = major ? 2 : 1;
    var x = Math.round(p.x) + (major ? 0 : 0.5), y = Math.round(p.y) + (major ? 0 : 0.5);
    if (p.nx) y = Math.round(p.y) + (major ? 0 : 0.5); else x = Math.round(p.x) + (major ? 0 : 0.5);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + p.nx * L, y + p.ny * L); g.stroke();
  }
  // RGB565 with a 4×4 ordered dither, little-endian
  var B = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  var px = g.getImageData(0, 0, W, H).data, bg = new Array(W * H * 2);
  function q(v, levels, t) { var step = 255 / levels, n = Math.round((v + (t - 0.5) * step) / step); return n < 0 ? 0 : n > levels ? levels : n; }
  for (var yy = 0; yy < H; yy++) for (var xx = 0; xx < W; xx++) {
    var k = (yy * W + xx) * 4, tt = (B[yy & 3][xx & 3] + 0.5) / 16;
    var v = (q(px[k], 31, tt) << 11) | (q(px[k + 1], 63, tt) << 5) | q(px[k + 2], 31, tt);
    bg[(yy * W + xx) * 2] = v & 255; bg[(yy * W + xx) * 2 + 1] = v >> 8;
  }
  // the digits — Sitka Banner must really be there (a fallback font would quietly change the whole look)
  var FONT = '400 70px "Sitka Banner"';
  return document.fonts.load(FONT, "0123456789:").then(function () {
    var m = document.createElement("canvas").getContext("2d");
    m.font = FONT; var ws = m.measureText("0123456789").width;
    m.font = "400 70px serif"; var wf = m.measureText("0123456789").width;
    m.font = "400 70px monospace"; var wm = m.measureText("0123456789").width;
    if (Math.abs(ws - wf) < 0.01 || Math.abs(ws - wm) < 0.01) throw new Error("Sitka Banner not available (falls back to " + (Math.abs(ws - wf) < 0.01 ? "serif" : "monospace") + ")");
    m.font = FONT;
    var chars = "0123456789:".split(""), adv = chars.map(function (ch) { return m.measureText(ch).width; });
    var cell = Math.ceil(Math.max.apply(null, adv.slice(0, 10))) + 2, TALL = 110, BASE = 85;
    var raw = chars.map(function (ch, j) {
      var cw = j < 10 ? cell : Math.ceil(adv[10]) + 2;
      var cv = document.createElement("canvas"); cv.width = cw; cv.height = TALL;
      var cg = cv.getContext("2d"); cg.font = FONT; cg.fillStyle = "#fff"; cg.textBaseline = "alphabetic";
      cg.fillText(ch, (cw - adv[j]) / 2, BASE);
      var d = cg.getImageData(0, 0, cw, TALL).data, al = [];
      for (var z = 3; z < d.length; z += 4) al.push(d[z]);
      return { id: j < 10 ? "dg_" + ch : "dg_colon", w: cw, alpha: al };
    });
    var top = TALL, bot = -1;   // one ink band for all, so every glyph keeps the same baseline
    raw.forEach(function (r) { for (var y2 = 0; y2 < TALL; y2++) for (var x2 = 0; x2 < r.w; x2++) if (r.alpha[y2 * r.w + x2] > 8) { if (y2 < top) top = y2; if (y2 > bot) bot = y2; } });
    var glyphs = raw.map(function (r) { return { id: r.id, w: r.w, h: bot - top + 1, alpha: r.alpha.slice(top * r.w, (bot + 1) * r.w) }; });
    return { bg: bg, glyphs: glyphs };
  });
};

function cArray(name, bytes) {
  var rows = [];
  for (var j = 0; j < bytes.length; j += 24) rows.push("  " + bytes.slice(j, j + 24).map(function (b) { return "0x" + b.toString(16).padStart(2, "0"); }).join(","));
  return "static const uint8_t " + name + "_map[] = {\n" + rows.join(",\n") + "\n};";
}
function alpha4(g) {   // the same packing as gen-thai-text.js: high nibble = even x
  var stride = (g.w + 1) >> 1, bytes = new Array(stride * g.h).fill(0);
  for (var y = 0; y < g.h; y++) for (var x = 0; x < g.w; x++) {
    var a4 = Math.round(g.alpha[y * g.w + x] / 17), i = y * stride + (x >> 1);
    bytes[i] |= (x & 1) ? a4 : (a4 << 4);
  }
  return bytes;
}

// a PNG (RGBA, no packages) — the preview decodes the C bytes back, so it shows what the board will draw
function png(file, w, h, rgba) {
  function crc(buf) { var c, t = []; for (var n = 0; n < 256; n++) { c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } var x = 0xffffffff; for (var i = 0; i < buf.length; i++) x = t[(x ^ buf[i]) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; }
  function chunk(type, data) { var len = Buffer.alloc(4); len.writeUInt32BE(data.length); var td = Buffer.concat([Buffer.from(type), data]); var cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cr]); }
  var raw = Buffer.alloc((w * 4 + 1) * h);
  for (var y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (var x = 0; x < w * 4; x++) raw[y * (w * 4 + 1) + 1 + x] = rgba[y * w * 4 + x]; }
  var ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
function preview(file, bg, glyphs) {
  var W = 320, H = 240, rgba = Buffer.alloc(W * H * 4);
  for (var i = 0; i < W * H; i++) { var v = bg[i * 2] | (bg[i * 2 + 1] << 8); rgba[i * 4] = Math.round(((v >> 11) & 31) * 255 / 31); rgba[i * 4 + 1] = Math.round(((v >> 5) & 63) * 255 / 63); rgba[i * 4 + 2] = Math.round((v & 31) * 255 / 31); rgba[i * 4 + 3] = 255; }
  var by = {}; glyphs.forEach(function (g) { by[g.id] = g; });
  var seq = ["dg_0", "dg_7", "dg_colon", "dg_1", "dg_8"], total = seq.reduce(function (s, id) { return s + by[id].w; }, 0), x0 = Math.round((W - total) / 2), Y = 22;
  seq.forEach(function (id) {   // decode the packed 4-bit bytes, ivory #f4efe4 over the background
    var g = by[id], bytes = alpha4(g), stride = (g.w + 1) >> 1;
    for (var y = 0; y < g.h; y++) for (var x = 0; x < g.w; x++) {
      var b = bytes[y * stride + (x >> 1)], a = ((x & 1) ? b & 15 : b >> 4) / 15, o = ((Y + y) * W + x0 + x) * 4;
      if (Y + y >= H || x0 + x >= W) continue;
      rgba[o] = Math.round(rgba[o] * (1 - a) + 0xf4 * a); rgba[o + 1] = Math.round(rgba[o + 1] * (1 - a) + 0xef * a); rgba[o + 2] = Math.round(rgba[o + 2] * (1 - a) + 0xe4 * a);
    }
    x0 += g.w;
  });
  png(file, W, H, rgba);
}

var pv = process.argv.indexOf("--preview");
var PREVIEW = pv > 0 ? process.argv[pv + 1] : null;
evalInChrome(PAGE, "(" + RENDER.toString() + ")(" + DIAL_M + ")")
  .then(function (r) {
    var c = [], h = [], total = r.bg.length;
    c.push("// GENERATED by esp32-desk/tools/gen-dial-assets.js — do not edit by hand");
    c.push("// Page 8 (the watch dial): the background (RGB565, little-endian) and the Sitka Banner clock digits (4-bit alpha).");
    c.push('#include "dial_assets.h"', "");
    c.push(cArray("dial_bg", r.bg));
    c.push("const lv_img_dsc_t dial_bg = { .header = { .cf = LV_IMG_CF_TRUE_COLOR, .always_zero = 0, .reserved = 0, .w = 320, .h = 240 }, .data_size = " + r.bg.length + ", .data = dial_bg_map };", "");
    h.push("// GENERATED by esp32-desk/tools/gen-dial-assets.js — do not edit by hand", "#pragma once", '#include "lvgl.h"', "#ifdef __cplusplus", 'extern "C" {', "#endif",
      "#define DIAL_M " + DIAL_M + "   // the minute track's margin: the background's frame and the board's seconds dot share it",
      "extern const lv_img_dsc_t dial_bg;");
    r.glyphs.forEach(function (g) {
      var bytes = alpha4(g); total += bytes.length;
      c.push(cArray(g.id, bytes));
      c.push("const lv_img_dsc_t " + g.id + " = { .header = { .cf = LV_IMG_CF_ALPHA_4BIT, .always_zero = 0, .reserved = 0, .w = " + g.w + ", .h = " + g.h + " }, .data_size = " + bytes.length + ", .data = " + g.id + "_map };", "");
      h.push("extern const lv_img_dsc_t " + g.id + ";");
    });
    h.push("#ifdef __cplusplus", "}", "#endif", "");
    fs.writeFileSync(path.join(OUT, "dial_assets.c"), c.join("\n"), "utf8");
    fs.writeFileSync(path.join(OUT, "dial_assets.h"), h.join("\n"), "utf8");
    var d0 = r.glyphs[0];
    console.log("dial_assets.c: background 320×240 + " + r.glyphs.length + " digits (cell " + d0.w + "×" + d0.h + ") · " + total + " bytes");
    if (PREVIEW) { preview(PREVIEW, r.bg, r.glyphs); console.log("preview → " + PREVIEW); }
  })
  .catch(function (e) { console.error("FAILED " + (e && e.stack || e)); process.exitCode = 1; });
