// 主循环、镜头、输入、机关与界面
import * as T from '../vendor/three.module.min.js';
import * as W from './world.js';
import { Player } from './player.js';
import { createScene, mapCanvas, time, toon, glow, sprite, beam, halo } from './scene.js';
import { Avatar } from './avatar.js';
import { sound } from './audio.js';
const $ = id => document.getElementById(id), { clamp, lerp, TOWERS, PUZZLES, SPIRITS, SHRINE, SKY } = W, V = (x, y, z) => new T.Vector3(x, y, z), damp = (k, dt) => 1 - Math.exp(-k * dt);
const touch = matchMedia('(pointer:coarse)').matches, low = touch || /[?&]low/.test(location.search), KEY = 'fengyu-v1', DAY = 720;

// ---------- 存档 ----------
const fresh = () => ({ beacons: [], spirits: [], solved: [], chests: [], time: 0, day: .36, pos: null, hints: [], done: false });
let save = fresh(); const load = o => { if (o && Array.isArray(o.beacons)) save = { ...fresh(), ...o }; };
try { load(JSON.parse(localStorage.getItem(KEY))); } catch {}
const store = () => { if (mode !== 'title') save.pos = [pl.safe.x, pl.safe.y, pl.safe.z, pl.yaw]; try { localStorage.setItem(KEY, JSON.stringify(save)); } catch {} };
const count = () => save.spirits.length + save.chests.length;

// ---------- 场景 ----------
const renderer = new T.WebGLRenderer({ canvas: $('view'), antialias: !low, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; let ratio = Math.min(devicePixelRatio, low ? 1.5 : 2);
const world = createScene(low), { scene } = world, cam = new T.PerspectiveCamera(50, 1, .1, 1600), pl = new Player(), av = new Avatar(scene);
const size = () => { renderer.setPixelRatio(ratio); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = cam.aspect < .8 ? 64 : 50; cam.updateProjectionMatrix(); }; addEventListener('resize', size); size();
let mode = 'title', yaw = Math.PI, pitch = -.12, dist = 5.6, curDist = 5.6, lookIdle = 0; const focus = V(0, 0, 0), look = V(0, 0, 0);
pl.maxStamina = pl.stamina = 100;

// ---------- 可交互物 ----------
const acts = [], add = (o, x, y, z) => { o.position.set(x, y, z); scene.add(o); return o; }, mesh = (g, m, x = 0, y = 0, z = 0) => { const a = new T.Mesh(g, m); a.castShadow = a.receiveShadow = true; a.position.set(x, y, z); return a; };
const stone = toon(0xcfc3ae), teal = toon(0x3f7f86), gold = toon(0xe9b54c), wood = toon(0x9a5a3a), goldGlow = new T.MeshBasicMaterial({ color: 0xffe9a0 }), cool = new T.MeshBasicMaterial({ color: 0x8fd8e8 });
const act = (pos, r, label, fn, on = () => true) => acts.push({ pos, r, label, fn, on });

const towers = TOWERS.map(t => {
  const g = add(new T.Group(), t.x, t.y, t.z), cr = mesh(new T.OctahedronGeometry(.5), cool, 0, 2.1, 0); cr.scale.y = 1.7; const ring = mesh(new T.TorusGeometry(.95, .045, 8, 40), gold, 0, 2.1, 0), ha = sprite(0x9fe8ff, 4, .5); ha.position.y = 2.1; g.add(cr, ring, ha);
  const off = beam(0x7fd0ff, .5, 60, .22), on = beam(0xffd070, 1.1, 220, .6); g.add(off, on);
  const o = { t, g, cr, ring, ha, set(v) { cr.material = v ? goldGlow : cool; ha.material.color.setHex(v ? 0xffc860 : 0x9fe8ff); ha.scale.setScalar(v ? 4.5 : 4); on.visible = v; off.visible = !v; } };
  act(V(t.x, t.y + .5, t.z), 2.6, '点亮' + t.name, () => { save.beacons.push(t.id); o.set(true); sound.play('beacon'); burst(V(t.x, t.y + 2, t.z), 0xffd070, 60); const n = save.beacons.length; toast(t.name + '已点亮', n < 3 ? '可在地图上传送至此' : '中央山顶的风眼苏醒了'); progress(); store(); }, () => !save.beacons.includes(t.id));
  return o;
});
// 山顶风眼与空岛风铃
const eye = add(mesh(new T.TorusGeometry(3.2, .12, 8, 60).rotateX(Math.PI / 2), cool), SHRINE.x, SHRINE.y + .45, SHRINE.z);
const bell = add(new T.Group(), SKY.x + 5, SKY.y + 3.3, SKY.z); bell.add(mesh(new T.SphereGeometry(.55, 20, 12, 0, 6.3, 0, 1.7), gold), mesh(new T.CylinderGeometry(.02, .02, .9, 6), wood, 0, -.3, 0), mesh(new T.BoxGeometry(.26, .6, .02), toon(0xe8573f), 0, -1, 0)); const bh = sprite(0xffd070, 3.4, .45); bell.add(bh);
act(V(SKY.x + 5, SKY.y, SKY.z), 3, '敲响风铃', () => { sound.play('bell'); burst(V(SKY.x + 5, SKY.y + 3, SKY.z), 0xffe090, 120); save.done = true; store(); mode = 'bell'; setTimeout(ending, 2600); });

const spirits = SPIRITS.map(([x, z, dy], i) => { const y = Math.max(W.top(x, z), 0) + dy, g = add(new T.Group(), x, y, z); g.add(sprite(0x7fffe0, 2.2, .8), new T.Mesh(new T.IcosahedronGeometry(.16, 1), new T.MeshBasicMaterial({ color: 0xe8fff8 }))); const r = new T.Mesh(new T.TorusGeometry(.38, .018, 6, 32), glow(0x9ffff0)); g.add(r); g.visible = !save.spirits.includes(i); return { g, i, y, r }; });
function gain(msg) { const n = count(); setMax(); pl.stamina = pl.maxStamina; toast(msg + ` ${n}/${W.TOTAL}`, n % 3 === 0 ? '体力上限提升了' : ''); progress(); store(); }
const setMax = () => { pl.maxStamina = 100 + Math.floor(count() / 3) * 12; };

// ---------- 谜题 ----------
const puzzles = PUZZLES.map(p => {
  const y = W.height(p.x, p.z), done = () => save.solved.includes(p.id), o = { p, y, done };
  const st = add(new T.Group(), p.x, y, p.z); st.add(mesh(new T.BoxGeometry(.8, 1.5, .28), stone, 0, .7, 0), mesh(new T.BoxGeometry(1, .16, .42), teal, 0, 1.5, 0)); const rune = new T.Mesh(new T.RingGeometry(.14, .2, 4), new T.MeshBasicMaterial({ color: 0x8fffe8, side: T.DoubleSide })); rune.position.set(0, .95, .15); const r2 = rune.clone(); r2.position.z = -.15; st.add(rune, r2);
  const [cx, cz] = p.chest || [p.x + 2.4, p.z + 1.2], cy = W.top(cx, cz), ch = add(new T.Group(), cx, cy, cz), lid = new T.Group(); lid.position.set(0, .5, -.35); lid.add(mesh(new T.CylinderGeometry(.35, .35, 1.1, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2), wood, 0, 0, .35), mesh(new T.BoxGeometry(.2, .2, .1), gold, 0, .05, .7)); ch.add(mesh(new T.BoxGeometry(1.1, .5, .7), wood, 0, .25, 0), lid, mesh(new T.BoxGeometry(1.14, .1, .74), gold, 0, .47, 0)); const cb = beam(0xffe08a, .45, 14, .45); ch.add(cb);
  o.sync = () => { const op = save.chests.includes(p.id); ch.visible = done(); cb.visible = !op; lid.rotation.x = op ? -1.5 : 0; }; o.sync();
  act(V(cx, cy, cz), 2, '打开宝箱', () => { save.chests.push(p.id); o.sync(); sound.play('spirit'); burst(V(cx, cy + .8, cz), 0xffe08a, 40); gain('宝箱里藏着风灵'); }, () => done() && !save.chests.includes(p.id));
  o.solve = () => { save.solved.push(p.id); o.sync(); sound.play('solve'); burst(V(cx, cy + 1, cz), 0xffe08a, 40); toast('机关解开了', p.chest ? '宝箱出现在落点' : '宝箱出现在石碑旁'); store(); };
  if (p.kind === 'race') {
    o.orbs = p.orbs.map(([x, z], i) => { const g = add(sprite(0xffd060, 2.6, 1), x, p.glide ? lerp(40.5, 26.5, i / 5) : W.height(x, z) + 1.3, z); g.add(new T.Mesh(new T.SphereGeometry(.07, 10, 8), goldGlow)); g.visible = false; return g; });
    act(V(p.x, y, p.z), 2.2, '触碰石碑', () => { o.left = p.time; o.orbs.forEach(b => b.visible = true); sound.play('plate'); toast('追光开始', p.text); }, () => !done() && !(o.left > 0));
    o.tick = dt => { if (!(o.left > 0)) return; o.left -= dt; for (const b of o.orbs) if (b.visible && b.position.distanceTo(at) < (p.glide ? 3.6 : 1.7)) { b.visible = false; sound.play('orb'); burst(b.position, 0xffd060, 14); } const n = o.orbs.filter(b => b.visible).length; if (!n) { o.left = 0; o.solve(); } else if (o.left <= 0) { o.orbs.forEach(b => b.visible = false); sound.play('wrong'); toast('光点散去了', '回到石碑可以再试一次'); } else timer(o.left / p.time, `光点 ${o.orbs.length - n}/${o.orbs.length}`); };
  } else if (p.kind === 'torch') {
    act(V(p.x, y, p.z), 2, '阅读石碑', () => toast('碑文', p.text), () => !done());
    o.fire = Array.from({ length: p.n }, (_, i) => { const a = i / p.n * 6.283 + .5, x = p.x + Math.cos(a) * p.r, z = p.z + Math.sin(a) * p.r, h = W.height(x, z), g = add(new T.Group(), x, h, z); g.add(mesh(new T.CylinderGeometry(.16, .26, 1, 10), stone, 0, .5, 0), mesh(new T.CylinderGeometry(.44, .2, .34, 14), teal, 0, 1.1, 0)); const f = new T.Group(); f.position.y = 1.55; f.add(sprite(0xff9040, 2.4, .9), sprite(0xffe080, 1.1, 1)); f.visible = done(); g.add(f); const q = { f, left: 0 }; act(V(x, h, z), 1.9, '点火', () => { q.left = p.time; f.visible = true; sound.play('torch'); if (o.fire.every(k => k.f.visible)) o.solve(); }, () => !done() && !f.visible); return q; });
    o.tick = dt => { let m = 0; for (const q of o.fire) { q.f.scale.setScalar(.9 + Math.sin(time.value * 13 + q.left) * .1); if (done()) continue; if (q.left > 0) { q.left -= dt; m = Math.max(m, q.left); if (q.left <= 0) { q.f.visible = false; sound.play('out'); } } } if (m > 0) timer(Math.min(...o.fire.filter(q => q.left > 0).map(q => q.left)) / p.time, `火光 ${o.fire.filter(q => q.f.visible).length}/${p.n}`); };
  } else {
    act(V(p.x, y, p.z), 2, '阅读石碑', () => toast('碑文', p.text), () => !done()); o.at = 0; o.on = -1;
    o.pad = p.order.map((_, i) => { const a = i / 4 * 6.283 + .785, x = p.x + Math.cos(a) * p.r * .75, z = p.z + Math.sin(a) * p.r * .75, h = W.height(x, z), rank = p.order.indexOf(i), m = add(mesh(new T.CylinderGeometry(1.05, 1.15, .16, 28), teal), x, h + .04, z); const rg = new T.Mesh(new T.RingGeometry(.62, .78, 32).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0x5f9fa0 })); rg.position.y = .09; m.add(rg); const ox = Math.cos(a) * 1.9, oz = Math.sin(a) * 1.9;
      if (p.clue === 'height') add(mesh(new T.CylinderGeometry(.24, .3, .6 + rank * .7, 10), stone), x + ox, h + .3 + rank * .35, z + oz); else for (let k = 0; k <= rank; k++) add(mesh(new T.IcosahedronGeometry(.25, 1), stone), x + ox - Math.sin(a) * (k - rank / 2) * .62, h + .2, z + oz + Math.cos(a) * (k - rank / 2) * .62);
      return { x, z, h, m, rg, set(v) { rg.material.color.setHex(v ? 0xffdc78 : 0x5f9fa0); m.position.y = h + (v ? -.01 : .04); } }; });
    if (done()) o.pad.forEach(q => q.set(true));
    o.tick = () => { if (done()) return; const i = pl.state === 'ground' ? o.pad.findIndex(q => Math.hypot(q.x - pl.pos.x, q.z - pl.pos.z) < 1.05) : o.on; if (i === o.on) return; o.on = i; if (i < 0 || p.order.indexOf(i) < o.at) return; if (p.order[o.at] === i) { o.pad[i].set(true); o.at++; sound.play('plate'); if (o.at === 4) o.solve(); } else { o.at = 0; o.pad.forEach(q => q.set(false)); sound.play('wrong'); toast('顺序不对', '机关已复位'); } };
  }
  return o;
});

// 粒子迸发
const sparks = []; const burst = (p, color, n) => { const g = new T.BufferGeometry(), P = new Float32Array(n * 3), v = []; for (let i = 0; i < n; i++) { P.set([p.x, p.y, p.z], i * 3); const a = Math.random() * 6.28, u = Math.random() * 2 - .6; v.push(Math.cos(a) * 3 * Math.random(), u * 3, Math.sin(a) * 3 * Math.random()); } g.setAttribute('position', new T.BufferAttribute(P, 3)); const q = new T.Points(g, new T.PointsMaterial({ color, size: .3, map: halo, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false })); q.frustumCulled = false; scene.add(q); sparks.push({ s: q, v, l: 1.4 }); };
function tickSparks(dt) { for (let i = sparks.length; i--;) { const k = sparks[i], a = k.s.geometry.attributes.position.array; k.l -= dt; for (let j = 0; j < a.length; j++) a[j] += k.v[j] * dt; for (let j = 1; j < a.length; j += 3) k.v[j] -= 2.5 * dt; k.s.geometry.attributes.position.needsUpdate = true; k.s.material.opacity = Math.max(0, k.l / 1.4); if (k.l <= 0) { scene.remove(k.s); k.s.geometry.dispose(); k.s.material.dispose(); sparks.splice(i, 1); } } }

// ---------- 界面 ----------
let toastT; function toast(a, b = '') { $('toastA').textContent = a; $('toastB').textContent = b; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 3200 + b.length * 60); }
let timerT = 0; function timer(k, s) { timerT = .1; $('timer').hidden = false; $('timerBar').style.width = clamp(k, 0, 1) * 100 + '%'; $('timerTxt').textContent = s; }
function progress() { const n = save.beacons.length; W.UPDRAFTS[0].on = n === 3; eye.material = n === 3 ? goldGlow : cool; $('goal').textContent = save.done ? '自由探索' : n < 3 ? '登上三座风塔，点亮塔顶' : '从中央山顶乘风，前往空岛'; $('pips').innerHTML = TOWERS.map(t => `<i class="${save.beacons.includes(t.id) ? 'on' : ''}"></i>`).join(''); $('spirits').textContent = `${count()}/${W.TOTAL}`; towers.forEach(o => o.set(save.beacons.includes(o.t.id))); }
const K = (k, m) => touch ? m : k;
const HINTS = [
  ['move', () => true, () => K('W A S D 移动，鼠标转动视角', '左侧拖动行走，右侧滑动转视角')],
  ['climb', () => pl.state === 'climb', () => K('按住 W 向上爬，空格键向上跃，X 松手', '向上推摇杆攀爬，点“跃”快速上跳，点“落”松手')],
  ['glide', () => pl.state === 'air' && pl.airT > .45 && pl.vel.y < -4 && pl.canGlide(), () => K('空中再按一次空格键，展开风筝滑翔', '空中再点一次“跃”，展开风筝滑翔')],
  ['sprint', () => pl.state === 'ground' && save.time > 14, () => K('按住 Shift 奔跑，会消耗体力', '按住“跑”加速，会消耗体力')],
  ['tower', () => save.time > 26, () => '远处的光柱是风塔，走到塔壁前继续向前就能攀爬'],
  ['wind', () => pl.state === 'glide' && pl.wind(), () => '进入上升气流：松开方向会原地上升，而且不耗体力'],
  ['swim', () => pl.state === 'swim', () => '游泳消耗体力，耗尽会被送回岸边'],
]; let hintT = 0;
function hints(dt) { if (hintT > 0) { hintT -= dt; if (hintT <= 0) $('hint').classList.remove('on'); return; } for (const [id, c, s] of HINTS) if (!save.hints.includes(id) && c()) { save.hints.push(id); $('hint').textContent = s(); $('hint').classList.add('on'); hintT = 6; return; } }
const base = mapCanvas(), mini = $('mini').getContext('2d'), toMap = (v, s) => (v + W.HALF) / W.SIZE * s;
function marks(g, s, k) { const dot = (x, z, c, r) => { g.beginPath(); g.arc(toMap(x, s), toMap(z, s), r * k, 0, 7); g.fillStyle = c; g.fill(); g.lineWidth = 1.5 * k; g.strokeStyle = '#fff'; g.stroke(); }; for (const o of puzzles) if (Math.hypot(o.p.x - pl.pos.x, o.p.z - pl.pos.z) < 90 && !save.chests.includes(o.p.id)) dot(o.p.x, o.p.z, '#3aa79c', 3); dot(SHRINE.x, SHRINE.z, save.beacons.length === 3 ? '#ffc23c' : '#7a8a9a', 4.5); for (const t of TOWERS) dot(t.x, t.z, save.beacons.includes(t.id) ? '#ffb020' : '#4a9fd0', 5); }
const arrow = (g, x, y, a, k) => { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, -9 * k); g.lineTo(6 * k, 7 * k); g.lineTo(0, 3.5 * k); g.lineTo(-6 * k, 7 * k); g.closePath(); g.fillStyle = '#e8573f'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2 * k; g.stroke(); g.restore(); };
function drawMini() { const s = 240, big = 1100; mini.clearRect(0, 0, s, s); mini.fillStyle = '#34708f'; mini.fillRect(0, 0, s, s); mini.save(); mini.translate(s / 2, s / 2); mini.rotate(yaw - Math.PI); mini.translate(-toMap(pl.pos.x, big), -toMap(pl.pos.z, big)); mini.drawImage(base, 0, 0, big, big); marks(mini, big, 1.6); mini.restore(); arrow(mini, s / 2, s / 2, yaw - pl.yaw, 1.7); }
function openMap() { if (mode !== 'play') return; setMode('map'); const c = $('map'), g = c.getContext('2d'), s = c.width; g.imageSmoothingQuality = 'high'; g.drawImage(base, 0, 0, s, s); marks(g, s, 2); arrow(g, toMap(pl.pos.x, s), toMap(pl.pos.z, s), Math.PI - pl.yaw, 2.4);
  $('ports').innerHTML = TOWERS.map((t, i) => `<button id="port-${t.id}" style="left:${toMap(t.x, 100)}%;top:${toMap(t.z, 100)}%" data-i="${i}" ${save.beacons.includes(t.id) ? '' : 'disabled'}>${t.name}</button>`).join(''); }
$('ports').onclick = e => { const b = e.target.closest('button'); if (!b) return; const t = TOWERS[b.dataset.i]; pl.place(t.x + 2.25, t.y + .1, t.z); av.reset(); sound.play('solve'); setMode('play'); };
function setMode(m) { mode = m; document.body.dataset.mode = m; for (const k in keys) keys[k] = false; stick = [0, 0]; if (m !== 'play') document.exitPointerLock?.(); if (m === 'pause') $('wipe').textContent = '清除进度'; }
function ending() { setMode('end'); const m = Math.floor(save.time / 60), s = Math.floor(save.time % 60); $('endTime').textContent = `${m} 分 ${s} 秒`; $('endSp').textContent = `${count()} / ${W.TOTAL}`; }
const lock = () => { if (!touch) try { const r = $('view').requestPointerLock?.(); r?.catch?.(() => {}); } catch {} };
function start() { sound.start(); sound.play('ui'); if (mode === 'title') { av.reset(); yaw = pl.yaw; } setMode('play'); lock(); store(); }
$('go').onclick = start; $('resume').onclick = start; $('mapX').onclick = start; $('endGo').onclick = start;
$('wipe').onclick = e => { if (e.target.textContent === '清除进度') { e.target.textContent = '确定清除？再点一次'; return; } try { localStorage.removeItem(KEY); } catch {} save = fresh(); boot(); setMode('title'); };
$('snd').onclick = () => { sound.set(!sound.on); $('snd').textContent = sound.on ? '声音：开' : '声音：关'; }; $('bMap').onclick = openMap; $('bPause').onclick = () => mode === 'play' && setMode('pause');

// ---------- 输入 ----------
const keys = {}; let stick = [0, 0], jump = false, drop = false, use = false, near = null, locked = false;
addEventListener('keydown', e => { const c = e.code; if (['Space', 'Tab'].includes(c) && mode === 'play') e.preventDefault(); if (e.repeat) return; if (c === 'Escape') { if (mode === 'play') setMode('pause'); else if (mode === 'pause' || mode === 'map') start(); return; } if (c === 'KeyM') { mode === 'map' ? start() : openMap(); return; } if (mode !== 'play') return; keys[c] = true; if (c === 'Space') jump = true; if (c === 'KeyX' || c === 'ControlLeft') drop = true; if (c === 'KeyE' || c === 'KeyF') use = true; });
addEventListener('keyup', e => keys[e.code] = false); addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
document.addEventListener('pointerlockchange', () => { const l = document.pointerLockElement === $('view'); if (locked && !l && mode === 'play') setMode('pause'); locked = l; });
const turn = (dx, dy, k) => { yaw -= dx * k; pitch = clamp(pitch - dy * k, -1.25, 1.0); lookIdle = 0; }; let drag = false;
if (!touch) { $('view').addEventListener('pointerdown', () => { if (mode === 'play') { drag = true; lock(); } }); addEventListener('pointerup', () => drag = false); addEventListener('mousemove', e => { if (mode === 'play' && (locked || drag)) turn(clamp(e.movementX, -200, 200), clamp(e.movementY, -200, 200), .0024); }); addEventListener('wheel', e => { if (mode === 'play') dist = clamp(dist + Math.sign(e.deltaY) * .6, 3, 10); }, { passive: true }); }
else {
  document.body.classList.add('touch'); let sid = null, lid = null, s0, l0; const el = $('view'), kn = $('knob'), st = $('stick');
  el.addEventListener('pointerdown', e => { if (mode !== 'play') return; try { el.setPointerCapture(e.pointerId); } catch {} if (e.clientX < innerWidth * .45 && sid === null) { sid = e.pointerId; s0 = [e.clientX, e.clientY]; st.style.left = s0[0] + 'px'; st.style.top = s0[1] + 'px'; st.classList.add('on'); } else if (lid === null) { lid = e.pointerId; l0 = [e.clientX, e.clientY]; } });
  el.addEventListener('pointermove', e => { if (e.pointerId === sid) { let x = (e.clientX - s0[0]) / 52, y = (e.clientY - s0[1]) / 52; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } stick = l < .15 ? [0, 0] : [x, -y]; kn.style.transform = `translate(${x * 42}px,${y * 42}px)`; } else if (e.pointerId === lid) { turn(e.clientX - l0[0], e.clientY - l0[1], .0062); l0 = [e.clientX, e.clientY]; } });
  const up = e => { if (e.pointerId === sid) { sid = null; stick = [0, 0]; st.classList.remove('on'); kn.style.transform = ''; } if (e.pointerId === lid) lid = null; }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  $('tJump').addEventListener('pointerdown', () => jump = true); $('tDrop').addEventListener('pointerdown', () => drop = true); const r = $('tRun'); r.addEventListener('pointerdown', e => { r.setPointerCapture(e.pointerId); keys.ShiftLeft = true; }); for (const k of ['pointerup', 'pointercancel']) r.addEventListener(k, () => keys.ShiftLeft = false);
}
$('use').addEventListener('pointerdown', e => { e.preventDefault(); use = true; }); addEventListener('contextmenu', e => e.preventDefault());

// ---------- 每帧 ----------
const at = V(0, 0, 0), tmp = V(0, 0, 0), dir = V(0, 0, 0); let stepPh = 0, stam = 0, miniT = 0, saveT = 0;
function update(dt) {
  save.time += dt; save.day = (save.day + dt / DAY) % 1; lookIdle += dt;
  let f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + stick[1], s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + stick[0]; const l = Math.hypot(f, s); if (l > 1) { f /= l; s /= l; }
  if (touch && lookIdle > 1.2 && l > .3 && pl.state !== 'climb') yaw -= s * dt * .9;
  const sy = Math.sin(yaw), cy = Math.cos(yaw), i = { f, s, x: sy * f - cy * s, z: cy * f + sy * s, jump, drop, sprint: !!(keys.ShiftLeft || keys.ShiftRight) }, n = Math.ceil(dt * 61) || 1; pl.events.length = 0;
  for (let k = 0; k < n; k++) { pl.step(dt / n, i); i.jump = i.drop = false; } jump = drop = false;
  for (const e of pl.events) { if (e === 'respawn') { av.reset(); toast('被海浪送回了岸边'); } sound.play(e); if (e === 'splash') burst(V(pl.pos.x, .2, pl.pos.z), 0xffffff, 40); }
  at.copy(pl.pos); at.y += .9; const sp = Math.hypot(pl.vel.x, pl.vel.z); if (pl.state === 'ground' && sp > 1) { stepPh += dt * sp; if (stepPh > 1.6 + sp * .06) { stepPh = 0; sound.play('step'); } }
  for (const o of spirits) if (o.g.visible && o.g.position.distanceTo(at) < 1.9) { o.g.visible = false; save.spirits.push(o.i); sound.play('spirit'); burst(o.g.position, 0x8fffe0, 40); gain('找到风灵'); }
  puzzles.forEach(o => o.tick(dt)); timerT -= dt; if (timerT <= 0) $('timer').hidden = true;
  near = null; let bd = 9; if (pl.state === 'ground') for (const a of acts) { const d = a.pos.distanceTo(pl.pos); if (d < a.r && d < bd && a.on()) { bd = d; near = a; } }
  $('use').hidden = !near; if (near) $('useTxt').textContent = near.label; if (use && near) { near.fn(); pl.yaw = Math.atan2(near.pos.x - pl.pos.x, near.pos.z - pl.pos.z); } use = false;
  hints(dt); if ((saveT += dt) > 5) { saveT = 0; store(); } if ((miniT += dt) > .05) { miniT = 0; drawMini(); }
  const full = pl.stamina >= pl.maxStamina - .5; stam += ((full ? 0 : 1) - stam) * damp(full ? 4 : 14, dt);
  sound.tick(dt, { speed: pl.vel.length(), air: pl.state === 'glide' || pl.state === 'air' ? 1 : 0, shore: W.sm(14, 1, pl.pos.y), night: world.night > .5 });
}
function camera(dt) {
  if (mode === 'title') { const t = time.value * .025 + 2.3; cam.position.set(Math.cos(t) * 205, 74 + Math.sin(t * 2) * 12, Math.sin(t) * 205 - 10); cam.lookAt(0, 26, -10); if (innerWidth > 760) cam.setViewOffset(innerWidth, innerHeight, -innerWidth * .12, 0, innerWidth, innerHeight); return; }
  if (cam.view) cam.clearViewOffset();
  const g = pl.state === 'glide', h = pl.state === 'swim' ? 1.05 : 1.45; tmp.copy(pl.pos); tmp.y += h; if (tmp.distanceTo(focus) > 12) focus.copy(tmp); focus.x += (tmp.x - focus.x) * damp(22, dt); focus.z += (tmp.z - focus.z) * damp(22, dt); focus.y += (tmp.y - focus.y) * damp(pl.state === 'ground' ? 10 : 18, dt);
  dir.set(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)); const want = dist + (g ? 2.6 : pl.sprinting ? .7 : 0) + (cam.aspect < .8 ? 1 : 0); let d = .5; while (d < want) { const q = W.sdf(focus.x + dir.x * d, focus.y + dir.y * d, focus.z + dir.z * d); if (q < .22) break; d += Math.max(.1, q * .7); } d = clamp(d - .15, .6, want);
  curDist += (d - curDist) * damp(d < curDist ? 30 : 4, dt); cam.position.copy(focus).addScaledVector(dir, curDist); cam.position.y = Math.max(cam.position.y, .35); look.copy(focus); cam.lookAt(look); av.root.visible = curDist > 1;
}
function hud() {
  const el = $('stam'); if (stam < .02 || mode !== 'play') { el.style.opacity = 0; return; }
  tmp.copy(pl.pos); tmp.y += 1.2; tmp.project(cam); el.style.opacity = stam; el.style.transform = `translate(${(tmp.x * .5 + .5) * innerWidth + 46}px,${(-tmp.y * .5 + .5) * innerHeight - 34}px)`; const k = pl.stamina / pl.maxStamina; $('arc').style.strokeDashoffset = 100 - k * 100; $('arc').style.stroke = pl.tired || k < .25 ? '#ff6a4a' : '#ffd24a';
}
let last = 0, slow = 0; function frame(now) {
  requestAnimationFrame(frame); const raw = (now - last) / 1000, dt = Math.min(raw, .05); last = now; if (document.hidden) return; render(dt);
  if (raw < .5) { slow = raw > 1 / 38 ? slow + raw : Math.max(0, slow - raw * .5); if (slow > 2.5 && ratio > .7) { ratio *= .82; slow = 0; size(); } }
}
function render(dt) {
  time.value += dt; const t = time.value; if (mode === 'play') update(dt); if (mode !== 'map' && mode !== 'pause') av.update(dt, pl, t); camera(dt); world.setTime(save.day); world.update(mode === 'title' ? V(0, 30, 0) : pl.pos);
  for (const o of towers) { o.cr.rotation.y = t; o.ring.rotation.set(Math.sin(t) * .5 + 1.2, t * .8, 0); o.cr.position.y = o.ring.position.y = 2.1 + Math.sin(t * 1.4) * .1; } bell.rotation.z = Math.sin(t * 1.6) * .1 * (mode === 'bell' ? 5 : 1);
  for (const o of spirits) if (o.g.visible) { o.g.position.y = o.y + Math.sin(t * 2 + o.i) * .15; o.r.rotation.set(t * 1.3, t, 0); }
  tickSparks(dt); hud(); renderer.render(scene, cam);
}
function boot() { puzzles.forEach(o => { o.sync(); o.left = 0; o.at = 0; o.orbs?.forEach(b => b.visible = false); o.pad?.forEach(q => q.set(o.done())); o.fire?.forEach(q => { q.left = 0; q.f.visible = o.done(); }); }); spirits.forEach(o => o.g.visible = !save.spirits.includes(o.i)); setMax(); pl.stamina = pl.maxStamina; const p = save.pos; if (p) pl.place(p[0], p[1] + .1, p[2], p[3]); else pl.place(W.SPAWN.x, W.height(W.SPAWN.x, W.SPAWN.z) + .1, W.SPAWN.z, W.SPAWN.yaw); yaw = pl.yaw; focus.copy(pl.pos); av.reset(); progress(); $('go').textContent = save.time > 1 ? '继续旅程' : '踏上风屿'; }
function init(d) { load(d?.save); boot(); setMode('title'); $('load').remove(); last = performance.now(); requestAnimationFrame(frame); }
addEventListener('pagehide', store); window.claude?.hot?.snapshot(() => { store(); return { save }; });
window.__fy = { pl, W, render, get save() { return save; }, get mode() { return mode; }, setMode, keys, acts, puzzles, renderer, cam, set yaw(v) { yaw = v; }, set pitch(v) { pitch = v; }, set day(v) { save.day = v; }, set jump(v) { jump = v; }, set use(v) { use = v; }, get near() { return near; } };
if (window.claude?.hot?.ready) window.claude.hot.ready(init); else init(window.claude?.hot?.data);
