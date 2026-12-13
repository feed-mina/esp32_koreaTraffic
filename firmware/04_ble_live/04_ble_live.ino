// 4단계 · 블루투스로 휴대폰 웹(/live)에서 실시간 도착 정보를 받아 그린다
// 보드: 0.96인치 화면(128×64 점)이 붙은 ESP32 보드. 와이파이와 핫스폿을 쓰지 않는다.
// 순서: 블루투스 이름 "KRT-KEYRING" 으로 기다림 → 폰이 연결해 글을 보냄 → 목록 화면에 차가 다가오는 모습을 그림
// BOOT 버튼: 목록 → 가장 빨리 오는 차 → 시계 순서로 화면을 바꾼다.
// 받은 정보는 메모리에만 둔다. 보드를 껐다 켜면 사라지고, 폰이 다시 보내면 다시 뜬다.
//
// Arduino IDE · 보드 종류 "ESP32 Dev Module" · 툴 → Partition Scheme → "Huge APP (3MB No OTA/1MB SPIFFS)"
// 라이브러리: U8g2 (블루투스는 보드 종류에 들어 있어 따로 설치하지 않는다)
#include <U8g2lib.h>
#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>

// 화면 핀: 시계선(SCL)=GPIO4, 데이터선(SDA)=GPIO5. 같은 모양 보드의 흔한 값이다.
// 화면이 까맣게 그대로면 아래 줄을 지우고 그 아래 주석 줄을 쓴다(SDA=4, SCL=15, RESET=16 인 보드).
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, 4, 5);
// U8G2_SSD1306_128X64_NONAME_F_SW_I2C oled(U8G2_R0, 15, 4, 16);

const int BUTTON = 0;   // 보드의 BOOT 버튼
#define KOREAN u8g2_font_unifont_t_korean2
// 폰과 주고받는 통로 이름(웹 화면의 값과 같아야 한다)
#define SERVICE_ID "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define WRITE_ID   "6e400002-b5a3-f393-e0a9-e50e24dcca9e"

// 12×8 점 그림
const unsigned char BUS_BITS[] PROGMEM = {0xfe, 0x07, 0x01, 0x08, 0x6d, 0x0b, 0x6d, 0x0b, 0x01, 0x08, 0xff, 0x0f, 0x06, 0x06, 0x06, 0x06};
const unsigned char TRAIN_BITS[] PROGMEM = {0xfc, 0x03, 0x02, 0x04, 0x9d, 0x0b, 0x9d, 0x0b, 0x01, 0x08, 0xff, 0x0f, 0x9a, 0x05, 0x03, 0x0c};

struct Row {
  String name, eta, status, extra, msg;
  char kind;      // 'B' 버스, 'T' 전철
  int pos;        // 폰이 알려 준 위치 0~100 (100 = 내 정류장)
  float shown;    // 화면에 그리고 있는 위치. pos 를 천천히 따라간다
  long sec;       // 폰이 알려 준 남은 초. 모르면 -1. 폰 소식이 뜸해도 이 값에서 스스로 줄여 그린다
};
Row rows[3];
int rowCount = 0;
String title = "", rightText = "";
int walkMin = 0;            // 타는 곳까지 걷는 분. 한마디를 다시 고를 때 쓴다

SemaphoreHandle_t lock;     // 블루투스가 글을 넣는 동안 화면 쪽이 읽지 않게 막는 자물쇠
String inbox = "";          // 받는 중인 글
bool linked = false;
bool everGot = false;
unsigned long lastFrame = 0;
long clockOffset = 0;       // 폰 시각(초) − 보드가 켜진 뒤 흐른 초
bool clockSet = false;
int screen = 0;             // 0 목록 · 1 가장 빨리 오는 차 · 2 시계

// "가|나|다" 에서 n번째 칸을 꺼낸다(0부터).
String part(const String &line, int n) {
  int from = 0;
  for (int i = 0; i < n; i++) {
    int bar = line.indexOf('|', from);
    if (bar < 0) return "";
    from = bar + 1;
  }
  int end = line.indexOf('|', from);
  return end < 0 ? line.substring(from) : line.substring(from, end);
}

// 폰이 보낸 글 한 묶음을 화면 정보로 바꾼다.
//   S|왼쪽 제목|오른쪽 글    N|지금 시각(초)    R|이름|남은 시간|B 또는 T|위치|상태|덧붙임|한마디
void applyFrame(const String &text) {
  Row next[3];
  long secs[3] = {-1, -1, -1};
  int count = 0;
  int from = 0;
  while (from < (int)text.length()) {
    int nl = text.indexOf('\n', from);
    if (nl < 0) nl = text.length();
    String line = text.substring(from, nl);
    from = nl + 1;
    String type = part(line, 0);
    if (type == "S") { title = part(line, 1); rightText = part(line, 2); }
    else if (type == "N") {
      long now = part(line, 1).toInt();
      if (now > 0) { clockOffset = now - (long)(millis() / 1000); clockSet = true; }
    } else if (type == "T") {              // T|걷는 분|첫 줄 남은 초|둘째 줄|셋째 줄
      walkMin = constrain((int)part(line, 1).toInt(), 0, 60);
      for (int i = 0; i < 3; i++) { String v = part(line, 2 + i); secs[i] = v.length() ? v.toInt() : -1; }
    } else if (type == "R" && count < 3) {
      Row &r = next[count];
      r.name = part(line, 1);
      r.eta = part(line, 2);
      r.kind = part(line, 3) == "B" ? 'B' : 'T';
      r.pos = constrain((int)part(line, 4).toInt(), 0, 100);
      r.status = part(line, 5);
      r.extra = part(line, 6);
      r.msg = part(line, 7);
      // 같은 차가 이어서 오면 그리던 자리에서 이어 움직이고, 새 차는 왼쪽에서 들어온다.
      r.shown = (count < rowCount && rows[count].name == r.name) ? rows[count].shown : max(0, r.pos - 30);
      count++;
    }
  }
  for (int i = 0; i < count; i++) { next[i].sec = secs[i]; rows[i] = next[i]; }
  rowCount = count;
  everGot = true;
  lastFrame = millis();
}

// 폰 소식이 뜸해도(화면이 꺼져 느려졌을 때) 마지막으로 받은 남은 초에서 스스로 줄여 글을 다시 만든다.
// 폰 쪽 shared/live.js 의 retime 과 같은 규칙이다. 차 위치(몇 정류장 전)는 폰 소식이 와야 바뀐다.
void retime() {
  long gone = (long)((millis() - lastFrame) / 1000);
  for (int i = 0; i < rowCount; i++) {
    if (rows[i].sec < 0) continue;
    long left = rows[i].sec - gone;
    if (left <= 30) {
      rows[i].eta = "곧";
      if (i == 0) { rows[i].status = "곧 도착"; rows[i].msg = walkMin > 1 ? "다음 차 타요" : "지금 타요"; }
    } else {
      long minutes = (left + 59) / 60;
      long spare = minutes - walkMin;
      rows[i].eta = String(minutes) + "분";
      if (i == 0) rows[i].msg = spare < 0 ? "다음 차 타요" : spare <= 1 ? "지금 나가요" : spare <= 4 ? "슬슬 준비해요" : "여유 있어요";
    }
  }
}

// 받는 글에서 다 온 묶음(끝이 점 한 줄)을 꺼낸다. 여러 묶음이 쌓였으면 마지막 것만 쓴다.
void takeFrames() {
  String got = "";
  xSemaphoreTake(lock, portMAX_DELAY);
  int end = inbox.lastIndexOf("\n.\n");
  if (end >= 0) {
    got = inbox.substring(0, end);
    inbox = inbox.substring(end + 3);
    int prev = got.lastIndexOf("\n.\n");
    if (prev >= 0) got = got.substring(prev + 3);
  }
  xSemaphoreGive(lock);
  if (got.length() > 0) applyFrame(got);
}

class LinkWatch : public BLEServerCallbacks {
  void onConnect(BLEServer *server) { linked = true; }
  void onDisconnect(BLEServer *server) {
    linked = false;
    BLEDevice::startAdvertising();   // 끊기면 다시 찾을 수 있게 이름을 알린다
  }
};

class Inbox : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) {
    auto v = c->getValue();
    xSemaphoreTake(lock, portMAX_DELAY);
    for (size_t i = 0; i < v.length(); i++) inbox += (char)v[i];
    if (inbox.length() > 1500) inbox = "";   // 끝 표시 없이 너무 길어지면 버린다
    xSemaphoreGive(lock);
  }
};

// 글을 오른쪽 끝에 맞춰 그린다.
void drawRight(int rightX, int y, const String &s) {
  oled.drawUTF8(rightX - oled.getUTF8Width(s.c_str()), y, s.c_str());
}

// 점선 선로 + 정류장 표시 + 움직이는 차. y 는 선로의 높이.
void drawTrack(int x0, int x1, int y, float pos, char kind) {
  for (int x = x0; x <= x1; x += 3) oled.drawPixel(x, y);
  oled.drawVLine(x1, y - 8, 9);            // 정류장 기둥
  oled.drawHLine(x1 - 4, y - 8, 5);        // 정류장 표지
  int ix = x0 + (int)((x1 - 6 - 12 - x0) * pos / 100.0);
  oled.setDrawColor(0);
  oled.drawBox(ix - 1, y - 9, 14, 10);     // 차 뒤의 점선을 지운다
  oled.setDrawColor(1);
  oled.drawXBMP(ix, y - 8, 12, 8, kind == 'B' ? BUS_BITS : TRAIN_BITS);
}

void drawList() {
  oled.setFont(KOREAN);
  oled.drawUTF8(0, 13, title.c_str());
  drawRight(128, 13, rightText);
  for (int x = 0; x < 128; x += 2) oled.drawPixel(x, 15);
  for (int i = 0; i < rowCount; i++) {
    int y = 31 + 16 * i;
    oled.drawUTF8(0, y, rows[i].name.c_str());
    drawTrack(60, 94, y - 2, rows[i].shown, rows[i].kind);
    drawRight(128, y, rows[i].eta);
  }
  if (rowCount == 0) oled.drawUTF8(0, 40, "오는 차 없음");
}

bool plainAscii(const String &s) {
  for (size_t i = 0; i < s.length(); i++) if ((unsigned char)s[i] >= 0x80) return false;
  return true;
}

void drawDetail() {
  if (rowCount == 0) { drawList(); return; }
  Row &r = rows[0];
  if (plainAscii(r.name)) { oled.setFont(u8g2_font_logisoso16_tr); oled.drawStr(0, 17, r.name.c_str()); }
  else { oled.setFont(KOREAN); oled.drawUTF8(0, 14, r.name.c_str()); }
  oled.setFont(KOREAN);
  drawRight(128, 14, r.eta);
  if (r.status.length() > 0) {             // 테두리 안에 "4정류장 전"
    int w = oled.getUTF8Width(r.status.c_str());
    oled.drawRFrame(0, 19, w + 6, 17, 2);
    oled.drawUTF8(3, 33, r.status.c_str());
  }
  drawRight(128, 33, r.extra);
  drawTrack(0, 124, 47, r.shown, r.kind);
  oled.drawUTF8(0, 63, r.msg.c_str());
}

void drawClock() {
  if (!clockSet) { oled.setFont(KOREAN); oled.drawUTF8(0, 38, "시각 모름"); return; }
  long t = clockOffset + (long)(millis() / 1000) + 9 * 3600;   // 한국 시각
  long day = ((t % 86400) + 86400) % 86400;                       // 음수가 되지 않게
  char buf[12];
  snprintf(buf, sizeof(buf), "%02d:%02d", (int)(day / 3600), (int)(day % 3600 / 60));
  oled.setFont(u8g2_font_logisoso32_tn);
  oled.drawStr(12, 48, buf);
}

void drawWaiting() {
  oled.setFont(KOREAN);
  if (linked) { oled.drawUTF8(0, 28, "연결됨"); oled.drawUTF8(0, 48, "정보 기다리는 중"); }
  else { oled.drawUTF8(0, 22, "폰에서 연결"); oled.setFont(u8g2_font_6x10_tr); oled.drawStr(0, 42, "KRT-KEYRING"); }
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  lock = xSemaphoreCreateMutex();
  oled.begin();
  oled.clearBuffer();
  drawWaiting();
  oled.sendBuffer();

  BLEDevice::init("KRT-KEYRING");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new LinkWatch());
  BLEService *service = server->createService(SERVICE_ID);
  BLECharacteristic *rx = service->createCharacteristic(WRITE_ID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rx->setCallbacks(new Inbox());
  service->start();
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_ID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {        // 버튼을 누르면 다음 화면
    screen = (screen + 1) % 3;
    while (digitalRead(BUTTON) == LOW) delay(10);
    delay(50);
  }
  takeFrames();
  for (int i = 0; i < rowCount; i++) rows[i].shown += (rows[i].pos - rows[i].shown) * 0.12;   // 차가 미끄러지듯 움직인다

  // 2분 넘게 새 정보가 없으면 지난 정보를 지운다(틀린 시간을 계속 보여 주지 않기 위해).
  // 스스로 초를 세므로 폰 소식이 5분까지 끊겨도 그린다. 그보다 길면 낡은 정보라 비운다.
  bool fresh = everGot && millis() - lastFrame < 300000UL;
  if (fresh) retime();
  oled.clearBuffer();
  if (screen == 2) drawClock();
  else if (!fresh) drawWaiting();
  else if (screen == 1) drawDetail();
  else drawList();
  oled.sendBuffer();
  delay(40);
}
