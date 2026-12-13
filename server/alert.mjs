// '지금 출발' 텔레그램 알림. 앱을 꺼도 서버가 1분마다 도착 정보를 보고 출발할 때 한 번 보낸다.
// Cloudflare Workers 의 정해진 시각 실행(cron)과 작은 저장소(KV)를 쓴다. PC 서버에서는 저장소가 없어 꺼져 있다.
// 저장하는 것: 알림 계획(타는 곳 이름·번호, 노선, 걷는 시간, 요일·시간대)과 「방금 보냈음」 표시. 주소·좌표는 없다.
import '../shared/live.js';
import { fetchArrivals, liveKeys, validStation, validStop } from './live-api.mjs';

const L = globalThis.TransitLive;
export const MAX_PLANS = 4;
export const MAX_SPAN_MIN = 120;      // 한 계획이 볼 수 있는 가장 긴 시간대(공공 정보 하루 한도를 지키려고)
const PLAN_KEY = 'plans';
const hhmm = (s) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

// 화면이 보낸 계획 목록을 검사해 깨끗한 값만 남긴다. 하나라도 이상하면 null.
export function cleanPlans(input) {
  if (!Array.isArray(input) || input.length > MAX_PLANS) return null;
  const out = [];
  for (const p of input) {
    if (!p || typeof p !== 'object') return null;
    const type = p.type === 'gbus' ? 'gbus' : p.type === 'subway' ? 'subway' : '';
    const target = String(p.target ?? (type === 'gbus' ? p.stop : p.station) ?? '').trim();   // 저장해 둔 것은 target 으로 들어 있다
    const from = hhmm(p.from), to = hhmm(p.to);
    const days = Array.isArray(p.days) ? [...new Set(p.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [];
    const keys = Array.isArray(p.keys) ? p.keys.map((k) => L.clean(String(k)).slice(0, 30)).filter(Boolean).slice(0, 6) : [];
    if (!type || !(type === 'gbus' ? validStop(target) : validStation(target))) return null;
    if (!/^[a-z0-9]{1,12}$/.test(String(p.id || ''))) return null;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_SPAN_MIN || !days.length) return null;
    out.push({ id: String(p.id), type, target, name: L.clean(String(p.name || target)).slice(0, 20), keys, walk: int(p.walk, 0, 60, 0), lead: int(p.lead, 0, 10, 1), days, from: p.from, to: p.to });
  }
  return new Set(out.map((p) => p.id)).size === out.length ? out : null;
}

// 한국 시각으로 지금이 이 계획의 요일·시간대 안인지.
export function isActive(plan, nowMs) {
  const k = new Date(nowMs + 9 * 3600 * 1000);
  const min = k.getUTCHours() * 60 + k.getUTCMinutes();
  return plan.days.includes(k.getUTCDay()) && min >= hhmm(plan.from) && min < hhmm(plan.to);
}

// 지금 나가면 맞는 차 한 대. 걸어가고 남는 시간이 0분 이상, 미리 알림(lead)분 이하일 때.
export function pickAlert(rows, plan) {
  for (const r of L.present(rows, { walk: plan.walk, keys: plan.keys, max: 6 })) {
    if (r.sec < 0) continue;
    const min = Math.ceil(r.sec / 60), spare = min - plan.walk;
    if (spare >= 0 && spare <= plan.lead) return { ...r, min };
  }
  return null;
}
export const alertText = (plan, row) =>
  `${row.kind === 'B' ? '🚌 ' + row.name + '번' : '🚇 ' + row.name} · ${row.min}분 후${row.status ? ' (' + row.status + ')' : ''}\n지금 출발 · 도보 ${plan.walk}분 (${plan.name})`;

// 텔레그램으로 한 줄 보낸다. 주소에 봇 열쇠가 들어 있으므로 실패해도 주소나 응답을 기록하지 않는다.
export async function sendTelegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  try {
    const res = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }), signal: AbortSignal.timeout(8000),
    });
    return res.status === 200;
  } catch { return false; }
}

async function loadPlans(store) {
  try { return cleanPlans(JSON.parse((await store.get(PLAN_KEY)) || '[]')) || []; } catch { return []; }
}

// 1분마다 불린다. 시간대 안의 계획만 도착 정보를 받아 보고, 같은 노선은 그 차가 올 때까지 다시 보내지 않는다.
export async function runAlerts(env, store, nowMs, send = sendTelegram) {
  const done = { checked: 0, sent: 0 };
  if (!store || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return done;
  const keys = liveKeys(env);
  for (const plan of await loadPlans(store)) {
    if (!isActive(plan, nowMs)) continue;
    if (!(plan.type === 'gbus' ? keys.gbus : keys.subway)) continue;      // 가상 정보로는 알리지 않는다
    done.checked++;
    try {
      const { rows } = await fetchArrivals(plan.type, plan.target, keys, nowMs);
      const row = pickAlert(rows, plan);
      if (!row) continue;
      const mark = `sent:${plan.id}:${row.key}`;
      if (await store.get(mark)) continue;
      if (await send(env, alertText(plan, row))) {
        await store.put(mark, '1', { expirationTtl: Math.max(60, (row.min + 1) * 60) });
        done.sent++;
      }
    } catch {}                                                             // 한 계획이 막혀도 나머지는 본다
  }
  return done;
}

// /api/live/alert 요청. method: GET(보기) · PUT(바꾸기) · POST …/test(시험 보내기). 돌려주는 값: { status, body }
export async function alertApi(method, path, body, env, store, pass = '') {
  const locked = !!env.LIVE_PASSCODE;
  if (locked && pass !== env.LIVE_PASSCODE) return { status: 401, body: { error: 'need_pass' } };
  const ready = { store: !!store, telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID), locked };
  const on = ready.store && ready.telegram && ready.locked;                // 암호 없이 열린 주소에서는 남이 알림을 바꿀 수 있어 켜지 않는다
  if (path === '/api/live/alert' && method === 'GET') return { status: 200, body: { ready, on, plans: on ? await loadPlans(store) : [], max: MAX_PLANS, span: MAX_SPAN_MIN } };
  if (!on) return { status: 409, body: { error: 'alert_off', ready } };
  if (path === '/api/live/alert' && method === 'PUT') {
    const plans = cleanPlans(body?.plans);
    if (!plans) return { status: 400, body: { error: 'bad_plans' } };
    await store.put(PLAN_KEY, JSON.stringify(plans));
    return { status: 200, body: { plans } };
  }
  if (path === '/api/live/alert/test' && method === 'POST') {
    const ok = await sendTelegram(env, '도착 키링 테스트 알림입니다. 이 글이 보이면 연결된 것입니다.');
    return { status: ok ? 200 : 502, body: ok ? { ok: true } : { error: 'telegram_failed' } };
  }
  return { status: 404, body: { error: 'not_found' } };
}
