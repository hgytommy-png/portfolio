// Render compact pixel matrices into native Phaser textures.
// Index 0 is transparent; colors are supplied by each sprite palette.
export function renderPixelArt(scene, pixels, palette, key, scale = 3) {
  if (scene.textures.exists(key)) return;

  const height = pixels.length;
  const width = pixels[0].length;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = palette[pixels[y][x]];
      if (color == null) continue;

      const red = (color >> 16) & 0xff;
      const green = (color >> 8) & 0xff;
      const blue = color & 0xff;
      context.fillStyle = `rgb(${red}, ${green}, ${blue})`;
      context.fillRect(x * scale, y * scale, scale, scale);
    }
  }

  scene.textures.addCanvas(key, canvas);
}
