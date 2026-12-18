# System Daily Trading — Model 7C signals for BTC and ETH, signal only (2026-12-18)

## Intent

The user asked (Thai):

> "ต้องการให้มีสัญาณ model7C กับ BTCUSD กับ ETHUSD ด้วย แต่เนื่องจากไม่ใช่หุ้น จะทำได้อย่างไรบ้าง"

The /home box retired earlier the same day (`2026-12-18-model7c-only-design.md`) watched BTCUSD and ETHUSD with the
old three rules. Model 7C is now the only system, so the two coins need Model 7C signals of their own.

### The user's answers (2026-12-18)

1. **Signal only** ("สัญญาณอย่างเดียว"). The zone and its alert, with no %, no money and no size. Nothing is taken
   from the stocks' cash, and the user sizes a coin trade themselves.
2. **Daily bars, every day** ("ทุกวัน 7 วัน"). A coin's own daily bars are used: a UTC day, weekends included. One bar
   is one calendar day, so SMA 200 ≈ 200 days and ROC 63 ≈ 9 weeks. The 3 alert days are calendar days.

Model 7C's rules are unchanged: EMA 12/26, SMA 200, ROC 63 and Scale Out 50%. The rules are the user's.

## Approaches

- **A card of their own, with alerts in the existing list (chosen).** The coins are not rows of the stocks'
  watchlist. Grades, weights, the board, the table, the money base, share rounding and the trades ledger are
  untouched. A coin's alert shows wherever a stock's does: the page banner, the menu badge, /home and /signals.
- Coins as "no money" rows in the stock watchlist (dropped). Every engine path would need a branch (weights,
  apportion, staleness, the weekday calendar), and the stocks' signals would be at risk.
- A separate /crypto-signals page (dropped). It would duplicate the scan and alert plumbing, and the user wants
  the signals in one place.

## Design

### Zones (`public/system-trading-crypto.js`, `window.SystemTradingCrypto`, `sdtc-1`)

The module is pure. It uses the engine's `cleanSeries` and the same EMA/SMA arrays as the stocks. There is no
holding, so each zone says what the rules mean in both cases, and the user picks the one that applies.

| Zone | When | If held | If not held |
|---|---|---|---|
| SELL | Close ≤ SMA 200 | ขายทั้งหมด | รอ |
| REDUCE 50% | EMA 12 ≤ EMA 26, Close > SMA 200 | ลดให้เหลือครึ่งหนึ่ง | รอ |
| BUY | EMA 12 > EMA 26, Close > SMA 200, ROC 63 > 0 | ถือต่อ, or เติมกลับ if cut before | ซื้อ |
| HOLD | EMA 12 > EMA 26, Close > SMA 200, ROC 63 ≤ 0 | ถือต่อ | ยังไม่เข้าใหม่ |
| none | fewer than 200 bars, or no data | สัญญาณไม่ครบ | — |

- **`since`** is the first bar of the zone's unbroken run.
- **`day`** counts calendar days from `since` to the close, inclusive. A bar Yahoo left out does not shift it.
- **Alerts** come from SELL, REDUCE and BUY on days 1–3, never from HOLD. An alert ends when day 4's close is final:
  `expiresAt = dayMs(since) + 4 days`. The record is `{ticker, kind, label, since, last, bars, expiresAt, cal: "7d"}`.
  It has no grade, weight or money.
- **Calendar-day counting** is in the engine: `alertDayOf` steps by calendar days for `cal: "7d"`. The stocks still
  count weekdays. The engine VERSION stays `sdt-7`.

### Data

- **Fetch.** `/api/ohlc?symbol=BTC-USD` and `ETH-USD` go in the same fetch queue as the stocks. They are stored as the
  coins' own part of the scan, `sdt_scan_v1.crypto`: `{v, series, ats (server fetchedAt per coin), tried (when each
  coin was last asked for), failed, cached, scannedAt}`.
  - A coin that fails keeps its old series and its old `ats`, but its `tried` moves to now.
  - If no coin brings anything, the kept part stays as it was, with `tried` and `failed` updated. With nothing kept, the
    part is empty (no series, `scannedAt` 0) but still records the attempt.
- **Refresh rule.** `cryptoNeedsScan(rec, now)` is true when a coin was neither fetched (`ats`) nor tried (`tried`)
  since today's 00:00 UTC. It is judged by fetch or attempt time, not bar date, so a day Yahoo leaves empty, or a coin
  that fails, is asked for once a day, not on every visit. `needsScan` for the stocks is unchanged.
- **The coins cannot be added as stocks.** `TickerOps.add` refuses BTC-USD, ETH-USD, BTCUSD, ETHUSD, BTC and ETH with
  `why: "crypto"`, and `cleanTickers` drops them from older settings.
- **Market data fix** in `lib/backtest/marketDataProvider.js`, for 24-hour markets only (session ≥ 86,340 s):
  - Yahoo sometimes sends a bar with `close: null`. It now takes the next bar's open, but only if that bar is exactly
    86,400 s later and its open is inside the bar's range ±5%.
  - A day Yahoo sent but left empty is held back: the cache's mid-day copy cannot fill it. A wholly empty day (17 Dec
    2026 for BTC and ETH) is dropped, and no bar is invented.
  - Stocks are unchanged.

### Alerts: one list, two parts (`sdtAlerts_v1`)

- **`writeAlerts(stockItems | null, from, crypto?: {items, from})`.**
  - Each part is kept with its own scan time: `from` for the stocks, `cryptoFrom` for the coins.
  - A writer that does not pass the coins' part keeps it. This covers the page's stock redraw, the background scan's
    `alertsFrom`, `onRevalued`, and /home and /decision-journal, which never load the crypto module.
  - Passing `null` for the stocks keeps the stocks' part.
  - Each part is refused on its own when what was kept is newer.
- **No skips.** A coin alert is never skipped: there is no บันทึกว่าไม่ทำ for a coin. This holds in `isSkipped` and in
  the menu's copy of that check in `app-navigation.js`.
- **`alertsInfo`** returns `from` and `scanned` for the stocks alone, and `cryptoFrom` apart. A coins-only write (for
  example /signals while AI Portfolio Manager is unreadable) leaves `scanned` false. /home then lists the coin alerts
  and says the stocks were never scanned here; it never says "no new signal" for stocks nobody judged.

### Where it shows

- **/system-daily-trading**: the card `#sdtCrypto`, right under "สัญญาณซื้อ / ขายวันนี้".
  - One tile per coin: the coin's name and close, its zone badge, "ใหม่ · วันที่ N จาก 3" while it is an alert, what
    the zone means if held and if not held, why, the three checks, SMA 200, ROC 63 and since when.
  - A tile flags a stale close: "ยังไม่มีราคาปิด {expected} จากแหล่งข้อมูล — ใช้ราคาปิด {date}".
  - The card needs no holdings. It shows while AI Portfolio Manager is still being read, and under the error card.
  - If the scan kept on the device has no coins yet, the card says so and offers Refresh. Opening the page fetches
    nothing. If the coins were tried and none came, the card says the fetch failed this time.
  - The banner lists coin alerts too, as "BTC · คริปโต · วันที่ N จาก 3", with no grade, linking to the tile.
  - The rules card has a paragraph for the coins.
  - Nothing in the card is money, so Privacy Lock has nothing to hide.
- **/signals**: a crypto section under the stocks.
  - It shows even when AI Portfolio Manager blocks the stocks' list.
  - Coin alerts are written whatever stops the stocks' alerts, including the two-sets split, because the coins depend
    on no settings.
  - When only the coins are out of date, the page fetches the two coins alone. This happens on weekends and on Monday
    mornings.
  - When a coin alert is live and no stock has one, the calm line reads "หุ้นวันนี้ไม่มีสัญญาณ".
- **/home** and the **menu badge** read the same list.
  - A coin shows its name (BTC) and the label คริปโต in place of a grade.
  - The subtitle adds "คริปโต 3 วันแรก (นับทุกวัน)". The footer gives the coins' scan time apart from the stocks'.
- **Load Latest Data on any page.** The menu's background scan loads `system-trading-crypto.js` (`SDT_SCRIPTS`, 6
  pairs), so its scan fetches the coins too.

### Versions

- The five sdt files and the new module are tagged `20261218-r10-sdt-7`. The crypto module is `sdtc-1`.
- Other tags: `nav-46`, `sg-5` (signals.css `sg-2`) and `hs-3`. The engine and store tags on /home and
  /decision-journal moved with them.

## Non-goals

- No size, %, money, baht, share or coin count for the coins. They do not enter the stocks' cash or weights.
- No บันทึกว่าไม่ทำ or บันทึกว่าทำแล้ว for coins, and no ledger.
- No change to Model 7C's rules or to the stocks' signals. With the crypto module removed, the stocks' signals,
  table and banner draw the same; the rules card always carries the coins' paragraph.
- No new `api/*.js` files.

## Known effects

- **Backtests may move slightly.** BTC Backtest numbers can shift a little, because the mid-day bars from the cache
  that were standing in for missing closes are gone.
- **17 Dec 2026 is missing for BTC and ETH.** Yahoo sent that bar wholly empty, so it stays out until Yahoo fills it.
- **First-visit edge on /signals.** On a first visit where every stock fails, coins that were fetched are kept only if
  a scan is already kept. They are not shown on that visit.
