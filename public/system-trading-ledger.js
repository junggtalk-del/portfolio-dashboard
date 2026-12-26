(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading — real fills → round trips → profit in the baht the broker actually took (2026-12-17)
  // spec: docs/superpowers/specs/2026-12-16-system-daily-trading-design.md ("Seventh round")
  //
  // The user (2026-12-17): "อยาก track ได้ด้วยว่า กำไร ขาดทุน แต่ละไม้เท่าไหร่ แล้วรวมทั้งหมด … จุดเข้า อาจจะเข้าไม่ได้ตามราคาจริงๆ
  //   แล้วก็ จำนวนที่เข้าก็ ไม่ได้เป็น % เป๊ะๆ" — and then chose: keep the fills with Decision Journal's trades · one ไม้ = a
  //   round trip · baht as the broker took it · also price vs the signal, the win rate, and "the system, exactly".
  //
  // A fill = one Decision Journal trade (doc "journal" · trades[]) tagged source "sdt":
  //   { id, createdAt, date, symbol, side buy|sell, qty, price (USD a share), thb (the baht the broker took for a buy /
  //     paid for a sell, fees included), signal: { date, close, action, thb, shares } | null, deletedAt? }
  //   signal = the scan row it was recorded from: its close (USD) and what the system said to trade (baht, shares).
  // Order: date · within one stock's day the order typed (createdAt) — a sell-out and a buy-back that day are two round
  //   trips — unless that order would sell shares not yet held, then that day's buys first (DecisionJournal's rule).
  // One round trip per stock from 0 shares back to 0 (< EPS) — a REDUCE 50% or a top-up inside it stays inside it.
  //   closed: pnlThb = baht in − baht out, exactly · realized on the way out by average baht cost
  //   open:   floating ≈ shares × the latest close × today's USD/THB − the baht cost left (an estimate: ECB, not the
  //           broker) · no price or no rate = null, and then the summary's floating and total are null too
  //   pnlPct = pnlThb ÷ all the baht bought in that round trip (my call, stated on the page)
  // Against the signal, per fill: slipPct (+ = worse: paid more / got less than the signal's close) · sizeRatio = the
  //   baht ÷ the baht the system said. Per round trip, "exact" — in USD, price only (no fx, no fees), three ways:
  //   actual (the real shares and prices) · atSignal (the real shares at the signal's close) · system (the system's
  //   buy sizes, each sell the same fraction of its own holding, at the signal's close) → priceEffectUsd, sizeEffectUsd.
  // 2026-12-24 (sdtl-2) — fills recorded in baht only (px "signal"): price = the signal's close, qty = baht ÷ (close × fx) ·
  //   no price slip for them (est on the view · exact.priceReal false when no fill in the round trip has a real price) ·
  //   pm (what AI Portfolio Manager got — system-trading-pm-write.js), pmWant and all ride along on the view for the card ·
  //   a sell with all: true (ขายหมด) sells what the round trip holds then — its stored qty is only what was held when it
  //   was saved (shares worked out from baht move when an earlier fill is edited; the round trip still closes).
  // Nothing that is not a number becomes 0: a broken fill is skipped with a warning (deleted / untagged: silently).
  // Pure: no DOM, no network, no storage, does not change what it is given.
  // Browser: window.SystemTradingLedger · Node: module.exports. ES5 only.
  // ============================================================

  var VERSION = "sdtl-3";   // 2026-12-26: + dipsOf (Dip)
  var EPS = 1e-6;   // fewer shares than this left = none (fractional shares: 0.3 + 0.6 − 0.9 is not quite 0)

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  // a number, or text that is a plain decimal (" 2.5 " · ".5" · "-3") · null / "" / " " / [] / {} / NaN → null · and,
  //   stricter than decision-journal-engine.js toNum, text only a program reads as a number ("0x10" · "1e2" ·
  //   "Infinity" · "1,000") → null: a stored share count or price is never guessed
  function toNum(v) {
    var n;
    if (typeof v === "number") n = v;
    else if (typeof v === "string" && /^\s*-?(?:\d+\.?\d*|\.\d+)\s*$/.test(v)) n = Number(v);
    else return null;
    return isFinite(n) ? n : null;
  }
  function pos(v) { var n = toNum(v); return n !== null && n > 0 ? n : null; }
  function isYmd(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + "T00:00:00Z");
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }
  // the watchlist's spelling: trimmed, upper case · GOOGL is kept as GOOG (system-trading-store TickerOps, PM)
  function canonical(raw) {
    if (typeof raw !== "string") return "";
    var s = raw.replace(/^\s+|\s+$/g, "").toUpperCase().replace(/[^A-Z0-9.^-]/g, "");
    return s === "GOOGL" ? "GOOG" : s;
  }
  function isSdt(tr) { return isObj(tr) && tr.source === "sdt" && !tr.deletedAt; }

  function signalOf(s) {
    if (!isObj(s)) return null;
    var close = pos(s.close);
    if (close === null) return null;
    return { date: isYmd(s.date) ? s.date : null, close: close, action: typeof s.action === "string" ? s.action : null,
      thb: pos(s.thb), shares: pos(s.shares) };
  }

  // a tagged trade → a fill, or null when something it needs is missing
  function normalize(tr, idx) {
    if (!isSdt(tr)) return null;
    var ticker = canonical(tr.symbol);
    var qty = pos(tr.qty), price = pos(tr.price), thb = pos(tr.thb);
    if (typeof tr.id !== "string" || tr.id === "" || ticker === "" || !isYmd(tr.date)) return null;
    if (tr.side !== "buy" && tr.side !== "sell") return null;
    if (qty === null || price === null || thb === null) return null;
    return { id: tr.id, ticker: ticker, date: tr.date, createdAt: typeof tr.createdAt === "string" ? tr.createdAt : "",
      side: tr.side, qty: qty, price: price, thb: thb, signal: signalOf(tr.signal),
      note: typeof tr.note === "string" ? tr.note : "", idx: idx,
      est: tr.px === "signal", pm: isObj(tr.pm) ? tr.pm : null, pmWant: tr.pmWant === true ? true : tr.pmWant === false ? false : null,
      all: tr.side === "sell" && tr.all === true };
  }
  // the order fills were typed in (createdAt, then their place in the list)
  function typed(a, b) {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.idx - b.idx;
  }
  function buysFirst(a, b) { return a.side !== b.side ? (a.side === "buy" ? -1 : 1) : typed(a, b); }
  // Order: by date · within one stock's day, the order they were typed in — so a sell-out and a buy-back on the same day
  //   are two round trips — unless that order would sell shares not yet held (a same-day buy typed after its sell), then
  //   that day's buys go first (DecisionJournal's own rule). Each stock is judged on its own holding; f.seq is the place.
  function arrange(list) {
    var by = Object.create(null);
    list.forEach(function (f) { (by[f.ticker] = by[f.ticker] || []).push(f); });
    Object.keys(by).forEach(function (tk) {
      var fs = by[tk].slice().sort(function (a, b) { return a.date !== b.date ? (a.date < b.date ? -1 : 1) : typed(a, b); });
      var held = 0, i = 0;
      while (i < fs.length) {
        var j = i;
        while (j < fs.length && fs[j].date === fs[i].date) j++;
        var day = fs.slice(i, j), h = held, ok = true;
        day.forEach(function (f) { if (f.side === "buy") h += f.qty; else { var q = f.all ? h : f.qty; if (q > h + EPS) ok = false; h = Math.max(0, h - q); } });
        if (!ok) day.sort(buysFirst);
        day.forEach(function (f, k) { f.seq = k; if (f.side === "buy") held += f.qty; else held = Math.max(0, held - (f.all ? held : f.qty)); });
        i = j;
      }
    });
    return list.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.ticker !== b.ticker) return a.ticker < b.ticker ? -1 : 1;
      return a.seq - b.seq;
    });
  }
  function labelOf(tr) {
    var tk = isObj(tr) ? canonical(tr.symbol) : "";
    if (tk) return tk;
    return isObj(tr) && typeof tr.id === "string" && tr.id ? tr.id : "ไม้ไม่มีชื่อ";
  }
  // { list: fills in order, warnings }
  function live(trades) {
    var out = { list: [], warnings: [] };
    (Array.isArray(trades) ? trades : []).forEach(function (tr, i) {
      if (!isSdt(tr)) return;
      var f = normalize(tr, i);
      if (!f) { out.warnings.push(labelOf(tr) + ": ข้อมูลไม้ไม่ครบหรือไม่ถูกต้อง (ต้องมีวันที่ · ซื้อ/ขาย · จำนวน · ราคา · ยอดบาท) ไม่ได้นำมาคิด"); return; }
      out.list.push(f);
    });
    arrange(out.list);
    return out;
  }
  function sorted(trades) { return live(trades).list; }

  function slipOf(f) {
    if (!f.signal || f.est) return null;   // a baht-only fill's price is the signal's close: no slip to tell
    var r = f.price / f.signal.close;
    return (f.side === "buy" ? r - 1 : 1 - r) * 100;
  }

  // USD, price only — the three ways of one round trip (see the header) · null when it cannot be told
  function exactOf(c, price) {
    var fills = c.fills, i, f;
    for (i = 0; i < fills.length; i++) if (!fills[i].signal) return null;
    if (c.open && !price) return null;
    var canSys = true;
    for (i = 0; i < fills.length; i++) if (fills[i].side === "buy" && fills[i].signal.shares === null) canSys = false;
    var a = { buy: 0, sell: 0 }, s = { buy: 0, sell: 0 }, y = { buy: 0, sell: 0 };
    var heldA = 0, heldY = 0;
    for (i = 0; i < fills.length; i++) {
      f = fills[i];
      var px = f.signal.close;
      if (f.side === "buy") {
        a.buy += f.qty * f.price; s.buy += f.qty * px; heldA += f.qty;
        if (canSys) { y.buy += f.signal.shares * px; heldY += f.signal.shares; }
      } else {
        var q = f.usedQty;
        a.sell += q * f.price; s.sell += q * px;
        if (canSys) { var part = heldA > 0 ? heldY * (q / heldA) : 0; y.sell += part * px; heldY -= part; }
        heldA -= q;
      }
    }
    var mark = c.open ? price.close : 0;
    function way(w, held) {
      var pnl = w.sell + held * mark - w.buy;
      return { pnlUsd: pnl, pct: w.buy > 0 ? pnl / w.buy * 100 : null };
    }
    var actual = way(a, c.open ? heldA : 0), atSignal = way(s, c.open ? heldA : 0), system = canSys ? way(y, c.open ? heldY : 0) : null;
    return { actual: actual, atSignal: atSignal, system: system, priceEffectUsd: actual.pnlUsd - atSignal.pnlUsd,
      sizeEffectUsd: system ? atSignal.pnlUsd - system.pnlUsd : null,
      priceReal: fills.some(function (x) { return !x.est; }) };
  }

  function round2(v) { return Math.round(v * 100) / 100; }
  function mean(list) { if (!list.length) return null; var s = 0; list.forEach(function (v) { s += v; }); return s / list.length; }

  // cycles(trades, { prices: { TICKER: { close, date } }, fx: USD/THB }) → { cycles, warnings, problems, summary }
  function cycles(trades, opts) {
    var o = isObj(opts) ? opts : {};
    var prices = isObj(o.prices) ? o.prices : {};
    var fx = typeof o.fx === "number" && isFinite(o.fx) && o.fx > 0 ? o.fx : null;
    var lt = live(trades);
    var warnings = lt.warnings.slice(), problems = [];
    var open = Object.create(null), list = [];
    lt.list.forEach(function (f) {
      var c = open[f.ticker];
      if (f.all && c && c.qty > EPS) f.qty = c.qty;
      var view = { id: f.id, date: f.date, side: f.side, qty: f.qty, price: f.price, thb: f.thb, usedQty: f.qty, usedThb: f.thb,
        heldBefore: c ? c.qty : 0, signal: f.signal, slipPct: slipOf(f), sizeRatio: f.signal && f.signal.thb ? f.thb / f.signal.thb : null,
        note: f.note, oversold: false, est: f.est, pm: f.pm, pmWant: f.pmWant, all: f.all };
      if (f.side === "buy") {
        if (!c) {
          c = { ticker: f.ticker, open: true, start: f.date, end: null, fills: [], boughtThb: 0, soldThb: 0, qty: 0, costThb: 0,
            realizedThb: 0, markThb: null, unrealizedThb: null, pnlThb: null, pnlPct: null, price: null, oversold: false, exact: null };
          open[f.ticker] = c; list.push(c);
        }
        c.fills.push(view); c.qty += f.qty; c.costThb += f.thb; c.boughtThb += f.thb;
        return;
      }
      if (!c || c.qty <= EPS) {
        warnings.push(f.ticker + ": ขาย " + f.date + " ตอนที่ไม่มีหุ้นถืออยู่ในบันทึก ไม่ได้นำมาคิด");
        problems.push({ id: f.id, why: "orphan" });
        return;
      }
      if (f.qty > c.qty + EPS) {
        view.oversold = true; c.oversold = true;
        view.usedQty = c.qty; view.usedThb = f.thb * c.qty / f.qty;
        warnings.push(f.ticker + ": ขาย " + f.date + " มากกว่าที่ถืออยู่ในบันทึก — คิดเท่าที่ถือ");
        problems.push({ id: f.id, why: "oversell" });
      }
      var out = c.costThb * (view.usedQty / c.qty);
      c.realizedThb += view.usedThb - out; c.costThb -= out; c.qty -= view.usedQty; c.soldThb += view.usedThb;
      c.fills.push(view);
      if (c.qty <= EPS) { c.qty = 0; c.costThb = 0; c.open = false; c.end = f.date; delete open[f.ticker]; }
    });

    list.forEach(function (c) {
      if (!c.open) {
        c.pnlThb = c.soldThb - c.boughtThb; c.realizedThb = c.pnlThb; c.unrealizedThb = 0;
      } else {
        var p = isObj(prices[c.ticker]) ? prices[c.ticker] : null;
        var close = p && typeof p.close === "number" && isFinite(p.close) && p.close > 0 ? p.close : null;
        c.price = close !== null ? { close: close, date: isYmd(p.date) ? p.date : null } : null;
        if (close !== null && fx !== null) {
          c.markThb = c.qty * close * fx; c.unrealizedThb = c.markThb - c.costThb; c.pnlThb = c.realizedThb + c.unrealizedThb;
        }
      }
      c.pnlPct = c.pnlThb !== null && c.boughtThb > 0 ? c.pnlThb / c.boughtThb * 100 : null;
      c.exact = exactOf(c, c.price);
    });
    list.sort(function (a, b) { return a.start !== b.start ? (a.start < b.start ? -1 : 1) : (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0); });

    var s = { realizedThb: 0, unrealizedThb: 0, totalThb: null, totalPct: null, boughtThb: 0, open: 0, closed: 0, wins: 0, losses: 0, flats: 0,
      avgWinThb: null, avgWinPct: null, avgLossThb: null, avgLossPct: null, buySlipPct: null, buySlipN: 0, sellSlipPct: null, sellSlipN: 0,
      sizeRatio: null, sizeN: 0 };
    var winT = [], winP = [], lossT = [], lossP = [], bs = [], ss = [], sz = [];
    list.forEach(function (c) {
      s.realizedThb += c.realizedThb; s.boughtThb += c.boughtThb;
      if (c.open) {
        s.open++;
        if (s.unrealizedThb !== null) s.unrealizedThb = c.unrealizedThb === null ? null : s.unrealizedThb + c.unrealizedThb;
      } else {
        s.closed++;
        var r = round2(c.pnlThb);
        if (r > 0) { s.wins++; winT.push(c.pnlThb); winP.push(c.pnlPct); }
        else if (r < 0) { s.losses++; lossT.push(c.pnlThb); lossP.push(c.pnlPct); }
        else s.flats++;
      }
      c.fills.forEach(function (f) {
        if (f.slipPct !== null) (f.side === "buy" ? bs : ss).push(f.slipPct);
        if (f.sizeRatio !== null) sz.push(f.sizeRatio);
      });
    });
    s.avgWinThb = mean(winT); s.avgWinPct = mean(winP); s.avgLossThb = mean(lossT); s.avgLossPct = mean(lossP);
    s.buySlipPct = mean(bs); s.buySlipN = bs.length; s.sellSlipPct = mean(ss); s.sellSlipN = ss.length; s.sizeRatio = mean(sz); s.sizeN = sz.length;
    if (s.unrealizedThb !== null) {
      s.totalThb = s.realizedThb + s.unrealizedThb;
      s.totalPct = s.boughtThb > 0 ? s.totalThb / s.boughtThb * 100 : null;
    }
    return { cycles: list, warnings: warnings, problems: problems, summary: s };
  }

  // check(trades, candidate) → { ok, why, held } before a fill is saved (a new one, or an edit of the one with its id)
  //   why "invalid" (a field is missing) · "oversell" (sells more than held then — held = what was) ·
  //   "breaks-later" (an edit leaves a later sell with too little held)
  function check(trades, candidate) {
    var cand = isObj(candidate) ? candidate : null;
    if (!cand || !normalize(cand, 0)) return { ok: false, why: "invalid", held: null };
    var base = (Array.isArray(trades) ? trades : []).filter(isSdt);
    var before = Object.create(null);
    cycles(base).problems.forEach(function (p) { before[p.id] = true; });
    var next = base.filter(function (tr) { return tr.id !== cand.id; }).concat([cand]);
    var res = cycles(next), held = null, mine = null;
    res.cycles.forEach(function (c) { c.fills.forEach(function (f) { if (f.id === cand.id) mine = f; }); });
    for (var i = 0; i < res.problems.length; i++) {
      var p = res.problems[i];
      if (p.id === cand.id) {
        held = mine ? mine.heldBefore : 0;
        return { ok: false, why: "oversell", held: held < EPS ? 0 : held };
      }
    }
    for (i = 0; i < res.problems.length; i++) if (!before[res.problems[i].id]) return { ok: false, why: "breaks-later", held: null };
    return { ok: true, why: null, held: mine ? mine.heldBefore : null };
  }

  // untagged(trades, tickers) → the journal's own trades that could be the system's: watchlist stocks, not in baht,
  //   not tagged, not deleted (the originals, for "count it as the system's")
  function untagged(trades, tickers) {
    if (!Array.isArray(trades) || !Array.isArray(tickers)) return [];
    var want = tickers.map(canonical);
    return trades.filter(function (tr) {
      return isObj(tr) && !tr.deletedAt && tr.source !== "sdt" && tr.currency !== "THB" && want.indexOf(canonical(tr.symbol)) >= 0;
    });
  }

  // 2026-12-26 — Dip (docs/superpowers/specs/2026-12-26-model7c-dip-design.md): the dip tranches the fills hold, for the
  //   engine's `dips` / `dipExits`. A fill from a DIP tile (signal.action "DIP") opens its stock's tranche or adds to it · one
  //   from a DIPSELL tile closes it whole (fills are typed in baht: their shares never net to exactly 0) · a sell that empties
  //   the stock (ขายหมด, or back to 0) closes it too · a main sell never touches the dip part, but the dip part is never more
  //   than what is held (its cost cut in step). In the fills' order (sorted — DecisionJournal's rule).
  //   → { open: { TICKER: { shares, since: its first buy's date, costThb, held } }, exits: { TICKER: the date its last tranche
  //   closed }, soldOut: { TICKER: the date its holding was last sold off } }
  //   final review (2026-12-26): held = the stock's shares the fills hold (the tranche's share of the holding, in shares of
  //   the same stock — C1) · soldOut: a sell that leaves nothing, or a ขาย Dip of a tranche that was the whole holding (its
  //   baht-typed shares never net to exactly 0 — nothing is left held then) — a DIP's run counts from that day (I2)
  function dipsOf(trades) {
    var held = Object.create(null), open = {}, exits = {}, soldOut = {};
    sorted(trades).forEach(function (f) {
      var tk = f.ticker, h = held[tk] || 0, act = f.signal ? f.signal.action : null, o = open[tk];
      if (f.side === "buy") {
        held[tk] = h + f.qty;
        if (act !== "DIP") return;
        if (o) { o.shares += f.qty; o.costThb = round2(o.costThb + f.thb); } else open[tk] = { shares: f.qty, since: f.date, costThb: f.thb };
        return;
      }
      held[tk] = Math.max(0, h - (f.all ? h : Math.min(f.qty, h)));
      if (o && act === "DIPSELL" && o.shares >= h - EPS) held[tk] = 0;   // the tranche was all of it: sold off
      if (h >= EPS && held[tk] < EPS) soldOut[tk] = f.date;
      if (!o) return;
      if (act === "DIPSELL" || held[tk] < EPS) { delete open[tk]; exits[tk] = f.date; return; }
      if (o.shares > held[tk]) { o.costThb = round2(o.costThb * held[tk] / o.shares); o.shares = held[tk]; }
    });
    Object.keys(open).forEach(function (tk) { open[tk].held = held[tk]; });
    return { open: open, exits: exits, soldOut: soldOut };
  }

  var SystemTradingLedger = { VERSION: VERSION, EPS: EPS, isSdt: isSdt, canonical: canonical, cycles: cycles, check: check, untagged: untagged, dipsOf: dipsOf,
    _internal: { toNum: toNum, normalize: normalize, sorted: sorted, signalOf: signalOf, isYmd: isYmd } };
  if (typeof window !== "undefined") window.SystemTradingLedger = SystemTradingLedger;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTradingLedger;
})(typeof window !== "undefined" ? window : this);
