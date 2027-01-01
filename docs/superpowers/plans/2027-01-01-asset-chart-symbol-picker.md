# Asset Chart Symbol Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A symbol menu in the asset page's Price Chart card that swaps the chart in place between PM's held stocks, BTC and ETH.

**Architecture:** A pure list builder (`public/asset-chart-picker.js`), a one-line-of-behaviour change in `asset-chart.js`
(a rebuild keeps the fallback full screen), and wiring in `asset-page.js` (menu markup, a chosen-symbol state, the daily
request per symbol).

**Tech Stack:** ES5 browser modules, Node vm tests (no framework), Lightweight Charts 5.4.0 (already vendored).

**Spec:** `docs/superpowers/specs/2027-01-01-asset-chart-symbol-picker-design.md`

## Global Constraints
- No commit / push until the user says "push git" · never `git add document-specialist-skill/`
- CRLF stays in `public/asset-page.js` (edit line by line, check 0 bare LF afterwards) · other files LF
- No ฿ in title / aria-label · tickers only in the menu
- Do not touch Model 8 / 7C rule files
- `?v=` tags: `asset.css` / `asset-chart.js` / `asset-page.js` are unshipped (`asset-5` / `ac-1` / `a360-7`) → keep; the new
  module gets `?v=20270101-acp-1`
- Group labels exactly: "หน้านี้" · "หุ้นใน AI Portfolio Manager" · "คริปโต" · link text "เปิดหน้า X ›"

## Review Focus
1. A holdings row with `canonicalSymbol` null / "" / spaces, or a non-array `data` → no empty option, no throw.
2. Choosing quickly A → B while A's daily answer is still out → the chart ends on B (A's late answer never mounts A).
3. Full screen (both kinds) survives a pick; Esc still leaves the fallback overlay after a pick.
4. A page re-render while a pick is shown keeps the pick, the menu value and the link (no extra request, no rebuild).
5. A symbol with characters from the URL (`/asset/<img…>`) as the page's own entry → escaped in the menu markup.

---

### Task 1: Picker list module

**Files:**
- Create: `public/asset-chart-picker.js` · Test: `scripts/asset-chart-picker-test.js`

**Interfaces:**
- Produces: `AssetChartPicker.listOf(rows, page) → [{ id: "page"|"pm"|"crypto", label, items: [{ key, label, provider }] }]`
  (empty groups dropped) · `AssetChartPicker.find(groups, key) → item | null` · `AssetChartPicker.CRYPTO`
  · `page = { key, label, provider }` · bucket rule = `ForeignSleeve.bucketOf` (window or `require("./foreign-sleeve.js")`)

- [ ] Step 1: tests — held foreign rows only (isHolding false out · GULF.BK out · BTC row out of pm · K-GTECHRMF out) · A–Z ·
  one per symbol · keys trimmed + upper-cased · provider = row.providerSymbol else key · crypto group = BTCUSD/BTC-USD + ETH-USD
  always · page group only when the page key is not in pm / crypto (PTT.BK yes · NVDA held no · BTCUSD no) · Review Focus 1 ·
  `find` hits across groups, misses → null
- [ ] Step 2: run `node scripts/asset-chart-picker-test.js` → FAIL (module missing)
- [ ] Step 3: implement
- [ ] Step 4: run → PASS

### Task 2: A rebuild keeps the fallback full screen

**Files:** Modify `public/asset-chart.js` (`mount` rebuild path / `dispose`) · Test: `scripts/asset-chart-mount-test.js`

- [ ] Step 1: test — fallback overlay on, `mount` another symbol → card keeps `a360-fs-on`, `isFullscreen()` true, a new chart
  built, Esc then leaves; `dispose()` still clears the overlay (existing test)
- [ ] Step 2: run → FAIL · Step 3: rebuild path tears down without `setFallback(false)` and carries `fsFallback` over · Step 4: PASS

### Task 3: Page wiring

**Files:** Modify `public/asset-page.js`, `public/asset.css`, `public/asset.html` · Test: `scripts/asset-chart-mount-test.js`
(page section), `scripts/asset-glass-test.js` if a CSS rule is pinned there

**Interfaces:** Consumes Task 1's `listOf` / `find` · Task 2's full-screen-safe `mount`

- [ ] Step 1: page tests (bootPage extended: per-URL daily answers · `select#a360Sym` + `a#a360SymPage` in the fake card ·
  foreign-sleeve.js + asset-chart-picker.js loaded): menu markup has the three groups · pick PLTR → one daily request for PLTR,
  chart rebuilt for PLTR, link "เปิดหน้า PLTR" shown (PLTR has snapshot data) · pick ETH-USD → request `symbol=ETH-USD`, link
  hidden · Review Focus 2, 3 (pick while full screen → no render, still full screen), 4, 5 · pick the page's symbol again →
  cached bars, no new daily request
- [ ] Step 2: run → FAIL · Step 3: implement (markup in `mainGrid`, `chartPick` state, per-key daily loader, `a360-chart-loading`
  dim, CSS for the menu incl. 390 px, script tag) · Step 4: PASS · Step 5: whole suite + screenshots 1280 / 390 (dark + light,
  full screen with a pick)
