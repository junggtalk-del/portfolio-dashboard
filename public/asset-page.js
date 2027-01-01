(function () {
  "use strict";

  const root = document.getElementById("asset360");
  const isDev = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  let CURRENT = null;
  const ohlcCache = {};
  const ohlcAt = {};       // the daily answer's fetchedAt — the chart judges which bars are closed at it (engine rule)
  const ohlcTried = {};    // the daily OHLC request answered nothing / failed → the chart uses the snapshot's closes
  const ohlcInflight = {}; // one request per symbol, however many renders happen meanwhile
  let renderPending = false; // a render that waited while the chart was full screen
  let PICK_GROUPS = [];      // the chart's symbol menu (2027-01-01): AssetChartPicker.listOf for this page
  let chartPick = null;      // the menu's item the chart shows instead of the page's symbol · null = the page's own

  // ---------------------------------------------------------------- helpers
  function fin(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c]));
  }
  function num(v, d = 2) {
    const n = fin(v);
    return n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d });
  }
  function signedPct(v) {
    const n = fin(v);
    if (n == null) return "—";
    return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
  }
  function upDown(v) {
    const n = fin(v);
    return n == null ? "" : n >= 0 ? "mc-up" : "mc-down";
  }

  // ---------------------------------------------------------------- glass cards (glass-cards.css gc-2)
  // การ์ด → สถานะที่หน้าคำนวณอยู่แล้ว → tone · ไม่มีสถานะ → gc-neutral (ไม่ประดิษฐ์สถานะใหม่)
  //   สัญญาณ (Scoring.classifySignal .tone)  bull → calm · watch-bull / neutral → normal · watch-bear → warning · bear → danger · waiting → neutral
  //   Signal Score (Scoring.bandFor .grade · สีเดิมเขียว/เขียวอมฟ้า/เหลือง/ส้ม/แดง)  A / B → calm · C / D → warning · E → danger
  //   เปลี่ยนวันนี้ (upDown)  mc-up → calm · mc-down → danger
  //   Thesis Score = สถานะ thesis แบบเดียวกับ /thesis §2 + การ์ดเทียบ (thesis-page.js / thesis-compare.js GC_THESIS บนแถบของ
  //     thesis-engine.js thesisStatus 85/70/55/40)  Very Strong / Strong (≥ 70) → calm · Neutral (≥ 55) → normal · Weak (≥ 40) → warning · Broken → danger
  //   Action (การ์ด hero) = action.key ที่หน้านี้แสดง (Scoring.actionFromSignal → ThesisReconcile.forAsset) — สีเดียวกับการ์ดของ /action-center
  //     ที่ลิงก์มาหน้านี้: การ์ดหุ้นที่ถือ positionVerdict() (action-center-page.js) → GC_POS_TONE  sell → danger · buy → calm · watch → warning · none → neutral
  //     key ที่ positionVerdict ไม่มีคำตัดสิน (⚪ rank 3) → การ์ดตัดสินใจ ACTION_CODE code → decisionTone() → GC_DECISION_TONE  watch → warning
  //       (แถว watchlist ไม่มีการ์ดหุ้นที่ถือ — การ์ดตัดสินใจคือการ์ดเดียวที่ /action-center แสดง)
  //     SELL_ALL / SELL_FIRST / REVIEW_THESIS → danger · BUY_DIP / BUY_MORE / HOLD_ADD → calm · HOLD_CORE / HOLD_LIMIT / WATCH_CLOSELY → warning ·
  //     BUY_FIRST_WAIT_VOLUME / BUY_FIRST_SMALL / WATCH_WAIT (code watch) → warning · อื่น ๆ (DATA_WAITING / AVOID_WAIT) → neutral
  //   EMA (กติกาหน้า: EMA12 < EMA26 = ขายไม้แรก / ลดน้ำหนัก)  EMA_BULLISH → calm · EMA_BEARISH → warning
  //   SMA200 (กติกาหน้า: ราคา < SMA200 = ขายหมด)  ABOVE_SMA200 → calm · BELOW_SMA200 → danger
  //   RSI zone  แข็งแรง → calm · กลาง → normal · อ่อนแรง / Overbought / Oversold → warning
  //   วอลุ่ม  ยืนยัน (≥ 1x) → calm · ยังไม่ยืนยัน → normal
  //   Data Quality  มีป้าย "ข้อมูลเริ่มเก่า" → warning
  var GC_SIGNAL_TONE = { bull: "gc-calm", "watch-bull": "gc-normal", neutral: "gc-normal", "watch-bear": "gc-warning", bear: "gc-danger", waiting: "gc-neutral" };
  var GC_GRADE_TONE = { A: "gc-calm", B: "gc-calm", C: "gc-warning", D: "gc-warning", E: "gc-danger" };
  var GC_RSI_TONE = { "แข็งแรง": "gc-calm", "กลาง": "gc-normal", "อ่อนแรง": "gc-warning", Overbought: "gc-warning", Oversold: "gc-warning" };
  var GC_ACTION_TONE = {
    SELL_ALL: "gc-danger", SELL_FIRST: "gc-danger", REVIEW_THESIS: "gc-danger",
    BUY_DIP: "gc-calm", BUY_MORE: "gc-calm", HOLD_ADD: "gc-calm",
    HOLD_CORE: "gc-warning", HOLD_LIMIT: "gc-warning", WATCH_CLOSELY: "gc-warning",
    BUY_FIRST_WAIT_VOLUME: "gc-warning", BUY_FIRST_SMALL: "gc-warning", WATCH_WAIT: "gc-warning"
  };
  function toneIn(map, k) { return k != null && Object.prototype.hasOwnProperty.call(map, k) ? map[k] : "gc-neutral"; }
  function signalTone(signal) { return signal ? toneIn(GC_SIGNAL_TONE, signal.tone) : "gc-neutral"; }
  function scoreTone(timing) { return timing && fin(timing.score) != null ? toneIn(GC_GRADE_TONE, timing.grade) : "gc-neutral"; }
  function changeTone(v) { var c = upDown(v); return c === "mc-up" ? "gc-calm" : c === "mc-down" ? "gc-danger" : "gc-neutral"; }
  function thesisTone(th) {
    var s = th ? fin(th.score) : null;
    return s == null ? "gc-neutral" : s >= 70 ? "gc-calm" : s >= 55 ? "gc-normal" : s >= 40 ? "gc-warning" : "gc-danger";
  }
  function actionTone(action) { return action ? toneIn(GC_ACTION_TONE, action.key) : "gc-neutral"; }
  function emaTone(st) { return st === "EMA_BULLISH" ? "gc-calm" : st === "EMA_BEARISH" ? "gc-warning" : "gc-neutral"; }
  function smaTone(st) { return st === "ABOVE_SMA200" ? "gc-calm" : st === "BELOW_SMA200" ? "gc-danger" : "gc-neutral"; }
  function rsiTone(zone) { return toneIn(GC_RSI_TONE, zone); }
  function volumeTone(r) { var n = fin(r); return n == null ? "gc-neutral" : n >= 1 ? "gc-calm" : "gc-normal"; }

  // Privacy Lock: มูลค่าถือครองเป็นเงินในพอร์ต แต่ privacy.js ซ่อนได้เฉพาะ ฿ ในข้อความ ($ และตัวเลขเปล่าหลุด)
  //   → ตอนล็อกวาด XXX เอง · ล็อก / ปลดล็อก (portfolio-privacy-changed) → วาดใหม่ · ไม่มีเงินใน title / aria-label
  function privacyLocked() {
    try {
      var pv = window.PortfolioPrivacy;
      return !!(pv && typeof pv.isLocked === "function" && pv.isLocked());
    } catch (e) { return false; }
  }
  function holdingMoney(prefix, v) { return prefix + (privacyLocked() ? "XXX" : num(v, 0)); }
  function getSnapshot() {
    try {
      return (window.PortfolioDataSnapshot && window.PortfolioDataSnapshot.read && window.PortfolioDataSnapshot.read()) || null;
    } catch (_e) {
      return null;
    }
  }
  function rawSymbol() {
    const parts = location.pathname.split("/").filter(Boolean);
    return decodeURIComponent(parts[1] || "").trim();
  }
  const ALIAS = {
    SET: "^SET.BK", "SET.BK": "^SET.BK", SET50: "^SET50.BK", "SET50.BK": "^SET50.BK", SET100: "^SET100.BK", "SET100.BK": "^SET100.BK",
    SPX: "^GSPC", GSPC: "^GSPC", IXIC: "^IXIC", NDX: "^NDX",
    BTC: "BTCUSD", "BTC-USD": "BTCUSD", KGTECHRMF: "K-GTECHRMF", KUSXNDQRMF: "K-USXNDQRMF"
  };
  function canonicalize(raw) {
    const up = String(raw || "").toUpperCase().replace(/[^A-Z0-9.^-]/g, "");
    const compact = up.replace(/[^A-Z0-9]/g, "");
    return ALIAS[up] || ALIAS[compact] || up;
  }
  function resolveKey(raw, snapshot) {
    const c = canonicalize(raw);
    const cands = [c, String(raw || "").toUpperCase()];
    if (!c.endsWith(".BK")) cands.push(c + ".BK");
    if (c === "BTCUSD") cands.push("BTC-USD");
    if (c.endsWith(".BK")) cands.push(c.slice(0, -3));
    const pools = [snapshot && snapshot.historicalData, snapshot && snapshot.technicalSignals, snapshot && snapshot.prices, snapshot && snapshot.scoring && snapshot.scoring.bySymbol];
    for (const cand of cands) {
      for (const pool of pools) if (pool && pool[cand]) return cand;
    }
    return c;
  }
  function currencyFor(key, assetType) {
    const t = String(assetType || "").toUpperCase();
    if (key === "BTCUSD" || key === "BTC-USD" || /USD$/.test(key)) return "$";
    if (key.endsWith(".BK") || key.startsWith("^SET") || key.includes("RMF") || key.includes("SSF") || t.includes("THAI")) return "฿";
    if (t.includes("US") || t.includes("STOCK") || t.includes("ETF") || t.includes("INDEX")) return "$";
    return "$";
  }

  function supportResistance(closes, current, extra) {
    const n = closes.length;
    const levels = [];
    const add = (price, type, source) => { const p = fin(price); if (p != null && p > 0) levels.push({ price: p, type, source }); };
    [20, 50, 100].forEach((w) => {
      const slice = closes.slice(Math.max(0, n - w)).map(Number).filter(Number.isFinite);
      if (slice.length) { add(Math.min(...slice), "recentLow", `${w}D low`); add(Math.max(...slice), "recentHigh", `${w}D high`); }
    });
    const k = 5;
    for (let i = k; i < n - k; i += 1) {
      const v = Number(closes[i]);
      if (!Number.isFinite(v)) continue;
      let isHigh = true, isLow = true;
      for (let j = i - k; j <= i + k; j += 1) {
        const x = Number(closes[j]);
        if (!Number.isFinite(x)) continue;
        if (x > v) isHigh = false;
        if (x < v) isLow = false;
      }
      if (isHigh) add(v, "swingHigh", "swing high");
      if (isLow) add(v, "swingLow", "swing low");
    }
    (extra || []).forEach((e) => add(e.price, e.type, e.source));
    const dedup = [];
    levels.sort((a, b) => a.price - b.price).forEach((l) => {
      if (!dedup.some((d) => Math.abs(d.price - l.price) / l.price < 0.005)) dedup.push(l);
    });
    const supports = dedup.filter((l) => l.price < current).map((l) => ({ ...l, distancePercent: ((l.price - current) / current) * 100 })).sort((a, b) => b.price - a.price);
    const resistances = dedup.filter((l) => l.price > current).map((l) => ({ ...l, distancePercent: ((l.price - current) / current) * 100 })).sort((a, b) => a.price - b.price);
    return { supports, resistances };
  }

  // ---------------------------------------------------------------- chart
  // Price Chart = public/asset-chart.js on Lightweight Charts (2026-12-31, the user: candles + volume · 15m 1h 4h 12h D W
  // M · full screen · EMA12 / EMA26 / SMA200 / SMA225). The page hands it the daily OHLC — or the snapshot's closes when
  // there is none (a Thai fund's NAV) — and mounts again after every render: the same symbol keeps the same chart.
  const CHART_IDS = { tf: "a360Tf", readout: "a360Readout", lines: "a360Lines", note: "a360Note", fs: "a360Fs", card: "a360ChartCard" };
  const CHART_TF = ["15m", "1h", "4h", "12h", "D", "W", "M"];
  const CHART_LINES = [["ema12", "EMA12", "#f59e0b"], ["ema26", "EMA26", "#a855f7"], ["sma200", "SMA200", "#64748b"], ["sma225", "SMA225", "#0ea5e9"]];
  const FS_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function chartPrefs() {
    try { return window.AssetChart ? window.AssetChart.data.loadPrefs(window.localStorage) : { tf: "D", hidden: [] }; } catch (_e) { return { tf: "D", hidden: [] }; }
  }
  // the arrows toggle (2027-01-01 · /chart): asset-chart.js keeps its pressed state and title (QQQ unknown · D / W / M only)
  function arrowsToggle(pref) {
    const off = pref.hidden.indexOf("arrows") >= 0;
    return `<button type="button" class="a360-line a360-arrow-btn${off ? " is-off" : ""}" data-line="arrows" aria-pressed="${!off}"><span aria-hidden="true">▲▼</span>ลูกศร</button>`;
  }
  function onChartFullscreen(on) { if (!on && renderPending) render(); }
  // the symbol the chart shows: the menu's pick, else the page's own (2027-01-01, the user: "เมื่อกดดูกราฟแล้ว ให้สามารถเลือก
  // หุ้นที่อยู่ใน ai portfolio ได้เลย รวมถึง btcusd กับ ethusd ด้วย") — the other cards stay on the page's symbol
  function chartTarget() {
    if (!CURRENT) return null;
    if (chartPick) return { key: chartPick.key, provider: chartPick.provider || chartPick.key, label: chartPick.label };
    return { key: CURRENT.key, provider: CURRENT.providerSymbol || CURRENT.key, label: CURRENT.displaySymbol };
  }
  // closes for a symbol with no daily OHLC answer: the page's own from CURRENT, a pick's from the snapshot (none → null)
  function closesFor(key) {
    if (key === CURRENT.key) return { dates: CURRENT.dates, closes: CURRENT.closes };
    const snapshot = getSnapshot(), hist = snapshot && snapshot.historicalData && snapshot.historicalData[key];
    return hist && Array.isArray(hist.closes) && Array.isArray(hist.dates) && hist.closes.length ? { dates: hist.dates, closes: hist.closes.map(Number) } : null;
  }
  // a pick with its own asset page (the snapshot has its price) → "เปิดหน้า X ›" · ETH has none
  function pickLink() {
    if (!chartPick) return null;
    const snapshot = getSnapshot();
    const k = resolveKey(chartPick.key, snapshot);
    const hist = (snapshot && snapshot.historicalData && snapshot.historicalData[k]) || {};
    const tech = (snapshot && snapshot.technicalSignals && snapshot.technicalSignals[k]) || {};
    const has = fin(tech.latestClose) != null || fin(hist.latestClose) != null || (Array.isArray(hist.closes) && hist.closes.length > 0);
    return has ? { href: `/asset/${encodeURIComponent(chartPick.key)}`, text: `เปิดหน้า ${chartPick.label} ›` } : null;
  }
  function refreshPickLink() {
    const a = document.getElementById("a360SymPage"), link = pickLink();
    if (!a) return;
    a.hidden = !link;
    a.href = link ? link.href : "#";
    a.textContent = link ? link.text : "";
  }
  function symbolMenu() {
    if (!CURRENT || !PICK_GROUPS.length) return "";
    const on = chartPick ? chartPick.key : CURRENT.key, link = pickLink();
    const groups = PICK_GROUPS.map((g) => `<optgroup label="${esc(g.label)}">${g.items.map((i) => `<option value="${esc(i.key)}"${i.key === on ? " selected" : ""}>${esc(i.label)}</option>`).join("")}</optgroup>`).join("");
    return `<span class="a360-sym-wrap"><select class="a360-sym" id="a360Sym" aria-label="เลือกสินทรัพย์ที่จะดูกราฟ" title="เลือกสินทรัพย์ที่จะดูกราฟ">${groups}</select></span>` +
      `<a class="a360-sym-page" id="a360SymPage" href="${link ? esc(link.href) : "#"}"${link ? "" : " hidden"}>${link ? esc(link.text) : ""}</a>`;
  }
  function pickSymbol(value) {
    if (!CURRENT || !window.AssetChartPicker) return;
    const item = window.AssetChartPicker.find(PICK_GROUPS, String(value || ""));
    chartPick = item && item.key !== CURRENT.key ? item : null;
    refreshPickLink();
    // a deliberate pick retries a request that failed before (Yahoo 429 / offline) — re-renders never do (final review #1)
    const t = chartTarget();
    if (t && !ohlcCache[t.key] && !ohlcInflight[t.key]) delete ohlcTried[t.key];
    ensureOhlc();
  }
  function markLoading(on) {
    const host = document.getElementById("a360Chart");
    if (host && host.classList) host.classList.toggle("a360-chart-loading", !!on);
  }
  function mountChart() {
    const host = document.getElementById("a360Chart");
    if (!host || !CURRENT) return;
    if (!window.AssetChart) { host.innerHTML = `<div class="mc-empty"><strong>โหลดตัววาดกราฟไม่สำเร็จ</strong>ลองโหลดหน้าใหม่</div>`; return; }
    const t = chartTarget(), bars = ohlcCache[t.key] || null;
    // the daily OHLC answer is still on its way: wait — no closes-only line flashing before the candles
    if (!bars && !ohlcTried[t.key]) return;
    markLoading(false);
    window.AssetChart.mount(host, {
      symbol: t.key, providerSymbol: t.provider, cur: t.key === CURRENT.key ? CURRENT.cur : currencyFor(t.key, ""),
      dailyBars: bars, dailyFetchedAt: bars ? ohlcAt[t.key] || null : null, closesOnly: bars ? null : closesFor(t.key),
      ids: CHART_IDS, onFullscreenChange: onChartFullscreen
    });
  }

  function ensureOhlc() {
    const target = chartTarget();
    if (!target) return;
    const key = target.key;
    if (ohlcCache[key] || ohlcTried[key]) { mountChart(); return; }
    markLoading(true);
    if (ohlcInflight[key]) return;
    ohlcInflight[key] = true;
    const sym = target.provider || key;
    fetch(`/api/ohlc?symbol=${encodeURIComponent(sym)}&days=1500`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const bars = d && Array.isArray(d.bars) ? d.bars.filter((b) => Number.isFinite(Number(b.close))) : [];
        if (bars.length) { ohlcCache[key] = bars; ohlcAt[key] = d.fetchedAt; }
        else ohlcTried[key] = true;
      })
      .catch(() => { ohlcTried[key] = true; })
      .then(() => {
        ohlcInflight[key] = false;
        if (CURRENT && CURRENT.key === key && ohlcCache[key]) { CURRENT.bars = ohlcCache[key]; CURRENT.barsAt = ohlcAt[key]; }
        // the menu moved on to another symbol meanwhile → this answer is only remembered (no chart for it)
        const now = chartTarget();
        if (now && now.key === key) mountChart();
      });
  }

  // ---------------------------------------------------------------- render
  function render() {
    // full screen (the chart card): replacing the page would throw the user out of it — run once they leave
    if (window.AssetChart && window.AssetChart.isFullscreen()) { renderPending = true; return; }
    renderPending = false;
    const snapshot = getSnapshot();
    const raw = rawSymbol();
    if (!raw) { root.innerHTML = emptyPage("ไม่พบสัญลักษณ์ในลิงก์"); return; }
    if (!snapshot) { root.innerHTML = noSnapshotPage(raw); wireButtons(); return; }

    const key = resolveKey(raw, snapshot);
    const asset = (snapshot.assets || []).find((a) => (a.canonicalSymbol || a.ticker) === key) || {};
    const hist = (snapshot.historicalData && snapshot.historicalData[key]) || {};
    const tech = (snapshot.technicalSignals && snapshot.technicalSignals[key]) || {};
    const rsi = (snapshot.rsiSignals && snapshot.rsiSignals[key]) || {};
    const holding = ((snapshot.portfolioHoldings && snapshot.portfolioHoldings.data) || []).find((h) => canonicalize(h.canonicalSymbol) === key) || null;
    const exposure = (snapshot.exposureMap && snapshot.exposureMap.assetExposures && snapshot.exposureMap.assetExposures[key]) || {};
    const risk = (snapshot.marketRisk && snapshot.marketRisk.risk) || {};

    const closes = Array.isArray(hist.closes) ? hist.closes.map(Number) : [];
    const dates = Array.isArray(hist.dates) ? hist.dates : [];
    const price = fin(tech.latestClose) ?? fin(hist.latestClose) ?? fin(closes[closes.length - 1]);
    const prevClose = fin(closes[closes.length - 2]);
    const dailyChange = price != null && prevClose != null && prevClose !== 0 ? ((price - prevClose) / prevClose) * 100 : null;
    const cur = currencyFor(key, asset.asset_type || asset.assetType);
    const displaySym = asset.displaySymbol || (key.endsWith(".BK") ? key.slice(0, -3) : key);
    const name = asset.name || displaySym;
    const assetType = asset.asset_type || asset.assetType || "";

    if (price == null && !closes.length) { root.innerHTML = noSnapshotPage(raw, displaySym); wireButtons(); return; }

    // --- scoring (shared engine, fallback to precomputed) ---
    const input = {
      canonicalSymbol: key, displaySymbol: displaySym, assetName: name, assetType,
      latestPrice: price, latestDate: tech.latestDate || hist.latestDate,
      ema12: fin(tech.ema12), ema26: fin(tech.ema26), sma200: fin(tech.sma200),
      rsi14: fin(rsi.rsi14) ?? fin(tech.rsi14),
      emaTrendStatus: tech.emaStatus, sma200Status: tech.sma200Status,
      volumeRatio: fin(tech.volumeRatio),
      daysSinceEmaBullishCross: fin(tech.daysSinceEmaBullishCross),
      daysSinceEmaBearishCross: fin(tech.daysSinceEmaBearishCross),
      daysSinceSma200Reclaim: fin(tech.daysSinceSma200Reclaim),
      daysSinceSma200Break: fin(tech.daysSinceSma200Break),
      isNewBullishSignal: fin(tech.daysSinceEmaBullishCross) != null && fin(tech.daysSinceEmaBullishCross) <= 3,
      marketRiskLevel: risk.level && (risk.level.label || risk.level.thai),
      isHolding: holding ? !!holding.isHolding : false,
      portfolioWeight: holding ? fin(holding.targetWeight) : null,
      marketValue: holding ? fin(holding.marketValue) : null
    };
    let timing = null, quadrant = null, action = null, signal = null;
    if (window.Scoring) {
      try {
        const scored = window.Scoring.scoreAsset(input);
        timing = scored.timing; quadrant = scored.quadrant;
        // PRIMARY: signal-state classification drives the action; the score is secondary.
        signal = window.Scoring.classifySignal(input);
        action = window.Scoring.actionFromSignal(signal, input);
      } catch (_e) { /* ignore */ }
    }
    // Investment Thesis reconcile — SAME shared rules as Action Center, so the
    // action shown here can never contradict it (e.g. no raw "ขายหมด" when the
    // thesis is strong + cheap). Also yields the thesis summary panel below.
    let thesisInfo = null, thesisNote = null;
    if (window.ThesisReconcile) {
      try {
        const tr = window.ThesisReconcile.forAsset(key, snapshot, action, input.isHolding);
        thesisInfo = tr.thesis;
        if (tr.action) action = tr.action;
        thesisNote = tr.note;
      } catch (_e) { /* thesis unavailable — technical view stands alone */ }
    }
    const sq = window.SignalQuality ? (function () { try { return window.SignalQuality.calculate(input); } catch (_e) { return null; } })() : null;

    // --- chart S/R + state ---
    const dynamicLevels = [];
    if (fin(tech.sma200)) dynamicLevels.push({ price: fin(tech.sma200), type: "sma200", source: "SMA200" });
    if (fin(tech.ema26)) dynamicLevels.push({ price: fin(tech.ema26), type: "ema26", source: "EMA26" });
    const sr = price != null && closes.length >= 20 ? supportResistance(closes, price, dynamicLevels) : { supports: [], resistances: [] };
    CURRENT = { dates, closes, volumes: Array.isArray(hist.volumes) ? hist.volumes : [], cur, sr, key, displaySymbol: displaySym, assetName: name, assetType, currency: cur === "$" ? "USD" : "THB", providerSymbol: asset.providerSymbol || asset.provider_symbol || key, bars: ohlcCache[key] || null, barsAt: ohlcAt[key] || null };

    // the chart's symbol menu: PM's held stocks + BTC + ETH (+ this page's symbol when it is neither) · a pick that left the
    // menu (sold meanwhile) or is this page's own symbol → back to the page's own
    PICK_GROUPS = [];
    if (window.AssetChartPicker) {
      try { PICK_GROUPS = window.AssetChartPicker.listOf((snapshot.portfolioHoldings && snapshot.portfolioHoldings.data) || [], { key, label: displaySym, provider: CURRENT.providerSymbol }); } catch (_e) { PICK_GROUPS = []; }
    }
    if (chartPick) {
      const still = window.AssetChartPicker ? window.AssetChartPicker.find(PICK_GROUPS, chartPick.key) : null;
      chartPick = still && still.key !== key ? still : null;
    }

    const fresh = (window.PortfolioDataSnapshot && window.PortfolioDataSnapshot.freshness && window.PortfolioDataSnapshot.freshness(snapshot)) || { thai: "—", key: "" };

    root.innerHTML = [
      heroSection(displaySym, name, assetType, key, cur, price, dailyChange, timing, action, holding, sq, signal),
      snapshotSection(cur, price, dailyChange, tech.latestDate || hist.latestDate, timing, action, holding, fresh, sq, signal),
      thesisSection(thesisInfo, thesisNote),
      mainGrid(timing, quadrant, action, sq, signal),
      indicatorSection(tech, rsi, price, cur),
      portfolioSection(holding, exposure, key),
      exposureSection(exposure, snapshot, key),
      signalHistorySection(snapshot, key, timing, action),
      dataQualitySection(hist, tech, closes, fresh)
    ].join("");

    wireButtons();
    ensureOhlc();
    if (isDev) console.debug("[asset360]", key, { price, timing: timing && timing.score, action: action && action.action });
  }

  // ---------------------------------------------------------------- sections
  // Investment Thesis panel — ล้อกับ Action Center (shared reconcile module)
  function thesisSection(th, note) {
    if (!th) return "";
    const VAL = (window.ThesisReconcile && window.ThesisReconcile.VAL_TH) || {};
    const ansColor = th.answer === "YES" ? "var(--app-up,#34d399)" : th.answer === "NO" ? "var(--app-down,#f43f5e)" : "var(--app-warn,#f59e0b)";
    const scoreColor = th.score >= 70 ? "var(--app-up,#34d399)" : th.score >= 55 ? "var(--app-warn,#f59e0b)" : "var(--app-down,#f43f5e)";
    const cell = (label, valueHtml) =>
      `<div style="display:flex;flex-direction:column;gap:3px;min-width:0;"><span style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:var(--mc-muted,#94a3b8);">${label}</span>${valueHtml}</div>`;
    const staleWarn = th.stale
      ? `<span style="font-size:11px;color:var(--app-warn,#f59e0b);">⚠ ข้อมูล curated อายุ ${th.staleMonths} เดือน — สั่ง /thesis-update ${esc(th.ticker)}</span>` : "";
    return `
      <section class="mc-card mc-glow gc-card ${thesisTone(th)}" style="padding:16px 18px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
          <div style="font-size:14px;font-weight:800;">🧾 Investment Thesis</div>
          <a href="/thesis?ticker=${encodeURIComponent(th.ticker)}" style="font-size:12px;color:var(--app-info,#38bdf8);text-decoration:none;">เปิดหน้า Thesis เต็ม →</a>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;">
          ${cell("Thesis Score", `<b style="font-size:16px;color:${scoreColor};">${th.score}/100</b><em style="font-style:normal;font-size:11px;color:var(--mc-muted,#94a3b8);">${esc(th.statusLabel)} · ${esc(th.trendThai || "")}</em>`)}
          ${cell("Decision · Should I Buy This Dip?", `<b style="font-size:13px;">${esc(th.decisionLabel)} <span style="color:${ansColor};">· ${esc(th.answer)}</span></b><em style="font-style:normal;font-size:11px;color:var(--mc-muted,#94a3b8);">${esc(th.decisionThai)}</em>`)}
          ${cell("Valuation (curated)", `<b style="font-size:13px;">${esc(VAL[th.valLevel] || th.valLevel || "—")}</b><em style="font-style:normal;font-size:10.5px;color:var(--mc-muted,#94a3b8);">P/E เทียบอดีตตัวเอง → หน้า Thesis §14</em>`)}
          ${cell("ประเภทการย่อ (dip class)", `<b style="font-size:13px;">${esc(th.dipClassLabel || "—")}</b>`)}
        </div>
        ${note ? `<div style="margin-top:10px;font-size:11.5px;color:var(--app-warn,#f59e0b);border:1px dashed color-mix(in srgb,var(--app-border,#334155),var(--app-warn,#f59e0b) 50%);border-radius:10px;padding:7px 11px;line-height:1.55;">⚠ ${esc(note)}</div>` : ""}
        <div style="margin-top:10px;font-size:11px;color:var(--mc-muted,#94a3b8);line-height:1.5;">📎 Action ด้านบนผ่านการชั่ง เทคนิค × Thesis แล้ว (กฎชุดเดียวกับ Action Center) — ไม่ใช่คำแนะนำซื้อขาย ${staleWarn}</div>
      </section>`;
  }

  // value / sub เป็น HTML ที่ผู้เรียก escape แล้ว (เหมือนเดิม) · tone = gc-<tone> จากตารางด้านบน · isNum → ตัวเลข gc-num
  function metric(label, value, sub, subClass, tone, isNum) {
    return '<div class="mc-card mc-metric mc-glow gc-card gc-tile ' + (tone || "gc-neutral") + '">' +
      '<div class="mc-label"><span>' + esc(label) + "</span></div>" +
      '<div class="mc-value' + (isNum ? " gc-num gc-num-s" : "") + '" style="font-size:24px;">' + value + "</div>" +
      (sub ? '<div class="mc-delta ' + (subClass || "") + '">' + sub + "</div>" : "") +
      "</div>";
  }

  function watchlistControl(key) {
    if (!window.Watchlist) return "";
    const existing = window.Watchlist.getBySymbol(key);
    if (existing) {
      const cat = (window.Watchlist.CATEGORIES[existing.watchCategory] || {}).thai || "";
      return `<span class="ts-chip" style="--ts:#22d3ee">👁️ Watchlist · ${esc(cat)}</span>` +
        `<button class="mc-btn" id="a360WlEdit" type="button" style="padding:5px 11px;font-size:12px;">แก้ไข</button>` +
        `<button class="mc-btn" id="a360WlRemove" type="button" style="padding:5px 11px;font-size:12px;">ลบออก</button>`;
    }
    return `<button class="mc-btn mc-btn-primary" id="a360WlAdd" type="button" style="padding:7px 14px;">+ Add to Watchlist</button>`;
  }

  function heroSection(sym, name, type, key, cur, price, change, timing, action, holding, sq, signal) {
    const tags = (type ? String(type).split(/[\s,/·]+/).filter(Boolean) : []).slice(0, 5);
    const tsChip = timing && window.Scoring ? window.Scoring.renderTimingChip(timing) : "";
    const sigChip = signal && window.Scoring ? window.Scoring.renderSignalChip(signal) : "";
    return `<section class="mc-page-hero mc-fade">
      <div style="display:flex;flex-wrap:wrap;gap:20px;justify-content:space-between;align-items:flex-start;">
        <div style="position:relative;z-index:1;">
          <p class="mc-eyebrow">Asset 360</p>
          <h1 style="margin-bottom:2px;">${esc(sym)}</h1>
          <p class="mc-hero-sub" style="margin:0 0 6px;">${esc(name)}</p>
          <div class="a360-tags">${tags.map((t) => `<span class="a360-tag">${esc(t)}</span>`).join("")}</div>
          ${sigChip ? `<div class="signal-state-row" style="margin-top:10px;">${sigChip}</div>` : ""}
          <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;">${watchlistControl(key)}</div>
        </div>
        <div class="a360-hero-cards" style="position:relative;z-index:1;min-width:min(560px,100%);">
          ${metric("Latest Price / NAV", `${cur}${num(price)}`, change == null ? "" : signedPct(change), upDown(change), changeTone(change), true)}
          ${metric("Action", action ? esc(action.thaiAction) : "—", action ? esc(action.action) : "", "", actionTone(action), false)}
          ${metric("Signal Score (ตัวประกอบ)", timing ? `${timing.score}` : "—", timing ? esc(timing.thaiLabel) : "ยังไม่มีข้อมูล", "", scoreTone(timing), true)}
          ${holding ? metric("Portfolio Weight", `${num(holding.targetWeight, 1)}%`, holdingMoney(cur, holding.marketValue), "", "gc-neutral", true) : metric("Status", "Watchlist", "ยังไม่กระทบพอร์ต", "", "gc-neutral", false)}
        </div>
      </div>
      ${tsChip ? `<div style="position:relative;z-index:1;margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">${tsChip}</div>` : ""}
    </section>`;
  }

  function snapshotSection(cur, price, change, date, timing, action, holding, fresh, sq, signal) {
    const cells = [
      ["ราคา / NAV ล่าสุด", `${cur}${num(price)}`],
      ["เปลี่ยนวันนี้", `<span class="${upDown(change)}">${signedPct(change)}</span>`],
      ["วันที่ล่าสุด", esc(String(date || "—").slice(0, 10))],
      ["สัญญาณ (Signal)", signal ? esc(signal.thaiLabel) : "—"],
      ["Action", action ? esc(action.thaiAction) : "—"],
      ["Signal Score (ตัวประกอบ)", timing ? `${timing.score} · ${esc(timing.thaiLabel)}` : "—"],
      ["ความสดข้อมูล", esc(fresh.thai)]
    ];
    if (holding) {
      cells.push(["มูลค่าถือครอง", holdingMoney(cur, holding.marketValue)]);
      cells.push(["น้ำหนักพอร์ต", `${num(holding.targetWeight, 1)}%`]);
    }
    return panel("Asset Snapshot", "สรุปภาพรวมสินทรัพย์",
      `<div class="a360-ind-grid">${cells.map(([l, v]) => `<div class="a360-ind"><h4>${esc(l)}</h4><div class="a360-big">${v}</div></div>`).join("")}</div>`);
  }

  function mainGrid(timing, quadrant, action, sq, signal) {
    const pref = chartPrefs();
    const tfOn = CHART_TF.indexOf(pref.tf) >= 0 ? pref.tf : "D";
    const chart = `<section class="mc-card mc-panel mc-fade gc-card gc-neutral a360-chart-card" id="a360ChartCard">
      <div class="mc-panel-head">
        <div><h2>Price Chart</h2><span class="mc-sub">แท่งเทียน + วอลุ่ม + EMA12 / EMA26 / SMA200 / SMA225</span></div>
        <div class="a360-head-tools">${symbolMenu()}<button type="button" class="gc-btn gc-btn-ghost a360-fs" id="a360Fs" aria-label="เปิดกราฟเต็มจอ" aria-pressed="false" title="เปิดกราฟเต็มจอ">${FS_ICON}<span>เต็มจอ</span></button></div>
      </div>
      <div class="a360-tf" id="a360Tf" role="group" aria-label="กรอบเวลา">${CHART_TF.map((k) => `<button type="button" class="gc-btn gc-btn-ghost${k === tfOn ? " is-active" : ""}" data-tf="${k}" aria-pressed="${k === tfOn}">${k}</button>`).join("")}</div>
      <div class="a360-readout" id="a360Readout"></div>
      <div class="a360-lines" id="a360Lines" role="group" aria-label="เส้นบนกราฟ กดเพื่อซ่อนหรือแสดง">
        <span class="a360-candle-key"><i style="background:#10b981"></i>ขึ้น<i style="background:#f43f5e"></i>ลง</span>
        ${CHART_LINES.map(([k, name, color]) => { const off = pref.hidden.indexOf(k) >= 0; return `<button type="button" class="a360-line${off ? " is-off" : ""}" data-line="${k}" aria-pressed="${!off}"><i style="background:${color}"></i>${name}<span class="a360-lv"></span></button>`; }).join("")}${arrowsToggle(pref)}
      </div>
      <div class="a360-chart-wrap" id="a360Chart"><div class="a360-tv-wait">กำลังโหลดกราฟ…</div></div>
      <div class="a360-note" id="a360Note"></div>
      <div class="a360-credit">กราฟวาดด้วย <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView Lightweight Charts™</a> · Copyright © 2025 TradingView, Inc.</div>
    </section>`;

    const reasons = (timing && timing.reasons) || [];
    const conflicts = (timing && timing.conflicts) || [];
    const warnings = (timing && timing.warnings) || [];
    const sqCardHtml = sq && window.SignalQuality ? window.SignalQuality.renderCard(sq, { thai: true }) : "";
    const sigChip = signal && window.Scoring ? window.Scoring.renderSignalChip(signal) : "";
    const timingPanel = `<section class="mc-card mc-panel mc-fade gc-card ${signalTone(signal)}">
      <div class="mc-panel-head"><h2>Signal &amp; Action</h2></div>
      <div class="signal-state-row" style="margin-bottom:10px;">${sigChip || '<span class="ts-chip ts-na">—</span>'}</div>
      <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;">
        <div><div style="font-size:13px;font-weight:700;">${action ? esc(action.thaiAction) : "—"}</div><div style="font-size:11.5px;color:var(--mc-muted);">${action ? esc(action.action) : ""}</div></div>
        ${timing && window.Scoring ? window.Scoring.renderTimingChip(timing) : '<span class="ts-chip ts-na">—</span>'}
      </div>
      <div style="font-size:11.5px;color:var(--mc-muted);margin-top:8px;line-height:1.6;">
        <strong style="color:var(--mc-text);">สัญญาณ (Signal State)</strong> = ตัวหลัก · <strong style="color:var(--mc-text);">Signal Score</strong> เป็นตัวประกอบ · น้ำหนัก EMA12/26 50% · SMA200 35% · Volume(5วัน) 15% · วอลุ่มใช้ยืนยัน ไม่ใช่เหตุผลซื้อหลัก
        <div style="margin-top:2px;">ซื้อไม้แรกเมื่อ EMA12 &gt; EMA26 · ซื้อเพิ่มเมื่อราคา &gt; SMA200 + วอลุ่ม confirm · ขายไม้แรกเมื่อ EMA12 &lt; EMA26 · ขายหมดเมื่อราคา &lt; SMA200</div>
      </div>
      <div style="font-size:12px;color:var(--mc-muted);margin-top:10px;">Quadrant: <strong style="color:var(--mc-text);">${quadrant ? esc(quadrant.thaiLabel) : "—"}</strong></div>
      ${reasons.length ? `<ul class="a360-reasons">${reasons.slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
      ${conflicts.map((c) => `<div class="a360-conflict">⚠ ${esc(c.thaiMessage || c.message)}</div>`).join("")}
      ${warnings.length ? `<details class="decision-details" style="margin-top:8px;"><summary style="cursor:pointer;font-size:12px;color:var(--mc-cyan);">ดูรายละเอียดเพิ่มเติม</summary><ul class="a360-reasons">${warnings.map((w) => `<li>${esc(w.thaiMessage || w.message || w)}</li>`).join("")}</ul></details>` : ""}
      ${sqCardHtml ? `<div style="margin-top:14px;">${sqCardHtml}</div>` : ""}
    </section>`;

    return `<div class="a360-main-grid">${chart}${timingPanel}</div>`;
  }

  function indicatorSection(tech, rsi, price, cur) {
    const ema12 = fin(tech.ema12), ema26 = fin(tech.ema26), sma200 = fin(tech.sma200);
    const rsiVal = fin(rsi.rsi14) ?? fin(tech.rsi14);
    const distSma = sma200 != null && price != null && sma200 !== 0 ? ((price - sma200) / sma200) * 100 : null;
    const emaState = tech.emaStatus === "EMA_BULLISH" ? "ขาขึ้น (Bullish)" : tech.emaStatus === "EMA_BEARISH" ? "ขาลง (Bearish)" : "—";
    const rsiZone = rsiVal == null ? "—" : rsiVal >= 70 ? "Overbought" : rsiVal <= 30 ? "Oversold" : rsiVal >= 60 ? "แข็งแรง" : rsiVal <= 40 ? "อ่อนแรง" : "กลาง";
    const rsiSig = rsi.signal || tech.rsiSignal || "—";
    return tilePanel("Technical Indicators", "ตัวชี้วัดทางเทคนิค", `<div class="a360-ind-grid">
      <div class="a360-ind gc-card gc-tile ${emaTone(tech.emaStatus)}"><h4>EMA แนวโน้ม</h4><div class="a360-big">${esc(emaState)}</div>
        <div class="a360-row"><span>EMA12</span><strong>${num(ema12)}</strong></div>
        <div class="a360-row"><span>EMA26</span><strong>${num(ema26)}</strong></div></div>
      <div class="a360-ind gc-card gc-tile ${smaTone(tech.sma200Status)}"><h4>สถานะ SMA200</h4><div class="a360-big">${tech.sma200Status === "ABOVE_SMA200" ? "เหนือ SMA200" : tech.sma200Status === "BELOW_SMA200" ? "ต่ำกว่า SMA200" : "—"}</div>
        <div class="a360-row"><span>SMA200</span><strong>${num(sma200)}</strong></div>
        <div class="a360-row"><span>ระยะห่าง</span><strong class="${upDown(distSma)}">${signedPct(distSma)}</strong></div></div>
      <div class="a360-ind gc-card gc-tile ${rsiTone(rsiZone)}"><h4>RSI</h4><div class="a360-big gc-num">${rsiVal == null ? "—" : rsiVal.toFixed(1)}</div>
        <div class="a360-sub">${esc(rsiZone)}</div>
        <div class="a360-row"><span>Signal</span><strong>${esc(rsiSig)}</strong></div></div>
      <div class="a360-ind gc-card gc-tile ${volumeTone(tech.volumeRatio)}"><h4>วอลุ่ม</h4><div class="a360-big gc-num">${fin(tech.volumeRatio) != null ? num(tech.volumeRatio) + "x" : "—"}</div>
        <div class="a360-sub">${fin(tech.volumeRatio) != null ? (tech.volumeRatio >= 1 ? "ยืนยัน" : "ยังไม่ยืนยัน") : "ไม่มีข้อมูลวอลุ่ม"}</div></div>
    </div>`);
  }

  function srSection(sr, cur) {
    if (!sr.supports.length && !sr.resistances.length) {
      return panel("Support / Resistance", "แนวรับ / แนวต้าน", `<div class="mc-empty"><strong>ข้อมูลย้อนหลังไม่พอสำหรับคำนวณแนวรับแนวต้าน</strong></div>`);
    }
    const sup = sr.supports[0];
    const res = sr.resistances[0];
    const list = (arr) => arr.slice(0, 4).map((l) => `<div class="a360-row"><span>${cur}${num(l.price)} <small>· ${esc(l.source)}</small></span><strong class="${upDown(l.distancePercent)}">${signedPct(l.distancePercent)}</strong></div>`).join("");
    return panel("Support / Resistance", "แนวรับ / แนวต้าน (ประเมินจากราคาในอดีต)", `<div class="a360-sr-grid">
      <div class="a360-sr is-support"><h4>แนวรับใกล้สุด</h4>
        <div class="a360-level">${sup ? cur + num(sup.price) : "—"}</div>
        <div class="a360-dist ${sup ? upDown(sup.distancePercent) : ""}">${sup ? signedPct(sup.distancePercent) : ""}</div>
        <div class="a360-sr-list">${list(sr.supports)}</div></div>
      <div class="a360-sr is-resistance"><h4>แนวต้านใกล้สุด</h4>
        <div class="a360-level">${res ? cur + num(res.price) : "—"}</div>
        <div class="a360-dist ${res ? upDown(res.distancePercent) : ""}">${res ? signedPct(res.distancePercent) : ""}</div>
        <div class="a360-sr-list">${list(sr.resistances)}</div></div>
    </div>
    <p class="a360-disclaimer">* แนวรับแนวต้านเป็นการประเมินจากข้อมูลราคาในอดีต ไม่ใช่การรับประกันราคา</p>`);
  }

  function portfolioSection(holding, exposure, key) {
    if (!holding) {
      return panel("Portfolio Impact", "ผลต่อพอร์ต", `<div class="mc-empty"><strong>Watchlist Only · อยู่ใน Watchlist เท่านั้น</strong>ยังไม่กระทบพอร์ตจริง</div>`);
    }
    const tags = (exposure.tags || []).slice(0, 6);
    return panel("Portfolio Impact", "ผลต่อพอร์ต", `<div class="a360-ind-grid">
      <div class="a360-ind"><h4>มูลค่าถือครอง</h4><div class="a360-big">${holdingMoney("", holding.marketValue)}</div></div>
      <div class="a360-ind"><h4>น้ำหนักพอร์ต</h4><div class="a360-big">${num(holding.targetWeight, 1)}%</div></div>
      <div class="a360-ind"><h4>จำนวน</h4><div class="a360-big">${num(holding.quantity, 4)}</div></div>
      <div class="a360-ind"><h4>ต้นทุนเฉลี่ย</h4><div class="a360-big">${num(holding.averageCost)}</div></div>
    </div>
    ${tags.length ? `<p style="margin-top:12px;font-size:13px;color:var(--mc-text-2);">สินทรัพย์นี้มีส่วนเพิ่ม exposure ในกลุ่ม: <strong style="color:var(--mc-text);">${tags.map(esc).join(", ")}</strong></p>` : ""}`);
  }

  function exposureSection(exposure, snapshot, key) {
    const tags = exposure.tags || [];
    // overlap: other holdings sharing a tag
    const overlaps = [];
    const assetExposures = (snapshot.exposureMap && snapshot.exposureMap.assetExposures) || {};
    if (tags.length) {
      Object.keys(assetExposures).forEach((sym) => {
        if (sym === key) return;
        const otherTags = assetExposures[sym].tags || [];
        if (otherTags.some((t) => tags.includes(t))) overlaps.push(sym.endsWith(".BK") ? sym.slice(0, -3) : sym);
      });
    }
    return panel("Underlying Exposure", "ไส้ใน / ความซ้ำซ้อน", `
      ${tags.length ? `<div class="a360-tags">${tags.map((t) => `<span class="a360-tag">${esc(t)}</span>`).join("")}</div>` : `<div class="mc-empty"><strong>ยังไม่มีข้อมูล exposure</strong></div>`}
      ${overlaps.length ? `<p style="margin-top:12px;font-size:13px;color:var(--mc-text-2);">ซ้ำซ้อนกับ: <strong style="color:var(--mc-text);">${overlaps.slice(0, 8).map(esc).join(", ")}</strong></p>` : ""}`);
  }

  function signalHistorySection(snapshot, key, timing, action) {
    const rows = [];
    // Use the SAME live-computed score/action shown in the main card (single source of truth).
    const tech = (snapshot.technicalSignals && snapshot.technicalSignals[key]) || {};
    const score = timing && timing.score != null ? timing.score : "";
    if (timing) {
      rows.push({ date: String((snapshot && snapshot.loadedAt) || "").slice(0, 10), signal: "Signal Score", detail: timing.thaiLabel || "", action: action ? action.thaiAction : "", score: score });
    }
    if (tech.emaStatus === "EMA_BULLISH") rows.push({ date: String(tech.latestDate || "").slice(0, 10), signal: "EMA Bullish", detail: "EMA12 เหนือ EMA26", action: "", score: "" });
    if (tech.sma200Status === "ABOVE_SMA200") rows.push({ date: String(tech.latestDate || "").slice(0, 10), signal: "Above SMA200", detail: "ราคายืนเหนือ SMA200", action: "", score: "" });
    if (!rows.length) {
      return panel("Signal History", "ประวัติสัญญาณ", `<div class="mc-empty"><strong>ยังไม่มีประวัติสัญญาณของสินทรัพย์นี้</strong>ระบบยังไม่ได้เก็บ event log ย้อนหลัง</div>`);
    }
    return panel("Signal History", "ประวัติสัญญาณ (ปัจจุบัน)", `<div class="gc-table-wrap" tabindex="0" role="region" aria-label="ประวัติสัญญาณ"><table class="a360-table gc-table">
      <thead><tr><th>วันที่</th><th>สัญญาณ</th><th>รายละเอียด</th><th>Action</th><th class="num gc-cell-num">Signal Score</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(r.date || "—")}</td><td>${esc(r.signal)}</td><td>${esc(r.detail)}</td><td>${esc(r.action || "—")}</td><td class="num gc-cell-num">${esc(String(r.score || "—"))}</td></tr>`).join("")}</tbody>
    </table></div>`);
  }

  function dataQualitySection(hist, tech, closes, fresh) {
    const indicators = [];
    if (fin(tech.ema12) != null) indicators.push("EMA12");
    if (fin(tech.ema26) != null) indicators.push("EMA26");
    if (fin(tech.sma200) != null) indicators.push("SMA200");
    if (fin(tech.rsi14) != null) indicators.push("RSI14");
    const missing = [];
    if (fin(tech.volumeRatio) == null) missing.push("Volume");
    if (closes.length < 200) missing.push("ข้อมูล < 200 จุด (SMA200 อาจไม่ครบ)");
    const staleWarn = fresh.key && fresh.key !== "fresh" && fresh.key !== "recent" ? `<div class="a360-conflict" style="color:var(--mc-amber);">⚠ ข้อมูลเริ่มเก่า ควรกด Load Latest Data</div>` : "";
    return panel("Data Quality", "คุณภาพ / แหล่งข้อมูล", `<div class="a360-ind-grid">
      <div class="a360-ind"><h4>แหล่งข้อมูล</h4><div class="a360-big" style="font-size:14px;">${esc(hist.source || hist.sourceType || "Data Snapshot")}</div></div>
      <div class="a360-ind"><h4>จุดข้อมูลย้อนหลัง</h4><div class="a360-big">${closes.length}</div></div>
      <div class="a360-ind"><h4>Indicators</h4><div class="a360-big" style="font-size:13px;">${indicators.length ? indicators.join(", ") : "—"}</div></div>
      <div class="a360-ind"><h4>ข้อมูลที่ขาด</h4><div class="a360-big" style="font-size:13px;">${missing.length ? missing.join(" · ") : "ครบถ้วน"}</div></div>
    </div>${staleWarn}`, staleWarn ? "gc-warning" : "gc-neutral");
  }

  // การ์ดแก้วหนึ่งใบต่อ panel (tone จากตารางด้านบน · ไม่ส่ง = gc-neutral) · ช่องข้างใน (.a360-ind) เป็นหลุมเข้มบนแก้ว
  function panel(title, sub, body, tone) {
    return '<section class="mc-card mc-panel mc-fade gc-card ' + (tone || "gc-neutral") + '">' +
      '<div class="mc-panel-head"><div><h2>' + esc(title) + "</h2>" + (sub ? '<span class="mc-sub">' + esc(sub) + "</span>" : "") + "</div></div>" +
      body + "</section>";
  }
  // panel ที่ช่องข้างในเป็นการ์ดแก้วแต่ละใบ (tone ของตัวเอง): ตัวห่ออยู่บนพื้นหน้า (ไม่ใช่แก้ว · ไม่ซ้อนแก้ว) · หัวตามธีม (gc-section-h)
  function tilePanel(title, sub, body) {
    return '<section class="mc-card mc-panel mc-fade a360-tiles">' +
      '<div class="mc-panel-head gc-section-h"><div><h2>' + esc(title) + "</h2>" + (sub ? '<span class="mc-sub">' + esc(sub) + "</span>" : "") + "</div></div>" +
      body + "</section>";
  }

  function emptyPage(msg) {
    return `<section class="mc-card mc-panel gc-card gc-neutral"><div class="mc-empty"><strong>${esc(msg)}</strong></div></section>`;
  }
  function noSnapshotPage(raw, sym) {
    return `<section class="mc-page-hero mc-fade"><p class="mc-eyebrow">Asset 360</p><h1>${esc(sym || raw)}</h1><p class="mc-hero-sub">ยังไม่มีข้อมูลของสินทรัพย์นี้</p></section>
      <section class="mc-card mc-panel gc-card gc-neutral"><div class="mc-empty"><strong>ยังไม่มีข้อมูลของสินทรัพย์นี้ / Data not loaded</strong>กด "Load Latest Data" ด้านบนเพื่อโหลดข้อมูล แล้วเปิดหน้านี้อีกครั้ง
      <div style="margin-top:14px;"><button class="mc-btn mc-btn-primary gc-btn" id="a360Load" type="button">Load Latest Data</button></div></div></section>`;
  }

  function wireButtons() {
    const wlAdd = document.getElementById("a360WlAdd");
    if (wlAdd) wlAdd.addEventListener("click", () => window.Watchlist && window.Watchlist.openModal({
      canonicalSymbol: CURRENT.key, displaySymbol: CURRENT.displaySymbol, assetName: CURRENT.assetName,
      assetType: CURRENT.assetType, providerSymbol: CURRENT.providerSymbol, currency: CURRENT.currency
    }));
    const wlEdit = document.getElementById("a360WlEdit");
    if (wlEdit) wlEdit.addEventListener("click", () => { const it = window.Watchlist && window.Watchlist.getBySymbol(CURRENT.key); if (it) window.Watchlist.openModal(it); });
    const wlRemove = document.getElementById("a360WlRemove");
    if (wlRemove) wlRemove.addEventListener("click", () => { const it = window.Watchlist && window.Watchlist.getBySymbol(CURRENT.key); if (it && window.confirm("ลบออกจาก Watchlist?")) window.Watchlist.remove(it.id); });
    const symSel = document.getElementById("a360Sym");
    if (symSel) symSel.addEventListener("change", (e) => pickSymbol(e && e.target ? e.target.value : symSel.value));

    const loadBtn = document.getElementById("a360Load");
    if (loadBtn) loadBtn.addEventListener("click", () => {
      const api = window.PortfolioDataSnapshot;
      if (api && api.loadLatestData) {
        loadBtn.disabled = true;
        loadBtn.textContent = "Loading...";
        api.loadLatestData().then(render).catch(() => { loadBtn.disabled = false; loadBtn.textContent = "Load Latest Data"; });
      }
    });
  }

  window.addEventListener("portfolio-data-snapshot", render);
  window.addEventListener("watchlist-updated", render);
  // privacy.js ยิง "portfolio-privacy-changed" บน document → วาดมูลค่าถือครองใหม่ (XXX ตอนล็อก)
  document.addEventListener("portfolio-privacy-changed", render);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render);
  else render();
})();
