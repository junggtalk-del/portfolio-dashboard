// The public Model 8 signals page — the server side (lib/public-8-signals.js + api/ohlc.js ?mode=8)
//   node scripts/public-8-signals-test.js
// Spec: docs/superpowers/specs/2026-12-29-model8-design.md (§ /model8) · plan Task 10
// What must stay true:
//   · the zones are Model 8's (SMA 225, not 200) walked as /model7c walks them: ซื้อ from nothing · เติมกลับ from half ·
//     ลด 50% from full · ขาย from full or half
//   · a stock whose half episode is open says HALF ("เข้าเงื่อนไข ซื้อครึ่งไม้") on days 1–3 from the cross · a broken
//     episode says HALFSELL from its first EMA-down close · the half lot needs QQQ's close ≥ its SMA 150 on the cross day
//   · QQQ is fetched once per answer · without QQQ there is no half signal and the answer says so (qqqOk false)
//   · tickers only leave the server · ?mode=8 exactly · 405 / 503 / memo 5 minutes / cache headers as /model7c
"use strict";
var L = require("../lib/public-8-signals.js");
var R8 = require("../public/model8-rules.js");
var T = require("../public/technical-indicators.js");
var fs = require("fs"), path = require("path");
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
function pairs(dates, closes) { return closes.map(function (c, i) { return [dates[i], c]; }); }
var LAST = "2026-12-18";   // a Friday
// a day's bar is final at 00:00 UTC of the next day (SystemTrading.cleanSeries) → fetched 03:00 UTC the next day
function morningAfter(d) { return new Date(Date.parse(d + "T00:00:00Z") + DAY + 3 * 3600e3).toISOString(); }
var NOW = Date.parse("2026-12-19T03:00:00Z");   // Friday's close is final

console.log("== the module ==");
t("lib/public-8-signals.js loads · VERSION p8-2 · KINDS BUY TOPUP HALF REDUCE SELL HALFSELL · ALERT_DAYS 3 · no track record",
  L.VERSION === "p8-2" && same(L.KINDS, ["BUY", "TOPUP", "HALF", "REDUCE", "SELL", "HALFSELL"]) && L.ALERT_DAYS === 3 &&
  L.trackRecord === undefined && L.simulate === undefined, { v: L.VERSION, k: L.KINDS });
var SRC8 = fs.readFileSync(path.join(__dirname, "..", "lib", "public-8-signals.js"), "utf8");
t("history = the last 1000 days, sliding with today (2026-12-29 → 2024-04-03) · the fetch uses it",
  typeof L.historyStart === "function" && L.historyStart(Date.parse("2026-12-29T03:00:00Z")) === new Date(Date.parse("2026-12-29T03:00:00Z") - 1000 * DAY).toISOString().slice(0, 10) &&
  L.historyStart(Date.parse("2026-12-29T03:00:00Z")) === "2024-04-03" && /historyStart\(/.test(SRC8.slice(SRC8.indexOf("function defaultDeps"))),
  typeof L.historyStart === "function" ? L.historyStart(Date.parse("2026-12-29T03:00:00Z")) : null);
// 2026-12-30 (the user): a US close from 05:00 Thai — the fetch asks Yahoo through tomorrow from 22:00 UTC (lib/ohlc-end-date.js,
// tested in scripts/ohlc-end-date-test.js), not through today's UTC date
t("the fetch's last day is ohlcEndDate(tk, now) — a stock through tomorrow from 22:00 UTC (not today's UTC date)",
  SRC8.indexOf('require("./ohlc-end-date")') >= 0 && SRC8.slice(SRC8.indexOf("function defaultDeps")).indexOf("ohlcEndDate(tk, now)") >= 0 &&
  SRC8.slice(SRC8.indexOf("function defaultDeps"), SRC8.indexOf("function onlyMode8")).indexOf("toISOString().slice(0, 10))") < 0);
t("the walk, the ticker rules and the settings reader are /model7c's (one walk in the repo) · the zones are Model8Rules.zonesOf",
  /require\("\.\/public-7c-signals(\.js)?"\)/.test(SRC8) && /\.walk\(/.test(SRC8) && /zonesOf\(/.test(SRC8) && /halfEpisode\(/.test(SRC8) &&
  /readDocDefault/.test(SRC8) && !/function walk\(/.test(SRC8));

console.log("== BUY / REDUCE / SELL from SMA 225 zones ==");
var D = weekdays(301, LAST);
var rise = D.map(function (d, i) { return 100 + i; });
var R1 = L.rowOf("AAA", pairs(D, rise), null);
t("a steady rise → newest signal ซื้อ on the first close with an SMA 225 (bar 224, not 7C's bar 199)",
  !!R1.event && R1.event.kind === "BUY" && R1.event.date === D[224] && R1.held === "full", R1.event);
var crash = rise.slice(0, 300).concat([200]);
var R2 = L.rowOf("AAA", pairs(D, crash), null);
t("…then a close under SMA 225 on the last bar → ขาย on 18 Dec · the close kept", !!R2.event && R2.event.kind === "SELL" && R2.event.date === LAST && R2.close === 200, R2);
// a close between SMA 200 and SMA 225 is a ขาย for Model 8 (7C would still be in the uptrend)
var D3 = weekdays(320, LAST), c3 = [];
for (var i = 0; i < 320; i++) c3.push(i < 300 ? 100 + i : c3[i - 1] * 0.99);
var e12 = T.calculateEMA(c3, 12), e26 = T.calculateEMA(c3, 26), s225 = T.calculateSMA(c3, 225), cross = -1;
for (var j = 300; j < 320; j++) if (e12[j] <= e26[j]) { cross = j; break; }
var R3 = L.rowOf("AAA", pairs(D3.slice(0, cross + 1), c3.slice(0, cross + 1)), null);
t("a rise then a 1%-a-day fall → ลด 50% on the first close EMA 12 ≤ EMA 26 while above SMA 225 (worked out here)",
  cross > 300 && c3[cross] > s225[cross] && !!R3.event && R3.event.kind === "REDUCE" && R3.event.date === D3[cross], { cross: cross, ev: R3.event });
t("fewer than 225 closes → no zone, no signal, note short", L.rowOf("AAA", pairs(D, rise).slice(0, 224), null).note === "short");
t("no closes → note no-data", L.rowOf("AAA", [], null).note === "no-data");

console.log("== the half lot ==");
// 300 closes falling 400 → 250.5 (always under SMA 225: never bought) · then up 1.5% a close: EMA 12 crosses EMA 26 while
// the close is still under SMA 225 → a half episode opens (QQQ rising = above its SMA 150)
var HN = 320, HD = weekdays(HN, LAST), hc = [];
for (var a = 0; a < HN; a++) hc.push(a < 300 ? 400 - a * 0.5 : hc[a - 1] * 1.015);
var he12 = T.calculateEMA(hc, 12), he26 = T.calculateEMA(hc, 26), hs = T.calculateSMA(hc, 225), hx = -1;
for (var b = 300; b < HN; b++) if (he12[b] > he26[b] && he12[b - 1] <= he26[b - 1]) { hx = b; break; }
var QUP = HD.map(function (d, k) { return 200 + k; }), QDOWN = HD.map(function (d, k) { return 800 - k; });
function upto(k) { return { s: pairs(HD.slice(0, k + 1), hc.slice(0, k + 1)), q: pairs(HD.slice(0, k + 1), QUP.slice(0, k + 1)) }; }
t("(fixture) the cross is after the fall, its close under SMA 225 · Model8Rules says open on day 1",
  hx > 300 && hc[hx] < hs[hx] && !!R8.halfEpisode(upto(hx).s, upto(hx).q) && R8.halfEpisode(upto(hx).s, upto(hx).q).state === "open", { hx: hx });
var dayRows = [1, 2, 3, 4].map(function (d) { var u = upto(hx + d - 1); return L.rowOf("HHH", u.s, u.q); });
t("HALF shows on day 1..3 from the cross (the cross close = day 1) · its date is the cross",
  dayRows.slice(0, 3).every(function (r, k) { return !!r.event && r.event.kind === "HALF" && r.event.date === HD[hx] && r.eventBars === k + 1; }),
  dayRows.map(function (r) { return [r.event, r.eventBars]; }));
var C4 = [1, 2, 3, 4].map(function (d) {
  var at = morningAfter(HD[hx + d - 1]);
  return L.compute({ tickers: ["HHH"], now: Date.parse(at), data: { HHH: { bars: bars(HD.slice(0, hx + d), hc.slice(0, hx + d)), fetchedAt: at } },
    qqq: { bars: bars(HD.slice(0, hx + d), QUP.slice(0, hx + d)), fetchedAt: at } });
});
t("compute: HALF listed on days 1, 2, 3 (day 1 → 3) · day 4 → off the page, quiet",
  C4.slice(0, 3).every(function (c, k) { return c.signals.length === 1 && c.signals[0].kind === "HALF" && c.signals[0].day === k + 1; }) &&
  C4[3].signals.length === 0 && same(C4[3].quiet, ["HHH"]) && C4.every(function (c) { return c.qqqOk === true; }), C4.map(function (c) { return [c.signals, c.quiet]; }));
var noQ = L.rowOf("HHH", upto(hx).s, pairs(HD.slice(0, hx + 1), QDOWN.slice(0, hx + 1)));
t("HALF needs QQQ ≥ SMA 150 on the cross: QQQ falling (under its SMA 150) → no HALF (no event at all)", noQ.event === null, noQ.event);
var noQ2 = L.rowOf("HHH", upto(hx).s, null), noQ3 = L.rowOf("HHH", upto(hx).s, pairs(HD.slice(hx - 60, hx + 1), QUP.slice(hx - 60, hx + 1)));
t("…no QQQ closes, or too few for SMA 150 (qqq-unknown) → no HALF", noQ2.event === null && noQ3.event === null, [noQ2.event, noQ3.event]);
var CQ = L.compute({ tickers: ["HHH"], now: Date.parse(morningAfter(HD[hx])), data: { HHH: { bars: bars(HD.slice(0, hx + 1), hc.slice(0, hx + 1)), fetchedAt: morningAfter(HD[hx]) } }, qqq: null });
t("compute without QQQ → no half signal · quiet · qqqOk false (the page says it cannot tell)", CQ.signals.length === 0 && same(CQ.quiet, ["HHH"]) && CQ.qqqOk === false, CQ);
// open for 5 closes, then down 2% a close until EMA 12 ≤ EMA 26 → broken (ขายครึ่งไม้) from that close
var bc = hc.slice(0, hx + 5);
while (bc.length < HN) bc.push(bc[bc.length - 1] * 0.98);
var be12 = T.calculateEMA(bc, 12), be26 = T.calculateEMA(bc, 26), bx = -1;
for (var c = hx + 5; c < HN; c++) if (be12[c] <= be26[c]) { bx = c; break; }
var BQ = pairs(HD, QUP);
function brokenAt(k) { return L.rowOf("BBB", pairs(HD.slice(0, k + 1), bc.slice(0, k + 1)), BQ.slice(0, k + 1)); }
var BR1 = brokenAt(bx), BR3 = brokenAt(bx + 2), BR0 = brokenAt(bx - 1);
// 2026-12-29 (the user, after GOOG read "ขายครึ่งไม้" beside DDOG's SELL): Close ≤ SMA 225 comes first, as in the engine —
// a broken episode below SMA 225 is a SELL (ขาย) from the later of its SELL run's first close and its EMA-down close
var bsma = T.calculateSMA(bc, 225);
t("a broken episode below SMA 225 → SELL, not HALFSELL, from the EMA-down day: the day before still HALF-open · on it → SELL day 1 · two closes later day 3",
  bx > hx + 5 && bc[bx] <= bsma[bx] && !!BR1.event && BR1.event.kind === "SELL" && BR1.event.date === HD[bx] && BR1.eventBars === 1 &&
  !!BR3.event && BR3.event.kind === "SELL" && BR3.eventBars === 3 && !!BR0.event && BR0.event.kind === "HALF",
  { bx: bx, b1: BR1.event, b3: [BR3.event, BR3.eventBars], b0: BR0.event });
var M8F = require("./fixtures/m8-cases.js");
var UA = M8F.brokenAboveSma(0), UR = L.rowOf("UUU", UA.series, M8F.qqqUp(UA.series.length));
t("a broken episode with the close above SMA 225 → HALFSELL (ขายครึ่งไม้ห้ามหาย) on its EMA-down close, day 1",
  UR.zone === "REDUCE" && !!UR.event && UR.event.kind === "HALFSELL" && UR.event.date === UA.series[UA.since][0] && UR.eventBars === 1, [UR.zone, UR.event, UR.eventBars]);
var dc = UA.series.map(function (p) { return p[1]; }), kx = -1;
for (var g = 0; g < 60 && kx < 0; g++) { dc.push(dc[dc.length - 1] * 0.97); var ds = T.calculateSMA(dc, 225); if (dc[dc.length - 1] <= ds[dc.length - 1]) kx = dc.length - 1; }
var DS = M8F.zip(dc), DR = L.rowOf("UUU", DS, M8F.qqqUp(DS.length));
t("…then the close falls under SMA 225 after it → SELL from that close (the later of the two), day 1",
  kx > UA.since && !!DR.event && DR.event.kind === "SELL" && DR.event.date === DS[kx][0] && DR.eventBars === 1, { kx: kx, ev: DR.event, bars: DR.eventBars });
t("newestOf: the newer event wins · a tie on the same date → the half event",
  typeof L.newestOf === "function" &&
  same(L.newestOf({ date: "2026-12-17", kind: "REDUCE" }, { date: "2026-12-17", kind: "HALFSELL" }), { date: "2026-12-17", kind: "HALFSELL" }) &&
  same(L.newestOf({ date: "2026-12-18", kind: "SELL" }, { date: "2026-12-17", kind: "HALFSELL" }), { date: "2026-12-18", kind: "SELL" }) &&
  same(L.newestOf(null, { date: "2026-12-17", kind: "HALF" }), { date: "2026-12-17", kind: "HALF" }) && L.newestOf(null, null) === null);

console.log("== groups and ROC order ==");
var SO = L.sortSignals([{ ticker: "L", kind: "BUY", roc: 5 }, { ticker: "S1", kind: "SELL", roc: 2 }, { ticker: "H", kind: "HALF", roc: 40 }, { ticker: "R", kind: "REDUCE", roc: -3 },
  { ticker: "HS", kind: "HALFSELL", roc: -9 }, { ticker: "TP", kind: "TOPUP", roc: 12 }, { ticker: "N", kind: "HALF", roc: null }]);
t("buy group (ซื้อ · เติมกลับ · ครึ่งไม้) ROC high → low, no ROC last · ลด 50% · sell group (ขาย · ขายครึ่งไม้) ROC low → high",
  same(SO.map(function (s) { return s.ticker; }), ["H", "TP", "L", "N", "R", "HS", "S1"]), SO.map(function (s) { return s.ticker; }));
function data(closes, dates) { return { bars: bars(dates || D, closes), fetchedAt: new Date(NOW).toISOString() }; }
var C1 = L.compute({ tickers: ["AAA", "BBB", "CCC", "DDD", "EEE"], now: NOW, qqq: data(D.map(function (d, k) { return 200 + k; })), data: {
  AAA: data(crash), BBB: data(rise), CCC: { bars: [], fetchedAt: null, error: "Yahoo 404" },
  DDD: data(rise.slice(0, 299), D.slice(0, 299)), EEE: data(rise.slice(0, 150), D.slice(-150)) } });
t("compute: AAA ขาย day 1 (with close and ROC) · BBB quiet · CCC failed · DDD stale · EEE short · asOf 18 Dec · no track key",
  C1.asOf === LAST && C1.signals.length === 1 && C1.signals[0].ticker === "AAA" && C1.signals[0].kind === "SELL" && C1.signals[0].day === 1 && C1.signals[0].close === 200 &&
  typeof C1.signals[0].roc === "number" && same(C1.quiet, ["BBB"]) && same(C1.failed, ["CCC"]) && same(C1.stale, ["DDD"]) && same(C1.short, ["EEE"]) && !("track" in C1), C1);
var CN = L.compute({ tickers: ["AAA"], now: NOW, data: { AAA: { bars: [{ date: LAST, close: null }, { date: "2026-12-17", close: "" }], fetchedAt: null } }, qqq: null });
t("closes null / '' never read as 0 → no-data, listed failed", same(CN.failed, ["AAA"]) && CN.signals.length === 0, CN);

console.log("== the handler: GET /api/ohlc?mode=8 ==");
var H = require("../api/ohlc.js");
t("api/ohlc.js exports eight(req, res, deps) — lib/public-8-signals.js handle", typeof H.eight === "function" && H.eight === L.handle);
var SRCAPI = fs.readFileSync(path.join(__dirname, "..", "api", "ohlc.js"), "utf8");
t("api/ohlc.js hands ?mode=8 to the Model 8 signals · ?mode=7c still to the 7C ones", /mode === "8"\) return eight\(req, res\)/.test(SRCAPI) && /mode === "7c"\) return sevenC\(req, res\)/.test(SRCAPI));
function fakeRes() {
  var r = { statusCode: 0, headers: {}, body: null };
  r.setHeader = function (k, v) { r.headers[k.toLowerCase()] = v; };
  r.end = function (b) { r.body = b; };
  return r;
}
var DOC = { v: 1, config: { savedAt: 1, grades: [{ name: "A", cap: 15, min: 10, max: 15 }], gradeOf: { AAA: "A", BBB: "A" }, tickers: ["AAA", "BBB"],
  holdings: ["ZZHELD"], weights: { AAA: 12.5, ZZHELD: 7 }, source: "pm" } };
var asked = [];
var QQQD = data(D.map(function (d, k) { return 200 + k; }));
var deps = { readDoc: function () { return Promise.resolve(DOC); },
  getBars: function (tk) { asked.push(tk); return Promise.resolve(tk === "AAA" ? data(crash) : tk === "BBB" ? data(rise) : tk === "QQQ" ? QQQD : { bars: [], error: "x" }); },
  now: function () { return NOW; } };
var steps = [];
steps.push(function () {
  var res = fakeRes();
  return H.eight({ url: "/api/ohlc?mode=8", headers: {} }, res, deps).then(function () {
    var body = JSON.parse(res.body);
    t("200 with no password · ok · version p8-2 · asOf 18 Dec · AAA ขาย day 1 · BBB quiet · qqqOk true", res.statusCode === 200 && body.ok === true && body.version === "p8-2" &&
      body.asOf === LAST && body.signals.length === 1 && body.signals[0].kind === "SELL" && same(body.quiet, ["BBB"]) && body.qqqOk === true, body);
    t("fetched AAA, BBB and QQQ once (for the half lot) — not the held one, not QQQM", same(asked.slice().sort(), ["AAA", "BBB", "QQQ"]), asked);
    t("no track record in the answer · never holdings, weights, grades or the held ticker", !("track" in body) && !/ZZHELD|weights|holdings|gradeOf|grades|12\.5/.test(res.body), res.body);
    t("cache: s-maxage=900, stale-while-revalidate=86400 · JSON", res.headers["cache-control"] === "s-maxage=900, stale-while-revalidate=86400" && /application\/json/.test(res.headers["content-type"]), res.headers);
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.eight({ url: "/api/ohlc?mode=8" }, res, { readDoc: deps.readDoc, getBars: function (tk) { return tk === "QQQ" ? Promise.reject(new Error("429")) : deps.getBars(tk); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("QQQ cannot be fetched → the signals still come · qqqOk false · a short cache (60 s), not kept in memory",
      res.statusCode === 200 && same(body.failed, []) && body.qqqOk === false && res.headers["cache-control"] === "s-maxage=60", { status: res.statusCode, q: body.qqqOk, h: res.headers });
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.eight({ url: "/api/ohlc?mode=8" }, res, { readDoc: function () { return Promise.reject(new Error("https://secret.example/rest/v1 failed")); }, getBars: deps.getBars, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("the settings copy cannot be read → 502 settings-unreadable · no server detail · 60 s", res.statusCode === 502 && body.error === "settings-unreadable" &&
      !/secret|rest\/v1/.test(res.body) && res.headers["cache-control"] === "s-maxage=60", { status: res.statusCode, body: res.body });
  });
});
steps.push(function () {
  var res = fakeRes(), n = 0;
  return H.eight({ url: "/api/ohlc?mode=8" }, res, { readDoc: function () { return Promise.resolve(null); }, getBars: function (tk) { n++; return deps.getBars(tk); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("no settings copy yet → 200 · count 0 · empty lists · nothing fetched (not even QQQ)", res.statusCode === 200 && body.ok === true && body.count === 0 && body.signals.length === 0 && n === 0, { body: body, n: n });
  });
});
steps.push(function () {
  var res = fakeRes();
  return H.eight({ url: "/api/ohlc?mode=8" }, res, { readDoc: deps.readDoc, getBars: function () { return Promise.reject(new Error("429")); }, now: deps.now }).then(function () {
    var body = JSON.parse(res.body);
    t("no stock produced a close → 503 prices-unavailable · no-store", res.statusCode === 503 && body.ok === false && body.error === "prices-unavailable" && res.headers["cache-control"] === "no-store",
      { status: res.statusCode, body: body, h: res.headers });
  });
});
steps.push(function () {
  var res = fakeRes();
  return H({ url: "/api/ohlc?mode=8&x=1", method: "GET", headers: {} }, res).then(function () {
    var body = JSON.parse(res.body);
    t("only ?mode=8: any other query (?mode=8&x=1) → 400 bad-query, cacheable, nothing read or fetched",
      res.statusCode === 400 && body.error === "bad-query" && res.headers["cache-control"] === "s-maxage=3600", { status: res.statusCode, body: res.body });
    var res2 = fakeRes(), read = 0;
    return H.eight({ url: "/api/ohlc?mode=8", method: "POST" }, res2, { readDoc: function () { read++; return deps.readDoc(); }, getBars: deps.getBars, now: deps.now }).then(function () {
      t("…POST → 405 (allow GET, HEAD), the settings copy not read", res2.statusCode === 405 && read === 0 && res2.headers.allow === "GET, HEAD", { status: res2.statusCode, read: read });
    });
  });
});
steps.push(function () {
  var n = 0, clock = NOW;
  var h = L.makeHandler({ readDoc: deps.readDoc, getBars: function (tk) { n++; return deps.getBars(tk); }, now: function () { return clock; } });
  var r1 = fakeRes(), r2 = fakeRes(), r3 = fakeRes();
  return h({ url: "/api/ohlc?mode=8", method: "GET" }, r1).then(function () {
    clock = NOW + 4 * 60e3;
    return h({ url: "/api/ohlc?mode=8", method: "GET" }, r2);
  }).then(function () {
    t("memo: a warm instance answers again within 5 minutes from memory (2 stocks + QQQ fetched once) · the same body", n === 3 && r2.statusCode === 200 && r2.body === r1.body, { n: n });
    clock = NOW + 6 * 60e3;
    return h({ url: "/api/ohlc?mode=8", method: "GET" }, r3);
  }).then(function () {
    t("…after 5 minutes it works it out again (6 fetches)", n === 6 && r3.statusCode === 200, n);
  });
});
steps.push(function () {
  console.log("== /model7c untouched ==");
  var L7 = require("../lib/public-7c-signals.js");
  t("lib/public-7c-signals.js still VERSION p7c-5 with its own walk · readDocDefault exported for /model8 (no behaviour change)",
    L7.VERSION === "p7c-5" && typeof L7.walk === "function" && typeof L7.readDocDefault === "function" && same(L7.KINDS, ["BUY", "TOPUP", "REDUCE", "SELL"]));
});

steps.reduce(function (p, fn) { return p.then(fn); }, Promise.resolve()).catch(function (e) {
  fail++;
  console.log("  FAIL  the run threw — " + (e && e.stack || e));
}).then(function () {
  console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
  process.exit(fail ? 1 : 0);
});
