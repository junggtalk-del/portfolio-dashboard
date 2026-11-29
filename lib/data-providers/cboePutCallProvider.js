"use strict";

// CBOE Equity Put/Call ratio, one month per call (2026-11-29) — for the Nasdaq Trend page and the ESP32 desk.
// Source: CBOE's public daily market statistics, one JSON file per trading day (no key):
//   https://cdn.cboe.com/data/us/options/market_statistics/daily/<YYYY-MM-DD>_daily_options → ratios[] "EQUITY PUT/CALL RATIO"
// The browser cannot read it (no CORS header), so api/market-risk.js ?mode=pc&m=YYYY-MM serves it a month at a time:
// a finished month never changes, so the CDN can keep it for a long time and CBOE is asked about each day once.
// 404/403 = no file that day (holiday · weekend · not published yet) — not an error. Anything else that fails = an error.

const BASE = "https://cdn.cboe.com/data/us/options/market_statistics/daily/";
const FIRST_MONTH = "2019-11";
const CONCURRENCY = 6;
const TIMEOUT_MS = 8000;
const MIN_OK = 0.1, MAX_OK = 5;   // an equity put/call outside this is a broken file, not a market
// a month is FINAL (long cache + kept in memory) only once it is settled and whole: CBOE's file for a month's last day can
// appear late, and a busy CDN can answer 403 — read either as "missing" too early and a day would vanish for 30 days
const SETTLE_MS = 48 * 3600 * 1000;   // 2 days after the month ends
const MAX_MISSING = 3;                // US market holidays never close more than 2–3 weekdays in one month
// complete months, kept for this process: they never change — a warm server (and the local dev server, which has no
// CDN in front of it) asks CBOE about each finished month once
const DONE = new Map();
// a month that is not final yet (this month · late or failed days) is kept 10 minutes: a link with an extra ?x=… skips
// the CDN, and repeats of it must not turn into ~21 CBOE requests each
const RECENT = new Map(), RECENT_MS = 10 * 60 * 1000;

function monthOf(now) { return now.toISOString().slice(0, 7); }

// "YYYY-MM" between 2019-11 and the current UTC month
function monthOk(m, now) {
  now = now || new Date();
  return typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m >= FIRST_MONTH && m <= monthOf(now);
}

// Mon–Fri dates of the month, up to today (UTC)
function weekdays(month, now) {
  now = now || new Date();
  const today = now.toISOString().slice(0, 10), out = [];
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) - 1;
  for (let d = new Date(Date.UTC(y, m, 1)); d.getUTCMonth() === m; d = new Date(d.getTime() + 864e5)) {
    const iso = d.toISOString().slice(0, 10), wd = d.getUTCDay();
    if (iso > today) break;
    if (wd !== 0 && wd !== 6) out.push(iso);
  }
  return out;
}

async function getDay(date) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetch(BASE + date + "_daily_options", { headers: { accept: "application/json" }, signal: ctl ? ctl.signal : undefined });
    if (res.status === 404 || res.status === 403) return { missing: true };
    if (!res.ok) return { error: true };
    const j = await res.json();
    const row = (j && Array.isArray(j.ratios) ? j.ratios : []).find((r) => r && /EQUITY PUT\/CALL/i.test(String(r.name)));
    const v = row ? Number(row.value) : NaN;
    return Number.isFinite(v) && v >= MIN_OK && v <= MAX_OK ? { value: Math.round(v * 1000) / 1000 } : { missing: true };
  } catch (e) {
    return { error: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// → { ok, month, days: [[date, value]] oldest first, errors, complete, fetchedAt } · complete = settled (2 days past the
// month's end) · no errors · at least one day · no more than 3 weekdays missing — anything less is asked again later
async function fetchPutCallMonth(month, now) {
  now = now || new Date();
  if (!monthOk(month, now)) return { ok: false, month, days: [], errors: 0, complete: false, error: "bad month" };
  if (DONE.has(month)) return DONE.get(month);
  const hit = RECENT.get(month), age = hit ? now.getTime() - hit.at : -1;
  if (hit && age >= 0 && age < RECENT_MS) return hit.out;
  const dates = weekdays(month, now), got = new Array(dates.length);
  let k = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, dates.length) }, async () => {
    while (k < dates.length) { const i = k++; got[i] = await getDay(dates[i]); }
  }));
  const days = [];
  let errors = 0;
  got.forEach((g, i) => { if (g.error) errors++; else if (g.value != null) days.push([dates[i], g.value]); });
  const monthEnd = Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1);   // the first instant of the next month
  const complete = now.getTime() >= monthEnd + SETTLE_MS && errors === 0 && days.length > 0 && dates.length - days.length <= MAX_MISSING;
  const out = { ok: true, month, days, errors, complete, fetchedAt: new Date().toISOString() };
  if (out.complete) { DONE.set(month, out); RECENT.delete(month); } else RECENT.set(month, { at: now.getTime(), out });
  return out;
}

module.exports = { fetchPutCallMonth, monthOk, weekdays };
