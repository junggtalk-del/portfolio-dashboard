# /model7c round 3: QQQM, and DD beside each return (2026-12-24)

Follows `2026-12-23-model7c-roc-lights-track-design.md` (the track record box).

## What the user asked (verbatim)

> หน้า model7c ทำเป็นผลตอบแทน ส่วนของผลตอบแทนย้อนหลัง ถือเฉยๆ คือ ให้ซื้อทุกตัวเท่าๆกัน แล้วถือมาจนถึงเวลาที่ต้องการดู /
> QQQM ก็เหมือนกัน คือ ซื้อแล้วถือ / ส่วนของทำตามระบบก็ตัดหุ้นเข้าเกณฑ์ตามช่วงเวลา

> แล้วก็ให้มีส่วนของ dd ให้เห็นคู่กันด้วย ทำเป็นวงเล็บข้างๆ ตัวเลข %

For the system line, I asked how the window should start. The user chose **ก**: the window starts with whatever the system already held that day. That is the current behaviour.

## Each line compared with what the page already did

| Line | The user's meaning | Before | Change |
|---|---|---|---|
| ถือเฉย ๆ | equal money in every stock at the window start, held to the end | same (equal weight at the start close, held, zoned stocks only) | none |
| index | **QQQM** bought and held | QQQ bought and held | the server measures QQQM |
| ทำตามระบบ | enters and exits by the rules over the window | starts from what the system held that day (ruling ก) | none |
| DD | shown with each % | its own line under the chart | `(DD −x.x%)` beside each big % |

## Design

- **Server** (`lib/public-7c-signals.js`, `p7c-3`): `BENCHMARK = "QQQM"`. The answer names the index as `track.bench`.
  - API field names stay `qqq`/`ddQqq`. Renaming them would break a page holding an older answer.
- **Page** (`public/model7c.js`, `m7-3`): the label, the key and the chart's aria-label come from `track.bench`.
  - An answer without a valid `bench` (`/^[A-Z][A-Z0-9-]{0,9}$/`) is labelled **QQQ**. Such an answer comes from before p7c-3 and can sit in the CDN for up to a day (stale-while-revalidate). It measured QQQ, so the label never says QQQM over a QQQ line.
- **DD**: each big number is `<div class="m7-num"><b>+12.8%</b><span class="m7-dd">(DD −18.5%)</span></div>`.
  - It is a flex row that wraps, so a narrow phone puts the DD under the %.
  - If the index has no data, the box says "ไม่มีข้อมูล" and shows no DD.
  - A DD that is not a number shows nothing; it is never shown as "DD 0.0%".
- The old line "ลดลงหนักสุดระหว่างทาง: ระบบ … · ถือเฉย ๆ … · QQQ …" is replaced by one line explaining the term: "DD = ลดลงหนักสุดระหว่างทาง วัดจากจุดสูงสุดก่อนหน้า".
- Tags: `model7c.css` and `model7c.js` become `?v=20261224-m7-3`.

## Approaches considered

- **Name the index in the answer (chosen).** The label always matches what the server measured, even while an old answer is still cached.
- **Hard-code "QQQM" in the page.** For up to a day after deploy, an old cached answer would show a QQQ number under a QQQM label. Rejected.
- **Rename the API fields to `bench`/`ddBench`.** This breaks old pages and old answers both ways for no gain to the visitor. Rejected.

## Not changed

- The 7C rules, the money model (equal slot per stock, next close, 0.3% a trade, idle cash at 0), the window start (ruling ก), the periods, the CDN times and the memo.
- No new `api/*.js`. No ฿, no holdings, no weights.

## Checks

- `scripts/public-7c-signals-test.js`: 73/73. Version p7c-3, `track.bench === "QQQM"`, QQQM fetched as the benchmark, the 429 on QQQM handled, and the index-ends-early case (below).
- `scripts/model7c-page-test.js`: 64/64. Covers:
  - the % with its DD for all three boxes;
  - QQQM in the key and in the aria-label;
  - the explanation line;
  - the flex-wrap CSS;
  - no index data → no DD for the index;
  - an old answer → labelled QQQ;
  - junk in `bench` → QQQ, escaped.
  - an index % with no DD → the % alone. A mutation that printed "DD 0.0%" made this test fail.
- Full suite: 101 files, none failed.
- Headless Edge on the real local server at 390px and 320px: no horizontal scroll, no ฿ in title or aria-label.

## After the independent review (Opus)

- **Fixed: index closes that stop before the stocks'.** Before, if QQQM's newest row was missing, or its closes ended before the window started, `periodOf` still found an older start close.
  - The window then read "QQQM 0.0% (DD 0.0%)", or measured the index to an earlier day under the stocks' "→ date".
  - Because `qqq` was a number, the answer got the full 15-minute cache.
  - p7c-2 already showed "QQQ 0.0%" in this case; the new DD made it look more certain.
  - Now the index counts only when it has a close on the window's last day. For a window with no close after its start yet, that day is the stocks' newest start close. Otherwise `qqq` and `ddQqq` are null: the page says ไม่มีข้อมูล, `benchOk` is false, and the answer gets the 60-second cache.
  - The stocks' numbers don't move.
  - Real numbers at 23 Dec are unchanged, since QQQM has its 23 Dec close.
- **Test gaps closed:**
  - a page test for a missing DD;
  - the server test name now says QQQM.
- **Left as is:**
  - A tab left open across the deploy (old m7-2 code with a p7c-3 answer) labels the QQQM numbers "QQQ" with no DD until it reloads. QQQ and QQQM follow the same index, and the server can't fix an old tab.
  - A gap in the middle of the index's closes carries its last close forward. This is the same tolerance as before.
