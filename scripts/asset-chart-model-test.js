// public/asset-chart-model.js — the asset chart's Model 8 / 9 label (2027-01-01 · BTC / ETH on Model 9 since 2027-01-01, was 7C · the user: "หน้ากราฟ อยากให้ขึ้นข้อมูลตาม
// model8 ของฉันด้วย ให้เห็นว่าตอนนี้อยู่ในเกณฑ์ไหน ไม่ต้องละเอียด เห็นเป็นสัญลักษณ์ก็ได้นะ … BTC ETH จะเป็น model7c")
//   node scripts/asset-chart-model-test.js
// What must stay true: the label says what the site's own rules say —
//   · Model 8: the kind /model8 shows (lib/public-8-signals.js rowOf: a half event on day 1–3 not older than the walk's
//     newest event → HALF / HALFSELL, else the zone) — swept over generated prices with QQQ above / below SMA 150 / missing
//   · BTC / ETH: the zone, since and day of SystemTradingCrypto.scan (the crypto card of /system-daily-trading · Model 9)
//   · closes not final at the payload's fetchedAt never count · too few closes → "สัญญาณไม่ครบ" · odd input never throws
"use strict";
var path = require("path");
var PUB = path.join(__dirname, "..", "public");
global.AITechnicalIndicators = require(path.join(PUB, "technical-indicators.js"));
var E = require(path.join(PUB, "system-trading-engine.js"));
var R8 = require(path.join(PUB, "model8-rules.js"));
var C = require(path.join(PUB, "system-trading-crypto.js"));
var P7 = require(path.join(__dirname, "..", "lib", "public-7c-signals.js"));
var P8 = require(path.join(__dirname, "..", "lib", "public-8-signals.js"));
var M = require(path.join(PUB, "asset-chart-model.js"));
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 500) : "")); }
}

// ---------- generated prices (deterministic)
function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
var DAY = 86400000;
// weekdays ending on lastIso (a US stock's calendar) or every day (allDay)
function datesBack(n, lastIso, allDay) {
  var out = [], t0 = Date.parse(lastIso + "T00:00:00Z");
  for (var ms = t0; out.length < n; ms -= DAY) { var wd = new Date(ms).getUTCDay(); if (allDay || (wd !== 0 && wd !== 6)) out.unshift(new Date(ms).toISOString().slice(0, 10)); }
  return out;
}
// a price path with regime changes — the tail is where the crosses land
function path_(seed, n) {
  var r = rng(seed), c = 100, drift = 0, out = [];
  for (var i = 0; i < n; i++) {
    if (i % 40 === 0) drift = (r() - 0.5) * 0.012;
    if (i > n - 30 && i % 6 === 0) drift = (r() - 0.5) * 0.03;
    c = Math.max(1, c * (1 + drift + (r() - 0.5) * 0.03));
    out.push(Math.round(c * 100) / 100);
  }
  return out;
}
function bars(dates, closes) { return dates.map(function (d, i) { return { date: d, open: closes[i], high: closes[i] * 1.01, low: closes[i] * 0.99, close: closes[i], volume: 1000 }; }); }
var LAST = "2026-12-30", ASOF = Date.parse("2026-12-31T12:00:00Z");   // 30 Dec final for a stock (22:00Z) and a coin (00:00Z 31 Dec)
var D400 = datesBack(400, LAST, false);
function qqqOf(kind) {
  if (kind === "none") return null;
  var cl = D400.map(function (_, i) { return Math.round((kind === "up" ? 300 + i * 0.5 : 600 - i * 0.6) * 100) / 100; });
  return { bars: bars(D400, cl), asOf: ASOF };
}

console.log("== modelFor ==");
t("BTC-USD / BTCUSD / ETH-USD / BTC → 9 · PLTR / PTT.BK / K-USXNDQ-A(A) → 8", M.modelFor("BTCUSD", "BTC-USD") === "9" && M.modelFor("BTCUSD", "") === "9" && M.modelFor("ETH-USD", "ETH-USD") === "9" && M.modelFor("BTC") === "9" &&
  M.modelFor("PLTR", "PLTR") === "8" && M.modelFor("PTT.BK", "PTT.BK") === "8" && M.modelFor("K-USXNDQ-A(A)") === "8" && M.modelFor(null, null) === "8");

console.log("== walk = /model7c's ==");
var zoneSets = [["BUY", "BUY", "REDUCE", "BUY", "SELL", "HOLD", "BUY"], ["REDUCE", "SELL", "BUY", "REDUCE", "REDUCE", "SELL"], [null, "HOLD", "BUY", "HOLD", "REDUCE", "BUY", "SELL", "SELL"]];
var walkSame = zoneSets.every(function (zs) {
  var days = zs.map(function (z, i) { return { date: "2026-12-" + (10 + i), zone: z }; }).filter(function (d) { return d.zone; });
  return JSON.stringify(M.walk(days)) === JSON.stringify(P7.walk(days));
});
t("walk(days) gives P7.walk's held + events on three zone runs", walkSame);

console.log("== Model 8 = /model8's kind (sweep) ==");
var seen = {}, mismatches = [], checked = 0;
["up", "down", "none"].forEach(function (qk) {
  var qqq = qqqOf(qk), qqqClean = qqq ? E.cleanSeries(qqq.bars, qqq.asOf) : [];
  for (var seed = 1; seed <= 400; seed++) {
    var cl = path_(seed, 400), b = bars(D400, cl);
    var row = P8.rowOf("X", E.cleanSeries(b, ASOF), qqqClean);
    var ev = row.event, half = ev && (ev.kind === "HALF" || ev.kind === "HALFSELL") && row.eventBars >= 1 && row.eventBars <= 3;
    var want = half ? ev.kind : row.zone;
    var got = M.badgeOf({ symbol: "X", provider: "X", bars: b, asOf: ASOF, qqq: qqq });
    checked++;
    seen[String(want) + "/" + qk] = (seen[String(want) + "/" + qk] || 0) + 1;
    if (!got || got.kind !== want || got.model !== "8" || got.zone !== row.zone) mismatches.push({ seed: seed, qqq: qk, want: want, got: got && got.kind, zone: row.zone, gotZone: got && got.zone });
  }
});
t("1,200 generated stocks × QQQ above / below SMA150 / missing → the same kind as lib/public-8-signals.js rowOf", mismatches.length === 0 && checked === 1200, mismatches.slice(0, 5));
t("…the sweep reaches every kind: BUY · HOLD · REDUCE · SELL · HALF · HALFSELL (QQQ above SMA150)", ["BUY", "HOLD", "REDUCE", "SELL", "HALF", "HALFSELL"].every(function (k) { return seen[k + "/up"] > 0; }), seen);
t("…QQQ below SMA150 or missing → never a half kind", !seen["HALF/down"] && !seen["HALFSELL/down"] && !seen["HALF/none"] && !seen["HALFSELL/none"], seen);

console.log("== Model 8 label details ==");
// find a seed whose half lot is open on day 1–3 with QQQ up, and its twin with QQQ missing
var Q = qqqOf("up"), halfSeed = null;
for (var s2 = 1; s2 <= 400 && halfSeed == null; s2++) { var g = M.badgeOf({ symbol: "X", bars: bars(D400, path_(s2, 400)), asOf: ASOF, qqq: Q }); if (g && g.kind === "HALF") halfSeed = s2; }
var hb = M.badgeOf({ symbol: "NVDA", provider: "NVDA", bars: bars(D400, path_(halfSeed, 400)), asOf: ASOF, qqq: Q });
t("a half lot on day 1–3 → ◑ ครึ่งไม้ · tone half · tag M8 · day 1–3 · since = the cross date", hb && hb.icon === "◑" && hb.label === "ครึ่งไม้" && hb.tone === "half" && hb.model === "8" && hb.day >= 1 && hb.day <= 3 && /^\d{4}-\d{2}-\d{2}$/.test(hb.since) && hb.qqq === "ok", hb);
var hn = M.badgeOf({ symbol: "NVDA", provider: "NVDA", bars: bars(D400, path_(halfSeed, 400)), asOf: ASOF, qqq: null });
t("…the same stock before QQQ is known → its zone, qqq unknown, the hover says QQQ is unknown", hn && hn.kind === hn.zone && hn.qqq === "unknown" && /QQQ/.test(hn.title) && /ไม่รู้/.test(hn.title), hn);
var bb = M.badgeOf({ symbol: "PLTR", bars: bars(D400, D400.map(function (_, i) { return 50 + i * 0.4; })), asOf: ASOF, qqq: Q });
t("a steady climb → ▲ ซื้อ · tone buy · all three ✓ in the hover with SMA225 · judged on 30 ธ.ค. 2026 · no ฿", bb && bb.kind === "BUY" && bb.icon === "▲" && bb.label === "ซื้อ" && bb.tone === "buy" &&
  bb.conds.ema === true && bb.conds.sma === true && bb.conds.roc === true && bb.smaN === 225 && (bb.title.match(/✓/g) || []).length === 3 && /SMA225/.test(bb.title) && /30 ธ\.ค\. 2026/.test(bb.title) && !/฿/.test(bb.title) && /System Daily Trading/.test(bb.title), bb);
var sb = M.badgeOf({ symbol: "PLTR", bars: bars(D400, D400.map(function (_, i) { return 300 - i * 0.5; })), asOf: ASOF, qqq: Q });
t("a steady fall → ▼ ขาย · tone sell · ✗ in the hover · since a date, day ≥ 1", sb && sb.kind === "SELL" && sb.icon === "▼" && sb.label === "ขาย" && sb.tone === "sell" && /✗/.test(sb.title) && sb.day >= 1 && /^\d{4}-/.test(sb.since), sb);
var labels = { HOLD: ["●", "ถือ", "hold"], REDUCE: ["◐", "ลด 50%", "reduce"], HALFSELL: ["▼", "ขาย · ครึ่งไม้", "sell"] }, labelsOk = true;
Object.keys(labels).forEach(function (k) {
  for (var s3 = 1; s3 <= 400; s3++) {
    var x = M.badgeOf({ symbol: "X", bars: bars(D400, path_(s3, 400)), asOf: ASOF, qqq: Q });
    if (x && x.kind === k) { if (x.icon !== labels[k][0] || x.label !== labels[k][1] || x.tone !== labels[k][2]) labelsOk = false; return; }
  }
  labelsOk = false;
});
t("HOLD ● ถือ · REDUCE ◐ ลด 50% · HALFSELL ▼ ขาย · ครึ่งไม้ (tones hold / reduce / sell)", labelsOk);

console.log("== the walk's event on / after the half event (built prices) ==");
// a climb (BUY), a slow fall that stays above SMA 225 (REDUCE — the walk holds a half), then a short tail: EMA 12 crosses
// up, breaks again, and the close dips under SMA 225 — the walk SELLs the half it holds. Random tails never reach this
// (60,000 tried); these two tails were found by search from this prefix.
function builtCase(gap, steps) {
  var c = [], i;
  for (i = 0; i < 250; i++) c.push(Math.round(100 * Math.pow(1.003, i) * 100) / 100);
  for (var k = 0; k < 400; k++) {
    c.push(Math.round(c[c.length - 1] * 0.9975 * 100) / 100);
    var sm = global.AITechnicalIndicators.calculateSMA(c, 225);
    if (c.length > 270 && c[c.length - 1] / sm[sm.length - 1] - 1 < gap) break;
  }
  steps.forEach(function (st) { c.push(Math.round(c[c.length - 1] * (1 + st) * 100) / 100); });
  var dates = datesBack(c.length, LAST, false);
  var q = { bars: bars(dates, dates.map(function (_, j) { return Math.round((300 + j * 0.5) * 100) / 100; })), asOf: ASOF };
  var b = bars(dates, c);
  return { b: b, q: q, row: P8.rowOf("X", E.cleanSeries(b, ASOF), E.cleanSeries(q.bars, ASOF)) };
}
var tieC = builtCase(0.004, [0.0311, 0.0105, 0.014, 0.003, 0.0168, -0.0227, -0.0138, -0.0319, 0.0332, -0.0109]);
var tieB = M.badgeOf({ symbol: "X", bars: tieC.b, asOf: ASOF, qqq: tieC.q });
t("built: the half lot broke on the day the walk SELLs (a tie) → /model8 says HALFSELL and so does the label (▼ ขาย · ครึ่งไม้)",
  tieC.row.half && tieC.row.half.state === "broken" && tieC.row.zone === "REDUCE" && tieC.row.event.kind === "HALFSELL" && tieB && tieB.kind === "HALFSELL" && tieB.since === tieC.row.half.since,
  { row: tieC.row, badge: tieB && tieB.kind });
var newC = builtCase(0.02, [0.0224, 0.001, 0.0211, 0.0248, 0.0041, -0.0125, -0.0111, -0.0145, -0.0221, -0.0262, 0.0121]);
var newB = M.badgeOf({ symbol: "X", bars: newC.b, asOf: ASOF, qqq: newC.q });
t("built: the walk SELLs a day after the half lot broke (walk newer) → /model8 shows the walk's event, so the label is the zone (◐ ลด 50%)",
  newC.row.half && newC.row.half.state === "broken" && newC.row.zone === "REDUCE" && newC.row.event.kind === "SELL" && newC.row.event.date > newC.row.half.since && newB && newB.kind === "REDUCE",
  { row: newC.row, badge: newB && newB.kind });

console.log("== closes judged at the payload's fetchedAt ==");
var climb = D400.map(function (_, i) { return 50 + i * 0.4; });
var today = bars(datesBack(401, "2026-12-31", false), climb.concat([1]));   // 31 Dec crashes to 1 — not final at ASOF (12:00Z)
var fb = M.badgeOf({ symbol: "PLTR", bars: today, asOf: ASOF, qqq: Q });
t("a 31 Dec bar fetched 12:00Z on 31 Dec (not final for a stock) is left out → still BUY on 30 Dec", fb && fb.kind === "BUY" && fb.date === "2026-12-30", fb && { kind: fb.kind, date: fb.date });
var fb2 = M.badgeOf({ symbol: "PLTR", bars: today, asOf: Date.parse("2026-12-31T22:30:00Z"), qqq: Q });
t("…fetched after 22:00Z on 31 Dec it counts → SELL on 31 Dec", fb2 && fb2.kind === "SELL" && fb2.date === "2026-12-31", fb2 && { kind: fb2.kind, date: fb2.date });

console.log("== too few closes · closes only · odd input ==");
var short = M.badgeOf({ symbol: "NEW", bars: bars(D400.slice(-150), climb.slice(-150)), asOf: ASOF, qqq: Q });
t("150 closes (no SMA225 yet) → ○ สัญญาณไม่ครบ · tone none · hover says 225 closes are needed", short && short.kind === null && short.icon === "○" && short.label === "สัญญาณไม่ครบ" && short.tone === "none" && /225/.test(short.title), short);
var nav = M.badgeOf({ symbol: "K-USXNDQ-A(A)", closesOnly: { dates: D400, closes: climb }, asOf: null, qqq: null });
t("a fund's closes only (NAV) → Model 8 zone from them (BUY)", nav && nav.model === "8" && nav.kind === "BUY", nav && nav.kind);
var odd = [];
[null, undefined, {}, { bars: null }, { bars: "x" }, { bars: [null, 5, { date: "x", close: "y" }, { date: "2026-12-30", close: null }] }, { closesOnly: { dates: ["2026-12-30"], closes: [""] } }].forEach(function (inp) {
  try { var r = M.badgeOf(inp); odd.push(r === null ? "null" : r.kind === null ? "none" : "kind:" + r.kind); } catch (e) { odd.push("threw " + e.message); }
});
t("null / {} / bars null or junk / a close of \"\" → null (no data) — never a throw, never a zone from 0", odd.every(function (x) { return x === "null"; }), odd);
var xss = M.badgeOf({ symbol: "<img src=x>", bars: bars(D400, climb), asOf: ASOF, qqq: Q });
t("the symbol never reaches the hover text (no markup from a URL)", xss && xss.title.indexOf("<img") < 0, xss && xss.title);

console.log("== Model 9 for BTC / ETH = the crypto card ==");
var DC = datesBack(400, LAST, true), cOk = true, cSeen = {};
for (var s4 = 1; s4 <= 120; s4++) {
  var cb = bars(DC, path_(s4, 400));
  ["BTC-USD", "ETH-USD"].forEach(function (tk) {
    var series = {}; series[tk] = cb;
    var ats = {}; ats[tk] = ASOF;
    var row = C.scan({ series: series, ats: ats, now: ASOF }).rows.filter(function (r) { return r.ticker === tk; })[0];
    var got = M.badgeOf({ symbol: tk === "BTC-USD" ? "BTCUSD" : "ETH-USD", provider: tk, bars: cb, asOf: ASOF, qqq: null });
    cSeen[row.zone] = true;
    if (!got || got.model !== "9" || got.kind !== row.zone || got.since !== row.since || got.day !== row.day || got.qqq !== "na" || got.smaN !== 200) cOk = false;
  });
}
t("240 generated coin series → kind / since / day = SystemTradingCrypto.scan's row · tag 9 · SMA200 · never QQQ · BUY and SELL seen, never REDUCE", cOk && cSeen.BUY && cSeen.SELL && !cSeen.REDUCE, cSeen);
var c7 = M.badgeOf({ symbol: "BTCUSD", provider: "BTC-USD", bars: bars(DC, climb), asOf: ASOF, qqq: Q });
t("…a coin never shows a half kind, its hover opens with Model 9 · ซื้อ, names SMA200 and has no QQQ line", c7 && c7.kind === "BUY" && /^Model 9 · ซื้อ\n/.test(c7.title) && /SMA200/.test(c7.title) && !/QQQ/.test(c7.title), c7);
// Model 9 (2027-01-01): EMA 12 ≤ EMA 26 while still above SMA 200 is SELL for a coin (7C said REDUCE) — a long climb, then a
// short slide that turns the EMAs down but stays well above SMA 200
var bearCl = DC.map(function (_, i) { return i < 385 ? 50 + i * 0.4 : 50 + 384 * 0.4 - (i - 384) * 1.5; });
var bearSer = { "BTC-USD": bars(DC, bearCl) }, bearRow = C.scan({ series: bearSer, ats: { "BTC-USD": ASOF }, now: ASOF }).rows.filter(function (r) { return r.ticker === "BTC-USD"; })[0];
var c9 = M.badgeOf({ symbol: "BTCUSD", provider: "BTC-USD", bars: bars(DC, bearCl), asOf: ASOF, qqq: null });
t("EMA 12 below EMA 26 above SMA 200 (the card: SELL · ema ✗ · sma ✓) → ▼ ขาย · model 9 · the hover opens with Model 9 · ขาย and marks ✗ EMA12 > EMA26 · ✓ above SMA200",
  bearRow && bearRow.zone === "SELL" && bearRow.conds.ema === false && bearRow.conds.sma === true &&
  c9 && c9.model === "9" && c9.kind === "SELL" && c9.icon === "▼" && c9.tone === "sell" && /^Model 9 · ขาย\n/.test(c9.title) && /✗ EMA12 > EMA26/.test(c9.title) && /✓ ราคาปิดเหนือ SMA200/.test(c9.title) && c9.since === bearRow.since,
  { row: bearRow && { zone: bearRow.zone, conds: bearRow.conds, since: bearRow.since }, badge: c9 });

console.log("== markersOf: the arrows (2027-01-01 · /chart) = a day-by-day replay of the site's rules ==");
// the oracle: what /model8 shows as day 1 on each close — lib/public-8-signals.js rowOf on the closes up to that day
function oracle8(s, q) {   // s, q = cleaned [[date, close]]
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var d = s[i][0], r = P8.rowOf("X", s.slice(0, i + 1), q.filter(function (p) { return p[0] <= d; }));
    if (r.event && r.event.date === d) out.push({ date: d, kind: r.event.kind, model: "8" });
  }
  return out;
}
// …and what the System Daily Trading crypto card shows as day 1 (SystemTradingCrypto.scan on the closes up to that day · Model 9)
function oracle9(s, coin) {
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var ser = {}, ats = {}; ser[coin] = s.slice(0, i + 1); ats[coin] = ASOF;
    var row = C.scan({ series: ser, ats: ats, now: ASOF }).rows.filter(function (r) { return r.ticker === coin; })[0];
    if (row && row.since === s[i][0] && ["BUY", "SELL"].indexOf(row.zone) >= 0) out.push({ date: s[i][0], kind: row.zone, model: "9" });
  }
  return out;
}
var hasMarkers = typeof M.markersOf === "function";
var mk = function (inp) { return hasMarkers ? M.markersOf(inp) : null; };
var mMis = [], mCount = 0, mKinds = {};
["up", "down", "none"].forEach(function (qk) {
  var qqq = qqqOf(qk), qClean = qqq ? E.cleanSeries(qqq.bars, qqq.asOf) : [];
  for (var seed = 1; seed <= 16; seed++) {
    var b = bars(D400, path_(seed, 400)), want = oracle8(E.cleanSeries(b, ASOF), qClean);
    var got = mk({ symbol: "X", provider: "X", bars: b, asOf: ASOF, qqq: qqq });
    mCount += want.length;
    want.forEach(function (w) { mKinds[w.kind + "/" + qk] = (mKinds[w.kind + "/" + qk] || 0) + 1; });
    if (JSON.stringify(got) !== JSON.stringify(want)) mMis.push({ seed: seed, qqq: qk, want: want.length, got: got && got.length, firstWant: want[0], firstGot: got && got[0] });
  }
});
t("stock arrows = day-by-day /model8 replay (rowOf on each prefix) — 16 seeds × QQQ up / down / none", hasMarkers && mMis.length === 0, mMis.slice(0, 3));
t("…the sweep is not empty: ≥ 40 arrows, HALF with QQQ up, no half kind with QQQ missing", mCount >= 40 && mKinds["HALF/up"] > 0 && !mKinds["HALF/none"] && !mKinds["HALFSELL/none"], mKinds);
// random tails never break a half lot as /model8's newest event (see the built cases above) — the built tie case does
var tieWant = oracle8(E.cleanSeries(tieC.b, ASOF), E.cleanSeries(tieC.q.bars, ASOF)), tieGot = mk({ symbol: "X", bars: tieC.b, asOf: ASOF, qqq: tieC.q });
var newWant = oracle8(E.cleanSeries(newC.b, ASOF), E.cleanSeries(newC.q.bars, ASOF)), newGot = mk({ symbol: "X", bars: newC.b, asOf: ASOF, qqq: newC.q });
// on the tie day itself /model8 said SELL (the zone was SELL, so the broken half lot reads as a sell); two closes later
// the zone is REDUCE and it shows that day's event as HALFSELL — the arrow keeps what it showed ON the day
t("built cases: arrows = the replay — the tie day is the SELL /model8 showed that day · a HALFSELL then the walk's SELL the next day", hasMarkers && JSON.stringify(tieGot) === JSON.stringify(tieWant) && JSON.stringify(newGot) === JSON.stringify(newWant) &&
  tieWant.some(function (m) { return m.kind === "SELL" && m.date === tieC.row.half.since; }) && newWant.some(function (m) { return m.kind === "HALFSELL" && m.date === newC.row.half.since; }) && newWant.some(function (m) { return m.kind === "SELL" && m.date > newC.row.half.since; }), { tieWant: tieWant.slice(-3), tieGot: tieGot && tieGot.slice(-3), newWant: newWant.slice(-3), newGot: newGot && newGot.slice(-3) });
var cMis = [], cCount = 0, cKinds = {};
for (var s5 = 1; s5 <= 12; s5++) {
  var cb5 = bars(DC, path_(s5 + 50, 400));
  ["BTC-USD", "ETH-USD"].forEach(function (tk) {
    var want = oracle9(E.cleanSeries(cb5, ASOF, { allDay: true }), tk);
    var got = mk({ symbol: tk === "BTC-USD" ? "BTC" : "ETH", provider: tk, bars: cb5, asOf: ASOF, qqq: null });
    cCount += want.length;
    (got || []).forEach(function (m) { cKinds[m.kind + "/" + m.model] = (cKinds[m.kind + "/" + m.model] || 0) + 1; });
    if (JSON.stringify(got) !== JSON.stringify(want)) cMis.push({ seed: s5, tk: tk, want: want.length, got: got && got.length, firstWant: want[0], firstGot: got && got[0] });
  });
}
t("BTC / ETH arrows = day-by-day crypto-card replay (scan on each prefix) — 12 seeds each · ≥ 20 arrows", hasMarkers && cMis.length === 0 && cCount >= 20, { mis: cMis.slice(0, 3), count: cCount });
t("…coin arrows are only BUY / SELL, all tagged model 9 — never REDUCE (Model 9 has no half step)", Object.keys(cKinds).length > 0 && Object.keys(cKinds).every(function (k) { return k === "BUY/9" || k === "SELL/9"; }) && cKinds["BUY/9"] > 0 && cKinds["SELL/9"] > 0, cKinds);
var bearM = mk({ symbol: "BTC", provider: "BTC-USD", bars: bars(DC, bearCl), asOf: ASOF, qqq: null }), bearLast = bearM && bearM[bearM.length - 1];
t("the climb-then-slide coin: its last arrow is ▼ SELL on the day the EMAs turned (the card's since) — no REDUCE arrow", bearLast && bearLast.kind === "SELL" && bearLast.model === "9" && bearLast.date === bearRow.since && bearM.every(function (m) { return m.kind !== "REDUCE"; }), bearM && bearM.slice(-3));
var early = mk({ symbol: "PLTR", bars: today, asOf: ASOF, qqq: Q }), late = mk({ symbol: "PLTR", bars: today, asOf: Date.parse("2026-12-31T22:30:00Z"), qqq: Q });
t("a 31 Dec bar not final at asOf (12:00Z) never gets an arrow · after 22:00Z it does (SELL)", hasMarkers && early.every(function (m) { return m.date !== "2026-12-31"; }) &&
  late.some(function (m) { return m.date === "2026-12-31" && m.kind === "SELL"; }), { early: early && early.slice(-2), late: late && late.slice(-2) });
t("short series (224 closes, no SMA225 yet) → []", hasMarkers && JSON.stringify(mk({ symbol: "NEW", bars: bars(D400.slice(-224), climb.slice(-224)), asOf: ASOF, qqq: Q })) === "[]");
var oddM = [];
[null, undefined, {}, { bars: null }, { bars: "x" }, { bars: [null, 5, { date: "x", close: "y" }, { date: "2026-12-30", close: null }] }, { closesOnly: { dates: "x", closes: null } }, { symbol: "BTC", bars: [{ date: "2026-12-30", close: "" }] }].forEach(function (inp) {
  try { var r = mk(inp); oddM.push(Array.isArray(r) && r.length === 0 ? "[]" : JSON.stringify(r)); } catch (e) { oddM.push("threw " + e.message); }
});
t("odd input never throws and gives []", hasMarkers && oddM.every(function (x) { return x === "[]"; }), oddM);
t("ARROW: the six kinds with exact icon / label / tone / pos / shape", JSON.stringify(M.ARROW) === JSON.stringify({
  BUY: { icon: "▲", label: "ซื้อ", tone: "buy", pos: "below", shape: "arrowUp" },
  HALF: { icon: "◑", label: "ครึ่งไม้", tone: "half", pos: "below", shape: "circle" },
  TOPUP: { icon: "▲", label: "เติมกลับ", tone: "buy", pos: "below", shape: "arrowUp" },
  REDUCE: { icon: "◐", label: "ลด 50%", tone: "reduce", pos: "above", shape: "circle" },
  SELL: { icon: "▼", label: "ขาย", tone: "sell", pos: "above", shape: "arrowDown" },
  HALFSELL: { icon: "▼", label: "ขาย · ครึ่งไม้", tone: "sell", pos: "above", shape: "arrowDown" }
}), M.ARROW);
// final review 2027-01-01: a 24-hour Yahoo pair that is not BTC / ETH has no model on this site — Model 8 is for
// stocks (judged at the stock close, so an arrow could land on a day still open) and Model 9 only covers BTC / ETH
var solB = bars(DC, path_(51, 400));
t("SOL-USD / DOGE-USD (24-hour pairs, not BTC / ETH) → modelFor null · badgeOf null · markersOf [] — BTC-USD stays 9, DDOG / K-USXNDQ-A(A) stay 8",
  M.modelFor("SOL-USD", "SOL-USD") === null && M.modelFor("DOGE-USD") === null && M.modelFor("X", "SOL-USD") === null &&
  M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: solB, asOf: ASOF, qqq: Q }) === null &&
  hasMarkers && JSON.stringify(mk({ symbol: "SOL-USD", provider: "SOL-USD", bars: solB, asOf: ASOF, qqq: Q })) === "[]" &&
  M.modelFor("BTC-USD", "BTC-USD") === "9" && M.modelFor("DDOG", "DDOG") === "8" && M.modelFor("K-USXNDQ-A(A)") === "8",
  [M.modelFor("SOL-USD", "SOL-USD"), M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: solB, asOf: ASOF, qqq: Q })]);
var D1500 = datesBack(1500, LAST, false);
var q1500 = { bars: bars(D1500, D1500.map(function (_, i) { return Math.round((200 + i * 0.3) * 100) / 100; })), asOf: ASOF };
var t0 = Date.now(), big = mk({ symbol: "X", bars: bars(D1500, path_(7, 1500)), asOf: ASOF, qqq: q1500 }), took = Date.now() - t0;
t("1500 weekday closes + QQQ: markersOf in < 1500 ms (Node) — took " + took + " ms", hasMarkers && Array.isArray(big) && big.length > 0 && took < 1500, took);

// ============================================================
// 2027-01-02 acm-4 — the /chart model picker (docs/superpowers/specs/2027-01-02-chart-model-picker-design.md): input.model
// "7C" | "8" | "9" answers that model for any asset · no model = the automatic answer above, unchanged
// ============================================================
console.log("== zones7C = /model7c's zonesOf (lib/public-7c-signals.js) ==");
var hasZ7 = typeof M.zones7C === "function";
var z7Sets = [1, 2, 3, 4, 5].map(function (sd) { return path_(sd, 400); }).concat([climb.slice(-150), (function () { var c = path_(9, 300); c[240] = null; c[250] = ""; c[260] = NaN; return c; })()]);
t("zones7C(closes) = P7.zonesOf(closes) on 5 generated paths · 150 closes · closes with null / \"\" / NaN", hasZ7 && z7Sets.every(function (c) { return JSON.stringify(M.zones7C(c)) === JSON.stringify(P7.zonesOf(c)); }));
t("MODELS = [\"7C\", \"8\", \"9\"] · VERSION acm-5", JSON.stringify(M.MODELS) === JSON.stringify(["7C", "8", "9"]) && M.VERSION === "acm-5", [M.MODELS, M.VERSION]);

console.log("== explicit model on a stock (NVDA) ==");
function lastOf(a) { for (var i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; }
var e7 = [], e9 = [], k7 = {}, same8 = true, trial7 = true;
for (var s6 = 1; s6 <= 10; s6++) {
  var b6 = bars(D400, path_(s6, 400)), s6c = E.cleanSeries(b6, ASOF), c6 = s6c.map(function (p) { return p[1]; });
  var in6 = { symbol: "NVDA", provider: "NVDA", bars: b6, asOf: ASOF, qqq: Q };
  // 7C: the zone of /model7c · the arrows = /model7c's walk on its zones
  var z7 = P7.zonesOf(c6), days7 = [];
  s6c.forEach(function (p, i) { if (z7[i]) days7.push({ date: p[0], zone: z7[i] }); });
  var want7 = P7.walk(days7).events.map(function (ev) { return { date: ev.date, kind: ev.kind, model: "7C" }; });
  var b7 = M.badgeOf(Object.assign({ model: "7C" }, in6)), m7 = M.markersOf(Object.assign({ model: "7C" }, in6));
  want7.forEach(function (w) { k7[w.kind] = true; });
  if (!b7 || b7.model !== "7C" || b7.smaN !== 200 || b7.kind !== lastOf(z7) || b7.zone !== lastOf(z7) || JSON.stringify(m7) !== JSON.stringify(want7)) e7.push({ seed: s6, kind: b7 && b7.kind, want: lastOf(z7), m: m7 && m7.length, w: want7.length });
  if (!b7 || b7.trial !== true || b7.systemModel !== "8") trial7 = false;
  // 8: the automatic answer (the stock's own model) — the same object, trial false
  var a8 = M.badgeOf(in6), x8 = M.badgeOf(Object.assign({ model: "8" }, in6));
  if (JSON.stringify(a8) !== JSON.stringify(x8) || !x8 || x8.trial !== false || JSON.stringify(M.markersOf(in6)) !== JSON.stringify(M.markersOf(Object.assign({ model: "8" }, in6)))) same8 = false;
  // 9: the card's rule (SystemTradingCrypto.zonesOf) on the stock's closes · arrows on the first day of a BUY / SELL run
  var z9 = C.zonesOf(c6), want9 = [];
  s6c.forEach(function (p, i) { if ((z9[i] === "BUY" || z9[i] === "SELL") && (i === 0 || z9[i - 1] !== z9[i])) want9.push({ date: p[0], kind: z9[i], model: "9" }); });
  var b9 = M.badgeOf(Object.assign({ model: "9" }, in6)), m9 = M.markersOf(Object.assign({ model: "9" }, in6));
  if (!b9 || b9.model !== "9" || b9.smaN !== 200 || b9.kind !== lastOf(z9) || b9.trial !== true || JSON.stringify(m9) !== JSON.stringify(want9)) e9.push({ seed: s6, kind: b9 && b9.kind, want: lastOf(z9), m: m9 && m9.length, w: want9.length });
}
t("7C on 10 stocks: zone = last /model7c zone · SMA200 · arrows = P7.walk events tagged 7C", hasZ7 && e7.length === 0, e7.slice(0, 3));
t("…the 7C arrows reach BUY · REDUCE · TOPUP · SELL across the seeds", k7.BUY && k7.REDUCE && k7.TOPUP && k7.SELL, k7);
t("…7C on a stock is a what-if: trial true · systemModel 8", trial7);
t("8 on a stock = the automatic answer (badge + arrows identical) · trial false", same8);
t("9 on 10 stocks: zone = last SystemTradingCrypto.zonesOf · SMA200 · arrows = first day of each BUY / SELL run · trial true", e9.length === 0, e9.slice(0, 3));
var nv7 = M.badgeOf({ symbol: "NVDA", provider: "NVDA", bars: bars(D400, path_(3, 400)), asOf: ASOF, qqq: Q, model: "7C" });
t("7C hover: opens with Model 7C · names SMA200 · says the system uses Model 8 on NVDA and this is a try, second to last", nv7 && /^Model 7C · /.test(nv7.title) && /SMA200/.test(nv7.title) && !/SMA225/.test(nv7.title) &&
  nv7.title.split("\n").slice(-2)[0] === "ระบบใช้ Model 8 กับ NVDA — นี่คือการลองดู ไม่ใช่สัญญาณที่ระบบใช้", nv7 && nv7.title);
var nv8 = M.badgeOf({ symbol: "NVDA", provider: "NVDA", bars: bars(D400, path_(3, 400)), asOf: ASOF, qqq: Q, model: "8" });
t("…8 on NVDA (its own model) has no try line", nv8 && nv8.title.indexOf("นี่คือการลองดู") < 0);
var xssTry = M.badgeOf({ symbol: "<img src=x onerror=1>", provider: "NVDA", bars: bars(D400, climb), asOf: ASOF, qqq: Q, model: "7C" });
t("the try line names the symbol with ticker characters only (no markup from a URL)", xssTry && xssTry.trial === true && xssTry.title.indexOf("<") < 0 && xssTry.title.indexOf("นี่คือการลองดู") >= 0, xssTry && xssTry.title);
t("an unknown model (\"7\", 9, null) → the automatic answer", ["7", 9, null, "x"].every(function (mv) {
  var inp = { symbol: "NVDA", provider: "NVDA", bars: bars(D400, path_(3, 400)), asOf: ASOF, qqq: Q };
  return JSON.stringify(M.badgeOf(Object.assign({ model: mv }, inp))) === JSON.stringify(M.badgeOf(inp));
}));

console.log("== explicit model on BTC / ETH · a 24-hour pair ==");
var c9Same = true;
[61, 62, 63].forEach(function (sd) {
  var cb6 = bars(DC, path_(sd, 400));
  ["BTC-USD", "ETH-USD"].forEach(function (tk) {
    var inp = { symbol: tk, provider: tk, bars: cb6, asOf: ASOF, qqq: null };
    var x = M.badgeOf(Object.assign({ model: "9" }, inp));
    if (JSON.stringify(x) !== JSON.stringify(M.badgeOf(inp)) || !x || x.trial !== false || x.systemModel !== "9") c9Same = false;
    if (JSON.stringify(M.markersOf(Object.assign({ model: "9" }, inp))) !== JSON.stringify(oracle9(E.cleanSeries(cb6, ASOF, { allDay: true }), tk))) c9Same = false;
  });
});
t("9 on BTC / ETH = the automatic answer = the card (badge · arrows = the card replay) · trial false", c9Same);
// a coin's 31 Dec bar at 23:00Z 31 Dec: final for a stock (22:00Z) but not for a 24-hour market (00:00Z 1 Jan)
var coin31 = bars(datesBack(401, "2026-12-31", true), climb.concat([1])), at2300 = Date.parse("2026-12-31T23:00:00Z");
var btc8 = M.badgeOf({ symbol: "BTC-USD", provider: "BTC-USD", bars: coin31, asOf: at2300, qqq: Q, model: "8" });
var btc7 = M.badgeOf({ symbol: "BTC-USD", provider: "BTC-USD", bars: coin31, asOf: at2300, qqq: Q, model: "7C" });
t("8 / 7C on BTC read the 24-hour close: at 23:00Z the 31 Dec bar is not final → judged on 30 Dec (BUY) · trial true · systemModel 9",
  btc8 && btc8.date === "2026-12-30" && btc8.kind === "BUY" && btc8.trial === true && btc8.systemModel === "9" && btc8.model === "8" &&
  btc7 && btc7.date === "2026-12-30" && btc7.kind === "BUY", [btc8 && btc8.date, btc8 && btc8.kind, btc7 && btc7.date]);
var m8coin = M.markersOf({ symbol: "BTC-USD", provider: "BTC-USD", bars: coin31, asOf: at2300, qqq: Q, model: "8" });
t("…and no arrow on that open bar", Array.isArray(m8coin) && m8coin.every(function (m) { return m.date !== "2026-12-31" && m.model === "8"; }), m8coin && m8coin.slice(-2));
var sol8 = M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: solB, asOf: ASOF, qqq: Q, model: "8" });
t("SOL-USD on 8 (no system model): a label · trial true · systemModel null · the hover says the system has no model for SOL-USD",
  sol8 && sol8.model === "8" && sol8.trial === true && sol8.systemModel === null && sol8.title.indexOf("ระบบยังไม่ใช้ model กับ SOL-USD — นี่คือการลองดู") >= 0, sol8 && sol8.title);
t("…SOL-USD with no model stays null / [] (the automatic answer)", M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: solB, asOf: ASOF, qqq: Q }) === null &&
  JSON.stringify(M.markersOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: solB, asOf: ASOF, qqq: Q })) === "[]");
t("SOL-USD on 7C / 9 → arrows tagged 7C / 9", ["7C", "9"].every(function (mv) { var m = M.markersOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: solB, asOf: ASOF, qqq: null, model: mv }); return Array.isArray(m) && m.length > 0 && m.every(function (x) { return x.model === mv; }); }));

console.log("== Model 8 on a 24-hour asset: a half lot crossed on a Saturday / Sunday does not count ==");
// a long slide (far under SMA 225 — the zone stays SELL, no all-three), then a bounce: EMA 12 crosses up on bar x · `after`
// = the closes that follow the cross · the dates are shifted so the cross lands on `crossDate`
var TI = global.AITechnicalIndicators;
function crossCase(crossDate, after) {
  var c = [];
  for (var i = 0; i < 320; i++) c.push(Math.round(300 * Math.pow(0.997, i) * 100) / 100);
  for (var k = 0; k < 30; k++) {
    c.push(Math.round(c[c.length - 1] * 1.02 * 100) / 100);
    var e12 = TI.calculateEMA(c, 12), e26 = TI.calculateEMA(c, 26), n = c.length;
    if (e12[n - 1] > e26[n - 1] && e12[n - 2] <= e26[n - 2]) break;
  }
  var x = c.length - 1;
  after.forEach(function (st) { c.push(Math.round(c[c.length - 1] * (1 + st) * 100) / 100); });
  var t0 = Date.parse(crossDate + "T00:00:00Z") - x * DAY;
  var dates = c.map(function (_, j) { return new Date(t0 + j * DAY).toISOString().slice(0, 10); });
  return { b: bars(dates, c), cross: crossDate, dates: dates, x: x };
}
function dow(d) { return new Date(Date.parse(d + "T00:00:00Z")).getUTCDay(); }
var SAT = "2026-12-12", TUE = "2026-12-15";
var weekOk = dow(SAT) === 6 && dow(TUE) === 2;
var openSat = crossCase(SAT, [0.01, 0.01]), openTue = crossCase(TUE, [0.01, 0.01]);   // open on day 3 (the close two days after the cross)
var bSat = M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: openSat.b, asOf: ASOF, qqq: Q, model: "8" });
var bTue = M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: openTue.b, asOf: ASOF, qqq: Q, model: "8" });
t("control: EMA 12 crossed up on a Tuesday (QQQ above SMA 150) → ◑ ครึ่งไม้ day 3", weekOk && bTue && bTue.kind === "HALF" && bTue.since === TUE && bTue.day === 3, bTue && { kind: bTue.kind, since: bTue.since, day: bTue.day });
t("the same cross on a Saturday → no half lot (the zone) · the hover says the weekend cross does not count",
  weekOk && bSat && bSat.kind === bSat.zone && bSat.kind !== "HALF" && bSat.title.indexOf("EMA12 ตัดขึ้นวันเสาร์-อาทิตย์ — QQQ ไม่มีราคาปิดวันนั้น ไม่นับครึ่งไม้") >= 0, bSat && { kind: bSat.kind, zone: bSat.zone, title: bSat.title });
// broken: up two days, then down until EMA 12 turns under EMA 26 — on a weekday
var brokeDrops = [0.01, 0.01, -0.05, -0.05, -0.05, -0.05];
var brkSat = crossCase(SAT, brokeDrops), brkTue = crossCase(TUE, brokeDrops);
var mSat = M.markersOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: brkSat.b, asOf: ASOF, qqq: Q, model: "8" });
var mTue = M.markersOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: brkTue.b, asOf: ASOF, qqq: Q, model: "8" });
t("control arrows: a Tuesday cross → ◑ HALF on the cross day and a sell arrow when it broke", mTue.some(function (m) { return m.kind === "HALF" && m.date === TUE; }) &&
  mTue.some(function (m) { return (m.kind === "SELL" || m.kind === "HALFSELL") && m.date > TUE; }), mTue.slice(-3));
t("a Saturday cross → no HALF, no HALFSELL, no sell arrow from its break (nothing after the cross)", mSat.every(function (m) { return m.date < SAT; }), mSat.slice(-3));
var mSatBtc = M.markersOf({ symbol: "BTC-USD", provider: "BTC-USD", bars: brkSat.b, asOf: ASOF, qqq: Q, model: "8" });
t("…the same on BTC-USD under 8", mSatBtc.every(function (m) { return m.date < SAT; }), mSatBtc.slice(-3));
var stockSat = M.badgeOf({ symbol: "NVDA", provider: "NVDA", bars: openTue.b, asOf: ASOF, qqq: Q, model: "8" });
t("a stock is never weekend-filtered (the filter is 24-hour assets only)", stockSat && stockSat.title.indexOf("วันเสาร์-อาทิตย์") < 0);
// final review 2027-01-02 (Important 1): a US market holiday is the same case — QQQ has no close on a weekday (Thanksgiving
// 2026-11-26) yet has closes after it → the chip said ครึ่งไม้ while the arrows never did (and a lone sell arrow later)
var THU = "2026-11-26", QH = { bars: Q.bars.filter(function (b) { return b.date !== THU; }), asOf: Q.asOf };
var holOk = dow(THU) === 4 && Q.bars.some(function (b) { return b.date === THU; }) && QH.bars.length === Q.bars.length - 1;
var openThu = crossCase(THU, [0.01, 0.01]), brkThu = crossCase(THU, brokeDrops);
var bHolCtl = M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: openThu.b, asOf: ASOF, qqq: Q, model: "8" });
t("control: a Thursday cross with a QQQ close that day → ◑ ครึ่งไม้ day 3 (the rule keys on QQQ's missing close, not the weekday)",
  holOk && bHolCtl && bHolCtl.kind === "HALF" && bHolCtl.since === THU && bHolCtl.day === 3, bHolCtl && { kind: bHolCtl.kind, since: bHolCtl.since });
var bHol = M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: openThu.b, asOf: ASOF, qqq: QH, model: "8" });
t("the same cross on a US market holiday (QQQ has no close that day, closes after it) → no half lot · the hover names the day the US market was closed",
  holOk && bHol && bHol.kind === bHol.zone && bHol.kind !== "HALF" &&
  bHol.title.indexOf("EMA12 ตัดขึ้น 26 พ.ย. 2026 วันที่ตลาดหุ้นสหรัฐปิด — QQQ ไม่มีราคาปิดวันนั้น ไม่นับครึ่งไม้") >= 0 && bHol.title.indexOf("QQQ: ยังไม่รู้ราคา") < 0,
  bHol && { kind: bHol.kind, zone: bHol.zone, title: bHol.title });
var mHol = M.markersOf({ symbol: "BTC-USD", provider: "BTC-USD", bars: brkThu.b, asOf: ASOF, qqq: QH, model: "8" });
var mHolCtl = M.markersOf({ symbol: "BTC-USD", provider: "BTC-USD", bars: brkThu.b, asOf: ASOF, qqq: Q, model: "8" });
t("…arrows: a holiday cross → no HALF, no HALFSELL, no lone sell arrow from its break · control (QQQ close that day) → ◑ HALF on the cross day",
  holOk && mHol.every(function (m) { return m.date < THU; }) && mHolCtl.some(function (m) { return m.kind === "HALF" && m.date === THU; }), { hol: mHol.slice(-3), ctl: mHolCtl.slice(-3) });
var qEnds = { bars: Q.bars.filter(function (b) { return b.date < THU; }), asOf: Q.asOf };
var bEnds = M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: openThu.b, asOf: ASOF, qqq: qEnds, model: "8" });
t("QQQ that simply ends before the cross (not known yet) stays \"QQQ: ยังไม่รู้ราคา\" — not the market-closed line",
  bEnds && bEnds.kind !== "HALF" && /QQQ: ยังไม่รู้ราคา/.test(bEnds.title) && bEnds.title.indexOf("ตลาดหุ้นสหรัฐปิด") < 0, bEnds && bEnds.title);
var stockHol = M.badgeOf({ symbol: "NVDA", provider: "NVDA", bars: openThu.b, asOf: ASOF, qqq: QH, model: "8" });
t("a stock is never holiday-filtered either (24-hour assets only · /asset unchanged)", stockHol && stockHol.title.indexOf("ตลาดหุ้นสหรัฐปิด") < 0, stockHol && stockHol.title);
// Review Focus 4: QQQ missing (its fetch failed) on a 24-hour asset under 8 → no half lot, the QQQ line, no throw
var noQ = null;
try { noQ = M.badgeOf({ symbol: "SOL-USD", provider: "SOL-USD", bars: openTue.b, asOf: ASOF, qqq: null, model: "8" }); } catch (e) { noQ = { threw: e.message }; }
t("QQQ missing on SOL-USD under 8 → no half lot · the hover says QQQ is unknown · no throw", noQ && noQ.kind !== "HALF" && /QQQ: ยังไม่รู้ราคา/.test(noQ.title || ""), noQ);

console.log("== too few closes for the model's SMA (Review Focus 5) ==");
var few = bars(D400.slice(-180), climb.slice(-180)), fewOk = true, fewInfo = [];
["7C", "8", "9"].forEach(function (mv) {
  var b = M.badgeOf({ symbol: "NEW", provider: "NEW", bars: few, asOf: ASOF, qqq: Q, model: mv }), m = M.markersOf({ symbol: "NEW", provider: "NEW", bars: few, asOf: ASOF, qqq: Q, model: mv });
  var need = mv === "8" ? "อย่างน้อย 225 วัน" : "อย่างน้อย 200 วัน";
  fewInfo.push([mv, b && b.kind, b && b.smaN, m && m.length]);
  if (!b || b.kind !== null || b.label !== "สัญญาณไม่ครบ" || b.title.indexOf(need) < 0 || !Array.isArray(m) || m.length !== 0) fewOk = false;
});
t("180 closes → สัญญาณไม่ครบ naming 200 days (7C / 9) and 225 (8) · no arrows", fewOk, fewInfo);
var oddX = [];
["7C", "9"].forEach(function (mv) {
  [null, {}, { bars: "x" }, { bars: [null, 5, { date: "x", close: "y" }] }].forEach(function (inp) {
    try { var i2 = inp ? Object.assign({ model: mv }, inp) : inp; var r = M.badgeOf(i2), m = M.markersOf(i2); oddX.push((r === null ? "null" : "kind:" + r.kind) + "/" + (Array.isArray(m) && !m.length ? "[]" : "x")); } catch (e) { oddX.push("threw " + e.message); }
  });
});
t("7C / 9 with odd input → null / [] — never a throw", oddX.every(function (x) { return x === "null/[]"; }), oddX);

// 2027-01-02 acm-5 — the /chart QQQ pill (spec 2027-01-02-chart-qqq-gate-design.md): where QQQ stands against its SMA 150
// on its latest final close, the verdict from Model8Rules.qqqOkOn on the chip's own QQQ closes (cleanSeries at fetchedAt)
console.log("== qqqGate — the /chart QQQ pill (acm-5) ==");
var hasGate = typeof M.qqqGate === "function";
function gate(q) { try { return hasGate ? M.qqqGate(q) : null; } catch (e) { return { threw: e.message }; } }
function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
var RULE_LINE = "ครึ่งไม้ Model 8: หุ้นที่ยังไม่ครบ 3 ข้อ และ EMA12 ตัดขึ้น EMA26 ในวันที่ QQQ ปิดไม่ต่ำกว่า SMA150 ของ QQQ";
var gDn = gate(qqqOf("down")), gUp = gate(qqqOf("up"));
t("QQQ falling → below · 30 ธ.ค. close 360.60 vs SMA150 405.30 (mean of the last 150) · pct −11.03",
  hasGate && gDn && gDn.state === "below" && gDn.date === LAST && gDn.close === 360.6 && Math.abs(gDn.sma - 405.3) < 1e-9 && Math.abs(gDn.pct - (360.6 / 405.3 - 1) * 100) < 1e-9, gDn);
t("…text: QQQ ใต้ SMA150 11.0% · EMA ตัดขึ้นใหม่ไม่นับครึ่งไม้ · hover: the rule + QQQ ปิด 30 ธ.ค. 2026: 360.60 · SMA150 405.30",
  gDn && gDn.text === "QQQ ใต้ SMA150 11.0% · EMA ตัดขึ้นใหม่ไม่นับครึ่งไม้" && gDn.title === RULE_LINE + "\nQQQ ปิด 30 ธ.ค. 2026: 360.60 · SMA150 405.30", gDn && [gDn.text, gDn.title]);
t("QQQ rising → above · text: QQQ เหนือ SMA150 8.1% · EMA ตัดขึ้นใหม่นับครึ่งไม้ได้",
  gUp && gUp.state === "above" && gUp.pct > 0 && gUp.text === "QQQ เหนือ SMA150 8.1% · EMA ตัดขึ้นใหม่นับครึ่งไม้ได้", gUp && [gUp.state, gUp.text]);
var flat = bars(D400, D400.map(function () { return 100; })), gEq = gate({ bars: flat, asOf: ASOF });
t("close exactly on SMA150 → above (the rule is \"not below\") · text says เท่ากับ SMA150 · นับครึ่งไม้ได้",
  gEq && gEq.state === "above" && gEq.text === "QQQ เท่ากับ SMA150 · EMA ตัดขึ้นใหม่นับครึ่งไม้ได้", gEq && [gEq.state, gEq.text]);
var near = D400.map(function (_, i) { return i === 399 ? 99.6 : 100; }), gNear = gate({ bars: bars(D400, near), asOf: ASOF });
t("under 1% away → 2 decimals (ใต้ SMA150 0.40%) — never a lying 0.0%", gNear && gNear.state === "below" && /^QQQ ใต้ SMA150 0\.40% · /.test(gNear.text), gNear && gNear.text);
var oddG = [null, undefined, {}, { bars: [] }, { bars: "x" }, { bars: [null, 5, { date: "x", close: "y" }] }, 7].map(function (q) { var g = gate(q); return g && g.state + "|" + g.text; });
t("no QQQ / odd input → unknown · QQQ: ยังไม่รู้ราคา · ยังบอกครึ่งไม้ไม่ได้ · never a throw",
  hasGate && oddG.every(function (x) { return x === "unknown|QQQ: ยังไม่รู้ราคา · ยังบอกครึ่งไม้ไม่ได้"; }), oddG);
var gShort = gate({ bars: qqqOf("down").bars.slice(-120), asOf: ASOF });
t("120 closes → short · QQQ: แท่งไม่พอคิด SMA150 · hover names 120 of the 150 days needed",
  gShort && gShort.state === "short" && gShort.text === "QQQ: แท่งไม่พอคิด SMA150" && gShort.title.indexOf("120") > 0 && gShort.title.indexOf("150") > 0, gShort);
var gOpen = gate({ bars: qqqOf("down").bars, asOf: Date.parse("2026-12-30T20:00:00Z") });
t("before 22:00 UTC the 30 Dec bar is not final → the pill reads 29 Dec (the chip's cleanSeries)", gOpen && gOpen.date === "2026-12-29" && gOpen.close === Math.round((600 - 398 * 0.6) * 100) / 100, gOpen && [gOpen.date, gOpen.close]);
var junkB = qqqOf("down").bars.slice(), cleanB = junkB.slice();
junkB.splice(300, 0, { date: "2026-08-15", close: null }, { date: "2026-08-16", close: "" }, { date: "2026-08-17", close: NaN });
var gJ = gate({ bars: junkB, asOf: ASOF }), gC = gate({ bars: cleanB, asOf: ASOF });
t("null / \"\" / NaN closes are skipped — never a 0 in the SMA", gJ && gC && gJ.state === gC.state && gJ.sma === gC.sma && gJ.close === gC.close, gJ && gC && [gJ.sma, gC.sma]);
var agree = 0, disagree = [];
for (var gs = 1; gs <= 40; gs++) {
  var gn = 150 + gs * 6, gcl = path_(900 + gs, 400).slice(-gn), gd = D400.slice(-gn), gg = gate({ bars: bars(gd, gcl), asOf: ASOF });
  var want = R8.qqqOkOn(gd.map(function (d, i) { return [d, gcl[i]]; }), gd[gd.length - 1]);
  var smaOk = gg && Math.abs(gg.sma - mean(gcl.slice(-150))) < 1e-9, signOk = gg && (gg.state === "above" ? gg.pct >= 0 : gg.pct < 0);
  if (gg && gg.state === (want ? "above" : "below") && smaOk && signOk) agree++; else disagree.push([gs, gg && gg.state, want]);
}
t("40 generated QQQ paths → state = Model8Rules.qqqOkOn (the half-lot rule's own test) · sma = mean of the last 150 · pct sign agrees", hasGate && agree === 40, disagree.slice(0, 3));
// final review (2027-01-02): the pill takes the asset's latest closed day — QQQ without a close on that day must never give
// a verdict from an older day (the chip says QQQ unknown / a weekend cross does not count at that moment)
function gateOn(q, d) { try { return hasGate ? M.qqqGate(q, d) : null; } catch (e) { return { threw: e.message }; } }
var gStale = gateOn(qqqOf("up"), "2026-12-31");
t("QQQ's copy ends 30 Dec, the asset's latest day is Thu 31 Dec → stale · QQQ: ยังไม่มีราคาปิด 31 ธ.ค. 2026 · ยังบอกครึ่งไม้ไม่ได้ (no verdict)",
  gStale && gStale.state === "stale" && gStale.text === "QQQ: ยังไม่มีราคาปิด 31 ธ.ค. 2026 · ยังบอกครึ่งไม้ไม่ได้" && gStale.title.indexOf("QQQ ปิดล่าสุด 30 ธ.ค. 2026") > 0, gStale);
var gSat = gateOn(qqqOf("up"), "2027-01-02");
t("a 24-hour asset's latest day is Sat 2 Jan (QQQ ends 30 Dec) → closed · QQQ ไม่มีราคาปิดวันเสาร์-อาทิตย์ · EMA ตัดขึ้นวันนี้ไม่นับครึ่งไม้",
  gSat && gSat.state === "closed" && gSat.text === "QQQ ไม่มีราคาปิดวันเสาร์-อาทิตย์ · EMA ตัดขึ้นวันนี้ไม่นับครึ่งไม้" && gSat.title.indexOf("2 ม.ค. 2027") > 0, gSat);
var gSame = gateOn(qqqOf("up"), LAST), gOlder = gateOn(qqqOf("up"), "2026-12-01");
t("the asset's day = QQQ's last day, or older → the verdict on QQQ's latest close as before", gSame && gOlder && gSame.state === "above" && gSame.text === gUp.text && gOlder.text === gUp.text, [gSame && gSame.text, gOlder && gOlder.text]);
var gOddD = [null, "", "x", 5, "2026-13-99x"].map(function (d) { var g = gateOn(qqqOf("up"), d); return g && g.text; });
t("an odd asset day is ignored (QQQ's own latest)", gOddD.every(function (x) { return x === gUp.text; }), gOddD);
// the invariant: "นับครึ่งไม้ได้" only when the rule itself can say yes for a cross on the asset's latest day or later
var invBad = [], qUp = qqqOf("up"), qDn = qqqOf("down");
for (var iv = 0; iv < 120; iv++) {
  var ivQ = iv % 2 ? qUp : qDn, ivCut = 150 + (iv * 7) % 250, ivBars = ivQ.bars.slice(0, ivCut), ivQd = D400[ivCut - 1];
  var ivDay = new Date(Date.parse(ivQd + "T00:00:00Z") + ((iv % 5) - 2) * DAY).toISOString().slice(0, 10);
  var ivG = gateOn({ bars: ivBars, asOf: ASOF }, ivDay), ivClean = ivBars.map(function (b) { return [b.date, b.close]; });
  var ivRule = R8.qqqOkOn(ivClean, ivDay > ivQd ? ivDay : ivQd);
  var says = ivG && /นับครึ่งไม้ได้$/.test(ivG.text), saysNot = ivG && /ไม่นับครึ่งไม้$/.test(ivG.text);
  if (ivDay > ivQd ? (says || (saysNot && ivG.state !== "closed")) : (says !== (ivRule === true) || saysNot !== (ivRule === false))) invBad.push([ivQd, ivDay, ivG && ivG.state, ivRule]);
}
t("120 asset days around QQQ's last close → a verdict only when QQQ has that day or later, and then the rule's (qqqOkOn)", hasGate && invBad.length === 0, invBad.slice(0, 3));
t("no ฿ in the pill's text or hover", [gDn, gUp, gEq, gShort, gate(null), gStale, gSat].every(function (g) { return g && (g.text + g.title).indexOf("฿") < 0; }));
t("VERSION acm-5", M.VERSION === "acm-5", M.VERSION);

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
