(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading — Model 7C: Daily EOD + Scale Out 50% (2026-12-16 · sdt-4 replaced the Hold Buffer exit ·
  //   sdt-5: the user's four answers — see "Decided by the user" below)
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md (the rules are the user's — ask before changing)
  //
  //   Watchlist = the priority list: grade by grade, in the order the grades first appear in it. Every stock carries its
  //     grade's cap (max weight — the grade's quota). Default: A 15% · B 8% · C 5% — the user re-grades stocks and edits
  //     caps on the page.
  //   Indicators on daily EOD closes: EMA 12 · EMA 26 · SMA 200 · ROC 63 · ROC 126 · momentum = 0.5 × ROC 63 + 0.5 × ROC 126
  //   1) held stock, by what it is counted as weighing now (the weight handed in, or its grade cap when none was):
  //        signals not complete (no SMA 200)      → not judged: HOLD at what it weighs (note "unjudged")
  //        Close <= SMA 200                       → SELL: all of it, target 0
  //        EMA 12 <= EMA 26 (Close > SMA 200)     → REDUCE: down to half the grade cap, the rest stays held
  //        EMA 12 > EMA 26 and Close > SMA 200    → HOLD at what it weighs
  //      (never sold for a falling ROC or because another stock scores higher)
  //   2) remaining cash % = 100 − Σ those targets − what is held outside the watchlist (`outside`)
  //   3) while remaining cash > 0.1%, every stock that meets EMA 12 > EMA 26 and Close > SMA 200 and ROC 63 > 0 —
  //      the ones already held first, then the new entries; inside each: grade by grade, highest momentum first:
  //        HOLD below its grade cap               → topped back up: + min(cap − what it weighs, remaining cash)
  //        not held                               → BUY min(grade cap, remaining cash)
  //   4) what is left = Cash / SGOV
  //
  // Actions: SELL · REDUCE · BUY · HOLD · WAIT (not held, meets all three conditions, no cash left) · WATCH (not held,
  //   fails a condition or has no data). Every row reports the three conditions one by one in `checks` (true / false /
  //   null = cannot be computed), so the page can show WHICH one is missing — the user decides what to make of it.
  //   A top-up is a HOLD whose target `weight` is above its `currentWeight` (note "topup").
  //   weight / allocation / shares are the TARGET — the whole position after acting. What to trade to get there is
  //   deltaWeight / deltaAllocation / deltaShares (+ buy · − sell): the whole target for a BUY, the missing part for a
  //   top-up, the half to shed for a REDUCE.
  //
  // Decided by the user (2026-12-16, fourth round):
  //   · REDUCE 50% is measured on the grade's main quota: DOWN TO half the grade cap — not "half of what is held". The
  //     scan runs every day and only a fixed target gives the same answer on day 2 as on day 1. A stock already at or
  //     below half the cap keeps what it has (note "reduced") — a REDUCE never raises a weight.
  //   · a stock already held is topped up before any new entry, whatever the grades — a Grade C top-up comes before a
  //     Grade A entry
  //   · no minimum for a top-up: the user decides how much to buy
  //   · a held stock whose signals are not complete is left out of the judging: no SELL, no REDUCE on the EMA rule
  //     alone, no top-up. Its weight still counts — the money is in the stock, not in cash.
  //
  // Calls the spec left open (all listed in the design doc):
  //   · EOD = a daily bar counts once it is final: from 00:00 UTC of the day AFTER its date. Not earlier — /api/ohlc only
  //     asks its source for day D once the UTC date has passed D, and before that its server cache can still hold a bar of
  //     D that was saved while the session was open. `now` must be the moment the bars were FETCHED, not the moment the
  //     table is drawn (the page cleans each series once, on arrival).
  //   · each ticker is judged on its own latest valid close; one behind the newest date is marked "stale"
  //   · no weight handed in = the grade cap is assumed, so such a HOLD is never topped up (there is no room to see)
  //   · no SMA 200 yet (< 200 bars) / no data: never a BUY · a held one is "unjudged" (above)
  //   · a BUY or top-up that a stock with no data could have taken cash from is marked "unconfirmed": had that stock
  //     loaded and qualified it would have come first in its turn — a held one below its cap among the top-ups (first
  //     in its grade), a not-held one among the entries (first in its grade)
  //   · `outside` = the weight of what the portfolio holds outside the watchlist (the page reads it from AI Portfolio
  //     Manager). It gets no signal and is not cash: it only leaves less to hand out (totals.outsidePct).
  //   · held weights are taken as given, never cut to fit. totals.heldPct = what the held watchlist stocks weigh now ·
  //     keptPct = what stays of it after SELL / REDUCE (the base the remaining cash is counted from) · when keptPct +
  //     outsidePct is above 100% the totals say by how much (overPct) and nothing is bought or topped up
  //
  // EMA / SMA come from AITechnicalIndicators (technical-indicators.js — the site's single implementation).
  // Pure: no DOM, no network, no storage. Browser: window.SystemTrading · Node: module.exports. ES5 only.
  // ============================================================

  var VERSION = "sdt-5";
  var DEFAULT_GRADES = [{ name: "A", cap: 15 }, { name: "B", cap: 8 }, { name: "C", cap: 5 }];
  var CAPS = { A: 15, B: 8, C: 5 };
  var GRADES = { A: ["SPCX", "PLTR", "META", "SHOP"], B: ["AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML", "AVGO", "TSLA", "AMD"], C: ["HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"] };
  var WATCHLIST = [];
  ["A", "B", "C"].forEach(function (g) { GRADES[g].forEach(function (tk) { WATCHLIST.push({ ticker: tk, grade: g, cap: CAPS[g] }); }); });
  var ACTIONS = ["SELL", "REDUCE", "BUY", "HOLD", "WAIT", "WATCH"];
  var ACTION_ORDER = { SELL: 0, REDUCE: 1, BUY: 2, HOLD: 3, WAIT: 4, WATCH: 5 };
  var DAY_MS = 86400000;            // a daily bar is final from 00:00 UTC of the day after its date
  var CASH_GATE_BP = 10;            // entries only while remaining cash > 0.1% (weights are kept in basis points)

  function isObj(v) { return !!v && typeof v === "object"; }
  function num(v) {
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (typeof v === "string" && v.replace(/^\s+|\s+$/g, "") !== "" && isFinite(Number(v))) return Number(v);
    return null;
  }
  function key(v) { return String(v == null ? "" : v).replace(/^\s+|\s+$/g, "").toUpperCase(); }
  function round2(v) { return Math.round(v * 100) / 100; }
  function nowOf(v) {
    if (isObj(v) && typeof v.getTime === "function") v = v.getTime();
    return typeof v === "number" && isFinite(v) ? v : Date.now();
  }
  function indicators() {
    var t = root && root.AITechnicalIndicators ? root.AITechnicalIndicators : null;
    if (!t && typeof require === "function") { try { t = require("./technical-indicators.js"); } catch (e) { t = null; } }
    if (!t) throw new Error("AITechnicalIndicators missing — load technical-indicators.js before system-trading-engine.js");
    return t;
  }

  // bars: [{ date, close }] or [[date, close]] in any order → [[date, close]] oldest first
  //   bad closes are skipped (the previous valid close stays the latest) · same date twice = the last one wins ·
  //   a bar that is not final yet (today's session still open) is dropped
  function cleanSeries(bars, now) {
    var nowMs = nowOf(now), byDate = {};
    (Array.isArray(bars) ? bars : []).forEach(function (b) {
      var d = Array.isArray(b) ? b[0] : isObj(b) ? b.date : null;
      var c = num(Array.isArray(b) ? b[1] : isObj(b) ? b.close : null);
      if (typeof d !== "string" || d.length < 10 || c == null || c <= 0) return;
      d = d.slice(0, 10);
      var finalAt = Date.parse(d + "T00:00:00Z") + DAY_MS;
      if (!isFinite(finalAt) || finalAt > nowMs) return;
      byDate[d] = c;
    });
    return Object.keys(byDate).sort().map(function (d) { return [d, byDate[d]]; });
  }

  // series = cleanSeries output → the latest values · null when there is no bar
  function indicatorsOf(series) {
    if (!Array.isArray(series) || !series.length) return null;
    var T = indicators();
    var closes = series.map(function (p) { return p[1]; }), n = closes.length, last = closes[n - 1];
    function lastOf(arr) { var v = arr[n - 1]; return typeof v === "number" && isFinite(v) ? v : null; }
    var roc63 = n > 63 ? (last / closes[n - 64] - 1) * 100 : null;
    var roc126 = n > 126 ? (last / closes[n - 127] - 1) * 100 : null;
    return {
      date: series[n - 1][0], close: last, bars: n,
      ema12: lastOf(T.calculateEMA(closes, 12)), ema26: lastOf(T.calculateEMA(closes, 26)), sma200: lastOf(T.calculateSMA(closes, 200)),
      roc63: roc63, roc126: roc126, momentum: roc63 != null && roc126 != null ? 0.5 * roc63 + 0.5 * roc126 : null
    };
  }

  // weights are kept in basis points of the portfolio (15% = 1500) so sums and halves stay exact
  function bpOf(pct) { return Math.round(pct * 100); }
  // what the user says a held stock really weighs: a number above 0, up to 100 · anything else = not entered
  function heldWeightOf(v) {
    var n = num(v);
    return n != null && n > 0 && n <= 100 ? n : null;
  }
  // parts = [{ pct }] → each gets .bp, rounded TOGETHER (largest remainder): the basis points add up to the rounded
  // total. Rounded one by one, six holdings of 16.666…% would read 100.02% — "over 100%" on a portfolio that is exactly
  // full (AI Portfolio Manager's weights are fractions like that). One part alone is rounded as bpOf does.
  function apportion(parts) {
    var total = 0, sum = 0;
    parts.forEach(function (p) { var x = p.pct * 100; p.bp = Math.floor(x); p._rem = x - p.bp; total += x; sum += p.bp; });
    var need = Math.round(total) - sum;
    parts.slice().sort(function (a, b) { return b._rem - a._rem; }).forEach(function (p) { if (need > 0) { p.bp += 1; need -= 1; } });
    return parts;
  }

  // { series: { TICKER: bars }, holdings: [tickers], weights?: { TICKER: % really held }, capital (USD), now?,
  //   watchlist?: [{ ticker, grade, cap }] in priority order, outside?: % held outside the watchlist } →
  // { asOf, rows: [...], totals: { investedPct, cashPct, heldPct, keptPct, outsidePct, overPct, investedUsd, cashUsd, capital, counts } }
  function scan(input) {
    input = isObj(input) ? input : {};
    var list = Array.isArray(input.watchlist) && input.watchlist.length ? input.watchlist : WATCHLIST;
    var series = isObj(input.series) ? input.series : {};
    var now = nowOf(input.now);
    var capital = num(input.capital);
    if (!(capital > 0)) capital = null;
    var outsidePct = num(input.outside);   // counted when it is a number above 0 · anything else = nothing outside
    var held = Object.create(null), entered = Object.create(null);
    (Array.isArray(input.holdings) ? input.holdings : []).forEach(function (h) { var k = key(h); if (k) held[k] = true; });
    if (isObj(input.weights)) Object.keys(input.weights).forEach(function (k) { entered[key(k)] = heldWeightOf(input.weights[k]); });

    // priority: the grades in the order they first appear in the watchlist · highest momentum first (no score = last) ·
    // then the watchlist order
    var rank = Object.create(null), grades = 0;
    list.forEach(function (w) { if (rank[w.grade] === undefined) rank[w.grade] = grades++; });
    function byPriority(a, b) {
      if (rank[a.grade] !== rank[b.grade]) return rank[a.grade] - rank[b.grade];
      if (a.momentum !== b.momentum) {
        if (a.momentum == null) return 1;
        if (b.momentum == null) return -1;
        return b.momentum - a.momentum;
      }
      return a._i - b._i;
    }

    var asOf = null;
    var rows = list.map(function (w, i) {
      var ind = indicatorsOf(cleanSeries(series[w.ticker], now));
      var isHeld = held[w.ticker] === true;
      var r = { ticker: w.ticker, grade: w.grade, cap: w.cap, held: isHeld, heldWeight: isHeld && entered[w.ticker] != null ? entered[w.ticker] : null, currentWeight: 0, action: "WATCH",
        close: null, date: null, bars: 0, ema12: null, ema26: null, emaBull: null, sma200: null, vsSma200Pct: null,
        roc63: null, roc126: null, momentum: null, checks: { ema: null, sma: null, roc: null }, qualifies: false,
        weight: 0, allocation: null, shares: null, deltaWeight: 0, deltaAllocation: null, deltaShares: null, notes: [], _i: i };
      if (!ind) { r.notes.push("no-data"); return r; }
      r.close = ind.close; r.date = ind.date; r.bars = ind.bars;
      r.ema12 = ind.ema12; r.ema26 = ind.ema26; r.sma200 = ind.sma200;
      r.roc63 = ind.roc63; r.roc126 = ind.roc126; r.momentum = ind.momentum;
      r.emaBull = ind.ema12 != null && ind.ema26 != null ? ind.ema12 > ind.ema26 : null;
      r.vsSma200Pct = ind.sma200 != null ? (ind.close / ind.sma200 - 1) * 100 : null;
      if (ind.sma200 == null) r.notes.push("no-sma200");
      // the three entry conditions, one by one · null = cannot be computed yet (never counted as met)
      r.checks = { ema: r.emaBull, sma: ind.sma200 != null ? ind.close > ind.sma200 : null, roc: ind.roc63 != null ? ind.roc63 > 0 : null };
      r.qualifies = r.checks.ema === true && r.checks.sma === true && r.checks.roc === true;
      if (asOf == null || ind.date > asOf) asOf = ind.date;
      return r;
    });
    rows.forEach(function (r) { if (r.date && asOf && r.date < asOf) r.notes.push("stale"); });

    // 1) + 2) held stocks. _cur = what the stock is counted as weighing now · _bp = its target: SELL 0 · REDUCE half its
    //         grade cap (never more than it weighs) · HOLD what it weighs
    //         What is held — each held stock and the part outside the watchlist — is rounded together (apportion).
    var parts = rows.filter(function (r) { return r.held; }).map(function (r) { return { pct: r.heldWeight != null ? r.heldWeight : r.cap, row: r }; });
    if (outsidePct != null && outsidePct > 0) parts.push({ pct: outsidePct, row: null });
    var outsideBp = 0;
    apportion(parts).forEach(function (p) { if (p.row) p.row._cur = p.bp; else outsideBp = p.bp; });
    var holdBp = 0, heldBp = 0;   // what stays held after SELL / REDUCE · what is held now
    rows.forEach(function (r) {
      if (!r.held) return;
      heldBp += r._cur;
      if (r.checks.sma == null) { r.action = "HOLD"; r._bp = r._cur; r.notes.push("unjudged"); }   // signals not complete: left as it is
      else if (r.checks.sma === false) { r.action = "SELL"; r._bp = 0; }                             // Close <= SMA 200
      else if (r.emaBull === false) {                                                               // EMA 12 <= EMA 26, above SMA 200
        r.action = "REDUCE";
        r._bp = Math.min(r._cur, bpOf(r.cap / 2));
        if (r._bp === r._cur) r.notes.push("reduced");                                              // already at or below half: nothing more to sell
      } else { r.action = "HOLD"; r._bp = r._cur; }
      holdBp += r._bp;
    });
    var over = Math.max(0, holdBp + outsideBp - 10000);
    var remaining = Math.max(0, 10000 - holdBp - outsideBp);   // basis points of the portfolio
    // 3) while cash is left: the HOLD stocks below their cap are topped back up first, then the new entries
    //    (a held stock that qualifies is a HOLD: both exit rules are entry conditions turned round)
    var afterHolds = remaining;
    function roomOf(r) { return r.held ? Math.max(0, bpOf(r.cap) - r._cur) : bpOf(r.cap); }
    function turn(r) { return r.held ? 0 : 1; }
    var queue = rows.filter(function (r) { return r.qualifies && roomOf(r) > 0; }).sort(function (a, b) { return turn(a) - turn(b) || byPriority(a, b); });
    queue.forEach(function (r) {
      var room = roomOf(r);
      if (!(remaining > CASH_GATE_BP)) {
        if (r.held) r.notes.push("topup-no-cash"); else { r.action = "WAIT"; r.notes.push("no-cash"); }
        return;
      }
      r._add = Math.min(room, remaining);
      if (r.held) { r._bp = r._cur + r._add; r.notes.push("topup"); } else { r.action = "BUY"; r._bp = r._add; }
      if (r._add < room) r.notes.push("partial");
      remaining -= r._add;
    });
    // what if the stocks with no data had loaded and qualified? Each would come first in its grade, in its own turn — a
    // held one below its cap among the top-ups, a not-held one among the entries. A BUY or top-up that would then get
    // less (or nothing) is "unconfirmed" — the missing stock itself stays as it is (WATCH / HOLD, no-data).
    var missing = rows.filter(function (r) { return r.close == null && roomOf(r) > 0; });
    if (missing.length) {
      var left = afterHolds, would = Object.create(null);
      queue.concat(missing).sort(function (a, b) {
        if (turn(a) !== turn(b)) return turn(a) - turn(b);
        if (rank[a.grade] !== rank[b.grade]) return rank[a.grade] - rank[b.grade];
        return (a.close == null ? 0 : 1) - (b.close == null ? 0 : 1) || byPriority(a, b);
      }).forEach(function (r) {
        var w = left > CASH_GATE_BP ? Math.min(roomOf(r), left) : 0;
        would[r.ticker] = w;
        left -= w;
      });
      // _add is unset for a stock that got nothing — it has nothing to lose, and the comparison is false
      queue.forEach(function (r) { if (would[r.ticker] < r._add) r.notes.push("unconfirmed"); });
    }

    var counts = { SELL: 0, REDUCE: 0, BUY: 0, HOLD: 0, WAIT: 0, WATCH: 0 };
    rows.forEach(function (r) {
      var bp = r._bp || 0;
      r.currentWeight = (r._cur || 0) / 100;
      r.weight = bp / 100;
      r.allocation = capital != null ? round2(capital * bp / 10000) : null;
      r.shares = r.allocation != null && r.close != null ? round2(r.allocation / r.close) : null;
      // from what is held to the target: + to buy · − to sell (rounded as a magnitude, so a buy and a sell of the same size agree)
      var d = bp - (r._cur || 0), sign = d < 0 ? -1 : 1, usd = capital != null ? round2(capital * Math.abs(d) / 10000) : null;
      r.deltaWeight = d / 100;
      r.deltaAllocation = usd != null ? sign * usd : null;
      r.deltaShares = usd != null && r.close != null ? sign * round2(usd / r.close) : null;
      counts[r.action] += 1;
    });
    rows.sort(function (a, b) { return ACTION_ORDER[a.action] - ACTION_ORDER[b.action] || byPriority(a, b); });
    rows.forEach(function (r) { delete r._i; delete r._bp; delete r._cur; delete r._add; });

    var invested = holdBp + (afterHolds - remaining);
    return {
      asOf: asOf,
      rows: rows,
      totals: {
        investedPct: invested / 100, cashPct: remaining / 100, heldPct: heldBp / 100, keptPct: holdBp / 100, outsidePct: outsideBp / 100, overPct: over / 100,
        investedUsd: capital != null ? round2(capital * invested / 10000) : null,
        cashUsd: capital != null ? round2(capital * remaining / 10000) : null,
        capital: capital, counts: counts
      }
    };
  }

  var SystemTrading = { VERSION: VERSION, WATCHLIST: WATCHLIST, CAPS: CAPS, DEFAULT_GRADES: DEFAULT_GRADES, ACTIONS: ACTIONS, cleanSeries: cleanSeries, indicatorsOf: indicatorsOf, scan: scan };
  if (typeof window !== "undefined") window.SystemTrading = SystemTrading;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTrading;
})(typeof window !== "undefined" ? window : this);
