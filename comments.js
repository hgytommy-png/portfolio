(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  遊戲留言區：存在 textdb.online（免費文字 API），所有訪客共用同一份。
   *  每款遊戲一個 key，內容用 base64url 包起來（網址裡只會有英數字）。
   * ------------------------------------------------------------------ */

  const PREFIX = 'hgytommy-pf-c-';
  const API = 'https://textdb.online/';

  const $ = (id) => document.getElementById(id);
  const dlg = $('commentsDlg');
  if (!dlg) return;

  const forEl = $('commentsFor');
  const form = $('commentForm');
  const nameInput = $('cName');
  const textInput = $('cText');
  const msg = $('commentMsg');
  const listEl = $('commentList');
  const emptyEl = $('commentEmpty');
  const sendBtn = $('commentSend');

  let currentKey = '';
  let items = [];
  let loadSeq = 0;
  let sending = false;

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

  function gameKey(g) {
    let base = '';
    if (g.path) base = String(g.path).replace(/^作品\//, '');
    else if (g.url) base = String(g.url).replace(/^https?:\/\//i, '');
    base = base.replace(/^\/+|\/+$/g, '').replace(/\/index\.html?$/i, '');
    base = base.replace(/[^0-9A-Za-z_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
    if (!base) {
      let h = 0;
      for (const ch of String(g.title || 'game')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
      base = 'g' + h.toString(36);
    }
    return PREFIX + base.slice(0, 40);
  }

  async function load(key) {
    const res = await fetch(API + key + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = (await res.text()).trim();
    if (!raw) return [];
    let json = null;
    try { json = JSON.parse(unb64url(raw)); } catch (e) { return []; }
    const arr = json && Array.isArray(json.c) ? json.c : [];
    return arr.filter((c) => c && typeof c.n === 'string' && typeof c.t === 'string' && typeof c.w === 'number');
  }

  async function save(key, comments) {
    const value = b64url(JSON.stringify({ c: comments }));
    const res = await fetch(API + 'update/?key=' + encodeURIComponent(key) + '&value=' + value, { cache: 'no-store' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (!res.ok || !json || json.status !== 1) throw new Error('HTTP ' + res.status);
  }

  const when = (w) => {
    const d = new Date(w);
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };

  function renderList() {
    listEl.replaceChildren();
    const sorted = [...items].sort((a, b) => b.w - a.w);
    emptyEl.hidden = sorted.length > 0;
    sorted.forEach((c) => {
      const li = document.createElement('li');
      const head = document.createElement('div');
      head.className = 'c-head';
      const b = document.createElement('b');
      b.textContent = c.n;
      const time = document.createElement('time');
      time.textContent = when(c.w);
      head.append(b, time);
      const p = document.createElement('p');
      p.textContent = c.t;
      li.append(head, p);
      listEl.append(li);
    });
  }

  function openComments(g) {
    currentKey = gameKey(g);
    forEl.textContent = g.title || '';
    msg.textContent = '';
    msg.classList.remove('ok');
    nameInput.value = '';
    textInput.value = '';
    items = [];
    listEl.replaceChildren();
    emptyEl.hidden = true;
    const loading = document.createElement('li');
    loading.className = 'comment-loading';
    loading.textContent = '讀取留言中…';
    listEl.append(loading);
    if (!dlg.open) dlg.showModal();
    const seq = ++loadSeq;
    load(currentKey).then((list) => {
      if (seq !== loadSeq) return;
      items = list;
      renderList();
    }).catch(() => {
      if (seq !== loadSeq) return;
      listEl.replaceChildren();
      const p = document.createElement('li');
      p.className = 'comment-loading';
      p.textContent = '讀不到留言，請檢查網路後再試。';
      listEl.append(p);
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending || !currentKey) return;
    const name = nameInput.value.trim();
    const text = textInput.value.trim();
    msg.classList.remove('ok');
    if (!name) { msg.textContent = '請填暱稱。'; nameInput.focus(); return; }
    if (!text) { msg.textContent = '請填留言內容。'; textInput.focus(); return; }
    if (text.length > 300) { msg.textContent = '留言內容最多 300 字。'; return; }
    sending = true;
    sendBtn.disabled = true;
    msg.textContent = '送出中…';
    const key = currentKey;
    try {
      const fresh = await load(key);
      const next = [...fresh, { n: name, t: text, w: Date.now() }];
      await save(key, next);
      items = next;
      renderList();
      nameInput.value = '';
      textInput.value = '';
      msg.textContent = '留言已送出。';
      msg.classList.add('ok');
    } catch (err) {
      msg.textContent = '送出失敗，請再試一次。';
    } finally {
      sending = false;
      sendBtn.disabled = false;
    }
  });

  $('commentsClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => { loadSeq++; });

  window.openComments = openComments;
})();
