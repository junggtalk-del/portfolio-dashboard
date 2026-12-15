# Bitcoin BTC + cash split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** In the live quarter, the Quarterly Editor's bitcoin row takes "BTC held" and "cash waiting (baht)" as two fields. The total value and the invested % are derived from them, and other row types are unchanged.

**Architecture:** `btc-value.js`, which is pure and runs on every page, values a split row as qty × price + cash and derives `investedPercent`. `app.js` adds one cash field, hides the % field for this row, and pre-fills a value-preserving conversion when an old row is edited. All other pages keep reading `manualValue` / `investedPercent`.

**Tech Stack:** browser ES5 (btc-value.js), ES2020 (app.js), Node test scripts (vm sandboxes).

**Spec:** `docs/superpowers/specs/2026-12-15-btc-cash-split-design.md`

## Global Constraints
- Do not commit until the user says "push git". Write scripts with the Write tool. `app.js` is CRLF; keep it CRLF.
- No ฿ in title or aria-label. Money fields are masked while Privacy is locked.
- Rows without `btcCash` must behave exactly as before.

## Review Focus
1. An old row that is never edited must keep its value and its typed %: the old formula still applies (btc-value test).
2. Pre-fill under Privacy lock with untouched fields must save the converted values, never 0 and never an error (editor test).
3. Price moves: cash stays fixed, and the % and the total follow the price (btc-value test).
4. Total 0 (0 BTC, 0 cash) → 0% with no NaN (btc-value test).
5. Changing the type away from bitcoin drops `btcCash` as well (editor test).

---

### Task 1: btc-value.js (btc-2)
- [ ] Tests in `scripts/btc-value-test.js`:
  - `valueOfRow` on a split row returns `value` = qty × usd × fx + cash, and returns `btcValue` and `investedPercent` (6 decimals)
  - a legacy row has no `investedPercent` in the result
  - total 0 → 0
  - `applyToDoc` sets `investedPercent` on split rows and detects a change when only the % differs; legacy rows keep their %
  - `splitOf(row)`: split row → stored values; legacy row → { qty: btcQty × inv/100 (8 dp), cash: value × (1 − inv/100) (2 dp) }; row without btcQty → qty null
  - `heldValueOf` on a split row = the BTC part
  - `VERSION` === "btc-2"
- [ ] Watch them fail, implement, and watch them pass: `node scripts/btc-value-test.js`.

### Task 2: app.js + index.html
- [ ] Tests in `scripts/editor-btc-qty-test.js`:
  - `updateFormMode` in BTC mode hides the % field and shows the cash field; other types keep the % field and hide the cash field
  - `readAssetFromForm` with qty 0.5 + cash 300000 → manualValue 2,000,000 · btcCash 300000 · investedPercent 85 · btcQty 0.5
  - empty cash = 0 → 100%
  - cash "-1" / "abc" → error message, nothing saved
  - `editAsset` / `moneyFieldText` on a legacy row (0.5 BTC · 1,700,000 · 60%) → pre-fills qty 0.3 and cash 680000
  - under lock with untouched fields: saving the legacy row keeps the total, converted (0.3 BTC + 680,000 = 1,700,000 · 60%)
  - the note under the cash field shows "รวม ฿2,000,000 · ลงทุนแล้ว 85%"
  - changing the type away from bitcoin deletes `btcCash`
  - copying a quarter carries `btcCash`
  - index.html has `#btcCashInput` inside `.btc-cash-field is-hidden`, and the version pins are btc-2 / app-17
- [ ] Implement it.
- [ ] Bump `btc-value.js` (index.html + app-navigation.js), `app.js`, and nav-38 → nav-39 on every page; update decision-journal-view-test's nav pin.
- [ ] Run the full suite (86 files) and record the result.

### Task 3: Final review (Opus), memory, and report to the user
