// 作品清單：每加一款遊戲，在陣列裡加一行。
//
//   title  遊戲名稱
//   year   年份（可省略，用來排序）
//   tags   類型標籤，例如 ["物理", "模擬"]
//   path   網站內的入口，例如 "作品/tetris/"（資料夾）或 "作品/tetris/play.html"
//   url    外部連結（例如遊戲自己的 GitHub Pages）；用了 url 就不需要 path
//   cover  封面圖，可省略（省略時顯示色塊與第一個字）
//   note   一句話簡介
//
// 範例：
// { title: "2D 戰爭沙盒", year: 2026, tags: ["物理", "模擬"], path: "作品/war-sandbox-2d/", note: "可破壞地形的戰爭沙盒。", cover: "作品/war-sandbox-2d/cover.png" },

window.GAMES = [
  { title: "GY 戰機", tags: ["飛行", "物理"], path: "作品/gy-warplane/", cover: "作品/gy-warplane/cover.svg", note: "物理引擎版的戰機空戰。" },
  { title: "1946 戰略前線", tags: ["戰棋", "策略"], path: "作品/1946-frontline/", cover: "作品/1946-frontline/cover.svg", note: "國共內戰戰棋，執紅軍對戰 AI。" },
  { title: "Turbo Drift", tags: ["賽車", "甩尾"], path: "作品/turbo-drift/", cover: "作品/turbo-drift/cover.svg", note: "選賽道的甩尾賽車，手煞甩尾、漂移計分。" },
];
