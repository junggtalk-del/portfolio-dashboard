# Model 7C signals on /home + phone page /signals — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native, user said "ทำเลย"). Steps use checkbox (`- [ ]`) syntax.

**Goal:** a card at the top of /home listing the live Model 7C alerts (first 1–3 trading days) and a standalone phone page `/signals` that scans on the phone with the computer's settings copied to the server.

**Architecture:** the alert list already exists (`sdtAlerts_v1`, written by `SystemTradingStore.writeAlerts`) — the home card only reads it. The phone page reuses `SystemTrading.scan` / `SystemTradingStore.fetchSeries/readPm` with a settings copy stored in a new `?doc=sdt` row of `api/portfolio.js` (no new api file).

**Tech Stack:** ES5 browser modules (UMD), Node test scripts with fake DOM, Vercel + local `server.js`.

**Spec:** `docs/superpowers/specs/2026-12-17-sdt-signals-home-mobile-design.md`

## Global Constraints

- No new `api/*.js` (Vercel 12-function limit). `server.js` mirrors `api/portfolio.js`.
- The settings copy never carries `capitalThb`; the phone page and home card show no ฿ and no share counts; no ฿ in title/aria-label.
- System Daily Trading still never writes AI Portfolio Manager data; new writes = `?doc=sdt` only (approved 2026-12-17).
- sdt files LF; Thai copy; tests intercept `/api/*` with fake data; never request bitcoin-data.com / BGeometrics.
- `SDT_SCRIPTS` in app-navigation.js must match the version tags the pages load.
- No commit until the user says "push git".

## Review Focus

1. A server answer without `data`, or a doc of another version → the computer must not PUT over it.
2. Two computers: the one with the older `savedAt` must not overwrite the copy.
3. The phone at the 00:00 UTC edge (Mon/Sun/Sat): rescan exactly when a newer final bar can exist.
4. Phone with source "pm" and no PM read at all → no signal list (never judge with empty holdings).
5. Home card after `#mcRoot` redraws and after the action box re-mounts: stays first, never duplicated.

---

### Task 1: `?doc=sdt` on the server
- Create `lib/sdt-settings-validation.js` → `{ isValidSdtSettingsDoc, SDT_STATE_ID: "sdt_settings_main", SDT_MAX_BYTES: 65536 }`.
- Modify `api/portfolio.js` `resolveDocTarget`, `server.js` `handlePortfolio` (both paths + local file `sdt-settings.json`).
- Test: `scripts/sdt-settings-validation-test.js` (validator + api handler + store-written configs pass); `scripts/server-portfolio-test.js` gets doc=sdt cases.

### Task 2: store — savedAt, copy, publish, remote read, scan staleness, alerts info
- `public/system-trading-store.js`: `cleanConfig` keeps `savedAt` · `saveConfig` stamps it · `copyOf(cfg)` · `publishConfig(cfg?)` (GET → PUT only when none on server, or local newer and different) · `schedulePublish()` (debounced) · `readRemoteConfig()` / `keptRemoteConfig()` (`sdtRemoteConfig_v1`) · `latestFinal(now)` · `needsScan(rec, tickers, now)` · `alertsInfo(now)`.
- Test: `scripts/system-trading-sync-test.js`.

### Task 3: System Daily Trading sends the copy
- Page `saveConfig` → also `S.schedulePublish()`; `open()` → `S.publishConfig()` once.
- Test: additions in `scripts/system-daily-trading-page-test.js`.

### Task 4: home card
- Create `public/home-sdt-card.js` + `public/home-sdt-card.css`; load engine + store + card in `home.html`.
- Test: `scripts/home-sdt-card-test.js`.

### Task 5: phone page
- Create `public/signals.html`, `public/signals-page.js`, `public/signals.css`; `vercel.json` rewrite before the catch-all.
- Test: `scripts/signals-page-test.js`.

### Task 6: verify + review
- Version tags (store/page/nav) · whole suite · 390 px screenshot · fresh Opus review · spec + memory update.
