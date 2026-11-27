// ティラノの操作。体が重いので、加速・減速はゆっくり、曲がるのも遅い（真後ろへは、弧を描いて向きを変える）。
// 前へしか進めない（横歩きはしない）。咆哮・咬みつきの最中は動きを止める。
import * as THREE from 'three';
import { REX_SCALE } from './Rex.js';

const TWO_PI = Math.PI * 2;
const angleDiff = (a, b) => { const d = a - b; return d - TWO_PI * Math.round(d / TWO_PI); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const REX_MOVE = {
  walk: 2.6,        // m/s
  run: 6.4,
  accel: 2.6,       // m/s²
  decel: 4.2,
  turnWalk: 1.8,    // rad/s
  turnRun: 1.0,
  radius: 0.8,      // 当たり判定の半径（ワールド単位）
  roarTime: 1.8,
  biteTime: 0.9,
};

export class RexController {
  constructor(rex, anim, stage) {
    this.rex = rex; this.anim = anim; this.stage = stage;
    this.speed = 0;        // m/s（前向き）
    this.yaw = 0;
    this.turn = 0;         // rad/s（見かけの旋回。尻尾の流れに使う）
    this.roarT = -1; this.biteT = -1;
    this.events = [];      // { type: 'roar' | 'bite' }
  }

  place(x, y, z, yaw) { const g = this.rex.group; g.position.set(x, y, z); g.rotation.y = yaw; this.yaw = yaw; this.speed = 0; }

  /** cmd: { x, z（進みたい向き、長さ 0〜1）, run, roar, bite } */
  update(dt, cmd) {
    const g = this.rex.group, M = REX_MOVE, S = REX_SCALE;
    const len = Math.hypot(cmd.x, cmd.z), moving = len > 0.05;
    const busy = this.roarT >= 0 || this.biteT >= 0;
    if (cmd.roar && !busy) { this.roarT = 0; this.events.push({ type: 'roar' }); }
    else if (cmd.bite && !busy) { this.biteT = 0; this.events.push({ type: 'bite' }); }

    // 向き: 進みたい向きへ、ゆっくり回る
    let diff = 0;
    if (moving && !busy) {
      diff = angleDiff(Math.atan2(cmd.x, cmd.z), this.yaw);
      const rate = (M.turnWalk + (M.turnRun - M.turnWalk) * clamp((this.speed - M.walk) / (M.run - M.walk), 0, 1)) * (0.6 + 0.4 * Math.min(1, len));
      const step = clamp(diff, -rate * dt, rate * dt);
      this.yaw += step; this.turn += (step / Math.max(dt, 1e-4) - this.turn) * (1 - Math.exp(-8 * dt));
    } else this.turn += (0 - this.turn) * (1 - Math.exp(-8 * dt));

    // 速さ: 向きが合っているほど速い。大きく向きを変えるときは、ゆっくり弧を描く
    let target = 0;
    if (moving && !busy) {
      const top = (cmd.run ? M.run : M.walk) * Math.min(1, len);
      target = Math.max(top * clamp(Math.cos(diff) * 1.3, 0, 1), Math.abs(diff) > 0.5 ? 0.9 : 0);
    }
    const rate = (target > this.speed ? M.accel : M.decel) * dt;
    this.speed += clamp(target - this.speed, -rate, rate);

    const px = g.position.x, pz = g.position.z;
    const vx = Math.sin(this.yaw) * this.speed * S * dt, vz = Math.cos(this.yaw) * this.speed * S * dt;
    // 体の中心（骨盤から少し前）で当たり判定を取る
    const r = this.stage.resolve(px + vx, pz + vz, M.radius);
    g.position.x = r.x; g.position.z = r.z;
    const moved = Math.hypot(r.x - px, r.z - pz), want = Math.hypot(vx, vz);
    if (want > 1e-6 && moved < want * 0.5) this.speed *= 0.85; // 壁・建物に当たったら遅くなる
    g.rotation.y = this.yaw;
    const gy = this.stage.groundY(r.x, r.z);
    g.position.y += (gy - g.position.y) * (1 - Math.exp(-14 * dt));

    // 咆哮・咬みつきの進み
    let roar = -1, bite = -1;
    if (this.roarT >= 0) { this.roarT += dt / M.roarTime; roar = Math.min(1, this.roarT); if (this.roarT >= 1) this.roarT = -1; }
    if (this.biteT >= 0) { this.biteT += dt / M.biteTime; bite = Math.min(1, this.biteT); if (this.biteT >= 1) this.biteT = -1; }
    this.anim.update(dt, { speed: this.speed, turn: this.turn, roar, bite });
  }
}
