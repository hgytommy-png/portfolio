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

  /* ---------- 防窺視：切到別的分頁或離開視窗時，敏感內容自動模糊 ---------- */
  const peekOn = () => document.documentElement.classList.add('peek');
  const peekOff = () => document.documentElement.classList.remove('peek');
  addEventListener('blur', peekOn);
  addEventListener('focus', peekOff);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') peekOn();
    else peekOff();
  });

  /* ---------- 共用 ---------- */
  const clearNode = (el) => { while (el.firstChild) el.removeChild(el.firstChild); };
  const pad2 = (n) => String(n).padStart(2, '0');

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- 密碼雜湊：新帳號用加鹽 PBKDF2-SHA-256；舊的單次 SHA-256 照樣能登入 ---------- */
  const PBKDF2_ITER = 150000;
  const PBKDF2_PREFIX = 'pbkdf2$';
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
    if (stored.startsWith(PBKDF2_PREFIX)) {
      const parts = stored.split('$');
      const iter = Number(parts[1]);
      if (parts.length !== 4 || !iter || iter > 2000000) return false;
      try { return sameText(await pbkdf2(text, unb64uBytes(parts[2]), iter), parts[3]); } catch (e) { return false; }
    }
    return sameText(await sha256(text), stored);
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
  // token 先看這個分頁（sessionStorage），再看「記住這台裝置」的那份（localStorage）
  const getToken = () => {
    try { return sessionStorage.getItem(TOKEN) || localStorage.getItem(TOKEN) || ''; } catch (e) { return ''; }
  };
  const tokenRemembered = () => { try { return !!localStorage.getItem(TOKEN); } catch (e) { return false; } };
  function saveToken(token, remember) {
    try {
      if (!token) { localStorage.removeItem(TOKEN); sessionStorage.removeItem(TOKEN); }
      else if (remember) { localStorage.setItem(TOKEN, token); sessionStorage.removeItem(TOKEN); }
      else { sessionStorage.setItem(TOKEN, token); localStorage.removeItem(TOKEN); }
    } catch (e) {}
  }
  const clearSessionToken = () => { try { sessionStorage.removeItem(TOKEN); } catch (e) {} };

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
    '// 作者帳號：只存密碼的加鹽 PBKDF2 雜湊（舊帳號是 SHA-256），沒有密碼。\n// 建立新帳號：作者面板，或直接改這個檔。\nwindow.AUTHORS = ' + JSON.stringify(list, null, 2) + ';\n';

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
    const found = (await allAuthors()).find((a) => a && a.name === name);
    if (!found || !(await matchPassword(name + ':' + pass, found.hash))) {
      loginMsg.textContent = '帳號或密碼錯誤。';
      return;
    }
    try { sessionStorage.setItem(SESSION, JSON.stringify({ name: found.name, role: found.role || 'author' })); } catch (e) {}
    loginPass.value = '';
    loginDlg.close();
    enterAdmin(found);
  });

  $('logoutBtn').addEventListener('click', () => lockAuthor(false));

  /* ---------- 防盜：閒置 30 分鐘自動登出作者，並清掉只在分頁的 token ---------- */
  const IDLE_MS = 30 * 60 * 1000;
  let idleTimer = 0;

  function lockAuthor(idle) {
    clearTimeout(idleTimer);
    if (!readSession()) return;
    try { sessionStorage.removeItem(SESSION); } catch (e) {}
    clearSessionToken();
    paintToken();
    admin.hidden = true;
    loginBtn.hidden = false;
    if (idle) { try { sessionStorage.setItem(FLASH, '閒置 30 分鐘，已自動登出作者。'); } catch (e) {} }
    document.dispatchEvent(new CustomEvent('author:change', { detail: null }));
  }

  function armIdle() {
    clearTimeout(idleTimer);
    if (!readSession()) return;
    idleTimer = setTimeout(() => { if (readSession()) lockAuthor(true); }, IDLE_MS);
  }

  ['pointerdown', 'keydown', 'scroll', 'touchstart', 'input'].forEach((ev) => {
    document.addEventListener(ev, armIdle, { passive: true, capture: true });
  });

  /* ---------- 作者面板 ---------- */
  const workList = $('workList');
  const workForm = $('workForm');
  const workMsg = $('workMsg');
  const authorListEl = $('authorList');
  const authorForm = $('authorForm');
  const authorMsg = $('authorMsg');
  const memberListEl = $('memberList');
  const memberMsg = $('memberMsg');
  const reportListEl = $('reportList');
  const reportMsg = $('reportMsg');
  const postReportListEl = $('postReportList');
  const postReportMsg = $('postReportMsg');
  const gameStatsList = $('gameStatsList');
  const gameStatsMsg = $('gameStatsMsg');
  const statsSortRating = $('statsSortRating');
  const statsSortComments = $('statsSortComments');
  const statsCopy = $('statsCopy');
  const statsCopyMsg = $('statsCopyMsg');
  const syncMsg = $('syncMsg');
  const ghToken = $('ghToken');
  const rememberToken = $('rememberToken');
  const tokenEye = $('ghTokenEye');
  const statsHint = $('statsHint');
  const NAME_RE = /^[A-Za-z0-9_.-]{3,64}$/;

  // token 欄位預設遮字（圓點），按「顯示」才看得到；有 token 就捲進輸入框但不直接露出
  function paintToken() {
    ghToken.value = getToken();
    rememberToken.checked = tokenRemembered();
    ghToken.type = 'password';
    tokenEye.textContent = '顯示';
    tokenEye.setAttribute('aria-pressed', 'false');
    tokenEye.setAttribute('aria-label', '顯示 token');
  }

  tokenEye.addEventListener('click', () => {
    const show = ghToken.type === 'password';
    ghToken.type = show ? 'text' : 'password';
    tokenEye.textContent = show ? '隱藏' : '顯示';
    tokenEye.setAttribute('aria-pressed', String(show));
    tokenEye.setAttribute('aria-label', show ? '隱藏 token' : '顯示 token');
  });

  paintToken();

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
    drawPlayers();
    drawReports();
    drawPostReports();
    drawGameStats();
    loadStats();
    paintToken();
    armIdle();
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
      const ver = document.createElement('span');
      ver.className = 'hint';
      ver.textContent = '版本 ' + (g.version || '1.0');
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'pill thin';
      edit.textContent = '編輯';
      edit.setAttribute('aria-label', '編輯 ' + (g.title || ''));
      edit.addEventListener('click', () => startEdit(g, index, li));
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
      li.append(b, ver, edit, del);
      workList.append(li);
    });
  }

  // 編輯作品：只改名稱、一句話簡介、類型與版本，其他欄位（路徑、封面、年份、多版本）保留
  function startEdit(g, index, li) {
    li.classList.add('editing');
    li.replaceChildren();
    const form = document.createElement('form');
    form.className = 'work-edit';
    form.noValidate = true;
    const mkInput = (labelText, value) => {
      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'text';
      input.autocomplete = 'off';
      input.value = value || '';
      label.append(input);
      form.append(label);
      return input;
    };
    const titleIn = mkInput('名稱', g.title || '');
    const noteIn = mkInput('一句話簡介', g.note || '');
    const tagsIn = mkInput('類型（用逗號分開）', (Array.isArray(g.tags) ? g.tags : []).join(', '));
    const verIn = mkInput('版本', g.version || '1.0');

    const msg = document.createElement('p');
    msg.className = 'msg';
    msg.setAttribute('role', 'status');
    form.append(msg);

    const row = document.createElement('div');
    row.className = 'row';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'pill solid';
    save.textContent = '儲存';
    save.setAttribute('aria-label', '儲存 ' + (g.title || ''));
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pill';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => drawWorks());
    row.append(save, cancel);
    form.append(row);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      msg.classList.remove('ok');
      const title = titleIn.value.trim();
      if (!title) { msg.textContent = '請填名稱。'; titleIn.focus(); return; }
      const version = verIn.value.trim() || '1.0';
      const tags = splitTags(tagsIn.value);
      const note = noteIn.value.trim();
      save.disabled = true;
      cancel.disabled = true;
      msg.textContent = '儲存中…';
      const next = currentGames().map((x, i) => (i === index ? { ...x, title, note, tags, version } : x));
      await saveWorks(next);
    });
    li.append(form);
    titleIn.focus();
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
    const game = { title, tags: splitTags($('wTags').value), path: target, version: ($('wVersion') ? $('wVersion').value.trim() : '') || '1.0', note: $('wNote').value.trim() };
    const year = $('wYear').value.trim();
    if (year) game.year = Number(year) || year;
    const cover = $('wCover').value.trim();
    if (cover) game.cover = cover;
    if (/^https?:\/\//i.test(target)) { game.url = target; delete game.path; }
    saveWorks([...currentGames(), game]);
  });

  /* ---------- 作品統計：每款遊戲的平均星數、評分人數與留言數（唯讀，不改任何資料） ---------- */
  let statsSort = 'rating';
  let statsRows = null;   // { rows: [可讀的統計], unreadable: 讀不到的款數 }

  const syncStatsSort = () => {
    if (statsSortRating) {
      statsSortRating.setAttribute('aria-pressed', String(statsSort === 'rating'));
      statsSortRating.classList.toggle('solid', statsSort === 'rating');
    }
    if (statsSortComments) {
      statsSortComments.setAttribute('aria-pressed', String(statsSort === 'comments'));
      statsSortComments.classList.toggle('solid', statsSort === 'comments');
    }
  };

  const sortStatsRows = (source) => {
    const rows = source.slice();
    rows.sort((a, b) => {
      if (statsSort === 'comments') {
        return b.comments - a.comments || b.avg - a.avg || a.title.localeCompare(b.title, 'zh-Hant');
      }
      return b.avg - a.avg || b.raters - a.raters || b.comments - a.comments || a.title.localeCompare(b.title, 'zh-Hant');
    });
    return rows;
  };

  function renderGameStats() {
    if (!gameStatsList || !statsRows) return;
    const rows = sortStatsRows(statsRows.rows);
    clearNode(gameStatsList);
    rows.forEach((r) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = r.title;
      const info = document.createElement('span');
      info.className = 'hint';
      info.textContent = (r.raters ? '★ ' + r.avg.toFixed(1) + '（' + r.raters + ' 人）' : '還沒有評分') +
        '・留言 ' + r.comments;
      li.append(b, info);
      gameStatsList.append(li);
    });
    const un = statsRows.unreadable;
    if (rows.length) {
      gameStatsMsg.textContent = '共 ' + rows.length + ' 款作品' + (un ? '；' + un + ' 款讀不到（已略過）' : '') + '。';
      gameStatsMsg.classList.add('ok');
    } else {
      gameStatsMsg.textContent = '目前讀不到任何作品統計' + (un ? '（' + un + ' 款讀不到）' : '') + '。';
      gameStatsMsg.classList.remove('ok');
    }
  }

  async function drawGameStats() {
    if (!gameStatsList) return;
    clearNode(gameStatsList);
    gameStatsMsg.classList.remove('ok');
    if (!window.gameCommentKey) {
      gameStatsMsg.textContent = '留言區還沒準備好，稍後再試。';
      return;
    }
    gameStatsMsg.textContent = '正在讀取作品統計…';
    const list = currentGames();
    const rows = new Array(list.length).fill(null);
    let unreadable = 0;
    for (let i = 0; i < list.length; i += 5) {
      const chunk = list.slice(i, i + 5);
      await Promise.all(chunk.map(async (g, j) => {
        const idx = i + j;
        try {
          const data = backupDecode(await backupRead(window.gameCommentKey(g)));
          const ratings = data && Array.isArray(data.r)
            ? data.r.filter((r) => r && Number.isFinite(r.v))
            : [];
          const comments = data && Array.isArray(data.c) ? data.c : [];
          const raters = ratings.length;
          const avg = raters ? ratings.reduce((s, r) => s + r.v, 0) / raters : 0;
          rows[idx] = { title: g.title || '未命名', avg, raters, comments: comments.length };
        } catch (e) {
          rows[idx] = null;
          unreadable += 1;
        }
      }));
    }
    statsRows = { rows: rows.filter(Boolean), unreadable };
    renderGameStats();
  }

  if (statsSortRating) {
    statsSortRating.addEventListener('click', () => {
      statsSort = 'rating';
      syncStatsSort();
      if (statsRows) renderGameStats(); else drawGameStats();
    });
  }
  if (statsSortComments) {
    statsSortComments.addEventListener('click', () => {
      statsSort = 'comments';
      syncStatsSort();
      if (statsRows) renderGameStats(); else drawGameStats();
    });
  }
  syncStatsSort();

  // 複製統計：把目前排序的每款遊戲名稱、平均星數、評分人數與留言數整理成純文字
  const legacyStatsCopy = (text) => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  };
  const copyStatsText = (text) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(() => true).catch(() => legacyStatsCopy(text));
      }
    } catch (e) {}
    return Promise.resolve(legacyStatsCopy(text));
  };
  if (statsCopy) {
    statsCopy.addEventListener('click', async () => {
      if (statsCopyMsg) {
        statsCopyMsg.textContent = '';
        statsCopyMsg.classList.remove('ok');
      }
      if (!statsRows || !statsRows.rows.length) {
        if (statsCopyMsg) statsCopyMsg.textContent = '目前沒有統計可以複製。';
        return;
      }
      const rows = sortStatsRows(statsRows.rows);
      const head = '作品統計（' + (statsSort === 'comments' ? '依留言數' : '依平均星數') + '）';
      const lines = rows.map((r, i) => (i + 1) + '. ' + r.title + '：' +
        (r.raters ? '★ ' + r.avg.toFixed(1) + '（' + r.raters + ' 人評分）' : '還沒有評分') +
        '・留言 ' + r.comments);
      statsCopy.disabled = true;
      const ok = await copyStatsText([head, ...lines].join('\n'));
      statsCopy.disabled = false;
      if (statsCopyMsg) {
        statsCopyMsg.textContent = ok ? '已複製 ' + rows.length + ' 款的統計文字。' : '複製失敗，請再試一次。';
        statsCopyMsg.classList.toggle('ok', ok);
      }
    });
  }

  /* ---------- 被檢舉的貼文：列出社區裡被檢舉的貼文，可以忽略或刪除 ---------- */
  async function drawPostReports() {
    if (!postReportListEl) return;
    clearNode(postReportListEl);
    postReportMsg.classList.remove('ok');
    if (!window.loadReportedPosts) {
      postReportMsg.textContent = '社區模組還沒準備好，稍後再試。';
      return;
    }
    postReportMsg.textContent = '正在讀取被檢舉的貼文…';
    let rows = [];
    try {
      rows = await window.loadReportedPosts();
    } catch (e) {
      postReportMsg.textContent = '讀不到檢舉資料，請檢查網路後再試。';
      return;
    }
    clearNode(postReportListEl);
    if (!rows.length) {
      const li = document.createElement('li');
      li.className = 'hint';
      li.textContent = '目前沒有被檢舉的貼文。';
      postReportListEl.append(li);
      postReportMsg.textContent = '';
      return;
    }
    rows.forEach((entry) => postReportListEl.append(postReportRow(entry)));
    postReportMsg.textContent = '共 ' + rows.length + ' 篇被檢舉。';
    postReportMsg.classList.add('ok');
  }

  function postReportRow(entry) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.className = 'rp-head';
    const title = document.createElement('b');
    title.textContent = entry.title + '（' + entry.who + ' 的' + (entry.type === 'g' ? '遊戲檔案' : '文章') + '）';
    const when = document.createElement('span');
    when.textContent = entry.reports.length + ' 次檢舉';
    head.append(title, when);

    const text = document.createElement('p');
    text.className = 'rp-text';
    text.textContent = entry.text;

    const reasons = document.createElement('p');
    reasons.className = 'rp-text';
    const counts = new Map();
    entry.reports.forEach((f) => counts.set(f.r, (counts.get(f.r) || 0) + 1));
    reasons.textContent = '原因：' + [...counts.entries()]
      .map(([r, n]) => (window.reportReasonLabel ? window.reportReasonLabel(r) : r) + ' ×' + n)
      .join('、');

    const actions = document.createElement('div');
    actions.className = 'rp-actions';

    const ignore = document.createElement('button');
    ignore.type = 'button';
    ignore.className = 'pill thin';
    ignore.textContent = '忽略';
    ignore.setAttribute('aria-label', '忽略 ' + entry.title + ' 的檢舉');
    ignore.addEventListener('click', async () => {
      ignore.disabled = true;
      try {
        await window.resolvePostReports(entry, 'ignore');
        await drawPostReports();
      } catch (e) {
        ignore.disabled = false;
        postReportMsg.textContent = '操作失敗，請檢查網路後再試。';
        postReportMsg.classList.remove('ok');
      }
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'pill thin';
    del.textContent = '刪除';
    del.setAttribute('aria-label', '刪除 ' + entry.title + ' 這篇貼文');
    let armed = 0;
    del.addEventListener('click', async () => {
      const now = Date.now();
      if (!armed || now - armed > 4000) {
        armed = now;
        del.textContent = '再按一次';
        del.classList.add('solid');
        return;
      }
      del.disabled = true;
      try {
        await window.resolvePostReports(entry, 'delete');
        await drawPostReports();
      } catch (e) {
        del.disabled = false;
        del.textContent = '刪除';
        del.classList.remove('solid');
        postReportMsg.textContent = '刪除失敗，請檢查網路後再試。';
        postReportMsg.classList.remove('ok');
      }
    });

    actions.append(ignore, del);
    li.append(head, text, reasons, actions);
    return li;
  }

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

  /* ---------- 會員管理：列出玩家帳號，作者可以開通／取消（一般玩家沒有入口） ---------- */
  async function drawPlayers() {
    if (!memberListEl) return;
    clearNode(memberListEl);
    memberMsg.classList.remove('ok');
    if (!window.loadPlayerAccounts) { memberMsg.textContent = '玩家帳號模組沒有載入，重新整理頁面後再試。'; return; }
    memberMsg.textContent = '正在讀取玩家帳號…';
    let list = [];
    try {
      list = await window.loadPlayerAccounts();
    } catch (e) {
      memberMsg.textContent = '讀不到玩家帳號，請檢查網路後再試。';
      return;
    }
    clearNode(memberListEl);
    if (!list.length) {
      const li = document.createElement('li');
      li.textContent = '目前沒有玩家帳號。';
      memberListEl.append(li);
      memberMsg.textContent = '還沒有人建立玩家帳號。';
      return;
    }
    list.slice().sort((a, b) => (b.m ? 2 : b.req ? 1 : 0) - (a.m ? 2 : a.req ? 1 : 0) || a.n.localeCompare(b.n)).forEach((p) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = p.n;
      const state = document.createElement('span');
      state.className = 'hint';
      state.textContent = p.m ? '會員' : (p.req ? '申請會員（遊玩 ' + (p.req.h ? p.req.h + ' 小時' : '時間已滿') + '）' : '一般');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill thin' + (p.m ? ' solid' : '');
      btn.textContent = p.m ? '取消會員' : '設為會員';
      btn.setAttribute('aria-label', (p.m ? '取消 ' : '把 ') + p.n + (p.m ? ' 的會員身分' : ' 設為會員'));
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = '設定中…';
        try {
          await window.setPlayerMember(p.k, !p.m);
          await drawPlayers();
        } catch (e) {
          btn.disabled = false;
          btn.textContent = p.m ? '取消會員' : '設為會員';
          memberMsg.textContent = '設定失敗，請檢查網路後再試。';
          memberMsg.classList.remove('ok');
        }
      });
      // 刪除帳號：按兩次確認才從共用玩家帳號資料刪掉（之後不能用原本的名稱密碼登入）
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'pill thin';
      delBtn.textContent = '刪除帳號';
      delBtn.setAttribute('aria-label', '刪除 ' + p.n + ' 的玩家帳號');
      let armed = 0;
      delBtn.addEventListener('click', async () => {
        const now = Date.now();
        if (now - armed > 4000) {
          armed = now;
          delBtn.textContent = '再按一次';
          delBtn.classList.add('solid');
          delBtn.setAttribute('aria-label', '再按一次確認刪除 ' + p.n + ' 的玩家帳號');
          return;
        }
        if (!window.deletePlayerAccount) {
          memberMsg.textContent = '玩家帳號模組沒有載入，重新整理頁面後再試。';
          memberMsg.classList.remove('ok');
          return;
        }
        delBtn.disabled = true;
        btn.disabled = true;
        delBtn.textContent = '刪除中…';
        try {
          await window.deletePlayerAccount(p.k);
          await drawPlayers();
        } catch (e) {
          delBtn.disabled = false;
          btn.disabled = false;
          delBtn.textContent = '刪除帳號';
          delBtn.classList.remove('solid');
          armed = 0;
          delBtn.setAttribute('aria-label', '刪除 ' + p.n + ' 的玩家帳號');
          memberMsg.textContent = '刪除失敗，請檢查網路後再試。';
          memberMsg.classList.remove('ok');
        }
      });
      // 婉拒申請：清掉申請紀錄，帳號照舊不升格，玩家那邊可以重新申請
      let declineBtn = null;
      if (!p.m && p.req) {
        declineBtn = document.createElement('button');
        declineBtn.type = 'button';
        declineBtn.className = 'pill thin';
        declineBtn.textContent = '婉拒';
        declineBtn.setAttribute('aria-label', '婉拒 ' + p.n + ' 的會員申請');
        declineBtn.addEventListener('click', async () => {
          if (!window.declineMembership) {
            memberMsg.textContent = '玩家帳號模組沒有載入，重新整理頁面後再試。';
            memberMsg.classList.remove('ok');
            return;
          }
          declineBtn.disabled = true;
          btn.disabled = true;
          declineBtn.textContent = '婉拒中…';
          try {
            await window.declineMembership(p.k);
            await drawPlayers();
          } catch (e) {
            declineBtn.disabled = false;
            btn.disabled = false;
            declineBtn.textContent = '婉拒';
            memberMsg.textContent = '婉拒失敗，請檢查網路後再試。';
            memberMsg.classList.remove('ok');
          }
        });
      }
      li.append(b, state, btn);
      if (declineBtn) li.append(declineBtn);
      li.append(delBtn);
      memberListEl.append(li);
    });
    const members = list.filter((p) => p.m).length;
    const pending = list.filter((p) => !p.m && p.req).length;
    memberMsg.textContent = '共 ' + list.length + ' 個帳號，' + members + ' 個會員' +
      (pending ? '，' + pending + ' 人申請會員中（按「設為會員」就升格，按「婉拒」清掉申請）' : '') +
      '。會員在留言串的名字旁會顯示「會員」徽章。';
    memberMsg.classList.add('ok');
  }

  /* ---------- 被檢舉的留言：列出所有遊戲裡被檢舉的留言與回覆，可以忽略或刪除 ---------- */
  async function drawReports() {
    if (!reportListEl) return;
    clearNode(reportListEl);
    reportMsg.classList.remove('ok');
    if (!window.loadReportedComments) {
      reportMsg.textContent = '留言區還沒準備好，稍後再試。';
      return;
    }
    reportMsg.textContent = '正在讀取被檢舉的留言…';
    let rows = [];
    try {
      rows = await window.loadReportedComments(currentGames());
    } catch (e) {
      reportMsg.textContent = '讀不到檢舉資料，請檢查網路後再試。';
      return;
    }
    clearNode(reportListEl);
    if (!rows.length) {
      const li = document.createElement('li');
      li.className = 'hint';
      li.textContent = '目前沒有被檢舉的留言。';
      reportListEl.append(li);
      reportMsg.textContent = '';
      return;
    }
    rows.forEach((entry) => reportListEl.append(reportRow(entry)));
    reportMsg.textContent = '共 ' + rows.length + ' 則被檢舉。';
    reportMsg.classList.add('ok');
  }

  function reportRow(entry) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.className = 'rp-head';
    const title = document.createElement('b');
    title.textContent = entry.game + '：' + entry.who + (entry.kind === 'r' ? ' 的回覆' : ' 的留言');
    const when = document.createElement('span');
    when.textContent = entry.reports.length + ' 次檢舉';
    head.append(title, when);

    const text = document.createElement('p');
    text.className = 'rp-text';
    text.textContent = entry.text;

    const reasons = document.createElement('p');
    reasons.className = 'rp-text';
    const counts = new Map();
    entry.reports.forEach((f) => counts.set(f.r, (counts.get(f.r) || 0) + 1));
    reasons.textContent = '原因：' + [...counts.entries()]
      .map(([r, n]) => (window.reportReasonLabel ? window.reportReasonLabel(r) : r) + ' ×' + n)
      .join('、');

    const actions = document.createElement('div');
    actions.className = 'rp-actions';

    const ignore = document.createElement('button');
    ignore.type = 'button';
    ignore.className = 'pill thin';
    ignore.textContent = '忽略';
    ignore.setAttribute('aria-label', '忽略 ' + entry.who + ' 這則的檢舉');
    ignore.addEventListener('click', async () => {
      ignore.disabled = true;
      try {
        await window.resolveReports(entry, 'ignore');
        await drawReports();
      } catch (e) {
        ignore.disabled = false;
        reportMsg.textContent = '操作失敗，請檢查網路後再試。';
        reportMsg.classList.remove('ok');
      }
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'pill thin';
    del.textContent = '刪除';
    del.setAttribute('aria-label', '刪除 ' + entry.who + ' 這則' + (entry.kind === 'r' ? '回覆' : '留言'));
    let armed = 0;
    del.addEventListener('click', async () => {
      const now = Date.now();
      if (!armed || now - armed > 4000) {
        armed = now;
        del.textContent = '再按一次';
        del.classList.add('solid');
        return;
      }
      del.disabled = true;
      try {
        await window.resolveReports(entry, 'delete');
        await drawReports();
      } catch (e) {
        del.disabled = false;
        del.textContent = '刪除';
        del.classList.remove('solid');
        reportMsg.textContent = '刪除失敗，請檢查網路後再試。';
        reportMsg.classList.remove('ok');
      }
    });

    actions.append(ignore, del);
    li.append(head, text, reasons, actions);
    return li;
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
    const hash = await newPasswordHash(name + ':' + pass);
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
    const remember = rememberToken.checked;
    saveToken(token, remember);
    syncMsg.classList.remove('ok');
    syncMsg.textContent = !token
      ? '已清除 token。'
      : remember ? 'token 已存在這台裝置（不會上傳）。' : 'token 只留在這個分頁（關掉就沒了）。';
    if (token) syncMsg.classList.add('ok');
  });

  /* ---------- 備份留言：每款遊戲的留言、評分和玩家帳號打包成一個 JSON 下載 ---------- */
  const BACKUP_API = 'https://textdb.online/';
  const PLAYERS_KEY = 'hgytommy-pf-players';
  const backupBtn = $('backupBtn');
  const backupMsg = $('backupMsg');
  let backingUp = false;

  const decodeB64uText = (text) => new TextDecoder().decode(unb64uBytes(text));

  async function backupRead(key) {
    const res = await fetch(BACKUP_API + key + '?t=' + Date.now(), { cache: 'no-store' });
    if (res.status === 404) return '';
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return (await res.text()).trim();
  }

  function backupDecode(raw) {
    if (!raw) return null;
    return JSON.parse(decodeB64uText(raw));
  }

  function backupName(d) {
    const p = (n) => String(n).padStart(2, '0');
    return 'portfolio-backup-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.json';
  }

  backupBtn.addEventListener('click', async () => {
    if (backingUp) return;
    if (!window.gameCommentKey) {
      backupMsg.classList.remove('ok');
      backupMsg.textContent = '留言區還沒準備好，稍後再試。';
      return;
    }
    backingUp = true;
    backupBtn.disabled = true;
    backupMsg.classList.remove('ok');
    backupMsg.textContent = '正在備份留言…';
    try {
      const list = currentGames();
      const results = new Array(list.length).fill(null);
      for (let i = 0; i < list.length; i += 5) {
        const chunk = list.slice(i, i + 5);
        await Promise.all(chunk.map(async (g, j) => {
          const idx = i + j;
          const key = window.gameCommentKey(g);
          try {
            const data = backupDecode(await backupRead(key));
            results[idx] = {
              title: g.title || '',
              key,
              comments: data && Array.isArray(data.c) ? data.c : [],
              ratings: data && Array.isArray(data.r) ? data.r : [],
            };
          } catch (e) {
            results[idx] = null;
          }
        }));
      }
      const games = [];
      let skipped = 0;
      results.forEach((r) => { if (r) games.push(r); else skipped += 1; });
      let players = [];
      let playersOk = true;
      try {
        const pdata = backupDecode(await backupRead(PLAYERS_KEY));
        players = pdata && Array.isArray(pdata.p) ? pdata.p : [];
      } catch (e) { playersOk = false; }
      const now = new Date();
      const out = { exportedAt: now.toISOString(), games, players };
      const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = backupName(now);
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      backupMsg.textContent = '成功備份 ' + games.length + ' 款遊戲' +
        (skipped ? '（' + skipped + ' 款讀不到，已跳過）' : '') +
        (playersOk ? '' : '；玩家帳號讀不到') +
        '，檔案已開始下載。';
      backupMsg.classList.add('ok');
    } catch (e) {
      backupMsg.textContent = '備份失敗，請檢查網路後再試。';
    } finally {
      backingUp = false;
      backupBtn.disabled = false;
    }
  });

  /* ---------- 備份社區：貼文（含標題、內容、遊戲檔案名稱、按讚與檢舉）和留言打包成 JSON 下載 ---------- */
  const COMMUNITY_KEY = 'hgytommy-pf-community';
  const communityBackupBtn = $('communityBackupBtn');
  const communityBackupMsg = $('communityBackupMsg');
  let backingCommunity = false;

  if (communityBackupBtn) {
    communityBackupBtn.addEventListener('click', async () => {
      if (backingCommunity) return;
      backingCommunity = true;
      communityBackupBtn.disabled = true;
      communityBackupMsg.classList.remove('ok');
      communityBackupMsg.textContent = '正在備份社區…';
      try {
        const raw = await backupRead(COMMUNITY_KEY);
        const data = backupDecode(raw);
        if (!data || !Array.isArray(data.p)) throw new Error('bad data');
        const posts = data.p;
        const now = new Date();
        const p2 = (n) => String(n).padStart(2, '0');
        const stamp = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
        const out = { exportedAt: now.toISOString(), community: { posts } };
        const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'portfolio-community-backup-' + stamp + '.json';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        const comments = posts.reduce((n, p) => n + (p && Array.isArray(p.c) ? p.c.length : 0), 0);
        communityBackupMsg.textContent = '成功備份 ' + posts.length + ' 篇貼文、' + comments + ' 則留言，檔案已開始下載。';
        communityBackupMsg.classList.add('ok');
      } catch (e) {
        communityBackupMsg.textContent = '讀不到社區資料，請檢查網路後再試。';
      } finally {
        backingCommunity = false;
        communityBackupBtn.disabled = false;
      }
    });
  }

  /* ---------- 隱私與資料：看狀態、登出、清除這台裝置的資料 ---------- */
  const privacyDlg = $('privacyDlg');
  const privacyState = $('privacyState');
  const privacyClear = $('privacyClear');
  let clearArmed = 0;

  function paintPrivacy() {
    const me = window.getPlayer ? window.getPlayer() : null;
    const who = readSession();
    const token = getToken();
    const where = !token ? '沒有' : (tokenRemembered() ? '已記在這台裝置' : '只在這個分頁');
    privacyState.textContent = '玩家：' + (me ? me.name : '未登入') +
      ' · 作者：' + (who ? who.name : '未登入') + ' · GitHub token：' + where;
    $('privacyLogoutPlayer').disabled = !me;
    $('privacyLogoutAuthor').disabled = !who;
  }

  function resetClear() {
    clearArmed = 0;
    privacyClear.textContent = '清除這台裝置的資料';
    privacyClear.classList.remove('solid');
  }

  $('privacyBtn').addEventListener('click', () => {
    resetClear();
    paintPrivacy();
    privacyDlg.showModal();
  });
  $('privacyClose').addEventListener('click', () => privacyDlg.close());
  privacyDlg.addEventListener('close', resetClear);

  $('privacyLogoutPlayer').addEventListener('click', () => {
    const btn = $('playerLogout');
    if (window.getPlayer && window.getPlayer() && btn) btn.click();
    paintPrivacy();
  });

  $('privacyLogoutAuthor').addEventListener('click', () => {
    if (readSession()) $('logoutBtn').click();
    paintPrivacy();
  });

  privacyClear.addEventListener('click', () => {
    const now = Date.now();
    if (now - clearArmed > 4000) {
      clearArmed = now;
      privacyClear.classList.add('solid');
      privacyClear.textContent = '再按一次確認';
      return;
    }
    for (const store of [localStorage, sessionStorage]) {
      try {
        const drop = [];
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (k && k.startsWith('portfolio:') && k !== DRAFT) drop.push(k);
        }
        drop.forEach((k) => store.removeItem(k));
      } catch (e) {}
    }
    location.reload();
  });

  document.addEventListener('player:change', () => { if (privacyDlg.open) paintPrivacy(); });
  document.addEventListener('author:change', () => { if (privacyDlg.open) paintPrivacy(); });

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
