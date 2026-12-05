// 1단계 · 화면에 HELLO 띄우기
// 보드: ESP32-C3 0.42인치 OLED (72×40 점) · Arduino IDE 보드 종류 "ESP32C3 Dev Module"
// 필요한 도구: U8g2 (라이브러리 관리자에서 설치)
// 화면 연결: SDA=GPIO5, SCL=GPIO6 — 같은 모양 보드의 흔한 값. 글자가 안 나오면 판매 페이지의 핀 번호를 확인한다.
#include <U8g2lib.h>
#include <Wire.h>

U8G2_SSD1306_72X40_ER_F_HW_I2C oled(U8G2_R0, /* reset=*/ U8X8_PIN_NONE, /* clock=*/ 6, /* data=*/ 5);

void setup() {
  oled.begin();
  oled.setFont(u8g2_font_6x10_tr);   // 글자 하나가 가로 6점 → 한 줄에 12글자
  oled.clearBuffer();
  oled.drawStr(0, 10, "HELLO");
  oled.sendBuffer();
}

void loop() {}
