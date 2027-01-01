# Price Chart page (/chart) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A sidebar menu item "Price Chart" that opens `/chart/<SYM>`, where the user can type any symbol into the chart,
with arrows on the daily candles that match `/model8` (stocks) and the System Daily Trading crypto card (BTC / ETH).

**Architecture:**
- The arrows are one new pure function, `AssetChartModel.markersOf`. It replays the existing rule code day by day.
- `asset-chart.js` draws the arrows with the vendored Lightweight Charts `createSeriesMarkers`, so `/asset` gets them too.
- A pure module, `chart-symbols.js`, holds the symbol list and the input rules.
- A new page, `chart.html` + `chart-page.js`, mounts the existing `AssetChart` and owns the symbol box and the fetch.

**Tech Stack:** vanilla ES5/ES2017 browser JS, Lightweight Charts 5.4.0 (vendored), Node `vm`-based test scripts
(`node scripts/<name>-test.js`), Vercel rewrites plus the local `server.js`.

**Spec:** `docs/superpowers/specs/2027-01-01-price-chart-page-design.md`

## Global Constraints
- Arrows come only from existing rule code, never a copy:
  - stocks: `Model8Rules`, plus the walk in `AssetChartModel` that a test pins equal to `lib/public-7c-signals.js`
  - BTC / ETH: `SystemTradingCrypto.scan`
  - `model8-rules.js`, `system-trading-engine.js` and `system-trading-crypto.js` are not edited.
- Vendored Lightweight Charts only, never a CDN. Its sha256 stays as the mount test pins it.
- The page is behind the app password (`api-auth.js` is loaded first, like every menu page). `/api/ohlc` is not edited.
- No money and no ฿ on the page or in any `title` / `aria-label`. No currency label.
- Symbol input:
  - characters `A–Z 0–9 . ^ -`, length 1–15, after trimming and uppercasing
  - aliases `BTC` / `BTCUSD` / `BTC-USD` → key `BTC`, provider `BTC-USD`
  - aliases `ETH` / `ETHUSD` / `ETH-USD` → key `ETH`, provider `ETH-USD`
- Suggestion group labels, in order:
  1. "หุ้นใน AI Portfolio Manager"
  2. "Watchlist ของ System Daily Trading"
  3. "คริปโต"
  4. "ดัชนี"
  5. "เปิดล่าสุด" (max 8)
- The failure message is exactly "ดึงราคาของ X ไม่ได้ — ไม่มีชื่อนี้ หรือแหล่งราคาขัดข้องอยู่", with a "ลองใหม่" button.
- Start symbol order: path → last opened → first PM holding → QQQ.
- Arrow looks:

  | Kind | Icon and label | Where | Tone |
  |---|---|---|---|
  | BUY | ▲ ซื้อ | below | buy |
  | HALF | ◑ ครึ่งไม้ | below | half |
  | TOPUP | ▲ เติมกลับ | below | buy |
  | REDUCE | ◐ ลด 50% | above | reduce |
  | SELL | ▼ ขาย | above | sell |
  | HALFSELL | ▼ ขาย · ครึ่งไม้ | above | sell |

  - Arrows show on D and on W / M (on the containing bar). No arrows on 15m–12h.
  - QQQ unknown means no HALF / HALFSELL, and the toggle title says "QQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้".
- Sidebar: `{ p: "/chart", i: "🕯️", t: "Price Chart" }`, last in "Mission Control", after Macro Dashboard. `/chart/…` counts
  as `/chart`.
- Tags:
  - `app-navigation.js` `20261230-nav-56` → `20270101-nav-57` in every html, and nav-56 joins the old-tag list
  - bump `?v=` of every changed public file
  - SDT rule scripts stay at `20261230-r17-sdt-8`
- CRLF files stay CRLF (`asset-page.js`). New files are LF. Thai html is written as UTF-8.
- No commit until the user says "push git". The commit steps below are replaced by a ledger line.

## Review Focus
1. **Fast switching.** The user types a symbol and picks another before the first answer lands. Only the last pick may
   draw. Test: the page test "a slower answer for an older pick is dropped" (Task 4).
2. **Changing the symbol in full screen.** Only the card shows in full screen, so the symbol box must sit inside the card
   header. Test: the page test "symbol box is inside the chart card" (Task 4).
3. **Short or odd histories.** A symbol with under 225 daily closes (new listing), `^NDX`, or `PTT.BK` must draw, with no
   arrows and the chip reading "สัญญาณไม่ครบ". It must never throw. Tests: model "short series → []" (Task 1) and page
   "short history draws, no arrows" (Task 4).
4. **A tab left open past a cutoff.** When the daily answer refreshes, the arrows must follow the new closes, not stay on
   yesterday's. Test: mount "refreshDaily recomputes arrows" (Task 2).
5. **Junk in storage.** A recent list or prefs holding non-strings, `"BTC"` twice, or a 40-character string must be
   cleaned, never shown or requested. Tests: symbols "pushRecent / readRecent clean junk" (Task 3) and data "cleanPrefs keeps
   only known keys" (Task 2).

---

### Task 1: `AssetChartModel.markersOf` — the arrows, equal to a day-by-day replay of the site's rules

**Files:**
- Modify: `public/asset-chart-model.js` (VERSION `acm-1` → `acm-2`; add `markersOf`, `ARROW`)
- Test: `scripts/asset-chart-model-test.js` (append a `== markersOf ==` section)

**Interfaces:**
- Consumes: the existing `seriesOf(input, allDay)`, `walk(days)`, `halfEventOf(ep)` and `coinOf` in the same file;
  `Model8Rules.zonesOf` / `.halfEpisode`; `SystemTradingCrypto.scan`; `SystemTrading.cleanSeries`.
- Produces:
  - `AssetChartModel.markersOf(input) → Array<{ date: string, kind: "BUY"|"HALF"|"TOPUP"|"REDUCE"|"SELL"|"HALFSELL", model: "8"|"7C" }>`
    - sorted by date ascending, at most one per date
    - `input` is exactly `badgeOf`'s input: `{ symbol, provider, bars, asOf, closesOnly, qqq }`
    - returns `[]` on any bad input or thrown error
  - `AssetChartModel.ARROW`: `{ [kind]: { icon, label, tone, pos: "below"|"above", shape: "arrowUp"|"arrowDown"|"circle" } }`
    with the Global Constraints values
    - shapes: BUY and TOPUP `arrowUp`; HALF `circle`; REDUCE `circle`; SELL and HALFSELL `arrowDown`

- [ ] **Step 1: Write the failing tests** (in `asset-chart-model-test.js`, reusing its `rng`, `datesBack`, `path_`, `bars`,
  `ASOF`, `qqqOf` helpers; series of 400 weekday closes and 400 every-day closes for coins)

```js
console.log("== markersOf ==");
// the oracle: what /model8 shows as day 1 on each close — lib/public-8-signals.js rowOf on the closes up to that day
function oracle8(s, q) {   // s, q = cleaned [[date, close]]
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var d = s[i][0], r = P8.rowOf("X", s.slice(0, i + 1), q.filter(function (p) { return p[0] <= d; }));
    if (r.event && r.event.date === d) out.push({ date: d, kind: r.event.kind, model: "8" });
  }
  return out;
}
function oracle7C(s, coin) {
  var out = [];
  for (var i = 0; i < s.length; i++) {
    var ser = {}, ats = {}; ser[coin] = s.slice(0, i + 1); ats[coin] = ASOF;
    var row = C.scan({ series: ser, ats: ats, now: ASOF }).rows.filter(function (r) { return r.ticker === coin; })[0];
    if (row && row.since === s[i][0] && ["BUY", "REDUCE", "SELL"].indexOf(row.zone) >= 0) out.push({ date: s[i][0], kind: row.zone, model: "7C" });
  }
  return out;
}
// t("stock arrows = day-by-day /model8 replay — 24 seeds × QQQ up / down / none", every case deep-equal)
// t("the sweep is not empty: ≥ 40 arrows in all, at least one HALF and one HALFSELL with QQQ up, none of either with QQQ none")
// t("BTC / ETH arrows = day-by-day crypto-card replay — 12 seeds each", every case deep-equal, total ≥ 20)
// t("closes after asOf never get an arrow (a bar dated the asOf day, stock, 12:00Z) ", no marker on that date)
// t("short series (224 closes) → []", markersOf(...) deep-equals [])
// t("odd input never throws and gives []: null · {} · bars all null closes · closesOnly junk", all [])
// t("ARROW has the six kinds with the exact icons / labels / pos / shape", exact object compare)
// t("1500 weekday closes + QQQ: markersOf in < 1500 ms (Node)", elapsed < 1500)
```

- [ ] **Step 2: Run to verify it fails**
  Run: `node scripts/asset-chart-model-test.js`
  Expected: FAIL at the first markersOf check (`M.markersOf is not a function`), with the earlier 20 checks still passing.

- [ ] **Step 3: Implement `markersOf(input)` and `ARROW` in `public/asset-chart-model.js`**
  - Stocks:
    - Clean once with `seriesOf(input, false)`.
    - Compute zones once on the full series (EMA / SMA / ROC only look back, so zone *i* equals zone *i* of the prefix).
    - Walk once to get the walk's events by date.
    - For each close *i* with a zone, run `R8.halfEpisode(s.slice(0, i + 1), qSeries)` and apply `halfEventOf`, plus the
      HALFSELL→SELL rule from `badge8`: under SELL, the date is the later of the SELL run start and the half date.
    - The event on *i* is the newer of the walk's latest event up to *i* and the half event. A tie goes to the half event.
    - Emit it when its date equals `s[i][0]`.
  - Coins:
    - Clean once with `seriesOf(input, true)`.
    - For each *i*, call `scan` on the prefix with `ats = now = input.asOf` (fallback `Date.now()`).
    - Emit when `since === date` and the zone is BUY, REDUCE or SELL.
  - Wrap the whole function in try/catch and return `[]` on error.
  - Export both in `api`.

- [ ] **Step 4: Run to verify it passes**
  Run: `node scripts/asset-chart-model-test.js`
  Expected: all PASS, with a count equal to the previous 20 plus the new ones.

- [ ] **Step 5: Ledger** (no commit): `Task 1: complete (…)` via `task-done … -- node scripts/asset-chart-model-test.js`

---

### Task 2: Arrows on the chart — `asset-chart.js` draws them, `/asset` shows them

**Files:**
- Modify: `public/asset-chart.js`:
  - add `marksFor`, `PREF_KEYS`, the markers wiring, the `arrows` toggle and the readout label
  - the header comment gets a 2027-01-01 line
- Modify: `public/asset-page.js` (CRLF) — add the arrows toggle button to the lines bar, after the four line buttons
- Modify: `public/asset.css` — `.a360-arrow-btn` and `.a360-rd-mark.is-buy|is-half|is-reduce|is-sell`, in the chip's tones
- Modify: `public/asset.html` — tags `asset-chart-model.js?v=20270101-acm-2`, `asset-chart.js?v=20270101-ac-2`,
  `asset-page.js?v=20270101-a360-8`, `asset.css?v=20270101-asset-6`
- Test: `scripts/asset-chart-data-test.js` (marksFor, prefs), `scripts/asset-chart-mount-test.js` (wiring),
  `scripts/asset-glass-test.js` (tags / CSS, if it pins them)

**Interfaces:**
- Consumes: `AssetChartModel.markersOf`, `AssetChartModel.ARROW` (Task 1).
- Produces:
  - `AssetChart.data.marksFor(tf: string, chartBars: Array<{time, partial?}>, marks: Array<{date, kind, model}>, arrow: ARROW) → Array<{ time, position: "belowBar"|"aboveBar", color, shape, text, kind, model }>`
    - D: on the bar whose `time === date`, never on a `partial` bar.
    - W / M: on the last bar whose `time <= date`. Several in one bar keep date order.
    - 15m–12h: `[]`.
    - The output is sorted by time.
    - Colours: buy `#10b981`, half `#6ee7b7`, reduce `#f59e0b`, sell `#f43f5e`.
    - `text` is the label without the icon.
  - `AssetChart.data.PREF_KEYS = LINE_KEYS.concat(["arrows"])`. `cleanPrefs` keeps only these in `hidden`.
  - Page markup contract for the toggle:
    `<button type="button" class="a360-line a360-arrow-btn" data-line="arrows" aria-pressed="true|false"><span aria-hidden="true">▲▼</span>ลูกศร</button>`

- [ ] **Step 1: Write the failing data tests** (`asset-chart-data-test.js`)
  - `marksFor("D", …)` puts one marker on the matching day bar, with the exact position, colour, shape and text from ARROW.
  - A date with no bar gets nothing. The partial last bar gets nothing.
  - W: marks on a Tuesday and a Thursday land on that week's bar (time = the Monday), in date order. A date after the last
    W bar's time lands on the last bar.
  - M: a mark lands on the month bar.
  - `"1h"` → `[]`. Junk (`null` bars, a mark with no date or an unknown kind) → skipped, no throw.
  - `cleanPrefs({ tf: "W", hidden: ["arrows", "ema12", "bogus", "arrows", 7] })` deep-equals
    `{ tf: "W", hidden: ["arrows", "ema12"] }`.

- [ ] **Step 2: Write the failing mount tests** (`asset-chart-mount-test.js`)
  - The stub LW gains `createSeriesMarkers(series, list)`, which returns `{ series, markers: list, setMarkers(m) { this.markers = m } }`
    and records it in `log.markerApis`.
  - Tests, using `boot({ model: true })` with a 400-bar generated series that has walk events:
    - "D draws the arrows": the marker API on the candle series has markers deep-equal to
      `marksFor("D", bars, M.markersOf(input), M.ARROW)`, and there are more than 0.
    - "the arrows toggle hides and remembers": clicking `[data-line="arrows"]` gives `setMarkers([])`, and the prefs
      `hidden` contains `"arrows"`. A fresh boot with those prefs starts with no markers. Clicking again restores them.
    - "intraday: no arrows": after `setTimeframe("1h")` resolves, the markers are `[]`.
    - "W: arrows on week bars".
    - "QQQ unknown: no half arrows and the toggle says why": when the QQQ fetch fails, no HALF / HALFSELL markers, and the
      arrows button `title` contains "QQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้".
    - "QQQ arriving later adds the half arrows": resolving QQQ after the daily answer recomputes the markers.
    - "refreshDaily recomputes arrows" (Review Focus 4): a stale payload plus a fresher answer means the markers follow the
      new closes.
    - "the readout names the arrow": with the crosshair on a marker's bar, the readout html contains
      `class="a360-rd-mark is-<tone>"` and "▲ ซื้อ · Model 8" (or the bar's kind).
    - "no createSeriesMarkers in LW → the chart draws, no arrows, no throw".
    - "no model module → no arrows, no throw".
    - "markersOf is not re-run on a timeframe switch or a re-mount of the same data": count calls with a spy wrapper.
  - The existing 116 checks still pass.

- [ ] **Step 3: Run both to verify they fail**
  Run: `node scripts/asset-chart-data-test.js; node scripts/asset-chart-mount-test.js`
  Expected: FAIL on the new checks (`marksFor is not a function`, no `markerApis`). The old checks pass.

- [ ] **Step 4: Implement in `public/asset-chart.js`**
  - Add `S.marks` (`markersOf` output), `S.marksKey` and `S.markerApi` to `fresh()`.
  - `computeMarks()` runs where `computeBadge()` runs (`startBadge`, the `refreshQqq` callback, `refreshDaily`). It
    memoises on `S.dataKey + "|" + (S.daily && S.daily.asOf) + "|" + (QQQ.data ? QQQ.data.asOf : "none")`.
  - `applyMarks()` runs after every `draw` and after `computeMarks`. It calls
    `S.markerApi.setMarkers(hidden || no api ? [] : marksFor(S.tf, S.bars, S.marks, ARROW))`.
  - After adding the candle series (or the price series in closes mode), set
    `S.markerApi = lw.createSeriesMarkers ? lw.createSeriesMarkers(series, []) : null`.
  - `toggleLine("arrows")` flips it in `S.hidden`, calls `applyMarks`, and saves prefs.
  - `refreshControls()` sets the arrows button's `title` using the Global Constraints wording and
    "ลูกศรแสดงบนกราฟรายวัน สัปดาห์ และเดือน" on intraday.
  - `renderReadout()` appends `<span class="a360-rd-mark is-<tone>">icon label · Model 8|Model 7C</span>` for each marker
    on the cursor bar.
  - On D, `renderNote()` appends " · ลูกศร = สัญญาณวันแรกแบบหน้า /model8 (ช่วงต้นกราฟอาจต่างเล็กน้อย)". For coins it says
    "แบบการ์ดคริปโต".

- [ ] **Step 5: Add the toggle button to `asset-page.js`'s lines bar, plus the CSS, and bump the `asset.html` tags**
  - In the page markup, `aria-pressed` follows `chartPrefs().hidden.indexOf("arrows") < 0`.
  - Keep CRLF. Check with `node C:\Users\mtl87429\AppData\Local\Temp\claude\s\980628454849\scratchpad\crlf.js public/asset-page.js`:
    no LF-only lines.

- [ ] **Step 6: Run to verify pass**
  Run: `node scripts/asset-chart-data-test.js; node scripts/asset-chart-mount-test.js; node scripts/asset-glass-test.js; node scripts/asset-chart-picker-test.js`
  Expected: all PASS.

- [ ] **Step 7: Ledger** via `task-done … -- bash C:/Users/mtl87429/AppData/Local/Temp/claude/s/980628454849/scratchpad/run-all.sh`

---

### Task 3: `chart-symbols.js` — the symbol list and the input rules (pure)

**Files:**
- Create: `public/chart-symbols.js` (`window.ChartSymbols` plus `module.exports`, ES5, VERSION `cs-1`)
- Test: `scripts/chart-symbols-test.js`

**Interfaces:**
- Consumes: `AssetChartPicker.listOf(rows)` (its `pm` group; needs `ForeignSleeve`). In Node, require
  `foreign-sleeve.js` and then `asset-chart-picker.js`.
- Produces:
  - `normalize(text) → { ok: true, key, provider, label } | { ok: false, reason: "empty"|"chars"|"length" }`
  - `hint(reason) → string`:
    - empty → "พิมพ์ชื่อหุ้นก่อน"
    - chars → "ใช้ได้เฉพาะ A–Z 0–9 . ^ -"
    - length → "ยาวได้ไม่เกิน 15 ตัว"
  - `groupsOf({ holdings, watchlist, recent }) → Array<{ id: "pm"|"sdt"|"crypto"|"index"|"recent", label, items: Array<{ key, provider, label }> }>`
    - Groups follow the Global Constraints order and labels. Empty groups are dropped.
    - `sdt` drops keys already in `pm`, and drops coins.
    - `crypto` is always BTC and ETH. `index` is always QQQ.
    - `recent` keeps its order.
  - `filter(groups, query) → groups`: items whose key contains the normalised query. An empty query returns all.
    Empty groups are dropped.
  - `find(groups, key) → item | null`
  - `pushRecent(list, key) → string[]`: newest first, unique, at most 8, junk dropped.
  - `readRecent(storage) → string[]` and `writeRecent(storage, list)`, using the key `RECENT_KEY = "chartRecent_v1"`.
    A bad stored value gives `[]`.
  - `symbolFromPath(pathname) → key | null`:
    - `"/chart/DDOG"` → `"DDOG"`
    - `"/chart/%5ENDX"` → `"^NDX"`
    - `"/chart"` and `"/chart/"` → `null`
    - `"/chart/bad$"` → `null`
    - `"/chart/btcusd"` → `"BTC"`
  - `startSymbol({ path, recent, holdings }) → key`, in the Global Constraints order.

- [ ] **Step 1: Write the failing tests** `scripts/chart-symbols-test.js`. Assertions, each its own `t(...)`:
  - `normalize(" ddog ")` → `{ ok: true, key: "DDOG", provider: "DDOG", label: "DDOG" }`
  - `normalize("btcusd").key === "BTC"` and `.provider === "BTC-USD"`
  - `normalize("ETHUSD").provider === "ETH-USD"`
  - `normalize("PTT.BK").ok` and `normalize("^NDX").ok`
  - `normalize("EURUSD=X").reason === "chars"`
  - `normalize("").reason === "empty"` and `normalize("   ").reason === "empty"`
  - `normalize("A".repeat(16)).reason === "length"`
  - `normalize(null)` / `normalize(42)` → `{ ok: false, reason: "empty" }`
  - `groupsOf` with two held foreign stocks (NVDA, DDOG), a Thai fund row (excluded by the picker), the watchlist
    `["DDOG", "AAPL", "BTC-USD", "aapl"]` and recent `["QQQ", "TSLA"]` gives exactly:
    - pm [DDOG, NVDA]
    - sdt [AAPL]
    - crypto [BTC, ETH]
    - index [QQQ]
    - recent [QQQ, TSLA]
    - all with the exact labels
  - `groupsOf({})` → crypto plus index only
  - `filter(g, "dd")` keeps only DDOG. `filter(g, "")` returns all.
  - `pushRecent(["A", "B"], "b")` → `["B", "A"]`. Nine pushes keep 8.
  - `pushRecent([null, 5, "x".repeat(40), "A"], "C")` → `["C", "A"]`
  - `readRecent` of `"{bad"` → `[]`. A stored `["BTC", "BTC", 7]` gives `["BTC"]`.
  - `symbolFromPath` cases as in Interfaces
  - `startSymbol`:
    - the path wins
    - then `recent[0]`
    - then the first pm key
    - then `"QQQ"`
    - a bad path falls through to the next
  - No `฿` in any string the module exports (scan `JSON.stringify` of the labels and hints).

- [ ] **Step 2: Run to verify it fails**
  Run: `node scripts/chart-symbols-test.js`
  Expected: FAIL with `Cannot find module '../public/chart-symbols.js'`.

- [ ] **Step 3: Implement `public/chart-symbols.js`** with the signatures above. The allowed pattern is
  `/^[A-Z0-9.^-]{1,15}$/`, applied after trim and uppercase; the length check runs before the character check.

- [ ] **Step 4: Run to verify it passes**
  Run: `node scripts/chart-symbols-test.js`
  Expected: all PASS.

- [ ] **Step 5: Ledger** via `task-done … -- node scripts/chart-symbols-test.js`

---

### Task 4: The `/chart` page, route and menu item

**Files:**
- Create: `public/chart.html`, `public/chart-page.js` (VERSION `cp-1`), `public/chart.css`
- Modify: `vercel.json`:
  - rewrites `{ "source": "/chart", "destination": "/chart.html" }` and `{ "source": "/chart/(.*)", "destination": "/chart.html" }`
  - both go before the catch-all
- Modify: `server.js` — serve `chart.html` for `/chart` and `/chart/…`, next to the `/asset` route
- Modify: `public/app-navigation.js`:
  - add the sidebar item as the last item of "Mission Control"
  - `PAGE_META["/chart"] = { category: "Mission Control", title: "🕯️ Price Chart", subtitle: "กราฟราคา · พิมพ์ชื่อหุ้นตัวไหนก็ได้ · ลูกศรสัญญาณ Model 8 / 7C" }`
  - `normalizePath` maps `/chart/…` to `/chart`
- Modify: every `public/*.html` that loads `app-navigation.js` — tag `20270101-nav-57`
- Modify: `scripts/system-daily-trading-page-test.js`:
  - the old-tag regex gains `20261230-nav-56`
  - the new tag is `20270101-nav-57`
  - `engPages.length === 6`, including `chart.html`
- Test: `scripts/chart-page-test.js` (new); update any other test that pins nav-56 (grep `nav-56` in `scripts/`)

**Interfaces:**
- Consumes:
  - `ChartSymbols.*` (Task 3)
  - `AssetChart.mount(host, opts)` / `.dispose()` / `.isFullscreen()` (existing; arrows from Task 2)
  - `PortfolioDataSnapshot.read()` → `.portfolioHoldings.data`
  - `BigCache.get("sdt_scan_v1")` → `.tickers`
  - `localStorage` / `history.replaceState`
- Produces: `window.ChartPage = { VERSION, open(key) }`, for tests and the console.
  - Chart card ids: `cpChartCard`, `cpTf`, `cpReadout`, `cpLines`, `cpNote`, `cpFs`, host `cpChart`
  - Symbol box: input `cpSym` and listbox `cpSuggest`, inside the card header

- [ ] **Step 1: Write the failing page test** `scripts/chart-page-test.js`
  - Fake DOM and fetch, in the style of `asset-chart-mount-test.js`.
  - `window.AssetChart` is a recorder stub (records `mount` opts, `dispose`, `isFullscreen()` false).
  - `ChartSymbols`, `AssetChartPicker` and `ForeignSleeve` are the real ones.
  - Checks:
    - "/chart/DDOG opens DDOG": fetch `/api/ohlc?symbol=DDOG&days=1500` and mount with
      `{ symbol: "DDOG", providerSymbol: "DDOG", dailyBars, dailyFetchedAt }`. The ids are the Produces ids.
    - "/chart with recent ['TSLA'] opens TSLA" · "no path, no recent, PM holds NVDA → NVDA" · "nothing at all → QQQ".
    - "typing 'btcusd' + Enter opens BTC with provider BTC-USD, path becomes /chart/BTC (replaceState), recent starts with BTC".
    - "typing 'EURUSD=X' + Enter: no fetch, the hint 'ใช้ได้เฉพาะ A–Z 0–9 . ^ -' shows".
    - "no bars (502 / empty) → the exact failure message and a ลองใหม่ button. Not added to recent. ลองใหม่ fetches again".
    - "a slower answer for an older pick is dropped" (Review Focus 1): open A, open B, resolve B then A. Only B is mounted
      last, and A never mounts after B.
    - "short history draws" (Review Focus 3): 100 bars still mount. Arrows are the chart's job.
    - "symbol box is inside the chart card" (Review Focus 2): `#cpSym` has `#cpChartCard` as an ancestor.
    - "suggestions": focusing shows the groups in order with the exact labels. Typing "dd" filters. ArrowDown + Enter
      opens the highlighted item. Esc closes.
    - "no snapshot → chart still opens, no PM group" · "BigCache missing / null → no Watchlist group, no throw".
    - "the watchlist arriving later adds the group without re-fetching the chart".
    - "no ฿ in any title / aria-label in the rendered page".
  - Static checks on files:
    - `chart.html` loads `api-auth.js` before the page script, the SDT rule scripts at `20261230-r17-sdt-8`, `acm-2`,
      `ac-2`, the vendored LW, `chart-symbols.js?v=20270101-cs-1`, `chart-page.js?v=20270101-cp-1` and
      `app-navigation.js?v=20270101-nav-57`
    - `vercel.json` has both rewrites before the catch-all, which stays last
    - `server.js` serves `/chart/` paths
    - the sidebar's Mission Control ends with the Price Chart item right after Macro Dashboard
    - `PAGE_META["/chart"]` exists
    - `normalizePath("/chart/DDOG") === "/chart"` (run `app-navigation.js`'s function via a vm slice, or export it in a
      test hook if one exists)

- [ ] **Step 2: Run to verify it fails**
  Run: `node scripts/chart-page-test.js`
  Expected: FAIL, because `chart.html` / `chart-page.js` are missing.

- [ ] **Step 3: Implement `chart.html`, `chart-page.js` and `chart.css`**
  - `chart.html`: the same head and body order as `asset.html`, minus the thesis / PM / scoring scripts. Add `chart.css`
    after `asset.css`. Use `<main id="chartPage" class="asset-360 chart-page">` so the chart card's existing `.asset-360`
    rules apply.
  - `chart-page.js`:
    - renders the card, reusing the asset card's markup classes, with the symbol box in `.mc-panel-head`
    - resolves the start symbol, then calls `open(key)`
    - `open(key)` flow: take a token, fetch with `cache: "no-store"`, drop the answer if the token is old, mount or show
      the failure message, `pushRecent` + `writeRecent`, `replaceState`, set `document.title = key + " · Price Chart"`
    - reads the watchlist once through `BigCache.get` and re-renders the suggestions when it arrives
  - `chart.css`:
    - `.chart-page .a360-chart-wrap { height: calc(100vh - 300px); min-height: 420px }`
    - the symbol box and the listbox (`role="listbox"`, options `role="option"`, `aria-selected`) in the glass-card tokens
    - a 390px layout where the box takes the full header width

- [ ] **Step 4: Route, menu, tags**
  - Add the `vercel.json` rewrites, the `server.js` route, the `app-navigation.js` sidebar item, `PAGE_META` and
    `normalizePath`.
  - Bump nav-57 in every html: script it with Node `fs`, reading and writing UTF-8. Never use PowerShell `Get-Content`.
  - Update the SDT page test: the old tags, nav-57, engPages 6.

- [ ] **Step 5: Run to verify pass**
  Run: `node scripts/chart-page-test.js; node scripts/system-daily-trading-page-test.js; node scripts/nasdaq-trend-page-test.js; node scripts/removed-pages-test.js; node scripts/decision-journal-view-test.js`
  Expected: all PASS.

- [ ] **Step 6: Ledger** via `task-done … -- bash C:/Users/mtl87429/AppData/Local/Temp/claude/s/980628454849/scratchpad/run-all.sh`

---

### Task 5: Real-data check, screenshots, final review

**Files:** none in the repo (scratchpad scripts only).

- [ ] **Step 1: DDOG against the local server** (`http://localhost:4173`). In a scratchpad script, fetch
  `/api/ohlc?symbol=DDOG&days=1500` and QQQ, then run `AssetChartModel.markersOf`. Expected:
  - it includes 2026-05-01 BUY, 2026-08-17 REDUCE, 2026-09-23 TOPUP, 2026-11-02 REDUCE and 2026-11-04 SELL
  - no marker on 2026-12-31
  - it equals the `P8.rowOf` day-by-day replay on the same data

  Also check BTC against the crypto replay.
- [ ] **Step 2: Screenshots** with headless Edge/Chrome and a scratch profile, at 1280 and 390 wide:
  - `/chart/DDOG` on D and on W
  - `/chart/BTC` on D
  - the suggestion list open
  - the failure message for `ZZZZZZ`

  Look at each one for label collisions and overflow. Open `/chart/DDOG` in Edge for the user.
- [ ] **Step 3: Full suite.** Run `bash C:/Users/mtl87429/AppData/Local/Temp/claude/s/980628454849/scratchpad/run-all.sh`.
  Expected: every `scripts/*-test.js` passes.
- [ ] **Step 4: Final whole-branch review** by a fresh reviewer on Opus, with this plan's Review Focus. One fix pass for
  Critical / Important, each fix RED → GREEN, then the suite again.
- [ ] **Step 5: Memory.** Add a memory file for the page, plus its MEMORY.md line. Do not commit, and tell the user it waits
  for "push git".
