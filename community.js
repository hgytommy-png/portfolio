(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  社區：會員可以發佈文章或遊戲檔案；一般帳戶可以瀏覽和留言；
   *  所有帳號（一般、會員、作者）都能按讚（作者的讚有「作者讚」標記）。
   *  資料存在 textdb.online 的 hgytommy-pf-community（{ p: [貼文] }），
   *  遊戲檔案太大放不進同一筆 URL，切成每段 10000 字的 hgytommy-pf-community-f-<id>-<n>。
   * ------------------------------------------------------------------ */

  const API = 'https://textdb.online/';
  const KEY = 'hgytommy-pf-community';
  const FILE_KEY = 'hgytommy-pf-community-f-';
  const CHUNK = 10000;
  const MAX_FILE = 100000;

  const $ = (id) => document.getElementById(id);
  const view = $('community');
  if (!view) return;

  const listEl = $('cmList');
  const stateEl = $('cmState');
  const searchBox = $('cmSearchBox');
  const searchInput = $('cmSearch');
  const searchClear = $('cmSearchClear');
  const noMatchEl = $('cmNoMatch');
  const filterAllBtn = $('cmFilterAll');
  const filterArticleBtn = $('cmFilterArticle');
  const filterGameBtn = $('cmFilterGame');
  const sortNewBtn = $('cmSortNew');
  const sortOldBtn = $('cmSortOld');
  const sortLikeBtn = $('cmSortLike');
  const hintEl = $('cmComposeHint');
  const formEl = $('cmForm');
  const typeArticleBtn = $('cmTypeArticle');
  const typeGameBtn = $('cmTypeGame');
  const titleInput = $('cmTitle');
  const bodyInput = $('cmBody');
  const bodyCap = $('cmBodyCap');
  const fileWrap = $('cmFileWrap');
  const fileInput = $('cmFile');
  const msgEl = $('cmMsg');
  const sendBtn = $('cmSend');

  let posts = [];
  let loaded = false;
  let loading = false;
  let busy = false;
  let type = 'a';
  let loadSeq = 0;
  let query = '';
  const TYPE_KEY = 'portfolio:community-type';
  let filterType = 'all';   // all = 全部、a = 文章、g = 遊戲檔案
  try {
    const savedType = sessionStorage.getItem(TYPE_KEY);
    if (savedType === 'a' || savedType === 'g') filterType = savedType;
  } catch (e) {}
  const SORT_KEY = 'portfolio:community-sort';
  let sortMode = 'new';   // new = 最新、old = 最舊、like = 最多讚
  try {
    const savedSort = sessionStorage.getItem(SORT_KEY);
    if (savedSort === 'old' || savedSort === 'like') sortMode = savedSort;
  } catch (e) {}
  const blobUrls = new Map();
  const htmlCache = new Map();

  // 貼文搜尋：輸入 1 個字以上就只顯示標題或內容包含關鍵字的貼文（大小寫不分）
  function applyQuery() {
    query = searchInput ? searchInput.value.trim().toLowerCase() : '';
    if (searchBox) searchBox.classList.toggle('has-text', !!(searchInput && searchInput.value));
    renderFeed();
  }

  if (searchInput) {
    searchInput.addEventListener('input', applyQuery);
    searchInput.addEventListener('search', applyQuery);
  }
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      if (!searchInput) return;
      searchInput.value = '';
      applyQuery();
      searchInput.focus();
    });
  }

  // 類型篩選：全部／文章／遊戲檔案，可以跟搜尋一起用，選擇記在 sessionStorage
  const syncTypeFilter = () => {
    const pairs = [[filterAllBtn, 'all'], [filterArticleBtn, 'a'], [filterGameBtn, 'g']];
    pairs.forEach(([btn, value]) => {
      if (!btn) return;
      btn.setAttribute('aria-pressed', String(filterType === value));
      btn.classList.toggle('solid', filterType === value);
    });
  };
  const setFilterType = (value) => {
    filterType = value === 'a' || value === 'g' ? value : 'all';
    try { sessionStorage.setItem(TYPE_KEY, filterType); } catch (e) {}
    syncTypeFilter();
    renderFeed();
  };
  if (filterAllBtn) filterAllBtn.addEventListener('click', () => setFilterType('all'));
  if (filterArticleBtn) filterArticleBtn.addEventListener('click', () => setFilterType('a'));
  if (filterGameBtn) filterGameBtn.addEventListener('click', () => setFilterType('g'));
  syncTypeFilter();

  // 排序切換：最新／最舊／最多讚（作者讚也算），置頂永遠最上面，選擇記在 sessionStorage
  const syncSort = () => {
    const pairs = [[sortNewBtn, 'new'], [sortOldBtn, 'old'], [sortLikeBtn, 'like']];
    pairs.forEach(([btn, value]) => {
      if (!btn) return;
      btn.setAttribute('aria-pressed', String(sortMode === value));
      btn.classList.toggle('solid', sortMode === value);
    });
  };
  const setSortMode = (value) => {
    sortMode = value === 'old' || value === 'like' ? value : 'new';
    try { sessionStorage.setItem(SORT_KEY, sortMode); } catch (e) {}
    syncSort();
    renderFeed();
  };
  if (sortNewBtn) sortNewBtn.addEventListener('click', () => setSortMode('new'));
  if (sortOldBtn) sortOldBtn.addEventListener('click', () => setSortMode('old'));
  if (sortLikeBtn) sortLikeBtn.addEventListener('click', () => setSortMode('like'));
  syncSort();

  const b64url = (text) => {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  const unb64url = (text) => {
    const p = String(text).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(p + '='.repeat((4 - p.length % 4) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  };

  const getMe = () => (window.getPlayer ? window.getPlayer() : null);
  const getAuthor = () => (window.getAuthor ? window.getAuthor() : null);
  const nameKey = (n) => String(n == null ? '' : n).trim().toLowerCase();

  /* ---------- 刪除自己的貼文／留言：作者也能刪（按兩次確認） ---------- */
  const canDeletePost = (p) => {
    if (getAuthor()) return true;
    const me = getMe();
    if (!me || !p) return false;
    return p.k ? p.k === me.key : nameKey(p.n) === nameKey(me.name);
  };
  const canDeleteComment = (c) => {
    if (getAuthor()) return true;
    const me = getMe();
    return !!(me && c && nameKey(c.n) === nameKey(me.name));
  };
  const isOwnPost = (p) => {
    const me = getMe();
    if (!me || !p) return false;
    return p.k ? p.k === me.key : nameKey(p.n) === nameKey(me.name);
  };
  // 只有登入的玩家本人才看得到自己社區留言的「編輯」（作者不算）
  const isOwnComment = (c) => {
    const me = getMe();
    return !!(me && c && nameKey(c.n) === nameKey(me.name));
  };
  const hashStr = (text) => {
    let h = 2166136261;
    for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  };
  const commentKey = (c) => (typeof c.id === 'string' && c.id
    ? c.id
    : 'c' + c.w.toString(36) + '-' + hashStr(c.n + '|' + c.t));

  const when = (w) => {
    const d = new Date(w);
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };

  // 會員的頭像／顏色／徽章／稱號、會員身分（跟遊戲留言同一套設定）
  const memberStyle = (name) => {
    if (!window.getMemberStyles) return null;
    const map = window.getMemberStyles();
    return map ? map.get(nameKey(name)) || null : null;
  };
  const isMember = (name) => {
    if (!window.getMemberKeys) return false;
    const keys = window.getMemberKeys();
    return !!(keys && keys.has(nameKey(name)));
  };

  const validPost = (p) => p && typeof p.id === 'string' && typeof p.n === 'string' &&
    typeof p.h === 'string' && typeof p.w === 'number' && (p.t === 'a' || p.t === 'g');
  const validComment = (c) => c && typeof c.n === 'string' && typeof c.t === 'string' && typeof c.w === 'number';
  const likeList = (x) => (Array.isArray(x && x.lk) ? x.lk : []).filter((k) => typeof k === 'string');
  const authorLikeList = (x) => (Array.isArray(x && x.la) ? x.la : []).filter((k) => typeof k === 'string');

  /* ---------- 檢舉：每篇貼文有一份 fl 清單（原因＋時間） ---------- */
  const REPORTS = [
    { id: 'ads', label: '廣告' },
    { id: 'spam', label: '洗版' },
    { id: 'rude', label: '不雅' },
    { id: 'other', label: '其他' },
  ];
  const reportList = (x) => (Array.isArray(x && x.fl) ? x.fl : [])
    .filter((f) => f && REPORTS.some((r) => r.id === f.r));

  // textdb 的讀取偶爾會慢半拍：合併讀到的資料與畫面上已有的貼文，避免把剛發佈的內容蓋掉
  function mergePosts(fresh) {
    const byId = new Map();
    (fresh || []).forEach((p) => { if (p && p.id) byId.set(p.id, p); });
    posts.forEach((p) => { if (p && p.id && !byId.has(p.id)) byId.set(p.id, p); });
    return [...byId.values()];
  }

  async function loadPosts() {
    const res = await fetch(API + KEY + '?t=' + Date.now(), { cache: 'no-store' });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = (await res.text()).trim();
    if (!raw) return [];
    try {
      const json = JSON.parse(unb64url(raw));
      return json && Array.isArray(json.p) ? json.p.filter(validPost) : [];
    } catch (e) { return []; }
  }

  async function savePosts(list) {
    const value = b64url(JSON.stringify({ p: list }));
    const res = await fetch(API + 'update/?key=' + encodeURIComponent(KEY) + '&value=' + value, { cache: 'no-store' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (!res.ok || !json || json.status !== 1) throw new Error('HTTP ' + res.status);
  }

  /* ---------- 名字列：頭像＋名字（會員顏色／徽章／稱號／「會員」標記）；點名字打開玩家小卡 ---------- */
  const isAuthorName = (name) => {
    const key = nameKey(name);
    return Array.isArray(window.AUTHORS) && window.AUTHORS.some((a) => a && nameKey(a.name) === key);
  };
  function openCommunityCard(name) {
    if (!window.openPlayerCard) return;
    const key = nameKey(name);
    const postCount = posts.filter((p) => p && nameKey(p.n) === key).length;
    let commentCount = 0;
    posts.forEach((p) => {
      (Array.isArray(p.c) ? p.c : []).forEach((c) => {
        if (c && nameKey(c.n) === key) commentCount++;
      });
    });
    window.openPlayerCard(name, '社區發文 ' + postCount + ' 篇・留言 ' + commentCount + ' 則');
  }
  function whoBox(name) {
    const clickable = !isAuthorName(name);
    const wrap = document.createElement(clickable ? 'button' : 'span');
    if (clickable) {
      wrap.type = 'button';
      wrap.className = 'c-who cm-who';
      wrap.setAttribute('aria-haspopup', 'dialog');
      wrap.setAttribute('aria-label', '檢視 ' + name + ' 的玩家小卡');
      wrap.addEventListener('click', () => openCommunityCard(name));
    } else {
      wrap.className = 'cm-who';
    }
    const st = memberStyle(name);
    if (window.buildAvatar) wrap.append(window.buildAvatar(name, st ? st.av : '', st ? st.oc : ''));
    const b = document.createElement('b');
    b.textContent = name;
    if (st && st.col) b.classList.add('mc-' + st.col);
    if (st && st.bdg) {
      const glyph = document.createElement('span');
      glyph.className = 'c-bdg';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = st.bdg === 'heart' ? '♥' : '★';
      b.append(glyph);
    }
    wrap.append(b);
    if (isMember(name)) {
      const tag = document.createElement('span');
      tag.className = 'c-member';
      const ttl = st && typeof st.ttl === 'string' ? st.ttl : '';
      tag.textContent = '會員' + (ttl ? '・' + ttl : '');
      wrap.append(tag);
    }
    return wrap;
  }

  /* ---------- 按讚：玩家（一般或會員）按的是 lk、作者按的是 la（會顯示「作者讚」） ---------- */
  function postLikeRow(p) {
    const wrap = document.createElement('div');
    wrap.className = 'c-like';
    const me = getMe();
    const au = getAuthor();
    const likes = likeList(p);
    const al = authorLikeList(p);
    const total = likes.length + al.length;
    const mineP = me ? likes.includes(me.key) : false;
    const mineA = au ? al.includes(au.name) : false;
    const onlyAuthor = !me && !!au;

    const btn = document.createElement('button');
    btn.type = 'button';
    const pressed = onlyAuthor ? mineA : mineP;
    btn.className = 'like-btn' + (pressed ? ' on' : '');
    btn.disabled = !(me || au);
    btn.setAttribute('aria-pressed', String(pressed));
    btn.setAttribute('aria-label', (pressed ? '收回讚' : '按讚') + (onlyAuthor ? '（作者）' : '') + '：' + p.h);
    btn.textContent = (pressed ? '♥ ' : '♡ ') + total;
    btn.addEventListener('click', () => togglePostLike(p, onlyAuthor ? 'author' : 'player', btn));
    wrap.append(btn);

    // 同時登入玩家與作者時，另外一顆可以切換作者自己的讚
    if (me && au && !onlyAuthor) {
      const b2 = document.createElement('button');
      b2.type = 'button';
      b2.className = 'pill thin' + (mineA ? ' solid' : '');
      b2.textContent = mineA ? '收回作者讚' : '作者讚';
      b2.setAttribute('aria-pressed', String(mineA));
      b2.setAttribute('aria-label', (mineA ? '收回' : '按') + '作者讚：' + p.h);
      b2.addEventListener('click', () => togglePostLike(p, 'author', b2));
      wrap.append(b2);
    }

    if (al.length) {
      const mark = document.createElement('span');
      mark.className = 'c-author cm-aliked';
      mark.textContent = '作者讚';
      mark.title = '作者 ' + al.join('、') + ' 按了讚';
      wrap.append(mark);
    }
    return wrap;
  }

  async function togglePostLike(p, mode, btn) {
    const me = getMe();
    const au = getAuthor();
    const key = mode === 'author' ? (au && au.name) : (me && me.key);
    if (!key) return;
    btn.disabled = true;
    try {
      const fresh = mergePosts(await loadPosts());
      const next = fresh.map((x) => {
        if (x.id !== p.id) return x;
        if (mode === 'author') {
          const al = authorLikeList(x);
          return { ...x, la: al.includes(key) ? al.filter((k) => k !== key) : [...al, key] };
        }
        const lk = likeList(x);
        return { ...x, lk: lk.includes(key) ? lk.filter((k) => k !== key) : [...lk, key] };
      });
      await savePosts(next);
      posts = next;
      renderFeed();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '按讚失敗';
      setTimeout(() => { if (!view.hidden) renderFeed(); }, 1500);
    }
  }

  /* ---------- 留言：登入的玩家帳號（一般、會員）都能留言；會員的名字照之前設定、排前面 ---------- */
  function commentLikeRow(p, c) {
    const wrap = document.createElement('div');
    wrap.className = 'c-like';
    const me = getMe();
    const likes = likeList(c);
    const mine = me ? likes.includes(me.key) : false;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'like-btn' + (mine ? ' on' : '');
    btn.disabled = !me;
    btn.setAttribute('aria-pressed', String(mine));
    btn.setAttribute('aria-label', (mine ? '收回讚' : '按讚') + '：' + c.n);
    btn.textContent = (mine ? '♥ ' : '♡ ') + likes.length;
    btn.addEventListener('click', () => toggleCommentLike(p, c.id, btn));
    wrap.append(btn);
    if (isOwnComment(c)) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'pill thin';
      editBtn.textContent = '編輯';
      editBtn.setAttribute('aria-label', '編輯 ' + c.n + ' 的留言');
      editBtn.addEventListener('click', () => openCommentEdit(p, c, wrap));
      wrap.append(editBtn);
    }
    if (getAuthor()) {
      const replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'pill thin';
      replyBtn.textContent = '回覆';
      replyBtn.setAttribute('aria-label', '回覆 ' + c.n + ' 的留言');
      replyBtn.addEventListener('click', () => openCommentReply(p, c, wrap));
      wrap.append(replyBtn);
    }
    if (canDeleteComment(c)) {
      wrap.append(deleteButton('刪除 ' + c.n + ' 的留言', (b) => deleteComment(p, c, b)));
    }
    return wrap;
  }

  /* ---------- 作者回覆社區留言：回覆接在那則留言下面，帶「作者」標記與作者名稱 ---------- */
  function openCommentReply(p, c, anchor) {
    if (!getAuthor()) return;
    const host = anchor.closest('li');
    if (!host) return;
    const existing = host.querySelector(':scope > .cm-replyform');
    if (existing) { existing.querySelector('textarea').focus(); return; }
    const form = document.createElement('form');
    form.className = 'cm-cform cm-replyform';
    form.noValidate = true;
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = '回覆 ' + c.n + '（最多 300 個字）';
    const ta = document.createElement('textarea');
    ta.rows = 2;
    ta.maxLength = 300;
    ta.required = true;
    label.append(ta);
    const msg = document.createElement('p');
    msg.className = 'msg';
    const row = document.createElement('div');
    row.className = 'row';
    const send = document.createElement('button');
    send.type = 'submit';
    send.className = 'pill thin solid';
    send.textContent = '送出回覆';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pill thin';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => form.remove());
    row.append(send, cancel);
    form.append(label, msg, row);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const au = getAuthor();
      if (!au || busy) return;
      const text = ta.value.trim();
      msg.classList.remove('ok');
      if (!text) { msg.textContent = '請寫回覆內容。'; ta.focus(); return; }
      busy = true;
      send.disabled = true;
      msg.textContent = '送出中…';
      try {
        const fresh = mergePosts(await loadPosts());
        const key = commentKey(c);
        let found = false;
        const next = fresh.map((x) => {
          if (x.id !== p.id) return x;
          return {
            ...x,
            c: (Array.isArray(x.c) ? x.c : []).map((cc) => {
              if (!cc || commentKey(cc) !== key) return cc;
              found = true;
              const rid = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
              const rp = (Array.isArray(cc.rp) ? cc.rp : []).filter((r) => r && typeof r.t === 'string' && typeof r.w === 'number');
              return { ...cc, rp: [...rp, { id: rid, n: au.name, t: text, w: Date.now(), a: 1 }] };
            }),
          };
        });
        if (!found) throw new Error('comment missing');
        await savePosts(next);
        posts = next;
        busy = false;
        renderFeed();
      } catch (e) {
        busy = false;
        send.disabled = false;
        msg.textContent = '送出失敗，請再試一次。';
      }
    });
    host.append(form);
    ta.focus();
  }

  /* ---------- 編輯自己的社區留言：改內容，時間、按讚數、會員徽章與作者回覆都保留 ---------- */
  function openCommentEdit(p, c, anchor) {
    if (!isOwnComment(c)) return;
    const host = anchor.closest('li');
    if (!host) return;
    const existing = host.querySelector(':scope > .cm-editform');
    if (existing) { existing.querySelector('textarea').focus(); return; }
    const form = document.createElement('form');
    form.className = 'cm-cform cm-editform';
    form.noValidate = true;
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = '編輯留言（最多 300 個字）';
    const ta = document.createElement('textarea');
    ta.rows = 2;
    ta.maxLength = 300;
    ta.required = true;
    ta.value = String(c.t || '');
    label.append(ta);
    const msg = document.createElement('p');
    msg.className = 'msg';
    const row = document.createElement('div');
    row.className = 'row';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'pill thin solid';
    save.textContent = '儲存修改';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pill thin';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => form.remove());
    row.append(save, cancel);
    form.append(label, msg, row);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const text = ta.value.trim();
      msg.classList.remove('ok');
      if (!text) { msg.textContent = '請寫留言內容。'; ta.focus(); return; }
      if (Array.from(text).length > 300) { msg.textContent = '留言最多 300 個字。'; ta.focus(); return; }
      busy = true;
      save.disabled = true;
      msg.textContent = '儲存中…';
      try {
        const fresh = mergePosts(await loadPosts());
        const key = commentKey(c);
        let found = false;
        const next = fresh.map((x) => {
          if (x.id !== p.id) return x;
          return {
            ...x,
            c: (Array.isArray(x.c) ? x.c : []).map((cc) => {
              if (!cc || commentKey(cc) !== key) return cc;
              found = true;
              return { ...cc, t: text };
            }),
          };
        });
        if (!found) throw new Error('comment missing');
        await savePosts(next);
        posts = next;
        busy = false;
        renderFeed();
      } catch (e) {
        busy = false;
        save.disabled = false;
        msg.textContent = '儲存失敗，請再試一次。';
      }
    });
    host.append(form);
    ta.focus();
  }

  function replyList(replies) {
    const ul = document.createElement('ul');
    ul.className = 'cm-replies';
    replies.slice().sort((a, b) => a.w - b.w).forEach((r) => {
      const li = document.createElement('li');
      const head = document.createElement('div');
      head.className = 'cm-reply-head';
      const b = document.createElement('b');
      b.textContent = String(r.n || '作者');
      const tag = document.createElement('span');
      tag.className = 'c-author';
      tag.textContent = '作者';
      const time = document.createElement('time');
      time.textContent = when(r.w);
      head.append(b, tag, time);
      const text = document.createElement('p');
      text.textContent = String(r.t);
      li.append(head, text);
      ul.append(li);
    });
    return ul;
  }

  // 兩段式刪除按鈕：第一次按變「再按一次」，4 秒內再按才真的刪（跟其他地方的刪除一樣）
  function deleteButton(label, action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill thin';
    btn.textContent = '刪除';
    btn.setAttribute('aria-label', label);
    let armed = 0;
    const disarm = () => { armed = 0; btn.textContent = '刪除'; btn.classList.remove('solid'); };
    btn.addEventListener('click', async () => {
      const now = Date.now();
      if (!armed || now - armed > 4000) {
        armed = now;
        btn.textContent = '再按一次';
        btn.classList.add('solid');
        setTimeout(() => { if (armed && Date.now() - armed >= 4000) disarm(); }, 4200);
        return;
      }
      disarm();
      await action(btn);
    });
    return btn;
  }

  async function deletePost(p, btn) {
    if (!canDeletePost(p)) return;
    btn.disabled = true;
    btn.textContent = '刪除中…';
    try {
      const fresh = mergePosts(await loadPosts());
      if (!fresh.some((x) => x.id === p.id)) throw new Error('post missing');
      const next = fresh.filter((x) => x.id !== p.id);
      await savePosts(next);
      posts = next;
      renderFeed();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '刪除失敗';
      setTimeout(() => { if (!view.hidden) renderFeed(); }, 1500);
    }
  }

  async function deleteComment(p, c, btn) {
    if (!canDeleteComment(c)) return;
    btn.disabled = true;
    btn.textContent = '刪除中…';
    const key = commentKey(c);
    try {
      const fresh = mergePosts(await loadPosts());
      if (!fresh.some((x) => x.id === p.id)) throw new Error('post missing');
      const next = fresh.map((x) => {
        if (x.id !== p.id) return x;
        return { ...x, c: (Array.isArray(x.c) ? x.c : []).filter((cc) => !cc || commentKey(cc) !== key) };
      });
      await savePosts(next);
      posts = next;
      renderFeed();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '刪除失敗';
      setTimeout(() => { if (!view.hidden) renderFeed(); }, 1500);
    }
  }

  // 編輯自己的貼文：改標題和內容（遊戲檔案是說明），其他欄位（時間、讚、留言、置頂）都留著
  function openPostEdit(p, li) {
    const open = li.querySelector(':scope > .cm-editform');
    if (open) { open.querySelector('input').focus(); return; }
    const isArticle = p.t !== 'g';
    const form = document.createElement('form');
    form.className = 'cm-cform cm-editform';
    form.noValidate = true;

    const titleLabel = document.createElement('label');
    titleLabel.className = 'field';
    titleLabel.textContent = '標題（最多 60 個字）';
    const titleInput = document.createElement('input');
    titleInput.maxLength = 60;
    titleInput.required = true;
    titleInput.autocomplete = 'off';
    titleInput.value = p.h || '';
    titleLabel.append(titleInput);

    const bodyLabel = document.createElement('label');
    bodyLabel.className = 'field';
    bodyLabel.textContent = isArticle ? '內容（最多 1000 個字）' : '說明（可省略，最多 1000 個字）';
    const bodyInput = document.createElement('textarea');
    bodyInput.rows = 4;
    bodyInput.maxLength = 1000;
    bodyInput.required = isArticle;
    bodyInput.value = p.b || '';
    bodyLabel.append(bodyInput);

    const msg = document.createElement('p');
    msg.className = 'msg';
    const row = document.createElement('div');
    row.className = 'row';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'pill thin solid';
    save.textContent = '儲存修改';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pill thin';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => form.remove());
    row.append(save, cancel);
    form.append(titleLabel, bodyLabel, msg, row);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const title = titleInput.value.trim();
      const body = bodyInput.value.trim();
      msg.classList.remove('ok');
      if (!title) { msg.textContent = '請填標題。'; titleInput.focus(); return; }
      if (Array.from(title).length > 60) { msg.textContent = '標題最多 60 個字。'; titleInput.focus(); return; }
      if (isArticle && !body) { msg.textContent = '請填文章內容。'; bodyInput.focus(); return; }
      if (Array.from(body).length > 1000) { msg.textContent = '內容最多 1000 個字。'; bodyInput.focus(); return; }
      busy = true;
      save.disabled = true;
      msg.textContent = '儲存中…';
      try {
        const fresh = mergePosts(await loadPosts());
        if (!fresh.some((x) => x.id === p.id)) throw new Error('post missing');
        const next = fresh.map((x) => (x.id === p.id ? { ...x, h: title, b: body } : x));
        await savePosts(next);
        posts = next;
        busy = false;
        renderFeed();
      } catch (e) {
        busy = false;
        save.disabled = false;
        msg.textContent = '儲存失敗，請檢查網路後再試。';
      }
    });

    li.append(form);
    titleInput.focus();
  }

  async function toggleCommentLike(p, cId, btn) {
    const me = getMe();
    if (!me) return;
    btn.disabled = true;
    try {
      const fresh = mergePosts(await loadPosts());
      const next = fresh.map((x) => {
        if (x.id !== p.id) return x;
        return {
          ...x,
          c: (Array.isArray(x.c) ? x.c : []).map((c) => {
            if (!c || c.id !== cId) return c;
            const lk = likeList(c);
            return { ...c, lk: lk.includes(me.key) ? lk.filter((k) => k !== me.key) : [...lk, me.key] };
          }),
        };
      });
      await savePosts(next);
      posts = next;
      renderFeed();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '按讚失敗';
      setTimeout(() => { if (!view.hidden) renderFeed(); }, 1500);
    }
  }

  function commentNode(p, c) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.className = 'cm-chead';
    head.append(whoBox(c.n));
    const time = document.createElement('time');
    time.textContent = when(c.w);
    head.append(time);
    li.append(head);
    const text = document.createElement('p');
    text.textContent = c.t;
    li.append(text);
    li.append(commentLikeRow(p, c));
    const replies = (Array.isArray(c.rp) ? c.rp : []).filter((r) => r && typeof r.t === 'string' && typeof r.w === 'number');
    if (replies.length) li.append(replyList(replies));
    return li;
  }

  function commentForm(p) {
    const me = getMe();
    if (!me) {
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = '登入玩家帳號後才能留言。';
      return hint;
    }
    const form = document.createElement('form');
    form.className = 'cm-cform';
    form.noValidate = true;
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = '留言（最多 300 個字）';
    const ta = document.createElement('textarea');
    ta.rows = 2;
    ta.maxLength = 300;
    ta.required = true;
    label.append(ta);
    const msg = document.createElement('p');
    msg.className = 'msg';
    const row = document.createElement('div');
    row.className = 'row';
    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = 'pill thin solid';
    btn.textContent = '送出留言';
    row.append(btn);
    form.append(label, msg, row);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const who = getMe();
      if (!who || busy) return;
      const text = ta.value.trim();
      msg.classList.remove('ok');
      if (!text) { msg.textContent = '請寫留言內容。'; ta.focus(); return; }
      busy = true;
      btn.disabled = true;
      msg.textContent = '送出中…';
      try {
        const fresh = mergePosts(await loadPosts());
        const cid = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const next = fresh.map((x) => (x.id === p.id
          ? { ...x, c: [...(Array.isArray(x.c) ? x.c : []), { id: cid, n: who.name, t: text, w: Date.now() }] }
          : x));
        await savePosts(next);
        posts = next;
        busy = false;
        renderFeed();
      } catch (e) {
        busy = false;
        btn.disabled = false;
        msg.textContent = '送出失敗，請再試一次。';
      }
    });
    return form;
  }

  function commentBlock(p) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-comments';
    const comments = (Array.isArray(p.c) ? p.c : []).filter(validComment);
    const h = document.createElement('h4');
    h.textContent = '留言（' + comments.length + '）';
    wrap.append(h);
    if (comments.length) {
      // 會員排前面，同一層裡新的在前（跟遊戲留言一樣）
      const rank = (c) => (isMember(c.n) ? 1 : 0);
      const sorted = [...comments].sort((a, b) => rank(b) - rank(a) || b.w - a.w);
      const ul = document.createElement('ul');
      ul.className = 'cm-clist';
      sorted.forEach((c) => ul.append(commentNode(p, c)));
      wrap.append(ul);
    } else {
      const none = document.createElement('p');
      none.className = 'hint';
      none.textContent = '還沒有留言，寫下第一則吧。';
      wrap.append(none);
    }
    wrap.append(commentForm(p));
    return wrap;
  }

  /* ---------- 開啟／下載遊戲檔案：把分段讀回來組成 HTML ---------- */
  async function readGameHtml(p) {
    if (htmlCache.has(p.id)) return htmlCache.get(p.id);
    const count = Math.max(1, Math.min(30, Number(p.fc) || 1));
    const parts = [];
    for (let i = 0; i < count; i++) {
      let part = '';
      for (let attempt = 0; attempt < 3 && !part; attempt++) {
        const res = await fetch(API + FILE_KEY + p.id + '-' + i + '?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        part = unb64url((await res.text()).trim());
        if (!part && attempt < 2) await new Promise((r) => setTimeout(r, 900));
      }
      if (!part) throw new Error('empty chunk');
      parts.push(part);
    }
    const html = parts.join('');
    htmlCache.set(p.id, html);
    return html;
  }

  async function openGameFile(p, btn, label) {
    if (btn.disabled) return;
    const cached = blobUrls.get(p.id);
    const win = window.open('', '_blank');
    if (cached) {
      if (win) win.location.href = cached; else location.href = cached;
      return;
    }
    btn.disabled = true;
    btn.textContent = '讀取中…';
    try {
      const html = await readGameHtml(p);
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      blobUrls.set(p.id, url);
      if (win) win.location.href = url; else location.href = url;
      btn.disabled = false;
      btn.textContent = '開啟遊戲';
    } catch (e) {
      if (win) { try { win.close(); } catch (err) {} }
      btn.disabled = false;
      btn.textContent = '讀不到檔案';
      setTimeout(() => { if (!view.hidden) renderFeed(); }, 1500);
    }
  }

  // 下載遊戲檔案：用原本的檔名，沒有檔名就用「標題.html」；讀不到就顯示訊息
  async function downloadGameFile(p, btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = '讀取中…';
    try {
      const html = await readGameHtml(p);
      const orig = typeof p.fn === 'string' ? p.fn.trim() : '';
      const name = orig || ((p.h || '遊戲') + '.html');
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      btn.disabled = false;
      btn.textContent = '下載';
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '讀不到檔案';
      setTimeout(() => { if (!view.hidden) renderFeed(); }, 1500);
    }
  }

  function postNode(p) {
    const li = document.createElement('li');
    li.className = 'cm-post';

    const head = document.createElement('div');
    head.className = 'cm-head';
    head.append(whoBox(p.n));
    if (p.pin) {
      const pin = document.createElement('span');
      pin.className = 'c-pin';
      pin.textContent = '置頂';
      head.append(pin);
    }
    const typeTag = document.createElement('span');
    typeTag.className = 'cm-type';
    typeTag.textContent = p.t === 'g' ? '遊戲檔案' : '文章';
    head.append(typeTag);
    const time = document.createElement('time');
    time.textContent = when(p.w);
    head.append(time);
    // 作者登入時才看得到「置頂」按鈕
    if (getAuthor()) {
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'pill thin' + (p.pin ? ' solid' : '');
      pinBtn.textContent = p.pin ? '取消置頂' : '置頂';
      pinBtn.setAttribute('aria-label', (p.pin ? '取消置頂：' : '置頂：') + p.h);
      pinBtn.addEventListener('click', () => togglePin(p, pinBtn));
      head.append(pinBtn);
    }
    li.append(head);

    const title = document.createElement('h3');
    title.className = 'cm-title';
    title.textContent = p.h;
    li.append(title);

    if (p.b) {
      const body = document.createElement('p');
      body.className = 'cm-body';
      body.textContent = p.b;
      li.append(body);
    }

    if (p.t === 'g') {
      const row = document.createElement('div');
      row.className = 'cm-file';
      const fn = document.createElement('span');
      fn.textContent = '🎮 ' + (p.fn || '遊戲檔案');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'pill thin solid';
      open.textContent = '開啟遊戲';
      open.setAttribute('aria-label', '開啟 ' + p.h + ' 的遊戲檔案');
      open.addEventListener('click', () => openGameFile(p, open));
      const download = document.createElement('button');
      download.type = 'button';
      download.className = 'pill thin';
      download.textContent = '下載';
      download.setAttribute('aria-label', '下載 ' + p.h + ' 的遊戲檔案');
      download.addEventListener('click', () => downloadGameFile(p, download));
      row.append(fn, open, download);
      li.append(row);
    }

    li.append(postLikeRow(p));
    li.append(postFlagRow(p, li));
    li.append(commentBlock(p));
    return li;
  }

  /* ---------- 檢舉貼文：選原因後記進那篇的 fl 清單，貼文內容不受影響 ---------- */
  function postFlagRow(p, li) {
    const wrap = document.createElement('div');
    wrap.className = 'c-like';
    const n = reportList(p).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'flag-btn' + (n ? ' on' : '');
    btn.disabled = n > 0;
    btn.textContent = n ? '已檢舉' : '檢舉';
    btn.setAttribute('aria-label', (n ? '已檢舉 ' : '檢舉 ') + '貼文：' + p.h);
    btn.addEventListener('click', () => openPostReport(p));
    wrap.append(btn);
    if (isOwnPost(p)) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'pill thin';
      editBtn.textContent = '編輯';
      editBtn.setAttribute('aria-label', '編輯貼文：' + p.h);
      editBtn.addEventListener('click', () => openPostEdit(p, li));
      wrap.append(editBtn);
    }
    if (canDeletePost(p)) {
      wrap.append(deleteButton('刪除貼文：' + p.h, (b) => deletePost(p, b)));
    }
    return wrap;
  }

  const postReportDlg = $('postReportDlg');
  const postReportWho = $('postReportWho');
  const postReportReasons = $('postReportReasons');
  const postReportMsg = $('postReportMsg');
  let postReportTarget = null;

  function openPostReport(p) {
    if (!postReportDlg) return;
    postReportTarget = p;
    if (postReportWho) postReportWho.textContent = '檢舉「' + p.h + '」：選一個原因。';
    if (postReportMsg) { postReportMsg.textContent = ''; postReportMsg.classList.remove('ok'); }
    if (!postReportDlg.open) postReportDlg.showModal();
  }

  async function sendPostReport(reason) {
    const t = postReportTarget;
    if (!t) return;
    if (postReportMsg) { postReportMsg.textContent = '送出中…'; postReportMsg.classList.remove('ok'); }
    try {
      const fresh = mergePosts(await loadPosts());
      if (!fresh.some((x) => x.id === t.id)) throw new Error('post missing');
      const entry = { r: reason, w: Date.now() };
      const next = fresh.map((x) => {
        if (x.id !== t.id) return x;
        if (reportList(x).length) return x;
        return { ...x, fl: [...reportList(x), entry] };
      });
      await savePosts(next);
      posts = next;
      postReportTarget = null;
      if (postReportDlg && postReportDlg.open) postReportDlg.close();
      renderFeed();
    } catch (e) {
      if (postReportMsg) postReportMsg.textContent = '檢舉失敗，請檢查網路後再試。';
    }
  }

  if (postReportReasons) {
    REPORTS.forEach((r) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill thin';
      b.textContent = r.label;
      b.addEventListener('click', () => sendPostReport(r.id));
      postReportReasons.append(b);
    });
  }
  if (postReportDlg) {
    const close = $('postReportClose');
    if (close) close.addEventListener('click', () => postReportDlg.close());
    postReportDlg.addEventListener('close', () => { postReportTarget = null; });
  }

  // 作者置頂：同一時間只有一篇置頂（置頂新的一篇會取代舊的），狀態存在共用社區資料的 pin
  async function togglePin(p, btn) {
    if (!getAuthor()) return;
    btn.disabled = true;
    try {
      const fresh = mergePosts(await loadPosts());
      const target = p.pin ? null : p.id;
      const next = fresh.map((x) => {
        const copy = { ...x };
        if (target && x.id === target) copy.pin = 1;
        else delete copy.pin;
        return copy;
      });
      await savePosts(next);
      posts = next;
      renderFeed();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '置頂失敗';
      setTimeout(() => { if (!view.hidden) renderFeed(); }, 1500);
    }
  }

  function renderFeed() {
    if (!listEl) return;
    listEl.replaceChildren();
    const q = query;
    const totalLikes = (p) => likeList(p).length + authorLikeList(p).length;
    const sorted = [...posts]
      .sort((a, b) => {
        const pinDiff = (b.pin ? 1 : 0) - (a.pin ? 1 : 0);
        if (pinDiff) return pinDiff;
        if (sortMode === 'old') return a.w - b.w;
        if (sortMode === 'like') return totalLikes(b) - totalLikes(a) || b.w - a.w;
        return b.w - a.w;
      })
      .filter((p) => (filterType === 'all' || p.t === filterType) &&
        (!q ||
          String(p.h || '').toLowerCase().includes(q) ||
          String(p.b || '').toLowerCase().includes(q)));
    sorted.forEach((p) => listEl.append(postNode(p)));
    if (noMatchEl) noMatchEl.hidden = !((q || filterType !== 'all') && posts.length > 0 && sorted.length === 0);
    if (stateEl && !loading) {
      stateEl.textContent = posts.length ? '' : '社區還沒有內容。會員發佈文章或遊戲檔案後就會出現在這裡。';
    }
  }

  async function loadFeed() {
    const seq = ++loadSeq;
    loading = true;
    if (stateEl) stateEl.textContent = '正在讀取社區內容…';
    try {
      const list = await loadPosts();
      if (seq !== loadSeq) return;
      posts = list;
      loaded = true;
      loading = false;
      renderFeed();
    } catch (e) {
      if (seq !== loadSeq) return;
      loading = false;
      if (listEl) listEl.replaceChildren();
      if (stateEl) stateEl.textContent = '讀不到社區內容，請檢查網路後再試。';
    }
  }

  /* ---------- 發佈：只有會員帳號看得到表單（文章或單一 HTML 遊戲檔案） ---------- */
  function paintComposer() {
    const me = getMe();
    const member = !!(me && isMember(me.name));
    if (formEl) formEl.hidden = !member;
    if (hintEl) {
      if (member) {
        hintEl.hidden = true;
        hintEl.textContent = '';
      } else if (!me) {
        hintEl.hidden = false;
        hintEl.textContent = '會員帳號登入後可以發佈文章或遊戲檔案。';
      } else {
        hintEl.hidden = false;
        hintEl.textContent = '會員帳號才能發佈文章或遊戲檔案。';
      }
    }
  }

  function setType(next) {
    type = next === 'g' ? 'g' : 'a';
    const isGame = type === 'g';
    if (typeArticleBtn) {
      typeArticleBtn.setAttribute('aria-pressed', String(!isGame));
      typeArticleBtn.classList.toggle('solid', !isGame);
    }
    if (typeGameBtn) {
      typeGameBtn.setAttribute('aria-pressed', String(isGame));
      typeGameBtn.classList.toggle('solid', isGame);
    }
    if (fileWrap) fileWrap.hidden = !isGame;
    if (fileInput) fileInput.required = isGame;
    if (bodyInput) bodyInput.required = !isGame;
    if (bodyCap) bodyCap.textContent = isGame ? '說明（可省略，最多 1000 個字）' : '內容（最多 1000 個字）';
  }

  if (typeArticleBtn) typeArticleBtn.addEventListener('click', () => setType('a'));
  if (typeGameBtn) typeGameBtn.addEventListener('click', () => setType('g'));
  setType('a');

  async function putChunk(key, text) {
    const res = await fetch(API + 'update/?key=' + encodeURIComponent(key) + '&value=' + b64url(text), { cache: 'no-store' });
    const body = await res.text();
    let json = null;
    try { json = JSON.parse(body); } catch (e) {}
    if (!res.ok || !json || json.status !== 1) throw new Error('HTTP ' + res.status);
  }

  if (formEl) {
    formEl.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const me = getMe();
      if (!me || !isMember(me.name)) return;
      const title = titleInput ? titleInput.value.trim() : '';
      const body = bodyInput ? bodyInput.value.trim() : '';
      if (msgEl) msgEl.classList.remove('ok');
      if (!title) {
        if (msgEl) msgEl.textContent = '請填標題。';
        if (titleInput) titleInput.focus();
        return;
      }
      if (type === 'a' && !body) {
        if (msgEl) msgEl.textContent = '請填文章內容。';
        if (bodyInput) bodyInput.focus();
        return;
      }
      let fileName = '';
      let fileText = '';
      if (type === 'g') {
        const f = fileInput && fileInput.files ? fileInput.files[0] : null;
        if (!f) { if (msgEl) msgEl.textContent = '請選一個 HTML 遊戲檔案。'; return; }
        if (f.size > MAX_FILE) { if (msgEl) msgEl.textContent = '檔案太大（最多 100KB）。'; return; }
        try { fileText = await f.text(); } catch (e) { if (msgEl) msgEl.textContent = '讀不到這個檔案。'; return; }
        if (!fileText.trim()) { if (msgEl) msgEl.textContent = '這個檔案是空的。'; return; }
        if (fileText.length > MAX_FILE) { if (msgEl) msgEl.textContent = '檔案太大（最多 100KB）。'; return; }
        fileName = f.name || 'game.html';
      }
      busy = true;
      if (sendBtn) sendBtn.disabled = true;
      if (msgEl) msgEl.textContent = type === 'g' ? '上傳遊戲檔案中…' : '發佈中…';
      try {
        const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        let fc = 0;
        if (type === 'g') {
          fc = Math.ceil(fileText.length / CHUNK);
          for (let i = 0; i < fc; i++) {
            await putChunk(FILE_KEY + id + '-' + i, fileText.slice(i * CHUNK, (i + 1) * CHUNK));
            if (msgEl) msgEl.textContent = '上傳遊戲檔案中…（' + (i + 1) + '／' + fc + '）';
          }
        }
        const fresh = mergePosts(await loadPosts());
        const post = { id, k: me.key, n: me.name, t: type, h: title, b: body, w: Date.now(), lk: [], la: [], c: [] };
        if (type === 'g') { post.fn = fileName; post.fs = fileText.length; post.fc = fc; }
        const next = [...fresh, post];
        await savePosts(next);
        posts = next;
        if (titleInput) titleInput.value = '';
        if (bodyInput) bodyInput.value = '';
        if (fileInput) fileInput.value = '';
        if (msgEl) {
          msgEl.textContent = type === 'g' ? '遊戲檔案已發佈。' : '文章已發佈。';
          msgEl.classList.add('ok');
        }
        renderFeed();
      } catch (e) {
        if (msgEl) msgEl.textContent = '發佈失敗，請檢查網路後再試。';
      } finally {
        busy = false;
        if (sendBtn) sendBtn.disabled = false;
      }
    });
  }

  // 從 index.html 的 #community 路由呼叫
  window.showCommunity = () => {
    paintComposer();
    loadFeed();
  };

  /* ---------- 作者面板：被檢舉的貼文（忽略清紀錄、刪除移除整篇） ---------- */
  window.loadReportedPosts = async () => {
    const list = await loadPosts();
    const out = [];
    list.forEach((p) => {
      const reports = reportList(p);
      if (!reports.length) return;
      out.push({
        id: p.id,
        title: p.h,
        who: p.n,
        type: p.t,
        text: p.b || (p.fn ? '遊戲檔案：' + p.fn : '（沒有內容）'),
        when: p.w,
        reports,
      });
    });
    out.sort((a, b) => b.reports.length - a.reports.length || b.when - a.when);
    return out;
  };

  // action: 'ignore' 清掉這篇的檢舉紀錄；'delete' 直接移除整篇貼文
  window.resolvePostReports = async (entry, action) => {
    const fresh = await loadPosts();
    if (!fresh.some((p) => p.id === entry.id)) throw new Error('post missing');
    let next;
    if (action === 'delete') {
      next = fresh.filter((p) => p.id !== entry.id);
    } else {
      next = fresh.map((p) => {
        if (p.id !== entry.id) return p;
        const copy = { ...p };
        delete copy.fl;
        return copy;
      });
    }
    await savePosts(next);
    posts = next;
    if (!view.hidden) renderFeed();
    return next;
  };

  document.addEventListener('player:change', () => {
    paintComposer();
    if (!view.hidden) renderFeed();
  });
  document.addEventListener('author:change', () => {
    if (!view.hidden) renderFeed();
  });
  document.addEventListener('members:change', () => {
    paintComposer();
    if (!view.hidden) renderFeed();
  });

  paintComposer();
  if (!view.hidden) loadFeed();
})();
