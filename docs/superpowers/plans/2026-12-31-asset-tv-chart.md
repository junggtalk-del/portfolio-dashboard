# Asset TradingView-style chart Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the SVG Price Chart on `/asset?symbol=…` with a TradingView-style chart: candles + volume, timeframes 15m · 1h · 4h · 12h · D · W · M, pan/zoom/crosshair, full screen, and the Model 7C / Model 8 lines (EMA12 · EMA26 · SMA200 · SMA225).

**Architecture:** The server gains an `interval` mode inside the existing `api/ohlc.js` (pure parsing/grouping in a new `lib/intraday-bars.js`). The page gains `public/asset-chart.js` (`window.AssetChart`): pure data helpers (tested in Node) plus a mount layer over the vendored Lightweight Charts 5.4.0. `asset-page.js` renders the card shell and hands the chart host to `AssetChart`.

**Tech Stack:** Node (Vercel functions, CommonJS), browser ES5/ES2017 scripts without a bundler, `lightweight-charts` 5.4.0 standalone build, tests = plain `node scripts/*-test.js`.

**Spec:** `docs/superpowers/specs/2026-12-31-asset-tv-chart-design.md`

## Global Constraints

- No new file under `api/` — the interval mode lives in `api/ohlc.js`.
- `/api/ohlc` without `interval` stays byte-identical in body and headers; `?mode=7c` / `?mode=8` untouched.
- Library: `lightweight-charts` **5.4.0** (Apache-2.0), `dist/lightweight-charts.standalone.production.js` from the npm tarball, saved to `public/vendor/lightweight-charts/` with `LICENSE` + `NOTICE`; tarball checked against the registry's `dist.integrity`; `layout.attributionLogo` left at its default (on). No CDN at run time.
- Closed daily bars = engine rule (`cleanSeries`, `public/system-trading-engine.js`): a stock's day counts from **22:00 UTC of its date**, a 24-hour market's (BTC / ETH) from **00:00 UTC of the next day**.
- D's unfinished bar is built only from that day's real 15m bars; no candle made up from closes (`effectiveBars`) on an OHLC chart.
- Times of 15m–12h bars shown in **Thai time (UTC+7)**; D / W / M shown as dates.
- Colors: up `#10b981` · down `#f43f5e` · EMA12 `#f59e0b` · EMA26 `#a855f7` · SMA200 `#64748b` dashed · SMA225 new (distinct from those five in dark and light).
- Indicators from `public/technical-indicators.js` (`window.AITechnicalIndicators.calculateEMA / calculateSMA`) — never a second formula.
- Copy in Thai · no ฿ in `title` / `aria-label` · no buy/sell advice wording · Price Chart card stays `gc-neutral`.
- Bump `?v=` of every changed public file; new files get a `?v=`.
- Line endings: `public/asset-page.js`, `api/ohlc.js`, `lib/backtest/marketDataProvider.js` are CRLF in the working tree (autocrlf) — edit in place, don't rewrite them LF. New files LF.
- No commit until the user says "push git"; never `git add document-specialist-skill/`.
- Yahoo requests: generic UA `portfolio-dashboard/1.0`, no user data.

## Review Focus

1. The page re-renders often (`portfolio-data-snapshot`, `watchlist-updated`, privacy lock) — the chart must come back with the same timeframe, zoom and data without a new fetch, and a re-render must not throw the user out of full screen. (Test in Task 4: mount twice → one fetch, one chart.)
2. Clicking timeframes fast — an older answer arriving after a newer click must not replace the newer chart. (Test in Task 3: out-of-order fetches.)
3. A symbol Yahoo has no bars for at that interval (Thai fund, odd ticker, Yahoo down) — a Thai message in the chart box and a way back to D, never a blank box or a thrown error. (Test in Task 3.)
4. Market closed (weekend / after the close but before 22:00 UTC) — D must not show an "ยังไม่ปิด" bar for a day the system will soon count, nor duplicate a day. (Test in Task 2: forming day ≤ last final day → none; after close before 22:00 UTC → the day is the forming bar.)
5. US daylight-saving days — 4h / 12h grouping keys off each day's first bar, so 13:30Z and 14:30Z openings both give 2 bars a day. (Test in Task 1.)

---

### Task 1: Intraday bars on the server (`lib/intraday-bars.js` + `?interval=` in `api/ohlc.js`)

**Files:**
- Create: `lib/intraday-bars.js`
- Modify: `api/ohlc.js` (handler top: route `interval` before the daily path)
- Modify: `lib/backtest/marketDataProvider.js` (add `isAllDaySession` to `__internals` only)
- Test: `scripts/intraday-bars-test.js` (new), `scripts/ohlc-api-cache-test.js` (add interval cases)

**Interfaces:**
- Consumes: `yahooChartJson(path, {timeoutMs, userAgent})` from `lib/http.js`; `normalizeBacktestSymbol`, `__internals.isAllDaySession` from the provider.
- Produces:
  - `INTERVALS = { "15m": {...}, "1h": {...}, "4h": {...}, "12h": {...}, "1wk": {...}, "1mo": {...} }`
  - `parseChart(result, interval, nowSec) -> { bars: Bar[], gmtoffset: number, timezone: string, allDay: boolean, partialLast: boolean }` (pure) where `Bar = { t, open, high, low, close, volume }` (`t` unix seconds UTC = bar start; 1wk / 1mo bars also carry `date: "YYYY-MM-DD"`, the exchange-local date)
  - `groupHours(bars, hours, gmtoffset) -> Bar[]` (pure)
  - `fetchIntraday(symbol, interval, nowSec) -> Promise<{ symbol, interval, timezone, gmtoffset, allDay, fetchedAt, partialLast, bars, error? }>`
  - HTTP: `GET /api/ohlc?symbol=X&interval=15m|1h|4h|12h|1wk|1mo`

- [ ] **Step 1: Write the failing tests** in `scripts/intraday-bars-test.js` (plain `t(name, cond)` style as `ohlc-api-cache-test.js`; fixtures built in the file, no network):
  - `parseChart: rows with close null / 0 / "" are dropped, never 0` — fixture 15m US day with one `close: null` row → that `t` absent, bar count −1.
  - `parseChart: the final row at/after regular.end is dropped (US 15m 16:00)` — `meta.currentTradingPeriod.regular = {start: 09:30ET, end: 16:00ET}`, last row `t = end` → absent.
  - `parseChart: off-grid rows dropped (1h US 16:00 · SET 16:30 · BTC 11:26)` — step 3600 from the day's first row.
  - `parseChart: allDay true for BTC-like meta (regular.end − start ≥ 86340)` and false for a US meta.
  - `parseChart: partialLast` — US 1h last bar 15:30ET with `nowSec` = 15:45ET → true; `nowSec` = 17:00ET → false (bar end capped at regular.end); BTC 1h last bar 11:00Z, now 11:26Z → true.
  - `parseChart 1wk/1mo: each bar has date = exchange-local date of t` — `t` = 2026-12-28T05:00Z, gmtoffset −18000 → `"2026-12-28"`.
  - `groupHours US 4h: 09:30 day → bars at 09:30 and 13:30 local; 13:30 bar = O of 13:30 · H/L max/min · C of 15:30 · V sum`.
  - `groupHours US 12h: one bar per day`.
  - `groupHours BTC 4h: 6 bars a UTC day at 00/04/08/12/16/20` and `12h: 00 and 12`.
  - `groupHours DST: a day opening 13:30Z and a day opening 14:30Z both give 2 bars (4h)` (Review Focus 5).
  - `groupHours: a day missing its first hour starts its chunks at its first present bar`.
  - In `scripts/ohlc-api-cache-test.js` (stub `lib/intraday-bars.js` in `require.cache` the same way the provider is stubbed): `interval=2h → 400 {error}`; `interval=15m → 200, cache "s-maxage=60, stale-while-revalidate=120"`; `interval=1mo → "s-maxage=300, stale-while-revalidate=600"`; `no interval → getHistoricalBars called, body/headers as before` (existing cases keep passing); `fetchIntraday rejects → 200 {bars: [], error}`.

- [ ] **Step 2: Run to verify they fail**
  Run: `node scripts/intraday-bars-test.js; node scripts/ohlc-api-cache-test.js`
  Expected: first exits with "Cannot find module '../lib/intraday-bars'"; second FAILs the new interval cases only.

- [ ] **Step 3: Implement `lib/intraday-bars.js`**
  - Yahoo paths: 15m `interval=15m&range=60d`; 1h / 4h / 12h `interval=1h&range=730d`; 1wk / 1mo `interval=1wk|1mo&period1=0&period2=<nowSec>` (**never `range=max`** — it answers 3-month bars). Always `includePrePost=false`. `timeoutMs: 8000`.
  - Grid rule: bucket rows by exchange-local date (`t + gmtoffset`); a row is on the grid when `(t − firstRowOfThatDay) % stepSec === 0`. Applies to 15m and 1h input. 1wk / 1mo skip the grid rule.
  - Final-row rule: drop the last row when `t >= meta.currentTradingPeriod.regular.end` (when that field is a number).
  - Grouping: chunk index `floor((t − dayFirst) / (hours·3600))`, chunk `t = dayFirst + index·hours·3600`.
  - `partialLast`: last bar end = `t + stepSec` (4h/12h: `hours·3600`; 1wk: 7 days; 1mo: first day of next month), capped at `regular.end` when the bar is inside the current trading period; `partialLast = barEnd > nowSec`.
  - `fetchIntraday`: symbol through `normalizeBacktestSymbol`; on a Yahoo error / no result → resolve `{ …, bars: [], error: message }` (no throw).

- [ ] **Step 4: Route in `api/ohlc.js`** — read `interval` the same way `mode` is read; `INTERVALS[interval]` → `send(res, 200, payload, cache)`; present but unknown → `send(res, 400, { error: "Unknown interval.", bars: [] })`; absent → existing code untouched. Cache constants `CACHE_INTRADAY = "s-maxage=60, stale-while-revalidate=120"` (15m/1h/4h/12h) and `CACHE_NORMAL` (1wk/1mo).

- [ ] **Step 5: Run the tests**
  Run: `node scripts/intraday-bars-test.js; node scripts/ohlc-api-cache-test.js; node scripts/market-data-last-close-test.js; node scripts/ohlc-end-date-test.js`
  Expected: all PASS.

- [ ] **Step 6: Live check (no commit)** — `node server.js` (port 4173; reuse it if already running) and request `/api/ohlc?symbol=PLTR&interval=4h`, `…BTC-USD&interval=4h`, `…PTT.BK&interval=15m`, `…AAPL&interval=1mo`.
  Expected: PLTR 4h bars at 09:30 / 13:30 New York (`t` 14:30Z / 18:30Z in winter); BTC 4h `t` on 00/04/…Z; PTT.BK bars with no null close; AAPL 1mo ~500 bars from 1985 with `date`.

---

### Task 2: Pure chart data helpers (`public/asset-chart.js`, data half)

**Files:**
- Create: `public/asset-chart.js` (UMD-ish: `window.AssetChart` in the browser, `module.exports` in Node — same tail as `technical-indicators.js`)
- Test: `scripts/asset-chart-data-test.js` (new)

**Interfaces:**
- Consumes: `AITechnicalIndicators` (`require("../public/technical-indicators.js")` in Node; `window.AITechnicalIndicators` in the browser); the `/api/ohlc` payloads of Task 1 and the existing daily payload `{ bars: [{ date, open, high, low, close, volume }] }`.
- Produces (all on `AssetChart.data`):
  - `TIMEFRAMES = ["15m", "1h", "4h", "12h", "D", "W", "M"]`, `API_INTERVAL = { "15m": "15m", "1h": "1h", "4h": "4h", "12h": "12h", W: "1wk", M: "1mo" }`
  - `finalDaily(bars, nowMs, allDay) -> DayBar[]` — `DayBar = { date, open, high, low, close, volume }`, oldest first, same date twice → last wins, close not a positive number → dropped, not final by the engine rule → dropped.
  - `formingDay(finalBars, intraday) -> DayBar & { partial: true } | null` — `intraday` = the 15m payload; takes the **latest** exchange-local day of `intraday.bars` only if its date > the last final date; O first open · H max · L min · C last close · V sum.
  - `toChartBars(tf, payloadOrDayBars, gmtoffset) -> ChartBar[]` — `ChartBar = { time, open, high, low, close, volume, partial? }`; `time` = `"YYYY-MM-DD"` for D / W / M (W/M from `bar.date`), `t + 25200` for 15m–12h (Thai time).
  - `lines(chartBars) -> { ema12: (number|null)[], ema26, sma200, sma225 }` aligned to `chartBars`.
  - `availability(hasOhlc) -> { "15m": bool, …, M: bool }` — `hasOhlc false` → only D true.
  - `readout(chartBars, L, i) -> { o, h, l, c, chgPct, vol, ema12, ema26, sma200, sma225, partial }` (i = index; `chgPct` vs bar i−1, null for i = 0).
  - `loadPrefs(storage) -> { tf, hidden: string[] }` / `savePrefs(storage, prefs)` — key `"assetChart_v1"`; bad JSON / unknown tf → `{ tf: "D", hidden: [] }`.

- [ ] **Step 1: Write the failing tests** in `scripts/asset-chart-data-test.js`:
  - `finalDaily stock: bar of 2026-12-30 dropped at 21:59Z, kept at 22:00Z on 2026-12-30`.
  - `finalDaily allDay: bar of 2026-12-30 dropped until 2026-12-31T00:00Z`.
  - `finalDaily: close null / "" / NaN / −1 dropped (not 0) · duplicate date last wins`.
  - `formingDay: 15m bars of 2026-12-31 after final 2026-12-30 → one bar, O = first open, H/L/C/V right, partial true`.
  - `formingDay: latest 15m day ≤ last final date → null` (weekend; Review Focus 4).
  - `formingDay: after the close but before 22:00Z — final ends 12-29, 15m ends 12-30 → forming = 12-30` (Review Focus 4).
  - `formingDay: intraday null / bars [] → null`.
  - `toChartBars: D time "YYYY-MM-DD" · 1h time = t + 25200 · W time = bar.date`.
  - `lines: equal AITechnicalIndicators.calculateEMA/SMA on the same closes (12, 26, 200, 225); fewer than 225 bars → sma225 all null`.
  - `availability(false) → only D` · `availability(true) → all seven`.
  - `readout: chgPct = c/prevC − 1 · i = 0 → chgPct null · partial flag passed through`.
  - `loadPrefs: garbage → defaults · round trip keeps tf "4h" and hidden ["sma200"]`.

- [ ] **Step 2: Run to verify they fail**
  Run: `node scripts/asset-chart-data-test.js`
  Expected: "Cannot find module '../public/asset-chart.js'".

- [ ] **Step 3: Implement the data half of `public/asset-chart.js`** (ES5 syntax — `var`, no arrows, no template literals, like `technical-indicators.js`). The engine rule constants: stock `22 * 3600000` ms after the date's 00:00Z, all-day `86400000`.

- [ ] **Step 4: Run the tests**
  Run: `node scripts/asset-chart-data-test.js`
  Expected: all PASS.

---

### Task 3: Chart mount layer + vendored Lightweight Charts

**Files:**
- Create: `public/vendor/lightweight-charts/lightweight-charts.standalone.production.js`, `public/vendor/lightweight-charts/LICENSE`, `public/vendor/lightweight-charts/NOTICE`
- Modify: `public/asset-chart.js` (mount half)
- Test: `scripts/asset-chart-mount-test.js` (new — runs `asset-chart.js` in a `vm` with a stub `LightweightCharts`, stub `fetch`, minimal fake DOM)

**Interfaces:**
- Consumes: Task 2's `AssetChart.data`; `window.LightweightCharts` (`createChart`, `CandlestickSeries`, `HistogramSeries`, `LineSeries`, `LineStyle`, `CrosshairMode`).
- Produces:
  - `AssetChart.mount(host: Element, opts) -> void` — `opts = { symbol, providerSymbol, cur, dailyBars: DayBar[]|null, closesOnly: { dates, closes }|null, ids: { tf, readout, lines, note, fs, card } }`. Same `symbol` as the mounted chart → re-attach the existing chart node into `host` (no fetch, same tf, same visible range); other symbol → dispose and build.
  - `AssetChart.setTimeframe(tf) -> Promise<void>`
  - `AssetChart.isFullscreen() -> boolean`
  - `AssetChart.dispose() -> void`

- [ ] **Step 1: Vendor the library** — download `https://registry.npmjs.org/lightweight-charts/-/lightweight-charts-5.4.0.tgz` into a fresh scratch directory, compare its sha512 with `dist.integrity` from `https://registry.npmjs.org/lightweight-charts/5.4.0`, extract, copy the three files. Record the sha256 of the copied `.js` in a comment at the top of `scripts/asset-chart-mount-test.js` and assert it there.

- [ ] **Step 2: Write the failing tests** in `scripts/asset-chart-mount-test.js`:
  - `vendored file sha256 matches the recorded value · LICENSE and NOTICE present`.
  - `mount D with dailyBars: candle setData gets final bars (+ forming bar once the 15m stub resolves), 4 line series, volume series on pane 1`.
  - `closesOnly (no OHLC): a line series instead of candles · tf buttons other than D get disabled`.
  - `setTimeframe("1h"): fetch URL = /api/ohlc?symbol=<providerSymbol>&interval=1h · bars mapped with t + 25200`.
  - `out-of-order answers: click 1h then 4h, 1h resolves last → chart shows 4h data, 4h button active` (Review Focus 2).
  - `empty answer (bars []) or fetch reject → note shows "ไม่มีราคาราย <tf> ของ <symbol>" and a button back to D; no throw` (Review Focus 3).
  - `same-symbol re-mount: no new fetch, createChart called once, tf kept` (Review Focus 1, data side).
  - `line toggle: hidden line → series applyOptions({visible:false}) and prefs saved`.
  - `readout text for the last bar contains O H L C values and "ยังไม่ปิด" when partial`.
  - `fullscreen: requestFullscreen absent → card gets class a360-fs-on (fixed overlay); Esc / button again removes it`.

- [ ] **Step 3: Run to verify they fail**
  Run: `node scripts/asset-chart-mount-test.js`
  Expected: FAIL — `AssetChart.mount is not a function` (sha test passes once Step 1 is done).

- [ ] **Step 4: Implement the mount half**
  - `createChart(node, { autoSize: true, layout: { background: { type: "solid", color: "transparent" }, textColor: <card's --mc-muted>, attributionLogo: true }, grid: faint lines, crosshair: { mode: CrosshairMode.Normal }, timeScale: { timeVisible: <tf is 15m–12h>, secondsVisible: false, rightOffset: 5 }, rightPriceScale: { borderVisible: false } })`.
  - Candles `CandlestickSeries` (colors from Global Constraints, `borderVisible: false`); volume `HistogramSeries` on pane index 1 with `priceFormat: { type: "volume" }`, bar colors = candle color at ~45% alpha; pane 1 height ≈ 20% of the chart.
  - Lines `LineSeries` × 4, `lineWidth: 2` (EMA) / `1` (SMA), SMA200 `lineStyle: LineStyle.Dashed`, `priceLineVisible: false`, `lastValueVisible: false`, `crosshairMarkerVisible: false`; null values sent as whitespace points `{ time }`.
  - Visible range on load: last 150 bars (`setVisibleLogicalRange({ from: n − 150, to: n + 5 })`).
  - Readout updates from `subscribeCrosshairMove` (no crosshair → last bar). Number format: price 2 decimals under 1,000, 0 decimals over 10,000, volume K / M / B.
  - Note text (Thai): D → "แท่งปิดล่าสุดที่ระบบใช้ตัดสิน <d MMM yyyy>" + (forming ? " · แท่งสุดท้ายยังไม่ปิด" : ""); 15m–12h → "เวลาไทย · เส้นคิดจากแท่ง <tf> (สัญญาณ Model 8 / 7C ใช้แท่งรายวัน)" + partial note; W / M → "เส้นคิดจากแท่ง <tf>" + partial note.
  - Fetch memory: `symbol|tf` → payload; an entry older than 60 s is re-fetched on the next click. Request tokens discard stale answers.
  - Full screen: `card.requestFullscreen()` when available, else toggle class `a360-fs-on`; listen `fullscreenchange` / Esc; the chart resizes through `autoSize`.

- [ ] **Step 5: Run the tests**
  Run: `node scripts/asset-chart-mount-test.js; node scripts/asset-chart-data-test.js`
  Expected: all PASS.

---

### Task 4: Asset page integration

**Files:**
- Modify: `public/asset-page.js` (`mainGrid` chart section, `drawChart` / `redrawChart` / `rangeCount` / `range` removed, `ensureOhlc` feeds `AssetChart`, `wireButtons`, `render` defers while `AssetChart.isFullscreen()`)
- Modify: `public/asset.html` (scripts: `technical-indicators.js?v=20260617-action-priority`, `vendor/lightweight-charts/lightweight-charts.standalone.production.js?v=5.4.0`, `asset-chart.js?v=20261231-ac-1` before `asset-page.js`; bump `asset-page.js?v=20261231-a360-7`, `asset.css?v=20261231-asset-5`)
- Modify: `public/asset.css` (card, tf buttons, readout, line toggles, note, full-screen states; drop the unused `.a360-ylabel` / `.a360-xlabel` / `.a360-chart-inner` rules)
- Modify: `scripts/asset-glass-test.js` (V constants; Price Chart assertions)
- Test: `scripts/asset-glass-test.js`, `scripts/asset-chart-mount-test.js` (add the page-level re-render case)

**Interfaces:**
- Consumes: `AssetChart.mount / isFullscreen` (Task 3), daily payload from the existing `ensureOhlc` fetch (`/api/ohlc?symbol=…&days=1500`).
- Produces: card markup ids `a360ChartCard`, `a360Tf` (buttons `data-tf` = the seven TIMEFRAMES, labels `15m 1h 4h 12h D W M`, class `gc-btn gc-btn-ghost`, active = `is-active`), `a360Readout`, `a360Lines` (buttons `data-line="ema12|ema26|sma200|sma225"` each with a swatch `<i style="background:#…">`, plus candle swatches `#10b981` / `#f43f5e`), `a360Chart` (host), `a360Note`, `a360Fs` (button, `aria-label="เปิดกราฟเต็มจอ"`).

- [ ] **Step 1: Update the failing tests first**
  - `asset-glass-test.js` V → `{ css: "20261231-asset-5", js: "20261231-a360-7" }`; line 194 check `id="a360Chart"` + `id="a360Tf"`; lines 317–318 → `7 buttons gc-btn gc-btn-ghost with data-tf, the one from prefs (default D) is-active`; legend check keeps `#10b981 #f43f5e #f59e0b #a855f7` and adds `#64748b`; new check `asset.html loads technical-indicators.js, the vendored library and asset-chart.js before asset-page.js`.
  - `asset-chart-mount-test.js`: boot `asset-page.js` + `asset-chart.js` in one `vm` with the stub library; fire `portfolio-data-snapshot` twice → one daily fetch, one `createChart` (Review Focus 1).

- [ ] **Step 2: Run to verify they fail**
  Run: `node scripts/asset-glass-test.js; node scripts/asset-chart-mount-test.js`
  Expected: FAIL on the new / changed checks only.

- [ ] **Step 3: Implement** — `mainGrid` renders the shell (subtitle "แท่งเทียน + วอลุ่ม + EMA12 / EMA26 / SMA200 / SMA225"); after `root.innerHTML` the page calls `AssetChart.mount(document.getElementById("a360Chart"), { symbol: CURRENT.key, providerSymbol: CURRENT.providerSymbol, cur: CURRENT.cur, dailyBars: CURRENT.bars, closesOnly: CURRENT.bars ? null : { dates: CURRENT.dates, closes: CURRENT.closes }, ids })` guarded by `window.AssetChart` (the VM tests without it must still render); `ensureOhlc` success re-mounts with the bars; `effectiveBars` deleted if nothing else uses it. `render()` while `AssetChart.isFullscreen()` sets a flag and re-runs on `fullscreenchange` exit.

- [ ] **Step 4: Run the page tests and the whole suite**
  Run: `node scripts/asset-glass-test.js; node scripts/asset-chart-mount-test.js; bash "C:/Users/mtl87429/AppData/Local/Temp/claude/s/980628454849/scratchpad/run-all.sh"`
  Expected: all PASS · `failed: none`.

- [ ] **Step 5: See it** — local server, headless Edge at 1280 and 390, dark and light theme, `/asset?symbol=PLTR` (D, 15m, 4h, W), `BTC-USD` (12h), a Thai stock (15m), a Thai fund (only D enabled, line), full-screen on and off. Check: no JS errors, no sideways scroll, readout readable, TradingView logo visible, "ยังไม่ปิด" shown during US hours on D. Open `/asset?symbol=PLTR` in Edge for the user (`msedge.exe`).

- [ ] **Step 6: Final review** — fresh reviewer (Opus) over the whole diff with this plan and the spec; fix Critical / Important with a failing test first; suite green. No commit.
