> **ยกเลิกแล้ว 2026-12-28** — ผู้ใช้: "ตัด Dip ออกไปได้เลย ไม่เอาแล้ว" หลัง backtest 10 ปี (docs/backtest/2026-12-28-*) · โค้ดถูกถอยกลับทั้งหมด เหลือแค่ส่วนอ่านข้อมูลเก่า (validator รับ keep · สมุดพอร์ตไม่เติมคำสั่ง DIP / DIPSELL ที่ค้าง) · เก็บไฟล์นี้ไว้เป็นประวัติ

# Model 7C — Dip buying (2026-12-26)

## The user's request (verbatim)

> เพิ่มเติมเงื่อนไขให้ model7C เป็นการซื้อหุ้น Dip ซึ่งจะซื้อเฉพาะหุ้นเกรด A และ B เท่านั้น (ห้ามซื้อเกรด C) เมื่อราคาลดลง >= 35%
> จากจุดสูงสุด 1 ปี และยังไม่มีไม้ Dip ค้างในหุ้นตัวนั้น ขนาดไม้เริ่มต้น 4% ของ NAV ต่อไม้ เมื่อซื้อแล้ว ติดธง `armed` เมื่อราคาปิด >
> `SMA 200`; ขายออก 100% ของไม้ Dip เมื่อเคย `armed` แล้วและราคากลับมา <= `SMA 200`

Their answers to the open questions (AskUserQuestion, 2026-12-26):

| Question | Answer |
|---|---|
| A dip tranche is open and the main rule later says BUY: how does the dip count? | **นับรวมในเป้าเกรด**: the main BUY fills the stock up to its grade target *including* the dip (A 15%: dip 4% + 11% more) |
| After a dip exit, while the close is still ≥ 35% below the 1-year high: when may a new dip be bought? | **ต้องรีเซ็ตก่อน**: only after a close above the −35% line on or after the exit day, then a fresh drop to −35% |
| Cash is short: where does a dip come in the queue? | **Dip ใช้เงินที่เหลือหลังสุด**: held top-ups → new entries → dips |
| Where does the rule apply? | **ทุกที่ที่เป็น 7C**: System Daily Trading (signals, alerts, /home card 1, /signals, menu badge) · พอร์ตตามระบบ · the public /model7c page. Decision Journal's frozen judge (m7c-1) is not touched. |

Then: "ลงมือได้เลย" after the design was played back. After the builder check, one more answer: a stock that still holds its main part when it reaches −35% → **ยังไม่ซื้อ Dip จนกว่าส่วนหลักหมด** (a DIP only on a stock not held at all; once the main part is sold and the close is still under the line, the DIP comes the next close).

## Why

The user wants Model 7C to also buy deep drops in quality names (grades A/B), with an exit of its own that does not
fire while the stock is still under its SMA 200 after the buy — the main rule alone would sell such a buy the next day.

## The rule (exact)

Constants: `DIP_DRAW = 35` (%) · `DIP_SIZE = 4` (% of NAV) · `DIP_GRADES = ["A", "B"]` · `HIGH_BARS = 252`.

- **High 1 ปี** = the highest final close of the last 252 bars, the latest included (closes only, like every other 7C
  input). Fewer than 252 bars → no high → no dip signal (my call: SPCX has 136 bars today).
- **drawPct** = (close ÷ high − 1) × 100. The dip line is `drawPct <= −35`.
- **Dip buy (kind `DIP`)**: the stock is not held at all (no main part, no dip — the user, after the builder check) · grade is A or B · drawPct ≤ −35 · no open dip tranche in the stock · *reset satisfied*: no
  earlier dip exit, or some close on or after the last exit day had drawPct > −35. Size: `min(DIP_SIZE, cap − what the
  stock is counted at after the main rule, cash left after every main buy)` (nothing over the grade target; a partial
  size is a signal, like a partial BUY). Several dips short of cash: grade order, then the deepest drawPct first, then
  the watchlist order (my call).
- **armed**: some close on a date *after* the dip's buy date is above SMA 200.
- **Dip sell (kind `DIPSELL`)**: armed and the latest close ≤ SMA 200 → sell all of the dip tranche.
- **The main rule with an open dip tranche** (w = the stock's whole weight, d = its dip part, d ≤ w):
  - band, top-up and BUY are judged on w (the dip is inside the grade target)
  - SELL zone (close ≤ SMA 200): the main part goes; the dip part stays unless it is a DIPSELL. A stock whose whole
    holding is its dip part has no main SELL (nothing to sell) — it reads HOLD with note `dip`.
  - REDUCE zone: target = `max(d, min(w, cap ÷ 2))` — never below the dip part (Grade B: dip 4% = half of 8% → the REDUCE
    sells all of the main part)
  - unjudged (no SMA 200): as today
- Alerts: `DIP` and `DIPSELL` run 1–3 trading days like the others; a stock can carry a main alert and a dip alert at once.

## How the system knows a dip tranche

- **Real portfolio** (System Daily Trading, /home, /signals, the menu badge): from the fills the user records from a
  `DIP` / `DIPSELL` signal tile (Decision Journal trades, `source: "sdt"`, `signal.kind`). Inside the stock's open round
  trip: dip shares = Σ `DIP` buys − Σ `DIPSELL` sells (never below 0, never above the round trip's shares); its buy date =
  the date of the first `DIP` buy of that tranche. The tranche closes when its shares reach 0 or the round trip closes
  (a ขายหมด) — that fill's date is the stock's last dip exit. A dip bought without recording it is an ordinary holding.
  - Its weight now = dip shares × the latest close × USD/THB ÷ AI Portfolio Manager's base value, never above the stock's
    weight (PM's share counts are never updated — the builder check) · no rate → the dip's baht cost ÷ the base value.
  - A `DIPSELL` fill closes the whole tranche (baht fills never net the shares to exactly 0).
  - Kept for every reader as `sdtDips_v1` in localStorage (the `sdtSkips_v1` pattern): written by whoever read the
    journal (the full page's trades card, /signals), read by every scan (page, background scan, /signals).
- **พอร์ตตามระบบ**: from its own book — trades with `why: "DIP"` / `"DIPSELL"` replayed like every other trade.
  Book days already written are not recomputed; the rule acts from the first book day written after deploy.
- **/model7c (public)**: walked from the closes, like every other public signal (nothing held at the start).

## Surfaces

### System Daily Trading (/system-daily-trading)
- Engine (`system-trading-engine.js`, VERSION `sdt-8`): `scan` takes `dips: { TICKER: { weight, since } }` (weight = % of the portfolio) and
  `dipExits: { TICKER: "YYYY-MM-DD" }`. Each row gains `high252`, `drawPct` and `dip`:
  `null` | `{ open: true, since, weight, armed, action: "DIPSELL" | "HOLD", runSince, runBars, deltaWeight, deltaAllocation,
  deltaShares }` | `{ open: false, action: "DIP" | "WAIT", reason?, since, runBars, deltaWeight, deltaAllocation, deltaShares }`.
  Row `weight / allocation / shares / delta*` stay the whole position (main + dip); `row.dip.delta*` is the dip part.
  `totals.counts` gains `DIP` and `DIPSELL`. `alertsOf` emits the dip alerts.
- Price history fetched: `days=760` (was 420) so the 252-bar high, SMA 200 and the armed / reset look-back cover ~1 year.
- Table: a column "จาก High 1 ปี" (drawPct) and notes for the dip state (ไม้ Dip ค้าง · armed / ยังไม่ armed).
- Signals block: a dip tile per dip signal (its own id and `data-kind`), on the buy or sell side; บันทึกว่าทำแล้ว opens the
  fill form tagged `DIP` / `DIPSELL`; บันทึกว่าไม่ทำ works the same as other kinds. A main SELL with an open, unarmed dip is
  a partial sell (the main part), not ขายหมด.
- The rules card gains a paragraph on Dip (no banned copy: `/EMA12\/26 · SMA200/`, `/กฎ [123]/`).
- AI Portfolio Manager write (r14 writer): a `DIP` buy adds shares like a BUY · a `DIPSELL` sells the dip shares.

### /home card 1 · /signals · menu badge
- Labels: `DIP` = "ซื้อ Dip" (buy tone) · `DIPSELL` = "ขาย Dip" (sell tone). /signals passes the dips to its own scan.

### พอร์ตตามระบบ (`system-trading-port.js` · VERSION `sdtp-3`)
- `systemState` keeps `dip: { TICKER: { shares, since } }` and `dipExits` from the book's trades; `stepSystem` hands them
  to the engine and writes `DIP` (buy, `row.dip.deltaShares`) and `DIPSELL` (sell, the dip shares) orders; a main `SELL`
  order keeps an unarmed dip's shares (`keep`). Fills, cost and next-close timing as today.

### /model7c (`lib/public-7c-signals.js` · VERSION `p7c-6`, `public/model7c.js`)
- The server reads `config.gradeOf` and the grade caps from the settings copy to know which stocks may dip — grades are
  still never sent to the page (a dip signal does tell a viewer that stock is not Grade C).
- The walk gains the dip events; the track record's slot holds the dip as `4 ÷ cap` of the slot (A ≈ 27% · B = 50%),
  counted inside the slot like the private rule. The "since 22 Dec" line is recomputed with the rule.

## Non-goals
- No dip for BTC / ETH (no grade) · Decision Journal's judge stays m7c-1 · no new `api/*.js` file · no change to the
  existing 7C conditions.

## Constraints (project-wide, from earlier rounds)
- Pure engines, ES5 in `public/*.js`; nothing that is not a number becomes 0.
- No ฿ in any `title` / `aria-label`; money stays under the Privacy Lock.
- localhost writes the same server rows as prod: never record real fills or start a comparison on localhost.
- Version tags: the sdt files share one tag ending in `sdt-8`; nav tag bumps on every html that loads the menu.
- No commit until the user says "push git".

## Left to the builder
- Copy of the table/tile lines, CSS for the dip chips (reuse buy/sell tones), test fixtures.
