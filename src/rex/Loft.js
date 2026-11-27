// 断面を並べて、滑らかな管状の形（胴・首・脚・頭・尻尾）を作る道具。
// 骨（ボーン）に重みを付けて 1 枚の SkinnedMesh にまとめる。
import * as THREE from 'three';

const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

/**
 * 制御点（位置 p と、半幅 a・半高 b）から、等間隔の断面列を作る。
 * controls: [{ p:[x,y,z], a, b, n?, oy? }]   n = 断面の角の丸さ（2 = 楕円、大きいほど角ばる）、oy = 断面の中心を上へずらす量
 */
export function makeStations(controls, count) {
  const curve = new THREE.CatmullRomCurve3(controls.map((c) => new THREE.Vector3(...c.p)), false, 'catmullrom', 0.5);
  const out = [];
  const last = controls.length - 1;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1), u = t * last, k = Math.min(last - 1, Math.floor(u)), f = u - k;
    const A = controls[k], B = controls[k + 1], s = f * f * (3 - 2 * f) * 0.35 + f * 0.65; // 半径の補間を少しなめらかに
    out.push({
      p: curve.getPoint(t),
      a: A.a + (B.a - A.a) * s, b: A.b + (B.b - A.b) * s,
      n: (A.n ?? 2) + ((B.n ?? 2) - (A.n ?? 2)) * s, oy: (A.oy ?? 0) + ((B.oy ?? 0) - (A.oy ?? 0)) * s,
      u, // 制御点の番号（骨の位置を合わせるのに使う）
    });
  }
  return out;
}

/**
 * 断面列を管状のメッシュにする。
 * opt: radial 断面の分割数 / ref 断面の「上」の目安の向き / uRep 周方向のテクスチャ繰り返し（整数）/ vScale テクスチャ 1 周期あたりの長さ(m)
 *      anchors [{ bone, u }]: 骨と、その位置（制御点の番号）。この間を滑らかに重み付けする
 *      color(theta, u, stationIndex) → [r,g,b]   頂点の色（背は暗く、腹は明るく、など）
 */
export function loft(stations, controlsLen, opt) {
  const { radial = 20, ref = new THREE.Vector3(0, 1, 0), uRep = 3, vScale = 1.1, anchors, color } = opt;
  const N = stations.length, R = radial + 1;
  const V = N * R + 2; // 最後の 2 つは、両端のふた用の中心点
  const pos = new Float32Array(V * 3), uv = new Float32Array(V * 2), col = new Float32Array(V * 3);
  const si = new Uint16Array(V * 4), sw = new Float32Array(V * 4);
  const idx = [];
  // 各断面の座標系（接線 T・右 Rt・上 Up）
  const T = [], Rt = [], Up = [];
  for (let i = 0; i < N; i++) {
    const a = stations[Math.max(0, i - 1)].p, b = stations[Math.min(N - 1, i + 1)].p;
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    const r = new THREE.Vector3().crossVectors(ref, t).normalize();
    const u = new THREE.Vector3().crossVectors(t, r).normalize();
    T.push(t); Rt.push(r); Up.push(u);
  }
  let arc = 0;
  const sortedAnchors = [...anchors].sort((p, q) => p.u - q.u);
  for (let i = 0; i < N; i++) {
    const s = stations[i];
    if (i > 0) arc += s.p.distanceTo(stations[i - 1].p);
    // 骨の重み
    let b0 = sortedAnchors[0], b1 = sortedAnchors[0], w = 0;
    if (s.u >= sortedAnchors[sortedAnchors.length - 1].u) b0 = b1 = sortedAnchors[sortedAnchors.length - 1];
    else if (s.u > sortedAnchors[0].u) {
      for (let k = 0; k < sortedAnchors.length - 1; k++) if (s.u >= sortedAnchors[k].u && s.u <= sortedAnchors[k + 1].u) {
        b0 = sortedAnchors[k]; b1 = sortedAnchors[k + 1]; w = smooth((s.u - b0.u) / (b1.u - b0.u)); break;
      }
    }
    for (let k = 0; k < R; k++) {
      const th = (k / radial) * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th), e = 2 / s.n;
      const X = Math.sign(c) * Math.pow(Math.abs(c), e) * s.a, Y = Math.sign(sn) * Math.pow(Math.abs(sn), e) * s.b + s.oy;
      const o = (i * R + k) * 3;
      pos[o] = s.p.x + Rt[i].x * X + Up[i].x * Y;
      pos[o + 1] = s.p.y + Rt[i].y * X + Up[i].y * Y;
      pos[o + 2] = s.p.z + Rt[i].z * X + Up[i].z * Y;
      uv[(i * R + k) * 2] = (k / radial) * uRep;
      uv[(i * R + k) * 2 + 1] = arc / vScale;
      const cc = color ? color(th, s.u, i / (N - 1), { x: pos[o], y: pos[o + 1], z: pos[o + 2] }) : [0.4, 0.33, 0.2]; // 最後の引数 = 頂点の位置（斑の模様に使う）
      col[o] = cc[0]; col[o + 1] = cc[1]; col[o + 2] = cc[2];
      const q = (i * R + k) * 4;
      si[q] = b0.bone; si[q + 1] = b1.bone; sw[q] = 1 - w; sw[q + 1] = w;
      if (b0.bone === b1.bone) { sw[q] = 1; sw[q + 1] = 0; }
    }
  }
  for (let i = 0; i < N - 1; i++) for (let k = 0; k < radial; k++) {
    const a = i * R + k, b = a + 1, c = a + R, d = c + 1;
    idx.push(a, b, c, b, d, c); // 外向きが表になる向き
  }
  // 両端のふた: 端の断面の中心点と、輪をつなぐ扇形
  for (const [e, i] of [[0, 0], [1, N - 1]]) {
    const c = N * R + e, st = stations[i];
    pos[c * 3] = st.p.x + Up[i].x * st.oy; pos[c * 3 + 1] = st.p.y + Up[i].y * st.oy; pos[c * 3 + 2] = st.p.z + Up[i].z * st.oy;
    for (let q = 0; q < 4; q++) { si[c * 4 + q] = si[i * R * 4 + q]; sw[c * 4 + q] = sw[i * R * 4 + q]; }
    for (let q = 0; q < 3; q++) col[c * 3 + q] = col[i * R * 3 + q];
    uv[c * 2] = uv[i * R * 2]; uv[c * 2 + 1] = uv[i * R * 2 + 1];
    for (let k = 0; k < radial; k++) { const a = i * R + k, b = a + 1; if (e === 0) idx.push(c, b, a); else idx.push(c, a, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // 継ぎ目（k=0 と k=radial）の法線をそろえる
  const nm = g.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    const a = i * R, b = i * R + radial;
    v.set(nm.getX(a) + nm.getX(b), nm.getY(a) + nm.getY(b), nm.getZ(a) + nm.getZ(b)).normalize();
    nm.setXYZ(a, v.x, v.y, v.z); nm.setXYZ(b, v.x, v.y, v.z);
  }
  return g;
}

// 複数のジオメトリを 1 つにまとめる（同じ属性構成のもの）
export function mergeGeometries(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index.count; }
  const attrs = { position: 3, normal: 3, uv: 2, color: 3, skinIndex: 4, skinWeight: 4 };
  const out = new THREE.BufferGeometry();
  for (const [name, size] of Object.entries(attrs)) {
    const Ctor = name === 'skinIndex' ? Uint16Array : Float32Array;
    const arr = new Ctor(nv * size);
    let o = 0;
    for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const index = new Uint32Array(ni);
  let io = 0, vo = 0;
  for (const g of list) { for (let i = 0; i < g.index.count; i++) index[io++] = g.index.getX(i) + vo; vo += g.attributes.position.count; }
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}


// ---- 断面の表面上の点（歯・唇・目などを、皮膚の上に正しく置くため）----
// 断面列 stations の各断面の座標系（右 R・上 Up）。loft() と同じ作り方
export function stationFrames(stations, ref = new THREE.Vector3(0, 1, 0)) {
  const N = stations.length, R = [], Up = [], T = [];
  for (let i = 0; i < N; i++) {
    const a = stations[Math.max(0, i - 1)].p, b = stations[Math.min(N - 1, i + 1)].p;
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    const r = new THREE.Vector3().crossVectors(ref, t).normalize();
    R.push(r); Up.push(new THREE.Vector3().crossVectors(t, r).normalize()); T.push(t);
  }
  return { R, Up, T };
}
// 断面 i の、角度 th（0 = 右、π/2 = 上、-π/2 = 下）の位置。off = 面から外へ（負で内側へ）の距離
export function surfacePoint(stations, frames, i, th, off = 0) {
  const s = stations[i], c = Math.cos(th), sn = Math.sin(th), e = 2 / s.n;
  const X = Math.sign(c) * Math.pow(Math.abs(c), e) * s.a, Y = Math.sign(sn) * Math.pow(Math.abs(sn), e) * s.b + s.oy;
  const p = stations[i].p.clone().addScaledVector(frames.R[i], X).addScaledVector(frames.Up[i], Y);
  if (off) { const out = new THREE.Vector3().addScaledVector(frames.R[i], X / s.a).addScaledVector(frames.Up[i], (Y - s.oy) / s.b).normalize(); p.addScaledVector(out, off); }
  return p;
}
// 位置 z に一番近い断面の番号（頭のように、ほぼ +z へ伸びる管用）
export function nearestStation(stations, z) {
  let best = 0, d = 1e9;
  stations.forEach((s, i) => { const k = Math.abs(s.p.z - z); if (k < d) { d = k; best = i; } });
  return best;
}
