// 웹 화면과 API를 한 서버에서 낸다. 외부 패키지 없이 Node 기본 기능만 쓴다.
//   node server/index.mjs        → http://localhost:8787
// 지키는 것: 키는 서버에만 · 주소/좌표/공급사 응답은 로그·파일에 남기지 않음 · 안내는 메모리에만.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import '../shared/core.js';
import { searchPlaces, transitRoutes } from './kakao.mjs';
import { liveApi } from './live-api.mjs';
import { alertApi } from './alert.mjs';

try { process.loadEnvFile?.(new URL('../.env', import.meta.url)); } catch { /* .env 가 없으면 가상 경로로 동작 */ }

const C = globalThis.TransitCore;
const PORT = Number(process.env.PORT || 8787);
const KAKAO = process.env.KAKAO_REST_API_KEY || '';
const hub = new C.DeviceHub();
const root = new URL('../', import.meta.url);

async function page() {
  const [html, core] = await Promise.all([readFile(new URL('web/app.html', root), 'utf8'), readFile(new URL('shared/core.js', root), 'utf8')]);
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>'
    + html.replace('/*__CORE__*/', () => core) + '</body></html>';
}

const HEAD = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>';
// 실시간 도착 화면(04단계). web/live.html 에 shared/live.js 를 끼워 넣어 낸다.
async function livePage() {
  const [html, live] = await Promise.all([readFile(new URL('web/live.html', root), 'utf8'), readFile(new URL('shared/live.js', root), 'utf8')]);
  return HEAD + html.replace('/*__LIVE__*/', () => live) + '</body></html>';
}

const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
async function readJson(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 4096) throw new Error('too_large'); }
  return s ? JSON.parse(s) : {};
}
// 키링(보드)은 JSON 대신 "이름=값" 줄로 받는다. 보드 쪽에 JSON 도구를 설치하지 않아도 된다.
const asText = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname, now = Date.now();
  const session = String(req.headers['x-session'] || '').slice(0, 64);
  const txt = url.searchParams.get('fmt') === 'txt';
  try {
    if (req.method === 'GET' && p === '/') return send(res, 200, await page(), 'text/html; charset=utf-8');
    if (req.method === 'GET' && p === '/live') return send(res, 200, await livePage(), 'text/html; charset=utf-8');
    // 알림은 Cloudflare 에 올렸을 때만 켜진다. PC 서버는 저장소가 없어 「꺼짐」이라고만 답한다.
    if (p.startsWith('/api/live/alert')) { const r = await alertApi(req.method, p, null, process.env, null, String(req.headers['x-live-pass'] || '')); return send(res, r.status, r.body); }
    if (req.method === 'GET' && p.startsWith('/api/live/')) {
      const r = await liveApi(url, process.env, now, String(req.headers['x-live-pass'] || ''));
      return send(res, r.status, r.body);
    }
    if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, mode: KAKAO ? 'kakao' : 'mock' });

    if (req.method === 'GET' && p === '/api/places') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
      if (q.length < 2) return send(res, 200, { places: [] });
      if (!KAKAO) return send(res, 200, { places: null, mode: 'mock' });   // 화면이 내장 가상 장소를 쓴다
      return send(res, 200, { places: await searchPlaces(q, KAKAO), mode: 'kakao' });
    }

    if (req.method === 'POST' && p === '/api/trips/plan') {
      const body = await readJson(req);
      const bad = C.validatePlan(body, now);
      if (bad) return send(res, 400, { error: bad });
      const targetMs = C.parseKst(body.target), bufferMin = Number(body.bufferMin);
      let routes, mode = 'mock';
      if (KAKAO) { routes = (await transitRoutes(body.start, body.end, KAKAO)).routes; mode = 'kakao'; }
      else routes = C.mockRoutes(body.start, body.end);
      const ranked = C.rankRoutes(routes, { nowMs: now, targetMs, bufferMin });
      if (!ranked.length) return send(res, 200, { error: 'no_route', mode });
      return send(res, 200, { mode, nowMs: now, targetMs, routes: ranked });
    }

    // ── 키링(보드 또는 화면 속 가상 키링)이 부르는 곳
    if (req.method === 'POST' && p === '/api/device/hello') {
      const r = hub.hello(now);
      return r.error ? send(res, 503, r) : txt ? send(res, 200, asText(r), 'text/plain') : send(res, 200, r);
    }
    if (req.method === 'GET' && p === '/api/device/guide') {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const r = hub.poll(tok, now);
      if (r.error) return send(res, 401, txt ? 'error=unknown\n' : r, txt ? 'text/plain' : undefined);
      if (!txt) return send(res, 200, r);
      const g = r.guide;
      return send(res, 200, asText({
        paired: r.paired ? 1 : 0, now: Math.floor(r.now / 1000),
        ...(g ? { id: g.id, mode: g.mode === 'schedule' ? 'SCH' : 'EST', leave: Math.floor(g.leaveAt / 1000), first: g.first, exp: Math.floor(g.expiresAt / 1000) } : { id: '' }),
      }), 'text/plain');
    }

    // ── 휴대폰 웹이 부르는 곳
    if (req.method === 'GET' && p === '/api/keyring/status') return send(res, 200, hub.status(session, now));
    if (req.method === 'POST' && p.startsWith('/api/keyring/')) {
      const body = await readJson(req);
      const r = p.endsWith('/pair') ? hub.pair(session, body.code, now)
        : p.endsWith('/send') ? hub.send(session, body.guide)
        : p.endsWith('/clear') ? hub.clear(session)
        : p.endsWith('/unpair') ? hub.unpair(session) : null;
      if (r) return send(res, r.error ? 400 : 200, r);
    }
    send(res, 404, { error: 'not_found' });
  } catch (e) {
    const code = e.code === 'quota' ? 'quota' : e.code === 'provider_error' ? 'provider_error' : 'bad_request';
    console.error(`[${new Date().toISOString()}] ${req.method} ${p} → ${code}`);   // 주소·좌표는 적지 않는다
    send(res, code === 'bad_request' ? 400 : 502, { error: code });
  }
});

server.listen(PORT, () => {
  console.log(`경로 자료: ${KAKAO ? '카카오맵(실제)' : '가상 경로 (KAKAO_REST_API_KEY 없음)'}`);
  console.log(`PC에서 열기      http://localhost:${PORT}`);
  console.log(`실시간 도착 화면  http://localhost:${PORT}/live   (블루투스 키링 · 04단계)`);
  for (const list of Object.values(networkInterfaces())) for (const n of list || [])
    if (n.family === 'IPv4' && !n.internal) console.log(`폰·키링에서 열기  http://${n.address}:${PORT}   (같은 와이파이)`);
});
