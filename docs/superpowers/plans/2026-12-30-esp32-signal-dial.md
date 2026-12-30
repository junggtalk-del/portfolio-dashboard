# ESP32 Signal Dial Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Page 8 on the ESP32 desk display: a luxury watch-dial clock that shows the Model 8 stock signals and the crypto 7C signals (days 1–3), jumps to itself when a signal is new, and blinks the new ones until the screen is tapped.

**Architecture:** The server builds a small `sig` block (`?lt=desksig` in `api/bitcoin.js`). It reads the site's own `/api/ohlc?mode=8` and the BTC/ETH bars, then runs `SystemTradingCrypto`. `?lt=desk` attaches the block, so the board still asks one address. The firmware gets two new `.ino` tabs, `dial.ino` (page 8: data, pop/ack, UI) and `devtools.ino` (serial `shot` / `demo*`). Generated assets are `dial_assets.c` (RGB565 background + Sitka digits) and the new Thai strings in `thai_text.c`.

**Tech Stack:** Node (CommonJS, no deps) · Arduino-ESP32 core 4.0.0 · LVGL 8.3.11 · LovyanGFX 1.3.1 · ArduinoJson 7 · headless Chrome via DevTools protocol (asset generators).

**Spec:** `docs/superpowers/specs/2026-12-30-esp32-signal-dial-design.md`. The mockup the user chose is style A plus style B's blink, in scratchpad `esp-m8-styles.html`.

## Global Constraints
- No commit and no push until the user says "push git". Never `git add document-specialist-skill/`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Do not touch `public/system-trading-*.js`, `lib/public-8-signals.js`, `public/model8-rules.js` or any Model 8 / 7C rule.
- No money, share counts or portfolio data on the board. The board's "new" is chart-signal based only.
- Never print "ไม่มีสัญญาณใหม่" when the `sig` block is missing, not `ok`, or older than 6 h.
- Thai copy is exact as written in this plan. The words "ขายครึ่งไม้" never appear joined (HALFSELL = "ขาย" + a separate line "ครึ่งไม้").
- Changed repo files use LF line endings (`core.autocrlf=true`). Use the Write tool or a Node script, never a Bash heredoc with backslashes or backticks.
- The prod URL stays in gitignored `esp32-desk/config.local.h` only.
- Toolchain: `"$LOCALAPPDATA/Programs/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe"` · FQBN `esp32:esp32:esp32:PartitionScheme=huge_app` · port COM4.
- Full Node suite = scratchpad `run-all.sh` (every `scripts/*-test.js`).

## Review Focus
1. **A stale or partly failed answer must never read as "all clear".**
   - Cases: mode=8 answers with `failed`/`stale` tickers, or one crypto coin is stale.
   - Expected: `j` counts only judged stocks, `c.ok` is false, and the stale coin's alert is left out.
   - Test: Task 1 `sigBlock` cases.
2. **CDN serves an old desksig, or the board's clock is not synced yet.**
   - Expected: the dial shows "ยังไม่รู้สัญญาณล่าสุด" after 6 h. Before NTP it uses the millis since the last good block.
   - Test: the Task 3 `sigFresh` rule, proven with `demox` plus an `at` override in Task 5.
3. **Board saved settings from the 7-page firmware.**
   - Expected: page 8 is switched on once, never turned off by the old 7-bit mask.
   - Test: Task 3 serial log `[desk] settings: pages 0xFF` after flashing over the old NVS.
4. **More than 3 signals, or more than 8.**
   - Expected: new ones are shown first; the third dial is "+N" and blinks when it hides an unseen one.
   - Test: Task 5 `demo5` screenshot.
5. **The page is turned off in the menu while a signal is pending, or the menu is open when it arrives.**
   - Expected: switched off means no jump and no rotation freeze. Menu open means the jump waits until the menu closes.
   - Test: Task 5 steps.

---

### Task 1: Server — the `sig` block, `?lt=desksig`, and `sig` inside `?lt=desk`

**Files:**
- Create: `lib/data-providers/deskSignalsProvider.js`
- Create: `scripts/desk-signals-test.js`
- Modify: `lib/data-providers/btcDeskProvider.js` (export `getJson`; `buildDeskLive` also fetches desksig)
- Modify: `api/bitcoin.js:38-60` (mode `desksig` + header comment)
- Modify: `scripts/btc-lt-server-test.js:268-315` (desk now makes 3 requests; sig attached / omitted; desksig route)

**Interfaces:**
- Produces: `sigBlock({ m8, crypto: { "BTC-USD": { bars, fetchedAt }, "ETH-USD": {...} }, now }) → Sig | null`
  - `Sig = { v:1, at, s:{ok, asOf, n, j, short, ns}, c:{ok, asOf}, list:[{m, t, k, d, n}], more }`
  - Returns null only when m8 is unusable AND neither coin has a single close.
- Produces: `buildDeskSig(base) → Promise<Sig|null>`, which fetches `base+"/api/ohlc?mode=8"`, `base+"/api/ohlc?symbol=BTC-USD&days=800"` and `…ETH-USD&days=800` in parallel through `getJson`.
- Produces: `GET /api/bitcoin?lt=desksig` → 200 `public, s-maxage=300, stale-while-revalidate=600` · null → 502 `{ok:false,error:"no signals readable"}` no-store.
- Produces: `?lt=desk` body has `sig` (the desksig body, when it is an object with `v === 1`); otherwise no `sig` key.

- [ ] **Step 1: Write the failing tests** in `scripts/desk-signals-test.js`. Use the same `t(name, cond, extra)` harness as `btc-lt-server-test.js`, synthetic data only, no network.
  - Crypto bars come from a generator: 400 daily closes ending yesterday UTC, shaped so BTC enters BUY 2 days before the last bar and ETH stays HOLD.
  - Assert each case against `SystemTradingCrypto.alertsOf(SystemTradingCrypto.scan(...))` computed in the test.
  - `stocks map 1:1`
    - Input: m8 `{ok:true, asOf:"2026-12-29", count:24, signals:[{ticker:"NVDA",kind:"BUY",date:"2026-12-29",day:1}, {ticker:"DDOG",kind:"HALFSELL",date:"2026-12-26",day:2}], quiet:[…20], stale:[], short:["CBRS","SPCX"], failed:[], qqqOk:true}`.
    - Expected: `list[0]` = `{m:"8",t:"NVDA",k:"BUY",d:"2026-12-29",n:1}`, `list[1].k === "HALFSELL"`, `s` = `{ok:true, asOf:"2026-12-29", n:24, j:22, short:["CBRS","SPCX"], ns:2}`.
  - `j excludes stale + failed`: `stale:["AAA"], failed:["BBB"]` with count 24 and 2 short gives `j === 20`.
  - `short capped at 3`: 5 short tickers give `short.length === 3` and `ns === 5`.
  - `crypto alerts after stocks, BTC before ETH, m "7c", t label, d since, n bars`.
  - `stale coin dropped`: ETH's last bar 3 days old gives `c.ok === false` and no ETH row, while BTC rows stay.
  - `limit 8`: 10 stock signals give `list.length === 8` and `more === 2`.
  - `bad m8`: `null`, `{ok:false}` or `{ok:true}` with no asOf all give `s.ok === false`, `s.j === 0`, and crypto still present.
  - `garbage rows ignored`: a signal with kind `"HOLD"`, `day: 4`, `day: "1"` or a missing ticker is not in the list.
  - `nothing readable → null`: m8 null and both coins `{bars:[]}` give `null`.
  - `at` is `new Date(now).toISOString()` and `v === 1`.
- [ ] **Step 2: Extend `scripts/btc-lt-server-test.js`.**
  - The `?lt=desk` routes add `BASE+"/api/bitcoin?lt=desksig"` returning a fixed Sig.
  - `"3 requests: our cached core + Binance + desksig"` replaces the 2-request check.
  - `"sig rides through unchanged"`: `JSON.stringify(lv.sig) === JSON.stringify(SIG)`.
  - `"desksig 502 → no sig key, desk still 200"`.
  - `"desksig body without v:1 → no sig key"`.
  - New block `?lt=desksig`:
    - Routes for mode=8 plus the two ohlc URLs give 200 with cache `public, s-maxage=300, stale-while-revalidate=600`, and the body equals `sigBlock` of the same inputs.
    - All three routes 502 give 502 no-store.
    - On Vercel (`VERCEL_PROJECT_PRODUCTION_URL`), every call goes to `https://prod.example.test/`.
- [ ] **Step 3: Run them to see them fail.**
  - Run: `node scripts/desk-signals-test.js; node scripts/btc-lt-server-test.js`.
  - Expected: desk-signals-test throws "Cannot find module …deskSignalsProvider". btc-lt-server-test shows FAIL on the 3-request and desksig checks.
- [ ] **Step 4: Implement.**
  - Write `sigBlock` and `buildDeskSig` in `deskSignalsProvider.js`. It requires `../../public/system-trading-crypto.js`, and crypto `ats` comes from each body's `fetchedAt`.
  - Export `getJson` from `btcDeskProvider.js`.
  - In `buildDeskLive`, put `getJson(base+"/api/bitcoin?lt=desksig")` in the same `Promise.all`. Set `out.sig` only when the result is an object with `v === 1`.
  - Add `mode === "desksig"` in `longTerm()` and the route line in the header comment.
- [ ] **Step 5: Run the tests to see them pass, plus the full suite.**
  - Run: `node scripts/desk-signals-test.js && node scripts/btc-lt-server-test.js && bash "<scratchpad>/run-all.sh"`.
  - Expected: all PASS, `failed: none`.
- [ ] **Step 6: Run against real data on localhost.**
  - Start `node server.js` in the background (port 4173), then `curl -s "http://localhost:4173/api/bitcoin?lt=desksig"`.
  - Expected: 200 and `v:1`. `s.ok:true` with `asOf` equal to `/api/ohlc?mode=8`'s asOf, `j` = count − short − stale − failed, `c.ok:true`, and `list` matching mode=8 signals plus the site's crypto card. If localhost cannot read `?doc=sdt`, `s.ok:false` is acceptable; note it in the ledger.
- [ ] **Step 7: No commit** (Global Constraints). Ledger line only.

### Task 2: Asset generators — shared Chrome helper, new Thai strings, the dial background and digits

**Files:**
- Create: `esp32-desk/tools/chrome-eval.js`, which exports `evalInChrome(html: string, expression: string) → Promise<any>`. It holds the spawn / DevTools / cleanup logic moved out of gen-thai-text.js.
- Modify: `esp32-desk/tools/gen-thai-text.js` (uses chrome-eval; Google Fonts URL adds weight 300: `Noto+Sans+Thai:wght@300;400;700`)
- Modify: `esp32-desk/tools/thai-strings.js` (new strings below)
- Create: `esp32-desk/tools/gen-dial-assets.js` → writes `esp32-desk/dial_assets.c` + `dial_assets.h`; `--preview <png>` decodes its own output to a PNG
- Create: `scripts/esp32-dial-assets-test.js` (reads the committed generated C; no Chrome)
- Regenerated: `esp32-desk/thai_text.c`, `esp32-desk/thai_text.h`

**Interfaces:**
- Produces in `dial_assets.h`:
  - `extern const lv_img_dsc_t dial_bg;`: 320×240, `LV_IMG_CF_TRUE_COLOR`, 153 600 bytes, little-endian RGB565 (`LV_COLOR_16_SWAP 0`).
  - `extern const lv_img_dsc_t dg_0 … dg_9, dg_colon;`: `LV_IMG_CF_ALPHA_4BIT`. All `dg_0..dg_9` share one width and height (fixed cell); the colon has the same height.
  - `#define DIAL_M 8`, the track margin used in the background and by the seconds dot.
- Produces in `thai_text.h` (ids → `tx_<id>`, `[id, text, px, weight]`):
  - Weekdays for the date line: `dd0`…`dd6` = "วันอาทิตย์ที่", "วันจันทร์ที่", "วันอังคารที่", "วันพุธที่", "วันพฤหัสบดีที่", "วันศุกร์ที่", "วันเสาร์ที่" (13, 300).
  - Months: `dm1`…`dm12` = full Thai month names (13, 300). `dn0`…`dn9` = "0"…"9" (13, 300).
  - Short months: `ms1`…`ms12` = "ม.ค." … "ธ.ค." (10, 300).
  - Quiet state: `q_none` "ไม่มีสัญญาณใหม่" (15, 400) · `q_close` "ราคาปิด" (10, 300) · `q_chk` "ตรวจแล้ว" (10, 300) · `q_of` "จาก" (10, 300) · `q_stk` "หุ้น กับ BTC และ ETH" (10, 300) · `q_stk0` "หุ้น" (10, 300) · `q_cnc` "คริปโตยังไม่มีราคาปิดล่าสุด" (10, 300) · `q_short` "ประวัติราคายังสั้น ยังไม่ตัดสิน" (10, 300).
  - Unknown state: `u_title` "ยังไม่รู้สัญญาณล่าสุด" (15, 400) · `u_have` "ข้อมูลที่มีเป็นราคาปิด" (10, 300) · `u_retry` "จะลองดึงใหม่ทุก 2 นาที" (10, 300).
  - `ack` "แตะจอเพื่อรับทราบ" (10, 300).
  - Signal kinds: `k_buy` "ซื้อ" (11, 700) · `k_topup` "เติมกลับ" (10, 700) · `k_reduce` "ลด 50%" (11, 700) · `k_sell` "ขาย" (11, 700) · `k_half` "ครึ่งไม้" (9, 400).
  - Menu: `pg7` "หน้าปัด · สัญญาณ" (11, 400).

- [ ] **Step 1: Write the failing test** `scripts/esp32-dial-assets-test.js`.
  - `dial_bg data is 153600 bytes`.
  - `pixel (0,0) is dark navy`: decoded RGB565 → RGB888 has r<30, g<40, b in 15..70.
  - `track frame line at (DIAL_M, 120) is champagne-ish`: r>g>b and r−b>25.
  - `centre pixel (160,92) brighter than corner`.
  - `dg_0..dg_9 one width and height; dg_colon same height`.
  - `every new thai id present in thai_text.h`.
  - `no "ขายครึ่งไม้" in thai-strings.js`.
- [ ] **Step 2: Run it to see it fail.** Run: `node scripts/esp32-dial-assets-test.js`. Expected: FAIL, because dial_assets.c is missing.
- [ ] **Step 3: Refactor gen-thai-text.js onto chrome-eval.js with the string list unchanged.**
  - Run: `node esp32-desk/tools/gen-thai-text.js && git diff --stat esp32-desk/thai_text.c esp32-desk/thai_text.h`.
  - Expected: no diff. The refactor is byte-identical. If the diff is not empty, the cause is found and fixed before going on.
- [ ] **Step 4: Add the new strings and weight 300, then regenerate.** Run `node esp32-desk/tools/gen-thai-text.js`, and `preview-thai-text.js` to eyeball the new rows.
- [ ] **Step 5: Write gen-dial-assets.js.**
  - **Background.** Draw it in a Chrome canvas as the mockup's `.a` style:
    - Linear #0e1f3d→#050b19.
    - A radial glow rgba(70,105,170,.42) centred at (160, 92).
    - Sunburst rays at 1.5° alternating ±3.5% white/black, centred at (160, 92).
    - Frame rect (DIAL_M, DIAL_M, 304, 224) stroked rgba(205,176,122,.35) at 0.6 px, plus an inner rect inset 9 px at .18.
    - 60 ticks around the perimeter, clockwise from top-centre: major every 5, 7 px long at .85; minor 3.5 px at .45; both pointing inward.
  - **Encoding.** Convert to RGB565 with 4×4 Bayer ordered dithering, little-endian.
  - **Digits.** Render "0"…"9" and ":" in `400 70px "Sitka Banner"`, each centred in a fixed cell. The cell width is the max digit advance, and the colon cell is its own advance.
    - Crop all glyphs vertically to the union ink box so they share one baseline.
    - Output ALPHA_4BIT, packed the same way as gen-thai-text.
    - Throw if the `measureText("0")` width in Sitka equals the width in `serif` (font missing).
  - `--preview` decodes the C arrays back to RGBA and writes a PNG with zlib (no deps).
- [ ] **Step 6: Run the generator and test to see them pass.**
  - Run: `node esp32-desk/tools/gen-dial-assets.js --preview "<scratchpad>/dial-preview.png" && node scripts/esp32-dial-assets-test.js`.
  - Expected: all PASS. Read the preview PNG: no visible banding, the ticks are crisp, and the digits look like Sitka.
- [ ] **Step 7: No commit.** Ledger line only.

### Task 3: Firmware — signal data, "new" memory, jump / ack, page 8 slot, menu

**Files:**
- Modify: `esp32-desk/esp32-desk.ino`. Change NPAGES 7→8, `PAGE_SECS[7]=10`, `TITLES[7]=&tx_pg7`, `PAGE_NAMES[7]=&tx_pg7`, the `SigRow`/`Sig` structs at the top, mask 0xFF + migration, the menu note position, `fetchDesk` calling `parseSig`, and the loop hooks.
- Create: `esp32-desk/dial.ino` (data part of page 8)

**Interfaces:**
- Consumes: Task 1 `sig` JSON. Task 2 `tx_*` ids.
- Produces (in dial.ino, used by Task 4/5):
  - Data: `struct SigRow { char m[3]; char t[8]; char k[10]; char d[11]; uint8_t n; };` and `struct Sig { bool have; uint32_t at; uint32_t gotMs; bool sOk; char asOf[11]; int n, j, ns; char shortTk[3][8]; int nShort; bool cOk; char cAsOf[11]; SigRow list[8]; int count, more; };`
  - Globals: `Sig SIG, sigIn; bool dialPending;`
  - `bool parseSig(JsonObjectConst o)` → fills sigIn. False unless `v==1` and `at` parses.
  - `bool sigFresh()`: `SIG.have` and, if `time(nullptr) > 1700000000`, `now − SIG.at ≤ 6*3600`, else `millis() − SIG.gotMs ≤ 6h`.
  - `void sigKey(const SigRow&, char* out, size_t n)` → `"m|t|k|d"`. `bool isSeen(const char* key)`. `void ackAll()` writes the keys of `SIG.list` joined by `;` to NVS key `seen`, which prunes old keys.
  - `bool rowNew(int i)` = `!isSeen(key(SIG.list[i]))`.
  - `void afterSig()`: after a good parse, `SIG = sigIn`. If `sigFresh() && pageOn(7) &&` any `rowNew`, set `dialPending = true`, and if no menu/setup screen is open, `showPage(7)`. Then `fillDial()` (Task 4).
  - `void dialAck()`: `ackAll(); dialPending = false; fillDial();`
- Loop rules in esp32-desk.ino:
  - Auto-rotation skips while `dialPending && page == 7`.
  - When the menu or setup screen closes and `dialPending && page != 7 && pageOn(7)`, call `showPage(7)`.
  - A tap with `page == 7 && dialPending` calls `dialAck()` and sets `pageMs = now`, with no page change.
  - Hold 3 s opens the menu as before.
  - `closeMenu` with page 8 switched off clears `dialPending`.
- NVS migration: in `loadSettings`, `pageMask = getUChar("pages", 0xFF)`. If `getUChar("pv", 0) < 1`, then `pageMask |= 0x80; putUChar("pages", pageMask); putUChar("pv", 1)`.
- Menu: 8 tiles fill the grid. The "at least 1 page" note (`tx_one_on`) shows in place of `tx_set_s` (top right) for 2 s.

- [ ] **Step 1: Compile check (the firmware has no unit tests; the build and the board are the gate).**
  - Add a temporary `static_assert(NPAGES == 8, "page 8")` and the `sig` parse call before writing `parseSig`.
  - Run: `"<arduino-cli>" compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app esp32-desk`.
  - Expected: FAIL. `parseSig` is not declared or `NPAGES` is 7.
- [ ] **Step 2: Implement the data part.**
  - Write the structs, parseSig, sigFresh, seen/NVS, afterSig, dialAck, and the loop and menu rules above.
  - `pages[7]` is a full-screen 320×240 box on the main screen at (0,0), hidden by default. `showPage` shows it and moves it to the foreground. dial.ino gets stubs `void buildDial(lv_obj_t *p) {}`, `void fillDial() {}` and `void tickDial() {}` that Task 4 fills in, so this task compiles on its own.
  - The `[desk] ok` log line gains `· sig <count> new <k> fresh <0|1>`.
- [ ] **Step 3: Compile to see it pass.**
  - Run: the same compile.
  - Expected: success, with sketch size printed under 3 MB. Note the RAM figure.
- [ ] **Step 4: No commit.** Ledger line with the flash/RAM numbers.

### Task 4: Firmware — the dial UI (style A + style B blink)

**Files:**
- Modify: `esp32-desk/dial.ino` (UI part: `buildDial(lv_obj_t* p)`, `fillDial()`, `tickDial()`, blink timer)
- Modify: `esp32-desk/esp32-desk.ino`: `buildUi` calls `buildDial(pages[7])`, and `tickClock` calls `tickDial()` once a second.

**Interfaces:**
- Consumes: Task 2 `dial_bg`, `dg_*`, `DIAL_M`, `tx_*`. Task 3 `SIG`, `sigFresh`, `rowNew`, `dialPending`.
- Colours: ivory 0xf4efe4 · champagne 0xcdb07a · champagne bright 0xe9cf96 · dot 0xf1d9a2 · muted 0x9fb0cc · buy 0x5fd39a · reduce 0xf0b54d · sell 0xf07a6e · unknown amber 0xf0b54d · dial fill 0x07112a · dial ring 0x6b604a · arc track 0x1b2438.
- Layout (px, from the mockup):
  - Time row centred at top 22 (dg images in a row, gap 0).
  - Date row centred at top 100: `tx_dd<wday>` + space + day digits `tx_dn*` + `tx_dm<mon>` + B.E. year digits, gap 4, champagne.
  - Dials at top 126: 62×62, gap 16, centred by count.
  - Quiet block centred at top 136. Ack line centred at bottom 17.
  - Seconds dot: 5 px circle, colour 0xf1d9a2, on the perimeter of rect (DIAL_M, DIAL_M, 304, 224), clockwise from top-centre at `sec/60` of the perimeter, inset 4 px inward.
- Kind → colour + words:
  - BUY: green, `k_buy`. TOPUP: green, `k_topup`. HALF: green, `k_buy` + `k_half`.
  - REDUCE: amber, `k_reduce`.
  - SELL: red, `k_sell`. HALFSELL: red, `k_sell` + `k_half`.
- Dial:
  - A `lv_arc` with rotation 270, bg angles 0–360, range 0–3, value n, width 3, rounded, knob hidden, not clickable, inside a circle (fill 0x07112a, 1 px ring 0x6b604a).
  - Ticker: Montserrat 14 in ivory. Crypto rows also get a "7C" Montserrat 10 label in champagne above the ticker.
  - A new row gets a 5 px champagne-bright dot above the circle.
- Order: unseen rows first (stable), then the rest. With count > 3, show 2 dials plus a third showing "+N" (N = count − 2 + more), ivory Montserrat 16, ring champagne. It blinks if any hidden row is unseen.
- Blink (style B): an `lv_timer` every 500 ms, active only while `dialPending`. It toggles each unseen dial's arc colour, kind image recolour and new-dot between full and `lv_color_mix(c, black, 115)`. It stops and restores full colour on ack.
- States:
  - **Signals:** dials shown. If `dialPending`, the ack line `tx_ack` shows in muted colour.
  - **Quiet** (`sigFresh() && SIG.sOk && count == 0`):
    - Line 1: `q_none` in 0xe9dcc0.
    - Line 2: `q_close` + Montserrat 10 day number + `ms<mon>` + `q_chk` + `j` + `q_of` + `n`. It ends with `q_stk` when `cOk`, else `q_stk0` + `q_cnc`.
    - Line 3 (only when `ns > 0`): the short tickers (Montserrat 10, space-joined, `+k` when ns > 3) + `q_short`.
  - **Unknown** (`!sigFresh() || !SIG.sOk`):
    - `u_title` in amber.
    - When `SIG.have`, `u_have` + day + `ms<mon>` of `SIG.asOf`.
    - `u_retry`.
    - No dials, no blink, no jump.
  - Before NTP sync (`time(nullptr) < 1700000000`): the time row, the date row and the seconds dot are hidden.

- [ ] **Step 1: Compile check.** In the Task 3 stub `buildDial`, reference `dial_bg` and `dg_0` before adding the `dial_assets.h` include. Run the compile. Expected: FAIL, `dial_bg` undeclared, which proves the stub is the one being built.
- [ ] **Step 2: Implement the UI as above.** `tickDial` returns early when `page != 7`; it updates the time and date only when the minute or day changes, and moves the dot each second.
- [ ] **Step 3: Compile to see it pass.** Expected: success. Note the flash/RAM delta (the background adds about 154 KB of flash and no RAM).
- [ ] **Step 4: No commit.** Ledger line.

### Task 5: Dev tools, flash, and proof on the real board

**Files:**
- Create: `esp32-desk/devtools.ino` with a serial command reader in `loop`:
  - `shot`: for y = 0..239, `lcd.readRect(0, y, 320, 1, lgfx::rgb565_t*)`, then print `R<y> <base64 of RGB888 row>`. Ends with `SHOT END`.
  - `demo` (2 rows: NVDA BUY n1 m8 · BTC REDUCE n2 7c) · `demo5` (NVDA BUY 1 · AMD HALF 1 · META REDUCE 2 · DDOG SELL 3 · BTC REDUCE 2 7c) · `demo0` (quiet: sOk, n 24, j 22, short CBRS SPCX, cOk, asOf 2026-12-29) · `demox` (have=false) · `real` (back to the last fetched block).
  - Each demo sets `at` = now and runs `afterSig()`.
- Create: `esp32-desk/tools/serial-shot.ps1`. It opens COM4 at 115200 with DTR/RTS false (no reset), writes `shot`, collects lines until `SHOT END`, then runs the Node converter. Parameters: `-Port COM4 -Out <png>`.
- Create: `esp32-desk/tools/shot-to-png.js <log> <png>` (zlib PNG, no deps)
- Modify: `esp32-desk/README.md` (page 8 row in the table · how the jump and ack work · menu 8 tiles · the `shot`/`demo` tools under a developer note)

- [ ] **Step 1: Compile, flash, read the boot log.**
  - Run: compile, then `"<arduino-cli>" upload -p COM4 --fqbn esp32:esp32:esp32:PartitionScheme=huge_app esp32-desk`, then read serial for 40 s (scratchpad serial-read pattern, RTS pulse reset is fine here).
  - Expected:
    - `[desk] settings: pages 0xFF` (the migration turned page 8 on).
    - UI built, with heap free at least 150 KB.
    - `[desk] ok … sig 0 … fresh 0`: prod has no desksig until push, so expect `sig` absent.
    - Heap after TLS at least 80 KB.
- [ ] **Step 2: Run the demo states and take screenshots.**
  - For each of `demo`, `demo5`, `demo0`, `demox`: send the command, wait 2 s, then run `serial-shot.ps1 -Out "<scratchpad>/dial-<name>.png"`, and Read each PNG.
  - Expected:
    - `demo`: the board jumped to page 8, there are 2 dials (green NVDA with the new dot, amber BTC with 7C), and the ack line shows.
    - `demo5`: unseen rows first, and the third dial reads "+3".
    - `demo0`: the quiet text with "22" and "24", the short line "CBRS SPCX", the clock and the Thai date.
    - `demox`: amber "ยังไม่รู้สัญญาณล่าสุด".
    - No banding stripes on the background, and nothing overlaps.
  - If `readRect` returns all-black, log a ruling and ask the user to look at the board instead.
- [ ] **Step 3: Check blink and ack.**
  - After `demo`, take two `shot` captures about 500 ms apart: the NVDA arc colour differs between them.
  - Then tap: the serial log shows `[desk] ack` and the next 10 s rotation resumes.
  - Then send `demo` again: there is no jump (the keys are seen). Send `demo5`: it jumps (new keys).
- [ ] **Step 4: Check that the menu is respected.**
  - Turn page 8 off in the menu, then send `demo5` with new keys: there is no jump.
  - Turn page 8 back on. With the menu open, send `demo5`: the jump happens right after the menu closes.
- [ ] **Step 5: Check heap stability.** Watch 5 fetch cycles in serial. Expected: heap steady within about 2 KB after the first.
- [ ] **Step 6: Run the full Node suite.** Run: `bash "<scratchpad>/run-all.sh"`. Expected: `failed: none`.
- [ ] **Step 7: Run the final whole-change review** (Opus, per executing-plans), then fix Critical/Important findings with RED→GREEN, then rerun the suite. Update memory `esp32-desk.md` and the MEMORY.md line. No commit until "push git".
- [ ] **Step 8 (after the user says "push git"):** commit, push, check prod `?lt=desksig` returns 200 with `v:1`, then confirm on the board's serial `sig <count> fresh 1` and take a `shot` of the live page 8.
