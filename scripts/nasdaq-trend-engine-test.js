// Nasdaq Trend · the pure engine (public/nasdaq-trend-engine.js) — 2026-11-29
//   node scripts/nasdaq-trend-engine-test.js
// align() puts every series on NDX's trading days: [date, ndx, ma50, ma200, vix, vxn, vvix, term, pcDay, pc5]
// · a series missing a day gives null that day (never a shifted value) · pc5 never stretches across a data gap.
"use strict";
var path = require("path");
var NT = require(path.join(__dirname, "..", "public", "nasdaq-trend-engine.js"));
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400) : "")); }
}
function day(i) { return new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10); }
function series(n, fn) { var out = []; for (var i = 0; i < n; i++) { var v = fn(i); if (v != null) out.push([day(i), v]); } return out; }

console.log("== align: moving averages on NDX closes ==");
var ramp = series(300, function (i) { return i + 1; });
var R = NT.align({ ndx: ramp });
t("one row per NDX date, in order", R.length === 300 && R[0][0] === day(0) && R[299][0] === day(299));
t("MA50 at the last row of a 1..300 ramp = 275.5 · MA200 = 200.5", R[299][2] === 275.5 && R[299][3] === 200.5, R[299]);
t("MA50 first appears at row 49 (= 25.5) · MA200 at row 199 · null before", R[48][2] === null && R[49][2] === 25.5 && R[198][3] === null && R[199][3] === 100.5, [R[48][2], R[49][2], R[198][3], R[199][3]]);
t("row shape: [date, ndx, ma50, ma200, vix, vxn, vvix, term, pcDay, pc5] — missing series give null", R[299].length === 10 && R[299].slice(4).every(function (v) { return v === null; }), R[299]);

console.log("== align: other series sit on NDX dates — never shifted ==");
var ndx = series(10, function (i) { return i === 4 ? null : 100 + i; });          // NDX has no day 4
var vix = series(10, function (i) { return i === 6 ? null : 20 + i; });           // VIX has day 4, lacks day 6
var A = NT.align({ ndx: ndx, vix: vix });
t("a VIX day that NDX lacks (day 4) is dropped — no row for it", A.length === 9 && A.every(function (r) { return r[0] !== day(4); }));
var r6 = A.filter(function (r) { return r[0] === day(6); })[0], r7 = A.filter(function (r) { return r[0] === day(7); })[0];
t("an NDX day that VIX lacks (day 6) gives vix null · day 7 keeps its own value 27 (not shifted)", r6[4] === null && r7[4] === 27, [r6, r7]);
t("unsorted input is sorted first", NT.align({ ndx: ndx.slice().reverse() })[0][0] === day(0));

console.log("== VIX ÷ VIX3M ==");
var T = NT.align({ ndx: [[day(0), 100]], vix: [[day(0), 23.81]], vix3m: [[day(0), 23.83]] });
t("term = vix ÷ vix3m rounded to 3 places (23.81 ÷ 23.83 = 0.999)", T[0][7] === 0.999, T[0]);
t("term is null when either side is missing", NT.align({ ndx: [[day(0), 100]], vix: [[day(0), 20]] })[0][7] === null);

console.log("== Put/Call: the day's value + the 5-day average ==");
var nd30 = series(30, function (i) { return 100 + i; });
var pc = series(30, function (i) { return i >= 10 && i <= 19 ? null : 0.5 + i / 100; });   // a 10-day gap (a month that failed)
var P = NT.align({ ndx: nd30, pc: pc });
t("pcDay = that day's value", P[3][8] === 0.53 && P[12][8] === null, [P[3][8], P[12][8]]);
t("pc5 at day 9 = mean of days 5–9 = 0.57", P[9][9] === 0.57, P[9][9]);
t("pc5 is null at day 3 (fewer than 5 observations yet)", P[3][9] === null);
t("pc5 rides over 1–2 missing days (a holiday): days 10–11 still = 0.57 (days 5–9 sit inside the last 7 rows)", P[10][9] === 0.57 && P[11][9] === 0.57, [P[10][9], P[11][9]]);
t("pc5 never spans the gap: null on days 12–23", [12, 15, 19, 20, 23].every(function (i) { return P[i][9] === null; }), [12, 15, 19, 20, 23].map(function (i) { return P[i][9]; }));
t("pc5 is back once 5 new days exist (day 24 = mean of 20–24 = 0.72)", P[24][9] === 0.72, P[24][9]);

console.log("== conditions · lastN ==");
var C = NT.align({ ndx: ramp });
t("conditions: above200 null while MA200 is null · above50 true on a rising ramp", NT.conditions(C[100]).above200 === null && NT.conditions(C[100]).above50 === true);
t("conditions: false below the line", NT.conditions(["d", 90, 100, 95]).above50 === false && NT.conditions(["d", 90, 100, 95]).above200 === false);
t("lastN(rows, 63) = the last 63 rows · n bigger than rows = all", NT.lastN(C, 63).length === 63 && NT.lastN(C, 63)[62] === C[299] && NT.lastN(C, 9999).length === 300);

console.log("== deskBlock: compact ints for the ESP32 ==");
var big = NT.align({ ndx: series(400, function (i) { return 25000 + i; }), vxn: series(400, function () { return 33.34; }),
  vix: series(400, function () { return 23.8; }), vix3m: series(400, function () { return 23.8; }), vvix: series(400, function () { return 107.84; }),
  pc: series(400, function () { return 0.622; }) });
var B = NT.deskBlock(big, 126);
t("126 points per series · d = the last date · d0 = the first date (the desk labels both ends)", B.n === 126 && B.d === day(399) && B.d0 === day(274) && ["ndx", "m50", "m200", "vxn", "term", "vvix", "pc5"].every(function (k) { return B[k].length === 126; }), { n: B.n, d: B.d, d0: B.d0 });
t("scaling: ndx/m50/m200 rounded · vxn ×10 (33.34 → 333) · term ×1000 (1.0 → 1000) · vvix rounded (108) · pc5 ×1000 (622)",
  B.ndx[125] === 25399 && B.m50[125] === Math.round(25399 - 24.5) && B.vxn[125] === 333 && B.term[125] === 1000 && B.vvix[125] === 108 && B.pc5[125] === 622,
  { ndx: B.ndx[125], m50: B.m50[125], vxn: B.vxn[125], term: B.term[125], vvix: B.vvix[125], pc5: B.pc5[125] });
t("missing values stay null (not 0)", NT.deskBlock(NT.align({ ndx: series(10, function (i) { return 100 + i; }) }), 126).vxn.every(function (v) { return v === null; }));

console.log("== fromBars (/api/ohlc bars) ==");
var fb = NT.fromBars([{ date: "2026-11-25", close: 1 }, { date: "2026-11-26", close: null }, { date: "2026-11-27", close: "x" }, { date: "2026-11-28", close: 2.5 }]);
t("keeps [date, close] with a finite close only", JSON.stringify(fb) === JSON.stringify([["2026-11-25", 1], ["2026-11-28", 2.5]]), fb);
t("fromBars of nothing = []", Array.isArray(NT.fromBars(null)) && NT.fromBars(null).length === 0);

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
