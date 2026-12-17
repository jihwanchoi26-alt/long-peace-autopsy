import * as THREE from 'three';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { glowSprite } from '../textures.js';
import { fitRadius } from '../framing.js';
import {
  ALL_PARTS, INTERNAL_PARTS, SURFACE_PARTS, VIEW_ANGLES, WOUND_ANCHOR,
  boxInSpace, partKeyFor
} from './parts.js';

// 레이캐스트 가속(BVH). 실제 해부 메시는 수십만 삼각형이라, 이게 없으면 조준 한 번이
// 프레임 예산을 넘는다. boundsTree 가 없는 메시는 three 기본 레이캐스트로 그대로 돈다.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// 가는 신경·혈관은 정확히 맞히기 어렵다. 조준선이 이 거리(m) 안으로 스치면 맞힌 것으로 본다.
const NEAR_MISS = 0.012;
const SOFT_BEHIND_BONE = 0.03;

const BACK_ON_TABLE = -0.006; // 등의 월드 높이(검안대 윗면 = 0)
const TARGET_HEIGHT = 1.74;   // 직립 기준 신장(m). 검안대 크기에 맞춘 값.
// 산소가 빠진 정맥혈 — 형광빛이 아니라 검붉은 색이어야 피처럼 보인다
const BLOOD = new THREE.Color('#6e0f17');

/**
 * 조직 톤. glb 가 머티리얼을 주지 않으면(받은 모델이 그랬다) GLTFLoader 의 기본값 —
 * 텍스처 없는 순백 — 이 되어 석고상처럼 보인다. 그럴 때만 부위별 색을 입힌다.
 * 텍스처나 고유 색이 있는 모델은 손대지 않는다.
 * 색은 sRGB 로 적는다(ColorManagement 가 선형으로 바꿔 준다).
 */
const TISSUE = {
  // 무영등이 아주 밝아서 실제보다 한 톤 어둡게 잡는다(그래야 화면에서 석고처럼 날아가지 않는다)
  skin:   { color: '#a8988b', roughness: 0.66 },   // 혈색이 빠진 사체 피부 — 회황색
  limbs:  { color: '#a09084', roughness: 0.68 },   // 말단은 조금 더 탁하고 어둡다
  bone:   { color: '#ddd3bd', roughness: 0.5 },    // 상아색
  vessel: { color: '#7c1c24', roughness: 0.38 },   // 심장·혈관 — 젖은 근육
  nerve:  { color: '#d9c48a', roughness: 0.45 },   // 말초신경·척수 — 노르스름한 백색
  brain:  { color: '#b9a49a', roughness: 0.55 }    // 뇌간·소뇌 — 회분홍
};
/** 같은 부위 안에서도 색을 달리할 메시(접두사) → 톤 키 */
const TONE_BY_NAME = [['NERVE_BRAIN', 'brain']];
const toneFor = (part, name) => {
  const n = (name || '').toUpperCase();
  for (const [prefix, tone] of TONE_BY_NAME) if (n.startsWith(prefix)) return tone;
  return part;
};
function applyTissue(mat, part) {
  const t = TISSUE[part];
  if (!t || mat.map || !mat.color) return;
  if (mat.color.r < 0.99 || mat.color.g < 0.99 || mat.color.b < 0.99) return; // 고유 색이 있다
  mat.color.set(t.color);
  mat.roughness = t.roughness;
  mat.metalness = 0;
}

/**
 * glb 든 프리미티브 폴백이든, 아래 규칙만 지키면 동일하게 동작한다.
 *   - 직립 좌표계(Y=위, Z=앞), 메시 이름은 SKIN_TORSO / SKIN_LIMBS / BONE / VESSEL / NERVE
 * 이 함수가 눕히기·부위 등록·히트박스·출혈 셰이더·카메라 프리셋을 모두 처리한다.
 *
 * @param {THREE.Scene} scene
 * @param {THREE.Object3D} model  직립 자세의 모델
 * @param {{normalize?:boolean, source?:string}} opts
 */
export function createBodyModel(scene, model, opts = {}) {
  const { normalize = true, source = 'unknown' } = opts;

  // 직립 로컬 좌표 (x, y, z) → 월드 (x, z+0.02, 0.88-y). 원본의 눕히기와 동일.
  const root = new THREE.Group();
  root.rotation.x = -Math.PI / 2;
  root.position.set(0, 0.02, 0.88);
  const content = new THREE.Group(); // 항상 단위 변환 — 로컬 크기 = 월드 크기
  root.add(content);
  content.add(model);
  scene.add(root);

  // ── 1. 이름으로 부위 등록 ──────────────────────────────
  const nodes = {};   // 표시/숨김 대상 (스프라이트 포함)
  const meshes = {};  // 레이캐스트·바운딩박스 대상
  ALL_PARTS.forEach((k) => { nodes[k] = []; meshes[k] = []; });

  // glb 는 여러 부위가 머티리얼 하나를 공유하는 일이 흔하다(실제로 받은 모델이
  // 표피·뼈·심장·신경을 한 머티리얼로 썼다). 그대로 두면 개복 때 표피를 반투명하게
  // 만든 설정이 장기까지 투명하게 만들고, 출혈 색도 장기에 번진다.
  // 그래서 부위마다 자기 머티리얼을 갖게 복제한다(같은 부위 안에서는 계속 공유).
  const matCache = new Map();
  const ownMaterial = (mat, part, tone = part) => {
    const cacheKey = tone + '|' + mat.uuid;
    let cloned = matCache.get(cacheKey);
    if (!cloned) { cloned = mat.clone(); applyTissue(cloned, tone); matCache.set(cacheKey, cloned); }
    return cloned;
  };

  model.traverse((o) => {
    const key = partKeyFor(o.name);
    if (!key) return;
    nodes[key].push(o);
    if (o.isMesh) {
      o.castShadow = o.receiveShadow = true;
      o.userData.part = key;
      const tone = toneFor(key, o.name);
      o.material = Array.isArray(o.material)
        ? o.material.map((mat) => ownMaterial(mat, key, tone))
        : ownMaterial(o.material, key, tone);
      // 손으로 만든 해부 모델은 미러링한 반쪽의 노멀/와인딩이 뒤집힌 경우가 흔하다.
      // FrontSide 로 두면 그 반쪽이 통째로 컬링돼 사라지고 그림자만 남는다.
      // 시신은 모든 각도에서 들여다보는 대상이라 양면으로 그리는 편이 안전하다.
      // (three 는 양면 재질의 뒷면에서 셰이딩 노멀을 뒤집어 주므로 조명도 정상이다.)
      for (const mat of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (mat) mat.side = THREE.DoubleSide;
      }
      meshes[key].push(o);
    }
  });

  const missing = ALL_PARTS.filter((k) => k !== 'wound' && meshes[k].length === 0);

  // ── 2. 크기·위치 정규화 (glb 는 단위가 제각각이다) ─────
  const partMeshes = ALL_PARTS.flatMap((k) => meshes[k]);
  if (normalize && partMeshes.length) {
    const raw = boxInSpace(partMeshes, content);
    const size = raw.getSize(new THREE.Vector3());
    if (size.y > 1e-6) {
      model.scale.multiplyScalar(TARGET_HEIGHT / size.y);
      model.updateWorldMatrix(true, true);
      const fixed = boxInSpace(partMeshes, content);
      const c = fixed.getCenter(new THREE.Vector3());
      // 발끝을 y=0 에, 좌우 중심을 원점에 맞춘다. 앞뒤는 중심이 아니라 **등(가장 뒤쪽 면)**을
      // 검안대 윗면에 붙인다 — 중심을 맞추면 몸 두께의 절반이 대 속으로 들어가 묻혀 보인다.
      // 눕히면 로컬 z 가 월드 높이가 된다(월드 y = root.y + z). 살이 대에 눌린 느낌만 남기게 6mm 만 잠기게 한다.
      model.position.sub(new THREE.Vector3(c.x, fixed.min.y, fixed.min.z - (BACK_ON_TABLE - root.position.y)));
      model.updateWorldMatrix(true, true);
    }
  }

  // ── 3. 부위별 바운딩박스 (content 로컬 = 월드 크기) ────
  const boxes = {};
  for (const k of ALL_PARTS) {
    if (meshes[k].length) boxes[k] = boxInSpace(meshes[k], content);
  }
  const bodyBox = boxInSpace(partMeshes, content);

  // ── 4. 총상 위치 ───────────────────────────────────────
  const woundLocal = new THREE.Vector3();
  if (boxes.wound) {
    boxes.wound.getCenter(woundLocal);
  } else {
    const t = boxes.skin || bodyBox;
    const size = t.getSize(new THREE.Vector3());
    woundLocal.set(
      t.min.x + size.x * WOUND_ANCHOR.x,
      bodyBox.min.y + bodyBox.getSize(new THREE.Vector3()).y * WOUND_ANCHOR.height,
      t.max.z
    );
    // 표피 표면으로 끌어낸다. 비율로 찍은 점은 몸 안에 묻혀 보이지 않는다.
    root.updateWorldMatrix(true, true);
    snapToSurface(woundLocal, meshes.skin.length ? meshes.skin : partMeshes, root, t);
    // glb 에 WOUND 메시가 없으면 표식을 직접 놓는다.
    // 실제 사입구처럼 — 작고 검붉은 구멍(납작한 타원체) + 그 둘레의 찰과륜.
    // (예전엔 광택 나는 붉은 구슬이라 상처가 아니라 단추처럼 보였다.)
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.011, 16, 10),
      new THREE.MeshStandardMaterial({ color: '#2a0507', roughness: 0.55, metalness: 0 })
    );
    marker.scale.set(1, 1.15, 0.35);
    marker.name = 'WOUND_MARKER';
    marker.position.copy(woundLocal);
    marker.userData.part = 'wound';
    content.add(marker);
    // 찰과륜 — 총알이 피부를 밀고 들어가며 벗겨 낸 테두리. 바깥으로 갈수록 옅어진다.
    const ring = new THREE.Mesh(
      new THREE.CircleGeometry(0.03, 28),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2,
        uniforms: { uFade: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: [
          'varying vec2 vUv; uniform float uFade;',
          'void main(){',
          '  float d = length(vUv - 0.5) * 2.0;',
          '  float collar = smoothstep(0.2, 0.42, d) * (1.0 - smoothstep(0.42, 1.0, d));',
          '  float core = 1.0 - smoothstep(0.0, 0.38, d);',
          '  vec3 col = mix(vec3(0.38, 0.10, 0.08), vec3(0.16, 0.02, 0.02), core);',
          '  gl_FragColor = vec4(col, max(collar * 0.85, core * 0.9) * uFade);',
          '}'
        ].join('\n')
      })
    );
    ring.position.copy(woundLocal);
    ring.position.z -= 0.0025;
    ring.userData.part = 'wound';
    content.add(ring);
    nodes.wound.push(marker, ring);
    meshes.wound.push(marker);
    boxes.wound = boxInSpace([marker], content);
  }
  const woundWorld = root.localToWorld(woundLocal.clone());

  // 조준 단서용 글로우 — 상처 자체보다 눈에 띄면 안 되므로 작고 옅게.
  const woundGlow = glowSprite('rgba(200,60,52,1)', 0.16);
  woundGlow.material.opacity = 0.55;
  woundGlow.position.copy(woundLocal);
  content.add(woundGlow);

  // 총상 표식은 표피 안쪽에 묻혀 레이캐스트에 아예 잡히지 않을 수 있다
  // (원본 프로토타입이 그랬다 — 흉부 실린더가 총상 구체를 완전히 감싸서 클릭이 되지 않았다).
  // 계통과 같은 방식으로, 표면 밖까지 나오는 투명 구를 클릭 대상으로 둔다.
  const woundR = boxes.wound.getBoundingSphere(new THREE.Sphere()).radius;
  const woundHit = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(woundR * 2.2, 0.075), 12, 8),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  woundHit.name = 'HIT_WOUND';
  woundHit.position.copy(woundLocal);
  woundHit.userData.part = 'wound';
  woundHit.userData.hit = true;
  content.add(woundHit);

  // ── 5. 계통 히트박스 (얇은 관·뼈를 클릭 가능하게) ─────
  // 부위 전체가 아니라 메시마다 만든다. 해부 모델은 신경계가 팔다리 끝까지 퍼져 있어
  // 부위 전체 박스는 골격 박스와 거의 같아진다 — 그러면 어느 쪽을 조준했는지 가릴 수 없다.
  // 이 박스들은 실제 형상에 맞지 않았을 때의 마지막 수단이다(pickPart 참고).
  const hitboxes = [];
  const internalMeshes = [];
  for (const k of INTERNAL_PARTS) {
    for (const m of meshes[k]) {
      internalMeshes.push(m);
      const mb = boxInSpace([m], content);
      const b = mb.clone().expandByScalar(0.02);
      const size = b.getSize(new THREE.Vector3());
      const center = b.getCenter(new THREE.Vector3());
      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(
          Math.max(size.x, 0.12), Math.max(size.y, 0.12), Math.max(size.z, 0.12)
        ),
        new THREE.MeshBasicMaterial({ visible: false }) // 보이지 않지만 레이캐스트는 된다
      );
      hit.name = 'HIT_' + (m.name || k).toUpperCase();
      hit.position.copy(center);
      hit.userData.part = k;
      hit.userData.hit = true;
      // 박스가 겹칠 때(골격이 심장을 감싸는 식) 더 좁은 쪽을 고르기 위한 기준.
      // 패딩 전 부피를 써서 최소 크기 보정이 순위를 흔들지 않게 한다.
      const s0 = mb.getSize(new THREE.Vector3());
      hit.userData.vol = Math.max(s0.x, 1e-4) * Math.max(s0.y, 1e-4) * Math.max(s0.z, 1e-4);
      content.add(hit);
      hitboxes.push(hit);
    }
  }
  // 실제 형상 레이캐스트용 BVH — 표피와 계통 모두
  for (const k of [...SURFACE_PARTS, ...INTERNAL_PARTS]) {
    for (const m of meshes[k]) if (m.geometry && !m.geometry.boundsTree) m.geometry.computeBoundsTree();
  }

  // 픽 사전 검사용 월드 바운딩박스. root 변환은 고정이라 한 번만 만들면 된다.
  root.updateWorldMatrix(true, false);
  const worldBoxes = {};
  for (const k of ALL_PARTS) {
    if (boxes[k]) worldBoxes[k] = boxes[k].clone().applyMatrix4(root.matrixWorld);
  }

  // ── 6. 출혈 — 표피 머티리얼에 셰이더를 덧댄다 ─────────
  const bleedUniforms = {
    uWound: { value: woundWorld.clone() },
    uBleed: { value: 0 },
    uBlood: { value: BLOOD.clone() }
  };
  const patched = new Set();
  const surfaceMats = [];
  for (const k of SURFACE_PARTS) {
    for (const m of meshes[k]) {
      const list = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of list) {
        if (!mat || patched.has(mat.uuid)) continue;
        patched.add(mat.uuid);
        surfaceMats.push(mat);
        patchBleed(mat, bleedUniforms);
      }
    }
  }

  // ── 7. 내부 계통은 개복 전까지 숨긴다 ─────────────────
  for (const k of INTERNAL_PARTS) nodes[k].forEach((o) => { o.visible = false; });

  let opened = false;
  const OPEN_OPACITY = 0.17;
  const OPEN_MS = 1100;          // 표피가 걷히는 데 걸리는 시간
  let openT = -1;                // 0~1 진행도, -1 = 아직 열지 않음
  let bleedTarget = 0;
  let lastT = 0;

  /** 개복 — 표피가 한 프레임에 사라지지 않고 1초 남짓에 걸쳐 걷힌다. */
  function open() {
    if (opened) return;
    opened = true;
    openT = 0;
    for (const mat of surfaceMats) {
      mat.transparent = true;
      mat.depthWrite = false;
      mat.needsUpdate = true;
    }
    // 반투명이 된 몸이 실루엣 그림자를 그대로 드리우면 거짓말이 된다.
    // 게다가 그 그림자가 검안대에 찍혀 반투명한 몸 너머로 얼룩처럼 비쳐 보인다.
    for (const k of SURFACE_PARTS) meshes[k].forEach((m) => { m.castShadow = false; });
    for (const k of INTERNAL_PARTS) nodes[k].forEach((o) => { o.visible = true; });
  }

  /** t: 0~1 — 총상에서부터 번져 나가는 출혈 반경. 값은 즉시가 아니라 서서히 따라간다. */
  function setBleed(t) {
    bleedTarget = t * 1.95;
  }

  /**
   * 조준선이 meshList 의 형상을 radius 안으로 스치는가. 스친다면 광선 위의 거리를 돌려준다.
   * (BVH shapecast — 광선을 6m 선분으로 보고 삼각형과의 최단 거리를 잰다)
   */
  const _inv = new THREE.Matrix4();
  const _seg = new THREE.Line3();
  const _box = new THREE.Box3();
  const _p1 = new THREE.Vector3(), _p2 = new THREE.Vector3();
  const _localRay = new THREE.Ray();
  function nearMiss(ray, mesh, radius) {
    const bvh = mesh.geometry.boundsTree;
    if (!bvh || !mesh.visible) return Infinity;
    _inv.copy(mesh.matrixWorld).invert();
    const scale = mesh.matrixWorld.getMaxScaleOnAxis();
    const r = radius / scale;
    _localRay.copy(ray).applyMatrix4(_inv);
    _seg.start.copy(_localRay.origin);
    _seg.end.copy(_localRay.origin).addScaledVector(_localRay.direction, 6 / scale);
    let best = Infinity;
    bvh.shapecast({
      intersectsBounds: (box) => _localRay.intersectsBox(_box.copy(box).expandByScalar(r)),
      intersectsTriangle: (tri) => {
        if (tri.closestPointToSegment(_seg, _p1, _p2) <= r) {
          best = Math.min(best, _p2.distanceTo(_seg.start) * scale);
        }
        return false;
      }
    });
    return best;
  }

  /**
   * 레이가 맞은 부위 키를 돌려준다. 단순 최근접이 아니라 우선순위로 고른다.
   *   1) 총상 — 외표검사 단계에서는 항상 최우선
   *   2) 개복 후에는 계통이 표피보다 우선(표피가 17% 불투명이라 눈에 보이는 건 계통이다).
   *      ① 실제 형상을 쏜다. 심장·신경이 뼈보다 앞이거나 뼈 표면 3cm 안쪽이면 우선한다 —
   *         뼈 옆으로 지나는 신경은 잡히되, 두개골 너머 뇌·척추 뒤 척수는 잡히지 않는다.
   *      ② 형상에 안 맞았어도 가는 신경·혈관을 뼈보다 앞에서 1.2cm 안으로 스쳤으면 그것으로 본다.
   *      ③ 그다음이 뼈 형상.
   *      ④ 아무것도 안 맞았으면 메시별 히트박스 중 가장 작은 것.
   *   3) 그 밖에는 표피/사지
   */
  function pickPart(raycaster, stageNo) {
    // 총상은 외표검사 단계에서만 최우선이다. 개복 뒤에도 우선하면 총상 바로 아래
    // 붙어 있는 심장을 영영 조준할 수 없다(해부학적으로 겹쳐 있다).
    if (stageNo === 0 && raycaster.intersectObject(woundHit, false).length) return 'wound';

    if (stageNo >= 1 && internalMeshes.length) {
      const near = [];
      for (const k of INTERNAL_PARTS) {
        if (worldBoxes[k] && raycaster.ray.intersectsBox(_box.copy(worldBoxes[k]).expandByScalar(NEAR_MISS))) {
          near.push(...meshes[k]);
        }
      }
      if (near.length) {
        raycaster.firstHitOnly = false;
        const hits = raycaster.intersectObjects(near, false);
        const bone = hits.find((h) => h.object.userData.part === 'bone');
        const boneDist = bone ? bone.distance : Infinity;
        // 눈에 보이는 뼈를 겨눴는데 그 뒤 깊숙한 뇌·척수가 잡히면 안 된다.
        // 뼈 표면 바로 뒤(3cm 안)까지만 연조직을 우선한다 — 뼈를 감싸고 지나가는 신경 정도.
        const soft = hits.find((h) => h.object.userData.part !== 'bone');
        if (soft && soft.distance < boneDist + SOFT_BEHIND_BONE) return soft.object.userData.part;
        // 형상에 맞지 않았어도 뼈보다 앞에서 스친 신경·혈관. 실제로 뼈를 맞혔다면
        // 근처를 스친 것만으로 뼈를 이기지 않는다 — 두개골을 겨눴는데 '신경'이 뜨면 안 된다.
        let grazed = null, grazedAt = Infinity;
        for (const m of near) {
          if (m.userData.part === 'bone') continue;
          const d = nearMiss(raycaster.ray, m, NEAR_MISS);
          if (d < grazedAt) { grazedAt = d; grazed = m.userData.part; }
        }
        if (grazed && grazedAt < boneDist - 0.005) return grazed;
        if (hits.length) return hits[0].object.userData.part;
      }
      const boxHits = raycaster.intersectObjects(hitboxes, false);
      let best = null;
      for (const h of boxHits) {
        if (!best || h.object.userData.vol < best.userData.vol) best = h.object;
      }
      if (best) return best.userData.part;
    }

    // 표피는 실제 지오메트리를 쏜다. 먼저 바운딩박스로 걸러 몸을 빗나간 광선은 메시 검사를 건너뛴다.
    const surface = meshes.wound.slice();
    for (const k of SURFACE_PARTS) {
      if (worldBoxes[k] && raycaster.ray.intersectsBox(worldBoxes[k])) surface.push(...meshes[k]);
    }
    if (!surface.length) return null;
    const hit = raycaster.intersectObjects(surface, false)[0];
    return hit ? hit.object.userData.part : null;
  }

  function update(t) {
    const dt = lastT ? Math.min(t - lastT, 100) : 16;
    lastT = t;
    const s = 0.16 * (1 + Math.sin(t * 0.0022) * 0.16);
    woundGlow.scale.set(s, s, 1);

    if (openT >= 0 && openT < 1) {
      openT = Math.min(1, openT + dt / OPEN_MS);
      const e = openT * openT * (3 - 2 * openT);                 // smoothstep
      const op = openT >= 1 ? OPEN_OPACITY : 1 + (OPEN_OPACITY - 1) * e;
      for (const mat of surfaceMats) mat.opacity = op;
      woundGlow.material.opacity = 0.55 * (1 - e);
      for (const o of nodes.wound) {
        // 표피와 함께 걷힌다 — 남아 있으면 갈비뼈 위에 검은 원판이 떠 보인다
        if (o.material?.uniforms?.uFade) o.material.uniforms.uFade.value = 1 - e * 0.85;
        else if (o.material && o !== woundHit) {
          o.material.transparent = true;
          o.material.depthWrite = false;
          o.material.opacity = 1 - e * 0.85;
        }
      }
      if (openT >= 1) woundGlow.visible = false;
    }

    const b = bleedUniforms.uBleed;
    if (b.value !== bleedTarget) {
      // 하루치 번짐이 0.7초 남짓에 걸쳐 퍼진다
      const k = 1 - Math.pow(0.004, dt / 1000);
      b.value += (bleedTarget - b.value) * k;
      if (Math.abs(bleedTarget - b.value) < 1e-3) b.value = bleedTarget;
    }
  }

  /**
   * 그 부위를 조준할 만한 월드 좌표 후보들 — 자동 검증용.
   * 계통끼리 영역이 겹치므로(골격 안에 심장, 뼈 옆에 신경) 박스 중심 하나로는 부족하다.
   * 박스 중심 몇 곳과, 그 부위 메시의 실제 정점을 고르게 뽑아 쓴다.
   */
  function aimPoints(part) {
    const b = boxes[part];
    if (!b) return [];
    const c = b.getCenter(new THREE.Vector3());
    const s = b.getSize(new THREE.Vector3());
    const offs = [
      [0, 0, 0], [0, 0.34, 0], [0, -0.34, 0], [0, 0.44, 0], [0, -0.44, 0],
      [0.3, 0, 0], [-0.3, 0, 0], [0, 0.2, 0.3], [0, -0.2, -0.3]
    ];
    const pts = offs.map(([fx, fy, fz]) => root.localToWorld(
      new THREE.Vector3(c.x + fx * s.x, c.y + fy * s.y, c.z + fz * s.z)
    ));
    const v = new THREE.Vector3();
    for (const m of meshes[part]) {
      const pos = m.geometry?.attributes?.position;
      if (!pos) continue;
      const step = Math.max(1, Math.floor(pos.count / 24));
      for (let i = 0; i < pos.count; i += step) {
        pts.push(m.localToWorld(v.fromBufferAttribute(pos, i)).clone());
      }
    }
    return pts;
  }

  /** 바운딩박스에서 카메라 프리셋을 만든다. 종횡비가 바뀌면 다시 부르면 된다. */
  function buildViews(camera) {
    const views = {};
    const make = (key, box) => {
      const cfg = VIEW_ANGLES[key] || VIEW_ANGLES.overview;
      const b = box.clone();
      if (cfg.expand) b.expandByScalar(cfg.expand);
      const center = b.getCenter(new THREE.Vector3());
      views[key] = {
        tgt: root.localToWorld(center),
        r: fitRadius(b, camera, cfg.pad),
        th: cfg.th,
        ph: cfg.ph
      };
    };
    make('overview', bodyBox);
    for (const k of ALL_PARTS) {
      if (boxes[k]) make(k, boxes[k]);
      else views[k] = views.overview; // 모델에 없는 부위는 전체 뷰로 대체
    }
    return views;
  }

  return {
    source, root, content, missing, meshes, nodes, boxes,
    woundWorld, open, setBleed, pickPart, update, buildViews, aimPoints,
    isOpened: () => opened,
    isSettled: () => (openT < 0 || openT >= 1) && bleedUniforms.uBleed.value === bleedTarget
  };
}

/**
 * 몸 앞쪽에서 광선을 쏘아 점을 표피 표면 위로 옮긴다.
 * 표면을 못 찾으면 입력값을 그대로 둔다(형상이 특이한 모델 대비).
 * @param {THREE.Vector3} point  content 로컬 좌표 — 제자리에서 수정된다
 */
function snapToSurface(point, targets, root, box) {
  if (!targets.length) return;
  const ray = new THREE.Raycaster();
  const from = root.localToWorld(new THREE.Vector3(point.x, point.y, box.max.z + 0.5));
  const to = root.localToWorld(new THREE.Vector3(point.x, point.y, box.min.z));
  ray.set(from, to.sub(from).normalize());
  const hit = ray.intersectObjects(targets, false)[0];
  if (!hit) return;
  point.copy(root.worldToLocal(hit.point));
  point.z += 0.004; // 표면 바로 바깥에 얹는다
}

/**
 * MeshStandardMaterial 에 "총상에서 거리 기반으로 붉게 물드는" 항을 주입한다.
 * 메시 단위가 아니라 프래그먼트 단위라, glb 처럼 몸 전체가 메시 두어 개여도
 * 원본(수십 개 프리미티브)과 같은 번짐이 나온다.
 */
function patchBleed(mat, uniforms) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBleedPos;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvBleedPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vBleedPos;\nuniform vec3 uWound;\nuniform vec3 uBlood;\nuniform float uBleed;'
      )
      .replace(
        '#include <dithering_fragment>',
        [
          '#include <dithering_fragment>',
          'float bleedK = clamp((uBleed - distance(vBleedPos, uWound)) / 0.3, 0.0, 1.0);',
          'gl_FragColor.rgb = mix(gl_FragColor.rgb, uBlood, bleedK * 0.92);',
          'gl_FragColor.rgb += vec3(0.32, 0.03, 0.05) * bleedK * 0.22;',
          'gl_FragColor.a = mix(gl_FragColor.a, min(1.0, gl_FragColor.a + 0.62), bleedK);'
        ].join('\n')
      );
  };
  mat.customProgramCacheKey = () => 'bleed';
  mat.needsUpdate = true;
}
