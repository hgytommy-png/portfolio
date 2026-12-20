(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  遊戲頁的「← 作品集」固定按鈕
   *  只加上一個小小的連結按鈕，不動遊戲的程式與畫面。
   *  用法：在遊戲的 </body> 前加
   *    <script src="../../back.js"></script>
   *  （想換位置可加 data-pos="top-left" / "top-right" / "right" / "bottom-left"）
   * ------------------------------------------------------------------ */

  if (document.getElementById('pf-back')) return;

  const script = document.currentScript;
  const pos = script && script.dataset ? script.dataset.pos : '';

  const link = document.createElement('a');
  link.id = 'pf-back';
  link.href = new URL('../../index.html', location.href).href;
  link.setAttribute('aria-label', '回作品集');
  if (pos) link.setAttribute('data-pos', pos);

  const arrow = document.createElement('span');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '←';
  const text = document.createElement('span');
  text.textContent = '作品集';
  link.append(arrow, text);

  // 按到按鈕時不要把事件傳給遊戲；按鈕以外的地方照樣傳給遊戲
  ['pointerdown', 'pointerup', 'mousedown', 'mouseup',
   'touchstart', 'touchend', 'click', 'dblclick', 'contextmenu'].forEach((type) => {
    link.addEventListener(type, (event) => { event.stopPropagation(); }, { passive: true });
  });

  const style = document.createElement('style');
  style.id = 'pf-back-style';
  style.textContent = `
    #pf-back{
      position:fixed !important;
      left:max(8px, env(safe-area-inset-left)) !important;
      top:50% !important;
      transform:translateY(-50%) !important;
      z-index:2147483647 !important;
      display:inline-flex !important;
      align-items:center; gap:4px;
      margin:0 !important;
      padding:7px 11px 7px 8px !important;
      width:auto !important; height:auto !important; min-width:0 !important;
      border:1px solid rgba(255,255,255,.28) !important;
      border-radius:999px !important;
      background:rgba(10,12,16,.66) !important;
      color:#f2f5f8 !important;
      font:600 13px/1 -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif !important;
      letter-spacing:.04em;
      text-decoration:none !important;
      white-space:nowrap;
      box-shadow:0 3px 12px rgba(0,0,0,.3);
      -webkit-backdrop-filter:blur(8px);
      backdrop-filter:blur(8px);
      -webkit-tap-highlight-color:transparent;
      touch-action:manipulation;
      -webkit-user-select:none; user-select:none;
      opacity:.84;
      box-sizing:border-box;
      pointer-events:auto !important;
      transition:opacity .15s ease, transform .12s ease;
    }
    #pf-back[data-pos="top-left"]{
      top:calc(env(safe-area-inset-top) + 4px) !important;
      transform:none !important;
    }
    #pf-back[data-pos="top"]{
      top:calc(env(safe-area-inset-top) + 4px) !important;
      left:50% !important;
      transform:translateX(-50%) !important;
    }
    #pf-back[data-pos="top-right"]{
      top:calc(env(safe-area-inset-top) + 4px) !important;
      left:auto !important;
      right:max(8px, env(safe-area-inset-right)) !important;
      transform:none !important;
    }
    #pf-back[data-pos="right"]{
      left:auto !important;
      right:max(8px, env(safe-area-inset-right)) !important;
    }
    #pf-back[data-pos="bottom-left"]{
      top:auto !important;
      bottom:calc(env(safe-area-inset-bottom) + 10px) !important;
      transform:none !important;
    }
    #pf-back[data-pos="bottom"]{
      top:auto !important;
      left:50% !important;
      bottom:calc(env(safe-area-inset-bottom) + 48px) !important;
      transform:translateX(-50%) !important;
    }
    #pf-back:active{
      opacity:1 !important;
      transform:translateY(-50%) scale(.93) !important;
    }
    #pf-back[data-pos="top-left"]:active,
    #pf-back[data-pos="top-right"]:active,
    #pf-back[data-pos="bottom-left"]:active{
      transform:scale(.93) !important;
    }
    #pf-back[data-pos="bottom"]:active{
      transform:translateX(-50%) scale(.93) !important;
    }
    #pf-back[data-pos="top"]:active{
      transform:translateX(-50%) scale(.93) !important;
    }
    #pf-back:focus-visible{ outline:2px solid #7cc4ff !important; outline-offset:2px; }
  `;
  document.head.append(style);
  document.body.append(link);
})();
