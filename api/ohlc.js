"use strict";

// Returns daily OHLCV bars for one symbol (for the Asset 360 candlestick chart).
// Reuses the backtest market-data provider (Yahoo OHLCV + timeout/cache).
const { getHistoricalBars } = require("../lib/backtest/marketDataProvider");
// ?mode=7c — the public Model 7C signals page (/model7c): worked out in lib/public-7c-signals.js, no password
const sevenC = require("../lib/public-7c-signals").handle;
// ?mode=8 — the public Model 8 signals page (/model8, 2026-12-29): lib/public-8-signals.js, no password
const eight = require("../lib/public-8-signals").handle;
// the last day asked for: a stock through tomorrow from 22:00 UTC (05:00 Thai · 2026-12-30) · BTC / ETH through today
const { ohlcEndDate } = require("../lib/ohlc-end-date");
// ?interval=15m|1h|4h|12h|1wk|1mo — the asset chart's other timeframes (2026-12-31): lib/intraday-bars.js
const intraday = require("../lib/intraday-bars");

const CACHE_NORMAL = "s-maxage=300, stale-while-revalidate=600";
// 15m / 1h / 4h / 12h move all day: a minute, then a stale copy for two while the CDN asks again
const CACHE_INTRADAY = "s-maxage=60, stale-while-revalidate=120";
// a 24-hour market's finished day the provider could not price yet (rebuild.missing): kept 60 s and never served stale,
// so the day shows within a minute once Yahoo (or its hours) has it — 2026-12-23 the usual cache kept 21 Dec 15 minutes
const CACHE_MISSING_DAY = "s-maxage=60";

function send(res, status, payload, cache) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", cache || CACHE_NORMAL);
  res.end(JSON.stringify(payload));
}

module.exports = async function handler(req, res) {
  const mode = String((req.query && req.query.mode) || new URL(req.url, "http://local").searchParams.get("mode") || "");
  if (mode === "7c") return sevenC(req, res);
  if (mode === "8") return eight(req, res);
  const symbol = String(
    (req.query && req.query.symbol) || new URL(req.url, "http://local").searchParams.get("symbol") || ""
  ).trim();
  if (!symbol) {
    send(res, 400, { error: "Please provide symbol.", bars: [] });
    return;
  }
  const interval = String((req.query && req.query.interval) || new URL(req.url, "http://local").searchParams.get("interval") || "").trim();
  if (interval) {
    if (!Object.prototype.hasOwnProperty.call(intraday.INTERVALS, interval)) {
      send(res, 400, { error: "Unknown interval.", bars: [] });
      return;
    }
    let payload;
    try {
      payload = await intraday.fetchIntraday(symbol, interval);
    } catch (error) {
      payload = { symbol, interval, bars: [], error: String((error && error.message) || error) };
    }
    // an answer that failed (bars [] + error) is kept a minute, never served stale — not the usual 15 minutes
    const cache = payload && payload.error ? CACHE_MISSING_DAY : (/^1(wk|mo)$/.test(interval) ? CACHE_NORMAL : CACHE_INTRADAY);
    send(res, 200, payload, cache);
    return;
  }
  const end = ohlcEndDate(symbol, Date.now());
  // Optional explicit start date (YYYY-MM-DD) for long-history consumers (e.g. the
  // Bitcoin Intelligence historical database). Backwards-compatible: when absent, the
  // original days-window behaviour (cap 2600) is used unchanged.
  const qStart = String((req.query && req.query.start) || new URL(req.url, "http://local").searchParams.get("start") || "").trim();
  let start;
  if (/^\d{4}-\d{2}-\d{2}$/.test(qStart) && qStart >= "2010-01-01" && qStart <= end) {
    start = qStart;
  } else {
    const daysRaw = Number((req.query && req.query.days) || 1500);
    const days = Math.min(2600, Math.max(60, Number.isFinite(daysRaw) ? daysRaw : 1500));
    start = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  }

  try {
    const data = await getHistoricalBars(symbol, start, end, { includeError: true });
    // fetchedAt/error ถูกส่งต่อด้วย — เมื่อ provider ตกไป SERVER_CACHED_DATA (Yahoo ล้ม)
    // ผู้ใช้ต้องรู้ได้ว่าข้อมูลถูกดึงเมื่อไหร่และล้มเพราะอะไร ไม่ใช่เห็นเลขเก่าเป็นของสด
    // rebuild: วันที่จบแล้วของตลาด 24 ชม. ที่ provider ลองสร้างจากแท่งรายชั่วโมง { tried, made, missing, why } (null = ไม่ได้ลอง)
    const rebuild = data.rebuild && typeof data.rebuild === "object" ? data.rebuild : null;
    const missingDay = !!rebuild && Array.isArray(rebuild.missing) && rebuild.missing.length > 0;
    send(res, 200, {
      symbol: data.symbol || symbol,
      providerSymbol: data.providerSymbol || symbol,
      source: data.source || null,
      sourceType: data.sourceType || null,
      fetchedAt: data.fetchedAt || null,
      error: data.error || null,
      rebuild,
      bars: Array.isArray(data.bars) ? data.bars : []
    }, missingDay ? CACHE_MISSING_DAY : CACHE_NORMAL);
  } catch (error) {
    send(res, 502, { error: String(error.message || error), bars: [] });
  }
};
module.exports.sevenC = sevenC;
module.exports.eight = eight;
