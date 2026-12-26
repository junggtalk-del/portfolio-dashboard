(function () {
  "use strict";
  // ============================================================
  // System Daily Trading (/system-daily-trading) — Model 7C: Daily EOD + Scale Out 50% · 2026-12-16
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md
  //   alert       round six: the signals that ask for a trade, in the first 3 trading days of their signal — at the very
  //               top, large (the user: "ให้มีการ alert เมื่อครบทุกเงื่อนไข โดยให้เน้นแสดงทันที และค้างไว้ 3 วันแรก") · the
  //               same list is kept for the menu's count (system-trading-store.js · app-navigation.js). Once a scan has
  //               judged the stocks the card stays in its place with no alert too: calm, "ยังไม่มีสัญญาณใหม่", naming the
  //               latest signal past its 3 days (the user, 2026-12-17: "ฉันหาไม่เจอนะ หรือ มันมี แต่ยังไม่เกิด")
  //   config      "Refresh / Scan Signals" + the EOD date
  //               editor (folded): the tickers watched (add / remove — round six), grades in priority order — name,
  //               target weight, OK band, add / remove / reorder — and each stock's grade
  //   holdings    a card of its own, with two sources (the user, round four: "ดึงน้ำหนักที่ถือจาก … AI Portfolio Manager"):
  //               AI Portfolio Manager (the default) — what that page holds and what it weighs, read only
  //               typed by hand — which of the stocks watched are held, what each really weighs (blank = its grade's
  //               target), and the capital in baht
  //   signals     today's SELL / REDUCE 50% and BUY / เติมกลับ, large, above everything else (the user: "ให้แสดงให้ชัดเจนเด่นๆ")
  //   cards       invested · Cash / SGOV — NOW, the same figures AI Portfolio Manager prints (round six: "จำนวนเงินควร
  //               เท่ากัน ทั้งส่วนของการลงทุน และเงินสด"), with what they become after today's signals · BUY / SELL / REDUCE /
  //               HOLD counts
  //   board       where every stock stands: held · meets the conditions · does not yet (which of the three is missing)
  //   table       one row per stock, grouped SELL → REDUCE 50% → BUY → HOLD → รอเงิน → ไม่ครบเงื่อนไข, filterable · target
  //               weight and baht, no share-count column (the user, 2026-12-17: "Est. Shares เอาออกได้เลย") — share counts
  //               stay with the amounts to trade (signal cards · under a REDUCE 50% / เติมกลับ ticker)
  //   A held stock: SELL (Close ≤ SMA 200, all of it) · REDUCE 50% (EMA 12 ≤ EMA 26 above SMA 200: down to half its grade's
  //   target — shown "done" once it weighs no more than that) · HOLD — and a HOLD BELOW its grade's OK band that meets the
  //   three entry conditions is topped back up to the target while cash is left, before any new entry ("เติมกลับ": still a
  //   HOLD, with a raised target). Inside the band a HOLD needs nothing; above it the page only says so (round five: the
  //   user's bands A 10–15 · B 7–10 · C 3–6 around the targets 15 / 8 / 5).
  //   A held stock whose signals are not complete (no SMA 200 yet · no price) is not judged: HOLD, weight kept.
  //   trades      round seven (the user, 2026-12-17: "อยาก track ได้ด้วยว่า กำไร ขาดทุน แต่ละไม้เท่าไหร่ แล้วรวมทั้งหมด"): the real
  //               fills, kept with Decision Journal's trades, as round trips with their profit in the broker's baht, the
  //               win rate, price vs the signal and "the system, exactly" — system-daily-trading-trades.js draws it in two
  //               slots of its own; a signal tile's "บันทึกว่าทำแล้ว" opens its form. The journal document is the one
  //               thing this page writes (never AI Portfolio Manager).
  // Rules live in system-trading-engine.js (window.SystemTrading). What is kept, fetched and read lives in
  // system-trading-store.js (window.SystemTradingStore). This file draws.
  // Fetching (round six — the user: "ไม่ต้อง load ดึงค่าทุกครั้งที่เข้ามาให้จำค่าเดิมเอาไว้"): opening the page shows the
  //   last scan kept in this browser (BigCache sdt_scan_v1) and AI Portfolio Manager's last read (sdt_pm_v1) at once,
  //   and re-reads AI Portfolio Manager quietly (two GETs — no price is fetched). Prices are fetched only by "Refresh /
  //   Scan Signals" here, or by Load Latest Data on any page (this page's own scan while it is open). Nothing kept → the
  //   page says so and waits for the button.
  //   /api/ohlc?symbol=<T>&days=420 per ticker (Yahoo through our server · ~288 trading days). A bar counts as a close
  //   from 00:00 UTC of the next day, judged once on arrival against the server's fetchedAt — the kept series never
  //   changes until the next scan.
  // AI Portfolio Manager: GET /api/portfolio-holdings + GET /api/portfolio, turned into percentages — and the baht figures
  //   that page prints for the sleeve — by system-trading-pm.js (the PM page's own filter and base). Read only — this page
  //   never writes there. Stocks held outside the watchlist go to the engine as `outside` (no signal, not cash). A read
  //   that fails keeps the last good one, said with its time; with none at all the hand-typed holdings are used, said out
  //   loud — they are never mixed with PM's.
  // Money (round five — the user: "เปลี่ยนเป็นเงินบาท"): every amount is baht. With AI Portfolio Manager as the source the
  //   capital is that page's own Portfolio Value of the foreign-stock sleeve (view.baseValue — the base its weights are
  //   measured against); typed by hand it is the capital typed in the holdings card. The two are never mixed. Closes are
  //   US dollars, so a share count needs USD/THB: the ECB rate from frankfurter.dev (the site's usual source — see
  //   holding-revalue.js), once a day, fetched with a scan, kept in localStorage sdtFx_v1. No rate = baht amounts without
  //   share counts.
  // Config: localStorage sdtConfig_v2 = { capitalThb, grades: [{ name, cap, min, max }], gradeOf, holdings, weights, source,
  //   tickers? } (this browser only · see system-trading-store.js). holdings / weights / capitalThb are the hand-typed
  //   ones — kept while the source is AI Portfolio Manager.
  // Privacy Lock: the capital, every baht amount and every share count are the user's money → masked while locked
  //   (฿XXX / XXX — the figure is never put in the page); prices, percentages (PM's weights too, as on the PM page),
  //   the exchange rate and signals stay. No ฿ ever goes into a title or an aria-label (the lock cannot mask those).
  // BUY / SELL / REDUCE / HOLD are this page's own action words (the user's spec) — other pages keep their wording.
  // ============================================================
  var ST = window.SystemTrading;
  var PM = window.SystemTradingPM;      // system-trading-pm.js: AI Portfolio Manager's two answers → percentages
  var S = window.SystemTradingStore;    // system-trading-store.js: the config, what is kept, what is fetched
  // system-daily-trading-trades.js (round seven): the real trades card — fills kept with Decision Journal, round trips,
  // profit in the broker's baht. Its two slots (#sdtTrades · #sdtTrForm) are its own; this file hands it the kept closes,
  // the rate and the lock, and opens its form from a signal tile ("บันทึกว่าทำแล้ว"). Absent → the page works without it.
  var TR = window.SystemDailyTradingTrades || null;
  // system-daily-trading-vs.js (2026-12-19): the real portfolio (AI Portfolio Manager) vs the one Model 7C runs by itself
  // from the same start — its own card and form, its own document (?doc=sdtport). Not loaded (the menu's background
  // scan, an older copy) → no card, and nothing below asks for it.
  var VS = window.SystemDailyTradingVs || null;
  var PM_NAME = "AI Portfolio Manager", PM_PAGE = "/portfolio-manager";
  var NAME_MAX = S.NAME_MAX;
  var MO = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  var COLS = ["Action", "Ticker", "Grade", "Close ($)", "EMA 12 vs 26", "vs SMA 200 (%)", "ROC 3M (%)", "จาก High 1 ปี (%)", "Target Weight (%)", "Target Allocation (฿)"];
  var UNCONFIRMED = "ยังไม่ยืนยัน";
  // what a row's action is called on the page: the spec's own words, and plain Thai for the two "not bought" states
  var LABEL = { SELL: "SELL", REDUCE: "REDUCE 50%", BUY: "BUY", HOLD: "HOLD", WAIT: "รอเงิน", WATCH: "ไม่ครบเงื่อนไข" };
  var COUNTS = ["BUY", "SELL", "REDUCE", "HOLD"];   // the "signals today" card
  var TOPUP = "เติมกลับ";                           // a HOLD below its grade's OK band, topped back up to the target
  var BAND = "ช่วงโอเค";                            // the weights at which a held stock needs nothing (the user: "ถือว่าโอเค")
  var TARGET = "น้ำหนักเป้า";                       // a grade's cap: what a BUY and a top-up aim at, what REDUCE 50% halves
  var UNJUDGED = "สัญญาณไม่ครบ";                    // a held stock with no SMA 200 yet: left as it is
  // an alert's kind as the page names it (round six)
  // Dip (2026-12-26): the dip's own two signals — a stock not held bought at −35% from its 1-year high · its tranche sold
  var DIP_LABEL = { DIP: "ซื้อ Dip", DIPSELL: "ขาย Dip" };
  var ALERT_LABEL = { SELL: LABEL.SELL, REDUCE: LABEL.REDUCE, BUY: LABEL.BUY, TOPUP: TOPUP, DIP: DIP_LABEL.DIP, DIPSELL: DIP_LABEL.DIPSELL };
  var ALERT_BADGE = { SELL: "sell", REDUCE: "reduce", BUY: "buy", TOPUP: "hold sdt-b-topup", DIP: "buy sdt-b-dip", DIPSELL: "sell sdt-b-dip" };
  function isDipKind(k) { return k === "DIP" || k === "DIPSELL"; }
  // the id of a signal's tile (and the key of its alert): the stock's own · a dip's has "-dip" after it
  function sigKey(tk, k) { return tk + (isDipKind(k) ? "-dip" : ""); }
  // wording that depends on where the holdings come from: [typed by hand, AI Portfolio Manager]
  var NO_WEIGHT = ["ไม่ได้กรอกน้ำหนักที่ถือ", "ไม่มีมูลค่าใน " + PM_NAME];   // [typed by hand, read from AI Portfolio Manager]
  var ASSUMED = [NO_WEIGHT[0] + " — นับตาม" + TARGET + " ", NO_WEIGHT[1] + " — นับตาม" + TARGET + " "];
  // after acting on a REDUCE or a top-up the held weight must follow, or the same signal comes back
  var ENTER_HINT = ["กรอกน้ำหนักใหม่ที่ Current Holdings", "แก้มูลค่าที่หน้า " + PM_NAME];
  var NONE_HELD = ["ยังไม่ได้เลือกหุ้นที่ถือ", "ไม่มีหุ้นใน watchlist ที่ถืออยู่ใน " + PM_NAME];
  var OVER_CHECK = ["ตรวจน้ำหนักที่กรอกใน Current Holdings (ตัวที่เว้นว่างถูกนับตาม" + TARGET + "ของเกรด)", "ตรวจมูลค่าที่หน้า " + PM_NAME + " (ตัวที่ไม่มีมูลค่าถูกนับตาม" + TARGET + "ของเกรด)"];
  // nothing to size the amounts with: [typed by hand, AI Portfolio Manager]
  var NO_MONEY = { manual: "กรอกเงินทุนทั้งพอร์ต (บาท) ที่ Current Holdings เพื่อดูจำนวนเงินและจำนวนหุ้น — ตอนนี้แสดงเฉพาะน้ำหนัก (%)", pm: PM_NAME + " ยังไม่มีมูลค่าของหุ้นต่างประเทศ — ตอนนี้แสดงเฉพาะน้ำหนัก (%)" };
  var PM_READING = "กำลังอ่านหุ้นที่ถือจาก " + PM_NAME + "…";
  var CHECKS = [["ema", "EMA"], ["sma", "SMA 200"], ["roc", "ROC"]];
  var NAME_HINT = "ชื่อเกรดต้องไม่ว่าง ไม่ซ้ำกับเกรดอื่น และยาวไม่เกิน " + NAME_MAX + " ตัวอักษร";
  var CAP_HINT = TARGET + "ต้องเป็นตัวเลขมากกว่า 0 และไม่เกิน 100";
  var MIN_HINT = "ค่าต่ำสุดของ" + BAND + "ต้องมากกว่า 0 และไม่เกิน" + TARGET;
  var MAX_HINT = "ค่าสูงสุดของ" + BAND + "ต้องไม่น้อยกว่า" + TARGET + " และไม่เกิน 100";
  var RESET_LABEL = "คืนค่าเริ่มต้นของ Model 7C (หุ้น 19 ตัว · เป้า A 15% · B 8% · C 5% · " + BAND + " 10–15 · 7–10 · 3–6)";
  // why a ticker could not be added (system-trading-store.js TickerOps.add → why)
  var ADD_HINT = {
    format: "ใส่ ticker หุ้นสหรัฐ เช่น CRWD หรือ BRK-B (ตัวอักษรภาษาอังกฤษ ตัวเลข และขีด ไม่เกิน 10 ตัว ขึ้นต้นด้วยตัวอักษร)",
    cash: "SGOV นับเป็นเงินสดของระบบ (Cash / SGOV) จึงไม่ติดตามเป็นหุ้น",
    already: "ติดตามอยู่แล้ว",
    full: "ติดตามได้สูงสุด " + S.MAX_TICKERS + " ตัว — เลิกติดตามตัวอื่นก่อน",
    crypto: "เป็นคริปโต — สัญญาณอยู่ในการ์ดคริปโตแล้ว ไม่ติดตามเป็นหุ้น"
  };
  // series = closes kept from the last scan (cleaned when they arrived) · scanAt = the moment that scan's bars were judged
  //   at (the `now` of every redraw) · scannedAt = when it ran (ms) · restoring = the kept scan is being read back
  // pm = AI Portfolio Manager: idle (never asked) · loading (no answer yet) · ok (view = percentages; `kept` = the last
  //   good read while a re-read failed, its `error` said) · error · `at` = when it was read (ms)
  // fx = the USD/THB rate the share counts use: { thb, date } · null = none could be had
  var state = { cfg: null, series: {}, failed: [], cached: false, loaded: false, loading: false, done: null, error: false, filter: "ALL", capitalInvalid: false,
    scannedAt: null, scanAt: null, restoring: false, opened: null, editorOpen: false, resetArmed: false,
    pm: { state: "idle", view: null, at: null, error: null }, fx: null, lastRes: null, sync: null, crypto: null, scanMeta: null };
  // scanMeta (2026-12-19) = what system-trading-store.js needsScan judges the scan on screen by ({ ok, tickers, oldestAt,
  //   scanAt, scannedAt }) · null = no scan — the real vs system card starts only on a scan that is not out of date
  // crypto (2026-12-18) = the coins' part of the scan on screen (system-trading-store.js: rec.crypto) · null = none yet
  // sync (2026-12-18) = the "two sets of settings" card: null = nothing to say · { conflict (system-trading-store.js
  //   conflictOf), busy: null | "push" | "adopt", msg } · { done: text } once the user picked a set

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function trim(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, ""); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  // the tickers watched (round six: the user adds and removes them) — Model 7C's 19 until the config is read
  function tickers() { return state.cfg && Array.isArray(state.cfg.tickers) ? state.cfg.tickers : S.DEFAULT_TICKERS; }
  function locked() {
    try { return Boolean(window.PortfolioPrivacy && typeof window.PortfolioPrivacy.isLocked === "function" && window.PortfolioPrivacy.isLocked()); }
    catch (e) { return false; }
  }

  // ---------------------------------------------------------------- config (system-trading-store.js · this browser)
  var parseCapital = S.parseCapital, parseWeight = S.parseWeight, parseCap = S.parseCap;
  var cleanConfig = S.cleanConfig, loadConfig = S.loadConfig, watchlistOf = S.watchlistOf, tickersIn = S.tickersIn;
  // round eight (2026-12-17): every save is followed — once the saves stop — by the copy the phone page /signals scans
  // with (system-trading-store.js publishConfig: no baht in it · a browser with older settings never overwrites it)
  // — and what that publish answers shows or clears the "two sets of settings" card (2026-12-18)
  function saveConfig(cfg) { S.saveConfig(cfg); S.schedulePublish(function (res) { if (pageRoot) onPublished(pageRoot, res); }); }
  var GradeOps = S.GradeOps, TickerOps = S.TickerOps;
  function toggleHolding(holdings, tk) { return S.toggleHolding(holdings, tk, tickers()); }

  // ---------------------------------------------------------------- formats
  function thLong(d) { var p = d.split("-"); return (+p[2]) + " " + MO[+p[1] - 1] + " " + (+p[0] + 543); }
  function thShort(d) { var p = d.split("-"); return (+p[2]) + " " + MO[+p[1] - 1]; }
  function price(v) { return v == null ? "—" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function signed(v) { return v == null ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2) + "%"; }
  function pct(v) { return String(Math.round(v * 100) / 100); }
  function weight(v) { return pct(v) + "%"; }
  // the user's money, in whole baht: masked under Privacy Lock (the figure itself is never written out)
  function baht(v, lock) {
    if (v == null) return "—";
    if (lock) return "฿XXX";
    return "฿" + Math.round(v).toLocaleString("en-US");
  }
  // a grade's OK band as numbers ("10–15" · one number when both ends are the same) — the caller adds the %
  function bandNums(g) { return g.min === g.max ? pct(g.min) : pct(g.min) + "–" + pct(g.max); }
  function bandText(g) { return bandNums(g) + "%"; }
  function shares(v, lock) { return v == null ? "—" : lock ? "XXX" : v.toLocaleString("en-US", { maximumFractionDigits: 2 }); }
  // a percentage the way AI Portfolio Manager prints its invested · cash pair: one decimal (round six)
  function pct1(v) { return v == null ? "—" : v.toFixed(1) + "%"; }
  // a moment of this computer's clock (ms), as the page says it: "08:15" today · "16 ธ.ค. 08:15" on another day — what is
  // kept lasts across visits, so an older one names its day
  function stamp(ms) {
    if (typeof ms !== "number" || !isFinite(ms)) return null;
    var d = new Date(ms), now = new Date(), time = "";
    try { time = d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }); } catch (e) { time = ""; }
    var same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return (same ? "" : d.getDate() + " " + MO[d.getMonth()] + " ") + time;
  }

  // ---------------------------------------------------------------- holdings card
  // Everything that shows grade i's name carries class sdt-gname + data-g="i"; its target: sdt-gcap; its OK band: sdt-gband.
  // A rename, a new target or a new band rewrites those in place (syncGrade) — a card is only rebuilt when the layout changes.
  function gname(i, g, tag) { return "<" + tag + ' class="sdt-gname" data-g="' + i + '">' + esc(g.name) + "</" + tag + ">"; }
  // the stocks watched, grade by grade; item(ticker, grade) draws one of them
  function gradeGroups(cfg, item) {
    return cfg.grades.map(function (g, i) {
      var items = tickersIn(cfg, g.name).map(function (tk) { return '<span class="sdt-hold-item">' + item(tk, g) + "</span>"; }).join("");
      return '<div class="sdt-grade"><span class="sdt-grade-t">Grade ' + gname(i, g, "b") + ' · เป้า <b class="sdt-gcap" data-g="' + i + '">' + pct(g.cap) + "</b>% ต่อตัว · " + BAND +
        ' <b class="sdt-gband" data-g="' + i + '">' + bandNums(g) + "</b>%</span>" +
        '<div class="sdt-tks">' + (items || '<span class="sdt-grade-none">ยังไม่มีหุ้นในเกรดนี้</span>') + "</div></div>";
    }).join("");
  }
  // typed by hand: the capital in baht (under the lock the stored amount is not put in the page at all), a toggle per
  // stock, and beside a held one the weight it really has
  function manualHtml(cfg, lock) {
    return '<label class="sdt-field sdt-cap-f">เงินทุนทั้งพอร์ต (บาท)' +
      '<input class="gc-field" id="sdtCapital" name="capital" type="number" min="0" step="any" inputmode="decimal" value="' + (lock || cfg.capitalThb == null ? "" : esc(cfg.capitalThb)) + '" placeholder="' + (lock ? "ล็อกอยู่ — ใส่ค่าใหม่ได้" : "เช่น 1000000") + '" /></label>' +
      '<p class="sdt-h-help">แตะเพื่อเลือกหุ้นที่ถืออยู่ · ช่องข้างชื่อ = น้ำหนักที่ถือจริง (% ของพอร์ต) · เว้นว่างได้ ระบบจะนับตาม' + TARGET + "ของเกรด · หลังลดตาม REDUCE 50% หรือ" + TOPUP + "แล้ว ให้แก้ตัวเลขนี้ตามที่ถือจริง</p>" +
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
  // the value AI Portfolio Manager's weights are measured against, in baht (what the amounts are sized from) · null = none
  function pmValue(v) { return v && typeof v.baseValue === "number" && v.baseValue > 0 ? v.baseValue : null; }
  // read from AI Portfolio Manager: nothing here can be edited — percentages, and the one value they are measured
  // against (฿XXX under the lock: the figure is not put in the page)
  function pmHtml(cfg, st, lock) {
    var v = st.view, sp = PM.splitOf(v, tickers()), dual = Object.create(null), val = pmValue(v);
    v.positions.forEach(function (p) { if (p.dual) dual[p.ticker] = true; });
    var at = stamp(st.at);
    // a re-read that failed: the last good read stays, with its time (round six — "จำค่าเดิมเอาไว้")
    var html = (st.kept && st.error ? '<p class="sdt-warn sdt-pm-kept" role="status">อ่านหุ้นที่ถือจาก ' + PM_NAME + " ใหม่ไม่ได้ — " + esc(st.error) +
      " · ใช้ค่าที่อ่านไว้" + (at ? "เมื่อ " + esc(at) + " น." : "ครั้งก่อน") + " · กด " + SCAN_LABEL + " เพื่อลองอ่านใหม่</p>" : "") +
      '<p class="sdt-pm-src">หุ้นที่ถือและน้ำหนักดึงจาก <a href="' + PM_PAGE + '">' + PM_NAME + "</a>" + (at ? '<span class="sdt-pm-at"> · อ่านเมื่อ ' + esc(at) + " น.</span>" : "") +
      " · หน้านี้อ่านอย่างเดียว — ซื้อขายแล้วแก้มูลค่าที่หน้านั้น</p>" +
      (v.positions.length ? '<p class="sdt-pm-base">' + baseNote(v) + "</p>" : '<p class="sdt-pm-none">' + PM_NAME + " ยังไม่มีหุ้นต่างประเทศที่ถืออยู่</p>") +
      '<p class="sdt-pm-val">' + (val != null ? "มูลค่าพอร์ตที่ใช้คิดจำนวนเงิน <b>" + baht(val, lock) + "</b> — ฐานเดียวกับน้ำหนัก" : "ยังไม่มีมูลค่าใน " + PM_NAME + " — หน้านี้แสดงได้เฉพาะน้ำหนัก (%)") + "</p>";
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
  // view.locked = Privacy Lock is on: no amount of the user's is written into the card
  function holdingsHtml(cfg, view) {
    view = view || {};
    var st = view.pm || null, lock = !!view.locked, body, n = cfg.holdings.length;
    if (cfg.source !== "pm") body = manualHtml(cfg, lock);
    else if (st && st.state === "ok" && st.view) { var live = pmHtml(cfg, st, lock); body = live.html; n = live.count; }
    else if (st && st.state === "error") {
      // said out loud, never silent: this round runs on what was typed by hand — holdings, weights and capital — shown below, and editable
      body = '<p class="sdt-warn sdt-pm-err" role="status">อ่านหุ้นที่ถือจาก ' + PM_NAME + " ไม่ได้ — " + esc(st.error || "ไม่ทราบสาเหตุ") + " · รอบนี้ใช้หุ้นและน้ำหนักที่กรอกเองในเครื่องนี้แทน · กด " + SCAN_LABEL + " เพื่อลองอ่านใหม่</p>" + manualHtml(cfg, lock);
    } else { body = '<p class="sdt-pm-wait" role="status">' + PM_READING + "</p>"; n = "—"; }
    return '<section class="gc-card gc-neutral sdt-card sdt-holdings" aria-label="หุ้นที่ถืออยู่ตอนนี้">' +
      '<div class="sdt-hold-top"><p class="sdt-h">Current Holdings <span>ถืออยู่ <b id="sdtHeldCount">' + n + "</b> ตัว</span></p>" +
      '<div class="sdt-srcs" role="group" aria-label="ที่มาของหุ้นที่ถือ">' + [["pm", "จาก " + PM_NAME], ["manual", "กรอกเอง"]].map(function (s) {
        return '<button type="button" class="sdt-src" data-src="' + s[0] + '" aria-pressed="' + (cfg.source === s[0]) + '">' + s[1] + "</button>";
      }).join("") + "</div></div>" + body + "</section>";
  }

  // ---------------------------------------------------------------- config bar
  var EDITOR_NAME = "จัดหุ้นที่ติดตาม เกรด " + TARGET + " และ" + BAND;
  var RESET_ARMED = "กดอีกครั้งเพื่อยืนยัน — หุ้นที่เพิ่มหรือเลิกติดตามเอง เกรด " + TARGET + " และ" + BAND + "ที่ตั้งไว้จะหาย";
  // one number field of grade i: its target, or one end of its OK band
  function edField(label, cls, i, v) {
    return '<label class="sdt-ed-f">' + label + '<input class="gc-field ' + cls + '" data-g="' + i + '" type="number" min="0" max="100" step="any" inputmode="decimal" value="' + pct(v) + '" /></label>';
  }
  function editorHtml(cfg, view) {
    var n = cfg.grades.length;
    var rows = cfg.grades.map(function (g, i) {
      var count = tickersIn(cfg, g.name).length;
      return '<div class="sdt-ed-grade">' +
        '<span class="sdt-ed-move"><button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-up" data-g="' + i + '" aria-label="เลื่อนเกรดนี้ขึ้น (ได้เงินก่อน)"' + (i === 0 ? " disabled" : "") + ">▲</button>" +
        '<button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-down" data-g="' + i + '" aria-label="เลื่อนเกรดนี้ลง"' + (i === n - 1 ? " disabled" : "") + ">▼</button></span>" +
        '<label class="sdt-ed-f">ชื่อเกรด<input class="gc-field sdt-g-name" data-g="' + i + '" type="text" maxlength="' + NAME_MAX + '" autocomplete="off" value="' + esc(g.name) + '" /></label>' +
        edField(TARGET + "ต่อตัว (%)", "sdt-g-cap", i, g.cap) + edField(BAND + " ต่ำสุด (%)", "sdt-g-min", i, g.min) + edField(BAND + " สูงสุด (%)", "sdt-g-max", i, g.max) +
        '<span class="sdt-ed-n">' + count + " ตัว</span>" +
        '<button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-del" data-g="' + i + '"' + (count || n < 2 ? ' disabled aria-label="ลบเกรดนี้ไม่ได้ — ' + (count ? "ยังมีหุ้นอยู่ในเกรด" : "ต้องเหลืออย่างน้อยหนึ่งเกรด") + '"' : ' aria-label="ลบเกรดนี้"') + ">ลบ</button></div>";
    }).join("");
    // each stock watched: its grade, and a way to stop watching it (round six) — the last one cannot go
    var one = cfg.tickers.length < 2;
    function gradeOptions(sel) { return cfg.grades.map(function (o, j) { return '<option class="sdt-gname" data-g="' + j + '" value="' + j + '"' + (j === sel ? " selected" : "") + ">" + esc(o.name) + "</option>"; }).join(""); }
    var stocks = cfg.grades.map(function (g, i) {
      return tickersIn(cfg, g.name).map(function (tk) {
        return '<span class="sdt-ed-item"><label class="sdt-ed-stock"><span>' + tk + '</span><select class="gc-field sdt-s-grade" data-tk="' + tk + '" aria-label="เกรดของ ' + tk + '">' +
          gradeOptions(i) + "</select></label>" +
          '<button type="button" class="gc-btn-ghost sdt-ed-btn sdt-t-del" data-tk="' + tk + '"' + (one ? ' disabled aria-label="เลิกติดตาม ' + tk + ' ไม่ได้ — ต้องเหลืออย่างน้อยหนึ่งตัว"' : ' aria-label="เลิกติดตาม ' + tk + '"') + ">×</button></span>";
      }).join("");
    }).join("");
    var adder = '<div class="sdt-ed-addt">' +
      '<label class="sdt-ed-f">เพิ่มหุ้นที่ติดตาม<input class="gc-field sdt-t-new" id="sdtNewTicker" type="text" maxlength="10" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="เช่น CRWD" /></label>' +
      '<label class="sdt-ed-f">เกรด<select class="gc-field sdt-t-grade" id="sdtNewGrade">' + gradeOptions(cfg.grades.length - 1) + "</select></label>" +
      '<button type="button" class="gc-btn sdt-t-add"' + (cfg.tickers.length >= S.MAX_TICKERS ? " disabled" : "") + ">+ เพิ่มหุ้น</button></div>" +
      '<p class="sdt-ed-msg" id="sdtTkMsg" role="status"></p>';
    return '<details class="sdt-editor" id="sdtEditor"' + (view.editorOpen ? " open" : "") + "><summary>" + EDITOR_NAME + "</summary>" +
      '<p class="sdt-ed-help">ลำดับเกรดจากบนลงล่าง = ลำดับที่ได้เงินก่อน · ' + TARGET + " = น้ำหนักที่หุ้นเข้าใหม่และ" + TOPUP + "ไปให้ถึง (REDUCE 50% ลดให้เหลือครึ่งหนึ่งของค่านี้) · " +
      BAND + " = ถืออยู่ในช่วงนี้ไม่ต้องทำอะไร — ต่ำกว่าช่วงจึง" + TOPUP + "จนถึง" + TARGET + " · สูงกว่าช่วงแค่แจ้ง ไม่มีสัญญาณขาย · แก้แล้วสัญญาณคิดใหม่ทันที ไม่ต้องสแกนซ้ำ" +
      " · หุ้นที่เพิ่มใหม่ต้องกด " + SCAN_LABEL + " หนึ่งครั้งเพื่อดึงราคา</p>" +
      '<div class="sdt-ed-grades">' + rows + "</div>" +
      '<div class="sdt-ed-actions"><button type="button" class="gc-btn sdt-g-add">+ เพิ่มเกรด</button>' +
      '<button type="button" class="gc-btn-ghost sdt-ed-btn sdt-g-reset">' + (view.resetArmed ? RESET_ARMED : RESET_LABEL) + "</button></div>" +
      '<p class="sdt-ed-msg" id="sdtEdMsg" role="status"></p>' +
      '<p class="sdt-ed-sub">หุ้นที่ติดตาม <b>' + cfg.tickers.length + "</b> ตัว (สูงสุด " + S.MAX_TICKERS + ") · เกรดของแต่ละตัว</p>" + adder + '<div class="sdt-ed-stocks">' + stocks + "</div></details>";
  }
  var SCAN_LABEL = "Refresh / Scan Signals", SCANNING_LABEL = "กำลังสแกน…";
  function asofHtml(asOf, scannedAt) {
    var at = stamp(scannedAt);
    return "ข้อมูลปิดตลาด (EOD) <b>" + (asOf ? thLong(asOf) : "—") + "</b>" + (at ? " · สแกนเมื่อ " + esc(at) + " น." : "");
  }
  // the scan button with the EOD line, and the editor. (The capital is no longer here: it is typed with the holdings,
  // in their card — and not typed at all when AI Portfolio Manager is the source.)
  function configHtml(cfg, view) {
    view = view || {};
    return '<section class="gc-card gc-neutral sdt-card sdt-config">' +
      '<div class="sdt-config-top">' +
      '<div class="sdt-scan"><button class="gc-btn" id="sdtScan" type="button"' + (view.loading ? " disabled>" + SCANNING_LABEL : ">" + SCAN_LABEL) + "</button>" +
      '<span class="sdt-asof">' + asofHtml(view.asOf, view.scannedAt) + "</span></div>" +
      "</div>" + editorHtml(cfg, view) + "</section>";
  }

  // ---------------------------------------------------------------- rows
  function has(r, n) { return r.notes.indexOf(n) >= 0; }
  function unconfirmed(r) { return has(r, "unconfirmed"); }
  function toppedUp(r) { return has(r, "topup"); }        // a HOLD below its OK band whose target was raised to its grade's target
  function reduceDone(r) { return has(r, "reduced"); }    // a REDUCE that already weighs no more than half its grade's target
  function unjudged(r) { return has(r, "unjudged"); }
  // Dip (2026-12-26): a main SELL that leaves the tranche (not armed) where it is — it sells the rest
  function keepsDip(r) { return r.action === "SELL" && !!r.dip && r.dip.open && r.dip.action === "HOLD" && r.weight > 0; }
  // what a dip trade is, like tradeOf: its weight · its baht and shares (masked like the rest)
  function dipTradeOf(r, lock) {
    var d = r.dip;
    return weight(Math.abs(d.deltaWeight)) + (d.deltaAllocation == null ? "" : " ≈ " + baht(Math.abs(d.deltaAllocation), lock) + (d.deltaShares == null ? "" : " · " + shares(Math.abs(d.deltaShares), lock) + " หุ้น"));
  }
  // a tranche held: when it was bought, whether it has closed above SMA 200 since (armed), and what that means today
  function dipLine(r) {
    var d = r.dip, part = d.weight < r.currentWeight ? " (" + weight(d.weight) + ")" : "", head = "ไม้ Dip ซื้อ " + thShort(d.boughtOn) + part;
    if (d.action === "DIPSELL") return head + " · เคยปิดเหนือ SMA 200 แล้ว · Close ≤ SMA 200 — " + (r.action === "SELL" ? "ขายไปกับ SELL วันนี้" : "ขายไม้ Dip ทั้งหมด");
    return head + (d.armed ? " · เคยปิดเหนือ SMA 200 แล้ว — ขายเมื่อราคาปิดกลับมา ≤ SMA 200" : " · ยังไม่เคยปิดเหนือ SMA 200 — กฎหลักไม่ขายไม้ Dip");
  }     // held, signals not complete (no SMA 200 yet · no price): left as it is
  function bp(v) { return Math.round(v * 100); }          // the engine's own precision: two decimals of a percent
  // where a held weight stands against its grade's OK band ("below" · "in" · "above") — only for a weight that is KNOWN:
  // a stock counted at its target because nothing was entered has no weight to compare
  function spotOf(r) { return r.held && r.heldWeight != null ? r.band : null; }
  // a HOLD above its band: told, never ordered (the user, round five: no sell signal). Only a stock that WAS judged —
  // one that was not has no "no sell signal" to report; its row states the weight against the band and nothing more.
  function aboveBand(r) { return r.action === "HOLD" && spotOf(r) === "above" && !unjudged(r); }
  function rowBand(r) { return bandText({ min: r.min, max: r.max }); }
  // a row's badge: the action — except a stock with no price, which is "no data", not "conditions not met"
  // A held stock that could not be judged stays a HOLD row (its weight is kept) but says that nothing was decided.
  function labelOf(r) {
    if (has(r, "no-data")) return r.action === "WATCH" ? "ไม่มีข้อมูล" : LABEL[r.action] + " · ไม่มีข้อมูล";
    if (unjudged(r)) return LABEL[r.action] + " · " + UNJUDGED;
    return LABEL[r.action] + (toppedUp(r) ? " · " + TOPUP : "");
  }
  // how much to trade to reach the target. The table's target columns are the whole position after acting, so a row
  // that changes a position already held (REDUCE 50% · เติมกลับ) names its own amount — baht and shares masked like the
  // baht column. No capital = the weight alone · no exchange rate = no share count.
  function tradeOf(r, lock) {
    return weight(Math.abs(r.deltaWeight)) + (r.deltaAllocation == null ? "" : " ≈ " + baht(Math.abs(r.deltaAllocation), lock) + (r.deltaShares == null ? "" : " · " + shares(Math.abs(r.deltaShares), lock) + " หุ้น"));
  }
  // the signal tiles: the weight and the baht, no share count (the user, 2026-12-18: "ส่วนสัญญาณซื้อ / ขายวันนี้ ให้ตัด
  // จำนวนหุ้นออกไป ไม่ต้องแสดง") — the table's notes and the trades form keep tradeOf's share count
  function sigTradeOf(r, lock) {
    return weight(Math.abs(r.deltaWeight)) + (r.deltaAllocation == null ? "" : " ≈ " + baht(Math.abs(r.deltaAllocation), lock));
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
  // A HOLD whose weight is known says where that weight stands against its grade's OK band.
  // pm = the holdings came from AI Portfolio Manager: the weight is fixed there, not in a field on this page
  function notesOf(r, lock, pm) {
    var out = [], cur = weight(r.currentWeight), cap = weight(r.cap), k = pm ? 1 : 0, spot = spotOf(r), ok = BAND + " " + rowBand(r);
    if (has(r, "no-data")) out.push("ไม่มีข้อมูลราคา" + (r.held ? " — ระบบยังไม่ตัดสิน คงน้ำหนักที่ถือไว้" : ""));
    var dk = ST.dipKindOf(r), dip = r.dip;
    if (r.action === "WATCH" && dk !== "DIP") out = out.concat(failsOf(r));
    if (r.action === "SELL") {
      // Dip (2026-12-26): a tranche not armed stays — the main rule sells the rest · an armed one goes with it
      out.push("Close ≤ SMA 200 — " + (keepsDip(r) ? "ขายส่วนที่ไม่ใช่ไม้ Dip" : "ขายออกทั้งหมด"));
      if (r.heldWeight != null) out.push("ถืออยู่ " + cur);
    }
    if (r.action === "REDUCE") {
      out.push("EMA 12 ≤ EMA 26");
      if (reduceDone(r)) out.push("ถืออยู่ " + cur + " — ไม่เกินครึ่งหนึ่งของ" + TARGET + " " + cap + " แล้ว ไม่ต้องลดเพิ่ม");
      else if (r.heldWeight == null) {
        // the weight is not known (counted at the target): where to end up is a fact, the amount to sell is not — it is
        // given as what it would be at the full target, never as an order (a SELL in this state names no amount either)
        out.push("ลดให้เหลือ " + weight(r.weight) + " (ครึ่งหนึ่งของ" + TARGET + " " + cap + ")");
        out.push(ASSUMED[k] + cap);
        out.push("ถ้าถือเต็ม" + TARGET + ": ขายออก " + tradeOf(r, lock));
        out.push("ลดแล้ว" + ENTER_HINT[k]);
      } else {
        out.push("ลดจาก " + cur + " เหลือ " + weight(r.weight) + " (ครึ่งหนึ่งของ" + TARGET + " " + cap + ")");
        out.push("ขายออก " + tradeOf(r, lock));
        out.push("ลดแล้ว" + ENTER_HINT[k]);
      }
    }
    // the main rule's SELL held back: the whole holding is its dip tranche, not armed (or sold by its own rule today)
    if (r.action === "HOLD" && has(r, "dip")) { if (r.heldWeight == null) out.push(ASSUMED[k] + cap); }
    else if (r.action === "HOLD") {
      if (toppedUp(r)) { out.push(TOPUP + "จาก " + cur + " เป็น " + weight(r.weight) + " (ต่ำกว่า" + ok + ")"); out.push("ซื้อเพิ่ม " + tradeOf(r, lock)); }
      else if (has(r, "topup-no-cash")) out.push("ถืออยู่ " + cur + " ต่ำกว่า" + ok + " · ผ่านเงื่อนไข" + TOPUP + " แต่เงินจัดสรรครบแล้ว");
      else if (r.heldWeight == null) out.push(ASSUMED[k] + cap);
      else if (spot === "above") out.push("ถืออยู่ " + cur + " เกิน" + ok + (unjudged(r) ? "" : " — ไม่มีสัญญาณขาย"));
      else if (spot === "in") out.push("ถืออยู่ " + cur + " อยู่ใน" + ok);
      // below the band and not topped up. Judged: EMA and SMA 200 hold (it is a HOLD), so the condition missing is ROC.
      // Not judged: the line about the missing signals says why nothing was done
      else if (spot === "below") out.push("ถืออยู่ " + cur + " ต่ำกว่า" + ok + (unjudged(r) ? "" : " · ยังไม่" + TOPUP + " — ROC 3M ≤ 0"));
    }
    if (dip && dip.open) out.push(dipLine(r));
    if (dip && !dip.open) {
      var dh = "ลงจาก High 1 ปี " + signed(r.drawPct) + " · เกรด " + r.grade + " — ";
      if (dip.action === "DIP") out.push(dh + "ซื้อไม้ Dip " + dipTradeOf(r, lock));
      else out.push(dh + (dip.reason === "room" ? "เข้าเงื่อนไข Dip แต่ถึง" + TARGET + "แล้ว" : "เข้าเงื่อนไข Dip แต่เงินจัดสรรครบแล้ว"));
      if (dip.partial) out.push("ได้เท่าที่เงินเหลือ (ไม้ Dip " + weight(ST.DIP.SIZE) + ")");
      if (dip.unconfirmed) out.push(UNCONFIRMED + " — หุ้นลำดับก่อนหน้าโหลดราคาไม่ได้ ถ้าโหลดได้ เงินส่วนนี้อาจเป็นของตัวนั้น");
    }
    if (unconfirmed(r)) out.push(UNCONFIRMED + " — หุ้นลำดับก่อนหน้าโหลดราคาไม่ได้ ถ้าโหลดได้และผ่านเงื่อนไข เงินส่วนนี้จะเป็นของตัวนั้น");
    // a held stock without an SMA 200 is not judged at all (the user, round four): no SELL, no REDUCE 50%, no top-up
    if (has(r, "no-sma200")) out.push("ประวัติ " + r.bars + " วันทำการ ยังไม่ครบ 200 — ยังไม่มี SMA 200" + (r.held ? " · " + UNJUDGED + " ระบบยังไม่ตัดสิน — คงน้ำหนักที่ถือไว้" : ""));
    if (r.action === "WAIT") out.push("ผ่านเงื่อนไข · เงินจัดสรรครบแล้ว");
    if (has(r, "partial")) out.push("ได้น้ำหนักเท่าที่เงินเหลือ (เป้า " + cap + ")");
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
  // a row's badge: the main rule's action — with nothing of the main rule's to do (not bought · held as it is) the dip's
  // signal is the row's · beside a main action it follows it
  function badgeOf(r, dk) {
    var main = '<span class="sdt-badge sdt-b-' + r.action.toLowerCase() + (toppedUp(r) ? " sdt-b-topup" : "") + '">' + labelOf(r) + "</span>";
    if (!dk) return main;
    var d = '<span class="sdt-badge sdt-b-' + ALERT_BADGE[dk] + '">' + DIP_LABEL[dk] + "</span>";
    return (dk === "DIP" && (r.action === "WATCH" || r.action === "WAIT")) || (dk === "DIPSELL" && r.action === "HOLD") ? d : main + " " + d;
  }
  function rowHtml(r, lock, pm) {
    // target figures = what the position should be after acting: a not-bought stock (รอเงิน / ไม่ครบเงื่อนไข) has none
    var a = r.action.toLowerCase(), dk = ST.dipKindOf(r), target = (r.action !== "WAIT" && r.action !== "WATCH") || dk === "DIP";
    var notes = notesOf(r, lock, pm);
    return '<tr class="sdt-row sdt-' + a + (aboveBand(r) ? " sdt-above" : "") + (reduceDone(r) ? " sdt-done" : "") + (toppedUp(r) ? " sdt-topup" : "") + (unjudged(r) ? " sdt-unjudged" : "") + (unconfirmed(r) ? " sdt-unconfirmed" : "") + (dk ? " sdt-dip" : "") + '" data-action="' + r.action + '"' + (dk ? ' data-dip="' + dk + '"' : "") + ' data-ticker="' + r.ticker + '">' +
      "<td>" + badgeOf(r, dk) + "</td>" +
      '<td class="sdt-tkcell"><b>' + r.ticker + "</b>" + (notes.length ? '<small class="sdt-note">' + notes.map(function (n) { return "<span" + (n.indexOf(UNCONFIRMED) === 0 ? ' class="sdt-note-warn"' : "") + ">" + esc(n) + "</span>"; }).join(" ") + "</small>" : "") + "</td>" +
      "<td>" + esc(r.grade) + "</td>" +
      '<td class="gc-cell-num">' + price(r.close) + "</td>" +
      '<td class="gc-cell-num">' + emaCell(r) + "</td>" +
      '<td class="gc-cell-num">' + (r.vsSma200Pct == null ? "—" : "<span" + toneOf(r.vsSma200Pct) + ">" + signed(r.vsSma200Pct) + "</span>") + "</td>" +
      '<td class="gc-cell-num">' + (r.roc63 == null ? "—" : "<span" + toneOf(r.roc63) + ">" + signed(r.roc63) + "</span>") + "</td>" +
      '<td class="gc-cell-num">' + (r.drawPct == null ? "—" : r.drawPct < 0 ? "<span" + toneOf(r.drawPct) + ">" + signed(r.drawPct) + "</span>" : signed(r.drawPct)) + "</td>" +
      '<td class="gc-cell-num">' + (target ? weight(r.weight) : "—") + "</td>" +
      '<td class="gc-cell-num">' + (target ? baht(r.allocation, lock) : "—") + "</td></tr>";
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
    var a = r.action.toLowerCase(), line, dk = ST.dipKindOf(r);
    var move = weight(r.currentWeight) + " → " + weight(r.weight), unc = unconfirmed(r) ? " · " + UNCONFIRMED : "";
    // a HOLD whose weight is known: where it stands against its grade's OK band
    var spot = spotOf(r), where = spot === "in" ? " · ใน" + BAND : spot === "above" ? " · เกินช่วง " + rowBand(r) : spot === "below" ? " · ต่ำกว่าช่วง " + rowBand(r) : "";
    if (dk === "DIPSELL" && r.action === "HOLD") line = '<span class="sdt-tile-s">' + DIP_LABEL.DIPSELL + " · Close ≤ SMA 200</span>";
    else if (r.action === "HOLD") line = '<span class="sdt-tile-s">HOLD · ' + (toppedUp(r) ? TOPUP + " " + move + unc : weight(r.weight) + (has(r, "topup-no-cash") ? " · รอเงิน" + TOPUP : where)) + "</span>";
    else if (r.action === "REDUCE") line = '<span class="sdt-tile-s">' + LABEL.REDUCE + " · " + (reduceDone(r) ? "ถือ " + weight(r.weight) + " · ไม่ต้องลดเพิ่ม" : r.heldWeight == null ? "เหลือ " + weight(r.weight) : move) + "</span>";
    else if (r.action === "SELL") line = '<span class="sdt-tile-s">SELL · Close ≤ SMA 200</span>';
    else if (r.action === "BUY") line = '<span class="sdt-tile-s">BUY · ' + weight(r.weight) + unc + "</span>";
    else if (dk === "DIP") line = '<span class="sdt-tile-s">' + DIP_LABEL.DIP + " · " + weight(r.dip.deltaWeight) + (r.dip.unconfirmed ? " · " + UNCONFIRMED : "") + "</span>";
    else if (r.dip && !r.dip.open) line = '<span class="sdt-tile-s">Dip · ' + (r.dip.reason === "room" ? "ถึง" + TARGET + "แล้ว" : LABEL.WAIT) + "</span>";
    else if (r.action === "WAIT") line = '<span class="sdt-tile-s">' + LABEL.WAIT + "</span>";
    else if (has(r, "no-data")) line = '<span class="sdt-tile-s">ไม่มีข้อมูลราคา</span>';
    else line = checksHtml(r) + (has(r, "no-sma200") ? '<span class="sdt-tile-s">ประวัติ ' + r.bars + " จาก 200 วัน</span>" : "");
    // a held stock that was not judged says why: nothing loaded · no SMA 200 yet
    var why = !unjudged(r) ? "" : has(r, "no-data") ? "ไม่มีข้อมูลราคา — ยังตัดสินไม่ได้" : UNJUDGED + " (ประวัติ " + r.bars + " จาก 200 วัน) — ยังไม่ตัดสิน";
    if (why) line += '<span class="sdt-tile-s sdt-tile-why">' + why + "</span>";
    return '<div class="sdt-tile sdt-t-' + a + (aboveBand(r) ? " sdt-t-above" : "") + (reduceDone(r) ? " sdt-t-done" : "") + (toppedUp(r) ? " sdt-t-topup" : "") + (unjudged(r) ? " sdt-t-unjudged" : "") + (unconfirmed(r) ? " sdt-t-unconfirmed" : "") + '" data-board="' + r.ticker + '"><span class="sdt-tile-h"><b>' + r.ticker + '</b><span class="sdt-tile-g">' + esc(r.grade) + "</span></span>" + line + "</div>";
  }
  function boardHtml(res, pm) {
    var groups = [
      ["held", "ถืออยู่", res.rows.filter(function (r) { return r.held; }), NONE_HELD[pm ? 1 : 0]],
      ["in", "เข้าเงื่อนไข", res.rows.filter(function (r) { return r.action === "BUY" || r.action === "WAIT" || (!r.held && !!r.dip && !r.dip.open); }), "ไม่มีตัวไหนผ่านครบ 3 ข้อในรอบนี้"],
      ["out", "ยังไม่เข้าเงื่อนไข", res.rows.filter(function (r) { return r.action === "WATCH" && !(r.dip && !r.dip.open); }), "ไม่มี"]
    ];
    return '<section class="gc-card gc-neutral sdt-card sdt-board" aria-label="สถานะของหุ้นทุกตัวใน watchlist">' + groups.map(function (g) {
      return '<div class="sdt-bgroup sdt-bg-' + g[0] + '" data-group="' + g[0] + '"><h2 class="sdt-bh">' + g[1] + " <b>" + g[2].length + "</b></h2>" +
        (g[2].length ? '<div class="sdt-tiles">' + g[2].map(tileHtml).join("") + "</div>" : '<p class="sdt-bnone">' + g[3] + "</p>") +
        (g[0] === "out" && g[2].length ? '<p class="sdt-legend">✓ ผ่าน · ✗ ไม่ผ่าน · — ยังคำนวณไม่ได้ (ประวัติราคาไม่พอ) &nbsp;|&nbsp; EMA = EMA 12 &gt; EMA 26 · SMA 200 = Close &gt; SMA 200 · ROC = ROC 63 วัน &gt; 0</p>' : "") + "</div>";
    }).join("") + "</section>";
  }

  // ---------------------------------------------------------------- signals: what there is to trade today, large
  // One item per stock with something to do: SELL · REDUCE 50% (still to do) on one side; เติมกลับ, then BUY, on the
  // other — the order the cash goes in. What to trade is written out; baht and shares are masked like the table's.
  // al = the alert of this stock (round six: in the first 3 trading days of its signal) — a chip says which day
  // logBtn = the trades card is on the page (round seven): the tile carries "บันทึกว่าทำแล้ว"
  // k = the dip's signal of this row (DIP · DIPSELL — 2026-12-26) · none = the main rule's
  function sigHtml(r, lock, pm, al, logBtn, k) {
    if (isDipKind(k)) return dipSigHtml(r, lock, al, logBtn, k);
    var cap = weight(r.cap), kind, badge, amt, why, extra = [];
    if (r.action === "SELL") {
      kind = "sell"; badge = '<span class="sdt-badge sdt-b-sell">' + LABEL.SELL + "</span>"; why = "Close ≤ SMA 200";
      // no weight known: the target the engine counted is an assumption — not an amount to print as an order
      // Dip (2026-12-26): a tranche not armed stays (the rest is sold) · an armed one goes with this SELL — said
      if (keepsDip(r)) amt = r.heldWeight == null ? "ขายส่วนที่ไม่ใช่ไม้ Dip" : "ขายส่วนที่ไม่ใช่ไม้ Dip " + sigTradeOf(r, lock) + " → เหลือไม้ Dip " + weight(r.weight);
      else amt = r.heldWeight == null ? "ขายทั้งหมดที่ถืออยู่" : "ขายทั้งหมด " + sigTradeOf(r, lock);
      if (r.dip && r.dip.open && r.dip.action === "DIPSELL") extra.push("รวมไม้ Dip " + weight(r.dip.weight) + " — กฎ Dip ก็ขายวันนี้");
    } else if (r.action === "REDUCE") {
      kind = "reduce"; badge = '<span class="sdt-badge sdt-b-reduce">' + LABEL.REDUCE + "</span>"; why = "EMA 12 ≤ EMA 26";
      // no weight known: where to end up, not a sell order of the page's own making — the amount only as "if at the full target"
      if (r.heldWeight == null) { amt = "ลดให้เหลือ " + weight(r.weight); extra.push(NO_WEIGHT[pm ? 1 : 0] + " — ถ้าถือเต็ม" + TARGET + " " + cap + " คือขายออก " + sigTradeOf(r, lock)); }
      else amt = "ขายออก " + sigTradeOf(r, lock) + " → เหลือ " + weight(r.weight);
    } else if (toppedUp(r)) {
      kind = "topup"; badge = '<span class="sdt-badge sdt-b-hold sdt-b-topup">' + TOPUP + "</span>"; why = "ผ่านครบ 3 เงื่อนไข · ถืออยู่ " + weight(r.currentWeight) + " ต่ำกว่า" + BAND + " " + rowBand(r);
      amt = "ซื้อเพิ่ม " + sigTradeOf(r, lock) + " → เป็น " + weight(r.weight);
    } else {
      kind = "buy"; badge = '<span class="sdt-badge sdt-b-buy">' + LABEL.BUY + "</span>"; why = "ผ่านครบ 3 เงื่อนไข";
      amt = "ซื้อ " + sigTradeOf(r, lock);
    }
    if (has(r, "partial")) extra.push("ได้เท่าที่เงินเหลือ (เป้า " + cap + ")");
    if (has(r, "stale")) extra.push("ราคาล่าสุด " + thShort(r.date));
    return '<div class="sdt-sig sdt-sig-' + kind + (unconfirmed(r) ? " sdt-sig-unc" : "") + (al ? " sdt-sig-isnew" : "") + '" id="sdtSig-' + r.ticker + '" data-signal="' + r.ticker + '">' +
      '<span class="sdt-sig-top">' + badge + '<b class="sdt-sig-tk">' + r.ticker + '</b><span class="sdt-sig-g">Grade ' + esc(r.grade) + "</span>" +
      (al ? '<span class="sdt-sig-new">ใหม่ · วันที่ ' + al.day + "/" + ST.ALERT_DAYS + "</span>" : "") +
      (unconfirmed(r) ? '<span class="sdt-sig-flag">' + UNCONFIRMED + "</span>" : "") + "</span>" +
      '<span class="sdt-sig-amt">' + amt + '</span><span class="sdt-sig-why">' + why + "</span>" +
      extra.map(function (x) { return '<span class="sdt-sig-note">' + esc(x) + "</span>"; }).join("") +
      actsHtml(r, logBtn, null) + "</div>";
  }
  // round seven: done it for real → the trades card's form, filled in from this tile (its price and size to correct) ·
  // 2026-12-18: not done, on purpose → บันทึกว่าไม่ทำ (only a signal with its first day: that is what tells this run from
  // the next one) · 2026-12-26: a dip's tile says which of the stock's signals it is (data-kind)
  function actsHtml(r, logBtn, k) {
    if (!logBtn) return "";
    var kd = isDipKind(k) ? ' data-kind="' + k + '"' : "", nm = r.ticker + (isDipKind(k) ? " " + DIP_LABEL[k] : "");
    return '<span class="sdt-sig-acts"><button type="button" class="gc-btn gc-btn-ghost sdt-sig-log" data-log="' + r.ticker + '"' + kd + ' aria-label="บันทึกว่าทำแล้ว ' + nm + '">บันทึกว่าทำแล้ว</button>' +
      (signalOfRow(r, k) ? '<button type="button" class="gc-btn gc-btn-ghost sdt-sig-skip" data-skip="' + r.ticker + '"' + kd + ' aria-label="บันทึกว่าไม่ทำ ' + nm + '">บันทึกว่าไม่ทำ</button>' : "") + "</span>";
  }
  // Dip (2026-12-26): a dip's own tile — ซื้อ Dip on the buy side after the BUYs (the cash it takes is the last) · ขาย Dip
  // on the sell side · its own id (sdtSig-TICKER-dip): a stock can carry a main signal too
  function dipSigHtml(r, lock, al, logBtn, k) {
    var d = r.dip, buy = k === "DIP", amt, why, extra = [];
    var money = d.deltaAllocation == null ? "" : " ≈ " + baht(Math.abs(d.deltaAllocation), lock);
    if (buy) {
      amt = "ซื้อ " + weight(Math.abs(d.deltaWeight)) + money;
      why = "ลงจาก High 1 ปี " + signed(r.drawPct) + " · ยังไม่ได้ถือ";
      if (d.partial) extra.push("ได้เท่าที่เงินเหลือ (ไม้ Dip " + weight(ST.DIP.SIZE) + ")");
      extra.push("ขายเมื่อเคยปิดเหนือ SMA 200 แล้วกลับมา ≤ SMA 200");
    } else {
      // no weight known: what to do is a fact, the amount is not
      amt = "ขายไม้ Dip ทั้งหมด" + (r.heldWeight == null ? "" : " " + weight(Math.abs(d.deltaWeight)) + money);
      why = "ไม้ Dip ซื้อ " + thShort(d.boughtOn) + " · เคยปิดเหนือ SMA 200 แล้ว · Close ≤ SMA 200";
    }
    if (has(r, "stale")) extra.push("ราคาล่าสุด " + thShort(r.date));
    var key = sigKey(r.ticker, k), unc = buy && d.unconfirmed;
    return '<div class="sdt-sig sdt-sig-' + (buy ? "dip" : "dipsell") + (unc ? " sdt-sig-unc" : "") + (al ? " sdt-sig-isnew" : "") + '" id="sdtSig-' + key + '" data-signal="' + key + '" data-kind="' + k + '">' +
      '<span class="sdt-sig-top"><span class="sdt-badge sdt-b-' + ALERT_BADGE[k] + '">' + DIP_LABEL[k] + '</span><b class="sdt-sig-tk">' + r.ticker + '</b><span class="sdt-sig-g">Grade ' + esc(r.grade) + "</span>" +
      (al ? '<span class="sdt-sig-new">ใหม่ · วันที่ ' + al.day + "/" + ST.ALERT_DAYS + "</span>" : "") +
      (unc ? '<span class="sdt-sig-flag">' + UNCONFIRMED + "</span>" : "") + "</span>" +
      '<span class="sdt-sig-amt">' + amt + '</span><span class="sdt-sig-why">' + why + "</span>" +
      extra.map(function (x) { return '<span class="sdt-sig-note">' + esc(x) + "</span>"; }).join("") +
      actsHtml(r, logBtn, k) + "</div>";
  }
  // บันทึกว่าไม่ทำ (2026-12-18 · the user: "เผื่ออยากจะถือ หรือ อยากจะไม่ทำตามกฎ อะไรก็ว่ากันไป"): a row's signal as the
  // skips know it — { ticker, kind, since, date } · null = nothing to trade, or no first day to tell this run by
  var SKIP_DOES = { SELL: "ถือต่อ", REDUCE: "ถือต่อ", TOPUP: "ไม่เติม", BUY: "ไม่ซื้อ", DIP: "ไม่ซื้อ Dip", DIPSELL: "ถือไม้ Dip ต่อ" };
  // dk = a dip's signal (DIP · DIPSELL — 2026-12-26): its own run, from its own first day
  function signalOfRow(r, dk) {
    if (isDipKind(dk)) return r.dip && ST.dipKindOf(r) === dk && typeof r.dip.since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.dip.since) ? { ticker: r.ticker, kind: dk, since: r.dip.since, date: r.date } : null;
    var k = signalKindOf(r);
    // date = the row's latest close: a skip made on that close or before it can still cover this run when its first day was
    // read earlier, in an older scan window (SystemTradingStore.isSkipped — independent review C1)
    return k && typeof r.since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.since) ? { ticker: r.ticker, kind: k, since: r.since, date: r.date } : null;
  }
  // the skips of this row's signal (the same stock · kind · first day) — more than one when two devices each kept one
  function skipsOfRow(r, skips, dk) {
    var s = signalOfRow(r, dk);
    return s ? skips.filter(function (x) { return S.isSkipped(s, [x]); }) : [];
  }
  function isAside(r, skips) { return skipsOfRow(r, skips).length > 0; }
  function dipAside(r, skips) { var dk = ST.dipKindOf(r); return !!dk && skipsOfRow(r, skips, dk).length > 0; }
  // the line under the signals: each signal set aside, what was decided, why — and the way back (tapped twice)
  function skippedHtml(list, armed) {
    if (!list.length) return "";
    return '<div class="sdt-sig-skipped"><h3 class="sdt-sig-sh">บันทึกว่าไม่ทำ <b>' + list.length + '</b></h3><ul class="sdt-skl">' + list.map(function (x) {
      var r = x.r, k = x.k || signalKindOf(r), ids = x.skips.map(function (y) { return y.id; }).join(",");
      var whys = x.skips.map(function (y) { return y.why; }).filter(function (w) { return !!w; });
      var at = x.skips[0].at, pend = x.skips.some(function (y) { return y.pending; });
      return '<li class="sdt-skl-i"><span class="sdt-badge sdt-b-' + ALERT_BADGE[k] + '">' + ALERT_LABEL[k] + "</span> <b>" + r.ticker + '</b> <span class="sdt-skl-does">' + SKIP_DOES[k] + "</span>" +
        (whys.length ? ' · <span class="sdt-skl-why">' + esc(whys.join(" · ")) + "</span>" : "") +
        (at ? ' <span class="sdt-skl-at">บันทึก ' + thShort(at) + "</span>" : "") +
        (pend ? ' <span class="sdt-skl-pend">ยังไม่ถึงเซิร์ฟเวอร์</span>' : "") +
        ' <button type="button" class="gc-btn gc-btn-ghost sdt-sig-unskip" data-unskip="' + esc(ids) + '" aria-label="เอาการ์ด ' + r.ticker + ' กลับมา">' +
        (armed === ids ? "กดอีกครั้งเพื่อเอาการ์ดกลับมา" : "เอากลับมา") + "</button></li>";
    }).join("") + '</ul><p class="sdt-skl-note">การ์ดจะกลับมาเองเมื่อสัญญาณเปลี่ยน — เงื่อนไขหลุดแล้วกลับมาครบใหม่นับเป็นสัญญาณใหม่ · บันทึกอยู่ใน Decision Journal</p></div>';
  }
  // money = the line that says where the baht amounts come from and which rate the share counts use ("" = no amounts)
  // alerts = the alerts running now, each with its `day` (round six) — their tiles carry a chip
  // skips = the signals the user chose not to act on (2026-12-18): their tiles step aside into the line under the
  // signals · armed = the เอากลับมา tapped once (its ids)
  function signalsHtml(res, lock, pm, money, alerts, logBtn, skips, armed) {
    var alertOf = Object.create(null), sk = Array.isArray(skips) ? skips : [], aside = [];
    (Array.isArray(alerts) ? alerts : []).forEach(function (a) { alertOf[sigKey(a.ticker, a.kind)] = a; });
    // each signal = { r: its row, k: a dip's kind (DIP · DIPSELL) or null for the main rule's }
    function kept(it) { var m = skipsOfRow(it.r, sk, it.k); if (m.length) aside.push({ r: it.r, k: it.k, skips: m }); return !m.length; }
    function sigs(list, k) { return list.map(function (r) { return { r: r, k: k || null }; }); }
    function dipRows(k) { return res.rows.filter(function (r) { return ST.dipKindOf(r) === k; }); }
    var sells = sigs(res.rows.filter(function (r) { return r.action === "SELL" || (r.action === "REDUCE" && !reduceDone(r)); })).concat(sigs(dipRows("DIPSELL"), "DIPSELL")).filter(kept);
    var buys = sigs(res.rows.filter(toppedUp)).concat(sigs(res.rows.filter(function (r) { return r.action === "BUY"; }))).concat(sigs(dipRows("DIP"), "DIP")).filter(kept);
    var skipped = skippedHtml(aside, armed);
    var waiting = res.rows.filter(function (r) { return has(r, "topup-no-cash"); }).concat(res.rows.filter(function (r) { return r.action === "WAIT"; }));
    var open = res.rows.filter(unjudged), over = res.rows.filter(aboveBand);
    function names(list, mark) { return list.map(function (r) { return "<b>" + r.ticker + "</b>" + (mark && r.held ? " (" + TOPUP + ")" : ""); }).join(" · "); }
    // passing but not served, held above the band, held but not judged: named, quietly — none of them is something to trade
    var wait = waiting.length ? '<p class="sdt-sig-wait">ผ่านครบ 3 เงื่อนไข แต่เงินจัดสรรครบแล้ว: ' + names(waiting, true) + "</p>" : "";
    var dipWaiting = res.rows.filter(function (r) { return !!r.dip && !r.dip.open && r.dip.action === "WAIT"; });
    if (dipWaiting.length) wait += '<p class="sdt-sig-wait sdt-sig-dipwait">เข้าเงื่อนไข Dip แต่เงินจัดสรรครบแล้ว: ' + names(dipWaiting, false) + "</p>";
    var above = over.length ? '<p class="sdt-sig-above">ถือเกิน' + BAND + "ของเกรด (ไม่มีสัญญาณขาย): " + over.map(function (r) { return "<b>" + r.ticker + "</b> " + weight(r.currentWeight) + " (ช่วง " + rowBand(r) + ")"; }).join(" · ") + "</p>" : "";
    var unj = open.length ? '<p class="sdt-sig-unj">ถืออยู่แต่ระบบยังไม่ตัดสิน (' + UNJUDGED + " / ไม่มีข้อมูลราคา): " + names(open, false) + "</p>" : "";
    var head = '<h2 class="sdt-sig-h">สัญญาณซื้อ / ขายวันนี้' + (res.asOf ? ' <span class="sdt-sig-asof">จากราคาปิด ' + thLong(res.asOf) + "</span>" : "") + "</h2>";
    if (!sells.length && !buys.length) {
      return '<section class="gc-card gc-neutral sdt-card sdt-signals sdt-sig-quiet" aria-label="สัญญาณซื้อและขายของวันนี้">' + head +
        (aside.length ? '<p class="sdt-sig-calm"><b>ไม่มีสัญญาณที่ยังต้องตัดสินใจ</b> — ทุกสัญญาณของรอบนี้บันทึกว่าไม่ทำแล้ว</p>' : '<p class="sdt-sig-calm"><b>ไม่มีสัญญาณซื้อหรือขาย</b> ในรอบนี้</p>') +
        skipped + wait + above + unj + "</section>";
    }
    function side(key, title, list, none, tail) {
      return '<div class="sdt-sig-side sdt-sig-side-' + key + '" data-side="' + key + '"><h3 class="sdt-sig-sh">' + title + " <b>" + list.length + "</b></h3>" +
        (list.length ? '<div class="sdt-sig-list">' + list.map(function (it) { return sigHtml(it.r, lock, pm, alertOf[sigKey(it.r.ticker, it.k)] || null, logBtn, it.k); }).join("") + "</div>" : '<p class="sdt-sig-none">' + none + "</p>") + tail + "</div>";
    }
    // said where the figures are: whose money the ≈ ฿ is, and the rate behind the share counts (no amount in the line:
    // it reads the same under the lock)
    // a side whose signals are all set aside has one — the rules still say it (the summary, the table): nothing is left to
    // decide there, said so, rather than "no signal"
    function asideOn(key) { return aside.some(function (x) { var k = x.k || signalKindOf(x.r); return (k === "SELL" || k === "REDUCE" || k === "DIPSELL") === (key === "sell"); }); }
    var noneSell = asideOn("sell") ? "ไม่มีสัญญาณขายที่ยังต้องตัดสินใจ — บันทึกว่าไม่ทำไว้ด้านล่าง" : "ไม่มีสัญญาณขาย";
    var noneBuy = asideOn("buy") ? "ไม่มีสัญญาณซื้อที่ยังต้องตัดสินใจ — บันทึกว่าไม่ทำไว้ด้านล่าง" : "ไม่มีสัญญาณซื้อ";
    return '<section class="gc-card gc-neutral sdt-card sdt-signals sdt-sig-on" aria-label="สัญญาณซื้อและขายของวันนี้">' + head +
      '<div class="sdt-sig-cols">' + side("sell", "ขาย / ลด", sells, noneSell, "") + side("buy", "ซื้อ / เติม", buys, noneBuy, wait) + "</div>" + skipped + above + unj +
      (money ? '<p class="sdt-sig-cap">' + money + "</p>" : "") + "</section>";
  }

  // ---------------------------------------------------------------- cards + board + table
  var NO_FX = "ดึงอัตราแลกเปลี่ยน USD/THB ไม่ได้ — ยังไม่มีจำนวนหุ้น";
  // where the baht amounts come from, and the rate behind the share counts. Nothing of the user's is in it (the rate is
  // market data), so it reads the same under the lock.
  // The rate is printed as the share counts used it (ECB rates carry 3 decimals — 34.055 — and toFixed(2) made that
  // "34.05"): a share count = its baht ÷ this rate ÷ Close ($) must work out by hand from the page.
  function rateText(v) { return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }); }
  // the signals block has no share count (2026-12-18): its line says where the baht come from and stops there · the line
  // under the table goes on to the rate behind the share counts in the table's notes
  function moneyBase(pm) { return "จำนวนเงิน (฿) = " + (pm ? "มูลค่าพอร์ตใน " + PM_NAME : "เงินทุนทั้งพอร์ตที่กรอก") + " × น้ำหนัก"; }
  function moneyNote(pm, fx) {
    return moneyBase(pm) + " · " + (fx ? "จำนวนหุ้นคิดที่ USD/THB " + rateText(fx.thb) + (fx.date ? " (ECB " + thShort(fx.date) + ")" : "") : NO_FX);
  }
  // The invested · cash cards (round six — the user: "จำนวนเงินควรเท่ากัน ทั้งส่วนของการลงทุน และเงินสด"). Two moments:
  //   now    AI Portfolio Manager as the source: the figures that page prints — invested = 100 − its cash %, "ลงทุน ฿…" =
  //          the held stocks (SGOV and stocks outside the watchlist included, as there) · "เงินสดพร้อมวาง ฿…" = its cash ·
  //          null when it has no total to measure cash against · typed by hand: the weights held (a blank one counted at
  //          its grade's target) and 100 − that
  //   after  once today's signals are acted on. PM: what the signals buy − what they sell (a stock held there with no
  //          value is left out: what it would trade is not in PM's figures) moves from PM's cash into invested — sales
  //          first add to the cash · buys beyond PM's cash are paid out of SGOV, which PM counts as invested, so that part
  //          moves nothing (independent review, round six: it read 170% invested · −70% cash) · typed by hand: the
  //          engine's own totals
  // → { now, after, changed, pm } · now / after = { investedPct, cashPct, investedValue, cashValue } (values null = no money)
  function figuresOf(res, pmView) {
    var tt = res.totals, cap = tt.capital, now, after;
    if (pmView) {
      now = pmView.cashPct == null ? null : { investedPct: Math.max(0, 100 - pmView.cashPct), cashPct: pmView.cashPct,
        investedValue: typeof pmView.investedValue === "number" ? pmView.investedValue : null, cashValue: typeof pmView.cashValue === "number" ? pmView.cashValue : null };
      if (now) {
        var dW = 0, dA = 0, money = true;
        res.rows.forEach(function (r) {
          if (r.held && r.heldWeight == null) return;
          dW += r.deltaWeight;
          if (r.deltaAllocation == null) { if (r.deltaWeight) money = false; } else dA += r.deltaAllocation;
        });
        // net buying moves no more than PM's cash (the rest is SGOV → stock: invested either way) · net selling adds to it
        var mW = dW > 0 ? Math.min(dW, Math.max(0, now.cashPct)) : dW;
        mW = Math.round(mW * 100) / 100;
        var mA = now.cashValue != null && dA > 0 ? Math.min(dA, Math.max(0, now.cashValue)) : dA;
        after = { investedPct: now.investedPct + mW, cashPct: now.cashPct - mW,
          investedValue: now.investedValue != null && money ? now.investedValue + mA : null, cashValue: now.cashValue != null && money ? now.cashValue - mA : null };
      }
    } else {
      var h = tt.heldPct + (tt.outsidePct || 0), c = Math.max(0, 100 - h);
      now = { investedPct: h, cashPct: c, investedValue: cap != null ? cap * h / 100 : null, cashValue: cap != null ? cap * c / 100 : null };
      after = { investedPct: tt.investedPct + (tt.outsidePct || 0), cashPct: tt.cashPct, investedValue: tt.investedValue, cashValue: tt.cashValue };
    }
    var changed = !!(now && after) && (bp(now.investedPct) !== bp(after.investedPct) || bp(now.cashPct) !== bp(after.cashPct));
    return { now: now || null, after: after || null, changed: changed, pm: !!pmView };
  }
  function sumCard(title, key, fig, lock) {
    var n = fig.now, a = fig.after, p = key + "Pct", v = key + "Value";
    // fig.stale = PM could not be read again: the figures are its last read, which its page may have moved on from
    var src = !n ? PM_NAME + " ยังไม่มีเงินสดหรือมูลค่ารวมให้คิด" : fig.pm ? (fig.stale ? "ตามที่อ่านจาก " + PM_NAME + " ครั้งล่าสุด (อ่านใหม่ไม่ได้)" : "ตอนนี้ · ตรงกับหน้า " + PM_NAME) : "ตอนนี้ · ตามที่ถือใน Current Holdings";
    return '<article class="gc-card gc-neutral gc-tile sdt-sum sdt-sum-' + key + '"><span class="sdt-sum-t">' + title + '</span><b class="gc-num gc-num-m">' + (n ? pct1(n[p]) : "—") + "</b>" +
      '<span class="sdt-sum-amt">' + baht(n ? n[v] : null, lock) + '</span><span class="sdt-sum-src">' + src + "</span>" +
      (fig.changed ? '<span class="sdt-sum-after">หลังทำตามสัญญาณวันนี้ <b>' + pct1(a[p]) + "</b>" + (a[v] != null ? " · " + baht(a[v], lock) : "") + "</span>" : "") + "</article>";
  }
  // view.pm = the holdings came from AI Portfolio Manager · view.outside = what it holds outside the watchlist
  // view.fx = { thb, date } the USD/THB rate the share counts were worked out with · null = none
  // view.noMoney = "manual" | "pm": there is nothing to size the amounts with, and whose it is to give
  // view.figures = figuresOf(…) (left out: worked out as if typed by hand) · view.alerts = the alerts running now
  // view.unscanned = tickers watched that no scan has fetched yet (added since)
  function resultsHtml(res, view) {
    view = view || {};
    var lock = !!view.locked, pm = !!view.pm, tt = res.totals, c = tt.counts, filter = ST.ACTIONS.indexOf(view.filter) >= 0 ? view.filter : "ALL";
    var fig = view.figures || figuresOf(res, null);
    var rows = filter === "ALL" ? res.rows : res.rows.filter(function (r) { return r.action === filter; });
    var outBp = bp(tt.outsidePct || 0), outside = Array.isArray(view.outside) ? view.outside : [];
    var fx = view.fx && typeof view.fx.thb === "number" && view.fx.thb > 0 ? view.fx : null;
    var money = tt.capital != null ? moneyNote(pm, fx) : "", sigMoney = tt.capital != null ? moneyBase(pm) : "";
    var notice = "";
    if (view.unscanned && view.unscanned.length) notice += '<p class="sdt-warn sdt-unscanned">ยังไม่มีราคาของ ' + esc(view.unscanned.join(", ")) + " (เพิ่มเข้ามาหลังการสแกนครั้งล่าสุด) — กด " + SCAN_LABEL + " เพื่อดึงราคา</p>";
    if (view.failed && view.failed.length) notice += '<p class="sdt-warn">โหลดราคาไม่ได้ ' + view.failed.length + " ตัว: " + esc(view.failed.join(", ")) + " — กด Refresh / Scan Signals เพื่อลองใหม่" +
      (res.rows.some(unconfirmed) ? " · รายการที่ขึ้นว่า “" + UNCONFIRMED + "” อาจเปลี่ยนเมื่อโหลดได้ครบ" : "") + "</p>";
    if (view.cached) notice += '<p class="sdt-warn">บางตัวใช้ข้อมูลสำรองของเซิร์ฟเวอร์ (ดึงราคาล่าสุดจากแหล่งข้อมูลไม่ได้) — วันที่ของราคาอาจเก่ากว่าปกติ</p>';
    // the warning is about what is HELD (what was typed, or the target where nothing was): it stays whatever today's SELL /
    // REDUCE would free. Whether there is cash this round is a second fact — it is counted from what stays after them.
    // What is held outside the watchlist (AI Portfolio Manager only) is held all the same: it counts on both sides.
    var heldAll = bp(tt.heldPct) + outBp, keptAll = bp(tt.keptPct) + outBp;
    if (heldAll > 10000) {
      notice += '<p class="sdt-warn sdt-over">น้ำหนักของหุ้นที่ถือรวมกัน ' + weight(heldAll / 100) + (outBp > 0 ? " (รวมหุ้นนอก watchlist " + weight(outBp / 100) + ")" : "") + " — เกิน 100% อยู่ " + weight((heldAll - 10000) / 100) + " · " + OVER_CHECK[pm ? 1 : 0] +
        (tt.overPct > 0 ? (keptAll !== heldAll ? " · หลัง SELL / REDUCE 50% ยังเหลือ " + weight(keptAll / 100) : "") + " · รอบนี้จึงไม่มีเงินเหลือให้ตัวใหม่หรือ" + TOPUP
          : " · เงินที่เหลือรอบนี้คิดจากน้ำหนักหลัง SELL / REDUCE 50% (" + weight(keptAll / 100) + ")") + "</p>";
    }
    if (tt.capital == null && own(NO_MONEY, view.noMoney)) notice += '<p class="sdt-warn">' + NO_MONEY[view.noMoney] + "</p>";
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
          "<td></td><td></td><td></td><td></td><td></td><td></td>" +
          '<td class="gc-cell-num">' + weight(outBp / 100) + '</td><td class="gc-cell-num">' + baht(tt.capital != null ? tt.capital * outBp / 10000 : null, lock) + "</td></tr>";
      }
      body += '<tr class="sdt-row sdt-cash"><td><span class="sdt-badge sdt-b-cash">CASH</span></td><td class="sdt-tkcell"><b>Cash / SGOV</b><small class="sdt-note">เงินที่ยังไม่ได้จัดสรร</small></td>' +
        "<td></td><td></td><td></td><td></td><td></td><td></td>" +
        '<td class="gc-cell-num">' + weight(tt.cashPct) + '</td><td class="gc-cell-num">' + baht(tt.cashValue, lock) + "</td></tr>";
    }
    // view.crypto (2026-12-18) = the coins' card, drawn already (cryptoCardHtml) — right under the signals
    return signalsHtml(res, lock, pm, sigMoney, view.alerts, !!view.log, view.skips, view.unskipArmed) + (view.crypto || "") + '<section class="sdt-summary">' +
      sumCard("Total Invested in Stocks", "invested", fig, lock) + sumCard("Cash / SGOV Reserve", "cash", fig, lock) +
      '<article class="gc-card gc-neutral gc-tile sdt-sum"><span class="sdt-sum-t">สัญญาณวันนี้</span><div class="sdt-counts">' +
      COUNTS.map(function (a) { return '<div class="sdt-count sdt-c-' + a.toLowerCase() + '"><span>' + a + '</span><b class="gc-num gc-num-s" data-count="' + a + '">' + c[a] + "</b></div>"; }).join("") +
      ["DIP", "DIPSELL"].filter(function (a) { return c[a] > 0; }).map(function (a) { return '<div class="sdt-count sdt-c-' + a.toLowerCase() + '"><span>' + DIP_LABEL[a] + '</span><b class="gc-num gc-num-s" data-count="' + a + '">' + c[a] + "</b></div>"; }).join("") +
      "</div></article></section>" +
      boardHtml(res, pm) +
      '<section class="gc-card gc-neutral sdt-card">' + notice +
      '<div class="sdt-filters" role="group" aria-label="กรองตาม Action">' + filters + "</div>" +
      '<div class="gc-table-wrap" tabindex="0" aria-label="ตารางสัญญาณ System Daily Trading"><table class="gc-table sdt-table"><thead><tr>' +
      COLS.map(function (h, i) { return "<th" + (i >= 3 ? ' class="gc-cell-num"' : "") + ">" + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" + body + "</tbody></table></div>" +
      '<p class="sdt-legend sdt-tnote">Target Weight · Target Allocation = ขนาดของทั้งสถานะหลังทำตามสัญญาณ — แถว REDUCE 50% และ' + TOPUP + " บอกจำนวนที่ต้องขายออก / ซื้อเพิ่มไว้ใต้ชื่อหุ้น</p>" +
      '<p class="sdt-legend sdt-hnote">จาก High 1 ปี = ราคาปิดเทียบราคาปิดสูงสุด 252 วันทำการ (Dip: −35% หรือลึกกว่า)</p>' +
      (money ? '<p class="sdt-legend sdt-tnote sdt-money">' + money + "</p>" : "") + "</section>";
  }
  // waiting for the closes — or, with those in, for AI Portfolio Manager to say what is held
  function loadingHtml(pmOnly) { return '<div class="mc-empty gc-card gc-neutral"><strong>' + (pmOnly ? PM_READING : "กำลังสแกนสัญญาณจากราคาปิดของ " + tickers().length + " ตัว…") + "</strong></div>"; }
  function errorHtml() {
    return '<div class="gc-card gc-neutral sdt-card sdt-err"><strong>โหลดราคาไม่ได้</strong><p>ดึงราคาปิดจากเซิร์ฟเวอร์ของเว็บไม่ได้เลยสักตัว ลองใหม่อีกครั้ง</p><button type="button" class="gc-btn sdt-retry">ลองใหม่</button></div>';
  }
  // round six: opening the page fetches no price — the scan kept in this browser is read back first …
  function restoringHtml() { return '<div class="mc-empty gc-card gc-neutral"><strong>กำลังเปิดผลสแกนล่าสุดที่จำไว้…</strong></div>'; }
  // … and when there is none, the page says how to get one
  function emptyHtml() {
    return '<div class="gc-card gc-neutral sdt-card sdt-empty"><strong>ยังไม่มีผลสแกนที่จำไว้ในเครื่องนี้</strong><p>หน้านี้ไม่ดึงราคาเองทุกครั้งที่เปิด — กด ' + SCAN_LABEL +
      " หรือ Load Latest Data (จากหน้าไหนก็ได้) เพื่อดึงราคาปิดล่าสุด แล้วผลจะถูกจำไว้ให้ครั้งต่อไป</p>" +
      '<button type="button" class="gc-btn sdt-retry">' + SCAN_LABEL + "</button></div>";
  }
  // what a row asks for today, in the alert's words (engine kindOf): SELL · REDUCE still to do · BUY · เติมกลับ · else null
  function signalKindOf(r) {
    var notes = r && Array.isArray(r.notes) ? r.notes : [];
    if (!r) return null;
    if (r.action === "SELL") return "SELL";
    if (r.action === "REDUCE") return notes.indexOf("reduced") < 0 ? "REDUCE" : null;
    if (r.action === "BUY") return "BUY";
    if (r.action === "HOLD" && notes.indexOf("topup") >= 0) return "TOPUP";
    return null;
  }
  // with no alert running, the card in the alert's place (the user, 2026-12-17: "ฉันหาไม่เจอนะ หรือ มันมี แต่ยังไม่เกิด"):
  // calm, never red · says what would show here · names the latest signal — the one whose condition was met most recently
  // (ties: the table's order) — which, not being an alert, is past its first 3 trading days and waits in the signals block
  function alertEmptyHtml(rows) {
    var latest = null;
    rows.forEach(function (r) {
      // the main rule's signal and the dip's (2026-12-26), each from its own first day
      [[signalKindOf(r), r.since], [ST.dipKindOf(r), r.dip ? r.dip.since : null]].forEach(function (p) {
        if (!p[0] || typeof p[1] !== "string" || p[1].length < 10) return;
        if (!latest || p[1] > latest.since) latest = { r: r, kind: p[0], since: p[1] };
      });
    });
    var last = latest
      ? '<a class="sdt-alert-last" href="#sdtSig-' + esc(sigKey(latest.r.ticker, latest.kind)) + '">สัญญาณล่าสุด <span class="sdt-badge sdt-b-' + ALERT_BADGE[latest.kind] + '">' + ALERT_LABEL[latest.kind] + "</span> <b>" + esc(latest.r.ticker) + "</b>" +
        "<span>เงื่อนไขครบตั้งแต่ราคาปิด " + thShort(latest.since) + " — พ้น " + ST.ALERT_DAYS + " วันทำการแรกแล้ว · ยังอยู่ในบล็อกสัญญาณด้านล่าง</span></a>"
      : '<p class="sdt-alert-last">ตอนนี้ไม่มีสัญญาณซื้อ / ขายค้างอยู่</p>';
    return '<section class="gc-card gc-neutral sdt-card sdt-alert sdt-alert-empty" aria-label="สัญญาณใหม่ที่ต้องลงมือ"><div class="sdt-alert-head"><span class="sdt-alert-dot" aria-hidden="true"></span>' +
      '<h2 class="sdt-alert-h">ยังไม่มีสัญญาณใหม่</h2>' +
      '<span class="sdt-alert-sub">หุ้นที่เพิ่งครบเงื่อนไข SELL · REDUCE 50% · BUY · ' + TOPUP + " จะขึ้นที่นี่เป็นสีแดง ค้างไว้ " + ST.ALERT_DAYS + " วันทำการแรก</span></div>" + last + "</section>";
  }
  // round six: the signals that ask for a trade, in the first 3 trading days of their signal — at the very top, large.
  // list = the alerts running now, each with its `day`. Each links to its tile in the signals block.
  // rows = the scan's rows when there is a scan to judge from: with no alert, the calm card above · left out (no scan
  // yet, or still opening) = nothing — "no new signal" would be a guess
  // 2026-12-18: a coin's alert (cal "7d") names the coin (BTC), says คริปโต where a stock says its grade, and links to its
  // tile in the crypto card — its days are calendar days
  function alertHtml(list, rows) {
    if (!Array.isArray(list) || !list.length) return Array.isArray(rows) ? alertEmptyHtml(rows) : "";
    var coins = list.some(isCoinAlert), stocks = list.some(function (a) { return !isCoinAlert(a); });
    var items = list.map(function (a) {
      if (isCoinAlert(a)) return coinAlertHtml(a);
      return '<a class="sdt-alert-item sdt-al-' + a.kind.toLowerCase() + '" href="#sdtSig-' + sigKey(a.ticker, a.kind) + '" data-alert="' + sigKey(a.ticker, a.kind) + '">' +
        '<span class="sdt-badge sdt-b-' + ALERT_BADGE[a.kind] + '">' + ALERT_LABEL[a.kind] + '</span><b class="sdt-alert-tk">' + a.ticker + "</b>" +
        '<span class="sdt-alert-g">Grade ' + esc(a.grade) + "</span>" +
        '<span class="sdt-alert-day">วันที่ ' + a.day + " จาก " + ST.ALERT_DAYS + "</span>" +
        (typeof a.since === "string" && a.since.length >= 10 ? '<span class="sdt-alert-since">เงื่อนไขครบตั้งแต่ราคาปิด ' + thShort(a.since) + "</span>" : "") +
        (a.unconfirmed ? '<span class="sdt-sig-flag">' + UNCONFIRMED + "</span>" : "") + "</a>";
    }).join("");
    return '<section class="gc-card gc-neutral sdt-card sdt-alert" aria-label="สัญญาณใหม่ที่ต้องลงมือ"><div class="sdt-alert-head"><span class="sdt-alert-dot" aria-hidden="true"></span>' +
      '<h2 class="sdt-alert-h">สัญญาณใหม่ที่ต้องลงมือ <b>' + list.length + "</b></h2>" +
      '<span class="sdt-alert-sub">' + (stocks ? "ขึ้นค้างไว้ " + ST.ALERT_DAYS + " วันทำการแรกของสัญญาณ" + (coins ? " · " + COIN_DAYS : "") + " · แตะเพื่อดูว่าต้องซื้อขายเท่าไร"
        : "ขึ้นค้างไว้ " + COIN_DAYS + " · แตะเพื่อดูสัญญาณในการ์ดคริปโต") + "</span></div>" +
      '<div class="sdt-alert-list">' + items + "</div></section>";
  }
  function isCoinAlert(a) { return !!a && a.cal === "7d"; }
  var COIN_DAYS = "คริปโต " + ST.ALERT_DAYS + " วันแรก (นับทุกวัน)";
  function coinAlertHtml(a) {
    var name = typeof a.label === "string" && a.label ? a.label : a.ticker;
    return '<a class="sdt-alert-item sdt-al-' + a.kind.toLowerCase() + ' sdt-al-coin" href="#sdtCx-' + esc(a.ticker) + '" data-alert="' + esc(a.ticker) + '">' +
      '<span class="sdt-badge sdt-b-' + ALERT_BADGE[a.kind] + '">' + ALERT_LABEL[a.kind] + '</span><b class="sdt-alert-tk">' + esc(name) + "</b>" +
      '<span class="sdt-alert-g">คริปโต</span>' +
      '<span class="sdt-alert-day">วันที่ ' + a.day + " จาก " + ST.ALERT_DAYS + "</span>" +
      (typeof a.since === "string" && a.since.length >= 10 ? '<span class="sdt-alert-since">เงื่อนไขครบตั้งแต่ราคาปิด ' + thShort(a.since) + "</span>" : "") + "</a>";
  }

  // ---------------------------------------------------------------- BTC + ETH (2026-12-18 · system-trading-crypto.js)
  // The user: "ต้องการให้มีสัญาณ model7C กับ BTCUSD กับ ETHUSD ด้วย แต่เนื่อยงจากไม่ใช่หุ้น" — picked: signal only (no %, no
  // money, nothing taken from the stocks' cash) · the coin's own daily bars, every day. A card of its own right under the
  // signals block: one tile per coin with its zone, what that zone means held and not held, why, and the three checks.
  // It needs no holdings, so it shows while AI Portfolio Manager is still being read, and under the error card.
  // Nothing in it is the user's money: Privacy Lock has nothing to hide here.
  var CX = window.SystemTradingCrypto || null;
  var CX_DO = {
    SELL: [["ถ้าถืออยู่", "ขายทั้งหมด"], ["ถ้ายังไม่ถือ", "รอ"]],
    REDUCE: [["ถ้าถืออยู่", "ลดให้เหลือครึ่งหนึ่ง"], ["ถ้ายังไม่ถือ", "รอ"]],
    BUY: [["ถ้ายังไม่ถือ", "ซื้อ"], ["ถ้าเคยลดไว้", "เติมกลับ"], ["ถ้าถือเต็มแล้ว", "ถือต่อ"]],
    HOLD: [["ถ้าถืออยู่", "ถือต่อ"], ["ถ้ายังไม่ถือ", "ยังไม่เข้าใหม่"]]
  };
  var CX_WHY = {
    SELL: "Close ≤ SMA 200",
    REDUCE: "EMA 12 ≤ EMA 26 · Close ยังเหนือ SMA 200",
    BUY: "EMA 12 &gt; EMA 26 · Close &gt; SMA 200 · ROC 63 วัน &gt; 0",
    HOLD: "EMA 12 &gt; EMA 26 · Close &gt; SMA 200 · แต่ ROC 63 วัน ≤ 0"
  };
  var CX_BADGE = { SELL: "sell", REDUCE: "reduce", BUY: "buy", HOLD: "hold" };
  function cryptoAt() { return state.crypto && typeof state.crypto.scannedAt === "number" ? state.crypto.scannedAt : 0; }
  // the coins' scan of the part on screen → { asOf, rows } · null: none (no module, or no part yet)
  function cryptoRes() { return CX && state.crypto ? S.cryptoResult({ crypto: state.crypto }) : null; }
  // a day the card names: "14 ธ.ค." in the close's year, with the year when it is another one
  function cxDay(d, ref) { return typeof ref === "string" && d.slice(0, 4) === ref.slice(0, 4) ? thShort(d) : thLong(d); }
  function coinTileHtml(r, alert) {
    var zone = r.zone, cls = zone ? zone.toLowerCase() : "none", head, body = "";
    head = '<b class="sdt-cx-tk">' + esc(r.label) + "</b>" + (r.close != null ? '<span class="sdt-cx-px">' + price(r.close) + "</span>" : "");
    if (zone) {
      head += '<span class="sdt-badge sdt-b-' + CX_BADGE[zone] + '">' + (zone === "REDUCE" ? LABEL.REDUCE : zone) + "</span>" +
        (alert ? '<span class="sdt-cx-new">ใหม่ · วันที่ ' + alert.day + " จาก " + ST.ALERT_DAYS + "</span>" : "");
      body = '<span class="sdt-cx-do">' + CX_DO[zone].map(function (d) { return "<span>" + d[0] + ": <b>" + d[1] + "</b></span>"; }).join("") + "</span>" +
        '<span class="sdt-cx-why">' + CX_WHY[zone] + " · ตั้งแต่ราคาปิด " + cxDay(r.since, r.date) + "</span>" +
        checksHtml({ checks: r.conds }) +
        '<span class="sdt-cx-num">SMA 200 ' + price(r.sma200) + " (" + signed(r.vsSma200Pct) + ") · ROC 63 วัน " + signed(r.roc63) + "</span>";
    } else if (r.note === "no-sma200") {
      head += '<span class="sdt-badge sdt-b-watch">' + UNJUDGED + "</span>";
      body = '<span class="sdt-cx-why">มีราคาปิด ' + r.bars + " วัน ยังไม่ถึง 200 วัน — ยังไม่มี SMA 200 จึงยังไม่ตัดสิน</span>" + checksHtml({ checks: r.conds });
    } else {
      head += '<span class="sdt-badge sdt-b-watch">ไม่มีข้อมูล</span>';
      body = '<span class="sdt-cx-why">ไม่มีข้อมูลราคา — กด ' + SCAN_LABEL + " เพื่อลองใหม่</span>";
    }
    if (r.stale && r.date) body += '<span class="sdt-cx-stale">ยังไม่มีราคาปิด ' + thShort(r.expected) + " จากแหล่งข้อมูล — ใช้ราคาปิด " + thShort(r.date) + "</span>";
    return '<div class="sdt-cx sdt-cx-' + cls + '" id="sdtCx-' + esc(r.ticker) + '" data-coin="' + esc(r.ticker) + '"><span class="sdt-cx-head">' + head + "</span>" + body + "</div>";
  }
  var CX_OPEN = '<section id="sdtCrypto" class="gc-card gc-neutral sdt-card sdt-crypto" aria-label="สัญญาณ Model 7C ของคริปโต">';
  var CX_SUB = "สัญญาณอย่างเดียว ไม่คิดเงิน · นับแท่งทุกวัน (รวมเสาร์–อาทิตย์)";
  // res = cryptoRes() · live = the coins' alerts running now (with their day) · null res = a scan kept from before the
  // coins: the card says so and how to get them (opening the page fetches nothing)
  function cryptoCardHtml(res, live) {
    if (!CX) return "";
    if (!res) {
      // a part with no prices = the coins were tried and none came (nothing kept from before) · no part = a scan kept from before the coins
      var tried = !!(state.crypto && Array.isArray(state.crypto.failed) && state.crypto.failed.length);
      return CX_OPEN.replace('sdt-crypto"', 'sdt-crypto sdt-cx-empty"') + '<h2 class="sdt-cx-h">คริปโต · Model 7C</h2><p class="sdt-cx-sub">' + CX_SUB + "</p>" +
        (tried ? "<p>ดึงราคา BTC / ETH รอบนี้ไม่ได้ — กด " + SCAN_LABEL + " เพื่อลองใหม่</p>" : "<p>ผลสแกนที่จำไว้ยังไม่มี BTC / ETH — กด " + SCAN_LABEL + " เพื่อดึงราคา</p>") +
        '<button type="button" class="gc-btn sdt-retry">' + SCAN_LABEL + "</button></section>";
    }
    var by = {};
    (live || []).forEach(function (a) { by[a.ticker] = a; });
    var c = state.crypto, labelOf = {};
    CX.COINS.forEach(function (k) { labelOf[k.ticker] = k.label; });
    var failed = (Array.isArray(c.failed) ? c.failed : []).map(function (tk) { return labelOf[tk] || tk; });
    var foot = "ราคาปิดรายวันของ BTC-USD · ETH-USD (วันละแท่ง ปิด 07:00 น. ตามเวลาไทย) · ขนาดที่จะซื้อขายตัดสินเอง ไม่ใช้เงินของหุ้น" +
      (stamp(c.scannedAt) ? " · ดึงราคาเมื่อ " + esc(stamp(c.scannedAt)) : "");
    var warn = (failed.length ? '<p class="sdt-warn">ดึงราคา ' + esc(failed.join(", ")) + " รอบนี้ไม่ได้ — ใช้ราคาที่จำไว้ (ถ้ามี) · กด " + SCAN_LABEL + " เพื่อลองใหม่</p>" : "") +
      (c.cached ? '<p class="sdt-warn">บางตัวใช้ข้อมูลสำรองของเซิร์ฟเวอร์ — วันที่ของราคาอาจเก่ากว่าปกติ</p>' : "");
    return CX_OPEN + '<h2 class="sdt-cx-h">คริปโต · Model 7C</h2><p class="sdt-cx-sub">' + CX_SUB + (res.asOf ? " · จากราคาปิด " + thLong(res.asOf) + " (UTC)" : "") + "</p>" +
      '<div class="sdt-cx-list">' + res.rows.map(function (r) { return coinTileHtml(r, by[r.ticker] || null); }).join("") + "</div>" +
      warn + '<p class="sdt-legend sdt-cx-foot">' + foot + "</p></section>";
  }
  // the card and the coins' alerts running at nowMs — the alerts are kept (their part of sdtAlerts_v1: the menu, /home)
  function cryptoNow(nowMs) {
    if (!CX) return { html: "", live: [] };
    var res = cryptoRes(), live = [];
    if (res) {
      S.writeCryptoAlerts({ crypto: state.crypto });   // refused when another tab kept the coins from a newer scan
      live = liveAlerts(CX.alertsOf(res), nowMs);
    }
    return { html: cryptoCardHtml(res, live), live: live };
  }
  var RULES_HTML = '<details class="gc-card gc-neutral sdt-card sdt-rules"><summary>กติกาของ Model 7C (Daily EOD + Scale Out 50%)</summary>' +
    "<ul><li><b>หุ้นที่ถืออยู่:</b> SELL เมื่อ Close ≤ SMA 200 — ขายออกทั้งหมด · REDUCE 50% เมื่อ EMA 12 ≤ EMA 26 แต่ Close ยังเหนือ SMA 200 — ลดให้เหลือครึ่งหนึ่งของ" + TARGET + " (เช่นเป้า 15% เหลือ 7.5%) ส่วนที่เหลือถือต่อ ถ้าถืออยู่ไม่เกินครึ่งแล้วไม่ต้องลดเพิ่ม · HOLD เมื่อ EMA 12 &gt; EMA 26 และ Close &gt; SMA 200 (ไม่ขายเพราะ ROC ติดลบ หรือเพราะตัวอื่นคะแนนสูงกว่า)</li>" +
    "<li><b>" + BAND + ":</b> ค่าเริ่มต้น Grade A 10–15% · Grade B 7–10% · Grade C 3–6% ของพอร์ต ใช้กับหุ้นที่ HOLD · ถืออยู่ในช่วง = HOLD ไม่ต้องทำอะไร · ต่ำกว่าช่วงและผ่านครบ 3 ข้อ = " + TOPUP + "จนถึง" + TARGET + " · สูงกว่าช่วง = แค่แจ้งว่าเกินช่วง ไม่มีสัญญาณขาย (ระบบไม่สั่งตัดส่วนที่เกิน)</li>" +
    "<li><b>" + TOPUP + ":</b> หุ้นที่ HOLD และถือต่ำกว่า" + BAND + "ของเกรด (เช่นเคยถูก REDUCE 50%) ถ้าผ่านครบ 3 ข้อ — EMA 12 &gt; EMA 26 และ Close &gt; SMA 200 และ ROC 63 วัน &gt; 0 — และยังมีเงินเหลือ จะได้เติมจนถึง" + TARGET + "ของเกรด หรือเท่าที่เงินเหลือ · หุ้นที่ถืออยู่ได้เติมก่อนหุ้นเข้าใหม่เสมอ ไม่ว่าเกรดไหน (ในกลุ่มที่" + TOPUP + "ด้วยกันเรียงตามเกรด แล้วตาม Momentum Score) · ระบบรู้ว่าถือต่ำกว่าช่วงจากน้ำหนักที่ถือ ตัวที่ไม่มีน้ำหนักถูกนับว่าถือเต็ม" + TARGET + " · ลดหรือเติมแล้วให้แก้มูลค่าที่หน้า " + PM_NAME + " (หรือน้ำหนักที่กรอกเอง) ไม่อย่างนั้นสัญญาณเดิมจะขึ้นซ้ำ</li>" +
    "<li><b>เงินที่เหลือ:</b> 100% − น้ำหนักหลังทำตามสัญญาณของหุ้นที่ถือ (HOLD = ที่ถืออยู่ · REDUCE 50% = ครึ่งหนึ่งของ" + TARGET + " หรือเท่าที่ถืออยู่ถ้าน้อยกว่านั้น · SELL = 0) − หุ้นที่ถืออยู่นอก watchlist · ใช้น้ำหนักที่ถือจริง ตัวที่ไม่มีน้ำหนักนับตาม" + TARGET + "ของเกรด · ถ้าน้ำหนักที่ถือรวมกันเกิน 100% หน้าจะเตือน — และถ้าหลัง SELL / REDUCE 50% ยังเกินอยู่ รอบนั้นไม่มีตัวใหม่หรือ" + TOPUP + "</li>" +
    "<li><b>เข้าใหม่:</b> หลัง" + TOPUP + "หุ้นที่ถืออยู่แล้ว เงินที่เหลือไล่ตามลำดับเกรด (ค่าเริ่มต้น A → B → C) · ในเกรดเดียวกันเรียงตาม Momentum Score (0.5 × ROC 63 วัน + 0.5 × ROC 126 วัน) · BUY เมื่อ EMA 12 &gt; EMA 26 และ Close &gt; SMA 200 และ ROC 63 วัน &gt; 0 · ได้น้ำหนัก min(" + TARGET + "ของเกรด, เงินที่เหลือ) จนเงินหมด (หยุดเมื่อเหลือไม่เกิน 0.1%)</li>" +
    "<li><b>Dip:</b> ซื้อเฉพาะหุ้นเกรด A และ B (ห้ามเกรด C) ที่ยังไม่ได้ถือเลย เมื่อราคาปิดลงจาก High 1 ปี (ราคาปิดสูงสุด 252 วันทำการ) ตั้งแต่ 35% ขึ้นไป · ไม้ละ " + ST.DIP.SIZE + "% ของพอร์ต นับรวมใน" + TARGET + "ของเกรด · ใช้เงินที่เหลือหลังสุด (หลัง" + TOPUP + "และหุ้นเข้าใหม่) · ซื้อแล้วติดธง armed เมื่อราคาปิดเหนือ SMA 200 · ขายไม้ Dip ทั้งหมดเมื่อเคย armed แล้วและราคาปิดกลับมา ≤ SMA 200 — ก่อน armed กฎหลัก (SELL · REDUCE 50%) ไม่ขายไม้ Dip · ขายไม้ Dip แล้ว ตัวนั้นซื้อ Dip ใหม่ได้ต่อเมื่อราคาปิดกลับขึ้นเหนือเส้น −35% ก่อน (รีเซ็ต) · ไม้ Dip อ่านจากไม้ที่บันทึกว่าทำแล้วใน Decision Journal · ซื้อ Dip · ขาย Dip ขึ้นแจ้งเตือน " + ST.ALERT_DAYS + " วันทำการแรกเหมือนสัญญาณอื่น</li>" +
    "<li><b>ที่มาของหุ้นที่ถือ:</b> ค่าเริ่มต้นดึงหุ้นที่ถือและน้ำหนักจากหน้า " + PM_NAME + " (อ่านอย่างเดียว หน้านี้ไม่แก้อะไรที่นั่น) — น้ำหนัก = มูลค่าที่ถือ ÷ (หุ้นต่างประเทศที่ถือ + เงินสดรอซื้อ) · ถ้าเงินสดรอซื้อในหน้านั้นยังใช้ไม่ได้ จะคิดเทียบกับมูลค่าหุ้นต่างประเทศใน Quarterly Editor หรือจากหุ้นที่ถือรวมกันแทน (การ์ดหุ้นที่ถือบอกว่ารอบนี้ใช้ฐานไหน) · หุ้นที่ถืออยู่นอก watchlist ไม่มีสัญญาณและไม่นับเป็นเงินสด · SGOV นับเป็นเงินสด · เลือก “กรอกเอง” ได้ · ถ้าอ่านจากหน้านั้นไม่ได้ จะใช้ค่าที่อ่านได้ครั้งล่าสุดพร้อมบอกเวลา (ถ้ายังไม่เคยอ่านได้เลย จะใช้ค่าที่กรอกเองพร้อมแจ้งเตือน)</li>" +
    "<li><b>การ์ดลงทุน · เงินสด:</b> ตัวเลขใหญ่ = ตอนนี้ — เมื่อดึงจากหน้า " + PM_NAME + " เป็นตัวเลขเดียวกับหน้านั้น (ลงทุน ฿ · เงินสดพร้อมวาง ฿ · หุ้นนอก watchlist และ SGOV นับเป็นเงินลงทุนแบบหน้านั้น) · บรรทัด “หลังทำตามสัญญาณวันนี้” = ตอนนี้ + ที่สัญญาณให้ซื้อ − ที่สัญญาณให้ขาย</li>" +
    "<li><b>จำค่าไว้:</b> เปิดหน้านี้จะแสดงผลสแกนล่าสุดที่จำไว้ในเครื่องนี้ทันที โดยไม่ดึงราคาใหม่ และอ่านหุ้นที่ถือจาก " + PM_NAME + " ใหม่เงียบ ๆ (ไม่ดึงราคา) · ราคาจะถูกดึงใหม่เมื่อกด " + SCAN_LABEL + " หรือ Load Latest Data เท่านั้น — กด Load Latest Data จากหน้าไหนก็ได้ ระบบสแกนให้เบื้องหลังแล้วจำผลไว้</li>" +
    "<li><b>แจ้งเตือน:</b> สัญญาณที่ต้องลงมือ — SELL · REDUCE 50% ที่ยังต้องลด · BUY · " + TOPUP + " — ขึ้นเป็นกรอบเด่นบนสุดของหน้า และเป็นตัวเลขที่เมนู System Daily Trading ค้างไว้ " + ST.ALERT_DAYS + " วันทำการแรกของสัญญาณ นับจากราคาปิดวันแรกที่เงื่อนไขครบ (สัญญาณจากราคาปิดวันศุกร์ ขึ้นถึงราคาปิดวันอังคาร) · วันทำการนับจันทร์–ศุกร์ วันหยุดตลาดทำให้หายเร็วขึ้นหนึ่งวัน · “" + LABEL.WAIT + "” ไม่แจ้ง และถ้าเงินว่างทีหลัง ตัวที่เงื่อนไขครบมาเกิน " + ST.ALERT_DAYS + " วันแล้วจะไม่แจ้งอีก (ยังอยู่ในกรอบสัญญาณซื้อขายตามปกติ) · ถือต่ำกว่า" + BAND + "เฉย ๆ โดยเงื่อนไขไม่ได้เพิ่งครบ ก็ไม่แจ้ง</li>" +
    "<li><b>คริปโต (BTC · ETH):</b> เงื่อนไขชุดเดียวกับหุ้น บนราคาปิดรายวันของเหรียญ ซึ่งมีแท่งทุกวันรวมเสาร์–อาทิตย์ (ปิด 07:00 น. ตามเวลาไทย) — SMA 200 จึงเท่ากับราว 200 วัน และ ROC 63 วันราว 9 สัปดาห์ · สัญญาณอย่างเดียว ไม่คิดน้ำหนัก ไม่คิดเงิน และไม่ใช้เงินของหุ้น — ขนาดตัดสินเอง · SELL เมื่อ Close ≤ SMA 200 · REDUCE 50% เมื่อ EMA 12 ≤ EMA 26 แต่ Close ยังเหนือ SMA 200 · BUY เมื่อผ่านครบ 3 ข้อ · HOLD เมื่อ EMA 12 &gt; EMA 26 และ Close &gt; SMA 200 แต่ ROC 63 วัน ≤ 0 (ถือต่อได้ ยังไม่เข้าใหม่) · การ์ดบอกว่าแต่ละโซนแปลว่าอะไรทั้งกรณีถืออยู่และยังไม่ถือ · SELL · REDUCE 50% · BUY ขึ้นแจ้งเตือน " + ST.ALERT_DAYS + " วันแรกของสัญญาณ นับเป็นวันปฏิทิน (สัญญาณจากราคาปิดวันศุกร์ ขึ้นถึงราคาปิดวันอาทิตย์) · ไม่มีบันทึกว่าทำแล้ว / ไม่ทำ สำหรับคริปโต · พิมพ์ BTC หรือ ETH ในรายชื่อหุ้นไม่ได้</li>" +
    "<li><b>หุ้นที่ติดตาม:</b> ค่าเริ่มต้น 19 ตัวของ Model 7C — เพิ่ม (ticker หุ้นสหรัฐ สูงสุด " + S.MAX_TICKERS + " ตัว) หรือเลิกติดตามได้ที่ “" + EDITOR_NAME + "” · ตัวที่เพิ่มใหม่ยังไม่มีราคาจนกว่าจะกด " + SCAN_LABEL + " · หุ้นที่ถืออยู่ใน " + PM_NAME + " แต่เลิกติดตามแล้ว นับเป็นหุ้นนอก watchlist</li>" +
    "<li><b>จำนวนเงิน:</b> ทุกจำนวนเป็นเงินบาท — เมื่อดึงหุ้นที่ถือจากหน้านั้น จำนวนเงิน = มูลค่าพอร์ตหุ้นต่างประเทศในหน้า " + PM_NAME + " (ฐานเดียวกับที่ใช้คิดน้ำหนัก การ์ดหุ้นที่ถือแสดงยอดไว้) × น้ำหนัก · เมื่อกรอกเอง = เงินทุนทั้งพอร์ตที่กรอกเป็นบาท × น้ำหนัก · ราคาปิดเป็นดอลลาร์ จำนวนหุ้นจึงคิดด้วยอัตรา USD/THB ของธนาคารกลางยุโรป (ECB) ดึงวันละครั้ง — ถ้าดึงอัตราของวันนี้ไม่ได้ หน้าจะใช้อัตราล่าสุดที่เคยดึงได้และบอกวันที่ของอัตรานั้นไว้ · ถ้ายังไม่เคยดึงได้เลย จะแสดงจำนวนเงินโดยยังไม่มีจำนวนหุ้น</li>" +
    "<li><b>เกรดและ" + TARGET + ":</b> ค่าเริ่มต้น Grade A 15% · Grade B 8% · Grade C 5% ต่อตัว — ย้ายหุ้นข้ามเกรด เปลี่ยน" + TARGET + "หรือ" + BAND + " เพิ่มเกรด หรือเรียงลำดับใหม่ได้ที่ “" + EDITOR_NAME + "” · เงินที่เหลือทั้งหมดอยู่ใน Cash / SGOV</li>" +
    "<li><b>ยังไม่ซื้อ:</b> “" + LABEL.WAIT + "” = ผ่านครบ 3 ข้อแต่เงินจัดสรรครบแล้ว · “" + LABEL.WATCH + "” = ยังไม่ผ่านอย่างน้อย 1 ข้อ ส่วนสรุปด้านบนบอกว่าเป็นข้อไหน</li>" +
    "<li><b>ข้อมูล:</b> ราคาปิดรายวันที่ปิดตลาดแล้วเท่านั้น — ราคาปิดของคืนล่าสุดเริ่มนับตั้งแต่ 07:00 น. ตามเวลาไทย (00:00 UTC ของวันถัดไป) แท่งที่ดึงมาก่อนเวลานั้นไม่นับ · หุ้นที่ประวัติไม่ถึง 200 วันทำการยังไม่มี SMA 200 ข้อนั้นจึงขึ้นเป็น — และยังขึ้น BUY ไม่ได้ · ถ้าถืออยู่ ระบบยังไม่ตัดสิน จะขึ้น “HOLD · " + UNJUDGED + "” คงน้ำหนักเดิม ไม่ขึ้น SELL ไม่ขึ้น REDUCE 50% และไม่" + TOPUP + "</li>" +
    "<li><b>โหลดราคาไม่ครบ:</b> หุ้นที่โหลดราคาไม่ได้จะไม่ขึ้น BUY ไม่ขึ้น SELL และไม่ขึ้น REDUCE 50% — ถ้าถืออยู่จะขึ้น “HOLD · ไม่มีข้อมูล” และนับน้ำหนักเท่าเดิม · ถ้าตัวนั้นอยู่ลำดับก่อน BUY หรือการ" + TOPUP + "ของตัวไหน และอาจได้เงินส่วนนั้นไปแทน รายการนั้นจะขึ้นว่า “" + UNCONFIRMED + "” จนกว่าจะสแกนได้ครบ</li></ul></details>";

  // ---------------------------------------------------------------- drawing + interaction (browser)
  // What the scan is told is held. AI Portfolio Manager's answer when that is the source and there is one (this visit's,
  // or the last good read kept); otherwise what was typed by hand (the chosen source, or the fallback the holdings card
  // announces) — never a mix of the two (system-trading-store.js heldOf).
  function pmSource() { return state.cfg.source === "pm"; }
  function pmWaiting() { return pmSource() && state.pm.state !== "ok" && state.pm.state !== "error"; }
  function heldNow() { return S.heldOf(state.cfg, state.pm); }
  // The money the amounts are sized from, in baht. It comes from where the holdings come from, and the two are never
  // mixed: AI Portfolio Manager's own Portfolio Value with its holdings · the typed capital with the typed holdings
  // (the fallback included). null = none → the page shows weights only.
  function capitalNow(held) { return held.pm ? pmValue(state.pm.view) : state.capitalInvalid ? null : state.cfg.capitalThb; }
  // `now` is the scan's own moment, never the moment of drawing: a redraw hours later shows the same closes
  function result(held) {
    held = held || heldNow();
    // Dip (2026-12-26): the tranches held (Decision Journal's fills, kept by whoever read it last) in the same money
    var dp = S.dipsInput({ held: held, series: state.series, now: state.scanAt, fx: state.fx ? state.fx.thb : null, base: capitalNow(held) });
    return ST.scan({ series: state.series, holdings: held.holdings, weights: held.weights, outside: held.outsidePct, capital: capitalNow(held), fx: state.fx ? state.fx.thb : null,
      now: state.scanAt, watchlist: watchlistOf(state.cfg), dips: dp.dips, dipExits: dp.dipExits, soldOut: dp.soldOut });
  }
  // tickers watched that no scan has fetched (added since the last one) — their rows say "no data" until Refresh
  function unscannedNow() { return tickers().filter(function (tk) { return !own(state.series, tk) && state.failed.indexOf(tk) < 0; }); }
  // the alerts still running at nowMs, each with the day it is on
  function liveAlerts(list, nowMs) {
    var out = [];
    list.forEach(function (a) {
      var day = ST.alertDayOf(a, nowMs);
      if (day == null) return;
      var o = {};
      Object.keys(a).forEach(function (k) { o[k] = a[k]; });
      o.day = day;
      out.push(o);
    });
    return out;
  }
  function drawAlert(root, list, rows) { var el = root.querySelector("#sdtAlert"); if (el) el.innerHTML = alertHtml(list, rows); }

  // ---------------------------------------------------------------- two sets of settings (2026-12-18)
  // The user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ". This page judges with this browser's settings; the
  // phone page /signals with the copy on the server — and a browser whose settings are not newer than the copy never
  // replaces it (round eight). When the two differ the page says how, and the user picks: nothing picks by itself.
  var SYNC_WHAT = "เกรด · หุ้นที่ถือ · น้ำหนัก · ที่มาของหุ้นที่ถือ";
  function syncHtml(sync) {
    if (!sync) return "";
    if (sync.done) return '<section class="gc-card gc-neutral sdt-card sdt-sync sdt-sync-done" aria-label="ค่าตั้งของหน้านี้กับหน้ามือถือ">' +
      '<p class="sdt-sync-msg" role="status" aria-live="polite">' + esc(sync.done) + "</p></section>";
    var c = sync.conflict, diff = [], dis = sync.busy ? " disabled" : "";
    function names(list) { return list.map(function (tk) { return "<b>" + esc(tk) + "</b>"; }).join(", "); }
    if (c.onlyHere.length) diff.push("หน้านี้มี " + names(c.onlyHere) + " · ชุดนั้นไม่มี");
    if (c.onlyThere.length) diff.push("ชุดนั้นมี " + names(c.onlyThere) + " · หน้านี้ไม่มี");
    if (c.other) diff.push(diff.length ? "ค่าอื่น (" + SYNC_WHAT + ") ก็ต่างกันด้วย" : "รายชื่อหุ้นตรงกัน แต่ค่าอื่นต่างกัน (" + SYNC_WHAT + ")");
    var when = c.savedAt > 1e12 ? stamp(c.savedAt) : null;
    return '<section class="gc-card gc-warning sdt-card sdt-sync" aria-label="ค่าตั้งของหน้านี้ไม่ตรงกับหน้ามือถือ">' +
      '<p class="sdt-sync-h"><b>หน้า /signals (มือถือ) ใช้ค่าตั้งคนละชุดกับหน้านี้</b> — สัญญาณสองหน้าจึงไม่ตรงกัน</p>' +
      '<p class="sdt-sync-what">' + diff.join(" · ") + "</p>" +
      '<p class="sdt-sync-note">' + (when ? "ชุดของหน้า /signals บันทึกเมื่อ " + esc(when) + " (อาจมาจากเครื่องอื่น) · " : "") +
      "เลือกชุดที่จะใช้ — ทั้งสองหน้าจะได้สัญญาณชุดเดียวกัน · เงินทุนบาทของเครื่องนี้ไม่ถูกส่งและไม่เปลี่ยน</p>" +
      '<div class="sdt-sync-acts"><button type="button" class="gc-btn sdt-sync-btn sdt-sync-push"' + dis + ">ใช้ชุดของหน้านี้กับทุกเครื่อง</button>" +
      '<button type="button" class="gc-btn sdt-sync-btn sdt-sync-adopt"' + dis + ">ใช้ชุดนั้นแทน</button></div>" +
      '<p class="sdt-sync-msg" role="status" aria-live="polite">' + (sync.msg ? esc(sync.msg) : "") + "</p></section>";
  }
  function drawSync(root) {
    var el = root.querySelector("#sdtSync");
    if (!el) return;
    el.innerHTML = syncHtml(state.sync);
    var push = root.querySelector(".sdt-sync-push"), adopt = root.querySelector(".sdt-sync-adopt");
    if (push) push.addEventListener("click", function () { syncPick(root, "push"); });
    if (adopt) adopt.addEventListener("click", function () { syncPick(root, "adopt"); });
    if (vs) vs.update();   // the real vs system card writes nothing while two sets are on screen — and goes on once one is picked
  }
  // what a publish answered: "older" = the copy differs and was kept → the card names how (or goes, when they match after
  // all) · "sent" / "same" = the copy holds this page's settings now → the card goes · an error says nothing new
  function onPublished(root, res) {
    var busy = state.sync && state.sync.busy;
    if (busy) return;   // the user's pick is on its way: its outcome draws the card
    if (res === "older") {
      var c = S.conflictOf(state.cfg, S.lastCopy());
      state.sync = c ? { conflict: c, busy: null, msg: null } : (state.sync && state.sync.done ? state.sync : null);
    } else if ((res === "sent" || res === "same") && state.sync && state.sync.conflict) state.sync = null;
    else return;
    drawSync(root);
  }
  // ใช้ชุดของหน้านี้กับทุกเครื่อง → this browser's settings go up stamped newer than the copy (pushMine) ·
  // ใช้ชุดนั้นแทน → the copy becomes this browser's settings (adoptCopy) and the whole page is redrawn with them
  function syncPick(root, how) {
    if (!state.sync || !state.sync.conflict || state.sync.busy) return null;
    state.sync.busy = how;
    state.sync.msg = how === "push" ? "กำลังส่งค่าตั้งของหน้านี้…" : "กำลังอ่านค่าตั้งของหน้า /signals…";
    drawSync(root);
    if (how === "push") {
      return S.pushMine(state.cfg).then(function (res) {
        if (res === "sent") state.sync = { done: "ส่งค่าตั้งของหน้านี้ขึ้นเซิร์ฟเวอร์แล้ว — หน้า /signals จะใช้ชุดนี้ตอนเปิดครั้งถัดไป" };
        else { state.sync.busy = null; state.sync.msg = "ส่งไม่สำเร็จ — ยังไม่มีอะไรเปลี่ยน ลองอีกครั้งได้"; }
        drawSync(root);
      });
    }
    return S.adoptCopy(state.cfg).then(function (r) {
      if (!r.ok) { state.sync.busy = null; state.sync.msg = "อ่านค่าตั้งบนเซิร์ฟเวอร์ไม่ได้ — " + r.error + " · ยังไม่มีอะไรเปลี่ยน"; drawSync(root); return; }
      state.cfg = r.cfg;
      state.sync = { done: "ใช้ค่าตั้งชุดเดียวกับหน้า /signals แล้ว — หน้านี้คิดสัญญาณใหม่ด้วยชุดนั้น" };
      state.editorOpen = false; state.resetArmed = false;
      if (pmSource() && state.pm.state !== "ok" && state.pm.state !== "loading") readPm(root);
      draw(root);
    });
  }
  function drawConfig(root, asOf) {
    var el = root.querySelector("#sdtConfig");
    el.innerHTML = configHtml(state.cfg, { asOf: asOf, locked: locked(), loading: state.loading, scannedAt: state.scannedAt, editorOpen: state.editorOpen, resetArmed: state.resetArmed });
    wireConfig(root);
  }
  // The holdings card is rebuilt: its capital field (when it has one) shows the stored capital again — whatever unusable
  // text was in the old field, and the "enter the capital" state that text caused, is gone with it. Every caller
  // redraws the results afterwards.
  function drawHoldings(root) {
    var el = root.querySelector("#sdtHoldings");
    state.capitalInvalid = false;
    el.innerHTML = holdingsHtml(state.cfg, { pm: state.pm, locked: locked() });
    wireHoldings(root);
  }
  // The results — and the alert banner over the whole page, worked out from the same result and kept for the menu
  // (round six). Before there is a result to work them out from, the alerts kept show at once.
  function drawResults(root, res) {
    var el = root.querySelector("#sdtResults"), held, nowMs = Date.now();
    // 2026-12-18: the coins' card needs no holdings — under the error card, and while AI Portfolio Manager is read, too
    var cx = state.restoring || (!state.loaded && !state.error) ? { html: "", live: [] } : cryptoNow(nowMs);
    if (state.error) el.innerHTML = errorHtml() + cx.html;
    else if (state.restoring) el.innerHTML = restoringHtml();
    else if (!state.loaded) el.innerHTML = state.loading ? loadingHtml(false) : emptyHtml();
    else if (pmWaiting()) el.innerHTML = loadingHtml(true) + cx.html;   // the closes are in; what is held is not known yet
    else {
      held = heldNow();
      res = res || result(held);
      var live = liveAlerts(ST.alertsOf(res), nowMs), sk = skipsNow();
      // kept as found — every reader leaves the skipped ones out, so เอากลับมา brings them back
      S.writeAlerts(live, state.scannedAt);   // refused when another tab already wrote them from a newer scan
      // 2026-12-18: a signal the user chose not to act on is no alert here either — nor the "latest signal" of the calm card
      live = live.filter(function (a) { return !S.isSkipped(a, sk); });
      drawAlert(root, live.concat(cx.live), res.rows.filter(function (r) { return !isAside(r, sk); }));
      // a ticker no longer watched is not reported as failed
      var watched = tickers(), failed = state.failed.filter(function (tk) { return watched.indexOf(tk) >= 0; });
      var fig = figuresOf(res, held.pm ? state.pm.view : null);
      if (held.pm && state.pm.kept && state.pm.error) fig.stale = true;
      state.lastRes = res;   // the rows a signal tile's "บันทึกว่าทำแล้ว" fills the trades form from
      el.innerHTML = resultsHtml(res, { filter: state.filter, locked: locked(), failed: failed, cached: state.cached, pm: held.pm, outside: held.outside, fx: state.fx,
        noMoney: res.totals.capital == null ? (held.pm ? "pm" : "manual") : null, figures: fig, alerts: live, unscanned: unscannedNow(), log: !!trades,
        skips: sk, unskipArmed: state.unskipArmed, crypto: cx.html });
      wireResults(root);
      if (trades) trades.drawCard();   // new closes or a new rate move the open round trips (redrawn only when they changed)
      if (vs) vs.update();             // …and the real vs system book (written up to the newest close · redrawn only when it changed)
      return;
    }
    drawAlert(root, liveAlerts(S.readAlerts(nowMs), nowMs));
    wireResults(root);
    if (trades) trades.drawCard();
    if (vs) vs.update();
  }
  // the whole page (the holdings card is rebuilt with the rest, so the state its capital field caused goes first)
  function draw(root) {
    state.capitalInvalid = false;
    var res = state.loaded && !state.error && !state.restoring ? result() : null;
    drawSync(root);
    drawConfig(root, res ? res.asOf : null);
    drawHoldings(root);
    drawResults(root, res);
    if (trades) trades.draw();   // the lock reaches the trades card and its form too
    if (vs) vs.draw();           // …and the real vs system card (a form opened before the lock goes)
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
  // grade i was renamed, re-targeted or given a new band: rewrite its name / target / band wherever the cards show
  // them, and the band's two fields (a new target can move one of them) — no rebuild, so a tap that is already on its
  // way to another control still lands
  function syncGrade(root, i) {
    var g = state.cfg.grades[i], k = String(i);
    function mine(sel, fn) { each(root.querySelectorAll(sel), function (el) { if (el.getAttribute("data-g") === k) fn(el); }); }
    mine(".sdt-gname", function (el) { el.textContent = g.name; });
    mine(".sdt-gcap", function (el) { el.textContent = pct(g.cap); });
    mine(".sdt-gband", function (el) { el.textContent = bandNums(g); });
    mine(".sdt-g-min", function (el) { el.value = pct(g.min); });
    mine(".sdt-g-max", function (el) { el.value = pct(g.max); });
    each(root.querySelectorAll(".sdt-w"), function (el) { if (state.cfg.gradeOf[el.getAttribute("data-tk")] === g.name) el.setAttribute("placeholder", pct(g.cap)); });
  }
  function wireConfig(root) {
    var scanBtn = root.querySelector("#sdtScan");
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
      if (b) b.textContent = RESET_LABEL;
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
        var i = Number(f.getAttribute("data-g")), was = state.cfg.grades[i] ? bandNums(state.cfg.grades[i]) : "";
        disarm();
        if (!GradeOps.setCap(state.cfg, i, f.value)) { f.value = pct(state.cfg.grades[i].cap); say(root, CAP_HINT); return; }
        // the band always holds the target: one set outside it took that end of the band along — said, because a
        // field the user did not touch has just changed
        var g = state.cfg.grades[i];
        say(root, bandNums(g) !== was ? BAND + "ของเกรดนี้ถูกขยายเป็น " + bandText(g) + " ให้ครอบ" + TARGET + "ใหม่" : "");
        saveConfig(state.cfg);
        syncGrade(root, i);
        drawResults(root);
      });
    });
    // the two ends of a grade's OK band: refused (and put back) when they would leave the target outside
    function bound(sel, key, set, hint) {
      each(root.querySelectorAll(sel), function (f) {
        f.addEventListener("change", function () {
          var i = Number(f.getAttribute("data-g"));
          disarm();
          if (!set(state.cfg, i, f.value)) { f.value = pct(state.cfg.grades[i][key]); say(root, hint); return; }
          say(root, "");
          saveConfig(state.cfg);
          syncGrade(root, i);
          drawResults(root);
        });
      });
    }
    bound(".sdt-g-min", "min", GradeOps.setMin, MIN_HINT);
    bound(".sdt-g-max", "max", GradeOps.setMax, MAX_HINT);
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
        if (!state.resetArmed) { state.resetArmed = true; b.textContent = RESET_ARMED; return; }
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
    // ---- the tickers watched (round six): add one (button or Enter) · stop watching one. The message is written after
    //      the rebuild — the card it sits in is new.
    function tkSay(text) { var m = root.querySelector("#sdtTkMsg"); if (m) m.textContent = text; }
    var newTk = root.querySelector("#sdtNewTicker"), newGrade = root.querySelector("#sdtNewGrade");
    function addTicker() {
      disarm();
      var got = TickerOps.add(state.cfg, newTk ? newTk.value : "", newGrade ? Number(newGrade.value) : null);
      if (!got.ok) {
        tkSay((got.why === "already" || got.why === "crypto" ? got.ticker + " " : "") + ADD_HINT[got.why]);
        if (newTk && typeof newTk.focus === "function") newTk.focus();
        return;
      }
      rebuilt(["#sdtNewTicker"]);
      tkSay("เพิ่ม " + got.ticker + " แล้ว — กด " + SCAN_LABEL + " เพื่อดึงราคาของตัวนี้");
    }
    each(root.querySelectorAll(".sdt-t-add"), function (b) { b.addEventListener("click", addTicker); });
    if (newTk) newTk.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); addTicker(); } });
    each(root.querySelectorAll(".sdt-t-del"), function (b) {
      b.addEventListener("click", function () {
        var tk = b.getAttribute("data-tk");
        state.resetArmed = false;
        if (!TickerOps.remove(state.cfg, tk)) return;
        rebuilt(["#sdtNewTicker"]);
        tkSay("เลิกติดตาม " + tk + " แล้ว");
      });
    });
  }
  // the holdings card: where the holdings come from · and, when they are typed by hand, the capital in baht, held or
  // not, and the weight really held
  function wireHoldings(root) {
    var cap = root.querySelector("#sdtCapital");
    // unlocked: every valid keystroke counts (the field shows what is stored). Locked: the stored capital is hidden, so a
    // half-typed number must not replace it — nothing changes until the field is committed (blur / Enter).
    function capital(committed) {
      var raw = trim(cap.value), v = parseCapital(raw), lock = locked();
      if (lock && !committed) return;
      if (v != null) {
        state.cfg.capitalThb = v; state.capitalInvalid = false; saveConfig(state.cfg);
        if (lock) cap.value = "";   // committed while locked: the number goes back behind the lock, not left on screen
      } else state.capitalInvalid = !(raw === "" && lock);   // blank while locked = keep the stored capital
      drawResults(root);
    }
    if (cap) {
      cap.addEventListener("input", function () { capital(false); });
      cap.addEventListener("change", function () { capital(true); });
    }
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
    // round seven: a signal acted on for real → the trades form, filled in from that row
    each(root.querySelectorAll(".sdt-sig-log"), function (b) {
      b.addEventListener("click", function () {
        var tk = b.getAttribute("data-log"), kind = b.getAttribute("data-kind"), rows = state.lastRes ? state.lastRes.rows : [];
        var row = null;
        each(rows, function (r) { if (r.ticker === tk) row = r; });
        if (trades && row) trades.prefill(row, isDipKind(kind) ? kind : null);
      });
    });
    // 2026-12-18: not acted on, on purpose → the short form of บันทึกว่าไม่ทำ (the trades card's slot)
    each(root.querySelectorAll(".sdt-sig-skip"), function (b) {
      b.addEventListener("click", function () {
        var tk = b.getAttribute("data-skip"), kind = b.getAttribute("data-kind"), row = null;
        each(state.lastRes ? state.lastRes.rows : [], function (r) { if (r.ticker === tk) row = r; });
        if (trades && row) trades.skip(row, isDipKind(kind) ? kind : signalKindOf(row));
      });
    });
    // เอากลับมา: tapped once it asks, twice the skip is deleted from Decision Journal and the tile is back
    each(root.querySelectorAll(".sdt-sig-unskip"), function (b) {
      b.addEventListener("click", function () {
        var ids = b.getAttribute("data-unskip");
        if (state.unskipArmed !== ids) { state.unskipArmed = ids; b.textContent = "กดอีกครั้งเพื่อเอาการ์ดกลับมา"; return; }
        state.unskipArmed = null;
        if (trades) trades.unskip(ids);
      });
    });
  }

  // ---------------------------------------------------------------- data (system-trading-store.js fetches and keeps)
  function mounted(root) { var m = root.querySelector("#sdtConfig"); return !!m && !!m.innerHTML; }
  // the page's parts (alert banner · config bar · holdings · results · round seven: the real trades card and its form) —
  // each is redrawn on its own afterwards
  var trades = null;
  // what the trades card reads at every draw: the kept closes, the rate, the lock and the tickers watched · 2026-12-18:
  // Model 7C's list (a skip freezes its judgment) and what to do when the skips change (the signals are drawn again) ·
  // 2026-12-24: a fill wrote AI Portfolio Manager → it is read again (the signals follow what PM holds now)
  function tradesCtx() {
    return { locked: locked(), series: state.series, fx: state.fx, tickers: tickers(), watchlist: state.cfg ? watchlistOf(state.cfg) : null,
      onSkips: function () { if (pageRoot && mounted(pageRoot)) drawResults(pageRoot); },
      onPm: function () { if (pageRoot && mounted(pageRoot) && readsPm()) readPm(pageRoot); } };
  }
  // the signals the user chose not to act on: the trades card's (the journal it read, with this browser's queue) — the
  // list kept for every page when there is no card
  function skipsNow() { return trades && typeof trades.skips === "function" ? trades.skips() : S.readSkips(); }
  // the real vs system card (2026-12-19)
  var vs = null;
  // AI Portfolio Manager as the card is told: only a read made on this visit carries the share counts (sleeve) — a read
  // kept from an earlier visit stands in for the holdings card, never here (null = wait for this visit's) · this visit's
  // read failed (with or without a kept one standing in) → an error, and the card writes the day as unread
  function vsPm() {
    var pm = state.pm;
    if (pm.state === "error" || (pm.state === "ok" && pm.kept && pm.error)) return { state: "error", sleeve: null, error: pm.error };
    return pm.state === "ok" && pm.sleeve ? pm : null;
  }
  // what the card reads at every draw: the scan on screen (its closes · when its bars were judged · the tickers it could
  // not fetch), the settings the page judges with, AI Portfolio Manager, the lock, two sets of settings, a scan out of date
  function vsCtx() {
    var wl = state.cfg ? watchlistOf(state.cfg) : [];
    return { locked: locked(), series: state.series, scanAt: state.scanAt, failed: state.failed, watchlist: wl,
      settings: state.cfg ? { watchlist: wl.map(function (w) { return { ticker: w.ticker, grade: w.grade }; }), grades: state.cfg.grades } : null,
      pm: vsPm(), conflict: !!(state.sync && state.sync.conflict), stale: S.needsScan(state.scanMeta, tickers(), Date.now()) };
  }
  function keepScanMeta(rec) {
    state.scanMeta = rec ? { ok: !!rec.ok, tickers: rec.tickers, oldestAt: rec.oldestAt, scanAt: rec.scanAt, scannedAt: rec.scannedAt } : null;
  }
  var pageRoot = null;   // the root mounted — a publish that answers later (saveConfig) draws the two-sets card into it
  function mount(root) {
    pageRoot = root;
    root.innerHTML = '<div id="sdtAlert"></div><div id="sdtSync"></div><div id="sdtConfig"></div><div id="sdtHoldings"></div><div id="sdtResults"></div>' +
      (TR ? '<div id="sdtTrades"></div><div id="sdtTrForm"></div>' : "") + (VS ? '<div id="sdtVs"></div><div id="sdtVsForm"></div>' : "") + RULES_HTML;
    trades = TR ? TR.attach(root, tradesCtx) : null;
    if (trades) trades.open();   // reads the journal once (GET) and sends any fill still waiting
    vs = VS ? VS.attach(root, vsCtx) : null;
    // reads its document once (GET) and sends a write still waiting — then the book catches up with what is on screen
    if (vs) vs.open().then(function () { return vs.update(); });
  }
  var pmSeq = 0;
  // AI Portfolio Manager, READ ONLY (system-trading-store.js readPm: two GETs, both answers or nothing). A good answer is
  // kept for the next visit. A read that fails keeps the last good one — this visit's, or the one kept from before —
  // and the holdings card says so (round six: "จำค่าเดิมเอาไว้"); with none at all the card says the read failed and
  // the hand-typed holdings are used. While a re-read is on its way the last good answer stays on screen.
  function readPm(root) {
    var seq = ++pmSeq;
    if (state.pm.state !== "ok") state.pm = { state: "loading", view: null, at: null, error: null };
    return S.readPm().then(function (next) {
      if (seq !== pmSeq) return;   // a newer read was started after this one: its answer is the one that counts
      if (next.state === "ok") S.savePm(next);
      else if (state.pm.state === "ok" && state.pm.view) next = { state: "ok", view: state.pm.view, at: state.pm.at, error: next.error, kept: true };
      state.pm = next;
      // the hand-typed holdings are on screen: nothing there depends on this answer — the real vs system card does
      if (!pmSource()) { if (vs) vs.update(); return; }
      drawHoldings(root);
      drawResults(root);   // (the real vs system card is told from there)
    });
  }
  // AI Portfolio Manager is read when it is the source — and, with the real vs system card on the page, when the
  // holdings are typed by hand too (the card compares with what that page holds)
  function readsPm() { return pmSource() || !!vs; }
  // USD/THB (system-trading-store.js loadFx: at most one request a day, nothing of the user's in it). An earlier day's
  // rate is used until today's answers — and if it never does; none at all → baht amounts without share counts.
  function loadFx(root) {
    var day = new Date().toISOString().slice(0, 10);
    if (state.fx && state.fx.day === day) return Promise.resolve();
    if (!state.fx) state.fx = S.storedFx();
    return S.loadFx().then(function (got) {
      if (!got) return;   // no answer: what there was (an earlier rate, or none) stays
      var was = state.fx;
      state.fx = got;
      // the answer can come after the scan: the results on screen are redrawn — they alone, no card is rebuilt
      if (state.loaded && !state.error && !state.restoring && !(was && was.thb === got.thb && was.date === got.date)) drawResults(root);
    });
  }
  // A scan: the closes of every ticker watched — kept for the next visit — with AI Portfolio Manager read again when it
  // is the source, and the rate. The scan waits for neither (a read that never answers must not keep the button
  // disabled): each finishes on its own and draws what it changed. Run by Refresh / Scan Signals, by the retry buttons,
  // and by Load Latest Data while this page is open (system-trading-store.js onDataLoaded → the hook open() set).
  function load(root) {
    if (state.loading && state.done) return state.done;   // one scan at a time: a second tap joins the running one
    if (!state.cfg) state.cfg = loadConfig();
    var first = !mounted(root);
    if (first) mount(root);
    state.loading = true;
    state.error = false;
    state.restoring = false;   // a scan started while the kept one was being read back: the scan is newer
    var wasReading = state.pm.state === "loading";
    var reading = readsPm() ? readPm(root) : null;
    var rate = loadFx(root);
    if (first) draw(root);
    else {
      if (reading && pmSource() && state.pm.state === "loading" && !wasReading) drawHoldings(root);   // a retry after a failed read: the card says it is reading again
      drawScan(root);
    }
    var scan = S.fetchSeries(tickers().slice()).then(function (rec) {
      state.loading = false;
      // not one close came back: the error card (the scan kept from before stays kept, for the next visit)
      state.error = !rec.ok;
      if (rec.ok) {
        state.series = rec.series; state.failed = rec.failed; state.cached = rec.cached; state.loaded = true;
        state.scanAt = rec.scanAt; state.scannedAt = rec.scannedAt;
        keepScanMeta(rec);
        S.saveScan(rec);
      }
      // 2026-12-18: the coins come (or fail) on their own — with no stock price at all they are still kept, on the scan
      // kept from before (system-trading-store.js keepCrypto), and shown under the error card
      var kept = null;
      if (rec.crypto) { state.crypto = rec.crypto; if (!rec.ok) kept = S.keepCrypto(rec.crypto); }
      drawScan(root);
      // 2026-12-19: the real vs system card fetches the closes of what is held outside the watchlist, then writes its book
      // on (on its own — the scan button does not wait for it)
      if (vs && rec.ok) vs.refresh();
      return kept;
    });
    state.done = Promise.all([scan, reading, rate]);
    return state.done;
  }
  // Opening the page (round six): no price is fetched. The last scan and the last read of AI Portfolio Manager are read
  // back from this browser and drawn, and AI Portfolio Manager alone is read again, quietly (two GETs), so the holdings
  // and the invested · cash cards match that page. The rate is the one kept. Prices come only from Refresh / Scan
  // Signals here, or from Load Latest Data on any page.
  function open(root) {
    if (state.opened) return state.opened;
    state.cfg = loadConfig();
    mount(root);
    state.fx = S.storedFx();
    state.restoring = true;
    S.setPageScan(function () { return load(root); });
    var usePm = pmSource();
    var reading = readsPm() ? readPm(root) : null;   // (the kept read below stands in for the source only)
    // round eight: the settings copy on the server catches up with this browser's — quiet, unless the copy holds other
    // settings and was kept (2026-12-18: the two-sets card says how they differ and lets the user pick)
    var publishing = S.publishConfig(state.cfg).then(function (res) { onPublished(root, res); return res; });
    draw(root);
    var restore = Promise.all([S.loadScan(), usePm ? S.loadPm() : null]).then(function (got) {
      var rec = got[0], kept = got[1];
      if (!state.restoring) return;   // a scan was started meanwhile: what it fetches is newer than what was kept
      state.restoring = false;
      if (rec) {
        state.series = rec.series; state.failed = rec.failed; state.cached = rec.cached; state.loaded = true;
        state.scanAt = rec.scanAt; state.scannedAt = rec.scannedAt; state.crypto = rec.crypto || null;
        keepScanMeta(rec);
      }
      // the kept read stands in until this visit's answers (an answer that came first wins · a read that already
      // failed leaves its reason on the card)
      if (kept && state.pm.state !== "ok") {
        state.pm = state.pm.state === "error" ? { state: "ok", view: kept.view, at: kept.at, error: state.pm.error, kept: true } : { state: "ok", view: kept.view, at: kept.at, error: null };
        drawHoldings(root);
      }
      drawScan(root);
      // Load Latest Data was pressed after this scan, and its background scan did not finish (the user clicked on to
      // this page first): the request still stands — scan now (independent review, round six)
      if (S.scanDue(rec ? rec.scannedAt : null)) { S.clearDue(); load(root); }
    });
    state.opened = Promise.all([restore, reading, publishing]);
    return state.opened;
  }
  // holding-revalue.js marked AI Portfolio Manager's values to the newest close and saved them (1.5 s after Load Latest
  // Data, or on any page's load): read PM again so the cards follow that page — no price is fetched
  function onRevalued(root) { if (state.cfg && mounted(root) && readsPm()) readPm(root); }
  // another tab's scan wrote the alerts from a NEWER scan than the one on screen: take that scan up (it is kept) — so this
  // tab's next redraw neither shows yesterday's signals nor tries to write their alerts back
  // 2026-12-18: the coins' part has its own scan (cryptoFrom) — /signals or another tab may fetch the coins alone
  function onStorage(root, e) {
    if (!e || e.key !== S.KEYS.alerts || !state.cfg || state.loading) return null;
    var from = 0, cfrom = 0;
    try {
      var raw = JSON.parse(e.newValue || "null");
      from = raw && typeof raw.from === "number" ? raw.from : 0;
      cfrom = raw && typeof raw.cryptoFrom === "number" ? raw.cryptoFrom : 0;
    } catch (err) { from = 0; cfrom = 0; }
    var stocks = from > (state.scannedAt || 0), coins = !!CX && cfrom > cryptoAt();
    if (!stocks && !coins) return null;
    return S.loadScan().then(function (rec) {
      if (!rec || state.loading) return;
      var took = false;
      if (stocks && rec.scannedAt > (state.scannedAt || 0)) {
        state.series = rec.series; state.failed = rec.failed; state.cached = rec.cached; state.loaded = true; state.error = false; state.restoring = false;
        state.scanAt = rec.scanAt; state.scannedAt = rec.scannedAt;
        keepScanMeta(rec);
        took = true;
      }
      if (CX && rec.crypto && rec.crypto.scannedAt > cryptoAt()) { state.crypto = rec.crypto; took = true; }
      if (took) drawScan(root);
    });
  }
  function boot() { var root = document.getElementById("sdtRoot"); if (root) open(root); }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
    // privacy.js fires this on lock / unlock → redraw so the money cells and the capital field follow
    document.addEventListener("portfolio-privacy-changed", function () {
      var root = document.getElementById("sdtRoot");
      if (root && state.cfg) draw(root);
    });
  }
  if (typeof window.addEventListener === "function") {
    var sdtRoot = function () { return typeof document !== "undefined" && document.getElementById ? document.getElementById("sdtRoot") : null; };
    window.addEventListener("holdings-revalued", function () { var root = sdtRoot(); if (root) onRevalued(root); });
    window.addEventListener("storage", function (e) { var root = sdtRoot(); return root ? onStorage(root, e) : null; });
  }

  window.SystemDailyTradingPage = { STORE: S.KEYS.config, loadConfig: loadConfig, saveConfig: saveConfig, cleanConfig: cleanConfig, watchlistOf: watchlistOf, toggleHolding: toggleHolding,
    parseCapital: parseCapital, parseWeight: parseWeight, grades: GradeOps, configHtml: configHtml, holdingsHtml: holdingsHtml, resultsHtml: resultsHtml, notesOf: notesOf,
    figuresOf: figuresOf, alertHtml: alertHtml, load: load, open: open };
})();