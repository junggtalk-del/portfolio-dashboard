(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading — what is kept between visits, and the scan Load Latest Data runs (2026-12-17 · round six)
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md ("Sixth round")
  //
  // The user, round six:
  //   "ไม่ต้อง load ดึงค่าทุกครั้งที่เข้ามาให้จำค่าเดิมเอาไว้ จะมีการดึงข้อมูลใหม่ก็ต่อเมื่อ กด 'Load Latest Data' หรือ … กด
  //    'Refresh / Scan Signals' เท่านั้นพอ" — and Load Latest Data from ANY page rescans in the background
  //   "ให้มีการ alert เมื่อครบทุกเงื่อนไข … ค้างไว้ 3 วันแรก" — a banner on the page and a count on its menu item
  //   "ให้สามารถเพิ่มหรือลดหุ้นที่จะ monitor ได้ด้วย"
  //
  // Kept in this browser:
  //   localStorage sdtConfig_v2  the config: grades, each stock's grade, the tickers watched (only when they are not the
  //                              19 of Model 7C), holdings / weights / capital typed by hand, where the holdings come from
  //   localStorage sdtFx_v1      the USD/THB rate (frankfurter.dev · ECB · fetched at most once a UTC day)
  //   localStorage sdtAlerts_v1  { v, items: [alert], from } — small, no money in it: the menu reads it on every page ·
  //                              from = scannedAt of the scan they were worked out from (an older scan never replaces them)
  //   localStorage sdtScanDue_v1 { at } — Load Latest Data was pressed (app-navigation.js writes it at once): a scan kept
  //                              from before `at` is out of date, and the page scans when it opens (the background scan
  //                              dies with its page if the user moves on before it finishes)
  //   BigCache sdt_scan_v1       the last scan whole: { v, series, failed, cached, scanAt, scannedAt, tickers, ok }
  //   BigCache sdt_pm_v1         AI Portfolio Manager's last good read: { view, at } (view = system-trading-pm.js's)
  //   localStorage sdtRemoteConfig_v1  (the phone page /signals only) the settings copy last read from the server:
  //                              { config, savedAt, at } — never the browser's own settings (round eight)
  //
  // 2026-12-18 · BTC + ETH, signal only (spec 2026-12-18-sdt-crypto-signals-design.md · system-trading-crypto.js): the
  // coins are never a row of the stock list (cleanTickers / TickerOps turn them away). Every scan fetches them too, as a
  // part of its own — sdt_scan_v1.crypto { v, series, ats (the server's fetch time per coin), failed, cached, scannedAt } —
  // a coin that brings nothing keeps what was fetched before. Their alerts are a part of sdtAlerts_v1 of their own (cal
  // "7d", cryptoFrom = the part's scannedAt): writeAlerts(stockItems | null, from, { items, from }?) — a writer that
  // says nothing of a part keeps it. cryptoNeedsScan: a 24-hour market has a new close every day.
  //
  // Round eight (2026-12-17 · spec 2026-12-17-sdt-signals-home-mobile-design.md): the phone page /signals scans with the
  // computer's settings. saveConfig stamps savedAt; publishConfig sends copyOf(cfg) — no capitalThb — to
  // /api/portfolio?doc=sdt when the server has none, or this browser's savedAt is newer and the settings differ (a
  // browser with older settings never overwrites the copy · an answer it does not understand is never sent over).
  // readRemoteConfig / keptRemoteConfig are the phone's side. latestFinal / needsScan: when the phone scans again.
  // alertsInfo: what the home card reads (the same list as the menu badge).
  // Fetching happens only when asked: the page's Refresh / Scan Signals, or Load Latest Data (onDataLoaded — the page's
  // own scan when System Daily Trading is open, else backgroundScan). AI Portfolio Manager is only READ (two GETs).
  // Needs: system-trading-engine.js (SystemTrading) · foreign-sleeve.js · system-trading-pm.js (SystemTradingPM).
  // window.SystemTradingStore. ES5.
  // ============================================================

  var VERSION = "sdts-4";   // 2026-12-26: Dip — the tranches kept (sdtDips_v1) and passed to every scan · 760 days of prices
  // skips · skipQueue (2026-12-18): the signals the user chose not to act on, as every page reads them · the full page's
  // queue of Decision Journal entries not on the server yet (= SystemDailyTradingTrades.PENDING_E_KEY)
  // dips (2026-12-26): the dip tranches open and the last exits, from Decision Journal's fills (SystemTradingLedger.dipsOf)
  var KEYS = { config: "sdtConfig_v2", configV1: "sdtConfig_v1", fx: "sdtFx_v1", alerts: "sdtAlerts_v1", scan: "sdt_scan_v1", pm: "sdt_pm_v1", due: "sdtScanDue_v1", remote: "sdtRemoteConfig_v1",
    skips: "sdtSkips_v1", skipQueue: "sdtJournalPendingEntries_v1", dips: "sdtDips_v1" };
  var ALERTS_EVENT = "sdt-alerts-changed";
  var MAX_TICKERS = 40;
  var NAME_MAX = 6;        // characters in a grade's name
  var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  // calendar days of a stock's prices → ~523 trading days: the rules need ≥ 250, and the Dip rule (2026-12-26) a 1-year high
  // (252 bars) behind every bar it judges, SMA 200 back to when a tranche was bought, and the closes since its last exit
  var DAYS = 760;
  var CRYPTO_DAYS = 420;   // the coins (signals only, no Dip rule): every day is a bar
  var PARALLEL = 5;        // price requests in flight
  var FX_URL = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=THB";   // ECB · free · no key · nothing of the user's goes with it
  var PM_HOLDINGS_URL = "/api/portfolio-holdings", PM_PORTFOLIO_URL = "/api/portfolio";
  var BAD_ANSWER = "รูปแบบคำตอบไม่ถูกต้อง";
  var SDT_DOC_URL = "/api/portfolio?doc=sdt";   // the settings copy (round eight)
  var PUBLISH_WAIT = 1500;  // ms: saves in a row (a weight typed key by key) → one publish
  var DAY_MS = 864e5;

  function engine() { var e = root && root.SystemTrading; if (!e) throw new Error("SystemTrading missing — load system-trading-engine.js first"); return e; }
  function pmModule() { var p = root && root.SystemTradingPM; if (!p) throw new Error("SystemTradingPM missing — load system-trading-pm.js first"); return p; }
  function big() { return root && root.BigCache && typeof root.BigCache.get === "function" ? root.BigCache : null; }
  function isObj(v) { return !!v && typeof v === "object"; }
  function trim(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, ""); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function local() { try { return root.localStorage || null; } catch (e) { return null; } }
  function readStore(k) { try { return JSON.parse(root.localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function defaultTickers() { return engine().WATCHLIST.map(function (w) { return w.ticker; }); }
  // what a coin may be typed as (= SystemTradingCrypto.ALIASES — known here too, for a page that has not loaded that module)
  var COIN_ALIASES = ["BTC-USD", "ETH-USD", "BTCUSD", "ETHUSD", "BTC", "ETH"];
  function cryptoMod() { var c = root && root.SystemTradingCrypto; return c && typeof c.scan === "function" ? c : null; }
  function isCoin(tk) { var c = cryptoMod(); return c ? c.isCrypto(tk) : COIN_ALIASES.indexOf(String(tk)) >= 0; }
  function cashLike() { var p = root && root.SystemTradingPM; return p && Array.isArray(p.CASH_LIKE) ? p.CASH_LIKE : ["SGOV"]; }

  // ---------------------------------------------------------------- config (moved from the page in round six)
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
  // a grade's cap (its target weight) must be a number: above 0, up to 100
  function parseCap(text) { var v = parseWeight(text); return v == null ? undefined : v; }
  // a ticker as typed → a US symbol the way Yahoo writes it ("brk-b " → "BRK-B") · GOOGL is GOOG (AI Portfolio Manager
  // merges the two share classes) · anything else (a dot: a foreign listing priced in another currency; too long;
  // not starting with a letter) → null
  function parseTicker(v) {
    if (typeof v !== "string") return null;
    var s = trim(v).toUpperCase();
    if (!/^[A-Z][A-Z0-9-]{0,9}$/.test(s)) return null;
    return s === "GOOGL" ? "GOOG" : s;
  }
  // a stored bound of a band: a number or text that is one · anything else = none
  function boundOf(v) { var n = typeof v === "number" || typeof v === "string" ? parseCap(v) : undefined; return n === undefined ? null : n; }
  function defaultGradeNamed(name) {
    var want = String(name).toUpperCase(), found = null;
    engine().DEFAULT_GRADES.forEach(function (g) { if (g.name.toUpperCase() === want) found = g; });
    return found;
  }
  // the OK band of a grade read from the store: each stored bound is kept when it is one (min: above 0, no more than
  // the target · max: no less than the target, up to 100). A bound that is missing (everything sdt-5 stored) or not one
  // is Model 7C's for the grade of that name, stretched to hold the target — or the target itself for a grade of the
  // user's own (exactly how the page behaved before the bands existed)
  function bandOf(name, cap, rawMin, rawMax) {
    var d = defaultGradeNamed(name), min = boundOf(rawMin), max = boundOf(rawMax);
    if (min == null || min > cap) min = d ? Math.min(d.min, cap) : cap;
    if (max == null || max < cap) max = d ? Math.max(d.max, cap) : cap;
    return { min: min, max: max };
  }
  function cleanName(text) { var s = trim(text); return s !== "" && s.length <= NAME_MAX ? s : null; }
  function gradeIndex(cfg, name) {
    var want = String(name).toUpperCase();
    for (var i = 0; i < cfg.grades.length; i++) if (cfg.grades[i].name.toUpperCase() === want) return i;
    return -1;
  }
  function defaultGrades() { return engine().DEFAULT_GRADES.map(function (g) { return { name: g.name, cap: g.cap, min: g.min, max: g.max }; }); }
  function defaultGradeOf() { var m = {}; engine().WATCHLIST.forEach(function (w) { m[w.ticker] = w.grade; }); return m; }
  // the tickers watched as stored → valid symbols, once each, at most MAX_TICKERS, never SGOV (cash), never a coin (its
  // own card · 2026-12-18: an old config or the server's copy may hold one) · none → the 19
  function cleanTickers(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (x) {
      var tk = parseTicker(x);
      if (tk && out.indexOf(tk) < 0 && cashLike().indexOf(tk) < 0 && !isCoin(tk) && out.length < MAX_TICKERS) out.push(tk);
    });
    return out.length ? out : defaultTickers();
  }
  function sameList(a, b) { return a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }
  // known tickers only, upper-cased, once each, in the order of `all` (the tickers watched)
  function cleanHoldings(list, all) {
    var want = {};
    (Array.isArray(list) ? list : []).forEach(function (h) { if (typeof h === "string") want[trim(h).toUpperCase()] = true; });
    return (all || defaultTickers()).filter(function (tk) { return want[tk] === true; });
  }
  // anything stored (or nothing) → a complete config: every stock watched sits in a grade that exists
  function cleanConfig(raw) {
    raw = isObj(raw) ? raw : {};
    // capitalThb = the capital typed by hand, in baht · null = not typed yet. sdt-5 kept a dollar figure as `capital`:
    // read as baht it would be 30-odd times too small, so it is not read at all
    var capitalThb = typeof raw.capitalThb === "number" || typeof raw.capitalThb === "string" ? parseCapital(raw.capitalThb) : null, grades = [];
    (Array.isArray(raw.grades) ? raw.grades : []).forEach(function (g) {
      if (!isObj(g) || typeof g.name !== "string") return;
      var name = cleanName(g.name), cap = typeof g.cap === "number" || typeof g.cap === "string" ? parseCap(g.cap) : undefined;
      if (name == null || cap === undefined || grades.some(function (x) { return x.name.toUpperCase() === name.toUpperCase(); })) return;
      var band = bandOf(name, cap, g.min, g.max);
      grades.push({ name: name, cap: cap, min: band.min, max: band.max });
    });
    if (!grades.length) grades = defaultGrades();
    var tickers = cleanTickers(raw.tickers);
    // source: where the holdings come from — AI Portfolio Manager unless "typed by hand" was chosen
    var cfg = { capitalThb: capitalThb, grades: grades, gradeOf: {}, holdings: cleanHoldings(raw.holdings, tickers), weights: {}, source: raw.source === "manual" ? "manual" : "pm", tickers: tickers };
    // savedAt (round eight): when this browser last saved them (ms, its own clock) · 0 = saved before round eight / never
    cfg.savedAt = typeof raw.savedAt === "number" && isFinite(raw.savedAt) && raw.savedAt >= 0 ? raw.savedAt : 0;
    var stored = isObj(raw.gradeOf) ? raw.gradeOf : {}, dflt = defaultGradeOf();
    tickers.forEach(function (tk) {
      var i = own(stored, tk) && typeof stored[tk] === "string" ? gradeIndex(cfg, stored[tk]) : -1;
      if (i < 0 && own(dflt, tk)) i = gradeIndex(cfg, dflt[tk]);
      cfg.gradeOf[tk] = cfg.grades[i < 0 ? cfg.grades.length - 1 : i].name;   // a ticker of the user's own: the last grade
    });
    var w = isObj(raw.weights) ? raw.weights : {};
    cfg.holdings.forEach(function (tk) {
      var v = own(w, tk) && (typeof w[tk] === "number" || typeof w[tk] === "string") ? parseWeight(w[tk]) : null;
      if (v != null) cfg.weights[tk] = v;
    });
    return cfg;
  }
  // this browser's own settings as stored (null = it never saved any)
  function ownConfigRaw() {
    var raw = readStore(KEYS.config);
    if (!isObj(raw)) raw = readStore(KEYS.configV1);   // sdt-2 kept { capital, holdings } only
    return isObj(raw) ? raw : null;
  }
  // The settings this browser judges with: its own · else the computer's copy it keeps (the phone, once /signals read it:
  // Load Latest Data and the full page opened there judge like /signals — independent review, round eight) · else Model
  // 7C's defaults. Own settings saved before round eight carry no savedAt: they were the user's own edit, so they load as
  // savedAt 1 — older than any stamp, yet still this browser's to publish (publishConfig).
  function loadConfig() {
    var raw = ownConfigRaw();
    if (raw) { var cfg = cleanConfig(raw); if (!own(raw, "savedAt")) cfg.savedAt = 1; return cfg; }
    var kept = keptRemoteConfig();
    return kept ? kept.config : cleanConfig(null);
  }
  // the tickers are written only when they are not Model 7C's 19 — a config that never changed them follows the model ·
  // savedAt is stamped only when the settings the copy carries changed: the capital alone is no change, else a computer
  // retyping its capital would look newer than another's later edit and overwrite it (independent review, round eight)
  function saveConfig(cfg) {
    var before = loadConfig();
    cfg.savedAt = settingsText(before) === settingsText(cfg) ? msOf(before.savedAt) : Date.now();
    writeOwn(cfg);
  }
  // this browser's settings, written as they are (savedAt included)
  function writeOwn(cfg) {
    var out = { capitalThb: cfg.capitalThb, grades: cfg.grades, gradeOf: cfg.gradeOf, holdings: cfg.holdings, weights: cfg.weights, source: cfg.source, savedAt: cfg.savedAt };
    if (Array.isArray(cfg.tickers) && !sameList(cfg.tickers, defaultTickers())) out.tickers = cfg.tickers;
    try { root.localStorage.setItem(KEYS.config, JSON.stringify(out)); }
    catch (e) { /* private window: the choice lasts for this visit only */ }
  }
  function toggleHolding(holdings, tk, all) {
    var has = holdings.indexOf(tk) >= 0;
    return cleanHoldings(has ? holdings.filter(function (h) { return h !== tk; }) : holdings.concat([tk]), all);
  }
  function tickersIn(cfg, name) { return cfg.tickers.filter(function (tk) { return cfg.gradeOf[tk] === name; }); }
  // the engine's priority list: grade by grade in the user's order, each stock with its grade's target and OK band
  function watchlistOf(cfg) {
    var out = [];
    cfg.grades.forEach(function (g) { tickersIn(cfg, g.name).forEach(function (tk) { out.push({ ticker: tk, grade: g.name, cap: g.cap, min: g.min, max: g.max }); }); });
    return out;
  }
  // grade edits — each changes cfg in place and says whether it did (false = refused, nothing changed)
  var GradeOps = {
    // the target · its band always holds it: a target set outside the band takes that end of the band with it
    setCap: function (cfg, i, text) {
      var v = parseCap(text), g = cfg.grades[i];
      if (v === undefined || !g) return false;
      g.cap = v;
      if (g.min > v) g.min = v;
      if (g.max < v) g.max = v;
      return true;
    },
    // the lower end of the OK band: above 0, no more than the target
    setMin: function (cfg, i, text) { var v = parseCap(text), g = cfg.grades[i]; if (v === undefined || !g || v > g.cap) return false; g.min = v; return true; },
    // the upper end: no less than the target, up to 100
    setMax: function (cfg, i, text) { var v = parseCap(text), g = cfg.grades[i]; if (v === undefined || !g || v < g.cap) return false; g.max = v; return true; },
    rename: function (cfg, i, text) {
      var name = cleanName(text), g = cfg.grades[i];
      if (!g || name == null) return false;
      var j = gradeIndex(cfg, name);
      if (j >= 0 && j !== i) return false;
      var old = g.name;
      g.name = name;
      cfg.tickers.forEach(function (tk) { if (cfg.gradeOf[tk] === old) cfg.gradeOf[tk] = name; });
      return true;
    },
    // a new grade goes last (lowest priority), named with the first free letter, with the target and band of the one above it
    add: function (cfg) {
      var name = null;
      for (var i = 0; i < LETTERS.length && name == null; i++) if (gradeIndex(cfg, LETTERS.charAt(i)) < 0) name = LETTERS.charAt(i);
      if (name == null) return false;
      var above = cfg.grades[cfg.grades.length - 1];
      cfg.grades.push({ name: name, cap: above.cap, min: above.min, max: above.max });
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
    // back to Model 7C: its grades, targets, bands and its 19 tickers — holdings typed by hand stay for the tickers that
    // are still watched, capital stays
    reset: function (cfg) {
      cfg.grades = defaultGrades();
      cfg.tickers = defaultTickers();
      cfg.gradeOf = defaultGradeOf();
      cfg.holdings = cleanHoldings(cfg.holdings, cfg.tickers);
      Object.keys(cfg.weights).forEach(function (tk) { if (cfg.holdings.indexOf(tk) < 0) delete cfg.weights[tk]; });
      return true;
    }
  };
  // the tickers watched (round six). Each says whether it did: add → { ok, ticker } | { ok: false, why } with why =
  // "format" (not a US ticker) · "cash" (SGOV is the system's cash) · "crypto" (BTC / ETH: a card of their own) ·
  // "already" (watched — GOOGL is GOOG) · "full" (40)
  var TickerOps = {
    // a new ticker goes last in the list, in grade gi (the last grade when gi is not one)
    add: function (cfg, text, gi) {
      var tk = parseTicker(text);
      if (tk == null) return { ok: false, why: "format" };
      if (cashLike().indexOf(tk) >= 0) return { ok: false, why: "cash", ticker: tk };
      if (isCoin(tk)) return { ok: false, why: "crypto", ticker: tk };
      if (cfg.tickers.indexOf(tk) >= 0) return { ok: false, why: "already", ticker: tk };
      if (cfg.tickers.length >= MAX_TICKERS) return { ok: false, why: "full", ticker: tk };
      var g = cfg.grades[typeof gi === "number" && cfg.grades[gi] ? gi : cfg.grades.length - 1];
      cfg.tickers.push(tk);
      cfg.gradeOf[tk] = g.name;
      return { ok: true, ticker: tk };
    },
    // gone from the list, its grade, the holdings typed by hand and its weight · the last one stays
    remove: function (cfg, tk) {
      var i = cfg.tickers.indexOf(tk);
      if (i < 0 || cfg.tickers.length < 2) return false;
      cfg.tickers.splice(i, 1);
      delete cfg.gradeOf[tk];
      cfg.holdings = cfg.holdings.filter(function (h) { return h !== tk; });
      delete cfg.weights[tk];
      return true;
    }
  };

  // ---------------------------------------------------------------- prices
  function getJson(url) { return fetch(url).then(function (r) { return r && r.ok ? r.json() : null; }).catch(function () { return null; }); }
  // Which bars are closes is decided HERE, once, as each answer arrives — against the time the SERVER fetched the bars
  // (fetchedAt: a CDN copy or the server's backup is older than its arrival · this computer's clock can be wrong either
  // way, so it is only the fallback when the stamp is missing). Deciding at draw time would let a bar fetched mid-session
  // pass for that day's close once the clock moves on.
  // → { v: 1, series: { TICKER: [[date, close]] }, failed, cached, scanAt (ms: the latest moment a series was judged at),
  //     oldestAt (ms: the earliest — needsScan judges by it), scannedAt (ms, this computer's clock), tickers, ok (at least one
  //     ticker got prices) }
  // the closes of every ticker in `jobs`, PARALLEL at a time → { TICKER: { series, at, cached } }
  function fetchAll(jobs) {
    var ST = engine(), out = {}, k = 0;
    function next() {
      if (k >= jobs.length) return Promise.resolve();
      var tk = jobs[k++], C = cryptoMod(), days = C && C.TICKERS.indexOf(tk) >= 0 ? CRYPTO_DAYS : DAYS;
      return getJson("/api/ohlc?symbol=" + encodeURIComponent(tk) + "&days=" + days).then(function (j) {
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
  // 2026-12-18: the stocks, then BTC-USD and ETH-USD in the same queue. rec.crypto = the coins' part (cryptoPartOf) — or
  // absent with no crypto module on the page.
  function fetchSeries(list) {
    list = (Array.isArray(list) ? list : []).slice();
    var C = cryptoMod(), coins = C ? C.TICKERS.filter(function (tk) { return list.indexOf(tk) < 0; }) : [];
    return fetchAll(list.concat(coins)).then(function (out) {
      var series = {}, failed = [], cached = false, at = 0, oldest = 0;
      list.forEach(function (tk) {
        var g = out[tk];
        if (g && g.series.length) { series[tk] = g.series; if (g.cached) cached = true; if (g.at > at) at = g.at; if (!oldest || g.at < oldest) oldest = g.at; } else failed.push(tk);
      });
      var rec = { v: 1, series: series, failed: failed, cached: cached, scanAt: at || null, oldestAt: oldest || null, scannedAt: Date.now(), tickers: list, ok: failed.length < list.length };
      if (!C) return rec;
      return loadScan().then(function (kept) { rec.crypto = cryptoPartOf(out, kept ? kept.crypto : null); return rec; });
    });
  }
  // the coins' part of a scan from what was fetched (`out`) and the part kept before (`prev`):
  //   { v: 1, series: { coin: [[date, close]] }, ats: { coin: ms the server fetched it — the bars are judged at it },
  //     tried: { coin: ms this computer last asked for it }, failed: [coins that brought nothing this time], cached,
  //     scannedAt (ms, this computer: when a coin last brought something · 0 = never) }
  // A coin that brings nothing keeps the series fetched before (and its time). Every coin asked for is stamped `tried`:
  // cryptoNeedsScan waits for the next close after an attempt, not after a success (final review I2 — a coin that keeps
  // failing, or the server's backup copy with yesterday's time, would otherwise be asked for on every visit). None
  // brings anything → the part kept stays, its scannedAt included (its alerts are no newer) · nothing kept → a part with
  // no series (no result to draw — the attempt is what it keeps).
  // 2026-12-23 (review bug 3): an answer OLDER than the part kept — a last bar before the kept one's, or the same last
  // bar fetched earlier (a CDN copy made before the close, another server's backup) — does not replace it: the coin keeps
  // its series and time, it is not counted failed, and scannedAt moves only when something newer came.
  function olderThanKept(g, prevSeries, prevAt) {
    if (!Array.isArray(prevSeries) || !prevSeries.length) return false;
    var a = g.series[g.series.length - 1][0], b = prevSeries[prevSeries.length - 1][0];
    return a < b || (a === b && typeof prevAt === "number" && g.at < prevAt);
  }
  function cryptoPartOf(out, prev) {
    var C = cryptoMod();
    if (!C) return prev || null;
    var series = {}, ats = {}, failed = [], cached = false, fresh = false, now = Date.now();
    var tried = {};
    if (prev && isObj(prev.tried)) Object.keys(prev.tried).forEach(function (tk) { tried[tk] = prev.tried[tk]; });
    C.TICKERS.forEach(function (tk) {
      var g = out ? out[tk] : null;
      var prevSeries = prev && isObj(prev.series) && Array.isArray(prev.series[tk]) ? prev.series[tk] : null;
      var prevAt = prev && isObj(prev.ats) && typeof prev.ats[tk] === "number" ? prev.ats[tk] : null;
      if (g) tried[tk] = now;
      if (g && g.series.length && !olderThanKept(g, prevSeries, prevAt)) { series[tk] = g.series; ats[tk] = g.at; if (g.cached) cached = true; fresh = true; return; }
      if (!(g && g.series.length)) failed.push(tk);
      if (prevSeries) { series[tk] = prevSeries; if (prevAt != null) ats[tk] = prevAt; }
    });
    if (!fresh) return prev ? { v: 1, series: prev.series, ats: prev.ats, tried: tried, failed: failed, cached: prev.cached, scannedAt: prev.scannedAt }
      : { v: 1, series: {}, ats: {}, tried: tried, failed: failed, cached: false, scannedAt: 0 };
    return { v: 1, series: series, ats: ats, tried: tried, failed: failed, cached: cached, scannedAt: now };
  }
  // the two coins alone (the phone page /signals, when only they are out of date) → the coins' part (null: nothing at all)
  function fetchCrypto() {
    var C = cryptoMod();
    if (!C) return Promise.resolve(null);
    return fetchAll(C.TICKERS.slice()).then(function (out) {
      return loadScan().then(function (kept) { return cryptoPartOf(out, kept ? kept.crypto : null); });
    });
  }
  // the coins' part put on the scan kept (its stocks untouched) and saved → that scan · null when there is none to put it on
  function keepCrypto(part) {
    if (!isObj(part)) return Promise.resolve(null);
    return loadScan().then(function (kept) {
      if (!kept) return null;
      kept.crypto = part;
      return saveScan(kept).then(function () { return kept; });
    });
  }
  // the crypto module's scan of a scan's coins' part → { asOf, rows } · null: no part, or no module
  function cryptoResult(rec) {
    var C = cryptoMod(), c = isObj(rec) ? rec.crypto : null;
    if (!C || !isObj(c) || !isObj(c.series)) return null;
    // no coin has a series (every attempt failed, nothing kept): nothing to judge — not two "no data" tiles
    if (!C.TICKERS.some(function (tk) { return Array.isArray(c.series[tk]) && c.series[tk].length > 0; })) return null;
    return C.scan({ series: c.series, ats: c.ats, asked: isObj(c.tried) ? c.tried : null, now: msOf(c.scannedAt) || Date.now() });
  }
  // the coins' alerts of a scan, written as their part of the list (the stocks' part kept) · false: nothing to write
  function writeCryptoAlerts(rec) {
    var C = cryptoMod(), res = cryptoResult(rec);
    if (!res) return false;
    return writeAlerts(null, 0, { items: C.alertsOf(res), from: rec.crypto.scannedAt });
  }
  function saveScan(rec) {
    var b = big();
    if (!b || !isObj(rec)) return Promise.resolve(false);
    try { return Promise.resolve(b.set(KEYS.scan, rec)).then(function (ok) { return ok !== false; }, function () { return false; }); } catch (e) { return Promise.resolve(false); }
  }
  // the coins' part as stored → itself, cleaned · null when there is none or it is not one (a scan kept from before 2026-12-18)
  function cryptoPartRead(c) {
    if (!isObj(c) || !isObj(c.series) || Array.isArray(c.series) || typeof c.scannedAt !== "number" || !isFinite(c.scannedAt)) return null;
    return { v: 1, series: c.series, ats: isObj(c.ats) && !Array.isArray(c.ats) ? c.ats : {}, tried: isObj(c.tried) && !Array.isArray(c.tried) ? c.tried : {},
      failed: Array.isArray(c.failed) ? c.failed : [], cached: !!c.cached, scannedAt: c.scannedAt };
  }
  function loadScan() {
    var b = big();
    if (!b) return Promise.resolve(null);
    try {
      return Promise.resolve(b.get(KEYS.scan)).then(function (r) {
        if (!isObj(r) || r.v !== 1 || !isObj(r.series) || Array.isArray(r.series) || typeof r.scanAt !== "number" || !isFinite(r.scanAt)) return null;
        return { v: 1, series: r.series, failed: Array.isArray(r.failed) ? r.failed : [], cached: !!r.cached, scanAt: r.scanAt,
          oldestAt: typeof r.oldestAt === "number" && isFinite(r.oldestAt) ? r.oldestAt : null,
          scannedAt: typeof r.scannedAt === "number" && isFinite(r.scannedAt) ? r.scannedAt : null, tickers: Array.isArray(r.tickers) ? r.tickers : Object.keys(r.series), ok: true,
          crypto: cryptoPartRead(r.crypto) };
      }, function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }

  // ---------------------------------------------------------------- AI Portfolio Manager (READ ONLY — two GETs)
  // api-auth.js adds the password header to same-origin /api/ calls; nothing is ever sent.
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
  // Both answers or nothing: one of them alone would give weights against the wrong total.
  // → { state: "ok", view, sleeve, at (ms), error: null } | { state: "error", view: null, sleeve: null, at: null, error: Thai text }
  //   sleeve (2026-12-19) = system-trading-pm.js sharesOf of the same answers: the share counts the real vs system card
  //   records. It is not kept between visits (savePm keeps view and at only).
  function readPm() {
    return Promise.all([pmGet(PM_HOLDINGS_URL), pmGet(PM_PORTFOLIO_URL)]).then(function (got) {
      var rows = got[0] && got[0].data;
      if (!Array.isArray(rows) || !got[1] || typeof got[1] !== "object") throw new Error(BAD_ANSWER);
      var P = pmModule();
      return { state: "ok", view: P.viewOf(rows, got[1]), sleeve: typeof P.sharesOf === "function" ? P.sharesOf(rows, got[1]) : null, at: Date.now(), error: null };
    }).then(null, function (err) {
      var hasRes = !!err && Object.prototype.hasOwnProperty.call(err, "res");
      return { state: "error", view: null, sleeve: null, at: null, error: hasRes ? failText(err.res, null) : failText(null, err) };
    });
  }
  function savePm(st) {
    var b = big();
    if (!b || !isObj(st) || !isObj(st.view)) return Promise.resolve(false);
    try { return Promise.resolve(b.set(KEYS.pm, { view: st.view, at: typeof st.at === "number" ? st.at : null })).then(function (ok) { return ok !== false; }, function () { return false; }); } catch (e) { return Promise.resolve(false); }
  }
  function loadPm() {
    var b = big();
    if (!b) return Promise.resolve(null);
    try {
      return Promise.resolve(b.get(KEYS.pm)).then(function (r) {
        if (!isObj(r) || !isObj(r.view) || !Array.isArray(r.view.positions)) return null;
        return { view: r.view, at: typeof r.at === "number" && isFinite(r.at) ? r.at : null };
      }, function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  // what the scan is told is held: AI Portfolio Manager's view when that is the source and there is one; otherwise what
  // was typed by hand — never a mix of the two
  function heldOf(cfg, pm) {
    if (cfg && cfg.source === "pm" && isObj(pm) && pm.state === "ok" && isObj(pm.view)) {
      var sp = pmModule().splitOf(pm.view, cfg.tickers);
      return { pm: true, holdings: sp.holdings, weights: sp.weights, outsidePct: sp.outsidePct, outside: sp.outside };
    }
    return { pm: false, holdings: cfg ? cfg.holdings : [], weights: cfg ? cfg.weights : {}, outsidePct: 0, outside: [] };
  }

  // ---------------------------------------------------------------- the settings copy on the server (round eight)
  // What the phone needs to scan the same way: never the capital in baht. The tickers are always listed.
  function copyOf(cfg) {
    cfg = isObj(cfg) ? cfg : cleanConfig(null);
    var gradeOf = {}, weights = {};
    cfg.tickers.forEach(function (tk) { if (own(cfg.gradeOf, tk)) gradeOf[tk] = cfg.gradeOf[tk]; });
    cfg.holdings.forEach(function (tk) { if (own(cfg.weights, tk)) weights[tk] = cfg.weights[tk]; });
    return { savedAt: typeof cfg.savedAt === "number" ? cfg.savedAt : 0, grades: cfg.grades.map(function (g) { return { name: g.name, cap: g.cap, min: g.min, max: g.max }; }),
      gradeOf: gradeOf, tickers: cfg.tickers.slice(), holdings: cfg.holdings.slice(), weights: weights, source: cfg.source };
  }
  // the settings alone (savedAt left out), both sides cleaned the same way — equal text = the same settings
  function settingsText(raw) { var c = copyOf(cleanConfig(raw)); delete c.savedAt; return JSON.stringify(c); }
  function isCopyDoc(d) { return isObj(d) && !Array.isArray(d) && d.v === 1 && isObj(d.config) && !Array.isArray(d.config); }
  // GET → the copy (null = the server has none) · anything else (an error, an answer without data, another version) throws
  function getCopy() {
    var p;
    try { p = fetch(SDT_DOC_URL, { cache: "no-store" }); } catch (e) { p = Promise.reject(e); }
    return Promise.resolve(p).then(function (r) {
      if (!r || !r.ok) throw new Error(failText(r, null));
      return Promise.resolve(r.json()).then(null, function () { throw new Error(BAD_ANSWER); });
    }).then(function (body) {
      if (!isObj(body) || !own(body, "data")) throw new Error(BAD_ANSWER);
      if (body.data === null) return null;
      if (!isCopyDoc(body.data)) throw new Error(BAD_ANSWER);
      return body.data;
    }, function (err) { throw new Error(err && err.message && !/^HTTP |รหัสผ่าน/.test(err.message) ? failText(null, err) : (err && err.message) || BAD_ANSWER); });
  }
  function putCopy(doc) {
    var p;
    try { p = fetch(SDT_DOC_URL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ data: doc }) }); } catch (e) { p = Promise.reject(e); }
    return Promise.resolve(p).then(function (r) { if (!r || !r.ok) throw new Error(failText(r, null)); return true; });
  }
  // → "sent" · "same" (the server holds these settings already) · "older" (the settings differ and the copy is as new or newer — another
  // computer's, or this one's from before round eight against a copy that exists) · "error" (nothing sent) · "unsaved"
  // (nothing asked: this browser never saved settings of its own — Model 7C's defaults, or the computer's copy kept on the
  // phone — so it has nothing to send: the phone opening the full page must not put the defaults on the server, where the
  // computer's settings from before round eight (savedAt 1) could never replace them — independent review, round eight).
  // Never throws. A call while one runs joins it.
  var pubBusy = null;
  function publishConfig(cfg) {
    var mine = copyOf(isObj(cfg) ? cfg : loadConfig());
    if (!ownConfigRaw() || !(mine.savedAt > 0)) return Promise.resolve("unsaved");
    if (pubBusy) return pubBusy;
    pubBusy = getCopy().then(function (remote) {
      lastSeen = remote ? remote.config : null;
      if (remote) {
        // the same settings first (2026-12-18): 'older' then always means the two sets DIFFER — the page names that
        if (settingsText(remote.config) === settingsText(mine)) return "same";
        var theirs = typeof remote.config.savedAt === "number" && isFinite(remote.config.savedAt) ? remote.config.savedAt : 0;
        if (!(mine.savedAt > theirs)) return "older";
      }
      return putCopy({ v: 1, updatedAt: new Date(Date.now()).toISOString(), config: mine }).then(function () { return "sent"; });
    }).then(null, function () { return "error"; }).then(function (res) { pubBusy = null; return res; });
    return pubBusy;
  }
  // after a save: wait PUBLISH_WAIT, then publish the settings as they are then (a publish still running is waited for —
  // joining it would send the settings from before this save) · done(result), when given, hears what that publish
  // answered (2026-12-18: the full page shows or clears its "two sets of settings" card)
  var pubTimer = null;
  function schedulePublish(done) {
    if (!root || typeof root.setTimeout !== "function") return;
    if (pubTimer && typeof root.clearTimeout === "function") root.clearTimeout(pubTimer);
    pubTimer = root.setTimeout(function () {
      pubTimer = null;
      Promise.resolve(pubBusy).then(null, function () { return null; }).then(function () { return publishConfig(); })
        .then(function (res) { if (typeof done === "function") done(res); });
    }, PUBLISH_WAIT);
  }
  // ---- two sets of settings (2026-12-18 · the user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ")
  // Every browser keeps settings of its own and the newest wins the copy — so a browser whose settings are not newer
  // (another browser's are: localhost writes the same row as the live site · or a tie at savedAt 1, both saved before
  // round eight) gets 'older' for ever: its full page judged with its own (CRWD added) while /signals judged with the
  // copy (no CRWD), and nothing said so. Nothing picks a side by itself — a test browser's settings must never replace
  // the user's own unasked — the pages name the difference and the user picks (pushMine · adoptCopy).
  var lastSeen;   // the copy's config as publishConfig / pushMine / adoptCopy last read it · null = none · undefined = not read
  // this browser's own settings, cleaned (savedAt 1 when saved before round eight, as loadConfig) · null = it has none
  function ownConfig() {
    var raw = ownConfigRaw();
    if (!raw) return null;
    var cfg = cleanConfig(raw);
    if (!own(raw, "savedAt")) cfg.savedAt = 1;
    return cfg;
  }
  // the copy publishConfig last read, as copyOf writes it (savedAt included) · null = none read, or the server had none
  function lastCopy() { return isObj(lastSeen) ? copyOf(cleanConfig(lastSeen)) : null; }
  // how two sets differ → null when they hold the same settings (the capital and savedAt are not settings of the copy) ·
  // else { savedAt (the copy's), onlyHere: tickers only cfg watches, onlyThere: tickers only the copy watches, other: true
  // when anything else differs — a grade, the order, the grade / holding / weight of a ticker both watch, the source }
  function conflictOf(cfg, remote) {
    if (!isObj(remote)) return null;
    var a = copyOf(cleanConfig(cfg)), b = copyOf(cleanConfig(remote)), savedAt = b.savedAt;
    delete a.savedAt; delete b.savedAt;
    if (JSON.stringify(a) === JSON.stringify(b)) return null;
    function common(c, o) {
      var tks = c.tickers.filter(function (tk) { return o.tickers.indexOf(tk) >= 0; }), gradeOf = {}, weights = {};
      tks.forEach(function (tk) { if (own(c.gradeOf, tk)) gradeOf[tk] = c.gradeOf[tk]; if (own(c.weights, tk)) weights[tk] = c.weights[tk]; });
      return JSON.stringify({ grades: c.grades, tickers: tks, gradeOf: gradeOf, holdings: c.holdings.filter(function (tk) { return tks.indexOf(tk) >= 0; }), weights: weights, source: c.source });
    }
    return { savedAt: savedAt, onlyHere: a.tickers.filter(function (tk) { return b.tickers.indexOf(tk) < 0; }),
      onlyThere: b.tickers.filter(function (tk) { return a.tickers.indexOf(tk) < 0; }), other: common(a, b) !== common(b, a) };
  }
  // "use this page's settings on every device": the copy is read again and this browser's settings are sent stamped
  // newer than it — max(now, the copy's savedAt + 1), so a slow clock still wins — then kept here with the same stamp
  // (written only once the server took them). → "sent" · "error" (nothing sent, nothing changed). Waits for a publish
  // that is running.
  function pushMine(cfg) {
    var run = Promise.resolve(pubBusy).then(null, function () { return null; }).then(function () { return getCopy(); }).then(function (remote) {
      lastSeen = remote ? remote.config : null;
      var theirs = remote ? msOf(remote.config.savedAt) : 0;
      var next = cleanConfig(isObj(cfg) ? cfg : loadConfig());
      next.savedAt = Math.max(Date.now(), theirs + 1);
      var doc = { v: 1, updatedAt: new Date(Date.now()).toISOString(), config: copyOf(next) };
      return putCopy(doc).then(function () {
        writeOwn(next);
        if (isObj(cfg)) cfg.savedAt = next.savedAt;
        lastSeen = doc.config;
        return "sent";
      });
    }).then(null, function () { return "error"; });
    var tracked = run.then(function (res) { if (pubBusy === tracked) pubBusy = null; return res; });
    pubBusy = tracked;
    return tracked;
  }
  // "use the settings the phone uses here instead": the copy is read again and becomes this browser's settings, with the
  // copy's savedAt (so the next publish finds them the same) · the capital in baht stays this browser's (it is never in
  // the copy). → { ok: true, cfg } · { ok: false, error } (no copy, or it cannot be read: nothing changed). Never throws.
  function adoptCopy(cfg) {
    var capital = isObj(cfg) ? cfg.capitalThb : loadConfig().capitalThb;
    return getCopy().then(function (remote) {
      lastSeen = remote ? remote.config : null;
      if (!remote) return { ok: false, error: "ยังไม่มีค่าตั้งบนเซิร์ฟเวอร์" };
      var next = cleanConfig(remote.config);
      next.capitalThb = typeof capital === "number" && isFinite(capital) && capital > 0 ? capital : null;
      next.savedAt = msOf(remote.config.savedAt);
      writeOwn(next);
      return { ok: true, cfg: next };
    }, function (err) { return { ok: false, error: (err && err.message) || BAD_ANSWER }; });
  }
  // the phone: read the copy → { state: "ok", config (cleaned), savedAt, at } · { state: "none" } (the kept one is dropped) ·
  // { state: "error", error } (the kept one stays). Kept apart from the phone's own settings (sdtConfig_v2).
  function readRemoteConfig() {
    return getCopy().then(function (remote) {
      var ls = local();
      if (!remote) { try { if (ls) ls.removeItem(KEYS.remote); } catch (e) { /* stays: read again next time */ } return { state: "none" }; }
      var savedAt = msOf(remote.config.savedAt), now = Date.now();
      try { if (ls) ls.setItem(KEYS.remote, JSON.stringify({ config: remote.config, savedAt: savedAt, at: now })); } catch (e) { /* not kept: read again next time */ }
      return { state: "ok", config: cleanConfig(remote.config), savedAt: savedAt, at: now };
    }, function (err) { return { state: "error", error: (err && err.message) || BAD_ANSWER }; });
  }
  function keptRemoteConfig() {
    var raw = readStore(KEYS.remote);
    if (!isObj(raw) || !isObj(raw.config) || Array.isArray(raw.config)) return null;
    return { config: cleanConfig(raw.config), savedAt: msOf(raw.savedAt), at: msOf(raw.at) };
  }

  // ---------------------------------------------------------------- when the phone scans again (round eight)
  // A daily bar is final from 00:00 UTC of the day after it (system-trading-engine.js): the newest moment a bar became
  // final, at `now` = the last 00:00 UTC that follows a weekday (Tue–Sat 00:00 UTC · 07:00 Thai).
  function latestFinal(now) {
    var t = Math.floor((typeof now === "number" && isFinite(now) ? now : Date.now()) / DAY_MS) * DAY_MS;
    for (var i = 0; i < 7; i++) { var d = new Date(t - DAY_MS).getUTCDay(); if (d !== 0 && d !== 6) return t; t -= DAY_MS; }
    return t;
  }
  // a kept scan is out of date when it was fetched before the newest final bar could exist, got nothing, or lacks a
  // ticker the settings watch (a market holiday costs one extra scan that brings the same bars) · judged by its OLDEST
  // series: around 00:00 UTC a CDN can hand back yesterday's answer for most tickers and a fresh one for a few — the
  // newest stamp would pass the stale ones off as current all day (independent review, round eight)
  function needsScan(rec, tickers, now) {
    if (!isObj(rec) || !rec.ok || !Array.isArray(rec.tickers)) return true;
    var at = msOf(rec.oldestAt) || msOf(rec.scanAt) || msOf(rec.scannedAt);
    if (!at || at < latestFinal(now)) return true;
    return (Array.isArray(tickers) ? tickers : []).some(function (tk) { return rec.tickers.indexOf(tk) < 0; });
  }
  // the coins (2026-12-18): a 24-hour market has a close that becomes final at every 00:00 UTC, weekends too — a kept part
  // is out of date when a coin was last asked for (tried · else the server's fetch time) before today's 00:00 UTC. Not
  // the bar's date — a day Yahoo leaves empty would ask again on every visit — and not only a success (final review I2:
  // a coin that keeps failing waits for the next close too; "สแกนใหม่" / Refresh still asks at once).
  // No crypto module on the page → false (nothing it could fetch).
  // 2026-12-23 (the user: "กด load data แล้วข้อมูลยังเก่าอยู่" — review bug 1): one early attempt that came back without
  // yesterday's close (Yahoo's empty day, a copy made before 00:00 UTC, the server's backup) left /signals — and so /home
  // and the menu on a phone — a day behind until the next 00:00 UTC. A coin whose kept series still lacks yesterday's
  // close is asked again CRYPTO_RETRY_MS after the last attempt: not on every visit, and not tomorrow.
  var CRYPTO_RETRY_MS = 30 * 60 * 1000;
  function cryptoNeedsScan(rec, now) {
    var C = cryptoMod();
    if (!C) return false;
    var t = typeof now === "number" && isFinite(now) ? now : Date.now();
    var c = isObj(rec) ? rec.crypto : null, start = Math.floor(t / DAY_MS) * DAY_MS, yesterday = new Date(start - DAY_MS).toISOString().slice(0, 10);
    if (!isObj(c) || !isObj(c.series)) return true;
    return C.TICKERS.some(function (tk) {
      var tried = msOf(isObj(c.tried) ? c.tried[tk] : 0), last = Math.max(msOf(isObj(c.ats) ? c.ats[tk] : 0), tried);
      if (last < start) return true;
      var s = c.series[tk], lastDay = Array.isArray(s) && s.length && Array.isArray(s[s.length - 1]) ? s[s.length - 1][0] : null;
      var behind = typeof lastDay !== "string" || lastDay < yesterday;
      return behind && t - tried >= CRYPTO_RETRY_MS;
    });
  }

  // ---------------------------------------------------------------- USD/THB
  // A plain GET with nothing of the user's in it, at most once a day (UTC). → today's rate (kept, or fetched and kept) ·
  // null when it cannot be had (an earlier day's stays kept — storedFx gives it).
  function isDay(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function rateOf(v) { return typeof v === "number" && isFinite(v) && v > 0 ? v : null; }
  function storedFx() {
    var raw = readStore(KEYS.fx), thb = isObj(raw) ? rateOf(raw.thb) : null;
    return thb == null ? null : { day: isDay(raw.day) ? raw.day : null, thb: thb, date: isDay(raw.date) ? raw.date : null };
  }
  var fxBusy = null;
  function loadFx() {
    var day = new Date().toISOString().slice(0, 10), kept = storedFx();
    if (kept && kept.day === day) return Promise.resolve(kept);
    if (fxBusy) return fxBusy;   // one request at a time: a second caller joins the one on its way
    var p;
    try { p = fetch(FX_URL, { cache: "no-store" }); } catch (e) { p = Promise.reject(e); }
    fxBusy = Promise.resolve(p).then(function (r) {
      return r && r.ok ? r.json() : null;
    }).then(function (j) {
      var thb = isObj(j) && isObj(j.rates) ? rateOf(j.rates.THB) : null;
      return thb == null ? null : { day: day, thb: thb, date: isDay(j.date) ? j.date : null };
    }).then(null, function () { return null; }).then(function (got) {
      fxBusy = null;
      if (got) { try { root.localStorage.setItem(KEYS.fx, JSON.stringify(got)); } catch (e) { /* private window: this visit only */ } }
      return got;
    });
    return fxBusy;
  }

  // ---------------------------------------------------------------- alerts (the menu's count + the page's banner)
  var KINDS = ["SELL", "REDUCE", "BUY", "TOPUP", "DIP", "DIPSELL"];   // DIP · DIPSELL: the Dip rule's (2026-12-26)
  // `last` must be a real date (2026-12-23, review bug 4: "22/12/2026" passed and alertDayOf threw on it — a blank /home)
  function isAlert(a) {
    return isObj(a) && typeof a.ticker === "string" && KINDS.indexOf(a.kind) >= 0 && typeof a.expiresAt === "number" && isFinite(a.expiresAt) &&
      typeof a.last === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.last) && isFinite(Date.parse(a.last + "T00:00:00Z")) && typeof a.bars === "number";
  }
  function slim(a) { return { ticker: a.ticker, kind: a.kind, grade: a.grade, since: a.since, last: a.last, bars: a.bars, expiresAt: a.expiresAt, unconfirmed: !!a.unconfirmed }; }
  // a coin's alert (2026-12-18): no grade, no weight — its calendar (cal "7d") and its name to show
  function isCoinAlert(a) { return isObj(a) && a.cal === "7d"; }
  function slimCoin(a) { return { ticker: a.ticker, kind: a.kind, label: typeof a.label === "string" ? a.label : a.ticker, since: a.since, last: a.last, bars: a.bars, expiresAt: a.expiresAt, cal: "7d" }; }
  function storedAlerts() {
    var raw = readStore(KEYS.alerts);
    return isObj(raw) && Array.isArray(raw.items) ? raw.items.filter(isAlert) : [];
  }
  // the alerts still running at `now` (ms · default: this computer's clock) — but for the signals the user chose not to
  // act on (2026-12-18: kept whole, left out here, so an undo brings them back)
  function readAlerts(now) {
    var t = typeof now === "number" && isFinite(now) ? now : Date.now(), sk = readSkips();
    return storedAlerts().filter(function (a) { return a.expiresAt > t && !isSkipped(a, sk); });
  }
  function msOf(v) { return typeof v === "number" && isFinite(v) ? v : 0; }
  // the home card (round eight): the alerts still running at `now`, the stocks' scan they came from (from, ms · 0 = none),
  // whether the stocks were judged in this browser at all (a scan with no alert still writes its empty list) and the
  // coins' scan (cryptoFrom). Final review I1: the coins' scan never stands in for the stocks' — "no new signal" for
  // stocks never judged would be a guess, and its time would hide how old the stocks' list is.
  function alertsInfo(now) {
    var raw = readStore(KEYS.alerts), kept = isObj(raw) && Array.isArray(raw.items), t = typeof now === "number" && isFinite(now) ? now : Date.now();
    var from = kept ? msOf(raw.from) : 0, sk = readSkips();
    return { items: kept ? raw.items.filter(isAlert).filter(function (a) { return a.expiresAt > t && !isSkipped(a, sk); }) : [], from: from, scanned: from > 0,
      cryptoFrom: kept ? msOf(raw.cryptoFrom) : 0 };
  }

  // ---------------------------------------------------------------- signals the user chose not to act on (2026-12-18)
  // The user: "ให้เพิ่ม บันทึกว่าไม่ทำ ด้วย เผื่ออยากจะถือ หรือ อยากจะไม่ทำตามกฎ อะไรก็ว่ากันไป" — picked (ก): the signal's card
  // steps aside, and its alert on /home and the menu goes, until the signal changes. A skip is a Decision Journal entry
  // (the full page writes it) tagged source "sdt", with the signal it answers: { kind, since, date, close }. It covers
  // ONE run of one signal — the same ticker, the same kind (SELL · REDUCE · BUY · TOPUP), the same first day (since); a
  // new run is a new signal. The list every page reads is kept here (localStorage sdtSkips_v1) by whoever read the
  // journal last: the full page, or /signals (refreshSkips — a GET, nothing written to the server).
  function isYmdStr(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function skipOfEntry(e, pending) {
    if (!isObj(e) || Array.isArray(e) || e.deletedAt || e.source !== "sdt" || !isObj(e.signal)) return null;
    var g = e.signal, tk = parseTicker(String(e.symbol == null ? "" : e.symbol));
    if (!tk || KINDS.indexOf(g.kind) < 0 || !isYmdStr(g.since)) return null;
    var act = isObj(e.action) ? e.action : {};
    return { id: String(e.id), ticker: tk, kind: g.kind, since: g.since, date: isYmdStr(g.date) ? g.date : null,
      close: typeof g.close === "number" && isFinite(g.close) && g.close > 0 ? g.close : null, at: isYmdStr(e.date) ? e.date : null,
      why: typeof act.plan === "string" ? act.plan : "", pending: !!pending };
  }
  function stampOf(x) { return isObj(x) && typeof x.updatedAt === "string" ? x.updatedAt : ""; }
  // entries = the journal's (null = not read: `kept`, the list kept before, stands in) · pending = this browser's queue
  // of entries not on the server yet (by id, the newer updatedAt wins — the journal's own rule; a tombstone is an undo)
  // → [{ id, ticker, kind, since, date, close, at, why, pending }]
  function skipsOf(entries, pending, kept) {
    var by = Object.create(null), ids = [], from = Object.create(null);
    function take(list, src) {
      (Array.isArray(list) ? list : []).forEach(function (x) {
        if (!isObj(x) || Array.isArray(x) || typeof x.id !== "string" || !x.id) return;
        if (!by[x.id]) ids.push(x.id);
        else if (stampOf(x) < stampOf(by[x.id])) return;
        by[x.id] = x; from[x.id] = src;
      });
    }
    var base = [];
    if (Array.isArray(entries)) take(entries, "doc");
    else if (Array.isArray(kept)) kept.forEach(function (s) { if (isSkip(s)) base.push(s); });
    take(pending, "queue");
    var out = base.filter(function (s) { return !by[s.id]; });
    ids.forEach(function (id) { var s = skipOfEntry(by[id], from[id] === "queue"); if (s) out.push(s); });
    return out;
  }
  function isSkip(s) { return isObj(s) && typeof s.id === "string" && typeof s.ticker === "string" && KINDS.indexOf(s.kind) >= 0 && isYmdStr(s.since); }
  function readSkips() {
    var raw = readStore(KEYS.skips);
    return isObj(raw) && Array.isArray(raw.items) ? raw.items.filter(isSkip) : [];
  }
  // → true = it changed, and "sdt-alerts-changed" was fired once (the menu badge and /home leave the alert out) · none
  //   kept and none to keep is no change (nothing is written: the menu is not told of it)
  function writeSkips(list) {
    var items = (Array.isArray(list) ? list : []).filter(isSkip), text = JSON.stringify({ v: 1, items: items }), ls = local();
    if (!ls) return false;
    try {
      var was = ls.getItem(KEYS.skips);
      if (was === text || (was == null && !items.length)) return false;
      ls.setItem(KEYS.skips, text);
    } catch (e) { return false; }
    try { if (typeof root.dispatchEvent === "function" && typeof root.CustomEvent === "function") root.dispatchEvent(new root.CustomEvent(ALERTS_EVENT, { detail: { skips: true } })); }
    catch (e) { /* no event: the menu catches up on its next draw */ }
    return true;
  }
  // a signal (an alert { ticker, kind, since, last } or a row's { ticker, kind, since, date }) the user chose not to act on:
  // the same stock, the same kind, the same run. The same run = the same first day, or (independent review C1) a first day
  // no later than the close the user saw when skipping, read by a scan that has reached that close. A run longer than the
  // scan window's judged bars (~90 of ~289) is cut at its first bar with SMA 200, a day that moves on with every scan; a
  // run in force now that was already in force on that close is the one skipped — a new run can only begin after it.
  // app-navigation.js (the menu badge, on pages without this module) keeps a copy: sdtAlertsAt.
  function skipCovers(s, x) {
    if (s.ticker !== x.ticker || s.kind !== x.kind) return false;
    if (s.since === x.since) return true;
    var seen = isYmdStr(x.date) ? x.date : isYmdStr(x.last) ? x.last : null;
    return seen != null && isYmdStr(s.date) && seen >= s.date && x.since <= s.date;
  }
  function isSkipped(x, skips) {
    if (!isObj(x) || !isYmdStr(x.since) || isCoinAlert(x)) return false;   // a coin's signal is never skipped (2026-12-18)
    var list = Array.isArray(skips) ? skips : readSkips();
    for (var i = 0; i < list.length; i++) if (isObj(list[i]) && skipCovers(list[i], x)) return true;
    return false;
  }
  function queuedEntries() { var q = readStore(KEYS.skipQueue); return Array.isArray(q) ? q : []; }
  // a journal's entries, just read or just changed (this module's refreshSkips · Decision Journal's own page — a skip deleted
  // there brings its alert back on /home and the menu at once: independent review I1) + this browser's waiting queue → the
  // list kept · not a list = nothing written · → true = it changed
  function keepSkipsOf(entries) {
    if (!Array.isArray(entries)) return false;
    return writeSkips(skipsOf(entries, queuedEntries()));
  }
  // /signals (the phone): Decision Journal read (GET — api-auth.js adds the password) → the skips kept. A read that fails,
  // or an answer that is not a journal, keeps the list as it was. → { state: "ok" | "error", error }
  var JOURNAL_URL = "/api/portfolio?doc=journal";
  function refreshSkips() {
    return pmGet(JOURNAL_URL).then(function (body) {
      if (!isObj(body) || !own(body, "data")) throw new Error(BAD_ANSWER);
      var d = body.data;
      if (d != null && !(isObj(d) && Array.isArray(d.entries))) throw new Error(BAD_ANSWER);
      keepSkipsOf(d == null ? [] : d.entries);
      keepDipsOf(d != null && Array.isArray(d.trades) ? d.trades : []);   // Dip (2026-12-26): the tranches, from the same read
      return { state: "ok", error: null };
    }).then(null, function (err) {
      var hasRes = !!err && own(err, "res");
      return { state: "error", error: hasRes ? failText(err.res, null) : failText(null, err) };
    });
  }
  // ---------------------------------------------------------------- Dip tranches (2026-12-26)
  // docs/superpowers/specs/2026-12-26-model7c-dip-design.md. The user: "ขายออก 100% ของไม้ Dip เมื่อเคย armed แล้วและราคา
  // กลับมา <= SMA 200" — so every scan has to know which part of a holding is its dip tranche, and when each stock's last
  // tranche was sold (a new one only after a close above the −35% line since: the user's "ต้องรีเซ็ตก่อน"). They come
  // from Decision Journal's fills (SystemTradingLedger.dipsOf); whoever read the journal last keeps them here, like the
  // skips (the full page · /signals' refreshSkips), for every page's scan.
  //   sdtDips_v1 = { v: 1, open: { TICKER: { shares, since, costThb, held? } }, exits: { TICKER: "YYYY-MM-DD" }, soldOut: { TICKER: "YYYY-MM-DD" } }
  //   final review (2026-12-26): held = the stock's shares the fills hold (C1 — the tranche measured as its share of the
  //   holding) · soldOut = the day each holding was last sold off (I2 — a DIP's run counts from then)
  function isRealDay(s) { return isYmdStr(s) && isFinite(Date.parse(s + "T00:00:00Z")); }
  function isPosNum(v) { return typeof v === "number" && isFinite(v) && v > 0; }
  function isMap(v) { return isObj(v) && !Array.isArray(v); }
  // anything → { open, exits, soldOut } with only what is whole: a ticker read as typed, shares a number above 0, a real
  // date · a cost that is not a number is unknown (null), never 0 · held only when a number above 0 (else left out)
  function cleanDips(raw) {
    var out = { open: {}, exits: {}, soldOut: {} };
    if (!isMap(raw)) return out;
    var open = isMap(raw.open) ? raw.open : {};
    Object.keys(open).forEach(function (k) {
      var tk = parseTicker(k), d = open[k];
      if (!tk || !isMap(d) || !isPosNum(d.shares) || !isRealDay(d.since)) return;
      out.open[tk] = { shares: d.shares, since: d.since, costThb: typeof d.costThb === "number" && isFinite(d.costThb) && d.costThb >= 0 ? d.costThb : null };
      if (isPosNum(d.held)) out.open[tk].held = d.held;
    });
    ["exits", "soldOut"].forEach(function (part) {
      var m = isMap(raw[part]) ? raw[part] : {};
      Object.keys(m).forEach(function (k) { var tk = parseTicker(k); if (tk && isRealDay(m[k])) out[part][tk] = m[k]; });
    });
    return out;
  }
  function readDips() { return cleanDips(readStore(KEYS.dips)); }
  // d = SystemTradingLedger.dipsOf's answer · → true = it changed · not an object, or none kept and none to keep = nothing written
  function keepDips(d) {
    if (!isMap(d)) return false;
    var c = cleanDips(d), ls = local(), text = JSON.stringify({ v: 1, open: c.open, exits: c.exits, soldOut: c.soldOut });
    if (!ls) return false;
    try {
      var was = ls.getItem(KEYS.dips);
      if (was === text || (was == null && !Object.keys(c.open).length && !Object.keys(c.exits).length && !Object.keys(c.soldOut).length)) return false;
      ls.setItem(KEYS.dips, text);
    } catch (e) { return false; }
    return true;
  }
  function ledgerMod() { var l = root && root.SystemTradingLedger; return l && typeof l.dipsOf === "function" ? l : null; }
  // Decision Journal's trades, just read or just changed → the tranches kept · not a list, or no ledger on the page = nothing
  function keepDipsOf(trades) {
    var L = ledgerMod();
    if (!L || !Array.isArray(trades)) return false;
    return keepDips(L.dipsOf(trades));
  }
  // → the engine's input { dips: { TICKER: { weight, since } }, dipExits: { TICKER: date }, soldOut: { TICKER: date } }
  //   o = { held (heldOf), kept (readDips' shape · left out = what this browser kept), series (the scan's), now (the scan's
  //   scanAt), fx (USD/THB), base (what 100% is worth, in baht) }
  //   weight = the tranche's shares × the latest close × USD/THB ÷ base × 100 — in money, not shares: AI Portfolio Manager's
  //   quantity is never updated (system-trading-pm-write.js writes value and price) · no rate or no close = its baht cost ÷
  //   base · never more than the stock weighs · nothing to measure with (no base · no cost and no rate) = the whole holding:
  //   a tranche not yet armed is always the whole holding when the rules were followed (a DIP is bought only on a stock not
  //   held, and nothing is bought while the close stays under SMA 200), so the main rule leaves it alone · only a stock held
  //   carries one (the engine's rule)
  //   final review (C1): the money measure stays first (it sees shares bought outside the fills; the engine's slack takes
  //   its noise) · a tranche that tells its stock's shares (held) fills in where money cannot measure (no rate · no close),
  //   before the cost (which drifts with the price): all of it = the stock's weight exactly · a part = that part of it ·
  //   no weight known for the stock (none typed — the engine only assumes one) and all of it = 100, even with money
  function dipsInput(o) {
    o = isMap(o) ? o : {};
    var kept = isMap(o.kept) ? cleanDips(o.kept) : readDips();
    var held = isMap(o.held) ? o.held : {}, holdings = Array.isArray(held.holdings) ? held.holdings : [], weights = isMap(held.weights) ? held.weights : {};
    var fx = rateOf(o.fx), base = rateOf(o.base), series = isMap(o.series) ? o.series : {}, dips = {}, exits = {}, soldOut = {};
    Object.keys(kept.exits).forEach(function (tk) { exits[tk] = kept.exits[tk]; });
    Object.keys(kept.soldOut).forEach(function (tk) { soldOut[tk] = kept.soldOut[tk]; });
    holdings.forEach(function (tk) {
      var d = kept.open[tk];
      if (!d) return;
      var wv = weights[tk], whole = typeof wv === "number" && isFinite(wv) && wv > 0 && wv <= 100 ? wv : null, w = null;
      var part = isPosNum(d.held) ? Math.min(1, d.shares / d.held) : null, all = part != null && part >= 1 - 1e-9;
      var cs = base != null && fx != null ? engine().cleanSeries(series[tk], o.now) : [], close = cs.length ? cs[cs.length - 1][1] : null;
      if (all && whole == null) w = 100;
      else if (close != null) w = d.shares * close * fx / base * 100;
      else if (all) w = whole;
      else if (part != null && whole != null) w = whole * part;
      else if (base != null && d.costThb != null) w = d.costThb / base * 100;
      if (!(w > 0) || !isFinite(w)) w = whole != null ? whole : 100;
      if (whole != null && w > whole) w = whole;
      dips[tk] = { weight: Math.min(100, w), since: d.since };
    });
    return { dips: dips, dipExits: exits, soldOut: soldOut };
  }
  // the same for a scan of `rec` with what is held (heldOf): measured in AI Portfolio Manager's Portfolio Value when that
  // is the source, else in the capital typed — never a mix of the two (round five) · USD/THB as kept (storedFx)
  function dipsFor(cfg, held, rec, pm) {
    var fx = storedFx(), base = held && held.pm ? (isObj(pm) && isObj(pm.view) ? pm.view.baseValue : null) : isObj(cfg) ? cfg.capitalThb : null;
    return dipsInput({ held: held, series: rec ? rec.series : null, now: rec ? rec.scanAt : null, fx: fx ? fx.thb : null, base: base });
  }

  // the list replaces what was kept — unless that came from a NEWER scan (from = the scannedAt of the scan these were
  // worked out from · none = the oldest): a tab left open on yesterday's scan must not wipe what another tab's Load
  // Latest Data found (independent review, round six) · true = it changed, and "sdt-alerts-changed" was fired once
  // 2026-12-18: two parts, each with its own scan — the stocks' (items · from) and the coins' (crypto = { items, from },
  // kept as cryptoFrom). A part not given (items null · crypto left out) keeps what was kept; each part is refused on its
  // own when what was kept came from a newer scan. A coin's alert in the stocks' part, or a stock's in the coins', is dropped.
  function writeAlerts(items, from, crypto) {
    var kept = readStore(KEYS.alerts), keptList = isObj(kept) && Array.isArray(kept.items) ? kept.items.filter(isAlert) : [];
    var keptFrom = isObj(kept) ? msOf(kept.from) : 0, keptCoins = isObj(kept) ? msOf(kept.cryptoFrom) : 0;
    var stocks = keptList.filter(function (a) { return !isCoinAlert(a); }), coins = keptList.filter(isCoinAlert), at = keptFrom, cat = keptCoins;
    if (items !== null && !(isObj(kept) && keptFrom > msOf(from))) {
      stocks = (Array.isArray(items) ? items : []).filter(function (a) { return isAlert(a) && !isCoinAlert(a); }).map(slim);
      at = msOf(from);
    }
    if (isObj(crypto) && !(keptCoins > msOf(crypto.from))) {
      coins = (Array.isArray(crypto.items) ? crypto.items : []).filter(function (a) { return isAlert(a) && isCoinAlert(a); }).map(slimCoin);
      cat = msOf(crypto.from);
    }
    var list = stocks.concat(coins), doc = { v: 1, items: list, from: at };
    if (cat > 0) doc.cryptoFrom = cat;
    var text = JSON.stringify(doc);
    var ls = local();
    if (!ls) return false;
    try {
      if (ls.getItem(KEYS.alerts) === text) return false;
      ls.setItem(KEYS.alerts, text);
    } catch (e) { return false; }
    try { if (typeof root.dispatchEvent === "function" && typeof root.CustomEvent === "function") root.dispatchEvent(new root.CustomEvent(ALERTS_EVENT, { detail: { count: list.length } })); }
    catch (e) { /* no event: the menu catches up on its next draw */ }
    return true;
  }

  // ---------------------------------------------------------------- Load Latest Data
  // Load Latest Data was pressed at `at` (app-navigation.js keeps the mark) → a scan kept from before it (or none) is out
  // of date: the page scans when it opens. The background scan can die with its page (the user clicks on to another
  // page while it runs) — the mark is what is left of the request.
  function scanDue(scannedAt) {
    var raw = readStore(KEYS.due), at = isObj(raw) ? msOf(raw.at) : 0;
    return at > 0 && at > msOf(scannedAt);
  }
  function clearDue() { var ls = local(); try { if (ls) ls.removeItem(KEYS.due); } catch (e) { /* stays: one more scan */ } }
  // the alerts from a scan and what is held (no money: the background has no capital to size with) — written only when
  // the holdings are the right ones: AI Portfolio Manager's (this read or the last good one) when it is the source. With
  // neither, the hand-typed holdings would drop every SELL of a stock held in PM — the list kept stays (independent
  // review, round six).
  function alertsFrom(cfg, rec, pm) {
    if (!rec) return null;
    if (cfg.source === "pm" && !(isObj(pm) && pm.state === "ok")) return null;
    var ST = engine(), held = heldOf(cfg, pm), dp = dipsFor(cfg, held, rec, pm);
    var res = ST.scan({ series: rec.series, holdings: held.holdings, weights: held.weights, outside: held.outsidePct, capital: null, now: rec.scanAt, watchlist: watchlistOf(cfg),
      dips: dp.dips, dipExits: dp.dipExits, soldOut: dp.soldOut });
    writeAlerts(ST.alertsOf(res), rec.scannedAt);
    return res;
  }
  // The scan the page would run, with nothing drawn: prices and AI Portfolio Manager (when it is the source); the scan
  // and the read are kept for the next visit, the alerts are written. A scan that got no price at all keeps the previous
  // one (its alerts are worked out again with today's holdings) · a read that fails uses the last good one. The rate is
  // fetched for the page (kept) but not waited for: nothing here uses it.
  var bgBusy = null;
  function backgroundScan() {
    if (bgBusy) return bgBusy;
    var cfg = loadConfig(), usePm = cfg.source === "pm";
    loadFx();
    bgBusy = Promise.all([fetchSeries(cfg.tickers), usePm ? readPm() : null]).then(function (got) {
      var rec = got[0], read = got[1];
      // no stock price at all: the scan kept stays — with the coins' part of this one put on it (2026-12-18)
      var keep = rec.ok ? saveScan(rec).then(function () { return rec; })
        : rec.crypto ? keepCrypto(rec.crypto).then(function (kept) { return kept || loadScan(); }) : loadScan();
      var pm = !usePm ? null
        : read && read.state === "ok" ? savePm(read).then(function () { return read; })
          : loadPm().then(function (saved) { return saved ? { state: "ok", view: saved.view, at: saved.at, error: read ? read.error : null } : read; });
      return Promise.all([keep, pm]);
    }).then(function (got) {
      writeCryptoAlerts(got[0]);   // the coins need no holdings: written whatever AI Portfolio Manager says
      return alertsFrom(cfg, got[0], got[1]);
    }).then(function (res) { bgBusy = null; return res; }, function () { bgBusy = null; return null; });
    return bgBusy;
  }
  // AI Portfolio Manager's values moved (holding-revalue.js marked them to the newest close and saved them — it runs
  // 1.5 s after Load Latest Data, so a read made with the scan can be a day behind): read it again and work the alerts
  // out again from the scan kept. No price is fetched. With System Daily Trading open the page does this itself.
  function onRevalued() {
    if (pageScan) return Promise.resolve(null);
    var cfg = loadConfig();
    if (cfg.source !== "pm") return Promise.resolve(null);
    return Promise.resolve(bgBusy).then(null, function () { return null; }).then(function () {
      return loadScan();
    }).then(function (rec) {
      if (!rec) return null;   // nothing scanned yet: nothing to work out
      return readPm().then(function (read) {
        if (!read || read.state !== "ok") return null;   // the alerts kept stay as they were
        return savePm(read).then(function () { return alertsFrom(cfg, rec, read); });
      });
    }).then(null, function () { return null; });
  }
  if (root && typeof root.addEventListener === "function") root.addEventListener("holdings-revalued", function () { return onRevalued(); });
  // System Daily Trading registers its own scan while it is open (it draws what it fetches)
  var pageScan = null;
  function setPageScan(fn) { pageScan = typeof fn === "function" ? fn : null; }
  // app-navigation.js calls this after a full Load Latest Data ("portfolio-data-loaded"), on any page
  function onDataLoaded() {
    if (pageScan) { try { return Promise.resolve(pageScan()); } catch (e) { return Promise.resolve(null); } }
    return backgroundScan();
  }

  var SystemTradingStore = {
    VERSION: VERSION, KEYS: KEYS, ALERTS_EVENT: ALERTS_EVENT, MAX_TICKERS: MAX_TICKERS, NAME_MAX: NAME_MAX,
    get DEFAULT_TICKERS() { return defaultTickers(); },
    parseCapital: parseCapital, parseWeight: parseWeight, parseCap: parseCap, parseTicker: parseTicker,
    cleanConfig: cleanConfig, loadConfig: loadConfig, saveConfig: saveConfig, cleanHoldings: cleanHoldings, toggleHolding: toggleHolding,
    tickersIn: tickersIn, watchlistOf: watchlistOf, GradeOps: GradeOps, TickerOps: TickerOps,
    fetchSeries: fetchSeries, saveScan: saveScan, loadScan: loadScan,
    fetchCrypto: fetchCrypto, keepCrypto: keepCrypto, cryptoResult: cryptoResult, writeCryptoAlerts: writeCryptoAlerts, cryptoNeedsScan: cryptoNeedsScan,
    readPm: readPm, savePm: savePm, loadPm: loadPm, heldOf: heldOf,
    storedFx: storedFx, loadFx: loadFx, scanDue: scanDue, clearDue: clearDue, onRevalued: onRevalued,
    readAlerts: readAlerts, writeAlerts: writeAlerts, alertsInfo: alertsInfo,
    skipsOf: skipsOf, readSkips: readSkips, writeSkips: writeSkips, keepSkipsOf: keepSkipsOf, isSkipped: isSkipped, refreshSkips: refreshSkips,
    readDips: readDips, keepDips: keepDips, keepDipsOf: keepDipsOf, dipsInput: dipsInput, dipsFor: dipsFor,
    copyOf: copyOf, publishConfig: publishConfig, schedulePublish: schedulePublish, readRemoteConfig: readRemoteConfig, keptRemoteConfig: keptRemoteConfig,
    ownConfig: ownConfig, lastCopy: lastCopy, conflictOf: conflictOf, pushMine: pushMine, adoptCopy: adoptCopy,
    latestFinal: latestFinal, needsScan: needsScan,
    backgroundScan: backgroundScan, setPageScan: setPageScan, onDataLoaded: onDataLoaded
  };
  if (typeof window !== "undefined") window.SystemTradingStore = SystemTradingStore;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTradingStore;
})(typeof window !== "undefined" ? window : this);
