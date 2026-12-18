# Model 7C only — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Retire the three rules (EMA12/26 · SMA200 · ย่อ ≥20%) everywhere: /home loses the "ต้องทำอะไรวันนี้" box, the
Journal deletes the box's entries, judges new entries with Model 7C and re-judges the user's older entries once.

**Architecture:** `judge7C` / `verdict7C` replace `evaluateRules` / `verdictFor` in `decision-journal-engine.js` (pure;
reuses `asOfBars` + `SystemTrading.indicatorsOf` + `SystemTradingStore.parseTicker`, resolved lazily like
`indicators()`). The Journal page gets one strict "automatic write" path (GET fresh → build on the fresh copy → PUT →
GET confirm) used by the purge and the re-judge. /home drops the box's scripts, CSS and files.

**Tech Stack:** ES5 browser scripts, Node VM test harnesses (`scripts/*-test.js`), no build step.

**Spec:** `docs/superpowers/specs/2026-12-18-model7c-only-design.md`

## Global Constraints

- ES5 only · Thai copy · no ฿ in `title` / `aria-label`.
- No new `api/*.js`. No change to `lib/journal-validation.js`.
- Journal writes: put chain only; GET fresh → build/merge → PUT → (auto writes) GET to confirm. Never PUT when the GET
  answer has no `data` key, is malformed, or is `data: null` after this page saw a non-empty doc.
- `MAX_DOC_BYTES` 900000 checked before every PUT.
- Backups go to BigCache (`dj_purge_home_action_v1`, `dj_backup_before_m7c_v1`), written once per browser.
- Line endings: `decision-journal-page.js`, `decision-journal-engine.js`, sdt files LF; check each file before writing.
- Bump `?v=` of every changed file on every page that loads it. Model 7C scripts load at the sdt tags (`20261217-r8-sdt-7`).
- Write scripts with the Write tool only. No commit until the user says "push git".
- Model 7C tests (same comparisons as `indicatorsOf`): sell `close <= SMA200` · reduce `EMA12 <= EMA26 && close > SMA200` ·
  entry `EMA12 > EMA26 && close > SMA200 && close/close[-63] > 1`. Values that cannot be computed are `null`, never 0.

## Review Focus

1. A purge whose GET answers `{}` (no `data`) or `data: null` after the page had entries → no PUT, retried next load.
2. Entry with `createdAt` missing / garbage → "now" = `date` 23:59 Bangkok, never the machine clock (no look-ahead).
3. Old entries on `GOOGL` → `parseTicker` maps to `GOOG` → in the default list (grade B), not "outside".
4. A user save racing the re-judge: put chain serialises; the re-judge replaces only entries whose fresh `updatedAt`
   equals the judged base, so the user's newer copy is never overwritten.
5. A home-action entry that comes back live (old /home tab) after the purge → never shown/counted, tombstoned again.

Each has a test in the owning task (T3: 1, 5 · T4: 2, 3, 4).

---

### Task 1: Engine — `judge7C` + `verdict7C`, three rules removed

**Files:**
- Modify: `public/decision-journal-engine.js` (replace `evaluateRules`/`verdictFor` and their helpers/constants)
- Test: `scripts/decision-journal-test.js` (drop the three-rule sections Task 3 rules part, Task 4, 7b-B.1, 7b-bands
  touch parts; keep as-of, outcomes, fifo, stats, merge; add section "M7C")

**Interfaces — Produces:**
- `DecisionJournal.judge7C(bars, { date, nowBangkok, symbol, watchlist }) → result`
  - `watchlist`: `[{ ticker, grade }]` (tickers already `parseTicker`-clean) · `null` = list unknown.
  - `result = { ok, blocked, model: "m7c", version: "m7c-1", reason, inList, grade, asOfDate, close, sma200, ema12, ema26,
    roc63, bars, aboveSma, emaUp, rocUp, state, partialBarDropped }`
  - `blocked`: `bad-input` · `future` · `no-bars` · `stale` · `no-engine` (SystemTrading or the store missing) · `null`.
  - `state` precedence: blocked bad-input/future/no-engine → `unjudged` · `inList === false` → `outside` · list null →
    `unjudged` (reason `list-unknown`) · blocked no-bars/stale → `unjudged` (reason = blocked) · `sma200 === null` →
    `unjudged` (reason `short`) · `runs.sell` → `sell` · `runs.reduce` → `reduce` · `runs.entry` → `entry` · else `hold`.
  - `ok` = `blocked === null`. Values from `SystemTrading.indicatorsOf(cut.bars → [[date, close]])`.
- `DecisionJournal.verdict7C(kind, rules) → { model: "m7c", compliance, supports, opposes, rulesSay, why }` per the spec
  table. Condition ids: `"sma"`, `"ema"`, `"roc"`; state ids `"entry"`, `"sell"`, `"reduce"`; sell-against opposes
  `["uptrend"]`. `rulesSay`: entry → buy · sell/reduce → sell · else none.
- `why` (Thai, exact): entry `"เหนือ SMA200 · EMA12 เหนือ EMA26 · ROC 63 วันเป็นบวก → ENTRY"` · sell `"หลุด SMA200 → SELL"` ·
  reduce `"เหนือ SMA200 · EMA12 ไม่เหนือ EMA26 → REDUCE 50%"` · hold `"เหนือ SMA200 · EMA12 เหนือ EMA26 · ROC 63 วันไม่เป็นบวก
  → HOLD"` · sell-against appends `" · ยังเป็นขาขึ้น"` · outside `"ไม่อยู่ในรายชื่อ Model 7C"` · unjudged by reason:
  no-bars/stale `"ข้อมูลราคาไม่พอในวันนั้น"` · short `"ราคาย้อนหลังไม่ถึง 200 วัน คิด SMA200 ไม่ได้"` · list-unknown
  `"อ่านรายชื่อ Model 7C ไม่ได้"`.
- Constants exported: `M7C_MODEL "m7c"`, `M7C_VERSION "m7c-1"`. Removed from exports: `evaluateRules`, `verdictFor`,
  `RULES_VERSION`, `DIP_PCT`, `TOUCH_BAND_PCT`, `TOUCH_LOOKBACK_BARS`, `RECLAIM_MAX_BARS_AGO`, `CONFIRM_BARS`,
  `HIGH1Y_BARS`, `MIN_EMA_BARS` (keep `MIN_SMA_BARS`, `MAX_STALE_DAYS`).

- [ ] **Step 1: Write failing tests (section "M7C")** — fixtures: 260 weekday bars ending 2026-10-23 (Fri), symbol NVDA,
  now `2026-10-24T12:00`, watchlist = `SystemTrading.WATCHLIST`:
  - rising (`100 → +0.5/bar`) → `state "entry"`, `aboveSma/emaUp/rocUp true`, `grade "C"`, `inList true`.
  - flat 252×100 then a drop to 90 → `state "sell"`; flat 252×100 then 8 falling closes still > SMA → `"reduce"`;
    a slow rise then flat last 70 bars (ROC 63 = 0) above SMA with EMA up → `"hold"` (build the hold fixture so
    `indicatorsOf` agrees — assert `runs.entry === null && runs.sell === null && runs.reduce === null`).
  - 150 bars → `state "unjudged"`, `reason "short"`, `sma200 === null`, `roc63` a number, never 0 for missing.
  - `symbol "PTT.BK"` → `"outside"`, `inList false`; `"GOOGL"` with default list → `inList true`, `grade "B"`.
  - `watchlist: null` → `"unjudged"`, `reason "list-unknown"`, `inList null`.
  - Same values as `SystemTrading.indicatorsOf` on the cut (ema12/ema26/sma200/roc63/close equal exactly).
  - No look-ahead: adding a bar dated 2026-10-26 (after `date` 2026-10-23) or a bar not closed at `nowBangkok`
    changes nothing (`JSON.stringify` equal).
  - `date` > today → `blocked "future"`; bad now → `"bad-input"`; `[]` → `"no-bars"`; last bar 10 days before date →
    `"stale"` with `state "unjudged"`.
  - verdict7C table: buy/entry per-rule supports `["sma","ema","roc"]`; buy/sell-state against opposes includes `"sma"`;
    buy/hold against opposes `["roc"]`; sell/sell per-rule `["sell"]`; sell/reduce per-rule `["reduce"]`; sell/entry
    against opposes `["uptrend"]` and why ends `"ยังเป็นขาขึ้น"`; any/unjudged `"unknown"`; buy/outside `"outside"`;
    hold/entry `"n/a"` with rulesSay `"buy"`; every verdict `model "m7c"`.
  - Exports: `evaluateRules === undefined`, `verdictFor === undefined`, `RULES_VERSION === undefined`.
- [ ] **Step 2: Run** `node scripts/decision-journal-test.js` — Expected: FAIL on the M7C section (judge7C not a function).
- [ ] **Step 3: Implement** in `decision-journal-engine.js`; lazy `m7cEngine()` / `m7cTicker()` resolvers (window first,
  then `require("./system-trading-engine.js")` / `require("./system-trading-store.js")`). Delete the three-rule code
  and its tests in the same step.
- [ ] **Step 4: Run** `node scripts/decision-journal-test.js` — Expected: `0 failed`.

### Task 2: Journal form judges with Model 7C

**Files:**
- Modify: `public/decision-journal-page.js` (form, panel, verdict box, chips, "วิธีคิด", tiles sub-text)
- Modify: `public/decision-journal.html` (load `technical-indicators.js`, `system-trading-engine.js?v=20261217-r8-sdt-7`,
  `system-trading-store.js?v=20261217-r8-sdt-7` before the engine; bump engine/page tags to `20261218-dj-11`)
- Test: `scripts/decision-journal-view-test.js` (fixture entries become Model 7C-shaped; harness answers
  `GET /api/portfolio?doc=sdt` with `{ data: null }` by default)

**Interfaces — Consumes:** Task 1 `judge7C`, `verdict7C`. **Produces (page-internal):**
- `state.m7c = { status: "loading" | "ok" | "unknown", watchlist: [{ticker, grade}] | null, source: "own" | "remote" | "default" | null }`
- `m7cLoad() → Promise` — `SystemTradingStore.readRemoteConfig()`; own = `localStorage[S.KEYS.config]` (else
  `configV1`) cleaned by `S.cleanConfig`, legacy without `savedAt` → 1. ok → newer of own/remote by `savedAt` (tie → own) ·
  none → own or `S.cleanConfig(null)` (defaults) · error → own or unknown. watchlist = `S.watchlistOf(cfg)`.
- `rulesFor(p)` → `judge7C(p.bars, { date, nowBangkok: p.now, symbol, watchlist })` + `staleSource`.

- [ ] **Step 1: Failing tests** (new section "M7C form"): preview of NVDA (fixture bars) shows the three conditions
  (text `เหนือ SMA200`, `EMA12 เหนือ EMA26`, `ROC 63 วัน`), state `ENTRY`, `เกรด C`; no element `djConviction`, no text
  `ศึกษามาดี`; saving a buy freezes `rules.model === "m7c"`, `rules.state`, `verdict.model === "m7c"`, `verdict.compliance
  "per-rule"`, no `action.conviction` key; PTT.BK preview says `ไม่อยู่ในรายชื่อ Model 7C`; with `?doc=sdt` → HTTP 500
  and no own settings, the preview warns `อ่านรายชื่อ Model 7C ไม่ได้` and the saved entry has `rules.state "unjudged"`,
  `verdict.compliance "unknown"`.
- [ ] **Step 2: Run** `node scripts/decision-journal-view-test.js` — Expected: the new section fails.
- [ ] **Step 3: Implement** the form/panel/verdict/method copy (Model 7C short form from spec §3), remove
  `conviction` from form state/fields/`FORM_FIELD_IDS`, `VERDICT_VIEW` gains `outside` ("นอกรายชื่อ Model 7C"),
  `COMPLIANCE_KEYS` = per-rule · against · unknown · outside · n/a. Update older sections that pinned three-rule text.
- [ ] **Step 4: Run** the view test — Expected: `0 failed`.

### Task 3: Purge the old box's entries; the page forgets `home-action`

**Files:**
- Modify: `public/decision-journal-page.js` (remove `launchOf`/`withLaunch` — `mergeKeep` = `mergeDocs`; remove
  `HA_*`, `haChipHtml`, `haRowSubHtml`, `actionKindOf` → stored kind, the HAO card + `haoShowAll` + `djHaOut` slots;
  add `userEntries`, `autoWrite`, `purgeBuild`, `runPurge`)
- Modify: `public/decision-journal.html` (drop `home-action-engine.js`)
- Test: `scripts/decision-journal-view-test.js` (section "Purge"; delete the dj-6/dj-7 home-action sections and the
  haLaunchedAt-survives tests, replaced by the purge ones)

**Interfaces — Produces:**
- `userEntries(doc) → entries` — `liveEntries` minus `source === "home-action"`; every display/count path uses it.
- `autoWrite(label, build) → Promise<{ ok, n, reason }>` — chained on `putChain`; `build(serverDoc) → { doc, changed } | null`.
  Refuses (no PUT) when the GET fails, has no `data` key, is malformed, or is `data: null` while `state.seenEntries`.
  Bytes check → PUT `{ data: doc }` → GET → `covers(confirmed, { entries: changed })`; success → `state.doc =
  mergeDocs(confirmed, state.doc)`.
- `purgeBuild(nowIso)(server)` — copy of `server`; live home-action entries → `D.tombstone(e, nowIso)`; `haLaunchedAt`
  deleted; `updatedAt = nowIso`; null when nothing to do.
- `runPurge() → Promise` — removes this browser's `home_action_*` localStorage keys; when there is work, BigCache
  `dj_purge_home_action_v1` `{ at, entries }` if absent, then `autoWrite`.

- [ ] **Step 1: Failing tests:** doc with 2 home-action entries + `haLaunchedAt` + 1 user entry + trades → exactly one
  purge PUT; both entries are tombstones (only `id,date,symbol,createdAt,updatedAt,deletedAt`); no `haLaunchedAt`; the
  user entry and `trades` `JSON.stringify`-identical; a confirm GET follows; BigCache key written once (second load with
  a resurrected live home-action entry → tombstoned again, backup not rewritten); GET `{}` → no PUT; GET `{data:null}`
  after a non-empty load → no PUT; log/tiles/stats never show `จากกล่อง Action`; `home_action_x` localStorage key gone;
  html has no `home-action-engine.js`.
- [ ] **Step 2: Run** the view test — Expected: purge section fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the view test and `node scripts/decision-journal-glass-test.js` — Expected: `0 failed` (glass
  fixture drops `haLaunchedAt`).

### Task 4: Re-judge the user's older entries once

**Files:**
- Modify: `public/decision-journal-page.js` (`rejudgeTargets`, `runRejudge`, `statEntries`, pending chips, progress line)
- Test: `scripts/decision-journal-view-test.js` (section "Re-judge")

**Interfaces — Consumes:** `judge7C`, `verdict7C`, `autoWrite`, `fetchBars`, `state.m7c`. **Produces:**
- `bangkokOf(iso) → "YYYY-MM-DDTHH:mm" | null` (UTC+7 from `Date.parse`; invalid → null).
- `state.rejudge = { status: "idle" | "running" | "done" | "waiting", n, done, failed: { SYMBOL: "fetch" | "list" } }`.
- `rejudgeTargets(doc)` — `userEntries` with `obj(e.rules).model !== "m7c"`.
- `runRejudge() → Promise` — list unknown → every target "list", no fetch. Outside symbols judged with `[]` (no fetch).
  Others: `fetchBars(sym, ymdAdd(minDate, -HISTORY_DAYS))` per symbol; failed → "fetch". Judged entries →
  `{ id, base: updatedAt, rules, verdict }`; BigCache `dj_backup_before_m7c_v1` (targets, whole) if absent; one
  `autoWrite` whose build replaces an entry only when the fresh copy is live, `updatedAt === base` and
  `rules.model !== "m7c"` (new `updatedAt = nowIso`, every other field from the fresh copy).
- `statEntries()` = `userEntries` with `verdict.model === "m7c"` — tiles, stats, compliance filter use it.

- [ ] **Step 1: Failing tests:** two old dj-rules-1 entries (NVDA buy, PTT.BK sell) → one re-judge PUT: NVDA gets
  `rules.model "m7c"` + `verdict.model "m7c"`; PTT.BK `state "outside"`; context/view/action/review/label untouched and
  trades identical; `createdAt` before the last bar's close → that bar not used (`asOfDate` earlier); bad `createdAt` →
  `date` 23:59; GOOGL entry → `inList true`; NVDA bars fetch fails → NVDA entry unchanged, chip `ยังตัดสินใหม่ไม่ได้ —
  ดึงราคาไม่ได้`, not in tiles; `?doc=sdt` 500 + no own settings → no PUT, chip `อ่านรายชื่อ Model 7C ไม่ได้`; an entry
  edited on the server between judge and PUT (fresh `updatedAt` differs) is not overwritten; progress text
  `กำลังตัดสินบันทึกเก่าใหม่ด้วย Model 7C (2 รายการ)` then `ตัดสินใหม่แล้ว 2 รายการ`; backup written once; tiles count
  only m7c verdicts.
- [ ] **Step 2: Run** the view test — Expected: re-judge section fails.
- [ ] **Step 3: Implement**; load order: `load()` → drafts → `runPurge()` → `m7cLoad()` → `runRejudge()` →
  `loadOutcomes()`.
- [ ] **Step 4: Run** the view test — Expected: `0 failed`.

### Task 5: /home without the box

**Files:**
- Modify: `public/home.html` (remove `home-action-engine.js`, `home-action-page.js`, and `decision-journal-engine.js`
  if nothing else on /home uses it; bump `home-sdt-card.js` only if changed)
- Modify: `public/home-sdt-card.js` (comment only — no `#haRoot`), `public/mission-control-v2.css` (delete the
  `.ha-*` block; bump its tag where loaded)
- Delete: `public/home-action-engine.js`, `public/home-action-page.js`, `scripts/home-action-engine-test.js`,
  `scripts/home-action-test.js`
- Modify tests: `scripts/home-sdt-card-test.js`, `scripts/home-glass-test.js`, `scripts/big-cache-test.js`,
  `scripts/big-cache-consumers-test.js` comment, run-all list in scratchpad

- [ ] **Step 1: Failing tests:** home.html has no `home-action-` script; `#hsRoot` is first child of `#mcRoot` with no
  `#haRoot`; mission-control-v2.css has no `.ha-` selector.
- [ ] **Step 2: Run** `node scripts/home-sdt-card-test.js && node scripts/home-glass-test.js` — Expected: fail.
- [ ] **Step 3: Implement + delete files.**
- [ ] **Step 4: Run** both — Expected: `0 failed`.

### Task 6: Copy sweep, versions, whole suite

**Files:**
- Test: new checks in `scripts/decision-journal-view-test.js` (section "Copy"): no `กฎ 1`, `กฎ 2`, `กฎ 3`, `ย่อ ≥`,
  `EMA12/26 · SMA200`, `ศึกษามาดี`, `กฎ 3 ข้อ` in any `public/*.html|js` page source (engine comments included).
- Modify: `public/system-daily-trading.html` (engine tag → `20261218-dj-11`), pinned version tests.

- [ ] **Step 1:** Add the copy test, run — Expected: fails where old text remains.
- [ ] **Step 2:** Remove remaining text; bump tags.
- [ ] **Step 3:** Run the whole suite (`run-all.sh` in the scratchpad) — Expected: every file `0 failed`.
- [ ] **Step 4:** Visual check (headless Chrome against a fake server), then the final Opus review.
