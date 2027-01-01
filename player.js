(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  玩家帳號：存在 textdb.online 的共用紀錄，所有裝置都讀得到。
   *  密碼只存加鹽的 PBKDF2-SHA-256 雜湊（舊帳號是 SHA-256，登入時自動升級），不存明文。
   *  登入狀態只留在這台裝置（localStorage）；閒置 30 分鐘會自動登出。
   *  會員身分（p.m: 1）跟帳號存在同一份紀錄裡，只有作者面板能開通或取消。
   * ------------------------------------------------------------------ */

  const API = 'https://textdb.online/';
  const KEY = 'hgytommy-pf-players';
  const SESSION = 'portfolio:player';

  const $ = (id) => document.getElementById(id);
  const btn = $('playerBtn');
  const dlg = $('playerDlg');
  if (!btn || !dlg) return;

  const msg = $('playerMsg');
  const form = $('playerForm');
  const nameInput = $('pName');
  const passInput = $('pPass');
  const signedIn = $('playerSignedIn');
  const whoEl = $('playerWho');
  const loginBtn = $('playerLogin');
  const registerBtn = $('playerRegister');
  const logoutBtn = $('playerLogout');
  const memberTag = $('playerMemberTag');
  const memberState = $('playerMemberState');
  const styleBox = $('playerStyle');
  const styleAvatars = $('styleAvatars');
  const styleColors = $('styleColors');
  const styleTitle = $('styleTitle');
  const styleOutlines = $('styleOutlines');
  const styleBadges = $('styleBadges');
  const styleMsg = $('styleMsg');
  const styleSave = $('styleSave');
  const pwForm = $('pwForm');
  const pwOld = $('pwOld');
  const pwNew = $('pwNew');
  const pwNew2 = $('pwNew2');
  const pwMsg = $('pwMsg');
  const pwSave = $('pwSave');
  const applyBox = $('applyBox');
  const applyTime = $('applyTime');
  const applyMsg = $('applyMsg');
  const applyBtn = $('applyBtn');
  const inboxBox = $('inboxBox');
  const inboxList = $('inboxList');
  const inboxState = $('inboxState');
  const inboxNew = $('inboxNew');

  function clearPwForm(message) {
    if (pwOld) pwOld.value = '';
    if (pwNew) pwNew.value = '';
    if (pwNew2) pwNew2.value = '';
    if (pwMsg) {
      pwMsg.textContent = message || '';
      pwMsg.classList.remove('ok');
    }
  }

  // 改密碼：先確認舊密碼，再存新的加鹽 PBKDF2 雜湊（其他裝置要用新密碼登入）
  if (pwForm) {
    pwForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!player || busy) return;
      const oldPass = pwOld.value;
      const newPass = pwNew.value;
      const again = pwNew2.value;
      pwMsg.classList.remove('ok');
      if (!oldPass) { pwMsg.textContent = '請輸入舊密碼。'; pwOld.focus(); return; }
      if (newPass.length < 6) { pwMsg.textContent = '新密碼至少 6 個字。'; pwNew.focus(); return; }
      if (newPass !== again) { pwMsg.textContent = '兩次新密碼不一樣。'; pwNew2.focus(); return; }
      if (!window.crypto || !crypto.subtle) { pwMsg.textContent = '要在 https 的頁面才能改密碼。'; return; }
      busy = true;
      pwSave.disabled = true;
      pwMsg.textContent = '更新密碼中…';
      try {
        const list = await load();
        const existing = list.find((p) => p.k === player.key);
        const ok = existing ? await matchPassword(player.key + ':' + oldPass, existing.h) : false;
        if (!ok) {
          pwMsg.textContent = '舊密碼不對。';
          pwOld.focus();
          return;
        }
        const hash = await newPasswordHash(player.key + ':' + newPass);
        const next = list.map((p) => (p.k === player.key ? { ...p, h: hash } : p));
        await save(next);
        applyMembers(next);
        document.dispatchEvent(new CustomEvent('members:change'));
        clearPwForm();
        pwMsg.textContent = '密碼已更新，其他裝置要用新密碼登入。';
        pwMsg.classList.add('ok');
      } catch (e) {
        pwMsg.textContent = '更新失敗，請檢查網路後再試。';
      } finally {
        busy = false;
        pwSave.disabled = false;
      }
    });
  }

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

  const norm = (name) => name.trim().toLowerCase();

  let player = null;
  let busy = false;

  /* 會員身分：跟帳號一起存在共用資料裡（p.m = 1），只有作者面板能開通 */
  let memberKeys = new Set();
  let memberStyles = new Map();
  let playerIndex = new Map();
  let membersReady = false;
  // 留言名稱可選的顏色與徽章（顏色用 CSS 變數，淺色／深色主題各有一套）
  const PALETTE = ['violet', 'blue', 'teal', 'green', 'amber', 'pink'];
  const PALETTE_LABEL = { violet: '紫', blue: '藍', teal: '青', green: '綠', amber: '黃', pink: '粉' };
  const BADGES = ['star', 'heart'];
  // 會員頭像：12 個內建圖示（色塊＋簡單白色圖案），存在帳號資料的 av
  const AVATARS = [
    { id: 'star', label: '紫星', bg: '#7c5cff', shape: '<path d="M12 4.4l2.5 5.2 5.7.7-4.2 3.9 1.1 5.7L12 17l-5.1 2.9 1.1-5.7-4.2-3.9 5.7-.7z" fill="#fff"/>' },
    { id: 'heart', label: '粉心', bg: '#e0508f', shape: '<path d="M12 19.2S5 14.9 5 9.8C5 7.7 6.7 6.4 8.4 6.4c1.4 0 2.7.8 3.6 2 .9-1.2 2.2-2 3.6-2C17.3 6.4 19 7.7 19 9.8c0 5.1-7 9.4-7 9.4z" fill="#fff"/>' },
    { id: 'moon', label: '藍月', bg: '#4f6bd5', shape: '<circle cx="12" cy="12" r="7.2" fill="#fff"/><circle cx="15.2" cy="10" r="6.2" fill="{bg}"/>' },
    { id: 'sun', label: '黃日', bg: '#e0a012', shape: '<circle cx="12" cy="12" r="3.8" fill="#fff"/><g stroke="#fff" stroke-width="1.8" stroke-linecap="round" fill="none"><path d="M12 4.6v2M12 17.4v2M4.6 12h2M17.4 12h2M6.8 6.8l1.4 1.4M15.8 15.8l1.4 1.4M17.2 6.8l-1.4 1.4M8.2 15.8l-1.4 1.4"/></g>' },
    { id: 'bolt', label: '橘電', bg: '#f06a3a', shape: '<path d="M13.4 4.4L6.8 13h4.2l-1 6.6L16.8 11h-4.2z" fill="#fff"/>' },
    { id: 'drop', label: '青滴', bg: '#0fa3b5', shape: '<path d="M12 4.4c3.4 4 5.4 6.6 5.4 9.3a5.4 5.4 0 01-10.8 0c0-2.7 2-5.3 5.4-9.3z" fill="#fff"/>' },
    { id: 'leaf', label: '綠葉', bg: '#2f9e5f', shape: '<path d="M6.4 17.6C6.4 11 10 6.5 17.6 6.4c0 7.6-4.5 11.2-11.2 11.2z" fill="#fff"/><path d="M7.2 16.8L14.6 9.4" stroke="{bg}" stroke-width="1.6" stroke-linecap="round"/>' },
    { id: 'cloud', label: '灰雲', bg: '#64748b', shape: '<g fill="#fff"><circle cx="9" cy="13" r="3.4"/><circle cx="13" cy="10.8" r="4"/><circle cx="16" cy="13.4" r="2.8"/><rect x="8" y="13" width="9" height="3.6" rx="1.8"/></g>' },
    { id: 'note', label: '紫音', bg: '#c026a8', shape: '<g fill="#fff"><circle cx="9.4" cy="16" r="2.6"/><rect x="11.3" y="5.4" width="1.9" height="10.6"/><path d="M13.2 5.4l4 1.2v2.6l-4-1.2z"/></g>' },
    { id: 'flame', label: '紅焰', bg: '#d63b2f', shape: '<path d="M12 4.6c2.8 3 5 5.4 5 8.8a5 5 0 01-10 0c0-1.8 1-3 2-4 .2 1.3.9 2 1.6 2-.4-2.4-.2-4.6 1.4-6.8z" fill="#fff"/>' },
    { id: 'peak', label: '褐山', bg: '#8a6a4a', shape: '<path d="M4.2 17.6l4.6-8.2 3 4.6 1.7-2.5 6.3 6.1z" fill="#fff"/>' },
    { id: 'bloom', label: '綠花', bg: '#6b8f1f', shape: '<g fill="#fff"><circle cx="12" cy="8.2" r="2.8"/><circle cx="12" cy="15.8" r="2.8"/><circle cx="8.2" cy="12" r="2.8"/><circle cx="15.8" cy="12" r="2.8"/></g><circle cx="12" cy="12" r="2.2" fill="{bg}"/>' },
  ];
  const AVATAR_IDS = AVATARS.map((a) => a.id);
  const readStyle = (p) => ({
    col: PALETTE.includes(p.col) ? p.col : '',
    oc: PALETTE.includes(p.oc) ? p.oc : '',
    bdg: BADGES.includes(p.bdg) ? p.bdg : '',
    av: AVATAR_IDS.includes(p.av) ? p.av : '',
    ttl: Array.from(String(p.ttl == null ? '' : p.ttl).trim()).slice(0, 8).join(''),
  });
  // 名字左邊的頭像：會員挑了就用內建頭像，其他一律用名字的第一個字
  const initialOf = (name) => {
    const s = String(name == null ? '' : name).trim();
    if (!s) return '?';
    return [...s][0].toUpperCase();
  };
  function avatarEl(name, avId, oc) {
    const av = AVATARS.find((a) => a.id === avId);
    const el = document.createElement('span');
    el.className = 'av' + (av ? '' : ' av-init');
    // 會員自選的頭像外框（沒選或不是會員就沒有）
    if (PALETTE.includes(oc)) el.classList.add('oc-' + oc);
    el.setAttribute('aria-hidden', 'true');
    if (av) {
      el.innerHTML = '<svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="12" fill="' + av.bg + '"/>' +
        av.shape.replace(/\{bg\}/g, av.bg) + '</svg>';
    } else {
      el.textContent = initialOf(name);
    }
    return el;
  }
  window.buildAvatar = avatarEl;
  window.getAvatarList = () => AVATARS;
  const readReq = (p) => (p && p.req && typeof p.req === 'object')
    ? { w: Number(p.req.w) || 0, h: Math.max(0, Number(p.req.h) || 0) }
    : null;
  // 信箱：每個帳號都有 inbox 陣列，收系統通知（例如升級會員）；r: 1 表示已讀
  const INBOX_MAX = 50;
  const readInbox = (p) => {
    const list = p && Array.isArray(p.inbox) ? p.inbox : [];
    return list.filter((n) => n && typeof n.t === 'string').slice(-INBOX_MAX).map((n) => ({
      t: n.t, at: Number(n.at) || 0, r: n.r ? 1 : 0,
    }));
  };
  const withInbox = (p) => ({ ...p, inbox: readInbox(p) });
  let myInbox = [];
  const fmtWhen = (ms) => {
    if (!ms) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  const applyMembers = (list) => {
    const members = list.filter((p) => p && p.m);
    memberKeys = new Set(members.map((p) => p.k));
    memberStyles = new Map(members.map((p) => [p.k, readStyle(p)]));
    // 玩家小卡用：每個帳號的名稱、加入時間、會員與樣式（不含密碼雜湊）
    playerIndex = new Map(list.filter((p) => p && typeof p.k === 'string').map((p) => [p.k, {
      n: p.n, k: p.k, w: typeof p.w === 'number' ? p.w : 0, m: !!p.m, req: readReq(p), ...readStyle(p),
    }]));
    const me = player ? list.find((p) => p && p.k === player.key) : null;
    myInbox = me ? readInbox(me) : [];
    membersReady = true;
  };

  try {
    const saved = JSON.parse(localStorage.getItem(SESSION) || 'null');
    if (saved && typeof saved.name === 'string' && typeof saved.key === 'string') player = saved;
  } catch (e) {}

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- 密碼雜湊：新帳號用加鹽 PBKDF2-SHA-256；舊的單次 SHA-256 登入時自動升級 ---------- */
  const PBKDF2_ITER = 150000;
  const PBKDF2_PREFIX = 'pbkdf2$';
  const isPbkdf2 = (h) => typeof h === 'string' && h.startsWith(PBKDF2_PREFIX);
  const b64uBytes = (bytes) => {
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64uBytes = (text) => {
    const p = String(text).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(p + '='.repeat((4 - p.length % 4) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  };
  async function pbkdf2(text, salt, iter) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(text), 'PBKDF2', false, ['deriveBits']);
    const buf = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
    return b64uBytes(new Uint8Array(buf));
  }
  async function newPasswordHash(text) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return PBKDF2_PREFIX + PBKDF2_ITER + '$' + b64uBytes(salt) + '$' + (await pbkdf2(text, salt, PBKDF2_ITER));
  }
  const sameText = (a, b) => {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  };
  async function matchPassword(text, stored) {
    if (typeof stored !== 'string' || !stored) return false;
    if (isPbkdf2(stored)) {
      const parts = stored.split('$');
      const iter = Number(parts[1]);
      if (parts.length !== 4 || !iter || iter > 2000000) return false;
      try { return sameText(await pbkdf2(text, unb64uBytes(parts[2]), iter), parts[3]); } catch (e) { return false; }
    }
    return sameText(await sha256(text), stored);
  }

  async function load() {
    const res = await fetch(API + KEY + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = (await res.text()).trim();
    if (!raw) return [];
    let json = null;
    try { json = JSON.parse(unb64url(raw)); } catch (e) { return []; }
    const arr = json && Array.isArray(json.p) ? json.p : [];
    return arr.filter((p) => p && typeof p.n === 'string' && typeof p.k === 'string' && typeof p.h === 'string')
      .map(withInbox);
  }

  async function save(list) {
    // 每個帳號都帶 inbox 欄位（舊帳號沒有就補上空陣列）
    const value = b64url(JSON.stringify({ p: list.map(withInbox) }));
    const res = await fetch(API + 'update/?key=' + KEY + '&value=' + value, { cache: 'no-store' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (!res.ok || !json || json.status !== 1) throw new Error('HTTP ' + res.status);
  }

  function paintMember() {
    const member = !!(player && memberKeys.has(player.key));
    paintTopbar();
    if (memberTag) memberTag.hidden = !member;
    if (memberState) {
      if (!player) memberState.textContent = '';
      else if (!membersReady) memberState.textContent = '正在確認會員身分…';
      else memberState.textContent = member ? '會員：留言的名字旁會顯示「會員」徽章。' : '一般玩家帳號。';
    }
    if (member) {
      if (styleOwner !== player.key) syncStyle();
      else paintStyle();
    } else if (styleBox) {
      styleBox.hidden = true;
      styleOwner = '';
    }
    paintApply();
    paintInbox();
  }

  /* ---------- 遊玩時間與會員申請：遊戲頁的 playtime.js 把累計秒數記在這台裝置 ---------- */
  const PLAYTIME = 'portfolio:playtime';
  const APPLY_NEED = 10 * 3600;
  function playSeconds(key) {
    try {
      const map = JSON.parse(localStorage.getItem(PLAYTIME) || '{}');
      const sec = map && typeof map === 'object' ? Number(map[key]) : 0;
      return sec > 0 ? Math.min(sec, 24 * 3600 * 365) : 0;
    } catch (e) { return 0; }
  }
  function fmtDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h && m) return h + ' 小時 ' + m + ' 分';
    if (h) return h + ' 小時';
    if (m) return m + ' 分鐘';
    return '不到 1 分鐘';
  }
  function paintApply() {
    if (!applyBox) return;
    const member = !!(player && memberKeys.has(player.key));
    const show = !!(player && membersReady && !member);
    applyBox.hidden = !show;
    if (!show) return;
    const sec = playSeconds(player.key);
    const acc = playerIndex.get(player.key);
    const req = acc ? acc.req : null;
    if (applyTime) applyTime.textContent = '這台裝置的遊玩時間：' + fmtDuration(sec) + '（滿 10 小時可以申請會員）。';
    if (req) {
      if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = '已申請'; }
      if (applyMsg) {
        applyMsg.textContent = req.h ? '已向作者申請會員（遊玩 ' + req.h + ' 小時），等作者審核。' : '已向作者申請會員，等作者審核。';
        applyMsg.classList.remove('ok');
      }
    } else if (sec < APPLY_NEED) {
      if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = '申請會員'; }
      if (applyMsg) {
        applyMsg.textContent = '還差 ' + fmtDuration(APPLY_NEED - sec) + '，遊玩滿 10 小時才能申請。';
        applyMsg.classList.remove('ok');
      }
    } else {
      if (applyBtn) { applyBtn.disabled = busy; applyBtn.textContent = '申請會員'; }
      if (applyMsg) {
        applyMsg.textContent = '已符合資格，按「申請會員」送出。';
        applyMsg.classList.remove('ok');
      }
    }
  }

  /* ---------- 會員的留言樣式：頭像、名稱顏色、徽章與頭像外框（存在帳號資料裡，換裝置也一樣） ---------- */
  let styleSel = { col: '', oc: '', bdg: '', av: '', ttl: '' };
  let styleOwner = '';
  const swatches = [];
  const outlinePicks = [];
  const avatarPicks = [];

  function buildStylePicks() {
    if (!styleColors || !styleBadges) return;
    if (styleAvatars) {
      const none = document.createElement('button');
      none.type = 'button';
      none.className = 'avatar-pick none';
      const noneAv = document.createElement('span');
      noneAv.className = 'av av-init';
      noneAv.setAttribute('aria-hidden', 'true');
      noneAv.textContent = '預';
      none.append(noneAv);
      none.setAttribute('aria-label', '頭像：預設（名字首字）');
      none.addEventListener('click', () => pickStyle(styleSel.col, styleSel.oc, styleSel.bdg, ''));
      avatarPicks.push({ id: '', btn: none });
      styleAvatars.append(none);
      AVATARS.forEach((av) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'avatar-pick';
        b.setAttribute('aria-label', '頭像：' + av.label);
        b.setAttribute('aria-pressed', 'false');
        b.append(avatarEl(av.label, av.id));
        b.addEventListener('click', () => pickStyle(styleSel.col, styleSel.oc, styleSel.bdg, av.id));
        avatarPicks.push({ id: av.id, btn: b });
        styleAvatars.append(b);
      });
    }
    const none = document.createElement('button');
    none.type = 'button';
    none.className = 'swatch none';
    none.textContent = '預';
    none.setAttribute('aria-label', '預設（不指定顏色）');
    none.addEventListener('click', () => pickStyle('', styleSel.oc, styleSel.bdg, styleSel.av));
    swatches.push({ col: '', btn: none });
    styleColors.append(none);
    PALETTE.forEach((col) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch mc-' + col;
      b.setAttribute('aria-label', '顏色：' + PALETTE_LABEL[col]);
      b.addEventListener('click', () => pickStyle(col, styleSel.oc, styleSel.bdg, styleSel.av));
      swatches.push({ col, btn: b });
      styleColors.append(b);
    });
    if (styleOutlines) {
      const noRing = document.createElement('button');
      noRing.type = 'button';
      noRing.className = 'swatch none';
      noRing.textContent = '無';
      noRing.setAttribute('aria-label', '頭像外框：不加外框');
      noRing.addEventListener('click', () => pickStyle(styleSel.col, '', styleSel.bdg, styleSel.av));
      outlinePicks.push({ oc: '', btn: noRing });
      styleOutlines.append(noRing);
      PALETTE.forEach((oc) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'swatch ring mc-' + oc;
        b.setAttribute('aria-label', '頭像外框：' + PALETTE_LABEL[oc]);
        b.addEventListener('click', () => pickStyle(styleSel.col, oc, styleSel.bdg, styleSel.av));
        outlinePicks.push({ oc, btn: b });
        styleOutlines.append(b);
      });
    }
    [{ bdg: '', text: '不用徽章' }, { bdg: 'star', text: '★ 星星' }, { bdg: 'heart', text: '♥ 愛心' }].forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill thin';
      b.dataset.bdg = p.bdg;
      b.textContent = p.text;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => pickStyle(styleSel.col, styleSel.oc, p.bdg, styleSel.av));
      styleBadges.append(b);
    });
  }

  function pickStyle(col, oc, bdg, av) {
    styleSel = { col, oc, bdg, av, ttl: styleTitle ? styleTitle.value : styleSel.ttl };
    if (styleMsg) {
      styleMsg.textContent = '';
      styleMsg.classList.remove('ok');
    }
    paintStyle();
  }

  function paintStyle() {
    const member = !!(player && memberKeys.has(player.key));
    if (styleBox) styleBox.hidden = !member;
    if (!member) return;
    avatarPicks.forEach(({ id, btn }) => btn.setAttribute('aria-pressed', String(id === styleSel.av)));
    swatches.forEach(({ col, btn }) => btn.setAttribute('aria-pressed', String(col === styleSel.col)));
    outlinePicks.forEach(({ oc, btn }) => btn.setAttribute('aria-pressed', String(oc === styleSel.oc)));
    if (styleBadges) {
      [...styleBadges.children].forEach((b) => {
        const on = (b.dataset.bdg || '') === styleSel.bdg;
        b.setAttribute('aria-pressed', String(on));
        b.classList.toggle('solid', on);
      });
    }
    if (styleSave) styleSave.disabled = busy;
  }

  function syncStyle() {
    const me = player ? memberStyles.get(player.key) : null;
    styleOwner = player ? player.key : '';
    styleSel = me
      ? { col: me.col, oc: me.oc, bdg: me.bdg, av: me.av, ttl: me.ttl }
      : { col: '', oc: '', bdg: '', av: '', ttl: '' };
    if (styleTitle) styleTitle.value = styleSel.ttl;
    if (styleMsg) {
      styleMsg.textContent = '';
      styleMsg.classList.remove('ok');
    }
    paintStyle();
  }

  // 信箱：列出這個帳號收到的系統通知（最新在上面）
  function paintInbox() {
    if (inboxBox) inboxBox.hidden = !player;
    if (!player || !inboxList) return;
    const unread = myInbox.filter((n) => !n.r).length;
    if (inboxNew) {
      inboxNew.hidden = unread === 0;
      inboxNew.textContent = unread ? '新 ' + unread + ' 則' : '';
    }
    const items = myInbox.slice().reverse();
    inboxList.replaceChildren();
    items.forEach((n) => {
      const li = document.createElement('li');
      if (!n.r) li.className = 'unread';
      const text = document.createElement('p');
      text.className = 'inbox-text';
      text.textContent = n.t;
      const time = document.createElement('span');
      time.className = 'inbox-time';
      time.textContent = fmtWhen(n.at);
      li.append(text, time);
      inboxList.append(li);
    });
    if (inboxState) inboxState.textContent = items.length ? '' : '目前沒有通知。';
  }

  // 打開帳號面板時重新讀一次帳號資料：新的通知（例如剛升級會員）會出現，並把未讀標成已讀
  async function syncInbox() {
    if (!player) { paintInbox(); return; }
    try {
      const list = await load();
      let next = list;
      let changed = false;
      next = list.map((p) => {
        if (!p || p.k !== player.key) return p;
        const inbox = readInbox(p);
        if (!inbox.some((n) => !n.r)) return p;
        changed = true;
        return { ...p, inbox: inbox.map((n) => (n.r ? n : { ...n, r: 1 })) };
      });
      if (changed) await save(next);
      applyMembers(changed ? next : list);
      paintMember();
    } catch (e) {
      // 讀不到時沿用目前畫面
    }
    paintInbox();
  }

  // 右上角的玩家標籤：名字左邊帶頭像（會員挑的，或名字首字），有未讀通知時多一顆提示
  function paintTopbar() {
    if (!player) {
      btn.textContent = '玩家登入';
      return;
    }
    const st = memberStyles.get(player.key);
    // 會員有填稱號時，右上角標籤在名字後面顯示「・稱號」；沒填就維持原樣
    const ttl = st && st.ttl ? '・' + st.ttl : '';
    const nodes = [
      avatarEl(player.name, st ? st.av : '', st ? st.oc : ''),
      document.createTextNode('玩家：' + player.name + ttl),
    ];
    const unread = myInbox.filter((n) => !n.r).length;
    if (unread) {
      const badge = document.createElement('span');
      badge.className = 'inbox-badge';
      badge.textContent = '✉ ' + unread;
      badge.setAttribute('aria-label', '有 ' + unread + ' 則新通知');
      nodes.push(badge);
    }
    btn.replaceChildren(...nodes);
  }

  let myCommentsFor = '';

  function paint(message, ok) {
    paintTopbar();
    signedIn.hidden = !player;
    form.hidden = !!player;
    if (player) whoEl.textContent = player.name;
    paintMember();
    nameInput.disabled = busy;
    passInput.disabled = busy;
    loginBtn.disabled = busy;
    registerBtn.disabled = busy;
    // 帳號面板打開且登入玩家變了（或剛登入）才重新讀取「我的留言」，避免每次重畫都抓 17 款
    if (!player) myCommentsFor = '';
    else if (dlg.open && myCommentsFor !== player.key) {
      myCommentsFor = player.key;
      if (window.renderMyComments) window.renderMyComments();
    }
    if (message !== undefined) {
      msg.textContent = message;
      msg.classList.toggle('ok', !!ok);
    }
    document.dispatchEvent(new CustomEvent('player:change', { detail: player }));
  }

  function openDialog() {
    paint();
    if (!dlg.open) dlg.showModal();
    if (!player) nameInput.focus();
    // 每次打開帳號面板都重新讀一次「我的留言」（剛留完言再打開才看得到新的）
    if (player && window.renderMyComments) {
      myCommentsFor = player.key;
      window.renderMyComments();
    }
    // 順便收信：讀一次帳號資料，看有沒有新的系統通知
    if (player) syncInbox();
  }

  btn.addEventListener('click', openDialog);
  $('playerClose').addEventListener('click', () => dlg.close());

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    access('login');
  });

  registerBtn.addEventListener('click', () => access('register'));

  async function access(mode) {
    if (busy) return;
    const name = nameInput.value.trim();
    const pass = passInput.value;
    if (name.length < 3 || name.length > 16) {
      paint('名稱要 3～16 個字。', false);
      nameInput.focus();
      return;
    }
    if (mode === 'register' && pass.length < 6) {
      paint('密碼至少 6 個字。', false);
      passInput.focus();
      return;
    }
    if (!pass) {
      paint('請填密碼。', false);
      passInput.focus();
      return;
    }
    if (!window.crypto || !crypto.subtle) {
      paint('要在 https 的頁面才能登入。', false);
      return;
    }

    busy = true;
    paint(mode === 'register' ? '建立帳號中…' : '登入中…', false);
    try {
      const list = await load();
      const key = norm(name);
      const existing = list.find((p) => p.k === key);
      if (mode === 'register') {
        if (existing) {
          busy = false;
          paint('這個名稱已經有人用了。', false);
          nameInput.focus();
          return;
        }
        const hash = await newPasswordHash(key + ':' + pass);
        const next = [...list, { n: name, k: key, h: hash, w: Date.now(), inbox: [] }];
        await save(next);
        player = { name, key };
        applyMembers(next);
        try { localStorage.setItem(SESSION, JSON.stringify(player)); } catch (e) {}
        passInput.value = '';
        clearPwForm();
        busy = false;
        armIdle();
        paint('帳號建立了，已幫你登入。', true);
      } else {
        const ok = existing ? await matchPassword(key + ':' + pass, existing.h) : false;
        if (!ok) {
          busy = false;
          paint('名稱或密碼錯誤。', false);
          passInput.focus();
          return;
        }
        // 舊的單次 SHA-256：登入成功後改存加鹽 PBKDF2（升級失敗不擋登入）
        if (!isPbkdf2(existing.h)) {
          try {
            const upgraded = await newPasswordHash(key + ':' + pass);
            await save(list.map((p) => (p.k === key ? { ...p, h: upgraded } : p)));
          } catch (e) {}
        }
        player = { name: existing.n, key: existing.k };
        applyMembers(list);
        try { localStorage.setItem(SESSION, JSON.stringify(player)); } catch (e) {}
        passInput.value = '';
        clearPwForm();
        busy = false;
        armIdle();
        paint('已登入。', true);
      }
    } catch (err) {
      busy = false;
      paint(mode === 'register' ? '建立帳號失敗，請檢查網路後再試。' : '登入失敗，請檢查網路後再試。', false);
    }
  }

  /* ---------- 防盜：閒置 30 分鐘自動登出 ---------- */
  const IDLE_MS = 30 * 60 * 1000;
  let idleTimer = 0;

  function armIdle() {
    clearTimeout(idleTimer);
    if (!player) return;
    idleTimer = setTimeout(() => { if (player) doLogout('閒置 30 分鐘，已自動登出。'); }, IDLE_MS);
  }

  function doLogout(message) {
    clearTimeout(idleTimer);
    player = null;
    myInbox = [];
    try { localStorage.removeItem(SESSION); } catch (e) {}
    clearPwForm();
    paint(message === undefined ? '已登出。' : message, true);
  }

  ['pointerdown', 'keydown', 'scroll', 'touchstart', 'input'].forEach((ev) => {
    document.addEventListener(ev, armIdle, { passive: true, capture: true });
  });

  logoutBtn.addEventListener('click', () => doLogout('已登出。'));

  if (applyBtn) {
    applyBtn.addEventListener('click', async () => {
      if (!player || busy) return;
      applyBtn.disabled = true;
      applyBtn.textContent = '申請中…';
      if (applyMsg) { applyMsg.textContent = ''; applyMsg.classList.remove('ok'); }
      try {
        await window.applyMembership();
      } catch (e) {
        applyBtn.disabled = false;
        applyBtn.textContent = '申請會員';
        if (applyMsg) {
          applyMsg.textContent = e && e.message === 'too soon'
            ? '這台裝置的遊玩時間還沒滿 10 小時。'
            : '申請失敗，請檢查網路後再試。';
          applyMsg.classList.remove('ok');
        }
      }
    });
  }

  if (styleSave) {
    styleSave.addEventListener('click', async () => {
      if (!player || busy || !memberKeys.has(player.key)) return;
      styleMsg.classList.remove('ok');
      styleMsg.textContent = '儲存中…';
      styleSave.disabled = true;
      try {
        styleSel = { ...styleSel, ttl: styleTitle ? styleTitle.value : '' };
        const saved = await window.savePlayerStyle(styleSel);
        styleSel = { ...styleSel, ...saved };
        if (styleTitle) styleTitle.value = styleSel.ttl;
        styleMsg.textContent = '樣式已儲存，留言馬上換成新的樣子。';
        styleMsg.classList.add('ok');
      } catch (e) {
        styleMsg.textContent = '儲存失敗，請檢查網路後再試。';
      } finally {
        styleSave.disabled = false;
        paintStyle();
      }
    });
  }

  window.getPlayer = () => player;
  window.openPlayerDialog = openDialog;

  /* ---------- 會員：留言區讀徽章與樣式、作者面板開通／取消 ---------- */
  window.getMemberKeys = () => memberKeys;
  window.getMemberStyles = () => memberStyles;
  window.getPlayerAccount = (name) => playerIndex.get(String(name == null ? '' : name).trim().toLowerCase()) || null;

  window.refreshMemberKeys = async () => {
    try {
      applyMembers(await load());
      paintMember();
      document.dispatchEvent(new CustomEvent('members:change'));
    } catch (e) {}
    return memberKeys;
  };

  // 作者面板列出的帳號清單（只有名稱與會員與否對外；雜湊留在模組裡）
  window.loadPlayerAccounts = async () => {
    const list = await load();
    applyMembers(list);
    paintMember();
    return list.map((p) => ({ n: p.n, k: p.k, m: !!p.m, req: readReq(p) }));
  };

  window.setPlayerMember = async (key, on) => {
    const list = await load();
    if (!list.some((p) => p && p.k === key)) throw new Error('account missing');
    const next = list.map((p) => {
      if (!p || p.k !== key) return p;
      const copy = { ...p };
      delete copy.req;
      if (!on) {
        delete copy.m;
      } else {
        const wasMember = !!p.m;
        copy.m = 1;
        // 一般帳號升級成會員時，在對方的信箱放一則系統通知
        if (!wasMember) {
          copy.inbox = [...readInbox(p), {
            t: '你已升級為會員！可以在「玩家登入」的帳號面板設定留言的頭像、顏色、徽章與稱號。',
            at: Date.now(),
            r: 0,
          }];
        }
      }
      return copy;
    });
    await save(next);
    applyMembers(next);
    paintMember();
    document.dispatchEvent(new CustomEvent('members:change'));
    return next.map((p) => ({ n: p.n, k: p.k, m: !!p.m, req: readReq(p) }));
  };

  // 一般玩家申請會員：遊玩時間（這台裝置）滿 10 小時，把申請記在帳號資料的 req
  window.applyMembership = async () => {
    if (!player) throw new Error('not signed in');
    if (memberKeys.has(player.key)) return;
    const sec = playSeconds(player.key);
    if (sec < APPLY_NEED) throw new Error('too soon');
    const list = await load();
    const existing = list.find((p) => p && p.k === player.key);
    if (!existing) throw new Error('account missing');
    if (existing.m || existing.req) return;
    const req = { w: Date.now(), h: Number((sec / 3600).toFixed(1)) };
    const next = list.map((p) => (p && p.k === player.key ? { ...p, req } : p));
    await save(next);
    applyMembers(next);
    paintMember();
    document.dispatchEvent(new CustomEvent('members:change'));
  };

  // 作者婉拒會員申請：只清掉申請紀錄，一般帳號留著不升格（玩家可以再申請）
  window.declineMembership = async (key) => {
    const list = await load();
    if (!list.some((p) => p && p.k === key)) throw new Error('account missing');
    const next = list.map((p) => {
      if (!p || p.k !== key) return p;
      const copy = { ...p };
      delete copy.req;
      return copy;
    });
    await save(next);
    applyMembers(next);
    paintMember();
    document.dispatchEvent(new CustomEvent('members:change'));
    return next.map((p) => ({ n: p.n, k: p.k, m: !!p.m, req: readReq(p) }));
  };

  // 作者刪除玩家帳號：從共用帳號資料移除，之後不能用原本的名稱密碼登入
  window.deletePlayerAccount = async (key) => {
    const list = await load();
    if (!list.some((p) => p && p.k === key)) throw new Error('account missing');
    const next = list.filter((p) => p && p.k !== key);
    await save(next);
    applyMembers(next);
    if (player && player.key === key) doLogout('帳號已被作者刪除。');
    else paintMember();
    document.dispatchEvent(new CustomEvent('members:change'));
    return next.map((p) => ({ n: p.n, k: p.k, m: !!p.m, req: readReq(p) }));
  };

  document.addEventListener('members:change', paintMember);

  // 會員儲存自己的留言樣式（只有會員能存；頭像、顏色、徽章與稱號都限於預設格式）
  window.savePlayerStyle = async (sel) => {
    if (!player) throw new Error('not signed in');
    if (!memberKeys.has(player.key)) throw new Error('not member');
    const col = PALETTE.includes(sel && sel.col) ? sel.col : '';
    const oc = PALETTE.includes(sel && sel.oc) ? sel.oc : '';
    const bdg = BADGES.includes(sel && sel.bdg) ? sel.bdg : '';
    const av = AVATAR_IDS.includes(sel && sel.av) ? sel.av : '';
    const ttl = Array.from(String(sel && sel.ttl == null ? '' : sel.ttl).trim()).slice(0, 8).join('');
    const list = await load();
    if (!list.some((p) => p && p.k === player.key)) throw new Error('account missing');
    const next = list.map((p) => {
      if (!p || p.k !== player.key) return p;
      const copy = { ...p };
      if (col) copy.col = col;
      else delete copy.col;
      if (oc) copy.oc = oc;
      else delete copy.oc;
      if (bdg) copy.bdg = bdg;
      else delete copy.bdg;
      if (av) copy.av = av;
      else delete copy.av;
      if (ttl) copy.ttl = ttl;
      else delete copy.ttl;
      return copy;
    });
    await save(next);
    applyMembers(next);
    document.dispatchEvent(new CustomEvent('members:change'));
    return { col, oc, bdg, av, ttl };
  };

  buildStylePicks();
  paint();
  if (player) armIdle();
  window.refreshMemberKeys();
})();
