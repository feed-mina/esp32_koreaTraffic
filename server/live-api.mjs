// 실시간 도착 화면(04단계)의 API. Node 서버(server/index.mjs)와 Cloudflare Worker(worker/index.mjs)가 같이 쓴다.
// 그래서 fetch 만 쓰고 Node 전용 기능은 쓰지 않는다. 키는 env 에서만 읽고, 주소·좌표는 어디에도 남기지 않는다.
import '../shared/live.js';

const L = globalThis.TransitLive;
const KAKAO_LOCAL = 'https://dapi.kakao.com/v2/local/search/';
const GBUS = 'https://apis.data.go.kr/6410000/';
const SUBWAY = 'http://swopenapi.seoul.go.kr/api/subway/';

const fail = (code, status = 502) => Object.assign(new Error(code), { code, status });
async function getJson(url, headers = {}) {
  let res;
  try { res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(8000) }); }
  catch { throw fail('provider_error'); }
  if (res.status === 429) throw fail('quota');
  if (res.status !== 200) throw fail('provider_error');
  try { return await res.json(); } catch { throw fail('provider_error'); }   // 키가 승인 전이면 JSON 대신 XML 이 온다
}
const kakao = (path, params, key) => getJson(KAKAO_LOCAL + path + '?' + new URLSearchParams(params), { Authorization: 'KakaoAK ' + key });
const inKorea = (lon, lat) => Number.isFinite(lon) && Number.isFinite(lat) && lon >= 124 && lon <= 132 && lat >= 33 && lat <= 39;

// 주소 한 줄 → 좌표. 도로명 주소가 안 잡히면 장소 이름으로 한 번 더 찾는다.
async function geocode(q, key) {
  const addr = await kakao('address.json', { query: q, size: 1 }, key);
  let d = addr.documents?.[0];
  if (!d) d = (await kakao('keyword.json', { query: q, size: 1 }, key)).documents?.[0];
  if (!d) return null;
  return { name: d.place_name || d.road_address?.address_name || d.address_name || q, lon: Number(d.x), lat: Number(d.y) };
}

// 좌표 둘레 1.5km 안의 전철역. 같은 역의 여러 노선은 한 줄로 묶는다.
async function nearbySubway(lon, lat, key) {
  const json = await kakao('category.json', { category_group_code: 'SW8', x: lon, y: lat, radius: 1500, sort: 'distance', size: 10 }, key);
  const seen = new Map();
  for (const d of json.documents || []) {
    const station = L.stationName(d.place_name);
    if (!station) continue;
    const line = L.clean(d.place_name).split(' ').slice(1).join(' ');
    const dist = Number(d.distance);
    const cur = seen.get(station);
    if (cur) { if (line && !cur.lines.includes(line)) cur.lines.push(line); }
    else seen.set(station, { station, lines: line ? [line] : [], dist, walk: L.walkMin(dist) });
  }
  return [...seen.values()].slice(0, 5);
}

// 좌표 둘레 500m 안의 경기 버스 정류소.
async function nearbyGbus(lon, lat, key) {
  const json = await getJson(GBUS + 'busstationservice/v2/getBusStationAroundListv2?' + new URLSearchParams({ serviceKey: key, x: lon, y: lat, format: 'json' }));
  const items = json?.response?.msgBody?.busStationAroundList;
  return (Array.isArray(items) ? items : items ? [items] : [])
    .map((s) => ({ id: String(s.stationId ?? ''), name: L.clean(s.stationName), no: L.clean(s.mobileNo), dist: Number(s.distance), walk: L.walkMin(Number(s.distance)) }))
    .filter((s) => /^\d{1,12}$/.test(s.id) && s.name)
    .sort((a, b) => (a.dist || 0) - (b.dist || 0)).slice(0, 6);
}

const MOCK_PLACE = { name: '가상 주소', lon: 127.0276, lat: 37.4979 };
const MOCK_NEAR = {
  subway: [{ station: '가상역 가', lines: ['가상선'], dist: 330, walk: 5 }, { station: '가상역 나', lines: ['가상선'], dist: 870, walk: 13 }],
  bus: [{ id: '900001', name: '가상 정류장 A', no: '00001', dist: 210, walk: 3 }, { id: '900002', name: '가상 정류장 B', no: '00002', dist: 400, walk: 6 }],
};

// 한 정류장·역의 도착 정보. 알림(server/alert.mjs)도 같이 쓴다.
export const validStation = (s) => /^[가-힣A-Za-z0-9() .·-]{1,20}$/.test(s);
export const validStop = (s) => /^\d{1,12}$/.test(s);
export const liveKeys = (env) => ({ kakao: env.KAKAO_REST_API_KEY || '', subway: env.REAL_TIME_STATION_ARRIVAL || '', gbus: env.GYEONGGI_ARR_INFO_BY || '' });
export async function fetchArrivals(type, id, keys, nowMs) {
  if (type === 'subway') {
    if (!keys.subway) return { rows: L.mockRows('subway', nowMs), mode: 'mock' };
    const json = await getJson(SUBWAY + encodeURIComponent(keys.subway) + '/json/realtimeStationArrival/0/20/' + encodeURIComponent(id));
    return { rows: L.normalizeSubway(json), mode: 'real' };
  }
  if (!keys.gbus) return { rows: L.mockRows('gbus', nowMs), mode: 'mock' };
  const json = await getJson(GBUS + 'busarrivalservice/v2/getBusArrivalListv2?' + new URLSearchParams({ serviceKey: keys.gbus, stationId: id, format: 'json' }));
  return { rows: L.normalizeGbus(json), mode: 'real' };
}

// url: 요청 주소(URL), env: 키가 든 객체, pass: 요청에 실려 온 암호. 돌려주는 값: { status, body }
export async function liveApi(url, env, nowMs, pass = '') {
  const p = url.pathname, q = url.searchParams;
  const keys = liveKeys(env);
  const locked = !!env.LIVE_PASSCODE;
  if (p === '/api/live/health') return { status: 200, body: { ok: true, locked, real: { place: !!keys.kakao, subway: !!keys.subway, gbus: !!keys.gbus } } };
  // 인터넷에 올렸을 때 남이 내 키를 쓰지 못하게 하는 암호(LIVE_PASSCODE). 비워 두면 묻지 않는다.
  if (locked && pass !== env.LIVE_PASSCODE) return { status: 401, body: { error: 'need_pass' } };

  if (p === '/api/live/geocode') {
    const text = (q.get('q') || '').trim().slice(0, 80);
    if (text.length < 2) return { status: 400, body: { error: 'bad_query' } };
    if (!keys.kakao) return { status: 200, body: { place: MOCK_PLACE, mode: 'mock' } };
    const place = await geocode(text, keys.kakao);
    if (!place || !inKorea(place.lon, place.lat)) return { status: 200, body: { place: null, mode: 'kakao' } };
    return { status: 200, body: { place, mode: 'kakao' } };
  }

  if (p === '/api/live/nearby') {
    const lon = Number(q.get('lon')), lat = Number(q.get('lat'));
    if (!inKorea(lon, lat)) return { status: 400, body: { error: 'out_of_range' } };
    const out = { subway: MOCK_NEAR.subway, bus: MOCK_NEAR.bus, mode: { subway: 'mock', bus: 'mock' } };
    if (keys.kakao) { out.subway = await nearbySubway(lon, lat, keys.kakao); out.mode.subway = 'kakao'; }
    if (keys.gbus) {
      try { out.bus = await nearbyGbus(lon, lat, keys.gbus); out.mode.bus = 'gbus'; }
      catch { out.bus = []; out.mode.bus = 'error'; }          // 버스 쪽이 막혀도 전철 목록은 돌려준다
    }
    return { status: 200, body: out };
  }

  if (p === '/api/live/arrivals') {
    const type = q.get('type');
    if (type === 'subway') {
      const station = (q.get('station') || '').trim();
      if (!validStation(station)) return { status: 400, body: { error: 'bad_station' } };
      return { status: 200, body: { ...(await fetchArrivals('subway', station, keys, nowMs)), at: nowMs } };
    }
    if (type === 'gbus') {
      const stopId = q.get('stop') || '';
      if (!validStop(stopId)) return { status: 400, body: { error: 'bad_stop' } };
      return { status: 200, body: { ...(await fetchArrivals('gbus', stopId, keys, nowMs)), at: nowMs } };
    }
    return { status: 400, body: { error: 'bad_type' } };
  }
  return { status: 404, body: { error: 'not_found' } };
}
