(function () {
  "use strict";
  // ============================================================
  // Nasdaq Trend (/nasdaq-trend) — 2026-11-29 · replaces Adaptive Position in the menu.
  // The user follows trends and decides alone: every indicator is a HISTORY LINE, nothing tells them what to do —
  // no score, no state word, no "should hold", no comparison with their portfolio (removed by the user 2026-11-29).
  //   1) NDX + its 50/200-day lines (red = days NDX closed under the 200-day) + a 2-row strip: above 200 · above 50
  //   2) fear: VXN · VIX · VVIX · VIX÷VIX3M · equity Put/Call (5-day thick + daily faint) — a click opens NDX on top
  //      and that indicator below on ONE time axis, with a crosshair reading both values of a day
  // Data: Yahoo closes through /api/ohlc (CDN 5 min) · CBOE put/call through /api/market-risk?mode=pc&m=YYYY-MM.
  // Engine: window.NasdaqTrend (nasdaq-trend-engine.js). Colours live in nasdaq-trend.css (dark + light themes).
  // ============================================================
  var NT = window.NasdaqTrend;
  var SYMS = [["ndx", "^NDX"], ["vix", "^VIX"], ["vxn", "^VXN"], ["vvix", "^VVIX"], ["vix3m", "^VIX3M"]];
  var DAYS = 1150;           // ~3.1 years: the 200-day line exists across the whole 2-year view
  var PC_MONTHS = 25;        // 2 years + this month of put/call
  var RANGES = [[63, "3 เดือน"], [126, "6 เดือน"], [252, "1 ปี"], [504, "2 ปี"]];
  var STORE = "ntRange_v1";  // the viewer's last range (a convenience only)
  // row = [date, ndx, ma50, ma200, vix, vxn, vvix, term, pcDay, pc5]
  var FEAR = {
    vxn: { name: "VXN", what: "ความกลัวฝั่ง Nasdaq", i: 5, refs: [25, 35], dp: 1 },
    vix: { name: "VIX", what: "ความกลัวตลาดรวม", i: 4, refs: [20, 30], dp: 1 },
    vvix: { name: "VVIX", what: "ความผันผวนของ VIX", i: 6, refs: [100, 120], dp: 0 },
    term: { name: "VIX ÷ VIX3M", what: "เกิน 1 = กลัวระยะสั้นมากกว่าระยะยาว", i: 7, refs: [1], dp: 2 },
    pc: { name: "Put/Call", what: "Equity · เส้นหนา = เฉลี่ย 5 วัน · เส้นจาง = รายวัน", i: 9, refs: [0.5, 0.7], dp: 2, faint: 8 }
  };
  var ORDER = ["vxn", "vix", "vvix", "term", "pc"];
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var state = { rows: null, n: 252, cmpKey: null, cmpN: 252 };

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function thShort(d) { var p = d.split("-"); return (+p[2]) + " " + MO[+p[1] - 1] + " " + String(+p[0] + 543).slice(2); }
  function thLong(d) { var p = d.split("-"); return (+p[2]) + " " + MO[+p[1] - 1] + " " + (+p[0] + 543); }
  function num(v, dp) { return Number(v).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }); }
  function rangeRows(rows, n) { return rows.slice(-n); }
  function savedN() {
    try { var v = Number(window.localStorage && window.localStorage.getItem(STORE)); if (RANGES.some(function (r) { return r[0] === v; })) return v; } catch (e) { /* private window */ }
    return 252;
  }
  function saveN(n) { try { if (window.localStorage) window.localStorage.setItem(STORE, String(n)); } catch (e) { /* ignore */ } }

  // ---------------------------------------------------------------- svg pieces (strings; colours by class)
  // a vertical scale over the given row indexes (+ reference levels) · null when nothing to draw
  function scale(rows, idxs, refs, top, h, L, iw) {
    var lo = Infinity, hi = -Infinity, n = rows.length;
    rows.forEach(function (r) { idxs.forEach(function (i) { var v = r[i]; if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } }); });
    if (lo === Infinity) return null;
    (refs || []).forEach(function (v) { if (v < lo) lo = v; if (v > hi) hi = v; });
    var pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.02 || 1; lo -= pad; hi += pad;
    return { X: function (i) { return L + (n < 2 ? 0 : i / (n - 1)) * iw; }, Y: function (v) { return top + (1 - (v - lo) / (hi - lo)) * h; } };
  }
  // a line that breaks where data is missing (never joins across a gap)
  function path(rows, idx, sc, cls) {
    var d = "", pen = false;
    rows.forEach(function (r, i) {
      var v = r[idx];
      if (v == null) { pen = false; return; }
      d += (pen ? "L" : "M") + sc.X(i).toFixed(1) + "," + sc.Y(v).toFixed(1);
      pen = true;
    });
    return d ? '<path class="nt-s-' + cls + '" d="' + d + '"/>' : "";
  }
  // red runs where NDX closed under its 200-day line
  function shades(rows, sc, top, h) {
    var out = "", start = -1;
    function close(end) { var x0 = sc.X(Math.max(0, start - 0.5)), x1 = sc.X(Math.min(rows.length - 1, end + 0.5)); out += '<rect class="nt-shade" x="' + x0.toFixed(1) + '" y="' + top + '" width="' + Math.max(1, x1 - x0).toFixed(1) + '" height="' + h + '"/>'; }
    rows.forEach(function (r, i) {
      var below = r[3] != null && r[1] < r[3];
      if (below && start < 0) start = i;
      if (!below && start >= 0) { close(i - 1); start = -1; }
    });
    if (start >= 0) close(rows.length - 1);
    return out;
  }
  function refLines(refs, sc, L, iw) {
    return (refs || []).map(function (v) {
      var y = sc.Y(v).toFixed(1);
      return '<line class="nt-ref" x1="' + L + '" x2="' + (L + iw) + '" y1="' + y + '" y2="' + y + '"/><text class="nt-ref-t" x="' + (L + iw + 4) + '" y="' + (+y + 4) + '">' + v + "</text>";
    }).join("");
  }
  function endLabel(rows, idx, sc, cls, f) {
    for (var k = rows.length - 1; k >= 0; k--) if (rows[k][idx] != null) break;
    if (k < 0) return "";
    var x = sc.X(k), y = sc.Y(rows[k][idx]);
    return '<circle class="nt-dot-' + cls + '" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.5"/><text class="nt-end nt-end-' + cls + '" x="' + (x + 6).toFixed(1) + '" y="' + (y - 6).toFixed(1) + '">' + esc(f(rows[k][idx])) + "</text>";
  }
  function xLabels(rows, sc, y) {
    var n = rows.length;
    return [0, Math.floor(n / 2), n - 1].map(function (i, j) {
      return '<text class="nt-x" x="' + sc.X(i).toFixed(1) + '" y="' + y + '" text-anchor="' + (j === 0 ? "start" : j === 2 ? "end" : "middle") + '">' + thShort(rows[i][0]) + "</text>";
    }).join("");
  }
  function noData(W, H) { return '<svg viewBox="0 0 ' + W + " " + H + '" class="nt-svg"><text class="nt-empty" x="' + W / 2 + '" y="' + H / 2 + '" text-anchor="middle">ไม่มีข้อมูล</text></svg>'; }

  function ndxSvg(rows) {
    var W = 960, H = 260, L = 6, iw = W - L - 64, T = 8, ih = H - T - 22, sc = scale(rows, [1, 2, 3], null, T, ih, L, iw);
    if (!sc) return noData(W, H);
    return '<svg id="ntNdx" class="nt-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="กราฟ NDX กับเส้น 50 วันและ 200 วัน">' +
      shades(rows, sc, T, ih) + path(rows, 3, sc, "m200") + path(rows, 2, sc, "m50") + path(rows, 1, sc, "ndx") +
      endLabel(rows, 1, sc, "ndx", function (v) { return num(v, 0); }) + xLabels(rows, sc, H - 5) + "</svg>";
  }
  // 2 rows · one cell per day merged into runs: up = above the line · dn = under · na = no line yet. Each row spans the
  // chart's own plot width (labels sit above the rows), so a day in the strip sits right under that day on the chart.
  function stripSvg(rows) {
    var W = 960, L = 6, iw = W - L - 64, rh = 12, lh = 15, gap = 6, n = rows.length;
    var X = function (i) { return L + (n < 2 ? 0 : i / (n - 1)) * iw; };
    var defs = [["NDX เหนือเส้น 200 วัน", 3], ["NDX เหนือเส้น 50 วัน", 2]];
    var s = '<svg class="nt-svg" viewBox="0 0 ' + W + " " + (defs.length * (lh + rh + gap)) + '" role="img" aria-label="แถบ NDX อยู่เหนือหรือใต้เส้นในแต่ละวัน">';
    defs.forEach(function (d, ri) {
      var y = ri * (lh + rh + gap) + lh, cells = "", start = 0, cur = null;
      function stateOf(r) { return r[d[1]] == null ? "na" : r[1] > r[d[1]] ? "up" : "dn"; }
      function flush(end) {
        if (cur == null) return;
        var x0 = X(Math.max(0, start - 0.5)), x1 = X(Math.min(n - 1, end + 0.5));
        cells += '<rect class="nt-c-' + cur + '" data-r="' + ri + '" x="' + x0.toFixed(1) + '" y="' + y + '" width="' + Math.max(0.6, x1 - x0).toFixed(1) + '" height="' + rh + '"/>';
      }
      rows.forEach(function (r, i) { var st = stateOf(r); if (st !== cur) { flush(i - 1); cur = st; start = i; } });
      flush(n - 1);
      s += '<g class="nt-strip-row"><text class="nt-strip-t" x="' + L + '" y="' + (y - 4) + '">' + d[0] + "</text>" + cells + "</g>";
    });
    return s + "</svg>";
  }
  function fearSvg(rows, k) {
    var f = FEAR[k], W = 480, H = 150, L = 6, iw = W - L - 52, T = 8, ih = H - T - 22;
    var idxs = f.faint ? [f.i, f.faint] : [f.i], sc = scale(rows, idxs, f.refs, T, ih, L, iw);
    if (!sc || rows.every(function (r) { return r[f.i] == null; })) return noData(W, H);
    return '<svg class="nt-svg" viewBox="0 0 ' + W + " " + H + '" aria-hidden="true">' + refLines(f.refs, sc, L, iw) +
      (f.faint ? path(rows, f.faint, sc, "pcday") : "") + path(rows, f.i, sc, k) +
      endLabel(rows, f.i, sc, k, function (v) { return num(v, f.dp); }) + xLabels(rows, sc, H - 5) + "</svg>";
  }
  // NDX (top) + one indicator (bottom) on ONE time axis · #ntXh = the crosshair, moved by wireCompare
  function compare(rows, k) {
    var f = FEAR[k], W = 960, L = 6, iw = W - L - 64, T1 = 22, H1 = 220, G = 30, T2 = T1 + H1 + G, H2 = 170, H = T2 + H2 + 24;
    var s1 = scale(rows, [1, 2, 3], null, T1, H1, L, iw), s2 = scale(rows, f.faint ? [f.i, f.faint] : [f.i], f.refs, T2, H2, L, iw);
    var svg = '<svg id="ntCmpSvg" class="nt-svg nt-cmp-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(f.name) + ' เทียบกับ NDX">' +
      '<text class="nt-pane-t" x="' + L + '" y="14">NDX · เส้น 50 วัน · เส้น 200 วัน</text>' +
      '<text class="nt-pane-t nt-end-' + k + '" x="' + L + '" y="' + (T2 - 8) + '">' + esc(f.name + " · " + f.what) + "</text>";
    if (s1) svg += shades(rows, s1, T1, H1) + path(rows, 3, s1, "m200") + path(rows, 2, s1, "m50") + path(rows, 1, s1, "ndx") + endLabel(rows, 1, s1, "ndx", function (v) { return num(v, 0); });
    if (s2) svg += shades(rows, s1 || s2, T2, H2) + refLines(f.refs, s2, L, iw) + (f.faint ? path(rows, f.faint, s2, "pcday") : "") + path(rows, f.i, s2, k) + endLabel(rows, f.i, s2, k, function (v) { return num(v, f.dp); });
    else svg += '<text class="nt-empty" x="' + W / 2 + '" y="' + (T2 + H2 / 2) + '" text-anchor="middle">ไม่มีข้อมูล</text>';
    var any = s1 || s2;
    if (any) svg += xLabels(rows, any, H - 6);
    svg += '<line id="ntXh" class="nt-xh" x1="0" x2="0" y1="' + T1 + '" y2="' + (T2 + H2) + '" opacity="0"/><circle id="ntD1" class="nt-dot-ndx" r="4" opacity="0"/><circle id="ntD2" class="nt-dot-' + k + '" r="4" opacity="0"/>' +
      '<rect class="nt-hit" x="' + L + '" y="' + T1 + '" width="' + iw + '" height="' + (T2 + H2 - T1) + '"/></svg>';
    return { svg: svg, s1: s1, s2: s2, W: W, L: L, iw: iw };
  }
  function compareSvg(rows, k) { return compare(rows, k).svg; }

  // ---------------------------------------------------------------- page
  function rangeBar(n, cls) {
    return '<div class="nt-range ' + (cls || "") + '" role="group" aria-label="ช่วงเวลาของกราฟ">' + RANGES.map(function (r) {
      return '<button type="button" data-n="' + r[0] + '" aria-pressed="' + (r[0] === n) + '">' + r[1] + "</button>";
    }).join("") + "</div>";
  }
  function render(root, rows, opts) {
    var n = (opts && opts.n) || state.n, w = rangeRows(rows, n), last = rows[rows.length - 1];
    state.rows = rows; state.n = n;
    root.innerHTML =
      '<div class="nt-top"><p class="nt-asof">ข้อมูลปิดตลาด <b>' + (last ? thLong(last[0]) : "—") + "</b> · ทุกกราฟเป็นเส้นย้อนหลัง · ข้อมูลอย่างเดียว ไม่มีคำแนะนำ</p>" + rangeBar(n) + "</div>" +
      '<section class="gc-card gc-neutral nt-card"><h2 class="nt-h2">NDX · เส้น 50 วัน · เส้น 200 วัน</h2><p class="nt-h2s">พื้นแดง = ช่วงที่ NDX อยู่ใต้เส้น 200 วัน</p>' +
      '<div class="nt-chart">' + ndxSvg(w) + "</div>" +
      '<p class="nt-legend"><i class="nt-k nt-k-ndx"></i>NDX<i class="nt-k nt-k-m50"></i>เส้น 50 วัน<i class="nt-k nt-k-m200"></i>เส้น 200 วัน</p>' +
      '<div class="nt-strip">' + stripSvg(w) + '</div><p class="nt-legend">เขียว = NDX อยู่เหนือเส้น · แดง = อยู่ใต้เส้น · เทา = ยังไม่มีเส้น</p></section>' +
      '<section class="gc-card gc-neutral nt-card"><h2 class="nt-h2">ความกลัวในตลาด</h2><p class="nt-h2s">เส้นประ = ระดับอ้างอิงที่คนมักใช้ · กดที่กราฟเพื่อเทียบกับ NDX</p><div class="nt-grid">' +
      ORDER.map(function (k) {
        var f = FEAR[k];
        return '<button type="button" class="nt-fc" data-k="' + k + '" aria-label="' + esc(f.name) + ' เทียบ NDX"><span class="nt-fc-h"><b class="nt-end-' + k + '">' + esc(f.name) + "</b> · " + esc(f.what) +
          '<span class="nt-fc-go">เทียบ NDX ›</span></span>' + fearSvg(w, k) + "</button>";
      }).join("") + "</div></section>" +
      '<div class="nt-modal" id="ntCmp" hidden></div>';
    wire(root);
  }
  function renderError(root) {
    root.innerHTML = '<div class="gc-card gc-neutral nt-card nt-err"><strong>โหลดข้อมูล NDX ไม่ได้</strong><p>ลองใหม่อีกครั้ง ข้อมูลมาจาก Yahoo ผ่านเซิร์ฟเวอร์ของเว็บ</p><button type="button" class="nt-retry">ลองใหม่</button></div>';
    var b = root.querySelector && root.querySelector(".nt-retry");
    if (b) b.addEventListener("click", function () { load(root); });
  }

  // ---------------------------------------------------------------- interaction (browser only)
  function wire(root) {
    if (typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll(".nt-top .nt-range button").forEach(function (b) {
      b.addEventListener("click", function () { var n = Number(b.getAttribute("data-n")); saveN(n); render(root, state.rows, { n: n }); });
    });
    root.querySelectorAll(".nt-fc").forEach(function (b) {
      b.addEventListener("click", function () { openCompare(root, b.getAttribute("data-k")); });
    });
  }
  // the dialog takes focus (its close button) and stops the page behind from scrolling; closing gives both back
  function openCompare(root, k) {
    var m = root.querySelector && root.querySelector("#ntCmp"), doc = typeof document !== "undefined" ? document : null;
    if (!m || !FEAR[k]) return;
    if (state.cmpKey == null) {   // a fresh open — not the redraw when put/call lands with the dialog already open
      state.opener = doc ? doc.activeElement : null;
      if (doc && doc.body) { state.bodyOverflow = doc.body.style.overflow || ""; doc.body.style.overflow = "hidden"; }
    }
    state.cmpKey = k; state.cmpN = state.n;
    m.hidden = false;
    drawCompare(root, ".nt-x-btn");
    m.onclick = function (e) { if (e.target === m) closeCompare(root); };
  }
  function closeCompare(root) {
    var m = root.querySelector && root.querySelector("#ntCmp"), k = state.cmpKey, doc = typeof document !== "undefined" ? document : null;
    if (m) { m.hidden = true; m.innerHTML = ""; }
    if (k == null) return;
    state.cmpKey = null;
    if (doc && doc.body) doc.body.style.overflow = state.bodyOverflow || "";
    var back = state.opener;   // the chart that opened it — or its twin when the page redrew meanwhile
    if (!back || (typeof root.contains === "function" && !root.contains(back))) back = root.querySelector('.nt-fc[data-k="' + k + '"]');
    if (back && typeof back.focus === "function") back.focus();
    state.opener = null;
  }
  function drawCompare(root, focusSel) {
    var m = root.querySelector("#ntCmp"), k = state.cmpKey, f = FEAR[k], rows = rangeRows(state.rows, state.cmpN), c = compare(rows, k);
    m.innerHTML = '<div class="nt-mbox gc-card gc-neutral" role="dialog" aria-modal="true" aria-label="' + esc(f.name) + ' เทียบกับ NDX">' +
      '<div class="nt-mhead"><b>' + esc(f.name) + ' เทียบกับ NDX</b><span class="nt-ro">เลื่อนหรือแตะบนกราฟเพื่อดูค่าของวันนั้น</span><button type="button" class="nt-x-btn" aria-label="ปิด">ปิด ✕</button></div>' +
      rangeBar(state.cmpN, "nt-range-m") + c.svg + "</div>";
    m.querySelector(".nt-x-btn").addEventListener("click", function () { closeCompare(root); });
    m.querySelectorAll(".nt-range-m button").forEach(function (b) {
      b.addEventListener("click", function () { state.cmpN = Number(b.getAttribute("data-n")); drawCompare(root, '.nt-range-m button[data-n="' + state.cmpN + '"]'); });
    });
    var f0 = focusSel && m.querySelector(focusSel);
    if (f0 && typeof f0.focus === "function") f0.focus();
    var svg = m.querySelector("#ntCmpSvg"), xh = m.querySelector("#ntXh"), d1 = m.querySelector("#ntD1"), d2 = m.querySelector("#ntD2"), ro = m.querySelector(".nt-ro");
    function at(clientX) {
      var b = svg.getBoundingClientRect(); if (!b.width) return;
      var x = (clientX - b.left) * c.W / b.width, i = Math.round((x - c.L) / c.iw * (rows.length - 1));
      if (i < 0 || i >= rows.length) return;
      var r = rows[i], X = (c.s1 || c.s2).X(i);
      xh.setAttribute("x1", X); xh.setAttribute("x2", X); xh.setAttribute("opacity", "0.6");
      if (c.s1) { d1.setAttribute("cx", X); d1.setAttribute("cy", c.s1.Y(r[1])); d1.setAttribute("opacity", "1"); }
      if (c.s2 && r[f.i] != null) { d2.setAttribute("cx", X); d2.setAttribute("cy", c.s2.Y(r[f.i])); d2.setAttribute("opacity", "1"); } else d2.setAttribute("opacity", "0");
      ro.innerHTML = "<b>" + thShort(r[0]) + "</b> · NDX " + num(r[1], 0) + (r[3] != null ? " (" + (r[1] > r[3] ? "เหนือ" : "ใต้") + "เส้น 200 วัน)" : "") +
        " · " + esc(f.name) + " " + (r[f.i] != null ? num(r[f.i], f.dp) : "—");
    }
    svg.addEventListener("pointermove", function (e) { at(e.clientX); });
    svg.addEventListener("pointerdown", function (e) { at(e.clientX); });
  }

  // ---------------------------------------------------------------- data
  function getJson(url) { return fetch(url).then(function (r) { return r && r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function monthsBack(k) {
    var out = [], d = new Date(), y = d.getUTCFullYear(), m = d.getUTCMonth();
    for (var i = 0; i < k; i++) { out.push(y + "-" + String(m + 1).padStart(2, "0")); m--; if (m < 0) { m = 11; y--; } }
    return out.filter(function (x) { return x >= "2019-11"; });
  }
  // put/call months 4 at a time: a cold server asks CBOE ~21 files per month — never ~500 at once
  function pcMonths(months) {
    var out = new Array(months.length), k = 0;
    function next() {
      if (k >= months.length) return Promise.resolve();
      var i = k++;
      return getJson("/api/market-risk?mode=pc&m=" + months[i]).then(function (j) { out[i] = j && j.ok && Array.isArray(j.days) ? j.days : []; }).then(next);
    }
    return Promise.all([next(), next(), next(), next()]).then(function () { return out; });
  }
  // NDX + the volatility lines draw as soon as /api/ohlc answers (~1 s); put/call (CBOE, ~13 s on a cold server) fills in
  // when it lands — a slow or failed CBOE never holds the page
  function load(root) {
    root.innerHTML = '<div class="mc-empty gc-card gc-neutral"><strong>กำลังโหลด Nasdaq Trend…</strong></div>';
    var s = {}, pcP = pcMonths(monthsBack(PC_MONTHS));
    return Promise.all(SYMS.map(function (x) { return getJson("/api/ohlc?symbol=" + encodeURIComponent(x[1]) + "&days=" + DAYS).then(function (j) { return NT.fromBars(j && j.bars); }); }))
      .then(function (bars) {
        SYMS.forEach(function (x, i) { s[x[0]] = bars[i]; });
        if (s.ndx.length < 60) return renderError(root);
        s.pc = [];
        render(root, NT.align(s), { n: savedN() });
        return pcP.then(function (months) {
          s.pc = [].concat.apply([], months);
          if (s.pc.length) rerender(root, NT.align(s));
        });
      })
      .catch(function () { renderError(root); });
  }
  // the same view again with new rows: keeps the chosen range and an open comparison
  function rerender(root, rows) {
    var k = state.cmpKey, cn = state.cmpN;
    render(root, rows, { n: state.n });
    if (k && typeof root.querySelector === "function") { openCompare(root, k); state.cmpN = cn; drawCompare(root); }
  }
  function boot() { var root = document.getElementById("ntRoot"); if (root) load(root); }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var root = document.getElementById("ntRoot"); if (root && root.querySelector) closeCompare(root);
    });
  }

  window.NasdaqTrendPage = { render: render, compareSvg: compareSvg, rangeRows: rangeRows, FEAR: FEAR, RANGES: RANGES, load: load,
    openCompare: openCompare, closeCompare: closeCompare };
})();
