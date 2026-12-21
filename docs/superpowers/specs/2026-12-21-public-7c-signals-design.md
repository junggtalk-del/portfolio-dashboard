# Public Model 7C signals page for phones (2026-12-21)

## What the user asked for

> "ทำหน้าใหม่แบบ ให้เปิดบน mobile โดยไม่จำเป็นต้องมี login เพื่อที่ให้คนอื่นๆ ใช้หน้านี้ได้ทุกคน เห็นข้อมูลเหมือนกันหมด
> โดยให้แสดงข้อมูล หุ้นจาก model7C ที่เข้าเงื่อนไข ไม่จำเป็นต้องแบ่งเกรด ถ้าเข้าเงื่อนไข ไม่ว่าจะขาขาย ขาซื้อหรือขา reduce50%
> ก็ให้ขึ้น บอกทุกวัน"

Then: "แค่บอกว่า สัญญาณ ซื้อ หรือ ขาย หรือ reduce (ให้เข้าใจว่า มีอยู่ เพราะถ้าเล่นตามระบบ ลงมาแบบนี้ แปลว่าก่อนหน้าควร
มีหุ้นนี้อยู่)" · "ตรงวันที่ ทำให้เป็น ปุ่มไฟตามสี เขียว ส้ม เหลือง 3 ปุ่ม ขึ้นปุ่มละวัน" · "ถ้าเข้าใจตรงกัน ก็จัดไปเลย".

## Goals

- One page anyone can open on a phone with no password. Everyone sees the same signals.
- It shows **signals** (the day something happened), not each stock's standing zone. Kinds: ซื้อ · เติมกลับ · ลด 50% · ขาย.
- It reads as if the visitor **followed the system all along**. A ลด 50% or ขาย means the system holds that stock, so the
  page says "ระบบถืออยู่ → ขายครึ่งหนึ่ง / ขายทั้งหมด".
- No grades, no weights, no money. The user's own holdings never appear.
- Each signal stays on the page for 3 trading days. Three lights show the day: day 1 green, day 2 orange, day 3 yellow.
  Only that day's light is on; the other two are dim.

## Non-goals and anti-goals

- No login, no Privacy Lock, no menu into the app (the page stands alone).
- Never show baht, weights, grades, or which stocks the user holds (the settings copy carries `holdings` and `weights`:
  only `tickers` leaves the server).
- The 7C rules are not changed.
- BTC / ETH are left out (the user can ask for them later).

## The signals (my call, played back and accepted)

For each stock, walk its daily closes from the first bar that has an SMA 200, starting with nothing held. Use the same
zone tests as the BTC / ETH card (`system-trading-crypto.js`): SELL close ≤ SMA 200 · REDUCE EMA 12 ≤ EMA 26 and
close > SMA 200 · BUY all three (EMA 12 > EMA 26, close > SMA 200, ROC 63 > 0) · HOLD otherwise.

| Held now | Zone today | Signal | Held after |
|---|---|---|---|
| nothing | BUY | ซื้อ | full |
| half | BUY | เติมกลับ | full |
| full | REDUCE | ลด 50% | half |
| full or half | SELL | ขาย | nothing |
| anything else | | none | unchanged |

- Only the newest signal of a stock counts. It is on the page while its day is 1–3. The day = the stock's own final
  closes from the signal's bar to its newest bar, counting both. A market holiday has no bar, so it never uses up a day —
  the same count as the full page's `runBars`. (Changed after the review: the first version counted weekdays, which
  dropped a signal early over Christmas and New Year.)
- The page's close date = the newest final close across the list. A stock whose closes stop before it is listed as
  "ราคาไม่อัปเดต", never given a signal from old closes.

## Approaches

1. **The server works it out once and the CDN keeps it (chosen).** `GET /api/ohlc?mode=7c` reads the stock list from the
   settings copy (`sdt_settings_main`, tickers only), fetches each stock's daily closes with the same provider,
   computes the signals, and answers with `cache-control: s-maxage=900, stale-while-revalidate=86400`. Everyone within
   the cache window gets the very same answer, and a phone makes one request.
2. Each phone fetches every price and computes. Same code, but 20–40 requests per visit on a phone, and a fetch that fails
   on one phone makes its page differ from the others. Dropped.
3. The user's computer publishes a snapshot when it scans. The page goes stale on days the user does not open the app.
   Dropped.

No new `api/*.js` file: the mode lives in `api/ohlc.js` (already public). The computation is a pure module
`lib/public-7c-signals.js`, shared by the handler and its tests.

## The page — `/model7c`

```
สัญญาณ Model 7C · ราคาปิด 18 ธ.ค.

🟢 ซื้อ
  CRWD   $412.30   ● ○ ○
  AVGO   เติมกลับ  ○ ● ○
🟠 ลด 50%
  LLY    ระบบถืออยู่ → ขายครึ่งหนึ่ง   ● ○ ○
🔴 ขาย
  AMD    ระบบถืออยู่ → ขายทั้งหมด     ○ ○ ●

อีก 16 ตัวไม่มีสัญญาณใหม่ (พับไว้)
คำนวณเมื่อ … · ไม่ใช่คำแนะนำการลงทุน
```

- Lights: three dots in a row, day 1 green, day 2 orange, day 3 yellow. The lit one has an `aria-label` "วันที่ N จาก 3".
- A day with no signal says "วันนี้ไม่มีสัญญาณใหม่".
- Stocks the server could not fetch are named ("ดึงราคาไม่ได้: X, Y"). An empty list or an unreadable settings copy says so.
- Mobile first, the site's glass-card look, Thai copy, no ฿ anywhere.
- Files: `public/model7c.html` · `public/model7c.js` · `public/model7c.css` · Vercel rewrite `/model7c` before the
  catch-all (the local server already maps clean URLs).

## Calls I made

- Page path `/model7c`. Only the current day's light is lit (not filling up day by day).
- The stock list is the settings copy the computer's System Daily Trading page already sends up. Editing the watchlist
  there changes this page.
- 15 minutes of CDN cache. A new close shows within about 15 minutes of becoming final.
- Grouping order: ซื้อ (with เติมกลับ) · ลด 50% · ขาย. Inside a group: newest signal first, then A–Z.

## Verification

- Pure module tests: each signal kind, a REDUCE never seen on a stock the system never bought, SELL from half, top-up,
  only the newest signal, the trading-day count across a weekend and a holiday, day 4 drops it, a stale stock, bad input
  never read as 0.
- Handler tests: tickers only (holdings / weights never in the answer), a failed fetch is named, the cache header, no
  password needed, a missing settings copy.
- Page tests in a small DOM: groups, lights, empty day, failures, no ฿, no title / aria-label carrying money.
- The full suite green · an Opus reviewer over the change · a phone-width screenshot.
- No commit until the user says "push git".

## After the independent review (2026-12-21)

Fixed, each with a test that failed first:

1. **Holidays.** The day is counted in the stock's own closes (`rowOf(...).eventBars`), not weekdays. A ขาย on Wed 23 Dec
   with the market shut on Fri 25 Dec is still day 3 on Mon 28 Dec.
2. **Yahoo down.** No stock with a close → `503 prices-unavailable`, `cache-control: no-store`, so the CDN never keeps a
   page that says "no signals" when nothing was fetched. Some stocks failed → the answer is cached 60 s, not 15 minutes,
   and the page says "ไม่มีสัญญาณใหม่ในหุ้นที่ดึงราคาได้" instead of "วันนี้ไม่มีสัญญาณใหม่".
3. **Cache bypass.** Only exactly `?mode=7c` is worked out. Any other query → `400 bad-query` (cached an hour). Anything
   but GET / HEAD → `405`. A warm instance keeps a full answer in memory for 5 minutes (`makeHandler`).

Deferred (minor, not fixed):

- No overall deadline: a very slow Yahoo can still run past the function's 60 s, and the settings read has no timeout.
- A 24-hour symbol (BTC-USD) in the list would move the page's close date and hide the other stocks' signals. Not
  possible today: the full page's `cleanTickers` drops crypto before the list is saved.
- Test gaps: the `?mode=7c` dispatch with deps, `HISTORY_DAYS`, `readDocDefault`, the retry click, the 30-minute reload,
  escaping of quiet / failed names, the retry button tag.
- A reload after 30 minutes that fails replaces good content with the error · no busy state on the retry button.
- "settings-unreadable" shows the same error as any other failure.
- `KIND["constructor"]` passes the kind filter (should use `hasOwnProperty`) · a "฿" in a code comment.

Behaviour the reviewer left to the user (kept as built, listed for the user):

- A signal stays on days 2–3 even if the zone has already changed again.
- A stale stock shows no signal (it is named under "ราคาไม่อัปเดต").
- The price shown is the latest close, not the signal day's close.
- The whole watchlist (tickers only) is public.
- Day numbers follow the data date (Mon morning in Thailand still shows Friday's close).
- 15-minute CDN cache · a bar counts once 00:00 UTC of the next day has passed.
- 800 days of history fetched per stock.
