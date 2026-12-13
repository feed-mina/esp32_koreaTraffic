import assert from 'node:assert/strict';
import test from 'node:test';
import { alertApi, alertText, cleanPlans, isActive, pickAlert, runAlerts } from '../server/alert.mjs';

const plan = (over = {}) => ({ id: 'p1', type: 'gbus', stop: '200000078', name: '집 앞 정류장', keys: ['7770'], walk: 5, lead: 1, days: [1, 2, 3, 4, 5], from: '07:30', to: '08:30', ...over });
const kst = (iso) => Date.parse(iso + '+09:00');
function memory() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v, opt) => { m.set(k, v); m.set('ttl:' + k, opt?.expirationTtl); } };
}
const ENV = { LIVE_PASSCODE: 'p', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1', GYEONGGI_ARR_INFO_BY: 'g', REAL_TIME_STATION_ARRIVAL: 's' };
const busJson = (min) => Response.json({ response: { msgBody: { busArrivalList: [{ routeName: '7770', predictTime1: min, locationNo1: 3, remainSeatCnt1: 11 }, { routeName: '88', predictTime1: 6, locationNo1: 2 }] } } });

test('알림 계획 검사: 시간대 길이, 요일, 정류장 번호, 개수', () => {
  assert.equal(cleanPlans([plan()])[0].target, '200000078');
  assert.equal(cleanPlans([plan({ type: 'subway', station: '강남', stop: undefined })])[0].target, '강남');
  assert.equal(cleanPlans([plan({ to: '10:00' })]), null);            // 150분 > 120분
  assert.equal(cleanPlans([plan({ from: '09:00', to: '08:00' })]), null);
  assert.equal(cleanPlans([plan({ days: [] })]), null);
  assert.equal(cleanPlans([plan({ stop: '12 3' })]), null);
  assert.equal(cleanPlans([plan({ id: '../x' })]), null);
  assert.equal(cleanPlans([plan(), plan()]), null);                    // 같은 id
  assert.equal(cleanPlans([1, 2, 3, 4, 5].map((i) => plan({ id: 'p' + i }))), null);
  assert.equal(cleanPlans([plan({ walk: 999, lead: -3 })])[0].walk, 60);
});

test('한국 시각으로 요일·시간대를 본다', () => {
  const p = cleanPlans([plan()])[0];
  assert.equal(isActive(p, kst('2026-12-14T07:30:00')), true);        // 월요일
  assert.equal(isActive(p, kst('2026-12-14T08:29:59')), true);
  assert.equal(isActive(p, kst('2026-12-14T08:30:00')), false);
  assert.equal(isActive(p, kst('2026-12-13T08:00:00')), false);       // 일요일
  assert.equal(isActive(p, Date.parse('2026-12-13T22:45:00Z')), true); // UTC 일요일 밤 = 한국 월요일 아침
});

test('걸어갈 시간에 맞는 차만 고른다', () => {
  const p = cleanPlans([plan()])[0];
  const row = (sec, key = '7770') => ({ kind: 'B', key, name: key, etaSec: sec, away: 3, seats: NaN });
  assert.equal(pickAlert([row(600)], p), null);                        // 10분 뒤: 아직 이르다
  assert.equal(pickAlert([row(360)], p).min, 6);                       // 6분 뒤, 걸어서 5분 → 지금
  assert.equal(pickAlert([row(300)], p).min, 5);
  assert.equal(pickAlert([row(200)], p), null);                        // 4분 뒤: 이미 늦었다
  assert.equal(pickAlert([row(330, '88')], p), null);                  // 고르지 않은 노선
  assert.equal(pickAlert([row(200), row(340)], p).min, 6);             // 늦은 차는 넘기고 다음 차
  assert.match(alertText(p, pickAlert([row(360)], p)), /^🚌 7770번 · 6분 후 \(3정류장 전\)\n지금 출발 · 도보 5분 \(집 앞 정류장\)$/);
});

test('1분마다 살피기: 시간대 안에서만 받고, 같은 차는 한 번만 보낸다', async (t) => {
  const store = memory(), sent = [];
  await store.put('plans', JSON.stringify([plan()]));
  let calls = 0, min = 6;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return busJson(min); });
  const send = async (env, text) => { sent.push(text); return true; };
  const mon = kst('2026-12-14T07:40:00');
  assert.deepEqual(await runAlerts(ENV, store, kst('2026-12-13T07:40:00'), send), { checked: 0, sent: 0 });   // 일요일
  assert.equal(calls, 0);
  assert.deepEqual(await runAlerts(ENV, store, mon, send), { checked: 1, sent: 1 });
  assert.equal(store.m.get('ttl:sent:p1:7770'), 420);                  // 그 차가 올 때까지(6분+1분) 다시 안 보낸다
  assert.deepEqual(await runAlerts(ENV, store, mon + 60000, send), { checked: 1, sent: 0 });
  assert.equal(sent.length, 1);
  min = 12;
  store.m.delete('sent:p1:7770');
  assert.deepEqual(await runAlerts(ENV, store, mon + 120000, send), { checked: 1, sent: 0 });                 // 아직 이르다
  assert.deepEqual(await runAlerts({ ...ENV, TELEGRAM_CHAT_ID: '' }, store, mon, send), { checked: 0, sent: 0 });
  assert.deepEqual(await runAlerts({ ...ENV, GYEONGGI_ARR_INFO_BY: '' }, store, mon, send), { checked: 0, sent: 0 });   // 가상 정보로는 안 알린다
  assert.deepEqual(await runAlerts(ENV, null, mon, send), { checked: 0, sent: 0 });
});

test('알림 API: 암호·저장소·텔레그램이 다 있어야 켜지고, 잘못된 계획은 저장하지 않는다', async (t) => {
  const store = memory();
  assert.equal((await alertApi('GET', '/api/live/alert', null, ENV, store, '')).status, 401);
  assert.equal((await alertApi('GET', '/api/live/alert', null, {}, null, '')).body.on, false);
  assert.equal((await alertApi('PUT', '/api/live/alert', { plans: [plan()] }, { ...ENV, LIVE_PASSCODE: '' }, store, '')).status, 409);
  assert.equal((await alertApi('PUT', '/api/live/alert', { plans: [plan()] }, ENV, null, 'p')).status, 409);
  assert.equal((await alertApi('PUT', '/api/live/alert', { plans: [plan({ to: '12:00' })] }, ENV, store, 'p')).status, 400);
  assert.equal(store.m.has('plans'), false);
  assert.equal((await alertApi('PUT', '/api/live/alert', { plans: [plan()] }, ENV, store, 'p')).status, 200);
  const got = await alertApi('GET', '/api/live/alert', null, ENV, store, 'p');
  assert.deepEqual([got.body.on, got.body.plans.length, got.body.plans[0].name], [true, 1, '집 앞 정류장']);
  t.mock.method(globalThis, 'fetch', async () => busJson(6));
  assert.deepEqual(await runAlerts(ENV, store, kst('2026-12-14T07:40:00'), async () => true), { checked: 1, sent: 1 });   // 저장한 계획이 그대로 살펴진다
  globalThis.fetch.mock.restore();
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, opt) => { urls.push([String(url), JSON.parse(opt.body)]); return Response.json({ ok: true }); });
  assert.equal((await alertApi('POST', '/api/live/alert/test', null, ENV, store, 'p')).status, 200);
  assert.deepEqual([urls[0][0], urls[0][1].chat_id], ['https://api.telegram.org/bott/sendMessage', '1']);
});
