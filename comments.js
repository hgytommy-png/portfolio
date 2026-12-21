(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  遊戲留言區 ＋ 星級評分：存在 textdb.online（免費文字 API），
   *  所有訪客共用同一份。每款遊戲一個 key，內容用 base64url 包起來。
   *  紀錄格式：{ c: [留言], r: [評分] }
   *  有登入玩家帳號才能留言與評分；顯示的名字就是登入的帳號名稱。
   * ------------------------------------------------------------------ */

  const PREFIX = 'hgytommy-pf-c-';
  const API = 'https://textdb.online/';

  const $ = (id) => document.getElementById(id);
  const dlg = $('commentsDlg');
  if (!dlg) return;

  const forEl = $('commentsFor');
  const form = $('commentForm');
  const textInput = $('cText');
  const msg = $('commentMsg');
  const listEl = $('commentList');
  const emptyEl = $('commentEmpty');
  const sendBtn = $('commentSend');
  const ratingStarsEl = $('ratingStars');
  const ratingTextEl = $('ratingText');
  const ratingMineEl = $('ratingMine');
  const asEl = $('commentAs');
  const loginHintEl = $('commentLoginHint');

  let player = null;
  let currentKey = '';
  let items = [];
  let ratings = [];
  let myRating = 0;
  let loadSeq = 0;
  let sending = false;
  let ratingBusy = false;

  const getMe = () => (window.getPlayer ? window.getPlayer() : null);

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

  const validComment = (c) => c && typeof c.n === 'string' && typeof c.t === 'string' && typeof c.w === 'number';
  const validRating = (r) => r && typeof r.k === 'string' && Number.isInteger(r.v) && r.v >= 1 && r.v <= 5 && typeof r.w === 'number';

  async function load(key) {
    const res = await fetch(API + key + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = (await res.text()).trim();
    if (!raw) return { comments: [], ratings: [] };
    let json = null;
    try { json = JSON.parse(unb64url(raw)); } catch (e) { return { comments: [], ratings: [] }; }
    return {
      comments: json && Array.isArray(json.c) ? json.c.filter(validComment) : [],
      ratings: json && Array.isArray(json.r) ? json.r.filter(validRating) : [],
    };
  }

  async function save(key, data) {
    const value = b64url(JSON.stringify({ c: data.comments, r: data.ratings }));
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

  /* ---------- 留言列表 ---------- */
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

  /* ---------- 星級評分 ---------- */
  const starButtons = [];
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '★';
    b.setAttribute('aria-label', '給 ' + i + ' 顆星');
    b.addEventListener('click', () => rate(i));
    starButtons.push(b);
    ratingStarsEl.append(b);
  }

  function paintStars() {
    starButtons.forEach((btn, i) => {
      const n = i + 1;
      btn.classList.toggle('on', n <= myRating);
      btn.setAttribute('aria-pressed', String(n === myRating));
    });
  }

  function paintAverage(extra) {
    if (extra) {
      ratingTextEl.textContent = extra;
      return;
    }
    const count = ratings.length;
    if (!count) {
      ratingTextEl.textContent = '還沒有評分';
      ratingMineEl.hidden = true;
      return;
    }
    const sum = ratings.reduce((s, r) => s + r.v, 0);
    ratingTextEl.textContent = '平均 ' + (sum / count).toFixed(1) + ' ★（' + count + ' 人評分）';
    ratingMineEl.hidden = false;
    if (!player) ratingMineEl.textContent = '登入後才能評分';
    else if (myRating) ratingMineEl.textContent = '你的評分：' + myRating + ' 顆星（再點星星可改分）';
    else ratingMineEl.textContent = '點星星給這款遊戲評分';
  }

  /* ---------- 登入狀態：沒登入只能看，登入後才能留言、評分 ---------- */
  function applyAccess() {
    player = getMe();
    const logged = !!player;
    form.hidden = !logged;
    loginHintEl.hidden = logged;
    asEl.hidden = !logged;
    if (logged) asEl.textContent = '以「' + player.name + '」留言';
    starButtons.forEach((b) => { b.disabled = !logged; });
    if (!logged) myRating = 0;
  }

  const ratingOf = (key) => {
    const mine = ratings.find((r) => r.k === key);
    return mine ? mine.v : 0;
  };

  /* ---------- 卡片上的星級與留言數（所有遊戲卡片一起要） ---------- */
  const statsCache = new Map();
  const watchers = new Map();

  const summarize = (data) => {
    const list = data && Array.isArray(data.ratings) ? data.ratings : [];
    const raters = list.length;
    const avg = raters ? list.reduce((s, r) => s + r.v, 0) / raters : 0;
    return { avg, raters, comments: data && Array.isArray(data.comments) ? data.comments.length : 0 };
  };

  function recordStats(key, data) {
    const stats = summarize(data);
    statsCache.set(key, stats);
    const set = watchers.get(key);
    if (set) set.forEach((cb) => { try { cb(stats); } catch (e) {} });
  }

  window.loadGameStats = (games, onStat) => {
    (games || []).forEach((g) => {
      const key = gameKey(g);
      const cb = (stats) => onStat(g, stats);
      if (!watchers.has(key)) watchers.set(key, new Set());
      watchers.get(key).add(cb);
      if (statsCache.has(key)) { cb(statsCache.get(key)); return; }
      load(key).then((data) => {
        recordStats(key, data);
      }).catch(() => {
        cb(null);
      });
    });
  };

  async function rate(n) {
    const me = getMe();
    if (!me) { paintAverage('登入後才能評分。'); return; }
    if (ratingBusy || !currentKey) return;
    ratingBusy = true;
    const key = currentKey;
    const seq = loadSeq;
    const prevRatings = ratings;
    const prevMine = myRating;
    ratingTextEl.textContent = '送出評分中…';
    try {
      const fresh = await load(key);
      const next = fresh.ratings.filter((r) => r.k !== me.key);
      next.push({ k: me.key, v: n, w: Date.now() });
      await save(key, { comments: fresh.comments, ratings: next });
      if (seq !== loadSeq) return;
      ratings = next;
      myRating = n;
      recordStats(key, { comments: fresh.comments, ratings: next });
      paintStars();
      paintAverage();
    } catch (err) {
      if (seq !== loadSeq) return;
      ratings = prevRatings;
      myRating = prevMine;
      paintStars();
      paintAverage('評分送出失敗，請再試一次。');
    } finally {
      ratingBusy = false;
    }
  }

  /* ---------- 開關留言區 ---------- */
  function openComments(g) {
    currentKey = gameKey(g);
    forEl.textContent = g.title || '';
    msg.textContent = '';
    msg.classList.remove('ok');
    textInput.value = '';
    items = [];
    ratings = [];
    myRating = 0;
    listEl.replaceChildren();
    emptyEl.hidden = true;
    ratingTextEl.textContent = '讀取評分中…';
    ratingMineEl.hidden = true;
    paintStars();
    const loading = document.createElement('li');
    loading.className = 'comment-loading';
    loading.textContent = '讀取留言中…';
    listEl.append(loading);
    if (!dlg.open) dlg.showModal();
    const seq = ++loadSeq;
    load(currentKey).then((data) => {
      if (seq !== loadSeq) return;
      items = data.comments;
      ratings = data.ratings;
      player = getMe();
      myRating = player ? ratingOf(player.key) : 0;
      recordStats(currentKey, data);
      applyAccess();
      renderList();
      paintStars();
      paintAverage();
    }).catch(() => {
      if (seq !== loadSeq) return;
      listEl.replaceChildren();
      const p = document.createElement('li');
      p.className = 'comment-loading';
      p.textContent = '讀不到留言，請檢查網路後再試。';
      listEl.append(p);
      ratings = [];
      player = getMe();
      myRating = 0;
      applyAccess();
      paintStars();
      paintAverage('讀不到評分，請檢查網路後再試。');
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending || !currentKey) return;
    const me = getMe();
    msg.classList.remove('ok');
    if (!me) { msg.textContent = '請先登入玩家帳號。'; return; }
    const text = textInput.value.trim();
    if (!text) { msg.textContent = '請填留言內容。'; textInput.focus(); return; }
    if (text.length > 300) { msg.textContent = '留言內容最多 300 字。'; return; }
    sending = true;
    sendBtn.disabled = true;
    msg.textContent = '送出中…';
    const key = currentKey;
    try {
      const fresh = await load(key);
      const next = [...fresh.comments, { n: me.name, t: text, w: Date.now() }];
      await save(key, { comments: next, ratings: fresh.ratings });
      items = next;
      ratings = fresh.ratings;
      recordStats(key, { comments: next, ratings: fresh.ratings });
      renderList();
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

  $('commentLoginBtn').addEventListener('click', () => {
    if (window.openPlayerDialog) window.openPlayerDialog();
  });

  document.addEventListener('player:change', () => {
    if (!currentKey) return;
    player = getMe();
    myRating = player ? ratingOf(player.key) : 0;
    applyAccess();
    paintStars();
    paintAverage();
  });

  $('commentsClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => { loadSeq++; });

  window.openComments = openComments;

  // 如果 startGallery 比這支 script 先跑（games.js 從快取載入），這時才抓得到卡片統計
  if (window.refreshGameStats) window.refreshGameStats();
})();
