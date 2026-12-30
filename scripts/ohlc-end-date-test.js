// lib/ohlc-end-date.js — the last day /api/ohlc (and /model8 · /model7c) asks Yahoo for
//   node scripts/ohlc-end-date-test.js
// 2026-12-30 (the user): "สำหรับหุ้นอเมริกาให้ดึงราคาปิดตอนตี5(เวลาไทย) ได้เลย ส่วน btc eth ดึงราคาปิด 7 โมงเช้า(เวลาไทย)เหมือนเดิม"
// What must stay true:
//   · a stock (anything that is not a 24-hour coin) is asked through TOMORROW from 22:00 UTC (05:00 Thai) — before
//     that through today, so the day's bar only comes once its session is over (New York closes 21:00 UTC · 20:00 in summer)
//   · BTC / ETH (a 24-hour market) stay as before: through today (UTC) — day D is asked once the UTC date has passed D
//   · a clock that is not a number falls back to now — never a throw, never "NaN-aN-aN"
"use strict";
var path = require("path");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
var M;
try { M = require(path.join(__dirname, "..", "lib", "ohlc-end-date.js")); } catch (e) { M = null; }
if (!M || typeof M.ohlcEndDate !== "function") {
  t("lib/ohlc-end-date.js exports ohlcEndDate(symbol, nowMs)", false, "missing");
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(1);
}
var E = M.ohlcEndDate;
function at(iso) { return Date.parse(iso); }

console.log("== a US stock: through tomorrow from 22:00 UTC (05:00 Thai) ==");
t("META at 21:59:59 UTC Tue 15 Dec → 2026-12-15 (today: the session's bar is not asked for yet)", E("META", at("2026-12-15T21:59:59Z")) === "2026-12-15", E("META", at("2026-12-15T21:59:59Z")));
t("META at 22:00:00 UTC → 2026-12-16 (Yahoo's period2 = 16 Dec 00:00 UTC: 15 Dec's bar is in the answer)", E("META", at("2026-12-15T22:00:00Z")) === "2026-12-16", E("META", at("2026-12-15T22:00:00Z")));
t("…at 23:59 UTC → 2026-12-16 · at 00:00 UTC 16 Dec → 2026-12-16 · at 10:00 UTC 16 Dec → 2026-12-16",
  E("META", at("2026-12-15T23:59:00Z")) === "2026-12-16" && E("META", at("2026-12-16T00:00:00Z")) === "2026-12-16" && E("META", at("2026-12-16T10:00:00Z")) === "2026-12-16");
t("QQQ · QQQM · ^VIX · PTT.BK · goog (any case) follow the stock rule", ["QQQ", "QQQM", "^VIX", "PTT.BK", "goog"].every(function (s) { return E(s, at("2026-12-15T22:30:00Z")) === "2026-12-16"; }));
t("Friday 22:00 UTC → Saturday's date (Yahoo has no Saturday bar: nothing extra comes)", E("NVDA", at("2026-12-11T22:00:00Z")) === "2026-12-12");

console.log("== BTC / ETH: through today, as before (07:00 Thai) ==");
t("BTC-USD at 22:00 UTC and at 23:59:59 UTC → 2026-12-15 (today's coin bar is still trading)", E("BTC-USD", at("2026-12-15T22:00:00Z")) === "2026-12-15" && E("BTC-USD", at("2026-12-15T23:59:59Z")) === "2026-12-15");
t("…at 00:00 UTC 16 Dec → 2026-12-16 (15 Dec's close is final now)", E("BTC-USD", at("2026-12-16T00:00:00Z")) === "2026-12-16");
t("ETH-USD · btc-usd · BTC · BTCUSD · ' btc-usd ' are coins too", ["ETH-USD", "btc-usd", "BTC", "BTCUSD", " btc-usd "].every(function (s) { return E(s, at("2026-12-15T23:00:00Z")) === "2026-12-15"; }));
t("isAllDaySymbol: coins true · META / QQQ / EURUSD=X / '' / null / 5 false",
  M.isAllDaySymbol("BTC-USD") && M.isAllDaySymbol("ETH-USD") && !M.isAllDaySymbol("META") && !M.isAllDaySymbol("QQQ") && !M.isAllDaySymbol("EURUSD=X") && !M.isAllDaySymbol("") && !M.isAllDaySymbol(null) && !M.isAllDaySymbol(5));

console.log("== bad input ==");
t("a clock that is not a number (undefined · NaN · null · '2026') → today's rule on the real clock, a YYYY-MM-DD", [undefined, NaN, null, "2026"].every(function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(E("META", v)); }));
t("a symbol that is not text → the stock rule, no throw", E(null, at("2026-12-15T22:00:00Z")) === "2026-12-16" && E(undefined, at("2026-12-15T21:00:00Z")) === "2026-12-15");

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
