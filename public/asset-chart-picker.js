(function () {
  "use strict";
  // ============================================================
  // AssetChartPicker — the symbol menu of the asset page's Price Chart (2027-01-01, the user: "เมื่อกดดูกราฟแล้ว ให้สามารถ
  // เลือกหุ้นที่อยู่ใน ai portfolio ได้เลย รวมถึง btcusd กับ ethusd ด้วย")
  // spec: docs/superpowers/specs/2027-01-01-asset-chart-symbol-picker-design.md
  //   "หน้านี้"                     the page's own symbol — only when it is in neither group below
  //   "หุ้นใน AI Portfolio Manager"  the rows PM counts as held: isHolding + ForeignSleeve.bucketOf === "foreign-stock" · A–Z
  //   "คริปโต"                      BTC + ETH, always
  // Tickers only — no money, no weights. Pure: no DOM, no network. Browser: window.AssetChartPicker · Node: module.exports.
  // ============================================================
  var root = typeof window !== "undefined" ? window : null;
  var FOREIGN = "foreign-stock";
  var CRYPTO = [
    { key: "BTCUSD", label: "BTC", provider: "BTC-USD" },
    { key: "ETH-USD", label: "ETH", provider: "ETH-USD" }
  ];
  var LABELS = { page: "หน้านี้", pm: "หุ้นใน AI Portfolio Manager", crypto: "คริปโต" };

  function sleeve() {
    if (root && root.ForeignSleeve) return root.ForeignSleeve;
    if (typeof require === "function") return require("./foreign-sleeve.js");
    throw new Error("ForeignSleeve missing — load foreign-sleeve.js before asset-chart-picker.js");
  }
  function isObj(v) { return !!v && typeof v === "object"; }
  function text(v) { return typeof v === "string" ? v.trim() : ""; }
  function copy(i) { return { key: i.key, label: i.label, provider: i.provider }; }

  // rows = snapshot.portfolioHoldings.data · page = { key, label, provider } (the page's resolved symbol)
  function listOf(rows, page) {
    var FS = sleeve(), seen = Object.create(null), pm = [];
    (Array.isArray(rows) ? rows : []).forEach(function (h) {
      if (!isObj(h) || !h.isHolding || FS.bucketOf(h) !== FOREIGN) return;
      var key = (text(h.canonicalSymbol) || text(h.ticker)).toUpperCase();
      if (!key || seen[key]) return;
      seen[key] = true;
      pm.push({ key: key, label: key, provider: text(h.providerSymbol) || key });
    });
    pm.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
    var crypto = CRYPTO.map(copy), groups = [];
    var pageKey = isObj(page) ? text(page.key) : "";
    var listed = pageKey && (seen[pageKey] || crypto.some(function (c) { return c.key === pageKey; }));
    if (pageKey && !listed) {
      groups.push({ id: "page", label: LABELS.page, items: [{ key: pageKey, label: text(page.label) || pageKey, provider: text(page.provider) || pageKey }] });
    }
    if (pm.length) groups.push({ id: "pm", label: LABELS.pm, items: pm });
    groups.push({ id: "crypto", label: LABELS.crypto, items: crypto });
    return groups;
  }

  function find(groups, key) {
    if (!Array.isArray(groups) || typeof key !== "string" || !key) return null;
    for (var g = 0; g < groups.length; g++) {
      var items = (groups[g] && groups[g].items) || [];
      for (var i = 0; i < items.length; i++) if (items[i].key === key) return items[i];
    }
    return null;
  }

  var AssetChartPicker = { listOf: listOf, find: find, CRYPTO: CRYPTO, LABELS: LABELS };
  if (root) root.AssetChartPicker = AssetChartPicker;
  if (typeof module !== "undefined" && module.exports) module.exports = AssetChartPicker;
})();
