// 角色模型与程序化动画。没有外部素材，全部由几何体拼成。
import * as T from '../vendor/three.module.min.js';
import { toon } from './scene.js';
const damp = (k, dt) => 1 - Math.exp(-k * dt), V = (x, y, z) => new T.Vector3(x, y, z);
const line = new T.MeshBasicMaterial({ color: 0x2b2238, side: T.BackSide });
line.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed=position+normalize(normal)*.011;'); };
const part = (g, m, p, x = 0, y = 0, z = 0, ol = true) => { const a = new T.Mesh(g, m); a.position.set(x, y, z); a.castShadow = true; if (ol) a.add(new T.Mesh(g, line)); p.add(a); return a; };
const joint = (p, x, y, z) => { const g = new T.Group(); g.position.set(x, y, z); p.add(g); return g; };
const cap = (r, l) => { const g = new T.CapsuleGeometry(r, l, 4, 12); g.translate(0, -l / 2, 0); return g; };
const lathe = pts => new T.LatheGeometry(pts.map(p => new T.Vector2(...p)), 24);

export class Avatar {
  constructor(scene) {
    const C = { skin: toon(0xffdcc4), hair: toon(0xf2efe8), hair2: toon(0xffb8a0), coat: toon(0x2f5f86, { side: T.DoubleSide }), white: toon(0xfbf6ea, { side: T.DoubleSide }), dark: toon(0x38324a), gold: toon(0xf0bd55), red: toon(0xe8573f, { side: T.DoubleSide }), boot: toon(0x7a4a38) };
    this.root = new T.Group(); scene.add(this.root); this.body = joint(this.root, 0, .95, 0); const b = this.core = joint(this.body, 0, -.95, 0);
    const hips = this.hips = joint(b, 0, .74, 0), ch = this.chest = joint(hips, 0, .1, 0);
    part(lathe([[.0, -.1], [.13, -.08], [.145, .05], [.125, .16], [.15, .3], [.13, .38], [.05, .43], [0, .43]]), C.white, ch);
    this.skirt = part(lathe([[.14, .1], [.17, 0], [.235, -.14], [.29, -.27], [.28, -.275], [.16, 0]]), C.coat, ch);
    part(lathe([[.152, .07], [.165, .1], [.15, .14]]), C.boot, ch); part(new T.BoxGeometry(.06, .05, .02), C.gold, ch, 0, .1, .16);
    part(lathe([[.158, .2], [.175, .3], [.15, .4], [.07, .45], [.06, .43], [.14, .38], [.15, .2]]), C.coat, ch);
    part(new T.TorusGeometry(.095, .045, 8, 20).rotateX(Math.PI / 2), C.red, ch, 0, .45, .01);
    const hd = this.head = joint(ch, 0, .5, 0), hg = new T.SphereGeometry(.2, 28, 20); { const a = hg.attributes.position; for (let i = 0; i < a.count; i++) { const y = a.getY(i), k = y < 0 ? 1 + y * .9 : 1; a.setXYZ(i, a.getX(i) * k, y * 1.03, a.getZ(i) * (k * .5 + .5) * .96); } hg.computeVertexNormals(); }
    part(hg, C.skin, hd, 0, .17, .01); this.face(hd);
    const hc = new T.SphereGeometry(.226, 28, 18, 0, 6.3, 0, 1.75); part(hc, C.hair, hd, 0, .2, -.018).rotation.x = -.42;
    const spike = (x, y, z, rx, rz, l, r, m = C.hair) => { const g = new T.SphereGeometry(1, 10, 8); const a = g.attributes.position; for (let i = 0; i < a.count; i++) { const t = (1 - a.getY(i)) / 2, k = Math.pow(1 - t, .55) * Math.pow(t, .25) * 1.5; const q = Math.hypot(a.getX(i), a.getZ(i)) || 1; a.setXYZ(i, a.getX(i) / q * k * r, -t * l, a.getZ(i) / q * k * r * .55); } g.computeVertexNormals(); const s = part(g, m, hd, x, y, z); s.rotation.set(rx, 0, rz); return s; };
    for (const [x, l, rz] of [[-.13, .2, -.28], [-.07, .17, -.2], [0, .15, .12], [.07, .17, .2], [.13, .2, .3]]) spike(x, .37, .15, -.28, rz, l, .062);
    for (const s of [-1, 1]) { spike(s * .19, .32, .07, -.08, s * .1, .34, .06); spike(s * .2, .26, -.02, .06, s * .14, .36, .07, C.hair2); }
    for (let i = 0; i < 6; i++) spike(-.15 + i * .06, .26, -.17, .22, (i - 2.5) * .09, .32, .075);
    this.tail = joint(hd, 0, .33, -.2); for (const [x, z, l, m] of [[0, 0, .62, C.hair], [.05, .02, .5, C.hair2], [-.05, .02, .52, C.hair]]) { const q = spike(x, 0, z, .3, x * 2, l, .1, m); this.tail.add(q); q.position.set(x, 0, z); }
    part(new T.TorusGeometry(.05, .02, 6, 14), C.red, this.tail, 0, -.01, 0); for (const s of [-1, 1]) { const k = part(new T.ConeGeometry(.045, .14, 4), C.red, this.tail, s * .07, .02, .01); k.rotation.z = s * 1.2; }
    this.arm = [1, -1].map(s => { const sh = joint(ch, s * .165, .36, 0); part(cap(.048, .2), C.white, sh); part(new T.SphereGeometry(.066, 12, 10), C.coat, sh); const el = joint(sh, 0, -.24, 0); part(lathe([[.04, 0], [.05, -.1], [.062, -.17], [.05, -.175]]), C.coat, el); part(cap(.036, .2), C.skin, el); part(new T.SphereGeometry(.046, 10, 8), C.skin, el, 0, -.23, 0); return { sh, el }; });
    this.leg = [1, -1].map(s => { const hp = joint(hips, s * .078, 0, 0); part(cap(.068, .28), C.dark, hp); const kn = joint(hp, 0, -.34, 0); part(cap(.054, .24), C.dark, kn); part(lathe([[.05, -.3], [.066, -.24], [.07, -.1], [.082, -.07], [.06, -.07]]), C.boot, kn); const ft = part(new T.SphereGeometry(.072, 12, 8), C.boot, kn, 0, -.325, .045); ft.scale.set(.9, .68, 1.6); return { hp, kn }; });
    this.kite(ch); this.scarf(scene, C.red);
    this.p = { hL: 0, hR: 0, kL: 0, kR: 0, aL: 0, aR: 0, zL: .1, zR: .1, eL: 0, eR: 0, pitch: 0, bob: 0, twist: 0, head: 0 }; this.ph = 0; this.land = 0; this.open = 0; this.q = new T.Quaternion(); this.blink = 0;
  }
  face(hd) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 256; const g = c.getContext('2d');
    for (const s of [-1, 1]) { const x = 128 + s * 52; g.save(); g.translate(x, 128); g.scale(s, 1);
      g.fillStyle = '#fff'; g.beginPath(); g.ellipse(0, 4, 25, 31, 0, 0, 7); g.fill();
      const q = g.createLinearGradient(0, -26, 0, 34); q.addColorStop(0, '#1d3a5c'); q.addColorStop(.55, '#2f8fa8'); q.addColorStop(1, '#8ff0d8'); g.fillStyle = q; g.beginPath(); g.ellipse(-2, 5, 18, 28, 0, 0, 7); g.fill(); g.fillStyle = '#14263c'; g.beginPath(); g.ellipse(-2, 4, 8, 13, 0, 0, 7); g.fill();
      g.strokeStyle = '#2b2238'; g.lineWidth = 8; g.lineCap = 'round'; g.beginPath(); g.moveTo(-24, -12); g.quadraticCurveTo(0, -38, 27, -14); g.lineTo(34, -20); g.stroke(); g.lineWidth = 4; g.strokeStyle = '#a89c98'; g.beginPath(); g.moveTo(-18, -56); g.quadraticCurveTo(4, -66, 24, -52); g.stroke();
      g.restore(); g.fillStyle = '#fff'; g.beginPath(); g.arc(x - 8, 116, 7, 0, 7); g.arc(x + 6, 146, 4, 0, 7); g.fill(); g.fillStyle = 'rgba(255,120,110,.35)'; g.beginPath(); g.ellipse(128 + s * 66, 178, 18, 9, 0, 0, 7); g.fill(); }
    g.strokeStyle = '#a04848'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(116, 196); g.quadraticCurveTo(128, 206, 140, 196); g.stroke();
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; const f = new T.SphereGeometry(.204, 24, 20, Math.PI / 2 - .95, 1.9, .95, 1.35), a = f.attributes.position, u = f.attributes.uv;
    for (let i = 0; i < a.count; i++) { const y = a.getY(i), k = y < 0 ? 1 + y * .9 : 1, x = a.getX(i); u.setXY(i, .5 + x / .31, .5 + (y + .015) / .31); a.setXYZ(i, x * k, y * 1.03, a.getZ(i) * (k * .5 + .5) * .97); }
    const m = new T.Mesh(f, new T.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); m.position.set(0, .17, .012); hd.add(m); this.eyes = m;
  }
  kite(ch) { // 沙燕风筝式滑翔翼
    const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#fbf3e0'; g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#24476e'; g.beginPath(); g.moveTo(512, 0); g.lineTo(512, 256); g.lineTo(330, 256); g.quadraticCurveTo(430, 110, 300, 0); g.fill(); g.fillStyle = '#e8573f'; for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(90 + i * 62, 96 + i * 8, 24, 46, .4, 0, 7); g.fill(); } g.fillStyle = '#f0bd55'; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(90 + i * 62, 96 + i * 8, 11, 0, 7); g.fill(); }
    g.strokeStyle = '#24476e'; g.lineWidth = 12; g.strokeRect(-20, 6, 560, 244); g.lineWidth = 4; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(i * 60, 180); g.quadraticCurveTo(i * 60 + 30, 220, i * 60 + 60, 180); g.stroke(); }
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; const m = toon(0xffffff, { map: t, side: T.DoubleSide, emissive: 0x443c34 });
    const strip = (f, n = 14) => { const P = [], U = [], I = []; for (let i = 0; i <= n; i++) { const [a, b] = f(i / n); P.push(...a, ...b); U.push(i / n, 1, i / n, 0); if (i < n) { const k = i * 2; I.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } } const q = new T.BufferGeometry(); q.setAttribute('position', new T.Float32BufferAttribute(P, 3)); q.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); q.setIndex(I); q.computeVertexNormals(); return q; };
    this.wing = joint(ch, 0, .36, -.2); this.w2 = [1, -1].map(s => { const w = joint(this.wing, s * .05, 0, 0); // 局部 y 为前进方向（身体前倾后）
      const a = new T.Mesh(strip(t => { const x = s * 1.9 * t, le = .5 + .28 * Math.sin(t * 2.4) - .55 * t * t, w0 = .85 * Math.pow(1 - t, .55) + .04, z = -.05 + .32 * Math.sin(t * 2.6) * .7; return [[x, le, z], [x, le - w0, z - .1 * (1 - t)]]; }), m); a.castShadow = true; w.add(a); return w; });
    for (const s of [1, -1]) { const a = new T.Mesh(strip(t => [[s * (.04 + .34 * t), -.25 - 1.05 * t, -.1], [s * (.2 + .34 * t) * (1 - t * .15), -.25 - .95 * t, -.1]], 6), m); this.wing.add(a); }
    this.wing.visible = false;
  }
  scarf(scene, m) {
    this.sc = [0, 1].map(() => { const n = 9, g = new T.BufferGeometry(), I = []; g.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 6), 3)); for (let i = 0; i < n - 1; i++) { const k = i * 2; I.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } g.setIndex(I); const s = new T.Mesh(g, m); s.frustumCulled = false; s.castShadow = true; scene.add(s); return { g, s, pt: Array.from({ length: n }, () => ({ p: V(0, 0, 0), o: V(0, 0, 0) })) }; });
  }
  reset() { this.fresh = true; }
  update(dt, pl, t) {
    const p = this.p, s = pl.state, sp = Math.hypot(pl.vel.x, pl.vel.z), g = {}; let rate = 12;
    Object.assign(g, { hL: 0, hR: 0, kL: .05, kR: .05, aL: .05, aR: .05, zL: .16, zR: .16, eL: -.25, eR: -.25, pitch: 0, bob: 0, twist: 0, head: 0 });
    if (pl.events.includes('land')) this.land = .5; if (pl.events.includes('landHard')) this.land = 1; this.land = Math.max(0, this.land - dt * 3.2);
    if (s === 'ground') {
      if (sp > .4) { const f = Math.min(1, (sp - 3) / 5.5), A = .55 + .4 * Math.max(0, f); this.ph += sp * dt * 6.283 / (2.1 + 1.5 * Math.max(0, f)); const a = Math.sin(this.ph), b = Math.cos(this.ph), amp = Math.min(1, sp / 3);
        g.hL = (-a * A - .12) * amp; g.hR = (a * A - .12) * amp; g.kL = .2 + Math.max(0, b) * 1.25 * amp; g.kR = .2 + Math.max(0, -b) * 1.25 * amp; g.aL = a * A * 1.1 * amp; g.aR = -a * A * 1.1 * amp; g.eL = g.eR = -.7 - .7 * Math.max(0, f); g.pitch = .07 + .2 * Math.max(0, f); g.bob = Math.abs(b) * .05 - .03; g.twist = a * .13; rate = 24; if (pl.sprinting) { g.zL = g.zR = .28; } }
      else { const q = Math.sin(t * 1.8); g.bob = q * .006; g.aL = g.aR = .05 + q * .02; g.head = Math.sin(t * .5) * .05; g.zL = g.zR = .14; }
      if (this.land > 0) { const q = this.land; g.hL -= q * .9; g.hR -= q * .9; g.kL += q * 1.6; g.kR += q * 1.6; g.bob -= q * .2; g.pitch += q * .2; rate = 24; }
    } else if (s === 'air') { const up = pl.vel.y > 0; g.hL = up ? -.9 : -.35; g.hR = up ? .25 : .1; g.kL = up ? 1.3 : .6; g.kR = .5; g.aL = -.6; g.aR = up ? -1 : -.5; g.zL = g.zR = up ? .5 : 1.25 + Math.sin(t * 14) * .08; g.pitch = .1; }
    else if (s === 'glide') { const q = Math.sin(t * 2); g.pitch = 1.02 + q * .03; g.aL = g.aR = -2.55; g.zL = g.zR = .55; g.eL = g.eR = -.25; g.hL = .12 + q * .07; g.hR = .12 - q * .07; g.kL = .3; g.kR = .42; g.head = -.75; rate = 7; }
    else if (s === 'climb') { const m = pl.climbMove, v = Math.hypot(m[0], m[1]), d = m[1] < -.1 ? -1 : 1; if (v > .1) this.ph += v * dt * 3.3 * d; const a = Math.sin(this.ph), lp = pl.leapT > 0; g.aL = -2.55 + a * .5; g.aR = -2.55 - a * .5; g.eL = -.35 - a * .45; g.eR = -.35 + a * .45; g.zL = g.zR = .22; g.hL = -.85 + a * .5; g.hR = -.85 - a * .5; g.kL = 1.35 - a * .45; g.kR = 1.35 + a * .45; g.head = -.3; if (lp) { g.aL = g.aR = -3; g.hL = .1; g.hR = .3; g.kL = .3; g.kR = .7; } rate = 16; }
    else if (s === 'mantle') { const k = pl.mt; g.aL = g.aR = -2.6 + k * 2.6; g.hL = -1.5 * (1 - Math.abs(k * 2 - 1)); g.kL = 1.7 * (1 - k); g.hR = -.2; g.kR = .6 * (1 - k); g.pitch = .35 * Math.sin(k * 3); rate = 20; }
    else if (s === 'swim') { const m = Math.min(1, sp / 2.5); this.ph += dt * (3 + sp); const a = Math.sin(this.ph), b = Math.cos(this.ph); g.pitch = 1.15 * m; g.hL = a * .35 - .15; g.hR = -a * .35 - .15; g.kL = .4 + b * .25; g.kR = .4 - b * .25; g.aL = m > .4 ? -1.9 + b * .9 : -.4; g.aR = m > .4 ? -1.9 + b * .9 : -.4; g.zL = g.zR = m > .4 ? .9 + a * .6 : 1.1 + a * .25; g.head = -.75 * m; g.bob = m * .28; rate = 9; }
    const k = damp(rate, dt); for (const q in p) p[q] += (g[q] - p[q]) * k;
    this.leg[0].hp.rotation.x = p.hL; this.leg[1].hp.rotation.x = p.hR; this.leg[0].kn.rotation.x = p.kL; this.leg[1].kn.rotation.x = p.kR;
    this.arm[0].sh.rotation.set(p.aL, 0, p.zL); this.arm[1].sh.rotation.set(p.aR, 0, -p.zR); this.arm[0].el.rotation.x = p.eL; this.arm[1].el.rotation.x = p.eR;
    this.chest.rotation.y = p.twist; this.head.rotation.set(p.head, -p.twist * .8, 0); this.core.position.y = -.95 + p.bob; this.body.rotation.x = p.pitch; this.skirt.scale.set(1 + Math.min(.15, sp * .015), 1, 1 + Math.min(.2, sp * .02)); this.tail.rotation.x = Math.min(.9, sp * .075) + Math.sin(t * 5) * .05 * Math.min(1, sp / 3) - p.pitch * .4; this.tail.rotation.z = Math.sin(t * 3.1) * .06;
    this.blink = (this.blink + dt) % 3.7; this.eyes.scale.y = this.blink < .11 ? .15 : 1; this.eyes.position.y = this.blink < .11 ? .165 : .17;
    // 朝向：攀爬时贴合墙面
    const q = new T.Quaternion(), r = this.root;
    if (s === 'climb') { const u = V(0, 1, 0).addScaledVector(pl.n, -pl.n.y).normalize(), f = pl.n.clone().negate(); q.setFromRotationMatrix(new T.Matrix4().makeBasis(V(0, 0, 0).crossVectors(u, f), u, f)); r.position.copy(pl.pos).add(V(0, .95, 0)).addScaledVector(u, -.95).addScaledVector(f, .1); }
    else { q.setFromEuler(new T.Euler(0, pl.yaw, s === 'glide' ? -pl.bank : 0, 'YXZ')); r.position.copy(pl.pos); }
    if (this.fresh) r.quaternion.copy(q); else r.quaternion.slerp(q, damp(18, dt));
    this.open += ((s === 'glide' ? 1 : 0) - this.open) * damp(s === 'glide' ? 9 : 16, dt); this.wing.visible = this.open > .04; this.wing.scale.set(Math.max(.02, this.open), .4 + .6 * this.open, 1); this.w2.forEach((w, i) => w.rotation.y = (i ? 1 : -1) * (Math.sin(t * 6) * .03 + (1 - this.open) * .8));
    // 围巾：简单的绳索模拟
    r.updateWorldMatrix(true, true); const an = this.chest.localToWorld(V(0, .46, -.09)), side = V(1, 0, 0).applyQuaternion(r.quaternion), back = V(0, 0, -1).applyQuaternion(r.quaternion);
    this.sc.forEach((c, j) => { const n = c.pt.length, sgn = j ? 1 : -1, o = an.clone().addScaledVector(side, sgn * .035); if (this.fresh) c.pt.forEach((w, i) => { w.p.copy(o).addScaledVector(back, i * .1); w.o.copy(w.p); });
      const f = Math.min(dt, .033); c.pt.forEach((w, i) => { if (!i) return w.p.copy(o); const v = w.p.clone().sub(w.o).multiplyScalar(.9); w.o.copy(w.p); w.p.add(v); w.p.y -= 5 * f * f; w.p.x += (1.6 + Math.sin(t * 4 + i * .7 + j)) * f * f * 3; w.p.z += (1 + Math.cos(t * 3.3 + i * .8 + j * 2)) * f * f * 3; w.p.addScaledVector(back, f * f * 3); });
      for (let it = 0; it < 4; it++) for (let i = 1; i < n; i++) { const a = c.pt[i - 1].p, b = c.pt[i].p, d = b.clone().sub(a), l = d.length() || 1; if (l > .105) b.copy(a).addScaledVector(d, .105 / l); }
      const P = c.g.attributes.position; c.pt.forEach((w, i) => { const wd = .035 + .02 * i / n; P.setXYZ(i * 2, w.p.x + side.x * wd, w.p.y + Math.sin(t * 5 + i) * .008, w.p.z + side.z * wd); P.setXYZ(i * 2 + 1, w.p.x - side.x * wd, w.p.y, w.p.z - side.z * wd); }); P.needsUpdate = true; c.g.computeVertexNormals(); });
    this.fresh = false;
  }
}
