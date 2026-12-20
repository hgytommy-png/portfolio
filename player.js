(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  玩家帳號：存在 textdb.online 的共用紀錄，所有裝置都讀得到。
   *  密碼只存 SHA-256 雜湊（名稱＋密碼），不存明文。
   *  登入狀態只留在這台裝置（localStorage）。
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

  try {
    const saved = JSON.parse(localStorage.getItem(SESSION) || 'null');
    if (saved && typeof saved.name === 'string' && typeof saved.key === 'string') player = saved;
  } catch (e) {}

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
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

  function paint(message, ok) {
    btn.textContent = player ? '玩家：' + player.name : '玩家登入';
    signedIn.hidden = !player;
    form.hidden = !!player;
    if (player) whoEl.textContent = player.name;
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
      const hash = await sha256(key + ':' + pass);
      if (mode === 'register') {
        if (existing) {
          busy = false;
          paint('這個名稱已經有人用了。', false);
          nameInput.focus();
          return;
        }
        const next = [...list, { n: name, k: key, h: hash, w: Date.now() }];
        await save(next);
        player = { name, key };
        try { localStorage.setItem(SESSION, JSON.stringify(player)); } catch (e) {}
        passInput.value = '';
        busy = false;
        paint('帳號建立了，已幫你登入。', true);
      } else {
        if (!existing || existing.h !== hash) {
          busy = false;
          paint('名稱或密碼錯誤。', false);
          passInput.focus();
          return;
        }
        player = { name: existing.n, key: existing.k };
        try { localStorage.setItem(SESSION, JSON.stringify(player)); } catch (e) {}
        passInput.value = '';
        busy = false;
        paint('已登入。', true);
      }
    } catch (err) {
      busy = false;
      paint(mode === 'register' ? '建立帳號失敗，請檢查網路後再試。' : '登入失敗，請檢查網路後再試。', false);
    }
  }

  logoutBtn.addEventListener('click', () => {
    player = null;
    try { localStorage.removeItem(SESSION); } catch (e) {}
    paint('已登出。', true);
  });

  window.getPlayer = () => player;
  window.openPlayerDialog = openDialog;

  paint();
})();
