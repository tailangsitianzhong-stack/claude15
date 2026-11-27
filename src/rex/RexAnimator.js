// ティラノの動き（すべて手続き生成）。単位はメートル（モデル座標）。
//   歩き・走り : 後ろ脚は足首の目標位置から IK で（膝は前向き、足首は後ろ向きの「つま先立ち」脚）。
//                立脚中は足が地面を後ろへ流れ、遊脚で足を持ち上げて前へ運ぶ。骨盤の上下・左右の体重移動・回旋
//   尻尾       : 付け根から先へ遅れて揺れるバネの連鎖。曲がるときは外へ流れる
//   頭         : 体の揺れを打ち消して視線を安定させる。呼吸・見回し
//   咆哮       : 首を反らして頭を上げ、顎を大きく開く。胸がふくらみ、尻尾が持ち上がり、全身が震える
// update(dt, { speed(m/s), turn(rad/s), roar(0..1 の進み。-1 で無し) })
const { sin, cos, PI, atan2, acos, sqrt, min, max, abs } = Math;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const sm = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const psi = (dz, dy) => atan2(dz, -dy); // 真下を 0、前（+z）へ + の角度
const wrap1 = (x) => x - Math.floor(x);

export class RexAnimator {
  constructor(rex) {
    this.rex = rex;
    this.B = rex.bones;
    this.W = rex.world;
    const W = this.W;
    this.time = Math.random() * 10;
    this.phase = 0;          // 歩きの周期位置 0〜1（左脚の基準）
    this.moveK = 0;          // 歩き・走りの度合い 0（立ち）→ 1
    this.runK = 0;           // 0 = 歩き … 1 = 走り
    this.onFootfall = null;  // (strength, side) 足が地面に着いたとき
    this.footDown = [false, false];
    // 脚の長さと、休め姿勢の各部の向き
    this.leg = {};
    for (const S of ['L', 'R']) {
      const h = W['hip' + S], k = W['knee' + S], a = W['ankle' + S], b = W['ball' + S];
      this.leg[S] = {
        L1: h.distanceTo(k), L2: k.distanceTo(a), L3: b.distanceTo(a),
        rThigh: psi(k.z - h.z, k.y - h.y), rShin: psi(a.z - k.z, a.y - k.y), rMeta: psi(b.z - a.z, b.y - a.y), rToe: 1.49,
        hipOff: [W['hip' + S].y - W.pelvis.y, W['hip' + S].z - W.pelvis.z],
        ankleRest: [a.z, a.y],
        ballY: b.y,
      };
    }
    this.tailYaw = new Array(8).fill(0); this.tailVel = new Array(8).fill(0);
    this.tailPitch = new Array(8).fill(0);
    this.sway = 0; this.lastTurn = 0; this.yawSmooth = 0;
    this.pose = {};
  }

  // 1 本の脚: 足首の目標 (zA, yA) と足の向きから、骨の回転を決める
  solveLeg(S, pelvisPitch, pelvisDy, zA, yA, metaPsi, toePsi) {
    const L = this.leg[S], B = this.B;
    // 骨盤の傾きと上下を含めた、股関節の位置（z, y）
    const c = cos(pelvisPitch), s = sin(pelvisPitch);
    const hy = this.W.pelvis.y + pelvisDy + L.hipOff[0] * c - L.hipOff[1] * s;
    const hz = this.W.pelvis.z + L.hipOff[0] * s + L.hipOff[1] * c;
    let dz = zA - hz, dy = yA - hy, d = sqrt(dz * dz + dy * dy);
    d = clamp(d, abs(L.L1 - L.L2) + 0.05, L.L1 + L.L2 - 0.02);
    const base = psi(dz, dy);
    const alpha = acos(clamp((L.L1 * L.L1 + d * d - L.L2 * L.L2) / (2 * L.L1 * d), -1, 1));
    const thigh = base + alpha; // 膝は前へ出る
    const kz = hz + L.L1 * sin(thigh), ky = hy - L.L1 * cos(thigh);
    const az = hz + d * sin(base), ay = hy - d * cos(base); // d で切り詰めた足首の位置
    const shin = psi(az - kz, ay - ky);
    B['hip' + S].rotation.x = L.rThigh - thigh - pelvisPitch;
    B['knee' + S].rotation.x = (L.rShin - L.rThigh) - (shin - thigh);
    B['ankle' + S].rotation.x = (L.rMeta - L.rShin) - (metaPsi - shin);
    const tr = (L.rToe - L.rMeta) - (toePsi - metaPsi);
    for (const k of ['m', 'i', 'o']) B['toe' + k + S].rotation.x = tr;
    return { az, ay };
  }

  update(dt, { speed = 0, turn = 0, roar = -1, bite = -1 } = {}) {
    dt = min(dt, 0.05);
    const B = this.B, W = this.W;
    this.time += dt;
    const t = this.time;
    const moveTarget = clamp((speed - 0.15) / 0.6, 0, 1);
    this.moveK += (moveTarget - this.moveK) * (1 - Math.exp(-6 * dt));
    this.runK += (clamp((speed - 3.2) / 3, 0, 1) - this.runK) * (1 - Math.exp(-3 * dt));
    const mk = this.moveK, rk = this.runK;
    // 歩幅は速さに合わせて広げ、上限（脚の届く範囲）を超えたら足の回転を速くする
    const strideLen = clamp(2.2 + 0.32 * speed, 2.2, 3.5);
    this.phase = wrap1(this.phase + (speed / strideLen) * dt);
    const beta = lerp(0.64, 0.52, rk);         // 立脚の割合
    const sweep = beta * strideLen * 0.5;      // 立脚中に足が動く幅の半分
    const lift = lerp(0.42, 0.7, rk);          // 遊脚で足を持ち上げる高さ

    // ---- 骨盤: 上下・左右の体重移動・回旋・傾き ----
    const ph = this.phase;
    const crouchDy = -0.2 * mk - 0.1 * rk;                 // 脚を曲げて歩く（脚の届く範囲に収める）
    const bob = (0.05 + 0.05 * rk) * cos(4 * PI * (ph - beta * 0.25)) * mk;
    const idleBreath = sin(t * 1.5);
    const pelvisDy = crouchDy + bob + 0.02 * idleBreath * (1 - mk);
    const swayX = (0.11 + 0.04 * rk) * cos(2 * PI * (ph - beta / 2)) * mk;
    const pelvisYaw = -0.07 * cos(2 * PI * ph) * mk;
    const pelvisRoll = 0.035 * sin(2 * PI * (ph - beta / 2)) * mk;
    const pitchLean = (0.03 + 0.1 * rk) * mk + 0.01 * idleBreath;
    const rest = this.restLocal || (this.restLocal = {});
    for (const n of ['pelvis']) if (!rest[n]) rest[n] = B[n].position.clone();
    B.pelvis.position.set(rest.pelvis.x + swayX, rest.pelvis.y + pelvisDy, rest.pelvis.z);
    B.pelvis.rotation.set(pitchLean, pelvisYaw, pelvisRoll, 'YXZ');

    // ---- 脚 ----
    const fall = [false, false];
    for (const [S, off, idx] of [['L', 0, 0], ['R', 0.5, 1]]) {
      const L = this.leg[S];
      const p = wrap1(ph + off);
      const stance = p < beta;
      let zA, yA, meta, toe;
      const h0 = L.ankleRest[1], z0 = L.ankleRest[0];
      if (stance) {
        const u = p / beta;                                    // 0 = 着地、1 = 蹴り出し
        zA = z0 + sweep * (1 - 2 * u);
        yA = h0 + 0.12 * sm((u - 0.78) / 0.22);                // 蹴り出しでかかとが少し上がる
        meta = acos(clamp((yA - L.ballY) / L.L3, -1, 1));
        toe = 1.55 - 0.7 * sm((u - 0.85) / 0.15);             // 最後につま先が曲がって地面を蹴る
        if (u < 0.08) toe += 0.25 * (1 - u / 0.08);            // 着地の瞬間はつま先が少し上
      } else {
        const s = (p - beta) / (1 - beta);                     // 遊脚の進み 0 → 1
        const e = sm(s);
        zA = z0 + sweep * (-1 + 2 * e);
        yA = h0 + 0.12 * (1 - s) * (1 - s) + lift * sin(PI * clamp(s * 1.05, 0, 1)) ** 1.2;
        meta = lerp(0.1, 0.22, s) - 0.35 * sin(PI * s);       // 足先がぶら下がる→前へ振り出して伸ばす
        toe = 1.0 + 0.7 * sm((s - 0.45) / 0.55) - 0.1 * sin(PI * s);
      }
      // 立ち（休め姿勢）との混ぜ合わせ
      zA = lerp(z0, zA, mk); yA = lerp(h0, yA, mk);
      meta = lerp(L.rMeta, meta, mk); toe = lerp(L.rToe, toe, mk);
      this.solveLeg(S, pitchLean, pelvisDy, zA, yA, meta, toe);
      // 足が地面に着いた瞬間（立脚の始まり）を通知
      const down = stance && p < 0.12;
      if (down && !this.footDown[idx] && mk > 0.4 && this.onFootfall) this.onFootfall(clamp(0.4 + speed / 8, 0.4, 1.2), S);
      this.footDown[idx] = down;
    }

    // ---- 背骨・首・頭 ----
    const tw = 0.03 * sin(2 * PI * ph) * mk;
    B.spine1.rotation.set(-0.015 * idleBreath + 0.01 * sin(4 * PI * ph) * mk, -pelvisYaw * 0.6 + tw, -pelvisRoll * 0.5);
    B.spine2.rotation.set(0.012 * idleBreath, -pelvisYaw * 0.5, -pelvisRoll * 0.4);
    B.spine1.scale.setScalar(1 + 0.008 * idleBreath * (1 - mk));
    const look = sin(t * 0.37) * 0.8 + sin(t * 0.91 + 1) * 0.2;
    const lookPitch = 0.05 * sin(t * 0.53 + 2);
    // 頭は体の傾きを打ち消して、視線を水平に保つ
    const counter = -(pitchLean + B.spine1.rotation.x + B.spine2.rotation.x) * 0.9;
    const nodBob = 0.03 * sin(4 * PI * ph + 1) * mk;
    const neckNames = ['neck1', 'neck2', 'neck3', 'neck4', 'head'];
    neckNames.forEach((n, i) => {
      const k = i === 4 ? 1.2 : 1;
      B[n].rotation.set((counter + nodBob + lookPitch * (1 - mk * 0.7)) / 5 * k, (look * 0.22 * (1 - mk) - pelvisYaw * 0.4) / 5 * k, (-pelvisRoll * 0.3) / 5);
    });

    // ---- 尻尾: 曲がるときは外へ流れ、歩くと波打つ。バネで遅れて追従 ----
    this.yawSmooth += (turn - this.yawSmooth) * (1 - Math.exp(-5 * dt));
    for (let i = 0; i < 8; i++) {
      const w = 1 + 0.35 * i; // 先ほど大きく
      const target = -this.yawSmooth * 0.11 * (0.4 + 0.15 * i)
        + (0.035 + 0.018 * i) * sin(2 * PI * ph - 0.5 * i + PI * 0.5) * mk * (0.7 + 0.5 * rk)
        + 0.03 * sin(t * 0.8 - 0.4 * i) * (1 - mk) * (0.5 + 0.1 * i);
      // 付け根の向きにも引っ張られる
      const force = (target - this.tailYaw[i]) * 55 - this.tailVel[i] * 7;
      this.tailVel[i] += force * dt;
      this.tailYaw[i] += this.tailVel[i] * dt;
      const pitchT = -pitchLean * (i === 0 ? 0.8 : 0.1) + 0.025 * sin(4 * PI * ph - 0.4 * i + 1) * mk + 0.012 * idleBreath;
      this.tailPitch[i] += (pitchT - this.tailPitch[i]) * (1 - Math.exp(-8 * dt));
      B['tail' + (i + 1)].rotation.set(this.tailPitch[i], this.tailYaw[i] * (i === 0 ? 1 : 0.8), 0);
    }

    // ---- 前腕: 小さく振れる ----
    for (const [S, sgn] of [['L', 1], ['R', -1]]) {
      B['shoulder' + S].rotation.set(0.15 * sin(2 * PI * ph + (S === 'L' ? PI : 0)) * mk + 0.04 * sin(t * 1.1 + sgn), 0, 0);
      B['elbow' + S].rotation.set(-0.2 + 0.1 * sin(t * 1.3 + sgn * 2), 0, 0);
    }
    // 顎: 呼吸に合わせて少し
    B.jaw.rotation.set(0.07 + 0.015 * idleBreath, 0, 0); // 口は少し開けて歯が見える（唇の下に歯）

    // ---- 咆哮（上書き）----
    if (roar >= 0) this.applyRoar(roar);
    if (bite >= 0) this.applyBite(bite);
  }

  // 咆哮: 0〜0.22 体をため（頭を下げ、胸をふくらます）→ 0.22〜0.5 首を反らして顎を開く → 保って震える → 戻す
  applyRoar(u) {
    const B = this.B;
    const wind = sm(u / 0.22) * (1 - sm((u - 0.22) / 0.1));       // ため
    const open = sm((u - 0.18) / 0.22) * (1 - sm((u - 0.8) / 0.2)); // 開いている度合い
    const shake = open * (0.5 + 0.5 * sin(u * 90)) * 0.5;
    // ため: 首を縮めて頭を少し下げる / 本番: 首を反らして頭を上げる
    const neckPitch = 0.12 * wind - 0.2 * open; // 各首の骨（5 本）
    ['neck1', 'neck2', 'neck3', 'neck4', 'head'].forEach((n) => { B[n].rotation.x += neckPitch - 0.02 * shake; B[n].rotation.y += 0.015 * shake * sin(u * 120); });
    B.jaw.rotation.x = 0.07 + 0.95 * open + 0.03 * shake;
    B.spine1.rotation.x += -0.1 * open + 0.05 * wind;
    B.spine2.rotation.x += -0.12 * open;
    B.spine1.scale.set(1 + 0.05 * (wind + open), 1 + 0.06 * (wind + open), 1 + 0.05 * (wind + open)); // 胸がふくらむ
    B.pelvis.rotation.x += 0.05 * open;
    for (let i = 0; i < 8; i++) B['tail' + (i + 1)].rotation.x += -0.05 * open * (1 - i / 10);       // 尻尾が持ち上がる
    for (const S of ['L', 'R']) { B['shoulder' + S].rotation.x += -0.5 * open; B['elbow' + S].rotation.x += -0.4 * open; }
  }

  // 咬みつき: 首を引いて（0〜0.3）→ 一気に突き出して顎を閉じる（0.3〜0.55）→ 戻す
  applyBite(u) {
    const B = this.B;
    const back = sm(u / 0.3) * (1 - sm((u - 0.3) / 0.08));
    const lunge = sm((u - 0.28) / 0.12) * (1 - sm((u - 0.6) / 0.4));
    const jaw = sm(u / 0.3) * (1 - sm((u - 0.38) / 0.1));
    ['neck1', 'neck2', 'neck3', 'neck4'].forEach((n) => { B[n].rotation.x += -0.12 * back + 0.2 * lunge; });
    B.head.rotation.x += -0.15 * back + 0.1 * lunge;
    B.jaw.rotation.x = 0.07 + 0.8 * jaw;
    B.spine1.rotation.x += 0.1 * lunge; B.pelvis.rotation.x += 0.06 * lunge;
  }
}
