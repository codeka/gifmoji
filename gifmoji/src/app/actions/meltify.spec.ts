import {
  Meltify,
  analyzeMeltSource,
  computeMeltLayout,
  evaluatePuddleField,
  renderMeltFrame,
} from './meltify';

describe('Meltify', () => {
  function makeTricolorCircle(size: number): Uint8ClampedArray {
    const data = new Uint8ClampedArray(size * size * 4);
    const cx = size * 0.5;
    const cy = size * 0.5;
    const radius = size * 0.34;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dist = Math.hypot(x - cx, y - cy);
        if (dist > radius) continue;
        const idx = (y * size + x) * 4;
        if (y < cy - radius * 0.33) {
          // Red top band
          data[idx] = 235;
          data[idx + 1] = 55;
          data[idx + 2] = 45;
        } else if (y < cy + radius * 0.33) {
          // Yellow middle band
          data[idx] = 245;
          data[idx + 1] = 205;
          data[idx + 2] = 40;
        } else {
          // Green bottom band
          data[idx] = 50;
          data[idx + 1] = 195;
          data[idx + 2] = 95;
        }
        data[idx + 3] = 255;
      }
    }
    return data;
  }

  function makeFullBleedGradient(width: number, height: number): Uint8ClampedArray {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = Math.round((x / Math.max(1, width - 1)) * 220 + 20);
        data[idx + 1] = Math.round((y / Math.max(1, height - 1)) * 200 + 30);
        data[idx + 2] = 180;
        data[idx + 3] = 255;
      }
    }
    return data;
  }

  function countOpaqueInRows(
    pixels: Uint8ClampedArray,
    width: number,
    yStart: number,
    yEnd: number
  ): number {
    let count = 0;
    for (let y = yStart; y <= yEnd; y++) {
      for (let x = 0; x < width; x++) {
        if (pixels[(y * width + x) * 4 + 3] > 0) {
          count++;
        }
      }
    }
    return count;
  }

  it('analyzes opaque bounding box and handles fully transparent images', () => {
    const empty = new Uint8ClampedArray(32 * 32 * 4);
    const emptyAnalysis = analyzeMeltSource(empty, 32, 32);
    expect(emptyAnalysis.isEmpty).toBeTrue();

    const emptyLayout = computeMeltLayout(emptyAnalysis);
    const emptyFrame = renderMeltFrame(emptyAnalysis, emptyLayout, 0.5);
    expect(countOpaqueInRows(emptyFrame, 32, 0, 31)).toBe(0);

    const circle = makeTricolorCircle(64);
    const analysis = analyzeMeltSource(circle, 64, 64);
    expect(analysis.isEmpty).toBeFalse();
    expect(analysis.minX).toBeGreaterThan(5);
    expect(analysis.maxX).toBeLessThan(58);
    expect(analysis.minY).toBeGreaterThan(5);
    expect(analysis.maxY).toBeLessThan(58);
    // Corner pixel (0, 0) was transparent, so filledRgb should carry a real color, not black (0,0,0).
    expect(analysis.filledRgb[0] + analysis.filledRgb[1] + analysis.filledRgb[2]).toBeGreaterThan(50);
  });

  it('produces an asymmetric multi-lobed puddle field', () => {
    expect(evaluatePuddleField(0, 0, 1)).toBeGreaterThan(1.0);
    // Asymmetric side lobes should differ slightly between left-front and right-front.
    const leftFront = evaluatePuddleField(-0.75, 0.25, 1);
    const rightBack = evaluatePuddleField(0.75, 0.25, 1);
    expect(leftFront).not.toEqual(rightBack);
    expect(evaluatePuddleField(1.5, 1.5, 1)).toBeLessThan(0.5);
  });

  it('melts from top to bottom with sweat drops and ends in a clean puddle of original colors', () => {
    const size = 96;
    const source = makeTricolorCircle(size);
    const analysis = analyzeMeltSource(source, size, size);
    const layout = computeMeltLayout(analysis);

    const frameStart = renderMeltFrame(analysis, layout, 0.0, 6);
    const frameMid = renderMeltFrame(analysis, layout, 0.45, 6);
    const frameEnd = renderMeltFrame(analysis, layout, 1.0, 6);

    // Frame 0 preserves the top of the circle.
    const topStart = countOpaqueInRows(frameStart, size, analysis.minY, analysis.minY + 4);
    expect(topStart).toBeGreaterThan(0);

    // Mid-melt has melted away the original top rows while keeping lower body + forming puddle.
    const topMid = countOpaqueInRows(frameMid, size, analysis.minY, analysis.minY + 4);
    expect(topMid).toBe(0);
    expect(countOpaqueInRows(frameMid, size, Math.round(size * 0.55), size - 1)).toBeGreaterThan(0);

    // Mid-melt contains falling aqua sweat drop pixels (bright blue-cyan channel dominance).
    let sweatPixelsMid = 0;
    for (let i = 0; i < frameMid.length; i += 4) {
      if (frameMid[i + 3] === 255 && frameMid[i + 2] > 200 && frameMid[i + 1] > 150 && frameMid[i] < 180) {
        sweatPixelsMid++;
      }
    }
    expect(sweatPixelsMid).toBeGreaterThan(0);

    // Final frame has NO remaining solid body in the upper two-thirds of the canvas.
    const puddleTopLimit = Math.floor(layout.groundY - layout.puddleRy - 2);
    expect(countOpaqueInRows(frameEnd, size, 0, puddleTopLimit)).toBe(0);

    // Final frame has a wide puddle at the bottom containing original red, yellow, and green hues.
    let puddlePixels = 0;
    let hasWarmRedOrOrange = false;
    let hasYellow = false;
    let hasGreen = false;
    let minPuddleX = size;
    let maxPuddleX = -1;
    let minPuddleY = size;
    let maxPuddleY = -1;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const a = frameEnd[idx + 3];
        // Every pixel must be strictly 0 or 255 for clean GIF transparency.
        expect(a === 0 || a === 255).toBeTrue();
        if (a === 255) {
          puddlePixels++;
          if (x < minPuddleX) minPuddleX = x;
          if (x > maxPuddleX) maxPuddleX = x;
          if (y < minPuddleY) minPuddleY = y;
          if (y > maxPuddleY) maxPuddleY = y;

          const r = frameEnd[idx];
          const g = frameEnd[idx + 1];
          const b = frameEnd[idx + 2];
          if (r > 170 && g < 130 && b < 110) hasWarmRedOrOrange = true;
          if (r > 180 && g > 150 && b < 130) hasYellow = true;
          if (g > 140 && r < 140 && b < 140) hasGreen = true;
        }
      }
    }

    expect(puddlePixels).toBeGreaterThan(150);
    expect(maxPuddleX - minPuddleX).toBeGreaterThan((maxPuddleY - minPuddleY) * 2);
    expect(hasWarmRedOrOrange).toBeTrue();
    expect(hasYellow).toBeTrue();
    expect(hasGreen).toBeTrue();
  });

  it('keeps the final puddle inside the canvas for full-bleed opaque images', () => {
    const width = 80;
    const height = 80;
    const fullBleed = makeFullBleedGradient(width, height);
    const analysis = analyzeMeltSource(fullBleed, width, height);
    const layout = computeMeltLayout(analysis);
    const frameEnd = renderMeltFrame(analysis, layout, 1.0, 6);

    // Top half must be completely clear at the end.
    expect(countOpaqueInRows(frameEnd, width, 0, Math.floor(height * 0.6))).toBe(0);
    // Leftmost and rightmost canvas borders should remain clear so the puddle silhouette reads cleanly.
    let edgePixels = 0;
    for (let y = 0; y < height; y++) {
      if (frameEnd[(y * width) * 4 + 3] > 0) edgePixels++;
      if (frameEnd[(y * width + (width - 1)) * 4 + 3] > 0) edgePixels++;
    }
    expect(edgePixels).toBe(0);
    expect(countOpaqueInRows(frameEnd, width, Math.floor(height * 0.65), height - 1)).toBeGreaterThan(100);
  });

  it('exposes non-empty metadata and expected settings', () => {
    const action = new Meltify();
    expect(action.description.trim().length).toBeGreaterThan(0);
    expect(action.settings.has('numFrames')).toBeTrue();
    expect(action.settings.has('frameDelay')).toBeTrue();
    expect(action.settings.has('holdFrames')).toBeTrue();
    expect(action.settings.has('sweatDrops')).toBeTrue();
  });
});
