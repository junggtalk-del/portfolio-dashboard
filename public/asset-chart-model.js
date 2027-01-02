(function (root) {
  "use strict";
  // ============================================================
  // AssetChartModel — the asset chart's one-label answer to "which zone of my system is this in now" (2027-01-01, the
  // user: "หน้ากราฟ อยากให้ขึ้นข้อมูลตาม model8 ของฉันด้วย ให้เห็นว่าตอนนี้อยู่ในเกณฑ์ไหน ไม่ต้องละเอียด เห็นเป็นสัญลักษณ์ก็ได้นะ
  // จะได้ไม่รก ซึ่ง BTC ETH จะเป็น model7c")
  // spec: docs/superpowers/specs/2027-01-01-asset-chart-model-badge-design.md
  //
  //   BTC / ETH → Model 9 (since 2027-01-01, was 7C): SystemTradingCrypto.scan's row (the crypto card of
  //     /system-daily-trading — same code · BUY / HOLD / SELL, no REDUCE)
  //   any other symbol → Model 8: what /model8 shows for it (lib/public-8-signals.js rowOf): Model8Rules.zonesOf walked by
  //     /model7c's walk + Model8Rules.halfEpisode with QQQ — the half event (open → HALF on its cross · broken → HALFSELL on
  //     its first EMA-down close · broken at or below SMA 225 → SELL) when it is on day 1–3 and not older than the walk's
  //     newest event (a tie → the half event), else the zone
  //   Closed daily bars only, judged at the payload's fetchedAt (SystemTrading.cleanSeries — a stock's bar from 22:00 UTC,
  //   a coin's from 00:00 UTC next day). The label knows nothing of what the user holds: their orders are on System Daily
  //   Trading. No rule of Model 8 / 9 lives here — this only reads the rule modules' answers.
  // Pure: no DOM, no network, no storage. Browser: window.AssetChartModel · Node: module.exports. ES5 only.
  // Needs: technical-indicators.js · model8-rules.js · system-trading-engine.js · system-trading-crypto.js
  // ============================================================

  var VERSION = "acm-3";   // 2027-01-01 acm-3: BTC / ETH on Model 9 (was 7C) · acm-2: markersOf — the arrows of /chart (and the asset chart)
  var DAY_MS = 86400000;
  var HALF_DAYS = 3;
  var COIN_OF = { "BTC-USD": "BTC-USD", BTCUSD: "BTC-USD", BTC: "BTC-USD", "ETH-USD": "ETH-USD", ETHUSD: "ETH-USD", ETH: "ETH-USD" };
  var LOOK = {
    BUY: { icon: "▲", label: "ซื้อ", tone: "buy" },
    HOLD: { icon: "●", label: "ถือ", tone: "hold" },
    REDUCE: { icon: "◐", label: "ลด 50%", tone: "reduce" },
    SELL: { icon: "▼", label: "ขาย", tone: "sell" },
    HALF: { icon: "◑", label: "ครึ่งไม้", tone: "half" },
    HALFSELL: { icon: "▼", label: "ขาย · ครึ่งไม้", tone: "sell" },
    none: { icon: "○", label: "สัญญาณไม่ครบ", tone: "none" }
  };
  var MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

  function isObj(v) { return !!v && typeof v === "object"; }
  function need(name, file) {
    var m = root && root[name];
    if (!m && typeof require === "function") { try { m = require(file); } catch (e) { m = null; } }
    if (!m) throw new Error(name + " missing — load " + file.replace("./", "") + " before asset-chart-model.js");
    return m;
  }
  function engine() { return need("SystemTrading", "./system-trading-engine.js"); }
  function rules8() { return need("Model8Rules", "./model8-rules.js"); }
  function crypto() { return need("SystemTradingCrypto", "./system-trading-crypto.js"); }
  function time(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function key(v) { return typeof v === "string" ? v.replace(/^\s+|\s+$/g, "").toUpperCase() : ""; }
  function coinOf(symbol, provider) { return COIN_OF[key(provider)] || COIN_OF[key(symbol)] || null; }
  function thaiDate(d) {
    if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(d)) return "—";
    return Number(d.slice(8, 10)) + " " + MONTHS[Number(d.slice(5, 7)) - 1] + " " + d.slice(0, 4);
  }
  function mark(v) { return v === true ? "✓" : v === false ? "✗" : "–"; }

  // a Yahoo 24-hour pair (…-USD) other than BTC / ETH: no model on this site — Model 8 is for stocks (judged at the stock
  // close, so an arrow could land on a day still open) and Model 9 covers BTC / ETH only (final review 2027-01-01)
  function otherPair(symbol, provider) { return !coinOf(symbol, provider) && (/-USD$/.test(key(provider)) || /-USD$/.test(key(symbol))); }
  function modelFor(symbol, provider) { return coinOf(symbol, provider) ? "9" : otherPair(symbol, provider) ? null : "8"; }

  // /model7c's walk (lib/public-7c-signals.js) — copied for the browser; scripts/asset-chart-model-test.js pins it equal
  function walk(days) {
    var held = "none", events = [];
    (Array.isArray(days) ? days : []).forEach(function (d) {
      if (!isObj(d) || typeof d.date !== "string") return;
      var kind = null;
      if (d.zone === "BUY" && held === "none") { kind = "BUY"; held = "full"; }
      else if (d.zone === "BUY" && held === "half") { kind = "TOPUP"; held = "full"; }
      else if (d.zone === "REDUCE" && held === "full") { kind = "REDUCE"; held = "half"; }
      else if (d.zone === "SELL" && held !== "none") { kind = "SELL"; held = "none"; }
      if (kind) events.push({ date: d.date, kind: kind });
    });
    return { held: held, events: events };
  }

  // the input's daily closes, final at asOf → [[date, close]] oldest first
  function seriesOf(input, allDay) {
    var at = time(input.asOf) != null ? input.asOf : Date.now(), E = engine(), opts = allDay ? { allDay: true } : undefined;
    if (Array.isArray(input.bars) && input.bars.length) return E.cleanSeries(input.bars, at, opts);
    var c = input.closesOnly;
    if (!isObj(c) || !Array.isArray(c.dates) || !Array.isArray(c.closes)) return [];
    return E.cleanSeries(c.dates.map(function (d, i) { return [d, c.closes[i]]; }), at, opts);
  }

  function titleOf(b, coinLabel) {
    var line = "SMA" + b.smaN, lines = [];
    lines.push((b.model === "9" ? "Model 9" : "Model 8") + " · " + (b.kind ? LOOK[b.kind].label : LOOK.none.label));
    if (!b.kind) {
      lines.push("ต้องมีราคาปิดรายวันอย่างน้อย " + b.smaN + " วันก่อนจะบอกโซนได้");
    } else {
      lines.push(mark(b.conds.ema) + " EMA12 > EMA26");
      lines.push(mark(b.conds.sma) + " ราคาปิดเหนือ " + line);
      lines.push(mark(b.conds.roc) + " ROC63 > 0");
      if (b.kind === "HALF") lines.push("ครึ่งไม้: EMA12 ตัดขึ้น " + thaiDate(b.since) + " · วันที่ " + b.day + " จาก " + HALF_DAYS + " (QQQ ไม่ต่ำกว่า SMA150)");
      else if (b.kind === "HALFSELL") lines.push("ครึ่งไม้: EMA12 ตัดลง " + thaiDate(b.since) + " · วันที่ " + b.day + " จาก " + HALF_DAYS);
      else if (b.since) lines.push("อยู่โซนนี้ตั้งแต่ " + thaiDate(b.since) + (b.day ? " (วันที่ " + b.day + ")" : ""));
    }
    if (b.model === "8" && b.qqq === "unknown") lines.push("QQQ: ยังไม่รู้ราคา — ยังบอกครึ่งไม้ไม่ได้");
    lines.push("ตัดสินจากราคาปิด " + thaiDate(b.date) + (coinLabel ? " (UTC)" : ""));
    lines.push("ป้ายนี้ไม่รู้ว่าคุณถืออยู่หรือไม่ — คำสั่งของคุณดูที่ System Daily Trading");
    return lines.join("\n");
  }

  function finish(b, coinLabel) {
    var look = LOOK[b.kind || "none"];
    b.icon = look.icon; b.label = look.label; b.tone = look.tone;
    b.title = titleOf(b, coinLabel);
    return b;
  }

  function badge9(input, coin) {
    var series = {}, ats = {};
    series[coin] = input.bars;
    if (!(Array.isArray(input.bars) && input.bars.length)) {
      var s = seriesOf(input, true);
      series[coin] = s;
    }
    if (time(input.asOf) != null) ats[coin] = input.asOf;
    var res = crypto().scan({ series: series, ats: ats, now: time(input.asOf) != null ? input.asOf : Date.now() });
    var row = null;
    (res.rows || []).forEach(function (r) { if (r.ticker === coin) row = r; });
    if (!row || !row.date) return null;
    return finish({ model: "9", kind: row.zone || null, zone: row.zone || null, date: row.date, since: row.since || null, day: row.day != null ? row.day : null,
      conds: { ema: row.conds.ema, sma: row.conds.sma, roc: row.conds.roc }, smaN: 200, qqq: "na" }, row.label || coin);
  }

  function halfEventOf(ep) {
    if (!isObj(ep)) return null;
    if (ep.state === "open" && typeof ep.cross === "string") return { date: ep.cross, kind: "HALF" };
    if (ep.state === "broken" && typeof ep.since === "string") return { date: ep.since, kind: "HALFSELL" };
    return null;
  }

  function badge8(input) {
    var s = seriesOf(input, false);
    if (!s.length) return null;
    var R8 = rules8(), n = s.length, closes = s.map(function (p) { return p[1]; });
    var zones = R8.zonesOf(closes), days = [];
    for (var i = 0; i < n; i++) if (zones[i]) days.push({ date: s[i][0], zone: zones[i] });
    var ind = R8.indicatorsOf(s) || {};
    var conds = {
      ema: ind.ema12 != null && ind.ema26 != null ? ind.ema12 > ind.ema26 : null,
      sma: ind.sma != null ? ind.close > ind.sma : null,
      roc: ind.roc63 != null ? ind.roc63 > 0 : null
    };
    var qIn = isObj(input.qqq) && Array.isArray(input.qqq.bars) && input.qqq.bars.length ? input.qqq : null;
    var qSeries = qIn ? engine().cleanSeries(qIn.bars, time(qIn.asOf) != null ? qIn.asOf : Date.now()) : [];
    var b = { model: "8", kind: null, zone: null, date: s[n - 1][0], since: null, day: null, conds: conds, smaN: R8.SMA_N, qqq: qSeries.length ? "ok" : "unknown" };
    if (!days.length) return finish(b);
    var zone = days[days.length - 1].zone;
    b.zone = zone; b.kind = zone;
    var k = days.length - 1;
    while (k > 0 && days[k - 1].zone === zone) k--;
    b.since = days[k].date;
    b.day = days.length - k;
    var ep = R8.halfEpisode(s, qSeries);
    if (isObj(ep) && ep.state === "qqq-unknown") b.qqq = "unknown";
    var hev = halfEventOf(ep);
    if (hev && hev.kind === "HALFSELL" && zone === "SELL") hev = { date: days[k].date > hev.date ? days[k].date : hev.date, kind: "SELL" };
    var w = walk(days), we = w.events.length ? w.events[w.events.length - 1] : null;
    if (hev && hev.kind !== "SELL" && !(we && we.date > hev.date)) {
      var bars = null;
      for (var j = n - 1; j >= 0; j--) if (s[j][0] === hev.date) { bars = n - j; break; }
      if (bars != null && bars >= 1 && bars <= HALF_DAYS) { b.kind = hev.kind; b.since = hev.date; b.day = bars; }
    }
    return finish(b);
  }

  // { symbol, provider, bars ([{ date, close, … }] daily), asOf (ms — the payload's fetchedAt), closesOnly ({ dates,
  // closes } when there are no bars), qqq ({ bars, asOf } or null) } → null (no daily close at all) or the label
  function badgeOf(input) {
    if (!isObj(input) || otherPair(input.symbol, input.provider)) return null;
    var coin = coinOf(input.symbol, input.provider);
    try { return coin ? badge9(input, coin) : badge8(input); }
    catch (e) { return null; }
  }

  // ---------- the arrows (2027-01-01 · /chart, spec 2027-01-01-price-chart-page-design.md): an arrow on close d = the
  // signal the site shows as its day 1 on d — a stock: /model8 (lib/public-8-signals.js rowOf on the closes up to d and
  // QQQ's up to d) · BTC / ETH: the crypto card, Model 9 (SystemTradingCrypto.scan on the closes up to d, zone BUY / SELL
  // starting on d — the card's alert days; Model 9 has no REDUCE). scripts/asset-chart-model-test.js pins both equal to that replay.
  var ARROW = {
    BUY: { icon: "▲", label: "ซื้อ", tone: "buy", pos: "below", shape: "arrowUp" },
    HALF: { icon: "◑", label: "ครึ่งไม้", tone: "half", pos: "below", shape: "circle" },
    TOPUP: { icon: "▲", label: "เติมกลับ", tone: "buy", pos: "below", shape: "arrowUp" },
    REDUCE: { icon: "◐", label: "ลด 50%", tone: "reduce", pos: "above", shape: "circle" },
    SELL: { icon: "▼", label: "ขาย", tone: "sell", pos: "above", shape: "arrowDown" },
    HALFSELL: { icon: "▼", label: "ขาย · ครึ่งไม้", tone: "sell", pos: "above", shape: "arrowDown" }
  };
  // Model 8: the zones and the walk only look back (EMA / SMA / ROC and a left-to-right walk), so they are worked out
  // once; the half lot (Model8Rules.halfEpisode) answers for the closes it is given, so it runs on each prefix — with
  // QQQ's closes up to the same day, as /model8 would have had them that day
  function markers8(input) {
    var s = seriesOf(input, false), out = [];
    if (!s.length) return out;
    var R8 = rules8(), n = s.length, closes = s.map(function (p) { return p[1]; }), zones = R8.zonesOf(closes);
    var qIn = isObj(input.qqq) && Array.isArray(input.qqq.bars) && input.qqq.bars.length ? input.qqq : null;
    var qSeries = qIn ? engine().cleanSeries(qIn.bars, time(qIn.asOf) != null ? qIn.asOf : Date.now()) : [];
    var days = [];
    for (var i = 0; i < n; i++) if (zones[i]) days.push({ date: s[i][0], zone: zones[i], i: i });
    var events = walk(days).events, e = 0, lastWalk = null, q = 0, runStart = 0;
    for (var k = 0; k < days.length; k++) {
      var d = days[k].date;
      while (e < events.length && events[e].date <= d) lastWalk = events[e++];
      while (q < qSeries.length && qSeries[q][0] <= d) q++;
      if (k === 0 || days[k - 1].zone !== days[k].zone) runStart = k;
      var hev = halfEventOf(R8.halfEpisode(s.slice(0, days[k].i + 1), qSeries.slice(0, q)));
      if (hev && hev.kind === "HALFSELL" && days[k].zone === "SELL") hev = { date: days[runStart].date > hev.date ? days[runStart].date : hev.date, kind: "SELL" };
      var ev = !lastWalk ? hev : !hev ? lastWalk : lastWalk.date > hev.date ? lastWalk : hev;   // a tie → the half event
      if (ev && ev.date === d) out.push({ date: d, kind: ev.kind, model: "8" });
    }
    return out;
  }
  function markers9(input, coin) {
    var s = seriesOf(input, true), out = [], at = time(input.asOf) != null ? input.asOf : Date.now(), C = crypto();
    for (var i = 0; i < s.length; i++) {
      var series = {}, ats = {};
      series[coin] = s.slice(0, i + 1); ats[coin] = at;
      var row = null;
      (C.scan({ series: series, ats: ats, now: at }).rows || []).forEach(function (r) { if (r.ticker === coin) row = r; });
      if (row && row.since === s[i][0] && (row.zone === "BUY" || row.zone === "SELL")) out.push({ date: s[i][0], kind: row.zone, model: "9" });
    }
    return out;
  }
  // badgeOf's input → [{ date, kind, model }] oldest first, at most one a day · [] for anything it cannot read
  function markersOf(input) {
    if (!isObj(input) || otherPair(input.symbol, input.provider)) return [];
    try {
      var coin = coinOf(input.symbol, input.provider);
      return coin ? markers9(input, coin) : markers8(input);
    } catch (e) { return []; }
  }

  var api = { VERSION: VERSION, LOOK: LOOK, ARROW: ARROW, modelFor: modelFor, badgeOf: badgeOf, markersOf: markersOf, walk: walk };
  if (root) root.AssetChartModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
