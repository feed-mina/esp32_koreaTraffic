import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared/core.js';
const C = globalThis.TransitCore;
const at = (s) => C.parseKst(s);

test('가이드의 가상 예시: 조회 18:00 · 목표 18:55 · 예상 42분 · 여유 8분', () => {
  const t = C.planTimes({ nowMs: at('2026-12-05T18:00'), targetMs: at('2026-12-05T18:55'), totalSec: 42 * 60, bufferMin: 8 });
  assert.equal(C.fmtHM(t.arriveIfNowMs), '18:42');
  assert.equal(C.fmtHM(t.leaveByMs), '18:05');
  assert.equal(t.status, 'ok');
});
test('권장 출발이 지났으면 여유 시간 부족', () => {
  const t = C.planTimes({ nowMs: at('2026-12-05T18:10'), targetMs: at('2026-12-05T18:55'), totalSec: 42 * 60, bufferMin: 8 });
  assert.equal(t.status, 'tight');
});
test('지금 출발해도 목표를 넘으면 늦음', () => {
  const t = C.planTimes({ nowMs: at('2026-12-05T18:20'), targetMs: at('2026-12-05T18:55'), totalSec: 42 * 60, bufferMin: 8 });
  assert.equal(t.status, 'late');
});
test('자정을 넘겨도 날짜가 이어진다', () => {
  const t = C.planTimes({ nowMs: at('2026-12-05T23:30'), targetMs: at('2026-12-06T00:40'), totalSec: 50 * 60, bufferMin: 8 });
  assert.equal(C.fmtHM(t.leaveByMs), '23:42');
  assert.equal(C.fmtHM(t.arriveIfNowMs), '00:20');
});
test('입력 검증: 좌표 범위·여유 분·목표 시각', () => {
  const now = at('2026-12-05T18:00');
  const ok = { start: { lon: 126.97, lat: 37.55 }, end: { lon: 127.03, lat: 37.5 }, target: '2026-12-05T18:55', bufferMin: 8 };
  assert.equal(C.validatePlan(ok, now), null);
  assert.equal(C.validatePlan({ ...ok, end: { lon: 139.7, lat: 35.6 } }, now), 'out_of_range');
  assert.equal(C.validatePlan({ ...ok, bufferMin: 90 }, now), 'bad_buffer');
  assert.equal(C.validatePlan({ ...ok, target: '2026-12-01T10:00' }, now), 'bad_target');
});
test('키링 세 줄: 한 줄 12글자 이하, 영어·숫자만', () => {
  const now = at('2026-12-05T18:00'), target = at('2026-12-05T18:55');
  const routes = C.rankRoutes(C.mockRoutes({ lon: 126.97, lat: 37.55 }, { lon: 127.03, lat: 37.5 }), { nowMs: now, targetMs: target, bufferMin: 8 });
  assert.equal(routes.length, 3);
  assert.ok(routes[0].totalSec <= routes[1].totalSec);
  for (const r of routes) {
    const g = C.buildGuide(r, target, now);
    assert.ok(C.validGuide(g));
    for (const line of C.keyringLines(g, now)) { assert.ok(line.length <= 12, line); assert.match(line, /^[\x20-\x7E]*$/); }
  }
  assert.equal(C.firstRide({ legs: [{ kind: 'WALK' }, { kind: 'SUBWAY', label: '2호선' }] }), 'SUB 2');
});
test('연결: 모르는 코드·만료 코드는 거절, 해당 키링에만 전달, 끝나면 지움', () => {
  const hub = new C.DeviceHub(); const now = 1e12;
  const a = hub.hello(now), b = hub.hello(now);
  assert.equal(hub.pair('s1', '000000', now).error === 'unknown' || a.code === '000000' || b.code === '000000', true);
  assert.equal(hub.pair('s1', a.code, now + 6 * 60000).error, 'expired');
  const a2 = hub.hello(now);
  assert.equal(hub.pair('s1', a2.code, now).ok, true);
  const guide = { id: 'g1', mode: 'estimate', leaveAt: now + 300000, first: 'BUS 7016', updatedAt: now, expiresAt: now + 3000000 };
  assert.equal(hub.send('s2', guide).error, 'not_paired');
  assert.equal(hub.send('s1', { ...guide, first: '버스' }).error, 'bad_guide');
  assert.equal(hub.send('s1', guide).ok, true);
  assert.equal(hub.poll(a2.token, now).guide.id, 'g1');
  assert.equal(hub.poll(b.token, now).guide, null);          // 다른 키링에는 안 간다
  assert.equal(hub.poll(a2.token, now + 4000000).guide, null); // 만료되면 지운다
  hub.send('s1', guide); hub.clear('s1');
  assert.equal(hub.poll(a2.token, now).guide, null);
  hub.unpair('s1');
  assert.equal(hub.poll(a2.token, now).error, 'unknown');
});
