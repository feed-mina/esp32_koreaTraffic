// 카카오맵 REST API 호출. 키는 서버에만 있고 화면으로 나가지 않는다.
const HOST = 'https://dapi.kakao.com';

async function call(path, params, key) {
  const url = HOST + path + '?' + new URLSearchParams(params);
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: 'KakaoAK ' + key }, signal: AbortSignal.timeout(8000) });
  } catch { throw Object.assign(new Error('provider_error'), { code: 'provider_error' }); }
  if (res.status === 429) throw Object.assign(new Error('quota'), { code: 'quota' });
  if (!res.ok) throw Object.assign(new Error('provider_error'), { code: 'provider_error', status: res.status });
  return res.json();
}

// 주소 검색 + 장소(키워드) 검색을 합쳐 후보를 돌려준다. x가 경도, y가 위도다.
export async function searchPlaces(q, key) {
  const [addr, kw] = await Promise.allSettled([
    call('/v2/local/search/address.json', { query: q, size: 5 }, key),
    call('/v2/local/search/keyword.json', { query: q, size: 5 }, key),
  ]);
  if (addr.status === 'rejected' && kw.status === 'rejected') throw addr.reason;
  const out = [];
  for (const d of (addr.value?.documents || [])) {
    out.push({ name: d.road_address?.address_name || d.address_name, address: d.address_name, lon: Number(d.x), lat: Number(d.y) });
  }
  for (const d of (kw.value?.documents || [])) {
    out.push({ name: d.place_name, address: d.road_address_name || d.address_name, lon: Number(d.x), lat: Number(d.y) });
  }
  return out.filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat)).slice(0, 8);
}

// 대중교통 경로. 요청 항목(start_x/start_y/end_x/end_y)과 totalTime(초)·transfers 는 가이드에 적힌 값이다.
// 구간(segment) 안의 필드 이름은 이 저장소를 만든 환경에서 카카오 문서를 열 수 없어 확인하지 못했다.
// 그래서 흔한 이름 여러 개를 차례로 찾아본다. `npm run smoke` 가 실제 응답의 필드 이름(값 제외)을 출력하니
// 그 결과를 보고 아래 pick() 목록을 맞추면 된다.
const pick = (o, names) => { for (const n of names) if (o && o[n] != null) return o[n]; };

export function normalizeTransit(json) {
  const routes = pick(json, ['routes', 'paths', 'itineraries']) || [];
  return routes.map((r, i) => {
    const segs = pick(r, ['segments', 'sections', 'steps', 'legs', 'subPaths']) || [];
    const legs = segs.map((s) => {
      const raw = String(pick(s, ['type', 'mode', 'vehicleType', 'trafficType']) ?? '').toUpperCase();
      const kind = /BUS/.test(raw) ? 'BUS' : /SUB|METRO|RAIL|TRAIN/.test(raw) ? 'SUBWAY' : 'WALK';
      const line = pick(s, ['route', 'line', 'vehicle']) || {};
      return {
        kind,
        label: String(pick(s, ['routeName', 'name', 'busNo', 'lineName']) ?? pick(line, ['name', 'shortName', 'number']) ?? (kind === 'WALK' ? '걷기' : '')),
        from: pick(s, ['startName', 'startStopName', 'from'])?.name ?? pick(s, ['startName', 'startStopName']),
        to: pick(s, ['endName', 'endStopName', 'to'])?.name ?? pick(s, ['endName', 'endStopName']),
      };
    });
    const hasBus = legs.some((l) => l.kind === 'BUS'), hasSub = legs.some((l) => l.kind === 'SUBWAY');
    return {
      id: 'k-' + i,
      type: pick(r, ['type', 'pathType']) || (hasBus && hasSub ? 'BUS_AND_SUBWAY' : hasBus ? 'BUS' : hasSub ? 'SUBWAY' : 'WALK'),
      totalSec: Number(pick(r, ['totalTime', 'duration']) ?? pick(r.summary, ['totalTime', 'duration'])),
      transfers: Number(pick(r, ['transfers', 'transferCount']) ?? 0),
      legs, source: 'kakao',
    };
  });
}

export async function transitRoutes(start, end, key) {
  const json = await call('/v2/routing/publictraffic', { start_x: start.lon, start_y: start.lat, end_x: end.lon, end_y: end.lat }, key);
  return { status: json.status, routes: normalizeTransit(json), raw: json };
}

// 값은 빼고 필드 이름만 뽑는다(스모크 테스트 출력용 · 주소나 좌표가 로그에 남지 않게).
export function shapeOf(v, depth = 0) {
  if (Array.isArray(v)) return v.length ? [shapeOf(v[0], depth + 1)] : [];
  if (v && typeof v === 'object') {
    if (depth > 5) return '{…}';
    return Object.fromEntries(Object.keys(v).map((k) => [k, shapeOf(v[k], depth + 1)]));
  }
  return typeof v;
}
