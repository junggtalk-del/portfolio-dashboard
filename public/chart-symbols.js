(function () {
  "use strict";
  // ============================================================
  // ChartSymbols — the /chart page's symbol list and input rules (2027-01-01, the user: "เอาส่วนของ price chart ขึ้นมาเป็น
  // เมนูใหม่เลย … จะมาใช้ที่นี่ ไม่ใช่ tradingview แล้ว" · "ทำ 1 + 2": type any symbol + arrows)
  // spec: docs/superpowers/specs/2027-01-01-price-chart-page-design.md
  //   input     A–Z 0–9 . ^ - after trim + upper-case, 1–15 long (length judged first) · BTC / BTCUSD / BTC-USD → BTC
  //             (Yahoo BTC-USD), ETH likewise · anything else is refused with a hint and never requested
  //   groups    PM holdings (AssetChartPicker's pm group) · SDT watchlist minus PM and coins · crypto · index · recent ≤ 8
  //   start     the path → the last opened → the first PM holding → QQQ
  // Tickers only — no money. Pure: no DOM, no network. Browser: window.ChartSymbols · Node: module.exports.
  // ============================================================
  var root = typeof window !== "undefined" ? window : null;
  var VERSION = "cs-1";
  var RECENT_KEY = "chartRecent_v1";
  var RECENT_MAX = 8;
  var MAX_LEN = 15;
  var ALLOWED = /^[A-Z0-9.^-]+$/;
  var LABELS = {
    pm: "หุ้นใน AI Portfolio Manager",
    sdt: "Watchlist ของ System Daily Trading",
    crypto: "คริปโต",
    index: "ดัชนี",
    recent: "เปิดล่าสุด"
  };
  var HINTS = { empty: "พิมพ์ชื่อหุ้นก่อน", chars: "ใช้ได้เฉพาะ A–Z 0–9 . ^ -", length: "ยาวได้ไม่เกิน 15 ตัว" };
  var COINS = {
    BTC: { key: "BTC", provider: "BTC-USD", label: "BTC" }, BTCUSD: "BTC", "BTC-USD": "BTC",
    ETH: { key: "ETH", provider: "ETH-USD", label: "ETH" }, ETHUSD: "ETH", "ETH-USD": "ETH"
  };
  var CRYPTO = ["BTC", "ETH"];
  var INDEX = ["QQQ"];

  function picker() {
    if (root && root.AssetChartPicker) return root.AssetChartPicker;
    if (typeof require === "function") return require("./asset-chart-picker.js");
    return null;
  }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  // text → { ok: true, key, provider, label } | { ok: false, reason: "empty" | "chars" | "length" }
  function normalize(text) {
    var s = typeof text === "string" ? text.trim().toUpperCase() : "";
    if (!s) return { ok: false, reason: "empty" };
    if (s.length > MAX_LEN) return { ok: false, reason: "length" };
    if (!ALLOWED.test(s)) return { ok: false, reason: "chars" };
    if (own(COINS, s)) {
      var c = typeof COINS[s] === "string" ? COINS[COINS[s]] : COINS[s];
      return { ok: true, key: c.key, provider: c.provider, label: c.label };
    }
    return { ok: true, key: s, provider: s, label: s };
  }
  function hint(reason) { return own(HINTS, reason) ? HINTS[reason] : ""; }
  function item(n) { return { key: n.key, provider: n.provider, label: n.label }; }
  function itemOf(text) { var n = normalize(text); return n.ok ? item(n) : null; }
  function isCoin(key) { return key === "BTC" || key === "ETH"; }

  // a list of strings → valid keys, first seen wins, at most max (junk dropped)
  function cleanKeys(list, max) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (v) {
      var n = normalize(v);
      if (n.ok && out.indexOf(n.key) < 0 && out.length < max) out.push(n.key);
    });
    return out;
  }

  function pmItems(holdings) {
    var P = picker(), out = [], seen = [];
    if (!P || typeof P.listOf !== "function") return out;
    var groups;
    try { groups = P.listOf(Array.isArray(holdings) ? holdings : []); } catch (e) { return out; }
    (groups || []).forEach(function (g) {
      if (!g || g.id !== "pm") return;
      (g.items || []).forEach(function (i) {
        var n = normalize(i && i.key), p = normalize(i && i.provider);
        if (!n.ok || isCoin(n.key) || seen.indexOf(n.key) >= 0) return;
        seen.push(n.key);
        out.push({ key: n.key, provider: p.ok && !isCoin(p.key) ? p.provider : n.provider, label: n.label });
      });
    });
    return out;
  }

  // { holdings (snapshot.portfolioHoldings.data), watchlist (SDT tickers), recent (keys) } → the suggestion groups, in
  // order, empty ones dropped
  function groupsOf(input) {
    var o = input && typeof input === "object" ? input : {};
    var pm = pmItems(o.holdings), pmKeys = pm.map(function (i) { return i.key; });
    var sdt = cleanKeys(o.watchlist, Infinity).filter(function (k) { return pmKeys.indexOf(k) < 0 && !isCoin(k); }).map(itemOf);
    var recent = cleanKeys(o.recent, RECENT_MAX).map(itemOf);
    var groups = [
      { id: "pm", label: LABELS.pm, items: pm },
      { id: "sdt", label: LABELS.sdt, items: sdt },
      { id: "crypto", label: LABELS.crypto, items: CRYPTO.map(itemOf) },
      { id: "index", label: LABELS.index, items: INDEX.map(itemOf) },
      { id: "recent", label: LABELS.recent, items: recent }
    ];
    return groups.filter(function (g) { return g.items.length > 0; });
  }

  // items whose key holds the query (normalised: "btcusd" finds BTC) · an empty query → everything
  function filter(groups, query) {
    var list = Array.isArray(groups) ? groups : [];
    var raw = typeof query === "string" ? query.trim().toUpperCase() : "";
    if (!raw) return list;
    var n = normalize(raw), q = n.ok ? n.key : raw;
    return list.map(function (g) {
      return { id: g.id, label: g.label, items: (g.items || []).filter(function (i) { return i && typeof i.key === "string" && i.key.indexOf(q) >= 0; }) };
    }).filter(function (g) { return g.items.length > 0; });
  }

  function find(groups, key) {
    if (!Array.isArray(groups) || typeof key !== "string" || !key) return null;
    for (var g = 0; g < groups.length; g++) {
      var items = (groups[g] && groups[g].items) || [];
      for (var i = 0; i < items.length; i++) if (items[i] && items[i].key === key) return items[i];
    }
    return null;
  }

  // newest first, one each, at most 8, junk dropped
  function pushRecent(list, key) {
    var rest = cleanKeys(list, Infinity), n = normalize(key);
    if (!n.ok) return rest.slice(0, RECENT_MAX);
    return [n.key].concat(rest.filter(function (k) { return k !== n.key; })).slice(0, RECENT_MAX);
  }
  function readRecent(storage) {
    try {
      var raw = storage && storage.getItem(RECENT_KEY);
      return cleanKeys(raw ? JSON.parse(raw) : null, RECENT_MAX);
    } catch (e) {
      return [];
    }
  }
  function writeRecent(storage, list) {
    try {
      if (storage) storage.setItem(RECENT_KEY, JSON.stringify(cleanKeys(list, RECENT_MAX)));
    } catch (e) { /* private mode / full storage: the list just is not remembered */ }
  }

  // "/chart/DDOG" → "DDOG" · "/chart/%5ENDX" → "^NDX" · "/chart" · "/chart/" · a bad symbol → null
  function symbolFromPath(pathname) {
    var m = /^\/chart\/([^/?#]+)\/?$/.exec(typeof pathname === "string" ? pathname : "");
    if (!m) return null;
    var s;
    try { s = decodeURIComponent(m[1]); } catch (e) { return null; }
    var n = normalize(s);
    return n.ok ? n.key : null;
  }
  // the path → the last opened → the first PM holding → QQQ
  function startSymbol(input) {
    var o = input && typeof input === "object" ? input : {};
    var fromPath = symbolFromPath(o.path);
    if (fromPath) return fromPath;
    var recent = cleanKeys(o.recent, RECENT_MAX);
    if (recent.length) return recent[0];
    var pm = pmItems(o.holdings);
    if (pm.length) return pm[0].key;
    return "QQQ";
  }

  var ChartSymbols = {
    VERSION: VERSION, RECENT_KEY: RECENT_KEY, LABELS: LABELS,
    normalize: normalize, hint: hint, groupsOf: groupsOf, filter: filter, find: find,
    pushRecent: pushRecent, readRecent: readRecent, writeRecent: writeRecent,
    symbolFromPath: symbolFromPath, startSymbol: startSymbol
  };
  if (root) root.ChartSymbols = ChartSymbols;
  if (typeof module !== "undefined" && module.exports) module.exports = ChartSymbols;
})();
