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
Est. Shares. SELL rows red, REDUCE 50% orange, BUY green, HOLD blue/neutral (a topped-up HOLD has a green edge).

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
7. **Est. Shares** = allocation ÷ close, 2 decimals (fractional shares).
8. **Privacy Lock:** capital, allocation $ and share counts are the user's money → masked while locked
   (`$XXX`), and the capital field is blank with a placeholder. Prices, percentages and signals stay visible.
9. **Wording:** the action words BUY / SELL / REDUCE / HOLD / WATCH appear because this page's spec asks for them. The
   site-wide "no buy/sell wording" rule still applies to every other page.
10. **Scan on page load**, then on the button. Changing capital or holdings recomputes from the loaded data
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
- **Config lives in this browser only** — capital, grades, caps and the hand-typed holdings: another device starts
  from the defaults. Holdings read from AI Portfolio Manager are the same on every device.
- **After a trade the PM page must be updated** (the stock's value there, and the cash): this page only reads, so
  until then the same REDUCE 50% or top-up shows again.
- **PM's weights move with prices** (holding-revalue marks them to the last close), so a holding bought at its cap
  drifts a little under or over it: under → a small top-up is asked for when it passes all three conditions (the
  user chose no minimum); over → a plain HOLD that says it is above the cap. In the same way a stock already cut to
  half its cap shows a small REDUCE 50% again when it drifts above that half while EMA 12 ≤ EMA 26.
- **The money is this page's own:** `≈ $` and shares come from Total Capital (USD, typed here) × the weight — not
  from the value of the portfolio in AI Portfolio Manager. The signals block says so when PM is the source.
- **The 19 tickers are fixed** — grades and caps are editable, the list itself is not.

## Tests

- `node scripts/system-trading-engine-test.js` — rules, each boundary on its own, Scale Out 50% (SELL / REDUCE to
  half the cap / top-ups before entries), held stocks that are not judged, holdings outside the watchlist, data
  problems, unconfirmed BUYs and top-ups, real weights, holdings above 100%, the user's grades and their order.
- `node scripts/system-trading-pm-test.js` — AI Portfolio Manager's two answers → percentages: which rows count,
  the three bases and why, GOOG + GOOGL, no value, outside / SGOV, and that no money is in the view.
- `node scripts/system-daily-trading-page-test.js` — rendering (signals block, REDUCE 50% to do / already done,
  top-ups and why one did not happen, not judged, outside row), the holdings card in every state, and the page
  driven like a browser (taps, typing, weights, grade edits with focus, lock / unlock, retry, clock moving on,
  server stamp vs. this computer's clock, the PM read: two plain GETs, slow, failing, stale, switching the source),
  storage and its migration, menu and route. The fetch is a stub: PM's answers are made-up rows.
- `node scripts/market-data-last-close-test.js` — the provider's fill conditions on fixtures shaped like Yahoo's
  real answer (no network).
