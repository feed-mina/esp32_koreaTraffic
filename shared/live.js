// 실시간 도착 화면(04단계)에서 웹·서버·테스트가 같이 쓰는 계산 모음.
// 공급사 응답 → 공통 줄(row) → 키링 화면용 줄 → 블루투스로 보낼 글(frame).
// 좌표·주소는 여기서 저장하지 않는다.
(function (g) {
  const LINE = {
    1001: '1호선', 1002: '2호선', 1003: '3호선', 1004: '4호선', 1005: '5호선', 1006: '6호선', 1007: '7호선', 1008: '8호선', 1009: '9호선',
    1032: 'GTX-A', 1063: '경의중앙', 1065: '공항철도', 1067: '경춘선', 1075: '수인분당', 1077: '신분당', 1081: '경강선', 1092: '우이신설', 1093: '서해선', 1094: '신림선',
  };

  // 키링 글꼴은 한글 한 글자가 2칸, 영어·숫자가 1칸이다(화면 한 줄 = 16칸).
  const cols = (s) => Array.from(String(s)).reduce((n, ch) => n + (ch.charCodeAt(0) < 0x80 ? 1 : 2), 0);
  function fit(s, max) {
    let out = '', used = 0;
    for (const ch of Array.from(String(s))) {
      const w = ch.charCodeAt(0) < 0x80 ? 1 : 2;
      if (used + w > max) break;
      out += ch; used += w;
    }
    return out.trim();
  }
  const clean = (s) => String(s ?? '').replace(/[|\r\n\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
  const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);

  // 카카오 장소 이름("강남역 2호선") → 전철 도착 정보에 넣을 역 이름("강남").
  function stationName(placeName) {
    const first = clean(placeName).split(' ')[0] || '';
    return first.length > 1 && first.endsWith('역') ? first.slice(0, -1) : first;
  }
  // 걷는 시간(분). 1분에 67m로 잡는다.
  const walkMin = (meters) => (Number.isFinite(meters) ? Math.max(1, Math.round(meters / 67)) : 0);

  // 수도권 전철 실시간 도착 → 공통 줄.
  function normalizeSubway(json) {
    return list(json?.realtimeArrivalList).map((t) => {
      const code = String(t.arvlCd ?? '');
      const msg = clean(t.arvlMsg2);
      const sec = num(t.barvlDt);
      const nth = /\[(\d+)\]번째 전역/.exec(msg);
      let away = NaN;                       // 몇 역 전인지. 0 = 이 역에 들어오는 중, -1 = 떠남
      if (nth) away = Number(nth[1]);
      else if (code === '2') away = -1;
      else if (code === '0' || code === '1') away = 0;
      else if (['3', '4', '5'].includes(code)) away = 1;
      else if (sec > 0) away = Math.max(1, Math.round(sec / 120));
      const lineNm = clean(t.trainLineNm);
      const dash = lineNm.indexOf(' - ');
      const dest = clean(t.bstatnNm) || (dash > 0 ? lineNm.slice(0, dash).replace(/행$/, '') : lineNm);
      const toward = dash > 0 ? lineNm.slice(dash + 3) : '';
      const line = LINE[num(t.subwayId)] || '';
      const updn = clean(t.updnLine);
      return {
        kind: 'T', key: [line, updn].join('|'), name: dest + '행', line, updn, toward,
        etaSec: sec > 0 ? sec : away === 0 ? 0 : NaN, away, seats: NaN, at: clean(t.arvlMsg3),
      };
    }).filter((r) => r.name !== '행' && (Number.isFinite(r.away) || Number.isFinite(r.etaSec)));
  }

  // 경기 버스 도착 정보(정류소 기준) → 공통 줄. 한 노선에서 가장 먼저 오는 차만 쓴다.
  function normalizeGbus(json) {
    return list(json?.response?.msgBody?.busArrivalList).map((b) => {
      const min = num(b.predictTime1), sec = num(b.predictTimeSec1);
      const seats = num(b.remainSeatCnt1);
      return {
        kind: 'B', key: clean(b.routeName), name: clean(b.routeName), line: clean(b.routeDestName), updn: '', toward: clean(b.routeDestName),
        etaSec: sec > 0 ? sec : min > 0 ? min * 60 : NaN, away: num(b.locationNo1), seats: seats >= 0 ? seats : NaN, at: clean(b.stationNm1),
      };
    }).filter((r) => r.name && (Number.isFinite(r.away) || Number.isFinite(r.etaSec)));
  }

  // 공통 줄 → 키링에 그릴 줄. keys 가 있으면 고른 방향·노선만 남긴다.
  function present(rows, { walk = 0, keys = null, max = 3 } = {}) {
    const pick = keys && keys.length ? rows.filter((r) => keys.includes(r.key)) : rows;
    const order = (r) => (r.away === -1 ? 1e9 : Number.isFinite(r.etaSec) ? r.etaSec : Number.isFinite(r.away) ? r.away * 120 : 1e8);
    return pick.slice().sort((a, b) => order(a) - order(b)).slice(0, max).map((r) => {
      const min = Number.isFinite(r.etaSec) ? Math.ceil(r.etaSec / 60) : NaN;
      const unit = r.kind === 'B' ? '정류장' : '역';
      let eta, status, msg;
      if (r.away === -1) { eta = '출발'; status = '출발'; msg = '출발했어요'; }
      else if (r.away === 0 || min === 0 || (Number.isFinite(r.etaSec) && r.etaSec <= 30)) { eta = '곧'; status = '곧 도착'; msg = walk > 1 ? '다음 차 타요' : '지금 타요'; }
      else {
        eta = Number.isFinite(min) ? min + '분' : r.away + unit;
        status = Number.isFinite(r.away) ? r.away + unit + ' 전' : min + '분 뒤';
        const spare = Number.isFinite(min) ? min - walk : NaN;      // 걸어가고 남는 시간
        msg = !Number.isFinite(spare) ? '' : spare < 0 ? '다음 차 타요' : spare <= 1 ? '지금 나가요' : spare <= 4 ? '슬슬 준비해요' : '여유 있어요';
      }
      // 화면 선로는 4칸이다. 100 = 내 정류장, 0 = 4칸 넘게 떨어짐.
      const steps = r.away === -1 ? 0 : Number.isFinite(r.away) ? r.away : Number.isFinite(min) ? min / 2 : 4;
      const pos = Math.max(0, Math.min(100, Math.round(100 - steps * 25)));
      const extra = Number.isFinite(r.seats) ? r.seats + '석' : r.kind === 'T' ? r.line : '';
      // sec: 키링이 스스로 줄여 갈 남은 초. 모르거나 이미 떠난 차는 -1.
      const sec = r.away !== -1 && Number.isFinite(r.etaSec) ? Math.max(0, Math.round(r.etaSec)) : -1;
      return { kind: r.kind, key: r.key, name: fit(r.name, 7), eta: fit(eta, 4), pos, status: fit(status, 10), extra: fit(extra, 5), msg: fit(msg, 14), gone: r.away === -1, sec };
    });
  }

  // 키링으로 보낼 글. 줄마다 "종류|값|값…", 마지막 줄은 점 하나.
  //   S|왼쪽 제목|오른쪽 글      N|지금 시각(초)      R|이름|남은 시간|B 또는 T|위치 0~100|상태|덧붙임|한마디
  //   T|걷는 분|첫 줄 남은 초|둘째 줄|셋째 줄   ← 폰 소식이 뜸해도 키링이 스스로 시간을 줄이는 데 쓴다(-1 = 모름)
  function encodeFrame({ title = '', right = '', rows = [], nowSec = 0, walk = 0 }) {
    // 윗줄은 16칸. 오른쪽 글(최대 8칸)을 먼저 두고 남는 칸에 제목을 넣는다.
    const side = fit(clean(right), 8);
    const out = ['S|' + fit(clean(title), 16 - cols(side) - (side ? 1 : 0)) + '|' + side];
    if (nowSec > 0) out.push('N|' + Math.floor(nowSec));
    rows.slice(0, 3).forEach((r, i) => {
      const head = ['R', clean(r.name), clean(r.eta), r.kind === 'B' ? 'B' : 'T', String(r.gone ? 100 : r.pos)];
      out.push((i === 0 ? head.concat(clean(r.status), clean(r.extra), clean(r.msg)) : head).join('|'));
    });
    const secs = rows.slice(0, 3).map((r) => (Number.isFinite(r.sec) ? Math.round(r.sec) : -1));
    if (secs.some((s) => s >= 0)) out.push(['T', Math.max(0, Math.min(60, Math.round(walk) || 0)), ...secs].join('|'));
    return out.join('\n') + '\n.\n';
  }
  // 키링이 남은 초로 다시 만드는 글. 보드 코드(firmware/04_ble_live 의 retime)와 같은 규칙이어야 한다.
  function retime(sec, walk) {
    if (sec <= 30) return { eta: '곧', status: '곧 도착', msg: walk > 1 ? '다음 차 타요' : '지금 타요' };
    const min = Math.ceil(sec / 60), spare = min - walk;
    return { eta: min + '분', status: null, msg: spare < 0 ? '다음 차 타요' : spare <= 1 ? '지금 나가요' : spare <= 4 ? '슬슬 준비해요' : '여유 있어요' };
  }
  // 블루투스는 한 번에 20바이트씩 보낸다. 한글이 중간에서 잘려도 키링이 이어 붙인다.
  function chunks(text, size = 20) {
    const bytes = new TextEncoder().encode(text), out = [];
    for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
    return out;
  }
  // 키링 코드(firmware/04_ble_live)와 같은 규칙으로 글을 다시 읽는다. 화면 미리보기와 테스트에 쓴다.
  function decodeFrame(text) {
    const st = { title: '', right: '', nowSec: 0, rows: [], walk: 0, secs: [] };
    for (const ln of String(text).split('\n')) {
      const f = ln.split('|');
      if (f[0] === 'S') { st.title = f[1] || ''; st.right = f[2] || ''; }
      else if (f[0] === 'N') st.nowSec = Number(f[1]) || 0;
      else if (f[0] === 'T') { st.walk = Number(f[1]) || 0; st.secs = f.slice(2, 5).map(Number); }
      else if (f[0] === 'R' && st.rows.length < 3) st.rows.push({ name: f[1] || '', eta: f[2] || '', kind: f[3] === 'B' ? 'B' : 'T', pos: Math.max(0, Math.min(100, Number(f[4]) || 0)), status: f[5] || '', extra: f[6] || '', msg: f[7] || '' });
    }
    return st;
  }

  // 키가 없을 때 쓰는 가상 도착 정보. 시간이 흐르면 차가 다가온다(실제 노선이 아니다).
  function mockRows(type, nowMs) {
    const t = Math.floor(nowMs / 1000);
    const mk = (kind, name, line, updn, period, offset, seats) => {
      const etaSec = period - ((t + offset) % period);
      const away = etaSec <= 20 ? 0 : Math.max(1, Math.ceil(etaSec / 110));
      return { kind, key: kind === 'B' ? name : line + '|' + updn, name, line, updn, toward: kind === 'B' ? line : updn === '가상상행' ? '가상역 나 방면' : '가상역 가 방면', etaSec, away, seats, at: '' };
    };
    return type === 'gbus'
      ? [mk('B', '7770', '가상 종점', '', 420, 0, 11), mk('B', '88', '가상 종점', '', 660, 200, NaN), mk('B', 'M5107', '가상 종점', '', 900, 500, 23)]
      : [mk('T', '가상종점행', '가상선', '가상상행', 360, 0, NaN), mk('T', '가상기점행', '가상선', '가상하행', 480, 150, NaN), mk('T', '가상종점행', '가상선', '가상상행', 360, 180, NaN)];
  }

  g.TransitLive = { LINE, cols, fit, clean, stationName, walkMin, normalizeSubway, normalizeGbus, present, encodeFrame, decodeFrame, retime, chunks, mockRows };
})(globalThis);
