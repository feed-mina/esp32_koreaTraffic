import assert from 'node:assert/strict';
import test from 'node:test';
import { transitRoutes } from '../server/kakao.mjs';

const station = (stop_name) => ({ stop_name });
const start = { lon: 126.97, lat: 37.55 };
const end = { lon: 127.02, lat: 37.49 };

test('카카오 요청과 대중교통 응답을 앱 경로 형식으로 변환한다', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    result_code: 0,
    journeys: [{
      summary: { total_time: 1500, transfer_count: 1 },
      sections: [
        { route: { route_short_name: 'Walk' } },
        { departure_stop: station('출발 정류장'), route: { route_short_name: '7016' } },
        { arrival_stop: station('도착역'), route: { route_short_name: '1호선', branch_id: 'test-branch' } },
      ],
    }],
  }));

  const { status, routes } = await transitRoutes(start, end, 'test-key', { hhmmss: 130000 });
  const [request, options] = fetch.mock.calls[0].arguments;
  const url = new URL(request);
  assert.equal(url.origin, 'https://apis-navi.kakaomobility.com');
  assert.equal(url.pathname, '/affiliate/publictransit/v1/multimodal/directions');
  assert.equal(url.searchParams.get('start'), '126.97,37.55');
  assert.equal(url.searchParams.get('goal'), '127.02,37.49');
  assert.equal(url.searchParams.get('hhmmss'), '130000');
  assert.equal(options.headers.Authorization, 'KakaoAK test-key');
  assert.equal(status, 0);
  assert.equal(routes[0].type, 'BUS_AND_SUBWAY');
  assert.equal(routes[0].totalSec, 1500);
  assert.equal(routes[0].transfers, 1);
  assert.deepEqual(routes[0].legs.map(({ kind, label }) => [kind, label]), [
    ['WALK', '걷기'], ['BUS', '7016'], ['SUBWAY', '1호선'],
  ]);
  assert.equal(routes[0].legs[1].from, '출발 정류장');
  assert.equal(routes[0].legs[2].to, '도착역');
});

test('제휴 권한 오류의 HTTP 상태와 코드만 전달한다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: -5, msg: 'private response' }, { status: 403 }));
  await assert.rejects(transitRoutes(start, end, 'test-key'), {
    message: 'provider_error', code: 'provider_error', status: 403, providerCode: -5,
  });
});

test('운행 시간에 해당하는 노선이 없으면 빈 경로를 반환한다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ result_code: 1001 }));
  assert.deepEqual(await transitRoutes(start, end, 'test-key'), { status: 1001, routes: [] });
});
