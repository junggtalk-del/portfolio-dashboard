# /chart Measure Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A TradingView-style measure tool on /chart: click a first point, click a second, see a blue (up) / red (down) box with `+289.16 (+16.41%) · 6 แท่ง · 8 วัน`.

**Architecture:** A new `public/chart-measure.js` (`window.ChartMeasure`) holds the pure math (`measure`, `spanText`) and a controller (`attach`) that draws through a Lightweight Charts 5.4 series primitive and listens to `subscribeClick` / `subscribeCrosshairMove`. `asset-chart.js` creates it only when the page passes `ids.measure` and the module is loaded (/chart yes · /asset no) and mirrors the text in the readout. `chart-page.js` adds the "📏 วัด" button.

**Tech Stack:** vanilla ES5 browser modules that also load under Node `require` · Lightweight Charts 5.4.0 (vendored) · tests = `node scripts/*-test.js` printing "N checks · N passed · N failed".

**Spec:** docs/superpowers/specs/2027-01-02-chart-measure-design.md

## Global Constraints
- Colours: up `#3b82f6` · down `#f43f5e` · label text white on a solid label · box fill translucent.
- Copy: `<±change> (<±pct>%) · <n> แท่ง · <span>` · minus "-" like the readout · decimals by |first price|: ≥ 10,000 → 0 · ≥ 1 → 2 · else 4 (group thousands with ",") · pct always 2 decimals with a sign.
- Span: D / W / M → calendar days `8 วัน` · intraday → `1 วัน 2 ชม.` · `2 ชม. 15 นาที` · `45 นาที` (zero parts dropped, whole span 0 → `0 วัน` / `0 นาที`) · right-to-left → bars and span negative (`-6 แท่ง · -6 วัน`).
- Clicks: Shift + click anywhere = new measure from that point · button = arm / disarm · armed click 1 = first point · click 2 = done · click on done = clear + off · Esc = clear + off · timeframe change / new symbol = clear + off · data refresh without a timeframe change keeps it.
- Points beyond the bars are counted from the nearest real bar · first price ≤ 0 → no % (change only).
- /asset unchanged (no ids.measure, does not load chart-measure.js) · no ฿ in title / aria-label · no advice text.
- Don't change model8-rules.js, system-trading-engine.js, lib/public-7c-signals.js · bump `?v=` of every changed shipped file · write scripts with the Write tool only.

## Review Focus
1. Live preview after the first click when the pointer leaves the chart (crosshair param has no point) → the box stays at its last hover, nothing throws.
2. Scrolled so a point is off screen (`logicalToCoordinate` / `priceToCoordinate` → null) → nothing drawn, no throw.
3. Closes-only assets (a line series, no candles) → the tool still works on the line series.
4. A click on the price scale / time scale (no `point` / no `logical`) → ignored.
5. Remount of the same symbol (page re-render) keeps one tool, no doubled subscriptions.

---

### Task 1: chart-measure.js (cm-1)

**Files:** Create `public/chart-measure.js` · Test `scripts/chart-measure-test.js`

**Interfaces — Produces:**
- `ChartMeasure.VERSION = "cm-1"` · `ChartMeasure.COLORS = { up: "#3b82f6", down: "#f43f5e" }`
- `ChartMeasure.spanText(aTime, bTime, intraday) → string` — times are the chart's bar times (`"YYYY-MM-DD"` or unix seconds).
- `ChartMeasure.measure(bars, a, b, tf) → null | { from, to, change, pct (number|null), up, bars (signed int), span, text }` — `a` / `b` = `{ logical, price }`; indexes rounded then clamped to `[0, bars.length − 1]`; null for junk (no bars, non-finite logical / price).
- `ChartMeasure.attach(chart, series, opts) → tool` — `opts = { bars: () → array, tf: () → string, onChange: fn, font: string }` · `tool = { toggle(), cancel(), isActive(), phase() ("off"|"armed"|"measuring"|"done"), text(), result(), dispose() }` · `text()`: off `""` · armed `"📏 คลิกจุดแรกบนกราฟ"` · measuring with a hover `"📏 " + m.text + " · คลิกจุดที่สอง"` else `"📏 คลิกจุดที่สอง"` · done `"📏 " + m.text`.

- [ ] Tests (RED first): spanText D (weekend crossed = calendar days, negative), W/M, intraday (1 วัน 2 ชม. · 2 ชม. 15 นาที · 45 นาที · 0 นาที) · measure: ETH-like down 2,422.33 → 1,691.46 = `-730.87 (-30.17%) · 8 แท่ง · 8 วัน`, up right-to-left = negative bars/span, BTC precision 0, penny 4, clamp beyond last bar, first price ≤ 0 → pct null and text without %, junk (`null`, `""`, NaN, [] ) → null · attach with a fake chart/series: click flow off→armed→measuring→done→off, Shift+click from off and from done, click without point / logical ignored, crosshair without point keeps the last hover, onChange called on every change, dispose unsubscribes both · draw with a fake ctx: up fill/label in UP colour, down in DOWN, label text = m.text, off-screen coordinate → no draw calls, no throw · VERSION cm-1 · no ฿.
- [ ] Run `node scripts/chart-measure-test.js` → FAIL (module missing).
- [ ] Implement. Primitive: `series.attachPrimitive({ attached(p) { keep p.requestUpdate }, detached(), updateAllViews(), paneViews() → [{ renderer() → { draw(target) { target.useMediaCoordinateSpace(scope → draw) } } }] })` · x from `chart.timeScale().logicalToCoordinate`, y from `series.priceToCoordinate` · click price from `series.coordinateToPrice(point.y)`, logical from `param.logical` else `timeScale().coordinateToLogical(point.x)` · Shift = `param.sourceEvent && param.sourceEvent.shiftKey` · draw: translucent rect + mid vertical and mid horizontal arrow lines + rounded label (below the box when down, above when up, clamped to the pane) · `requestUpdate()` after every state change.
- [ ] Run → all PASS.

### Task 2: asset-chart.js wiring (ac-6)

**Files:** Modify `public/asset-chart.js` · Test `scripts/asset-chart-mount-test.js` (stub LW gains `subscribeClick` / `unsubscribeClick`, `timeScale().logicalToCoordinate` / `coordinateToLogical`, series `attachPrimitive` / `detachPrimitive` / `priceToCoordinate` / `coordinateToPrice`; boot option `measure` loads chart-measure.js before asset-chart.js)

**Interfaces — Consumes:** Task 1's `ChartMeasure.attach` / tool API. **Produces:** `ids.measure` (button id) honoured by `AssetChart.mount`.

- [ ] Tests (RED first): /asset-style mount (no ids.measure) → no primitive attached, no click subscription · with ids.measure + module → one primitive on the candle series (line series when closes only), button enabled after bars, click button → aria-pressed true + readout `📏 คลิกจุดแรกบนกราฟ` · two chart clicks → readout has the measure text with `is-down` / `is-up` · Esc → cleared, aria-pressed false · timeframe change → cleared · a data refresh (drawDay(false)) keeps it · same-symbol remount → still one primitive, one click subscriber · no module loaded but ids.measure given → no tool, button disabled, no throw · no ฿.
- [ ] Run `node scripts/asset-chart-mount-test.js` → FAIL.
- [ ] Implement: `fresh()` gains `measure: null` · mount attaches after the series (font from `getComputedStyle(host).fontFamily`, fallback `system-ui, sans-serif`) · `onChange` → `renderReadout()` + `refreshMeasureBtn()` · readout appends `<span class="a360-measure is-up|is-down|is-hint">…</span>` · `bindControls` binds the button (toggle) · doc keydown Esc cancels an active tool · `draw(bars, fit)` cancels when `fit` · `clearSeries` cancels · `teardown` disposes before `chart.remove()` · `refreshControls` → `refreshMeasureBtn()` (aria-pressed, `is-active`, disabled when no tool or no bars).
- [ ] Run → PASS · `node scripts/asset-chart-data-test.js` + `asset-chart-model-test.js` still PASS.

### Task 3: /chart button + CSS + tags (cp-4)

**Files:** Modify `public/chart-page.js` · `public/chart.css` · `public/chart.html` · `public/asset.html` · Tests `scripts/chart-page-test.js` · `scripts/asset-glass-test.js`

- [ ] Tests (RED first): button `#cpMeasure` in `.a360-head-tools` between the model group and `#cpFs`, `aria-pressed="false"`, starts disabled, title names "Shift" and "Esc", no ฿ · mount opts ids.measure = `cpMeasure` · chart.css has `.a360-measure` (is-up blue · is-down rose · is-hint muted) and `.cp-measure.is-active` · chart.html: `chart-measure.js?v=20270102-cm-1` after LW and before `asset-chart.js?v=20270102-ac-6` · chart.css / chart-page.js `cp-4` · OLD_TAGS gain `20270102-ac-5` / `20270102-cp-3` · asset.html `asset-chart.js?v=20270102-ac-6` and no chart-measure.js · ChartPage VERSION cp-4.
- [ ] Run both tests → FAIL.
- [ ] Implement (button icon = inline ruler SVG like FS_ICON · label "วัด").
- [ ] Run both → PASS · full suite `bash <scratchpad>/run-all.sh` → `failed: none` · headless Edge screenshots (1280 dark + 390 light) of a down and an up measure on /chart.
- [ ] No commit until the user says "push git".
