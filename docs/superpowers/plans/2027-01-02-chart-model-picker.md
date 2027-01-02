# /chart Model Picker (7C · 8 · 9) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On /chart the user picks Model 7C · 8 · 9 (default = the asset's own model, none → 8) and the lines, zone chip and arrows follow the pick, marked "ลองดู" when it is not the model the system uses for that asset.

**Architecture:** `chart-page.js` owns the picker and passes `opts.model` / `AssetChart.setModel(m)`; `asset-chart.js` filters lines and asks `AssetChartModel` with `input.model`; `asset-chart-model.js` answers all three models for any asset — Model 9 through a `zonesOf` newly exported from `system-trading-crypto.js` (one source with the crypto card), 7C through a copy of /model7c's `zonesOf` pinned to `lib/public-7c-signals.js`, Model 8 through the existing Model8Rules path.

**Tech Stack:** ES5 browser modules (also `require`-able in Node), Lightweight Charts 5.4.0 (vendored), Node test scripts `scripts/*-test.js`.

**Spec:** `docs/superpowers/specs/2027-01-02-chart-model-picker-design.md`

## Global Constraints

- Do not modify `public/model8-rules.js`, `public/system-trading-engine.js`, `lib/public-7c-signals.js`, the Journal judges.
- ES5 only in `public/*.js`. New files LF. Keep CRLF in files that have it (check with `file` / a byte read before editing).
- `/asset` must not change: without `opts.model` / `input.model` every output equals today's (4 lines, auto chip, auto arrows).
- System Daily Trading, alerts, /signals, /home, Decision Journal, `?lt=desk` output: byte-for-byte the same results.
- 24-hour asset = Yahoo symbol (or provider) ending `-USD`: daily bar final at 00:00 UTC next day under every model; everything else final at 22:00 UTC.
- Model 8 on a 24-hour asset: a half episode whose EMA cross date (UTC) is Saturday or Sunday does not count — no HALF, no HALFSELL from it, chip and arrows alike.
- Chip prefix: `7C` · `M8` · `M9`. What-if tag text: `ลองดู`. What-if title line: `ระบบใช้ Model <X> กับ <SYMBOL> — นี่คือการลองดู ไม่ใช่สัญญาณที่ระบบใช้` · no system model: `ระบบยังไม่ใช้ model กับ <SYMBOL> — นี่คือการลองดู`.
- Weekend-cut chip line: `EMA12 ตัดขึ้นวันเสาร์-อาทิตย์ — QQQ ไม่มีราคาปิดวันนั้น ไม่นับครึ่งไม้` · arrows-button line (Model 8 on a 24-hour asset): `ครึ่งไม้ไม่นับวันที่ EMA ตัดขึ้นวันเสาร์-อาทิตย์`.
- Arrow source words: 7C `แบบหน้า /model7c` · 8 `แบบหน้า /model8` · 9 `แบบการ์ดคริปโต`.
- No ฿ in any title / aria-label. Banned site-wide: `EMA12/26 · SMA200`, `กฎ 1` `กฎ 2` `กฎ 3`, `SELL เมื่อ EMA 12 ≤ EMA 26`, `ขายครึ่งไม้`.
- Tags: acm-3 → `20270102-acm-4` · ac-3 → `20270102-ac-4` · cp-1 → `20270102-cp-2` (chart-page.js + chart.css) · sdt family → `20270102-r19-sdt-8` everywhere it loads + `SDT_SCRIPTS` · nav-58 → `20270102-nav-59` on every page · every old tag added to the tests' old-tag lists.
- No commit, no push until the user says "push git" (user rule — overrides every commit step below).

## Review Focus

1. Model switched while the arrow replay is still pending (one frame later) → the arrows end up those of the last model picked, never the earlier one's. → Task 3 test "setModel twice before the frame runs".
2. A new symbol's answer lands after the user clicked a model on the old chart → the new symbol mounts with its own default; opening the symbol already on screen keeps the pick. → Task 4 tests.
3. The user's saved hidden lines (e.g. `sma225` hidden) survive model switches, and a switch never writes prefs. → Task 3 test.
4. Model 8 on a 24-hour asset with QQQ missing (fetch failed) → no half lot, the QQQ-unknown line, no throw. → Task 2 test.
5. Fewer closes than the model's SMA (a new listing, < 200 / < 225 bars) → chip "สัญญาณไม่ครบ" naming 200 for 7C / 9 and 225 for 8, no arrows, no throw. → Task 2 test.

---

### Task 1: `SystemTradingCrypto.zonesOf` — Model 9's per-bar zone, one source

**Files:**
- Modify: `public/system-trading-crypto.js` (rowOf's inner `zoneAt` → calls the exported function; VERSION `sdtc-3`)
- Test: `scripts/system-trading-crypto-test.js`

**Interfaces:**
- Produces: `SystemTradingCrypto.zonesOf(closes: number[]) -> Array<"BUY"|"HOLD"|"SELL"|null>` — same length as `closes`; non-array → `[]`; a close that is not a finite number → `null` at that index; rule verbatim from the module header (SELL = close ≤ SMA200 or EMA12 ≤ EMA26 · BUY = i ≥ 63 and close / close[i−63] > 1 · else HOLD · null while EMA12 / EMA26 / SMA200 missing).

- [ ] **Step 1: Write the failing tests** (append a `== zonesOf ==` block)
  - `t("zonesOf is exported", typeof C.zonesOf === "function")`
  - on three generated coin series (≥ 400 closes, seeds as the file already uses): for every i, `C.zonesOf(closes)[i] === C.scan({series:{"BTC-USD": prefix(i)}, now}).rows[0].zone` (replay equality)
  - `C.zonesOf(null)` → `[]` · `C.zonesOf([])` → `[]` · 150 closes → all null · `[..., NaN, ...]` → null at that index, length kept
  - `C.VERSION === "sdtc-3"`
- [ ] **Step 2: Run** `node scripts/system-trading-crypto-test.js` — Expected: the new checks FAIL (`zonesOf` undefined / VERSION sdtc-2), all old checks PASS.
- [ ] **Step 3: Implement** `zonesOf` at module level (EMA / SMA from `indicators()`), make `rowOf` use `zonesOf(closes)` array for both the latest zone and the run count, export it, VERSION `sdtc-3` (comment: 2027-01-02 sdtc-3: zonesOf exported for /chart).
- [ ] **Step 4: Run** `node scripts/system-trading-crypto-test.js`, `node scripts/desk-signals-test.js`, `node scripts/system-trading-store-test.js`, `node scripts/btc-lt-server-test.js` — Expected: all PASS (no old expectation changed).
- [ ] **Step 5: No commit** (user rule) — ledger line only.

### Task 2: `AssetChartModel` answers 7C · 8 · 9 for any asset

**Files:**
- Modify: `public/asset-chart-model.js` (VERSION `acm-4`)
- Test: `scripts/asset-chart-model-test.js`

**Interfaces:**
- Consumes: `SystemTradingCrypto.zonesOf` (Task 1).
- Produces:
  - `AssetChartModel.badgeOf(input)` / `markersOf(input)` — `input.model`: `"7C" | "8" | "9"`; absent / anything else → today's automatic behaviour unchanged (incl. other `-USD` pair → `null` / `[]`).
  - badge fields added: `model` ∈ `"7C"|"8"|"9"`, `trial: boolean` (true when `input.model` was given and differs from `modelFor(symbol, provider)`), `systemModel: "8"|"9"|null`; `smaN` 200 for 7C / 9, 225 for 8; `title` carries the what-if line as its second-to-last line when `trial`.
  - markers: `[{ date, kind, model }]` with `model` = the model used (`"7C"` kinds BUY · TOPUP · REDUCE · SELL; `"9"` kinds BUY · SELL; `"8"` as today).
  - `AssetChartModel.zones7C(closes) -> Array<"BUY"|"HOLD"|"REDUCE"|"SELL"|null>` exported (for the pin test).
  - `AssetChartModel.MODELS = ["7C", "8", "9"]`.

- [ ] **Step 1: Write the failing tests** (new blocks; keep every existing check)
  - `== zones7C = /model7c's ==`: on the file's generated series + a 150-close series + a series with `null`, `""`, `NaN` closes: `JSON.stringify(M.zones7C(c)) === JSON.stringify(P7.zonesOf(c))`.
  - `== explicit model, stock ==` (NVDA-like stock series, QQQ up):
    - `badgeOf({..., model:"7C"})`: `model "7C"`, `smaN 200`, kind = last non-null of `P7.zonesOf`, `trial true`, `systemModel "8"`, title first line `/^Model 7C · /`, title contains `ระบบใช้ Model 8 กับ NVDA — นี่คือการลองดู ไม่ใช่สัญญาณที่ระบบใช้`.
    - `markersOf({..., model:"7C"})` equals `P7.walk(days of P7.zonesOf)` events mapped to `{date, kind, model:"7C"}`.
    - `model:"8"` → badge and markers deep-equal the automatic answer plus `trial false` (no what-if line).
    - `model:"9"`: every marker kind ∈ {BUY, SELL}; marker dates = the days where `C.zonesOf` starts a BUY / SELL run; badge zone = last `C.zonesOf`; `smaN 200`; `trial true`.
  - `== explicit model, coins ==`: BTC with `model:"9"` → badge equals the automatic (card) badge, `trial false`; markers equal today's replay (pin the unified path to the old replay on 3 seeds); BTC with `model:"8"` → computed on the 24-hour cut (a bar dated the ask day is not counted at 23:00 UTC), `trial true`, `systemModel "9"`.
  - `== other -USD pair ==`: SOL-USD auto → `null` / `[]` (unchanged); `model:"8"` → a badge, `trial true`, `systemModel null`, title contains `ระบบยังไม่ใช้ model กับ SOL-USD — นี่คือการลองดู`.
  - `== Model 8 weekend cross on a 24-hour asset ==`: a built coin series whose only EMA12 up-cross lands on a Saturday with QQQ up and QQQ having Monday's close → badge kind ≠ HALF/HALFSELL and title contains `EMA12 ตัดขึ้นวันเสาร์-อาทิตย์ — QQQ ไม่มีราคาปิดวันนั้น ไม่นับครึ่งไม้`; markers have no HALF / HALFSELL; the same shape on a Tuesday → HALF shows (control).
  - Review Focus 4: coin `model:"8"`, `qqq: null` → no HALF, title contains `QQQ: ยังไม่รู้ราคา`, no throw.
  - Review Focus 5: 180 closes → `model "7C"` / `"9"` title contains `อย่างน้อย 200 วัน`, `model "8"` contains `อย่างน้อย 225 วัน`, `markersOf` → `[]` for all three.
  - `M.VERSION === "acm-4"`.
- [ ] **Step 2: Run** `node scripts/asset-chart-model-test.js` — Expected: new blocks FAIL for the right reason (no `zones7C`, `model` ignored), old blocks PASS.
- [ ] **Step 3: Implement** in `public/asset-chart-model.js`:
  - `allDayOf(symbol, provider)` = coin or `-USD` pair; every model's `seriesOf` uses it.
  - `zones7C` = /model7c's zonesOf (SMA 200), written from `lib/public-7c-signals.js` (its `finite` semantics), ES5.
  - `badge7C` (zone run like `badge8`, conds from `SystemTrading.indicatorsOf`), generic `badge9` for non-coins (`C.zonesOf` + the same conds; day = calendar days on a 24-hour asset, bars otherwise); coins on 9 keep the `scan` row.
  - `markers7C` = `walk` events; `markers9` = run starts of `C.zonesOf` for every asset (coins included).
  - Model 8: `seriesOf(input, allDay)`; wrap `Model8Rules.halfEpisode` with the weekend filter (24-hour asset + cross date getUTCDay() 0 or 6 → treat as no episode, remember `weekendCut` for the title).
  - `trial` / `systemModel` / what-if title line; `titleOf` prints `Model 7C` / `Model 8` / `Model 9`.
- [ ] **Step 4: Run** `node scripts/asset-chart-model-test.js` — Expected: all PASS. Also `node scripts/asset-chart-mount-test.js` and `node scripts/chart-page-test.js` still PASS (auto path untouched).
- [ ] **Step 5: No commit** — ledger line only.

### Task 3: `AssetChart` — `opts.model`, `setModel`, lines and chip follow the model

**Files:**
- Modify: `public/asset-chart.js` (header comment: ac-4)
- Test: `scripts/asset-chart-mount-test.js`

**Interfaces:**
- Consumes: Task 2's `input.model`, badge `trial` / `model`, `AssetChartModel.MODELS`.
- Produces:
  - `AssetChart.mount(host, opts)` — `opts.model` ∈ MODELS or absent (absent = /asset behaviour, all 4 lines).
  - `AssetChart.setModel(model: "7C"|"8"|"9") -> void` — no request; ignores unknown values and calls before a mount; same model → no-op.
  - `AssetChart.data.MODEL_LINES = { "7C": ["ema12","ema26","sma200"], "8": ["ema12","ema26","sma225"], "9": ["ema12","ema26","sma200"] }`.

- [ ] **Step 1: Write the failing tests** (new `== model picker ==` section using the file's `boot` helpers)
  - mount NVDA with `model:"8"` → series `sma200` `visible:false`, `sma225` visible; the `[data-line="sma200"]` button `hidden === true`, `sma225` button shown; chip `<b>M8</b>`, no `ลองดู`.
  - `setModel("9")` → no new fetch; `sma200` visible, `sma225` hidden (series + button); chip `<b>M9</b>` + `ลองดู`; chip title contains `ระบบใช้ Model 8 กับ NVDA`; arrows title contains `Model 9 แบบการ์ดคริปโต`; D note contains `การ์ดคริปโต`.
  - `setModel("7C")` → chip `<b>7C</b>`; arrows title `Model 7C แบบหน้า /model7c`; readout mark text ends `Model 7C` on an arrow bar.
  - BTC with `model:"9"` → no `ลองดู`; BTC `setModel("8")` → QQQ requested once; arrows title has `ครึ่งไม้ไม่นับวันที่ EMA ตัดขึ้นวันเสาร์-อาทิตย์`.
  - Review Focus 1: with the file's stub `requestAnimationFrame`, `setModel("7C")` then `setModel("9")` before the frame runs → after the frame, `markerApi` last set = Model 9 markers only (kinds ⊆ {BUY, SELL}, model "9").
  - Review Focus 3: prefs `{hidden:["sma225"]}` saved; mount `model:"9"`, `setModel("8")` → `sma225` series stays `visible:false`, its button `is-off` and shown; `localStorage.assetChart_v1` unchanged by both switches.
  - /asset unchanged: mount without `opts.model` → all 4 series visible, no button hidden, existing chip/title/note texts (the existing checks already pin these — keep them).
  - 1h timeframe with `model:"7C"` → note contains `(สัญญาณ Model 7C ใช้แท่งรายวัน)`; without model → still `(สัญญาณ Model 8 / 9 ใช้แท่งรายวัน)`.
- [ ] **Step 2: Run** `node scripts/asset-chart-mount-test.js` — Expected: new checks FAIL (`setModel` missing, all lines visible), old PASS.
- [ ] **Step 3: Implement**: `S.model`; `effModel()` = `S.model || modelFor(...)`; `lineOn(k)` = in `MODEL_LINES[S.model]` (or all when no model) and not hidden — used by `draw`, `toggleLine`, `refreshControls` (button `hidden`); `computeBadge` / `computeMarks` pass `model: S.model` (marks key includes `effModel()`); `refreshQqq` when `effModel() === "8"`; chip prefix + `<i class="a360-mz-try">ลองดู</i>` when `badge.trial`; arrows title / note per model word table; re-attach path of `mount` applies a changed `opts.model` through `setModel`.
- [ ] **Step 4: Run** `node scripts/asset-chart-mount-test.js`, `node scripts/asset-chart-data-test.js`, `node scripts/asset-glass-test.js`, `node scripts/chart-page-test.js` — Expected: all PASS.
- [ ] **Step 5: No commit** — ledger line only.

### Task 4: /chart picker in the card header

**Files:**
- Modify: `public/chart-page.js` (VERSION `cp-2`), `public/chart.css`
- Test: `scripts/chart-page-test.js` (load the real `asset-chart-model.js` into its vm for `modelFor`; the recorder AssetChart gains `setModel` recording)

**Interfaces:**
- Consumes: `AssetChartModel.modelFor`, `AssetChartModel.MODELS`, `AssetChart.setModel`, `opts.model`.
- Produces: `#cpModel` (`role="group"`, `aria-label="เลือก Model"`) inside `.cp-head` between the symbol box and the full-screen button; buttons `[data-model="7C"|"8"|"9"]` with `aria-pressed`; the system model's button has class `is-system`, a `<i class="cp-model-dot" aria-hidden="true">` and title `Model <X> · ระบบใช้ตัวนี้กับ <KEY>`; `ChartPage.model()` returns the current pick (test hook).

- [ ] **Step 1: Write the failing tests**
  - start on `/chart/NVDA` → mount `opts.model === "8"`; `[data-model="8"]` `aria-pressed="true"` + `is-system`; `#cpModel` inside `#cpChartCard`.
  - click `[data-model="9"]` → recorder `setModel` called with `"9"`; no new fetch; pressed moves to 9; `is-system` stays on 8.
  - open BTC → mount `opts.model === "9"`, `is-system` on 9; open SOL-USD → `"8"`, no button `is-system`.
  - Review Focus 2: on NVDA pick 7C, then type AAPL (answer pending), click 9, AAPL answers → mount `opts.model === "8"` (AAPL default), pressed = 8. Re-open NVDA while NVDA on screen with 7C picked → mount `opts.model === "7C"`.
  - failed open (no bars) keeps the pick and the pressed button.
  - no `AssetChartModel` on the page → `#cpModel` hidden, mount without `model`.
  - (the `chart.html` tag checks for `cp-2` belong to Task 5's sweep)
- [ ] **Step 2: Run** `node scripts/chart-page-test.js` — Expected: new checks FAIL, old PASS.
- [ ] **Step 3: Implement** the picker (`h(...)` like the TF group, `gc-btn gc-btn-ghost` buttons), default `modelFor(key, provider) || "8"` decided when an answer mounts a different key than `S.shown` (same key keeps `S.model`), pass `model` in mount opts, click → `S.model = m` + `AssetChart.setModel(m)` when mounted; CSS: `.cp-model` inline group, dot, `flex-wrap` so 390 px wraps without horizontal scroll.
- [ ] **Step 4: Run** `node scripts/chart-page-test.js`, `node scripts/asset-chart-mount-test.js` — Expected: all PASS.
- [ ] **Step 5: No commit** — ledger line only.

### Task 5: Tags, PAGE_META, nav

**Files:**
- Modify: every HTML that loads the sdt family / acm / ac / cp / nav tags (system-daily-trading · signals · home · decision-journal · asset · chart + all nav pages), `public/app-navigation.js` (`SDT_SCRIPTS` → r19 · /chart PAGE_META subtitle `กราฟราคา · พิมพ์ชื่อหุ้นตัวไหนก็ได้ · เลือก Model 7C / 8 / 9 · ลูกศรสัญญาณตาม Model`)
- Test: `scripts/system-daily-trading-page-test.js`, `scripts/decision-journal-view-test.js`, `scripts/chart-page-test.js`, `scripts/asset-glass-test.js`, `scripts/home-sdt-card-test.js`, `scripts/signals-page-test.js`

**Interfaces:**
- Consumes: the finished files of Tasks 1–4.

- [ ] **Step 1: Update the tag tests first** — expected tags → the Global Constraints values; old-tag lists gain `20270101-r18-sdt-8`, `20270101-nav-58`, `20270101-acm-3`, `20270101-ac-3`, `20270101-cp-1`; PAGE_META /chart check → the new subtitle (no banned phrase).
- [ ] **Step 2: Run** those six tests — Expected: FAIL on the old tags only.
- [ ] **Step 3: Bump** with a Write-tool script in the scratchpad (adapt `m9-impl-t6-tags.js`; UTF-8 read/write; keep each file's line endings).
- [ ] **Step 4: Run** the six tests, then the whole suite `bash C:/Users/mtl87429/AppData/Local/Temp/claude/s/980628454849/scratchpad/run-all.sh` — Expected: `failed: none`; `grep -rn "r18-sdt-8\|nav-58\|acm-3\|ac-3\"\|cp-1" public/*.html public/app-navigation.js` → nothing.
- [ ] **Step 5: No commit** — ledger line only.

### Task 6: Real-data parity and screenshots

**Files:**
- Create (scratchpad only): `cmp-real-check.js`, screenshot config for `m9-shot.js`

- [ ] **Step 1:** With `node server.js` on 4173: fetch `/api/ohlc` for BTC-USD, ETH-USD, NVDA, SOL-USD, QQQ; check BTC/ETH on 9 = the card (zone · since · arrows), NVDA on 8 = automatic, NVDA on 7C = `P7.walk(P7.zonesOf)`, SOL-USD default 8 + trial; crypto card + desk rows before/after Task 1 identical (compare against `git stash`-free copy: `git show HEAD:public/system-trading-crypto.js` loaded side by side).
  Expected: every line `ok`.
- [ ] **Step 2:** headless Edge (dummy session, every `/api` except ohlc → 404) 1280 dark + 390 light on `/chart/NVDA` and `/chart/BTC-USD`: click 7C / 8 / 9, full screen. Expected: chip + lines switch, `ลองดู` only off-default, no JS error, no horizontal scroll. Look at every shot.
- [ ] **Step 3: No commit** — ledger line only.
