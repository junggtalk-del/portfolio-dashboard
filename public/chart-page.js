(function () {
  "use strict";
  // ============================================================
  // ChartPage — /chart and /chart/<SYM> (menu "🕯️ Price Chart" · 2027-01-01, the user: "เอาส่วนของ price chart ขึ้นมาเป็น
  // เมนูใหม่เลย ของเดิมก็ให้อยู่ไปนะ … จะมาใช้ที่นี่ ไม่ใช่ tradingview แล้ว" · "ทำ 1 + 2": type any symbol + arrows)
  // spec: docs/superpowers/specs/2027-01-01-price-chart-page-design.md
  //   the chart = AssetChart (asset-chart.js — the /asset card: candles, lines, Model 8 / 7C chip, arrows, full screen)
  //   this file owns the symbol box (inside the card header, so it works in full screen), the daily fetch and the URL
  //   start      the path → the last opened → the first PM holding → QQQ (ChartSymbols.startSymbol)
  //   no bars    (an unknown name, or the price source down — /api/ohlc answers the same) → one message + "ลองใหม่",
  //              and the symbol is not kept in "เปิดล่าสุด"
  //   switching  only the newest pick draws: an answer for an older pick is dropped
  // Tickers only — no money on this page.
  // 2027-01-02 cp-2 — the model picker (spec 2027-01-02-chart-model-picker-design.md · the user: "เลือกสินทรัพย์มา แล้วก็จะมี
  //   model ที่สินทรัพย์นั้นใช้อยู่ … ถ้าไปเลือกสินทรัพย์ที่ยังไม่มี model ก็ให้ default model8 ไป แล้วให้สามารถลองเปลี่ยน model
  //   เองได้"): 7C · 8 · 9 in the card header (so full screen keeps it). A symbol that mounts starts on the model the system
  //   uses for it (AssetChartModel.modelFor — BTC / ETH 9 · others 8 · an other …-USD pair none → 8); the same symbol
  //   re-opened keeps the pick; a failed open changes nothing. A press → AssetChart.setModel (no new fetch). The system's
  //   own model carries a dot. No AssetChartModel / no AssetChart.setModel → no picker, the chart's automatic answer.
  // 2027-01-02 cp-3 — QQQ's SMA 150 (spec 2027-01-02-chart-qqq-gate-design.md · the user: "ทำไมฉันไม่เห็น sma150 ใน qqq"):
  //   an SMA150 line button, hidden until AssetChart shows it (QQQ on Model 8 only) · the QQQ pill is AssetChart's (ac-5).
  // 2027-01-02 cp-4 — the measure tool (spec 2027-01-02-chart-measure-design.md · the user: "วัดจากจุดนึงไปจุดนึง แล้วเห็น %
  //   บวกหรือลบ"): a "วัด" button between the model picker and เต็มจอ (ids.measure) · the tool itself is ChartMeasure
  //   (chart-measure.js) run by AssetChart (ac-6), which enables the button once bars are drawn.
  // ============================================================
  var VERSION = "cp-4";
  var IDS = { tf: "cpTf", readout: "cpReadout", lines: "cpLines", note: "cpNote", fs: "cpFs", card: "cpChartCard", measure: "cpMeasure" };
  var TF = ["15m", "1h", "4h", "12h", "D", "W", "M"];
  var LINES = [["ema12", "EMA12", "#f59e0b"], ["ema26", "EMA26", "#a855f7"], ["sma200", "SMA200", "#64748b"], ["sma225", "SMA225", "#0ea5e9"], ["sma150", "SMA150", "#f472b6"]];
  var FS_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // a ruler laid on the diagonal (the measure button · cp-4)
  var MEASURE_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3 17 17 3l4 4L7 21z M7 13l2 2 M10 10l2 2 M13 7l2 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  var CS = window.ChartSymbols;
  // model = the pick (null until a chart mounts) · chart = the symbol on screen { key, sys: the system's model or null }
  var S = { token: 0, shown: null, mounted: false, watchlist: null, groups: [], open: false, typed: false, active: -1, items: [], model: null, chart: null };
  var el = {};

  function storage() { try { return window.localStorage; } catch (e) { return null; } }
  // the picker needs both ends: the model module (which model a symbol uses) and a chart that can switch
  function models() {
    var M = window.AssetChartModel, A = window.AssetChart;
    return M && typeof M.modelFor === "function" && Array.isArray(M.MODELS) && A && typeof A.setModel === "function" ? M : null;
  }
  function failText(key) { return "ดึงราคาของ " + key + " ไม่ได้ — ไม่มีชื่อนี้ หรือแหล่งราคาขัดข้องอยู่"; }

  // a small element builder: attrs (class / role / aria-* / data-* …) + children (elements) or one text
  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (typeof kids === "string") n.textContent = kids;
    else (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  // ---------- the card (the /asset chart card's classes, so asset.css dresses it the same)
  function prefs() {
    try { return window.AssetChart && window.AssetChart.data ? window.AssetChart.data.loadPrefs(storage()) : { tf: "D", hidden: [] }; } catch (e) { return { tf: "D", hidden: [] }; }
  }
  function render(root) {
    var pref = prefs(), tfOn = TF.indexOf(pref.tf) >= 0 ? pref.tf : "D";
    el.input = h("input", { id: "cpSym", class: "cp-sym", type: "text", role: "combobox", "aria-label": "ชื่อหุ้น", "aria-autocomplete": "list",
      "aria-expanded": "false", "aria-controls": "cpSuggest", autocomplete: "off", autocapitalize: "characters", spellcheck: "false",
      enterkeyhint: "go", placeholder: "พิมพ์ชื่อหุ้น เช่น DDOG · BTC · ^NDX" });
    el.list = h("ul", { id: "cpSuggest", class: "cp-suggest", role: "listbox", "aria-label": "รายชื่อหุ้น" });
    el.list.hidden = true;
    el.hint = h("p", { id: "cpHint", class: "cp-hint", role: "status", "aria-live": "polite" });
    el.hint.hidden = true;
    var fs = h("button", { type: "button", class: "gc-btn gc-btn-ghost a360-fs", id: "cpFs", "aria-label": "เปิดกราฟเต็มจอ", "aria-pressed": "false", title: "เปิดกราฟเต็มจอ" });
    var ic = h("span", { class: "cp-fs-ic", "aria-hidden": "true" });
    ic.innerHTML = FS_ICON;
    fs.appendChild(ic);
    fs.appendChild(h("span", {}, "เต็มจอ"));
    var ACM = models();
    el.model = h("div", { class: "cp-model", id: "cpModel", role: "group", "aria-label": "เลือก Model" },
      [h("span", { class: "cp-model-k", "aria-hidden": "true" }, "Model")].concat((ACM ? ACM.MODELS.slice() : []).map(function (m) {
        var b = h("button", { type: "button", class: "gc-btn gc-btn-ghost", "data-model": m, "aria-pressed": "false", title: "Model " + m }, [h("span", {}, m)]);
        b.disabled = true;   // waits for the first chart
        b.addEventListener("click", function () { pickModel(m); });
        return b;
      })));
    el.model.hidden = !ACM;
    // the measure tool's button (cp-4): AssetChart (ac-6) binds it, enables it once bars are drawn and keeps aria-pressed
    var ms = h("button", { type: "button", class: "gc-btn gc-btn-ghost cp-measure", id: "cpMeasure", "aria-pressed": "false",
      title: "วัด % ระหว่างสองจุด — คลิกจุดแรก แล้วคลิกจุดที่สอง · Shift + คลิกบนกราฟ ก็เริ่มวัดได้ · คลิกอีกครั้งหรือกด Esc เพื่อล้าง" });
    var mic = h("span", { class: "cp-fs-ic", "aria-hidden": "true" });
    mic.innerHTML = MEASURE_ICON;
    ms.appendChild(mic);
    ms.appendChild(h("span", {}, "วัด"));
    ms.disabled = true;   // waits for the first chart
    var head = h("div", { class: "mc-panel-head cp-head" }, [
      h("div", { class: "cp-sym-box" }, [el.input, el.list, el.hint]),
      h("div", { class: "a360-head-tools" }, [el.model, ms, fs])
    ]);
    var tf = h("div", { class: "a360-tf", id: "cpTf", role: "group", "aria-label": "กรอบเวลา" }, TF.map(function (k) {
      return h("button", { type: "button", class: "gc-btn gc-btn-ghost" + (k === tfOn ? " is-active" : ""), "data-tf": k, "aria-pressed": String(k === tfOn) }, k);
    }));
    var lines = h("div", { class: "a360-lines", id: "cpLines", role: "group", "aria-label": "เส้นบนกราฟ กดเพื่อซ่อนหรือแสดง" }, [
      h("span", { class: "a360-candle-key" }, [h("i", { style: "background:#10b981" }), h("span", {}, "ขึ้น"), h("i", { style: "background:#f43f5e" }), h("span", {}, "ลง")])
    ].concat(LINES.map(function (l) {
      var off = pref.hidden.indexOf(l[0]) >= 0;
      var b = h("button", { type: "button", class: "a360-line" + (off ? " is-off" : ""), "data-line": l[0], "aria-pressed": String(!off) },
        [h("i", { style: "background:" + l[2] }), h("span", {}, l[1]), h("span", { class: "a360-lv" })]);
      // SMA150 = QQQ's half-lot line: hidden until AssetChart shows it (QQQ with Model 8 picked · cp-3)
      if (l[0] === "sma150") {
        b.hidden = true;
        b.setAttribute("title", "SMA150 ของ QQQ — ครึ่งไม้ Model 8 นับเมื่อ EMA12 ตัดขึ้นในวันที่ QQQ ปิดไม่ต่ำกว่าเส้นนี้");
      }
      return b;
    })).concat([(function () {
      var off = pref.hidden.indexOf("arrows") >= 0;
      return h("button", { type: "button", class: "a360-line a360-arrow-btn" + (off ? " is-off" : ""), "data-line": "arrows", "aria-pressed": String(!off) },
        [h("span", { "aria-hidden": "true" }, "▲▼"), h("span", {}, "ลูกศร")]);
    })()]));
    el.host = h("div", { class: "a360-chart-wrap", id: "cpChart" }, [h("div", { class: "a360-tv-wait" }, "กำลังโหลดกราฟ…")]);
    var credit = h("div", { class: "a360-credit" }, [h("span", {}, "กราฟวาดด้วย "),
      h("a", { href: "https://www.tradingview.com/", target: "_blank", rel: "noopener" }, "TradingView Lightweight Charts™"),
      h("span", {}, " · Copyright © 2025 TradingView, Inc.")]);
    el.card = h("section", { class: "mc-card mc-panel gc-card gc-neutral a360-chart-card cp-card", id: "cpChartCard" }, [
      head, tf, h("div", { class: "a360-readout", id: "cpReadout" }), lines, el.host, h("div", { class: "a360-note", id: "cpNote" }), credit
    ]);
    root.textContent = "";
    root.appendChild(el.card);
    bindBox();
  }

  // ---------- the suggestions (ChartSymbols.groupsOf · holdings from the snapshot · the SDT watchlist from BigCache)
  function holdings() {
    try {
      var s = window.PortfolioDataSnapshot && window.PortfolioDataSnapshot.read();
      return s && s.portfolioHoldings && Array.isArray(s.portfolioHoldings.data) ? s.portfolioHoldings.data : [];
    } catch (e) { return []; }
  }
  function refreshGroups() {
    S.groups = CS.groupsOf({ holdings: holdings(), watchlist: S.watchlist, recent: CS.readRecent(storage()) });
    if (S.open) renderList();
  }
  function loadWatchlist() {
    var BC = window.BigCache;
    if (!BC || typeof BC.get !== "function") return;
    var p;
    try { p = BC.get("sdt_scan_v1"); } catch (e) { return; }
    Promise.resolve(p).then(function (rec) {
      S.watchlist = rec && Array.isArray(rec.tickers) ? rec.tickers : null;
      refreshGroups();
    }, function () { /* no IndexedDB: no watchlist group */ });
  }
  function renderList() {
    var groups = S.typed ? CS.filter(S.groups, el.input.value) : S.groups, n = 0;
    S.items = [];
    el.list.textContent = "";
    groups.forEach(function (g) {
      el.list.appendChild(h("li", { class: "cp-group", role: "presentation" }, g.label));
      g.items.forEach(function (it) {
        var i = n++, li = h("li", { class: "cp-opt", role: "option", id: "cpOpt" + i, "data-key": it.key, "aria-selected": String(i === S.active) }, it.key);
        if (i === S.active) li.classList.add("is-active");
        li.addEventListener("mousedown", function (e) { if (e && e.preventDefault) e.preventDefault(); pick(it.key); });
        S.items.push(it);
        el.list.appendChild(li);
      });
    });
    if (S.active >= S.items.length) S.active = S.items.length - 1;
    el.list.hidden = !S.open || !S.items.length;
    el.input.setAttribute("aria-expanded", String(!el.list.hidden));
    if (S.active >= 0 && !el.list.hidden) el.input.setAttribute("aria-activedescendant", "cpOpt" + S.active);
    else el.input.removeAttribute("aria-activedescendant");
  }
  function openList() { S.open = true; renderList(); }
  function closeList() { S.open = false; S.active = -1; renderList(); }
  function showHint(text) { el.hint.textContent = text; el.hint.hidden = !text; }
  function pick(text) {
    closeList();
    el.input.value = typeof text === "string" ? text : "";
    open(text);
  }
  function bindBox() {
    el.input.addEventListener("focus", function () {
      S.typed = false;
      S.active = -1;
      try { el.input.select(); } catch (e) { /* nothing to select */ }
      openList();
    });
    el.input.addEventListener("input", function () {
      S.typed = true;
      S.active = -1;
      showHint("");
      openList();
    });
    el.input.addEventListener("keydown", function (e) {
      var k = e && e.key;
      if (k === "ArrowDown" || k === "ArrowUp") {
        if (e.preventDefault) e.preventDefault();
        if (!S.open) { openList(); return; }
        S.active = k === "ArrowDown" ? Math.min(S.active + 1, S.items.length - 1) : Math.max(S.active - 1, -1);
        renderList();
      } else if (k === "Enter") {
        if (e.preventDefault) e.preventDefault();
        var it = S.open && S.active >= 0 ? S.items[S.active] : null;
        pick(it ? it.key : el.input.value);
      } else if (k === "Escape" || k === "Esc") {
        if (S.open) { if (e.preventDefault) e.preventDefault(); closeList(); }
      }
    });
    // leaving the box: the list closes and the box shows what the chart shows again
    el.input.addEventListener("blur", function () {
      closeList();
      if (S.shown) el.input.value = S.shown.key;
    });
  }

  // ---------- the model picker: the pick pressed · the system's model marked (is-system + dot + title) · waits for a chart
  function syncPicker() {
    var c = S.chart;
    Array.prototype.slice.call(el.model.querySelectorAll("[data-model]")).forEach(function (b) {
      var m = b.getAttribute("data-model"), isSys = !!c && c.sys === m, dot = b.querySelector(".cp-model-dot");
      b.disabled = !S.mounted;
      b.setAttribute("aria-pressed", String(!!S.mounted && m === S.model));
      b.classList.toggle("is-system", isSys);
      b.setAttribute("title", isSys ? "Model " + m + " · ระบบใช้ตัวนี้กับ " + c.key : "Model " + m);
      if (isSys && !dot) b.appendChild(h("i", { class: "cp-model-dot", "aria-hidden": "true" }));
      else if (!isSys && dot) b.removeChild(dot);
    });
  }
  // a press switches the chart on screen (no new fetch) — also while another symbol loads: that one starts on its own model
  function pickModel(m) {
    if (!S.mounted || m === S.model || !models()) return;
    S.model = m;
    syncPicker();
    window.AssetChart.setModel(m);
  }

  // ---------- open a symbol: the newest pick wins · a failure is shown, never kept
  function setLoading(on) { el.card.classList.toggle("a360-chart-loading", !!on); }
  function clearFailures() {
    Array.prototype.slice.call(el.host.querySelectorAll(".cp-fail")).forEach(function (f) { if (f.parentNode) f.parentNode.removeChild(f); });
  }
  // a chart already on screen stays (its full screen, its saved prefs): the message sits over it with a close button ·
  // nothing on screen yet: the message takes the chart box (final review 2027-01-01)
  function showFailure(n) {
    var retry = h("button", { type: "button", class: "gc-btn gc-btn-ghost cp-retry", id: "cpRetry" }, "ลองใหม่");
    retry.addEventListener("click", function () { open(n.key); });
    var kids = [h("p", {}, failText(n.key)), retry];
    if (S.mounted) {
      var x = h("button", { type: "button", class: "cp-fail-x", "aria-label": "ปิดข้อความ" }, "✕");
      x.addEventListener("click", clearFailures);
      kids.push(x);
    }
    clearFailures();
    if (!S.mounted) el.host.textContent = "";
    el.host.appendChild(h("div", { class: "cp-fail" + (S.mounted ? " is-over" : ""), role: "alert" }, kids));
  }
  function remember(n) {
    var st = storage();
    CS.writeRecent(st, CS.pushRecent(CS.readRecent(st), n.key));
    var want = "/chart/" + encodeURIComponent(n.key);
    try { if (window.location.pathname !== want && window.history && window.history.replaceState) window.history.replaceState(null, "", want); } catch (e) { /* a sandbox that refuses */ }
    document.title = n.key + " · Price Chart";
    refreshGroups();
  }
  function open(text) {
    var n = CS.normalize(text);
    if (!n.ok) { showHint(CS.hint(n.reason)); return Promise.resolve(false); }
    // a listed symbol (a PM holding) keeps its Yahoo symbol — BRK.B is asked as BRK-B
    var listed = CS.find(S.groups, n.key);
    if (listed && typeof listed.provider === "string" && listed.provider) n = { ok: true, key: n.key, provider: listed.provider, label: n.label };
    showHint("");
    var token = ++S.token;
    el.input.value = n.key;
    setLoading(true);
    var p;
    try { p = window.fetch("/api/ohlc?symbol=" + encodeURIComponent(n.provider) + "&days=1500", { cache: "no-store" }); } catch (e) { p = Promise.reject(e); }
    return Promise.resolve(p).then(function (r) { return r && r.ok ? r.json() : null; }).then(null, function () { return null; }).then(function (d) {
      if (token !== S.token) return false;   // another pick went out after this one
      setLoading(false);
      var bars = d && Array.isArray(d.bars) ? d.bars.filter(function (b) { return b && typeof b.close === "number" && isFinite(b.close) && b.close > 0; }) : [];
      // the user typing in the box meanwhile: their text stays (leaving the box shows the chart's symbol)
      var typing = S.typed && document.activeElement === el.input;
      if (!bars.length) {
        if (!S.mounted) S.shown = n;   // a kept chart keeps its name for the box
        showFailure(n);
        return false;
      }
      S.shown = n;
      if (!typing) el.input.value = n.key;
      if (!window.AssetChart || typeof window.AssetChart.mount !== "function") {
        el.host.textContent = "";
        el.host.appendChild(h("div", { class: "cp-fail", role: "alert" }, [h("p", {}, "โหลดตัววาดกราฟไม่สำเร็จ — ลองโหลดหน้าใหม่")]));
        return false;
      }
      clearFailures();   // a message from an earlier failure
      var opts = { symbol: n.key, providerSymbol: n.provider, dailyBars: bars, dailyFetchedAt: (d && d.fetchedAt) || null, closesOnly: null, ids: IDS };
      var ACM = models();
      if (ACM) {
        // a new symbol on screen starts on the system's model for it (none → 8) · the same symbol keeps the pick
        if (!S.mounted || !S.chart || S.chart.key !== n.key) {
          var sys = ACM.modelFor(n.key, n.provider);
          S.chart = { key: n.key, sys: sys };
          S.model = sys || "8";
        }
        opts.model = S.model;
      }
      window.AssetChart.mount(el.host, opts);
      S.mounted = true;
      syncPicker();
      remember(n);
      return true;
    });
  }

  function init() {
    var root = document.getElementById("chartPage");
    if (!root || !CS) return;
    render(root);
    refreshGroups();
    loadWatchlist();
    window.addEventListener("portfolio-data-snapshot", refreshGroups);
    open(CS.startSymbol({ path: window.location.pathname, recent: CS.readRecent(storage()), holdings: holdings() }));
  }

  window.ChartPage = { VERSION: VERSION, open: function (key) { return open(key); }, model: function () { return S.model; } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
