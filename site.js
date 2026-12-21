(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  作品集的附加功能：日夜切換、作者登入、瀏覽統計、作品／作者管理
   *  （遊戲檔案本身都沒有動）
   * ------------------------------------------------------------------ */

  const REPO = 'hgytommy-png/portfolio';
  const BRANCH = 'main';
  const NS = 'hgytommy-portfolio';        // Abacus 計數器的命名空間
  const $ = (id) => document.getElementById(id);

  /* ---------- 日夜（黑／白）切換 ---------- */
  const THEME_KEY = 'portfolio:theme';
  const themeBtn = $('themeBtn');
  const scheme = matchMedia('(prefers-color-scheme: light)');
  let theme = null;
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch (e) {}

  const isLight = () => (theme ? theme === 'light' : scheme.matches);

  function paintTheme() {
    if (theme) document.documentElement.dataset.theme = theme;
    else document.documentElement.removeAttribute('data-theme');
    themeBtn.textContent = isLight() ? '☀︎ 日' : '☾ 夜';
    themeBtn.setAttribute('aria-label', isLight() ? '切換成夜間（深色系）' : '切換成日間（淺色系）');
    // 瀏覽器狀態列／視窗邊框跟著目前的主題走（沒選過就交還給 media 查詢）
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      if (!('media' in m.dataset)) m.dataset.media = m.getAttribute('media') || '';
      if (theme) {
        m.removeAttribute('media');
        m.content = theme === 'light' ? '#f6f7f9' : '#0b0d10';
      } else if (m.dataset.media) {
        m.setAttribute('media', m.dataset.media);
        m.content = m.dataset.media.includes('light') ? '#f6f7f9' : '#0b0d10';
      }
    });
  }

  paintTheme();

  themeBtn.addEventListener('click', () => {
    theme = isLight() ? 'dark' : 'light';
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
    paintTheme();
  });

  if (scheme.addEventListener) scheme.addEventListener('change', () => { if (!theme) paintTheme(); });

  /* ---------- 共用 ---------- */
  const clearNode = (el) => { while (el.firstChild) el.removeChild(el.firstChild); };
  const pad2 = (n) => String(n).padStart(2, '0');

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- 瀏覽次數：Abacus（免費計數 API，CORS） ---------- */
  const COUNTED = 'portfolio:counted';

  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return `${t.getUTCFullYear()}W${pad2(Math.ceil(((t - start) / 86400000 + 1) / 7))}`;
  }

  function viewKeys() {
    const d = new Date();
    return {
      total: 'views',
      today: `d-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`,
      week: `w-${isoWeek(d)}`,
      month: `m-${d.getFullYear()}-${pad2(d.getMonth() + 1)}`,
    };
  }

  function countView() {
    try {
      if (sessionStorage.getItem(COUNTED) === '1') return;
      sessionStorage.setItem(COUNTED, '1');
    } catch (e) {}
    for (const key of Object.values(viewKeys())) {
      fetch(`https://abacus.jasoncameron.dev/hit/${NS}/${key}`, { cache: 'no-store' }).catch(() => {});
    }
  }

  function readCounter(key) {
    return fetch(`https://abacus.jasoncameron.dev/get/${NS}/${key}`, { cache: 'no-store' })
      .then((r) => (r.status === 404 ? { value: 0 } : r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => (j && typeof j.value === 'number' ? j.value : null))
      .catch(() => null);
  }

  countView();

  /* ---------- 作者帳號、草稿、GitHub ---------- */
  const SESSION = 'portfolio:author';
  const DRAFT = 'portfolio:draft';
  const TOKEN = 'portfolio:gh-token';
  const FLASH = 'portfolio:flash';

  const readDraft = () => {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) || 'null');
      return d && typeof d === 'object' ? d : {};
    } catch (e) { return {}; }
  };
  const writeDraft = (d) => {
    try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch (e) {}
  };
  const readSession = () => {
    try { return JSON.parse(sessionStorage.getItem(SESSION) || 'null'); } catch (e) { return null; }
  };
  // 給留言區用：現在登入的作者（沒登入就是 null）
  window.getAuthor = readSession;
  const getToken = () => { try { return localStorage.getItem(TOKEN) || ''; } catch (e) { return ''; } };

  function loadAuthorsFile() {
    return new Promise((resolve) => {
      if (Array.isArray(window.AUTHORS)) { resolve(window.AUTHORS); return; }
      const s = document.createElement('script');
      s.src = 'authors.js?t=' + Date.now();
      s.onload = () => resolve(Array.isArray(window.AUTHORS) ? window.AUTHORS : []);
      s.onerror = () => resolve([]);
      document.head.append(s);
    });
  }

  async function allAuthors() {
    const draft = readDraft();
    if (Array.isArray(draft.authors)) return draft.authors;
    const list = await loadAuthorsFile();
    return Array.isArray(list) ? list : [];
  }

  function currentGames() {
    const draft = readDraft();
    if (Array.isArray(draft.games)) return draft.games.slice();
    return Array.isArray(window.GAMES) ? window.GAMES.slice() : [];
  }

  /* ---------- GitHub API（commit 到 repo） ---------- */
  function ghHeaders() {
    const token = getToken();
    if (!token) return null;
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  async function ghGet(path) {
    const headers = ghHeaders();
    if (!headers) throw new Error('尚未設定 GitHub token');
    const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=${BRANCH}`, { headers, cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || `GitHub ${res.status}`);
    return json;
  }

  const toBase64 = (text) => {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  };

  async function ghPut(path, text, message) {
    const headers = ghHeaders();
    if (!headers) throw new Error('尚未設定 GitHub token');
    const body = { message, content: toBase64(text), branch: BRANCH };
    try { body.sha = (await ghGet(path)).sha; } catch (e) {}
    const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || `GitHub ${res.status}`);
    return json;
  }

  const gamesFileText = (list) =>
    '// 作品清單（由作者面板寫入，也可以直接改這個檔）\nwindow.GAMES = ' + JSON.stringify(list, null, 2) + ';\n';
  const authorsFileText = (list) =>
    '// 作者帳號：只存「帳號:密碼」的 SHA-256 雜湊，沒有密碼。\n// 建立新帳號：作者面板，或直接改這個檔。\nwindow.AUTHORS = ' + JSON.stringify(list, null, 2) + ';\n';

  async function sync(patch, msgEl) {
    msgEl.classList.remove('ok');
    if (!getToken()) {
      msgEl.textContent = '已存在這台裝置（草稿）；要同步到 GitHub，請在下面貼上 GitHub token。';
      msgEl.classList.add('ok');
      return;
    }
    msgEl.textContent = '正在提交到 GitHub…';
    try {
      if (patch.games) await ghPut('games.js', gamesFileText(patch.games), '作者面板：更新作品清單');
      if (patch.authors) await ghPut('authors.js', authorsFileText(patch.authors), '作者面板：更新作者帳號');
      msgEl.textContent = '已提交到 GitHub；GitHub Pages 約 1 分鐘後更新。';
      msgEl.classList.add('ok');
    } catch (err) {
      msgEl.textContent = 'GitHub 同步失敗：' + (err && err.message ? err.message : '未知錯誤');
    }
  }

  /* ---------- 登入 ---------- */
  const loginDlg = $('loginDlg');
  const loginBtn = $('loginBtn');
  const loginForm = $('loginForm');
  const loginName = $('loginName');
  const loginPass = $('loginPass');
  const loginMsg = $('loginMsg');
  const admin = $('admin');

  loginBtn.addEventListener('click', () => {
    loginMsg.textContent = '';
    loginMsg.classList.remove('ok');
    loginDlg.showModal();
    loginName.focus();
  });

  $('loginCancel').addEventListener('click', () => loginDlg.close());

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = loginName.value.trim();
    const pass = loginPass.value;
    if (!name || !pass) { loginMsg.textContent = '請輸入帳號和密碼。'; return; }
    if (!window.crypto || !crypto.subtle) { loginMsg.textContent = '要在 https 的頁面才能驗證密碼。'; return; }
    loginMsg.textContent = '登入中…';
    loginMsg.classList.remove('ok');
    const hash = await sha256(name + ':' + pass);
    const found = (await allAuthors()).find((a) => a && a.name === name && a.hash === hash);
    if (!found) { loginMsg.textContent = '帳號或密碼錯誤。'; return; }
    try { sessionStorage.setItem(SESSION, JSON.stringify({ name: found.name, role: found.role || 'author' })); } catch (e) {}
    loginPass.value = '';
    loginDlg.close();
    enterAdmin(found);
  });

  $('logoutBtn').addEventListener('click', () => {
    try { sessionStorage.removeItem(SESSION); } catch (e) {}
    admin.hidden = true;
    loginBtn.hidden = false;
    document.dispatchEvent(new CustomEvent('author:change', { detail: null }));
  });

  /* ---------- 作者面板 ---------- */
  const workList = $('workList');
  const workForm = $('workForm');
  const workMsg = $('workMsg');
  const authorListEl = $('authorList');
  const authorForm = $('authorForm');
  const authorMsg = $('authorMsg');
  const syncMsg = $('syncMsg');
  const ghToken = $('ghToken');
  const statsHint = $('statsHint');
  const NAME_RE = /^[A-Za-z0-9_.-]{3,64}$/;

  ghToken.value = getToken();

  function takeFlash() {
    try {
      const f = sessionStorage.getItem(FLASH);
      sessionStorage.removeItem(FLASH);
      return f;
    } catch (e) { return null; }
  }

  function enterAdmin(who) {
    admin.hidden = false;
    loginBtn.hidden = true;
    $('whoami').textContent = who.name + (who.role === 'owner' ? '（擁有者）' : '');
    document.dispatchEvent(new CustomEvent('author:change', { detail: who }));
    const pending = takeFlash();
    if (pending) { syncMsg.textContent = pending; syncMsg.classList.add('ok'); }
    drawWorks();
    drawAuthors();
    loadStats();
  }

  function drawWorks() {
    const list = currentGames();
    clearNode(workList);
    if (!list.length) {
      const li = document.createElement('li');
      li.textContent = '目前沒有作品。';
      workList.append(li);
      return;
    }
    list.forEach((g, index) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = g.title || '未命名';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'pill thin';
      del.textContent = '刪除';
      del.setAttribute('aria-label', '刪除 ' + (g.title || ''));
      let armed = 0;
      del.addEventListener('click', () => {
        const now = Date.now();
        if (now - armed > 4000) {
          armed = now;
          del.textContent = '再按一次';
          del.classList.add('solid');
          return;
        }
        const next = currentGames().filter((_, i) => i !== index);
        saveWorks(next);
      });
      li.append(b, del);
      workList.append(li);
    });
  }

  const splitTags = (text) => text.split(/[,，、]/).map((t) => t.trim()).filter(Boolean);

  async function saveWorks(next) {
    const draft = readDraft();
    draft.games = next;
    writeDraft(draft);
    await sync({ games: next }, workMsg);
    try { sessionStorage.setItem(FLASH, workMsg.textContent + '（已重新整理）'); } catch (e) {}
    location.reload();
  }

  workForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const title = $('wTitle').value.trim();
    const target = $('wPath').value.trim();
    if (!title || !target) { workMsg.textContent = '名稱和網址都要填。'; workMsg.classList.remove('ok'); return; }
    const game = { title, tags: splitTags($('wTags').value), path: target, note: $('wNote').value.trim() };
    const year = $('wYear').value.trim();
    if (year) game.year = Number(year) || year;
    const cover = $('wCover').value.trim();
    if (cover) game.cover = cover;
    if (/^https?:\/\//i.test(target)) { game.url = target; delete game.path; }
    saveWorks([...currentGames(), game]);
  });

  async function drawAuthors() {
    const list = await allAuthors();
    clearNode(authorListEl);
    list.forEach((a) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = a.name;
      const role = document.createElement('span');
      role.className = 'hint';
      role.textContent = a.role === 'owner' ? '擁有者' : '作者';
      li.append(b, role);
      authorListEl.append(li);
    });
  }

  authorForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = $('aName').value.trim();
    const pass = $('aPass').value;
    authorMsg.classList.remove('ok');
    if (!NAME_RE.test(name)) { authorMsg.textContent = '帳號要用 3～64 個英文字母、數字、_ . -'; return; }
    if (pass.length < 6) { authorMsg.textContent = '密碼至少 6 個字。'; return; }
    if (!window.crypto || !crypto.subtle) { authorMsg.textContent = '要在 https 的頁面才能建立帳號。'; return; }
    const list = await allAuthors();
    if (list.some((a) => a && a.name === name)) { authorMsg.textContent = '這個帳號已經有了。'; return; }
    const hash = await sha256(name + ':' + pass);
    const next = [...list, { name, role: 'author', hash }];
    const draft = readDraft();
    draft.authors = next;
    writeDraft(draft);
    await sync({ authors: next }, authorMsg);
    $('aName').value = '';
    $('aPass').value = '';
    drawAuthors();
  });

  async function loadStats() {
    const keys = viewKeys();
    statsHint.textContent = '正在讀取瀏覽次數…';
    const values = await Promise.all([
      readCounter(keys.today), readCounter(keys.week), readCounter(keys.month), readCounter(keys.total),
    ]);
    const show = (id, v) => { $(id).textContent = v == null ? '–' : v.toLocaleString(); };
    show('stToday', values[0]);
    show('stWeek', values[1]);
    show('stMonth', values[2]);
    show('stTotal', values[3]);
    statsHint.textContent = values.every((v) => v == null)
      ? '讀不到瀏覽次數：Abacus 計數服務可能暫時不通，稍後再試。'
      : '每次開新分頁算一次瀏覽（重新整理不重複算）；「本週」是 ISO 週。';
  }

  $('saveTokenBtn').addEventListener('click', () => {
    const token = ghToken.value.trim();
    try {
      if (token) localStorage.setItem(TOKEN, token);
      else localStorage.removeItem(TOKEN);
    } catch (e) {}
    syncMsg.classList.remove('ok');
    syncMsg.textContent = token ? 'token 已存在這台裝置（不會上傳）。' : '已清除 token。';
    if (token) syncMsg.classList.add('ok');
  });

  /* ---------- 啟動 ---------- */
  function boot() {
    const who = readSession();
    if (who && who.name) {
      enterAdmin(who);
    } else {
      loginBtn.hidden = false;
      loadAuthorsFile();
    }
  }

  if (document.readyState === 'complete') boot();
  else addEventListener('load', boot, { once: true });
})();
