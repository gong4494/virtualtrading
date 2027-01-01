// 世界数据：地形高度、碰撞体（SDF）、关卡摆放。这里不涉及渲染，改地图主要改这个文件。
export const SIZE = 512, CELL = 2, N = SIZE / CELL, HALF = SIZE / 2, SEA = 0;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hash = (i, j) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ 91173; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export const noise = (x, y) => {
  const i = Math.floor(x), j = Math.floor(y), u = sm(0, 1, x - i), v = sm(0, 1, y - j);
  return lerp(lerp(hash(i, j), hash(i + 1, j), u), lerp(hash(i, j + 1), hash(i + 1, j + 1), u), v);
};
const fbm = (x, y) => noise(x, y) * .55 + noise(x * 2.1 + 7, y * 2.1) * .3 + noise(x * 4.3, y * 4.3 + 3) * .15;
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------- 关卡坐标 ----------
export const SPAWN = { x: 12, z: 168, yaw: Math.PI };
export const TOWERS = [
  { id: 'a', name: '草海风塔', x: 72, z: 92 },
  { id: 'b', name: '断崖风塔', x: -128, z: -48 },
  { id: 'c', name: '孤礁风塔', x: 186, z: -92 },
];
export const SHRINE = { x: 2, z: -38 };
export const SKY = { x: 30, z: -38, y: 138, r: 12 };
export const UPDRAFTS = [
  { x: 2, z: -38, r: 7, y0: 60, y1: 158, final: true },
  { x: 112, z: -66, r: 6, y0: 0, y1: 52 },
  { x: -72, z: -2, r: 6, y0: 0, y1: 50 },
  { x: 40, z: 130, r: 5, y0: 0, y1: 30 },
];
export const PUZZLES = [
  { id: 't1', kind: 'torch', x: -28, z: 132, r: 9, n: 3, time: 11, text: '三簇火，须在风吹熄之前一同燃起。' },
  { id: 't2', kind: 'torch', x: -108, z: -74, r: 11, n: 4, time: 10, text: '四簇火，风更急了。先想好路线。' },
  { id: 'p1', kind: 'plate', x: -92, z: 92, r: 6, order: [2, 0, 3, 1], clue: 'dots', text: '由一至四，数石而行。' },
  { id: 'p2', kind: 'plate', x: 34, z: -146, r: 7, order: [1, 3, 0, 2], clue: 'height', text: '自低而高，步步登天。' },
  { id: 'r1', kind: 'race', x: 112, z: 42, time: 22, text: '触碰石碑，追上风里的光点。', orbs: [[104, 54], [92, 64], [84, 50], [92, 34], [106, 24], [120, 28], [126, 44]] },
  { id: 'r2', kind: 'race', x: -6, z: 2, time: 34, text: '触碰石碑，从这里跃下，乘风追光。', chest: [-4, 122], glide: true, orbs: [[-6, 26], [-6, 40], [-5, 54], [-4, 68], [-4, 82], [-4, 96]] },
];
// 风灵：dy 为离地高度；t 表示放在某座塔的台阶上
export const SPIRITS = [
  [22, 150, 1.2], [46, 110, 1.2], [-55, 76, 1.5], [-10, 92, 1.2], [92, 128, 1.2], [140, 62, 1.2], [-150, 30, 1.2],
  [-142, -66, 1.2], [-70, -100, 1.2], [40, -6, 1.2], [-30, -52, 1.2], [78, -120, 1.2], [112, -66, 38], [172, -84, 1.2],
];
export const TOTAL = SPIRITS.length + PUZZLES.length;

// ---------- 地形 ----------
function plateau(h, x, z, cx, cz, R, top, seed, ramp) {
  const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
  if (d > R + 90) return h;
  const r = d + (fbm(x / 22 + seed, z / 22) - .5) * R * .55;
  let w = 6;
  if (ramp !== undefined) w += 60 * sm(.86, .99, Math.cos(Math.atan2(dz, dx) - ramp));
  const t = sm(R + w, R, r);
  return lerp(h, Math.max(h, top + (fbm(x / 18, z / 18 + seed) - .5) * 4), t);
}
function raw(x, z) {
  const r = Math.hypot(x * .97, z) + (fbm(x / 65 + 3, z / 65) - .5) * 95;
  const m = sm(222, 165, r);
  let h = -16 + m * 19.5 + (fbm(x / 55, z / 55 + 9) - .35) * 17 * sm(205, 130, r);
  h = plateau(h, x, z, 72, 92, 16, 15, 1, 2.2);
  h = plateau(h, x, z, -128, -48, 42, 36, 2);
  h = plateau(h, x, z, 34, -146, 32, 17, 4, .3);
  h = plateau(h, x, z, 2, -34, 66, 24, 5, 1.1);
  h = plateau(h, x, z, -2, -32, 42, 44, 6);
  h = plateau(h, x, z, 2, -40, 17, 64, 7);
  const c = Math.hypot(x - 186, z + 92); // 孤礁与主岛间的海峡
  h = lerp(h, Math.min(h, -9), sm(64, 44, c));
  h = plateau(h, x, z, 186, -92, 17, 31, 8);
  const p = Math.hypot(x + 55, (z - 76) * 1.2) + (noise(x / 9, z / 9) - .5) * 6;
  h = lerp(h, -4.5, sm(27, 9, p));
  return h;
}
const pads = [[SPAWN.x, SPAWN.z, 7], [SHRINE.x, SHRINE.z, 9], ...TOWERS.map(t => [t.x, t.z, 8]), ...PUZZLES.map(p => [p.x, p.z, p.kind === 'race' ? 3 : p.r + 3])]
  .map(([x, z, r]) => [x, z, r, Math.max(2.6, raw(x, z))]);
function build(x, z) {
  let h = raw(x, z);
  for (const [px, pz, r, ph] of pads) { const d = Math.hypot(x - px, z - pz); if (d < r * 1.7) h = lerp(h, ph, sm(r * 1.7, r, d)); }
  return h;
}
const W = N + 1;
export const H = new Float32Array(W * W), NY = new Float32Array(W * W);
for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) H[j * W + i] = build(i * CELL - HALF, j * CELL - HALF);
for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
  const a = H[j * W + Math.max(0, i - 1)], b = H[j * W + Math.min(N, i + 1)], c = H[Math.max(0, j - 1) * W + i], d = H[Math.min(N, j + 1) * W + i];
  NY[j * W + i] = 1 / Math.hypot(1, (b - a) / (2 * CELL), (d - c) / (2 * CELL));
}
export function height(x, z) { // 与网格三角形完全一致
  const u = clamp((x + HALF) / CELL, 0, N - 1e-4), v = clamp((z + HALF) / CELL, 0, N - 1e-4), i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * W + i;
  const a = H[k], b = H[k + 1], c = H[k + W], d = H[k + W + 1];
  return f + g < 1 ? a + (b - a) * f + (c - a) * g : d + (c - d) * (1 - f) + (b - d) * (1 - g);
}
export function slopeY(x, z) {
  const u = clamp((x + HALF) / CELL, 0, N - 1e-4), v = clamp((z + HALF) / CELL, 0, N - 1e-4), i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * W + i;
  return lerp(lerp(NY[k], NY[k + 1], f), lerp(NY[k + W], NY[k + W + 1], f), g);
}

// ---------- 碰撞体 ----------
export const prims = [];
const GC = 8, grid = new Map(), key = (i, j) => i * 4096 + j;
export function add(p) {
  p.c = Math.cos(p.yaw || 0); p.s = Math.sin(p.yaw || 0);
  const R = (p.t === 'box' ? Math.hypot(p.hx, p.hz) : p.r) + 2;
  for (let i = Math.floor((p.x - R) / GC); i <= Math.floor((p.x + R) / GC); i++)
    for (let j = Math.floor((p.z - R) / GC); j <= Math.floor((p.z + R) / GC); j++) { const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
  prims.push(p); return p;
}
const RD = .12; // 棱角圆滑半径，让翻越边缘更顺
function primD(p, x, y, z) {
  const dx = x - p.x, dy = y - p.y, dz = z - p.z;
  if (p.t === 'sph') return Math.hypot(dx, dy, dz) - p.r;
  if (p.t === 'cyl') {
    const a = Math.hypot(dx, dz) - p.r + RD, b = Math.abs(dy) - p.h + RD;
    return Math.min(Math.max(a, b), 0) + Math.hypot(Math.max(a, 0), Math.max(b, 0)) - RD;
  }
  const lx = dx * p.c - dz * p.s, lz = dx * p.s + dz * p.c;
  const a = Math.abs(lx) - p.hx + RD, b = Math.abs(dy) - p.hy + RD, c = Math.abs(lz) - p.hz + RD;
  return Math.min(Math.max(a, b, c), 0) + Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) - RD;
}
export let hitPrim = null; // 最近一次 sdf() 命中的碰撞体，null 表示地形
export function sdf(x, y, z) {
  hitPrim = null;
  let d = (y - height(x, z)) * slopeY(x, z);
  const l = grid.get(key(Math.floor(x / GC), Math.floor(z / GC)));
  if (l) for (const p of l) { const q = primD(p, x, y, z); if (q < d) { d = q; hitPrim = p; } }
  return d;
}
export function normal(x, y, z, o) {
  const e = .06;
  o.set(sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e));
  return o.lengthSq() < 1e-10 ? o.set(0, 1, 0) : o.normalize();
}
// 从 y 向下找最近的地面，找不到返回 null
export function floorY(x, y, z, max = 300) {
  const y0 = y;
  let d = sdf(x, y, z); if (d < 0) return null;
  while (y0 - y < max) { if (d < .01) return y; y -= clamp(d * .9, .01, 1); d = sdf(x, y, z); }
  return null;
}
export const top = (x, z) => floorY(x, 130, z) ?? height(x, z); // 130 低于浮空岛

// ---------- 摆放建筑 / 岩石 / 树 ----------
const box = (x, y, z, hx, hy, hz, yaw = 0, mat = 'stone') => add({ t: 'box', x, y, z, hx, hy, hz, yaw, mat });
const cyl = (x, y, z, r, h, mat = 'stone') => add({ t: 'cyl', x, y, z, r, h, mat, thin: r < .6 }); // thin：太细，不能攀爬
for (const t of TOWERS) {
  const g = height(t.x, t.z); let y = g - 1;
  [[5, 8.5], [3.9, 8], [2.9, 7]].forEach(([r, h]) => { cyl(t.x, y + h / 2, t.z, r, h / 2); y += h; });
  t.y = y; cyl(t.x, y + .35, t.z, .8, .35, 'trim');
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + .78; cyl(t.x + Math.cos(a) * 1.7, y + 1.2, t.z + Math.sin(a) * 1.7, .22, 1.2, 'trim'); }
  // 塔脚的断墙，可以先爬上去歇脚
  for (let i = 0; i < 5; i++) { const a = i * 1.257 + t.x, h = 1 + (i * 7 % 5) * .5, x = t.x + Math.cos(a) * 9, z = t.z + Math.sin(a) * 9; box(x, height(x, z) + h - .6, z, 1.3, h, .4, -a + Math.PI / 2); }
}
SHRINE.y = height(SHRINE.x, SHRINE.z);
cyl(SHRINE.x, SHRINE.y, SHRINE.z, 6, .35, 'trim');
for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3, h = [3, 2.2, 3.4, 1.4, 3, 2.6][i]; cyl(SHRINE.x + Math.cos(a) * 8, SHRINE.y + h - .4, SHRINE.z + Math.sin(a) * 8, .5, h); }
cyl(SKY.x, SKY.y - 1.5, SKY.z, SKY.r, 1.5, 'grass'); add({ t: 'sph', x: SKY.x, y: SKY.y - 7, z: SKY.z, r: 7.5, mat: 'rock' });
for (const s of [-1, 1]) cyl(SKY.x + 5, SKY.y + 2, SKY.z + s * 2, .3, 2, 'trim');
box(SKY.x + 5, SKY.y + 4.2, SKY.z, .4, .3, 2.8, 0, 'trim');
// 海滩到草海之间的遗迹拱门
for (const [x, z, yaw] of [[20, 138, .3], [-60, 40, 1.2], [60, -128, .2], [128, 80, 2]]) {
  const g = height(x, z), c = Math.cos(yaw), s = Math.sin(yaw);
  for (const k of [-1, 1]) box(x + c * 2.6 * k, g + 2, z - s * 2.6 * k, .7, 3, .7, yaw);
  box(x, g + 5.5, z, 3.9, .55, .9, yaw, 'trim');
}
box(165.5, 12.5, -92, 2.6, .5, 2.2, .2); box(184, 13.5, -69.5, 2.2, .5, 2.6, .1); // 孤礁崖壁上的歇脚石台
const R = rng(77), busy = (x, z, m) => pads.some(p => Math.hypot(x - p[0], z - p[1]) < p[2] * 1.3 + m) || SPIRITS.some(s => Math.hypot(x - s[0], z - s[1]) < 2.5 + m)
  || PUZZLES.some(p => p.orbs?.some(o => Math.hypot(x - o[0], z - o[1]) < 2 + m) || (p.chest && Math.hypot(x - p.chest[0], z - p.chest[1]) < 3 + m));
export const rocks = [], trees = [], bushes = [];
for (let i = 0; i < 900 && rocks.length < 110; i++) {
  const x = (R() - .5) * 420, z = (R() - .5) * 420, h = height(x, z), r = .7 + R() * R() * 3.2;
  if (h < -2 || slopeY(x, z) < .75 || busy(x, z, r)) continue;
  rocks.push({ x, y: h + r * .1, z, r, a: R() * 6 }); add({ t: 'sph', x, y: h + r * .1, z, r: r * .97, mat: 'none' });
}
for (let i = 0; i < 6000 && trees.length < 330; i++) {
  const x = (R() - .5) * 420, z = (R() - .5) * 420, h = height(x, z);
  if (h < 3 || slopeY(x, z) < .86 || noise(x / 32 + 40, z / 32) < .5 || busy(x, z, 2) || trees.some(t => Math.hypot(t.x - x, t.z - z) < 4.5)) continue;
  const s = .8 + R() * .6, gold = Math.hypot(x - SHRINE.x, z - SHRINE.z) < 75 || Math.hypot(x + 128, z + 48) < 50;
  trees.push({ x, y: h, z, s, a: R() * 6, gold }); add({ t: 'cyl', x, y: h + 1.6 * s, z, r: .28 * s, h: 2 * s, mat: 'none', thin: true });
}
for (let i = 0; i < 2500 && bushes.length < 260; i++) {
  const x = (R() - .5) * 420, z = (R() - .5) * 420, h = height(x, z);
  if (h < 2.5 || slopeY(x, z) < .85 || busy(x, z, .5)) continue;
  bushes.push({ x, y: h, z, s: .35 + R() * .4, a: R() * 6, gold: false });
}
