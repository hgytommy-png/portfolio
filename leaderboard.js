(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  賽車紀錄排行榜：放在賽車遊戲詳情頁的評分與留言上方。
   *  紀錄存在 textdb.online 的 hgytommy-pf-lb-turbo-drift（{ r: [...] }），
   *  由賽車遊戲完賽時送出（Turbo Drift 的頁面內有送出程式）。
   *  每筆：{ k: 玩家 key, n: 名字, m: 地圖 id, mn: 地圖名稱,
   *          lap: 最快圈秒數, tot: 總時間, pos: 完賽名次, rc: 參賽數, w: 時間 }
   *  每位玩家每張地圖只留最快的一筆，排行榜依最快圈由快到慢排。
   * ------------------------------------------------------------------ */

  const API = 'https://textdb.online/';
  const KEY = 'hgytommy-pf-lb-turbo-drift';
  const $ = (id) => document.getElementById(id);
  const section = $('recordBoard');
  if (!section) return;

  const mapsEl = $('recordMaps');
  const listEl = $('recordList');
  const emptyEl = $('recordEmpty');
  const stateEl = $('recordState');

  const MAP_ORDER = ['city', 'wild', 'mountain', 'coast', 'highway', 'night'];
  const MAP_NAMES = {
    city: '街區', wild: '荒野', mountain: '山地',
    coast: '海岸', highway: '高速公路', night: '夜城',
  };
  const TOP_N = 20;

  const b64url = (text) => {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64url = (text) => {
    const p = text.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  };

  const validRec = (r) => r && typeof r.k === 'string' && typeof r.n === 'string' &&
    typeof r.m === 'string' && typeof r.lap === 'number' && isFinite(r.lap) && r.lap > 0;

  const fmtTime = (sec) => {
    if (typeof sec !== 'number' || !isFinite(sec) || sec < 0) return '--:--';
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    return m + ':' + s.toFixed(2).padStart(5, '0');
  };
  const fmtDate = (ms) => {
    const d = new Date(Number(ms) || 0);
    if (Number.isNaN(d.getTime()) || !ms) return '';
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  };

  const getMe = () => (window.getPlayer ? window.getPlayer() : null);
  const isMember = (key) => {
    if (!window.getMemberKeys) return false;
    const keys = window.getMemberKeys();
    return !!(keys && keys.has(key));
  };
  const styleOf = (key) => {
    if (!window.getMemberStyles) return null;
    const map = window.getMemberStyles();
    const st = map ? map.get(key) : null;
    return st && (st.col || st.oc || st.bdg || st.av || st.ttl) ? st : null;
  };
  const mapNameOf = (id, recs) => {
    if (MAP_NAMES[id]) return MAP_NAMES[id];
    const hit = (recs || records).find((r) => r.m === id && r.mn);
    return hit ? String(hit.mn) : String(id);
  };

  let records = [];
  let mapId = '';
  let active = false;
  let seq = 0;

  function paintMaps() {
    if (!mapsEl) return;
    mapsEl.replaceChildren();
    const ids = MAP_ORDER.slice();
    records.forEach((r) => { if (!ids.includes(r.m)) ids.push(r.m); });
    ids.forEach((id) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill thin' + (id === mapId ? ' solid' : '');
      btn.textContent = mapNameOf(id, records);
      btn.setAttribute('aria-pressed', String(id === mapId));
      btn.addEventListener('click', () => {
        if (mapId === id) return;
        mapId = id;
        paintMaps();
        renderList();
      });
      mapsEl.append(btn);
    });
  }

  function renderList() {
    if (!listEl) return;
    listEl.replaceChildren();
    const rows = records
      .filter((r) => r.m === mapId)
      .sort((a, b) => a.lap - b.lap || (Number(a.w) || 0) - (Number(b.w) || 0))
      .slice(0, TOP_N);
    if (emptyEl) {
      emptyEl.hidden = rows.length > 0;
      emptyEl.textContent = '這張地圖還沒有紀錄，跑完一場就會出現在這裡。';
    }
    const me = getMe();
    rows.forEach((r, index) => {
      const li = document.createElement('li');
      li.className = 'rb-row' + (index === 0 ? ' top1' : '') + (me && me.key === r.k ? ' me' : '');

      const rank = document.createElement('span');
      rank.className = 'rb-rank';
      rank.textContent = String(index + 1);

      const line = document.createElement('div');
      line.className = 'rb-line';

      const who = document.createElement('div');
      who.className = 'rb-who';
      const st = styleOf(r.k);
      if (window.buildAvatar) {
        const av = window.buildAvatar(r.n, st ? st.av : '', st ? st.oc : '');
        if (av) who.append(av);
      }
      const name = document.createElement('b');
      name.className = 'rb-name' + (st && st.col ? ' mc-' + st.col : '');
      name.textContent = r.n;
      who.append(name);
      if (isMember(r.k)) {
        const tag = document.createElement('span');
        tag.className = 'c-member';
        tag.textContent = '會員';
        who.append(tag);
      }

      const lap = document.createElement('span');
      lap.className = 'rb-lap';
      lap.textContent = fmtTime(r.lap);

      line.append(who, lap);

      const meta = document.createElement('div');
      meta.className = 'rb-meta';
      const bits = [];
      if (typeof r.tot === 'number' && r.tot > 0) bits.push('總時間 ' + fmtTime(r.tot));
      if (r.pos) bits.push('第 ' + r.pos + (r.rc ? ' / ' + r.rc : '') + ' 名');
      const d = fmtDate(r.w);
      if (d) bits.push(d);
      meta.textContent = bits.join(' · ');

      li.append(rank, line, meta);
      listEl.append(li);
    });
  }

  async function fetchRecords() {
    const res = await fetch(API + KEY + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = (await res.text()).trim();
    if (!raw) return [];
    let json = null;
    try { json = JSON.parse(unb64url(raw)); } catch (e) { return []; }
    return json && Array.isArray(json.r) ? json.r.filter(validRec) : [];
  }

  async function refresh() {
    if (!active) return;
    const mySeq = ++seq;
    if (stateEl) stateEl.textContent = '讀取紀錄中…';
    let list = [];
    try {
      list = await fetchRecords();
    } catch (e) {
      if (mySeq !== seq) return;
      if (stateEl) stateEl.textContent = '讀不到紀錄排行榜，請檢查網路後再試。';
      paintMaps();
      renderList();
      return;
    }
    if (mySeq !== seq) return;
    records = list;
    if (!mapId || (!MAP_ORDER.includes(mapId) && !records.some((r) => r.m === mapId))) {
      const firstWith = MAP_ORDER.find((id) => records.some((r) => r.m === id));
      mapId = firstWith || MAP_ORDER[0];
    }
    if (stateEl) stateEl.textContent = '';
    paintMaps();
    renderList();
  }

  // 切到某一款遊戲的詳情頁：賽車（標籤有「賽車」）才顯示排行榜
  window.showGameRecords = (g) => {
    const racing = !!(g && Array.isArray(g.tags) && g.tags.includes('賽車'));
    active = racing;
    section.hidden = !racing;
    if (!racing) {
      seq += 1;
      records = [];
      mapId = '';
      return;
    }
    refresh();
  };

  document.addEventListener('player:change', () => { if (active) renderList(); });
  document.addEventListener('members:change', () => { if (active) { paintMaps(); renderList(); } });

  document.dispatchEvent(new CustomEvent('records:ready'));
})();
