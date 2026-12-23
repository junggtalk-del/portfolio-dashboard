# /model7c — ROC order, lights by kind, track record (2026-12-23)

Short design, agreed in chat on 2026-12-23. The user approved the mockup, added QQQ as a third line, and said
"ลงมือได้เลย". It builds on docs/superpowers/specs/2026-12-21-public-7c-signals-design.md.

## Why

The page is public, so anyone with the link can see it. The owner wants visitors to see two things:
- which signals are the most interesting today;
- what following Model 7C in and out would have earned.

The track record should show plainly, including where the system did worse than holding.

## What the user decided

1. **ROC order.** Signals are sorted by ROC 63 inside each group:
   - ซื้อ / เติมกลับ: highest first.
   - ลด 50% and ขาย: lowest first.

   Each card shows its ROC 63.
2. **Lights by kind.** There are still three lights and only today's is lit. Each kind has its own colour, deep on day 1 and lightest on day 3:
   - ซื้อ / เติมกลับ: green.
   - ลด 50%: orange.
   - ขาย: red.
3. **Track record.** A button below today's signals opens the "ผลตอบแทนถ้าเข้า-ออกตามระบบ" box.
   - Periods: 1 เดือน · 3 เดือน · 6 เดือน · 1 ปี · ตั้งแต่ 22 ธ.ค. The last one grows every day.
   - The box opens on 1 ปี.
   - It shows three lines and three numbers:
     - ทำตามระบบ;
     - ถือเฉย ๆ, meaning the same stocks with equal money in each;
     - QQQ ซื้อแล้วถือ (the user's addition).
   - It also shows each line's deepest fall, the number of trades, and how many stocks the system holds now.
4. **Where it is computed.** Approach ก: the server computes it inside the existing `GET /api/ohlc?mode=7c` answer.
   - Everyone sees the same numbers, and they match the signals on the page.
   - Switching period needs no new request.
   - No new api file.

## How the track record is counted (my calls, shown to the user in the mockup)

- **Money.** Each stock gets one equal slot.
- **What each signal does inside its slot:**
  - ซื้อ / เติมกลับ = put all of the slot's cash in;
  - ลด 50% = sell half the shares;
  - ขาย = sell everything.
- **Execution.** A trade fills at the close of the next bar after the signal and pays 0.3% of its size. Idle cash earns nothing.
- **Same walk as the signals.** The signals come from the same walk (`walk` + the 7C zones, one shared `zonesOf`), so the record and the signals can never disagree.
- **Window start.** A window starts at the last close on or before its start date. The system's holdings that day carry in, priced at that close, with no entry fee.
- **Which stocks count in a window.** Only stocks with a close on or before the start date. A stock with no closes yet is left out of that window, and `n` says how many counted.
  A stock with no 7C zone yet (fewer than 200 closes, listed as "ข้อมูลยังไม่ถึง 200 วัน") is left out of both lines and of `of`. The system can't trade it, so counting it would add idle cash to the system line and its price moves to the hold line only. (Ruling after the final review; it is what the code did.)
- **The three lines:**
  - system = the average of each slot's value ÷ its value at the start;
  - hold = the average of close ÷ start close;
  - QQQ = QQQ close ÷ QQQ start close.
- **Start dates.** Each period starts the same day N calendar months before the page's close date. A day missing from a short month falls back to that month's last day.
- **Live period.** It starts at the close of 2026-12-22. Until there is a later close, it says that counting starts there.
- **Caveats on the page:**
  - The record is computed with today's stock list, so it tends to look better than what really happened.
  - Past results don't guarantee the future.

## Answer shape (`version` p7c-2)

`signals[]` gains `roc`, a number in %, or null with fewer than 64 closes. The answer gains `track`:
```
track: { fee: 0.003, live: "2026-12-22", held, of,
  periods: [{ key: "1m"|"3m"|"6m"|"1y"|"live", from, to, n, sys, hold, qqq, ddSys, ddHold, ddQqq, trades,
              curve: [[date, sys, hold, qqq]] }] }
```
- Ratios and returns are rounded to 4 decimals. That rounding is for display only, since the sort happens on the server with raw values.
- `qqq` is null when QQQ could not be fetched. That answer counts as partial: it is cached for 60 s and not memoised.
- `track` is null when no stock has closes.

## Not changing

- The 7C rules.
- The day count (eventBars).
- The `?mode=7c`-only address.
- The 15-minute CDN cache, the 5-minute memo, and 503/502/400/405.
- No money, holdings, weights or ฿ in the answer.

## Build steps (TDD, each test seen failing first)

1. `lib/public-7c-signals.js`, tested in `scripts/public-7c-signals-test.js`:
   - `zonesOf`, `simulate`, `monthsBefore`, `trackRecord`;
   - `roc` and the ROC order in `compute`;
   - the handler fetches QQQ and passes it in;
   - VERSION p7c-2.
2. `public/model7c.js` / `.css` / `.html`, tested in `scripts/model7c-page-test.js`:
   - the ROC pill and group notes;
   - the lights coloured by kind, plus the legend;
   - the track box: button, chips, numbers, 3-line SVG, facts, caveats, and a view state that survives a redraw;
   - VERSION m7-2 and the `?v=` tags.
3. Full suite, then a final review by an independent Opus reviewer.

## After the final review

Fixed (each with a test seen failing first):
- The chart's top and bottom labels named the padded edge of the plot, e.g. −21% where no line went below −15.8%. They now name the highest and lowest point any line reached, level with that point, as whole percents. A label whose text would touch the 0% label is dropped.
- The legend's sentence was in a no-wrap span about 319px wide, so a 320px phone scrolled sideways. It now has its own line that wraps.

Deferred (minor):
- Clicking the track button or a period redraws the page, so an open `<details>` (อีก N ตัว…, กติกา) closes.
- A QQQ series that stops before the page's close date isn't flagged. Its line freezes and the answer still gets the full cache. This needs Yahoo to lag on QQQ alone. A check that QQQ's last date equals `asOf` would close it.
- "ตั้งแต่ 22 ธ.ค." is recomputed from the rolling 800-day fetch. Around 2029 the start date falls out of that window and the period disappears.
