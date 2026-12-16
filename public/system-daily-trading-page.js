(function () {
  "use strict";
  // ============================================================
  // System Daily Trading (/system-daily-trading) — Model 7C: Daily EOD + Scale Out 50% · 2026-12-16
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md
  //   config      capital (USD) · "Refresh / Scan Signals" + the EOD date
  //               editor (folded): grades in priority order — name, cap, add / remove / reorder — and each stock's grade
  //   holdings    a card of its own, with two sources (the user, round four: "ดึงน้ำหนักที่ถือจาก … AI Portfolio Manager"):
  //               AI Portfolio Manager (the default) — what that page holds and what it weighs, read only
  //               typed by hand — which of the 19 stocks are held, and what each really weighs (blank = its grade cap)
  //   signals     today's SELL / REDUCE 50% and BUY / เติมกลับ, large, above everything else (the user: "ให้แสดงให้ชัดเจนเด่นๆ")
  //   cards       invested · Cash / SGOV · BUY / SELL / REDUCE / HOLD counts
  //   board       where every stock stands: held · meets the conditions · does not yet (which of the three is missing)
  //   table       one row per stock, grouped SELL → REDUCE 50% → BUY → HOLD → รอเงิน → ไม่ครบเงื่อนไข, filterable
  //   A held stock: SELL (Close ≤ SMA 200, all of it) · REDUCE 50% (EMA 12 ≤ EMA 26 above SMA 200: down to half its grade
  //   cap — shown "done" once it weighs no more than that) · HOLD — and a HOLD below its cap that meets the three entry
  //   conditions is topped back up while cash is left, before any new entry ("เติมกลับ": still a HOLD, with a raised
  //   target). A held stock whose signals are not complete (no SMA 200 yet · no price) is not judged: HOLD, weight kept.
  // Rules live in system-trading-engine.js (window.SystemTrading). This file fetches closes and draws.
  // Data: /api/ohlc?symbol=<T>&days=420 per ticker (Yahoo through our server · ~288 trading days).
  //   A bar counts as a close from 00:00 UTC of the next day, judged once on arrival against the server's fetchedAt
  //   (see fetchAll) — the stored series never changes until the next scan.
  // AI Portfolio Manager: GET /api/portfolio-holdings + GET /api/portfolio, turned into percentages by
  //   system-trading-pm.js (the PM page's own filter and base). Read only — this page never writes there. Stocks held
  //   outside the watchlist go to the engine as `outside` (no signal, not cash). When the read fails the card says so
  //   and the hand-typed holdings are used; they are never mixed with PM's.
  // Config: localStorage sdtConfig_v2 = { capital, grades, gradeOf, holdings, weights, source } (this browser only).
  //   holdings / weights are the hand-typed ones — kept while the source is AI Portfolio Manager.
  //   sdtConfig_v1 ({ capital, holdings }) is read once when v2 is absent.
  // Privacy Lock: capital, target allocation $ and share counts are the user's money → masked while locked;
  //   prices, percentages (PM's weights too, as on the PM page) and signals stay.
  // BUY / SELL / REDUCE / HOLD are this page's own action words (the user's spec) — other pages keep their wording.
  // ============================================================
  var ST = window.SystemTrading;
  var PM = window.SystemTradingPM;   // system-trading-pm.js: AI Portfolio Manager's two answers → percentages
  var PM_NAME = "AI Portfolio Manager", PM_PAGE = "/portfolio-manager";
  var PM_HOLDINGS_URL = "/api/portfolio-holdings", PM_PORTFOLIO_URL = "/api/portfolio";
  var STORE = "sdtConfig_v2", STORE_V1 = "sdtConfig_v1";
  var DEFAULT_CAPITAL = 10000;
  var DAYS = 420;          // calendar days → ~288 trading days (the rules need ≥ 250)
  var PARALLEL = 5;        // requests in flight
  var NAME_MAX = 6;        // characters in a grade's name
  var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var COLS = ["Action", "Ticker", "Grade", "Close ($)", "EMA 12 vs 26", "vs SMA 200 (%)", "ROC 3M (%)", "Target Weight (%)", "Target Allocation ($)", "Est. Shares"];
  var UNCONFIRMED = "ยังไม่ยืนยัน";
  // what a row's action is called on the page: the spec's own words, and plain Thai for the two "not bought" states
  var LABEL = { SELL: "SELL", REDUCE: "REDUCE 50%", BUY: "BUY", HOLD: "HOLD", WAIT: "รอเงิน", WATCH: "ไม่ครบเงื่อนไข" };
  var COUNTS = ["BUY", "SELL", "REDUCE", "HOLD"];   // the "signals today" card
  var TOPUP = "เติมกลับ";                           // a HOLD below its grade cap, topped back up
  var UNJUDGED = "สัญญาณไม่ครบ";                    // a held stock with no SMA 200 yet: left as it is
  // wording that depends on where the holdings come from: [typed by hand, AI Portfolio Manager]
  var NO_WEIGHT = ["ไม่ได้กรอกน้ำหนักที่ถือ", "ไม่มีมูลค่าใน " + PM_NAME];   // [typed by hand, read from AI Portfolio Manager]
  var ASSUMED = [NO_WEIGHT[0] + " — นับตามเพดานเกรด ", NO_WEIGHT[1] + " — นับตามเพดานเกรด "];
  // after acting on a REDUCE or a top-up the held weight must follow, or the same signal comes back
  var ENTER_HINT = ["กรอกน้ำหนักใหม่ที่ Current Holdings", "แก้มูลค่าที่หน้า " + PM_NAME];
  var NONE_HELD = ["ยังไม่ได้เลือกหุ้นที่ถือ", "ไม่มีหุ้นใน watchlist ที่ถืออยู่ใน " + PM_NAME];
  var OVER_CHECK = ["ตรวจน้ำหนักที่กรอกใน Current Holdings (ตัวที่เว้นว่างถูกนับตามเพดานเกรด)", "ตรวจมูลค่าที่หน้า " + PM_NAME + " (ตัวที่ไม่มีมูลค่าถูกนับตามเพดานเกรด)"];
  var PM_READING = "กำลังอ่านหุ้นที่ถือจาก " + PM_NAME + "…";
  var CHECKS = [["ema", "EMA"], ["sma", "SMA 200"], ["roc", "ROC"]];
  var NAME_HINT = "ชื่อเกรดต้องไม่ว่าง ไม่ซ้ำกับเกรดอื่น และยาวไม่เกิน " + NAME_MAX + " ตัวอักษร";
  var CAP_HINT = "เพดานต้องเป็นตัวเลขมากกว่า 0 และไม่เกิน 100";
  // series = closes already cleaned when they arrived · scanAt = the moment that scan's bars were judged at (the `now` of every redraw)
  // pm = the last read of AI Portfolio Manager: idle (never asked) · loading (no answer yet) · ok (view = percentages) · error
  var state = { cfg: null, series: {}, failed: [], cached: false, loaded: false, loading: false, done: null, error: false, filter: "ALL", capitalInvalid: false,
    scannedAt: null, scanAt: null, editorOpen: false, resetArmed: false, pm: { state: "idle", view: null, at: null, error: null } };

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function trim(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, ""); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function tickers() { return ST.WATCHLIST.map(function (w) { return w.ticker; }); }
  function locked() {
    try { return Boolean(window.PortfolioPrivacy && typeof window.PortfolioPrivacy.isLocked === "function" && window.PortfolioPrivacy.isLocked()); }
    catch (e) { return false; }
  }

  // ---------------------------------------------------------------- config (this browser)
  function parseCapital(text) {
    var s = trim(text);
    if (s === "" || !isFinite(Number(s))) return null;
    var v = Number(s);
    return v > 0 ? v : null;
  }
  // the weight really held: "" = not entered (null) · a number above 0 up to 100 · anything else is refused (undefined)
  function parseWeight(text) {
    var s = trim(text);
    if (s === "") return null;
    var v = Number(s);
    return isFinite(v) && v > 0 && v <= 100 ? v : undefined;
  }
  // a grade's cap must be a number: above 0, up to 100
  function parseCap(text) { var v = parseWeight(text); return v == null ? undefined : v; }
  function cleanName(text) { var s = trim(text); return s !== "" && s.length <= NAME_MAX ? s : null; }
  function gradeIndex(cfg, name) {
    var want = String(name).toUpperCase();
    for (var i = 0; i < cfg.grades.length; i++) if (cfg.grades[i].name.toUpperCase() === want) return i;
    return -1;
  }
  function defaultGrades() { return ST.DEFAULT_GRADES.map(function (g) { return { name: g.name, cap: g.cap }; }); }
  function defaultGradeOf() { var m = {}; ST.WATCHLIST.forEach(function (w) { m[w.ticker] = w.grade; }); return m; }
  // known tickers only, upper-cased, once each, in watchlist order
  function cleanHoldings(list) {
    var want = {};
    (Array.isArray(list) ? list : []).forEach(function (h) { if (typeof h === "string") want[trim(h).toUpperCase()] = true; });
    return tickers().filter(function (tk) { return want[tk] === true; });
  }
  // anything stored (or nothing) → a complete config: every stock sits in a grade that exists
  function cleanConfig(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    var capital = parseCapital(raw.capital), grades = [];
    (Array.isArray(raw.grades) ? raw.grades : []).forEach(function (g) {
      if (!g || typeof g !== "object" || typeof g.name !== "string") return;
      var name = cleanName(g.name), cap = typeof g.cap === "number" || typeof g.cap === "string" ? parseCap(g.cap) : undefined;
      if (name == null || cap === undefined || grades.some(function (x) { return x.name.toUpperCase() === name.toUpperCase(); })) return;
      grades.push({ name: name, cap: cap });
    });
    if (!grades.length) grades = defaultGrades();
    // source: where the holdings come from — AI Portfolio Manager unless "typed by hand" was chosen
    var cfg = { capital: capital != null ? capital : DEFAULT_CAPITAL, grades: grades, gradeOf: {}, holdings: cleanHoldings(raw.holdings), weights: {}, source: raw.source === "manual" ? "manual" : "pm" };
    var stored = raw.gradeOf && typeof raw.gradeOf === "object" ? raw.gradeOf : {}, dflt = defaultGradeOf();
    tickers().forEach(function (tk) {
      var i = own(stored, tk) && typeof stored[tk] === "string" ? gradeIndex(cfg, stored[tk]) : -1;
      if (i < 0) i = gradeIndex(cfg, dflt[tk]);
      cfg.gradeOf[tk] = cfg.grades[i < 0 ? cfg.grades.length - 1 : i].name;
    });
    var w = raw.weights && typeof raw.weights === "object" ? raw.weights : {};
    cfg.holdings.forEach(function (tk) {
      var v = own(w, tk) && (typeof w[tk] === "number" || typeof w[tk] === "string") ? parseWeight(w[tk]) : null;
      if (v != null) cfg.weights[tk] = v;
    });
    return cfg;
  }
  function readStore(k) { try { return JSON.parse(window.localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function loadConfig() {
    var raw = readStore(STORE);
    if (!raw || typeof raw !== "object") raw = readStore(STORE_V1);   // sdt-2 kept { capital, holdings } only
    return cleanConfig(raw);
  }
  function saveConfig(cfg) {
    try { window.localStorage.setItem(STORE, JSON.stringify({ capital: cfg.capital, grades: cfg.grades, gradeOf: cfg.gradeOf, holdings: cfg.holdings, weights: cfg.weights, source: cfg.source })); }
    catch (e) { /* private window: the choice lasts for this visit only */ }
  }
  function toggleHolding(holdings, tk) {
    var has = holdings.indexOf(tk) >= 0;
    return cleanHoldings(has ? holdings.filter(function (h) { return h !== tk; }) : holdings.concat([tk]));
  }
  function tickersIn(cfg, name) { return tickers().filter(function (tk) { return cfg.gradeOf[tk] === name; }); }
  // the engine's priority list: grade by grade in the user's order, each stock with its grade's cap
  function watchlistOf(cfg) {
    var out = [];
    cfg.grades.forEach(function (g) { tickersIn(cfg, g.name).forEach(function (tk) { out.push({ ticker: tk, grade: g.name, cap: g.cap }); }); });
    return out;
  }
  // grade edits — each changes cfg in place and says whether it did (false = refused, nothing changed)
  var GradeOps = {
    setCap: function (cfg, i, text) { var v = parseCap(text); if (v === undefined || !cfg.grades[i]) return false; cfg.grades[i].cap = v; return true; },
    rename: function (cfg, i, text) {
      var name = cleanName(text), g = cfg.grades[i];
      if (!g || name == null) return false;
      var j = gradeIndex(cfg, name);
      if (j >= 0 && j !== i) return false;
      var old = g.name;
      g.name = name;
      tickers().forEach(function (tk) { if (cfg.gradeOf[tk] === old) cfg.gradeOf[tk] = name; });
      return true;
    },
    // a new grade goes last (lowest priority), named with the first free letter, capped like the one above it
    add: function (cfg) {
      var name = null;
      for (var i = 0; i < LETTERS.length && name == null; i++) if (gradeIndex(cfg, LETTERS.charAt(i)) < 0) name = LETTERS.charAt(i);
      if (name == null) return false;
      cfg.grades.push({ name: name, cap: cfg.grades[cfg.grades.length - 1].cap });
      return true;
    },
    // only an empty grade can go, and one grade always stays
    remove: function (cfg, i) {
      if (!cfg.grades[i] || cfg.grades.length < 2 || tickersIn(cfg, cfg.grades[i].name).length) return false;
      cfg.grades.splice(i, 1);
      return true;
    },
    move: function (cfg, i, dir) {
      var j = i + dir, g = cfg.grades[i];
      if (!g || !cfg.grades[j]) return false;
      cfg.grades[i] = cfg.grades[j];
      cfg.grades[j] = g;
      return true;
    },
    assign: function (cfg, tk, i) { if (!cfg.grades[i] || !own(cfg.gradeOf, tk)) return false; cfg.gradeOf[tk] = cfg.grades[i].name; return true; },
    // back to Model 7C's own grades — holdings, weights and capital stay
    reset: function (cfg) { cfg.grades = defaultGrades(); cfg.gradeOf = defaultGradeOf(); return true; }
  };

  // ---------------------------------------------------------------- formats
  function thLong(d) { var p = d.split("-"); return (+p[2]) + " " + MO[+p[1] - 1] + " " + (+p[0] + 543); }
  function thShort(d) { var p = d.split("-"); return (+p[2]) + " " + MO[+p[1] - 1]; }
  function price(v) { return v == null ? "—" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function signed(v) { return v == null ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2) + "%"; }
  function pct(v) { return String(Math.round(v * 100) / 100); }
  function weight(v) { return pct(v) + "%"; }
  // the user's money: masked under Privacy Lock
  function usd(v, lock) {
    if (v == null) return "—";
    if (lock) return "$XXX";
    var whole = Math.abs(v - Math.round(v)) < 0.005;
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  }
  function shares(v, lock) { return v == null ? "—" : lock ? "XXX" : v.toLocaleString("en-US", { maximumFractionDigits: 2 }); }

  // ---------------------------------------------------------------- holdings card
  // Everything that shows grade i's name carries class sdt-gname + data-g="i"; its cap: sdt-gcap + data-g="i".
  // A rename or a new cap rewrites those in place (syncGrade) — a card is only rebuilt when the layout changes.
  function gname(i, g, tag) { return "<" + tag + ' class="sdt-gname" data-g="' + i + '">' + esc(g.name) + "</" + tag + ">"; }
  // the 19 stocks grade by grade; item(ticker, grade) draws one of them
  function gradeGroups(cfg, item) {
    return cfg.grades.map(function (g, i) {
      var items = tickersIn(cfg, g.name).map(function (tk) { return '<span class="sdt-hold-item">' + item(tk, g) + "</span>"; }).join("");
      return '<div class="sdt-grade"><span class="sdt-grade-t">Grade ' + gname(i, g, "b") + ' · สูงสุด <b class="sdt-gcap" data-g="' + i + '">' + pct(g.cap) + "</b>% ต่อตัว</span>" +
        '<div class="sdt-tks">' + (items || '<span class="sdt-grade-none">ยังไม่มีหุ้นในเกรดนี้</span>') + "</div></div>";
    }).join("");
  }
  // typed by hand: a toggle per stock, and beside a held one the weight it really has
  function manualHtml(cfg) {
    return '<p class="sdt-h-help">แตะเพื่อเลือกหุ้นที่ถืออยู่ · ช่องข้างชื่อ = น้ำหนักที่ถือจริง (% ของพอร์ต) · เว้นว่างได้ ระบบจะนับตามเพดานของเกรด · หลังลดตาม REDUCE 50% หรือ' + TOPUP + "แล้ว ให้แก้ตัวเลขนี้ตามที่ถือจริง</p>" +
      gradeGroups(cfg, function (tk, g) {
        var on = cfg.holdings.indexOf(tk) >= 0, w = on && own(cfg.weights, tk) ? pct(cfg.weights[tk]) : "";
        return '<button type="button" class="sdt-tk" data-tk="' + tk + '" aria-pressed="' + on + '">' + tk + "</button>" +
          '<label class="sdt-wl" data-tk="' + tk + '"' + (on ? "" : " hidden") + '><input class="gc-field sdt-w" data-tk="' + tk + '" type="number" min="0" max="100" step="any" inputmode="decimal" value="' + w + '" placeholder="' + pct(g.cap) + '" aria-label="น้ำหนักที่ถือจริงของ ' + tk + ' เป็นเปอร์เซ็นต์" /><span>%</span></label>';
      });
  }
  // what the weights are measured against (system-trading-pm.js: base pm / editor / stocks, and why it is not pm)
  function baseNote(v) {
    if (v.base === "pm") return "น้ำหนัก = มูลค่าที่ถือ ÷ (หุ้นต่างประเทศที่ถือ + เงินสดรอซื้อ) — ฐานเดียวกับหน้า " + PM_NAME;
    var why = v.reason === "quarter-ended" ? "ไตรมาสล่าสุดใน Quarterly Editor จบแล้วตามปฏิทิน เงินสดรอซื้อที่กรอกไว้จึงยังไม่ถูกใช้"
      : v.reason === "past-quarter" ? "Quarterly Editor เปิดไตรมาสเก่าอยู่ เงินสดรอซื้อที่กรอกไว้จึงยังไม่ถูกใช้"
        : "ยังไม่ได้กรอกเงินสดรอซื้อในหน้า " + PM_NAME;
    return v.base === "editor" ? why + " — น้ำหนักคิดเทียบกับมูลค่าหุ้นต่างประเทศใน Quarterly Editor"
      : why + " และ Quarterly Editor ยังไม่มีมูลค่าหุ้นต่างประเทศ — น้ำหนักคิดจากหุ้นที่ถือรวมกัน (รวม 100%) · รอบนี้ไม่มีเงินสดรอซื้อให้นับ";
  }
  function posText(p) { return "<b>" + esc(p.ticker) + "</b> " + (p.weightPct != null && p.weightPct > 0 ? weight(p.weightPct) : "(ไม่มีมูลค่า)"); }
  // read from AI Portfolio Manager: nothing here can be edited — percentages only, never the money behind them
  function pmHtml(cfg, st) {
    var v = st.view, sp = PM.splitOf(v, tickers()), dual = Object.create(null);
    v.positions.forEach(function (p) { if (p.dual) dual[p.ticker] = true; });
    var html = '<p class="sdt-pm-src">หุ้นที่ถือและน้ำหนักดึงจาก <a href="' + PM_PAGE + '">' + PM_NAME + "</a>" + (st.at ? '<span class="sdt-pm-at"> · อ่านเมื่อ ' + esc(st.at) + " น.</span>" : "") +
      " · หน้านี้อ่านอย่างเดียว — ซื้อขายแล้วแก้มูลค่าที่หน้านั้น</p>" +
      (v.positions.length ? '<p class="sdt-pm-base">' + baseNote(v) + "</p>" : '<p class="sdt-pm-none">' + PM_NAME + " ยังไม่มีหุ้นต่างประเทศที่ถืออยู่</p>");
    html += gradeGroups(cfg, function (tk) {
      var on = sp.holdings.indexOf(tk) >= 0;
      return '<span class="sdt-tk sdt-tk-pm" data-tk="' + tk + '" data-held="' + on + '">' + tk +
        (on ? ' <span class="sdt-tk-w">' + (own(sp.weights, tk) ? weight(sp.weights[tk]) : "ไม่มีมูลค่า") + (dual[tk] ? " · รวม GOOGL" : "") + "</span>" : "") + "</span>";
    });
    if (sp.outside.length) {
      html += '<p class="sdt-pm-out">ถืออยู่ใน ' + PM_NAME + " แต่อยู่นอก watchlist: " + sp.outside.map(posText).join(" · ") + (sp.outside.length > 1 ? " · รวม " + weight(sp.outsidePct) : "") + " — ไม่มีสัญญาณในหน้านี้ และไม่นับเป็นเงินสด</p>";
    }
    var cash = [];
    if (v.cashPct != null) cash.push("เงินสดรอซื้อ" + (v.base === "pm" ? " (กรอกในหน้า " + PM_NAME + ")" : " (มูลค่าใน Quarterly Editor − หุ้นที่ถือ)") + " <b>" + weight(v.cashPct) + "</b>");
    sp.cashLike.forEach(function (p) { cash.push(esc(p.ticker) + " " + (p.weightPct != null && p.weightPct > 0 ? weight(p.weightPct) : "(ไม่มีมูลค่า)") + " นับเป็นเงินสดของระบบ (Cash / SGOV)"); });
    if (cash.length) html += '<p class="sdt-pm-cash">' + cash.join(" · ") + "</p>";
    return { html: html, count: sp.holdings.length };
  }
  // view.pm = the last read of AI Portfolio Manager ({ state, view, at, error }) · it only matters when that is the source
  function holdingsHtml(cfg, view) {
    view = view || {};
    var st = view.pm || null, body, n = cfg.holdings.length;
    if (cfg.source !== "pm") body = manualHtml(cfg);
    else if (st && st.state === "ok" && st.view) { var live = pmHtml(cfg, st); body = live.html; n = live.count; }
    else if (st && st.state === "error") {
      // said out loud, never silent: this round runs on what was typed by hand — shown below, and editable
      body = '<p class="sdt-warn sdt-pm-err" role="status">อ่านหุ้นที่ถือจาก ' + PM_NAME + " ไม่ได้ — " + esc(st.error || "ไม่ทราบสาเหตุ") + " · รอบนี้ใช้หุ้นและน้ำหนักที่กรอกเองในเครื่องนี้แทน · กด " + SCAN_LABEL + " เพื่อลองอ่านใหม่</p>" + manualHtml(cfg);
    } else { body = '<p class="sdt-pm-wait" role="status">' + PM_READING + "</p>"; n = "—"; }
    return '<section class="gc-card gc-neutral sdt-card sdt-holdings" aria-label="หุ้นที่ถืออยู่ตอนนี้">' +
      '<div class="sdt-hold-top"><p class="sdt-h">Current Holdings <span>ถืออยู่ <b id="sdtHeldCount">' + n + "</b> ตัว</span></p>" +
      '<div class="sdt-srcs" role="group" aria-label="ที่มาของหุ้นที่ถือ">' + [["pm", "จาก " + PM_NAME], ["manual", "กรอกเอง"]].map(function (s) {
        return '<button type="button" class="sdt-src" data-src="' + s[0] + '" aria-pressed="' + (cfg.source === s[0]) + '">' + s[1] + "</button>";
      }).join("") + "</div></div>" + body + "</section>";
  }

  // ---------------------------------------------------------------- config bar
  function editorHtml(cfg, view) {
    var n = cfg.grades.length;
    var rows = cfg.grades.map(function (g, i) {
      var count = tickersIn(cfg, g.name).length;
      return '<div class="sdt-ed-grade">' +
        '<span class="sdt-ed-move"><button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-up" data-g="' + i + '" aria-label="เลื่อนเกรดนี้ขึ้น (ได้เงินก่อน)"' + (i === 0 ? " disabled" : "") + ">▲</button>" +
        '<button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-down" data-g="' + i + '" aria-label="เลื่อนเกรดนี้ลง"' + (i === n - 1 ? " disabled" : "") + ">▼</button></span>" +
        '<label class="sdt-ed-f">ชื่อเกรด<input class="gc-field sdt-g-name" data-g="' + i + '" type="text" maxlength="' + NAME_MAX + '" autocomplete="off" value="' + esc(g.name) + '" /></label>' +
        '<label class="sdt-ed-f">เพดานต่อตัว (%)<input class="gc-field sdt-g-cap" data-g="' + i + '" type="number" min="0" max="100" step="any" inputmode="decimal" value="' + pct(g.cap) + '" /></label>' +
        '<span class="sdt-ed-n">' + count + " ตัว</span>" +
        '<button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-del" data-g="' + i + '"' + (count || n < 2 ? ' disabled aria-label="ลบเกรดนี้ไม่ได้ — ' + (count ? "ยังมีหุ้นอยู่ในเกรด" : "ต้องเหลืออย่างน้อยหนึ่งเกรด") + '"' : ' aria-label="ลบเกรดนี้"') + ">ลบ</button></div>";
    }).join("");
    var stocks = cfg.grades.map(function (g, i) {
      return tickersIn(cfg, g.name).map(function (tk) {
        return '<label class="sdt-ed-stock"><span>' + tk + '</span><select class="gc-field sdt-s-grade" data-tk="' + tk + '" aria-label="เกรดของ ' + tk + '">' +
          cfg.grades.map(function (o, j) { return '<option class="sdt-gname" data-g="' + j + '" value="' + j + '"' + (j === i ? " selected" : "") + ">" + esc(o.name) + "</option>"; }).join("") + "</select></label>";
      }).join("");
    }).join("");
    return '<details class="sdt-editor" id="sdtEditor"' + (view.editorOpen ? " open" : "") + "><summary>จัดเกรดและเพดานน้ำหนัก</summary>" +
      '<p class="sdt-ed-help">ลำดับเกรดจากบนลงล่าง = ลำดับที่ได้เงินก่อน · เพดาน = น้ำหนักสูงสุดของหุ้นหนึ่งตัว (เข้าใหม่และ' + TOPUP + 'ได้ไม่เกินค่านี้ · REDUCE 50% ลดให้เหลือครึ่งหนึ่งของค่านี้) · แก้แล้วสัญญาณคิดใหม่ทันที ไม่ต้องสแกนซ้ำ</p>' +
      '<div class="sdt-ed-grades">' + rows + "</div>" +
      '<div class="sdt-ed-actions"><button type="button" class="gc-btn sdt-g-add">+ เพิ่มเกรด</button>' +
      '<button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-reset">' + (view.resetArmed ? "กดอีกครั้งเพื่อยืนยัน — เกรดและเพดานที่ตั้งไว้จะหาย" : "คืนค่าเริ่มต้นของ Model 7C (A 15% · B 8% · C 5%)") + "</button></div>" +
      '<p class="sdt-ed-msg" id="sdtEdMsg" role="status"></p>' +
      '<p class="sdt-ed-sub">เกรดของหุ้นแต่ละตัว</p><div class="sdt-ed-stocks">' + stocks + "</div></details>";
  }
  var SCAN_LABEL = "Refresh / Scan Signals", SCANNING_LABEL = "กำลังสแกน…";
  function asofHtml(asOf, scannedAt) {
    return "ข้อมูลปิดตลาด (EOD) <b>" + (asOf ? thLong(asOf) : "—") + "</b>" + (scannedAt ? " · สแกนเมื่อ " + esc(scannedAt) + " น." : "");
  }
  function configHtml(cfg, view) {
    view = view || {};
    var lock = !!view.locked;
    return '<section class="gc-card gc-neutral sdt-card sdt-config">' +
      '<div class="sdt-config-top">' +
      '<label class="sdt-field">Total Portfolio Capital (USD)' +
      '<input class="gc-field" id="sdtCapital" name="capital" type="number" min="0" step="any" inputmode="decimal" value="' + (lock ? "" : esc(cfg.capital)) + '" placeholder="' + (lock ? "ล็อกอยู่ — ใส่ค่าใหม่ได้" : String(DEFAULT_CAPITAL)) + '" />' +
      "</label>" +
      '<div class="sdt-scan"><button class="gc-btn" id="sdtScan" type="button"' + (view.loading ? " disabled>" + SCANNING_LABEL : ">" + SCAN_LABEL) + "</button>" +
      '<span class="sdt-asof">' + asofHtml(view.asOf, view.scannedAt) + "</span></div>" +
      "</div>" + editorHtml(cfg, view) + "</section>";
  }

  // ---------------------------------------------------------------- rows
  function has(r, n) { return r.notes.indexOf(n) >= 0; }
  function unconfirmed(r) { return has(r, "unconfirmed"); }
  function toppedUp(r) { return has(r, "topup"); }        // a HOLD whose target was raised towards its grade cap
  function reduceDone(r) { return has(r, "reduced"); }    // a REDUCE that already weighs no more than half its cap
  function unjudged(r) { return has(r, "unjudged"); }     // held, signals not complete (no SMA 200 yet · no price): left as it is
  function bp(v) { return Math.round(v * 100); }          // the engine's own precision: two decimals of a percent
  // a row's badge: the action — except a stock with no price, which is "no data", not "conditions not met"
  // A held stock that could not be judged stays a HOLD row (its weight is kept) but says that nothing was decided.
  function labelOf(r) {
    if (has(r, "no-data")) return r.action === "WATCH" ? "ไม่มีข้อมูล" : LABEL[r.action] + " · ไม่มีข้อมูล";
    if (unjudged(r)) return LABEL[r.action] + " · " + UNJUDGED;
    return LABEL[r.action] + (toppedUp(r) ? " · " + TOPUP : "");
  }
  // how much to trade to reach the target. The table's target columns are the whole position after acting, so a row
  // that changes a position already held (REDUCE 50% · เติมกลับ) names its own amount — money and shares masked like the columns
  function tradeOf(r, lock) {
    return weight(Math.abs(r.deltaWeight)) + (r.deltaAllocation == null ? "" : " ≈ " + usd(Math.abs(r.deltaAllocation), lock) + (r.deltaShares == null ? "" : " · " + shares(Math.abs(r.deltaShares), lock) + " หุ้น"));
  }
  // which of the three entry conditions a stock that is not held fails
  function failsOf(r) {
    var out = [];
    if (r.checks.ema === false) out.push("EMA 12 ≤ EMA 26");
    if (r.checks.sma === false) out.push("Close ≤ SMA 200");
    if (r.checks.roc === false) out.push("ROC 3M ≤ 0");
    return out;
  }
  // why a row has its action / what is unusual about its data — short Thai lines under the ticker.
  // A held stock names only the rule that gave it its signal: SELL = Close ≤ SMA 200 · REDUCE = EMA 12 ≤ EMA 26.
  // pm = the holdings came from AI Portfolio Manager: the weight is fixed there, not in a field on this page
  function notesOf(r, lock, pm) {
    var out = [], cur = weight(r.currentWeight), cap = weight(r.cap), k = pm ? 1 : 0;
    if (has(r, "no-data")) out.push("ไม่มีข้อมูลราคา" + (r.held ? " — ระบบยังไม่ตัดสิน คงน้ำหนักที่ถือไว้" : ""));
    if (r.action === "WATCH") out = out.concat(failsOf(r));
    if (r.action === "SELL") {
      out.push("Close ≤ SMA 200 — ขายออกทั้งหมด");
      if (r.heldWeight != null) out.push("ถืออยู่ " + cur);
    }
    if (r.action === "REDUCE") {
      out.push("EMA 12 ≤ EMA 26");
      if (reduceDone(r)) out.push("ถืออยู่ " + cur + " — ไม่เกินครึ่งหนึ่งของเพดานเกรด " + cap + " แล้ว ไม่ต้องลดเพิ่ม");
      else if (r.heldWeight == null) {
        // the weight is not known (counted at the cap): the target is a fact, the amount to sell is not — it is given
        // as what it would be at the full cap, never as an order (a SELL in this state names no amount either)
        out.push("ลดให้เหลือ " + weight(r.weight) + " (ครึ่งหนึ่งของเพดานเกรด " + cap + ")");
        out.push(ASSUMED[k] + cap);
        out.push("ถ้าถือเต็มเพดาน: ขายออก " + tradeOf(r, lock));
        out.push("ลดแล้ว" + ENTER_HINT[k]);
      } else {
        out.push("ลดจาก " + cur + " เหลือ " + weight(r.weight) + " (ครึ่งหนึ่งของเพดานเกรด " + cap + ")");
        out.push("ขายออก " + tradeOf(r, lock));
        out.push("ลดแล้ว" + ENTER_HINT[k]);
      }
    }
    if (r.action === "HOLD") {
      if (toppedUp(r)) { out.push(TOPUP + "จาก " + cur + " เป็น " + weight(r.weight)); out.push("ซื้อเพิ่ม " + tradeOf(r, lock)); }
      else if (has(r, "topup-no-cash")) out.push("ถืออยู่ " + cur + " ต่ำกว่าเพดานเกรด " + cap + " · ผ่านเงื่อนไข" + TOPUP + " แต่เงินจัดสรรครบแล้ว");
      else if (r.heldWeight == null) out.push(ASSUMED[k] + cap);
      else if (bp(r.currentWeight) > bp(r.cap)) out.push("ถือเกินเพดานเกรด " + cap);
      // judged, below the cap and not topped up: EMA and SMA 200 hold (it is a HOLD), so the condition missing is ROC
      else if (!unjudged(r) && bp(r.currentWeight) < bp(r.cap)) out.push("ถืออยู่ " + cur + " ต่ำกว่าเพดานเกรด " + cap + " · ยังไม่" + TOPUP + " — ROC 3M ≤ 0");
    }
    if (unconfirmed(r)) out.push(UNCONFIRMED + " — หุ้นลำดับก่อนหน้าโหลดราคาไม่ได้ ถ้าโหลดได้และผ่านเงื่อนไข เงินส่วนนี้จะเป็นของตัวนั้น");
    // a held stock without an SMA 200 is not judged at all (the user, round four): no SELL, no REDUCE 50%, no top-up
    if (has(r, "no-sma200")) out.push("ประวัติ " + r.bars + " วันทำการ ยังไม่ครบ 200 — ยังไม่มี SMA 200" + (r.held ? " · " + UNJUDGED + " ระบบยังไม่ตัดสิน — คงน้ำหนักที่ถือไว้" : ""));
    if (r.action === "WAIT") out.push("ผ่านเงื่อนไข · เงินจัดสรรครบแล้ว");
    if (has(r, "partial")) out.push("ได้น้ำหนักเท่าที่เงินเหลือ (เพดาน " + cap + ")");
    if (toppedUp(r)) out.push("เติมแล้ว" + ENTER_HINT[k]);
    if (has(r, "stale")) out.push("ราคาล่าสุด " + thShort(r.date));
    return out;
  }
  function emaCell(r) {
    if (r.emaBull == null) return "—";
    var spread = signed((r.ema12 / r.ema26 - 1) * 100);
    return r.emaBull ? '<span class="sdt-up">12 &gt; 26</span> <small>' + spread + "</small>" : '<span class="sdt-dn">12 ≤ 26</span> <small>' + spread + "</small>";
  }
  function toneOf(v) { return v == null ? "" : v > 0 ? ' class="sdt-up"' : v < 0 ? ' class="sdt-dn"' : ""; }
  function rowHtml(r, lock, pm) {
    // target figures = what the position should be after acting: a not-bought stock (รอเงิน / ไม่ครบเงื่อนไข) has none
    var a = r.action.toLowerCase(), target = r.action !== "WAIT" && r.action !== "WATCH";
    var notes = notesOf(r, lock, pm);
    return '<tr class="sdt-row sdt-' + a + (reduceDone(r) ? " sdt-done" : "") + (toppedUp(r) ? " sdt-topup" : "") + (unjudged(r) ? " sdt-unjudged" : "") + (unconfirmed(r) ? " sdt-unconfirmed" : "") + '" data-action="' + r.action + '" data-ticker="' + r.ticker + '">' +
      '<td><span class="sdt-badge sdt-b-' + a + (toppedUp(r) ? " sdt-b-topup" : "") + '">' + labelOf(r) + "</span></td>" +
      '<td class="sdt-tkcell"><b>' + r.ticker + "</b>" + (notes.length ? '<small class="sdt-note">' + notes.map(function (n) { return "<span" + (n.indexOf(UNCONFIRMED) === 0 ? ' class="sdt-note-warn"' : "") + ">" + esc(n) + "</span>"; }).join(" ") + "</small>" : "") + "</td>" +
      "<td>" + esc(r.grade) + "</td>" +
      '<td class="gc-cell-num">' + price(r.close) + "</td>" +
      '<td class="gc-cell-num">' + emaCell(r) + "</td>" +
      '<td class="gc-cell-num">' + (r.vsSma200Pct == null ? "—" : "<span" + toneOf(r.vsSma200Pct) + ">" + signed(r.vsSma200Pct) + "</span>") + "</td>" +
      '<td class="gc-cell-num">' + (r.roc63 == null ? "—" : "<span" + toneOf(r.roc63) + ">" + signed(r.roc63) + "</span>") + "</td>" +
      '<td class="gc-cell-num">' + (target ? weight(r.weight) : "—") + "</td>" +
      '<td class="gc-cell-num">' + (target ? usd(r.allocation, lock) : "—") + "</td>" +
      '<td class="gc-cell-num">' + (target ? shares(r.shares, lock) : "—") + "</td></tr>";
  }

  // ---------------------------------------------------------------- board: where every stock stands
  // the three entry conditions of one stock: ✓ met · ✗ not met · — cannot be computed yet
  function checksHtml(r) {
    return '<span class="sdt-checks">' + CHECKS.map(function (c) {
      var v = r.checks[c[0]];
      return '<span class="sdt-ck sdt-ck-' + (v === true ? "y" : v === false ? "n" : "u") + '">' + c[1] + " " + (v === true ? "✓" : v === false ? "✗" : "—") + "</span>";
    }).join("") + "</span>";
  }
  function tileHtml(r) {
    var a = r.action.toLowerCase(), line;
    var move = weight(r.currentWeight) + " → " + weight(r.weight), unc = unconfirmed(r) ? " · " + UNCONFIRMED : "";
    if (r.action === "HOLD") line = '<span class="sdt-tile-s">HOLD · ' + (toppedUp(r) ? TOPUP + " " + move + unc : weight(r.weight) + (has(r, "topup-no-cash") ? " · รอเงิน" + TOPUP : "")) + "</span>";
    else if (r.action === "REDUCE") line = '<span class="sdt-tile-s">' + LABEL.REDUCE + " · " + (reduceDone(r) ? "ถือ " + weight(r.weight) + " · ไม่ต้องลดเพิ่ม" : r.heldWeight == null ? "เหลือ " + weight(r.weight) : move) + "</span>";
    else if (r.action === "SELL") line = '<span class="sdt-tile-s">SELL · Close ≤ SMA 200</span>';
    else if (r.action === "BUY") line = '<span class="sdt-tile-s">BUY · ' + weight(r.weight) + unc + "</span>";
    else if (r.action === "WAIT") line = '<span class="sdt-tile-s">' + LABEL.WAIT + "</span>";
    else if (has(r, "no-data")) line = '<span class="sdt-tile-s">ไม่มีข้อมูลราคา</span>';
    else line = checksHtml(r) + (has(r, "no-sma200") ? '<span class="sdt-tile-s">ประวัติ ' + r.bars + " จาก 200 วัน</span>" : "");
    // a held stock that was not judged says why: nothing loaded · no SMA 200 yet
    var why = !unjudged(r) ? "" : has(r, "no-data") ? "ไม่มีข้อมูลราคา — ยังตัดสินไม่ได้" : UNJUDGED + " (ประวัติ " + r.bars + " จาก 200 วัน) — ยังไม่ตัดสิน";
    if (why) line += '<span class="sdt-tile-s sdt-tile-why">' + why + "</span>";
    return '<div class="sdt-tile sdt-t-' + a + (reduceDone(r) ? " sdt-t-done" : "") + (toppedUp(r) ? " sdt-t-topup" : "") + (unjudged(r) ? " sdt-t-unjudged" : "") + (unconfirmed(r) ? " sdt-t-unconfirmed" : "") + '" data-board="' + r.ticker + '"><span class="sdt-tile-h"><b>' + r.ticker + '</b><span class="sdt-tile-g">' + esc(r.grade) + "</span></span>" + line + "</div>";
  }
  function boardHtml(res, pm) {
    var groups = [
      ["held", "ถืออยู่", res.rows.filter(function (r) { return r.held; }), NONE_HELD[pm ? 1 : 0]],
      ["in", "เข้าเงื่อนไข", res.rows.filter(function (r) { return r.action === "BUY" || r.action === "WAIT"; }), "ไม่มีตัวไหนผ่านครบ 3 ข้อในรอบนี้"],
      ["out", "ยังไม่เข้าเงื่อนไข", res.rows.filter(function (r) { return r.action === "WATCH"; }), "ไม่มี"]
    ];
    return '<section class="gc-card gc-neutral sdt-card sdt-board" aria-label="สถานะของหุ้นทุกตัวใน watchlist">' + groups.map(function (g) {
      return '<div class="sdt-bgroup sdt-bg-' + g[0] + '" data-group="' + g[0] + '"><h2 class="sdt-bh">' + g[1] + " <b>" + g[2].length + "</b></h2>" +
        (g[2].length ? '<div class="sdt-tiles">' + g[2].map(tileHtml).join("") + "</div>" : '<p class="sdt-bnone">' + g[3] + "</p>") +
        (g[0] === "out" && g[2].length ? '<p class="sdt-legend">✓ ผ่าน · ✗ ไม่ผ่าน · — ยังคำนวณไม่ได้ (ประวัติราคาไม่พอ) &nbsp;|&nbsp; EMA = EMA 12 &gt; EMA 26 · SMA 200 = Close &gt; SMA 200 · ROC = ROC 63 วัน &gt; 0</p>' : "") + "</div>";
    }).join("") + "</section>";
  }

  // ---------------------------------------------------------------- signals: what there is to trade today, large
  // One item per stock with something to do: SELL · REDUCE 50% (still to do) on one side; เติมกลับ, then BUY, on the
  // other — the order the cash goes in. What to trade is written out; money and shares are masked like the table's.
  function sigHtml(r, lock, pm) {
    var cap = weight(r.cap), kind, badge, amt, why, extra = [];
    if (r.action === "SELL") {
      kind = "sell"; badge = '<span class="sdt-badge sdt-b-sell">' + LABEL.SELL + "</span>"; why = "Close ≤ SMA 200";
      // no weight known: the cap the engine counted is an assumption — not an amount to print as an order
      amt = r.heldWeight == null ? "ขายทั้งหมดที่ถืออยู่" : "ขายทั้งหมด " + tradeOf(r, lock);
    } else if (r.action === "REDUCE") {
      kind = "reduce"; badge = '<span class="sdt-badge sdt-b-reduce">' + LABEL.REDUCE + "</span>"; why = "EMA 12 ≤ EMA 26";
      // no weight known: the target, not a sell order of the page's own making — the amount only as "if at the full cap"
      if (r.heldWeight == null) { amt = "ลดให้เหลือ " + weight(r.weight); extra.push(NO_WEIGHT[pm ? 1 : 0] + " — ถ้าถือเต็มเพดานเกรด " + cap + " คือขายออก " + tradeOf(r, lock)); }
      else amt = "ขายออก " + tradeOf(r, lock) + " → เหลือ " + weight(r.weight);
    } else if (toppedUp(r)) {
      kind = "topup"; badge = '<span class="sdt-badge sdt-b-hold sdt-b-topup">' + TOPUP + "</span>"; why = "ผ่านครบ 3 เงื่อนไข · ถืออยู่ " + weight(r.currentWeight) + " ต่ำกว่าเพดานเกรด " + cap;
      amt = "ซื้อเพิ่ม " + tradeOf(r, lock) + " → เป็น " + weight(r.weight);
    } else {
      kind = "buy"; badge = '<span class="sdt-badge sdt-b-buy">' + LABEL.BUY + "</span>"; why = "ผ่านครบ 3 เงื่อนไข";
      amt = "ซื้อ " + tradeOf(r, lock);
    }
    if (has(r, "partial")) extra.push("ได้เท่าที่เงินเหลือ (เพดาน " + cap + ")");
    if (has(r, "stale")) extra.push("ราคาล่าสุด " + thShort(r.date));
    return '<div class="sdt-sig sdt-sig-' + kind + (unconfirmed(r) ? " sdt-sig-unc" : "") + '" data-signal="' + r.ticker + '">' +
      '<span class="sdt-sig-top">' + badge + '<b class="sdt-sig-tk">' + r.ticker + '</b><span class="sdt-sig-g">Grade ' + esc(r.grade) + "</span>" +
      (unconfirmed(r) ? '<span class="sdt-sig-flag">' + UNCONFIRMED + "</span>" : "") + "</span>" +
      '<span class="sdt-sig-amt">' + amt + '</span><span class="sdt-sig-why">' + why + "</span>" +
      extra.map(function (x) { return '<span class="sdt-sig-note">' + esc(x) + "</span>"; }).join("") + "</div>";
  }
  function signalsHtml(res, lock, pm) {
    var sells = res.rows.filter(function (r) { return r.action === "SELL" || (r.action === "REDUCE" && !reduceDone(r)); });
    var buys = res.rows.filter(toppedUp).concat(res.rows.filter(function (r) { return r.action === "BUY"; }));
    var waiting = res.rows.filter(function (r) { return has(r, "topup-no-cash"); }).concat(res.rows.filter(function (r) { return r.action === "WAIT"; }));
    var open = res.rows.filter(unjudged);
    function names(list, mark) { return list.map(function (r) { return "<b>" + r.ticker + "</b>" + (mark && r.held ? " (" + TOPUP + ")" : ""); }).join(" · "); }
    // passing but not served, and held but not judged: named, quietly — neither is something to trade
    var wait = waiting.length ? '<p class="sdt-sig-wait">ผ่านครบ 3 เงื่อนไข แต่เงินจัดสรรครบแล้ว: ' + names(waiting, true) + "</p>" : "";
    var unj = open.length ? '<p class="sdt-sig-unj">ถืออยู่แต่ระบบยังไม่ตัดสิน (' + UNJUDGED + " / ไม่มีข้อมูลราคา): " + names(open, false) + "</p>" : "";
    var head = '<h2 class="sdt-sig-h">สัญญาณซื้อ / ขายวันนี้' + (res.asOf ? ' <span class="sdt-sig-asof">จากราคาปิด ' + thLong(res.asOf) + "</span>" : "") + "</h2>";
    if (!sells.length && !buys.length) {
      return '<section class="gc-card gc-neutral sdt-card sdt-signals sdt-sig-quiet" aria-label="สัญญาณซื้อและขายของวันนี้">' + head +
        '<p class="sdt-sig-calm"><b>ไม่มีสัญญาณซื้อหรือขาย</b> ในรอบนี้</p>' + wait + unj + "</section>";
    }
    function side(key, title, list, none, tail) {
      return '<div class="sdt-sig-side sdt-sig-side-' + key + '" data-side="' + key + '"><h3 class="sdt-sig-sh">' + title + " <b>" + list.length + "</b></h3>" +
        (list.length ? '<div class="sdt-sig-list">' + list.map(function (r) { return sigHtml(r, lock, pm); }).join("") + "</div>" : '<p class="sdt-sig-none">' + none + "</p>") + tail + "</div>";
    }
    // the weights are AI Portfolio Manager's, the money is not: ≈ $ and shares are this page's Total Capital × the weight.
    // Said where the figures are, or they read as that portfolio's own (no amount in the line: it stays under the lock)
    var capLine = pm && res.totals.capital != null ? '<p class="sdt-sig-cap">≈ $ และจำนวนหุ้นคิดจาก Total Capital ที่กรอกด้านบน — ' + PM_NAME + " ให้มาเฉพาะน้ำหนัก (%) ไม่ได้ดึงมูลค่าพอร์ตมา</p>" : "";
    return '<section class="gc-card gc-neutral sdt-card sdt-signals sdt-sig-on" aria-label="สัญญาณซื้อและขายของวันนี้">' + head +
      '<div class="sdt-sig-cols">' + side("sell", "ขาย / ลด", sells, "ไม่มีสัญญาณขาย", "") + side("buy", "ซื้อ / เติม", buys, "ไม่มีสัญญาณซื้อ", wait) + "</div>" + unj + capLine + "</section>";
  }

  // ---------------------------------------------------------------- cards + board + table
  // view.pm = the holdings came from AI Portfolio Manager · view.outside = what it holds outside the watchlist
  function resultsHtml(res, view) {
    view = view || {};
    var lock = !!view.locked, pm = !!view.pm, tt = res.totals, c = tt.counts, filter = ST.ACTIONS.indexOf(view.filter) >= 0 ? view.filter : "ALL";
    var rows = filter === "ALL" ? res.rows : res.rows.filter(function (r) { return r.action === filter; });
    var outBp = bp(tt.outsidePct || 0), outside = Array.isArray(view.outside) ? view.outside : [];
    var notice = "";
    if (view.failed && view.failed.length) notice += '<p class="sdt-warn">โหลดราคาไม่ได้ ' + view.failed.length + " ตัว: " + esc(view.failed.join(", ")) + " — กด Refresh / Scan Signals เพื่อลองใหม่" +
      (res.rows.some(unconfirmed) ? " · รายการที่ขึ้นว่า “" + UNCONFIRMED + "” อาจเปลี่ยนเมื่อโหลดได้ครบ" : "") + "</p>";
    if (view.cached) notice += '<p class="sdt-warn">บางตัวใช้ข้อมูลสำรองของเซิร์ฟเวอร์ (ดึงราคาล่าสุดจากแหล่งข้อมูลไม่ได้) — วันที่ของราคาอาจเก่ากว่าปกติ</p>';
    // the warning is about what is HELD (what was typed, or the cap where nothing was): it stays whatever today's SELL /
    // REDUCE would free. Whether there is cash this round is a second fact — it is counted from what stays after them.
    // What is held outside the watchlist (AI Portfolio Manager only) is held all the same: it counts on both sides.
    var heldAll = bp(tt.heldPct) + outBp, keptAll = bp(tt.keptPct) + outBp;
    if (heldAll > 10000) {
      notice += '<p class="sdt-warn sdt-over">น้ำหนักของหุ้นที่ถือรวมกัน ' + weight(heldAll / 100) + (outBp > 0 ? " (รวมหุ้นนอก watchlist " + weight(outBp / 100) + ")" : "") + " — เกิน 100% อยู่ " + weight((heldAll - 10000) / 100) + " · " + OVER_CHECK[pm ? 1 : 0] +
        (tt.overPct > 0 ? (keptAll !== heldAll ? " · หลัง SELL / REDUCE 50% ยังเหลือ " + weight(keptAll / 100) : "") + " · รอบนี้จึงไม่มีเงินเหลือให้ตัวใหม่หรือ" + TOPUP
          : " · เงินที่เหลือรอบนี้คิดจากน้ำหนักหลัง SELL / REDUCE 50% (" + weight(keptAll / 100) + ")") + "</p>";
    }
    if (view.capitalInvalid) notice += '<p class="sdt-warn">กรอกเงินทุนเป็นตัวเลขมากกว่า 0 เพื่อดูจำนวนเงินและจำนวนหุ้น</p>';
    var filters = [["ALL", "ทั้งหมด", res.rows.length]].concat(ST.ACTIONS.map(function (a) { return [a, LABEL[a], c[a]]; })).map(function (f) {
      return '<button type="button" class="sdt-filter sdt-f-' + f[0].toLowerCase() + '" data-filter="' + f[0] + '" aria-pressed="' + (f[0] === filter) + '">' + f[1] + " <b>" + f[2] + "</b></button>";
    }).join("");
    var body = rows.map(function (r) { return rowHtml(r, lock, pm); }).join("");
    if (!rows.length) body = '<tr><td class="sdt-none" colspan="' + COLS.length + '">ไม่มีรายการ ' + esc(LABEL[filter]) + " ในรอบนี้</td></tr>";
    if (filter === "ALL") {
      // not a stock of the model: one row for all of it, so the Target Weight column still adds up to 100%
      if (outBp > 0) {
        body += '<tr class="sdt-row sdt-outside"><td><span class="sdt-badge sdt-b-watch">นอกระบบ</span></td><td class="sdt-tkcell"><b>หุ้นนอก watchlist</b><small class="sdt-note">' +
          (outside.length ? "<span>" + outside.map(function (o) { return esc(o.ticker) + " " + (o.weightPct != null && o.weightPct > 0 ? weight(o.weightPct) : "(ไม่มีมูลค่า)"); }).join(", ") + "</span> " : "") +
          "<span>ถืออยู่ใน " + PM_NAME + " · ไม่มีสัญญาณในหน้านี้</span> <span>ไม่นับเป็นเงินสด</span></small></td>" +
          "<td></td><td></td><td></td><td></td><td></td>" +
          '<td class="gc-cell-num">' + weight(outBp / 100) + '</td><td class="gc-cell-num">' + usd(tt.capital != null ? Math.round(tt.capital * outBp / 100) / 100 : null, lock) + "</td><td></td></tr>";
      }
      body += '<tr class="sdt-row sdt-cash"><td><span class="sdt-badge sdt-b-cash">CASH</span></td><td class="sdt-tkcell"><b>Cash / SGOV</b><small class="sdt-note">เงินที่ยังไม่ได้จัดสรร</small></td>' +
        "<td></td><td></td><td></td><td></td><td></td>" +
        '<td class="gc-cell-num">' + weight(tt.cashPct) + '</td><td class="gc-cell-num">' + usd(tt.cashUsd, lock) + "</td><td></td></tr>";
    }
    return signalsHtml(res, lock, pm) + '<section class="sdt-summary">' +
      '<article class="gc-card gc-neutral gc-tile sdt-sum"><span class="sdt-sum-t">Total Invested in Stocks</span><b class="gc-num gc-num-m">' + weight(tt.investedPct) + '</b><span class="sdt-sum-usd">' + usd(tt.investedUsd, lock) + "</span>" +
      (outBp > 0 ? '<span class="sdt-sum-out">+ นอก watchlist ' + weight(outBp / 100) + "</span>" : "") + "</article>" +
      '<article class="gc-card gc-neutral gc-tile sdt-sum"><span class="sdt-sum-t">Cash / SGOV Reserve</span><b class="gc-num gc-num-m">' + weight(tt.cashPct) + '</b><span class="sdt-sum-usd">' + usd(tt.cashUsd, lock) + "</span></article>" +
      '<article class="gc-card gc-neutral gc-tile sdt-sum"><span class="sdt-sum-t">สัญญาณวันนี้</span><div class="sdt-counts">' +
      COUNTS.map(function (a) { return '<div class="sdt-count sdt-c-' + a.toLowerCase() + '"><span>' + a + '</span><b class="gc-num gc-num-s" data-count="' + a + '">' + c[a] + "</b></div>"; }).join("") +
      "</div></article></section>" +
      boardHtml(res, pm) +
      '<section class="gc-card gc-neutral sdt-card">' + notice +
      '<div class="sdt-filters" role="group" aria-label="กรองตาม Action">' + filters + "</div>" +
      '<div class="gc-table-wrap" tabindex="0" aria-label="ตารางสัญญาณ System Daily Trading"><table class="gc-table sdt-table"><thead><tr>' +
      COLS.map(function (h, i) { return "<th" + (i >= 3 ? ' class="gc-cell-num"' : "") + ">" + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" + body + "</tbody></table></div>" +
      '<p class="sdt-legend sdt-tnote">Target Weight · Target Allocation · Est. Shares = ขนาดของทั้งสถานะหลังทำตามสัญญาณ — แถว REDUCE 50% และ' + TOPUP + " บอกจำนวนที่ต้องขายออก / ซื้อเพิ่มไว้ใต้ชื่อหุ้น</p></section>";
  }
  // waiting for the closes — or, with those in, for AI Portfolio Manager to say what is held
  function loadingHtml(pmOnly) { return '<div class="mc-empty gc-card gc-neutral"><strong>' + (pmOnly ? PM_READING : "กำลังสแกนสัญญาณจากราคาปิดของ " + tickers().length + " ตัว…") + "</strong></div>"; }
  function errorHtml() {
    return '<div class="gc-card gc-neutral sdt-card sdt-err"><strong>โหลดราคาไม่ได้</strong><p>ดึงราคาปิดจากเซิร์ฟเวอร์ของเว็บไม่ได้เลยสักตัว ลองใหม่อีกครั้ง</p><button type="button" class="gc-btn sdt-retry">ลองใหม่</button></div>';
  }
  var RULES_HTML = '<details class="gc-card gc-neutral sdt-card sdt-rules"><summary>กติกาของ Model 7C (Daily EOD + Scale Out 50%)</summary>' +
    "<ul><li><b>หุ้นที่ถืออยู่:</b> SELL เมื่อ Close ≤ SMA 200 — ขายออกทั้งหมด · REDUCE 50% เมื่อ EMA 12 ≤ EMA 26 แต่ Close ยังเหนือ SMA 200 — ลดให้เหลือครึ่งหนึ่งของเพดานเกรด (เช่นเกรด 15% เหลือ 7.5%) ส่วนที่เหลือถือต่อ ถ้าถืออยู่ไม่เกินครึ่งแล้วไม่ต้องลดเพิ่ม · HOLD เมื่อ EMA 12 &gt; EMA 26 และ Close &gt; SMA 200 (ไม่ขายเพราะ ROC ติดลบ หรือเพราะตัวอื่นคะแนนสูงกว่า)</li>" +
    "<li><b>" + TOPUP + ":</b> หุ้นที่ HOLD และถือต่ำกว่าเพดานเกรด (เช่นเคยถูก REDUCE 50%) ถ้าผ่านครบ 3 ข้อ — EMA 12 &gt; EMA 26 และ Close &gt; SMA 200 และ ROC 63 วัน &gt; 0 — และยังมีเงินเหลือ จะได้เติมจนไม่เกินเพดานเกรดและไม่เกินเงินที่เหลือ · หุ้นที่ถืออยู่ได้เติมก่อนหุ้นเข้าใหม่เสมอ ไม่ว่าเกรดไหน (ในกลุ่มที่" + TOPUP + "ด้วยกันเรียงตามเกรด แล้วตาม Momentum Score) · ระบบรู้ว่าถือต่ำกว่าเพดานจากน้ำหนักที่ถือ ตัวที่ไม่มีน้ำหนักถูกนับว่าถือเต็มเพดาน · ลดหรือเติมแล้วให้แก้มูลค่าที่หน้า " + PM_NAME + " (หรือน้ำหนักที่กรอกเอง) ไม่อย่างนั้นสัญญาณเดิมจะขึ้นซ้ำ</li>" +
    "<li><b>เงินที่เหลือ:</b> 100% − น้ำหนักเป้าหมายของหุ้นที่ถือ (HOLD = ที่ถืออยู่ · REDUCE 50% = ครึ่งหนึ่งของเพดานเกรด หรือเท่าที่ถืออยู่ถ้าน้อยกว่านั้น · SELL = 0) − หุ้นที่ถืออยู่นอก watchlist · ใช้น้ำหนักที่ถือจริง ตัวที่ไม่มีน้ำหนักนับตามเพดานของเกรด · ถ้าน้ำหนักที่ถือรวมกันเกิน 100% หน้าจะเตือน — และถ้าหลัง SELL / REDUCE 50% ยังเกินอยู่ รอบนั้นไม่มีตัวใหม่หรือ" + TOPUP + "</li>" +
    "<li><b>เข้าใหม่:</b> หลัง" + TOPUP + "หุ้นที่ถืออยู่แล้ว เงินที่เหลือไล่ตามลำดับเกรด (ค่าเริ่มต้น A → B → C) · ในเกรดเดียวกันเรียงตาม Momentum Score (0.5 × ROC 63 วัน + 0.5 × ROC 126 วัน) · BUY เมื่อ EMA 12 &gt; EMA 26 และ Close &gt; SMA 200 และ ROC 63 วัน &gt; 0 · ได้น้ำหนัก min(เพดานเกรด, เงินที่เหลือ) จนเงินหมด (หยุดเมื่อเหลือไม่เกิน 0.1%)</li>" +
    "<li><b>ที่มาของหุ้นที่ถือ:</b> ค่าเริ่มต้นดึงหุ้นที่ถือและน้ำหนักจากหน้า " + PM_NAME + " (อ่านอย่างเดียว หน้านี้ไม่แก้อะไรที่นั่น) — น้ำหนัก = มูลค่าที่ถือ ÷ (หุ้นต่างประเทศที่ถือ + เงินสดรอซื้อ) · หุ้นที่ถืออยู่นอก watchlist ไม่มีสัญญาณและไม่นับเป็นเงินสด · SGOV นับเป็นเงินสด · เลือก “กรอกเอง” ได้ และหน้าจะใช้ค่าที่กรอกเองพร้อมแจ้งเตือนเมื่ออ่านจากหน้านั้นไม่ได้</li>" +
    "<li><b>เกรดและเพดาน:</b> ค่าเริ่มต้น Grade A 15% · Grade B 8% · Grade C 5% ต่อตัว — ย้ายหุ้นข้ามเกรด เปลี่ยนเพดาน เพิ่มเกรด หรือเรียงลำดับใหม่ได้ที่ “จัดเกรดและเพดานน้ำหนัก” · เงินที่เหลือทั้งหมดอยู่ใน Cash / SGOV</li>" +
    "<li><b>ยังไม่ซื้อ:</b> “" + LABEL.WAIT + "” = ผ่านครบ 3 ข้อแต่เงินจัดสรรครบแล้ว · “" + LABEL.WATCH + "” = ยังไม่ผ่านอย่างน้อย 1 ข้อ ส่วนสรุปด้านบนบอกว่าเป็นข้อไหน</li>" +
    "<li><b>ข้อมูล:</b> ราคาปิดรายวันที่ปิดตลาดแล้วเท่านั้น — ราคาปิดของคืนล่าสุดเริ่มนับตั้งแต่ 07:00 น. ตามเวลาไทย (00:00 UTC ของวันถัดไป) แท่งที่ดึงมาก่อนเวลานั้นไม่นับ · หุ้นที่ประวัติไม่ถึง 200 วันทำการยังไม่มี SMA 200 ข้อนั้นจึงขึ้นเป็น — และยังขึ้น BUY ไม่ได้ · ถ้าถืออยู่ ระบบยังไม่ตัดสิน จะขึ้น “HOLD · " + UNJUDGED + "” คงน้ำหนักเดิม ไม่ขึ้น SELL ไม่ขึ้น REDUCE 50% และไม่" + TOPUP + "</li>" +
    "<li><b>โหลดราคาไม่ครบ:</b> หุ้นที่โหลดราคาไม่ได้จะไม่ขึ้น BUY ไม่ขึ้น SELL และไม่ขึ้น REDUCE 50% — ถ้าถืออยู่จะขึ้น “HOLD · ไม่มีข้อมูล” และนับน้ำหนักเท่าเดิม · ถ้าตัวนั้นอยู่ลำดับก่อน BUY หรือการ" + TOPUP + "ของตัวไหน และอาจได้เงินส่วนนั้นไปแทน รายการนั้นจะขึ้นว่า “" + UNCONFIRMED + "” จนกว่าจะสแกนได้ครบ</li></ul></details>";

  // ---------------------------------------------------------------- drawing + interaction (browser)
  function capitalNow() { return state.capitalInvalid ? null : state.cfg.capital; }
  // What the scan is told is held. AI Portfolio Manager's answer when that is the source and it was read; otherwise
  // what was typed by hand (the chosen source, or the fallback the holdings card announces) — never a mix of the two.
  function pmSource() { return state.cfg.source === "pm"; }
  function pmWaiting() { return pmSource() && state.pm.state !== "ok" && state.pm.state !== "error"; }
  function heldNow() {
    if (pmSource() && state.pm.state === "ok" && state.pm.view) {
      var sp = PM.splitOf(state.pm.view, tickers());
      return { pm: true, holdings: sp.holdings, weights: sp.weights, outsidePct: sp.outsidePct, outside: sp.outside };
    }
    return { pm: false, holdings: state.cfg.holdings, weights: state.cfg.weights, outsidePct: 0, outside: [] };
  }
  // `now` is the scan's own moment, never the moment of drawing: a redraw hours later shows the same closes
  function result(held) {
    held = held || heldNow();
    return ST.scan({ series: state.series, holdings: held.holdings, weights: held.weights, outside: held.outsidePct, capital: capitalNow(), now: state.scanAt, watchlist: watchlistOf(state.cfg) });
  }
  function drawConfig(root, asOf) {
    var el = root.querySelector("#sdtConfig");
    el.innerHTML = configHtml(state.cfg, { asOf: asOf, locked: locked(), loading: state.loading, scannedAt: state.scannedAt, editorOpen: state.editorOpen, resetArmed: state.resetArmed });
    wireConfig(root);
  }
  function drawHoldings(root) {
    var el = root.querySelector("#sdtHoldings");
    el.innerHTML = holdingsHtml(state.cfg, { pm: state.pm, locked: locked() });
    wireHoldings(root);
  }
  function drawResults(root, res) {
    var el = root.querySelector("#sdtResults"), held;
    if (state.error) el.innerHTML = errorHtml();
    else if (!state.loaded) el.innerHTML = loadingHtml(false);
    else if (pmWaiting()) el.innerHTML = loadingHtml(true);   // the closes are in; what is held is not known yet
    else {
      held = heldNow();
      el.innerHTML = resultsHtml(res || result(held), { filter: state.filter, locked: locked(), failed: state.failed, cached: state.cached, capitalInvalid: state.capitalInvalid, pm: held.pm, outside: held.outside });
    }
    wireResults(root);
  }
  // the whole page: the config card is rebuilt, so its capital field shows the stored capital again — whatever
  // unusable text was in it (and the "enter the capital" state that text caused) is gone with the old field
  function draw(root) {
    state.capitalInvalid = false;
    var res = state.loaded && !state.error ? result() : null;
    drawConfig(root, res ? res.asOf : null);
    drawHoldings(root);
    drawResults(root, res);
  }
  // a scan starting or finishing: the results are redrawn, and on the config card only the button and the EOD line
  // change — rewritten in place. Rebuilding the card here would take the keyboard off the button that was just
  // pressed and throw away whatever is half-typed in it. The holdings card is not touched at all: prices change nothing
  // in it (readPm redraws it when AI Portfolio Manager answers).
  function drawScan(root) {
    var res = state.loaded && !state.error ? result() : null;
    var b = root.querySelector("#sdtScan"), a = root.querySelector(".sdt-asof");
    if (b) { b.disabled = state.loading; b.textContent = state.loading ? SCANNING_LABEL : SCAN_LABEL; }
    if (a) a.innerHTML = asofHtml(res ? res.asOf : null, state.scannedAt);
    drawResults(root, res);
  }
  function each(list, fn) { for (var i = 0; list && i < list.length; i++) fn(list[i]); }
  function pickEl(root, sel, attr, val) {
    var found = null;
    each(root.querySelectorAll(sel), function (el) { if (!found && el.getAttribute(attr) === String(val)) found = el; });
    return found;
  }
  // after the card is rebuilt, put the keyboard back on the control the user was working with
  function focusOn(root, sel, attr, val) {
    var el = attr ? pickEl(root, sel, attr, val) : root.querySelector(sel);
    if (el && typeof el.focus === "function") el.focus();
  }
  function say(root, text) { var m = root.querySelector("#sdtEdMsg"); if (m) m.textContent = text; }
  // grade i was renamed or re-capped: rewrite its name / cap wherever the card shows it — no rebuild, so a tap that is
  // already on its way to another control still lands
  function syncGrade(root, i) {
    var g = state.cfg.grades[i], k = String(i);
    each(root.querySelectorAll(".sdt-gname"), function (el) { if (el.getAttribute("data-g") === k) el.textContent = g.name; });
    each(root.querySelectorAll(".sdt-gcap"), function (el) { if (el.getAttribute("data-g") === k) el.textContent = pct(g.cap); });
    each(root.querySelectorAll(".sdt-w"), function (el) { if (state.cfg.gradeOf[el.getAttribute("data-tk")] === g.name) el.setAttribute("placeholder", pct(g.cap)); });
  }
  function wireConfig(root) {
    var cap = root.querySelector("#sdtCapital"), scanBtn = root.querySelector("#sdtScan");
    // unlocked: every valid keystroke counts (the field shows what is stored). Locked: the stored capital is hidden, so a
    // half-typed number must not replace it — nothing changes until the field is committed (blur / Enter).
    function capital(committed) {
      var raw = trim(cap.value), v = parseCapital(raw), lock = locked();
      if (lock && !committed) return;
      if (v != null) {
        state.cfg.capital = v; state.capitalInvalid = false; saveConfig(state.cfg);
        if (lock) cap.value = "";   // committed while locked: the number goes back behind the lock, not left on screen
      } else state.capitalInvalid = !(raw === "" && lock);   // blank while locked = keep the stored capital
      drawResults(root);
    }
    if (cap) {
      cap.addEventListener("input", function () { capital(false); });
      cap.addEventListener("change", function () { capital(true); });
    }
    if (scanBtn) scanBtn.addEventListener("click", function () { load(root); });

    // ---- editor: grades and each stock's grade
    var editor = root.querySelector("#sdtEditor");
    if (editor) editor.addEventListener("toggle", function () { state.editorOpen = !!editor.open; });
    // a change of layout (order, number of grades, a stock's grade): save, rebuild the cards, recompute
    function rebuilt(focus) {
      saveConfig(state.cfg);
      draw(root);
      if (focus) focusOn(root, focus[0], focus[1], focus[2]);
    }
    function disarm() {
      if (!state.resetArmed) return;
      state.resetArmed = false;
      var b = root.querySelector(".sdt-g-reset");
      if (b) b.textContent = "คืนค่าเริ่มต้นของ Model 7C (A 15% · B 8% · C 5%)";
    }
    each(root.querySelectorAll(".sdt-g-name"), function (f) {
      f.addEventListener("change", function () {
        var i = Number(f.getAttribute("data-g"));
        disarm();
        if (!GradeOps.rename(state.cfg, i, f.value)) { f.value = state.cfg.grades[i].name; say(root, NAME_HINT); return; }
        f.value = state.cfg.grades[i].name;
        say(root, "");
        saveConfig(state.cfg);
        syncGrade(root, i);
        drawResults(root);
      });
    });
    each(root.querySelectorAll(".sdt-g-cap"), function (f) {
      f.addEventListener("change", function () {
        var i = Number(f.getAttribute("data-g"));
        disarm();
        if (!GradeOps.setCap(state.cfg, i, f.value)) { f.value = pct(state.cfg.grades[i].cap); say(root, CAP_HINT); return; }
        say(root, "");
        saveConfig(state.cfg);
        syncGrade(root, i);
        drawResults(root);
      });
    });
    each(root.querySelectorAll(".sdt-g-up"), function (b) {
      b.addEventListener("click", function () {
        var i = Number(b.getAttribute("data-g"));
        state.resetArmed = false;
        if (GradeOps.move(state.cfg, i, -1)) rebuilt(i - 1 > 0 ? [".sdt-g-up", "data-g", i - 1] : [".sdt-g-down", "data-g", 0]);
      });
    });
    each(root.querySelectorAll(".sdt-g-down"), function (b) {
      b.addEventListener("click", function () {
        var i = Number(b.getAttribute("data-g")), last = state.cfg.grades.length - 1;
        state.resetArmed = false;
        if (GradeOps.move(state.cfg, i, 1)) rebuilt(i + 1 < last ? [".sdt-g-down", "data-g", i + 1] : [".sdt-g-up", "data-g", last]);
      });
    });
    each(root.querySelectorAll(".sdt-g-del"), function (b) {
      b.addEventListener("click", function () {
        state.resetArmed = false;
        if (GradeOps.remove(state.cfg, Number(b.getAttribute("data-g")))) rebuilt([".sdt-g-add"]);
      });
    });
    each(root.querySelectorAll(".sdt-g-add"), function (b) {
      b.addEventListener("click", function () {
        state.resetArmed = false;
        if (GradeOps.add(state.cfg)) rebuilt([".sdt-g-name", "data-g", state.cfg.grades.length - 1]);
        else say(root, "เพิ่มเกรดไม่ได้แล้ว");
      });
    });
    each(root.querySelectorAll(".sdt-g-reset"), function (b) {
      b.addEventListener("click", function () {
        // two taps: the first only asks
        if (!state.resetArmed) { state.resetArmed = true; b.textContent = "กดอีกครั้งเพื่อยืนยัน — เกรดและเพดานที่ตั้งไว้จะหาย"; return; }
        state.resetArmed = false;
        GradeOps.reset(state.cfg);
        rebuilt([".sdt-g-reset"]);
      });
    });
    each(root.querySelectorAll(".sdt-s-grade"), function (s) {
      s.addEventListener("change", function () {
        var tk = s.getAttribute("data-tk");
        state.resetArmed = false;
        if (GradeOps.assign(state.cfg, tk, Number(s.value))) rebuilt([".sdt-s-grade", "data-tk", tk]);
      });
    });
  }
  // the holdings card: where the holdings come from · and, when they are typed by hand, held or not + the weight really held
  function wireHoldings(root) {
    each(root.querySelectorAll(".sdt-src"), function (b) {
      b.addEventListener("click", function () {
        var src = b.getAttribute("data-src");
        if (src === state.cfg.source) return;   // already on: nothing to redraw
        state.cfg.source = src;
        saveConfig(state.cfg);
        // AI Portfolio Manager chosen and no answer of this visit to draw from (never asked, or the last read failed): ask now
        if (src === "pm" && state.pm.state !== "ok" && state.pm.state !== "loading") readPm(root);
        drawHoldings(root);
        drawResults(root);
        focusOn(root, ".sdt-src", "data-src", src);
      });
    });
    each(root.querySelectorAll(".sdt-tk"), function (b) {
      if (b.getAttribute("data-held") != null) return;   // read from AI Portfolio Manager: text, not a toggle
      b.addEventListener("click", function () {
        var tk = b.getAttribute("data-tk");
        state.cfg.holdings = toggleHolding(state.cfg.holdings, tk);
        var on = state.cfg.holdings.indexOf(tk) >= 0;
        if (!on) delete state.cfg.weights[tk];   // sold: the old weight must not come back when it is bought again
        saveConfig(state.cfg);
        b.setAttribute("aria-pressed", String(on));
        var wrap = pickEl(root, ".sdt-wl", "data-tk", tk), field = pickEl(root, ".sdt-w", "data-tk", tk);
        if (wrap) wrap.hidden = !on;
        if (field && !on) { field.value = ""; field.setAttribute("aria-invalid", "false"); }
        var n = root.querySelector("#sdtHeldCount");
        if (n) n.textContent = String(state.cfg.holdings.length);
        drawResults(root);
      });
    });
    each(root.querySelectorAll(".sdt-w"), function (f) {
      f.addEventListener("input", function () {
        // a number field hands over "" for text it cannot read ("-", "1e", "12,5") and flags it — a typo, not "cleared"
        var tk = f.getAttribute("data-tk"), v = f.validity && f.validity.badInput ? undefined : parseWeight(f.value);
        f.setAttribute("aria-invalid", String(v === undefined));
        if (v === undefined || state.cfg.holdings.indexOf(tk) < 0) return;   // not a weight: what is stored stays
        if (v == null) delete state.cfg.weights[tk]; else state.cfg.weights[tk] = v;
        saveConfig(state.cfg);
        drawResults(root);
      });
    });
  }
  function wireResults(root) {
    each(root.querySelectorAll(".sdt-filter"), function (b) {
      b.addEventListener("click", function () { state.filter = b.getAttribute("data-filter"); drawResults(root); });
    });
    each(root.querySelectorAll(".sdt-retry"), function (b) { b.addEventListener("click", function () { load(root); }); });
  }

  // ---------------------------------------------------------------- data
  function getJson(url) { return fetch(url).then(function (r) { return r && r.ok ? r.json() : null; }).catch(function () { return null; }); }
  // Which bars are closes is decided HERE, once, as each answer arrives — against the time the SERVER fetched the bars
  // (fetchedAt: a CDN copy or the server's backup is older than its arrival · this computer's clock can be wrong either
  // way, so it is only the fallback when the stamp is missing). Deciding at draw time would let a bar fetched mid-session
  // pass for that day's close once the clock moves on.
  function fetchAll() {
    var list = tickers(), out = {}, k = 0;
    function next() {
      if (k >= list.length) return Promise.resolve();
      var tk = list[k++];
      return getJson("/api/ohlc?symbol=" + encodeURIComponent(tk) + "&days=" + DAYS).then(function (j) {
        var arrived = Date.now(), fetched = j && typeof j.fetchedAt === "string" ? Date.parse(j.fetchedAt) : NaN;
        var at = isFinite(fetched) ? fetched : arrived;
        var bars = j && Array.isArray(j.bars) ? j.bars : [];
        out[tk] = { series: ST.cleanSeries(bars, at), at: at, cached: !!j && j.sourceType === "SERVER_CACHED_DATA" };
      }).then(next);
    }
    var workers = [];
    for (var i = 0; i < PARALLEL; i++) workers.push(next());
    return Promise.all(workers).then(function () { return out; });
  }
  // ---- AI Portfolio Manager: what is held and what it weighs. READ ONLY — two plain GETs (api-auth.js adds the password
  //      header to same-origin /api/ calls); nothing is ever sent, and the money in the answers never reaches the page
  //      (system-trading-pm.js hands back tickers and percentages).
  var BAD_ANSWER = "รูปแบบคำตอบไม่ถูกต้อง";
  function failText(res, err) {
    if (err) return /Failed to fetch|NetworkError|network/i.test(String((err && err.message) || err)) ? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" : String((err && err.message) || err || "ไม่ทราบสาเหตุ");
    if (res && res.status === 401) return "ต้องใส่รหัสผ่านก่อน (HTTP 401)";
    return "HTTP " + (res ? res.status : "?");
  }
  function pmGet(url) {
    var p;
    try { p = fetch(url, { cache: "no-store" }); } catch (e) { p = Promise.reject(e); }
    return Promise.resolve(p).then(function (r) {
      if (!r || !r.ok) throw { res: r || null };
      return Promise.resolve(r.json()).then(null, function () { throw new Error(BAD_ANSWER); });
    });
  }
  var pmSeq = 0;
  // Both answers or nothing: one of them alone would give weights against the wrong total. A read that fails is said
  // out loud by the holdings card and the hand-typed holdings are used — the previous answer is never kept in its place.
  // While a re-read is on its way the last good answer stays on screen.
  function readPm(root) {
    var seq = ++pmSeq;
    if (state.pm.state !== "ok") state.pm = { state: "loading", view: null, at: null, error: null };
    return Promise.all([pmGet(PM_HOLDINGS_URL), pmGet(PM_PORTFOLIO_URL)]).then(function (got) {
      var rows = got[0] && got[0].data, at = null;
      if (!Array.isArray(rows) || !got[1] || typeof got[1] !== "object") throw new Error(BAD_ANSWER);
      try { at = new Date().toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }); } catch (e) { at = null; }
      return { state: "ok", view: PM.viewOf(rows, got[1]), at: at, error: null };
    }).then(null, function (err) {
      var hasRes = !!err && Object.prototype.hasOwnProperty.call(err, "res");
      return { state: "error", view: null, at: null, error: hasRes ? failText(err.res, null) : failText(null, err) };
    }).then(function (next) {
      if (seq !== pmSeq) return;   // a newer read was started after this one: its answer is the one that counts
      state.pm = next;
      if (!pmSource()) return;     // the hand-typed holdings are on screen: nothing there depends on this answer
      drawHoldings(root);
      drawResults(root);
    });
  }
  function load(root) {
    if (state.loading && state.done) return state.done;   // one scan at a time: a second tap joins the running one
    if (!state.cfg) state.cfg = loadConfig();
    // first call: put the page's parts in place (config bar · holdings · results — each is redrawn on its own afterwards)
    var mounted = root.querySelector("#sdtConfig"), first = !mounted || !mounted.innerHTML;
    if (first) root.innerHTML = '<div id="sdtConfig"></div><div id="sdtHoldings"></div><div id="sdtResults"></div>' + RULES_HTML;
    state.loading = true;
    state.error = false;
    // what is held is read again with every scan. The scan does not wait for it (a read that never answers must not
    // keep the button disabled): each finishes on its own and draws what it changed.
    var wasReading = state.pm.state === "loading";
    var reading = pmSource() ? readPm(root) : null;
    if (first) draw(root);
    else {
      if (reading && state.pm.state === "loading" && !wasReading) drawHoldings(root);   // a retry after a failed read: the card says it is reading again
      drawScan(root);
    }
    var scan = fetchAll().then(function (got) {
      var series = {}, failed = [], cached = false, at = 0;
      tickers().forEach(function (tk) {
        var g = got[tk];
        if (g && g.series.length) { series[tk] = g.series; if (g.cached) cached = true; if (g.at > at) at = g.at; } else failed.push(tk);
      });
      state.loading = false;
      state.error = failed.length === tickers().length;
      // scanAt = the latest moment any series was judged at → the engine's own cleaning keeps every bar kept here
      if (!state.error) { state.series = series; state.failed = failed; state.cached = cached; state.loaded = true; state.scanAt = at; }
      try { state.scannedAt = new Date().toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }); } catch (e) { state.scannedAt = null; }
      drawScan(root);
    });
    state.done = Promise.all([scan, reading]);
    return state.done;
  }
  function boot() { var root = document.getElementById("sdtRoot"); if (root) load(root); }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
    // privacy.js fires this on lock / unlock → redraw so the money cells and the capital field follow
    document.addEventListener("portfolio-privacy-changed", function () {
      var root = document.getElementById("sdtRoot");
      if (root && state.cfg) draw(root);
    });
  }

  window.SystemDailyTradingPage = { STORE: STORE, loadConfig: loadConfig, saveConfig: saveConfig, cleanConfig: cleanConfig, watchlistOf: watchlistOf, toggleHolding: toggleHolding,
    parseCapital: parseCapital, parseWeight: parseWeight, grades: GradeOps, configHtml: configHtml, holdingsHtml: holdingsHtml, resultsHtml: resultsHtml, notesOf: notesOf, load: load };
})();
