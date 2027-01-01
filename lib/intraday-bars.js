"use strict";

// Bars for the asset chart's 15m / 1h / 4h / 12h / W / M (2026-12-31 · /api/ohlc?interval=…).
// Yahoo has no 4h or 12h: both are built here from 1h, chunked from each day's first bar (US 09:30 → 09:30 / 13:30).
// What Yahoo answers that is not a bar (probes of 2026-12-31, AAPL / PTT.BK / BTC-USD):
//   · intraday: the newest row is the "last price" — US 16:00, SET 16:30 (at the trading-period end), BTC e.g. 11:26
//     (off the grid). currentTradingPeriod cannot cut it: after the close it already points at the NEXT session.
//     So a row is kept only inside one of meta.tradingPeriods' day periods [start, end), on that day's grid.
//   · 1wk / 1mo: the newest row is the last price too (AAPL 21:00:01Z) — folded into its week / month, else dropped.
//   · range=max with 1mo answers 3-month bars → period1=0&period2=now instead.
// Pre/post-market is never asked for (includePrePost=false).
const http = require("./http");
const provider = require("./backtest/marketDataProvider");

const DAY = 86400;
const HOUR = 3600;
const USER_AGENT = "portfolio-dashboard/1.0";

const INTERVALS = {
  "15m": { yahoo: "15m", range: "60d", step: 900, hours: 0 },
  "1h": { yahoo: "1h", range: "730d", step: HOUR, hours: 0 },
  "4h": { yahoo: "1h", range: "730d", step: HOUR, hours: 4 },
  "12h": { yahoo: "1h", range: "730d", step: HOUR, hours: 12 },
  "1wk": { yahoo: "1wk", calendar: "week" },
  "1mo": { yahoo: "1mo", calendar: "month" }
};

// a price only when Yahoo sent a real positive number — null / "" / NaN never become 0
function price(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function isoDate(sec) {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function rowsOf(result) {
  const ts = Array.isArray(result && result.timestamp) ? result.timestamp : [];
  const q = (result && result.indicators && Array.isArray(result.indicators.quote) && result.indicators.quote[0]) || {};
  const col = (name, i) => (Array.isArray(q[name]) ? q[name][i] : null);
  const rows = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const close = price(col("close", i));
    if (!Number.isFinite(t) || close == null) continue;
    const open = price(col("open", i)) || close;
    const hi = price(col("high", i));
    const lo = price(col("low", i));
    const vol = col("volume", i);
    rows.push({
      t,
      open,
      high: Math.max(hi || 0, open, close),
      low: Math.min(lo || Infinity, open, close),
      close,
      volume: typeof vol === "number" && Number.isFinite(vol) && vol > 0 ? vol : 0
    });
  }
  rows.sort((a, b) => a.t - b.t);
  return rows;
}

// meta.tradingPeriods (intraday, includePrePost=false): one array per day of { start, end, gmtoffset }
function periodsOf(meta) {
  let tp = meta && meta.tradingPeriods;
  if (tp && !Array.isArray(tp) && Array.isArray(tp.regular)) tp = tp.regular;
  if (!Array.isArray(tp)) return [];
  const out = [];
  tp.forEach((day) => (Array.isArray(day) ? day : [day]).forEach((p) => {
    if (p && Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start) out.push(p);
  }));
  return out.sort((a, b) => a.start - b.start);
}

// Each kept row gets { anchor, end } — its trading period's start and end (null when no period is known).
// The grid (and 4h / 12h chunks) start at the period start, not at the first row present: rows with no close are
// dropped before this, and a BTC day whose 00:00 close is null would otherwise put its 4h bars at 01:00 / 05:00 …
// (seen live 2026-12-31). Every symbol probed had one period a day: US 09:30 · SET 10:00 · VN 09:00 · BTC 00:00.
function intradayRows(rows, meta, step, gmt) {
  const periods = periodsOf(meta);
  const kept = [];
  let p = 0;
  rows.forEach((r) => {
    let day, anchor = null, end = null;
    if (periods.length && r.t >= periods[0].start) {
      while (p < periods.length && periods[p].end <= r.t) p++;
      if (p >= periods.length || r.t < periods[p].start) return; // between sessions or after the last one: a last price
      day = "p" + periods[p].start;
      anchor = periods[p].start;
      end = periods[p].end;
    } else {
      day = "d" + Math.floor((r.t + gmt) / DAY); // no period known for this row: grid from the day's first row
    }
    kept.push(Object.assign({ day, anchor, end }, r));
  });
  const first = {};
  return kept.filter((r) => {
    if (!(r.day in first)) first[r.day] = r.anchor != null ? r.anchor : r.t;
    return (r.t - first[r.day]) % step === 0;
  });
}

// 4h / 12h from 1h: chunk index from each exchange-local day's trading-period start (a bar's `anchor`), or from the
// day's first bar when no period is known
function groupHours(bars, hours, gmtoffset) {
  const size = hours * HOUR;
  const gmt = Number.isFinite(gmtoffset) ? gmtoffset : 0;
  const out = [];
  let dayKey = null, dayFirst = 0, cur = null;
  (bars || []).forEach((b) => {
    const key = Math.floor((b.t + gmt) / DAY);
    if (key !== dayKey) { dayKey = key; dayFirst = Number.isFinite(b.anchor) && b.anchor <= b.t ? b.anchor : b.t; }
    const start = dayFirst + Math.floor((b.t - dayFirst) / size) * size;
    if (cur && cur.t === start) {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
      if (b.end != null) cur.end = b.end;
    } else {
      cur = { t: start, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
      if (b.end !== undefined) cur.end = b.end;
      out.push(cur);
    }
  });
  return out;
}

function addDays(date, n) {
  return isoDate(Date.parse(date + "T00:00:00Z") / 1000 + n * DAY);
}

function nextMonth(date) {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

// the week (Monday) or month (1st) a local date belongs to
function periodStart(date, kind) {
  if (kind !== "week") return date.slice(0, 8) + "01";
  const sec = Date.parse(date + "T00:00:00Z") / 1000;
  return isoDate(sec - ((new Date(sec * 1000).getUTCDay() + 6) % 7) * DAY);
}

// 1wk / 1mo: each bar dated with its exchange-local date (+6 h: a summer bar at 04:00Z under a winter gmtoffset is
// still the 1st, not the day before); the final last-price row folds into its week / month or is dropped
//   Yahoo's period rows sit on a whole hour within an hour of local midnight; a last-price row is the request time
//   (12:30:59 · 00:20:13) — a 24-hour market asked between 23:00 and 01:00 UTC is near midnight too (final review)
//   so it is told apart by the whole hour, then placed by calendar period: inside the last bar's week / month →
//   folded in · a new period that began on the row's own day (BTC on a Monday) → a bar of its own · else dropped
function calendarBars(rows, kind, gmt) {
  const bars = rows.map((r) => Object.assign({}, r, { date: isoDate(r.t + gmt + 6 * HOUR) }));
  const last = bars[bars.length - 1];
  if (bars.length) {
    const local = last.t + gmt;
    const tod = ((local % DAY) + DAY) % DAY;
    const periodRow = (tod <= HOUR || tod >= DAY - HOUR) && ((local % HOUR) + HOUR) % HOUR === 0;
    if (!periodRow) {
      bars.pop();
      const prev = bars[bars.length - 1];
      const day = isoDate(local);
      const start = periodStart(day, kind);
      if (prev && day >= prev.date && periodStart(prev.date, kind) === start) {
        prev.close = last.close;
        prev.high = Math.max(prev.high, last.high);
        prev.low = Math.min(prev.low, last.low);
      } else if ((!prev || prev.date < start) && day === start) {
        bars.push(Object.assign(last, { date: start }));
      }
    }
  }
  return bars;
}

function emptyParse(meta) {
  return {
    bars: [],
    gmtoffset: Number.isFinite(meta && meta.gmtoffset) ? meta.gmtoffset : 0,
    timezone: (meta && (meta.exchangeTimezoneName || meta.timezone)) || "",
    allDay: !!meta && provider.__internals.isAllDaySession(meta),
    partialLast: false
  };
}

function parseChart(result, interval, nowSec) {
  const spec = INTERVALS[interval];
  const meta = (result && result.meta) || null;
  const out = emptyParse(meta);
  if (!spec || !result) return out;
  const gmt = out.gmtoffset;
  const rows = rowsOf(result);
  const now = Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);

  if (spec.calendar) {
    out.bars = calendarBars(rows, spec.calendar, gmt);
    const lastBar = out.bars[out.bars.length - 1];
    if (lastBar) {
      const endDate = spec.calendar === "week" ? addDays(lastBar.date, 7) : nextMonth(lastBar.date);
      out.partialLast = Date.parse(endDate + "T00:00:00Z") / 1000 - gmt > now;
    }
    return out;
  }

  let bars = intradayRows(rows, meta, spec.step, gmt);
  const size = spec.hours ? spec.hours * HOUR : spec.step;
  if (spec.hours) bars = groupHours(bars, spec.hours, gmt);
  const lastBar = bars[bars.length - 1];
  if (lastBar) {
    let end = lastBar.t + size;
    if (lastBar.end != null) end = Math.min(end, lastBar.end);
    out.partialLast = end > now;
  }
  out.bars = bars.map((b) => ({ t: b.t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
  return out;
}

function yahooPath(providerSymbol, spec, nowSec) {
  const span = spec.calendar ? `period1=0&period2=${nowSec}` : `range=${spec.range}`;
  return `/v8/finance/chart/${encodeURIComponent(providerSymbol)}?interval=${spec.yahoo}&${span}&includePrePost=false`;
}

async function fetchIntraday(symbol, interval, nowSec) {
  const providerSymbol = provider.normalizeBacktestSymbol(symbol);
  const now = Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
  const base = { symbol: providerSymbol, interval, timezone: "", gmtoffset: 0, allDay: false, fetchedAt: new Date().toISOString(), partialLast: false, bars: [] };
  const spec = INTERVALS[interval];
  if (!spec) return Object.assign(base, { error: "Unknown interval." });
  try {
    const payload = await http.yahooChartJson(yahooPath(providerSymbol, spec, now), { timeoutMs: 8000, userAgent: USER_AGENT });
    const result = payload && payload.chart && Array.isArray(payload.chart.result) ? payload.chart.result[0] : null;
    if (!result) {
      const why = payload && payload.chart && payload.chart.error && (payload.chart.error.description || payload.chart.error.code);
      return Object.assign(base, { error: String(why || "Yahoo sent no chart.") });
    }
    const parsed = parseChart(result, interval, now);
    return Object.assign(base, parsed, { fetchedAt: new Date().toISOString() });
  } catch (error) {
    return Object.assign(base, { error: String((error && error.message) || error) });
  }
}

module.exports = { INTERVALS, parseChart, groupHours, fetchIntraday };
