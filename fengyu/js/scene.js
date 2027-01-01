// 画面：天空、海、地形、草、树、建筑、机关模型。
import * as T from '../vendor/three.module.min.js';
import * as W from './world.js';
const { lerp, sm, rng } = W;
export const time = { value: 0 };
const ramp = (() => { const d = new Uint8Array(64 * 4); for (let i = 0; i < 64; i++) { const v = 255 * (.42 + .58 * sm(.5, .6, i / 63)); d.set([v, v, v, 255], i * 4); } const t = new T.DataTexture(d, 64, 1); t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; return t; })();
export const toon = (color, o = {}) => new T.MeshToonMaterial({ color, gradientMap: ramp, ...o });
export const glow = (color, o = {}) => new T.MeshBasicMaterial({ color, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false, ...o });
const canvas = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t; };
export const halo = canvas(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, '#fff'); r.addColorStop(.18, 'rgba(255,255,255,.75)'); r.addColorStop(.5, 'rgba(255,255,255,.18)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
export const sprite = (color, s, o = .9) => { const m = new T.Sprite(new T.SpriteMaterial({ map: halo, color, transparent: true, opacity: o, blending: T.AdditiveBlending, depthWrite: false, fog: false })); m.scale.setScalar(s); return m; };
const NOISE = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return vn(p)*.5+vn(p*2.03+7.)*.27+vn(p*4.1)*.15+vn(p*8.3)*.08;}
vec3 grassCol(vec2 p){float a=vn(p*.018),b=vn(p*.11+9.);vec3 c=mix(vec3(.13,.36,.07),vec3(.36,.52,.10),a*.8+b*.25);return mix(c,vec3(.07,.30,.12),smoothstep(.55,.9,vn(p*.03+31.))*.6);}`;

function terrain() {
  const n = W.N + 1, pos = new Float32Array(n * n * 3), idx = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.set([i * W.CELL - W.HALF, W.H[j * n + i], j * W.CELL - W.HALF], (j * n + i) * 3);
  for (let j = 0; j < W.N; j++) for (let i = 0; i < W.N; i++) { const a = j * n + i; if (Math.max(W.H[a], W.H[a + 1], W.H[a + n], W.H[a + n + 1]) < -9) continue; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const m = toon(0xffffff);
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;varying vec3 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position;vG=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;varying vec3 vG;' + NOISE).replace('#include <color_fragment>', `
      vec3 N0=normalize(vG);float nz=vn(vP.xz*.35)*.6+vn(vP.xz*1.7)*.4;
      vec3 gr=grassCol(vP.xz);
      float side=abs(N0.x)>abs(N0.z)?vP.z:vP.x;
      float st=vn(vec2(side*.05,vP.y*.55))*.6+vn(vec2(side*.35,vP.y*1.6))*.4;
      vec3 rk=mix(vec3(.30,.27,.27),vec3(.66,.58,.48),smoothstep(.25,.75,st));
      rk*=.82+.3*smoothstep(.3,.7,vn(vec2(side*.9,vP.y*.22)));
      rk=mix(rk,gr*.9,smoothstep(.62,.8,vn(vec2(side*.13,vP.y*.13)+4.))*.55);
      vec3 sd=mix(vec3(.80,.68,.45),vec3(.92,.82,.60),nz);sd=mix(sd*.55,sd,smoothstep(-.3,.9,vP.y));
      float rocky=smoothstep(.80,.70,N0.y+(nz-.5)*.12);
      vec3 cc=mix(sd,gr,smoothstep(1.7,2.7,vP.y+(nz-.5)*1.6));
      cc=mix(cc,vec3(.50,.40,.24),smoothstep(.72,.86,vn(vP.xz*.07+60.))*step(2.7,vP.y)*.55);
      diffuseColor.rgb=mix(cc,rk,rocky);`);
  };
  const mesh = new T.Mesh(g, m); mesh.receiveShadow = mesh.castShadow = true; return mesh;
}

function merge(list) { // [geometry, matrix]
  const P = [], N = [], U = [];
  for (const [g0, m] of list) { const g = g0.index ? g0.toNonIndexed() : g0.clone(); g.applyMatrix4(m); P.push(g.attributes.position.array); N.push(g.attributes.normal.array); U.push(g.attributes.uv.array); }
  const cat = a => { const o = new Float32Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(cat(P), 3)); g.setAttribute('normal', new T.BufferAttribute(cat(N), 3)); g.setAttribute('uv', new T.BufferAttribute(cat(U), 2)); return g;
}
const mat4 = (x, y, z, ry = 0, s = 1) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), ry), new T.Vector3(s, s, s));
const scaleUV = (g, f) => { const u = g.attributes.uv; for (let i = 0; i < u.count; i++) { const [a, b] = f(i); u.setXY(i, u.getX(i) * a, u.getY(i) * b); } return g; };

function mossy(m, amt = .75) { // 朝上的面长草
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;varying vec3 vG;').replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
      vec4 wp=modelMatrix*instanceMatrix*vec4(position,1.);vG=mat3(instanceMatrix)*normal;
      #else
      vec4 wp=modelMatrix*vec4(position,1.);vG=normal;
      #endif
      vP=wp.xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;varying vec3 vG;' + NOISE).replace('#include <map_fragment>', `#include <map_fragment>
      float k0=vn(vP.xz*.9+vP.y)*.6+vn(vP.xz*3.1)*.4;diffuseColor.rgb*=.86+.25*k0;
      diffuseColor.rgb=mix(diffuseColor.rgb,grassCol(vP.xz),smoothstep(.55,.8,normalize(vG).y+(k0-.5)*.7)*${amt.toFixed(2)});`);
  };
  return m;
}
const brick = canvas(256, 256, (g) => {
  g.fillStyle = '#8d8478'; g.fillRect(0, 0, 256, 256); const r = rng(5);
  for (let j = 0; j < 4; j++) for (let i = -1; i < 3; i++) { const x = i * 128 + (j % 2) * 64, y = j * 64, v = 205 + r() * 38; g.fillStyle = `rgb(${v},${v - 9},${v - 26})`; g.beginPath(); g.roundRect(x + 3, y + 3, 122, 58, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(x + 8, y + 5, 112, 5); g.fillStyle = 'rgba(70,55,60,.14)'; g.fillRect(x + 8, y + 52, 112, 7); for (let k = 0; k < 5; k++) { g.fillStyle = `rgba(90,75,75,${.05 + r() * .1})`; g.beginPath(); g.ellipse(x + 15 + r() * 95, y + 12 + r() * 38, 3 + r() * 9, 2 + r() * 4, r() * 3, 0, 7); g.fill(); } }
});
brick.wrapS = brick.wrapT = T.RepeatWrapping;

function buildings(scene) {
  const L = { stone: [], trim: [], grass: [], rock: [] };
  for (const p of W.prims) {
    if (!L[p.mat]) continue; let g;
    if (p.t === 'cyl') { const seg = p.r > 1 ? 40 : 12; g = new T.CylinderGeometry(p.r, p.r, p.h * 2, seg); const side = (seg + 1) * 2; scaleUV(g, i => i < side ? [Math.max(1, Math.round(p.r * 6.28 / 2)), p.h * 2 / 1.7] : [p.r, p.r]); }
    else if (p.t === 'box') { g = new T.BoxGeometry(p.hx * 2, p.hy * 2, p.hz * 2); const d = [[p.hz, p.hy], [p.hz, p.hy], [p.hx, p.hz], [p.hx, p.hz], [p.hx, p.hy], [p.hx, p.hy]]; scaleUV(g, i => { const q = d[i >> 2]; return [q[0], q[1] * 2 / 1.7]; }); }
    else { g = new T.SphereGeometry(p.r, 24, 16); const a = g.attributes.position; for (let i = 0; i < a.count; i++) { const k = 1 + (W.noise(a.getX(i) * .6 + 50, a.getY(i) * .6 + a.getZ(i) * .4 + 50) - .5) * .35; a.setXYZ(i, a.getX(i) * k, a.getY(i) < 0 ? a.getY(i) * 1.6 * k : a.getY(i), a.getZ(i) * k); } g.computeVertexNormals(); }
    L[p.mat].push([g, mat4(p.x, p.y, p.z, p.yaw || 0)]);
    if (p.t === 'cyl' && p.r > 2.5 && p.mat === 'stone') for (const e of [p.h - .22, -p.h + 1.3]) L.trim.push([scaleUV(new T.CylinderGeometry(p.r + .1, p.r + .1, .4, 40, 1), () => [14, .25]), mat4(p.x, p.y + e, p.z)]);
  }
  const M = { stone: mossy(toon(0xe2d6c0, { map: brick }), .8), trim: toon(0x6fa3a0, { map: brick }), grass: mossy(toon(0x9a8a78), 1), rock: toon(0x8b7d74) };
  for (const k in L) { const m = new T.Mesh(merge(L[k]), M[k]); m.castShadow = m.receiveShadow = true; scene.add(m); }
}

function nature(scene) {
  const inst = (g, m, list, f, col) => { const q = new T.InstancedMesh(g, m, list.length); list.forEach((t, i) => { q.setMatrixAt(i, f(t)); if (col) q.setColorAt(i, col(t, i)); }); q.castShadow = q.receiveShadow = true; q.frustumCulled = false; scene.add(q); return q; };
  const rg = new T.IcosahedronGeometry(1, 3), a = rg.attributes.position, v = new T.Vector3();
  for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i); const k = .9 + Math.round(W.noise(v.x * 1.6 + 9, v.y * 1.6 + v.z * 1.3 + 9) * 5) / 5 * .22; v.multiplyScalar(k); a.setXYZ(i, v.x, v.y * .92, v.z); } rg.computeVertexNormals();
  inst(rg, mossy(toon(0xa89c90), .85), W.rocks, t => mat4(t.x, t.y, t.z, t.a, t.r));
  const trunk = [[new T.CylinderGeometry(.16, .34, 3.4, 8), mat4(0, 1.5, 0)]];
  for (let i = 0; i < 3; i++) { const m = new T.Matrix4().makeRotationY(i * 2.1).multiply(new T.Matrix4().makeTranslation(.45, 3, 0)).multiply(new T.Matrix4().makeRotationZ(-.65)); trunk.push([new T.CylinderGeometry(.06, .13, 1.7, 6), m]); }
  inst(merge(trunk), toon(0x7a5a48), W.trees, t => mat4(t.x, t.y, t.z, t.a, t.s));
  // 树冠：面片朝外分布，法线取自球心，得到柔和的块状明暗
  const leaf = canvas(128, 128, (g) => { const r = rng(3); for (let i = 0; i < 46; i++) { const q = Math.sqrt(r()) * 48, an = r() * 6.28; g.save(); g.translate(64 + Math.cos(an) * q, 64 + Math.sin(an) * q); g.rotate(r() * 6.28); const c = 205 + r() * 50; g.fillStyle = `rgb(${c},${c},${c})`; g.beginPath(); g.ellipse(0, 0, 13, 6.5, 0, 0, 7); g.fill(); g.restore(); } });
  const crown = (blobs, per, size) => {
    const P = [], N = [], U = [], R = rng(11), q = new T.Quaternion(), e = new T.Euler(), c = new T.Vector3(), o = new T.Vector3();
    for (const [bx, by, bz, br] of blobs) for (let i = 0; i < per; i++) {
      const y = 1 - 2 * (i + .5) / per, rr = Math.sqrt(1 - y * y), an = i * 2.39996; o.set(Math.cos(an) * rr, y, Math.sin(an) * rr); c.set(bx, by, bz).addScaledVector(o, br * (.78 + R() * .2));
      q.setFromEuler(e.set(R() * 6.3, R() * 6.3, R() * 6.3)); const s = size * br * (.8 + R() * .4);
      const k = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new T.Vector3(x * s, z * s, 0).applyQuaternion(q).add(c));
      const nn = o.clone().multiplyScalar(.8).add(new T.Vector3(bx, by - blobs[0][1], bz).multiplyScalar(.3)).add(new T.Vector3(0, .25, 0)).normalize();
      for (const t of [0, 1, 2, 0, 2, 3]) { P.push(...k[t].toArray()); N.push(...nn.toArray()); U.push(t === 1 || t === 2 ? 1 : 0, t > 1 ? 1 : 0); }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); return g;
  };
  const lm = toon(0xffffff, { map: leaf, alphaTest: .45, side: T.DoubleSide });
  lm.onBeforeCompile = s => {
    s.uniforms.uT = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;').replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat q0=instanceMatrix[3].x+instanceMatrix[3].z;transformed.x+=sin(uT*1.3+q0+position.y*.8)*.05*position.y*.3;transformed.y+=sin(uT*2.1+position.x*3.+q0)*.03;');
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;'); // 不随背面翻转
  };
  const pal = { g: [0x5c9a2c, 0x74ad34, 0x489040, 0x8cb83c], y: [0xf0b43a, 0xf6c94e, 0xe88f3c, 0xf2a8a0] }, col = new T.Color(), pick = (t, i) => col.setHex((t.gold ? pal.y : pal.g)[i % 4]);
  const cr = crown([[0, 4.4, 0, 1.7], [1.15, 3.7, .3, 1.15], [-1, 3.8, .7, 1.2], [-.1, 3.7, -1.2, 1.15]], 30, .5);
  inst(cr, lm, W.trees, t => mat4(t.x, t.y, t.z, t.a, t.s), pick);
  const bm = inst(crown([[0, .5, 0, 1], [.9, .3, .2, .7]], 22, .5), lm, W.bushes, t => mat4(t.x, t.y, t.z, t.a, t.s), pick); bm.castShadow = false;
}

function heightTex() {
  const n = W.N + 1, d = new Uint16Array(n * n * 4), h = T.DataUtils.toHalfFloat;
  for (let i = 0; i < n * n; i++) { d[i * 4] = h(W.H[i]); d[i * 4 + 1] = h(W.NY[i]); d[i * 4 + 3] = h(1); }
  const t = new T.DataTexture(d, n, n, T.RGBAFormat, T.HalfFloatType); t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; return t;
}
const HUV = `vec2 huv(vec2 p){return (p+${W.HALF.toFixed(1)})/${W.CELL.toFixed(1)}/${(W.N + 1).toFixed(1)}+.5/${(W.N + 1).toFixed(1)};}`;
function grass(tex, count, S) {
  const B = [], R = rng(21);
  for (let b = 0; b < 4; b++) { const a = b * 1.7, x = Math.cos(a) * .16 * b * .7, z = Math.sin(a) * .16 * b * .7, c = Math.cos(a * 2) * .035, s = Math.sin(a * 2) * .035, h = .75 + R() * .35; B.push([x - c, 0, z - s], [x + c, 0, z + s], [x - c * .7, h * .5, z - s * .7], [x - c * .7, h * .5, z - s * .7], [x + c, 0, z + s], [x + c * .7, h * .5, z + s * .7], [x - c * .7, h * .5, z - s * .7], [x + c * .7, h * .5, z + s * .7], [x, h, z]); }
  const g = new T.InstancedBufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(B.flat(), 3)); g.setAttribute('normal', new T.Float32BufferAttribute(B.flatMap(() => [0, 1, 0]), 3));
  const o = new Float32Array(count * 4); for (let i = 0; i < count; i++) o.set([R() * S, R() * S, R(), R() * 6.28], i * 4); g.setAttribute('aO', new T.InstancedBufferAttribute(o, 4)); g.instanceCount = count;
  const m = toon(0xffffff, { side: T.DoubleSide }), u = { uT: time, uC: { value: new T.Vector3() }, uH: { value: tex } };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aO;uniform float uT;uniform vec3 uC;uniform sampler2D uH;varying vec3 vGc;${NOISE}${HUV}`).replace('#include <begin_vertex>', `
      vec2 w0=mod(aO.xy-uC.xz,${S.toFixed(1)})-${(S / 2).toFixed(1)}+uC.xz;vec4 hh=texture2D(uH,huv(w0));
      float ds=length(w0-uC.xz);float den=vn(w0*.09);
      float sc=(.32+aO.z*.42)*(.6+den*.8)*smoothstep(${(S * .5).toFixed(1)},${(S * .33).toFixed(1)},ds)*smoothstep(2.3,3.3,hh.x)*smoothstep(.76,.86,hh.y)*step(.2,den+aO.z*.5);
      sc*=step(vn(w0*.07+60.),.78);
      float ca=cos(aO.w),sa=sin(aO.w);vec3 transformed=vec3(position.x*ca-position.z*sa,position.y,position.x*sa+position.z*ca)*vec3(1.15,sc*1.25,1.15);if(sc<.05)transformed*=0.;
      float bend=position.y*position.y;float gust=vn(w0*.06-vec2(uT*.9,uT*.5));
      vec2 wd=vec2(.8,.5)*(.06+gust*.42)+.05*vec2(sin(uT*3.+aO.w*5.),cos(uT*2.6+aO.w*7.));
      vec2 away=w0-uC.xz;float pr=smoothstep(1.,.15,length(away))*step(abs(hh.x-uC.y),1.2);wd+=normalize(away+1e-4)*pr*.7;
      transformed.xz+=wd*bend*sc*1.6;transformed.y-=pr*bend*sc*.5;
      transformed+=vec3(w0.x,hh.x-.04,w0.y);
      vGc=grassCol(w0)*(.72+position.y*.75)+vec3(.10,.10,.02)*gust*position.y;
      float fl=fract(aO.z*91.7);if(fl<.045&&position.y>.6)vGc=fl<.02?vec3(1.,.95,.8):(fl<.033?vec3(1.,.62,.25):vec3(.62,.66,1.));`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGc;').replace('#include <color_fragment>', 'diffuseColor.rgb=vGc;').replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;');
  };
  const mesh = new T.Mesh(g, m); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.u = u; return mesh;
}
const SKYF = `uniform vec3 uTop,uHor,uSun;uniform float uNight,uT;
  vec3 sky(vec3 d){float y=max(d.y,0.);vec3 c=mix(uHor,uTop,pow(smoothstep(0.,.62,y),.65));float s=max(dot(d,uSun),0.);c+=vec3(1.,.72,.4)*(pow(s,6.)*.16+pow(s,90.)*.35)*(1.-uNight);return c;}`;
function skyDome(u) {
  const m = new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, fog: false, uniforms: u, vertexShader: 'varying vec3 vD;void main(){vD=position;vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.);gl_Position=p.xyww;}',
    fragmentShader: `varying vec3 vD;${SKYF}${NOISE}void main(){vec3 d=normalize(vD);vec3 c=sky(d);
      float s=dot(d,uSun);c=mix(c,vec3(1.,.97,.86),smoothstep(.9991,.9995,s)*(1.-uNight));
      float mo=dot(d,normalize(vec3(-uSun.x,abs(uSun.y)+.25,-uSun.z)));c+=vec3(.25,.35,.6)*pow(max(mo,0.),60.)*uNight;c=mix(c,vec3(.95,.97,1.),smoothstep(.9990,.9994,mo)*uNight);
      if(uNight>.02&&d.y>0.){vec3 q=floor(d*130.);float r=fract(sin(dot(q,vec3(12.9,78.2,37.7)))*43758.5);vec3 f=fract(d*130.)-.5;c+=step(.985,r)*smoothstep(.32,.0,length(f))*uNight*(.6+.4*sin(uT*2.+r*900.));}
      if(d.y>.015){vec2 p=d.xz/(d.y+.16)*1.25+vec2(uT*.006,uT*.002);float n=fb(p*1.5);float a=smoothstep(.52,.60,n)*smoothstep(.015,.16,d.y);float n2=fb(p*1.5+uSun.xz*.12);float li=smoothstep(.02,-.10,n2-n+.01);
        vec3 lit=mix(vec3(1.05),uHor*1.25+.08,.28),sh=mix(uHor,uTop,.35)*1.02+.05;lit=mix(lit,uHor*1.5+.03,uNight);c=mix(c,mix(sh,lit,clamp(li+smoothstep(.72,.56,n)*.6,0.,1.)),a*.92);}
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,
  });
  const s = new T.Mesh(new T.SphereGeometry(500, 32, 20), m); s.frustumCulled = false; s.renderOrder = -10; return s;
}
function water(u, tex) {
  const m = new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { ...u, uH: { value: tex }, uL: { value: 1 }, uFog: { value: new T.Vector2(150, 900) } }, vertexShader: 'varying vec3 vP;void main(){vec4 w=modelMatrix*vec4(position,1.);vP=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `varying vec3 vP;uniform sampler2D uH;uniform float uL;uniform vec2 uFog;${SKYF}${NOISE}${HUV}void main(){
      vec2 p=vP.xz;float e=max(abs(p.x),abs(p.y));float h=e<254.?texture2D(uH,huv(p)).r:-16.;h=mix(h,-16.,smoothstep(225.,254.,e));float dp=max(-h,0.);
      float a=vn(p*.25+uT*.35),b=vn(p*.6-uT*.5+7.),f=vn(p*1.4+vec2(uT*.7,-uT*.4));vec3 V=normalize(cameraPosition-vP);float dist=length(cameraPosition-vP);
      float k=1./(1.+dist*.012);vec3 N=normalize(vec3((a-.5)*.35*k+(b-.5)*.3*k,1.,(f-.5)*.3*k+(b-a)*.25*k));
      vec3 c=mix(vec3(.28,.80,.72),vec3(.06,.48,.62),smoothstep(0.,5.,dp));c=mix(c,vec3(.02,.20,.42),smoothstep(4.,15.,dp))*uL;
      float fr=.04+.72*pow(1.-max(dot(N,V),0.),4.);vec3 r=reflect(-V,N);r.y=abs(r.y);c=mix(c,sky(r),fr);
      float sp=pow(max(dot(r,uSun),0.),240.);c+=vec3(1.,.9,.7)*smoothstep(.25,.6,sp)*(1.-uNight)*.9;
      c+=vec3(.12)*smoothstep(.70,.78,a*.5+b*.5)*k*uL;
      float w=sin(dp*3.4+uT*1.5+a*4.);float fo=smoothstep(.55,.9,w*(.6+f*.7))*smoothstep(2.1,.3,dp)+smoothstep(.34,.12,dp+(f-.5)*.25);
      c=mix(c,vec3(1.)*(.25+.75*uL),clamp(fo,0.,1.)*.85);float al=clamp(.45+dp*.22,0.,.97);al=max(al,clamp(fo,0.,1.)*.9);
      float fg=smoothstep(uFog.x,uFog.y,dist);c=mix(c,uHor,fg);al=mix(al,1.,fg);gl_FragColor=vec4(c,al);
      #include <colorspace_fragment>
    }`,
  });
  const s = new T.Mesh(new T.CircleGeometry(1400, 48).rotateX(-Math.PI / 2), m); s.renderOrder = 1; return s;
}
const beamMat = (color, o = .5) => new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { c: { value: new T.Color(color) }, o: { value: o }, uT: time }, vertexShader: 'varying vec2 vU;varying float vF;void main(){vU=uv;vec4 v=modelViewMatrix*vec4(position,1.);vF=.18+.82*smoothstep(6.,45.,length(v.xz));gl_Position=projectionMatrix*v;}', fragmentShader: 'varying vec2 vU;varying float vF;uniform vec3 c;uniform float o,uT;void main(){float s=.65+.35*sin(vU.x*25.+uT*1.5)*sin(vU.y*18.-uT*3.);gl_FragColor=vec4(c*s,pow(1.-vU.y,1.6)*o*vF);}' });
export function beam(color, r, h, o) { const g = new T.CylinderGeometry(r, r, h, 20, 1, true); g.translate(0, h / 2, 0); const m = new T.Mesh(g, beamMat(color, o)); m.renderOrder = 3; return m; }
function updraft(w) {
  const n = 90, P = [], A = [], R = rng(w.x + 500), h = w.y1 - w.y0;
  for (let i = 0; i < n; i++) { const a = R() * 6.28, r = Math.sqrt(R()) * w.r, x = Math.cos(a) * r, z = Math.sin(a) * r, y = R() * h, l = 1.5 + R() * 3, s = .05; for (const [q, k] of [[-s, 0], [s, 0], [0, 1]]) { P.push(x + q * Math.cos(a + 1.57), y + k * l, z + q * Math.sin(a + 1.57)); A.push(y); } }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('aY', new T.Float32BufferAttribute(A, 1));
  const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { uT: time, h: { value: h } }, vertexShader: 'attribute float aY;varying float vA;uniform float uT,h;void main(){vec3 p=position;float y=mod(aY+uT*9.,h);p.y+=y-aY;float a=uT*.7+y*.05;p.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.xz;vA=smoothstep(0.,4.,y)*smoothstep(h,h*.75,y);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}', fragmentShader: 'varying float vA;void main(){gl_FragColor=vec4(.75,1.,.95,vA*.55);}' });
  const s = new T.Mesh(g, m); s.position.set(w.x, w.y0, w.z); s.frustumCulled = false; s.renderOrder = 2;
  s.add(Object.assign(beam(0x8fffe8, w.r, h, .10), { renderOrder: 2 })); return s;
}
function pollen(n) {
  const R = rng(8), P = []; for (let i = 0; i < n; i++) P.push(R() * 40, R() * 16, R() * 40);
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); const u = { uT: time, c: { value: new T.Vector3() }, n: { value: 0 } };
  const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: u, vertexShader: 'uniform float uT,n;uniform vec3 c;varying float a;void main(){vec3 s=vec3(40.,16.,40.);vec3 p=mod(position+vec3(uT*1.1,sin(uT*.4+position.x)*1.2,uT*.6)-c,s)-s*.5+c;a=(.35+n*.65)*(.5+.5*sin(uT*2.+position.z*9.));vec4 v=viewMatrix*vec4(p,1.);gl_Position=projectionMatrix*v;gl_PointSize=min(7.,(34.+n*30.)/-v.z);}', fragmentShader: 'varying float a;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(1.,.95,.62,smoothstep(.5,.1,d)*a);}' });
  const p = new T.Points(g, m); p.frustumCulled = false; p.u = u; p.renderOrder = 4; return p;
}
function birds() {
  const g = new T.Group(), m = new T.MeshBasicMaterial({ color: 0xfdfaf2, side: T.DoubleSide }), w = new T.BufferGeometry(); w.setAttribute('position', new T.Float32BufferAttribute([0, 0, .18, 1, 0, -.15, 0, 0, -.2], 3));
  for (let i = 0; i < 14; i++) { const b = new T.Group(), l = new T.Mesh(w, m), r = new T.Mesh(w, m); r.scale.x = -1; b.add(l, r); b.k = i; b.scale.setScalar(.8); g.add(b); }
  g.tick = t => g.children.forEach(b => { const q = b.k % 2, R = 26 + b.k * 3.1, a = t * (.16 + .004 * b.k) + b.k * .5, x = q ? 72 : 120, z = q ? 120 : -66; b.position.set(x + Math.cos(a) * R, 40 + b.k * 1.3 + Math.sin(t * .5 + b.k) * 3, z + Math.sin(a) * R); b.rotation.y = -a; const f = Math.sin(t * 7 + b.k) * (.25 + .35 * (Math.sin(t * .6 + b.k * 2) > 0)); b.children[0].rotation.z = f; b.children[1].rotation.z = -f; });
  return g;
}

// 昼夜关键帧：[时刻, 天顶, 地平线, 阳光色, 阳光强度, 环境光天, 环境光地, 环境强度]
const KEY = [
  [0, 0x0a1838, 0x24406c, 0x8fb0ff, 1.0, 0x5a78c0, 0x2c3858, 1.5], [.20, 0x16264f, 0x4a5a8a, 0x9fb4f0, .8, 0x6878b8, 0x3a4060, 1.5],
  [.26, 0x4a74b8, 0xffb78a, 0xffb070, 2.0, 0xb0a8d0, 0x705a58, 1.6], [.34, 0x2f86dc, 0xbfe2ee, 0xffe9c4, 3.3, 0xbcd8f4, 0x8a8a62, 1.7],
  [.60, 0x2a7ed8, 0xc4e6f0, 0xfff0d2, 3.4, 0xc0dcf6, 0x8a8a62, 1.7], [.70, 0x3f78c4, 0xffdca0, 0xffc880, 3.0, 0xc8c0d8, 0x806a52, 1.6],
  [.76, 0x3a4a8c, 0xff9466, 0xff8a58, 2.0, 0xa890c0, 0x604858, 1.5], [.82, 0x152450, 0x4a4c80, 0x90a4e8, .8, 0x6070b0, 0x343a5c, 1.5], [1, 0x0a1838, 0x24406c, 0x8fb0ff, 1.0, 0x5a78c0, 0x2c3858, 1.5]];
const c1 = new T.Color(), c2 = new T.Color();

export function createScene(low) {
  const scene = new T.Scene(), tex = heightTex(); scene.fog = new T.Fog(0xffffff, 130, 900);
  const su = { uTop: { value: new T.Color() }, uHor: { value: new T.Color() }, uSun: { value: new T.Vector3(0, 1, 0) }, uNight: { value: 0 }, uT: time };
  const sun = new T.DirectionalLight(0xffffff, 3), hemi = new T.HemisphereLight(0xffffff, 0x888866, 1.6); scene.add(sun, sun.target, hemi);
  sun.castShadow = true; sun.shadow.mapSize.setScalar(low ? 1024 : 2048); const D = 46; Object.assign(sun.shadow.camera, { left: -D, right: D, top: D, bottom: -D, near: 1, far: 260 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .09;
  const sea = water(su, tex), gr = grass(tex, low ? 9000 : 30000, low ? 46 : 72), po = pollen(low ? 60 : 130), bd = birds();
  scene.add(skyDome(su), terrain(), sea, gr, po, bd); buildings(scene); nature(scene);
  const ups = W.UPDRAFTS.map(w => { const m = updraft(w); scene.add(m); return m; });
  const api = {
    scene, sun, ups, night: 0,
    setTime(t) {
      t = ((t % 1) + 1) % 1; let i = 0; while (KEY[i + 1][0] < t) i++; const A = KEY[i], B = KEY[i + 1], k = (t - A[0]) / (B[0] - A[0]), mix = (o, n) => o.setHex(A[n]).lerp(c1.setHex(B[n]), k);
      mix(su.uTop.value, 1); mix(su.uHor.value, 2); mix(sun.color, 3); sun.intensity = lerp(A[4], B[4], k); mix(hemi.color, 5); mix(hemi.groundColor, 6); hemi.intensity = lerp(A[7], B[7], k);
      scene.fog.color.copy(su.uHor.value); const a = (t - .25) * Math.PI * 2, d = su.uSun.value.set(Math.cos(a) * .8, Math.sin(a), .45).normalize();
      const nt = api.night = su.uNight.value = sm(.06, -.12, d.y); sea.material.uniforms.uL.value = lerp(1, .28, nt); po.u.n.value = nt;
      api.dir = (api.dir || new T.Vector3()).copy(d); if (d.y < 0) api.dir.set(-d.x, Math.abs(d.y) + .25, -d.z); api.dir.y = Math.max(api.dir.y, .22); api.dir.normalize();
    },
    update(p) {
      const q = 92 / sun.shadow.mapSize.x * 4, x = Math.round(p.x / q) * q, y = Math.round(p.y / q) * q, z = Math.round(p.z / q) * q;
      sun.target.position.set(x, y, z); sun.position.set(x, y, z).addScaledVector(api.dir, 130); gr.u.uC.value.copy(p); po.u.c.value.copy(p); bd.tick(time.value); ups.forEach((m, i) => m.visible = W.UPDRAFTS[i].on !== false);
    },
  };
  return api;
}

export function mapCanvas() {
  const n = W.N + 1, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, h = W.H[k], s = W.NY[k], l = W.H[k] - W.H[Math.max(0, k - n - 1)]; let r, a, b;
    if (h < 0) { const q = sm(-10, 0, h); r = lerp(52, 128, q); a = lerp(112, 196, q); b = lerp(150, 196, q); } else if (s < .7) { r = 148; a = 132; b = 118; } else if (h < 2.4) { r = 236; a = 216; b = 168; } else { const q = Math.min(1, h / 62); r = lerp(132, 226, q); a = lerp(172, 214, q); b = lerp(92, 152, q); }
    const e = h < 0 ? 0 : W.clamp(l * 9, -42, 34); im.data.set([r + e, a + e, b + e, 255], k * 4);
  }
  g.putImageData(im, 0, 0); return c;
}
