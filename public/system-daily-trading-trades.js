(function () {
  "use strict";
  // ============================================================
  // System Daily Trading — the real trades card: fills kept with Decision Journal, round trips, profit (2026-12-17)
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md ("Seventh round")
  //
  // The user: "อยาก track ได้ด้วยว่า กำไร ขาดทุน แต่ละไม้เท่าไหร่ แล้วรวมทั้งหมด" — choices: keep the fills with Decision
  //   Journal's trades (one place, seen on both pages) · one ไม้ = a round trip · baht as the broker took it · price vs
  //   the signal · the win rate · the system, exactly.
  // Where: GET/PUT /api/portfolio?doc=journal (the journal's own document — the ONLY thing this page writes; AI Portfolio
  //   Manager is never written). A fill is a trade tagged source "sdt" with thb (the broker's baht) and signal (the scan
  //   row it came from — its close and what the system said). The math is system-trading-ledger.js.
  // Saving (the rule the journal page lives by): queued one at a time · GET the server's copy fresh · merge by id, the
  //   newer updatedAt wins (DecisionJournal.mergeDocs) · keep every document-level key this page does not know
  //   (haLaunchedAt of the home action box) · check the item and the size · PUT · GET again to see it is there. A fill
  //   waits in localStorage sdtJournalPending_v1 until then — shown at once, said "not on the server yet", sent again on
  //   the next open or by the retry button. Nothing is dropped before the server has it. The queue is one for every tab
  //   of this browser (what is stored ∪ what this tab holds, by id, the newer wins); a queue that cannot be stored is
  //   said on the card. "Saved" is said only once the server has it. Only { data: null } is an empty journal — an answer
  //   without data, or null after this page read a journal with something in it, is refused (a PUT would wipe it).
  //   Confirmed fills go to sdtJournalSent_v1 and are looked for once more on the next open: one Decision Journal wrote
  //   an older copy over is sent again.
  // The day of a fill is the US trading day (New York's date). A fill typed by hand keeps as its signal the kept close
  //   of the trading day before (or the one before that, a holiday) — an older kept close is not its signal.
  // Privacy Lock: baht, share counts and dollar amounts (shares × price) are masked; prices, percentages and the win
  //   rate stay. While locked a fill cannot be edited, deleted or counted in (its numbers would go into a field), a
  //   form opened from a signal is not filled with the system's share count, ขายหมด is disabled, and a form opened before
  //   the lock goes when it comes. No ฿ in a title or an aria-label.
  // Two slots of the page: #sdtTrades (the card — redrawn when its figures change) and #sdtTrForm (the form — redrawn
  //   only when it opens, closes or the lock changes, so what is half-typed stays; ขายหมด and the baht hint follow the
  //   fields in place).
  // Browser only: window.SystemDailyTradingTrades. ES5.
  // ============================================================
  // 2026-12-18 (sdtt-2) — บันทึกว่าไม่ทำ: a signal the user chose not to act on is a Decision Journal ENTRY (not a trade):
  //   ถือต่อ (SELL · REDUCE · เติมกลับ) or ไม่ทำอะไร (BUY), the reason as its plan, Model 7C's judgment of the day frozen
  //   like the journal's own, tagged source "sdt" with the signal it answers { kind, since, date, close }. It waits in a
  //   queue of its own (sdtJournalPendingEntries_v1 · same rules as the fills') and goes up with the fills, in the same
  //   PUT. The skips every page reads (system-trading-store.js sdtSkips_v1) are written from the journal read here and
  //   the queue — the signals card leaves the skipped ones out, and the menu, /home and the banner their alerts. เอากลับมา
  //   deletes the entry as the journal deletes (a tombstone).
  var VERSION = "sdtt-2";
  var DOC_URL = "/api/portfolio?doc=journal";
  var PENDING_KEY = "sdtJournalPending_v1";
  var PENDING_E_KEY = "sdtJournalPendingEntries_v1";   // = SystemTradingStore.KEYS.skipQueue
  var SENT_E_KEY = "sdtJournalSentEntries_v1";
  var SENT_KEY = "sdtJournalSent_v1";   // fills the server confirmed — looked for again on the next open
  var SENT_MAX = 200;
  var LOCKED_ALL = "ปลดล็อกก่อนเติมจำนวนที่ถือ";
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var NOTE_MAX = 200;
  var THB_TOLERANCE = 0.25;   // baht more than 25% away from shares × price × today's rate: asked once more (a slip of the field?)
  var TICKER_RE = /^[A-Z][A-Z0-9.-]{0,9}$/;
  var ACTION_NAME = { SELL: "SELL", REDUCE: "REDUCE 50%", BUY: "BUY", TOPUP: "เติมกลับ" };
  var DOTS_MAX = 30;
  var LOCKED_EDIT = "ปลดล็อกก่อนแก้ไม้";
  // บันทึกว่าไม่ทำ (2026-12-18): the reasons to tap — one at a time, none required (the label is the entry's plan, a note
  //   typed goes after it) — a sell's (SELL · REDUCE 50%) and a buy's (BUY · เติมกลับ)
  var SKIP_WHY = {
    sell: [["keep", "อยากถือต่อ"], ["wait", "รอดูอีกสักวันสองวัน"], ["distrust", "ไม่เชื่อสัญญาณนี้"]],
    buy: [["cash", "ไม่มีเงิน / ใช้เงินที่อื่น"], ["wait", "รอดูอีกสักวันสองวัน"], ["distrust", "ไม่เชื่อสัญญาณนี้"]]
  };
  // what not acting on it is, in the journal's words: a stock held stays held (ถือต่อ) · a buy not made is ไม่ทำอะไร
  var SKIP_ACTION = { SELL: "hold", REDUCE: "hold", TOPUP: "hold", BUY: "none" };
  var SKIP_DOES = { SELL: "ถือต่อ", REDUCE: "ถือต่อ", TOPUP: "ไม่เติม", BUY: "ไม่ซื้อ" };
  var SKIP_KINDS = ["SELL", "REDUCE", "BUY", "TOPUP"];

  function L() { return window.SystemTradingLedger; }
  function DJ() { return window.DecisionJournal; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function each(list, fn) { for (var i = 0; list && i < list.length; i++) fn(list[i], i); }
  function trim(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, ""); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function nowIso() { return new Date().toISOString(); }
  // the US trading day now — New York's date, not this computer's (03:00 in Bangkok is still the evening before there)
  var NY_DAY = null;
  function today() {
    try {
      if (!NY_DAY) NY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
      var s = NY_DAY.format(new Date());
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    } catch (e) { /* a browser without time-zone data */ }
    return new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);   // New York's winter offset
  }
  // now in Bangkok "YYYY-MM-DDTHH:MM" — what Model 7C's judge (DecisionJournal.judge7C) counts a bar as closed by (no
  //   daylight saving there: UTC+7)
  function bangkokNow() { return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16); }
  // the weekday before a YYYY-MM-DD (UTC calendar)
  function prevWeekday(ymd) {
    var t = Date.parse(ymd + "T00:00:00Z"), d;
    do { t -= 864e5; d = new Date(t).getUTCDay(); } while (d === 0 || d === 6);
    return new Date(t).toISOString().slice(0, 10);
  }

  // ---------------------------------------------------------------- formats
  function thDate(d) {
    if (typeof d !== "string" || d.length < 10) return "—";
    var p = d.split("-"), y = +p[0], cur = new Date().getFullYear();
    return (+p[2]) + " " + MO[+p[1] - 1] + (y !== cur ? " " + String(y + 543).slice(-2) : "");
  }
  function num(v, max) { return v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: max }); }
  function baht(v, lock) { return v == null ? "—" : lock ? "฿XXX" : "฿" + Math.round(v).toLocaleString("en-US"); }
  // profit: the sign stays visible under the lock only through the percentage beside it
  function pnlBaht(v, lock) {
    if (v == null) return "—";
    if (lock) return "฿XXX";
    var r = Math.round(v);
    return (r > 0 ? "+" : r < 0 ? "−" : "") + "฿" + Math.abs(r).toLocaleString("en-US");
  }
  function usd(v, lock) {
    if (v == null) return "—";
    if (lock) return "$XXX";
    var a = Math.abs(v);
    return (v > 0.004 ? "+" : v < -0.004 ? "−" : "") + "$" + a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function px(v) { return v == null ? "—" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }); }
  function qtyText(v, lock) { return v == null ? "—" : lock ? "XXX" : num(v, 6); }
  function pct(v, dp) { if (v == null) return "—"; var d = dp == null ? 2 : dp, r = Number(v.toFixed(d)); return (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(d) + "%"; }
  function tone(v) { if (v == null) return ""; var r = Math.round(v * 100) / 100; return r > 0 ? " sdt-up" : r < 0 ? " sdt-dn" : ""; }
  function rateText(v) { return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }); }
  // a number field's text → a number > 0 · blank → null · anything else → undefined (a typo, not "cleared")
  function posField(raw, bad) {
    if (bad) return undefined;
    var s = trim(raw).replace(/,/g, "");
    if (s === "") return null;
    if (!/^\d*\.?\d+$/.test(s)) return undefined;
    var n = Number(s);
    return isFinite(n) && n > 0 ? n : undefined;
  }
  function isYmd(s) { return L()._internal.isYmd(s); }

  // ---------------------------------------------------------------- what the page hands over
  // ctx = { locked, series: { TK: [[date, close], …] } (the kept scan), fx: { thb, date } | null, tickers }
  function pricesOf(series) {
    var out = {};
    if (!isObj(series)) return out;
    Object.keys(series).forEach(function (tk) {
      var s = series[tk];
      if (!Array.isArray(s) || !s.length) return;
      var last = s[s.length - 1];
      if (Array.isArray(last) && typeof last[1] === "number") out[tk] = { close: last[1], date: last[0] };
    });
    return out;
  }
  // the close the system acted on for a fill typed by hand: the last kept bar before the day it was traded (the signal of
  // close D is traded in the US session of D + 1) — only when that bar is the trading day before, or the one before that
  // (a holiday between): a kept scan that ends earlier is not this fill's signal → null, as when none is kept
  function closeBefore(series, tk, date) {
    var s = isObj(series) && Array.isArray(series[tk]) ? series[tk] : null;
    if (!s || !isYmd(date)) return null;
    var oldest = prevWeekday(prevWeekday(date));
    for (var i = s.length - 1; i >= 0; i--) {
      if (Array.isArray(s[i]) && s[i][0] < date && typeof s[i][1] === "number" && s[i][1] > 0) return s[i][0] >= oldest ? { date: s[i][0], close: s[i][1] } : null;
    }
    return null;
  }
  // a scan row → the signal kept with its fill: the close, the action, and what the system said to trade (|delta|)
  function signalOfRow(r) {
    if (!r || typeof r.close !== "number" || !(r.close > 0)) return null;
    var notes = Array.isArray(r.notes) ? r.notes : [];
    var action = r.action === "HOLD" && notes.indexOf("topup") >= 0 ? "TOPUP" : r.action;
    var thb = typeof r.deltaAllocation === "number" && r.deltaAllocation !== 0 ? Math.abs(r.deltaAllocation) : null;
    var sh = typeof r.deltaShares === "number" && r.deltaShares !== 0 ? Math.abs(r.deltaShares) : null;
    return { date: typeof r.date === "string" ? r.date : null, close: r.close, action: action, thb: thb, shares: sh };
  }

  // ---------------------------------------------------------------- the journal document
  function isDocShape(d) { return isObj(d) && d.v === DJ().VERSION && Array.isArray(d.entries) && Array.isArray(d.trades); }
  function hasItems(d) { return !!d && (d.entries.length > 0 || d.trades.length > 0); }
  // a GET's JSON → { doc } or { error }. Only { data: null } is "no journal yet" — an answer without the data key is not
  // one (a proxy's page, an API that changed), and neither is null once this page has read a journal with something in
  // it: a PUT on either would write the whole journal over with this page's fills
  function docOf(body, sawItems) {
    if (!isObj(body) || !Object.prototype.hasOwnProperty.call(body, "data")) return { error: "เซิร์ฟเวอร์ตอบกลับไม่มีข้อมูลบันทึก" };
    if (body.data == null) return sawItems ? { error: "เซิร์ฟเวอร์ตอบว่าไม่มีบันทึก ทั้งที่หน้านี้เพิ่งอ่านเจอบันทึก" } : { doc: DJ().emptyDoc() };
    if (!isDocShape(body.data)) return { error: "ข้อมูลบนเซิร์ฟเวอร์ผิดรูป" };
    return { doc: body.data };
  }
  function updatedOf(x) { return x && typeof x.updatedAt === "string" ? x.updatedAt : ""; }
  // the server's trades with the fills still waiting laid over them (by id, the newer wins — the journal's own rule)
  function tradesOf(doc, pending) {
    var by = Object.create(null), ids = [];
    function take(list) {
      each(list, function (x) {
        if (!isObj(x) || typeof x.id !== "string" || !x.id) return;
        if (!by[x.id]) { ids.push(x.id); by[x.id] = x; return; }
        if (updatedOf(x) >= updatedOf(by[x.id])) by[x.id] = x;
      });
    }
    take(doc && Array.isArray(doc.trades) ? doc.trades : []);
    take(pending);
    return ids.map(function (id) { return by[id]; });
  }
  // the server's entries with the ones still waiting laid over them (the same rule)
  function entriesOf(doc, pending) { return tradesOf({ trades: doc && Array.isArray(doc.entries) ? doc.entries : [] }, pending); }
  // list = "trades" (a fill) | "entries" (a skip, 2026-12-18)
  function covered(doc, item, list) {
    var found = null;
    each(doc && doc[list || "trades"], function (x) { if (isObj(x) && x.id === item.id) found = x; });
    return !!found && updatedOf(found) >= updatedOf(item);
  }
  // DecisionJournal.mergeDocs keeps v · updatedAt · entries · trades only: every other key of the server's copy goes back
  //   pendE = the entries waiting (2026-12-18 · none → [])
  function mergeKeep(server, pend, pendE) {
    var D = DJ();
    var merged = D.mergeDocs(server, { v: D.VERSION, updatedAt: nowIso(), entries: Array.isArray(pendE) ? pendE : [], trades: pend });
    Object.keys(server).forEach(function (k) {
      if (k !== "v" && k !== "updatedAt" && k !== "entries" && k !== "trades") merged[k] = server[k];
    });
    return merged;
  }

  // ---------------------------------------------------------------- network (the journal's own helpers, same shape)
  function asResult(p) {
    return p.then(function (resp) {
      var status = resp && typeof resp.status === "number" ? resp.status : 0;
      return resp.json().then(function (body) { return { ok: !!resp.ok, status: status, body: body }; },
        function () { return { ok: false, status: status, body: null, badJson: true }; });
    }, function (e) { return { ok: false, status: 0, body: null, netError: String((e && e.message) || e || "") }; });
  }
  function getJson(url) { var p; try { p = fetch(url, { cache: "no-store" }); } catch (e) { p = Promise.reject(e); } return asResult(p); }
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
  function readList(key) {
    var raw = lsGet(key), list;
    try { list = JSON.parse(raw || "[]"); } catch (e) { list = []; }
    return Array.isArray(list) ? list.filter(function (x) { return isObj(x) && typeof x.id === "string" && x.id; }) : [];
  }
  // two lists of fills as one: by id, the newer updatedAt wins
  function unionById(a, b) { return tradesOf({ trades: a }, b); }

  // ---------------------------------------------------------------- drawing (pure: model + view → html)
  function syncHtml(m) {
    var out = [];
    if (m.read === "loading" && !m.hasDoc) out.push('<span class="sdt-tr-sync">กำลังอ่านไม้จาก Decision Journal…</span>');
    if (m.read === "error") out.push('<span class="sdt-tr-sync sdt-tr-bad">อ่าน Decision Journal ไม่ได้ — ' + esc(m.readError || "") + (m.hasDoc ? " · แสดงที่อ่านได้ครั้งล่าสุด" : "") + "</span>");
    if (m.saving) out.push('<span class="sdt-tr-sync">กำลังบันทึกขึ้นเซิร์ฟเวอร์…</span>');
    var waiting = [];
    if (m.pendingN) waiting.push(m.pendingN + " ไม้");
    if (m.pendingEN) waiting.push(m.pendingEN + " บันทึกว่าไม่ทำ");
    if (waiting.length && !m.saving) {
      out.push('<span class="sdt-tr-sync sdt-tr-bad">ยังไม่ถึงเซิร์ฟเวอร์ ' + waiting.join(" · ") + (m.saveError ? " — " + esc(m.saveError) : "") +
        ' <button type="button" class="gc-btn gc-btn-ghost sdt-tr-retry">ส่งอีกครั้ง</button></span>');
    }
    if (waiting.length && m.unkept) out.push('<span class="sdt-tr-sync sdt-tr-bad">เก็บไว้ในเบราว์เซอร์นี้ไม่ได้ (พื้นที่เต็มหรือถูกปิดไว้) — ถ้าปิดหน้านี้ก่อนส่งถึงเซิร์ฟเวอร์ ไม้ที่ค้างจะหาย</span>');
    if (m.msg) out.push('<span class="sdt-tr-sync sdt-tr-ok">' + esc(m.msg) + "</span>");
    return out.length ? '<p class="sdt-tr-syncs" role="status">' + out.join("") + "</p>" : "";
  }
  function heroHtml(s, res, view, lock) {
    var openNoPrice = res.cycles.filter(function (c) { return c.open && c.unrealizedThb === null; }).map(function (c) { return c.ticker; });
    var big = s.totalThb != null ? s.totalThb : s.realizedThb, bigPct = s.totalThb != null ? s.totalPct : (s.boughtThb > 0 ? s.realizedThb / s.boughtThb * 100 : null);
    var fx = view.fx && typeof view.fx.thb === "number" ? view.fx : null;
    var lastDate = null;
    res.cycles.forEach(function (c) { if (c.open && c.price && c.price.date && (!lastDate || c.price.date > lastDate)) lastDate = c.price.date; });
    var split;
    if (!s.open) split = "ปิดครบทุกไม้แล้ว — เป็นกำไร/ขาดทุนที่รับรู้แล้วทั้งหมด";
    else if (s.unrealizedThb != null) {
      split = "รับรู้แล้ว " + pnlBaht(s.realizedThb, lock) + " · ลอยตัว ≈ " + pnlBaht(s.unrealizedThb, lock) +
        " (ราคาปิด" + (lastDate ? " " + thDate(lastDate) : "ล่าสุด") + (fx ? " · USD/THB " + rateText(fx.thb) + " ECB" : "") + ")";
    } else {
      split = "รับรู้แล้ว " + pnlBaht(s.realizedThb, lock) + " · ลอยตัวยังไม่รู้ — " +
        (fx ? "ไม่มีราคาปิดของ " + esc(openNoPrice.join(", ")) + " (กด Refresh / Scan Signals)" : "ยังไม่มีอัตรา USD/THB (กด Refresh / Scan Signals)");
    }
    return '<div class="sdt-tr-hero"><span class="sdt-tr-lbl">' + (s.totalThb != null || !s.open ? "กำไร / ขาดทุนรวม" : "รับรู้แล้ว") + "</span>" +
      '<b class="gc-num sdt-tr-total' + tone(big) + '">' + pnlBaht(big, lock) + "</b>" +
      '<span class="sdt-tr-pct' + tone(bigPct) + '">' + pct(bigPct) + "</span>" +
      '<span class="sdt-tr-split">' + split + "</span>" +
      '<span class="sdt-tr-basis">% = กำไร ÷ เงินบาทที่ซื้อทั้งหมด · ตามยอดบาทที่โบรกตัด/จ่ายจริง (รวมค่าธรรมเนียม)</span></div>';
  }
  function winsHtml(s, res, lock) {
    if (!s.closed) return '<p class="sdt-tr-wins">ยังไม่มีไม้ที่ปิดแล้ว — อัตราชนะจะขึ้นเมื่อขายหมดไม้แรก</p>';
    var closed = res.cycles.filter(function (c) { return !c.open; }).slice().sort(function (a, b) { return a.end < b.end ? -1 : a.end > b.end ? 1 : 0; });
    var dots = closed.slice(-DOTS_MAX).map(function (c) {
      var r = Math.round(c.pnlThb * 100) / 100;
      return '<span class="sdt-dot ' + (r > 0 ? "sdt-dot-w" : r < 0 ? "sdt-dot-l" : "sdt-dot-f") + '"></span>';
    }).join("");
    var parts = ["<b>ชนะ " + s.wins + "</b> จาก " + s.closed + " ไม้ที่ปิดแล้ว" + (s.flats ? " (เสมอ " + s.flats + ")" : "")];
    if (s.avgWinThb != null) parts.push("ไม้ชนะเฉลี่ย " + pnlBaht(s.avgWinThb, lock) + ' <span class="sdt-up">' + pct(s.avgWinPct, 1) + "</span>");
    if (s.avgLossThb != null) parts.push("ไม้แพ้เฉลี่ย " + pnlBaht(s.avgLossThb, lock) + ' <span class="sdt-dn">' + pct(s.avgLossPct, 1) + "</span>");
    return '<p class="sdt-tr-wins" aria-label="ชนะ ' + s.wins + " จาก " + s.closed + ' ไม้ที่ปิดแล้ว"><span class="sdt-dots" aria-hidden="true">' + dots +
      (closed.length > DOTS_MAX ? "…" : "") + "</span>" + parts.join(" · ") + "</p>";
  }
  function slipWords(side, v) {
    var r = Number(v.toFixed(2));
    if (r === 0) return side === "buy" ? "ซื้อตรงราคาสัญญาณ" : "ขายตรงราคาสัญญาณ";
    if (side === "buy") return r > 0 ? "ซื้อแพงกว่าสัญญาณ " + Math.abs(r).toFixed(2) + "%" : "ซื้อถูกกว่าสัญญาณ " + Math.abs(r).toFixed(2) + "%";
    return r > 0 ? "ขายได้ต่ำกว่าสัญญาณ " + Math.abs(r).toFixed(2) + "%" : "ขายได้สูงกว่าสัญญาณ " + Math.abs(r).toFixed(2) + "%";
  }
  function execHtml(s) {
    var parts = [];
    if (s.buySlipPct != null) parts.push('<span class="' + (s.buySlipPct > 0.005 ? "sdt-dn" : s.buySlipPct < -0.005 ? "sdt-up" : "") + '">' + slipWords("buy", s.buySlipPct) + "</span> โดยเฉลี่ย (" + s.buySlipN + " ครั้ง)");
    if (s.sellSlipPct != null) parts.push('<span class="' + (s.sellSlipPct > 0.005 ? "sdt-dn" : s.sellSlipPct < -0.005 ? "sdt-up" : "") + '">' + slipWords("sell", s.sellSlipPct) + "</span> โดยเฉลี่ย (" + s.sellSlipN + " ครั้ง)");
    if (s.sizeRatio != null) parts.push("ขนาดเฉลี่ย " + Math.round(s.sizeRatio * 100) + "% ของที่ระบบบอก (" + s.sizeN + " ครั้ง)");
    if (!parts.length) return "";
    return '<p class="sdt-tr-exec"><b>เทียบกับสัญญาณ</b> ' + parts.join(" · ") + "</p>";
  }
  function keyOf(c) { return c.ticker + "|" + c.start + "|" + (c.fills[0] ? c.fills[0].id : ""); }
  function fillRow(f, lock) {
    var vs = [];
    if (f.slipPct != null) vs.push('<span class="' + (f.slipPct > 0.005 ? "sdt-dn" : f.slipPct < -0.005 ? "sdt-up" : "") + '">' + slipWords(f.side, f.slipPct) + "</span>");
    if (f.sizeRatio != null) vs.push(Math.round(f.sizeRatio * 100) + "% ของขนาดที่ระบบบอก");
    var sigTxt = f.signal ? (f.signal.action ? (ACTION_NAME[f.signal.action] || f.signal.action) + " " : "") + px(f.signal.close) + (f.signal.date ? " (" + thDate(f.signal.date) + ")" : "") : "";
    return '<tr class="sdt-fill sdt-fill-' + f.side + (f.oversold ? " sdt-fill-over" : "") + '" data-fill="' + esc(f.id) + '">' +
      '<td class="sdt-fill-d">' + thDate(f.date) + '</td><td class="sdt-fill-s">' + (f.side === "buy" ? "ซื้อ" : "ขาย") + "</td>" +
      '<td class="gc-cell-num sdt-fill-q">' + qtyText(f.qty, lock) + '</td><td class="gc-cell-num sdt-fill-p">' + px(f.price) + "</td>" +
      '<td class="gc-cell-num sdt-fill-b">' + baht(f.thb, lock) + "</td>" +
      '<td class="sdt-fill-vs">' + (sigTxt ? '<span class="sdt-fill-sig">' + sigTxt + "</span>" : '<span class="sdt-fill-sig">ไม่มีราคาสัญญาณ</span>') +
      (vs.length ? "<span>" + vs.join(" · ") + "</span>" : "") + (f.oversold ? '<span class="sdt-tr-bad">ขายเกินที่ถือ — คิดเท่าที่ถือ</span>' : "") + "</td>" +
      '<td class="sdt-fill-e"><button type="button" class="gc-btn gc-btn-ghost sdt-tr-edit" data-id="' + esc(f.id) + '"' + (lock ? ' disabled aria-label="' + LOCKED_EDIT + '"' : ' aria-label="แก้ไม้' + (f.side === "buy" ? "ซื้อ " : "ขาย ") + esc(f.date) + '"') + ">แก้</button></td></tr>";
  }
  function exactHtml(c, lock) {
    var e = c.exact;
    if (!e) {
      var noSig = c.fills.some(function (f) { return !f.signal; });
      return '<p class="sdt-cy-exact sdt-cy-muted">เทียบกับระบบเป๊ะไม่ได้ — ' + (noSig ? "มีรายการที่ไม่มีราคาสัญญาณ" : "ยังไม่มีราคาปิดล่าสุด") + "</p>";
    }
    var parts = ["ราคาหุ้นล้วน (USD) " + pct(e.actual.pct), "ถ้าได้ราคาสัญญาณ " + pct(e.atSignal.pct)];
    if (e.system) parts.push("<b>ระบบเป๊ะ</b> (ขนาดตามระบบ) " + pct(e.system.pct));
    var why = ["ต่างเพราะราคา " + usd(e.priceEffectUsd, lock)];
    if (e.sizeEffectUsd != null) why.push("เพราะขนาด " + usd(e.sizeEffectUsd, lock));
    return '<p class="sdt-cy-exact">' + parts.join(" · ") + " — " + why.join(" · ") + "</p>";
  }
  function cycleHtml(c, lock, openSet) {
    var key = keyOf(c), n = c.fills.length;
    var when = c.open ? "ตั้งแต่ " + thDate(c.start) : thDate(c.start) + " – " + thDate(c.end);
    var e = c.exact, gap = "";
    var ref = e ? (e.system || e.atSignal) : null;
    if (e && ref && e.actual.pct != null && ref.pct != null) {
      var d = Number((e.actual.pct - ref.pct).toFixed(1));
      gap = '<span class="sdt-cy-sys' + (d < 0 ? " sdt-dn" : d > 0 ? " sdt-up" : "") + '">' + (d === 0 ? "เท่า" + (e.system ? "ระบบเป๊ะ" : "ราคาสัญญาณ") : (d < 0 ? "ต่ำกว่า" : "สูงกว่า") + (e.system ? "ระบบเป๊ะ " : "ราคาสัญญาณ ") + Math.abs(d).toFixed(1) + " จุด") + "</span>";
    }
    var pnl = c.pnlThb == null ? '<span class="sdt-cy-pnl">ยังไม่รู้ (ไม่มีราคา)</span>'
      : '<span class="sdt-cy-pnl' + tone(c.pnlThb) + '">' + (c.open ? "≈ " : "") + pnlBaht(c.pnlThb, lock) + " <small>" + pct(c.pnlPct) + "</small></span>";
    var held = c.open ? '<p class="sdt-cy-held">ถือ ' + qtyText(c.qty, lock) + " หุ้น · ต้นทุนบาทที่เหลือ " + baht(c.costThb, lock) +
      (c.markThb != null ? " · มูลค่า ≈ " + baht(c.markThb, lock) + " (ราคาปิด " + (c.price && c.price.date ? thDate(c.price.date) + " " : "") + px(c.price.close) + ")" : "") +
      (c.realizedThb ? " · รับรู้จากที่ขายไปแล้ว " + pnlBaht(c.realizedThb, lock) : "") + "</p>" : "";
    return '<details class="sdt-cy sdt-cy-' + (c.open ? "open" : "closed") + '" data-cy="' + esc(key) + '"' + (openSet[key] ? " open" : "") + ">" +
      '<summary class="sdt-cy-sum"><span class="sdt-cy-chip">' + (c.open ? "ถืออยู่" : "ปิดแล้ว") + '</span><b class="sdt-cy-tk">' + esc(c.ticker) + "</b>" + pnl +
      '<span class="sdt-cy-when">' + when + " · " + n + " รายการ</span>" + gap + "</summary>" +
      '<div class="sdt-cy-body">' + held +
      '<div class="gc-table-wrap"><table class="gc-table sdt-cy-fills"><thead><tr><th>วันที่</th><th>ซื้อ/ขาย</th><th class="gc-cell-num">หุ้น</th><th class="gc-cell-num">ราคา</th><th class="gc-cell-num">ยอดบาทจริง</th><th>เทียบสัญญาณ</th><th></th></tr></thead><tbody>' +
      c.fills.map(function (f) { return fillRow(f, lock); }).join("") + "</tbody></table></div>" + exactHtml(c, lock) + "</div></details>";
  }
  function untaggedHtml(list, lock) {
    if (!list.length) return "";
    return '<details class="sdt-tr-untag"><summary>ไม้ใน Decision Journal ที่ยังไม่ได้นับเป็นของระบบ <b>' + list.length + "</b></summary>" +
      '<p class="sdt-tr-note">ถ้าเป็นไม้ที่ทำตามระบบนี้ กด “นับเป็นของระบบ” แล้วใส่ยอดบาทจริง — จะได้ไม่ต้องกรอกซ้ำ</p><ul class="sdt-tr-ulist">' +
      list.map(function (x) {
        var tk = L().canonical(x.symbol), toNum = L()._internal.toNum;
        return '<li><b>' + esc(tk) + "</b> " + (x.side === "sell" ? "ขาย" : "ซื้อ") + " " + qtyText(toNum(x.qty), lock) + " หุ้น @ " + px(toNum(x.price)) + " · " + thDate(x.date) +
          ' <button type="button" class="gc-btn gc-btn-ghost sdt-tr-tag" data-id="' + esc(x.id) + '"' + (lock ? ' disabled aria-label="' + LOCKED_EDIT + '"' : "") + ">นับเป็นของระบบ</button></li>";
      }).join("") + "</ul></details>";
  }
  // m = { res (ledger cycles), read, readError, hasDoc, saving, saveError, pendingN, msg, untagged, openSet, formOpen }
  // view = { locked, fx }
  function cardHtml(m, view) {
    view = view || {};
    var lock = !!view.locked, res = m.res, s = res.summary;
    var head = '<div class="sdt-tr-head"><h2 class="sdt-tr-h">ผลการเทรดจริง</h2><span class="sdt-tr-sub">ไม้ของระบบ · เก็บร่วมกับ Decision Journal</span></div>';
    var body;
    if (!res.cycles.length) {
      body = '<p class="sdt-tr-empty">ยังไม่มีไม้ที่บันทึก — กด <b>บันทึกว่าทำแล้ว</b> บนการ์ดสัญญาณหลังซื้อขายจริง หรือ <b>+ บันทึกไม้</b> ด้านล่าง' +
        " · หุ้นที่ถืออยู่ก่อนเริ่มบันทึก ให้บันทึกไม้ซื้อเดิมด้วยวัน ราคา และยอดบาทที่ซื้อจริง ก่อนบันทึกไม้ขาย</p>";
    } else {
      var open = res.cycles.filter(function (c) { return c.open; }).slice().sort(function (a, b) { return a.start > b.start ? -1 : a.start < b.start ? 1 : 0; });
      var closed = res.cycles.filter(function (c) { return !c.open; }).slice().sort(function (a, b) { return a.end > b.end ? -1 : a.end < b.end ? 1 : 0; });
      body = heroHtml(s, res, view, lock) + winsHtml(s, res, lock) + execHtml(s) +
        '<div class="sdt-cys">' + open.concat(closed).map(function (c) { return cycleHtml(c, lock, m.openSet || {}); }).join("") + "</div>";
    }
    var warn = res.warnings.length ? '<ul class="sdt-tr-warn">' + res.warnings.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join("") + "</ul>" : "";
    return '<section class="gc-card gc-neutral sdt-card sdt-trades" id="sdtTradesCard" aria-label="ผลการเทรดจริงของไม้ระบบ">' + head + syncHtml(m) + body + warn +
      untaggedHtml(m.untagged || [], lock) +
      (m.formOpen ? "" : '<p class="sdt-tr-actions"><button type="button" class="gc-btn sdt-tr-new">+ บันทึกไม้</button></p>') + "</section>";
  }
  var TITLES = { "new": "บันทึกไม้", edit: "แก้ไม้", tag: "นับไม้จาก Decision Journal เป็นของระบบ" };
  function canSellAll(f) { return f.side === "sell" && f.held != null && f.held > 0; }
  function allText(f, lock) { return canSellAll(f) ? "ขายหมด (" + qtyText(f.held, lock) + " หุ้น)" : "ขายหมด"; }
  function estText(v, lock) { return v == null ? "" : "≈ " + (lock ? "XXX" : Math.round(v).toLocaleString("en-US")); }
  // บันทึกว่าไม่ทำ (2026-12-18) — f = { mode: "skip", ticker, kind, since, date, close, why, note, msg }. Nothing in it is
  //   the user's money: it reads the same under the lock.
  function skipSide(kind) { return kind === "SELL" || kind === "REDUCE" ? "sell" : "buy"; }
  function skipFormHtml(f) {
    var tk = esc(f.ticker);
    var whys = SKIP_WHY[skipSide(f.kind)].map(function (w) {
      return '<button type="button" class="gc-btn gc-btn-ghost sdt-skf-why" data-why="' + w[0] + '" aria-pressed="' + (f.why === w[0]) + '">' + w[1] + "</button>";
    }).join("");
    return '<section class="gc-card gc-neutral sdt-card sdt-trform sdt-skform" id="sdtSkipForm" aria-label="บันทึกว่าไม่ทำ ' + tk + '"><h2 class="sdt-tr-h">บันทึกว่าไม่ทำ <b>' + tk + "</b></h2>" +
      '<p class="sdt-trf-from">สัญญาณ <b>' + esc(ACTION_NAME[f.kind] || f.kind) + "</b> · เงื่อนไขครบตั้งแต่ราคาปิด " + thDate(f.since) +
      (f.close != null ? " · ราคาปิดล่าสุด" + (f.date ? " " + thDate(f.date) : "") + " " + px(f.close) : "") + " — บันทึกว่า<b>" + SKIP_DOES[f.kind] + "</b></p>" +
      '<p class="sdt-skf-q">เพราะอะไร <small>(เลือกข้อเดียว · ไม่บังคับ)</small></p><div class="sdt-skf-whys" role="group" aria-label="เหตุผลที่ไม่ทำ">' + whys + "</div>" +
      '<label class="sdt-field sdt-trf-f sdt-skf-note"><span>หมายเหตุ (ไม่บังคับ)</span><input class="gc-field" id="sdtSkNote" value="' + esc(f.note || "") + '" maxlength="' + NOTE_MAX + '" autocomplete="off"></label>' +
      '<p class="sdt-tr-note">การ์ดของ ' + tk + " จะหลบไปจนกว่าสัญญาณจะเปลี่ยน และแจ้งเตือนของ " + tk + " บนเมนูกับหน้าแรกจะหายไปด้วย · เก็บเป็นบันทึกใน Decision Journal พร้อมสิ่งที่ Model 7C บอกวันนี้" +
      " — ดูย้อนหลังได้ว่าราคาไปทางไหน · เอาการ์ดกลับมาได้ทุกเมื่อ</p>" +
      '<p class="sdt-ed-msg" id="sdtSkMsg" role="status">' + esc(f.msg || "") + "</p>" +
      '<p class="sdt-trf-btns"><button type="button" class="gc-btn sdt-skf-save">บันทึกว่าไม่ทำ</button><button type="button" class="gc-btn gc-btn-ghost sdt-skf-cancel">ยกเลิก</button></p></section>';
  }
  // f = the form's state { mode, id, date, ticker, side, qty, price, thb, note, signal, armed, confirmThb, held } · mode
  //   "skip" = บันทึกว่าไม่ทำ (skipFormHtml)
  function formHtml(f, view) {
    if (!f) return "";
    if (f.mode === "skip") return skipFormHtml(f);
    view = view || {};
    var lock = !!view.locked;
    var sig = f.signal ? '<p class="sdt-trf-from">จากสัญญาณ <b>' + esc(ACTION_NAME[f.signal.action] || f.signal.action || "") + "</b> ราคาปิด" + (f.signal.date ? " " + thDate(f.signal.date) : "") + " " + px(f.signal.close) +
      (f.signal.thb != null ? " · ระบบบอก ≈ " + baht(f.signal.thb, lock) + (f.signal.shares != null ? " · " + qtyText(f.signal.shares, lock) + " หุ้น" : "") : "") +
      " — แก้เป็นราคาและจำนวนที่ได้จริง</p>" : "";
    function field(id, label, value, extra) {
      return '<label class="sdt-field sdt-trf-f"><span>' + label + '</span><input class="gc-field" id="' + id + '" value="' + esc(value == null ? "" : value) + '"' + (extra || "") + "></label>";
    }
    var numAttrs = ' type="number" step="any" min="0" inputmode="decimal" autocomplete="off"';
    var est = f.estThb != null ? ' placeholder="' + estText(f.estThb, lock) + '"' : "";
    // always in the form, hidden when it does not apply: the side, the stock and the day show or hide it in place
    var all = '<button type="button" class="gc-btn gc-btn-ghost sdt-trf-all"' + (canSellAll(f) ? "" : " hidden") + (lock ? ' disabled aria-label="' + LOCKED_ALL + '"' : "") + ">" + allText(f, lock) + "</button>";
    var del = f.mode === "edit" ? '<button type="button" class="gc-btn gc-btn-ghost sdt-trf-del">' + (f.armed ? "กดอีกครั้งเพื่อลบไม้นี้" : "ลบไม้นี้") + "</button>" : "";
    return '<section class="gc-card gc-neutral sdt-card sdt-trform" id="sdtTrFormCard" aria-label="' + TITLES[f.mode] + '"><h2 class="sdt-tr-h">' + TITLES[f.mode] + "</h2>" + sig +
      '<div class="sdt-trf-grid">' +
      field("sdtTrDate", "วันที่ซื้อขาย (เวลาสหรัฐ)", f.date, ' type="date"') +
      field("sdtTrTicker", "หุ้น", f.ticker, ' maxlength="10" autocomplete="off" spellcheck="false"') +
      '<label class="sdt-field sdt-trf-f"><span>ซื้อ / ขาย</span><select class="gc-field" id="sdtTrSide" value="' + f.side + '"><option value="buy"' + (f.side === "buy" ? " selected" : "") + '>ซื้อ</option><option value="sell"' + (f.side === "sell" ? " selected" : "") + ">ขาย</option></select></label>" +
      field("sdtTrQty", "จำนวนหุ้น", f.qty, numAttrs) +
      field("sdtTrPrice", "ราคาที่ได้ ($ ต่อหุ้น)", f.price, numAttrs) +
      field("sdtTrThb", "ยอดบาทจริง (รวมค่าธรรมเนียม)", f.thb, numAttrs + est) +
      field("sdtTrNote", "หมายเหตุ (ไม่บังคับ)", f.note, ' maxlength="' + NOTE_MAX + '" autocomplete="off"') +
      "</div>" +
      '<p class="sdt-ed-msg" id="sdtTrMsg" role="status">' + esc(f.msg || "") + "</p>" +
      '<p class="sdt-trf-btns"><button type="button" class="gc-btn sdt-trf-save">' + (f.confirmThb ? "ยืนยันบันทึก" : "บันทึก") + '</button><button type="button" class="gc-btn gc-btn-ghost sdt-trf-cancel">ยกเลิก</button>' + all + del + "</p></section>";
  }

  // the skips kept for every page (system-trading-store.js) — absent (a page without the store): none
  function SS() { var s = window.SystemTradingStore; return s && typeof s.skipsOf === "function" ? s : null; }

  // ---------------------------------------------------------------- the controller (one per page)
  // attach(root, ctx) — ctx() → { locked, series, fx, tickers, watchlist, onSkips } read fresh at every draw
  //   watchlist = [{ ticker, grade }] Model 7C's list now (a skip freezes its judgment · null = not known) · onSkips() =
  //   the skips changed (the page redraws its signals)
  function attach(root, ctx) {
    // sawItems: a journal with something in it was read here (a later "no journal" is then not believed) · unkept: the
    //   waiting fills could not be written to localStorage (lost if the page is closed) · pendingE / unkeptE: the same for
    //   บันทึกว่าไม่ทำ · skips: the list the page hides signals by (the one kept for every page until the journal is read)
    var st = { doc: null, read: "idle", readError: null, saving: false, saveError: null, pending: readList(PENDING_KEY), msg: "",
      form: null, openSet: {}, sig: null, chain: null, opened: false, sawItems: false, unkept: false,
      pendingE: readList(PENDING_E_KEY), unkeptE: false, skips: SS() ? SS().readSkips() : [] };
    st.skipsText = JSON.stringify(st.skips);

    function context() {
      var c = ctx() || {};
      return { locked: !!c.locked, series: c.series || {}, fx: c.fx || null, tickers: Array.isArray(c.tickers) ? c.tickers : [],
        watchlist: Array.isArray(c.watchlist) ? c.watchlist : null, onSkips: typeof c.onSkips === "function" ? c.onSkips : null };
    }
    function allTrades() { return tradesOf(st.doc, st.pending); }
    function sdtTrades() { return allTrades().filter(function (x) { return L().isSdt(x); }); }
    function model(c) {
      var fx = c.fx && typeof c.fx.thb === "number" ? c.fx.thb : null;
      return { res: L().cycles(sdtTrades(), { prices: pricesOf(c.series), fx: fx }), read: st.read, readError: st.readError, hasDoc: !!st.doc,
        saving: st.saving, saveError: st.saveError, pendingN: st.pending.length, pendingEN: st.pendingE.length, unkept: st.unkept || st.unkeptE, msg: st.msg,
        untagged: L().untagged(allTrades(), c.tickers), openSet: st.openSet, formOpen: !!st.form };
    }
    // the card is rewritten only when what it shows could have changed (a weight typed in another card redraws the
    // results, not this)
    function drawCard(force) {
      var el = root.querySelector("#sdtTrades");
      if (!el) return;
      var c = context(), m = model(c);
      var sig = JSON.stringify([c.locked, c.fx, m.res, m.read, m.readError, m.saving, m.saveError, m.pendingN, m.pendingEN, m.unkept, m.msg, m.untagged.map(function (x) { return x.id + updatedOf(x); }), m.formOpen]);
      if (!force && sig === st.sig) return;
      st.sig = sig;
      el.innerHTML = cardHtml(m, { locked: c.locked, fx: c.fx });
      wireCard();
    }
    function drawForm() {
      var el = root.querySelector("#sdtTrForm");
      if (!el) return;
      var lk = context().locked;
      el.innerHTML = formHtml(st.form, { locked: lk });
      st.drawnForm = st.form; st.formLock = lk;
      wireForm();
    }
    function draw() { drawCard(true); drawForm(); }
    function focus(sel) { var el = root.querySelector(sel); if (el && typeof el.focus === "function") el.focus(); }
    function hashIsCard() { try { return !!window.location && window.location.hash === "#sdtTrades"; } catch (e) { return false; } }
    function show(sel) { var el = root.querySelector(sel); if (el && typeof el.scrollIntoView === "function") { try { el.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* old browser */ } } }

    // ---- the waiting queue: shared by every tab of this browser — always what is stored here and what this tab holds
    //   (by id, the newer wins), never one written over the other
    //   Two queues, one rule: the fills (QF · the journal's trades) and บันทึกว่าไม่ทำ (QE · its entries, 2026-12-18)
    var QF = { key: PENDING_KEY, sent: SENT_KEY, list: "trades", field: "pending", unkept: "unkept" };
    var QE = { key: PENDING_E_KEY, sent: SENT_E_KEY, list: "entries", field: "pendingE", unkept: "unkeptE" };
    function pendingNow(q) { q = q || QF; return unionById(readList(q.key), st[q.field]); }
    function keepPending(list, q) {
      q = q || QF;
      st[q.field] = list;
      st[q.unkept] = !lsSet(q.key, JSON.stringify(list)) && list.length > 0;
    }
    // the server's copy has them (same or newer): out of the queue — what another tab queued meanwhile stays
    function dropCovered(doc) {
      [QF, QE].forEach(function (q) { keepPending(pendingNow(q).filter(function (p) { return !covered(doc, p, q.list); }), q); });
    }
    // confirmed on the server → the sent list, looked for again on the next open (Decision Journal open in another tab
    //   may still write a copy it read before the fill arrived)
    function markSent(list, q) {
      q = q || QF;
      if (!list.length) return;
      var all = unionById(readList(q.sent), list);
      lsSet(q.sent, JSON.stringify(all.slice(-SENT_MAX)));
    }
    function recheckSent(doc) {
      [QF, QE].forEach(function (q) {
        var sent = readList(q.sent);
        if (!sent.length) return;
        var lost = sent.filter(function (p) { return !covered(doc, p, q.list); });
        if (lost.length) keepPending(unionById(pendingNow(q), lost), q);
        lsSet(q.sent, "[]");
      });
    }
    // the skips every page reads: the journal read here (none read yet → the list kept before stands in) with this
    //   browser's queue over it — kept for the menu, /home and /signals (sdtSkips_v1), and the page told when they changed
    function publishSkips() {
      if (!SS()) return false;
      var list = SS().skipsOf(st.doc ? st.doc.entries : null, pendingNow(QE), st.doc ? null : st.skips);
      SS().writeSkips(list);
      var text = JSON.stringify(list);
      if (text === st.skipsText) return false;
      st.skips = list; st.skipsText = text;
      var c = context();
      if (c.onSkips) c.onSkips();
      return true;
    }

    // ---- reading
    function read() {
      st.read = "loading";
      drawCard();
      return getJson(DOC_URL).then(function (r) {
        var got = r.ok ? docOf(r.body, st.sawItems) : { error: failReason(r) };
        if (got.error) { st.read = "error"; st.readError = got.error; drawCard(); return false; }
        st.doc = got.doc;
        if (hasItems(got.doc)) st.sawItems = true;
        st.read = "ok"; st.readError = null;
        recheckSent(st.doc);
        dropCovered(st.doc);
        publishSkips();
        drawCard();
        return true;
      });
    }
    // ---- saving: one at a time · fresh GET → merge → PUT → GET to see it there (the fills and the skips waiting go up
    //   together, in one PUT)
    function syncOnce(again) {
      var pend = pendingNow(QF), pendE = pendingNow(QE);
      st.pending = pend; st.pendingE = pendE;
      if (!pend.length && !pendE.length) return Promise.resolve(true);
      var D = DJ();
      st.saving = true; st.saveError = null;
      drawCard();
      function fail(reason) { st.saving = false; st.saveError = reason; drawCard(); return false; }
      return getJson(DOC_URL).then(function (r) {
        if (!r.ok) return fail("อ่านสำเนาบนเซิร์ฟเวอร์ไม่ได้ · " + failReason(r));
        var got = docOf(r.body, st.sawItems);
        if (got.error) return fail(got.error + " จึงไม่ส่งทับ");
        var server = got.doc;
        if (hasItems(server)) st.sawItems = true;
        for (var i = 0; i < pend.length; i++) if (D.itemProblems(pend[i]).length) return fail("ไม้ " + String(pend[i].symbol || pend[i].id) + " ข้อมูลไม่ครบ");
        for (var j = 0; j < pendE.length; j++) if (D.itemProblems(pendE[j]).length) return fail("บันทึกว่าไม่ทำ " + String(pendE[j].symbol || pendE[j].id) + " ข้อมูลไม่ครบ");
        var merged = mergeKeep(server, pend, pendE);
        if (D.docBytes(merged) > D.MAX_DOC_BYTES) return fail("บันทึกใน Decision Journal เต็มขนาดที่เซิร์ฟเวอร์รับแล้ว");
        return sendJson(DOC_URL, "PUT", { data: merged }).then(function (w) {
          if (!w.ok) return fail(failReason(w));
          st.sawItems = true;
          return getJson(DOC_URL).then(function (v) {
            var doc = v.ok && v.body && isDocShape(v.body.data) ? v.body.data : merged;
            st.doc = doc; st.read = "ok"; st.readError = null;
            markSent(pend.filter(function (p) { return covered(doc, p, "trades"); }), QF);
            markSent(pendE.filter(function (p) { return covered(doc, p, "entries"); }), QE);
            dropCovered(doc);
            var missing = pend.filter(function (p) { return !covered(doc, p, "trades"); });
            var missingE = pendE.filter(function (p) { return !covered(doc, p, "entries"); });
            st.saving = false;
            publishSkips();
            // another device wrote at the same moment and its copy won: send ours once more
            if ((missing.length || missingE.length) && !again) return syncOnce(true);
            if (missing.length) return fail("ยังไม่เห็นไม้ที่ส่งบนเซิร์ฟเวอร์");
            if (missingE.length) return fail("ยังไม่เห็นบันทึกว่าไม่ทำที่ส่งบนเซิร์ฟเวอร์");
            drawCard();
            return true;
          });
        });
      });
    }
    function sync() {
      var run = function () { return syncOnce(false); };
      st.chain = st.chain ? st.chain.then(run, run) : run();
      return st.chain;
    }
    // what happened is said only once the server has it — before that the card says it is waiting, and why
    function sayAfter(p, msg) {
      return p.then(function (ok) { if (ok) { st.msg = msg; drawCard(); } return ok; });
    }
    function queue(item, msg) {
      keepPending(pendingNow().filter(function (p) { return p.id !== item.id; }).concat([item]));
      st.msg = "";
      st.form = null;
      drawForm();
      drawCard(true);
      show("#sdtTrades");
      return sayAfter(sync(), msg);
    }

    // ---- the form
    function byId(id) { var hit = null; each(allTrades(), function (x) { if (x.id === id) hit = x; }); return hit; }
    function estOf(f) {
      var c = context(), q = posField(f.qty), p = posField(f.price);
      return c.fx && typeof c.fx.thb === "number" && q && p ? q * p * c.fx.thb : null;
    }
    function heldFor(f) {
      var tk = L().canonical(f.ticker);
      if (!tk || !isYmd(f.date)) return null;
      var probe = { id: f.id || "__probe", createdAt: nowIso(), date: f.date, symbol: tk, side: "sell", qty: 1e12, price: 1, thb: 1, source: "sdt" };
      var r = L().check(sdtTrades(), probe);
      return r.why === "oversell" ? r.held : null;
    }
    function openForm(f) {
      f.estThb = estOf(f);
      f.held = f.side === "sell" ? heldFor(f) : null;
      // a sell of a stock with no buy in the record (held before the record began): said at once, not after typing
      if (f.side === "sell" && f.held === 0 && !f.msg) f.msg = "ยังไม่มีไม้ซื้อของ " + L().canonical(f.ticker) + " ในบันทึก — บันทึกไม้ซื้อเดิมก่อน (วันที่ ราคา และยอดบาทที่ซื้อจริง)";
      st.form = f; st.msg = "";
      drawForm(); drawCard(true);
      show("#sdtTrForm");
      focus(f.mode === "tag" ? "#sdtTrThb" : f.qty ? "#sdtTrPrice" : "#sdtTrQty");
    }
    function blank() { return { mode: "new", id: null, date: today(), ticker: "", side: "buy", qty: "", price: "", thb: "", note: "", signal: null, armed: false, confirmThb: false, msg: "" }; }
    function fmt(v, max) { return v == null ? "" : String(Number(v.toFixed(max))); }
    // from a signal tile: the ticker, the side, the signal's close as the price, the system's share count (not under the lock)
    function prefill(r) {
      if (!r) return;
      var f = blank(), sig = signalOfRow(r);
      f.ticker = r.ticker;
      f.side = r.action === "SELL" || r.action === "REDUCE" ? "sell" : "buy";
      f.price = sig ? fmt(sig.close, 4) : "";
      f.qty = sig && sig.shares != null && !context().locked ? fmt(sig.shares, 6) : "";
      f.signal = sig;
      f.signalTicker = L().canonical(r.ticker);
      openForm(f);
    }
    function startEdit(id) {
      var x = byId(id);
      if (!x || context().locked) return;
      openForm({ mode: "edit", id: id, date: x.date, ticker: L().canonical(x.symbol), side: x.side, qty: String(x.qty), price: String(x.price),
        thb: x.thb == null ? "" : String(x.thb), note: typeof x.note === "string" ? x.note : "", signal: L()._internal.signalOf(x.signal), armed: false, confirmThb: false, msg: "" });
    }
    function startTag(id) {
      var x = byId(id);
      if (!x || context().locked) return;
      var tk = L().canonical(x.symbol);
      openForm({ mode: "tag", id: id, date: x.date, ticker: tk, side: x.side, qty: String(x.qty), price: String(x.price), thb: "", note: typeof x.note === "string" ? x.note : "",
        signal: null, armed: false, confirmThb: false, msg: "" });
    }
    function readFields() {
      var f = st.form;
      function v(sel) { var el = root.querySelector(sel); return el ? el : null; }
      var d = v("#sdtTrDate"), tk = v("#sdtTrTicker"), sd = v("#sdtTrSide"), q = v("#sdtTrQty"), p = v("#sdtTrPrice"), b = v("#sdtTrThb"), n = v("#sdtTrNote");
      if (d) f.date = trim(d.value);
      if (tk) f.ticker = trim(tk.value);
      if (sd && (sd.value === "buy" || sd.value === "sell")) f.side = sd.value;
      if (q) { f.qty = q.value; f.qtyBad = !!(q.validity && q.validity.badInput); }
      if (p) { f.price = p.value; f.priceBad = !!(p.validity && p.validity.badInput); }
      if (b) { f.thb = b.value; f.thbBad = !!(b.validity && b.validity.badInput); }
      if (n) f.note = n.value;
    }
    function say(text) { if (st.form) st.form.msg = text; var m = root.querySelector("#sdtTrMsg"); if (m) m.textContent = text; }
    // what follows the fields, set in place (rebuilding the form would take the keyboard away mid-word): ขายหมด and the
    //   baht hint
    function refresh() {
      var f = st.form;
      if (!f) return;
      var lk = context().locked, b = root.querySelector(".sdt-trf-all"), t = root.querySelector("#sdtTrThb");
      f.estThb = estOf(f);
      if (b) { b.hidden = !canSellAll(f); b.textContent = allText(f, lk); }
      if (t && t.setAttribute) t.setAttribute("placeholder", estText(f.estThb, lk));
    }
    function mark(sel, bad) { var el = root.querySelector(sel); if (el && el.setAttribute) el.setAttribute("aria-invalid", String(!!bad)); }
    function save() {
      var f = st.form;
      if (!f) return null;
      readFields();
      var tk = L().canonical(f.ticker), qty = posField(f.qty, f.qtyBad), price = posField(f.price, f.priceBad), thb = posField(f.thb, f.thbBad);
      mark("#sdtTrDate", !isYmd(f.date)); mark("#sdtTrTicker", !TICKER_RE.test(tk)); mark("#sdtTrQty", !qty); mark("#sdtTrPrice", !price); mark("#sdtTrThb", !thb);
      if (!isYmd(f.date)) { say("ใส่วันที่ซื้อขาย"); return null; }
      if (f.date > today()) { say("วันที่ซื้อขายต้องไม่เกินวันนี้ (เวลาสหรัฐ)"); return null; }
      if (!TICKER_RE.test(tk)) { say("ใส่ ticker หุ้นสหรัฐ เช่น SHOP หรือ BRK-B"); return null; }
      if (!qty) { say("จำนวนหุ้นต้องเป็นตัวเลขมากกว่า 0"); return null; }
      if (!price) { say("ราคาต้องเป็นตัวเลขมากกว่า 0 (ดอลลาร์ต่อหุ้น)"); return null; }
      if (!thb) { say("ใส่ยอดบาทที่โบรกตัด (ซื้อ) หรือจ่ายให้ (ขาย) จริง รวมค่าธรรมเนียม"); return null; }
      if (trim(f.note).length > NOTE_MAX) { say("หมายเหตุยาวเกิน " + NOTE_MAX + " ตัวอักษร"); return null; }
      var stamp = nowIso(), item;
      var c = context();
      if (f.mode === "new") {
        // a signal carried in from a tile is that stock's and that side's: another ticker or side falls back to the close
        //   before the day traded
        var fromTile = f.signal && f.signal.close > 0 && f.signalTicker === tk && (f.signal.action === "SELL" || f.signal.action === "REDUCE" ? "sell" : "buy") === f.side;
        var bef = fromTile ? null : closeBefore(c.series, tk, f.date);
        var sig = fromTile ? f.signal : bef ? { date: bef.date, close: bef.close, action: null, thb: null, shares: null } : null;
        item = { id: DJ().newId("t"), createdAt: stamp, updatedAt: stamp, date: f.date, symbol: tk, side: f.side, qty: qty, price: price, currency: "USD", fee: 0,
          note: trim(f.note), entryId: null, source: "sdt", thb: thb, signal: sig };
      } else {
        var was = byId(f.id);
        if (!was) { say("ไม้นี้ถูกลบจากที่อื่นแล้ว"); return null; }
        item = clone(was);
        item.date = f.date; item.symbol = tk; item.side = f.side; item.qty = qty; item.price = price; item.currency = "USD";
        // the fee stays as stored: Decision Journal's own profit of a trade counted in uses it (the baht already has it)
        if (typeof item.fee !== "number" || !(item.fee >= 0)) item.fee = 0;
        item.note = trim(f.note); item.source = "sdt"; item.thb = thb; item.updatedAt = stamp;
        // counted in, or turned into another stock or the other side: the signal it carried is not this fill's — the
        //   close before the day traded, as for any fill typed by hand
        if (f.mode === "tag" || L().canonical(was.symbol) !== tk || was.side !== f.side) {
          var bb = closeBefore(c.series, tk, f.date);
          item.signal = bb ? { date: bb.date, close: bb.close, action: null, thb: null, shares: null } : null;
        }
      }
      var chk = L().check(sdtTrades(), item);
      if (!chk.ok) {
        if (chk.why === "oversell") {
          f.held = chk.held;
          say(chk.held > 0 ? "ขายได้ไม่เกินที่ถืออยู่ในบันทึก " + (c.locked ? "" : num(chk.held, 6) + " หุ้น ") + "ณ วันนั้น"
            : "ยังไม่มีไม้ซื้อของ " + tk + " ในบันทึก — บันทึกไม้ซื้อเดิมก่อน (วันที่ ราคา และยอดบาทที่ซื้อจริง)");
          refresh();
          return null;
        }
        say(chk.why === "breaks-later" ? "แก้แล้วไม้ขายที่ตามมาจะขายเกินที่ถือ — แก้หรือลบไม้ขายนั้นก่อน" : "ข้อมูลไม้ไม่ครบ");
        return null;
      }
      // the baht far from shares × price × today's rate: asked once more (a dollar amount in the baht field?)
      var est = c.fx && typeof c.fx.thb === "number" ? qty * price * c.fx.thb : null;
      if (est && Math.abs(thb / est - 1) > THB_TOLERANCE && !f.confirmThb) {
        f.confirmThb = true;
        var save = root.querySelector(".sdt-trf-save");
        if (save) save.textContent = "ยืนยันบันทึก";
        say("ยอดบาทต่างจาก จำนวน × ราคา × USD/THB " + rateText(c.fx.thb) + " (≈ " + baht(est, c.locked) + ") เกิน 25% — ตรวจอีกครั้ง แล้วกด “ยืนยันบันทึก”");
        return null;
      }
      return queue(item, f.mode === "edit" ? "แก้ไม้ " + tk + " แล้ว" : f.mode === "tag" ? "นับไม้ " + tk + " เป็นของระบบแล้ว" : "บันทึกไม้ " + tk + " แล้ว");
    }
    function remove() {
      var f = st.form;
      if (!f || f.mode !== "edit") return null;
      if (!f.armed) { f.armed = true; var b = root.querySelector(".sdt-trf-del"); if (b) b.textContent = "กดอีกครั้งเพื่อลบไม้นี้"; return null; }
      var was = byId(f.id);
      if (!was) { say("ไม้นี้ถูกลบจากที่อื่นแล้ว"); return null; }
      var all = sdtTrades(), rest = all.filter(function (x) { return x.id !== f.id; });
      var before = L().cycles(all).problems.map(function (p) { return p.id; });
      var left = L().cycles(rest).problems.filter(function (p) { return before.indexOf(p.id) < 0; });
      if (left.length) { say("ลบแล้วไม้ขายที่ตามมาจะขายเกินที่ถือ — ลบไม้ขายนั้นก่อน"); f.armed = false; return null; }
      var tomb = DJ().tombstone(clone(was), nowIso());
      return queue(tomb, "ลบไม้ " + L().canonical(was.symbol) + " แล้ว");
    }

    // ---- บันทึกว่าไม่ทำ (2026-12-18): an entry in Decision Journal, queued like a fill
    function queueEntry(item, msg) {
      keepPending(pendingNow(QE).filter(function (p) { return p.id !== item.id; }).concat([item]), QE);
      st.msg = "";
      if (st.form && st.form.mode === "skip") { st.form = null; drawForm(); }
      publishSkips();     // aside at once (marked not on the server yet) — or back at once
      drawCard(true);
      return sayAfter(sync(), msg);
    }
    // a signal tile's บันทึกว่าไม่ทำ → the short form in the form's slot. row = the scan's row · kind = its signal (SELL ·
    //   REDUCE · BUY · TOPUP). A signal with no first day cannot be told from the next run of it: nothing to record.
    function skip(row, kind) {
      if (!row || SKIP_KINDS.indexOf(kind) < 0 || typeof row.since !== "string" || !isYmd(row.since)) return;
      st.form = { mode: "skip", ticker: L().canonical(row.ticker), kind: kind, since: row.since, date: isYmd(row.date) ? row.date : null,
        close: typeof row.close === "number" && row.close > 0 ? row.close : null, why: null, note: "", msg: "" };
      st.msg = "";
      drawForm(); drawCard(true);
      show("#sdtTrForm");
      focus("#sdtSkNote");
    }
    // Model 7C's judgment of today, as Decision Journal freezes it (judge7C on the kept closes · ok and blocked are the
    //   moment's, not the judgment's) — the journal then follows the price after it and never judges it again
    function rulesNow(tk) {
      var c = context(), D = DJ(), bars = [];
      each(c.series[tk], function (b) { if (Array.isArray(b) && typeof b[0] === "string" && typeof b[1] === "number") bars.push({ date: b[0], close: b[1] }); });
      var full = D.judge7C(bars, { date: today(), nowBangkok: bangkokNow(), symbol: tk, watchlist: c.watchlist });
      var rules = {};
      Object.keys(full).forEach(function (k) { if (k !== "ok" && k !== "blocked") rules[k] = full[k]; });
      return clone(rules);
    }
    function saveSkip() {
      var f = st.form;
      if (!f || f.mode !== "skip") return null;
      var n = root.querySelector("#sdtSkNote");
      if (n) f.note = n.value;
      var note = trim(f.note), label = "";
      each(SKIP_WHY[skipSide(f.kind)], function (w) { if (w[0] === f.why) label = w[1]; });
      var plan = label && note ? label + " · " + note : label || note;
      if (plan.length > NOTE_MAX) { f.msg = "หมายเหตุยาวเกิน " + NOTE_MAX + " ตัวอักษร"; var m = root.querySelector("#sdtSkMsg"); if (m) m.textContent = f.msg; return null; }
      var D = DJ(), rules = rulesNow(f.ticker), stamp = nowIso(), act = SKIP_ACTION[f.kind];
      var entry = {
        id: D.newId("e"), createdAt: stamp, updatedAt: stamp, deletedAt: null,
        date: today(), symbol: f.ticker, label: "",
        context: { event: "สัญญาณ " + (ACTION_NAME[f.kind] || f.kind) + " ของ Model 7C (เงื่อนไขครบตั้งแต่ราคาปิด " + f.since + ") — บันทึกว่าไม่ทำ", feelings: [], note: "" },
        view: { direction: "unsure", horizonDays: 30 },
        action: { kind: act, plan: plan, tradeIds: [] },
        rules: rules,
        verdict: D.verdict7C(act, rules),
        review: { reviewedAt: null, selfVerdict: null, lesson: "" },
        source: "sdt",
        signal: { kind: f.kind, since: f.since, date: f.date, close: f.close }
      };
      return queueEntry(entry, "บันทึกว่าไม่ทำ " + f.ticker + " แล้ว");
    }
    // เอากลับมา: the entries of that signal deleted as the journal deletes (a tombstone) — one kept only in the list (the
    //   journal not read here yet) is deleted by its id all the same
    function unskip(ids) {
      var list = String(ids == null ? "" : ids).split(",").filter(function (x) { return !!x; });
      if (!list.length) return null;
      var have = entriesOf(st.doc, pendingNow(QE)), stamp = nowIso(), tk = "", out = [];
      list.forEach(function (id) {
        var was = null;
        each(have, function (x) { if (x.id === id) was = x; });
        if (!was) each(st.skips, function (s) { if (s.id === id) was = { id: id, date: s.at || today(), symbol: s.ticker, createdAt: stamp }; });
        if (!was || was.deletedAt) return;
        tk = tk || L().canonical(was.symbol);
        out.push(DJ().tombstone(clone(was), stamp));
      });
      if (!out.length) return null;
      keepPending(pendingNow(QE).filter(function (p) { return list.indexOf(p.id) < 0; }).concat(out), QE);
      st.msg = "";
      publishSkips();
      drawCard(true);
      return sayAfter(sync(), "เอาการ์ด " + tk + " กลับมาแล้ว");
    }

    // ---- wiring
    function wireCard() {
      each(root.querySelectorAll(".sdt-tr-new"), function (b) { b.addEventListener("click", function () { openForm(blank()); }); });
      each(root.querySelectorAll(".sdt-tr-retry"), function (b) { b.addEventListener("click", function () { sayAfter(sync(), "ส่งถึงเซิร์ฟเวอร์แล้ว"); }); });
      each(root.querySelectorAll(".sdt-tr-edit"), function (b) { b.addEventListener("click", function () { startEdit(b.getAttribute("data-id")); }); });
      each(root.querySelectorAll(".sdt-tr-tag"), function (b) { b.addEventListener("click", function () { startTag(b.getAttribute("data-id")); }); });
      each(root.querySelectorAll(".sdt-cy"), function (d) {
        d.addEventListener("toggle", function () { var k = d.getAttribute("data-cy"); if (d.open) st.openSet[k] = true; else delete st.openSet[k]; });
      });
    }
    function wireSkipForm() {
      var whys = root.querySelectorAll(".sdt-skf-why");
      // one reason at a time, marked in place (rebuilding the form would drop what is half-typed in the note)
      each(whys, function (b) {
        b.addEventListener("click", function () {
          if (!st.form || st.form.mode !== "skip") return;
          var k = b.getAttribute("data-why");
          st.form.why = st.form.why === k ? null : k;
          each(whys, function (o) { o.setAttribute("aria-pressed", String(o.getAttribute("data-why") === st.form.why)); });
        });
      });
      var n = root.querySelector("#sdtSkNote");
      if (n) {
        n.addEventListener("input", function () { if (st.form && st.form.mode === "skip") st.form.note = n.value; });
        n.addEventListener("keydown", function (e) { if (e && e.key === "Enter") { if (e.preventDefault) e.preventDefault(); saveSkip(); } });
      }
      each(root.querySelectorAll(".sdt-skf-save"), function (b) { b.addEventListener("click", saveSkip); });
      each(root.querySelectorAll(".sdt-skf-cancel"), function (b) { b.addEventListener("click", function () { st.form = null; drawForm(); drawCard(true); }); });
    }
    function wireForm() {
      if (!st.form) return;
      if (st.form.mode === "skip") { wireSkipForm(); return; }
      each(root.querySelectorAll(".sdt-trf-save"), function (b) { b.addEventListener("click", save); });
      each(root.querySelectorAll(".sdt-trf-cancel"), function (b) { b.addEventListener("click", function () { st.form = null; drawForm(); drawCard(true); }); });
      each(root.querySelectorAll(".sdt-trf-del"), function (b) { b.addEventListener("click", remove); });
      each(root.querySelectorAll(".sdt-trf-all"), function (b) {
        b.addEventListener("click", function () {
          // under the lock it would put the share count held in plain sight
          if (!st.form || !canSellAll(st.form) || context().locked) return;
          var q = root.querySelector("#sdtTrQty");
          st.form.qty = String(st.form.held);
          if (q) q.value = st.form.qty;
          say("");
        });
      });
      ["#sdtTrDate", "#sdtTrTicker", "#sdtTrSide", "#sdtTrQty", "#sdtTrPrice", "#sdtTrThb", "#sdtTrNote"].forEach(function (sel) {
        var el = root.querySelector(sel);
        if (!el) return;
        var ev = sel === "#sdtTrSide" || sel === "#sdtTrDate" ? "change" : "input";
        el.addEventListener(ev, function () {
          if (!st.form) return;
          readFields();
          st.form.confirmThb = false;
          var s = root.querySelector(".sdt-trf-save");
          if (s && s.textContent !== "บันทึก") s.textContent = "บันทึก";
          // ขายหมด follows the side, the stock and the day — set in place, never by rebuilding the form
          if (sel === "#sdtTrSide" || sel === "#sdtTrTicker" || sel === "#sdtTrDate") st.form.held = st.form.side === "sell" ? heldFor(st.form) : null;
          refresh();
        });
        if (sel !== "#sdtTrNote") el.addEventListener("keydown", function (e) { if (e && e.key === "Enter") { if (e.preventDefault) e.preventDefault(); save(); } });
      });
    }

    return {
      open: function () {
        if (st.opened) return st.opened;
        draw();
        st.opened = read().then(function () {
          // arrived from Decision Journal's "แก้ที่หน้า System Daily Trading" (/system-daily-trading#sdtTrades): the card is drawn
          //   after the browser looked for the anchor, so it is brought into view here
          if (hashIsCard()) show("#sdtTrades");
          return st.pending.length || st.pendingE.length ? sync() : true;
        });
        return st.opened;
      },
      // the whole page redrawn (the lock changed, a grade was edited …): the card always; the form only when the lock
      //   changed or it was closed — an open form is not rebuilt under the user's fingers
      draw: function () {
        var lk = context().locked;
        // locked meanwhile: a form opened before the lock goes, whatever it is — a stored fill's numbers or what was typed
        //   would stay in its fields for anyone to see (one opened under the lock stays: it was drawn masked) · บันทึกว่าไม่ทำ
        //   stays: there is no money in it
        if (st.form && lk && !st.formLock && st.form.mode !== "skip") st.form = null;
        drawCard(true);
        if (st.drawnForm !== st.form || st.formLock !== lk) drawForm();
      },
      drawCard: function () { drawCard(false); },
      prefill: prefill,
      skip: skip,
      unskip: unskip,
      // the signals the user chose not to act on — what the page leaves out of its signals card and banner
      skips: function () { return st.skips; },
      sync: sync,
      _state: st
    };
  }

  window.SystemDailyTradingTrades = { VERSION: VERSION, DOC_URL: DOC_URL, PENDING_KEY: PENDING_KEY, PENDING_E_KEY: PENDING_E_KEY, attach: attach, cardHtml: cardHtml, formHtml: formHtml,
    signalOfRow: signalOfRow, closeBefore: closeBefore, pricesOf: pricesOf, mergeKeep: mergeKeep, tradesOf: tradesOf };
})();
