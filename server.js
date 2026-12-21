const http = require("http");
const fs = require("fs");
const path = require("path");
const { loadLocalEnv } = require("./local-env");
const { isValidPortfolioData } = require("./lib/portfolio-validation");
const { isValidJournalDoc, JOURNAL_STATE_ID } = require("./lib/journal-validation");
const { isValidPmSettingsDoc, PM_STATE_ID } = require("./lib/pm-settings-validation");
const { isValidSdtSettingsDoc, SDT_STATE_ID } = require("./lib/sdt-settings-validation");
const { isValidSdtPortDoc, SDT_PORT_STATE_ID } = require("./lib/sdt-port-validation");
const { fetchWithTimeout, yahooChartJson } = require("./lib/http");
const marketDataApiHandler = require("./api/price-history");
const backtestApiHandler = require("./api/backtest");
const marketRiskApiHandler = require("./api/market-risk");
const globalLiquidityApiHandler = require("./api/global-liquidity");
const portfolioHoldingsApiHandler = require("./api/portfolio-holdings");
const thaiStockScannerApiHandler = require("./api/thai-stock-scanner");
const catalystScanApiHandler = require("./api/catalyst-scan");
const thaiDrApiHandler = require("./api/thai-dr");
const ohlcApiHandler = require("./api/ohlc");
const bitcoinApiHandler = require("./api/bitcoin");
const fundNavHistoryApiHandler = require("./api/fund-nav/history");
const fundNavRefreshApiHandler = require("./api/fund-nav/refresh");
const debugFundNavApiHandler = require("./api/debug/fund-nav");

loadLocalEnv();

const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = path.join(__dirname, "public");
const LOCAL_DATA_DIR = process.env.LOCAL_DATA_DIR ? path.resolve(process.env.LOCAL_DATA_DIR) : path.join(__dirname, ".local-data");
const LOCAL_PORTFOLIO_FILE = path.join(LOCAL_DATA_DIR, "portfolio.json");
const LOCAL_JOURNAL_FILE = path.join(LOCAL_DATA_DIR, "decision-journal.json");
const LOCAL_PM_SETTINGS_FILE = path.join(LOCAL_DATA_DIR, "pm-settings.json");
const LOCAL_SDT_SETTINGS_FILE = path.join(LOCAL_DATA_DIR, "sdt-settings.json");
const LOCAL_SDT_PORT_FILE = path.join(LOCAL_DATA_DIR, "sdt-port.json");
const LOCAL_AI_UNIVERSE_FILE = path.join(LOCAL_DATA_DIR, "ai-universe.json");
const LOCAL_THAI_NAV_CACHE_FILE = path.join(LOCAL_DATA_DIR, "thai-fund-nav-cache.json");
const LOCAL_MARKET_DATA_CACHE_FILE = path.join(LOCAL_DATA_DIR, "market-data-cache.json");
const ENABLE_LOCAL_FALLBACK = String(process.env.ENABLE_LOCAL_FALLBACK || "").toLowerCase() === "true";
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon"
};
const PORTFOLIO_SCHEMA = process.env.SUPABASE_SCHEMA || "portfolio_dashboard";
const PORTFOLIO_STATE_ID = "main";
const AI_UNIVERSE_STATE_ID = "ai_boom_universe_main";
const THAI_FUND_SYMBOL_ALIASES = {
  "K-GTECHRMF": "K-GTECHRMF",
  KGTECHRMF: "K-GTECHRMF",
  "K-USXNDQRMF": "K-USXNDQRMF",
  KUSXNDQRMF: "K-USXNDQRMF"
};
const THAI_STOCK_SYMBOL_ALIASES = {
  "GULF.BK": "GULF.BK",
  GULFBK: "GULF.BK",
  GULF: "GULF.BK"
};
const THAI_INDEX_SYMBOL_ALIASES = {
  SET: "^SET.BK",
  "SET.BK": "^SET.BK",
  "^SET.BK": "^SET.BK",
  SETINDEX: "^SET.BK",
  SET50: "^SET50.BK",
  "SET50.BK": "^SET50.BK",
  "^SET50.BK": "^SET50.BK",
  SET50INDEX: "^SET50.BK",
  SET100: "^SET100.BK",
  "SET100.BK": "^SET100.BK",
  "^SET100.BK": "^SET100.BK",
  SET100INDEX: "^SET100.BK"
};
const US_INDEX_SYMBOL_ALIASES = {
  SPX: "^GSPC",
  "^GSPC": "^GSPC",
  GSPC: "^GSPC",
  IXIC: "^IXIC",
  "^IXIC": "^IXIC",
  NDX: "^NDX",
  "^NDX": "^NDX"
};
const THAI_FUND_PROVIDER_CONFIG = {
  "K-GTECHRMF": {
    name: "K Global Technology RMF",
    url: "https://www.kasikornasset.com/kasset/en/mutual-fund/fund-template/Pages/K-GTECHRMF.aspx"
  },
  "K-USXNDQRMF": {
    name: "K US Equity NDQ 100 Index RMF",
    url: "https://www.kasikornasset.com/kasset/en/mutual-fund/fund-template/Pages/K-USXNDQRMF.aspx"
  }
};
const THAI_FUND_FALLBACK_NAV = {
  "K-GTECHRMF": { nav: 22.8378, navDate: "2026-05-20" },
  "K-USXNDQRMF": { nav: 14.3474, navDate: "2026-05-21" }
};

function normalizeThaiFundSymbol(raw) {
  const upper = String(raw || "").trim().toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]/g, "");
  return THAI_FUND_SYMBOL_ALIASES[upper] || THAI_FUND_SYMBOL_ALIASES[compact] || "";
}

function parseKAssetDate(rawDate) {
  const text = String(rawDate || "").trim();
  if (!text) return null;
  const parsed = new Date(`${text} UTC`);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);

  const months = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  const match = text.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = months[match[2].toLowerCase()];
  const year = Number(match[3]);
  if (!day || !month || !year) return null;
  return `${year.toString().padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseKAssetNavFromHtml(html, symbol, url) {
  const navDateMatch = html.match(/Data as of\s+([0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4})/i);
  const navValueMatch = html.match(/NAV\s*[\r\n\s]*per unit\s*[\r\n\s]*([0-9][0-9,]*\.[0-9]+)/i);
  if (!navDateMatch || !navValueMatch) {
    throw new Error(`Unable to parse NAV page for ${symbol}`);
  }

  const navDate = parseKAssetDate(navDateMatch[1]);
  const nav = Number(String(navValueMatch[1]).replace(/,/g, ""));
  if (!Number.isFinite(nav)) throw new Error(`Invalid NAV value for ${symbol}`);
  if (!navDate) throw new Error(`Invalid NAV date for ${symbol}`);

  return {
    symbol,
    nav,
    navDate,
    source: `KAsset ${url}`
  };
}

function readThaiFundNavCache() {
  try {
    if (!fs.existsSync(LOCAL_THAI_NAV_CACHE_FILE)) return {};
    const raw = fs.readFileSync(LOCAL_THAI_NAV_CACHE_FILE, "utf8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_error) {
    return {};
  }
}

function writeThaiFundNavCache(cache) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(LOCAL_THAI_NAV_CACHE_FILE, JSON.stringify(cache, null, 2), "utf8");
}

function readLocalMarketDataCache() {
  try {
    if (!fs.existsSync(LOCAL_MARKET_DATA_CACHE_FILE)) return {};
    const raw = fs.readFileSync(LOCAL_MARKET_DATA_CACHE_FILE, "utf8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_error) {
    return {};
  }
}

function writeLocalMarketDataCache(cache) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(LOCAL_MARKET_DATA_CACHE_FILE, JSON.stringify(cache, null, 2), "utf8");
}

function formatIsoDate(date) {
  return `${date.getUTCFullYear().toString().padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function latestBusinessDayIso(baseDate = new Date()) {
  const day = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate()));
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) {
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return formatIsoDate(day);
}

function previousBusinessDayIso(baseDate = new Date()) {
  const day = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - 1);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) {
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return formatIsoDate(day);
}

function shouldSkipThaiNavRefetch(cached) {
  if (!cached?.fetchedAt || !cached?.navDate) return false;
  const now = new Date();
  const fetchedAt = new Date(cached.fetchedAt);
  if (Number.isNaN(fetchedAt.getTime())) return false;

  const fetchedDay = formatIsoDate(fetchedAt);
  const today = formatIsoDate(now);
  if (fetchedDay !== today) return false;

  const latestBiz = latestBusinessDayIso(now);
  const prevBiz = previousBusinessDayIso(now);
  return cached.navDate === today || cached.navDate === latestBiz || cached.navDate === prevBiz;
}

async function fetchThaiFundNavLive(symbol) {
  const config = THAI_FUND_PROVIDER_CONFIG[symbol];
  if (!config) throw new Error(`Unsupported Thai fund symbol: ${symbol}`);

  const response = await fetchWithTimeout(
    config.url,
    {
      headers: {
        accept: "text/html,application/xhtml+xml",
        "user-agent": "portfolio-dashboard/1.0"
      }
    },
    { timeoutMs: 10000, retries: 1 }
  );
  if (!response.ok) {
    throw new Error(`KAsset request failed (${response.status}) for ${symbol}`);
  }
  const html = await response.text();
  const parsed = parseKAssetNavFromHtml(html, symbol, config.url);
  return {
    ...parsed,
    fundName: config.name,
    provider: "KAsset",
    status: "LIVE_NAV",
    fetchedAt: new Date().toISOString()
  };
}

function shapeThaiNavAsHistory(navSnapshot) {
  return {
    symbol: navSnapshot.symbol,
    fundName: navSnapshot.fundName || THAI_FUND_PROVIDER_CONFIG[navSnapshot.symbol]?.name || navSnapshot.symbol,
    assetType: "Thai Mutual Fund",
    source: navSnapshot.source || "KAsset",
    provider: navSnapshot.provider || "KAsset",
    navStatus: navSnapshot.status || "LIVE_NAV",
    sourceType: navSnapshot.status === "CACHED_NAV" ? "SERVER_CACHED_DATA" : navSnapshot.status === "FALLBACK_NAV" ? "FALLBACK_DATA" : "LIVE_MARKET_DATA",
    lastUpdated: navSnapshot.fetchedAt || null,
    dates: navSnapshot.navDate ? [navSnapshot.navDate] : [],
    closes: Number.isFinite(navSnapshot.nav) ? [Number(navSnapshot.nav)] : []
  };
}

async function fetchThaiFundNavSnapshot(rawSymbol, options = {}) {
  const forceRefresh = Boolean(options.forceRefresh);
  const symbol = normalizeThaiFundSymbol(rawSymbol);
  if (!symbol) return null;

  const cache = readThaiFundNavCache();
  const cached = cache[symbol];
  if (!forceRefresh && cached && shouldSkipThaiNavRefetch(cached)) {
    return shapeThaiNavAsHistory(cached);
  }

  try {
    const live = await fetchThaiFundNavLive(symbol);
    cache[symbol] = live;
    writeThaiFundNavCache(cache);
    return shapeThaiNavAsHistory(live);
  } catch (_error) {
    if (cached && Number.isFinite(cached.nav) && cached.navDate) {
      return shapeThaiNavAsHistory({
        ...cached,
        status: "CACHED_NAV",
        source: `${cached.source || "KAsset"} (cached)`
      });
    }

    const fallback = THAI_FUND_FALLBACK_NAV[symbol];
    if (fallback) {
      return shapeThaiNavAsHistory({
        symbol,
        fundName: THAI_FUND_PROVIDER_CONFIG[symbol]?.name || symbol,
        nav: fallback.nav,
        navDate: fallback.navDate,
        provider: "KAsset",
        source: "KAsset (fallback)",
        status: "FALLBACK_NAV",
        fetchedAt: new Date().toISOString()
      });
    }
    throw new Error(`Unable to load Thai NAV for ${symbol}`);
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

// Collects the raw Buffer chunks and decodes UTF-8 once at the end: decoding
// per chunk turned a Thai character split across two socket chunks into U+FFFD
// (review-1 #3). Transport cap is 1,000,000 bytes; past it the rest of the body
// is drained but not kept, and `end` rejects with a 413 error so the client
// gets a JSON answer instead of a connection reset (review-1 #14). The Decision
// Journal's own cap (lib/journal-validation JOURNAL_MAX_BYTES, 900,000 bytes)
// is below this one, so an oversize journal normally gets the validator's 400.
// Errors carry `statusCode` (413 too large, 400 bad JSON) for the caller.
const REQUEST_BODY_MAX_BYTES = 1_000_000;

function requestBodyError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function getRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      bytes += buffer.length;
      if (bytes > REQUEST_BODY_MAX_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(requestBodyError("Request body is too large.", 413));
        return;
      }
      const body = Buffer.concat(chunks).toString("utf8");
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(requestBodyError("Invalid JSON body.", 400));
      }
    });
    req.on("error", reject);
  });
}

async function invokeApiHandler(handler, req, res, requestUrl) {
  try {
    req.query = Object.fromEntries(requestUrl.searchParams.entries());
    if (req.method !== "GET" && req.method !== "HEAD") {
      req.body = await getRequestBody(req);
    }
    await handler(req, res);
  } catch (error) {
    sendJson(res, 500, { error: String(error.message || error) });
  }
}

function portfolioHeaders(extra = {}) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return {
    apikey: serviceKey,
    authorization: `Bearer ${serviceKey}`,
    "content-type": "application/json",
    "accept-profile": PORTFOLIO_SCHEMA,
    "content-profile": PORTFOLIO_SCHEMA,
    ...extra
  };
}

function getSupabaseUrl() {
  return String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
}

function isPortfolioPasswordValid(req) {
  const expected = process.env.APP_PASSWORD;
  const provided = req.headers["x-portfolio-password"];
  return Boolean(expected && provided && provided === expected);
}

function hasSupabaseConfig() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.APP_PASSWORD);
}

function hasSupabaseCoreConfig() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function readLocalPortfolioData() {
  try {
    if (!fs.existsSync(LOCAL_PORTFOLIO_FILE)) return null;
    const raw = fs.readFileSync(LOCAL_PORTFOLIO_FILE, "utf8");
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return parsed?.data ?? null;
  } catch (error) {
    return null;
  }
}

function writeLocalPortfolioData(data) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(
    LOCAL_PORTFOLIO_FILE,
    JSON.stringify({ data, updatedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

// Decision Journal local-fallback store (?doc=journal): same shape as the
// portfolio file but kept in its own file so the two docs never overwrite
// each other.
function readLocalJournalData() {
  try {
    if (!fs.existsSync(LOCAL_JOURNAL_FILE)) return null;
    const raw = fs.readFileSync(LOCAL_JOURNAL_FILE, "utf8");
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return parsed?.data ?? null;
  } catch (error) {
    return null;
  }
}

function writeLocalJournalData(data) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(
    LOCAL_JOURNAL_FILE,
    JSON.stringify({ data, updatedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

// AI Portfolio Manager settings local-fallback store (?doc=pm): same shape,
// own file, so it never overwrites the portfolio or the journal file.
// Only a missing file means "no doc yet" (null). A file that exists but can
// not be read or parsed throws → handlePortfolio answers 500, so the page
// never takes it for an empty server and migrates over it.
function readLocalPmSettingsData() {
  if (!fs.existsSync(LOCAL_PM_SETTINGS_FILE)) return null;
  const raw = fs.readFileSync(LOCAL_PM_SETTINGS_FILE, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error("Local PM settings file is unreadable.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Object.prototype.hasOwnProperty.call(parsed, "data")) {
    throw new Error("Local PM settings file is malformed.");
  }
  return parsed.data ?? null;
}

function writeLocalPmSettingsData(data) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(
    LOCAL_PM_SETTINGS_FILE,
    JSON.stringify({ data, updatedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

// System Daily Trading settings copy local-fallback store (?doc=sdt, 2026-12-17): own file, same rules as the PM one —
// only a missing file means "no copy yet" (null); a file that exists but can not be read or parsed throws (500), so the
// page never takes it for an empty server and sends over it.
function readLocalSdtSettingsData() {
  if (!fs.existsSync(LOCAL_SDT_SETTINGS_FILE)) return null;
  const raw = fs.readFileSync(LOCAL_SDT_SETTINGS_FILE, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error("Local System Daily Trading settings file is unreadable.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Object.prototype.hasOwnProperty.call(parsed, "data")) {
    throw new Error("Local System Daily Trading settings file is malformed.");
  }
  return parsed.data ?? null;
}

function writeLocalSdtSettingsData(data) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(
    LOCAL_SDT_SETTINGS_FILE,
    JSON.stringify({ data, updatedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

// System Daily Trading comparison local-fallback store (?doc=sdtport, 2026-12-19): the real portfolio vs the system's
// own — own file, same rules as the settings copy: only a missing file means "no doc yet" (null); a file that exists
// but can not be read or parsed throws (500), so the page never takes it for an empty server and writes over the book.
function readLocalSdtPortData() {
  if (!fs.existsSync(LOCAL_SDT_PORT_FILE)) return null;
  const raw = fs.readFileSync(LOCAL_SDT_PORT_FILE, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error("Local System Daily Trading comparison file is unreadable.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Object.prototype.hasOwnProperty.call(parsed, "data")) {
    throw new Error("Local System Daily Trading comparison file is malformed.");
  }
  return parsed.data ?? null;
}

function writeLocalSdtPortData(data) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(
    LOCAL_SDT_PORT_FILE,
    JSON.stringify({ data, updatedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

function sanitizeAiUniverseState(data) {
  const safe = data && typeof data === "object" ? data : {};
  const seen = new Set();
  const userAssets = (Array.isArray(safe.userAssets) ? safe.userAssets : []).filter((asset) => {
    const key = canonicalAiUniverseSymbol(asset?.ticker);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    asset.ticker = key;
    return true;
  });
  return {
    userAssets,
    removedIds: Array.isArray(safe.removedIds) ? safe.removedIds : []
  };
}

function canonicalAiUniverseSymbol(rawTicker) {
  const normalized = String(rawTicker || "").trim().toUpperCase().replace(/[^A-Z0-9.^-]/g, "");
  const compact = normalized.replace(/[^A-Z0-9]/g, "");
  return (
    THAI_INDEX_SYMBOL_ALIASES[normalized] ||
    THAI_INDEX_SYMBOL_ALIASES[compact] ||
    US_INDEX_SYMBOL_ALIASES[normalized] ||
    US_INDEX_SYMBOL_ALIASES[compact] ||
    THAI_FUND_SYMBOL_ALIASES[normalized] ||
    THAI_FUND_SYMBOL_ALIASES[compact] ||
    THAI_STOCK_SYMBOL_ALIASES[normalized] ||
    THAI_STOCK_SYMBOL_ALIASES[compact] ||
    normalized
  );
}

function readLocalAiUniverseState() {
  try {
    if (!fs.existsSync(LOCAL_AI_UNIVERSE_FILE)) return sanitizeAiUniverseState(null);
    const raw = fs.readFileSync(LOCAL_AI_UNIVERSE_FILE, "utf8");
    if (!raw.trim()) return sanitizeAiUniverseState(null);
    const parsed = JSON.parse(raw);
    return sanitizeAiUniverseState(parsed?.data);
  } catch (_error) {
    return sanitizeAiUniverseState(null);
  }
}

function writeLocalAiUniverseState(data) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(
    LOCAL_AI_UNIVERSE_FILE,
    JSON.stringify({ data: sanitizeAiUniverseState(data), updatedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

async function handleAiUniverse(req, res) {
  const useSupabase = hasSupabaseCoreConfig();

  try {
    if (!useSupabase) {
      if (req.method === "GET") {
        sendJson(res, 200, { data: readLocalAiUniverseState(), mode: "local-fallback" });
        return;
      }

      if (req.method === "PUT") {
        const body = await getRequestBody(req);
        writeLocalAiUniverseState(body?.data ?? null);
        sendJson(res, 200, { ok: true, mode: "local-fallback" });
        return;
      }

      sendJson(res, 405, { error: "Method not allowed." });
      return;
    }

    if (!isPortfolioPasswordValid(req)) {
      sendJson(res, 401, { error: "Unauthorized: missing or incorrect password." });
      return;
    }

    if (req.method === "GET") {
      const endpoint = `${getSupabaseUrl()}/rest/v1/app_state?id=eq.${AI_UNIVERSE_STATE_ID}&select=data`;
      const response = await fetch(endpoint, { headers: portfolioHeaders() });
      if (!response.ok) throw new Error(await response.text());
      const rows = await response.json();
      sendJson(res, 200, { data: sanitizeAiUniverseState(rows[0]?.data), mode: "supabase" });
      return;
    }

    if (req.method === "PUT") {
      const body = await getRequestBody(req);
      const endpoint = `${getSupabaseUrl()}/rest/v1/app_state`;
      const payload = sanitizeAiUniverseState(body?.data);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: portfolioHeaders({ prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify([{ id: AI_UNIVERSE_STATE_ID, data: payload, updated_at: new Date().toISOString() }])
      });
      if (!response.ok) throw new Error(await response.text());
      sendJson(res, 200, { ok: true, mode: "supabase" });
      return;
    }

    sendJson(res, 405, { error: "Method not allowed." });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

async function handlePortfolio(req, res) {
  const useSupabase = hasSupabaseConfig();

  try {
    // Mirrors api/portfolio.js (spec §6): `?doc=journal` addresses the Decision
    // Journal, `?doc=pm` the AI Portfolio Manager settings, `?doc=sdt` the System Daily Trading settings copy and `?doc=sdtport` its
    // real-vs-system comparison (each its own
    // app_state row / local file and validator); no `doc` is the portfolio blob
    // with unchanged behaviour; any other value is rejected before any I/O.
    // Keep this switch in sync with api/portfolio.js.
    const doc = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).searchParams.get("doc");
    const unknownDoc = Boolean(doc) && doc !== "journal" && doc !== "pm" && doc !== "sdt" && doc !== "sdtport";
    const PM_REJECT = "Refusing to save: PM settings are malformed.";
    const SDT_REJECT = "Refusing to save: System Daily Trading settings are malformed.";
    const PORT_REJECT = "Refusing to save: System Daily Trading comparison is malformed.";

    if (!useSupabase && ENABLE_LOCAL_FALLBACK) {
      if (unknownDoc) {
        sendJson(res, 400, { error: "Unknown doc." });
        return;
      }

      if (req.method === "GET") {
        const data = doc === "journal" ? readLocalJournalData() : doc === "pm" ? readLocalPmSettingsData() : doc === "sdt" ? readLocalSdtSettingsData() : doc === "sdtport" ? readLocalSdtPortData() : readLocalPortfolioData();
        sendJson(res, 200, { data, mode: "local-fallback" });
        return;
      }

      if (req.method === "PUT") {
        const body = await getRequestBody(req);
        if (doc === "journal") {
          if (!isValidJournalDoc(body?.data)) {
            sendJson(res, 400, { error: "Refusing to save: journal data is malformed." });
            return;
          }
          writeLocalJournalData(body.data);
        } else if (doc === "pm") {
          if (!isValidPmSettingsDoc(body?.data)) {
            sendJson(res, 400, { error: PM_REJECT });
            return;
          }
          writeLocalPmSettingsData(body.data);
        } else if (doc === "sdt") {
          if (!isValidSdtSettingsDoc(body?.data)) {
            sendJson(res, 400, { error: SDT_REJECT });
            return;
          }
          writeLocalSdtSettingsData(body.data);
        } else if (doc === "sdtport") {
          if (!isValidSdtPortDoc(body?.data)) {
            sendJson(res, 400, { error: PORT_REJECT });
            return;
          }
          writeLocalSdtPortData(body.data);
        } else {
          if (!isValidPortfolioData(body?.data)) {
            sendJson(res, 400, { error: "Refusing to save: portfolio data is empty or malformed." });
            return;
          }
          writeLocalPortfolioData(body?.data ?? null);
        }
        sendJson(res, 200, { ok: true, mode: "local-fallback" });
        return;
      }

      sendJson(res, 405, { error: "Method not allowed." });
      return;
    }

    if (!useSupabase) {
      sendJson(res, 500, {
        error:
          "Supabase mode is required on local. Please set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and APP_PASSWORD in .env."
      });
      return;
    }

    if (!isPortfolioPasswordValid(req)) {
      sendJson(res, 401, { error: "Password is incorrect." });
      return;
    }

    // Auth precedes doc parsing, same as api/portfolio.js.
    if (unknownDoc) {
      sendJson(res, 400, { error: "Unknown doc." });
      return;
    }

    const stateId = doc === "journal" ? JOURNAL_STATE_ID : doc === "pm" ? PM_STATE_ID : doc === "sdt" ? SDT_STATE_ID : doc === "sdtport" ? SDT_PORT_STATE_ID : PORTFOLIO_STATE_ID;

    if (req.method === "GET") {
      const endpoint = `${getSupabaseUrl()}/rest/v1/app_state?id=eq.${stateId}&select=data`;
      const response = await fetch(endpoint, { headers: portfolioHeaders() });
      if (!response.ok) throw new Error(await response.text());
      const rows = await response.json();
      sendJson(res, 200, { data: rows[0]?.data || null });
      return;
    }

    if (req.method === "PUT") {
      const body = await getRequestBody(req);
      if (doc === "journal") {
        if (!isValidJournalDoc(body?.data)) {
          sendJson(res, 400, { error: "Refusing to save: journal data is malformed." });
          return;
        }
      } else if (doc === "pm") {
        if (!isValidPmSettingsDoc(body?.data)) {
          sendJson(res, 400, { error: PM_REJECT });
          return;
        }
      } else if (doc === "sdt") {
        if (!isValidSdtSettingsDoc(body?.data)) {
          sendJson(res, 400, { error: SDT_REJECT });
          return;
        }
      } else if (doc === "sdtport") {
        if (!isValidSdtPortDoc(body?.data)) {
          sendJson(res, 400, { error: PORT_REJECT });
          return;
        }
      } else if (!isValidPortfolioData(body?.data)) {
        sendJson(res, 400, { error: "Refusing to save: portfolio data is empty or malformed." });
        return;
      }
      const endpoint = `${getSupabaseUrl()}/rest/v1/app_state`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: portfolioHeaders({ prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify([{ id: stateId, data: body?.data, updated_at: new Date().toISOString() }])
      });
      if (!response.ok) throw new Error(await response.text());
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 405, { error: "Method not allowed." });
  } catch (error) {
    // getRequestBody errors carry 413 (too large) / 400 (bad JSON).
    sendJson(res, error.statusCode || 500, { error: error.message });
  }
}

function sendFile(res, filePath) {
  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendJson(res, error.code === "ENOENT" ? 404 : 500, {
        error: error.code === "ENOENT" ? "Not found" : "Unable to read file"
      });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "content-type": MIME_TYPES[ext] || "application/octet-stream",
      "cache-control": "no-cache"
    });
    res.end(content);
  });
}

function emptyQuote(symbol) {
  return {
    symbol,
    shortName: symbol,
    exchange: "",
    currency: "USD",
    marketPrice: null,
    previousClose: null,
    change: null,
    changePercent: null,
    marketState: "UNKNOWN",
    fetchedAt: new Date().toISOString()
  };
}

async function fetchQuote(symbol) {
  const payload = await yahooChartJson(
    `/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`,
    { timeoutMs: 6000 }
  );
  const result = payload.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta) return emptyQuote(symbol);

  const closes = result.indicators?.quote?.[0]?.close || [];
  const latestClose = [...closes].reverse().find((value) => Number.isFinite(value));
  const marketPrice = Number.isFinite(meta.regularMarketPrice)
    ? meta.regularMarketPrice
    : latestClose ?? null;
  const previousClose = Number.isFinite(meta.previousClose)
    ? meta.previousClose
    : Number.isFinite(meta.chartPreviousClose)
      ? meta.chartPreviousClose
      : null;
  const change =
    Number.isFinite(marketPrice) && Number.isFinite(previousClose)
      ? marketPrice - previousClose
      : null;
  const changePercent =
    Number.isFinite(change) && previousClose > 0 ? (change / previousClose) * 100 : null;

  return {
    symbol: meta.symbol || symbol,
    shortName: meta.shortName || meta.longName || meta.symbol || symbol,
    exchange: meta.fullExchangeName || meta.exchangeName || "",
    currency: meta.currency || "USD",
    marketPrice,
    previousClose,
    change,
    changePercent,
    marketState: meta.marketState || "",
    fetchedAt: new Date().toISOString()
  };
}

function sortAndNormalizeRows(rows) {
  if (!Array.isArray(rows)) return [];
  const map = new Map();
  for (const row of rows) {
    const date = String(row?.date || "");
    const close = Number(row?.close);
    if (!date || !Number.isFinite(close)) continue;
    map.set(date, { date, close });
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function mergeHistoricalRows(existingRows, incomingRows) {
  const merged = new Map();
  for (const row of sortAndNormalizeRows(existingRows)) {
    merged.set(row.date, row);
  }
  for (const row of sortAndNormalizeRows(incomingRows)) {
    merged.set(row.date, row);
  }
  return [...merged.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

async function fetchDailyHistoryByRange(symbol, range) {
  const payload = await yahooChartJson(
    `/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=${range}&includePrePost=false`,
    { timeoutMs: 6000 }
  );
  const result = payload.chart?.result?.[0];
  const timestamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const closes = result?.indicators?.quote?.[0]?.close || [];
  const gmtoffset = Number(result?.meta?.gmtoffset) || 0;
  const rows = [];
  for (let index = 0; index < Math.min(timestamps.length, closes.length); index += 1) {
    const close = closes[index];
    const unix = timestamps[index];
    if (!Number.isFinite(close) || !Number.isFinite(unix)) continue;
    rows.push({
      date: new Date((unix + gmtoffset) * 1000).toISOString().slice(0, 10),
      close: Number(close)
    });
  }
  return sortAndNormalizeRows(rows);
}

async function fetchDailyHistory(symbol) {
  const ranges = ["2y", "5y", "10y", "max"];
  let bestRows = [];
  let bestRange = ranges[0];
  let lastError = null;

  for (const range of ranges) {
    try {
      const rows = await fetchDailyHistoryByRange(symbol, range);
      if (rows.length > bestRows.length) {
        bestRows = rows;
        bestRange = range;
      }
      if (rows.length >= 220) break;
    } catch (error) {
      lastError = error;
    }
  }

  if (!bestRows.length && lastError) throw lastError;
  return {
    rows: bestRows,
    range: bestRange,
    isSparse: bestRows.length <= 1
  };
}

function shapeMarketRows(symbol, rows, sourceType, sourceText, fetchedAt, extra = {}) {
  return {
    symbol,
    assetType: "Market",
    source: sourceText,
    provider: "Yahoo",
    navStatus: "LIVE_MARKET",
    sourceType,
    lastUpdated: fetchedAt || null,
    dates: rows.map((row) => row.date),
    closes: rows.map((row) => row.close),
    volumes: rows.map((row) => {
      const v = Number(row && row.volume);
      return Number.isFinite(v) && v > 0 ? v : null;
    }),
    historicalSourceLimited: Boolean(extra.historicalSourceLimited),
    latestLiveRows: Number.isFinite(extra.latestLiveRows) ? Number(extra.latestLiveRows) : null,
    sourceRange: extra.sourceRange || null
  };
}

async function fetchMarketHistoryWithServerCache(symbol) {
  const cache = readLocalMarketDataCache();
  try {
    const liveResult = await fetchDailyHistory(symbol);
    const liveRows = liveResult.rows;
    const now = new Date().toISOString();
    const cachedRows = Array.isArray(cache?.[symbol]?.rows) ? cache[symbol].rows : [];
    const mergedRows = mergeHistoricalRows(cachedRows, liveRows);
    const hasMergedHistory = mergedRows.length > liveRows.length;
    cache[symbol] = {
      symbol,
      rows: mergedRows,
      latestLiveRows: liveRows.length,
      sourceRange: liveResult.range || "2y",
      historicalSourceLimited: Boolean(liveResult.isSparse && mergedRows.length < 26),
      fetchedAt: now
    };
    writeLocalMarketDataCache(cache);
    return shapeMarketRows(
      symbol,
      mergedRows,
      hasMergedHistory ? "SERVER_CACHED_DATA" : "LIVE_MARKET_DATA",
      hasMergedHistory ? "Yahoo latest + server historical cache" : "Yahoo Finance",
      now,
      {
        historicalSourceLimited: Boolean(liveResult.isSparse && mergedRows.length < 26),
        latestLiveRows: liveRows.length,
        sourceRange: liveResult.range || "2y"
      }
    );
  } catch (error) {
    const cached = cache[symbol];
    if (cached?.rows && Array.isArray(cached.rows) && cached.rows.length) {
      return shapeMarketRows(
        symbol,
        cached.rows,
        "SERVER_CACHED_DATA",
        "Server cached data",
        cached.fetchedAt || null,
        {
          historicalSourceLimited: Boolean(cached.historicalSourceLimited),
          latestLiveRows: Number.isFinite(cached.latestLiveRows) ? cached.latestLiveRows : null,
          sourceRange: cached.sourceRange || null
        }
      );
    }
    throw error;
  }
}

async function handleQuotes(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const symbols = (url.searchParams.get("symbols") || "")
    .split(",")
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 50);

  if (!symbols.length) {
    sendJson(res, 400, { error: "Please provide at least one symbol." });
    return;
  }

  const settled = await Promise.allSettled(symbols.map(fetchQuote));
  const quotes = settled.map((result, index) =>
    result.status === "fulfilled" ? result.value : emptyQuote(symbols[index])
  );
  sendJson(res, 200, { quotes });
}

async function handlePriceHistory(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const symbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();
  const forceRefresh = String(url.searchParams.get("refresh") || "") === "1";
  if (!symbol) {
    sendJson(res, 400, { error: "Please provide symbol." });
    return;
  }

  try {
    const thaiNav = await fetchThaiFundNavSnapshot(symbol, { forceRefresh });
    if (thaiNav) {
      sendJson(res, 200, thaiNav);
      return;
    }
    const marketData = await fetchMarketHistoryWithServerCache(symbol);
    sendJson(res, 200, marketData);
  } catch (error) {
    sendJson(res, 502, { error: "Unable to fetch daily price history." });
  }
}

async function handleDebugMarketData(_req, res) {
  const runtime = {
    node: process.version,
    platform: process.platform,
    env: process.env.VERCEL ? "vercel" : "local-node"
  };
  const env = {
    hasSupabaseUrl: Boolean(process.env.SUPABASE_URL),
    hasSupabaseServiceRoleKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    hasSupabaseSchema: Boolean(process.env.SUPABASE_SCHEMA)
  };

  let providerTest = { ok: false, error: "not-run" };
  try {
    const nvda = await fetchDailyHistory("NVDA");
    const set50 = await fetchDailyHistory("^SET50.BK");
    providerTest = {
      ok: true,
      nvdaRows: nvda.rows.length,
      nvdaLatestDate: nvda.rows.length ? nvda.rows[nvda.rows.length - 1].date : null,
      set50Rows: set50.rows.length,
      set50LatestDate: set50.rows.length ? set50.rows[set50.rows.length - 1].date : null,
      set50SourceRange: set50.range,
      set50Sparse: set50.isSparse
    };
  } catch (error) {
    providerTest = {
      ok: false,
      error: String(error.message || error)
    };
  }

  const cache = readLocalMarketDataCache();
  const cacheKeys = Object.keys(cache || {});
  const cacheTimestamp = cache?.["^SET50.BK"]?.fetchedAt || cache?.NVDA?.fetchedAt || null;
  const set50CacheRows = Array.isArray(cache?.["^SET50.BK"]?.rows) ? cache["^SET50.BK"].rows.length : 0;
  const set50HistoricalSourceLimited = Boolean(cache?.["^SET50.BK"]?.historicalSourceLimited);
  sendJson(res, 200, {
    runtime,
    marketDataProvider: "Yahoo Finance (+ KAsset for Thai mutual funds via /api/market-data)",
    env,
    providerTest,
    serverCache: {
      exists: cacheKeys.length > 0,
      keys: cacheKeys.slice(0, 20),
      cacheTimestamp,
      set50CacheRows,
      set50HistoricalSourceLimited
    }
  });
}

const server = http.createServer((req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);

  if (requestUrl.pathname === "/api/quotes") {
    handleQuotes(req, res);
    return;
  }

  if (requestUrl.pathname === "/api/price-history") {
    invokeApiHandler(marketDataApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/market-data") {
    invokeApiHandler(marketDataApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/fund-nav/history") {
    invokeApiHandler(fundNavHistoryApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/fund-nav/refresh") {
    invokeApiHandler(fundNavRefreshApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/debug/fund-nav") {
    invokeApiHandler(debugFundNavApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/debug/market-data") {
    handleDebugMarketData(req, res);
    return;
  }

  if (requestUrl.pathname === "/api/backtest") {
    invokeApiHandler(backtestApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/global-liquidity") {
    invokeApiHandler(globalLiquidityApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/market-risk") {
    invokeApiHandler(marketRiskApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/portfolio-holdings") {
    invokeApiHandler(portfolioHoldingsApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/thai-stock-scanner") {
    invokeApiHandler(thaiStockScannerApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/catalyst-scan") {
    invokeApiHandler(catalystScanApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/thai-dr") {
    invokeApiHandler(thaiDrApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/ohlc") {
    invokeApiHandler(ohlcApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/bitcoin") {
    invokeApiHandler(bitcoinApiHandler, req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/portfolio") {
    handlePortfolio(req, res);
    return;
  }

  if (requestUrl.pathname === "/api/ai-universe") {
    handleAiUniverse(req, res);
    return;
  }

  // Asset 360 per-ticker detail page — /asset/:symbol serves a single page
  // that reads the symbol from the URL on the client.
  if (requestUrl.pathname.startsWith("/asset/") || requestUrl.pathname === "/asset") {
    sendFile(res, path.join(PUBLIC_DIR, "asset.html"));
    return;
  }

  // Legacy portfolio pages were consolidated into /portfolio (Portfolio Position).
  // Old bookmarks and hardcoded in-page links keep working via redirect.
  if (["/portfolio-status", "/portfolio-holdings", "/exposure-map"].includes(requestUrl.pathname)) {
    res.writeHead(302, { Location: "/portfolio" });
    res.end();
    return;
  }

  // AI Boom Universe + Watchlist merged into the Action Center (one focus list);
  // Technical Signals + สัญญาณเด่นวันนี้ + Thai Stock Scanner merged into /scanner.
  if (["/ai-boom-universe", "/watchlist"].includes(requestUrl.pathname)) {
    res.writeHead(302, { Location: "/action-center" });
    res.end();
    return;
  }
  if (["/technical-signals", "/signal-hot", "/thai-stock-scanner"].includes(requestUrl.pathname)) {
    res.writeHead(302, { Location: "/scanner" });
    res.end();
    return;
  }

  const safePath = decodeURIComponent(requestUrl.pathname)
    .replace(/^\/+/, "")
    .replace(/\.\.(\/|\\)/g, "");
  const requestedPath = safePath || "index.html";
  const hasExtension = Boolean(path.extname(requestedPath));
  const filePath = path.join(PUBLIC_DIR, requestedPath);
  const cleanUrlFallbackPath = hasExtension ? "" : path.join(PUBLIC_DIR, `${requestedPath}.html`);
  const resolvedPath = path.resolve(filePath);
  const resolvedCleanUrlFallbackPath = cleanUrlFallbackPath ? path.resolve(cleanUrlFallbackPath) : "";

  if (!resolvedPath.startsWith(path.resolve(PUBLIC_DIR))) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  if (resolvedCleanUrlFallbackPath && !resolvedCleanUrlFallbackPath.startsWith(path.resolve(PUBLIC_DIR))) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  fs.stat(resolvedPath, (error, stats) => {
    if (!error && stats.isDirectory()) {
      sendFile(res, path.join(resolvedPath, "index.html"));
      return;
    }

    if (error && resolvedCleanUrlFallbackPath) {
      fs.stat(resolvedCleanUrlFallbackPath, (fallbackError, fallbackStats) => {
        if (!fallbackError && fallbackStats.isFile()) {
          sendFile(res, resolvedCleanUrlFallbackPath);
          return;
        }
        sendFile(res, resolvedPath);
      });
      return;
    }

    sendFile(res, resolvedPath);
  });
});

// Listen only when run directly (`node server.js`). A `require("./server.js")`
// (scripts/server-portfolio-test.js) gets the handlers without opening a port.
if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Investment dashboard running at http://localhost:${PORT}`);
  });
}

module.exports = { handlePortfolio, getRequestBody, server };
