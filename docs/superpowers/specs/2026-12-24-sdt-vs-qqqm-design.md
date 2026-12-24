# System Daily Trading — QQQM bought and held, a third line on "พอร์ตจริง vs พอร์ตตามระบบ" (2026-12-24)

Part of the real-vs-system card (`docs/superpowers/specs/2026-12-19-sdt-real-vs-system-design.md`). Small change.

## The user's words

> หน้า System Daily Trading ส่วนของ พอร์ตจริง vs พอร์ตตามระบบ ให้มี อีกกราฟคือเทียบกับ QQQM แบบซื้อแล้วถือด้วย

Asked "a third line in the same chart, or a separate chart?" — the user chose **แบบ ก: a third line in the same chart**
("แบบ ก ลงมือได้เลย").

**Why (my reading, offered to the user and not corrected):** to see whether either portfolio beats simply holding QQQM.

## Approaches

- **ก — a third line in the existing chart (chosen by the user).** Three lines on one scale from 100: which is higher
  reads at a glance.
- ข — a separate chart under the existing one. Its own scale; the eye has to move between two charts. Not chosen.
- (How it is computed — my call) **In the browser from closes the card already handles**, not written into the book: a
  bought-and-held line is a pure price ratio, so the permanent book and the server doc do not change. Storing it in the
  book would add a field to every day and a validator change for no new information.

## The design

- **The line**: QQQM bought on D0 with the same start value and held. Index from 100 on every day the chart has (D0 and
  every book day): `100 × close(D) × rate(D) ÷ (close(D0) × rate(D0))` — in baht with the same ECB rate as both
  portfolios.
- **Money in / out** buys / sells QQQM the same day at the same price, so its time-weighted return is that price ratio
  whatever the flows — the formula above is exact, not an approximation.
- **No cost, no dividends** (my call): both portfolios started without paying anything, and the card already says
  `ไม่รวมปันผล` for both.
- **A close only from that very day** (my call, 9arm class 5): the series' close ON D, else the close the book kept for D
  (÷ the splits after it, like every kept close); otherwise that point is a gap. Never an earlier close standing in for
  D: an extra close not refreshed since would otherwise draw a flat line that looks current.
- **The headline**: a third number beside คุณ and ระบบ — `QQQM ถือเฉย ๆ +x.xx%`, percentage only (the benchmark has no
  money of its own, so no ฿ and nothing for Privacy Lock to mask), taken **on the same day as the verdict** (`asOf`).
  Unknown that day → `—` and the line `ยังไม่มีราคาปิด QQQM ของวันที่ <asOf> — กด Refresh / Scan Signals`.
- **The verdict stays คุณ vs ระบบ** (my call): the user asked for a comparison line, not a new judge.
- **Prices**: QQQM is fetched with the other outside closes on Refresh / Scan Signals (`/api/ohlc`, back to D0, kept in
  BigCache `sdtPortCloses_v1`); when QQQM is in the watchlist the kept scan's series is used. Opening the page still
  fetches nothing (round six). QQQM never holds up writing a book day — it is not one of the book's tickers.
- **The chart**: the QQQM line is grey (`--sdt-watch`) and dotted, drawn under the other two — not red / green (those
  mean loss / gain here), and distinct from you (blue, solid) and the system (yellow, dashed). Legend `QQQM <idx>`; the
  chart's aria-label names all three.
- **Not changed**: the book, the server doc and its validator, the verdict, past runs' summaries, the 7C rules.

## Versions

`system-trading-port.js` sdtp-1 → sdtp-2 · `system-daily-trading-vs.js` sdtv-1 → sdtv-2 · the stylesheet changes, so the
page's six files move together to `20261224-r13-sdt-7`, the menu's `SDT_SCRIPTS` follows, and every page loads the new
menu (`nav-49`).

## Verification

- TDD, pure module first: the dates match `valuesOf` · the index in baht · a missing close ON a day is a gap (not the
  earlier close) · a deposit does not move it · the kept start close (with a split) when the series is shorter · no D0
  close / no rate / junk closes → nulls, never 0.
- The card: the third line and its legend, the headline number on `asOf`, `—` + the note when unknown, QQQM fetched on
  refresh only, never ฿ in a title / aria-label.
- The whole suite green · an independent Opus reviewer · headless screenshots at 1280 and 390.
- No commit until the user says "push git".

## After the independent review (2026-12-24)

An Opus reviewer ran the change. It confirmed:

- `valuesOf` is unchanged: identical to HEAD on 20,000 random runs.
- `benchOf` matches an independent version written from this spec.
- A real portfolio holding only QQQM, with flows, gives the same time-weighted line.
- The book's PUTs are byte-identical to HEAD with QQQM absent, priced by value, unpriced, or held.
- Opening the page makes no price calls.

Fixed (its test failed first):

- **The legend and the aria-label took QQQM's last known point; the headline took the verdict's day.** After Load Latest
  Data on another page, with no Refresh yet, the headline said `—` while the legend showed an older day's value beside
  today's lines. Both now say QQQM on the headline's day (`asOf`), or `—`. The dotted line itself still ends at its
  last known point.

Known limits:

- **QQQM can stay `—` forever in one case.** All three must hold:
  - QQQM is in the watchlist, so the kept scan has it and the card does not fetch it.
  - The run is older than the scan's window (~420 days).
  - QQQM was not held or ordered at D0, so no close was kept.

  In that case no D0 close exists anywhere. It cannot happen before about February 2028. Fix if it comes up: fetch
  QQQM when the scan's series does not reach D0, or keep QQQM's D0 close in the run.
- A QQQM split is recorded in the run only when a portfolio holds QQQM. It matters only for kept closes, which is the case
  above.
- **Daily path.** When the kept scan moves on without Refresh / Scan Signals on this page (Load Latest Data elsewhere),
  QQQM shows `—` plus the note until Refresh. This follows the page's rule that opening it fetches no prices. A QQQM
  the user holds outside the watchlist already holds the book up the same way.
