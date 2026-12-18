# บันทึกว่าไม่ทำ — a signal the user chose not to act on (2026-12-18)

## Intent

The user asked, from a screenshot of the signal tiles on /system-daily-trading (Thai):

> "ให้เพิ่ม บันทึกว่าไม่ทำ ด้วย เผื่ออยากจะถือ หรือ อยากจะไม่ทำตามกฎ อะไรก็ว่ากันไป"

Each BUY / SELL / REDUCE 50% / top-up tile already has `บันทึกว่าทำแล้ว` (seventh round). Model 7C is the user's
only system, but the user keeps the last word: keep holding through a SELL, pass on a BUY, or break the rule on
purpose. That choice should be on record, with a reason, and the page should stop asking about it.

Two shapes were offered. The user chose **(ก)** — "ก. ลงมือเลย", and opted out of further questions:

- **(ก) chosen:** the tile steps aside into a small quiet list, with a way back; its alert leaves /home, the menu
  badge, the page banner and /signals until the signal changes. Recorded in the Decision Journal.
- (ข) record only: the tile stays and keeps alerting.

## What it does

- **The button.** Every signal tile gets `บันทึกว่าไม่ทำ` beside `บันทึกว่าทำแล้ว` (`.sdt-sig-acts`). It opens a
  short form in the trades card: the decision it means (SELL / REDUCE → `ถือต่อ`, top-up → `ไม่เติม`,
  BUY → `ไม่ซื้อ`), three reason chips, and an optional note.
  - Reasons — sell side (SELL / REDUCE): `อยากถือต่อ` · `รอดูอีกสักวันสองวัน` · `ไม่เชื่อสัญญาณนี้`; buy side
    (BUY / top-up): `ไม่มีเงิน / ใช้เงินที่อื่น` · `รอดูอีกสักวันสองวัน` · `ไม่เชื่อสัญญาณนี้`.
- **The record** is a Decision Journal entry (`entries[]` of `/api/portfolio?doc=journal`):
  - `source: "sdt"`, `symbol`, `date` (New York day), `signal: { kind, since, date, close }`;
  - `action.kind` — `hold` for SELL / REDUCE / top-up, `none` for BUY; `plan` = the reason · the note;
  - `view { direction: "unsure", horizonDays: 30 }`;
  - `rules` = `DecisionJournal.judge7C(...)` on the closes the page has kept, frozen at that moment;
  - `verdict` = `DecisionJournal.verdict7C(...)` → compliance not applicable, so the Journal's statistics do not move.
- **Which signal it covers:** the same ticker, the same kind, the same run. The same run = the same `since`, or (after
  the review, below) a run whose `since` is no later than the close the user saw when skipping (`signal.date`), read
  by a scan that has reached that close. When the signal ends and starts again later, that is a new signal and a new
  tile: a new run can only begin after the close the skip was made on.
- **What steps aside:** the tile, the page banner, the menu badge, the /home row and the /signals tile. What does
  not: the summary cards (`หลังทำตามสัญญาณวันนี้`), the counts, the board and the table — they still say what the
  rules say.
- **The quiet list** (`.sdt-sig-skipped`, under the tiles): `บันทึกว่าไม่ทำ N` · per signal the badge, the ticker,
  the decision, the reason, `บันทึก <date>`, `ยังไม่ถึงเซิร์ฟเวอร์` while waiting · `เอากลับมา` (two taps:
  `กดอีกครั้งเพื่อเอาการ์ดกลับมา`). Undo writes Journal tombstones for every entry that covers that signal.
- **/signals (phone)** shows one quiet line: `บันทึกว่าไม่ทำแล้ว (การ์ดหลบไปจนกว่าสัญญาณจะเปลี่ยน): SELL META ถือต่อ
  (…) — เอากลับมาได้ที่หน้าเต็ม`. Undo is only on the full page.
- **Decision Journal page** shows the entry with the `System Trading` chip and a red pill `ไม่ทำตามสัญญาณ SELL`
  (etc.). Deleting it there brings the tile back.

## How it is built

- **Saving** goes through the trades card's journal pipeline (seventh round): GET fresh → merge → keep unknown doc
  keys (`haLaunchedAt`) → item / size checks → PUT → GET to confirm. Fills and entries have separate queues
  (`sdtJournalPending_v1` / `sdtJournalSent_v1`, `sdtJournalPendingEntries_v1` / `sdtJournalSentEntries_v1`) and go
  up in one PUT. Offline or refused → the entry waits, the tile is already aside, the line says
  `ยังไม่ถึงเซิร์ฟเวอร์`.
- **The mirror** `localStorage.sdtSkips_v1` `{ v: 1, items: [{ id, ticker, kind, since, date, close, at, why,
  pending }] }` is what the other surfaces read. The page rebuilds it from the journal it read plus the entries
  still waiting; /signals refreshes it from the server on open and on return to the tab.
- **Alerts** (`sdtAlerts_v1`) are still stored as the rules produce them; every reader filters the skipped ones
  (`SystemTradingStore.isSkipped`, the page, /signals, /home card, `app-navigation.js` badge).
- **Cache tags:** `r9-sdt-7` (the five sdt scripts), trades `sdtt-2`, `signals-page` `sg-4`, `home-sdt-card.js`
  `hs-2`, `decision-journal-page` `dj-13`, `app-navigation` `nav-45`.

## Calls I made (the user opted out of questions)

1. A skip is a Journal entry, not a new kind of record — it shows up where the user already reviews decisions.
2. `rules` are frozen from the closes the page kept; a stale scan freezes as "not judged" rather than guessing.
3. Compliance is not applicable — choosing not to act is the user's call, not a broken rule to be counted.
4. One signal run = ticker + kind + since. A new run asks again.
5. The summary cards, counts, board and table keep showing what the rules say; only the prompts step aside.
6. The Privacy Lock does not close the skip form — it holds no money.
7. Several skips of the same signal (two tabs) show as one line; undo removes them all.
8. The reason is optional.
9. Undo is on the full page only; /signals just says it was skipped.

## After the independent review (2026-12-18)

An Opus reviewer read the whole change without my notes. Fixed, each with a test that failed first:

- **Critical — a skip of a long run stopped working the next day.** A scan holds ~289 bars (420 days); SMA 200 starts
  at bar 199, so a run longer than ~90 bars is cut there and its `since` moves on one day with every scan. Exact
  `since` matching then lost the skip: the tile came back, and skipping again added a journal entry a day. Now
  `SystemTradingStore.isSkipped` (via `skipCovers`) also takes "the run in force now was already in force on the close
  the user saw" — `x.since ≤ skip.date`, only when the scan's own latest close (`date` of a row, `last` of an alert) has
  reached `skip.date`. `app-navigation.js` keeps a copy (it loads on pages without the store). Three test fixtures that
  paired an old run's `since` with a December close (impossible data) were corrected.
- **Important — deleting a skip in Decision Journal left /home and the menu hiding the alert** until the next visit to
  System Daily Trading or /signals. The journal page now rebuilds `sdtSkips_v1` on every draw
  (`SystemTradingStore.keepSkipsOf(entries)` — the journal's entries + this browser's waiting queue), except before the
  journal is read or when it has no entries at all.
- Seen in the preview, not by the reviewer: the reason picked was marked only by a slightly lighter border — it now fills
  like the page's other pressed toggles (`✓ อยากถือต่อ`); and a side whose only signal was set aside said
  `ไม่มีสัญญาณขาย` while the summary and the table said SELL — it now says `ไม่มีสัญญาณขายที่ยังต้องตัดสินใจ — บันทึกว่าไม่ทำไว้ด้านล่าง`.

Calls on what the reviewer declined to judge: the red pill stays (the user's own words were "ไม่ทำตามกฎ", and red is the
journal's colour for not following the rules) · every skip keeps the journal's 30-day look-back (the point is to see
later where the price went).

Deferred (minor): an undo on a device whose clock is behind the one that made the skip can say it worked when it did
not · the page can write the shared list from a stale journal copy when its read failed · `refreshSkips` believes
`{ data: null }` after having seen entries · a 200-character note plus a reason is refused as too long · the red pill is
not found by the journal's search or its แหกกฎ filter · with the journal engine failed to load, เอากลับมา does nothing ·
a second full-page tab does not hear another tab's skip · a waiting undo is counted as "บันทึกว่าไม่ทำ" in the
not-on-the-server line · `sdtSkips_v1` is never trimmed.

## Share counts out of the signal tiles (2026-12-18)

The user, during this round: "ส่วนสัญญาณซื้อ / ขายวันนี้ ให้ตัด จำนวนหุ้นออกไป ไม่ต้องแสดง". The tiles name the weight and
the baht only (`sigTradeOf`): `ซื้อ 15% ≈ ฿1,500` · `ขายออก 11.25% ≈ ฿1,125 → เหลือ 7.5%` · the REDUCE note "ถ้าถือเต็ม…
คือขายออก 7.5% ≈ ฿750". The line under the tiles stops at `จำนวนเงิน (฿) = … × น้ำหนัก`. Kept (not asked): the share
count in the table's REDUCE / top-up notes, with the USD/THB line under the table, and in the trades form (the quantity
it fills in). The Est. Shares column went on 2026-12-17.

## Known limits

- /home says `ไม่มีสัญญาณใหม่ใน 3 วันทำการ` when every alert in the window was skipped.
- A skip made in another tab reaches this page's tiles at its next journal read (open, save, or retry).
- A skipped run still in force ~90 trading days (about 4 months) after the skip comes back: by then the scan window's
  first judged bar is later than the close the skip was made on, so the run can no longer be shown to be the one skipped.
  The tile asks again (another บันทึกว่าไม่ทำ covers it for the next ~4 months). The rule errs this way on purpose: a
  card shown again, never a live signal hidden — a different run always begins after the skip's close, and a scan that
  has not reached that close matches on the same first day only.

## Tests

- `scripts/system-daily-trading-page-test.js` — section "2026-12-18: บันทึกว่าไม่ทำ": the button, the form, save
  (entry shape, rules, verdict), offline → waiting → sent, the quiet list, undo (two taps, tombstones), every signal
  skipped, the menu told once.
- `scripts/system-trading-store-test.js` — `isSkipped`, `skipsOf`, `readSkips`, `writeSkips` (nothing written
  when nothing was ever kept), `refreshSkips`.
- `scripts/signals-page-test.js` — the journal route, the quiet line, hidden tiles, undo seen on return to the tab.
- `scripts/home-sdt-card-test.js` · `scripts/data-snapshot-persist-test.js` — the /home row and the menu badge
  follow the mirror.
- `scripts/decision-journal-view-test.js` — the chip and the red pill; the cache tags.
