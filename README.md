# 作品集

我自己做的程式遊戲，數十款。這裡是作品的入口：一個純靜態的網站，每款遊戲放在 `作品/` 底下就能直接玩。

用 GitHub Pages 發佈，不用 FreeMilk 的預覽（會有浮水印）。

## 網站怎麼運作

- `index.html`：作品集的頁面，讀 `games.js`，列出所有遊戲卡片（可搜尋、可依類型篩選）。
- `games.js`：遊戲清單，一款一行。
- `作品/<代號>/`：遊戲的靜態檔，入口是 `index.html`。
- `.nojekyll`：關掉 Jekyll，讓資料夾原樣發佈。

沒有建置步驟：推上去，GitHub Pages 直接發佈。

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
