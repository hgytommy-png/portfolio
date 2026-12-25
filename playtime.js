(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  遊玩時間：在遊戲頁（作品/…）累計「看得到畫面」的時間，存在這台裝置的
   *  localStorage：
   *  - portfolio:playtime = { 玩家 key: 秒數 }：登入玩家帳號時累計，給會員申請的 10 小時門檻用。
   *  - portfolio:gameplay = { 遊戲代號: 秒數 }：不分登入與否，每款遊戲在這台裝置玩了多久，
   *    給作品集詳情頁顯示用。
   * ------------------------------------------------------------------ */

  const KEY = 'portfolio:playtime';
  const GAME_KEY = 'portfolio:gameplay';
  const SESSION = 'portfolio:player';
  const TICK = 15000;

  let player = null;
  try { player = JSON.parse(localStorage.getItem(SESSION) || 'null'); } catch (e) {}
  const playerKey = player && typeof player.key === 'string' && player.key ? player.key : '';

  // 遊戲代號跟作品集詳情頁的 #game=<代號> 算法一樣（網址裡的中文資料夾名稱是百分比編碼）
  let path = location.pathname;
  try { path = decodeURIComponent(path); } catch (e) {}
  const m = path.match(/\/作品\/([^/]+)\//);
  let game = '';
  if (m) {
    game = m[1];
    game = game.replace(/[^0-9A-Za-z_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  }

  if (!playerKey && !game) return;

  const readMap = (key) => {
    try {
      const map = JSON.parse(localStorage.getItem(key) || '{}');
      return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    } catch (e) { return {}; }
  };
  const addTo = (key, id, sec) => {
    if (!id || !(sec > 0)) return;
    const map = readMap(key);
    const prev = Number(map[id]) || 0;
    map[id] = Math.min(prev + sec, 24 * 3600 * 365);
    try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) {}
  };
  const add = (sec) => {
    if (!(sec > 0)) return;
    if (playerKey) addTo(KEY, playerKey, sec);
    if (game) addTo(GAME_KEY, game, sec);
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
