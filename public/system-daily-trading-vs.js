(function () {
  "use strict";
  // ============================================================
  // System Daily Trading — the real portfolio vs the system's own portfolio: the card (2026-12-19)
  // spec: docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md ("The card", "Where it is stored", "Privacy Lock")
  //
  // The user: "เทียบ port ที่ฉันได้คำแนะนำ แล้วฉัน action เอง กับ port ที่ระบบบันทึกตามระบบเลย". The numbers are all
  //   system-trading-port.js (window.SystemTradingPort) — this file reads, draws and writes, nothing else.
  // Where: GET/PUT /api/portfolio?doc=sdtport (sdt_port_main). Writing follows the trades card's protocol: the whole doc
  //   waits in localStorage sdtPortPending_v1 → GET fresh → SystemTradingPort.mergeDocs → shape check → PUT → GET to see it
  //   there. Only { data: null } is "no comparison yet" — an answer without data, or null once a run was read, is refused
  //   (a PUT would write over it). A run the server holds under another id = another device restarted: the server's is
  //   taken, nothing is sent (เริ่มนับใหม่จากเครื่องอื่น). A start / restart is never queued: it is PUT at once or refused.
  // Prices: the kept scan's series (what the page hands over) ∪ closes this card fetched itself through /api/ohlc for
  //   stocks either portfolio holds outside the watchlist (BigCache sdtPortCloses_v1 — not in sdt_scan_v1, whose
  //   single-writer rules stay) — the scan's winning on a stock in both. Rates: ECB USD/THB from Frankfurter in one range
  //   request from D0, kept in localStorage sdtPortRates_v1; a day's rate is settled once the rates were fetched after
  //   16:00 UTC that day (the ECB publishes about 16:00 CET) — a later day is not written until then.
  // open() reads the doc and sends a waiting write (no prices) · update() advances the book when it can · refresh()
  //   (Refresh / Scan Signals) fetches the outside closes first.
  // Privacy Lock: baht and share counts masked (฿XXX · XXX); prices, percentages, the verdict, dates and the chart (an
  //   index from 100) stay. Start, restart and money in / out are off (ปลดล็อกก่อน); a form opened before the lock goes.
  //   No ฿ in a title or an aria-label.
  // Two slots of the page: #sdtVs (the card — rewritten only when what it shows changed) and #sdtVsForm (the forms —
  //   rewritten only when one opens, closes or the lock changes, so what is half-typed stays).
  // 2026-12-24 (spec 2026-12-24-sdt-vs-qqqm-design.md): a third line — QQQM bought on D0 with the same start value and
  //   held (SystemTradingPort.benchOf) — and its % in the headline on the verdict's day. The user: "ให้มี อีกกราฟคือเทียบกับ
  //   QQQM แบบซื้อแล้วถือด้วย" → แบบ ก, the same chart. Its closes come with the outside closes (never on open) and it is
  //   nothing the book keeps or waits for.
  // Browser only: window.SystemDailyTradingVs. ES5.
  // ============================================================

  var VERSION = "sdtv-3";   // 2026-12-26: + the Dip rule's trades / orders (ซื้อ Dip · ขาย Dip · เก็บไม้ Dip)
  var BENCH = "QQQM";
  var DOC_URL = "/api/portfolio?doc=sdtport";
  var PENDING_KEY = "sdtPortPending_v1";
  var RATES_KEY = "sdtPortRates_v1";
  var CLOSES_KEY = "sdtPortCloses_v1";   // BigCache: { series: { T: [[date, close]] }, at: { T: ms } }
  var FX_URL = "https://api.frankfurter.dev/v1/";
  var DAY = 864e5;
  var RATE_SETTLED_MS = 16 * 3600e3;
  var OHLC_DAYS = 420, OHLC_MAX_DAYS = 2600, PARALLEL = 3;
  var MAX_CHARS = 900000;
  var NOTE_MAX = 200;
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var TITLE = "พอร์ตจริง vs พอร์ตตามระบบ";
  var START = "เริ่มเทียบจากพอร์ตตอนนี้";
  var RESTART = "เริ่มนับใหม่";
  var LOCKED = "ปลดล็อกก่อน";
  var NEED_SCAN = "กด Refresh / Scan Signals ก่อน";
  var CONFLICT = "ค่าตั้งของเบราว์เซอร์นี้ต่างจากชุดที่ใช้ร่วม — เลือกชุดก่อน ระบบจึงจะบันทึกต่อ";
  var RESTARTED = "เริ่มนับใหม่จากเครื่องอื่น";
  var PM_UNREAD = "อ่านหน้า PM ไม่ได้ — ใช้ข้อมูลวันก่อน";
  var CASH_KEPT = "หน้า PM ยังไม่ได้กรอกเงินสด — พอร์ตจริงใช้เงินสดล่าสุดที่บันทึก + เงินเข้า / ออก";
  var NO_USD = "ไม่มีราคา USD — ใช้มูลค่าจากหน้า PM";
  var SIDE_TH = { buy: "ซื้อ", sell: "ขาย" };
  var WHY_TH = { SELL: "SELL", REDUCE: "REDUCE 50%", BUY: "BUY", TOPUP: "เติมกลับ", DIP: "ซื้อ Dip", DIPSELL: "ขาย Dip" };

  function P() { return window.SystemTradingPort; }
  function E() { return window.SystemTrading; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function isDay(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function dayMs(d) { return Date.parse(d + "T00:00:00Z"); }
  function each(list, fn) { for (var i = 0; list && i < list.length; i++) fn(list[i], i); }
  function trim(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, ""); }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function numOf(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function round2(v) { return Math.round(v * 100) / 100; }
  function r3(v) { return typeof v === "number" && isFinite(v) ? Math.round(v * 1000) / 1000 : null; }
  function nowIso() { return new Date().toISOString(); }
  function newId(prefix) { return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8); }
  function nextWeekday(d) {
    var t = dayMs(d), w;
    do { t += DAY; w = new Date(t).getUTCDay(); } while (w === 0 || w === 6);
    return new Date(t).toISOString().slice(0, 10);
  }
  var NY_DAY = null;
  // today in New York (the trading day a money record is dated by)
  function today() {
    try {
      if (!NY_DAY) NY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
      var s = NY_DAY.format(new Date());
      if (isDay(s)) return s;
    } catch (e) { /* a browser without time-zone data */ }
    return new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  }

  // ---------------------------------------------------------------- formats
  function thDate(d) {
    if (typeof d !== "string" || d.length < 10) return "—";
    var p = d.split("-"), y = +p[0], cur = new Date().getFullYear();
    return (+p[2]) + " " + MO[+p[1] - 1] + (y !== cur ? " " + String(y + 543).slice(-2) : "");
  }
  function fmt(v, max) { return v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: max }); }
  function baht(v, lock) { return v == null ? "—" : lock ? "฿XXX" : "฿" + Math.round(v).toLocaleString("en-US"); }
  function signedBaht(v, lock) {
    if (v == null) return "—";
    if (lock) return "฿XXX";
    var r = Math.round(v);
    return (r > 0 ? "+" : r < 0 ? "−" : "") + "฿" + Math.abs(r).toLocaleString("en-US");
  }
  function px(v) { return v == null ? "—" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }); }
  function qty(v, lock) { return v == null ? "—" : lock ? "XXX" : fmt(v, 4); }
  function pct(v) { if (v == null) return "—"; var r = Number(v.toFixed(2)); return (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(2) + "%"; }
  function tone(v) { if (v == null) return ""; var r = Math.round(v * 100) / 100; return r > 0 ? " sdt-up" : r < 0 ? " sdt-dn" : ""; }
  function verdictText(v) {
    if (!isObj(v) || !v.who) return "—";
    if (v.who === "even") return "เท่ากัน";
    return (v.who === "system" ? "ระบบนำ " : "คุณนำ ") + fmt(v.points, 2) + " จุด";
  }
  function waitText(w) {
    if (!isObj(w)) return "";
    var why = String(w.why || "");
    if (why.indexOf("split:") === 0) return "ราคาในอดีตของ " + why.slice(6) + " เปลี่ยน — ยังไม่บันทึกต่อ";
    if (why === "rate") return "รอค่าเงิน USD/THB ของวันที่ " + thDate(w.date);
    if (why === "settings") return "ยังไม่มีรายชื่อหุ้นของระบบ — ตั้ง watchlist ก่อน ระบบจึงจะบันทึกต่อ";
    // the ticker it waits on (final review I3)
    if (why.indexOf("prices:") === 0) return "รอราคาของ " + why.slice(7) + " ก่อนบันทึกวันที่ " + thDate(w.date) + " — กด Refresh / Scan Signals";
    return "รอราคาครบก่อนบันทึกวันที่ " + thDate(w.date);
  }
  // a money record dated on or before the last written day lands on the next one
  function whenText(date, last) {
    if (!isDay(date) || !isDay(last) || date > last) return "";
    return "บันทึกแล้วถึง " + thDate(last) + " — เงินนี้จะเข้าวันที่ " + thDate(nextWeekday(last));
  }
  function splitText(splits, tk, date) {
    var out = [];
    each(splits, function (s) {
      if (!isObj(s) || s.ticker !== tk || !(s.date > date) || !(s.ratio > 0)) return;
      out.push("แตกพาร์ " + (s.ratio >= 1 ? fmt(s.ratio, 2) + ":1" : "1:" + fmt(1 / s.ratio, 2)));
    });
    return out.join(" · ");
  }

  // ---------------------------------------------------------------- the doc
  function emptyDoc() { return { v: 1, run: null, past: [] }; }
  // the client's own look at a doc (the server's validator is the full check)
  function shapeOk(d) {
    if (!isObj(d) || d.v !== 1 || !Array.isArray(d.past) || !Object.prototype.hasOwnProperty.call(d, "run")) return false;
    if (d.run === null) return true;
    var r = d.run;
    return isObj(r) && typeof r.id === "string" && isDay(r.d0) && isObj(r.start) && Array.isArray(r.book) && Array.isArray(r.flows) &&
      Array.isArray(r.settings) && Array.isArray(r.splits);
  }
  // a GET's JSON → { doc } or { error }
  function docOf(body, sawRun) {
    if (!isObj(body) || !Object.prototype.hasOwnProperty.call(body, "data")) return { error: "เซิร์ฟเวอร์ตอบกลับไม่มีข้อมูลเทียบ" };
    if (body.data == null) return sawRun ? { error: "เซิร์ฟเวอร์ตอบว่าไม่มีข้อมูลเทียบ ทั้งที่หน้านี้เพิ่งอ่านเจอ" } : { doc: emptyDoc() };
    if (!shapeOk(body.data)) return { error: "ข้อมูลเทียบบนเซิร์ฟเวอร์ผิดรูป" };
    return { doc: body.data };
  }
  function lastDateOf(run) { return isObj(run) && Array.isArray(run.book) && run.book.length && isObj(run.book[run.book.length - 1]) ? run.book[run.book.length - 1].date : null; }
  // the confirming GET holds everything sent: the same run, its book as far, every money record as new
  function covers(conf, sent) {
    if (!isObj(conf) || !isObj(conf.run) || !isObj(sent.run) || conf.run.id !== sent.run.id) return false;
    if ((lastDateOf(conf.run) || "") < (lastDateOf(sent.run) || "")) return false;
    var byId = {};
    each(conf.run.flows, function (f) { if (isObj(f)) byId[f.id] = f; });
    return sent.run.flows.every(function (f) { return !isObj(f) || (byId[f.id] && String(byId[f.id].updatedAt) >= String(f.updatedAt)); });
  }

  // ---------------------------------------------------------------- network
  function asResult(p) {
    return p.then(function (resp) {
      var status = resp && typeof resp.status === "number" ? resp.status : 0;
      return resp.json().then(function (body) { return { ok: !!resp.ok, status: status, body: body }; },
        function () { return { ok: false, status: status, body: null, badJson: true }; });
    }, function (e) { return { ok: false, status: 0, body: null, netError: String((e && e.message) || e || "") }; });
  }
  function getJson(url, cached) { var p; try { p = cached ? fetch(url) : fetch(url, { cache: "no-store" }); } catch (e) { p = Promise.reject(e); } return asResult(p); }
  function sendJson(url, method, payload) {
    var p;
    try { p = fetch(url, { method: method, cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); }
    catch (e) { p = Promise.reject(e); }
    return asResult(p);
  }
  function failReason(r) {
    if (r.status === 0) return "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้";
    if (r.status === 401) return "ต้องเข้าสู่ระบบก่อน (HTTP 401)";
    if (r.badJson) return "เซิร์ฟเวอร์ตอบกลับมาอ่านไม่ได้ (HTTP " + r.status + ")";
    return "HTTP " + r.status + (r.body && typeof r.body.error === "string" ? " · " + r.body.error : "");
  }
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { window.localStorage.removeItem(k); } catch (e) { /* storage off */ } }
  function big() { var b = window.BigCache; return b && typeof b.get === "function" && typeof b.set === "function" ? b : null; }
  function readRates() {
    var r;
    try { r = JSON.parse(lsGet(RATES_KEY) || "null"); } catch (e) { r = null; }
    return isObj(r) && isDay(r.from) && isObj(r.rates) && numOf(r.fetchedAt) != null ? r : null;
  }

  // ---------------------------------------------------------------- drawing (pure: model → html)
  function syncHtml(m) {
    var out = [];
    if (m.read === "loading") out.push('<span class="sdt-tr-sync">กำลังอ่านข้อมูลเทียบ…</span>');
    if (m.read === "error") out.push('<span class="sdt-tr-sync sdt-tr-bad">อ่านข้อมูลเทียบไม่ได้ — ' + esc(m.readError || "") + "</span>");
    if (m.saving) out.push('<span class="sdt-tr-sync">กำลังบันทึกขึ้นเซิร์ฟเวอร์…</span>');
    if (m.pending && !m.saving) {
      out.push('<span class="sdt-tr-sync sdt-tr-bad">ยังไม่ถึงเซิร์ฟเวอร์' + (m.saveError ? " — " + esc(m.saveError) : "") +
        ' <button type="button" class="gc-btn gc-btn-ghost sdt-vs-retry">ส่งอีกครั้ง</button></span>');
    }
    if (m.pending && m.unkept) out.push('<span class="sdt-tr-sync sdt-tr-bad">เก็บไว้ในเบราว์เซอร์นี้ไม่ได้ (พื้นที่เต็มหรือถูกปิดไว้) — ถ้าปิดหน้านี้ก่อนส่งถึงเซิร์ฟเวอร์ ที่ค้างจะหาย</span>');
    if (m.note) out.push('<span class="sdt-tr-sync sdt-tr-bad">' + esc(m.note) + "</span>");
    if (m.msg) out.push('<span class="sdt-tr-sync">' + esc(m.msg) + "</span>");
    return out.length ? '<p class="sdt-tr-syncs" role="status">' + out.join("") + "</p>" : "";
  }
  function sideHtml(key, label, side, lock) {
    side = isObj(side) ? side : {};
    return '<div class="sdt-vs-side sdt-vs-' + key + '"><span class="sdt-vs-who">' + label + '</span><b class="sdt-vs-pct' + tone(side.pct) + '">' + pct(side.pct) +
      '</b><span class="sdt-vs-thb">(' + signedBaht(side.thb, lock) + ")</span></div>";
  }
  // the benchmark's number: a percentage only — it has no money of its own (no ฿, nothing to mask)
  function benchHtml(b) {
    b = isObj(b) ? b : {};
    return '<div class="sdt-vs-side sdt-vs-qqq"><span class="sdt-vs-who">' + esc(b.ticker || BENCH) + ' ถือเฉย ๆ</span><b class="sdt-vs-pct' + tone(b.pct) + '">' + pct(b.pct) + "</b></div>";
  }
  // index lines from 100 (you solid · the system dashed · QQQM bought and held dotted, under the other two), one point
  //   a written day; a day with no value is a gap. The lines stretch with the card (preserveAspectRatio none +
  //   non-scaling strokes); the labels are HTML. qNow = QQQM's index on the headline's day (asOf) — its legend and
  //   aria-label say that, never an older day's point beside the other two lines' newest (final review)
  function chartHtml(pts, qNow) {
    if (!Array.isArray(pts) || !pts.length) return "";
    var W = 600, H = 160, vals = [100];
    each(pts, function (p) { if (p.r != null) vals.push(p.r); if (p.s != null) vals.push(p.s); if (p.q != null) vals.push(p.q); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), span = hi - lo;
    if (span < 2) { lo -= (2 - span) / 2; hi += (2 - span) / 2; span = 2; }
    lo -= span * 0.1; hi += span * 0.1;
    var n = pts.length;
    function x(i) { return n === 1 ? W / 2 : W * i / (n - 1); }
    function y(v) { return H * (hi - v) / (hi - lo); }
    function pt(q) { return q[0].toFixed(1) + "," + q[1].toFixed(1); }
    function line(key, cls) {
      var segs = [], cur = [];
      each(pts, function (p, i) {
        if (p[key] == null) { if (cur.length) segs.push(cur); cur = []; return; }
        cur.push([x(i), y(p[key])]);
      });
      if (cur.length) segs.push(cur);
      return segs.map(function (s) {
        if (s.length === 1) return '<line class="sdt-vs-l sdt-vs-dot ' + cls + '" x1="' + s[0][0].toFixed(1) + '" y1="' + s[0][1].toFixed(1) + '" x2="' + s[0][0].toFixed(1) + '" y2="' + s[0][1].toFixed(1) + '"/>';
        return '<polyline class="sdt-vs-l ' + cls + '" points="' + s.map(pt).join(" ") + '"/>';
      }).join("");
    }
    function lastOf(key) { for (var i = n - 1; i >= 0; i--) if (pts[i][key] != null) return pts[i][key]; return null; }
    function idx(v) { return v == null ? "—" : fmt(v, 1); }
    var yb = y(100);
    var label = "ดัชนีเริ่มที่ 100 ตั้งแต่ " + thDate(pts[0].date) + ": คุณ " + idx(lastOf("r")) + " · ระบบ " + idx(lastOf("s")) + " · " + BENCH + " " + idx(numOf(qNow));
    return '<figure class="sdt-vs-chart"><div class="sdt-vs-plot"><svg class="sdt-vs-svg" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(label) + '">' +
      '<line class="sdt-vs-base" x1="0" y1="' + yb.toFixed(1) + '" x2="' + W + '" y2="' + yb.toFixed(1) + '"/>' +
      line("q", "sdt-vs-l-qqq") + line("s", "sdt-vs-l-sys") + line("r", "sdt-vs-l-you") + "</svg>" +
      '<span class="sdt-vs-y100" style="top:' + (yb / H * 100).toFixed(1) + '%">100</span></div>' +
      '<div class="sdt-vs-xax"><span>' + thDate(pts[0].date) + "</span>" + (n > 1 ? "<span>" + thDate(pts[n - 1].date) + "</span>" : "") + "</div>" +
      '<figcaption class="sdt-vs-legend"><span class="sdt-vs-key sdt-vs-key-you">คุณ ' + idx(lastOf("r")) + '</span><span class="sdt-vs-key sdt-vs-key-sys">ระบบ ' + idx(lastOf("s")) +
      '</span><span class="sdt-vs-key sdt-vs-key-qqq">' + BENCH + " " + idx(numOf(qNow)) + "</span><span>ดัชนีเริ่มที่ 100 · จุดละวันทำการ</span></figcaption></figure>";
  }
  function moneyHtml(run, m, lock) {
    var dis = lock ? " disabled" : "", flows = run.flows || [];
    var list = flows.map(function (f) {
      return '<li class="sdt-vs-flow"><span class="sdt-vs-fdate">' + thDate(f.date) + "</span><b>" + signedBaht(f.thb, lock) + "</b>" +
        (f.note ? '<span class="sdt-vs-fnote">' + esc(f.note) + "</span>" : "") +
        '<span class="sdt-vs-fwhen">' + (f.usedOn ? "เข้าแล้ววันที่ " + thDate(f.usedOn) : "รอวันถัดไปที่บันทึก") + "</span>" +
        '<button type="button" class="gc-btn gc-btn-ghost sdt-vs-del" data-id="' + esc(f.id) + '"' + dis + ">" + (run.armDel === f.id ? "กดอีกครั้งเพื่อลบ" : "ลบ") + "</button></li>";
    }).join("");
    var hints = (run.hints || []).map(function (h, i) {
      var up = h.thb > 0;
      return '<p class="sdt-vs-hint">เงินสดหน้า PM ' + (up ? "เพิ่มขึ้น" : "ลดลง") + " ≈ " + baht(Math.abs(h.thb), lock) + " ระหว่าง " + thDate(h.from) + "–" + thDate(h.to) +
        " — " + (up ? "เติมเงินเข้าหรือเปล่า" : "ถอนเงินออกหรือเปล่า") +
        ' <button type="button" class="gc-btn gc-btn-ghost sdt-vs-hint-fill" data-i="' + i + '"' + dis + ">" + (up ? "บันทึกเงินเข้า" : "บันทึกเงินออก") + "</button></p>";
    }).join("");
    return '<div class="sdt-vs-money"><p class="sdt-vs-money-h"><b>เงินเข้า / เงินออก</b><span>' +
      (flows.length ? "รวม " + signedBaht(run.flowTotal, lock) + " (" + flows.length + " ครั้ง)" : "ยังไม่มี") + "</span>" +
      '<span class="sdt-vs-money-btns"><button type="button" class="gc-btn gc-btn-ghost sdt-vs-in"' + dis + '>+ เงินเข้า</button><button type="button" class="gc-btn gc-btn-ghost sdt-vs-out"' + dis + ">+ เงินออก</button>" +
      (lock ? '<span class="sdt-vs-why">' + LOCKED + "</span>" : "") + "</span></p>" +
      (list ? '<ul class="sdt-vs-flows">' + list + "</ul>" : "") + hints +
      '<p class="sdt-vs-small">เข้าและออกทั้งสองพอร์ตวันเดียวกัน — ไม่นับเป็นกำไรหรือขาดทุน</p></div>';
  }
  function more(key, open, summary, inner) {
    return '<details class="sdt-vs-more" data-vs="' + key + '"' + (open ? " open" : "") + "><summary>" + summary + "</summary>" + inner + "</details>";
  }
  function bookHtml(run, lock) {
    var t = run.trades || [];
    if (!t.length) return more("book", run.openSet && run.openSet.book, "สมุดของระบบ (0 ไม้)", '<p class="sdt-tr-note">ยังไม่มีไม้ — ไม้แรกเกิดที่ราคาปิดวันทำการถัดจากสัญญาณ</p>');
    var rows = t.map(function (x) {
      var match = x.match === "done" ? "คุณทำด้วย" : x.match === "not" ? "ไม่ได้ทำ" : "";
      return '<tr class="sdt-vs-' + (x.side === "sell" ? "sell" : "buy") + '"><td>' + thDate(x.date) + (x.late ? '<small class="sdt-vs-late">บันทึกย้อนหลังเมื่อ ' + thDate(x.late) + "</small>" : "") +
        "</td><td><b>" + esc(x.ticker) + "</b>" + (x.split ? " <small>" + esc(x.split) + "</small>" : "") + "</td><td>" + (SIDE_TH[x.side] || esc(x.side)) +
        '</td><td class="gc-cell-num">' + qty(x.shares, lock) + ' หุ้น</td><td class="gc-cell-num">' + px(x.price) + '</td><td class="gc-cell-num">' + baht(x.thb, lock) +
        '</td><td class="gc-cell-num">' + baht(x.cost, lock) + "</td><td>" + esc(WHY_TH[x.why] || x.why || "") + (x.note ? " · " + esc(x.note) : "") + "</td><td>" + match + "</td></tr>";
    }).join("");
    return more("book", run.openSet && run.openSet.book, "สมุดของระบบ (" + t.length + " ไม้)",
      '<div class="gc-table-wrap"><table class="gc-table sdt-vs-tbl"><thead><tr><th>วันที่</th><th>หุ้น</th><th>ซื้อ/ขาย</th><th class="gc-cell-num">จำนวน</th><th class="gc-cell-num">ราคา</th>' +
      '<th class="gc-cell-num">บาท</th><th class="gc-cell-num">ค่าใช้จ่าย 0.3%</th><th>เหตุผล</th><th>คุณ</th></tr></thead><tbody>' + rows + "</tbody></table></div>");
  }
  function youHtml(run, lock) {
    var y = run.you || [];
    var inner = y.length ? '<ul class="sdt-vs-list">' + y.map(function (x) {
      return "<li><b>" + esc(x.ticker) + "</b> " + (x.d > 0 ? "+" : "−") + qty(Math.abs(x.d), lock) + " หุ้น · ระหว่าง " + thDate(x.from) + "–" + thDate(x.to) +
        (x.thb != null ? " · ≈ " + baht(Math.abs(x.thb), lock) : "") + " · " + (x.match === "system" ? "ระบบทำด้วย" : "คุณทำเอง (ระบบไม่ได้ทำ)") + "</li>";
    }).join("") + "</ul>" : '<p class="sdt-tr-note">ยังไม่เห็นจำนวนหุ้นในหน้า PM เปลี่ยน</p>';
    return more("you", run.openSet && run.openSet.you, "สิ่งที่คุณทำ (จากหน้า PM)", inner +
      '<p class="sdt-tr-note">≈ คิดจากราคาปิดของวันหลัง — หน้า PM ไม่ได้เก็บราคาที่ซื้อขายจริง</p>');
  }
  function heldHtml(run, lock) {
    function cell(x) { return x ? qty(x.q, lock) + " หุ้น · " + baht(x.thb, lock) : "—"; }
    var rows = (run.held || []).map(function (h) {
      return "<tr><td><b>" + esc(h.ticker) + '</b></td><td class="gc-cell-num">' + cell(h.you) + '</td><td class="gc-cell-num">' + cell(h.sys) + "</td></tr>";
    }).join("") + (run.flat || []).map(function (h) {
      return "<tr><td><b>" + esc(h.ticker) + "</b> <small>" + NO_USD + '</small></td><td class="gc-cell-num">' + baht(h.you, lock) + '</td><td class="gc-cell-num">' + baht(h.sys, lock) + "</td></tr>";
    }).join("") + '<tr><td>เงินสด</td><td class="gc-cell-num">' + baht(run.cash && run.cash.you, lock) + '</td><td class="gc-cell-num">' + baht(run.cash && run.cash.sys, lock) + "</td></tr>";
    return more("held", run.openSet && run.openSet.held, "ถือตอนนี้",
      '<div class="gc-table-wrap"><table class="gc-table sdt-vs-tbl"><thead><tr><th>หุ้น</th><th class="gc-cell-num">คุณ</th><th class="gc-cell-num">ระบบ</th></tr></thead><tbody>' + rows + "</tbody></table></div>");
  }
  function pastList(past, lock) {
    if (!Array.isArray(past) || !past.length) return "";
    return '<ul class="sdt-vs-list">' + past.slice().reverse().map(function (p) {
      var r = isObj(p.real) ? p.real : {}, s = isObj(p.system) ? p.system : {};
      return "<li>" + thDate(p.d0) + "–" + (p.end ? thDate(p.end) : "—") + " · คุณ " + pct(r.pct) + " (" + signedBaht(r.thb, lock) + ") · ระบบ " + pct(s.pct) + " (" + signedBaht(s.thb, lock) + ") · " +
        (typeof p.trades === "number" ? p.trades : 0) + " ไม้</li>";
    }).join("") + "</ul>";
  }
  function restartHtml(m, run, lock) {
    var s = isObj(m.start) ? m.start : { ok: false, why: "" };
    return more("past", run.openSet && run.openSet.past, "เริ่มนับใหม่ · รอบก่อน ๆ",
      '<p class="sdt-tr-note">เริ่มนับใหม่ = เก็บรอบนี้เป็นสรุปไว้ด้านล่าง แล้วเริ่มทั้งสองพอร์ตจากหน้า PM ตอนนี้ (ไม่ลบทิ้ง)</p>' +
      '<p class="sdt-vs-acts"><button type="button" class="gc-btn gc-btn-ghost sdt-vs-restart"' + (s.ok ? "" : " disabled") + ">" + RESTART + "</button>" +
      (s.ok ? "" : '<span class="sdt-vs-why">' + esc(s.why || "") + "</span>") + "</p>" + pastList(m.past, lock));
  }
  function runHtml(m, run, lock) {
    var orders = run.orders || [];
    var waits = [];
    if (m.conflict) waits.push(CONFLICT);
    else if (run.wait) waits.push(waitText(run.wait));
    if (run.pmUnread) waits.push(PM_UNREAD);
    if (run.cashKept) waits.push(CASH_KEPT);
    // both sides are compared on the last day both are known (final review I2) — say when that is not the last day written
    if (run.behind) waits.push("มูลค่าวันที่ " + thDate(run.behind.last) + " ยังคิดไม่ครบ (ราคาปิดบางตัวยังไม่มา) — เทียบกันที่ " + thDate(run.behind.asOf));
    if (m.stale && !m.conflict) waits.push("ราคาที่จำไว้ยังไม่ใช่ล่าสุด — กด Refresh / Scan Signals เพื่อบันทึกวันใหม่");
    var bench = isObj(run.bench) ? run.bench : { ticker: BENCH, pct: null };
    return '<div class="sdt-vs-hero">' + sideHtml("you", "คุณ", run.real, lock) + sideHtml("sys", "ระบบ", run.system, lock) + benchHtml(bench) +
      '<p class="sdt-vs-verdict">' + verdictText(run.verdict) + "</p>" +
      '<p class="sdt-vs-asof">' + (run.asOf ? "ณ ราคาปิด " + thDate(run.asOf) : "ยังคิดมูลค่าไม่ได้") + " · ผลตอบแทนถ่วงเวลา ไม่นับเงินเข้า / ออกเป็นกำไร</p></div>" +
      chartHtml(run.chart, bench.pct == null ? null : 100 + bench.pct) +
      '<p class="sdt-vs-line sdt-vs-bline">' + (bench.pct == null ? '<span class="sdt-vs-bwait">ยังไม่มีราคาปิด ' + BENCH + (run.asOf ? " ของวันที่ " + thDate(run.asOf) : "") + " — กด Refresh / Scan Signals</span> " : "") +
        BENCH + " ถือเฉย ๆ = ซื้อ " + BENCH + " ด้วยมูลค่าเริ่มต้นเดียวกันวันที่ " + thDate(run.d0) + " แล้วถือ · ไม่หักค่าธรรมเนียม · ไม่รวมปันผล</p>" +
      moneyHtml(run, m, lock) +
      (waits.length ? '<ul class="sdt-vs-waits">' + waits.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join("") + "</ul>" : "") +
      '<p class="sdt-vs-line sdt-vs-orders">ระบบจะทำวันทำการถัดไป: ' + (orders.length ? orders.map(function (o) {
        return (SIDE_TH[o.side] || esc(o.side)) + " <b>" + esc(o.ticker) + "</b> " + qty(o.shares, lock) + " หุ้น (" + esc(WHY_TH[o.why] || o.why || "") + ")" +
          (o.keep ? " · เก็บไม้ Dip " + qty(o.keep, lock) + " หุ้น" : "") + (o.note ? " · " + esc(o.note) : "");
      }).join(" · ") : "ไม่มี") + "</p>" +
      '<p class="sdt-vs-line">ระบบจ่ายค่าธรรมเนียม + slippage 0.3% รวม ' + baht(run.cost, lock) + " · ไม่รวมปันผล · ระบบซื้อขายที่ราคาปิดวันทำการถัดจากสัญญาณ</p>" +
      '<p class="sdt-vs-line">พอร์ตจริงตามหน้า PM — เงินสดต้องอัปเดตที่หน้า PM ตัวเลขถึงจะถูก</p>' +
      '<div class="sdt-vs-mores">' + bookHtml(run, lock) + youHtml(run, lock) + heldHtml(run, lock) + restartHtml(m, run, lock) + "</div>";
  }
  function introHtml(m, lock) {
    var s = isObj(m.start) ? m.start : { ok: false, why: "" };
    return '<p class="sdt-tr-empty">ทั้งสองพอร์ตเริ่มจากหุ้นและเงินสดในหน้า PM ตอนนี้ ราคาเดียวกัน — พอร์ตจริงเปลี่ยนตามหน้า PM ส่วนพอร์ตตามระบบซื้อขายเองตามสัญญาณ Model 7C และจดทุกไม้ไว้ถาวร</p>' +
      '<p class="sdt-tr-empty">ระบบซื้อขายที่ราคาปิดวันทำการถัดจากสัญญาณ จ่ายค่าธรรมเนียม + slippage 0.3% ต่อไม้ · ไม่รวมปันผล</p>' +
      '<p class="sdt-vs-acts"><button type="button" class="gc-btn sdt-vs-start"' + (s.ok ? "" : " disabled") + ">" + START + "</button>" +
      (s.ok ? "" : '<span class="sdt-vs-why">' + esc(s.why || "") + "</span>") + "</p>" +
      (Array.isArray(m.past) && m.past.length ? '<p class="sdt-tr-note">รอบก่อน ๆ</p>' + pastList(m.past, lock) : "");
  }
  // m = { locked, read, readError, saving, saveError, pending, unkept, note, msg, conflict, stale, start: { ok, why },
  //   past, run: null | { d0, startValue, real, system, bench: { ticker, pct, date }, verdict, asOf, cost, chart: [{ date, r, s, q }], flows, flowTotal, hints, orders, trades,
  //   you, held, flat, cash, wait, pmUnread, cashKept, behind: null | { last, asOf }, armDel, openSet } }
  function cardHtml(m) {
    m = isObj(m) ? m : {};
    var lock = !!m.locked, run = isObj(m.run) ? m.run : null;
    var sub = run ? "เริ่ม " + thDate(run.d0) + (run.startValue != null ? " · " + baht(run.startValue, lock) + " เท่ากันทั้งสองพอร์ต" : "") : "Model 7C เทียบกับที่คุณทำจริง";
    return '<section class="gc-card gc-neutral sdt-card sdt-vs" id="sdtVsCard" aria-label="' + TITLE + '"><div class="sdt-tr-head"><h2 class="sdt-tr-h">' + TITLE + "</h2>" +
      '<span class="sdt-tr-sub">' + sub + "</span></div>" + syncHtml(m) + (run ? runHtml(m, run, lock) : introHtml(m, lock)) + "</section>";
  }

  // f = { mode: "start" | "restart", d0, oldD0, holdings: [{ ticker, text }], cash, cashNote, msg } |
  //     { mode: "flow", sign, date, thb, note, last, today, msg }
  function formHtml(f) {
    if (!isObj(f)) return "";
    function field(id, label, value, extra) {
      return '<label class="sdt-field sdt-trf-f"><span>' + label + '</span><input class="gc-field" id="' + id + '" value="' + esc(value == null ? "" : value) + '"' + (extra || "") + "></label>";
    }
    var msg = '<p class="sdt-ed-msg" id="sdtVsMsg" role="status">' + esc(f.msg || "") + "</p>";
    if (f.mode === "flow") {
      var title = f.sign > 0 ? "บันทึกเงินเข้า" : "บันทึกเงินออก";
      return '<section class="gc-card gc-neutral sdt-card sdt-trform sdt-vsform" id="sdtVsFlowCard" aria-label="' + title + '"><h2 class="sdt-tr-h">' + title + "</h2>" +
        '<p class="sdt-trf-from">' + (f.sign > 0 ? "เติมเงินเข้า" : "ถอนเงินออก") + "ทั้งพอร์ตจริงและพอร์ตตามระบบวันเดียวกัน — ไม่นับเป็นกำไรหรือขาดทุน</p>" +
        '<div class="sdt-trf-grid">' + field("sdtVsFlowDate", "วันที่ (เวลาสหรัฐ)", f.date, ' type="date" max="' + esc(f.today || "") + '"') +
        field("sdtVsFlowThb", "จำนวนเงิน (บาท)", f.thb, ' inputmode="decimal" autocomplete="off"') +
        field("sdtVsFlowNote", "หมายเหตุ (ไม่บังคับ)", f.note, ' maxlength="' + NOTE_MAX + '" autocomplete="off"') + "</div>" +
        '<p class="sdt-tr-note" id="sdtVsFlowWhen">' + esc(whenText(f.date, f.last)) + "</p>" + msg +
        '<p class="sdt-trf-btns"><button type="button" class="gc-btn sdt-vs-flow-save">บันทึก</button><button type="button" class="gc-btn gc-btn-ghost sdt-vs-cancel">ยกเลิก</button></p></section>';
    }
    var t = f.mode === "restart" ? RESTART : START;
    return '<section class="gc-card gc-neutral sdt-card sdt-trform sdt-vsform" id="sdtVsStartCard" aria-label="' + t + '"><h2 class="sdt-tr-h">' + t + "</h2>" +
      '<p class="sdt-trf-from">ทั้งสองพอร์ตเริ่มที่ราคาปิด <b>' + thDate(f.d0) + "</b> × USD/THB ของวันนั้น จากหน้า AI Portfolio Manager:</p>" +
      '<ul class="sdt-vs-list">' + (f.holdings || []).map(function (h) { return "<li><b>" + esc(h.ticker) + "</b> " + esc(h.text) + "</li>"; }).join("") + "</ul>" +
      (f.mode === "restart" ? '<p class="sdt-tr-note">รอบที่นับอยู่ (เริ่ม ' + thDate(f.oldD0) + ") จะเก็บเป็นสรุปใน รอบก่อน ๆ — ไม่ลบทิ้ง</p>" : "") +
      '<div class="sdt-trf-grid">' + field("sdtVsCash", "เงินสดในพอร์ตหุ้นนอก (บาท · แก้ได้)", f.cash, ' inputmode="decimal" autocomplete="off"') + "</div>" +
      (f.cashNote ? '<p class="sdt-tr-note">' + esc(f.cashNote) + "</p>" : "") + msg +
      '<p class="sdt-trf-btns"><button type="button" class="gc-btn sdt-vs-go">' + (f.mode === "restart" ? "ยืนยัน เริ่มนับใหม่" : "ยืนยัน เริ่มเทียบ") +
      '</button><button type="button" class="gc-btn gc-btn-ghost sdt-vs-cancel">ยกเลิก</button></p></section>';
  }
  // PM's sleeve as the confirmation lists it
  function holdingsText(sleeve) {
    var out = [];
    each(sleeve && sleeve.holdings, function (h) {
      if (!isObj(h) || typeof h.ticker !== "string" || !h.ticker) return;
      var q = numOf(h.quantity), v = numOf(h.valueThb), text;
      if (h.ticker === "SGOV") text = (q != null ? fmt(q, 4) + " หุ้น · " : "") + "นับเป็นเงินสด";
      else if (h.priced === false) text = (v != null ? baht(v, false) + " · " : "") + NO_USD;
      else if (q == null) text = (v != null ? "≈ " + baht(v, false) + " · " : "") + "จำนวนหุ้นคิดจากมูลค่า (จากมูลค่า)";
      else text = fmt(q, 4) + " หุ้น";
      out.push({ ticker: h.ticker, text: text });
    });
    return out;
  }
  function startWhy(why, d0) {
    why = String(why || "");
    if (why === "no-rate") return "ยังไม่มีค่าเงิน USD/THB ของวันที่ " + thDate(d0) + " — ลองอีกครั้ง";
    if (why.indexOf("no-price:") === 0) return "ยังไม่มีราคาปิดของ " + why.slice(9) + " วันที่ " + thDate(d0) + " — " + NEED_SCAN;
    if (why.indexOf("no-value:") === 0) return "หน้า PM ไม่มีจำนวนหุ้นหรือมูลค่าของ " + why.slice(9);
    if (why === "bad-cash" || why === "no-cash") return "ใส่เงินสดเป็นตัวเลขบาท 0 ขึ้นไป";
    return "หน้า PM ยังไม่มีหุ้นหรือเงินสดในพอร์ตหุ้นนอก";
  }

  // ---------------------------------------------------------------- the controller (one per page)
  // attach(root, ctx) — ctx() → { locked, series, scanAt, failed, watchlist, settings: { watchlist: [{ ticker, grade }],
  //   grades }, pm: SystemTradingStore.readPm()'s answer | null, conflict, stale } read fresh every time
  function attach(root, ctx) {
    var st = { doc: null, read: "idle", readError: null, saving: false, saveError: null, sawRun: false, unkept: false, pendingText: null,
      note: "", msg: "", form: null, drawnForm: null, formLock: false, sig: null, openSet: {}, armDel: null, wait: null,
      rates: readRates(), extra: { series: {}, at: {} }, chain: null, opened: null, updating: null, again: false, busy: false };

    function context() {
      var c = (typeof ctx === "function" ? ctx() : ctx) || {};
      return { locked: !!c.locked, series: isObj(c.series) ? c.series : {}, scanAt: numOf(c.scanAt), failed: Array.isArray(c.failed) ? c.failed : [],
        settings: isObj(c.settings) ? c.settings : null, pm: isObj(c.pm) ? c.pm : null, conflict: !!c.conflict, stale: !!c.stale };
    }
    function run() { return st.doc && isObj(st.doc.run) ? st.doc.run : null; }
    function ratesOf() { return st.rates ? st.rates.rates : {}; }
    function pmSleeve(c) { return c.pm && c.pm.state === "ok" && isObj(c.pm.sleeve) && Array.isArray(c.pm.sleeve.holdings) ? c.pm.sleeve : null; }
    function watchTickers(c) {
      var out = [];
      each(c.settings && c.settings.watchlist, function (w) { if (isObj(w) && typeof w.ticker === "string") out.push(w.ticker); });
      return out;
    }
    // the kept scan's latest close over the watchlist — D0 of a start
    function scanLatest(c) {
      var tks = watchTickers(c), best = null;
      if (!tks.length) tks = Object.keys(c.series);
      each(tks, function (tk) {
        var s = c.series[tk], b = Array.isArray(s) && s.length ? s[s.length - 1] : null;
        var d = Array.isArray(b) && typeof b[0] === "string" ? b[0].slice(0, 10) : null;
        if (isDay(d) && (!best || d > best)) best = d;
      });
      return best;
    }
    // the kept scan ∪ the closes this card fetched (the scan's win on a stock in both)
    function seriesAll(c) {
      var out = {};
      Object.keys(st.extra.series).forEach(function (tk) { out[tk] = st.extra.series[tk]; });
      Object.keys(c.series).forEach(function (tk) { out[tk] = c.series[tk]; });
      return out;
    }
    function startState(c) {
      if (c.locked) return { ok: false, why: LOCKED };
      if (st.read !== "ok") return { ok: false, why: st.read === "error" ? "อ่านข้อมูลเทียบบนเซิร์ฟเวอร์ไม่ได้ — " + (st.readError || "") : "กำลังอ่านข้อมูลเทียบ…" };
      if (c.conflict) return { ok: false, why: CONFLICT };
      if (c.stale || c.scanAt == null || !scanLatest(c)) return { ok: false, why: NEED_SCAN };
      if (!c.pm || c.pm.state === "loading") return { ok: false, why: "กำลังอ่านหุ้นจากหน้า AI Portfolio Manager…" };
      if (!pmSleeve(c)) return { ok: false, why: "ต้องอ่านหุ้นจากหน้า AI Portfolio Manager ได้ก่อน" + (c.pm.error ? " — " + c.pm.error : "") };
      return { ok: true, why: "" };
    }

    // ---- the model (what the card shows — compared whole before the card is rewritten)
    function runModel(r, c) {
      var Pm = P(), series = seriesAll(c), rates = ratesOf();
      var v = Pm.valuesOf(r, series, rates), state = Pm.systemState(r), last = state.lastDate, match = Pm.matchOf(r);
      var splits = Array.isArray(r.splits) ? r.splits : [], trades = [], usedOn = {};
      each(r.book, function (d) {
        if (!isObj(d)) return;
        each(d.flowIds, function (id) { if (!usedOn[id]) usedOn[id] = d.date; });
        each(isObj(d.system) ? d.system.trades : null, function (tr) {
          if (!isObj(tr)) return;
          trades.push({ date: d.date, ticker: tr.ticker, side: tr.side, shares: tr.shares, price: tr.price, thb: tr.thb, cost: tr.costThb, why: tr.why, note: tr.note || null,
            match: match.book[d.date + "|" + tr.ticker + "|" + tr.side] || null, split: splitText(splits, tr.ticker, d.date),
            late: d.late && typeof d.writtenAt === "string" ? d.writtenAt.slice(0, 10) : null });
        });
      });
      trades.reverse();
      var you = Pm.youDid(r, series, rates).map(function (y) {
        return { from: y.from, to: y.to, ticker: y.ticker, d: y.deltaShares, thb: y.approxThb, match: match.you[y.to + "|" + y.ticker] || null };
      }).reverse();
      var date = last || r.d0, rate = Pm.rateOn(rates, date), realNow = Pm.realAt(r, date) || { holdings: {}, cashThb: null, flat: {} };
      function worth(tk, q) { var cl = Pm.closeOn(series, tk, date); return cl != null && rate != null && q != null ? round2(q * cl * rate) : null; }
      var tks = {};
      Object.keys(realNow.holdings || {}).forEach(function (tk) { tks[tk] = true; });
      Object.keys(state.shares).forEach(function (tk) { tks[tk] = true; });
      var held = Object.keys(tks).sort().map(function (tk) {
        var a = realNow.holdings[tk], b = state.shares[tk];
        return { ticker: tk, you: a == null ? null : { q: a, thb: worth(tk, a) }, sys: b == null ? null : { q: b, thb: worth(tk, b) } };
      });
      var ft = {};
      Object.keys(realNow.flat || {}).forEach(function (tk) { ft[tk] = true; });
      Object.keys(state.flat || {}).forEach(function (tk) { ft[tk] = true; });
      var flat = Object.keys(ft).sort().map(function (tk) { return { ticker: tk, you: numOf((realNow.flat || {})[tk]), sys: numOf((state.flat || {})[tk]) }; });
      var flows = (Array.isArray(r.flows) ? r.flows : []).filter(function (f) { return isObj(f) && !f.deletedAt && numOf(f.thb) != null && isDay(f.date); })
        .map(function (f) { return { id: f.id, date: f.date, thb: f.thb, note: typeof f.note === "string" ? f.note : "", usedOn: usedOn[f.id] || null }; })
        .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
      var total = 0;
      flows.forEach(function (f) { total += f.thb; });
      var lastDay = r.book.length ? r.book[r.book.length - 1] : null, d0 = v.days[0], asOf = v.system.date || v.real.date;
      // QQQM bought and held (2026-12-24): its index on each chart day · its % on the verdict's day (asOf), or not known
      var bq = {};
      each(Pm.benchOf(r, series, rates, BENCH), function (b) { if (isObj(b) && numOf(b.idx) != null) bq[b.date] = b.idx; });
      var bAt = asOf && bq[asOf] != null ? bq[asOf] : null;
      return { d0: r.d0, last: last, asOf: asOf, startValue: d0 && d0.system != null ? round2(d0.system - d0.flow) : null,
        real: { pct: v.real.pct, thb: v.real.thb }, system: { pct: v.system.pct, thb: v.system.thb }, verdict: v.verdict, cost: v.systemCostThb,
        bench: { ticker: BENCH, pct: bAt == null ? null : bAt - 100, date: bAt == null ? null : asOf },
        chart: v.days.map(function (d) { return { date: d.date, r: r3(d.realIdx), s: r3(d.systemIdx), q: r3(bq[d.date] != null ? bq[d.date] : null) }; }),
        flows: flows, flowTotal: round2(total), hints: Pm.cashHints(r, series, rates),
        orders: state.orders.map(function (o) { return { ticker: o.ticker, side: o.side, shares: o.shares, why: o.why, note: o.note || null, keep: o.keep || null }; }),
        trades: trades, you: you, held: held, flat: flat, cash: { you: realNow.cashThb, sys: state.cash }, wait: st.wait,
        pmUnread: !!(isObj(lastDay) && lastDay.realNote === "pm-unread"), cashKept: !!(isObj(lastDay) && lastDay.realNote === "cash-kept"),
        behind: last && v.system.date && v.system.date < last ? { last: last, asOf: v.system.date } : null, armDel: st.armDel, openSet: st.openSet };
    }
    function modelOf(c) {
      var r = run();
      return { locked: c.locked, read: st.read, readError: st.readError, saving: st.saving, saveError: st.saveError, pending: !!pendingText(),
        unkept: st.unkept, note: st.note, msg: st.msg, conflict: c.conflict, stale: c.stale || c.scanAt == null || !scanLatest(c),
        start: startState(c), past: st.doc && Array.isArray(st.doc.past) ? st.doc.past : [], run: r ? runModel(r, c) : null };
    }
    function drawCard(force) {
      var el = root.querySelector("#sdtVs");
      if (!el) return;
      var m = modelOf(context()), sig = JSON.stringify(m);
      if (!force && sig === st.sig) return;
      st.sig = sig;
      el.innerHTML = cardHtml(m);
      wireCard();
    }
    function drawForm() {
      var el = root.querySelector("#sdtVsForm");
      if (!el) return;
      var lk = context().locked;
      el.innerHTML = formHtml(st.form);
      st.drawnForm = st.form; st.formLock = lk;
      wireForm();
    }
    function focus(sel) { var el = root.querySelector(sel); if (el && typeof el.focus === "function") el.focus(); }
    function show(sel) { var el = root.querySelector(sel); if (el && typeof el.scrollIntoView === "function") { try { el.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* old browser */ } } }
    function say(text) { if (st.form) st.form.msg = text; var m = root.querySelector("#sdtVsMsg"); if (m) m.textContent = text; }

    // ---- prices and rates
    function loadExtras() {
      var b = big();
      if (!b) return Promise.resolve();
      try {
        return Promise.resolve(b.get(CLOSES_KEY)).then(function (v) {
          if (isObj(v) && isObj(v.series)) st.extra = { series: v.series, at: isObj(v.at) ? v.at : {} };
        }, function () { /* no cache */ });
      } catch (e) { return Promise.resolve(); }
    }
    // the closes of stocks outside the kept scan, back to `from` (D0) — each judged final against when the server fetched it
    function fetchExtras(list, from) {
      var c = context(), seen = {}, tks = [];
      each(list, function (tk) { if (typeof tk === "string" && tk && !seen[tk] && !Object.prototype.hasOwnProperty.call(c.series, tk)) { seen[tk] = true; tks.push(tk); } });
      if (!tks.length) return Promise.resolve(false);
      var days = isDay(from) ? Math.ceil((Date.now() - dayMs(from)) / DAY) + 15 : OHLC_DAYS;
      days = Math.min(OHLC_MAX_DAYS, Math.max(OHLC_DAYS, days));
      var k = 0, got = false;
      function next() {
        if (k >= tks.length) return Promise.resolve();
        var tk = tks[k++];
        return getJson("/api/ohlc?symbol=" + encodeURIComponent(tk) + "&days=" + days, true).then(function (r) {
          if (!r.ok || !isObj(r.body) || !Array.isArray(r.body.bars)) return;
          var fetched = typeof r.body.fetchedAt === "string" ? Date.parse(r.body.fetchedAt) : NaN, at = isFinite(fetched) ? fetched : Date.now();
          var s = E().cleanSeries(r.body.bars, at);
          if (s.length) { st.extra.series[tk] = s; st.extra.at[tk] = at; got = true; }
        }).then(next);
      }
      var workers = [];
      for (var i = 0; i < PARALLEL; i++) workers.push(next());
      return Promise.all(workers).then(function () {
        var b = big();
        if (got && b) { try { return Promise.resolve(b.set(CLOSES_KEY, st.extra)).then(function () { return true; }, function () { return true; }); } catch (e) { return true; } }
        return got;
      });
    }
    function lastRateDay() { var best = null; Object.keys(ratesOf()).forEach(function (d) { if (isDay(d) && (!best || d > best)) best = d; }); return best; }
    // the last day whose ECB rate was already out when the rates were fetched · a day the kept rates hold is final too
    // (fetched after the ECB published, before the 16:00 UTC rule — final review I4) · null
    function settledThrough() {
      if (!st.rates) return null;
      var byTime = new Date(st.rates.fetchedAt - RATE_SETTLED_MS).toISOString().slice(0, 10), last = lastRateDay();
      return last && last > byTime ? last : byTime;
    }
    function needRates(from, newest) {
      var r = st.rates;
      if (!r || r.from > from) return true;
      if (!isDay(newest)) return false;
      var last = lastRateDay();
      return (!last || newest > last) && r.fetchedAt < dayMs(newest) + RATE_SETTLED_MS;
    }
    function ensureRates(from, newest) {
      if (!isDay(from) || !needRates(from, newest)) return Promise.resolve(true);
      var start = new Date(dayMs(from) - 10 * DAY).toISOString().slice(0, 10);
      return getJson(FX_URL + start + "..?base=USD&symbols=THB").then(function (r) {
        if (!r.ok || !isObj(r.body) || !isObj(r.body.rates)) return false;
        var rates = {};
        Object.keys(r.body.rates).forEach(function (d) { var x = isObj(r.body.rates[d]) ? numOf(r.body.rates[d].THB) : null; if (isDay(d) && x != null && x > 0) rates[d] = x; });
        st.rates = { from: start, rates: rates, fetchedAt: Date.now() };
        lsSet(RATES_KEY, JSON.stringify(st.rates));
        return true;
      });
    }

    // ---- the waiting write (the whole doc · shared by every tab of this browser)
    function pendingText() { return lsGet(PENDING_KEY) || st.pendingText; }
    function readPending() {
      var t = pendingText(), d = null;
      try { d = JSON.parse(t || "null"); } catch (e) { d = null; }
      return shapeOk(d) ? d : null;
    }
    function clearPending(text) {
      if (text == null || lsGet(PENDING_KEY) === text) lsDel(PENDING_KEY);
      if (text == null || st.pendingText === text) st.pendingText = null;
      st.unkept = false;
    }
    function queue(doc) {
      var stored = readPending(), next = doc;
      if (stored && isObj(stored.run) && isObj(doc.run) && stored.run.id === doc.run.id) next = P().mergeDocs(stored, doc).doc;
      var text = JSON.stringify(next);
      st.pendingText = text;
      st.unkept = !lsSet(PENDING_KEY, text);
      st.doc = next;
    }
    function read() {
      st.read = "loading";
      drawCard();
      return getJson(DOC_URL).then(function (r) {
        var got = r.ok ? docOf(r.body, st.sawRun) : { error: failReason(r) };
        if (got.error) { st.read = "error"; st.readError = got.error; drawCard(); return false; }
        st.doc = got.doc;
        if (got.doc.run) st.sawRun = true;
        st.read = "ok"; st.readError = null;
        drawCard();
        return true;
      });
    }
    // one at a time · GET fresh → merge → PUT → GET to see it there
    function syncOnce(again) {
      var text = pendingText(), pend = readPending();
      if (!pend) { if (text) clearPending(text); return Promise.resolve(true); }
      st.saving = true; st.saveError = null;
      drawCard();
      function fail(reason) { st.saving = false; st.saveError = reason; drawCard(); return false; }
      return getJson(DOC_URL).then(function (r) {
        if (!r.ok) return fail("อ่านสำเนาบนเซิร์ฟเวอร์ไม่ได้ · " + failReason(r));
        var got = docOf(r.body, st.sawRun);
        if (got.error) return fail(got.error + " จึงไม่ส่งทับ");
        var server = got.doc;
        if (server.run) st.sawRun = true;
        var m = P().mergeDocs(server, pend);
        if (m.restarted) {
          clearPending(text);
          st.doc = server; st.read = "ok"; st.readError = null; st.saving = false; st.note = RESTARTED;
          drawCard();
          return false;
        }
        if (m.dropped.length) st.note = "วันที่ " + m.dropped.map(thDate).join(" · ") + " เครื่องอื่นบันทึกไว้ก่อนแล้ว — ใช้ของเครื่องอื่น";
        var merged = m.doc;
        if (!shapeOk(merged)) return fail("ข้อมูลเทียบในเครื่องนี้ผิดรูป จึงไม่ส่ง");
        if (JSON.stringify(merged).length > MAX_CHARS) return fail("ข้อมูลเทียบใหญ่เกินที่เซิร์ฟเวอร์รับ");
        if (JSON.stringify(merged) === JSON.stringify(server)) {
          clearPending(text);
          st.doc = server; st.saving = false;
          drawCard();
          return true;
        }
        return sendJson(DOC_URL, "PUT", { data: merged }).then(function (w) {
          if (!w.ok) return fail(failReason(w));
          if (merged.run) st.sawRun = true;
          return getJson(DOC_URL).then(function (v) {
            var conf = v.ok && isObj(v.body) && shapeOk(v.body.data) ? v.body.data : null;
            st.saving = false;
            if (!conf || !covers(conf, merged)) {
              // another device wrote at the same moment and its copy won: once more on what is there now
              if (!again) return syncOnce(true);
              return fail("ยังไม่เห็นที่ส่งบนเซิร์ฟเวอร์");
            }
            st.doc = conf; st.read = "ok"; st.readError = null;
            clearPending(text);
            drawCard();
            return true;
          });
        });
      });
    }
    function sync() {
      var go = function () { return syncOnce(false); };
      st.chain = st.chain ? st.chain.then(go, go) : go();
      return st.chain;
    }

    // ---- advancing the book
    function bookTickers(c, r) {
      var seen = {}, out = [];
      function add(tk) { if (typeof tk === "string" && tk && !seen[tk]) { seen[tk] = true; out.push(tk); } }
      each(watchTickers(c), add);
      each(r.settings, function (e) { each(isObj(e) ? e.watchlist : null, function (w) { if (isObj(w)) add(w.ticker); }); });
      return out;
    }
    function updateOnce() {
      var c = context(), r = run();
      if (st.read !== "ok" || !r || st.busy) { drawCard(); return Promise.resolve(); }
      if (c.conflict) { drawCard(); return Promise.resolve(); }
      // PM not read yet: the day's real half would be written as unread — wait for the read
      if (!c.pm || c.pm.state === "loading") { drawCard(); return Promise.resolve(); }
      var series = seriesAll(c), last = P().systemState(r).lastDate;
      var cand = P().tradingDays(series, bookTickers(c, r), last || r.d0);
      var newest = cand.length ? cand[cand.length - 1] : null;
      return ensureRates(r.d0, newest).then(function () {
        var r2 = run();
        if (!r2 || r2.id !== r.id || st.busy) { drawCard(); return; }
        var settled = settledThrough(), cut = {};
        Object.keys(series).forEach(function (tk) {
          cut[tk] = settled ? series[tk].filter(function (b) { return Array.isArray(b) && typeof b[0] === "string" && b[0].slice(0, 10) <= settled; }) : [];
        });
        var res = P().advance(r2, { series: cut, scanAt: c.scanAt, rates: ratesOf(), settings: c.settings, failed: c.failed, pm: pmSleeve(c), writtenAt: Date.now() });
        st.wait = res.waiting;
        if (!st.wait) {
          var lastNow = lastDateOf(res.run) || "", unsettled = cand.filter(function (d) { return d > lastNow && (!settled || d > settled); });
          if (unsettled.length) st.wait = { date: unsettled[0], why: "rate" };
        }
        if (JSON.stringify(res.run) === JSON.stringify(r2)) { drawCard(); return; }
        queue({ v: 1, run: res.run, past: Array.isArray(st.doc.past) ? st.doc.past : [] });
        drawCard();
        return sync();
      });
    }
    function update() {
      if (st.updating) { st.again = true; return st.updating; }
      st.updating = updateOnce().then(null, function () { /* a fetch that threw: the next update tries again */ }).then(function () {
        st.updating = null;
        if (st.again) { st.again = false; return update(); }
      });
      return st.updating;
    }
    // the stocks either portfolio holds (or held) outside the kept scan, and PM's priced holdings (SGOV among them)
    function extraWanted(c, r) {
      var want = [BENCH];   // QQQM bought and held (2026-12-24) — skipped when the kept scan has it (the watchlist)
      each(pmSleeve(c) && pmSleeve(c).holdings, function (h) { if (isObj(h) && h.priced !== false) want.push(h.ticker); });
      if (r) {
        Object.keys(r.start.holdings || {}).forEach(function (tk) { want.push(tk); });
        each(r.book, function (d) {
          if (!isObj(d)) return;
          each(isObj(d.system) ? d.system.trades : null, function (tr) { if (isObj(tr)) want.push(tr.ticker); });
          if (isObj(d.real)) Object.keys(d.real.holdings || {}).forEach(function (tk) { want.push(tk); });
        });
      }
      return want;
    }

    // ---- start / restart (two taps: the button, then the confirmation)
    function openStart(mode) {
      var c = context(), s = startState(c), r = run();
      if (!s.ok || st.busy || (mode === "start") === !!r) return;
      var sleeve = pmSleeve(c), cash = numOf(sleeve.cashThb);
      st.form = { mode: mode, d0: scanLatest(c), oldD0: r ? r.d0 : null, holdings: holdingsText(sleeve),
        cash: cash != null && cash >= 0 ? String(round2(cash)) : "", cashNote: cash != null && cash >= 0 ? "" : "หน้า PM ไม่รู้เงินสดของพอร์ตหุ้นนอก — กรอกเอง (0 ได้)", msg: "" };
      st.msg = ""; st.note = "";
      drawForm(); drawCard();
      show("#sdtVsForm");
      focus("#sdtVsCash");
    }
    function adoptOther(server, note) {
      st.doc = server; clearPending(null); st.form = null; st.note = note;
      drawForm(); drawCard(true);
      return true;
    }
    function begin(f, c, cash) {
      var sleeve = pmSleeve(c), d0 = scanLatest(c), old = run();
      var from = old && f.mode === "restart" && old.d0 < d0 ? old.d0 : d0;
      return fetchExtras(extraWanted(c, null), from).then(function () { return ensureRates(from, d0); }).then(function () {
        var settled = settledThrough();
        if (!settled || settled < d0) return startWhy("no-rate", d0);
        var series = seriesAll(c), rates = ratesOf();
        var s = P().startRun({ id: newId("run"), now: Date.now(), sleeve: sleeve, series: series, rates: rates, d0: d0, cashThb: cash });
        if (!s.ok) return startWhy(s.why, d0);
        // D0's real half is the start as confirmed (the cash corrected here), not PM's cash read again
        var fixed = clone(sleeve);
        fixed.cashThb = cash;
        var adv = P().advance(s.run, { series: series, scanAt: c.scanAt, rates: rates, settings: c.settings, failed: c.failed, pm: fixed, writtenAt: Date.now() });
        if (adv.added.indexOf(d0) < 0) return "ยังบันทึกวันเริ่มไม่ได้ — " + waitText(adv.waiting || { date: d0, why: "prices" });
        return getJson(DOC_URL).then(function (g) {
          if (!g.ok) return "อ่านสำเนาบนเซิร์ฟเวอร์ไม่ได้ · " + failReason(g);
          var got = docOf(g.body, st.sawRun);
          if (got.error) return got.error + " จึงไม่ส่งทับ";
          var server = got.doc, past = server.past.slice();
          if (server.run) st.sawRun = true;
          if (f.mode === "start" && server.run) return adoptOther(server, "เครื่องอื่นเริ่มเทียบไปแล้ว — ใช้รอบนั้น");
          if (f.mode === "restart") {
            if (!server.run || !old || server.run.id !== old.id) return adoptOther(server, RESTARTED);
            past.push(P().summaryOf(server.run, P().valuesOf(server.run, series, rates), lastDateOf(server.run)));
          }
          var doc = { v: 1, run: adv.run, past: past };
          if (!shapeOk(doc) || JSON.stringify(doc).length > MAX_CHARS) return "ข้อมูลเทียบใหญ่เกินที่เซิร์ฟเวอร์รับ";
          st.saving = true;
          drawCard();
          return sendJson(DOC_URL, "PUT", { data: doc }).then(function (w) {
            st.saving = false;
            if (!w.ok) { drawCard(); return failReason(w); }
            st.sawRun = true;
            return getJson(DOC_URL).then(function (v) {
              var conf = v.ok && isObj(v.body) && shapeOk(v.body.data) ? v.body.data : null;
              if (!conf || !conf.run || conf.run.id !== doc.run.id) { drawCard(); return "ส่งแล้วแต่ยังไม่เห็นบนเซิร์ฟเวอร์ — ลองอีกครั้ง"; }
              st.doc = conf; st.wait = adv.waiting;
              clearPending(null);
              st.form = null; st.note = ""; st.msg = f.mode === "restart" ? "เริ่มนับใหม่แล้ว" : "เริ่มเทียบแล้ว";
              drawForm(); drawCard(true);
              return true;
            });
          });
        });
      });
    }
    function go() {
      var f = st.form;
      if (!f || (f.mode !== "start" && f.mode !== "restart") || st.busy) return null;
      var c = context(), s = startState(c);
      if (!s.ok) { say(s.why); return null; }
      var el = root.querySelector("#sdtVsCash"), raw = el ? trim(el.value).replace(/[,\s฿]/g, "") : "";
      if (!/^\d+(\.\d+)?$/.test(raw)) { say("ใส่เงินสดเป็นตัวเลขบาท 0 ขึ้นไป"); return null; }
      f.cash = el.value;
      st.busy = true;
      say("กำลังเริ่ม…");
      return begin(f, c, round2(Number(raw))).then(null, function (e) { return "เริ่มไม่ได้ — " + String((e && e.message) || e || ""); }).then(function (res) {
        st.busy = false;
        if (res !== true && st.form === f) say(res || "เริ่มไม่ได้");
        return res === true;
      });
    }

    // ---- money in / out
    function openFlow(sign, pre) {
      var c = context(), r = run();
      if (c.locked || !r) return;
      st.form = { mode: "flow", sign: sign, date: pre && pre.date ? pre.date : today(), thb: pre && pre.thb ? pre.thb : "", note: "", last: lastDateOf(r), today: today(), msg: "" };
      st.msg = ""; st.armDel = null;
      drawForm(); drawCard();
      show("#sdtVsForm");
      focus("#sdtVsFlowThb");
    }
    function saveFlow() {
      var f = st.form, c = context(), r = run();
      if (!f || f.mode !== "flow" || c.locked || !r) return null;
      function val(sel) { var el = root.querySelector(sel); return el ? String(el.value == null ? "" : el.value) : ""; }
      var date = trim(val("#sdtVsFlowDate")), raw = trim(val("#sdtVsFlowThb")).replace(/[,\s฿]/g, ""), note = trim(val("#sdtVsFlowNote"));
      f.date = date; f.thb = val("#sdtVsFlowThb"); f.note = note;
      if (!isDay(date) || date > today()) { say("วันที่ต้องไม่เกินวันนี้ (เวลาสหรัฐ)"); return null; }
      if (date < r.d0) { say("วันที่ต้องไม่ก่อนวันเริ่มเทียบ (" + thDate(r.d0) + ")"); return null; }
      if (!/^\d*\.?\d+$/.test(raw) || !(Number(raw) > 0)) { say("ใส่จำนวนเงินเป็นตัวเลขบาทมากกว่า 0"); return null; }
      if (note.length > NOTE_MAX) { say("หมายเหตุยาวเกิน " + NOTE_MAX + " ตัวอักษร"); return null; }
      var t = nowIso(), rec = { id: newId("flow"), date: date, thb: f.sign * round2(Number(raw)), createdAt: t, updatedAt: t };
      if (note) rec.note = note;
      var doc = clone(st.doc);
      doc.run.flows.push(rec);
      queue(doc);
      st.form = null; st.msg = ""; st.note = "";
      drawForm(); drawCard(true);
      show("#sdtVs");
      return sync().then(function (ok) { if (ok) { st.msg = f.sign > 0 ? "บันทึกเงินเข้าแล้ว" : "บันทึกเงินออกแล้ว"; drawCard(); } return ok; });
    }
    // a record the book has applied cannot go (its day is final) — a record the other way is the way back
    function delFlow(id) {
      var c = context(), r = run();
      if (c.locked || !r || typeof id !== "string") return null;
      if (!P().flowEditable(r, id)) {
        var used = null;
        each(r.book, function (d) { if (!used && isObj(d) && Array.isArray(d.flowIds) && d.flowIds.indexOf(id) >= 0) used = d.date; });
        st.msg = used ? "ใช้ไปแล้วในวันที่ " + thDate(used) + " — ลบไม่ได้ บันทึกรายการกลับทิศแทน" : "ลบรายการนี้ไม่ได้";
        st.armDel = null;
        drawCard();
        return null;
      }
      if (st.armDel !== id) { st.armDel = id; st.msg = ""; drawCard(); return null; }
      st.armDel = null;
      var doc = clone(st.doc), t = nowIso();
      each(doc.run.flows, function (x) { if (isObj(x) && x.id === id) { x.deletedAt = t; x.updatedAt = t; } });
      queue(doc);
      drawCard(true);
      return sync().then(function (ok) { if (ok) { st.msg = "ลบรายการแล้ว"; drawCard(); } return ok; });
    }
    function fillHint(i) {
      var c = context(), r = run();
      if (c.locked || !r) return;
      var h = P().cashHints(r, seriesAll(c), ratesOf())[i];
      if (!h) return;
      openFlow(h.thb > 0 ? 1 : -1, { date: h.to, thb: String(Math.round(Math.abs(h.thb))) });
    }

    // ---- wiring
    function wireCard() {
      each(root.querySelectorAll(".sdt-vs-start"), function (b) { b.addEventListener("click", function () { openStart("start"); }); });
      each(root.querySelectorAll(".sdt-vs-restart"), function (b) { b.addEventListener("click", function () { openStart("restart"); }); });
      each(root.querySelectorAll(".sdt-vs-in"), function (b) { b.addEventListener("click", function () { openFlow(1); }); });
      each(root.querySelectorAll(".sdt-vs-out"), function (b) { b.addEventListener("click", function () { openFlow(-1); }); });
      each(root.querySelectorAll(".sdt-vs-del"), function (b) { b.addEventListener("click", function () { delFlow(b.getAttribute("data-id")); }); });
      each(root.querySelectorAll(".sdt-vs-hint-fill"), function (b) { b.addEventListener("click", function () { fillHint(Number(b.getAttribute("data-i"))); }); });
      each(root.querySelectorAll(".sdt-vs-retry"), function (b) { b.addEventListener("click", function () { sync(); }); });
      each(root.querySelectorAll(".sdt-vs-more"), function (d) {
        d.addEventListener("toggle", function () { var k = d.getAttribute("data-vs"); if (d.open) st.openSet[k] = true; else delete st.openSet[k]; });
      });
    }
    function wireForm() {
      each(root.querySelectorAll(".sdt-vs-go"), function (b) { b.addEventListener("click", go); });
      each(root.querySelectorAll(".sdt-vs-flow-save"), function (b) { b.addEventListener("click", saveFlow); });
      each(root.querySelectorAll(".sdt-vs-cancel"), function (b) { b.addEventListener("click", function () { if (st.busy) return; st.form = null; drawForm(); drawCard(); }); });
      var cash = root.querySelector("#sdtVsCash");
      if (cash) cash.addEventListener("keydown", function (e) { if (e && e.key === "Enter") { if (e.preventDefault) e.preventDefault(); go(); } });
      var d = root.querySelector("#sdtVsFlowDate");
      if (d) {
        var follow = function () {
          if (!st.form) return;
          st.form.date = d.value;
          var w = root.querySelector("#sdtVsFlowWhen");
          if (w) w.textContent = whenText(d.value, st.form.last);
        };
        d.addEventListener("input", follow);
        d.addEventListener("change", follow);
      }
      each([root.querySelector("#sdtVsFlowThb"), root.querySelector("#sdtVsFlowNote")], function (el) {
        if (el) el.addEventListener("keydown", function (e) { if (e && e.key === "Enter") { if (e.preventDefault) e.preventDefault(); saveFlow(); } });
      });
    }

    return {
      open: function () {
        if (st.opened) return st.opened;
        drawCard(true); drawForm();
        st.opened = loadExtras().then(read).then(function () { return pendingText() ? sync() : true; }).then(function () { drawCard(); });
        return st.opened;
      },
      // the page redrawn (the lock changed …): the card always; the form only when the lock changed or it closed — a form
      //   opened before the lock goes (its fields hold baht)
      draw: function () {
        var lk = context().locked;
        if (st.form && lk && !st.formLock && !st.busy) st.form = null;
        drawCard(true);
        if (st.drawnForm !== st.form || st.formLock !== lk) drawForm();
      },
      update: update,
      // Refresh / Scan Signals: the outside closes first, then the book
      refresh: function () {
        var c = context(), r = run();
        return fetchExtras(extraWanted(c, r), r ? r.d0 : scanLatest(c)).then(null, function () { return false; }).then(update);
      },
      sync: sync,
      _state: st
    };
  }

  window.SystemDailyTradingVs = { VERSION: VERSION, DOC_URL: DOC_URL, PENDING_KEY: PENDING_KEY, RATES_KEY: RATES_KEY, attach: attach, cardHtml: cardHtml, formHtml: formHtml };
})();
