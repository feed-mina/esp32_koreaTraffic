// Cloudflare Workers 에 올릴 때의 입구. 화면(dist/live)은 그대로 내주고, /api/live/* 만 여기서 처리한다.
//   npm run build:live → npx wrangler deploy
// 키는 `npx wrangler secret put 이름` 으로 넣는다. 코드와 wrangler.toml 에는 적지 않는다.
import { liveApi } from '../server/live-api.mjs';
import { alertApi, runAlerts } from '../server/alert.mjs';

const json = (body, status) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/live/')) return env.ASSETS.fetch(request);
    const pass = request.headers.get('x-live-pass') || '';
    try {
      if (url.pathname.startsWith('/api/live/alert')) {
        let body = null;
        if (request.method === 'PUT') { try { body = JSON.parse((await request.text()).slice(0, 8000)); } catch { return json({ error: 'bad_json' }, 400); } }
        const r = await alertApi(request.method, url.pathname, body, env, env.ALERTS, pass);
        return json(r.body, r.status);
      }
      if (request.method !== 'GET') return json({ error: 'not_found' }, 404);
      const r = await liveApi(url, env, Date.now(), pass);
      return json(r.body, r.status);
    } catch (e) {
      return json({ error: e.code === 'quota' ? 'quota' : 'provider_error' }, 502);   // 주소·좌표는 기록하지 않는다
    }
  },
  // 1분마다(wrangler.toml 의 crons) 「지금 나가요」 알림을 살핀다.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runAlerts(env, env.ALERTS, Date.now()));
  },
};
