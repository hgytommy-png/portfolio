(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  遊玩時間：登入玩家帳號時，在遊戲頁（作品/…）累計「看得到畫面」的時間，
   *  存在這台裝置的 localStorage（portfolio:playtime = { 玩家 key: 秒數 }）。
   *  給「會員申請」用：累計超過 10 小時才能向作者申請會員。
   * ------------------------------------------------------------------ */

  const KEY = 'portfolio:playtime';
  const SESSION = 'portfolio:player';
  const TICK = 15000;

  let player = null;
  try { player = JSON.parse(localStorage.getItem(SESSION) || 'null'); } catch (e) {}
  if (!player || typeof player.key !== 'string' || !player.key) return;

  const read = () => {
    try {
      const map = JSON.parse(localStorage.getItem(KEY) || '{}');
      return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    } catch (e) { return {}; }
  };
  const add = (sec) => {
    if (!(sec > 0)) return;
    const map = read();
    const prev = Number(map[player.key]) || 0;
    map[player.key] = Math.min(prev + sec, 24 * 3600 * 365);
    try { localStorage.setItem(KEY, JSON.stringify(map)); } catch (e) {}
  };

  let last = Date.now();
  let acc = 0;
  const flush = () => {
    const now = Date.now();
    let dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 90) dt = 90;   // 分頁被系統凍結時，一次最多算 1.5 分鐘
    if (document.visibilityState !== 'hidden') acc += dt;
  };

  setInterval(() => {
    flush();
    if (acc >= 1) { add(acc); acc = 0; }
  }, TICK);

  document.addEventListener('visibilitychange', () => {
    flush();
    if (document.visibilityState === 'hidden' && acc >= 1) { add(acc); acc = 0; }
    last = Date.now();
  });
  addEventListener('pagehide', () => {
    flush();
    if (acc >= 1) { add(acc); acc = 0; }
  });
})();
