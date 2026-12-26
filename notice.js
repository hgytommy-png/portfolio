(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  限時公告：作者面板可以設定公告內容與顯示天數，存在 textdb.online 的
   *  hgytommy-pf-notice（{ t: 內容, s: 開始時間, e: 結束時間 }），
   *  所有人打開頁面時在最上方看到，到期就自動隱藏。
   * ------------------------------------------------------------------ */

  const API = 'https://textdb.online/';
  const KEY = 'hgytommy-pf-notice';
  const DAY = 24 * 3600 * 1000;
  const $ = (id) => document.getElementById(id);

  const bar = $('noticeBar');
  const barText = $('noticeBarText');
  const barDate = $('noticeBarDate');
  const form = $('noticeForm');
  const input = $('noticeInput');
  const daysInput = $('noticeDays');
  const startInput = $('noticeStart');
  const msg = $('noticeMsg');
  const state = $('noticeState');
  const clearBtn = $('noticeClear');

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
  const fmtDate = (ms) => {
    const d = new Date(ms);
    return d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');
  };
  const validNotice = (n) => !!(n && typeof n.t === 'string' && n.t.trim() &&
    typeof n.s === 'number' && typeof n.e === 'number' && n.e > n.s);

  let current = null;

  function paintBar() {
    if (!bar) return;
    const now = Date.now();
    const n = validNotice(current) && current.s <= now && now < current.e ? current : null;
    if (!n) {
      bar.hidden = true;
      if (barText) barText.textContent = '';
      if (barDate) barDate.textContent = '';
      return;
    }
    barText.textContent = n.t.trim();
    barDate.textContent = fmtDate(n.s) + ' ～ ' + fmtDate(n.e);
    bar.hidden = false;
  }

  function paintState() {
    if (!state) return;
    if (!validNotice(current)) { state.textContent = '目前沒有公告。'; return; }
    const range = fmtDate(current.s) + ' ～ ' + fmtDate(current.e);
    const now = Date.now();
    if (now >= current.e) state.textContent = '上次公告：「' + current.t + '」（' + range + '），已到期不顯示。';
    else if (now < current.s) state.textContent = '預約中：「' + current.t + '」（' + range + '），' +
      Math.max(1, Math.ceil((current.s - now) / DAY)) + ' 天後開始顯示。';
    else state.textContent = '顯示中：「' + current.t + '」（' + range + '），還剩 ' +
      Math.max(1, Math.ceil((current.e - now) / DAY)) + ' 天。';
  }

  async function loadNotice() {
    try {
      const res = await fetch(API + KEY + '?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const raw = (await res.text()).trim();
        let n = null;
        if (raw) {
          try { n = JSON.parse(unb64url(raw)); } catch (e) {}
        }
        current = validNotice(n) ? { t: String(n.t), s: Number(n.s), e: Number(n.e) } : null;
      }
    } catch (e) {}
    paintBar();
    paintState();
  }

  async function writeNotice(value) {
    const res = await fetch(API + 'update/?key=' + encodeURIComponent(KEY) + '&value=' + value, { cache: 'no-store' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (!res.ok || !json || json.status !== 1) throw new Error('HTTP ' + res.status);
  }

  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!msg) return;
      msg.classList.remove('ok');
      const t = input ? input.value.trim() : '';
      if (!t) { msg.textContent = '請填公告內容。'; if (input) input.focus(); return; }
      if (Array.from(t).length > 80) { msg.textContent = '公告內容最多 80 個字。'; return; }
      const days = Math.round(Number(daysInput ? daysInput.value : 3));
      if (!Number.isFinite(days) || days < 1 || days > 60) {
        msg.textContent = '顯示天數要 1～60 天。';
        if (daysInput) daysInput.focus();
        return;
      }
      const startRaw = startInput ? startInput.value.trim() : '';
      const startDays = Math.round(Number(startRaw === '' ? 0 : startRaw));
      if (!Number.isFinite(startDays) || startDays < 0 || startDays > 60) {
        msg.textContent = '幾天後開始要 0～60 天。';
        if (startInput) startInput.focus();
        return;
      }
      const saveBtn = $('noticeSave');
      if (saveBtn) saveBtn.disabled = true;
      msg.textContent = startDays > 0 ? '預約中…' : '發佈中…';
      try {
        const now = Date.now();
        const s = now + startDays * DAY;
        const next = { t, s, e: s + days * DAY };
        await writeNotice(b64url(JSON.stringify(next)));
        current = next;
        paintBar();
        paintState();
        msg.textContent = startDays > 0
          ? '公告已預約，' + fmtDate(next.s) + ' 開始顯示到 ' + fmtDate(next.e) + '。'
          : '公告已發佈，顯示到 ' + fmtDate(next.e) + '。';
        msg.classList.add('ok');
      } catch (e) {
        msg.textContent = '發佈失敗，請檢查網路後再試。';
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      if (!msg) return;
      msg.classList.remove('ok');
      clearBtn.disabled = true;
      msg.textContent = '清除中…';
      try {
        await writeNotice(b64url(JSON.stringify({ t: '', s: 0, e: 0 })));
        current = null;
        paintBar();
        paintState();
        msg.textContent = '公告已清除。';
        msg.classList.add('ok');
      } catch (e) {
        msg.textContent = '清除失敗，請檢查網路後再試。';
      } finally {
        clearBtn.disabled = false;
      }
    });
  }

  document.addEventListener('author:change', (event) => {
    if (event && event.detail) loadNotice();
  });

  paintBar();
  loadNotice();
  setInterval(() => { paintBar(); paintState(); }, 60000);
})();
