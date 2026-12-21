# Real portfolio vs the system's portfolio — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A card on `/system-daily-trading` that compares the user's real portfolio (read from AI Portfolio Manager) with a portfolio that follows Model 7C on its own, from the same start, with the system's every trade written in a permanent book.

**Architecture:** A pure ES5 module (`system-trading-port.js`) holds all the math: the start, one book day at a time (carry out yesterday's orders at today's close with 0.3% cost, then decide today's orders with the unchanged engine), splits, values, time-weighted returns, matching, merging two copies. A card module (`system-daily-trading-vs.js`) reads and writes a new server doc `?doc=sdtport`, fetches the extra closes and ECB rates, and draws the card. The page hands it the kept scan, the settings, the PM read and the lock.

**Tech Stack:** Vanilla ES5 browser modules (window global + `module.exports`), Node test scripts (`scripts/*-test.js`, plain `t(name, cond)` style, DOM stubs as in `scripts/system-daily-trading-page-test.js`), Vercel function `api/portfolio.js` + local `server.js`, Supabase `app_state` rows.

**Spec:** `docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md` — read it first; every rule below argues from it.

## Global Constraints

- Never change the 7C rules or `SystemTrading.scan`; the book calls it as it is. VERSION of the engine stays `sdt-7`.
- AI Portfolio Manager is read only. Nothing writes the journal, PM, or `?doc=sdt` from this work.
- No new `api/*.js` file. New doc `?doc=sdtport` → row `sdt_port_main`, validator `lib/sdt-port-validation.js`, mirrored in `server.js` (GET, PUT and the local fallback), same as `?doc=sdt`.
- System cost: **0.3% of each trade's baht value**, buys and sells (`COST = 0.003`): sell → cash += value × 0.997 · buy → cash −= value × 1.003.
- The system trades at **the close of the trading day after the order's day**, at that day's ECB USD/THB.
- **No SGOV**: SGOV in PM is cash (shares × close × rate at the day read); the system never buys it.
- Everything in baht. Rates: ECB via `https://api.frankfurter.dev/v1/<from>..?base=USD&symbols=THB`; a date without a rate takes the last earlier one.
- A value with any held stock unpriced is `null` — never a partial sum. Nothing that is not a number becomes 0 (`null`, `""`, `" "`, `[]`, `NaN`, `"1e2"`).
- A book day already on the server is never replaced. A server answer without `data`, or `null` after a run was seen, is an error: no PUT.
- Thai UI copy · no ฿ in `title` / `aria-label` · never the phrases matching `/EMA12\/26 · SMA200/` or `/กฎ [123]/`.
- Privacy Lock: baht, share counts and dollar amounts masked (`฿XXX` via privacy.js for ฿ text · `XXX` for share counts by the module); percentages, prices, dates, the chart stay. Start / restart / money in-out disabled while locked.
- Opening the page fetches no prices: the book advances from the kept scan (`sdt_scan_v1`); extra closes and rates are fetched only on Refresh / Scan Signals, or when a run is started.
- ES5 only in `public/` modules; LF line endings in every new file; existing CRLF files stay CRLF (`server.js`).
- The six sdt file tags (css / engine / crypto / pm / store / page) stay equal and end in `sdt-7` → `20261219-r11-sdt-7`; `SDT_SCRIPTS` in `public/app-navigation.js` follows them → app-navigation `nav-47` on every html that loads it.
- Write scripts with the Write tool only (no Bash heredoc / `node -e` for regex-heavy code). No commit until the user says "push git".

## Review Focus

1. **PM changed between visits, read later** — the change must land on the newest day written in that visit only, never spread over or backdated to the caught-up days. (Task 3: `advance` test "pm read lands on the newest added day".)
2. **Start pressed on an old kept scan** (scan days behind the latest final close while PM is current) — refused with "กด Refresh / Scan Signals ก่อน", not a start valued at stale closes. (Task 7: page test "start refused on a stale scan".)
3. **A small Yahoo revision of an old close** (0.5%) — neither a split nor a stop; the book keeps going. (Task 4: `findSplits` test "0.5% revision is ignored".)
4. **A money record deleted after a day used it** — refused (the system's cash already has it); the user records the opposite instead. (Task 5: `flowEditable` test.)
5. **The orders line and the book under the Privacy Lock** — share counts `XXX`, baht `฿XXX`, while prices and % stay. (Task 6: card test "locked card masks shares and baht".)

---

## File Structure

- Create `public/system-trading-port.js` — `window.SystemTradingPort`, VERSION `sdtp-1`. All math, pure.
- Create `public/system-daily-trading-vs.js` — `window.SystemDailyTradingVs`, VERSION `sdtv-1`. The card: server doc I/O, extra closes, rates, drawing, forms.
- Create `lib/sdt-port-validation.js` — `isValidSdtPortDoc`, `SDT_PORT_STATE_ID = "sdt_port_main"`, `SDT_PORT_MAX_BYTES = 900000`.
- Modify `public/system-trading-pm.js` — add `sharesOf`.
- Modify `public/system-trading-store.js` — `readPm` also returns `sleeve`.
- Modify `public/system-daily-trading-page.js` — slot `#sdtVs`, `vsCtx()`, call the card where the trades card is called.
- Modify `public/system-daily-trading.css` / `.html`, `api/portfolio.js`, `server.js`, `public/app-navigation.js`, every html that loads an sdt file or app-navigation.
- Tests: create `scripts/system-trading-port-test.js`, `scripts/sdt-port-validation-test.js`, `scripts/system-daily-trading-vs-test.js`; extend `scripts/system-trading-pm-test.js`, `scripts/system-trading-store-test.js`, `scripts/server-portfolio-test.js`, `scripts/system-daily-trading-page-test.js`, and the tests that pin tags.

---

### Task 1: PM share counts — `SystemTradingPM.sharesOf` and `readPm().sleeve`

**Files:**
- Modify: `public/system-trading-pm.js` (beside `viewOf`, export at the bottom)
- Modify: `public/system-trading-store.js:449-460` (`readPm`)
- Test: `scripts/system-trading-pm-test.js`, `scripts/system-trading-store-test.js`

**Interfaces:**
- Produces: `SystemTradingPM.sharesOf(rows, ps, opts?) → { holdings: [{ ticker, quantity: number|null, valueThb: number|null, priced: boolean }], cashThb: number|null }` — the same rows as `viewOf` (first row per symbol, `isHolding`, bucket `foreign-stock`, GOOGL merged into GOOG — quantities and values added); `cashThb` = `viewOf(...).cashValue`; `priced` = `holding-revalue.js eligible()`'s symbol rule (no `.` in the symbol, not ending `USD`).
- Produces: `SystemTradingStore.readPm()` ok answers gain `sleeve` (the `sharesOf` result); error answers have `sleeve: null`. `savePm`/`loadPm` unchanged (a kept PM has no `sleeve`).

- [ ] **Step 1: Write the failing tests** — in `system-trading-pm-test.js`: `sharesOf` on rows `[{canonicalSymbol:"AMD",isHolding:true,portfolioBucket:"foreign-stock",quantity:"10",marketValue:50000},{canonicalSymbol:"GOOGL",…quantity:2,marketValue:20000},{canonicalSymbol:"GOOG",…quantity:3,marketValue:30000},{canonicalSymbol:"7203.T",…quantity:5,marketValue:9000},{canonicalSymbol:"SGOV",…quantity:100,marketValue:350000},{canonicalSymbol:"NVDA",…quantity:null,marketValue:40000},{canonicalSymbol:"PTT.BK",…}]` → AMD `{quantity:10,valueThb:50000,priced:true}` · GOOG `{quantity:5,valueThb:50000}` · `7203.T priced:false` · SGOV present (priced true — the port module folds it) · NVDA `quantity:null` · no PTT.BK · `quantity:""`/`" "`/`"1e2"` → `null` · `cashThb` equals `viewOf(rows, ps).cashValue`. In `system-trading-store-test.js`: the ok answer of `readPm()` has `sleeve.holdings` and the error answer `sleeve === null`.
- [ ] **Step 2: Run** `node scripts/system-trading-pm-test.js` and `node scripts/system-trading-store-test.js` — Expected: FAIL (`sharesOf is not a function` / `sleeve` undefined).
- [ ] **Step 3: Implement** `sharesOf` (reuse `viewOf`'s dedupe and bucket rule; parse numbers with the module's `fin` plus the plain-decimal rule above) and add `sleeve: pmModule().sharesOf(rows, got[1])` to `readPm`'s ok answer, `sleeve: null` to its error answer. PM's VERSION → `sdtpm-4`, store's VERSION bumped by one.
- [ ] **Step 4: Run** both tests — Expected: PASS, and the counts of existing checks unchanged.

### Task 2: The start and one book day — `startRun`, `rateOn`, `systemState`, `stepSystem`

**Files:**
- Create: `public/system-trading-port.js`
- Test: `scripts/system-trading-port-test.js` (loads `technical-indicators.js` + `system-trading-engine.js` like `system-trading-engine-test.js` does)

**Interfaces:**
- Consumes: `SystemTradingPM.sharesOf` result (Task 1) · `SystemTrading.scan` (unchanged).
- Produces (all on `window.SystemTradingPort`, VERSION `sdtp-1`, `COST: 0.003`):
  - `rateOn(rates, date) → number|null` — `rates` = `{ "YYYY-MM-DD": thb }`; the rate on `date` or the last earlier one.
  - `closeOn(series, ticker, date) → number|null` — the close on `date` or the last earlier one (`series[T]` = `[[date, close]]` oldest first).
  - `startRun({ id, now, sleeve, series, rates, d0, cashThb? }) → { ok: true, run } | { ok: false, why }` — `run` per the spec schema with `book: []`, `settings: []`, `flows: []`, `splits: []`. SGOV → cash at D0 (shares × close × rate). `priced:false` → `start.flat[T] = valueThb`. `quantity:null` → `valueThb ÷ (close × rate)`, listed in `start.fromValue`. `cashThb` given overrides `sleeve.cashThb`. `start.closes` = D0's close of every priced holding. `why`: `"no-cash"` (no cash known nor given) · `"no-rate"` · `"no-price:<T>"` (a priced holding without a close on or before D0) · `"no-holdings"`.
  - `systemState(run, upTo?) → { shares: { T: n }, cash, flat: { T: thb }, orders: [...] , lastDate }` — start, then every book day's trades (and splits, Task 4) up to `upTo` (default: all); `orders` = the last day's orders.
  - `stepSystem(state, { date, series, rates, watchlist, flowThb }) → { trades, orders, shares, cash, value, notes }` — `watchlist` = the engine's `[{ ticker, grade, cap, min, max }]`.

- [ ] **Step 1: Write the failing tests** (`system-trading-port-test.js`, ~40 checks), with the spec's exact values:
  - `startRun`: 2 holdings + SGOV 100 sh @ $100, rate 35 → `start.cashThb = given cash + 350000`; no SGOV key in `start.holdings`; `7203.T` → `start.flat`; NVDA quantity null with valueThb 40000, close 200, rate 40 → `shares 5`, `fromValue: ["NVDA"]`; each `why` above.
  - `stepSystem` carry-out (orders written the previous day): SELL of 10 sh at close 50, rate 35 → cash += `10×50×35×0.997 = 17447.5`, shares 0, trade `{ side:"sell", shares:10, price:50, rate:35, thb:17500, costThb:52.5, why:"SELL", orderDate }`; REDUCE order 4 of 3 held → sells 3; BUY order 10 sh at 20, rate 35, cash 10000 → cost `7000×1.003=7021`; cash 5000 → shares `floor2(5000 / (20×35×1.003)) = 7.12`, note `ลดขนาด — เงินไม่พอ`; a stock with no close on D keeps its order with note `เลื่อน` in `orders` of the new day.
  - `stepSystem` decide: on a fixture where the engine says REDUCE → `orders` has `{ side:"sell", shares: |deltaShares|, why:"REDUCE" }`; a row with note `reduced` → no order; a `stale` row → no order; HOLD with note `topup` → buy order `why:"TOPUP"`; BUY → `why:"BUY"`; weights handed to the engine = `shares×close×rate ÷ value × 100`; `outside` = value of held non-watchlist + flat ÷ value × 100; `now` handed = `Date.parse(D+"T00:00:00Z") + 86400000`.
  - Withdrawal `flowThb: -X` larger than cash → every watchlist holding sold by the same fraction with cost, trades `why:"เงินออก"`, cash ≥ 0 after.
  - Bad inputs never become 0: a close `"abc"`, a rate `0`, `null` shares → the step returns `notes: ["no-price:<T>"]` or `["no-rate"]` and no trades.
- [ ] **Step 2: Run** `node scripts/system-trading-port-test.js` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the five functions. `floor2` for share counts cut by cash; sells before buys; the engine is called once per day.
- [ ] **Step 4: Run** — Expected: PASS.

### Task 3: Advancing the book — `tradingDays`, `advance`, real snapshots, settings by day

**Files:**
- Modify: `public/system-trading-port.js`
- Test: `scripts/system-trading-port-test.js`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `tradingDays(series, tickers, after) → ["YYYY-MM-DD"]` — dates later than `after` present in any of `tickers`' series, sorted.
  - `realOf(sleeve, series, rates, date) → { holdings: { T: shares }, cashThb, flat: { T: thb } } | null` — SGOV folded into cash, unpriced → flat at `valueThb`, quantity null → from value.
  - `advance(run, { series, rates, watchlist, settings: { watchlist: [{ ticker, grade }], grades }, failed, pm, now, writtenAt }) → { run, added: [dates], waiting: null | { date, why } }` — returns a new run (the input is not changed). `why` ∈ `"prices"` (a watchlist ticker in `failed`, or a held ticker without a close on or before D) · `"rate"` · `"split:<T>"` (Task 4) · `"settings"` never (the caller blocks on a settings conflict).

- [ ] **Step 1: Write the failing tests**:
  - Empty book → D0 written with `trades: []` and `orders` only; next call with two more trading days → both written; their `system.trades` carry D0's orders on day 1.
  - A settings entry is appended `{ id, from: <first day written in this call>, … }` only when `settings` differs from the latest entry; a day uses the latest entry whose `from ≤ date`; a ticker removed later stays held and is passed in `outside`.
  - **"pm read lands on the newest added day"**: three days caught up with `pm` given → `real` only on the third day, `null` on the first two; `pm` equal to the last recorded real → `real: null`; `pm: null` → newest day `real: null`, `realNote: "pm-unread"`.
  - A failed watchlist ticker → `waiting: { date: <first unwritten day>, why: "prices" }` and nothing added from that day on; a ticker with no bars at all and not failed → fine.
  - **Never rewrite**: `advance` on a run whose book already has day D leaves day D's object deep-equal.
  - `writtenAt` stamped on each added day; a day written later than the day after its date carries `late: true` (card: `บันทึกย้อนหลังเมื่อ`).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** — Expected: PASS.

### Task 4: Splits — `findSplits` and applying them

**Files:**
- Modify: `public/system-trading-port.js`
- Test: `scripts/system-trading-port-test.js`

**Interfaces:**
- Produces: `findSplits(run, series) → { found: [{ ticker, date, ratio }], stop: null | ticker }` — compares `start.closes` and every book day's `closes` with `series` for the same date. `SPLIT_RATIOS = [1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50]` and inverses; snapped when within 2%; a kept/current ratio inside 0.71–1.4 is ignored (revision); outside it and unsnapped → `stop`. `date` = the first kept date whose close agrees with the series again (or the first date after the last disagreeing one). Already recorded splits are not found again.
- `systemState` and `realOf`-based values apply each split: shares held before `date` × ratio from `date` on. `advance` records `found` into `run.splits` (with `foundAt`) before stepping, and returns `waiting: { why: "split:<T>" }` on `stop`.

- [ ] **Step 1: Write the failing tests** — a 4:1 after day 3 (kept closes 400, series now 100 for days ≤ 3) → `{ ratio: 4, date: <day 4> }`, the system's 10 shares count as 40 from day 4 and the engine sees no collapsed weight (no TOPUP order); a 1:10 reverse → `ratio: 0.1`; **"0.5% revision is ignored"** → `found: []`, `stop: null`; a 1.25× jump → `stop: "<T>"` and `advance` adds nothing.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** — Expected: PASS.

### Task 5: Money, values, returns, matching, merge — `valuesOf`, `flowEditable`, `cashHints`, `youDid`, `matchOf`, `mergeDocs`

**Files:**
- Modify: `public/system-trading-port.js`
- Test: `scripts/system-trading-port-test.js`

**Interfaces:**
- Flows: a book day records `flowIds` it applied. `advance` applies every live flow (not deleted) not yet in any day's `flowIds` whose `date ≤ D` on day D (a late record lands on the next unwritten day).
- Produces:
  - `flowEditable(run, flowId) → boolean` — false once a book day lists it.
  - `valuesOf(run, series, rates) → { days: [{ date, real: number|null, system: number|null, flow }], real: { value, pct, thb }, system: { value, pct, thb }, verdict: { who: "system"|"you"|"even", points } , systemCostThb }` — value per the spec (real from the latest recorded `real` on or before the date, split-adjusted); `pct` = time-weighted: chain `(v(D) − flow(D)) ÷ v(prev known) − 1`, a `null` day skipped (the next known day chains from the last known); `thb` = value − start − net flows; `even` when |pct gap| < 0.1.
  - `cashHints(run, series, rates) → [{ from, to, thb }]` — between consecutive recorded real days: `Δcash + Σ Δshares × close(to) × rate(to)` beyond both ±1000 baht and ±0.5% of value, with no flow dated `from < date ≤ to`.
  - `youDid(run, series, rates) → [{ from, to, ticker, deltaShares, approxThb }]`.
  - `matchOf(run) → { book: { "<date>|<ticker>|<side>": "done"|"not" }, you: { "<to>|<ticker>": "system"|"own" } }` — done = a real change the same way on a recorded day after `orderDate`, within 3 trading days of it.
  - `mergeDocs(server, local) → { doc, dropped: [dates], restarted: boolean }` — per the spec's merge rules; `restarted` = server run id differs (the server's doc is returned untouched).
  - `summaryOf(run, values, end) → { id, d0, end, real: { pct, thb }, system: { pct, thb }, trades }` — the `past` entry a restart keeps (`trades` = count of book trades).

- [ ] **Step 1: Write the failing tests** — TWR with a deposit: start 100000, day 1 value 110000 with flow +5000 → day-1 return `(110000−5000)/100000−1 = 5%`; a `null` middle day skipped; verdict band (0.09 → even, 0.11 → who); `systemCostThb` = Σ `costThb`; **`flowEditable` false after use**; `cashHints` fires on +50000 unexplained cash and not when a flow dated inside covers it; `matchOf` done / not / own; `mergeDocs`: same date on both with different trades → server's kept, date in `dropped`; local-only day appended; flows newer `updatedAt` wins, tombstone kept; settings unioned by id; different run id → `restarted: true`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** — Expected: PASS; then `node scripts/system-trading-engine-test.js` still PASS (engine untouched).

### Task 6: The server doc — validator, `api/portfolio.js`, `server.js`

**Files:**
- Create: `lib/sdt-port-validation.js`, `scripts/sdt-port-validation-test.js`
- Modify: `api/portfolio.js` (`resolveDocTarget`, require), `server.js` (GET/PUT stateId switch, local-fallback read/write `writeLocalSdtPortData`, unknown-doc set — mirror every place `"sdt"` appears)
- Test: `scripts/server-portfolio-test.js` (new section H, like section G)

**Interfaces:**
- Produces: `isValidSdtPortDoc(data) → boolean`, `SDT_PORT_STATE_ID = "sdt_port_main"`, `SDT_PORT_MAX_BYTES = 900000`. Valid = `{ v: 1, run: object|null, past: array }`; run fields typed as in the spec schema (dates `YYYY-MM-DD`, finite numbers, arrays); book dates strictly increasing; no key named `capitalThb`; size ≤ max.

- [ ] **Step 1: Write the failing tests** — a full fixture passes; each broken field fails (book dates out of order, a `NaN` share count, a string `thb`, `v: 2`, over-size); section H: GET reads row `sdt_port_main`; PUT valid posts it; PUT invalid → 400; no password → 401; `?doc=sdtportx` → 400.
- [ ] **Step 2: Run** `node scripts/sdt-port-validation-test.js` and `node scripts/server-portfolio-test.js` — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** — Expected: PASS.

### Task 7: The card — `SystemDailyTradingVs.attach`

**Files:**
- Create: `public/system-daily-trading-vs.js`, `scripts/system-daily-trading-vs-test.js` (DOM stubs + fetch stub in the style of `system-daily-trading-page-test.js`)
- Modify: `public/system-daily-trading.css` (classes `sdt-vs-*` on a `gc-card`)

**Interfaces:**
- Consumes: Tasks 1–6; `SystemTradingStore.fetchSeries(list)` for tickers held outside the watchlist; big-cache (`window.BigCache`) for kept extra closes.
- Produces: `window.SystemDailyTradingVs = { VERSION: "sdtv-1", DOC_URL: "/api/portfolio?doc=sdtport", PENDING_KEY: "sdtPortPending_v1", RATES_KEY: "sdtPortRates_v1", attach, cardHtml }`.
  - `attach(root, ctx) → { open(): Promise, draw(), update(), refresh(): Promise }` — `ctx()` → `{ locked, series, scanAt, failed, watchlist, settings: { watchlist: [{ ticker, grade }], grades }, pm: <readPm answer with sleeve>|null, conflict: boolean, stale: boolean }`. `open` reads the doc once (GET) and sends any waiting write; `update` advances the book when it can and redraws when what it shows changed; `refresh` (Refresh / Scan Signals) fetches outside closes and rates, then `update`.
  - `cardHtml(model) → string` (pure, tested on its own).
- The series handed to every port function = the kept scan's series ∪ the kept extra closes (tickers either portfolio holds outside the watchlist), the scan's winning on a ticker in both.
- Rates: kept in `localStorage[RATES_KEY] = { from, rates, fetchedAt }`; fetched again when the newest day to write is later than the last rate date and `fetchedAt` is earlier than that day's 15:00 UTC.
- Writes: queue in `localStorage[PENDING_KEY]` → GET → `mergeDocs` → `isValidSdtPortDoc`-shaped check → PUT → GET to confirm; never PUT when the GET has no `data` or `null` after a run was seen; `restarted` → take the server's run and say `เริ่มนับใหม่จากเครื่องอื่น`.
- Copy (exact): title `พอร์ตจริง vs พอร์ตตามระบบ` · start `เริ่มเทียบจากพอร์ตตอนนี้` · restart `เริ่มนับใหม่` · money `เงินเข้า / เงินออก`, `+ เงินเข้า`, `+ เงินออก` · verdict `ระบบนำ X จุด` / `คุณนำ X จุด` / `เท่ากัน` · lines `ไม่รวมปันผล`, `ระบบซื้อขายที่ราคาปิดวันทำการถัดจากสัญญาณ`, `ระบบจ่ายค่าธรรมเนียม + slippage 0.3% รวม ฿X`, `ระบบจะทำวันทำการถัดไป: …`, `พอร์ตจริงตามหน้า PM — เงินสดต้องอัปเดตที่หน้า PM ตัวเลขถึงจะถูก` · waits `รอราคาครบก่อนบันทึกวันที่ <D>`, `ราคาในอดีตของ X เปลี่ยน — ยังไม่บันทึกต่อ`, `ค่าตั้งของเบราว์เซอร์นี้ต่างจากชุดที่ใช้ร่วม — เลือกชุดก่อน ระบบจึงจะบันทึกต่อ`, `อ่านหน้า PM ไม่ได้ — ใช้ข้อมูลวันก่อน` · hint `เงินสดหน้า PM เพิ่มขึ้น ≈ ฿X ระหว่าง <D1>–<D2> — เติมเงินเข้าหรือเปล่า` · flow refused `ใช้ไปแล้วในวันที่ <D> — ลบไม่ได้ บันทึกรายการกลับทิศแทน` · late flow `บันทึกแล้วถึง <D> — เงินนี้จะเข้าวันที่ <D+1>` · locked `ปลดล็อกก่อน`.

- [ ] **Step 1: Write the failing tests** — no run → the start button, disabled with the reason when `pm` has no `sleeve` or no kept scan; **"start refused on a stale scan"** (`ctx().stale` true → `กด Refresh / Scan Signals ก่อน`, no PUT); two-tap start → confirmation listing holdings and an editable cash field → PUT of a doc with `run.d0` = the scan's latest date; `update` with new closes → one PUT adding the days; two-tap restart → PUT whose `past` gains the old run's `summaryOf` and whose `run` is a new start; `conflict` → no PUT and the settings line; GET without `data` → no PUT; **"locked card masks shares and baht"** (shares `XXX`, ฿ amounts as ฿ text for privacy.js, prices and % visible, start/restart/money buttons disabled); money in/out section is not inside `<details>`; no `title`/`aria-label` contains ฿; a redraw with the same model does not rewrite the card's `innerHTML`; an open money form keeps typed text across `update`.
- [ ] **Step 2: Run** `node scripts/system-daily-trading-vs-test.js` — Expected: FAIL.
- [ ] **Step 3: Implement**, the chart as inline SVG (two index lines from 100, you solid · system dashed, colours from the page's tokens, not red/green).
- [ ] **Step 4: Run** — Expected: PASS.

### Task 8: Wire the page, tags and versions

**Files:**
- Modify: `public/system-daily-trading-page.js` (`mount`: `<div id="sdtVs"></div>` after `#sdtTrForm`; `vsCtx()`; call `vs.update()` where `trades.drawCard()` is called, `vs.draw()` where `trades.draw()` is, `vs.refresh()` after a finished Refresh / Scan Signals; `stale` = `S.needsScan(kept scan, now)`), `public/system-daily-trading.html` (load `system-trading-port.js?v=20261219-sdtp-1` and `system-daily-trading-vs.js?v=20261219-sdtv-1` after the trades module, before the page), the six sdt tags → `20261219-r11-sdt-7` in every html that loads them (system-daily-trading, signals, home, decision-journal), `public/app-navigation.js` `SDT_SCRIPTS` versions, app-navigation `nav-47` in every html that loads it.
- Test: `scripts/system-daily-trading-page-test.js` (+ the tests that pin tags: `signals-page-test.js`, `home-sdt-card-test.js`, `decision-journal-view-test.js` — add `nav-46` to the old-tag lists as before)

**Interfaces:**
- Consumes: Task 7's `attach`.

- [ ] **Step 1: Write the failing tests** — the page mounts `#sdtVs` after `#sdtTrForm`; `vsCtx()` hands `pm` with `sleeve` only from this visit's read (a kept PM → `null`); the env without the vs module (`o.vs` off) keeps today's request counts; the html loads port → vs after trades and before the page; tags equal and ending `sdt-7`.
- [ ] **Step 2: Run** the page test — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run the whole suite** `bash "C:/Users/mtl87429/AppData/Local/Temp/claude/s/980628454849/scratchpad/run-all.sh"` — Expected: every file PASS (count = today's 95 + 3 new).

### Task 9: Real-data check, review, record

- [ ] **Step 1:** Local server on :4173; headless Chrome (profile with `prof-sdt` in its command line only) at 1280 and an iframe of 390: the card before a run, after a start (real PM, unlocked in a profile the user unlocks — never bypass the lock: screenshots of the locked state are enough if no unlocked session exists), after one advanced day.
- [ ] **Step 2:** Independent Opus reviewer over the whole change with the spec, this plan and the Review Focus; fix Critical / Important with a failing test first; suite green again.
- [ ] **Step 3:** Spec gets "After the independent review" and "Known limits"; memory `system-daily-trading.md` updated. No commit until "push git".
