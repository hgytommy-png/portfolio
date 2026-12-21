# 作品集

我自己做的程式遊戲，數十款。這裡是作品的入口：一個純靜態的網站，每款遊戲放在 `作品/` 底下就能直接玩。

用 GitHub Pages 發佈，不用 FreeMilk 的預覽（會有浮水印）。

## 網站怎麼運作

- `index.html`：作品集的頁面，讀 `games.js`，列出所有遊戲卡片（可搜尋、可依類型篩選）。
- `site.js`：作者登入、作者面板（瀏覽統計、作品／作者管理）、日夜切換、防窺視模糊、隱私與資料。
- `help.js`：問題幫手（分類→點選問題→解答＋教學，不用打字；按 `?` 也能開）。
- `comments.js`：遊戲留言區（每張卡片「留言」按鈕，存在 textdb.online，所有訪客共用）。
- `player.js`：玩家帳號（右上「玩家登入」，建立／登入／登出，存在 textdb.online，密碼只存加鹽 PBKDF2 雜湊；閒置 30 分鐘自動登出）。
- `back.js`：每個遊戲頁固定的「← 作品集」按鈕（遊戲頁的 `</body>` 前載入；不影響遊戲）。
- `games.js`：遊戲清單，一款一行。
- `authors.js`：作者帳號（只存密碼的加鹽 PBKDF2 雜湊，舊帳號是 SHA-256）。
- `作品/<代號>/`：遊戲的靜態檔，入口是 `index.html`。
- `.nojekyll`：關掉 Jekyll，讓資料夾原樣發佈。
- `favicon.svg`：分頁與加到主畫面時的小圖示。

沒有建置步驟：推上去，GitHub Pages 直接發佈。

## 作者登入與作者面板

右上「作者登入」用 `authors.js` 的帳號密碼登入；登入後（存在分頁的 sessionStorage）可以：

- 看 **今日／本週／本月／總計** 瀏覽次數：用 [Abacus](https://abacus.jasoncameron.dev) 免費計數 API（命名空間 `hgytommy-portfolio`），每個新分頁算一次，重新整理不重複算。
- **新增／刪除作品**、**新增作者帳號**：
  - 在作者面板最下面貼上 GitHub **fine-grained token**（只給這個 repo 的 Contents 讀寫）→ 變更會直接 commit 到 `games.js`／`authors.js`，GitHub Pages 約 1 分鐘後更新。
  - 沒有 token 時，變更留在這台裝置的 `localStorage` 草稿（其他訪客看不到）；等 `games.js` 跟草稿一樣時草稿會自動清掉。
- token 只存在這台裝置的瀏覽器：勾「記住這台裝置」放 `localStorage`，不勾只放這個分頁的 `sessionStorage`（關掉就沒了），登出作者時也會清掉分頁的 token；不會進 repo。

新作者帳號存在 `authors.js`（密碼只存加鹽 PBKDF2 雜湊），要讓別台裝置也能登入就要有 token 同步。

## 防窺視、隱私與防盜

- **防窺視**：切到別的分頁或離開視窗時，作者面板和打開的對話框會自動模糊（`html.peek`）；token 欄位是圓點遮字，按「顯示」才看得到。
- **隱私與資料**：頁尾「隱私與資料」列出資料存在哪裡（這台裝置／textdb.online／Abacus），可以登出玩家／作者、清除 token，或清除這台裝置的資料（按兩次確認；作者草稿保留）。
- **防盜**：閒置 30 分鐘自動登出玩家和作者；玩家和作者的密碼存加鹽 PBKDF2-SHA-256（舊的單次 SHA-256 在玩家登入時自動升級）。

## 網站細節

- **搜尋與篩選**：搜尋名稱／簡介／類型；類型標籤可橫向滑動，標籤上有作品數量。桌機可按 `/` 搜尋、`Esc` 清除。
- **排序**：新到舊、舊到新、名稱；排序與篩選記在 `sessionStorage`，從遊戲按返回鍵回來會原樣保留（捲動位置也是）。
- **隨機一款**：優先挑這台裝置還沒玩過的作品。
- **玩過徽章**：點卡片進遊戲後，回來時卡片會標「玩過」（存在 `localStorage`）。
- **載入狀態**：`games.js` 載入前先顯示骨架卡片；載入失敗會重試一次，再失敗才顯示錯誤訊息。
- **動態**：卡片淡入上浮、封面微微放大、頂端閱讀進度條；尊重系統的「減少動態」設定。
- 分頁圖示 `favicon.svg`、社群預覽用的 `og:` meta；`theme-color` 跟著日夜切換。

## 日／夜

右上「☾ 夜／☀︎ 日」切換深色／淺色系；沒切換時跟隨系統，選過的記在 `localStorage`。

## 加一款遊戲

1. 把遊戲的檔案放進 `作品/<英文代號>/`（入口 `index.html`，js、css、圖片放在旁邊）。
2. 在 `games.js` 加一行：

       { title: "遊戲名稱", year: 2025, tags: ["類型"], path: "作品/<英文代號>/", note: "一句話簡介" }

3. commit、push。GitHub Pages 幾十秒後更新。

封面圖可加 `cover`（例如 `作品/<代號>/cover.png`）；沒有就用色塊與第一個字。

## 首次發佈

1. 由我建 GitHub repo 並推上去（免費帳號要有公開 repo 才有 Pages）。
2. repo 的 Settings → Pages → Source 選 `Deploy from a branch`，Branch 選 `main`、資料夾選 `/ (root)`，Save。
3. 網址是 `https://<帳號>.github.io/<repo>/`。

之後改了檔案，在 Files 底部的分支按鈕按 Push 就更新；不用重新設定 Pages。
