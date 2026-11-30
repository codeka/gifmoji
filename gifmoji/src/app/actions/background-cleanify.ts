import { ActionSetting } from './action-setting';
import { ActionResult, BaseAction } from './base-action';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface PixelPoint {
  x: number;
  y: number;
}

export interface CleanBackgroundOptions {
  bgColor: RgbColor;
  tolerance: number;
  softness: number;
  contiguous: boolean;
  includeEdges?: boolean;
  extraSeeds?: readonly PixelPoint[];
}

export interface ClickCleanPass {
  x: number;
  y: number;
  bgColor: RgbColor;
  tolerance: number;
  softness: number;
  contiguous: boolean;
}

/**
 * Redmean perceptual RGB distance scaled to [0, 255].
 */
export function colorDistance(a: RgbColor, b: RgbColor): number {
  const rMean = (a.r + b.r) * 0.5;
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  const weighted =
    (2 + rMean / 256) * dr * dr +
    4 * dg * dg +
    (2 + (255 - rMean) / 256) * db * db;
  return Math.sqrt(weighted) / 3;
}

export function rgbToHex(color: RgbColor): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}

/**
 * Stage 1: Detects the dominant solid background color from the image perimeter
 * (falling back to extra seed neighborhoods if the perimeter is already transparent).
 */
export function detectBackgroundColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  extraSeeds: readonly PixelPoint[] = []
): RgbColor | null {
  if (width <= 0 || height <= 0) return null;

  const samples: RgbColor[] = [];
  const band = Math.min(3, Math.max(1, Math.floor(Math.min(width, height) * 0.02)));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const onEdge =
        x < band || x >= width - band || y < band || y >= height - band;
      if (!onEdge) continue;

      const p = (y * width + x) * 4;
      if (data[p + 3] >= 128) {
        samples.push({ r: data[p], g: data[p + 1], b: data[p + 2] });
      }
    }
  }

  // If the outer perimeter is already transparent, sample around user-clicked seeds.
  if (samples.length < 4 && extraSeeds.length > 0) {
    for (const seed of extraSeeds) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const sx = Math.max(0, Math.min(width - 1, Math.round(seed.x) + dx));
          const sy = Math.max(0, Math.min(height - 1, Math.round(seed.y) + dy));
          const p = (sy * width + sx) * 4;
          if (data[p + 3] >= 128) {
            samples.push({ r: data[p], g: data[p + 1], b: data[p + 2] });
          }
        }
      }
    }
  }

  if (samples.length === 0) return null;

  // Quantize into 16-unit RGB buckets to cluster minor compression noise.
  const buckets = new Map<number, RgbColor[]>();
  for (const c of samples) {
    const key = ((c.r >> 4) << 8) | ((c.g >> 4) << 4) | (c.b >> 4);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(c);
  }

  let bestBucket: RgbColor[] = [];
  for (const list of buckets.values()) {
    if (list.length > bestBucket.length) {
      bestBucket = list;
    }
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const c of bestBucket) {
    sumR += c.r;
    sumG += c.g;
    sumB += c.b;
  }

  return {
    r: Math.round(sumR / bestBucket.length),
    g: Math.round(sumG / bestBucket.length),
    b: Math.round(sumB / bestBucket.length),
  };
}

/**
 * Stage 2: Removes matching background pixels via BFS flood fill (seeded from
 * outer edges when includeEdges !== false, plus any extraSeeds) and applies soft
 * edge feathering + background color decontamination along newly cleared borders.
 */
export function cleanBackgroundPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: CleanBackgroundOptions
): void {
  const totalPixels = width * height;
  if (totalPixels === 0) return;

  const tolerance = Math.max(0, Number(options.tolerance) || 0);
  const softness = Math.max(0, Number(options.softness) || 0);
  const bg = options.bgColor;
  const includeEdges = options.includeEdges !== false;
  const extraSeeds = options.extraSeeds ?? [];

  const removedMask = new Uint8Array(totalPixels);

  if (options.contiguous) {
    const visited = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    const tryEnqueue = (x: number, y: number, allowTransparentTraversal: boolean) => {
      if (x < 0 || x >= width || y < 0 || y >= height) return;
      const idx = y * width + x;
      if (visited[idx]) return;

      const p = idx * 4;
      const alpha = data[p + 3];
      if (alpha < 10) {
        if (allowTransparentTraversal) {
          visited[idx] = 1;
          queue[tail++] = idx;
        }
        return;
      }

      const dist = colorDistance({ r: data[p], g: data[p + 1], b: data[p + 2] }, bg);
      if (dist <= tolerance) {
        visited[idx] = 1;
        removedMask[idx] = 1;
        queue[tail++] = idx;
      }
    };

    if (includeEdges) {
      // Seed top/bottom and left/right perimeter edges (crossing transparent border gaps).
      for (let x = 0; x < width; x++) {
        tryEnqueue(x, 0, true);
        if (height > 1) tryEnqueue(x, height - 1, true);
      }
      for (let y = 1; y < height - 1; y++) {
        tryEnqueue(0, y, true);
        if (width > 1) tryEnqueue(width - 1, y, true);
      }
    }

    // Seed any user-selected points; do not traverse across previously cleared regions
    // so an inner click stays bounded to its own pocket.
    for (const seed of extraSeeds) {
      tryEnqueue(Math.round(seed.x), Math.round(seed.y), false);
    }

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx - x) / width;
      tryEnqueue(x - 1, y, includeEdges);
      tryEnqueue(x + 1, y, includeEdges);
      tryEnqueue(x, y - 1, includeEdges);
      tryEnqueue(x, y + 1, includeEdges);
    }
  } else {
    for (let idx = 0; idx < totalPixels; idx++) {
      const p = idx * 4;
      if (data[p + 3] < 10) continue;
      const dist = colorDistance({ r: data[p], g: data[p + 1], b: data[p + 2] }, bg);
      if (dist <= tolerance) {
        removedMask[idx] = 1;
      }
    }
  }

  // Clear all pixels in the removed mask.
  for (let idx = 0; idx < totalPixels; idx++) {
    if (removedMask[idx]) {
      data[idx * 4 + 3] = 0;
    }
  }

  if (softness <= 0) return;

  // Build a 2-pixel boundary band adjacent to newly removed pixels so previously
  // cleared areas and interior subject highlights are never altered.
  const edgeBand = computeBoundaryBand(removedMask, data, width, height, 2);

  for (let idx = 0; idx < totalPixels; idx++) {
    if (!edgeBand[idx]) continue;
    const p = idx * 4;
    const oldAlpha = data[p + 3];
    if (oldAlpha === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const dist = colorDistance({ r, g, b }, bg);
    if (dist >= tolerance + softness) continue;

    const t = Math.max(0, Math.min(1, (dist - tolerance) / softness));
    const newAlpha = Math.round(oldAlpha * t);
    if (newAlpha <= 0) {
      data[p + 3] = 0;
      continue;
    }

    data[p + 3] = newAlpha;
    if (t < 1 && t > 0.05) {
      // Un-blend the background color to eliminate bright/colored halos.
      data[p] = clampByte((r - (1 - t) * bg.r) / t);
      data[p + 1] = clampByte((g - (1 - t) * bg.g) / t);
      data[p + 2] = clampByte((b - (1 - t) * bg.b) / t);
    }
  }
}

function computeBoundaryBand(
  removedMask: Uint8Array,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rings: number
): Uint8Array {
  const totalPixels = width * height;
  const band = new Uint8Array(totalPixels);
  let frontier: number[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (removedMask[idx] || data[idx * 4 + 3] === 0) continue;

      if (hasRemovedNeighbor(removedMask, width, height, x, y)) {
        band[idx] = 1;
        frontier.push(idx);
      }
    }
  }

  for (let ring = 1; ring < rings && frontier.length > 0; ring++) {
    const nextFrontier: number[] = [];
    for (const idx of frontier) {
      const x = idx % width;
      const y = (idx - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (!removedMask[nIdx] && !band[nIdx] && data[nIdx * 4 + 3] > 0) {
            band[nIdx] = 1;
            nextFrontier.push(nIdx);
          }
        }
      }
    }
    frontier = nextFrontier;
  }

  return band;
}

function hasRemovedNeighbor(
  removedMask: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number
): boolean {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        if (removedMask[ny * width + nx]) return true;
      }
    }
  }
  return false;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

export class BackgroundCleanify extends BaseAction {
  override readonly description =
    'Detects and clears solid backgrounds for transparent stickers, with click-to-fill for enclosed pockets (exports PNG).';

  override settings = new Map<string, ActionSetting>([
    [
      'autoDetect',
      new ActionSetting(
        'Auto Detect Background',
        'checkbox',
        true,
        'Detects the solid background color from the outer edges of the image.'
      ),
    ],
    [
      'backgroundColor',
      new ActionSetting(
        'Background Color',
        'text',
        '#FFFFFF',
        'Color to remove. Clicking a pixel on the output picks its color and flood-fills from there.'
      ),
    ],
    [
      'tolerance',
      new ActionSetting(
        'Tolerance',
        'number',
        22,
        'How closely a pixel must match the background color to be cleared (0–100).'
      ),
    ],
    [
      'softness',
      new ActionSetting(
        'Edge Softness',
        'number',
        12,
        'Smooths anti-aliased edges and reduces color halos around the subject.'
      ),
    ],
    [
      'contiguous',
      new ActionSetting(
        'Contiguous Only',
        'checkbox',
        true,
        'Flood-fills from outer edges or clicked points. Turn off to remove matching colors everywhere.'
      ),
    ],
  ]);

  clickPasses: ClickCleanPass[] = [];
  detectedColorHex: string | null = null;

  private lastImageUrl: string | null = null;
  private workingImageData: ImageData | null = null;
  private baseBgColor: RgbColor | null = null;
  private baseNeedsRecompute = true;

  get extraSeeds(): readonly ClickCleanPass[] {
    return this.clickPasses;
  }

  markBaseDirty(): void {
    this.baseNeedsRecompute = true;
  }

  /**
   * Samples the clicked pixel from the current output buffer, updates the
   * Background Color setting to match it, and runs an incremental flood-fill
   * pass from (x, y) while keeping all previously cleared pixels removed.
   */
  async cleanFromPixel(imageUrl: string, x: number, y: number): Promise<ActionResult | null> {
    if (!this.workingImageData || this.lastImageUrl !== imageUrl) {
      await this.execute(imageUrl);
    }

    const imgData = this.workingImageData;
    if (!imgData) return null;

    const px = Math.max(0, Math.min(imgData.width - 1, Math.round(x)));
    const py = Math.max(0, Math.min(imgData.height - 1, Math.round(y)));
    const p = (py * imgData.width + px) * 4;
    if (imgData.data[p + 3] < 10) {
      return null;
    }

    const clickedColor: RgbColor = {
      r: imgData.data[p],
      g: imgData.data[p + 1],
      b: imgData.data[p + 2],
    };
    const clickedHex = rgbToHex(clickedColor);

    const autoDetectSetting = this.settings.get('autoDetect');
    if (autoDetectSetting) autoDetectSetting.value = false;
    const colorSetting = this.settings.get('backgroundColor');
    if (colorSetting) colorSetting.value = clickedHex;
    this.detectedColorHex = null;

    const pass: ClickCleanPass = {
      x: px,
      y: py,
      bgColor: clickedColor,
      tolerance: Number(this.settings.get('tolerance')?.value ?? 22),
      softness: Number(this.settings.get('softness')?.value ?? 12),
      contiguous: Boolean(this.settings.get('contiguous')?.value),
    };
    this.clickPasses.push(pass);

    cleanBackgroundPixels(imgData.data, imgData.width, imgData.height, {
      bgColor: pass.bgColor,
      tolerance: pass.tolerance,
      softness: pass.softness,
      contiguous: pass.contiguous,
      includeEdges: false,
      extraSeeds: [{ x: pass.x, y: pass.y }],
    });

    return this.encodeImageDataToPng(imgData);
  }

  undoSeed(): boolean {
    if (this.clickPasses.length === 0) return false;
    this.clickPasses.pop();
    this.syncColorToTopPass();
    return true;
  }

  clearSeeds(): void {
    this.clickPasses = [];
    this.workingImageData = null;
    this.baseNeedsRecompute = true;
    if (this.baseBgColor) {
      const colorSetting = this.settings.get('backgroundColor');
      if (colorSetting) colorSetting.value = rgbToHex(this.baseBgColor);
    }
  }

  private syncColorToTopPass(): void {
    const colorSetting = this.settings.get('backgroundColor');
    if (!colorSetting) return;
    const last = this.clickPasses[this.clickPasses.length - 1];
    if (last) {
      colorSetting.value = rgbToHex(last.bgColor);
    } else if (this.baseBgColor) {
      colorSetting.value = rgbToHex(this.baseBgColor);
    }
  }

  override async execute(imageUrl: string): Promise<ActionResult> {
    if (this.lastImageUrl !== imageUrl) {
      this.lastImageUrl = imageUrl;
      this.clickPasses = [];
      this.baseBgColor = null;
      this.workingImageData = null;
      this.baseNeedsRecompute = true;
    }

    const img = new Image();
    img.src = imageUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to load image for background removal.'));
    });

    const width = img.naturalWidth;
    const height = img.naturalHeight;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: true });
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }

    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    const autoDetect = Boolean(this.settings.get('autoDetect')?.value);
    const manualHex = String(this.settings.get('backgroundColor')?.value || '#FFFFFF');
    const tolerance = Number(this.settings.get('tolerance')?.value ?? 22);
    const softness = Number(this.settings.get('softness')?.value ?? 12);
    const contiguous = Boolean(this.settings.get('contiguous')?.value);

    if (this.baseNeedsRecompute || !this.baseBgColor) {
      if (autoDetect) {
        this.baseBgColor = detectBackgroundColor(data, width, height);
        this.detectedColorHex = this.baseBgColor ? rgbToHex(this.baseBgColor) : null;
        if (this.detectedColorHex && this.clickPasses.length === 0) {
          const bgSetting = this.settings.get('backgroundColor');
          if (bgSetting) {
            bgSetting.value = this.detectedColorHex;
          }
        }
      } else {
        this.baseBgColor = this.parseHexColor(manualHex);
        this.detectedColorHex = null;
      }
      this.baseNeedsRecompute = false;
    }

    if (this.baseBgColor) {
      cleanBackgroundPixels(data, width, height, {
        bgColor: this.baseBgColor,
        tolerance,
        softness,
        contiguous,
        includeEdges: true,
      });
    }

    // Replay all accumulated click flood-fill passes in order so earlier clears stay removed.
    for (const pass of this.clickPasses) {
      cleanBackgroundPixels(data, width, height, {
        bgColor: pass.bgColor,
        tolerance: pass.tolerance,
        softness: pass.softness,
        contiguous: pass.contiguous,
        includeEdges: false,
        extraSeeds: [{ x: pass.x, y: pass.y }],
      });
    }

    this.workingImageData = imgData;
    return this.encodeImageDataToPng(imgData, canvas);
  }

  private async encodeImageDataToPng(
    imgData: ImageData,
    existingCanvas?: HTMLCanvasElement
  ): Promise<ActionResult> {
    const canvas = existingCanvas ?? document.createElement('canvas');
    if (!existingCanvas) {
      canvas.width = imgData.width;
      canvas.height = imgData.height;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: true });
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }
    ctx.putImageData(imgData, 0, 0);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error('Failed to create PNG blob'));
      }, 'image/png');
    });

    return new ActionResult(URL.createObjectURL(blob), 'png');
  }
}
