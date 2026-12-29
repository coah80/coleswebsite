import type { Shape } from './types';

function fallbackNameShapes(width: number, height: number): Shape[] {
  const xHeight = height * 0.56;
  const baseline = height * 0.34;
  const capTop = -height * 0.36;
  const xTop = baseline - xHeight;
  const r = Math.max(4, Math.min(9, height * 0.06));
  const box = (x0: number, y0: number, x1: number, y1: number): Shape => ({
    kind: 'box',
    cx: (x0 + x1) * 0.5,
    cy: (y0 + y1) * 0.5,
    hx: Math.max(2, (x1 - x0) * 0.5 - r),
    hy: Math.max(2, (y1 - y0) * 0.5 - r),
    radius: r,
  });
  const dotR = Math.max(7, height * 0.095);
  return [
    box(-width * 0.48, xTop, width * 0.14, baseline),
    box(width * 0.14, capTop, width * 0.24, baseline),
    box(width * 0.22, xTop, width * 0.36, baseline),
    {
      kind: 'circle',
      cx: width * 0.44,
      cy: baseline - dotR,
      radius: dotR,
    },
  ];
}

export function buildNameShapes(element: HTMLElement, width: number, height: number): Shape[] {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fallbackNameShapes(width, height);

  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  canvas.width = w;
  canvas.height = h;

  const style = getComputedStyle(element);
  ctx.clearRect(0, 0, w, h);
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const metrics = ctx.measureText('coah.');
  const fontAscent = metrics.fontBoundingBoxAscent || parseFloat(style.fontSize) * 0.78;
  const fontDescent = metrics.fontBoundingBoxDescent || parseFloat(style.fontSize) * 0.22;
  const baselineY = (h - (fontAscent + fontDescent)) * 0.5 + fontAscent;
  const startX = (w - metrics.width) * 0.5;
  ctx.fillText('coah.', startX, baselineY);

  const pixels = ctx.getImageData(0, 0, w, h).data;
  const colMinY = new Int32Array(w).fill(h);
  const colMaxY = new Int32Array(w).fill(-1);

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      if (pixels[(y * w + x) * 4 + 3] > 64) {
        if (y < colMinY[x]) colMinY[x] = y;
        if (y > colMaxY[x]) colMaxY[x] = y;
      }
    }
  }

  const runs: { x0: number; x1: number; y0: number; y1: number }[] = [];
  let inRun = false;
  let x0 = 0;
  let y0 = h;
  let y1 = -1;

  for (let x = 0; x <= w; x++) {
    const active = x < w && colMaxY[x] >= 0;
    if (active) {
      if (!inRun) {
        inRun = true;
        x0 = x;
        y0 = colMinY[x];
        y1 = colMaxY[x];
      } else {
        if (colMinY[x] < y0) y0 = colMinY[x];
        if (colMaxY[x] > y1) y1 = colMaxY[x];
      }
    } else if (inRun) {
      runs.push({ x0, x1: x - 1, y0, y1 });
      inRun = false;
    }
  }

  if (runs.length < 2) return fallbackNameShapes(width, height);

  const shapes: Shape[] = [];
  const halfW = w * 0.5;
  const halfH = h * 0.5;

  const pushBox = (left: number, top: number, right: number, bottom: number) => {
    const bw = right - left + 1;
    const bh = bottom - top + 1;
    const radius = Math.max(2, Math.min(7, bw * 0.22, bh * 0.22));
    shapes.push({
      kind: 'box',
      cx: (left + right + 1) * 0.5 - halfW,
      cy: (top + bottom + 1) * 0.5 - halfH,
      hx: Math.max(1, bw * 0.5 - radius),
      hy: Math.max(1, bh * 0.5 - radius),
      radius,
    });
  };

  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const bw = run.x1 - run.x0 + 1;
    const bh = run.y1 - run.y0 + 1;
    const isDot = i === runs.length - 1 && bh < h * 0.35 && bw < h * 0.35;

    if (isDot) {
      shapes.push({
        kind: 'circle',
        cx: (run.x0 + run.x1 + 1) * 0.5 - halfW,
        cy: (run.y0 + run.y1 + 1) * 0.5 - halfH,
        radius: Math.max(4, Math.min(bw, bh) * 0.5),
      });
      continue;
    }

    const isTall = bh > h * 0.55;
    if (isTall && bw > 10) {
      const splitThreshold = run.y0 + bh * 0.25;
      let stemEnd = run.x0;
      for (let x = run.x0; x <= run.x1; x++) {
        if (colMinY[x] <= splitThreshold) stemEnd = x;
        else break;
      }
      if (stemEnd > run.x0 + 2 && stemEnd < run.x1 - 4) {
        let archMinY = h;
        for (let x = stemEnd + 1; x <= run.x1; x++) {
          if (colMinY[x] < archMinY) archMinY = colMinY[x];
        }
        pushBox(run.x0, run.y0, stemEnd, run.y1);
        if (archMinY < run.y1) {
          pushBox(stemEnd + 1, archMinY, run.x1, run.y1);
        }
        continue;
      }
    }

    pushBox(run.x0, run.y0, run.x1, run.y1);
  }

  return shapes.length ? shapes : fallbackNameShapes(width, height);
}
