# Price Chart page (/chart) — a menu of its own, any symbol, Model 8 / 7C signal arrows

Date: 2027-01-01 · approach picked by the user in chat ("ทาง ก. ลุยเลย") · scope picked: items 1 + 2 ("ทำ 1 + 2 ก่อนเลย")

## Intent and why
The user: "เอาส่วนของ price chart ขึ้นมาเป็นเมนูใหม่เลย ของเดิมก็ให้อยู่ไปนะ แต่อยากให้มีเมนูใหม่เป็นกราฟเลย เพราะ จะได้
เวลาใช้งานต่อไป จะมาใช้ที่นี่ ไม่ใช่ tradingview แล้ว".

They want to stop opening TradingView. Their TradingView screen (shared in chat) shows what they use it for:
- one symbol at a time, typed into a search box
- EMA 12 / 26 and long SMAs on daily candles with volume
- B / S arrows from their own Pine script ("Jung Alert – EMA Crossover System")

The Price Chart on `/asset/<SYM>` (2026-12-31, commit 3ba3361) already has the chart part: timeframes, candles, volume, full
screen, the EMA / SMA lines and the Model 8 / 7C chip. It lacks two things, which the user picked for this round:
1. Type any symbol. Today the menu only lists PM-held stocks, BTC and ETH.
2. Arrows on the candles showing the system's signals.

## Goals
1. A new sidebar item opens `/chart`, a page that is the chart and little else.
2. Any symbol Yahoo knows can be opened. It can be typed freely or picked from a suggestion list.
   - `/chart/<SYM>` opens that symbol and can be bookmarked.
   - The page remembers the last symbol opened.
3. Arrows on the daily candles. Each arrow is the signal `/model8` shows on that day for a stock, or the one the System Daily
   Trading crypto card shows for BTC / ETH.
4. The chart on `/asset` keeps working as it does today and gets the same arrows. It is one chart component, so it gives one
   answer everywhere.

## Non-goals (this round)
- Drawing tools, RSI pane, price alerts, bar replay, comparing two symbols.
- Arrows on intraday timeframes.
- A view based on what the user really holds. That is System Daily Trading's job.
- Searching Yahoo's symbol directory. The page uses lists plus free typing only.
- Any change to the Model 8 / 7C rules.

## Anti-goals (a failure even if it "works")
- An arrow that says something different from `/model8` for the same stock and day.
- A chart that needs the portfolio data to draw. A stock the user does not hold must show fully.
- A guessed half-lot arrow when QQQ's prices are unknown.
- Money or ฿ anywhere on the page, or in a `title` / `aria-label`.

## Constraints
- Lightweight Charts 5.4.0, vendored in `public/vendor/lightweight-charts/`. `createSeriesMarkers` is in that build. Never a CDN.
- Arrows come only from the existing rule code, with no copy of the rules:
  - stocks: `AssetChartModel`, whose `badgeOf` is pinned equal to `lib/public-8-signals.js rowOf`, over `Model8Rules`
  - BTC / ETH: `SystemTradingCrypto.scan`
  - `model8-rules.js`, `system-trading-engine.js` and `system-trading-crypto.js` are not edited.
- Behind the app password, like every other menu page (`api-auth.js`). `/api/ohlc` itself stays public.
- `?v=` is bumped on every public file that changes.
- The nav tag goes from `nav-56` to `nav-57` in every html that loads `app-navigation.js`.
- `nav-56` joins the list of old tags the tests reject.
- CRLF files stay CRLF: `asset-page.js`, `api/ohlc.js`, `marketDataProvider.js`, `app.js`, `portfolio-core.js`.
- Tests live in `scripts/*-test.js` and the whole suite passes.

## Approaches (picked: ก)
- **ก. A new page `/chart` that reuses the existing chart component (picked).**
  - Adds a symbol box that accepts any symbol.
  - Arrows are added inside the chart component, so `/asset` gets them too.
  - The page does not depend on the portfolio snapshot.
- ข. The new menu opens `/asset/<SYM>` in a chart-only mode.
  - Less code.
  - Rejected: the Asset page is built around snapshot data, so a non-held symbol shows mostly empty cards.
  - It would also change the page the user asked to keep.
- Writing a second chart from scratch. Dropped: two charts that can disagree.

## Design

### Page and menu
- Routes: `/chart` and `/chart/<SYM>` serve `public/chart.html`. Add the Vercel rewrite and the `server.js` route, the same way
  `/asset` is served.
- Sidebar item (my call on name and place): group "Mission Control", last, after Macro Dashboard:
  `{ p: "/chart", i: "🕯️", t: "Price Chart" }`.
  - Not right after Home: "Nasdaq Trend right after Home" is an earlier user decision that a test pins.
  - `/chart/<SYM>` highlights the same item and uses the same page title, so the menu's path matching treats `/chart/…` as
    `/chart`.
- Add a `PAGE_META` entry:
  - title: "🕯️ Price Chart"
  - subtitle: "กราฟราคา · พิมพ์ชื่อหุ้นตัวไหนก็ได้ · ลูกศรสัญญาณ Model 8 / 7C"
- Layout: the usual shell (sidebar and top bar). Below it:
  - the chart card, which takes most of the viewport height
  - the symbol box, which sits inside the card's header (my call, so the symbol can be changed in full screen, where only
    the card shows)
  - full screen works as it does today

### Symbol box
A text input with a suggestion list under it. Groups, in this order, each shown only when it has entries:

| Group | What it lists |
|---|---|
| "หุ้นใน AI Portfolio Manager" | The rows the Asset menu lists: `isHolding` and foreign-stock, from `snapshot.portfolioHoldings.data`. Each keeps its `providerSymbol`. |
| "Watchlist ของ System Daily Trading" | `tickers` of the last System Daily Trading scan in this browser (`sdt_scan_v1`, read through BigCache). Missing means no group. |
| "คริปโต" | BTC (Yahoo `BTC-USD`) and ETH (Yahoo `ETH-USD`). |
| "ดัชนี" | QQQ. |
| "เปิดล่าสุด" | The last 8 symbols opened, kept in localStorage, newest first. |

- Typing filters the list. Enter, or choosing an entry, opens the symbol. Typed text that is not in the list is opened as it is.
- Normalising typed text:
  - trim and uppercase
  - allowed characters are `A–Z 0–9 . ^ -`, length 1–15. These are exactly the characters `/api/ohlc` keeps
    (`normalizeBacktestSymbol`).
  - anything else is not requested, and the box says why
  - **No `=` (my call, builder check).** The server strips it, so `EURUSD=X` would reach Yahoo as `EURUSDX`. FX and futures
    trade nearly around the clock and would be judged by the stock close, which could put an arrow on an open bar. Letting
    them in means editing the shared provider, which is out of scope.
- Aliases:
  - `BTC`, `BTCUSD`, `BTC-USD` open BTC (Yahoo `BTC-USD`)
  - `ETH`, `ETHUSD`, `ETH-USD` open ETH (Yahoo `ETH-USD`). `/api/ohlc` answers 404 for `ETHUSD`.
- A symbol with no daily bars from `/api/ohlc` shows one message in the chart area:
  "ดึงราคาของ X ไม่ได้ — ไม่มีชื่อนี้ หรือแหล่งราคาขัดข้องอยู่", with a "ลองใหม่" button. It is not added to "เปิดล่าสุด".
  - This is my call from the builder check. `/api/ohlc` answers 502 with no bars both for an unknown symbol and for a Yahoo
    outage, 429 or timeout. One honest message covers both, and `api/ohlc.js` is not edited.
- Opening a symbol sets the address to `/chart/<SYM>` with `history.replaceState` (my call: bookmarks work and Back does not
  walk through every symbol tried).
- Starting symbol, in order:
  1. the symbol in the path
  2. the last symbol opened
  3. the first PM holding
  4. QQQ
- **No currency label this round (my call, builder check).** Prices show as plain numbers, as the chart does today. The daily
  answer of `/api/ohlc` has no `currency` field, and adding one means editing that public, CDN-cached endpoint. Never a ฿ sign.

### The chart on /chart
The existing `AssetChart` with everything it has today:
- 15m 1h 4h 12h D W M
- candles and volume
- EMA12 · EMA26 · SMA200 · SMA225 toggles
- full screen
- the Model 8 / 7C chip, which works for any symbol, held or not

### Arrows
**Stocks (Model 8).** An arrow sits on daily close *d* when `/model8` would show a signal on *d* as its day 1. In code terms,
`rowOf(ticker, closes up to d, QQQ closes up to d)` has `event.date === d`.

| Kind | Arrow | Where | Tone |
|---|---|---|---|
| BUY | ▲ ซื้อ | below the bar | buy (green) |
| HALF | ◑ ครึ่งไม้ | below | half (light green) |
| TOPUP | ▲ เติมกลับ | below | buy |
| REDUCE | ◐ ลด 50% | above | reduce (amber) |
| SELL | ▼ ขาย | above | sell (red) |
| HALFSELL | ▼ ขาย · ครึ่งไม้ | above | sell |

The tones are the chip's.

**BTC / ETH (7C).** An arrow sits on daily close *d* when `SystemTradingCrypto.scan` on closes up to *d* gives zone BUY,
REDUCE or SELL with `since === d`. That is the crypto card's day 1. HOLD gets no arrow.

**Which closes.** The chart's own daily bars, using only bars closed at the payload's `fetchedAt` (`cleanSeries`, the same as
the chip). Today's unfinished bar never gets an arrow.

**Where the walk starts.** At the first close that has an SMA 225 in the chart's data (1500 days requested).
- Early arrows can differ from what `/model8` showed back then, because `/model8` reads 1000 days.
- The walk's position agrees again after its first full sell.
- This is accepted and noted in the chart's rules text.

**QQQ.** The chart already asks QQQ once per visit for the chip, and the arrows reuse that answer.
- With QQQ unknown there are no HALF / HALFSELL arrows at all.
- The arrow toggle's title then says "QQQ: ยังไม่รู้ราคา — ยังไม่แสดงลูกศรครึ่งไม้".
- No half arrow is ever guessed.

**Timeframes.**
- D: the arrow goes on its own bar.
- W / M: the arrow goes on the bar that contains its date. Several in one bar stack in date order.
- 15m – 12h: no arrows.

**Toggle.** "ลูกศร" sits beside the line toggles. It is on by default and remembered with the hidden lines, in the same stored
prefs.

**Readout.** When the crosshair is on a bar with an arrow, the readout adds its label, e.g. "▲ ซื้อ · Model 8". Markers have no
tooltip of their own. (My call.)

**Both pages.** `/chart` and `/asset` show the arrows.

**Speed.**
- Arrows for 1500 daily bars are ready within about 300 ms on a desktop. The builder check measured a plain replay of every
  prefix at about 250 ms per symbol in Node.
- They are worked out once per symbol and daily answer, not on every redraw or timeframe switch.
- The builder may compute them incrementally rather than replaying every prefix, as long as the parity test below holds.

## Verification
- **Parity (the anti-goal guard).** On random price series with a QQQ series, the stock arrows equal a replay of
  `lib/public-8-signals.js rowOf` on every prefix. The same holds with QQQ missing, which gives no half arrows. BTC / ETH arrows
  equal a replay of `SystemTradingCrypto.scan` on every prefix.
- **Real case, DDOG** (closes through 2026-12-31). The builder check replayed `rowOf` on every prefix with the local price cache.
  It found the 1000-day and 1500-day histories give identical arrows from mid-2025 on. The walk's arrows include:
  - 2026-04-20 HALF (with QQQ known)
  - 2026-05-01 BUY
  - 2026-08-17 REDUCE
  - 2026-09-23 TOPUP
  - 2026-11-02 REDUCE
  - 2026-11-04 SELL
  - no arrow on 2026-12-31

  Half arrows depend on QQQ and are checked by the parity test, not hard-coded.
- **Page tests:**
  - the symbol in the path
  - the aliases and bad input
  - an unknown symbol (message, not added to recent)
  - the recent list capped at 8
  - no snapshot (chart still draws; the PM group is hidden)
  - no SDT scan (Watchlist group is hidden)
  - the start-symbol order
  - the nav item on every page and the nav tag
  - no ฿ in any `title` / `aria-label`
  - `/asset` still passes its existing chart tests
- **Screenshots** at 1280 and 390 wide, of `/chart/DDOG` and `/chart/BTC`, arrows on D and W.
- Run the whole suite, then a final whole-branch review by an independent reviewer.
- No commit until the user says "push git".

## Left to the builder
- How the code splits into files. A pure, Node-tested module for the symbol list and normalising is expected, following
  `asset-chart-picker.js`.
- The suggestion list's exact look, sizes and keyboard handling (up and down, Enter, Esc).
- Marker sizes, and the exact short labels if a label crowds the bars on phones. Tone and direction as above are fixed.
- How arrows are computed, within the speed target and the parity test.
