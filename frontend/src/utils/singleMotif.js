// Single motif vs continuous pattern, shared by the flat template and CAD sketch.
// A single motif is trimmed to its own bounds and its outer ground made
// transparent, so repeats meet without the photo's margin or a visible box.
// Pixels of the motif itself are never redrawn or replaced.
const RING = 0.06;

// Pure pixel analysis (RGBA). Returns null for a continuous pattern.
export function analyseMotif(data, w, h, force = false) {
  const N = w * h;
  const m = Math.max(1, Math.round(Math.min(w, h) * RING));
  const inRing = (i) => {
    const x = i % w, y = (i / w) | 0;
    return x < m || y < m || x >= w - m || y >= h - m;
  };
  const ch = [[], [], []];
  let ringN = 0;
  for (let i = 0; i < N; i++) {
    if (!inRing(i)) continue;
    ringN++;
    if (data[i * 4 + 3] >= 128) for (let c = 0; c < 3; c++) ch[c].push(data[i * 4 + c]);
  }
  const cutout = ch[0].length < ringN * 0.5;        // transparent background
  const ground = cutout ? null : ch.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
  const dist = (i) => {
    if (data[i * 4 + 3] < 128) return 0;
    if (cutout) return 255;
    return Math.hypot(data[i * 4] - ground[0], data[i * 4 + 1] - ground[1], data[i * 4 + 2] - ground[2]);
  };
  const ringD = [];
  for (let i = 0; i < N; i++) if (inRing(i)) ringD.push(dist(i));
  ringD.sort((a, b) => a - b);
  const spread = cutout ? 0 : ringD[Math.floor(ringD.length * 0.9)];
  if (!force && spread > 45) return null;
  const T = Math.min(90, Math.max(30, spread * 1.5 + 10));

  // Ground = background-coloured pixels reachable from the image edge, so
  // ground-coloured details enclosed by the motif stay part of it
  const bg = new Uint8Array(N);
  const stack = [];
  const push = (i) => { if (!bg[i] && dist(i) <= T) { bg[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < N - w) push(i + w);
  }

  // Connected pieces of what is left; specks are ignored for the bounds
  const seen = new Uint8Array(N);
  const pieces = [];
  let fg = 0, edge = 0;
  for (let s = 0; s < N; s++) {
    if (bg[s]) continue;
    fg++;
    if (inRing(s)) edge++;
    if (seen[s]) continue;
    const p = { n: 0, x0: w, y0: h, x1: 0, y1: 0 };
    const q = [s];
    seen[s] = 1;
    while (q.length) {
      const i = q.pop(), x = i % w, y = (i / w) | 0;
      p.n++;
      p.x0 = Math.min(p.x0, x); p.x1 = Math.max(p.x1, x);
      p.y0 = Math.min(p.y0, y); p.y1 = Math.max(p.y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, j = Y * w + X;
        if (X >= 0 && Y >= 0 && X < w && Y < h && !bg[j] && !seen[j]) { seen[j] = 1; q.push(j); }
      }
    }
    pieces.push(p);
  }
  if (!pieces.length) return null;
  const big = Math.max(...pieces.map((p) => p.n));
  if (!force) {
    const cover = fg / N;
    if (cover < 0.01 || cover > 0.85 || edge / ringN > 0.1) return null;
    if (big / fg < 0.35) return null;               // many similar shapes: all-over pattern
  }
  const keep = pieces.filter((p) => p.n >= big * 0.02);
  return {
    x0: Math.min(...keep.map((p) => p.x0)), y0: Math.min(...keep.map((p) => p.y0)),
    x1: Math.max(...keep.map((p) => p.x1)) + 1, y1: Math.max(...keep.map((p) => p.y1)) + 1,
    ground, bg, T, dist,
  };
}

const cache = new WeakMap();

/** The image to tile for a slot: { src, width, height, single, ground } or null. */
export function prepareMotif(slot) {
  const img = slot?.el;
  if (!img?.width) return null;
  const mode = slot.motifMode || 'auto';
  let byMode = cache.get(img);
  if (!byMode) { byMode = {}; cache.set(img, byMode); }
  if (byMode[mode]) return byMode[mode];

  let out = { src: img, width: img.width, height: img.height, single: false, ground: null };
  if (mode !== 'continuous') {
    try {
      const k = Math.min(1, 800 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const px = ctx.getImageData(0, 0, c.width, c.height);
      const a = analyseMotif(px.data, c.width, c.height, mode === 'single');
      if (a) {
        // Measure first: dist() reads the pixels whose alpha is edited here
        for (let i = 0; i < a.bg.length; i++) {
          if (!a.bg[i] || !a.ground) continue;
          const t = Math.max(0, Math.min(1, (a.dist(i) / a.T - 0.5) * 2));
          px.data[i * 4 + 3] = Math.round(px.data[i * 4 + 3] * t);
        }
        ctx.putImageData(px, 0, 0);
        const t = document.createElement('canvas');
        t.width = a.x1 - a.x0; t.height = a.y1 - a.y0;
        t.getContext('2d').drawImage(c, -a.x0, -a.y0);
        out = {
          src: t, width: t.width, height: t.height, single: true,
          ground: a.ground && `#${a.ground.map((v) => v.toString(16).padStart(2, '0')).join('')}`,
        };
      }
    } catch { /* unreadable (cross-origin) image: tile it as uploaded */ }
  }
  byMode[mode] = out;
  return out;
}
