(function (root) {
  "use strict";
  // ============================================================
  // /home — System Daily Trading's signals card (2026-12-17 · round eight · Model 8 since 2026-12-29: + ซื้อครึ่งไม้ / ขายครึ่งไม้)
  // spec: docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md §1
  //
  // The user: "ทำหน้าแสดงสัญญาณตาม model7C ให้แสดงสัญญาณ1-3 วัน ว่า ซื้อ หรือ ขาย หรือ reduce เอาไปใส่ไว้หน้า home เลย"
  //
  // Reads ONLY the alert list the menu badge reads (SystemTradingStore.alertsInfo → localStorage sdtAlerts_v1, written by
  // every scan: System Daily Trading's own, or the background one Load Latest Data runs on any page) — the card, the badge
  // and the page's banner can never disagree. Fetches nothing. Order SELL → ขายครึ่งไม้ → REDUCE 50% → BUY → ซื้อครึ่งไม้ →
  // เติมกลับ (the page's
  // labels and colours) · day N of 3 = SystemTrading.alertDayOf · no baht, no share counts.
  // The first card of #mcRoot and, since 2026-12-18 (Model 7C only), the one alert on /home: mission-control-page.js
  // rewrites #mcRoot on every draw — a MutationObserver puts this card back first, above anything mounted there.
  // Redraws on "sdt-alerts-changed" / "storage" (another tab) and by itself at the next 22:00 UTC (a US close · 05:00 Thai),
  // the next 00:00 UTC (a coin's · 07:00 Thai) or when the next alert ends, whichever is first. window.HomeSdtCard. ES5.
  // 2026-12-25 — the user: "หน้า home ส่วน card วันนี้ต้องทำอะไร ให้ดูข้อมูลจาก System Daily Trading เป็นหลักเลย" (chose
  // "7C อย่างเดียว รวมเป็นการ์ดเดียว"): this card IS card 1 "วันนี้ต้องทำอะไร" — mission-control-page.js no longer draws
  // its regime plan + scoring.js list, so the eyebrow lives here.
  // ============================================================
  var MOUNT_ID = "hsRoot";
  var DAY_MS = 864e5, BKK_MS = 7 * 3600e3;   // Thai time = UTC+7 all year
  var ORDER = ["SELL", "HALFSELL", "REDUCE", "BUY", "HALF", "TOPUP"];   // HALFSELL / HALF: Model 8 (2026-12-29)
  var LABEL = { SELL: "SELL", HALFSELL: "SELL · ครึ่งไม้", REDUCE: "REDUCE 50%", BUY: "BUY", HALF: "ซื้อครึ่งไม้", TOPUP: "เติมกลับ" };
  var KIND_CLASS = { SELL: "sell", HALFSELL: "halfsell", REDUCE: "reduce", BUY: "buy", HALF: "half", TOPUP: "topup" };
  var MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function engine() { return root.SystemTrading || null; }
  function store() { return root.SystemTradingStore || null; }
  // "2026-12-14" → "14 ธ.ค." · anything else → ""
  function dayText(ymd) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ""));
    return m ? Number(m[3]) + " " + MONTHS[Number(m[2]) - 1] : "";
  }
  // ms → "16 ธ.ค. 07:12 น." in Thai time
  function stampText(ms) {
    if (!(typeof ms === "number" && isFinite(ms) && ms > 0)) return "";
    var d = new Date(ms + BKK_MS), hh = d.getUTCHours(), mm = d.getUTCMinutes();
    return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm + " น.";
  }
  function daysOf(a, now) {
    var E = engine(), n = E && typeof E.alertDayOf === "function" ? E.alertDayOf(a, now) : null, total = E && E.ALERT_DAYS ? E.ALERT_DAYS : 3;
    return { n: n, total: total };
  }
  function isCoin(a) { return !!a && a.cal === "7d"; }   // BTC / ETH (2026-12-18): calendar days, no grade
  function dots(n, total) { var s = ""; for (var i = 1; i <= total; i++) s += i <= n ? "●" : "○"; return s; }
  function sorted(items) {
    return items.map(function (a, i) { return { a: a, i: i }; }).sort(function (x, y) {
      return ORDER.indexOf(x.a.kind) - ORDER.indexOf(y.a.kind) || x.i - y.i;
    }).map(function (x) { return x.a; });
  }
  function itemHtml(a, now) {
    var d = daysOf(a, now), kind = KIND_CLASS[a.kind] || "buy";
    var day = d.n == null ? "" : '<span class="hs-days" aria-label="วันที่ ' + d.n + " จาก " + d.total + '">' + dots(d.n, d.total) + "</span>" +
      '<span class="hs-day">วันที่ ' + d.n + "/" + d.total + "</span>";
    var since = dayText(a.since), coin = isCoin(a);
    // 2026-12-18: a coin (cal "7d") shows its name (BTC) and คริปโต where a stock shows its grade
    return '<li class="hs-item hs-k-' + kind + '"><span class="hs-badge">' + esc(LABEL[a.kind] || a.kind) + "</span>" +
      '<b class="hs-tk">' + esc(coin && a.label ? a.label : a.ticker) + "</b> " + (coin ? '<span class="hs-grade hs-coin">คริปโต</span>' : '<span class="hs-grade">' + esc(a.grade) + "</span>") + day +
      (since ? '<span class="hs-since">เริ่ม ' + esc(since) + "</span>" : "") +
      (a.unconfirmed ? '<span class="hs-unc">รอยืนยัน</span>' : "") + "</li>";
  }
  // info = SystemTradingStore.alertsInfo(now): { items (live alerts), from (ms of the stocks' scan), scanned (stocks judged), cryptoFrom (ms of the coins') }
  function html(info, now) {
    info = info && typeof info === "object" ? info : { items: [], from: 0, scanned: false };
    var items = sorted(Array.isArray(info.items) ? info.items.filter(function (a) { return a && ORDER.indexOf(a.kind) >= 0; }) : []);
    var urgent = items.some(function (a) { return a.kind === "SELL" || a.kind === "REDUCE" || a.kind === "HALFSELL"; });
    var tone = !items.length ? "gc-neutral" : urgent ? "gc-danger" : "gc-calm";
    var when = stampText(info.from);
    var head = '<div class="hs-head"><h2 class="hs-title" id="hsTitle">🚦 สัญญาณ System Daily Trading' + (items.length ? ' <span class="hs-count">' + items.length + " สัญญาณ</span>" : "") + "</h2>" +
      '<a class="hs-all" href="/system-daily-trading">ดูทั้งหมด →</a></div>' +
      '<p class="hs-sub">Model 8 · แสดงสัญญาณใน 3 วันทำการแรก — ซื้อ / ขาย / REDUCE 50% / เติมกลับ / ครึ่งไม้' + (items.some(isCoin) ? " · คริปโต (Model 7C) 3 วันแรก (นับทุกวัน)" : "") + "</p>";
    var body;
    // scanned = the STOCKS were judged here (alertsInfo.from is theirs alone) — a coins-only scan (/signals with the
    // AI Portfolio Manager unreadable) lists its coin alerts but must not pass for "no new stock signal"
    if (!info.scanned && !items.length) {
      body = '<p class="hs-empty">ยังไม่มีผลสแกน Model 8 ในเบราว์เซอร์นี้ — กด Load Latest Data หรือเปิดหน้า <a href="/system-daily-trading">System Daily Trading</a></p>';
    } else if (!items.length) {
      body = '<p class="hs-empty">ไม่มีสัญญาณใหม่ใน 3 วันทำการ — ถือตามเดิม' + (when ? " · จากผลสแกน " + esc(when) : "") + "</p>";
    } else {
      var coinWhen = items.some(isCoin) ? stampText(info.cryptoFrom) : "";
      body = '<ul class="hs-list">' + items.map(function (a) { return itemHtml(a, now); }).join("") + "</ul>" +
        '<p class="hs-foot">' + (!info.scanned ? "หุ้นยังไม่มีผลสแกน Model 8 ในเบราว์เซอร์นี้ · " : when ? "จากผลสแกน " + esc(when) + " · " : "") +
        (coinWhen ? "คริปโต " + esc(coinWhen) + " · " : "") + "ราคาปิดของแท่งที่ปิดตลาดแล้ว · ไม่ใช่คำแนะนำการลงทุน</p>";
    }
    return '<section class="hs-card gc-card ' + tone + ' mc-fade" aria-labelledby="hsTitle">' +
      '<p class="mc-eyebrow hs-eyebrow">1 · วันนี้ต้องทำอะไร</p>' + head + body + "</section>";
  }

  // ---------------------------------------------------------------- the DOM
  function doc() { return root.document || null; }
  // the card's element, first in #mcRoot (created, or moved back up) · null without #mcRoot
  function mount() {
    var d = doc(), host = d && d.getElementById ? d.getElementById("mcRoot") : null;
    if (!host) return null;
    var el = d.getElementById(MOUNT_ID);
    if (!el || el.parentNode !== host) { el = d.createElement("div"); el.id = MOUNT_ID; }
    if (host.firstChild !== el) host.insertBefore(el, host.firstChild);
    return el;
  }
  var timer = null;
  // the next moment the card can change by itself: an alert ends, 22:00 UTC (a US stock's close becomes final · 05:00
  // Thai, 2026-12-30) or 00:00 UTC (a coin's · 07:00 Thai)
  function nextWake(info, now) {
    var day = Math.floor(now / DAY_MS) * DAY_MS, t = day + 22 * 3600e3;
    if (t <= now) t = day + DAY_MS;
    (info.items || []).forEach(function (a) { if (a.expiresAt > now && a.expiresAt < t) t = a.expiresAt; });
    return Math.max(t - now + 1000, 1000);
  }
  function render() {
    var el = mount(), S = store();
    if (!el) return;
    var now = Date.now(), info = S && typeof S.alertsInfo === "function" ? S.alertsInfo(now) : { items: [], from: 0, scanned: false };
    var out = html(info, now);
    if (el.innerHTML !== out) el.innerHTML = out;
    if (timer && typeof root.clearTimeout === "function") root.clearTimeout(timer);
    if (typeof root.setTimeout === "function") timer = root.setTimeout(render, Math.min(nextWake(info, now), 2147483647));
  }
  function watch() {
    var d = doc(), host = d && d.getElementById ? d.getElementById("mcRoot") : null;
    if (!host || typeof root.MutationObserver !== "function") return;
    try {
      new root.MutationObserver(function () {
        var el = d.getElementById(MOUNT_ID);
        if (!el || el.parentNode !== host) render();
        else if (host.firstChild !== el) host.insertBefore(el, host.firstChild);
      }).observe(host, { childList: true });
    } catch (e) { /* no observer: the first draw still stands */ }
  }
  var KEY = "sdtAlerts_v1";   // = SystemTradingStore.KEYS.alerts
  // 2026-12-18 · บันทึกว่าไม่ทำ: the signals the user chose not to act on (= SystemTradingStore.KEYS.skips) — alertsInfo
  // leaves them out, so another tab setting one aside (or bringing it back) redraws the card too
  var SKIPS_KEY = "sdtSkips_v1";
  function boot() {
    render();
    watch();
    if (typeof root.addEventListener === "function") {
      root.addEventListener("sdt-alerts-changed", render);
      root.addEventListener("storage", function (e) { if (!e || e.key === KEY || e.key === SKIPS_KEY || e.key === null) render(); });
    }
  }

  root.HomeSdtCard = { MOUNT_ID: MOUNT_ID, html: html, render: render, mount: mount, nextWake: nextWake };
  var d0 = doc();
  if (d0) {
    if (d0.readyState === "loading" && typeof d0.addEventListener === "function") d0.addEventListener("DOMContentLoaded", boot);
    else boot();
  }
})(typeof window !== "undefined" ? window : this);
