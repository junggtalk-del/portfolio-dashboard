# System Daily Trading — Model 7C: Daily EOD + Scale Out 50% (2026-12-16)

> The first spec was "Daily EOD + Hold Buffer". The same day the user replaced the rule for held stocks with
> **Scale Out 50%** (third round, below). The entry rule, the watchlist and the ranking did not change.

## What the user asked for

A new menu item and page, `System Daily Trading`: a daily signal scanner on end-of-day closes for a fixed
19-stock watchlist. The request was a written spec (pasted 2026-12-16) that said "outline the plan, then implement".
This document records that spec plus the calls made while building it.

## Rules (from the user's spec — do not change without asking)

**Watchlist and caps** (priority A → B → C)

| Grade | Max per stock | Tickers |
|---|---|---|
| A | 15% | SPCX, PLTR, META, SHOP |
| B | 8% | AMZN, LLY, DDOG, MSFT, GOOG, ASML, AVGO, TSLA, AMD |
| C | 5% | HOOD, RBLX, INTC, VRT, NVDA, CBRS |

This table is the **default**. Since the second round (below) the user edits grades, caps and each stock's grade on
the page; the 19 tickers themselves are fixed.

**Indicators** (daily EOD close, ≥ 250 trading days fetched): EMA 12, EMA 26, SMA 200, ROC 63, ROC 126,
Momentum Score = 0.5 × ROC 63 + 0.5 × ROC 126.

**Signal logic**

1. **Held stocks — Scale Out 50%** (the user's rule of the third round; it replaced "SELL if `EMA 12 <= EMA 26` or
   `Close <= SMA 200`, otherwise HOLD"):
   - `Close <= SMA 200` → **SELL** — the whole position.
   - `EMA 12 <= EMA 26` while `Close > SMA 200` → **REDUCE 50%** — down to half the grade's cap; the rest stays held.
   - `EMA 12 > EMA 26` and `Close > SMA 200` → **HOLD**. A HOLD that weighs less than its grade's cap (for instance
     after a REDUCE) and meets all three entry conditions is **topped up** (`เติมกลับ`) while cash is left — never
     above the cap, never more than the cash that is left.
   A held stock is never sold or reduced because another stock has a higher score or because ROC 63 dips below 0.
2. **Remaining cash %** = 100 − sum of what stays held (a HOLD's weight, a REDUCE's target; a SELL frees all of it).
3. **New entries and top-ups:** if remaining cash > 0.1%, go through the stocks that meet all three conditions —
   `EMA 12 > EMA 26`, `Close > SMA 200`, `ROC 63 > 0` — A → B → C, highest Momentum Score first within a grade. A
   stock that is not held gets `min(grade cap, remaining cash)` (BUY); a held one gets
   `min(grade cap − weight held, remaining cash)` (top-up). Until cash runs out.
4. **Unallocated cash** → Cash / SGOV.

**Page:** config bar (capital in USD, default $10,000 · holdings selector · "Refresh / Scan Signals" with the EOD
date), summary cards (invested, cash/SGOV, action counts), a signals table filterable by action with the columns
Action · Ticker · Grade · Close · EMA 12 vs 26 · vs SMA 200 % · ROC 3M % · Target Weight % · Target Allocation $ ·
Est. Shares (the Est. Shares column was removed on 2026-12-17 at the user's request — see the sixth round's
follow-up). SELL rows red, REDUCE 50% orange, BUY green, HOLD blue/neutral (a topped-up HOLD has a green edge).

## How it is built

- **Data:** the existing `/api/ohlc?symbol=<T>&days=420` (Yahoo through our server, CDN 5 min). 420 calendar days
  gave 288 trading days when probed. No new serverless function (Vercel Hobby limit of 12).
- **Engine:** `public/system-trading-engine.js` — pure, no network, browser + Node. It calls
  `AITechnicalIndicators.calculateEMA / calculateSMA` (the site's single EMA/SMA implementation) so numbers match
  Action Center and Scanner.
- **Page:** `public/system-daily-trading.html` + `-page.js` + `.css`, same scaffold and glass cards as the other pages.
- **Menu:** "System Daily Trading" in the **Signals** group, after Market Scanner. Route `/system-daily-trading`
  (rewrite placed before the SPA catch-all).
- **Config:** `localStorage` key `sdtConfig_v2` = `{ capital, grades: [{ name, cap }], gradeOf: { TICKER: grade },
  holdings: [TICKER], weights: { TICKER: % } }` — per browser, not tied to AI Portfolio Manager. What the first
  version stored (`sdtConfig_v1` = `{ capital, holdings }`) is read once and carried over; the old key is left alone.

## Second round — the user's four decisions (2026-12-16)

After the first build the user was given four open questions and answered:

1. **Fix the shared price fetcher** so the latest finished session is not lost when Yahoo leaves its close empty
   (see "The last session's close" below).
2. **A stock that does not meet the conditions just says so** (`ไม่ครบเงื่อนไข`). No rule was changed; the user
   will decide later whether to drop a condition (SMA 200 was their example).
3. **Real holdings and flexible grades:** the user types the weight really held for each held stock, moves stocks
   between grades (their example: PLTR is "S" today, "A" later) and sets each grade's cap.
4. **Separate from AI Portfolio Manager for now** — it may be merged later. Nothing here reads or writes PM data.

Plus: **a summary of where every stock stands** — held, or not yet meeting the conditions.

What that became:

- **Weight really held.** Each held stock has a `%` field beside its toggle. A HOLD weighs what was typed; blank
  means "count the grade cap" and the row says so. A weight above the cap is kept and the row notes it — the page
  never trims a position. Un-holding a stock forgets its weight. Valid: above 0 up to 100.
- **HOLD weights are never cut to fit.** If what is held adds up to more than 100% the page shows a warning with
  the total and the excess; if what stays held after SELL / REDUCE is still above 100%, cash is 0% and nothing is
  bought or topped up (`totals.heldPct` / `keptPct` / `overPct` — the split dates from the third round). This replaces the first version's
  `min(cap, remaining)` on HOLDs, which hid an impossible input instead of showing it.
- **Grades are the user's.** A folded editor ("จัดเกรดและเพดานน้ำหนัก"): rename (1–6 characters, unique ignoring
  case), cap, add (goes last, first free letter, capped like the grade above it), remove (only when empty, one
  grade always stays), reorder with ▲ ▼ (order = priority), a grade picker per stock, and a two-tap reset to
  Model 7C's A 15 / B 8 / C 5. The engine no longer knows "A/B/C": it takes a priority list
  `[{ ticker, grade, cap }]` and ranks a grade by where it first appears.
- **Two "not bought" states.** `WAIT` (`รอเงิน`) = passes all three conditions but the cash is fully allocated;
  `WATCH` (`ไม่ครบเงื่อนไข`) = fails at least one. A stock with no price at all is badged `ไม่มีข้อมูล`.
- **The board.** Between the cards and the table: three groups — ถืออยู่ (HOLD with its weight, REDUCE 50% and a
  top-up with the move `8% → 4%`, or SELL with the reason) · เข้าเงื่อนไข (BUY with its weight, or รอเงิน) ·
  ยังไม่เข้าเงื่อนไข — where each tile shows the three
  entry conditions one by one: `EMA ✓ · SMA 200 ✗ · ROC —`. `—` means "cannot be computed yet" (short history), so
  SPCX and CBRS read `SMA 200 —`, not "failed". The engine reports this as `row.checks = { ema, sma, roc }`
  (true / false / null). The board ignores the table's filter.
- **Editing without losing a tap.** Typing a name or a cap rewrites the affected text in place (no rebuild), so a
  tap on another control in the same gesture still lands. Structural edits (move, add, remove, assign, reset)
  rebuild the config card, keep the editor open and put the keyboard back on the control that was used.
- **A scan leaves the config card alone.** The card is built once; a scan starting or finishing rewrites only the
  button (disabled + label) and the EOD line in place (`drawScan`). Rebuilding it there took the keyboard off the
  button just pressed and threw away half-typed text. A full rebuild (`draw`) also clears the "enter the capital"
  state, because the rebuilt field shows the stored capital again.
- **What a number field cannot read is not "cleared".** A browser hands over `""` for text like `-` or `1e` (on a
  Thai keyboard the 3 key types `-`) and sets `validity.badInput`; the weight field treats that as invalid and
  keeps the stored weight instead of deleting it.
- **Capital committed while locked goes back behind the lock** — the field is blanked once the number is saved.

## Third round — Scale Out 50% replaces the Hold Buffer (2026-12-16)

The user's instruction: keep the entry rule and the ranking; for held stocks `Close <= SMA 200` → SELL 100%,
`EMA 12 <= EMA 26` (but `Close > SMA 200`) → REDUCE 50% ("cut the weight by 50% of that grade's quota and keep the
rest"), otherwise HOLD — and a HOLD below its grade's quota that meets the three entry conditions is topped back up
while cash is left, never above the quota or the cash. Labels, summary, table and tests were to follow.

Engine `sdt-4`: actions are `SELL · REDUCE · BUY · HOLD · WAIT · WATCH` (rows listed in that order); every row has
`currentWeight` (what is held now, 0 when not held) beside `weight` (the target), and `deltaWeight` /
`deltaAllocation` / `deltaShares` — what to trade to get from one to the other (+ buy, − sell). Totals gained
`heldPct` (what the held stocks weigh now) and `keptPct` (what stays of it after SELL / REDUCE). New notes:
`reduced`, `topup`, `topup-no-cash`.

**The target columns are the whole position.** `Target Weight · Target Allocation · Est. Shares` (the spec's own
column names) are an order on a BUY row but a total on a row that changes a position already held. So a REDUCE 50%
row says `ขายออก 7.5% ≈ $750 · 2.52 หุ้น` and a top-up row `ซื้อเพิ่ม 5% ≈ $500 · 1.29 หุ้น` under the ticker
(money and shares masked while locked), and one line under the table says what the columns mean. Without this a
top-up from 10% to 15% showed "Est. Shares 3.87" where 1.29 was the amount to buy (found by the independent review).

**The over-100% warning is about what is held**, not about what is left after today's signals: ten holdings with no
weight typed are 108%, and they stay 108% whether or not a REDUCE fires. The warning names `heldPct`; then either
"after SELL / REDUCE 50% X% is left, so no cash" (`overPct > 0`) or "this round's cash is counted from the X% left
after SELL / REDUCE 50%". Before the review fix it showed the post-signal sum and vanished as soon as exits brought
that under 100%.

Where the instruction was silent:

1. **REDUCE is a fixed target — half the grade's cap** (15% → 7.5%, 8% → 4%, 5% → 2.5%), not "half of what is
   held". A scan runs every day; halving what is held would cut the position again each day the EMAs stay crossed.
   A holding already at or below half the cap keeps its weight: the signal still reads REDUCE 50% (the condition is
   still true) but the row is drawn as done — outlined badge, "ไม่ต้องลดเพิ่ม" (`reduced` note). A REDUCE never
   raises a weight.
2. **Top-ups and new entries share one queue** — grade first, then Momentum Score — with the same 0.1% cash gate.
   A held stock is not served before a better-ranked new one, nor after it.
3. **A top-up stays a HOLD.** The badge reads `HOLD · เติมกลับ`, the row shows `เติมกลับจาก X% เป็น Y%`, and it is
   counted under HOLD. The instruction names three signals for held stocks; a fourth was not invented.
4. **Blank weight = the cap is assumed.** Such a stock is reduced from the cap (the row says the cap was assumed)
   and is never topped up — there is nothing below the cap to fill.
5. **No SMA 200 yet (short history):** a held stock is judged on the EMAs alone — REDUCE 50% or HOLD. It is never
   SELL (`Close <= SMA 200` cannot be shown) and never topped up (it cannot meet `Close > SMA 200`). Why REDUCE and
   not "cannot judge": with `EMA 12 <= EMA 26` the rule gives REDUCE if the close is above SMA 200 and SELL if it
   is not — REDUCE is the least the rule asks for either way. The row and the board tile both say
   `ยังไม่มี SMA 200 · ตัดสินจาก EMA อย่างเดียว`. The reviewer would rather show HOLD "cannot judge" here; it is the
   user's call (SPCX and CBRS are in this state today).
6. **No data:** a held stock keeps its weight as a HOLD row — no SELL, no REDUCE, no top-up — and its badge reads
   `HOLD · ไม่มีข้อมูล` (tile: `ไม่มีข้อมูลราคา — ยังตัดสินไม่ได้`), because a plain HOLD now means "both rules
   checked". In the "what if it had loaded" pass (call 3 below) a held stock below its cap that failed to load now
   also counts: a BUY or top-up it could have taken cash from is marked `ยังไม่ยืนยัน`.
7. **Reasons shown:** a SELL names only `Close ≤ SMA 200`; a REDUCE only `EMA 12 ≤ EMA 26`; a HOLD below its cap
   that is not topped up says why (`ROC 3M ≤ 0`, the cash is fully allocated, or the conditions cannot be computed).
8. **After acting, the weight must be re-entered.** The page does not know a trade was made: until the new weight
   is typed at Current Holdings the same REDUCE or top-up shows again. Both rows say so.
9. **No minimum top-up.** A stock 0.05% under its cap gets a 0.05% top-up when cash is there.
10. **Words kept:** "Model 7C" stays the model's name; the page says `เพดานเกรด` for the user's `โควต้าเกรด`, as
    it did before.

Open questions put to the user (the independent review read the instruction differently, or the instruction does
not say) — **all four were answered in the fourth round, see below; calls 2 and 5 above no longer hold**:

- **REDUCE for a stock held above its cap or below half of it.** "Cut by 50% of the quota" read literally is
  *minus* half a cap: held 22% of a 15% grade → 14.5% (the page says 7.5%, selling two thirds of the position);
  held 3% → sell all of it (the page keeps 3%, nothing to do).
- **Do top-ups wait in the entries' queue?** Today a reduced Grade C stock is topped up only after every Grade B
  entry has been served. The alternative: held stocks first, then new entries.
- **A minimum top-up size** (call 9) — with real, drifting weights every HOLD a little under its cap asks for one.
- **Held stocks without SMA 200** (call 5).

Left as they are, reported: the "signals today" card counts a top-up under HOLD and a finished REDUCE under REDUCE ·
a weight or cap below 0.01% is accepted and rounds to 0 · $ figures are rounded per row, so rows can differ from the
card by cents · un-holding a stock forgets its weight (so re-holding a reduced stock assumes the cap again).

### The last session's close (`lib/backtest/marketDataProvider.js`)

Yahoo's daily chart often returns the latest finished session with open / high / low / volume but `close: null`
for many hours after the bell (seen 2026-12-16 04:15–07:00 UTC for every US ticker's 15 Dec bar), while the same
answer's quote (`meta.regularMarketPrice`, stamped `meta.regularMarketTime`) already holds that session's last
regular price. The provider dropped such a bar, so every page on it was one session behind.

`barsFromYahooChart(result)` now fills a missing close from the quote only when **all** hold:

- the quote is stamped on the bar's own exchange day (`gmtoffset`);
- the quote is stamped **at or after that session's end** — a closing print (New York: the closing cross at the
  bell, 21:00:00–21:00:01 UTC in the probes · Bangkok: the closing auction, 09:38 UTC against a 09:30 end), never a
  mid-session or pre-auction price. Yahoo only states the *current* session's times, so for a bar of an earlier
  day the end is the same clock time on the bar's own day (`end − daysOn × 86400`);
- the price is one that bar could have had: within 5% of its high–low (`CLOSE_RANGE_SLACK`).

No clock is involved: a quote stamped after the session's end says by itself that the session is over. The first
version asked "is the session over?" with the server's clock and took any quote of that day; the independent review
showed that a last trade before Bangkok's closing auction, or a quote that stopped updating mid-session, would have
become a "close".

What stays out, as before the fix: a session still open · a market whose session runs midnight to midnight
(BTC-USD — no quote of a day is at or after that day's end) · a bar with no open / high / low, or with zeros there
(seen on `^VIX` and `^VXN` 2026-12-16: `open 0 · high 0 · low 0 · close null` — so those two indices still wait for
Yahoo's own close) · a half-day whose early close Yahoo's session times do not show · a quote far from the bar's
prices (history already split-adjusted, quote not). A complete bar is never touched; high / low are widened to
contain a closing print just outside them. The filled bar wins the cache merge, so a mid-session copy saved
earlier is replaced, and Yahoo's official close replaces the fill on a later fetch. This provider is shared by
`/api/ohlc`, Backtest and Market Risk — for stocks, ETFs and `^NDX` they now see the latest close one session
earlier than before.

## Fourth round — the four answers, holdings from AI Portfolio Manager, signals up front (2026-12-16)

The user answered the third round's open questions and added two things (their words):

1. "REDUCE 50% ให้ลด ครึ่งนึงตามโควต้าหลักของแต่ละเกรด"
2. "หุ้นถืออยุ่เดิม ได้เติมก่อน"
3. "ไม่ต้อง ฉันตัดสินใจเอง ว่าจะซื้อเท่าไหร่" (no minimum top-up)
4. "เฉพาะที่ยังสัญญาณไม่ครบก็ถือว่า ไม่เอามาคิด"
5. "ดึงน้ำหนักที่ถือจาก เมนูหน้า AI Portfolio Manager มาได้เลย"
6. "เวลาหุ้นตัวไหน มีสัญญาณขาย หรือ ซื้อ ให้แสดง ให้ชัดเจนเด่นๆเลย"

Engine `sdt-5`, new module `system-trading-pm.js` (`sdtpm-1`), page and stylesheet tagged `sdt-5`.

### The rules after the answers

- **REDUCE 50% = down to half the grade's cap** (answer 1, as I read it — unchanged from the third round's call 1):
  held 9.3% of a 15% grade → 7.5% · held 22% → 7.5% · held 3% → nothing to sell (`reduced`). Now that real weights
  arrive from AI Portfolio Manager, off-quota weights are the normal case, so the reading matters: if the user meant
  "minus half a quota" (22% → 14.5%, 3% → 0) it is one line in the engine. **Reported back to the user with these
  examples.**
- **Held stocks are topped up before any new entry** (answer 2), whatever the grade. Among the top-ups, and then
  among the entries: grade order, then Momentum Score. The third round's single queue is gone. The "what if a stock
  with no data had loaded" pass follows the same two turns.
- **No minimum top-up** (answer 3) — nothing changed.
- **A held stock whose signals are not complete is not judged** (answer 4): no SMA 200 yet (or no price at all) →
  HOLD at the weight it has, note `unjudged`; never SELL, never REDUCE 50%, never topped up. Its weight still counts
  against the cash. Badge `HOLD · สัญญาณไม่ครบ` (no price: `HOLD · ไม่มีข้อมูล`), dimmed row and tile, and the
  signals block names it in a quiet line. This replaces the third round's call 5 (judged on the EMAs alone). A stock
  that is not held was never affected: without SMA 200 it cannot be a BUY.

### Holdings and weights from AI Portfolio Manager (read only)

`source` in the stored config: `"pm"` (default, also for configs stored before this round) or `"manual"`. A switch on
the holdings card — `จาก AI Portfolio Manager | กรอกเอง` — changes it; the hand-typed list is kept for later.

- **Two GETs, nothing else:** `/api/portfolio-holdings` and `/api/portfolio`, `cache: "no-store"`, no method, no
  body (`api-auth.js` adds the password header to same-origin `/api/` calls). The page never writes PM data and
  stores nothing of it. Both answers or nothing — one alone would weigh against the wrong total.
- **The same stocks and the same percentage base as the PM page** (`system-trading-pm.js`, pure): rows flagged
  `isHolding` in the foreign-stock sleeve (`ForeignSleeve.bucketOf`), one row per symbol, GOOGL merged into GOOG
  (said on the chip). Weight = market value ÷ the sleeve's Portfolio Value: held stocks + the cash entered on the PM
  page (`base "pm"`); if no cash is entered there (or the quarter rules of `ForeignSleeve.sleeveOf` say it is not in
  use), the Quarterly Editor's foreign-stock total of the current quarter (`base "editor"`, never less than the
  stocks themselves); with no total at all, the held stocks sum to 100% (`base "stocks"`, cash unknown). The card
  says which base is in use and why.
- **Money never leaves the module:** the view holds tickers, names and percentages only. The capital (USD) stays the
  number typed on this page; PM's values are in baht and are never shown.
- **Laid over the watchlist** (`splitOf`): watchlist stocks held → the engine's `holdings` / `weights` · a held stock
  with no value → held with no weight, so its grade cap is assumed (said on the row) · **anything else held is
  "outside"**: it gets no signal and is **not cash** — the engine takes it out of what can be allocated (`outside`
  input → `totals.outsidePct`), the table shows one `นอกระบบ` row so the weights still add to 100%, the invested
  card says `+ นอก watchlist X%`, and the over-100% warning counts it · **SGOV is the model's own cash**
  ("Cash / SGOV"), so it is neither outside nor a stock.
- **Chips, not buttons:** under PM the 19 stocks are text (held ones filled, with their weight). Nothing on this
  page edits a holding; rows that ask for a trade say "แก้มูลค่าที่หน้า AI Portfolio Manager" afterwards.
- **Reading:** started with every scan (page load and Refresh / Scan Signals). The scan does not wait for it — a
  read that never answers must not keep the button disabled. Until the first answer the card and the results both
  say `กำลังอ่านหุ้นที่ถือจาก AI Portfolio Manager…`; no table is built from the hand-typed holdings in the
  meantime. During a re-read the last good answer stays on screen. An older read that answers after a newer one is
  ignored.
- **When it cannot be read** (401 → "ต้องใส่รหัสผ่านก่อน", offline, HTTP error, an answer that is not a list): a
  warning on the card with the reason, and **this round uses the hand-typed holdings** — shown below the warning,
  editable. Never a mix of the two, never the previous answer. The source stays PM; the next scan tries again.

### The signals block

`สัญญาณซื้อ / ขายวันนี้` is the first thing in the results, above the cards: a sell side (SELL · REDUCE 50% that still
has something to sell) and a buy side (เติมกลับ first, then BUY — the order the cash goes in). One large item per
stock: the action's badge, the ticker, its grade, **what to trade** (`ขายออก 5.3% ≈ $1,325 · 5.28 หุ้น → เหลือ 4%`),
then why. A SELL with no known weight says `ขายทั้งหมดที่ถืออยู่`, a REDUCE 50% with no known weight `ลดให้เหลือ 4%` —
the assumed cap is not printed as an order (see "After the independent review"). Money
and shares are masked under the Privacy Lock like the table's. With nothing to trade the block shrinks to
`ไม่มีสัญญาณซื้อหรือขาย`. Stocks that pass but found no cash, and held stocks that were not judged, are named in quiet
lines — neither is something to trade.

### Calls I made this round

1. Default source = AI Portfolio Manager, including for configs stored earlier (the user asked for it outright).
2. Holdings outside the watchlist are not cash and get no signal; SGOV is cash.
3. A PM holding with no market value is counted at its grade cap (and the page says so) rather than dropped.
4. Capital stays manual, in USD.
5. PM unreadable → the hand-typed holdings, announced; not a blank page and not the last answer.
6. A not-judged stock keeps its weight in the totals.
7. No refresh of PM when the tab becomes visible again — Refresh / Scan Signals re-reads it.

### After the independent review (same day)

No critical finding. Three important ones, fixed test-first:

1. **Weights that are exactly 100% together read "over 100%".** PM's weights are fractions (six equal holdings =
   16.666…% each); rounded one by one they added to 100.02% and raised the over-100% warning on a portfolio that is
   exactly full. The engine now rounds what is held — every held stock and the part outside the watchlist —
   **together** (largest remainder, `apportion`): the basis points add up to the rounded total, each row still
   within 0.01 of its own weight. A weight on its own rounds as before.
2. **A REDUCE 50% on a weight that is not known printed a sell order.** With no weight (left blank by hand, or no
   market value in PM) the stock is counted at its grade cap; "ขายออก 7.5% ≈ $750 · 2.52 หุ้น" was that assumption
   printed as an order — while a SELL in the same state names no amount. Now the row, the tile and the signals block
   give the **target** (`ลดให้เหลือ 7.5%`), and the amount only as what it would be at the full cap
   (`ถ้าถือเต็มเพดาน: ขายออก …`), with why the weight is not known. A known weight is unchanged.
3. **The money beside PM's weights is not PM's.** `≈ $` and shares are Total Capital (typed on this page, USD) × the
   weight. With PM as the source the signals block now says so in one line (`sdt-sig-cap`, no amount in it — it stays
   under the lock). Bringing the sleeve's real value over (baht → USD) is left for the user to ask for.

Left as they are (minor, listed for the user): the "signals today" card counts a top-up as HOLD and a finished
REDUCE as REDUCE, so it can differ from the block's two counts · going back to AI Portfolio Manager after a scan made
on the hand-typed list shows the earlier answer (its read time is on the card) until the next scan · no timeout on the
two PM reads · a weight under 0.005% rounds to 0 · a negative market value in PM gives a chip above 100% · the rules
card states the PM base's formula only (the holdings card names the base in use) · with PM's weights moving every
day, a stock already cut to half its cap shows a small new REDUCE whenever its price outruns the portfolio while
EMA 12 ≤ EMA 26 — that is the fixed-target rule doing what it says.

## Fifth round — OK bands, money in baht, the menu (2026-12-16)

The user answered the fourth round's three open questions and added two things (their words):

1. "1 ถูก" — REDUCE 50% = down to **half the grade's target** (the fourth round's reading stands).
2. "2. เปล่ยนเป็นเงินบาท" — the money on the page is baht.
3. "3. ไม่ต้องมี" — no minimum size before a small REDUCE 50% is shown.
4. "เกรด A ให้อยู่ในช่วง 10-15% ถือว่้าโอเค · เกรด B ให้อยู่ในช่วง 7-10% ถือว่้าโอเค · เกรด C ให้อยู่ในช่วง 3-6% ถือว่้าโอเค"
5. "ย้าย menu System Daily Trading ไปอยู่ใต้ AI Portfolio Manager"

and, asked what the bands change, chose (question dialog, all three the recommended option):

- BUY and top-up targets **stay 15 / 8 / 5**; REDUCE 50% still leaves 7.5 / 4 / 2.5. The bands only say when nothing
  needs doing.
- A held stock **inside its band** that passes all three conditions = **plain HOLD, no top-up**. A top-up happens only
  **below the band's lower bound**, and then goes **up to the target**.
- A held stock **above its band** = **HOLD with a note that it is above the range — no sell signal**.

Engine `sdt-6`, `system-trading-pm.js` `sdtpm-2`, page and stylesheet tagged `sdt-6`, menu `nav-41`.

### Target and OK band

Each grade now has three numbers. The code keeps the name `cap` for the **target** (what a BUY and a top-up aim at,
what REDUCE 50% halves); `min`–`max` is the **OK band** (`ช่วงโอเค`). Defaults: A 15 · 10–15, B 8 · 7–10, C 5 · 3–6.
The word "เพดาน" is gone from the page — a target is not a ceiling any more (B's and C's bands reach above it).

- **Engine:** every held stock gets `band`: `"below"` (weight < min) · `"in"` · `"above"` (weight > max), compared in
  basis points **on the stock's own weight** (see "After the independent review" below); exactly on a bound is inside.
  Rows carry `min` / `max`. `roomOf`: a new entry may take its whole
  target; a held stock the way up to the target **only when `band === "below"`**, otherwise nothing. Everything else
  — SELL, REDUCE to `min(held, target ÷ 2)`, unjudged, the two turns (top-ups, then entries), the 0.1% cash gate,
  "unconfirmed" — is unchanged. A stock with no weight entered is counted at its target, which is always inside the
  band, so it is never topped up.
- **A band always holds its target.** A watchlist entry with no band, or a bound that is not one (min above the
  target or not above 0 · max below the target or above 100), has the target as that bound. The page's editor refuses
  a lower bound above the target and an upper bound below it; a new target outside the band takes that end of the
  band with it and says so (`ช่วงโอเคของเกรดนี้ถูกขยายเป็น …`).
- **Stored configs from sdt-5** have no bands: a grade named like a Model 7C grade gets that grade's band (stretched
  to hold the stored target), a grade of the user's own gets its target as both bounds — exactly how the page behaved
  before.
- **What the page says** (a known weight only — one counted at the target has nothing to compare):
  inside → `ถืออยู่ 12% อยู่ในช่วงโอเค 10–15%` · above → `ถืออยู่ 18% เกินช่วงโอเค 10–15% — ไม่มีสัญญาณขาย`, a wider edge
  in HOLD's own colour on the row and the tile, and a quiet line under the signals naming it · below and topped up →
  `เติมกลับจาก 6% เป็น 15% (ต่ำกว่าช่วงโอเค 10–15%)` · below and not topped up → the missing condition (`ROC 3M ≤ 0`),
  or "passes, cash is fully allocated". The grade headings read `Grade A · เป้า 15% ต่อตัว · ช่วงโอเค 10–15%`, and the
  editor has three number fields per grade.

### Money in baht

- **From AI Portfolio Manager when it is the source:** `viewOf` now also returns `baseValue` — the value its weights
  are measured against, in baht (held foreign stocks + the cash entered there; the Quarterly Editor's total or the
  stocks alone under the other two bases). Amounts = that value × the weight. The holdings card shows it
  (`มูลค่าพอร์ตที่ใช้คิดจำนวนเงิน ฿…`, `฿XXX` under the lock). This replaces the fourth round's "money never leaves the
  module": one figure does, and it is masked like every other amount.
- **Typed by hand (`กรอกเอง`, and the fallback when PM cannot be read):** the capital is typed **in baht**, in the
  holdings card (`capitalThb`). The capital field left the config bar. The dollar figure sdt-5 stored as `capital` is
  **not read** — as baht it would be thirty-odd times too small; the page asks for the capital instead.
- **Never mixed:** PM's holdings are sized from PM's value only — if PM has no value the page shows weights and says
  whose value is missing; the typed capital does not step in.
- **Share counts need USD/THB** (closes are dollars): the ECB reference rate from
  `https://api.frankfurter.dev/v1/latest?base=USD&symbols=THB` — the source `holding-revalue.js` and `btc-value.js`
  already use — fetched by the browser with `cache: "no-store"`, nothing of the user's in the request, at most once
  per UTC day, kept in `localStorage.sdtFx_v1` (`{ day, thb, date }`). The scan does not wait for it. Today's cannot
  be had → an earlier day's, shown with its own date · none at all → baht amounts **without** share counts and a line
  that says so. Never a made-up rate; a rate must be a finite number above 0. `btc-value.js` is deliberately not
  loaded for its helper: its sync writes `/api/portfolio`.
- **Engine:** `capital` is in the account's own currency and `fx` = that currency per unit of the price currency.
  `fx` left out = 1 (the old behaviour) · given but not a rate = amounts without share counts.
- A line under the signals and under the table says where the amounts come from and which rate was used
  (`จำนวนเงิน (฿) = มูลค่าพอร์ตใน AI Portfolio Manager × น้ำหนัก · จำนวนหุ้นคิดที่ USD/THB 33.97 (ECB 15 ธ.ค.)`). The
  wording "USD/THB 33.97" is not masked by the Privacy Lock (privacy.js masks `฿<number>`).
  The rate is printed as the share counts used it — at least 2 decimals, up to 4 (2026-12-17 check: ECB rates carry 3,
  e.g. 34.055, and `toFixed(2)` printed "34.05", so Target Allocation (฿) ÷ rate ÷ Close ($) worked by hand missed
  Est. Shares by up to 0.03 on a count of ~185 and 0.1 on ~650).

### Menu

`System Daily Trading` sits in the Portfolio group directly under `AI Portfolio Manager` (it was under Signals); its
page-title category is Portfolio. `nav-41` on every page.

### Calls I made this round

1. "เปลี่ยนเป็นเงินบาท" read as: baht amounts sized from the real value in AI Portfolio Manager, not the old dollar
   capital converted. **Reported back to the user.**
2. A held stock that is **not judged** and has a known weight states the plain band fact only — above the band it
   gets no "ไม่มีสัญญาณขาย" (nothing was judged, so that would read as an all-clear), no above marker, and stands in
   the not-judged line instead of the above-the-band line.
3. A REDUCE 50% or SELL whose weight is above the band is not marked "above the band — no sell signal": it has one.
4. The above-band marker is HOLD's own blue, wider — told, not ordered, so never an action's or the warning's colour.
5. Clearing the capital field while unlocked withdraws the amounts but keeps the stored capital; unusable text does
   the same. Under the lock a blank field keeps the stored capital in use.
6. The rate is stale-while-revalidate: an earlier day's rate is used until today's answers. When storage is blocked
   the rate is remembered for the visit.
7. Lowering a target inside its band (A 15 → 10, band 10–15) moves nothing; the band is not re-centred.

### Verification

- Engine 232 · PM 53 · page 525 checks, all passing; the whole project's 90 test files: 89 pass, the one failure
  (`thesis-glass-test.js`) fails on `HEAD` too and is unrelated.
- Mutation run: 735 mutants (505 kept from the earlier rounds + this round's), 716 killed at first; 17 of the 19
  survivors were real gaps and got a test each (PM unreadable under the lock must not show the typed capital · PM
  with no value must not fall back to the typed capital · a SELL / REDUCE above its band is not "above — no sell
  signal" · the rate when storage is blocked, sent as text, infinite, on an HTTP error, asked twice · the min field
  following its target · an armed reset called off by a band edit · two stylesheet rules · the rules card). The two
  left change nothing a person could see (a stored `day` that is not a date never equals today anyway · the stored
  rate replacing an equally old one in memory).
- The real page, headless, against a stand-in server with **made-up** PM answers and real closes: two GETs to PM, no
  write, no password header, the ECB rate read for real (33.97, dated 15 Dec), every amount `฿XXX` under the lock.
  Unlocked screenshots were built from the page's own HTML builders. **Not verified: the page against the user's
  real AI Portfolio Manager data** (that needs the password).

### After the independent review (2026-12-17)

A fresh reviewer read the round's diff with the three test files and ran its own scenarios. One finding was a real
wrong order; it and two statements on the page that were not true were fixed, each test first. The rest is listed.

**Fixed**

1. **The band of a stock depended on what else was held** (Important). The weights are rounded together for the
   totals (largest remainder, fourth round), and `band` was judged on that share. The odd basis point goes to
   whichever holding was cut the most, so PLTR at 9.996% of the portfolio (10.00%: on the bound, inside) was inside
   its band alone and **below it — with a `เติมกลับ` order of 5.01% ≈ ฿501,000 — beside an unrelated holding** of
   20.007%; at the upper bound 15.004% became "above"; and 9.994% (below) was lifted into the band. `band` is now
   judged on the stock's own weight to the basis point (`_own`), whatever else is held. The sums, the amounts to trade
   and `currentWeight` still come from the joint rounding. Six engine checks and two page checks (the reviewer's PM
   scenario); the page check was watched failing against the old line with exactly that ฿501,000 order.
2. **A stock with no weight entered could be topped up** when a target had a fraction of a basis point (12.345%) —
   the same cause, gone with the same change: counted at its target, its own weight is the target, inside the band.
3. **The rules card said two things that were not so:** "if the rate cannot be read there are no share counts" (an
   earlier day's rate is used, with its date — only with none at all are the counts left out), and that the
   Portfolio Value is "held stocks + cash waiting" (true for base `pm` only; the other two bases are named now and
   the holdings card is pointed to for the one in use). The comment above the PM read said no money reaches the
   page; `baseValue` does, and the comment says so.
4. One engine check claimed more than it ran ("a BUY, a WAIT and a WATCH alike" on a scan with no WATCH row): it now
   runs on scans that have all three.

**Left as it is — reported to the user**

- **A displayed weight can read 0.01 off the holdings chip** beside other holdings (9.99% on the row, 10% on the
  chip): the rows add up to the totals by design since the fourth round. With the band judged on the stock's own
  weight a row can therefore read `ถืออยู่ 9.99% อยู่ในช่วงโอเค 10–15%`, or `เติมกลับจาก 10% …` for a stock at 9.994%.
  The decision is right in both; only the hundredth differs. It needs a weight within 0.005% of a bound.
- **While the rate request is still on its way** (and no earlier rate is stored) the line already reads "could not
  read the rate — no share counts yet"; it corrects itself when the answer comes. Two page checks pin that wording.
- **A rate request that never answers is never retried during the visit** (no timeout): amounts stay without share
  counts until the page is reloaded.
- **An earlier day's rate has no age limit and its date is printed without the year.** A rate from last December
  reads like this December's. The date is shown, which is what the rules card now promises.
- A target typed with three decimals is accepted as typed (the engine rounds it to the basis point).
- Migration of renamed grades stretches the Model 7C band of the same name to hold the stored target (stored B 5 →
  5–10): the reviewer did not judge it; it is the call listed under "Target and OK band".

**After the fixes:** engine 238 · PM 53 · page 528 checks, all passing; the whole project's 90 test files: 89 pass
(`thesis-glass-test.js` as before).

## Sixth round — the same money as PM, kept results, alerts, an editable watchlist (2026-12-17)

The user, with two screenshots (this page 67.29% ฿2,998,144 invested / 32.71% ฿1,457,413 cash; AI Portfolio Manager
67.0% / 33.0%, ฿2,984,557 / ฿1,471,000):

> "เหมือนจะเป็นบั๊ก: ข้อมูลการลงทุน ให้ sync จากหน้า AI Portfolio เลย จำนวนเงินควรเท่ากัน ทั้งส่วนของการลงทุน และเงินสด /
> เมื่อกดเข้ามาที่หน้า system daily trading ไม่ต้อง load ดึงค่าทุกครั้งที่เข้ามาให้จำค่าเดิมเอาไว้ จะมีการดึงข้อมูลใหม่ก็ต่อเมื่อ
> กด 'Load Latest Data' หรือ เมื่อเข้ามาที่เมนูนี้ แล้วกด 'Refresh / Scan Signals' เท่านั้นพอ / ให้มีการ alert เมื่อครบทุกเงื่อนไข
> โดยให้เน้นแสดงทันที และค้างไว้ 3 วันแรกที่สัญญาณที่ต้อง action ครบ / ให้สามารถเพิ่มหรือลดหุ้นที่จะ monitor ได้ด้วย"

and chose (question dialog): Load Latest Data rescans **from any page**, in the background · on entry the page shows
what is kept and **re-reads PM quietly** (two GETs, no price) · the alert is **a banner on the page + a count badge on
the menu item** · **3 trading days** (a Friday signal stays through Tuesday).

Engine `sdt-7`, `system-trading-pm.js` `sdtpm-3`, new `system-trading-store.js` `sdts-1`; the page's five files tagged
`20261217-sdt-7`; menu `nav-42`; `data-snapshot.js` `snapshot-17`.

### The bug: the cards showed the totals after today's signals

The two cards (invested · cash) printed the engine's totals — the portfolio **after** carrying out today's BUY / SELL /
REDUCE / top-ups. AI Portfolio Manager prints what is held **now**, so the two never agreed while a signal was open.

- **The big number is now NOW.** With PM as the source it is **PM's own figures**: invested = 100 − PM's cash %, its
  amount = PM's sum of held foreign stocks (SGOV and stocks outside the watchlist included), cash = PM's cash
  (`viewOf` returns `investedValue` and `cashValue` beside `baseValue`). Typed by hand, it is the held weights plus
  the outside share. One decimal, as PM prints it.
- **Under it, a quiet line:** `หลังทำตามสัญญาณวันนี้ 68.3% · ฿…` — only when today's signals change it. With PM:
  now + Σ of each row's `deltaWeight` / `deltaAllocation` (a held stock with no known weight is skipped). Typed by
  hand: the engine's totals, as before.
- The table's cash row stays the model's figure (SGOV counts as cash there, fourth round); the card's cash is PM's,
  which excludes SGOV, so the two can differ by SGOV's weight. The card names its source.

### Kept between visits — no fetch on entry

New `public/system-trading-store.js` (loaded by the page and, lazily, by the menu on every page):

- **The last scan** (`sdt_scan_v1`: the cleaned series, failures, `scanAt`, `scannedAt`, the tickers) and **the last
  good PM read** (`sdt_pm_v1`: the view and when it was read) are kept in IndexedDB through `big-cache.js` (the
  series are too large for localStorage — see the snapshot-quota memory). Config, rate and alerts stay in
  localStorage.
- **Opening the page:** config → the kept scan and the kept PM read are drawn (`กำลังเปิดผลสแกนล่าสุดที่จำไว้…` for
  the moment it takes) → PM is re-read in the background (two GETs) and the page redraws with it. **No price and no
  rate are fetched.** A failed re-read keeps the last good one, with a line that says it could not be re-read.
  Nothing kept at all → an empty card that says the page does not fetch by itself, with the scan button.
- **`Refresh / Scan Signals`** fetches the closes, PM and the rate, draws, and keeps the new scan. A refresh where
  every ticker fails shows the error card; the kept scan stays kept.
- **`Load Latest Data`, on any page:** when it finishes a full load (`data-snapshot.js`, or the menu's fallback) it
  fires `portfolio-data-loaded` (not on a retry of the failed few). The menu loads the five scripts it needs
  (technical-indicators → engine → foreign-sleeve → PM → store, the same version tags the page loads — a test pins
  it) and calls `onDataLoaded()`: **on this page** it runs the page's own scan (the page redraws); **on any other**
  a background scan: closes + PM + rate → keep → scan → alerts. One background scan at a time.

### Alerts — the first 3 trading days of a signal that asks for a trade

- **Which rows:** SELL · REDUCE 50% still to do (not the "already at half" one) · BUY · a HOLD topped back up
  (`เติมกลับ`). WAIT (no cash) asks for nothing today: no alert. "Above the band" is told, not ordered: no alert.
- **Day 1 = the first close on which the condition behind the action held** (engine: `since` / `runBars` on each
  row — the unbroken run of closes ending at the latest one: SELL `Close ≤ SMA 200` · REDUCE `EMA 12 ≤ EMA 26` above
  SMA 200 · BUY / top-up all three entry conditions). An alert lasts while that run is 1–3 closes long and **ends
  when the close after its third day becomes final** (00:00 UTC of the day after it — call 1). A signal that already
  ran longer than 3 closes when first seen does not alert: it is not new. `alertDayOf` counts the day forward as
  later closes become final, so a kept alert reads `วันที่ 2 จาก 3` the next morning without a rescan.
- **Days are weekdays** for the clock: market holidays are not known (same as the rest of the page). A holiday inside
  an alert's three days ends it a day early on the clock (the menu badge goes) — and the next scan, which counts real
  closes, brings it back for its true third day (Christmas and New Year 2026 fall on Fridays). Never longer than
  three closes.
- **The banner** sits at the very top of the page, above the config bar: a glass card with a white ring, a pulsing
  red dot (still under `prefers-reduced-motion`), `สัญญาณใหม่ที่ต้องลงมือ N` with N in a red pill, and one item per
  alert in its action's colour — the badge, the ticker large, the grade, `วันที่ 1 จาก 3`, the close its condition
  first held on, `ยังไม่ยืนยัน` when unconfirmed. Each item links to its tile in the signals block, which carries a
  ring and a `ใหม่ · วันที่ 1/3` chip.
- **The menu badge:** a red count on `System Daily Trading` in the sidebar (on every page), read from
  `localStorage.sdtAlerts_v1`; it updates on `sdt-alerts-changed` (this tab) and the `storage` event (other tabs) and
  disappears at the next expiry by itself. The link's title / aria-label says the count; no money is in it.
- The list is **rewritten from every scan**: a stock tapped off the holdings, or a condition that broke, drops its
  alert at once.

### The watchlist can be changed

In `แก้ไขเกรด`, beside each stock a `×` (the last one cannot go) and below them a row: ticker + grade + `+ เพิ่มหุ้น`.
US tickers only (a letter first, then letters, digits or `-`, up to 10 — `BRK-B`; GOOGL is kept as GOOG, as the
watchlist already does), at most 40, no duplicates, SGOV refused (it is cash). A new stock
has no closes until the next `Refresh / Scan Signals` — the results say so (`ยังไม่มีราคาของ CRWD …`). The tickers are
stored only when they differ from the 19; `รีเซ็ตทั้งหมด` brings back the 19 too.

### Calls I made this round

1. Weekdays stand in for trading days on the clock (a holiday ends an alert a day early until the next scan brings
   it back — see Alerts).
2. A new alert needs a run of 1–3 closes; a signal first seen on its 5th close (e.g. the page was not opened for a
   week) does not alert.
3. A failed PM re-read on entry keeps the last good PM read and says so.
4. Opening the page fetches no rate either: the kept rate is used until the next scan.
5. A first visit with nothing kept shows the empty card — no automatic scan.
6. The card's cash (PM's, without SGOV) and the table's cash row (the model's, with SGOV) can differ.
7. The banner is a glass card with a white ring (not red: it also carries BUYs); red is kept for the count, as on
   the menu badge.

### Verification

Engine 264 · PM 62 · store 59 · page 571 · snapshot 56 checks, all passing. The real page in headless Chrome against
a stand-in server with **made-up** PM answers and real closes: first visit = the empty card, no `/api/ohlc`, PM read
twice · the scan button = 19 closes, the cards 66.3% / 33.7% = PM's own figures · reopened = the kept scan, no
`/api/ohlc` · Load Latest Data on Decision Journal = the five scripts loaded by the menu and a background scan (19
closes). No alert that day: every signal to act on had held for more than 3 closes (the shortest, a REDUCE, 5).

### After the independent review (2026-12-17)

A fresh reviewer read the round's code with the five test files and ran probes against them. Six findings were
fixed, each with a test watched failing first; five are left and listed.

**Fixed**

1. **Load Latest Data, then straight on to this page, lost the scan** (Important). The background scan runs in the
   page that heard Load Latest Data; clicking on to another page kills it, and this page then opened on the old
   scan. The menu now writes a mark (`localStorage.sdtScanDue_v1 { at }`) the moment Load Latest Data finishes, before
   any script loads; this page, on opening, scans when its kept scan is older than the mark (and clears it). The
   background scan no longer waits for the USD/THB rate it never used (it still fetches and keeps it).
2. **The "after today's signals" line could read 170% invested · −70% cash** (Important) when the buys were paid out
   of SGOV: PM counts SGOV as invested, the model spends it as cash. Net buying now moves at most PM's cash from cash
   to invested; the rest is SGOV → stock, invested on both sides.
3. **After Load Latest Data the cards trailed PM by one day's price move** (Important): `holding-revalue.js` marks
   PM's values to the new close and saves them 1.5 s after Load Latest Data — after this page (or the background scan)
   had read PM. On `holdings-revalued` the page reads PM again (two GETs); on another page the store reads it again
   and works the alerts out again from the kept scan. No price is fetched either way.
4. **A tab left open wiped newer alerts** (Important): every redraw rewrote the alerts from that tab's old scan, so
   another tab's Load Latest Data alerts vanished from the badge at the next filter tap. The alerts now carry the
   time of the scan they came from (`from`); an older scan's list never replaces a newer one, and a tab that hears
   (storage event) of a newer scan takes it up from what is kept.
5. **PM unreadable on a background scan, nothing kept** → the alerts were worked out from the hand-typed holdings and
   every SELL of a stock held in PM disappeared from the badge. Now the list kept stays as it was.
6. **The cards said "ตรงกับหน้า AI Portfolio Manager" while showing a read that could not be renewed** → they say
   `ตามที่อ่านจาก AI Portfolio Manager ครั้งล่าสุด (อ่านใหม่ไม่ได้)` then.

**Left as it is — reported to the user**

- A tap on Refresh in the split second while the kept scan is being read back can drop the kept PM read; if PM then
  cannot be read either, the hand-typed holdings are used for that scan.
- With **no foreign stock held** but cash entered in PM, PM prints 0.0% · 100.0% and this page "—".
- Holidays: see Alerts (the badge goes a day early, the next scan brings it back).
- The banner on a page left open does not move on to the next day by itself (the menu badge does); any redraw or scan
  catches it up.
- Typed by hand, stopping watching a held stock turns its weight into the model's cash.

**After the fixes:** store 71 · page 579 · snapshot 57 checks, all passing.

### Follow-up — no Est. Shares column · a calm card in the banner's place (2026-12-17)

The user's words:

> Est. Shares เอาออกได้เลย / เพิ่มcard ที่เน้นเรื่อง จับเจอสัญญาณ ซื้อหรือขาย ให้เน้นออกมา แล้วแสดงข้อมูลติดต่อกัน 3 วันเทรดดิ้ง
> .. ตรงนี้ฉันสั่งคุณไปแล้ว แต่ฉันหาไม่เจอนะ หรือ มันมี แต่ยังไม่เกิด เลยยังไม่แสดง

- **The table ends at `Target Allocation (฿)`** — 9 columns; the outside-the-watchlist and cash rows lose their
  empty last cell too. Share counts stay where the amount to trade is: the signal tiles (`ซื้อ 15% ≈ ฿150,000 ·
  26.23 หุ้น`) and the REDUCE / top-up notes under the ticker. The line under the table says the two target columns
  are the whole position after today's signals.
- **The banner was there, it had nothing to say.** Built in the sixth round, it shows only while a signal is in its
  first 3 closes; on 2026-12-16's real closes nothing was (MSFT SELL and AMZN REDUCE had held 5 closes, SHOP's BUY
  run 4 — only AMD's REDUCE was on day 1, and only for someone holding AMD). So it never appeared.
- **Now its place always holds a card after a scan.** With alerts running it is the red-ringed banner, as before.
  With none: a calm glass card, no ring, a still grey dot — `ยังไม่มีสัญญาณใหม่`, a line saying which signals come
  here, in red, for their first 3 trading days, and **the latest signal still standing**: the signal row (SELL ·
  REDUCE 50% not yet done · BUY · top-up) whose condition began most recently, with its badge, ticker, the close
  it began on and `พ้น 3 วันทำการแรกแล้ว · ยังอยู่ในบล็อกสัญญาณด้านล่าง`, linking to its tile. No signal at all →
  `ตอนนี้ไม่มีสัญญาณซื้อ / ขายค้างอยู่`. Before the first scan (nothing kept) there is no card, as before.
- My call: a calm card rather than a red one when nothing is new, so that red still means "new, act on this".
- No `?v=` bump: Vercel serves static files with `max-age=0, must-revalidate` here (no custom headers).
- page 587 checks · full suite 91/91, all passing.

## Seventh round — real trades: profit per round trip and in all (2026-12-17)

The user's words:

> หน้า system trade อยาก track ได้ด้วยว่า กำไร ขาดทุน แต่ละไม้เท่าไหร่ แล้วรวมทั้งหมด กำไรขาดทุนเท่าไหร่ / เพราะประเด็นคือ
> จุดเข้า อาจจะเข้าไม่ได้ตามราคาจริงๆ แล้วก็ จำนวนที่เข้าก็ ไม่ได้เป็น % เป๊ะๆ

Their four answers: keep the fills **with Decision Journal** · one ไม้ = **a round trip** (first buy until sold out,
the REDUCE 50% and top-ups in between included) · money = **the baht the broker really took / paid** · show **price
vs the signal**, **win rate / average per round trip** and **the system, exactly**. Phase 2 (a whole-portfolio replay of
"the system, exactly", signals not acted on included) comes after this round.

### Where a fill lives

A fill is a trade in Decision Journal's own document (`GET/PUT /api/portfolio?doc=journal` — no new API, the 12-function
limit stays) with three extra keys: `source: "sdt"` · `thb` (the broker's baht, fees included, required > 0) · `signal`
(`{ date, close, action, thb, shares }` of the scan row it came from, or `null`). `price` is the real USD price per
share, `currency: "USD"`, `fee: 0` (the fee is inside `thb`). `DecisionJournal.mergeItems` keeps whole objects, so the
journal page saving its own changes keeps these keys; its fifo still reads `qty` / `price`. **This is the only thing
the page writes** — AI Portfolio Manager is still read only (tests pin both).

### The math (`public/system-trading-ledger.js`, pure)

- **Round trip** per stock: starts when 0 shares are held and one is bought, ends when sold back under 1e-6 shares.
  Fills are ordered by date, and within one stock's day in the order typed (`createdAt`) — so a sell-out and a buy-back
  on the same day are two round trips — unless that order would sell shares not yet held, then that day's buys go
  first (Decision Journal's rule). A sell beyond what is held is refused when typed; one found in the data (written
  elsewhere) counts up to what was held and is warned. Only a JS number or a plain decimal string is a number
  (`"0x10"`, `"1e2"`, `"Infinity"`, `" "`, `[]` are not — the fill is skipped with a warning, never read as 0).
- **Closed:** `pnl = baht received − baht paid` — exact, in the broker's money. **Open:** what was sold so far
  realizes at the average baht cost; what is held is marked ≈ `shares × last kept close × ECB USD/THB` (labelled
  ≈ and with the close's date and the rate). No close or no rate → the open profit is "not known", and the total
  shows the realized part only — never a partial sum.
- **% = profit ÷ all the baht bought in that round trip** (my call; the card says so).
- **Win rate** over closed round trips only (sign after rounding to the satang) · average win / loss in ฿ and %.
- **Against the signal**, per fill with a signal: price `slip` — buy: price ÷ close − 1, sell: 1 − price ÷ close (+ =
  worse) · size = `thb ÷ signal.thb`. Averages on the card.
- **The system, exactly**, per round trip whose every fill has a signal and whose stock has a close: in USD, price
  only — real (real shares × real prices) · at the signal's closes (real shares) · the system's sizes (the signal's
  buy shares; a sell takes the same fraction of the system's own holding as the real sell took of the real one —
  my call: SELL / REDUCE sizes come from PM's weights, so the signal's own sell shares would not close the system's
  round trip). The gap is split into a price part and a size part.

### The card (`public/system-daily-trading-trades.js`)

Slots `#sdtTrades` (the card) and `#sdtTrForm` (the form) after the results. The card: the total large and in its
sign's colour, the split realized / floating, the basis line · the win rate as dots (won green · lost red · even
hollow) and in words · the averages against the signal · one row per round trip (held first, newest first), opening
to its fills (date · side · shares · price · baht · against the signal · แก้) and the comparison with the system ·
warnings for fills that could not be counted · journal trades of watched stocks not yet tagged, with
`นับเป็นของระบบ` · `+ บันทึกไม้`.

- **From a signal tile:** each tile has `บันทึกว่าทำแล้ว` → the form with today, the stock, the side, the signal's
  close as the price and the system's share count (the engine's, to 2 decimals, as on the tile), the baht blank with
  a hint `≈ shares × price × rate`. The signal is kept with the fill only if the stock and side were not changed.
- **Typed by hand / counted in from the journal / an edit that changes the stock or the side:** the signal is the last
  kept close before the day traded (the close the system acted on), with no action or size — so price slip still
  counts, size does not — and only when that close is the trading day before, or the one before that (a holiday
  between). A kept scan that ends earlier, or none kept → `null` (a weeks-old close would show a slip that never
  happened).
- **The day of a fill** is the US trading day — New York's date (03:00 in Bangkok is still the evening before there).
  The form starts at it, says `วันที่ซื้อขาย (เวลาสหรัฐ)`, and refuses a later day in US time.
- **Checks:** date (≤ today, US time) · ticker · shares, price and baht > 0 (`validity.badInput` and anything not a plain
  number are refused, never read as 0) · selling more than held that day is refused with how many are held and a
  `ขายหมด (N หุ้น)` button · a sell of a stock with no buy in the record says to record the old buy first (stocks
  held before the record began) · an edit or delete that would leave a later sell short is refused · baht more than
  25% away from shares × price × today's rate asks once more (`ยืนยันบันทึก`) and is then kept as typed.
- **Saving** (the journal page's own rule): queued one at a time → GET the server's copy fresh → merge by id (newer
  `updatedAt` wins) → copy back every document key this page does not know (`haLaunchedAt` of the home action box) →
  item and size checks → PUT → GET again to see it there; if another device's copy won, sent once more. Until then
  the fill waits in `localStorage.sdtJournalPending_v1`, is already counted on the card, which says
  `ยังไม่ถึงเซิร์ฟเวอร์ N ไม้ — why` with `ส่งอีกครั้ง`; the next open sends it. A server copy that cannot be read
  or has the wrong shape is never written over. "Saved" (`บันทึกไม้ X แล้ว` · `ส่งถึงเซิร์ฟเวอร์แล้ว`) is said only
  once the server has it.
  - **One queue for every tab** of this browser: each write is what is stored ∪ what this tab holds (by id, the newer
    wins) — a fill another tab queued is never written over, and is sent with this tab's. A queue that cannot be
    written to localStorage (full, blocked) is said on the card: `เก็บไว้ในเบราว์เซอร์นี้ไม่ได้ … ไม้ที่ค้างจะหาย`.
  - **Only `{ data: null }` is "no journal yet"**, and only until this page has read or written a journal with
    something in it. An answer without the `data` key, or a later `null`, is an error — a PUT on it would write the
    whole journal over with this page's fills.
  - **Sent list:** a fill the server confirmed moves to `localStorage.sdtJournalSent_v1` (≤ 200) and is looked for once
    more on the next open — Decision Journal open in another tab may still write a copy it read before the fill
    arrived. One the server no longer has (or has older) is queued again; the list is then emptied.
- **The form keeps the keyboard:** `ขายหมด` is always in the form, shown or hidden in place, and the baht hint follows
  the shares and price as they are typed — the side, the stock, the day or a refusal never rebuild the form.
- **Edit / delete:** `แก้` on a fill · delete takes two taps and writes the journal's tombstone (other devices do not
  bring it back). Counting a journal trade in keeps its `fee` (Decision Journal's own profit uses it; the baht already
  has it).
- **Privacy Lock:** baht, share counts and dollar amounts are `฿XXX` / `XXX` / `$XXX`; prices, percentages and the
  win rate stay · edit / count-in are disabled (`ปลดล็อกก่อนแก้ไม้`) · a form opened before the lock — a stored
  fill's or a new one with typed numbers — closes when it comes (one opened under the lock stays: it was drawn
  masked) · `ขายหมด` is disabled under the lock (`ปลดล็อกก่อนเติมจำนวนที่ถือ` — it would put the share count in the
  field) · a form opened from a tile is not filled with the system's share count · no ฿ in a title or aria-label.
- **Redraws:** the card is rewritten only when what it shows changed (typing a weight or rescanning the same closes
  does not touch it); the form only when it opens, closes or the lock changes — what is half-typed stays.
- **Decision Journal page:** a fill tagged `sdt` shows a `System Trading` chip, and its แก้ / ลบ become one link
  `แก้ที่หน้า System Daily Trading` (`/system-daily-trading#sdtTrades` — the card scrolls into view once read); the
  page also refuses to edit or delete one, so the baht never goes stale. Its fifo and stats are unchanged.

### Calls I made this round

- % on the baht bought in the round trip · the floating part at the ECB rate, marked ≈ · a hand-typed fill takes the
  close before its day as its signal · the system's sell = the same fraction of its own holding · the 25% baht check
  asks, never refuses · a sell of a stock bought before the record began is refused until its buy is recorded.
- After the independent review (below): the US date for a fill's day · the close-before window (the trading day
  before or the one before that) · an edit that changes the stock or the side falls back to the close before, like
  a new hand-typed fill (a change of date keeps the signal — a late fill of the same signal is a real cost) · the lock
  closes every form opened before it (this replaces "a new form keeps what was typed") · the same-day order above ·
  only plain decimals are numbers · the sent list is checked once, at the next open.

### After the independent review (2026-12-17)

An Opus reviewer read the round without my notes. What it found and what changed (each with a test that failed first):

- **A server answer without `data` was read as an empty journal** — the next save would have PUT a journal holding
  only the new fill (every entry and trade gone). Now an error; so is `null` after a journal with items was seen.
- **Two tabs wrote over each other's waiting fills** (and a successful save wiped a fill another tab queued while it
  was on its way). Now one queue: stored ∪ this tab.
- **A queue localStorage refused was silent** and the card still said "saved". Now said, and "saved" waits for the
  server.
- **Decision Journal in another tab could write an older copy over a confirmed fill** — the sent list.
- **Choosing ขาย / the stock / the day rebuilt the form** (the keyboard went away mid-word). Now in place.
- **A weeks-old kept close became a hand-typed fill's signal** · **the default day was this computer's date** ·
  **a buy edited into a sell kept its BUY signal** · **counting a trade in zeroed its fee** · **ขายหมด showed the
  real share count under the lock** · **a new form's typed numbers stayed visible under the lock** · **a journal
  trade with a non-number showed NaN** · the ledger's same-day order and number parsing (above).
- Seen, not changed (outside this page): Decision Journal's own page treats `data: null` the same way when it saves.

### Known limits (this round)

- The journal page's realized profit for these fills is still its own fifo in USD; the baht profit is on this page.
- "The system, exactly" is per round trip — the signals that were not acted on are Phase 2.
- The fills share the journal document's 900 kB limit (a fill is ~400 bytes).
- The sent list is looked at once, on the next open: an older copy written over a fill after that is not caught.

**Tests:** ledger 93 · page 677 · journal view 777 checks, all passing; the whole suite (92 files) passes; mutation
runs on the trades card (16 + 1 + 29 after the review), the ledger and the journal page (4) all killed.

## Calls I made (the spec was silent)

1. **EOD only:** a daily bar counts once it is final — from **00:00 UTC of the day after its date** (07:00 Thai
   time). Not earlier: `/api/ohlc` only asks Yahoo for day D once the UTC date has passed D, and before that its
   server cache can still hold a bar of D saved while the session was open. Finality is judged **once, when each
   answer arrives**, against the server's own `fetchedAt` (a CDN copy or the server's backup is older than its
   arrival; this computer's clock is only the fallback when the stamp is missing). The page stores the cleaned
   series and redraws from the scan's moment — a redraw hours later never turns an intraday bar into a close.
2. **Short history (SPCX 128 bars, CBRS 148 on 2026-12-16):** SMA 200 cannot be computed. A non-held stock
   without SMA 200 cannot be BUY (it cannot meet `Close > SMA 200`); it shows WATCH with the reason. A held stock
   without SMA 200 is not judged at all since the fourth round: HOLD at its weight, `HOLD · สัญญาณไม่ครบ` (the
   third round judged it on the EMA rule alone; before that it was SELL).
3. **No data at all for a ticker:** non-held → WATCH "no data"; held → HOLD "no data" (keeps its weight, so its
   cash is not handed to something else on a failed fetch). A **BUY or top-up that a stock with no data could have
   taken cash from is marked "unconfirmed"** (`ยังไม่ยืนยัน`): the engine re-runs the queue as if every missing
   stock with room (not held, or held below its cap) had loaded, qualified and ranked first in its grade; anything
   that would get less is flagged, and the failed-load line points at it. Without this a stock that only got in
   because a better-ranked one failed to load would then be kept as a holding.
4. **Different last dates:** each ticker uses its own latest valid close. The page's EOD date is the newest one;
   a ticker behind it is marked with its own date.
5. **Target weight of a HOLD stock** = the weight the user typed, else its grade cap (second round — see above);
   plus its top-up, if it gets one (third round).
6. **Qualifies but no cash left** → its own state, WAIT (`รอเงิน`), with the note "passes, cash is fully
   allocated" (second round — it used to be WATCH).
7. **Est. Shares** = allocation ÷ close, 2 decimals (fractional shares) — since the fifth round the allocation is
   baht, so it is allocation ÷ (close × USD/THB). The column itself went on 2026-12-17 (user's call); the same
   formula still gives the share counts in the signal tiles and the REDUCE / top-up notes.
8. **Privacy Lock:** capital, allocation and share counts are the user's money → masked while locked (`฿XXX` since
   the fifth round, `$XXX` before), and the capital field is blank with a placeholder. Prices, percentages and
   signals stay visible.
9. **Wording:** the action words BUY / SELL / REDUCE / HOLD / WATCH appear because this page's spec asks for them. The
   site-wide "no buy/sell wording" rule still applies to every other page.
10. **Scan on page load**, then on the button (until the sixth round — since then the page opens on the kept scan
    and fetches only on the button or Load Latest Data). Changing capital or holdings recomputes from the loaded data
    without refetching. One scan at a time: a second tap joins the running one.
11. **Capital while locked:** the stored capital is hidden, so typing does not replace it keystroke by keystroke;
    the new number is saved when the field is committed (blur / Enter). An emptied field keeps the stored value.
12. **A held stock with fewer than 26 bars** has no EMA 26 either: it stays HOLD and the row says it cannot be
    judged yet (since the fourth round the same holds for every held stock with fewer than 200 bars).
13. **Second-round defaults nobody asked for by name:** a stock whose stored grade no longer exists falls back to
    its Model 7C grade, and if that is gone too, to the last grade · the weight of a stock that is not held is
    ignored · weights (%) are not masked by the Privacy Lock (they are percentages; $ amounts still are) · a SELL
    row shows what was held (`ถืออยู่ 30%`) · ROC is an entry condition only, so it is never the reason for a
    SELL or a REDUCE (since the third round it is named in one place: why a HOLD below its cap is not topped up).

## Known limits

- **SPCX and CBRS cannot be BUY yet** — 129 and 149 trading days of history on 2026-12-16; SMA 200 needs 200
  (roughly early March 2027 for CBRS, late March 2027 for SPCX). Their tiles show `SMA 200 —`. Whether to let a
  stock in without SMA 200 is the user's rule to change, not the page's.
- **The latest US close appears from 07:00 Thai time** (00:00 UTC of the next day — call 1). With the provider
  fix it no longer waits for Yahoo to publish the bar's own close.
- **If the quote cannot vouch for the bar** (no session times in Yahoo's answer, quote stamped on another day or
  before the session's end, an illiquid stock whose last trade came before the bell, `^VIX` / `^VXN`) the bar
  stays out, exactly as before the fix. In that case the old residual gap remains: an intraday copy of that day
  saved in the server's cache by another feature (a backtest with an end date past today, run during the session)
  would survive the merge and be served after midnight UTC as if it were a close.
- **The filled close is Yahoo's last regular price**, which can differ by a cent from the official close Yahoo
  publishes later; the next fetch replaces it. A last trade stamped exactly at the bell but printed before the
  closing cross would pass for a few seconds — this page ignores a bar until 00:00 UTC anyway.
- **One weekend a year the "same clock time" is an hour off** (daylight saving changes between Friday's session
  and Monday's): in autumn Friday's close is not filled (waits for Yahoo), in spring a quote from Friday's last
  hour that never updated again would pass.
- **Screen-reader polish not done:** the ▲ / ▼ / ลบ buttons do not name the grade they act on, a disabled ลบ
  cannot be focused to hear why, and the reset button's "tap again" text is not announced.
- **Config lives in this browser only** — the typed capital, grades, targets, bands and the hand-typed holdings:
  another device starts from the defaults. Holdings read from AI Portfolio Manager are the same on every device.
- **After a trade the PM page must be updated** (the stock's value there, and the cash): this page only reads, so
  until then the same REDUCE 50% or top-up shows again.
- **PM's weights move with prices** (holding-revalue marks them to the last close). Since the fifth round a holding
  that drifts inside its OK band needs nothing; only below the band is a top-up asked for, and above it the row just
  says so. A stock already cut to half its target still shows a small REDUCE 50% again when it drifts above that
  half while EMA 12 ≤ EMA 26 (the user: no minimum).
- **The money is PM's when PM is the source** (fifth round): baht, the value the weights are measured against × the
  weight. Typed by hand, it is the capital typed in baht. Share counts use the ECB's daily USD/THB — a reference
  rate, not the broker's; with no rate there are amounts and no share counts.
- **The exchange rate is fetched by the browser from frankfurter.dev** — a network that blocks it gets baht amounts
  without share counts (the rest of the page does not depend on it).
- **The watchlist is editable since the sixth round** (19 by default, up to 40, US tickers only) — kept in this
  browser only, like the rest of the config.
- **Results are as fresh as the last scan** (sixth round): opening the page draws what was kept; only
  `Refresh / Scan Signals` or `Load Latest Data` fetches new closes.

## Tests

- `node scripts/system-trading-engine-test.js` — rules, each boundary on its own, Scale Out 50% (SELL / REDUCE to
  half the cap / top-ups before entries), held stocks that are not judged, holdings outside the watchlist, data
  problems, unconfirmed BUYs and top-ups, real weights, holdings above 100%, the user's grades and their order, the
  OK bands (each bound on its own, bands that are missing or not valid), capital in another currency than the closes.
- `node scripts/system-trading-pm-test.js` — AI Portfolio Manager's two answers → percentages: which rows count,
  the three bases and why, GOOG + GOOGL, no value, outside / SGOV, and the one value handed back (`baseValue`).
- `node scripts/system-daily-trading-page-test.js` — rendering (signals block, REDUCE 50% to do / already done,
  top-ups and why one did not happen, not judged, outside row), the holdings card in every state, and the page
  driven like a browser (taps, typing, weights, grade edits with focus, lock / unlock, retry, clock moving on,
  server stamp vs. this computer's clock, the PM read: two plain GETs, slow, failing, stale, switching the source),
  storage and its migration, menu and route; since the fifth round also the bands on every surface, baht amounts
  from PM's value or the typed capital, and the USD/THB rate (cached, stale, missing, late, refused). The fetch is a
  stub: PM's answers are made-up rows and the rate is a made-up number.
- `node scripts/market-data-last-close-test.js` — the provider's fill conditions on fixtures shaped like Yahoo's
  real answer (no network).
- `node scripts/system-trading-ledger-test.js` (seventh round) — round trips open / closed, partial sells, same-day
  order, dust, oversells and broken fills (warned, never silent), no close or no rate (floating not known as a whole),
  win rate, slip signs, size, the system exactly, the add / edit checks, input never mutated. The page test drives the
  trades card against a stubbed journal server (made-up fills): save · fail · wait · resend · edit · count in · delete ·
  lock; the journal view test pins the chip, the link and the refusals.
