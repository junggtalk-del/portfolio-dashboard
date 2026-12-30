(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading — Model 7C: Daily EOD + Scale Out 50% (2026-12-16 · sdt-4 replaced the Hold Buffer exit ·
  //   sdt-5: the user's four answers · sdt-6: the OK band of a grade + money in baht — see "Decided by the user" below)
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md (the rules are the user's — ask before changing)
  //
  //   Watchlist = the priority list: grade by grade, in the order the grades first appear in it. Every stock carries its
  //     grade's cap — the TARGET weight: what a BUY and a top-up aim at, and what REDUCE 50% halves — and its grade's OK
  //     band (min–max): the weights at which a stock that is held needs nothing done.
  //     Default: A 15% (band 10–15) · B 8% (7–10) · C 5% (3–6) — the user re-grades stocks and edits these on the page.
  //   Indicators on daily EOD closes: EMA 12 · EMA 26 · SMA 200 · ROC 63 · ROC 126 · momentum = 0.5 × ROC 63 + 0.5 × ROC 126
  //   1) held stock, by what it is counted as weighing now (the weight handed in, or its grade cap when none was):
  //        signals not complete (no SMA 200)      → not judged: HOLD at what it weighs (note "unjudged")
  //        Close <= SMA 200                       → SELL: all of it, target 0
  //        EMA 12 <= EMA 26 (Close > SMA 200)     → REDUCE: down to half the grade cap, the rest stays held
  //        EMA 12 > EMA 26 and Close > SMA 200    → HOLD at what it weighs
  //      (never sold for a falling ROC, because another stock scores higher, or for weighing more than its band)
  //   2) remaining cash % = 100 − Σ those targets − what is held outside the watchlist (`outside`)
  //   3) while remaining cash > 0.1%, every stock that meets EMA 12 > EMA 26 and Close > SMA 200 and ROC 63 > 0 —
  //      the ones already held first, then the new entries; inside each: grade by grade, highest momentum first:
  //        HOLD below its band (weight < min)     → topped back up to the target: + min(cap − what it weighs, remaining cash)
  //        HOLD inside or above its band          → nothing: it asks for no cash
  //        not held                               → BUY min(grade cap, remaining cash)
  //   4) what is left = Cash / SGOV
  //
  // Actions: SELL · REDUCE · BUY · HOLD · WAIT (not held, meets all three conditions, no cash left) · WATCH (not held,
  //   fails a condition or has no data). Every row reports the three conditions one by one in `checks` (true / false /
  //   null = cannot be computed), so the page can show WHICH one is missing — the user decides what to make of it.
  //   A top-up is a HOLD whose target `weight` is above its `currentWeight` (note "topup").
  //   `band` says where a held stock stands against its grade's band: "below" · "in" · "above" (null when not held).
  //   `since` / `runBars` (round six): the unbroken run of closes, ending at its latest, on which the condition behind its
  //   action held — SELL: Close <= SMA 200 · REDUCE: EMA 12 <= EMA 26 above SMA 200 · meets all three: the entry
  //   conditions · otherwise null. alertsOf turns the rows that ask for a trade into alerts for their first 3 trading days.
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
  // Decided by the user (2026-12-16, fifth round):
  //   · "เกรด A ให้อยู่ในช่วง 10-15% ถือว่าโอเค · B 7-10% · C 3-6%": a held stock inside its band is a plain HOLD — no top-up.
  //     Only one BELOW the band is topped up, and then to the target (15 / 8 / 5), not to the edge of the band. One ABOVE
  //     the band stays a HOLD (band "above"): the model has no trim. The targets themselves did not change: a BUY is still
  //     15 / 8 / 5 and REDUCE 50% still leaves 7.5 / 4 / 2.5.
  //   · no minimum for a REDUCE either: however small the part to shed, it is a signal
  //   · money in baht: `capital` is in the account's own currency and `fx` says what one unit of the price currency (the
  //     closes are US dollars) costs in it. allocation = capital × weight (the capital's currency) · shares = allocation ÷
  //     (close × fx). fx left out = same currency (1) · given but not a number above 0 = unknown: no share counts.
  //
  // Calls the spec left open (all listed in the design doc):
  //   · EOD = a daily bar counts once it is final: a US stock's from 22:00 UTC of its own date = 05:00 Thai time (the
  //     user, 2026-12-30 — New York closes 21:00 UTC, 20:00 in summer) · a 24-hour market's (BTC / ETH, { allDay: true })
  //     from 00:00 UTC of the day AFTER its date = 07:00 Thai, as before. Not earlier — /api/ohlc asks its source for a
  //     stock's day D only from 22:00 UTC of D (a coin's once the UTC date has passed D), and before that its server cache
  //     can still hold a bar of D saved while the session was open. `now` must be the moment the bars were FETCHED, not
  //     the moment the table is drawn (the page cleans each series once, on arrival).
  //   · each ticker is judged on its own latest valid close; one behind the newest date is marked "stale"
  //   · no weight handed in = the grade cap is assumed, so such a HOLD is never topped up (the target is inside the band)
  //   · the band is judged on the stock's own weight to the basis point (9.996% = 10.00%: on the bound, inside) —
  //     whatever else is held. The weights are rounded TOGETHER only for the sums, so `currentWeight` can read one
  //     hundredth off the weight handed in (9.99 for that 9.996 beside another holding); the band does not follow it.
  //   · a watchlist entry with no band, or with a bound that is not one (min must be above 0 and no more than the cap ·
  //     max no less than the cap and no more than 100), has the cap itself as that bound — with neither, the band is the
  //     cap alone: below it = topped up, above it = "above"
  //   · no SMA 200 yet (< 200 bars) / no data: never a BUY · a held one is "unjudged" (above)
  //   · a BUY or top-up that a stock with no data could have taken cash from is marked "unconfirmed": had that stock
  //     loaded and qualified it would have come first in its turn — a held one below its band among the top-ups (first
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

  // ============================================================
  // Model 8 (2026-12-29 · spec docs/superpowers/specs/2026-12-29-model8-design.md) — scan({ model: "8", qqq })
  //   The user replaced 7C with Model 8 for every stock alert, card and book. 7C stays exactly as above: scan without
  //   `model` (or "7c") is today's path, pinned by scripts/system-trading-engine-golden-test.js (the Journal's frozen
  //   judge m7c-1, /model7c and the crypto card read 7C through it). What is Model 8's own lives in model8-rules.js:
  //   · SMA 225 in place of SMA 200 in every test above (rows: `sma` + `smaN` 225 + `vsSmaPct` · note "no-sma")
  //   · each row's `half` = Model8Rules.halfEpisode(its closes, QQQ) — open / broken / graduated / qqq-unknown / null
  //   · a held stock weighing an unknown amount or at most 75% of its grade cap, whose episode is open → HOLD (notes
  //     "half", plus "half-below-sma" under SMA 225 — no SELL while EMA 12 > EMA 26, no REDUCE, no top-up) · broken →
  //     HALFSELL: all of it, its run from the first EMA-down close — but at or below SMA 225 a plain SELL (2026-12-29:
  //     Close ≤ SMA 225 first · note "half-broken" · its run from the later of the SELL run and the EMA-down close)
  //     · graduated + qualifies → topped up to the cap
  //     whatever the band (the half lot becomes a full one; an unknown weight is counted at the cap, so it is not)
  //   · not held, episode open on day 1–3, not qualifying → HALF at half the grade cap, with the cash left after every
  //     top-up and BUY (grade, momentum, watchlist order among several) — none left: HALF weight 0, note "no-cash",
  //     still an alert (the user: "เตือนมาเลย เดี๋ยวฉันตัดสินใจเอง") · day > 3 → WATCH "half-missed" · QQQ unknown →
  //     note "qqq-unknown", never a half signal · HALF rows carry halfAllocation / halfShares (the half-cap amount)
  //   · the result says model "8"; its alerts carry model "8" (a 9th key); counts gain HALF and HALFSELL
  // ============================================================

  var VERSION = "sdt-8";
  var ALERT_DAYS = 3;               // an alert lasts the first 3 trading days of its signal (the user, round six)
  // cap = the target weight · min–max = the OK band (the user, 2026-12-16: A 10–15 · B 7–10 · C 3–6)
  var DEFAULT_GRADES = [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }];
  var CAPS = { A: 15, B: 8, C: 5 };
  var GRADES = { A: ["SPCX", "PLTR", "META", "SHOP"], B: ["AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML", "AVGO", "TSLA", "AMD"], C: ["HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"] };
  var WATCHLIST = [];
  DEFAULT_GRADES.forEach(function (g) { GRADES[g.name].forEach(function (tk) { WATCHLIST.push({ ticker: tk, grade: g.name, cap: g.cap, min: g.min, max: g.max }); }); });
  // HALFSELL / HALF are Model 8's only (a 7C result never has them)
  var ACTIONS = ["SELL", "HALFSELL", "REDUCE", "BUY", "HALF", "HOLD", "WAIT", "WATCH"];
  var ACTION_ORDER = { SELL: 0, HALFSELL: 1, REDUCE: 2, BUY: 3, HALF: 4, HOLD: 5, WAIT: 6, WATCH: 7 };
  var HALF_SHARE_EPS = 1e-9;        // 11.25 of a 15 cap is "at most 75%" · 11.2515 is not
  var DAY_MS = 86400000;            // a 24-hour market's daily bar is final from 00:00 UTC of the day after its date
  var STOCK_FINAL_MS = 22 * 3600000; // a US stock's from 22:00 UTC of its own date (05:00 Thai · the user, 2026-12-30)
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
  function model8() {
    var m = root && root.Model8Rules ? root.Model8Rules : null;
    if (!m && typeof require === "function") { try { m = require("./model8-rules.js"); } catch (e) { m = null; } }
    if (!m) throw new Error("Model8Rules missing — load model8-rules.js before system-trading-engine.js");
    return m;
  }

  // bars: [{ date, close }] or [[date, close]] in any order → [[date, close]] oldest first
  //   bad closes are skipped (the previous valid close stays the latest) · same date twice = the last one wins ·
  //   a bar that is not final yet (today's session still open) is dropped — a stock's from 22:00 UTC of its date, a
  //   24-hour market's (opts.allDay: BTC / ETH) from 00:00 UTC of the next day
  function cleanSeries(bars, now, opts) {
    var nowMs = nowOf(now), byDate = {}, finalMs = isObj(opts) && opts.allDay ? DAY_MS : STOCK_FINAL_MS;
    (Array.isArray(bars) ? bars : []).forEach(function (b) {
      var d = Array.isArray(b) ? b[0] : isObj(b) ? b.date : null;
      var c = num(Array.isArray(b) ? b[1] : isObj(b) ? b.close : null);
      if (typeof d !== "string" || d.length < 10 || c == null || c <= 0) return;
      d = d.slice(0, 10);
      var finalAt = Date.parse(d + "T00:00:00Z") + finalMs;
      if (!isFinite(finalAt) || finalAt > nowMs) return;
      byDate[d] = c;
    });
    return Object.keys(byDate).sort().map(function (d) { return [d, byDate[d]]; });
  }

  // series = cleanSeries output → the latest values · null when there is no bar
  //   runs (round six): for each of the three conditions an action stands on, the unbroken run of bars ending at the
  //   latest close on which it held — { bars, since } (since = the date of the run's first bar) · null when the latest
  //   close does not meet it. Counted on the same EMA / SMA arrays, bar by bar:
  //     sell    Close <= SMA 200
  //     reduce  EMA 12 <= EMA 26 and Close > SMA 200
  //     entry   EMA 12 > EMA 26 and Close > SMA 200 and ROC 63 > 0
  function indicatorsOf(series) {
    if (!Array.isArray(series) || !series.length) return null;
    var T = indicators();
    var closes = series.map(function (p) { return p[1]; }), n = closes.length, last = closes[n - 1];
    var e12 = T.calculateEMA(closes, 12), e26 = T.calculateEMA(closes, 26), s200 = T.calculateSMA(closes, 200);
    function at(arr, i) { var v = arr[i]; return typeof v === "number" && isFinite(v) ? v : null; }
    function lastOf(arr) { return at(arr, n - 1); }
    var roc63 = n > 63 ? (last / closes[n - 64] - 1) * 100 : null;
    var roc126 = n > 126 ? (last / closes[n - 127] - 1) * 100 : null;
    var TESTS = {
      sell: function (i) { var s = at(s200, i); return s != null && closes[i] <= s; },
      reduce: function (i) { var a = at(e12, i), b = at(e26, i), s = at(s200, i); return a != null && b != null && s != null && a <= b && closes[i] > s; },
      entry: function (i) { var a = at(e12, i), b = at(e26, i), s = at(s200, i); return i >= 63 && a != null && b != null && s != null && a > b && closes[i] > s && closes[i] / closes[i - 63] > 1; }
    };
    var runs = {};
    Object.keys(TESTS).forEach(function (k) {
      var count = 0;
      for (var i = n - 1; i >= 0 && TESTS[k](i); i--) count++;
      runs[k] = count ? { bars: count, since: series[n - count][0] } : null;
    });
    return {
      date: series[n - 1][0], close: last, bars: n,
      ema12: lastOf(e12), ema26: lastOf(e26), sma200: lastOf(s200),
      roc63: roc63, roc126: roc126, momentum: roc63 != null && roc126 != null ? 0.5 * roc63 + 0.5 * roc126 : null,
      runs: runs
    };
  }

  // ---- trading days, as weekdays (round six). Dates are "YYYY-MM-DD", read as UTC days. Market holidays are not known
  //      here: a holiday inside an alert's three days ends it one day early (said in the design doc).
  function dayMs(d) { return Date.parse(d + "T00:00:00Z"); }
  function isoDay(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function nextWeekday(d) {
    var ms = dayMs(d) + DAY_MS;
    while (new Date(ms).getUTCDay() === 0 || new Date(ms).getUTCDay() === 6) ms += DAY_MS;
    return isoDay(ms);
  }
  function addWeekdays(d, k) { for (var i = 0; i < k; i++) d = nextWeekday(d); return d; }

  // weights are kept in basis points of the portfolio (15% = 1500) so sums and halves stay exact
  function bpOf(pct) { return Math.round(pct * 100); }
  // what the user says a held stock really weighs: a number above 0, up to 100 · anything else = not entered
  function heldWeightOf(v) {
    var n = num(v);
    return n != null && n > 0 && n <= 100 ? n : null;
  }
  // a grade's OK band around its target: a bound that is not one is the target itself (see the header)
  function bandMinOf(w) { var v = num(w.min); return v != null && v > 0 && v <= w.cap ? v : w.cap; }
  function bandMaxOf(w) { var v = num(w.max); return v != null && v >= w.cap && v <= 100 ? v : w.cap; }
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

  // { series: { TICKER: bars }, holdings: [tickers], weights?: { TICKER: % really held }, capital, fx?, now?,
  //   watchlist?: [{ ticker, grade, cap, min?, max? }] in priority order, outside?: % held outside the watchlist } →
  // { asOf, rows: [...], totals: { investedPct, cashPct, heldPct, keptPct, outsidePct, overPct, investedValue, cashValue, capital, counts } }
  //   capital = the account, in its own currency (the page: baht) · fx = that currency per unit of the price currency
  function scan(input) {
    input = isObj(input) ? input : {};
    var list = Array.isArray(input.watchlist) && input.watchlist.length ? input.watchlist : WATCHLIST;
    var series = isObj(input.series) ? input.series : {};
    var now = nowOf(input.now);
    var m8 = input.model === "8", M8 = m8 ? model8() : null;
    var qqq = m8 ? cleanSeries(input.qqq, now) : null;
    // Model 8: a held stock that counts as a half lot — weighing an unknown amount or at most 75% of its cap
    function halfSized(r) { return r.heldWeight == null || r.heldWeight <= M8.HALF_MAX_SHARE * r.cap + HALF_SHARE_EPS; }
    function halfLot(r) { return m8 && r.held && r.half && (r.half.state === "open" || r.half.state === "broken") && halfSized(r); }
    var capital = num(input.capital);
    if (!(capital > 0)) capital = null;
    var fx = input.fx === undefined ? 1 : num(input.fx);   // left out = capital and prices in one currency
    if (!(fx > 0)) fx = null;                              // given, but not a rate: no share counts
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
      var clean = cleanSeries(series[w.ticker], now);
      var ind = m8 ? M8.indicatorsOf(clean) : indicatorsOf(clean);
      var isHeld = held[w.ticker] === true;
      var r = { ticker: w.ticker, grade: w.grade, cap: w.cap, min: bandMinOf(w), max: bandMaxOf(w), band: null, held: isHeld, heldWeight: isHeld && entered[w.ticker] != null ? entered[w.ticker] : null, currentWeight: 0, action: "WATCH",
        close: null, date: null, bars: 0, ema12: null, ema26: null, emaBull: null, sma200: null, vsSma200Pct: null,
        roc63: null, roc126: null, momentum: null, checks: { ema: null, sma: null, roc: null }, qualifies: false,
        weight: 0, allocation: null, shares: null, deltaWeight: 0, deltaAllocation: null, deltaShares: null, since: null, runBars: null, notes: [], _i: i };
      if (m8) { delete r.sma200; delete r.vsSma200Pct; r.sma = null; r.smaN = M8.SMA_N; r.vsSmaPct = null; r.half = null; }
      if (!ind) { r.notes.push("no-data"); return r; }
      var sma = m8 ? ind.sma : ind.sma200;
      r.close = ind.close; r.date = ind.date; r.bars = ind.bars; r._runs = ind.runs;
      r.ema12 = ind.ema12; r.ema26 = ind.ema26;
      if (m8) r.sma = sma; else r.sma200 = sma;
      r.roc63 = ind.roc63; r.roc126 = ind.roc126; r.momentum = ind.momentum;
      r.emaBull = ind.ema12 != null && ind.ema26 != null ? ind.ema12 > ind.ema26 : null;
      if (m8) r.vsSmaPct = sma != null ? (ind.close / sma - 1) * 100 : null;
      else r.vsSma200Pct = sma != null ? (ind.close / sma - 1) * 100 : null;
      if (sma == null) r.notes.push(m8 ? "no-sma" : "no-sma200");
      if (m8) {
        r.half = M8.halfEpisode(clean, qqq);
        if (r.half && r.half.state === "qqq-unknown") r.notes.push("qqq-unknown");
      }
      // the three entry conditions, one by one · null = cannot be computed yet (never counted as met)
      r.checks = { ema: r.emaBull, sma: sma != null ? ind.close > sma : null, roc: ind.roc63 != null ? ind.roc63 > 0 : null };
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
    //         Where a stock stands against its band is judged on its OWN weight (_own), not on its share of that
    //         rounding: the odd basis point goes to whichever holding was cut the most, so the same 9.996% would be
    //         inside the band alone and below it — with a top-up order — beside an unrelated holding.
    apportion(parts).forEach(function (p) { if (p.row) { p.row._cur = p.bp; p.row._own = bpOf(p.pct); } else outsideBp = p.bp; });
    var holdBp = 0, heldBp = 0;   // what stays held after SELL / REDUCE · what is held now
    rows.forEach(function (r) {
      if (!r.held) return;
      heldBp += r._cur;
      r.band = r._own < bpOf(r.min) ? "below" : r._own > bpOf(r.max) ? "above" : "in";
      if (r.checks.sma == null) { r.action = "HOLD"; r._bp = r._cur; r.notes.push("unjudged"); }   // signals not complete: left as it is
      else if (halfLot(r) && r.half.state === "open") {                                            // Model 8: a half lot while EMA is up
        r.action = "HOLD"; r._bp = r._cur; r.notes.push("half");
        if (r.checks.sma === false) r.notes.push("half-below-sma");
      }
      // Close <= SMA 200 (Model 8: 225) comes before HALFSELL (2026-12-29, the user): a broken half lot below SMA 225 is a
      // plain SELL — sell all either way — noted half-broken (its days then run from its EMA-down close if that is later)
      else if (r.checks.sma === false) { r.action = "SELL"; r._bp = 0; if (halfLot(r)) r.notes.push("half-broken"); }
      else if (halfLot(r)) { r.action = "HALFSELL"; r._bp = 0; }                                  // Model 8: the half lot's EMA turned down, close above SMA 225
      else if (r.emaBull === false) {                                                               // EMA 12 <= EMA 26, above SMA 200
        r.action = "REDUCE";
        r._bp = Math.min(r._cur, bpOf(r.cap / 2));
        if (r._bp === r._cur) r.notes.push("reduced");                                              // already at or below half: nothing more to sell
      } else { r.action = "HOLD"; r._bp = r._cur; }
      holdBp += r._bp;
    });
    var over = Math.max(0, holdBp + outsideBp - 10000);
    var remaining = Math.max(0, 10000 - holdBp - outsideBp);   // basis points of the portfolio
    // 3) while cash is left: the HOLD stocks below their band are topped back up (to the target) first, then the new entries
    //    (a held stock that qualifies is a HOLD: both exit rules are entry conditions turned round)
    var afterHolds = remaining;
    // what a stock may still take: a new entry its whole target · a held one the way up to the target, and only from
    // below its band — inside or above the band it asks for nothing
    //   Model 8: a half lot of known size whose episode graduated (all three met since the cross) goes up to the target
    //   whatever its band — the half lot becomes a full one
    function roomOf(r) {
      if (!r.held) return bpOf(r.cap);
      if (m8 && r.heldWeight != null && halfSized(r) && r.half && r.half.state === "graduated" && r.qualifies) return Math.max(0, bpOf(r.cap) - r._cur);
      return r.band === "below" ? Math.max(0, bpOf(r.cap) - r._cur) : 0;
    }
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
    // held one below its band among the top-ups, a not-held one among the entries. A BUY or top-up that would then get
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
    // Model 8: the half lots get what is left after every top-up and BUY — in the engine's own priority. One with no cash
    // left is still a HALF (weight 0, "no-cash"): the user is told, and decides.
    if (m8) {
      rows.filter(function (r) { return !r.held && !r.qualifies && r.half && r.half.state === "open"; }).sort(byPriority).forEach(function (r) {
        if (r.half.day > M8.HALF_DAYS) { r.notes.push("half-missed"); return; }
        var room = bpOf(r.cap / 2);
        r.action = "HALF";
        if (!(remaining > CASH_GATE_BP)) { r._bp = 0; r.notes.push("no-cash"); return; }
        r._add = Math.min(room, remaining);
        r._bp = r._add;
        if (r._add < room) r.notes.push("partial");
        remaining -= r._add;
      });
    }

    var counts = m8 ? { SELL: 0, HALFSELL: 0, REDUCE: 0, BUY: 0, HALF: 0, HOLD: 0, WAIT: 0, WATCH: 0 } : { SELL: 0, REDUCE: 0, BUY: 0, HOLD: 0, WAIT: 0, WATCH: 0 };
    rows.forEach(function (r) {
      var bp = r._bp || 0;
      r.currentWeight = (r._cur || 0) / 100;
      r.weight = bp / 100;
      r.allocation = capital != null ? round2(capital * bp / 10000) : null;
      r.shares = r.allocation != null && r.close != null && fx != null ? round2(r.allocation / (r.close * fx)) : null;
      // from what is held to the target: + to buy · − to sell (rounded as a magnitude, so a buy and a sell of the same size agree)
      var d = bp - (r._cur || 0), sign = d < 0 ? -1 : 1, amt = capital != null ? round2(capital * Math.abs(d) / 10000) : null;
      r.deltaWeight = d / 100;
      r.deltaAllocation = amt != null ? sign * amt : null;
      r.deltaShares = amt != null && r.close != null && fx != null ? sign * round2(amt / (r.close * fx)) : null;
      // the run behind the action (round six): SELL → sell · REDUCE → reduce · meets all three → entry · else none
      var run = !r._runs ? null : r.action === "SELL" ? r._runs.sell : r.action === "REDUCE" ? r._runs.reduce : r.qualifies ? r._runs.entry : null;
      // Model 8: a HALFSELL runs from the first EMA-down close after the cross · a HALF from the cross (day 1)
      if (r.action === "HALFSELL") run = { since: r.half.since, bars: r.half.bars };
      else if (r.action === "HALF") run = { since: r.half.cross, bars: r.half.day };
      // a half lot sold below SMA 225 (SELL, half-broken): from the later of the SELL run's first close and the EMA-down
      // close — a half lot bought below SMA 225 is sold on its EMA-down day, its day 1 (2026-12-29)
      else if (r.action === "SELL" && r.notes.indexOf("half-broken") >= 0 && (!run || r.half.bars < run.bars)) run = { since: r.half.since, bars: r.half.bars };
      r.since = run ? run.since : null;
      r.runBars = run ? run.bars : null;
      if (r.action === "HALF") {   // the half-cap amount, whatever the model had left for it (the trades card's default)
        var hb = bpOf(r.cap / 2);
        r.halfAllocation = capital != null ? round2(capital * hb / 10000) : null;
        r.halfShares = r.halfAllocation != null && r.close != null && fx != null ? round2(r.halfAllocation / (r.close * fx)) : null;
      }
      counts[r.action] += 1;
    });
    rows.sort(function (a, b) { return ACTION_ORDER[a.action] - ACTION_ORDER[b.action] || byPriority(a, b); });
    rows.forEach(function (r) { delete r._i; delete r._bp; delete r._cur; delete r._own; delete r._add; delete r._runs; });

    var invested = holdBp + (afterHolds - remaining);
    var res = {
      asOf: asOf,
      rows: rows,
      totals: {
        investedPct: invested / 100, cashPct: remaining / 100, heldPct: heldBp / 100, keptPct: holdBp / 100, outsidePct: outsideBp / 100, overPct: over / 100,
        investedValue: capital != null ? round2(capital * invested / 10000) : null,
        cashValue: capital != null ? round2(capital * remaining / 10000) : null,
        capital: capital, counts: counts
      }
    };
    if (m8) res.model = "8";
    return res;
  }

  // ---- alerts (round six — the user: "alert เมื่อครบทุกเงื่อนไข … ค้างไว้ 3 วันแรกที่สัญญาณที่ต้อง action ครบ" · "3 trading days")
  // A row that asks for a trade today, in the first ALERT_DAYS trading days of the run behind it:
  //   SELL · REDUCE still to do (not "reduced") · BUY · a HOLD topped back up (TOPUP)
  //   → { ticker, kind, grade, since, last, bars, expiresAt, unconfirmed }
  // last = the row's latest close · bars = which of its days that close is · expiresAt (ms) = when the close AFTER its
  // third day becomes final (22:00 UTC of its own date = 05:00 Thai) — a Friday signal stays through Tuesday's close.
  // Days are weekdays: a market holiday is not known here (see the trading-day helpers above).
  // WAIT (no cash) and a top-up waiting for cash ask for nothing today: no alert. Pure — the page keeps the list.
  function kindOf(r) {
    var notes = Array.isArray(r.notes) ? r.notes : [];
    if (r.action === "SELL") return "SELL";
    if (r.action === "REDUCE") return notes.indexOf("reduced") < 0 ? "REDUCE" : null;
    if (r.action === "BUY") return "BUY";
    if (r.action === "HOLD" && notes.indexOf("topup") >= 0) return "TOPUP";
    if (r.action === "HALF") return "HALF";           // Model 8 — an alert even with no cash left for it
    if (r.action === "HALFSELL") return "HALFSELL";   // Model 8
    return null;
  }
  //   A Model 8 result's alerts carry model "8" (alerts without it are 7C's — kept in storage from before the switch)
  function alertsOf(res) {
    var out = [], m8 = isObj(res) && res.model === "8";
    (isObj(res) && Array.isArray(res.rows) ? res.rows : []).forEach(function (r) {
      if (!isObj(r)) return;
      var kind = kindOf(r), k = r.runBars;
      if (!kind || typeof k !== "number" || k < 1 || k > ALERT_DAYS || typeof r.date !== "string" || !isFinite(dayMs(r.date))) return;
      var third = addWeekdays(r.date, ALERT_DAYS - k);
      var a = { ticker: r.ticker, kind: kind, grade: r.grade, since: r.since, last: r.date, bars: k,
        expiresAt: dayMs(nextWeekday(third)) + STOCK_FINAL_MS, unconfirmed: Array.isArray(r.notes) && r.notes.indexOf("unconfirmed") >= 0 };
      if (m8) a.model = "8";
      out.push(a);
    });
    return out;
  }
  // which of its ALERT_DAYS days an alert is on at `now` (ms): its own day at the scan, plus every later weekday whose
  // close is final by now · null once it is over (or for anything that is not an alert)
  // An alert with cal "7d" (BTC / ETH — system-trading-crypto.js, 2026-12-18) trades every day: its days are calendar days,
  // each final at 00:00 UTC of the next · a stock's day is final at 22:00 UTC of its own date (2026-12-30)
  function alertDayOf(a, now) {
    // a `last` that is not a date ("22/12/2026", "" — junk in storage) is not an alert: it threw here and blanked /home
    if (!isObj(a) || typeof a.bars !== "number" || typeof a.last !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(a.last) || !isFinite(dayMs(a.last)) ||
      typeof a.expiresAt !== "number") return null;
    var t = nowOf(now);
    if (t >= a.expiresAt) return null;
    var cal = a.cal === "7d", day = a.bars, d = a.last, step = cal ? function (x) { return isoDay(dayMs(x) + DAY_MS); } : nextWeekday;
    var finalMs = cal ? DAY_MS : STOCK_FINAL_MS;
    while (day < ALERT_DAYS) {
      d = step(d);
      if (dayMs(d) + finalMs > t) break;
      day++;
    }
    return day;
  }

  var SystemTrading = { VERSION: VERSION, WATCHLIST: WATCHLIST, CAPS: CAPS, DEFAULT_GRADES: DEFAULT_GRADES, ACTIONS: ACTIONS, ALERT_DAYS: ALERT_DAYS,
    cleanSeries: cleanSeries, indicatorsOf: indicatorsOf, scan: scan, alertsOf: alertsOf, alertDayOf: alertDayOf };
  if (typeof window !== "undefined") window.SystemTrading = SystemTrading;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTrading;
})(typeof window !== "undefined" ? window : this);
