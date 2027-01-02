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
  // 2027-01-02 acm-4 — the /chart model picker (spec 2027-01-02-chart-model-picker-design.md · the user: "เลือกสินทรัพย์มา
  //   แล้วก็จะมี model ที่สินทรัพย์นั้นใช้อยู่ … ให้สามารถลองเปลี่ยน model เองได้ ซึ่งกราฟกับสัญญาณก็จะเป็นของ model นั้นไป"):
  //   input.model "7C" | "8" | "9" answers that model for ANY asset (no model = the automatic answer above, unchanged) —
  //   7C: /model7c's zones (zones7C, a copy of lib/public-7c-signals.js zonesOf pinned equal by the test) + its walk ·
  //   9: SystemTradingCrypto.zonesOf (the card's own rule) · 8: as above. A 24-hour asset (a Yahoo …-USD pair) is read on
  //   its 00:00 UTC close under every model; under Model 8 its half lot does not count when EMA 12 crossed on a Saturday /
  //   Sunday (QQQ has no close that day). trial = the model picked is not the one the system uses for the asset.
  // Pure: no DOM, no network, no storage. Browser: window.AssetChartModel · Node: module.exports. ES5 only.
  // Needs: technical-indicators.js · model8-rules.js · system-trading-engine.js · system-trading-crypto.js
  // ============================================================

  var VERSION = "acm-5";   // 2027-01-02 acm-5: qqqGate — QQQ vs its SMA 150 for the /chart pill · acm-4: input.model 7C / 8 / 9 (the /chart picker) · acm-3: BTC / ETH on Model 9 (was 7C) · acm-2: markersOf — the arrows of /chart (and the asset chart)
  var MODELS = ["7C", "8", "9"];
  var DAY_MS = 86400000;
  var HALF_DAYS = 3;
  var ROC_BARS = 63;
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
  function ti() { return need("AITechnicalIndicators", "./technical-indicators.js"); }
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
  // a 24-hour market (BTC / ETH or another …-USD pair): its day closes 00:00 UTC next day, under every model (2027-01-02)
  function allDayOf(symbol, provider) { return !!coinOf(symbol, provider) || otherPair(symbol, provider); }
  function pickModel(v) { return MODELS.indexOf(v) >= 0 ? v : null; }
  // the symbol as the hover may name it — ticker characters only (a URL never puts markup in the text)
  function nameOf(symbol) {
    var s = typeof symbol === "string" ? symbol.toUpperCase().replace(/[^A-Z0-9.^=\-]/g, "").slice(0, 20) : "";
    return s || "สินทรัพย์นี้";
  }
  function tryLine(sys, symbol) {
    return sys ? "ระบบใช้ Model " + sys + " กับ " + nameOf(symbol) + " — นี่คือการลองดู ไม่ใช่สัญญาณที่ระบบใช้"
      : "ระบบยังไม่ใช้ model กับ " + nameOf(symbol) + " — นี่คือการลองดู";
  }
  function weekendDay(d) { var w = new Date(Date.parse(String(d).slice(0, 10) + "T00:00:00Z")).getUTCDay(); return w === 0 || w === 6; }
  // a weekday the US market was closed (a holiday): QQQ's cleaned closes ([[date, close]] oldest first) have no close on d
  // but do have one after it — QQQ simply ending before d is "not known yet", not closed
  function qqqClosedOn(q, d) {
    var day = String(d).slice(0, 10), after = false;
    for (var i = (Array.isArray(q) ? q.length : 0) - 1; i >= 0; i--) {
      var qd = String(q[i][0]).slice(0, 10);
      if (qd === day) return false;
      if (qd < day) break;
      after = true;
    }
    return after;
  }

  // /model7c's zones (lib/public-7c-signals.js zonesOf) — copied for the browser; scripts/asset-chart-model-test.js pins it
  // equal (the same finite tests, the same odd-input answers):
  //   SELL close <= SMA 200 · REDUCE EMA 12 <= EMA 26 · BUY + close above its close 63 bars back · HOLD otherwise
  function zones7C(closes) {
    if (!Array.isArray(closes)) return [];
    var T = ti(), e12 = T.calculateEMA(closes, 12), e26 = T.calculateEMA(closes, 26), s200 = T.calculateSMA(closes, 200);
    function finite(v) { return typeof v === "number" && isFinite(v) ? v : null; }
    return closes.map(function (c, i) {
      var a = finite(e12[i]), b = finite(e26[i]), m = finite(s200[i]);
      if (a == null || b == null || m == null) return null;
      if (c <= m) return "SELL";
      if (a <= b) return "REDUCE";
      return i >= ROC_BARS && c / closes[i - ROC_BARS] > 1 ? "BUY" : "HOLD";
    });
  }
  // cleaned closes + their zones → [{ date, zone, i }] for the bars that have one
  function daysOf(s, zones) {
    var days = [];
    for (var i = 0; i < s.length; i++) if (zones[i]) days.push({ date: s[i][0], zone: zones[i], i: i });
    return days;
  }
  // the engine's latest EMA / SMA 200 / ROC 63 → the three ✓ / ✗ of 7C and Model 9
  function conds200(s) {
    var ind = engine().indicatorsOf(s) || {};
    return {
      ema: ind.ema12 != null && ind.ema26 != null ? ind.ema12 > ind.ema26 : null,
      sma: ind.sma200 != null ? ind.close > ind.sma200 : null,
      roc: ind.roc63 != null ? ind.roc63 > 0 : null
    };
  }
  // the newest zone's unbroken run → b.zone / kind / since / day (day = bars · calendar days when `byDate`)
  function runInto(b, days, byDate) {
    if (!days.length) return b;
    var zone = days[days.length - 1].zone, k = days.length - 1;
    while (k > 0 && days[k - 1].zone === zone) k--;
    b.zone = zone; b.kind = zone; b.since = days[k].date;
    b.day = byDate ? Math.round((Date.parse(b.date + "T00:00:00Z") - Date.parse(b.since + "T00:00:00Z")) / DAY_MS) + 1 : days.length - k;
    return b;
  }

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

  function titleOf(b, utc, tryText) {
    var line = "SMA" + b.smaN, lines = [];
    lines.push("Model " + b.model + " · " + (b.kind ? LOOK[b.kind].label : LOOK.none.label));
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
    if (b.model === "8" && b.weekendCut) {
      lines.push(b.holidayCross ? "EMA12 ตัดขึ้น " + thaiDate(b.holidayCross) + " วันที่ตลาดหุ้นสหรัฐปิด — QQQ ไม่มีราคาปิดวันนั้น ไม่นับครึ่งไม้"
        : "EMA12 ตัดขึ้นวันเสาร์-อาทิตย์ — QQQ ไม่มีราคาปิดวันนั้น ไม่นับครึ่งไม้");
    }
    if (b.model === "8" && b.qqq === "unknown") lines.push("QQQ: ยังไม่รู้ราคา — ยังบอกครึ่งไม้ไม่ได้");
    lines.push("ตัดสินจากราคาปิด " + thaiDate(b.date) + (utc ? " (UTC)" : ""));
    if (tryText) lines.push(tryText);
    lines.push("ป้ายนี้ไม่รู้ว่าคุณถืออยู่หรือไม่ — คำสั่งของคุณดูที่ System Daily Trading");
    return lines.join("\n");
  }

  function finish(b, utc, tryText) {
    var look = LOOK[b.kind || "none"];
    b.icon = look.icon; b.label = look.label; b.tone = look.tone;
    b.title = titleOf(b, utc, tryText);
    return b;
  }

  // 7C on any asset (2027-01-02): /model7c's zone run · the engine's SMA 200 conditions
  function badge7C(input, allDay) {
    var s = seriesOf(input, allDay);
    if (!s.length) return null;
    var closes = s.map(function (p) { return p[1]; });
    var b = { model: "7C", kind: null, zone: null, date: s[s.length - 1][0], since: null, day: null, conds: conds200(s), smaN: 200, qqq: "na" };
    return runInto(b, daysOf(s, zones7C(closes)), false);
  }
  // Model 9 on an asset other than BTC / ETH (2027-01-02): the card's rule (SystemTradingCrypto.zonesOf) · day counted by
  // date on a 24-hour asset (as the card), by bars on a stock
  function badge9any(input, allDay) {
    var s = seriesOf(input, allDay);
    if (!s.length) return null;
    var closes = s.map(function (p) { return p[1]; });
    var b = { model: "9", kind: null, zone: null, date: s[s.length - 1][0], since: null, day: null, conds: conds200(s), smaN: 200, qqq: "na" };
    return runInto(b, daysOf(s, crypto().zonesOf(closes)), allDay);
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
    return { model: "9", kind: row.zone || null, zone: row.zone || null, date: row.date, since: row.since || null, day: row.day != null ? row.day : null,
      conds: { ema: row.conds.ema, sma: row.conds.sma, roc: row.conds.roc }, smaN: 200, qqq: "na" };
  }

  function halfEventOf(ep) {
    if (!isObj(ep)) return null;
    if (ep.state === "open" && typeof ep.cross === "string") return { date: ep.cross, kind: "HALF" };
    if (ep.state === "broken" && typeof ep.since === "string") return { date: ep.since, kind: "HALFSELL" };
    return null;
  }
  // Model8Rules.halfEpisode, and on a 24-hour asset an episode whose EMA 12 cross fell on a day the US market was closed is
  // dropped — a Saturday / Sunday (UTC), or a weekday QQQ has no close on though it has closes after it (a US holiday ·
  // final review 2027-01-02) — QQQ has no close that day (spec §5 · chip and arrows alike) → { state: "us-closed" } (no
  // half event) · `cut` = it would have counted otherwise (open / broken / QQQ unknown — a graduated one shows nothing
  // anyway) · `holiday` = a weekday (the hover names the date)
  function half8(s, q, allDay) {
    var ep = rules8().halfEpisode(s, q);
    if (allDay && isObj(ep) && typeof ep.cross === "string") {
      var wk = weekendDay(ep.cross);
      if (wk || qqqClosedOn(q, ep.cross)) return { state: "us-closed", cross: ep.cross, cut: ep.state !== "graduated", holiday: !wk };
    }
    return ep;
  }

  function badge8(input, allDay) {
    var s = seriesOf(input, !!allDay);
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
    if (!days.length) return b;
    var zone = days[days.length - 1].zone;
    b.zone = zone; b.kind = zone;
    var k = days.length - 1;
    while (k > 0 && days[k - 1].zone === zone) k--;
    b.since = days[k].date;
    b.day = days.length - k;
    var ep = half8(s, qSeries, allDay);
    if (isObj(ep) && ep.state === "qqq-unknown") b.qqq = "unknown";
    if (isObj(ep) && ep.state === "us-closed" && ep.cut) { b.weekendCut = true; if (ep.holiday) b.holidayCross = ep.cross; }
    var hev = halfEventOf(ep);
    if (hev && hev.kind === "HALFSELL" && zone === "SELL") hev = { date: days[k].date > hev.date ? days[k].date : hev.date, kind: "SELL" };
    var w = walk(days), we = w.events.length ? w.events[w.events.length - 1] : null;
    if (hev && hev.kind !== "SELL" && !(we && we.date > hev.date)) {
      var bars = null;
      for (var j = n - 1; j >= 0; j--) if (s[j][0] === hev.date) { bars = n - j; break; }
      if (bars != null && bars >= 1 && bars <= HALF_DAYS) { b.kind = hev.kind; b.since = hev.date; b.day = bars; }
    }
    return b;
  }

  // { symbol, provider, bars ([{ date, close, … }] daily), asOf (ms — the payload's fetchedAt), closesOnly ({ dates,
  // closes } when there are no bars), qqq ({ bars, asOf } or null), model ("7C" | "8" | "9" — the /chart picker; left
  // out = the asset's own model) } → null (no daily close at all) or the label · trial / systemModel on every label
  function badgeOf(input) {
    if (!isObj(input)) return null;
    var want = pickModel(input.model);
    if (!want && otherPair(input.symbol, input.provider)) return null;
    var sys = modelFor(input.symbol, input.provider), use = want || sys, coin = coinOf(input.symbol, input.provider), allDay = allDayOf(input.symbol, input.provider);
    try {
      var b = use === "9" ? (coin ? badge9(input, coin) : badge9any(input, allDay)) : use === "7C" ? badge7C(input, allDay) : badge8(input, allDay);
      if (!b) return null;
      b.trial = !!want && want !== sys;
      b.systemModel = sys;
      return finish(b, allDay, b.trial ? tryLine(sys, input.symbol) : null);
    } catch (e) { return null; }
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
  function markers8(input, allDay) {
    var s = seriesOf(input, !!allDay), out = [];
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
      var hev = halfEventOf(half8(s.slice(0, days[k].i + 1), qSeries.slice(0, q), allDay));
      if (hev && hev.kind === "HALFSELL" && days[k].zone === "SELL") hev = { date: days[runStart].date > hev.date ? days[runStart].date : hev.date, kind: "SELL" };
      var ev = !lastWalk ? hev : !hev ? lastWalk : lastWalk.date > hev.date ? lastWalk : hev;   // a tie → the half event
      if (ev && ev.date === d) out.push({ date: d, kind: ev.kind, model: "8" });
    }
    return out;
  }
  // Model 9: the first close of each BUY / SELL run of the card's rule (SystemTradingCrypto.zonesOf — it only looks back,
  // so one pass equals the card replayed day by day · pinned by the test) · any asset (2027-01-02 · BTC / ETH included)
  function markers9(input, allDay) {
    var s = seriesOf(input, !!allDay), out = [];
    if (!s.length) return out;
    var zones = crypto().zonesOf(s.map(function (p) { return p[1]; }));
    for (var i = 0; i < s.length; i++) {
      if ((zones[i] === "BUY" || zones[i] === "SELL") && (i === 0 || zones[i - 1] !== zones[i])) out.push({ date: s[i][0], kind: zones[i], model: "9" });
    }
    return out;
  }
  // 7C (2027-01-02): /model7c's walk on its zones — ซื้อ · ลด 50% · เติมกลับ · ขาย on the day the page showed them
  function markers7C(input, allDay) {
    var s = seriesOf(input, !!allDay);
    if (!s.length) return [];
    return walk(daysOf(s, zones7C(s.map(function (p) { return p[1]; })))).events.map(function (e) { return { date: e.date, kind: e.kind, model: "7C" }; });
  }
  // badgeOf's input → [{ date, kind, model }] oldest first, at most one a day · [] for anything it cannot read
  function markersOf(input) {
    if (!isObj(input)) return [];
    var want = pickModel(input.model);
    if (!want && otherPair(input.symbol, input.provider)) return [];
    try {
      var use = want || modelFor(input.symbol, input.provider), allDay = allDayOf(input.symbol, input.provider);
      return use === "9" ? markers9(input, allDay) : use === "7C" ? markers7C(input, allDay) : markers8(input, allDay);
    } catch (e) { return []; }
  }

  // ---------- QQQ against its SMA 150 (2027-01-02 acm-5 · the /chart pill, spec 2027-01-02-chart-qqq-gate-design.md · the
  // user: "ทำไมฉันไม่เห็น sma150 ใน qqq"): the Model 8 half lot counts an EMA 12 cross-up only on a day QQQ closed not below
  // its SMA 150 — this says where QQQ stands on its latest final close. The verdict is Model8Rules.qqqOkOn (the half-lot
  // rule's own test) on the closes the chip uses (SystemTrading.cleanSeries at the payload's fetchedAt); the SMA shown is the
  // same sum of the last 150 closes. "ใหม่": a half lot already open keeps its day-1 answer when QQQ falls later.
  // onDate (final review 2027-01-02) = the asset's latest closed day (the chip's b.date): when QQQ has no close on it yet there
  // is no verdict — a Saturday / Sunday → "closed" (a cross that day does not count, as the chip's weekend line says) · a
  // weekday → "stale" (the rule's qqq-unknown: QQQ's older close is never read as that day's) · no / odd onDate → QQQ's own
  // latest close.
  // (qqq ({ bars, asOf } or null), onDate?) → { state "above" | "below" | "closed" | "stale" | "unknown" | "short", date,
  //   close, sma, pct, text, title }
  var GATE_RULE = "ครึ่งไม้ Model 8: หุ้นที่ยังไม่ครบ 3 ข้อ และ EMA12 ตัดขึ้น EMA26 ในวันที่ QQQ ปิดไม่ต่ำกว่า SMA150 ของ QQQ";
  var GATE_UNKNOWN = { state: "unknown", text: "QQQ: ยังไม่รู้ราคา · ยังบอกครึ่งไม้ไม่ได้", title: GATE_RULE + "\nยังไม่มีราคาปิดของ QQQ" };
  function pctText(p) { var a = Math.abs(p); return (a < 1 ? a.toFixed(2) : a.toFixed(1)) + "%"; }
  function px2(v) { var p = v.toFixed(2).split("."); return p[0].replace(/\B(?=(\d{3})+$)/g, ",") + "." + p[1]; }
  function isDay(d) { return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + "T00:00:00Z")); }
  function qqqGate(qqq, onDate) {
    try {
      var R8 = rules8(), N = R8.QQQ_SMA_N;
      var qIn = isObj(qqq) && Array.isArray(qqq.bars) && qqq.bars.length ? qqq : null;
      var q = qIn ? engine().cleanSeries(qIn.bars, time(qIn.asOf) != null ? qIn.asOf : Date.now()) : [];
      if (!Array.isArray(q) || !q.length) return GATE_UNKNOWN;
      var n = q.length, date = q[n - 1][0], close = q[n - 1][1];
      var ok = n >= N ? R8.qqqOkOn(q, date) : null, day = isDay(onDate) ? onDate : null;
      if (day && date < day) {
        var last = "QQQ ปิดล่าสุด " + thaiDate(date) + ": " + px2(close);
        if (weekendDay(day)) return { state: "closed", date: date, close: close, text: "QQQ ไม่มีราคาปิดวันเสาร์-อาทิตย์ · EMA ตัดขึ้นวันนี้ไม่นับครึ่งไม้",
          title: GATE_RULE + "\nวันล่าสุดของกราฟ " + thaiDate(day) + " เป็นวันเสาร์-อาทิตย์ — QQQ ไม่มีราคาปิดวันนั้น\n" + last };
        return { state: "stale", date: date, close: close, text: "QQQ: ยังไม่มีราคาปิด " + thaiDate(day) + " · ยังบอกครึ่งไม้ไม่ได้",
          title: GATE_RULE + "\nวันล่าสุดของกราฟ " + thaiDate(day) + " — QQQ ยังไม่มีราคาปิดวันนั้น\n" + last };
      }
      if (ok == null) return { state: "short", date: date, close: close, text: "QQQ: แท่งไม่พอคิด SMA150", title: GATE_RULE + "\nQQQ มีราคาปิด " + n + " วัน — ต้องมีอย่างน้อย " + N + " วัน" };
      var sum = 0;
      for (var i = n - N; i < n; i++) sum += q[i][1];
      var sma = sum / N, pct = (close / sma - 1) * 100;
      var where = close === sma ? "เท่ากับ SMA150" : (ok ? "เหนือ" : "ใต้") + " SMA150 " + pctText(pct);
      return { state: ok ? "above" : "below", date: date, close: close, sma: sma, pct: pct,
        text: "QQQ " + where + " · EMA ตัดขึ้นใหม่" + (ok ? "นับครึ่งไม้ได้" : "ไม่นับครึ่งไม้"),
        title: GATE_RULE + "\nQQQ ปิด " + thaiDate(date) + ": " + px2(close) + " · SMA150 " + px2(sma) };
    } catch (e) { return GATE_UNKNOWN; }
  }

  var api = { VERSION: VERSION, MODELS: MODELS, LOOK: LOOK, ARROW: ARROW, modelFor: modelFor, badgeOf: badgeOf, markersOf: markersOf, walk: walk, zones7C: zones7C, qqqGate: qqqGate };
  if (root) root.AssetChartModel = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
