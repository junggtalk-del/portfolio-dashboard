# Asset Chart Model Badge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One chip in the asset chart's readout row saying which Model 8 zone (BTC / ETH: 7C) the charted symbol is in now.

**Architecture:** A pure module `public/asset-chart-model.js` turns the chart's closed daily bars (+ QQQ's) into a badge
object with the site's rule modules; `asset-chart.js` computes it on mount / daily refresh / QQQ arrival and renders it
after "SYM · TF".

**Tech Stack:** ES5 browser modules, Node vm tests (no framework).

**Spec:** `docs/superpowers/specs/2027-01-01-asset-chart-model-badge-design.md`

## Global Constraints
- No commit / push until the user says "push git" · never `git add document-specialist-skill/`
- Model 8 / 7C rule files (`model8-rules.js`, `system-trading-engine.js`, `system-trading-crypto.js`, `lib/public-*`) are read,
  never changed
- No ฿ in title / aria-label · CRLF stays in `public/asset-page.js` (not expected to change)
- Script tags on asset.html = the SDT versions (`20261230-r17-sdt-8`) so the menu's lazy loader (`scriptOnce`) skips them ·
  `model8-rules.js` right before the engine, after `technical-indicators.js` · new module `?v=20270101-acm-1` ·
  `asset-chart.js` / `asset.css` tags unshipped → kept
- Chip words exactly: ▲ ซื้อ · ● ถือ · ◐ ลด 50% · ▼ ขาย · ◑ ครึ่งไม้ · ▼ ขาย · ครึ่งไม้ · ○ สัญญาณไม่ครบ · tags M8 / 7C

## Review Focus
1. A symbol with fewer than 225 closes (or a fund's closes-only NAV) → "สัญญาณไม่ครบ" / a zone, never a throw or a wrong zone.
2. QQQ unanswered or failed → zone shown, no half chip, hover says QQQ unknown; QQQ arriving later updates the chip.
3. A stale daily payload refreshed by the chart → the chip is recomputed on the fresh closes.
4. Switching symbols (the menu) → each symbol its own chip; BTC / ETH never ask for QQQ.
5. Tooltip text from the snapshot / URL symbol → escaped; no ฿.

---

### Task 1: Badge module

**Files:** Create `public/asset-chart-model.js` · Test `scripts/asset-chart-model-test.js`

**Interfaces:**
- Produces: `AssetChartModel.modelFor(symbol, provider) → "7C" | "8"` ·
  `AssetChartModel.badgeOf({ symbol, provider, bars, asOf, closesOnly, qqq }) → null | { model, kind, zone, icon, label, tone,
  date, since, day, conds: { ema, sma, roc }, smaN, qqq: "ok" | "unknown" | "na", title }` (`qqq` input = `{ bars, asOf }` or null)
  · `AssetChartModel.walk(days)` (= `lib/public-7c-signals.js walk`)

- [ ] Step 1: tests — modelFor (BTC-USD / BTCUSD / ETH-USD → 7C · PLTR / PTT.BK → 8) · walk equal to P7.walk on generated
  zones · Model 8 kind equal to `lib/public-8-signals.js rowOf` (half event day 1–3 not older than the walk's → its kind ·
  else the zone) over a sweep of generated series + QQQ above / below SMA 150 / missing · 7C zone equal to
  `SystemTradingCrypto.scan` row · <225 closes → kind null "สัญญาณไม่ครบ" · closesOnly works · asOf judges closes (a bar not
  final at asOf is left out) · title has ✓ / ✗, dates, no ฿ · odd input (null, junk bars) → null or none, no throw
- [ ] Step 2: run → FAIL · Step 3: implement · Step 4: run → PASS

### Task 2: Chip on the chart

**Files:** Modify `public/asset-chart.js`, `public/asset.css`, `public/asset.html` · Tests `scripts/asset-chart-mount-test.js`,
`scripts/asset-glass-test.js`, `scripts/system-daily-trading-page-test.js` (engine pages 4 → 5)

**Interfaces:** Consumes Task 1's `badgeOf` / `modelFor`

- [ ] Step 1: tests — stock mount → one QQQ daily request, chip M8 with the right tone after QQQ answers (before: zone,
  hover "QQQ"), chip text in the readout on every timeframe · BTC mount → no QQQ request, chip 7C · stale daily refreshed →
  chip recomputed · no model module loaded → no chip, no throw · escaped title, no ฿ · CSS chip tones · asset.html script order
- [ ] Step 2: run → FAIL · Step 3: implement · Step 4: PASS · Step 5: whole suite + screenshots (stock + BTC, 1280 / 390)
