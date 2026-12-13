// 카카오 로컬·카카오모빌리티 REST API 호출. 키는 서버에만 있고 화면으로 나가지 않는다.
const LOCAL = 'https://dapi.kakao.com';
const DIRECTIONS = 'https://apis-navi.kakaomobility.com/affiliate/publictransit/v1/multimodal/directions';

async function call(endpoint, params, key) {
  const url = endpoint + '?' + new URLSearchParams(params);
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: 'KakaoAK ' + key, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(8000) });
  } catch { throw Object.assign(new Error('provider_error'), { code: 'provider_error' }); }
  if (res.status === 429) throw Object.assign(new Error('quota'), { code: 'quota' });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw Object.assign(new Error('provider_error'), {
      code: body?.code === -10 ? 'quota' : 'provider_error',
      status: res.status,
      providerCode: Number.isInteger(body?.code) ? body.code : undefined,
    });
  }
  try {
    return await res.json();
  } catch {
    throw Object.assign(new Error('provider_error'), { code: 'provider_error', status: res.status });
  }
}

// 주소 검색 + 장소(키워드) 검색을 합쳐 후보를 돌려준다. x가 경도, y가 위도다.
export async function searchPlaces(q, key) {
  const [addr, kw] = await Promise.allSettled([
    call(LOCAL + '/v2/local/search/address.json', { query: q, size: 5 }, key),
    call(LOCAL + '/v2/local/search/keyword.json', { query: q, size: 5 }, key),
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

const koreanWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', weekday: 'short' });

export function normalizeTransit(json) {
  if (!Array.isArray(json.journeys)) return [];
  return json.journeys.flatMap(({ summary, sections }, index) => {
    if (!Number.isFinite(summary?.total_time) || summary.total_time <= 0 || !Array.isArray(sections) || !sections.length) return [];
    const legs = sections.map(({ route, departure_stop, arrival_stop }) => {
      const name = route?.route_short_name || route?.route_full_name;
      // 카카오는 도보에 Walk, 지하철 노선에만 분기 정보를 보낸다.
      const kind = name === 'Walk' ? 'WALK' : route?.branch_id || route?.train_type ? 'SUBWAY' : 'BUS';
      return {
        kind,
        label: kind === 'WALK' ? '걷기' : name || '',
        from: departure_stop?.stop_name,
        to: arrival_stop?.stop_name,
      };
    });
    const hasBus = legs.some((leg) => leg.kind === 'BUS');
    const hasSubway = legs.some((leg) => leg.kind === 'SUBWAY');
    return [{
      id: 'k-' + index,
      type: hasBus && hasSubway ? 'BUS_AND_SUBWAY' : hasBus ? 'BUS' : hasSubway ? 'SUBWAY' : 'WALK',
      totalSec: summary.total_time,
      transfers: summary.transfer_count,
      legs,
      source: 'kakao',
    }];
  });
}

export async function transitRoutes(start, end, key, { hhmmss } = {}) {
  const weekday = koreanWeekday.format(new Date());
  const params = {
    start: `${start.lon},${start.lat}`,
    goal: `${end.lon},${end.lat}`,
    day_type: weekday === 'Sat' ? 'Saturday' : weekday === 'Sun' ? 'Holiday' : 'Weekday',
    ...(hhmmss === undefined ? {} : { hhmmss }),
  };
  const json = await call(DIRECTIONS, params, key);
  const status = json?.result_code;
  if ([1, 2, 3, 1001].includes(status)) return { status, routes: [] };
  if (status !== 0 || !Array.isArray(json.journeys)) {
    throw Object.assign(new Error('provider_error'), {
      code: 'provider_error',
      resultCode: Number.isInteger(status) ? status : undefined,
    });
  }
  return { status, routes: normalizeTransit(json) };
}
