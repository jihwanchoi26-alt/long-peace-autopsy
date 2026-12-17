import * as THREE from 'three';
import { lin } from './palette.js';
import {
  floorTextures, wallTileTexture, plasterTexture, ceilingTexture,
  monitorTexture, clockTexture, xrayTexture
} from './textures.js';

export const FLOOR_Y = -0.92;          // 검안대 높이에 맞춘 바닥
export const ROOM = { w: 9, d: 11, h: 3.4 };
export const CEIL_Y = FLOOR_Y + ROOM.h;
const WAIN = 1.45;                     // 벽 타일 높이(그 위는 페인트 회벽)

/**
 * 병원 부검실. 검안대(부검대)를 원점에 두고 그 주위를 세운다.
 * 모두 프리미티브라 폴리곤이 가볍다 — 무거운 건 시신 모델 하나뿐이다.
 *
 * @returns {{blockers: THREE.Box3[], lampTarget: THREE.Object3D, lights: object, update: (t:number)=>void}}
 *   blockers: 플레이어가 통과하지 못할 상자들(월드 좌표, y 는 무시하고 x/z 만 쓴다)
 *   lights:   stage 가 실제 조명을 달 자리(형광등 줄, 판독기)
 */
export function buildRoom(scene) {
  const blockers = [];
  const tickers = [];
  const hw = ROOM.w / 2, hd = ROOM.d / 2;

  const box = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  const put = (mesh, x, y, z, parent = scene) => { mesh.position.set(x, y, z); parent.add(mesh); return mesh; };
  const block = (mesh, pad = 0.12) => {
    mesh.updateWorldMatrix(true, false);
    blockers.push(new THREE.Box3().setFromObject(mesh).expandByScalar(pad));
    return mesh;
  };
  /** a → b 를 잇는 원통 */
  const tube = (a, b, r, mat, parent = scene, seg = 12) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, dir.length(), seg), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    parent.add(m);
    return m;
  };
  /** 평면 UV 를 실제 크기(m) / 무늬 한 장 크기로 늘린다 — 벽마다 텍스처를 복제하지 않아도 된다. */
  const plane = (w, h, mat, tile) => {
    const g = new THREE.PlaneGeometry(w, h);
    if (tile) {
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * h / tile);
    }
    return new THREE.Mesh(g, mat);
  };

  // ── 재질 ──
  const floorTex = floorTextures(1);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex.map, roughnessMap: floorTex.roughnessMap, roughness: 1, metalness: 0
  });
  const tileMat = new THREE.MeshStandardMaterial({ map: wallTileTexture(), roughness: 0.26, metalness: 0 });
  const plasterMat = new THREE.MeshStandardMaterial({ map: plasterTexture(), roughness: 0.92, metalness: 0 });
  const ceilMat = new THREE.MeshStandardMaterial({ map: ceilingTexture(), roughness: 0.95, metalness: 0 });
  const steel = new THREE.MeshStandardMaterial({ color: lin(0x9fb0b4), roughness: 0.29, metalness: 0.92 });
  const brushed = new THREE.MeshStandardMaterial({ color: lin(0x8c9ca0), roughness: 0.38, metalness: 0.85 });
  const steelDull = new THREE.MeshStandardMaterial({ color: lin(0x7d8f94), roughness: 0.45, metalness: 0.7 });
  const white = new THREE.MeshStandardMaterial({ color: lin(0xc9d3d2), roughness: 0.55, metalness: 0.05 });
  const painted = new THREE.MeshStandardMaterial({ color: lin(0xb8c2c1), roughness: 0.4, metalness: 0.1 });
  const dark = new THREE.MeshStandardMaterial({ color: lin(0x222b2e), roughness: 0.8, metalness: 0.1 });
  const rubber = new THREE.MeshStandardMaterial({ color: lin(0x1a1f21), roughness: 0.9, metalness: 0 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: lin(0x6e8c9b), roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.22
  });
  const lampGlow = new THREE.MeshBasicMaterial({ color: lin(0xfff4de) });
  const troffer = new THREE.MeshBasicMaterial({ color: lin(0xc9d6da) });

  // ── 바닥 · 벽 · 천장 ──
  const floor = plane(ROOM.w, ROOM.d, floorMat, 2.2);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  floor.receiveShadow = true;
  scene.add(floor);

  const walls = [
    { len: ROOM.w, x: 0, z: -hd, ry: 0 },
    { len: ROOM.w, x: 0, z: hd, ry: Math.PI },
    { len: ROOM.d, x: -hw, z: 0, ry: Math.PI / 2 },
    { len: ROOM.d, x: hw, z: 0, ry: -Math.PI / 2 }
  ];
  for (const w of walls) {
    const g = new THREE.Group();
    g.position.set(w.x, FLOOR_Y, w.z);
    g.rotation.y = w.ry;
    scene.add(g);
    const lower = plane(w.len, WAIN, tileMat, 0.8);
    lower.position.y = WAIN / 2;
    lower.receiveShadow = true;
    g.add(lower);
    const upper = plane(w.len, ROOM.h - WAIN, plasterMat, 2.5);
    upper.position.y = WAIN + (ROOM.h - WAIN) / 2;
    g.add(upper);
    // 타일 마감 몰딩(스테인리스)과 걸레받이
    put(box(w.len, 0.035, 0.022, brushed), 0, WAIN, 0.011, g);
    put(box(w.len, 0.11, 0.016, rubber), 0, 0.055, 0.008, g);
  }

  const ceil = plane(ROOM.w, ROOM.d, ceilMat, 1.2);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = CEIL_Y;
  scene.add(ceil);

  // 천장 형광등(매입등) — 켜져 있는 발광 패널. 실제 조명은 stage 가 이 줄에 단다.
  const trofferRows = [-3.0, 3.0];
  for (const z of trofferRows) {
    for (const x of [-2.4, 2.4]) {
      put(box(0.66, 0.03, 1.26, painted), x, CEIL_Y - 0.012, z);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 1.18), troffer);
      p.rotation.x = Math.PI / 2;
      put(p, x, CEIL_Y - 0.03, z);
    }
  }
  // 환기구
  for (const [x, z] of [[0, -4.2], [0, 4.2]]) {
    put(box(0.6, 0.02, 0.6, painted), x, CEIL_Y - 0.01, z);
    for (let i = 0; i < 6; i++) put(box(0.52, 0.025, 0.02, dark), x, CEIL_Y - 0.02, z - 0.22 + i * 0.088);
  }

  // ── 부검대 ── 받침 기둥 하나에 얹힌 스테인리스 상판, 가장자리는 액체가 넘치지 않게 솟아 있다.
  const table = box(0.94, 0.07, 2.34, steel);
  table.receiveShadow = table.castShadow = true;
  put(table, 0, -0.035, 0);
  block(table, 0.12);
  const rimH = 0.045, rimT = 0.022;
  for (const sx of [-1, 1]) {
    const rim = put(box(rimT, rimH, 2.34, steel), sx * (0.47 - rimT / 2), rimH / 2 - 0.005, 0);
    rim.castShadow = rim.receiveShadow = true;
  }
  for (const sz of [-1, 1]) {
    const rim = put(box(0.94, rimH, rimT, steel), 0, rimH / 2 - 0.005, sz * (1.17 - rimT / 2));
    rim.castShadow = rim.receiveShadow = true;
  }
  // 배수 홈과 배수구(발치 쪽)
  put(box(0.7, 0.012, 2.0, new THREE.MeshStandardMaterial({
    color: lin(0x6f8085), roughness: 0.2, metalness: 0.95
  })), 0, 0.002, 0);
  const tDrain = new THREE.Mesh(new THREE.CircleGeometry(0.035, 16), dark);
  tDrain.rotation.x = -Math.PI / 2;
  put(tDrain, 0, 0.0095, 1.06);
  // 받침 기둥
  const ped = put(box(0.26, 0.82, 0.5, brushed), 0, FLOOR_Y + 0.43, 0.1);
  ped.castShadow = true;
  put(box(0.42, 0.06, 1.2, steelDull), 0, -0.1, 0.05);          // 상판 밑 프레임
  put(box(0.66, 0.05, 0.92, steelDull), 0, FLOOR_Y + 0.025, 0.1); // 바닥판
  // 배수관 — 배수구에서 곧장 내려가 받침 기둥 속으로 들어간다
  tube(new THREE.Vector3(0, -0.1, 1.06), new THREE.Vector3(0, -0.36, 1.06), 0.022, steelDull);
  tube(new THREE.Vector3(0, -0.36, 1.06), new THREE.Vector3(0, -0.36, 0.34), 0.022, steelDull);

  // ── 무영등(수술등) ── 천장 받침 → 수평 팔 → 요크 → 등 머리
  const lampTarget = new THREE.Object3D();
  scene.add(lampTarget);

  const lampGroup = new THREE.Group();
  scene.add(lampGroup);
  const mount = new THREE.Vector3(0, CEIL_Y, -0.75);
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20), painted), mount.x, CEIL_Y - 0.025, mount.z, lampGroup);
  const elbow = new THREE.Vector3(0, CEIL_Y - 0.42, -0.75);
  const reach = new THREE.Vector3(0, CEIL_Y - 0.42, 0.1);
  tube(mount, elbow, 0.045, painted, lampGroup);
  tube(elbow, reach, 0.035, painted, lampGroup);
  put(new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), painted), elbow.x, elbow.y, elbow.z, lampGroup);
  const headC = new THREE.Vector3(0, CEIL_Y - 0.93, 0.1);
  tube(reach, new THREE.Vector3(0, headC.y + 0.06, 0.1), 0.028, painted, lampGroup);

  const head = new THREE.Group();
  head.position.copy(headC);
  head.rotation.z = 0.06;
  lampGroup.add(head);
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.44, 0.1, 40), white);
  head.add(shell);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.4, 32, 10, 0, Math.PI * 2, 0, 0.42), white);
  cap.scale.y = 0.45;
  cap.position.y = 0.035;
  head.add(cap);
  // 아랫면 — 반사판(밝은 회색, 조명에 의해 은은히 빛난다)
  const reflector = new THREE.Mesh(new THREE.CircleGeometry(0.42, 40), new THREE.MeshStandardMaterial({
    color: lin(0x8f9a9c), emissive: lin(0x8c8a80), emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.6
  }));
  reflector.rotation.x = Math.PI / 2;
  reflector.position.y = -0.051;
  head.add(reflector);
  // LED 렌즈 묶음 — 가운데 하나 + 두 겹의 고리
  const lensGeo = new THREE.CircleGeometry(0.055, 18);
  const lensAt = (x, z) => {
    const l = new THREE.Mesh(lensGeo, lampGlow);
    l.rotation.x = Math.PI / 2;
    l.position.set(x, -0.053, z);
    head.add(l);
  };
  for (const [n, rr] of [[6, 0.15], [12, 0.29]]) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (n === 12 ? 0.26 : 0);
      lensAt(Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  // 멸균 손잡이
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.026, 0.13, 14), white);
  handle.position.y = -0.11;
  head.add(handle);

  // ── 장기 저울 ── 부검대 머리맡 옆에 매달린 접시 저울(입구 쪽 시야를 가리지 않는 자리)
  const scale = new THREE.Group();
  scale.position.set(-0.74, 0, -1.3);
  scene.add(scale);
  tube(new THREE.Vector3(0, CEIL_Y, 0), new THREE.Vector3(0, 0.78, 0), 0.012, steelDull, scale);
  const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 28), white);
  dial.rotation.x = Math.PI / 2;
  put(dial, 0, 0.68, 0, scale);
  const dialFace = new THREE.Mesh(new THREE.CircleGeometry(0.095, 28), new THREE.MeshStandardMaterial({ color: lin(0xe6e8e2), roughness: 0.4 }));
  put(dialFace, 0, 0.68, 0.026, scale);
  const needle = put(box(0.004, 0.08, 0.002, new THREE.MeshBasicMaterial({ color: lin(0x8c1d28) })), 0, 0.705, 0.028, scale);
  needle.rotation.z = 0.25;
  for (const a of [0, 2.1, 4.2]) {
    tube(new THREE.Vector3(0, 0.6, 0), new THREE.Vector3(Math.cos(a) * 0.15, 0.4, Math.sin(a) * 0.15), 0.003, steel, scale, 6);
  }
  tube(new THREE.Vector3(0, 0.655, 0), new THREE.Vector3(0, 0.6, 0), 0.008, steel, scale);
  const pan = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2.8), steel);
  // 안쪽이 반사할 것 없는 금속이면 시커먼 구멍처럼 보인다 — 금속성을 낮춘 무광 스테인리스
  pan.material = new THREE.MeshStandardMaterial({ color: lin(0x8d9da1), roughness: 0.42, metalness: 0.45, side: THREE.DoubleSide });
  put(pan, 0, 0.46, 0, scale);
  block(pan, 0.05);

  // ── 생체 신호 모니터 ──
  const monStand = new THREE.Group();
  monStand.position.set(1.55, 0, -1.5);
  monStand.rotation.y = -0.5;
  scene.add(monStand);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.45, 10), steelDull);
  pole.position.y = FLOOR_Y + 0.75;
  monStand.add(pole);
  // 다섯 갈래 바퀴 받침
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    tube(new THREE.Vector3(0, FLOOR_Y + 0.07, 0), new THREE.Vector3(Math.cos(a) * 0.28, FLOOR_Y + 0.05, Math.sin(a) * 0.28), 0.016, steelDull, monStand, 8);
    put(new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), rubber), Math.cos(a) * 0.28, FLOOR_Y + 0.03, Math.sin(a) * 0.28, monStand);
  }
  const monBody = box(0.62, 0.44, 0.12, dark);
  monBody.position.y = FLOOR_Y + 1.5;
  monBody.castShadow = true;
  monStand.add(monBody);
  const bezel = box(0.58, 0.38, 0.01, rubber);
  bezel.position.set(0, FLOOR_Y + 1.5, 0.061);
  monStand.add(bezel);
  const monTex = monitorTexture();
  tickers.push(monTex.userData.tick);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.34), new THREE.MeshBasicMaterial({ map: monTex }));
  screen.position.set(0, FLOOR_Y + 1.5, 0.067);
  monStand.add(screen);
  block(monBody, 0.25);

  // ── 기구 카트 ──
  const cart = new THREE.Group();
  cart.position.set(-1.5, 0, 0.5);
  cart.rotation.y = 0.3;
  scene.add(cart);
  const top = box(0.7, 0.04, 0.45, steel);
  top.position.y = FLOOR_Y + 0.85;
  top.castShadow = top.receiveShadow = true;
  cart.add(top);
  // 가장자리 턱
  for (const sz of [-1, 1]) put(box(0.7, 0.03, 0.012, steel), 0, FLOOR_Y + 0.885, sz * 0.22, cart);
  const shelf = box(0.66, 0.03, 0.42, steelDull);
  shelf.position.y = FLOOR_Y + 0.35;
  cart.add(shelf);
  [[-0.32, -0.2], [0.32, -0.2], [-0.32, 0.2], [0.32, 0.2]].forEach(([x, z]) => {
    const l = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.8, 8), steelDull);
    l.position.set(x, FLOOR_Y + 0.46, z);
    cart.add(l);
    put(new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), rubber), x, FLOOR_Y + 0.03, z, cart);
  });
  // 기구 — 수건 위에 메스·가위·겸자·늑골 절단기
  const towel = box(0.5, 0.006, 0.32, new THREE.MeshStandardMaterial({ color: lin(0x3f6f72), roughness: 0.95 }));
  towel.position.y = FLOOR_Y + 0.873;
  towel.receiveShadow = true;
  cart.add(towel);
  const toolY = FLOOR_Y + 0.88;
  const tools = [
    [0.012, 0.15, -0.18], [0.016, 0.17, -0.1], [0.012, 0.19, -0.02], [0.01, 0.14, 0.05], [0.02, 0.22, 0.13]
  ];
  tools.forEach(([w, l, x], i) => {
    const t = box(w, 0.006, l, steel);
    t.position.set(x, toolY, 0.01 * (i % 2));
    t.rotation.y = (i - 2) * 0.04;
    t.castShadow = true;
    cart.add(t);
    const grip = box(w * 1.6, 0.012, l * 0.4, i === 4 ? dark : steel);
    grip.position.set(x, toolY + 0.003, 0.01 * (i % 2) + l * 0.32);
    grip.rotation.y = t.rotation.y;
    cart.add(grip);
  });
  // 가위 손잡이 고리
  for (const dx of [-0.008, 0.008]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.003, 6, 14), steel);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(-0.1 + dx * 1.5, toolY + 0.003, 0.11);
    cart.add(ring);
  }
  block(top, 0.2);

  // ── 링거대 ──
  const iv = new THREE.Group();
  iv.position.set(-1.7, 0, -1.9);
  scene.add(iv);
  tube(new THREE.Vector3(0, FLOOR_Y + 0.06, 0), new THREE.Vector3(0, FLOOR_Y + 1.95, 0), 0.014, steelDull, iv, 8);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    tube(new THREE.Vector3(0, FLOOR_Y + 0.07, 0), new THREE.Vector3(Math.cos(a) * 0.24, FLOOR_Y + 0.04, Math.sin(a) * 0.24), 0.012, steelDull, iv, 8);
    put(new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), rubber), Math.cos(a) * 0.24, FLOOR_Y + 0.025, Math.sin(a) * 0.24, iv);
  }
  tube(new THREE.Vector3(-0.12, FLOOR_Y + 1.95, 0), new THREE.Vector3(0.12, FLOOR_Y + 1.95, 0), 0.008, steelDull, iv, 8);
  const bag = box(0.12, 0.22, 0.04, new THREE.MeshStandardMaterial({
    color: lin(0xa8b8b0), roughness: 0.15, transparent: true, opacity: 0.5
  }));
  bag.position.set(0.11, FLOOR_Y + 1.8, 0);
  iv.add(bag);
  tube(new THREE.Vector3(0.11, FLOOR_Y + 1.69, 0), new THREE.Vector3(0.13, FLOOR_Y + 0.9, 0.05), 0.003,
    new THREE.MeshStandardMaterial({ color: lin(0xc9d6d3), roughness: 0.2, transparent: true, opacity: 0.6 }), iv, 5);
  blockers.push(new THREE.Box3(new THREE.Vector3(-1.95, -9, -2.15), new THREE.Vector3(-1.45, 9, -1.65)));

  // ── 벽 수납장 ── 유리문 너머로 선반과 병이 보인다
  const cab = new THREE.Group();
  cab.position.set(-hw + 0.3, 0, -2.6);
  scene.add(cab);
  const cabBody = box(0.5, 1.9, 2.2, white);
  cabBody.position.y = FLOOR_Y + 0.95;
  cabBody.castShadow = cabBody.receiveShadow = true;
  cab.add(cabBody);
  const jarMat = new THREE.MeshStandardMaterial({ color: lin(0x8fa3a0), roughness: 0.1, transparent: true, opacity: 0.55 });
  for (let row = 0; row < 3; row++) {
    const y = FLOOR_Y + 0.3 + row * 0.55;
    put(box(0.04, 0.012, 2.1, dark), 0.24, y, 0, cab);
    for (let k = 0; k < 7; k++) {
      if ((k + row) % 3 === 2) continue;
      put(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.16 + (k % 2) * 0.06, 12), jarMat),
        0.22, y + 0.09, -0.9 + k * 0.3, cab);
    }
  }
  for (let i = 0; i < 2; i++) {
    put(box(0.012, 1.7, 1.02, glassMat), 0.262, FLOOR_Y + 1.0, -0.53 + i * 1.06, cab);
    put(box(0.02, 0.16, 0.02, brushed), 0.28, FLOOR_Y + 1.0, -0.06 + i * 0.12, cab);
  }
  block(cabBody, 0.15);

  // ── 뒷벽 조리대 ── 스테인리스 상판과 표본병
  const counter = new THREE.Group();
  counter.position.set(1.3, 0, -hd + 0.32);
  scene.add(counter);
  const cTop = box(3.0, 0.04, 0.64, brushed);
  cTop.position.y = FLOOR_Y + 0.92;
  cTop.castShadow = cTop.receiveShadow = true;
  counter.add(cTop);
  const cBody = box(2.96, 0.86, 0.6, white);
  cBody.position.set(0, FLOOR_Y + 0.47, -0.01);
  counter.add(cBody);
  for (let i = 0; i < 5; i++) {
    put(box(0.56, 0.78, 0.01, painted), -1.2 + i * 0.6, FLOOR_Y + 0.5, 0.295, counter);
    put(box(0.12, 0.016, 0.02, brushed), -1.2 + i * 0.6, FLOOR_Y + 0.82, 0.31, counter);
  }
  const fluid = new THREE.MeshStandardMaterial({ color: lin(0xb9a86a), roughness: 0.15, transparent: true, opacity: 0.6 });
  [[-0.9, 0.11, 0.24], [-0.7, 0.08, 0.18], [-0.52, 0.09, 0.2], [0.9, 0.07, 0.15]].forEach(([x, r, h]) => {
    const jar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 18), glassMat);
    put(jar, x, FLOOR_Y + 0.94 + h / 2, 0.02, counter);
    put(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r * 0.94, h * 0.72, 18), fluid), x, FLOOR_Y + 0.94 + h * 0.36, 0.02, counter);
    put(new THREE.Mesh(new THREE.CylinderGeometry(r * 1.03, r * 1.03, 0.025, 18), white), x, FLOOR_Y + 0.94 + h + 0.012, 0.02, counter);
  });
  // 종이 서류 몇 장
  const paper = box(0.21, 0.003, 0.3, new THREE.MeshStandardMaterial({ color: lin(0xcfc8b6), roughness: 0.95 }));
  paper.rotation.y = 0.18;
  put(paper, 0.3, FLOOR_Y + 0.942, 0.04, counter);
  block(cTop, 0.1);

  // ── 세척 싱크 ──
  const sink = new THREE.Group();
  sink.position.set(hw - 0.4, 0, 2.6);
  scene.add(sink);
  const sinkBody = box(0.6, 0.95, 1.2, steelDull);
  sinkBody.position.y = FLOOR_Y + 0.47;
  sinkBody.castShadow = true;
  sink.add(sinkBody);
  const basin = box(0.46, 0.06, 0.96, dark);
  basin.position.y = FLOOR_Y + 0.93;
  sink.add(basin);
  // 백스플래시와 거위목 수전
  put(box(0.04, 0.3, 1.2, steelDull), 0.28, FLOOR_Y + 1.1, 0, sink);
  tube(new THREE.Vector3(0.22, FLOOR_Y + 0.96, 0), new THREE.Vector3(0.22, FLOOR_Y + 1.32, 0), 0.016, steel, sink);
  tube(new THREE.Vector3(0.22, FLOOR_Y + 1.32, 0), new THREE.Vector3(0.02, FLOOR_Y + 1.26, 0), 0.014, steel, sink);
  for (const dz of [-0.12, 0.12]) tube(new THREE.Vector3(0.26, FLOOR_Y + 1.05, dz), new THREE.Vector3(0.15, FLOOR_Y + 1.08, dz), 0.008, steel, sink, 6);
  // 소독제 디스펜서
  put(box(0.06, 0.2, 0.1, white), hw - 0.03 - sink.position.x, FLOOR_Y + 1.42, -0.35, sink);
  block(sinkBody, 0.15);

  // ── 문 ── 양여닫이 문, 둥근 창, 발판
  const doorMat = new THREE.MeshStandardMaterial({ color: lin(0x8f9ea2), roughness: 0.5, metalness: 0.3 });
  for (const dz of [-0.4, 0.4]) {
    const leaf = put(box(0.06, 2.1, 0.78, doorMat), hw - 0.05, FLOOR_Y + 1.05, -3.4 + dz);
    leaf.receiveShadow = true;
    put(box(0.01, 0.3, 0.74, brushed), hw - 0.085, FLOOR_Y + 0.17, -3.4 + dz);         // 발판
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.01, 24), glassMat);
    port.rotation.z = Math.PI / 2;
    put(port, hw - 0.085, FLOOR_Y + 1.5, -3.4 + dz);
    const portRim = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.012, 8, 24), brushed);
    portRim.rotation.y = Math.PI / 2;
    put(portRim, hw - 0.085, FLOOR_Y + 1.5, -3.4 + dz);
    put(box(0.02, 0.4, 0.03, brushed), hw - 0.09, FLOOR_Y + 1.05, -3.4 + dz * 0.3);  // 밀판
  }
  put(box(0.08, 0.08, 1.74, painted), hw - 0.04, FLOOR_Y + 2.14, -3.4);                // 문틀
  // 출입 표지
  put(box(0.02, 0.12, 0.42, new THREE.MeshBasicMaterial({ color: lin(0x0f3b26) })), hw - 0.02, FLOOR_Y + 2.34, -3.4);

  // ── X선 필름 판독기 ── 벽에 걸린 발광 패널
  const xray = new THREE.Group();
  xray.position.set(-hw, FLOOR_Y + 1.62, 1.2);
  xray.rotation.y = Math.PI / 2;
  scene.add(xray);
  put(box(1.12, 0.6, 0.06, white), 0, 0, 0.03, xray);
  const film = new THREE.Mesh(new THREE.PlaneGeometry(1.04, 0.52), new THREE.MeshBasicMaterial({ map: xrayTexture() }));
  put(film, 0, 0, 0.062, xray);

  // ── 벽시계 ──
  const clockTex = clockTexture();
  tickers.push(clockTex.userData.tick);
  const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 32), white);
  clock.rotation.x = Math.PI / 2;
  put(clock, 0, FLOOR_Y + 2.45, -hd + 0.025);
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.18, 32), new THREE.MeshBasicMaterial({ map: clockTex }));
  put(face, 0, FLOOR_Y + 2.45, -hd + 0.052);
  const bezelGlass = new THREE.Mesh(new THREE.CircleGeometry(0.185, 32), new THREE.MeshStandardMaterial({
    color: lin(0xffffff), roughness: 0.05, metalness: 0, transparent: true, opacity: 0.08
  }));
  put(bezelGlass, 0, FLOOR_Y + 2.45, -hd + 0.056);

  // ── 바닥 배수구 ──
  const drain = new THREE.Mesh(new THREE.CircleGeometry(0.12, 24), steelDull);
  drain.rotation.x = -Math.PI / 2;
  put(drain, 0, FLOOR_Y + 0.004, 2.2);
  for (let i = -2; i <= 2; i++) {
    const slot = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.012), dark);
    slot.rotation.x = -Math.PI / 2;
    put(slot, 0, FLOOR_Y + 0.006, 2.2 + i * 0.035);
  }

  return {
    blockers, lampGroup, lampTarget,
    lights: {
      trofferRows: trofferRows.map((z) => new THREE.Vector3(0, CEIL_Y - 0.25, z)),
      xray: new THREE.Vector3(-hw + 0.5, FLOOR_Y + 1.62, 1.2)
    },
    update: (t) => { for (const fn of tickers) fn(t); }
  };
}
