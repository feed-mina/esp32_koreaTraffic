// 웹 화면(브라우저)과 서버(Node)가 같이 쓰는 계산 모음.
// 주소·좌표는 여기서 저장하지 않는다. 모든 상태는 메모리에만 둔다.
(function (g) {
  const KST = 'Asia/Seoul';
  const hmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: KST, hour: '2-digit', minute: '2-digit', hour12: false });
  const fmtHM = (ms) => hmFmt.format(new Date(ms));

  // 'YYYY-MM-DDTHH:mm' 은 한국 시각으로 읽는다.
  function parseKst(s) {
    if (typeof s !== 'string') return NaN;
    if (/([zZ]|[+-]\d\d:\d\d)$/.test(s)) return Date.parse(s);
    return Date.parse((s.length === 16 ? s + ':00' : s) + '+09:00');
  }

  // 가이드의 1단계 계산식.
  //   지금 출발 시 예상 도착 = 조회 시각 + 예상 소요시간
  //   권장 출발 = 목표 도착 − 예상 소요시간 − 여유 시간
  function planTimes({ nowMs, targetMs, totalSec, bufferMin }) {
    const arriveIfNowMs = nowMs + totalSec * 1000;
    const leaveByMs = targetMs - totalSec * 1000 - bufferMin * 60000;
    let status = 'ok';
    if (arriveIfNowMs > targetMs) status = 'late';       // 예상 도착이 목표보다 늦음
    else if (leaveByMs < nowMs) status = 'tight';        // 여유 시간 부족
    return { arriveIfNowMs, leaveByMs, status };
  }

  const inKorea = (p) => p && Number.isFinite(p.lon) && Number.isFinite(p.lat) &&
    p.lon >= 124 && p.lon <= 132 && p.lat >= 33 && p.lat <= 39;

  function validatePlan(body, nowMs) {
    if (!body || !inKorea(body.start) || !inKorea(body.end)) return 'out_of_range';
    const targetMs = parseKst(body.target);
    if (!Number.isFinite(targetMs)) return 'bad_target';
    if (targetMs < nowMs - 60000 || targetMs > nowMs + 7 * 86400000) return 'bad_target';
    const b = Number(body.bufferMin);
    if (!Number.isInteger(b) || b < 0 || b > 60) return 'bad_buffer';
    return null;
  }

  function distanceKm(a, b) {
    const R = 6371, rad = (d) => d * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // 직접 만든 가상 경로. 실제 노선·시간표가 아니다.
  function mockRoutes(start, end) {
    const km = distanceKm(start, end);
    if (km < 0.3) return [];
    const base = Math.round(12 + km * 3.2);
    const mk = (id, type, min, transfers, legs) => ({ id, type, totalSec: min * 60, transfers, legs, source: 'mock' });
    return [
      mk('m-bus', 'BUS', Math.round(base * 1.15), 0, [
        { kind: 'WALK', label: '걷기', min: 4 },
        { kind: 'BUS', label: '7016', from: '가상 정류장 A', to: '가상 정류장 B' },
        { kind: 'WALK', label: '걷기', min: 3 }]),
      mk('m-sub', 'SUBWAY', base, 1, [
        { kind: 'WALK', label: '걷기', min: 6 },
        { kind: 'SUBWAY', label: '2호선', from: '가상역 가', to: '가상역 나' },
        { kind: 'SUBWAY', label: '5호선', from: '가상역 나', to: '가상역 다' },
        { kind: 'WALK', label: '걷기', min: 5 }]),
      mk('m-mix', 'BUS_AND_SUBWAY', Math.max(8, Math.round(base * 0.92)), 1, [
        { kind: 'WALK', label: '걷기', min: 2 },
        { kind: 'BUS', label: '162', from: '가상 정류장 C', to: '가상역 라' },
        { kind: 'SUBWAY', label: '9호선', from: '가상역 라', to: '가상역 마' },
        { kind: 'WALK', label: '걷기', min: 4 }]),
    ];
  }

  function rankRoutes(routes, { nowMs, targetMs, bufferMin }) {
    return routes
      .filter((r) => Number.isFinite(r.totalSec) && r.totalSec > 0)
      .sort((a, b) => a.totalSec - b.totalSec)   // 지금 출발 기준 예상 도착이 빠른 순
      .slice(0, 3)
      .map((r) => ({ ...r, times: planTimes({ nowMs, targetMs, totalSec: r.totalSec, bufferMin }) }));
  }

  // 키링 화면은 영어·숫자만 쓴다(72×40 점, 한 줄 12글자).
  const ascii = (s) => String(s).replace(/[^\x20-\x7E]/g, '').trim();
  function firstRide(route) {
    const leg = (route.legs || []).find((l) => l.kind === 'BUS' || l.kind === 'SUBWAY');
    if (!leg) return 'WALK';
    const name = ascii(leg.label).replace(/\s+/g, '');
    return ((leg.kind === 'BUS' ? 'BUS ' : 'SUB ') + name).trim().slice(0, 12);
  }

  function buildGuide(route, targetMs, nowMs) {
    return {
      id: Math.random().toString(36).slice(2, 10),
      mode: 'estimate',                 // 시간표 기준이 되면 'schedule'
      leaveAt: route.times.leaveByMs,
      first: firstRide(route),
      updatedAt: nowMs,
      expiresAt: targetMs,              // 목표 시각이 지나면 화면에서 지운다
    };
  }

  function validGuide(gd) {
    return gd && typeof gd.id === 'string' && gd.id.length <= 16 &&
      (gd.mode === 'estimate' || gd.mode === 'schedule') &&
      Number.isFinite(gd.leaveAt) && Number.isFinite(gd.expiresAt) && Number.isFinite(gd.updatedAt) &&
      typeof gd.first === 'string' && gd.first.length <= 12 && gd.first === ascii(gd.first);
  }

  // 키링 화면 세 줄. 보드용 코드(firmware/)와 같은 규칙.
  function keyringLines(gd, nowMs) {
    const left = Math.ceil((gd.leaveAt - nowMs) / 60000);
    const tag = gd.mode === 'schedule' ? 'SCH' : 'EST';
    const l3 = left <= 0 ? tag + ' GO NOW' : left > 999 ? tag : tag + ' IN ' + left + 'M';
    return ['LEAVE ' + fmtHM(gd.leaveAt), gd.first, l3];
  }

  function token(n) {
    const a = new Uint8Array(n); g.crypto.getRandomValues(a);
    return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  function pairCode() {
    const a = new Uint32Array(1); g.crypto.getRandomValues(a);
    return String(a[0] % 1000000).padStart(6, '0');
  }

  // 키링과 웹 화면을 이어 주는 창구. 전부 메모리에만 있다(서버를 끄면 사라진다).
  class DeviceHub {
    constructor() { this.devices = new Map(); }
    hello(nowMs) {
      for (const [t, d] of this.devices) if (!d.session && d.codeExp < nowMs - 3600000) this.devices.delete(t);
      if (this.devices.size > 200) return { error: 'busy' };
      const t = token(16), code = pairCode();
      this.devices.set(t, { code, codeExp: nowMs + 5 * 60000, session: null, guide: null, seen: nowMs });
      return { token: t, code, expiresIn: 300 };
    }
    _bySession(session) {
      for (const d of this.devices.values()) if (session && d.session === session) return d;
      return null;
    }
    pair(session, code, nowMs) {
      if (!session || !/^\d{6}$/.test(String(code))) return { error: 'bad_code' };
      for (const d of this.devices.values()) {
        if (!d.session && d.code === String(code)) {
          if (d.codeExp < nowMs) return { error: 'expired' };
          const old = this._bySession(session); if (old) { old.session = null; old.guide = null; }
          d.session = session; d.code = null;
          return { ok: true };
        }
      }
      return { error: 'unknown' };
    }
    send(session, guide) {
      const d = this._bySession(session);
      if (!d) return { error: 'not_paired' };
      if (!validGuide(guide)) return { error: 'bad_guide' };
      d.guide = guide; return { ok: true };
    }
    clear(session) { const d = this._bySession(session); if (d) d.guide = null; return { ok: true }; }
    unpair(session) {
      for (const [t, d] of this.devices) if (session && d.session === session) this.devices.delete(t);
      return { ok: true };
    }
    status(session, nowMs) {
      const d = this._bySession(session);
      return { paired: !!d, online: !!d && nowMs - d.seen < 20000, hasGuide: !!(d && d.guide) };
    }
    poll(tok, nowMs) {
      const d = this.devices.get(tok);
      if (!d) return { error: 'unknown' };       // 연결이 해제됐거나 서버가 다시 켜졌다
      d.seen = nowMs;
      if (d.guide && d.guide.expiresAt < nowMs) d.guide = null;
      return { paired: !!d.session, now: nowMs, guide: d.guide };
    }
  }

  g.TransitCore = { fmtHM, parseKst, planTimes, validatePlan, distanceKm, mockRoutes, rankRoutes, firstRide, buildGuide, validGuide, keyringLines, DeviceHub };
})(globalThis);
