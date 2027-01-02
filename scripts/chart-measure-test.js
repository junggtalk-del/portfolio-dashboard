// public/chart-measure.js — the /chart measure tool (2027-01-02 · the user: "function ที่ฉันต้องการคือ วัดจากจุดนึงไปจุดนึง
// แล้วเห็น % บวกหรือลบ" — TradingView's ruler: a blue box up, a red box down, change · % · bars · days)
//   node scripts/chart-measure-test.js
// What must stay true:
//   · the label: "<±change> (<±pct>%) · <n> แท่ง · <span>" · decimals by the first price (≥ 10,000 → 0 · ≥ 1 → 2 · else 4)
//   · D / W / M count calendar days · intraday "1 วัน 2 ชม." · right to left → negative bars and span (like TradingView)
//   · points past the bars count from the nearest real bar · a first price ≤ 0 → no % · odd input → null, never 0
//   · clicks: button arms · click 1 · click 2 · click again clears · Shift + click starts anywhere · Esc (cancel) clears
//   · the box: blue #3b82f6 up · red #f43f5e down · off-screen points draw nothing and never throw
"use strict";
var fs = require("fs");
var path = require("path");
var FILE = path.join(__dirname, "..", "public", "chart-measure.js");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 500) : "")); }
}
var CM = null, loadErr = null;
try { CM = require(FILE); } catch (e) { loadErr = e; }
t("public/chart-measure.js loads under require and exports ChartMeasure", !!CM && typeof CM.measure === "function" && typeof CM.attach === "function", String(loadErr));
if (!CM) { console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed"); process.exit(1); }

// ---------- bars
var DAY = 86400000;
function dayBars(n, firstIso, price) {   // every calendar day (crypto)
  var out = [], t0 = Date.parse(firstIso + "T00:00:00Z");
  for (var i = 0; i < n; i++) out.push({ time: new Date(t0 + i * DAY).toISOString().slice(0, 10), open: price, high: price, low: price, close: price });
  return out;
}
function weekdayBars(n, firstIso) {   // a US stock's calendar: Mon–Fri
  var out = [], d = Date.parse(firstIso + "T00:00:00Z");
  while (out.length < n) { var w = new Date(d).getUTCDay(); if (w !== 0 && w !== 6) out.push({ time: new Date(d).toISOString().slice(0, 10), close: 100 }); d += DAY; }
  return out;
}
function hourBars(n, t0) { var out = []; for (var i = 0; i < n; i++) out.push({ time: t0 + i * 3600, close: 100 }); return out; }

// ---------- spanText
var S = CM.spanText;
t("spanText D: 24 ธ.ค. → 1 ม.ค. = 8 วัน (calendar days)", S("2026-12-24", "2027-01-01", false) === "8 วัน", S("2026-12-24", "2027-01-01", false));
t("spanText D: right to left = -8 วัน · same day = 0 วัน", S("2027-01-01", "2026-12-24", false) === "-8 วัน" && S("2026-12-24", "2026-12-24", false) === "0 วัน");
t("spanText D: Fri → Mon across a weekend = 3 วัน", S("2027-01-08", "2027-01-11", false) === "3 วัน");
t("spanText W: 8 weeks = 56 วัน", S("2026-11-02", "2026-12-28", false) === "56 วัน");
var T0 = 1767225600; // 2026-01-01T00:00:00Z
t("spanText intraday: 26 h = 1 วัน 2 ชม.", S(T0, T0 + 26 * 3600, true) === "1 วัน 2 ชม.", S(T0, T0 + 26 * 3600, true));
t("spanText intraday: 2 h 15 m = 2 ชม. 15 นาที · 45 m = 45 นาที · 0 = 0 นาที",
  S(T0, T0 + 8100, true) === "2 ชม. 15 นาที" && S(T0, T0 + 2700, true) === "45 นาที" && S(T0, T0, true) === "0 นาที");
t("spanText intraday: exactly 1 day = 1 วัน · 1 day 15 m = 1 วัน 15 นาที · right to left 26 h = -1 วัน 2 ชม.",
  S(T0, T0 + 86400, true) === "1 วัน" && S(T0, T0 + 86400 + 900, true) === "1 วัน 15 นาที" && S(T0 + 26 * 3600, T0, true) === "-1 วัน 2 ชม.");
t("spanText odd input → \"\" (never a made-up 0)", S(null, "2026-01-01", false) === "" && S("2026-01-01", "nope", false) === "" && S(T0, NaN, true) === "" && S(undefined, undefined, true) === "");

// ---------- measure
var M = CM.measure;
var ETH = dayBars(30, "2026-12-10", 2000);
var dn = M(ETH, { logical: 3, price: 2422.33 }, { logical: 11, price: 1691.46 }, "D");
t("down: 2,422.33 → 1,691.46 = -730.87 (-30.17%) · 8 แท่ง · 8 วัน", dn && dn.text === "-730.87 (-30.17%) · 8 แท่ง · 8 วัน" && dn.up === false && dn.bars === 8 && dn.span === "8 วัน", dn);
t("down: the numbers behind the text (from · to · change · pct)", dn && dn.from === 2422.33 && dn.to === 1691.46 && Math.abs(dn.change + 730.87) < 1e-9 && Math.abs(dn.pct + 30.1722) < 1e-3, dn);
var upRL = M(ETH, { logical: 17, price: 1762 }, { logical: 11, price: 2051.16 }, "D");
t("up, right to left: +289.16 (+16.41%) · -6 แท่ง · -6 วัน (TradingView's -6 bars, -6d)", upRL && upRL.text === "+289.16 (+16.41%) · -6 แท่ง · -6 วัน" && upRL.up === true && upRL.bars === -6, upRL);
var btc = M(dayBars(30, "2026-12-01", 90000), { logical: 2, price: 90000 }, { logical: 9, price: 95432.4 }, "D");
t("BTC-size price (≥ 10,000): no decimals, thousands grouped → +5,432 (+6.04%)", btc && btc.text === "+5,432 (+6.04%) · 7 แท่ง · 7 วัน", btc && btc.text);
var mid = M(dayBars(30, "2026-12-01", 5000), { logical: 0, price: 5000 }, { logical: 1, price: 6234.5 }, "D");
t("1 ≤ price < 10,000: two decimals, thousands grouped → +1,234.50 (+24.69%)", mid && mid.text === "+1,234.50 (+24.69%) · 1 แท่ง · 1 วัน", mid && mid.text);
var penny = M(dayBars(30, "2026-12-01", 0.5), { logical: 0, price: 0.5 }, { logical: 4, price: 0.4567 }, "D");
t("price < 1: four decimals → -0.0433 (-8.66%)", penny && penny.text === "-0.0433 (-8.66%) · 4 แท่ง · 4 วัน", penny && penny.text);
var flat = M(ETH, { logical: 1, price: 2000 }, { logical: 4, price: 2000 }, "D");
t("no change: 0.00 (0.00%) — no sign · counts as up (blue)", flat && flat.text === "0.00 (0.00%) · 3 แท่ง · 3 วัน" && flat.up === true, flat && flat.text);
var wk = M(weekdayBars(10, "2027-01-04"), { logical: 4, price: 100 }, { logical: 5, price: 110 }, "D");
t("a stock Fri → Mon: 1 แท่ง · 3 วัน", wk && wk.text === "+10.00 (+10.00%) · 1 แท่ง · 3 วัน", wk && wk.text);
var clamp = M(ETH, { logical: -5, price: 2000 }, { logical: 45, price: 2100 }, "D");
t("points past the bars count from the nearest real bar: -5 → bar 0 · 45 → bar 29 = 29 แท่ง · 29 วัน", clamp && clamp.bars === 29 && clamp.span === "29 วัน", clamp);
var rnd = M(ETH, { logical: 3.4, price: 2000 }, { logical: 3.6, price: 2000 }, "D");
t("logical is rounded to the nearest bar: 3.4 → 3 · 3.6 → 4 = 1 แท่ง", rnd && rnd.bars === 1, rnd);
var neg = M(ETH, { logical: 1, price: -3 }, { logical: 2, price: 5 }, "D");
t("first price ≤ 0 (clicked under zero): pct null, text without % → +8.00 · 1 แท่ง · 1 วัน", neg && neg.pct === null && neg.text === "+8.00 · 1 แท่ง · 1 วัน", neg && neg.text);
var hr = M(hourBars(40, T0), { logical: 0, price: 100 }, { logical: 26, price: 101 }, "1h");
t("1h bars: 26 แท่ง · 1 วัน 2 ชม.", hr && hr.text === "+1.00 (+1.00%) · 26 แท่ง · 1 วัน 2 ชม.", hr && hr.text);
var okA = { logical: 1, price: 2000 };
t("odd input → null: no bars · [] · a / b missing · NaN logical · \"\" price · null price · Infinity",
  M(null, okA, okA, "D") === null && M([], okA, okA, "D") === null && M(ETH, null, okA, "D") === null && M(ETH, okA, undefined, "D") === null &&
  M(ETH, { logical: NaN, price: 1 }, okA, "D") === null && M(ETH, { logical: 1, price: "" }, okA, "D") === null &&
  M(ETH, okA, { logical: 2, price: null }, "D") === null && M(ETH, okA, { logical: Infinity, price: 1 }, "D") === null);
t("odd bars inside the list (no time) → null, not a made-up span", M([{ close: 1 }, { close: 2 }], { logical: 0, price: 1 }, { logical: 1, price: 2 }, "D") === null);

// ---------- attach: the click flow on a fake chart / series
function fakeChart() {
  var c = { clicks: [], moves: [], updates: 0,
    subscribeClick: function (f) { c.clicks.push(f); }, unsubscribeClick: function (f) { c.clicks = c.clicks.filter(function (x) { return x !== f; }); },
    subscribeCrosshairMove: function (f) { c.moves.push(f); }, unsubscribeCrosshairMove: function (f) { c.moves = c.moves.filter(function (x) { return x !== f; }); },
    // LWC's logicalToCoordinate is linear (null only while the time scale is empty) — a scroll = an offset (final review #6)
    xOf: function (l) { return l * 10; },
    timeScale: function () { return { logicalToCoordinate: function (l) { return c.xOf(l); }, coordinateToLogical: function (x) { return x / 10; } }; },
    click: function (p) { c.clicks.slice().forEach(function (f) { f(p); }); }, move: function (p) { c.moves.slice().forEach(function (f) { f(p); }); } };
  return c;
}
function fakeSeries(chart) {
  var s = { prims: [], detached: 0,
    attachPrimitive: function (p) { s.prims.push(p); if (p.attached) p.attached({ chart: chart, series: s, requestUpdate: function () { chart.updates++; } }); },
    detachPrimitive: function (p) { s.prims = s.prims.filter(function (x) { return x !== p; }); s.detached++; if (p.detached) p.detached(); },
    priceToCoordinate: function (p) { return 500 - p; }, coordinateToPrice: function (y) { return 500 - y; } };
  return s;
}
var BARS = dayBars(30, "2026-12-10", 200);
function setup() {
  var ch = fakeChart(), se = fakeSeries(ch), changes = 0;
  var tool = CM.attach(ch, se, { bars: function () { return BARS; }, tf: function () { return "D"; }, onChange: function () { changes++; }, font: "Inter, sans-serif" });
  return { ch: ch, se: se, tool: tool, changes: function () { return changes; } };
}
function at(logical, price, shift) { return { point: { x: logical * 10, y: 500 - price }, logical: logical, sourceEvent: { shiftKey: !!shift } }; }

var A = setup();
t("attach: one primitive on the series · subscribed to click and crosshair · starts off", A.tool && A.se.prims.length === 1 && A.ch.clicks.length === 1 && A.ch.moves.length === 1 && A.tool.phase() === "off" && A.tool.isActive() === false && A.tool.text() === "");
A.ch.click(at(3, 200));
t("off: a plain click on the chart does nothing", A.tool.phase() === "off" && A.changes() === 0);
A.tool.toggle();
t("the button (toggle) arms: phase armed · text 📏 คลิกจุดแรกบนกราฟ · onChange called · a redraw asked", A.tool.phase() === "armed" && A.tool.isActive() && A.tool.text() === "📏 คลิกจุดแรกบนกราฟ" && A.changes() === 1 && A.ch.updates >= 1);
A.ch.click({ point: null, logical: 3 });
A.ch.click({ logical: 3 });
t("a click with no point (price / time scale) is ignored", A.tool.phase() === "armed");
A.ch.click(Object.assign(at(3, 200), { paneIndex: 1 }));
t("a click on the volume pane (paneIndex 1: its y is not a price of the candles) is ignored", A.tool.phase() === "armed");
A.ch.click(Object.assign(at(3, 200), { paneIndex: 0 }));
t("click 1: phase measuring · text 📏 คลิกจุดที่สอง (no hover yet)", A.tool.phase() === "measuring" && A.tool.text() === "📏 คลิกจุดที่สอง", A.tool.text());
A.ch.move(at(11, 250));
t("moving: the live result follows the pointer → 📏 +50.00 (+25.00%) · 8 แท่ง · 8 วัน · คลิกจุดที่สอง", A.tool.text() === "📏 +50.00 (+25.00%) · 8 แท่ง · 8 วัน · คลิกจุดที่สอง", A.tool.text());
A.ch.move({ point: undefined, logical: undefined });
t("the pointer leaves the chart: the box stays at its last hover (no throw, same text)", A.tool.text() === "📏 +50.00 (+25.00%) · 8 แท่ง · 8 วัน · คลิกจุดที่สอง");
A.ch.click(at(11, 250));
t("click 2: done · result kept · text 📏 +50.00 (+25.00%) · 8 แท่ง · 8 วัน", A.tool.phase() === "done" && A.tool.text() === "📏 +50.00 (+25.00%) · 8 แท่ง · 8 วัน" && A.tool.result() && A.tool.result().bars === 8);
A.ch.move(at(20, 100));
t("done: moving the pointer no longer changes the box", A.tool.text() === "📏 +50.00 (+25.00%) · 8 แท่ง · 8 วัน");
A.ch.click(at(20, 100));
t("a click on a finished box clears it and leaves the tool (like TradingView)", A.tool.phase() === "off" && A.tool.result() === null && A.tool.text() === "" && !A.tool.isActive());
A.ch.click(at(5, 300, true));
t("Shift + click while off starts measuring from that point", A.tool.phase() === "measuring" && A.tool.isActive());
A.ch.click(at(8, 240));
var firstRes = A.tool.result();
A.ch.click(at(12, 180, true));
t("Shift + click on a finished box starts a new one from that point", A.tool.phase() === "measuring" && firstRes && firstRes.from === 300);
// final review #1: TradingView users keep Shift held for both clicks — the second Shift + click must finish, not restart
var SH = setup();
SH.ch.click(at(5, 300, true)); SH.ch.move(at(9, 330)); SH.ch.click(at(9, 330, true));
t("Shift held for both clicks: the second Shift + click finishes the box → done · +30.00 (+10.00%) · 4 แท่ง · 4 วัน",
  SH.tool.phase() === "done" && !!SH.tool.result() && SH.tool.result().text === "+30.00 (+10.00%) · 4 แท่ง · 4 วัน", SH.tool.phase() + " · " + SH.tool.text());
A.ch.click({ point: { x: 50, y: 300 }, sourceEvent: {} });
t("no logical in the click → it comes from the x coordinate (coordinateToLogical)", A.tool.phase() === "done" && A.tool.result() && A.tool.result().bars === -7, A.tool.result());
A.tool.toggle();
t("toggle on a finished box = off", A.tool.phase() === "off");
A.tool.toggle(); A.ch.click(at(3, 200)); A.tool.cancel();
t("cancel (Esc) while measuring = off, nothing kept", A.tool.phase() === "off" && A.tool.result() === null);
var before = A.changes();
A.tool.cancel();
t("cancel when already off changes nothing (no extra onChange)", A.changes() === before);
var coordNull = setup();
coordNull.se.coordinateToPrice = function () { return null; };
coordNull.tool.toggle(); coordNull.ch.click(at(3, 200));
t("a click whose y has no price (coordinateToPrice null) is ignored", coordNull.tool.phase() === "armed");
A.tool.dispose();
t("dispose: unsubscribes click + crosshair and detaches the primitive", A.ch.clicks.length === 0 && A.ch.moves.length === 0 && A.se.prims.length === 0 && A.se.detached === 1);
var noPrim = fakeChart(), noPrimS = { priceToCoordinate: function () { return 1; }, coordinateToPrice: function () { return 1; } }, noTool = null, noErr = null;
try { noTool = CM.attach(noPrim, noPrimS, { bars: function () { return BARS; }, tf: function () { return "D"; } }); } catch (e) { noErr = e; }
t("a library with no attachPrimitive → attach returns null, no throw", noTool === null && noErr === null, String(noErr));
t("attach with no chart / no series → null", CM.attach(null, null, {}) === null);

// ---------- drawing (fake canvas)
function fakeCtx() {
  var log = { rects: [], fills: [], texts: [], strokes: 0, outlines: [], arcs: [] };
  var ctx = { log: log, fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", textAlign: "", textBaseline: "", globalAlpha: 1,
    save: function () {}, restore: function () {}, beginPath: function () {}, closePath: function () {}, moveTo: function () {}, lineTo: function () {},
    arcTo: function () {}, quadraticCurveTo: function () {}, rect: function () {}, setLineDash: function () {},
    arc: function (x, y, r) { log.arcs.push({ x: x, y: y, r: r, fill: ctx.fillStyle }); },
    strokeRect: function (x, y, w, h) { log.strokes++; log.outlines.push({ style: ctx.strokeStyle, x: x, y: y, w: w, h: h }); },
    stroke: function () { log.strokes++; }, fill: function () { log.fills.push(ctx.fillStyle); },
    fillRect: function (x, y, w, h) { log.rects.push({ style: ctx.fillStyle, x: x, y: y, w: w, h: h }); },
    fillText: function (s, x, y) { log.texts.push({ s: s, x: x, y: y, style: ctx.fillStyle }); },
    measureText: function (s) { return { width: String(s).length * 6 }; } };
  return ctx;
}
function paint(tool, se) {
  var ctx = fakeCtx(), err = null;
  try {
    var views = se.prims[0].paneViews();
    (views || []).forEach(function (v) {
      var r = v.renderer(); if (!r) return;
      r.draw({ useMediaCoordinateSpace: function (f) { f({ context: ctx, mediaSize: { width: 800, height: 400 } }); }, useBitmapCoordinateSpace: function () {} });
    });
  } catch (e) { err = e; }
  return { log: ctx.log, err: err };
}
var B = setup();
var p0 = paint(B.tool, B.se);
t("off: nothing drawn", !p0.err && p0.log.rects.length === 0 && p0.log.texts.length === 0, String(p0.err));
B.tool.toggle(); B.ch.click(at(3, 200)); B.ch.click(at(11, 250));
var pUp = paint(B.tool, B.se);
t("up box: translucent blue fill (" + CM.FILL.up + ") between the two points", !pUp.err && pUp.log.rects.some(function (r) { return r.style === CM.FILL.up && Math.abs(r.w) === 80 && Math.abs(r.h) === 50; }), pUp.log.rects);
t("up label: solid blue behind white text = the result text", pUp.log.fills.indexOf(CM.COLORS.up) >= 0 && pUp.log.texts.some(function (x) { return x.s === B.tool.result().text && /^(#fff|#ffffff|white)$/i.test(x.style); }), pUp.log);
t("up label sits above the box (its y < the box's top)", pUp.log.texts.length && pUp.log.texts[0].y < Math.min(500 - 200, 500 - 250));
t("the box has an outline in its colour (spec: กล่องโปร่ง + เส้นขอบ) around the same 80 × 50 box",
  pUp.log.outlines.some(function (r) { return r.style === CM.COLORS.up && Math.round(Math.abs(r.w)) === 80 && Math.round(Math.abs(r.h)) === 50; }), pUp.log.outlines);
B.ch.click(at(1, 1)); B.tool.toggle(); B.ch.click(at(3, 250)); B.ch.click(at(11, 200));
var pDn = paint(B.tool, B.se);
t("down box: translucent red fill (" + CM.FILL.down + ") · solid red label · label below the box", !pDn.err && pDn.log.rects.some(function (r) { return r.style === CM.FILL.down; }) && pDn.log.fills.indexOf(CM.COLORS.down) >= 0 &&
  pDn.log.texts.length && pDn.log.texts[0].y > Math.max(500 - 250, 500 - 200), pDn.log);
B.ch.click(at(1, 1)); B.tool.toggle(); B.ch.click(at(3, 200));
var pHalf = paint(B.tool, B.se);
// final review #3: a phone tap fires no crosshair move — the first point must show on the chart by itself
t("measuring with no hover yet (a phone after tap 1): a dot marks the first point (x 30, y 300) · no box · no label",
  !pHalf.err && pHalf.log.rects.length === 0 && pHalf.log.texts.length === 0 && pHalf.log.arcs.some(function (a) { return a.x === 30 && a.y === 300 && a.r >= 3; }), pHalf.log.arcs);
B.ch.move(at(9, 260));
var pLive = paint(B.tool, B.se);
t("measuring with a hover: the live box is drawn", !pLive.err && pLive.log.rects.length > 0 && pLive.log.texts.length > 0);
B.tool.cancel(); B.tool.toggle(); B.ch.click(at(3, 200)); B.ch.click(at(11, 250));
B.ch.xOf = function () { return null; };
var pOff = paint(B.tool, B.se);
t("the time scale has no coordinate (logicalToCoordinate null: empty scale) → nothing drawn, no throw", !pOff.err && pOff.log.rects.length === 0 && pOff.log.texts.length === 0, String(pOff.err));
// final review #6: a box scrolled wholly out of the pane must not leave its label stuck at the edge
function scrolled(fx, fy) {
  B.ch.xOf = fx; var keep = B.se.priceToCoordinate; if (fy) B.se.priceToCoordinate = fy;
  var r = paint(B.tool, B.se); B.se.priceToCoordinate = keep; B.ch.xOf = function (l) { return l * 10; }; return r;
}
var sL = scrolled(function (l) { return l * 10 - 1000; }), sR = scrolled(function (l) { return l * 10 + 2000; });
var sT = scrolled(function (l) { return l * 10; }, function (p) { return -p; }), sB = scrolled(function (l) { return l * 10; }, function (p) { return 900 + p; });
t("the box scrolled wholly off the left / right edge (x −970 … −890 / 2030 … 2110 on an 800 px pane) → no box, no label stuck at the edge",
  !sL.err && !sR.err && sL.log.texts.length === 0 && sR.log.texts.length === 0 && sL.log.rects.length === 0 && sR.log.rects.length === 0, [sL.log.texts, sR.log.texts]);
t("…wholly above / below the pane (y < 0 / y > 400) → no box, no label", !sT.err && !sB.err && sT.log.texts.length === 0 && sB.log.texts.length === 0, [sT.log.texts, sB.log.texts]);
var sP = scrolled(function (l) { return l * 10 - 60; });
t("a box still partly on screen (x −30 … 50) keeps its box and its label (kept inside the pane)", !sP.err && sP.log.rects.length > 0 && sP.log.texts.length === 1 && sP.log.texts[0].x >= 2, sP.log.texts);

t("COLORS: up #3b82f6 · down #f43f5e", CM.COLORS.up === "#3b82f6" && CM.COLORS.down === "#f43f5e");
t("VERSION cm-1", CM.VERSION === "cm-1", CM.VERSION);
t("no ฿ anywhere in chart-measure.js", fs.readFileSync(FILE, "utf8").indexOf("฿") < 0);

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
