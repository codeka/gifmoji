import GIF from "gif.js";
import { ActionResult, BaseAction } from "./base-action";
import { ActionSetting } from "./action-setting";

export interface MeltSourceAnalysis {
  width: number;
  height: number;
  isEmpty: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  objWidth: number;
  objHeight: number;
  centerX: number;
  sourcePixels: Uint8ClampedArray;
  filledRgb: Uint8ClampedArray;
  colHasOpaque: Uint8Array;
}

export interface MeltLayout {
  puddleCx: number;
  puddleRx: number;
  puddleRy: number;
  groundY: number;
}

interface MeltDripSpec {
  x: number;
  startLead: number;
  radius: number;
  phase: number;
}

interface SweatDropSpec {
  x: number;
  startY: number;
  endY: number;
  spawnT: number;
  duration: number;
  radius: number;
}

interface PuddleLobe {
  lx: number;
  ly: number;
  lrX: number;
  lrY: number;
  weight: number;
  emergeAt: number;
}

const PUDDLE_LOBES: readonly PuddleLobe[] = [
  { lx: 0.0, ly: 0.0, lrX: 0.84, lrY: 0.78, weight: 1.65, emergeAt: 0.0 },
  { lx: -0.62, ly: 0.16, lrX: 0.46, lrY: 0.48, weight: 1.48, emergeAt: 0.14 },
  { lx: 0.6, ly: -0.14, lrX: 0.44, lrY: 0.42, weight: 1.44, emergeAt: 0.2 },
  { lx: 0.26, ly: 0.36, lrX: 0.38, lrY: 0.4, weight: 1.4, emergeAt: 0.26 },
  { lx: -0.34, ly: -0.26, lrX: 0.4, lrY: 0.36, weight: 1.35, emergeAt: 0.24 },
  { lx: 0.84, ly: 0.18, lrX: 0.26, lrY: 0.27, weight: 1.3, emergeAt: 0.42 },
];

const SATELLITE_DROPLETS: readonly PuddleLobe[] = [
  { lx: -1.03, ly: 0.36, lrX: 0.1, lrY: 0.15, weight: 1.35, emergeAt: 0.48 },
  { lx: 0.99, ly: -0.32, lrX: 0.085, lrY: 0.12, weight: 1.3, emergeAt: 0.6 },
];

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Analyzes source image bounds and builds an opaque-propagated RGB buffer
 * so melting drips and the final puddle always sample authentic image colors
 * without transparent-border black contamination.
 */
export function analyzeMeltSource(
  sourcePixels: Uint8ClampedArray,
  width: number,
  height: number
): MeltSourceAnalysis {
  const totalPixels = width * height;
  const filledRgb = new Uint8ClampedArray(totalPixels * 3);
  const dist = new Int32Array(totalPixels);
  const colHasOpaque = new Uint8Array(width);

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let solidCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p4 = idx * 4;
      const alpha = sourcePixels[p4 + 3];
      if (alpha >= 32) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        colHasOpaque[x] = 1;
        if (alpha >= 128) {
          solidCount++;
        }
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      width,
      height,
      isEmpty: true,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      objWidth: 0,
      objHeight: 0,
      centerX: width * 0.5,
      sourcePixels,
      filledRgb,
      colHasOpaque,
    };
  }

  const seedAlphaThreshold = solidCount > 0 ? 128 : 32;
  const INF = 1_000_000_000;
  for (let i = 0; i < totalPixels; i++) {
    const p4 = i * 4;
    if (sourcePixels[p4 + 3] >= seedAlphaThreshold) {
      dist[i] = 0;
      const p3 = i * 3;
      filledRgb[p3] = sourcePixels[p4];
      filledRgb[p3 + 1] = sourcePixels[p4 + 1];
      filledRgb[p3 + 2] = sourcePixels[p4 + 2];
    } else {
      dist[i] = INF;
    }
  }

  const relax = (idx: number, nIdx: number, stepCost: number) => {
    const cand = dist[nIdx] + stepCost;
    if (cand < dist[idx]) {
      dist[idx] = cand;
      const p3 = idx * 3;
      const np3 = nIdx * 3;
      filledRgb[p3] = filledRgb[np3];
      filledRgb[p3 + 1] = filledRgb[np3 + 1];
      filledRgb[p3 + 2] = filledRgb[np3 + 2];
    }
  };

  // Two-pass chamfer distance propagation fills transparent regions with nearest solid color.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      if (dist[idx] === 0) continue;
      if (x > 0) relax(idx, idx - 1, 2);
      if (y > 0) {
        relax(idx, idx - width, 2);
        if (x > 0) relax(idx, idx - width - 1, 3);
        if (x < width - 1) relax(idx, idx - width + 1, 3);
      }
    }
  }

  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const idx = row + x;
      if (dist[idx] === 0) continue;
      if (x < width - 1) relax(idx, idx + 1, 2);
      if (y < height - 1) {
        relax(idx, idx + width, 2);
        if (x < width - 1) relax(idx, idx + width + 1, 3);
        if (x > 0) relax(idx, idx + width - 1, 3);
      }
    }
  }

  return {
    width,
    height,
    isEmpty: false,
    minX,
    maxX,
    minY,
    maxY,
    objWidth: maxX - minX + 1,
    objHeight: maxY - minY + 1,
    centerX: (minX + maxX) * 0.5,
    sourcePixels,
    filledRgb,
    colHasOpaque,
  };
}

/**
 * Computes puddle center, radii, and ground plane height so the puddle stays
 * comfortably inside the canvas even for full-bleed images.
 */
export function computeMeltLayout(analysis: MeltSourceAnalysis): MeltLayout {
  const { width, height, objWidth, centerX, maxY } = analysis;
  const puddleRx = Math.max(3, Math.min(width * 0.43, Math.max(3, objWidth * 0.66)));
  const puddleRy = Math.max(2, Math.min(height * 0.12, puddleRx * 0.26));
  const cxMargin = Math.min(width * 0.45, puddleRx + 2);
  const puddleCx = clamp(centerX, cxMargin, Math.max(cxMargin, width - cxMargin));
  const groundY = Math.round(
    clamp(
      Math.max(maxY, height * 0.72),
      Math.min(height - 4, analysis.minY + analysis.objHeight * 0.6),
      Math.max(4, height - puddleRy * 1.45 - 2)
    )
  );
  return { puddleCx, puddleRx, puddleRy, groundY };
}

/**
 * Evaluates the smooth metaball puddle scalar field at normalized puddle coordinates.
 * Values >= 1.0 are inside the puddle silhouette.
 */
export function evaluatePuddleField(nx: number, ny: number, puddleP: number): number {
  let field = 0;
  for (let i = 0; i < PUDDLE_LOBES.length; i++) {
    const lobe = PUDDLE_LOBES[i];
    const emerge = smoothstep(lobe.emergeAt, Math.min(1, lobe.emergeAt + 0.34), puddleP);
    if (emerge <= 0) continue;
    const dx = (nx - lobe.lx) / lobe.lrX;
    const dy = (ny - lobe.ly) / lobe.lrY;
    const d2 = dx * dx + dy * dy;
    if (d2 < 6.0) {
      field += lobe.weight * emerge * Math.exp(-d2);
    }
  }
  return field;
}

function evaluateSatelliteField(nx: number, ny: number, puddleP: number): number {
  let field = 0;
  for (let i = 0; i < SATELLITE_DROPLETS.length; i++) {
    const drop = SATELLITE_DROPLETS[i];
    const emerge = smoothstep(drop.emergeAt, Math.min(1, drop.emergeAt + 0.24), puddleP);
    if (emerge <= 0) continue;
    const dx = (nx - drop.lx) / drop.lrX;
    const dy = (ny - drop.ly) / drop.lrY;
    const d2 = dx * dx + dy * dy;
    if (d2 < 5.0) {
      field += drop.weight * emerge * Math.exp(-d2);
    }
  }
  return field;
}

function sampleFilledRgbBilinear(
  analysis: MeltSourceAnalysis,
  sx: number,
  sy: number
): [number, number, number] {
  const { width, height, filledRgb } = analysis;
  const cx = clamp(sx, 0, width - 1);
  const cy = clamp(sy, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const i00 = (y0 * width + x0) * 3;
  const i10 = (y0 * width + x1) * 3;
  const i01 = (y1 * width + x0) * 3;
  const i11 = (y1 * width + x1) * 3;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  return [
    filledRgb[i00] * w00 + filledRgb[i10] * w10 + filledRgb[i01] * w01 + filledRgb[i11] * w11,
    filledRgb[i00 + 1] * w00 + filledRgb[i10 + 1] * w10 + filledRgb[i01 + 1] * w01 + filledRgb[i11 + 1] * w11,
    filledRgb[i00 + 2] * w00 + filledRgb[i10 + 2] * w10 + filledRgb[i01 + 2] * w01 + filledRgb[i11 + 2] * w11,
  ];
}

function sampleSourceAlphaBilinear(analysis: MeltSourceAnalysis, sx: number, sy: number): number {
  const { width, height, sourcePixels } = analysis;
  if (sx < 0 || sx > width - 1 || sy < 0 || sy > height - 1) {
    return 0;
  }
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = sx - x0;
  const fy = sy - y0;

  const a00 = sourcePixels[(y0 * width + x0) * 4 + 3];
  const a10 = sourcePixels[(y0 * width + x1) * 4 + 3];
  const a01 = sourcePixels[(y1 * width + x0) * 4 + 3];
  const a11 = sourcePixels[(y1 * width + x1) * 4 + 3];

  return (
    a00 * (1 - fx) * (1 - fy) +
    a10 * fx * (1 - fy) +
    a01 * (1 - fx) * fy +
    a11 * fx * fy
  );
}

function sampleSwirledPuddleColor(
  analysis: MeltSourceAnalysis,
  nx: number,
  ny: number
): [number, number, number] {
  const r = Math.hypot(nx, ny * 1.15);
  const swirlAngle =
    0.42 * Math.sin(nx * 2.8 + ny * 2.2) + 0.28 * Math.cos(r * 3.8 - nx * 1.5);
  const wu = nx + 0.18 * Math.sin(ny * 4.5 + nx * 2.1);
  const wv = ny * 1.35 + 0.2 * Math.cos(nx * 3.6 - ny * 2.5) + 0.15 * swirlAngle;

  const u = clamp(0.5 + wu * 0.45, 0.03, 0.97);
  const v = clamp(
    0.18 + 0.54 * clamp(r, 0, 1) + 0.22 * Math.sin(wv * 2.3 + wu * 1.5),
    0.03,
    0.97
  );

  const sx = analysis.minX + u * Math.max(0, analysis.objWidth - 1);
  const sy = analysis.minY + v * Math.max(0, analysis.objHeight - 1);

  // Average two slightly offset samples so liquid color bands blend smoothly.
  const [r1, g1, b1] = sampleFilledRgbBilinear(analysis, sx, sy);
  const [r2, g2, b2] = sampleFilledRgbBilinear(
    analysis,
    sx + analysis.objWidth * 0.025,
    sy - analysis.objHeight * 0.02
  );
  return [(r1 + r2) * 0.5, (g1 + g2) * 0.5, (b1 + b2) * 0.5];
}

function setPixel(
  out: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number
): void {
  if (x < 0 || x >= width || y < 0 || y >= height) return;
  const idx = (y * width + x) * 4;
  out[idx] = clamp(Math.round(r), 0, 255);
  out[idx + 1] = clamp(Math.round(g), 0, 255);
  out[idx + 2] = clamp(Math.round(b), 0, 255);
  out[idx + 3] = 255;
}

function buildDripSpecs(analysis: MeltSourceAnalysis): MeltDripSpec[] {
  const count = clamp(Math.round(analysis.objWidth / 16), 6, 10);
  const specs: MeltDripSpec[] = [];
  for (let i = 0; i < count; i++) {
    const frac = 0.09 + (i / Math.max(1, count - 1)) * 0.82;
    const jitter = Math.sin(i * 7.3 + 1.1) * 0.032;
    const rawX = Math.round(analysis.minX + clamp(frac + jitter, 0.06, 0.94) * (analysis.objWidth - 1));
    // Ensure drip anchors near a column that actually has opaque content.
    let bestX = rawX;
    if (!analysis.colHasOpaque[bestX]) {
      for (let d = 1; d < analysis.objWidth; d++) {
        if (bestX - d >= analysis.minX && analysis.colHasOpaque[bestX - d]) {
          bestX = bestX - d;
          break;
        }
        if (bestX + d <= analysis.maxX && analysis.colHasOpaque[bestX + d]) {
          bestX = bestX + d;
          break;
        }
      }
    }
    specs.push({
      x: bestX,
      startLead: 0.04 + ((i * 0.618) % 0.22),
      radius: Math.max(2.0, analysis.objWidth * (0.025 + (i % 3) * 0.009)),
      phase: i * 1.7,
    });
  }
  return specs;
}

function buildSweatDropSpecs(
  analysis: MeltSourceAnalysis,
  layout: MeltLayout,
  sweatCount: number
): SweatDropSpec[] {
  const sideOffsets = [-0.39, 0.37, -0.23, 0.44, -0.45, 0.21, -0.31, 0.29];
  const specs: SweatDropSpec[] = [];
  if (sweatCount <= 0) return specs;

  const baseRadius = clamp(analysis.objWidth * 0.046, 2.5, Math.max(3, analysis.width * 0.05));
  for (let i = 0; i < sweatCount; i++) {
    const offset = sideOffsets[i % sideOffsets.length] + Math.sin(i * 4.1) * 0.04;
    const x = clamp(
      Math.round(analysis.centerX + offset * analysis.objWidth),
      Math.max(3, Math.round(baseRadius + 2)),
      Math.min(analysis.width - 4, Math.round(analysis.width - baseRadius - 2))
    );
    const startFrac = 0.14 + ((i * 0.37) % 0.3);
    const startY = analysis.minY + analysis.objHeight * startFrac;
    const endY = layout.groundY + (i % 2 === 0 ? 0.15 : -0.05) * layout.puddleRy;
    const spawnT = 0.03 + (i / Math.max(1, sweatCount)) * 0.56;
    const duration = 0.29 + (i % 3) * 0.03;
    specs.push({
      x,
      startY,
      endY: Math.min(analysis.height - 3, endY),
      spawnT,
      duration: Math.min(duration, Math.max(0.18, 0.94 - spawnT)),
      radius: baseRadius * (0.85 + (i % 3) * 0.14),
    });
  }
  return specs;
}

function renderPuddleLayer(
  out: Uint8ClampedArray,
  analysis: MeltSourceAnalysis,
  layout: MeltLayout,
  puddleP: number,
  bodyMelt: number
): void {
  if (puddleP <= 0.005) return;

  const { width, height } = analysis;
  const { puddleCx, puddleRx, puddleRy, groundY } = layout;

  const scale = 0.24 + 0.76 * puddleP;
  const currRx = Math.max(4, puddleRx * scale);
  const currRy = Math.max(3, puddleRy * (0.28 + 0.72 * puddleP));

  const xMin = Math.max(0, Math.floor(puddleCx - currRx * 1.25));
  const xMax = Math.min(width - 1, Math.ceil(puddleCx + currRx * 1.25));
  const yMin = Math.max(0, Math.floor(groundY - currRy * 0.95));
  const yMax = Math.min(height - 1, Math.ceil(groundY + currRy * 1.05));

  const shadowRx = Math.max(4, analysis.objWidth * 0.42 * (1 - bodyMelt * 0.65));
  const shadowStrength = (1 - smoothstep(0.75, 0.96, bodyMelt)) * 0.16;

  for (let y = yMin; y <= yMax; y++) {
    const ny = (y - groundY) / currRy;
    for (let x = xMin; x <= xMax; x++) {
      const nx = (x - puddleCx) / currRx;
      const mainField = evaluatePuddleField(nx, ny, puddleP);
      const satField = mainField >= 1.0 ? 0 : evaluateSatelliteField(nx, ny, puddleP);
      const field = Math.max(mainField, satField);

      if (field < 1.0) continue;

      let [r, g, b] = sampleSwirledPuddleColor(analysis, nx, ny);

      // Liquid meniscus / rim depth along the outer contour (stronger at front-bottom edge).
      if (field < 1.32) {
        const edgeT = (field - 1.0) / 0.32;
        const frontBias = ny > -0.1 ? 0.8 : 0.92;
        const rimShade = lerp(frontBias, 1.0, edgeT);
        r *= rimShade;
        g *= rimShade;
        b *= rimShade;
      }

      // Soft contact shadow while the solid body is still melting on top of the puddle.
      if (shadowStrength > 0.005) {
        const sdx = (x - analysis.centerX) / shadowRx;
        const sdy = (y - groundY) / (currRy * 0.55);
        const sd2 = sdx * sdx + sdy * sdy;
        if (sd2 < 1.2) {
          const shadow = 1 - shadowStrength * Math.exp(-sd2 * 1.8);
          r *= shadow;
          g *= shadow;
          b *= shadow;
        }
      }

      // Glossy specular highlights strictly inside the puddle rim.
      if (mainField >= 1.24) {
        let highlight = 0;

        if (nx >= -0.46 && nx <= -0.02) {
          const hy1 = -0.18 + 0.14 * Math.pow(nx + 0.24, 2);
          const dist1 = Math.abs(ny - hy1);
          if (dist1 < 0.075) {
            const cap = 1 - Math.pow((nx + 0.24) / 0.22, 4);
            highlight = Math.max(highlight, 0.48 * (1 - dist1 / 0.075) * clamp(cap, 0, 1));
          }
        }

        if (nx >= 0.16 && nx <= 0.46) {
          const hy2 = 0.22 + 0.16 * Math.pow(nx - 0.31, 2);
          const dist2 = Math.abs(ny - hy2);
          if (dist2 < 0.06) {
            const cap = 1 - Math.pow((nx - 0.31) / 0.15, 4);
            highlight = Math.max(highlight, 0.4 * (1 - dist2 / 0.06) * clamp(cap, 0, 1));
          }
        }

        const glintDist = Math.hypot(nx + 0.62, ny - 0.1);
        if (glintDist < 0.075) {
          highlight = Math.max(highlight, 0.42 * (1 - glintDist / 0.075));
        }

        if (highlight > 0) {
          r = lerp(r, 255, highlight);
          g = lerp(g, 255, highlight);
          b = lerp(b, 255, highlight);
        }
      }

      setPixel(out, width, height, x, y, r, g, b);
    }
  }
}

function renderMeltingBodyLayer(
  out: Uint8ClampedArray,
  analysis: MeltSourceAnalysis,
  layout: MeltLayout,
  bodyMelt: number
): { topEdgeY: Float32Array; colMelt: Float32Array } {
  const { width, height, minX, maxX, minY, maxY, objWidth, centerX } = analysis;
  const { groundY, puddleRy } = layout;

  const topEdgeY = new Float32Array(width);
  const colMelt = new Float32Array(width);

  if (bodyMelt >= 1.0) {
    topEdgeY.fill(groundY);
    colMelt.fill(1.0);
    return { topEdgeY, colMelt };
  }

  const waveEnv = Math.sin(Math.PI * Math.pow(bodyMelt, 0.85));
  const bottomY = lerp(maxY, groundY + puddleRy * 0.14, Math.min(1, bodyMelt * 1.22));
  const xMin = Math.max(0, Math.floor(minX - objWidth * 0.26));
  const xMax = Math.min(width - 1, Math.ceil(maxX + objWidth * 0.26));

  for (let x = 0; x < width; x++) {
    const u = (x - minX) / Math.max(1, objWidth - 1);
    const wave =
      0.065 * Math.sin(u * Math.PI * 3.2 + 0.4 + bodyMelt * 1.6) +
      0.042 * Math.sin(u * Math.PI * 7.5 - 1.1 - bodyMelt * 2.4) +
      0.018 * Math.cos(u * Math.PI * 13.0 + bodyMelt * 3.2);
    const localM = clamp(bodyMelt + wave * waveEnv, 0, 1);
    colMelt[x] = localM;
    topEdgeY[x] = lerp(minY, groundY, Math.pow(localM, 0.78));
  }

  for (let x = xMin; x <= xMax; x++) {
    const topY = topEdgeY[x];
    if (topY >= bottomY) continue;

    const u = (x - minX) / Math.max(1, objWidth - 1);
    const localM = colMelt[x];
    const srcTop = lerp(minY, maxY, Math.pow(localM, 1.35));
    const span = Math.max(1, bottomY - topY);

    const yStart = Math.max(0, Math.floor(topY));
    const yEnd = Math.min(height - 1, Math.ceil(bottomY));

    for (let y = yStart; y <= yEnd; y++) {
      const localV = clamp((y - topY) / span, 0, 1);
      const stretchedV = Math.pow(localV, 0.82);
      const sy = lerp(srcTop, maxY, stretchedV);

      const flare = 1 + 0.34 * bodyMelt * localV * localV;
      const wobbleX =
        Math.sin(y * 0.11 + bodyMelt * 5.5 + u * 4.0) *
        objWidth *
        0.014 *
        Math.sin(Math.PI * bodyMelt) *
        (1 - localV * 0.5);
      const sx = centerX + (x - centerX - wobbleX) / flare;

      const alpha = sampleSourceAlphaBilinear(analysis, sx, sy);
      if (alpha < 72) continue;

      let [r, g, b] = sampleFilledRgbBilinear(analysis, sx, sy);

      // Subtle glossy highlight along the melting top rim.
      const rimDist = y - topY;
      if (bodyMelt > 0.03 && rimDist >= 0 && rimDist < 2.6) {
        const gloss = 0.16 * (1 - rimDist / 2.6);
        r = lerp(r, 255, gloss);
        g = lerp(g, 255, gloss);
        b = lerp(b, 255, gloss);
      }

      setPixel(out, width, height, x, y, r, g, b);
    }
  }

  return { topEdgeY, colMelt };
}

function renderMeltDripsLayer(
  out: Uint8ClampedArray,
  analysis: MeltSourceAnalysis,
  layout: MeltLayout,
  drips: readonly MeltDripSpec[],
  topEdgeY: Float32Array,
  colMelt: Float32Array,
  bodyMelt: number
): void {
  if (bodyMelt <= 0.03 || bodyMelt >= 0.99) return;

  const { width, height, minY, maxY } = analysis;
  const { groundY, puddleRy } = layout;

  for (let i = 0; i < drips.length; i++) {
    const drip = drips[i];
    const cx = clamp(Math.round(drip.x), 0, width - 1);
    const localM = colMelt[cx];
    if (localM <= drip.startLead) continue;

    const topY = topEdgeY[cx];
    if (topY >= groundY - 2) continue;

    const dripLead = clamp((localM - drip.startLead) / Math.max(0.05, 1 - drip.startLead), 0, 1);
    const tipY = lerp(topY + 2, groundY + puddleRy * 0.12, Math.pow(dripLead, 0.78));
    if (tipY - topY < 3) continue;

    const sampleY = clamp(lerp(minY, maxY, localM * 0.92), minY, maxY);
    const [baseR, baseG, baseB] = sampleFilledRgbBilinear(analysis, drip.x, sampleY);

    const bulbCenterY = tipY - drip.radius;
    const yStart = Math.max(0, Math.floor(topY - 1));
    const yEnd = Math.min(height - 1, Math.ceil(tipY));
    const totalLen = Math.max(1, tipY - topY);

    for (let y = yStart; y <= yEnd; y++) {
      let halfW: number;
      if (y >= bulbCenterY && drip.radius > 0) {
        const dy = (y - bulbCenterY) / drip.radius;
        halfW = drip.radius * Math.sqrt(Math.max(0, 1 - dy * dy));
      } else {
        const s = clamp((y - topY) / Math.max(1, bulbCenterY - topY), 0, 1);
        const neck = 0.66 + 0.34 * Math.cos(s * Math.PI);
        const flareTop = s < 0.25 ? 1 + (0.25 - s) * 1.4 : 1;
        halfW = drip.radius * Math.max(neck, s * 0.95) * flareTop;
      }
      if (halfW < 0.5) continue;

      const xBend = Math.sin((y - topY) / totalLen * Math.PI + drip.phase) * drip.radius * 0.14;
      const dxCenter = drip.x + xBend;
      const xStart = Math.max(0, Math.ceil(dxCenter - halfW));
      const xEnd = Math.min(width - 1, Math.floor(dxCenter + halfW));

      for (let x = xStart; x <= xEnd; x++) {
        const nx = (x - dxCenter) / Math.max(0.5, halfW);
        let r = baseR;
        let g = baseG;
        let b = baseB;

        // Subtle cylindrical shading + edge definition so drips read clearly over the body.
        if (nx > 0.55 || y > tipY - 1.5) {
          r *= 0.84;
          g *= 0.84;
          b *= 0.84;
        } else if (nx > -0.58 && nx < -0.15 && y > topY + totalLen * 0.25 && y < tipY - drip.radius * 0.45) {
          r = lerp(r, 255, 0.28);
          g = lerp(g, 255, 0.28);
          b = lerp(b, 255, 0.28);
        }

        setPixel(out, width, height, x, y, r, g, b);
      }
    }
  }
}

function renderTeardrop(
  out: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  bulbCenterY: number,
  radiusX: number,
  radiusY: number
): void {
  // Teardrop spans vertically from tip (bulbCenterY - 1.65*radiusY) to bottom (bulbCenterY + radiusY).
  const topY = bulbCenterY - 1.65 * radiusY;
  const bottomY = bulbCenterY + radiusY;
  const totalH = Math.max(2, bottomY - topY);
  const border = Math.max(1.0, radiusX * 0.22);

  const yStart = Math.max(0, Math.ceil(topY));
  const yEnd = Math.min(height - 1, Math.floor(bottomY));

  for (let y = yStart; y <= yEnd; y++) {
    const v = clamp((y - topY) / totalH, 0, 1);
    const halfW = radiusX * 2.75 * Math.pow(v, 1.15) * Math.sqrt(Math.max(0, 1 - v));
    if (halfW < 0.45) continue;

    const xStart = Math.max(0, Math.ceil(cx - halfW));
    const xEnd = Math.min(width - 1, Math.floor(cx + halfW));

    for (let x = xStart; x <= xEnd; x++) {
      const dx = x - cx;
      const distFromEdge = halfW - Math.abs(dx);
      const bottomEdgeDist = bottomY - y;
      const isRim = distFromEdge < border || (v > 0.82 && bottomEdgeDist < border * 0.9);

      if (isRim) {
        // Crisp sky-blue outline so sweat drops stand out on any background or image color.
        setPixel(out, width, height, x, y, 54, 162, 218);
        continue;
      }

      const nx = dx / Math.max(0.5, halfW);
      const grad = clamp(0.55 * v - 0.25 * nx, 0, 1);
      let r = lerp(146, 224, grad);
      let g = lerp(228, 250, grad);
      let b = lerp(255, 255, grad);

      // Specular highlight dot on the upper-left plump belly.
      const specDist = Math.hypot((dx + radiusX * 0.38) / Math.max(0.8, radiusX * 0.28), (v - 0.65) / 0.12);
      if (specDist < 1.0) {
        const s = 1 - specDist;
        r = lerp(r, 255, s);
        g = lerp(g, 255, s);
        b = lerp(b, 255, s);
      }

      setPixel(out, width, height, x, y, r, g, b);
    }
  }
}

function renderSweatDropsLayer(
  out: Uint8ClampedArray,
  analysis: MeltSourceAnalysis,
  drops: readonly SweatDropSpec[],
  t: number
): void {
  const { width, height } = analysis;

  for (let i = 0; i < drops.length; i++) {
    const drop = drops[i];
    const u = (t - drop.spawnT) / drop.duration;
    if (u < 0 || u > 1) continue;

    if (u < 0.2) {
      // Beading up before detaching.
      const bead = smoothstep(0, 0.2, u);
      const scale = 0.38 + 0.62 * bead;
      renderTeardrop(
        out,
        width,
        height,
        drop.x,
        drop.startY,
        drop.radius * scale,
        drop.radius * scale
      );
    } else if (u < 0.85) {
      // Falling under gravity with subtle vertical elongation.
      const fall = (u - 0.2) / 0.65;
      const y = lerp(drop.startY, drop.endY, fall * fall);
      const stretchY = 1 + 0.32 * fall;
      const squashX = 1 / Math.sqrt(stretchY);
      renderTeardrop(
        out,
        width,
        height,
        drop.x,
        y,
        drop.radius * squashX,
        drop.radius * stretchY
      );
    } else {
      // Tiny splash droplets arcing outward on impact.
      const splash = (u - 0.85) / 0.15;
      const arcUp = 4 * drop.radius * 1.15 * splash * (1 - splash);
      const spreadX = drop.radius * (0.9 + 1.8 * splash);
      const splashR = Math.max(1.2, drop.radius * 0.36 * (1 - 0.55 * splash));

      for (const dir of [-1, 1]) {
        const sx = Math.round(drop.x + dir * spreadX);
        const sy = Math.round(drop.endY - arcUp);
        const rCeil = Math.ceil(splashR);
        for (let py = sy - rCeil; py <= sy + rCeil; py++) {
          for (let px = sx - rCeil; px <= sx + rCeil; px++) {
            const d = Math.hypot(px - sx, py - sy);
            if (d <= splashR) {
              if (d > splashR - 0.9 && splashR > 1.6) {
                setPixel(out, width, height, px, py, 64, 174, 226);
              } else {
                setPixel(out, width, height, px, py, 210, 246, 255);
              }
            }
          }
        }
      }
    }
  }
}

/**
 * Renders a single frame of the Meltify animation into a fresh RGBA buffer.
 */
export function renderMeltFrame(
  analysis: MeltSourceAnalysis,
  layout: MeltLayout,
  t: number,
  sweatCount: number = 6
): Uint8ClampedArray {
  const { width, height } = analysis;
  const out = new Uint8ClampedArray(width * height * 4);
  if (analysis.isEmpty) {
    return out;
  }

  const clampedT = clamp(t, 0, 1);
  if (clampedT === 0) {
    for (let i = 0; i < out.length; i += 4) {
      if (analysis.sourcePixels[i + 3] >= 64) {
        out[i] = analysis.sourcePixels[i];
        out[i + 1] = analysis.sourcePixels[i + 1];
        out[i + 2] = analysis.sourcePixels[i + 2];
        out[i + 3] = 255;
      }
    }
    return out;
  }

  const bodyMelt = smoothstep(0, 0.88, clampedT);
  const rawPuddle = clamp((clampedT - 0.04) / 0.9, 0, 1);
  const puddleP = 1 - Math.pow(1 - rawPuddle, 2.2);

  renderPuddleLayer(out, analysis, layout, puddleP, bodyMelt);
  const { topEdgeY, colMelt } = renderMeltingBodyLayer(out, analysis, layout, bodyMelt);

  const drips = buildDripSpecs(analysis);
  renderMeltDripsLayer(out, analysis, layout, drips, topEdgeY, colMelt, bodyMelt);

  const sweatDrops = buildSweatDropSpecs(analysis, layout, sweatCount);
  renderSweatDropsLayer(out, analysis, sweatDrops, clampedT);

  return out;
}

export class Meltify extends BaseAction {
  override readonly description =
    'Melts your image from top to bottom with falling sweat drops into an organic puddle of its original colors.';

  override settings = new Map<string, ActionSetting>([
    ["numFrames", new ActionSetting('Number of Frames', 'number', 18, 'Number of frames for the melting animation before the puddle hold.')],
    ["frameDelay", new ActionSetting('Frame Delay', 'number', 55, 'Delay between frames in milliseconds.')],
    ["holdFrames", new ActionSetting('Hold Frames', 'number', 6, 'Number of frames to pause on the finished puddle before looping.')],
    ["sweatDrops", new ActionSetting('Sweat Drops', 'number', 6, 'Number of falling sweat drops during the melt.')],
  ]);

  override execute(imageUrl: string): Promise<ActionResult> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const width = img.naturalWidth;
          const height = img.naturalHeight;
          if (!width || !height) {
            reject(new Error('Image has invalid dimensions.'));
            return;
          }

          const numFrames = Math.max(2, Math.floor(Number(this.settings.get("numFrames")!.value) || 18));
          const frameDelay = Math.max(10, Math.floor(Number(this.settings.get("frameDelay")!.value) || 55));
          const holdFrames = Math.max(0, Math.min(40, Math.floor(Number(this.settings.get("holdFrames")!.value) || 0)));
          const sweatDrops = Math.max(0, Math.min(20, Math.floor(Number(this.settings.get("sweatDrops")!.value) || 0)));

          const sourceCanvas = document.createElement('canvas');
          sourceCanvas.width = width;
          sourceCanvas.height = height;
          const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true })!;
          sourceCtx.drawImage(img, 0, 0);
          const sourcePixels = sourceCtx.getImageData(0, 0, width, height).data;

          const analysis = analyzeMeltSource(sourcePixels, width, height);
          const layout = computeMeltLayout(analysis);

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: true })!;
          const frameImageData = ctx.createImageData(width, height);

          const gif = new GIF({
            workers: 2,
            quality: 10,
            width,
            height,
            workerScript: '/gif.worker.js',
            transparent: '0xFF00FF', // Use magenta for transparency
          });

          const totalFrames = numFrames + holdFrames;
          for (let frame = 0; frame < totalFrames; frame++) {
            const t = frame < numFrames ? frame / Math.max(1, numFrames - 1) : 1.0;
            const framePixels = renderMeltFrame(analysis, layout, t, sweatDrops);
            frameImageData.data.set(framePixels);
            ctx.putImageData(frameImageData, 0, 0);

            this.fixTransparency(ctx, width, height);
            gif.addFrame(ctx, { copy: true, delay: frameDelay, dispose: 2 });
          }

          gif.on('finished', (blob: Blob) => {
            resolve(new ActionResult(URL.createObjectURL(blob)));
          });
          gif.render();
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to generate meltify animation.'));
        }
      };
      img.onerror = () => reject(new Error('Failed to load image for Meltify.'));
      img.src = imageUrl;
    });
  }
}
