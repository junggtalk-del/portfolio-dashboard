// Page 1 — the watch dial (2026-12-30; page 8 until the other pages were taken out the same day): clock + the chart
// signals of Model 8 (stocks) and crypto Model 9 (BTC / ETH · 7C until 2027-01-01).
// This part: the `sig` block ?lt=desk carries, which rows are new, the jump to the dial and the acknowledgement.
//   a row's identity = "m|t|k|d" (model · ticker · kind · first day) · the acknowledged ones live in NVS "desk" key "seen"
//   a fresh block (≤ 6 h old) with a row not seen yet + the dial switched on → the board goes to the dial and stays there
//   (no rotation) until a tap · unplugged before the tap = it comes up again after boot · dial switched off = no jump
// The Arduino build appends this tab after esp32-desk.ino: SigRow / Sig, SIG / sigIn / dialPending, prefs, page, PG_DIAL,
// showPage, pageOn, menuScr and setupScr all come from there.
// spec: docs/superpowers/specs/2026-12-30-esp32-signal-dial-design.md
#include "dial_assets.h"   // the background + the Sitka clock digits (tools/gen-dial-assets.js)

static const uint32_t SIG_FRESH_S = 6UL * 3600UL;   // older than this = "ยังไม่รู้สัญญาณล่าสุด", never "ไม่มีสัญญาณใหม่"
static const char *const SIG_KINDS[] = { "BUY", "TOPUP", "HALF", "REDUCE", "SELL", "HALFSELL" };

static bool isIsoDate(const char *s) {   // "YYYY-MM-DD"
  if (!s || strlen(s) != 10) return false;
  for (int i = 0; i < 10; i++) {
    if (i == 4 || i == 7) { if (s[i] != '-') return false; }
    else if (s[i] < '0' || s[i] > '9') return false;
  }
  return true;
}
static bool knownKind(const char *k) {
  for (const char *s : SIG_KINDS) if (!strcmp(k, s)) return true;
  return false;
}
// days since 1970-01-01 for a calendar date (H. Hinnant's days_from_civil) — mktime would read it as Thai time
static int64_t daysFromCivil(int y, int m, int d) {
  y -= m <= 2;
  int64_t era = (y >= 0 ? y : y - 399) / 400;
  int64_t yoe = y - era * 400;
  int64_t doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}
// the site's `at` ("2026-12-30T01:23:45.678Z", toISOString) → unix seconds · 0 = not a UTC time this board can trust
static uint32_t isoToUnix(const char *s) {
  int y, mo, d, h, mi, se;
  if (!s || sscanf(s, "%4d-%2d-%2dT%2d:%2d:%2d", &y, &mo, &d, &h, &mi, &se) != 6) return 0;
  size_t len = strlen(s);
  if (!len || s[len - 1] != 'Z') return 0;
  if (y < 2024 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 60) return 0;
  return (uint32_t)(daysFromCivil(y, mo, d) * 86400 + h * 3600 + mi * 60 + se);
}

// sig → sigIn · false unless v == 1 and `at` reads (then SIG — what the dial shows — stays as it was)
static bool parseSig(JsonObjectConst o) {
  if (o.isNull() || !o["v"].is<int>() || o["v"].as<int>() != 1) return false;
  uint32_t at = isoToUnix(o["at"] | "");
  if (!at) return false;
  Sig &g = sigIn;
  g = Sig{};
  g.at = at;
  JsonObjectConst s = o["s"].as<JsonObjectConst>();
  const char *a = s["asOf"] | "";
  if (isIsoDate(a)) strlcpy(g.asOf, a, sizeof g.asOf);
  g.sOk = (s["ok"] | false) && g.asOf[0];   // "ราคาปิด {วัน}" needs the day
  g.n = max(0, (int)(s["n"] | 0));
  g.j = max(0, (int)(s["j"] | 0));
  g.ns = max(0, (int)(s["ns"] | 0));
  for (JsonVariantConst v : s["short"].as<JsonArrayConst>()) {
    if (g.nShort >= 3) break;
    const char *t = v | "";
    if (*t) strlcpy(g.shortTk[g.nShort++], t, sizeof g.shortTk[0]);
  }
  JsonObjectConst c = o["c"].as<JsonObjectConst>();
  a = c["asOf"] | "";
  if (isIsoDate(a)) strlcpy(g.cAsOf, a, sizeof g.cAsOf);
  g.cOk = c["ok"] | false;
  for (JsonVariantConst rv : o["list"].as<JsonArrayConst>()) {
    JsonObjectConst r = rv.as<JsonObjectConst>();
    const char *m = r["m"] | "", *t = r["t"] | "", *k = r["k"] | "", *d = r["d"] | "";
    int n = r["n"].is<int>() ? r["n"].as<int>() : 0;
    // m "8" stocks · "9" crypto (Model 9, 2027-01-01) · "7c" crypto from a site older than that (still read)
    if ((strcmp(m, "8") && strcmp(m, "9") && strcmp(m, "7c")) || !*t || !knownKind(k) || !isIsoDate(d) || n < 1 || n > 3) continue;   // the site checks too
    if (g.count >= 8) { g.more++; continue; }
    SigRow &x = g.list[g.count++];
    strlcpy(x.m, m, sizeof x.m);
    strlcpy(x.t, t, sizeof x.t);   // a ticker longer than 7 is cut, the same way every time (its key stays stable)
    strlcpy(x.k, k, sizeof x.k);
    strlcpy(x.d, d, sizeof x.d);
    x.n = (uint8_t)n;
  }
  g.more += max(0, (int)(o["more"] | 0));
  g.have = true;
  g.gotMs = millis();
  return true;
}

// fresh = the site built it ≤ 6 h ago by the board's clock · before the first NTP sync: received ≤ 6 h ago
static bool sigFresh() {
  if (!SIG.have) return false;
  time_t now = time(nullptr);
  if (now > 1700000000) return (int64_t)now - (int64_t)SIG.at <= (int64_t)SIG_FRESH_S;
  return millis() - SIG.gotMs <= SIG_FRESH_S * 1000UL;
}

// ---- the acknowledged rows (NVS "seen": keys joined by ';' · rewritten on each tap, so rows that left the list drop out)
static char seenBuf[300];
static bool seenLoaded = false;
static void loadSeen() {
  if (seenLoaded) return;
  seenLoaded = true;
  seenBuf[0] = 0;
  if (prefs.isKey("seen")) prefs.getString("seen", seenBuf, sizeof seenBuf);
}
static void forgetSeen() {   // devtools.ino "unseen"
  prefs.remove("seen");
  seenBuf[0] = 0;
  seenLoaded = true;
}
static void sigKey(const SigRow &r, char *out, size_t n) { snprintf(out, n, "%s|%s|%s|%s", r.m, r.t, r.k, r.d); }
static bool isSeen(const char *key) {
  loadSeen();
  size_t kl = strlen(key);
  for (const char *p = seenBuf; *p;) {
    const char *e = strchr(p, ';');
    size_t l = e ? (size_t)(e - p) : strlen(p);
    if (l == kl && !strncmp(p, key, kl)) return true;
    if (!e) break;
    p = e + 1;
  }
  return false;
}
static bool rowNew(int i) {
  char k[40];
  sigKey(SIG.list[i], k, sizeof k);
  return !isSeen(k);
}
static int newCount() {
  int c = 0;
  for (int i = 0; i < SIG.count; i++) c += rowNew(i);
  return c;
}
static void ackAll() {
  loadSeen();
  char buf[sizeof seenBuf] = "", k[40];
  for (int i = 0; i < SIG.count; i++) {
    sigKey(SIG.list[i], k, sizeof k);
    if (strlen(buf) + strlen(k) + 2 > sizeof buf) break;   // 8 rows × ≤ 31 chars always fit
    if (buf[0]) strlcat(buf, ";", sizeof buf);
    strlcat(buf, k, sizeof buf);
  }
  if (strcmp(buf, seenBuf)) { prefs.putString("seen", buf); strlcpy(seenBuf, buf, sizeof seenBuf); }
  Serial.printf("[dial] acknowledged %d signal(s)\n", SIG.count);
}

// after a good parse: the new block goes on screen · something not seen yet → wait on the dial (now, or when the menu /
// Wi-Fi setup closes — loop() does that) · recomputed every time, so a row that left the list stops the wait by itself
static void afterSig() {
  SIG = sigIn;
  int k = newCount();
  bool want = sigFresh() && pageOn(PG_DIAL) && k > 0;
  if (want && !dialPending) Serial.printf("[dial] %d new signal(s) → the dial\n", k);
  dialPending = want;
  if (want && page != PG_DIAL && !menuScr && !setupScr) { pageMs = millis(); showPage(PG_DIAL); }
  fillDial();
}
// a tap on the waiting dial: every row on it now counts as seen · the blink stops · rotation goes on
static void dialAck() {
  ackAll();
  dialPending = false;
  fillDial();
}

// ==================================================================== the dial's screen (style A + the style B blink)
//   the time (Sitka digits) · the Thai date · a gold dot running round the minute track = the seconds hand
//   signals → ≤ 3 chronograph subdials: the coloured arc = day 1 / 2 / 3 of 3 · new ones first, with a gold dot, blinking
//   (bright ↔ ~45 %, twice a second) until a tap · more than 3 → the third is "+N"
//   none (fresh) → "ไม่มีสัญญาณใหม่" + what was checked · stale / never got one → "ยังไม่รู้สัญญาณล่าสุด" in amber
#define D_IVORY 0xf4efe4
#define D_CHAMP 0xcdb07a
#define D_CHAMP_HI 0xe9cf96
#define D_DOT 0xf1d9a2
#define D_MUTED 0x9fb0cc
#define D_QUIET 0xe9dcc0
#define D_BUY 0x5fd39a
#define D_REDUCE 0xf0b54d
#define D_SELL 0xf07a6e
#define D_AMBER 0xf0b54d
#define D_FILL 0x07112a
#define D_RING 0x6b604a
#define D_TRACK 0x1b2438

static const lv_img_dsc_t *const DG[10] = { &dg_0, &dg_1, &dg_2, &dg_3, &dg_4, &dg_5, &dg_6, &dg_7, &dg_8, &dg_9 };
static const lv_img_dsc_t *const DD_IMG[7] = { &tx_dd0, &tx_dd1, &tx_dd2, &tx_dd3, &tx_dd4, &tx_dd5, &tx_dd6 };
static const lv_img_dsc_t *const DM_IMG[12] = { &tx_dm1, &tx_dm2, &tx_dm3, &tx_dm4, &tx_dm5, &tx_dm6, &tx_dm7, &tx_dm8, &tx_dm9, &tx_dm10, &tx_dm11, &tx_dm12 };
static const lv_img_dsc_t *const DN_IMG[10] = { &tx_dn0, &tx_dn1, &tx_dn2, &tx_dn3, &tx_dn4, &tx_dn5, &tx_dn6, &tx_dn7, &tx_dn8, &tx_dn9 };
static const lv_img_dsc_t *const MS_IMG[12] = { &tx_ms1, &tx_ms2, &tx_ms3, &tx_ms4, &tx_ms5, &tx_ms6, &tx_ms7, &tx_ms8, &tx_ms9, &tx_ms10, &tx_ms11, &tx_ms12 };

struct DialSlot { lv_obj_t *slot, *dot, *circ, *arc, *col, *sys, *tk, *k1, *k2, *plus; uint32_t c; bool row, blink; };
static DialSlot dlS[3];
static lv_obj_t *dlTime, *dlTimeImg[5], *dlDate, *dlDw, *dlDayImg[2], *dlMo, *dlYrImg[4], *dlDot;
static lv_obj_t *dlSubs, *dlQuiet, *dlQ2Day, *dlQ2Mo, *dlQ2J, *dlQ2N, *dlQ2Stk, *dlQ2Stk0, *dlQ2Cnc, *dlQ3, *dlQ3Tk;
static lv_obj_t *dlUnk, *dlUHave, *dlUDay, *dlUMo, *dlFootAck, *dlFootUnk;
static lv_timer_t *dlBlinkT = nullptr;
static bool dlPhase = false;         // true = the dim half of the blink
static int dlMin = -1, dlMday = -1, dlNtp = -1;

static void dlSrc(lv_obj_t *i, const lv_img_dsc_t *src) { if (lv_img_get_src(i) != src) lv_img_set_src(i, src); }
static lv_obj_t *dlColumn(lv_obj_t *parent, int y) {   // full-width, children centred, height = content
  lv_obj_t *o = box(parent);
  lv_obj_set_pos(o, 0, y);
  lv_obj_set_size(o, 320, LV_SIZE_CONTENT);
  lv_obj_set_flex_flow(o, LV_FLEX_FLOW_COLUMN);
  lv_obj_set_flex_align(o, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
  lv_obj_set_style_pad_row(o, 3, 0);
  return o;
}
static lv_obj_t *dlWrapRow(lv_obj_t *parent, int gap) {   // a line that wraps inside the inner frame if it ever gets too long
  lv_obj_t *o = box(parent);
  lv_obj_set_size(o, 282, LV_SIZE_CONTENT);
  lv_obj_set_flex_flow(o, LV_FLEX_FLOW_ROW_WRAP);
  lv_obj_set_flex_align(o, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
  lv_obj_set_style_pad_column(o, gap, 0);
  return o;
}
static lv_obj_t *dlCircle(lv_obj_t *parent, int x, int y, int d, uint32_t fill) {
  lv_obj_t *o = box(parent);
  lv_obj_set_pos(o, x, y);
  lv_obj_set_size(o, d, d);
  lv_obj_set_style_radius(o, LV_RADIUS_CIRCLE, 0);
  lv_obj_set_style_bg_color(o, hex(fill), 0);
  lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
  return o;
}
// "2026-12-29" → day 29, month 12 · false = no date
static bool dlDay(const char *iso, int *d, int *m) {
  if (!isIsoDate(iso)) return false;
  *m = (iso[5] - '0') * 10 + (iso[6] - '0');
  *d = (iso[8] - '0') * 10 + (iso[9] - '0');
  return *m >= 1 && *m <= 12 && *d >= 1 && *d <= 31;
}
// a number in the Thai light digits (tx_dn*): one image per digit, unused ones hidden
static void dlDigits(lv_obj_t **imgs, int nImgs, int v) {
  char b[8];
  int len = snprintf(b, sizeof b, "%d", v);
  for (int i = 0; i < nImgs; i++) {
    show(imgs[i], i < len);
    if (i < len) dlSrc(imgs[i], DN_IMG[b[i] - '0']);
  }
}

static uint32_t kindCol(const char *k) { return !strcmp(k, "REDUCE") ? D_REDUCE : !strcmp(k, "SELL") || !strcmp(k, "HALFSELL") ? D_SELL : D_BUY; }
static const lv_img_dsc_t *kindImg(const char *k) {
  return !strcmp(k, "TOPUP") ? &tx_k_topup : !strcmp(k, "REDUCE") ? &tx_k_reduce : !strcmp(k, "SELL") || !strcmp(k, "HALFSELL") ? &tx_k_sell : &tx_k_buy;
}

// colours for this half of the blink: an unseen subdial (or a "+N" hiding one) goes dim on the dim half
static void dlPaint() {
  for (int k = 0; k < 3; k++) {
    DialSlot &s = dlS[k];
    bool dim = dlPhase && s.blink;
    lv_color_t c = hex(s.c), d = hex(D_CHAMP_HI);
    if (dim) { c = lv_color_mix(c, lv_color_black(), 115); d = lv_color_mix(d, lv_color_black(), 115); }
    lv_obj_set_style_bg_color(s.dot, d, 0);
    if (s.row) {
      lv_obj_set_style_arc_color(s.arc, c, LV_PART_INDICATOR);
      lv_obj_set_style_img_recolor(s.k1, c, 0);
      lv_obj_set_style_img_recolor(s.k2, c, 0);
    } else {
      lv_obj_set_style_border_color(s.circ, c, 0);
    }
  }
}
static void dlBlinkCb(lv_timer_t *t) { dlPhase = !dlPhase; dlPaint(); }   // runs only while a signal waits (fillDial)

static void dlBuildSlot(int k) {
  DialSlot &s = dlS[k];
  s.slot = box(dlSubs);
  lv_obj_set_size(s.slot, 62, 68);
  s.dot = dlCircle(s.slot, 28, 0, 5, D_CHAMP_HI);                  // "new": above the circle
  s.circ = dlCircle(s.slot, 0, 6, 62, D_FILL);
  lv_obj_set_style_border_color(s.circ, hex(D_RING), 0);
  lv_obj_set_style_border_width(s.circ, 1, 0);
  s.arc = lv_arc_create(s.circ);                                    // day N of 3: a third of the ring per day, from 12 o'clock
  lv_obj_set_size(s.arc, 57, 57);
  lv_obj_center(s.arc);
  lv_arc_set_rotation(s.arc, 270);
  lv_arc_set_bg_angles(s.arc, 0, 360);
  lv_arc_set_range(s.arc, 0, 3);
  lv_arc_set_value(s.arc, 1);
  lv_obj_clear_flag(s.arc, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_set_style_bg_opa(s.arc, LV_OPA_TRANSP, LV_PART_MAIN);
  lv_obj_set_style_pad_all(s.arc, 0, LV_PART_MAIN);
  lv_obj_set_style_arc_width(s.arc, 3, LV_PART_MAIN);
  lv_obj_set_style_arc_color(s.arc, hex(D_TRACK), LV_PART_MAIN);
  lv_obj_set_style_pad_all(s.arc, 0, LV_PART_INDICATOR);
  lv_obj_set_style_arc_width(s.arc, 3, LV_PART_INDICATOR);
  lv_obj_set_style_arc_rounded(s.arc, true, LV_PART_INDICATOR);
  lv_obj_set_style_bg_opa(s.arc, LV_OPA_TRANSP, LV_PART_KNOB);
  lv_obj_set_style_pad_all(s.arc, 0, LV_PART_KNOB);
  s.col = box(s.circ);                                              // M9 · ticker · kind (· ครึ่งไม้)
  lv_obj_set_size(s.col, LV_SIZE_CONTENT, LV_SIZE_CONTENT);
  lv_obj_set_flex_flow(s.col, LV_FLEX_FLOW_COLUMN);
  lv_obj_set_flex_align(s.col, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
  lv_obj_center(s.col);
  s.sys = label(s.col, &lv_font_montserrat_10, D_CHAMP, "M9");   // a coin row's model — set per row in dlShowRow
  s.tk = label(s.col, &lv_font_montserrat_14, D_IVORY, "");
  s.k1 = timg(s.col, &tx_k_buy, D_BUY);
  s.k2 = timg(s.col, &tx_k_half, D_BUY);
  s.plus = label(s.circ, &lv_font_montserrat_16, D_IVORY, "");
  lv_obj_center(s.plus);
  show(s.slot, false);
}

static void buildDial(lv_obj_t *p) {
  lv_obj_t *bg = lv_img_create(p);
  lv_img_set_src(bg, &dial_bg);
  lv_obj_set_pos(bg, 0, 0);
  dlTime = at(row(p, 0), LV_ALIGN_TOP_MID, 0, 22);
  for (int i = 0; i < 5; i++) dlTimeImg[i] = timg(dlTime, i == 2 ? &dg_colon : &dg_0, D_IVORY);
  dlDate = at(row(p, 4), LV_ALIGN_TOP_MID, 0, 100);                 // วันพุธที่ 30 ธันวาคม 2569
  dlDw = timg(dlDate, &tx_dd0, D_CHAMP);
  lv_obj_t *dn = row(dlDate, 0);
  for (int i = 0; i < 2; i++) dlDayImg[i] = timg(dn, &tx_dn0, D_CHAMP);
  dlMo = timg(dlDate, &tx_dm1, D_CHAMP);
  lv_obj_t *yr = row(dlDate, 0);
  for (int i = 0; i < 4; i++) dlYrImg[i] = timg(yr, &tx_dn0, D_CHAMP);
  dlDot = dlCircle(p, 0, 0, 5, D_DOT);
  show(dlTime, false); show(dlDate, false); show(dlDot, false);

  dlSubs = at(row(p, 16), LV_ALIGN_TOP_MID, 0, 120);
  for (int k = 0; k < 3; k++) dlBuildSlot(k);

  // ไม่มีสัญญาณใหม่ · ราคาปิด 29 ธ.ค. ตรวจแล้ว 22 จาก 24 หุ้น กับ BTC และ ETH · CBRS SPCX ประวัติราคายังสั้น ยังไม่ตัดสิน
  dlQuiet = dlColumn(p, 136);
  timg(dlQuiet, &tx_q_none, D_QUIET);
  lv_obj_t *q2 = dlWrapRow(dlQuiet, 3);
  timg(q2, &tx_q_close, D_MUTED);
  dlQ2Day = label(q2, &lv_font_montserrat_10, D_MUTED, "");
  dlQ2Mo = timg(q2, &tx_ms1, D_MUTED);
  timg(q2, &tx_q_chk, D_MUTED);
  dlQ2J = label(q2, &lv_font_montserrat_10, D_MUTED, "");
  timg(q2, &tx_q_of, D_MUTED);
  dlQ2N = label(q2, &lv_font_montserrat_10, D_MUTED, "");
  dlQ2Stk = timg(q2, &tx_q_stk, D_MUTED);
  dlQ2Stk0 = timg(q2, &tx_q_stk0, D_MUTED);
  dlQ2Cnc = timg(q2, &tx_q_cnc, D_AMBER);
  dlQ3 = dlWrapRow(dlQuiet, 3);
  dlQ3Tk = label(dlQ3, &lv_font_montserrat_10, D_MUTED, "");
  timg(dlQ3, &tx_q_short, D_MUTED);
  show(dlQuiet, false);

  // ยังไม่รู้สัญญาณล่าสุด · ข้อมูลที่มีเป็นราคาปิด 29 ธ.ค. · จะลองดึงใหม่ทุก 2 นาที
  dlUnk = dlColumn(p, 136);
  timg(dlUnk, &tx_u_title, D_AMBER);
  dlUHave = row(dlUnk, 3);
  timg(dlUHave, &tx_u_have, D_MUTED);
  dlUDay = label(dlUHave, &lv_font_montserrat_10, D_MUTED, "");
  dlUMo = timg(dlUHave, &tx_ms1, D_MUTED);
  timg(dlUnk, &tx_u_retry, D_MUTED);
  show(dlUnk, false);

  dlFootAck = at(timg(p, &tx_ack, D_MUTED), LV_ALIGN_BOTTOM_MID, 0, -17);      // แตะจอเพื่อรับทราบ
  dlFootUnk = at(timg(p, &tx_u_title, D_AMBER), LV_ALIGN_BOTTOM_MID, 0, -14);  // signals shown, but the stock list unread
  show(dlFootAck, false); show(dlFootUnk, false);

  dlBlinkT = lv_timer_create(dlBlinkCb, 500, nullptr);
  lv_timer_pause(dlBlinkT);
}

static void dlShowRow(int k, int i) {   // subdial k ← SIG.list[i]
  DialSlot &s = dlS[k];
  const SigRow &r = SIG.list[i];
  s.row = true;
  s.blink = rowNew(i);
  s.c = kindCol(r.k);
  show(s.slot, true); show(s.arc, true); show(s.col, true); show(s.plus, false);
  show(s.dot, s.blink);
  lv_obj_set_style_border_color(s.circ, hex(D_RING), 0);
  lv_arc_set_value(s.arc, r.n);
  bool coin = !strcmp(r.m, "9") || !strcmp(r.m, "7c");   // a stock row (Model 8) shows no model tag
  show(s.sys, coin);
  if (coin) lv_label_set_text_static(s.sys, r.m[0] == '9' ? "M9" : "7C");
  size_t len = strlen(r.t);   // keep a long ticker inside the circle
  lv_obj_set_style_text_font(s.tk, len <= 4 ? &lv_font_montserrat_14 : len == 5 ? &lv_font_montserrat_12 : &lv_font_montserrat_10, 0);
  lv_label_set_text(s.tk, r.t);
  dlSrc(s.k1, kindImg(r.k));
  show(s.k2, !strcmp(r.k, "HALF") || !strcmp(r.k, "HALFSELL"));   // "SELL" / "ซื้อ" + its own line "ครึ่งไม้"
}

static void fillDial() {
  if (!dlBlinkT) return;
  bool fresh = sigFresh();
  int cnt = SIG.count;
  bool signals = fresh && cnt > 0;
  bool quiet = fresh && cnt == 0 && SIG.sOk;   // "ไม่มีสัญญาณใหม่" only when the stock list really was read, fresh
  bool unknown = !signals && !quiet;
  show(dlSubs, signals); show(dlQuiet, quiet); show(dlUnk, unknown);
  show(dlFootAck, signals && dialPending);
  show(dlFootUnk, signals && !dialPending && !SIG.sOk);
  for (int k = 0; k < 3; k++) { dlS[k].blink = false; dlS[k].row = false; show(dlS[k].slot, false); }
  if (signals) {
    int ord[8], n = 0, nNew;
    for (int i = 0; i < cnt; i++) if (rowNew(i)) ord[n++] = i;   // unseen first, each group in the site's order
    nNew = n;
    for (int i = 0; i < cnt; i++) if (!rowNew(i)) ord[n++] = i;
    int shown = cnt > 3 ? 2 : cnt;
    for (int k = 0; k < shown; k++) dlShowRow(k, ord[k]);
    if (cnt > 3) {
      DialSlot &s = dlS[2];
      s.row = false;
      s.blink = nNew > 2;   // it hides an unseen one
      s.c = D_CHAMP;
      show(s.slot, true); show(s.arc, false); show(s.col, false); show(s.plus, true);
      show(s.dot, s.blink);
      lv_label_set_text_fmt(s.plus, "+%d", cnt - 2 + SIG.more);
    }
  }
  int d, m;
  if (quiet) {
    if (dlDay(SIG.asOf, &d, &m)) { lv_label_set_text_fmt(dlQ2Day, "%d", d); dlSrc(dlQ2Mo, MS_IMG[m - 1]); }
    lv_label_set_text_fmt(dlQ2J, "%d", SIG.j);
    lv_label_set_text_fmt(dlQ2N, "%d", SIG.n);
    show(dlQ2Stk, SIG.cOk); show(dlQ2Stk0, !SIG.cOk); show(dlQ2Cnc, !SIG.cOk);
    show(dlQ3, SIG.ns > 0);
    if (SIG.ns > 0) {
      char b[48] = "";
      for (int i = 0; i < SIG.nShort; i++) { if (i) strlcat(b, " ", sizeof b); strlcat(b, SIG.shortTk[i], sizeof b); }
      if (SIG.ns > SIG.nShort) { char t[8]; snprintf(t, sizeof t, " +%d", SIG.ns - SIG.nShort); strlcat(b, t, sizeof b); }
      lv_label_set_text(dlQ3Tk, b);
    }
  }
  if (unknown) {
    bool hasDay = SIG.have && (dlDay(SIG.asOf, &d, &m) || dlDay(SIG.cAsOf, &d, &m));
    show(dlUHave, hasDay);
    if (hasDay) { lv_label_set_text_fmt(dlUDay, "%d", d); dlSrc(dlUMo, MS_IMG[m - 1]); }
  }
  dlPhase = false;
  dlPaint();
  if (signals && dialPending) lv_timer_resume(dlBlinkT); else lv_timer_pause(dlBlinkT);
  dlMin = dlMday = dlNtp = -1;   // the clock redraws now
  tickDial();
}

// once a second (from tickClock) and on fillDial: the time on the minute, the date on the day, the seconds dot always
static void tickDial() {
  if (page != PG_DIAL || !dlBlinkT) return;
  time_t now = time(nullptr);
  int ntp = now >= 1700000000;
  if (ntp != dlNtp) { dlNtp = ntp; show(dlTime, ntp); show(dlDate, ntp); show(dlDot, ntp); }   // before NTP: no clock at all
  if (!ntp) return;
  struct tm th;
  localtime_r(&now, &th);
  int mins = th.tm_hour * 60 + th.tm_min;
  if (mins != dlMin) {
    dlMin = mins;
    int dg[4] = { th.tm_hour / 10, th.tm_hour % 10, th.tm_min / 10, th.tm_min % 10 };
    dlSrc(dlTimeImg[0], DG[dg[0]]); dlSrc(dlTimeImg[1], DG[dg[1]]); dlSrc(dlTimeImg[3], DG[dg[2]]); dlSrc(dlTimeImg[4], DG[dg[3]]);
  }
  if (th.tm_mday != dlMday) {
    dlMday = th.tm_mday;
    dlSrc(dlDw, DD_IMG[th.tm_wday]);
    dlDigits(dlDayImg, 2, th.tm_mday);
    dlSrc(dlMo, DM_IMG[th.tm_mon]);
    dlDigits(dlYrImg, 4, th.tm_year + 1900 + 543);   // Buddhist year
  }
  // the seconds dot: on the track's rectangle, clockwise from top-centre, 4 px inside the frame
  const int W = 320, H = 240, w = W - 2 * DIAL_M, h = H - 2 * DIAL_M, P = 2 * (w + h);
  float dd = th.tm_sec * (float)P / 60.0f, x, y;
  float half = w / 2.0f;
  if (dd < half) { x = W / 2.0f + dd; y = DIAL_M + 4; }
  else if (dd < half + h) { x = DIAL_M + w - 4; y = DIAL_M + (dd - half); }
  else if (dd < half + h + w) { x = DIAL_M + w - (dd - half - h); y = DIAL_M + h - 4; }
  else if (dd < half + 2 * h + w) { x = DIAL_M + 4; y = DIAL_M + h - (dd - half - h - w); }
  else { x = DIAL_M + (dd - half - 2 * h - w); y = DIAL_M + 4; }
  lv_obj_set_pos(dlDot, (lv_coord_t)lroundf(x) - 2, (lv_coord_t)lroundf(y) - 2);
}
