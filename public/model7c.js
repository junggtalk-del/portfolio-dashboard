(function (root) {
  "use strict";
  // ============================================================
  // /model7c — the public Model 7C signals page for phones (2026-12-21)
  // spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
  //
  // Anyone can open it: no password, no Privacy Lock, no menu. One GET /api/ohlc?mode=7c — the server works the signals
  // out (lib/public-7c-signals.js) and the CDN keeps the answer 15 minutes, so everyone sees the same thing.
  // The page reads as if the visitor followed the system all along: ลด 50% / ขาย = the system holds that stock.
  // Each signal has three lights, only that day's lit — 2026-12-23 (the user): the kind's own colour, deep on day 1 →
  // lightest on day 3 (ซื้อ / เติมกลับ green · ลด 50% orange · ขาย red). Each card shows ROC 63; the server orders each
  // group by it. A button opens the track record the server worked out (equal money in each stock, next close, 0.3% a
  // trade) against the same stocks held still and QQQ bought and held — spec 2026-12-23-model7c-roc-lights-track-design.md.
  // 2026-12-24 (m7-3 · spec 2026-12-24-model7c-qqqm-dd-design.md): the index is QQQM, named by the answer (track.bench —
  // an older answer without it measured QQQ and is labelled so) · each big % carries its DD (deepest fall) in brackets.
  // Never money: no ฿, no weights, no grades. ES5 only.
  // ============================================================

  var VERSION = "m7-4";
  var URL = "/api/ohlc?mode=7c";
  var STALE_MS = 30 * 60 * 1000;   // a tab left open: read again when it comes back after 30 minutes
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var KIND = {
    BUY: { group: "buy", chip: "ซื้อ", what: "ครบ 3 เงื่อนไข → ซื้อ" },
    TOPUP: { group: "buy", chip: "เติมกลับ", what: "เคยลดไว้ครึ่งหนึ่ง → ซื้อกลับให้เต็ม" },
    REDUCE: { group: "reduce", chip: "ลด 50%", what: "ระบบถืออยู่ → ขายครึ่งหนึ่ง" },
    SELL: { group: "sell", chip: "ขาย", what: "ระบบถืออยู่ → ขายทั้งหมด" }
  };
  var GROUPS = [{ key: "buy", title: "ซื้อ", sub: "เรียงตาม ROC63 มาก → น้อย (แรงส่งดีสุดก่อน)" },
    { key: "reduce", title: "ลด 50%", sub: "เรียงตาม ROC63 น้อย → มาก (อ่อนแรงสุดก่อน)" },
    { key: "sell", title: "ขาย", sub: "เรียงตาม ROC63 น้อย → มาก (อ่อนแรงสุดก่อน)" }];
  // m7-4 (2026-12-24 · the user: "ขอผลตอบแทนย้อนหลัง 2,3,4,5.10 ปี ด้วยสิ"): 2 · 3 · 4 · 5 · 10 ปี · each window names its own
  // index (period.bench — QQQ where QQQM had not begun yet) · a long window warns that today's list flatters it more
  var PERIODS = { "1m": "1 เดือน", "3m": "3 เดือน", "6m": "6 เดือน", "1y": "1 ปี", "2y": "2 ปี", "3y": "3 ปี", "4y": "4 ปี", "5y": "5 ปี", "10y": "10 ปี", live: "ตั้งแต่" };
  var LONG = { "2y": 1, "3y": 1, "4y": 1, "5y": 1, "10y": 1 };
  var DEFAULT_PERIOD = "1y";
  // the track record box: open or not, and which period — kept across a redraw (a click or a fresh read)
  var view = { open: false, key: DEFAULT_PERIOD };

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
  // 1892 → "1,892"
  function group(s) { return String(s).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  // a number in % → "+12.3%" / "−3.2%" (a real minus sign) / "0.0%" / "+1,892.6%"
  function signed(v) {
    var s = Math.abs(v).toFixed(1), parts = s.split(".");
    return (s === "0.0" ? "" : v > 0 ? "+" : "−") + group(parts[0]) + "." + parts[1] + "%";
  }
  function ratioPct(v) { return signed(v * 100); }
  function thDateY(d) { return isDay(d) ? thDate(d) + " " + (Number(d.slice(0, 4)) + 543) : ""; }

  function lightsHtml(day) {
    var out = '<span class="m7-lights" role="img" aria-label="วันที่ ' + day + ' จาก 3">';
    for (var i = 1; i <= 3; i++) out += '<i class="m7-l m7-l' + i + (i === day ? " m7-on" : "") + '"></i>';
    return out + "</span>";
  }
  function signalHtml(s) {
    var k = KIND[s.kind], px = usd(s.close);
    var roc = num(s.roc) ? '<span class="m7-roc ' + (s.roc >= 0 ? "m7-up" : "m7-down") + '">ROC63 ' + signed(s.roc) + "</span>" : "";
    return '<article class="m7-sig m7-k-' + k.group + (s.kind === "TOPUP" ? " m7-k-topup" : "") + '">' +
      '<div class="m7-sig-top"><span class="m7-chip">' + k.chip + '</span><span class="m7-tk">' + esc(s.ticker) + "</span>" + lightsHtml(s.day) + "</div>" +
      '<p class="m7-what">' + k.what + "</p>" +
      '<p class="m7-meta">' + (px ? "ราคาปิด " + px + " · " : "") + "สัญญาณวันที่ " + thDate(s.date) + roc + "</p></article>";
  }

  // ---- the track record (the server's answer.track)
  // only well-formed periods are drawn: a known key, dates, finite numbers, a curve of [date, sys, hold, qqq | null]
  function periodsOf(track) {
    if (!isObj(track)) return [];
    return list(track.periods).filter(function (p) {
      if (!isObj(p) || !PERIODS.hasOwnProperty(p.key) || !isDay(p.from) || !isDay(p.to)) return false;
      if (!num(p.sys) || !num(p.hold) || !num(p.ddSys) || !num(p.ddHold) || !num(p.trades) || !num(p.n)) return false;
      if (!(p.qqq === null || num(p.qqq)) || !(p.ddQqq === null || num(p.ddQqq))) return false;
      var c = list(p.curve);
      return c.length >= 1 && c.every(function (x) { return Array.isArray(x) && isDay(x[0]) && num(x[1]) && num(x[2]) && (x[3] === null || num(x[3])); });
    });
  }
  function pickPeriod(ps, key) {
    var i, fallback = null;
    for (i = 0; i < ps.length; i++) { if (ps[i].key === key) return ps[i]; if (ps[i].key === DEFAULT_PERIOD) fallback = ps[i]; }
    return fallback || ps[0];
  }
  function chipLabel(p) { return p.key === "live" ? "ตั้งแต่ " + thDate(p.from) : PERIODS[p.key]; }
  function cls(v) { return v > 0.0005 ? "m7-pos" : v < -0.0005 ? "m7-neg" : "m7-flat"; }
  // the chart's end labels carry the short Buddhist year once the two ends are in different years
  function axisDate(d, first, last) { return first.slice(0, 4) !== last.slice(0, 4) ? thDate(d) + " " + String(Number(d.slice(0, 4)) + 543).slice(2) : thDate(d); }
  // the index the server bought and held — named by the answer (track.bench, p7c-3 on); an answer from before that has no name
  // and measured QQQ, so it is labelled QQQ (never QQQM over a QQQ line)
  function benchOf(track) {
    return isObj(track) && typeof track.bench === "string" && /^[A-Z][A-Z0-9-]{0,9}$/.test(track.bench) ? track.bench : "QQQ";
  }
  // the window's own index (p7c-4 on: QQQ where QQQM had not begun at the window's start) — none / junk → the answer's
  function periodBench(track, p) {
    return isObj(p) && typeof p.bench === "string" && /^[A-Z][A-Z0-9-]{0,9}$/.test(p.bench) ? p.bench : benchOf(track);
  }
  // a big return with its deepest fall beside it in brackets — 2026-12-24 (the user): "dd … ทำเป็นวงเล็บข้างๆ ตัวเลข %"
  // (a missing dd → the % alone, never "DD 0.0%")
  function numHtml(v, dd) {
    return '<div class="m7-num"><b class="' + cls(v) + '">' + ratioPct(v) + "</b>" + (num(dd) ? '<span class="m7-dd">(DD ' + ratioPct(dd) + ")</span>" : "") + "</div>";
  }
  function chartHtml(curve, withQ, bench) {
    var W = 360, H = 170, L = 44, R = 8, T = 10, B = 22, ys = [0], i;
    for (i = 0; i < curve.length; i++) { ys.push(curve[i][1] - 1, curve[i][2] - 1); if (withQ) ys.push(curve[i][3] - 1); }
    var top = Math.max.apply(null, ys), low = Math.min.apply(null, ys), pad = (top - low) * 0.08 || 0.01;
    // a whole percent with a real minus sign and thousands separators: "+2,050%" · the left margin widens to the longest label
    // (m7-4: a 10-year line reached +2,050% — "+2,050%" did not fit in the old 44px)
    function pctTxt(n) { return (n > 0 ? "+" : "−") + group(Math.abs(n)) + "%"; }
    [top, low].forEach(function (v) { var n = Math.round(v * 100); if (n !== 0) L = Math.max(L, Math.ceil(10 + 6.5 * pctTxt(n).length)); });
    var lo = low - pad, hi = top + pad;
    function x(k) { return L + (W - L - R) * (curve.length > 1 ? k / (curve.length - 1) : 0); }
    function y(v) { return T + (H - T - B) * (1 - (v - lo) / (hi - lo)); }
    function line(ix, color, dash) {
      var pts = [];
      for (var k = 0; k < curve.length; k++) pts.push(x(k).toFixed(1) + "," + y(curve[k][ix] - 1).toFixed(1));
      return '<polyline fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linejoin="round"' + (dash ? ' stroke-dasharray="' + dash + '"' : "") + ' points="' + pts.join(" ") + '"/>';
    }
    var a = curve[0][0], z = curve[curve.length - 1][0];
    // the top / bottom label: the highest / lowest point any line reached (not the padded edge — there are no gridlines, a visitor reads
    // it as the high / low), level with that point, as a whole percent (one decimal did not fit at 390px); none when its text would
    // touch the 0% label's (compared where the text sits — baselines 13 apart for 11-unit type)
    function edge(v) {
      var n = Math.round(v * 100), at = y(v) + 4;
      if (n === 0 || Math.abs(at - (y(0) + 4)) < 13) return "";
      return '<text x="' + (L - 6) + '" y="' + at.toFixed(1) + '" fill="#8a93ad" font-size="11" text-anchor="end">' + pctTxt(n) + "</text>";
    }
    return '<svg class="m7-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="กราฟผลตอบแทน ทำตามระบบ เทียบถือเฉย ๆ' + (withQ ? " และ " + esc(bench) : "") + '">' +
      '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="rgba(255,255,255,.25)" stroke-width="1"/>' +
      '<text x="' + (L - 6) + '" y="' + (y(0) + 4).toFixed(1) + '" fill="#8a93ad" font-size="11" text-anchor="end">0%</text>' +
      edge(top) + edge(low) +
      '<text x="' + L + '" y="' + (H - 4) + '" fill="#8a93ad" font-size="11">' + axisDate(a, a, z) + "</text>" +
      '<text x="' + (W - R) + '" y="' + (H - 4) + '" fill="#8a93ad" font-size="11" text-anchor="end">' + axisDate(z, a, z) + "</text>" +
      line(2, "#8a93ad", "5 4") + (withQ ? line(3, "#fbbf24", "2 3") : "") + line(1, "#a5b4fc", "") + "</svg>";
  }
  function trackBody(track, p, ps) {
    var chips = '<div class="m7-chips" role="group" aria-label="ช่วงเวลา">' + ps.map(function (q) {
      return '<button type="button" data-m7="p:' + q.key + '" aria-pressed="' + (q.key === p.key) + '">' + chipLabel(q) + "</button>";
    }).join("") + "</div>";
    var fee = num(track.fee) ? (track.fee * 100).toFixed(1) : "0.3";
    var how = '<p class="m7-how">คิดแบบ: แบ่งเงินเท่ากันทุกตัว (ช่วงนี้ ' + p.n + " ตัว) · ซื้อขายที่ราคาปิดวันถัดไปหลังเกิดสัญญาณ · หักค่าธรรมเนียม " + fee +
      "% ต่อไม้ · เงินที่ว่างไม่มีดอกเบี้ย · วันแรกของช่วงเริ่มจากหุ้นที่ระบบถืออยู่วันนั้น<br>" +
      "ใช้รายชื่อหุ้นชุดปัจจุบันคิดย้อนหลัง ผลย้อนหลังจึงมักดูดีกว่าที่เกิดขึ้นจริง · ผลในอดีตไม่รับประกันอนาคต</p>";
    if (p.curve.length < 2) {
      return chips + '<p class="m7-empty">เริ่มนับจากราคาปิด ' + thDate(p.from) + " — ตัวเลขแรกขึ้นหลังตลาดปิดวันถัดไป แล้วยาวขึ้นเองทุกวัน</p>" + how;
    }
    var withQ = p.qqq !== null && p.curve.every(function (c) { return num(c[3]); });
    var held = num(track.held) && num(track.of) ? " · ตอนนี้ระบบถือ " + track.held + " จาก " + track.of + " ตัว" : "";
    var B0 = benchOf(track), B = periodBench(track, p);
    // the window measured on another index than the answer's (QQQ before QQQM began) says why
    var why = B !== B0 ? "<li>" + esc(B0) + " ยังไม่มีราคาตอนต้นช่วงนี้ จึงใช้ " + esc(B) + (B0 === "QQQM" && B === "QQQ" ? " ซึ่งตามดัชนี Nasdaq-100 ตัวเดียวกัน" : "") + "</li>" : "";
    // a long window: today's list (the stocks that already won) flatters it more the further back it goes · the stocks not yet
    // listed at its start are not counted
    var longNote = LONG[p.key] ? '<p class="m7-note m7-note-warn m7-long">ย้อนหลังยาว: รายชื่อหุ้นคือตัวที่ชนะมาแล้ววันนี้ ยิ่งย้อนนานตัวเลขยิ่งดูดีเกินจริง (โดยเฉพาะเส้นถือเฉย ๆ)' +
      (num(track.of) && p.n < track.of ? " · นับเฉพาะ " + p.n + " จาก " + track.of + " ตัวที่เข้าตลาดแล้วตอนต้นช่วง" : "") + "</p>" : "";
    return chips +
      '<div class="m7-big"><div class="m7-big-sys"><small>ทำตามระบบ</small>' + numHtml(p.sys, p.ddSys) + "</div>" +
      "<div><small>ถือเฉย ๆ (หุ้นชุดเดียวกัน)</small>" + numHtml(p.hold, p.ddHold) + "</div>" +
      "<div><small>" + esc(B) + " ซื้อแล้วถือ</small>" + (withQ ? numHtml(p.qqq, p.ddQqq) : '<b class="m7-flat m7-na">ไม่มีข้อมูล</b>') + "</div></div>" +
      longNote + chartHtml(p.curve, withQ, B) +
      '<div class="m7-keyrow"><span><i class="m7-key-sys"></i>ทำตามระบบ</span><span><i class="m7-key-hold"></i>ถือเฉย ๆ</span>' + (withQ ? '<span><i class="m7-key-q"></i>' + esc(B) + "</span>" : "") + "</div>" +
      '<ul class="m7-facts"><li>ช่วง ' + thDateY(p.from) + " → " + thDateY(p.to) + "</li>" + why +
      "<li>DD = ลดลงหนักสุดระหว่างทาง วัดจากจุดสูงสุดก่อนหน้า</li>" +
      "<li>ซื้อขาย <b>" + p.trades + "</b> ไม้" + held + "</li></ul>" + how;
  }
  function trackHtml(track, v) {
    var ps = periodsOf(track);
    if (!ps.length) return "";
    var p = pickPeriod(ps, v.key);
    return '<button type="button" class="m7-trk-btn" data-m7="trk" aria-expanded="' + (v.open ? "true" : "false") + '" aria-controls="m7Trk">' +
      (v.open ? "ซ่อนผลตอบแทนย้อนหลัง" : "📈 ดูผลตอบแทนย้อนหลังของระบบ") + "</button>" +
      '<section class="m7-trk" id="m7Trk"' + (v.open ? "" : " hidden") + '><h2 class="m7-trk-h">ผลตอบแทนถ้าเข้า-ออกตามระบบ</h2>' + (v.open ? trackBody(track, p, ps) : "") + "</section>";
  }
  function note(cls, label, names) { return names.length ? '<p class="m7-note ' + cls + '">' + label + ": " + names.map(esc).join(", ") + "</p>" : ""; }

  // the answer of GET /api/ohlc?mode=7c (+ the track box's view { open, key }, default the page's own) → the page (pure)
  function html(data, v) {
    data = isObj(data) ? data : {};
    v = isObj(v) ? v : view;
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
      out += '<section class="m7-group m7-g-' + g.key + '"><h2 class="m7-gh">' + g.title + " (" + mine.length + ')</h2><p class="m7-gsub">' + g.sub + "</p>" +
        mine.map(signalHtml).join("") + "</section>";
    });
    out += note("m7-note-warn", "ดึงราคาไม่ได้", tickers(data.failed)) + note("m7-note-warn", "ราคาไม่อัปเดต", tickers(data.stale)) +
      note("m7-note-quiet", "ข้อมูลยังไม่ถึง 200 วัน", tickers(data.short));
    out += trackHtml(data.track, v);
    var quiet = tickers(data.quiet);
    if (quiet.length) {
      out += '<details class="m7-quiet"><summary>อีก ' + quiet.length + " ตัวไม่มีสัญญาณใหม่</summary><p>" + quiet.map(esc).join(" · ") + "</p></details>";
    }
    return out + footHtml();
  }
  function lightsLegend() {
    // each kind's three shades beside its name, a pair never split across lines
    function shades(cls) { return '<span class="m7-lights ' + cls + '" aria-hidden="true"><i class="m7-l m7-l1"></i><i class="m7-l m7-l2"></i><i class="m7-l m7-l3"></i></span>'; }
    return '<span class="m7-legend-h">ไฟบอกวันของสัญญาณ: ดวงเข้ม = วันแรก → ดวงอ่อน = วันที่ 3</span>' +
      '<span class="m7-key">' + shades("m7-lg") + "ซื้อ / เติมกลับ</span>" +
      '<span class="m7-key">' + shades("m7-lo") + "ลด 50%</span>" +
      '<span class="m7-key">' + shades("m7-lr") + "ขาย</span>";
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
  var loadedAt = 0, busy = null, lastData = null;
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
      lastData = data;
      box.innerHTML = html(data);
      loadedAt = Date.now();
    }).then(null, function () {
      box.innerHTML = errorHtml();
    }).then(function () { busy = null; });
    return busy;
  }
  // the track box's button (data-m7="trk") opens / closes it · a period button (data-m7="p:1y") picks a period the answer
  // has — the page is drawn again from the answer it already holds, and the pressed button keeps the focus
  function onTrack(box, t) {
    var b = t && t.closest ? t.closest("[data-m7]") : t;
    var v = b && b.getAttribute ? b.getAttribute("data-m7") : null;
    if (!v || !lastData) return;
    if (v === "trk") view.open = !view.open;
    else if (v.indexOf("p:") === 0) {
      var k = v.slice(2), has = periodsOf(lastData.track).some(function (p) { return p.key === k; });
      if (!has) return;
      view.key = k;
    } else return;
    box.innerHTML = html(lastData);
    if (box.querySelector) { var again = box.querySelector('[data-m7="' + v + '"]'); if (again && again.focus) again.focus(); }
  }
  function wire() {
    var box = el(), d = root.document;
    if (box && box.addEventListener) {
      box.addEventListener("click", function (e) {
        var t = e && e.target;
        if (t && t.className && String(t.className).indexOf("m7-retry") >= 0) { boot(); return; }
        onTrack(box, t);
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
