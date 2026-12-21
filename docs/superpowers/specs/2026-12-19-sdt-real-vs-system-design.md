# System Daily Trading — the real portfolio vs the system's own portfolio (2026-12-19)

Part of System Daily Trading (`/system-daily-trading`, Model 7C). Main spec:
`docs/superpowers/specs/2026-12-16-system-daily-trading-design.md` (rules, rounds one to eight). Crypto
(`2026-12-18-sdt-crypto-signals-design.md`) is not part of this.

## The user's words

> อยากเห็นผลตอบแทนตั้งแต่เริ่ม port ณ.วันนี้ ที่มีการลงทุนจริงๆ ดูได้จาก หุ้นที่ฉันบันทึก
> แล้วก็ให้มีเทียบผลตอนแทนจากระบบ ที่ให้ระบบรันเอง ตามเงื่อนไข ตาม model ที่ใส่ไว้ ซึ่งให้บันทึก ให้ชัดเจนเลย ว่า ซื้ออะไร
> เท่าไหร่ ขายอะไรเท่าไหร่ แล้วสรุปผลตตอบแทน สรุปผล port
> ให้เห็นภาพคือ เทียบ port ที่ฉันได้คำแนะนำ แล้วฉัน action เอง กับ port ที่ ระบบ บันทึกตามระบบเลย

**Why:** to see whether acting on the signals in their own way (their timing, their sizes, the signals they skip) does
better or worse than following the system to the letter.

## What the user decided (2026-12-19)

1. **Both portfolios start from the portfolio they hold now** — the same stocks, share counts and cash, the same day.
   ("ให้เริ่มด้วย port ที่ฉันมีอยู่นี่แหละ เริ่มจากแบบนี้ทั้ง port จริงๆ แล้ว port จำลองตามระบบ")
2. **The system's portfolio acts on its own** — every SELL / REDUCE / BUY / top-up the rules give, recorded: what,
   how many, at what price. ("ส่วนของ port ตามระบบ ก็ทำการ Action ตามระบบไปเลย")
3. **Approach 1: a permanent book.** The system's trades are written down day by day and never rewritten; a settings
   change applies from the day it is made, not backwards.
4. **The system trades at the close of the trading day after its signal** — the earliest anyone can act on a signal
   known only after the close (07:00 in Bangkok). The comparison measures decisions, not the overnight gap.
5. **The real portfolio follows AI Portfolio Manager's data** — what PM holds is what the user holds; the recorded
   fills of round seven are not needed for it. ("พอร์ตจริง ก็เปลี่ยนตาม ข้อมูลหน้า AI Portfolio manager ได้เลย")
6. **The system pays 0.3% a trade** for fees and slippage together. ("การเทรดของระบบให้หักค่าธรรมเนียมกับ slippage 0.3
   ต่อไม้") — 0.3% of each trade's value, on buys and sells alike, confirmed by the user: "0.3% คือ ค่าธรรมเนียมการซื้อขาย
   กับ slippage ที่เวลาเอาไปคิดต้นทุนซื้อหรือขายใน port ที่ซื้อตามระบบ model7C จะได้แฟร์ กับ port ที่ฉันเทรดจริง" — the
   system bears a cost like the real portfolio's, so the comparison is fair.
7. **A clear place to record money added or taken out** — "ระหว่างทางมีเติมเงินเพิ่มหรือถอนออกแน่นอน". Applied to both.
8. **No SGOV for the system — cash only.** ("ไม่มีซื้อ SGOV เป็นเงินสดเท่านั้น")

These replace the Phase 2 defaults agreed in round seven ("start at the first system fill · all cash · the current
settings throughout · compare % in USD").

## Goals

- One card that answers at a glance: **since the start, how has my portfolio done, how has the system's done, which is
  ahead** — a picture first (two lines from the same start), the verdict in a word, the numbers under it.
- **The system's book**: every trade — date, stock, buy / sell, shares, price, baht, cost, why (SELL · REDUCE 50% ·
  BUY · เติมกลับ · เงินออก) — and beside each, whether the user's portfolio moved the same way.
- **What the user did**, read from PM: the share changes between one recorded day and the next.
- What each portfolio holds today, side by side.
- **Money in / out** recorded in plain sight and applied to both portfolios — never counted as profit.

## Non-goals

- No change to the 7C rules, the scan, the alerts, the signal cards, the round-seven fills and their round-trip card,
  or AI Portfolio Manager (still read only).
- BTC / ETH stay signal only — not in either portfolio.
- Not on /home, /signals or the phone; the card lives on the full page only.
- No attribution engine (timing vs size vs cost).

## Anti-goals (a failure even if it ran)

- **A book that changes its past.** A day once written is never recomputed — not after a settings change, a revised
  close from Yahoo, or another device's different settings.
- **A system that trades on what it could not know**: it decides on closes up to D and trades no earlier than D's next
  trading day, at that day's close.
- **Deposits counted as gains**, or a return % measured against a base that moves with deposits.
- **A number that looks exact but is partial**: one held stock without a price → that day's value is "not known", never
  a sum of the stocks that had one ([[proxy-metric-forgery]] / 9arm class 4–5).
- **Writing anything over the journal, PM, or the settings copy** — and never a PUT over a server answer it could not read.

## Constraints

- No new `api/*.js` file. A new `doc` value on `/api/portfolio` (+ the mirror in `server.js` + a validator in `lib/`)
  is allowed — round eight's `sdt` doc is the pattern.
- ES5 pure modules for the math (no DOM, no network, no storage), tested in Node.
- Thai UI copy · no ฿ in a `title` or `aria-label` · banned phrases site-wide: `/EMA12\/26 · SMA200/`, `/กฎ [123]/`.
- Privacy Lock: baht, share counts and dollar amounts masked; percentages and prices stay (this page's rule).
- Opening the page does not fetch prices (round six). The book is advanced from the scan already kept (`sdt_scan_v1`)
  and the PM answer the page already reads, on open and after Refresh / Scan Signals.
- LF line endings for new files; the sdt files' `?v=` tags stay equal and end in `sdt-7` (tests pin it).

## Approaches

1. **A permanent book (chosen).** Keep the start on the server; whenever the page has a close newer than the last day
   written, work out each missing trading day and append it. Written days are final; settings changes apply forward.
   Cost: more code (append, two devices writing), one more server doc.
2. **Recompute from the start on every open.** Simpler and every device always agrees — but adding a stock or changing
   a target rewrites the whole history. The user adds and moves stocks often. Turned down by the user.
3. **The system's trades as journal fills.** Mixes imaginary trades into the Decision Journal and its 900 kB document.
   Dropped.

## The design

### The run — one start, kept on the server

A **run** begins when the user presses `เริ่มเทียบจากพอร์ตตอนนี้` on the card (two taps, the second confirming).

- **What is taken** — PM's foreign sleeve, read only, through what the page already reads (`SystemTradingPM`): every
  held stock with its share count (`quantity`; when null: `marketValue ÷ (close × rate)`, marked "จากมูลค่า") and the
  sleeve's cash (`cashValue`). GOOGL merged into GOOG. The confirmation lists them; the cash can be corrected there
  (PM may not know it — base "editor" / "stocks").
- **SGOV is cash**: SGOV held in PM is counted into the cash at its D0 value (shares × close × rate) — on both sides,
  all the way through. The system never buys it.
- **A holding with no US-dollar close** (a non-USD listing, a fund without a Yahoo symbol — the rows `holding-revalue.js`
  skips): kept at PM's baht value, never traded by the system, labelled `ไม่มีราคา USD — ใช้มูลค่าจากหน้า PM`. The
  system keeps the start's value flat; the real side takes PM's value at each recorded day. The engine counts it in
  `outside`.
- **D0** = the latest close the kept scan has for the watchlist (the close the user is looking at). Both portfolios are
  valued at D0's closes × D0's USD/THB: the start value, the same for both. D0's closes are kept with the run (the
  split check needs them).
- **One run at a time.** `เริ่มนับใหม่` (two taps) ends it: the old run is kept as a summary (start, end, both returns,
  number of trades) in `past` — never deleted silently — and a new start is taken.

### The real portfolio — read from PM

The real portfolio is **what PM holds**, recorded once per written day:

- When the page writes day D, it also writes PM's foreign sleeve as read at that moment:
  `real: { holdings: { TICKER: shares }, cashThb, flat: { TICKER: thb } }` (SGOV folded into cash, as at the start).
  Written only when it differs from the previous recorded day (unchanged = carried forward).
- **Value(D)** = Σ shares × close(D) × rate(D) + cash + flat holdings.
- **Days caught up** (missed days written later) carry the last recorded holdings forward; the PM read of the moment is
  recorded on the newest day being written. So a PM change shows on the first day written after it.
- **PM could not be read** when a day is written: the system's half is written, the real half carries forward and the
  day is marked `อ่านหน้า PM ไม่ได้ — ใช้ข้อมูลวันก่อน`.
- **What the user did** = the share changes between consecutive recorded days: `AMD +10 หุ้น · ระหว่าง 18–21 ธ.ค.`,
  valued ≈ at the later day's close (labelled ≈ — PM keeps no trade prices).
- The real side pays its real costs already: they are inside PM's cash, if PM's cash is kept up to date. The card says
  so in one line (`พอร์ตจริงตามหน้า PM — เงินสดต้องอัปเดตที่หน้า PM ตัวเลขถึงจะถูก`).

### The system's portfolio — the book

Start holdings + start cash (SGOV folded in). Each trading day D has two halves — first carry out the orders written
on the previous trading day, then decide today's:

1. **Money in / out** dated D is applied to its cash first. A withdrawal larger than its cash sells the rest from its
   watchlist holdings, the same fraction of each, at close(D), with cost, recorded `why: "เงินออก"` (my call — the
   rules have no answer for it; no borrowing).
2. **Carry out yesterday's orders** at close(D) × rate(D), **cost 0.3%** of each trade's baht: sells first (SELL = every
   share it holds of that stock · REDUCE = the shares the order says, never more than held) → cash += value × 0.997;
   then buys (the order's shares) → cash −= value × 1.003. If cash no longer covers a buy at today's price, as many
   shares as it does, to 2 decimals, marked `ลดขนาด — เงินไม่พอ`. A stock with no close on D carries its order to the
   next day that has one (marked `เลื่อน`).
3. **Decide today's orders**: run the engine as it is (`SystemTrading.scan`) on the series cut at D, with the system's
   holdings after step 2 as weights: `weight = shares × close(D) × rate(D) ÷ value(D)` · `capital` = its value in baht
   · `fx` = rate(D) · `outside` = what it holds outside the watchlist · watchlist / grades = **the settings of that day**
   (below). Every row that asks for a trade becomes an order `{ ticker, side, shares, why }` — SELL · REDUCE
   (`deltaShares`) · BUY / top-up (`deltaShares`), shares to 2 decimals (the engine's).
4. Write the day (schema below).

**D0** is written with orders only (the signals the user sees at the start); they are carried out at the next trading
day's close. The card shows the last day's orders as `ระบบจะทำวันทำการถัดไป: …` — not yet trades.

**When a day is written**: only when every watchlist ticker has a final close through D, or none at all (a listing
with no data yet). A failed fetch → the day waits: `รอราคาครบก่อนบันทึกวันที่ <D>`. Holidays need no calendar: a trading
day is a date the watchlist's series have.

**The settings of a day**: the run keeps `[{ id, from: date, watchlist, grades }]`. A day uses the latest entry whose
`from` ≤ D. When the page writes a day and this browser's settings differ from the latest entry, a new entry is appended
`from` that day — so a missed stretch is caught up with the settings in force when it is written (said under that day:
`บันทึกย้อนหลังเมื่อ <date>`). A stock removed from the watchlist stays held by the system as "outside" (no signal,
never sold); a stock added starts being judged from that day. **Two settings sets** (round eight's yellow card
`#sdtSync`): while this browser's settings differ from the server copy, the page does not write the book
(`ค่าตั้งของเบราว์เซอร์นี้ต่างจากชุดที่ใช้ร่วม — เลือกชุดก่อน ระบบจึงจะบันทึกต่อ`).

### Money in / out — in plain sight

Not folded away: a row on the card itself, `เงินเข้า / เงินออก`, with the running total and `+ บันทึกเงินเข้า` /
`+ บันทึกเงินออก` buttons. A record = date (≤ today), baht, optional note. Applied to **both** portfolios' cash on that
date. Delete = a tombstone (two taps).

- A record dated on or before a day already written cannot change that day (the book is final): it is applied on the
  next day not yet written, and the form says so (`บันทึกแล้วถึง <D> — เงินนี้จะเข้าวันที่ <D+1>`).
- **A reminder, never automatic**: between two recorded days, if the real portfolio's cash moved by more than its share
  changes explain (`Δcash + Σ Δshares × close × rate`, beyond ±฿1,000 and ±0.5% of value) and no money record is
  near, the card asks `เงินสดหน้า PM เพิ่มขึ้น ≈ ฿X ระหว่าง <D1>–<D2> — เติมเงินเข้าหรือเปล่า` with a button that fills
  the form. Without a record, that money counts as the real portfolio's gain — the reminder is what stops it.

### Stock splits

Yahoo's `close` is split-adjusted backwards, so after a split the kept share counts are on the old basis while every
close is on the new one — the system would see a collapsed weight and buy it back up.

- **Detected automatically**: each written day keeps the closes it used (`closes`: every stock either portfolio holds or
  trades); the run keeps D0's. When a kept close and the current series' close for the same date differ by a ratio
  within 2% of 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 1.5 or their inverses, a split `{ ticker, date, ratio }` is
  recorded; `date` = the first trading day whose kept close agrees with the current series again.
- **Applied in the math, never by rewriting**: shares held before `date` × ratio from `date` on — for the system and
  for real days recorded before PM was updated. Trades keep their numbers as written, shown with `แตกพาร์ 4:1`.
- A held stock whose kept close disagrees with no snapped ratio stops the book: `ราคาในอดีตของ X เปลี่ยน — ยังไม่บันทึกต่อ`.

### Returns

- **Value(D)** as above. A held stock without a close on or before D, or no rate → value(D) not known (a gap in the
  line), never a partial sum.
- **Return % = time-weighted**: chain `(value(D) − flow(D)) ÷ value(previous day) − 1` from D0.
- **Profit ฿** = value today − start value − net money in.
- **Verdict**: `ระบบนำ X จุด` / `คุณนำ X จุด` / `เท่ากัน` (within 0.1 point).
- The system's total cost (Σ 0.3%) on its own line.
- **Dividends are left out** of both (price only); the card says `ไม่รวมปันผล`.

**Rates**: USD/THB from the ECB (Frankfurter, already used by the page) — one range request `/v1/<D0>..?base=USD&symbols=THB`,
kept locally; a day without an ECB rate takes the last earlier one. **Prices**: the kept scan's series for watchlist
tickers; tickers held by either portfolio outside the watchlist are fetched through `/api/ohlc` on Refresh / Scan
Signals and kept locally (not in `sdt_scan_v1`, whose single-writer rules stay as they are).

### Matching the system with the user

Each book trade (decided on day D = its `orderDate`) shows `คุณทำด้วย` when the real portfolio's shares of that stock
moved the same way on a recorded day after D, no later than 3 trading days after D — else `ไม่ได้ทำ`. A real change
with no book trade near it shows `คุณทำเอง (ระบบไม่ได้ทำ)`. Labels only; no number depends on them.

### Where it is stored

A new row on `/api/portfolio?doc=sdtport` (`sdt_port_main`), its own validator (`lib/sdt-port-validation.js`), the
switch mirrored in `server.js`:

```
{ v: 1,
  run: { id, startedAt, d0, startRate,
         start: { holdings: { TICKER: shares }, cashThb, flat: { TICKER: thb }, closes: { TICKER: close }, fromValue: [TICKER] },
         settings: [{ id, from, watchlist: [{ ticker, grade }], grades: [{ name, cap, min, max }] }],
         flows: [{ id, date, thb, note?, createdAt, updatedAt, deletedAt? }],
         splits: [{ ticker, date, ratio, foundAt }],
         book: [{ date, settingsId, writtenAt, closes: { TICKER: close },
                  system: { value, cashThb, trades: [{ ticker, side, shares, price, rate, thb, costThb, why, orderDate, note? }],
                            orders: [{ ticker, side, shares, why }] },
                  real: { holdings, cashThb, flat } | null,   // null = unchanged since the previous recorded day
                  realNote? }] },
  past: [{ id, d0, end, real: { pct, thb }, system: { pct, thb }, trades }] }
```

**Writing** follows round seven's journal protocol: GET fresh → merge → validate → PUT → GET to confirm. Merge: book
days by date — **a day already on the server is never replaced** (first writer wins; another device's version is
dropped and noted) · settings by id (append only) · flows by id, newer `updatedAt` wins, tombstones kept · splits by
ticker + date · a run whose `id` differs from the server's = another device restarted: take the server's, never write
over it. An answer without `data` (or `null` once a run was seen) is an error — no PUT. Waiting writes queue in
`localStorage`, and the card says when something has not reached the server.

### The card

`#sdtVs`, a glass card on `/system-daily-trading` right after the round-trip card `#sdtTrades`.

```
พอร์ตจริง vs พอร์ตตามระบบ                         เริ่ม 18 ธ.ค. 2026 · ฿1,234,567 เท่ากัน
  คุณ  +3.2%  (+฿39,500)        ระบบ  +4.1%  (+฿50,600)        → ระบบนำ 0.9 จุด
  ┌ two lines from 100: you (solid) · the system (dashed), one point a trading day ┐
  เงินเข้า / เงินออก  รวม +฿50,000 (2 ครั้ง)          [+ เงินเข้า]  [+ เงินออก]
  ระบบจ่ายค่าธรรมเนียม + slippage 0.3% รวม ฿1,350 · ไม่รวมปันผล · ระบบซื้อขายที่ราคาปิดวันทำการถัดจากสัญญาณ
  ระบบจะทำวันทำการถัดไป: ขาย LLY 3.20 หุ้น (REDUCE)
  ▸ สมุดของระบบ (12 ไม้)   date · stock · ซื้อ/ขาย · หุ้น · ราคา · บาท · ค่าใช้จ่าย · เหตุผล · คุณทำด้วย / ไม่ได้ทำ
  ▸ สิ่งที่คุณทำ (จากหน้า PM)   date range · stock · +/− หุ้น · ≈ บาท · ระบบทำด้วย / คุณทำเอง
  ▸ ถือตอนนี้              stock · คุณ (หุ้น · ฿) · ระบบ (หุ้น · ฿) · cash row
  ▸ เริ่มนับใหม่ · รอบก่อน ๆ
```

- Before a run: two lines of explanation and `เริ่มเทียบจากพอร์ตตอนนี้` (needs PM read and a kept scan; says which is
  missing).
- The picture leads; the lists are folded (`<details>`) — the user's standing preference ([[visual-first-ui]]). Money
  in / out is not folded (decision 7).
- The chart is hand-drawn SVG like the rest of the site; you / system in two distinct colours that are not red / green
  (those mean loss / gain on this page).
- Redraw only when what it shows changed (round seven's rule); an open form keeps what was typed.

### Privacy Lock

Masked: start value, cash, every baht amount, profit ฿, share counts. Shown: percentages, the verdict, prices, dates, the
chart (an index from 100, no baht on its axis). `เริ่มเทียบ`, `เริ่มนับใหม่`, money in / out: disabled while locked
(`ปลดล็อกก่อน`).

## Calls I made (for the user to check)

- **Everything in baht**, one daily ECB rate for both portfolios (the earlier default was % in USD).
- **Time-weighted return**; money in / out applied to both.
- **The real portfolio's recorded holdings change only on written days**: a PM change shows on the first day written
  after it; a missed stretch carries the last holdings forward.
- **A reminder when PM's cash moves more than the share changes explain** — a missing deposit record would otherwise
  count as gain. Never recorded automatically.
- A start holding with no USD close keeps PM's baht value; the system never trades it.
- **Splits are found by comparing kept closes** with the series and applied in the math.
- A withdrawal larger than the system's cash sells the same fraction of each of its watchlist holdings.
- A buy the system's cash no longer covers at the next close is cut down, never financed.
- A stock removed from the watchlist stays held by the system, untouched.
- Only `/system-daily-trading` writes the book (not the background scan, not /signals).

## Left to the builder

File split (a pure module for the two portfolios and the book step, one for the card, the validator), test layout,
exact CSS, the merge's internal shape, local cache keys, how the run reaches the page on open (alongside the kept scan),
fetching closes back to D0 once a run is older than the scan's window.

## Verification

- TDD for every rule above, the pure module first: the start from PM (null quantity → from value · SGOV into cash ·
  no USD close → flat), real days from PM reads (carried forward · PM unreadable · share changes listed), book steps
  (orders decided on D carried out at D's next close · 0.3% on both sides · SELL / REDUCE / BUY / top-up · a buy cut
  down · a stale stock's order carried forward · outside stocks · settings by day · a withdrawal beyond cash), never
  rewriting a written day, catch-up over missed days, splits (4:1 and a 1:10 reverse · an unsnapped change stops the
  book), flows into both and the deposit reminder, value "not known" with a missing price, time-weighted return with a
  deposit, the verdict's 0.1 band.
- Validator + merge: day collision across devices, restart on another device, `data` missing, tombstones.
- Page: card before / during a run, Privacy Lock, redraw rules, no ฿ in title / aria-label, the two-settings block.
- The whole suite (`run-all.sh`, every `scripts/*-test.js`) green · an independent Opus reviewer over the whole change ·
  headless Chrome screenshots at 1280 and 390 with real data.
- No commit until the user says "push git".

## After the independent review (2026-12-21)

An Opus reviewer read the whole change. Four findings were fixed, each with a test that failed first:

- **PM's cash = only the cash typed on the PM page.** When the quarter has ended (or no cash was typed) PM falls back to
  the Editor, whose leftover moves with every price and is not cash. `SystemTradingPM.sharesOf` now gives `cashThb: null`
  there (`cashBase` says which base it was). A day written with PM's cash unknown keeps the last recorded cash **plus the
  money in / out the book applied since that record** (a deposit is not a loss) and is marked `realNote: "cash-kept"`; the
  card says `หน้า PM ยังไม่ได้กรอกเงินสด — พอร์ตจริงใช้เงินสดล่าสุดที่บันทึก + เงินเข้า / ออก`. The cash reminder skips a
  carried cash and compares the next typed cash with the last typed one.
- **Both sides on the same day.** The headline (value · % · ฿) and the verdict are taken on the last day both portfolios
  are known; the chart still draws every day each side knows. When that is not the last day written the card says
  `มูลค่าวันที่ X ยังคิดไม่ครบ (ราคาปิดบางตัวยังไม่มา) — เทียบกันที่ Y`.
- **A wait names its ticker.** `advance` waits with `why: "prices:T"`; the card reads
  `รอราคาของ T ก่อนบันทึกวันที่ D — กด Refresh / Scan Signals` (the start's refusal too).
- **A rate already kept is final.** A day the kept ECB rates hold is written, even when they were fetched before 16:00 UTC.

## Known limits

- While PM's cash is carried, a share change on PM moves the real side's value with no cash taken for it (a buy reads as
  a gain) until the cash is typed on PM; SGOV changes are not seen either. The card's note is the guard.
- A money record lands on its book day; PM's cash changes when the user edits PM. If those fall on different days the
  real line dips one day and recovers the next (the chained % roughly cancels).
- A trade made in tonight's US session is valued at the last written close until the next day is written.
- A split whose ratio is not in the known list stops the book (`ราคาในอดีตของ T เปลี่ยน — ยังไม่บันทึกต่อ`).
- Deferred from the review (minor): a stale device can tombstone a used money record · a split found under two dates is
  counted twice · a restart PUT has no compare-and-set · a buy cut to 0 shares leaves no trace · extra closes refresh only
  on Refresh · a ticker newly added and missing from the kept scan is decided WATCH · a tiny value rounding to 0 shares
  makes the validator refuse the doc · the size check counts characters, not bytes · "สิ่งที่คุณทำ" has no split label ·
  no backoff when Frankfurter is down · at 390 px the book table's date column wraps narrowly and the held table scrolls.
