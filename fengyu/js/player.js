// 角色控制：地面 / 空中 / 攀爬 / 滑翔 / 游泳 / 翻越。调手感改 T 里的数值。
import { Vector3 } from '../vendor/three.module.min.js';
import { sdf, hitPrim, normal, floorY, height, UPDRAFTS, clamp } from './world.js';
export const T = {
  walk: 5.2, sprint: 8.8, accel: 12, airAccel: 3.5, gravity: 21, jump: 8.4,
  climb: 2.7, climbSide: 2.3, leap: 6.2, glide: 9.5, sink: 1.9, glideTurn: 2.6, swim: 3.4, swimFast: 5.4,
  cost: { sprint: 13, climb: 7.5, leap: 15, glide: 3.6, swim: 3, swimFast: 9 }, regen: 30,
};
const R = .38, WALK = .6, CH = .95, UP = new Vector3(0, 1, 0);
const n = new Vector3(), u = new Vector3(), r = new Vector3(), a = new Vector3();
const damp = (k, dt) => 1 - Math.exp(-k * dt);

export class Player {
  constructor() {
    this.pos = new Vector3(); this.vel = new Vector3(); this.n = new Vector3(0, 0, 1); this.safe = new Vector3();
    this.yaw = 0; this.state = 'air'; this.maxStamina = 100; this.stamina = 100; this.tired = false;
    this.coyote = 0; this.push = 0; this.lock = 0; this.leapT = 0; this.climbMove = [0, 0]; this.events = []; this.airT = 0; this.sprinting = false; this.bank = 0;
  }
  place(x, y, z, yaw) { this.pos.set(x, y, z); this.vel.set(0, 0, 0); this.safe.copy(this.pos); if (yaw !== undefined) this.yaw = yaw; this.state = 'air'; this.lock = .2; }
  spend(k, dt = 1) { this.stamina = Math.max(0, this.stamina - T.cost[k] * dt); if (this.stamina <= 0) this.tired = true; this.rest = .35; }
  // 把三个球从几何体里推出来；返回脚下是否可站、撞到的墙
  resolve() {
    let ground = false, wall = null;
    const p = this.pos, v = this.vel;
    for (let k = 0; k < 3; k++) {
      let hit = false;
      for (const oy of [R, .9, 1.35]) {
        const d = sdf(p.x, p.y + oy, p.z); if (d >= R) continue; const thin = hitPrim?.thin;
        normal(p.x, p.y + oy, p.z, n); hit = true;
        if (n.y > WALK) { if (oy === R) { p.y += (R - d) / n.y; ground = true; if (v.y < 0) v.y = 0; continue; } }
        p.addScaledVector(n, R - d + .001);
        const vn = v.dot(n); if (vn < 0) { const vy = v.y; v.addScaledVector(n, -vn); if (v.y > vy) v.y = Math.max(vy, Math.min(v.y, 0)); }
        if (n.y < WALK && n.y > -.35 && !thin) wall = (wall || new Vector3()).copy(n);
      }
      if (!hit) break;
    }
    return { ground, wall };
  }
  // 输入 i: {x,z 世界方向 0..1, f,s 相对镜头的前/右, jump(按下瞬间), sprint, drop(按下瞬间)}
  step(dt, i) {
    const s = this.state; this.lock -= dt; this.rest = (this.rest || 0) - dt; this.sprinting = false;
    if (s === 'mantle') this.mantle(dt); else if (s === 'climb') this.climb(dt, i); else if (s === 'swim') this.swim(dt, i); else this.move(dt, i);
    if (this.rest <= 0 && (this.state === 'ground' || this.state === 'mantle')) this.stamina = Math.min(this.maxStamina, this.stamina + T.regen * dt);
    if (this.tired && this.stamina > 25) this.tired = false;
    if (this.pos.y < -30) this.respawn();
  }
  respawn() { this.place(this.safe.x, this.safe.y + .3, this.safe.z); this.stamina = this.maxStamina * .6; this.tired = false; this.events.push('respawn'); }
  turn(x, z, k, dt) { const t = Math.atan2(x, z); let d = t - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yaw += d * damp(k, dt); return d; }
  move(dt, i) {
    const p = this.pos, v = this.vel, m = Math.hypot(i.x, i.z), gliding = this.state === 'glide', was = this.state === 'ground';
    if (gliding) {
      const w = this.wind(), d = m > .1 ? this.turn(i.x, i.z, T.glideTurn * (w ? 2 : 1), dt) : 0; // 气流里减速，松手可原地上升
      this.bank += (clamp(d, -1, 1) * .55 - this.bank) * damp(4, dt);
      const sp = T.glide * (w ? (m > .1 ? .55 : .05) : m > .1 ? 1 : .72), k = damp(3, dt);
      v.x += (Math.sin(this.yaw) * sp - v.x) * k; v.z += (Math.cos(this.yaw) * sp - v.z) * k;
      v.y += ((w ? 8.5 : -T.sink) - v.y) * damp(w ? 2.2 : 5, dt);
      if (!w) this.spend('glide', dt);
      if (i.jump || i.drop || this.tired) { this.state = 'air'; this.lock = .25; this.events.push('fold'); i.jump = false; }
    } else {
      const run = i.sprint && m > .1 && !this.tired && was; if (run) { this.spend('sprint', dt); this.sprinting = true; }
      const keep = !was && Math.hypot(v.x, v.z) > T.walk ? Math.hypot(v.x, v.z) : T.walk, sp = (run ? T.sprint : keep) * m, k = damp(was ? T.accel : T.airAccel, dt);
      if (was || m > .1) { v.x += (i.x / (m || 1) * sp - v.x) * k; v.z += (i.z / (m || 1) * sp - v.z) * k; }
      if (m > .1) this.turn(i.x, i.z, 13, dt);
      v.y = Math.max(-38, v.y - T.gravity * dt);
      this.coyote = was ? .12 : this.coyote - dt;
      if (i.jump) {
        if (this.coyote > 0) { v.y = T.jump; this.coyote = 0; this.state = 'air'; this.events.push('jump'); this.jumped = true; }
        else if (this.lock <= 0 && !this.tired && this.canGlide()) { this.state = 'glide'; this.bank = 0; v.y = Math.max(v.y * .25, -4); this.events.push('glide'); }
      }
    }
    // 高速时分步，防止穿墙
    const sub = Math.ceil(v.length() * dt / .25) || 1; let c = { ground: false, wall: null };
    for (let q = 0; q < sub; q++) { p.addScaledVector(v, dt / sub); const e = this.resolve(); c.ground ||= e.ground; c.wall = e.wall || c.wall; }
    if (!c.ground && was && v.y <= 0 && this.state === 'ground') { // 下坡贴地
      const y = floorY(p.x, p.y + .5, p.z, 1.05);
      if (y !== null && normal(p.x, y + .02, p.z, n).y > WALK) { p.y = y + .005; v.y = 0; c.ground = true; }
    }
    if (c.ground && v.y <= .01) {
      if (this.state !== 'ground') { this.events.push(this.airT > .9 ? 'landHard' : 'land'); }
      this.state = 'ground'; this.airT = 0; this.jumped = false;
      this.safeT = (this.safeT || 0) + dt; if (this.safeT > .5 && p.y > .4) { this.safe.copy(p); this.safeT = 0; }
    } else { this.airT += dt; if (this.state === 'ground') this.state = 'air'; }
    const into = c.wall && m > .1 ? -(c.wall.x * i.x + c.wall.z * i.z) / (Math.hypot(c.wall.x, c.wall.z) || 1) / m : 0;
    this.push = into > .6 ? this.push + dt : 0;
    if (this.push > (this.state === 'ground' ? .14 : .03) && this.lock <= 0 && !this.tired && this.stamina > 3 && c.wall.y < WALK && this.face(c.wall)) return;
    if (p.y < -.95 && height(p.x, p.z) < -1.05) { if (v.y < -5 || this.state === 'glide') this.events.push('splash'); this.state = 'swim'; v.y *= .2; }
  }
  face(w) { // 面前是矮台就直接跨上去，是高墙才攀爬
    const p = this.pos, l = Math.hypot(w.x, w.z) || 1, hx = -w.x / l, hz = -w.z / l, x = p.x + hx * .85, z = p.z + hz * .85;
    if (sdf(x, p.y + 1.3, z) > .1) {
      const y = floorY(x, p.y + 1.3, z, 1.3);
      if (y !== null && y > p.y + .1 && normal(x, y + .02, z, n).y > .7 && sdf(x, y + 1, z) > .3) { this.vault(x, y, z); return true; }
      if (sdf(p.x + hx * .6, p.y + CH, p.z + hz * .6) > .5) return false;
    }
    this.grab(w); return true;
  }
  vault(x, y, z) { this.from = this.pos.clone(); this.to = new Vector3(x, y + .01, z); this.mt = 0; this.state = 'mantle'; this.events.push('mantle'); }
  canGlide() { const y = floorY(this.pos.x, this.pos.y + .3, this.pos.z, 2.6); return y === null || this.wind(); }
  wind() { const p = this.pos; return UPDRAFTS.some(w => w.on !== false && Math.hypot(p.x - w.x, p.z - w.z) < w.r && p.y > w.y0 - 2 && p.y < w.y1); }
  grab(w) { this.state = 'climb'; this.n.copy(w).normalize(); this.vel.set(0, 0, 0); this.push = 0; this.leapT = 0; this.events.push('grab'); }
  center(o) { return o.copy(this.pos).addScaledVector(UP, CH); }
  basis() { u.copy(UP).addScaledVector(this.n, -this.n.y).normalize(); r.crossVectors(u, this.n); } // r 为角色的右手边
  climb(dt, i) {
    const c = this.center(a); this.basis(); let sx = i.s, sy = i.f;
    if (i.drop || this.tired) { this.state = 'air'; this.lock = .45; this.vel.copy(this.n).multiplyScalar(2); this.events.push('fold'); return; }
    if (i.jump && this.leapT <= 0) {
      if (sy < -.5) { this.state = 'air'; this.lock = .3; this.vel.copy(this.n).multiplyScalar(6); this.vel.y = 6; this.yaw = Math.atan2(this.n.x, this.n.z); this.spend('leap'); this.events.push('jump'); return; }
      this.spend('leap'); this.leapT = .34; this.leapDir = Math.hypot(sx, sy) > .3 ? [sx, sy] : [0, 1]; this.events.push('leap');
    }
    let vx = sx * T.climbSide, vy = sy * T.climb;
    if (this.leapT > 0) { this.leapT -= dt; const k = T.leap * (.5 + this.leapT / .34); vx = this.leapDir[0] * k; vy = this.leapDir[1] * k; }
    else if (Math.hypot(sx, sy) > .1) this.spend('climb', dt);
    this.climbMove = [vx, vy];
    c.addScaledVector(r, vx * dt).addScaledVector(u, vy * dt);
    for (let k = 0; k < 2; k++) { const d = sdf(c.x, c.y, c.z); normal(c.x, c.y, c.z, n); c.addScaledVector(n, clamp(.44 - d, -.12, .5)); }
    this.n.lerp(n, damp(14, dt)).normalize();
    this.yaw = Math.atan2(-this.n.x, -this.n.z);
    this.pos.copy(c); this.pos.y -= CH;
    if (sdf(c.x, c.y, c.z) > 1.1) { this.state = 'air'; return; }
    if (vy > 0 && this.ledge(c)) return;
    if (n.y > WALK + .07) { // 坡面变缓，站起来
      const y = floorY(c.x, c.y + .3, c.z, 2); if (y !== null) this.pos.y = y + .01;
      this.state = 'ground'; this.lock = .25; return;
    }
    if (vy < 0) { const y = floorY(c.x + this.n.x * .25, c.y, c.z + this.n.z * .25, 1.02); if (y !== null && normal(c.x + this.n.x * .25, y + .02, c.z + this.n.z * .25, n).y > WALK) { this.state = 'ground'; this.pos.y = y + .01; this.lock = .25; } else if (c.y < -.4) this.state = 'swim'; }
  }
  ledge(c) { // 头顶前方有可站的平台就翻上去
    const l = Math.hypot(this.n.x, this.n.z) || 1, hx = -this.n.x / l, hz = -this.n.z / l;
    const x = c.x + hx * .95, z = c.z + hz * .95, y0 = c.y + .95;
    if (sdf(c.x, y0, c.z) < .2 || sdf(x, y0, z) < .25) return false;
    const y = floorY(x, y0, z, 1.25); if (y === null || y < c.y - .2 || normal(x, y + .02, z, n).y < .75) return false;
    if (sdf(x, y + 1, z) < .3) return false;
    this.vault(x, y, z); return true;
  }
  mantle(dt) {
    this.mt = Math.min(1, this.mt + dt / .42); const k = this.mt, e = k * k * (3 - 2 * k), y = Math.min(1, e * 1.7), h = Math.max(0, (e - .35) / .65);
    this.pos.set(this.from.x + (this.to.x - this.from.x) * h, this.from.y + (this.to.y - this.from.y) * y, this.from.z + (this.to.z - this.from.z) * h);
    if (k >= 1) { this.state = 'ground'; this.lock = .1; this.vel.set(0, 0, 0); }
  }
  swim(dt, i) {
    const p = this.pos, v = this.vel, m = Math.hypot(i.x, i.z), fast = i.sprint && m > .1, sp = (fast ? T.swimFast : T.swim) * m, k = damp(4, dt);
    v.x += (i.x / (m || 1) * sp - v.x) * k; v.z += (i.z / (m || 1) * sp - v.z) * k; v.y += ((-1.02 - p.y) * 7 - v.y) * damp(6, dt);
    if (m > .1) { this.turn(i.x, i.z, 6, dt); this.spend(fast ? 'swimFast' : 'swim', dt); }
    p.addScaledVector(v, dt); const c = this.resolve();
    if (this.tired) return this.respawn();
    if (c.wall && m > .1 && -(c.wall.x * i.x + c.wall.z * i.z) > .4 * m) { this.push += dt; if (this.push > .15) return void this.face(c.wall); } else this.push = 0;
    if (c.ground && height(p.x, p.z) > -1.05) { this.state = 'ground'; v.y = 0; } else if (p.y > -.6 && c.ground) this.state = 'ground';
  }
}
