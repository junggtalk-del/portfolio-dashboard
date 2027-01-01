# Asset page Price Chart — pick another symbol inside the chart (short design)

Date: 2027-01-01 · approved by the user in chat ("ลุย")

## Intent
The user: "เมื่อกดดูกราฟแล้ว ให้สามารถเลือกหุ้นที่อยู่ใน ai portfolio ได้เลย รวมถึง btcusd กับ ethusd ด้วย".
They want to flip the TradingView-style chart (2026-12-31) between the stocks they hold, plus BTC and ETH, without leaving it —
like the watchlist beside a TradingView chart, including while the chart is full screen.

## Approaches
- **Swap the chart in place (picked).** A symbol menu in the chart card. The chart redraws for the chosen symbol; the rest of the
  page stays on the page's asset. Works for ETH, which has no asset page.
- Navigate to `/asset/<symbol>`. Rejected: `/asset/ETH-USD` shows "ยังไม่มีข้อมูลของสินทรัพย์นี้" (ETH is not a snapshot asset),
  and leaving the page throws the user out of full screen.
- Re-render the whole page for the new symbol (SPA style). Rejected for the same ETH reason, at a much higher cost.

## Design (as approved)
- A native `<select>` in the chart card's header, before the full-screen button. Groups:
  - "หน้านี้" — the page's own symbol, only when it is not in the groups below (e.g. PTT.BK, a Thai fund)
  - "หุ้นใน AI Portfolio Manager" — the rows PM counts as held: `isHolding` + `ForeignSleeve.bucketOf(row) === "foreign-stock"`,
    from the snapshot the page already has (`snapshot.portfolioHoldings.data`) · A–Z · one entry per symbol
  - "คริปโต" — BTC (`BTCUSD`, Yahoo `BTC-USD`) and ETH (`ETH-USD`), always
- Choosing swaps the chart in place: same full-screen state (native and the fallback overlay), same timeframe, same hidden lines.
- The other cards stay on the page's asset. When the chart shows another symbol that has its own asset page (the snapshot has
  data for it), a link "เปิดหน้า X ›" appears beside the menu. ETH gets no link.
- A fresh page load starts on the page's own symbol. Re-renders (snapshot · watchlist · privacy) keep the chosen symbol.
- No holdings in the snapshot (not loaded yet) → the menu has the page's symbol + BTC + ETH.
- The menu holds tickers only — no money, no weights → nothing for the Privacy Lock to hide · no ฿ in title / aria-label.

## Builder's calls (mine)
- The picker's list is a pure module `public/asset-chart-picker.js` (Node-tested), so the page file stays wiring only.
- While the chosen symbol's daily answer is on its way, the old chart stays up, dimmed (`a360-chart-loading`) — no blank box.
- A chosen symbol whose daily request fails falls back to the snapshot's closes for it when there are any, else the chart's
  "ยังไม่มีราคาของ …" message (the chart's existing behaviour).
- A chosen symbol that drops out of the list on a re-render (sold meanwhile) returns the chart to the page's symbol.
- Rebuilding the chart for another symbol no longer exits the fallback full-screen overlay (it did whenever a rebuild happened
  in full screen; the picker makes that common).

## Non-goals
Thai stocks / funds in the menu (they are not in PM) · non-held PM rows · search box · any change to the Model 8 / 7C rules.
