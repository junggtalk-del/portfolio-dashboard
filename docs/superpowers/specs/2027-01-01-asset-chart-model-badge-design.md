# Asset page Price Chart — the Model 8 / 7C zone as one label (short design)

Date: 2027-01-01 · approved by the user in chat ("ลุย")

## Intent
The user: "หน้ากราฟ อยากให้ขึ้นข้อมูลตาม model8 ของฉันด้วย ให้เห็นว่าตอนนี้อยู่ในเกณฑ์ไหน ไม่ต้องละเอียด เห็นเป็นสัญลักษณ์ก็ได้นะ
จะได้ไม่รก ซึ่ง BTC ETH จะเป็น model7c". One glance: which zone of their own system the charted symbol is in now.

## Approaches
- **Compute in the browser from the chart's own closed daily bars with the site's rule modules (picked).** Model 8 =
  `Model8Rules.zonesOf` + `halfEpisode` (what /model8 uses) · BTC / ETH = `SystemTradingCrypto.scan` (the crypto card of
  /system-daily-trading). Same code → the label cannot disagree with those pages. One extra request: QQQ's daily closes.
- Ask the server (`/api/ohlc?mode=8`). Rejected: that answer covers only the SDT watchlist, not any charted symbol.
- The personal action from /system-daily-trading (held weight, grade). Rejected: needs the private PM read on this page;
  the user asked for the zone, "ไม่ต้องละเอียด".

## Design (as approved)
- One chip right after "SYM · TF" in the chart's readout row (also in full screen): a model tag (M8 / 7C) + icon + word.
  | kind | chip | tone |
  |---|---|---|
  | BUY | ▲ ซื้อ | green — all 3: EMA12 > EMA26 · close above SMA225 (7C: SMA200) · ROC63 > 0 |
  | HOLD | ● ถือ | grey — EMA up and above the line, ROC63 not above 0 |
  | REDUCE | ◐ ลด 50% | orange — EMA12 ≤ EMA26 above the line |
  | SELL | ▼ ขาย | red — close ≤ SMA225 (7C: SMA200) |
  | HALF | ◑ ครึ่งไม้ | light green — Model 8 only: the half lot's condition, days 1–3 (as /model8) |
  | HALFSELL | ▼ ขาย · ครึ่งไม้ | red — Model 8 only: the half lot broke, days 1–3 (as /model8) |
  | none | ○ สัญญาณไม่ครบ | grey — fewer closes than the line needs |
- Hover (title): the three conditions ✓ / ✗, the zone's first day, the close date it is judged on, and that the label does
  not know whether the user holds it (their orders: System Daily Trading).
- Always the closed daily bars (judged at the payload's fetchedAt — the engine's rule), whatever timeframe is on screen.
- BTC / ETH → 7C · every other symbol → Model 8.

## Builder's calls (mine)
- Model 8 kind = /model8's choice per stock: the half event (open → HALF on its cross, broken → HALFSELL on its first
  EMA-down close, a broken one at or below SMA225 → SELL) when it is on day 1–3 and not older than the walk's newest event
  (a tie → the half event) — else the zone. The walk is /model7c's (`lib/public-7c-signals.js walk`), copied into the
  browser module and pinned equal to it by a test; the whole choice is pinned equal to `lib/public-8-signals.js rowOf`.
- QQQ unknown (not loaded / failed) → no half chip; the zone shows; the hover says QQQ is unknown.
- QQQ's daily answer is kept for the page's life and asked again only once a cutoff passed since its fetchedAt.
- No label while the chart has no daily data at all.

## Non-goals
Holding-aware actions · grades / weights / money · alerts · any change to the Model 8 / 7C rule files.
