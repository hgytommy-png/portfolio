import { FISH_TYPES } from '../sprites/fishingArt.js';

const STORAGE_KEY = 'lake-fishing-fish-collection-v1';
const COLORS = {
  ink: 0x174251,
  muted: 0x52737a,
  panel: 0xf6f0d8,
  panelEdge: 0xd6b76f,
  row: 0xfff9e9,
  rowAlt: 0xece5c9,
  ocean: 0x10495b,
  gold: 0xf6c45c,
  cream: 0xfff6df,
  silhouette: 0x2c4345
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class FishCatalog {
  constructor(scene) {
    this.scene = scene;
    this.counts = this.loadCounts();
    this.isOpen = false;

    this.bookRing = scene.add.circle(0, 0, 26, COLORS.gold, 0.2)
      .setStrokeStyle(2, COLORS.gold, 0.8)
      .setDepth(27);
    this.bookFace = scene.add.circle(0, 0, 22, COLORS.ocean)
      .setStrokeStyle(2, COLORS.gold, 1)
      .setDepth(28);
    this.bookIcon = scene.add.image(0, 0, 'icon-book-open')
      .setDisplaySize(23, 23)
      .setTint(COLORS.cream)
      .setDepth(29);
    this.bookFace.setInteractive(
      new Phaser.Geom.Circle(22, 22, 22),
      Phaser.Geom.Circle.Contains
    );
    this.bookFace.on('pointerdown', () => this.open());

    this.shade = scene.add.graphics().setDepth(40).setVisible(false);
    this.shade.setInteractive(
      new Phaser.Geom.Rectangle(0, 0, 1, 1),
      Phaser.Geom.Rectangle.Contains
    );
    this.shade.on('pointerdown', (pointer, localX, localY, event) => event.stopPropagation());
    this.panel = scene.add.graphics().setDepth(41).setVisible(false);
    this.rowsGraphics = scene.add.graphics().setDepth(42).setVisible(false);

    this.title = scene.add.text(0, 0, '魚種圖鑑', {
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
      fontSize: '21px',
      fontStyle: 'bold',
      color: '#174251'
    }).setDepth(43).setVisible(false);
    this.summary = scene.add.text(0, 0, '', {
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
      fontSize: '13px',
      color: '#52737a'
    }).setDepth(43).setVisible(false);

    this.entries = FISH_TYPES.map((fish) => {
      const image = scene.add.image(0, 0, fish.key)
        .setDisplaySize(62, 46)
        .setDepth(44)
        .setVisible(false);
      const name = scene.add.text(0, 0, fish.name, {
        fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#174251'
      }).setDepth(44).setVisible(false);
      const count = scene.add.text(0, 0, '', {
        fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
        fontSize: '12px',
        color: '#52737a'
      }).setOrigin(1, 0.5).setDepth(44).setVisible(false);
      return { fish, image, name, count };
    });

    this.closeFace = scene.add.circle(0, 0, 21, COLORS.ocean)
      .setStrokeStyle(2, COLORS.panelEdge, 1)
      .setDepth(45)
      .setVisible(false);
    this.closeIcon = scene.add.image(0, 0, 'icon-x')
      .setDisplaySize(20, 20)
      .setTint(COLORS.cream)
      .setDepth(46)
      .setVisible(false);
    this.closeFace.setInteractive(
      new Phaser.Geom.Circle(21, 21, 21),
      Phaser.Geom.Circle.Contains
    );
    this.closeFace.on('pointerdown', (pointer, localX, localY, event) => {
      event.stopPropagation();
      this.close();
    });

    this.refreshEntries();
  }

  loadCounts() {
    const counts = Object.fromEntries(FISH_TYPES.map((fish) => [fish.key, 0]));

    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
      for (const fish of FISH_TYPES) {
        const count = Number(saved?.[fish.key]);
        if (Number.isSafeInteger(count) && count > 0) counts[fish.key] = count;
      }
    } catch {
      // Storage can be unavailable in private browsing; the album still works
      // for the current session in that case.
    }

    return counts;
  }

  saveCounts() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.counts));
    } catch {
      // Keep the in-memory collection usable if the browser blocks storage.
    }
  }

  recordCatch(fishKey) {
    if (!(fishKey in this.counts)) return;
    this.counts[fishKey] += 1;
    this.saveCounts();
    this.refreshEntries();
  }

  refreshEntries() {
    const discovered = FISH_TYPES.filter((fish) => this.counts[fish.key] > 0).length;
    this.summary.setText(`已發現 ${discovered} / ${FISH_TYPES.length} 種`);

    for (const entry of this.entries) {
      const count = this.counts[entry.fish.key] || 0;
      if (count > 0) {
        entry.image.clearTint();
        entry.count.setText(`累計 ${count.toLocaleString()} 尾`).setColor('#52737a');
      } else {
        entry.image.setTint(COLORS.silhouette).setTintMode(Phaser.TintModes.FILL);
        entry.count.setText('尚未發現').setColor('#778982');
      }
      entry.name.setText(entry.fish.name);
    }
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.scene.time.paused = true;
    this.scene.tweens.pauseAll();
    this.setVisible(true);
    this.refreshEntries();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.setVisible(false);
    this.scene.time.paused = false;
    this.scene.tweens.resumeAll();
  }

  setVisible(visible) {
    this.shade.setVisible(visible);
    this.panel.setVisible(visible);
    this.rowsGraphics.setVisible(visible);
    this.title.setVisible(visible);
    this.summary.setVisible(visible);
    this.closeFace.setVisible(visible);
    this.closeIcon.setVisible(visible);
    for (const entry of this.entries) {
      entry.image.setVisible(visible);
      entry.name.setVisible(visible);
      entry.count.setVisible(visible);
    }
  }

  layout(gameSize) {
    const { width, height } = gameSize;
    const safeTop = Math.max(20, height * 0.035);
    const bookX = width - 34;
    const bookY = safeTop + 8;
    this.bookRing.setPosition(bookX, bookY);
    this.bookFace.setPosition(bookX, bookY);
    this.bookIcon.setPosition(bookX, bookY);

    const panelWidth = Math.min(width - 28, 440);
    const panelHeight = Math.min(height - 28, 500);
    const left = (width - panelWidth) / 2;
    const top = (height - panelHeight) / 2;
    const right = left + panelWidth;

    this.shade.input.hitArea.width = width;
    this.shade.input.hitArea.height = height;
    this.shade.clear();
    this.shade.fillStyle(0x0b2d39, 0.78);
    this.shade.fillRect(0, 0, width, height);

    this.panel.clear();
    this.panel.fillStyle(COLORS.panel, 1);
    this.panel.fillRoundedRect(left, top, panelWidth, panelHeight, 22);
    this.panel.lineStyle(3, COLORS.panelEdge, 1);
    this.panel.strokeRoundedRect(left, top, panelWidth, panelHeight, 22);

    this.title.setPosition(left + 22, top + 32);
    this.summary.setPosition(left + 22, top + 62);
    this.closeFace.setPosition(right - 31, top + 31);
    this.closeIcon.setPosition(right - 31, top + 31);

    const rowX = left + 14;
    const rowWidth = panelWidth - 28;
    const rowStart = top + 92;
    const rowGap = 9;
    const rowBottom = top + panelHeight - 15;
    const rowHeight = clamp(
      (rowBottom - rowStart - rowGap * (this.entries.length - 1)) / this.entries.length,
      48,
      72
    );

    this.rowsGraphics.clear();
    this.entries.forEach((entry, index) => {
      const rowY = rowStart + index * (rowHeight + rowGap);
      const centerY = rowY + rowHeight / 2;
      this.rowsGraphics.fillStyle(index % 2 === 0 ? COLORS.row : COLORS.rowAlt, 1);
      this.rowsGraphics.fillRoundedRect(rowX, rowY, rowWidth, rowHeight, 12);
      this.rowsGraphics.lineStyle(1, COLORS.panelEdge, 0.48);
      this.rowsGraphics.strokeRoundedRect(rowX, rowY, rowWidth, rowHeight, 12);

      entry.image.setPosition(left + 48, centerY);
      entry.name.setPosition(left + 88, centerY - 9);
      entry.count.setPosition(right - 18, centerY + 12);
    });
  }
}
