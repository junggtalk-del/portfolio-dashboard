// Records what the Model 7C engine returns TODAY on fixed synthetic inputs → scripts/fixtures/sdt7-golden.json.
//   node scripts/make-sdt7-golden.js
// Run once, BEFORE Model 8 touched public/system-trading-engine.js (2026-12-29, plan docs/superpowers/plans/
// 2026-12-29-model8.md Task 2). scripts/system-trading-engine-golden-test.js then checks that 7C's default path
// (scan without `model`, indicatorsOf, alertsOf) still returns exactly this. Do not re-record to make that test pass.
"use strict";
var fs = require("fs"), path = require("path");
var ST = require(path.join(__dirname, "..", "public", "system-trading-engine.js"));
var C = require("./fixtures/sdt7-golden-cases.js");

var out = { recordedWith: ST.VERSION, recordedAt: "2026-12-29", cases: [], indicators: [] };
C.cases().forEach(function (c) {
  var scan = ST.scan(c.input);
  out.cases.push({ name: c.name, scan: scan, alerts: ST.alertsOf(scan) });
});
C.indicatorSeries().forEach(function (s) { out.indicators.push({ name: s.name, ind: ST.indicatorsOf(s.series) }); });
var file = path.join(__dirname, "fixtures", "sdt7-golden.json");
fs.writeFileSync(file, JSON.stringify(out, null, 1) + "\n", "utf8");
console.log("written " + file + " · " + out.cases.length + " cases · " + out.indicators.length + " indicator series");
