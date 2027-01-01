(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  問題幫手：不能自己打字，只能從分類與問題清單點選，
   *  點下去就顯示解答與一步一步的教學。
   * ------------------------------------------------------------------ */

  const HELP = [
    {
      name: '網站',
      items: [
        {
          q: '這是什麼網站？',
          a: '這是我自己做的程式遊戲作品集。首頁列出所有遊戲，點卡片進到那款遊戲的詳情頁，再按「開始遊戲」就能玩；每款遊戲都是單一 HTML 檔，放在「作品/」底下的資料夾裡，不用另外安裝或建置。',
          steps: ['往下滑看所有遊戲卡片', '點卡片看詳情，再按下面的「開始遊戲」', '玩完按瀏覽器返回鍵回作品集'],
        },
        {
          q: '遊戲要怎麼開、玩完怎麼回去？',
          a: '點卡片會進到遊戲的詳情頁（網址像 #game=1946-frontline，可以直接分享），按畫面下方的「開始遊戲」就開遊戲。玩完按瀏覽器左上角的返回鍵，或按詳情頁右上角的「← 作品集」就能回去；回來時會保留你剛才選的類型、搜尋字和捲到的地方。',
          steps: ['在作品集點一張卡片', '按下方「開始遊戲」開遊戲', '按返回鍵或「← 作品集」回作品集'],
        },
        {
          q: '怎麼找想玩的類型？',
          a: '類型標籤在搜尋框下面，可以左右滑動，標籤上寫著該類型有幾款作品。點標籤就只顯示那一類；按「全部」取消篩選。',
          steps: ['左右滑類型標籤列', '點有興趣的類型', '按「全部」回到所有作品'],
        },
        {
          q: '怎麼排序、怎麼隨機挑一款？',
          a: '排序列可以選「新到舊」「舊到新」「名稱」，也會記住你的選擇。「隨機一款」會優先挑這台裝置還沒玩過的作品。',
          steps: ['點排序方式改變順序', '按「隨機一款」直接挑一部開', '沒寫年份的作品用加入順序排'],
        },
        {
          q: '為什麼有些卡片沒有封面圖？',
          a: '每款遊戲的封面圖放在「作品/<代號>/cover.svg」；還沒做封面的作品會顯示色塊和作品名稱的第一個字，不影響遊戲本身。',
          steps: ['沒有封面的卡片一樣可以點進去玩', '封面底圖是固定的顏色塊'],
        },
        {
          q: '「玩過」徽章是什麼？',
          a: '按「開始遊戲」真的進到遊戲後，回來時卡片會標「玩過」，排序列右邊也會顯示「玩過 n / 17」，標題下方的「▶ 繼續玩」按鈕會直接打開最近玩過的那一款。排序列的「玩過／未玩過」按鈕可以只顯示玩過的或還沒玩過的遊戲，再按一次回到全部。徽章只記在這台裝置的瀏覽器裡，不會傳到別台。',
          steps: ['點卡片進詳情頁', '按「開始遊戲」', '按返回鍵回到作品集，卡片上會出現「玩過」徽章'],
        },
        {
          q: '為什麼有「沒有符合的作品」？',
          a: '那是搜尋字或類型篩選沒有配對到任何作品。按一下「清除篩選」或類型列的「全部」就會回到所有作品。',
          steps: ['按「清除篩選」按鈕', '或按類型列最左邊的「全部」', '再換個關鍵字試試'],
        },
        {
          q: '桌機有什麼快捷鍵？',
          a: '作品集：按 / 跳到搜尋框、Esc 清除搜尋、? 開這個問題幫手。遊戲頁面裡各有自己的鍵盤操作，通常在遊戲畫面的「說明」裡。',
          steps: ['按 ? 開問題幫手', '按 / 直接搜尋作品', '按 Esc 關掉對話框或清除搜尋'],
        },
      ],
    },
    {
      name: '遊戲操作',
      items: [
        {
          q: '觸控要怎麼操作？',
          a: '大部分遊戲是「左下搖桿移動、右下按鈕動作」，也有右側油門／手煞的配置。每款遊戲的畫面裡都有自己的操作說明，例如「說明」「操作」按鈕或開始畫面。',
          steps: ['用左手拖左下搖桿移動', '右手按右下按鈕動作', '有些遊戲可以切換「搖桿／街機」玩法'],
        },
        {
          q: '桌機用鍵盤要怎麼玩？',
          a: '桌機上遊戲通常支援 WASD 或方向鍵，空白鍵是主要動作（開火、跳躍、敲擊），滑鼠或拖曳畫面控制視角。各遊戲會在畫面裡寫自己的按鍵說明。',
          steps: ['用 WASD 或方向鍵移動', '空白鍵施展主要動作', '按遊戲畫面裡的「說明」看完整按鍵'],
        },
        {
          q: '遊戲沒有聲音怎麼辦？',
          a: 'iPhone／iPad 要有一段觸控才能播放聲音。先點一下遊戲畫面（例如開始按鈕）就會有聲音；也要確認手機側邊的鈴聲不是靜音。',
          steps: ['檢查手機側邊的鈴聲開關', '在遊戲畫面點一下啟動音效', '再到遊戲的音效開關確認是開的'],
        },
        {
          q: '玩遊戲會卡卡的？',
          a: '3D 或物件很多的遊戲比較吃效能。關掉背景其他分頁、退出低耗電模式或先充電，通常會順很多；也可以先玩 2D 的遊戲。',
          steps: ['關掉背景其他分頁', '確認裝置有沒有發燙', '換一款較輕的遊戲試試'],
        },
        {
          q: '不知道某款遊戲怎麼玩？',
          a: '每款遊戲的玩法不同。進入遊戲後找畫面上的「說明」「操作」或暫停選單，那裡會寫該款遊戲的規則與按鈕；還是不懂就先看遊戲標題下方的簡介。',
          steps: ['先看卡片上的一句話簡介', '進入遊戲後找「說明」或「操作」', '卡住就按暫停或「重置」重新開始'],
        },
        {
          q: '遊戲進不去或全黑？',
          a: '先確認有網路（部分遊戲會向 CDN 載入 three.js 等引擎，例如 GY 戰機、Pocket Shooter）。重新整理，或換一款遊戲測試；若只有某一款黑畫面，可能是它的外部資源暫時載不到。',
          steps: ['確認手機有連網路', '重新整理遊戲頁面', '換另一款遊戲確認是只有那一款有問題'],
        },
      ],
    },
    {
      name: '作者功能',
      items: [
        {
          q: '怎麼登入作者面板？',
          a: '按右上「作者登入」，輸入 authors.js 裡的帳號和密碼。登入成功後，作者面板會出現在頁面最上面，可以看到瀏覽統計、作品管理和新增作者帳號。',
          steps: ['按右上「作者登入」', '輸入帳號與密碼後按「登入」', '作者面板會出現在頁面最上面'],
        },
        {
          q: '瀏覽次數是怎麼算的？',
          a: '用 Abacus 免費計數 API，記「今日／本週／本月／總計」四個數字。每個新分頁算一次瀏覽，重新整理不重複算；「本週」是 ISO 週。',
          steps: ['登入作者面板', '看最上面的「瀏覽統計」', '今日、本週、本月、總計四個數字'],
        },
        {
          q: '怎麼新增或刪除作品？',
          a: '在作者面板的「作品管理」列表，按作品列的「刪除」要按兩次確認（只從作品集移除，遊戲檔案不會被刪）。按「＋ 新增作品」可填名稱、網址、簡介、類型、封面和年份。',
          steps: ['往下滑到「作品管理」', '按「刪除」再按「再按一次」確認', '或打開「＋ 新增作品」填好資料按「新增」'],
        },
        {
          q: '為什麼改了作品只有這台裝置看到？',
          a: '作者面板的變更會先存在這台裝置的草稿。在作者面板最下面貼上 GitHub fine-grained token（只給這個 repo 的 Contents 讀寫），就會 commit 到 games.js／authors.js，約 1 分鐘後所有訪客都看得到。',
          steps: ['在作者面板最下面貼上 GitHub token 並按「儲存 token」', '改完作品後看「GitHub 同步」訊息', '等約 1 分鐘 GitHub Pages 更新後重新整理'],
        },
        {
          q: '怎麼新增作者帳號？',
          a: '在作者面板的「新增作者帳號」填帳號（3～64 個英文字母、數字、_ . -）和密碼（至少 6 個字），按「建立帳號」。密碼只存加鹽的 PBKDF2 雜湊，沒有存密碼本身。',
          steps: ['作者面板往下滑到「新增作者帳號」', '填帳號和密碼', '按「建立帳號」；登出後就能用新帳號登入'],
        },
        {
          q: 'token 會不會被上傳到網站？',
          a: '不會。GitHub token 只存在這台裝置的瀏覽器，不會寫進 repo；它只用來叫 GitHub API 幫你改 games.js／authors.js。勾「記住這台裝置」才會留在 localStorage，不勾只放這個分頁（關掉就沒了），登出作者時也會清掉分頁的 token。沒貼 token 時，變更只留在這台裝置的草稿。',
          steps: ['貼上 token 後按「儲存 token」', '看下面訊息會寫「token 已存在這台裝置」或「只留在這個分頁」', '要清除就清空欄位再按一次'],
        },
      ],
    },
    {
      name: '隱私與安全',
      items: [
        {
          q: '網站收集了哪些資料、存在哪裡？',
          a: '沒有廣告或追蹤碼。這台裝置只記：主題、篩選和捲動位置、玩過紀錄、遊玩時間、玩家／作者登入狀態，以及你自己按「記住」的 GitHub token。線上只存：留言和評分、玩家帳號（名稱、加鹽密碼雜湊與信箱通知，不存密碼本身）、Abacus 瀏覽次數（今日／本週／本月／總計）。',
          steps: ['按頁尾「隱私與資料」看目前的狀態', '登入狀態和 token 只在這台裝置', '留言和評分存在 textdb.online'],
        },
        {
          q: '怎麼登出或清除這台裝置的資料？',
          a: '按頁尾「隱私與資料」：可以登出玩家、登出作者、清除 GitHub token，或按「清除這台裝置的資料」（按兩次確認）把主題、篩選、玩過紀錄、登入狀態和 token 都清掉；作者草稿會保留。',
          steps: ['往下滑到頁尾按「隱私與資料」', '按要清除的項目', '清除這台裝置的資料要按兩次確認'],
        },
        {
          q: '密碼和 token 怎麼保護？',
          a: '玩家和作者的密碼只存加鹽的 PBKDF2-SHA-256 雜湊（舊帳號登入時自動升級），不存密碼本身。GitHub token 欄位是圓點遮字，按「顯示」才看得到，可以只留在這個分頁。閒置 30 分鐘會自動登出玩家和作者；切到別的分頁時，作者面板和打開的對話框會自動模糊。',
          steps: ['密碼欄位和 token 欄位都遮字，按「顯示」才看得到', 'token 不勾「記住這台裝置」就只留這個分頁', '閒置 30 分鐘自動登出、離開頁面自動模糊'],
        },
      ],
    },
    {
      name: '外觀與其他',
      items: [
        {
          q: '怎麼切換日／夜（黑／白）？',
          a: '按右上「☾ 夜／☀︎ 日」就能切換深色或淺色系；沒切換時會跟隨系統的外觀，選過的會記在這台裝置。',
          steps: ['按右上「☾ 夜」或「☀︎ 日」', '整個網站會換成深色或淺色系', '想跟隨系統就清掉網站的 localStorage 再重新整理'],
        },
        {
          q: '這個問題幫手怎麼用？',
          a: '不用打字，只要在上面點分類，再點你想問的問題，就會顯示解答和一步一步的教學。按「← 回問題列表」可以回去問別的。',
          steps: ['點上面的分類標籤', '點問題按鈕', '看完按「← 回問題列表」或右上 ✕ 關閉'],
        },
        {
          q: '為什麼看不到最新的作品？',
          a: 'GitHub Pages 會把舊的 games.js 快取約 10 分鐘。作品集每次載入都會跟 GitHub 要最新的 games.js，所以剛推上去的作品通常重新整理幾次就會出現；也可以用作者面板直接加。',
          steps: ['重新整理作品集頁面', '等 1 分鐘後再試', '或登入作者面板按「＋ 新增作品」'],
        },
      ],
    },
  ];

  const $ = (id) => document.getElementById(id);
  const dlg = $('helpDlg');
  const helpBtn = $('helpBtn');
  const cats = $('helpCats');
  const list = $('helpList');
  const answer = $('helpAnswer');
  const qEl = $('helpQ');
  const textEl = $('helpText');
  const stepsEl = $('helpSteps');
  if (!dlg || !helpBtn) return;

  const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); };

  let active = 0;
  const catButtons = new Map();

  function paintCats() {
    clear(cats);
    catButtons.clear();
    HELP.forEach((cat, index) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = cat.name;
      b.setAttribute('aria-pressed', String(index === active));
      b.addEventListener('click', () => {
        active = index;
        catButtons.forEach((el, i) => el.setAttribute('aria-pressed', String(i === active)));
        showList();
      });
      catButtons.set(index, b);
      cats.append(b);
    });
  }

  function showList() {
    answer.hidden = true;
    list.hidden = false;
    clear(list);
    HELP[active].items.forEach((item) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = item.q;
      b.addEventListener('click', () => showAnswer(item));
      li.append(b);
      list.append(li);
    });
    dlg.scrollTop = 0;
  }

  function showAnswer(item) {
    qEl.textContent = item.q;
    textEl.textContent = item.a;
    clear(stepsEl);
    (item.steps || []).forEach((s) => {
      const li = document.createElement('li');
      li.textContent = s;
      stepsEl.append(li);
    });
    stepsEl.hidden = !(item.steps && item.steps.length);
    list.hidden = true;
    answer.hidden = false;
    dlg.scrollTop = 0;
  }

  function openHelp() {
    showList();
    if (!dlg.open) dlg.showModal();
  }

  helpBtn.addEventListener('click', openHelp);
  $('helpClose').addEventListener('click', () => dlg.close());
  $('helpBack').addEventListener('click', showList);

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (e.key !== '?' || typing || dlg.open) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    openHelp();
  });

  paintCats();
})();
