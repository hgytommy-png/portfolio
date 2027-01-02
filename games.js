// 作品清單：每加一款遊戲，在陣列裡加一行。
//
//   title    遊戲名稱
//   year     年份（可省略，用來排序）
//   tags     類型標籤，例如 ["物理", "模擬"]
//   version  版本號（可省略，預設 "1.0"）
//   versions 多個版本可以選（可省略），例如 [{ v: "1.0", path: "作品/tetris/" }, { v: "2.0", path: "作品/tetris-v2/" }]
//   path     網站內的入口，例如 "作品/tetris/"（資料夾）或 "作品/tetris/play.html"
//   url      外部連結（例如遊戲自己的 GitHub Pages）；用了 url 就不需要 path
//   cover    封面圖，可省略（省略時顯示色塊與第一個字）
//   note     一句話簡介
//
// 範例：
// { title: "2D 戰爭沙盒", year: 2026, tags: ["物理", "模擬"], path: "作品/war-sandbox-2d/", version: "1.0", note: "可破壞地形的戰爭沙盒。", cover: "作品/war-sandbox-2d/cover.png" },

window.GAMES = [
  { title: "GY 戰機", tags: ["飛行", "物理"], path: "作品/gy-warplane/", version: "1.0", cover: "作品/gy-warplane/cover.svg", note: "物理引擎版的戰機空戰。" },
  { title: "1946 戰略前線", tags: ["戰棋", "策略"], path: "作品/1946-frontline/", version: "1.0", cover: "作品/1946-frontline/cover.svg", note: "國共內戰戰棋，執紅軍對戰 AI。" },
  { title: "Turbo Drift 無對手版本", tags: ["賽車", "甩尾"], path: "作品/turbo-drift/", version: "1.0", cover: "作品/turbo-drift/cover.svg", note: "自己跑賽道的甩尾賽車，手煞甩尾、漂移計分。" },
  { title: "Turbo Drift 有對手版本", tags: ["賽車", "甩尾"], path: "作品/turbo-drift-opponents/", version: "1.3", versions: [{ v: "1.0", path: "作品/turbo-drift-opponents/" }, { v: "1.1", path: "作品/turbo-drift-opponents/賽車1.1.畫質提升版.html" }, { v: "1.2", path: "作品/turbo-drift-opponents/賽車1.2.最新版.html" }, { v: "1.3", path: "作品/turbo-drift-opponents/賽車1.3.最新版.html" }], cover: "作品/turbo-drift-opponents/cover.svg", note: "和 AI 對手同場競速、搶名次的甩尾賽車；1.3 版新增車庫改裝、天氣、賽事重播與拍照模式。" },
  { title: "貓咪大戰爭 v2", tags: ["塔防", "策略"], path: "作品/cat-war/", version: "1.0", cover: "作品/cat-war/cover.svg", note: "點貓出擊，撐過 20 波。" },
  { title: "塵埃混戰", tags: ["動作", "生存"], path: "作品/ink-dust/", version: "1.0", cover: "作品/ink-dust/cover.svg", note: "水墨風波次混戰，升級再戰。" },
  { title: "夜宅：無聲逃生", tags: ["恐怖", "潛行"], path: "作品/night-manor/", version: "1.0", cover: "作品/night-manor/cover.svg", note: "關燈潛行，躲開屋裡的東西。" },
  { title: "夜宅 3D", tags: ["恐怖", "潛行"], path: "作品/night-manor-3d/", version: "1.0", cover: "作品/night-manor-3d/cover.svg", note: "夜宅的 3D 版：無聲逃生。" },
  { title: "方舟 2D：孤島", tags: ["生存", "冒險"], path: "作品/ark-island/", version: "1.0", cover: "作品/ark-island/cover.svg", note: "在孤島採集、馴養，對抗巨獸。" },
  { title: "Pocket Shooter", tags: ["射擊", "太空"], path: "作品/pocket-shooter/", version: "1.0", cover: "作品/pocket-shooter/cover.svg", note: "星際戰機射擊，守住三條戰線。" },
  { title: "時光穿梭機", tags: ["模擬", "科幻"], path: "作品/time-machine/", version: "1.0", cover: "作品/time-machine/cover.svg", note: "輸入秒數穿越時空，注意能量。" },
  { title: "電子木魚 Pro", tags: ["休閒", "音效"], path: "作品/wooden-fish/", version: "1.0", cover: "作品/wooden-fish/cover.svg", note: "敲木魚、功德 +1，有共鳴音效。" },
  { title: "生態演化模擬器", tags: ["模擬", "演化"], path: "作品/evolution-sim/", version: "1.0", cover: "作品/evolution-sim/cover.svg", note: "看基因遺傳、演化樹與生態變化。" },
  { title: "糰糰養成記", tags: ["養成", "休閒"], path: "作品/tuan-tuan/", version: "1.0", cover: "作品/tuan-tuan/cover.svg", note: "餵糰糰、升等級、賺金幣。" },
  { title: "養蠱之王", tags: ["養成", "策略"], path: "作品/gu-king/", version: "1.0", cover: "作品/gu-king/cover.svg", note: "養蠱蟲相殘、餵養訓練。" },
  { title: "龍劍傳奇I", tags: ["角色扮演", "戰鬥"], path: "作品/dragon-sword/", version: "1.1", versions: [{ v: "1.0", path: "作品/dragon-sword/" }, { v: "1.1", path: "龍劍傳奇1.1.html" }], cover: "作品/dragon-sword/cover.svg", note: "回合制冒險，收服生物、學技能。" },
  { title: "迷因跑酷", tags: ["動作", "休閒"], path: "作品/meme-parkour/", version: "1.0", cover: "作品/meme-parkour/cover.svg", note: "選一隻迷因角色，一起跑酷。" },
  { title: "湖畔小釣手", tags: ["休閒", "釣魚"], path: "作品/lakeside-angler/", version: "1.0", cover: "作品/lakeside-angler/cover.svg", note: "拋竿、看準時機收線，收集湖裡的魚。" },
  { title: "釣魚趣", tags: ["休閒", "釣魚"], path: "作品/fishing/", version: "1.0", cover: "作品/fishing/cover.svg", note: "拋竿、收線，收集各種魚類。" },
];
