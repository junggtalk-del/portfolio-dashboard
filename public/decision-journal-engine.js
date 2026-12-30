/* ============================================================
 * DECISION JOURNAL ENGINE — เอนจินบันทึกการตัดสินใจลงทุน
 *
 * สัญญาของไฟล์นี้ (ละเมิดข้อใดข้อหนึ่ง = บั๊ก):
 *   · pure — ไม่แตะ DOM / fetch / localStorage / นาฬิกาเครื่อง
 *     "ตอนนี้" ต้องส่งเข้ามาเป็นพารามิเตอร์ nowBangkok ("YYYY-MM-DDTHH:mm" เวลากรุงเทพ)
 *     ข้อยกเว้นเดียวคือ newId() ที่ใช้ Math.random และไม่อยู่ในการคำนวณใด ๆ
 *   · ES5 เท่านั้น — ใช้ได้ทั้งในเบราว์เซอร์ (window.DecisionJournal) และ Node (module.exports)
 *   · ค่าที่ไม่รู้ = null เสมอ ห้ามเป็น NaN / Infinity / undefined / 0
 *   · ค่าดิบไม่ปัด ปัดเฉพาะตอนแสดงผลในหน้าเว็บ
 *   · สิ่งที่แช่แข็งไว้ในบันทึก (rules / verdict / context / view / action) ห้ามคำนวณซ้ำ
 *     ผลจริงภายหลังเท่านั้นที่คิดใหม่ได้จากราคาจริง
 *   · ไม่ใช่คำแนะนำการลงทุน — เอนจินบอกแค่ว่า Model 7C (ระบบเทรดของผู้ใช้) พูดว่าอะไรในวันนั้น
 *   · 2026-12-18: กฎเดิม (dj-rules-1) ถูกยกเลิก ผู้ใช้สั่ง "ต่อไปใช้ model7c เท่านั้น" — judge7C / verdict7C แทน
 *
 * ราคาและแท่ง as-of (สเปก §5.2): วันที่ของแท่งเป็นวันท้องถิ่นของตลาด
 * ส่วน "ปิดตลาดแล้วหรือยัง" คิดจากเวลากรุงเทพตาม market ของสัญลักษณ์
 *   TH / ASIA : แท่ง D ปิดเมื่อ now >= D 17:00
 *   US        : แท่ง D ปิดเมื่อ now >= (D+1) 05:00
 *   CRYPTO    : แท่ง D ปิดเมื่อ now >= (D+1) 07:00
 * ============================================================ */
(function () {
  "use strict";

  // ---------- ค่าคงที่ (ส่งออกทั้งหมด เพื่อให้หน้าเว็บพิมพ์ "วิธีคิด" จากค่าจริง) ----------
  var VERSION = 1;
  var M7C_MODEL = "m7c";        // ป้ายของ rules / verdict ที่ Model 7C ตัดสิน (2026-12-18)
  var M7C_VERSION = "m7c-1";
  var M8_MODEL = "m8";         // ป้ายของ rules / verdict ที่ Model 8 ตัดสิน (2026-12-29 · บันทึกใหม่)
  var M8_VERSION = "m8-2";      // 2026-12-29 m8-2: a broken half lot under SMA 225 = sell (Close ≤ SMA 225 first)
  var HORIZONS = [7, 30, 90];
  var FLAT_BAND_PCT = 2;     // |pct| <= 2 = ทรงตัว (ผู้ใช้ยืนยัน 2026-10-26 "ขยับ ±2% ถือว่าทรงตัว" · เดิม 1)
  var MIN_STAT_N = 3;
  var MAX_STALE_DAYS = 7;
  var MAX_GAP_DAYS = 7;
  var BASIS_TOLERANCE_PCT = 0.5;
  // ความคลาดเคลื่อนตอนเทียบเกณฑ์เปอร์เซ็นต์ (สเปก §3 ขอบเขตตัวเลข) เข้าข้างเกณฑ์:
  // 100.05 → 80.04 คิดได้ −19.999999999999993 · 5.5 → 5.61 (+2% พอดี) ได้ 2.0000000000000058 · 10 → 10.05 ได้ 0.5000000000000115
  var EPS_PCT = 1e-9;
  var MIN_SMA_BARS = 200;
  var QTY_EPS = 1e-9;   // เศษจำนวนที่เล็กกว่านี้ถือว่าศูนย์ (เลขทศนิยมลอย: 0.0157 − 0.0057 − 0.01 ≈ −1.7e-18 ไม่ใช่ 0 พอดี)

  var FEELINGS = [
    { key: "fear", thai: "กลัว" },
    { key: "greed", thai: "โลภ" },
    { key: "fomo", thai: "กลัวตกรถ" },
    { key: "confident", thai: "มั่นใจ" },
    { key: "unsure", thai: "ลังเล" },
    { key: "bored", thai: "เบื่อ" },
    { key: "regret", thai: "เสียดาย" },
    { key: "calm", thai: "นิ่ง" }
  ];
  var ACTIONS = [
    { key: "buy", thai: "ซื้อ" },
    { key: "sell", thai: "ขาย" },
    { key: "hold", thai: "ถือต่อ" },
    { key: "none", thai: "ไม่ทำอะไร" }
  ];
  var DIRECTIONS = [
    { key: "up", thai: "ขึ้น" },
    { key: "down", thai: "ลง" },
    { key: "unsure", thai: "ไม่แน่ใจ" }
  ];

  var ASIA_SUFFIXES = [".HK", ".T", ".SS", ".SZ", ".TW", ".SI"];
  var MS_PER_DAY = 86400000;
  var BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";

  // ---------- วันที่ (คิดแบบ UTC ล้วน ไม่ขึ้นกับ timezone ของเครื่อง) ----------
  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function ymdToUtcMs(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    var y = parseInt(s.slice(0, 4), 10);
    var m = parseInt(s.slice(5, 7), 10);
    var d = parseInt(s.slice(8, 10), 10);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    var ms = Date.UTC(y, m - 1, d);
    var back = new Date(ms);
    // กันวันที่ปลอม เช่น 2026-02-30 ซึ่ง Date.UTC จะเลื่อนไปเดือนถัดไปเงียบ ๆ
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
    return ms;
  }

  function utcMsToYmd(ms) {
    var dt = new Date(ms);
    return dt.getUTCFullYear() + "-" + pad2(dt.getUTCMonth() + 1) + "-" + pad2(dt.getUTCDate());
  }

  function isYmd(s) {
    return ymdToUtcMs(s) !== null;
  }

  function ymdAdd(ymd, days) {
    var ms = ymdToUtcMs(ymd);
    if (ms === null) return null;
    if (typeof days !== "number" || !isFinite(days) || Math.floor(days) !== days) return null;
    return utcMsToYmd(ms + days * MS_PER_DAY);
  }

  // b − a เป็นจำนวนวัน (ลบได้ถ้า b อยู่ก่อน a)
  function daysBetween(a, b) {
    var ma = ymdToUtcMs(a);
    var mb = ymdToUtcMs(b);
    if (ma === null || mb === null) return null;
    return Math.round((mb - ma) / MS_PER_DAY);
  }

  // เวลากรุงเทพ "YYYY-MM-DDTHH:mm" · ต่อท้ายได้เฉพาะ ":ss" และ/หรือ "+07:00" → { ymd, hour, minute } | null
  // ปฏิเสธ "Z" / offset อื่น / ช่องว่างแทน T / มิลลิวินาที — กันส่ง toISOString() มาผิดแล้วอ่านเพี้ยน 7 ชั่วโมงเงียบ ๆ
  function parseNow(nowBangkok) {
    if (typeof nowBangkok !== "string") return null;
    var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\+07:00)?$/.exec(nowBangkok);
    if (!m) return null;
    if (!isYmd(m[1])) return null;
    var hour = parseInt(m[2], 10);
    var minute = parseInt(m[3], 10);
    var second = m[4] ? parseInt(m[4], 10) : 0;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
    return { ymd: m[1], hour: hour, minute: minute };
  }

  // ---------- สัญลักษณ์ / ตลาด / สกุลเงิน ----------
  // trim → upper → ตัดอักขระนอก A-Z0-9.^- → รวม alias ของบิตคอยน์/อีเธอเรียมเป็น BTCUSD / ETHUSD (คีย์ canonical)
  function canonicalSymbol(raw) {
    if (typeof raw !== "string") return "";
    var s = raw.replace(/^\s+|\s+$/g, "").toUpperCase().replace(/[^A-Z0-9.^-]/g, "");
    if (s === "BTC" || s === "BTC-USD" || s === "BTCUSD") return "BTCUSD";
    if (s === "ETH" || s === "ETH-USD" || s === "ETHUSD") return "ETHUSD";
    return s;
  }

  // สัญลักษณ์ที่ส่งให้ /api/ohlc (กติกาเดียวกับ data-snapshot.js): BTCUSD → BTC-USD · ETHUSD → ETH-USD
  function providerSymbol(canonical) {
    var s = canonicalSymbol(canonical);
    if (s === "BTCUSD") return "BTC-USD";
    if (s === "ETHUSD") return "ETH-USD";
    return s;
  }

  function endsWith(s, suffix) {
    return s.length >= suffix.length && s.slice(s.length - suffix.length) === suffix;
  }

  function marketOf(symbol) {
    var s = canonicalSymbol(symbol);
    if (endsWith(s, ".BK")) return "TH";
    for (var i = 0; i < ASIA_SUFFIXES.length; i++) {
      if (endsWith(s, ASIA_SUFFIXES[i])) return "ASIA";
    }
    if (s === "BTCUSD" || s === "ETHUSD" || endsWith(s, "-USD")) return "CRYPTO";
    return "US";
  }

  function currencyOf(symbol) {
    return marketOf(symbol) === "TH" ? "THB" : "USD";
  }

  // ---------- แท่งสุดท้ายที่ปิดตลาดแล้ว ณ เวลากรุงเทพ nowBangkok ----------
  // คืนวันที่ของแท่ง (ymd) ที่ถือว่าปิดแล้ว · ข้อมูลเข้าไม่ถูกต้อง → null
  function closedBarCutoff(market, nowBangkok) {
    var now = parseNow(nowBangkok);
    if (!now) return null;
    if (market === "TH" || market === "ASIA") {
      return now.hour >= 17 ? now.ymd : ymdAdd(now.ymd, -1);
    }
    if (market === "US") {
      return now.hour >= 5 ? ymdAdd(now.ymd, -1) : ymdAdd(now.ymd, -2);
    }
    if (market === "CRYPTO") {
      return now.hour >= 7 ? ymdAdd(now.ymd, -1) : ymdAdd(now.ymd, -2);
    }
    return null;
  }

  // ---------- id ----------
  // ตัวช่วยเดียวที่ไม่ pure (Math.random) — ใช้ตั้งชื่อรายการใหม่เท่านั้น ไม่อยู่ในการคำนวณ
  function newId(prefix) {
    var out = "";
    for (var i = 0; i < 8; i++) {
      out += BASE36.charAt(Math.floor(Math.random() * BASE36.length));
    }
    return String(prefix) + "_" + out;
  }

  // ---------- ตัวเลข ----------
  // รับเฉพาะตัวเลขจำกัด (หรือสตริงตัวเลขจาก API) · อย่างอื่น = null
  // สตริงว่าง / มีแต่ช่องว่าง → null (Number(" ") ได้ 0 ซึ่งผิดสัญญา "ไม่รู้ = null ไม่ใช่ 0")
  function toNum(v) {
    var n;
    if (typeof v === "number") n = v;
    else if (typeof v === "string" && !/^\s*$/.test(v)) n = Number(v);
    else return null;
    return isFinite(n) ? n : null;
  }

  // ---------- Model 7C: ตัวคำนวณของหน้า System Daily Trading (ห้ามเขียนสูตรใหม่ที่นี่) ----------
  // เบราว์เซอร์อ่านจาก window.SystemTrading / window.SystemTradingStore · Node ใช้ require แบบเดียวกับ technical-indicators
  // หาไม่เจอ = judge7C ไม่ตัดสิน (blocked "no-engine") ไม่ใช่คิดเอง
  function resolveGlobal(name, file) {
    if (typeof window !== "undefined" && window[name]) return window[name];
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      try { return require(file); } catch (e) { return null; }
    }
    return null;
  }
  function m7cEngine() {
    var st = resolveGlobal("SystemTrading", "./system-trading-engine.js");
    return st && typeof st.indicatorsOf === "function" ? st : null;
  }
  function m7cStore() {
    var s = resolveGlobal("SystemTradingStore", "./system-trading-store.js");
    return s && typeof s.parseTicker === "function" ? s : null;
  }

  // ---------- แท่ง as-of (สเปก §5.2) ----------
  // คัดแท่งที่ใช้ได้ (วันที่ถูกต้อง · close เป็นตัวเลข > 0) เรียงตามวันที่ · เก็บเฉพาะ date <= entryDate
  // และ date <= แท่งสุดท้ายที่ปิดตลาดแล้ว ณ nowBangkok · แท่งที่ยังไม่ปิดถูกทิ้งและติดธง partialBarDropped
  // แท่งซ้ำวันเดียวกัน: ตัวหลังชนะ (กันข้อมูลซ้ำทำให้ "ติดต่อกัน" นับเพี้ยน)
  // low ที่ไม่ใช่ตัวเลข / ช่องว่าง / <= 0 → ใช้ close แทน (สเปก §3 กฎแตะแล้วเด้ง)
  function barLow(rawLow, close) {
    var low = toNum(rawLow);
    return (low === null || low <= 0) ? close : low;
  }

  function normalizeBar(b, close) {
    return {
      date: b.date,
      open: toNum(b.open),
      high: toNum(b.high),
      low: barLow(b.low, close),
      close: close,
      volume: toNum(b.volume)
    };
  }

  function asOfBars(bars, entryDate, nowBangkok, symbol) {
    var out = { bars: [], asOfBar: null, partialBarDropped: false, staleDays: null };
    if (!isYmd(entryDate)) return out;
    var cutoff = closedBarCutoff(marketOf(symbol), nowBangkok);
    if (cutoff === null) return out;              // ไม่รู้เวลา = ไม่รู้ว่าแท่งไหนปิดแล้ว → ไม่เดา
    var list = Array.isArray(bars) ? bars : [];
    var byDate = {};
    var dates = [];
    var i, b;
    for (i = 0; i < list.length; i++) {
      b = list[i];
      if (!b || typeof b !== "object") continue;
      if (!isYmd(b.date)) continue;
      var close = toNum(b.close);
      if (close === null || close <= 0) continue;
      if (b.date > entryDate) continue;           // YYYY-MM-DD เทียบเป็นสตริงได้ตรงตามลำดับเวลา
      if (!Object.prototype.hasOwnProperty.call(byDate, b.date)) dates.push(b.date);
      byDate[b.date] = normalizeBar(b, close);
    }
    dates.sort();
    var kept = [];
    for (i = 0; i < dates.length; i++) {
      if (dates[i] > cutoff) { out.partialBarDropped = true; continue; }
      kept.push(byDate[dates[i]]);
    }
    out.bars = kept;
    if (kept.length) {
      out.asOfBar = kept[kept.length - 1].date;
      out.staleDays = daysBetween(out.asOfBar, entryDate);
    }
    return out;
  }

  // ---------- Model 7C (2026-12-18 · สเปก docs/superpowers/specs/2026-12-18-model7c-only-design.md §3) ----------
  // แทนกฎชุดเดิม (dj-rules-1) — ผู้ใช้: "ยกเลิกกฎ … ให้ใช้ model7C แทนไปเลย … ต่อไปใช้ model7c เท่านั้น"
  // judge7C ตัดแท่งด้วย asOfBars (แท่งนับเมื่อปิดตลาดแล้วตามเวลากรุงเทพ ไม่มองไปข้างหน้า) แล้วให้ SystemTrading.indicatorsOf
  //   คิด — ตัวเลขและการเทียบชุดเดียวกับหน้า System Daily Trading:
  //     sell    Close <= SMA 200
  //     reduce  EMA 12 <= EMA 26 และ Close > SMA 200
  //     entry   EMA 12 > EMA 26 และ Close > SMA 200 และ ROC 63 > 0
  //     hold    เหนือ SMA 200 · EMA ขึ้น · ROC 63 <= 0
  //   ตัดสินหุ้นตัวเดียว ไม่มีเงินสด/ช่วงน้ำหนัก (ไม่มีใครรู้ว่าวันนั้นถืออะไรเท่าไร)
  // opts = { date, nowBangkok, symbol, watchlist }
  //   watchlist = [{ ticker, grade }] รายชื่อ Model 7C วันนี้ · null = อ่านรายชื่อไม่ได้ → ไม่ตัดสิน (reason "list-unknown")
  //   สมาชิกภาพใช้ parseTicker ของ SystemTradingStore (GOOGL → GOOG) ตัวเดียวกับหน้า Model 7C
  // ผลลัพธ์ = { ok, blocked, model, version, reason, inList, grade, asOfDate, close, sma200, ema12, ema26, roc63, bars,
  //             aboveSma, emaUp, rocUp, state, partialBarDropped }
  //   blocked: "bad-input" · "future" · "no-engine" (ไม่ได้คิดเลย) · "no-bars" · "stale" (ยังรายงานตัวเลขของแท่งที่มี) · null
  //   state ตามลำดับ: bad-input/future/no-engine → unjudged · ไม่อยู่ในรายชื่อ → outside · รายชื่อไม่รู้ → unjudged ·
  //     no-bars/stale → unjudged · ไม่มี SMA200 (< 200 แท่ง) → unjudged (reason "short") · sell · reduce · entry · hold
  //   ค่าที่คิดไม่ได้ = null เสมอ ไม่ใช่ 0
  function judge7C(bars, opts) {
    var o = opts || {};
    var res = {
      ok: false, blocked: null, model: M7C_MODEL, version: M7C_VERSION, reason: null,
      inList: null, grade: null, asOfDate: null, close: null, sma200: null, ema12: null, ema26: null, roc63: null, bars: 0,
      aboveSma: null, emaUp: null, rocUp: null, state: "unjudged", partialBarDropped: false
    };
    var now = parseNow(o.nowBangkok);
    if (now === null || !isYmd(o.date)) { res.blocked = "bad-input"; return res; }
    if (o.date > now.ymd) { res.blocked = "future"; return res; }
    var ST = m7cEngine(), S = m7cStore();
    if (!ST || !S) { res.blocked = "no-engine"; return res; }

    var i;
    if (Array.isArray(o.watchlist)) {
      var tk = S.parseTicker(String(o.symbol == null ? "" : o.symbol));
      res.inList = false;
      for (i = 0; tk && i < o.watchlist.length; i++) {
        var w = o.watchlist[i];
        if (w && typeof w === "object" && S.parseTicker(w.ticker) === tk) {
          res.inList = true;
          res.grade = typeof w.grade === "string" ? w.grade : null;
          break;
        }
      }
    }

    var cut = asOfBars(bars, o.date, o.nowBangkok, o.symbol);
    var n = cut.bars.length;
    res.bars = n;
    res.partialBarDropped = cut.partialBarDropped;
    if (n === 0) res.blocked = "no-bars";
    else if (cut.staleDays !== null && cut.staleDays > MAX_STALE_DAYS) res.blocked = "stale";
    res.ok = res.blocked === null;

    var runs = null;
    if (n > 0) {
      var series = [];
      for (i = 0; i < n; i++) series.push([cut.bars[i].date, cut.bars[i].close]);
      var ind = ST.indicatorsOf(series);
      if (ind && typeof ind === "object") {
        res.asOfDate = typeof ind.date === "string" ? ind.date : null;
        res.close = toNum(ind.close);
        res.sma200 = toNum(ind.sma200);
        res.ema12 = toNum(ind.ema12);
        res.ema26 = toNum(ind.ema26);
        res.roc63 = toNum(ind.roc63);
        res.aboveSma = res.close === null || res.sma200 === null ? null : res.close > res.sma200;
        res.emaUp = res.ema12 === null || res.ema26 === null ? null : res.ema12 > res.ema26;
        res.rocUp = res.roc63 === null ? null : res.roc63 > 0;
        runs = ind.runs && typeof ind.runs === "object" ? ind.runs : null;
      }
    }

    if (res.inList === false) res.state = "outside";
    else if (res.inList === null) { res.state = "unjudged"; res.reason = "list-unknown"; }
    else if (res.blocked) { res.state = "unjudged"; res.reason = res.blocked; }
    else if (res.sma200 === null || !runs) { res.state = "unjudged"; res.reason = "short"; }
    else if (runs.sell) res.state = "sell";
    else if (runs.reduce) res.state = "reduce";
    else if (runs.entry) res.state = "entry";
    else res.state = "hold";
    return res;
  }

  // ---------- verdict7C — "ตามกฎ / แหกกฎ" ของ Model 7C (สเปก §3 ตาราง) — คิดตอนบันทึกแล้วแช่แข็ง ----------
  //   buy  : entry → per-rule (supports sma ema roc) · sell / reduce / hold → against (opposes = เงื่อนไขที่ไม่ผ่าน)
  //   sell : sell / reduce → per-rule (supports สถานะนั้น) · entry / hold → against (opposes "uptrend" · ยังเป็นขาขึ้น)
  //   unjudged → unknown · outside → "outside" (ไม่นับในสถิติ) · hold / none / อื่น ๆ → n/a (ยังเก็บว่า Model 7C บอกอะไร)
  //   rulesSay: entry → buy · sell / reduce → sell · อื่น ๆ → none
  var M7C_UNJUDGED_WHY = {
    "no-bars": "ข้อมูลราคาไม่พอในวันนั้น",
    stale: "ข้อมูลราคาไม่พอในวันนั้น",
    short: "ราคาย้อนหลังไม่ถึง 200 วัน คิด SMA200 ไม่ได้",
    "list-unknown": "อ่านรายชื่อ Model 7C ไม่ได้"
  };
  function m7cWhy(r) {
    switch (r.state) {
      case "outside": return "ไม่อยู่ในรายชื่อ Model 7C";
      case "sell": return "หลุด SMA200 → SELL";
      case "reduce": return "เหนือ SMA200 · EMA12 ไม่เหนือ EMA26 → REDUCE 50%";
      case "entry": return "เหนือ SMA200 · EMA12 เหนือ EMA26 · ROC 63 วันเป็นบวก → ENTRY";
      case "hold": return "เหนือ SMA200 · EMA12 เหนือ EMA26 · ROC 63 วันไม่เป็นบวก → HOLD";
      default: return Object.prototype.hasOwnProperty.call(M7C_UNJUDGED_WHY, r.reason) ? M7C_UNJUDGED_WHY[r.reason] : "ข้อมูลไม่พอให้ Model 7C ตัดสิน";
    }
  }
  function verdict7C(actionKind, rules) {
    var r = rules && typeof rules === "object" && !Array.isArray(rules) ? rules : {};
    var st = r.state;
    var judged = st === "entry" || st === "sell" || st === "reduce" || st === "hold";
    var out = {
      model: M7C_MODEL, compliance: "unknown", supports: [], opposes: [],
      rulesSay: st === "entry" ? "buy" : (st === "sell" || st === "reduce" ? "sell" : "none"),
      why: m7cWhy(r)
    };
    if (actionKind !== "buy" && actionKind !== "sell") { out.compliance = "n/a"; return out; }
    if (st === "outside") { out.compliance = "outside"; return out; }
    if (!judged) return out;
    if (actionKind === "buy") {
      if (st === "entry") {
        out.compliance = "per-rule";
        out.supports = ["sma", "ema", "roc"];
      } else {
        out.compliance = "against";
        if (r.aboveSma !== true) out.opposes.push("sma");
        if (r.emaUp !== true) out.opposes.push("ema");
        if (r.rocUp !== true) out.opposes.push("roc");
      }
    } else if (st === "sell" || st === "reduce") {
      out.compliance = "per-rule";
      out.supports = [st];
    } else {
      out.compliance = "against";
      out.opposes = ["uptrend"];
      out.why += " · ยังเป็นขาขึ้น";
    }
    return out;
  }

  // ---------- Model 8 (2026-12-29 · สเปก docs/superpowers/specs/2026-12-29-model8-design.md) ----------
  // บันทึกใหม่ตัดสินด้วย Model 8 · บันทึกเก่าคงคำตัดสิน 7C (judge7C / verdict7C ข้างบนห้ามแก้)
  // judge8 = ลำดับเดียวกับ judge7C แต่ SMA 225 (Model8Rules.indicatorsOf) + ครึ่งไม้ (Model8Rules.halfEpisode):
  //   outside → list-unknown → blocked → short (ไม่มี SMA 225) →
  //   ครึ่งไม้: qqq-unknown → unjudged (reason "qqq-unknown") · broken → halfsell · open วันที่ ≤ 3 → half ·
  //             open วันที่ > 3 → half-hold · graduated / ไม่มี → sell / reduce / entry / hold ตาม SMA 225
  //   QQQ ตัดแท่งด้วย asOfBars แบบเดียวกับหุ้น (ไม่มองไปข้างหน้า)
  // opts = { date, nowBangkok, symbol, watchlist, qqqBars }
  function m8Rules() {
    var m = resolveGlobal("Model8Rules", "./model8-rules.js");
    return m && typeof m.indicatorsOf === "function" && typeof m.halfEpisode === "function" ? m : null;
  }
  function judge8(bars, opts) {
    var o = opts || {};
    var res = {
      ok: false, blocked: null, model: M8_MODEL, version: M8_VERSION, reason: null,
      inList: null, grade: null, asOfDate: null, close: null, sma: null, smaN: 225, ema12: null, ema26: null, roc63: null, bars: 0,
      aboveSma: null, emaUp: null, rocUp: null, half: null, state: "unjudged", partialBarDropped: false
    };
    var now = parseNow(o.nowBangkok);
    if (now === null || !isYmd(o.date)) { res.blocked = "bad-input"; return res; }
    if (o.date > now.ymd) { res.blocked = "future"; return res; }
    var R8 = m8Rules(), S = m7cStore();
    if (!R8 || !S) { res.blocked = "no-engine"; return res; }
    res.smaN = R8.SMA_N;

    var i;
    if (Array.isArray(o.watchlist)) {
      var tk = S.parseTicker(String(o.symbol == null ? "" : o.symbol));
      res.inList = false;
      for (i = 0; tk && i < o.watchlist.length; i++) {
        var w = o.watchlist[i];
        if (w && typeof w === "object" && S.parseTicker(w.ticker) === tk) {
          res.inList = true;
          res.grade = typeof w.grade === "string" ? w.grade : null;
          break;
        }
      }
    }

    var cut = asOfBars(bars, o.date, o.nowBangkok, o.symbol);
    var n = cut.bars.length;
    res.bars = n;
    res.partialBarDropped = cut.partialBarDropped;
    if (n === 0) res.blocked = "no-bars";
    else if (cut.staleDays !== null && cut.staleDays > MAX_STALE_DAYS) res.blocked = "stale";
    res.ok = res.blocked === null;

    var runs = null, series = [];
    if (n > 0) {
      for (i = 0; i < n; i++) series.push([cut.bars[i].date, cut.bars[i].close]);
      var ind = R8.indicatorsOf(series);
      if (ind && typeof ind === "object") {
        res.asOfDate = typeof ind.date === "string" ? ind.date : null;
        res.close = toNum(ind.close);
        res.sma = toNum(ind.sma);
        res.ema12 = toNum(ind.ema12);
        res.ema26 = toNum(ind.ema26);
        res.roc63 = toNum(ind.roc63);
        res.aboveSma = res.close === null || res.sma === null ? null : res.close > res.sma;
        res.emaUp = res.ema12 === null || res.ema26 === null ? null : res.ema12 > res.ema26;
        res.rocUp = res.roc63 === null ? null : res.roc63 > 0;
        runs = ind.runs && typeof ind.runs === "object" ? ind.runs : null;
      }
    }

    if (res.inList === false) { res.state = "outside"; return res; }
    if (res.inList === null) { res.state = "unjudged"; res.reason = "list-unknown"; return res; }
    if (res.blocked) { res.state = "unjudged"; res.reason = res.blocked; return res; }
    if (res.sma === null || !runs) { res.state = "unjudged"; res.reason = "short"; return res; }
    var q = asOfBars(o.qqqBars, o.date, o.nowBangkok, "QQQ").bars, qs = [];
    for (i = 0; i < q.length; i++) qs.push([q[i].date, q[i].close]);
    var h = R8.halfEpisode(series, qs);
    res.half = h && typeof h === "object" ? h : null;
    var hs = res.half ? res.half.state : null;
    if (hs === "qqq-unknown") { res.state = "unjudged"; res.reason = "qqq-unknown"; }
    // Close ≤ SMA 225 comes first, as in the engine (2026-12-29 m8-2): a broken half lot under SMA 225 is a sell
    else if (hs === "broken") res.state = runs.sell ? "sell" : "halfsell";
    else if (hs === "open") res.state = res.half.day <= R8.HALF_DAYS ? "half" : "half-hold";
    else if (runs.sell) res.state = "sell";
    else if (runs.reduce) res.state = "reduce";
    else if (runs.entry) res.state = "entry";
    else res.state = "hold";
    return res;
  }

  // verdict8 — ตาราง "ตามกฎ / แหกกฎ" ของ Model 8 · คิดตอนบันทึกแล้วแช่แข็งเหมือน verdict7C
  //   buy  : entry → per-rule (sma ema roc) · half → per-rule (half) · อื่น ๆ → against (opposes = เงื่อนไขที่ไม่ผ่าน)
  //   sell : sell / reduce / halfsell → per-rule (สถานะนั้น) · half / half-hold → against (half) · entry / hold → against (uptrend)
  //   rulesSay: entry / half → buy · sell / reduce / halfsell → sell · อื่น ๆ → none
  var M8_UNJUDGED_WHY = {
    "no-bars": "ข้อมูลราคาไม่พอในวันนั้น",
    stale: "ข้อมูลราคาไม่พอในวันนั้น",
    short: "ราคาย้อนหลังไม่ถึง 225 วัน คิด SMA225 ไม่ได้",
    "list-unknown": "อ่านรายชื่อ Model 8 ไม่ได้",
    "qqq-unknown": "ไม่มีราคา QQQ วันนั้น ตัดสินครึ่งไม้ไม่ได้"
  };
  function m8Why(r) {
    switch (r.state) {
      case "outside": return "ไม่อยู่ในรายชื่อ Model 8";
      case "sell": return "หลุด SMA225 → SELL";
      case "reduce": return "เหนือ SMA225 · EMA12 ไม่เหนือ EMA26 → REDUCE 50%";
      case "entry": return "เหนือ SMA225 · EMA12 เหนือ EMA26 · ROC 63 วันเป็นบวก → ENTRY";
      case "hold": return "เหนือ SMA225 · EMA12 เหนือ EMA26 · ROC 63 วันไม่เป็นบวก → HOLD";
      case "half": return "EMA12 เพิ่งตัดขึ้น EMA26 · QQQ เหนือ SMA150 → เข้าเงื่อนไขซื้อครึ่งไม้";
      case "half-hold": return "ครึ่งไม้ยังถือได้ (EMA12 ยังเหนือ EMA26)";
      case "halfsell": return "EMA12 ลงมาใต้ EMA26 ก่อนครบ 3 ข้อ → SELL · ครึ่งไม้ ขายทั้งหมด";
      default: return Object.prototype.hasOwnProperty.call(M8_UNJUDGED_WHY, r.reason) ? M8_UNJUDGED_WHY[r.reason] : "ข้อมูลไม่พอให้ Model 8 ตัดสิน";
    }
  }
  var M8_JUDGED = { entry: 1, sell: 1, reduce: 1, hold: 1, half: 1, "half-hold": 1, halfsell: 1 };
  function verdict8(actionKind, rules) {
    var r = rules && typeof rules === "object" && !Array.isArray(rules) ? rules : {};
    var st = r.state;
    var out = {
      model: M8_MODEL, compliance: "unknown", supports: [], opposes: [],
      rulesSay: st === "entry" || st === "half" ? "buy" : (st === "sell" || st === "reduce" || st === "halfsell" ? "sell" : "none"),
      why: m8Why(r)
    };
    if (actionKind !== "buy" && actionKind !== "sell") { out.compliance = "n/a"; return out; }
    if (st === "outside") { out.compliance = "outside"; return out; }
    if (typeof st !== "string" || !Object.prototype.hasOwnProperty.call(M8_JUDGED, st)) return out;
    if (actionKind === "buy") {
      if (st === "entry") { out.compliance = "per-rule"; out.supports = ["sma", "ema", "roc"]; }
      else if (st === "half") { out.compliance = "per-rule"; out.supports = ["half"]; }
      else {
        out.compliance = "against";
        if (r.aboveSma !== true) out.opposes.push("sma");
        if (r.emaUp !== true) out.opposes.push("ema");
        if (r.rocUp !== true) out.opposes.push("roc");
      }
    } else if (st === "sell" || st === "reduce" || st === "halfsell") {
      out.compliance = "per-rule";
      out.supports = [st];
    } else if (st === "half" || st === "half-hold") {
      out.compliance = "against";
      out.opposes = ["half"];
    } else {
      out.compliance = "against";
      out.opposes = ["uptrend"];
      out.why += " · ยังเป็นขาขึ้น";
    }
    return out;
  }

  // ---------- ผลจริงภายหลัง (สเปก §5.4) — คิดตอนแสดงผลจากราคาจริง ไม่เก็บใน doc ----------
  // แท่งที่ใช้ได้ = วันที่ถูกต้อง · close ตัวเลข > 0 · (ถ้าให้ cutoff) date <= cutoff
  // คืนเป็น { date, close } ล้วน ไม่เรียง · แท่งซ้ำวันเดียวกัน: ตัวหลังชนะ (เหมือน asOfBars)
  function usableBars(bars, cutoff) {
    var byDate = {};
    var dates = [];
    var list = Array.isArray(bars) ? bars : [];
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (!b || typeof b !== "object" || !isYmd(b.date)) continue;
      var c = toNum(b.close);
      if (c === null || c <= 0) continue;
      if (cutoff != null && b.date > cutoff) continue;
      if (!Object.prototype.hasOwnProperty.call(byDate, b.date)) dates.push(b.date);
      byDate[b.date] = c;
    }
    var out = [];
    for (i = 0; i < dates.length; i++) out.push({ date: dates[i], close: byDate[dates[i]] });
    return out;
  }

  // ราคาปิดล่าสุดที่ไม่เกินวันเป้าหมาย ห่างได้ไม่เกิน maxGapDays (ค่าเริ่มต้น MAX_GAP_DAYS)
  // สัญญาเดียวกับ btc-forecast-log.js actualAt · ไม่พบ / ห่างเกิน / ข้อมูลเข้าเพี้ยน → null ห้ามเดา
  // ไม่กรองแท่งที่ยังไม่ปิดเอง — outcomes กรองด้วย closedBarCutoff ก่อนส่งเข้ามา
  function actualAt(bars, targetYmd, maxGapDays) {
    if (!isYmd(targetYmd)) return null;
    var gap = (maxGapDays == null) ? MAX_GAP_DAYS : toNum(maxGapDays);
    if (gap === null || gap < 0) return null;
    var list = usableBars(bars, null);
    var best = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].date > targetYmd) continue;
      if (best === null || list[i].date > best.date) best = list[i];
    }
    if (best === null) return null;
    if (daysBetween(best.date, targetYmd) > gap) return null;
    return { date: best.date, close: best.close };
  }

  // (actual/ref − 1) × 100 ตามสเปก เขียนเป็น (actual − ref) × 100 / ref
  // ค่าเท่ากันทางคณิตศาสตร์ แต่รูปนี้ให้ 2.0 พอดีที่ขอบแถบ flat (102 เทียบ 100) ไม่ใช่ 2.0000000000000018
  function pctChange(actual, ref) {
    if (actual === null || ref === null || !(ref > 0)) return null;
    return (actual - ref) * 100 / ref;
  }

  // |pct| <= แถบ (+EPS_PCT) = ทรงตัว
  function isFlat(pct) {
    return Math.abs(pct) <= FLAT_BAND_PCT + EPS_PCT;
  }

  // คาดถูก/ผิดที่ช่วงของตัวเอง: up ถูกเมื่อ pct > +แถบ · down ถูกเมื่อ pct < −แถบ · |pct| <= แถบ = flat · unsure/อื่น ๆ = n/a
  // (พ้นแถบ flat แล้ว pct > 0 แปลว่าเกิน +แถบ · pct < 0 แปลว่าต่ำกว่า −แถบ)
  function judgePrediction(direction, pct) {
    if (direction !== "up" && direction !== "down") return "n/a";
    if (pct === null) return "no-data";
    if (isFlat(pct)) return "flat";
    if (direction === "up") return pct > 0 ? "right" : "wrong";
    return pct < 0 ? "right" : "wrong";
  }

  // ผลของการกระทำ: ดูแถบ flat ก่อน (สเปก §5.4 แก้ 2026-10-26) · ซื้อดีเมื่อ pct > 0 · ขายดีเมื่อ pct < 0 ("ขายแล้วลง") · hold/none/อื่น ๆ = n/a
  function judgeAction(kind, pct) {
    if (kind !== "buy" && kind !== "sell") return "n/a";
    if (pct === null) return "no-data";
    if (isFlat(pct)) return "flat";
    if (kind === "buy") return pct > 0 ? "good" : "bad";
    return pct < 0 ? "good" : "bad";
  }

  // outcomes(entry, bars, nowBangkok) → ดูรูปร่างในแผน Task 5
  //   · ใช้เฉพาะแท่งที่ปิดแล้ว ณ nowBangkok (closedBarCutoff ตาม market ของสัญลักษณ์) · now เพี้ยน = ไม่รู้ว่าแท่งไหนปิด → ไม่มีแท่ง
  //   · refClose = close ของชุดราคาสดบนวัน rules.asOfBar ("fresh") — ให้ ref กับ actual มาจากชุดเดียวกัน (Yahoo ปรับย้อนหลังตอนแตกพาร์)
  //     ไม่มีแท่งวันนั้น → rules.close ที่แช่แข็ง ("frozen") · ไม่มีทั้งคู่ → null และทุกช่วง no-data
  //   · priceBasisChanged = ชุดสดต่างจากที่แช่แข็งเกิน BASIS_TOLERANCE_PCT (เฉพาะเมื่อมีทั้งคู่)
  //   · ต่อช่วง +7/+30/+90: pending ขณะ cutoff === null || target > cutoff (แท่งของวันเป้าหมายยังไม่ปิด · แก้ 2026-10-26 ·
  //     เดิมนับวันตามปฏิทินทำให้ได้คะแนนชั่วคราวจากราคาวันก่อน แล้วตัวเลขเปลี่ยนเมื่อแท่งปิด) · เป้าวันหยุดได้ผลเมื่อ cutoff เลยวันเป้า
  //     ไม่งั้น scored เมื่อ actualAt พบแท่งและคิด pct ได้ · ไม่งั้น no-data (date/close/pct = null ทั้งหมด)
  //   · ยัง pending ด้วยเมื่อ "feed ยังไม่ส่งแท่งวันเป้าหมาย" (แก้ review-2): /api/ohlc ตั้งปลายช่วงที่ 00:00 UTC ของวันนี้
  //     แท่ง D จึงมาถึงราว 07:00 กรุงเทพของ D+1 ทั้งที่ตาราง cutoff บอกว่าปิดแล้ว (ไทย 17:00) · หุ้น US ตั้งแต่ 2026-12-30
  //     /api/ohlc ถามถึงพรุ่งนี้ตั้งแต่ 22:00 UTC (= 05:00 กรุงเทพ ตรงกับ cutoff US) แท่ง D จึงมาทันตามตาราง
  //     ถ้าไม่รอ actualAt จะถอยไปใช้แท่ง D−1 แล้วตัวเลขพลิกตอนแท่ง D มาถึง (ล้มเหลวตามสเปก §2)
  //     → pending ขณะ targetBarArrived เป็นเท็จ และ cutoff เลยวันเป้าไม่เกิน MAX_GAP_DAYS
  //     (เลยกว่านั้น = แท่งนั้นคงไม่มาแล้ว เช่น feed ขาด → ให้คะแนนด้วยสิ่งที่มี หรือ no-data ตาม actualAt)
  //   · predicted / actionResult ตัดสินที่ช่วง view.horizonDays เท่านั้น · ช่วงที่ไม่ใช่ 7/30/90 = n/a
  //   · lastClosedBar = วันที่ของแท่งล่าสุดที่ใช้ได้และปิดแล้ว (ให้หน้าบอกว่า "ราคาถึงวันไหน")
  // วันในสัปดาห์ของ ymd (0 = อาทิตย์ … 6 = เสาร์) · คิดแบบ UTC จากวันที่ล้วน ไม่อ่านนาฬิกา
  function weekdayOf(ymd) {
    var ms = ymdToUtcMs(ymd);
    return ms === null ? null : new Date(ms).getUTCDay();
  }

  // feed ส่ง "แท่งที่ตัดสินวันเป้าหมาย" มาแล้วหรือยัง:
  //   · มีแท่งที่วันที่ >= เป้า (แท่งวันนั้นเอง หรือแท่งหลังวันหยุด ซึ่งแปลว่าวันเป้าผ่านไปใน feed แล้ว)
  //   · เป้าเป็นเสาร์/อาทิตย์ของตลาดที่ไม่ใช่คริปโต (ไม่มีแท่งวันนั้นอยู่แล้ว) และแท่งศุกร์ก่อนหน้ามาแล้ว
  function targetBarArrived(lastClosedBar, target, market) {
    if (lastClosedBar === null || target === null) return false;
    if (lastClosedBar >= target) return true;
    if (market === "CRYPTO") return false;
    var dow = weekdayOf(target);
    if (dow === 6) return lastClosedBar >= ymdAdd(target, -1);
    if (dow === 0) return lastClosedBar >= ymdAdd(target, -2);
    return false;
  }

  // วันของแท่งที่ใช้ตัดสิน: rules แบบเดิมเก็บ asOfBar · Model 7C (judge7C) เก็บ asOfDate (2026-12-18)
  function refDateOf(rules) {
    var r = rules && typeof rules === "object" && !Array.isArray(rules) ? rules : {};
    if (isYmd(r.asOfBar)) return r.asOfBar;
    if (isYmd(r.asOfDate)) return r.asOfDate;
    return null;
  }

  function outcomes(entry, bars, nowBangkok) {
    var e = (entry && typeof entry === "object") ? entry : {};
    var view = (e.view && typeof e.view === "object") ? e.view : {};
    var action = (e.action && typeof e.action === "object") ? e.action : {};
    var rules = (e.rules && typeof e.rules === "object") ? e.rules : {};
    var market = marketOf(e.symbol);
    var cutoff = closedBarCutoff(market, nowBangkok);
    var list = cutoff === null ? [] : usableBars(bars, cutoff);
    var byDate = {};
    var lastClosedBar = null;
    var i;
    for (i = 0; i < list.length; i++) {
      byDate[list[i].date] = list[i].close;
      if (lastClosedBar === null || list[i].date > lastClosedBar) lastClosedBar = list[i].date;
    }

    var frozenClose = toNum(rules.close);
    if (frozenClose !== null && frozenClose <= 0) frozenClose = null;
    var refClose = null;
    var refSource = null;
    var refDate = refDateOf(rules);
    if (refDate !== null && Object.prototype.hasOwnProperty.call(byDate, refDate)) {
      refClose = byDate[refDate];
      refSource = "fresh";
    } else if (frozenClose !== null) {
      refClose = frozenClose;
      refSource = "frozen";
    }
    var priceBasisChanged = refClose !== null && frozenClose !== null &&
      Math.abs(refClose / frozenClose - 1) * 100 > BASIS_TOLERANCE_PCT + EPS_PCT;

    var horizons = {};
    for (i = 0; i < HORIZONS.length; i++) {
      var target = ymdAdd(e.date, HORIZONS[i]);
      var H = { target: target, status: "no-data", date: null, close: null, pct: null };
      if (target !== null) {
        if (cutoff === null || target > cutoff) {
          // แท่งของวันเป้าหมายยังไม่ปิด (หรือไม่รู้เวลา) → ยังไม่ตัดสิน ไม่ใช้ราคาวันก่อนให้คะแนนชั่วคราว
          H.status = "pending";
        } else if (!targetBarArrived(lastClosedBar, target, market) && daysBetween(target, cutoff) <= MAX_GAP_DAYS) {
          // ปิดตามตารางแล้วแต่ feed ยังไม่ส่งแท่งนั้น (ช่วงเย็นไทย 17:00–07:00 · US แทบไม่เกิดแล้ว ยกเว้น CDN ค้าง ~15 นาทีหลัง 05:00) → รอ ไม่ถอยไปใช้แท่งก่อนหน้า
          H.status = "pending";
        } else {
          var a = actualAt(list, target, MAX_GAP_DAYS);
          var pct = a ? pctChange(a.close, refClose) : null;
          if (pct !== null) {
            H.status = "scored";
            H.date = a.date;
            H.close = a.close;
            H.pct = pct;
          }
          // ไม่งั้นคง no-data และ date/close/pct = null ทั้งหมด
        }
      }
      horizons[String(HORIZONS[i])] = H;
    }

    var hDays = toNum(view.horizonDays);
    var ownKey = hDays === null ? null : String(hDays);
    var own = (ownKey !== null && Object.prototype.hasOwnProperty.call(horizons, ownKey)) ? horizons[ownKey] : null;
    var direction = view.direction;
    var kind = action.kind;
    var predicted, actionResult;
    if (direction !== "up" && direction !== "down") predicted = "n/a";
    else if (own === null) predicted = "n/a";
    else if (own.status !== "scored") predicted = own.status;
    else predicted = judgePrediction(direction, own.pct);
    if (kind !== "buy" && kind !== "sell") actionResult = "n/a";
    else if (own === null) actionResult = "n/a";
    else if (own.status !== "scored") actionResult = own.status;
    else actionResult = judgeAction(kind, own.pct);

    return {
      refClose: refClose,
      refSource: refSource,
      priceBasisChanged: priceBasisChanged,
      horizons: horizons,
      dueDate: hDays === null ? null : ymdAdd(e.date, hDays),
      predicted: predicted,
      actionResult: actionResult,
      lastClosedBar: lastClosedBar
    };
  }

  // ถึงกำหนดทบทวน = ยังไม่เคยทบทวน และช่วงของตัวเองไม่ใช่ pending แล้ว (scored หรือ no-data ก็ถึงกำหนด — ผู้ใช้ยังเขียนบทเรียนได้)
  // ช่วงที่ไม่มีใน outcome → ไม่ถึงกำหนด (ไม่มีอะไรให้ทบทวน)
  function reviewDue(entry, outcome) {
    var e = (entry && typeof entry === "object") ? entry : {};
    var review = (e.review && typeof e.review === "object") ? e.review : {};
    if (review.reviewedAt) return false;
    var view = (e.view && typeof e.view === "object") ? e.view : {};
    var hDays = toNum(view.horizonDays);
    if (hDays === null) return false;
    var hz = outcome && typeof outcome === "object" && outcome.horizons && typeof outcome.horizons === "object" ? outcome.horizons : null;
    if (!hz || !Object.prototype.hasOwnProperty.call(hz, String(hDays))) return false;
    var H = hz[String(hDays)];
    if (!H || typeof H !== "object") return false;
    return H.status !== "pending";
  }

  // ---------- ไม้จริง FIFO (สเปก §5.5) ----------
  // ไม้ที่ใช้ได้ = object · ไม่มี deletedAt · id เป็นสตริง · วันที่ถูกต้อง · ด้าน buy/sell · qty ตัวเลข > 0 · price ตัวเลข >= 0
  //   · fee ติดลบ = ไม้ไม่ถูกต้อง (สเปก §5.5) · fee ที่ไม่ใช่ตัวเลข / ว่าง = 0
  // สัญลักษณ์เก็บเป็น canonical (ไม้ที่พิมพ์ " nvda " รวมกลุ่มกับ NVDA)
  // สกุล: ตามที่ระบุในไม้ (THB/USD) · ไม่ระบุ → currencyOf(สัญลักษณ์)
  // ไม้ที่ลบ → ข้ามเงียบ (ตั้งใจลบ) · ไม้ที่ข้อมูลไม่ครบ/ไม่ถูกต้อง → ข้ามพร้อมคำเตือน (ห้ามเงียบ ไม่งั้นยอดถือเพี้ยนโดยไม่รู้ตัว)
  function normalizeTrade(tr, idx) {
    if (!tr || typeof tr !== "object" || tr.deletedAt) return null;
    var symbol = canonicalSymbol(tr.symbol);
    var qty = toNum(tr.qty);
    var price = toNum(tr.price);
    if (typeof tr.id !== "string" || tr.id === "" || symbol === "" || !isYmd(tr.date)) return null;
    if (tr.side !== "buy" && tr.side !== "sell") return null;
    if (qty === null || qty <= 0 || price === null || price < 0) return null;
    var fee = toNum(tr.fee);
    if (fee !== null && fee < 0) return null;
    return {
      id: tr.id,
      symbol: symbol,
      date: tr.date,
      createdAt: typeof tr.createdAt === "string" ? tr.createdAt : "",
      side: tr.side,
      qty: qty,
      price: price,
      fee: fee === null ? 0 : fee,
      currency: (tr.currency === "THB" || tr.currency === "USD") ? tr.currency : currencyOf(symbol),
      idx: idx
    };
  }

  // ลำดับไม้ = (date, ซื้อก่อนขายในวันเดียวกัน, createdAt) แล้วค่อยลำดับที่ส่งมา (กัน sort ไม่ stable ในเครื่องเก่า)
  // ซื้อก่อนขาย (สเปก §5.5 แก้ 2026-10-26): ไม้ขายที่กรอกก่อนไม้ซื้อวันเดียวกันเคยกลายเป็นขายเกิน + ล็อตผี
  function tradeOrder(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.side !== b.side) return a.side === "buy" ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.idx - b.idx;
  }

  // a อยู่หลัง b จริง ๆ ตาม (date, createdAt) — ตราประทับเท่ากันทุกอย่างไม่ถือว่าหลัง
  // (ใช้กับซื้อกลับ: ซื้อวันเดียวกับที่ขายนับเป็นซื้อกลับเฉพาะเมื่อกรอกทีหลัง ไม่ขึ้นกับลำดับ FIFO ที่ไล่ซื้อก่อน)
  function isAfter(a, b) {
    if (a.date !== b.date) return a.date > b.date;
    return a.createdAt > b.createdAt;
  }

  function tradeLabel(tr, idx) {
    if (tr && typeof tr === "object") {
      if (typeof tr.symbol === "string" && tr.symbol !== "") return tr.symbol;
      if (typeof tr.id === "string" && tr.id !== "") return tr.id;
    }
    return "ไม้ลำดับ " + (idx + 1);
  }

  // คืน { list: ไม้ที่ใช้ได้เรียงแล้ว, warnings: [] }
  function liveTradeList(trades) {
    var out = { list: [], warnings: [] };
    var src = Array.isArray(trades) ? trades : [];
    for (var i = 0; i < src.length; i++) {
      var tr = src[i];
      if (!tr || typeof tr !== "object") continue;
      if (tr.deletedAt) continue;
      var n = normalizeTrade(tr, i);
      if (n === null) {
        out.warnings.push(tradeLabel(tr, i) + ": ข้อมูลไม้ไม่ครบหรือไม่ถูกต้อง ไม่ได้นำมาคิด");
        continue;
      }
      out.list.push(n);
    }
    out.list.sort(tradeOrder);
    return out;
  }

  // { close, date, closed, currency } · currency = สกุลที่ entry บอกเอง (THB/USD) หรือ null (ให้ fifo ใช้ currencyOf ของ feed)
  function lastCloseFor(lastCloses, symbol) {
    var out = { close: null, date: null, closed: null, currency: null };
    if (!lastCloses || typeof lastCloses !== "object") return out;
    if (!Object.prototype.hasOwnProperty.call(lastCloses, symbol)) return out;
    var lc = lastCloses[symbol];
    if (!lc || typeof lc !== "object") return out;
    var close = toNum(lc.close);
    if (close === null || close <= 0) return out;     // ราคาเพี้ยน = ไม่รู้ราคา → วันที่/สถานะแท่งก็ไม่มีความหมาย
    out.close = close;
    out.date = isYmd(lc.date) ? lc.date : null;
    out.closed = lc.closed === true ? true : (lc.closed === false ? false : null);
    out.currency = (lc.currency === "THB" || lc.currency === "USD") ? lc.currency : null;
    return out;
  }

  // fifo(trades, lastCloses) → { realized, open, totals, warnings } (รูปร่างในแผน Task 6)
  //   · เรียงทุกไม้ตาม (date, ซื้อก่อนขาย, createdAt, ลำดับที่ส่งมา) แล้วไล่ทีละไม้: ซื้อ = เพิ่มล็อตท้ายคิวของสัญลักษณ์นั้น · ขาย = ดึงล็อตเก่าสุดก่อน
  //   · หนึ่งสัญลักษณ์มีสกุลเดียว = สกุลของไม้แรกที่ใช้ได้ตามลำดับนี้ · ไม้ (ซื้อหรือขาย) สกุลอื่น → ไม่นำมาคิด + เตือน (ห้ามบวกลบข้ามสกุล)
  //   · กำไรต่อไม้ขาย = Σ(sellPrice − lotPrice)×จับได้ − ค่าธรรมเนียมขาย × (จับได้ / qty) − ค่าธรรมเนียมซื้อตามสัดส่วนที่จับ
  //     pnlPct = กำไร / Σ(lotPrice×จับได้) × 100 · ไม่มีฐานทุน (จับไม่ได้เลย หรือล็อตราคา 0) → null
  //   · ขายเกินที่ถือ: คิดเฉพาะส่วนที่จับได้ (ค่าธรรมเนียมขายตามสัดส่วนที่จับ) ติด oversell และใส่คำเตือน (จับไม่ได้เลย → กำไร 0)
  //   · จำนวนที่เหลือต่ำกว่า QTY_EPS ถือว่าศูนย์ (เศษทศนิยมของ BTC) → ไม่ติดขายเกินปลอม ไม่เหลือล็อตผี
  //   · open = หนึ่งแถวต่อสัญลักษณ์ที่ยังมีล็อต เรียงตามสัญลักษณ์ · cost/avgCost คิดจากราคาซื้อล้วน (ค่าธรรมเนียมซื้อไปหักตอนขาย)
  //     floating = lastClose×qty − cost · ไม่มีราคาปิดล่าสุด → null · แท่งล่าสุดยังไม่ปิดก็ใช้ได้แต่ lastBarClosed=false ให้หน้าติดป้าย
  //     priceCurrency = lastCloses[sym].currency (THB/USD) ถ้าระบุ ไม่งั้น currencyOf(sym) · ไม่ตรงกับสกุลไม้ → floating/floatingPct null + เตือน
  //   · totals แยกสกุล ไม่แปลง · realized = ผลรวมกำไรที่รับรู้ · floating = ผลรวมลอยตัว
  //     แต่ถ้ามีสัญลักษณ์เปิดอยู่ที่ไม่รู้ราคา ผลรวมลอยตัวของสกุลนั้น = null (ผลรวมบางส่วนคือตัวเลขที่ผิด)
  //   · realized เรียงตามลำดับเวลาข้ามทุกสัญลักษณ์ · ไม่แก้ไข object ที่ส่งเข้ามา
  function fifo(trades, lastCloses) {
    var lt = liveTradeList(trades);
    var realized = [];
    var warnings = lt.warnings;
    var lotsBySym = {};
    var ccyBySym = {};
    var symbols = [];
    var i, j, sym, lots;

    for (i = 0; i < lt.list.length; i++) {
      var tr = lt.list[i];
      sym = tr.symbol;
      if (!Object.prototype.hasOwnProperty.call(lotsBySym, sym)) {
        lotsBySym[sym] = [];
        ccyBySym[sym] = tr.currency;
        symbols.push(sym);
      } else if (tr.currency !== ccyBySym[sym]) {
        warnings.push(sym + ": สกุลเงินไม่ตรงกับไม้ก่อนหน้า ไม่ได้นำมาคิด (ไม้ " + tr.date + ")");
        continue;
      }
      lots = lotsBySym[sym];
      if (tr.side === "buy") {
        lots.push({ tradeId: tr.id, price: tr.price, qty: tr.qty, remaining: tr.qty, fee: tr.fee, currency: tr.currency });
        continue;
      }
      var need = tr.qty;
      var matched = 0;
      var gross = 0;
      var basis = 0;
      var lotFees = 0;
      while (need > QTY_EPS && lots.length) {
        var lot = lots[0];
        var take = Math.min(need, lot.remaining);
        gross += (tr.price - lot.price) * take;
        basis += lot.price * take;
        lotFees += lot.fee * take / lot.qty;
        matched += take;
        need -= take;
        lot.remaining -= take;
        if (lot.remaining <= QTY_EPS) lots.shift();
      }
      var oversell = need > QTY_EPS;
      if (!oversell) matched = tr.qty;          // จับครบ → ใช้จำนวนที่บันทึก ไม่ใช่ผลบวกที่มีเศษทศนิยม
      if (matched <= QTY_EPS) matched = 0;
      var sellFee = oversell ? tr.fee * matched / tr.qty : tr.fee;   // ขายเกิน → ค่าธรรมเนียมขายเฉพาะส่วนที่จับได้
      var pnl = gross - sellFee - lotFees;
      realized.push({
        tradeId: tr.id,
        symbol: sym,
        date: tr.date,
        qty: tr.qty,
        matchedQty: matched,
        pnl: pnl,
        pnlPct: (matched > 0 && basis > 0) ? pnl * 100 / basis : null,
        currency: tr.currency,
        oversell: oversell
      });
      if (oversell) warnings.push(sym + ": ขายมากกว่าที่บันทึกซื้อไว้ (ไม้ " + tr.date + ")");
    }

    symbols.sort();
    var open = [];
    for (i = 0; i < symbols.length; i++) {
      sym = symbols[i];
      lots = lotsBySym[sym];
      if (!lots.length) continue;
      var qty = 0;
      var cost = 0;
      for (j = 0; j < lots.length; j++) {
        qty += lots[j].remaining;
        cost += lots[j].price * lots[j].remaining;
      }
      if (qty <= QTY_EPS) continue;
      var lc = lastCloseFor(lastCloses, sym);
      var posCcy = lots[0].currency;
      // ราคาล่าสุดมาจาก feed สกุลของตลาดเอง (BTC-USD / หุ้น US = USD · .BK = THB) เว้นแต่ entry ระบุสกุลมาเอง
      // สกุลไม่ตรงกับไม้ (เช่นซื้อ BTC เป็นบาท) → ไม่คิดกำไรลอยตัว (ห้ามลบข้ามสกุล สเปก §5.5) แต่ยังโชว์ราคาล่าสุด
      var priceCcy = lc.currency !== null ? lc.currency : currencyOf(sym);
      var ccyMismatch = lc.close !== null && priceCcy !== posCcy;
      if (ccyMismatch) warnings.push(sym + ": ราคาล่าสุดเป็น " + priceCcy + " แต่ไม้บันทึกเป็น " + posCcy + " จึงไม่คิดกำไรลอยตัว");
      var floating = (lc.close === null || ccyMismatch) ? null : lc.close * qty - cost;
      open.push({
        symbol: sym,
        qty: qty,
        avgCost: cost / qty,
        cost: cost,
        currency: posCcy,
        lastClose: lc.close,
        priceCurrency: priceCcy,
        lastDate: lc.date,
        lastBarClosed: lc.closed,
        floating: floating,
        floatingPct: (floating !== null && cost > 0) ? floating * 100 / cost : null
      });
    }

    var totals = {};
    var floatingUnknown = {};
    function bucket(ccy) {
      if (!Object.prototype.hasOwnProperty.call(totals, ccy)) totals[ccy] = { realized: 0, floating: 0 };
      return totals[ccy];
    }
    for (i = 0; i < realized.length; i++) bucket(realized[i].currency).realized += realized[i].pnl;
    for (i = 0; i < open.length; i++) {
      var b = bucket(open[i].currency);
      if (open[i].floating === null) floatingUnknown[open[i].currency] = true;
      else b.floating += open[i].floating;
    }
    for (var ccy in floatingUnknown) {
      if (Object.prototype.hasOwnProperty.call(floatingUnknown, ccy)) totals[ccy].floating = null;
    }

    return { realized: realized, open: open, totals: totals, warnings: warnings };
  }

  // ---------- ซื้อกลับ (สเปก §5.4 ย่อหน้าท้าย) ----------
  // entry ที่ action.kind === "sell" และ action.tradeIds มีไม้ขาย กับไม้ซื้อสัญลักษณ์เดียวกันที่ "หลังกว่า" ตาม (date, createdAt)
  //   · ซื้อวันเดียวกับที่ขาย นับเป็นซื้อกลับเฉพาะเมื่อ createdAt ใหม่กว่าไม้ขาย
  //   · ใช้ไม้ขายตัวแรกตามลำดับ แล้วไม้ซื้อตัวแรกที่อยู่หลังมันและสกุลเดียวกัน · ไม้ที่ลบ/ข้อมูลไม่ครบ/คนละสัญลักษณ์กับ entry ไม่นับ
  //   · diffPerUnit = buyPrice − sellPrice · diffPct = (buyPrice − sellPrice) × 100 / sellPrice (ขายราคา 0 → null)
  //   · ราคาไม้จริง ไม่ปรับ split (V1) · ไม่เข้าเงื่อนไข → null
  function buyBack(entry, trades) {
    var e = (entry && typeof entry === "object") ? entry : {};
    var action = (e.action && typeof e.action === "object") ? e.action : {};
    if (action.kind !== "sell") return null;
    var ids = Array.isArray(action.tradeIds) ? action.tradeIds : [];
    if (!ids.length) return null;
    var want = canonicalSymbol(e.symbol);
    var list = liveTradeList(trades).list;
    var linked = [];
    for (var i = 0; i < list.length; i++) {
      if (ids.indexOf(list[i].id) < 0) continue;
      if (want !== "" && list[i].symbol !== want) continue;
      linked.push(list[i]);
    }
    var sell = null;
    for (i = 0; i < linked.length; i++) {
      if (linked[i].side === "sell") { sell = linked[i]; break; }
    }
    if (sell === null) return null;
    var buy = null;
    for (i = 0; i < linked.length; i++) {
      // สกุลต้องตรงกับไม้ขาย (แก้ review-2): ขาย 110 USD เทียบซื้อ 3,700 THB ไม่ใช่ "ซื้อกลับแพงกว่า +3,263%"
      if (linked[i].side === "buy" && linked[i].symbol === sell.symbol && linked[i].currency === sell.currency && isAfter(linked[i], sell)) { buy = linked[i]; break; }
    }
    if (buy === null) return null;
    return {
      sellTradeId: sell.id,
      buyTradeId: buy.id,
      sellPrice: sell.price,
      buyPrice: buy.price,
      diffPerUnit: buy.price - sell.price,
      diffPct: pctChange(buy.price, sell.price)
    };
  }

  // ---------- เอกสาร (สเปก §5.1 · §6) — รวมตาม id · tombstone · รายการที่ยังอยู่ ----------
  // ตราประทับเวลา (updatedAt / deletedAt) เป็นสตริง ISO ที่หน้าเว็บส่งเข้ามา เอนจินไม่อ่านนาฬิกาเอง
  function emptyDoc() {
    return { v: VERSION, updatedAt: null, entries: [], trades: [] };
  }

  // ---------- กติกาเดียวกับเซิร์ฟเวอร์ (lib/journal-validation.js · สเปก §6) ----------
  // ฝั่งหน้าใช้ตรวจรายการใหม่ก่อน PUT — รายการเสียตัวเดียว (แม้เป็น tombstone) ทำให้เซิร์ฟเวอร์ปฏิเสธทั้ง doc ตลอดไป
  var MAX_DOC_BYTES = 900000;

  // itemProblems(item) → string[] · ไม่ใช่ plain object → ["not-object"] แล้วหยุด
  //   ไม่งั้นเรียงตามนี้: "id" (ไม่ใช่สตริงที่ไม่ว่าง) · "date" (ไม่ใช่ YYYY-MM-DD ที่เป็นวันจริง) · "symbol" (ไม่ใช่สตริง หรือว่างหลังตัดช่องว่าง)
  function itemProblems(item) {
    if (!item || typeof item !== "object" || Object.prototype.toString.call(item) !== "[object Object]") return ["not-object"];
    var out = [];
    if (typeof item.id !== "string" || item.id === "") out.push("id");
    if (!isYmd(item.date)) out.push("date");
    if (typeof item.symbol !== "string" || item.symbol.replace(/^\s+|\s+$/g, "") === "") out.push("symbol");
    return out;
  }

  // ขนาด UTF-8 (ไบต์) ของ JSON.stringify(doc) คิดแบบ ES5 — เท่ากับ Buffer.byteLength(..., "utf8") ของเซิร์ฟเวอร์
  //   < U+0080 = 1 · < U+0800 = 2 · surrogate pair (อีโมจิ) = 4 · อื่น ๆ (รวมไทย และ surrogate เดี่ยวที่กลายเป็น U+FFFD) = 3
  //   JSON ไม่ได้ (undefined / ฟังก์ชัน) → 0
  function docBytes(doc) {
    var s;
    try { s = JSON.stringify(doc); } catch (e) { return 0; }
    if (typeof s !== "string") return 0;
    var bytes = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) { bytes += 4; i++; }
        else bytes += 3;
      } else bytes += 3;
    }
    return bytes;
  }

  function isoStamp(v) {
    return (typeof v === "string" && v !== "") ? v : null;
  }

  // แก้ item ที่ส่งมาโดยตรงแล้วคืนตัวเดิม (หน้าเว็บถือ doc ไว้ในหน่วยความจำ) · item หรือตราประทับเพี้ยน → null ไม่แตะอะไร
  function touch(item, nowIso) {
    var stamp = isoStamp(nowIso);
    if (!item || typeof item !== "object" || stamp === null) return null;
    item.updatedAt = stamp;
    return item;
  }

  // tombstone (แก้ review-2): เหลือเฉพาะคีย์ที่ merge และเซิร์ฟเวอร์ต้องใช้ — id · date · symbol · createdAt · updatedAt · deletedAt
  //   · ลบเนื้อหาที่เหลือทิ้ง → ลบรายการแล้ว doc เล็กลงจริง (ไม่งั้นชนเพดาน MAX_DOC_BYTES แล้วลบเพื่อคืนพื้นที่ไม่ได้)
  //   · date / symbol ที่เซิร์ฟเวอร์จะปฏิเสธ (itemProblems) ถูกซ่อม: date → 10 ตัวแรกของตราประทับถ้าเป็นวันจริง ไม่งั้น "1970-01-01"
  //     symbol → "-" · ไม่งั้นรายการเสียที่ลบแล้วยังทำให้ทั้ง doc ถูกปฏิเสธตลอดไป (เซิร์ฟเวอร์ไม่ยกเว้น tombstone)
  //   · id แก้ไม่ได้ (เป็นตัวตน) — รายการที่ id ใช้ไม่ได้ mergeDocs ทิ้งอยู่แล้ว
  var TOMBSTONE_KEYS = ["id", "date", "symbol", "createdAt", "updatedAt", "deletedAt"];
  var TOMBSTONE_FALLBACK_DATE = "1970-01-01";
  var TOMBSTONE_FALLBACK_SYMBOL = "-";

  function tombstone(item, nowIso) {
    var stamp = isoStamp(nowIso);
    if (!item || typeof item !== "object" || stamp === null) return null;
    var k;
    var drop = [];
    for (k in item) {
      if (Object.prototype.hasOwnProperty.call(item, k) && TOMBSTONE_KEYS.indexOf(k) < 0) drop.push(k);
    }
    for (var i = 0; i < drop.length; i++) delete item[drop[i]];
    if (!isYmd(item.date)) item.date = isYmd(stamp.slice(0, 10)) ? stamp.slice(0, 10) : TOMBSTONE_FALLBACK_DATE;
    if (typeof item.symbol !== "string" || item.symbol.replace(/^\s+|\s+$/g, "") === "") item.symbol = TOMBSTONE_FALLBACK_SYMBOL;
    item.deletedAt = stamp;
    item.updatedAt = stamp;
    return item;
  }

  // รายการที่ยังอยู่ = object ที่ไม่มี deletedAt · คืน object ตัวเดิม (ไม่ก๊อป) ให้หน้าเว็บ touch ต่อได้
  function liveItems(list) {
    var out = [];
    var src = Array.isArray(list) ? list : [];
    for (var i = 0; i < src.length; i++) {
      var it = src[i];
      if (!it || typeof it !== "object") continue;
      if (it.deletedAt) continue;
      out.push(it);
    }
    return out;
  }

  function liveEntries(doc) {
    return liveItems(doc && typeof doc === "object" ? doc.entries : null);
  }

  function liveTrades(doc) {
    return liveItems(doc && typeof doc === "object" ? doc.trades : null);
  }

  function strOf(v) {
    return typeof v === "string" ? v : "";
  }

  function cmpStr(a, b) {
    return a < b ? -1 : (a > b ? 1 : 0);
  }

  // บันทึก: date ใหม่ก่อน แล้ว createdAt ใหม่ก่อน · id เป็นตัวตัดสินสุดท้ายให้ลำดับนิ่งทุกเครื่อง
  function entryOrder(a, b) {
    var c = cmpStr(strOf(b.date), strOf(a.date));
    if (c !== 0) return c;
    c = cmpStr(strOf(b.createdAt), strOf(a.createdAt));
    if (c !== 0) return c;
    return cmpStr(a.id, b.id);
  }

  // ไม้: date เก่าก่อน แล้ว createdAt เก่าก่อน (ลำดับเก็บใน doc · fifo ไล่เองอีกชั้นโดยให้ซื้อก่อนขายในวันเดียวกัน)
  function tradeDocOrder(a, b) {
    var c = cmpStr(strOf(a.date), strOf(b.date));
    if (c !== 0) return c;
    c = cmpStr(strOf(a.createdAt), strOf(b.createdAt));
    if (c !== 0) return c;
    return cmpStr(a.id, b.id);
  }

  // รวมรายการสองชุดตาม id (สเปก §6): ซ้ำ → updatedAt ใหม่กว่าชนะ (เทียบสตริง ISO) · เท่ากัน → ของชุดหลัง (b)
  //   · tombstone ก็เป็นรายการหนึ่ง ชนะเมื่อใหม่กว่า และไม่ถูกทิ้ง (เครื่องอื่นจะได้ไม่ชุบชีวิตกลับมา)
  //   · ไม่มี updatedAt = "" แพ้ทุกตราประทับ · รายการที่ไม่ใช่ object หรือไม่มี id สตริง รวมตาม id ไม่ได้ → ทิ้ง (เซิร์ฟเวอร์ก็ปฏิเสธอยู่แล้ว)
  //   · คืน object ตัวเดิมของฝั่งที่ชนะ ไม่ก๊อป ไม่แก้ชุดที่ส่งมา
  function mergeItems(la, lb, order) {
    var byId = {};
    var ids = [];
    function take(list) {
      var src = Array.isArray(list) ? list : [];
      for (var i = 0; i < src.length; i++) {
        var it = src[i];
        if (!it || typeof it !== "object") continue;
        if (typeof it.id !== "string" || it.id === "") continue;
        if (!Object.prototype.hasOwnProperty.call(byId, it.id)) {
          ids.push(it.id);
          byId[it.id] = it;
          continue;
        }
        if (strOf(it.updatedAt) >= strOf(byId[it.id].updatedAt)) byId[it.id] = it;
      }
    }
    take(la);
    take(lb);
    var out = [];
    for (var i = 0; i < ids.length; i++) out.push(byId[ids[i]]);
    out.sort(order);
    return out;
  }

  // mergeDocs(a, b) → doc ใหม่ · v = VERSION เสมอ · updatedAt = ตราประทับระดับ doc ที่มากกว่า (ไม่มองของรายการ)
  function mergeDocs(a, b) {
    var da = (a && typeof a === "object") ? a : {};
    var db = (b && typeof b === "object") ? b : {};
    var ua = isoStamp(da.updatedAt);
    var ub = isoStamp(db.updatedAt);
    var updatedAt;
    if (ua === null) updatedAt = ub;
    else if (ub === null) updatedAt = ua;
    else updatedAt = ub >= ua ? ub : ua;
    return {
      v: VERSION,
      updatedAt: updatedAt,
      entries: mergeItems(da.entries, db.entries, entryOrder),
      trades: mergeItems(da.trades, db.trades, tradeDocOrder)
    };
  }

  // ---------- สถิติ (สเปก §5.6) — นับเฉพาะที่ scored ที่ช่วงของตัวเอง · n < MIN_STAT_N ไม่มีค่าเฉลี่ย ----------
  // ต่อกลุ่ม: n · scoredN/goodN/avgPct = ผลของ action · rightN/wrongN/judgedN = คาดถูก/ผิด (judged = ถูก + ผิด + flat)
  function statBucket() {
    return { n: 0, scoredN: 0, goodN: 0, sum: 0, rightN: 0, wrongN: 0, judgedN: 0 };
  }

  // enough = ประตู n ของผลของ action (scoredN) · predEnough = ประตู n ของ "สัดส่วนคาดถูก" rightN/judgedN (judgedN) — แยกกัน (แก้ review-2)
  //   (hold ที่คาดทิศไว้มี judgedN แต่ไม่มี scoredN · ซื้อที่ "ไม่แน่ใจ" มี scoredN แต่ไม่มี judgedN)
  function finishStat(b) {
    var enough = b.scoredN >= MIN_STAT_N;
    return {
      n: b.n, scoredN: b.scoredN, goodN: b.goodN, avgPct: enough ? b.sum / b.scoredN : null, enough: enough,
      rightN: b.rightN, wrongN: b.wrongN, judgedN: b.judgedN, predEnough: b.judgedN >= MIN_STAT_N
    };
  }

  // ช่วงของตัวเอง (view.horizonDays) ที่ scored แล้ว → object ช่วงนั้น · ไม่งั้น null
  function ownScoredHorizon(entry, outcome) {
    if (!outcome || typeof outcome !== "object") return null;
    var view = (entry.view && typeof entry.view === "object") ? entry.view : {};
    var hDays = toNum(view.horizonDays);
    if (hDays === null) return null;
    var hz = (outcome.horizons && typeof outcome.horizons === "object") ? outcome.horizons : null;
    if (!hz || !Object.prototype.hasOwnProperty.call(hz, String(hDays))) return null;
    var H = hz[String(hDays)];
    if (!H || typeof H !== "object" || H.status !== "scored") return null;
    return H;
  }

  // คาดการณ์ที่นับได้: ช่วงของตัวเอง scored และ outcome.predicted เป็น right|wrong|flat → ค่านั้น · ไม่งั้น null
  function predictionOf(entry, outcome) {
    if (ownScoredHorizon(entry, outcome) === null) return null;
    var p = outcome.predicted;
    return (p === "right" || p === "wrong" || p === "flat") ? p : null;
  }

  // ส่วนที่นับได้ของรายการหนึ่ง: ช่วงของตัวเอง (view.horizonDays) ต้อง scored และ actionResult เป็น good|bad|flat
  //   dirPct = pct ในทิศของการกระทำ (ขาย = −pct · ซื้อ = pct) · ไม่เข้าเงื่อนไข → null (นับ n แต่ไม่นับ scored)
  function scoredSlice(entry, outcome) {
    var H = ownScoredHorizon(entry, outcome);
    if (H === null) return null;
    var action = (entry.action && typeof entry.action === "object") ? entry.action : {};
    var res = outcome.actionResult;
    if (res !== "good" && res !== "bad" && res !== "flat") return null;
    var pct = toNum(H.pct);
    if (pct === null) return null;
    return { good: res === "good", dirPct: action.kind === "sell" ? -pct : pct };
  }

  function addToBucket(b, slice, pred) {
    b.n++;
    if (pred !== null) {
      b.judgedN++;
      if (pred === "right") b.rightN++;
      else if (pred === "wrong") b.wrongN++;
    }
    if (!slice) return;
    b.scoredN++;
    if (slice.good) b.goodN++;
    b.sum += slice.dirPct;
  }

  // stats(entries, outcomeById) → { byCompliance: { "per-rule", "against" }, byFeeling: { key → S }, byPrediction }
  //   · byCompliance มีสองคีย์นี้เสมอ · compliance n/a / unknown ไม่เข้า
  //   · byFeeling มีทุกอารมณ์ใน FEELINGS เสมอ (ศูนย์ได้) · คีย์อื่นที่พบในบันทึกก็ต่อท้าย · ติ๊กซ้ำในรายการเดียวนับครั้งเดียว
  //   · byPrediction นับ outcome.predicted right / wrong / flat (ช่วงของตัวเอง scored) · judged = ผลรวม · enough = judged >= MIN_STAT_N
  //     unjudged = ช่วงของตัวเอง scored แต่ predicted "n/a" (คาดว่า "ไม่แน่ใจ") = "ไม่ตัดสิน" ของสเปก §5.6 · ไม่รวมใน judged
  //   · ทุกกลุ่มมี predEnough = judgedN >= MIN_STAT_N (หน้าโชว์สัดส่วนคาดถูกเมื่อ predEnough เท่านั้น)
  //   · ทุกกลุ่มมี rightN/wrongN/judgedN (คาดถูก/ผิด เฉพาะช่วงของตัวเองที่ scored) — "สัดส่วนคาดถูก" = rightN / judgedN
  //   · รายการที่มี deletedAt ไม่นับเลย (กันหน้าส่ง tombstone มาโดยไม่ตั้งใจ)
  function stats(entries, outcomeById) {
    var list = Array.isArray(entries) ? entries : [];
    var byId = (outcomeById && typeof outcomeById === "object") ? outcomeById : {};
    var comp = { "per-rule": statBucket(), "against": statBucket() };
    var feel = {};
    var feelKeys = [];
    var pred = { right: 0, wrong: 0, flat: 0, unjudged: 0 };
    var i, j;
    for (i = 0; i < FEELINGS.length; i++) {
      feel[FEELINGS[i].key] = statBucket();
      feelKeys.push(FEELINGS[i].key);
    }
    for (i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || typeof e !== "object" || e.deletedAt) continue;
      var o = (typeof e.id === "string" && Object.prototype.hasOwnProperty.call(byId, e.id)) ? byId[e.id] : null;
      if (!o || typeof o !== "object") o = null;
      var slice = scoredSlice(e, o);
      var itemPred = predictionOf(e, o);

      var verdict = (e.verdict && typeof e.verdict === "object") ? e.verdict : {};
      if (verdict.compliance === "per-rule" || verdict.compliance === "against") addToBucket(comp[verdict.compliance], slice, itemPred);

      var ctx = (e.context && typeof e.context === "object") ? e.context : {};
      var feelings = Array.isArray(ctx.feelings) ? ctx.feelings : [];
      var seen = [];
      for (j = 0; j < feelings.length; j++) {
        var k = feelings[j];
        if (typeof k !== "string" || k === "" || seen.indexOf(k) >= 0) continue;
        seen.push(k);
        if (!Object.prototype.hasOwnProperty.call(feel, k)) {
          feel[k] = statBucket();
          feelKeys.push(k);
        }
        addToBucket(feel[k], slice, itemPred);
      }

      if (itemPred !== null) pred[itemPred]++;
      else if (o !== null && o.predicted === "n/a" && ownScoredHorizon(e, o) !== null) pred.unjudged++;   // ถึงเวลาแล้วแต่ไม่ได้คาดทิศ = "ไม่ตัดสิน"
    }

    var byFeeling = {};
    for (i = 0; i < feelKeys.length; i++) byFeeling[feelKeys[i]] = finishStat(feel[feelKeys[i]]);
    var judged = pred.right + pred.wrong + pred.flat;
    return {
      byCompliance: { "per-rule": finishStat(comp["per-rule"]), "against": finishStat(comp.against) },
      byFeeling: byFeeling,
      byPrediction: { right: pred.right, wrong: pred.wrong, flat: pred.flat, judged: judged, unjudged: pred.unjudged, enough: judged >= MIN_STAT_N }
    };
  }

  // ---------- ส่งออก ----------
  var DecisionJournal = {
    VERSION: VERSION,
    M7C_MODEL: M7C_MODEL,
    M7C_VERSION: M7C_VERSION,
    M8_MODEL: M8_MODEL,
    M8_VERSION: M8_VERSION,
    HORIZONS: HORIZONS,
    FLAT_BAND_PCT: FLAT_BAND_PCT,
    MIN_STAT_N: MIN_STAT_N,
    MAX_STALE_DAYS: MAX_STALE_DAYS,
    MAX_GAP_DAYS: MAX_GAP_DAYS,
    BASIS_TOLERANCE_PCT: BASIS_TOLERANCE_PCT,
    EPS_PCT: EPS_PCT,
    MIN_SMA_BARS: MIN_SMA_BARS,
    QTY_EPS: QTY_EPS,
    FEELINGS: FEELINGS,
    ACTIONS: ACTIONS,
    DIRECTIONS: DIRECTIONS,

    isYmd: isYmd,
    ymdAdd: ymdAdd,
    daysBetween: daysBetween,
    canonicalSymbol: canonicalSymbol,
    providerSymbol: providerSymbol,
    marketOf: marketOf,
    currencyOf: currencyOf,
    closedBarCutoff: closedBarCutoff,
    newId: newId,
    asOfBars: asOfBars,
    refDateOf: refDateOf,
    judge7C: judge7C,
    verdict7C: verdict7C,
    judge8: judge8,
    verdict8: verdict8,
    actualAt: actualAt,
    outcomes: outcomes,
    reviewDue: reviewDue,
    fifo: fifo,
    buyBack: buyBack,
    emptyDoc: emptyDoc,
    MAX_DOC_BYTES: MAX_DOC_BYTES,
    itemProblems: itemProblems,
    docBytes: docBytes,
    mergeDocs: mergeDocs,
    touch: touch,
    tombstone: tombstone,
    liveEntries: liveEntries,
    liveTrades: liveTrades,
    stats: stats,

    _internal: {
      parseNow: parseNow,
      toNum: toNum,
      usableBars: usableBars,
      pctChange: pctChange,
      judgePrediction: judgePrediction,
      judgeAction: judgeAction,
      normalizeTrade: normalizeTrade,
      tradeOrder: tradeOrder,
      liveTradeList: liveTradeList,
      mergeItems: mergeItems,
      scoredSlice: scoredSlice
    }
  };

  if (typeof window !== "undefined") window.DecisionJournal = DecisionJournal;
  if (typeof module !== "undefined" && module.exports) module.exports = DecisionJournal;
})();
