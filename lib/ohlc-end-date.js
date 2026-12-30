"use strict";

// The last day /api/ohlc · /model8 · /model7c ask Yahoo for (its period2 = that day's 00:00 UTC, so the day before it is
// the newest bar that can come back).
// 2026-12-30 (the user): a US stock's close is taken from 05:00 Thai time = 22:00 UTC of its own day (New York closes
// 21:00 UTC, 20:00 in summer) — so from 22:00 UTC a stock is asked through TOMORROW, and today's bar comes in the answer.
// BTC / ETH (a 24-hour market) stay as they were: through today, so day D is asked only once the UTC date has passed D
// (07:00 Thai). The browser still decides which bars are final (system-trading-engine.js cleanSeries) — this only lets
// the stock's bar come in time. Pure: no clock of its own unless none is handed in.

const DAY_MS = 86_400_000;
const STOCK_FINAL_MS = 22 * 3_600_000; // 22:00 UTC = 05:00 Thai
const COINS = new Set(["BTC", "BTCUSD", "ETH", "ETHUSD"]);

// a 24-hour coin as typed to /api/ohlc: BTC-USD · ETH-USD (any XXX-USD pair Yahoo prices around the clock) · BTC · BTCUSD
function isAllDaySymbol(symbol) {
  if (typeof symbol !== "string") return false;
  const s = symbol.trim().toUpperCase();
  return COINS.has(s) || /^[A-Z0-9]{2,10}-USD$/.test(s);
}

function ohlcEndDate(symbol, nowMs) {
  const now = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
  // from 22:00 UTC, + 2 h is already tomorrow's date
  const at = isAllDaySymbol(symbol) ? now : now + (DAY_MS - STOCK_FINAL_MS);
  return new Date(at).toISOString().slice(0, 10);
}

module.exports = { ohlcEndDate, isAllDaySymbol, STOCK_FINAL_MS };
