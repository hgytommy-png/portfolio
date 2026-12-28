import { registerIcons } from '../icons.js';
import { haptic } from '../haptics.js';
import { createFishingTextures, FISH_TYPES } from '../sprites/fishingArt.js';
import { FishCatalog } from '../ui/FishCatalog.js';

const COLORS = {
  skyTop: 0x70cce2,
  skyBottom: 0xc8efdc,
  hillFar: 0x86c9a5,
  hillNear: 0x4f9d85,
  waterTop: 0x4dbeb4,
  waterBottom: 0x157c99,
  waterDeep: 0x155a79,
  shine: 0xc7fff0,
  cloud: 0xf7fff0,
  sun: 0xffe39b,
  wood: 0xb66a40,
  woodLight: 0xf0b560,
  woodDark: 0x754333,
  line: 0xfff3ce,
  red: 0xf07167,
  cream: 0xfff6df,
  ink: 0x174251,
  muted: 0x43717b,
  gold: 0xf6c45c,
  green: 0x6fcb9f,
  coral: 0xf27d6d,
  panel: 0x10495b,
  panelLight: 0x1d6571
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  create() {
    registerIcons(this, ['arrow-up-right', 'waves', 'fish', 'rotate-cw', 'book-open', 'x']);
    createFishingTextures(this);

    this.phase = 'ready';
    this.catches = 0;
    this.coins = 0;
    this.misses = 0;
    this.progress = 0;
    this.needle = 0.5;

    this.sky = this.add.graphics().setDepth(-20);
    this.water = this.add.graphics().setDepth(-19);
    this.boat = this.add.graphics().setDepth(4);
    this.rod = this.add.graphics().setDepth(7);
    this.line = this.add.graphics().setDepth(8);
    this.controlPanel = this.add.graphics().setDepth(20);
    this.meterGraphics = this.add.graphics().setDepth(15).setVisible(false);
    this.progressGraphics = this.add.graphics().setDepth(15).setVisible(false);

    this.angler = this.add.image(0, 0, 'angler').setDepth(6);
    this.angler.setDisplaySize(57, 66);

    this.ripple = this.add.ellipse(0, 0, 42, 10, COLORS.shine, 0.35)
      .setDepth(5)
      .setVisible(false);
    this.bobberTop = this.add.circle(0, 0, 7, COLORS.red).setDepth(10).setVisible(false);
    this.bobberBottom = this.add.circle(0, 0, 6, COLORS.cream).setDepth(9).setVisible(false);
    this.fishSprite = this.add.image(0, 0, 'fish-trout').setDepth(8).setVisible(false);

    this.titleText = this.add.text(0, 0, '湖畔小釣手', {
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
      fontSize: '21px',
      fontStyle: 'bold',
      color: '#174251'
    }).setOrigin(0, 0.5).setDepth(16);

    this.scoreText = this.add.text(0, 0, '魚簍 0  ·  金幣 0', {
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#174251',
      align: 'right'
    }).setOrigin(1, 0.5).setDepth(16);

    this.messageText = this.add.text(0, 0, '', {
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
      fontSize: '15px',
      fontStyle: 'bold',
      color: '#174251',
      align: 'center',
      lineSpacing: 2,
      wordWrap: { width: 300 }
    }).setOrigin(0.5).setDepth(16);

    this.meterLabel = this.add.text(0, 0, '看準金色區域再收線', {
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif',
      fontSize: '12px',
      fontStyle: 'bold',
      color: '#fff6df',
      align: 'center'
    }).setOrigin(0.5).setDepth(16).setVisible(false);

    this.buttonRing = this.add.circle(0, 0, 43, COLORS.gold, 0.2)
      .setStrokeStyle(2, COLORS.gold, 0.8)
      .setDepth(22);
    this.buttonFace = this.add.circle(0, 0, 35, COLORS.panel)
      .setStrokeStyle(3, COLORS.gold, 1)
      .setDepth(23);
    this.buttonIcon = this.add.image(0, 0, 'icon-arrow-up-right')
      .setDisplaySize(33, 33)
      .setTint(COLORS.cream)
      .setDepth(24);
    this.buttonFace.setInteractive(
      new Phaser.Geom.Circle(35, 35, 35),
      Phaser.Geom.Circle.Contains
    );
    this.buttonFace.on('pointerdown', () => {
      this.pulseButton();
      this.activateControl();
    });

    this.catalog = new FishCatalog(this);

    this.scale.on('resize', this.layout, this);
    this.layout(this.scale.gameSize);
    this.setPhase('ready', '點一下拋竿，開始今天的垂釣');

    this.tweens.add({
      targets: this.angler,
      y: '+=3',
      duration: 1500,
      ease: 'Sine.easeInOut',
      yoyo: true,
      repeat: -1
    });
  }

  layout(gameSize) {
    const { width, height } = gameSize;
    this.cameras.resize(width, height);

    this.width = width;
    this.height = height;
    this.controlHeight = clamp(height * 0.27, 104, 132);
    this.playBottom = height - this.controlHeight;
    this.horizon = Math.min(height * 0.32, 250);
    this.deckY = this.horizon + Math.max(42, (this.playBottom - this.horizon) * 0.27);
    this.boatWidth = clamp(width * 0.43, 132, 190);
    this.boatX = width * 0.27;
    this.targetX = width * 0.73;
    this.targetY = this.horizon + (this.playBottom - this.horizon) * 0.43;
    this.rodBaseX = this.boatX + 4;
    this.rodBaseY = this.deckY - 38;
    this.rodTipX = this.rodBaseX + 42;
    this.rodTipY = this.rodBaseY - 34;

    this.drawLandscape();
    this.drawBoat();
    this.angler.setPosition(this.boatX - 17, this.deckY - 35);

    const safeTop = Math.max(20, height * 0.035);
    this.titleText.setPosition(18, safeTop + 8);
    this.scoreText.setPosition(width - 68, safeTop + 44);
    this.messageText.setPosition(width / 2, safeTop + 75);
    this.messageText.setWordWrapWidth(Math.max(220, width - 36), true);

    this.controlPanel.clear();
    this.controlPanel.fillGradientStyle(
      COLORS.panelLight, COLORS.panelLight, COLORS.panel, COLORS.panel,
      1, 1, 1, 1
    );
    this.controlPanel.fillRect(0, this.playBottom, width, this.controlHeight + 2);
    this.controlPanel.lineStyle(2, COLORS.gold, 0.85);
    this.controlPanel.lineBetween(0, this.playBottom, width, this.playBottom);
    this.controlPanel.lineStyle(1, COLORS.shine, 0.18);
    this.controlPanel.lineBetween(18, this.playBottom + 9, width - 18, this.playBottom + 9);

    const buttonY = height - 57;
    this.buttonRing.setPosition(width / 2, buttonY);
    this.buttonFace.setPosition(width / 2, buttonY);
    this.buttonIcon.setPosition(width / 2, buttonY);
    this.meterLabel.setPosition(width / 2, this.playBottom - 70);
    this.setFloatPosition(this.floatBob?.x ?? this.targetX, this.floatBob?.y ?? this.targetY);
    this.drawRodAndLine();
    this.drawMeters();
    this.catalog.layout(gameSize);
  }

  drawLandscape() {
    const width = this.width;
    const height = this.height;
    const horizon = this.horizon;

    this.sky.clear();
    this.sky.fillGradientStyle(
      COLORS.skyTop, COLORS.skyTop, COLORS.skyBottom, COLORS.skyBottom,
      1, 1, 1, 1
    );
    this.sky.fillRect(0, 0, width, height);

    this.sky.fillStyle(COLORS.sun, 0.9);
    this.sky.fillCircle(width * 0.81, horizon * 0.43, clamp(width * 0.055, 18, 30));

    this.sky.fillStyle(COLORS.cloud, 0.72);
    this.sky.fillCircle(width * 0.22, horizon * 0.38, 17);
    this.sky.fillCircle(width * 0.22 + 17, horizon * 0.36, 23);
    this.sky.fillCircle(width * 0.22 + 39, horizon * 0.4, 15);
    this.sky.fillRoundedRect(width * 0.2, horizon * 0.4, 60, 15, 8);

    this.sky.fillStyle(COLORS.hillFar, 1);
    this.sky.beginPath();
    this.sky.moveTo(0, horizon + 2);
    this.sky.lineTo(width * 0.12, horizon - 24);
    this.sky.lineTo(width * 0.28, horizon - 7);
    this.sky.lineTo(width * 0.48, horizon - 42);
    this.sky.lineTo(width * 0.65, horizon - 9);
    this.sky.lineTo(width * 0.84, horizon - 34);
    this.sky.lineTo(width, horizon - 5);
    this.sky.lineTo(width, horizon + 10);
    this.sky.closePath();
    this.sky.fillPath();

    this.sky.fillStyle(COLORS.hillNear, 0.96);
    this.sky.beginPath();
    this.sky.moveTo(0, horizon + 5);
    this.sky.lineTo(width * 0.2, horizon - 3);
    this.sky.lineTo(width * 0.37, horizon + 8);
    this.sky.lineTo(width * 0.58, horizon - 13);
    this.sky.lineTo(width * 0.75, horizon + 4);
    this.sky.lineTo(width, horizon - 8);
    this.sky.lineTo(width, horizon + 17);
    this.sky.lineTo(0, horizon + 17);
    this.sky.closePath();
    this.sky.fillPath();

    this.water.clear();
    this.water.fillGradientStyle(
      COLORS.waterTop, COLORS.waterTop, COLORS.waterBottom, COLORS.waterDeep,
      1, 1, 1, 1
    );
    this.water.fillRect(0, horizon + 12, width, height - horizon);

    this.water.lineStyle(2, COLORS.shine, 0.46);
    this.water.beginPath();
    this.water.moveTo(0, horizon + 13);
    this.water.lineTo(width * 0.24, horizon + 8);
    this.water.lineTo(width * 0.51, horizon + 14);
    this.water.lineTo(width * 0.76, horizon + 9);
    this.water.lineTo(width, horizon + 14);
    this.water.strokePath();

    for (let index = 0; index < 22; index += 1) {
      const y = horizon + 28 + ((index * 53) % Math.max(80, height - horizon - 36));
      const x = (index * 79 + 23) % Math.max(1, width);
      const length = 18 + ((index * 17) % 52);
      this.water.lineStyle(index % 4 === 0 ? 2 : 1, COLORS.shine, 0.12 + (index % 3) * 0.035);
      this.water.lineBetween(x, y, Math.min(width - 2, x + length), y - (index % 2));
    }
  }

  drawBoat() {
    const x = this.boatX;
    const y = this.deckY;
    const half = this.boatWidth / 2;

    this.boat.clear();
    this.boat.fillStyle(COLORS.wood, 1);
    this.boat.beginPath();
    this.boat.moveTo(x - half, y);
    this.boat.lineTo(x + half, y);
    this.boat.lineTo(x + half * 0.82, y + 23);
    this.boat.lineTo(x + half * 0.58, y + 43);
    this.boat.lineTo(x - half * 0.63, y + 43);
    this.boat.lineTo(x - half * 0.88, y + 22);
    this.boat.closePath();
    this.boat.fillPath();
    this.boat.lineStyle(3, COLORS.woodDark, 1);
    this.boat.strokePath();

    this.boat.fillStyle(COLORS.woodLight, 1);
    this.boat.fillRoundedRect(x - half - 3, y - 6, this.boatWidth + 6, 12, 6);
    this.boat.lineStyle(2, COLORS.woodDark, 0.9);
    this.boat.strokeRoundedRect(x - half - 3, y - 6, this.boatWidth + 6, 12, 6);

    this.boat.lineStyle(2, COLORS.woodDark, 0.56);
    this.boat.lineBetween(x - half * 0.72, y + 16, x + half * 0.77, y + 16);
    this.boat.lineBetween(x - half * 0.65, y + 30, x + half * 0.66, y + 30);

    this.boat.fillStyle(0xf5d18a, 1);
    this.boat.fillRoundedRect(x + half * 0.49, y - 28, 17, 23, 6);
    this.boat.fillStyle(COLORS.woodDark, 0.8);
    this.boat.fillRect(x + half * 0.49, y - 20, 17, 3);
  }

  setFloatPosition(x, y) {
    this.bobberTop.setPosition(x, y - 6);
    this.bobberBottom.setPosition(x, y + 1);
    this.ripple.setPosition(x, y + 7);
    this.fishSprite.setPosition(x + 18, y + 8);
  }

  drawRodAndLine() {
    if (!this.rod) return;
    this.rod.clear();
    this.rod.lineStyle(5, COLORS.woodDark, 1);
    this.rod.lineBetween(this.rodBaseX, this.rodBaseY, this.rodTipX, this.rodTipY);
    this.rod.lineStyle(2, COLORS.woodLight, 1);
    this.rod.lineBetween(this.rodBaseX + 2, this.rodBaseY - 1, this.rodTipX, this.rodTipY);

    this.line.clear();
    if (!this.bobberBottom.visible) return;

    const endX = this.floatBob?.x ?? this.targetX;
    const endY = this.floatBob?.y ?? this.targetY;
    const controlX = (this.rodTipX + endX) / 2;
    const sag = this.phase === 'fight' ? 6 : 20;
    const controlY = (this.rodTipY + endY) / 2 + sag;

    this.line.lineStyle(2, COLORS.line, 0.88);
    this.line.beginPath();
    this.line.moveTo(this.rodTipX, this.rodTipY);
    for (let step = 1; step <= 10; step += 1) {
      const t = step / 10;
      const inverse = 1 - t;
      const x = inverse * inverse * this.rodTipX + 2 * inverse * t * controlX + t * t * endX;
      const y = inverse * inverse * this.rodTipY + 2 * inverse * t * controlY + t * t * endY;
      this.line.lineTo(x, y);
    }
    this.line.strokePath();
  }

  drawMeters() {
    this.meterGraphics.clear();
    this.progressGraphics.clear();
    if (this.phase !== 'fight') return;

    const barWidth = Math.min(this.width * 0.56, 238);
    const left = (this.width - barWidth) / 2;
    const meterY = this.playBottom - 24;
    const progressY = this.playBottom - 48;
    const barHeight = 9;

    this.progressGraphics.fillStyle(0x16485a, 0.92);
    this.progressGraphics.fillRoundedRect(left, progressY, barWidth, barHeight, 5);
    this.progressGraphics.fillStyle(COLORS.green, 1);
    this.progressGraphics.fillRoundedRect(left, progressY, barWidth * this.progress, barHeight, 5);
    this.progressGraphics.lineStyle(1, COLORS.shine, 0.75);
    this.progressGraphics.strokeRoundedRect(left, progressY, barWidth, barHeight, 5);

    this.meterGraphics.fillStyle(0x16485a, 0.92);
    this.meterGraphics.fillRoundedRect(left, meterY, barWidth, barHeight, 5);
    this.meterGraphics.fillStyle(COLORS.gold, 0.95);
    this.meterGraphics.fillRoundedRect(left + barWidth * 0.39, meterY, barWidth * 0.22, barHeight, 4);
    this.meterGraphics.lineStyle(1, COLORS.shine, 0.75);
    this.meterGraphics.strokeRoundedRect(left, meterY, barWidth, barHeight, 5);

    const needleX = left + barWidth * this.needle;
    this.meterGraphics.fillStyle(COLORS.cream, 1);
    this.meterGraphics.fillTriangle(
      needleX - 5, meterY - 3,
      needleX + 5, meterY - 3,
      needleX, meterY + 3
    );
  }

  setPhase(phase, message) {
    this.phase = phase;
    if (message) this.messageText.setText(message);

    const states = {
      ready: { icon: 'arrow-up-right', accent: COLORS.gold },
      waiting: { icon: 'waves', accent: 0x9bdccf },
      bite: { icon: 'fish', accent: COLORS.coral },
      fight: { icon: 'rotate-cw', accent: COLORS.green },
      caught: { icon: 'arrow-up-right', accent: COLORS.gold },
      escaped: { icon: 'arrow-up-right', accent: 0xb6d4cc }
    };
    const control = states[phase];
    this.buttonFace.setStrokeStyle(3, control.accent, 1);
    this.buttonRing.setFillStyle(control.accent, 0.17);
    this.buttonRing.setStrokeStyle(2, control.accent, 0.82);
    this.buttonIcon.setTexture(`icon-${control.icon}`);
    this.buttonIcon.setTint(COLORS.cream);

    const fighting = phase === 'fight';
    this.meterGraphics.setVisible(fighting);
    this.progressGraphics.setVisible(fighting);
    this.meterLabel.setVisible(fighting);
    this.drawMeters();
  }

  pulseButton() {
    this.tweens.add({
      targets: [this.buttonFace, this.buttonRing],
      scale: 0.91,
      duration: 95,
      yoyo: true,
      ease: 'Sine.easeOut'
    });
    this.tweens.add({
      targets: this.buttonIcon,
      alpha: 0.72,
      duration: 95,
      yoyo: true,
      ease: 'Sine.easeOut'
    });
  }

  activateControl() {
    if (this.catalog.isOpen) return;
    if (this.phase === 'ready' || this.phase === 'caught' || this.phase === 'escaped') {
      this.castLine();
    } else if (this.phase === 'bite') {
      this.hookFish();
    } else if (this.phase === 'fight') {
      this.reelFish();
    }
  }

  castLine() {
    this.stopRoundMotion();
    this.activeFish = null;
    this.progress = 0;
    this.misses = 0;
    this.fishSprite.setVisible(false).setAlpha(1).setScale(1);
    this.bobberTop.setVisible(true);
    this.bobberBottom.setVisible(true);
    this.ripple.setVisible(true);
    this.floatBob = { x: this.rodTipX, y: this.rodTipY };
    this.setFloatPosition(this.floatBob.x, this.floatBob.y);
    this.setPhase('waiting', '魚兒正在靠近，耐心等候…');
    haptic('tick');

    this.tweens.add({
      targets: this.floatBob,
      x: this.targetX,
      y: this.targetY,
      duration: 680,
      ease: 'Cubic.easeOut',
      onComplete: () => this.scheduleBite()
    });
  }

  scheduleBite() {
    if (this.phase !== 'waiting') return;
    const delay = Phaser.Math.Between(1700, 3600);
    this.waitTimer = this.time.delayedCall(delay, () => this.startBite());
    this.tweens.add({
      targets: this.floatBob,
      y: this.targetY + 3,
      duration: 1000,
      ease: 'Sine.easeInOut',
      yoyo: true,
      repeat: -1
    });
  }

  startBite() {
    if (this.phase !== 'waiting') return;
    if (this.floatBob) this.tweens.killTweensOf(this.floatBob);
    const index = Phaser.Math.Between(0, FISH_TYPES.length - 1);
    this.activeFish = FISH_TYPES[index];
    this.fishSprite.setTexture(this.activeFish.key).setVisible(true).setAlpha(1);
    this.setPhase('bite', '咬鉤了！快點收線！');
    haptic('impact');

    this.tweens.add({
      targets: this.floatBob,
      y: this.targetY + 11,
      duration: 125,
      ease: 'Sine.easeInOut',
      yoyo: true,
      repeat: 5
    });
    this.biteTimer = this.time.delayedCall(1650, () => {
      if (this.phase === 'bite') this.escapeFish();
    });
  }

  hookFish() {
    if (this.biteTimer) this.biteTimer.remove(false);
    if (this.floatBob) this.tweens.killTweensOf(this.floatBob);
    this.progress = 0;
    this.misses = 0;
    this.setPhase('fight', '看準金色區域再收線');
    haptic('tick');
  }

  reelFish() {
    this.needle = 0.5 + Math.sin(this.time.now * 0.0033) * 0.46;
    const inSweetSpot = this.needle >= 0.39 && this.needle <= 0.61;

    if (inSweetSpot) {
      this.progress = Math.min(1, this.progress + 0.25);
      this.messageText.setText(this.progress >= 1 ? '收線成功！' : '漂亮！繼續穩穩收線');
      haptic('tick');
      if (this.progress >= 1) {
        this.completeCatch();
        return;
      }
    } else {
      this.misses += 1;
      const timing = this.needle < 0.39 ? '太早了' : '太晚了';
      this.messageText.setText(`${timing}！再試一次，別讓魚跑掉`);
      this.cameras.main.shake(110, 0.0025);
      if (this.misses >= 3) {
        this.escapeFish();
        return;
      }
    }

    this.drawMeters();
  }

  completeCatch() {
    if (this.biteTimer) this.biteTimer.remove(false);
    this.catches += 1;
    this.coins += this.activeFish.reward;
    this.catalog.recordCatch(this.activeFish.key);
    this.scoreText.setText(`魚簍 ${this.catches}  ·  金幣 ${this.coins}`);
    const weight = (0.8 + Math.random() * 3.2).toFixed(1);
    this.setPhase('caught', `釣到${this.activeFish.name}  ${weight} kg  +${this.activeFish.reward} 金幣`);
    haptic('impact');
    this.tweens.killTweensOf(this.fishSprite);
    this.tweens.add({
      targets: this.fishSprite,
      y: this.fishSprite.y - 15,
      scale: 1.12,
      duration: 220,
      yoyo: true,
      ease: 'Back.easeOut'
    });
    this.bobberTop.setVisible(false);
    this.bobberBottom.setVisible(false);
    this.ripple.setVisible(false);
    this.line.clear();
  }

  escapeFish() {
    if (this.phase === 'escaped' || this.phase === 'caught') return;
    if (this.biteTimer) this.biteTimer.remove(false);
    if (this.waitTimer) this.waitTimer.remove(false);
    if (this.floatBob) this.tweens.killTweensOf(this.floatBob);
    this.tweens.killTweensOf(this.fishSprite);
    this.setPhase('escaped', '魚兒溜走了，再拋一次試試看');
    haptic('tick');

    this.tweens.add({
      targets: this.fishSprite,
      y: '+=22',
      alpha: 0,
      duration: 360,
      ease: 'Sine.easeIn',
      onComplete: () => this.fishSprite.setVisible(false).setAlpha(1)
    });
    this.bobberTop.setVisible(false);
    this.bobberBottom.setVisible(false);
    this.ripple.setVisible(false);
    this.line.clear();
  }

  stopRoundMotion() {
    if (this.waitTimer) this.waitTimer.remove(false);
    if (this.biteTimer) this.biteTimer.remove(false);
    if (this.floatBob) this.tweens.killTweensOf(this.floatBob);
    this.tweens.killTweensOf(this.fishSprite);
    this.fishSprite.setVisible(false).setAlpha(1).setScale(1);
  }

  update(time) {
    if (this.catalog.isOpen) return;

    if (this.floatBob && this.bobberBottom.visible) {
      this.setFloatPosition(this.floatBob.x, this.floatBob.y);
      if (this.fishSprite.visible) {
        this.fishSprite.setPosition(
          this.floatBob.x + 18,
          this.floatBob.y + 8 + Math.sin(time * 0.006) * 2
        );
      }
      this.drawRodAndLine();
    }

    if (this.phase === 'fight') {
      this.needle = 0.5 + Math.sin(time * 0.0033) * 0.46;
      this.drawMeters();
    }
  }
}
