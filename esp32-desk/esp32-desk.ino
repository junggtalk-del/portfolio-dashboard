// ESP32 desk display for the portfolio dashboard — "Cheap Yellow Display" (ESP32-2432S028R, 320×240 touch)
// Screens (30 s each): 1 the watch dial — clock + Model 8 / crypto Model 9 chart signals (dial.ino; a new signal brings it up
//          by itself and blinks until the screen is tapped) · 2 Bitcoin today — either can be switched off in the
//          settings menu. (The five-questions, history, BTC-mood, two Nasdaq and clock pages were taken out 2026-12-30:
//          the user's call — the dial carries the clock.)
// Data: ONE request, <site>/api/bitcoin?lt=desk (built by the site with its own engines), every 2 minutes — the board
// keeps only the fields these two pages use (a JSON filter) · the site fetches the price fresh on each ask, so the
// price on screen is at most ~3 minutes old (page 2 prints its time).
// Wi-Fi: set from a phone — the board opens "DeskBTC-Setup" when it has no Wi-Fi it knows.
// Touch: tap = next screen (on a waiting dial: acknowledge) · hold 3 s = the settings menu (pages on/off · fetch now ·
// Wi-Fi setup · calibrate touch).
// Thai text = images rendered in Chrome (thai_text.c), recoloured at run time; numbers use LVGL's Montserrat.
// lv_conf.h sits next to this file: the core puts the sketch folder on every include path, LVGL finds it there.
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiManager.h>
#include <Preferences.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <time.h>
#include <math.h>
#include <lvgl.h>
#include "lgfx_cyd.h"
#include "thai_text.h"
#if __has_include("config.local.h")
#include "config.local.h"
#else
#include "config.example.h"
#endif

// types used in function signatures go first: the Arduino build puts its generated prototypes above the first function
struct Gauge { lv_obj_t *clip, *m; lv_meter_indicator_t *needle; };   // half-circle gauge
// page 1 (the watch dial): the signal block ?lt=desk carries as `sig` — Model 8 stocks + crypto Model 9, days 1–3 (dial.ino)
struct SigRow { char m[3]; char t[8]; char k[10]; char d[11]; uint8_t n; };   // m "8" | "9" (| "7c" before 2027-01-01) · kind · first day · day N
struct Sig {
  bool have; uint32_t at; uint32_t gotMs;                      // at = when the site built it (unix s) · gotMs = millis() then
  bool sOk; char asOf[11]; int n, j, ns; char shortTk[3][8]; int nShort;   // stocks: list size · judged · short history
  bool cOk; char cAsOf[11];                                    // crypto: both coins closed and fresh
  SigRow list[8]; int count, more;
};

// ---------------------------------------------------------------- colours (the website's palette)
#define C_BG 0x05070d
#define C_TILE 0x0e1422
#define C_LINE 0x1a2233
#define C_TEXT 0xf2f5fa
#define C_MUTED 0x8a94a8
#define C_G 0x22c55e
#define C_LIME 0x84cc16
#define C_Y 0x94a3b8
#define C_A 0xf59e0b
#define C_R 0xef4444
#define C_BAND_Y 0x475569
#define C_OFF 0x2a3242
#define C_BTC 0xf7931a
static lv_color_t hex(uint32_t c) { return lv_color_hex(c); }

static LGFX_CYD lcd;
static WiFiManager wm;
static const int NPAGES = 2;
static const int PG_DIAL = 0, PG_BTC = 1;   // page 1 the watch dial · page 2 Bitcoin today
// how long each screen stays (the user's choice, 2026-12-30)
static const uint8_t PAGE_SECS[NPAGES] = { 30, 30 };

// ---------------------------------------------------------------- the data (the part of ?lt=desk these pages use)
struct Desk {
  float p = NAN, ch = NAN; uint32_t pt = 0; int sp[60]; int nsp = 0; int lo = 0, hi = 0;   // pt = the price's time (unix s)
  float fg = NAN, mz = NAN;
  int ltS = -1, ltD30 = 0; bool hasD30 = false; char ltK[10] = "";
} D;
// the signal block: SIG = on screen, sigIn = being parsed · dialPending = a fresh block has a row not acknowledged yet
// (declared here, not in dial.ino: the Arduino build appends the other tabs after this file)
static Sig SIG = {}, sigIn = {};
static bool dialPending = false;
// dial.ino, used above it
static bool parseSig(JsonObjectConst o);
static void afterSig();
static bool sigFresh();
static int newCount();
static void dialAck();
static void buildDial(lv_obj_t *p);
static void fillDial();
static void tickDial();
static void forgetSeen();
static void devTick();   // devtools.ino: serial commands (shot · px · page · demo …)
static uint32_t lastOkMs = 0, lastTryMs = 0;
static bool everOk = false, lastFailed = false, fetchedOnce = false;

// ---------------------------------------------------------------- LVGL glue
static lv_disp_draw_buf_t drawBuf;
// 10 lines (6.4 KB): every KB of static RAM is heap that Wi-Fi and TLS need (two ~17 KB TLS buffers per connect)
static const int DRAW_LINES = 10;
static lv_color_t buf1[320 * DRAW_LINES];
static void flushCb(lv_disp_drv_t *drv, const lv_area_t *a, lv_color_t *px) {
  uint32_t w = a->x2 - a->x1 + 1, h = a->y2 - a->y1 + 1;
  lcd.startWrite();
  lcd.setAddrWindow(a->x1, a->y1, w, h);
  lcd.writePixels((lgfx::rgb565_t *)&px->full, w * h);
  lcd.endWrite();
  lv_disp_flush_ready(drv);
}

// ---------------------------------------------------------------- small UI helpers
static lv_obj_t *box(lv_obj_t *parent) {
  lv_obj_t *o = lv_obj_create(parent);
  lv_obj_remove_style_all(o);
  lv_obj_clear_flag(o, LV_OBJ_FLAG_SCROLLABLE);
  return o;
}
static lv_obj_t *row(lv_obj_t *parent, int gap) {
  lv_obj_t *o = box(parent);
  lv_obj_set_size(o, LV_SIZE_CONTENT, LV_SIZE_CONTENT);
  lv_obj_set_flex_flow(o, LV_FLEX_FLOW_ROW);
  lv_obj_set_flex_align(o, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
  lv_obj_set_style_pad_column(o, gap, 0);
  return o;
}
static lv_obj_t *label(lv_obj_t *parent, const lv_font_t *f, uint32_t col, const char *txt) {
  lv_obj_t *l = lv_label_create(parent);
  lv_obj_set_style_text_font(l, f, 0);
  lv_obj_set_style_text_color(l, hex(col), 0);
  lv_label_set_text(l, txt);
  return l;
}
static lv_obj_t *timg(lv_obj_t *parent, const lv_img_dsc_t *src, uint32_t col) {
  lv_obj_t *i = lv_img_create(parent);
  lv_img_set_src(i, src);
  lv_obj_set_style_img_recolor(i, hex(col), 0);
  lv_obj_set_style_img_recolor_opa(i, LV_OPA_COVER, 0);
  return i;
}
static void setTimg(lv_obj_t *i, const lv_img_dsc_t *src, uint32_t col) {
  if (lv_img_get_src(i) != src) lv_img_set_src(i, src);
  lv_obj_set_style_img_recolor(i, hex(col), 0);
}
static void show(lv_obj_t *o, bool on) { if (on) lv_obj_clear_flag(o, LV_OBJ_FLAG_HIDDEN); else lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN); }
static lv_obj_t *at(lv_obj_t *o, lv_align_t a, int x, int y) { lv_obj_align(o, a, x, y); return o; }
static lv_obj_t *tile(lv_obj_t *parent, int x, int y, int w, int h) {
  lv_obj_t *t = box(parent);
  lv_obj_set_pos(t, x, y);
  lv_obj_set_size(t, w, h);
  lv_obj_set_style_bg_color(t, hex(C_TILE), 0);
  lv_obj_set_style_bg_opa(t, LV_OPA_COVER, 0);
  lv_obj_set_style_border_color(t, hex(C_LINE), 0);
  lv_obj_set_style_border_width(t, 1, 0);
  lv_obj_set_style_radius(t, 6, 0);
  lv_obj_set_style_pad_all(t, 4, 0);
  return t;
}
static lv_obj_t *chip(lv_obj_t *parent) {
  lv_obj_t *c = row(parent, 3);
  lv_obj_set_style_bg_opa(c, LV_OPA_COVER, 0);
  lv_obj_set_style_radius(c, 9, 0);
  lv_obj_set_style_pad_hor(c, 6, 0);
  lv_obj_set_style_pad_ver(c, 1, 0);
  return c;
}
static void fmtMoney(char *out, size_t n, float v) {   // 91234.5 → "$91,235"
  char tmp[24];
  snprintf(tmp, sizeof tmp, "%ld", lroundf(v));
  int len = strlen(tmp), o = 0;
  out[o++] = '$';
  for (int i = 0; i < len && o < (int)n - 2; i++) {
    out[o++] = tmp[i];
    int rest = len - 1 - i;
    if (rest > 0 && rest % 3 == 0 && tmp[i] != '-') out[o++] = ',';
  }
  out[o] = 0;
}

// ---------------------------------------------------------------- words · tones (the website's rules)
// Long-term Signal: gauge needle at 100 − score (cheap = left) · the state's word and colour
static const lv_img_dsc_t *stateImg(const char *k) {
  return !strcmp(k, "strong") ? &tx_st_strong : !strcmp(k, "accum") ? &tx_st_accum : !strcmp(k, "neutral") ? &tx_st_neutral : !strcmp(k, "risk") ? &tx_st_risk : &tx_st_hot;
}
static uint32_t stateCol(const char *k) { return !strcmp(k, "strong") || !strcmp(k, "accum") ? C_G : !strcmp(k, "neutral") ? C_Y : !strcmp(k, "risk") ? C_A : C_R; }
// Fear & Greed: fear = the cheap side = green (the website's colours)
static int fgClass(float v) { return v < 25 ? 0 : v < 45 ? 1 : v <= 55 ? 2 : v <= 75 ? 3 : 4; }
static const lv_img_dsc_t *FG_IMG[] = { &tx_fg0, &tx_fg1, &tx_fg2, &tx_fg3, &tx_fg4 };
static const uint32_t FG_COL[] = { C_G, C_LIME, C_Y, C_A, C_R };
static int mzClass(float z) { return z < 0 ? 0 : z < 2 ? 1 : z < 5 ? 2 : z < 7 ? 3 : 4; }
static const lv_img_dsc_t *MZ_IMG[] = { &tx_mz0, &tx_mz1, &tx_mz2, &tx_mz3, &tx_mz4 };
static const uint32_t CLS_COL[] = { C_G, C_G, C_Y, C_A, C_R };

// a half-circle gauge (top half of an lv_meter, clipped): colour bands + a needle
static Gauge makeGauge(lv_obj_t *parent, int d, int width) {
  Gauge g;
  g.clip = box(parent);
  lv_obj_set_size(g.clip, d, d / 2 + 4);
  g.m = lv_meter_create(g.clip);
  lv_obj_remove_style_all(g.m);
  lv_obj_set_size(g.m, d, d);
  lv_obj_set_pos(g.m, 0, 0);
  lv_meter_scale_t *sc = lv_meter_add_scale(g.m);
  lv_meter_set_scale_ticks(g.m, sc, 0, 0, 0, hex(C_BG));
  lv_meter_set_scale_range(g.m, sc, 0, 100, 180, 180);   // 0 = far left · 100 = far right, over the top
  static const int lim[5] = { 0, 35, 55, 70, 100 };
  static const uint32_t col[4] = { C_G, C_BAND_Y, C_A, C_R };
  for (int i = 0; i < 4; i++) {
    lv_meter_indicator_t *a = lv_meter_add_arc(g.m, sc, width, hex(col[i]), 0);
    lv_meter_set_indicator_start_value(g.m, a, lim[i]);
    lv_meter_set_indicator_end_value(g.m, a, lim[i + 1]);
  }
  bool big = d > 80;
  g.needle = lv_meter_add_needle_line(g.m, sc, big ? 3 : 2, hex(C_TEXT), -(width / 2) - 2);
  lv_obj_set_style_bg_color(g.m, hex(C_TEXT), LV_PART_INDICATOR);
  lv_obj_set_style_bg_opa(g.m, LV_OPA_COVER, LV_PART_INDICATOR);
  lv_obj_set_style_width(g.m, big ? 8 : 5, LV_PART_INDICATOR);
  lv_obj_set_style_height(g.m, big ? 8 : 5, LV_PART_INDICATOR);
  lv_obj_set_style_radius(g.m, LV_RADIUS_CIRCLE, LV_PART_INDICATOR);
  g.needle->opa = LV_OPA_TRANSP;   // no number yet = no needle (the bands stay)
  return g;
}
static void setGauge(Gauge &g, float pos) {   // pos 0..100 from the left · NAN = no needle
  if (isnan(pos)) { g.needle->opa = LV_OPA_TRANSP; lv_obj_invalidate(g.m); return; }
  g.needle->opa = LV_OPA_COVER;
  lv_meter_set_indicator_value(g.m, g.needle, (int32_t)lroundf(fminf(100, fmaxf(0, pos))));
  lv_obj_invalidate(g.m);
}

// ---------------------------------------------------------------- screens
static lv_obj_t *pages[NPAGES];
static lv_obj_t *hdrTitle, *hdrAgeRow, *hdrAgeN, *hdrAgeWord, *hdrAgeLead, *hdrTime, *hdrWifi, *dots[NPAGES], *statusRow, *statusImg;
static const lv_img_dsc_t *TITLES[NPAGES] = { &tx_pg7, &tx_h_btc };   // the dial covers the header: its title never shows
static int page = 0;

// 2 · Bitcoin
static lv_obj_t *p1AtRow, *p1At, *p1Price, *p1Ch, *p1Chart, *p1Range, *p1Score, *p1Chip, *p1ChipImg, *p1DeltaRow, *p1Delta, *p1Fg, *p1FgImg, *p1Mz, *p1MzImg;
static lv_chart_series_t *p1Ser;
static Gauge p1G;

// LVGL 8 chart points are int16: the series is mapped onto 0..1000 first (a raw BTC price would wrap past 32,767)
static void plot(lv_chart_series_t *ser, const int32_t *v, int n, int32_t lo, int32_t hi) {
  int64_t span = hi > lo ? (int64_t)hi - lo : 1;
  for (int i = 0; i < n; i++) ser->y_points[i] = (lv_coord_t)(((int64_t)v[i] - lo) * 1000 / span);
}

static lv_obj_t *newPage(lv_obj_t *scr) {
  lv_obj_t *p = box(scr);
  lv_obj_set_pos(p, 0, 18);
  lv_obj_set_size(p, 320, 212);
  lv_obj_add_flag(p, LV_OBJ_FLAG_HIDDEN);
  return p;
}
static lv_obj_t *column(lv_obj_t *parent, int x, int y, int w, int h) {
  lv_obj_t *c = box(parent);
  lv_obj_set_pos(c, x, y);
  lv_obj_set_size(c, w, h);
  return c;
}
// a tile: small caption on top, big number, one Thai word under it
static lv_obj_t *statTile(lv_obj_t *p, int x, int y, int w, int h, const char *cap, const lv_img_dsc_t *capImg, const lv_font_t *f, lv_obj_t **val, lv_obj_t **word, int wordY) {
  lv_obj_t *t = tile(p, x, y, w, h);
  if (cap) label(t, &lv_font_montserrat_10, C_MUTED, cap); else timg(t, capImg, C_MUTED);
  *val = label(t, f, C_TEXT, "--");
  lv_obj_set_pos(*val, 0, 14);
  *word = timg(t, &tx_fg2, C_MUTED);   // a placeholder, hidden until the first number comes in
  lv_obj_set_pos(*word, 0, wordY);
  show(*word, false);
  return t;
}

static void buildUi() {
  lv_obj_t *scr = lv_scr_act();
  lv_obj_set_style_bg_color(scr, hex(C_BG), 0);
  lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
  lv_obj_clear_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
  // header: title · "อัปเดต N นาทีก่อน" · Wi-Fi · time
  lv_obj_t *hd = box(scr);
  lv_obj_set_size(hd, 320, 18);
  lv_obj_set_style_border_side(hd, LV_BORDER_SIDE_BOTTOM, 0);
  lv_obj_set_style_border_color(hd, hex(0x141a26), 0);
  lv_obj_set_style_border_width(hd, 1, 0);
  hdrTitle = at(timg(hd, &tx_h_btc, C_TEXT), LV_ALIGN_LEFT_MID, 6, 0);
  lv_obj_t *rt = at(row(hd, 5), LV_ALIGN_RIGHT_MID, -6, 0);
  hdrAgeRow = row(rt, 2);
  hdrAgeLead = timg(hdrAgeRow, &tx_upd, C_MUTED);
  hdrAgeN = label(hdrAgeRow, &lv_font_montserrat_10, C_MUTED, "");
  hdrAgeWord = timg(hdrAgeRow, &tx_min_ago, C_MUTED);
  show(hdrAgeRow, false);
  hdrWifi = label(rt, &lv_font_montserrat_10, C_MUTED, LV_SYMBOL_WIFI);
  hdrTime = label(rt, &lv_font_montserrat_12, C_TEXT, "--:--");
  // footer: page dots
  lv_obj_t *ft = at(row(scr, 5), LV_ALIGN_BOTTOM_MID, 0, -3);
  for (int i = 0; i < NPAGES; i++) {
    dots[i] = box(ft);
    lv_obj_set_size(dots[i], 5, 5);
    lv_obj_set_style_radius(dots[i], LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(dots[i], LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(dots[i], hex(C_OFF), 0);
  }

  // ---- 2 · Bitcoin today
  lv_obj_t *p = pages[PG_BTC] = newPage(scr);
  lv_obj_t *capRow = row(p, 4);   // "BTC / USD  ราคา ณ 15:42 น."
  lv_obj_set_pos(capRow, 8, 2);
  label(capRow, &lv_font_montserrat_10, C_MUTED, "BTC / USD");
  p1AtRow = row(capRow, 2);
  timg(p1AtRow, &tx_px_at, C_MUTED);
  p1At = label(p1AtRow, &lv_font_montserrat_10, C_TEXT, "");
  timg(p1AtRow, &tx_px_n, C_MUTED);
  show(p1AtRow, false);
  p1Price = label(p, &lv_font_montserrat_28, C_TEXT, "$--");
  lv_obj_set_pos(p1Price, 8, 16);
  lv_obj_t *chRow = row(p, 4);
  lv_obj_set_pos(chRow, 8, 50);
  p1Ch = label(chRow, &lv_font_montserrat_12, C_MUTED, "");
  timg(chRow, &tx_h24, C_MUTED);
  p1Chart = lv_chart_create(p);
  lv_obj_set_pos(p1Chart, 8, 72);
  lv_obj_set_size(p1Chart, 150, 54);
  lv_obj_set_style_bg_opa(p1Chart, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(p1Chart, 0, 0);
  lv_obj_set_style_pad_all(p1Chart, 0, 0);
  lv_obj_set_style_size(p1Chart, 0, LV_PART_INDICATOR);
  lv_obj_set_style_line_width(p1Chart, 2, LV_PART_ITEMS);
  lv_chart_set_div_line_count(p1Chart, 0, 0);
  lv_chart_set_type(p1Chart, LV_CHART_TYPE_LINE);
  lv_chart_set_point_count(p1Chart, 60);
  p1Ser = lv_chart_add_series(p1Chart, hex(C_BTC), LV_CHART_AXIS_PRIMARY_Y);
  lv_chart_set_all_value(p1Chart, p1Ser, LV_CHART_POINT_NONE);
  lv_obj_t *rgRow = row(p, 4);
  lv_obj_set_pos(rgRow, 8, 130);
  timg(rgRow, &tx_d60, C_MUTED);
  p1Range = label(rgRow, &lv_font_montserrat_10, C_MUTED, "");
  lv_obj_t *rc = column(p, 164, 0, 152, 150);
  at(label(rc, &lv_font_montserrat_10, C_MUTED, "Long-term Signal"), LV_ALIGN_TOP_MID, 0, 4);
  p1G = makeGauge(rc, 136, 11);
  at(p1G.clip, LV_ALIGN_TOP_MID, 0, 18);
  lv_obj_t *scRow = at(row(rc, 2), LV_ALIGN_TOP_MID, 0, 84);
  p1Score = label(scRow, &lv_font_montserrat_24, C_TEXT, "--");
  label(scRow, &lv_font_montserrat_10, C_MUTED, "/100");
  p1Chip = at(chip(rc), LV_ALIGN_TOP_MID, 0, 112);
  p1ChipImg = timg(p1Chip, &tx_st_accum, C_BG);
  show(p1Chip, false);
  p1DeltaRow = at(row(rc, 3), LV_ALIGN_TOP_MID, 0, 134);
  p1Delta = label(p1DeltaRow, &lv_font_montserrat_10, C_MUTED, "");
  timg(p1DeltaRow, &tx_d30, C_MUTED);
  show(p1DeltaRow, false);
  statTile(p, 8, 152, 148, 50, "Fear & Greed", nullptr, &lv_font_montserrat_20, &p1Fg, &p1FgImg, 18);
  lv_obj_set_x(p1FgImg, 44);
  statTile(p, 164, 152, 148, 50, "MVRV-Z", nullptr, &lv_font_montserrat_20, &p1Mz, &p1MzImg, 18);
  lv_obj_set_x(p1MzImg, 56);

  // ---- 1 · the watch dial: a full-screen layer of its own (no header, no dots) on this screen, so the menu, the Wi-Fi
  //      setup screen and the status pill keep working the same way · drawn by dial.ino
  p = pages[PG_DIAL] = box(scr);
  lv_obj_set_pos(p, 0, 0);
  lv_obj_set_size(p, 320, 240);
  lv_obj_set_style_bg_color(p, hex(0x050b19), 0);
  lv_obj_set_style_bg_opa(p, LV_OPA_COVER, 0);
  show(p, false);
  buildDial(p);

  // status pill (Wi-Fi · loading · offline): centred while there is nothing to show, small in the corner after
  statusRow = row(scr, 0);
  lv_obj_set_style_bg_color(statusRow, hex(C_TILE), 0);
  lv_obj_set_style_bg_opa(statusRow, LV_OPA_COVER, 0);
  lv_obj_set_style_border_color(statusRow, hex(C_LINE), 0);
  lv_obj_set_style_border_width(statusRow, 1, 0);
  lv_obj_set_style_radius(statusRow, 8, 0);
  lv_obj_set_style_pad_hor(statusRow, 10, 0);
  lv_obj_set_style_pad_ver(statusRow, 4, 0);
  statusImg = timg(statusRow, &tx_connecting, C_A);
  show(statusRow, false);
}

// page 2: "ราคา ณ 15:42 น." — the price's own time as the site sent it (from another day: "28/11 15:42") · runs every second
// too, so the day check follows the clock and the first NTP sync
static void updatePriceTime() {
  static char last[16] = "";
  if (!D.pt) { show(p1AtRow, false); return; }
  time_t pt = (time_t)D.pt, now = time(nullptr);
  struct tm a, b;
  localtime_r(&pt, &a);
  localtime_r(&now, &b);
  char s[16];
  if (now > 1700000000 && a.tm_year == b.tm_year && a.tm_yday == b.tm_yday) snprintf(s, sizeof s, "%02d:%02d", a.tm_hour, a.tm_min);
  else snprintf(s, sizeof s, "%d/%d %02d:%02d", a.tm_mday, a.tm_mon + 1, a.tm_hour, a.tm_min);
  if (strcmp(s, last)) { strlcpy(last, s, sizeof last); lv_label_set_text(p1At, s); }
  show(p1AtRow, true);
}

// ---------------------------------------------------------------- filling the screens from D
static void fillUi() {
  char b[48];
  // 2 · Bitcoin
  if (!isnan(D.p)) { fmtMoney(b, sizeof b, D.p); lv_label_set_text(p1Price, b); }
  updatePriceTime();
  if (!isnan(D.ch)) {
    snprintf(b, sizeof b, "%s %.2f%%", D.ch >= 0 ? LV_SYMBOL_UP : LV_SYMBOL_DOWN, fabsf(D.ch));
    lv_label_set_text(p1Ch, b);
    lv_obj_set_style_text_color(p1Ch, hex(D.ch >= 0 ? C_G : C_R), 0);
  }
  if (D.nsp > 1 && D.hi > D.lo) {
    int32_t v[60];
    for (int i = 0; i < D.nsp; i++) v[i] = D.sp[i];
    lv_chart_set_point_count(p1Chart, D.nsp);
    lv_chart_set_range(p1Chart, LV_CHART_AXIS_PRIMARY_Y, 0, 1000);
    plot(p1Ser, v, D.nsp, D.lo, D.hi);
    lv_chart_refresh(p1Chart);
    char lo[16], hi[16];
    fmtMoney(lo, sizeof lo, D.lo); fmtMoney(hi, sizeof hi, D.hi);
    snprintf(b, sizeof b, "%s - %s", lo, hi);
    lv_label_set_text(p1Range, b);
  }
  if (D.ltS >= 0) {
    setGauge(p1G, 100 - D.ltS);
    snprintf(b, sizeof b, "%d", D.ltS);
    lv_label_set_text(p1Score, b);
    lv_obj_set_style_text_color(p1Score, hex(stateCol(D.ltK)), 0);
    show(p1Chip, true);
    lv_obj_set_style_bg_color(p1Chip, hex(stateCol(D.ltK)), 0);
    setTimg(p1ChipImg, stateImg(D.ltK), C_BG);
    if (D.hasD30) {
      if (D.ltD30 == 0) snprintf(b, sizeof b, "0");
      else snprintf(b, sizeof b, "%s %d", D.ltD30 > 0 ? LV_SYMBOL_UP : LV_SYMBOL_DOWN, abs(D.ltD30));
      lv_label_set_text(p1Delta, b);
    }
    show(p1DeltaRow, D.hasD30);
  } else {
    setGauge(p1G, NAN);
    lv_label_set_text(p1Score, "--");
    show(p1Chip, false); show(p1DeltaRow, false);
  }
  if (!isnan(D.fg)) {
    int c = fgClass(D.fg);
    snprintf(b, sizeof b, "%d", (int)lroundf(D.fg));
    lv_label_set_text(p1Fg, b);
    lv_obj_set_style_text_color(p1Fg, hex(FG_COL[c]), 0);
    setTimg(p1FgImg, FG_IMG[c], FG_COL[c]); show(p1FgImg, true);
  }
  if (!isnan(D.mz)) {
    int c = mzClass(D.mz);
    snprintf(b, sizeof b, "%.2f", D.mz);
    lv_label_set_text(p1Mz, b);
    lv_obj_set_style_text_color(p1Mz, hex(CLS_COL[c]), 0);
    setTimg(p1MzImg, MZ_IMG[c], CLS_COL[c]); show(p1MzImg, true);
  }
}

static int lastBright = -1;
static void tickClock() {
  tickDial();   // the dial keeps its own clock (and hides it until the first NTP sync)
  struct tm th;
  if (!getLocalTime(&th, 0)) return;   // no NTP time yet
  char b[16];
  snprintf(b, sizeof b, "%02d:%02d", th.tm_hour, th.tm_min);
  lv_label_set_text(hdrTime, b);
  updatePriceTime();
  // night: dim the backlight 22:00–06:59
  int want = th.tm_hour >= 22 || th.tm_hour < 7 ? 25 : 190;
  if (want != lastBright) { lastBright = want; lcd.setBrightness(want); }
}

static void tickAge() {
  lv_obj_set_style_text_color(hdrWifi, hex(WiFi.status() == WL_CONNECTED ? C_G : C_R), 0);
  show(hdrAgeRow, everOk);
  if (!everOk) return;
  uint32_t mins = (millis() - lastOkMs) / 60000UL;
  uint32_t col = mins >= 60 ? C_R : mins >= 30 ? C_A : C_MUTED;   // the data is getting old
  char b[12];
  if (mins < 1) { show(hdrAgeLead, false); lv_label_set_text(hdrAgeN, ""); setTimg(hdrAgeWord, &tx_just_now, col); return; }
  show(hdrAgeLead, true);
  setTimg(hdrAgeLead, &tx_upd, col);
  if (mins < 120) { snprintf(b, sizeof b, "%lu", (unsigned long)mins); setTimg(hdrAgeWord, &tx_min_ago, col); }
  else { snprintf(b, sizeof b, "%lu", (unsigned long)(mins / 60)); setTimg(hdrAgeWord, &tx_hr_ago, col); }
  lv_label_set_text(hdrAgeN, b);
  lv_obj_set_style_text_color(hdrAgeN, hex(col), 0);
}

static void showStatus(const lv_img_dsc_t *img, uint32_t col) {
  if (!img) { show(statusRow, false); return; }
  setTimg(statusImg, img, col);
  if (everOk) at(statusRow, LV_ALIGN_BOTTOM_RIGHT, -6, -12); else at(statusRow, LV_ALIGN_CENTER, 0, 10);
  show(statusRow, true);
  lv_obj_move_foreground(statusRow);
}

static void showPage(int i) {
  page = (i % NPAGES + NPAGES) % NPAGES;
  for (int k = 0; k < NPAGES; k++) {
    show(pages[k], k == page);
    lv_obj_set_style_bg_color(dots[k], hex(k == page ? C_TEXT : C_OFF), 0);
  }
  setTimg(hdrTitle, TITLES[page], C_TEXT);
  if (page == PG_DIAL) {   // the dial covers the header and the dots · the status pill stays on top of it
    lv_obj_move_foreground(pages[PG_DIAL]);
    lv_obj_move_foreground(statusRow);
    fillDial();
  }
}

// ---------------------------------------------------------------- fetching
static float jf(JsonVariantConst v) { return v.is<float>() || v.is<long>() ? v.as<float>() : NAN; }

// A TLS connect needs two ~17 KB buffers (core 4.0.0 keeps 16 KB records both ways) plus handshake state, all in
// byte-addressable RAM. Whether it fits depends on the biggest free blocks and on what else is free: connects have worked
// with a 41 KB largest block and failed ("-141" = out of memory) with 35–41 KB, and always worked at 45 KB and up.
// ESP.getFreeHeap() also counts ~47 KB of IRAM that only takes 32-bit reads, so the number to watch is the largest block.
static uint32_t largestBlock() { return heap_caps_get_largest_free_block(MALLOC_CAP_8BIT); }

// Safety net: if the heap ever gets too broken up for TLS, every connect fails and the board would show older and older
// data until someone unplugs it. Connect failures in a row with the largest block under 48 KB are that case — a Wi-Fi,
// DNS or server outage usually leaves the heap whole (largest ~57–63 KB) and must not restart the board, which would
// wipe the last good data off the screen. The largest block can also sit at ~41 KB with TLS still working, so it takes
// 10 in a row (≈ 10 min at RETRY_MS) — a broken-up heap never heals by itself, a short outage does. Then restart: NVS
// keeps the settings and the acknowledged signals, and a fresh heap fetches again within seconds.
static const uint32_t TLS_LOW_BLOCK = 48 * 1024;
static const int MEM_FAILS_MAX = 10;
static int memFails = 0;

// ArduinoJson reads a Stream through readBytes(), and in core 4.0.0 that lands in NetworkClient::readBytes — which stops
// the moment the TLS client has no decrypted byte *yet* (its read() returns -1 for "nothing yet" and readBytes takes that
// as an error). The JSON then ends early ("IncompleteInput") whenever the body arrives in more than one piece with a gap,
// as it does on a home Wi-Fi (gaps up to ~0.5 s seen). This stream waits for each byte instead: up to `ms`, or until
// the connection is closed.
class WaitStream : public Stream {
 public:
  WaitStream(Client &c, uint32_t ms) : c_(c), ms_(ms) { setTimeout(0); }   // timeout 0: Stream's own retry loop adds no wait
  int available() override { return c_.available(); }
  int read() override {
    uint32_t t0 = millis();
    for (;;) {
      if (c_.available() > 0) return c_.read();
      if (!c_.connected() || millis() - t0 >= ms_) return -1;
      delay(2);
    }
  }
  int peek() override { return c_.peek(); }
  size_t write(uint8_t) override { return 0; }
 private:
  Client &c_;
  uint32_t ms_;
};

// one fetch into D / sigIn — touches nothing on screen, and everything it allocates is given back when it returns
static bool fetchDeskOnce(bool &sigOk, unsigned &bytes) {
  WiFiClientSecure client;
  client.setInsecure();   // public, read-only numbers — see README
  HTTPClient http;
  http.setTimeout(15000);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.useHTTP10(true);   // no chunked encoding → the JSON is read straight from the stream, never held as a ~6 KB String
  // heap before the connect and after the header — printed when the fetch fails
  uint32_t h0 = ESP.getFreeHeap(), l0 = largestBlock();
  if (!http.begin(client, DESK_URL)) return false;
  int code = http.GET();
  uint32_t h1 = ESP.getFreeHeap(), l1 = largestBlock();
  memFails = code < 0 && l0 < TLS_LOW_BLOCK ? memFails + 1 : 0;   // a connect that failed with the heap broken up
  if (code != 200) {
    Serial.printf("[desk] HTTP %d · heap at connect %u (largest %u)%s\n", code, h0, l0, memFails ? " · low memory" : "");
    http.end();
    return false;
  }
  // keep only what the two pages use: the site also sends the Nasdaq block, the five questions and the history picture
  // for the pages taken out — skipped while reading, so they never take memory while TLS still holds its buffers
  JsonDocument filter;
  filter["btc"] = true; filter["fg"] = true; filter["mz"] = true; filter["lt"] = true; filter["sig"] = true;
  JsonDocument doc;
  WaitStream body(http.getStream(), 15000);
  DeserializationError err = deserializeJson(doc, body, DeserializationOption::Filter(filter));
  http.end();
  if (err) {
    Serial.printf("[desk] JSON %s · heap at connect %u (largest %u) · after header %u (%u) · now %u (%u)\n", err.c_str(), h0, l0, h1, l1,
      ESP.getFreeHeap(), largestBlock());
    return false;
  }
  bytes = (unsigned)measureJson(doc);   // the part kept, not the whole answer
  sigOk = parseSig(doc["sig"].as<JsonObjectConst>());   // no usable sig this round = the last block stays
  Desk n;
  JsonObjectConst btc = doc["btc"].as<JsonObjectConst>();
  if (!btc.isNull()) {
    n.p = jf(btc["p"]); n.ch = jf(btc["ch"]);
    n.pt = btc["t"].is<uint32_t>() ? btc["t"].as<uint32_t>() : 0;
    n.lo = btc["lo"] | 0; n.hi = btc["hi"] | 0;
    for (JsonVariantConst v : btc["sp"].as<JsonArrayConst>()) if (n.nsp < 60) n.sp[n.nsp++] = v.as<int>();
  }
  n.fg = jf(doc["fg"]); n.mz = jf(doc["mz"]);
  JsonObjectConst lt = doc["lt"].as<JsonObjectConst>();
  if (!lt.isNull() && !lt["s"].isNull()) {
    n.ltS = lt["s"].as<int>();
    strlcpy(n.ltK, lt["k"] | "neutral", sizeof n.ltK);
    n.hasD30 = !lt["d30"].isNull();
    n.ltD30 = lt["d30"] | 0;
  }
  D = n;
  return true;
}

static bool fetchDesk() {
  if (WiFi.status() != WL_CONNECTED) return false;
  bool sigOk = false;
  unsigned bytes = 0;
  bool ok = fetchDeskOnce(sigOk, bytes);   // its client, TLS and JSON memory are all given back when it returns
  if (!ok && memFails >= MEM_FAILS_MAX) {
    Serial.printf("[desk] %d connects in a row failed with the largest block under %u B → restarting\n", memFails, TLS_LOW_BLOCK);
    Serial.flush();
    ESP.restart();
  }
  if (!ok) return false;
  if (sigOk) afterSig();   // the dial (and its jump) only after the fetch's memory is back
  long age = D.pt && time(nullptr) > 1700000000 ? (long)(time(nullptr) - (time_t)D.pt) : -1;   // -1 = no clock yet / no time sent
  Serial.printf("[desk] ok %u B kept · BTC %.0f (price age %ld s) · LT %d %s · F&G %.0f · MVRV-Z %.2f · sig %d%s new %d fresh %d · heap %u (largest %u)\n",
    bytes, D.p, age, D.ltS, D.ltK, D.fg, D.mz, SIG.count, sigOk ? "" : " (kept)", newCount(), sigFresh() ? 1 : 0,
    ESP.getFreeHeap(), largestBlock());
  return true;
}

// ---------------------------------------------------------------- Wi-Fi setup screen (while the phone portal is open)
static lv_obj_t *setupScr = nullptr;
static void apCallback(WiFiManager *) {
  if (setupScr) return;
  show(statusRow, false);
  setupScr = box(lv_scr_act());
  lv_obj_set_size(setupScr, 320, 240);
  lv_obj_set_style_bg_color(setupScr, hex(C_BG), 0);
  lv_obj_set_style_bg_opa(setupScr, LV_OPA_COVER, 0);
  lv_obj_set_pos(timg(setupScr, &tx_wifi_setup, C_TEXT), 16, 24);
  lv_obj_set_pos(timg(setupScr, &tx_wifi_step1, C_G), 16, 72);
  lv_obj_set_pos(timg(setupScr, &tx_wifi_step2, C_TEXT), 16, 100);
  lv_obj_set_pos(label(setupScr, &lv_font_montserrat_12, C_MUTED, "http://192.168.4.1"), 30, 124);
  lv_obj_set_pos(timg(setupScr, &tx_wifi_step3, C_MUTED), 16, 160);
  lv_timer_handler();
}

// ---------------------------------------------------------------- Wi-Fi diagnostics (serial log only)
// why a connection failed, in the chip's own words: 15/204 = handshake (usually the password) · 201 = network not found
// · 202 = authentication refused · 210/211 = security type not usable · 2/205 = dropped by the router or a weak signal
static void onWifiEvent(WiFiEvent_t e, WiFiEventInfo_t info) {
  static uint8_t lastReason = 0;
  static uint32_t lastPrint = 0;
  if (e == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    uint8_t r = info.wifi_sta_disconnected.reason;
    if (r == lastReason && millis() - lastPrint < 30000) return;
    lastReason = r; lastPrint = millis();
    Serial.printf("[wifi] not connected · reason %u %s · rssi %d\n", r, WiFi.disconnectReasonName((wifi_err_reason_t)r), info.wifi_sta_disconnected.rssi);
  } else if (e == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    lastReason = 0;
    Serial.printf("[wifi] connected · IP %s · rssi %d · channel %d\n", WiFi.localIP().toString().c_str(), WiFi.RSSI(), WiFi.channel());
  }
}
// is the saved network in the air, how strong, which channel and security (other networks' names are not printed)
static void logSavedNetwork() {
  String want = wm.getWiFiSSID();
  int n = WiFi.scanNetworks();
  int seen = 0;
  for (int i = 0; i < n; i++) {
    if (WiFi.SSID(i) != want) continue;
    seen++;
    Serial.printf("[wifi] saved network seen · rssi %d · channel %d · security %d\n", WiFi.RSSI(i), WiFi.channel(i), (int)WiFi.encryptionType(i));
  }
  if (!seen) Serial.printf("[wifi] saved network NOT seen (%d other networks around)\n", n < 0 ? 0 : n);
  WiFi.scanDelete();
}

static uint32_t pageMs = 0, secMs = 0, touchStart = 0, wifiRetryMs = 0;

// ---------------------------------------------------------------- settings: which pages show (hold the screen 3 s)
// Kept in the board (NVS "desk"): pages = bit mask of the 2 pages (bit 0 the dial · bit 1 Bitcoin today · both on by
// default) · pv = which page set the mask was saved for (1 = the 8-page firmware with the dial · 2 = these two pages) ·
// seen = the signals already acknowledged on the dial · tcal = the touch calibration.
// The menu needs real finger positions, so the first time it opens the board asks for 4 corner taps (LovyanGFX's own
// calibration screen) and remembers them. Holding 3 s inside the menu calibrates again.
static Preferences prefs;
static const uint8_t ALL_PAGES = (1 << NPAGES) - 1;
static uint8_t pageMask = ALL_PAGES;
static bool calOk = false;
static bool pageOn(int i) { return (pageMask >> i) & 1; }
static int nextPage(int from) {
  for (int k = 1; k <= NPAGES; k++) { int j = (from + k) % NPAGES; if (pageOn(j)) return j; }
  return from;
}
static void loadSettings() {
  prefs.begin("desk", false);
  pageMask = prefs.getUChar("pages", ALL_PAGES) & ALL_PAGES;
  if (prefs.getUChar("pv", 0) < 2) {   // a mask from the 7- or 8-page firmware (other bits, other pages): both on, once
    pageMask = ALL_PAGES;
    prefs.putUChar("pages", pageMask);
    prefs.putUChar("pv", 2);
  }
  if (!pageMask) pageMask = ALL_PAGES;
  uint16_t cal[8];
  if (prefs.getBytesLength("tcal") == sizeof cal && prefs.getBytes("tcal", cal, sizeof cal) == sizeof cal) { lcd.setTouchCalibrate(cal); calOk = true; }
  Serial.printf("[desk] settings: pages 0x%02X · touch %s\n", pageMask, calOk ? "calibrated" : "not calibrated yet");
}
static void waitRelease() {
  lgfx::touch_point_t tp;
  uint32_t t0 = millis();
  while (lcd.getTouchRaw(&tp, 1) > 0 && millis() - t0 < 5000) delay(10);
}
static void calibrate() {
  lv_obj_t *s = box(lv_scr_act());
  lv_obj_set_size(s, 320, 240);
  lv_obj_set_style_bg_color(s, hex(C_BG), 0);
  lv_obj_set_style_bg_opa(s, LV_OPA_COVER, 0);
  at(timg(s, &tx_cal1, C_TEXT), LV_ALIGN_CENTER, 0, -14);
  at(timg(s, &tx_cal2, C_MUTED), LV_ALIGN_CENTER, 0, 16);
  uint32_t t0 = millis();
  while (millis() - t0 < 2500) { lv_timer_handler(); delay(10); }
  waitRelease();
  uint16_t cal[8];
  lcd.calibrateTouch(cal, (uint32_t)0xFFFFFF, (uint32_t)0x000000, 24);   // its own corner arrows, straight on the panel
  lcd.setTouchCalibrate(cal);
  prefs.putBytes("tcal", cal, sizeof cal);
  calOk = true;
  waitRelease();
  lv_obj_del(s);
  lv_obj_invalidate(lv_scr_act());
  Serial.println("[desk] touch calibrated");
}

// the menu: 2 page tiles side by side · ดึงข้อมูลใหม่ · ตั้ง Wi-Fi ใหม่ (tap twice) · เสร็จ · closes itself after 30 s idle
// (the "keep at least 1 page" note shows for 2 s in place of the subtitle, top right)
static lv_obj_t *menuScr = nullptr, *menuTile[NPAGES], *menuDot[NPAGES], *menuMsg = nullptr, *menuSub = nullptr, *menuWifiImg = nullptr;
static uint8_t menuMask = 0;
static uint32_t menuIdleMs = 0, menuMsgMs = 0, wifiArmMs = 0;
static const lv_img_dsc_t *PAGE_NAMES[NPAGES] = { &tx_pg7, &tx_pg0 };   // หน้าปัด · สัญญาณ · Bitcoin วันนี้
static const int MT_Y0 = 24, MT_H = 36, MT_GAP = 6, MB_Y = 196, MB_H = 36;
static lv_area_t tileArea(int k) {
  lv_area_t a;
  a.x1 = k % 2 ? 164 : 8; a.y1 = MT_Y0 + (k / 2) * (MT_H + MT_GAP); a.x2 = a.x1 + 147; a.y2 = a.y1 + MT_H - 1;
  return a;
}
static lv_area_t btnArea(int b) {
  lv_area_t a;
  a.x1 = 8 + b * 104; a.y1 = MB_Y; a.x2 = a.x1 + 95; a.y2 = MB_Y + MB_H - 1;
  return a;
}
static bool inArea(const lv_area_t &a, int32_t x, int32_t y) { return x >= a.x1 && x <= a.x2 && y >= a.y1 && y <= a.y2; }
static lv_obj_t *menuBox(const lv_area_t &a, uint32_t bg, uint32_t border) {
  lv_obj_t *o = box(menuScr);
  lv_obj_set_pos(o, a.x1, a.y1);
  lv_obj_set_size(o, a.x2 - a.x1 + 1, a.y2 - a.y1 + 1);
  lv_obj_set_style_bg_color(o, hex(bg), 0);
  lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
  lv_obj_set_style_border_color(o, hex(border), 0);
  lv_obj_set_style_border_width(o, 2, 0);
  lv_obj_set_style_radius(o, 10, 0);
  return o;
}
static void paintTile(int k) {
  bool on = (menuMask >> k) & 1;
  lv_obj_set_style_bg_color(menuTile[k], hex(on ? 0x0b1f14 : 0x0b0f19), 0);
  lv_obj_set_style_border_color(menuTile[k], hex(on ? 0x166534 : C_LINE), 0);
  lv_obj_set_style_bg_color(menuDot[k], hex(on ? C_G : 0x475569), 0);
}
static void openMenu() {
  if (!calOk) calibrate();
  menuMask = pageMask;
  menuScr = box(lv_scr_act());
  lv_obj_set_size(menuScr, 320, 240);
  lv_obj_set_style_bg_color(menuScr, hex(C_BG), 0);
  lv_obj_set_style_bg_opa(menuScr, LV_OPA_COVER, 0);
  at(timg(menuScr, &tx_set_t, C_TEXT), LV_ALIGN_TOP_LEFT, 8, 2);
  menuSub = at(timg(menuScr, &tx_set_s, C_MUTED), LV_ALIGN_TOP_RIGHT, -8, 4);
  for (int k = 0; k < NPAGES; k++) {
    menuTile[k] = menuBox(tileArea(k), 0x0b0f19, C_LINE);
    menuDot[k] = at(box(menuTile[k]), LV_ALIGN_LEFT_MID, 10, 0);
    lv_obj_set_size(menuDot[k], 10, 10);
    lv_obj_set_style_radius(menuDot[k], LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(menuDot[k], LV_OPA_COVER, 0);
    at(timg(menuTile[k], PAGE_NAMES[k], C_TEXT), LV_ALIGN_LEFT_MID, 28, 0);
    paintTile(k);
  }
  at(timg(menuBox(btnArea(0), C_TILE, C_LINE), &tx_b_ref, C_TEXT), LV_ALIGN_CENTER, 0, 0);
  menuWifiImg = at(timg(menuBox(btnArea(1), C_TILE, C_LINE), &tx_b_wifi, C_TEXT), LV_ALIGN_CENTER, 0, 0);
  at(timg(menuBox(btnArea(2), 0x14532d, 0x166534), &tx_b_done, C_TEXT), LV_ALIGN_CENTER, 0, 0);
  menuMsg = at(timg(menuScr, &tx_one_on, C_A), LV_ALIGN_TOP_RIGHT, -8, 4);
  show(menuMsg, false);
  menuIdleMs = millis();
  menuMsgMs = wifiArmMs = 0;
  Serial.println("[desk] menu open");
}
static void closeMenu() {
  if (!menuScr) return;
  if (menuMask && menuMask != pageMask) { pageMask = menuMask; prefs.putUChar("pages", pageMask); Serial.printf("[desk] pages saved 0x%02X\n", pageMask); }
  lv_obj_del(menuScr);
  menuScr = menuMsg = menuSub = menuWifiImg = nullptr;
  if (!pageOn(PG_DIAL)) dialPending = false;   // the dial switched off: no jump, no rotation freeze
  if (!pageOn(page)) showPage(nextPage(page));
  pageMs = millis();
}
static void menuTap(int32_t x, int32_t y) {
  menuIdleMs = millis();
  for (int k = 0; k < NPAGES; k++) {
    if (!inArea(tileArea(k), x, y)) continue;
    uint8_t next = menuMask ^ (1 << k);
    if (!next) { show(menuSub, false); show(menuMsg, true); menuMsgMs = millis(); return; }   // the last page that is on stays on
    menuMask = next;
    paintTile(k);
    return;
  }
  if (inArea(btnArea(0), x, y)) { closeMenu(); fetchedOnce = false; showStatus(&tx_refreshing, C_A); return; }
  if (inArea(btnArea(1), x, y)) {
    uint32_t since = millis() - wifiArmMs;
    if (wifiArmMs && since < 400) return;   // a touch that flickered mid-press is the same tap, never the confirmation
    if (wifiArmMs && since < 4000) { closeMenu(); showStatus(&tx_wifi_setup, C_A); lv_timer_handler(); wm.resetSettings(); delay(300); ESP.restart(); }
    wifiArmMs = millis();
    setTimg(menuWifiImg, &tx_b_wifi2, C_A);
    return;
  }
  if (inArea(btnArea(2), x, y)) closeMenu();
}
static void menuTick() {   // the 2 s note · the 4 s Wi-Fi confirm window · 30 s idle → save and close
  if (!menuScr) return;
  uint32_t now = millis();
  if (menuMsgMs && now - menuMsgMs > 2000) { show(menuMsg, false); show(menuSub, true); menuMsgMs = 0; }
  if (wifiArmMs && now - wifiArmMs > 4000) { wifiArmMs = 0; setTimg(menuWifiImg, &tx_b_wifi, C_TEXT); }
  if (now - menuIdleMs > 30000) closeMenu();
}

// ---------------------------------------------------------------- setup / loop
void setup() {
  Serial.begin(115200);
  lcd.init();
  lcd.setRotation(3);   // landscape, the same way up as the factory demo
  lcd.setBrightness(190);
  lv_init();
  lv_disp_draw_buf_init(&drawBuf, buf1, nullptr, 320 * DRAW_LINES);
  static lv_disp_drv_t drv;
  lv_disp_drv_init(&drv);
  drv.hor_res = 320;
  drv.ver_res = 240;
  drv.flush_cb = flushCb;
  drv.draw_buf = &drawBuf;
  lv_disp_drv_register(&drv);
  loadSettings();
  buildUi();
  showPage(pageOn(0) ? 0 : nextPage(0));
  showStatus(&tx_connecting, C_A);
  lv_timer_handler();
  Serial.printf("[desk] UI built · heap free %u B (largest block %u)\n", ESP.getFreeHeap(), largestBlock());

  WiFi.onEvent(onWifiEvent);
  WiFi.mode(WIFI_STA);
  if (wm.getWiFiIsSaved()) logSavedNetwork();
  wm.setAPCallback(apCallback);
  wm.setConfigPortalBlocking(false);
  wm.setConnectTimeout(20);
  if (wm.getWiFiIsSaved()) wm.setConfigPortalTimeout(180);   // known Wi-Fi down for a while → stop the portal, keep retrying it
  wm.setTitle("Desk BTC");
  bool ok = wm.autoConnect("DeskBTC-Setup");
  Serial.printf("[wifi] %s\n", ok ? "connected" : "setup portal open: DeskBTC-Setup");
  configTzTime("ICT-7", "pool.ntp.org", "time.google.com", "time.cloudflare.com");
}

static bool touching = false;
static int holdStage = 0;
static int32_t touchX = -1, touchY = -1;   // where the finger was last seen (calibrated screen coordinates)
void loop() {
  wm.process();
  lv_timer_handler();
  uint32_t now = millis();
  bool wifi = WiFi.status() == WL_CONNECTED;
  if (setupScr && wifi) { lv_obj_del(setupScr); setupScr = nullptr; }
  if (!wifi && !wm.getConfigPortalActive() && wm.getWiFiIsSaved() && now - wifiRetryMs > 30000) { wifiRetryMs = now; WiFi.begin(); }

  // fetch: every REFRESH_MS, or every RETRY_MS while the last one failed
  // (not while the settings menu is open: a fetch blocks touch for seconds and its status pill would cover the tiles —
  //  it runs as soon as the menu closes)
  if (wifi && !menuScr && (!fetchedOnce || now - lastTryMs >= (lastFailed ? RETRY_MS : REFRESH_MS))) {
    fetchedOnce = true;
    lastTryMs = now;
    if (!everOk) { showStatus(&tx_loading, C_A); lv_timer_handler(); }
    if (fetchDesk()) { lastOkMs = millis(); everOk = true; lastFailed = false; fillUi(); showStatus(nullptr, 0); }
    else { lastFailed = true; if (!everOk) showStatus(&tx_net_err, C_R); else showStatus(nullptr, 0); }
    tickAge();
  }
  if (now - secMs >= 1000) {
    secMs = now; tickClock(); tickAge();
    if (dialPending && !sigFresh()) { dialPending = false; fillDial(); }   // gone stale: "not known" never waits for a tap
  }
  // a new signal waits on the dial: go there as soon as nothing covers the screen (menu · Wi-Fi setup), and stay there —
  // no rotation — until a tap acknowledges it
  if (dialPending && page != PG_DIAL && pageOn(PG_DIAL) && !setupScr && !menuScr) { pageMs = now; showPage(PG_DIAL); }
  if (now - pageMs >= PAGE_SECS[page] * 1000UL && !touching && !setupScr && !menuScr && !(dialPending && page == PG_DIAL)) { pageMs = now; showPage(nextPage(page)); }
  menuTick();
  devTick();

  // touch: tap = next screen · hold 3 s = the settings menu (in it: tap a tile or a button · hold 3 s = calibrate again)
  lgfx::touch_point_t raw;
  bool t = lcd.getTouchRaw(&raw, 1) > 0;
  if (t) { lgfx::touch_point_t tp; if (lcd.getTouch(&tp, 1) > 0) { touchX = tp.x; touchY = tp.y; } }
  if (t && !touching) { touching = true; touchStart = now; holdStage = 0; }
  if (t && touching && now - touchStart >= 3000 && holdStage < 1) { holdStage = 1; if (!menuScr && !setupScr) showStatus(&tx_set_t, C_A); }
  if (!t && touching) {
    touching = false;
    uint32_t held = now - touchStart;
    if (menuScr) { if (held >= 3000) { calibrate(); menuIdleMs = millis(); } else if (held >= 40) menuTap(touchX, touchY); }
    else if (setupScr) { /* the Wi-Fi setup screen ignores taps */ }
    else if (held >= 3000) { showStatus(nullptr, 0); openMenu(); }
    else if (held >= 40) { pageMs = now; if (page == PG_DIAL && dialPending) dialAck(); else showPage(nextPage(page)); }   // on the waiting dial a tap = got it
  }
  delay(5);
}
