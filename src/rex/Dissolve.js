// ティラノのメッシュを「ノイズの境目が光りながら広がる」形で現れさせる / 消すためのシェーダー拡張。
// uDissolve を 0 → 1.05 に上げると、胸の中心から外へ向かって（ノイズで不規則に）実体化する。2 以上で無効（通常の描画）。
import * as THREE from 'three';

export const dissolve = {
  uDissolve: { value: 2 },
  uCenter: { value: new THREE.Vector3(0, 4.0, 1.4) }, // 実体化の中心（ティラノのモデル座標）
  uEdge: { value: new THREE.Color(1.0, 0.5, 0.12) },  // 境目の光の色
  uRexInv: { value: new THREE.Matrix4() },            // ティラノ本体のワールド行列の逆行列（縮尺が変わっても模様が動かない）
};

const GLSL_NOISE = `
float rhash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float rnoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(rhash(i), rhash(i + vec3(1,0,0)), f.x), mix(rhash(i + vec3(0,1,0)), rhash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(rhash(i + vec3(0,0,1)), rhash(i + vec3(1,0,1)), f.x), mix(rhash(i + vec3(0,1,1)), rhash(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;

export function installDissolve(rexGroup) {
  const done = new Set();
  rexGroup.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (done.has(m)) continue;
      done.add(m);
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, dissolve);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform mat4 uRexInv;\nvarying vec3 vRP;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvRP = (uRexInv * modelMatrix * vec4(transformed, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uDissolve;\nuniform vec3 uCenter;\nuniform vec3 uEdge;\nvarying vec3 vRP;\n' + GLSL_NOISE)
          .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
            float dF = (rnoise(vRP * 2.3) * 0.6 + rnoise(vRP * 7.0) * 0.28) * 0.55 + clamp(length(vRP - uCenter) / 8.5, 0.0, 1.0) * 0.45;
            if (dF > uDissolve) discard;`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            totalEmissiveRadiance += uEdge * smoothstep(uDissolve - 0.09, uDissolve, dF) * 5.0 * step(uDissolve, 1.5);`);
      };
      m.customProgramCacheKey = () => 'rexDissolve';
      m.needsUpdate = true;
    }
  });
}
