// Model 7C must not move: the engine's default path against answers recorded before Model 8 touched it
//   node scripts/system-trading-engine-golden-test.js
// scripts/fixtures/sdt7-golden.json was written by scripts/make-sdt7-golden.js from the sdt-7 engine (2026-12-29).
// scan (no `model`, and `model: "7c"`), alertsOf and indicatorsOf must give exactly those answers — the Journal's frozen
// judge m7c-1, /model7c and the crypto card all read 7C through this file (spec: 2026-12-29-model8-design.md, Non-goals).
"use strict";
var path = require("path");
var pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra != null ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500) : "")); }
}
var ST = require(path.join(__dirname, "..", "public", "system-trading-engine.js"));
var C = require("./fixtures/sdt7-golden-cases.js");
var G = require("./fixtures/sdt7-golden.json");
function js(v) { return JSON.stringify(v); }
function firstDiff(a, b) {
  a = js(a); b = js(b);
  for (var i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return "@" + i + " now: " + a.slice(Math.max(0, i - 60), i + 60) + " · was: " + b.slice(Math.max(0, i - 60), i + 60);
  return null;
}

// 2026-12-30 (the user): a US stock's close counts from 22:00 UTC of its own day (05:00 Thai), not 00:00 UTC of the next
// (07:00 Thai) — an alert ends when the close after its third day is final, so every recorded expiresAt moves exactly
// 2 hours earlier. That one shift is applied to the recording; every other field must still match it exactly.
var STOCK_CLOSE_SHIFT_MS = 2 * 3600000;
function shifted(alerts) {
  return (alerts || []).map(function (a) { var o = {}; Object.keys(a).forEach(function (k) { o[k] = k === "expiresAt" ? a[k] - STOCK_CLOSE_SHIFT_MS : a[k]; }); return o; });
}
t("recorded from the sdt-7 engine", G.recordedWith === "sdt-7" && G.cases.length === C.cases().length, { recordedWith: G.recordedWith, n: G.cases.length });
t("the recording has alerts to shift (the shift is not tested on nothing)", G.cases.some(function (g) { return g.alerts && g.alerts.length > 0; }));
C.cases().forEach(function (c, i) {
  var g = G.cases[i];
  var res = ST.scan(c.input);
  t("7C scan · " + c.name, g && g.name === c.name && js(res) === js(g.scan), g && firstDiff(res, g.scan));
  t("7C alerts · " + c.name + " (expiresAt 2 h earlier: a US close at 22:00 UTC)", g && js(ST.alertsOf(res)) === js(shifted(g.alerts)), g && firstDiff(ST.alertsOf(res), shifted(g.alerts)));
  var explicit = Object.assign({}, c.input, { model: "7c" });
  t("model \"7c\" given = left out · " + c.name, js(ST.scan(explicit)) === js(g.scan));
});
C.indicatorSeries().forEach(function (s, i) {
  t("7C indicatorsOf · " + s.name, js(ST.indicatorsOf(s.series)) === js(G.indicators[i].ind), firstDiff(ST.indicatorsOf(s.series), G.indicators[i].ind));
});

console.log("\n" + (pass + fail) + " checks · " + pass + " passed · " + fail + " failed");
process.exit(fail ? 1 : 0);
