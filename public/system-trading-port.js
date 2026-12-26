(function (root) {
  "use strict";
  // ============================================================
  // System Daily Trading — the real portfolio vs the system's own portfolio (2026-12-19)
  // spec: docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md
  //
  // The user: "เทียบ port ที่ฉันได้คำแนะนำ แล้วฉัน action เอง กับ port ที่ระบบบันทึกตามระบบเลย" — and then decided:
  //   · both portfolios start from what AI Portfolio Manager holds now (share counts + the sleeve's cash), the same day
  //   · the real portfolio IS what PM holds, recorded on every day the book is written
  //   · the system acts on Model 7C by itself, every trade written in a permanent book (never recomputed)
  //   · the system trades at the close of the trading day AFTER its signal (the earliest anyone can act on it)
  //   · the system pays 0.3% of every trade (fees + slippage — "จะได้แฟร์ กับ port ที่ฉันเทรดจริง")
  //   · money in / out is recorded and goes into both · no SGOV — it is cash
  //
  // A run (the server doc ?doc=sdtport keeps one):
  //   { id, startedAt, d0, startRate,
  //     start: { holdings: { TICKER: shares }, cashThb, flat: { TICKER: thb }, closes: { TICKER: close }, fromValue: [TICKER] },
  //     settings: [...], flows: [...], splits: [...], book: [{ date, settingsId, writtenAt, closes, system: { value, cashThb,
  //     trades, orders }, real, ... }] }
  //   flat = a holding with no US-dollar close: kept at PM's baht value, never traded.
  // One book day (stepSystem): money in / out → yesterday's orders carried out at today's close × today's rate, sells
  //   first, 0.3% on each → today's orders decided by SystemTrading.scan as it is, on the system's own holdings.
  // 2026-12-26 — the Dip rule (spec 2026-12-26-model7c-dip-design.md): the system's tranches come from its own book (a
  //   trade why DIP opens / adds · why DIPSELL, or a sell to 0, closes it and keeps the day for the reset · any other sell
  //   leaves no more dip than shares — SystemTradingLedger.dipsOf's rules) · the engine gets them in money (tranche shares ×
  //   close × rate ÷ the value) · orders DIP (buy, after every other buy: the dip takes the cash last) and DIPSELL (sell the
  //   tranche) · a main SELL keeps an unarmed tranche (order.keep) · an armed one goes with that SELL (one trade).
  // Nothing that is not a number becomes 0. Pure: no DOM, no network, no storage, never changes what it is given.
  // Browser: window.SystemTradingPort · Node: module.exports. ES5 only.
  // ============================================================

  var VERSION = "sdtp-3";             // 2026-12-26: + the Dip rule (tranches · DIP / DIPSELL orders · SELL keep)
  var COST = 0.003;                 // the user, 2026-12-19: fees + slippage, 0.3% of every trade's value
  var DAY_MS = 86400000;
  var EPS = 1e-9;

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  // a JS number or a plain decimal ("12", "-3.5") — never "1e2", " ", "", [], NaN
  function num(v) {
    var n = typeof v === "number" ? v : typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
    return isFinite(n) ? n : null;
  }
  function pos(v) { var n = num(v); return n != null && n > 0 ? n : null; }
  function round2(v) { return Math.round(v * 100) / 100; }
  function floor2(v) { return Math.floor(v * 100 + 1e-9) / 100; }
  function ceil4(v) { return Math.ceil(v * 10000 - 1e-9) / 10000; }
  function round4(v) { return Math.round(v * 10000) / 10000; }
  function isDay(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function dayMs(d) { return Date.parse(d + "T00:00:00Z"); }
  function copy(o) { var out = {}; Object.keys(o || {}).forEach(function (k) { out[k] = o[k]; }); return out; }
  function engine() {
    var e = root && root.SystemTrading ? root.SystemTrading : null;
    if (!e && typeof require === "function") { try { e = require("./system-trading-engine.js"); } catch (x) { e = null; } }
    if (!e) throw new Error("SystemTrading missing — load system-trading-engine.js before system-trading-port.js");
    return e;
  }

  // rates = { "YYYY-MM-DD": THB per USD } → the rate on `date`, or the last earlier one (a weekend, an ECB holiday) · null
  function rateOn(rates, date) {
    if (!isObj(rates) || !isDay(date)) return null;
    var best = null, bestDay = null;
    Object.keys(rates).forEach(function (d) {
      if (!isDay(d) || d > date) return;
      var r = pos(rates[d]);
      if (r != null && (bestDay == null || d > bestDay)) { best = r; bestDay = d; }
    });
    return best;
  }
  // series = { TICKER: [[date, close]] } oldest first → the close on `date` or the last earlier one · null
  function closeOn(series, ticker, date) {
    var s = isObj(series) && Array.isArray(series[ticker]) ? series[ticker] : null;
    if (!s || !isDay(date)) return null;
    for (var i = s.length - 1; i >= 0; i--) {
      var b = s[i];
      if (!Array.isArray(b) || typeof b[0] !== "string" || b[0].slice(0, 10) > date) continue;
      var c = pos(b[1]);
      if (c != null) return c;
    }
    return null;
  }
  // the close ON `date` (no earlier one) · null
  function closeAt(series, ticker, date) {
    var s = isObj(series) && Array.isArray(series[ticker]) ? series[ticker] : null;
    if (!s) return null;
    for (var i = s.length - 1; i >= 0; i--) {
      var b = s[i];
      if (Array.isArray(b) && typeof b[0] === "string" && b[0].slice(0, 10) === date) return pos(b[1]);
    }
    return null;
  }

  // ---------------------------------------------------------------- the start
  // { id, now (ms), sleeve: SystemTradingPM.sharesOf(...), series, rates, d0, cashThb? } → { ok: true, run } | { ok: false, why }
  //   why: bad-cash (a cash amount given that is not a number ≥ 0) · no-cash · no-rate · no-price:T · no-value:T · no-holdings
  //   SGOV → cash at D0 (shares × close × rate; PM's baht value when it has no close) · priced: false → flat at PM's
  //   value · no share count → PM's value ÷ (close × rate), listed in fromValue
  function startRun(input) {
    input = isObj(input) ? input : {};
    var sleeve = isObj(input.sleeve) ? input.sleeve : null, d0 = input.d0;
    if (!sleeve || !Array.isArray(sleeve.holdings) || !isDay(d0)) return { ok: false, why: "no-holdings" };
    var cash;
    if (input.cashThb !== undefined && input.cashThb !== null) {
      cash = num(input.cashThb);
      if (cash == null || cash < 0) return { ok: false, why: "bad-cash" };
    } else {
      cash = num(sleeve.cashThb);
      if (cash == null || cash < 0) return { ok: false, why: "no-cash" };
    }
    var rate = rateOn(input.rates, d0);
    if (rate == null) return { ok: false, why: "no-rate" };
    var holdings = {}, flat = {}, closes = {}, fromValue = [], why = null;
    sleeve.holdings.some(function (h) {
      if (!isObj(h) || typeof h.ticker !== "string" || !h.ticker) return false;
      var tk = h.ticker, q = pos(h.quantity), v = pos(h.valueThb);
      if (tk === "SGOV") {
        var cs = closeOn(input.series, tk, d0);
        if (q != null && cs != null) cash += q * cs * rate;
        else if (v != null) cash += v;
        else { why = "no-price:" + tk; return true; }
        return false;
      }
      if (h.priced === false) {
        if (v == null) { why = "no-value:" + tk; return true; }
        flat[tk] = (flat[tk] || 0) + v;
        return false;
      }
      var c = closeOn(input.series, tk, d0);
      if (c == null) { why = "no-price:" + tk; return true; }
      var shares = q;
      if (shares == null) {
        if (v == null) { why = "no-value:" + tk; return true; }
        shares = round4(v / (c * rate));
        fromValue.push(tk);
      }
      holdings[tk] = (holdings[tk] || 0) + shares;
      closes[tk] = c;
      return false;
    });
    if (why) return { ok: false, why: why };
    cash = round2(cash);
    if (!Object.keys(holdings).length && !Object.keys(flat).length && !(cash > 0)) return { ok: false, why: "no-holdings" };
    var now = num(input.now);
    return { ok: true, run: {
      id: String(input.id || ""), startedAt: new Date(now != null ? now : 0).toISOString(), d0: d0, startRate: rate,
      start: { holdings: holdings, cashThb: cash, flat: flat, closes: closes, fromValue: fromValue },
      settings: [], flows: [], splits: [], book: [] } };
  }

  // ---------------------------------------------------------------- splits (kept as run.splits, applied in the math only)
  // Yahoo's closes are split-adjusted backwards, so every count is brought to today's basis: a count written on day d
  // (start = D0) × every recorded split of that stock dated after d. The book itself is never rewritten.
  var SPLIT_RATIOS = [1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50];
  var AGREE = 0.02;                 // a kept close within 2% of today's series agrees (Yahoo's small revisions)
  var SNAP = 0.02;                  // a gap within 2% of a split ratio (or its inverse) is that split
  function splitsOf(run) {
    return (isObj(run) && Array.isArray(run.splits) ? run.splits : []).filter(function (s) {
      return isObj(s) && typeof s.ticker === "string" && isDay(s.date) && pos(s.ratio) != null;
    });
  }
  function factor(splits, tk, date) {
    var f = 1;
    splits.forEach(function (s) { if (s.ticker === tk && s.date > date) f *= s.ratio; });
    return f;
  }
  function snapRatio(r) {
    for (var i = 0; i < SPLIT_RATIOS.length; i++) {
      var R = SPLIT_RATIOS[i];
      if (Math.abs(r / R - 1) <= SNAP) return R;
      if (Math.abs(r * R - 1) <= SNAP) return 1 / R;
    }
    return null;
  }

  // ---------------------------------------------------------------- the dip tranches (2026-12-26)
  // { T: { shares, since } } / { T: date } as given → clean copies (a tranche with no share count or no day is no tranche)
  function copyDips(d) {
    var out = {};
    Object.keys(isObj(d) ? d : {}).forEach(function (tk) { var x = d[tk], n = isObj(x) ? pos(x.shares) : null; if (n != null && isDay(x.since)) out[tk] = { shares: n, since: x.since }; });
    return out;
  }
  function copyExits(e) { var out = {}; Object.keys(isObj(e) ? e : {}).forEach(function (tk) { if (isDay(e[tk])) out[tk] = e[tk]; }); return out; }
  // one trade of n shares (today's basis) on `date`, `left` = the shares held after it → the tranches and exits updated in place
  function dipTrade(dip, exits, tk, side, why, n, left, date) {
    var o = dip[tk];
    if (side === "buy") {
      if (why === "DIP") dip[tk] = o ? { shares: round4(o.shares + n), since: o.since } : { shares: round4(n), since: date };
      return;
    }
    if (!o) return;
    if (why === "DIPSELL" || !(left > EPS)) { delete dip[tk]; exits[tk] = date; return; }
    if (o.shares > left) dip[tk] = { shares: round4(left), since: o.since };
  }

  // ---------------------------------------------------------------- the system's holdings from the book
  // (run, upTo?) → { shares: { T: n } in today's basis, cash, flat: { T: thb }, orders: [...] the last day's (today's
  //   basis), lastDate (null = no day yet), dip: { T: { shares (today's basis), since } }, dipExits: { T: date } }
  function systemState(run, upTo) {
    var start = isObj(run) && isObj(run.start) ? run.start : { holdings: {}, cashThb: 0, flat: {} };
    var splits = splitsOf(run), d0 = isObj(run) ? run.d0 : null;
    var shares = {}, cash = num(start.cashThb) || 0, orders = [], lastDate = null, dip = {}, exits = {};
    Object.keys(start.holdings || {}).forEach(function (tk) { var q = num(start.holdings[tk]); if (q != null) shares[tk] = round4(q * factor(splits, tk, d0)); });
    (isObj(run) && Array.isArray(run.book) ? run.book : []).forEach(function (day) {
      if (!isObj(day) || !isDay(day.date) || (upTo && day.date > upTo)) return;
      var sys = isObj(day.system) ? day.system : {};
      (Array.isArray(sys.trades) ? sys.trades : []).forEach(function (tr) {
        var n = num(tr.shares);
        if (n == null || typeof tr.ticker !== "string") return;
        n *= factor(splits, tr.ticker, day.date);
        shares[tr.ticker] = round4((shares[tr.ticker] || 0) + (tr.side === "sell" ? -n : n));
        if (shares[tr.ticker] < EPS) delete shares[tr.ticker];
        dipTrade(dip, exits, tr.ticker, tr.side, tr.why, round4(n), shares[tr.ticker] || 0, day.date);
      });
      var c = num(sys.cashThb);
      if (c != null) cash = c;
      // the orders are in the basis of the day that wrote them
      orders = (Array.isArray(sys.orders) ? sys.orders : []).filter(isObj).map(function (o) {
        var x = copy(o), n = num(o.shares);
        if (n != null) x.shares = round4(n * factor(splits, o.ticker, day.date));
        return x;
      });
      lastDate = day.date;
    });
    return { shares: shares, cash: cash, flat: copy(start.flat), orders: orders, lastDate: lastDate, dip: dip, dipExits: exits };
  }

  // ---------------------------------------------------------------- one book day
  // (state = systemState(...), { date, series, rates, watchlist: the engine's [{ ticker, grade, cap, min, max }], flowThb })
  //   → { trades, orders, shares, cash, value, closes, notes, dip, dipExits (after today's trades) }
  //   notes non-empty (["no-rate"] · ["no-price:T"]) = the day cannot be written yet: nothing traded, nothing decided
  function stepSystem(state, input) {
    state = isObj(state) ? state : {};
    input = isObj(input) ? input : {};
    var date = input.date, series = isObj(input.series) ? input.series : {};
    var shares = copy(state.shares), cash = num(state.cash) || 0, flat = copy(state.flat), dip = copyDips(state.dip), exits = copyExits(state.dipExits);
    var void0 = function (note) { return { trades: [], orders: [], shares: copy(state.shares), cash: num(state.cash) || 0, value: null, closes: {}, notes: [note],
      dip: copyDips(state.dip), dipExits: copyExits(state.dipExits) }; };
    var rate = rateOn(input.rates, date);
    if (rate == null) return void0("no-rate");
    var watch = Array.isArray(input.watchlist) ? input.watchlist : [];
    var inWatch = {};
    watch.forEach(function (w) { if (isObj(w)) inWatch[w.ticker] = true; });
    var trades = [], carried = [], touched = {};
    Object.keys(shares).forEach(function (tk) { touched[tk] = true; });

    function sell(tk, n, close, why, orderDate, note) {
      var thb = round2(n * close * rate), cost = round2(thb * COST);
      cash = round2(cash + thb - cost);
      shares[tk] = (shares[tk] || 0) - n;
      if (shares[tk] < EPS) delete shares[tk];
      var tr = { ticker: tk, side: "sell", shares: n, price: close, rate: rate, thb: thb, costThb: cost, why: why, orderDate: orderDate };
      if (note) tr.note = note;
      trades.push(tr);
      touched[tk] = true;
      dipTrade(dip, exits, tk, "sell", why, n, shares[tk] || 0, date);
    }

    // 1) money in / out
    var flow = num(input.flowThb) || 0;
    cash = round2(cash + flow);
    if (cash < 0) {
      // a withdrawal beyond the cash: the same fraction of each watchlist holding that has a close today, sold with cost
      var held = Object.keys(shares).filter(function (tk) { return inWatch[tk] && closeAt(series, tk, date) != null; });
      var worth = 0;
      held.forEach(function (tk) { worth += shares[tk] * closeAt(series, tk, date) * rate; });
      if (worth > 0) {
        var f = Math.min(1, -cash / (worth * (1 - COST)));
        held.forEach(function (tk) {
          var n = f >= 1 ? shares[tk] : Math.min(shares[tk], ceil4(shares[tk] * f));
          if (n > 0) sell(tk, n, closeAt(series, tk, date), "เงินออก", date, null);
        });
      }
    }

    // 2) yesterday's orders at today's close: sells first, then buys in the order they were written
    var orders = Array.isArray(state.orders) ? state.orders.filter(isObj) : [];
    var orderDate = isDay(state.lastDate) ? state.lastDate : null;
    orders.filter(function (o) { return o.side === "sell"; }).concat(orders.filter(function (o) { return o.side === "buy"; })).forEach(function (o) {
      var tk = o.ticker, want = pos(o.shares), close = closeAt(series, tk, date);
      if (typeof tk !== "string" || want == null) return;
      var from = o.orderDate || orderDate;
      if (close == null) {
        var c2 = { ticker: tk, side: o.side, shares: want, why: o.why, note: "เลื่อน" };
        if (from) c2.orderDate = from;
        if (pos(o.keep) != null) c2.keep = pos(o.keep);
        carried.push(c2);
        return;
      }
      if (o.side === "sell") {
        var have = shares[tk] || 0;
        // SELL: everything but the tranche it keeps (none kept = everything, as before the Dip rule) · others: what is asked, at most what is held
        var n = o.why === "SELL" ? round4(have - Math.min(pos(o.keep) || 0, have)) : Math.min(want, have);
        if (n > 0) sell(tk, n, close, o.why, from, null);
        return;
      }
      var per = close * rate * (1 + COST), buy = want, note = null;
      if (want * per > cash + 1e-9) { buy = floor2(cash / per); note = "ลดขนาด — เงินไม่พอ"; }
      if (!(buy > 0)) return;
      var thb = round2(buy * close * rate), cost = round2(thb * COST);
      cash = round2(cash - thb - cost);
      shares[tk] = (shares[tk] || 0) + buy;
      dipTrade(dip, exits, tk, "buy", o.why, buy, shares[tk], date);
      var tr = { ticker: tk, side: "buy", shares: buy, price: close, rate: rate, thb: thb, costThb: cost, why: o.why, orderDate: from };
      if (note) tr.note = note;
      trades.push(tr);
      touched[tk] = true;
    });

    // 3) today's value — every holding must have a close on or before today, else the day waits
    var value = cash, missing = null, closeOf = {};
    Object.keys(shares).some(function (tk) {
      var c = closeOn(series, tk, date);
      if (c == null) { missing = tk; return true; }
      closeOf[tk] = c;
      value += shares[tk] * c * rate;
      return false;
    });
    if (missing) return void0("no-price:" + missing);
    Object.keys(flat).forEach(function (tk) { var v = num(flat[tk]); if (v != null) value += v; });

    // 4) today's orders: the engine as it is, on the system's own holdings
    var next = carried.slice();
    if (watch.length && value > 0) {
      var cut = {}, holdingsIn = [], weights = {}, outsideThb = 0;
      watch.forEach(function (w) {
        if (!isObj(w)) return;
        cut[w.ticker] = (Array.isArray(series[w.ticker]) ? series[w.ticker] : []).filter(function (b) { return Array.isArray(b) && typeof b[0] === "string" && b[0].slice(0, 10) <= date; });
      });
      Object.keys(shares).forEach(function (tk) {
        var thb = shares[tk] * closeOf[tk] * rate;
        if (inWatch[tk]) { holdingsIn.push(tk); weights[tk] = thb / value * 100; } else outsideThb += thb;
      });
      Object.keys(flat).forEach(function (tk) { var v = num(flat[tk]); if (v != null) outsideThb += v; });
      // the tranches in money (what each weighs today, never more than the holding) · the exits for the reset
      var dipsIn = {};
      Object.keys(dip).forEach(function (tk) {
        if (inWatch[tk] && shares[tk] > 0 && closeOf[tk] != null) dipsIn[tk] = { weight: Math.min(dip[tk].shares, shares[tk]) * closeOf[tk] * rate / value * 100, since: dip[tk].since };
      });
      var E = engine();
      var res = E.scan({ series: cut, holdings: holdingsIn, weights: weights, outside: outsideThb / value * 100, capital: value, fx: rate,
        now: dayMs(date) + DAY_MS, watchlist: watch, dips: dipsIn, dipExits: copyExits(exits) });
      var sells = [], dipSells = [], tops = [], buys = [], dipBuys = [];
      res.rows.forEach(function (r) {
        if (r.date !== date) return;   // stale: its latest close is not today's — nothing decided on it
        var notes = Array.isArray(r.notes) ? r.notes : [], d = num(r.deltaShares), have = shares[r.ticker] || 0;
        var dk = typeof E.dipKindOf === "function" ? E.dipKindOf(r) : null, dd = isObj(r.dip) ? num(r.dip.deltaShares) : null;
        if (r.action === "SELL" && have > 0) {
          // an unarmed tranche stays (its own rule sells it) · an armed one goes with this SELL (the engine folds its DIPSELL in)
          var keep = dip[r.ticker] && !(isObj(r.dip) && r.dip.action === "DIPSELL") ? Math.min(dip[r.ticker].shares, have) : 0, sn = round4(have - keep);
          if (sn > 0) { var so = { ticker: r.ticker, side: "sell", shares: sn, why: "SELL" }; if (keep > 0) so.keep = keep; sells.push(so); }
        }
        else if (r.action === "REDUCE" && notes.indexOf("reduced") < 0 && d != null && d < 0) sells.push({ ticker: r.ticker, side: "sell", shares: Math.min(-d, have), why: "REDUCE" });
        else if (r.action === "BUY" && d != null) {
          var main = dk === "DIP" && dd != null ? round2(d - dd) : d;   // the row's delta is the whole position: the dip has its own order
          if (main > 0) buys.push({ ticker: r.ticker, side: "buy", shares: main, why: "BUY" });
        }
        else if (r.action === "HOLD" && notes.indexOf("topup") >= 0 && d != null && d > 0) tops.push({ ticker: r.ticker, side: "buy", shares: d, why: "TOPUP" });
        if (dk === "DIPSELL" && dip[r.ticker] && have > 0) dipSells.push({ ticker: r.ticker, side: "sell", shares: Math.min(dip[r.ticker].shares, have), why: "DIPSELL" });
        if (dk === "DIP" && dd != null && dd > 0) dipBuys.push({ ticker: r.ticker, side: "buy", shares: dd, why: "DIP" });
      });
      next = next.concat(sells, dipSells, tops, buys, dipBuys);   // the dip buys last: the dip takes the cash left last
    }

    next.forEach(function (o) { touched[o.ticker] = true; });   // an order for a stock not held yet: its close is kept too
    var closes = {};
    Object.keys(touched).forEach(function (tk) { var c = closeAt(series, tk, date); if (c != null) closes[tk] = c; });
    return { trades: trades, orders: next, shares: shares, cash: cash, value: round2(value), closes: closes, notes: [], dip: dip, dipExits: exits };
  }

  // ---------------------------------------------------------------- trading days · the real portfolio
  // the dates after `after` that have a close in any of `tickers`' series, oldest first — a holiday is a date none has
  function tradingDays(series, tickers, after) {
    var seen = {};
    (Array.isArray(tickers) ? tickers : []).forEach(function (tk) {
      (isObj(series) && Array.isArray(series[tk]) ? series[tk] : []).forEach(function (b) {
        if (!Array.isArray(b) || typeof b[0] !== "string" || pos(b[1]) == null) return;
        var d = b[0].slice(0, 10);
        if (isDay(d) && (!isDay(after) || d > after)) seen[d] = true;
      });
    });
    return Object.keys(seen).sort();
  }

  // PM's foreign sleeve (SystemTradingPM.sharesOf) as the real portfolio on `date`, the same way the start reads it:
  //   SGOV folded into cash · no US-dollar close → flat at PM's value · no share count → PM's value ÷ (close × rate)
  //   → { holdings, cashThb (null = PM does not know its cash), flat } · null = no sleeve, or a share count it cannot work out
  function realOf(sleeve, series, rates, date) {
    if (!isObj(sleeve) || !Array.isArray(sleeve.holdings)) return null;
    var rate = rateOn(rates, date), c0 = num(sleeve.cashThb);
    var cash = c0 != null && c0 >= 0 ? c0 : null, holdings = {}, flat = {}, bad = false;
    sleeve.holdings.some(function (h) {
      if (!isObj(h) || typeof h.ticker !== "string" || !h.ticker) return false;
      var tk = h.ticker, q = pos(h.quantity), v = pos(h.valueThb);
      if (tk === "SGOV") {
        var cs = closeOn(series, tk, date);
        var thb = q != null && cs != null && rate != null ? q * cs * rate : v;
        if (cash != null && thb != null) cash += thb;
        return false;
      }
      if (h.priced === false) { if (v == null) { bad = true; return true; } flat[tk] = (flat[tk] || 0) + v; return false; }
      var shares = q;
      if (shares == null) {
        var c = closeOn(series, tk, date);
        if (v == null || c == null || rate == null) { bad = true; return true; }
        shares = round4(v / (c * rate));
      }
      holdings[tk] = (holdings[tk] || 0) + shares;
      return false;
    });
    if (bad) return null;
    return { holdings: holdings, cashThb: cash == null ? null : round2(cash), flat: flat };
  }

  // the real records: the start (at D0) and every book day with a `real` object, oldest first
  function realRecords(run) {
    var out = [{ date: run.d0, real: { holdings: run.start.holdings || {}, cashThb: run.start.cashThb, flat: run.start.flat || {} } }];
    (Array.isArray(run.book) ? run.book : []).forEach(function (d) {
      if (isObj(d) && isDay(d.date) && isObj(d.real)) out.push({ date: d.date, real: d.real, cashKept: d.realNote === "cash-kept" });
    });
    return out;
  }
  // the real portfolio on `date` in today's basis: the latest record on or before it · null before D0
  //   a count recorded before a split × its ratio · a count recorded after it that still equals the count before it
  //   (PM not updated for the split yet) × its ratio too · any other count after it as it is
  function realAt(run, date) {
    if (!isObj(run) || !isObj(run.start) || !isDay(run.d0) || !isDay(date) || date < run.d0) return null;
    var recs = realRecords(run), rec = null;
    recs.forEach(function (r) { if (r.date <= date) rec = r; });
    var splits = splitsOf(run), holdings = {};
    function countBefore(tk, d) {
      var q = null;
      recs.forEach(function (r) { if (r.date < d) q = isObj(r.real.holdings) && tk in r.real.holdings ? num(r.real.holdings[tk]) : null; });
      return q;
    }
    Object.keys(rec.real.holdings || {}).forEach(function (tk) {
      var q = num(rec.real.holdings[tk]);
      if (q == null) return;
      var f = 1;
      splits.forEach(function (s) {
        if (s.ticker !== tk) return;
        if (rec.date < s.date) { f *= s.ratio; return; }
        var q0 = countBefore(tk, s.date);
        if (q0 != null && round4(q0) === round4(q)) f *= s.ratio;
      });
      holdings[tk] = round4(q * f);
    });
    return { date: rec.date, holdings: holdings, cashThb: num(rec.real.cashThb), flat: copy(rec.real.flat) };
  }

  // (run, series) → { found: [{ ticker, date, ratio }], stop: null | ticker }
  //   Every kept close (the start's at D0, each book day's) of a stock the system holds, the real portfolio holds, or the
  //   last day's orders name, against today's series on the same date, net of the splits already known. The latest
  //   disagreeing close (beyond 2%) must snap to a split ratio — the split is dated the first trading day after it — and
  //   the check repeats on what is left (two splits at once). A gap that snaps to nothing → stop (nothing is found).
  function findSplits(run, series) {
    if (!isObj(run) || !isObj(run.start) || !isDay(run.d0)) return { found: [], stop: null };
    var known = splitsOf(run), found = [], stop = null, watch = {}, pts = {};
    var st = systemState(run);
    Object.keys(st.shares).forEach(function (tk) { watch[tk] = true; });
    st.orders.forEach(function (o) { if (typeof o.ticker === "string") watch[o.ticker] = true; });
    var recs = realRecords(run);
    Object.keys(recs[recs.length - 1].real.holdings || {}).forEach(function (tk) { watch[tk] = true; });
    function keep(date, closes) {
      if (!isDay(date) || !isObj(closes)) return;
      Object.keys(closes).forEach(function (tk) { var c = pos(closes[tk]); if (c != null) (pts[tk] = pts[tk] || []).push({ date: date, close: c }); });
    }
    keep(run.d0, run.start.closes);
    (Array.isArray(run.book) ? run.book : []).forEach(function (d) { if (isObj(d)) keep(d.date, d.closes); });
    Object.keys(watch).sort().some(function (tk) {
      var p = (pts[tk] || []).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      var mine = known.filter(function (s) { return s.ticker === tk; });
      for (var pass = 0; pass < 10; pass++) {
        var j = -1, r = null;
        for (var i = p.length - 1; i >= 0; i--) {
          var cur = closeAt(series, tk, p[i].date);
          if (cur == null) continue;
          var res = p[i].close / cur / factor(mine, tk, p[i].date);
          if (Math.abs(res - 1) > AGREE) { j = i; r = res; break; }
        }
        if (j < 0) return false;
        var R = snapRatio(r);
        if (R == null) { stop = tk; return true; }
        var after = tradingDays(series, [tk], p[j].date)[0] || new Date(dayMs(p[j].date) + DAY_MS).toISOString().slice(0, 10);
        var s = { ticker: tk, date: after, ratio: R };
        mine.push(s);
        found.push(s);
      }
      stop = tk;
      return true;
    });
    return stop ? { found: [], stop: stop } : { found: found, stop: null };
  }

  // ---------------------------------------------------------------- money in / out
  // a record = { id, date, thb (+ in / − out), note?, createdAt, updatedAt, deletedAt? } · live = not deleted
  function liveFlows(run) {
    return (isObj(run) && Array.isArray(run.flows) ? run.flows : []).filter(function (f) {
      return isObj(f) && typeof f.id === "string" && f.id && !f.deletedAt && isDay(f.date) && num(f.thb) != null;
    });
  }
  function usedFlowIds(run) {
    var u = {};
    (isObj(run) && Array.isArray(run.book) ? run.book : []).forEach(function (d) {
      (isObj(d) && Array.isArray(d.flowIds) ? d.flowIds : []).forEach(function (id) { u[id] = true; });
    });
    return u;
  }
  // a record can be changed or deleted only while no book day has applied it (the system's cash already has it)
  function flowEditable(run, id) {
    if (!isObj(run) || typeof id !== "string") return false;
    var f = (Array.isArray(run.flows) ? run.flows : []).filter(function (x) { return isObj(x) && x.id === id; })[0];
    return !!f && !f.deletedAt && !usedFlowIds(run)[id];
  }
  // the baht a book day applied (by id, deleted or not — what was applied stays applied)
  function flowOfDay(run, day) {
    var amount = {}, s = 0;
    (Array.isArray(run.flows) ? run.flows : []).forEach(function (f) { if (isObj(f) && typeof f.id === "string") amount[f.id] = num(f.thb); });
    (isObj(day) && Array.isArray(day.flowIds) ? day.flowIds : []).forEach(function (id) { if (amount[id] != null) s += amount[id]; });
    return round2(s);
  }

  // ---------------------------------------------------------------- values · returns
  // Σ shares × close on or before `date` × the rate + cash + flat · null when a held stock has no close, or no rate / cash
  //   kept (optional) = { T: close } the book kept that day, in that day's basis — used when today's series does not
  //   reach back to `date` (a run longer than the scan's year), brought to today's basis (÷ the splits after it)
  function worth(holdings, cash, flat, series, rates, date, kept, splits) {
    var rate = rateOn(rates, date);
    if (rate == null || cash == null) return null;
    var v = cash, bad = false;
    Object.keys(holdings || {}).forEach(function (tk) {
      var q = num(holdings[tk]);
      if (q == null || Math.abs(q) < EPS) return;
      var c = closeOn(series, tk, date);
      if (c == null && isObj(kept) && pos(kept[tk]) != null) c = kept[tk] / factor(splits || [], tk, date);
      if (c == null) bad = true; else v += q * c * rate;
    });
    if (bad) return null;
    Object.keys(flat || {}).forEach(function (tk) { var x = num(flat[tk]); if (x != null) v += x; });
    return round2(v);
  }
  // the gap in points: within 0.1 → even
  function verdictOf(systemPct, realPct) {
    if (typeof systemPct !== "number" || typeof realPct !== "number" || !isFinite(systemPct) || !isFinite(realPct)) return { who: null, points: null };
    var gap = systemPct - realPct, pts = Math.round(Math.abs(gap) * 100) / 100;
    return { who: Math.abs(gap) < 0.1 ? "even" : gap > 0 ? "system" : "you", points: pts };
  }
  // (run, series, rates) → { days: [{ date, real, system, flow }], real/system: { value, pct, thb, date }, verdict, systemCostThb }
  //   D0 and every book day · both sides on today's closes and counts in today's basis · pct time-weighted from D0:
  //   (value − the money in since the last known day) ÷ the last known value − 1, chained; a day with no value is skipped ·
  //   thb = value − the start value − all money in up to that day · real / system / verdict as of the last day both are known
  // the chart's days: D0 and every book day after it, oldest first → { dates, byDate: { date: book day } }
  function chartDays(run) {
    var book = (Array.isArray(run.book) ? run.book : []).filter(function (d) { return isObj(d) && isDay(d.date); });
    var dates = [run.d0], byDate = {};
    book.forEach(function (d) { byDate[d.date] = d; if (d.date > dates[dates.length - 1]) dates.push(d.date); });
    return { dates: dates, byDate: byDate };
  }
  function valuesOf(run, series, rates) {
    var empty = { value: null, pct: null, thb: null, date: null };
    if (!isObj(run) || !isObj(run.start) || !isDay(run.d0)) return { days: [], real: empty, system: empty, verdict: verdictOf(null, null), systemCostThb: 0 };
    var splits = splitsOf(run);
    var shares = {}, cash = num(run.start.cashThb), flat = run.start.flat || {}, cost = 0, days = [];
    Object.keys(run.start.holdings || {}).forEach(function (tk) { var q = num(run.start.holdings[tk]); if (q != null) shares[tk] = q * factor(splits, tk, run.d0); });
    var cd = chartDays(run), dates = cd.dates, byDate = cd.byDate;
    dates.forEach(function (date) {
      var day = byDate[date];
      if (day) {
        var sys = isObj(day.system) ? day.system : {};
        (Array.isArray(sys.trades) ? sys.trades : []).forEach(function (tr) {
          var n = num(tr.shares);
          if (n == null || typeof tr.ticker !== "string") return;
          n *= factor(splits, tr.ticker, date);
          shares[tr.ticker] = (shares[tr.ticker] || 0) + (tr.side === "sell" ? -n : n);
          var k = num(tr.costThb);
          if (k != null) cost += k;
        });
        var c = num(sys.cashThb);
        if (c != null) cash = c;
      }
      var r = realAt(run, date), kept = {};
      if (date === run.d0 && isObj(run.start.closes)) Object.keys(run.start.closes).forEach(function (tk) { kept[tk] = run.start.closes[tk]; });
      if (day && isObj(day.closes)) Object.keys(day.closes).forEach(function (tk) { kept[tk] = day.closes[tk]; });
      days.push({ date: date, real: r ? worth(r.holdings, r.cashThb, r.flat, series, rates, date, kept, splits) : null,
        system: worth(shares, cash, flat, series, rates, date, kept, splits), flow: day ? flowOfDay(run, day) : 0 });
    });
    // also writes each day's index from 100 (realIdx / systemIdx · null when the value is not known) — the chart's lines ·
    // → [{ value, pct, thb, date } | null per day] (null = the value is not known that day)
    function side(key) {
      var first = days[0], idx = key + "Idx", at = days.map(function () { return null; });
      days.forEach(function (d) { d[idx] = null; });
      if (!first || first[key] == null) return at;
      var start = first[key] - first.flow, prod = 1, prev = first[key], acc = 0, inSum = first.flow;
      first[idx] = 100;
      at[0] = { value: first[key], pct: 0, thb: round2(first[key] - start - inSum), date: first.date };
      days.forEach(function (d, i) {
        if (i === 0) return;
        acc += d.flow;
        if (d[key] == null) return;
        if (prev > 0) prod *= (d[key] - acc) / prev;
        prev = d[key]; inSum += acc; acc = 0;
        d[idx] = prod * 100;
        at[i] = { value: d[key], pct: (prod - 1) * 100, thb: round2(d[key] - start - inSum), date: d.date };
      });
      return at;
    }
    // the headline and the verdict: the last day BOTH sides are known (final review I2 — never one side's older day
    // against the other's newer one) · no such day → each side's own last known day
    var sysAt = side("system"), realAt_ = side("real"), both = -1;
    days.forEach(function (d, i) { if (sysAt[i] && realAt_[i]) both = i; });
    function lastOf(at) { for (var i = at.length - 1; i >= 0; i--) if (at[i]) return at[i]; return empty; }
    var sysSide = both >= 0 ? sysAt[both] : lastOf(sysAt), realSide = both >= 0 ? realAt_[both] : lastOf(realAt_);
    return { days: days, real: realSide, system: sysSide, verdict: verdictOf(sysSide.pct, realSide.pct), systemCostThb: round2(cost) };
  }

  // ---------------------------------------------------------------- QQQM bought and held (2026-12-24)
  // The user: "ให้มี อีกกราฟคือเทียบกับ QQQM แบบซื้อแล้วถือด้วย" — a third line on the same chart.
  // (run, series, rates, ticker) → [{ date, idx }] on the chart's days (valuesOf's dates) · idx = 100 × close(D) × rate(D)
  //   ÷ (close(D0) × rate(D0)) — in baht like both portfolios · no cost, no dividends · money in / out would buy / sell it
  //   at that day's price, so its time-weighted return is this ratio whatever the flows · the close ON the day only (an
  //   earlier close never stands in — a close not refreshed would draw a flat line that looks current), else the close
  //   the book kept that day ÷ the splits after it · null = not known that day (every day, when D0 is not)
  function benchOf(run, series, rates, ticker) {
    if (!isObj(run) || !isDay(run.d0) || typeof ticker !== "string" || !ticker) return [];
    var splits = splitsOf(run), cd = chartDays(run);
    function closeFor(date) {
      var c = closeAt(series, ticker, date);
      if (c != null) return c;
      var kept = date === run.d0 && isObj(run.start) && isObj(run.start.closes) ? pos(run.start.closes[ticker]) : null;
      var day = cd.byDate[date];
      if (day && isObj(day.closes) && pos(day.closes[ticker]) != null) kept = pos(day.closes[ticker]);
      return kept != null ? kept / factor(splits, ticker, date) : null;
    }
    function baht(date) { var c = closeFor(date), r = rateOn(rates, date); return c != null && r != null ? c * r : null; }
    var base = baht(run.d0);
    return cd.dates.map(function (date) {
      var w = base != null ? baht(date) : null;
      return { date: date, idx: w == null ? null : date === run.d0 ? 100 : 100 * w / base };
    });
  }

  // ---------------------------------------------------------------- the real side: cash hints · what you did · matching
  // the share changes between consecutive real records, in today's basis → [{ from, to, ticker, deltaShares }]
  function changesOf(run) {
    if (!isObj(run) || !isObj(run.start) || !isDay(run.d0)) return [];
    var recs = realRecords(run), out = [];
    for (var i = 1; i < recs.length; i++) {
      var a = realAt(run, recs[i - 1].date), b = realAt(run, recs[i].date), seen = {};
      Object.keys(a.holdings).concat(Object.keys(b.holdings)).sort().forEach(function (tk) {
        if (seen[tk]) return;
        seen[tk] = true;
        var d = round4((b.holdings[tk] || 0) - (a.holdings[tk] || 0));
        if (Math.abs(d) > EPS) out.push({ from: a.date, to: b.date, ticker: tk, deltaShares: d });
      });
    }
    return out;
  }
  // → [{ from, to, ticker, deltaShares, approxThb }] · approxThb ≈ the change × the later day's close × rate (null = unknown)
  function youDid(run, series, rates) {
    return changesOf(run).map(function (c) {
      var px = closeOn(series, c.ticker, c.to), rate = rateOn(rates, c.to);
      return { from: c.from, to: c.to, ticker: c.ticker, deltaShares: c.deltaShares, approxThb: px != null && rate != null ? round2(c.deltaShares * px * rate) : null };
    });
  }
  // PM's typed cash moved more than its share changes explain, with no money record dated from < date ≤ to → [{ from, to, thb }]
  //   (from = the last record before `to` whose cash was typed — a carried cash is skipped)
  //   (beyond both ±฿1,000 and ±0.5% of the real value on `to`) — a reminder only, never applied
  function cashHints(run, series, rates) {
    if (!isObj(run) || !isObj(run.start) || !isDay(run.d0)) return [];
    var recs = realRecords(run), live = liveFlows(run), out = [], from = recs[0];
    for (var i = 1; i < recs.length; i++) {
      // a carried cash (PM gave none — realNote cash-kept) is no evidence of money moving (final review I1): it is skipped,
      // and the next typed cash is compared with the last typed one, over every share change between the two
      if (recs[i].cashKept) continue;
      var a = realAt(run, from.date), b = realAt(run, recs[i].date), rate = rateOn(rates, b.date);
      from = recs[i];
      if (rate == null || a.cashThb == null || b.cashThb == null) continue;
      var thb = b.cashThb - a.cashThb, bad = false, seen = {};
      Object.keys(a.holdings).concat(Object.keys(b.holdings)).forEach(function (tk) {
        if (seen[tk]) return;
        seen[tk] = true;
        var d = (b.holdings[tk] || 0) - (a.holdings[tk] || 0);
        if (Math.abs(d) < EPS) return;
        var c = closeOn(series, tk, b.date);
        if (c == null) bad = true; else thb += d * c * rate;
      });
      var value = bad ? null : worth(b.holdings, b.cashThb, b.flat, series, rates, b.date);
      if (value == null || Math.abs(thb) <= 1000 || Math.abs(thb) <= 0.005 * value) continue;
      if (live.some(function (f) { return f.date > a.date && f.date <= b.date; })) continue;
      out.push({ from: a.date, to: b.date, thb: round2(thb) });
    }
    return out;
  }
  // → { book: { "<day>|<ticker>|<side>": "done" | "not" | "wait" }, you: { "<to>|<ticker>": "system" | "own" } }
  //   done = the real shares moved the same way on a recorded day after the order's day, within 3 trading days of it ·
  //   wait = not yet, and fewer than 3 trading days have been written since the order · labels only
  function matchOf(run) {
    var book = {}, you = {};
    if (!isObj(run) || !isDay(run.d0)) return { book: book, you: you };
    var days = (Array.isArray(run.book) ? run.book : []).filter(function (d) { return isObj(d) && isDay(d.date); });
    var dates = [run.d0], idx = {};
    days.forEach(function (d) { if (d.date > dates[dates.length - 1]) dates.push(d.date); });
    dates.forEach(function (d, i) { idx[d] = i; });
    function endOf(od) { var i = idx[od]; return i == null ? null : dates[i + 3] || null; }
    var ch = changesOf(run), trades = [];
    days.forEach(function (d) {
      (isObj(d.system) && Array.isArray(d.system.trades) ? d.system.trades : []).forEach(function (tr) {
        if (isObj(tr) && typeof tr.ticker === "string") trades.push({ day: d.date, ticker: tr.ticker, side: tr.side, od: isDay(tr.orderDate) ? tr.orderDate : d.date });
      });
    });
    function within(c, tr) {
      var end = endOf(tr.od);
      return c.ticker === tr.ticker && (tr.side === "buy" ? c.deltaShares > 0 : c.deltaShares < 0) && c.to > tr.od && (end == null || c.to <= end);
    }
    trades.forEach(function (tr) {
      var key = tr.day + "|" + tr.ticker + "|" + tr.side;
      var v = ch.some(function (c) { return within(c, tr); }) ? "done" : endOf(tr.od) == null ? "wait" : "not";
      if (book[key] !== "done") book[key] = v;
    });
    ch.forEach(function (c) { you[c.to + "|" + c.ticker] = trades.some(function (tr) { return within(c, tr); }) ? "system" : "own"; });
    return { book: book, you: you };
  }

  // ---------------------------------------------------------------- merging two copies of the doc
  function stampOf(f) { var t = Date.parse(f && f.updatedAt); return isFinite(t) ? t : -Infinity; }
  function systemHalf(d) { return JSON.stringify(isObj(d) && isObj(d.system) ? [d.system.cashThb, d.system.trades, d.system.orders] : null); }
  // (server doc, local doc) → { doc, dropped: [dates], restarted }
  //   book days by date: a day already on the server is never replaced (first writer wins) — a local day that differs in
  //   its system half is dropped, and so is every local day after it (built on the other history) · settings by id
  //   (append only) · flows by id, the newer updatedAt wins, tombstones kept · splits by ticker + date · past by id ·
  //   a different run id on the server = another device restarted: the server's doc, untouched
  function mergeDocs(server, local) {
    var s = isObj(server) ? server : null, l = isObj(local) ? local : null;
    if (!l) return { doc: s, dropped: [], restarted: false };
    if (!s) return { doc: l, dropped: [], restarted: false };
    if (isObj(s.run) && isObj(l.run) && s.run.id !== l.run.id) return { doc: s, dropped: [], restarted: true };
    var past = (Array.isArray(s.past) ? s.past : []).slice(), pastIds = {};
    past.forEach(function (p) { if (isObj(p)) pastIds[p.id] = true; });
    (Array.isArray(l.past) ? l.past : []).forEach(function (p) { if (isObj(p) && !pastIds[p.id]) { past.push(p); pastIds[p.id] = true; } });
    if (!isObj(s.run) || !isObj(l.run)) return { doc: { v: 1, run: clone(isObj(s.run) ? s.run : isObj(l.run) ? l.run : null), past: past }, dropped: [], restarted: false };
    var run = clone(s.run), dropped = [], broken = false;
    ["settings", "flows", "splits", "book"].forEach(function (k) { if (!Array.isArray(run[k])) run[k] = []; });
    var onServer = {};
    run.book.forEach(function (d) { if (isObj(d)) onServer[d.date] = d; });
    var last = run.book.length ? run.book[run.book.length - 1].date : null;
    (Array.isArray(l.run.book) ? l.run.book : []).forEach(function (d) {
      if (!isObj(d) || !isDay(d.date)) return;
      var there = onServer[d.date];
      if (there) { if (systemHalf(there) !== systemHalf(d)) { dropped.push(d.date); broken = true; } return; }
      if (!broken && (last == null || d.date > last)) { run.book.push(clone(d)); last = d.date; return; }
      dropped.push(d.date);
      broken = true;
    });
    var setIds = {};
    run.settings.forEach(function (e) { if (isObj(e)) setIds[e.id] = true; });
    (Array.isArray(l.run.settings) ? l.run.settings : []).forEach(function (e) { if (isObj(e) && !setIds[e.id]) { run.settings.push(clone(e)); setIds[e.id] = true; } });
    var flowAt = {};
    run.flows.forEach(function (f, i) { if (isObj(f)) flowAt[f.id] = i; });
    (Array.isArray(l.run.flows) ? l.run.flows : []).forEach(function (f) {
      if (!isObj(f) || typeof f.id !== "string") return;
      if (flowAt[f.id] == null) { flowAt[f.id] = run.flows.length; run.flows.push(clone(f)); return; }
      if (stampOf(f) > stampOf(run.flows[flowAt[f.id]])) run.flows[flowAt[f.id]] = clone(f);
    });
    var splitKeys = {};
    run.splits.forEach(function (x) { if (isObj(x)) splitKeys[x.ticker + "|" + x.date] = true; });
    (Array.isArray(l.run.splits) ? l.run.splits : []).forEach(function (x) {
      if (isObj(x) && !splitKeys[x.ticker + "|" + x.date]) { run.splits.push(clone(x)); splitKeys[x.ticker + "|" + x.date] = true; }
    });
    return { doc: { v: 1, run: run, past: past }, dropped: dropped, restarted: false };
  }

  // the `past` entry a restart keeps
  function summaryOf(run, values, end) {
    var n = 0;
    (isObj(run) && Array.isArray(run.book) ? run.book : []).forEach(function (d) {
      if (isObj(d) && isObj(d.system) && Array.isArray(d.system.trades)) n += d.system.trades.length;
    });
    values = isObj(values) ? values : {};
    function two(x) { return { pct: isObj(x) && typeof x.pct === "number" ? x.pct : null, thb: isObj(x) && typeof x.thb === "number" ? x.thb : null }; }
    return { id: isObj(run) ? run.id : null, d0: isObj(run) ? run.d0 : null, end: end, real: two(values.real), system: two(values.system), trades: n };
  }

  // ---------------------------------------------------------------- advancing the book
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  // { watchlist: [{ ticker, grade }], grades: [{ name, cap, min, max }] } → the same, cleaned · null = not settings
  function cleanSettings(s) {
    if (!isObj(s) || !Array.isArray(s.watchlist) || !Array.isArray(s.grades)) return null;
    return {
      watchlist: s.watchlist.filter(function (w) { return isObj(w) && typeof w.ticker === "string" && w.ticker && typeof w.grade === "string"; })
        .map(function (w) { return { ticker: w.ticker, grade: w.grade }; }),
      grades: s.grades.filter(function (g) { return isObj(g) && typeof g.name === "string"; })
        .map(function (g) { return { name: g.name, cap: num(g.cap), min: num(g.min), max: num(g.max) }; }) };
  }
  function settingsKey(s) { return JSON.stringify({ watchlist: s.watchlist, grades: s.grades }); }
  // the engine's watchlist from a settings entry — in the entry's order (the page's watchlistOf order), each with its grade's numbers
  function engineWatchlist(entry) {
    var byName = {};
    entry.grades.forEach(function (g) { byName[g.name] = g; });
    return entry.watchlist.filter(function (w) { return byName[w.grade]; }).map(function (w) {
      var g = byName[w.grade];
      return { ticker: w.ticker, grade: w.grade, cap: g.cap, min: g.min, max: g.max };
    });
  }
  // the latest settings entry whose from ≤ date (the last one listed when two share a date) · null
  function entryOn(list, date) {
    var best = null;
    list.forEach(function (e) { if (isObj(e) && isDay(e.from) && e.from <= date && (!best || e.from >= best.from)) best = e; });
    return best;
  }
  // the last recorded real → { date, holdings, cashThb, flat } (the start at D0 when no book day has one)
  function lastReal(run) {
    for (var i = run.book.length - 1; i >= 0; i--) {
      var d = run.book[i];
      if (isObj(d) && isObj(d.real)) return { date: d.date, holdings: d.real.holdings, cashThb: d.real.cashThb, flat: d.real.flat };
    }
    return { date: run.d0, holdings: run.start.holdings, cashThb: run.start.cashThb, flat: run.start.flat };
  }
  function sameReal(a, b) {
    function norm(r) {
      var h = {}, f = {};
      Object.keys(r.holdings || {}).sort().forEach(function (k) { h[k] = round4(num(r.holdings[k]) || 0); });
      Object.keys(r.flat || {}).sort().forEach(function (k) { f[k] = round2(num(r.flat[k]) || 0); });
      return JSON.stringify([h, round2(num(r.cashThb) || 0), f]);
    }
    return norm(a) === norm(b);
  }

  // (run, { series, scanAt, rates, settings: { watchlist: [{ ticker, grade }], grades }, failed: [T], pm, writtenAt })
  //   → { run: a new run, added: [dates], waiting: null | { date, why: "prices:T" | "rate" | "settings" | "split:T" } }
  //   Writes every trading day after the last one written (D0 first, orders only), each with the settings in force that
  //   day. A day waits — and nothing after it is written — when a watchlist ticker failed to load, has closes that stop
  //   before it, or a held stock has no close / there is no rate. PM's sleeve (pm) is recorded on the newest day written
  //   only, and only when it differs from the last recorded real. A day already in the book is never touched.
  function advance(run, input) {
    input = isObj(input) ? input : {};
    if (!isObj(run) || !isObj(run.start) || !isDay(run.d0)) return { run: run, added: [], waiting: null };
    var out = clone(run);
    ["settings", "flows", "splits", "book"].forEach(function (k) { if (!Array.isArray(out[k])) out[k] = []; });
    var E = engine(), scanAt = num(input.scanAt), raw = isObj(input.series) ? input.series : {}, series = {};
    Object.keys(raw).forEach(function (tk) { series[tk] = E.cleanSeries(raw[tk], scanAt != null ? scanAt : undefined); });
    var failed = {};
    (Array.isArray(input.failed) ? input.failed : []).forEach(function (tk) { failed[tk] = true; });

    // settings: this browser's, appended from the first day written when they differ from the latest entry
    var mine = cleanSettings(input.settings), latest = null;
    out.settings.forEach(function (e) { if (isObj(e) && isDay(e.from) && (!latest || e.from >= latest.from)) latest = e; });
    var pending = mine && (!latest || settingsKey(cleanSettings(latest) || { watchlist: [], grades: [] }) !== settingsKey(mine)) ? mine : null;

    var tickers = {};
    out.settings.concat(mine ? [mine] : []).forEach(function (e) {
      (isObj(e) && Array.isArray(e.watchlist) ? e.watchlist : []).forEach(function (w) { if (isObj(w)) tickers[w.ticker] = true; });
    });
    var lastDate = systemState(out).lastDate;
    var days = (lastDate == null ? [out.d0] : []).concat(tradingDays(series, Object.keys(tickers), lastDate || out.d0));
    var wAt = num(input.writtenAt);
    var stamp = new Date(wAt != null ? wAt : Date.now()).toISOString();
    // splits first: recorded before any day is stepped, so the new days count shares in today's basis
    var sp = findSplits(out, series);
    if (sp.stop) return { run: out, added: [], waiting: { date: days[0] || lastDate, why: "split:" + sp.stop } };
    sp.found.forEach(function (s) { out.splits.push({ ticker: s.ticker, date: s.date, ratio: s.ratio, foundAt: stamp }); });
    var state = systemState(out);
    var added = [], waiting = null, newDays = [], used = usedFlowIds(out);
    var live = liveFlows(out);

    days.some(function (D, i) {
      var entry = pending || entryOn(out.settings, D);
      var clean = entry ? cleanSettings(entry) : null;
      if (!clean) { waiting = { date: D, why: "settings" }; return true; }
      var blocked = null;
      clean.watchlist.some(function (w) {
        var s = series[w.ticker];
        if (failed[w.ticker] || (Array.isArray(s) && s.length > 0 && s[s.length - 1][0] < D)) { blocked = w.ticker; return true; }
        return false;
      });
      // the wait names the ticker it waits on (final review I3)
      if (blocked) { waiting = { date: D, why: "prices:" + blocked }; return true; }
      // money in / out: every live record dated on or before D that no day has applied yet (a late one lands here)
      var flows = live.filter(function (f) { return !used[f.id] && f.date <= D; });
      var flowThb = 0;
      flows.forEach(function (f) { flowThb += num(f.thb); });
      var res = stepSystem(state, { date: D, series: series, rates: input.rates, watchlist: engineWatchlist(clean), flowThb: round2(flowThb) });
      if (res.notes.length) { waiting = { date: D, why: res.notes[0] === "no-rate" ? "rate" : String(res.notes[0]).replace(/^no-price:/, "prices:") }; return true; }
      var day = { date: D, settingsId: pending ? null : entry.id, writtenAt: null, closes: res.closes,
        system: { value: res.value, cashThb: res.cash, trades: res.trades, orders: res.orders }, real: null };
      if (flows.length) { day.flowIds = flows.map(function (f) { return f.id; }); flows.forEach(function (f) { used[f.id] = true; }); }
      if (i < days.length - 1) day.late = true;
      newDays.push(day);
      added.push(D);
      state = { shares: res.shares, cash: res.cash, flat: state.flat, orders: res.orders, lastDate: D, dip: res.dip, dipExits: res.dipExits };
      return false;
    });

    if (newDays.length) {
      if (pending) {
        var from = newDays[0].date;
        var entryNew = { id: "set-" + from + "-" + hash(settingsKey(pending)), from: from, watchlist: pending.watchlist, grades: pending.grades };
        out.settings.push(entryNew);
        newDays.forEach(function (d) { d.settingsId = entryNew.id; });
      }
      newDays.forEach(function (d) { d.writtenAt = stamp; });
      // PM's sleeve as read now → the newest day written only
      var newest = newDays[newDays.length - 1], prev = lastReal(out);
      var pm = isObj(input.pm) && isObj(input.pm.sleeve) ? input.pm.sleeve : isObj(input.pm) && Array.isArray(input.pm.holdings) ? input.pm : null;
      var real = pm ? realOf(pm, series, input.rates, newest.date) : null;
      if (!real) newest.realNote = "pm-unread";
      else {
        // PM gave no cash (only typed cash counts — final review I1) → carry the last recorded cash plus the money in / out
        // every book day after that record applied (a deposit is not a loss on the real side) · the day says so
        if (real.cashThb == null) {
          var carried = num(prev.cashThb);
          if (carried != null) {
            out.book.concat(newDays).forEach(function (d) { if (isObj(d) && isDay(d.date) && d.date > prev.date) carried += flowOfDay(out, d); });
            carried = round2(carried);
          }
          real.cashThb = carried;
          newest.realNote = "cash-kept";
        }
        if (!sameReal(real, prev)) newest.real = real;
      }
      // the closes of what the real portfolio holds, for the split check
      var heldReal = isObj(newest.real) ? newest.real.holdings : prev.holdings;
      Object.keys(heldReal || {}).forEach(function (tk) { var c = closeAt(series, tk, newest.date); if (c != null) newest.closes[tk] = c; });
      out.book = out.book.concat(newDays);
    }
    return { run: out, added: added, waiting: waiting };
  }

  var SystemTradingPort = { VERSION: VERSION, COST: COST,
    rateOn: rateOn, closeOn: closeOn, closeAt: closeAt, startRun: startRun, systemState: systemState, stepSystem: stepSystem,
    tradingDays: tradingDays, realOf: realOf, advance: advance,
    SPLIT_RATIOS: SPLIT_RATIOS, findSplits: findSplits, realAt: realAt,
    flowEditable: flowEditable, valuesOf: valuesOf, benchOf: benchOf, verdictOf: verdictOf, cashHints: cashHints, youDid: youDid, matchOf: matchOf,
    mergeDocs: mergeDocs, summaryOf: summaryOf,
    _internal: { num: num, floor2: floor2, ceil4: ceil4 } };
  if (typeof window !== "undefined") window.SystemTradingPort = SystemTradingPort;
  if (typeof module !== "undefined" && module.exports) module.exports = SystemTradingPort;
})(typeof window !== "undefined" ? window : this);
