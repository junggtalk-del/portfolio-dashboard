(function (root) {
  "use strict";
  // ============================================================
  // /model7c — the public Model 7C signals page for phones (2026-12-21)
  // spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
  //
  // Anyone can open it: no password, no Privacy Lock, no menu. One GET /api/ohlc?mode=7c — the server works the signals
  // out (lib/public-7c-signals.js) and the CDN keeps the answer 15 minutes, so everyone sees the same thing.
  // The page reads as if the visitor followed the system all along: ลด 50% / ขาย = the system holds that stock.
  // Each signal has three lights — day 1 green · day 2 orange · day 3 yellow — only that day's is lit (the user's call).
  // Never money: no ฿, no weights, no grades. ES5 only.
  // ============================================================

  var VERSION = "m7-1";
  var URL = "/api/ohlc?mode=7c";
  var STALE_MS = 30 * 60 * 1000;   // a tab left open: read again when it comes back after 30 minutes
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var KIND = {
    BUY: { group: "buy", chip: "ซื้อ", what: "ครบ 3 เงื่อนไข → ซื้อ" },
    TOPUP: { group: "buy", chip: "เติมกลับ", what: "เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม" },
    REDUCE: { group: "reduce", chip: "ลด 50%", what: "ระบบถืออยู่ → ขายครึ่งหนึ่ง" },
    SELL: { group: "sell", chip: "ขาย", what: "ระบบถืออยู่ → ขายทั้งหมด" }
  };
  var GROUPS = [{ key: "buy", title: "ซื้อ" }, { key: "reduce", title: "ลด 50%" }, { key: "sell", title: "ขาย" }];

  function isObj(v) { return !!v && typeof v === "object"; }
  function list(v) { return Array.isArray(v) ? v : []; }
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function isDay(d) { return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(Date.parse(d + "T00:00:00Z")); }
  function thDate(d) { return isDay(d) ? Number(d.slice(8, 10)) + " " + MO[Number(d.slice(5, 7)) - 1] : ""; }
  // an ISO time → "19 ธ.ค. 10:02 น." in Bangkok (UTC+7, no daylight saving)
  function thTime(iso) {
    var t = typeof iso === "string" ? Date.parse(iso) : NaN;
    if (!isFinite(t)) return "";
    var b = new Date(t + 7 * 3600e3), hh = b.getUTCHours(), mm = b.getUTCMinutes();
    return b.getUTCDate() + " " + MO[b.getUTCMonth()] + " " + (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm + " น.";
  }
  function usd(v) {
    if (typeof v !== "number" || !isFinite(v) || v <= 0) return "";
    var s = v.toFixed(2).split("."), i = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return "$" + i + "." + s[1];
  }
  function tickers(v) { return list(v).filter(function (x) { return typeof x === "string" && x; }); }

  function lightsHtml(day) {
    var out = '<span class="m7-lights" role="img" aria-label="วันที่ ' + day + ' จาก 3">';
    for (var i = 1; i <= 3; i++) out += '<i class="m7-l m7-l' + i + (i === day ? " m7-on" : "") + '"></i>';
    return out + "</span>";
  }
  function signalHtml(s) {
    var k = KIND[s.kind], px = usd(s.close);
    return '<article class="m7-sig m7-k-' + k.group + (s.kind === "TOPUP" ? " m7-k-topup" : "") + '">' +
      '<div class="m7-sig-top"><span class="m7-chip">' + k.chip + '</span><span class="m7-tk">' + esc(s.ticker) + "</span>" + lightsHtml(s.day) + "</div>" +
      '<p class="m7-what">' + k.what + "</p>" +
      '<p class="m7-meta">' + (px ? "ราคาปิด " + px + " · " : "") + "สัญญาณวันที่ " + thDate(s.date) + "</p></article>";
  }
  function note(cls, label, names) { return names.length ? '<p class="m7-note ' + cls + '">' + label + ": " + names.map(esc).join(", ") + "</p>" : ""; }

  // the answer of GET /api/ohlc?mode=7c → the page (pure)
  function html(data) {
    data = isObj(data) ? data : {};
    var sigs = list(data.signals).filter(function (s) {
      return isObj(s) && KIND[s.kind] && typeof s.ticker === "string" && s.ticker && typeof s.day === "number" && s.day >= 1 && s.day <= 3 && isDay(s.date);
    });
    var asOf = isDay(data.asOf) ? data.asOf : null, at = thTime(data.computedAt);
    var out = '<header class="m7-top"><h1 class="m7-title">สัญญาณ Model 7C</h1>' +
      '<p class="m7-status">' + (asOf ? "ราคาปิด " + thDate(asOf) : "ยังไม่มีราคาปิด") + (at ? " · คำนวณเมื่อ " + at : "") + "</p>" +
      '<p class="m7-legend">' + lightsLegend() + "</p></header>";
    if (!(typeof data.count === "number" && data.count > 0)) {
      return out + '<p class="m7-note m7-note-quiet">ยังไม่มีรายชื่อหุ้น</p>' + footHtml();
    }
    // some prices never came: "no signal" is only true of the stocks that were fetched
    if (!sigs.length) out += '<p class="m7-note m7-note-quiet">' + (tickers(data.failed).length ? "ไม่มีสัญญาณใหม่ในหุ้นที่ดึงราคาได้" : "วันนี้ไม่มีสัญญาณใหม่") + "</p>";
    GROUPS.forEach(function (g) {
      var mine = sigs.filter(function (s) { return KIND[s.kind].group === g.key; });
      if (!mine.length) return;
      out += '<section class="m7-group m7-g-' + g.key + '"><h2 class="m7-gh">' + g.title + " (" + mine.length + ")</h2>" + mine.map(signalHtml).join("") + "</section>";
    });
    out += note("m7-note-warn", "ดึงราคาไม่ได้", tickers(data.failed)) + note("m7-note-warn", "ราคาไม่อัปเดต", tickers(data.stale)) +
      note("m7-note-quiet", "ข้อมูลยังไม่ถึง 200 วัน", tickers(data.short));
    var quiet = tickers(data.quiet);
    if (quiet.length) {
      out += '<details class="m7-quiet"><summary>อีก ' + quiet.length + " ตัวไม่มีสัญญาณใหม่</summary><p>" + quiet.map(esc).join(" · ") + "</p></details>";
    }
    return out + footHtml();
  }
  function lightsLegend() {
    // each light beside its own day, a pair never split across lines
    return '<span class="m7-key">ไฟบอกวันของสัญญาณ</span>' +
      '<span class="m7-key"><i class="m7-l m7-l1 m7-on" aria-hidden="true"></i>เขียว = วันแรก</span>' +
      '<span class="m7-key"><i class="m7-l m7-l2 m7-on" aria-hidden="true"></i>ส้ม = วันที่ 2</span>' +
      '<span class="m7-key"><i class="m7-l m7-l3 m7-on" aria-hidden="true"></i>เหลือง = วันที่ 3</span>';
  }
  function footHtml() {
    return '<footer class="m7-foot"><details><summary>กติกา Model 7C</summary>' +
      "<p><b>ซื้อ</b> = ราคาปิดเหนือเส้นเฉลี่ย 200 วัน (SMA200) · EMA12 อยู่เหนือ EMA26 · ราคาสูงกว่า 63 วันก่อน (ครบทั้ง 3 ข้อ)</p>" +
      "<p><b>ลด 50%</b> = EMA12 ลงมาอยู่ใต้ EMA26 ทั้งที่ราคายังเหนือเส้นเฉลี่ย 200 วัน — ขายครึ่งหนึ่ง ถ้ากลับมาครบ 3 ข้อ = เติมกลับ</p>" +
      "<p><b>ขาย</b> = ราคาปิดต่ำกว่าเส้นเฉลี่ย 200 วัน — ขายทั้งหมด</p>" +
      "<p>หน้านี้ถือว่าเล่นตามระบบมาตลอด: ลด 50% หรือขาย จะขึ้นเฉพาะหุ้นที่ระบบซื้อไว้แล้ว · สัญญาณอยู่ 3 วันทำการ · ใช้ราคาปิดที่ปิดจริงแล้วเท่านั้น</p>" +
      '</details><p class="m7-disc">ข้อมูลจากระบบอัตโนมัติ ไม่ใช่คำแนะนำการลงทุน</p></footer>';
  }
  function errorHtml() {
    return '<header class="m7-top"><h1 class="m7-title">สัญญาณ Model 7C</h1></header>' +
      '<p class="m7-note m7-note-warn">โหลดสัญญาณไม่ได้ — ลองอีกครั้ง</p><button type="button" class="m7-retry">ลองอีกครั้ง</button>' + footHtml();
  }

  // ---- the page
  var loadedAt = 0, busy = null;
  function el() { return root.document && root.document.getElementById("m7Root"); }
  function boot() {
    var box = el();
    if (!box) return Promise.resolve();
    if (busy) return busy;
    busy = root.fetch(URL, { method: "GET" }).then(function (r) {
      if (!r || !r.ok) throw new Error("HTTP " + (r && r.status));
      return r.json();
    }).then(function (data) {
      if (!isObj(data) || data.ok !== true) throw new Error("bad answer");
      box.innerHTML = html(data);
      loadedAt = Date.now();
    }).then(null, function () {
      box.innerHTML = errorHtml();
    }).then(function () { busy = null; });
    return busy;
  }
  function wire() {
    var box = el(), d = root.document;
    if (box && box.addEventListener) {
      box.addEventListener("click", function (e) {
        var t = e && e.target;
        if (t && t.className && String(t.className).indexOf("m7-retry") >= 0) boot();
      });
    }
    if (d && d.addEventListener) {
      d.addEventListener("visibilitychange", function () { if (d.visibilityState === "visible" && loadedAt && Date.now() - loadedAt > STALE_MS) boot(); });
    }
  }

  var Model7c = { VERSION: VERSION, URL: URL, html: html, boot: boot };
  root.Model7c = Model7c;
  if (root.document && root.document.getElementById && root.document.getElementById("m7Root") && root.fetch) { wire(); boot(); }
})(typeof window !== "undefined" ? window : this);
