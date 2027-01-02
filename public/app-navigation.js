(function () {
  // ============================================================
  // Shared "Mission Control" AppShell + Data Snapshot system.
  // The snapshot logic below is unchanged business logic; only the
  // navigation chrome was rebuilt to match the Home page shell.
  // ============================================================

  const SNAPSHOT_STORAGE_KEY = "portfolio_dashboard_data_snapshot";
  const SNAPSHOT_DATA_VERSION = "2026-06-portfolio-dashboard-v1";
  const REQUIRED_SNAPSHOT_SYMBOLS = ["SPY", "QQQM", "XLK", "^GSPC", "^VIX", "^VVIX", "^VIXEQ", "BTC-USD", "^IXIC", "DX-Y.NYB", "^TNX", "GLD", "HYG", "^MOVE"];
  const SNAPSHOT_PERSIST_WARNING = {
    quota: "บันทึกข้อมูลลงเบราว์เซอร์ไม่สำเร็จ (พื้นที่เต็ม) — เปลี่ยนหน้าแล้วข้อมูลจะกลับเป็นชุดเก่า",
    storage: "บันทึกข้อมูลลงเบราว์เซอร์ไม่สำเร็จ — เปลี่ยนหน้าแล้วข้อมูลจะกลับเป็นชุดเก่า"
  };
  // ป้ายสั้นบน pill (ข้อความเต็มอยู่ใน title) — หัวหน้าจอแคบไม่ถูกดันจนปุ่ม Load หลุดจอ
  const SNAPSHOT_PERSIST_SHORT = { quota: "บันทึกไม่สำเร็จ (พื้นที่เต็ม)", storage: "บันทึกไม่สำเร็จ" };
  function persistNoticeFor(reason) {
    return reason ? {
      key: "unsaved", reason,
      thai: SNAPSHOT_PERSIST_WARNING[reason] || SNAPSHOT_PERSIST_WARNING.storage,
      short: SNAPSHOT_PERSIST_SHORT[reason] || SNAPSHOT_PERSIST_SHORT.storage
    } : null;
  }

  function normalizePath(pathname) {
    const path = String(pathname || "/").replace(/\/+$/, "") || "/";
    if (path.indexOf("/chart/") === 0) return "/chart";   // 2027-01-01: /chart/<SYM> is the Price Chart page
    return path === "/index.html" ? "/" : path;
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#039;"
    })[char]);
  }

  function normalizeTicker(rawTicker) {
    return String(rawTicker || "").trim().toUpperCase().replace(/[^A-Z0-9.^-]/g, "");
  }

  function canonicalSymbol(rawTicker) {
    const value = normalizeTicker(rawTicker);
    const compact = value.replace(/[^A-Z0-9]/g, "");
    const aliases = {
      BTC: "BTCUSD",
      "BTC-USD": "BTCUSD",
      KGTECHRMF: "K-GTECHRMF",
      "K GTECHRMF": "K-GTECHRMF",
      KUSXNDQRMF: "K-USXNDQRMF",
      "K USXNDQRMF": "K-USXNDQRMF",
      SET50: "^SET50.BK",
      "SET50.BK": "^SET50.BK",
      SET100: "^SET100.BK",
      "SET100.BK": "^SET100.BK",
      SET: "^SET.BK",
      "SET.BK": "^SET.BK",
      SPX: "^GSPC",
      GSPC: "^GSPC",
      IXIC: "^IXIC",
      NDX: "^NDX"
    };
    return aliases[value] || aliases[compact] || value;
  }

  function providerSymbol(symbol) {
    const canonical = canonicalSymbol(symbol);
    return canonical === "BTCUSD" ? "BTC-USD" : canonical;
  }

  // NOTE: the old AI Boom Universe → Watchlist sync engine was removed when the
  // Watchlist merged into the Action Center (one unified focus list, no more
  // separate store to keep in sync).

  function emitSnapshotProgress(detail) {
    window.dispatchEvent(new CustomEvent("portfolio-data-snapshot-progress", { detail }));
  }

  function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json; charset=utf-8", "x-data-snapshot": "true" }
    });
  }

  function makeSnapshotApiFallback() {
    const originalFetch = window.fetch ? window.fetch.bind(window) : null;
    let memorySnapshot = null;
    let isLoading = false;

    function read() {
      if (memorySnapshot) return memorySnapshot;
      try {
        const parsed = JSON.parse(window.localStorage.getItem(SNAPSHOT_STORAGE_KEY) || "null");
        if (parsed?.dataVersion === SNAPSHOT_DATA_VERSION) {
          memorySnapshot = parsed;
          return parsed;
        }
      } catch (_error) {}
      return null;
    }

    // Same persist contract as data-snapshot.js (2026-11-10): a failed setItem is never silent —
    // drop the pure caches (BigCache.EVICTABLE_KEYS), retry once, else keep the memory copy, mark it
    // (snapshot.persistError) and fire "portfolio-data-snapshot-persist-failed".
    let persistError = null;
    function isQuotaError(error) {
      if (!error) return false;
      return error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED" || error.code === 22 || error.code === 1014 ||
        /quota/i.test(String(error.message || ""));
    }
    function persist(snapshot) {
      if (snapshot && typeof snapshot === "object" && "persistError" in snapshot) delete snapshot.persistError;
      let json;
      try { json = JSON.stringify(snapshot); } catch (_error) { return "storage"; }
      let firstError = null;
      try { window.localStorage.setItem(SNAPSHOT_STORAGE_KEY, json); return null; } catch (error) { firstError = error; }
      try { if (window.BigCache && typeof window.BigCache.evictLocalCaches === "function") window.BigCache.evictLocalCaches(window.localStorage); } catch (_error) {}
      try { window.localStorage.setItem(SNAPSHOT_STORAGE_KEY, json); return null; } catch (error) {
        return isQuotaError(error) || isQuotaError(firstError) ? "quota" : "storage";
      }
    }

    function write(snapshot) {
      memorySnapshot = snapshot;
      const failure = persist(snapshot);
      persistError = failure;
      if (failure && snapshot && typeof snapshot === "object") snapshot.persistError = failure;
      window.dispatchEvent(new CustomEvent("portfolio-data-snapshot", { detail: snapshot }));
      if (failure) {
        window.dispatchEvent(new CustomEvent("portfolio-data-snapshot-persist-failed", {
          detail: { snapshot, snapshotId: snapshot && snapshot.snapshotId, reason: failure }
        }));
      }
      return snapshot;
    }

    function persistNotice(snapshot = read()) {
      return persistNoticeFor(snapshot && snapshot.persistError);
    }

    function ageMinutes(snapshot = read()) {
      if (!snapshot?.loadedAt) return Infinity;
      return Math.max(0, (Date.now() - new Date(snapshot.loadedAt).getTime()) / 60000);
    }

    function freshness(snapshot = read()) {
      const age = ageMinutes(snapshot);
      if (!Number.isFinite(age)) return { key: "missing", label: "No snapshot", thai: "ยังไม่มีข้อมูลล่าสุด" };
      if (age <= 30) return { key: "fresh", label: "Fresh", thai: "ข้อมูลสด" };
      if (age <= 360) return { key: "recent", label: "Recently loaded", thai: "ข้อมูลล่าสุด" };
      if (age <= 1440) return { key: "stale", label: "Stale", thai: "ข้อมูลเริ่มเก่า" };
      return { key: "outdated", label: "Outdated", thai: "ข้อมูลเก่า ควรโหลดใหม่" };
    }

    function patchFetch() {
      if (!originalFetch || window.__portfolioSnapshotFetchPatched) return;
      window.__portfolioSnapshotFetchPatched = true;
      window.fetch = async function snapshotFetch(input, init) {
        const requestUrl = typeof input === "string" ? input : input?.url;
        if (requestUrl) {
          const url = new URL(requestUrl, window.location.origin);
          const bypass = url.searchParams.get("refresh") === "1" || url.searchParams.get("snapshot") === "bypass";
          if (url.origin === window.location.origin && !bypass) {
            if (url.pathname === "/api/market-data") {
              const symbol = canonicalSymbol(url.searchParams.get("symbol"));
              const snapshot = read();
              const payload = snapshot?.historicalData?.[symbol] || snapshot?.historicalData?.[providerSymbol(symbol)];
              if (payload) return jsonResponse({ ...payload, snapshotId: snapshot.snapshotId, loadedAt: snapshot.loadedAt });
              return jsonResponse({ error: "NO_DATA_SNAPSHOT", dates: [], closes: [], latestClose: null, latestDate: null, sourceType: "NO_DATA_SNAPSHOT", source: "ยังไม่มีข้อมูลล่าสุด กรุณากด Load Latest Data" }, 428);
            }
            if (url.pathname === "/api/market-risk") {
              const snapshot = read();
              if (snapshot?.marketRisk) return jsonResponse({ ...snapshot.marketRisk, snapshotId: snapshot.snapshotId, loadedAt: snapshot.loadedAt });
              return jsonResponse({ error: "NO_DATA_SNAPSHOT", source: "ยังไม่มีข้อมูลล่าสุด กรุณากด Load Latest Data" }, 428);
            }
          }
        }
        return originalFetch(input, init);
      };
    }

    // บริษัทใน Investment Thesis แทนหุ้นที่เคยเพิ่มใน Action Center (ผู้ใช้สั่ง 2026-12-24) — แบบเดียวกับ data-snapshot.js
    //   window.ThesisData ถ้าหน้าโหลดแล้ว · ไม่งั้นอ่าน /thesis-data.js เป็นข้อความแล้ว JSON.parse · อ่านไม่ได้ → []
    function thesisDataFromText(text) {
      const s = String(text || "");
      const head = "var ThesisData = ";
      const start = s.indexOf(head);
      const footer = start < 0 ? -1 : s.indexOf("if (typeof window", start);
      const end = footer < 0 ? -1 : s.lastIndexOf(";", footer);
      if (start < 0 || end <= start) return null;
      try { return JSON.parse(s.slice(start + head.length, end)); } catch (_error) { return null; }
    }

    async function loadThesisAssets() {
      const own = window.ThesisData;
      let data = own && own.companies && typeof own.companies === "object" ? own : null;
      if (!data) {
        try {
          const response = await originalFetch("/thesis-data.js", { cache: "no-cache" });
          if (response.ok) data = thesisDataFromText(await response.text());
        } catch (_error) {}
      }
      const companies = data && data.companies && typeof data.companies === "object" ? data.companies : {};
      return Object.keys(companies).map((key) => {
        const company = companies[key] && typeof companies[key] === "object" ? companies[key] : {};
        const ticker = typeof company.ticker === "string" && company.ticker.trim() ? company.ticker.trim() : key;
        return { ticker, name: typeof company.name === "string" && company.name ? company.name : ticker };
      });
    }

    async function loadUniverseAssets() {
      if (!originalFetch) throw new Error("Fetch API is not available in this browser");
      const assets = [];
      assets.push(...(window.AIBoomUniverseSeed?.ai_boom_universe || []));
      assets.push(...(await loadThesisAssets()));
      try {
        const response = await originalFetch("/api/portfolio-holdings", { cache: "no-store" });
        const payload = response.ok ? await response.json() : null;
        for (const holding of payload?.data || []) {
          assets.push({
            ticker: holding.canonicalSymbol,
            name: holding.assetName,
            asset_type: holding.assetType,
            provider_symbol: holding.providerSymbol
          });
        }
      } catch (_error) {}
      for (const symbol of REQUIRED_SNAPSHOT_SYMBOLS) assets.push({ ticker: symbol, name: symbol });
      const seen = new Set();
      return assets.filter((asset) => {
        const key = canonicalSymbol(asset?.ticker);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        asset.canonicalSymbol = key;
        asset.providerSymbol = asset.provider_symbol || providerSymbol(key);
        return true;
      });
    }

    function calculateSMA(values, period) {
      if (!Array.isArray(values) || values.length < period) return null;
      const slice = values.slice(-period).map(Number).filter(Number.isFinite);
      return slice.length === period ? slice.reduce((sum, value) => sum + value, 0) / period : null;
    }

    function calculateEMA(values, period) {
      const nums = (Array.isArray(values) ? values : []).map(Number);
      if (nums.length < period || nums.slice(0, period).some((value) => !Number.isFinite(value))) return null;
      let ema = nums.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
      const multiplier = 2 / (period + 1);
      for (let index = period; index < nums.length; index += 1) {
        if (!Number.isFinite(nums[index])) return null;
        ema = (nums[index] - ema) * multiplier + ema;
      }
      return ema;
    }

    function calculateRSI(values, period = 14) {
      const nums = (Array.isArray(values) ? values : []).map(Number);
      if (nums.length < period + 1) return null;
      let gains = 0;
      let losses = 0;
      for (let index = nums.length - period; index < nums.length; index += 1) {
        const change = nums[index] - nums[index - 1];
        if (!Number.isFinite(change)) return null;
        if (change >= 0) gains += change;
        else losses += Math.abs(change);
      }
      const avgLoss = losses / period;
      if (avgLoss === 0) return 100;
      return 100 - 100 / (1 + (gains / period) / avgLoss);
    }

    function calculateSignals(history) {
      const closes = history?.closes || [];
      const latestClose = Number(closes[closes.length - 1]);
      const ema12 = calculateEMA(closes, 12);
      const ema26 = calculateEMA(closes, 26);
      const sma200 = calculateSMA(closes, 200);
      const rsi14 = calculateRSI(closes, 14);
      return {
        latestClose: Number.isFinite(latestClose) ? latestClose : null,
        latestDate: history?.dates?.[history.dates.length - 1] || null,
        ema12,
        ema26,
        sma200,
        rsi14,
        emaStatus: Number.isFinite(ema12) && Number.isFinite(ema26) ? (ema12 > ema26 ? "EMA_BULLISH" : ema12 < ema26 ? "EMA_BEARISH" : "EMA_NEUTRAL") : "EMA_NOT_AVAILABLE",
        sma200Status: Number.isFinite(sma200) && Number.isFinite(latestClose) ? (latestClose > sma200 ? "ABOVE_SMA200" : latestClose < sma200 ? "BELOW_SMA200" : "AT_SMA200") : "SMA200_NOT_AVAILABLE",
        rsiSignal: Number.isFinite(rsi14) ? (rsi14 <= 30 ? "BUY_SIGNAL" : rsi14 <= 35 ? "WATCH_BUY" : rsi14 >= 70 ? "SELL_SIGNAL" : rsi14 >= 67 ? "WATCH_SELL" : "NEUTRAL") : "INSUFFICIENT_RSI_DATA"
      };
    }

    async function loadLatestData(options = {}) {
      if (isLoading) return read();
      isLoading = true;
      try {
        patchFetch();
        emitSnapshotProgress({ step: 1, stepLabel: "Loading asset universe", completedAssets: 0, totalAssets: 0 });
        const previous = read();
        const retrySymbols = options.retryFailed ? new Set((previous?.errors || []).map((error) => canonicalSymbol(error.symbol))) : null;
        const assets = await loadUniverseAssets();
        const loadAssets = retrySymbols ? assets.filter((asset) => retrySymbols.has(canonicalSymbol(asset.ticker))) : assets;
        const snapshot = {
          snapshotId: `snapshot-${Date.now()}`,
          dataVersion: SNAPSHOT_DATA_VERSION,
          loadedAt: new Date().toISOString(),
          status: "loading",
          assets: retrySymbols ? (previous?.assets || assets) : assets,
          prices: retrySymbols ? { ...(previous?.prices || {}) } : {},
          historicalData: retrySymbols ? { ...(previous?.historicalData || {}) } : {},
          technicalSignals: retrySymbols ? { ...(previous?.technicalSignals || {}) } : {},
          rsiSignals: retrySymbols ? { ...(previous?.rsiSignals || {}) } : {},
          marketRisk: previous?.marketRisk || null,
          portfolioHoldings: previous?.portfolioHoldings || null,
          portfolioStatus: previous?.portfolioStatus || null,
          exposureMap: previous?.exposureMap || null,
          errors: []
        };
        let completed = 0;
        for (const asset of loadAssets) {
          const key = canonicalSymbol(asset.ticker);
          const symbol = asset.providerSymbol || providerSymbol(key);
          try {
            emitSnapshotProgress({ step: 2, stepLabel: "Fetching latest prices and history", completedAssets: completed, totalAssets: loadAssets.length, currentSymbol: symbol, failedAssets: snapshot.errors.length });
            const response = await originalFetch(`/api/market-data?symbol=${encodeURIComponent(symbol)}&refresh=1`, { cache: "no-store" });
            const text = await response.text();
            if (!response.ok) throw new Error(text || `market data failed (${response.status})`);
            const payload = JSON.parse(text);
            const history = {
              ...payload,
              symbol: key,
              providerSymbol: symbol,
              source: payload.source || payload.provider || "Market data",
              sourceType: payload.sourceType || "LIVE_MARKET_DATA"
            };
            snapshot.historicalData[key] = history;
            snapshot.prices[key] = { latestClose: payload.latestClose, latestDate: payload.latestDate, source: history.source };
            const signals = calculateSignals(history);
            snapshot.technicalSignals[key] = signals;
            snapshot.rsiSignals[key] = { rsi14: signals.rsi14, signal: signals.rsiSignal, latestDate: signals.latestDate };
          } catch (error) {
            snapshot.errors.push({ symbol: key, provider: symbol, errorMessage: String(error.message || error), failedAt: new Date().toISOString() });
          } finally {
            completed += 1;
            emitSnapshotProgress({ step: 3, stepLabel: "Calculating technical signals", completedAssets: completed, totalAssets: loadAssets.length, currentSymbol: key, failedAssets: snapshot.errors.length });
          }
        }
        emitSnapshotProgress({ step: 4, stepLabel: "Calculating market risk", completedAssets: completed, totalAssets: loadAssets.length, failedAssets: snapshot.errors.length });
        try {
          const response = await originalFetch("/api/market-risk?snapshot=bypass", { cache: "no-store" });
          snapshot.marketRisk = response.ok ? await response.json() : { error: await response.text() };
        } catch (error) {
          snapshot.marketRisk = { error: String(error.message || error) };
        }
        emitSnapshotProgress({ step: 5, stepLabel: "Loading portfolio holdings", completedAssets: completed, totalAssets: loadAssets.length, failedAssets: snapshot.errors.length });
        try {
          const response = await originalFetch("/api/portfolio-holdings", { cache: "no-store" });
          snapshot.portfolioHoldings = response.ok ? await response.json() : { error: await response.text() };
        } catch (error) {
          snapshot.portfolioHoldings = { error: String(error.message || error) };
        }
        emitSnapshotProgress({ step: 6, stepLabel: "Calculating timing scores", completedAssets: completed, totalAssets: loadAssets.length, failedAssets: snapshot.errors.length });
        try {
          if (window.Scoring && typeof window.Scoring.scoreAsset === "function") {
            const riskLevel = snapshot.marketRisk?.risk?.level?.label || snapshot.marketRisk?.risk?.level?.thai || null;
            const riskScore = snapshot.marketRisk?.risk?.score ?? null;
            const holdingsByKey = {};
            const hData = snapshot.portfolioHoldings?.data;
            if (Array.isArray(hData)) for (const h of hData) holdingsByKey[canonicalSymbol(h.canonicalSymbol)] = h;
            const calculatedAt = new Date().toISOString();
            snapshot.scoring = { bySymbol: {}, calculatedAt };
            for (const key of Object.keys(snapshot.technicalSignals || {})) {
              const sig = snapshot.technicalSignals[key] || {};
              const holding = holdingsByKey[key];
              const result = window.Scoring.scoreAsset({
                canonicalSymbol: key,
                latestPrice: sig.latestClose,
                latestDate: sig.latestDate,
                ema12: sig.ema12,
                ema26: sig.ema26,
                sma200: sig.sma200,
                rsi14: sig.rsi14,
                emaTrendStatus: sig.emaStatus,
                sma200Status: sig.sma200Status,
                marketRiskLevel: riskLevel,
                marketRiskScore: riskScore,
                isHolding: holding ? !!holding.isHolding : false,
                portfolioWeight: holding ? holding.targetWeight : null,
                marketValue: holding ? holding.marketValue : null
              });
              // action ต้องมาจาก pipeline เดียวกับที่ Action Center/Asset 360 คำนวณสด
              // (classifySignal + actionFromSignal) — ไม่ใช่ recommendAction ซึ่งกติกาคนละชุด
              // ไม่งั้นหุ้นตัวเดียวกันโชว์คำแนะนำสวนกันข้ามหน้า (audit 2026-08)
              let sigAct = null;
              try {
                if (typeof window.Scoring.classifySignal === "function" && typeof window.Scoring.actionFromSignal === "function") {
                  const actInput = {
                    canonicalSymbol: key, latestPrice: sig.latestClose, latestDate: sig.latestDate,
                    ema12: sig.ema12, ema26: sig.ema26, sma200: sig.sma200, rsi14: sig.rsi14,
                    emaTrendStatus: sig.emaStatus, sma200Status: sig.sma200Status,
                    volumeRatio: sig.volumeRatio,
                    daysSinceEmaBullishCross: sig.daysSinceEmaBullishCross,
                    daysSinceEmaBearishCross: sig.daysSinceEmaBearishCross,
                    daysSinceSma200Reclaim: sig.daysSinceSma200Reclaim,
                    daysSinceSma200Break: sig.daysSinceSma200Break,
                    isHolding: holding ? !!holding.isHolding : false,
                    marketRiskLevel: riskLevel
                  };
                  sigAct = window.Scoring.actionFromSignal(window.Scoring.classifySignal(actInput), actInput);
                }
              } catch (_actError) { sigAct = null; }
              const sectionPrio = { urgent: 9, sell: 9, buy: 7, watch: 5, avoid: 3 };
              snapshot.scoring.bySymbol[key] = {
                timingScore: result.timing.score,
                timingGrade: result.timing.grade,
                timingLabel: result.timing.label,
                thaiTimingLabel: result.timing.thaiLabel,
                color: result.timing.color,
                quadrant: result.quadrant.quadrant,
                action: sigAct ? sigAct.action : result.recommendation.action,
                actionKey: sigAct ? sigAct.key : result.recommendation.key,
                thaiAction: sigAct ? sigAct.thaiAction : result.recommendation.thaiAction,
                thaiReason: sigAct ? sigAct.thaiReason : result.recommendation.thaiReason,
                actionSection: sigAct ? sigAct.section : undefined,
                actionCategory: sigAct ? sigAct.section : result.recommendation.actionCategory,
                actionPriority: sigAct ? (sectionPrio[sigAct.section] || 5) : result.recommendation.priority,
                isHolding: !!(holding && holding.isHolding),
                reasons: result.timing.reasons,
                warnings: result.timing.warnings,
                conflicts: result.timing.conflicts,
                calculatedAt
              };
            }
          }
        } catch (_scoringError) {}
        // Bitcoin Intelligence (Phase 1) — extend the snapshot with one new object,
        // computed only during Load Latest Data. Best-effort; never blocks a load.
        try {
          if (window.BitcoinIntelligence && typeof window.BitcoinIntelligence.run === "function") {
            snapshot.bitcoinIntelligence = await window.BitcoinIntelligence.run(snapshot, { fetch: originalFetch });
          }
        } catch (_biError) { /* intelligence is best-effort */ }
        // Wave 3 Setup — Early Wave 3 detection; extend the snapshot with one new object,
        // computed only during Load Latest Data. Best-effort; never blocks a load.
        try {
          if (window.Wave3Engine && typeof window.Wave3Engine.run === "function") {
            snapshot.wave3 = await window.Wave3Engine.run(snapshot, { fetch: originalFetch, now: new Date().toISOString() });
          }
        } catch (_w3Error) { /* wave3 is best-effort */ }
        emitSnapshotProgress({ step: 6, stepLabel: "Saving snapshot", completedAssets: completed, totalAssets: loadAssets.length, failedAssets: snapshot.errors.length });
        snapshot.status = snapshot.errors.length ? "partial" : "ready";
        const saved = write(snapshot);
        // same contract as data-snapshot.js: a full load (not a retry) is announced — System Daily Trading follows it
        if (!options.retryFailed) {
          try { window.dispatchEvent(new CustomEvent("portfolio-data-loaded")); } catch (_loadedError) { /* the save already happened */ }
        }
        return saved;
      } finally {
        isLoading = false;
      }
    }

    patchFetch();
    return {
      STORAGE_KEY: SNAPSHOT_STORAGE_KEY,
      DATA_VERSION: SNAPSHOT_DATA_VERSION,
      read,
      write,
      freshness,
      persistNotice,
      lastPersistError: () => persistError,
      ageMinutes,
      loadLatestData,
      retryFailed: () => loadLatestData({ retryFailed: true }),
      originalFetch
    };
  }

  function ensureSnapshotApi() {
    if (window.PortfolioDataSnapshot?.loadLatestData) return window.PortfolioDataSnapshot;
    window.PortfolioDataSnapshot = makeSnapshotApiFallback();
    return window.PortfolioDataSnapshot;
  }

  function formatDateTime(value) {
    if (!value) return "ยังไม่มีข้อมูลล่าสุด";
    try {
      return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
    } catch (_error) {
      return String(value);
    }
  }

  // The snapshot could not be saved to the browser (snapshot.persistError) → the header must say so
  // instead of "ข้อมูลสด" (the next page would show the previous snapshot).
  function persistNoticeOf(api, snapshot) {
    try { if (typeof api?.persistNotice === "function") return api.persistNotice(snapshot); } catch (_error) {}
    return persistNoticeFor(snapshot && snapshot.persistError);
  }
  // the pill shows the short label; the full sentence lives in title (no money in it)
  function setPillWarning(pill, text) {
    if (!pill) return;
    if (text) pill.setAttribute?.("title", text);
    else pill.removeAttribute?.("title");
  }

  function updateDataStatus(snapshot) {
    const api = ensureSnapshotApi();
    const current = snapshot || api?.read?.();
    const notice = persistNoticeOf(api, current);
    const fresh = notice || api?.freshness?.(current) || { label: "No snapshot", thai: "ยังไม่มีข้อมูลล่าสุด", key: "missing" };
    const loadedAt = document.querySelector("#appDataLoadedAt");
    const counts = document.querySelector("#appDataCounts");
    const freshness = document.querySelector("#appDataFreshness");
    const retry = document.querySelector("#appRetryFailedButton");
    if (loadedAt) loadedAt.textContent = current?.loadedAt ? formatDateTime(current.loadedAt) : "ยังไม่มีข้อมูลล่าสุด";
    const total = current?.assets?.length || 0;
    const failed = current?.errors?.length || 0;
    const success = Math.max(0, total - failed);
    if (counts) {
      counts.textContent = total ? `${success}/${total}${failed ? ` · ล้มเหลว ${failed}` : ""}` : "";
      // CSS hides only the idle label on narrow screens; failures (and progress, below) always show
      counts.setAttribute("data-state", failed ? "failed" : "idle");
    }
    if (freshness) {
      freshness.textContent = `● ${notice ? (notice.short || notice.thai) : fresh.thai}`;
      freshness.dataset.freshness = fresh.key;
      freshness.className = "mc-pill " + (fresh.key === "fresh" ? "mc-pill-fresh" : "mc-pill-stale");
      setPillWarning(freshness, notice ? notice.thai : "");
    }
    if (retry) retry.hidden = !failed;
  }

  function updateProgress(detail = {}) {
    const counts = document.querySelector("#appDataCounts");
    const freshness = document.querySelector("#appDataFreshness");
    if (counts) {
      const completed = detail.completedAssets ?? 0;
      const total = detail.totalAssets ?? 0;
      const failed = detail.failedAssets ?? 0;
      counts.textContent = `${completed}/${total}${detail.currentSymbol ? ` · ${detail.currentSymbol}` : ""}${failed ? ` · ล้มเหลว ${failed}` : ""}`;
      counts.setAttribute("data-state", "loading");
    }
    if (freshness) {
      freshness.textContent = `● Step ${detail.step || "-"}/6`;
      freshness.className = "mc-pill mc-pill-stale";
      setPillWarning(freshness, "");
    }
  }

  function wireDataStatus() {
    const api = ensureSnapshotApi();
    updateDataStatus();
    const loadButton = document.querySelector("#appLoadDataButton");
    const retryButton = document.querySelector("#appRetryFailedButton");
    async function runLoad(mode) {
      if (!api) return;
      const button = mode === "retry" ? retryButton : loadButton;
      if (loadButton) {
        loadButton.disabled = true;
        loadButton.textContent = "Loading...";
      }
      if (retryButton) retryButton.disabled = true;
      try {
        const snapshot = mode === "retry" ? await api.retryFailed() : await api.loadLatestData();
        updateDataStatus(snapshot);
        if (loadButton) loadButton.textContent = "Loaded ✓";
        window.setTimeout(() => {
          if (loadButton) loadButton.textContent = "Load Latest Data";
        }, 1800);
      } catch (error) {
        if (loadButton) loadButton.textContent = "Load failed";
        const freshness = document.querySelector("#appDataFreshness");
        if (freshness) freshness.textContent = error?.message || "Load failed";
      } finally {
        if (loadButton) loadButton.disabled = false;
        if (retryButton) retryButton.disabled = false;
        if (button) button.blur();
      }
    }
    loadButton?.addEventListener("click", () => runLoad("all"));
    retryButton?.addEventListener("click", () => runLoad("retry"));
    window.addEventListener("portfolio-data-snapshot", (event) => updateDataStatus(event.detail));
    window.addEventListener("portfolio-data-snapshot-persist-failed", (event) => updateDataStatus(event.detail && event.detail.snapshot));
    window.addEventListener("portfolio-data-snapshot-progress", (event) => updateProgress(event.detail));
  }

  // ---------------------------------------------------------------- System Daily Trading (round six, 2026-12-17)
  // The user: alerts "เน้นแสดงทันที และค้างไว้ 3 วันแรก" · new data only on Load Latest Data (from any page) or the
  // page's own Refresh / Scan Signals.
  //  · the menu item counts the alerts running now. The page keeps them in localStorage sdtAlerts_v1
  //    (system-trading-store.js writeAlerts): tickers, kinds and dates only — nothing of the user's money.
  //  · after a full Load Latest Data ("portfolio-data-loaded"), its scripts are fetched — in order, only then — and
  //    SystemTradingStore.onDataLoaded() runs: the page's own scan while it is open, else a background scan kept for its
  //    next visit, whose alerts come back here through "sdt-alerts-changed".
  const SDT_PATH = "/system-daily-trading";
  const SDT_ALERTS_KEY = "sdtAlerts_v1";
  const SDT_ALERT_KINDS = ["SELL", "REDUCE", "BUY", "TOPUP", "HALF", "HALFSELL"];   // HALF / HALFSELL: Model 8 (2026-12-29)
  //  · 2026-12-18 · BTC + ETH: system-trading-crypto.js rides along — the background scan fetches the two coins too, and
  //    their alerts (cal "7d": calendar days, no grade) are counted here like a stock's.
  //  · 2026-12-29 · Model 8: model8-rules.js rides along right after the indicators (the engine scans the stocks with it
  //    and refuses to run without it).
  const SDT_SCRIPTS = [
    ["AITechnicalIndicators", "/technical-indicators.js?v=20260617-action-priority"],
    ["Model8Rules", "/model8-rules.js?v=20270102-r19-sdt-8"],
    ["SystemTrading", "/system-trading-engine.js?v=20270102-r19-sdt-8"],
    ["SystemTradingCrypto", "/system-trading-crypto.js?v=20270102-r19-sdt-8"],
    ["ForeignSleeve", "/foreign-sleeve.js?v=20261109-fs-4"],
    ["SystemTradingPM", "/system-trading-pm.js?v=20270102-r19-sdt-8"],
    ["SystemTradingStore", "/system-trading-store.js?v=20270102-r19-sdt-8"]
  ];
  //  · 2026-12-18 · บันทึกว่าไม่ทำ: a signal the user chose not to act on (sdtSkips_v1 — the same stock · kind · run as
  //    the alert) is not counted. The alert itself is kept as found. The same run = the same first day, or a first day no
  //    later than the close the user saw when skipping, the alert's last close having reached it — a copy of
  //    system-trading-store.js skipCovers (this file loads on pages without the store).
  const SDT_SKIPS_KEY = "sdtSkips_v1";
  function sdtSkipsNow() {
    let raw = null;
    try { raw = JSON.parse(window.localStorage.getItem(SDT_SKIPS_KEY) || "null"); } catch (_e) { raw = null; }
    return raw && Array.isArray(raw.items) ? raw.items.filter((s) => !!s && typeof s === "object" && typeof s.since === "string") : [];
  }
  function sdtAlertsAt(now) {
    let raw = null;
    try { raw = JSON.parse(window.localStorage.getItem(SDT_ALERTS_KEY) || "null"); } catch (_e) { raw = null; }
    const items = raw && Array.isArray(raw.items) ? raw.items : [];
    const skips = sdtSkipsNow();
    const ymd = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
    // a coin's alert (cal "7d") is never set aside: there is no บันทึกว่าไม่ทำ for a coin
    const covers = (s, a) => a.cal !== "7d" && s.ticker === a.ticker && s.kind === a.kind &&
      (s.since === a.since || (ymd(s.date) && ymd(a.last) && ymd(a.since) && a.last >= s.date && a.since <= s.date));
    // an alert whose `last` is not a date is not an alert (2026-12-23 — the same rule as the store's isAlert)
    // 2026-12-29 (Model 8 · final review I1): a stock alert without model "8" is 7C's — not counted (the store's shownAlert) ·
    // 2027-01-01 (Model 9): the same for a coin's alert without model "9"
    return items.filter((a) => !!a && typeof a === "object" && SDT_ALERT_KINDS.indexOf(a.kind) >= 0 && typeof a.expiresAt === "number" && a.expiresAt > now &&
      ymd(a.last) && (a.cal === "7d" ? a.model === "9" : a.model === "8") && !skips.some((s) => covers(s, a)));
  }
  let sdtBadgeTimer = null;
  function renderSdtBadge() {
    if (sdtBadgeTimer) { window.clearTimeout(sdtBadgeTimer); sdtBadgeTimer = null; }
    const badge = document.getElementById("mcSdtBadge");
    if (!badge) return;
    const now = Date.now(), live = sdtAlertsAt(now), n = live.length;
    const link = badge.parentNode;
    badge.textContent = n ? String(n) : "";
    badge.hidden = !n;
    if (link && typeof link.setAttribute === "function") {
      const label = n ? `System Daily Trading — สัญญาณใหม่ที่ต้องลงมือ ${n} รายการ` : "System Daily Trading";
      link.setAttribute("title", label);
      if (n) link.setAttribute("aria-label", label); else if (typeof link.removeAttribute === "function") link.removeAttribute("aria-label");
    }
    // a page left open across days: the count goes down by itself when the next alert ends
    if (n) {
      const wait = Math.min.apply(null, live.map((a) => a.expiresAt)) - now + 1000;
      sdtBadgeTimer = window.setTimeout(renderSdtBadge, Math.min(Math.max(wait, 1000), 2147483647));
    }
  }
  function ensureSdtBadgeStyle() {
    if (document.getElementById("mcSdtBadgeStyle")) return;
    const st = document.createElement("style");
    st.id = "mcSdtBadgeStyle";
    st.textContent = [
      ".mc-nav-item { position: relative; }",
      ".mc-nav-badge { margin-left: auto; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 10px; background: #ef4444; color: #fff;" +
        " font-size: 11.5px; font-weight: 700; line-height: 20px; text-align: center; font-variant-numeric: tabular-nums;" +
        " box-shadow: 0 0 0 2px var(--mc-bg, #020617); animation: mc-sdt-pulse 1.6s ease-in-out 3; }",
      ".mc-nav-badge[hidden] { display: none; }",
      ".mc-app.is-rail .mc-nav-badge { position: absolute; top: 2px; right: 6px; margin: 0; min-width: 16px; height: 16px; padding: 0 4px; font-size: 10px; line-height: 16px; }",
      "@keyframes mc-sdt-pulse { 0%, 100% { box-shadow: 0 0 0 2px var(--mc-bg, #020617); } 50% { box-shadow: 0 0 0 2px var(--mc-bg, #020617), 0 0 0 6px rgba(239, 68, 68, 0.35); } }",
      "@media (prefers-reduced-motion: reduce) { .mc-nav-badge { animation: none; } }"
    ].join("\n");
    document.head.appendChild(st);
  }
  function wireSdtBadge() {
    ensureSdtBadgeStyle();
    renderSdtBadge();
    if (window.__mcSdtBadgeWired) return;
    window.__mcSdtBadgeWired = true;
    window.addEventListener("sdt-alerts-changed", renderSdtBadge);
    // another tab wrote them (or cleared storage)
    window.addEventListener("storage", (e) => { if (!e || e.key === SDT_ALERTS_KEY || e.key === SDT_SKIPS_KEY || e.key === null) renderSdtBadge(); });
  }
  function scriptOnce(name, src) {
    return new Promise((resolve, reject) => {
      if (window[name]) { resolve(); return; }
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => (window[name] ? resolve() : reject(new Error(`${name} missing after ${src}`)));
      s.onerror = () => reject(new Error(`could not load ${src}`));
      document.head.appendChild(s);
    });
  }
  let sdtRun = null;
  const SDT_DUE_KEY = "sdtScanDue_v1";   // = SystemTradingStore.KEYS.due
  function sdtAfterLoad() {
    // the scan this asks for can die with the page (the user clicks on before it finishes) — the mark, written at once,
    // is what is left of the request: System Daily Trading scans on opening when its kept scan is older than it
    try { window.localStorage.setItem(SDT_DUE_KEY, JSON.stringify({ at: Date.now() })); } catch (_dueError) { /* no mark: the kept scan stays */ }
    if (sdtRun) return sdtRun;
    sdtRun = SDT_SCRIPTS.reduce((p, pair) => p.then(() => scriptOnce(pair[0], pair[1])), Promise.resolve())
      .then(() => window.SystemTradingStore.onDataLoaded())
      .then(null, () => null)   // best-effort: Load Latest Data has already finished and saved
      .then((res) => { sdtRun = null; return res; });
    return sdtRun;
  }
  window.addEventListener("portfolio-data-loaded", sdtAfterLoad);

  // ---------------------------------------------------------------- shell
  const SIDEBAR = [
    { label: "Mission Control", items: [
      { p: "/home", i: "🛰️", t: "Home" },
      { p: "/nasdaq-trend", i: "📈", t: "Nasdaq Trend" },
      { p: "/market-risk", i: "🌐", t: "Macro Dashboard" },
      // ผู้ใช้สั่ง 2027-01-01: กราฟราคาเป็นเมนูของตัวเอง (ใช้แทน TradingView) — /chart/<SYM> นับเป็น /chart
      { p: "/chart", i: "🕯️", t: "Price Chart" }
    ] },
    // ผู้ใช้สั่ง 2026-11-11: รวมกลุ่ม AI Portfolio Manager + Portfolio เป็นกลุ่มเดียวชื่อ "Portfolio" ตามลำดับนี้
    { label: "Portfolio", items: [
      { p: "/portfolio-manager", i: "💼", t: "AI Portfolio Manager" },
      // ผู้ใช้สั่ง 2026-12-16: System Daily Trading อยู่ใต้ AI Portfolio Manager (อ่านหุ้นที่ถือจากหน้านั้น)
      { p: "/system-daily-trading", i: "🚦", t: "System Daily Trading" },
      // Asset Allocation ถูกรวมเข้าไปอยู่ท้ายหน้า /portfolio แล้ว จึงไม่มีเมนูของตัวเอง
      { p: "/portfolio", i: "📊", t: "Portfolio Position" },
      { p: "/", i: "🗓️", t: "Quarterly Editor" },
      { p: "/thesis", i: "🧾", t: "Investment Thesis" },
      { p: "/decision-journal", i: "📓", t: "Decision Journal" }
    ] },
    // ผู้ใช้สั่ง 2026-11-11: กลุ่ม Bitcoin ต่อท้ายกลุ่ม Portfolio ทันที
    { label: "Bitcoin", items: [
      { p: "/bitcoin-monitor", i: "₿", t: "Bitcoin Monitor" },
      { p: "/smart-dca", i: "🪙", t: "Smart DCA" }
    ] },
    // ผู้ใช้สั่ง 2026-12-24: ตัด Thai Catalyst Hunter · AI Cycle Intelligence · Accumulation Center · Action Center ·
    // Market Scanner ออก (ตรวจแล้วไม่มีหน้าพอร์ตใช้ข้อมูลของหน้าเหล่านี้) — กลุ่ม Strategic Intelligence / Signals หายทั้งกลุ่ม
    // ผู้ใช้สั่ง 2026-12-25: ตัด Compare · Backtest Lab (ลบหน้าด้วย) · Magic Formula · Data Snapshot · Settings ออก —
    // กลุ่ม Research / Lab / System หายทั้งกลุ่ม · Thai Market เป็นกลุ่มสุดท้าย
    { label: "Thai Market", items: [
      { p: "/thai-dr-monitor", i: "🌏", t: "Thai DR Monitor" }
    ] }
  ];

  const PAGE_META = {
    "/": { category: "Portfolio Command Center", title: "Dashboard การลงทุน", subtitle: "ภาพรวมพอร์ตการลงทุนรายไตรมาส" },
    "/portfolio": { category: "Portfolio", title: "📊 Portfolio Position", subtitle: "มูลค่าและสัดส่วนพอร์ตตอนนี้ · แบ่งเป็น 3 ระยะ (สั้น · กลาง · ยาว) · ผลตอบแทนจริงหักเงินเติม/ถอน เทียบกับที่คาดหวัง · แผนเกษียณ" },
    "/market-risk": { category: "Risk Monitor", title: "Market Risk", subtitle: "VIX / VVIX / VIXEQ และระดับความเสี่ยงของตลาด" },
    "/wave3": { category: "Opportunity Radar", title: "🌊 Wave 3 Setup", subtitle: "สินทรัพย์ที่ใกล้เข้าสู่ Major Wave 3 — Portfolio · AI Boom · ไทย · Crypto (Readiness / Quality / Confidence)" },
    "/smart-dca": { category: "Bitcoin", title: "🪙 Smart DCA", subtitle: "DCA บิทคอยน์ตามโซน MVRV — ซื้อมากตอนถูก ซื้อน้อยตอนแพง พร้อม backtest เทียบ DCA ปกติ" },
    "/chart": { category: "Mission Control", title: "🕯️ Price Chart", subtitle: "กราฟราคา · พิมพ์ชื่อหุ้นตัวไหนก็ได้ · เลือก Model 7C / 8 / 9 · ลูกศรสัญญาณตาม Model" },
    "/nasdaq-trend": { category: "Mission Control", title: "📈 Nasdaq Trend", subtitle: "NDX กับเส้น 50 / 200 วัน และตัววัดความกลัว เป็นเส้นย้อนหลัง · กดกราฟความกลัวเพื่อเทียบกับ NDX · ข้อมูลอย่างเดียว ไม่มีคำแนะนำ" },
    "/system-daily-trading": { category: "Portfolio", title: "🚦 System Daily Trading", subtitle: "Model 8 · สแกนสัญญาณรายวันจากราคาปิด (EOD) ของหุ้นที่ติดตาม — EMA 12/26 · SMA 225 · ROC · ครึ่งไม้ · Scale Out 50% · จัดน้ำหนักตามเกรด A → B → C" },
    "/thai-dr-monitor": { category: "Thai Market", title: "🌏 Thai DR Monitor", subtitle: "DR ที่จดทะเบียนในไทยมีอะไรบ้าง — ยุบรวมตามสินทรัพย์อ้างอิง · แยกตลาด/ประเภท · ตัวไหนเพิ่งจดทะเบียน · ข้อมูลไหนยังต้องตรวจ" },
    "/thesis": { category: "Portfolio", title: "🧾 Investment Thesis", subtitle: "บริษัทนี้ยังเดินตาม thesis ระยะยาวอยู่ไหม — พื้นฐาน · AI execution · moat · ทำไมหุ้นตก · ควรสะสมจังหวะย่อไหม" },
    "/portfolio-manager": { category: "Portfolio", title: "💼 AI Portfolio Manager", subtitle: "Portfolio Decision Layer — เงินก้อนถัดไปควรไปที่ไหน · Tier · Dynamic Target · Entry Ladder · Cash Deployment · Risk Rules" }
  };

  function buildSidebar(activePath) {
    const groups = SIDEBAR.map((group) => {
      const items = group.items.map((it) => {
        const active = !it.soon && normalizePath(it.p) === normalizePath(activePath) ? " is-active" : "";
        const soon = it.soon ? " is-soon" : "";
        // ชื่อเมนูต้องอยู่ใน span ของตัวเอง เพื่อซ่อนได้ตอนย่อเมนูเหลือแถบไอคอน
        // title ไว้ให้ชี้เมาส์แล้วรู้ว่าไอคอนนี้คืออะไรตอนที่ชื่อถูกซ่อน
        // System Daily Trading มีตัวเลขสัญญาณใหม่ที่ต้องลงมือ (รอบหก) — renderSdtBadge เติมให้
        const badge = it.p === SDT_PATH ? `<span class="mc-nav-badge" id="mcSdtBadge" aria-hidden="true" hidden></span>` : "";
        return `<a class="mc-nav-item${active}${soon}" href="${escapeHtml(it.p)}" title="${escapeHtml(it.t)}"><span class="mc-ic">${it.i}</span><span class="mc-nav-label">${escapeHtml(it.t)}</span>${badge}</a>`;
      }).join("");
      return `<div class="mc-nav-group-label">${escapeHtml(group.label)}</div>${items}`;
    }).join("");
    // ผู้ใช้สั่ง 2026-12-25: กล่องผู้ช่วย AI ท้ายเมนูออกทั้งกล่อง (ไม่ได้ใช้ · รก) — เมนูจบที่รายการหน้า
    return `
      <div class="mc-logo">
        <div class="mc-logo-mark">Λ</div>
        <div class="mc-logo-text"><strong>AI Investment</strong><span>Mission Control</span></div>
      </div>
      <nav class="mc-nav">${groups}</nav>`;
  }

  // ---------------- ย่อ/ขยายเมนู ----------------
  const RAIL_KEY = "mc_sidebar_rail_v1";
  function readRail() {
    try { return window.localStorage.getItem(RAIL_KEY) === "1"; } catch (e) { return false; }
  }
  function writeRail(on) {
    try { window.localStorage.setItem(RAIL_KEY, on ? "1" : "0"); } catch (e) { /* ปิด storage อยู่ก็ยังย่อได้ แค่ไม่จำ */ }
  }
  function syncRailButton(app) {
    const btn = document.getElementById("mcRailToggle");
    if (!btn || !app) return;
    const on = app.classList.contains("is-rail");
    btn.textContent = on ? "⇥" : "⇤";
    btn.setAttribute("title", on ? "ขยายเมนู" : "ย่อเมนูให้เหลือไอคอน");
    btn.setAttribute("aria-expanded", on ? "false" : "true");
  }
  function wireRailToggle(app) {
    const btn = document.getElementById("mcRailToggle");
    if (!btn || !app) return;
    syncRailButton(app);
    btn.addEventListener("click", () => {
      const on = app.classList.toggle("is-rail");
      writeRail(on);
      syncRailButton(app);
    });
  }

  // ลิ้นชักเมนูจอแคบ (≤860px): เมื่อเปิด เมนูบังปุ่ม ☰ อยู่ จึงต้องปิดได้ด้วยการแตะนอกเมนูหรือกด Escape
  // ผูกครั้งเดียวที่ document — ใช้ได้ทั้งเปลือกที่สร้างที่นี่และเปลือกเขียนตายของหน้า Home
  function wireDrawerClose() {
    if (window.__mcDrawerCloseWired) return;
    window.__mcDrawerCloseWired = true;
    document.addEventListener("click", function (e) {
      var sb = document.getElementById("mcSidebar");
      var tg = document.getElementById("mcMenuToggle");
      if (!sb || !sb.classList.contains("is-open")) return;
      if (sb.contains(e.target) || (tg && tg.contains(e.target))) return;
      sb.classList.remove("is-open");
    });
    document.addEventListener("keydown", function (e) {
      var sb = document.getElementById("mcSidebar");
      if (e.key === "Escape" && sb && sb.classList.contains("is-open")) sb.classList.remove("is-open");
    });
  }

  function buildHeader() {
    return `
      <button class="mc-icon-btn mc-menu-toggle" id="mcMenuToggle" type="button">☰</button>
      <button class="mc-icon-btn mc-rail-toggle" id="mcRailToggle" type="button"
        title="ย่อ/ขยายเมนู" aria-label="ย่อหรือขยายเมนู">⇤</button>
      <div class="mc-search"><span>🔍</span><input type="text" placeholder="Search assets, pages, signals, actions..." /><span class="mc-kbd">⌘ K</span></div>
      <div class="mc-header-right">
        <span id="appRegimeChip"></span>
        <div class="mc-snap"><small>Data Snapshot</small><span id="appDataLoadedAt">—</span></div>
        <span class="mc-pill mc-pill-stale" id="appDataFreshness">—</span>
        <span class="mc-snap-counts mc-tnum" id="appDataCounts"></span>
        <button class="mc-btn mc-btn-primary" id="appLoadDataButton" type="button">Load Latest Data</button>
        <button class="mc-btn" id="appRetryFailedButton" type="button" hidden>Retry Failed</button>
        <a class="mc-icon-btn" href="/home" title="Home">🛰️</a>
      </div>`;
  }

  function buildHero(activePath) {
    const meta = PAGE_META[normalizePath(activePath)];
    if (!meta) return "";
    return `
      <section class="mc-page-hero mc-fade">
        <p class="mc-eyebrow">${escapeHtml(meta.category)}</p>
        <h1>${escapeHtml(meta.title)}</h1>
        <p class="mc-hero-sub">${escapeHtml(meta.subtitle)}</p>
      </section>`;
  }

  // Dedupe by PATH (like ensureScript): a page that links /mission-control.css?v=… itself must not get a
  // second copy at the end of <head> — that copy used to override glass-cards.css and the page's own CSS.
  // Sheets the page lacks go in just BEFORE /glass-cards.css when it has one, so .gc-card wins at equal
  // specificity; otherwise they are appended as before.
  function ensureStylesheet(href) {
    var base = href.split("?")[0];
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    var glass = null;
    for (var i = 0; i < links.length; i++) {
      var path = String(links[i].getAttribute("href") || "").split("?")[0];
      if (path === base) return;
      if (!glass && path === "/glass-cards.css") glass = links[i];
    }
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    if (glass && glass.parentNode) glass.parentNode.insertBefore(link, glass);
    else document.head.appendChild(link);
  }

  function ensureScript(src) {
    const base = src.split("?")[0];
    if (document.querySelector(`script[src^="${base}"]`)) return;
    const s = document.createElement("script");
    s.src = src;
    document.head.appendChild(s);
  }

  // Every page consumes the Global Market Regime via a compact header chip.
  function renderRegimeChip() {
    const el = document.getElementById("appRegimeChip");
    if (!el || !window.MarketRegime || typeof window.MarketRegime.compute !== "function") return;
    let R = null;
    try { R = window.MarketRegime.compute(); } catch (_e) { return; }
    if (!R || R.snapshotMissing) { el.innerHTML = ""; return; }
    el.innerHTML = `<a class="mcx-regime-chip" href="/home" title="Global Market Regime — ${escapeHtml(R.regime.label)} (confidence ${escapeHtml(R.confidence.label)})">
      <span class="mcx-regime-dot" style="background:${R.color};color:${R.color}"></span>
      <span>Regime <b style="color:${R.color}">${R.score}</b> · ${escapeHtml(R.regime.label)}</span></a>`;
  }

  function wireRegimeChip() {
    let tries = 0;
    const tick = () => { if (window.MarketRegime && window.MarketRegime.compute) { renderRegimeChip(); return; } if (tries++ < 40) window.setTimeout(tick, 60); };
    tick();
    window.addEventListener("portfolio-data-snapshot", renderRegimeChip);
  }

  function mountShell() {
    if (document.getElementById("mc-shell")) return;
    ensureStylesheet("/mission-control.css?v=20261122-mc-11");
    ensureScript("/scoring.js?v=20260623-scoring-10");
    ensureScript("/signal-quality.js?v=20260621-sq-5");
    // The AI Boom Universe is the monitor list — keep its seed available on every
    // page so snapshot loads see the full universe consistently.
    ensureScript("/ai-boom-universe-data.js?v=20260524-summary-1");
    // Global Market Regime engine + chip styles available on EVERY page.
    ensureStylesheet("/mission-control-v2.css?v=20261122-mcx-12");
    ensureScript("/market-regime.js?v=20260715-regime-2");
    // Bitcoin Intelligence engine — available wherever Load Latest Data can run, so
    // the snapshot loader can extend snapshot.bitcoinIntelligence. Runs only on load.
    // Both engines keep their big OHLC caches in IndexedDB via window.BigCache (big-cache.js, loaded
    // statically on every page that loads this file, before it — scripts/big-cache-test.js checks it).
    // They resolve window.BigCache lazily when Load Latest Data runs, so these async injections are safe.
    ensureScript("/bitcoin-intelligence.js?v=20261110-btcintel-13");
    // Wave 3 Setup engine — available wherever Load Latest Data can run, so the snapshot
    // loader can extend snapshot.wave3. Reuses BitcoinIntelligence.Indicators; load after it.
    ensureScript("/wave3-engine.js?v=20261110-w3-2");
    // AI Portfolio Manager values follow the daily close (holding-revalue.js) — on every page, so Load
    // Latest Data anywhere moves them once and every page reads the same value. It runs by itself after
    // load / after each new snapshot, waits for window.PortfolioCore, and is a no-op when nothing is due.
    ensureScript("/portfolio-core.js?v=20261125-core-6");
    ensureScript("/holding-revalue.js?v=20261124-hr-1");
    ensureScript("/btc-value.js?v=20261215-btc-2");

    const activePath = window.location.pathname;

    // Some pages (e.g. Home) render their own hardcoded Mission Control shell.
    // Don't rebuild it — but DO refresh the sidebar from the single canonical
    // SIDEBAR config so menu items never drift / go missing.
    const existingSidebar = document.getElementById("mcSidebar");
    const existingApp = document.querySelector(".mc-app");
    if (existingSidebar && existingApp) {
      existingSidebar.innerHTML = buildSidebar(activePath);
      // NOTE: a hardcoded-shell page (Home) wires its own #mcMenuToggle — don't
      // double-bind it here or the two toggles cancel out.
      // แต่ปุ่มย่อเมนูเป็นคนละตัวและหน้านั้นไม่ได้ผูกเอง จึงต้องผูกที่นี่
      // ไม่งั้นหน้า Home จะย่อเมนูไม่ได้อยู่หน้าเดียว
      if (readRail()) existingApp.classList.add("is-rail");
      wireRailToggle(existingApp);
      wireDrawerClose();
      wireRegimeChip();
      wireSdtBadge();
      return;
    }

    const movable = Array.from(document.body.children).filter(
      (el) => el.tagName !== "SCRIPT" && el.tagName !== "LINK" && el.id !== "app-theme-toggle"
    );

    const app = document.createElement("div");
    app.id = "mc-shell";
    // เว็บนี้เป็นหลายหน้า — เปลี่ยนเมนูทีคือโหลดหน้าใหม่และสร้างเปลือกใหม่ทั้งหมด
    // สถานะย่อเมนูจึงต้องเก็บไว้ ไม่งั้นมันจะกางกลับทุกครั้งที่กดไปหน้าอื่น
    app.className = "mc-app" + (readRail() ? " is-rail" : "");

    const sidebar = document.createElement("aside");
    sidebar.className = "mc-sidebar";
    sidebar.id = "mcSidebar";
    sidebar.innerHTML = buildSidebar(activePath);

    const mainCol = document.createElement("div");
    mainCol.className = "mc-main";

    const header = document.createElement("header");
    header.className = "mc-header";
    header.innerHTML = buildHeader();

    const content = document.createElement("main");
    content.className = "mc-content";

    const heroHtml = buildHero(activePath);
    if (heroHtml) {
      const hero = document.createElement("div");
      hero.innerHTML = heroHtml;
      content.appendChild(hero.firstElementChild);
    }
    movable.forEach((el) => content.appendChild(el));

    mainCol.appendChild(header);
    mainCol.appendChild(content);
    app.appendChild(sidebar);
    app.appendChild(mainCol);
    document.body.appendChild(app);
    document.body.classList.add("mc-body", "mc-shell-active");

    const toggle = document.getElementById("mcMenuToggle");
    if (toggle) toggle.addEventListener("click", () => sidebar.classList.toggle("is-open"));
    wireRailToggle(app);
    wireDrawerClose();

    wireDataStatus();
    wireRegimeChip();
    wireSdtBadge();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountShell);
  } else {
    mountShell();
  }
})();
