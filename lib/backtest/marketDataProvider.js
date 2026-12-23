"use strict";

const fs = require("fs");
const path = require("path");
const { yahooChartJson } = require("../http");

const LOCAL_DATA_DIR = process.env.VERCEL
  ? path.join("/tmp", "portfolio-dashboard")
  : path.join(__dirname, "..", "..", ".local-data");
const CACHE_FILE = path.join(LOCAL_DATA_DIR, "backtest-market-data-cache.json");

const SYMBOL_ALIASES = {
  BTC: "BTC-USD",
  BTCUSD: "BTC-USD",
  "BTC-USD": "BTC-USD",
  SPY: "SPY",
  QQQ: "QQQ",
  QQQM: "QQQM",
  AAPL: "AAPL",
  MSFT: "MSFT",
  NVDA: "NVDA",
  GOOGL: "GOOGL",
  GOOG: "GOOG",
  META: "META",
  AMZN: "AMZN",
  TSLA: "TSLA",
  AVGO: "AVGO",
  AMD: "AMD"
};

const DISPLAY_SYMBOLS = {
  "BTC-USD": "BTCUSD"
};

function normalizeBacktestSymbol(rawSymbol) {
  const normalized = String(rawSymbol || "").trim().toUpperCase().replace(/[^A-Z0-9.^-]/g, "");
  return SYMBOL_ALIASES[normalized] || normalized;
}

function displaySymbolForProvider(providerSymbol) {
  return DISPLAY_SYMBOLS[providerSymbol] || providerSymbol;
}

function readCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return {};
    const raw = fs.readFileSync(CACHE_FILE, "utf8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_error) {
    return {};
  }
}

function writeCache(cache) {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), "utf8");
}

function unixFromDate(date, fallback) {
  if (!date) return fallback;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return Math.floor(parsed.getTime() / 1000);
}

function toIsoDate(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

function normalizeBars(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const date = String(row?.date || "");
    const open = Number(row?.open);
    const high = Number(row?.high);
    const low = Number(row?.low);
    const close = Number(row?.close);
    const volume = Number(row?.volume || 0);
    if (!date || ![open, high, low, close].every(Number.isFinite)) continue;
    map.set(date, { date, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function mergeBars(existingRows, incomingRows) {
  return normalizeBars([...(existingRows || []), ...(incomingRows || [])]);
}

const DAY_SECONDS = 86_400;
// A closing print can land a little outside the high / low Yahoo holds for the bar so far. A price further off than
// this is not that bar's price at all (e.g. history already split-adjusted while the quote is not).
const CLOSE_RANGE_SLACK = 0.05;

// Yahoo often sends the latest finished session with open / high / low / volume but `close: null` for hours after
// the bell (seen 2026-12-16 06:22 UTC: every US ticker's 15 Dec bar), while the same answer's quote already holds
// that session's last regular price. The quote stands in for the close only when ALL are true:
//   · it is stamped on the bar's own exchange day (not an older quote, not the next session's price)
//   · it is stamped at or after that session's end — a closing print (New York: the closing cross at the bell ·
//     Bangkok: the closing auction a few minutes after it), never a mid-session or pre-auction price. For a bar
//     older than Yahoo's "current trading period" the session's end is the same clock time on the bar's own day.
//   · it is a price that bar could have had (within CLOSE_RANGE_SLACK of its high–low)
// Anything else → null, and the bar stays out as before. A session still open never gets a close this way, and a
// market whose session runs midnight to midnight (BTC-USD) never does. No clock is needed: a quote stamped after
// the session's end says by itself that the session is over.
function sessionCloseFromQuote(meta, barTimestamp, high, low) {
  const price = meta.regularMarketPrice;
  const quoteAt = meta.regularMarketTime;
  const start = meta.currentTradingPeriod?.regular?.start;
  const end = meta.currentTradingPeriod?.regular?.end;
  if (![price, quoteAt, start, end].every(Number.isFinite)) return null;
  const offset = Number(meta.gmtoffset) || 0;
  const dayOf = (seconds) => Math.floor((seconds + offset) / DAY_SECONDS);
  const barDay = dayOf(barTimestamp);
  if (dayOf(quoteAt) !== barDay) return null;
  const daysOn = dayOf(start) - barDay; // how many days Yahoo's current session is past the bar's
  if (daysOn < 0) return null;
  if (quoteAt < end - daysOn * DAY_SECONDS) return null;
  if (price > high * (1 + CLOSE_RANGE_SLACK) || price < low * (1 - CLOSE_RANGE_SLACK)) return null;
  return price;
}

// A market whose "regular" session runs the whole day (BTC-USD / ETH-USD: 00:00 → 23:59 UTC) never closes, so day
// D+1 opens at day D's close (one year of BTC/ETH on Yahoo: the two differ by at most 0.04%, checked 2026-12-18).
const ALL_DAY_SESSION_SECONDS = 86_340;
function isAllDaySession(meta) {
  const start = meta?.currentTradingPeriod?.regular?.start;
  const end = meta?.currentTradingPeriod?.regular?.end;
  return Number.isFinite(start) && Number.isFinite(end) && end - start >= ALL_DAY_SESSION_SECONDS;
}

// Yahoo answered BTC-USD / ETH-USD on 2026-12-18 with the 17 Dec bar's close null, and the quote can never vouch for a
// day of a market that never closes (sessionCloseFromQuote). For such a market the next bar's open stands in — only
// when that bar is exactly one day on and its open is a price this bar could have closed at. Anything else → null.
function allDayCloseFromNextOpen(meta, timestamps, quote, index, high, low) {
  if (!isAllDaySession(meta)) return null;
  if (timestamps[index + 1] - timestamps[index] !== DAY_SECONDS) return null;
  const next = quote.open?.[index + 1];
  if (!Number.isFinite(next) || next <= 0) return null;
  if (next > high * (1 + CLOSE_RANGE_SLACK) || next < low * (1 - CLOSE_RANGE_SLACK)) return null;
  return next;
}

// One Yahoo chart result (interval=1d) → daily bars, dated by the exchange's own day.
// Only a bar of the quote's own day can take its close from the quote — the latest finished session, whether it is
// the last entry or has an empty bar for the next session behind it. A hole on any other day stays a hole — except in
// a market open around the clock, where the next day's open is the close (allDayCloseFromNextOpen).
function barsFromYahooChart(result) {
  return readYahooChart(result).rows;
}

// The days a 24-hour market's answer covered but left without a close — the cache must not fill them (mergeLive):
// the cache's copy of such a day was saved while the day was still trading.
function heldBackDays(result) {
  return readYahooChart(result).heldBack;
}

function readYahooChart(result) {
  const timestamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const quote = result?.indicators?.quote?.[0] || {};
  const meta = result?.meta || {};
  const gmtoffset = Number(meta.gmtoffset) || 0;
  const allDay = isAllDaySession(meta);
  const rows = [];
  const heldBack = [];

  for (let index = 0; index < timestamps.length; index += 1) {
    const open = quote.open?.[index];
    let high = quote.high?.[index];
    let low = quote.low?.[index];
    let close = quote.close?.[index];
    if (!Number.isFinite(timestamps[index])) continue;
    if (![open, high, low].every(Number.isFinite)) {
      // Yahoo sent BTC-USD / ETH-USD's 17 Dec 2026 bar wholly empty: no range to check a stand-in close against, so no
      // bar is made up — but a 24-hour market's empty day is held back so the cache's mid-day copy cannot fill it
      // (fetchYahooBars then tries to rebuild it from that day's own hours — rebuildHeldBack).
      if (allDay) heldBack.push(toIsoDate(timestamps[index] + gmtoffset));
      continue;
    }
    if (!Number.isFinite(close)) {
      close = sessionCloseFromQuote(meta, timestamps[index], high, low);
      if (close == null) close = allDayCloseFromNextOpen(meta, timestamps, quote, index, high, low);
      if (close != null) {
        high = Math.max(high, close);
        low = Math.min(low, close);
      }
    }
    if (!Number.isFinite(close)) {
      if (allDay) heldBack.push(toIsoDate(timestamps[index] + gmtoffset));
      continue;
    }
    rows.push({
      date: toIsoDate(timestamps[index] + gmtoffset),
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number.isFinite(quote.volume?.[index]) ? Number(quote.volume[index]) : 0
    });
  }

  return { rows: normalizeBars(rows), heldBack };
}

// Yahoo left BTC-USD / ETH-USD's 22 Dec 2026 daily bar wholly empty for hours after the day ended (seen 2026-12-23
// 00:39 UTC) while that day's hourly bars were all there. A 24-hour market's held-back day is rebuilt from its own
// hours — real prices, not a stand-in — only when ALL are true:
//   · the quote is stamped at or after the day's end (the day is over — no clock needed)
//   · the day ended less than REBUILD_MAX_DAYS_BACK days before the quote (an old hole is not worth the request)
//   · its 00:00 hour has an open, its 23:00 hour a close, and at least REBUILD_MIN_HOURS of its 24 hours a price
// open = the 00:00 hour's · close = the 23:00 hour's · high / low over the hours · volume their sum. Checked on 21 Dec:
// the hours' close 44,990.98 vs Yahoo's daily 44,984.32 (0.015%). Once Yahoo fills the daily bar, a later fetch takes
// that instead. Anything else — or the hourly request failing — and the day stays held back, as before.
const REBUILD_MAX_DAYS_BACK = 3;
const REBUILD_MIN_HOURS = 20;
const HOUR_SECONDS = 3_600;
function positivePrice(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
function barFromHours(day, timestamps, quote) {
  let open = null;
  let close = null;
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  let hours = 0;
  for (let index = 0; index < timestamps.length; index += 1) {
    const at = timestamps[index];
    if (!Number.isFinite(at) || at < day.start || at >= day.start + DAY_SECONDS) continue;
    const o = quote.open?.[index];
    const h = quote.high?.[index];
    const l = quote.low?.[index];
    const c = quote.close?.[index];
    if (![o, h, l, c].every(positivePrice)) continue;
    hours += 1;
    if (at === day.start) open = o;
    if (at === day.start + DAY_SECONDS - HOUR_SECONDS) close = c;
    high = Math.max(high, h, o, c);
    low = Math.min(low, l, o, c);
    const v = quote.volume?.[index];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) volume += v;
  }
  if (open == null || close == null || hours < REBUILD_MIN_HOURS) return null;
  return { date: day.date, open, high, low, close, volume };
}
async function rebuildHeldBack(providerSymbol, meta, read) {
  const quoteAt = meta?.regularMarketTime;
  const offset = Number(meta?.gmtoffset) || 0;
  if (!read.heldBack.length || !Number.isFinite(quoteAt)) return read;
  const days = read.heldBack
    .map((date) => ({ date, start: Date.parse(`${date}T00:00:00Z`) / 1000 - offset }))
    .filter((day) => Number.isFinite(day.start) && day.start + DAY_SECONDS <= quoteAt &&
      quoteAt - (day.start + DAY_SECONDS) < REBUILD_MAX_DAYS_BACK * DAY_SECONDS);
  if (!days.length) return read;
  const period1 = Math.min(...days.map((day) => day.start));
  const period2 = Math.max(...days.map((day) => day.start)) + DAY_SECONDS;
  let result;
  try {
    const payload = await yahooChartJson(
      `/v8/finance/chart/${encodeURIComponent(providerSymbol)}?period1=${period1}&period2=${period2}&interval=1h`,
      { timeoutMs: 8000, userAgent: "portfolio-dashboard-backtest/1.0" }
    );
    result = payload?.chart?.result?.[0];
  } catch (error) {
    return read;
  }
  const timestamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const quote = result?.indicators?.quote?.[0] || {};
  const made = days.map((day) => barFromHours(day, timestamps, quote)).filter(Boolean);
  if (!made.length) return read;
  const done = new Set(made.map((bar) => bar.date));
  return { rows: normalizeBars([...read.rows, ...made]), heldBack: read.heldBack.filter((date) => !done.has(date)) };
}

// Cache ∪ live (live wins a date both hold) — but a day the live answer held back is dropped from the cache too.
function mergeLive(cachedRows, liveBars, heldBack) {
  const skip = new Set(Array.isArray(heldBack) ? heldBack : []);
  return mergeBars((cachedRows || []).filter((row) => !skip.has(String(row?.date || ""))), liveBars);
}

async function fetchYahooBars(symbol, startDate, endDate) {
  const providerSymbol = normalizeBacktestSymbol(symbol);
  const period1 = unixFromDate(startDate, 946684800);
  const period2 = unixFromDate(endDate, Math.floor(Date.now() / 1000) + 86_400);
  const payload = await yahooChartJson(
    `/v8/finance/chart/${encodeURIComponent(providerSymbol)}?period1=${period1}&period2=${period2}` +
      `&interval=1d&events=history&includeAdjustedClose=true`,
    { timeoutMs: 8000, userAgent: "portfolio-dashboard-backtest/1.0" }
  );
  const result = payload.chart?.result?.[0];
  const meta = result?.meta || {};
  const read = await rebuildHeldBack(providerSymbol, meta, readYahooChart(result));

  return {
    symbol: displaySymbolForProvider(providerSymbol),
    providerSymbol,
    name: meta.longName || meta.shortName || displaySymbolForProvider(providerSymbol),
    currency: meta.currency || (providerSymbol === "BTC-USD" ? "USD" : "USD"),
    exchangeName: meta.exchangeName || meta.fullExchangeName || "",
    source: "Yahoo Finance",
    fetchedAt: new Date().toISOString(),
    bars: read.rows,
    heldBack: read.heldBack
  };
}

async function getHistoricalBars(symbol, startDate, endDate, options = {}) {
  const providerSymbol = normalizeBacktestSymbol(symbol);
  const cacheKey = providerSymbol;
  const cache = readCache();
  const cachedRows = cache[cacheKey]?.bars || [];

  try {
    const { heldBack, ...live } = await fetchYahooBars(providerSymbol, startDate, endDate);
    const merged = mergeLive(cachedRows, live.bars, heldBack);
    cache[cacheKey] = { ...live, bars: merged };
    writeCache(cache);
    return {
      ...live,
      sourceType: "LIVE_MARKET_DATA",
      bars: normalizeBars(merged).filter((bar) => (!startDate || bar.date >= startDate) && (!endDate || bar.date <= endDate))
    };
  } catch (error) {
    if (cachedRows.length) {
      return {
        ...(cache[cacheKey] || {}),
        symbol: displaySymbolForProvider(providerSymbol),
        providerSymbol,
        source: "Local server cache",
        sourceType: "SERVER_CACHED_DATA",
        error: options.includeError ? String(error.message || error) : undefined,
        bars: normalizeBars(cachedRows).filter((bar) => (!startDate || bar.date >= startDate) && (!endDate || bar.date <= endDate))
      };
    }
    throw error;
  }
}

module.exports = {
  getHistoricalBars,
  // live Yahoo bars with no cache file (lib/public-7c-signals.js: final closes only, one call for the whole list)
  fetchYahooBars,
  normalizeBacktestSymbol,
  displaySymbolForProvider,
  __internals: {
    fetchYahooBars,
    barsFromYahooChart,
    heldBackDays,
    normalizeBars,
    mergeBars,
    mergeLive,
    readCache
  }
};
