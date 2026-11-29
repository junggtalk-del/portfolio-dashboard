// ESP32 desk display for the portfolio dashboard — "Cheap Yellow Display" (ESP32-2432S028R, 320×240 touch)
// Screens: 1 Bitcoin today · 2 five questions · 3 the history picture · 4 market mood · 5 clock + markets
// Data: ONE request, <site>/api/bitcoin?lt=desk (~1.2 KB, built by the site with its own engine), every 2 minutes —
// the site fetches the price fresh on each ask, so the price on screen is at most ~3 minutes old (page 1 prints its time).
// Wi-Fi: set from a phone — the board opens "DeskBTC-Setup" when it has no Wi-Fi it knows.
// Touch: tap = next screen · hold 2 s = fetch now · hold 10 s = forget Wi-Fi (setup again).
// Thai text = images rendered in Chrome (thai_text.c), recoloured at run time; numbers use LVGL's Montserrat.
// lv_conf.h sits next to this file: the core puts the sketch folder on every include path, LVGL finds it there.
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiManager.h>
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
struct Mkt { bool open; int day, h, m; };                                // a market: open now · or its next open (Thai time)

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
static const int NPAGES = 5;
static const uint8_t PAGE_SECS[NPAGES] = { 10, 3, 3, 5, 10 };   // how long each screen stays (the user's choice)

// ---------------------------------------------------------------- the data (what ?lt=desk sends)
struct Q { char id[12]; float s; char t[6]; };
struct Desk {
  float p = NAN, ch = NAN; uint32_t pt = 0; int sp[60]; int nsp = 0; int lo = 0, hi = 0;   // pt = the price's time (unix s)
  float fg = NAN, mz = NAN, nupl = NAN, rsi = NAN, vs200 = NAN;
  int ltS = -1, ltD30 = 0; bool hasD30 = false; char ltK[10] = "";
  Q q[5]; int nq = 0;
  bool hasAcc = false; char accK[10] = ""; int accUp = -1; float accMed = NAN, accDd = NAN; int accEps = -1, accN = 0; bool accThin = true;
} D;
static uint32_t lastOkMs = 0, lastTryMs = 0;
static bool everOk = false, lastFailed = false, fetchedOnce = false;

// ---------------------------------------------------------------- LVGL glue
static lv_disp_draw_buf_t drawBuf;
static lv_color_t buf1[320 * 24];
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
// gauge needle at 100 − score (cheap = left) · bands = the answer tones (score ≥65 green · ≥45 grey · ≥30 amber · else red)
static uint32_t toneCol(const char *t) { return !strcmp(t, "green") ? C_G : !strcmp(t, "amber") ? C_A : !strcmp(t, "red") ? C_R : C_Y; }
static const lv_img_dsc_t *verdict(float s) {
  if (isnan(s)) return &tx_v_n;
  return s >= 80 ? &tx_v_xg : s >= 65 ? &tx_v_g : s >= 45 ? &tx_v_y : s >= 30 ? &tx_v_a : s >= 15 ? &tx_v_r : &tx_v_xr;
}
static const lv_img_dsc_t *stateImg(const char *k) {
  return !strcmp(k, "strong") ? &tx_st_strong : !strcmp(k, "accum") ? &tx_st_accum : !strcmp(k, "neutral") ? &tx_st_neutral : !strcmp(k, "risk") ? &tx_st_risk : &tx_st_hot;
}
static uint32_t stateCol(const char *k) { return !strcmp(k, "strong") || !strcmp(k, "accum") ? C_G : !strcmp(k, "neutral") ? C_Y : !strcmp(k, "risk") ? C_A : C_R; }
static const lv_img_dsc_t *qLabel(const char *id) {
  return !strcmp(id, "lthCost") ? &tx_q_lthCost : !strcmp(id, "lthFlow") ? &tx_q_lthFlow : !strcmp(id, "lthProfit") ? &tx_q_lthProfit : !strcmp(id, "value") ? &tx_q_value : &tx_q_cycle;
}
static const lv_img_dsc_t *qWarn(const char *id) {
  return !strcmp(id, "lthCost") ? &tx_w_lthCost : !strcmp(id, "lthFlow") ? &tx_w_lthFlow : !strcmp(id, "lthProfit") ? &tx_w_lthProfit : !strcmp(id, "value") ? &tx_w_value : &tx_w_cycle;
}
// Fear & Greed: fear = the cheap side = green (the website's colours)
static int fgClass(float v) { return v < 25 ? 0 : v < 45 ? 1 : v <= 55 ? 2 : v <= 75 ? 3 : 4; }
static const lv_img_dsc_t *FG_IMG[] = { &tx_fg0, &tx_fg1, &tx_fg2, &tx_fg3, &tx_fg4 };
static const uint32_t FG_COL[] = { C_G, C_LIME, C_Y, C_A, C_R };
static int mzClass(float z) { return z < 0 ? 0 : z < 2 ? 1 : z < 5 ? 2 : z < 7 ? 3 : 4; }
static const lv_img_dsc_t *MZ_IMG[] = { &tx_mz0, &tx_mz1, &tx_mz2, &tx_mz3, &tx_mz4 };
static const lv_img_dsc_t *MZL_IMG[] = { &tx_mzl0, &tx_mzl1, &tx_mzl2, &tx_mzl3, &tx_mzl4 };
static const uint32_t CLS_COL[] = { C_G, C_G, C_Y, C_A, C_R };
static int npClass(float v) { return v < 0 ? 0 : v < 0.25f ? 1 : v < 0.5f ? 2 : v < 0.75f ? 3 : 4; }
static const lv_img_dsc_t *NP_IMG[] = { &tx_np0, &tx_np1, &tx_np2, &tx_np3, &tx_np4 };
static const lv_img_dsc_t *DW_IMG[] = { &tx_dw0, &tx_dw1, &tx_dw2, &tx_dw3, &tx_dw4, &tx_dw5, &tx_dw6 };
static const lv_img_dsc_t *SD_IMG[] = { &tx_sd0, &tx_sd1, &tx_sd2, &tx_sd3, &tx_sd4, &tx_sd5, &tx_sd6 };
static const lv_img_dsc_t *MO_IMG[] = { &tx_mo1, &tx_mo2, &tx_mo3, &tx_mo4, &tx_mo5, &tx_mo6, &tx_mo7, &tx_mo8, &tx_mo9, &tx_mo10, &tx_mo11, &tx_mo12 };

// a half-circle gauge (top half of an lv_meter, clipped): colour bands + a needle
static Gauge makeGauge(lv_obj_t *parent, int d, int width, bool fg) {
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
  static const int flim[6] = { 0, 25, 45, 55, 75, 100 };
  static const uint32_t fcol[5] = { C_G, C_LIME, C_BAND_Y, C_A, C_R };
  int n = fg ? 5 : 4;
  for (int i = 0; i < n; i++) {
    lv_meter_indicator_t *a = lv_meter_add_arc(g.m, sc, width, hex(fg ? fcol[i] : col[i]), 0);
    lv_meter_set_indicator_start_value(g.m, a, fg ? flim[i] : lim[i]);
    lv_meter_set_indicator_end_value(g.m, a, fg ? flim[i + 1] : lim[i + 1]);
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
static const lv_img_dsc_t *TITLES[NPAGES] = { &tx_h_btc, &tx_h_q5, &tx_h_hist, &tx_h_mood, &tx_h_clock };
static int page = 0;

// 1 · Bitcoin
static lv_obj_t *p1AtRow, *p1At, *p1Price, *p1Ch, *p1Chart, *p1Range, *p1Score, *p1Chip, *p1ChipImg, *p1DeltaRow, *p1Delta, *p1Fg, *p1FgImg, *p1Mz, *p1MzImg;
static lv_chart_series_t *p1Ser;
static Gauge p1G;
// 2 · five questions
static Gauge p2G[5];
static lv_obj_t *p2V[5], *p2L[5], *p2Sum, *p2Warn;
// 3 · history
static lv_obj_t *p3Cells[100], *p3Grid, *p3Chip, *p3ChipImg, *p3Big, *p3BigRow, *p3Yr, *p3HalfRow, *p3HalfImg, *p3Half, *p3DdRow, *p3Dd, *p3BaseRow, *p3Eps, *p3Days, *p3Msg;
// 4 · market mood
static Gauge p4G;
static lv_obj_t *p4Fg, *p4FgImg, *p4Side, *p4Rsi, *p4RsiImg, *p4Vs, *p4VsImg, *p4Mz, *p4MzImg, *p4Np, *p4NpImg;
// 5 · clock
static lv_obj_t *p5Time, *p5Date, *p5Dw, *p5Day, *p5Mo, *p5Yr, *p5Set, *p5SetImg, *p5SetNext, *p5SetNextDay, *p5SetNextT, *p5Us, *p5UsImg, *p5UsNext, *p5UsNextDay, *p5UsNextT, *p5Btc, *p5BtcCh;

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
  *word = timg(t, &tx_rsi_mid, C_MUTED);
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

  // ---- 1 · Bitcoin today
  lv_obj_t *p = pages[0] = newPage(scr);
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
  p1G = makeGauge(rc, 136, 11, false);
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

  // ---- 2 · five questions
  p = pages[1] = newPage(scr);
  p2Sum = row(p, 3);
  lv_obj_set_pos(p2Sum, 8, 8);
  for (int i = 0; i < 5; i++) {
    lv_obj_t *c = column(p, 2 + i * 63, 36, 63, 82);
    p2G[i] = makeGauge(c, 56, 7, false);
    at(p2G[i].clip, LV_ALIGN_TOP_MID, 0, 0);
    p2V[i] = at(timg(c, &tx_v_n, C_MUTED), LV_ALIGN_TOP_MID, 0, 36);
    p2L[i] = at(timg(c, &tx_q_lthCost, C_MUTED), LV_ALIGN_TOP_MID, 0, 60);
    show(p2L[i], false);
  }
  lv_obj_t *wt = tile(p, 8, 128, 304, 30);
  p2Warn = at(timg(wt, &tx_w_none, C_MUTED), LV_ALIGN_LEFT_MID, 2, 0);
  show(p2Warn, false);

  // ---- 3 · the history picture: 10×10 — each dot = 1 in 100 past days like today (filled = higher 1 year later)
  p = pages[2] = newPage(scr);
  p3Grid = box(p);
  lv_obj_set_pos(p3Grid, 10, 14);
  lv_obj_set_size(p3Grid, 110, 110);
  for (int i = 0; i < 100; i++) {
    p3Cells[i] = box(p3Grid);
    lv_obj_set_size(p3Cells[i], 9, 9);
    lv_obj_set_pos(p3Cells[i], (i % 10) * 11, (i / 10) * 11);
    lv_obj_set_style_radius(p3Cells[i], 2, 0);
    lv_obj_set_style_bg_color(p3Cells[i], hex(C_G), 0);
    lv_obj_set_style_border_color(p3Cells[i], hex(C_R), 0);
  }
  show(p3Grid, false);
  lv_obj_t *r3 = column(p, 132, 8, 184, 194);
  p3Chip = chip(r3);
  lv_obj_set_style_bg_color(p3Chip, hex(C_Y), 0);
  timg(p3Chip, &tx_core, C_BG);
  p3ChipImg = timg(p3Chip, &tx_st_neutral, C_BG);
  show(p3Chip, false);
  p3BigRow = row(r3, 3);
  lv_obj_set_pos(p3BigRow, 0, 22);
  p3Big = label(p3BigRow, &lv_font_montserrat_48, C_TEXT, "--");
  timg(p3BigRow, &tx_per100, C_MUTED);
  p3Yr = timg(r3, &tx_yr_higher, C_TEXT);
  lv_obj_set_pos(p3Yr, 0, 80);
  p3HalfRow = row(r3, 3);
  lv_obj_set_pos(p3HalfRow, 0, 102);
  p3HalfImg = timg(p3HalfRow, &tx_half_up, C_MUTED);
  p3Half = label(p3HalfRow, &lv_font_montserrat_12, C_G, "");
  p3DdRow = row(r3, 3);
  lv_obj_set_pos(p3DdRow, 0, 120);
  timg(p3DdRow, &tx_dd_line, C_MUTED);
  p3Dd = label(p3DdRow, &lv_font_montserrat_12, C_A, "");
  p3BaseRow = row(r3, 3);
  lv_obj_set_pos(p3BaseRow, 0, 140);
  timg(p3BaseRow, &tx_from, C_MUTED);
  p3Eps = label(p3BaseRow, &lv_font_montserrat_10, C_MUTED, "");
  timg(p3BaseRow, &tx_episodes, C_MUTED);
  p3Days = label(p3BaseRow, &lv_font_montserrat_10, C_MUTED, "");
  timg(p3BaseRow, &tx_days, C_MUTED);
  p3Msg = timg(r3, &tx_thin, C_A);
  lv_obj_set_pos(p3Msg, 0, 40);
  show(p3HalfRow, false); show(p3DdRow, false); show(p3BaseRow, false); show(p3Msg, false);

  // ---- 4 · market mood
  p = pages[3] = newPage(scr);
  lv_obj_t *l4 = column(p, 4, 0, 150, 200);
  at(label(l4, &lv_font_montserrat_10, C_MUTED, "Fear & Greed"), LV_ALIGN_TOP_MID, 0, 4);
  p4G = makeGauge(l4, 136, 11, true);
  at(p4G.clip, LV_ALIGN_TOP_MID, 0, 18);
  p4Fg = at(label(l4, &lv_font_montserrat_28, C_TEXT, "--"), LV_ALIGN_TOP_MID, 0, 90);
  p4FgImg = at(timg(l4, &tx_fg2, C_MUTED), LV_ALIGN_TOP_MID, 0, 124);
  p4Side = at(timg(l4, &tx_fg_side, C_G), LV_ALIGN_TOP_MID, 0, 144);
  show(p4FgImg, false); show(p4Side, false);
  statTile(p, 158, 8, 76, 66, "RSI 14", nullptr, &lv_font_montserrat_20, &p4Rsi, &p4RsiImg, 42);
  statTile(p, 238, 8, 76, 66, nullptr, &tx_ma200, &lv_font_montserrat_16, &p4Vs, &p4VsImg, 42);
  statTile(p, 158, 80, 76, 66, "MVRV-Z", nullptr, &lv_font_montserrat_20, &p4Mz, &p4MzImg, 42);
  statTile(p, 238, 80, 76, 66, "NUPL", nullptr, &lv_font_montserrat_20, &p4Np, &p4NpImg, 42);

  // ---- 5 · clock + markets (holidays are not known to the board)
  p = pages[4] = newPage(scr);
  p5Time = at(label(p, &lv_font_montserrat_48, C_TEXT, "--:--"), LV_ALIGN_TOP_MID, 0, 12);
  p5Date = at(row(p, 5), LV_ALIGN_TOP_MID, 0, 74);
  p5Dw = timg(p5Date, &tx_dw0, C_MUTED);
  p5Day = label(p5Date, &lv_font_montserrat_14, C_MUTED, "");
  p5Mo = timg(p5Date, &tx_mo1, C_MUTED);
  p5Yr = label(p5Date, &lv_font_montserrat_14, C_MUTED, "");
  show(p5Date, false);
  lv_obj_t **mk[2][5] = { { &p5Set, &p5SetImg, &p5SetNext, &p5SetNextDay, &p5SetNextT }, { &p5Us, &p5UsImg, &p5UsNext, &p5UsNextDay, &p5UsNextT } };
  const char *mkName[2] = { "SET", "US" };
  for (int i = 0; i < 2; i++) {
    lv_obj_t *t = tile(p, 8 + i * 104, 112, 98, 70);
    label(t, &lv_font_montserrat_14, C_TEXT, mkName[i]);
    *mk[i][0] = chip(t);
    lv_obj_set_pos(*mk[i][0], 40, 0);
    lv_obj_set_style_bg_color(*mk[i][0], hex(0x334155), 0);
    *mk[i][1] = timg(*mk[i][0], &tx_closed, C_TEXT);
    *mk[i][2] = row(t, 3);
    lv_obj_set_pos(*mk[i][2], 0, 26);
    timg(*mk[i][2], &tx_opens, C_MUTED);
    *mk[i][3] = timg(*mk[i][2], &tx_sd1, C_MUTED);
    *mk[i][4] = label(t, &lv_font_montserrat_12, C_MUTED, "");
    lv_obj_set_pos(*mk[i][4], 0, 44);
    show(*mk[i][0], false); show(*mk[i][2], false);
  }
  lv_obj_t *tb = tile(p, 216, 112, 96, 70);
  label(tb, &lv_font_montserrat_14, C_BTC, "BTC");
  p5Btc = label(tb, &lv_font_montserrat_14, C_TEXT, "--");
  lv_obj_set_pos(p5Btc, 0, 24);
  p5BtcCh = label(tb, &lv_font_montserrat_12, C_MUTED, "");
  lv_obj_set_pos(p5BtcCh, 0, 44);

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

// page 1: "ราคา ณ 15:42 น." — the price's own time as the site sent it (from another day: "28/11 15:42") · runs every second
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
  // 1 · Bitcoin
  if (!isnan(D.p)) { fmtMoney(b, sizeof b, D.p); lv_label_set_text(p1Price, b); }
  updatePriceTime();
  if (!isnan(D.ch)) {
    snprintf(b, sizeof b, "%s %.2f%%", D.ch >= 0 ? LV_SYMBOL_UP : LV_SYMBOL_DOWN, fabsf(D.ch));
    lv_label_set_text(p1Ch, b);
    lv_obj_set_style_text_color(p1Ch, hex(D.ch >= 0 ? C_G : C_R), 0);
  }
  if (D.nsp > 1 && D.hi > D.lo) {
    lv_chart_set_point_count(p1Chart, D.nsp);
    lv_chart_set_range(p1Chart, LV_CHART_AXIS_PRIMARY_Y, D.lo, D.hi);
    for (int i = 0; i < D.nsp; i++) p1Ser->y_points[i] = D.sp[i];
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

  // 2 · five questions — summary dots + counts like the page ("4 ข้อชี้ว่าถูก · 1 ข้อให้ระวัง")
  lv_obj_clean(p2Sum);
  int nG = 0, nY = 0, nA = 0, nR = 0, nN = 0;
  const char *firstWarn = nullptr;
  for (int i = 0; i < 5; i++) {
    lv_obj_t *dot = box(p2Sum);
    lv_obj_set_size(dot, 9, 9);
    lv_obj_set_style_radius(dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(dot, LV_OPA_COVER, 0);
    if (i >= D.nq) { lv_obj_set_style_bg_color(dot, hex(C_OFF), 0); setGauge(p2G[i], NAN); continue; }
    Q &q = D.q[i];
    bool noData = isnan(q.s);
    uint32_t col = noData ? C_BAND_Y : toneCol(q.t);
    lv_obj_set_style_bg_color(dot, hex(col), 0);
    if (noData) nN++;
    else if (!strcmp(q.t, "green")) nG++;
    else if (!strcmp(q.t, "gray")) nY++;
    else { if (!strcmp(q.t, "amber")) nA++; else nR++; if (!firstWarn) firstWarn = q.id; }
    setGauge(p2G[i], noData ? NAN : 100 - q.s);
    setTimg(p2V[i], verdict(q.s), noData ? C_MUTED : col);
    setTimg(p2L[i], qLabel(q.id), C_MUTED);
    show(p2L[i], true);
  }
  lv_obj_t *gap = box(p2Sum);
  lv_obj_set_size(gap, 4, 1);
  struct { int n; uint32_t c; const lv_img_dsc_t *w; } parts[5] = { { nG, C_G, &tx_s_cheap }, { nY, C_Y, &tx_s_mid }, { nA, C_A, &tx_s_warn }, { nR, C_R, &tx_s_dear }, { nN, C_MUTED, &tx_s_na } };
  for (int i = 0; i < 5; i++) {
    if (!parts[i].n) continue;
    snprintf(b, sizeof b, " %d", parts[i].n);
    label(p2Sum, &lv_font_montserrat_14, parts[i].c, b);
    timg(p2Sum, &tx_s_item, parts[i].c);
    timg(p2Sum, parts[i].w, C_TEXT);
  }
  if (D.nq) { show(p2Warn, true); if (firstWarn) setTimg(p2Warn, qWarn(firstWarn), C_A); else setTimg(p2Warn, &tx_w_none, C_G); }

  // 3 · the history picture — the page's rule: < 3 episodes or < 60 days = no picture
  bool pic = D.hasAcc && D.accUp >= 0 && !D.accThin;
  show(p3Chip, D.hasAcc);
  if (D.hasAcc) { lv_obj_set_style_bg_color(p3Chip, hex(stateCol(D.accK)), 0); setTimg(p3ChipImg, stateImg(D.accK), C_BG); }
  show(p3Grid, pic); show(p3BigRow, pic); show(p3Yr, pic); show(p3BaseRow, pic); show(p3Msg, !pic && D.hasAcc);
  if (pic) {
    for (int i = 0; i < 100; i++) {
      bool up = i < D.accUp;
      lv_obj_set_style_bg_opa(p3Cells[i], up ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
      lv_obj_set_style_border_width(p3Cells[i], up ? 0 : 1, 0);
    }
    snprintf(b, sizeof b, "%d", D.accUp);
    lv_label_set_text(p3Big, b);
    lv_obj_set_style_text_color(p3Big, hex(stateCol(D.accK)), 0);
    show(p3HalfRow, !isnan(D.accMed));
    if (!isnan(D.accMed)) {
      setTimg(p3HalfImg, D.accMed > 0 ? &tx_half_up : &tx_half_down, C_MUTED);
      snprintf(b, sizeof b, "%+.0f%%", D.accMed * 100);
      lv_label_set_text(p3Half, b);
      lv_obj_set_style_text_color(p3Half, hex(D.accMed > 0 ? C_G : C_R), 0);
    }
    bool dd = !isnan(D.accDd) && D.accDd <= -0.005f;
    show(p3DdRow, dd);
    if (dd) { snprintf(b, sizeof b, "%.0f%%", D.accDd * 100); lv_label_set_text(p3Dd, b); }
    snprintf(b, sizeof b, "%d", D.accEps); lv_label_set_text(p3Eps, b);
    snprintf(b, sizeof b, "· %d", D.accN); lv_label_set_text(p3Days, b);
  } else {
    show(p3HalfRow, false); show(p3DdRow, false);
    setTimg(p3Msg, D.accUp >= 0 ? &tx_thin : &tx_no_year, C_A);
  }

  // 4 · market mood
  if (!isnan(D.fg)) {
    int c = fgClass(D.fg);
    setGauge(p4G, D.fg);
    snprintf(b, sizeof b, "%d", (int)lroundf(D.fg));
    lv_label_set_text(p4Fg, b);
    lv_obj_set_style_text_color(p4Fg, hex(FG_COL[c]), 0);
    setTimg(p4FgImg, FG_IMG[c], FG_COL[c]); show(p4FgImg, true);
    setTimg(p4Side, c < 2 ? &tx_fg_side : &tx_fg_side_hot, FG_COL[c]);
    show(p4Side, c != 2);
  }
  if (!isnan(D.rsi)) {
    snprintf(b, sizeof b, "%.0f", D.rsi);
    lv_label_set_text(p4Rsi, b);
    lv_obj_set_style_text_color(p4Rsi, hex(D.rsi < 30 ? C_G : D.rsi > 70 ? C_A : C_TEXT), 0);
    setTimg(p4RsiImg, D.rsi < 30 ? &tx_rsi_lo : D.rsi > 70 ? &tx_rsi_hi : &tx_rsi_mid, C_MUTED); show(p4RsiImg, true);
  }
  if (!isnan(D.vs200)) {
    snprintf(b, sizeof b, "%+.1f%%", D.vs200);
    lv_label_set_text(p4Vs, b);
    lv_obj_set_style_text_color(p4Vs, hex(D.vs200 < 0 ? C_R : C_G), 0);
    setTimg(p4VsImg, D.vs200 < 0 ? &tx_below : &tx_above, C_MUTED); show(p4VsImg, true);
  }
  if (!isnan(D.mz)) {
    int c = mzClass(D.mz);
    snprintf(b, sizeof b, "%.2f", D.mz);
    lv_label_set_text(p4Mz, b);
    lv_obj_set_style_text_color(p4Mz, hex(CLS_COL[c]), 0);
    setTimg(p4MzImg, MZL_IMG[c], C_MUTED); show(p4MzImg, true);
  }
  if (!isnan(D.nupl)) {
    int c = npClass(D.nupl);
    snprintf(b, sizeof b, "%.2f", D.nupl);
    lv_label_set_text(p4Np, b);
    lv_obj_set_style_text_color(p4Np, hex(CLS_COL[c]), 0);
    setTimg(p4NpImg, NP_IMG[c], C_MUTED); show(p4NpImg, true);
  }

  // 5 · the price part (the clock part ticks every second)
  if (!isnan(D.p)) { fmtMoney(b, sizeof b, D.p); lv_label_set_text(p5Btc, b); }
  if (!isnan(D.ch)) {
    snprintf(b, sizeof b, "%s %.1f%%", D.ch >= 0 ? LV_SYMBOL_UP : LV_SYMBOL_DOWN, fabsf(D.ch));
    lv_label_set_text(p5BtcCh, b);
    lv_obj_set_style_text_color(p5BtcCh, hex(D.ch >= 0 ? C_G : C_R), 0);
  }
}

// ---------------------------------------------------------------- markets (weekdays only — holidays are not known)
// US daylight time: 2nd Sunday of March → 1st Sunday of November
static bool usDst(int y, int m, int d) {
  if (m < 3 || m > 11) return false;
  if (m > 3 && m < 11) return true;
  struct tm t = {};
  t.tm_year = y - 1900; t.tm_mon = m - 1; t.tm_mday = 1; t.tm_hour = 12;
  mktime(&t);
  int firstSun = 1 + (7 - t.tm_wday) % 7;
  return m == 3 ? d >= firstSun + 7 : d < firstSun;
}
// SET: Mon–Fri 10:00–12:30 · 14:30–16:30 Thai time
static Mkt setMarket(const struct tm &th) {
  int mins = th.tm_hour * 60 + th.tm_min, wd = th.tm_wday;
  bool wk = wd >= 1 && wd <= 5;
  Mkt r = { wk && ((mins >= 600 && mins < 750) || (mins >= 870 && mins < 990)), wd, 10, 0 };
  if (wk && mins < 600) return r;
  if (wk && mins >= 750 && mins < 870) { r.h = 14; r.m = 30; return r; }
  do { r.day = (r.day + 1) % 7; } while (r.day == 0 || r.day == 6);
  return r;
}
// US: Mon–Fri 09:30–16:00 New York time (= 20:30 or 21:30 Thai time)
static Mkt usMarket() {
  time_t now = time(nullptr);
  time_t est = now - 5 * 3600;
  struct tm e;
  gmtime_r(&est, &e);
  bool dst = usDst(e.tm_year + 1900, e.tm_mon + 1, e.tm_mday);
  time_t nyT = now - (dst ? 4 : 5) * 3600;
  struct tm ny;
  gmtime_r(&nyT, &ny);
  int nmin = ny.tm_hour * 60 + ny.tm_min;
  bool nwk = ny.tm_wday >= 1 && ny.tm_wday <= 5;
  Mkt r = { nwk && nmin >= 570 && nmin < 960, ny.tm_wday, 0, 0 };
  if (!(nwk && nmin < 570)) { do { r.day = (r.day + 1) % 7; } while (r.day == 0 || r.day == 6); }
  int thMin = 570 + (dst ? 11 : 12) * 60;   // 09:30 New York in Thai time, same date
  r.h = thMin / 60; r.m = thMin % 60;
  return r;
}
static void showMarket(lv_obj_t *chipO, lv_obj_t *img, lv_obj_t *next, lv_obj_t *nextDay, lv_obj_t *nextT, const Mkt &k) {
  char b[8];
  show(chipO, true);
  lv_obj_set_style_bg_color(chipO, hex(k.open ? C_G : 0x334155), 0);
  setTimg(img, k.open ? &tx_open : &tx_closed, k.open ? C_BG : C_TEXT);
  show(next, !k.open);
  if (k.open) { lv_label_set_text(nextT, ""); return; }
  setTimg(nextDay, SD_IMG[k.day], C_MUTED);
  snprintf(b, sizeof b, "%02d:%02d", k.h, k.m);
  lv_label_set_text(nextT, b);
}

static int lastBright = -1;
static void tickClock() {
  struct tm th;
  if (!getLocalTime(&th, 0)) return;   // no NTP time yet
  char b[16];
  snprintf(b, sizeof b, "%02d:%02d", th.tm_hour, th.tm_min);
  lv_label_set_text(hdrTime, b);
  lv_label_set_text(p5Time, b);
  show(p5Date, true);
  setTimg(p5Dw, DW_IMG[th.tm_wday], C_MUTED);
  snprintf(b, sizeof b, "%d", th.tm_mday);
  lv_label_set_text(p5Day, b);
  setTimg(p5Mo, MO_IMG[th.tm_mon], C_MUTED);
  snprintf(b, sizeof b, "%d", th.tm_year + 1900 + 543);   // Buddhist year
  lv_label_set_text(p5Yr, b);
  showMarket(p5Set, p5SetImg, p5SetNext, p5SetNextDay, p5SetNextT, setMarket(th));
  showMarket(p5Us, p5UsImg, p5UsNext, p5UsNextDay, p5UsNextT, usMarket());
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
}

// ---------------------------------------------------------------- fetching
static float jf(JsonVariantConst v) { return v.is<float>() || v.is<long>() ? v.as<float>() : NAN; }
static bool fetchDesk() {
  if (WiFi.status() != WL_CONNECTED) return false;
  WiFiClientSecure client;
  client.setInsecure();   // public, read-only numbers — see README
  HTTPClient http;
  http.setTimeout(15000);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  if (!http.begin(client, DESK_URL)) return false;
  int code = http.GET();
  if (code != 200) { Serial.printf("[desk] HTTP %d\n", code); http.end(); return false; }
  String body = http.getString();
  http.end();
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, body);
  if (err) { Serial.printf("[desk] JSON %s\n", err.c_str()); return false; }
  Desk n;
  JsonObjectConst btc = doc["btc"].as<JsonObjectConst>();
  if (!btc.isNull()) {
    n.p = jf(btc["p"]); n.ch = jf(btc["ch"]);
    n.pt = btc["t"].is<uint32_t>() ? btc["t"].as<uint32_t>() : 0;
    n.lo = btc["lo"] | 0; n.hi = btc["hi"] | 0;
    for (JsonVariantConst v : btc["sp"].as<JsonArrayConst>()) if (n.nsp < 60) n.sp[n.nsp++] = v.as<int>();
  }
  n.fg = jf(doc["fg"]); n.mz = jf(doc["mz"]); n.nupl = jf(doc["nupl"]); n.rsi = jf(doc["rsi"]); n.vs200 = jf(doc["vs200"]);
  JsonObjectConst lt = doc["lt"].as<JsonObjectConst>();
  if (!lt.isNull() && !lt["s"].isNull()) {
    n.ltS = lt["s"].as<int>();
    strlcpy(n.ltK, lt["k"] | "neutral", sizeof n.ltK);
    n.hasD30 = !lt["d30"].isNull();
    n.ltD30 = lt["d30"] | 0;
  }
  for (JsonVariantConst qv : doc["q"].as<JsonArrayConst>()) {
    if (n.nq >= 5) break;
    JsonObjectConst q = qv.as<JsonObjectConst>();
    Q &x = n.q[n.nq++];
    strlcpy(x.id, q["id"] | "", sizeof x.id);
    x.s = jf(q["s"]);
    strlcpy(x.t, q["t"] | "gray", sizeof x.t);
  }
  JsonObjectConst acc = doc["acc"].as<JsonObjectConst>();
  if (!acc.isNull()) {
    n.hasAcc = true;
    strlcpy(n.accK, acc["k"] | "neutral", sizeof n.accK);
    n.accUp = acc["up"].isNull() ? -1 : acc["up"].as<int>();
    n.accMed = jf(acc["med"]); n.accDd = jf(acc["dd"]);
    n.accEps = acc["eps"] | -1; n.accN = acc["n"] | 0;
    n.accThin = acc["thin"] | true;
  }
  D = n;
  long age = D.pt && time(nullptr) > 1700000000 ? (long)(time(nullptr) - (time_t)D.pt) : -1;   // -1 = no clock yet / no time sent
  Serial.printf("[desk] ok %u B · BTC %.0f (price age %ld s) · LT %d %s · F&G %.0f · picture %d/100 · heap %u\n", body.length(), D.p, age, D.ltS, D.ltK, D.fg, D.accUp, ESP.getFreeHeap());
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

// ---------------------------------------------------------------- setup / loop
void setup() {
  Serial.begin(115200);
  lcd.init();
  lcd.setRotation(3);   // landscape, the same way up as the factory demo
  lcd.setBrightness(190);
  lv_init();
  lv_disp_draw_buf_init(&drawBuf, buf1, nullptr, 320 * 24);
  static lv_disp_drv_t drv;
  lv_disp_drv_init(&drv);
  drv.hor_res = 320;
  drv.ver_res = 240;
  drv.flush_cb = flushCb;
  drv.draw_buf = &drawBuf;
  lv_disp_drv_register(&drv);
  buildUi();
  showPage(0);
  showStatus(&tx_connecting, C_A);
  lv_timer_handler();
  Serial.printf("[desk] UI built · heap free %u B (largest block %u)\n", ESP.getFreeHeap(), heap_caps_get_largest_free_block(MALLOC_CAP_8BIT));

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

static uint32_t pageMs = 0, secMs = 0, touchStart = 0, wifiRetryMs = 0;
static bool touching = false;
static int holdStage = 0;
void loop() {
  wm.process();
  lv_timer_handler();
  uint32_t now = millis();
  bool wifi = WiFi.status() == WL_CONNECTED;
  if (setupScr && wifi) { lv_obj_del(setupScr); setupScr = nullptr; }
  if (!wifi && !wm.getConfigPortalActive() && wm.getWiFiIsSaved() && now - wifiRetryMs > 30000) { wifiRetryMs = now; WiFi.begin(); }

  // fetch: every REFRESH_MS, or every RETRY_MS while the last one failed
  if (wifi && (!fetchedOnce || now - lastTryMs >= (lastFailed ? RETRY_MS : REFRESH_MS))) {
    fetchedOnce = true;
    lastTryMs = now;
    if (!everOk) { showStatus(&tx_loading, C_A); lv_timer_handler(); }
    if (fetchDesk()) { lastOkMs = millis(); everOk = true; lastFailed = false; fillUi(); showStatus(nullptr, 0); }
    else { lastFailed = true; if (!everOk) showStatus(&tx_net_err, C_R); else showStatus(nullptr, 0); }
    tickAge();
  }
  if (now - secMs >= 1000) { secMs = now; tickClock(); tickAge(); }
  if (now - pageMs >= PAGE_SECS[page] * 1000UL && !touching && !setupScr) { pageMs = now; showPage(page + 1); }

  // touch: tap = next screen · hold 2 s = fetch now · hold 10 s = forget Wi-Fi
  lgfx::touch_point_t tp;
  bool t = lcd.getTouchRaw(&tp, 1) > 0;
  if (t && !touching) { touching = true; touchStart = now; holdStage = 0; }
  if (t && touching) {
    uint32_t held = now - touchStart;
    if (held >= 10000 && holdStage < 2) { holdStage = 2; showStatus(&tx_wifi_setup, C_A); }
    else if (held >= 2000 && holdStage < 1) { holdStage = 1; showStatus(&tx_refreshing, C_A); }
  }
  if (!t && touching) {
    touching = false;
    uint32_t held = now - touchStart;
    if (held >= 10000) { lv_timer_handler(); wm.resetSettings(); delay(300); ESP.restart(); }
    else if (held >= 2000) { fetchedOnce = false; }   // the fetch above runs on the next pass
    else if (held >= 40) { pageMs = now; showPage(page + 1); }
  }
  delay(5);
}
