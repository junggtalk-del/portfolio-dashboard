# Model 7C only — retire the three rules everywhere (2026-12-18)

## Intent

The user asked (Thai):

> "ยกเลิกกฎ ตามกฎที่คุณตั้งไว้ (EMA12/26 · SMA200 · ย่อ ≥20%) ให้ใช้ model7C แทนไปเลย ที่แจ้งเตือนที่หน้า home และทุกๆที่
> ต่อไปใช้ model7c เท่านั้น"

The three rules ("กฎ 1 EMA12/26 · กฎ 2 SMA200 · กฎ 3 ย่อ ≥20%") came from the Decision Journal (2026-10) and the
/home box "ต้องทำอะไรวันนี้" (2026-11). Model 7C (System Daily Trading, 2026-12-16) is now the user's only trading
system. One system means one set of alerts and one meaning of "ตามกฎ / แหกกฎ". Two systems that can disagree on the
same stock on the same day are what the user wants gone.

### The user's answers (2026-12-18)

1. The old answers from the /home box stored in the Journal are deleted, not kept as history: "ลบออกไปด้วยเลย
   เริ่มใหม่กับ model7C".
2. The Journal's "ดูว่ากฎบอกอะไร" check becomes a Model 7C check: option (ก).
3. The entries the user wrote in the Journal before this change are re-judged with Model 7C: option (1). The entries
   stay; their "ตามกฎ / แหกกฎ" verdict becomes what Model 7C said on that day.
4. Action Center was not raised by the user. Its own crossover signals are not "the rules you set", so it stays as it
   is (proposed to the user, not objected to).

## Today

- **/home: "ต้องทำอะไรวันนี้" box** (`public/home-action-engine.js`, `public/home-action-page.js`, `#haRoot`):
  - watches BTCUSD, ETHUSD and the red-flagged foreign stocks in Current Portfolio;
  - turns the three rules into events inside 3 days;
  - has "ทำแล้ว / ไม่ทำ" buttons that write entries (`source: "home-action"`) into the journal doc;
  - auto-records "ไม่ได้ตอบ" for events that expire;
  - stores the doc-level key `haLaunchedAt`;
  - shows a 7 / 30-day result summary.
- **/home: Model 7C card** (`public/home-sdt-card.js`, `#hsRoot`, round eight). It is already the first card of
  `#mcRoot`, above `#haRoot`.
- **Decision Journal** (`public/decision-journal-page.js`, `public/decision-journal-engine.js`):
  - the entry form has "ดูว่ากฎบอกอะไร". `DecisionJournal.evaluateRules(bars, { date, nowBangkok, symbol,
    conviction })` cuts the bars as of the decision (`asOfBars`: a bar counts only once its market closed, by
    Bangkok time) and judges the three rules;
  - the checkbox "ศึกษามาดี" (`conviction`) exists only for rule 3;
  - an entry freezes `rules` (the three-rule snapshot) and `verdict` (`verdictFor(kind, rules)` →
    `{ compliance: per-rule | against | unknown | n/a, supports, opposes, rulesSay, why }`);
  - the tiles and stats "ตามกฎ x / y" count `verdict.compliance`;
  - the card "ผลของการทำตามกฎ" is `HomeActionEngine.summary()` over the box's entries. `decision-journal.html` loads
    `home-action-engine.js` for it;
  - entries from the box are shown with their own chips (`isHomeAction`, `HA_RESPONSE_VIEW`).
- **The server validator** (`lib/journal-validation.js`) checks only `id` / `date` / `symbol` and the doc size. New
  shapes inside `rules` / `verdict` need no server change.
- **Model 7C engine** (`public/system-trading-engine.js`): `indicatorsOf(series)` →
  `{ date, close, bars, ema12, ema26, sma200, roc63, roc126, momentum, runs: { sell, reduce, entry } }`. The settings
  (watchlist, grades) come from `SystemTradingStore.loadConfig()`: this browser's own settings, else the computer's
  copy kept here, else Model 7C's 19 defaults.

## Goals

1. /home shows Model 7C alerts only: the "ต้องทำอะไรวันนี้" box is gone.
2. Every entry from the old box is deleted from the server's journal doc, and none can come back.
3. The Journal judges a new entry with Model 7C.
4. Every older entry the user wrote is re-judged with Model 7C, once, and stays frozen after that.
5. Nothing in the site still says "กฎ 1 / กฎ 2 / กฎ 3", "ย่อ ≥20%" or "ตามกฎที่คุณตั้งไว้ (EMA12/26 · SMA200 ·
   ย่อ ≥20%)".

## Non-goals

- Action Center, Accumulation Center, Scanner, Wave 3, AI Portfolio Manager and the Bitcoin pages keep their own
  indicators. Those are analysis, not the user's rules.
- No new alert for BTC / ETH. Model 7C does not watch them, so their alerts end (the user was told).
- No "ทำแล้ว / ไม่ทำ" answers for Model 7C alerts on /home. Recording a real trade already lives on
  /system-daily-trading (round seven).
- System Daily Trading, /signals and the /home Model 7C card do not change.

## Anti-goals (a failure even if it works)

- A stock whose Journal verdict disagrees with what Model 7C showed on that day.
- An old-box entry that reappears: from a draft kept in a browser, or from an old /home tab left open that still
  auto-records "ไม่ได้ตอบ".
- A re-judged verdict built from bars that were not known on the decision day (look-ahead).
- Losing the user's own notes, feelings, views, outcomes or trades while re-judging.
- Stats that mix old-rule verdicts and Model 7C verdicts.

## Constraints

- ES5, Thai copy, no ฿ in `title` / `aria-label`.
- No new `api/*.js`.
- The journal doc is written only by GET fresh → merge → PUT → GET to confirm, in the existing put chain
  (`decision-journal-page.js`). Never PUT over an answer without `data`, or over a doc this page has not seen.
- The journal doc limit is `MAX_DOC_BYTES` (900,000).
- localStorage is near its quota (memory: snapshot quota). Large backups go to IndexedDB (`BigCache`).
- The Privacy Lock and the app password stay as they are.
- Line endings stay as they are (`decision-journal-page.js` is LF).
- Version tags are bumped on every page that loads a changed file.
- Commit only on "push git".

## Approaches considered

**How the Journal judges with Model 7C**
- **A. Per stock, from its own closes (chosen).** The three conditions plus SELL / REDUCE as of the decision day,
  for that one stock. It is exact and point-in-time.
- B. Full portfolio scan as of the decision day (cash, bands, the queue). This needs what was held, and at what
  weight, on every past day. Nobody has that, so a guess would make verdicts the user cannot trust.
- C. "ตามกฎ" only when a live alert existed that day. Alerts are not kept historically, and the alert window
  (3 days) would turn a trade on day 4 into "แหกกฎ" even when the conditions still held.

**When the old entries are re-judged**
- **A. Once, on the Journal page, written back and frozen (chosen).** This matches the journal's contract that a
  verdict is frozen.
- B. Recomputed at every display. Verdicts would move when the watchlist changes or bars fail to load. That breaks
  the journal's frozen-verdict contract.

**Where the old-box entries are deleted**
- **A. The Journal page, on every open: live `home-action` entries become tombstones (chosen).** It is the same
  write path as every journal edit, and every open also catches any entry an old tab wrote later.
- B. A one-off script run against the server. That needs the production secrets on this machine, which is not
  allowed.

## Design

### §1 /home

- Remove `home-action-engine.js` and `home-action-page.js` from `home.html`, with the box's CSS if it has its own.
  `#haRoot` is no longer mounted.
- `home-sdt-card.js` keeps `#hsRoot` first in `#mcRoot`. Its comment and its "move above `#haRoot`" path must still
  work when `#haRoot` never appears.
- Delete `public/home-action-engine.js`, `public/home-action-page.js` and their tests
  (`scripts/home-action-engine-test.js`, `scripts/home-action-test.js`). The box's localStorage keys
  (`home_action_*`) and BigCache records (`home_rules_ohlc_v1:*`) on the user's browsers become orphans. My call:
  the Journal purge (§2) also removes the `home_action_*` keys of that browser. The BigCache records are left; they
  are small and expire with the cache cap.

### §2 Journal: delete the old box's entries

On every load of the journal doc, after it is known (doc state ok):

1. Find live entries with `source === "home-action"`.
2. If there are any, or the doc carries `haLaunchedAt`:
   - **First time only** on this browser: keep a backup of those entries, whole, in BigCache
     `dj_purge_home_action_v1` as `{ at, entries }`. My call: a safety net the user did not ask for. It stays on
     that browser only.
   - Turn each into a tombstone with `DecisionJournal.tombstone(item, nowIso)`. The content is stripped; `id` /
     `date` / `symbol` / stamps stay, so a draft or another tab holding the old entry loses the merge.
   - Drop `haLaunchedAt` from the doc. The page's keep-unknown-keys merge (`mergeKeep`) must not copy it back.
   - Write through the normal path (GET fresh → apply on the fresh copy → PUT → GET to confirm). On failure it
     simply runs again on the next load.
3. From then on, the page never shows or counts an entry with `source === "home-action"`, live or not.
   - It drops `HA_RESPONSE_VIEW` and the box chips.
   - The card "ผลของการทำตามกฎ" (`HomeActionEngine.summary`) is removed with its state (`haoShowAll`, the horizon
     switch).
   - `decision-journal.html` no longer loads `home-action-engine.js`.

Trades (`trades[]`, including round seven's `source: "sdt"` fills) are never touched.

### §3 Journal: the Model 7C check

**The engine.** A pure function, ES5, no DOM / fetch / storage / clock. Builder's call where it lives: in
`decision-journal-engine.js`, or a small new file loaded by the Journal page. It is fed by `DecisionJournal.asOfBars`
(unchanged: the journal's own "was this bar closed at the decision moment" rule) and
`SystemTrading.indicatorsOf`.

```
judge7C(bars, { date, nowBangkok, symbol, watchlist }) →
  { ok, blocked,                       // blocked as evaluateRules: bad-input · future · no-bars · stale
    model: "m7c", version: "m7c-1",
    inList, grade,                     // symbol in the watchlist (the settings' tickers) · its grade name or null
    asOfDate, close, sma200, ema12, ema26, roc63, bars,
    aboveSma, emaUp, rocUp,            // true / false / null (cannot be computed: fewer than 200 / 64 bars)
    state }                            // "entry" (all three) · "sell" (Close <= SMA 200) ·
                                       // "reduce" (EMA 12 <= EMA 26, Close > SMA 200) · "hold" (above SMA 200,
                                       // EMA up, ROC 63 <= 0) · "unjudged" (no SMA 200) · "outside" (not in list)
```

It uses the same tests as `indicatorsOf`, with the same comparisons (`<=` / `>`). A value that cannot be computed is
`null`, never 0.

**The verdict.** It keeps the existing shape, so stats, tiles and filters keep working:

| action | state | compliance | supports / opposes |
|---|---|---|---|
| buy | entry | per-rule | entry / — |
| buy | sell, reduce, hold | against | — / the failing conditions |
| sell | sell, reduce | per-rule | sell or reduce / — |
| sell | entry, hold | against | — / "ยังเป็นขาขึ้น" |
| buy / sell | unjudged | unknown | — |
| buy / sell | outside | outside (new value · not counted) | — |
| hold / other | any | n/a | — |

- `rulesSay`: entry → "buy" · sell / reduce → "sell" · otherwise "none".
- `why`: Thai, one phrase per condition. Example: "เหนือ SMA200 · EMA12 เหนือ EMA26 · ROC 63 วันเป็นบวก", or
  "หลุด SMA200 → SELL".
- A verdict from Model 7C carries `model: "m7c"`.

**The watchlist** (after the builder check — `loadConfig()` alone reads only this browser, and a verdict is frozen,
so the first browser to open the Journal would fix every entry's list membership for good):
- The Journal reads the copy on the server (`SystemTradingStore.readRemoteConfig()`, GET `?doc=sdt`) before it
  judges anything.
- The list used:
  - this browser's own settings (`sdtConfig_v2`) and the server copy hold the same list (`watchlistOf`: tickers +
    grades; holdings and weights do not matter here) → that list;
  - **they hold different lists → the list is unknown ("split")** (changed after the final review, 2026-12-18: the
    user's bug "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ" showed that "newer by `savedAt`" can be the stale
    set — settings saved before round eight are stamped 1, and a test browser writes the same copy). The form says
    "ค่าตั้งของเครื่องนี้ไม่ตรงกับชุดบนเซิร์ฟเวอร์ — เลือกชุดที่หน้า System Daily Trading"; the user picks on that page's
    two-sets card, and nothing is judged against either list meanwhile;
  - only one of them exists → that one.
- If the server has no copy and this browser has no own settings, the user never changed the list: Model 7C's 19
  defaults are the list.
- If the copy cannot be read (401, offline, an answer without `data`) and this browser has no own settings, the
  list is **unknown**:
  - nothing is frozen;
  - the form still shows the three conditions but saves with state "unjudged", reason "list-unknown" (my call: the
    user can still write the entry) — and that entry is judged on a later load once the list is known, as of when
    it was written (final review I1);
  - the re-judge (§4) waits for the next load.
- "The list" is today's list, for old entries too. The user chose to start over with Model 7C.
- Membership uses the store's ticker reading (`parseTicker`, the same one the Model 7C pages use), not the
  Journal's `canonicalSymbol`, so the two sides agree on symbols such as GOOGL / GOOG.
- The page loads `technical-indicators.js`, `system-trading-engine.js` and `system-trading-store.js`, at the same
  version tags as /system-daily-trading.
- BTC / ETH and stocks outside the list are "outside".

**The form.**
- "ดูว่ากฎบอกอะไร" shows Model 7C's three conditions (✓ / ✗ / ข้อมูลไม่พอ), the state and the grade.
- The checkbox "ศึกษามาดี" is removed.
- A new entry freezes `rules` = the judge7C result (without `ok` / `blocked`) and `verdict` = the table above.
- `action.conviction` is no longer written. Old entries keep theirs; it is ignored.

**The copy.** Every three-rule explanation ("วิธีคิด", rule chips, `RULE_LABEL` texts, the
"ตามกฎที่คุณตั้งไว้ …" line) becomes Model 7C's.
- Short form: "ตามกฎ Model 7C: ซื้อเมื่อเหนือ SMA200 + EMA12 เหนือ EMA26 + ROC 63 วันเป็นบวก · ขายเมื่อหลุด SMA200
  หรือ EMA12 ลงมาใต้ EMA26 (REDUCE 50%) · ไม่ใช่คำแนะนำการลงทุน".

### §4 Journal: re-judge the user's older entries

After the doc loads and §2 has run:

1. Entries to re-judge: live entries, `source` not "home-action", whose `rules.model !== "m7c"` — and entries saved
   while the list was unknown (`model "m7c"`, state "unjudged", reason "list-unknown"; final review I1). Only that
   reason: any other "unjudged" would come out the same every time and PUT on every load.
2. For each symbol — **outside the list too** (final review C1: its as-of bar and close are what the entry's
   +7/+30/+90 and คาดถูก are measured from) — fetch bars with the page's existing `fetchBars` (cache + in-flight dedupe), covering
   `date − HISTORY_DAYS`. "Now" for the cut = the entry's `createdAt` in Bangkok time, so the bars are exactly what
   could be known when it was written. A missing or bad `createdAt` → `date` 23:59 Bangkok.
3. Build the new `rules` / `verdict` with §3. Keep every other field. Bump `updatedAt`.
4. **First time only** on this browser: back up the entries as they were before (whole) in BigCache
   `dj_backup_before_m7c_v1`.
5. Write all re-judged entries in one round: GET fresh → replace only entries whose fresh copy still has
   `rules.model !== "m7c"` and the same `updatedAt` as the one judged (an edit made meanwhile wins and is judged next
   time) → PUT → GET to confirm.
6. A symbol whose bars cannot be fetched: its entries stay as they are, show the chip "ยังตัดสินใหม่ไม่ได้ — ดึงราคา
   ไม่ได้", and are left out of every stat until judged. Retried on the next load.
   - The same applies while the list is unknown (§3): chip "ยังตัดสินใหม่ไม่ได้ — อ่านรายชื่อ Model 7C ไม่ได้".
   - Bars that came back but cannot be judged are a different case: `stale` (the last bar is more than 7 days
     before the entry) or `no-bars`. Those gaps will not fill in later, so the entry is frozen as Model 7C with
     compliance "unknown", and why "ข้อมูลราคาไม่พอในวันนั้น". Retries are only for failed fetches and an unknown
     list.
   - **Except** when the entry has a price reference (old `asOfBar` / `close`) and the new rules would have none
     (the source has no bars that far back now · a short server cache during a Yahoo outage): the entry is not
     replaced — losing the reference would erase its outcomes on the server for good (final review C1). Chip
     "ยังตัดสินใหม่ไม่ได้ — ราคาที่ได้ไม่ถึงวันของบันทึก (ราคาอ้างอิงเดิมยังอยู่)", retried on the next load.
   - Two sets of settings (§3 "split"): chip "ยังตัดสินใหม่ไม่ได้ — ค่าตั้ง Model 7C สองชุดไม่ตรงกัน (เลือกที่หน้า
     System Daily Trading)".
7. Stats, tiles and filters count only entries whose verdict has `model: "m7c"`.
8. While the re-judge runs, a quiet line: "กำลังตัดสินบันทึกเก่าใหม่ด้วย Model 7C (n รายการ)". When done:
   "ตัดสินใหม่แล้ว n รายการ".

### §5 What disappears

- `home-action-engine.js`, `home-action-page.js` and their tests.
- `DecisionJournal.evaluateRules` / `verdictFor` for the three rules, and the rule constants that only they use
  (`DIP_PCT`, `TOUCH_BAND_PCT`, `TOUCH_LOOKBACK_BARS`, `RECLAIM_MAX_BARS_AGO`, `CONFIRM_BARS`, `RULES_VERSION
  "dj-rules-1"`). Builder's call whether to delete them or leave them unexported, as long as nothing on any page
  shows them.
- `asOfBars`, `outcomes`, stats and the merge stay.

## Tests

- **Engine:**
  - judge7C on synthetic closes (the fixtures of `scripts/signals-page-test.js`): entry / sell / reduce / hold /
    unjudged (< 200 bars) / outside;
  - `null`, never 0, for what cannot be computed;
  - the same answer as `SystemTrading.indicatorsOf` on the same cut;
  - no look-ahead: a bar after the decision moment changes nothing;
  - the verdict table row by row.
- **Purge:**
  - a doc with home-action entries and `haLaunchedAt` → one PUT with tombstones (content stripped), no
    `haLaunchedAt`;
  - other entries and trades byte-identical;
  - the backup is written once;
  - a later load with a resurrected live home-action entry tombstones it again;
  - a GET without `data` → no PUT.
- **Re-judge:**
  - old entries get `model: "m7c"` rules and verdicts; notes, feelings, view, outcomes and trades untouched;
  - an entry edited meanwhile is not overwritten;
  - a symbol without bars stays and is out of the stats;
  - the stats count only Model 7C verdicts;
  - "now" = `createdAt` (a later bar does not leak).
- **Form:** the check shows the three conditions; no "ศึกษามาดี"; a new entry freezes the Model 7C snapshot.
- **/home:** no `home-action-*` script; `#hsRoot` still first in `#mcRoot`.
- **Copy:** no "กฎ 1 / กฎ 2 / กฎ 3", "ย่อ ≥20%" or "EMA12/26 · SMA200 · ย่อ" in any page source.
- **The whole suite passes.**

## Calls I made (for the user to check)

1. The Journal judges each stock alone (no cash, no bands), because the past holdings are unknown.
2. "Now" for re-judging = when the entry was written.
3. The journal keeps its own "is the bar closed" rule (by market close, Bangkok time). Model 7C's own pages use
   00:00 UTC. For a US stock the two differ by two hours, only on the decision day.
4. Backups before deleting and before re-judging are kept in that browser's IndexedDB only.
5. Stocks outside the Model 7C list, BTC and ETH get "ไม่อยู่ในรายชื่อ Model 7C" and no verdict.
6. Action Center and the other analysis pages are not touched.
7. Old entries are judged against today's Model 7C list. A stock traded in October that is not in the list now
   counts as "outside".
8. ~~The list is the newer of this browser's own settings and the server copy.~~ (2026-12-18, after the final
   review) When this browser's list and the server copy's differ, the list is unknown until the user picks a set at
   System Daily Trading. When the list cannot be read, nothing is frozen and the re-judge waits for the next load;
   entries written meanwhile are judged once it is known.
9. An old entry whose prices exist but are too short or too old on that day is frozen as "unknown". Only a failed
   fetch, an unknown list, or a re-judge that would lose the entry's price reference, is retried.

## Left to the builder

- Where judge7C lives, the exact Thai phrases, chip styling (the existing tokens) and the order of loading.
- Whether the purge and the re-judge share one write round.
