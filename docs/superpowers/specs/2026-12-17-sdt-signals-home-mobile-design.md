# Model 7C signals on /home and on a phone page `/signals` (2026-12-17)

## What the user asked for

> "ทำหน้าแสดงสัญญาณตาม model7C ให้แสดงสัญญาณ1-3 วัน ว่า ซื้อ หรือ ขาย หรือ reduce เอาไปใส่ไว้หน้า home เลย
>  ทำหน้าเฉพาะที่ให้เปิดบน mobile แล้วเห็นสัญญาณเลย"

The user wants to see, at a glance, which Model 7C signals are live in their first 1–3 trading days: SELL, REDUCE 50%,
BUY (and เติมกลับ, a buy back to target of a stock already held). The signals should appear in two places: a card on
/home, and a page of its own that opens on a phone with the signals already showing.

**The user's answer (2026-12-17):** the phone **scans for itself** (option "มือถือสแกนเอง"). On opening it shows the
last result at once. When a newer daily close exists, it scans again by itself (about 5–10 s). The computer sends a
**copy of its settings** to the server (tickers watched, grades, targets, no baht amounts), so the phone uses the same
settings.

## Approaches considered

| | How | Trade-off |
|---|---|---|
| **A · phone scans (picked)** | `/signals` runs the same engine on the phone. Settings come from a copy the computer puts on the server | Always current, even with the computer off. Costs a few seconds when there is a new close. New server write: the settings copy |
| B · computer publishes results | Each scan on the computer PUTs the alert list. The phone only reads it | Instant and identical to the computer. Only as fresh as the computer's last Load Latest Data: in the morning the phone would miss the bar that closed at 04:00 Thai |
| C · both | B first, then A | The most complete, and the most work. Stores both settings and results |

## Parts

### 1 · Home card

- **Position:** the first card of /home (first child of `#mcRoot`, above "ต้องทำอะไรวันนี้"). Re-inserted after every
  redraw, the same way `home-action-page.js` mounts its box.
- **Data:** reads only the alert list the menu badge reads (`localStorage sdtAlerts_v1` via
  `SystemTradingStore.readAlerts`). This gives one path: the card, the badge and the System Daily Trading banner can
  never disagree.
  - It fetches nothing.
  - It redraws on `sdt-alerts-changed` (Load Latest Data on /home runs the background scan) and on `storage` (another
    tab).
- **Each alert shows:**
  - kind chip: SELL red · REDUCE 50% orange · BUY green · เติมกลับ HOLD's blue with BUY's green ring (the same labels and colors as the page);
  - ticker and grade;
  - day N of 3 (`SystemTrading.alertDayOf`), drawn as ●●○;
  - the date the run began (`since`), plus "รอยืนยัน" when the alert is `unconfirmed`.
- **Order:** SELL → REDUCE → BUY → เติมกลับ.
- **Empty or never scanned:**
  - No live alert → a calm grey line: "ไม่มีสัญญาณใหม่ใน 3 วันทำการ", plus the time of the scan they came from (`from`).
  - Never scanned → "ยังไม่เคยสแกน — กด Load Latest Data".
- **Links:** "ดูทั้งหมด" to /system-daily-trading.
- **Privacy:** no baht amounts and no share counts on the card, so nothing for the Privacy Lock to hide.

### 2 · Phone page `/signals`

A standalone page built for a 390 px screen. It has no sidebar shell and no Load Latest Data bar. It loads
`theme.js`, `api-auth.js` (the app password: asked once per browser session, unchanged), the engine, the PM reader,
the store and its own script.

**Layout (visual first):**

```
สัญญาณ Model 7C                           [สแกนใหม่]
ราคาปิด 16 ธ.ค. · สแกน 07:12 น.

┃ SELL         AMZN · B                    ●●○ วันที่ 2/3
┃ ขายทั้งหมด · ราคาปิด $212.40 · เริ่ม 15 ธ.ค.

┃ REDUCE 50%   MSFT · B                    ●○○ วันที่ 1/3
┃ ถืออยู่ 8.1% → ลดเหลือ 4% · $478.10

┃ BUY          PLTR · A                    ●●● วันที่ 3/3
┃ ซื้อถึง 15% · $182.00

(no signal) ── วันนี้ไม่มีสัญญาณ — ถือตามเดิม ──

เปิดหน้าเต็ม →
```

- **Shown:** the percentages from the scan (now held → target), the close in dollars, and the dates. There are no
  baht amounts and no share counts, so the phone never needs the Privacy Lock code.

**What happens on opening:**

1. **Draw at once** from what this phone kept: the settings copy (`localStorage sdtRemoteConfig_v1`), the last scan
   (BigCache `sdt_scan_v1`) and the last good AI Portfolio Manager read (BigCache `sdt_pm_v1`). The engine runs on
   them. If there is nothing yet, the page shows "กำลังสแกนครั้งแรก…".
2. **At the same time,** GET the settings copy (`/api/portfolio?doc=sdt`) and read AI Portfolio Manager (the two GETs
   `readPm` already makes, read only).
3. **Scan again** (`fetchSeries` on the copy's tickers, ~19 × `/api/ohlc`) when any of these holds:
   - no scan is kept;
   - the kept scan was fetched before the newest final daily bar could exist. The engine's rule is that a bar counts
     from 00:00 UTC of the next day, so this is 07:00 Thai after each weekday;
   - the copy watches a ticker the kept scan does not have.
4. **Redraw,** keep the scan and the read, and write the alerts (`writeAlerts`), so /home and the menu badge on this
   phone agree with the page.

**Settings copy:**
- **None on the server** (the computer has not sent one yet) → Model 7C defaults (19 tickers, 15/8/5) with holdings
  from AI Portfolio Manager. The page shows a yellow note: "ใช้ค่าตั้งมาตรฐาน — เปิดหน้า System Daily Trading บนคอม
  หนึ่งครั้งเพื่อส่งค่าตั้งขึ้น".
- **Holdings typed by hand** (`source: "manual"`) → the holdings and weights come from the copy.

**AI Portfolio Manager cannot be read:**
- A 401 brings up the login overlay.
- Offline → the last good read, with a note.
- No read at all while the source is AI Portfolio Manager → no signal list. A red card says so, with a retry button.
  This is the same rule as the background scan: hand-typed holdings would drop every SELL of a stock held in PM.

**Buttons and links:**
- "สแกนใหม่" forces a new scan.
- "เปิดหน้าเต็ม" goes to /system-daily-trading.

**Add to home screen:** add the `apple-mobile-web-app-capable` and `theme-color` meta tags, so the page opens like an
app.

### 3 · Settings copy on the server (`?doc=sdt`)

- **Where:** `api/portfolio.js` and `server.js` (kept in sync, as with `journal` and `pm`), app_state row
  `sdt_settings_main`. The validator is a new `lib/sdt-settings-validation.js`. There is no new `api/*.js` file.
- **Doc:** `{ v: 1, updatedAt: ISO, config: { savedAt, grades, gradeOf, tickers, holdings, weights, source } }`.
  - The validator checks:
    - only these keys;
    - grades 1–26, names of 1–6 characters, caps and bounds within 0–100;
    - tickers ≤ 40, US symbols;
    - weights within 0–100;
    - source `pm` or `manual`;
    - at most 64 KB.
  - **`capitalThb` stays on the computer.** The copy holds no baht amounts.
- **The computer sends it:** System Daily Trading stamps `savedAt` on every settings save. On opening the page, and
  after each settings save, it does GET → PUT when the server has no copy, or when this browser's `savedAt` is newer
  and the settings differ.
  - A browser whose settings are older than the copy does not overwrite it.
  - Settings saved before this round carry no `savedAt` (counted as 0), so they are sent only when the server has
    none.
  - Nothing else on the page changes: the computer keeps using its own settings, and the copy is one-way.
- **The phone only reads the copy** (`cleanConfig` cleans it again on arrival).

## Rulings (the agent's calls, each correctable)

1. **Card position:** top of /home, above "ต้องทำอะไรวันนี้". *If wrong:* the decision-journal box drops one card
   lower.
2. **Page URL:** `/signals` (short to type, good for a home-screen icon).
3. **เติมกลับ shown as its own kind** next to BUY, because it is a distinct action in the user's rules. *If wrong:* the
   user expected it folded into BUY.
4. **The phone rescans by itself after each new final close** (07:00 Thai, Tue–Sat). The computer's page still
   fetches only on Load Latest Data or Refresh, as the user asked in round six.
5. **The phone page shows % and $ closes, never baht or share counts,** so it never needs the Privacy Lock code. *If
   wrong:* the user wanted amounts on the phone. That would bring the Privacy Lock onto the page.
6. **The settings copy is one-way:** the computer sends, the phone reads, and newer `savedAt` wins. *If wrong:*
   settings edited on a second computer reach the phone, but not the first computer.

## Not in scope

- A server-side scan, or push notifications.
- Storing the password longer than a browser session (an auth change: ask first).
- Two-way settings sync.
- Phase 2 replay (separate).

## Tests

- **Validator:** shapes accepted and refused. `api/portfolio.js` and `server.js` both accept `doc=sdt` and refuse
  unknown docs.
- **Store:** `savedAt` stamped on save. The publish decision: none on the server → PUT · local newer and different →
  PUT · local older or equal → no PUT · GET fails → no PUT. `capitalThb` is never sent.
- **Home card:**
  - order and labels;
  - day N/3 from a fixed clock;
  - expired alerts dropped;
  - the empty and never-scanned states;
  - redraw on the event;
  - survives a `#mcRoot` redraw;
  - no ฿ anywhere.
- **Phone page:**
  - draws from the kept data before any fetch;
  - the rescan rule at the 00:00 UTC edge;
  - the tickers-changed rescan;
  - defaults with the note when there is no copy;
  - a manual source uses the copy's holdings;
  - a failed PM read with nothing kept shows the red card and no list;
  - writes the alerts;
  - no write to `/api/portfolio-holdings` or the PM doc.
- **Routing:** the `vercel.json` rewrite sits before the catch-all.
- **Screenshot:** 390 px through an iframe, with fake PM data and real closes.
- **Suite:** the whole suite must pass.

## After the independent review (2026-12-17)

A fresh reviewer read the whole of round eight. Five findings were fixed, each with a test that failed first:

1. **A browser that never saved settings sent Model 7C's defaults.** The phone opening the full page put them on the
   server, and the computer's settings from before round eight (no `savedAt`) could then never replace them. Now
   `publishConfig` sends only settings this browser saved itself (`"unsaved"` otherwise, no request at all). Own settings
   stored before round eight load as `savedAt 1`, so they are still sent when the server has none.
2. **The phone's Load Latest Data and the full page opened on the phone used the phone's own (default) settings**, and
   overwrote the alert list /signals wrote. Now `loadConfig` falls back to the computer's copy kept on the phone
   (`sdtRemoteConfig_v1`) when the browser has no settings of its own, before Model 7C's defaults.
3. **Changing only the capital stamped `savedAt`**, so a computer retyping its capital looked newer than another
   computer's later edit and overwrote it. Now `saveConfig` stamps only when the settings the copy carries change.
4. **A phone page left open never scanned again.** Now, brought back on screen (`visibilitychange` → visible, or
   `pageshow` from the back-forward cache), it draws again (the day count moves), reads the copy again and scans when
   `needsScan` says so.
5. **One fresh ticker made a scan of stale ones look current** (around 00:00 UTC a CDN can return yesterday's answer
   for most tickers). Now `fetchSeries` keeps `oldestAt` and `needsScan` judges by it. Scans kept before this change
   are judged by `scanAt` as before.

Deferred (minor):
- "สแกนใหม่" tapped while the page is still opening is swallowed.
- /home loads the store without `system-trading-pm.js`, so a `holdings-revalued` event there makes two wasted GETs.
- The server validator accepts up to 100 grades and a band whose min is above its target. The phone cleans the copy
  again, so nothing reaches the screen.
- The home card's never-scanned line says "หรือเปิดหน้า System Daily Trading", but opening that page does not scan by
  itself. The user still has to press the scan button there.

Known edge, accepted: a phone that saves settings of its own (for example its capital, on the full page) keeps a
snapshot of the copy from that moment. A later edit on the computer reaches /signals, but not that phone's full page
or Load Latest Data.

Test results: validator 90 · sync 93 · home card 34 · phone page 57 · server 83 · System Daily Trading page 685 ·
store 71. The whole suite (96 files) passes.

## Two sets of settings (2026-12-18)

The user: "หน้าเวบ แสดง 3 สัญญาณ แต่หน้า mobile แสดง 2 สัญญาณ". /system-daily-trading showed LLY REDUCE 50%, AVGO BUY and
CRWD BUY (Grade C). /signals, opened in a desktop browser, showed LLY and AVGO only.

**Cause.**
- Every browser keeps settings of its own (`sdtConfig_v2`). The copy on the server holds whichever browser's are
  newest.
- This browser's settings watch CRWD. They were saved before round eight, so they carry savedAt 1. The copy came
  from another browser: localhost writes the same Supabase row as the live site. The copy has no CRWD and is newer.
- So `publishConfig` answered "older" for ever. The full page judged with this browser's settings and /signals with
  the copy, and nothing on screen said so.
- The known edge above is the same mechanism.

**Fix.** Nothing picks a side by itself, because a test browser's settings must never replace the user's own
unasked. The pages name the difference and the user picks.
- **Store** (`system-trading-store.js`):
  - `publishConfig` checks "same" before "older", so "older" always means the two sets differ.
  - `conflictOf(cfg, remote)` returns `{ savedAt, onlyHere, onlyThere, other }`, or null when the settings are the
    same. The capital and savedAt are not settings of the copy.
  - `pushMine(cfg)` reads the copy again, then sends this browser's set stamped `max(now, copy's savedAt + 1)` and
    keeps that stamp here.
  - `adoptCopy(cfg)` reads the copy again and makes it this browser's set, with the copy's savedAt. This browser's
    capital stays.
  - `ownConfig()` and `lastCopy()` expose the two sets; `schedulePublish(done)` reports its result.
- **Full page:**
  - A yellow card (`#sdtSync`, `gc-warning`) under the alert banner: "หน้า /signals (มือถือ) ใช้ค่าตั้งคนละชุดกับหน้านี้".
    It names the tickers only one side watches ("หน้านี้มี CRWD · ชุดนั้นไม่มี"), or says that only other settings
    differ, and when the other set was saved.
  - Two buttons: "ใช้ชุดของหน้านี้กับทุกเครื่อง" and "ใช้ชุดนั้นแทน" (the page is redrawn with the copy). Both are
    disabled while one runs. A status line reports the outcome; a failure changes nothing and says so.
  - A save on this page makes its set the newest, as before. The set is sent and the card goes.
- **/signals:**
  - When this browser has settings of its own that differ from the set in use, a yellow note: "หน้าเต็มในเครื่องนี้
    ใช้ค่าตั้งอีกชุด (หน้าเต็มมี CRWD · ชุดนี้ไม่มี) … เปิดหน้าเต็มเพื่อเลือกชุดที่จะใช้".
  - It writes no alerts in that case, so /home and the menu keep the full page's.
  - A phone with no settings of its own is unchanged.
- **Decision Journal:** when this browser's list differs from the copy's, the Model 7C list is unknown. Nothing is
  frozen until the user picks (spec 2026-12-18-model7c-only §3).
- **Tags:** the css, engine, pm, store and page share `20261218-r8b-sdt-7`. Five files carry one tag, ending in the
  engine's VERSION, which is unchanged. Also `signals-page.js` sg-2, and nav-44 on 21 pages (SDT_SCRIPTS).

Tests: sync 122 · store 71 · System Daily Trading page 705 · phone page 66 · journal view 780. Mutants 10/10 and
4/4. The whole suite (94 files) passes.
