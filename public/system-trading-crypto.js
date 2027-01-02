(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading — Model 9 signals for BTC and ETH, signal only (2026-12-18 · Model 9 since 2027-01-01)
  // spec: docs/superpowers/specs/2026-12-18-sdt-crypto-signals-design.md · docs/superpowers/specs/2027-01-01-model9-crypto-design.md
  //
  // The user: "ต้องการให้มีสัญญาณ model7C กับ BTCUSD กับ ETHUSD ด้วย แต่เนื่องจากไม่ใช่หุ้น จะทำได้อย่างไรบ้าง" — picked:
  //   · สัญญาณอย่างเดียว: the zone and its alert, no %, no money, no size, nothing taken from the stocks' cash
  //   · ทุกวัน 7 วัน: the coin's own daily bars (a UTC day, weekends included) — one bar = one day, so SMA 200 ≈ 200 days
  //     and ROC 63 ≈ 9 weeks · an alert's three days are calendar days
  // 2027-01-01 — Model 9 replaces 7C for the coins. The user picked "ข้อ 1" of the BTC backtest (1 million, 1–10 years
  // back: 7C that sells it all when EMA 12 turns under EMA 26, where 7C cut to half) and said "เพิ่ม model9 สำหรับ btc eth
  // เป็นแบบ ข้อ 1 แล้วให้ btc กับ eth ใช้ model9 แทนไปเลย". The indicators are the engine's (system-trading-engine.js —
  // the same cleanSeries, the same EMA / SMA arrays); the zones:
  //   SELL    EMA 12 <= EMA 26 OR Close <= SMA 200              held: sell it all · not held: wait (under SMA 200 an
  //                                                             EMA turn up buys nothing — it waits for all three)
  //   BUY     EMA 12 > EMA 26, Close > SMA 200, ROC 63 > 0      not held: buy · held: keep
  //   HOLD    EMA 12 > EMA 26, Close > SMA 200, ROC 63 <= 0     keep · no new entry — never an alert
  //   null    no SMA 200 yet (< 200 bars) / no data             signals not complete
  // There is no REDUCE: an EMA turn above SMA 200 and a later SMA break are one SELL run (one alert).
  // There is no holding here, so the zone says what the rules say for every case and the user picks theirs.
  // since = the first bar of the zone's unbroken run · day = calendar days from since to the close, inclusive (a bar
  // Yahoo left out does not shift it) · an alert runs days 1–3 and ends when day 4's close is final (00:00 UTC four days
  // after since) — as a stock's, on calendar days. Its record carries cal "7d" (the engine's alertDayOf counts calendar
  // days for it), model "9" (the readers show a coin's alert only with it — a tab opened before 2027-01-01 writes 7C's
  // without it) and no grade, weight or money.
  // Pure: no DOM, no network, no storage. Browser: window.SystemTradingCrypto · Node: module.exports. ES5 only.
  // Needs: technical-indicators.js (AITechnicalIndicators) · system-trading-engine.js (SystemTrading).
  // ============================================================

  var VERSION = "sdtc-3";   // 2027-01-02 sdtc-3: zonesOf exported (the /chart model picker reads the card's own rule) · 2027-01-01 sdtc-2: Model 9 (EMA 12 <= EMA 26 = SELL · no REDUCE)
  var MODEL = "9";
  var COINS = [{ ticker: "BTC-USD", label: "BTC" }, { ticker: "ETH-USD", label: "ETH" }];
  // what a coin may be typed as — none of these is a stock of the watchlist (system-trading-store.js turns them away)
  var ALIASES = ["BTC-USD", "ETH-USD", "BTCUSD", "ETHUSD", "BTC", "ETH"];
  var CAL = "7d";
  var ALERT_DAYS = 3;
  var DAY_MS = 86400000;

  function isObj(v) { return !!v && typeof v === "object"; }
  function engine() {
    var e = root && root.SystemTrading;
    if (!e && typeof require === "function") { try { e = require("./system-trading-engine.js"); } catch (err) { e = null; } }
    if (!e) throw new Error("SystemTrading missing — load system-trading-engine.js before system-trading-crypto.js");
    return e;
  }
  function indicators() {
    var t = root && root.AITechnicalIndicators;
    if (!t && typeof require === "function") { try { t = require("./technical-indicators.js"); } catch (err) { t = null; } }
    if (!t) throw new Error("AITechnicalIndicators missing — load technical-indicators.js before system-trading-crypto.js");
    return t;
  }
  function time(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function dayMs(d) { return Date.parse(d + "T00:00:00Z"); }
  function isoDay(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function isCrypto(v) { return typeof v === "string" && ALIASES.indexOf(v.replace(/^\s+|\s+$/g, "").toUpperCase()) >= 0; }

  function fin(v) { return typeof v === "number" && isFinite(v) ? v : null; }

  // closes (numbers, oldest first) → Model 9's zone on each bar — either test failing sells, all three buy, the rest
  // holds · null while EMA 12 / EMA 26 / SMA 200 are missing, or on a close that is not a number (never a zone from 0) ·
  // the one place the rule lives: the card's rows below and the /chart model picker (asset-chart-model.js, 2027-01-02)
  function zonesOf(closes) {
    if (!Array.isArray(closes)) return [];
    var T = indicators();
    var e12 = T.calculateEMA(closes, 12), e26 = T.calculateEMA(closes, 26), s200 = T.calculateSMA(closes, 200);
    return closes.map(function (c, i) {
      var a = fin(e12[i]), b = fin(e26[i]), s = fin(s200[i]);
      if (s == null || a == null || b == null || fin(c) == null) return null;
      if (c <= s || a <= b) return "SELL";
      return i >= 63 && fin(closes[i - 63]) != null && c / closes[i - 63] > 1 ? "BUY" : "HOLD";
    });
  }

  // one coin's closes ([[date, close]] oldest first, final bars only) → its row · `expectedAt` (ms): the moment the
  // close that should be there is judged at — when this computer asked, never before the fetch
  function rowOf(coin, series, expectedAt) {
    var r = { ticker: coin.ticker, label: coin.label, date: null, close: null, bars: series.length, ema12: null, ema26: null, sma200: null, roc63: null, vsSma200Pct: null,
      conds: { ema: null, sma: null, roc: null }, zone: null, since: null, runBars: null, day: null, expected: isoDay(Math.floor(expectedAt / DAY_MS) * DAY_MS - DAY_MS), stale: false, note: null };
    if (!series.length) { r.note = "no-data"; return r; }
    var T = indicators(), closes = series.map(function (p) { return p[1]; }), n = closes.length;
    var e12 = T.calculateEMA(closes, 12), e26 = T.calculateEMA(closes, 26), s200 = T.calculateSMA(closes, 200);
    function at_(arr, i) { return fin(arr[i]); }
    var zones = zonesOf(closes);
    function zoneAt(i) { return zones[i]; }
    r.date = series[n - 1][0]; r.close = closes[n - 1];
    r.ema12 = at_(e12, n - 1); r.ema26 = at_(e26, n - 1); r.sma200 = at_(s200, n - 1);
    r.roc63 = n > 63 ? (closes[n - 1] / closes[n - 64] - 1) * 100 : null;
    r.vsSma200Pct = r.sma200 != null ? (r.close / r.sma200 - 1) * 100 : null;
    r.conds = { ema: r.ema12 != null && r.ema26 != null ? r.ema12 > r.ema26 : null, sma: r.sma200 != null ? r.close > r.sma200 : null, roc: r.roc63 != null ? r.roc63 > 0 : null };
    r.stale = r.date < r.expected;
    r.zone = zoneAt(n - 1);
    if (r.zone == null) { r.note = r.sma200 == null ? "no-sma200" : "no-data"; return r; }
    var count = 0;
    for (var i = n - 1; i >= 0 && zoneAt(i) === r.zone; i--) count++;
    r.runBars = count;
    r.since = series[n - count][0];
    r.day = Math.round((dayMs(r.date) - dayMs(r.since)) / DAY_MS) + 1;
    return r;
  }

  // { series: { "BTC-USD": bars, "ETH-USD": bars }, ats?: { ticker: ms the server fetched it }, asked?: { ticker: ms this
  // computer asked for it }, now? } → { asOf, rows: [BTC row, ETH row] } · each bar counts once it is final at its own
  // fetch time (else `now`) — a coin's day at 00:00 UTC of the next (07:00 Thai · a US stock's is 22:00 UTC, 2026-12-30) ·
  // the close that should be there ("ยังไม่มีราคาปิด X") is judged at when it was asked, if later (2026-12-23, review bug 2: a copy the server made 23:55 and handed out 00:05 showed no flag at all)
  function scan(input) {
    input = isObj(input) ? input : {};
    var series = isObj(input.series) ? input.series : {}, ats = isObj(input.ats) ? input.ats : {}, asked = isObj(input.asked) ? input.asked : {};
    var now = time(input.now) != null ? input.now : Date.now(), E = engine(), asOf = null;
    var rows = COINS.map(function (coin) {
      var at = time(ats[coin.ticker]) != null ? ats[coin.ticker] : now;
      var ask = time(asked[coin.ticker]);
      var row = rowOf(coin, E.cleanSeries(series[coin.ticker], at, { allDay: true }), ask != null && ask > at ? ask : at);
      if (row.date && (asOf == null || row.date > asOf)) asOf = row.date;
      return row;
    });
    return { asOf: asOf, rows: rows };
  }

  // the signals in their first ALERT_DAYS days → [{ ticker, kind, label, since, last, bars, expiresAt, cal, model }]
  //   kind = SELL · BUY (the zone) · bars = the day (by date) · expiresAt = day 4's close final · model "9"
  function alertsOf(res) {
    var out = [];
    (isObj(res) && Array.isArray(res.rows) ? res.rows : []).forEach(function (r) {
      if (!isObj(r) || (r.zone !== "SELL" && r.zone !== "BUY")) return;
      if (typeof r.day !== "number" || r.day < 1 || r.day > ALERT_DAYS || typeof r.since !== "string" || !isFinite(dayMs(r.since)) || typeof r.date !== "string") return;
      out.push({ ticker: r.ticker, kind: r.zone, label: r.label, since: r.since, last: r.date, bars: r.day, expiresAt: dayMs(r.since) + (ALERT_DAYS + 1) * DAY_MS, cal: CAL, model: MODEL });
    });
    return out;
  }

  var SystemTradingCrypto = { VERSION: VERSION, MODEL: MODEL, COINS: COINS, TICKERS: COINS.map(function (c) { return c.ticker; }), ALIASES: ALIASES, CAL: CAL, ALERT_DAYS: ALERT_DAYS,
    isCrypto: isCrypto, zonesOf: zonesOf, scan: scan, alertsOf: alertsOf };
  if (typeof window !== "undefined") window.SystemTradingCrypto = SystemTradingCrypto;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTradingCrypto;
})(typeof window !== "undefined" ? window : this);
