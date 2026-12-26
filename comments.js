(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  遊戲留言區 ＋ 星級評分：存在 textdb.online（免費文字 API），
   *  所有訪客共用同一份。每款遊戲一個 key，內容用 base64url 包起來。
   *  紀錄格式：{ c: [留言], r: [評分] }
   *  留言：{ id, n: 名字, t: 內容, w: 時間, rp: [作者回覆], pin: 1（置頂）, lk: [按讚的玩家 key] }
   *  作者回覆：{ n, t, w, a: 1, lk: [按讚的玩家 key] }
   *  有登入玩家帳號才能留言與評分；顯示的名字就是登入的帳號名稱。
   *  會員身分存在玩家帳號資料（m: 1，只有作者能開通），會員的名字旁多一個「會員」徽章，
   *  會員的留言排在一般留言前面（置頂仍然最上面）。
   *  作者（作者面板登入）可以回覆某一則留言、刪除不適當的留言。
   * ------------------------------------------------------------------ */

  const PREFIX = 'hgytommy-pf-c-';
  const API = 'https://textdb.online/';

  const $ = (id) => document.getElementById(id);
  const panel = $('commentsSection');
  if (!panel) return;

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
  const authorHintEl = $('commentAuthorHint');
  const searchBox = $('commentSearchBox');
  const searchInput = $('commentSearch');
  const searchClear = $('commentSearchClear');
  const noMatchEl = $('commentNoMatch');
  const newHintEl = $('commentsNew');

  let player = null;
  let author = null;
  let currentKey = '';
  let currentSlug = '';
  let flashId = '';
  let flashTimer = 0;
  let items = [];
  let ratings = [];
  let myRating = 0;
  let loadSeq = 0;
  let sending = false;
  let ratingBusy = false;
  let query = '';
  // 留言排序：最新到舊（預設）或最舊到新，只影響同一層裡的時間順序，記在 sessionStorage
  const SORT_KEY = 'portfolio:comment-sort';
  const sortNewBtn = $('commentSortNew');
  const sortOldBtn = $('commentSortOld');
  let order = 'new';
  try {
    const savedOrder = sessionStorage.getItem(SORT_KEY);
    if (savedOrder === 'old' || savedOrder === 'new') order = savedOrder;
  } catch (e) {}

  function paintOrder() {
    const isOld = order === 'old';
    if (sortNewBtn) {
      sortNewBtn.setAttribute('aria-pressed', String(!isOld));
      sortNewBtn.classList.toggle('solid', !isOld);
    }
    if (sortOldBtn) {
      sortOldBtn.setAttribute('aria-pressed', String(isOld));
      sortOldBtn.classList.toggle('solid', isOld);
    }
  }

  function setOrder(next) {
    order = next === 'old' ? 'old' : 'new';
    try { sessionStorage.setItem(SORT_KEY, order); } catch (e) {}
    paintOrder();
    renderList();
  }

  if (sortNewBtn) sortNewBtn.addEventListener('click', () => setOrder('new'));
  if (sortOldBtn) sortOldBtn.addEventListener('click', () => setOrder('old'));
  paintOrder();

  // 留言搜尋：輸入 1 個字以上就只顯示內容包含關鍵字的留言（大小寫不分）
  function applyQuery() {
    query = searchInput ? searchInput.value.trim().toLowerCase() : '';
    if (searchBox) searchBox.classList.toggle('has-text', !!(searchInput && searchInput.value));
    renderList();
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

  function resetQuery() {
    query = '';
    if (searchInput) searchInput.value = '';
    if (searchBox) searchBox.classList.remove('has-text');
    if (noMatchEl) noMatchEl.hidden = true;
  }

  const getMe = () => (window.getPlayer ? window.getPlayer() : null);

  /* ---------- 玩家小卡：點名字或頭像打開（頭像、名字、會員、加入日期、這款遊戲的留言數） ---------- */
  const cardDlg = $('playerCardDlg');
  const cardAvatar = $('pcAvatar');
  const cardName = $('pcName');
  const cardTitle = $('pcTitle');
  const cardMeta = $('pcMeta');
  const cardCount = $('pcCount');
  const nameKey = (name) => String(name == null ? '' : name).trim().toLowerCase();

  function openCard(name, countText) {
    if (!cardDlg) return;
    const key = nameKey(name);
    const acc = window.getPlayerAccount ? window.getPlayerAccount(key) : null;
    const who = acc ? acc.n : String(name == null ? '' : name).trim();
    if (cardAvatar) {
      cardAvatar.replaceChildren();
      if (window.buildAvatar) cardAvatar.append(window.buildAvatar(who, acc ? acc.av : '', acc ? acc.oc : ''));
    }
    if (cardName) cardName.textContent = who;
    // 有稱號的會員，小卡名字下方多顯示「會員・稱號」；沒填就維持原樣
    if (cardTitle) {
      const ttl = acc && acc.m && typeof acc.ttl === 'string' ? acc.ttl : '';
      cardTitle.hidden = !ttl;
      cardTitle.textContent = ttl ? '會員・' + ttl : '';
    }
    if (cardMeta) {
      cardMeta.replaceChildren();
      if (acc && acc.m) {
        const tag = document.createElement('span');
        tag.className = 'c-member';
        tag.textContent = '會員';
        cardMeta.append(tag);
      }
      const date = document.createElement('span');
      date.textContent = '加入日期：' + (acc && acc.w ? when(acc.w).split(' ')[0] : '—');
      cardMeta.append(date);
    }
    if (cardCount) {
      if (typeof countText === 'string') {
        cardCount.textContent = countText;
      } else {
        const count = items.filter((c) => c && nameKey(c.n) === key).length;
        cardCount.textContent = '這款遊戲的留言數：' + count;
      }
    }
    if (!cardDlg.open) cardDlg.showModal();
  }
  // 社區等其他地方也可以打開同一張玩家小卡，並換掉最後一行的統計文字
  window.openPlayerCard = openCard;

  if (cardDlg) {
    $('pcClose').addEventListener('click', () => cardDlg.close());
    cardDlg.addEventListener('click', (event) => { if (event.target === cardDlg) cardDlg.close(); });
  }

  /* ---------- 我的留言：這位玩家在每款遊戲留過幾則、最後一則時間；點一列跳到該遊戲的留言串 ---------- */
  const myListEl = $('myCommentsList');
  const myStateEl = $('myCommentsState');
  let mySeq = 0;
  let myBusy = false;

  function gotoGameComments(slug) {
    const dlg = $('playerDlg');
    if (dlg && dlg.open) dlg.close();
    const target = '#game=' + slug;
    if (location.hash !== target) location.hash = target;
    setTimeout(() => {
      const detail = $('detail');
      const el = $('commentsSection');
      if (el && detail && !detail.hidden) el.scrollIntoView({ block: 'start' });
    }, 150);
  }

  function drawMyComments(results) {
    if (!myListEl || !myStateEl) return;
    myListEl.replaceChildren();
    const rows = results.filter((r) => r && !r.unreadable && r.count > 0);
    const bad = results.filter((r) => r && r.unreadable);
    rows.forEach((r) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'my-row';
      btn.setAttribute('aria-label', '前往 ' + r.title + ' 的留言串');
      const b = document.createElement('b');
      b.textContent = r.title;
      const cnt = document.createElement('span');
      cnt.className = 'hint';
      cnt.textContent = r.count + ' 則';
      const last = document.createElement('span');
      last.className = 'hint';
      last.textContent = '最後一則：' + (r.last ? when(r.last) : '—');
      const go = document.createElement('span');
      go.className = 'go';
      go.setAttribute('aria-hidden', 'true');
      go.textContent = '前往留言 ›';
      btn.append(b, cnt, last, go);
      btn.addEventListener('click', () => gotoGameComments(r.slug));
      li.append(btn);
      myListEl.append(li);
    });
    bad.forEach((r) => {
      const li = document.createElement('li');
      li.className = 'bad';
      const b = document.createElement('b');
      b.textContent = r.title;
      const s = document.createElement('span');
      s.className = 'hint';
      s.textContent = '讀不到';
      li.append(b, s);
      myListEl.append(li);
    });
    if (!rows.length && !bad.length) {
      myStateEl.textContent = '你在看得到的遊戲裡還沒有留言。';
    } else if (!rows.length) {
      myStateEl.textContent = '其他遊戲目前讀不到，稍後再試。';
    } else {
      myStateEl.textContent = '點一列就跳到該遊戲的留言串。';
    }
  }

  // 玩家帳號面板打開時呼叫（只讀共用留言資料，不會改到其他帳號）
  window.renderMyComments = () => {
    if (!myListEl || !myStateEl) return;
    const me = getMe();
    myListEl.replaceChildren();
    if (!me) { myStateEl.textContent = ''; return; }
    if (myBusy) return;
    const games = Array.isArray(window.GAMES) ? window.GAMES.slice() : [];
    const seq = ++mySeq;
    myBusy = true;
    myStateEl.textContent = '正在讀取你的留言…';
    const results = new Array(games.length).fill(null);
    (async () => {
      try {
        for (let i = 0; i < games.length; i += 5) {
          const chunk = games.slice(i, i + 5);
          await Promise.all(chunk.map(async (g, j) => {
            const idx = i + j;
            const key = gameKey(g);
            const title = (g && g.title) || '未命名';
            const slug = key.slice(PREFIX.length);
            try {
              const data = await load(key);
              const mine = data.comments.filter((c) => c && nameKey(c.n) === me.key);
              results[idx] = {
                title,
                slug,
                count: mine.length,
                last: mine.reduce((m, c) => Math.max(m, c.w || 0), 0),
                unreadable: false,
              };
            } catch (e) {
              results[idx] = { title, slug, count: 0, last: 0, unreadable: true };
            }
          }));
        }
        if (seq !== mySeq) return;
        const now = getMe();
        if (!now || now.key !== me.key) return;
        drawMyComments(results);
      } finally {
        if (seq === mySeq) myBusy = false;
      }
    })();
  };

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
  const validReply = (r) => r && typeof r.n === 'string' && typeof r.t === 'string' && typeof r.w === 'number';

  // 作者身分（作者面板的登入狀態；site.js 提供）
  const getAuthor = () => (window.getAuthor ? window.getAuthor() : null);

  // 每則留言的穩定 id：新留言自己帶 id，舊留言用「時間＋內容」算一組，
  // 刪除或回覆時就靠它找到同一則（刪掉別的留言也不會錯位）
  const hashStr = (text) => {
    let h = 2166136261;
    for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  };
  const cid = (c) => (typeof c.id === 'string' && c.id
    ? c.id
    : 'c' + c.w.toString(36) + '-' + hashStr(c.n + '|' + c.t));

  // 作者回覆的穩定 id（舊回覆用「所屬留言＋時間＋名字＋內容」算）
  const rnid = (c, r) => (typeof r.id === 'string' && r.id
    ? r.id
    : 'r' + hashStr(cid(c) + '|' + r.w + '|' + r.n + '|' + r.t));

  const likeList = (x) => (Array.isArray(x && x.lk) ? x.lk : []).filter((k) => typeof k === 'string');

  /* ---------- 檢舉：每則留言／作者回覆各自有一份 fl 清單（原因＋時間） ---------- */
  const REPORTS = [
    { id: 'ads', label: '廣告' },
    { id: 'spam', label: '洗版' },
    { id: 'rude', label: '不雅' },
    { id: 'other', label: '其他' },
  ];
  const reportList = (x) => (Array.isArray(x && x.fl) ? x.fl : [])
    .filter((f) => f && REPORTS.some((r) => r.id === f.r));
  const reasonLabel = (id) => {
    const found = REPORTS.find((r) => r.id === id);
    return found ? found.label : String(id);
  };

  // 會員身分由 player.js 從共用帳號資料讀出來（玩家 key 就是名稱去空白轉小寫）
  const isMemberName = (name) => {
    if (!window.getMemberKeys) return false;
    const keys = window.getMemberKeys();
    return !!(keys && keys.has(String(name == null ? '' : name).trim().toLowerCase()));
  };

  // 會員自選的留言樣式（名稱顏色、徽章、頭像、頭像外框、稱號）；非會員或沒設定就是 null
  const memberStyleOf = (name) => {
    if (!window.getMemberStyles) return null;
    const map = window.getMemberStyles();
    const st = map ? map.get(String(name == null ? '' : name).trim().toLowerCase()) : null;
    return st && (st.col || st.oc || st.bdg || st.av || st.ttl) ? st : null;
  };
  // 會員的稱號（最多 8 個字；沒填或不是會員就是空字串）
  const memberTitleOf = (name) => {
    const st = memberStyleOf(name);
    return st && typeof st.ttl === 'string' ? st.ttl : '';
  };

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

  /* ---------- 留言列表（含作者回覆與刪除） ---------- */
  function whoLine(name, isAuthor, w, pinned) {
    const head = document.createElement('div');
    head.className = 'c-head';
    const who = document.createElement('div');
    who.className = 'c-name';
    const style = memberStyleOf(name);
    const b = document.createElement('b');
    b.textContent = name;
    // 會員自選的名稱顏色與徽章（作者回覆維持原樣）
    const colorStyle = isAuthor ? null : style;
    if (colorStyle && colorStyle.col) b.classList.add('mc-' + colorStyle.col);
    if (colorStyle && colorStyle.bdg) {
      const glyph = document.createElement('span');
      glyph.className = 'c-bdg';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = colorStyle.bdg === 'heart' ? '♥' : '★';
      b.append(glyph);
    }
    // 名字與頭像是一顆按鈕：點下去打開玩家小卡
    const whoBtn = document.createElement('button');
    whoBtn.type = 'button';
    whoBtn.className = 'c-who';
    whoBtn.setAttribute('aria-haspopup', 'dialog');
    whoBtn.addEventListener('click', () => openCard(name));
    whoBtn.append(b);
    // 名字左邊的頭像：會員挑的內建頭像，沒挑或一般玩家就用名字首字
    // （在 DOM 裡放在名字後面、用 CSS 排到最前面，才不會把名字列的基線往下撐高）
    if (window.buildAvatar) whoBtn.append(window.buildAvatar(name, style ? style.av : '', style ? style.oc : ''));
    who.append(whoBtn);
    if (isMemberName(name)) {
      const tag = document.createElement('span');
      tag.className = 'c-member';
      const title = memberTitleOf(name);
      tag.textContent = '會員' + (title ? '・' + title : '');
      who.append(tag);
    }
    if (pinned) {
      const pin = document.createElement('span');
      pin.className = 'c-pin';
      pin.textContent = '置頂';
      who.append(pin);
    }
    if (isAuthor) {
      const tag = document.createElement('span');
      tag.className = 'c-author';
      tag.textContent = '作者';
      who.append(tag);
    }
    const time = document.createElement('time');
    time.textContent = when(w);
    head.append(who, time);
    return head;
  }

  /* ---------- 長留言折疊：超過 4 行先只顯示前 4 行，下面一顆「看更多」 ---------- */
  const LINE_LIMIT = 4;

  function moreBtnFor(p) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'more-btn';
    btn.textContent = '看更多';
    btn.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', () => {
      const expanded = p.classList.contains('clamped');
      if (expanded) {
        p.classList.remove('clamped');
        p.style.maxHeight = '';
        btn.textContent = '收起';
      } else {
        const lh = parseFloat(getComputedStyle(p).lineHeight) || 0;
        if (lh) {
          p.classList.add('clamped');
          p.style.maxHeight = lh * LINE_LIMIT + 'px';
        }
        btn.textContent = '看更多';
      }
      btn.setAttribute('aria-expanded', String(expanded));
    });
    return btn;
  }

  // 每段文字先量自然高度，真的超過 4 行才折起來（沒超過就不顯示按鈕）
  function clampLongText() {
    listEl.querySelectorAll('.c-text').forEach((p) => {
      const btn = p.nextElementSibling;
      if (!btn || !btn.classList || !btn.classList.contains('more-btn')) return;
      p.classList.remove('clamped');
      p.style.maxHeight = '';
      const lh = parseFloat(getComputedStyle(p).lineHeight) || 0;
      if (!lh) return;
      if (p.scrollHeight <= lh * LINE_LIMIT + 1) {
        btn.hidden = true;
        return;
      }
      p.classList.add('clamped');
      p.style.maxHeight = lh * LINE_LIMIT + 'px';
      btn.hidden = false;
    });
  }

  /* ---------- 檢舉按鈕與對話框 ---------- */
  const reportDlg = $('reportDlg');
  const reportWhoEl = $('reportWho');
  const reportReasonsEl = $('reportReasons');
  const reportMsgEl = $('reportMsg');
  let reportTarget = null;

  function flagButton(x, isReply, c, r) {
    const n = reportList(x).length;
    const who = isReply ? r.n : c.n;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'flag-btn' + (n ? ' on' : '');
    btn.disabled = n > 0;
    btn.textContent = n ? '已檢舉' : '檢舉';
    btn.setAttribute('aria-label', (n ? '已檢舉 ' : '檢舉 ') + who + ' 的' + (isReply ? '回覆' : '留言'));
    btn.addEventListener('click', () => openReport(isReply, c, r));
    return btn;
  }

  function openReport(isReply, c, r) {
    if (!reportDlg) return;
    reportTarget = { isReply, c, r };
    if (reportWhoEl) reportWhoEl.textContent = '檢舉「' + (isReply ? r.n : c.n) + '」的' + (isReply ? '回覆' : '留言') + '：選一個原因。';
    if (reportMsgEl) { reportMsgEl.textContent = ''; reportMsgEl.classList.remove('ok'); }
    if (!reportDlg.open) reportDlg.showModal();
  }

  async function sendReport(reason) {
    const t = reportTarget;
    if (!t || !currentKey) return;
    const key = currentKey;
    const seq = loadSeq;
    const cId = cid(t.c);
    const rId = t.isReply ? rnid(t.c, t.r) : null;
    if (reportMsgEl) { reportMsgEl.textContent = '送出中…'; reportMsgEl.classList.remove('ok'); }
    try {
      const fresh = await load(key);
      const entry = { r: reason, w: Date.now() };
      const next = fresh.comments.map((x) => {
        if (cid(x) !== cId) return x;
        if (!rId) return { ...x, fl: [...reportList(x), entry] };
        return {
          ...x,
          rp: (Array.isArray(x.rp) ? x.rp : []).map((rep) => (rnid(x, rep) === rId
            ? { ...rep, fl: [...reportList(rep), entry] }
            : rep)),
        };
      });
      await save(key, { comments: next, ratings: fresh.ratings });
      reportTarget = null;
      if (reportDlg && reportDlg.open) reportDlg.close();
      if (seq !== loadSeq) return;
      items = next;
      ratings = fresh.ratings;
      renderList();
    } catch (e) {
      if (reportMsgEl) reportMsgEl.textContent = '檢舉失敗，請檢查網路後再試。';
    }
  }

  if (reportReasonsEl) {
    REPORTS.forEach((r) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill thin';
      b.textContent = r.label;
      b.addEventListener('click', () => sendReport(r.id));
      reportReasonsEl.append(b);
    });
  }
  if (reportDlg) {
    const close = $('reportClose');
    if (close) close.addEventListener('click', () => reportDlg.close());
    reportDlg.addEventListener('close', () => { reportTarget = null; });
  }

  /* ---------- 留言分享連結：複製 #game=<遊戲>&comment=<留言> ---------- */
  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(() => true).catch(() => legacyCopy(text));
      }
    } catch (e) {}
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function shareUrl(c) {
    const base = location.origin + location.pathname + location.search;
    return base + '#game=' + encodeURIComponent(currentSlug) + '&comment=' + encodeURIComponent(cid(c));
  }

  function shareButton(c) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'share-btn';
    btn.textContent = '分享';
    btn.setAttribute('aria-label', '複製 ' + c.n + ' 的留言連結');
    let timer = 0;
    btn.addEventListener('click', async () => {
      const ok = await copyText(shareUrl(c));
      btn.classList.toggle('on', !!ok);
      btn.textContent = ok ? '已複製連結' : '複製失敗';
      clearTimeout(timer);
      timer = setTimeout(() => {
        btn.classList.remove('on');
        btn.textContent = '分享';
      }, 1800);
    });
    return btn;
  }

  // 網址裡的 comment=…（只有在目前這款遊戲的網址才有效）
  function sharedCommentId() {
    const hash = String(location.hash || '').replace(/^#/, '');
    if (!hash) return '';
    let params;
    try { params = new URLSearchParams(hash); } catch (e) { return ''; }
    const slug = params.get('game');
    if (!slug || slug !== currentSlug) return '';
    return params.get('comment') || '';
  }

  // 把分享連結指向的留言捲到畫面中間並閃一下底色；找不到就什麼都不做
  function findCommentNode(id) {
    return Array.from(listEl.children).find((el) => el.dataset && el.dataset.cid === id);
  }

  function focusSharedComment() {
    const wanted = sharedCommentId();
    if (!wanted) return;
    const node = findCommentNode(wanted);
    if (!node) return;
    clearTimeout(flashTimer);
    flashId = wanted;
    node.classList.add('comment-flash');
    requestAnimationFrame(() => {
      const cur = findCommentNode(wanted);
      if (cur) cur.scrollIntoView({ block: 'center' });
    });
    flashTimer = setTimeout(() => {
      flashId = '';
      const cur = findCommentNode(wanted);
      if (cur) cur.classList.remove('comment-flash');
    }, 2000);
  }

  // 重新畫列表時（會員資料、登入狀態變動）把閃爍加回同一則留言
  function applyFlash() {
    if (!flashId) return;
    const cur = findCommentNode(flashId);
    if (cur) cur.classList.add('comment-flash');
  }

  function replyNode(c, r) {
    const li = document.createElement('li');
    const p = document.createElement('p');
    p.className = 'c-text';
    p.textContent = r.t;
    li.append(whoLine(r.n, !!r.a, r.w, false), p, moreBtnFor(p));
    const row = likeRow(r, r.n, (btn) => toggleLike(true, c, r, btn));
    row.append(flagButton(r, true, c, r));
    li.append(row);
    return li;
  }

  /* ---------- 愛心與讚數：登入的玩家可以按讚／收回（同一個帳號只算一次） ---------- */
  function likeRow(x, desc, onToggle) {
    const wrap = document.createElement('div');
    wrap.className = 'c-like';
    const likes = likeList(x);
    const mine = player ? likes.includes(player.key) : false;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'like-btn' + (mine ? ' on' : '');
    btn.disabled = !player;
    btn.setAttribute('aria-pressed', String(mine));
    btn.setAttribute('aria-label', (mine ? '收回讚' : '按讚') + '：' + desc);
    btn.textContent = (mine ? '♥ ' : '♡ ') + likes.length;
    btn.addEventListener('click', () => onToggle(btn));
    wrap.append(btn);
    return wrap;
  }

  async function toggleLike(isReply, c, r, btn) {
    const me = getMe();
    if (!me || !currentKey) return;
    btn.disabled = true;
    const key = currentKey;
    const seq = loadSeq;
    const cId = cid(c);
    const rId = isReply ? rnid(c, r) : null;
    const flip = (x) => {
      const lk = likeList(x);
      return lk.includes(me.key) ? lk.filter((k) => k !== me.key) : [...lk, me.key];
    };
    try {
      const fresh = await load(key);
      const next = fresh.comments.map((x) => {
        if (cid(x) !== cId) return x;
        if (!rId) return { ...x, lk: flip(x) };
        return {
          ...x,
          rp: (Array.isArray(x.rp) ? x.rp : []).map((rep) => (rnid(x, rep) === rId
            ? { ...rep, lk: flip(rep) }
            : rep)),
        };
      });
      await save(key, { comments: next, ratings: fresh.ratings });
      if (seq !== loadSeq) return;
      items = next;
      ratings = fresh.ratings;
      recordStats(key, { comments: next, ratings: fresh.ratings });
      renderList();
    } catch (err) {
      if (seq !== loadSeq) return;
      btn.disabled = false;
      btn.textContent = '按讚失敗';
      setTimeout(() => { if (seq === loadSeq) renderList(); }, 1800);
    }
  }

  function commentNode(c, onlyReplies) {
    const li = document.createElement('li');
    li.dataset.cid = cid(c);
    const text = document.createElement('p');
    text.className = 'c-text';
    text.textContent = c.t;
    li.append(whoLine(c.n, !!c.a, c.w, !!c.pin), text, moreBtnFor(text));
    const like = likeRow(c, c.n, (btn) => toggleLike(false, c, null, btn));
    like.append(flagButton(c, false, c, null));
    like.append(shareButton(c));
    li.append(like);

    const allReplies = (Array.isArray(c.rp) ? c.rp : []).filter(validReply).sort((a, b) => a.w - b.w);
    const replies = Array.isArray(onlyReplies) ? onlyReplies : allReplies;
    if (replies.length) {
      const ul = document.createElement('ul');
      ul.className = 'c-replies';
      replies.forEach((r) => ul.append(replyNode(c, r)));
      li.append(ul);
    }

    // 作者看得到「回覆」「置頂」「刪除」；登入的玩家在自己的留言旁也看得到「刪除」
    if (author) li.append(authorActions(c));
    else if (canDeleteOwn(c)) li.append(ownActions(c));
    return li;
  }

  const canDeleteOwn = (c) => {
    const me = getMe();
    return !!(me && c && !c.a && nameKey(c.n) === me.key);
  };

  // 玩家自己的留言：只有一顆「刪除」（按兩次確認）
  function ownActions(c) {
    const row = document.createElement('div');
    row.className = 'c-actions';
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = '刪除';
    delBtn.setAttribute('aria-label', '刪除 ' + c.n + ' 的留言');
    let armed = 0;
    const disarm = () => {
      armed = 0;
      delBtn.textContent = '刪除';
      delBtn.classList.remove('armed');
    };
    delBtn.addEventListener('click', () => {
      const now = Date.now();
      if (!armed || now - armed > 4000) {
        armed = now;
        delBtn.textContent = '再按一次';
        delBtn.classList.add('armed');
        setTimeout(() => { if (armed && Date.now() - armed >= 4000) disarm(); }, 4200);
        return;
      }
      disarm();
      delBtn.disabled = true;
      removeComment(c, delBtn);
    });
    row.append(delBtn);
    return row;
  }

  function authorActions(c) {
    const row = document.createElement('div');
    row.className = 'c-actions';

    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.textContent = '回覆';
    replyBtn.setAttribute('aria-label', '回覆 ' + c.n + ' 的留言');
    replyBtn.addEventListener('click', () => {
      const li = row.closest('li');
      const open = li.querySelector(':scope > .reply-form');
      if (open) { open.querySelector('textarea').focus(); return; }
      const form = makeReplyForm(c);
      row.after(form);
      form.querySelector('textarea').focus();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = '刪除';
    delBtn.setAttribute('aria-label', '刪除 ' + c.n + ' 的留言');
    let armed = 0;
    const disarm = () => {
      armed = 0;
      delBtn.textContent = '刪除';
      delBtn.classList.remove('armed');
    };
    delBtn.addEventListener('click', () => {
      const now = Date.now();
      if (!armed || now - armed > 4000) {
        armed = now;
        delBtn.textContent = '再按一次';
        delBtn.classList.add('armed');
        setTimeout(() => { if (armed && Date.now() - armed >= 4000) disarm(); }, 4200);
        return;
      }
      disarm();
      delBtn.disabled = true;
      removeComment(c, delBtn);
    });

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.textContent = c.pin ? '取消置頂' : '置頂';
    pinBtn.setAttribute('aria-label', (c.pin ? '取消置頂 ' : '置頂 ') + c.n + ' 的留言');
    pinBtn.addEventListener('click', () => togglePin(c, pinBtn));

    row.append(replyBtn, pinBtn, delBtn);
    return row;
  }

  // 每款遊戲同時只有一則置頂留言：置頂時把別的留言的 pin 清掉
  async function togglePin(c, btn) {
    if (!currentKey) return;
    btn.disabled = true;
    const key = currentKey;
    const seq = loadSeq;
    const target = c.pin ? null : cid(c);
    try {
      const fresh = await load(key);
      const next = fresh.comments.map((x) => {
        const copy = { ...x };
        if (target && cid(x) === target) copy.pin = 1;
        else delete copy.pin;
        return copy;
      });
      await save(key, { comments: next, ratings: fresh.ratings });
      if (seq !== loadSeq) return;
      items = next;
      ratings = fresh.ratings;
      recordStats(key, { comments: next, ratings: fresh.ratings });
      renderList();
    } catch (err) {
      if (seq !== loadSeq) return;
      btn.disabled = false;
      btn.textContent = '置頂失敗';
      setTimeout(() => {
        if (!document.contains(btn)) return;
        btn.textContent = c.pin ? '取消置頂' : '置頂';
      }, 2500);
    }
  }

  function makeReplyForm(parent) {
    const form = document.createElement('form');
    form.className = 'reply-form';
    form.noValidate = true;
    const ta = document.createElement('textarea');
    ta.rows = 2;
    ta.maxLength = 300;
    ta.placeholder = '回覆「' + parent.n + '」…';
    ta.setAttribute('aria-label', '回覆 ' + parent.n + ' 的留言');
    const note = document.createElement('p');
    note.className = 'msg';
    const row = document.createElement('div');
    row.className = 'row';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pill thin';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => form.remove());
    const send = document.createElement('button');
    send.type = 'submit';
    send.className = 'pill thin solid';
    send.textContent = '送出回覆';
    row.append(cancel, send);
    form.append(ta, note, row);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const who = getAuthor();
      if (!who) { note.textContent = '請先用作者帳號登入。'; return; }
      const text = ta.value.trim();
      if (!text) { note.textContent = '請填回覆內容。'; ta.focus(); return; }
      if (text.length > 300) { note.textContent = '回覆內容最多 300 字。'; return; }
      if (!currentKey) return;
      send.disabled = true;
      cancel.disabled = true;
      note.textContent = '送出中…';
      const key = currentKey;
      const seq = loadSeq;
      const target = cid(parent);
      try {
        const fresh = await load(key);
        const next = fresh.comments.map((c) => (cid(c) === target
          ? { ...c, rp: [...(Array.isArray(c.rp) ? c.rp : []), { n: who.name, t: text, w: Date.now(), a: 1 }] }
          : c));
        await save(key, { comments: next, ratings: fresh.ratings });
        if (seq !== loadSeq) return;
        items = next;
        ratings = fresh.ratings;
        // 自己剛送出的回覆也不算「新留言」
        markSeen(key, totalItems({ comments: next }));
        recordStats(key, { comments: next, ratings: fresh.ratings });
        renderList();
      } catch (err) {
        if (seq !== loadSeq) return;
        send.disabled = false;
        cancel.disabled = false;
        note.textContent = '回覆失敗，請再試一次。';
      }
    });
    return form;
  }

  async function removeComment(c, btn) {
    if (!currentKey) return;
    // 只有作者，或登入同一個玩家帳號的本人，才能刪掉自己的留言
    const me = getMe();
    if (!getAuthor() && !(me && !c.a && nameKey(c.n) === me.key)) return;
    const key = currentKey;
    const seq = loadSeq;
    const target = cid(c);
    try {
      const fresh = await load(key);
      const next = fresh.comments.filter((x) => cid(x) !== target);
      await save(key, { comments: next, ratings: fresh.ratings });
      if (seq !== loadSeq) return;
      items = next;
      ratings = fresh.ratings;
      recordStats(key, { comments: next, ratings: fresh.ratings });
      renderList();
    } catch (err) {
      if (seq !== loadSeq) return;
      btn.disabled = false;
      btn.textContent = '刪除失敗';
      setTimeout(() => { btn.textContent = '刪除'; }, 2500);
    }
  }

  function renderList() {
    listEl.replaceChildren();
    // 三層：置頂永遠最上面 → 會員的留言 → 一般留言；同層的時間順序依「最新／最舊」切換
    const rank = (c) => (c.pin ? 2 : isMemberName(c.n) ? 1 : 0);
    const timeOrder = (a, b) => (order === 'old' ? a.w - b.w : b.w - a.w);
    const sorted = [...items].sort((a, b) => rank(b) - rank(a) || timeOrder(a, b));
    const q = query;
    emptyEl.hidden = sorted.length > 0;
    let shown = 0;
    sorted.forEach((c) => {
      if (!q) {
        listEl.append(commentNode(c));
        shown += 1;
        return;
      }
      const hit = (t) => String(t == null ? '' : t).toLowerCase().includes(q);
      const commentHit = hit(c.t);
      const replies = (Array.isArray(c.rp) ? c.rp : []).filter(validReply).sort((a, b) => a.w - b.w);
      const matched = replies.filter((r) => hit(r.t));
      if (!commentHit && !matched.length) return;
      // 留言本身符合就整串顯示；只有作者回覆符合時，保留符合的回覆在該留言下
      listEl.append(commentNode(c, commentHit ? null : matched));
      shown += 1;
    });
    if (noMatchEl) noMatchEl.hidden = !(q && sorted.length > 0 && shown === 0);
    applyFlash();
    clampLongText();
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
    if (authorHintEl) authorHintEl.hidden = !author;
  }

  const ratingOf = (key) => {
    const mine = ratings.find((r) => r.k === key);
    return mine ? mine.v : 0;
  };

  /* ---------- 卡片上的星級與留言數（所有遊戲卡片一起要） ---------- */
  const statsCache = new Map();
  const watchers = new Map();

  /* ---------- 新留言提示：這台裝置記住每款遊戲上次看到幾則（存在 localStorage） ---------- */
  const SEEN_KEY = 'portfolio:seen';
  let seenMap = null;

  function readSeen() {
    if (seenMap) return seenMap;
    try {
      const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}');
      seenMap = raw && typeof raw === 'object' ? raw : {};
    } catch (e) { seenMap = {}; }
    return seenMap;
  }
  function writeSeen() {
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(readSeen())); } catch (e) {}
  }

  // 一則留言算 1，它下面的每則作者回覆也各算 1
  const totalItems = (data) => {
    const list = data && Array.isArray(data.comments) ? data.comments : [];
    return list.reduce((n, c) => n + 1 + (Array.isArray(c.rp) ? c.rp.filter(validReply).length : 0), 0);
  };

  // 沒記錄過就先把現在的數量記下來（第一次看到不算新留言）
  function unseenOf(key, total) {
    const map = readSeen();
    if (typeof map[key] !== 'number') { map[key] = total; writeSeen(); return 0; }
    if (total < map[key]) { map[key] = total; writeSeen(); return 0; }
    return total - map[key];
  }

  function markSeen(key, total) {
    const map = readSeen();
    if (map[key] === total) return false;
    map[key] = total;
    writeSeen();
    return true;
  }

  const summarize = (data) => {
    const list = data && Array.isArray(data.ratings) ? data.ratings : [];
    const raters = list.length;
    const avg = raters ? list.reduce((s, r) => s + r.v, 0) / raters : 0;
    return {
      avg,
      raters,
      comments: data && Array.isArray(data.comments) ? data.comments.length : 0,
      total: totalItems(data),
    };
  };

  function recordStats(key, data) {
    const stats = summarize(data);
    stats.unseen = unseenOf(key, stats.total);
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
      // 每次開頁都重新抓一次，才知道有沒有新留言（有快取就先畫，抓到再更新）
      if (statsCache.has(key)) cb(statsCache.get(key));
      load(key).then((data) => {
        recordStats(key, data);
      }).catch(() => {
        if (!statsCache.has(key)) cb(null);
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

  /* ---------- 切換到某一款遊戲的留言（詳情頁裡的留言區） ---------- */
  function openComments(g) {
    currentKey = gameKey(g);
    currentSlug = currentKey.slice(PREFIX.length);
    flashId = '';
    clearTimeout(flashTimer);
    author = getAuthor();
    if (window.refreshMemberKeys) window.refreshMemberKeys();
    msg.textContent = '';
    msg.classList.remove('ok');
    textInput.value = '';
    items = [];
    ratings = [];
    myRating = 0;
    listEl.replaceChildren();
    emptyEl.hidden = true;
    resetQuery();
    ratingTextEl.textContent = '讀取評分中…';
    ratingMineEl.hidden = true;
    paintStars();
    const loading = document.createElement('li');
    loading.className = 'comment-loading';
    loading.textContent = '讀取留言中…';
    listEl.append(loading);
    const seq = ++loadSeq;
    load(currentKey).then((data) => {
      if (seq !== loadSeq) return;
      items = data.comments;
      ratings = data.ratings;
      player = getMe();
      myRating = player ? ratingOf(player.key) : 0;
      // 先算「新 N 則」顯示在「大家的留言」旁，再把這款遊戲標成看過了（卡片上的提示跟著消失）
      const total = totalItems(data);
      const fresh = unseenOf(currentKey, total);
      if (newHintEl) {
        newHintEl.textContent = fresh ? '新 ' + fresh + ' 則' : '';
        newHintEl.hidden = !fresh;
      }
      markSeen(currentKey, total);
      recordStats(currentKey, data);
      applyAccess();
      renderList();
      focusSharedComment();
      paintStars();
      paintAverage();
    }).catch(() => {
      if (seq !== loadSeq) return;
      listEl.replaceChildren();
      if (newHintEl) { newHintEl.hidden = true; newHintEl.textContent = ''; }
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
      const next = [...fresh.comments, { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), n: me.name, t: text, w: Date.now() }];
      await save(key, { comments: next, ratings: fresh.ratings });
      items = next;
      ratings = fresh.ratings;
      // 自己剛留的留言不算「新留言」
      markSeen(key, totalItems({ comments: next }));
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
    renderList();
  });

  // 作者在這頁登入／登出時，留言串的「回覆」「刪除」跟著出現或消失
  document.addEventListener('author:change', () => {
    if (!currentKey) return;
    author = getAuthor();
    applyAccess();
    renderList();
  });

  // 作者在作者面板開通／取消會員後，留言串的「會員」徽章跟著更新
  document.addEventListener('members:change', () => {
    if (currentKey) renderList();
  });

  window.showGameComments = openComments;
  // 讓作者面板的「備份留言」用同一個 textdb key 算法
  window.gameCommentKey = gameKey;
  // 讓作者面板列出檢舉原因的中文名稱
  window.reportReasonLabel = reasonLabel;

  /* ---------- 作者面板：被檢舉的留言（跨所有遊戲掃一遍） ---------- */
  window.loadReportedComments = async (games) => {
    const list = Array.isArray(games) ? games : [];
    const out = [];
    for (let i = 0; i < list.length; i += 5) {
      const chunk = list.slice(i, i + 5);
      const parts = await Promise.all(chunk.map(async (g) => {
        const key = gameKey(g);
        try { return { g, key, data: await load(key) }; } catch (e) { return null; }
      }));
      parts.forEach((part) => {
        if (!part) return;
        const title = part.g.title || '未命名';
        part.data.comments.forEach((c) => {
          const flags = reportList(c);
          if (flags.length) {
            out.push({
              key: part.key, game: title, kind: 'c', cid: cid(c), rid: '',
              who: c.n, text: c.t, when: c.w, reports: flags,
            });
          }
          (Array.isArray(c.rp) ? c.rp : []).forEach((r) => {
            const rf = reportList(r);
            if (!rf.length) return;
            out.push({
              key: part.key, game: title, kind: 'r', cid: cid(c), rid: rnid(c, r),
              who: r.n, text: r.t, when: r.w, reports: rf,
            });
          });
        });
      });
    }
    out.sort((a, b) => b.reports.length - a.reports.length || b.when - a.when);
    return out;
  };

  // action: 'ignore' 清掉這則的檢舉紀錄；'delete' 直接刪掉這則留言或回覆
  window.resolveReports = async (entry, action) => {
    const fresh = await load(entry.key);
    const strip = (x) => { const copy = { ...x }; delete copy.fl; return copy; };
    let next;
    if (action === 'delete') {
      if (entry.kind === 'r') {
        next = fresh.comments.map((x) => (cid(x) !== entry.cid
          ? x
          : { ...x, rp: (Array.isArray(x.rp) ? x.rp : []).filter((rep) => rnid(x, rep) !== entry.rid) }));
      } else {
        next = fresh.comments.filter((x) => cid(x) !== entry.cid);
      }
    } else {
      next = fresh.comments.map((x) => {
        if (cid(x) !== entry.cid) return x;
        if (entry.kind === 'c') return strip(x);
        return {
          ...x,
          rp: (Array.isArray(x.rp) ? x.rp : []).map((rep) => (rnid(x, rep) === entry.rid ? strip(rep) : rep)),
        };
      });
    }
    await save(entry.key, { comments: next, ratings: fresh.ratings });
    recordStats(entry.key, { comments: next, ratings: fresh.ratings });
    if (entry.key === currentKey) {
      items = next;
      ratings = fresh.ratings;
      renderList();
    }
    return true;
  };

  // 如果 startGallery 比這支 script 先跑（games.js 從快取載入），這時才抓得到卡片統計
  if (window.refreshGameStats) window.refreshGameStats();

  // 直接開分享連結（#game=…）時，詳情頁可能比這支 script 先畫好，通知它補上留言
  document.dispatchEvent(new CustomEvent('comments:ready'));
})();
