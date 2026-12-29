"use strict";
// Synthetic daily series for the Model 8 tests (Tasks 1, 2, 4, 5, 9 of docs/superpowers/plans/2026-12-29-model8.md).
// Every builder returns [[date, close]] oldest first on weekdays from 2024-01-01 (or from `start`).
// The cross / since indexes are found with AITechnicalIndicators directly — independent of model8-rules.js.
const T = require("../../public/technical-indicators.js");

const DAY = 86400000;
function weekdays(n, start) {
  const out = [];
  let ms = Date.parse((start || "2024-01-01") + "T00:00:00Z");
  while (out.length < n) {
    const wd = new Date(ms).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(new Date(ms).toISOString().slice(0, 10));
    ms += DAY;
  }
  return out;
}
// pieces = [{ bars, pct }] — `bars` closes, each `pct` % from the one before; first close = `p0`
function closesOf(pieces, p0) {
  const out = [];
  let p = p0 == null ? 100 : p0;
  pieces.forEach((pc) => { for (let i = 0; i < pc.bars; i++) { p = p * (1 + pc.pct / 100); out.push(p); } });
  return out;
}
function zip(closes, start) { const d = weekdays(closes.length, start); return closes.map((c, i) => [d[i], c]); }
function rampThen(pieces, start, p0) { return zip(closesOf(pieces, p0), start); }

function emaUp(closes) {
  const a = T.calculateEMA(closes, 12), b = T.calculateEMA(closes, 26);
  return closes.map((_, i) => (typeof a[i] === "number" && typeof b[i] === "number" ? a[i] > b[i] : null));
}
// first fresh cross at or after index `from`
function crossFrom(closes, from) {
  const up = emaUp(closes);
  for (let i = Math.max(1, from); i < closes.length; i++) if (up[i] === true && up[i - 1] === false) return i;
  return -1;
}
function firstDownAfter(closes, i0) {
  const up = emaUp(closes);
  for (let i = i0 + 1; i < closes.length; i++) if (up[i] === false) return i;
  return -1;
}

// a cross that comes while the close is far below SMA 225 (bounce in a downtrend) — `extra` closes after the cross
//   keep climbing so the episode stays open
function crossBelowSma(extra) {
  const base = closesOf([{ bars: 300, pct: 0.2 }, { bars: 120, pct: -0.4 }, { bars: 30, pct: 1.5 }]);
  const cross = crossFrom(base, 420);
  const closes = base.slice(0, cross + 1);
  for (let k = 0; k < (extra || 0); k++) closes.push(closes[closes.length - 1] * 1.01);
  return { series: zip(closes), cross };
}
// a cross above SMA 225 with ROC 63 below 0 on the cross day (shallow pullback in an uptrend)
function crossAboveSmaRocNeg(extra) {
  const base = closesOf([{ bars: 300, pct: 0.3 }, { bars: 70, pct: -0.15 }, { bars: 30, pct: 0.8 }]);
  const cross = crossFrom(base, 370);
  const closes = base.slice(0, cross + 1);
  for (let k = 0; k < (extra || 0); k++) closes.push(closes[closes.length - 1] * 1.002);
  return { series: zip(closes), cross };
}
// crossAboveSmaRocNeg whose second close (day 2) jumps so ROC 63 > 0: all three met on day 2 — `extra` closes after
function allThreeDay2(extra) {
  const c = crossAboveSmaRocNeg(0);
  const closes = c.series.map((p) => p[1]);
  const n = closes.length;
  closes.push(Math.max(closes[n - 1] * 1.01, closes[n - 63] * 1.03));   // day 2: ROC 63 = +3% or more
  for (let k = 0; k < (extra || 0); k++) closes.push(closes[closes.length - 1] * 1.004);
  return { series: zip(closes), cross: c.cross };
}
// crossBelowSma, then a fall until EMA 12 drops back under EMA 26, then `extra` more falling closes
function brokenAfterCross(extra) {
  const c = crossBelowSma(2);
  const closes = c.series.map((p) => p[1]);
  let since = -1;
  for (let k = 0; k < 40 && since < 0; k++) {
    closes.push(closes[closes.length - 1] * 0.95);
    since = firstDownAfter(closes, c.cross);
  }
  for (let k = 0; k < (extra || 0); k++) closes.push(closes[closes.length - 1] * 0.99);
  return { series: zip(closes), cross: c.cross, since };
}
// a broken half lot whose close stays ABOVE SMA 225 (2026-12-29): crossAboveSmaRocNeg(2), then −3% a close until EMA 12 ≤
//   EMA 26 (`since`), then `extra` flat closes (EMA 12 stays under EMA 26, the close stays above SMA 225)
function brokenAboveSma(extra) {
  const c = crossAboveSmaRocNeg(2);
  const closes = c.series.map((p) => p[1]);
  let since = -1;
  for (let k = 0; k < 40 && since < 0; k++) {
    closes.push(closes[closes.length - 1] * 0.97);
    since = firstDownAfter(closes, c.cross);
  }
  for (let k = 0; k < (extra || 0); k++) closes.push(closes[closes.length - 1]);
  return { series: zip(closes), cross: c.cross, since };
}
// QQQ on the same weekdays: rising (close above SMA 150) · falling (below) · flat (close = SMA 150)
function qqqUp(n, start) { return rampThen([{ bars: n, pct: 0.1 }], start, 300); }
function qqqDown(n, start) { return rampThen([{ bars: n, pct: -0.1 }], start, 300); }
function qqqFlat(n, start) { return rampThen([{ bars: n, pct: 0 }], start, 300); }

module.exports = { weekdays, closesOf, zip, rampThen, emaUp, crossFrom, firstDownAfter,
  crossBelowSma, crossAboveSmaRocNeg, allThreeDay2, brokenAfterCross, brokenAboveSma, qqqUp, qqqDown, qqqFlat };
