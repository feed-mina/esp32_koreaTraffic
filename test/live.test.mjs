import assert from 'node:assert/strict';
import test from 'node:test';
import '../shared/live.js';
import { liveApi } from '../server/live-api.mjs';

const L = globalThis.TransitLive;
const u = (s) => new URL('http://x' + s);

test('전철 응답을 공통 줄로 바꾼다: 몇 역 전인지, 방향 묶음, 떠난 차', () => {
  const rows = L.normalizeSubway({ realtimeArrivalList: [
    { subwayId: '1002', updnLine: '내선', trainLineNm: '성수행 - 역삼방면', bstatnNm: '성수', barvlDt: '0', arvlMsg2: '전역 도착', arvlMsg3: '교대', arvlCd: '5' },
    { subwayId: '1002', updnLine: '외선', trainLineNm: '신도림행 - 교대방면', bstatnNm: '신도림', barvlDt: '185', arvlMsg2: '3분 5초 후', arvlMsg3: '역삼', arvlCd: '99' },
    { subwayId: '1002', updnLine: '내선', trainLineNm: '성수행 - 역삼방면', bstatnNm: '성수', barvlDt: '0', arvlMsg2: '[4]번째 전역 (사당)', arvlMsg3: '사당', arvlCd: '99' },
    { subwayId: '1002', updnLine: '내선', trainLineNm: '성수행 - 역삼방면', bstatnNm: '성수', barvlDt: '0', arvlMsg2: '강남 출발', arvlMsg3: '강남', arvlCd: '2' },
  ] });
  assert.deepEqual(rows.map((r) => [r.name, r.key, r.away]), [
    ['성수행', '2호선|내선', 1], ['신도림행', '2호선|외선', 2], ['성수행', '2호선|내선', 4], ['성수행', '2호선|내선', -1],
  ]);
  assert.equal(rows[1].etaSec, 185);
  assert.equal(rows[0].toward, '역삼방면');
  assert.deepEqual(L.normalizeSubway({ status: 500, code: 'ERROR-338' }), []);
});

test('경기 버스 응답을 공통 줄로 바꾼다: 남은 정류장, 빈자리, 한 건만 올 때', () => {
  const one = { routeName: '7770', routeDestName: '사당역', predictTime1: 11, locationNo1: 4, remainSeatCnt1: 11 };
  const rows = L.normalizeGbus({ response: { msgBody: { busArrivalList: [one, { routeName: '88', predictTime1: 5, locationNo1: 2, remainSeatCnt1: -1 }, { routeName: 'M5107', predictTime1: '', locationNo1: '' }] } } });
  assert.deepEqual(rows.map((r) => [r.name, r.etaSec, r.away, Number.isNaN(r.seats) ? null : r.seats]), [['7770', 660, 4, 11], ['88', 300, 2, null]]);
  assert.equal(L.normalizeGbus({ response: { msgBody: { busArrivalList: one } } }).length, 1);
  assert.deepEqual(L.normalizeGbus({ response: { msgHeader: { resultCode: 4 } } }), []);
});

test('키링에 그릴 줄: 빠른 순서, 고른 방향만, 걷는 시간에 맞춘 한마디, 화면 칸 수', () => {
  const raw = [
    { kind: 'B', key: 'M5107', name: 'M5107', etaSec: 840, away: 6, seats: 23 },
    { kind: 'B', key: '7770', name: '7770', etaSec: 420, away: 4, seats: 11 },
    { kind: 'B', key: '88', name: '88', etaSec: 20, away: 0, seats: null },
  ];
  const rows = L.present(raw, { walk: 5 });
  assert.deepEqual(rows.map((r) => [r.name, r.eta, r.pos]), [['88', '곧', 100], ['7770', '7분', 0], ['M5107', '14분', 0]]);
  assert.equal(rows[1].status, '4정류장 전');
  assert.equal(rows[1].extra, '11석');
  assert.equal(rows[1].msg, '슬슬 준비해요');
  assert.equal(L.present(raw, { walk: 5, keys: ['7770'] }).length, 1);
  const near = L.present([{ kind: 'T', key: 'a', name: '서울대입구행', line: '2호선', etaSec: 130, away: 1 }], { walk: 0 })[0];
  assert.equal(near.pos, 75);
  assert.equal(near.extra, '2호선');
  assert.ok(L.cols(near.name) <= 7 && L.cols(near.status) <= 10 && L.cols(near.msg) <= 14);
  assert.equal(L.present([{ kind: 'T', key: 'a', name: '성수행', etaSec: null, away: -1 }])[0].msg, '출발했어요');
});

test('보낼 글을 만들고 20바이트씩 잘라도 키링 규칙으로 그대로 읽힌다', () => {
  const rows = L.present(L.mockRows('gbus', 1_000_000), { walk: 5 });
  const frame = L.encodeFrame({ title: '집 앞 정류장|\n', right: '도보5분', rows, nowSec: 1797119000.7 });
  assert.ok(frame.endsWith('\n.\n'));
  assert.equal(frame.split('\n')[0], 'S|집 앞 정|도보5분');
  const parts = L.chunks(frame);
  assert.ok(parts.every((p) => p.length <= 20));
  const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (joined.set(p, at), at + p.length), 0);
  const back = L.decodeFrame(new TextDecoder().decode(joined));
  assert.equal(back.nowSec, 1797119000);
  assert.deepEqual(back.rows.map((r) => [r.name, r.eta, r.pos]), rows.map((r) => [r.name, r.eta, r.pos]));
  assert.equal(back.rows[0].msg, rows[0].msg);
  assert.equal(back.rows[1].status, '');
  assert.ok(new TextEncoder().encode(frame).length < 400);
});

test('역 이름과 걷는 시간', () => {
  assert.equal(L.stationName('강남역 2호선'), '강남');
  assert.equal(L.stationName('서울역 1호선'), '서울');
  assert.equal(L.stationName('역삼역 2호선'), '역삼');
  assert.equal(L.walkMin(330), 5);
});

test('API: 키가 없으면 가상 정보, 암호가 있으면 암호 없이는 막힌다, 잘못된 입력은 거절', async () => {
  const now = 1_000_000;
  assert.equal((await liveApi(u('/api/live/arrivals?type=subway&station=강남'), {}, now)).body.mode, 'mock');
  assert.equal((await liveApi(u('/api/live/arrivals?type=gbus&stop=200000078'), {}, now)).body.rows.length, 3);
  assert.equal((await liveApi(u('/api/live/arrivals?type=subway&station=%3Cscript%3E'), {}, now)).status, 400);
  assert.equal((await liveApi(u('/api/live/arrivals?type=gbus&stop=1%202'), {}, now)).status, 400);
  assert.equal((await liveApi(u('/api/live/nearby?lon=0&lat=0'), {}, now)).status, 400);
  assert.equal((await liveApi(u('/api/live/nearby?lon=127&lat=37.5'), { LIVE_PASSCODE: 'p' }, now, '')).status, 401);
  assert.equal((await liveApi(u('/api/live/nearby?lon=127&lat=37.5'), { LIVE_PASSCODE: 'p' }, now, 'p')).status, 200);
  assert.equal((await liveApi(u('/api/live/health'), { LIVE_PASSCODE: 'p' }, now)).body.locked, true);
});

test('API: 실제 키가 있으면 공급사 주소를 부르고 응답을 줄로 바꾼다', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opt) => {
    calls.push([String(url), opt.headers]);
    const s = String(url);
    if (s.includes('category.json')) return Response.json({ documents: [{ place_name: '강남역 2호선', distance: '330' }, { place_name: '강남역 신분당선', distance: '360' }, { place_name: '역삼역 2호선', distance: '900' }] });
    if (s.includes('address.json')) return Response.json({ documents: [{ address_name: '서울 강남구', x: '127.0276', y: '37.4979' }] });
    if (s.includes('getBusStationAroundListv2')) return Response.json({ response: { msgBody: { busStationAroundList: [{ stationId: 200000078, stationName: '가상 정류장', mobileNo: ' 01234', distance: 120 }] } } });
    if (s.includes('getBusArrivalListv2')) return Response.json({ response: { msgBody: { busArrivalList: [{ routeName: '7770', predictTime1: 11, locationNo1: 4, remainSeatCnt1: 11 }] } } });
    if (s.includes('realtimeStationArrival')) return Response.json({ realtimeArrivalList: [{ subwayId: '1002', updnLine: '내선', trainLineNm: '성수행 - 역삼방면', bstatnNm: '성수', barvlDt: '120', arvlMsg2: '2분 후', arvlCd: '99' }] });
    return new Response('<xml/>', { status: 200 });
  });
  const env = { KAKAO_REST_API_KEY: 'k', REAL_TIME_STATION_ARRIVAL: 's key', GYEONGGI_ARR_INFO_BY: 'g' };
  const geo = await liveApi(u('/api/live/geocode?q=서울 강남구 테헤란로 1'), env, 0);
  assert.deepEqual([geo.body.place.lon, geo.body.place.lat], [127.0276, 37.4979]);
  const near = await liveApi(u('/api/live/nearby?lon=127.0276&lat=37.4979'), env, 0);
  assert.deepEqual(near.body.subway.map((s) => [s.station, s.lines.length, s.walk]), [['강남', 2, 5], ['역삼', 1, 13]]);
  assert.deepEqual(near.body.bus.map((s) => [s.id, s.no]), [['200000078', '01234']]);
  const sub = await liveApi(u('/api/live/arrivals?type=subway&station=강남'), env, 0);
  assert.equal(sub.body.rows[0].name, '성수행');
  const bus = await liveApi(u('/api/live/arrivals?type=gbus&stop=200000078'), env, 0);
  assert.equal(bus.body.rows[0].seats, 11);
  assert.ok(calls.some(([url, h]) => url.startsWith('https://dapi.kakao.com/') && h.Authorization === 'KakaoAK k'));
  assert.ok(calls.some(([url]) => url.startsWith('http://swopenapi.seoul.go.kr/api/subway/s%20key/json/realtimeStationArrival/0/20/')));
});

// ── 키링이 스스로 초를 세는 데 쓰는 값
test('남은 초를 같이 보낸다: T 줄, 걷는 분, 모르는 차는 -1, 키링 규칙(retime)이 폰 규칙과 같다', () => {
  const raw = [
    { kind: 'B', key: '7770', name: '7770', etaSec: 420, away: 4, seats: 11 },
    { kind: 'B', key: '88', name: '88', etaSec: NaN, away: 6, seats: NaN },
    { kind: 'T', key: 'a', name: '성수행', etaSec: null, away: -1 },
  ];
  const rows = L.present(raw, { walk: 5 });
  assert.deepEqual(rows.map((r) => r.sec), [420, -1, -1]);
  const frame = L.encodeFrame({ title: '집', rows, nowSec: 1, walk: 5 });
  assert.ok(frame.includes('\nT|5|420|-1|-1\n'));
  const back = L.decodeFrame(frame);
  assert.deepEqual([back.walk, back.secs], [5, [420, -1, -1]]);
  assert.ok(!L.encodeFrame({ title: '집', rows: rows.slice(1), walk: 5 }).includes('\nT|'));
  for (const sec of [0, 20, 30, 31, 60, 61, 299, 300, 301, 360, 540, 541, 900]) {
    for (const walk of [0, 1, 5]) {
      const p = L.present([{ kind: 'B', key: 'k', name: 'k', etaSec: sec, away: 3 }], { walk })[0];
      const r = L.retime(sec, walk);
      assert.deepEqual([r.eta, r.msg], [p.eta, p.msg], `sec ${sec} walk ${walk}`);
    }
  }
});
