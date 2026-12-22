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
  const styleColors = $('styleColors');
  const styleBadges = $('styleBadges');
  const styleMsg = $('styleMsg');
  const styleSave = $('styleSave');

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
  let membersReady = false;
  // 留言名稱可選的顏色與徽章（顏色用 CSS 變數，淺色／深色主題各有一套）
  const PALETTE = ['violet', 'blue', 'teal', 'green', 'amber', 'pink'];
  const PALETTE_LABEL = { violet: '紫', blue: '藍', teal: '青', green: '綠', amber: '黃', pink: '粉' };
  const BADGES = ['star', 'heart'];
  const readStyle = (p) => ({
    col: PALETTE.includes(p.col) ? p.col : '',
    bdg: BADGES.includes(p.bdg) ? p.bdg : '',
  });
  const applyMembers = (list) => {
    const members = list.filter((p) => p && p.m);
    memberKeys = new Set(members.map((p) => p.k));
    memberStyles = new Map(members.map((p) => [p.k, readStyle(p)]));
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
    return arr.filter((p) => p && typeof p.n === 'string' && typeof p.k === 'string' && typeof p.h === 'string');
  }

  async function save(list) {
    const value = b64url(JSON.stringify({ p: list }));
    const res = await fetch(API + 'update/?key=' + KEY + '&value=' + value, { cache: 'no-store' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (!res.ok || !json || json.status !== 1) throw new Error('HTTP ' + res.status);
  }

  function paintMember() {
    const member = !!(player && memberKeys.has(player.key));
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
  }

  /* ---------- 會員的留言樣式：名稱顏色與徽章（存在帳號資料裡，換裝置也一樣） ---------- */
  let styleSel = { col: '', bdg: '' };
  let styleOwner = '';
  const swatches = [];

  function buildStylePicks() {
    if (!styleColors || !styleBadges) return;
    const none = document.createElement('button');
    none.type = 'button';
    none.className = 'swatch none';
    none.textContent = '預';
    none.setAttribute('aria-label', '預設（不指定顏色）');
    none.addEventListener('click', () => pickStyle('', styleSel.bdg));
    swatches.push({ col: '', btn: none });
    styleColors.append(none);
    PALETTE.forEach((col) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch mc-' + col;
      b.setAttribute('aria-label', '顏色：' + PALETTE_LABEL[col]);
      b.addEventListener('click', () => pickStyle(col, styleSel.bdg));
      swatches.push({ col, btn: b });
      styleColors.append(b);
    });
    [{ bdg: '', text: '不用徽章' }, { bdg: 'star', text: '★ 星星' }, { bdg: 'heart', text: '♥ 愛心' }].forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill thin';
      b.dataset.bdg = p.bdg;
      b.textContent = p.text;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => pickStyle(styleSel.col, p.bdg));
      styleBadges.append(b);
    });
  }

  function pickStyle(col, bdg) {
    styleSel = { col, bdg };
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
    swatches.forEach(({ col, btn }) => btn.setAttribute('aria-pressed', String(col === styleSel.col)));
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
    styleSel = me ? { col: me.col, bdg: me.bdg } : { col: '', bdg: '' };
    if (styleMsg) {
      styleMsg.textContent = '';
      styleMsg.classList.remove('ok');
    }
    paintStyle();
  }

  function paint(message, ok) {
    btn.textContent = player ? '玩家：' + player.name : '玩家登入';
    signedIn.hidden = !player;
    form.hidden = !!player;
    if (player) whoEl.textContent = player.name;
    paintMember();
    nameInput.disabled = busy;
    passInput.disabled = busy;
    loginBtn.disabled = busy;
    registerBtn.disabled = busy;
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
        const next = [...list, { n: name, k: key, h: hash, w: Date.now() }];
        await save(next);
        applyMembers(next);
        player = { name, key };
        try { localStorage.setItem(SESSION, JSON.stringify(player)); } catch (e) {}
        passInput.value = '';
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
    try { localStorage.removeItem(SESSION); } catch (e) {}
    paint(message === undefined ? '已登出。' : message, true);
  }

  ['pointerdown', 'keydown', 'scroll', 'touchstart', 'input'].forEach((ev) => {
    document.addEventListener(ev, armIdle, { passive: true, capture: true });
  });

  logoutBtn.addEventListener('click', () => doLogout('已登出。'));

  if (styleSave) {
    styleSave.addEventListener('click', async () => {
      if (!player || busy || !memberKeys.has(player.key)) return;
      styleMsg.classList.remove('ok');
      styleMsg.textContent = '儲存中…';
      styleSave.disabled = true;
      try {
        await window.savePlayerStyle(styleSel);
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
    return list.map((p) => ({ n: p.n, k: p.k, m: !!p.m }));
  };

  window.setPlayerMember = async (key, on) => {
    const list = await load();
    const next = list.map((p) => {
      if (!p || p.k !== key) return p;
      if (!on) {
        const copy = { ...p };
        delete copy.m;
        return copy;
      }
      return { ...p, m: 1 };
    });
    await save(next);
    applyMembers(next);
    paintMember();
    document.dispatchEvent(new CustomEvent('members:change'));
    return next.map((p) => ({ n: p.n, k: p.k, m: !!p.m }));
  };

  document.addEventListener('members:change', paintMember);

  // 會員儲存自己的留言樣式（只有會員能存；顏色與徽章都限於預設清單）
  window.savePlayerStyle = async (sel) => {
    if (!player) throw new Error('not signed in');
    if (!memberKeys.has(player.key)) throw new Error('not member');
    const col = PALETTE.includes(sel && sel.col) ? sel.col : '';
    const bdg = BADGES.includes(sel && sel.bdg) ? sel.bdg : '';
    const list = await load();
    const next = list.map((p) => {
      if (!p || p.k !== player.key) return p;
      const copy = { ...p };
      if (col) copy.col = col;
      else delete copy.col;
      if (bdg) copy.bdg = bdg;
      else delete copy.bdg;
      return copy;
    });
    await save(next);
    applyMembers(next);
    document.dispatchEvent(new CustomEvent('members:change'));
    return { col, bdg };
  };

  buildStylePicks();
  paint();
  if (player) armIdle();
  window.refreshMemberKeys();
})();
