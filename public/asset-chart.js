(function () {
  "use strict";
  // ============================================================
  // AssetChart — the asset page's TradingView-style price chart (2026-12-31, the user: candles + volume, 15m 1h 4h
  // 12h D W M, full screen, the Model 7C / Model 8 lines EMA12 · EMA26 · SMA200 · SMA225 — BTC / ETH on Model 9 since 2027-01-01).
  //   AssetChart.data   pure helpers (this half — tested in Node: scripts/asset-chart-data-test.js)
  //   AssetChart.mount  draws with Lightweight Charts (vendor/lightweight-charts, Apache-2.0)
  // D = closed daily bars only (the engine's rule: a stock's bar from 22:00 UTC of its date, BTC / ETH from 00:00 UTC
  // next day) + today's unfinished bar built from the latest day of 15m bars, flagged partial ("ยังไม่ปิด").
  // 15m … 12h are drawn in Thai time (bar start + 7 h); D / W / M by the exchange's date.
  // 2027-01-01 ac-2 (/chart): arrows on the candles — AssetChartModel.markersOf (the day each /model8 event or crypto-card
  // zone started), placed by marksFor on D (its day bar) and W / M (the bar holding that day), none on 15m … 12h;
  // a toggle "ลูกศร" (pref hidden "arrows") and the readout names the arrow under the cursor.
  // 2027-01-02 ac-4 (/chart model picker · spec 2027-01-02-chart-model-picker-design.md): opts.model "7C" | "8" | "9" +
  // AssetChart.setModel(m) — only that model's lines are drawn (MODEL_LINES · the user's hidden lines still apply), the
  // chip / arrows / notes are that model's, "ลองดู" when it is not the asset's own model · no request · no opts.model =
  // the /asset chart, unchanged (all four lines, the asset's own model).
  // 2027-01-02 ac-5 (spec 2027-01-02-chart-qqq-gate-design.md · the user: "ทำไมฉันไม่เห็น sma150 ใน qqq"): on /chart under
  // Model 8 — QQQ's SMA 150 (the half lot counts an EMA 12 cross-up only on a day QQQ closed not below it) drawn on the QQQ
  // chart (line "sma150", made only when opts.model is given) · a pill next to the chip on every asset says where QQQ stands
  // (AssetChartModel.qqqGate on the chip's own QQQ copy · none while QQQ is being asked) · /asset: neither.
  // 2027-01-02 ac-6 (spec 2027-01-02-chart-measure-design.md · the user: "วัดจากจุดนึงไปจุดนึง แล้วเห็น % บวกหรือลบ"): the
  // measure tool (ChartMeasure, chart-measure.js) — made only when the page gives ids.measure (its button) AND loads
  // chart-measure.js (/chart does · /asset neither) · the readout repeats its text (a360-measure) · Esc / a timeframe change /
  // another symbol clears it · a data refresh on the same timeframe keeps it.
  // ============================================================
  var root = typeof window !== "undefined" ? window : null;

  function indicators() {
    if (root && root.AITechnicalIndicators) return root.AITechnicalIndicators;
    if (typeof require === "function") return require("./technical-indicators.js");
    throw new Error("AITechnicalIndicators missing — load technical-indicators.js before asset-chart.js");
  }

  var DAY_MS = 86400000;
  var STOCK_FINAL_MS = 22 * 3600000; // same as system-trading-engine.js cleanSeries (05:00 Thai · 2026-12-30)
  var THAI_SEC = 25200;
  var TIMEFRAMES = ["15m", "1h", "4h", "12h", "D", "W", "M"];
  var API_INTERVAL = { "15m": "15m", "1h": "1h", "4h": "4h", "12h": "12h", W: "1wk", M: "1mo" };
  var INTRADAY = { "15m": true, "1h": true, "4h": true, "12h": true };
  var LINE_KEYS = ["ema12", "ema26", "sma200", "sma225", "sma150"];   // sma150: QQQ on Model 8, /chart only (ac-5)
  var PREF_KEYS = LINE_KEYS.concat(["arrows"]);   // what the prefs' hidden list may hold
  var MODELS = ["7C", "8", "9"];
  var MODEL_LINES = { "7C": ["ema12", "ema26", "sma200"], "8": ["ema12", "ema26", "sma225"], "9": ["ema12", "ema26", "sma200"] };
  var ARROW_SRC = { "7C": "แบบหน้า /model7c", "8": "แบบหน้า /model8", "9": "แบบการ์ดคริปโต" };
  var PREFS_KEY = "assetChart_v1";
  var MARK_COLOR = { buy: "#10b981", half: "#6ee7b7", reduce: "#f59e0b", sell: "#f43f5e" };

  // a price only when it is a real positive number — null / "" / NaN never become 0
  function price(v) {
    return typeof v === "number" && isFinite(v) && v > 0 ? v : null;
  }
  function finite(v) {
    return typeof v === "number" && isFinite(v);
  }
  function isoDate(sec) {
    return new Date(sec * 1000).toISOString().slice(0, 10);
  }
  // { open, high, low, close, volume } from any bar-like object, or null when it has no close
  function ohlc(b) {
    if (!b || typeof b !== "object") return null;
    var c = price(b.close);
    if (c == null) return null;
    var o = price(b.open) || c, h = price(b.high), l = price(b.low);
    return {
      open: o,
      high: Math.max(h || 0, o, c),
      low: Math.min(l || Infinity, o, c),
      close: c,
      volume: finite(b.volume) && b.volume > 0 ? b.volume : 0
    };
  }

  // daily payload bars → closed bars only, oldest first, same date twice = the last one wins
  function finalDaily(bars, nowMs, allDay) {
    var finalMs = allDay ? DAY_MS : STOCK_FINAL_MS, byDate = {};
    (Array.isArray(bars) ? bars : []).forEach(function (b) {
      var v = ohlc(b);
      if (!v || typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(b.date)) return;
      var d = b.date.slice(0, 10);
      var finalAt = Date.parse(d + "T00:00:00Z") + finalMs;
      if (!isFinite(finalAt) || finalAt > nowMs) return;
      v.date = d;
      byDate[d] = v;
    });
    return Object.keys(byDate).sort().map(function (d) {
      var v = byDate[d];
      return { date: d, open: v.open, high: v.high, low: v.low, close: v.close, volume: v.volume };
    });
  }

  // the moment a daily payload is judged at: its fetchedAt — the engine's rule, cleanSeries(bars, fetchedAt) — so a
  // tab left open overnight, a CDN copy or the server's cached copy never labels a mid-day bar closed (final review)
  //   missing / unreadable / in the future → now
  function dailyAsOf(fetchedAt, nowMs) {
    var t = typeof fetchedAt === "string" ? Date.parse(fetchedAt) : NaN;
    return isFinite(t) && t <= nowMs ? t : nowMs;
  }
  // a bar cutoff (stock 22:00Z · 24-hour market 00:00Z) has passed since the payload was judged → it is behind
  function dailyStale(asOfMs, nowMs, allDay) {
    var cut = allDay ? 0 : STOCK_FINAL_MS;
    return nowMs >= Math.floor((asOfMs - cut) / DAY_MS) * DAY_MS + cut + DAY_MS;
  }

  // the days after the last closed bar, built from the 15m payload (exchange-local days): the last one is today's
  // unfinished bar (partial) · days before it fill the gap while the daily payload is behind · a weekend → []
  function formingDays(finalBars, intraday) {
    if (!intraday || !Array.isArray(intraday.bars) || !intraday.bars.length) return [];
    var gmt = finite(intraday.gmtoffset) ? intraday.gmtoffset : 0;
    var rows = [];
    intraday.bars.forEach(function (b) {
      var v = ohlc(b);
      if (v && finite(b.t)) { v.t = b.t; rows.push(v); }
    });
    rows.sort(function (a, b) { return a.t - b.t; });
    var lastFinal = Array.isArray(finalBars) && finalBars.length ? String(finalBars[finalBars.length - 1].date || "") : "";
    var out = [], cur = null;
    rows.forEach(function (r) {
      var date = isoDate(r.t + gmt);
      if (date <= lastFinal) return;
      if (!cur || cur.date !== date) {
        cur = { date: date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume };
        out.push(cur);
        return;
      }
      cur.high = Math.max(cur.high, r.high);
      cur.low = Math.min(cur.low, r.low);
      cur.close = r.close;
      cur.volume += r.volume;
    });
    if (out.length) out[out.length - 1].partial = true;
    return out;
  }
  // today's unfinished daily bar: the last of formingDays (null when the latest 15m day is already closed)
  function formingDay(finalBars, intraday) {
    var days = formingDays(finalBars, intraday);
    return days.length ? days[days.length - 1] : null;
  }

  // → [{ time, open, high, low, close, volume, partial? }] ascending and unique (Lightweight Charts throws otherwise)
  //   D: an array of day bars (finalDaily + formingDay) · W / M: the payload, time = bar.date
  //   15m … 12h: the payload, time = t + 7 h so the chart's clock reads Thai time (gmtoffset is not used for that)
  function toChartBars(tf, input, gmtoffset) {
    var list = Array.isArray(input) ? input : (input && typeof input === "object" && Array.isArray(input.bars) ? input.bars : []);
    var intraday = !!INTRADAY[tf], byTime = {}, keys = [];
    list.forEach(function (b) {
      var v = ohlc(b), time;
      if (!v) return;
      if (intraday) {
        if (!finite(b.t)) return;
        time = b.t + THAI_SEC;
      } else {
        if (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(b.date)) return;
        time = b.date.slice(0, 10);
      }
      var bar = { time: time, open: v.open, high: v.high, low: v.low, close: v.close, volume: v.volume };
      if (b.partial === true) bar.partial = true;
      if (!Object.prototype.hasOwnProperty.call(byTime, time)) keys.push(time);
      byTime[time] = bar;
    });
    keys.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    var bars = keys.map(function (k) { return byTime[k]; });
    if (!Array.isArray(input) && input && input.partialLast === true && bars.length) bars[bars.length - 1].partial = true;
    return bars;
  }

  // the four lines on the chart's own bars, from the site's one EMA / SMA (technical-indicators.js)
  function lines(chartBars) {
    var TI = indicators();
    var closes = (Array.isArray(chartBars) ? chartBars : []).map(function (b) { return b.close; });
    return {
      ema12: TI.calculateEMA(closes, 12),
      ema26: TI.calculateEMA(closes, 26),
      sma200: TI.calculateSMA(closes, 200),
      sma225: TI.calculateSMA(closes, 225),
      sma150: TI.calculateSMA(closes, 150)
    };
  }

  // a symbol with no OHLC (a Thai fund's NAV) has D only
  function availability(hasOhlc) {
    var out = {};
    TIMEFRAMES.forEach(function (tf) { out[tf] = tf === "D" || !!hasOhlc; });
    return out;
  }

  // the numbers above the chart for bar i · chgPct in % against bar i − 1 (null for the first bar)
  function readout(chartBars, L, i) {
    if (!Array.isArray(chartBars) || !finite(i) || i % 1 !== 0 || i < 0 || i >= chartBars.length) return null;
    var b = chartBars[i], prev = i > 0 ? chartBars[i - 1] : null;
    function at(k) {
      var a = L && L[k], v = Array.isArray(a) ? a[i] : null;
      return finite(v) ? v : null;
    }
    return {
      o: b.open, h: b.high, l: b.low, c: b.close,
      chgPct: prev && price(prev.close) ? (b.close / prev.close - 1) * 100 : null,
      vol: b.volume,
      ema12: at("ema12"), ema26: at("ema26"), sma200: at("sma200"), sma225: at("sma225"), sma150: at("sma150"),
      partial: b.partial === true
    };
  }

  // the arrows on the chart's own bars (2027-01-01) — marks = AssetChartModel.markersOf ([{ date, kind, model }]),
  // arrow = AssetChartModel.ARROW:
  //   D: on the bar of that day, never on the unfinished (partial) bar · W / M: on the last bar starting on or before that
  //   day (the week / month holding it), several in one bar in date order · 15m … 12h: none
  // → Lightweight Charts series markers, oldest first (+ kind / model for the readout)
  function marksFor(tf, chartBars, marks, arrow) {
    if (TIMEFRAMES.indexOf(tf) < 0 || INTRADAY[tf] || !Array.isArray(chartBars) || !Array.isArray(marks) || !arrow || typeof arrow !== "object") return [];
    var bars = chartBars.filter(function (b) { return b && typeof b === "object" && typeof b.time === "string"; });
    if (!bars.length) return [];
    var at = Object.create(null);
    bars.forEach(function (b) { at[b.time] = b; });
    var list = marks.filter(function (m) {
      return m && typeof m === "object" && typeof m.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.date) &&
        Object.prototype.hasOwnProperty.call(arrow, m.kind) && arrow[m.kind] && typeof arrow[m.kind] === "object";
    }).map(function (m, i) { return { m: m, i: i }; });
    list.sort(function (a, b) { return a.m.date < b.m.date ? -1 : a.m.date > b.m.date ? 1 : a.i - b.i; });
    var out = [];
    list.forEach(function (x) {
      var m = x.m, bar = null;
      if (tf === "D") bar = at[m.date] && !at[m.date].partial ? at[m.date] : null;
      else for (var j = bars.length - 1; j >= 0; j--) if (bars[j].time <= m.date) { bar = bars[j]; break; }
      if (!bar) return;
      var A = arrow[m.kind];
      out.push({ time: bar.time, position: A.pos === "above" ? "aboveBar" : "belowBar", color: MARK_COLOR[A.tone] || MARK_COLOR.buy,
        shape: A.shape, text: A.label, kind: m.kind, model: m.model });
    });
    return out;
  }

  function cleanPrefs(p) {
    var tf = p && TIMEFRAMES.indexOf(p.tf) >= 0 ? p.tf : "D";
    var hidden = [];
    (p && Array.isArray(p.hidden) ? p.hidden : []).forEach(function (k) {
      if (PREF_KEYS.indexOf(k) >= 0 && hidden.indexOf(k) < 0) hidden.push(k);
    });
    return { tf: tf, hidden: hidden };
  }
  function loadPrefs(storage) {
    try {
      var raw = storage && storage.getItem(PREFS_KEY);
      return cleanPrefs(raw ? JSON.parse(raw) : null);
    } catch (e) {
      return { tf: "D", hidden: [] };
    }
  }
  function savePrefs(storage, prefs) {
    try {
      if (storage) storage.setItem(PREFS_KEY, JSON.stringify(cleanPrefs(prefs)));
    } catch (e) { /* private mode / full storage: the choice just is not remembered */ }
  }

  // ============================================================
  // mount — one chart on the page, drawn with Lightweight Charts (window.LightweightCharts, vendored 5.4.0).
  // The page re-renders often (snapshot · watchlist · privacy lock): the same symbol re-attaches the same chart node
  // (same timeframe, same zoom, no request); another symbol, or daily OHLC arriving after a closes-only mount, rebuilds.
  // ============================================================
  var COLORS = { up: "#10b981", down: "#f43f5e", ema12: "#f59e0b", ema26: "#a855f7", sma200: "#64748b", sma225: "#0ea5e9", sma150: "#f472b6" };
  var VOL_UP = "rgba(16, 185, 129, 0.45)", VOL_DOWN = "rgba(244, 63, 94, 0.45)", GRID = "rgba(148, 163, 184, 0.10)";
  var LINE_NAMES = { ema12: "EMA12", ema26: "EMA26", sma200: "SMA200", sma225: "SMA225", sma150: "SMA150" };
  var TF_LABEL = { "15m": "15 นาที", "1h": "1 ชม.", "4h": "4 ชม.", "12h": "12 ชม.", D: "วัน", W: "สัปดาห์", M: "เดือน" };
  var TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var MEM_MS = 60000;
  var MEM = {};       // providerSymbol|tf → { at, payload } or { promise } — kept across re-mounts, 60 s
  var TOKEN = 0;      // every timeframe change takes a new one: an answer for an older one is dropped
  var docBound = false;
  var S = fresh();

  function fresh() {
    return { symbol: null, opts: null, dataKey: null, node: null, msg: null, chart: null, series: {}, tf: "D", hidden: [],
      hasOhlc: false, closesMode: false, allDay: false, daily: null, dailyAsked: null, dayFinal: [], forming: [], bars: [], L: null, cursor: null, fsFallback: false,
      badge: null, marks: [], marksKey: null, markerApi: null, shown: [], marksPending: false, model: null, gate: null, gateKey: null, measure: null };
  }
  function modelOf(v) { return MODELS.indexOf(v) >= 0 ? v : null; }
  // a line is part of the model on screen (no model picked = all four, the /asset chart) · drawn = that and not hidden
  // SMA150 (ac-5): QQQ's own half-lot line — only when Model 8 is picked and the asset on screen is QQQ (never on /asset)
  function inModel(k) {
    if (k === "sma150") return S.model === "8" && qqqAsset();
    return !S.model || MODEL_LINES[S.model].indexOf(k) >= 0;
  }
  function qqqAsset() { return !!S.opts && String(S.opts.providerSymbol || S.opts.symbol || "").replace(/^\s+|\s+$/g, "").toUpperCase() === "QQQ"; }
  function lineOn(k) { return inModel(k) && S.hidden.indexOf(k) < 0; }
  function doc() { return root && root.document; }
  function el(id) { return id && doc() ? doc().getElementById(id) : null; }
  function ids() { return (S.opts && S.opts.ids) || {}; }
  function storage() { try { return root.localStorage; } catch (e) { return null; } }
  function each(list, fn) { Array.prototype.forEach.call(list || [], fn); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function group3(s) { return s.replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function fmtNum(v, dec) {
    var s = Math.abs(v).toFixed(dec), parts = s.split(".");
    return (v < 0 ? "-" : "") + group3(parts[0]) + (parts[1] ? "." + parts[1] : "");
  }
  function fmtPrice(v) {
    if (!finite(v)) return "—";
    var a = Math.abs(v);
    return fmtNum(v, a >= 10000 ? 0 : a >= 1 ? 2 : 4);
  }
  function fmtVol(v) {
    if (!finite(v) || v <= 0) return "—";
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return String(Math.round(v));
  }
  function thaiDate(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
    return m ? Number(m[3]) + " " + TH_MONTHS[Number(m[2]) - 1] + " " + m[1] : "";
  }
  function allNull(arr) {
    for (var i = 0; i < (arr || []).length; i++) if (finite(arr[i])) return false;
    return true;
  }
  function dataKeyOf(o) {
    if (o.dailyBars && o.dailyBars.length) {
      var lb = o.dailyBars[o.dailyBars.length - 1] || {};
      return "ohlc:" + o.dailyBars.length + ":" + lb.date + ":" + lb.close;
    }
    if (o.closesOnly && o.closesOnly.closes && o.closesOnly.closes.length) return "close:" + o.closesOnly.closes.length;
    return "none";
  }
  function closesDays(c) {
    var out = [], dates = (c && c.dates) || [], closes = (c && c.closes) || [];
    for (var i = 0; i < dates.length; i++) {
      var v = price(closes[i]);
      if (v != null) out.push({ date: dates[i], open: v, high: v, low: v, close: v, volume: 0 });
    }
    return out;
  }
  function inkOf(host) {
    try { var c = root.getComputedStyle(host).color; if (c) return c; } catch (e) { /* no computed style */ }
    return "#cbd5e1";
  }

  // ---------- requests (memory 60 s · a failed or erroring answer is not remembered)
  function load(tf) {
    var sym = (S.opts && (S.opts.providerSymbol || S.opts.symbol)) || "";
    var key = sym + "|" + tf, hit = MEM[key];
    if (hit && hit.payload && Date.now() - hit.at < MEM_MS) return Promise.resolve(hit.payload);
    if (hit && hit.promise) return hit.promise;
    var url = "/api/ohlc?symbol=" + encodeURIComponent(sym) + "&interval=" + API_INTERVAL[tf];
    var p;
    try { p = root.fetch(url); } catch (e) { p = Promise.reject(e); }
    p = Promise.resolve(p).then(function (r) { return r.json(); }).then(function (payload) {
      if (!payload || typeof payload !== "object") throw new Error("bad answer");
      if (payload.error) delete MEM[key];
      else MEM[key] = { at: Date.now(), payload: payload };
      return payload;
    }, function (err) { delete MEM[key]; throw err; });
    MEM[key] = { promise: p };
    return p;
  }
  function fresh15m() {
    var hit = MEM[((S.opts && (S.opts.providerSymbol || S.opts.symbol)) || "") + "|15m"];
    return hit && hit.payload && Date.now() - hit.at < MEM_MS ? hit.payload : null;
  }

  // ---------- the Model 8 / 9 label (2027-01-01 · AssetChartModel, asset-chart-model.js — no module on the page = no
  // chip). Always the closed daily bars of the payload, whatever timeframe is on screen. Model 8 needs QQQ's closes for
  // the half lot: asked once per visit, again only after a stock cutoff (22:00 UTC) passed since its fetchedAt
  var QQQ_URL = "/api/ohlc?symbol=QQQ&days=1500";
  var QQQ = { data: null, promise: null, askedFor: null };
  function model() { return root && root.AssetChartModel && typeof root.AssetChartModel.badgeOf === "function" ? root.AssetChartModel : null; }
  function loadQqq() {
    var q = QQQ.data;
    if (QQQ.promise) return QQQ.promise;
    if (q && (QQQ.askedFor === q.asOf || !dailyStale(q.asOf, Date.now(), false))) return Promise.resolve(q);
    if (q) QQQ.askedFor = q.asOf;
    var p;
    try { p = q ? root.fetch(QQQ_URL, { cache: "no-store" }) : root.fetch(QQQ_URL); } catch (e) { p = Promise.reject(e); }
    QQQ.promise = Promise.resolve(p).then(function (r) { return r && r.ok !== false ? r.json() : null; }).then(function (payload) {
      QQQ.promise = null;
      var bars = payload && Array.isArray(payload.bars) ? payload.bars.filter(function (b) { return b && price(b.close) != null; }) : [];
      var asOf = dailyAsOf(payload && payload.fetchedAt, Date.now());
      if (bars.length && (!QQQ.data || asOf > QQQ.data.asOf)) QQQ.data = { bars: bars, asOf: asOf };
      return QQQ.data;
    }, function () { QQQ.promise = null; return QQQ.data; });   // a failure is not kept: the next symbol asks again
    return QQQ.promise;
  }
  function computeBadge() {
    var M = model();
    S.badge = null;
    if (!M || !S.opts) return;
    try {
      S.badge = M.badgeOf({ symbol: S.opts.symbol, provider: S.opts.providerSymbol, bars: S.daily ? S.daily.bars : null, asOf: S.daily ? S.daily.asOf : null,
        closesOnly: S.closesMode ? S.opts.closesOnly : null, qqq: QQQ.data, model: S.model });
    } catch (e) { S.badge = null; }
  }
  // Model 8 only (7C / 9: no QQQ) — the model on screen, any asset · loadQqq decides whether its copy is still good · the
  // chip follows its answer unless the chart moved on (another symbol / torn down)
  function refreshQqq(chart) {
    var M = model();
    if (!M || !S.opts || signalModel() !== "8") return;
    loadQqq().then(function () {
      if (S.chart !== chart) return;
      computeBadge();
      scheduleMarks();
      renderReadout();
    });
  }
  function startBadge() {
    if (!model()) return;
    computeBadge();
    scheduleMarks();
    refreshQqq(S.chart);
  }

  // ---------- the arrows (2027-01-01 · /chart): markersOf once per data + QQQ copy (a timeframe switch or a re-mount of
  // the same data reuses them) · drawn with the library's series markers plugin — an older build without it: no arrows
  // the model on screen: the one picked (/chart) or the asset's own — "7C" · "8" · "9" · null = this asset has no model
  // here and none was picked (a 24-hour pair other than BTC / ETH on /asset · final review 2027-01-01)
  function signalModel() {
    var M = model();
    return S.model || (M && S.opts ? M.modelFor(S.opts.symbol, S.opts.providerSymbol) : null);
  }
  // a 24-hour market (BTC / ETH / another …-USD pair) — exactly the assets whose own model is not Model 8
  function allDayAsset() {
    var M = model();
    return !!(M && S.opts && M.modelFor(S.opts.symbol, S.opts.providerSymbol) !== "8");
  }
  function computeMarks() {
    var M = model();
    if (!M || typeof M.markersOf !== "function" || !S.opts) { S.marks = []; S.marksKey = null; return; }
    var eff = signalModel();
    var key = S.dataKey + "|" + (S.daily ? S.daily.asOf : "-") + "|" + eff + "|" + (eff === "8" ? (QQQ.data ? QQQ.data.asOf : "none") : "-");
    if (key === S.marksKey) return;
    S.marksKey = key;
    try {
      var m = M.markersOf({ symbol: S.opts.symbol, provider: S.opts.providerSymbol, bars: S.daily ? S.daily.bars : null, asOf: S.daily ? S.daily.asOf : null,
        closesOnly: S.closesMode ? S.opts.closesOnly : null, qqq: QQQ.data, model: S.model });
      S.marks = Array.isArray(m) ? m : [];
    } catch (e) { S.marks = []; }
  }
  function applyMarks() {
    var M = model();
    S.shown = S.hidden.indexOf("arrows") >= 0 || !S.bars.length || !M ? [] : marksFor(S.tf, S.bars, S.marks, M.ARROW);
    if (!S.markerApi) return;
    try { S.markerApi.setMarkers(S.shown); } catch (e) { /* the chart is going away */ }
  }
  function arrowsTitle() {
    var M = model(), off = S.hidden.indexOf("arrows") >= 0;
    if (!M) return "ไม่มีลูกศรสัญญาณบนหน้านี้";
    var eff = signalModel();
    if (S.opts && !eff) return "ไม่มีสัญญาณสำหรับสินทรัพย์นี้ — Model 8 ใช้กับหุ้น · Model 9 ใช้กับ BTC / ETH";
    if (INTRADAY[S.tf]) return "ลูกศรแสดงบนกราฟรายวัน สัปดาห์ และเดือน";
    var t = "ลูกศรสัญญาณ Model " + eff + " " + ARROW_SRC[eff] + " · กดเพื่อ" + (off ? "แสดง" : "ซ่อน");
    if (eff === "8" && !QQQ.data) t += "\nQQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้";
    if (eff === "8" && allDayAsset()) t += "\nครึ่งไม้ไม่นับวันที่ EMA ตัดขึ้นวันเสาร์-อาทิตย์หรือวันหยุดตลาดหุ้นสหรัฐ";
    return t;
  }
  function refreshArrowBtn() {
    var lnBox = el(ids().lines), b = lnBox && lnBox.querySelector('[data-line="arrows"]');
    if (b) b.title = arrowsTitle();
  }
  function updateMarks() {
    computeMarks();
    applyMarks();
    refreshArrowBtn();
  }
  // the replay is the slow part (BTC's 1,500 days ≈ 0.6 s · Task 5 real data): in a browser the candles paint first and
  // the arrows follow one frame later (requestAnimationFrame → a task) · triggers meanwhile share that one run · a chart
  // dropped meanwhile (another symbol) skips it · no requestAnimationFrame (Node tests) → at once
  function scheduleMarks() {
    var R = root, chart = S.chart;
    if (!R || typeof R.requestAnimationFrame !== "function" || typeof R.setTimeout !== "function" || !chart) { updateMarks(); return; }
    refreshArrowBtn();
    if (S.marksPending) return;
    S.marksPending = true;
    R.requestAnimationFrame(function () {
      R.setTimeout(function () {
        if (S.chart !== chart) return;
        S.marksPending = false;
        updateMarks();
        renderReadout();
      }, 0);
    });
  }
  function markHtml(bar) {
    var M = model(), out = "";
    if (!bar || !M || !M.ARROW) return "";
    S.shown.forEach(function (m) {
      var A = M.ARROW[m.kind];
      if (m.time !== bar.time || !A) return;
      out += '<span class="a360-rd-mark is-' + esc(A.tone) + '">' + esc(A.icon + " " + A.label) + " · Model " + esc(m.model) + "</span>";
    });
    return out;
  }
  function chipHtml() {
    var b = S.badge;
    if (!b) return "";
    var tag = b.model === "7C" ? "7C" : b.model === "9" ? "M9" : "M8";
    return '<span class="a360-mz is-' + esc(b.tone) + '" title="' + esc(b.title).replace(/\n/g, "&#10;") + '"><b>' + tag + "</b> " + esc(b.icon + " " + b.label) +
      (b.trial ? '<i class="a360-mz-try">ลองดู</i>' : "") + "</span>";
  }
  // the QQQ pill (ac-5 · /chart, Model 8 picked): AssetChartModel.qqqGate on the chip's QQQ copy and the chip's latest day
  // (QQQ without a close on that day → no verdict · final review), worked out once per copy + day ·
  // nothing while QQQ is being asked · a failed ask → its "ยังไม่รู้ราคา" answer · 7C / 9 / the /asset chart: none
  function gateHtml() {
    var M = model();
    if (S.model !== "8" || !M || typeof M.qqqGate !== "function") return "";
    if (!QQQ.data && QQQ.promise) return "";
    var day = S.badge && typeof S.badge.date === "string" ? S.badge.date : null;
    var k = (QQQ.data ? QQQ.data.asOf + ":" + QQQ.data.bars.length : "none") + "|" + day;
    if (k !== S.gateKey) {
      S.gateKey = k;
      try { S.gate = M.qqqGate(QQQ.data, day); } catch (e) { S.gate = null; }
    }
    var g = S.gate;
    if (!g || typeof g.text !== "string") return "";
    return '<span class="a360-qqq is-' + esc(g.state) + '" title="' + esc(g.title).replace(/\n/g, "&#10;") + '">' + esc(g.text) + "</span>";
  }

  // ---------- the measure tool (ac-6 · /chart only: ids.measure + chart-measure.js)
  function measureApi() { return root && root.ChartMeasure && typeof root.ChartMeasure.attach === "function" ? root.ChartMeasure : null; }
  function fontOf(host) {
    try { var f = root.getComputedStyle(host).fontFamily; return typeof f === "string" && f ? f : "system-ui, sans-serif"; } catch (e) { return "system-ui, sans-serif"; }
  }
  // the tool's text in the readout: a hint while waiting for a point (is-hint) · the result in its colour (is-up / is-down)
  // lead = the cursor bar's arrow chip (markHtml): it shares the row, else it wraps to a line of its own as the pointer crosses
  // an arrow bar — with the tool off it is returned as it was
  function measureHtml(lead) {
    lead = lead || "";
    if (!S.measure) return lead;
    var txt = S.measure.text();
    if (!txt) return lead;
    var r = S.measure.result();
    // a row of its own, one line high (chart.css): the text grows as the pointer moves — the chart must not move with it
    return '<span class="a360-measure-row">' + lead + '<span class="a360-measure ' + (r ? (r.up ? "is-up" : "is-down") : "is-hint") + '">' + esc(txt) + "</span></span>";
  }
  function refreshMeasureBtn() {
    var b = el(ids().measure);
    if (!b) return;
    var on = !!(S.measure && S.measure.isActive());
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.classList.toggle("is-active", on);
    b.disabled = !S.measure || !S.bars.length;
  }
  function onMeasure() { renderReadout(); refreshMeasureBtn(); }

  // ---------- message box over the chart (loading · no bars · no data)
  function showMessage(text, withBack) {
    var m = S.msg, d = doc();
    if (!m || !d) return;
    m.textContent = "";
    var span = d.createElement("span");
    span.textContent = text;
    m.appendChild(span);
    if (withBack) {
      var b = d.createElement("button");
      b.setAttribute("type", "button");
      b.className = "a360-tv-back";
      b.textContent = "กลับไปดูรายวัน";
      b.addEventListener("click", function () { setTimeframe("D"); });
      m.appendChild(b);
    }
    m.hidden = false;
  }
  function hideMessage() {
    if (!S.msg) return;
    S.msg.textContent = "";
    S.msg.hidden = true;
  }
  function clearSeries() {
    if (S.measure) S.measure.cancel();   // no bars → nothing to measure
    Object.keys(S.series).forEach(function (k) { S.series[k].setData([]); });
    S.bars = [];
    S.L = null;
    S.cursor = null;
    applyMarks();
    renderReadout();
    renderNote();
    refreshMeasureBtn();
  }
  function showEmpty(tf) {
    clearSeries();
    showMessage("ไม่มีราคาราย " + TF_LABEL[tf] + " ของ " + (S.opts.symbol || ""), tf !== "D");
  }

  // ---------- drawing
  function draw(bars, fit) {
    hideMessage();
    var firstBefore = S.bars.length ? S.bars[0].time : null;
    S.bars = bars;
    S.L = lines(bars);
    S.cursor = null;
    // another timeframe / the first draw (fit) → the box's points were bars of the old list: clear it · a refresh on the
    // same timeframe (fit false: today's bar moved) keeps it — the old bars keep their places · unless the list now starts
    // on another day (the days=1500 window is counted from now): every place would be another bar → clear it
    if (S.measure && (fit || (firstBefore != null && bars[0].time !== firstBefore))) S.measure.cancel();
    var lastClose = bars[bars.length - 1].close;
    var precision = lastClose < 1 ? 4 : 2, fmt = { type: "price", precision: precision, minMove: Math.pow(10, -precision) };
    if (S.closesMode) {
      S.series.price.applyOptions({ priceFormat: fmt });
      S.series.price.setData(bars.map(function (b) { return { time: b.time, value: b.close }; }));
    } else {
      S.series.candle.applyOptions({ priceFormat: fmt });
      S.series.candle.setData(bars.map(function (b) { return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }; }));
      S.series.volume.setData(bars.map(function (b) { return { time: b.time, value: b.volume, color: b.close >= b.open ? VOL_UP : VOL_DOWN }; }));
    }
    LINE_KEYS.forEach(function (k) {
      var arr = S.L[k];
      if (!S.series[k]) return;   // sma150 has no series on /asset (ac-5)
      S.series[k].setData(bars.map(function (b, i) { return finite(arr[i]) ? { time: b.time, value: arr[i] } : { time: b.time }; }));
      S.series[k].applyOptions({ visible: lineOn(k) });
    });
    applyMarks();
    var ts = S.chart.timeScale();
    ts.applyOptions({ timeVisible: !!INTRADAY[S.tf], secondsVisible: false });
    if (fit) ts.setVisibleLogicalRange({ from: Math.max(0, bars.length - 150), to: bars.length + 5 });
    renderReadout();
    renderNote();
    refreshMeasureBtn();
  }
  function drawDay(fit) {
    var days = S.closesMode ? closesDays(S.opts.closesOnly) : S.dayFinal.concat(S.forming);
    var bars = toChartBars("D", days);
    if (!bars.length) { clearSeries(); showMessage("ยังไม่มีราคาของ " + (S.opts.symbol || ""), false); return; }
    draw(bars, fit);
  }
  function adopt15m(p) {
    if (p && typeof p.allDay === "boolean" && p.allDay !== S.allDay) {
      S.allDay = p.allDay;
      S.dayFinal = finalDaily(S.daily.bars, S.daily.asOf, S.allDay);
    }
    S.forming = formingDays(S.dayFinal, p);
  }
  function dayKey() { return JSON.stringify([S.allDay, S.dayFinal.length, S.forming]); }
  // the daily payload is behind (a cutoff has passed since its fetchedAt) → ask for it again, once per payload
  function refreshDaily(token) {
    var d = S.daily, chart = S.chart;
    if (!d || S.dailyAsked === d.asOf || !dailyStale(d.asOf, Date.now(), S.allDay)) return Promise.resolve();
    S.dailyAsked = d.asOf;
    var sym = (S.opts && (S.opts.providerSymbol || S.opts.symbol)) || "", p;
    try { p = root.fetch("/api/ohlc?symbol=" + encodeURIComponent(sym) + "&days=1500", { cache: "no-store" }); } catch (e) { p = Promise.reject(e); }
    return Promise.resolve(p).then(function (r) { return r && r.ok !== false ? r.json() : null; }).then(function (payload) {
      if (S.chart !== chart || !payload || !Array.isArray(payload.bars)) return;
      var bars = payload.bars.filter(function (b) { return b && price(b.close) != null; });
      var asOf = dailyAsOf(payload.fetchedAt, Date.now());
      if (!bars.length || asOf <= S.daily.asOf) return; // nothing newer (a CDN copy as old as ours)
      S.daily = { bars: bars, asOf: asOf };
      S.dayFinal = finalDaily(bars, asOf, S.allDay);
      var hit = fresh15m();
      S.forming = hit ? formingDays(S.dayFinal, hit) : [];
      computeBadge();   // the label follows the fresh closes
      scheduleMarks();  // …and so do the arrows (Review Focus 4)
      if (token === TOKEN && S.tf === "D") drawDay(false);
      else renderReadout();
      refreshQqq(chart); // a cutoff passed for the daily payload → QQQ's copy may stop a day short too (final review I1)
    }, function () { /* the old payload stays: D keeps what it has */ });
  }
  function showDaily(token) {
    if (S.closesMode) { drawDay(true); return Promise.resolve(); }
    S.dayFinal = finalDaily(S.daily.bars, S.daily.asOf, S.allDay);
    S.forming = [];
    var hit = fresh15m();
    if (hit) adopt15m(hit);
    drawDay(true);
    refreshDaily(token);
    if (hit) return Promise.resolve();
    return load("15m").then(function (p) {
      if (!S.chart || token !== TOKEN) return; // moved on: the next visit to D reads it from memory
      var before = dayKey();
      adopt15m(p);
      if (dayKey() !== before) drawDay(false);
    }, function () { /* no 15m bars: D shows the closed bars only */ });
  }

  // ---------- readout · lines bar · note
  function renderReadout() {
    var box = el(ids().readout);
    var r = S.bars.length ? readout(S.bars, S.L, S.cursor == null ? S.bars.length - 1 : S.cursor) : null;
    var head = '<b class="a360-rd-sym">' + esc(S.opts ? S.opts.symbol : "") + " · " + esc(S.tf) + "</b>" + chipHtml() + gateHtml();
    if (box) {
      if (!r) box.innerHTML = head + measureHtml();
      else {
        var cell = function (k, v) { return '<span class="a360-rd-k">' + k + '</span><span class="a360-rd-v">' + fmtPrice(v) + "</span>"; };
        var chg = r.chgPct == null ? "" : '<span class="a360-rd-chg ' + (r.chgPct >= 0 ? "is-up" : "is-down") + '">' + (r.chgPct >= 0 ? "+" : "") + r.chgPct.toFixed(2) + "%</span>";
        box.innerHTML = head +
          (S.closesMode ? cell("C", r.c) : cell("O", r.o) + cell("H", r.h) + cell("L", r.l) + cell("C", r.c)) + chg +
          (S.closesMode ? "" : '<span class="a360-rd-k">Vol</span><span class="a360-rd-v">' + fmtVol(r.vol) + "</span>") +
          (r.partial ? '<span class="a360-rd-partial">ยังไม่ปิด</span>' : "") +
          measureHtml(markHtml(S.bars[S.cursor == null ? S.bars.length - 1 : S.cursor]));
      }
    }
    var lnBox = el(ids().lines);
    if (lnBox) each(lnBox.querySelectorAll("[data-line]"), function (b) {
      var k = b.getAttribute("data-line"), span = b.querySelector(".a360-lv");
      if (!span || LINE_KEYS.indexOf(k) < 0) return;
      span.textContent = !S.L ? "" : allNull(S.L[k]) ? "แท่งไม่พอ" : r && finite(r[k]) ? fmtPrice(r[k]) : "—";
    });
  }
  function renderNote() {
    var box = el(ids().note);
    if (!box) return;
    function dailyModels() { return S.model ? "Model " + S.model : "Model 8 / 9"; }
    var last = S.bars.length ? S.bars[S.bars.length - 1] : null, partial = !!(last && last.partial), txt = "";
    if (!last) txt = "";
    else if (S.tf === "D" && S.closesMode) txt = "ราคาปิดรายวัน (ไม่มีแท่งเทียนและวอลุ่มของสินทรัพย์นี้) · ล่าสุด " + thaiDate(last.time);
    else if (S.tf === "D") {
      var lf = S.dayFinal.length ? S.dayFinal[S.dayFinal.length - 1].date : null;
      txt = (lf ? "แท่งปิดล่าสุดที่ระบบใช้ตัดสิน " + thaiDate(lf) : "ยังไม่มีแท่งที่ปิดแล้ว") + (partial ? " · แท่งสุดท้ายยังไม่ปิด" : "");
    } else if (INTRADAY[S.tf]) txt = "เวลาไทย · เส้นคิดจากแท่ง " + TF_LABEL[S.tf] + " (สัญญาณ " + dailyModels() + " ใช้แท่งรายวัน)" + (partial ? " · แท่งล่าสุดยังไม่ปิด" : "");
    else txt = "เส้นคิดจากแท่งราย" + TF_LABEL[S.tf] + " (สัญญาณ " + dailyModels() + " ใช้แท่งรายวัน)" + (partial ? " · แท่งล่าสุดยังไม่ปิด" : "");
    var eff = signalModel();
    if (txt && S.tf === "D" && eff) txt += " · ลูกศร = สัญญาณวันแรก" + ARROW_SRC[eff] + " (ช่วงต้นกราฟอาจต่างเล็กน้อย)";
    box.textContent = txt;
  }
  function refreshControls() {
    var avail = availability(S.hasOhlc), tfBox = el(ids().tf), lnBox = el(ids().lines);
    if (tfBox) each(tfBox.querySelectorAll("[data-tf]"), function (b) {
      var k = b.getAttribute("data-tf"), on = k === S.tf;
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.classList.toggle("is-active", on);
      b.disabled = !avail[k];
      b.title = avail[k] ? "" : "สินทรัพย์นี้มีแต่ราคาปิดรายวัน — ดูได้เฉพาะรายวัน";
    });
    if (lnBox) each(lnBox.querySelectorAll("[data-line]"), function (b) {
      var k = b.getAttribute("data-line"), off = S.hidden.indexOf(k) >= 0;
      b.setAttribute("aria-pressed", off ? "false" : "true");
      b.classList.toggle("is-off", off);
      if (LINE_KEYS.indexOf(k) >= 0) b.hidden = !inModel(k);   // a line of another model: no button (2027-01-02)
    });
    // a closes-only price line has no up / down candles: the candle key would describe nothing on the chart
    var ck = lnBox && lnBox.querySelector(".a360-candle-key");
    if (ck) ck.hidden = !S.hasOhlc;
    refreshArrowBtn();
    refreshFs();
    refreshMeasureBtn();
    renderReadout();
    renderNote();
  }
  function up(node, attr, stop) {
    for (var n = node; n && n !== stop.parentNode; n = n.parentNode) if (n.getAttribute && n.getAttribute(attr) != null) return n;
    return null;
  }
  function bindControls() {
    var tfBox = el(ids().tf), lnBox = el(ids().lines), fsBtn = el(ids().fs), msBtn = el(ids().measure);
    if (tfBox && !tfBox.__acBound) {
      tfBox.__acBound = true;
      tfBox.addEventListener("click", function (e) {
        var b = up(e.target, "data-tf", tfBox);
        if (b && !b.disabled) setTimeframe(b.getAttribute("data-tf"));
      });
    }
    if (lnBox && !lnBox.__acBound) {
      lnBox.__acBound = true;
      lnBox.addEventListener("click", function (e) {
        var b = up(e.target, "data-line", lnBox);
        if (b) toggleLine(b.getAttribute("data-line"));
      });
    }
    if (fsBtn && !fsBtn.__acBound) {
      fsBtn.__acBound = true;
      fsBtn.addEventListener("click", function (e) { if (e && e.preventDefault) e.preventDefault(); toggleFullscreen(); });
    }
    if (msBtn && !msBtn.__acBound) {
      msBtn.__acBound = true;
      msBtn.addEventListener("click", function (e) { if (e && e.preventDefault) e.preventDefault(); if (S.measure && S.bars.length) S.measure.toggle(); });
    }
    if (!docBound && doc()) {
      docBound = true;
      doc().addEventListener("keydown", function (e) {
        var isEsc = e && (e.key === "Escape" || e.key === "Esc");
        if (!isEsc) return;
        if (S.measure && S.measure.isActive()) { S.measure.cancel(); return; }   // Esc clears the box first (ac-6)
        if (S.fsFallback) setFallback(false);
      });
      doc().addEventListener("fullscreenchange", function () { refreshFs(); notifyFs(); });
    }
  }
  function toggleLine(k) {
    if (PREF_KEYS.indexOf(k) < 0) return;
    var i = S.hidden.indexOf(k);
    if (i >= 0) S.hidden.splice(i, 1); else S.hidden.push(k);
    if (k === "arrows") applyMarks();
    else if (S.series[k]) S.series[k].applyOptions({ visible: lineOn(k) });
    savePrefs(storage(), { tf: S.tf, hidden: S.hidden });
    refreshControls();
  }

  // ---------- full screen: requestFullscreen on the card, else a fixed overlay (iPhone Safari · a refusing iframe)
  function isFullscreen() {
    var card = el(ids().card), d = doc();
    return !!card && ((d && d.fullscreenElement === card) || card.classList.contains("a360-fs-on"));
  }
  function notifyFs() {
    if (S.opts && typeof S.opts.onFullscreenChange === "function") {
      try { S.opts.onFullscreenChange(isFullscreen()); } catch (e) { /* the page's own business */ }
    }
  }
  function refreshFs() {
    var b = el(ids().fs), on = isFullscreen();
    if (!b) return;
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.setAttribute("aria-label", on ? "ออกจากเต็มจอ" : "เปิดกราฟเต็มจอ");
    b.title = on ? "ออกจากเต็มจอ (Esc)" : "เปิดกราฟเต็มจอ";
  }
  function setFallback(on) {
    var card = el(ids().card), d = doc();
    if (!card || S.fsFallback === !!on) return;
    S.fsFallback = !!on;
    card.classList.toggle("a360-fs-on", !!on);
    if (d && d.body) d.body.classList.toggle("a360-fs-lock", !!on);
    refreshFs();
    notifyFs();
  }
  function toggleFullscreen() {
    var card = el(ids().card), d = doc();
    if (!card) return;
    if (isFullscreen()) {
      if (S.fsFallback) setFallback(false);
      else if (d && d.fullscreenElement && d.exitFullscreen) {
        try { var x = d.exitFullscreen(); if (x && x.catch) x.catch(function () {}); } catch (e) { /* already out */ }
      }
      return;
    }
    if (typeof card.requestFullscreen === "function" && !(d && d.fullscreenEnabled === false)) {
      var p;
      try { p = card.requestFullscreen(); } catch (e) { setFallback(true); return; }
      if (p && typeof p.then === "function") p.then(null, function () { setFallback(true); });
    } else setFallback(true);
  }

  // ---------- public
  function setTimeframe(tf) {
    if (!S.opts || TIMEFRAMES.indexOf(tf) < 0 || !availability(S.hasOhlc)[tf]) return Promise.resolve();
    S.tf = tf;
    savePrefs(storage(), { tf: tf, hidden: S.hidden });
    var token = ++TOKEN;
    refreshControls();
    if (!S.chart) return Promise.resolve();
    if (tf === "D") return showDaily(token);
    showMessage("กำลังโหลดราย " + TF_LABEL[tf] + " …", false);
    return load(tf).then(function (payload) {
      if (token !== TOKEN || !S.chart) return;
      var bars = toChartBars(tf, payload);
      if (!bars.length) { showEmpty(tf); return; }
      draw(bars, true);
    }, function () {
      if (token !== TOKEN || !S.chart) return;
      showEmpty(tf);
    });
  }

  // the /chart picker (2027-01-02): "7C" · "8" · "9" — this model's lines, chip and arrows, no request · the same model or
  // anything else → nothing · before a mount → nothing (the mount's opts.model decides)
  function setModel(m) {
    m = modelOf(m);
    if (!m || !S.opts || m === S.model) return;
    S.model = m;
    applyModel();
  }
  function applyModel() {
    LINE_KEYS.forEach(function (k) { if (S.series[k]) S.series[k].applyOptions({ visible: lineOn(k) }); });
    computeBadge();
    scheduleMarks();   // a frame still pending works out the model on screen when it runs
    refreshQqq(S.chart);
    refreshControls();
  }

  function mount(host, opts) {
    if (!host || !opts) return;
    var key = dataKeyOf(opts);
    if (S.chart && S.symbol === opts.symbol && S.dataKey === key && S.node) {
      if (S.node.parentNode !== host) { host.textContent = ""; host.appendChild(S.node); } // fresh markup: its placeholder goes
      S.opts = opts;
      bindControls();
      if (modelOf(opts.model) !== S.model) { S.model = modelOf(opts.model); applyModel(); }
      else refreshControls();
      return;
    }
    // another symbol (the 2027-01-01 menu) or another data source rebuilds inside the same card: the fallback full-screen
    // overlay stays on (native full screen is the card's own and survives by itself)
    var keepFs = S.fsFallback;
    teardown();
    S.fsFallback = keepFs;
    var d = doc(), lw = root && root.LightweightCharts;
    S.symbol = opts.symbol;
    S.opts = opts;
    S.model = modelOf(opts.model);
    S.dataKey = key;
    S.hasOhlc = !!(opts.dailyBars && opts.dailyBars.length);
    S.closesMode = !S.hasOhlc && key !== "none";
    S.daily = S.hasOhlc ? { bars: opts.dailyBars, asOf: dailyAsOf(opts.dailyFetchedAt, Date.now()) } : null;
    S.allDay = /-USD$/.test(String(opts.providerSymbol || "")); // first guess (Yahoo crypto pairs) — the 15m answer's allDay wins
    var prefs = loadPrefs(storage());
    S.hidden = prefs.hidden;
    S.tf = availability(S.hasOhlc)[prefs.tf] ? prefs.tf : "D";
    S.node = d.createElement("div");
    S.node.className = "a360-tv";
    var box = d.createElement("div");
    box.className = "a360-tv-chart";
    S.node.appendChild(box);
    S.msg = d.createElement("div");
    S.msg.className = "a360-tv-msg";
    S.msg.setAttribute("role", "status");
    S.msg.hidden = true;
    S.node.appendChild(S.msg);
    host.textContent = ""; // the page's "กำลังโหลดกราฟ…" placeholder
    host.appendChild(S.node);
    bindControls();
    if (!lw || typeof lw.createChart !== "function") {
      showMessage("โหลดตัววาดกราฟไม่สำเร็จ — ลองโหลดหน้าใหม่", false);
      refreshControls();
      return;
    }
    if (key === "none") {
      showMessage("ยังไม่มีราคาของ " + (opts.symbol || ""), false);
      refreshControls();
      return;
    }
    var ink = inkOf(host);
    S.chart = lw.createChart(box, {
      autoSize: true,
      layout: { background: { type: "solid", color: "transparent" }, textColor: ink, fontSize: 11, attributionLogo: true,
        panes: { separatorColor: "rgba(148, 163, 184, 0.18)", separatorHoverColor: "rgba(148, 163, 184, 0.30)" } },
      grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
      crosshair: { mode: lw.CrosshairMode ? lw.CrosshairMode.Normal : 0 },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: false, secondsVisible: false, rightOffset: 5 }
    });
    if (S.closesMode) {
      S.series.price = S.chart.addSeries(lw.LineSeries, { color: ink, lineWidth: 2, priceLineVisible: false, lastValueVisible: true }, 0);
    } else {
      S.series.candle = S.chart.addSeries(lw.CandlestickSeries, { upColor: COLORS.up, downColor: COLORS.down, wickUpColor: COLORS.up, wickDownColor: COLORS.down, borderVisible: false }, 0);
      S.series.volume = S.chart.addSeries(lw.HistogramSeries, { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false }, 1);
      try { var panes = S.chart.panes(); if (panes[0] && panes[1]) { panes[0].setStretchFactor(4); panes[1].setStretchFactor(1); } } catch (e) { /* default split */ }
    }
    try {
      S.markerApi = typeof lw.createSeriesMarkers === "function" ? lw.createSeriesMarkers(S.closesMode ? S.series.price : S.series.candle, []) : null;
    } catch (e) { S.markerApi = null; }
    var dashed = lw.LineStyle ? lw.LineStyle.Dashed : 2, solid = lw.LineStyle ? lw.LineStyle.Solid : 0, longDash = lw.LineStyle ? lw.LineStyle.LargeDashed : 3;
    LINE_KEYS.forEach(function (k) {
      if (k === "sma150" && !S.model) return;   // the /asset chart: no SMA150 series at all (ac-5)
      S.series[k] = S.chart.addSeries(lw.LineSeries, {
        color: COLORS[k], lineWidth: k.indexOf("ema") === 0 ? 2 : 1, lineStyle: k === "sma200" ? dashed : k === "sma150" ? longDash : solid,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: "",
        visible: lineOn(k)
      }, 0);
    });
    S.chart.subscribeCrosshairMove(function (param) {
      if (!S.bars.length) return;
      var n = S.bars.length;
      S.cursor = param && param.point && finite(param.logical) ? Math.min(n - 1, Math.max(0, Math.round(param.logical))) : null;
      renderReadout();
    });
    // the measure tool (ac-6): the page gives its button (ids.measure) and loads chart-measure.js — else no tool at all
    var CM = ids().measure ? measureApi() : null;
    if (CM) {
      try {
        S.measure = CM.attach(S.chart, S.closesMode ? S.series.price : S.series.candle, {
          bars: function () { return S.bars; }, tf: function () { return S.tf; }, onChange: onMeasure, font: fontOf(host), pane: 0 });
      } catch (e) { S.measure = null; }
    }
    startBadge();
    setTimeframe(S.tf);
    // D asks a stale daily payload again by itself (showDaily) · another saved timeframe must too, or the chip keeps an
    // old day until the user goes back to D (final review, minor 1 re-graded)
    if (S.tf !== "D") refreshDaily(TOKEN);
  }

  function dispose() {
    if (S.fsFallback) setFallback(false);
    teardown();
  }
  function teardown() {
    if (S.measure) { try { S.measure.dispose(); } catch (e) { /* already gone */ } }
    if (S.chart) { try { S.chart.remove(); } catch (e) { /* already gone */ } }
    if (S.node && S.node.parentNode) S.node.parentNode.removeChild(S.node);
    S = fresh();
  }

  var AssetChart = {
    mount: mount,
    setModel: setModel,
    setTimeframe: setTimeframe,
    isFullscreen: isFullscreen,
    dispose: dispose,
    data: {
      TIMEFRAMES: TIMEFRAMES,
      API_INTERVAL: API_INTERVAL,
      LINE_KEYS: LINE_KEYS,
      PREF_KEYS: PREF_KEYS,
      MODEL_LINES: MODEL_LINES,
      marksFor: marksFor,
      finalDaily: finalDaily,
      dailyAsOf: dailyAsOf,
      dailyStale: dailyStale,
      formingDays: formingDays,
      formingDay: formingDay,
      toChartBars: toChartBars,
      lines: lines,
      availability: availability,
      readout: readout,
      loadPrefs: loadPrefs,
      savePrefs: savePrefs
    }
  };

  if (root) root.AssetChart = AssetChart;
  if (typeof module !== "undefined" && module.exports) module.exports = AssetChart;
})();
