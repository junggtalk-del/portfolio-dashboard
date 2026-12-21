(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading ← AI Portfolio Manager: what is held and what it weighs (2026-12-16 · read only)
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md ("Fourth round" · "Fifth round": baseValue)
  //
  // The user (2026-12-16): "ดึงน้ำหนักที่ถือจาก เมนูหน้า AI Portfolio Manager มาได้เลย".
  // This module turns the two answers that page lives on into percentages — and nothing else:
  //   rows = /api/portfolio-holdings (data)      ps = /api/portfolio ({ data: document } or the document)
  //
  // The same stocks: flagged as held (isHolding) + the foreign-stock sleeve — ForeignSleeve.bucketOf, the rule
  //   portfolio-manager-page.js buildInputs uses · GOOGL is merged into GOOG, as that page does.
  // The same weight: market value ÷ the sleeve's Portfolio Value (buildInputs' wBase):
  //   base "pm"      cash entered on the PM page (ForeignSleeve.sleeveOf says mode pm) → held stocks + that cash
  //   base "editor"  otherwise the Quarterly Editor's foreign-stock total of the document's current quarter
  //                  (PMEngine.quarterlyBuckets' sum, for that one type) — never less than the stocks themselves
  //   base "stocks"  no total at all → % of the held stocks themselves (no cash can be known)
  //
  // splitOf lays that over a watchlist: its own stocks and their weights · everything else held is "outside"
  //   (it gets no signal and is not cash) · SGOV is what the model calls cash ("Cash / SGOV"), so it is not outside.
  //
  // Three money figures leave this module, the ones PM itself prints for the sleeve:
  //   baseValue      the Portfolio Value (baht) the percentages are measured against — round five ("เปลี่ยนเป็นเงินบาท"):
  //                  the page sizes its orders from it (baseValue × weight)
  //   investedValue  "ลงทุน ฿…" — the held stocks together            round six ("จำนวนเงินควรเท่ากัน ทั้งส่วนของการลงทุน
  //   cashValue      "เงินสดพร้อมวาง ฿…" — as PM works it out          และเงินสด"): the page's cards show PM's own figures
  // The page masks all three under the Privacy Lock. No market value of a single stock ever leaves; splitOf hands on
  // percentages only. Nothing here writes anywhere.
  // Pure: no DOM, no network, no storage. Browser: window.SystemTradingPM · Node: module.exports. ES5 only.
  // ============================================================

  var VERSION = "sdtpm-4";
  var FOREIGN = "foreign-stock";
  var CASH_LIKE = ["SGOV"];

  function isObj(v) { return !!v && typeof v === "object"; }
  // portfolio-manager-page.js fin(): null / "" → null · text that is a number → the number
  function fin(v) { if (v == null || v === "") return null; var n = Number(v); return isFinite(n) ? n : null; }
  function symbolOf(h) { return String(h.canonicalSymbol || h.ticker || "").replace(/^\s+|\s+$/g, "").toUpperCase(); }
  function sleeveModule() {
    var f = root && root.ForeignSleeve ? root.ForeignSleeve : null;
    if (!f && typeof require === "function") { try { f = require("./foreign-sleeve.js"); } catch (e) { f = null; } }
    if (!f) throw new Error("ForeignSleeve missing — load foreign-sleeve.js before system-trading-pm.js");
    return f;
  }

  // the Quarterly Editor's foreign-stock total of the document's current quarter — PMEngine.quarterlyBuckets, one type:
  // manualValue first, else snapshotValue · only what is above 0 · currentQuarter when it exists, else the latest key
  function editorGross(ps) {
    try {
      var data = isObj(ps) ? (ps.data || (ps.quarters ? ps : null)) : null;
      if (!data || !data.quarters) return 0;
      var keys = Object.keys(data.quarters).sort();
      var key = (data.currentQuarter && data.quarters[data.currentQuarter]) ? data.currentQuarter : keys[keys.length - 1];
      var assets = (data.quarters[key] && data.quarters[key].assets) || [], sum = 0;
      assets.forEach(function (a) {
        var m = Number(a && a.manualValue), s = Number(a && a.snapshotValue);
        var gross = isFinite(m) ? m : (isFinite(s) ? s : 0);
        if (gross > 0 && a.type === FOREIGN) sum += gross;
      });
      return sum;
    } catch (e) { return 0; }
  }

  // → { base: "pm" | "editor" | "stocks", reason, positions: [{ ticker, name, weightPct, dual? }], cashPct, baseValue,
  //     investedValue, cashValue }
  //   weightPct null = no value to weigh with · cashPct / cashValue null = unknown (nothing held, or no total to measure against)
  //   baseValue = what 100% is worth, in baht (null when there is no value at all)
  //   opts.now (optional) is handed to ForeignSleeve.sleeveOf — tests pin the calendar with it
  function viewOf(rows, ps, opts) {
    var FS = sleeveModule();
    // one row per symbol, the first wins — PortfolioCore.dedupeHoldings
    var holdings = [], seen = Object.create(null);
    (Array.isArray(rows) ? rows : []).forEach(function (h) {
      if (!isObj(h)) return;
      var sym = symbolOf(h);
      if (!sym || seen[sym]) return;
      seen[sym] = true;
      holdings.push(h);
    });
    var sleeve = FS.sleeveOf(ps, holdings, opts);
    var pmMode = sleeve.source === "pm";
    var gross = pmMode ? sleeve.gross : editorGross(ps);

    var flagged = [], at = Object.create(null), flagSum = 0;
    holdings.forEach(function (h) {
      if (!h.isHolding || FS.bucketOf(h) !== FOREIGN) return;
      var raw = symbolOf(h), key = raw === "GOOGL" ? "GOOG" : raw;
      var mv = fin(h.marketValue) || 0;
      flagSum += mv;
      if (at[key] !== undefined) { flagged[at[key]].mv += mv; flagged[at[key]].dual = true; return; }   // both share classes held
      at[key] = flagged.length;
      flagged.push({ ticker: key, name: typeof h.assetName === "string" && h.assetName ? h.assetName : key, mv: mv, dual: false });
    });
    var wBase = gross > 0 ? Math.max(gross, flagSum) : flagSum;
    var positions = flagged.map(function (f) {
      var p = { ticker: f.ticker, name: f.name, weightPct: wBase > 0 ? f.mv / wBase * 100 : null };
      if (f.dual) p.dual = true;
      return p;
    });
    // cash as PM prints it (buildInputs): mode pm = the amount entered on that page, as entered · else what the
    // Editor's total leaves over the stocks, never below 0 · unknown (null) when nothing is held or there is no total
    var cashKnown = positions.length > 0 && gross > 0 && wBase > 0;
    var cashValue = !cashKnown ? null : pmMode ? sleeve.cash : Math.max(0, wBase - flagSum);
    return {
      base: pmMode ? "pm" : gross > 0 ? "editor" : "stocks",
      reason: sleeve.reason || null,
      positions: positions,
      cashPct: cashKnown ? cashValue / wBase * 100 : null,
      baseValue: wBase > 0 ? wBase : null,
      investedValue: flagSum,
      cashValue: cashValue
    };
  }

  // view + the watchlist's tickers (priority order) →
  // { holdings: [watchlist tickers held], weights: { TICKER: % }, noValue: [held, nothing to weigh with],
  //   outside: [{ ticker, weightPct }] heaviest first, outsidePct, cashLike: [{ ticker, weightPct }], cashLikePct }
  function splitOf(view, tickers) {
    var out = { holdings: [], weights: {}, noValue: [], outside: [], outsidePct: 0, cashLike: [], cashLikePct: 0 };
    var list = Array.isArray(tickers) ? tickers : [], by = Object.create(null);
    (isObj(view) && Array.isArray(view.positions) ? view.positions : []).forEach(function (p) {
      if (list.indexOf(p.ticker) >= 0) { by[p.ticker] = p; return; }
      var w = p.weightPct != null && p.weightPct > 0 ? p.weightPct : 0;
      if (CASH_LIKE.indexOf(p.ticker) >= 0) { out.cashLike.push({ ticker: p.ticker, weightPct: p.weightPct }); out.cashLikePct += w; }
      else { out.outside.push({ ticker: p.ticker, weightPct: p.weightPct }); out.outsidePct += w; }
    });
    list.forEach(function (tk) {
      var p = by[tk];
      if (!p) return;
      out.holdings.push(tk);
      if (p.weightPct != null && p.weightPct > 0) out.weights[tk] = p.weightPct; else out.noValue.push(tk);
    });
    out.outside.sort(function (a, b) { return (b.weightPct || 0) - (a.weightPct || 0); });
    return out;
  }

  // 2026-12-19 (the real portfolio vs the system's — docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md):
  // the same rows as viewOf, with what that comparison values them by — still read only, nothing written anywhere
  // → { holdings: [{ ticker, quantity, valueThb, priced }], cashThb, cashBase }
  //   quantity / valueThb = a JS number or a plain decimal ("10", "2.5") above 0 · anything else null — never 0
  //   priced = has a US-dollar close (holding-revalue.js eligible(): no exchange suffix, not ending in USD)
  //   cashThb = the cash typed on the PM page (null = unknown, or only the Editor's leftover) · cashBase = viewOf's base · GOOGL folds into GOOG, quantities and values added
  function plainPos(v) {
    var n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
    return isFinite(n) && n > 0 ? n : null;
  }
  function sharesOf(rows, ps, opts) {
    var FS = sleeveModule(), seen = Object.create(null), at = Object.create(null), out = [];
    (Array.isArray(rows) ? rows : []).forEach(function (h) {
      if (!isObj(h)) return;
      var sym = symbolOf(h);
      if (!sym || seen[sym]) return;
      seen[sym] = true;
      if (!h.isHolding || FS.bucketOf(h) !== FOREIGN) return;
      var key = sym === "GOOGL" ? "GOOG" : sym, q = plainPos(h.quantity), v = plainPos(h.marketValue);
      if (at[key] !== undefined) {
        var o = out[at[key]];
        o.quantity = o.quantity != null && q != null ? o.quantity + q : null;
        o.valueThb = o.valueThb != null && v != null ? o.valueThb + v : null;
        return;
      }
      at[key] = out.length;
      out.push({ ticker: key, quantity: q, valueThb: v, priced: key.indexOf(".") < 0 && !/USD$/.test(key) });
    });
    // the cash only as entered on the PM page (base "pm") — the Editor's leftover (base "editor": the quarter ended, or no
    // cash entered) moves against every price move and is not cash (final review I1) · cashBase says which it was
    var view = viewOf(rows, ps, opts);
    return { holdings: out, cashThb: view.base === "pm" ? view.cashValue : null, cashBase: view.base };
  }

  var SystemTradingPM = { VERSION: VERSION, CASH_LIKE: CASH_LIKE, viewOf: viewOf, splitOf: splitOf, sharesOf: sharesOf };
  if (typeof window !== "undefined") window.SystemTradingPM = SystemTradingPM;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTradingPM;
})(typeof window !== "undefined" ? window : this);
