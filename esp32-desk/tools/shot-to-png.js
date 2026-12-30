// The board's `shot` serial output → a PNG (no packages): lines "R<y> <base64 of 320 RGB888 pixels>", y = 0..239.
//   node esp32-desk/tools/shot-to-png.js <log> <out.png>     (tools/serial-shot.ps1 runs it for you)
// A row missing from the log stays magenta, so a dropped line shows up instead of passing as a dark screen.
"use strict";
var fs = require("fs"), zlib = require("zlib");
var W = 320, H = 240;

function crcTable() { var t = [], c; for (var n = 0; n < 256; n++) { c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; }
var CRC = crcTable();
function crc(buf) { var x = 0xffffffff; for (var i = 0; i < buf.length; i++) x = CRC[(x ^ buf[i]) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  var len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  var td = Buffer.concat([Buffer.from(type), data]);
  var cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, cr]);
}

var logFile = process.argv[2], out = process.argv[3];
if (!logFile || !out) { console.error("usage: node shot-to-png.js <log> <out.png>"); process.exit(2); }
var raw = Buffer.alloc((W * 3 + 1) * H);
for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) { var o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = 255; raw[o + 1] = 0; raw[o + 2] = 255; }
var got = 0;
fs.readFileSync(logFile, "utf8").split(/\r?\n/).forEach(function (line) {
  var m = /^R(\d+) ([A-Za-z0-9+/=]+)$/.exec(line.trim());
  if (!m) return;
  var row = +m[1], px = Buffer.from(m[2], "base64");
  if (row >= H || px.length !== W * 3) return;
  px.copy(raw, row * (W * 3 + 1) + 1);
  got++;
});
var ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;   // 8-bit RGB
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
console.log(out + " · " + got + "/" + H + " rows");
if (got < H) process.exitCode = 1;
