// 2단계 · 와이파이 없이 가상 안내를 화면에 그려 보기
// Arduino IDE의 직렬 모니터(115200)에 아래처럼 한 줄을 보내면 세 줄로 그린다. 구분은 세로줄(|).
//   LEAVE 18:05|BUS 7016|EST IN 12M
// "CLEAR" 를 보내면 지우고 CHECK WEB 을 띄운다.
#include <U8g2lib.h>
#include <Wire.h>

U8G2_SSD1306_72X40_ER_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, 6, 5);

void show(const String &a, const String &b = "", const String &c = "") {
  oled.clearBuffer();
  oled.drawStr(0, 10, a.c_str());
  oled.drawStr(0, 23, b.c_str());
  oled.drawStr(0, 36, c.c_str());
  oled.sendBuffer();
}

void setup() {
  Serial.begin(115200);
  oled.begin();
  oled.setFont(u8g2_font_6x10_tr);
  show("READY", "SEND FROM", "SERIAL");
}

void loop() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.length() == 0) return;
  if (line == "CLEAR") { show("CHECK WEB"); return; }
  int p1 = line.indexOf('|');
  int p2 = p1 < 0 ? -1 : line.indexOf('|', p1 + 1);
  String a = p1 < 0 ? line : line.substring(0, p1);
  String b = p1 < 0 ? "" : (p2 < 0 ? line.substring(p1 + 1) : line.substring(p1 + 1, p2));
  String c = p2 < 0 ? "" : line.substring(p2 + 1);
  show(a.substring(0, 12), b.substring(0, 12), c.substring(0, 12));
}
