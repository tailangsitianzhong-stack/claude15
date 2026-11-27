// 咆哮・足音・変身の音（Web Audio の合成音。録音素材は使わない）。ユーザーが操作した後でないと鳴らない。
let ctx = null;
function ac() {
  try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); } catch { ctx = null; }
  return ctx;
}
function noiseBuf(c, sec) {
  const b = c.createBuffer(1, Math.floor(c.sampleRate * sec), c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
// 咆哮: 低いうなり（のこぎり波 + 震え）に、息のノイズを口の形（フォルマント）で通す。音程は上がってから下がる
export function roar(duration = 1.8, volume = 0.9) {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime, master = c.createGain();
  master.gain.setValueAtTime(0.0001, t0);
  master.gain.exponentialRampToValueAtTime(volume, t0 + 0.25);
  master.gain.setValueAtTime(volume, t0 + duration * 0.65);
  master.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800; lp.Q.value = 0.8;
  master.connect(lp); lp.connect(c.destination);
  for (const [type, f0, f1, g] of [['sawtooth', 70, 48, 0.5], ['square', 35, 24, 0.5], ['sawtooth', 142, 95, 0.18]]) {
    const o = c.createOscillator(), og = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0 * 0.7, t0); o.frequency.exponentialRampToValueAtTime(f0, t0 + 0.4); o.frequency.exponentialRampToValueAtTime(f1, t0 + duration);
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 26; lg.gain.value = f0 * 0.05; lfo.connect(lg); lg.connect(o.frequency); lfo.start(t0); lfo.stop(t0 + duration);
    og.gain.value = g; o.connect(og); og.connect(master); o.start(t0); o.stop(t0 + duration);
  }
  const n = c.createBufferSource(); n.buffer = noiseBuf(c, duration);
  for (const [fq, q, g] of [[420, 4, 0.5], [900, 5, 0.35], [2200, 6, 0.12]]) {
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(fq * 0.7, t0); bp.frequency.linearRampToValueAtTime(fq, t0 + 0.5); bp.Q.value = q;
    const gg = c.createGain(); gg.gain.value = g; n.connect(bp); bp.connect(gg); gg.connect(master);
  }
  n.start(t0); n.stop(t0 + duration);
}
// 足音（ずしん）
export function stomp(strength = 1) {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime, g = c.createGain();
  g.gain.setValueAtTime(0.7 * strength, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
  const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(70, t0); o.frequency.exponentialRampToValueAtTime(32, t0 + 0.3);
  o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + 0.4);
  const n = c.createBufferSource(); n.buffer = noiseBuf(c, 0.2);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
  const ng = c.createGain(); ng.gain.setValueAtTime(0.5 * strength, t0); ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
  n.connect(lp); lp.connect(ng); ng.connect(c.destination); n.start(t0);
}
// 変身: ためる音（上がっていく唸り）と、弾ける音
export function charge(duration = 1.1) {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime, g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.35, t0 + duration);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration + 0.12);
  const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(60, t0); o.frequency.exponentialRampToValueAtTime(520, t0 + duration);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(200, t0); lp.frequency.exponentialRampToValueAtTime(3000, t0 + duration);
  o.connect(lp); lp.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + duration + 0.15);
}
export function burst() {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime, n = c.createBufferSource(); n.buffer = noiseBuf(c, 0.6);
  const bp = c.createBiquadFilter(); bp.type = 'lowpass'; bp.frequency.setValueAtTime(5000, t0); bp.frequency.exponentialRampToValueAtTime(200, t0 + 0.5);
  const g = c.createGain(); g.gain.setValueAtTime(0.8, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
  n.connect(bp); bp.connect(g); g.connect(c.destination); n.start(t0);
  const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(110, t0); o.frequency.exponentialRampToValueAtTime(28, t0 + 0.5);
  const og = c.createGain(); og.gain.setValueAtTime(0.9, t0); og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
  o.connect(og); og.connect(c.destination); o.start(t0); o.stop(t0 + 0.65);
}
