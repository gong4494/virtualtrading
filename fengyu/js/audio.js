// 全部声音实时合成：风、海、脚步、提示音、随机生成的五声音阶配乐。
let c, out, wind, windF, sea, echo, nb; const PENTA = [0, 2, 4, 7, 9], f = n => 293.66 * 2 ** (n / 12);
export const sound = {
  on: true,
  start() {
    if (c) return void c.resume(); const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    try { c = new A(); } catch { return; }
    out = c.createGain(); out.gain.value = this.on ? .7 : 0; const cp = c.createDynamicsCompressor(); out.connect(cp).connect(c.destination);
    echo = c.createDelay(1); echo.delayTime.value = .37; const fb = c.createGain(); fb.gain.value = .38; echo.connect(fb).connect(echo); const eg = c.createGain(); eg.gain.value = .45; echo.connect(eg).connect(out);
    nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type, fr) => { const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = nb; s.loop = true; b.type = type; b.frequency.value = fr; g.gain.value = 0; s.connect(b).connect(g).connect(out); s.start(); return [g, b]; };
    [wind, windF] = loop('bandpass', 400); [sea] = loop('lowpass', 420); this.t = 0; this.next = 1.5; this.note = 5;
  },
  set(v) { this.on = v; if (out) out.gain.setTargetAtTime(v ? .7 : 0, c.currentTime, .05); },
  tone(fr, d = .6, v = .15, type = 'sine', at = 0, wet = true) { if (!c) return; const t = c.currentTime + at, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = fr; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(g); g.connect(out); if (wet) g.connect(echo); o.start(t); o.stop(t + d + .05); },
  hiss(fr, d, v, q = 1) { if (!c) return; const t = c.currentTime, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = nb; b.type = 'bandpass'; b.frequency.value = fr; b.Q.value = q; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d); s.connect(b).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + d); },
  play(n) {
    const arp = (a, d = .09, v = .14, ty = 'triangle') => a.forEach((k, i) => this.tone(f(k), 1.1, v, ty, i * d));
    ({ step: () => this.hiss(500 + Math.random() * 400, .07, .1), jump: () => this.hiss(900, .16, .12), land: () => this.hiss(260, .14, .28), landHard: () => this.hiss(180, .25, .5), grab: () => this.hiss(1400, .06, .14), leap: () => this.hiss(1100, .2, .18), mantle: () => this.hiss(700, .2, .13), glide: () => { this.hiss(700, .4, .3, .6); }, fold: () => this.hiss(500, .2, .2), splash: () => this.hiss(800, .7, .5, .4), ui: () => this.tone(f(12), .2, .07), torch: () => { this.hiss(600, .5, .25); this.tone(f(7), .5, .08); }, out: () => this.hiss(300, .4, .2), plate: () => this.tone(f(4), .5, .13, 'triangle'), wrong: () => { this.tone(f(-9), .4, .15, 'triangle'); this.tone(f(-10), .5, .12, 'triangle', .1); }, orb: () => this.tone(f(12 + PENTA[(this.o = ((this.o || 0) + 1) % 5)]), .7, .15, 'triangle'), spirit: () => arp([7, 12, 16, 19]), solve: () => arp([0, 4, 7, 12, 16], .1), beacon: () => { arp([0, 7, 12, 16, 19, 24], .14, .16); this.tone(f(-12), 3, .2); }, bell: () => { [0, 7, 12, 16.1, 24.2].forEach((k, i) => this.tone(f(k), 5 - i * .6, .16)); }, tired: () => this.tone(f(-5), .3, .1, 'triangle') })[n]?.();
  },
  tick(dt, { speed = 0, air = 0, shore = 0, night = 0 }) {
    if (!c || c.state !== 'running') return; const t = c.currentTime; wind.gain.setTargetAtTime(.025 + .035 * Math.sin(this.t * .3) ** 2 + Math.min(.28, speed * .011) * air, t, .2); windF.frequency.setTargetAtTime(330 + speed * 34 * air + 90 * Math.sin(this.t * .7), t, .2); sea.gain.setTargetAtTime(shore * (.1 + .1 * Math.sin(this.t * .8)), t, .3);
    this.t += dt; if (this.t > this.next) { const phrase = Math.random() < .2; this.note = Math.max(0, Math.min(11, this.note + Math.round((Math.random() - .5) * 5))); const k = PENTA[this.note % 5] + 12 * Math.floor(this.note / 5) - (night ? 3 : 0); this.tone(f(k), 2.2, .045, 'triangle'); if (Math.random() < .35) this.tone(f(k - 12), 3, .05); this.next = this.t + (phrase ? 3.5 : [.42, .84, .84, 1.26][Math.random() * 4 | 0]); }
  },
};
