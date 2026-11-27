// ティラノサウルス（手続き生成）。全長 約 12.3m、腰の高さ 約 3.7m（実寸メートルで作り、最後に 1 単位 ≒ 2.365m の縮尺を掛ける）。
//   - 胴・首・尻尾は 1 本の連続した管（背骨に沿って断面を並べる）。頭・下顎・脚・前腕も同様
//   - 1 つの SkinnedMesh + ボーン。歯・爪・目は骨に付く小さな別メッシュ
//   - 皮膚: 小さな粒状のうろこ（法線マップ）に、背は暗く腹は明るい色、背の縞
// 姿勢は +Z 向き、足元が y=0。
import * as THREE from 'three';
import { makeStations, loft, mergeGeometries } from './Loft.js';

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

// ---------- 色: 背は暗い緑褐色、体側は中間、腹は明るいクリーム色。背に縞 ----------
const C_DORSAL = [0.17, 0.15, 0.06], C_FLANK = [0.42, 0.32, 0.13], C_BELLY = [0.78, 0.64, 0.38], C_MOUTH = [0.62, 0.28, 0.26];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function bodyColor(th, u, t) {
  const s = Math.sin(th); // +1 背 … -1 腹
  let c = s > 0.2 ? mix(C_FLANK, C_DORSAL, sm(0.2, 0.85, s)) : mix(C_BELLY, C_FLANK, sm(-0.75, 0.2, s));
  const stripe = sm(0.45, 0.8, Math.sin(u * 2.7)) * sm(0.1, 0.6, s); // 背から体側へ下りる暗い縞
  c = mix(c, [0.10, 0.08, 0.05], stripe * 0.55);
  return c;
}
function headColor(th, u, t) {
  const s = Math.sin(th);
  if (s < -0.55) return mix(C_BELLY, C_MOUTH, sm(-0.55, -0.9, s)); // 口の内側（上顎の裏）
  return s > 0.1 ? mix(C_FLANK, C_DORSAL, sm(0.1, 0.9, s)) : mix(C_BELLY, C_FLANK, sm(-0.55, 0.1, s));
}
function jawColor(th, u, t) {
  const s = Math.sin(th);
  if (s > 0.55) return mix(C_BELLY, C_MOUTH, sm(0.55, 0.9, s)); // 口の内側（下顎の上）
  return s > -0.1 ? mix(C_BELLY, C_FLANK, sm(0.55, -0.1, s) * 0.8) : C_BELLY;
}
const legColor = (th) => mix(C_BELLY, C_FLANK, sm(-0.6, 0.4, Math.sin(th) * 0.5 + 0.5 - 0.3)).map((v, i) => v * [0.85, 0.85, 0.85][i]);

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

  // =============== 骨 ===============
  addBone('root', null, 0, 0, 0);
  addBone('pelvis', 'root', 0, 3.78, 0.0);
  addBone('spine1', 'pelvis', 0, 3.85, 0.9);
  addBone('spine2', 'spine1', 0, 3.95, 1.6);
  addBone('neck1', 'spine2', 0, 4.3, 2.05);
  addBone('neck2', 'neck1', 0, 4.7, 2.45);
  addBone('neck3', 'neck2', 0, 5.05, 2.8);
  addBone('neck4', 'neck3', 0, 5.25, 3.05);
  addBone('head', 'neck4', 0, 5.3, 3.2);
  addBone('jaw', 'head', 0, 4.95, 3.3);
  // 尻尾（付け根から先へ）
  const TAIL = [[-0.9, 3.72], [-1.8, 3.65], [-2.7, 3.5], [-3.6, 3.25], [-4.5, 2.95], [-5.4, 2.65], [-6.3, 2.3], [-7.0, 2.1]];
  TAIL.forEach(([z, y], i) => addBone('tail' + (i + 1), i === 0 ? 'pelvis' : 'tail' + i, 0, y, z));
  // 脚・腕（左 L = +x、右 R = -x）
  for (const [S, sx] of [['L', 1], ['R', -1]]) {
    addBone('hip' + S, 'pelvis', sx * 0.55, 3.3, 0.2);
    addBone('knee' + S, 'hip' + S, sx * 0.72, 2.3, 1.0);
    addBone('ankle' + S, 'knee' + S, sx * 0.68, 0.95, 0.35);
    addBone('ball' + S, 'ankle' + S, sx * 0.68, 0.14, 0.5);
    for (const [k, dx] of [['m', 0], ['i', -0.2], ['o', 0.2]]) addBone('toe' + k + S, 'ball' + S, sx * (0.68 + dx), 0.12, 0.55);
    addBone('shoulder' + S, 'spine2', sx * 0.42, 3.5, 1.65);
    addBone('elbow' + S, 'shoulder' + S, sx * 0.48, 2.95, 1.85);
    addBone('wrist' + S, 'elbow' + S, sx * 0.46, 2.65, 2.25);
  }

  // =============== 胴・首・尻尾（1 本の管）===============
  // 制御点: 尻尾の先 → 付け根 → 腰 → 胸 → 首 → 頭の付け根
  const bodyC = [
    { p: [0, 2.1, -7.0], a: 0.05, b: 0.06 }, { p: [0, 2.3, -6.3], a: 0.11, b: 0.14 }, { p: [0, 2.65, -5.4], a: 0.19, b: 0.24 },
    { p: [0, 2.95, -4.5], a: 0.28, b: 0.36 }, { p: [0, 3.25, -3.6], a: 0.38, b: 0.5 }, { p: [0, 3.5, -2.7], a: 0.5, b: 0.66 },
    { p: [0, 3.65, -1.8], a: 0.62, b: 0.82 }, { p: [0, 3.72, -0.9], a: 0.72, b: 0.95, n: 2.4 }, { p: [0, 3.78, 0.0], a: 0.76, b: 1.0, n: 2.4 },
    { p: [0, 3.85, 0.9], a: 0.78, b: 1.02, n: 2.3 }, { p: [0, 3.95, 1.6], a: 0.62, b: 0.86 }, { p: [0, 4.3, 2.05], a: 0.5, b: 0.64 },
    { p: [0, 4.7, 2.45], a: 0.42, b: 0.52 }, { p: [0, 5.05, 2.8], a: 0.37, b: 0.46 }, { p: [0, 5.3, 3.5], a: 0.36, b: 0.4 },
  ];
  const bodyN = 96, last = bodyC.length - 1;
  const bodyAnch = [['tail8', 0], ['tail7', 1], ['tail6', 2], ['tail5', 3], ['tail4', 4], ['tail3', 5], ['tail2', 6], ['tail1', 7], ['pelvis', 8], ['spine1', 9], ['spine2', 10], ['neck1', 11], ['neck2', 12], ['neck3', 13], ['neck4', 14]]
    .map(([n, u]) => ({ bone: bi(n), u }));
  const parts = [];
  parts.push(loft(makeStations(bodyC, bodyN), bodyC.length, { radial: 26, uRep: 7, vScale: 0.9, anchors: bodyAnch, color: bodyColor }));

  // =============== 頭（上顎〜頭蓋）・下顎 ===============
  const headC = [
    { p: [0, 5.38, 3.0], a: 0.12, b: 0.14 }, { p: [0, 5.4, 3.12], a: 0.36, b: 0.4 }, { p: [0, 5.42, 3.42], a: 0.46, b: 0.44, n: 2.3 }, { p: [0, 5.4, 3.75], a: 0.47, b: 0.43, n: 2.3 },
    { p: [0, 5.32, 4.1], a: 0.38, b: 0.36 }, { p: [0, 5.23, 4.4], a: 0.32, b: 0.3 }, { p: [0, 5.15, 4.68], a: 0.29, b: 0.25 },
    { p: [0, 5.1, 4.88], a: 0.27, b: 0.2 }, { p: [0, 5.08, 4.98], a: 0.07, b: 0.06 },
  ];
  const headAnch = [{ bone: bi('head'), u: 0 }, { bone: bi('head'), u: 8 }];
  parts.push(loft(makeStations(headC, 44), headC.length, { radial: 22, uRep: 4, vScale: 0.7, anchors: headAnch, color: headColor }));
  const jawC = [
    { p: [0, 4.97, 3.28], a: 0.2, b: 0.2 }, { p: [0, 4.86, 3.7], a: 0.29, b: 0.2 }, { p: [0, 4.82, 4.05], a: 0.28, b: 0.17 },
    { p: [0, 4.85, 4.4], a: 0.24, b: 0.14 }, { p: [0, 4.9, 4.7], a: 0.2, b: 0.12 }, { p: [0, 4.93, 4.92], a: 0.09, b: 0.07 },
  ];
  parts.push(loft(makeStations(jawC, 32), jawC.length, { radial: 18, uRep: 3, vScale: 0.7, anchors: [{ bone: bi('head'), u: 0 }, { bone: bi('jaw'), u: 0.7 }, { bone: bi('jaw'), u: 5 }], color: jawColor }));

  // =============== 脚・前腕 ===============
  for (const [S, sx] of [['L', 1], ['R', -1]]) {
    const legC = [
      { p: [sx * 0.55, 3.35, 0.15], a: 0.5, b: 0.62 }, { p: [sx * 0.68, 2.85, 0.55], a: 0.52, b: 0.6 }, { p: [sx * 0.74, 2.3, 1.0], a: 0.33, b: 0.36 },
      { p: [sx * 0.7, 1.7, 0.7], a: 0.3, b: 0.3 }, { p: [sx * 0.68, 0.95, 0.35], a: 0.2, b: 0.2 }, { p: [sx * 0.68, 0.5, 0.43], a: 0.24, b: 0.2 },
      { p: [sx * 0.68, 0.17, 0.5], a: 0.28, b: 0.13 }, { p: [sx * 0.68, 0.1, 0.56], a: 0.17, b: 0.08 },
    ];
    parts.push(loft(makeStations(legC, 44), legC.length, { radial: 20, ref: new THREE.Vector3(0, 0, 1), uRep: 4, vScale: 0.8,
      anchors: [{ bone: bi('hip' + S), u: 0 }, { bone: bi('hip' + S), u: 0.9 }, { bone: bi('knee' + S), u: 2 }, { bone: bi('ankle' + S), u: 4 }, { bone: bi('ball' + S), u: 6 }, { bone: bi('ball' + S), u: 7 }], color: legColor }));
    // 足指（中・内・外）
    for (const [k, dx, spread] of [['m', 0, 0], ['i', -0.19, -0.3], ['o', 0.19, 0.3]]) {
      const x0 = sx * (0.68 + dx), tipDx = sx * spread * 0.55;
      const toeC = [
        { p: [sx * 0.68 + (x0 - sx * 0.68) * 0.4, 0.12, 0.5], a: 0.16, b: 0.11 }, { p: [x0, 0.1, 0.72], a: 0.16, b: 0.1 },
        { p: [x0 + tipDx * 0.5, 0.08, 0.98], a: 0.12, b: 0.09 }, { p: [x0 + tipDx, 0.08, 1.22], a: 0.06, b: 0.06 },
      ];
      parts.push(loft(makeStations(toeC, 14), toeC.length, { radial: 12, uRep: 2, vScale: 0.5, anchors: [{ bone: bi('toe' + k + S), u: 0 }], color: legColor }));
    }
    const armC = [
      { p: [sx * 0.42, 3.5, 1.65], a: 0.17, b: 0.17 }, { p: [sx * 0.48, 2.95, 1.85], a: 0.12, b: 0.12 }, { p: [sx * 0.46, 2.65, 2.25], a: 0.09, b: 0.08 }, { p: [sx * 0.46, 2.5, 2.38], a: 0.06, b: 0.04 },
    ];
    parts.push(loft(makeStations(armC, 18), armC.length, { radial: 12, ref: new THREE.Vector3(0, 0, 1), uRep: 2, vScale: 0.5,
      anchors: [{ bone: bi('shoulder' + S), u: 0 }, { bone: bi('elbow' + S), u: 1 }, { bone: bi('wrist' + S), u: 2.2 }], color: legColor }));
  }

  const geo = mergeGeometries(parts);
  const tex = skinTextures();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.map, normalMap: tex.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.82, metalness: 0 });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.castShadow = true; mesh.receiveShadow = false; mesh.frustumCulled = false;
  root.add(mesh);
  root.add(B.root);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));

  // =============== 歯・爪・目・鼻の孔 ===============
  const ivory = new THREE.MeshStandardMaterial({ color: 0xe7dcc0, roughness: 0.45 });
  const claw = new THREE.MeshStandardMaterial({ color: 0x1b1712, roughness: 0.4 });
  function toothGeo(h, r) { return new THREE.ConeGeometry(r, h, 7, 1).translate(0, -h / 2, 0); } // 先が下
  function addTeeth(boneName, upper) {
    const list = [];
    const edge = upper ? headC : jawC;
    const stations = makeStations(edge, 40);
    const startI = upper ? 13 : 9, endI = upper ? 38 : 30; // 口の前の方だけ
    for (let i = startI; i <= endI; i += 2) {
      const s = stations[i], size = (upper ? 0.09 : 0.08) + 0.08 * Math.sin(Math.min(1, (i - startI) / (endI - startI)) * Math.PI);
      for (const sx of [-1, 1]) {
        const geom = toothGeo(size * (upper ? 1.15 : 1), size * 0.3);
        const m = new THREE.Matrix4();
        const px = sx * s.a * 0.92, py = s.p.y + (upper ? -s.b * 0.86 : s.b * 0.85), pz = s.p.z;
        m.compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(upper ? 0.12 : Math.PI - 0.12, 0, sx * 0.08)), new THREE.Vector3(1, 1, 1));
        geom.applyMatrix4(m); list.push(geom);
      }
    }
    // 一つの BufferGeometry にまとめ、骨に付ける（骨のローカル座標に直す）
    let nv = 0; for (const g of list) nv += g.attributes.position.count;
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), ind = [];
    let o = 0, vo = 0;
    for (const g of list) { pos.set(g.attributes.position.array, o); nrm.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; for (let i = 0; i < g.index.count; i++) ind.push(g.index.getX(i) + vo); vo += g.attributes.position.count; }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); gg.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); gg.setIndex(ind);
    gg.translate(-W[boneName].x, -W[boneName].y, -W[boneName].z);
    const tm = new THREE.Mesh(gg, ivory); tm.castShadow = false; B[boneName].add(tm);
  }
  addTeeth('head', true);
  addTeeth('jaw', false);
  // 爪（足指の先・腕の先）
  function addClaw(boneName, x, y, z, dir, len, r) {
    const g = new THREE.ConeGeometry(r, len, 8).translate(0, len / 2, 0); // 先が +y
    const m = new THREE.Mesh(g, claw);
    m.position.set(x - W[boneName].x, y - W[boneName].y, z - W[boneName].z);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    m.castShadow = true; B[boneName].add(m);
  }
  for (const [S, sx] of [['L', 1], ['R', -1]]) {
    for (const [k, dx, spread] of [['m', 0, 0], ['i', -0.19, -0.3], ['o', 0.19, 0.3]]) {
      const x0 = sx * (0.68 + dx);
      addClaw('toe' + k + S, x0 + sx * spread * 0.55, 0.08, 1.2, new THREE.Vector3(sx * spread * 0.4, -0.25, 1), 0.3, 0.06);
    }
    for (const dx of [-0.045, 0.045]) addClaw('wrist' + S, sx * 0.46 + dx, 2.5, 2.37, new THREE.Vector3(0, -0.8, 0.6), 0.28, 0.025);
  }
  // 目（琥珀色）と眉・涙骨のこぶ、鼻の孔
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xd9a21b, roughness: 0.25, metalness: 0.1 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.2 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0x8a7440, map: tex.map, normalMap: tex.normalMap, roughness: 0.85 });
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), eyeMat);
    eye.position.set(sx * 0.43 - W.head.x, 5.5 - W.head.y, 3.8 - W.head.z); B.head.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), pupilMat);
    pupil.position.set(sx * 0.49 - W.head.x, 5.5 - W.head.y, 3.82 - W.head.z); B.head.add(pupil);
    const brow = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10), skinMat);
    brow.scale.set(0.7, 0.4, 1.3); brow.position.set(sx * 0.38, 5.62, 3.8); brow.position.sub(W.head); brow.rotation.z = sx * -0.25; B.head.add(brow);
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 8), skinMat);
    horn.position.set(sx * 0.33, 5.6, 4.05).sub(W.head); B.head.add(horn);
    const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), pupilMat);
    nostril.scale.set(0.8, 0.6, 1.5); nostril.position.set(sx * 0.13, 5.24, 4.88).sub(W.head); B.head.add(nostril);
  }
  root.traverse((o) => { if (o.isMesh && o !== mesh) o.castShadow = true; });

  return { group: root, bones: B, world: W, mesh, skeleton: mesh.skeleton };
}
