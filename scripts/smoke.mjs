// 네 개의 키가 실제로 통하는지 확인한다. 키·주소·응답 값은 출력하지 않고 통과/실패와 필드 이름만 적는다.
import { searchPlaces, transitRoutes, shapeOf } from '../server/kakao.mjs';
try { process.loadEnvFile?.(new URL('../.env', import.meta.url)); } catch {}

const env = process.env;
const results = [];
const row = (name, state, note = '') => { results.push([name, state, note]); console.log(`${state.padEnd(5)} ${name}${note ? ' · ' + note : ''}`); };
const getJson = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, isXml: text.trimStart().startsWith('<') };
};
async function check(name, key, fn) {
  if (!key) return row(name, 'SKIP', '키가 없음');
  try { const note = await fn(key); row(name, 'PASS', note); }
  catch (e) { row(name, 'FAIL', e.code || e.message.replace(/https?:\/\/\S+/g, '(주소 가림)')); }
}

// 공개 장소 두 곳(서울역 → 강남역 부근)으로 시험한다.
const A = { lon: 126.9707, lat: 37.5547 }, B = { lon: 127.0276, lat: 37.4979 };

await check('카카오 주소·장소 검색', env.KAKAO_REST_API_KEY, async (k) => `후보 ${(await searchPlaces('서울역', k)).length}개`);
await check('카카오 대중교통 경로', env.KAKAO_REST_API_KEY, async (k) => {
  const r = await transitRoutes(A, B, k);
  console.log('  응답 필드 이름(값 제외):', JSON.stringify(shapeOf(r.raw)));
  const usable = r.routes.filter((x) => Number.isFinite(x.totalSec) && x.totalSec > 0);
  if (!usable.length) throw new Error('경로를 읽지 못함 — 위 필드 이름을 보고 server/kakao.mjs 의 pick() 목록을 맞출 것');
  const named = usable.filter((x) => x.legs.some((l) => l.kind !== 'WALK' && l.label));
  return `경로 ${usable.length}개 · 가장 빠른 것 ${Math.round(Math.min(...usable.map((x) => x.totalSec)) / 60)}분 · 노선 이름 읽힘 ${named.length}개`;
});
await check('서울 버스 도착정보', env.SEOUL_ARR_INFO_BY, async (k) => {
  const r = await getJson('http://ws.bus.go.kr/api/rest/arrive/getArrInfoByRouteAll?' + new URLSearchParams({ serviceKey: k, busRouteId: '100100118', resultType: 'json' }));
  const code = r.json?.msgHeader?.headerCd;
  if (code !== '0' && code !== 0) throw new Error(`HTTP ${r.status} · 응답 코드 ${code ?? (r.isXml ? 'XML 오류 응답(키 미승인 가능)' : '알 수 없음')}`);
  return `정류소 ${r.json.msgBody?.itemList?.length ?? 0}곳`;
});
await check('경기 버스 도착정보', env.GYEONGGI_ARR_INFO_BY, async (k) => {
  const r = await getJson('https://apis.data.go.kr/6410000/busarrivalservice/v2/getBusArrivalListv2?' + new URLSearchParams({ serviceKey: k, stationId: '200000078', format: 'json' }));
  const code = r.json?.response?.msgHeader?.resultCode;
  // 0 = 정상, 4 = 지금 도착 예정 버스 없음(키는 정상)
  if (![0, 4, '0', '4'].includes(code)) throw new Error(`HTTP ${r.status} · 응답 코드 ${code ?? (r.isXml ? 'XML 오류 응답(키 미승인 가능)' : '알 수 없음')}`);
  return code == 4 ? '지금 도착 예정 없음(키 정상)' : '도착 목록 받음';
});
await check('수도권 전철 실시간 도착', env.REAL_TIME_STATION_ARRIVAL, async (k) => {
  const r = await getJson(`http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(k)}/json/realtimeStationArrival/0/5/${encodeURIComponent('서울')}`);
  const n = r.json?.realtimeArrivalList?.length;
  if (!n) throw new Error(`HTTP ${r.status} · ${r.json?.code || r.json?.errorMessage?.code || '도착 목록 없음'}`);
  return `열차 ${n}편`;
});

const failed = results.filter((r) => r[1] === 'FAIL').length;
if (env.GITHUB_STEP_SUMMARY) {
  const { appendFile } = await import('node:fs/promises');
  await appendFile(env.GITHUB_STEP_SUMMARY, '| 항목 | 결과 | 메모 |\n|---|---|---|\n' + results.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} |`).join('\n') + '\n');
}
process.exit(failed ? 1 : 0);
