import { renderPixelArt } from '../core/PixelRenderer.js';

const FISH_ROWS = [
  '................',
  '.......4........',
  '....114411......',
  '..11.122222211..',
  '.1122333332211..',
  '11223388332211..',
  '.1122339332211..',
  '..11.23332211...',
  '....111111......',
  '......6.........'
];

const ANGLER_ROWS = [
  '......4444......',
  '....44444444....',
  '...4444444444...',
  '..444444444444..',
  '.44444444444444.',
  '.....111111.....',
  '....15555551....',
  '....15585851....',
  '....15555551....',
  '.....111111.....',
  '....13333331....',
  '...133333331...',
  '...133373331...',
  '...133333331...',
  '....13333331....',
  '.....22..22.....',
  '....122..221....',
  '...111....111...'
];

function toPixels(rows, width = 16) {
  return rows.map((row) =>
    Array.from(row.padEnd(width, '.').slice(0, width), (pixel) =>
      pixel === '.' ? 0 : Number(pixel)
    )
  );
}

const ANGLER_PALETTE = [
  null,
  0x173b4a,
  0x985f3d,
  0x318c73,
  0xf5bd58,
  0xf0b889,
  0xd88a48,
  0xf5e5c0,
  0xfff7e7,
  0x183743
];

const FISH_PALETTES = {
  trout: [
    null, 0x153b4a, 0x328995, 0x65c5a7, 0xf4c467,
    0xf7e8c4, 0xe98970, 0xa4e6d2, 0xfff8e9, 0x173241
  ],
  koi: [
    null, 0x3f3a37, 0xb9693c, 0xe9a34d, 0xf5d36d,
    0xffedc6, 0xeb795f, 0xf6c878, 0xfff8e9, 0x302d2b
  ],
  bass: [
    null, 0x173b43, 0x347b65, 0x78b57c, 0xe6c462,
    0xe5e5b2, 0x71aa8e, 0xa4d49a, 0xfff8e9, 0x16333b
  ]
};

export const FISH_TYPES = [
  { key: 'fish-trout', name: '藍鰭鱒魚', reward: 8, palette: FISH_PALETTES.trout },
  { key: 'fish-koi', name: '金鱗鯉魚', reward: 12, palette: FISH_PALETTES.koi },
  { key: 'fish-bass', name: '翠綠鱸魚', reward: 10, palette: FISH_PALETTES.bass }
];

export function createFishingTextures(scene) {
  renderPixelArt(scene, toPixels(ANGLER_ROWS), ANGLER_PALETTE, 'angler', 4);

  const fishPixels = toPixels(FISH_ROWS);
  for (const fish of FISH_TYPES) {
    renderPixelArt(scene, fishPixels, fish.palette, fish.key, 4);
  }
}
