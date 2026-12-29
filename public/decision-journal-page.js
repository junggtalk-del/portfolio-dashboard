(function () {
  "use strict";
  // ============================================================
  // DECISION JOURNAL — ชั้นแสดงผล (render ลง #djRoot)
  //
  // หน้านี้ไม่คิดกฎเอง: ทุกอย่างที่เป็นการคำนวณมาจาก window.DecisionJournal (เอนจิน pure) — ตัดสินด้วย Model 7C
  //   (judge7C / verdict7C · 2026-12-18 กฎชุดเดิม (dj-rules-1) ถูกยกเลิก ผู้ใช้สั่ง "ต่อไปใช้ model7c เท่านั้น")
  //   2026-12-29: บันทึกใหม่และการตัดสินใหม่ใช้ Model 8 (judge8 / verdict8 · ราคา QQQ ดึงคู่กัน) — ผู้ใช้เปลี่ยนหุ้นเป็น Model 8 ·
  //   บันทึกที่ Model 7C ตัดสินแล้วคงคำตัดสินเดิม · การ์ดแสดงตาม model ของบันทึก (m7c = Model 7C + SMA200 · m8 = Model 8 + SMA225)
  // ตัวเลขทุกตัวในคำอธิบาย (แถบทรงตัว · จำนวนแท่งขั้นต่ำ · อายุราคา · ช่วงเวลา) อ่านจากค่าคงที่ของเอนจิน
  // ห้ามพิมพ์ตัวเลขซ้ำในไฟล์นี้ — เปลี่ยนกติกาที่เอนจินแล้วหน้าต้องเปลี่ยนตามเอง
  //
  // สถานะที่หน้าต้องบอกตรง ๆ เสมอ: กำลังโหลด · ตรงกับเซิร์ฟเวอร์ · บันทึกบนเซิร์ฟเวอร์แล้ว
  //   · ร่างในเครื่อง (ยังไม่ถึงเซิร์ฟเวอร์) · ล้มเหลว — ห้ามขึ้น "บันทึกแล้ว" ถ้ายังไม่ถึงเซิร์ฟเวอร์
  //
  // บันทึก (สเปก §6): GET สด → mergeDocs(server, local) ตาม id → PUT ทั้ง doc
  //   ล้มเหลวทุกแบบ (400/413/500/เน็ตหลุด/GET สดไม่ได้) → เก็บร่างใน localStorage แล้วลองส่งใหม่ตอนเปิดหน้า
  //
  // ES5 เท่านั้น · wire ผ่าน root.querySelectorAll('[data-dj-*]') · อ่านค่าฟอร์มด้วย document.getElementById
  // ไม่ใช่คำแนะนำการลงทุน
  // ============================================================

  var ROOT_ID = "djRoot";
  var DOC_URL = "/api/portfolio?doc=journal";
  var HOLDINGS_URL = "/api/portfolio-holdings";
  var PRIVACY_EVENT = "portfolio-privacy-changed";
  var DRAFT_KEY = "decision_journal_draft_v1";
  var OHLC_KEY = "decision_journal_ohlc_v1";
  var OHLC_CACHE_MAX = 12;      // จำนวนสัญลักษณ์สูงสุดใน cache ราคาของเครื่อง (กันชนโควตา localStorage)
  var HISTORY_DAYS = 730;       // ดึงราคาย้อนหลัง 2 ปี ≈ 500 แท่ง ให้มี SMA200 ก่อนแท่ง as-of (สเปก §5.2)
  var DOC_WARN_RATIO = 0.8;     // เตือนเมื่อขนาดเอกสาร ≥ สัดส่วนนี้ของ MAX_DOC_BYTES (แผน Task 7b → Task 13)

  var SAVED_NOTE = "บันทึกบนเซิร์ฟเวอร์แล้ว";
  var DRAFT_NOTE = "ยังไม่ถึงเซิร์ฟเวอร์ — เก็บร่างไว้ในเครื่องนี้ จะลองส่งใหม่เมื่อเปิดหน้า";
  var NO_DRAFT_NOTE = "ยังไม่ถึงเซิร์ฟเวอร์ และเก็บร่างในเครื่องนี้ไม่ได้ — อย่าเพิ่งปิดหน้านี้ กด “ลองส่งอีกครั้ง”";

  // syncState → ข้อความ + สี (เขียว = ดี · เหลือง = เตือน · แดง = ล้มเหลว · เทา = กำลังทำ)
  var SYNC_LABEL = {
    idle: { text: "ตรงกับเซิร์ฟเวอร์", cls: "is-good" },
    loading: { text: "กำลังโหลด…", cls: "is-muted" },
    saving: { text: "กำลังบันทึก…", cls: "is-muted" },
    saved: { text: SAVED_NOTE, cls: "is-good" },
    draft: { text: "ร่างในเครื่อง — ยังไม่ถึงเซิร์ฟเวอร์", cls: "is-warn" },
    error: { text: "ล้มเหลว", cls: "is-bad" }
  };

  // ชื่อช่องที่เซิร์ฟเวอร์ตรวจ (itemProblems) → ภาษาไทย
  var PROBLEM_TH = { "not-object": "รูปแบบรายการ", id: "รหัสรายการ", date: "วันที่", symbol: "สัญลักษณ์" };

  function emptyForm() {
    return {
      symbol: "", date: "", event: "", feelings: [], direction: "", horizonDays: null, action: "",
      plan: "", withTrade: false, qty: "", price: "", fee: "", currency: ""
    };
  }
  // ฟอร์มเพิ่ม/แก้ไม้จริง (ส่วน "ไม้จริง") — ค่าที่พิมพ์ค้างเป็นสตริงทั้งหมด
  function emptyTradeForm() {
    return { date: "", symbol: "", side: "", qty: "", price: "", fee: "", currency: "", note: "", entryId: "" };
  }

  var state = {
    doc: null,              // เอกสารล่าสุดที่โหลดได้ (null = ยังไม่รู้)
    holdings: [],           // แถวจาก /api/portfolio-holdings เฉพาะ isHolding
    m7c: { status: "loading", watchlist: null, source: null, error: null },   // รายชื่อ Model 7C (m7cLoad)
    m7cPromise: null,
    symbols: [],            // สัญลักษณ์ให้เลือก = holdings ∪ ที่เคยบันทึก (canonical · เรียง)
    form: emptyForm(),
    preview: null,          // ผลของปุ่ม "ดูว่ากฎบอกอะไร" (ดู previewRules)
    outcomesById: {},
    pricesBySymbol: {},     // canonical → { bars, sourceType, at: ymd กรุงเทพ, start, cutoff }
    syncState: "idle",      // idle | loading | saving | saved | draft | error
    syncNote: null,
    syncReason: null,       // เหตุผลที่ส่งไม่ถึงเซิร์ฟเวอร์ (ข้อความไทย) หรือ null
    syncAt: null,           // เวลา (HH:mm กรุงเทพ) ที่บันทึกบนเซิร์ฟเวอร์ล่าสุด
    draft: null,            // ร่างใน localStorage { doc, savedAt } หรือ null
    pendingDoc: null,       // doc ที่ส่งไม่ถึง (ถือไว้ในหน่วยความจำด้วย เผื่อเขียนร่างลงเครื่องไม่ได้)
    filters: {},            // ตัวกรองไทม์ไลน์ { symbol, feeling, compliance, action } — ไม่มีคีย์ = ทั้งหมด
    outcomesLoading: false, // กำลังดึงราคาเพื่อคิดผลจริงอยู่ไหม
    priceErrBySymbol: {},   // canonical → เหตุผลที่ดึงราคาผลจริงไม่สำเร็จ (ข้อความไทย)
    confirmDelId: null,     // id ของบันทึกที่กำลังถามยืนยันลบ
    logMsg: null,           // ข้อความบนไทม์ไลน์ เช่น ลบไม่ได้เพราะอะไร
    reviewDraft: {},        // id → { selfVerdict, lesson } ที่เลือก/พิมพ์ค้างในคิวทบทวน (ยังไม่บันทึก)
    reviewMsg: null,        // { id, text } เหตุผลที่การ์ดทบทวนนั้นยังไม่ส่ง
    lastReview: null,       // { id, symbol, date } ของการทบทวนล่าสุดในรอบนี้ — ใช้บอกผลที่หัวคิว
    tradeForm: emptyTradeForm(),
    tradeEditId: null,      // id ของไม้ที่กำลังแก้ในฟอร์ม (null = โหมดเพิ่มไม้)
    tradeConfirmDelId: null,// id ของไม้ที่กำลังถามยืนยันลบ
    tradeMsg: null,         // เหตุผลที่ไม้ยังไม่ส่ง (ข้อความไทย) หรือ null
    lastTrade: null,        // { verb, symbol, date } ของไม้ล่าสุดที่ส่งจากส่วนนี้ — ใช้บอกผลข้างปุ่ม
    ioMsg: null,            // { cls, text } ผลของการส่งออก/นำเข้าไฟล์สำรอง (ข้อความไทย) หรือ null
    lastImport: null,       // { text } การนำเข้าล่าสุดที่ส่งขึ้นเซิร์ฟเวอร์ — ใช้บอกสถานะข้างปุ่มนำเข้า
    methodOpen: false,      // ผู้ใช้เปิด <details> วิธีคิดอยู่ไหม (วาดใหม่แล้วไม่พับเอง)
    openEntries: {},        // id → true ของแถวใน "บันทึกทั้งหมด" ที่ผู้ใช้กางดูรายละเอียดอยู่
    locked: false,
    loadError: null,        // เหตุผลที่โหลดเอกสารไม่สำเร็จ (ข้อความไทย) หรือ null
    rejudge: { status: "idle", n: 0, done: 0, failed: {} },   // ตัดสินบันทึกเก่าใหม่ด้วย Model 7C · failed: { SYMBOL: "fetch" | "ref" | "list" | "split" }
    seenEntries: false,     // เคยได้เอกสารที่มีรายการจากเซิร์ฟเวอร์ (โหลด/ยืนยัน) — งานอัตโนมัติจึงไม่เชื่อคำตอบ data: null หลังจากนั้น
    serverLoaded: false,    // เคยได้สำเนาจากเซิร์ฟเวอร์แล้วหรือยัง (โหลดสำเร็จ / PUT สำเร็จ) — false = state.doc มีแค่ร่างในเครื่อง
    holdingsError: null,    // โหลดรายการหุ้นในพอร์ตไม่สำเร็จ (ไม่ร้ายแรง)
    formError: null,        // เหตุผลที่ปุ่มบันทึกไม่ส่ง (ข้อความไทย) หรือ null
    lastSave: null,         // { symbol, date } ของบันทึกล่าสุดจากฟอร์มนี้ — ใช้บอกผลข้างปุ่มบันทึก
    saving: false,
    loading: false,
    inflight: null,
    nowOverride: null       // เทสต์ฉีดเวลาได้ ("YYYY-MM-DDTHH:mm")
  };
  var loadSeq = 0;          // รอบโหลดล่าสุด — คำตอบของรอบเก่าที่มาถึงทีหลังถูกทิ้ง
  var previewSeq = 0;       // รอบดูกฎล่าสุด — คำตอบราคาที่มาช้าของรอบเก่าถูกทิ้ง
  var putChain = null;      // การส่งขึ้นเซิร์ฟเวอร์ต่อคิวกัน ไม่ยิงซ้อน
  var barsInflight = {};    // คำขอ /api/ohlc ที่ค้างอยู่ (สัญลักษณ์ + ช่วง + วัน + แท่งที่ปิด) — ขอซ้ำระหว่างรอได้ promise เดิม
  var outcomeRuns = 0;      // จำนวนรอบดึงราคาผลจริงที่ยังไม่จบ
  var renderedReviewIds = []; // id ของการ์ดทบทวนที่วาดอยู่บนจอ (อ่านช่องบทเรียนที่พิมพ์ค้างก่อนวาดใหม่)
  var OHLC_CONCURRENCY = 4; // สเปก §6: ดึงราคาพร้อมกันไม่เกิน 4
  var LOG_FILTER_KEYS = ["symbol", "feeling", "compliance", "action"];

  // ---------------- helpers ----------------
  function E() { return window.DecisionJournal || null; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function each(list, fn) {
    if (!list) return;
    for (var i = 0; i < list.length; i++) fn(list[i], i);
  }
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function trimStr(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, ""); }
  function findKey(list, key) {
    for (var i = 0; i < (list || []).length; i++) if (list[i] && list[i].key === key) return list[i];
    return null;
  }
  // ตัวเลขแบบมีคอมมา (ปัดเฉพาะตอนแสดง)
  function fmtNum(n, dp) {
    if (typeof n !== "number" || !isFinite(n)) return "—";
    var s = Math.abs(n).toFixed(dp);
    var parts = s.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (n < 0 ? "−" : "") + parts.join(".");
  }
  function fmtPct(n, dp) {
    if (typeof n !== "number" || !isFinite(n)) return "—";
    var r = Number(Math.abs(n).toFixed(dp));
    var sign = r === 0 ? "" : (n > 0 ? "+" : "−");
    return sign + Math.abs(n).toFixed(dp) + "%";
  }
  function pctText(n) { return String(n) + "%"; }
  // ช่องตัวเลขที่ผู้ใช้พิมพ์: ตัดคอมมา/ช่องว่าง · ว่าง/อ่านไม่ได้ = null
  function numIn(v) {
    var s = String(v == null ? "" : v).replace(/[,\s]/g, "");
    if (s === "") return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
  }

  // นาฬิกาจริงมีที่เดียวในหน้านี้ — ทุกที่ที่ต้องการเวลาจริง (ISO / ms) เรียก wallClock()
  function wallClock() { return new Date(); }
  function nowIso() { return wallClock().toISOString(); }

  // "ตอนนี้" เวลากรุงเทพ "YYYY-MM-DDTHH:mm" — ส่งเข้าเอนจินเป็นพารามิเตอร์ (เอนจินไม่อ่านนาฬิกาเอง)
  function nowBangkok() {
    if (typeof state.nowOverride === "string" && state.nowOverride) return state.nowOverride;
    if (typeof window.__DJ_NOW === "string" && window.__DJ_NOW) return window.__DJ_NOW;
    var d = wallClock();
    try {
      if (typeof Intl !== "undefined" && Intl && Intl.DateTimeFormat) {
        var fmt = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        });
        var parts = fmt.formatToParts(d), p = {};
        for (var i = 0; i < parts.length; i++) p[parts[i].type] = parts[i].value;
        var hh = p.hour === "24" ? "00" : p.hour;
        var s = p.year + "-" + p.month + "-" + p.day + "T" + hh + ":" + p.minute;
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return s;
      }
    } catch (e) { /* ตกไปใช้ UTC+7 */ }
    // กรุงเทพไม่มีเวลาออมแสง → UTC+7 คงที่
    return new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 16);
  }
  function todayYmd() { return nowBangkok().slice(0, 10); }

  function privacyLocked() {
    try {
      var pv = window.PortfolioPrivacy;
      return !!(pv && typeof pv.isLocked === "function" && pv.isLocked());
    } catch (e) { return false; }
  }

  // ---------------- localStorage (ทุกจุดห่อ try — โหมดส่วนตัว/บล็อก/เต็ม ต้องไม่ทำให้หน้าพัง) ----------------
  function lsGet(key) {
    try { return window.localStorage ? window.localStorage.getItem(key) : null; } catch (e) { return null; }
  }
  function lsSet(key, val) {
    try {
      if (!window.localStorage) return false;
      window.localStorage.setItem(key, val);
      return true;
    } catch (e) { return false; }
  }
  function lsRemove(key) {
    try { if (window.localStorage) window.localStorage.removeItem(key); } catch (e) { /* ไม่เป็นไร */ }
  }

  // ---------------- เครือข่าย ----------------
  // คืน { ok, status, body, netError, badJson } เสมอ ไม่ throw
  function asResult(p) {
    return p.then(function (r) {
      return r.json().then(
        function (j) { return { ok: !!r.ok, status: r.status, body: j }; },
        function () { return { ok: !!r.ok, status: r.status, body: null, badJson: true }; }
      );
    }, function (e) {
      return { ok: false, status: 0, body: null, netError: String((e && e.message) || e || "") };
    });
  }
  function getJson(url) {
    var p;
    try { p = fetch(url, { cache: "no-store" }); } catch (e) { p = Promise.reject(e); }
    return asResult(p);
  }
  function sendJson(url, method, payload) {
    var p;
    try {
      p = fetch(url, { method: method, cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    } catch (e) { p = Promise.reject(e); }
    return asResult(p);
  }
  function failReason(r) {
    if (r.status === 0) return "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" + (r.netError ? " (" + r.netError + ")" : "");
    if (r.status === 401) return "ต้องเข้าสู่ระบบก่อน (HTTP 401)";
    if (r.badJson) return "เซิร์ฟเวอร์ตอบกลับมาอ่านไม่ได้ (HTTP " + r.status + ")";
    return "HTTP " + r.status + (r.body && typeof r.body.error === "string" ? " · " + r.body.error : "");
  }
  function isDocShape(d) {
    // Array.isArray (ES5) ไม่ใช่ instanceof — ข้อมูลจาก fetch อาจมาจากคนละ realm
    return !!d && typeof d === "object" && !Array.isArray(d) && d.v === E().VERSION &&
      Array.isArray(d.entries) && Array.isArray(d.trades);
  }

  // mergeKeep = mergeDocs ของเอนจิน (2026-12-18: เลิกก๊อป haLaunchedAt ของกล่องเดิมกลับ — คีย์นั้นหายไปพร้อมกล่อง)
  function mergeKeep(a, b) { return E().mergeDocs(a, b); }

  // ---------------- โหลดข้อมูล ----------------
  function applyDoc(r) {
    if (!r.ok) {
      state.syncState = "error";
      state.loadError = failReason(r);
      return false;
    }
    var data = r.body ? r.body.data : null;
    if (data == null) {
      state.doc = E().emptyDoc();                 // เซิร์ฟเวอร์ยังไม่มีแถวนี้ = ยังไม่เคยบันทึก
    } else if (isDocShape(data)) {
      state.doc = data;
      if (data.entries.length || data.trades.length) state.seenEntries = true;
    } else {
      // ห้ามเอาของผิดรูปมาแสดงเป็นข้อมูล และห้ามแทนที่ของเดิมที่เคยโหลดได้
      state.syncState = "error";
      state.loadError = "ข้อมูลบนเซิร์ฟเวอร์ผิดรูป ไม่ได้นำมาแสดง";
      return false;
    }
    state.serverLoaded = true;
    state.syncState = "idle";
    state.loadError = null;
    state.syncReason = null;
    state.syncNote = "โหลดเมื่อ " + nowBangkok().slice(11, 16) + " น.";
    return true;
  }

  function applyHoldings(r) {
    var rows = r.ok && r.body && Array.isArray(r.body.data) ? r.body.data : null;
    if (!rows) {
      state.holdings = [];
      state.holdingsError = failReason(r);
      return;
    }
    var out = [];
    each(rows, function (h) { if (h && h.isHolding) out.push(h); });
    state.holdings = out;
    state.holdingsError = null;
  }

  function buildSymbols() {
    var D = E(), seen = {}, out = [];
    function add(raw) {
      var c = D.canonicalSymbol(raw);
      if (c && !seen[c]) { seen[c] = 1; out.push(c); }
    }
    each(state.holdings, function (h) { add(h.canonicalSymbol); });
    if (state.doc) {
      each(userEntries(state.doc), function (e) { add(e.symbol); });
      each(D.liveTrades(state.doc), function (x) { add(x.symbol); });
    }
    out.sort();
    return out;
  }

  // ร่าง + ของค้างในหน่วยความจำ รวมเป็น doc เดียว (null = ไม่มีอะไรค้าง)
  function pendingUnion() {
    var D = E();
    var d = readDraft();
    state.draft = d;
    var pending = d ? d.doc : null;
    if (state.pendingDoc) pending = pending ? mergeKeep(pending, state.pendingDoc) : state.pendingDoc;
    return pending;
  }

  function load(force) {
    // กำลังโหลดอยู่และไม่ได้สั่งบังคับ → คืน promise รอบที่ค้าง (ไม่ยิงซ้ำ)
    if (state.inflight && !force) return state.inflight;
    var seq = ++loadSeq;
    state.lastReview = null;
    state.lastImport = null;
    state.loading = true;
    state.syncState = "loading";
    state.syncNote = null;
    state.loadError = null;
    render();
    m7cLoad();   // รายชื่อ Model 7C อ่านใหม่ทุกครั้งที่โหลด (สำเนาบนเซิร์ฟเวอร์อาจเปลี่ยนจากอีกเครื่อง)
    var p = Promise.all([getJson(DOC_URL), getJson(HOLDINGS_URL)]).then(function (res) {
      if (seq !== loadSeq) return;              // มีรอบใหม่กว่าเริ่มไปแล้ว — คำตอบนี้เก่า
      applyHoldings(res[1]);
      var ok = applyDoc(res[0]);
      // ร่างที่ค้าง (สเปก §6): merge กลับเข้าหน้าแล้วลองส่งอีกครั้ง — ส่งเฉพาะเมื่อโหลดสำเนาเซิร์ฟเวอร์ได้
      var pending = pendingUnion();
      if (pending && state.doc) state.doc = mergeKeep(state.doc, pending);
      state.symbols = buildSymbols();
      state.loading = false;
      state.inflight = null;
      render();
      var sent = (ok && pending) ? putDoc(pending) : Promise.resolve(undefined);
      if (!ok) return sent;
      // ล้างบันทึกของกล่องเดิม (ต่อคิวหลังร่างที่ค้าง) — ล้มเหลวก็ไม่กระทบการแสดงผล (หน้าไม่แสดงของกล่องเดิมอยู่แล้ว)
      sent = sent.then(function (r) { return runPurge().then(function () { return r; }, function () { return r; }); });
      // ตัดสินบันทึกเก่าใหม่ด้วย Model 7C (หลังล้างกล่องเดิม ก่อนคิดผลจริง — ผลจริงใช้วันของแท่งใน rules ใหม่)
      sent = sent.then(function (r) { return runRejudge().then(function () { return r; }, function () { return r; }); });
      // ผลจริง +7/+30/+90 ของทุกบันทึก (ไม่เก็บใน doc — คิดจากราคาจริงทุกครั้งที่เปิดหน้า สเปก §5.1)
      return sent.then(function (r) { return loadOutcomes().then(function () { return r; }); });
    });
    state.inflight = p;
    return p;
  }

  // ---------------- ร่างในเครื่อง ----------------
  function readDraft() {
    var raw = lsGet(DRAFT_KEY);
    if (!raw) return null;
    var d;
    try { d = JSON.parse(raw); } catch (e) { return null; }
    if (!d || typeof d !== "object" || !isDocShape(d.doc)) return null;
    return { doc: d.doc, savedAt: typeof d.savedAt === "string" ? d.savedAt : null };
  }
  function writeDraft(doc) {
    var d = { doc: doc, savedAt: nowIso() };
    var s;
    try { s = JSON.stringify(d); } catch (e) { return false; }
    if (!lsSet(DRAFT_KEY, s)) return false;
    state.draft = d;
    return true;
  }
  function clearDraft() {
    lsRemove(DRAFT_KEY);
    state.draft = null;
  }

  // ---------------- ส่งขึ้นเซิร์ฟเวอร์: GET สด → merge → PUT ----------------
  function putDoc(doc) {
    function run() { return putOnce(doc); }
    var p = putChain ? putChain.then(run, run) : run();
    putChain = p;
    return p;
  }

  // ---------------- งานเขียนอัตโนมัติ (2026-12-18): ล้างกล่องเดิม · ตัดสินบันทึกเก่าใหม่ด้วย Model 7C ----------------
  // autoWrite(label, build): ต่อคิวเดียวกับการบันทึก (putChain) → GET สด → build(สำเนาสด) → ตรวจขนาด → PUT → GET ยืนยัน
  //   build คืน { doc, changed } หรือ null (ไม่มีอะไรต้องทำ) · changed = รายการที่เปลี่ยน (ใช้ยืนยันหลัง PUT)
  //   ไม่ส่งเลยเมื่อ GET ไม่สำเร็จ · ไม่มีคีย์ data · data ผิดรูป · data เป็น null ทั้งที่เคยเห็นเอกสารที่มีของ (state.seenEntries)
  //   — คำตอบแบบนั้นแปลว่าอ่านไม่ครบ ถ้าส่งทับจะลบบันทึกทั้งหมดบนเซิร์ฟเวอร์ · ไม่เขียนร่าง (งานนี้ลองใหม่เองตอนเปิดหน้าครั้งถัดไป)
  //   → Promise<{ ok, n, reason }> ไม่ reject
  function autoWrite(label, build) {
    function done(ok, n, reason) { return { ok: ok, n: n, reason: reason }; }
    function run() {
      var D = E();
      var changed = [];
      return getJson(DOC_URL).then(function (r) {
        if (!r.ok) return done(false, 0, "get");
        var body = r.body;
        if (!body || typeof body !== "object" || !Object.prototype.hasOwnProperty.call(body, "data")) return done(false, 0, "no-data");
        var server;
        if (body.data === null) {
          if (state.seenEntries) return done(false, 0, "null-after-data");
          server = D.emptyDoc();
        } else if (isDocShape(body.data)) {
          server = body.data;
        } else {
          return done(false, 0, "malformed");
        }
        var out = build(server);
        if (!out || !out.doc) return done(true, 0, "nothing");
        changed = arr(out.changed);
        if (D.docBytes(out.doc) > D.MAX_DOC_BYTES) return done(false, 0, "size");
        return sendJson(DOC_URL, "PUT", { data: out.doc }).then(function (w) {
          if (!w.ok) return done(false, 0, "put");
          return getJson(DOC_URL).then(function (c) {
            var cd = c.ok && c.body ? c.body.data : null;
            if (!isDocShape(cd) || !covers(cd, { entries: changed, trades: [] })) return done(false, 0, "confirm");
            state.doc = state.doc ? D.mergeDocs(cd, state.doc) : cd;
            if (cd.entries.length || cd.trades.length) state.seenEntries = true;
            return done(true, changed.length, null);
          });
        });
      }).then(null, function (e) {
        logError("งานอัตโนมัติ " + label, e);
        return done(false, 0, "error");
      });
    }
    var p = putChain ? putChain.then(run, run) : run();
    putChain = p;
    return p;
  }

  // ---- ล้างบันทึกของกล่องเดิม (สเปก §4 · ผู้ใช้สั่ง "ลบออกไปด้วยเลย เริ่มใหม่กับ model7C") ----
  var PURGE_BACKUP_KEY = "dj_purge_home_action_v1";
  var HA_LS_PREFIX = "home_action_";
  // ตราประทับของ tombstone ต้องใหม่กว่ารายการเดิมเสมอ (อีกเครื่องที่นาฬิกาเดินเร็วอาจเขียนรายการไว้ "ในอนาคต") — ไม่งั้น mergeDocs ให้ตัวเดิมชนะ
  function laterStamp(stamp, prev) {
    var p = Date.parse(prev);
    if (typeof prev !== "string" || !isFinite(p) || prev < stamp) return stamp;
    return new Date(p + 1).toISOString();
  }
  function hasOldBox(doc) {
    if (!doc || typeof doc !== "object") return false;
    if (Object.prototype.hasOwnProperty.call(doc, "haLaunchedAt")) return true;
    var hit = false;
    each(E().liveEntries(doc), function (e) { if (isOldBox(e)) hit = true; });
    return hit;
  }
  function oldBoxEntries(doc) {
    var out = [];
    each(E().liveEntries(doc), function (e) { if (isOldBox(e)) out.push(e); });
    return out;
  }
  // purgeBuild(stamp)(server) → สำเนาของ server ที่ entry ของกล่องเดิมทุกตัวเป็น tombstone + ไม่มี haLaunchedAt · ไม่มีอะไรต้องทำ = null
  function purgeBuild(stamp) {
    return function (server) {
      var D = E();
      if (!hasOldBox(server)) return null;
      var changed = [], entries = [], k;
      each(server.entries, function (e) {
        if (isOldBox(e) && !(e && e.deletedAt)) {
          var copy = {};
          for (k in e) if (Object.prototype.hasOwnProperty.call(e, k)) copy[k] = e[k];
          var tomb = D.tombstone(copy, laterStamp(stamp, e.updatedAt));
          if (tomb) { changed.push(tomb); entries.push(tomb); return; }
        }
        entries.push(e);
      });
      var doc = {};
      for (k in server) if (Object.prototype.hasOwnProperty.call(server, k) && k !== "haLaunchedAt") doc[k] = server[k];
      doc.entries = entries;
      doc.updatedAt = stamp;
      return { doc: doc, changed: changed };
    };
  }
  function purgeLocalKeys() {
    var keys = [];
    try {
      var ls = window.localStorage;
      if (!ls) return;
      for (var i = 0; i < ls.length; i++) {
        var key = ls.key(i);
        if (typeof key === "string" && key.indexOf(HA_LS_PREFIX) === 0) keys.push(key);
      }
    } catch (e) { return; }
    each(keys, function (key) { lsRemove(key); });
  }
  // สำรองครั้งเดียวใน BigCache (IndexedDB) ก่อนงานที่ลบ/เปลี่ยนของเดิม — มีอยู่แล้ว = ไม่เขียนทับ · ไม่มี BigCache/เขียนไม่ได้ = ทำงานต่อ
  function backupOnce(key, make) {
    var bc = window.BigCache;
    if (!bc || typeof bc.get !== "function" || typeof bc.set !== "function") return Promise.resolve(false);
    return Promise.resolve(bc.get(key)).then(function (have) {
      if (have != null) return false;
      return Promise.resolve(bc.set(key, make())).then(function (ok) { return ok === true; });
    }).then(null, function () { return false; });
  }
  // ---- ตัดสินบันทึกเก่าใหม่ด้วย Model 7C ครั้งเดียว (สเปก §5 · ผู้ใช้เลือก "(1) ตัดสินใหม่ด้วย Model 7C") ----
  //   เป้าหมาย = บันทึกของผู้ใช้ที่ rules ยังไม่ใช่ Model 7C · ตัดสินจากราคาที่รู้ได้ตอนเขียน (createdAt เวลากรุงเทพ)
  //   · createdAt เสีย → 23:59 ของวันที่บันทึก · หุ้นนอกรายชื่อตัดสินได้เลย (ไม่ดึงราคา) · ดึงราคาไม่ได้ = คงของเดิม + ชิปบอกเหตุ
  //   · อ่านรายชื่อไม่ได้ = ไม่ตัดสินเลย (รอเปิดหน้าครั้งถัดไป) · สำรองบันทึกเดิมทั้งก้อนครั้งเดียวก่อน PUT
  //   · ตอน PUT แทนเฉพาะรายการที่สำเนาสดยังไม่ถูกลบ · updatedAt เท่าตอนตัดสิน · ยังไม่ใช่ Model 7C (ไม่ทับสิ่งที่แก้จากที่อื่นระหว่างนั้น)
  // 2026-12-29: ก้อนสำรองก่อนตัดสินใหม่ด้วย Model 8 (ก้อนของรอบ 7C ยังอยู่ใน BigCache — ห้ามลบ)
  var REJUDGE_BACKUP_KEY = "dj_backup_before_m8_v1";
  function bangkokOf(iso) {
    if (typeof iso !== "string") return null;
    var ms = Date.parse(iso);
    if (!isFinite(ms)) return null;
    return new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 16);
  }
  function rejudgeNow(e) {
    var at = bangkokOf(e.createdAt);
    if (at) return at;
    return E().isYmd(e.date) ? e.date + "T23:59" : null;
  }
  // (2026-12-18) บันทึกที่ต้องตัดสิน (ใหม่) ด้วย Model 7C: กฎชุดเดิม (dj-rules-1) · หรือบันทึกตอนอ่านรายชื่อ Model 7C ไม่ได้ (m7c ·
  //   unjudged · list-unknown — ผู้ตรวจรอบสุดท้าย I1: ไม่งั้นค้างเป็น "ไม่รู้" ตลอดไป) — ตัดสิน ณ เวลาที่เขียน เท่ากับที่ฟอร์มจะตัดสิน
  //   2026-12-29 (Model 8): rules ที่ไม่ใช่ทั้ง m7c และ m8 · หรือยังตัดสินไม่ได้เพราะไม่รู้รายชื่อ / ไม่มีราคา QQQ → ตัดสินใหม่ด้วย
  //   Model 8 · m7c ที่ตัดสินแล้ว (รวม short / outside) คงคำตัดสินเดิมตลอดไป
  function needsRejudge(e) {
    var r = obj(e.rules), D = E();
    if (r.model !== D.M7C_MODEL && r.model !== D.M8_MODEL) return true;
    return r.state === "unjudged" && (r.reason === "list-unknown" || r.reason === "qqq-unknown");
  }
  function rejudgeTargets(doc) {
    var out = [];
    each(userEntries(doc), function (e) { if (needsRejudge(e)) out.push(e); });
    return out;
  }
  // ราคาอ้างอิงของบันทึก (ที่ outcomes ใช้คิด +7/+30/+90 · คาดถูก): วันของแท่งอ้างอิง หรือราคาปิดที่แช่แข็งไว้
  function hasRef(rules) {
    var r = obj(rules);
    return E().refDateOf(r) !== null || (typeof r.close === "number" && isFinite(r.close) && r.close > 0);
  }
  // rules ที่แช่แข็ง = ผลของ judge8 (บันทึกเก่า: judge7C) ไม่รวม ok/blocked + staleSource (รูปเดียวกับที่ฟอร์มบันทึก)
  function frozenRules(r, sourceType) {
    var out = {}, k;
    for (k in r) if (Object.prototype.hasOwnProperty.call(r, k) && k !== "ok" && k !== "blocked") out[k] = r[k];
    out.staleSource = sourceType === "SERVER_CACHED_DATA";
    return out;
  }
  function rejudgeBuild(judged, stamp) {
    return function (server) {
      var byId = {}, changed = [], entries = [], k;
      each(judged, function (j) { byId[j.id] = j; });
      each(server.entries, function (e) {
        var j = e && typeof e.id === "string" && Object.prototype.hasOwnProperty.call(byId, e.id) ? byId[e.id] : null;
        if (j && !e.deletedAt && e.updatedAt === j.base && needsRejudge(e) && !isOldBox(e)) {
          var copy = {};
          for (k in e) if (Object.prototype.hasOwnProperty.call(e, k)) copy[k] = e[k];
          copy.rules = j.rules;
          copy.verdict = j.verdict;
          copy.updatedAt = laterStamp(stamp, e.updatedAt);
          changed.push(copy);
          entries.push(copy);
          return;
        }
        entries.push(e);
      });
      if (!changed.length) return null;
      var doc = {};
      for (k in server) if (Object.prototype.hasOwnProperty.call(server, k)) doc[k] = server[k];
      doc.entries = entries;
      doc.updatedAt = stamp;
      return { doc: doc, changed: changed };
    };
  }
  function runRejudge() {
    var D = E();
    var targets = state.serverLoaded ? rejudgeTargets(state.doc) : [];
    if (!targets.length) {
      state.rejudge = state.rejudge.status === "done" ? { status: "done", n: state.rejudge.n, done: state.rejudge.done, failed: {} }
        : { status: "idle", n: 0, done: 0, failed: {} };
      return Promise.resolve(state.rejudge);
    }
    var run = { status: "running", n: targets.length, done: 0, failed: {} };
    state.rejudge = run;
    safeRender("เริ่มตัดสินบันทึกเก่าใหม่");
    var bySym = {}, syms = [];
    each(targets, function (e) {
      var sym = D.canonicalSymbol(e.symbol) || "";
      if (!Object.prototype.hasOwnProperty.call(bySym, sym)) { bySym[sym] = []; syms.push(sym); }
      bySym[sym].push(e);
    });
    var judged = [];
    // → false (nothing judged) when the new rules would lose the price reference the entry has: prices that no longer
    //   reach its date (0 bars now · a short server cache) — the entry keeps its rules and is tried again next load
    //   (final review C1: the reference is what +7/+30/+90 and คาดถูก are measured from)
    // 2026-12-29: Model 8 — QQQ's bars ride along (qqq = { ok, bars }) · → null (judged) or why not ("ref" · "qqq").
    //   A judgment that needs QQQ (qqq-unknown) while QQQ was unreadable — or that is the same qqq-unknown the entry already
    //   has — is not written: the entry keeps its rules and is tried again next load (no PUT on every load meanwhile)
    function judgeOne(e, bars, sourceType, watch, qqq) {
      var r = D.judge8(bars, { date: e.date, nowBangkok: rejudgeNow(e), symbol: e.symbol, watchlist: watch, qqqBars: qqq.bars });
      var had = obj(e.rules);
      if (r.state === "unjudged" && r.reason === "qqq-unknown" && (!qqq.ok || (had.model === D.M8_MODEL && had.reason === "qqq-unknown"))) return "qqq";
      var rules = frozenRules(r, sourceType);
      if (hasRef(e.rules) && !hasRef(rules)) return "ref";
      judged.push({ id: e.id, base: e.updatedAt, rules: rules, verdict: D.verdict8(obj(e.action).kind, rules) });
      return null;
    }
    function finish(status, n) {
      if (state.rejudge !== run) return run;     // มีรอบใหม่กว่าเริ่มแล้ว
      run.status = status;
      run.done = n;
      safeRender("ตัดสินบันทึกเก่าใหม่");
      return run;
    }
    return m7cReady().then(function (list) {
      list = list || {};
      if (list.status !== "ok" || !Array.isArray(list.watchlist)) {
        each(syms, function (s) { run.failed[s] = list.split ? "split" : "list"; });
        return finish("waiting", 0);
      }
      var watch = list.watchlist;
      // 2026-12-29 (Model 8): QQQ once, from the earliest date to judge − HISTORY_DAYS — a half lot reads QQQ's SMA 150 on
      // the cross day · unreadable → judged without it (qqq-unknown only where it matters, and that is not written)
      var qqq = { ok: false, bars: [] }, minAll = null;
      each(targets, function (e) { if (D.isYmd(e.date) && (minAll === null || e.date < minAll)) minAll = e.date; });
      var qqqRead = fetchBars("QQQ", minAll ? D.ymdAdd(minAll, -HISTORY_DAYS) : null).then(function (q) {
        if (q && q.ok) qqq = { ok: true, bars: q.bars };
      }, function () { /* stays unreadable */ });
      // every symbol's prices are fetched — those outside the list too: judged "outside" all the same, but the as-of bar
      // and close are what the entry's outcomes are measured from (final review C1 · spec §4.2), as the form records them
      return pool(syms, OHLC_CONCURRENCY, function (sym) {
        var min = null;
        each(bySym[sym], function (e) { if (D.isYmd(e.date) && (min === null || e.date < min)) min = e.date; });
        var start = min ? D.ymdAdd(min, -HISTORY_DAYS) : null;
        return Promise.all([fetchBars(sym, start), qqqRead]).then(function (all) {
          var res = all[0];
          if (!res.ok) { run.failed[sym] = "fetch"; return; }
          each(bySym[sym], function (e) { var why = judgeOne(e, res.bars, res.sourceType, watch, qqq); if (why) run.failed[sym] = why; });
        }).then(null, function (err) {
          logError("ตัดสินบันทึกเก่าใหม่ " + sym, err);
          run.failed[sym] = "fetch";
        });
      }).then(function () {
        if (!judged.length) return finish("waiting", 0);
        var stamp = nowIso();
        var snapshot = JSON.parse(JSON.stringify(targets));
        return backupOnce(REJUDGE_BACKUP_KEY, function () { return { at: stamp, entries: snapshot }; }).then(function () {
          return autoWrite("ตัดสินบันทึกเก่าใหม่", rejudgeBuild(judged, stamp));
        }).then(function (res) {
          if (!res.ok) return finish("waiting", 0);
          var failedAny = false, s;
          for (s in run.failed) if (Object.prototype.hasOwnProperty.call(run.failed, s)) failedAny = true;
          return finish(failedAny || res.n < targets.length ? "waiting" : "done", res.n);
        });
      });
    }).then(null, function (err) {
      logError("ตัดสินบันทึกเก่าใหม่", err);
      return finish("waiting", 0);
    });
  }

  function runPurge() {
    purgeLocalKeys();
    if (!state.serverLoaded || !hasOldBox(state.doc)) return Promise.resolve({ ok: true, n: 0, reason: "nothing" });
    var stamp = nowIso();
    var snapshot = JSON.parse(JSON.stringify(oldBoxEntries(state.doc)));
    return backupOnce(PURGE_BACKUP_KEY, function () { return { at: stamp, entries: snapshot }; }).then(function () {
      return autoWrite("ล้างกล่องเดิม", purgeBuild(stamp));
    }).then(function (res) {
      if (res.ok && res.n) safeRender("ล้างกล่องเดิม");
      return res;
    });
  }

  // doc ครอบ sub ครบไหม: ทุกรายการ (ที่มี id) ของ sub อยู่ใน doc ด้วยตราประทับเท่ากันหรือใหม่กว่า
  //   (กติกาเดียวกับ mergeDocs ของเอนจิน: updatedAt ใหม่กว่าชนะ · tombstone ก็เป็นรายการที่มี updatedAt)
  function covers(doc, sub) {
    if (!sub) return true;
    if (!doc) return false;
    var have = {};
    each(doc.entries, function (x) { if (x && typeof x.id === "string") have["e:" + x.id] = x; });
    each(doc.trades, function (x) { if (x && typeof x.id === "string") have["t:" + x.id] = x; });
    var ok = true;
    function check(prefix, list) {
      each(list, function (s) {
        if (!ok || !s || typeof s !== "object" || typeof s.id !== "string" || s.id === "") return;   // ไม่มี id = merge ทิ้งอยู่แล้ว
        var m = have[prefix + s.id];
        var su = typeof s.updatedAt === "string" ? s.updatedAt : "";
        var mu = m && typeof m.updatedAt === "string" ? m.updatedAt : "";
        if (!m || mu < su) ok = false;
      });
    }
    check("e:", sub.entries);
    check("t:", sub.trades);
    return ok;
  }

  // วาดใหม่หลังงาน async — ข้อมูลถึงเซิร์ฟเวอร์/ร่างถูกเก็บแล้ว การวาดพังต้องไม่ทำให้สถานะที่บอกผู้ใช้กลับด้าน
  function safeRender(where) {
    try { render(); } catch (e) {
      try { if (window.console && console.error) console.error("decision-journal: วาดหน้าหลัง" + where + "ไม่สำเร็จ", e); } catch (e2) { /* ไม่มี console */ }
    }
  }

  function putOnce(doc) {
    var D = E();
    state.saving = true;
    state.syncState = "saving";
    state.syncNote = null;
    safeRender("เริ่มบันทึก");

    // ร่างที่ค้าง (localStorage + หน่วยความจำ) ไปด้วยทุกครั้ง — ไม่งั้นถ้าเปิดหน้าตอนโหลดไม่ได้แล้วบันทึกรายการใหม่
    // doc ที่ส่ง/ร่างที่เขียนทับจะไม่มีรายการค้างนั้น แล้วร่างถูกลบทั้งที่ยังไม่ถึงเซิร์ฟเวอร์ (สเปก §6: ห้ามข้อมูลหาย)
    var pend = pendingUnion();
    var full = pend ? mergeKeep(pend, doc) : doc;
    var merged = null;

    function fail(reason) {
      var keep = merged || full;
      // อ่านร่าง "ตอนนี้" อีกรอบก่อนเขียนทับ — แท็บอื่นอาจเขียนร่างเพิ่มระหว่างที่ GET/PUT ของแท็บนี้ค้างอยู่
      //   (กติกาเดียวกับ succeed() ที่อ่านร่างซ้ำก่อนลบ) ไม่งั้นรายการของแท็บนั้นหายเมื่อปิดแท็บนั้นไป
      var cur = readDraft();
      if (cur) {
        try { keep = mergeKeep(cur.doc, keep); } catch (e) { /* รวมไม่ได้ — อย่างน้อยเก็บของแท็บนี้ไว้ */ }
      }
      state.pendingDoc = keep;
      state.doc = mergeKeep(state.doc || D.emptyDoc(), keep);
      state.saving = false;
      state.syncReason = reason;
      if (writeDraft(keep)) {
        state.syncState = "draft";
        state.syncNote = DRAFT_NOTE;
      } else {
        state.syncState = "error";
        state.syncNote = NO_DRAFT_NOTE;
      }
      try { state.symbols = buildSymbols(); } catch (e) { /* รายการสัญลักษณ์เก่ายังใช้ได้ */ }
      safeRender("บันทึกไม่สำเร็จ");
      return false;
    }
    function errText(e) { return String((e && e.message) || e || ""); }

    // PUT สำเร็จแล้ว = ข้อมูลอยู่บนเซิร์ฟเวอร์ ตั้งสถานะก่อนแล้วค่อยวาด (วาดพังก็ยังบอกว่าบันทึกแล้วตามจริง)
    function succeed() {
      state.doc = merged;
      state.saving = false;
      state.syncState = "saved";
      state.syncNote = SAVED_NOTE;
      state.syncReason = null;
      state.syncAt = nowBangkok().slice(11, 16);
      state.loadError = null;
      state.serverLoaded = true;           // merged = สำเนาเซิร์ฟเวอร์ที่ GET สด ∪ ของในเครื่อง และ PUT ผ่านแล้ว
      if (covers(merged, state.pendingDoc)) state.pendingDoc = null;
      // ลบร่างเฉพาะเมื่อทุกรายการในร่าง "ตอนนี้" อยู่ใน doc ที่ PUT ไปแล้ว (แท็บอื่นอาจเขียนร่างเพิ่มระหว่างส่ง)
      var d = readDraft();
      if (!d || covers(merged, d.doc)) clearDraft();
      else state.draft = d;
      try { state.symbols = buildSymbols(); } catch (e) { /* วาดใหม่ครั้งหน้า */ }
      safeRender("บันทึกสำเร็จ");
      return true;
    }

    function onPut(w) {
      if (!w.ok) return fail(failReason(w));
      return succeed();
    }
    function onGet(r) {
      if (!r.ok) return fail("อ่านสำเนาบนเซิร์ฟเวอร์ก่อนบันทึกไม่สำเร็จ · " + failReason(r));
      var data = r.body ? r.body.data : null;
      var server;
      if (data == null) server = D.emptyDoc();
      else if (isDocShape(data)) server = data;
      else return fail("ข้อมูลบนเซิร์ฟเวอร์ผิดรูป จึงไม่ส่งทับ");
      var bytes;
      try {
        merged = D.mergeDocs(server, full);
        bytes = D.docBytes(merged);
      } catch (e) {
        merged = null;
        return fail("เกิดข้อผิดพลาดระหว่างรวมกับสำเนาบนเซิร์ฟเวอร์ (" + errText(e) + ")");
      }
      if (bytes > D.MAX_DOC_BYTES) return fail("ขนาดบันทึกเกินที่เซิร์ฟเวอร์รับ (" + fmtNum(bytes / D.MAX_DOC_BYTES * 100, 0) + "%)");
      // ตัวจัดการ error ผูกเฉพาะขั้นเครือข่าย — error หลัง PUT สำเร็จต้องไม่ถูกนับว่า "ไม่ได้บันทึก"
      return sendJson(DOC_URL, "PUT", { data: merged }).then(onPut, function (e) {
        return fail("เกิดข้อผิดพลาดระหว่างส่ง (" + errText(e) + ")");
      });
    }
    return getJson(DOC_URL).then(onGet, function (e) {
      return fail("เกิดข้อผิดพลาดระหว่างอ่านสำเนาบนเซิร์ฟเวอร์ (" + errText(e) + ")");
    });
  }

  function retrySync() {
    var pending = pendingUnion();
    if (!pending) return Promise.resolve(false);
    return putDoc(pending).then(afterDocChange);
  }

  // หลังเอกสารเปลี่ยน (บันทึก/ส่งร่าง) → คิดผลจริงของรายการใหม่ · ค่าที่คืนคือผลของการบันทึกเดิมเสมอ
  //   (ผลจริงดึงไม่สำเร็จ ไม่ได้แปลว่าบันทึกไม่สำเร็จ)
  function afterDocChange(ok) {
    return loadOutcomes().then(function () { return ok; }, function () { return ok; });
  }

  // ---------------- ราคา /api/ohlc + cache (สเปก §5.2 · §6) ----------------
  function ohlcCacheRead() {
    var raw = lsGet(OHLC_KEY);
    if (!raw) return {};
    try {
      var o = JSON.parse(raw);
      return (o && typeof o === "object" && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
  }
  function packBars(bars) {
    var out = [];
    each(bars, function (b) { if (b && typeof b === "object") out.push([b.date, b.high, b.low, b.close]); });
    return out;
  }
  function unpackBars(rows) {
    var out = [];
    each(rows, function (r) { if (Array.isArray(r)) out.push({ date: r[0], high: r[1], low: r[2], close: r[3] }); });
    return out;
  }
  // ใช้ของใน cache ได้เมื่อ: วันเดียวกัน (กรุงเทพ) · แท่งที่ "ปิดแล้ว" ยังเป็นแท่งเดิม (ไม่งั้นแท่งที่ดึงมาตอนยังไม่ปิดจะถูกนับเป็นราคาปิด)
  //   · ช่วงที่ดึงไว้เริ่มเก่าพอ
  function cacheFits(c, start, ymd, cutoff) {
    return !!c && typeof c === "object" && c.at === ymd && c.cutoff === cutoff &&
      typeof c.start === "string" && c.start <= start && Array.isArray(c.bars);
  }
  function ohlcCacheWrite(sym, entry) {
    var all = ohlcCacheRead(), keep = {}, keys = [], k;
    for (k in all) {
      if (Object.prototype.hasOwnProperty.call(all, k) && k !== sym && all[k] && all[k].at === entry.at) keys.push(k);
    }
    while (keys.length > OHLC_CACHE_MAX - 1) keys.shift();
    each(keys, function (x) { keep[x] = all[x]; });
    keep[sym] = entry;
    if (lsSet(OHLC_KEY, JSON.stringify(keep))) return;
    var only = {};
    only[sym] = entry;
    if (!lsSet(OHLC_KEY, JSON.stringify(only))) lsRemove(OHLC_KEY);
  }

  // → Promise<{ ok, bars, sourceType, error?, notFound?, cached? }> ไม่ reject
  function fetchBars(symbol, startYmd) {
    var D = E();
    var sym = D.canonicalSymbol(symbol);
    if (!sym) return Promise.resolve({ ok: false, bars: [], sourceType: null, error: "สัญลักษณ์ว่าง" });
    var now = nowBangkok();
    var ymd = now.slice(0, 10);
    var cutoff = D.closedBarCutoff(D.marketOf(sym), now);
    var start = D.isYmd(startYmd) ? startYmd : D.ymdAdd(ymd, -HISTORY_DAYS);
    var mem = state.pricesBySymbol[sym];
    if (cacheFits(mem, start, ymd, cutoff)) {
      return Promise.resolve({ ok: true, bars: mem.bars, sourceType: mem.sourceType, cached: true });
    }
    var disk = ohlcCacheRead()[sym];
    if (cacheFits(disk, start, ymd, cutoff)) {
      var restored = unpackBars(disk.bars);
      state.pricesBySymbol[sym] = { bars: restored, sourceType: disk.sourceType || null, at: ymd, start: disk.start, cutoff: cutoff };
      return Promise.resolve({ ok: true, bars: restored, sourceType: disk.sourceType || null, cached: true });
    }
    var key = sym + "|" + start + "|" + ymd + "|" + cutoff;
    if (barsInflight[key]) return barsInflight[key];
    var url = "/api/ohlc?symbol=" + encodeURIComponent(D.providerSymbol(sym)) + "&start=" + start + "&_ts=" + wallClock().getTime();
    var p = getJson(url).then(function (r) {
      var body = r.body && typeof r.body === "object" ? r.body : {};
      var bars = Array.isArray(body.bars) ? body.bars : null;
      // Yahoo ตอบ 404 = ไม่มีสัญลักษณ์นี้ที่แหล่งข้อมูล → "ได้ 0 แท่งอย่างชัดเจน" (สเปก §5.2: กองทุน RMF ฯลฯ บันทึกได้เป็น unknown)
      var notFound = !r.ok && typeof body.error === "string" && /\(404\)/.test(body.error);
      if (!(r.ok && bars) && !notFound) return { ok: false, bars: [], sourceType: null, error: failReason(r) };
      var got = notFound ? [] : bars;
      var sourceType = notFound ? "NOT_FOUND" : (typeof body.sourceType === "string" ? body.sourceType : null);
      state.pricesBySymbol[sym] = { bars: got, sourceType: sourceType, at: ymd, start: start, cutoff: cutoff };
      ohlcCacheWrite(sym, { at: ymd, start: start, cutoff: cutoff, sourceType: sourceType, bars: packBars(got) });
      return { ok: true, bars: got, sourceType: sourceType, notFound: notFound };
    });
    barsInflight[key] = p;
    function settle() { if (barsInflight[key] === p) delete barsInflight[key]; }
    p.then(settle, settle);
    return p;
  }

  // ---------------- ผลจริง +7/+30/+90 (สเปก §5.4) ----------------
  // ทำงานทีละไม่เกิน limit ตัว · ใช้ window.mapWithConcurrency (api-auth.js) ถ้ามี · worker พังตัวเดียวไม่หยุดตัวอื่น
  function pool(items, limit, worker) {
    if (typeof window.mapWithConcurrency === "function") {
      try { return Promise.resolve(window.mapWithConcurrency(items, limit, worker)); } catch (e) { return Promise.resolve([]); }
    }
    return new Promise(function (resolve) {
      var n = items.length, next = 0, done = 0;
      if (!n) { resolve([]); return; }
      function finishOne() {
        done++;
        if (done === n) resolve([]);
        else runNext();
      }
      function runNext() {
        if (next >= n) return;
        var i = next++;
        var p;
        try { p = Promise.resolve(worker(items[i], i)); } catch (e) { p = Promise.resolve(); }
        p.then(finishOne, finishOne);
      }
      for (var k = 0; k < Math.min(limit, n); k++) runNext();
    });
  }

  function logError(where, e) {
    try { if (window.console && console.error) console.error("decision-journal: " + where + "ไม่สำเร็จ", e); } catch (e2) { /* ไม่มี console */ }
  }

  // ดึงราคา 1 ครั้งต่อสัญลักษณ์ (ช่วงเริ่ม = วันที่บันทึกเก่าสุดของสัญลักษณ์นั้น − MAX_STALE_DAYS ให้มีแท่ง as-of ที่ใช้เป็นราคาตั้งต้น)
  // แล้ว _state.outcomesById[id] = outcomes(entry, bars, nowBangkok) — หน้าไม่คิดผลเอง
  // ดึงไม่สำเร็จ → priceErrBySymbol[sym] และไม่สร้างผลปลอม (การ์ดบอกว่ายังไม่รู้) · ไม่ reject
  function loadOutcomes() {
    var D = E();
    if (!D || !state.doc) return Promise.resolve();
    var groups = {}, syms = [];
    try {
      each(userEntries(state.doc), function (e) {
        var sym = D.canonicalSymbol(e.symbol);
        if (!sym || !D.isYmd(e.date) || typeof e.id !== "string") return;
        var g = groups[sym];
        if (!g) { g = groups[sym] = { min: e.date, entries: [] }; syms.push(sym); }
        if (e.date < g.min) g.min = e.date;
        g.entries.push(e);
      });
    } catch (err) {
      logError("เตรียมดึงราคาผลจริง", err);
      return Promise.resolve();
    }
    // ไม้ที่ยังเปิดอยู่ของสัญลักษณ์ที่ไม่มีบันทึก (เพิ่มไม้เดี่ยว) ต้องมีราคาปิดล่าสุดด้วย — ดึงช่วงสั้นพอได้แท่งล่าสุด
    //   ดึงในรอบเดียวกัน (ไม่ยิงซ้ำ) · สัญลักษณ์ที่มีบันทึกอยู่แล้วใช้ราคาชุดเดียวกับผลจริง
    try {
      each(D.fifo(D.liveTrades(state.doc), null).open, function (o) {
        if (!o || !o.symbol || groups[o.symbol]) return;
        groups[o.symbol] = { min: null, entries: [] };
        syms.push(o.symbol);
      });
    } catch (err) {
      logError("หาไม้ที่เปิดอยู่", err);
    }
    if (!syms.length) return Promise.resolve();
    var now = nowBangkok();
    outcomeRuns++;
    state.outcomesLoading = true;
    safeRender("เริ่มดึงราคาผลจริง");
    function work(sym) {
      var g = groups[sym];
      var start = g.min ? D.ymdAdd(g.min, -D.MAX_STALE_DAYS) : D.ymdAdd(now.slice(0, 10), -TRADE_PRICE_DAYS);
      return fetchBars(sym, start).then(function (res) {
        if (!res.ok) {
          state.priceErrBySymbol[sym] = res.error || "ดึงราคาไม่สำเร็จ";
          return;
        }
        delete state.priceErrBySymbol[sym];
        each(g.entries, function (e) { state.outcomesById[e.id] = D.outcomes(e, res.bars, now); });
      }).then(null, function (err) {
        state.priceErrBySymbol[sym] = "คำนวณผลจริงไม่สำเร็จ (" + String((err && err.message) || err || "") + ")";
      });
    }
    function end() {
      outcomeRuns = Math.max(0, outcomeRuns - 1);
      state.outcomesLoading = outcomeRuns > 0;
      safeRender("ดึงราคาผลจริงเสร็จ");
    }
    return pool(syms, OHLC_CONCURRENCY, work).then(end, end);
  }

  // ---------------- ฟอร์ม: อ่าน/เขียนค่าจาก DOM ----------------
  function field(id) {
    try { return document.getElementById(id); } catch (e) { return null; }
  }
  function valOf(id) {
    var el = field(id);
    if (!el || el.value == null) return "";
    return String(el.value);
  }
  function checkedOf(id) {
    var el = field(id);
    return !!(el && el.checked);
  }
  function readForm() {
    if (!field("djSymbol")) return;          // ฟอร์มยังไม่ถูกวาด
    var f = state.form;
    f.symbol = valOf("djSymbol");
    f.date = valOf("djDate");
    f.event = valOf("djEvent");
    f.direction = valOf("djDirection");
    var h = valOf("djHorizon"), hn = Number(h);
    f.horizonDays = (h !== "" && isFinite(hn)) ? hn : null;
    f.action = valOf("djAction");
    f.plan = valOf("djPlan");
    f.withTrade = checkedOf("djWithTrade");
    f.qty = valOf("djQty");
    f.price = valOf("djPrice");
    f.fee = valOf("djFee");
    f.currency = valOf("djCurrency");
  }
  function writeFormToDom() {
    var f = state.form;
    function setV(id, v) { var el = field(id); if (el) el.value = v; }
    function setC(id, v) { var el = field(id); if (el) el.checked = !!v; }
    setV("djSymbol", f.symbol);
    setV("djDate", f.date || todayYmd());
    setV("djEvent", f.event);
    setV("djDirection", f.direction);
    setV("djHorizon", f.horizonDays == null ? "" : String(f.horizonDays));
    setV("djAction", f.action);
    setV("djPlan", f.plan);
    setC("djWithTrade", f.withTrade);
    setV("djQty", f.qty);
    setV("djPrice", f.price);
    setV("djFee", f.fee);
    setV("djCurrency", f.currency);
  }
  function resetForm() {
    state.form = emptyForm();
    state.preview = null;
    state.formError = null;
    writeFormToDom();
  }
  function isTradeAction(kind) { return kind === "buy" || kind === "sell"; }

  // ---------------- รายชื่อ Model 7C (สเปก 2026-12-18 §3 "The watchlist") ----------------
  // อ่านสำเนาค่าตั้งบนเซิร์ฟเวอร์ (?doc=sdt) ทุกครั้งที่โหลดหน้า ก่อนตัดสินอะไร แล้วใช้ตัวที่ใหม่กว่า (savedAt) ระหว่างค่าตั้งของ
  //   เครื่องนี้ (sdtConfig_v2) กับสำเนาบนเซิร์ฟเวอร์ — คำตัดสินถูกแช่แข็ง เครื่องแรกที่เปิดหน้าจึงต้องไม่ล็อกรายชื่อเก่าของตัวเองไว้
  //   ไม่มีสำเนาและไม่มีค่าตั้งของเครื่องนี้ = ผู้ใช้ไม่เคยแก้ → รายชื่อตั้งต้นของ Model 7C
  //   อ่านสำเนาไม่ได้และไม่มีค่าตั้งของเครื่องนี้ = ไม่รู้รายชื่อ (status "unknown") → ไม่แช่แข็งอะไร: ฟอร์มบันทึกเป็น "ตัดสินไม่ได้"
  //   และการตัดสินบันทึกเก่าใหม่รอรอบหน้า · สมาชิกภาพใช้ parseTicker ของ store (เอนจินทำ) ตัวเดียวกับหน้า Model 7C
  function m7cOwnConfig(S) {
    var keys = S.KEYS || {}, raw = null;
    each([keys.config, keys.configV1], function (k) {
      if (raw || typeof k !== "string") return;
      var txt = lsGet(k);
      if (!txt) return;
      try {
        var o = JSON.parse(txt);
        if (o && typeof o === "object" && !Array.isArray(o)) raw = o;
      } catch (e) { /* ค่าเสีย = ไม่มีค่าตั้งของเครื่องนี้ */ }
    });
    if (!raw) return null;
    var cfg = S.cleanConfig(raw);
    // บันทึกก่อนรอบแปดไม่มี savedAt = ผู้ใช้แก้เอง แต่เก่ากว่าทุกตรา (กติกาเดียวกับ SystemTradingStore.loadConfig)
    if (!Object.prototype.hasOwnProperty.call(raw, "savedAt")) cfg.savedAt = 1;
    return cfg;
  }
  function stampOf(v) { return typeof v === "number" && isFinite(v) && v > 0 ? v : 0; }
  function m7cListOf(S, cfg) {
    var out = [];
    each(S.watchlistOf(cfg), function (w) {
      if (w && typeof w.ticker === "string") out.push({ ticker: w.ticker, grade: typeof w.grade === "string" ? w.grade : null });
    });
    return out;
  }
  var m7cSeq = 0;
  var M7C_SPLIT_TEXT = "ค่าตั้งของเครื่องนี้ไม่ตรงกับชุดบนเซิร์ฟเวอร์ — เลือกชุดที่หน้า System Daily Trading";
  function m7cLoad() {
    var S = window.SystemTradingStore;
    var seq = ++m7cSeq;
    if (!S || typeof S.readRemoteConfig !== "function" || typeof S.cleanConfig !== "function" || typeof S.watchlistOf !== "function") {
      state.m7c = { status: "unknown", watchlist: null, source: null, error: "โหลดตัวอ่านค่าตั้ง System Daily Trading ไม่สำเร็จ" };
      state.m7cPromise = Promise.resolve(state.m7c);
      return state.m7cPromise;
    }
    state.m7c = { status: "loading", watchlist: null, source: null, error: null };
    var p = Promise.resolve().then(function () { return S.readRemoteConfig(); }).then(null, function (e) {
      return { state: "error", error: String((e && e.message) || e || "") };
    }).then(function (rc) {
      var own = null, cfg = null, source = null, split = false, next;
      try { own = m7cOwnConfig(S); } catch (e) { own = null; }
      if (rc && rc.state === "ok" && rc.config) {
        // two sets of settings (2026-12-18 · the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ"): this
        // browser's list and the copy's differ → neither is assumed — "newer" can be the stale one (settings saved before
        // round eight are stamped 1; a test browser writes the same copy) and a verdict is frozen. The list is unknown
        // until the user picks a set at System Daily Trading (its two-sets card): nothing is judged against it meanwhile.
        try { split = !!own && JSON.stringify(m7cListOf(S, own)) !== JSON.stringify(m7cListOf(S, rc.config)); } catch (e) { split = true; }
        if (split) cfg = null;
        else if (own && stampOf(own.savedAt) >= stampOf(rc.savedAt)) { cfg = own; source = "own"; }
        else { cfg = rc.config; source = "remote"; }
      } else if (rc && rc.state === "none") {
        if (own) { cfg = own; source = "own"; } else { cfg = S.cleanConfig(null); source = "default"; }
      } else if (own) { cfg = own; source = "own"; }
      try {
        next = split ? { status: "unknown", watchlist: null, source: null, split: true, error: M7C_SPLIT_TEXT }
          : cfg ? { status: "ok", watchlist: m7cListOf(S, cfg), source: source, error: null }
          : { status: "unknown", watchlist: null, source: null, error: (rc && rc.error) || "" };
      } catch (e) { next = { status: "unknown", watchlist: null, source: null, error: String((e && e.message) || e || "") }; }
      if (seq === m7cSeq) state.m7c = next;
      return next;
    });
    state.m7cPromise = p;
    return p;
  }
  function m7cReady() { return state.m7cPromise || m7cLoad(); }

  // ---------------- ดูว่ากฎบอกอะไร (Model 8 · 2026-12-29 — เดิม Model 7C) ----------------
  // preview = { status, symbol, date, now, bars, sourceType, notFound, error, watchlist, m7cStatus, qqqBars, qqqOk, memo }
  //   qqqBars = ราคา QQQ ที่ดึงคู่กัน (ครึ่งไม้ของ Model 8) · ดึงไม่ได้ = [] → qqq-unknown เฉพาะเมื่อต้องใช้
  //   status: loading | bad-symbol | blocked (future/bad-input/stale/no-engine) | failed | no-bars | ok
  //   now + watchlist ถูกแช่ไว้ตอนดู — ตอนบันทึกคิดซ้ำจากแท่ง เวลา และรายชื่อชุดเดิม (สิ่งที่บันทึก = สิ่งที่เห็นบนจอ)
  function rulesFor(p) {
    if (!p.memo) p.memo = {};
    if (!p.memo.r) {
      var r = E().judge8(p.bars || [], { date: p.date, nowBangkok: p.now, symbol: p.symbol, watchlist: p.watchlist || null, qqqBars: p.qqqBars || [] });
      r.staleSource = p.sourceType === "SERVER_CACHED_DATA";   // /api/ohlc ดึงสดไม่ได้ ใช้สำเนาบนเซิร์ฟเวอร์
      p.memo.r = r;
    }
    return p.memo.r;
  }

  function previewRules() {
    readForm();
    var D = E();
    var f = state.form;
    var now = nowBangkok();
    var sym = D.canonicalSymbol(f.symbol);
    var date = f.date;
    var seq = ++previewSeq;
    state.formError = null;
    state.lastSave = null;
    if (!sym) {
      state.preview = { status: "bad-symbol", symbol: "", date: date, now: now };
      render();
      return Promise.resolve();
    }
    // วันที่ใช้ไม่ได้ / อยู่ในอนาคต → เอนจินบอกได้ทันทีโดยไม่ต้องดึงราคา
    var pre = D.judge8([], { date: date, nowBangkok: now, symbol: sym, watchlist: null });
    if (pre.blocked === "bad-input" || pre.blocked === "future") {
      state.preview = { status: "blocked", blocked: pre.blocked, symbol: sym, date: date, now: now, bars: [], memo: {} };
      render();
      return Promise.resolve();
    }
    state.preview = { status: "loading", symbol: sym, date: date, now: now };
    render();
    return Promise.all([fetchBars(sym, D.ymdAdd(date, -HISTORY_DAYS)), m7cReady(), fetchBars("QQQ", D.ymdAdd(date, -HISTORY_DAYS))]).then(function (all) {
      if (seq !== previewSeq) return;
      var res = all[0], list = all[1] || {};
      if (!res.ok) {
        state.preview = { status: "failed", symbol: sym, date: date, now: now, error: res.error || "" };
        render();
        return;
      }
      var p = {
        status: "", symbol: sym, date: date, now: now, bars: res.bars, sourceType: res.sourceType, notFound: !!res.notFound,
        watchlist: list.status === "ok" ? list.watchlist : null, m7cStatus: list.status === "ok" ? "ok" : "unknown",
        m7cError: list.error || "", m7cSplit: !!list.split, qqqBars: all[2] && all[2].ok ? all[2].bars : [], qqqOk: !!(all[2] && all[2].ok), memo: {}
      };
      var rules = rulesFor(p);
      p.status = rules.ok ? "ok" : (rules.blocked === "no-bars" ? "no-bars" : "blocked");
      p.blocked = rules.blocked;
      state.preview = p;
      render();
    }).then(null, function (e) {
      if (seq !== previewSeq) return;
      state.preview = { status: "failed", symbol: sym, date: date, now: now, error: String((e && e.message) || e || "") };
      render();
    });
  }

  function previewMatchesForm() {
    var p = state.preview;
    if (!p) return false;
    return p.symbol === E().canonicalSymbol(state.form.symbol) && p.date === state.form.date;
  }
  function canSave() {
    var p = state.preview;
    return !!p && (p.status === "ok" || p.status === "no-bars") && previewMatchesForm() && !state.saving;
  }

  // ---------------- บันทึก ----------------
  function refuse(msg) {
    state.formError = msg;
    render();
    return Promise.resolve(false);
  }

  function save() {
    readForm();
    var D = E();
    var f = state.form;
    var p = state.preview;
    state.formError = null;
    if (state.saving) return Promise.resolve(false);
    if (!p || !previewMatchesForm()) {
      return refuse("กด “ดูว่ากฎบอกอะไร” ก่อนบันทึก" + (p ? " — สัญลักษณ์หรือวันที่เปลี่ยนหลังดูกฎ" : ""));
    }
    if (p.status !== "ok" && p.status !== "no-bars") return refuse("ยังบันทึกไม่ได้ — ดูเหตุผลในกล่องกฎด้านบน");
    var missing = [];
    if (!findKey(D.DIRECTIONS, f.direction)) missing.push("คาดว่าราคาจะ");
    if (D.HORIZONS.indexOf(f.horizonDays) < 0) missing.push("ภายใน");
    if (!findKey(D.ACTIONS, f.action)) missing.push("ทำอะไร");
    if (missing.length) return refuse("ยังไม่ได้เลือก: " + missing.join(" · "));

    var full = rulesFor(p);
    if (!(full.ok || full.blocked === "no-bars")) return refuse("ยังบันทึกไม่ได้ — ดูเหตุผลในกล่องกฎด้านบน");
    var rules = {}, k;
    for (k in full) {
      if (Object.prototype.hasOwnProperty.call(full, k) && k !== "ok" && k !== "blocked") rules[k] = full[k];
    }
    rules = JSON.parse(JSON.stringify(rules));   // แยกออกจากของที่แสดงบนจอ — บันทึกแล้วแช่แข็ง
    var feelings = [];
    each(D.FEELINGS, function (x) { if (f.feelings.indexOf(x.key) >= 0) feelings.push(x.key); });

    var stamp = nowIso();
    var entry = {
      id: D.newId("e"), createdAt: stamp, updatedAt: stamp, deletedAt: null,
      date: p.date, symbol: p.symbol, label: "",
      context: { event: trimStr(f.event), feelings: feelings, note: "" },
      view: { direction: f.direction, horizonDays: f.horizonDays },
      action: { kind: f.action, plan: trimStr(f.plan), tradeIds: [] },
      rules: rules,
      verdict: D.verdict8(f.action, rules),
      review: { reviewedAt: null, selfVerdict: null, lesson: "" }
    };
    var trades = [];
    if (f.withTrade && isTradeAction(f.action)) {
      var qty = numIn(f.qty);
      var price = numIn(f.price);
      var fee = trimStr(f.fee) === "" ? 0 : numIn(f.fee);
      var bad = [];
      if (qty === null || !(qty > 0)) bad.push("จำนวนต้องมากกว่า 0");
      if (price === null || !(price > 0)) bad.push("ราคาต่อหน่วยต้องมากกว่า 0");
      if (fee === null || fee < 0) bad.push("ค่าธรรมเนียมต้องเป็นตัวเลขที่ไม่ติดลบ");
      if (bad.length) return refuse("ไม้จริง: " + bad.join(" · "));
      var currency = (f.currency === "THB" || f.currency === "USD") ? f.currency : D.currencyOf(p.symbol);
      var tr = {
        id: D.newId("t"), createdAt: stamp, updatedAt: stamp, deletedAt: null,
        date: p.date, symbol: p.symbol, side: f.action, qty: qty, price: price,
        currency: currency, fee: fee, note: "", entryId: entry.id
      };
      entry.action.tradeIds = [tr.id];
      trades.push(tr);
    }

    // กติกาเดียวกับเซิร์ฟเวอร์ (สเปก §6) — รายการเสียตัวเดียวทำให้ทั้ง doc ถูกปฏิเสธตลอดไป จึงไม่ส่งเลย
    var problems = [];
    each([entry].concat(trades), function (it) {
      each(D.itemProblems(it), function (code) {
        var th = PROBLEM_TH[code] || code;
        if (problems.indexOf(th) < 0) problems.push(th);
      });
    });
    if (problems.length) return refuse("ข้อมูลไม่ครบตามที่เซิร์ฟเวอร์รับ (" + problems.join(" · ") + ") — ยังไม่ได้ส่ง");

    var local = mergeKeep(state.doc || D.emptyDoc(), { v: D.VERSION, updatedAt: stamp, entries: [entry], trades: trades });
    var bytes = D.docBytes(local);
    if (bytes > D.MAX_DOC_BYTES) {
      return refuse("พื้นที่บันทึกเต็ม (" + fmtNum(bytes / D.MAX_DOC_BYTES * 100, 0) + "% ของที่เซิร์ฟเวอร์รับ) — ยังไม่ได้ส่ง");
    }
    state.doc = local;
    state.symbols = buildSymbols();
    state.lastSave = { symbol: p.symbol, date: p.date };
    state.lastReview = null;
    state.lastTrade = null;
    state.lastImport = null;
    resetForm();
    return putDoc(local).then(afterDocChange);
  }

  // ---------------- ลบบันทึก (tombstone · สเปก §5.1) ----------------
  // ลบ = ประทับ deletedAt บนสำเนา (เหลือเฉพาะคีย์ที่ merge ต้องใช้) แล้วส่งแบบเดียวกับการบันทึก
  // ไม้จริงที่ผูกไว้ไม่ถูกลบ (เป็นข้อเท็จจริงของพอร์ต ลบเองได้ในส่วนไม้จริง)
  function deleteEntry(id) {
    var D = E();
    state.confirmDelId = null;
    state.logMsg = null;
    var found = null;
    if (state.doc) each(userEntries(state.doc), function (e) { if (!found && e.id === id) found = e; });
    if (!found) {
      state.logMsg = "ไม่พบบันทึกนี้ (อาจถูกลบไปแล้ว) — ไม่ได้ส่งอะไร";
      safeRender("ลบไม่สำเร็จ");
      return Promise.resolve(false);
    }
    var stamp = nowIso();
    var tomb = D.tombstone(JSON.parse(JSON.stringify(found)), stamp);
    var problems = tomb ? D.itemProblems(tomb) : ["not-object"];
    if (problems.length) {
      var th = [];
      each(problems, function (code) { th.push(PROBLEM_TH[code] || code); });
      state.logMsg = "ลบไม่ได้ — ข้อมูลรายการนี้ไม่ครบตามที่เซิร์ฟเวอร์รับ (" + th.join(" · ") + ") ยังไม่ได้ส่ง";
      safeRender("ลบไม่สำเร็จ");
      return Promise.resolve(false);
    }
    var local = mergeKeep(state.doc, { v: D.VERSION, updatedAt: stamp, entries: [tomb], trades: [] });
    state.doc = local;
    state.lastReview = null;
    state.lastTrade = null;
    state.lastImport = null;
    delete state.outcomesById[id];
    delete state.reviewDraft[id];
    delete state.openEntries[id];
    try { state.symbols = buildSymbols(); } catch (e) { /* รายการสัญลักษณ์เก่ายังใช้ได้ */ }
    return putDoc(local);
  }

  // ---------------- ตัวกรองไทม์ไลน์ ----------------
  function setFilter(key, value) {
    if (LOG_FILTER_KEYS.indexOf(key) < 0) return;
    var v = value == null ? "" : String(value);
    if (v === "") delete state.filters[key];
    else state.filters[key] = v;
    render();
  }

  // ---------------- ทบทวน (สเปก §7 ข้อ 2) ----------------
  // คิว = บันทึกที่ reviewDue(entry, outcome) ของเอนจินบอกว่าถึงกำหนด (ช่วงของตัวเองไม่ pending แล้ว และยังไม่ทบทวน)
  //   หน้าไม่ตัดสินเวลาเอง · ไม่มีผลจริง (ยังดึงราคาไม่ได้) = ยังไม่ขึ้นคิว แต่คิวบอกว่าดึงราคาสัญลักษณ์ไหนไม่สำเร็จ
  // บันทึกการทบทวนแก้ได้เฉพาะ review (สเปก §5.1) — ช่องที่แช่แข็งไว้ตอนบันทึกไม่ถูกแตะ
  var REVIEW_VERDICTS = ["right", "wrong", "mixed"];
  function lessonId(id) { return "djLesson-" + id; }
  function reviewDraftOf(id) {
    if (!state.reviewDraft[id]) state.reviewDraft[id] = { selfVerdict: null, lesson: "" };
    return state.reviewDraft[id];
  }
  // เก็บบทเรียนที่พิมพ์ค้างไว้ก่อนวาดใหม่ (ไม่งั้นกดเลือกถูก/ผิดแล้วข้อความหาย)
  function readReviewInputs() {
    each(renderedReviewIds, function (id) {
      var el = field(lessonId(id));
      if (el && el.value != null) reviewDraftOf(id).lesson = String(el.value);
    });
  }
  // [{ e, o }] ที่ถึงกำหนด — ครบกำหนดก่อนขึ้นก่อน (ค้างนานสุดอยู่บนสุด)
  function dueList() {
    var D = E(), out = [];
    if (!state.doc) return out;
    each(userEntries(state.doc), function (e) {
      if (typeof e.id !== "string") return;
      var o = state.outcomesById[e.id];
      if (o && typeof o === "object" && D.reviewDue(e, o)) out.push({ e: e, o: o });
    });
    out.sort(function (a, b) {
      var ad = String(a.o.dueDate || ""), bd = String(b.o.dueDate || "");
      if (ad !== bd) return ad < bd ? -1 : 1;
      return -entryCmp(a.e, b.e);
    });
    return out;
  }

  function setReviewVerdict(id, verdict) {
    if (REVIEW_VERDICTS.indexOf(verdict) < 0) return;
    reviewDraftOf(id).selfVerdict = verdict;     // บทเรียนที่พิมพ์ค้าง render() อ่านเก็บก่อนวาดใหม่
    if (state.reviewMsg && state.reviewMsg.id === id) state.reviewMsg = null;
    render();
  }

  function saveReview(id, input) {
    var D = E();
    var inp = obj(input);
    var verdict = inp.selfVerdict;
    var lesson = typeof inp.lesson === "string" ? trimStr(inp.lesson) : "";
    state.reviewMsg = null;
    function no(text) {
      state.reviewMsg = { id: id, text: text };
      safeRender("ทบทวนไม่สำเร็จ");
      return Promise.resolve(false);
    }
    if (state.saving) return no("กำลังบันทึกรายการก่อนหน้าอยู่ — รอสักครู่แล้วกดอีกครั้ง");
    var found = null;
    if (state.doc) each(userEntries(state.doc), function (e) { if (!found && e.id === id) found = e; });
    if (!found) return no("ไม่พบบันทึกนี้ (อาจถูกลบไปแล้ว) — ไม่ได้ส่งอะไร");
    if (!D.reviewDue(found, state.outcomesById[id])) return no("บันทึกนี้ยังไม่ถึงกำหนดทบทวน หรือทบทวนไปแล้ว — ไม่ได้ส่งอะไร");
    if (REVIEW_VERDICTS.indexOf(verdict) < 0) return no("เลือกก่อนว่ามองย้อนกลับไปแล้ว ตัดสินใจครั้งนี้ถูก ผิด หรือก้ำกึ่ง");
    var stamp = nowIso();
    var copy = JSON.parse(JSON.stringify(found));
    copy.review = { reviewedAt: stamp, selfVerdict: verdict, lesson: lesson };
    D.touch(copy, stamp);
    var problems = D.itemProblems(copy);
    if (problems.length) {
      var th = [];
      each(problems, function (code) { th.push(PROBLEM_TH[code] || code); });
      return no("บันทึกไม่ได้ — ข้อมูลรายการนี้ไม่ครบตามที่เซิร์ฟเวอร์รับ (" + th.join(" · ") + ") ยังไม่ได้ส่ง");
    }
    var local = mergeKeep(state.doc, { v: D.VERSION, updatedAt: stamp, entries: [copy], trades: [] });
    var bytes = D.docBytes(local);
    if (bytes > D.MAX_DOC_BYTES) {
      return no("พื้นที่บันทึกเต็ม (" + fmtNum(bytes / D.MAX_DOC_BYTES * 100, 0) + "% ของที่เซิร์ฟเวอร์รับ) — ยังไม่ได้ส่ง");
    }
    state.doc = local;
    delete state.reviewDraft[id];
    var box = field(lessonId(id));
    if (box) box.value = "";
    state.lastReview = { id: id, symbol: D.canonicalSymbol(found.symbol) || String(found.symbol || ""), date: String(found.date || "") };
    state.lastSave = null;
    state.lastTrade = null;
    state.lastImport = null;
    return putDoc(local);
  }

  // ---------------- render ----------------
  // ไอคอน: SVG วาดเอง เส้นหนาเท่ากันทั้งหน้า สีตาม currentColor (CSS .dj-svg ตั้ง stroke) — ไม่ใช้อีโมจิแทนไอคอน
  // ทุกไอคอนเป็นของประกอบ (aria-hidden) ความหมายอยู่ในข้อความข้าง ๆ เสมอ
  var ICON = {
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="M10 2v8l3-3 3 3V2"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    fileText: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8M16 17H8M10 9H8"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    hourglass: '<path d="M5 22h14M5 2h14"/><path d="M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22"/><path d="M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2"/>',
    barChart: '<path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    arrows: '<path d="m8 3-4 4 4 4M4 7h16M16 21l4-4-4-4M20 17H4"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    pie: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10Z"/>',
    scale: '<path d="M12 3v18M7 21h10M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1ZM2 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/>',
    smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
    // อารมณ์ 8 แบบ (ตาม FEELINGS ของเอนจิน)
    frown: '<circle cx="12" cy="12" r="10"/><path d="M16 16s-1.5-2-4-2-4 2-4 2M9 9h.01M15 9h.01"/>',
    trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0Z"/><path d="M17 6h2a2 2 0 0 1 0 4h-2M7 6H5a2 2 0 0 0 0 4h2M12 14v7M8 21h8"/>',
    rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    thumbsUp: '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
    zzz: '<path d="M2 13h6l-6 8h6M10 7h5l-5 6h5M17 2h4l-4 5h4"/>',
    heartCrack: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="m12 13-1-1 2-2-3-3 2-2"/>',
    waves: '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>'
  };
  function icon(name) {
    return '<svg class="dj-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (ICON[name] || "") + "</svg>";
  }
  // สีประจำหมวด (data-hue → ตัวแปรสีใน CSS) เป็นป้ายจำเท่านั้น
  // ความหมายดี/ไม่ดียังเป็นเขียว/แดงที่ตัวเลขและป้ายตัดสิน — การกระทำจึงไม่ใช้เขียว/แดง
  var FEEL_LOOK = {
    fear: { hue: "rose", ico: "frown" }, greed: { hue: "amber", ico: "trophy" }, fomo: { hue: "blue", ico: "rocket" },
    confident: { hue: "green", ico: "thumbsUp" }, unsure: { hue: "indigo", ico: "help" }, bored: { hue: "slate", ico: "zzz" },
    regret: { hue: "violet", ico: "heartCrack" }, calm: { hue: "teal", ico: "waves" }
  };
  function feelLook(key) { return FEEL_LOOK[key] || { hue: "slate", ico: "smile" }; }
  var ACT_HUE = { buy: "blue", sell: "violet", hold: "slate", none: "amber" };

  // dj-8 (2026-11-22 · การ์ดแก้วทั้งเว็บ glass-cards.css): ทุกส่วนยกเว้นภาพรวม = การ์ดแก้วใบเดียว
  //   ทั้งส่วนไม่มีสถานะเดียว (มีหลายสถานะปนกัน) → gc-neutral · สถานะอยู่ที่ชิป/ตัวเลขข้างใน (ตามกฎ/แหกกฎ · กำไร/ขาดทุน · ได้/พลาด)
  //   การ์ดย่อยข้างใน (การ์ดทบทวน · กลุ่มสถิติ · ฟอร์มไม้ · ยอดรวม) เป็นหลุมบนแก้ว — ไม่มีแก้วซ้อนแก้ว
  var GLASS_SECTION = "is-card gc-card gc-neutral";
  // แถบเตือนบนภาพรวม: สถานะเดิมของหน้า is-bad → gc-danger · is-warn → gc-warning
  function alertCls(kind) { return "dj-alert " + kind + " gc-card gc-strip " + (kind === "is-bad" ? "gc-danger" : "gc-warning"); }

  // opts = { cls, ico, hue, hideTitle, aside }
  //   ico/hue = ไอคอนสีหน้าหัวข้อ · hideTitle = หัวข้อมีไว้ให้โปรแกรมอ่านจอ (ภาพรวมไม่มีหัวข้อบนจอ)
  //   aside = HTML ชิดขวาของแถวหัวข้อ (ตัวกรองของบันทึกทั้งหมด) · cls "is-card" = ทั้งส่วนเป็นการ์ดเดียว (GLASS_SECTION)
  function block(id, title, sub, body, opts) {
    var o = opts || {};
    var h2 = '<h2 id="' + id + 'H"' + (o.hideTitle ? ' class="dj-sr"' : "") + ">" + esc(title) + "</h2>";
    var subHtml = sub ? '<span class="dj-block-sub">' + sub + "</span>" : "";
    var head = o.hideTitle
      ? '<div class="dj-block-head is-bare">' + h2 + subHtml + "</div>"
      : '<div class="dj-block-head">' + (o.ico ? '<span class="dj-ico" data-hue="' + (o.hue || "slate") + '">' + icon(o.ico) + "</span>" : "") +
        '<div class="dj-block-title">' + h2 + subHtml + "</div>" +
        (o.aside ? '<div class="dj-block-aside">' + o.aside + "</div>" : "") + "</div>";
    return '<section id="' + id + '" class="dj-block' + (o.cls ? " " + o.cls : "") + '" aria-labelledby="' + id + 'H">' + head + body + "</section>";
  }
  // กล่องตัวเลขสรุป: ไอคอนสี → ตัวเลข → ป้าย → บรรทัดเล็ก (n → l → s ติดกันเสมอ)
  // o = { n, label, sub, hue, ico, nCls, href, tone } · nCls = คลาสสีของตัวเลข (" dj-up") · href = ทั้งกล่องเป็นลิงก์
  //   dj-8: กล่อง = การ์ดแก้ว gc-tile · tone = สถานะที่หน้าคิดอยู่แล้ว (มีแค่กล่องกำไร/ขาดทุน — ดู pnlTone) · ไม่มีสถานะ = neutral
  //   ตัวเลข = gc-num (Inter 700 tabular) ต่อท้ายคลาสเดิม
  function tileHtml(o) {
    var tag = o.href ? "a" : "div";
    return "<" + tag + ' class="dj-tile' + (o.href ? " is-link" : "") + " gc-card gc-tile gc-" + (o.tone || "neutral") + '" data-hue="' + o.hue + '"' +
      (o.href ? ' href="' + o.href + '"' : "") + ">" +
      '<span class="dj-ico">' + icon(o.ico) + "</span>" +
      '<div class="dj-tile-n' + (o.nCls || "") + ' gc-num">' + esc(o.n) + '</div><div class="dj-tile-l">' + esc(o.label) + "</div>" +
      (o.sub ? '<div class="dj-tile-s">' + esc(o.sub) + "</div>" : "") +
      (o.href ? '<span class="dj-tile-go">' + icon("chevron") + "</span>" : "") +
      "</" + tag + ">";
  }
  function pill(cls, text) { return '<span class="dj-pill ' + cls + '">' + esc(text) + "</span>"; }

  // ---------------- หัวหน้า: ชื่อ · ค้นหาบันทึก · ธีม · ไปที่ฟอร์ม ----------------
  // วาดใหม่เฉพาะตอนวาดทั้งหน้า — ระหว่างพิมพ์ค้นหา หน้าวาดเฉพาะส่วนอื่น (ช่องค้นหาไม่ถูกแตะ)
  var HEAD_SUB = "บันทึกสิ่งที่คิดตอนตัดสินใจ — กฎบอกว่าอะไร · ทำจริงอะไร · ผ่านไปแล้วถูกหรือผิด · ไม้จริงกำไรหรือขาดทุน";
  function themeApi() {
    var T = window.AppTheme;
    return T && typeof T.set === "function" && typeof T.get === "function" ? T : null;
  }
  function themeNow() {
    var T = themeApi();
    try { return T ? String(T.get()) : ""; } catch (e) { return ""; }
  }
  function themeBtn(t, label, ico) {
    return '<button type="button" id="djTheme_' + t + '" class="dj-theme-b" data-dj-theme="' + t + '" aria-pressed="' +
      (themeNow() === t ? "true" : "false") + '" aria-label="' + label + '">' + icon(ico) + "</button>";
  }
  function renderHeader() {
    var q = state.filters.q || "";
    // ปุ่มธีมใช้ตัวคุมธีมของทั้งเว็บ (theme.js) — ไม่มีตัวคุมก็ไม่แสดงปุ่มที่กดแล้วไม่เกิดอะไร
    var theme = themeApi()
      ? '<div class="dj-theme" role="group" aria-label="ธีมของหน้า">' + themeBtn("light", "ธีมสว่าง", "sun") + themeBtn("dark", "ธีมมืด", "moon") + "</div>"
      : "";
    return '<header class="dj-head">' +
      '<div class="dj-head-id"><span class="dj-head-mark">' + icon("book") + "</span>" +
      '<div class="dj-head-text"><h1 class="dj-head-t">Decision Journal</h1><p class="dj-head-sub">' + esc(HEAD_SUB) + "</p></div></div>" +
      '<div class="dj-head-tools">' +
      '<label class="dj-search">' + icon("search") + '<span class="dj-sr">ค้นหาบันทึก</span>' +
      '<input id="djSearch" class="dj-search-input" type="search" data-dj-search="1" autocomplete="off" spellcheck="false" enterkeyhint="search"' +
      ' placeholder="ค้นหาบันทึก… เช่น NVDA, SMA200" value="' + esc(q) + '"></label>' +
      theme +
      '<button type="button" class="dj-btn dj-btn-primary dj-new-btn" data-dj-jump="new">' + icon("plus") + "<span>บันทึกใหม่</span></button>" +
      "</div></header>";
  }
  function syncThemeButtons() {
    var cur = themeNow();
    each(["light", "dark"], function (t) {
      var b = field("djTheme_" + t);
      if (b && b.setAttribute) b.setAttribute("aria-pressed", cur === t ? "true" : "false");
    });
  }
  function setTheme(t) {
    var T = themeApi();
    if (!T || (t !== "light" && t !== "dark")) return;
    try { T.set(t); } catch (e) { logError("เปลี่ยนธีม", e); }
    syncThemeButtons();
  }
  function reducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; }
  }
  // เลื่อนไปที่ส่วน (new = ฟอร์มบันทึกใหม่ แล้วโฟกัสช่องสัญลักษณ์ · log = บันทึกทั้งหมด)
  function jumpTo(which) {
    var target = field(which === "log" ? "djLog" : "djNew");
    if (target && typeof target.scrollIntoView === "function") {
      try { target.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }); }
      catch (e) { try { target.scrollIntoView(); } catch (e2) { /* เลื่อนไม่ได้ก็ไม่เป็นไร */ } }
    }
    if (which !== "new") return;
    var s = field("djSymbol");
    if (s && typeof s.focus === "function") {
      try { s.focus({ preventScroll: true }); } catch (e) { try { s.focus(); } catch (e2) { /* ไม่เป็นไร */ } }
    }
  }
  // ค้นหา: เก็บสิ่งที่พิมพ์ตามจริง ตอนเทียบค่อยตัดช่องว่าง · ระหว่างพิมพ์วาดใหม่เฉพาะ "บันทึกทั้งหมด"
  function setSearch(v) {
    var raw = v == null ? "" : String(v);
    if (trimStr(raw)) state.filters.q = raw;
    else delete state.filters.q;
    if (focusedSearch()) {
      var el = setSection("djLog", renderLog());
      if (el) wire(el);
      return;
    }
    render();
  }
  function syncPill() {
    var sync = SYNC_LABEL[state.syncState] || SYNC_LABEL.idle;
    return '<span class="dj-sync ' + sync.cls + '" role="status" aria-live="polite">' + esc(sync.text) + "</span>";
  }

  function renderSummary() {
    var D = E();
    var sync = SYNC_LABEL[state.syncState] || SYNC_LABEL.idle;
    var note = state.syncNote && state.syncNote !== sync.text ? state.syncNote : "";
    if (state.syncState === "saved" && state.syncAt) note = "เมื่อ " + state.syncAt + " น.";
    var head = syncPill() + (note ? '<span class="dj-sync-note">' + esc(note) + "</span>" : "");
    var alert = "";
    if (state.loadError) {
      alert = '<div class="' + alertCls("is-bad") + '" role="alert"><div class="dj-alert-text"><strong>โหลดบันทึกจากเซิร์ฟเวอร์ไม่สำเร็จ</strong>' +
        "<span>" + esc(state.loadError) + "</span>" +
        "<span>" + (state.serverLoaded && state.doc ? "ตัวเลขด้านล่างเป็นข้อมูลที่โหลดได้ครั้งก่อน" : "ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีบันทึกอะไรบ้าง") + "</span></div>" +
        '<button type="button" class="dj-btn gc-btn" data-dj-reload="1">ลองโหลดอีกครั้ง</button></div>';
    }
    var pendingAlert = "";
    if ((state.draft || state.pendingDoc) && state.syncState !== "saving") {
      var isDraft = !!state.draft;
      pendingAlert = '<div class="' + alertCls(isDraft ? "is-warn" : "is-bad") + '" role="alert"><div class="dj-alert-text">' +
        "<strong>" + (isDraft ? "มีบันทึกที่ยังไม่ถึงเซิร์ฟเวอร์ (เก็บร่างไว้ในเครื่องนี้)" : "มีบันทึกที่ยังไม่ถึงเซิร์ฟเวอร์ และเก็บร่างในเครื่องนี้ไม่ได้") + "</strong>" +
        (state.syncReason ? "<span>สาเหตุ: " + esc(state.syncReason) + "</span>" : "") +
        "<span>" + (isDraft ? "ระบบจะลองส่งใหม่เมื่อเปิดหน้านี้ หรือกดลองส่งตอนนี้" : "อย่าเพิ่งปิดหน้านี้ กดลองส่งอีกครั้ง") + "</span></div>" +
        '<button type="button" class="dj-btn gc-btn" data-dj-retry="1">ลองส่งอีกครั้ง</button></div>';
    }
    // ยังไม่เคยได้สำเนาจากเซิร์ฟเวอร์ → state.doc (ถ้ามี) คือร่างในเครื่องล้วน ๆ ห้ามแสดงเป็นยอดรวม
    var known = state.serverLoaded && !!state.doc;
    // รอทบทวน = คิวเดียวกับส่วน "ถึงกำหนดทบทวน" (dueList) · ระหว่างดึงราคาบอกว่ากำลังดึง (ตัวเลขอาจยังไม่ครบ)
    var dueN = known ? dueList().length : null;
    var dueLink = dueN
      // แถบนี้ขึ้นเมื่อมีเรื่องรอทำ (สีเหลืองเดิมของหน้า) → gc-warning
      ? '<a class="dj-due gc-card gc-strip gc-warning" href="#djReview">' + icon("clock") + "<strong>รอทบทวน " + dueN + " รายการ</strong>" +
        "<span>ผลจริงมาถึงแล้ว — ดูว่าคาดถูกไหม แล้วจดบทเรียนสั้น ๆ</span></a>"
      : "";
    // กล่องแรก "บันทึกทั้งหมด" เป็นลิงก์ไปไทม์ไลน์ · บรรทัดเล็กบอกจำนวนไม้จริงและคิวทบทวน
    var entriesSub;
    if (!known) entriesSub = state.loading ? "กำลังโหลด…" : "ยังโหลดจากเซิร์ฟเวอร์ไม่ได้";
    else {
      entriesSub = "ไม้จริง " + D.liveTrades(state.doc).length + " · รอทบทวน " + dueN +
        (state.outcomesLoading ? " · กำลังดึงราคา…" : "");
    }
    var entriesTile = tileHtml({ n: known ? String(userEntries(state.doc).length) : "—", label: "บันทึกทั้งหมด", sub: entriesSub,
      hue: "indigo", ico: "fileText", href: "#djLog" });
    var tiles = dueLink + '<div class="dj-tiles">' + entriesTile + factTiles(known) + "</div>";
    if (!known && state.doc) {
      tiles += '<p class="dj-note">เฉพาะร่างในเครื่องนี้: บันทึก ' + userEntries(state.doc).length + " · ไม้จริง " +
        D.liveTrades(state.doc).length + " — ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีอะไร</p>";
    }
    var hnote = state.holdingsError
      ? '<p class="dj-note">รายการหุ้นในพอร์ตโหลดไม่สำเร็จ (' + esc(state.holdingsError) + ") — พิมพ์สัญลักษณ์เองได้ตามปกติ</p>"
      : "";
    return block("djSummary", "ภาพรวม", head, alert + pendingAlert + sizeAlert() + tiles + hnote, { hideTitle: true, cls: "dj-summary" });
  }

  // ---- ภาพรวม: ตัวเลขที่ตอบว่า "ทำตามกฎไหม · คาดถูกไหม · ถืออะไรอยู่ · ได้/เสียเท่าไร" ----
  // ตามกฎ x / y  = per-rule / (per-rule + against) ของบันทึกที่ยังอยู่ (คำตัดสินแช่แข็งตอนบันทึก)
  // คาดถูก a / b = byPrediction.right / byPrediction.judged ของ stats() (ทรงตัวอยู่ในตัวหาร · คาดว่าไม่แน่ใจไม่นับ)
  // ไม้เปิดอยู่ / รับรู้ = fifo() ชุดเดียวกับส่วนไม้จริง · เงินรับรู้แยกสกุล ล็อกอยู่ = XXX ไม่ลงสี
  function fifoNow() {
    var D = E();
    if (!state.doc) return null;
    try { return D.fifo(D.liveTrades(state.doc), lastCloses()); } catch (e) { logError("คิดไม้จริง", e); return null; }
  }
  // สถิติ (ตามกฎ · คาดถูก · ตารางสถิติ) นับบันทึกของผู้ใช้ (userEntries) — เดิมกันรายการของกล่อง Action ออกตรงนี้บนหน้านี้ — entry จากกล่อง Action (source "home-action")
  //   ไม่มี view/verdict ไม่ใช่คำทำนายของผู้ใช้ จึงไม่เข้าสถิติ · แต่ยังขึ้นในบันทึกทั้งหมดและนับในกล่อง "บันทึกทั้งหมด"
  //   2026-12-18: นับเฉพาะคำตัดสินของ Model 7C — บันทึกที่ยังรอตัดสินใหม่ (กฎชุดเดิม (dj-rules-1)) ไม่เข้ากล่อง/สถิติ/ตัวกรอง
  //   2026-12-29: Model 7C (บันทึกเก่า) และ Model 8 (บันทึกใหม่) นับรวมกัน
  function statEntries() {
    var out = [];
    each(userEntries(state.doc), function (e) { if (isJudged(e.verdict)) out.push(e); });
    return out;
  }
  function statsNow() {
    var D = E();
    if (!state.doc) return null;
    try { return D.stats(statEntries(), state.outcomesById); } catch (e) { logError("คิดสถิติ", e); return null; }
  }
  // สีไอคอนของกล่อง = ป้ายจำหมวด · สถานะกำไร/ขาดทุน = pnlCls ตัวเดียวกับตัวเลข (ล็อกอยู่ = XXX ไม่ลงสี)
  //   dj-8: สถานะนั้นเป็นโทนของการ์ดแก้วด้วย กำไร → gc-calm · ขาดทุน → gc-danger · ศูนย์/ล็อกอยู่ → gc-neutral (สีบอกได้ว่ากำไรหรือขาดทุน)
  var PNL_TONE = { " dj-up": "calm", " dj-down": "danger" };
  function pnlTone(n) { return PNL_TONE[pnlCls(n)] || "neutral"; }
  function moneyTile(amount, currency, label, sub) {
    return tileHtml({ n: moneySigned(amount, currency, true), nCls: pnlCls(amount), tone: pnlTone(amount), label: label, sub: sub, hue: "sky", ico: "barChart" });
  }
  // บรรทัดใต้ "ไม้เปิดอยู่": ชื่อสัญลักษณ์ (ไม่ใช่เงิน ล็อกอยู่ก็แสดงได้) — เดิมเขียนแค่ "สัญลักษณ์" อ่านแล้วไม่รู้ว่าหมายถึงอะไร
  function openSub(res) {
    if (!res) return "คิดไม้จริงไม่สำเร็จ";
    if (!res.open.length) return "ไม่มีไม้ค้าง";
    var names = [];
    for (var i = 0; i < res.open.length && i < 3; i++) names.push(res.open[i].symbol);
    return names.join(" · ") + (res.open.length > 3 ? " และอีก " + (res.open.length - 3) : "");
  }
  function factTiles(known) {
    var D = E();
    var realizedLabel = "กำไร/ขาดทุนที่รับรู้";
    // สี/ไอคอนประจำกล่อง: ตามกฎ เขียว · คาดถูก ชมพู · ไม้เปิดอยู่ เหลือง · กำไร/ขาดทุน ฟ้า
    function rule(n, sub) { return tileHtml({ n: n, label: "ตามกฎ", sub: sub, hue: "green", ico: "checkCircle" }); }
    function pred(n, sub) { return tileHtml({ n: n, label: "คาดถูก", sub: sub, hue: "pink", ico: "target" }); }
    function opened(n, sub) { return tileHtml({ n: n, label: "ไม้เปิดอยู่", sub: sub, hue: "amber", ico: "hourglass" }); }
    function realized(label, sub) { return tileHtml({ n: "—", label: label, sub: sub, hue: "sky", ico: "barChart" }); }
    if (!known) return rule("—") + pred("—") + opened("—") + realized(realizedLabel);
    var per = 0, judgedC = 0;
    each(statEntries(), function (e) {
      var c = obj(e.verdict).compliance;
      if (c === "per-rule") { per++; judgedC++; } else if (c === "against") judgedC++;
    });
    var out = rule(judgedC ? per + " / " + judgedC : "—",
      judgedC ? "จากการซื้อ/ขายที่ระบบตัดสินได้ (Model 8 · บันทึกเก่า Model 7C)" : "ยังไม่มีการซื้อ/ขายที่ระบบตัดสินได้");
    var st = statsNow();
    var bp = st ? st.byPrediction : null;
    var predSub = state.outcomesLoading ? "กำลังดึงราคา… ตัวเลขอาจยังไม่ครบ"
      : (bp && bp.judged ? "จากที่ครบกำหนด · ทรงตัว (" + flatNote() + ") นับในตัวหาร" : "ยังไม่มีบันทึกที่ครบกำหนด");
    out += pred(bp && bp.judged ? bp.right + " / " + bp.judged : "—", predSub);
    var res = fifoNow();
    out += opened(res ? String(res.open.length) : "—", openSub(res));
    if (!res) return out + realized(realizedLabel);
    var ccys = [], k, sold = {};
    for (k in res.totals) if (Object.prototype.hasOwnProperty.call(res.totals, k)) ccys.push(k);
    ccys.sort();
    each(res.realized, function (r) { if (r && r.currency) sold[r.currency] = 1; });
    if (!ccys.length) return out + realized(realizedLabel, "ยังไม่มีไม้จริง");
    each(ccys, function (c) {
      out += sold[c]
        ? moneyTile(res.totals[c].realized, c, realizedLabel + " · " + c, "ไม่แปลงสกุล")
        : realized(realizedLabel + " · " + c, "ยังไม่มีไม้ขาย");
    });
    return out;
  }

  // ขนาดเอกสาร (ไบต์ UTF-8 แบบเดียวกับเซิร์ฟเวอร์) — คิดใหม่เมื่อ doc เปลี่ยนตัวเท่านั้น (doc ใหญ่ได้ถึงเกือบ 1 MB)
  var bytesMemo = { doc: null, n: 0 };
  function docUsage() {
    var D = E();
    if (!state.doc) return null;
    if (bytesMemo.doc !== state.doc) { bytesMemo.doc = state.doc; bytesMemo.n = D.docBytes(state.doc); }
    var max = D.MAX_DOC_BYTES;
    if (!(max > 0)) return null;
    return { bytes: bytesMemo.n, max: max, pct: Math.floor(bytesMemo.n * 100 / max), warn: bytesMemo.n >= DOC_WARN_RATIO * max };
  }
  function sizeAlert() {
    var u = docUsage();
    if (!u || !u.warn) return "";
    var full = u.bytes > u.max;
    return '<div class="' + alertCls(full ? "is-bad" : "is-warn") + '" role="status"><div class="dj-alert-text">' +
      "<strong>พื้นที่บันทึกใช้ไปแล้ว " + esc(u.pct) + "%</strong>" +
      "<span>" + (full
        ? "เกินที่เซิร์ฟเวอร์รับแล้ว — บันทึกใหม่จะส่งไม่ได้ ส่งออกไฟล์สำรองไว้ก่อน (ส่วน “วิธีคิด” ด้านล่าง)"
        : "เซิร์ฟเวอร์รับได้ไม่เกิน " + esc(fmtNum(u.max / 1000, 0)) + " KB — ส่งออกไฟล์สำรองไว้ก่อน (ส่วน “วิธีคิด” ด้านล่าง)") +
      "</span></div></div>";
  }

  // ---------------- บันทึกทั้งหมด: ไทม์ไลน์ ใหม่ → เก่า (สเปก §7 ข้อ 4) ----------------
  // ทุกอย่างบนการ์ดมาจากสิ่งที่แช่แข็งไว้ตอนบันทึก + outcomes() ของเอนจิน — หน้าไม่ตัดสินเอง
  // ช่องผลจริงอ่านจาก H.status / H.pct เท่านั้น: pending = รอ · no-data = — · scored = pct
  var SELF_VERDICT_VIEW = {
    right: { cls: "is-good", text: "ตัดสินใจถูก" },
    wrong: { cls: "is-bad", text: "ตัดสินใจผิด" },
    mixed: { cls: "is-muted", text: "ก้ำกึ่ง" }
  };
  var PRED_VIEW = {
    right: { cls: "is-good", text: "คาดถูก" },
    wrong: { cls: "is-bad", text: "คาดผิด" },
    flat: { cls: "is-muted", text: "ทรงตัว" }
  };
  var COMPLIANCE_KEYS = ["per-rule", "against", "unknown", "outside", "n/a"];

  function obj(x) { return x && typeof x === "object" && !Array.isArray(x) ? x : {}; }
  function arr(x) { return Array.isArray(x) ? x : []; }
  function thaiOf(list, key) { var f = findKey(list, key); return f ? f.thai : ""; }
  function isNum(n) { return typeof n === "number" && isFinite(n); }
  // "ขยับไม่เกิน ±x%" — x อ่านจาก FLAT_BAND_PCT ของเอนจิน
  function flatNote() { return "ขยับไม่เกิน ±" + pctText(E().FLAT_BAND_PCT); }
  function signedMoney(n, currency) {
    var sign = n > 0 ? "+" : (n < 0 ? "−" : "");
    return sign + (currency === "THB" ? "฿" : "$") + fmtNum(Math.abs(n), 2);
  }

  // เรียงแบบเดียวกับเอนจิน: วันที่ใหม่ก่อน → createdAt ใหม่ก่อน → id (ลำดับนิ่งทุกเครื่อง)
  function entryCmp(a, b) {
    var ad = String(a.date || ""), bd = String(b.date || "");
    if (ad !== bd) return ad < bd ? 1 : -1;
    var ac = String(a.createdAt || ""), bc = String(b.createdAt || "");
    if (ac !== bc) return ac < bc ? 1 : -1;
    var ai = String(a.id), bi = String(b.id);
    return ai < bi ? -1 : (ai > bi ? 1 : 0);
  }
  // ข้อความที่ค้นได้ของบันทึกหนึ่ง: สัญลักษณ์ · วันที่ · ข่าว · แผน · บทเรียน · เหตุผลของกฎ (มี EMA/SMA200) · ทำอะไร · ผลตัดสิน · คาดว่า · อารมณ์
  //   entry จากกล่อง Action: + คำตอบบนชิป (ทำแล้ว · ไม่ทำ · ไม่ได้ตอบ) — ค้น "ไม่ทำ" ต้องเจอทั้งฝั่งซื้อ (ไม่ทำอะไร) และฝั่งขาย (ถือต่อ)
  function searchText(e) {
    var D = E(), ctx = obj(e.context), act = obj(e.action), v = obj(e.verdict), vw = obj(e.view);
    var bits = [D.canonicalSymbol(e.symbol) || String(e.symbol || ""), String(e.date || ""), ctx.event, act.plan, obj(e.review).lesson, v.why,
      thaiOf(D.ACTIONS, obj(e.action).kind), (VERDICT_VIEW[v.compliance] || {}).text, thaiOf(D.DIRECTIONS, vw.direction)];
    each(arr(ctx.feelings), function (k) { bits.push(thaiOf(D.FEELINGS, k)); });
    var out = [];
    each(bits, function (b) { if (typeof b === "string" && b) out.push(b); });
    return out.join("\n").toLowerCase();
  }
  // คำค้นหลายคำ (เว้นวรรค) ต้องเจอครบทุกคำ · ไม่สนตัวพิมพ์เล็ก/ใหญ่
  function matchesSearch(e, q) {
    var terms = trimStr(q).toLowerCase().split(/\s+/);
    var hay = searchText(e);
    for (var i = 0; i < terms.length; i++) if (terms[i] && hay.indexOf(terms[i]) < 0) return false;
    return true;
  }
  function matchesFilters(e) {
    var D = E(), f = state.filters;
    if (f.symbol && D.canonicalSymbol(e.symbol) !== f.symbol) return false;
    if (f.feeling && arr(obj(e.context).feelings).indexOf(f.feeling) < 0) return false;
    if (f.compliance && (!isJudged(e.verdict) || obj(e.verdict).compliance !== f.compliance)) return false;
    if (f.action && obj(e.action).kind !== f.action) return false;
    if (f.q && trimStr(f.q) && !matchesSearch(e, f.q)) return false;
    return true;
  }
  function anyFilter() {
    for (var i = 0; i < LOG_FILTER_KEYS.length; i++) if (state.filters[LOG_FILTER_KEYS[i]]) return true;
    return !!(state.filters.q && trimStr(state.filters.q));
  }

  function filterSelect(key, label, options) {
    var cur = state.filters[key] || "";
    var known = false;
    each(options, function (o) { if (o.value === cur) known = true; });
    if (cur && !known) options = options.concat([{ value: cur, label: cur }]);   // ค่าที่เลือกค้างไว้ต้องยังเห็น
    var h = '<div class="dj-field"><label class="dj-field-l" for="djFilter_' + key + '">' + esc(label) + "</label>" +
      '<select id="djFilter_' + key + '" class="dj-select gc-field" data-dj-filter="' + key + '">' +
      '<option value=""' + (cur === "" ? " selected" : "") + ">ทั้งหมด</option>";
    each(options, function (o) {
      h += '<option value="' + esc(o.value) + '"' + (o.value === cur ? " selected" : "") + ">" + esc(o.label) + "</option>";
    });
    return h + "</select></div>";
  }
  function renderFilters(all) {
    var D = E();
    var seen = {}, symOpts = [], syms = [];
    each(all, function (e) {
      var s = D.canonicalSymbol(e.symbol);
      if (s && !seen[s]) { seen[s] = 1; syms.push(s); }
    });
    syms.sort();
    each(syms, function (s) { symOpts.push({ value: s, label: s }); });
    var feelOpts = [], actOpts = [], compOpts = [];
    each(D.FEELINGS, function (x) { feelOpts.push({ value: x.key, label: x.thai }); });
    each(D.ACTIONS, function (x) { actOpts.push({ value: x.key, label: x.thai }); });
    each(COMPLIANCE_KEYS, function (k) { compOpts.push({ value: k, label: VERDICT_VIEW[k].text }); });
    return '<div class="dj-filters">' +
      filterSelect("symbol", "สัญลักษณ์", symOpts) +
      filterSelect("feeling", "อารมณ์", feelOpts) +
      filterSelect("compliance", "ตามกฎ / แหกกฎ", compOpts) +
      filterSelect("action", "ทำอะไร", actOpts) +
      (anyFilter() ? '<button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-filter-clear="1">ล้างตัวกรอง</button>' : "") +
      "</div>";
  }

  // ชิป "Model 7C บอกว่า" จาก rules ที่แช่แข็ง (2026-12-18) · สีตามคำตัดสินที่แช่แข็ง (condCls): สนับสนุนสิ่งที่ทำ = เขียว ·
  //   ค้าน = แดง · อื่น ๆ = เทา · บันทึกที่ rules ยังไม่ใช่ Model 7C (รอตัดสินใหม่) → ชิปสถานะชิปเดียว ไม่แสดงกฎเดิม
  // 2026-12-29: คำตัดสินที่นับ = Model 7C (บันทึกเก่า) หรือ Model 8 (บันทึกใหม่)
  function isJudged(x) { var m = obj(x).model, D = E(); return m === D.M7C_MODEL || m === D.M8_MODEL; }
  // an entry waiting to be judged (again) by Model 8 — its chip says so, with the reason the last round could not
  function pendingOf(e) { return !!e && typeof e === "object" && needsRejudge(e); }
  // บันทึกว่าไม่ทำ จากหน้า System Daily Trading (2026-12-18 · ผู้ใช้: "เผื่ออยากจะถือ หรือ อยากจะไม่ทำตามกฎ"): entry ที่มี
  //   source "sdt" + signal ที่ตอบ — ป้ายบอกตรง ๆ ว่าไม่ได้ทำตามสัญญาณอะไร (ไม่ใช่ "ไม่เกี่ยว") + ชิป System Trading ·
  //   สถิติไม่เปลี่ยน (ถือต่อ / ไม่ทำอะไร = n/a เหมือนเดิม) · ลบที่นี่ = การ์ดสัญญาณกลับมาที่หน้านั้น
  var SDT_SIGNAL_NAME = { SELL: "SELL", REDUCE: "REDUCE 50%", BUY: "BUY", TOPUP: "เติมกลับ", HALF: "ซื้อครึ่งไม้", HALFSELL: "SELL · ครึ่งไม้" };
  function sdtSkipOf(e) {
    var g = e && e.source === "sdt" ? obj(e.signal) : {};
    return Object.prototype.hasOwnProperty.call(SDT_SIGNAL_NAME, g.kind) ? SDT_SIGNAL_NAME[g.kind] : null;
  }
  function sdtChipHtml(e) { return e && e.source === "sdt" ? '<span class="dj-sdt-chip" data-hue="blue">System Trading</span>' : ""; }
  function verdictView(verdict, e) {
    var skip = sdtSkipOf(e);
    if (skip) return { cls: "is-bad", text: "ไม่ทำตามสัญญาณ " + skip };
    if (!isJudged(verdict) || pendingOf(e)) return { cls: "is-muted", text: rejudgeChipText(e) };
    return VERDICT_VIEW[verdict.compliance] || VERDICT_VIEW["n/a"];
  }
  // บันทึกที่ยังเป็นกฎชุดเดิม (dj-rules-1): รอตัดสินใหม่ · ถ้ารอบล่าสุดตัดสินหุ้นตัวนั้นไม่ได้ บอกเหตุ
  function rejudgeChipText(e) {
    var sym = e ? E().canonicalSymbol(e.symbol) || "" : null;
    var why = sym !== null && Object.prototype.hasOwnProperty.call(obj(state.rejudge.failed), sym) ? state.rejudge.failed[sym] : null;
    if (why === "fetch") return "ยังตัดสินใหม่ไม่ได้ — ดึงราคาไม่ได้";
    if (why === "ref") return "ยังตัดสินใหม่ไม่ได้ — ราคาที่ได้ไม่ถึงวันของบันทึก (ราคาอ้างอิงเดิมยังอยู่)";
    if (why === "qqq") return "ยังตัดสินใหม่ไม่ได้ — ยังไม่มีราคา QQQ ถึงวันที่ใช้ตัดสินครึ่งไม้";
    if (why === "list") return "ยังตัดสินใหม่ไม่ได้ — อ่านรายชื่อ Model 8 ไม่ได้";
    if (why === "split") return "ยังตัดสินใหม่ไม่ได้ — ค่าตั้ง Model 8 สองชุดไม่ตรงกัน (เลือกที่หน้า System Daily Trading)";
    return "รอตัดสินใหม่ด้วย Model 8";
  }
  function logRuleChips(rules, verdict, e) {
    function chip(cls, text) { return '<span class="dj-rchip ' + cls + '">' + esc(text) + "</span>"; }
    if (!isJudged(rules) || pendingOf(e)) return chip("is-muted", rejudgeChipText(e));
    if (rules.state === "outside") return chip("is-muted", "ไม่อยู่ในรายชื่อ " + modelName(rules));
    var sma = smaName(rules);
    var out = chip(condCls("sma", verdict), rules.aboveSma === true ? "เหนือ " + sma : (rules.aboveSma === false ? "ไม่เหนือ " + sma : sma + " ข้อมูลไม่พอ")) +
      chip(condCls("ema", verdict), rules.emaUp === true ? "EMA12 เหนือ EMA26" : (rules.emaUp === false ? "EMA12 ไม่เหนือ EMA26" : "EMA ข้อมูลไม่พอ")) +
      chip(condCls("roc", verdict), isNum(rules.roc63) ? "ROC 63 วัน " + fmtPct(rules.roc63, 1) : "ROC 63 วัน ข้อมูลไม่พอ");
    var sv = stateViewOf(rules)[rules.state];
    if (sv && rules.state !== "unjudged") out += chip(sv.cls, sv.tag);
    if (rules.inList === true && typeof rules.grade === "string" && rules.grade) out += chip("is-muted", "เกรด " + rules.grade);
    return out;
  }

  function horizonCells(o, own) {
    var D = E();
    var hz = obj(o.horizons);
    var lim = D.FLAT_BAND_PCT + D.EPS_PCT;
    var out = "";
    each(D.HORIZONS, function (h) {
      var key = String(h);
      var H = obj(hz[key]);
      var isOwn = key === own;
      var val = "—", vcls = "", sub = "";   // sub เป็น HTML ที่ esc แล้ว
      // วันที่ห้ามตัดกลางคำ — จอมือถือช่องแคบ เคยขึ้น "ครบ 2026-10-" แล้วขึ้นบรรทัดใหม่ "31"
      function nw(s) { return '<span class="dj-nw">' + esc(s) + "</span>"; }
      if (H.status === "pending") {
        val = "รอ";
        vcls = " is-wait";
        sub = H.target ? "ครบ " + nw(H.target) : "";
      } else if (H.status === "scored" && isNum(H.pct)) {
        val = fmtPct(H.pct, 1);
        vcls = Math.abs(H.pct) <= lim ? "" : (H.pct > 0 ? " dj-up" : " dj-down");
        sub = (isNum(H.close) ? "ปิด " + nw(fmtNum(H.close, 2)) : "") + (H.date ? (isNum(H.close) ? " · " : "") + nw(H.date) : "");
      } else if (H.status === "no-data") {
        sub = "ไม่มีราคา";
      }
      out += '<div class="dj-hz' + (isOwn ? " is-due" : "") + '" data-hz="' + esc(key) + '">' +
        '<span class="dj-hz-k">+' + esc(key) + " วัน" + (isOwn ? ' <span class="dj-hz-own">ช่วงที่คาด</span>' : "") + "</span>" +
        '<span class="dj-hz-v' + vcls + '">' + esc(val) + "</span>" +
        (sub ? '<span class="dj-hz-s">' + sub + "</span>" : "") + "</div>";
    });
    return '<div class="dj-hzs">' + out + "</div>";
  }

  // ผลที่ช่วงของตัวเอง: คาดถูก/ผิด/ทรงตัว + ผลของการซื้อ/ขาย (ค่าจาก outcomes ของเอนจิน)
  //   kind = obj(e.action).kind (สิ่งที่ทำจริง) — ไม่ได้ซื้อ/ขายจริง = ไม่มีบรรทัด "ผลของการ…" แม้เอนจินตัดสินจากฝั่งที่เก็บไว้
  function ownResult(o, view, kind) {
    var D = E();
    var own = view.horizonDays;
    if (!isNum(own)) return "";
    var bits = '<span class="dj-out-k">ที่ ' + esc(horizonLabel(own)) + "</span>";
    var pr = o.predicted;
    var dirTh = thaiOf(D.DIRECTIONS, view.direction);
    if (PRED_VIEW[pr]) {
      bits += pill(PRED_VIEW[pr].cls, PRED_VIEW[pr].text) + '<span class="dj-muted">' + esc("คาดว่า" + dirTh) +
        (pr === "flat" ? esc(" · " + flatNote()) : "") + "</span>";
    } else if (pr === "pending") {
      bits += '<span class="dj-muted">คาดถูกหรือผิด: ยังไม่ถึงกำหนด' + (o.dueDate ? " (" + esc(o.dueDate) + ")" : "") + "</span>";
    } else if (pr === "no-data") {
      bits += '<span class="dj-muted">คาดถูกหรือผิด: ไม่มีราคา ตัดสินไม่ได้</span>';
    } else {
      bits += '<span class="dj-muted">ไม่ได้คาดทิศทาง — ไม่ตัดสินถูกผิด</span>';
    }
    var ar = o.actionResult;
    if ((kind === "buy" || kind === "sell") && (ar === "good" || ar === "bad" || ar === "flat")) {
      var detail;
      if (ar === "flat") detail = flatNote();
      else if (kind === "buy") detail = ar === "good" ? "ซื้อแล้วราคาขึ้น" : "ซื้อแล้วราคาลง";
      else detail = ar === "good" ? "ขายแล้วราคาลง" : "ขายแล้วราคาขึ้น";
      bits += '<span class="dj-out-sep" aria-hidden="true">·</span><span class="dj-out-k">ผลของการ' + esc(thaiOf(D.ACTIONS, kind)) + "</span>" +
        pill(ar === "good" ? "is-good" : (ar === "bad" ? "is-bad" : "is-muted"), ar === "good" ? "ดี" : (ar === "bad" ? "ไม่ดี" : "ทรงตัว")) +
        '<span class="dj-muted">' + esc(detail) + "</span>";
    }
    return '<div class="dj-out-result">' + bits + "</div>";
  }

  function outcomeBlock(e) {
    var D = E();
    var view = obj(e.view), rules = obj(e.rules);
    var sym = D.canonicalSymbol(e.symbol);
    var o = state.outcomesById[e.id];
    var err = sym ? state.priceErrBySymbol[sym] : null;
    var retry = '<button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-outcomes-retry="1">ลองดึงราคาอีกครั้ง</button>';
    if (!o || typeof o !== "object") {
      if (err) {
        return '<div class="dj-out"><div class="dj-out-msg is-bad"><span><strong>ดึงราคาไม่สำเร็จ</strong> · ' + esc(err) +
          " — ผลจริงยังไม่รู้</span>" + retry + "</div></div>";
      }
      if (state.outcomesLoading) return '<div class="dj-out"><p class="dj-out-msg" role="status">กำลังดึงราคาเพื่อดูผลจริง…</p></div>';
      return '<div class="dj-out"><div class="dj-out-msg"><span>ยังไม่ได้ดึงราคา — ผลจริงยังไม่รู้</span>' + retry + "</div></div>";
    }
    var ref = isNum(o.refClose)
      ? "ราคาตั้งต้น " + fmtNum(o.refClose, 2) + (E().refDateOf(rules) ? " (" + E().refDateOf(rules) + ")" : "")
      : "ไม่มีราคาตั้งต้น — ผลจริงคิดไม่ได้";
    var head = '<div class="dj-out-head"><span>' + esc(ref) + "</span>" +
      (o.lastClosedBar ? "<span>ราคาถึง " + esc(o.lastClosedBar) + "</span>" : "") + "</div>";
    var notes = "";
    if (!o.lastClosedBar) {
      notes += '<p class="dj-warn">ยังไม่มีราคาปิดของ ' + esc(sym || "—") + " จากแหล่งข้อมูล — ช่วงที่ครบกำหนดแล้วจะแสดง “—” จนกว่าจะมีราคา</p>";
    }
    if (o.priceBasisChanged === true) {
      notes += '<p class="dj-warn">ราคาย้อนหลังถูกปรับ (เช่น แตกพาร์) เทียบจากชุดราคาปัจจุบัน</p>';
    } else if (o.refSource === "frozen" && o.lastClosedBar) {
      notes += '<p class="dj-warn">ไม่พบราคาวัน ' + esc(E().refDateOf(rules) || "—") + " ในชุดราคาปัจจุบัน — เทียบกับราคาที่บันทึกไว้ตอนนั้น</p>";
    }
    if (err) notes += '<p class="dj-warn">ดึงราคาใหม่ไม่สำเร็จ (' + esc(err) + ") — แสดงผลจากราคาที่ดึงได้ก่อนหน้า</p>";
    var own = isNum(view.horizonDays) ? String(view.horizonDays) : "";
    return '<div class="dj-out">' + head + horizonCells(o, own) + ownResult(o, view, obj(e.action).kind) + notes + "</div>";
  }

  // ขายแล้วซื้อกลับ (สเปก §5.4 ท้าย) — ราคาต่อหน่วยของไม้จริง (ราคาตลาด ไม่ใช่ยอดเงินส่วนตัว จึงไม่ซ่อนตอนล็อก)
  function buyBackLine(e, trades) {
    var D = E();
    var bb = null;
    try { bb = D.buyBack(e, trades); } catch (err) { bb = null; }
    if (!bb || !isNum(bb.diffPerUnit)) return "";
    var cur = null;
    each(trades, function (x) { if (x && x.id === bb.sellTradeId && (x.currency === "THB" || x.currency === "USD")) cur = x.currency; });
    if (!cur) cur = D.currencyOf(e.symbol);
    var d = bb.diffPerUnit;
    if (d === 0) return '<p class="dj-buyback is-muted">ซื้อกลับราคาเดียวกับที่ขาย</p>';
    var word = d > 0 ? "ซื้อกลับแพงกว่าที่ขาย" : "ซื้อกลับถูกกว่าที่ขาย";
    var pctT = isNum(bb.diffPct) ? fmtPct(bb.diffPct, 1) + " " : "";
    return '<p class="dj-buyback ' + (d > 0 ? "is-bad" : "is-good") + '">' + esc(word + " " + pctT + "(" + signedMoney(d, cur) + " ต่อหน่วย)") + "</p>";
  }

  function lessonBlock(review) {
    var sv = SELF_VERDICT_VIEW[review.selfVerdict];
    var lesson = typeof review.lesson === "string" ? trimStr(review.lesson) : "";
    if (!sv && !lesson) return "";
    return '<div class="dj-lesson"><div class="dj-lesson-head"><span class="dj-entry-k">บทเรียน' +
      (review.reviewedAt ? " · ทบทวนแล้ว" : "") + "</span>" + (sv ? pill(sv.cls, sv.text) : "") + "</div>" +
      (lesson ? '<p class="dj-lesson-text">' + esc(lesson) + "</p>" : "") + "</div>";
  }

  function deleteControls(e, sym) {
    var id = esc(e.id);
    if (state.confirmDelId === e.id) {
      return '<div class="dj-confirm" role="alert"><span>ลบบันทึกนี้? จะหายจากทุกเครื่องและกู้คืนไม่ได้ · ไม้จริงที่ผูกไว้ยังอยู่ในส่วนไม้จริง</span>' +
        '<div class="dj-confirm-btns"><button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-del-cancel="' + id + '">ยกเลิก</button>' +
        '<button type="button" class="dj-btn dj-btn-danger gc-btn gc-btn-ghost" data-dj-del-confirm="' + id + '">ยืนยันลบ</button></div></div>';
    }
    return '<button type="button" class="dj-btn dj-btn-quiet gc-btn gc-btn-ghost" data-dj-del="' + id + '" aria-label="' +
      esc("ลบบันทึก " + sym + " " + (e.date || "")) + '">ลบ</button>';
  }

  // ส่วนที่การ์ดไทม์ไลน์และการ์ดทบทวนใช้ร่วมกัน (ทุกค่ามาจากสิ่งที่แช่แข็งไว้ตอนบันทึก)
  function entryHeadHtml(e, extra) {
    var D = E();
    var kind = obj(e.action).kind, verdict = obj(e.verdict);
    var vv = verdictView(verdict, e);
    var sym = D.canonicalSymbol(e.symbol) || String(e.symbol || "");
    return '<div class="dj-entry-head">' +
      '<span class="dj-entry-date">' + esc(e.date) + "</span>" +
      '<strong class="dj-entry-sym">' + esc(sym) + "</strong>" +
      '<span class="dj-act" data-hue="' + (ACT_HUE[kind] || "slate") + '">' + esc(thaiOf(D.ACTIONS, kind) || "ไม่ระบุ") + "</span>" + sdtChipHtml(e) +
      (extra || "") + pill(vv.cls, vv.text) + "</div>";
  }
  function rulesSayHtml(rules, verdict, e) {
    var m = isJudged(rules) && !pendingOf(e);
    return '<div class="dj-entry-rules"><span class="dj-entry-k">' + (m ? modelName(rules) : "Model 8") + ' บอกว่า:</span>' + logRuleChips(rules, verdict, e) +
      (m && rules.asOfDate ? '<span class="dj-muted">จากราคาปิด ' + esc(rules.asOfDate) + "</span>" : "") + "</div>" +
      (m && isJudged(verdict) && verdict.why ? '<p class="dj-entry-why">' + esc(verdict.why) + "</p>" : "");
  }
  // สิ่งที่คิดตอนนั้น: คาดว่า · เห็นอะไร · รู้สึก · แผน
  function thoughtHtml(ctx, view, act) {
    var D = E();
    var hd = isNum(view.horizonDays) ? horizonLabel(view.horizonDays) : "—";
    var viewTxt = (view.direction === "up" || view.direction === "down")
      ? "คาดว่าราคาจะ<b>" + esc(thaiOf(D.DIRECTIONS, view.direction)) + "</b> ภายใน " + esc(hd)
      : "คาดว่า: ไม่แน่ใจทิศทาง · ดูผลที่ " + esc(hd);
    var feel = "";
    each(D.FEELINGS, function (x) {
      if (arr(ctx.feelings).indexOf(x.key) < 0) return;
      var lk = feelLook(x.key);
      feel += '<span class="dj-tag" data-hue="' + lk.hue + '">' + icon(lk.ico) + esc(x.thai) + "</span>";
    });
    var evText = typeof ctx.event === "string" ? trimStr(ctx.event) : "";
    var plan = typeof act.plan === "string" ? trimStr(act.plan) : "";
    return '<p class="dj-entry-view">' + viewTxt + "</p>" +
      (evText ? '<p class="dj-entry-event">' + esc(evText) + "</p>" : "") +
      (feel ? '<div class="dj-tags" aria-label="ตอนนั้นรู้สึก">' + feel + "</div>" : "") +
      (plan ? '<p class="dj-entry-plan"><span class="dj-entry-k">แผน:</span> ' + esc(plan) + "</p>" : "");
  }

  // ---- entry จากกล่อง "ต้องทำอะไรวันนี้" เดิมบนหน้าแรก (source "home-action") ----
  // ยกเลิก 2026-12-18 (ผู้ใช้: ต่อไปใช้ Model 7C เท่านั้น · ลบของเก่าทิ้ง) — หน้านี้ไม่แสดง ไม่นับ และล้างทิ้งทุกครั้งที่เปิด (runPurge)
  var HA_SOURCE = "home-action";
  function isOldBox(e) { return !!e && typeof e === "object" && e.source === HA_SOURCE; }
  // บันทึกของผู้ใช้ = รายการที่ยังไม่ลบ ยกเว้นของกล่องเดิม — ทุกทางที่แสดงผล/นับ/ค้นหาใช้ตัวนี้
  function userEntries(doc) {
    var out = [];
    if (doc) each(E().liveEntries(doc), function (e) { if (!isOldBox(e)) out.push(e); });
    return out;
  }

  // ---- แถวย่อของบันทึก (รายการใน "บันทึกทั้งหมด") ----
  // ผู้ใช้ 2026-10-29: การ์ดเต็มทุกใบดูยาก → เป็นรายการ แตะแถวแล้วค่อยกางรายละเอียด
  // แถวบอกแค่: วันที่ · สัญลักษณ์ · ทำอะไร · อารมณ์ (ไอคอน) · ตามกฎ/แหกกฎ  และ  คาดว่าอะไร → ผลที่ช่วงที่คาด
  // ผลจริงอ่านจาก outcomes ของเอนจินชุดเดียวกับช่องผลจริงในรายละเอียด (H.status / H.pct ของช่วงตัวเอง)
  function rowResultHtml(e) {
    var D = E();
    var view = obj(e.view);
    var own = isNum(view.horizonDays) ? String(view.horizonDays) : "";
    var o = state.outcomesById[e.id];
    var sym = D.canonicalSymbol(e.symbol);
    if (!o || typeof o !== "object") {
      if (sym && state.priceErrBySymbol[sym]) return '<span class="dj-row-res is-bad">ดึงราคาไม่สำเร็จ</span>';
      return '<span class="dj-row-res">' + (state.outcomesLoading ? "กำลังดึงราคา…" : "ยังไม่มีผลจริง") + "</span>";
    }
    var H = obj(obj(o.horizons)[own]);
    if (H.status === "pending") {
      return '<span class="dj-row-res">รอผล' + (H.target ? ' · ครบ <span class="dj-nw">' + esc(H.target) + "</span>" : "") + "</span>";
    }
    if (H.status === "scored" && isNum(H.pct)) {
      var lim = D.FLAT_BAND_PCT + D.EPS_PCT;
      var cls = Math.abs(H.pct) <= lim ? "" : (H.pct > 0 ? " dj-up" : " dj-down");
      var pv = PRED_VIEW[o.predicted];
      return '<span class="dj-row-res"><b class="dj-row-pct' + cls + '">' + esc(fmtPct(H.pct, 1)) + "</b>" +
        (pv ? pill(pv.cls, pv.text) : "") + "</span>";
    }
    return '<span class="dj-row-res">' + (H.status === "no-data" ? "ไม่มีราคา" : "—") + "</span>";
  }
  function entryRowHtml(e) {
    var D = E();
    var kind = obj(e.action).kind, verdict = obj(e.verdict), view = obj(e.view), ctx = obj(e.context), rv = obj(e.review);
    var vv = verdictView(verdict, e);
    var sym = D.canonicalSymbol(e.symbol) || String(e.symbol || "");
    var feel = "";
    each(D.FEELINGS, function (x) {
      if (arr(ctx.feelings).indexOf(x.key) < 0) return;
      var lk = feelLook(x.key);
      feel += '<span class="dj-row-feel" data-hue="' + lk.hue + '">' + icon(lk.ico) + '<span class="dj-sr">' + esc(x.thai) + "</span></span>";
    });
    var dir = (view.direction === "up" || view.direction === "down") ? "คาด" + thaiOf(D.DIRECTIONS, view.direction) : "ไม่แน่ใจทิศทาง";
    var hz = isNum(view.horizonDays) ? horizonLabel(view.horizonDays) : "—";
    // ซ้าย (วันที่ · สัญลักษณ์ · ทำอะไร · อารมณ์) ตัดบรรทัดภายในตัวเอง · ขวา (ตามกฎ/แหกกฎ + ลูกศร) ค้างมุมบนขวาเสมอ
    return '<span class="dj-row-top"><span class="dj-row-id">' +
      '<span class="dj-entry-date">' + esc(e.date) + "</span>" +
      '<strong class="dj-entry-sym">' + esc(sym) + "</strong>" +
      '<span class="dj-act" data-hue="' + (ACT_HUE[kind] || "slate") + '">' + esc(thaiOf(D.ACTIONS, kind) || "ไม่ระบุ") + "</span>" + sdtChipHtml(e) +
      (feel ? '<span class="dj-row-feels">' + feel + "</span>" : "") +
      (rv.reviewedAt ? '<span class="dj-row-rv">ทบทวนแล้ว</span>' : "") +
      "</span>" +
      '<span class="dj-row-end">' + pill(vv.cls, vv.text) +
      '<span class="dj-row-chev" aria-hidden="true">' + icon("chevron") + "</span></span>" +
      "</span>" +
      '<span class="dj-row-sub"><span>' + esc(dir + " · " + hz) + '</span><span class="dj-row-arrow" aria-hidden="true">→</span>' +
      rowResultHtml(e) + "</span>";
  }

  // การ์ดบันทึก = แถวย่อ (summary) + รายละเอียดเต็มเมื่อกาง · รายละเอียดอยู่ใน DOM เสมอ (แค่พับไว้)
  // กาง/พับจำไว้ใน state.openEntries — วาดใหม่ (ราคามาถึง · บันทึกเสร็จ) แล้วไม่พับเอง · ถามยืนยันลบอยู่ = กางไว้
  function entryCard(e, trades) {
    var D = E();
    var ctx = obj(e.context), view = obj(e.view), act = obj(e.action), rules = obj(e.rules), verdict = obj(e.verdict);
    var sym = D.canonicalSymbol(e.symbol) || String(e.symbol || "");
    var open = !!state.openEntries[e.id] || state.confirmDelId === e.id;
    var body = rulesSayHtml(rules, verdict, e) + thoughtHtml(ctx, view, act) + outcomeBlock(e) + buyBackLine(e, trades) + lessonBlock(obj(e.review));
    return '<article class="dj-card dj-entry" data-dj-entry="' + esc(e.id) + '">' +
      '<details class="dj-entry-det" data-dj-open="' + esc(e.id) + '"' + (open ? " open" : "") + ">" +
      '<summary class="dj-entry-sum" id="' + esc("djRow-" + e.id) + '">' + entryRowHtml(e) + "</summary>" +
      '<div class="dj-entry-body">' + body +
      '<div class="dj-entry-foot">' + deleteControls(e, sym) + "</div>" +
      "</div></details></article>";
  }

  // บรรทัดบอกงานตัดสินบันทึกเก่าใหม่ (เหนือรายการบันทึก)
  function rejudgeLine() {
    var r = state.rejudge;
    function line(text) { return '<p class="dj-note dj-rejudge" role="status">' + esc(text) + "</p>"; }
    if (r.status === "running") return line("กำลังตัดสินบันทึกเก่าใหม่ด้วย Model 8 (" + r.n + " รายการ)");
    if (r.done > 0) return line("ตัดสินใหม่แล้ว " + r.done + " รายการ" + (r.status === "waiting" ? " · ที่เหลือจะลองอีกครั้งเมื่อเปิดหน้านี้ครั้งถัดไป" : ""));
    if (r.status === "waiting") return line("ยังตัดสินบันทึกเก่าใหม่ด้วย Model 8 ไม่ได้ — จะลองอีกครั้งเมื่อเปิดหน้านี้ครั้งถัดไป");
    return "";
  }
  function renderLog() {
    var D = E();
    var title = "บันทึกทั้งหมด";
    var look = { ico: "list", hue: "indigo", cls: GLASS_SECTION };
    if (!state.doc) {
      var why = state.loading ? "กำลังโหลดบันทึก…" : "ยังโหลดบันทึกจากเซิร์ฟเวอร์ไม่ได้ — ดูสถานะที่ด้านบนของหน้า";
      return block("djLog", title, "", '<p class="dj-placeholder">' + esc(why) + "</p>", look);
    }
    var msg = (state.logMsg ? '<div class="dj-form-msg dj-log-msg" role="alert">' + esc(state.logMsg) + "</div>" : "") + rejudgeLine();
    var all = userEntries(state.doc).slice().sort(entryCmp);
    if (!all.length) {
      return block("djLog", title, "", msg +
        '<p class="dj-placeholder">ยังไม่มีบันทึก — เริ่มจาก “บันทึกใหม่” ระบบจะเติมราคาจริงให้เมื่อถึงกำหนด</p>', look);
    }
    var shown = [];
    each(all, function (e) { if (matchesFilters(e)) shown.push(e); });
    var count = shown.length === all.length ? all.length + " รายการ · ใหม่ → เก่า" : "แสดง " + shown.length + " จาก " + all.length + " รายการ";
    var q = state.filters.q ? trimStr(state.filters.q) : "";
    var body = msg;
    if (!shown.length) {
      var selects = false;
      each(LOG_FILTER_KEYS, function (k) { if (state.filters[k]) selects = true; });
      var what = q ? (selects ? "ตัวกรองและคำค้น “" + q + "”" : "คำค้น “" + q + "”") : "ตัวกรอง";
      body += '<p class="dj-placeholder">ไม่มีบันทึกที่ตรงกับ' + esc(what) + " — กด “ล้างตัวกรอง” เพื่อดูทั้งหมด</p>";
    } else {
      var trades = D.liveTrades(state.doc);
      body += '<div class="dj-cards dj-log">';
      each(shown, function (e) { body += entryCard(e, trades); });
      body += "</div>";
    }
    look.aside = renderFilters(all);
    return block("djLog", title, '<span class="dj-log-count">' + esc(count) + (q ? esc(" · ค้นหา “" + q + "”") : "") + "</span>" +
      (shown.length ? '<span class="dj-log-hint">แตะรายการเพื่อดูรายละเอียด</span>' : ""), body, look);
  }

  // ---------------- ถึงกำหนดทบทวน: การ์ดละ 1 บันทึก (สเปก §7 ข้อ 2) ----------------
  // ราคาตอนนั้น → ที่กำหนด มาจาก outcomes() (refClose · H.close · H.pct ของช่วงตัวเอง) — หน้าไม่คิด % เอง
  // ช่วงของตัวเองอ่านจาก H.status เท่านั้น: scored = มีตัวเลข · อื่น ๆ (no-data) = "—"
  function closeOn(sym, ymd) {
    var p = state.pricesBySymbol[sym], c = null;
    if (!p || !ymd) return null;
    each(p.bars, function (b) { if (b && b.date === ymd && isNum(b.close)) c = b.close; });
    return c;
  }
  function reviewPriceHtml(e, o, H) {
    var D = E();
    var rules = obj(e.rules);
    var sym = D.canonicalSymbol(e.symbol);
    var main = "ราคาตอนนั้น <b>" + esc(isNum(o.refClose) ? fmtNum(o.refClose, 2) : "—") + "</b> → ที่กำหนด ";
    var scored = H.status === "scored" && isNum(H.pct) && isNum(H.close);
    if (scored) {
      var lim = D.FLAT_BAND_PCT + D.EPS_PCT;
      var cls = Math.abs(H.pct) <= lim ? "" : (H.pct > 0 ? "dj-up" : "dj-down");
      main += "<b>" + esc(fmtNum(H.close, 2)) + "</b> <span" + (cls ? ' class="' + cls + '"' : "") + ">(" + esc(fmtPct(H.pct, 1)) + ")</span>";
    } else {
      main += '<b>—</b> <span class="dj-muted">ไม่มีราคาของช่วงที่ครบกำหนด</span>';
    }
    var sub = [];
    var from = E().refDateOf(rules) || "—";
    sub.push("ราคาปิด " + from + " → " + (scored && H.date ? H.date : (H.target || "—")));
    if (o.lastClosedBar && !(scored && H.date === o.lastClosedBar)) {
      var last = sym ? closeOn(sym, o.lastClosedBar) : null;
      if (last !== null) sub.push("ล่าสุด " + fmtNum(last, 2) + " (" + o.lastClosedBar + ")");
    }
    return '<div class="dj-rv-price"><span class="dj-rv-price-main">' + main + "</span>" +
      '<span class="dj-rv-price-sub">' + esc(sub.join(" · ")) + "</span></div>";
  }

  function reviewCardHtml(e, o) {
    var D = E();
    var id = esc(e.id);
    var ctx = obj(e.context), view = obj(e.view), act = obj(e.action), rules = obj(e.rules), verdict = obj(e.verdict);
    var H = obj(obj(o.horizons)[String(view.horizonDays)]);
    var d = reviewDraftOf(e.id);
    var due = "ครบ " + horizonLabel(view.horizonDays) + (o.dueDate ? " · " + o.dueDate : "");
    var notes = "";
    if (o.priceBasisChanged === true) {
      notes += '<p class="dj-warn">ราคาย้อนหลังถูกปรับ (เช่น แตกพาร์) เทียบจากชุดราคาปัจจุบัน</p>';
    } else if (o.refSource === "frozen" && o.lastClosedBar) {
      notes += '<p class="dj-warn">ไม่พบราคาวัน ' + esc(E().refDateOf(rules) || "—") + " ในชุดราคาปัจจุบัน — เทียบกับราคาที่บันทึกไว้ตอนนั้น</p>";
    }
    var btns = "";
    each(REVIEW_VERDICTS, function (k) {
      var sv = SELF_VERDICT_VIEW[k], on = d.selfVerdict === k;
      btns += '<button type="button" class="dj-chip dj-rv-v ' + sv.cls + (on ? " is-on" : "") + '" aria-pressed="' + (on ? "true" : "false") +
        '" id="' + esc("djRv-" + e.id + "-" + k) + '" data-dj-review-verdict="' + id + ":" + k + '">' + esc(sv.text) + "</button>";
    });
    var msg = state.reviewMsg && state.reviewMsg.id === e.id
      ? '<div class="dj-form-msg" role="alert">' + esc(state.reviewMsg.text) + "</div>"
      : "";
    return '<article class="dj-card dj-rv" data-dj-review="' + id + '">' +
      entryHeadHtml(e, '<span class="dj-rv-due">' + esc(due) + "</span>") +
      '<div class="dj-rv-then"><span class="dj-entry-k">ตอนนั้น</span>' + thoughtHtml(ctx, view, act) + "</div>" +
      rulesSayHtml(rules, verdict, e) +
      reviewPriceHtml(e, o, H) +
      ownResult(o, view, obj(e.action).kind) +
      notes +
      '<div class="dj-rv-ask"><span class="dj-field-l" id="' + esc("djRvAsk-" + e.id) + '">มองย้อนกลับไป การตัดสินใจครั้งนี้</span>' +
      '<div class="dj-rv-verdicts" role="group" aria-labelledby="' + esc("djRvAsk-" + e.id) + '">' + btns + "</div></div>" +
      '<div class="dj-field"><label class="dj-field-l" for="' + esc(lessonId(e.id)) + '">บทเรียน <span class="dj-field-h">(ไม่บังคับ)</span></label>' +
      '<textarea id="' + esc(lessonId(e.id)) + '" class="dj-textarea gc-field" rows="3" placeholder="เช่น ตอนนั้นกลัวข่าว ทั้งที่กฎยังบอกว่าขาขึ้น">' +
      esc(d.lesson) + "</textarea></div>" +
      msg +
      '<div class="dj-actions dj-rv-save"><button type="button" class="dj-btn dj-btn-primary gc-btn" data-dj-review-save="' + id + '"' +
      (state.saving ? " disabled" : "") + ">บันทึกการทบทวน</button>" +
      '<span class="dj-field-h">บันทึกแล้วออกจากคิวนี้ บทเรียนไปอยู่ที่การ์ดใน “บันทึกทั้งหมด”</span></div>' +
      "</article>";
  }

  // ดึงราคาไม่สำเร็จ → บันทึกที่ครบกำหนดตามปฏิทินของสัญลักษณ์นั้นขึ้นคิวไม่ได้ (ไม่มีผลจริง) — บอกตรง ๆ แทนการเงียบ
  function reviewPriceWarn() {
    var D = E(), syms = [], seen = {};
    var today = todayYmd();
    each(userEntries(state.doc), function (e) {
      var sym = D.canonicalSymbol(e.symbol);
      if (!sym || seen[sym] || !state.priceErrBySymbol[sym]) return;
      if (obj(e.review).reviewedAt || state.outcomesById[e.id]) return;
      var dueDay = isNum(obj(e.view).horizonDays) ? D.ymdAdd(e.date, obj(e.view).horizonDays) : null;
      if (!dueDay || dueDay > today) return;
      seen[sym] = 1;
      syms.push(sym);
    });
    if (!syms.length) return "";
    return '<div class="dj-out-msg is-bad dj-rv-warn"><span><strong>ดึงราคาไม่สำเร็จ</strong> · ' + esc(syms.join(", ")) +
      " — บันทึกที่ครบกำหนดของสัญลักษณ์นี้ยังขึ้นที่นี่ไม่ได้ จนกว่าจะได้ราคา</span>" +
      '<button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-outcomes-retry="1">ลองดึงราคาอีกครั้ง</button></div>';
  }

  function lastReviewNote() {
    var lr = state.lastReview, s = state.syncState;
    if (!lr || (s !== "saving" && s !== "saved" && s !== "draft" && s !== "error")) return "";
    return '<div class="dj-rv-done">' + syncPill() + '<span class="dj-sync-note">' + esc("ทบทวน " + lr.symbol + " · " + lr.date) + "</span></div>";
  }

  function renderReview() {
    var title = "ถึงกำหนดทบทวน";
    var look = { ico: "clock", hue: "amber", cls: GLASS_SECTION };
    var hidden = { ico: "clock", hue: "amber", cls: "dj-hidden" };
    renderedReviewIds = [];
    if (!state.doc) return block("djReview", title, "", "", hidden);
    var due = dueList();
    var cards = "";
    each(due, function (x) {
      renderedReviewIds.push(x.e.id);
      cards += reviewCardHtml(x.e, x.o);
    });
    var warn = reviewPriceWarn();
    var note = lastReviewNote();
    // ไม่มีอะไรครบกำหนด และไม่มีอะไรต้องบอก → ซ่อนทั้งส่วน (หัวข้อยังอยู่ใน DOM)
    if (!due.length && !warn && !note) return block("djReview", title, "", "", hidden);
    var sub = due.length ? '<span class="dj-rv-count">' + due.length + " รายการ · ผลจริงมาถึงแล้ว</span>" : "";
    return block("djReview", title, sub, note + warn + (cards ? '<div class="dj-cards">' + cards + "</div>" : ""), look);
  }
  // ---------------- ไม้จริง (สเปก §5.5 · §7 ข้อ 5) ----------------
  // ตัวเลขทุกตัว (จำนวนที่ถือ · ต้นทุน · กำไรที่รับรู้ · กำไรลอยตัว · ยอดรวมแยกสกุล · คำเตือน) มาจาก fifo() ของเอนจิน — หน้าไม่คิดเอง
  // ราคาล่าสุด = แท่งสุดท้ายที่ดึงไว้ใน _state.pricesBySymbol พร้อมบอกว่าแท่งนั้นปิดตลาดแล้วหรือยัง (closedBarCutoff ของเอนจิน)
  // Privacy Lock (สเปก §7): จำนวนหน่วย · มูลค่าทุน · ค่าธรรมเนียม · กำไร/ขาดทุน (เงินและ %) เป็น XXX และไม่ลงสี (สีบอกได้ว่ากำไรหรือขาดทุน)
  //   ราคาตลาด (ราคาปิดล่าสุด · ราคาไม้ต่อหน่วย · ต้นทุนเฉลี่ยต่อหน่วย) ยังเห็น · ไม่มีจำนวนเงินใน title/aria-label
  // ก่อนส่งทุกครั้ง: ตรวจค่าที่กรอก + itemProblems (กติกาเดียวกับเซิร์ฟเวอร์) ไม่ผ่าน = ไม่ส่ง และบอกเหตุผลที่ฟอร์ม
  var TRADE_PRICE_DAYS = 30;  // ไม้ที่ไม่มีบันทึกผูก: ดึงราคาย้อนหลังแค่พอได้ราคาปิดล่าสุด (ครอบวันหยุดยาว)
  var TRADE_FIELD_IDS = ["djTDate", "djTSymbol", "djTSide", "djTQty", "djTPrice", "djTFee", "djTCurrency", "djTNote", "djTEntry"];
  var TRADE_KEYS = ["date", "symbol", "side", "qty", "price", "fee", "currency", "note", "entryId"];
  var tradeFormFromState = false;   // true = state.tradeForm เพิ่งถูกตั้งจากโค้ด (เริ่มแก้/ล้างฟอร์ม) — render ครั้งถัดไปไม่อ่านค่าจาก DOM ทับ

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function liveTradeById(id) {
    var D = E(), f = null;
    if (state.doc && typeof id === "string") each(D.liveTrades(state.doc), function (x) { if (!f && x.id === id) f = x; });
    return f;
  }
  function liveEntryById(id) {
    var D = E(), f = null;
    if (state.doc && typeof id === "string") each(userEntries(state.doc), function (x) { if (!f && x.id === id) f = x; });
    return f;
  }

  // { [symbol]: { close, date, closed } } จากราคาที่ดึงไว้ · closed = แท่งนั้นปิดตลาดแล้ว (คิด cutoff ไม่ได้ = null)
  function lastCloses() {
    var D = E(), out = {}, now = nowBangkok(), k;
    for (k in state.pricesBySymbol) {
      if (!Object.prototype.hasOwnProperty.call(state.pricesBySymbol, k)) continue;
      var p = state.pricesBySymbol[k];
      if (!p || !Array.isArray(p.bars)) continue;
      var best = null;
      each(p.bars, function (b) {
        if (b && D.isYmd(b.date) && isNum(b.close) && b.close > 0 && (!best || b.date > best.date)) best = b;
      });
      if (!best) continue;
      var cutoff = D.closedBarCutoff(D.marketOf(k), now);
      out[k] = { close: best.close, date: best.date, closed: cutoff === null ? null : best.date <= cutoff };
    }
    return out;
  }

  // ---- รูปแบบตัวเลข ----
  function ccySign(c) { return c === "THB" ? "฿" : (c === "USD" ? "$" : ""); }
  function moneyDp(c) { return c === "THB" ? 0 : 2; }
  // เงิน: ฿1,234 · $1,234.56 · personal && ล็อกอยู่ → XXX
  function money(amount, currency, personal) {
    if (personal && state.locked) return "XXX";
    if (!isNum(amount)) return "—";
    var dp = moneyDp(currency);
    var neg = amount < 0 && Number(Math.abs(amount).toFixed(dp)) !== 0;
    return (neg ? "−" : "") + ccySign(currency) + fmtNum(Math.abs(amount), dp);
  }
  // กำไร/ขาดทุน: มีเครื่องหมายเสมอ (+$120.00 · −฿350)
  function moneySigned(amount, currency, personal) {
    if (personal && state.locked) return "XXX";
    if (!isNum(amount)) return "—";
    var dp = moneyDp(currency);
    var r = Number(Math.abs(amount).toFixed(dp));
    return (r === 0 ? "" : (amount > 0 ? "+" : "−")) + ccySign(currency) + fmtNum(Math.abs(amount), dp);
  }
  // ราคาต่อหน่วย (ราคาตลาด ไม่ซ่อน) · ต่ำกว่า 1 แสดง 4 ตำแหน่ง
  function unitPrice(n, currency) {
    if (!isNum(n)) return "—";
    return ccySign(currency) + fmtNum(n, n !== 0 && Math.abs(n) < 1 ? 4 : 2);
  }
  // จำนวนหน่วย: ทศนิยมได้ถึง 8 ตำแหน่ง ตัดศูนย์ท้าย (BTC 0.0123 ไม่ถูกปัด)
  function fmtQty(n) {
    if (!isNum(n)) return "—";
    var parts = Math.abs(n).toFixed(8).replace(/\.?0+$/, "").split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (n < 0 ? "−" : "") + parts.join(".");
  }
  function personal(text) { return state.locked ? "XXX" : text; }
  // คลาสสีของกำไร/ขาดทุน — ล็อกอยู่ไม่ลงสี
  //   ปัดแล้วเป็น 0 ที่ทศนิยมที่แสดง (|n| < 0.005) = ศูนย์: ไม้เท่าทุนบวกลบทศนิยมแล้วเหลือเศษเช่น 1.4e-14 → "$0.00" ห้ามขึ้นเขียว
  function pnlCls(n) {
    if (state.locked || !isNum(n) || Math.abs(n) < 0.005) return "";
    return n > 0 ? " dj-up" : " dj-down";
  }

  // ---- ฟอร์ม: อ่าน/เขียนค่าจาก DOM ----
  function readTradeForm() {
    if (!field("djTSymbol")) return;
    var f = state.tradeForm;
    f.date = valOf("djTDate");
    f.symbol = valOf("djTSymbol");
    f.side = valOf("djTSide");
    f.qty = valOf("djTQty");
    f.price = valOf("djTPrice");
    f.fee = valOf("djTFee");
    f.currency = valOf("djTCurrency");
    f.note = valOf("djTNote");
    f.entryId = valOf("djTEntry");
  }
  function writeTradeFormToDom() {
    var f = state.tradeForm;
    function setV(id, v) { var el = field(id); if (el) el.value = v; }
    setV("djTDate", f.date || todayYmd());
    setV("djTSymbol", f.symbol);
    setV("djTSide", f.side);
    setV("djTQty", f.qty);
    setV("djTPrice", f.price);
    setV("djTFee", f.fee);
    setV("djTCurrency", f.currency);
    setV("djTNote", f.note);
    setV("djTEntry", f.entryId);
  }
  function resetTradeForm() {
    state.tradeForm = emptyTradeForm();
    state.tradeEditId = null;
    writeTradeFormToDom();
    tradeFormFromState = true;
  }

  function tradeRefuse(msg) {
    state.tradeMsg = msg;
    safeRender("ไม้จริงยังไม่ส่ง");
    return Promise.resolve(false);
  }

  // ไม้อื่นของสัญลักษณ์เดียวกันใช้สกุลอื่นอยู่แล้ว → คืนสกุลนั้น (fifo จะไม่นำไม้ใหม่มาคิด จึงไม่ให้บันทึกตั้งแต่แรก)
  function otherCurrency(sym, ccy, exceptId) {
    var D = E(), found = null;
    each(D.liveTrades(state.doc), function (x) {
      if (found || x.id === exceptId || D.canonicalSymbol(x.symbol) !== sym) return;
      var c = (x.currency === "THB" || x.currency === "USD") ? x.currency : D.currencyOf(sym);
      if (c !== ccy) found = c;
    });
    return found;
  }

  // ค่าที่กรอก (สตริงจากฟอร์มหรือตัวเลขจากโค้ด) → { fields } หรือ { error: ข้อความไทย }
  //   base = ไม้เดิมตอนแก้ (บันทึกที่ผูกไว้เดิมแล้วถูกลบไปทีหลัง ยังแก้ช่องอื่นได้)
  function buildTrade(input, base) {
    var D = E();
    var inp = obj(input);
    var bad = [];
    var sym = D.canonicalSymbol(typeof inp.symbol === "string" ? inp.symbol : "");
    var date = typeof inp.date === "string" ? trimStr(inp.date) : "";
    if (!sym) bad.push("สัญลักษณ์ต้องเป็นตัวอักษรภาษาอังกฤษ เช่น PTT.BK");
    if (!D.isYmd(date)) bad.push("วันที่ไม่ถูกต้อง");
    else if (date > todayYmd()) bad.push("วันที่อยู่ในอนาคต");
    if (inp.side !== "buy" && inp.side !== "sell") bad.push("เลือกว่าซื้อหรือขาย");
    var qty = numIn(inp.qty);
    var price = numIn(inp.price);
    var fee = (inp.fee == null || trimStr(inp.fee) === "") ? 0 : numIn(inp.fee);
    if (qty === null || !(qty > 0)) bad.push("จำนวนต้องมากกว่า 0");
    if (price === null || !(price > 0)) bad.push("ราคาต่อหน่วยต้องมากกว่า 0");
    if (fee === null || fee < 0) bad.push("ค่าธรรมเนียมต้องเป็นตัวเลขที่ไม่ติดลบ");
    var ccy = (inp.currency === "THB" || inp.currency === "USD") ? inp.currency : (sym ? D.currencyOf(sym) : "");
    var entryId = (typeof inp.entryId === "string" && inp.entryId !== "") ? inp.entryId : null;
    var keepOld = !!base && entryId === (base.entryId || null);
    if (entryId && !keepOld) {
      var en = liveEntryById(entryId);
      if (!en) bad.push("ไม่พบบันทึกที่จะผูก (อาจถูกลบไปแล้ว)");
      else if (sym && D.canonicalSymbol(en.symbol) !== sym) bad.push("บันทึกที่เลือกเป็นของ " + D.canonicalSymbol(en.symbol) + " ไม่ใช่ " + sym);
    }
    if (!bad.length) {
      var other = otherCurrency(sym, ccy, base ? base.id : null);
      if (other) bad.push(sym + " มีไม้ที่บันทึกเป็น " + other + " อยู่แล้ว — ไม้ของสัญลักษณ์เดียวกันต้องใช้สกุลเดียวกัน ไม่งั้นระบบไม่นำมาคิด");
    }
    if (bad.length) return { error: bad.join(" · ") };
    return {
      fields: {
        date: date, symbol: sym, side: inp.side, qty: qty, price: price, fee: fee, currency: ccy,
        note: typeof inp.note === "string" ? trimStr(inp.note) : "", entryId: entryId
      }
    };
  }

  // ผูก/ถอดไม้ออกจาก action.tradeIds ของบันทึก (แก้ได้ตามสเปก §5.1) → สำเนาที่ touch แล้ว หรือ null ถ้าไม่ต้องเปลี่ยน
  function relinkEntry(entryId, tradeId, add, stamp) {
    var en = liveEntryById(entryId);
    if (!en) return null;
    var copy = clone(en);
    var act = obj(copy.action);
    var had = arr(act.tradeIds).indexOf(tradeId) >= 0;
    if (had === add) return null;
    var ids = [];
    each(arr(act.tradeIds), function (x) { if (x !== tradeId) ids.push(x); });
    if (add) ids.push(tradeId);
    act.tradeIds = ids;
    copy.action = act;
    E().touch(copy, stamp);
    return copy;
  }

  // ตรวจตามกติกาเซิร์ฟเวอร์ → รวมเข้า doc → ส่ง (GET สด → merge → PUT) · ผลคือผลของการบันทึก
  function commitTrades(trades, entries, stamp, what, fromForm) {
    var D = E();
    var problems = [];
    each(trades.concat(entries), function (it) {
      each(D.itemProblems(it), function (code) {
        var th = PROBLEM_TH[code] || code;
        if (problems.indexOf(th) < 0) problems.push(th);
      });
    });
    if (problems.length) return tradeRefuse("ข้อมูลไม่ครบตามที่เซิร์ฟเวอร์รับ (" + problems.join(" · ") + ") — ยังไม่ได้ส่ง");
    var local = mergeKeep(state.doc || D.emptyDoc(), { v: D.VERSION, updatedAt: stamp, entries: entries, trades: trades });
    var bytes = D.docBytes(local);
    if (bytes > D.MAX_DOC_BYTES) {
      return tradeRefuse("พื้นที่บันทึกเต็ม (" + fmtNum(bytes / D.MAX_DOC_BYTES * 100, 0) + "% ของที่เซิร์ฟเวอร์รับ) — ยังไม่ได้ส่ง");
    }
    state.doc = local;
    state.tradeMsg = null;
    state.lastTrade = what;
    state.lastSave = null;
    state.lastReview = null;
    state.lastImport = null;
    if (fromForm) resetTradeForm();
    try { state.symbols = buildSymbols(); } catch (e) { /* รายการสัญลักษณ์เก่ายังใช้ได้ */ }
    return putDoc(local).then(afterDocChange);
  }

  function addTrade(input, fromForm) {
    var D = E();
    state.tradeMsg = null;
    if (state.saving) return tradeRefuse("กำลังบันทึกรายการก่อนหน้าอยู่ — รอสักครู่แล้วกดอีกครั้ง");
    var b = buildTrade(input, null);
    if (b.error) return tradeRefuse(b.error);
    var f = b.fields;
    var stamp = nowIso();
    var tr = {
      id: D.newId("t"), createdAt: stamp, updatedAt: stamp, deletedAt: null,
      date: f.date, symbol: f.symbol, side: f.side, qty: f.qty, price: f.price,
      currency: f.currency, fee: f.fee, note: f.note, entryId: f.entryId
    };
    var entries = [];
    var linked = f.entryId ? relinkEntry(f.entryId, tr.id, true, stamp) : null;
    if (linked) entries.push(linked);
    return commitTrades([tr], entries, stamp, { verb: "เพิ่มไม้", symbol: f.symbol, date: f.date }, fromForm);
  }

  // แก้ไม้ (ไม้พิมพ์ผิดได้ สเปก §5.1) · patch = ช่องที่จะเปลี่ยน ช่องที่ไม่ส่งมาใช้ค่าเดิม
  // ไม้ของ System Daily Trading (source "sdt" · system-daily-trading-trades.js): ยอดบาทที่โบรกตัดจริง (thb) กับสัญญาณผูกอยู่กับ
  //   จำนวน/ราคา — แก้ที่นี่ยอดบาทจะค้างค่าเก่า และหน้านั้นตรวจขายเกินที่ถือไว้ → แก้/ลบที่หน้านั้นที่เดียว · ที่นี่แสดง + นับ fifo ตามเดิม
  var SDT_HREF = "/system-daily-trading#sdtTrades";
  var SDT_REFUSE = "ไม้นี้มาจาก System Daily Trading — แก้หรือลบที่หน้า System Daily Trading — ไม่ได้ส่งอะไร";
  function isSdtTrade(x) { return !!x && x.source === "sdt"; }

  function updateTrade(id, patch, fromForm) {
    state.tradeMsg = null;
    if (state.saving) return tradeRefuse("กำลังบันทึกรายการก่อนหน้าอยู่ — รอสักครู่แล้วกดอีกครั้ง");
    var cur = liveTradeById(id);
    if (!cur) return tradeRefuse("ไม่พบไม้นี้ (อาจถูกลบไปแล้ว) — ไม่ได้ส่งอะไร");
    if (isSdtTrade(cur)) return tradeRefuse(SDT_REFUSE);
    var p = obj(patch), input = {};
    each(TRADE_KEYS, function (k) { input[k] = Object.prototype.hasOwnProperty.call(p, k) ? p[k] : cur[k]; });
    var b = buildTrade(input, cur);
    if (b.error) return tradeRefuse(b.error);
    var stamp = nowIso();
    var copy = clone(cur);
    each(TRADE_KEYS, function (k) { copy[k] = b.fields[k]; });
    E().touch(copy, stamp);
    var entries = [];
    var oldLink = cur.entryId || null, newLink = b.fields.entryId;
    if (oldLink !== newLink) {
      var a = oldLink ? relinkEntry(oldLink, id, false, stamp) : null;
      if (a) entries.push(a);
      var c = newLink ? relinkEntry(newLink, id, true, stamp) : null;
      if (c) entries.push(c);
    }
    return commitTrades([copy], entries, stamp, { verb: "แก้ไม้", symbol: b.fields.symbol, date: b.fields.date }, fromForm);
  }

  // ลบไม้ = tombstone (สเปก §5.1) · บันทึกที่ผูกไว้ไม่ถูกแตะ (fifo ไม่นับไม้ที่ลบแล้วอยู่แล้ว)
  function deleteTrade(id) {
    state.tradeConfirmDelId = null;
    state.tradeMsg = null;
    if (state.saving) return tradeRefuse("กำลังบันทึกรายการก่อนหน้าอยู่ — รอสักครู่แล้วกดอีกครั้ง");
    var cur = liveTradeById(id);
    if (!cur) return tradeRefuse("ไม่พบไม้นี้ (อาจถูกลบไปแล้ว) — ไม่ได้ส่งอะไร");
    if (isSdtTrade(cur)) return tradeRefuse(SDT_REFUSE);
    var stamp = nowIso();
    var tomb = E().tombstone(clone(cur), stamp);
    if (!tomb) return tradeRefuse("ลบไม่ได้ — ข้อมูลไม้นี้อ่านไม่ได้ ยังไม่ได้ส่ง");
    if (state.tradeEditId === id) resetTradeForm();
    return commitTrades([tomb], [], stamp, { verb: "ลบไม้", symbol: E().canonicalSymbol(cur.symbol) || String(cur.symbol || ""), date: String(cur.date || "") }, false);
  }

  function startTradeEdit(id) {
    var D = E();
    var cur = liveTradeById(id);
    if (!cur || state.locked || isSdtTrade(cur)) return;
    function str(v) { return v == null ? "" : String(v); }
    state.tradeForm = {
      date: str(cur.date), symbol: D.canonicalSymbol(cur.symbol) || str(cur.symbol), side: str(cur.side),
      qty: str(cur.qty), price: str(cur.price), fee: str(cur.fee),
      currency: (cur.currency === "THB" || cur.currency === "USD") ? cur.currency : "",
      note: typeof cur.note === "string" ? cur.note : "", entryId: typeof cur.entryId === "string" ? cur.entryId : ""
    };
    state.tradeEditId = id;
    state.tradeMsg = null;
    state.tradeConfirmDelId = null;
    writeTradeFormToDom();
    tradeFormFromState = true;
    render();
    var box = field("djTradeForm");
    if (box && typeof box.scrollIntoView === "function") { try { box.scrollIntoView({ block: "nearest" }); } catch (e) { /* ไม่เป็นไร */ } }
  }
  function cancelTradeEdit() {
    state.tradeMsg = null;
    resetTradeForm();
  }

  // ล็อกความเป็นส่วนตัวระหว่างแก้ไม้ → ยกเลิกการแก้ (ฟอร์มมีจำนวน/ค่าธรรมเนียมของไม้เดิมเติมไว้)
  function onPrivacyChanged() {
    if (privacyLocked() && state.tradeEditId) cancelTradeEdit();
    render();
  }

  // ---- render ----
  function tradeCmp(a, b) {
    var ad = String(a.date || ""), bd = String(b.date || "");
    if (ad !== bd) return ad < bd ? 1 : -1;
    var ac = String(a.createdAt || ""), bc = String(b.createdAt || "");
    if (ac !== bc) return ac < bc ? 1 : -1;
    var ai = String(a.id), bi = String(b.id);
    return ai < bi ? -1 : (ai > bi ? 1 : 0);
  }

  function lastPriceCell(o) {
    if (isNum(o.lastClose)) {
      return unitPrice(o.lastClose, o.priceCurrency) + '<span class="dj-cell-s">' + esc(o.lastDate || "—") + "</span>" +
        (o.lastBarClosed === false ? '<span class="dj-cell-s"><span class="dj-pill is-warn">แท่งยังไม่ปิด</span></span>' : "");
    }
    if (state.priceErrBySymbol[o.symbol]) return '<span class="dj-cell-bad">ดึงราคาไม่สำเร็จ</span>';
    if (state.outcomesLoading) return '<span class="dj-muted">กำลังดึงราคา…</span>';
    return '<span class="dj-muted">ไม่มีราคา</span>';
  }

  function openRowHtml(o) {
    var fl = o.floating;
    var flCell;
    if (state.locked) flCell = "XXX";
    else if (isNum(fl)) flCell = moneySigned(fl, o.currency, true) + (isNum(o.floatingPct) ? '<span class="dj-cell-s">' + esc(fmtPct(o.floatingPct, 1)) + "</span>" : "");
    else if (isNum(o.lastClose)) flCell = '<span class="dj-muted">สกุลไม่ตรง</span>';
    else flCell = '<span class="dj-muted">—</span>';
    return '<tr class="dj-trow" data-dj-open-row="' + esc(o.symbol) + '">' +
      '<td><span class="dj-sym">' + esc(o.symbol) + '</span><span class="dj-cell-s">' + esc(o.currency) + "</span></td>" +
      '<td class="dj-num dj-qty">' + esc(personal(fmtQty(o.qty))) + "</td>" +
      '<td class="dj-num">' + esc(unitPrice(o.avgCost, o.currency)) + "</td>" +
      '<td class="dj-num">' + lastPriceCell(o) + "</td>" +
      '<td class="dj-num">' + esc(money(o.cost, o.currency, true)) + "</td>" +
      '<td class="dj-num' + pnlCls(fl) + '">' + flCell + "</td></tr>";
  }

  function totalsHtml(res) {
    var keys = [], k;
    for (k in res.totals) if (Object.prototype.hasOwnProperty.call(res.totals, k)) keys.push(k);
    if (!keys.length) return "";
    keys.sort();
    var openCcy = {};
    each(res.open, function (o) { openCcy[o.currency] = 1; });
    var h = '<div class="dj-ttotals">';
    each(keys, function (c) {
      var tt = res.totals[c];
      var fl = "";
      if (openCcy[c]) {
        fl = '<span class="dj-ttotal-i"><span>กำไรลอยตัว (ไม้เปิดอยู่)</span>' +
          (tt.floating === null && !state.locked
            ? '<span class="dj-muted">ยังไม่รู้ — ขาดราคาบางตัว</span>'
            : '<b class="dj-ttotal-v' + pnlCls(tt.floating) + '">' + esc(moneySigned(tt.floating, c, true)) + "</b>") + "</span>";
      }
      h += '<div class="dj-ttotal"><span class="dj-ttotal-c">รวม ' + esc(c) + " · ไม่แปลงสกุล</span>" +
        '<span class="dj-ttotal-i"><span>กำไร/ขาดทุนที่รับรู้</span><b class="dj-ttotal-v' + pnlCls(tt.realized) + '">' +
        esc(moneySigned(tt.realized, c, true)) + "</b></span>" + fl + "</div>";
    });
    return h + "</div>";
  }

  function tradesTopHtml(trades, res) {
    var out = "";
    if (!state.serverLoaded) {
      out += '<p class="dj-note">เฉพาะไม้ในร่างของเครื่องนี้ — ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีไม้อะไรบ้าง</p>';
    }
    if (!res) return out + '<div class="dj-out-msg is-bad"><span><strong>คิดกำไร/ขาดทุนไม่สำเร็จ</strong> — ลองรีเฟรชหน้า</span></div>';
    if (res.warnings.length) {
      out += '<div class="dj-twarns" role="status">';
      each(res.warnings, function (w) { out += '<p class="dj-warn">' + esc(w) + "</p>"; });
      out += "</div>";
    }
    if (!trades.length) {
      return out + '<p class="dj-placeholder">ยังไม่มีไม้จริง — เพิ่มไม้ที่ซื้อหรือขายไปแล้วจริงด้านล่าง ระบบจับคู่ไม้ขายกับไม้ซื้อที่เก่าสุดก่อน (FIFO) แล้วคิดกำไร/ขาดทุนให้</p>';
    }
    out += '<h3 class="dj-sub-h">ไม้เปิดอยู่ <span class="dj-sub-n">' + res.open.length + " สัญลักษณ์</span></h3>";
    if (!res.open.length) {
      out += '<p class="dj-placeholder">ไม่มีไม้เปิดอยู่ — ขายครบทุกตัวที่บันทึกซื้อไว้แล้ว</p>';
    } else {
      out += '<div class="dj-table-wrap"><table class="dj-table dj-open-table"><thead><tr>' +
        '<th scope="col">สัญลักษณ์</th><th scope="col" class="dj-num">จำนวน</th><th scope="col" class="dj-num">ต้นทุนเฉลี่ย</th>' +
        '<th scope="col" class="dj-num">ราคาปิดล่าสุด</th><th scope="col" class="dj-num">มูลค่าทุน</th><th scope="col" class="dj-num">กำไรลอยตัว</th>' +
        "</tr></thead><tbody>";
      each(res.open, function (o) { out += openRowHtml(o); });
      out += "</tbody></table></div>";
    }
    return out + totalsHtml(res);
  }

  function linkedCell(x) {
    var D = E();
    if (typeof x.entryId !== "string" || x.entryId === "") return '<span class="dj-muted">—</span>';
    var en = liveEntryById(x.entryId);
    if (!en) return '<span class="dj-muted">บันทึกถูกลบ</span>';
    return esc(String(en.date || "") + " · " + (thaiOf(D.ACTIONS, obj(en.action).kind) || "—"));
  }

  function tradeActions(x, sym) {
    var id = esc(x.id);
    var label = esc(sym + " " + (x.date || ""));
    // ไม้ของ System Daily Trading: แก้/ลบที่หน้านั้นที่เดียว (มียอดบาทจริง + สัญญาณผูกอยู่ · ลบไม้ซื้อที่ไม้ขายยืนอยู่ไม่ได้)
    if (isSdtTrade(x)) {
      return '<div class="dj-trow-acts"><a class="dj-btn gc-btn gc-btn-ghost dj-sdt-link" href="' + SDT_HREF + '" aria-label="แก้ไม้ ' + label + ' ที่หน้า System Daily Trading">แก้ที่หน้า System Daily Trading</a></div>';
    }
    if (state.tradeConfirmDelId === x.id) {
      return '<div class="dj-tconfirm" role="alert"><span>ลบไม้นี้?</span>' +
        '<button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-trade-del-cancel="' + id + '">ยกเลิก</button>' +
        '<button type="button" class="dj-btn dj-btn-danger gc-btn gc-btn-ghost" data-dj-trade-del-confirm="' + id + '">ยืนยันลบ</button></div>';
    }
    return '<div class="dj-trow-acts">' +
      (state.locked ? "" : '<button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-trade-edit="' + id + '" aria-label="แก้ไม้ ' + label + '">แก้</button>') +
      '<button type="button" class="dj-btn dj-btn-quiet gc-btn gc-btn-ghost" data-dj-trade-del="' + id + '" aria-label="ลบไม้ ' + label + '">ลบ</button></div>';
  }

  function tradesListHtml(trades, res) {
    var D = E();
    if (!trades.length) return "";
    var realizedBy = {};
    if (res) each(res.realized, function (r) { realizedBy[r.tradeId] = r; });
    var rows = "";
    each(trades.slice().sort(tradeCmp), function (x) {
      var sym = D.canonicalSymbol(x.symbol) || String(x.symbol || "");
      var ccy = (x.currency === "THB" || x.currency === "USD") ? x.currency : D.currencyOf(sym);
      var r = realizedBy[x.id];
      var rCell, rCls = "";
      if (x.side === "sell") {
        if (r) {
          rCls = pnlCls(r.pnl);
          rCell = esc(moneySigned(r.pnl, r.currency, true)) +
            (isNum(r.pnlPct) ? '<span class="dj-cell-s">' + esc(personal(fmtPct(r.pnlPct, 1))) + "</span>" : "") +
            (r.oversell ? '<span class="dj-cell-s"><span class="dj-pill is-warn">ขายเกิน</span></span>' : "");
        } else {
          rCell = '<span class="dj-pill is-warn">ไม่นำมาคิด</span>';
        }
      } else {
        rCell = '<span class="dj-muted">—</span>';
      }
      var note = typeof x.note === "string" ? trimStr(x.note) : "";
      rows += '<tr class="dj-trow' + (state.tradeEditId === x.id ? " is-editing" : "") + '" data-dj-trade="' + esc(x.id) + '">' +
        '<td><span class="dj-cell-date">' + esc(x.date || "—") + "</span></td>" +
        '<td><span class="dj-sym">' + esc(sym) + "</span>" + (isSdtTrade(x) ? ' <span class="dj-sdt-chip" data-hue="blue">System Trading</span>' : "") +
          (note ? '<span class="dj-cell-s dj-cell-note">' + esc(note) + "</span>" : "") + "</td>" +
        "<td>" + esc(thaiOf(D.ACTIONS, x.side) || "—") + "</td>" +
        '<td class="dj-num dj-qty">' + esc(personal(fmtQty(numIn(x.qty)))) + "</td>" +
        '<td class="dj-num">' + esc(unitPrice(numIn(x.price), ccy)) + "</td>" +
        '<td class="dj-num">' + esc(money(numIn(x.fee) === null ? 0 : numIn(x.fee), ccy, true)) + "</td>" +
        '<td class="dj-num' + rCls + '">' + rCell + "</td>" +
        "<td>" + linkedCell(x) + "</td>" +
        "<td>" + tradeActions(x, sym) + "</td></tr>";
    });
    return '<h3 class="dj-sub-h">ไม้ทั้งหมด <span class="dj-sub-n">' + trades.length + " ไม้ · ใหม่ → เก่า</span></h3>" +
      '<div class="dj-table-wrap"><table class="dj-table dj-trades-table"><thead><tr>' +
      '<th scope="col">วันที่</th><th scope="col">สัญลักษณ์</th><th scope="col">ซื้อ/ขาย</th><th scope="col" class="dj-num">จำนวน</th>' +
      '<th scope="col" class="dj-num">ราคาต่อหน่วย</th><th scope="col" class="dj-num">ค่าธรรมเนียม</th><th scope="col" class="dj-num">กำไรที่รับรู้</th>' +
      '<th scope="col">ผูกกับบันทึก</th><th scope="col"><span class="dj-sr">จัดการ</span></th>' +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>";
  }

  function tselect(id, options, cur, emptyLabel) {
    var h = '<select id="' + id + '" class="dj-select gc-field">' +
      (emptyLabel !== null ? '<option value=""' + (cur === "" ? " selected" : "") + ">" + esc(emptyLabel) + "</option>" : "");
    each(options, function (o) {
      h += '<option value="' + esc(o.value) + '"' + (String(cur) === String(o.value) ? " selected" : "") + ">" + esc(o.label) + "</option>";
    });
    return h + "</select>";
  }
  function tradeMsgHtml() {
    return state.tradeMsg ? '<div class="dj-form-msg" role="alert">' + esc(state.tradeMsg) + "</div>" : "";
  }
  function tradeStatusInner() {
    var lt = state.lastTrade, s = state.syncState;
    if (!lt || (s !== "saving" && s !== "saved" && s !== "draft" && s !== "error")) return "";
    return syncPill() + '<span class="dj-sync-note">' + esc(lt.verb + " " + lt.symbol + " · " + lt.date) + "</span>";
  }

  function tradeFormHtml() {
    var D = E();
    var f = state.tradeForm;
    var today = todayYmd();
    var editing = state.tradeEditId ? liveTradeById(state.tradeEditId) : null;
    var sideOpts = [], entOpts = [], seen = {};
    each(["buy", "sell"], function (k) { sideOpts.push({ value: k, label: thaiOf(D.ACTIONS, k) }); });
    var curOpts = [{ value: "THB", label: "THB" }, { value: "USD", label: "USD" }];
    if (state.doc) {
      each(userEntries(state.doc).slice().sort(entryCmp), function (e) {
        if (typeof e.id !== "string" || seen[e.id]) return;
        seen[e.id] = 1;
        entOpts.push({ value: e.id, label: String(e.date || "") + " · " + (D.canonicalSymbol(e.symbol) || "—") + " · " + (thaiOf(D.ACTIONS, obj(e.action).kind) || "—") });
      });
    }
    if (f.entryId && !seen[f.entryId]) entOpts.push({ value: f.entryId, label: "บันทึกที่ถูกลบแล้ว" });
    var title = editing
      ? "แก้ไม้ " + (D.canonicalSymbol(editing.symbol) || "") + " · " + String(editing.date || "")
      : "เพิ่มไม้ที่ซื้อหรือขายจริง";
    var btns = editing
      ? '<button type="button" id="djTSubmit" class="dj-btn dj-btn-primary gc-btn" data-dj-trade-update="' + esc(editing.id) + '"' + (state.saving ? " disabled" : "") + ">บันทึกการแก้ไข</button>" +
        '<button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-trade-edit-cancel="1">ยกเลิกการแก้</button>'
      : '<button type="button" id="djTSubmit" class="dj-btn dj-btn-primary gc-btn" data-dj-trade-add="1"' + (state.saving ? " disabled" : "") + ">เพิ่มไม้</button>";
    return '<div id="djTradeForm" class="dj-tform' + (editing ? " is-editing" : "") + '">' +
      '<div class="dj-tform-head"><h3 class="dj-sub-h">' + esc(title) + "</h3>" +
      '<span class="dj-field-h">ไม้ที่ทำไปแล้วจริงตามที่โบรกเกอร์แจ้ง · แก้หรือลบได้ภายหลัง</span></div>' +
      '<div class="dj-tform-grid">' +
      fieldBox("djTDate", "วันที่", '<input id="djTDate" class="dj-input gc-field" type="date" value="' + esc(f.date || today) + '" max="' + esc(today) + '">', "") +
      fieldBox("djTSymbol", "สัญลักษณ์",
        '<input id="djTSymbol" class="dj-input gc-field" list="djSymbols" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="เช่น NVDA · PTT.BK · BTC" value="' + esc(f.symbol) + '">',
        "หุ้นไทยลงท้าย .BK") +
      fieldBox("djTSide", "ซื้อหรือขาย", tselect("djTSide", sideOpts, f.side, "— เลือก —"), "") +
      fieldBox("djTQty", "จำนวน", '<input id="djTQty" class="dj-input is-num gc-field" type="text" inputmode="decimal" autocomplete="off" value="' + esc(f.qty) + '">', "ใส่ทศนิยมได้ เช่น เศษของบิตคอยน์") +
      fieldBox("djTPrice", "ราคาต่อหน่วย", '<input id="djTPrice" class="dj-input is-num gc-field" type="text" inputmode="decimal" autocomplete="off" value="' + esc(f.price) + '">', "") +
      fieldBox("djTFee", "ค่าธรรมเนียม", '<input id="djTFee" class="dj-input is-num gc-field" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="' + esc(f.fee) + '">', "รวมภาษี · ว่าง = 0") +
      fieldBox("djTCurrency", "สกุลเงิน", tselect("djTCurrency", curOpts, f.currency, "ตามตลาดของสัญลักษณ์"), ".BK = THB · อื่น ๆ = USD") +
      fieldBox("djTEntry", "ผูกกับบันทึก <span class=\"dj-field-h\">(ไม่บังคับ)</span>", tselect("djTEntry", entOpts, f.entryId, "ไม่ผูก"), "", "dj-tform-entry") +
      fieldBox("djTNote", "หมายเหตุ <span class=\"dj-field-h\">(ไม่บังคับ)</span>", '<input id="djTNote" class="dj-input gc-field" type="text" autocomplete="off" value="' + esc(f.note) + '">', "", "dj-field-wide") +
      "</div>" +
      '<div id="djTFormMsgBox">' + tradeMsgHtml() + "</div>" +
      '<div class="dj-actions dj-tform-actions">' + btns +
      '<span id="djTStatus" class="dj-save-status">' + tradeStatusInner() + "</span></div>" +
      "</div>";
  }

  // ส่วนของ djTrades ที่ขึ้นกับข้อมูล (ไม่รวมฟอร์ม) — null = ยังไม่มีเอกสาร
  function tradeParts() {
    var D = E();
    if (!state.doc) return null;
    var trades = D.liveTrades(state.doc);
    var res = null;
    try { res = D.fifo(trades, lastCloses()); } catch (e) { logError("คิดไม้จริง", e); res = null; }
    return { trades: trades, res: res, top: tradesTopHtml(trades, res), list: tradesListHtml(trades, res) };
  }

  function renderTrades() {
    var title = "ไม้จริง";
    var look = { ico: "arrows", hue: "sky", cls: GLASS_SECTION };
    if (state.tradeEditId && !liveTradeById(state.tradeEditId)) state.tradeEditId = null;   // ไม้ที่แก้อยู่ถูกลบจากที่อื่น
    var parts = tradeParts();
    if (!parts) {
      var why = state.loading ? "กำลังโหลดไม้จริง…" : "ยังโหลดบันทึกจากเซิร์ฟเวอร์ไม่ได้ — ดูสถานะที่ด้านบนของหน้า";
      return block("djTrades", title, "", '<p class="dj-placeholder">' + esc(why) + "</p>" + tradeFormHtml(), look);
    }
    var sub = '<span class="dj-block-note">ซื้อขายจริง · จับคู่ FIFO · กำไร/ขาดทุนแยกสกุล</span>';
    return block("djTrades", title, sub,
      '<div id="djTradesTop">' + parts.top + "</div>" + tradeFormHtml() + '<div id="djTradesList">' + parts.list + "</div>", look);
  }

  // ---------------- สถิติ (สเปก §5.6 · §7 ข้อ 6) ----------------
  // ตัวเลขทุกตัวมาจาก stats() ของเอนจิน — หน้าแค่หารเป็น % ตอนแสดง: ผลดี = goodN / scoredN · คาดถูก = rightN / judgedN
  // กลุ่มที่ enough === false แสดงแค่จำนวน + "ยังน้อยเกินสรุป" (ไม่มีสัดส่วน/เฉลี่ย) · คาดถูกใช้ประตู predEnough ของมันเอง
  var THIN_TEXT = "ยังน้อยเกินสรุป";
  function shareText(a, b) { return fmtNum(a * 100 / b, 0) + "%"; }
  function ratioCell(col, a, b) {
    return '<td class="dj-num" data-col="' + col + '">' + esc(shareText(a, b)) + '<span class="dj-cell-s">' + esc(a + " จาก " + b) + "</span></td>";
  }
  function thinCell(col, span, n, what) {
    return "<td" + (span > 1 ? ' colspan="' + span + '"' : "") + ' data-col="' + col + '"><span class="dj-thin">' + THIN_TEXT + "</span>" +
      '<span class="dj-cell-s">' + esc(what + " " + n + " รายการ") + "</span></td>";
  }
  function groupRow(key, labelHtml, S) {
    var h = '<tr data-dj-stat="' + esc(key) + '"><th scope="row">' + labelHtml + "</th>" +
      '<td class="dj-num" data-col="n">' + esc(String(S.n)) + "</td>";
    if (S.enough === true && S.scoredN > 0 && isNum(S.avgPct)) {
      var shown = Number(S.avgPct.toFixed(1));
      var cls = shown > 0 ? " dj-up" : (shown < 0 ? " dj-down" : "");
      h += ratioCell("good", S.goodN, S.scoredN) + '<td class="dj-num' + cls + '" data-col="avg">' + esc(fmtPct(S.avgPct, 1)) + "</td>";
    } else {
      h += thinCell("good", 2, S.scoredN, "ครบกำหนด");
    }
    h += (S.predEnough === true && S.judgedN > 0) ? ratioCell("right", S.rightN, S.judgedN) : thinCell("right", 1, S.judgedN, "ตัดสินได้");
    return h + "</tr>";
  }
  function groupTable(rows) {
    return '<div class="dj-table-wrap"><table class="dj-table dj-stats-table"><thead><tr>' +
      '<th scope="col">กลุ่ม</th><th scope="col" class="dj-num">บันทึก</th><th scope="col" class="dj-num">ผลดี</th>' +
      '<th scope="col" class="dj-num">เฉลี่ยในทิศที่ทำ</th><th scope="col" class="dj-num">คาดถูก</th>' +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>";
  }
  function predTable(bp) {
    var D = E();
    var enough = bp.enough === true && bp.judged > 0;
    function row(key, label, n, withShare) {
      var share = withShare && enough ? shareText(n, bp.judged) : "—";
      return '<tr data-dj-stat="pred:' + key + '"><th scope="row">' + label + "</th>" +
        '<td class="dj-num" data-col="n">' + esc(String(n)) + '</td><td class="dj-num" data-col="share">' + esc(share) + "</td></tr>";
    }
    return (enough ? "" : '<p class="dj-stats-note"><span class="dj-thin">' + THIN_TEXT + "</span> — ตัดสินได้ " + esc(bp.judged) +
        " รายการ ต้องมีอย่างน้อย " + esc(D.MIN_STAT_N) + " จึงแสดงสัดส่วน</p>") +
      '<div class="dj-table-wrap"><table class="dj-table dj-stats-table"><thead><tr>' +
      '<th scope="col">ผลที่ช่วงที่คาด</th><th scope="col" class="dj-num">จำนวน</th><th scope="col" class="dj-num">สัดส่วน</th>' +
      "</tr></thead><tbody>" +
      row("right", "คาดถูก", bp.right, true) +
      row("wrong", "คาดผิด", bp.wrong, true) +
      row("flat", "ทรงตัว <span class=\"dj-cell-s\">" + esc(flatNote()) + " ไม่นับว่าถูกหรือผิด</span>", bp.flat, true) +
      row("judged", "<b>รวมที่ตัดสินได้</b>", bp.judged, false) +
      row("unjudged", "คาดว่าไม่แน่ใจ <span class=\"dj-cell-s\">ไม่ตัดสิน</span>", bp.unjudged, false) +
      "</tbody></table></div>";
  }

  // การ์ดของสถิติแต่ละกลุ่ม: ไอคอนสี + หัวข้อ (+ คำอธิบายสั้น) + ตาราง
  function statCard(hue, ico, title, note, inner) {
    return '<div class="dj-stat-card" data-hue="' + hue + '"><div class="dj-stat-head"><span class="dj-ico">' + icon(ico) + "</span>" +
      '<h3 class="dj-sub-h">' + esc(title) + (note ? ' <span class="dj-sub-n">' + esc(note) + "</span>" : "") + "</h3></div>" + inner + "</div>";
  }
  function feelLabel(key) {
    var lk = feelLook(key);
    return '<span class="dj-feel" data-hue="' + lk.hue + '">' + icon(lk.ico) + "</span>" + esc(thaiOf(E().FEELINGS, key) || key);
  }

  function renderStats() {
    var D = E();
    var title = "สถิติ";
    var look = { ico: "pie", hue: "violet", cls: GLASS_SECTION };
    var known = state.serverLoaded && !!state.doc;
    if (!known) {
      var why = state.loading ? "กำลังโหลดบันทึก…" : "ยังโหลดบันทึกจากเซิร์ฟเวอร์ไม่ได้ — ดูสถานะที่ด้านบนของหน้า";
      return block("djStats", title, "", '<p class="dj-placeholder">' + esc(why) + "</p>", look);
    }
    var liveN = userEntries(state.doc).length;
    if (!liveN) {
      return block("djStats", title, "", '<p class="dj-placeholder">ยังไม่มีบันทึก — สถิติจะขึ้นเมื่อบันทึกครบกำหนดตามช่วงที่คาดไว้</p>', look);
    }
    var st = statsNow();
    if (!st) return block("djStats", title, "", '<div class="dj-out-msg is-bad"><span><strong>คิดสถิติไม่สำเร็จ</strong> — ลองรีเฟรชหน้า</span></div>', look);
    var sub = '<span class="dj-block-note">นับเฉพาะบันทึกที่ครบกำหนดตามช่วงที่คาดไว้แล้ว</span>';
    var body = '<p class="dj-stats-note">กลุ่มที่ครบกำหนดน้อยกว่า ' + esc(D.MIN_STAT_N) + " รายการ แสดงแค่จำนวน พร้อมคำว่า “" + THIN_TEXT + "”" +
      " · ผลดี = ซื้อแล้วราคาขึ้น หรือขายแล้วราคาลง เกิน ±" + esc(pctText(D.FLAT_BAND_PCT)) +
      " · เฉลี่ยในทิศที่ทำ: ขายแล้วราคาลงนับเป็นบวก</p>";
    if (state.outcomesLoading) body += '<p class="dj-stats-note" role="status">กำลังดึงราคา… ตัวเลขอาจยังไม่ครบ</p>';

    var bc = st.byCompliance, pr = bc["per-rule"], ag = bc.against;
    if (pr.enough === true && ag.enough === true && pr.scoredN > 0 && ag.scoredN > 0) {
      body += '<p class="dj-insight">ผลของการซื้อ/ขายที่ครบกำหนด: <b>ตามกฎ ดี ' + esc(shareText(pr.goodN, pr.scoredN)) + "</b> (" +
        esc(pr.goodN + " จาก " + pr.scoredN) + ") · <b>แหกกฎ ดี " + esc(shareText(ag.goodN, ag.scoredN)) + "</b> (" +
        esc(ag.goodN + " จาก " + ag.scoredN) + ")</p>";
    }
    body += statCard("green", "scale", "ตามกฎ vs แหกกฎ", "",
      groupTable(groupRow("comp:per-rule", pill(VERDICT_VIEW["per-rule"].cls, VERDICT_VIEW["per-rule"].text), pr) +
        groupRow("comp:against", pill(VERDICT_VIEW.against.cls, VERDICT_VIEW.against.text), ag)));

    var feelRows = "", k;
    for (k in st.byFeeling) {
      if (!Object.prototype.hasOwnProperty.call(st.byFeeling, k)) continue;
      var F = st.byFeeling[k];
      if (!F || !(F.n > 0)) continue;
      feelRows += groupRow("feel:" + k, feelLabel(k), F);
    }
    body += statCard("orange", "smile", "ตามอารมณ์ตอนตัดสินใจ", "บันทึกหนึ่งนับในทุกอารมณ์ที่ติ๊ก",
      feelRows ? groupTable(feelRows) : '<p class="dj-placeholder">ยังไม่มีบันทึกที่เลือกอารมณ์</p>');
    body += statCard("pink", "target", "ตามที่คาดไว้", "", predTable(st.byPrediction));
    return block("djStats", title, sub, body, look);
  }

  // ---------------- บันทึกใหม่: ฟอร์ม ----------------
  function horizonLabel(days) {
    if (days % 30 === 0) return (days / 30) + " เดือน";
    if (days % 7 === 0) return (days / 7) + " สัปดาห์";
    return days + " วัน";
  }
  // ใช้กับ 3 ช่องที่ต้องเลือกก่อนบันทึก (คาดว่า · ภายใน · ทำอะไร) จึงประกาศ aria-required ด้วย
  function selectHtml(id, name, options, cur, label) {
    var h = '<select id="' + id + '" class="dj-select gc-field" data-dj-field="' + name + '" aria-label="' + esc(label) + '" aria-required="true">' +
      '<option value=""' + (cur === "" || cur == null ? " selected" : "") + ">— เลือก —</option>";
    each(options, function (o) {
      h += '<option value="' + esc(o.value) + '"' + (String(cur) === String(o.value) ? " selected" : "") + ">" + esc(o.label) + "</option>";
    });
    return h + "</select>";
  }
  function fieldBox(forId, label, control, hint, extraCls) {
    return '<div class="dj-field' + (extraCls ? " " + extraCls : "") + '">' +
      (forId ? '<label class="dj-field-l" for="' + forId + '">' + label + "</label>" : '<span class="dj-field-l">' + label + "</span>") +
      control + (hint ? '<span class="dj-field-h">' + hint + "</span>" : "") + "</div>";
  }

  function symbolOptions() {
    var D = E(), held = {}, out = "";
    each(state.holdings, function (h) { var c = D.canonicalSymbol(h.canonicalSymbol); if (c) held[c] = 1; });
    each(state.symbols, function (s) { out += '<option value="' + esc(s) + '">' + (held[s] ? "ในพอร์ต" : "เคยบันทึก") + "</option>"; });
    return out;
  }
  function previewLoading() { return !!(state.preview && state.preview.status === "loading"); }
  function previewLabel() { return previewLoading() ? "กำลังดึงราคา…" : "ดูว่ากฎบอกอะไร"; }
  function previewInner() { return icon("activity") + "<span>" + esc(previewLabel()) + "</span>"; }
  function formMsgHtml() {
    return state.formError ? '<div id="djFormMsg" class="dj-form-msg" role="alert">' + esc(state.formError) + "</div>" : "";
  }
  function feelId(key) { return "djFeel_" + key; }

  function renderNew() {
    var D = E();
    var f = state.form;
    var today = todayYmd();
    var dl = '<datalist id="djSymbols">' + symbolOptions() + "</datalist>";

    // ชิปอารมณ์: สี/ไอคอนตาม data-hue (คลาสคงเป็น "dj-chip" / "dj-chip is-on" — syncFormChrome ตั้งคลาสใหม่ทั้งก้อน)
    var chips = "";
    each(D.FEELINGS, function (x) {
      var on = f.feelings.indexOf(x.key) >= 0;
      var lk = feelLook(x.key);
      chips += '<button type="button" class="dj-chip' + (on ? " is-on" : "") + '" aria-pressed="' + (on ? "true" : "false") +
        '" data-dj-feel="' + esc(x.key) + '" data-hue="' + lk.hue + '" id="' + esc(feelId(x.key)) + '">' + icon(lk.ico) + esc(x.thai) + "</button>";
    });
    var dirOpts = [], hzOpts = [], actOpts = [];
    each(D.DIRECTIONS, function (x) { dirOpts.push({ value: x.key, label: x.thai }); });
    each(D.HORIZONS, function (h) { hzOpts.push({ value: h, label: horizonLabel(h) }); });
    each(D.ACTIONS, function (x) { actOpts.push({ value: x.key, label: x.thai }); });
    var tradeOk = isTradeAction(f.action);
    var curOpts = '<option value=""' + (f.currency === "" ? " selected" : "") + ">ตามตลาดของสัญลักษณ์</option>" +
      '<option value="THB"' + (f.currency === "THB" ? " selected" : "") + ">THB</option>" +
      '<option value="USD"' + (f.currency === "USD" ? " selected" : "") + ">USD</option>";

    // ช่องที่ต้องมีก่อนบันทึก: สัญลักษณ์ · วันที่ (ใช้ดูกฎ) · คาดว่า · ภายใน · ทำอะไร (save() ปฏิเสธถ้าไม่มี)
    var req = '<span class="dj-req" aria-hidden="true">*</span>';
    // ขั้นมีลำดับจริง: กรอก → ดูว่ากฎบอกอะไร → บันทึก (ปุ่มบันทึกเปิดหลังดูกฎ)
    function step(n, hue, title, hint, body) {
      return '<div class="dj-step" data-hue="' + hue + '"><div class="dj-step-head"><span class="dj-step-n" aria-hidden="true">' + n + "</span>" +
        '<h3 class="dj-step-t" id="djStep' + n + 'T"><span class="dj-sr">ขั้นที่ ' + n + " · </span>" + title + "</h3>" +
        (hint ? '<span class="dj-step-h">' + hint + "</span>" : "") + "</div>" +
        '<div class="dj-step-body">' + body + "</div></div>";
    }
    var form =
      '<div class="dj-steps">' +
      step(1, "blue", "ข้อมูลพื้นฐาน", "",
        '<div class="dj-form-grid">' +
        fieldBox("djSymbol", "สัญลักษณ์" + req,
          '<input id="djSymbol" class="dj-input gc-field" list="djSymbols" data-dj-field="symbol" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-required="true" placeholder="เช่น NVDA · PTT.BK · BTC" value="' + esc(f.symbol) + '">' + dl,
          "หุ้นไทยลงท้าย .BK") +
        fieldBox("djDate", "วันที่ตัดสินใจ" + req,
          '<input id="djDate" class="dj-input gc-field" type="date" data-dj-field="date" aria-required="true" value="' + esc(f.date || today) + '" max="' + esc(today) + '">', "") +
        "</div>") +
      step(2, "green", "เห็นอะไร / ข่าวอะไร", "",
        '<div class="dj-field">' +
        '<textarea id="djEvent" class="dj-textarea gc-field" rows="3" aria-labelledby="djStep2T" placeholder="เช่น ข่าวผลประกอบการ ตลาดลงแรง เพื่อนบอกต่อ">' + esc(f.event) + "</textarea></div>" +
        fieldBox("", "ตอนนี้รู้สึก <span class=\"dj-field-h\">(เลือกได้หลายอัน)</span>",
          '<div class="dj-chips" role="group" aria-label="ตอนนี้รู้สึก">' + chips + "</div>", "", "dj-field-feel")) +
      step(3, "sky", "คาดว่าราคาจะไปทางไหน · ทำอะไร", "",
        '<div class="dj-form-grid">' +
        fieldBox("djDirection", "คาดว่าราคาจะ" + req, selectHtml("djDirection", "direction", dirOpts, f.direction, "คาดว่าราคาจะ"), "") +
        fieldBox("djHorizon", "ภายใน" + req, selectHtml("djHorizon", "horizon", hzOpts, f.horizonDays == null ? "" : f.horizonDays, "ภายใน"), "") +
        fieldBox("djAction", "ทำอะไร" + req, selectHtml("djAction", "action", actOpts, f.action, "ทำอะไร"),
          "ที่ทำจริง ไม่ใช่ที่คิดว่าจะทำ") +
        '<div class="dj-field dj-field-wide dj-field-trade">' +
        '<label id="djWithTradeWrap" class="dj-check' + (tradeOk ? "" : " dj-hidden") + '">' +
        '<input type="checkbox" id="djWithTrade" data-dj-field="withTrade"' + (f.withTrade ? " checked" : "") + ">" +
        "<span>บันทึกไม้จริงด้วย (ซื้อ/ขายไปแล้วจริง)</span></label>" +
        '<div id="djTradeFields" class="dj-trade-fields' + (f.withTrade && tradeOk ? "" : " dj-hidden") + '">' +
        fieldBox("djQty", "จำนวน", '<input id="djQty" class="dj-input is-num gc-field" type="text" inputmode="decimal" autocomplete="off" value="' + esc(f.qty) + '">', "") +
        fieldBox("djPrice", "ราคาต่อหน่วย", '<input id="djPrice" class="dj-input is-num gc-field" type="text" inputmode="decimal" autocomplete="off" value="' + esc(f.price) + '">', "") +
        fieldBox("djFee", "ค่าธรรมเนียม", '<input id="djFee" class="dj-input is-num gc-field" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="' + esc(f.fee) + '">', "") +
        fieldBox("djCurrency", "สกุลเงิน", '<select id="djCurrency" class="dj-select gc-field">' + curOpts + "</select>", "") +
        "</div></div>" +
        "</div>") +
      step(4, "amber", "แผน / หมายเหตุ <span class=\"dj-step-opt\">(ไม่บังคับ)</span>", "",
        '<div class="dj-field">' +
        '<textarea id="djPlan" class="dj-textarea is-short gc-field" rows="2" aria-labelledby="djStep4T" placeholder="เช่น ถ้าหลุดแนวรับจะทำอะไรต่อ">' + esc(f.plan) + "</textarea></div>") +
      step(5, "violet", "ดูว่ากฎบอกอะไร", "ดึงราคาปิดแล้วบอกว่า Model 8 ว่าอย่างไร — ต้องดูก่อนจึงบันทึกได้",
        '<div id="djRulePanel" class="dj-rule-panel" aria-live="polite">' + renderPanel() + "</div>") +
      "</div>" +
      '<div id="djFormMsgBox">' + formMsgHtml() + "</div>" +
      '<div class="dj-actions dj-save-row">' +
      '<button type="button" id="djSaveBtn" class="dj-btn dj-btn-primary gc-btn" data-dj-save="1"' + (canSave() ? "" : " disabled") + ">" +
      icon("save") + "<span>บันทึก</span></button>" +
      '<button type="button" id="djPreviewBtn" class="dj-btn gc-btn gc-btn-ghost" data-dj-preview="1"' + (previewLoading() ? " disabled" : "") + ">" +
      previewInner() + "</button>" +
      '<span id="djSaveStatus" class="dj-save-status">' + saveStatusInner() + "</span></div>";
    return block("djNew", "บันทึกใหม่", '<span class="dj-block-note">จดตอนที่ตัดสินใจ ก่อนรู้ผล — บันทึกแล้วแก้ไม่ได้</span>', form,
      { ico: "plus", hue: "green", cls: GLASS_SECTION });
  }

  function saveStatusInner() {
    if (!state.lastSave) return "";
    var s = state.syncState;
    if (s !== "saving" && s !== "saved" && s !== "draft" && s !== "error") return "";
    return syncPill() + '<span class="dj-sync-note">' + esc(state.lastSave.symbol + " · " + state.lastSave.date) + "</span>";
  }

  // ---------------- บันทึกใหม่: แผง Model 8 (2026-12-29 · เดิม Model 7C 2026-12-18) ----------------
  var VERDICT_VIEW = {
    "per-rule": { cls: "is-good", text: "ตามกฎ", note: "Model 8 สนับสนุนสิ่งที่ทำ" },
    against: { cls: "is-bad", text: "แหกกฎ", note: "Model 8 ไม่สนับสนุนสิ่งที่ทำ" },
    unknown: { cls: "is-muted", text: "ตัดสินไม่ได้", note: "ข้อมูลไม่พอให้ Model 8 ตัดสิน" },
    outside: { cls: "is-muted", text: "นอกรายชื่อ", note: "ไม่อยู่ในรายชื่อ Model 8 — ไม่ตัดสิน และไม่นับในสถิติ" },
    "n/a": { cls: "is-muted", text: "ไม่เกี่ยว", note: "ถือต่อ / ไม่ทำอะไร ไม่ตัดสิน แต่เก็บไว้ว่า Model 8 บอกอะไรในวันนั้น" }
  };
  // คำย่อของกติกา (สเปก §3 "The copy" · ข้อความของผู้ใช้)
  // Model 8 (2026-12-29): ตัวเลขของกติกามาจาก Model8Rules (SMA_N · QQQ_SMA_N · HALF_DAYS) — ไม่พิมพ์ซ้ำในไฟล์นี้
  function m8Const(k) { var R = window.Model8Rules; return R && typeof R[k] === "number" ? R[k] : null; }
  function m8Sma() { return "SMA" + (m8Const("SMA_N") || ""); }
  function m8Short() {
    var sma = m8Sma();
    return "ตามกฎ Model 8: ซื้อเมื่อเหนือ " + sma + " + EMA12 เหนือ EMA26 + ROC 63 วันเป็นบวก · ซื้อครึ่งไม้เมื่อ EMA12 เพิ่งตัดขึ้น EMA26 (" +
      (m8Const("HALF_DAYS") || "") + " วันแรก) และ QQQ ไม่ต่ำกว่า SMA" + (m8Const("QQQ_SMA_N") || "") + " · ขายเมื่อหลุด " + sma +
      " หรือ EMA12 ลงมาใต้ EMA26 (REDUCE 50% · ครึ่งไม้ขายหมด) · ไม่ใช่คำแนะนำการลงทุน";
  }
  var M7C_STATE_VIEW = {
    entry: { cls: "is-good", tag: "ENTRY", text: "ENTRY — ซื้อเข้ากฎ" },
    sell: { cls: "is-bad", tag: "SELL", text: "SELL — ขายทั้งหมด" },
    reduce: { cls: "is-warn", tag: "REDUCE 50%", text: "REDUCE 50% — ลดครึ่ง" },
    hold: { cls: "is-muted", tag: "HOLD", text: "HOLD — ถือต่อ ไม่ซื้อเพิ่ม" },
    outside: { cls: "is-muted", tag: "นอกรายชื่อ", text: "ไม่อยู่ในรายชื่อ Model 7C — ไม่ตัดสิน" },
    unjudged: { cls: "is-muted", tag: "ตัดสินไม่ได้", text: "ยังตัดสินไม่ได้" }
  };
  // Model 8 (2026-12-29): สถานะเดิม + ครึ่งไม้สามแบบ · บันทึก m7c ใช้ M7C_STATE_VIEW ข้างบน (คำตัดสินเดิมคงไว้)
  var M8_STATE_VIEW = {
    entry: M7C_STATE_VIEW.entry, sell: M7C_STATE_VIEW.sell, reduce: M7C_STATE_VIEW.reduce, hold: M7C_STATE_VIEW.hold,
    half: { cls: "is-good", tag: "ซื้อครึ่งไม้", text: "ซื้อครึ่งไม้ — EMA12 เพิ่งตัดขึ้น EMA26 และ QQQ ไม่ต่ำกว่าเส้นเฉลี่ย" },
    "half-hold": { cls: "is-muted", tag: "ถือครึ่งไม้", text: "ถือครึ่งไม้ — EMA12 ยังเหนือ EMA26 (เลยวันซื้อครึ่งไม้แล้ว ไม่ซื้อเพิ่ม)" },
    halfsell: { cls: "is-bad", tag: "SELL · ครึ่งไม้", text: "SELL · ครึ่งไม้ — EMA12 ลงมาใต้ EMA26 ก่อนครบ 3 ข้อ ขายที่ถือทั้งหมด" },
    outside: { cls: "is-muted", tag: "นอกรายชื่อ", text: "ไม่อยู่ในรายชื่อ Model 8 — ไม่ตัดสิน" },
    unjudged: M7C_STATE_VIEW.unjudged
  };
  function isM8(x) { return obj(x).model === E().M8_MODEL; }
  function stateViewOf(rules) { return isM8(rules) ? M8_STATE_VIEW : M7C_STATE_VIEW; }
  function modelName(x) { return obj(x).model === E().M7C_MODEL ? "Model 7C" : "Model 8"; }
  // the SMA a rule set was judged on: m8 → its own smaN (SMA225) · m7c → SMA200 (its field sma200)
  function smaName(rules) { var r = obj(rules); return isM8(r) ? "SMA" + (isNum(r.smaN) ? r.smaN : (m8Const("SMA_N") || "")) : "SMA200"; }
  function smaValue(rules) { var r = obj(rules); return isM8(r) ? r.sma : r.sma200; }

  // สีของเงื่อนไขเทียบกับสิ่งที่ทำ: สนับสนุน = เขียว · ค้าน = แดง · อื่น ๆ = เทา
  //   ขายตามกฎ: supports "sell" = แถว SMA200 · "reduce" = แถว EMA · ขายตอนยังเป็นขาขึ้น (opposes "uptrend") = แถว SMA200 + EMA
  function condCls(id, verdict) {
    var sup = arr(obj(verdict).supports), opp = arr(obj(verdict).opposes);
    if (sup.indexOf(id) >= 0 || (id === "sma" && sup.indexOf("sell") >= 0) || (id === "ema" && sup.indexOf("reduce") >= 0) || (id === "half" && sup.indexOf("halfsell") >= 0)) return "is-good";
    if (opp.indexOf(id) >= 0 || (opp.indexOf("uptrend") >= 0 && (id === "sma" || id === "ema"))) return "is-bad";
    return "is-muted";
  }
  function condText(v) { return v === true ? "✓ ผ่าน" : (v === false ? "✗ ไม่ผ่าน" : "ข้อมูลไม่พอ"); }

  function ruleRow(name, stateText, chips, hint) {
    return '<li class="dj-rule"><div class="dj-rule-name">' + name + '</div><div class="dj-rule-state">' + stateText + "</div>" +
      '<div class="dj-rule-chips">' + chips + '</div><div class="dj-rule-hint">' + hint + "</div></li>";
  }

  // เงื่อนไขของกติกาบนแท่ง as-of — ตัวเลขทุกตัวมาจาก judge8 / judge7C (ไม่คิดเอง) · 2026-12-29: ตาม model ของ rules —
  //   m8 = SMA225 + แถวครึ่งไม้ · m7c = SMA200 (สามแถวเดิม)
  function halfCell(h) {
    var x = obj(h), days = m8Const("HALF_DAYS");
    if (x.state === "open") return { text: "EMA12 ตัดขึ้น EMA26 เมื่อ " + esc(x.cross) + " · วันที่ " + esc(x.day), pill: days !== null && x.day > days ? "ถือได้ (เลยวันซื้อแล้ว)" : "✓ เข้าเงื่อนไข" };
    if (x.state === "broken") return { text: "ตัดขึ้นเมื่อ " + esc(x.cross) + " แล้ว EMA12 ลงมาใต้ EMA26 ตั้งแต่ " + esc(x.since), pill: "✗ ตัดลงแล้ว" };
    if (x.state === "graduated") return { text: "ตัดขึ้นเมื่อ " + esc(x.cross) + " แล้วครบ 3 ข้อ (เป็นการซื้อเต็มไม้)", pill: "ครบ 3 ข้อแล้ว" };
    if (x.state === "qqq-unknown") return { text: "ไม่มีราคา QQQ ของวันที่ตัดขึ้น (" + esc(x.cross) + ")", pill: "ข้อมูลไม่พอ" };
    return { text: "ไม่มีจังหวะครึ่งไม้ในตอนนี้", pill: "ไม่มี" };
  }
  function ruleRows(rules, verdict) {
    var D = E(), m8 = isM8(rules), sma = smaName(rules);
    var minBars = m8 ? (isNum(rules.smaN) ? rules.smaN : m8Const("SMA_N")) : D.MIN_SMA_BARS;
    var s1 = typeof rules.aboveSma !== "boolean" ? "ข้อมูลราคาไม่พอ (ต้องมีอย่างน้อย " + esc(minBars) + " แท่ง)" :
      "ปิด <span class=\"dj-num\">" + fmtNum(rules.close, 2) + "</span> " + (rules.aboveSma ? "เหนือ" : "ไม่เหนือ") +
      " " + sma + " <span class=\"dj-num\">" + fmtNum(smaValue(rules), 2) + "</span>";
    var s2 = typeof rules.emaUp !== "boolean" ? "ข้อมูลราคาไม่พอ" :
      "EMA12 <span class=\"dj-num\">" + fmtNum(rules.ema12, 2) + "</span> " + (rules.emaUp ? "เหนือ" : "ไม่เหนือ") +
      " EMA26 <span class=\"dj-num\">" + fmtNum(rules.ema26, 2) + "</span>";
    var s3 = typeof rules.rocUp !== "boolean" ? "ข้อมูลราคาไม่พอ" :
      "ROC 63 วัน <span class=\"dj-num\">" + esc(fmtPct(rules.roc63, 1)) + "</span>";
    var hc = m8 ? halfCell(rules.half) : null;
    return '<ul class="dj-rules">' +
      ruleRow("เหนือ " + sma, s1, pill(condCls("sma", verdict), condText(rules.aboveSma)), "ปิดไม่เกิน " + sma + " = SELL ขายทั้งหมด") +
      ruleRow("EMA12 เหนือ EMA26", s2, pill(condCls("ema", verdict), condText(rules.emaUp)), "EMA12 ลงมาไม่เกิน EMA26 ขณะยังเหนือ " + sma + " = REDUCE 50%") +
      ruleRow("ROC 63 วันเป็นบวก", s3, pill(condCls("roc", verdict), condText(rules.rocUp)), "ผ่านครบทั้ง 3 ข้อ = ENTRY ซื้อเข้ากฎ") +
      (hc ? ruleRow("ครึ่งไม้", hc.text, pill(condCls("half", verdict), hc.pill), "EMA12 เพิ่งตัดขึ้น EMA26 (" + esc(m8Const("HALF_DAYS")) + " วันแรก) และ QQQ ไม่ต่ำกว่า SMA" +
        esc(m8Const("QQQ_SMA_N")) + " = ซื้อครึ่งไม้ · ลงมาใต้ EMA26 ก่อนครบ 3 ข้อ = SELL · ครึ่งไม้ (ขายทั้งหมด)") : "") +
      "</ul>";
  }
  function stateLine(rules) {
    var views = stateViewOf(rules), sv = views[rules.state] || views.unjudged;
    var grade = rules.inList === true && typeof rules.grade === "string" && rules.grade ? '<span class="dj-muted">เกรด ' + esc(rules.grade) + "</span>" : "";
    return '<p class="dj-m7c-state"><span class="dj-entry-k">' + modelName(rules) + ' บอกว่า:</span>' + pill(sv.cls, sv.text) + grade + "</p>";
  }

  function verdictBox(verdict) {
    var v = VERDICT_VIEW[verdict.compliance] || VERDICT_VIEW["n/a"];
    var chosen = !!findKey(E().ACTIONS, state.form.action);
    var label = chosen ? v.text : "ยังไม่ได้เลือกว่าทำอะไร";
    var note = chosen ? v.note : "เลือก “ทำอะไร” แล้วระบบจะบอกว่าตามกฎหรือแหกกฎ";
    return '<div class="dj-verdict">' + pill(chosen ? v.cls : "is-muted", label) +
      '<span class="dj-why">' + esc(note) + "</span>" +
      (verdict.why ? '<span class="dj-why-detail">' + esc(verdict.why) + "</span>" : "") +
      '<span class="dj-lock-note">คำตัดสินนี้ถูกล็อกไว้ตอนกดบันทึก แก้ย้อนหลังไม่ได้</span></div>';
  }

  // หุ้นไทยที่พิมพ์ไม่มี .BK แต่มีในรายการ → ชี้ให้เห็น (สัญลักษณ์อาจไปตรงกับหุ้นต่างประเทศที่ชื่อเดียวกัน)
  function bkHint(sym) {
    if (!sym || sym.indexOf(".") >= 0) return "";
    if (state.symbols.indexOf(sym + ".BK") < 0) return "";
    return '<p class="dj-warn">หมายถึง ' + esc(sym + ".BK") + " ไหม? หุ้นไทยต้องลงท้าย .BK — ถ้าใช่ แก้สัญลักษณ์แล้วกดดูใหม่</p>";
  }

  function renderPanel() {
    var p = state.preview;
    var D = E();
    if (!p) {
      return '<p class="dj-panel-hint">ยังไม่ได้ดู — กด “ดูว่ากฎบอกอะไร” ระบบจะดึงราคาปิดแล้วบอกว่า Model 8 ว่าอย่างไร</p>' +
        '<p class="dj-panel-hint dj-m7c-short">' + esc(m8Short()) + "</p>";
    }
    var out = "";
    if (p.status !== "loading" && !previewMatchesForm()) {
      out += '<p class="dj-warn">สัญลักษณ์หรือวันที่เปลี่ยนหลังดูกฎ — กด “ดูว่ากฎบอกอะไร” อีกครั้ง (ด้านล่างเป็นผลของ ' +
        esc((p.symbol || "—") + " · " + (p.date || "—")) + ")</p>";
    }
    if (p.status === "loading") return '<p class="dj-panel-hint" role="status">กำลังดึงราคา ' + esc(p.symbol) + "…</p>";
    if (p.status === "bad-symbol") {
      return out + '<div class="dj-panel-msg is-bad">สัญลักษณ์ต้องเป็นตัวอักษรภาษาอังกฤษ เช่น PTT.BK</div>';
    }
    if (p.status === "failed") {
      return out + '<div class="dj-panel-msg is-bad"><strong>ดึงราคาไม่สำเร็จ · ' + esc(p.symbol) + "</strong>" +
        (p.error ? "<span>" + esc(p.error) + "</span>" : "") + "<span>ยังบันทึกไม่ได้ — ลองกด “ดูว่ากฎบอกอะไร” อีกครั้ง</span></div>";
    }
    var rules = rulesFor(p);
    if (p.status === "blocked") {
      if (p.blocked === "future") return out + '<div class="dj-panel-msg is-bad">วันที่บันทึกอยู่ในอนาคต — เลือกวันนี้หรือวันก่อนหน้า</div>';
      if (p.blocked === "bad-input") return out + '<div class="dj-panel-msg is-bad">วันที่ไม่ถูกต้อง — เลือกวันที่ที่มีอยู่จริงในปฏิทิน</div>';
      if (p.blocked === "no-engine") return out + '<div class="dj-panel-msg is-bad">โหลดตัวคำนวณ Model 8 ไม่สำเร็จ — รีเฟรชหน้าแล้วลองใหม่</div>';
      return out + '<div class="dj-panel-msg is-bad"><strong>ราคายังไม่มาถึงวันที่บันทึก (ล่าสุด ' + esc(rules.asOfDate || "—") + ")</strong>" +
        "<span>บันทึกไม่ได้จนกว่าราคาของวันนั้นจะมา — ถ้าราคาเก่ากว่าวันที่บันทึกเกิน " + esc(D.MAX_STALE_DAYS) + " วัน ระบบไม่ตัดสิน</span></div>";
    }
    var verdict = D.verdict8(state.form.action, rules);
    // the list unknown: the entry is written "unjudged" and judged on a later load once the list is known (final review I1)
    var listWarn = p.m7cStatus !== "unknown" ? ""
      : p.m7cSplit ? '<p class="dj-warn">ยังไม่รู้ว่าใช้รายชื่อ Model 8 ชุดไหน — ' + esc(M7C_SPLIT_TEXT) +
        " (หน้า /signals บนมือถือใช้ชุดบนเซิร์ฟเวอร์) · บันทึกได้ จะตัดสินให้เมื่อเลือกชุดแล้ว</p>"
      : '<p class="dj-warn">อ่านรายชื่อ Model 8 ไม่ได้' + (p.m7cError ? " (" + esc(p.m7cError) + ")" : "") +
        " — บันทึกได้ จะตัดสินให้เมื่ออ่านรายชื่อได้ (ตอนเปิดหน้านี้ครั้งถัดไป)</p>";
    if (p.status === "no-bars") {
      return out + '<div class="dj-panel-msg is-warn"><strong>ไม่มีราคาย้อนหลังพอ ตัดสินไม่ได้</strong>' +
        (p.notFound ? "<span>ไม่พบราคาของ " + esc(p.symbol) + " ที่แหล่งข้อมูล ถ้าพิมพ์ผิด แก้แล้วกดดูใหม่</span>" : "") +
        "<span>" + (rules.state === "outside" ? "บันทึกได้ — ไม่อยู่ในรายชื่อ Model 8 จึงไม่ตัดสินอยู่แล้ว" : "บันทึกได้ แต่คำตัดสินจะเป็น “ตัดสินไม่ได้”") +
        "</span></div>" + listWarn + bkHint(p.symbol) + verdictBox(verdict);
    }
    var headBits = '<div class="dj-panel-head"><strong>' + esc(p.symbol) + "</strong>" +
      "<span>ใช้ราคาปิด " + esc(rules.asOfDate) + ' · <span class="dj-num">' + fmtNum(rules.close, 2) + "</span></span>";
    if (rules.asOfDate && rules.asOfDate !== p.date) {
      var gap = D.daysBetween(rules.asOfDate, p.date);
      if (typeof gap === "number" && gap > 0) headBits += '<span class="dj-muted">(ก่อนวันที่บันทึก ' + gap + " วัน — วันหยุดหรือแท่งยังไม่ปิด)</span>";
    }
    if (rules.partialBarDropped) headBits += '<span class="dj-muted">แท่งวันนี้ยังไม่ปิด จึงไม่ใช้</span>';
    headBits += "</div>";
    var stale = rules.staleSource
      ? '<p class="dj-warn">ราคามาจากสำเนาบนเซิร์ฟเวอร์ (ดึงสดไม่สำเร็จ) — ตรวจวันที่ของแท่งด้านบนก่อนบันทึก</p>'
      : "";
    // 2026-12-29: QQQ could not be read and Model 8 needs it here (a cross to judge) — saved as ตัดสินไม่ได้, judged later
    var qqqWarn = rules.state === "unjudged" && rules.reason === "qqq-unknown"
      ? '<p class="dj-warn">ดึงราคา QQQ ไม่ได้ — ตัดสินครึ่งไม้ไม่ได้ · บันทึกได้ จะตัดสินให้เมื่อดึงราคา QQQ ได้ (ตอนเปิดหน้านี้ครั้งถัดไป)</p>' : "";
    return out + headBits + stale + listWarn + qqqWarn + bkHint(p.symbol) + ruleRows(rules, verdict) + stateLine(rules) + verdictBox(verdict);
  }

  // อัปเดตเฉพาะจุดเมื่อเปลี่ยนช่องในฟอร์ม (ไม่วาดทั้งหน้า → โฟกัส/คีย์บอร์ดมือถือไม่หลุด และคลิกปุ่มถัดไปไม่หาย)
  function setClass(id, cls) { var el = field(id); if (el) el.className = cls; }
  // ส่วนที่ซ่อน/แสดงและชิปความรู้สึก ให้ตรงกับ state.form (ไม่แตะค่าในช่องกรอก)
  function syncFormChrome() {
    var f = state.form;
    var tradeOk = isTradeAction(f.action);
    setClass("djWithTradeWrap", "dj-check" + (tradeOk ? "" : " dj-hidden"));
    setClass("djTradeFields", "dj-trade-fields" + (f.withTrade && tradeOk ? "" : " dj-hidden"));
    each(E().FEELINGS, function (x) {
      var el = field(feelId(x.key)), on = f.feelings.indexOf(x.key) >= 0;
      if (!el) return;
      el.className = "dj-chip" + (on ? " is-on" : "");
      if (el.setAttribute) el.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function updateFormBits() {
    readForm();
    syncFormChrome();
    var panel = field("djRulePanel");
    if (panel) panel.innerHTML = renderPanel();
    var btn = field("djSaveBtn");
    if (btn) btn.disabled = !canSave();
  }

  function toggleFeeling(key, el) {
    if (!findKey(E().FEELINGS, key)) return;
    var cur = state.form.feelings, next = [], on = cur.indexOf(key) < 0;
    each(E().FEELINGS, function (x) {
      if (x.key === key ? on : cur.indexOf(x.key) >= 0) next.push(x.key);
    });
    state.form.feelings = next;
    if (el) {
      el.className = "dj-chip" + (on ? " is-on" : "");
      if (el.setAttribute) el.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  // ---------------- วิธีคิด (ตัวเลขทุกตัวมาจากเอนจิน) ----------------
  // หาเวลาที่แท่งของวันหนึ่ง "ปิดแล้ว" จาก closedBarCutoff ของเอนจินเอง (ไม่พิมพ์ชั่วโมงซ้ำ)
  // ใช้วันพุธ เพื่อไม่ให้ติดเสาร์-อาทิตย์
  function cutoffRule(market) {
    var D = E(), base = "2026-10-21";
    var first = D.closedBarCutoff(market, base + "T00:00");
    for (var h = 1; h < 24; h++) {
      var c = D.closedBarCutoff(market, base + "T" + two(h) + ":00");
      if (c !== first) return { hour: two(h) + ":00", sameDay: c === base };
    }
    return null;
  }
  function cutoffLine(label, market) {
    var r = cutoffRule(market);
    if (!r) return "";
    return "<li>" + esc(label) + ": แท่งของวันใดใช้ได้ตั้งแต่ " + esc(r.hour) + " " +
      (r.sameDay ? "ของวันเดียวกัน" : "ของวันถัดไป") + " (เวลากรุงเทพ)</li>";
  }

  function renderMethod() {
    var D = E(), sma = m8Sma();
    var hz = [];
    each(D.HORIZONS, function (h) { hz.push("+" + h + " (" + horizonLabel(h) + ")"); });
    var body =
      '<details class="dj-method" data-dj-method="1"' + (state.methodOpen ? " open" : "") +
      '><summary>Model 8 · วิธีตัดสิน · ราคาที่ใช้ · ผลจริง · สถิติ · ไม้จริง</summary><div class="dj-method-body">' +
      "<h3>Model 8 (ระบบเทรดของคุณ · หน้า System Daily Trading)</h3>" +
      "<ul>" +
      "<li><b>ENTRY ซื้อเข้ากฎ</b> — ราคาปิดเหนือ " + sma + " และ EMA12 เหนือ EMA26 และ ROC 63 วันเป็นบวก ครบทั้ง 3 ข้อ</li>" +
      "<li><b>ซื้อครึ่งไม้</b> — EMA12 เพิ่งตัดขึ้น EMA26 (" + esc(m8Const("HALF_DAYS")) + " วันแรก) ยังไม่ครบ 3 ข้อ และวันที่ตัดขึ้น QQQ ปิดไม่ต่ำกว่า SMA" +
        esc(m8Const("QQQ_SMA_N")) + " · ครบ 3 ข้อทีหลัง = เติมเป็นเต็มไม้</li>" +
      "<li><b>SELL · ครึ่งไม้</b> — EMA12 ลงมาใต้ EMA26 ก่อนครบ 3 ข้อ ขณะราคายังเหนือ " + sma + ": ขายที่ถือทั้งหมด (ราคาไม่เกิน " + sma + " ด้วย = SELL)</li>" +
      "<li><b>SELL ขายทั้งหมด</b> — ราคาปิดไม่เกิน " + sma + "</li>" +
      "<li><b>REDUCE 50%</b> — EMA12 ลงมาไม่เกิน EMA26 ขณะราคายังเหนือ " + sma + "</li>" +
      "<li><b>HOLD</b> — เหนือ " + sma + " และ EMA12 เหนือ EMA26 แต่ ROC 63 วันยังไม่เป็นบวก: ถือต่อ ไม่ซื้อเพิ่ม</li>" +
      "<li>รายชื่อหุ้น = รายชื่อของ Model 8 วันนี้ (ค่าตั้งของเครื่องนี้หรือสำเนาบนเซิร์ฟเวอร์ ตัวที่บันทึกทีหลัง) · หุ้นนอกรายชื่อ คริปโต และกองทุน = นอกรายชื่อ ไม่ตัดสิน</li>" +
      "<li>ตัดสินหุ้นทีละตัวจากราคาปิดของมันเอง ไม่ดูเงินสดหรือช่วงน้ำหนักของพอร์ต (ไม่มีใครรู้ว่าวันนั้นถืออะไรเท่าไร)</li>" +
      "<li>บันทึกก่อนวันเปลี่ยนตัดสินด้วย Model 7C และคงคำตัดสินเดิมไว้</li>" +
      "</ul>" +
      "<h3>ตามกฎ / แหกกฎ</h3>" +
      "<ul>" +
      "<li>คิดตอนกดบันทึก แล้วล็อกไว้ แก้ย้อนหลังไม่ได้</li>" +
      "<li><b>ซื้อ</b>: ตามกฎ = Model 8 บอก ENTRY หรือซื้อครึ่งไม้ · ซื้อตอน SELL / REDUCE / HOLD / SELL · ครึ่งไม้ / ถือครึ่งไม้ = แหกกฎ</li>" +
      "<li><b>ขาย</b>: ตามกฎ = Model 8 บอก SELL / REDUCE / SELL · ครึ่งไม้ · ขายตอนยังเป็นขาขึ้น (ENTRY / HOLD / ครึ่งไม้ที่ยังถือได้) = แหกกฎ</li>" +
      "<li>ถือต่อ / ไม่ทำอะไร = ไม่ตัดสิน แต่เก็บไว้ว่า Model 8 บอกอะไรในวันนั้น</li>" +
      "<li>ราคาย้อนหลังไม่ถึง " + esc(m8Const("SMA_N")) + " แท่ง อ่านรายชื่อ Model 8 ไม่ได้ หรือไม่มีราคา QQQ ในวันที่ต้องใช้ = ตัดสินไม่ได้ (บันทึกได้ แต่ไม่นับเป็นตามกฎหรือแหกกฎ)</li>" +
      "<li>บันทึกที่ยังตัดสินไม่ได้ (ไม่รู้รายชื่อ · ไม่มีราคา QQQ) ถูกตัดสินใหม่ด้วย Model 8 จากราคาที่รู้ได้ตอนเขียนบันทึกนั้น แล้วล็อกไว้</li>" +
      "</ul>" +
      "<h3>ราคาที่ใช้</h3>" +
      "<ul>" +
      "<li>ใช้ราคาปิดรายวันของแท่งที่ปิดตลาดแล้วเท่านั้น แท่งที่ยังไม่ปิดจะไม่ถูกใช้ และหน้าจะบอกวันที่ของแท่งที่ใช้เสมอ</li>" +
      cutoffLine("หุ้นไทยและตลาดเอเชีย", "TH") +
      cutoffLine("หุ้นสหรัฐ", "US") +
      cutoffLine("คริปโต", "CRYPTO") +
      "<li>หน้า System Daily Trading นับแท่งของวันใดเมื่อถึง 00:00 UTC ของวันถัดไป หน้านี้นับเมื่อปิดตลาดตามเวลากรุงเทพ — ต่างกันได้เฉพาะในวันที่ตัดสินใจ</li>" +
      "<li>ถ้าราคาล่าสุดที่มีเก่ากว่าวันที่บันทึกเกิน " + esc(D.MAX_STALE_DAYS) + " วัน จะบันทึกไม่ได้ จนกว่าราคาจะมาถึง</li>" +
      "</ul>" +
      "<h3>ผลจริงภายหลัง</h3>" +
      "<ul>" +
      "<li>ระบบเติมราคาจริงที่ " + esc(hz.join(" / ")) + " วันปฏิทินหลังวันที่บันทึก เมื่อแท่งของวันนั้นปิดแล้ว</li>" +
      "<li>ราคาขยับไม่เกิน ±" + esc(pctText(D.FLAT_BAND_PCT)) + " นับเป็น “ทรงตัว” ทั้งเรื่องคาดถูก/คาดผิด และผลของการซื้อ/ขาย (ไม่นับว่าดีหรือไม่ดี)</li>" +
      "<li>ถ้าราคาย้อนหลังต่างจากที่บันทึกไว้เกิน " + esc(pctText(D.BASIS_TOLERANCE_PCT)) + " (เช่น แตกพาร์) จะเทียบจากชุดราคาปัจจุบันและบอกไว้ที่บันทึกนั้น</li>" +
      "</ul>" +
      "<h3>สถิติ</h3>" +
      "<ul>" +
      "<li>นับเฉพาะบันทึกที่ครบกำหนดตามช่วงที่คาดไว้ (" + esc(hz.join(" / ")) + ") และแท่งของวันนั้นปิดแล้ว · บันทึกที่ลบแล้วไม่นับ</li>" +
      "<li><b>ผลดี</b> = จำนวนที่ผลดี ÷ จำนวนการซื้อ/ขายที่ครบกำหนด · ผลดีคือซื้อแล้วราคาขึ้น หรือขายแล้วราคาลง เกิน ±" +
        esc(pctText(D.FLAT_BAND_PCT)) + " (ขยับไม่เกินนั้นคือทรงตัว ไม่นับว่าดี)</li>" +
      "<li><b>เฉลี่ยในทิศที่ทำ</b> = ค่าเฉลี่ยการเปลี่ยนแปลงของราคา โดยกลับเครื่องหมายให้การขาย (ขายแล้วราคาลงนับเป็นบวก)</li>" +
      "<li><b>คาดถูก</b> = คาดถูก ÷ (คาดถูก + คาดผิด + ทรงตัว) · คาดว่าไม่แน่ใจไม่นับ</li>" +
      "<li>อารมณ์ติ๊กได้หลายอัน บันทึกหนึ่งจึงนับในทุกอารมณ์ที่ติ๊ก</li>" +
      "<li>กลุ่มที่มีน้อยกว่า " + esc(D.MIN_STAT_N) + " รายการ แสดงแค่จำนวน พร้อมคำว่า “ยังน้อยเกินสรุป”</li>" +
      "</ul>" +
      "<h3>ไม้จริง</h3>" +
      "<ul>" +
      "<li>ไม้ขายจับคู่กับไม้ซื้อที่เก่าสุดก่อน (FIFO) · หักค่าธรรมเนียมตามสัดส่วนที่จับคู่ได้</li>" +
      "<li>กำไร/ขาดทุนแยกตามสกุลเงิน ไม่แปลงค่าเงิน · สัญลักษณ์หนึ่งใช้สกุลเดียว</li>" +
      "<li>ถ้ามีการแตกพาร์ ให้แก้จำนวน/ราคาไม้เองตามโบรกเกอร์</li>" +
      "</ul>" +
      "</div></details>";
    var disclaimer = '<p class="dj-disclaimer">หน้านี้บอกแค่ว่า Model 8 (ระบบเทรดของคุณ) พูดว่าอะไร และราคาจริงเป็นอย่างไรภายหลัง — ไม่ใช่คำแนะนำการลงทุน</p>';
    return block("djMethod", "วิธีคิด", "", body + '<div id="djBackup" class="dj-backup">' + backupInner() + "</div>" + disclaimer,
      { ico: "info", hue: "slate", cls: GLASS_SECTION });
  }

  // ---------------- สำรองข้อมูล: ส่งออก / นำเข้าไฟล์ .json (สเปก §6 · แบบ thai-dr-page.js) ----------------
  // ส่งออก = doc ทั้งก้อน (รวมรายการที่ลบแล้ว — ไม่งั้นนำไปกู้ที่เครื่องอื่นแล้วรายการที่ลบจะกลับมา)
  //   ล็อกความเป็นส่วนตัวอยู่ = ไม่ส่งออก (ไฟล์มีจำนวนหน่วยและราคาไม้จริง)
  // นำเข้า = รวมตาม id แบบเดียวกับการซิงก์ (updatedAt ใหม่กว่าชนะ · เท่ากันใช้ของในหน้า) แล้วส่งขึ้นเซิร์ฟเวอร์ (GET สด → merge → PUT)
  //   รายการที่เซิร์ฟเวอร์จะปฏิเสธ (itemProblems) ไม่ส่ง — ข้ามและบอกว่ากี่รายการ เพราะอะไร
  function usageLine() {
    var u = docUsage();
    if (!u) return "";
    return "ใช้พื้นที่บันทึกไปแล้ว " + (u.pct < 1 ? "น้อยกว่า 1%" : u.pct + "%") + " ของที่เซิร์ฟเวอร์รับ";
  }
  function ioInner() {
    var out = "";
    var li = state.lastImport, s = state.syncState;
    if (li && (s === "saving" || s === "saved" || s === "draft" || s === "error")) {
      out += '<span class="dj-save-status">' + syncPill() + '<span class="dj-sync-note">' + esc(li.text) + "</span></span>";
    }
    if (state.ioMsg) {
      out += '<p class="dj-io-msg ' + esc(state.ioMsg.cls) + '" role="' + (state.ioMsg.cls === "is-bad" ? "alert" : "status") + '">' +
        esc(state.ioMsg.text) + "</p>";
    }
    return out;
  }
  function backupInner() {
    var has = !!state.doc;
    var usage = usageLine();
    return '<div class="dj-backup-text"><strong>สำรองข้อมูล</strong>' +
      // รวมทีละรายการตาม id: รายการเดียวกันใช้ฉบับที่แก้ล่าสุด — ถ้าในไฟล์ลบไว้ใหม่กว่า ก็ลบที่นี่ด้วย
      // (เดิมเขียนว่า "ไม่ลบของที่มีอยู่" ซึ่งไม่จริงเมื่อไฟล์มีการลบที่ใหม่กว่า)
      "<span>ส่งออกบันทึกและไม้จริงทั้งหมดเป็นไฟล์ .json · นำเข้าแล้วรวมกับของเดิมทีละรายการ — รายการเดียวกันใช้ฉบับที่แก้ล่าสุด (รวมถึงการลบ) รายการที่มีแค่ฝั่งเดียวเก็บไว้ทั้งหมด</span>" +
      (usage ? '<span class="dj-muted">' + esc(usage) + "</span>" : "") + "</div>" +
      '<div class="dj-backup-btns">' +
      '<button type="button" class="dj-btn gc-btn gc-btn-ghost" data-dj-export="1"' + (!has || state.locked ? " disabled" : "") + ">ส่งออกไฟล์</button>" +
      // ระหว่างบันทึก ช่องไฟล์ถูกปิด — ป้ายที่มองเห็นต้องดูปิดด้วย ไม่งั้นกดแล้วเงียบ
      '<label class="dj-btn dj-file' + (state.saving ? " is-disabled" : "") + ' gc-btn gc-btn-ghost"' + (state.saving ? ' aria-disabled="true"' : "") +
      '>นำเข้าไฟล์<input type="file" class="dj-file-input" accept=".json,application/json" data-dj-import="1"' +
      (state.saving ? " disabled" : "") + "></label></div>" +
      (state.locked ? '<p class="dj-note">ปลดล็อกความเป็นส่วนตัวก่อนส่งออก — ไฟล์มีจำนวนหน่วยและราคาไม้จริง</p>' : "") +
      '<div id="djIoBox" class="dj-io">' + ioInner() + "</div>";
  }

  function exportPayload() {
    var D = E();
    return { v: D.VERSION, exportedAt: nowIso(), doc: clone(state.doc || D.emptyDoc()) };
  }

  function exportFile() {
    var D = E();
    if (state.locked) {
      state.ioMsg = { cls: "is-warn", text: "ปลดล็อกความเป็นส่วนตัวก่อนส่งออก — ไฟล์มีจำนวนหน่วยและราคาไม้จริง" };
      safeRender("ส่งออก");
      return false;
    }
    if (!state.doc) {
      state.ioMsg = { cls: "is-bad", text: "ยังไม่มีข้อมูลให้ส่งออก — รอโหลดบันทึกก่อน" };
      safeRender("ส่งออก");
      return false;
    }
    var payload = exportPayload();
    var name = "decision-journal-" + todayYmd() + ".json";
    try {
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* ไม่เป็นไร */ } }, 1000);
    } catch (e) {
      state.ioMsg = { cls: "is-bad", text: "ส่งออกไม่สำเร็จ (" + String((e && e.message) || e || "") + ")" };
      safeRender("ส่งออก");
      return false;
    }
    var gone = 0;
    each(payload.doc.entries, function (x) { if (x && x.deletedAt) gone++; });
    each(payload.doc.trades, function (x) { if (x && x.deletedAt) gone++; });
    state.ioMsg = { cls: "is-good", text: "ส่งออกแล้ว: บันทึก " + D.liveEntries(payload.doc).length + " · ไม้จริง " + D.liveTrades(payload.doc).length +
      (gone ? " (รวมรายการที่ลบแล้ว " + gone + " ไว้ในไฟล์ด้วย)" : "") + " — " + name +
      (state.serverLoaded ? "" : " · ยังไม่รู้ว่าบนเซิร์ฟเวอร์มีอะไรเพิ่ม ไฟล์นี้มีเฉพาะที่อยู่ในเครื่องนี้") };
    safeRender("ส่งออก");
    return true;
  }

  // obj = ไฟล์ที่ส่งออกจากหน้านี้ { v, exportedAt, doc } หรือ doc ตรง ๆ { v, entries, trades } → Promise<boolean>
  function importPayload(obj) {
    var D = E();
    state.ioMsg = null;
    state.lastImport = null;
    function no(text) {
      state.ioMsg = { cls: "is-bad", text: text };
      safeRender("นำเข้าไม่สำเร็จ");
      return Promise.resolve(false);
    }
    if (state.saving) return no("กำลังบันทึกรายการก่อนหน้าอยู่ — รอสักครู่แล้วนำเข้าอีกครั้ง");
    var top = obj && typeof obj === "object" && !Array.isArray(obj) ? obj : null;
    var src = top ? (top.doc !== undefined ? top.doc : top) : null;
    if (!src || typeof src !== "object" || Array.isArray(src) || !Array.isArray(src.entries) || !Array.isArray(src.trades)) {
      return no("ไฟล์นี้ไม่ใช่ไฟล์สำรองของ Decision Journal (ต้องมีรายการบันทึกและไม้จริง) — ไม่ได้นำเข้า");
    }
    if (src.v !== undefined && src.v !== D.VERSION) {
      return no("ไฟล์นี้ไม่ใช่ไฟล์สำรองของ Decision Journal เวอร์ชันที่หน้านี้รู้จัก (v" + String(src.v) + ") — ไม่ได้นำเข้า");
    }
    var cur = {};
    if (state.doc) {
      each(state.doc.entries, function (x) { if (x && typeof x.id === "string") cur["e:" + x.id] = x; });
      each(state.doc.trades, function (x) { if (x && typeof x.id === "string") cur["t:" + x.id] = x; });
    }
    var entries = [], trades = [], bad = 0, why = [], fresh = 0, updated = 0, same = 0;
    function stamp(x) { return x && typeof x.updatedAt === "string" ? x.updatedAt : ""; }
    function take(list, prefix, out) {
      each(list, function (it) {
        var probs = D.itemProblems(it);
        var copy = null;
        if (!probs.length) {
          try { copy = clone(it); } catch (e) { probs = ["not-object"]; }
        }
        if (probs.length) {
          bad++;
          each(probs, function (code) { var th = PROBLEM_TH[code] || code; if (why.indexOf(th) < 0) why.push(th); });
          return;
        }
        var have = cur[prefix + copy.id];
        if (!have) fresh++;
        else if (stamp(copy) > stamp(have)) updated++;
        else same++;
        out.push(copy);
      });
    }
    take(src.entries, "e:", entries);
    take(src.trades, "t:", trades);
    var skipped = bad ? " · ข้าม " + bad + " รายการที่ข้อมูลไม่ครบตามที่เซิร์ฟเวอร์รับ (" + why.join(" · ") + ")" : "";
    if (!entries.length && !trades.length) return no("ไม่มีรายการที่นำเข้าได้" + skipped + " — ไม่ได้ส่ง");
    if (!fresh && !updated && state.serverLoaded) {
      state.ioMsg = { cls: bad ? "is-warn" : "is-muted", text: "ไม่มีอะไรใหม่ในไฟล์ — ทุกรายการมีอยู่แล้วในฉบับเดียวกันหรือใหม่กว่า ไม่ได้ส่ง" + skipped };
      safeRender("นำเข้า");
      return Promise.resolve(true);
    }
    // ไฟล์ไว้ก่อน doc ของหน้า → ตราประทับเท่ากันใช้ของในหน้า (mergeDocs ให้ชุดหลังชนะเมื่อเท่ากัน)
    var local = mergeKeep({ v: D.VERSION, updatedAt: null, entries: entries, trades: trades }, state.doc || D.emptyDoc());
    var bytes = D.docBytes(local);
    if (bytes > D.MAX_DOC_BYTES) {
      return no("รวมไฟล์นี้แล้วเกินพื้นที่ที่เซิร์ฟเวอร์รับ (" + fmtNum(bytes / D.MAX_DOC_BYTES * 100, 0) + "%) — ไม่ได้นำเข้า");
    }
    state.doc = local;
    try { state.symbols = buildSymbols(); } catch (e) { /* รายการสัญลักษณ์เก่ายังใช้ได้ */ }
    state.lastSave = null;
    state.lastTrade = null;
    state.lastReview = null;
    state.lastImport = { text: "นำเข้า ใหม่ " + fresh + " · อัปเดต " + updated + " รายการ" };
    state.ioMsg = skipped ? { cls: "is-warn", text: "นำเข้าแล้วบางส่วน" + skipped } : null;
    return putDoc(local).then(afterDocChange);
  }

  function importFile(el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    state.ioMsg = null;
    state.lastImport = null;
    var rd;
    try { rd = new FileReader(); } catch (e) {
      state.ioMsg = { cls: "is-bad", text: "เบราว์เซอร์นี้อ่านไฟล์ไม่ได้ — ไม่ได้นำเข้า" };
      safeRender("นำเข้า");
      return;
    }
    rd.onload = function () {
      var j;
      try { j = JSON.parse(String(rd.result)); } catch (e) {
        state.ioMsg = { cls: "is-bad", text: "อ่านไฟล์ไม่ได้ — ต้องเป็นไฟล์ .json ที่ส่งออกจากหน้านี้ (ไม่ได้นำเข้า)" };
        safeRender("นำเข้า");
        return;
      }
      importPayload(j);
    };
    rd.onerror = function () {
      state.ioMsg = { cls: "is-bad", text: "อ่านไฟล์ไม่สำเร็จ — ลองเลือกไฟล์ใหม่ (ไม่ได้นำเข้า)" };
      safeRender("นำเข้า");
    };
    rd.readAsText(f);
    try { el.value = ""; } catch (e) { /* เลือกไฟล์เดิมซ้ำไม่ได้ก็ไม่เป็นไร */ }
  }

  // ช่องในฟอร์มที่ผู้ใช้กำลังพิมพ์/เลือกอยู่ (null = ไม่มี) — ถ้ามี ห้ามวาดฟอร์มใหม่ทั้งก้อน
  //   (innerHTML ทั้งก้อนทำให้เคอร์เซอร์กระโดด และคำที่ IME ภาษาไทยกำลังประกอบบนมือถือหลุด)
  var FORM_FIELD_IDS = ["djSymbol", "djDate", "djEvent", "djDirection", "djHorizon", "djAction",
    "djPlan", "djWithTrade", "djQty", "djPrice", "djFee", "djCurrency"];
  function focusedFormField() {
    var a;
    try { a = document.activeElement; } catch (e) { return null; }
    if (!a || !a.id || FORM_FIELD_IDS.indexOf(a.id) < 0) return null;
    return field(a.id) === a ? a : null;
  }
  // เนื้อในของ <section> ที่ block() สร้าง (แท็กเปิดไม่มี ">" ในค่า attribute)
  function innerOf(sectionHtml) {
    var i = sectionHtml.indexOf(">");
    var j = sectionHtml.lastIndexOf("</section>");
    return sectionHtml.slice(i + 1, j < 0 ? sectionHtml.length : j);
  }
  function setInner(id, h) { var el = field(id); if (el) el.innerHTML = h; return el; }
  // วาดเนื้อในของ section ใหม่ และตามคลาสของ section ด้วย (เช่น dj-hidden ของคิวทบทวนที่ว่าง/มีรายการ)
  function setSection(id, sectionHtml) {
    var el = setInner(id, innerOf(sectionHtml));
    if (!el) return null;
    var m = /^<section[^>]*\sclass="([^"]*)"/.exec(sectionHtml);
    if (m) el.className = m[1];
    return el;
  }

  // ระหว่างที่ผู้ใช้อยู่ในช่องของฟอร์ม: วาดใหม่เฉพาะส่วนนอกฟอร์ม + จุดที่เปลี่ยนตามสถานะในฟอร์ม
  // ช่องกรอกทุกช่องไม่ถูกแตะ (ค่า · เคอร์เซอร์ · IME อยู่ครบ)
  function renderAroundForm() {
    var others = [
      ["djSummary", renderSummary], ["djReview", renderReview], ["djLog", renderLog],
      ["djTrades", renderTrades], ["djStats", renderStats]
    ];   // djMethod: วาดใหม่เฉพาะกล่องสำรองข้อมูล (refreshBackup) — ตัวคำอธิบายมีแต่ค่าคงที่ของเอนจิน
    each(others, function (o) {
      var el = setSection(o[0], o[1]());
      if (el) wire(el);
    });
    refreshBackup();
    setInner("djSymbols", symbolOptions());
    setInner("djRulePanel", renderPanel());
    setInner("djFormMsgBox", formMsgHtml());
    setInner("djSaveStatus", saveStatusInner());
    var pb = field("djPreviewBtn");
    if (pb) {
      pb.disabled = previewLoading();
      pb.innerHTML = previewInner();
    }
    var sb = field("djSaveBtn");
    if (sb) sb.disabled = !canSave();
    syncFormChrome();
  }

  // ระหว่างที่ผู้ใช้พิมพ์บทเรียนในคิวทบทวน: วาดใหม่ทุกส่วนยกเว้นคิวทบทวน (ช่องที่พิมพ์อยู่ไม่ถูกแตะ)
  //   คิวจะตามสถานะล่าสุดในการวาดครั้งถัดไปที่ผู้ใช้ไม่ได้อยู่ในช่องบทเรียน
  function focusedLessonField() {
    var a;
    try { a = document.activeElement; } catch (e) { return null; }
    if (!a || typeof a.id !== "string" || a.id.indexOf("djLesson-") !== 0) return null;
    return field(a.id) === a ? a : null;
  }
  function renderAroundReview() {
    var others = [
      ["djSummary", renderSummary], ["djNew", renderNew], ["djLog", renderLog],
      ["djTrades", renderTrades], ["djStats", renderStats]
    ];
    each(others, function (o) {
      var el = setSection(o[0], o[1]());
      if (el) wire(el);
    });
    refreshBackup();
  }
  // กล่องสำรองข้อมูลใน djMethod (ปุ่มส่งออก/นำเข้า · ข้อความผล · พื้นที่ที่ใช้) — ไม่แตะ <details> ที่ผู้ใช้อาจเปิดอ่านอยู่
  function refreshBackup() {
    var el = setInner("djBackup", backupInner());
    if (el) wire(el);
  }

  // ระหว่างที่ผู้ใช้พิมพ์ในช่องค้นหาบนหัวหน้า: วาดใหม่ทุกส่วน ยกเว้นหัวหน้า (ช่องค้นหา · เคอร์เซอร์ · IME อยู่ครบ)
  function focusedSearch() {
    var a;
    try { a = document.activeElement; } catch (e) { return null; }
    if (!a || a.id !== "djSearch") return null;
    return field("djSearch") === a ? a : null;
  }
  function renderAroundSearch() {
    var others = [
      ["djSummary", renderSummary], ["djReview", renderReview], ["djNew", renderNew], ["djLog", renderLog],
      ["djTrades", renderTrades], ["djStats", renderStats]
    ];
    each(others, function (o) {
      var el = setSection(o[0], o[1]());
      if (el) wire(el);
    });
    refreshBackup();
  }

  // ระหว่างที่ผู้ใช้อยู่ในช่องของฟอร์มไม้จริง: วาดใหม่ทุกส่วนนอกฟอร์มไม้ + ตารางในส่วนไม้จริง (ช่องกรอกไม่ถูกแตะ)
  function focusedTradeField() {
    var a;
    try { a = document.activeElement; } catch (e) { return null; }
    if (!a || !a.id || TRADE_FIELD_IDS.indexOf(a.id) < 0) return null;
    return field(a.id) === a ? a : null;
  }
  function renderAroundTradeForm() {
    var others = [
      ["djSummary", renderSummary], ["djReview", renderReview], ["djNew", renderNew],
      ["djLog", renderLog], ["djStats", renderStats]
    ];
    each(others, function (o) {
      var el = setSection(o[0], o[1]());
      if (el) wire(el);
    });
    var parts = tradeParts();
    if (parts) {
      var top = setInner("djTradesTop", parts.top);
      if (top) wire(top);
      var list = setInner("djTradesList", parts.list);
      if (list) wire(list);
    }
    setInner("djTFormMsgBox", tradeMsgHtml());
    setInner("djTStatus", tradeStatusInner());
    var b = field("djTSubmit");
    if (b) b.disabled = !!state.saving;
    refreshBackup();
  }

  // บันทึกว่าไม่ทำ (2026-12-18 · ผู้ตรวจอิสระ I1): /home กับป้ายบนเมนูอ่านรายการ "ไม่ทำ" ที่เครื่องนี้จำไว้ (sdtSkips_v1) —
  // หน้านี้จำให้ด้วยทุกครั้งที่วาด จาก journal ที่แสดงอยู่ ลบ entry "ไม่ทำ" ที่นี่ = แจ้งเตือนกลับมาทุกหน้าทันที
  // (ไม่ต้องรอเปิด System Daily Trading) · ยังไม่ได้อ่าน journal หรือ journal ไม่มี entry เลย = ไม่แตะ (entry ที่ลบยังอยู่เป็น
  // tombstone — journal ว่างจริง ๆ ไม่มีอะไรให้ลบ และกันอ่านผิดแล้วล้างรายการทิ้ง)
  function keepSdtSkips() {
    var S = window.SystemTradingStore;
    if (!S || typeof S.keepSkipsOf !== "function" || !state.doc || !Array.isArray(state.doc.entries) || !state.doc.entries.length) return;
    try { S.keepSkipsOf(state.doc.entries); } catch (e) { /* รายการเดิมยังอยู่ */ }
  }
  function render() {
    var root = document.getElementById(ROOT_ID);
    if (!root) return;
    state.locked = privacyLocked();
    if (!E()) {
      root.innerHTML = '<div class="dj-empty gc-card gc-neutral"><strong>โหลดส่วนคำนวณของหน้าไม่สำเร็จ</strong>ลองรีเฟรชหน้าอีกครั้ง</div>';
      return;
    }
    keepSdtSkips();
    readForm();                                  // เก็บสิ่งที่พิมพ์ค้างไว้ก่อนวาดใหม่
    readReviewInputs();
    if (tradeFormFromState) tradeFormFromState = false;   // เพิ่งตั้งฟอร์มไม้จากโค้ด — ค่าใน state คือของจริง
    else readTradeForm();
    if (focusedFormField() && field("djNew")) {
      renderAroundForm();
      return;
    }
    if (focusedLessonField() && field("djReview")) {
      renderAroundReview();
      return;
    }
    if (focusedTradeField() && field("djTrades")) {
      renderAroundTradeForm();
      return;
    }
    if (focusedSearch() && field("djLog")) {
      renderAroundSearch();
      return;
    }
    var activeId = null;
    try { activeId = document.activeElement && document.activeElement.id ? document.activeElement.id : null; } catch (e) { activeId = null; }
    // จอกว้าง: ฟอร์มบันทึกใหม่ซ้าย · บันทึกทั้งหมด + สถิติ + ผลของการทำตามกฎ ขวา (CSS .dj-cols) — จอแคบเรียงคอลัมน์เดียวตามลำดับเดียวกัน
    root.innerHTML = renderHeader() + renderSummary() + renderReview() +
      '<div class="dj-cols"><div class="dj-col dj-col-form">' + renderNew() + "</div>" +
      '<div class="dj-col dj-col-log">' + renderLog() + renderStats() + "</div></div>" +
      renderTrades() + renderMethod();
    wire(root);
    if (activeId) {
      var again = field(activeId);
      if (again && typeof again.focus === "function") { try { again.focus(); } catch (e) { /* ไม่เป็นไร */ } }
    }
  }

  function wire(root) {
    // หัวหน้า: ค้นหาบันทึก (Enter = เลื่อนไปดูผล) · ธีม · ไปที่ฟอร์มบันทึกใหม่
    each(root.querySelectorAll("[data-dj-search]"), function (el) {
      el.addEventListener("input", function () { setSearch(el.value); });
      el.addEventListener("keydown", function (ev) {
        if (!ev || (ev.key !== "Enter" && ev.keyCode !== 13)) return;
        if (ev.preventDefault) ev.preventDefault();
        jumpTo("log");
      });
    });
    each(root.querySelectorAll("[data-dj-theme]"), function (el) {
      el.addEventListener("click", function () { setTheme(el.getAttribute("data-dj-theme")); });
    });
    each(root.querySelectorAll("[data-dj-jump]"), function (el) {
      el.addEventListener("click", function () { jumpTo(el.getAttribute("data-dj-jump")); });
    });
    each(root.querySelectorAll("[data-dj-reload]"), function (el) {
      el.addEventListener("click", function () { load(true); });
    });
    each(root.querySelectorAll("[data-dj-retry]"), function (el) {
      el.addEventListener("click", function () { retrySync(); });
    });
    each(root.querySelectorAll("[data-dj-feel]"), function (el) {
      el.addEventListener("click", function () { toggleFeeling(el.getAttribute("data-dj-feel"), el); });
    });
    each(root.querySelectorAll("[data-dj-preview]"), function (el) {
      el.addEventListener("click", function () { previewRules(); });
    });
    each(root.querySelectorAll("[data-dj-save]"), function (el) {
      el.addEventListener("click", function () { save(); });
    });
    each(root.querySelectorAll("[data-dj-field]"), function (el) {
      var name = el.getAttribute("data-dj-field");
      el.addEventListener("change", function () { updateFormBits(); });
      if (name === "symbol" || name === "date") el.addEventListener("input", function () { updateFormBits(); });
    });
    // ไทม์ไลน์: ตัวกรอง · ลบ (ยืนยันก่อน) · ดึงราคาผลจริงใหม่
    each(root.querySelectorAll("[data-dj-filter]"), function (el) {
      el.addEventListener("change", function () { setFilter(el.getAttribute("data-dj-filter"), el.value); });
    });
    each(root.querySelectorAll("[data-dj-filter-clear]"), function (el) {
      el.addEventListener("click", function () { state.filters = {}; render(); });
    });
    each(root.querySelectorAll("[data-dj-del]"), function (el) {
      el.addEventListener("click", function () {
        state.confirmDelId = el.getAttribute("data-dj-del");
        state.logMsg = null;
        render();
      });
    });
    each(root.querySelectorAll("[data-dj-del-cancel]"), function (el) {
      el.addEventListener("click", function () { state.confirmDelId = null; render(); });
    });
    each(root.querySelectorAll("[data-dj-del-confirm]"), function (el) {
      el.addEventListener("click", function () { deleteEntry(el.getAttribute("data-dj-del-confirm")); });
    });
    each(root.querySelectorAll("[data-dj-outcomes-retry]"), function (el) {
      el.addEventListener("click", function () { loadOutcomes(); });
    });
    // คิวทบทวน: เลือกถูก/ผิด/ก้ำกึ่ง ("<id>:<verdict>") · บันทึก (อ่านบทเรียนจากช่องตอนกด)
    each(root.querySelectorAll("[data-dj-review-verdict]"), function (el) {
      el.addEventListener("click", function () {
        var v = String(el.getAttribute("data-dj-review-verdict") || "");
        var cut = v.lastIndexOf(":");
        if (cut > 0) setReviewVerdict(v.slice(0, cut), v.slice(cut + 1));
      });
    });
    each(root.querySelectorAll("[data-dj-review-save]"), function (el) {
      el.addEventListener("click", function () {
        var id = el.getAttribute("data-dj-review-save");
        var d = reviewDraftOf(id);
        var box = field(lessonId(id));
        saveReview(id, { selfVerdict: d.selfVerdict, lesson: box && box.value != null ? String(box.value) : d.lesson });
      });
    });
    // ไม้จริง: เพิ่ม / แก้ (เติมฟอร์ม → บันทึกการแก้ไข) / ลบ (ยืนยันก่อน)
    each(root.querySelectorAll("[data-dj-trade-add]"), function (el) {
      el.addEventListener("click", function () { readTradeForm(); addTrade(clone(state.tradeForm), true); });
    });
    each(root.querySelectorAll("[data-dj-trade-update]"), function (el) {
      el.addEventListener("click", function () {
        readTradeForm();
        updateTrade(el.getAttribute("data-dj-trade-update"), clone(state.tradeForm), true);
      });
    });
    each(root.querySelectorAll("[data-dj-trade-edit]"), function (el) {
      el.addEventListener("click", function () { startTradeEdit(el.getAttribute("data-dj-trade-edit")); });
    });
    each(root.querySelectorAll("[data-dj-trade-edit-cancel]"), function (el) {
      el.addEventListener("click", function () { cancelTradeEdit(); render(); });
    });
    each(root.querySelectorAll("[data-dj-trade-del]"), function (el) {
      el.addEventListener("click", function () {
        state.tradeConfirmDelId = el.getAttribute("data-dj-trade-del");
        state.tradeMsg = null;
        render();
      });
    });
    each(root.querySelectorAll("[data-dj-trade-del-cancel]"), function (el) {
      el.addEventListener("click", function () { state.tradeConfirmDelId = null; render(); });
    });
    each(root.querySelectorAll("[data-dj-trade-del-confirm]"), function (el) {
      el.addEventListener("click", function () { deleteTrade(el.getAttribute("data-dj-trade-del-confirm")); });
    });
    // วิธีคิด: จำว่าเปิด <details> อยู่ไหม · สำรองข้อมูล: ส่งออก / นำเข้าไฟล์
    each(root.querySelectorAll("[data-dj-method]"), function (el) {
      el.addEventListener("toggle", function () { state.methodOpen = !!el.open; });
    });
    // บันทึกทั้งหมด: จำว่าแถวไหนกางอยู่ (วาดใหม่แล้วไม่พับเอง)
    each(root.querySelectorAll("[data-dj-open]"), function (el) {
      el.addEventListener("toggle", function () {
        var id = el.getAttribute("data-dj-open");
        if (!id) return;
        if (el.open) state.openEntries[id] = true;
        else delete state.openEntries[id];
      });
    });
    each(root.querySelectorAll("[data-dj-export]"), function (el) {
      el.addEventListener("click", function () { exportFile(); });
    });
    each(root.querySelectorAll("[data-dj-import]"), function (el) {
      el.addEventListener("change", function () { importFile(el); });
    });
  }

  // ---------------- boot ----------------
  function boot() {
    try {
      document.addEventListener(PRIVACY_EVENT, function () { onPrivacyChanged(); });
    } catch (e) { /* ไม่มี event ก็ยังใช้หน้าได้ แค่ไม่ re-render ทันที */ }
    // ปุ่มธีมลอยของทั้งเว็บเปลี่ยน data-theme ได้เอง → ปุ่มธีมบนหัวหน้าต้องตามให้ตรง
    try {
      if (typeof MutationObserver === "function" && document.documentElement) {
        new MutationObserver(function () { syncThemeButtons(); })
          .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      }
    } catch (e) { /* ปุ่มบนหัวหน้าแค่ไม่ตามปุ่มลอย — กดแล้วยังถูกต้อง */ }
    render();
    load(false);
  }

  window.DecisionJournalPage = {
    render: render,
    load: load,
    _state: state,
    _nowBangkok: nowBangkok,
    _previewRules: previewRules,
    _m7cLoad: m7cLoad,
    _runPurge: runPurge,
    _runRejudge: runRejudge,
    _autoWrite: autoWrite,
    _userEntries: userEntries,
    _save: save,
    _fetchBars: function (symbol, startYmd) {
      return fetchBars(symbol, startYmd).then(function (r) { return { bars: r.bars, sourceType: r.sourceType, ok: r.ok, error: r.error || null }; });
    },
    _putDoc: putDoc,
    _readDraft: readDraft,
    _clearDraft: clearDraft,
    _loadOutcomes: loadOutcomes,
    _deleteEntry: deleteEntry,
    _setFilter: setFilter,
    _saveReview: saveReview,
    _addTrade: function (input) { return addTrade(input, false); },
    _updateTrade: function (id, patch) { return updateTrade(id, patch, false); },
    _deleteTrade: deleteTrade,
    _lastCloses: lastCloses,
    _money: money,
    _exportPayload: exportPayload,
    _importPayload: importPayload
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
