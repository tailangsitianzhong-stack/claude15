// 変身の演出（キャラ ⇄ ティラノ）。
//
//  キャラ → ティラノ（約 4.4 秒）
//    ためる  0.0–1.0 : 屈み込み、エネルギーの粒が胸へ集まる。光が強まり、地面にひびが走る。画面が暗くなり、カメラが寄る
//    弾ける  1.0–1.45: 閃光。キャラのブロックが数千個の立方体になって四方へ飛び散る（シャツの欠片も）
//    再構成  1.45–2.75: 立方体が渦を巻きながら、ティラノの体表の位置へ吸い込まれ、輪郭を作る（体の大きさも膨らむ）
//    実体化  2.0–3.0 : 本物のメッシュが、境目を光らせながら胸から外へ広がって現れる。立方体は縮んで消える
//    咆哮    3.0–4.4 : 衝撃波・砂煙・地面のひび・画面の揺れ
//  ティラノ → キャラ（約 1.6 秒）: 閃光、ティラノが溶け、立方体が人の形へ集まって、キャラが現れる
import * as THREE from 'three';
import { dissolve } from './Dissolve.js';
import { REX_SCALE } from './Rex.js';
import * as Sound from './RexAudio.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const eio = (x) => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const eout = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const eback = (x) => { x = clamp(x, 0, 1); const c1 = 1.6, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
let seed = 4242;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

const N_CUBES = 2600;
let dotTex = null;
function softDot() {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return (dotTex = new THREE.CanvasTexture(c));
}
const FWD = { charge: 1.0, burst: 1.45, form: 2.75, reveal0: 2.0, reveal1: 3.0, roar: 3.0, end: 4.5 };
const REV = { dissolve: 0.55, gather: 1.25, end: 1.7 };

export class Transformation {
  /**
   * @param o { scene, human(createCharacter の返り値), rex(createRex), anim(RexAnimator), lights: [{light, base}], flashEl }
   */
  constructor(o) {
    Object.assign(this, o);
    this.active = false;
    this.mode = null; // 'forward' | 'reverse'
    this.t = 0;
    this.cam = { shake: 0, fov: 0, dist: 1, goal: null, dim: 1 }; // goal: カメラの基準の距離の目標（null = そのまま） // カメラと光への影響（main が毎フレーム読む）
    this.group = new THREE.Group(); this.group.name = 'TransformFx'; this.scene.add(this.group);

    // ---- 立方体の群れ ----
    this.cubes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 }), N_CUBES);
    this.cubes.frustumCulled = false; this.cubes.castShadow = false; this.cubes.visible = false;
    this.cubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cubes.setColorAt(0, new THREE.Color()); // instanceColor を確保
    this.group.add(this.cubes);
    this.cs = Array.from({ length: N_CUBES }, () => ({
      out: new THREE.Vector3(), cur: new THREE.Vector3(), tgt: new THREE.Vector3(), vel: new THREE.Vector3(),
      c0: new THREE.Color(), c1: new THREE.Color(), s0: 0.02, s1: 0.05, delay: 0, dur: 1, turns: 0.8, spin: new THREE.Vector3(), seed: rnd(),
    }));
    // ---- 粒（エネルギー）----
    const EN = 360;
    this.enN = EN;
    this.en = { pos: new Float32Array(EN * 3), start: new Float32Array(EN * 3), phase: new Float32Array(EN) };
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.BufferAttribute(this.en.pos, 3));
    this.energy = new THREE.Points(eg, new THREE.PointsMaterial({ color: 0xffb35a, size: 0.05, map: softDot(), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.energy.frustumCulled = false; this.energy.visible = false; this.group.add(this.energy);
    // ---- 砂煙 ----
    const DN = 220; this.dustN = DN;
    this.dust = { pos: new Float32Array(DN * 3), vel: new Float32Array(DN * 3) };
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(this.dust.pos, 3));
    this.dustPts = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0xa8916c, size: 0.5, map: softDot(), transparent: true, opacity: 0, depthWrite: false }));
    this.dustPts.frustumCulled = false; this.dustPts.visible = false; this.group.add(this.dustPts);
    // ---- 光る輪・衝撃波・ひび ----
    const ringMat = (c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.glow = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.16, 64).rotateX(-Math.PI / 2), ringMat(0xff9a3a));
    this.shock = [0, 1].map(() => new THREE.Mesh(new THREE.RingGeometry(0.92, 1.0, 96).rotateX(-Math.PI / 2), ringMat(0xffe2b0)));
    for (const m of [this.glow, ...this.shock]) { m.visible = false; m.frustumCulled = false; this.group.add(m); }
    this.cracks = new THREE.Group(); this.group.add(this.cracks);
    this.crackDarkMat = new THREE.MeshBasicMaterial({ color: 0x120c06 });
    this.crackGlowMat = new THREE.MeshBasicMaterial({ color: 0xff6a14, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.4, depthWrite: false });
    this.crackList = [];
    for (let i = 0; i < 20; i++) {
      // 中心から外へ、角度を少しずつ折りながら伸びる折れ線（5〜8 区間）。太さは根元ほど太い
      const ang0 = (i / 20) * Math.PI * 2 + rnd() * 0.3, K = 5 + Math.floor(rnd() * 4), len = 1.3 + rnd() * 3.4, segs = [];
      let x = 0, z = 0, a = ang0;
      for (let j = 0; j < K; j++) {
        a += (rnd() - 0.5) * 0.9; const l = (len / K) * (0.7 + rnd() * 0.6), w = (0.06 - 0.045 * (j / K)) * (0.8 + rnd() * 0.4);
        const dark = new THREE.Mesh(new THREE.BoxGeometry(1, 0.01, w), this.crackDarkMat), glow = new THREE.Mesh(new THREE.BoxGeometry(1, 0.01, w * 0.4), this.crackGlowMat);
        dark.visible = glow.visible = false; this.cracks.add(dark, glow);
        segs.push({ dark, glow, x, z, a, l }); x += Math.cos(a) * l; z += Math.sin(a) * l;
      }
      this.crackList.push({ segs, total: segs.reduce((q, sg) => q + sg.l, 0) });
    }
    this.light = new THREE.PointLight(0xffa860, 0, 14); this.group.add(this.light);
    this.group.visible = false;
    this._v = new THREE.Vector3(); this._tw = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._e = new THREE.Euler(); this._c = new THREE.Color();
    this.rexRest = null;
  }

  // ---------- 標本採取 ----------
  // 人の体の各ブロックの内側から、体積に比例して点を取る
  sampleHuman(n) {
    const parts = [];
    this.human.group.updateMatrixWorld(true);
    this.human.group.traverse((o) => {
      if (!o.isMesh || !o.geometry.parameters || o.geometry.type !== 'BoxGeometry' || !o.visible) return;
      const p = o.geometry.parameters, sc = new THREE.Vector3().setFromMatrixScale(o.matrixWorld);
      const vol = p.width * p.height * p.depth * sc.x * sc.y * sc.z;
      if (vol > 0 && o.material.color) parts.push({ o, p, vol, color: o.material.color });
    });
    const total = parts.reduce((a, b) => a + b.vol, 0), out = [];
    for (const part of parts) {
      const k = Math.max(3, Math.round((part.vol / total) * n));
      for (let i = 0; i < k && out.length < n; i++) {
        const v = new THREE.Vector3((rnd() - 0.5) * part.p.width, (rnd() - 0.5) * part.p.height, (rnd() - 0.5) * part.p.depth).applyMatrix4(part.o.matrixWorld);
        out.push({ p: v, c: part.color.clone() });
      }
    }
    while (out.length < n) out.push({ p: out[out.length % Math.max(1, out.length)].p.clone().add(new THREE.Vector3(0, 0.01, 0)), c: out[0].c.clone() });
    return out;
  }
  // ティラノのメッシュ表面から、面積に比例して点を取る（現在の姿勢・位置・縮尺で）
  sampleRex(n) {
    const mesh = this.rex.mesh, g = mesh.geometry, pos = g.attributes.position, col = g.attributes.color, idx = g.index;
    this.rex.group.updateMatrixWorld(true); mesh.skeleton.update();
    if (!this.areaCum) {
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(); let acc = 0; this.areaCum = new Float32Array(idx.count / 3);
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i)); b.fromBufferAttribute(pos, idx.getX(i + 1)); c.fromBufferAttribute(pos, idx.getX(i + 2));
        acc += b.sub(a).cross(c.sub(a)).length() / 2; this.areaCum[i / 3] = acc;
      }
    }
    const cum = this.areaCum, total = cum[cum.length - 1], out = [], P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let s = 0; s < n; s++) {
      const r = rnd() * total; let lo = 0, hi = cum.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
      const ids = [idx.getX(lo * 3), idx.getX(lo * 3 + 1), idx.getX(lo * 3 + 2)];
      let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const w = [1 - u - v, u, v], c = new THREE.Color(0, 0, 0), q = new THREE.Vector3();
      ids.forEach((id, k) => { P[k].fromBufferAttribute(pos, id); mesh.applyBoneTransform(id, P[k]); q.addScaledVector(P[k], w[k]); c.r += col.getX(id) * w[k]; c.g += col.getY(id) * w[k]; c.b += col.getZ(id) * w[k]; });
      out.push({ p: q.applyMatrix4(mesh.matrixWorld), c });
    }
    return out;
  }

  // ---------- 開始 ----------
  forward(pos, yaw) {
    if (this.active) return;
    this.active = true; this.mode = 'forward'; this.t = 0; this.fired = {};
    this.base = new THREE.Vector3(pos.x, pos.y, pos.z); this.yaw = yaw;
    this.chest = new THREE.Vector3(pos.x, pos.y + 0.42, pos.z);
    // ティラノを人と同じ場所・向きに置き、最終の大きさと待機姿勢から、体表の標本を取る（そのあと小さくして隠す）
    const r = this.rex.group; r.position.copy(this.base); r.rotation.y = yaw; r.scale.setScalar(REX_SCALE);
    this.anim.update(0, { speed: 0 }); this.rex.group.updateMatrixWorld(true);
    this.rexTargets = this.sampleRex(N_CUBES);
    r.visible = false; dissolve.uDissolve.value = 0;
    this.setRexShadows(false);
    this.group.visible = true; this.cubes.visible = false;
    // エネルギーの粒の初期位置: 胸のまわりの球面（半径 1.3〜3.2）
    for (let i = 0; i < this.enN; i++) {
      const th = rnd() * Math.PI * 2, ph = Math.acos(2 * rnd() - 1), R = 1.3 + rnd() * 1.9;
      this.en.start.set([Math.sin(ph) * Math.cos(th) * R, Math.cos(ph) * R * 0.8, Math.sin(ph) * Math.sin(th) * R], i * 3); this.en.phase[i] = rnd() * 0.35;
    }
    this.energy.visible = true;
    this.glow.position.set(pos.x, pos.y + 0.02, pos.z); this.light.position.copy(this.chest);
    this.human.animator.play('crouch', 0.25); this.human.animator.jumpT = 1;
    Sound.charge(1.0);
  }

  reverse(pos, yaw) {
    if (this.active) return;
    this.active = true; this.mode = 'reverse'; this.t = 0; this.fired = {};
    this.base = new THREE.Vector3(pos.x, pos.y, pos.z); this.yaw = yaw;
    this.chest = new THREE.Vector3(pos.x, pos.y + 0.42, pos.z);
    this.group.visible = true; this.cubes.visible = false;
    // ティラノの今の姿から標本を取り、人が元の位置に立った姿の標本へ向かわせる
    this.rexSrc = this.sampleRex(N_CUBES);
    this.human.group.position.copy(this.base); this.human.group.rotation.y = yaw;
    this.human.group.visible = true; this.human.animator.play('stand', 0); this.human.update(0.0001);
    this.humanTargets = this.sampleHuman(N_CUBES);
    this.human.group.visible = false;
    this.setRexShadows(false);
    Sound.burst();
  }

  setRexShadows(on) { this.rex.group.traverse((o) => { if (o.isMesh) o.castShadow = on; }); }

  // ---------- 毎フレーム ----------
  update(dt) {
    if (!this.active) return;
    this.t += dt;
    dissolve.uRexInv.value.copy(this.rex.group.matrixWorld).invert();
    if (this.mode === 'forward') this.updateForward(dt); else this.updateReverse(dt);
    // 光
    for (const l of this.lights) l.light.intensity = l.base * this.cam.dim;
  }

  initCubesForward() {
    const src = this.sampleHuman(N_CUBES);
    for (let i = 0; i < N_CUBES; i++) {
      const c = this.cs[i], s = src[i], d = this._v.copy(s.p).sub(this.chest);
      c.cur.copy(s.p); c.c0.copy(s.c); c.c1.copy(this.rexTargets[i].c).multiplyScalar(0.9);
      const dir = d.lengthSq() > 1e-6 ? d.clone().normalize() : new THREE.Vector3(0, 1, 0);
      c.vel.copy(dir.multiplyScalar(1.2 + rnd() * 3.2)).add(new THREE.Vector3((rnd() - 0.5) * 1.4, rnd() * 1.6, (rnd() - 0.5) * 1.4));
      c.tgt.copy(this.rexTargets[i].p); c.s0 = 0.014 + rnd() * 0.02; c.s1 = 0.05 + rnd() * 0.05;
      c.delay = rnd() * 0.4; c.dur = 0.85 + rnd() * 0.4; c.turns = 0.5 + rnd() * 0.6; c.spin.set(rnd() * 6 - 3, rnd() * 6 - 3, rnd() * 6 - 3);
      // シャツの欠片（青）は、はじめ少し大きい
      if (c.c0.b > 0.6 && c.c0.r < 0.3) c.s0 *= 1.6;
    }
  }

  placeCubes(fn) {
    const m = this._m, q = this._q, sc = this._s, e = this._e, col = this._c;
    for (let i = 0; i < N_CUBES; i++) {
      const c = this.cs[i], st = fn(c, i);
      if (!st || st.size <= 0.0005) { m.makeScale(0, 0, 0); this.cubes.setMatrixAt(i, m); continue; }
      e.set(c.spin.x * this.t * 0.5, c.spin.y * this.t * 0.5, c.spin.z * this.t * 0.5); q.setFromEuler(e);
      sc.setScalar(st.size); m.compose(st.pos, q, sc); this.cubes.setMatrixAt(i, m);
      this.cubes.setColorAt(i, col.copy(c.c0).lerp(c.c1, st.mix));
    }
    this.cubes.instanceMatrix.needsUpdate = true; this.cubes.instanceColor.needsUpdate = true;
  }

  updateForward(dt) {
    const t = this.t, F = FWD, cam = this.cam, h = this.human, bp = this.base;
    const L = { shake: 0, fov: 0, dist: 1, dim: 1, goal: null };
    // ---- ためる ----
    if (t < F.charge) {
      const u = t / F.charge, e = eio(u);
      for (let i = 0; i < this.enN; i++) {
        const k = clamp((u - this.en.phase[i]) / (1 - this.en.phase[i]), 0, 1), ee = Math.pow(k, 1.6), ang = (1 - ee) * 2.2;
        const sx = this.en.start[i * 3], sy = this.en.start[i * 3 + 1], sz = this.en.start[i * 3 + 2], ca = Math.cos(ang), sa = Math.sin(ang);
        this.en.pos[i * 3] = this.chest.x + (sx * ca - sz * sa) * (1 - ee); this.en.pos[i * 3 + 1] = this.chest.y + sy * (1 - ee); this.en.pos[i * 3 + 2] = this.chest.z + (sx * sa + sz * ca) * (1 - ee);
      }
      this.energy.geometry.attributes.position.needsUpdate = true;
      this.energy.material.size = 0.035 + 0.05 * e;
      this.glow.visible = true; this.glow.material.opacity = 0.2 + 0.7 * e; this.glow.scale.setScalar(1 + 5 * e * 0.5 + 0.1 * Math.sin(t * 40));
      this.light.intensity = 8 * e * e; this.light.color.setHex(0xffa860);
      this.crackList.forEach((c, i) => this.layCrack(c, eout(clamp((u - 0.12 - (i % 5) * 0.05) / 0.6, 0, 1))));
      this.crackGlowMat.opacity = 0.2 + 0.5 * e;
      L.dim = 1 - 0.45 * e; L.fov = -8 * e; L.dist = 1 - 0.3 * e; L.shake = 0.004 * e * e;
      this.flash(0.35 * e * e * e);
    } else if (t < F.burst) {
      // ---- 弾ける ----
      if (!this.fired.burst) {
        this.fired.burst = true; this.initCubesForward(); h.group.visible = false; this.cubes.visible = true; Sound.burst();
        this.energy.visible = false;
      }
      const u = (t - F.charge) / (F.burst - F.charge);
      this.stepBurst(dt);
      this.placeCubes((c) => ({ pos: c.cur, size: c.s0 * (1 + 0.6 * (1 - u)), mix: 0 }));
      this.light.intensity = 40 * (1 - u); this.light.color.setHex(0xfff0d0);
      this.glow.material.opacity = 0.9 * (1 - u); this.glow.scale.setScalar(6 + 14 * u);
      L.dim = 0.55 + 0.45 * u; L.fov = -8 + 22 * u; L.dist = 0.7 + 0.5 * u; L.shake = 0.06 * (1 - u); L.goal = 3.2;
      this.flash(1 - u * 1.2);
    } else if (t < F.roar) {
      // ---- 再構成 + 実体化 ----
      const ft = t - F.burst;
      if (!this.fired.form) { this.fired.form = true; this.light.intensity = 0; this.glow.visible = false; this.cubes.visible = true; this.formStart = this.cs.map((c) => c.cur.clone()); }
      const tf = t - F.burst - 0.0;
      this.placeCubes((c, i) => {
        const k = clamp((tf - c.delay) / c.dur, 0, 1), e = eio(k);
        // 渦: 胸を軸に回りながら、目標へ収束
        const rel = this._v.copy(this.formStart[i]).sub(this.chest).lerp(this._tw.copy(c.tgt).sub(this.chest), e);
        const ang = (1 - e) * c.turns * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
        const pos = c.out.set(this.chest.x + rel.x * ca - rel.z * sa, this.chest.y + rel.y, this.chest.z + rel.x * sa + rel.z * ca);
        // 実体化が進んだら、立方体は縮んで消える
        const fade = 1 - eio((t - 2.35) / 0.65);
        return { pos, size: lerp(c.s0, c.s1, e) * fade, mix: e };
      });
      if (t > F.reveal0) {
        const r = this.rex.group;
        if (!r.visible) { r.visible = true; }
        const u = (t - F.reveal0) / (F.reveal1 - F.reveal0);
        dissolve.uDissolve.value = eio(u) * 1.1;
        r.scale.setScalar(REX_SCALE * (0.55 + 0.45 * eback(clamp((t - F.reveal0) / 1.2, 0, 1))));
        this.anim.update(dt, { speed: 0 });
      }
      const u2 = clamp((t - F.burst) / (F.roar - F.burst), 0, 1);
      L.goal = 8.5; L.dist = 1; L.dim = 1; L.fov = lerp(14, 4, u2); L.shake = 0.012 * (0.4 + Math.sin(t * 38) * 0.3) * (u2 > 0.6 ? 1.8 : 0.6);
      this.flash(0);
    } else if (t < F.end) {
      // ---- 咆哮 ----
      if (!this.fired.roar) {
        this.fired.roar = true; this.cubes.visible = false; dissolve.uDissolve.value = 2; this.setRexShadows(true);
        this.rex.group.scale.setScalar(REX_SCALE); Sound.roar(1.7); this.spawnDust();
        this.shock.forEach((m) => { m.visible = true; m.position.set(bp.x, bp.y + 0.04, bp.z); });
        this.glow.visible = false;
      }
      const u = (t - F.roar) / (F.end - F.roar);
      this.anim.update(dt, { speed: 0, roar: clamp(u * 1.15, 0, 1) });
      // 衝撃波（咆哮の口が開く頃に外へ）
      this.shock.forEach((m, i) => {
        const k = clamp((t - F.roar - 0.25 - i * 0.22) / 1.0, 0, 1);
        m.scale.setScalar(0.5 + 13 * eout(k)); m.material.opacity = (1 - k) * 0.55 * (k > 0 ? 1 : 0);
      });
      this.stepDust(dt, (t - F.roar) / 1.6);
      this.crackList.forEach((c) => this.layCrack(c, 1));
      this.crackGlowMat.opacity = 0.4 * (1 - clamp(u * 1.6, 0, 1));
      L.goal = 8.5; L.dist = 1; L.fov = lerp(4, 0, u); L.dim = 1;
      const roarAmp = Math.sin(clamp(u * 1.4, 0, 1) * Math.PI);
      L.shake = 0.03 * roarAmp + 0.04 * Math.exp(-(t - F.roar) * 6);
      if (!this.fired.hit && t - F.roar > 0.25) { this.fired.hit = true; L.shake = 0.1; }
    } else {
      this.finish();
      return;
    }
    Object.assign(cam, L);
  }

  stepBurst(dt) {
    const drag = Math.exp(-3.2 * dt);
    for (const c of this.cs) { c.cur.addScaledVector(c.vel, dt); c.vel.multiplyScalar(drag); c.vel.y -= 0.6 * dt; if (c.cur.y < 0.16) { c.cur.y = 0.16; c.vel.y = Math.abs(c.vel.y) * 0.3; c.vel.x *= 0.7; c.vel.z *= 0.7; } }
  }

  // 折れ線のひびを、進み具合 prog（0〜1）まで地面に描く
  layCrack(c, prog) {
    const bx = this.base.x, by = this.base.y, bz = this.base.z;
    c.segs.forEach((sg, j) => {
      const k = clamp(prog * c.segs.length - j, 0, 1), l = sg.l * k, vis = k > 0.001;
      sg.dark.visible = sg.glow.visible = vis; if (!vis) return;
      const cx = bx + sg.x + Math.cos(sg.a) * l / 2, cz = bz + sg.z + Math.sin(sg.a) * l / 2;
      sg.dark.scale.x = sg.glow.scale.x = Math.max(0.001, l + 0.02); sg.dark.rotation.y = sg.glow.rotation.y = -sg.a;
      sg.dark.position.set(cx, by + 0.013, cz); sg.glow.position.set(cx, by + 0.012, cz);
    });
  }

  spawnDust() {
    for (let i = 0; i < this.dustN; i++) {
      const a = rnd() * Math.PI * 2, r = 0.6 + rnd() * 1.5, sp = 1.6 + rnd() * 3.2;
      this.dust.pos.set([this.base.x + Math.cos(a) * r, this.base.y + 0.15 + rnd() * 0.2, this.base.z + Math.sin(a) * r], i * 3);
      this.dust.vel.set([Math.cos(a) * sp, 0.4 + rnd() * 1.4, Math.sin(a) * sp], i * 3);
    }
    this.dustPts.visible = true; this.dustPts.material.opacity = 0.55;
  }
  stepDust(dt, k) {
    const d = Math.exp(-2.2 * dt);
    for (let i = 0; i < this.dustN; i++) { for (let q = 0; q < 3; q++) { this.dust.pos[i * 3 + q] += this.dust.vel[i * 3 + q] * dt; this.dust.vel[i * 3 + q] *= d; } this.dust.vel[i * 3 + 1] += 0.2 * dt; }
    this.dustPts.geometry.attributes.position.needsUpdate = true;
    this.dustPts.material.opacity = 0.55 * (1 - clamp(k, 0, 1)); this.dustPts.material.size = 0.4 + 0.8 * clamp(k, 0, 1);
  }

  flash(a) { if (this.flashEl) this.flashEl.style.opacity = String(clamp(a, 0, 1)); }

  updateReverse(dt) {
    const t = this.t, R = REV, cam = this.cam, h = this.human;
    const L = { shake: 0, fov: 0, dist: 1, dim: 1, goal: 3.2 };
    if (!this.fired.start) {
      this.fired.start = true;
      for (let i = 0; i < N_CUBES; i++) {
        const c = this.cs[i];
        c.cur.copy(this.rexSrc[i].p); c.c0.copy(this.rexSrc[i].c).multiplyScalar(0.9); c.c1.copy(this.humanTargets[i].c); c.tgt.copy(this.humanTargets[i].p);
        c.s0 = 0.05 + rnd() * 0.05; c.s1 = 0.014 + rnd() * 0.02; c.delay = rnd() * 0.25; c.dur = 0.55 + rnd() * 0.25; c.turns = 0.4 + rnd() * 0.5; c.spin.set(rnd() * 6 - 3, rnd() * 6 - 3, rnd() * 6 - 3);
      }
      this.rexStart = this.cs.map((c) => c.cur.clone()); this.cubes.visible = true; this.flash(0.9);
      dissolve.uDissolve.value = 1.1;
    }
    // ティラノが溶ける
    const ud = clamp(t / R.dissolve, 0, 1);
    dissolve.uDissolve.value = 1.1 * (1 - eio(ud));
    if (ud >= 1) this.rex.group.visible = false;
    this.rex.group.scale.setScalar(REX_SCALE * (1 - 0.35 * eio(ud)));
    this.anim.update(dt, { speed: 0 });
    // 立方体が人の形へ集まる
    const tt = t - 0.2;
    this.chestR = this.chestR || this.chest;
    this.placeCubes((c, i) => {
      const k = clamp((tt - c.delay) / c.dur, 0, 1), e = eio(k);
      const rel = this._v.copy(this.rexStart[i]).sub(this.chest).lerp(this._tw.copy(c.tgt).sub(this.chest), e);
      const ang = (1 - e) * c.turns * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
      const pos = c.out.set(this.chest.x + rel.x * ca - rel.z * sa, this.chest.y + rel.y, this.chest.z + rel.x * sa + rel.z * ca);
      const fade = t < R.gather ? 1 : 1 - eio((t - R.gather) / 0.3);
      return { pos, size: lerp(c.s0, c.s1, e) * (tt > 0 ? 1 : 0.0), mix: e * fade + 0 * (1 - fade) };
    });
    // 人が現れる（立方体が集まり切る頃）
    if (t > R.gather - 0.1 && !this.fired.human) {
      this.fired.human = true; h.group.visible = true; h.group.position.copy(this.base); h.group.rotation.y = this.yaw; h.animator.play('stand', 0);
      this.flash(0.7); Sound.burst();
    }
    if (this.fired.human) { const k = clamp((t - (R.gather - 0.1)) / 0.35, 0, 1); h.group.scale.setScalar(h.scale * (0.6 + 0.4 * eback(k))); }
    if (t > R.gather + 0.05) this.cubes.visible = false;
    L.dist = 1; L.shake = 0.02 * (1 - clamp(t / 1.0, 0, 1)); L.fov = 6 * (1 - clamp(t / R.end, 0, 1));
    this.flash(this.flashEl ? Math.max(0, parseFloat(this.flashEl.style.opacity || '0') - dt * 2.2) : 0);
    Object.assign(cam, L);
    if (t >= R.end) this.finish();
  }

  finish() {
    const mode = this.mode;
    this.active = false; this.group.visible = false; this.cubes.visible = false; this.energy.visible = false; this.dustPts.visible = false;
    this.glow.visible = false; this.shock.forEach((m) => { m.visible = false; });
    this.crackList.forEach((c) => c.segs.forEach((sg) => { sg.dark.visible = false; sg.glow.visible = false; }));
    this.light.intensity = 0; this.flash(0);
    Object.assign(this.cam, { shake: 0, fov: 0, dist: 1, dim: 1, goal: null });
    for (const l of this.lights) l.light.intensity = l.base;
    if (mode === 'forward') { this.rex.group.visible = true; dissolve.uDissolve.value = 2; this.setRexShadows(true); this.human.group.visible = false; }
    else { this.rex.group.visible = false; this.human.group.visible = true; this.human.group.scale.setScalar(this.human.scale); dissolve.uDissolve.value = 2; }
    this.onDone?.(mode);
  }
}
