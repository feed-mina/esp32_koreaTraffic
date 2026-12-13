# 버스·지하철 도착 시간 키링 · 프로토타입

> 가지 안내: `main` 에는 폰 쪽과 보드 쪽이 함께 있다. `android-apk` 는 폰 쪽만, `board-firmware` 는 보드 쪽만 담은 보기용 가지다. 두 가지는 서로의 파일을 지운 상태라 `main` 으로 합치지 않는다.

휴대폰 웹에서 출발지·도착지·도착하고 싶은 시각을 넣으면 경로를 비교하고, 고른 경로의 **출발 시각과 첫 탑승 수단**을 키링(ESP32-C3 0.42인치 OLED, 72×40 점)에 세 줄로 띄운다.

```
LEAVE 18:05     ← 이 시각에 나가면 된다
BUS 7016        ← 처음 탈 것
EST IN 12M      ← 추정값 · 출발까지 12분
```

만드는 순서와 그림 설명은 ME 저장소의 「버스·지하철 도착 시간 키링 · 만들기 가이드」에 있다.

## 바로 해 보기 (PC, 부품 없이)

Node.js 20 이상만 있으면 된다. 설치할 패키지는 없다.

```bash
npm start
```

브라우저에서 `http://localhost:8787` 을 연다. 화면 맨 위 가상 키링에 뜬 숫자 6자리를 넣어 연결하고, 경로를 찾아 **키링에 보내기**를 누른다.

키가 없으면 **가상 경로**(직접 만든 가짜 노선)로 동작한다. 실제 경로를 쓰려면 `.env.example` 을 `.env` 로 복사해 `KAKAO_REST_API_KEY` 를 채운다.

## 키가 통하는지 확인

- PC에서 카카오만 점검: `.env` 를 채운 뒤 `npm run smoke -- --kakao`
- 깃허브에서: Actions → **API 키 점검** → Run workflow → 키를 넣어 둔 Environment 이름을 입력하고 `kakao` 선택

키와 응답 원문 대신 통과 여부, 경로 건수 또는 오류 코드가 나온다. 카카오모빌리티 [대중교통 통합 길찾기](https://developers.kakaomobility.com/affiliate/publictransit/multimodal.html)는 별도 제휴 권한이 필요하다. 장소 검색과 경로 검색 결과를 각각 확인한다.

## 보드에 올리기

Arduino IDE · 보드 종류 `ESP32C3 Dev Module` · 라이브러리 `U8g2`.

| 폴더 | 하는 일 | 됐는지 확인 |
|---|---|---|
| `firmware/01_hello` | 화면에 HELLO | 글자가 보인다 |
| `firmware/02_serial_guide` | 직렬 모니터로 보낸 가상 안내를 세 줄로 그림 | `LEAVE 18:05\|BUS 7016\|EST IN 12M` 을 보내면 그대로 뜬다 |
| `firmware/03_wifi_keyring` | 와이파이로 서버에 붙어 웹에서 보낸 안내를 그림 | 보드에 뜬 숫자를 웹에 넣으면 "연결됨", 보내기를 누르면 5초 안에 뜬다 |

3단계는 `secrets.example.h` 를 `secrets.h` 로 복사해 와이파이 이름·비밀번호와 PC 서버 주소를 적는다.
보드용 코드는 이 저장소를 만든 환경에서 컴파일·실기 시험을 하지 못했다. 화면 핀(SDA=GPIO5, SCL=GPIO6)은 같은 모양 보드의 흔한 값이다.

## 실시간 도착 키링 (0.96인치 화면 · 블루투스)

와이파이·핫스폿 없이 쓴다. 폰이 인터넷에서 도착 정보를 받아 블루투스로 키링에 넘기고, 키링은 버스·전철 그림을 정류장 쪽으로 움직여 보여 준다.

```
폰 화면(/live) ──인터넷──▶ 서버(/api/live/*) ──▶ 카카오 · 서울 전철 · 경기 버스
      │
      └──블루투스──▶ 키링(firmware/04_ble_live)
```

**화면 구성** — 아래 메뉴 네 칸: 실시간(가장 빠른 차와 지금 할 일) · 구간(저장한 구간, 출발지 설정 3단계) · 알림(텔레그램) · 키링(연결, 키링 화면 미리보기). 색·간격은 Me 저장소의 「학습 사이트 화면 틀」 디자인 시스템을 따른다. 견본은 Me `01-History/2026-12-13_도착_키링_디자인_레퍼런스/`.

**PC에서 먼저 보기 (부품·키 없이)**

```bash
npm start      # http://localhost:8787/live
```

키가 없으면 가상 정보로 돈다. 「출발지 설정하기」 → 「주소 찾기」 또는 「지금 위치로 찾기」 → 타는 곳 고르기 → 노선·방향 고르기 → 「구간 저장하기」.

**보드에 올리기**

- Arduino IDE · 보드 종류 `ESP32 Dev Module` · 툴 → Partition Scheme → `Huge APP` · 라이브러리 `U8g2`
- `firmware/04_ble_live` 를 올리면 화면에 「폰에서 연결 · KRT-KEYRING」이 뜬다. BOOT 단추로 목록 → 가장 빠른 차 → 시계를 바꾼다.
- 화면이 안 켜지면 코드 위쪽의 화면 줄을 주석 처리된 다른 줄로 바꾼다(보드마다 핀이 다르다).

**인터넷에 올리기 (Cloudflare Workers)**

블루투스 연결은 https 주소에서만 된다(PC의 localhost 는 예외).

```bash
npx wrangler login
npx wrangler secret put KAKAO_REST_API_KEY
npx wrangler secret put REAL_TIME_STATION_ARRIVAL
npx wrangler secret put GYEONGGI_ARR_INFO_BY
npx wrangler secret put LIVE_PASSCODE        # 내 주소를 남이 쓰지 못하게 하는 암호
npx wrangler deploy
```

키는 명령이 물어볼 때 붙여 넣는다. 파일·코드·채팅에 적지 않는다. 올린 주소를 안드로이드 크롬에서 열고 「블루투스로 연결」 → `KRT-KEYRING`.

| 이름 | 어디서 받나 | 없으면 |
|---|---|---|
| `KAKAO_REST_API_KEY` | 카카오 개발자 사이트 (로컬 API) | 주소→좌표, 근처 전철역이 가상 값 |
| `REAL_TIME_STATION_ARRIVAL` | 서울 열린데이터광장 · 지하철 실시간 도착정보 | 전철 도착이 가상 값 |
| `GYEONGGI_ARR_INFO_BY` | 공공데이터포털 · 경기도 버스도착정보 조회, 정류소 조회 | 버스 도착·근처 정류장이 가상 값 |
| `LIVE_PASSCODE` | 내가 정한다 | 주소를 아는 누구나 내 키 한도를 쓴다 |

**되는 것과 안 되는 것**

- 전철은 수도권 실시간 도착 정보, 버스는 경기도 정류장만 된다. 서울 시내버스는 아직 없다.
- 그림 위치는 「몇 정류장 전」을 4칸으로 나눠 그린 것이다. 차량의 실제 지도 위치가 아니다.
- 안드로이드·PC 크롬에서만 블루투스가 된다. 아이폰 사파리·크롬은 안 된다.
- 폰 화면이 꺼지거나 창을 닫으면 보내기가 멈춘다. 키링은 2분 동안 새 정보가 없으면 화면을 비운다.
- 주소 찾기 창은 카카오(다음) 우편번호 서비스를 폰에서 바로 부른다. 고른 주소 한 줄만 서버로 가서 좌표가 된다. 서버는 저장하지 않는다.

**확인하지 못한 것**

- `firmware/04_ble_live` 는 컴파일·실기 시험을 하지 못했다. 화면 핀(SCL=GPIO4, SDA=GPIO5)과 BOOT 단추(GPIO0)는 같은 모양 보드의 흔한 값이다.
- 경기 버스 응답의 항목 이름(`routeName`, `predictTime1`, `locationNo1`, `remainSeatCnt1`, `stationId`, `stationName`, `mobileNo`, `distance`)은 공식 문서로 확인하지 못했다. 실제 키로 한 번 불러 보고 다르면 `shared/live.js` 의 `normalizeGbus`, `server/live-api.mjs` 의 정류장 부분을 고친다.
- 실제 키를 넣은 호출, Cloudflare 배포, 실제 폰의 블루투스 연결은 해 보지 못했다. 가상 정보와 가짜 응답으로만 테스트했다(`npm test`).

## 화면을 꺼도 쓰기 (안드로이드 앱 · 스스로 초 세기 · 텔레그램 알림)

웹 화면은 폰 화면이 켜져 있을 때만 키링에 보낸다. 세 가지로 보완한다.

**1. 안드로이드 앱 (Capacitor)** — 같은 화면을 앱으로 감싸고, 블루투스와 「알림 유지」만 앱 부품으로 바꾼다. Node.js 22 이상, Android Studio 2025.2.1 이상.

```bash
npm install
KRT_API_URL=https://내주소.workers.dev npm run app:build   # 화면 묶기 + 창구 주소 넣기(열쇠는 안 들어간다)
npx cap add android
npm run app:setup        # 알림 유지에 필요한 권한·등록·작은 그림을 android/ 에 넣는다
npx cap sync android
npx cap open android     # Android Studio 에서 APK 만들기 → 폰에 설치
```

화면을 고친 뒤에는 `KRT_API_URL=… npm run app:sync` 후 APK 를 다시 만든다. `android/` 폴더는 깃허브에 올리지 않는다(위 명령으로 다시 만든다).

**2. 키링이 스스로 초 세기** — 폰이 남은 초를 같이 보내고(`T|걷는 분|초|초|초`), 키링이 소식이 없는 동안에도 남은 시간과 한마디를 스스로 줄여 그린다. 폰 소식이 5분 끊기면 화면을 비운다. `firmware/04_ble_live` 를 다시 올려야 한다. 차 그림의 위치는 폰 소식이 와야 바뀐다.

**3. '지금 출발' 텔레그램 알림** — Cloudflare 가 1분마다 도착 정보를 보고, 걸어갈 시간에 맞는 차가 오면 한 번 보낸다. 폰 화면·앱이 꺼져 있어도 온다.

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN   # 텔레그램 @BotFather 에서 받은 봇 열쇠
npx wrangler secret put TELEGRAM_CHAT_ID     # 내 대화방 번호(숫자)
npx wrangler deploy                          # 알림 계획을 둘 작은 저장소(KV)가 자동으로 만들어진다
```

- `/live` 맨 아래 「나갈 시간 알림」에서 지금 구간, 요일, 시간대를 정해 켠다. 「시험 보내기」로 확인한다.
- 켜지는 조건: 암호(`LIVE_PASSCODE`) + 텔레그램 값 두 개 + 저장소. 암호 없이 열린 주소에서는 남이 알림을 바꿀 수 있어 켜지지 않는다.
- 구간 4개, 한 구간에 120분까지. 60분짜리 하나면 하루 60번 도착 정보를 받는다(서울 전철 키의 하루 한도 안).
- 저장소에 남는 것: 타는 곳 이름·번호, 노선, 걷는 시간, 요일·시간대, 「방금 보냈음」 표시. 주소·좌표는 없다.
- 실제 키가 없는 수단(가상 정보)으로는 알리지 않는다.

**확인하지 못한 것**

- APK 만들기, 실제 폰에서의 블루투스 부품·알림, 앱 안의 「지금 위치로」와 주소 찾기 창.
- 화면을 끈 뒤 앱 속 5초 시계가 얼마나 느려지는지. 느려져도 2번이 화면을 이어 준다.
- 스스로 초 세기를 넣은 보드 코드의 컴파일·실기.
- 실제 텔레그램 보내기, Cloudflare 의 1분 실행과 저장소 자동 만들기(wrangler 4.45 이상의 베타 기능). 안 만들어지면 `npx wrangler kv namespace create ALERTS` 로 만들고 나온 id 를 `wrangler.toml` 에 더한다.

## 구성

```
web/app.html        휴대폰 화면 + 가상 키링
web/live.html       실시간 도착 화면 + 블루투스 보내기
shared/live.js      도착 정보 정리 · 키링에 보낼 글 만들기
server/live-api.mjs 실시간 도착 API (PC 서버와 Cloudflare 가 같이 씀)
worker/index.mjs    Cloudflare Workers 용 입구
server/alert.mjs    '지금 출발' 텔레그램 알림(1분마다 살피기)
app/native.js       안드로이드 앱에서만 쓰는 블루투스·알림 유지
shared/core.js      시간 계산 · 가상 경로 · 키링 연결(웹과 서버가 같이 씀)
server/index.mjs    웹과 API를 내는 서버
server/kakao.mjs    카카오맵 호출
scripts/smoke.mjs   키 점검
firmware/           보드용 코드 4단계
test/               계산·연결 테스트 (npm test)
```

## 지키는 것

- 키는 서버(`.env`, 깃허브 Secrets)에만 둔다. 화면·보드·깃허브 코드에 적지 않는다.
- 주소·좌표·공급사 응답은 로그와 파일에 남기지 않는다. 안내는 메모리에만 있고 끝내면 지운다.
- 키링에는 출발 시각·첫 수단·만료 시각만 보낸다. 주소와 좌표는 보내지 않는다.
- 모르는 숫자, 5분이 지난 숫자로는 연결되지 않는다.

## 아직 안 한 것

- 시간표 기준 역산
- 서울 시내버스, 아이폰 앱
- 받기·보내기를 통째로 안드로이드 쪽에서 하기(화면을 끄면 아예 끊기는 폰일 때)
- 배터리와 케이스
