(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading → AI Portfolio Manager: a recorded fill moves PM's stock row and its cash (2026-12-24)
  // spec: docs/superpowers/specs/2026-12-24-sdt-fill-baht-pm-design.md
  //
  // The user (2026-12-24): "กรอกแล้วควรเข้าไปอยู่ที่ AI portfolio manager ด้วยสิ" — and chose แบบ ก: the money moves between
  //   the two places, the portfolio's total stays —
  //   buy ฿X  → the stock's row + X (no row → a new one, bucket foreign-stock) · เงินสดรอซื้อ − X, never below 0 (short = new money)
  //   sell ฿X → the row − X · ≤ 0 left = out of PM (a sell-all: see below) · PM without the stock = the row is not touched ·
  //             cash + X
  //   cash never entered on the PM page (null) = cash not touched (the PM page is then in its "editor" mode — no cash to move)
  // Written the PM page's own way:
  //   the row  PortfolioCore.updateHolding (fresh GET · one row changed · one row PUT · in the holdings lock) — the value written
  //            clears the price anchor, as a value typed on the PM page does (holding-revalue.js anchors it at the last close
  //            before now and moves it from there)
  //   the cash GET /api/portfolio fresh (in PortfolioCore.withDocLock) → a document with no quarters is never PUT → every key
  //            copied · foreignSleeve { cash, updatedAt } · the latest quarter's foreign-stock row rewritten as PM's sleeve
  //            (ForeignSleeve.applyToDoc mark:false — portfolio-manager-page.js withForeignRow) → PUT { data } → this
  //            browser's snapshot copy patched (patchSnapshot)
  // The marker a fill keeps { at, ticker (the row's own symbol), side, thb, all, stock, cash, removed, created, missing, units,
  //   whole } = what PM holds from this fill now:
  //   stock  the baht the row got (+) or gave (−) when written · units the shares that is (stock ÷ the THB price the row's
  //          value stood at: the row's own anchor, else the page's latest close × rate, else the fill's own) · null = unknown
  //   cash   what เงินสดรอซื้อ got (null = nothing) · when the cash write failed: what it still holds from before (review I6)
  //   whole  false = something meant was not done (a row or the cash) — saving the fill again finishes it
  // Undo (review I3, 2026-12-24): the row moved with the price since it was written — taken back by the shares at the row's
  //   own price now (holding-revalue's anchor) when there is one (a 2:1 move either way = a split, not a move → the baht) ·
  //   the 5% rule takes out only a row this fill created · a sale taken back from a row PM no longer holds comes back at the
  //   page's latest price.
  // A sell-all (review I9): the record's shares at the row's own price ≥ 95% of the row = out of PM, else that worth comes off ·
  //   a row with no anchor (just written, not moved yet): < 25% of it left after the baht = out.
  // An edit = undo + apply (one PUT per row, one document PUT). run() never throws once a row was written: what could not be
  //   done is said in its answer · a PUT whose answer never came back (the server may have it) = uncertain, never "failed".
  // Browser: window.SystemTradingPmWrite · Node: module.exports. ES5 only.
  // ============================================================

  var VERSION = "sdtpw-1";
  var SNAP = 0.05;
  var SNAP_ALL = 0.25;
  var SPLIT_BAND = [0.5, 2];   // shares × the row's price this far from the baht = a split, not a price move
  var FOREIGN = "foreign-stock";
  var NOCHANGE = { sdtNoChange: true };

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function copy(o) { var out = {}; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k]; return out; }
  function assign(a, b) { var o = copy(a); for (var k in b) if (Object.prototype.hasOwnProperty.call(b, k)) o[k] = b[k]; return o; }
  function r2(v) { var n = Math.round(v * 100) / 100; return n === 0 ? 0 : n; }
  function r6(v) { return Math.round(v * 1e6) / 1e6; }
  function upper(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, "").toUpperCase(); }
  // the watchlist's spelling (system-trading-ledger.js canonical): GOOGL is GOOG
  function canonical(raw) {
    if (typeof raw !== "string") return "";
    var s = upper(raw).replace(/[^A-Z0-9.^-]/g, "");
    return s === "GOOGL" ? "GOOG" : s;
  }
  // a number, or plain decimal text, > 0 — null / "" / " " / [] / {} / NaN / "1e3" → null (never 0)
  function pos(v) {
    var n;
    if (typeof v === "number") n = v;
    else if (typeof v === "string" && /^\s*(?:\d+\.?\d*|\.\d+)\s*$/.test(v)) n = Number(v);
    else return null;
    return isFinite(n) && n > 0 ? n : null;
  }
  // the PM page's fin(): a row's value that is not a number is no value
  function fin(v) { if (v == null || v === "") return null; var n = Number(v); return isFinite(n) ? n : null; }
  function cashOf(v) { return typeof v === "number" && isFinite(v) && v >= 0 ? v : null; }
  function rowSym(h) { return isObj(h) ? upper(h.canonicalSymbol || h.ticker) : ""; }
  function heldValue(row) { if (!isObj(row) || !row.isHolding) return 0; var v = fin(row.marketValue); return v != null && v > 0 ? v : 0; }
  // the THB per share a held row's value stands at (holding-revalue.js latestPrice) — null when not anchored
  function anchorOf(row) { if (!isObj(row) || !row.isHolding) return null; var v = fin(row.latestPrice); return v != null && v > 0 ? v : null; }

  // a fill { symbol, side, thb, qty, price, fx } → { ticker, side, thb, sellAll, qty, pxThb } | null
  function effectOf(fill, sellAll) {
    if (!isObj(fill)) return null;
    var tk = canonical(fill.symbol), thb = pos(fill.thb);
    if (!tk || thb === null || (fill.side !== "buy" && fill.side !== "sell")) return null;
    var px = pos(fill.price), fx = pos(fill.fx);
    return { ticker: tk, side: fill.side, thb: thb, sellAll: fill.side === "sell" && sellAll === true, qty: pos(fill.qty),
      pxThb: px !== null && fx !== null ? px * fx : null };
  }

  function written(base, mv, held, now) {
    return assign(base, { isHolding: held, watchlistOnly: !held, marketValue: held ? r2(mv) : 0,
      portfolioBucket: base.portfolioBucket || FOREIGN, latestPrice: null, latestPriceDate: null, updatedAt: now });
  }
  function fresh(tk) { return { canonicalSymbol: tk, assetName: tk, assetType: "" }; }

  // the row after a fill → { row (null = not touched), stock (baht applied, + in / − out), units, removed, created, missing }
  //   nowThb = the page's latest close × rate for this stock (null = not known)
  function applyRow(row, eff, now, nowThb) {
    var held = isObj(row) && !!row.isHolding, mv = heldValue(row), anchor = anchorOf(row);
    var per = anchor || pos(nowThb) || pos(eff.pxThb);
    function done(r, stock, removed, created) { return { row: r, stock: r2(stock), units: per && stock ? r6(Math.abs(stock) / per) : null, removed: removed, created: created, missing: false }; }
    if (eff.side === "buy") return done(written(isObj(row) ? row : fresh(eff.ticker), mv + eff.thb, true, now), eff.thb, false, !held);
    if (!held) return { row: null, stock: 0, units: null, removed: false, created: false, missing: true };
    if (eff.sellAll && anchor && pos(eff.qty)) {   // the record's shares at the row's own price
      var worth = eff.qty * anchor;
      if (worth >= mv * (1 - SNAP)) return done(written(row, 0, false, now), -mv, true, false);
      return done(written(row, mv - worth, true, now), -worth, false, false);
    }
    var left = mv - eff.thb;
    if (left <= 0 || (eff.sellAll && left < SNAP_ALL * mv)) return done(written(row, 0, false, now), -mv, true, false);
    return done(written(row, left, true, now), -eff.thb, false, false);
  }
  // the row with a marker's stock taken back → { row, stock, removed, missing } · nowThb as applyRow
  function undoRow(row, marker, now, nowThb) {
    var s = isObj(marker) && typeof marker.stock === "number" && isFinite(marker.stock) ? marker.stock : 0;
    var held = isObj(row) && !!row.isHolding, mv = heldValue(row), units = isObj(marker) ? pos(marker.units) : null;
    if (s === 0) return { row: null, stock: 0, removed: false, missing: false };
    // what the fill's part is worth at a THB price now — its shares × that price, unless that looks like a split
    function worth(per) {
      if (!units || !per) return Math.abs(s);
      var w = units * per, k = w / Math.abs(s);
      return k >= SPLIT_BAND[0] && k <= SPLIT_BAND[1] ? w : Math.abs(s);
    }
    if (s < 0) {   // a sale taken back: what it took out goes back in
      var back = worth(held ? anchorOf(row) : pos(nowThb));
      return { row: written(isObj(row) ? row : fresh(upper(marker.ticker)), mv + back, true, now), stock: r2(back), removed: false, missing: false };
    }
    if (!held) return { row: null, stock: 0, removed: false, missing: true };
    var take = worth(anchorOf(row)), left = mv - take;
    if (left <= 0 || (marker.created === true && left < SNAP * mv)) return { row: written(row, 0, false, now), stock: r2(-mv), removed: true, missing: false };
    return { row: written(row, left, true, now), stock: r2(-take), removed: false, missing: false };
  }
  // did PM get anything from this marker?
  function applied(m) {
    if (!isObj(m) || typeof m.ticker !== "string" || !m.ticker || typeof m.stock !== "number" || !isFinite(m.stock)) return false;
    return m.stock !== 0 || (typeof m.cash === "number" && isFinite(m.cash) && m.cash !== 0);
  }
  // เงินสดรอซื้อ after undoing a marker's cash and applying a fill → { cash (null = never entered), applied, undone, short,
  //   undoShort (a sale's cash already spent: what could not be taken back — review I10) }
  function cashMove(cash, undo, eff) {
    var c0 = cashOf(cash);
    if (c0 === null) return { cash: null, applied: null, undone: null, short: 0, undoShort: 0 };
    var c1 = c0, undone = null, undoShort = 0;
    if (isObj(undo) && typeof undo.cash === "number" && isFinite(undo.cash) && undo.cash !== 0) {
      c1 = Math.max(0, c0 - undo.cash); undone = r2(c1 - c0); undoShort = r2(Math.max(0, undo.cash - c0));
    }
    var a = null, short = 0;
    if (isObj(eff)) {
      if (eff.side === "buy") { a = -Math.min(eff.thb, c1); short = r2(eff.thb + a); }
      else a = eff.thb;
      a = r2(a);
    }
    return { cash: r2(c1 + (a || 0)), applied: a, undone: undone, short: short, undoShort: undoShort };
  }

  function newRowId() {
    try { if (root && root.crypto && typeof root.crypto.randomUUID === "function") return root.crypto.randomUUID(); } catch (e) { /* the fallback */ }
    return "fs-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }
  // portfolio-manager-page.js withForeignRow: the latest quarter's foreign-stock row = PM's sleeve (pm mode only)
  function foreignRow(FS, doc, holdings, now) {
    if (!FS || typeof FS.applyToDoc !== "function") return doc;
    var out = FS.applyToDoc(doc, holdings, { mark: false, now: Date.parse(now) });
    if (out === doc || !out || !out.quarters) return doc;
    var key = FS.latestKeyOf ? FS.latestKeyOf(out) : null;
    var q = key ? out.quarters[key] : null;
    var before = key && doc.quarters[key] && Array.isArray(doc.quarters[key].assets) ? doc.quarters[key].assets : [];
    var wasNew = !before.some(function (a) { return a && a.type === FOREIGN; });
    var rows = q && Array.isArray(q.assets) ? q.assets : [];
    for (var i = 0; i < rows.length; i++) {
      var a = rows[i];
      if (!a || a.type !== FOREIGN) continue;
      if (!a.id) a.id = newRowId();
      if (wasNew && !a.createdAt) { a.createdAt = now; a.updatedAt = null; }
      break;
    }
    return out;
  }
  function patchSnapshot(S, next) {
    try {
      if (!S || typeof S.read !== "function" || typeof S.write !== "function") return;
      var snap = S.read();
      if (!isObj(snap)) return;
      var out = copy(snap), old = snap.portfolioStatus;
      var ps = isObj(old) && Object.prototype.hasOwnProperty.call(old, "data") ? copy(old) : {};
      ps.data = next;
      out.portfolioStatus = ps;
      S.write(out);
    } catch (e) { /* a copy only — the server has the document */ }
  }
  function findIn(list, keys) {
    for (var k = 0; k < keys.length; k++) {
      for (var i = 0; i < list.length; i++) if (rowSym(list[i]) === keys[k]) return i;
      if (keys[k] === "GOOG") for (i = 0; i < list.length; i++) if (rowSym(list[i]) === "GOOGL") return i;
    }
    return -1;
  }
  function failed(msg) { var e = new Error(msg); e.pmWrite = true; return e; }

  // run({ undo: marker | null, apply: effectOf(...) | null, core: PortfolioCore, FS: ForeignSleeve, fetch, snapshot, now(),
  //   thbOf(ticker) → the page's latest close × USD/THB for that stock, or null })
  //   → Promise<{ marker, stock: { state: none|done|partial }, cash: { state: none|done|not-entered|failed, todo, short,
  //       undoShort, error }, holdings, uncertain }>
  //   rejects only when nothing was written (the first row could not be read or written) — e.uncertain = its PUT may have
  //   reached the server (the answer was lost) · uncertain on the answer = the same for a later PUT
  var DEFINITE = /^Unable to save portfolio holding \(/;   // PortfolioCore.updateHolding: the server answered no
  function run(o) {
    o = o || {};
    var core = o.core, now = typeof o.now === "function" ? o.now() : new Date().toISOString();
    var undo = applied(o.undo) ? o.undo : null;
    var eff = isObj(o.apply) && o.apply.ticker ? o.apply : null;
    var out = { marker: null, stock: { state: "none" }, cash: { state: "none", todo: null, short: 0, undoShort: 0, error: null }, holdings: null, uncertain: false };
    if (!undo && !eff) return Promise.resolve(out);
    if (!core || typeof core.updateHolding !== "function") return Promise.reject(failed("PortfolioCore missing"));
    function thbNow(tk) { try { return typeof o.thbOf === "function" ? pos(o.thbOf(canonical(tk))) : null; } catch (e) { return null; } }
    var undoKey = undo && undo.stock !== 0 ? upper(undo.ticker) : null, applyKey = eff ? eff.ticker : null;
    var steps = [];
    if (undoKey && applyKey && (undoKey === applyKey || (undoKey === "GOOGL" && applyKey === "GOOG"))) steps.push({ keys: [undoKey, applyKey], undo: true, apply: true });
    else {
      if (undoKey) steps.push({ keys: [undoKey], undo: true });
      if (applyKey) steps.push({ keys: [applyKey], apply: true });
    }
    var holdings = null, recs = [], broke = null;
    function step(s) {
      var rec = { undo: null, apply: null, sym: null }, sent = false;
      return core.updateHolding(function (list) { holdings = list; return findIn(list, s.keys); }, function (rowIn) {
        var cur = rowIn;
        if (s.undo) { rec.undo = undoRow(cur, undo, now, thbNow(undo.ticker)); if (rec.undo.row) cur = rec.undo.row; }
        if (s.apply) { rec.apply = applyRow(cur, eff, now, thbNow(eff.ticker)); if (rec.apply.row) cur = rec.apply.row; }
        rec.sym = rowSym(cur) || s.keys[s.keys.length - 1];
        if (cur === rowIn) throw NOCHANGE;
        sent = true;   // from here the PUT is on its way
        return cur;
      }).then(function (list) { holdings = list; return rec; }, function (e) {
        if (e === NOCHANGE) return rec;
        var err = e && typeof e === "object" ? e : failed(String(e));
        if (sent && !DEFINITE.test(String(err.message || ""))) err.uncertain = true;
        throw err;
      });
    }
    var chain = Promise.resolve();
    steps.forEach(function (s, i) {
      chain = chain.then(function () {
        if (broke) return null;
        return step(s).then(function (r) { recs[i] = r; }, function (e) { broke = { at: i, error: e }; });
      });
    });
    return chain.then(function () {
      if (broke && broke.at === 0) throw broke.error;   // nothing was written
      var applyRec = null;
      recs.forEach(function (r) { if (r && r.apply) applyRec = r; });
      out.holdings = holdings;
      out.stock.state = broke ? "partial" : "done";
      if (broke && broke.error && broke.error.uncertain) out.uncertain = true;
      var undoCash = undo && typeof undo.cash === "number" && undo.cash !== 0 ? undo : null;
      var cashEff = applyRec ? eff : null;
      // the marker = what PM holds from this fill now · cashFailed: the cash still holds what the old marker put there
      function finish(cashApplied, cashFailed) {
        var whole = !broke && !cashFailed, cashLeft = cashFailed && undoCash ? undoCash.cash : null;
        if (applyRec) {
          var a = applyRec.apply;
          out.marker = { at: now, ticker: applyRec.sym, side: eff.side, thb: eff.thb, all: !!eff.sellAll, stock: a.stock, cash: cashFailed ? cashLeft : cashApplied,
            removed: !!a.removed, created: !!a.created, missing: !!a.missing, units: a.units, whole: whole };
        } else if (eff) {   // the new fill's row could not be written (an edit whose undo went through)
          out.marker = { at: now, ticker: eff.ticker, side: eff.side, thb: eff.thb, all: !!eff.sellAll, stock: 0, cash: cashLeft, removed: false, created: false, missing: false, units: null, whole: false };
        } else if (cashLeft !== null) {   // undone, except the cash
          out.marker = { at: now, ticker: upper(undo.ticker), side: undo.side, thb: undo.thb, all: !!undo.all, stock: 0, cash: cashLeft, removed: false, created: false, missing: false, units: null, whole: false };
        }
        return out;
      }
      if (!undoCash && !cashEff) return finish(null, false);
      var intended = (cashEff ? (eff.side === "buy" ? -eff.thb : eff.thb) : 0) - (undoCash ? undoCash.cash : 0);
      var known = null;
      var lock = typeof core.withDocLock === "function" ? core.withDocLock : function (task) { return task(); };
      var fetchFn = o.fetch || (root && root.fetch);
      // the foreign-stock row needs PM's holdings — read fresh when no row was written here (a cash-only change)
      function holdingsNow() {
        if (holdings) return Promise.resolve(holdings);
        return Promise.resolve().then(function () { return fetchFn("/api/portfolio-holdings", { cache: "no-store" }); }).then(function (r) {
          return r && r.ok ? r.json() : null;
        }).then(function (j) { return j && Array.isArray(j.data) ? j.data : []; }, function () { return []; });
      }
      return lock(function () {
        return Promise.resolve().then(function () { return fetchFn("/api/portfolio", { cache: "no-store" }); }).then(function (r) {
          if (!r || !r.ok) throw failed("อ่านข้อมูลพอร์ตไม่ได้ (HTTP " + (r ? r.status : "?") + ")");
          return r.json();
        }).then(function (j) {
          var data = j && (j.data || (j.quarters ? j : null));
          // a document with no quarters PUT whole would wipe the portfolio
          if (!isObj(data) || !isObj(data.quarters) || !Object.keys(data.quarters).length) throw failed("เซิร์ฟเวอร์ตอบข้อมูลพอร์ตที่ไม่มีไตรมาส จึงไม่ส่งทับ");
          var c0 = cashOf(data.foreignSleeve && data.foreignSleeve.cash);
          var mv = cashMove(c0, undoCash, cashEff);
          if (mv.cash === null) { out.cash.state = "not-entered"; return null; }
          known = { c0: c0, mv: mv };
          if (mv.cash === c0) { out.cash.state = "done"; out.cash.short = mv.short; out.cash.undoShort = mv.undoShort; return mv.applied; }
          return holdingsNow().then(function (list) {
            var next = {};
            Object.keys(data).forEach(function (k) { next[k] = data[k]; });
            next.foreignSleeve = { cash: mv.cash, updatedAt: now };
            next = foreignRow(o.FS, next, list, now);
            var put = null;
            try { put = fetchFn("/api/portfolio", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ data: next }) }); } catch (e) { put = Promise.reject(e); }
            return Promise.resolve(put).then(function (r2x) {
              if (!r2x || !r2x.ok) throw failed("บันทึกเงินสดรอซื้อไม่สำเร็จ (HTTP " + (r2x ? r2x.status : "?") + ")");
              patchSnapshot(o.snapshot, next);
              out.cash.state = "done"; out.cash.short = mv.short; out.cash.undoShort = mv.undoShort;
              return mv.applied;
            }, function (e) {
              out.uncertain = true;   // sent, no answer: the server may have it
              throw e;
            });
          });
        });
      }).then(function (cashApplied) {
        return finish(typeof cashApplied === "number" ? cashApplied : null, false);
      }, function (e) {
        out.cash.state = "failed";
        out.cash.todo = r2(known ? known.mv.cash - known.c0 : intended);
        out.cash.error = String((e && e.message) || e || "");
        return finish(null, true);
      });
    });
  }

  var SystemTradingPmWrite = { VERSION: VERSION, SNAP: SNAP, SNAP_ALL: SNAP_ALL, effectOf: effectOf, applyRow: applyRow, undoRow: undoRow,
    cashMove: cashMove, applied: applied, run: run, canonical: canonical };
  if (typeof window !== "undefined") window.SystemTradingPmWrite = SystemTradingPmWrite;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTradingPmWrite;
})(typeof window !== "undefined" ? window : this);
