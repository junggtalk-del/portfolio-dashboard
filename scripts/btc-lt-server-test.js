// Bitcoin Monitor · long-term data through OUR server (2026-11-27)
//   node scripts/btc-lt-server-test.js
// Why: some networks reset every connection to crypto sites (Coin Metrics · Blockchain.com · CoinGecko · Binance),
// so the browser cannot pull them — but it can always reach our own domain. api/bitcoin.js (the one Bitcoin function;
// the project is at Vercel Hobby's 12-function limit) gets two extra modes:
//   ?lt=history        → Coin Metrics + Blockchain.com pulled server-side, derived with the SAME functions as the browser
//                        (public/btc-lt-history.js) · CDN-cached 6 h, stale up to 7 days · one source down = short cache ·
//                        both down = 502 no-store
//   ?lt=bgeo&m=<key>   → one BGeometrics metric (public/btc-onchain-live.js METRICS · parse · PLAUSIBLE) · CDN-cached 1 day ·
//                        only on Vercel (the local dev server would spend the user's own IP quota) · 429 = 503 no-store
// All upstream responses below are SYNTHETIC test data; no network.
"use strict";
var path = require("path");
var ROOT = path.join(__dirname, "..");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400) : "")); }
}
var DAY = 86400000;
function ymd(ms) { return new Date(ms).toISOString().slice(0, 10); }
var H = require(path.join(ROOT, "public/btc-lt-history.js"));
var L = require(path.join(ROOT, "public/btc-onchain-live.js"));

// ---- SYNTHETIC upstream bodies
var N = 800, START = Date.now() - N * DAY;
var CM = { data: [] }, REV = { values: [] }, FEE = { values: [] };
for (var i = 0; i < N; i++) {
  var ms = START + i * DAY, px = 20000 + 30 * i + 4000 * Math.sin(i / 50), mvrv = 1.4 + 0.6 * Math.sin(i / 70);
  CM.data.push({ asset: "btc", time: ymd(ms) + "T00:00:00.000000000Z", CapMVRVCur: String(mvrv), CapMrktCurUSD: String(px * 19e6), PriceUSD: String(px) });
  REV.values.push({ x: Math.floor(ms / 1000), y: 3e7 + 5e6 * Math.sin(i / 40) });
  FEE.values.push({ x: Math.floor(ms / 1000), y: 2e5 + 1e5 * Math.sin(i / 9) });
}
var REV_URL = H.BC_URL(H.CHARTS.revenue), FEE_URL = H.BC_URL(H.CHARTS.fees);
function bgeoRows(field, vals) { return vals.map(function (v, k) { var r = { d: ymd(Date.now() - (vals.length - k + 6) * DAY), unixTs: k }; r[field] = v; return r; }); }

// ---- a fetch stub: url → { status, body } · records every call
var routes = {}, calls = [];
global.fetch = function (url) {
  url = String(url); calls.push(url);
  var r = Object.prototype.hasOwnProperty.call(routes, url) ? routes[url] : null;
  if (!r) { var u = url.split("?")[0]; r = Object.prototype.hasOwnProperty.call(routes, u) ? routes[u] : { status: 404, body: { error: "not routed" } }; }
  if (r.throws) return Promise.reject(new TypeError(r.throws));
  if (r.hang) return new Promise(function () {});   // an upstream that never answers
  return Promise.resolve({ ok: r.status === 200, status: r.status, json: function () { return Promise.resolve(JSON.parse(JSON.stringify(r.body))); }, text: function () { return Promise.resolve(JSON.stringify(r.body)); } });
};
function reset(map) { routes = map || {}; calls = []; }
var handler = require(path.join(ROOT, "api/bitcoin.js"));
function call(url) {
  return new Promise(function (resolve) {
    var res = { statusCode: 200, headers: {}, setHeader: function (k, v) { this.headers[String(k).toLowerCase()] = v; },
      end: function (b) { var body = null; try { body = JSON.parse(b); } catch (e) { body = b; } resolve({ status: this.statusCode, headers: this.headers, body: body }); } };
    Promise.resolve(handler({ url: url, method: "GET", headers: {} }, res)).catch(function (e) { resolve({ status: "threw", body: String(e && e.stack || e) }); });
  });
}
function sig6(v) { return Number(v.toPrecision(6)); }
function sameSeries(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (var k = 0; k < a.length; k++) if (a[k][0] !== b[k][0] || Math.abs(a[k][1] - sig6(b[k][1])) > Math.abs(b[k][1]) * 1e-9 + 1e-12) return false;
  return true;
}

(async function main() {
  console.log("== ?lt=history: Coin Metrics + Blockchain.com through our server ==");
  var ok = {}; ok[H.CM_URL] = { status: 200, body: CM }; ok[REV_URL] = { status: 200, body: REV }; ok[FEE_URL] = { status: 200, body: FEE };
  reset(ok);
  var r = await call("/api/bitcoin?lt=history");
  var cmLocal = H.deriveCm(H.parseCoinMetrics(CM)), puLocal = H.puell(H.parseBlockchain(REV), H.parseBlockchain(FEE));
  t("200 · CDN-cached 6 h, served stale up to 7 days while it refreshes", r.status === 200 && /s-maxage=21600/.test(r.headers["cache-control"] || "") && /stale-while-revalidate=604800/.test(r.headers["cache-control"] || ""), r.headers);
  t("exactly the browser's 3 requests (Coin Metrics + 2 Blockchain.com charts) — none to BGeometrics, none of the big merged sources", calls.length === 3 && calls.indexOf(H.CM_URL) >= 0 && calls.indexOf(REV_URL) >= 0 && calls.indexOf(FEE_URL) >= 0, calls);
  var b = r.body || {};
  t("Coin Metrics: ok · price · mvrv · realizedPrice · mvrvZ = the browser's own derivation (6 significant digits)",
    b.coinMetrics && b.coinMetrics.ok === true && ["price", "mvrv", "realizedPrice", "mvrvZ"].every(function (k) { return sameSeries(b.coinMetrics.series[k], cmLocal[k]); }),
    b.coinMetrics && { ok: b.coinMetrics.ok, keys: Object.keys(b.coinMetrics.series || {}), n: (b.coinMetrics.series && b.coinMetrics.series.mvrvZ || []).length, want: cmLocal.mvrvZ.length });
  t("Blockchain.com: ok · puell = the browser's own derivation", b.blockchain && b.blockchain.ok === true && sameSeries(b.blockchain.series.puell, puLocal), b.blockchain && (b.blockchain.series && b.blockchain.series.puell || []).length);
  t("asOf = each source's newest day · at = the pull time", b.coinMetrics && b.coinMetrics.asOf === cmLocal.price[cmLocal.price.length - 1][0] && b.blockchain.asOf === puLocal[puLocal.length - 1][0] && typeof b.at === "string");

  var cmDown = Object.assign({}, ok); cmDown[H.CM_URL] = { status: 503, body: {} };
  reset(cmDown);
  r = await call("/api/bitcoin?lt=history");
  t("Coin Metrics down → its part says so, Blockchain.com still served · short cache (15 min) so it heals soon",
    r.status === 200 && r.body.coinMetrics.ok === false && /503/.test(r.body.coinMetrics.error) && !r.body.coinMetrics.series && r.body.blockchain.ok === true && /s-maxage=900\b/.test(r.headers["cache-control"] || ""), { status: r.status, cm: r.body.coinMetrics, cc: r.headers["cache-control"] });
  reset({});
  r = await call("/api/bitcoin?lt=history");
  t("both down → 502, never cached (the CDN keeps serving the last good copy)", r.status === 502 && /no-store/.test(r.headers["cache-control"] || ""), { status: r.status, cc: r.headers["cache-control"] });
  var paged = Object.assign({}, ok), half = Math.floor(N / 2), NEXT = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?page2=SIMULATED";
  paged[H.CM_URL] = { status: 200, body: { data: CM.data.slice(0, half), next_page_url: NEXT } };
  paged[NEXT] = { status: 200, body: { data: CM.data.slice(half) } };
  reset(paged);
  r = await call("/api/bitcoin?lt=history");
  t("a second Coin Metrics page is followed (Coin Metrics host only)", r.status === 200 && r.body.coinMetrics.ok === true && sameSeries(r.body.coinMetrics.series.price, cmLocal.price) && calls.indexOf(NEXT) >= 0);
  var foreign = Object.assign({}, ok);
  foreign[H.CM_URL] = { status: 200, body: { data: CM.data.slice(0, half), next_page_url: "https://evil.example/steal" } };
  reset(foreign);
  r = await call("/api/bitcoin?lt=history");
  t("a next page on another host is not followed → Coin Metrics part fails, nothing fetched from that host", r.body.coinMetrics.ok === false && calls.every(function (u) { return u.indexOf("evil.example") < 0; }), calls);

  console.log("== ?lt=bgeo&m=<key>: one BGeometrics metric through our server ==");
  var EP = "https://bitcoin-data.com/v1/lth-sopr";
  delete process.env.VERCEL;
  var bg = {}; bg[EP] = { status: 200, body: bgeoRows("lthSopr", [1.5, 0, 1.7, 250, 1.9]) };
  reset(bg);
  r = await call("/api/bitcoin?lt=bgeo&m=lthSopr");
  t("not on Vercel (local dev server) → 503 no-store and NO request to BGeometrics (the user's own IP quota stays untouched)",
    r.status === 503 && /no-store/.test(r.headers["cache-control"] || "") && calls.length === 0, { status: r.status, calls: calls });
  process.env.VERCEL = "1";
  reset(bg);
  r = await call("/api/bitcoin?lt=bgeo&m=lthSopr");
  t("on Vercel: one request ?startday=<today − 1461 d>&size=2000 · 200 · cached 1 day, stale up to 7 days",
    calls.length === 1 && calls[0] === EP + "?startday=" + ymd(Date.now() - 1461 * DAY) + "&size=2000" && r.status === 200 &&
    /s-maxage=86400/.test(r.headers["cache-control"] || "") && /stale-while-revalidate=604800/.test(r.headers["cache-control"] || ""), { calls: calls, status: r.status, cc: r.headers["cache-control"] });
  t("rows parsed with the browser's pick + PLAUSIBLE (0 and 250 dropped) · latest = newest kept row",
    r.body.ok === true && r.body.key === "lthSopr" && r.body.series.length === 3 && r.body.value === 1.9 && r.body.series.every(function (x) { return x[1] >= 0.1 && x[1] <= 100; }), r.body);
  var two = {};
  two["https://bitcoin-data.com/v1/supply-profit-lth"] = { status: 200, body: bgeoRows("supplyProfitLthBtc", [12e6, 12.1e6, 12.2e6]) };
  two["https://bitcoin-data.com/v1/supply-loss-lth"] = { status: 200, body: bgeoRows("supplyLossLthBtc", [2.5e6, 2.4e6, 2.3e6]) };
  reset(two);
  r = await call("/api/bitcoin?lt=bgeo&m=lthSupply");
  t("a two-part metric (LTH Supply = profit + loss) → both parts, summed by day", calls.length === 2 && r.body.ok === true && r.body.value === 14.5e6 && r.body.series.length === 3, { calls: calls, body: r.body });
  reset(bg);
  r = await call("/api/bitcoin?lt=bgeo&m=../../etc");
  t("an unknown metric → 400, nothing fetched", r.status === 400 && calls.length === 0);
  var lim = {}; lim[EP] = { status: 429, body: {} };
  reset(lim);
  r = await call("/api/bitcoin?lt=bgeo&m=lthSopr");
  t("BGeometrics says 429 → 503 no-store (never cached)", r.status === 503 && /no-store/.test(r.headers["cache-control"] || "") && /429/.test(JSON.stringify(r.body)), r);
  var bad = {}; bad[EP] = { status: 200, body: bgeoRows("lthSopr", [0, 500]) };
  reset(bad);
  r = await call("/api/bitcoin?lt=bgeo&m=lthSopr");
  t("no plausible row → 502 no-store (never a wrong number, never cached)", r.status === 502 && /no-store/.test(r.headers["cache-control"] || ""), r);
  delete process.env.VERCEL;

  console.log("== ?lt=deskcore: the ESP32 desk display's summary, all but the fresh price (2026-11-29) ==");
  // the server reads ITS OWN cached endpoints (so BGeometrics stays a once-a-day pull through the CDN) and runs the
  // page's own panel model on them — the desk shows the same numbers as the website · the heavy part, CDN 10 min
  var BASE = "http://localhost:4173";
  var histRes = await (async function () { reset(ok); return (await call("/api/bitcoin?lt=history")).body; })();
  var TODAY = ymd(Date.now());
  var closes = [], dates = [];
  for (var c2 = 0; c2 < 70; c2++) { closes.push(60000 + 900 * Math.sin(c2 / 9) - 20 * c2); dates.push(ymd(Date.now() - (69 - c2) * DAY)); }
  var MERGED = { metrics: { price: { value: 59603.71, date: TODAY, source: "Binance" }, fearGreed: { value: 11, date: TODAY }, mvrvZScore: { value: 0.206, date: TODAY },
    nupl: { value: 0.107, date: TODAY }, mvrvRatio: { value: 1.12, date: TODAY }, rsi14: { value: 32.1154, date: TODAY }, sma200: { value: 71763.8184, date: TODAY } },
    history: { dates: dates, closes: closes }, fetchedAt: new Date(Date.now() - 90000).toISOString() };
  function lthRows(fn) { var out = []; for (var k = 420; k >= 7; k--) out.push([ymd(Date.now() - k * DAY), fn(k)]); return out; }
  var BG = { lthRealizedPrice: lthRows(function (k) { return 47000 + 3 * (420 - k); }), activeInvestorPrice: lthRows(function (k) { return 64000 + 2 * (420 - k); }),
    lthSopr: lthRows(function (k) { return 0.9 + 0.3 * Math.sin(k / 30); }), lthSupply: lthRows(function (k) { return 14.3e6 + 500 * Math.sin(k / 40); }) };
  var desk = {};
  desk[BASE + "/api/bitcoin"] = { status: 200, body: MERGED };
  desk[BASE + "/api/bitcoin?lt=history"] = { status: 200, body: histRes };
  Object.keys(BG).forEach(function (k) { var s = BG[k]; desk[BASE + "/api/bitcoin?lt=bgeo&m=" + k] = { status: 200, body: { ok: true, key: k, value: s[s.length - 1][1], date: s[s.length - 1][0], series: s } }; });
  // the Nasdaq block (2026-11-29): 5 index series through our /api/ohlc + 7 months of put/call through /api/market-risk
  var NQ_SYMS = [["ndx", "^NDX"], ["vix", "^VIX"], ["vxn", "^VXN"], ["vvix", "^VVIX"], ["vix3m", "^VIX3M"]];
  function nqBars(fn) { var out = []; for (var k = 400; k >= 0; k--) out.push({ date: ymd(Date.now() - k * DAY), close: fn(k) }); return out; }
  var NQ = { ndx: nqBars(function (k) { return 26000 + 3 * (400 - k) + 300 * Math.sin(k / 11); }), vix: nqBars(function (k) { return 18 + 3 * Math.sin(k / 13); }),
    vxn: nqBars(function (k) { return 24 + 4 * Math.sin(k / 13); }), vvix: nqBars(function (k) { return 95 + 8 * Math.sin(k / 7); }), vix3m: nqBars(function (k) { return 19 + 2 * Math.sin(k / 20); }) };
  NQ_SYMS.forEach(function (s) { desk[BASE + "/api/ohlc?symbol=" + encodeURIComponent(s[1]) + "&days=520"] = { status: 200, body: { bars: NQ[s[0]] } }; });
  var pcMonths = [], PC = [];
  (function () { var dd = new Date(), y = dd.getUTCFullYear(), m = dd.getUTCMonth(); for (var i = 0; i < 7; i++) { pcMonths.push(y + "-" + String(m + 1).padStart(2, "0")); m--; if (m < 0) { m = 11; y--; } } })();
  pcMonths.forEach(function (mo) {
    var days = NQ.ndx.filter(function (b) { return b.date.slice(0, 7) === mo; }).map(function (b, i) { return [b.date, Math.round((0.55 + 0.1 * Math.sin(i / 3)) * 1000) / 1000]; });
    PC = PC.concat(days);
    desk[BASE + "/api/market-risk?mode=pc&m=" + mo] = { status: 200, body: { ok: true, month: mo, days: days, errors: 0 } };
  });
  function callMode(mode) {
    return new Promise(function (resolve) {
      var res = { statusCode: 200, headers: {}, setHeader: function (k, v) { this.headers[String(k).toLowerCase()] = v; },
        end: function (b) { var body = null; try { body = JSON.parse(b); } catch (e) { body = b; } resolve({ status: this.statusCode, headers: this.headers, body: body, raw: b }); } };
      Promise.resolve(handler({ url: "/api/bitcoin?lt=" + mode, method: "GET", headers: { host: "localhost:4173" } }, res)).catch(function (e) { resolve({ status: "threw", body: String(e && e.stack || e) }); });
    });
  }
  function callDesk() { return callMode("deskcore"); }
  reset(desk);
  r = await callDesk();
  // the page's own model on the same inputs — what the website would show
  var vm = require("vm"), fs = require("fs");
  var pctx = { console: console }; pctx.window = pctx; vm.createContext(pctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "public/btc-lt-signal.js"), "utf8"), pctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "public/btc-lt-panel.js"), "utf8"), pctx);
  var M = pctx.BtcLtPanel.model({ onchain: { series: BG, metrics: {}, fetchedAt: null, error: null, loading: false },
    history: { at: histRes.at, series: Object.assign({}, histRes.coinMetrics.series, histRes.blockchain.series), sources: { coinMetrics: { at: histRes.at, ok: true, error: null, asOf: histRes.coinMetrics.asOf }, blockchain: { at: histRes.at, ok: true, error: null, asOf: histRes.blockchain.asOf } }, error: null, loading: false },
    livePrice: { value: 59603.71, at: TODAY, source: "Binance" }, valuationZone: { key: "accum", thai: "โซนสะสม" }, intelCycle: null, today: TODAY });
  var d = r.body || {};
  t("200 · CDN-cached 10 min · stale up to a day (the fresh price rides on top — ?lt=desk)", r.status === 200 && r.headers["cache-control"] === "public, s-maxage=600, stale-while-revalidate=86400", { status: r.status, cc: r.headers["cache-control"], body: String(r.body).slice(0, 200) });
  t("reads only OUR cached endpoints (merged · history · 4 LTH metrics · 5 index series · 7 put/call months) — never an upstream site directly",
    calls.length === 18 && calls.every(function (u) { return u.indexOf(BASE + "/api/") === 0; }) && ["lthRealizedPrice", "activeInvestorPrice", "lthSopr", "lthSupply"].every(function (k) { return calls.indexOf(BASE + "/api/bitcoin?lt=bgeo&m=" + k) >= 0; }) &&
    NQ_SYMS.every(function (s) { return calls.indexOf(BASE + "/api/ohlc?symbol=" + encodeURIComponent(s[1]) + "&days=520") >= 0; }) && pcMonths.every(function (mo) { return calls.indexOf(BASE + "/api/market-risk?mode=pc&m=" + mo) >= 0; }), calls);
  t("small enough for the ESP32 even with the Nasdaq block (< 8 KB)", typeof r.raw === "string" && r.raw.length < 8192, r.raw && r.raw.length);
  var NTE = require(path.join(ROOT, "public/nasdaq-trend-engine.js"));
  var expNq = NTE.deskBlock(NTE.align({ ndx: NTE.fromBars(NQ.ndx), vix: NTE.fromBars(NQ.vix), vxn: NTE.fromBars(NQ.vxn), vvix: NTE.fromBars(NQ.vvix), vix3m: NTE.fromBars(NQ.vix3m), pc: PC }), 126);
  t("Nasdaq block nq = the Nasdaq Trend engine on the same data (126 points · d = the last date)",
    r.body && r.body.nq && r.body.nq.n === 126 && JSON.stringify(r.body.nq) === JSON.stringify(expNq),
    { got: r.body && r.body.nq && { n: r.body.nq.n, d: r.body.nq.d, ndx: r.body.nq.ndx.slice(-2), pc5: r.body.nq.pc5.slice(-2) }, exp: { n: expNq.n, d: expNq.d, ndx: expNq.ndx.slice(-2), pc5: expNq.pc5.slice(-2) } });
  t("BTC: price · its time (when the merged data was fetched) · % vs the last close · 60 whole-dollar closes for the sparkline · low/high · SMA 200",
    d.btc && d.btc.p === 59603.71 && d.btc.t === Math.floor(Date.parse(MERGED.fetchedAt) / 1000) && Math.abs(d.btc.ch - Math.round((59603.71 / closes[68] - 1) * 10000) / 100) < 1e-9 &&
    d.btc.sp.length === 60 && d.btc.sp.every(function (x) { return x === Math.round(x); }) && d.btc.lo === Math.min.apply(null, d.btc.sp) && d.btc.hi === Math.max.apply(null, d.btc.sp) &&
    d.sma === 71763.82, { btc: d.btc, sma: d.sma });
  t("market: Fear & Greed 11 · MVRV-Z 0.21 · NUPL 0.11 · RSI 32.1 · vs 200-day −16.9%",
    d.fg === 11 && d.mz === 0.206 && d.nupl === 0.107 && d.rsi === 32.1 && d.vs200 === Math.round((59603.71 / 71763.8184 - 1) * 1000) / 10, { fg: d.fg, mz: d.mz, nupl: d.nupl, rsi: d.rsi, vs200: d.vs200 });
  t("Long-term Signal = the page's own model (score · state · 30-day change)",
    d.lt && d.lt.s === M.signal.total && d.lt.k === M.signal.state.key && d.lt.d30 === M.trend.delta, { desk: d.lt, page: { s: M.signal.total, k: M.signal.state && M.signal.state.key, d: M.trend && M.trend.delta } });
  t("5 answers = the page's (id · gauge score · tone · short answer)", Array.isArray(d.q) && d.q.length === 5 && d.q.every(function (q, i) {
    var a = M.answers[i]; return q.id === a.id && q.s === a.score && q.t === a.tone && q.a === a.a;
  }), { desk: d.q, page: M.answers.map(function (a) { return [a.id, a.score, a.tone]; }) });
  var lastCore = M.hist.core.rows[M.hist.core.rows.length - 1], bs = M.hist.core.backtest.byState[lastCore[2]];
  var pp = bs.h365.posPct, upPage = pp <= 0 ? 0 : pp >= 100 ? 100 : Math.min(99, Math.max(1, Math.round(pp)));   // the panel's upOf
  t("history picture = the page's core signal today: state · up in 100 · median · drop · episodes · days · thin (< 3 episodes or < 60 days, the page's floor)",
    d.acc && d.acc.k === lastCore[2] && d.acc.up === upPage && d.acc.med === Math.round(bs.h365.median * 1000) / 1000 &&
    d.acc.dd === Math.round(bs.h365.medianMaxDD * 1000) / 1000 && d.acc.eps === bs.episodes && d.acc.n === bs.h365.n && d.acc.thin === (bs.episodes < 3 || bs.h365.n < 60), { desk: d.acc, page: { k: lastCore[2], h365: bs.h365, eps: bs.episodes } });
  t("Valuation Zone for question 5 from the page's rule (NUPL 0.107 → โซนสะสม)", d.zone === "accum");
  var noHist = Object.assign({}, desk); noHist[BASE + "/api/bitcoin?lt=history"] = { status: 502, body: {} };
  reset(noHist);
  r = await callDesk();
  t("history down → still 200 with price + 5 answers, the picture is null (never made up)", r.status === 200 && r.body.btc && r.body.btc.p === 59603.71 && Array.isArray(r.body.q) && r.body.q.length === 5 && r.body.acc === null, r.body);
  var noNdx = Object.assign({}, desk); noNdx[BASE + "/api/ohlc?symbol=%5ENDX&days=520"] = { status: 502, body: { bars: [] } };
  reset(noNdx);
  r = await callDesk();
  t("NDX unreadable → nq null · the Bitcoin parts unchanged", r.status === 200 && r.body.nq === null && r.body.btc && r.body.btc.p === 59603.71 && JSON.stringify(r.body.lt) === JSON.stringify(d.lt) && JSON.stringify(r.body.acc) === JSON.stringify(d.acc), r.body && r.body.nq);
  var shortNdx = Object.assign({}, desk); shortNdx[BASE + "/api/ohlc?symbol=%5ENDX&days=520"] = { status: 200, body: { bars: NQ.ndx.slice(-300) } };
  reset(shortNdx);
  r = await callDesk();
  t("fewer than 326 NDX bars (the 200-day line can't cover 126 days) → nq null", r.status === 200 && r.body.nq === null, r.body && r.body.nq && r.body.nq.n);
  // a Nasdaq source that hangs must never hold the Bitcoin parts (production waits 8 s; the test shortens it)
  var hang = Object.assign({}, desk); hang[BASE + "/api/ohlc?symbol=%5ENDX&days=520"] = { hang: true };
  process.env.DESK_NQ_WAIT_MS = "150";
  reset(hang);
  var hangT0 = Date.now();
  r = await callDesk();
  var took = Date.now() - hangT0;
  delete process.env.DESK_NQ_WAIT_MS;
  t("a hanging Nasdaq source: deskcore answers after the wait with nq null · BTC parts intact", r.status === 200 && r.body.nq === null && r.body.btc && r.body.btc.p === 59603.71 && took < 3000,
    { took: took, nq: r.body && r.body.nq });
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "prod.example.test";
  reset({});
  r = await new Promise(function (resolve) {
    var res = { statusCode: 200, headers: {}, setHeader: function () {}, end: function () { resolve(this.statusCode); } };
    handler({ url: "/api/bitcoin?lt=deskcore", method: "GET", headers: { host: "evil.example" } }, res);
  });
  t("on Vercel the desk reads from the production domain — never from a forged Host header", calls.length === 18 && calls.every(function (u) { return u.indexOf("https://prod.example.test/api/") === 0; }), calls);
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  reset({});
  r = await callDesk();
  t("nothing reachable → 502 no-store (the desk keeps its last screen)", r.status === 502 && /no-store/.test(r.headers["cache-control"] || ""), { status: r.status, cc: r.headers["cache-control"] });
  // a deploy whose bundle lacks the two browser files the desk runs (public/btc-lt-signal.js · btc-lt-panel.js) must not
  // take the whole Bitcoin function down — the Bitcoin Monitor page reads /api/bitcoin too
  var realRead = fs.readFileSync, apiPath = require.resolve(path.join(ROOT, "api/bitcoin.js")), deskPath = require.resolve(path.join(ROOT, "lib/data-providers/btcDeskProvider.js"));
  var keep = { api: require.cache[apiPath], desk: require.cache[deskPath] };
  fs.readFileSync = function (p) {
    if (/btc-lt-(signal|panel)\.js$/.test(String(p))) { var e = new Error("ENOENT: no such file or directory, open '" + p + "'"); e.code = "ENOENT"; throw e; }
    return realRead.apply(fs, arguments);
  };
  delete require.cache[apiPath]; delete require.cache[deskPath];
  var bare = null, loadErr = null;
  try { bare = require(apiPath); } catch (e) { loadErr = e; }
  var rb = null;
  if (bare) {
    reset(desk);
    rb = await new Promise(function (resolve) {
      var res = { statusCode: 200, headers: {}, setHeader: function (k, v) { this.headers[String(k).toLowerCase()] = v; }, end: function (b) { resolve({ status: this.statusCode, body: JSON.parse(b) }); } };
      Promise.resolve(bare({ url: "/api/bitcoin?lt=deskcore", method: "GET", headers: { host: "localhost:4173" } }, res)).catch(function (e) { resolve({ status: "threw", body: String(e && e.stack || e) }); });
    });
  }
  fs.readFileSync = realRead;
  require.cache[apiPath] = keep.api; require.cache[deskPath] = keep.desk;
  t("panel files missing from the deploy → /api/bitcoin still loads; ?lt=desk still sends price + market, the signal parts null",
    !loadErr && rb && rb.status === 200 && rb.body.btc && rb.body.btc.p === 59603.71 && rb.body.fg === 11 && rb.body.lt === null && rb.body.acc === null && Array.isArray(rb.body.q) && rb.body.q.length === 0,
    loadErr ? "require threw: " + loadErr.message : rb);

  console.log("== ?lt=desk: the board's one request — the cached core + a price fetched seconds before (2026-11-29) ==");
  // the board asks every 2 minutes and the price on its screen must be at most ~3 minutes old: the core above is
  // 10-min cached, so the price comes fresh from Binance's 24 h ticker on every ask (one small request)
  var core = d;
  var TICK_URL = "https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT", TICK_US = "https://api.binance.us/api/v3/ticker/24hr?symbol=BTCUSDT";
  var CLOSE_MS = Date.now() - 20000;
  var TICK = { symbol: "BTCUSDT", lastPrice: "60123.45000000", priceChangePercent: "-1.237", closeTime: CLOSE_MS };
  // the signals block for page 8 (2026-12-30) rides along: ?lt=desksig through our CDN (built in deskSignalsProvider)
  var SIG = { v: 1, at: new Date().toISOString(), s: { ok: true, asOf: "2026-12-29", n: 24, j: 22, short: ["CBRS", "SPCX"], ns: 2 }, c: { ok: true, asOf: "2026-12-29" },
    list: [{ m: "8", t: "NVDA", k: "BUY", d: "2026-12-29", n: 1 }, { m: "9", t: "BTC", k: "SELL", d: "2026-12-28", n: 2 }], more: 0 };   // crypto = Model 9 since 2027-01-01 (was m "7c")
  function liveRoutes(tick, tickUs, coreRoute, sigRoute) {
    var m = {};
    m[BASE + "/api/bitcoin?lt=deskcore"] = coreRoute || { status: 200, body: core };
    m[BASE + "/api/bitcoin?lt=desksig"] = sigRoute || { status: 200, body: SIG };
    if (tick) m[TICK_URL] = tick;
    if (tickUs) m[TICK_US] = tickUs;
    return m;
  }
  reset(liveRoutes({ status: 200, body: TICK }));
  r = await callMode("desk");
  var lv = r.body || {};
  t("200 · CDN 30 s + stale 30 s — every ask 2 min apart gets a price fetched seconds before", r.status === 200 && r.headers["cache-control"] === "public, s-maxage=30, stale-while-revalidate=30", { status: r.status, cc: r.headers["cache-control"] });
  t("3 requests: our cached core + Binance's 24 h ticker + our cached signals block", calls.length === 3 && calls.indexOf(BASE + "/api/bitcoin?lt=deskcore") >= 0 && calls.indexOf(TICK_URL) >= 0 && calls.indexOf(BASE + "/api/bitcoin?lt=desksig") >= 0, calls);
  t("sig rides through unchanged", JSON.stringify(lv.sig) === JSON.stringify(SIG), lv.sig);
  t("price · 24 h change (Binance's rolling 24 h) · the price's time all from the ticker", lv.btc && lv.btc.p === 60123.45 && lv.btc.ch === -1.24 && lv.btc.t === Math.floor(CLOSE_MS / 1000), lv.btc);
  t("vs 200-day follows the fresh price", lv.vs200 === Math.round((60123.45 / core.sma - 1) * 100 * 10) / 10, { live: lv.vs200, sma: core.sma });
  function rest(x) { return JSON.stringify([x.lt, x.q, x.acc, x.zone, x.fg, x.mz, x.nupl, x.rsi, x.btc && x.btc.sp, x.btc && x.btc.lo, x.btc && x.btc.hi, x.asOf]); }
  t("everything else is the core's, untouched (signal · 5 answers · picture · market · sparkline)", rest(lv) === rest(core));
  t("the Nasdaq block rides through unchanged", core.nq && JSON.stringify(lv.nq) === JSON.stringify(core.nq));
  reset(liveRoutes({ status: 200, body: TICK }, null, null, { status: 502, body: { ok: false } }));
  r = await callMode("desk");
  t("desksig 502 → no sig key · desk still 200 with price + core", r.status === 200 && !("sig" in r.body) && r.body.btc && r.body.btc.p === 60123.45, { status: r.status, keys: r.body && Object.keys(r.body) });
  reset(liveRoutes({ status: 200, body: TICK }, null, null, { status: 200, body: { ok: true, list: [] } }));
  r = await callMode("desk");
  t("desksig body without v 1 → no sig key", r.status === 200 && !("sig" in r.body), r.body && r.body.sig);
  reset(liveRoutes({ status: 200, body: TICK }, null, null, { hang: true }));
  process.env.DESK_SIG_WAIT_MS = "300";
  var t0s = Date.now();
  r = await callMode("desk");
  var tookS = Date.now() - t0s;
  delete process.env.DESK_SIG_WAIT_MS;
  t("a hanging desksig: the desk answers after the short wait · 200 with price, no sig", r.status === 200 && !("sig" in r.body) && r.body.btc && r.body.btc.p === 60123.45 && tookS < 3000, { status: r.status, took: tookS });
  reset(liveRoutes({ status: 451, body: { msg: "restricted location" } }, { status: 200, body: TICK }));
  r = await callMode("desk");
  t("binance.com geo-blocked (451) → binance.us, like the main Binance fetch", r.status === 200 && r.body.btc && r.body.btc.p === 60123.45 && calls.indexOf(TICK_US) >= 0, { calls: calls, btc: r.body && r.body.btc });
  reset(liveRoutes({ status: 451, body: {} }, { throws: "ECONNRESET" }));
  r = await callMode("desk");
  t("ticker down → the core's price with ITS time (the screen shows how old it is — never a made-up time)",
    r.status === 200 && r.body.btc && r.body.btc.p === core.btc.p && r.body.btc.t === core.btc.t && r.body.btc.ch === core.btc.ch && r.body.vs200 === core.vs200, r.body && r.body.btc);
  reset(liveRoutes({ status: 200, body: { symbol: "BTCUSDT", lastPrice: "0", priceChangePercent: "x", closeTime: CLOSE_MS } }));
  r = await callMode("desk");
  t("a ticker with no usable price counts as down", r.status === 200 && r.body.btc && r.body.btc.p === core.btc.p && r.body.btc.t === core.btc.t, r.body && r.body.btc);
  reset(liveRoutes({ status: 200, body: TICK }, null, { status: 502, body: {} }));
  r = await callMode("desk");
  t("core unreachable → 502 no-store (the board keeps its last screen — a bare price would blank the other pages)", r.status === 502 && /no-store/.test(r.headers["cache-control"] || ""), { status: r.status, cc: r.headers["cache-control"] });
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "prod.example.test";
  reset({});
  await new Promise(function (resolve) {
    var res = { statusCode: 200, headers: {}, setHeader: function () {}, end: function () { resolve(this.statusCode); } };
    handler({ url: "/api/bitcoin?lt=desk", method: "GET", headers: { host: "evil.example" } }, res);
  });
  t("on Vercel the core comes from the production domain — never from a forged Host header",
    calls.indexOf("https://prod.example.test/api/bitcoin?lt=deskcore") >= 0 && calls.every(function (u) { return u.indexOf("https://prod.example.test/") === 0 || u.indexOf("https://api.binance.") === 0; }), calls);
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;

  console.log("== ?lt=desksig: the signals block for the desk's page 8 (2026-12-30) ==");
  // Model 8 stocks = the site's own /api/ohlc?mode=8 (the /model8 page's answer) · crypto = the BTC / ETH bars the
  // website's crypto card reads, run through public/system-trading-crypto.js — the same deskSignalsProvider.sigBlock
  var P = require(path.join(ROOT, "lib/data-providers/deskSignalsProvider.js"));
  var M8 = { ok: true, v: 1, computedAt: new Date().toISOString(), asOf: ymd(Date.now() - DAY), count: 3, signals: [{ ticker: "NVDA", kind: "BUY", date: ymd(Date.now() - DAY), day: 1, close: 1, roc: 1 }], quiet: ["AMD"], stale: [], short: ["CBRS"], failed: [], qqqOk: true };
  function coinBars(p0) { var out = []; for (var k = 0; k < 400; k++) { var c = p0 + k; out.push({ date: ymd(Date.now() - (400 - k) * DAY), open: c, high: c, low: c, close: c, volume: 1 }); } return out; }
  var FA = new Date().toISOString();
  var BTCB = { symbol: "BTC-USD", fetchedAt: FA, bars: coinBars(50000) }, ETHB = { symbol: "ETH-USD", fetchedAt: FA, bars: coinBars(3000) };
  function sigRoutes(m8, b, e) {
    var m = {};
    m[BASE + "/api/ohlc?mode=8"] = m8 || { status: 200, body: M8 };
    m[BASE + "/api/ohlc?symbol=BTC-USD&days=800"] = b || { status: 200, body: BTCB };
    m[BASE + "/api/ohlc?symbol=ETH-USD&days=800"] = e || { status: 200, body: ETHB };
    return m;
  }
  reset(sigRoutes());
  r = await callMode("desksig");
  t("200 · CDN 5 min + stale 10 min", r.status === 200 && r.headers["cache-control"] === "public, s-maxage=300, stale-while-revalidate=600", { status: r.status, cc: r.headers["cache-control"], body: String(r.raw).slice(0, 200) });
  t("3 requests: mode=8 + the two coins' bars (the URLs the website's card uses → one CDN entry)", calls.length === 3 &&
    calls.indexOf(BASE + "/api/ohlc?mode=8") >= 0 && calls.indexOf(BASE + "/api/ohlc?symbol=BTC-USD&days=800") >= 0 && calls.indexOf(BASE + "/api/ohlc?symbol=ETH-USD&days=800") >= 0, calls);
  var exp = P.sigBlock({ m8: M8, crypto: { "BTC-USD": BTCB, "ETH-USD": ETHB }, now: Date.parse(r.body && r.body.at) });
  t("the body is sigBlock of the same inputs · stocks and coins read as ok", r.body && JSON.stringify(r.body) === JSON.stringify(exp) && r.body.s.ok === true && r.body.c.ok === true, { got: r.body, exp: exp });
  reset(sigRoutes({ status: 502, body: {} }, { status: 502, body: {} }, { throws: "ECONNRESET" }));
  r = await callMode("desksig");
  t("nothing readable → 502 no-store", r.status === 502 && /no-store/.test(r.headers["cache-control"] || ""), { status: r.status, cc: r.headers["cache-control"] });
  reset(sigRoutes({ status: 502, body: {} }));
  r = await callMode("desksig");
  t("mode=8 down, coins fine → 200 with s.ok false (the board says it does not know — never 'no signal')", r.status === 200 && r.body.s && r.body.s.ok === false && r.body.c && r.body.c.ok === true, r.body);
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "prod.example.test";
  reset({});
  await new Promise(function (resolve) {
    var res = { statusCode: 200, headers: {}, setHeader: function () {}, end: function () { resolve(this.statusCode); } };
    handler({ url: "/api/bitcoin?lt=desksig", method: "GET", headers: { host: "evil.example" } }, res);
  });
  t("on Vercel the signals come from the production domain — never from a forged Host header",
    calls.length === 3 && calls.every(function (u) { return u.indexOf("https://prod.example.test/api/ohlc?") === 0; }), calls);
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;

  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log("  FAIL  test threw — " + (e && e.stack || e)); process.exit(1); });
