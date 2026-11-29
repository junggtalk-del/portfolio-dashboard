// Decodes thai_text.c back into a preview page (what the board will draw), for a quick visual check.
//   node esp32-desk/tools/preview-thai-text.js <out.html>
"use strict";
var fs = require("fs"), path = require("path");
var src = fs.readFileSync(path.join(__dirname, "..", "thai_text.c"), "utf8");
var re = /static const uint8_t tx_(\w+)_map\[\] = \{([\s\S]*?)\};\s*const lv_img_dsc_t tx_\w+ = \{[^}]*\.w = (\d+), \.h = (\d+)/g, m, items = [];
while ((m = re.exec(src))) items.push({ id: m[1], w: +m[3], h: +m[4], b: m[2].match(/0x[0-9a-f]{2}/g).map(function (x) { return parseInt(x, 16); }) });
var html = '<!doctype html><html><body style="margin:0;background:#05070d;color:#8a94a8;font:10px monospace"><div id="g" style="display:flex;flex-wrap:wrap;gap:6px 14px;padding:10px;width:1180px"></div><script>var I=' +
  JSON.stringify(items) + ';var g=document.getElementById("g");I.forEach(function(it){var d=document.createElement("div");var c=document.createElement("canvas");c.width=it.w;c.height=it.h;c.style.width=(it.w*2)+"px";c.style.height=(it.h*2)+"px";c.style.imageRendering="pixelated";' +
  'var x=c.getContext("2d"),im=x.createImageData(it.w,it.h),s=(it.w+1)>>1;for(var y=0;y<it.h;y++)for(var X=0;X<it.w;X++){var v=it.b[y*s+(X>>1)],a=(X&1)?(v&15):(v>>4),o=(y*it.w+X)*4;im.data[o]=242;im.data[o+1]=245;im.data[o+2]=250;im.data[o+3]=a*17;}x.putImageData(im,0,0);' +
  'd.appendChild(c);var l=document.createElement("div");l.textContent=it.id;d.appendChild(l);g.appendChild(d);});</script></body></html>';
fs.writeFileSync(process.argv[2], html, "utf8");
console.log(items.length + " images → " + process.argv[2]);
