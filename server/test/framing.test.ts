import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { frameFor, shaped } from '../src/meta/framing.js';

/** A grey picture with a face, more or less, in it. */
const picture = (width: number, height: number, x: number, y: number, r: number) =>
  sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect width="100%" height="100%" fill="#4a5a6a"/>
      <circle cx="${x}" cy="${y}" r="${r}" fill="#e0ac8a"/>
      <circle cx="${x - r / 3}" cy="${y - r / 4}" r="${r / 6}" fill="#221510"/>
      <circle cx="${x + r / 3}" cy="${y - r / 4}" r="${r / 6}" fill="#221510"/>
    </svg>`),
  )
    .png()
    .toBuffer();

describe('cutting a picture to a shape', () => {
  it('keeps a face at the side whole in a circle', async () => {
    const box = await frameFor(await picture(1600, 900, 1250, 350, 130), 'square');
    expect(box.width).toBe(box.height);
    expect(Math.abs(box.left + box.width / 2 - 1250)).toBeLessThan(230);
  });
  it('puts a face low in the middle of a triangle', async () => {
    const box = await frameFor(await picture(1600, 900, 500, 330, 110), 'triangle');
    const u = (500 - box.left) / box.width;
    const v = (330 - box.top) / box.height;
    // Inside its sides, with room for the whole of it.
    expect(v / 2 - Math.abs(u - 0.5)).toBeGreaterThan(0.1);
  });
  it('stays within pictures of any shape', async () => {
    for (const [w, h] of [
      [300, 1200],
      [1900, 200],
      [40, 40],
    ] as const) {
      const file = await picture(w, h, w / 2, h / 2, Math.min(w, h) / 4);
      for (const shape of ['square', 'triangle'] as const) {
        const box = await frameFor(file, shape);
        expect(box.left + box.width).toBeLessThanOrEqual(w);
        expect(box.top + box.height).toBeLessThanOrEqual(h);
        expect((await sharp(await shaped(file, shape)).metadata()).format).toBe('webp');
      }
    }
  });
});
