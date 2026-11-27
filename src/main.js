// マップ（ステージ）とキャラクターの「形」だけを表示する最小のビューア。操作・戦闘・通信などは含まない。
import * as THREE from 'three';
import { createStage } from './stage/Stage.js';
import { createCharacter } from './character/Character.js';
import { PlayerController } from './character/PlayerController.js';
import { TouchControls } from './ui/TouchControls.js';
import { createRex, REX_SCALE } from './rex/Rex.js';
import { RexAnimator } from './rex/RexAnimator.js';
import { RexController } from './rex/RexController.js';
import { installDissolve } from './rex/Dissolve.js';
import { Transformation } from './rex/Transform.js';
import * as Sound from './rex/RexAudio.js';

const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true }) // 遠くでも、近い面どうしがちらつかないように;
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87c5ff);
scene.fog = new THREE.Fog(0x87c5ff, 160, 420);
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 1000);

const hemi = new THREE.HemisphereLight(0xdff1ff, 0x5a7a3a, 1.4);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(60, 110, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.01;
Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 1, far: 260 });
scene.add(sun);

const stage = createStage();
scene.add(stage.group);

const chars = [
  createCharacter({ name: 'P1', shirt: 0x1e88e5, pants: 0x2e3a4b, hair: 0x4a2c17, hairStyle: 'short', face: 'smile', sleeves: 'short' }),
  createCharacter({ name: 'P2', shirt: 0xe53935, pants: 0x3b2e2e, hair: 0x222222, hairStyle: 'spiky', face: 'smile', sleeves: 'short' }),
];
chars[0].group.position.set(-1, 0, 0);
chars[0].group.rotation.y = Math.PI / 2;
chars[1].group.position.set(1, 0, 0);
chars[1].group.rotation.y = -Math.PI / 2;
for (const c of chars) {
  scene.add(c.group); c.animator.play(c === chars[0] ? 'stand' : 'fight', 0);
  c.group.position.y = stage.groundY(c.group.position.x, c.group.position.z); // 足元を地面の高さに合わせる（広場は道路より 0.14 高い）
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// 操作: WASD / 矢印 = 移動（カメラから見た向き）、Shift = 走る、Space = ジャンプ、V = 公園の近く⇔街の全景
//        ドラッグ = 視点、ホイール = 距離
const keys = new Set(), pressed = new Set();
addEventListener('keydown', (e) => { if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault(); if (!e.repeat) pressed.add(e.code); keys.add(e.code); if (e.code === 'KeyV') toggleOverview(); });
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const view = { yaw: 0.6, pitch: 0.28, dist: 3.2, goal: 3.2, target: new THREE.Vector3(-1, 0.6, 0), overview: false };
let drag = null;
renderer.domElement.addEventListener('pointerdown', (e) => { if (!drag) drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.id) drag = null; });
addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.id) drag = null; });
addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  view.yaw -= (e.clientX - drag.x) * 0.006; view.pitch = Math.max(-0.1, Math.min(1.45, view.pitch + (e.clientY - drag.y) * 0.005));
  drag.x = e.clientX; drag.y = e.clientY;
});
addEventListener('wheel', (e) => { view.goal = Math.max(1.2, Math.min(260, view.goal * Math.exp(e.deltaY * 0.001))); }, { passive: true });
function homeDist() { return form === 'rex' ? 8.5 : 3.2; }
function toggleOverview() { view.overview = !view.overview; view.goal = view.overview ? 150 : homeDist(); view.dist = view.goal; view.pitch = view.overview ? 0.75 : 0.28; }
window.__view = view;
window.__chars = chars;
window.__stage = stage;
window.__scene = scene;

const player = new PlayerController(chars[0], stage);
const touch = new TouchControls(); // スマホ: 左のスティック（倒し切ると走る）、右下のジャンプ・変身（ティラノの間は 咆哮・咬みつき も）
window.__player = player;

// ---- ティラノ ----
let form = 'human'; // 'human' | 'transforming' | 'rex'
const rex = createRex();
rex.group.visible = false; rex.group.scale.setScalar(REX_SCALE);
scene.add(rex.group);
installDissolve(rex.group);
const rexAnim = new RexAnimator(rex);
const rexCtl = new RexController(rex, rexAnim, stage);
const flashEl = document.createElement('div');
flashEl.style.cssText = 'position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:20';
document.body.appendChild(flashEl);
const transform = new Transformation({ scene, human: chars[0], rex, anim: rexAnim, lights: [{ light: hemi, base: 1.4 }, { light: sun, base: 1.8 }], flashEl });
let footShake = 0;
rexAnim.onFootfall = (strength) => { footShake = Math.max(footShake, 0.012 * strength); Sound.stomp(strength); };
transform.onDone = (mode) => {
  if (mode === 'forward') { form = 'rex'; rexCtl.place(rex.group.position.x, rex.group.position.y, rex.group.position.z, transform.yaw); }
  else { form = 'human'; player.vx = player.vz = player.vy = 0; player.state = 'ground'; }
  touch.setRex(form === 'rex');
  view.goal = homeDist();
};
window.__rex = rex; window.__transform = transform; window.__rexCtl = rexCtl; window.__form = () => form;

const hud = document.createElement('div');
hud.style.cssText = 'position:fixed;left:12px;bottom:10px;color:#fff;font:13px/1.5 system-ui,sans-serif;text-shadow:0 1px 2px #0008;pointer-events:none';
hud.id = 'hud';
hud.textContent = 'WASD / 矢印: 移動　Shift: 走る　Space: ジャンプ　T: ティラノに変身 / 戻る　R: 咆哮　F: 咬みつき　ドラッグ: 視点　ホイール: 距離　V: 全景';
document.body.appendChild(hud);

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  // 入力 → カメラから見た進行方向
  let f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  let rt = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  if (f === 0 && rt === 0) { f = touch.y; rt = touch.x; } // キーを押していなければスティック（倒した量で速さが変わる）
  const fx = -Math.sin(view.yaw), fz = -Math.cos(view.yaw);
  const mx = fx * f + -fz * rt, mz = fz * f + fx * rt;
  const ml = Math.hypot(mx, mz);
  const dirX = ml > 0 ? mx / Math.max(1, ml) : 0, dirZ = ml > 0 ? mz / Math.max(1, ml) : 0;
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.run;
  const wantXform = pressed.has('KeyT') | touch.take('xform');
  const wantRoar = pressed.has('KeyR') | touch.take('roar'), wantBite = pressed.has('KeyF') | touch.take('bite');
  pressed.clear();
  const jump = keys.has('Space') || touch.takeJump();

  // 変身（人 ⇄ ティラノ）
  if (wantXform && !transform.active) {
    if (form === 'human' && player.state === 'ground') {
      form = 'transforming'; transform.forward(chars[0].group.position, chars[0].group.rotation.y); view.goal = 3.2;
    } else if (form === 'rex' && rexCtl.roarT < 0 && rexCtl.biteT < 0) {
      form = 'transforming'; transform.reverse(rex.group.position, rex.group.rotation.y); view.goal = 3.2;
    }
  }
  if (form === 'human') {
    player.update(dt, { x: dirX, z: dirZ, run, jump });
    // 相手と体が重ならないように押し離す
    const a0 = chars[0].group.position, b0 = chars[1].group.position, ddx = a0.x - b0.x, ddz = a0.z - b0.z, dd = Math.hypot(ddx, ddz);
    if (dd < 0.45 && dd > 1e-5) { a0.x = b0.x + (ddx / dd) * 0.45; a0.z = b0.z + (ddz / dd) * 0.45; }
  } else if (form === 'rex') {
    rexCtl.update(dt, { x: dirX, z: dirZ, run, roar: wantRoar, bite: wantBite });
    for (const ev of rexCtl.events.splice(0)) if (ev.type === 'roar') { Sound.roar(1.7); footShake = Math.max(footShake, 0.03); }
  }
  transform.update(dt);
  for (const c of chars) c.update(dt);
  hud.style.display = touch.enabled ? 'none' : '';

  // カメラ: いまの姿を追う（全景のときは街の中心）
  const rexPos = rex.group.position, humPos = chars[0].group.position;
  const focus = form === 'human' ? new THREE.Vector3(humPos.x, humPos.y * 0.5 + 0.6, humPos.z)
    : form === 'rex' ? new THREE.Vector3(rexPos.x, rexPos.y + 1.7, rexPos.z)
    : new THREE.Vector3(transform.base.x, transform.base.y + 0.9, transform.base.z);
  const tgt = view.overview ? new THREE.Vector3(0, 10, 0) : focus;
  view.target.lerp(tgt, 1 - Math.exp(-8 * dt));
  if (transform.active && transform.cam.goal != null) view.goal = transform.cam.goal;
  view.dist += (view.goal - view.dist) * (1 - Math.exp(-(form === 'transforming' ? (transform.mode === 'forward' ? 1.3 : 3) : 3) * dt));
  const fxc = transform.active ? transform.cam : { shake: 0, fov: 0, dist: 1 };
  const distEff = view.dist * fxc.dist;
  const cp = Math.cos(view.pitch);
  camera.position.set(view.target.x + Math.sin(view.yaw) * cp * distEff, view.target.y + Math.sin(view.pitch) * distEff, view.target.z + Math.cos(view.yaw) * cp * distEff);
  camera.lookAt(view.target);
  // 画面の揺れ（変身・咆哮・足音）と、画角の変化
  footShake *= Math.exp(-7 * dt);
  const amp = (fxc.shake + footShake) * distEff * 0.35;
  if (amp > 1e-4) camera.position.add(new THREE.Vector3((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp));
  const fov = 55 + fxc.fov;
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  renderer.render(scene, camera);
});
