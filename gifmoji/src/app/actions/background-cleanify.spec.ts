import {
  BackgroundCleanify,
  cleanBackgroundPixels,
  detectBackgroundColor,
} from './background-cleanify';

describe('BackgroundCleanify', () => {
  function makePixelBuffer(
    width: number,
    height: number,
    fill: [number, number, number, number]
  ): Uint8ClampedArray {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fill[0];
      data[i + 1] = fill[1];
      data[i + 2] = fill[2];
      data[i + 3] = fill[3];
    }
    return data;
  }

  function setPixel(
    data: Uint8ClampedArray,
    width: number,
    x: number,
    y: number,
    rgba: [number, number, number, number]
  ): void {
    const p = (y * width + x) * 4;
    data[p] = rgba[0];
    data[p + 1] = rgba[1];
    data[p + 2] = rgba[2];
    data[p + 3] = rgba[3];
  }

  function getAlpha(data: Uint8ClampedArray, width: number, x: number, y: number): number {
    return data[(y * width + x) * 4 + 3];
  }

  describe('detectBackgroundColor', () => {
    it('detects the dominant solid background color from the border', () => {
      const width = 10;
      const height = 10;
      const data = makePixelBuffer(width, height, [250, 250, 250, 255]);
      // Draw a blue center block and even touch one border pixel
      for (let y = 3; y < 7; y++) {
        for (let x = 3; x < 7; x++) {
          setPixel(data, width, x, y, [20, 60, 220, 255]);
        }
      }
      setPixel(data, width, 0, 5, [20, 60, 220, 255]);

      const detected = detectBackgroundColor(data, width, height);
      expect(detected).toEqual({ r: 250, g: 250, b: 250 });
    });

    it('falls back to extraSeeds when the perimeter is already transparent', () => {
      const width = 7;
      const height = 7;
      const data = makePixelBuffer(width, height, [0, 0, 0, 0]);
      for (let y = 2; y <= 4; y++) {
        for (let x = 2; x <= 4; x++) {
          setPixel(data, width, x, y, [255, 255, 255, 255]);
        }
      }

      expect(detectBackgroundColor(data, width, height)).toBeNull();
      expect(detectBackgroundColor(data, width, height, [{ x: 3, y: 3 }])).toEqual({
        r: 255,
        g: 255,
        b: 255,
      });
    });
  });

  describe('cleanBackgroundPixels', () => {
    function makeRingImage(): { data: Uint8ClampedArray; width: number; height: number } {
      // 9x9 white image with a solid black ring at x/y in [2..6], enclosing white pixels [3..5]
      const width = 9;
      const height = 9;
      const data = makePixelBuffer(width, height, [255, 255, 255, 255]);
      for (let y = 2; y <= 6; y++) {
        for (let x = 2; x <= 6; x++) {
          const isRing = x === 2 || x === 6 || y === 2 || y === 6;
          if (isRing) {
            setPixel(data, width, x, y, [0, 0, 0, 255]);
          }
        }
      }
      return { data, width, height };
    }

    it('clears outer background while preserving enclosed white interior when contiguous', () => {
      const { data, width, height } = makeRingImage();
      cleanBackgroundPixels(data, width, height, {
        bgColor: { r: 255, g: 255, b: 255 },
        tolerance: 15,
        softness: 0,
        contiguous: true,
      });

      expect(getAlpha(data, width, 0, 0)).toBe(0);
      expect(getAlpha(data, width, 1, 1)).toBe(0);
      expect(getAlpha(data, width, 2, 2)).toBe(255); // ring kept
      expect(getAlpha(data, width, 4, 4)).toBe(255); // enclosed pocket kept
    });

    it('clears enclosed pocket when user supplies an extra seed inside it', () => {
      const { data, width, height } = makeRingImage();
      cleanBackgroundPixels(data, width, height, {
        bgColor: { r: 255, g: 255, b: 255 },
        tolerance: 15,
        softness: 0,
        contiguous: true,
        extraSeeds: [{ x: 4, y: 4 }],
      });

      expect(getAlpha(data, width, 0, 0)).toBe(0);
      expect(getAlpha(data, width, 2, 2)).toBe(255); // ring kept
      expect(getAlpha(data, width, 3, 3)).toBe(0);   // enclosed pocket cleared
      expect(getAlpha(data, width, 4, 4)).toBe(0);   // enclosed pocket cleared
    });

    it('clears all matching regions when contiguous is false', () => {
      const { data, width, height } = makeRingImage();
      cleanBackgroundPixels(data, width, height, {
        bgColor: { r: 255, g: 255, b: 255 },
        tolerance: 15,
        softness: 0,
        contiguous: false,
      });

      expect(getAlpha(data, width, 0, 0)).toBe(0);
      expect(getAlpha(data, width, 4, 4)).toBe(0);
      expect(getAlpha(data, width, 2, 2)).toBe(255);
    });

    it('feathers anti-aliased fringe pixels adjacent to removed background', () => {
      const width = 5;
      const height = 5;
      const data = makePixelBuffer(width, height, [255, 255, 255, 255]);
      // Center subject (black) + fringe pixel (light gray, dist ~25 from white)
      setPixel(data, width, 2, 2, [0, 0, 0, 255]);
      setPixel(data, width, 2, 1, [230, 230, 230, 255]);

      cleanBackgroundPixels(data, width, height, {
        bgColor: { r: 255, g: 255, b: 255 },
        tolerance: 15,
        softness: 20,
        contiguous: true,
      });

      expect(getAlpha(data, width, 0, 0)).toBe(0);
      expect(getAlpha(data, width, 2, 2)).toBe(255);
      const fringeAlpha = getAlpha(data, width, 2, 1);
      expect(fringeAlpha).toBeGreaterThan(0);
      expect(fringeAlpha).toBeLessThan(255);
    });
  });

  describe('execute and incremental cleanFromPixel', () => {
    async function readAlphaAt(blobUrl: string, x: number, y: number): Promise<number> {
      const img = new Image();
      img.src = blobUrl;
      await new Promise<void>((resolve) => {
        img.onload = () => resolve();
      });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(x, y, 1, 1).data[3];
    }

    it('samples the clicked pixel color, flood-fills from there, and preserves prior clears', async () => {
      // 16x16 green background, black border around two separate pockets:
      // blue (#0000FF) at (4..6, 4..11) and red (#FF0000) at (9..11, 4..11)
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#00FF00';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#000000';
      ctx.fillRect(3, 3, 10, 10);
      ctx.fillStyle = '#0000FF';
      ctx.fillRect(4, 4, 3, 8);
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(9, 4, 3, 8);

      const url = canvas.toDataURL('image/png');
      const action = new BackgroundCleanify();
      action.settings.get('softness')!.value = 0;

      // Initial pass clears outer green
      const baseRes = await action.execute(url);
      expect(baseRes.extension).toBe('png');
      expect(action.detectedColorHex).toBe('#00FF00');
      expect(action.settings.get('backgroundColor')?.value).toBe('#00FF00');
      expect(await readAlphaAt(baseRes.url, 0, 0)).toBe(0);
      expect(await readAlphaAt(baseRes.url, 5, 6)).toBe(255);
      expect(await readAlphaAt(baseRes.url, 10, 6)).toBe(255);
      URL.revokeObjectURL(baseRes.url);

      // Click blue pocket: sets color to #0000FF, clears blue, keeps outer green cleared
      const blueRes = (await action.cleanFromPixel(url, 5, 6))!;
      expect(blueRes).not.toBeNull();
      expect(action.settings.get('autoDetect')?.value).toBeFalse();
      expect(action.settings.get('backgroundColor')?.value).toBe('#0000FF');
      expect(await readAlphaAt(blueRes.url, 0, 0)).toBe(0);
      expect(await readAlphaAt(blueRes.url, 5, 6)).toBe(0);
      expect(await readAlphaAt(blueRes.url, 10, 6)).toBe(255);
      URL.revokeObjectURL(blueRes.url);

      // Click red pocket: sets color to #FF0000, clears red, keeps green AND blue cleared
      const redRes = (await action.cleanFromPixel(url, 10, 6))!;
      expect(redRes).not.toBeNull();
      expect(action.settings.get('backgroundColor')?.value).toBe('#FF0000');
      expect(await readAlphaAt(redRes.url, 0, 0)).toBe(0);
      expect(await readAlphaAt(redRes.url, 5, 6)).toBe(0);
      expect(await readAlphaAt(redRes.url, 10, 6)).toBe(0);
      expect(await readAlphaAt(redRes.url, 3, 3)).toBe(255);
      URL.revokeObjectURL(redRes.url);

      // Undo restores red pocket while keeping green and blue cleared
      expect(action.undoSeed()).toBeTrue();
      expect(action.settings.get('backgroundColor')?.value).toBe('#0000FF');
      const undoRes = await action.execute(url);
      expect(await readAlphaAt(undoRes.url, 0, 0)).toBe(0);
      expect(await readAlphaAt(undoRes.url, 5, 6)).toBe(0);
      expect(await readAlphaAt(undoRes.url, 10, 6)).toBe(255);
      URL.revokeObjectURL(undoRes.url);

      // Clear restores all clicked pockets while keeping outer green cleared
      action.clearSeeds();
      expect(action.extraSeeds.length).toBe(0);
      expect(action.settings.get('backgroundColor')?.value).toBe('#00FF00');
      const clearRes = await action.execute(url);
      expect(await readAlphaAt(clearRes.url, 0, 0)).toBe(0);
      expect(await readAlphaAt(clearRes.url, 5, 6)).toBe(255);
      URL.revokeObjectURL(clearRes.url);
    });
  });
});
