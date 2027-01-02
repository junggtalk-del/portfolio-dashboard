// Developer tools over the USB serial port (115200) — for checking the board from a PC, not needed day to day.
//   shot              the screen read back from the panel (MISO): "R<y> <base64 RGB888 row>" × 240, then "SHOT END"
//                     → tools/serial-shot.ps1 makes it a PNG · the screen holds still while it is read (~30 s)
//   px <x> <y> [n]    n samples (default 8) of one pixel, 125 ms apart: "PX <r> <g> <b>" — shows the dial's blink
//   page <1-2>        go to a page: 1 the dial · 2 Bitcoin today (the usual 30 s rotation goes on from there)
//   demo              a sample block on the dial: NVDA BUY day 1 (Model 8) · BTC SELL day 2 (Model 9 → "M9")
//   demo5             5 rows: NVDA BUY 1 · AMD HALF 1 · META REDUCE 2 · DDOG SELL 3 · BTC SELL 2 (Model 9) → "+3"
//   demo0             no signals, fresh: 22 of 24 judged · CBRS SPCX short · crypto closed
//   demox             never got a block → "ยังไม่รู้สัญญาณล่าสุด"
//   unseen            forget the acknowledged signals (the same demo comes up again)
//   real              back to the last block from the site (and fetch again now)
//   net               one timed fetch of the site: header time · body bytes · longest wait · how it ended
//   hog <KB>          hold KB of heap (hog 0 = give it back): a heap too broken up for TLS, to test the restart
// A demo goes through the same path as a fetched block (afterSig): the jump, the blink and the tap behave for real.
// spec: docs/superpowers/specs/2026-12-30-esp32-signal-dial-design.md

static Sig sigSaved;
static bool demoOn = false;
static char cmdBuf[48];
static int cmdLen = 0;

static void b64(const uint8_t *src, int n, char *out) {
  static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  int o = 0;
  for (int i = 0; i < n; i += 3) {
    uint32_t v = (uint32_t)src[i] << 16 | (i + 1 < n ? (uint32_t)src[i + 1] << 8 : 0) | (i + 2 < n ? src[i + 2] : 0);
    out[o++] = T[(v >> 18) & 63];
    out[o++] = T[(v >> 12) & 63];
    out[o++] = i + 1 < n ? T[(v >> 6) & 63] : '=';
    out[o++] = i + 2 < n ? T[v & 63] : '=';
  }
  out[o] = 0;
}

static void devShot() {   // its 2.9 KB of buffers exist only while a shot runs (static RAM is heap that TLS needs)
  lgfx::rgb565_t *px = (lgfx::rgb565_t *)malloc(320 * sizeof(lgfx::rgb565_t));
  uint8_t *rgb = (uint8_t *)malloc(960);
  char *line = (char *)malloc(1284);
  if (!px || !rgb || !line) { free(px); free(rgb); free(line); Serial.println("[dev] shot: no memory"); return; }
  Serial.println("SHOT BEGIN 320 240");
  for (int y = 0; y < 240; y++) {
    lcd.readRect(0, y, 320, 1, px);
    for (int x = 0; x < 320; x++) { rgb[x * 3] = px[x].R8(); rgb[x * 3 + 1] = px[x].G8(); rgb[x * 3 + 2] = px[x].B8(); }
    b64(rgb, 960, line);
    Serial.printf("R%d %s\n", y, line);
  }
  Serial.println("SHOT END");
  free(px); free(rgb); free(line);
}

static void devPx(int x, int y, int n) {
  for (int i = 0; i < n; i++) {
    lgfx::rgb565_t c;
    lcd.readRect(x, y, 1, 1, &c);
    Serial.printf("PX %d %d %d\n", c.R8(), c.G8(), c.B8());
    uint32_t t0 = millis();
    while (millis() - t0 < 125) { lv_timer_handler(); delay(5); }   // the screen keeps living between samples
  }
}

// one fetch of DESK_URL, timed: when the header came, how many body bytes arrived, the longest wait between them and how
// it ended — tells a slow server from a stalled or cut connection (the normal fetch only says "IncompleteInput")
static void devNetOnce() {
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  http.setTimeout(15000);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.useHTTP10(true);
  uint32_t t0 = millis();
  if (!http.begin(client, DESK_URL)) { Serial.println("[net] begin failed"); return; }
  int code = http.GET();
  uint32_t th = millis();
  int len = http.getSize();
  Serial.printf("[net] HTTP %d after %lu ms · length %d · heap %u (largest %u) · rssi %d\n", code, (unsigned long)(th - t0), len,
    ESP.getFreeHeap(), heap_caps_get_largest_free_block(MALLOC_CAP_8BIT), WiFi.RSSI());
  if (code != 200) { http.end(); return; }
  auto *s = http.getStreamPtr();
  size_t got = 0;
  uint32_t last = millis(), maxGap = 0;
  uint8_t buf[256];
  while (millis() - last < 20000) {
    int a = s->available();
    if (a > 0) {
      int r = s->read(buf, a < (int)sizeof buf ? a : (int)sizeof buf);
      if (r > 0) { uint32_t now = millis(); if (now - last > maxGap) maxGap = now - last; last = now; got += r; }
    } else if (!s->connected()) break;
    else delay(2);
    if (len > 0 && (int)got >= len) break;
  }
  bool done = len > 0 && (int)got >= len;
  Serial.printf("[net] body %u of %d B in %lu ms · longest wait %lu ms · %s\n", (unsigned)got, len, (unsigned long)(millis() - th),
    (unsigned long)maxGap, done ? "complete" : s->connected() ? "stalled 20 s" : "closed early");
  http.end();
}
static void devNet() {
  if (WiFi.status() != WL_CONNECTED) { Serial.println("[net] no Wi-Fi"); return; }
  devNetOnce();
}

// hold n KB of heap (0 = give it back) — imitates a heap too broken up for TLS, to test the restart safety net
static void *hogMem = nullptr;
static void devHog(int kb) {
  free(hogMem);
  hogMem = kb > 0 ? malloc((size_t)kb * 1024) : nullptr;
  Serial.printf("[dev] hog %d KB %s · heap %u (largest %u)\n", kb, kb > 0 ? (hogMem ? "held" : "FAILED") : "released", ESP.getFreeHeap(),
    heap_caps_get_largest_free_block(MALLOC_CAP_8BIT));
}

static void demoRow(Sig &g, const char *m, const char *t, const char *k, const char *d, int n) {
  if (g.count >= 8) return;
  SigRow &r = g.list[g.count++];
  strlcpy(r.m, m, sizeof r.m); strlcpy(r.t, t, sizeof r.t); strlcpy(r.k, k, sizeof r.k); strlcpy(r.d, d, sizeof r.d);
  r.n = (uint8_t)n;
}

static void devDemo(const char *which) {
  if (!demoOn) { sigSaved = SIG; demoOn = true; }
  Sig g = {};
  if (strcmp(which, "demox")) {
    g.have = true;
    g.at = (uint32_t)time(nullptr);
    g.gotMs = millis();
    g.sOk = true; strlcpy(g.asOf, "2026-12-29", sizeof g.asOf);
    g.n = 24; g.j = 22;
    g.cOk = true; strlcpy(g.cAsOf, "2026-12-29", sizeof g.cAsOf);
  }
  if (!strcmp(which, "demo")) {
    demoRow(g, "8", "NVDA", "BUY", "2026-12-30", 1);
    demoRow(g, "9", "BTC", "SELL", "2026-12-29", 2);
  } else if (!strcmp(which, "demo5")) {
    demoRow(g, "8", "NVDA", "BUY", "2026-12-30", 1);
    demoRow(g, "8", "AMD", "HALF", "2026-12-30", 1);
    demoRow(g, "8", "META", "REDUCE", "2026-12-29", 2);
    demoRow(g, "8", "DDOG", "SELL", "2026-12-28", 3);
    demoRow(g, "9", "BTC", "SELL", "2026-12-29", 2);
  } else if (!strcmp(which, "demo0")) {
    g.ns = 2; g.nShort = 2;
    strlcpy(g.shortTk[0], "CBRS", sizeof g.shortTk[0]);
    strlcpy(g.shortTk[1], "SPCX", sizeof g.shortTk[1]);
  }
  sigIn = g;
  afterSig();
  Serial.printf("[dev] %s · rows %d · new %d · fresh %d · waiting %d\n", which, SIG.count, newCount(), sigFresh() ? 1 : 0, dialPending ? 1 : 0);
}

static void devRun(char *c) {
  int a = 0, b = 0, n = 0;
  if (!strcmp(c, "shot")) devShot();
  else if (!strcmp(c, "net")) devNet();
  else if (sscanf(c, "px %d %d %d", &a, &b, &n) >= 2) devPx(a, b, n > 0 ? n : 8);
  else if (sscanf(c, "hog %d", &a) == 1 && a >= 0 && a <= 100) devHog(a);
  else if (sscanf(c, "page %d", &a) == 1 && a >= 1 && a <= NPAGES) { pageMs = millis(); showPage(a - 1); Serial.printf("[dev] page %d\n", a); }
  else if (!strcmp(c, "demo") || !strcmp(c, "demo5") || !strcmp(c, "demo0") || !strcmp(c, "demox")) devDemo(c);
  else if (!strcmp(c, "unseen")) { forgetSeen(); Serial.println("[dev] acknowledged signals forgotten"); }
  else if (!strcmp(c, "real")) {
    if (demoOn) { sigIn = sigSaved; demoOn = false; afterSig(); }
    fetchedOnce = false;
    Serial.println("[dev] back to the site's block · fetching now");
  }
  else if (*c) Serial.printf("[dev] ? %s (shot · px x y [n] · page 1-2 · demo · demo5 · demo0 · demox · unseen · real · net · hog KB)\n", c);
}

// from loop(): read one line at a time, never blocking
static void devTick() {
  while (Serial.available()) {
    char ch = (char)Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') { cmdBuf[cmdLen] = 0; devRun(cmdBuf); cmdLen = 0; continue; }
    if (cmdLen < (int)sizeof cmdBuf - 1) cmdBuf[cmdLen++] = ch;
  }
}
