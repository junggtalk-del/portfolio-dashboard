# Model 8 — replaces Model 7C for stocks (2026-12-29)

## The user's words (verbatim, in order)

> งั้นฉันจะใช้ตัวนี้ในการรัน model system trade ขอตั้งชือว่า model8

> 7C คือแบบเดิม ซึ่ง ฉันจะใช้แบบใหม่ที่เราคุย ฉันก็ต้องเปลี่ยนชื่อ model เป็น model8 โดย 7C ก็ให้มันอยุ่เหมือนเดิม แต่ฉันไม่ใช้แล้ว
> จะใ้ model8 แทนในการเตือนในระบบของฉัน · เรื่องครึ่งไม้ ขอให้เข้าเงื่อนไขในหุ้นกลุ่มของฉันก็เตือนมาเลย เดี๋ยวฉันตัดสินใจเอง
> เพราะฉะนั้น ในหน้า model8 ที่ไม่ต้อง login ก็๋ให้บอกไปว่าเข้าเงื่อนไข ซื้อครึ่งไม้ ก็แค่นั้นเอง · จะเอา model8 มาแทน 7C เลย ทุกๆที่
> ส่วนข้อมูล journal ที่ตัดสินด้วยกติกา 7C ไปแล้วก็ปล่อยไว้ เราคิดแบบเดินหน้า · คุณอ่านในเข้าใจ แล้วสรุปมาก่อนทำนะ จะได้ไม่พลาด

> ใช่แล้ว ใช้ model8 เลย   (new Journal entries are judged by Model 8)

> ไม่ต้องเพิ่มเงื่อนไขอะไรแล้ว มันเริ่มซับซ้อนเทียบกับผลตอบแทนแล้วไม่คุ้มค่า อยากได้แบบ simple   (no whipsaw filter, no cool-down)

> สำหรับหุ้น สรุปจบแล้วคือ model8 · คริปโตใช้ 7C ตามที่แนะนำ · งั้นลุยได้เลย

## Why

The user ran a 10-year backtest (docs/backtest/2026-12-28-model7c-no-dip-two-stage.html, §1–4) and adopted one variant of
7C as the model they trade with. On the Colab basis (adjusted closes, 2017-01-03 → 2026-12-24, grades 15/8/5, next-close
fills, 0.3% a leg) it gave **32.36% a year · Max DD −25.71% · average DD −8.54%** against 7C's 28.56 / −27.33 / −9.11, won
10 of 10 years and 22 of 22 leave-one-out runs. They want every alert, card and book that today says "7C" for stocks to
say and do Model 8, from now on, while 7C stays in the code untouched.

## The rule — Model 8 (exact)

Model 8 is Model 7C with two changes. Everything not listed here is 7C as it is today (grades and targets 15/8/5, OK bands
A 10–15 · B 7–10 · C 3–6, priority grade → momentum, held stocks topped up before new entries, REDUCE = down to half the
grade cap, no minimum trade, the cash gate, "unjudged" when a signal cannot be computed, alerts for the first 3 trading
days of a run, money in baht from PM or the typed capital, …).

1. **SMA 225 replaces SMA 200 everywhere** — the entry condition (close > SMA 225), SELL (close ≤ SMA 225) and REDUCE
   (EMA 12 ≤ EMA 26 while close > SMA 225). A stock with fewer than 225 closes has no SMA and is "unjudged" / never bought
   (as 7C does below 200).
2. **The half lot (ครึ่งไม้)** — the backtest's "แบบ 1 + QQQ > SMA 150" (`two: "m1"` + `gateEarly150`):
   - **The half episode** of a stock (a fact of its prices alone): take its latest **fresh EMA cross** C — a close with
     EMA 12 > EMA 26 whose previous close had EMA 12 ≤ EMA 26. The episode is **alive** when (a) on C, QQQ's close (its
     last close on or before C's date) is **not below** QQQ's own SMA 150, (b) the stock does not meet all three entry
     conditions on any close from C through today. Then:
     - EMA 12 > EMA 26 today → the episode is **open**, on day N = closes from C to today counted with C as day 1.
     - EMA 12 ≤ EMA 26 today → the episode is **broken**, since the first close after C with EMA 12 ≤ EMA 26.
   - **Buy half (kind `HALF`, "ซื้อครึ่งไม้")**: the stock is not held and its episode is open on day 1–3. Target = **half
     the grade cap** (7.5 / 4 / 2.5). Cash: **after every other buy** (held top-ups → new entries → half lots); among
     several half lots the engine's own priority (grade, then momentum, then watchlist order).
   - **A held half lot**: a held stock whose weight is unknown or **≤ 75% of its grade cap** and whose episode is alive.
     (When a holding was bought cannot be seen, so its size and the prices decide — see "Evidence" for what this costs
     against the backtest.)
     - episode open → **HOLD** — including below SMA 225 (no SELL while EMA is up) · REDUCE does not apply · no top-up.
     - episode broken → **sell all of it (kind `HALFSELL`, "ขายครึ่งไม้")**, its run starting on the first EMA-down close.
   - **Half → full**: the first close with all three met ends the episode; the lot is **topped up to the target** (kind
     `TOPUP`) — even when the user's band would call a half-cap holding "in band" — and is an ordinary holding from then on.
3. Nothing else: **no whipsaw filter, no cool-down, no extra condition** (the user, above).

Crypto (BTC / ETH card) **stays Model 7C** — the user picked it after docs/backtest/2026-12-29-crypto-ema-7c-model8.html.

## Evidence for the identity rule (builder check, 2026-12-29)

- Of 261 fresh crosses with QQQ ok and not all three (22 stocks, 2016–2026), **82 (31%)** came while a replay "as if the
  system had been followed" held the stock reduced. A replay-based identity would have dropped those half signals, so the
  identity is taken from prices + the held size instead (scratchpad `bt/m8-gap.js`).
- The backtest with the half-lot flag re-derived every day the way the site will (held · ≤ 75% of the target · episode
  alive; topped up on all three): **32.13 / −25.66 / −8.47** vs the fill-flag backtest's 32.36 / −25.71 / −8.54
  (−0.23 a year, drawdowns a hair shallower; leave-one-out median −0.25) — `bt/q2-worker.js` `sp.ident = "stateless"`.

## Goals

- Model 8 drives every stock alert and book that 7C drives today: /system-daily-trading (table, signals block, alert
  banner, trades card, ledger, real vs system card), /signals (phone), card 1 of /home, the red menu badge, and
  "พอร์ตตามระบบ" from the switch day on.
- A half-lot signal is raised whenever its condition is met in the user's list, cash or not — the user decides
  ("เข้าเงื่อนไขในหุ้นกลุ่มของฉันก็เตือนมาเลย เดี๋ยวฉันตัดสินใจเอง").
- New public page **/model8** (no login), like /model7c: lights + signals, and a stock whose half episode is open on day
  1–3 says **"เข้าเงื่อนไข ซื้อครึ่งไม้"** — nothing more.
- Decision Journal: every judgment made from now on uses Model 8; verdicts already frozen by 7C stay as they are.

## Non-goals

- No change to 7C itself: `SystemTrading.scan` / `indicatorsOf` / `alertsOf` called the way they are today return exactly
  what they return today. The Journal's frozen judge `m7c-1`, lib/public-7c-signals.js (/model7c), the crypto module
  (system-trading-crypto.js) all keep calling 7C.
- /model7c stays as it is (live, still 7C). Its returns box stays hidden.
- No returns / track-record box on /model8 (not asked).
- No re-judging of old Journal entries; no rewriting of the port book's past days.
- No new grades, targets, bands, alert lengths, menu entries. No one-time "switch" alert (see "Switch day").

## Anti-goals (a failure even if it "works")

- Any 7C number moving — the Journal's frozen verdicts, /model7c, the crypto card.
- A page that mixes 7C and Model 8 without saying which: every place that names the model says Model 8 for stocks and
  7C for crypto.
- Stored results computed by 7C shown under a Model 8 label (a 7C-era scan record is rescanned — see "Data").
- A half-lot alert lost because the model has no cash for it.
- The same stock getting a different Model 8 answer on two surfaces (page / phone / home / Journal / public): all of
  them read the half episode from the one function in model8-rules.js.

## Approaches considered

1. **(picked) One engine, a model switch, plus a pure Model 8 rules module.** `system-trading-engine.js` keeps the one
   money logic (apportion, bands, queue, cash gate, deltas, alerts) and gains `model: "8"` on `scan` / `alertsOf`. A new
   pure module `public/model8-rules.js` holds what is Model 8's own: indicators on SMA 225, the half episode, the replay
   used by /model8. Page, /signals, /home, port, /model8 and the Journal all read the same two files. 7C's default path is
   pinned by golden tests. Trade-off: touches the file 7C lives in — paid for with the golden tests.
2. **A full copy (`model8-engine.js` with its own scan).** 7C's file never opened, but the money rules — the user's,
   decided over five rounds — would live twice and drift the first time one is fixed. Rejected.
3. **A rule-table interpreter for any model.** Over-built for two models; rejected (the user: "simple").

The user handed the how to me ("ลุยได้เลย"); approach 1 is my call.

## Design

### A. `public/model8-rules.js` (new, pure, ES5 · `window.Model8Rules` · Node `module.exports`)

- `VERSION = "m8r-1"`, `SMA_N = 225`, `QQQ_SMA_N = 150`, `HALF_DAYS = 3` (= the engine's ALERT_DAYS),
  `HALF_MAX_SHARE = 0.75`.
- `indicatorsOf(series)` — same shape as `SystemTrading.indicatorsOf` (date, close, bars, ema12, ema26, sma, roc63,
  roc126, momentum, runs { sell, reduce, entry }) with SMA 225 in every test (`smaN: 225`). Uses AITechnicalIndicators
  like the engine.
- `qqqOkOn(qqqSeries, date)` → true (close ≥ SMA 150 on QQQ's last close on or before `date`) · false · null (no QQQ
  close on or before it / fewer than 150 QQQ closes up to it).
- `halfEpisode(series, qqqSeries)` → the stock's half episode as defined in the rule, from cleaned closes:
  `{ state: "open", cross, day }` · `{ state: "broken", cross, since, bars }` (bars = closes from `since` to today) ·
  `{ state: "graduated", cross }` (QQQ ok on C, all three met since C — used only for the top-up guarantee) ·
  `{ state: "qqq-unknown", cross }` (QQQ's answer for C is null — never treated as a half) · `null` (no fresh cross among
  the closes that have SMA 225 and ROC 63, QQQ was below SMA 150 on C, or anything unreadable). Never turns null, "",
  NaN into 0.
- `walk(series, qqqSeries)` — only for /model8's non-half wording ("as if the system had been followed from the first
  close with an SMA 225, nothing held"): states none · half · full · reduced; events BUY, TOPUP, REDUCE, SELL as in the
  backtest's state machine (none + all three → BUY · half + all three → TOPUP · full + close ≤ SMA → SELL · full + EMA
  down → REDUCE · reduced + close ≤ SMA → SELL · reduced + all three → TOPUP; half entered and left on its own HALF /
  HALFSELL transitions so a following all-three day reads TOPUP). crypto-bt2.js `run(…, "m8")` is the reference.

### B. Engine — `scan(input)` with `input.model === "8"` (VERSION `sdt-8`)

- Default (no `model`, or `"7c"`): today's code path. Golden test: fixtures through the file before and after give
  deep-equal results for `scan`, `indicatorsOf`, `alertsOf`.
- `model: "8"` + `input.qqq` (QQQ bars, same forms as `series`):
  - Indicators from `Model8Rules.indicatorsOf`. Rows carry `sma` + `smaN: 225`; `sma200` stays only on 7C rows (the
    builder moves the page's readers to `sma` / `smaN`).
  - Each row gets `half` = `Model8Rules.halfEpisode(series, qqq)` (null when none).
  - **Held** (weight unknown or ≤ 75% of the cap) with `half.state` open → `HOLD` (notes `half`, plus `half-below-sma`
    when close ≤ SMA 225). Broken → action `HALFSELL`, target 0, `since` / `runBars` from `half.since`. Held + graduated +
    qualifies → room = cap − current weight **regardless of band** (the top-up guarantee). Any other held stock → 7C's
    held logic on SMA 225.
  - **Not held**, `half.state` open, day 1–3, does not qualify → action `HALF`, target min(cap / 2, cash left after every
    BUY and top-up), `since` = C, `runBars` = day. No cash left → action `HALF`, weight 0, note `no-cash` — **still an
    alert**. Day > 3 → `WATCH` (note `half-missed`). `qqq-unknown` → `WATCH` (note `qqq-unknown`, no alert).
- `alertsOf(res)` adds kinds `HALF` and `HALFSELL` (days 1–3 as today; `HALF` with `no-cash` too). Alerts keep their
  8 keys + `model: "8"` (my call — lets readers label an alert; alerts without it are 7C). The store's `slim` keeps the
  new key.
- `ACTIONS` gains `HALF`, `HALFSELL`; display order SELL, HALFSELL, REDUCE, BUY, HALF, HOLD, WAIT, WATCH (my call).

### C. Data — store (VERSION `sdts-4`)

- `DAYS` 420 → **800** calendar days (~550 closes) so SMA 225 and ROC 63 exist on ~325 closes back — enough to find the
  latest cross and check "no all three since" (a cross older than the closes that have SMA 225 = no episode). The crypto
  part uses the same fetch; its 7C numbers do not move (a test pins the crypto result on a fixture).
- QQQ is fetched with every stock scan as its own part `rec.qqq = { series, at }` (like `rec.crypto`, never in
  `tickers` / `failed` / `ok`). Failed → the part kept before stays; none at all → Model 8 runs with `qqq` null (no half
  signals; rows whose latest cross needs QQQ say `qqq-unknown`).
- `needsScan` is also true for a record without `rec.qqq` or older than the switch (a 7C-era record) — the first visit
  after the switch rescans; until it lands the page says so instead of drawing 7C results.
- Alert kinds gain `HALF`, `HALFSELL` (store kinds, app-navigation `SDT_ALERT_KINDS`).
- Skips ("บันทึกว่าไม่ทำ"): identity stays ticker + kind + run (`since`). A 7C skip whose run start differs under SMA 225
  will not match a Model 8 signal — the card comes back once (said to the user). HALF skip = "ไม่ซื้อ" · HALFSELL skip =
  "ถือต่อ".

### D. Pages

- **/system-daily-trading**: title / subtitle / rules card say Model 8 (SMA 225, the half lot in plain Thai, QQQ > SMA 150)
  and that crypto uses Model 7C. Table: the SMA column reads "SMA 225"; a held half lot shows a chip **"ครึ่งไม้"**.
  Signals block, alert banner, trades card, ledger, vs card: **"ซื้อครึ่งไม้"** (default amount = half the grade cap in
  baht at the signal close) and **"ขายครึ่งไม้"** (sell all · `all: true` like a full SELL). A `HALF` with `no-cash`
  says the model has no cash left for it ("ระบบไม่มีเงินเหลือสำหรับครึ่งไม้นี้ — ซื้อได้ถ้าคุณเติมเงิน"). No ฿ in any
  title / aria-label.
- **Ledger** (rounds): `HALF` opens a round · a later `TOPUP` / `BUY` continues it · `HALFSELL` closes it.
- **Trades card / PM writer**: record and write `HALF` / `HALFSELL` like `BUY` / `SELL`.
- **/signals, /home card 1, menu badge**: "Model 8" in titles; labels and classes for the two new kinds; skip wording as
  above. Crypto lines keep saying 7C.
- **/model8** (new, public, no login): `public/model8.html|js|css` from /model7c's layout · `api/ohlc?mode=8` handled by
  a new `lib/public-8-signals.js` (VERSION `p8-1`) with /model7c's limits (tickers only · 503 / 60 s / 400 / 405 · memo
  5 min · ≤ 40 tickers) · QQQ fetched once per answer · per stock the newest of: the walk's BUY / TOPUP / REDUCE / SELL
  and `halfEpisode`'s **HALF "เข้าเงื่อนไข ซื้อครึ่งไม้"** (on C) / **HALFSELL "ขายครึ่งไม้"** (on `since`), shown while it
  is day 1–3, grouped and ROC-sorted like /model7c · three lights (EMA 12/26 · SMA 225 · ROC 63) · no returns box ·
  vercel.json rewrite `/model8` → `/model8.html` **before** the catch-all.
- **Decision Journal**: new judge `judge8` / `verdict8` (model `"m8"`, version `"m8-1"`) in decision-journal-engine.js,
  same contract as judge7C (as-of bars, list membership, stale, unjudged reasons) on SMA 225, reading `halfEpisode` on
  the entry date with the weight unknown (the Journal does not know it — the same answer the engine gives a holding of
  unknown size). States, checked in this order: `halfsell` (episode broken: sell per-rule, buy against) · `half` (open,
  day 1–3: buy per-rule "เข้าเงื่อนไขซื้อครึ่งไม้", sell against) · `half-hold` (open, day > 3: sell against "ครึ่งไม้ยัง
  ถือได้", buy against) · then judge7C's states on SMA 225. QQQ bars are fetched once per page load; `qqq-unknown` on the
  entry date → unjudged, reason `qqq-unknown`. **Every judgment made from now on uses judge8** — new entries and the ones
  still waiting (list-unknown); frozen `m7c` verdicts are never recomputed and keep their "Model 7C" label. Texts that
  name the model say Model 8, with one line that older entries were judged by 7C. `judge7C` stays exported and untouched.
- **พอร์ตตามระบบ** (system-trading-port.js, VERSION `sdtp-5`): book days dated on or after **`M8_FROM`** are decided by
  `scan({ model: "8", qqq })` on the book's own holdings and weights; earlier days keep 7C. Orders `HALF` (buy, after
  every other buy) **only on day 1** (`runBars === 1`, as the backtest did — the user's alerts keep days 1–3) and
  `HALFSELL` (sell all). Each book day records `model: "7c" | "8"` (the port validator learns the key). A day whose QQQ
  close is missing waits, as a day with a missing stock price already does. `M8_FROM` = the deploy day (set at push).

### E. Switch day

With closes to 2026-12-24, all 22 stocks in the user's list sit in the same zone under 7C and Model 8, and QQQ is below its
SMA 150 (no half signals). The one stock whose answer would differ as a half lot (GOOG, if held at ≤ 75% of its cap) moves
from SELL to HALFSELL — sell all either way. So no switch alert is built; on deploy day I re-run the check on fresh closes
and tell the user in chat which stocks, if any, change answer.

### F. Versions and tags

Engine `sdt-8` · store `sdts-4` · port `sdtp-5` · rules `m8r-1` · public `p8-1` · journal judge `m8-1`. The five sdt
script tags move together to a new `…-sdt-8` tag; `SDT_SCRIPTS` in app-navigation lists model8-rules.js before the
engine wherever the engine loads (system-daily-trading, signals, home, decision-journal); the nav tag bumps on every page
that loads the menu. Changed files LF (core.autocrlf=true — the glass and nav tests read the working copy).

## Constraints

- Public JS ES5, pure modules with no DOM / network / storage; Node `module.exports` for tests.
- UI copy Thai; no ฿ in title / aria-label; Privacy Lock and the app password untouched; no new API files beyond the
  `mode=8` branch in api/ohlc.js.
- Tests: `scripts/*-test.js`, the whole suite green (run-all.sh); TDD.
- Nothing is committed until the user says "push git". The Dip removal (53 files) is still uncommitted in the same tree.

## Review focus (what the tests must pin)

1. 7C unchanged: golden deep-equal for `scan` (fixtures incl. held / reduced / no-cash / no-data), `indicatorsOf`,
   `alertsOf`, judge7C, public-7c, the crypto card.
2. Half episode: cross day = day 1; day 4 no HALF alert (WATCH `half-missed`); QQQ exactly on its SMA 150 = allowed; QQQ
   null = `qqq-unknown`, no HALF; all three on day 2 → BUY, no HALF on day 3; a newer fresh cross with QQQ below SMA 150
   replaces an older alive one (no episode).
3. Held: half below SMA 225 with EMA up → HOLD; broken → HALFSELL (all), still HALFSELL after day 3 without an alert;
   weight > 75% of the cap → 7C logic; a reduced lot (≤ 75%) with a QQQ-ok cross → treated as a half lot; graduated +
   qualifies with a band minimum ≤ half the cap → TOPUP to the cap.
4. Cash order: top-ups → BUY → HALF; HALF with no cash still alerts. Port: HALF on day 1 only.
5. A 7C-era scan record (420 days, no QQQ) → rescan, never drawn as Model 8. Input junk (`null`, `""`, `NaN`, series
   < 225 closes, QQQ < 150 closes) never becomes 0 or a signal.

## Left to the builder

File layout inside the pages, CSS, exact Thai wording beyond the labels above, test fixture choice, how the page tells
"กำลังสแกนใหม่สำหรับ Model 8", the default trade amount details, port validator wording.

## My calls (for the user to check)

- Whether a holding is a half lot is read from its prices + its size (≤ 75% of the cap) — no record to keep. A lot cut
  to half by REDUCE that then gets a QQQ-ok cross is treated as a half lot too (backtest cost of reading it this way:
  −0.23 a year, drawdowns the same).
- A half-lot alert lasts days 1–3 like every other alert; the system book buys its half only on day 1, as the backtest did.
- HALF alerts even when the model has no cash (the user's "เตือนมาเลย"); half lots get cash last.
- QQQ unknown → no half signal (never guessed).
- Every Journal judgment from now on = Model 8, including entries still waiting; the Journal reads a holding of unknown
  size the way the engine does.
- Port: `M8_FROM` = the deploy day; earlier book days stay 7C.
- No switch-day alert — I check and tell you on deploy day.
- `DAYS` 800 for the stock scan.
