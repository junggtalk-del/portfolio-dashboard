(function (root) {
  "use strict";
  // ============================================================
  // /model8 — the public Model 8 signals page for phones (2026-12-29)
  // spec: docs/superpowers/specs/2026-12-29-model8-design.md (§ /model8) · plan Task 10
  //
  // /model7c's page (model7c.js) with Model 8's rules: anyone can open it — no password, no Privacy Lock, no menu. One
  // GET /api/ohlc?mode=8 — the server works the signals out (lib/public-8-signals.js) and the CDN keeps the answer 15
  // minutes. The page reads as if the visitor followed the system all along: ลด 50% / ขาย = the system holds that stock.
  // Model 8 adds the half lot: a stock whose half condition is met says only "เข้าเงื่อนไข ซื้อครึ่งไม้" (the user:
  // "ก็๋ให้บอกไปว่าเข้าเงื่อนไข ซื้อครึ่งไม้ ก็แค่นั้นเอง") · a half lot whose EMA turned down says ขายครึ่งไม้.
  // Each signal has three day-lights, only that day's lit, in its group's colour (ซื้อ green · ลด 50% orange · ขาย red).
  // No returns box (not asked). Never money: no baht sign, no weights, no grades. ES5 only.
  // ============================================================

  var VERSION = "m8-2";
  var URL = "/api/ohlc?mode=8";
  var STALE_MS = 30 * 60 * 1000;   // a tab left open: read again when it comes back after 30 minutes
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var KIND = {
    BUY: { group: "buy", chip: "ซื้อ", what: "ครบ 3 เงื่อนไข → ซื้อ" },
    TOPUP: { group: "buy", chip: "เติมกลับ", what: "เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม" },
    HALF: { group: "buy", chip: "ซื้อครึ่งไม้", what: "เข้าเงื่อนไข ซื้อครึ่งไม้" },
    REDUCE: { group: "reduce", chip: "ลด 50%", what: "ระบบถืออยู่ → ขายครึ่งหนึ่ง" },
    SELL: { group: "sell", chip: "ขาย", what: "ระบบถืออยู่ → ขายทั้งหมด" },
    HALFSELL: { group: "sell", chip: "ขาย · ครึ่งไม้", what: "ครึ่งไม้: EMA12 ลงมาใต้ EMA26 ก่อนครบ 3 ข้อ → ขายทั้งหมด" }
  };
  // a kind drawn apart inside its group's colours (an extra class on the card)
  var KIND_CLASS = { TOPUP: " m8-k-topup", HALF: " m8-k-half", HALFSELL: " m8-k-halfsell" };
  var GROUPS = [{ key: "buy", title: "ซื้อ", sub: "เรียงตาม ROC63 มาก → น้อย (แรงส่งดีสุดก่อน)" },
    { key: "reduce", title: "ลด 50%", sub: "เรียงตาม ROC63 น้อย → มาก (อ่อนแรงสุดก่อน)" },
    { key: "sell", title: "ขาย", sub: "เรียงตาม ROC63 น้อย → มาก (อ่อนแรงสุดก่อน)" }];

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
  function num(v) { return typeof v === "number" && isFinite(v); }
  function group(s) { return String(s).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  // a number in % → "+12.3%" / "−3.2%" (a real minus sign) / "0.0%"
  function signed(v) {
    var s = Math.abs(v).toFixed(1), parts = s.split(".");
    return (s === "0.0" ? "" : v > 0 ? "+" : "−") + group(parts[0]) + "." + parts[1] + "%";
  }

  function lightsHtml(day) {
    var out = '<span class="m8-lights" role="img" aria-label="วันที่ ' + day + ' จาก 3">';
    for (var i = 1; i <= 3; i++) out += '<i class="m8-l m8-l' + i + (i === day ? " m8-on" : "") + '"></i>';
    return out + "</span>";
  }
  function signalHtml(s) {
    var k = KIND[s.kind], px = usd(s.close);
    var roc = num(s.roc) ? '<span class="m8-roc ' + (s.roc >= 0 ? "m8-up" : "m8-down") + '">ROC63 ' + signed(s.roc) + "</span>" : "";
    return '<article class="m8-sig m8-k-' + k.group + (KIND_CLASS[s.kind] || "") + '">' +
      '<div class="m8-sig-top"><span class="m8-chip">' + k.chip + '</span><span class="m8-tk">' + esc(s.ticker) + "</span>" + lightsHtml(s.day) + "</div>" +
      '<p class="m8-what">' + k.what + "</p>" +
      '<p class="m8-meta">' + (px ? "ราคาปิด " + px + " · " : "") + "สัญญาณวันที่ " + thDate(s.date) + roc + "</p></article>";
  }
  function note(cls, label, names) { return names.length ? '<p class="m8-note ' + cls + '">' + label + ": " + names.map(esc).join(", ") + "</p>" : ""; }

  // the answer of GET /api/ohlc?mode=8 → the page (pure)
  function html(data) {
    data = isObj(data) ? data : {};
    var sigs = list(data.signals).filter(function (s) {
      return isObj(s) && KIND[s.kind] && typeof s.ticker === "string" && s.ticker && typeof s.day === "number" && s.day >= 1 && s.day <= 3 && isDay(s.date);
    });
    var asOf = isDay(data.asOf) ? data.asOf : null, at = thTime(data.computedAt);
    var out = '<header class="m8-top"><h1 class="m8-title">สัญญาณ Model 8</h1>' +
      '<p class="m8-status">' + (asOf ? "ราคาปิด " + thDate(asOf) : "ยังไม่มีราคาปิด") + (at ? " · คำนวณเมื่อ " + at : "") + "</p>" +
      '<p class="m8-reads">EMA 12/26 · SMA 225 · ROC 63</p>' +
      '<p class="m8-legend">' + lightsLegend() + "</p></header>";
    if (!(typeof data.count === "number" && data.count > 0)) {
      return out + '<p class="m8-note m8-note-quiet">ยังไม่มีรายชื่อหุ้น</p>' + footHtml();
    }
    // QQQ never came: the half lot cannot be told (an older answer without the key says nothing)
    if (data.qqqOk === false) out += '<p class="m8-note m8-note-warn">ดึงราคา QQQ ไม่ได้ — ยังบอกสัญญาณครึ่งไม้ไม่ได้</p>';
    // some prices never came: "no signal" is only true of the stocks that were fetched
    if (!sigs.length) out += '<p class="m8-note m8-note-quiet">' + (tickers(data.failed).length ? "ไม่มีสัญญาณใหม่ในหุ้นที่ดึงราคาได้" : "วันนี้ไม่มีสัญญาณใหม่") + "</p>";
    GROUPS.forEach(function (g) {
      var mine = sigs.filter(function (s) { return KIND[s.kind].group === g.key; });
      if (!mine.length) return;
      out += '<section class="m8-group m8-g-' + g.key + '"><h2 class="m8-gh">' + g.title + " (" + mine.length + ')</h2><p class="m8-gsub">' + g.sub + "</p>" +
        mine.map(signalHtml).join("") + "</section>";
    });
    out += note("m8-note-warn", "ดึงราคาไม่ได้", tickers(data.failed)) + note("m8-note-warn", "ราคาไม่อัปเดต", tickers(data.stale)) +
      note("m8-note-quiet", "ข้อมูลยังไม่ถึง 225 วัน", tickers(data.short));
    var quiet = tickers(data.quiet);
    if (quiet.length) {
      out += '<details class="m8-quiet"><summary>อีก ' + quiet.length + " ตัวไม่มีสัญญาณใหม่</summary><p>" + quiet.map(esc).join(" · ") + "</p></details>";
    }
    return out + footHtml();
  }
  function lightsLegend() {
    // each group's three shades beside its name, a pair never split across lines
    function shades(cls) { return '<span class="m8-lights ' + cls + '" aria-hidden="true"><i class="m8-l m8-l1"></i><i class="m8-l m8-l2"></i><i class="m8-l m8-l3"></i></span>'; }
    return '<span class="m8-legend-h">ไฟบอกวันของสัญญาณ: ดวงเข้ม = วันแรก → ดวงอ่อน = วันที่ 3</span>' +
      '<span class="m8-key">' + shades("m8-lg") + "ซื้อ / เติมกลับ / ซื้อครึ่งไม้</span>" +
      '<span class="m8-key">' + shades("m8-lo") + "ลด 50%</span>" +
      '<span class="m8-key">' + shades("m8-lr") + "ขาย / ขาย · ครึ่งไม้</span>";
  }
  function footHtml() {
    return '<footer class="m8-foot"><details><summary>กติกา Model 8</summary>' +
      "<p><b>ซื้อ</b> = ราคาปิดเหนือเส้นเฉลี่ย 225 วัน (SMA 225) · EMA12 อยู่เหนือ EMA26 · ราคาสูงกว่า 63 วันก่อน (ครบทั้ง 3 ข้อ)</p>" +
      "<p><b>ซื้อครึ่งไม้</b> = EMA12 เพิ่งตัดขึ้นเหนือ EMA26 แต่ยังไม่ครบ 3 ข้อ และวันที่ตัดขึ้น QQQ ปิดไม่ต่ำกว่าเส้นเฉลี่ย 150 วัน — ครบ 3 ข้อทีหลัง = ซื้อให้เต็ม</p>" +
      "<p><b>ขาย · ครึ่งไม้</b> = EMA12 กลับลงมาอยู่ใต้ EMA26 ก่อนครบ 3 ข้อ ขณะราคายังเหนือ SMA225 — ขายไม้ครึ่งนั้นทั้งหมด (ราคาต่ำกว่า SMA225 ด้วย = ขาย)</p>" +
      "<p><b>ลด 50%</b> = EMA12 ลงมาอยู่ใต้ EMA26 ทั้งที่ราคายังเหนือเส้นเฉลี่ย 225 วัน — ขายครึ่งหนึ่ง ถ้ากลับมาครบ 3 ข้อ = เติมกลับ</p>" +
      "<p><b>ขาย</b> = ราคาปิดต่ำกว่าเส้นเฉลี่ย 225 วัน — ขายทั้งหมด</p>" +
      "<p>หน้านี้ถือว่าเล่นตามระบบมาตลอด: ลด 50% หรือขาย จะขึ้นเฉพาะหุ้นที่ระบบซื้อไว้แล้ว · สัญญาณอยู่ 3 วันทำการ · ใช้ราคาปิดที่ปิดจริงแล้วเท่านั้น</p>" +
      '</details><p class="m8-disc">ข้อมูลจากระบบอัตโนมัติ ไม่ใช่คำแนะนำการลงทุน</p></footer>';
  }
  function errorHtml() {
    return '<header class="m8-top"><h1 class="m8-title">สัญญาณ Model 8</h1></header>' +
      '<p class="m8-note m8-note-warn">โหลดสัญญาณไม่ได้ — ลองอีกครั้ง</p><button type="button" class="m8-retry">ลองอีกครั้ง</button>' + footHtml();
  }

  // ---- the page
  var loadedAt = 0, busy = null;
  function el() { return root.document && root.document.getElementById("m8Root"); }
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
        if (t && t.className && String(t.className).indexOf("m8-retry") >= 0) boot();
      });
    }
    if (d && d.addEventListener) {
      d.addEventListener("visibilitychange", function () { if (d.visibilityState === "visible" && loadedAt && Date.now() - loadedAt > STALE_MS) boot(); });
    }
  }

  var Model8 = { VERSION: VERSION, URL: URL, html: html, boot: boot };
  root.Model8 = Model8;
  if (root.document && root.document.getElementById && root.document.getElementById("m8Root") && root.fetch) { wire(); boot(); }
})(typeof window !== "undefined" ? window : this);
