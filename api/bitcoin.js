"use strict";

// Bitcoin Monitor data orchestrator (single serverless function — keeps the
// project under the Hobby 12-function limit; this IS the "merged" endpoint).
// FREE-DATA FIRST — no paid API required:
//   1. Binance spot      -> price / OHLCV / EMA/SMA/RSI / Volume Ratio 5D  (public)
//   2. Binance futures   -> funding / open interest / taker / long-short    (public)
//   3. Coin Metrics      -> MVRV ratio / MVRV-Z / NUPL / realized-price proxy (no key)
//   4. Blockchain.com    -> hashrate / difficulty / miner-revenue multiple proxy (no key)
//   5. DefiLlama         -> total stablecoin mcap -> SSR proxy              (no key)
//   6. Alternative.me    -> Fear & Greed sentiment                          (no key)
// Optional paid enhancers (only if env keys are set; never required):
//   Glassnode (GLASSNODE_API_KEY) / CryptoQuant (CRYPTOQUANT_API_KEY).
// API keys are read from server env only and never returned to the client.
const { fetchBinanceBtc, fetchBinanceFutures } = require("../lib/data-providers/binanceBtcProvider");
const { fetchCoinMetricsBtc } = require("../lib/data-providers/coinMetricsBtcProvider");
const { fetchBlockchainComBtc } = require("../lib/data-providers/blockchainComBtcProvider");
const { fetchDefillamaStablecoin } = require("../lib/data-providers/defillamaStablecoinProvider");
const { fetchFearGreed } = require("../lib/data-providers/alternativeFearGreedProvider");
const { fetchGlassnodeBtc } = require("../lib/data-providers/glassnodeBtcProvider");
const { fetchCryptoQuantBtc } = require("../lib/data-providers/cryptoquantBtcProvider");
const { mergeFreeBitcoinData } = require("../lib/data-providers/freeBitcoinDataMerger");
const { fetchLongTermHistory, fetchBgeoMetric } = require("../lib/data-providers/btcLongTermProvider");
const { buildDesk, buildDeskLive } = require("../lib/data-providers/btcDeskProvider");
const { buildDeskSig } = require("../lib/data-providers/deskSignalsProvider");

function send(res, status, payload, cacheControl) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", cacheControl || "s-maxage=120, stale-while-revalidate=600");
  res.end(JSON.stringify(payload));
}

const NO_STORE = "no-store";
// Long-term Signal data through our server (2026-11-27) — networks that block crypto sites can still reach us.
//   ?lt=history       Coin Metrics + Blockchain.com (CDN 6 h · stale up to 7 days · one source down = 15 min · both = 502)
//   ?lt=bgeo&m=<key>  one BGeometrics metric (CDN 1 day · stale 7 days) — Vercel only: the local dev server would
//                     spend the user's own IP quota (15/day), which the browser already uses directly
//   ?lt=deskcore      the ESP32 desk display's summary, all but the fresh price (CDN 10 min · stale 1 day · nothing
//                     readable = 502) — the heavy part: runs the page's own Long-term model
//   ?lt=desk          the board's one request (every 2 min): deskcore through our CDN + the price fetched now from
//                     Binance's 24 h ticker (CDN 30 s + stale 30 s → the desk's price is ≤ ~3 min old · core unreadable = 502)
//                     + `sig` = ?lt=desksig through our CDN (absent when it cannot be read)
//   ?lt=desksig       the desk's page-8 signals block (2026-12-30): Model 8 stocks from our /api/ohlc?mode=8 + BTC / ETH
//                     7C from our /api/ohlc bars, lib/data-providers/deskSignalsProvider.js (CDN 5 min · stale 10 min ·
//                     nothing readable = 502)
// our own address for the desk to read the cached endpoints: on Vercel the production domain (not the request's Host —
// a forged Host must not point the server elsewhere; the per-deployment URL sits behind Vercel login), locally the request
function selfBase(req) {
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const h = (req && req.headers) || {};
  return String(h["x-forwarded-proto"] || "http").split(",")[0].trim() + "://" + (h.host || "localhost:4173");
}

async function longTerm(mode, params, res, req) {
  if (mode === "desk") {
    const out = await buildDeskLive(selfBase(req));
    if (!out) return send(res, 502, { ok: false, error: "desk core unreadable" }, NO_STORE);
    return send(res, 200, out, "public, s-maxage=30, stale-while-revalidate=30");
  }
  if (mode === "desksig") {
    const out = await buildDeskSig(selfBase(req));
    if (!out) return send(res, 502, { ok: false, error: "no signals readable" }, NO_STORE);
    return send(res, 200, out, "public, s-maxage=300, stale-while-revalidate=600");
  }
  if (mode === "deskcore") {
    const out = await buildDesk(selfBase(req));
    if (!out) return send(res, 502, { ok: false, error: "nothing readable" }, NO_STORE);
    return send(res, 200, out, "public, s-maxage=600, stale-while-revalidate=86400");
  }
  if (mode === "history") {
    const out = await fetchLongTermHistory();
    const okCm = out.coinMetrics.ok, okBc = out.blockchain.ok;
    if (!okCm && !okBc) return send(res, 502, out, NO_STORE);
    return send(res, 200, out, okCm && okBc ? "public, s-maxage=21600, stale-while-revalidate=604800" : "public, s-maxage=900, stale-while-revalidate=3600");
  }
  if (mode === "bgeo") {
    if (!process.env.VERCEL) return send(res, 503, { ok: false, error: "BGeometrics through the server runs on Vercel only (keeps this IP's free quota for the browser)" }, NO_STORE);
    const r = await fetchBgeoMetric(String(params.get("m") || ""));
    if (!r.ok) return send(res, r.status || 502, r, NO_STORE);
    return send(res, 200, r, "public, s-maxage=86400, stale-while-revalidate=604800");
  }
  return send(res, 400, { ok: false, error: "unknown lt mode" }, NO_STORE);
}

module.exports = async function handler(req, res) {
  let params = null;
  try { params = new URL(req.url, "http://local").searchParams; } catch (e) { params = new URLSearchParams(""); }
  if (params.get("lt")) return longTerm(params.get("lt"), params, res, req);

  const fetchedAt = new Date().toISOString();
  const nowMs = Date.now();
  const interval = params.get("interval") === "1h" ? "1h" : "24h";

  const hasGlass = !!process.env.GLASSNODE_API_KEY;
  const hasCq = !!process.env.CRYPTOQUANT_API_KEY;

  const errOf = (e) => String(e && e.message ? e.message : e);

  // All sources concurrently; each best-effort (never throws out of the handler).
  const [binance, futures, coinMetrics, blockchain, defillama, fearGreed, glass, cq] = await Promise.all([
    fetchBinanceBtc({ limit: 1000 }).catch((e) => ({ _error: errOf(e) })),
    fetchBinanceFutures({}).catch((e) => ({ source: "Binance Futures", errors: [errOf(e)] })),
    fetchCoinMetricsBtc({}).catch((e) => ({ source: "Coin Metrics Community", latest: {}, history: [], errors: [errOf(e)] })),
    fetchBlockchainComBtc({}).catch((e) => ({ source: "Blockchain.com", latest: {}, dates: {}, errors: [errOf(e)] })),
    fetchDefillamaStablecoin({}).catch((e) => ({ source: "DefiLlama", totalStablecoinMcap: null, errors: [errOf(e)] })),
    fetchFearGreed({}).catch((e) => ({ source: "Alternative.me", value: null, errors: [errOf(e)] })),
    fetchGlassnodeBtc(process.env.GLASSNODE_API_KEY, { interval }).catch((e) => ({ source: "Glassnode", configured: hasGlass, metrics: {}, history: {}, dates: {}, errors: [errOf(e)] })),
    fetchCryptoQuantBtc(process.env.CRYPTOQUANT_API_KEY, { interval }).catch((e) => ({ source: "CryptoQuant", configured: hasCq, metrics: {}, history: {}, dates: {}, errors: [errOf(e)] }))
  ]);

  const bin = binance && !binance._error ? binance : null;
  const binanceError = binance && binance._error ? binance._error : null;

  const { metrics, coverage } = mergeFreeBitcoinData({
    binance, futures, coinMetrics, blockchain, defillama, fearGreed, glass, cq, hasGlass, hasCq, nowMs
  });

  // back-compat flat views (older cached clients / other consumers)
  const latest = { date: bin ? bin.latestDate : null };
  const sources = {};
  Object.keys(metrics).forEach((k) => { latest[k] = metrics[k].value; sources[k] = metrics[k].source; });

  const history = bin
    ? {
        dates: bin.dates, closes: bin.closes, volumes: bin.volumes,
        opens: bin.ohlcv ? bin.ohlcv.map((o) => o.open) : [],
        highs: bin.ohlcv ? bin.ohlcv.map((o) => o.high) : [],
        lows: bin.ohlcv ? bin.ohlcv.map((o) => o.low) : []
      }
    : { dates: [], closes: [], volumes: [], opens: [], highs: [], lows: [] };

  const errors = [];
  if (binanceError) errors.push("Binance: " + binanceError);
  (futures.errors || []).forEach((e) => errors.push("Binance Futures: " + e));
  (coinMetrics.errors || []).forEach((e) => errors.push("Coin Metrics: " + e));
  (blockchain.errors || []).forEach((e) => errors.push("Blockchain.com: " + e));
  (defillama.errors || []).forEach((e) => errors.push("DefiLlama: " + e));
  (fearGreed.errors || []).forEach((e) => errors.push("Alternative.me: " + e));
  (glass.errors || []).forEach((e) => errors.push("Glassnode: " + e));
  (cq.errors || []).forEach((e) => errors.push("CryptoQuant: " + e));

  const cmL = (coinMetrics && coinMetrics.latest) || {};

  send(res, 200, {
    metrics,
    coverage,
    latest,
    sources,
    history,
    providers: {
      binance: { ok: !!bin, error: binanceError, latestDate: bin ? bin.latestDate : null, freshness: "near_real_time" },
      binanceFutures: { ok: futures.fundingRate != null || futures.openInterest != null, errors: futures.errors || [] },
      coinMetrics: { ok: !!cmL.date, configured: true, latestDate: cmL.date || null, freshness: "daily", errors: coinMetrics.errors || [] },
      blockchain: { ok: !!(blockchain.latest && (blockchain.latest.hashRate != null || blockchain.latest.minerRevenueMultipleProxy != null)), errors: blockchain.errors || [] },
      defillama: { ok: defillama.totalStablecoinMcap != null, errors: defillama.errors || [] },
      fearGreed: { ok: fearGreed.value != null, value: fearGreed.value, label: fearGreed.label, errors: fearGreed.errors || [] },
      glassnode: { configured: !!glass.configured, metricCount: Object.keys(glass.metrics || {}).length, errors: glass.errors || [] },
      cryptoquant: { configured: !!cq.configured, metricCount: Object.keys(cq.metrics || {}).length, errors: cq.errors || [] }
    },
    onchainHistory: { coinMetrics: coinMetrics.history || [], glassnode: glass.history || {}, cryptoquant: cq.history || {} },
    errors,
    fetchedAt
  });
};
