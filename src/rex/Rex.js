// ティラノサウルス（手続き生成）。実標本（Sue: 全長 12.3m・頭骨 1.5m・腰高 約 4m）の比率を基準にした実寸（メートル）。最後に 1 単位 ≒ 2.365m の縮尺を掛ける。
//   比率: 頭骨 1.5m（全長の 12%）/ 尻尾は全長の約 45% / 大腿骨 1.3・脛 1.2・中足骨 0.8m / 前腕は人の腕ほど（約 1m）/ 背骨はほぼ水平、首は短く深い S 字
//   歯: 上顎の前に 4 本（小さい）+ 上顎 12 本 + 下顎 13〜14 本。太い円錐形で後ろへ反る。根もとは唇と歯ぐきに埋まる
//   頭: 後ろが深く幅広（眼が前を向く）、鼻先は細い。眼窩・眼窩前窓・涙骨と眼の後ろの角・鼻の骨のざらつき・頬の稜
//   皮膚: 小さな粒状のうろこ（化石の皮膚痕と同じ）。背は暗く腹は明るい色、斑、首のしわ
//   - 胴・首・尻尾は 1 本の連続した管（背骨に沿って断面を並べる）。頭・下顎・脚・前腕も同様。1 つの SkinnedMesh + ボーン
//   - 歯・爪・目などは骨に付く別メッシュ
// 姿勢は +Z 向き、足元が y=0。
import * as THREE from 'three';
import { makeStations, loft, mergeGeometries, stationFrames, surfacePoint, nearestStation } from './Loft.js';

export const REX_SCALE = 1 / 2.365; // 1 単位 ≒ 2.365m（キャラの身長 1.75m = 0.74 単位）

// ---------- うろこのテクスチャ ----------
let skinTex = null;
export function skinTextures() {
  if (skinTex) return skinTex;
  const S = 256, G = 16, cell = S / G;
  let seed = 90210;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pts = [];
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) pts.push([(i + 0.18 + rnd() * 0.64) * cell, (j + 0.18 + rnd() * 0.64) * cell, 0.8 + rnd() * 0.25]);
  const height = new Float32Array(S * S), shade = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell);
    let f1 = 1e9, f2 = 1e9, sh = 1;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const gi = (ci + di + G) % G, gj = (cj + dj + G) % G, p = pts[gj * G + gi];
      const px = p[0] + (ci + di - gi) * cell, py = p[1] + (cj + dj - gj) * cell;
      const d = Math.hypot(x - px, y - py);
      if (d < f1) { f2 = f1; f1 = d; sh = p[2]; } else if (d < f2) f2 = d;
    }
    const e = Math.min(1, (f2 - f1) / (cell * 0.32)); // 粒のふち（0）→ 中央（1）
    height[y * S + x] = Math.pow(e, 0.6) * (0.75 + 0.25 * sh);
    shade[y * S + x] = (0.55 + 0.45 * e) * sh;
  }
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d'), im = g.createImageData(S, S);
  const nc = document.createElement('canvas'); nc.width = nc.height = S;
  const ng = nc.getContext('2d'), nim = ng.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const o = (y * S + x) * 4, v = Math.round(255 * Math.min(1, shade[y * S + x] * 1.05));
    im.data[o] = im.data[o + 1] = im.data[o + 2] = v; im.data[o + 3] = 255;
    const hx = height[y * S + (x + 1) % S] - height[y * S + (x - 1 + S) % S], hy = height[((y + 1) % S) * S + x] - height[((y - 1 + S) % S) * S + x];
    const nx = -hx * 5, ny = -hy * 5, nz = 1, l = Math.hypot(nx, ny, nz);
    nim.data[o] = Math.round((nx / l * 0.5 + 0.5) * 255); nim.data[o + 1] = Math.round((ny / l * 0.5 + 0.5) * 255); nim.data[o + 2] = Math.round((nz / l * 0.5 + 0.5) * 255); nim.data[o + 3] = 255;
  }
  g.putImageData(im, 0, 0); ng.putImageData(nim, 0, 0);
  const map = new THREE.CanvasTexture(cv), normalMap = new THREE.CanvasTexture(nc);
  for (const t of [map, normalMap]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
  map.colorSpace = THREE.SRGBColorSpace;
  return (skinTex = { map, normalMap });
}


// ---------- 色 ----------
// 背は暗いオリーブ褐色、体側は中間、腹は明るいクリーム色。位置の滑らかなノイズで斑（まだら）を付け、顔まわり・唇は明るめ
const C_DORSAL = [0.19, 0.155, 0.07], C_FLANK = [0.4, 0.31, 0.14], C_BELLY = [0.74, 0.6, 0.36], C_MOUTH = [0.6, 0.26, 0.25], C_LIP = [0.62, 0.5, 0.3];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y, z) => { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); };
function vnoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t;
  return L(L(L(hash(ix, iy, iz), hash(ix + 1, iy, iz), u), L(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), u), v),
           L(L(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), u), L(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), u), v), w);
}
// 斑: 大きい模様（体全体の濃淡）+ 中くらいの斑
function mottle(p) { return (vnoise(p.x * 1.1, p.y * 1.1, p.z * 1.1) - 0.5) * 0.5 + (vnoise(p.x * 3.3 + 9, p.y * 3.3, p.z * 3.3) - 0.5) * 0.35; }
function shade(c, m) { const k = 1 + m * 0.55; return [c[0] * k, c[1] * k, c[2] * k]; }

function bodyColor(th, u, t, p) {
  const s = Math.sin(th); // +1 背 … -1 腹
  let c = s > 0.15 ? mix(C_FLANK, C_DORSAL, sm(0.15, 0.85, s)) : mix(C_BELLY, C_FLANK, sm(-0.8, 0.15, s));
  const stripe = sm(0.55, 0.85, Math.sin(u * 2.4 + 0.6)) * sm(0.15, 0.6, s) * 0.45; // 背から体側へ下りる暗い縞（控えめ）
  c = mix(c, [0.09, 0.07, 0.04], stripe);
  return shade(c, mottle(p));
}
function headColor(th, u, t, p) {
  const s = Math.sin(th);
  if (s < -0.62) return mix(C_BELLY, C_MOUTH, sm(-0.62, -0.92, s)); // 口の内側（上顎の裏 = 口蓋）
  let c = s > 0.1 ? mix(C_FLANK, C_DORSAL, sm(0.1, 0.9, s)) : mix(C_LIP, C_FLANK, sm(-0.62, 0.1, s));
  return shade(c, mottle(p) * 1.1);
}
function jawColor(th, u, t, p) {
  const s = Math.sin(th);
  if (s > 0.6) return mix(C_LIP, C_MOUTH, sm(0.6, 0.92, s)); // 口の内側（下顎の上）
  return shade(s > -0.1 ? mix(C_LIP, C_FLANK, sm(0.6, -0.1, s) * 0.6) : mix(C_LIP, C_BELLY, 0.4), mottle(p) * 0.8);
}
function legColor(th, u, t, p) {
  const s = Math.sin(th) * 0.5 + 0.5;           // 1 = 上 / 外 … 0 = 下 / 内
  return shade(mix(mix(C_BELLY, C_FLANK, 0.7), C_DORSAL, sm(0.3, 1, s) * 0.55), mottle(p));
}
const lipColor = () => C_LIP;
const mouthColor = () => C_MOUTH;

// ---------- 歯・爪の形（反った円錐。根もとは皮膚に埋める）----------
// crown = 見える長さ。根は 0.55 × crown 下（歯ぐきの中）。ゆるく後ろへ反り、断面は前後に細長い楕円
function toothGeometry(crown, thick) {
  const total = crown * 1.55, segH = 6, segR = 8, pos = [], idx = [];
  for (let j = 0; j <= segH; j++) {
    const t = j / segH, y = -crown * (t * 1.55 - 0.55) * 1; // 根もと（t=0）が +0.55crown、先端（t=1）が -crown（下向きの歯）
    const r = thick * (1 - t) * (0.9 + 0.1 * Math.sqrt(1 - t)), bend = crown * 0.28 * t * t; // 後ろ（-z）へ反る
    for (let k = 0; k < segR; k++) { const a = (k / segR) * Math.PI * 2; pos.push(Math.cos(a) * r * 0.78, y, Math.sin(a) * r * 1.0 - bend); }
  }
  for (let j = 0; j < segH; j++) for (let k = 0; k < segR; k++) {
    const a = j * segR + k, b = j * segR + (k + 1) % segR, c = (j + 1) * segR + k, d = (j + 1) * segR + (k + 1) % segR;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function clawGeometry(len, r) { // 太く、先が細く下へ曲がった爪。根もと（原点）から +y へ伸びる
  const segH = 7, segR = 8, pos = [], idx = [];
  for (let j = 0; j <= segH; j++) {
    const t = j / segH, rr = r * (1 - t * 0.92) * (0.9 + 0.1 * (1 - t)), curve = len * 0.22 * t * t;
    for (let k = 0; k < segR; k++) { const a = (k / segR) * Math.PI * 2; pos.push(Math.cos(a) * rr * 0.8, len * t, Math.sin(a) * rr + curve); } // +z 側（下向きに使う）へ曲がる
  }
  for (let j = 0; j < segH; j++) for (let k = 0; k < segR; k++) {
    const a = j * segR + k, b = j * segR + (k + 1) % segR, c = (j + 1) * segR + k, d = (j + 1) * segR + (k + 1) % segR;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export function createRex() {
  const root = new THREE.Group();
  root.name = 'Rex';
  const bones = [], B = {}, W = {}; // 骨の配列 / 名前 → 骨 / 名前 → 休め姿勢での世界位置
  function addBone(name, parentName, x, y, z) {
    const b = new THREE.Bone(); b.name = name;
    W[name] = new THREE.Vector3(x, y, z);
    const pw = parentName ? W[parentName] : new THREE.Vector3();
    b.position.copy(W[name]).sub(pw);
    if (parentName) B[parentName].add(b);
    B[name] = b; bones.push(b); b.userData.index = bones.length - 1;
    return b;
  }
  const bi = (n) => B[n].userData.index;
  const hz = (z) => 3.22 + (z - 3.22) * 0.8; // 頭の長さを実標本（約 1.55m）に合わせて縮める変換（歯・唇・目などの位置の指定に使う）

  // =============== 骨 ===============
  addBone('root', null, 0, 0, 0);
  addBone('pelvis', 'root', 0, 3.35, 0.0);
  addBone('spine1', 'pelvis', 0, 3.45, 0.95);
  addBone('spine2', 'spine1', 0, 3.55, 1.85);
  addBone('neck1', 'spine2', 0, 3.85, 2.35);
  addBone('neck2', 'neck1', 0, 4.3, 2.8);
  addBone('neck3', 'neck2', 0, 4.7, 3.15);
  addBone('neck4', 'neck3', 0, 4.88, 3.45);
  addBone('head', 'neck4', 0, 4.95, 3.6);   // 後頭顆（頭骨の付け根）
  addBone('jaw', 'head', 0, 4.62, 3.64);    // 顎の関節
  // 尻尾（付け根から先へ 8 本）
  const TAIL = [[-0.9, 3.3], [-1.7, 3.25], [-2.5, 3.15], [-3.3, 3.0], [-4.1, 2.8], [-4.9, 2.6], [-5.6, 2.4], [-6.2, 2.25]];
  TAIL.forEach(([z, y], i) => addBone('tail' + (i + 1), i === 0 ? 'pelvis' : 'tail' + i, 0, y, z));
  // 脚・腕（左 L = +x、右 R = -x）。大腿骨 1.3 / 脛 1.2 / 中足骨 0.8 m
  for (const [S, sx] of [['L', 1], ['R', -1]]) {
    addBone('hip' + S, 'pelvis', sx * 0.55, 3.0, 0.15);
    addBone('knee' + S, 'hip' + S, sx * 0.75, 2.05, 1.0);
    addBone('ankle' + S, 'knee' + S, sx * 0.7, 0.95, 0.52);
    addBone('ball' + S, 'ankle' + S, sx * 0.7, 0.17, 0.5);
    for (const [k, dx] of [['m', 0], ['i', -0.2], ['o', 0.2]]) addBone('toe' + k + S, 'ball' + S, sx * (0.7 + dx), 0.13, 0.56);
    addBone('shoulder' + S, 'spine2', sx * 0.5, 3.15, 1.85);
    addBone('elbow' + S, 'shoulder' + S, sx * 0.55, 2.65, 2.0);
    addBone('wrist' + S, 'elbow' + S, sx * 0.5, 2.4, 2.4);
  }

  // =============== 胴・首・尻尾（1 本の管）===============
  // 制御点: 尻尾の先 → 付け根 → 腰 → 胸 → 首 → 頭の付け根。a = 半幅、b = 半高。胴は深い樽型（深さ 約 1.7m・幅 約 1.4m）、首は短く深い（高さ > 幅）
  const bodyC = [
    { p: [0, 2.25, -6.2], a: 0.04, b: 0.05 }, { p: [0, 2.4, -5.6], a: 0.09, b: 0.12 }, { p: [0, 2.6, -4.9], a: 0.15, b: 0.2 },
    { p: [0, 2.8, -4.1], a: 0.23, b: 0.3 }, { p: [0, 3.0, -3.3], a: 0.32, b: 0.43 }, { p: [0, 3.15, -2.5], a: 0.43, b: 0.57 },
    { p: [0, 3.25, -1.7], a: 0.56, b: 0.7 }, { p: [0, 3.3, -0.9], a: 0.66, b: 0.8, n: 2.4 }, { p: [0, 3.35, 0.0], a: 0.7, b: 0.82, n: 2.4, oy: -0.02 },
    { p: [0, 3.45, 0.95], a: 0.72, b: 0.88, n: 2.3, oy: -0.06 }, { p: [0, 3.55, 1.85], a: 0.58, b: 0.74 }, { p: [0, 3.85, 2.35], a: 0.46, b: 0.62 },
    { p: [0, 4.3, 2.8], a: 0.37, b: 0.52 }, { p: [0, 4.7, 3.15], a: 0.3, b: 0.42 }, { p: [0, 4.9, 3.5], a: 0.22, b: 0.27 },
  ];
  const bodyN = 120;
  const bodyStations = makeStations(bodyC, bodyN);
  // 首の皮膚のしわ（太さが周期的にわずかに変わる）。腹の皮の波打ちも少し
  let arcLen = 0;
  bodyStations.forEach((st, i) => {
    if (i > 0) arcLen += st.p.distanceTo(bodyStations[i - 1].p);
    if (st.u > 10.5) { const k = sm(10.5, 11.5, st.u) * (1 - sm(13.6, 14, st.u)), w = 1 + 0.03 * k * Math.sin(arcLen * 16); st.a *= w; st.b *= 1 + 0.02 * k * Math.sin(arcLen * 16 + 1); }
  });
  const bodyAnch = [['tail8', 0], ['tail7', 1], ['tail6', 2], ['tail5', 3], ['tail4', 4], ['tail3', 5], ['tail2', 6], ['tail1', 7], ['pelvis', 8], ['spine1', 9], ['spine2', 10], ['neck1', 11], ['neck2', 12], ['neck3', 13], ['neck4', 14]]
    .map(([n, u]) => ({ bone: bi(n), u }));
  const parts = [];
  parts.push(loft(bodyStations, bodyC.length, { radial: 30, uRep: 7, vScale: 0.9, anchors: bodyAnch, color: bodyColor }));

  // =============== 頭（頭蓋 + 上顎）===============
  // 後ろ（後頭部）は深く幅広、眼の後ろが一番幅広（眼が前を向く）、鼻先へ向けて細く低くなる。頭骨の長さ 約 1.6m
  const headC = [
    { p: [0, 5.0, 3.22], a: 0.121, b: 0.15 }, { p: [0, 5.02, 3.316], a: 0.363, b: 0.426 }, { p: [0, 5.05, 3.444], a: 0.484, b: 0.489, n: 2.3 }, { p: [0, 5.06, 3.588], a: 0.52, b: 0.477, n: 2.3 },
    { p: [0, 5.05, 3.804], a: 0.544, b: 0.451, n: 2.3 }, { p: [0, 4.98, 4.084], a: 0.436, b: 0.389, n: 2.2 }, { p: [0, 4.9, 4.364], a: 0.339, b: 0.339 },
    { p: [0, 4.85, 4.604], a: 0.303, b: 0.301 }, { p: [0, 4.8, 4.74], a: 0.242, b: 0.251 }, { p: [0, 4.78, 4.804], a: 0.085, b: 0.1 },
  ];
  const headStations = makeStations(headC, 72), headFrames = stationFrames(headStations);
  parts.push(loft(headStations, headC.length, { radial: 28, uRep: 4, vScale: 0.7, anchors: [{ bone: bi('head'), u: 0 }, { bone: bi('head'), u: 9 }], color: headColor }));
  // 下顎（歯骨 + 後ろの関節部）。上顎の下端に合わせて、口を閉じると歯がかみ合う
  const jawC = [
    { p: [0, 4.6, 3.668], a: 0.13, b: 0.13 }, { p: [0, 4.54, 3.844], a: 0.2, b: 0.15 }, { p: [0, 4.52, 4.084], a: 0.2, b: 0.15 },
    { p: [0, 4.51, 4.34], a: 0.18, b: 0.13 }, { p: [0, 4.5, 4.564], a: 0.15, b: 0.11 }, { p: [0, 4.52, 4.708], a: 0.09, b: 0.08 }, { p: [0, 4.54, 4.756], a: 0.045, b: 0.05 },
  ];
  const jawStations = makeStations(jawC, 52), jawFrames = stationFrames(jawStations);
  parts.push(loft(jawStations, jawC.length, { radial: 24, uRep: 3, vScale: 0.7, anchors: [{ bone: bi('head'), u: 0 }, { bone: bi('jaw'), u: 0.6 }, { bone: bi('jaw'), u: 6 }], color: jawColor }));
  // 舌（口の中。ピンク）
  const tongueC = [{ p: [0, 4.6, 3.804], a: 0.06, b: 0.04 }, { p: [0, 4.64, 4.084], a: 0.11, b: 0.05 }, { p: [0, 4.65, 4.404], a: 0.1, b: 0.04 }, { p: [0, 4.64, 4.604], a: 0.03, b: 0.02 }];
  parts.push(loft(makeStations(tongueC, 16), tongueC.length, { radial: 10, uRep: 1, vScale: 0.5, anchors: [{ bone: bi('jaw'), u: 0 }], color: () => [0.7, 0.32, 0.3] }));
  // 唇: 上顎の下端と下顎の上端に沿う、肉づきのよいひも。歯の根もとを覆う
  function lipLoft(stations, frames, theta, side, drop, anchors, i0, i1) {
    const ctrl = [];
    for (let i = i0; i <= i1; i += 3) { const p = surfacePoint(stations, frames, i, theta * side + (side > 0 ? 0 : Math.PI * 0), -drop); ctrl.push({ p: [p.x, p.y, p.z], a: 0.03, b: 0.045 }); }
    return ctrl;
  }
  const lipParts = [];
  for (const sx of [-1, 1]) {
    // 上唇: 上顎の歯列の根もとに沿う細いひも（歯の根もとを覆う）
    const thU = -Math.PI / 2 + sx * 0.85 + (sx < 0 ? 0 : 0);
    const cu = []; for (let i = nearestStation(headStations, hz(3.8)); i <= nearestStation(headStations, hz(5.0)); i += 4) { const p = surfacePoint(headStations, headFrames, i, thU, 0.004); cu.push({ p: [p.x, p.y + 0.02, p.z], a: 0.026, b: 0.036 }); }
    cu[cu.length - 1].a = cu[cu.length - 1].b = 0.012;
    lipParts.push(loft(makeStations(cu, 24), cu.length, { radial: 8, uRep: 1, vScale: 0.4, anchors: [{ bone: bi('head'), u: 0 }], color: lipColor }));
    // 下唇: 下顎の歯列の外側
    const thL = Math.PI / 2 - sx * 0.9;
    const cl = []; for (let i = nearestStation(jawStations, hz(3.95)); i <= nearestStation(jawStations, hz(5.02)); i += 3) { const p = surfacePoint(jawStations, jawFrames, i, thL, 0.004); cl.push({ p: [p.x, p.y - 0.01, p.z], a: 0.022, b: 0.03 }); }
    cl[cl.length - 1].a = cl[cl.length - 1].b = 0.012;
    lipParts.push(loft(makeStations(cl, 20), cl.length, { radial: 8, uRep: 1, vScale: 0.4, anchors: [{ bone: bi('jaw'), u: 0 }], color: lipColor }));
  }
  parts.push(...lipParts);
  // 鼻の骨のざらつき（鼻骨の上の稜。小さなこぶが並ぶ）
  const nasalC = []; for (let i = nearestStation(headStations, hz(4.35)); i <= nearestStation(headStations, hz(5.02)); i += 3) { const p = surfacePoint(headStations, headFrames, i, Math.PI / 2, 0.0); nasalC.push({ p: [p.x, p.y + 0.0, p.z], a: 0.045, b: 0.03 }); }
  nasalC[nasalC.length - 1].a = nasalC[nasalC.length - 1].b = 0.015; nasalC[0].a = nasalC[0].b = 0.015;
  const nasalSt = makeStations(nasalC, 30); nasalSt.forEach((s, i) => { const k = 1 + 0.35 * Math.sin(i * 1.9) * Math.sin(i * 0.7); s.a *= k; s.b *= k; });
  parts.push(loft(nasalSt, nasalC.length, { radial: 8, uRep: 1, vScale: 0.3, anchors: [{ bone: bi('head'), u: 0 }], color: () => [0.2, 0.16, 0.08] }));

  // =============== 脚・前腕 ===============
  const toeSpec = [['m', 0, 0], ['i', -0.2, -0.3], ['o', 0.2, 0.3]];
  for (const [S, sx] of [['L', 1], ['R', -1]]) {
    const legC = [
      { p: [sx * 0.55, 3.15, 0.1], a: 0.5, b: 0.6 }, { p: [sx * 0.68, 2.6, 0.55], a: 0.54, b: 0.62 }, { p: [sx * 0.75, 2.05, 1.0], a: 0.34, b: 0.37 },
      { p: [sx * 0.73, 1.5, 0.78], a: 0.28, b: 0.29 }, { p: [sx * 0.7, 0.95, 0.52], a: 0.17, b: 0.18 }, { p: [sx * 0.7, 0.55, 0.5], a: 0.21, b: 0.18 },
      { p: [sx * 0.7, 0.2, 0.5], a: 0.27, b: 0.13 }, { p: [sx * 0.7, 0.12, 0.56], a: 0.17, b: 0.08 },
    ];
    parts.push(loft(makeStations(legC, 52), legC.length, { radial: 22, ref: new THREE.Vector3(0, 0, 1), uRep: 4, vScale: 0.8,
      anchors: [{ bone: bi('hip' + S), u: 0 }, { bone: bi('hip' + S), u: 0.9 }, { bone: bi('knee' + S), u: 2 }, { bone: bi('ankle' + S), u: 4 }, { bone: bi('ball' + S), u: 6 }, { bone: bi('ball' + S), u: 7 }], color: legColor }));
    for (const [k, dx, spread] of toeSpec) {
      const x0 = sx * (0.7 + dx), tipDx = sx * spread * 0.55;
      const toeC = [
        { p: [sx * 0.7 + (x0 - sx * 0.7) * 0.4, 0.13, 0.5], a: 0.16, b: 0.11 }, { p: [x0, 0.11, 0.72], a: 0.16, b: 0.1 },
        { p: [x0 + tipDx * 0.5, 0.09, 0.98], a: 0.12, b: 0.09 }, { p: [x0 + tipDx, 0.08, 1.22], a: 0.06, b: 0.06 },
      ];
      parts.push(loft(makeStations(toeC, 14), toeC.length, { radial: 12, uRep: 2, vScale: 0.5, anchors: [{ bone: bi('toe' + k + S), u: 0 }], color: legColor }));
    }
    const armC = [
      { p: [sx * 0.5, 3.2, 1.85], a: 0.17, b: 0.17 }, { p: [sx * 0.55, 2.65, 2.0], a: 0.12, b: 0.12 }, { p: [sx * 0.5, 2.4, 2.4], a: 0.09, b: 0.08 }, { p: [sx * 0.5, 2.28, 2.5], a: 0.07, b: 0.05 },
    ];
    parts.push(loft(makeStations(armC, 18), armC.length, { radial: 12, ref: new THREE.Vector3(0, 0, 1), uRep: 2, vScale: 0.5,
      anchors: [{ bone: bi('shoulder' + S), u: 0 }, { bone: bi('elbow' + S), u: 1 }, { bone: bi('wrist' + S), u: 2.2 }], color: legColor }));
  }

  const geo = mergeGeometries(parts);
  const tex = skinTextures();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.map, normalMap: tex.normalMap, normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.84, metalness: 0 });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.castShadow = true; mesh.receiveShadow = false; mesh.frustumCulled = false;
  root.add(mesh);
  root.add(B.root);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));

  // =============== 歯 ===============
  // 本数: 上顎の前に 4（小さく、D 字）+ 上顎 12 + 下顎 13〜14（片側）。上顎は 3〜5 番目が最大（見える長さ 約 15cm）
  const ivory = new THREE.MeshStandardMaterial({ color: 0xe9dfc4, roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x14100b, roughness: 0.5 });
  const toothBatch = (boneName) => ({ pos: [], nrm: [], idx: [], bone: boneName });
  function addTooth(batch, g, p, dirDown, tiltSide, sx, backTilt) {
    // g は、先が -y・後ろへ反りが -z の歯。p に根もとの基準を置き、向きを調整する
    const geom = g.clone();
    const e = new THREE.Euler(backTilt, 0, tiltSide * sx);
    geom.applyMatrix4(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(1, dirDown ? 1 : -1, 1)));
    const base = batch.pos.length / 3, pa = geom.attributes.position, na = geom.attributes.normal;
    for (let i = 0; i < pa.count; i++) { batch.pos.push(pa.getX(i), pa.getY(i), pa.getZ(i)); batch.nrm.push(na.getX(i) * (dirDown ? 1 : 1), na.getY(i), na.getZ(i)); }
    const ix = geom.index; for (let i = 0; i < ix.count; i += 3) { if (dirDown) batch.idx.push(ix.getX(i) + base, ix.getX(i + 1) + base, ix.getX(i + 2) + base); else batch.idx.push(ix.getX(i) + base, ix.getX(i + 2) + base, ix.getX(i + 1) + base); }
  }
  function flush(batch) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(batch.pos, 3)); g.setIndex(batch.idx); g.computeVertexNormals();
    g.translate(-W[batch.bone].x, -W[batch.bone].y, -W[batch.bone].z);
    const m = new THREE.Mesh(g, ivory); m.castShadow = false; B[batch.bone].add(m);
  }
  const up = toothBatch('head'), lo = toothBatch('jaw');
  // 上顎の歯ぐきの位置: 断面の下端から外へ 0.5rad（右 +、左 -）
  const upper = [ // [z, 見える長さ]（片側 12 本）
    [4.92, 0.09], [4.82, 0.14], [4.7, 0.17], [4.58, 0.19], [4.47, 0.19], [4.36, 0.18], [4.26, 0.16], [4.16, 0.14], [4.06, 0.12], [3.97, 0.1], [3.89, 0.09], [3.82, 0.075],
  ];
  for (const sx of [-1, 1]) {
    for (const [z, crown] of upper) {
      const i = nearestStation(headStations, hz(z)), th = -Math.PI / 2 + sx * 0.85, p = surfacePoint(headStations, headFrames, i, th, 0.0).add(new THREE.Vector3(0, 0.01, 0));
      addTooth(up, toothGeometry(crown * 1.3, crown * 0.34), p, true, -0.1, sx, 0);
    }
    // 上顎の前の 4 本（片側 2 本）: 小さく、鼻先の前に並ぶ
    for (const [z, th0, crown] of [[5.04, 0.78, 0.075], [5.1, 0.45, 0.065]]) {
      const i = nearestStation(headStations, hz(z)), th = -Math.PI / 2 + sx * th0, p = surfacePoint(headStations, headFrames, i, th, 0.0).add(new THREE.Vector3(0, 0.01, 0));
      addTooth(up, toothGeometry(crown * 1.25, crown * 0.4), p, true, -0.05, sx, 0.12);
    }
  }
  const lower = [ // 下顎 13 本（片側）。前の 4〜5 本は小さく、中ほどが大きい
    [5.05, 0.06], [4.96, 0.085], [4.86, 0.11], [4.76, 0.13], [4.66, 0.145], [4.56, 0.15], [4.46, 0.15], [4.36, 0.14], [4.26, 0.13], [4.16, 0.115], [4.06, 0.1], [3.97, 0.085], [3.89, 0.07],
  ];
  for (const sx of [-1, 1]) for (const [z, crown] of lower) {
    const i = nearestStation(jawStations, hz(z)), th = Math.PI / 2 - sx * 0.9, p = surfacePoint(jawStations, jawFrames, i, th, 0.0).add(new THREE.Vector3(0, -0.03, 0));
    addTooth(lo, toothGeometry(crown * 1.25, crown * 0.33), p, false, 0.12, sx, 0);
  }
  flush(up); flush(lo);

  // =============== 爪 ===============
  function addClaw(boneName, x, y, z, dir, len, r) {
    const g = clawGeometry(len, r);
    const m = new THREE.Mesh(g, dark);
    m.position.set(x - W[boneName].x, y - W[boneName].y, z - W[boneName].z);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    m.castShadow = true; B[boneName].add(m);
  }
  for (const [S, sx] of [['L', 1], ['R', -1]]) {
    for (const [k, dx, spread] of toeSpec) {
      const x0 = sx * (0.7 + dx);
      addClaw('toe' + k + S, x0 + sx * spread * 0.55, 0.075, 1.18, new THREE.Vector3(sx * spread * 0.45, -0.3, 1), 0.34, 0.068);
    }
    // 腕の指 2 本（手のひらは内側を向く。爪は内側・下へ）
    for (const dx of [-0.04, 0.04]) addClaw('wrist' + S, sx * 0.5 + dx, 2.3, 2.5, new THREE.Vector3(-sx * 0.35, -0.8, 0.5), 0.3, 0.032);
  }

  // =============== 目・眼窩・眼窩前窓・涙骨の角・眼の後ろの角・頬の稜 ===============
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xe0a21c, roughness: 0.18, metalness: 0.1 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.15 });
  const socketMat = new THREE.MeshStandardMaterial({ color: 0x1a120a, roughness: 0.9 });
  const skinPlain = new THREE.MeshStandardMaterial({ color: 0x7a6334, map: tex.map, normalMap: tex.normalMap, roughness: 0.86 });
  const fenMat = new THREE.MeshStandardMaterial({ color: 0x5a4724, map: tex.map, normalMap: tex.normalMap, roughness: 0.9 });
  const rough = new THREE.MeshStandardMaterial({ color: 0x74603a, map: tex.map, normalMap: tex.normalMap, normalScale: new THREE.Vector2(1.5, 1.5), roughness: 0.95 });
  const H = W.head;
  const put = (mesh, x, y, z, parent = B.head) => { mesh.position.set(x - W[parent.name].x, y - W[parent.name].y, z - W[parent.name].z); parent.add(mesh); return mesh; };
  const eyeI = nearestStation(headStations, hz(3.92));
  for (const sx of [-1, 1]) {
    const eyeP = surfacePoint(headStations, headFrames, eyeI, sx > 0 ? 0.32 : Math.PI - 0.32, -0.015);
    // 眼窩（暗いくぼみ。上が丸く下が細い鍵穴形）
    const sock = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 12), socketMat); sock.scale.set(0.55, 1.05, 0.9); put(sock, eyeP.x + sx * 0.005, eyeP.y - 0.005, eyeP.z);
    const sock2 = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), socketMat); sock2.scale.set(0.5, 1.2, 0.8); put(sock2, eyeP.x + sx * 0.004, eyeP.y - 0.1, eyeP.z + 0.01);
    // 眼球（琥珀色）+ 瞳
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 18, 14), eyeMat); put(eye, eyeP.x + sx * 0.02, eyeP.y, eyeP.z + 0.01);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 8), pupilMat); pupil.scale.set(0.6, 1, 1); put(pupil, eyeP.x + sx * 0.075, eyeP.y, eyeP.z + 0.035);
    // 眉（眼の上の骨のこぶ）と、眼の後ろの角（後眼窩骨）
    const brow = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 10), rough); brow.scale.set(0.6, 0.4, 1.35); brow.rotation.z = sx * -0.22; put(brow, eyeP.x + sx * 0.0, eyeP.y + 0.115, eyeP.z - 0.02);
    const post = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), rough); post.scale.set(0.8, 0.8, 1.2); put(post, eyeP.x - sx * 0.01, eyeP.y + 0.1, eyeP.z - 0.19);
    // 涙骨の角（眼の前の上の小さな角）
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.1, 8), rough); horn.rotation.z = sx * -0.15; put(horn, eyeP.x + sx * 0.0, eyeP.y + 0.15, eyeP.z + 0.17);
    // 眼窩前窓（目と鼻の間の、暗い大きな楕円のくぼみ）
    const ai = nearestStation(headStations, hz(4.4)), ap = surfacePoint(headStations, headFrames, ai, sx > 0 ? 0.15 : Math.PI - 0.15, -0.01);
    const fen = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 10), fenMat); fen.scale.set(0.22, 0.7, 1.3); put(fen, ap.x + sx * 0.0, ap.y - 0.005, ap.z);
    // 頬の稜（頬骨の、斜めに走る骨ばった隆起）
    const ji = nearestStation(headStations, hz(4.15)), jp = surfacePoint(headStations, headFrames, ji, sx > 0 ? -0.3 : Math.PI + 0.3, 0.0);
    const jug = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), rough); jug.scale.set(0.35, 0.5, 2.2); put(jug, jp.x, jp.y + 0.01, jp.z);
    // 鼻孔（上顎の前、少し上）
    const ni = nearestStation(headStations, hz(4.93)), np = surfacePoint(headStations, headFrames, ni, sx > 0 ? 1.1 : Math.PI - 1.1, -0.01);
    const nos = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), pupilMat); nos.scale.set(0.5, 0.7, 1.5); put(nos, np.x, np.y, np.z);
  }

  root.traverse((o) => { if (o.isMesh && o !== mesh) o.castShadow = true; });
  return { group: root, bones: B, world: W, mesh, skeleton: mesh.skeleton };
}
