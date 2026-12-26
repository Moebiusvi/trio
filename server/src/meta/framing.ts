/**
 * Where to cut a picture for the big circle, square and triangle of the pages. It looks for what is
 * most likely a face, skin with detail in it, and for the place where the most of that lies well
 * inside the shape and the least of it on the edge.
 */
import sharp from 'sharp';

export type Shape = 'square' | 'triangle';
export const isShape = (size: string): size is Shape => size === 'square' || size === 'triangle';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Width to height, and how much closer it may come. */
const SHAPES: Record<Shape, { ratio: number; sizes: number[] }> = {
  square: { ratio: 1, sizes: [1] },
  triangle: { ratio: 1.15, sizes: [1, 0.85, 0.7] },
};

/** How far a point of the cut (0 to 1 each way) is inside the shape; below 0 is outside. */
const depth: Record<Shape, (u: number, v: number) => number> = {
  // A circle, as the square one is also used for that.
  square: (u, v) => 0.5 - Math.hypot(u - 0.5, v - 0.5),
  triangle: (u, v) => Math.min((v - Math.abs(u - 0.5) * 2) / 2.2, 1 - v),
};

/** How much each point of a small picture matters. */
export function weigh(rgb: Uint8Array, width: number, height: number): Float64Array {
  const light = new Float64Array(width * height);
  const skin = new Uint8Array(width * height);
  for (let i = 0; i < light.length; i++) {
    const [r = 0, g = 0, b = 0] = rgb.subarray(i * 3, i * 3 + 3);
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    light[i] = y;
    const cb = 128 + (b - y) * 0.564;
    const cr = 128 + (r - y) * 0.713;
    skin[i] = y > 60 && cb > 85 && cb < 126 && cr > 134 && cr < 168 ? 1 : 0;
  }
  const at = (list: ArrayLike<number>, x: number, y: number) =>
    list[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))] ?? 0;
  const out = new Float64Array(light.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const edge =
        Math.abs(at(light, x + 1, y) - at(light, x - 1, y)) +
        Math.abs(at(light, x, y + 1) - at(light, x, y - 1));
      const detail = Math.min(1, edge / 90);
      // Sand and walls have the colour of skin too, but nothing happens in them.
      let near = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) near += at(skin, x + dx, y + dy);
      // Heads are in the upper part.
      const high = y / height < 0.62 ? 1 : 0.45;
      out[y * width + x] = (0.12 * detail + (near / 25) * (0.25 + detail)) * high;
    }
  }
  return out;
}

/** The best place for a shape, in points of the small picture. */
export function place(shape: Shape, weights: Float64Array, width: number, height: number): Box {
  const { ratio, sizes } = SHAPES[shape];
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const most = Math.min(height, width / ratio);
  let best: Box = { left: 0, top: 0, width: most * ratio, height: most };
  let record = Number.NEGATIVE_INFINITY;
  for (const size of sizes) {
    const h = most * size;
    const w = h * ratio;
    for (let top = 0; top <= height - h + 0.01; top += 2) {
      for (let left = 0; left <= width - w + 0.01; left++) {
        let inside = 0;
        let cut = 0;
        for (let y = Math.ceil(top); y < top + h && y < height; y++) {
          for (let x = Math.ceil(left); x < left + w && x < width; x++) {
            const d = depth[shape]((x + 0.5 - left) / w, (y + 0.5 - top) / h);
            const value = weights[y * width + x] ?? 0;
            if (d > 0.07) inside += value;
            else if (d > -0.05) cut += value;
          }
        }
        const off = Math.abs(left + w / 2 - width / 2) / width;
        const score = (inside - 0.9 * cut) / total + 0.12 * size - 0.3 * off;
        if (score > record) {
          record = score;
          best = { left, top, width: w, height: h };
        }
      }
    }
  }
  return best;
}

export async function frameFor(picture: Buffer, shape: Shape): Promise<Box> {
  const { width = 1, height = 1 } = await sharp(picture).metadata();
  const small = await sharp(picture)
    .resize(64, 64, { fit: 'inside' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = small.info;
  const b = place(shape, weigh(small.data, w, h), w, h);
  const [x, y] = [width / w, height / h];
  const out = {
    width: Math.max(1, Math.min(width, Math.round(b.width * x))),
    height: Math.max(1, Math.min(height, Math.round(b.height * y))),
  };
  return {
    ...out,
    left: Math.max(0, Math.min(width - out.width, Math.round(b.left * x))),
    top: Math.max(0, Math.min(height - out.height, Math.round(b.top * y))),
  };
}

/** The piece of a picture for a shape. */
export async function shaped(picture: Buffer, shape: Shape): Promise<Buffer> {
  return sharp(picture)
    .extract(await frameFor(picture, shape))
    .resize({ width: 1000, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}
