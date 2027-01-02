(function () {
  // ChartMeasure (cm-1 · 2027-01-02) — the /chart measure tool, TradingView's ruler: click a first point, click a second,
  // see "<±change> (<±pct>%) · <n> แท่ง · <span>" in a blue box (up) or a red box (down). The user: "function ที่ฉันต้องการ
  // คือ วัดจากจุดนึงไปจุดนึง แล้วเห็น % บวกหรือลบ" (design: docs/superpowers/specs/2027-01-02-chart-measure-design.md)
  //   · measure / spanText — pure (Node require works) · attach — binds to a Lightweight Charts 5 chart + series: the box is
  //     a series primitive, so the library redraws it on every scroll / zoom / rescale and it stays on its bars
  //   · clicks: toggle() arms · click 1 (a dot marks it) · click 2 · a click on a finished box clears it · Shift + click starts
  //     anywhere (Shift held for click 2 finishes it) · cancel() (the page's Esc) clears · clicks two at a time, never a drag:
  //     a drag on the chart scrolls it · a box scrolled wholly out of the pane draws nothing (no label stuck at the edge)
  //   · a point past the bars counts from the nearest real bar · a first price ≤ 0 → no % · odd input → null, never 0
  "use strict";
  var root = typeof window !== "undefined" ? window : null;
  var VERSION = "cm-1";
  var COLORS = { up: "#3b82f6", down: "#f43f5e" };
  var FILL = { up: "rgba(59, 130, 246, 0.16)", down: "rgba(244, 63, 94, 0.16)" };

  function num(v) { return typeof v === "number" && isFinite(v); }
  function dayOf(t) {
    if (typeof t !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
    var ms = Date.parse(t + "T00:00:00Z");
    return isNaN(ms) ? null : Math.round(ms / 86400000);
  }
  // D / W / M bars ("YYYY-MM-DD") → calendar days · intraday bars (unix seconds) → "1 วัน 2 ชม." · right to left → "-…"
  function spanText(a, b, intraday) {
    if (intraday) {
      if (!num(a) || !num(b)) return "";
      var s = Math.round(b - a), sign = s < 0 ? "-" : "";
      s = Math.abs(s);
      var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), parts = [];
      if (d) parts.push(d + " วัน");
      if (h) parts.push(h + " ชม.");
      if (m) parts.push(m + " นาที");
      return parts.length ? sign + parts.join(" ") : "0 นาที";
    }
    var da = dayOf(a), db = dayOf(b);
    return da == null || db == null ? "" : (db - da) + " วัน";
  }
  function group3(s) { return s.replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  // the page's fmtPrice decimals, read from the first point's price
  function decimalsOf(p) { var a = Math.abs(p); return a >= 10000 ? 0 : a >= 1 ? 2 : 4; }
  function signed(v, dec) {
    var s = Math.abs(v).toFixed(dec), parts = s.split("."), body = group3(parts[0]) + (parts[1] ? "." + parts[1] : "");
    return Number(s) === 0 ? body : (v < 0 ? "-" : "+") + body;
  }
  function idxOf(bars, l) { return Math.min(bars.length - 1, Math.max(0, Math.round(l))); }
  // bars = the chart's bars ({ time }) · a / b = { logical, price } · tf is the chart's timeframe (the bar times decide)
  function measure(bars, a, b, tf) {
    if (!Array.isArray(bars) || !bars.length || !a || !b) return null;
    if (!num(a.logical) || !num(a.price) || !num(b.logical) || !num(b.price)) return null;
    var ia = idxOf(bars, a.logical), ib = idxOf(bars, b.logical), ba = bars[ia], bb = bars[ib];
    if (!ba || !bb || typeof ba !== "object" || typeof bb !== "object") return null;
    var span = spanText(ba.time, bb.time, typeof ba.time === "number");
    if (!span) return null;
    var change = b.price - a.price, pct = a.price > 0 ? (b.price / a.price - 1) * 100 : null, n = ib - ia;
    var text = signed(change, decimalsOf(a.price)) + (pct == null ? "" : " (" + signed(pct, 2) + "%)") + " · " + n + " แท่ง · " + span;
    return { from: a.price, to: b.price, change: change, pct: pct, up: change >= 0, bars: n, span: span, text: text };
  }

  // ---------- drawing (CSS pixels — useMediaCoordinateSpace)
  function clamp(v, lo, hi) { return hi < lo ? lo : Math.min(hi, Math.max(lo, v)); }
  function segment(ctx, x1, y1, x2, y2) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
  function head(ctx, x1, y1, x2, y2) {
    var len = Math.sqrt((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1));
    if (len < 8) return;
    var ux = (x2 - x1) / len, uy = (y2 - y1) / len, s = 6;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - ux * s - uy * s * 0.6, y2 - uy * s + ux * s * 0.6);
    ctx.lineTo(x2 - ux * s + uy * s * 0.6, y2 - uy * s - ux * s * 0.6);
    ctx.closePath();
    ctx.fill();
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  // the first point while waiting for the second: a dot (a phone tap fires no crosshair move, so nothing else would show)
  function anchor(ctx, x, y) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.up;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.restore();
  }
  function paint(ctx, size, p, font) {
    var W = size && num(size.width) ? size.width : 0, H = size && num(size.height) ? size.height : 0;
    // wholly out of the pane (scrolled away) → nothing, not a label stuck at the edge · partly in → drawn, label kept inside
    if ((p.x1 < 0 && p.x2 < 0) || (p.x1 > W && p.x2 > W) || (p.y1 < 0 && p.y2 < 0) || (p.y1 > H && p.y2 > H)) return;
    if (!p.m) { anchor(ctx, p.x1, p.y1); return; }
    var up = p.m.up, col = up ? COLORS.up : COLORS.down;
    var left = Math.min(p.x1, p.x2), top = Math.min(p.y1, p.y2), w = Math.abs(p.x2 - p.x1), h = Math.abs(p.y2 - p.y1);
    var mx = left + w / 2, my = top + h / 2;
    ctx.save();
    ctx.fillStyle = up ? FILL.up : FILL.down;
    ctx.fillRect(left, top, w, h);
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.6;
    ctx.strokeRect(left, top, w, h);   // the spec's "กล่องโปร่ง + เส้นขอบ" — a soft edge
    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.lineWidth = 1;
    segment(ctx, mx, p.y1, mx, p.y2);
    head(ctx, mx, p.y1, mx, p.y2);
    segment(ctx, p.x1, my, p.x2, my);
    head(ctx, p.x1, my, p.x2, my);
    ctx.font = "600 12px " + font;
    var text = p.m.text, padX = 8, lh = 22, lw = ctx.measureText(text).width + padX * 2;
    var above = top - 6 - lh, below = top + h + 6;
    // up → above the box · down → below · flipped when that side has no room · kept inside the pane
    var ly = up ? (above >= 2 || below + lh > H - 2 ? above : below) : (below + lh <= H - 2 || above < 2 ? below : above);
    ly = clamp(ly, 2, H - lh - 2);
    var lx = clamp(mx - lw / 2, 2, W - lw - 2);
    ctx.fillStyle = col;
    roundRect(ctx, lx, ly, lw, lh, 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, lx + padX, ly + lh / 2);
    ctx.restore();
  }

  // ---------- the tool on a chart
  // opts: { bars: () → the chart's bars · tf: () → timeframe · onChange: fn · font: CSS font family · pane: the series' pane (0) }
  function attach(chart, series, opts) {
    if (!chart || !series || typeof series.attachPrimitive !== "function" || typeof chart.subscribeClick !== "function") return null;
    opts = opts || {};
    var font = typeof opts.font === "string" && opts.font ? opts.font : "system-ui, sans-serif";
    var pane = num(opts.pane) ? opts.pane : 0;
    var st = { phase: "off", a: null, b: null, hover: null, request: null };
    function bars() { try { var b = opts.bars ? opts.bars() : null; return Array.isArray(b) ? b : []; } catch (e) { return []; } }
    function tf() { try { return opts.tf ? opts.tf() : null; } catch (e) { return null; } }
    function changed() {
      if (st.request) { try { st.request(); } catch (e) { /* the library's own business */ } }
      if (typeof opts.onChange === "function") { try { opts.onChange(); } catch (e) { /* the page's own business */ } }
    }
    function reset() { st.phase = "off"; st.a = null; st.b = null; st.hover = null; }
    // a click / move → { logical, price } on the series' pane, or null (price / time scale · another pane · no price)
    function pointOf(param) {
      if (!param || !param.point || !num(param.point.x) || !num(param.point.y)) return null;
      if (num(param.paneIndex) && param.paneIndex !== pane) return null;
      var l = num(param.logical) ? param.logical : null, p = null;
      if (l == null) { try { var c = chart.timeScale().coordinateToLogical(param.point.x); l = num(c) ? c : null; } catch (e) { l = null; } }
      try { p = series.coordinateToPrice(param.point.y); } catch (e) { p = null; }
      return l == null || !num(p) ? null : { logical: l, price: p };
    }
    function onClick(param) {
      var pt = pointOf(param);
      if (!pt) return;
      // Shift starts a new box anywhere — except while one waits for its second point: then Shift + click finishes it
      // (TradingView's users keep Shift held for both clicks)
      if (param.sourceEvent && param.sourceEvent.shiftKey && st.phase !== "measuring") { st.phase = "measuring"; st.a = pt; st.b = null; st.hover = null; changed(); return; }
      if (st.phase === "off") return;
      if (st.phase === "armed") { st.phase = "measuring"; st.a = pt; st.b = null; st.hover = null; }
      else if (st.phase === "measuring") { st.phase = "done"; st.b = pt; st.hover = null; }
      else reset();
      changed();
    }
    function onMove(param) {
      if (st.phase !== "measuring") return;
      var pt = pointOf(param);
      if (!pt) return;   // the pointer left the chart: the box stays at its last hover
      st.hover = pt;
      changed();
    }
    function second() { return st.phase === "done" ? st.b : st.phase === "measuring" ? st.hover : null; }
    function result() { return st.a && second() ? measure(bars(), st.a, second(), tf()) : null; }
    function placed() {
      var a = st.a, b = second(), m = result(), ts = chart.timeScale();
      if (st.phase === "measuring" && a && !b) {   // the first point alone → its dot
        var q = { m: null, x1: ts.logicalToCoordinate(Math.round(a.logical)), y1: series.priceToCoordinate(a.price) };
        q.x2 = q.x1; q.y2 = q.y1;
        return num(q.x1) && num(q.y1) ? q : null;
      }
      if (!m) return null;
      var p = { m: m, x1: ts.logicalToCoordinate(Math.round(a.logical)), x2: ts.logicalToCoordinate(Math.round(b.logical)),
        y1: series.priceToCoordinate(a.price), y2: series.priceToCoordinate(b.price) };
      return num(p.x1) && num(p.x2) && num(p.y1) && num(p.y2) ? p : null;   // scrolled off screen → nothing drawn
    }
    var renderer = {
      draw: function (target) {
        var p = null;
        try { p = placed(); } catch (e) { p = null; }
        if (!p || !target || typeof target.useMediaCoordinateSpace !== "function") return;
        target.useMediaCoordinateSpace(function (scope) {
          try { paint(scope.context, scope.mediaSize, p, font); } catch (e) { /* never break the chart's own drawing */ }
        });
      }
    };
    var view = { renderer: function () { return renderer; }, zOrder: function () { return "top"; } };
    var prim = {
      attached: function (p) { st.request = p && typeof p.requestUpdate === "function" ? p.requestUpdate : null; },
      detached: function () { st.request = null; },
      updateAllViews: function () {},
      paneViews: function () { return [view]; }
    };
    chart.subscribeClick(onClick);
    if (typeof chart.subscribeCrosshairMove === "function") chart.subscribeCrosshairMove(onMove);
    series.attachPrimitive(prim);
    return {
      toggle: function () { if (st.phase === "off") st.phase = "armed"; else reset(); changed(); },
      cancel: function () { if (st.phase === "off") return; reset(); changed(); },
      isActive: function () { return st.phase !== "off"; },
      phase: function () { return st.phase; },
      result: result,
      text: function () {
        if (st.phase === "armed") return "📏 คลิกจุดแรกบนกราฟ";
        var m = result();
        if (st.phase === "measuring") return m ? "📏 " + m.text + " · คลิกจุดที่สอง" : "📏 คลิกจุดที่สอง";
        if (st.phase === "done") return m ? "📏 " + m.text : "";
        return "";
      },
      dispose: function () {
        try { chart.unsubscribeClick(onClick); } catch (e) { /* gone */ }
        try { if (typeof chart.unsubscribeCrosshairMove === "function") chart.unsubscribeCrosshairMove(onMove); } catch (e) { /* gone */ }
        try { if (typeof series.detachPrimitive === "function") series.detachPrimitive(prim); } catch (e) { /* gone */ }
        reset();
      }
    };
  }

  var ChartMeasure = { VERSION: VERSION, COLORS: COLORS, FILL: FILL, spanText: spanText, measure: measure, attach: attach };
  if (root) root.ChartMeasure = ChartMeasure;
  if (typeof module !== "undefined" && module.exports) module.exports = ChartMeasure;
})();
