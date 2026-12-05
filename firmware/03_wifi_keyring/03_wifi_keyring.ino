// 3단계 · 와이파이로 서버에 붙어, 휴대폰 웹에서 보낸 안내를 그린다
// 순서: 와이파이 연결 → 서버에 인사(숫자 6자리 받음) → 화면에 숫자 표시 → 5초마다 안내 묻기 → 세 줄 그리기
// 안내·토큰은 메모리에만 둔다. 보드를 껐다 켜면 지난 안내는 사라지고 숫자를 새로 받는다.
// 프로토타입은 집 와이파이 + PC 서버(http)로 시험한다. 밖에서 쓰려면 서버를 인터넷에 올리고 https 로 바꾼다.
#include <U8g2lib.h>
#include <Wire.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include "secrets.h"

U8G2_SSD1306_72X40_ER_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, 6, 5);

String token = "", code = "";
String guideId = "", guideMode = "", guideFirst = "";
long leaveAt = 0, expAt = 0;      // 초 단위 시각(서버 기준)
long clockOffset = 0;             // 서버 시각 − 보드가 켜진 뒤 흐른 초
bool hadGuide = false;
unsigned long lastPoll = 0, lastDraw = 0;
int fails = 0;

void show(const String &a, const String &b = "", const String &c = "") {
  oled.clearBuffer();
  oled.drawStr(0, 10, a.c_str());
  oled.drawStr(0, 23, b.c_str());
  oled.drawStr(0, 36, c.c_str());
  oled.sendBuffer();
}

// "이름=값" 줄에서 값을 꺼낸다.
String field(const String &body, const String &name) {
  String key = name + "=";
  int from = 0;
  while (from < (int)body.length()) {
    int nl = body.indexOf('\n', from);
    if (nl < 0) nl = body.length();
    if (body.startsWith(key, from)) return body.substring(from + key.length(), nl);
    from = nl + 1;
  }
  return "";
}

long nowSec() { return clockOffset + (long)(millis() / 1000); }

void clearGuide() { guideId = ""; guideFirst = ""; leaveAt = 0; expAt = 0; }

bool hello() {
  HTTPClient http;
  http.setTimeout(5000);
  if (!http.begin(String(SERVER_URL) + "/api/device/hello?fmt=txt")) return false;
  int status = http.POST("");
  String body = status == 200 ? http.getString() : "";
  http.end();
  if (status != 200) return false;
  token = field(body, "token");
  code = field(body, "code");
  hadGuide = false;
  clearGuide();
  return token.length() > 0;
}

// 돌려주는 값: 1 정상, 0 통신 실패, -1 서버가 이 키링을 모름(연결 해제됨)
int poll() {
  HTTPClient http;
  http.setTimeout(5000);
  if (!http.begin(String(SERVER_URL) + "/api/device/guide?fmt=txt")) return 0;
  http.addHeader("Authorization", "Bearer " + token);
  int status = http.GET();
  String body = status == 200 ? http.getString() : "";
  http.end();
  if (status == 401) return -1;
  if (status != 200) return 0;

  long serverNow = field(body, "now").toInt();
  if (serverNow > 0) clockOffset = serverNow - (long)(millis() / 1000);
  bool paired = field(body, "paired") == "1";
  String id = field(body, "id");
  if (!paired) { clearGuide(); show("PAIR CODE", code); return 1; }
  if (id.length() == 0) {
    clearGuide();
    if (hadGuide) show("CHECK WEB"); else show("READY", "SEND FROM", "WEB");
    return 1;
  }
  guideId = id;
  guideMode = field(body, "mode");
  guideFirst = field(body, "first").substring(0, 12);
  leaveAt = field(body, "leave").toInt();
  expAt = field(body, "exp").toInt();
  hadGuide = true;
  return 1;
}

void drawGuide() {
  if (guideId.length() == 0) return;
  long now = nowSec();
  if (expAt > 0 && now > expAt) { clearGuide(); show("CHECK WEB"); return; }   // 목표 시각이 지나면 지운다
  // 한국 시각(UTC+9)으로 시:분
  long t = leaveAt + 9 * 3600;
  char line1[13];
  snprintf(line1, sizeof(line1), "LEAVE %02ld:%02ld", (t % 86400) / 3600, (t % 3600) / 60);
  long left = (leaveAt - now + 59) / 60;
  String line3 = guideMode;
  if (left <= 0) line3 += " GO NOW";
  else if (left <= 999) line3 += " IN " + String(left) + "M";
  show(line1, guideFirst, line3);
}

void setup() {
  oled.begin();
  oled.setFont(u8g2_font_6x10_tr);
  show("WIFI...");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    if (millis() - lastDraw > 1000) { lastDraw = millis(); clearGuide(); show("OFFLINE", "NO WIFI"); }
    delay(200);
    return;
  }
  if (millis() - lastPoll > 5000 || lastPoll == 0) {
    lastPoll = millis();
    if (token.length() == 0) {
      if (!hello()) { show("OFFLINE", "NO SERVER"); return; }
    }
    int r = poll();
    if (r == -1) { token = ""; lastPoll = 0; return; }        // 새 숫자를 받는다
    if (r == 0) { if (++fails >= 3) { clearGuide(); show("OFFLINE", "NO SERVER"); } }
    else fails = 0;
  }
  if (millis() - lastDraw > 1000) { lastDraw = millis(); drawGuide(); }
}
