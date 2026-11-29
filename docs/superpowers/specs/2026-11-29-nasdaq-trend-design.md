# Nasdaq Trend: design (2026-11-29)

## What this is and why

The user follows trends: they add to or trim their AI / Nasdaq exposure based on trend, and **they make that decision themselves**. This page shows only the history of each indicator as a line, so the direction is visible at a glance.

The page carries no recommendation:
- no "should hold X%"
- no state word (uptrend / downtrend)
- no score
- no comparison with their portfolio

It replaces the **Adaptive Position** page, which the user found too dense and no longer opens. The ESP32 desk display gets 2 pages for the same data, and a settings menu for choosing which pages to show.

## Approved scope (from the 2026-11-29 conversation, after 3 mockups)

**Kept**
- **NDX line with its 50-day and 200-day moving averages.** Red shading marks the days NDX closed below the 200-day line.
- **A 2-row condition strip** under the chart, one cell per day: "NDX above the 200-day line" and "NDX above the 50-day line" (green = above, red = below).
- **5 fear charts:** VXN · VIX · VVIX · VIX÷VIX3M · Equity Put/Call. Put/Call is drawn as a thick 5-day-average line over a faint daily line. Every chart has dashed reference lines.
- **Click a fear chart to compare it with NDX.** This opens a modal: NDX (with its MAs and the red shading) on top, the chosen indicator below, on one shared time axis. A crosshair follows the mouse or finger and shows the date and both values.
- **Range buttons** (3M · 6M · 1Y · 2Y, default 1Y). They apply to every chart and to the compare modal.

**Removed by the user** (do not bring back)
- Breadth: % of Nasdaq-100 stocks above MA50 / MA200
- Rows "breadth ≥ 50%" and "how many passed"
- Any comparison with their own holdings (per-stock strips, holdings breadth, portfolio line)
- Exposure ladder, state words and recommendations

## Constraints

- **Free data only, and it must keep working long-term.** Everything goes through our own server, because the browser cannot fetch CBOE directly (no CORS header).
- **Vercel Hobby allows 12 functions.** New server work goes in as a mode of an existing function: `api/market-risk.js?mode=pc`.
- **No buy/sell words in the UI copy, no ฿ in title or aria-label, Thai copy.** Glass cards use `gc-neutral` because the page has no status.
- **The desk endpoint is public.** The desk shows market data only, never portfolio data.
- **Do not commit until the user says "push git".**

## How it is built

### Data

| Series | Source | Route |
|---|---|---|
| ^NDX, ^VIX, ^VXN, ^VVIX, ^VIX3M daily closes | Yahoo (site helper) | existing `/api/ohlc?symbol=…&days=1150`: CDN 5 min; ~3.1 years, so MA200 exists across the full 2-year window |
| Equity Put/Call daily | CBOE `cdn.cboe.com/data/us/options/market_statistics/daily/<YYYY-MM-DD>_daily_options` → "EQUITY PUT/CALL RATIO" | **new** `/api/market-risk?mode=pc&m=YYYY-MM`, one month per request |

**The Put/Call month route**

- **Month parameter:** `m` must match `YYYY-MM`, fall between 2019-11 and the current month, or the route returns 400.
- **What it fetches:** every weekday of that month up to today. A 404 or 403 means a holiday or a date not yet published, and does not count as an error. Any other failure counts as an error.
- **Plausibility:** only values between 0.1 and 5 are accepted.
- **Cache headers:**
  - a past month with 0 errors → `public, s-maxage=2592000, stale-while-revalidate=31536000` (the data is immutable once the month ends)
  - the current month, or any month with errors → `public, s-maxage=3600, stale-while-revalidate=86400`
  - no days and ≥ 1 error → 502 `no-store`
- **Response:** `{ ok, month, days: [[date, value]], errors, fetchedAt }`, with 6 requests in flight at a time.

The page loads 25 months in parallel. A month that fails leaves a gap in the chart and nothing else breaks.

### Engine: `public/nasdaq-trend-engine.js`

The engine is pure, has no network access, and exports both `window.NasdaqTrend` and `module.exports`.

- **`align({ ndx, vix, vxn, vvix, vix3m, pc })`**
  - **Input:** each series is `[[date, value]]` sorted ascending.
  - **Output:** one row per NDX date: `[date, ndx, ma50, ma200, vix, vxn, vvix, term, pcDay, pc5]`.
  - **Moving averages:** MA50 and MA200 are simple averages over the NDX closes, computed from the full history.
  - **`term`:** vix ÷ vix3m, only when both exist on that date.
  - **`pc5`:** the mean of the last 5 Put/Call observations, only when those 5 fall within the last 7 NDX rows. A gap in the data never stretches the average.
- **`conditions(row)`:** `{ above200, above50 }`, each true / false / null.
- **`lastN(rows, n)`:** the last n rows (the range filter).
- **`deskBlock(rows, n = 126)`:** the compact arrays for the ESP32 (ints):
  - `ndx`, `m50`, `m200`: rounded
  - `vxn`: ×10
  - `term`: ×1000
  - `vvix`: rounded
  - `pc5`: ×1000
  - missing values are `null`
  - plus `d` = the last date

### Web page: `/nasdaq-trend`

- **Files:** `public/nasdaq-trend.html`, `nasdaq-trend-page.js`, `nasdaq-trend.css`. They use the same scaffold as the other pages (theme, mission-control, glass-cards, app-navigation).
- **Charts:** inline SVG with no libraries, built the same way as mockup 3. The page is touch-friendly: the crosshair follows a touch or drag, and Esc or a tap on the backdrop closes the modal.
- **Header:** title, subtitle, and "ข้อมูลปิดตลาด <date>" (the last NDX date).
- **Range choice:** remembered per viewer in localStorage, with every read and write in try/catch.
- **Errors:**
  - NDX fails → a page-level message with a retry button
  - another series fails → its own chart shows "ไม่มีข้อมูล" and the rest still render
  - Put/Call months that fail → gaps in the line
- **Menu:**
  - "Nasdaq Trend" goes into the **Mission Control** group, right below Home
  - "Adaptive Position" leaves the Strategic Intelligence group, and its PAGE_META entry goes with it
  - `vercel.json` gets a rewrite `/nasdaq-trend` → `/nasdaq-trend.html` and a redirect `/adaptive-position` → `/nasdaq-trend`
  - the nav version is bumped on every page
- **Kept:** `adaptive-position-engine.js` stays. Six pages load it, and thesis-engine and intelligence-engine read its Mega Trend. Only its page leaves the menu, and its files stay so the existing tests keep passing.

### Desk display

**Server.** `?lt=deskcore` (cached 10 min) gains `nq`, built by `buildNasdaqDesk(base)`:
- self-fetches `/api/ohlc` for the 5 symbols (`days=520`, so MA200 covers 126 rows) and the last 7 Put/Call months
- runs `NasdaqTrend.align`, then `deskBlock(rows, 126)`
- returns `nq = null` on failure, leaving the BTC parts untouched
- `?lt=desk` passes `nq` through unchanged

**Firmware**
- **Pages:** 7 now: BTC today · 5 questions · history picture · BTC mood · **Nasdaq เทรนด์** · **ความกลัว Nasdaq** · clock. Dwell times in seconds are 10 · 3 · 3 · 5 · **10** · **5** · 10. The 2 new values are my call; the other 5 are the user's.
- **Nasdaq เทรนด์ page:**
  - label row "NDX 26,726 · เส้น 50 วัน · เส้น 200 วัน"
  - 6-month chart with 3 lines, plus red spans where NDX is below the 200-day line (drawn in a chart draw event)
  - 2-row strip (above 200, above 50), drawn as green/red spans in a draw event
  - date labels at both ends
- **ความกลัว Nasdaq page:** 2×2 mini charts (VXN · VIX÷VIX3M · VVIX · Put/Call 5 วัน), each with dashed reference lines and the last value as small text.
- **Settings menu**
  - **Open:** hold the screen 3 s. This replaces "hold 2 s = refresh" and "hold 10 s = Wi-Fi reset", which both move into the menu.
  - **Contents:** 7 toggles in 2 columns (tap to switch on/off), plus 3 buttons: ดึงข้อมูลใหม่ · ตั้ง Wi-Fi ใหม่ · เสร็จ.
  - **Rules:** at least 1 page stays on. The choice is saved in NVS (`Preferences`, mask). After 30 s idle the menu saves and closes.
- **Touch coordinates:** the menu needs real touch positions, so it uses LovyanGFX `getTouch` with a calibration stored in NVS. The first time the menu opens, `calibrateTouch` runs: the user taps 4 corner arrows, after a Thai instruction screen.
- **Fixes and parsing**
  - **Chart scaling fix:** every LVGL chart is scaled to 0–1000 on the board. The BTC sparkline currently writes ~58,000 into an int16 `lv_coord_t`. It looks right today only because the overflow wraps evenly, and it breaks below $32,768 or above $98,303.
  - **Parsing:** JSON is read from the stream (`useHTTP10(true)` + `deserializeJson(doc, http.getStream())`), so the ~6 KB body is never held as a String.
  - **Thai labels:** new strings are added to `tools/thai-strings.js` and the images regenerated.

### Not changed

- Home and its "สัดส่วนที่แนะนำ"
- the PM 🐂/🐻 switch, which stays manual
- every other page

The one-line Home summary from approach A is dropped. It was meant to show the state word, which the user removed. The desk display now covers "see it often".

## Approaches considered (recorded)

- **A. A new page replaces Adaptive Position, and the data also goes to the desk.** **Picked.**
- **B. Put everything on Home.** Rejected: Home is already long.
- **C. Put it inside the AI Portfolio Manager.** Rejected: PM covers foreign stocks only and is already dense.

The recommendation layer of A (one answer for "how much to hold") was then **removed by the user**: "ไม่ต้องแนะนำ ฉันจะตัดสินใจเอง".

## Left to the builder

- Colors, which follow mockup 3
- Exact chart paddings
- Thai wording of the error and empty states, following site style
- Test fixtures
