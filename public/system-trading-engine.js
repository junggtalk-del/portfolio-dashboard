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
  //   · EOD = a daily bar counts once it is final: from 00:00 UTC of the day AFTER its date. Not earlier — /api/ohlc only
  //     asks its source for day D once the UTC date has passed D, and before that its server cache can still hold a bar of
  //     D that was saved while the session was open. `now` must be the moment the bars were FETCHED, not the moment the
  //     table is drawn (the page cleans each series once, on arrival).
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
  // Dip (2026-12-26 · sdt-8 · spec docs/superpowers/specs/2026-12-26-model7c-dip-design.md) — the user: "ซื้อหุ้น Dip ซึ่งจะ
  //   ซื้อเฉพาะหุ้นเกรด A และ B เท่านั้น (ห้ามซื้อเกรด C) เมื่อราคาลดลง >= 35% จากจุดสูงสุด 1 ปี และยังไม่มีไม้ Dip ค้างในหุ้นตัวนั้น
  //   ขนาดไม้เริ่มต้น 4% ของ NAV ต่อไม้ เมื่อซื้อแล้ว ติดธง armed เมื่อราคาปิด > SMA 200; ขายออก 100% ของไม้ Dip เมื่อเคย armed แล้ว
  //   และราคากลับมา <= SMA 200" — and then chose: the dip counts INSIDE the grade target · a new dip only after a close back
  //   above the −35% line on or after the last dip exit (reset) · dips take the cash last.
  //   high252 = the highest close of the last 252 bars (closes only — my call) · drawPct = close ÷ high252 − 1 (in %)
  //   input dips = { TICKER: { weight: what its dip tranche weighs now (% of the portfolio), since: its buy date } } (a held
  //         stock only — measured in money by the caller: AI Portfolio Manager's share counts are never kept up to date)
  //         dipExits = { TICKER: the date its last dip tranche closed } (the reset)
  //   held, w = the whole weight, d = min(w, the dip weight): band / top-up / BUY on w as before · SELL zone: the main part goes,
  //     the dip part stays unless DIPSELL (armed: a close above SMA 200 dated AFTER `since`) — a holding that is all dip has
  //     no main SELL: HOLD, note "dip" · REDUCE: down to max(d, min(w, cap ÷ 2)) — never below the dip part
  //   not held at all (no main part, no dip — the user: "ยังไม่ซื้อ Dip จนกว่าส่วนหลักหมด"), grade A / B, drawPct <= −35, reset met → DIP: min(4%, cap − its target after the main rule, the cash left
  //     after every main buy) · short of cash: grade order, deepest drawPct first, then the watchlist order · nothing to give
  //     → WAIT (reason "cash" | "room") · less than 4% → partial
  //   final review (2026-12-26): the tranche (shares × close × rate, or its share of the stock's shares) and the stock's weight
  //     are measured apart, and the joint rounding can hand the stock the odd basis point — so the main part is judged on the
  //     stock's OWN weight, and one of at most DIP_SLACK_BP, or DIP_SLACK of what the stock weighs, is no main part (all dip)
  //   input soldOut = { TICKER: the date its holding was last sold off } — a DIP's run counts from then (the main part sold
  //     while the close was already under the line: the alert comes on days 1–3 like any signal)
  //   row.dip = null | { open: true, boughtOn, weight, armed, action: "DIPSELL" | "HOLD", since, runBars, delta… } |
  //     { open: false, action: "DIP" | "WAIT", reason, partial, unconfirmed, since, runBars, delta… } — row weight / delta are
  //     still the whole position (main + dip) · row.dip.delta… is the dip part · alertsOf adds kinds DIP / DIPSELL.
  //
  // EMA / SMA come from AITechnicalIndicators (technical-indicators.js — the site's single implementation).
  // Pure: no DOM, no network, no storage. Browser: window.SystemTrading · Node: module.exports. ES5 only.
  // ============================================================

  var VERSION = "sdt-8";
  var DIP = { DRAW: 35, SIZE: 4, GRADES: ["A", "B"], HIGH_BARS: 252 };   // the user, 2026-12-26
  // not a rule: how far two measures of one holding may differ (final review C1) — 0.25 point, or a tenth of the stock
  var DIP_SLACK_BP = 25, DIP_SLACK = 0.1;
  var ALERT_DAYS = 3;               // an alert lasts the first 3 trading days of its signal (the user, round six)
  // cap = the target weight · min–max = the OK band (the user, 2026-12-16: A 10–15 · B 7–10 · C 3–6)
  var DEFAULT_GRADES = [{ name: "A", cap: 15, min: 10, max: 15 }, { name: "B", cap: 8, min: 7, max: 10 }, { name: "C", cap: 5, min: 3, max: 6 }];
  var CAPS = { A: 15, B: 8, C: 5 };
  var GRADES = { A: ["SPCX", "PLTR", "META", "SHOP"], B: ["AMZN", "LLY", "DDOG", "MSFT", "GOOG", "ASML", "AVGO", "TSLA", "AMD"], C: ["HOOD", "RBLX", "INTC", "VRT", "NVDA", "CBRS"] };
  var WATCHLIST = [];
  DEFAULT_GRADES.forEach(function (g) { GRADES[g.name].forEach(function (tk) { WATCHLIST.push({ ticker: tk, grade: g.name, cap: g.cap, min: g.min, max: g.max }); }); });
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

  // ---- Dip (2026-12-26): what the closes say about a dip — series = cleanSeries output, oldest first
  //   open = { since } (a dip tranche held, bought on `since`) | null · exit = the date the last dip closed | null ·
  //   soldOut = the date the stock's holding was last sold off | null — the trigger's run starts no earlier than that day
  //   → { high252, drawPct, armed, sell: { since, bars } | null, trigger: { since, bars } | null }
  //   armed: the latest close above SMA 200 is dated after `since` · sell: armed and the latest close at or under SMA 200,
  //   its run = the closes after that last one above · trigger (no dip open): the run of closes at or under the −35% line
  //   ending at the latest, when the reset is met — no exit, or a close on or after the exit day, before the run, above it
  function dipFacts(series, open, exit, soldOut) {
    var out = { high252: null, drawPct: null, armed: false, sell: null, trigger: null };
    if (!Array.isArray(series) || !series.length) return out;
    var closes = series.map(function (p) { return p[1]; }), n = closes.length, H = DIP.HIGH_BARS;
    var draw = new Array(n);
    for (var i = 0; i < n; i++) {
      if (i < H - 1) { draw[i] = null; continue; }
      var hi = 0;
      for (var k = i - H + 1; k <= i; k++) if (closes[k] > hi) hi = closes[k];
      draw[i] = (closes[i] / hi - 1) * 100;
      if (i === n - 1) out.high252 = hi;
    }
    out.drawPct = draw[n - 1];
    if (open) {
      var s200 = indicators().calculateSMA(closes, 200), lastAbove = -1;
      for (var j = n - 1; j >= 0; j--) { var s = s200[j]; if (typeof s === "number" && isFinite(s) && closes[j] > s) { lastAbove = j; break; } }
      out.armed = lastAbove >= 0 && series[lastAbove][0] > open.since;
      var sl = s200[n - 1];
      if (out.armed && typeof sl === "number" && isFinite(sl) && closes[n - 1] <= sl) out.sell = { since: series[lastAbove + 1][0], bars: n - 1 - lastAbove };
      return out;
    }
    var count = 0;
    for (var m = n - 1; m >= 0 && draw[m] != null && draw[m] <= -DIP.DRAW && !(soldOut && series[m][0] < soldOut); m--) count++;
    if (!count) return out;
    var start = n - count, ready = !exit;
    for (var q = start - 1; !ready && q >= 0 && series[q][0] >= exit; q--) if (draw[q] != null && draw[q] > -DIP.DRAW) ready = true;
    if (ready) out.trigger = { since: series[start][0], bars: count };
    return out;
  }
  function isDate(v) { return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && isFinite(Date.parse(v + "T00:00:00Z")); }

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
    var capital = num(input.capital);
    if (!(capital > 0)) capital = null;
    var fx = input.fx === undefined ? 1 : num(input.fx);   // left out = capital and prices in one currency
    if (!(fx > 0)) fx = null;                              // given, but not a rate: no share counts
    var outsidePct = num(input.outside);   // counted when it is a number above 0 · anything else = nothing outside
    var held = Object.create(null), entered = Object.create(null);
    (Array.isArray(input.holdings) ? input.holdings : []).forEach(function (h) { var k = key(h); if (k) held[k] = true; });
    if (isObj(input.weights)) Object.keys(input.weights).forEach(function (k) { entered[key(k)] = heldWeightOf(input.weights[k]); });
    // Dip (2026-12-26): the dip tranches held (a weight above 0 and up to 100 — more than the stock weighs counts as all of it —
    // and a buy date) · the last
    // dip exit of each stock. Anything else is not one: never a 0, never a guess.
    var dipIn = Object.create(null), exitsIn = Object.create(null), soldIn = Object.create(null);
    if (isObj(input.dips)) Object.keys(input.dips).forEach(function (k) {
      var v = input.dips[k], wt = isObj(v) ? heldWeightOf(v.weight) : null;
      if (wt != null && isDate(v.since)) dipIn[key(k)] = { weight: wt, since: v.since };
    });
    if (isObj(input.dipExits)) Object.keys(input.dipExits).forEach(function (k) { if (isDate(input.dipExits[k])) exitsIn[key(k)] = input.dipExits[k]; });
    if (isObj(input.soldOut)) Object.keys(input.soldOut).forEach(function (k) { if (isDate(input.soldOut[k])) soldIn[key(k)] = input.soldOut[k]; });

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
      var cs = cleanSeries(series[w.ticker], now), ind = indicatorsOf(cs);
      var isHeld = held[w.ticker] === true;
      var r = { ticker: w.ticker, grade: w.grade, cap: w.cap, min: bandMinOf(w), max: bandMaxOf(w), band: null, held: isHeld, heldWeight: isHeld && entered[w.ticker] != null ? entered[w.ticker] : null, currentWeight: 0, action: "WATCH",
        close: null, date: null, bars: 0, ema12: null, ema26: null, emaBull: null, sma200: null, vsSma200Pct: null,
        roc63: null, roc126: null, momentum: null, checks: { ema: null, sma: null, roc: null }, qualifies: false,
        weight: 0, allocation: null, shares: null, deltaWeight: 0, deltaAllocation: null, deltaShares: null, since: null, runBars: null, notes: [],
        high252: null, drawPct: null, dip: null, _i: i };
      // Dip (2026-12-26): a tranche counts only on a stock held · what the closes say about it, or about a new one
      r._dipIn = isHeld && dipIn[w.ticker] ? dipIn[w.ticker] : null;
      if (!ind) { r.notes.push("no-data"); return r; }
      r._facts = dipFacts(cs, r._dipIn ? { since: r._dipIn.since } : null, exitsIn[w.ticker] || null, soldIn[w.ticker] || null);
      r.high252 = r._facts.high252; r.drawPct = r._facts.drawPct;
      r.close = ind.close; r.date = ind.date; r.bars = ind.bars; r._runs = ind.runs;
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
    //         Where a stock stands against its band is judged on its OWN weight (_own), not on its share of that
    //         rounding: the odd basis point goes to whichever holding was cut the most, so the same 9.996% would be
    //         inside the band alone and below it — with a top-up order — beside an unrelated holding.
    apportion(parts).forEach(function (p) { if (p.row) { p.row._cur = p.bp; p.row._own = bpOf(p.pct); } else outsideBp = p.bp; });
    var holdBp = 0, heldBp = 0;   // what stays held after SELL / REDUCE · what is held now
    rows.forEach(function (r) {
      if (!r.held) return;
      heldBp += r._cur;
      r.band = r._own < bpOf(r.min) ? "below" : r._own > bpOf(r.max) ? "above" : "in";
      // Dip (2026-12-26): the part of what it weighs that is its dip tranche — the main rule never sells it
      //   judged on its own weight: a main part within the slack is the same holding measured two ways — all of it is dip
      var dipOwn = r._dipIn ? bpOf(r._dipIn.weight) : 0;
      r._dipBp = !r._dipIn ? 0 : r._own - dipOwn <= Math.max(DIP_SLACK_BP, Math.round(r._own * DIP_SLACK)) ? r._cur : Math.min(r._cur, dipOwn);
      var dipSell = !!(r._dipIn && r._facts && r._facts.sell);
      if (r.checks.sma == null) { r.action = "HOLD"; r._bp = r._cur; r.notes.push("unjudged"); }   // signals not complete: left as it is
      else if (r.checks.sma === false) {                                                            // Close <= SMA 200
        // the main part goes · the dip part stays unless it is armed (DIPSELL) · all dip = nothing for the main rule to sell
        if (!r._dipIn || r._cur - r._dipBp > 0) r.action = "SELL"; else { r.action = "HOLD"; r.notes.push("dip"); }
        r._bp = r._dipIn && !dipSell ? r._dipBp : 0;
      }
      else if (r.emaBull === false) {                                                               // EMA 12 <= EMA 26, above SMA 200
        r.action = "REDUCE";
        r._bp = Math.max(r._dipBp, Math.min(r._cur, bpOf(r.cap / 2)));                              // never below the dip part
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
    function roomOf(r) { return !r.held ? bpOf(r.cap) : r.band === "below" ? Math.max(0, bpOf(r.cap) - r._cur) : 0; }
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
    var wouldLeft = null;   // the cash that would be left had the stocks with no data loaded and qualified (the dips use it)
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
      wouldLeft = left;
    }

    // 5) Dip (2026-12-26 — the user: dips take the cash last): a stock not held at all, grade A or B, at or under the −35%
    //    line with the reset met → min(4%, room up to its grade target after the main rule, the cash left) · grade order,
    //    the deepest first, then the watchlist order. With a stock that failed to load, the cash those stocks would have
    //    taken first is played out too: a dip that would then get less is "unconfirmed".
    rows.filter(function (r) { return !r.held && r._facts && r._facts.trigger && DIP.GRADES.indexOf(r.grade) >= 0; })
      .sort(function (a, b) { return rank[a.grade] - rank[b.grade] || a.drawPct - b.drawPct || a._i - b._i; })
      .forEach(function (r) {
        var want = Math.min(bpOf(DIP.SIZE), Math.max(0, bpOf(r.cap) - (r._bp || 0)));
        var d = r._dip = { action: "WAIT", reason: null, partial: false, unconfirmed: false, add: 0 };
        if (wouldLeft != null) { var w = wouldLeft > CASH_GATE_BP ? Math.min(want, wouldLeft) : 0; wouldLeft -= w; d._would = w; }
        if (want <= 0) { d.reason = "room"; return; }
        if (!(remaining > CASH_GATE_BP)) { d.reason = "cash"; return; }
        d.add = Math.min(want, remaining);
        d.action = "DIP";
        d.partial = d.add < bpOf(DIP.SIZE);
        if (d._would != null && d._would < d.add) d.unconfirmed = true;
        r._bp = (r._bp || 0) + d.add;
        remaining -= d.add;
      });

    var counts = { SELL: 0, REDUCE: 0, BUY: 0, HOLD: 0, WAIT: 0, WATCH: 0, DIP: 0, DIPSELL: 0 };
    rows.forEach(function (r) {
      var bp = r._bp || 0;
      r.currentWeight = (r._cur || 0) / 100;
      r.weight = bp / 100;
      r.allocation = capital != null ? round2(capital * bp / 10000) : null;
      r.shares = r.allocation != null && r.close != null && fx != null ? round2(r.allocation / (r.close * fx)) : null;
      // from what is held to the target: + to buy · − to sell (rounded as a magnitude, so a buy and a sell of the same size agree)
      function money(dBp) { return capital != null ? (dBp < 0 ? -1 : 1) * round2(capital * Math.abs(dBp) / 10000) : null; }
      function sharesFor(m) { return m != null && r.close != null && fx != null ? (m < 0 ? -1 : 1) * round2(Math.abs(m) / (r.close * fx)) : null; }
      var d = bp - (r._cur || 0), amt = money(d);
      r.deltaWeight = d / 100;
      r.deltaAllocation = amt;
      r.deltaShares = sharesFor(amt);
      // Dip (2026-12-26): the dip part of today's trade, on its own
      var f = r._facts;
      if (r._dipIn) {
        var sell = !!(f && f.sell), dd = sell ? -(r._dipBp || 0) : 0, dm = money(dd);
        r.dip = { open: true, boughtOn: r._dipIn.since, weight: (r._dipBp || 0) / 100, armed: !!(f && f.armed), action: sell ? "DIPSELL" : "HOLD",
          since: sell ? f.sell.since : null, runBars: sell ? f.sell.bars : null, deltaWeight: dd / 100, deltaAllocation: dm, deltaShares: sharesFor(dm) };
      } else if (r._dip) {
        var am = money(r._dip.add);
        r.dip = { open: false, action: r._dip.action, reason: r._dip.reason, partial: r._dip.partial, unconfirmed: r._dip.unconfirmed,
          since: f.trigger.since, runBars: f.trigger.bars, deltaWeight: r._dip.add / 100, deltaAllocation: am, deltaShares: sharesFor(am) };
      }
      var dk = dipKindOf(r);
      if (dk) counts[dk] += 1;
      // the run behind the action (round six): SELL → sell · REDUCE → reduce · meets all three → entry · else none
      var run = !r._runs ? null : r.action === "SELL" ? r._runs.sell : r.action === "REDUCE" ? r._runs.reduce : r.qualifies ? r._runs.entry : null;
      r.since = run ? run.since : null;
      r.runBars = run ? run.bars : null;
      counts[r.action] += 1;
    });
    rows.sort(function (a, b) { return ACTION_ORDER[a.action] - ACTION_ORDER[b.action] || byPriority(a, b); });
    rows.forEach(function (r) { delete r._i; delete r._bp; delete r._cur; delete r._own; delete r._add; delete r._runs; delete r._dipIn; delete r._dipBp; delete r._facts; delete r._dip; });

    var invested = holdBp + (afterHolds - remaining);
    return {
      asOf: asOf,
      rows: rows,
      totals: {
        investedPct: invested / 100, cashPct: remaining / 100, heldPct: heldBp / 100, keptPct: holdBp / 100, outsidePct: outsideBp / 100, overPct: over / 100,
        investedValue: capital != null ? round2(capital * invested / 10000) : null,
        cashValue: capital != null ? round2(capital * remaining / 10000) : null,
        capital: capital, counts: counts
      }
    };
  }

  // ---- alerts (round six — the user: "alert เมื่อครบทุกเงื่อนไข … ค้างไว้ 3 วันแรกที่สัญญาณที่ต้อง action ครบ" · "3 trading days")
  // A row that asks for a trade today, in the first ALERT_DAYS trading days of the run behind it:
  //   SELL · REDUCE still to do (not "reduced") · BUY · a HOLD topped back up (TOPUP)
  //   → { ticker, kind, grade, since, last, bars, expiresAt, unconfirmed }
  // last = the row's latest close · bars = which of its days that close is · expiresAt (ms) = when the close AFTER its
  // third day becomes final (00:00 UTC of the day after it) — a Friday signal stays through Tuesday's close.
  // Days are weekdays: a market holiday is not known here (see the trading-day helpers above).
  // WAIT (no cash) and a top-up waiting for cash ask for nothing today: no alert. Pure — the page keeps the list.
  function kindOf(r) {
    var notes = Array.isArray(r.notes) ? r.notes : [];
    if (r.action === "SELL") return "SELL";
    if (r.action === "REDUCE") return notes.indexOf("reduced") < 0 ? "REDUCE" : null;
    if (r.action === "BUY") return "BUY";
    if (r.action === "HOLD" && notes.indexOf("topup") >= 0) return "TOPUP";
    return null;
  }
  function alertsOf(res) {
    var out = [];
    (isObj(res) && Array.isArray(res.rows) ? res.rows : []).forEach(function (r) {
      if (!isObj(r)) return;
      var kind = kindOf(r), k = r.runBars;
      if (!kind || typeof k !== "number" || k < 1 || k > ALERT_DAYS || typeof r.date !== "string" || !isFinite(dayMs(r.date))) return;
      var third = addWeekdays(r.date, ALERT_DAYS - k);
      out.push({ ticker: r.ticker, kind: kind, grade: r.grade, since: r.since, last: r.date, bars: k,
        expiresAt: dayMs(nextWeekday(third)) + DAY_MS, unconfirmed: Array.isArray(r.notes) && r.notes.indexOf("unconfirmed") >= 0 });
    });
    // Dip (2026-12-26): DIP / DIPSELL, counted the same way on the dip's own run — a stock can carry a main alert too
    (isObj(res) && Array.isArray(res.rows) ? res.rows : []).forEach(function (r) {
      var kind = isObj(r) ? dipKindOf(r) : null, k = kind ? r.dip.runBars : null;
      if (!kind || typeof k !== "number" || k < 1 || k > ALERT_DAYS || !isDate(r.date)) return;
      out.push({ ticker: r.ticker, kind: kind, grade: r.grade, since: r.dip.since, last: r.date, bars: k,
        expiresAt: dayMs(nextWeekday(addWeekdays(r.date, ALERT_DAYS - k))) + DAY_MS, unconfirmed: r.dip.unconfirmed === true });
    });
    return out;
  }
  // the dip trade a row asks for today: "DIP" · "DIPSELL" · null (none, a dip waiting for cash or room, a dip kept)
  // a DIPSELL on a row whose main action is SELL is that SELL: it sells everything, the tranche with it (the dip's own rule
  // says the same that day) — one trade, one signal, never the tranche twice
  function dipKindOf(r) {
    var d = isObj(r) && isObj(r.dip) ? r.dip : null;
    if (!d || (d.action !== "DIP" && d.action !== "DIPSELL")) return null;
    return d.action === "DIPSELL" && r.action === "SELL" ? null : d.action;
  }
  // which of its ALERT_DAYS days an alert is on at `now` (ms): its own day at the scan, plus every later weekday whose
  // close is final by now · null once it is over (or for anything that is not an alert)
  // An alert with cal "7d" (BTC / ETH — system-trading-crypto.js, 2026-12-18) trades every day: its days are calendar days.
  function alertDayOf(a, now) {
    // a `last` that is not a date ("22/12/2026", "" — junk in storage) is not an alert: it threw here and blanked /home
    if (!isObj(a) || typeof a.bars !== "number" || typeof a.last !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(a.last) || !isFinite(dayMs(a.last)) ||
      typeof a.expiresAt !== "number") return null;
    var t = nowOf(now);
    if (t >= a.expiresAt) return null;
    var day = a.bars, d = a.last, step = a.cal === "7d" ? function (x) { return isoDay(dayMs(x) + DAY_MS); } : nextWeekday;
    while (day < ALERT_DAYS) {
      d = step(d);
      if (dayMs(d) + DAY_MS > t) break;
      day++;
    }
    return day;
  }

  var SystemTrading = { VERSION: VERSION, WATCHLIST: WATCHLIST, CAPS: CAPS, DEFAULT_GRADES: DEFAULT_GRADES, ACTIONS: ACTIONS, ALERT_DAYS: ALERT_DAYS, DIP: DIP,
    cleanSeries: cleanSeries, indicatorsOf: indicatorsOf, scan: scan, alertsOf: alertsOf, alertDayOf: alertDayOf, dipKindOf: dipKindOf, dipFacts: dipFacts };
  if (typeof window !== "undefined") window.SystemTrading = SystemTrading;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTrading;
})(typeof window !== "undefined" ? window : this);
