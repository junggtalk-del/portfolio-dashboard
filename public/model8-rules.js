(function (root) {
  "use strict";
  // ============================================================
  // Model 8 — the rules that are Model 8's own (2026-12-29 · the user replaced Model 7C with it for stocks)
  // spec: docs/superpowers/specs/2026-12-29-model8-design.md (the rules are the user's — ask before changing)
  //
  //   Model 8 = Model 7C with two changes:
  //     1) SMA 225 in place of SMA 200 everywhere (entry: Close > SMA 225 · SELL: Close <= SMA 225 · REDUCE: EMA 12 <=
  //        EMA 26 while Close > SMA 225)
  //     2) the half lot (ครึ่งไม้): when EMA 12 crosses above EMA 26 and QQQ's close is not below its own SMA 150 that
  //        day, a stock that does not meet all three entry conditions may be bought at half its grade cap
  //   No whipsaw filter, no cool-down, no other condition (the user: "อยากได้แบบ simple").
  //
  //   halfEpisode(series, qqq) — what the stock's prices alone say about a half lot (no record of what was bought is
  //   kept anywhere; the engine adds the held size). Take the stock's latest FRESH cross C: a close with EMA 12 > EMA 26
  //   whose previous close had EMA 12 <= EMA 26, among the closes that have an SMA 225 and a ROC 63.
  //     QQQ's answer on C (its last close on or before C's date) unknown → { state: "qqq-unknown", cross }
  //     QQQ below its SMA 150 on C                                     → null (no episode — even if an older one lived)
  //     all three entry conditions met on any close from C to today     → { state: "graduated", cross }
  //     EMA 12 > EMA 26 today                                           → { state: "open", cross, day } (C = day 1)
  //     EMA 12 <= EMA 26 today                                          → { state: "broken", cross, since, bars }
  //                                                   (since = the first close after C with EMA 12 <= EMA 26 ·
  //                                                    bars = closes from since to today, both counted)
  //   cross / since are dates. Anything unreadable → null; a close that is not a price above 0 is skipped, never 0.
  //
  // EMA / SMA come from AITechnicalIndicators (technical-indicators.js — the site's single implementation), exactly as
  // SystemTrading.indicatorsOf uses them. Pure: no DOM, no network, no storage. Browser: window.Model8Rules · Node:
  // module.exports. ES5 only.
  // ============================================================

  var VERSION = "m8r-1";
  var SMA_N = 225;          // replaces 7C's SMA 200
  var QQQ_SMA_N = 150;      // the half lot needs QQQ's close >= its SMA 150 on the cross
  var HALF_DAYS = 3;        // a half lot can be bought on days 1–3 of its episode (= the engine's ALERT_DAYS)
  var HALF_MAX_SHARE = 0.75; // a holding weighing at most 75% of its grade cap can be a half lot
  var ROC_N = 63;

  function isObj(v) { return !!v && typeof v === "object"; }
  function num(v) {
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (typeof v === "string" && v.replace(/^\s+|\s+$/g, "") !== "" && isFinite(Number(v))) return Number(v);
    return null;
  }
  function fin(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function indicators() {
    var t = root && root.AITechnicalIndicators ? root.AITechnicalIndicators : null;
    if (!t && typeof require === "function") { try { t = require("./technical-indicators.js"); } catch (e) { t = null; } }
    if (!t) throw new Error("AITechnicalIndicators missing — load technical-indicators.js before model8-rules.js");
    return t;
  }

  // [[date, close]] or [{ date, close }] → [[date, close]] oldest first · bad rows skipped · same date twice = the last
  // (the engine hands in SystemTrading.cleanSeries output already; this only keeps junk from ever reaching the maths)
  function clean(bars) {
    var byDate = {};
    (Array.isArray(bars) ? bars : []).forEach(function (b) {
      var d = Array.isArray(b) ? b[0] : isObj(b) ? b.date : null;
      var c = num(Array.isArray(b) ? b[1] : isObj(b) ? b.close : null);
      if (typeof d !== "string" || d.length < 10 || c == null || c <= 0) return;
      d = d.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      byDate[d] = c;
    });
    return Object.keys(byDate).sort().map(function (d) { return [d, byDate[d]]; });
  }

  // same shape as SystemTrading.indicatorsOf, SMA 225 in place of SMA 200 (key `sma`, `smaN: 225`)
  //   runs: sell  Close <= SMA 225 · reduce  EMA 12 <= EMA 26 and Close > SMA 225 ·
  //         entry EMA 12 > EMA 26 and Close > SMA 225 and ROC 63 > 0
  function indicatorsOf(series) {
    series = clean(series);
    if (!series.length) return null;
    var T = indicators();
    var closes = series.map(function (p) { return p[1]; }), n = closes.length, last = closes[n - 1];
    var e12 = T.calculateEMA(closes, 12), e26 = T.calculateEMA(closes, 26), sm = T.calculateSMA(closes, SMA_N);
    function at(arr, i) { return fin(arr[i]); }
    var roc63 = n > 63 ? (last / closes[n - 64] - 1) * 100 : null;
    var roc126 = n > 126 ? (last / closes[n - 127] - 1) * 100 : null;
    var TESTS = {
      sell: function (i) { var s = at(sm, i); return s != null && closes[i] <= s; },
      reduce: function (i) { var a = at(e12, i), b = at(e26, i), s = at(sm, i); return a != null && b != null && s != null && a <= b && closes[i] > s; },
      entry: function (i) { var a = at(e12, i), b = at(e26, i), s = at(sm, i); return i >= ROC_N && a != null && b != null && s != null && a > b && closes[i] > s && closes[i] / closes[i - ROC_N] > 1; }
    };
    var runs = {};
    Object.keys(TESTS).forEach(function (k) {
      var count = 0;
      for (var i = n - 1; i >= 0 && TESTS[k](i); i--) count++;
      runs[k] = count ? { bars: count, since: series[n - count][0] } : null;
    });
    return {
      date: series[n - 1][0], close: last, bars: n,
      ema12: at(e12, n - 1), ema26: at(e26, n - 1), sma: at(sm, n - 1), smaN: SMA_N,
      roc63: roc63, roc126: roc126, momentum: roc63 != null && roc126 != null ? 0.5 * roc63 + 0.5 * roc126 : null,
      runs: runs
    };
  }

  // closes (numbers, oldest first) → per close: null (no EMA / SMA 225 yet) · "SELL" · "REDUCE" · "BUY" · "HOLD"
  //   (/model7c's zones with SMA 225 — used by /model8's walk)
  function zonesOf(closes) {
    if (!Array.isArray(closes)) return [];
    var T = indicators();
    var e12 = T.calculateEMA(closes, 12), e26 = T.calculateEMA(closes, 26), sm = T.calculateSMA(closes, SMA_N);
    return closes.map(function (c, i) {
      var a = fin(e12[i]), b = fin(e26[i]), m = fin(sm[i]);
      if (a == null || b == null || m == null || fin(c) == null) return null;
      if (c <= m) return "SELL";
      if (a <= b) return "REDUCE";
      return i >= ROC_N && fin(closes[i - ROC_N]) && c / closes[i - ROC_N] > 1 ? "BUY" : "HOLD";
    });
  }

  // QQQ's last close on or before `date` against its own SMA 150 there → true (not below) · false · null (cannot say)
  // QQQ must reach the date (a close on it or after it): a series that stops before it — a QQQ kept from an earlier scan
  // when today's fetch failed — cannot say what QQQ did that day → null, never its older close read as that day's
  // (final review I2 · spec: QQQ unknown → no half signal, never guessed)
  function qqqOkOnClean(q, date) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(date) || !q.length) return null;
    date = date.slice(0, 10);
    if (q[q.length - 1][0] < date) return null;
    var lo = 0, hi = q.length - 1, idx = -1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (q[mid][0] <= date) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx < QQQ_SMA_N - 1) return null;
    var sum = 0;
    for (var i = idx - QQQ_SMA_N + 1; i <= idx; i++) sum += q[i][1];
    return q[idx][1] >= sum / QQQ_SMA_N;
  }
  function qqqOkOn(qqqSeries, date) { return qqqOkOnClean(clean(qqqSeries), date); }

  function halfEpisode(series, qqqSeries) {
    var s = clean(series), n = s.length;
    if (n < 2) return null;
    var T = indicators();
    var c = s.map(function (p) { return p[1]; });
    var e12 = T.calculateEMA(c, 12), e26 = T.calculateEMA(c, 26), sm = T.calculateSMA(c, SMA_N);
    function up(i) { var a = fin(e12[i]), b = fin(e26[i]); return a != null && b != null && a > b; }
    function emaKnown(i) { return fin(e12[i]) != null && fin(e26[i]) != null; }
    function all3(i) { var m = fin(sm[i]); return up(i) && m != null && c[i] > m && i >= ROC_N && c[i] / c[i - ROC_N] > 1; }
    var lo = -1;
    for (var i = ROC_N; i < n; i++) if (fin(sm[i]) != null) { lo = i; break; }
    if (lo < 0) return null;
    var seen = false, cross = -1;
    for (var j = n - 1; j >= Math.max(lo, 1); j--) {
      if (all3(j)) seen = true;
      if (up(j) && emaKnown(j - 1) && !up(j - 1)) { cross = j; break; }
    }
    if (cross < 0) return null;
    var crossD = s[cross][0];
    var q = qqqOkOnClean(clean(qqqSeries), crossD);
    if (q === null) return { state: "qqq-unknown", cross: crossD };
    if (q === false) return null;
    if (seen) return { state: "graduated", cross: crossD };
    if (up(n - 1)) return { state: "open", cross: crossD, day: n - cross };
    for (var k = cross + 1; k < n; k++) if (!up(k)) return { state: "broken", cross: crossD, since: s[k][0], bars: n - k };
    return null;
  }

  var api = {
    VERSION: VERSION, SMA_N: SMA_N, QQQ_SMA_N: QQQ_SMA_N, HALF_DAYS: HALF_DAYS, HALF_MAX_SHARE: HALF_MAX_SHARE,
    indicatorsOf: indicatorsOf, zonesOf: zonesOf, qqqOkOn: qqqOkOn, halfEpisode: halfEpisode
  };
  if (root) root.Model8Rules = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
