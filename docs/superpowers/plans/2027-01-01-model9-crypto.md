# Model 9 (BTC / ETH) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** BTC / ETH ใช้ Model 9 (7C ที่ EMA 12 ≤ EMA 26 = ขายหมด · ไม่มี REDUCE) แทน Model 7C ทุกที่ที่แสดงสัญญาณคริปโต

**Architecture:** กติกาอยู่ที่ `public/system-trading-crypto.js` ที่เดียว (ทุกหน้า + ESP32 อ่านจากที่นี่) · รายการแจ้งเตือนคริปโตติด `model "9"` และตัวอ่านนับเฉพาะที่ติด · ป้าย "7C" ของคริปโตทุกจุดเป็น "Model 9" / "M9" · เฟิร์มแวร์ ESP32 รับรหัสแถว "9"

**Tech Stack:** vanilla JS ES5 (browser + Node require) · Node test scripts `scripts/*-test.js` · Arduino (esp32 core 4.0.0 · LVGL 8.3) ผ่าน arduino-cli ของ Arduino IDE 2

**Spec:** docs/superpowers/specs/2027-01-01-model9-crypto-design.md

## Global Constraints

- Model 9 zones: BUY = EMA 12 > EMA 26 · Close > SMA 200 · ROC 63 > 0 · SELL = EMA 12 ≤ EMA 26 **หรือ** Close ≤ SMA 200 · HOLD = EMA 12 > EMA 26 · Close > SMA 200 · ROC 63 ≤ 0 · null = ไม่มี SMA 200 / ไม่มีข้อมูล
- ตัวชี้วัด / นับวันปฏิทิน / alert 3 วัน / หมดอายุ `dayMs(since) + 4·DAY` ไม่เปลี่ยน · `cal: "7d"` คงเดิม
- ห้ามแตะ: `model8-rules.js` · `system-trading-engine.js` · 7C ของหุ้น · `lib/public-7c-signals.js` · judge ของ Decision Journal
- CRLF คงไว้ใน app.js · server.js · asset-page.js · api/ohlc.js · marketDataProvider.js · portfolio-core.js · api/portfolio-holdings.js
- ไม่มี ฿ ใน title / aria-label · ห้ามวลีที่เทสต์แบนทั้งเว็บ `/EMA12\/26 · SMA200/` และ `/กฎ [123]/`
- แท็กใหม่: ตระกูล sdt `20270101-r18-sdt-8` (ลงท้ายตรงกับ VERSION ของ engine ที่ไม่แตะ = sdt-8) · nav `20270101-nav-58` · `20270101-acm-3` · `20270101-ac-3` · `20270101-hs-8` · `20270101-sg-10`
- เขียนสคริปต์ด้วย Write tool เท่านั้น · ไม่ commit จนผู้ใช้สั่ง "push git" · ห้าม `git add document-specialist-skill/`

## Review Focus

1. แท็บที่เปิดค้างก่อนเปลี่ยน (โค้ด 7C) เขียน `sdtAlerts_v1` ด้วยรายการคริปโต REDUCE ที่ไม่มี model → ต้องไม่ขึ้นบน /home · แบนเนอร์ · ป้ายเมนู (Task 2)
2. EMA ตัดลงเหนือ SMA 200 แล้วราคาหลุด SMA 200 ทีหลัง = SELL ต่อเนื่องก้อนเดียว ไม่มีแจ้งเตือนรอบสอง (Task 1)
3. ผลสแกนที่จำไว้ในเบราว์เซอร์ตั้งแต่ก่อนเปลี่ยน → เปิดหน้าแล้วการ์ดคิดใหม่เป็น Model 9 ทันทีจากราคาที่จำไว้ ไม่ต้องสแกนใหม่ (Task 3)
4. ลูกศรคริปโตบนกราฟ = การ์ด replay ทุกวัน ไม่มี REDUCE · ราย W/M วางแท่งเดิม (Task 4)
5. บอร์ด ESP32 เฟิร์มแวร์เก่าเจอ `m: "9"` = แถวหาย → แฟลชก่อน push · เฟิร์มแวร์ใหม่รับทั้ง "9" และ "7c" (Task 5)

---

### Task 1: กติกา Model 9 ในโมดูลคริปโต

**Files:**
- Modify: `public/system-trading-crypto.js` (หัวไฟล์ · `VERSION` · `zoneAt` · `alertsOf` · export)
- Test: `scripts/system-trading-crypto-test.js`

**Interfaces:**
- Produces: `SystemTradingCrypto.MODEL === "9"` · `VERSION === "sdtc-2"` · `scan()` row.zone ∈ {"BUY","SELL","HOLD",null} · `alertsOf()` items `{ ticker, kind ("SELL"|"BUY"), label, since, last, bars, expiresAt, cal: "7d", model: "9" }`

- [ ] **Step 1: แก้เทสต์ให้เป็น Model 9 (ล้มก่อน)**
  - VERSION `sdtc-2` · `C.MODEL === "9"`
  - `EMA_BEAR_ABOVE` → `zone === "SELL"` · `conds.ema === false` · `conds.sma === true`
  - ส่วน "same runs as the engine": `EMA_BEAR_ABOVE` SELL since/runBars = engine `reduce` run · `DOWN` SELL since ≤ engine `sell` since และแท่งก่อน since ไม่ใช่ SELL (หรือไม่มี SMA 200)
  - ส่วนนับวัน + alert: ใช้ `EMA_BEAR_ABOVE` เดิม kind คาด `"SELL"` · คีย์ alert = `["bars","cal","expiresAt","kind","label","last","model","since","ticker"]` · `model === "9"`
  - ใหม่ "EMA down above SMA then close under SMA = one SELL run": fixture `chain(100, [[258, 1], [20, -1], [60, -4]])` → ทุก prefix ตั้งแต่วัน EMA ตัดลง zone SELL · since ไม่เปลี่ยน · `alertsOf` ทุก prefix หลังวันที่ 3 = []
  - ใหม่ oracle: series zigzag 700 แท่ง (`chain(100, [[150,1],[60,-1.5],[90,1.2],[40,-2],[120,1],[70,-1],[170,0.8]])`) ทุก prefix ≥ 200: zone = z9(i) ที่คิดเองจาก `AITechnicalIndicators` (calculateEMA 12/26 · calculateSMA 200 · close/close[i−63] > 1) · ไม่มี REDUCE สักแท่ง · kinds ของ alertsOf ⊂ {SELL, BUY}
- [ ] **Step 2:** `node scripts/system-trading-crypto-test.js` — Expected: FAIL (VERSION · REDUCE · คีย์ model)
- [ ] **Step 3: แก้โมดูล** — `zoneAt(i)`: null → `closes[i] <= s || a <= b` ⇒ "SELL" → ROC ⇒ "BUY" / "HOLD" · `MODEL = "9"` export · `alertsOf` push `model: MODEL` · หัวไฟล์อธิบาย Model 9 (ผู้ใช้ 2027-01-01 + ตาราง)
- [ ] **Step 4:** รันเทสต์เดิม — Expected: PASS ทุกข้อ

### Task 2: แจ้งเตือนคริปโตติด model "9" · ตัวอ่านนับเฉพาะที่ติด

**Files:**
- Modify: `public/system-trading-store.js` (`slimCoin` · `shownAlert` · คอมเมนต์) · `public/app-navigation.js` (`sdtAlertsAt` · คอมเมนต์)
- Test: `scripts/system-trading-store-test.js` · เทสต์ที่ครอบ `sdtAlertsAt` (ตัวที่โหลด app-navigation ใน vm — หาใน `scripts/system-daily-trading-page-test.js`)

**Interfaces:**
- Consumes: alert `model: "9"` จาก Task 1
- Produces: `slimCoin(a)` คง `model: "9"` เมื่อมี · `shownAlert(a)` = `(isCoinAlert(a) && a.model === "9") || a.model === "8"` · `sdtAlertsAt` เงื่อนไขเดียวกัน

- [ ] **Step 1: เทสต์ (ล้มก่อน)** — store: `writeCryptoAlerts` แล้วรายการใน localStorage มี `model "9"` · รายการคริปโตที่ไม่มี model (เขียนตรงลง localStorage) → `readAlerts` / `alertsInfo().items` ไม่มี · มี model "9" → มี · nav: `sdtAlertsAt` นับคริปโตที่มี "9" และไม่นับที่ไม่มี · หุ้น model "8" ยังนับ
- [ ] **Step 2:** รันทั้งสองเทสต์ — Expected: FAIL ที่ข้อใหม่
- [ ] **Step 3:** แก้ตาม Interfaces
- [ ] **Step 4:** รันซ้ำ — Expected: PASS

### Task 3: ข้อความบนหน้า (การ์ด SDT · การ์ดกติกา · /signals · /home)

**Files:**
- Modify: `public/system-daily-trading-page.js` (`CX_DO` · `CX_WHY` · `CX_BADGE` · `coinTileHtml` · `CX_OPEN` · หัวการ์ด 2 จุด · `RULES_HTML` บรรทัด Model 8 + ย่อหน้าคริปโต · `CX_CHECKS` คอมเมนต์) · `public/signals-page.js` (`COIN_DO` · `COIN_LABEL` · `COIN_CLASS` · aria-label) · `public/home-sdt-card.js` (บรรทัด hs-sub)
- Test: `scripts/system-daily-trading-page-test.js` · `scripts/signals-page-test.js` · `scripts/home-sdt-card-test.js`

**Interfaces:**
- Consumes: row.zone ∈ BUY/SELL/HOLD/null · row.conds จาก Task 1

- [ ] **Step 1: เทสต์ (ล้มก่อน)**
  - SDT: หัวการ์ด `คริปโต · Model 9` · aria-label `สัญญาณ Model 9 ของคริปโต` · เหรียญ EMA ลงเหนือ SMA → ป้าย SELL + เหตุผล `EMA 12 ≤ EMA 26` (ไม่มี `Close ≤ SMA 200`) · เหรียญใต้ SMA + EMA ลง → เหตุผลมีทั้งสองข้อ · BUY ไม่มี `ถ้าเคยลดไว้` · ไม่มีคำ `Model 7C` ในการ์ดคริปโตและย่อหน้าคริปโตของการ์ดกติกา · การ์ดกติกามี `คริปโตใช้ Model 9` · ผลสแกนที่จำไว้ (crypto part) เปิดหน้าแล้วเป็น Model 9 โดยไม่มีคำขอ /api/ohlc
  - /signals: aria-label `สัญญาณ Model 9 ของคริปโต` · ไม่มี `REDUCE 50%` ในส่วนคริปโต
  - /home: hs-sub `คริปโต (Model 9) 3 วันแรก (นับทุกวัน)` เมื่อมีรายการคริปโต (model "9")
- [ ] **Step 2:** รันสามเทสต์ — Expected: FAIL ที่ข้อใหม่
- [ ] **Step 3: แก้ข้อความ**
  - `CX_DO.SELL` คงเดิม · ลบ `REDUCE` · `BUY: [["ถ้ายังไม่ถือ","ซื้อ"],["ถ้าถืออยู่","ถือต่อ"]]`
  - เหตุผล SELL จาก conds: `conds.ema === false` → "EMA 12 ≤ EMA 26" · `conds.sma === false` → "Close ≤ SMA 200" (ทั้งคู่คั่น " · ")
  - การ์ดกติกา Model 8: `… ใช้กับหุ้น · คริปโตใช้ Model 9` · ย่อหน้าคริปโต: `<b>คริปโต (BTC · ETH) — Model 9:</b>` ตามตารางในสเปก (SELL เมื่อ EMA 12 ≤ EMA 26 หรือ Close ≤ SMA 200 = ขายทั้งหมด · ไม่มีลด 50% · ใต้ SMA 200 ไม่ซื้อแม้ EMA ตัดขึ้น · BUY ครบ 3 ข้อ · HOLD) + ส่วนเดิมเรื่องแท่งทุกวัน / ไม่คิดเงิน / แจ้งเตือนวันปฏิทิน (SELL · BUY)
  - /signals + /home ตาม Step 1
- [ ] **Step 4:** รันสามเทสต์ — Expected: PASS

### Task 4: กราฟ /chart + /asset

**Files:**
- Modify: `public/asset-chart-model.js` (`VERSION` acm-3 · `modelFor` → "9" · `badge7C`→`badge9` model "9" · `titleOf` "Model 9" · `markers7C`→`markers9` model "9" · คอมเมนต์) · `public/asset-chart.js` (`is7C`→`isCoin9` · ชิป "M9" · ข้อความ arrowsTitle / note / "Model 8 / 9" · `VERSION` ถ้ามี) · `public/app-navigation.js` (PAGE_META /chart subtitle `ลูกศรสัญญาณ Model 8 / 9`)
- Test: `scripts/asset-chart-model-test.js` · `scripts/asset-chart-mount-test.js` · `scripts/chart-page-test.js`

**Interfaces:**
- Consumes: `SystemTradingCrypto.scan` Model 9 (Task 1)
- Produces: `AssetChartModel.modelFor("BTC-USD") === "9"` · badge `{ model: "9", … }` · markers `{ date, kind ∈ BUY|SELL, model: "9" }`

- [ ] **Step 1: เทสต์ (ล้มก่อน)** — modelFor BTC/ETH = "9" · badge EMA_BEAR → kind SELL model "9" title ขึ้นต้น `Model 9 · ขาย` · markers คริปโตไม่มี REDUCE และเท่ากับ replay ของ `SystemTradingCrypto.scan` ทุกวัน (เทสต์ replay เดิมเปลี่ยน model เป็น "9") · mount: ชิปคริปโต `<b>M9</b>` · title ปุ่มลูกศร `Model 9 แบบการ์ดคริปโต` · ข้อความ SOL-USD `Model 9 ใช้กับ BTC / ETH` · chart-page: ข้อความเดียวกัน
- [ ] **Step 2:** รันสามเทสต์ — Expected: FAIL
- [ ] **Step 3:** แก้ตาม Interfaces
- [ ] **Step 4:** รันซ้ำ — Expected: PASS

### Task 5: ESP32 — เซิร์ฟเวอร์ส่ง "9" · เฟิร์มแวร์รับ "9"

**Files:**
- Modify: `lib/data-providers/deskSignalsProvider.js` (`m: "9"` · คอมเมนต์) · `esp32-desk/dial.ino` (ตัวกรองรับ "9" หรือ "7c" · ป้าย `s.sys` ตั้งข้อความต่อแถว "9" → "M9" · "7c" → "7C" · คอมเมนต์) · `esp32-desk/esp32-desk.ino` (คอมเมนต์ SigRow / หัวไฟล์) · `esp32-desk/devtools.ino` (demo แถวคริปโต `"9"` kind SELL)
- Test: `scripts/desk-signals-test.js`

- [ ] **Step 1: เทสต์ (ล้มก่อน)** — แถวคริปโต `m === "9"` (ทุกที่ที่เทสต์หา "7c") · ไม่มีแถว kind REDUCE จากคริปโต
- [ ] **Step 2:** `node scripts/desk-signals-test.js` — Expected: FAIL
- [ ] **Step 3:** แก้ provider + เฟิร์มแวร์
- [ ] **Step 4:** รันเทสต์ — Expected: PASS · คอมไพล์: `arduino-cli compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app esp32-desk` — Expected: สำเร็จ ขนาดไม่เกินพาร์ทิชัน
- [ ] **Step 5: แฟลช (ถ้าบอร์ดเสียบ COM4)** — upload แล้วอ่าน serial: ดึงได้ · `demo` ขึ้น BTC "M9" · `real` กลับค่าจริง · ถ้าไม่มีบอร์ด: บันทึก Ruling และบอกผู้ใช้ว่าต้องแฟลชก่อน push

### Task 6: แท็ก · ทั้งชุด · ตรวจของจริง

**Files:**
- Modify: ทุก html ที่โหลดไฟล์ตระกูล sdt (system-daily-trading · signals · home · decision-journal · asset · chart) → `20270101-r18-sdt-8` (ลงท้ายตรงกับ VERSION ของ engine ที่ไม่แตะ = sdt-8) · `SDT_SCRIPTS` ใน app-navigation · html 16 หน้า nav-57 → nav-58 · asset/chart acm-3 · ac-3 · home hs-8 · signals sg-10
- Test: เทสต์ที่ตรึงแท็ก (allocation-card · asset-glass · chart-page · decision-journal-view · home-sdt-card · signals-page · system-daily-trading-page) — เพิ่มแท็กเก่าลงรายการแท็กเก่าที่เทสต์ใช้ตรวจ

- [ ] **Step 1:** แก้เทสต์แท็กเป็นค่าใหม่ → รัน — Expected: FAIL
- [ ] **Step 2:** แก้แท็กใน html + SDT_SCRIPTS → รัน — Expected: PASS
- [ ] **Step 3:** ทั้งชุด `bash run-all.sh` (scratchpad) — Expected: ทุกไฟล์ผ่าน
- [ ] **Step 4: ของจริงบน localhost** — สคริปต์ดึง `/api/ohlc` BTC/ETH: zone ตอนนี้ SELL ทั้งคู่ · since BTC 2026-10-23 · ETH 2026-10-11 · ลูกศร `markersOf` = replay scan · headless Edge 1280 + 390: การ์ดคริปโต / การ์ดกติกา / /signals / /chart/BTC-USD ชิป M9 ไม่มี JS error (ใช้ sessionStorage dummy + snapshot สังเคราะห์เท่านั้น)
