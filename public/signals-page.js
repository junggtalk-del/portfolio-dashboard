(function (root) {
  "use strict";
  // ============================================================
  // /signals — Model 7C signals on a phone (2026-12-17 · round eight)
  // spec: docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md §2
  //
  // The user: "ทำหน้าเฉพาะที่ให้เปิดบน mobile แล้วเห็นสัญญาณเลย" · chose: the phone scans for itself, with the computer's
  // settings copied to the server (?doc=sdt, system-trading-store.js publishConfig).
  //
  // Opening the page:
  //   1. draws at once from what this phone kept: the settings copy (sdtRemoteConfig_v1), the last scan (sdt_scan_v1)
  //      and the last good AI Portfolio Manager read (sdt_pm_v1) — the engine runs on them
  //   2. meanwhile reads the copy (GET ?doc=sdt) and AI Portfolio Manager (its two GETs, read only)
  //   3. scans again (/api/ohlc per ticker) only when SystemTradingStore.needsScan says so: no scan kept, one fetched
  //      before the newest final close could exist (00:00 UTC after each weekday = 07:00 Thai), or the copy watches a
  //      ticker the scan lacks · "สแกนใหม่" forces it · the scan is kept (sdt_scan_v1, the slot the full page reads back)
  //      only when it covers every ticker this browser's own settings watch (2026-12-18)
  //   4. draws the signals and writes the alerts (sdtAlerts_v1), so /home and the menu badge on this phone agree — not
  //      when this browser keeps settings of its own that differ from the set used here (2026-12-18: a note says so)
  //   5. brought back on screen (a home-screen app resumes without a reload): draws again — the day count moves with the
  //      clock — reads the copy again, and scans when needsScan says so (independent review, round eight)
  // The settings: the copy on the server → the copy kept on this phone → Model 7C's defaults (a yellow note says so).
  // Holdings: AI Portfolio Manager's (this read, else the last good one) when the copy says so — with neither, NO list:
  // judged on empty holdings every SELL / REDUCE of a stock held would vanish (the background scan's rule) — or the
  // copy's own holdings when they are typed by hand.
  // Shown: SELL → REDUCE 50% → BUY → เติมกลับ, each with day N of 3, the weights (held now → target) and the close in
  // dollars. No baht, no share counts: the Privacy Lock has nothing to hide here and is not loaded. Nothing is written
  // to the server. window.SignalsPage. ES5.
  // 2026-12-18 — บันทึกว่าไม่ทำ: a signal the user chose not to act on (an entry the full page wrote in Decision Journal) has
  // no card here — a quiet line names it. Decision Journal is read on open and when brought back on screen (GET only:
  // SystemTradingStore.refreshSkips) · unreadable → the list kept on this phone stands. Undone only on the full page.
  // 2026-12-26 — the Dip rule (the user: grade A / B only, −35% or more from the 1-year high, 4% a dip, armed once it closes
  // above SMA 200, sold whole once back at or under it): ซื้อ Dip / ขาย Dip cards — ขาย Dip with the sells, ซื้อ Dip last (the
  // dip takes the cash left last). The dips bought are read from the journal's trades by the same refreshSkips (the
  // ledger, loaded by signals.html) and kept on this phone (sdtDips_v1) · measured in what is held (the copy has no baht).
  // ============================================================
  var BKK_MS = 7 * 3600e3;
  var ORDER = ["SELL", "REDUCE", "DIPSELL", "BUY", "TOPUP", "DIP"];
  var LABEL = { SELL: "SELL", REDUCE: "REDUCE 50%", BUY: "BUY", TOPUP: "เติมกลับ", DIP: "ซื้อ Dip", DIPSELL: "ขาย Dip" };
  var SKIP_DOES = { SELL: "ถือต่อ", REDUCE: "ถือต่อ", TOPUP: "ไม่เติม", BUY: "ไม่ซื้อ", DIP: "ไม่ซื้อ Dip", DIPSELL: "ถือไม้ Dip ต่อ" };
  var KIND_CLASS = { SELL: "sell", REDUCE: "reduce", BUY: "buy", TOPUP: "topup", DIP: "dip", DIPSELL: "dipsell" };
  var MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

  function ST() { return root.SystemTrading; }
  function S() { return root.SystemTradingStore; }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function isObj(v) { return !!v && typeof v === "object"; }
  function dayText(ymd) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || "")); return m ? Number(m[3]) + " " + MONTHS[Number(m[2]) - 1] : ""; }
  function stampText(ms) {
    if (!(typeof ms === "number" && isFinite(ms) && ms > 0)) return "";
    var d = new Date(ms + BKK_MS), hh = d.getUTCHours(), mm = d.getUTCMinutes();
    return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm + " น.";
  }
  function pct(v) { return typeof v === "number" && isFinite(v) ? String(Math.round(v * 100) / 100) + "%" : "—"; }
  function usd(v) { return typeof v === "number" && isFinite(v) ? "$" + v.toFixed(2) : "—"; }
  function signedPct(v) { return typeof v === "number" && isFinite(v) ? (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2) + "%" : "—"; }
  function dots(n, total) { var s = ""; for (var i = 1; i <= total; i++) s += i <= n ? "●" : "○"; return s; }
  function has(r, note) { return !!r && Array.isArray(r.notes) && r.notes.indexOf(note) >= 0; }

  // ---------------------------------------------------------------- the model (pure: the state in, what to draw out)
  // st: { cfg, cfgState, cfgError, rec, pm, scanning, scanError, skips } · now (ms)
  // cfgState: "kept" / "default" while the copy is being read · then "remote" · "none" (the server has none) ·
  // "error-kept" / "error-default" (it could not be read) · skips = the signals the user chose not to act on
  function modelOf(st, now) {
    var cfg = st.cfg, rec = st.rec, pm = st.pm || { state: "idle" }, notes = [], skips = Array.isArray(st.skips) ? st.skips : [];
    var m = { list: null, skipped: [], scanning: !!st.scanning, scannedAt: rec ? rec.scannedAt : null, asOf: null, watchedN: cfg ? cfg.tickers.length : 0, heldN: 0, notes: notes,
      block: null, waiting: null };
    if (st.cfgState === "none" || st.cfgState === "error-default") {
      notes.push({ tone: "warn", text: "ใช้ค่าตั้งมาตรฐาน (Model 7C 19 ตัว · เป้า 15 / 8 / 5) — ยังไม่มีค่าตั้งจากคอม: ถ้าเคยแก้ค่าตั้งไว้ เปิดหน้า System Daily Trading บนคอมเครื่องนั้นหนึ่งครั้งเพื่อส่งขึ้นมา" +
        (st.cfgState === "error-default" && st.cfgError ? " · อ่านค่าตั้งไม่ได้: " + st.cfgError : "") });
    } else if (st.cfgState === "error-kept") {
      notes.push({ tone: "quiet", text: "อ่านค่าตั้งล่าสุดไม่ได้" + (st.cfgError ? " (" + st.cfgError + ")" : "") + " — ใช้ชุดที่จำไว้ในเครื่องนี้" });
    }
    // 2026-12-18 (the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ"): this browser keeps settings of its own —
    // the full page judges with them — and they differ from the set used here. Said in words; the user picks on the full
    // page (its two-sets card). Meanwhile no alerts are written from here (keepAlerts): /home and the menu keep the full
    // page's, the set this browser's own page judged with.
    var split = st.own && cfg ? S().conflictOf(st.own, cfg) : null;
    m.split = !!split;
    if (split) {
      var diff = [];
      if (split.onlyHere.length) diff.push("หน้าเต็มมี " + split.onlyHere.join(", ") + " · ชุดนี้ไม่มี");
      if (split.onlyThere.length) diff.push("ชุดนี้มี " + split.onlyThere.join(", ") + " · หน้าเต็มไม่มี");
      if (split.other) diff.push(diff.length ? "ค่าอื่นก็ต่างกันด้วย" : "รายชื่อหุ้นตรงกัน แต่ค่าอื่นต่างกัน (เกรด · หุ้นที่ถือ · น้ำหนัก · ที่มาของหุ้นที่ถือ)");
      notes.push({ tone: "warn", text: "หน้าเต็มในเครื่องนี้ใช้ค่าตั้งอีกชุด (" + diff.join(" · ") + ") — สัญญาณสองหน้าจึงไม่ตรงกัน: เปิดหน้าเต็มเพื่อเลือกชุดที่จะใช้ · " +
        "ระหว่างนี้หน้านี้ไม่ส่งแจ้งเตือนไปหน้า Home" });
    }
    if (!rec) {
      if (st.scanning) m.waiting = "กำลังสแกนครั้งแรก… (ราว 5–10 วินาที)";
      else if (st.scanError) m.block = { text: st.scanError + " — ลองใหม่อีกครั้ง", retry: true };
      else m.waiting = "กำลังเตรียมข้อมูล…";
      return m;
    }
    // 2026-12-18: the coins need no holdings and no settings — worked out before anything about the stocks can stop
    m.crypto = coinsOf(rec, now);
    var usePm = cfg.source === "pm";
    if (usePm && !(pm.state === "ok" && pm.view)) {
      if (pm.state === "error") m.block = { text: "อ่านหุ้นที่ถือจาก AI Portfolio Manager ไม่ได้ (" + (pm.error || "ไม่ทราบสาเหตุ") + ") — ยังบอกสัญญาณไม่ได้: ถ้าคิดโดยไม่รู้ว่าถืออะไร สัญญาณขาย / REDUCE จะหายไปหมด", retry: true };
      else m.waiting = "กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…";
      return m;
    }
    if (usePm && pm.kept && pm.error) notes.push({ tone: "quiet", text: "อ่าน AI Portfolio Manager ไม่ได้ (" + pm.error + ") — ใช้หุ้นที่ถือจากครั้งก่อน" + (pm.at ? " (" + stampText(pm.at) + ")" : "") });
    var E = ST(), held = S().heldOf(cfg, usePm ? pm : null);
    var dp = S().dipsFor(cfg, held, rec, usePm ? pm : null);   // 2026-12-26: the dips bought (sdtDips_v1), in % of what is held
    var res = E.scan({ series: rec.series, holdings: held.holdings, weights: held.weights, outside: held.outsidePct, capital: null, now: rec.scanAt, watchlist: S().watchlistOf(cfg),
      dips: dp.dips, dipExits: dp.dipExits, soldOut: dp.soldOut });
    var rows = {};
    res.rows.forEach(function (r) { rows[r.ticker] = r; });
    var live = E.alertsOf(res).filter(function (a) { return E.alertDayOf(a, now) != null; });
    live = live.map(function (a, i) { return { a: a, i: i }; }).sort(function (x, y) { return ORDER.indexOf(x.a.kind) - ORDER.indexOf(y.a.kind) || x.i - y.i; }).map(function (x) { return x.a; });
    // set aside (บันทึกว่าไม่ทำ): named in a quiet line, with what was decided and why — not a card
    live = live.filter(function (a) {
      var hit = skips.filter(function (s) { return S().isSkipped(a, [s]); });
      if (hit.length) m.skipped.push({ kind: a.kind, ticker: a.ticker, why: hit.map(function (s) { return s.why; }).filter(function (w) { return !!w; }).join(" · ") });
      return !hit.length;
    });
    m.list = live.map(function (a) {
      var r = rows[a.ticker] || {}, dip = a.kind === "DIP" || a.kind === "DIPSELL" ? (isObj(r.dip) ? r.dip : {}) : null;
      return { kind: a.kind, ticker: a.ticker, grade: a.grade, day: E.alertDayOf(a, now), total: E.ALERT_DAYS, since: a.since, close: r.close, date: r.date,
        cur: r.currentWeight, target: r.weight, unconfirmed: !!a.unconfirmed, stale: has(r, "stale"), partial: dip ? dip.partial === true : has(r, "partial"),
        // a SELL that leaves a dip not armed (the full page's keepsDip): sells the part that is not the dip — target = the dip
        keep: a.kind === "SELL" && isObj(r.dip) && r.dip.open === true && r.dip.action === "HOLD" && r.weight > 0,
        // the dip's own part: ซื้อ Dip = the weight it buys · ขาย Dip = the weight of the tranche it sells
        dipW: dip ? (a.kind === "DIP" ? dip.deltaWeight : dip.weight) : null, draw: r.drawPct };
    });
    m.res = res;
    m.asOf = res.asOf;
    m.heldN = held.holdings.length;
    var failed = (rec.failed || []).filter(function (tk) { return cfg.tickers.indexOf(tk) >= 0; });
    var missing = cfg.tickers.filter(function (tk) { return !rec.series || !rec.series[tk]; }).filter(function (tk) { return failed.indexOf(tk) < 0; });
    if (failed.length || missing.length) notes.push({ tone: "quiet", text: "ดึงราคาไม่ได้: " + failed.concat(missing).join(", ") + " — ตัวนี้ยังไม่ถูกตัดสิน" });
    if (st.scanError) notes.push({ tone: "quiet", text: st.scanError + " — แสดงผลสแกนครั้งก่อน" });
    return m;
  }

  // ---------------------------------------------------------------- BTC + ETH (2026-12-18 · system-trading-crypto.js)
  // The user: "ต้องการให้มีสัญาณ model7C กับ BTCUSD กับ ETHUSD ด้วย" — picked: signal only (no %, no money) · the coin's
  // own daily bars, every day. A section under the stocks: each coin's zone, what it means held and not held, its close,
  // since when · day N of 3 (calendar days) while it is an alert. Not loaded (no module) → no section.
  // → null (no module) · { rows: null } (no coins in the scan yet) · { asOf, rows: [{ ticker, label, zone, close, date,
  //   since, day, total, stale, note }], failed: [labels] }
  var COIN_DO = {
    SELL: [["ถ้าถืออยู่", "ขายทั้งหมด"], ["ถ้ายังไม่ถือ", "รอ"]],
    REDUCE: [["ถ้าถืออยู่", "ลดให้เหลือครึ่งหนึ่ง"], ["ถ้ายังไม่ถือ", "รอ"]],
    BUY: [["ถ้ายังไม่ถือ", "ซื้อ"], ["ถ้าเคยลดไว้", "เติมกลับ"], ["ถ้าถือเต็มแล้ว", "ถือต่อ"]],
    HOLD: [["ถ้าถืออยู่", "ถือต่อ"], ["ถ้ายังไม่ถือ", "ยังไม่เข้าใหม่"]]
  };
  var COIN_LABEL = { SELL: "SELL", REDUCE: "REDUCE 50%", BUY: "BUY", HOLD: "HOLD" };
  var COIN_CLASS = { SELL: "sell", REDUCE: "reduce", BUY: "buy", HOLD: "hold" };
  function coinsOf(rec, now) {
    var C = root.SystemTradingCrypto;
    if (!C) return null;
    var res = S().cryptoResult(rec);
    if (!res) return { rows: null };
    var E = ST(), live = {}, labelOf = {};
    C.alertsOf(res).forEach(function (a) { var d = E.alertDayOf(a, now); if (d != null) live[a.ticker] = d; });
    C.COINS.forEach(function (k) { labelOf[k.ticker] = k.label; });
    return { asOf: res.asOf, total: E.ALERT_DAYS, failed: (rec.crypto.failed || []).map(function (tk) { return labelOf[tk] || tk; }), cached: rec.crypto.cached === true,
      rows: res.rows.map(function (r) {
        return { ticker: r.ticker, label: r.label, zone: r.zone, close: r.close, date: r.date, since: r.since, day: live[r.ticker] || null, stale: r.stale, expected: r.expected, note: r.note, bars: r.bars };
      }) };
  }
  function coinHtml(r, total) {
    var cls = r.zone ? COIN_CLASS[r.zone] : "none";
    var kind = r.zone ? COIN_LABEL[r.zone] : r.note === "no-sma200" ? "สัญญาณไม่ครบ" : "ไม่มีข้อมูล";
    var day = r.day == null ? "" : '<span class="sg-days" aria-label="วันที่ ' + r.day + " จาก " + total + '">' + dots(r.day, total) + '</span><span class="sg-day">วันที่ ' + r.day + "/" + total + "</span>";
    var what = r.zone ? COIN_DO[r.zone].map(function (d) { return d[0] + ": " + d[1]; }).join(" · ")
      : r.note === "no-sma200" ? "มีราคาปิด " + r.bars + " วัน ยังไม่ถึง 200 วัน — ยังไม่ตัดสิน" : "ไม่มีข้อมูลราคา";
    var meta = [];
    if (r.close != null) meta.push("ราคาปิด " + usd(r.close) + (r.date ? " (" + dayText(r.date) + ")" : ""));
    if (r.since) meta.push("ตั้งแต่ " + dayText(r.since));
    if (r.stale && r.date) meta.push('<span class="sg-flag">ยังไม่มีราคาปิด ' + esc(dayText(r.expected)) + "</span>");
    return '<div class="sg-cx sg-k-' + cls + '" data-coin="' + esc(r.ticker) + '">' +
      '<p class="sg-sig-top"><span class="sg-kind">' + esc(kind) + "</span>" + day + "</p>" +
      '<p class="sg-sig-name"><b class="sg-tk">' + esc(r.label) + '</b><span class="sg-grade">คริปโต</span></p>' +
      '<p class="sg-what">' + esc(what) + "</p>" +
      (meta.length ? '<p class="sg-meta">' + meta.map(function (x) { return x.charAt(0) === "<" ? x : esc(x); }).join(" · ") + "</p>" : "") + "</div>";
  }
  function coinAlive(c) { return !!c && Array.isArray(c.rows) && c.rows.some(function (r) { return r.day != null; }); }
  function coinsHtml(c) {
    if (!c) return "";
    var head = '<h2 class="sg-cx-h">คริปโต · BTC · ETH</h2><p class="sg-cx-sub">สัญญาณอย่างเดียว ไม่คิดเงิน · นับแท่งทุกวัน' + (c.asOf ? " · ราคาปิด " + esc(dayText(c.asOf)) + " (UTC)" : "") + "</p>";
    var body = !Array.isArray(c.rows) ? '<p class="sg-note sg-note-quiet">ยังไม่มีราคา BTC / ETH ในเครื่องนี้ — กดสแกนใหม่</p>'
      : c.rows.map(function (r) { return coinHtml(r, c.total); }).join("") +
        (c.failed && c.failed.length ? '<p class="sg-note sg-note-quiet">ดึงราคา ' + esc(c.failed.join(", ")) + " รอบนี้ไม่ได้ — ใช้ราคาที่จำไว้ (ถ้ามี)</p>" : "") +
        // 2026-12-23 (review bug 2): the full page warned of the server's backup copy; this page did not
        (c.cached ? '<p class="sg-note sg-note-quiet">บางตัวใช้ข้อมูลสำรองของเซิร์ฟเวอร์ — วันที่ของราคาอาจเก่ากว่าปกติ</p>' : "");
    return '<section class="sg-crypto gc-card gc-neutral" aria-label="สัญญาณ Model 7C ของคริปโต">' + head + body + "</section>";
  }

  // ---------------------------------------------------------------- drawing
  function whatOf(s) {
    if (s.kind === "SELL" && s.keep) return "ขายส่วนที่ไม่ใช่ไม้ Dip · ถืออยู่ " + pct(s.cur) + " → เหลือไม้ Dip " + pct(s.target);
    if (s.kind === "SELL") return "ขายทั้งหมด" + (s.cur > 0 ? " · ถืออยู่ " + pct(s.cur) : "");
    if (s.kind === "REDUCE") return "ถืออยู่ " + pct(s.cur) + " → ลดเหลือ " + pct(s.target);
    if (s.kind === "TOPUP") return "ถืออยู่ " + pct(s.cur) + " → เติมกลับถึง " + pct(s.target);
    if (s.kind === "DIP") return "ซื้อไม้ Dip " + pct(s.dipW) + " · ลงจาก High 1 ปี " + signedPct(s.draw) + (s.partial ? " (เงินที่เหลือได้เท่านี้)" : "");
    if (s.kind === "DIPSELL") return "ขายไม้ Dip ทั้งหมด · ไม้ Dip " + pct(s.dipW) + (s.cur > s.dipW ? " จากที่ถือ " + pct(s.cur) + " — ที่เหลือถือต่อ" : "");
    return "ซื้อถึง " + pct(s.target) + (s.partial ? " (เงินที่เหลือได้เท่านี้)" : "");
  }
  function cardHtml(s) {
    var day = s.day == null ? "" : '<span class="sg-days" aria-label="วันที่ ' + s.day + " จาก " + s.total + '">' + dots(s.day, s.total) + '</span><span class="sg-day">วันที่ ' + s.day + "/" + s.total + "</span>";
    var meta = ["ราคาปิด " + usd(s.close) + (s.date ? " (" + dayText(s.date) + ")" : "")];
    if (s.since) meta.push("เงื่อนไขครบตั้งแต่ " + dayText(s.since));
    if (s.unconfirmed) meta.push('<span class="sg-flag">รอยืนยัน</span>');
    if (s.stale) meta.push('<span class="sg-flag">ราคาเก่า</span>');
    return '<article class="sg-sig sg-k-' + (KIND_CLASS[s.kind] || "buy") + '" data-tk="' + esc(s.ticker) + '">' +
      '<div class="sg-sig-top"><span class="sg-kind">' + esc(LABEL[s.kind] || s.kind) + "</span>" + day + "</div>" +
      '<div class="sg-sig-name"><b class="sg-tk">' + esc(s.ticker) + '</b><span class="sg-grade">Grade ' + esc(s.grade) + "</span></div>" +
      '<p class="sg-what">' + esc(whatOf(s)) + "</p>" +
      '<p class="sg-meta">' + meta.map(function (x) { return x.charAt(0) === "<" ? x : esc(x); }).join(" · ") + "</p></article>";
  }
  function html(m) {
    m = isObj(m) ? m : {};
    var skipped = Array.isArray(m.skipped) ? m.skipped : [];
    var status = m.scanning ? "กำลังสแกนราคาล่าสุด…" : m.scannedAt ? (m.asOf ? "ราคาปิด " + dayText(m.asOf) + " · " : "") + "สแกน " + stampText(m.scannedAt) : "ยังไม่มีผลสแกนในเครื่องนี้";
    var top = '<header class="sg-top"><div class="sg-head"><h1 class="sg-title">สัญญาณ Model 7C</h1><p class="sg-status" role="status" aria-live="polite">' + esc(status) + "</p></div>" +
      '<button class="sg-scan" type="button" data-sg="scan"' + (m.scanning ? " disabled" : "") + ">" + (m.scanning ? "กำลังสแกน…" : "สแกนใหม่") + "</button></header>";
    var notes = (m.notes || []).map(function (n) { return '<p class="sg-note sg-note-' + (n.tone === "warn" ? "warn" : "quiet") + '">' + esc(n.text) + "</p>"; }).join("");
    var body;
    if (m.block) body = '<section class="sg-block gc-card gc-danger"><p>' + esc(m.block.text) + "</p>" + (m.block.retry ? '<button class="sg-retry" type="button" data-sg="retry">ลองใหม่</button>' : "") + "</section>";
    else if (!Array.isArray(m.list)) body = '<section class="sg-wait gc-card gc-neutral"><p>' + esc(m.waiting || "กำลังเตรียมข้อมูล…") + "</p></section>";
    // a coin's alert is live under it (2026-12-18): the calm line is about the stocks
    else if (!m.list.length) body = '<section class="sg-calm gc-card gc-neutral"><p class="sg-calm-big">' + (skipped.length ? "ไม่มีสัญญาณที่ยังต้องตัดสินใจ" : (coinAlive(m.crypto) ? "หุ้น" : "") + "วันนี้ไม่มีสัญญาณ — ถือตามเดิม") + "</p>" +
      '<p class="sg-calm-sub">ติดตาม ' + (m.watchedN || 0) + " ตัว · ถืออยู่ " + (m.heldN || 0) + " ตัว · แสดงเฉพาะสัญญาณใน 3 วันทำการแรก</p></section>";
    else body = '<section class="sg-list" aria-label="สัญญาณ ' + m.list.length + ' รายการ">' + m.list.map(cardHtml).join("") + "</section>";
    // the ones set aside (บันทึกว่าไม่ทำ on the full page) — quietly, under the cards
    if (Array.isArray(m.list) && skipped.length) {
      body += '<p class="sg-note sg-note-quiet sg-skipped">บันทึกว่าไม่ทำแล้ว (การ์ดหลบไปจนกว่าสัญญาณจะเปลี่ยน): ' + skipped.map(function (s) {
        return esc((LABEL[s.kind] || s.kind) + " " + s.ticker + " " + (SKIP_DOES[s.kind] || "") + (s.why ? " (" + s.why + ")" : ""));
      }).join(" · ") + " — เอากลับมาได้ที่หน้าเต็ม</p>";
    }
    body += coinsHtml(m.crypto);   // 2026-12-18: BTC + ETH — under the stocks, whatever stopped them
    var foot = '<footer class="sg-foot"><a class="sg-link" href="/system-daily-trading">เปิดหน้าเต็ม →</a><a class="sg-link" href="/home">Home</a>' +
      "<p>ตามกฎ Model 7C ที่คุณตั้งไว้ · ราคาปิดของแท่งที่ปิดตลาดแล้ว · ไม่ใช่คำแนะนำการลงทุน</p></footer>";
    return top + notes + body + foot;
  }

  // ---------------------------------------------------------------- the controller
  // own = this browser's own settings (the full page's · SystemTradingStore.ownConfig) · null = it has none (a phone)
  var state = { cfg: null, cfgState: "default", cfgError: null, own: null, rec: null, pm: { state: "idle", view: null, at: null, error: null }, scanning: false, scanError: null, opened: null, busy: null,
    skips: [] };
  var rootEl = null;
  function draw() {
    if (!rootEl) return null;
    var m = modelOf(state, Date.now()), out = html(m);
    if (rootEl.innerHTML !== out) rootEl.innerHTML = out;
    return m;
  }
  // the alerts of what is on screen — only when it was judged (a list) from a scan
  // 2026-12-18: the coins' alerts are kept whatever stops the stocks' (no settings, no holdings behind them — the same on
  // every page), as their own part of the list
  function keepAlerts(m) {
    if (state.rec && state.rec.crypto) { try { S().writeCryptoAlerts(state.rec); } catch (e) { /* not kept: the page still shows them */ } }
    if (!m || m.split || !Array.isArray(m.list) || !m.res || !state.rec) return;   // two sets: the full page's alerts stand
    try { S().writeAlerts(ST().alertsOf(m.res), state.rec.scannedAt); } catch (e) { /* not kept: the page still shows them */ }
  }
  function finish() { keepAlerts(draw()); }
  function readPm() {
    return S().readPm().then(function (next) {
      if (next.state === "ok") { S().savePm(next); state.pm = next; return null; }
      if (state.pm.state === "ok" && state.pm.view) { state.pm = { state: "ok", view: state.pm.view, at: state.pm.at, error: next.error, kept: true }; return null; }
      return S().loadPm().then(function (saved) {
        state.pm = saved ? { state: "ok", view: saved.view, at: saved.at, error: next.error, kept: true } : next;
      });
    }).then(draw);
  }
  function readCopy() {
    // a copy in hand (kept on this phone, or read earlier — the page brought back on screen reads it again) stays in use
    var hadKept = state.cfgState === "kept" || state.cfgState === "remote" || state.cfgState === "error-kept";
    return S().readRemoteConfig().then(function (r) {
      state.own = S().ownConfig();   // read again too: the user may have picked a set on the full page meanwhile
      if (r.state === "ok") { state.cfg = r.config; state.cfgState = "remote"; state.cfgError = null; }
      else if (r.state === "none") { state.cfg = S().cleanConfig(null); state.cfgState = "none"; state.cfgError = null; }
      else { state.cfgState = hadKept ? "error-kept" : "error-default"; state.cfgError = r.error || null; }
      draw();
    });
  }
  // บันทึกว่าไม่ทำ: Decision Journal read (GET) → the skips kept on this phone → drawn · a read that fails keeps the list
  // kept before (refreshSkips never rejects)
  function readSkips() {
    return S().refreshSkips().then(function () { state.skips = S().readSkips(); draw(); });
  }
  // The scan is kept in the one slot the full page reads back on open (it fetches nothing then) — so only when it covers
  // every ticker this browser's own settings watch. One made with the copy's narrower list would leave the full page's
  // other tickers with no price (2026-12-18: CRWD MRVL ORCL DUOL ANET "ไม่มีข้อมูลราคา"). No own settings (the phone) →
  // the full page there judges with the copy too: kept.
  function keepsScan(rec) {
    var mine = S().ownConfig();
    return !mine || mine.tickers.every(function (tk) { return rec.tickers.indexOf(tk) >= 0; });
  }
  function scan() {
    state.scanning = true;
    state.scanError = null;
    draw();
    return S().fetchSeries(state.cfg.tickers.slice()).then(function (rec) {
      // 2026-12-18: the coins (rec.crypto) ride along — a scan not kept whole still puts them on the scan kept
      if (rec.ok) { state.rec = rec; return keepsScan(rec) ? S().saveScan(rec) : rec.crypto ? S().keepCrypto(rec.crypto) : null; }
      state.scanError = "ดึงราคาไม่ได้";
      if (rec.crypto) { if (state.rec) state.rec.crypto = rec.crypto; return S().keepCrypto(rec.crypto); }
      return null;
    }, function () { state.scanError = "ดึงราคาไม่ได้"; }).then(function () { state.scanning = false; draw(); });
  }
  // 2026-12-18: the stocks need nothing but the coins do (a weekend, a Monday morning: a coin's close is final every day)
  // → the two coins alone, put on the scan kept · nothing came → as it was
  function scanCoins() {
    return S().fetchCrypto().then(function (part) {
      if (!part) return null;
      if (state.rec) state.rec.crypto = part;
      return S().keepCrypto(part);
    }).then(null, function () { return null; }).then(draw);
  }
  function freshen() {
    var now = Date.now();
    if (S().needsScan(state.rec, state.cfg.tickers, now)) return scan();
    if (S().cryptoNeedsScan(state.rec, now)) return scanCoins();
    return null;
  }
  // "สแกนใหม่" / "ลองใหม่": AI Portfolio Manager read again and every price fetched again — one at a time
  function scanNow() {
    if (state.busy) return state.busy;
    var pmRead = readPm();
    state.busy = Promise.all([scan(), pmRead]).then(finish, finish).then(function () { state.busy = null; });
    return state.busy;
  }
  // brought back on screen: draw (the day count) · read the copy · scan when a newer close can exist — skipped while
  // anything runs (opening, a scan)
  function resume() {
    if (!rootEl || !state.opened || state.busy) return null;
    draw();
    state.busy = Promise.all([readCopy(), readSkips()]).then(function () {
      if (!S().needsScan(state.rec, state.cfg.tickers, Date.now())) return S().cryptoNeedsScan(state.rec, Date.now()) ? scanCoins() : null;
      return Promise.all([scan(), readPm()]);
    }).then(finish, finish).then(function () { state.busy = null; });
    return state.busy;
  }
  function open(el) {
    if (state.opened) return state.opened;
    rootEl = el;
    var d = root.document;
    if (d && typeof d.addEventListener === "function") d.addEventListener("visibilitychange", function () { if (d.visibilityState === "visible") resume(); });
    if (typeof root.addEventListener === "function") root.addEventListener("pageshow", function (e) { if (e && e.persisted) resume(); });
    if (el && typeof el.addEventListener === "function") el.addEventListener("click", function (e) {
      var b = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-sg]") : null;
      if (!b || b.disabled) return;
      var act = b.getAttribute("data-sg");
      if (act === "scan" || act === "retry") scanNow();
    });
    var kept = S().keptRemoteConfig();
    state.cfg = kept ? kept.config : S().cleanConfig(null);
    state.cfgState = kept ? "kept" : "default";
    state.own = S().ownConfig();
    state.pm = { state: "loading", view: null, at: null, error: null };
    state.skips = S().readSkips();
    draw();
    var pmRead = readPm();
    var copy = readCopy();
    var skipsRead = readSkips();
    var restore = Promise.all([S().loadScan(), S().loadPm()]).then(function (got) {
      if (got[0] && !state.rec) state.rec = got[0];
      if (got[1] && state.pm.state !== "ok") state.pm = { state: "ok", view: got[1].view, at: got[1].at, error: state.pm.state === "error" ? state.pm.error : null, kept: true };
      draw();
    });
    state.busy = state.opened = Promise.all([restore, copy]).then(freshen).then(function () { return Promise.all([pmRead, skipsRead]); }).then(finish, finish).then(function () { state.busy = null; });
    return state.opened;
  }

  function boot() { var d = root.document, el = d && d.getElementById ? d.getElementById("sgRoot") : null; if (el) open(el); }
  root.SignalsPage = { modelOf: modelOf, html: html, open: open, scanNow: scanNow, resume: resume, state: state };
  var d0 = root.document;
  if (d0) {
    if (d0.readyState === "loading" && typeof d0.addEventListener === "function") d0.addEventListener("DOMContentLoaded", boot);
    else boot();
  }
})(typeof window !== "undefined" ? window : this);
