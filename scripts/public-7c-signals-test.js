// The public Model 7C signals page — the server side (lib/public-7c-signals.js + api/ohlc.js ?mode=7c)
//   node scripts/public-7c-signals-test.js
// Spec: docs/superpowers/specs/2026-12-21-public-7c-signals-design.md
// What must stay true:
//   · signals read as if the visitor followed the system all along: ซื้อ from nothing · เติมกลับ from half · ลด 50% from
//     full · ขาย from full or half — a REDUCE / SELL zone on a stock the system never bought is no signal
//   · only the newest signal of a stock counts, on the page for days 1–3 (weekdays to the page's close date)
//   · a stock whose closes stop before the page's close date gets no signal (stale) · a failed fetch is named
//   · the answer carries tickers only — never the settings copy's holdings or weights · no password · a CDN cache header
"use strict";
var L = require("../lib/public-7c-signals.js");
var T = require("../public/technical-indicators.js");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + JSON.stringify(extra).slice(0, 600) : "")); }
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
var DAY = 864e5;
// n weekdays ending on `last` (a weekday), oldest first
function weekdays(n, last) {
  var out = [], x = Date.parse(last + "T00:00:00Z");
  while (out.length < n) { var d = new Date(x); if (d.getUTCDay() > 0 && d.getUTCDay() < 6) out.unshift(d.toISOString().slice(0, 10)); x -= DAY; }
  return out;
}
function bars(dates, closes) { return dates.map(function (d, i) { return { date: d, open: closes[i], high: closes[i], low: closes[i], close: closes[i], volume: 1 }; }); }
var LAST = "2026-12-18";   // a Friday
var NOW = Date.parse("2026-12-19T03:00:00Z");   // Friday's close is final

console.log("== the module ==");
t("lib/public-7c-signals.js loads · VERSION p7c-1 · ALERT_DAYS 3", L.VERSION === "p7c-1" && L.ALERT_DAYS === 3);

// (final review 1) a signal's day = trading days in the stock's own closes from its date to the page's close, both counted —
// the full page's runBars — never weekdays: a market holiday has no bar and must not use up a day

console.log("== walk: the system's position from nothing held ==");
function Z(list) { return list.map(function (z, i) { return { date: "d" + i, zone: z }; }); }
var W1 = L.walk(Z([null, "HOLD", "BUY", "BUY", "REDUCE", "REDUCE", "BUY", "SELL", "SELL", "BUY"]));
t("BUY from nothing → ซื้อ · REDUCE from full → ลด 50% · BUY from half → เติมกลับ · SELL → ขาย · BUY again → ซื้อ",
  same(W1.events, [{ date: "d2", kind: "BUY" }, { date: "d4", kind: "REDUCE" }, { date: "d6", kind: "TOPUP" }, { date: "d7", kind: "SELL" }, { date: "d9", kind: "BUY" }]) && W1.held === "full", W1);
var W2 = L.walk(Z(["SELL", "REDUCE", "REDUCE", "HOLD", "SELL"]));
t("REDUCE and SELL zones on a stock the system never bought → no signal at all · nothing held", W2.events.length === 0 && W2.held === "none", W2);
var W3 = L.walk(Z(["BUY", "REDUCE", "SELL"]));
t("SELL from half → ขาย", same(W3.events.map(function (e) { return e.kind; }), ["BUY", "REDUCE", "SELL"]) && W3.held === "none", W3);
var W4 = L.walk(Z(["BUY", "HOLD", "HOLD", "REDUCE", "HOLD", "REDUCE"]));
t("HOLD changes nothing · a second REDUCE run while half → no second ลด 50%", same(W4.events.map(function (e) { return e.kind; }), ["BUY", "REDUCE"]) && W4.held === "half", W4);
t("nothing / junk in → no events, nothing held", same(L.walk(null), { held: "none", events: [] }) && same(L.walk([null, 5, { zone: "BUY" }]), { held: "none", events: [] }));

console.log("== one stock's closes → its newest signal ==");
// 260 weekdays rising 100 → 359: BUY on the first bar with an SMA 200 (old) · then a crash on the last bar → ขาย
var D = weekdays(261, LAST);
var rise = D.map(function (d, i) { return 100 + i; });
var crash = rise.slice(0, 260).concat([150]);
var R1 = L.rowOf("AAA", D.map(function (d, i) { return [d, crash[i]]; }));
t("a steady rise then a crash under SMA 200 on the last close → newest signal ขาย on 18 Dec · the close kept",
  R1.zone === "SELL" && R1.event && R1.event.kind === "SELL" && R1.event.date === LAST && R1.close === 150 && R1.date === LAST, R1);
var R2 = L.rowOf("AAA", D.map(function (d, i) { return [d, rise[i]]; }));
t("the steady rise alone → newest signal ซื้อ on the first bar with an SMA 200 (long ago)", R2.event && R2.event.kind === "BUY" && R2.event.date === D[199], R2.event);
// rise 300 weekdays then fall 1% a day: the first bar EMA 12 ≤ EMA 26 (still above SMA 200) → ลด 50%
var D3 = weekdays(320, LAST), c3 = [];
for (var i = 0; i < 320; i++) c3.push(i < 300 ? 100 + i : c3[i - 1] * 0.99);
var e12 = T.calculateEMA(c3, 12), e26 = T.calculateEMA(c3, 26), s200 = T.calculateSMA(c3, 200), cross = -1;
for (var j = 300; j < 320; j++) if (e12[j] <= e26[j]) { cross = j; break; }
var R3 = L.rowOf("AAA", D3.map(function (d, k) { return [d, c3[k]]; }));
t("a rise then a 1%-a-day fall → ลด 50% on the first bar EMA 12 ≤ EMA 26 while above SMA 200 (worked out here from the indicators)",
  cross > 300 && c3[cross] > s200[cross] && R3.event && R3.event.kind === "REDUCE" && R3.event.date === D3[cross], { cross: cross, ev: R3.event });
t("fewer than 200 closes → no zone, no signal, note short", L.rowOf("AAA", D.slice(0, 150).map(function (d, i) { return [d, rise[i]]; })).note === "short");
t("no closes → note no-data", L.rowOf("AAA", []).note === "no-data");

console.log("== compute: the whole list ==");
function data(closes, dates) { return { bars: bars(dates || D, closes), fetchedAt: new Date(NOW).toISOString() }; }
var C1 = L.compute({ tickers: ["AAA", "BBB", "CCC", "DDD", "EEE"], now: NOW, data: {
  AAA: data(crash),                                   // ขาย today (day 1)
  BBB: data(rise),                                    // ซื้อ long ago → quiet
  CCC: { bars: [], fetchedAt: null, error: "Yahoo 404" },   // failed
  DDD: data(rise.slice(0, 259), D.slice(0, 259)),    // closes stop on 16 Dec → stale
  EEE: data(rise.slice(0, 150), D.slice(-150)) } });     // 150 closes up to 18 Dec → no SMA 200 yet
t("asOf = the newest final close across the list (18 Dec)", C1.asOf === LAST, C1.asOf);
t("signals: AAA ขาย, day 1, with its close · BBB quiet · CCC failed · DDD stale · EEE short",
  same(C1.signals, [{ ticker: "AAA", kind: "SELL", date: LAST, day: 1, close: 150 }]) && same(C1.quiet, ["BBB"]) && same(C1.failed, ["CCC"]) && same(C1.stale, ["DDD"]) && same(C1.short, ["EEE"]), C1);
// the same crash on Wednesday 16 Dec, the page's close Friday 18 Dec → day 3 · on Monday 21 Dec → gone
var DW = weekdays(259, "2026-12-16"), crashW = DW.map(function (d, i) { return i < 258 ? 100 + i : 150; });
var extra = [crashW[258] * 0.99, crashW[258] * 0.98];
var C2 = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: data(crashW.concat(extra), DW.concat(["2026-12-17", "2026-12-18"])) } });
t("a ขาย on Wed 16 Dec, the page's close Fri 18 Dec → still listed, day 3", C2.signals.length === 1 && C2.signals[0].day === 3 && C2.signals[0].date === "2026-12-16", C2.signals);
var C3 = L.compute({ tickers: ["AAA"], now: Date.parse("2026-12-22T03:00:00Z"),
  data: { AAA: { bars: bars(DW.concat(["2026-12-17", "2026-12-18", "2026-12-21"]), crashW.concat(extra, [extra[1] * 0.99])), fetchedAt: "2026-12-22T03:00:00.000Z" } } });
t("…on Mon 21 Dec it is day 4 → off the page, quiet", C3.signals.length === 0 && same(C3.quiet, ["AAA"]), C3);
var CW = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: data(crashW, DW) } });
t("Wed's ขาย seen on Fri 18 Dec when the stock's own closes stop on Wed but no other stock is newer → asOf 16 Dec, day 1", CW.asOf === "2026-12-16" && CW.signals[0].day === 1, CW);
var CU = L.compute({ tickers: ["AAA"], now: Date.parse("2026-12-18T20:00:00Z"), data: { AAA: { bars: bars(D, crash), fetchedAt: "2026-12-18T20:00:00.000Z" } } });
t("18 Dec's bar not final yet (fetched 20:00 UTC that day) → not counted: asOf 17 Dec, no ขาย", CU.asOf === "2026-12-17" && CU.signals.length === 0, CU);
var CJ = L.compute({ tickers: ["AAA", "", null, "aaa", "AAA"], now: NOW, data: { AAA: data(crash) } });
t("tickers: blanks / junk / lower case / repeats dropped (only real symbols, once)", CJ.signals.length === 1 && CJ.count === 1, CJ);
var CN = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: { bars: [{ date: LAST, close: null }, { date: "2026-12-17", close: "" }, { date: "2026-12-16", close: "abc" }], fetchedAt: null } } });
t("closes null / '' / text never read as 0 → no-data, listed failed (no closes at all)", same(CN.failed, ["AAA"]) && CN.signals.length === 0, CN);
var CO = L.compute({ tickers: ["BBB", "AAA", "CCC"], now: NOW, data: { AAA: data(crash), BBB: data(crash), CCC: data(rise.slice(0, 258).concat([358, 359, 120]), D) } });
t("order: ขาย group A–Z when the same day (AAA, BBB, CCC)", same(CO.signals.map(function (s) { return s.ticker; }), ["AAA", "BBB", "CCC"]), CO.signals);
var CN2 = L.compute({ tickers: ["AAA", "WWW"], now: NOW, data: { AAA: data(crashW.concat(extra), DW.concat(["2026-12-17", "2026-12-18"])), WWW: data(crash) } });
t("order: inside a group the newest signal first (WWW 18 Dec before AAA 16 Dec)", same(CN2.signals.map(function (s) { return s.ticker; }), ["WWW", "AAA"]), CN2.signals);

console.log("== final review 1: a market holiday does not use up a day ==");
// Fri 25 Dec 2026 is a US market holiday: no bar. A ขาย on Wed 23 Dec, the page's close Mon 28 Dec = bars 23 · 24 · 28 → day 3
var DH = weekdays(262, "2026-12-28").filter(function (d) { return d !== "2026-12-25"; });
function crashOn(day) { return DH.map(function (d, i) { return d < day ? 100 + i : 150 - (i - DH.indexOf(day)); }); }
var HN = Date.parse("2026-12-29T03:00:00Z");
var CH1 = L.compute({ tickers: ["AAA"], now: HN, data: { AAA: { bars: bars(DH, crashOn("2026-12-23")), fetchedAt: "2026-12-29T03:00:00.000Z" } } });
t("ขาย on Wed 23 Dec, closed Fri 25 Dec, page Mon 28 Dec → still on the page, day 3 (not day 4)", CH1.signals.length === 1 && CH1.signals[0].date === "2026-12-23" && CH1.signals[0].day === 3, CH1);
var CH2 = L.compute({ tickers: ["AAA"], now: HN, data: { AAA: { bars: bars(DH, crashOn("2026-12-24")), fetchedAt: "2026-12-29T03:00:00.000Z" } } });
t("ขาย on Thu 24 Dec, page Mon 28 Dec → day 2 (the orange light is not skipped)", CH2.signals.length === 1 && CH2.signals[0].day === 2, CH2.signals);
t("rowOf gives the trading days since the newest signal (eventBars): 23 Dec → 28 Dec = 3", L.rowOf("AAA", DH.map(function (d, i) { return [d, crashOn("2026-12-23")[i]]; })).eventBars === 3);
var DT = weekdays(330, LAST), cT = [];
for (var q = 0; q < 330; q++) cT.push(q < 300 ? 100 + q : q < 318 ? cT[q - 1] * 0.99 : cT[q - 1] * 1.03);
var RT = L.rowOf("AAA", DT.map(function (d, k) { return [d, cT[k]]; }));
t("TOPUP through rowOf: a rise, a dip (ลด 50%), a rise again → the newest signal เติมกลับ, the system full", RT.event && RT.event.kind === "TOPUP" && RT.held === "full", { ev: RT.event, held: RT.held });

console.log("== the handler: GET /api/ohlc?mode=7c ==");
// the live closes come straight from Yahoo (the provider's fetchYahooBars) — not through getHistoricalBars, whose one-file
// cache is read and rewritten whole on every call (117 MB on the local server: ~3 s a stock, one after another)
var PROV = require("../lib/backtest/marketDataProvider.js");
var SRC = require("fs").readFileSync(require("path").join(__dirname, "..", "lib", "public-7c-signals.js"), "utf8");
t("the provider exports fetchYahooBars · the signals read it, never getHistoricalBars (no cache file per stock)",
  typeof PROV.fetchYahooBars === "function" && /fetchYahooBars/.test(SRC) && !/getHistoricalBars/.test(SRC));
var VJF = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "vercel.json"), "utf8"));
t("vercel.json gives api/ohlc.js up to 60 s (24–40 stocks in one call)", !!VJF.functions && !!VJF.functions["api/ohlc.js"] && VJF.functions["api/ohlc.js"].maxDuration === 60, VJF.functions);
var H = require("../api/ohlc.js");
t("api/ohlc.js exports sevenC(req, res, deps)", typeof H.sevenC === "function");
function fakeRes() {
  var r = { statusCode: 0, headers: {}, body: null };
  r.setHeader = function (k, v) { r.headers[k.toLowerCase()] = v; };
  r.end = function (b) { r.body = b; };
  return r;
}
var DOC = { v: 1, updatedAt: "2026-12-18T10:00:00.000Z", config: { savedAt: 1, grades: [{ name: "A", cap: 15, min: 10, max: 15 }], gradeOf: { AAA: "A", BBB: "A" },
  tickers: ["AAA", "BBB"], holdings: ["ZZHELD"], weights: { AAA: 12.5, ZZHELD: 7 }, source: "pm" } };
var asked = [];
var deps = { readDoc: function () { return Promise.resolve(DOC); },
  getBars: function (tk) { asked.push(tk); return Promise.resolve(tk === "AAA" ? data(crash) : tk === "BBB" ? data(rise) : { bars: [], error: "x" }); },
  now: function () { return NOW; } };
var steps = [];
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c", headers: {} }, res, deps).then(function () {
    var body = JSON.parse(res.body);
    t("200 with no password · ok · asOf 18 Dec · AAA ขาย day 1 · BBB quiet", res.statusCode === 200 && body.ok === true && body.asOf === LAST &&
      same(body.signals, [{ ticker: "AAA", kind: "SELL", date: LAST, day: 1, close: 150 }]) && same(body.quiet, ["BBB"]), body);
    t("fetched only the watchlist tickers (AAA, BBB) — not the held one", same(asked.slice().sort(), ["AAA", "BBB"]), asked);
    t("the answer never carries holdings, weights, grades or the held ticker", !/ZZHELD|weights|holdings|gradeOf|grades|12\.5/.test(res.body), res.body);
    t("cache: s-maxage=900, stale-while-revalidate=86400 · JSON", res.headers["cache-control"] === "s-maxage=900, stale-while-revalidate=86400" && /application\/json/.test(res.headers["content-type"]), res.headers);
    t("computedAt is the server's time (ISO)", body.computedAt === new Date(NOW).toISOString(), body.computedAt);
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: function () { return Promise.reject(new Error("https://secret.example/rest/v1 failed")); }, getBars: deps.getBars, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("the settings copy cannot be read → 502 · ok false · a plain reason with no server detail · short cache (60 s)",
      res.statusCode === 502 && body.ok === false && body.error === "settings-unreadable" && !/secret|rest\/v1/.test(res.body) && res.headers["cache-control"] === "s-maxage=60", { status: res.statusCode, body: res.body, h: res.headers });
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: function () { return Promise.resolve(null); }, getBars: deps.getBars, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("no settings copy yet → 200 · ok true · count 0 · empty lists", res.statusCode === 200 && body.ok === true && body.count === 0 && body.signals.length === 0, body);
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: deps.readDoc, getBars: function (tk) { return tk === "AAA" ? Promise.reject(new Error("boom")) : deps.getBars(tk); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("one fetch throws → that stock listed failed, the others still worked out", same(body.failed, ["AAA"]) && same(body.quiet, ["BBB"]), body);
    t("final review 2: some stocks failed → a short cache (60 s), not 15 minutes", res.headers["cache-control"] === "s-maxage=60", res.headers);
  });
});
steps.push(function () {
  console.log("== final review 2: Yahoo down for every stock ==");
  var res = fakeRes();
  return H.sevenC({ url: "/api/ohlc?mode=7c" }, res, { readDoc: deps.readDoc, getBars: function () { return Promise.reject(new Error("429")); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("no stock produced a close → 503 · ok false · prices-unavailable · no-store (the CDN never keeps it as the page)",
      res.statusCode === 503 && body.ok === false && body.error === "prices-unavailable" && res.headers["cache-control"] === "no-store", { status: res.statusCode, body: body, h: res.headers });
  });
});
steps.push(function () {
  console.log("== final review 3: only the one address is worked out ==");
  var res = fakeRes();
  return H({ url: "/api/ohlc?mode=7c&x=1", method: "GET", headers: {} }, res).then(function () {
    var body = JSON.parse(res.body);
    t("api/ohlc.js hands ?mode=7c to the signals · any other query (?mode=7c&x=1) → 400 bad-query, cacheable, nothing read or fetched",
      res.statusCode === 400 && body.ok === false && body.error === "bad-query" && res.headers["cache-control"] === "s-maxage=3600", { status: res.statusCode, body: res.body, h: res.headers });
    var res2 = fakeRes(), read = 0;
    return H.sevenC({ url: "/api/ohlc?mode=7c", method: "POST" }, res2, { readDoc: function () { read++; return deps.readDoc(); }, getBars: deps.getBars, now: deps.now }).then(function () {
      t("…POST → 405, the settings copy not read", res2.statusCode === 405 && read === 0, { status: res2.statusCode, read: read });
    });
  });
});
steps.push(function () {
  var n = 0, clock = NOW;
  var h = L.makeHandler({ readDoc: deps.readDoc, getBars: function (tk) { n++; return deps.getBars(tk); }, now: function () { return clock; } });
  var r1 = fakeRes(), r2 = fakeRes(), r3 = fakeRes();
  return h({ url: "/api/ohlc?mode=7c", method: "GET" }, r1).then(function () {
    clock = NOW + 4 * 60e3;
    return h({ url: "/api/ohlc?mode=7c", method: "GET" }, r2);
  }).then(function () {
    t("final review 3: a warm instance answers again within 5 minutes from memory (2 stocks fetched once) · the same body", n === 2 && r2.statusCode === 200 && r2.body === r1.body, { n: n });
    clock = NOW + 6 * 60e3;
    return h({ url: "/api/ohlc?mode=7c", method: "GET" }, r3);
  }).then(function () {
    t("…after 5 minutes it works it out again (4 fetches)", n === 4 && r3.statusCode === 200, n);
  });
});

steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
