(function () {
  "use strict";
  // ============================================================
  // Nasdaq Trend engine (2026-11-29) — pure, no network. Browser: window.NasdaqTrend · Node: module.exports.
  // Puts NDX and the fear indicators on NDX's trading days so every chart shares one time axis:
  //   row = [date, ndx, ma50, ma200, vix, vxn, vvix, term, pcDay, pc5]
  //   ma50 / ma200 = simple moving averages of the NDX close · term = VIX ÷ VIX3M · pcDay = CBOE equity put/call
  //   that day · pc5 = mean of the last 5 put/call days, only when those 5 sit inside the last 7 NDX rows
  //   (a month of put/call that failed to load leaves a gap — the average never stretches across it)
  // A series missing a day gives null that day — values are never carried forward or shifted.
  // Data only: no score, no state word, no advice (the user decides — 2026-11-29).
  // ============================================================

  function r2(v) { return Math.round(v * 100) / 100; }
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function byDate(a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }
  function sorted(s) { return Array.isArray(s) ? s.slice().sort(byDate) : []; }
  function mapOf(s) { var m = {}; sorted(s).forEach(function (p) { m[p[0]] = p[1]; }); return m; }
  function has(m, k) { return Object.prototype.hasOwnProperty.call(m, k); }

  // /api/ohlc bars [{ date, close }] → [[date, close]] with a finite close only
  function fromBars(bars) {
    var out = [];
    (Array.isArray(bars) ? bars : []).forEach(function (b) {
      if (!b || typeof b.date !== "string" || b.close == null || b.close === "") return;
      var v = Number(b.close);
      if (isFinite(v)) out.push([b.date.slice(0, 10), v]);
    });
    return out;
  }

  // { ndx, vix, vxn, vvix, vix3m, pc } (each [[date, value]]) → rows on NDX dates, oldest first
  function align(s) {
    s = s || {};
    var ndx = sorted(s.ndx), vix = mapOf(s.vix), vxn = mapOf(s.vxn), vvix = mapOf(s.vvix), v3m = mapOf(s.vix3m), pc = sorted(s.pc);
    var rows = [], sum50 = 0, sum200 = 0, k = 0, obs = [];
    for (var i = 0; i < ndx.length; i++) {
      var d = ndx[i][0], c = ndx[i][1];
      sum50 += c; sum200 += c;
      if (i >= 50) sum50 -= ndx[i - 50][1];
      if (i >= 200) sum200 -= ndx[i - 200][1];
      var vx = has(vix, d) ? vix[d] : null, v3 = has(v3m, d) ? v3m[d] : null;
      while (k < pc.length && pc[k][0] <= d) obs.push(pc[k++]);
      var pcDay = obs.length && obs[obs.length - 1][0] === d ? obs[obs.length - 1][1] : null;
      var pc5 = null;
      if (obs.length >= 5 && obs[obs.length - 5][0] >= ndx[Math.max(0, i - 6)][0]) {
        var t = 0;
        for (var j = obs.length - 5; j < obs.length; j++) t += obs[j][1];
        pc5 = r3(t / 5);
      }
      rows.push([d, c, i >= 49 ? r2(sum50 / 50) : null, i >= 199 ? r2(sum200 / 200) : null, vx, has(vxn, d) ? vxn[d] : null,
        has(vvix, d) ? vvix[d] : null, vx != null && v3 ? r3(vx / v3) : null, pcDay, pc5]);
    }
    return rows;
  }

  // NDX against its lines that day — true / false / null (line not available yet)
  function conditions(row) {
    return { above200: row[3] == null ? null : row[1] > row[3], above50: row[2] == null ? null : row[1] > row[2] };
  }

  function lastN(rows, n) { return rows.slice(-n); }

  // the ESP32 desk's compact arrays (ints): ndx / m50 / m200 rounded · vxn ×10 · term ×1000 · vvix rounded · pc5 ×1000
  // · d / d0 = the last / first date shown (the desk labels both ends of its charts)
  function deskBlock(rows, n) {
    var w = rows.slice(-(n || 126));
    function col(i, f) { return w.map(function (r) { return r[i] == null ? null : Math.round(r[i] * f); }); }
    return { d: w.length ? w[w.length - 1][0] : null, d0: w.length ? w[0][0] : null, n: w.length, ndx: col(1, 1), m50: col(2, 1), m200: col(3, 1),
      vxn: col(5, 10), term: col(7, 1000), vvix: col(6, 1), pc5: col(9, 1000) };
  }

  var NasdaqTrend = { fromBars: fromBars, align: align, conditions: conditions, lastN: lastN, deskBlock: deskBlock };
  if (typeof window !== "undefined") window.NasdaqTrend = NasdaqTrend;
  if (typeof module !== "undefined" && module.exports) module.exports = NasdaqTrend;
})();
