# Nasdaq Trend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `/nasdaq-trend` page, which shows NDX against its moving-average lines and 5 fear indicators as history lines, with a click-to-compare view against NDX. It replaces Adaptive Position in the menu. The same data goes to 2 new ESP32 desk pages, and the desk gets a settings menu for showing or hiding pages.

**Architecture:**
- **Data:** Yahoo index closes come through the existing `/api/ohlc`. CBOE Equity Put/Call comes through a new month-chunked mode, `/api/market-risk?mode=pc&m=YYYY-MM`, with long CDN cache for finished months.
- **Engine:** a pure engine, `public/nasdaq-trend-engine.js` (browser + Node), aligns the series and computes MA50/MA200, VIX÷VIX3M and the 5-day Put/Call average.
- **Page:** draws inline SVG.
- **Desk:** `?lt=deskcore` adds an `nq` block from the same engine. The firmware draws it with LVGL charts and custom draw events.

**Tech Stack:**
- Node/Vercel serverless (CommonJS) and vanilla browser JS
- inline SVG for the charts
- ESP32 Arduino (core 4.0.0) with LVGL 8.3.11 + LovyanGFX 1.3.1, ArduinoJson 7, WiFiManager 2.0.17 and Preferences

**Spec:** `docs/superpowers/specs/2026-11-29-nasdaq-trend-design.md`

## Global Constraints

- **No recommendation anywhere:** no "ควร", no exposure %, no state word, no score, no buy/sell words. This is data only.
- **Removed by the user, never re-add:**
  - Nasdaq-100 breadth (% of stocks above MA50/MA200)
  - the rows "breadth ≥ 50%" and "how many passed"
  - any holdings comparison
- **Free sources only:** Yahoo through the site helper, and CBOE `https://cdn.cboe.com/data/us/options/market_statistics/daily/<YYYY-MM-DD>_daily_options`.
- **Vercel Hobby 12-function limit:** no new `api/*.js` file. Put/Call is a mode of `api/market-risk.js`.
- **UI copy:** Thai; no ฿ in title or aria-label; glass cards `gc-card gc-neutral`; Inter + Noto Sans Thai.
- **The desk endpoint is public:** it carries market data only.
- **Do NOT commit or push:** the user says "push git" when ready. Every "Commit" step below becomes a ledger line.
- **Network in tests:** tests stub `global.fetch` and never hit the network.
- **Script files:** write them with the Write tool, never with a heredoc or `node -e` holding regexes (shell-escaped-regex gotcha).

## Review Focus

1. **A whole Put/Call month with no published day** (a new month starting on a weekend, or all 404/403) must return 200 with `days: []` and the short cache. It must never be a 502, and never a 30-day cache. → Task 1 test.
2. **A failed Put/Call month leaves a gap in the data.** The 5-day average must not span the gap: `pc5` is null unless there are 5 observations within the last 7 NDX rows. → Task 2 test.
3. **Index series with different trading days** (VIX printing on a day NDX lacks, or the reverse) must align on NDX dates with nulls. The values must never shift by a day. → Task 2 test.
4. **The 2Y range on rows whose MA200 starts later** must still render. MA lines skip nulls, and null strip cells are drawn dark, not red. → Task 3 test.
5. **The desk payload with `nq` must stay under 8 KB.** When the index fetches fail, `nq` is null and the BTC parts stay intact. → Task 4 test.

---

### Task 1: Put/Call month mode in `api/market-risk.js`

**Files:**
- Create: `lib/data-providers/cboePutCallProvider.js` (fetches and parses one month)
- Modify: `api/market-risk.js` (route `mode=pc` before the existing logic)
- Test: `scripts/nasdaq-pc-test.js`

**Interfaces:**
- Produces: `fetchPutCallMonth(month: "YYYY-MM", now?: Date) → Promise<{ ok: boolean, month, days: [[date, number]], errors: number, complete: boolean, fetchedAt }>`. `complete` = the month is before the current UTC month and `errors === 0`.
- Produces HTTP: `GET /api/market-risk?mode=pc&m=YYYY-MM` returns `{ ok, month, days, errors, fetchedAt }`. Cache-Control:
  - `public, s-maxage=2592000, stale-while-revalidate=31536000` when complete
  - otherwise `public, s-maxage=3600, stale-while-revalidate=86400`
  - 502 `no-store` when `days` is empty and `errors > 0`
  - 400 `no-store` for a bad `m` (format, before 2019-11, or after the current month)

- [ ] **Step 1: Write the failing tests** in `scripts/nasdaq-pc-test.js`. Stub `global.fetch` by URL, and require `api/market-risk.js` with a fake res, the same pattern as `btc-lt-server-test.js`. Checks:
  - `m=2026-10`, every weekday 200 with `{ratios:[{name:"EQUITY PUT/CALL RATIO", value:"0.61"}]}` → 200, `days.length` = 22 (weekdays of Oct 2026), first `["2026-10-01", 0.61]`, long cache header
  - a 404 on `2026-10-13` → that day is missing, `errors` 0, still the long cache
  - a 500 on one day → `errors` 1, short cache
  - all days 404 → 200 with `days: []`, short cache (Review Focus 1)
  - all days throw → 502 `no-store`
  - a value of `"9.9"` or `"x"` → the day is skipped (plausibility 0.1–5)
  - `m=2026-13`, `m=2019-10`, `m=2099-01`, `m=abc` → 400 `no-store`
  - the current month only requests dates ≤ today
  - the existing behaviour with no `mode` is unchanged: run `node scripts/market-risk-smoke-test.js`, which still passes
- [ ] **Step 2: Run it.** `node scripts/nasdaq-pc-test.js` → FAIL (there is no `mode=pc` route).
- [ ] **Step 3: Implement `fetchPutCallMonth`.**
  - Enumerate the month's weekdays up to `now` in UTC. Request each URL with 6 in flight and an 8 s timeout (AbortController).
  - On a 404 or 403, skip the day without counting an error. Any other non-ok response or a thrown fetch → `errors++`.
  - Parse with `ratios.find(r => /EQUITY PUT\/CALL/i.test(r.name))` and keep values in 0.1–5. Sort ascending.
  - Then add the `mode=pc` branch at the top of the `api/market-risk.js` handler.
- [ ] **Step 4: Run it.** `node scripts/nasdaq-pc-test.js` → all PASS. `node scripts/market-risk-smoke-test.js` → still PASS.
- [ ] **Step 5: Ledger** (no commit).

### Task 2: Engine `public/nasdaq-trend-engine.js`

**Files:**
- Create: `public/nasdaq-trend-engine.js` (`window.NasdaqTrend` + `module.exports`, pure)
- Test: `scripts/nasdaq-trend-engine-test.js`

**Interfaces:**
- Produces: `align({ ndx, vix, vxn, vvix, vix3m, pc })`
  - each input is `[[date, value]]`
  - returns `rows: [date, ndx, ma50, ma200, vix, vxn, vvix, term, pcDay, pc5][]` on NDX dates
  - `ma*` = simple MA over the NDX closes from the full input; `term` = round3(vix ÷ vix3m); `pc5` = round3(mean of the last 5 P/C observations) when they fall within the last 7 rows, else null
- Produces: `conditions(row) → { above200: boolean|null, above50: boolean|null }`
- Produces: `lastN(rows, n) → rows.slice(-n)`
- Produces: `deskBlock(rows, n = 126)` → `{ d, n, ndx, m50, m200, vxn, term, vvix, pc5 }`
  - ints: ndx / m50 / m200 rounded · vxn ×10 · term ×1000 · vvix rounded · pc5 ×1000
  - missing values are `null`
- Produces: `fromBars(bars) → [[date, close]]`, which accepts `/api/ohlc` bars `{date, close}`

- [ ] **Step 1: Write the failing tests:**
  - MA50 on a 1..300 ramp at row 299 = 275.5; MA200 = 200.5; first MA50 at index 49; earlier rows null
  - a VIX date missing from NDX is dropped; an NDX date missing in VIX gives vix null; the next day's value is not shifted (Review Focus 3)
  - term = 0.999 for 23.81 / 23.83
  - pc5 = mean of the last 5
  - pc5 is null across a 10-row P/C gap and comes back after 5 new observations (Review Focus 2)
  - conditions: above200 is null while ma200 is null; true when ndx > ma200
  - deskBlock: lengths 126, scaling (vxn 33.34 → 333, term 1.0 → 1000, pc5 0.622 → 622), `d` = last date
  - fromBars drops bars with a non-finite close
- [ ] **Step 2: Run it.** `node scripts/nasdaq-trend-engine-test.js` → FAIL (the module is missing).
- [ ] **Step 3: Implement** with plain ES5 syntax, to match the browser files (`var`, no arrows).
- [ ] **Step 4: Run it** → all PASS.
- [ ] **Step 5: Ledger.**

### Task 3: Web page `/nasdaq-trend`, menu and routes

**Files:**
- Create: `public/nasdaq-trend.html`, `public/nasdaq-trend-page.js`, `public/nasdaq-trend.css`
- Modify: `public/app-navigation.js` (SIDEBAR: add `{ p: "/nasdaq-trend", i: "📈", t: "Nasdaq Trend" }` right after Home in "Mission Control"; remove the Adaptive Position item; add PAGE_META `"/nasdaq-trend"`; remove the `/adaptive-position` PAGE_META)
- Modify: `vercel.json` (rewrite `/nasdaq-trend` → `/nasdaq-trend.html`; redirect `/adaptive-position` → `/nasdaq-trend`, `permanent: false`)
- Modify: every `public/*.html` that loads `/app-navigation.js?v=20261125-nav-37` → `nav-38`
- Test: `scripts/nasdaq-trend-page-test.js`; the existing `scripts/site-integrity-test.js` must still pass

**Interfaces:**
- Consumes: `window.NasdaqTrend` (Task 2); `GET /api/ohlc?symbol=<sym>&days=1150` for `^NDX ^VIX ^VXN ^VVIX ^VIX3M`; `GET /api/market-risk?mode=pc&m=<YYYY-MM>` for 25 months (Task 1)
- Produces:
  - `window.NasdaqTrendPage = { render(rootEl, rows, opts), compareSvg(rows, key), FEAR }`, exported for tests
  - the page boots itself on DOMContentLoaded into `#ntRoot`

- [ ] **Step 1: Write the failing test.** Load the engine and the page in a vm with a minimal DOM stub (like `adaptive-position-glass-test.js`) and call `render` with synthetic rows. Check:
  - output contains the NDX svg, the 2 strip rows ("NDX เหนือเส้น 200 วัน", "NDX เหนือเส้น 50 วัน") and 5 fear charts (VXN, VIX, VVIX, VIX ÷ VIX3M, Put/Call), each with `data-k`
  - no text "หุ้นเหนือ MA", "ผ่านกี่ข้อ", "ควร", "ขาลง", "ขาขึ้น"
  - `compareSvg(rows,"vxn")` has 2 panes (NDX + VXN) and a crosshair element `#xh`
  - rows with null ma200 render strip cells in `#1f2937`, not red (Review Focus 4)
  - the range keys are 63 / 126 / 252 / 9999
  - `app-navigation.js` SIDEBAR has `/nasdaq-trend` in Mission Control right after `/home`, and no `/adaptive-position`
  - `vercel.json` has the rewrite and the redirect
  - no html still references `nav-37`
- [ ] **Step 2: Run it** → FAIL.
- [ ] **Step 3: Implement**
  - **Copy:** the structure and copy of mockup 3 (`nasdaq-trend-mockup3.html` in the session scratchpad is the visual reference), with header, range bar, NDX card + strip, fear card and compare modal (`hidden`, Esc and backdrop close it, touch drives the crosshair).
  - **Range:** stored in localStorage `ntRange_v1`, with try/catch around every read and write.
  - **Loading and errors:**
    - **Loading:** a `gc-card gc-neutral` "กำลังโหลด…" card.
    - **NDX fails:** a page-level error with a retry button.
    - **Another series fails:** that chart shows "ไม่มีข้อมูล".
    - **Put/Call months fail:** gaps.
  - **Data date:** the last NDX date as "ข้อมูลปิดตลาด <วัน เดือน ปีพ.ศ.>".
- [ ] **Step 4: Run** `node scripts/nasdaq-trend-page-test.js` → PASS, then `node scripts/site-integrity-test.js` → PASS.
- [ ] **Step 5: Manual check.** Start the local server, open `http://localhost:4173/nasdaq-trend` in Edge, and check the charts, the range buttons and the compare modal. Ledger.

### Task 4: Desk `nq` block (`?lt=deskcore`)

**Files:**
- Modify: `lib/data-providers/btcDeskProvider.js` (add `buildNasdaqDesk(base)`; `buildDesk` adds `nq`)
- Test: `scripts/btc-lt-server-test.js` (update the call-count checks; add the `nq` checks)

**Interfaces:**
- Consumes: `NasdaqTrend.align/deskBlock/fromBars` (Task 2, via `require("../../public/nasdaq-trend-engine.js")`); `/api/ohlc?symbol=…&days=520` ×5; `/api/market-risk?mode=pc&m=…` for the current month + 6 previous
- Produces: `deskcore.nq = deskBlock(rows, 126) | null`. `?lt=desk` passes it through (it copies the core).

- [ ] **Step 1: Update the tests and add new ones:**
  - deskcore reads 6 BTC endpoints + 5 ohlc + 7 pc months, every one of them on our own base
  - `nq.ndx.length === 126` and matches `NasdaqTrend.deskBlock` on the same fixture
  - the raw deskcore JSON is < 8192 bytes (Review Focus 5)
  - ohlc for `^NDX` returning 502 → `nq === null`, while btc / lt / q / acc stay unchanged
  - `?lt=desk` output carries `nq` equal to the core's
- [ ] **Step 2: Run** `node scripts/btc-lt-server-test.js` → the new checks FAIL.
- [ ] **Step 3: Implement.** `buildNasdaqDesk` runs in parallel with the BTC fetches (`Promise.all`). `nq` is null when NDX has fewer than 326 bars.
- [ ] **Step 4: Run** all 4 Bitcoin suites (`btc-lt-server`, `btc-lt-history`, `btc-deepdive`, `btc-lt-panel`) → PASS.
- [ ] **Step 5: Ledger.**

### Task 5: Firmware with 2 Nasdaq pages, chart scaling and stream parsing

**Files:**
- Modify: `esp32-desk/tools/thai-strings.js` (add: `h_nq` "Nasdaq เทรนด์", `h_nqf` "ความกลัว Nasdaq", `l50` "เส้น 50 วัน", `l200` "เส้น 200 วัน", `a200` "เหนือ 200 วัน", `a50` "เหนือ 50 วัน", `term` "VIX ÷ VIX3M", `pc5` "Put/Call 5 วัน"); regenerate `thai_text.c/.h`
- Modify: `esp32-desk/esp32-desk.ino`
- Modify: `esp32-desk/README.md`

**Interfaces:**
- Consumes: `nq` JSON (Task 4): `{ d, n, ndx[], m50[], m200[], vxn[], term[], vvix[], pc5[] }` (ints or null)
- Produces: pages 5 (`Nasdaq เทรนด์`) and 6 (`ความกลัว Nasdaq`) in `pages[]`. `NPAGES = 7`, `PAGE_SECS = {10,3,3,5,10,5,10}`.

- [ ] **Step 1: Chart scaling.** `setSeries(chart, ser, const int32_t* v, int n, int32_t lo, int32_t hi)` maps the values to 0..1000 (null sentinel → `LV_CHART_POINT_NONE`) and sets the range to 0..1000. The BTC sparkline uses it too, which fixes the int16 overflow.
- [ ] **Step 2: Parse `nq`.** Use `http.useHTTP10(true)` + `deserializeJson(doc, http.getStream())`; keep `int32_t` arrays of 126 in `Desk`, with `INT32_MIN` = null.
- [ ] **Step 3: Nasdaq เทรนด์ page**
  - **Top label row:** "NDX <value>" + the `l50` (amber) and `l200` (blue) images.
  - **Chart:** 300×128, 3 series.
  - **Red spans:** drawn in an `LV_EVENT_DRAW_POST_END` handler on the chart wherever ndx < m200, merged into runs and drawn with `lv_draw_rect`, opa 30.
  - **Strip:** a 2-row strip object whose own draw handler paints green/red/dark runs.
  - **Date labels:** first and last date ("d/m").
- [ ] **Step 4: ความกลัว Nasdaq page.**
  - **Layout:** 4 mini charts in 2×2 (VXN refs 25 / 35 · term ref 1.0 · VVIX ref 100 · pc5 ref 0.7).
  - **Reference lines:** dashed, drawn in a draw handler.
  - **Last value:** a Montserrat 12 label.
- [ ] **Step 5: Compile** with `arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app` → exit 0. **Flash COM4** and read the serial log: `[desk] ok … nq 126` and no reset loop. Ask the user to look at both pages.
- [ ] **Step 6: Ledger.**

### Task 6: Firmware settings menu, NVS and touch calibration

**Files:**
- Modify: `esp32-desk/esp32-desk.ino`
- Modify: `esp32-desk/tools/thai-strings.js` + regenerate (add: `set_t` "ตั้งค่า · หน้าที่จะแสดง", `set_s` "แตะเพื่อเปิด/ปิด", `pg0`..`pg6` page names, `b_ref` "ดึงข้อมูลใหม่", `b_wifi` "ตั้ง Wi-Fi ใหม่", `b_done` "เสร็จ", `one_on` "ต้องเปิดไว้อย่างน้อย 1 หน้า", `cal1` "แตะที่ลูกศรตามมุมจอ 4 จุด", `cal2` "ครั้งเดียว · บอร์ดจะจำไว้")
- Modify: `esp32-desk/README.md` (gestures, menu)

**Interfaces:**
- Produces: NVS namespace `"desk"`: `pages` (uint8 mask, default `0x7F`), `tcal` (16-byte blob)
- Produces: `bool pageOn(int i)`, `int nextPage(int from)` (skips pages that are off; at least 1 is always on)

- [ ] **Step 1: Gestures.** A tap moves to the next page. Holding 3 s opens the menu, replacing the old 2 s / 10 s holds. A status pill shows "ตั้งค่า" once 3 s is reached.
- [ ] **Step 2: Touch calibration.**
  - On the first menu open with no `tcal` saved: show the `cal1` / `cal2` screen for 2 s, then run `lcd.calibrateTouch(cal, TFT_WHITE, TFT_BLACK, 20)`, save the result, apply `setTouchCalibrate` and invalidate the LVGL screen.
  - On boot, a saved `tcal` is applied.
- [ ] **Step 3: Menu screen**
  - **Layout:** 7 rows in 2 columns, each row 150×44.
  - **Toggles:** tapping a row toggles that page, unless it is the last one on; then `one_on` shows for 2 s.
  - **Buttons:** ดึงข้อมูลใหม่ (refetch now and close), ตั้ง Wi-Fi ใหม่ (resetSettings + restart), เสร็จ (save mask and close).
  - **Idle:** 30 s idle → save and close.
- [ ] **Step 4: Rotation honours the mask.** `showPage` and the auto-rotation use `nextPage`. When the page on screen gets turned off, the screen moves to the next page that is on.
- [ ] **Step 5: Compile, flash and verify with the user's eyes**:
  - the calibration flow
  - turning a page off makes rotation skip it
  - a power cycle keeps the choice
  - the last page cannot be turned off
- [ ] **Step 6: Ledger.**

### Task 7: Docs, memory and the full suite

- [ ] **Step 1:** Update `esp32-desk/README.md`: the page table now has 7 pages, plus the menu, the gestures and the Nasdaq data path.
- [ ] **Step 2:** Run every `scripts/*-test.js` and record the counts. Any failure is fixed or reported by name.
- [ ] **Step 3:** Final whole-change review by a fresh reviewer (Opus) against the spec and this plan. Fix Critical/Important findings with a failing test first.
- [ ] **Step 4:** Memory: a new `nasdaq-trend.md` and an update to `esp32-desk.md`, then the MEMORY.md line.
- [ ] **Step 5:** Tell the user what changed and wait for "push git".
