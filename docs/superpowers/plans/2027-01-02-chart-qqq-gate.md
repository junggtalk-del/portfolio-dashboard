# /chart QQQ SMA150 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** On /chart under Model 8, draw QQQ's SMA150 on the QQQ chart and show QQQ's SMA150 state next to the chip on every asset.

**Architecture:** A pure `AssetChartModel.qqqGate(qqq)` answers from `Model8Rules.qqqOkOn` on the chip's own QQQ closes; `asset-chart.js` adds a `sma150` line that exists only in /chart mode and is drawn only for QQQ on Model 8, and renders the gate pill in the readout; `chart-page.js` adds the (initially hidden) SMA150 button.

**Tech Stack:** vanilla ES5, Lightweight Charts 5.4.0, Node test scripts.

**Spec:** docs/superpowers/specs/2027-01-02-chart-qqq-gate-design.md

## Global Constraints
- Do not change model8-rules.js, system-trading-engine.js, lib/public-7c-signals.js · /asset behaviour unchanged (no sma150 series, no pill).
- No ฿ in title / aria-label · no advice beyond the rule · banned phrases stay banned.
- Tags: asset-chart-model.js `20270102-acm-5`, asset-chart.js `20270102-ac-5` (chart.html + asset.html), chart-page.js / chart.css `20270102-cp-3`.
- No commit until the user says "push git".

## Review Focus
1. QQQ fetch pending → no pill; failed → "ยังไม่รู้ราคา"; never a verdict from a guessed close.
2. QQQ's unfinished bar (before 22:00 UTC) is not the gate's close — same cleanSeries as the chip.
3. A user who hid "sma150" on QQQ keeps it hidden after switching away and back.
4. Model 7C / 9 and /asset: no pill, no SMA150 line.
5. Close exactly equal to SMA150 → "เหนือ" (the rule is "not below").

---

### Task 1: AssetChartModel.qqqGate (acm-5)
**Files:** Modify `public/asset-chart-model.js` · Test `scripts/asset-chart-model-test.js`
**Produces:** `qqqGate(qqq: {bars, asOf} | null) → { state: "above"|"below"|"unknown"|"short", date?, close?, sma?, pct?, text, title }`
- [ ] Tests: above / below / equal → above / null-{}-[] → unknown / <150 closes → short / unfinished bar dropped (asOf before cutoff) / junk closes skipped / sma = mean of last 150 cleaned closes, pct = close/sma−1 / state agrees with `Model8Rules.qqqOkOn` on 40 windows of real-shaped data / texts exact / no ฿.
- [ ] Run → FAIL (qqqGate missing) · implement · run → PASS · VERSION acm-5.

### Task 2: asset-chart.js sma150 line + pill (ac-5)
**Files:** Modify `public/asset-chart.js` · Tests `scripts/asset-chart-mount-test.js`, `scripts/asset-chart-data-test.js`
**Consumes:** `AssetChartModel.qqqGate`
- [ ] Tests: lines() has sma150 = TI SMA 150 · PREF_KEYS gains sma150 · /chart QQQ on 8 → sma150 series visible + button shown; NVDA on 8 / QQQ on 9 → invisible + button hidden · /asset mount → no sma150 series (Line count unchanged) · pill: none while QQQ pending, "QQQ ใต้ SMA150" after answer on model 8, none on 7C / 9, none on /asset, "ยังไม่รู้ราคา" when QQQ fails · hiding sma150 is remembered.
- [ ] Run → FAIL · implement · run → PASS.

### Task 3: chart-page button, CSS, tags (cp-3)
**Files:** `public/chart-page.js`, `public/chart.css`, `public/chart.html`, `public/asset.html` · Tests `scripts/chart-page-test.js`, `scripts/asset-glass-test.js`
- [ ] Tests: SMA150 button exists, hidden at first, title names QQQ and ครึ่งไม้ · `.a360-qqq` styles in chart.css · new tags, no old acm-4 / ac-4 / cp-2.
- [ ] Run → FAIL · implement · run → PASS · full suite (run-all.sh) green · screenshots 1280 dark + 390 light of QQQ and NVDA on 8.
