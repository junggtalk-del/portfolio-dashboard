# Bitcoin row: BTC held + cash waiting, entered separately (2026-12-15)

## Why

The user does not want to convert the cash that is waiting to buy BTC into BTC by hand, and does not want to type an "invested %".
They want to enter what they actually hold: the BTC amount and the cash amount, as two separate numbers. The system then works out the total value and the invested share itself.

This change builds on [2026-11-25-btc-quantity](2026-11-25-btc-quantity-design.md). Under that design, `btcQty` was the expected total (held BTC plus the cash, converted at the user's own rate), and the % was typed in.

## What was approved ("จัดไปเลย", 2026-12-15)

Scope: the bitcoin row, in the live quarter only. That is the most recent quarter of the document that has not yet ended; `isBtcQtyMode` covers it as before.

**Form fields**

- "จำนวน BTC ที่ถืออยู่" → `btcQty` (BTC actually held).
- "เงินสดรอซื้อ (บาท)" → new field `btcCash` (number ≥ 0; an empty field counts as 0).
- The "% ที่ลงทุนจริง" field is hidden for this row only. Other types keep it.

**Values**

- `manualValue = snapshotValue = round2(btcQty × BTC-USD × USD/THB + btcCash)`.
- `investedPercent` is derived: (BTC part ÷ total) × 100. It is stored on the row so the ~8 pages that read `manualValue × investedPercent` get the right numbers without code changes. A total of 0 gives 0%.
- When the BTC price moves, btc-value.js recomputes both `manualValue` and `investedPercent`. The cash amount does not change.

**Other behaviour**

- Copying to a new quarter carries `btcCash` across too.
- Ended quarters keep using baht + % as before; they are history.
- The cash field is masked when Privacy is locked, the same as the other money fields.

**Existing rows** (rows with `btcQty` but no `btcCash`)

- The data is never rewritten silently. A row without `btcCash` keeps working the old way: value = qty × price, and the % is whatever the user typed.
- When the user opens such a row for editing, the form pre-fills a value-preserving conversion. Total value = old value × (1 − inv%) + old value × inv% = the old value.
  - held BTC = old `btcQty` × inv% / 100
  - cash = old value × (1 − inv% / 100)
- The user saves once, and the row then becomes the split format.

## Calls I made (not discussed)

- **Split vs legacy row:** a row is in the split format exactly when `btcCash` is a number ≥ 0 (`isQty`).
- **Rounding:** the stored `investedPercent` is rounded to 6 decimals. The cash pre-fill is rounded to 2 decimals and the BTC pre-fill to 8.
- **Helper text under the fields:** the BTC field shows "≈ ฿ (BTC part) · BTC $ · USD/THB · ราคา ณ"; the cash field shows "รวม ฿ · ลงทุนแล้ว N%".
- **Versions:** `btc-value.js` goes to btc-2 and `app.js` to app-17. `btc-value.js` is injected on every page by app-navigation, so nav goes to nav-39 on all pages.
- **Stale tabs:** a tab still running the old btc-value.js could rewrite the value without the cash. A tab on the new code recomputes it on its next run (self-healing). The user should be told to refresh tabs that were already open.
