import * as THREE from 'three';
import { ROOM, FLOOR_Y, CEIL_Y } from './room.js';

const EYE = 1.65;        // 시선 높이(바닥 기준)
const RADIUS = 0.35;     // 플레이어 반지름
const WALK = 2.3;        // m/s
const RUN = 4.0;
const ACCEL = 12;        // 가감속
const LOOK = 0.0022;     // 마우스 감도(rad/px)
const PITCH_LIMIT = Math.PI / 2 - 0.05;
const STRIDE = 0.72;     // 한 걸음 길이(m) — 머리 흔들림과 발소리가 이 간격에 맞춰진다
const ESCAPE_PX = 14;    // 검안 시점에서 이만큼 마우스를 움직여야 빠져나온다(손떨림 무시)

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * 1인칭 컨트롤러. 포인터 락 + WASD 이동 + 조준 광선.
 *
 * "검안" 순간에는 focus(view) 로 부위 프리셋 시점까지 카메라를 부드럽게 끌고 간다.
 * 프리셋(bodyModel.buildViews)은 부위 바운딩박스에서 계산된 값이라, 1인칭에서도
 * 부위마다 알맞은 거리·각도로 몸을 들여다보게 된다. release() 하면 원래 서 있던
 * 자리로 되돌아온다.
 */
export function createPlayer(camera, dom, opts = {}) {
  const blockers = opts.blockers || [];
  const hw = ROOM.w / 2, hd = ROOM.d / 2;

  const pos = new THREE.Vector3(opts.start?.x ?? 1.9, FLOOR_Y + EYE, opts.start?.z ?? 3.6);
  const vel = new THREE.Vector3();
  let yaw = opts.yaw ?? 0;   // -z 방향(검안대)을 본다
  let pitch = -0.12;

  // 자유 이동 상태 저장용(검안 시점에서 돌아올 자리)
  const saved = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };
  let focusView = null;            // {pos, yaw, pitch}
  let focusing = false;
  let escape = 0;                  // 검안 중 누적된 마우스 이동량
  // 검안 시점에서 돌아올 때 순간이동하지 않도록, 카메라가 실제 위치를 뒤따라오게 하는 오프셋
  const camLag = new THREE.Vector3();
  let stepPhase = 0;               // 걸음 위상(라디안). π 마다 한 발
  let lastStep = 0;
  let roll = 0;
  let focusTarget = null;          // 검안 중이던 부위 중심(월드)
  let lookBack = null;             // 물러설 때 그 부위를 계속 바라보도록 돌아갈 방향 {yaw, pitch}

  const keys = new Set();
  let locked = false;
  // 터치 조이스틱 입력. f: 앞(+)/뒤(-), s: 오른쪽(+)/왼쪽(-), 크기 0~1
  const axis = { f: 0, s: 0, run: false };

  // ── 입력 ──
  const onKeyDown = (e) => {
    keys.add(e.code);
    if (opts.onKey) opts.onKey(e);
  };
  const onKeyUp = (e) => keys.delete(e.code);
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', () => keys.clear());

  /** 둘러보기 — 마우스와 터치가 함께 쓴다. sens: px 당 회전(rad) */
  function look(dx, dy, sens = LOOK) {
    lookBack = null;               // 사용자가 직접 둘러보면 자동 시선 보정은 그만둔다
    if (focusing) {
      // 둘러보기 시작하면 검안 시점에서 빠져나온다. 손을 살짝 떤 정도로는 나가지 않는다.
      escape += Math.abs(dx) + Math.abs(dy);
      if (escape < ESCAPE_PX) return;
      release();
    }
    yaw -= dx * sens;
    pitch = clamp(pitch - dy * sens, -PITCH_LIMIT, PITCH_LIMIT);
  }

  const onMove = (e) => {
    if (!locked) return;
    // 포인터 락 직후 브라우저가 가끔 수백 px 짜리 가짜 이동을 한 번 보낸다 — 버린다
    if (Math.abs(e.movementX) > 300 || Math.abs(e.movementY) > 300) return;
    look(e.movementX, e.movementY);
  };
  addEventListener('mousemove', onMove);

  const onLockChange = () => {
    locked = document.pointerLockElement === dom;
    if (opts.onLockChange) opts.onLockChange(locked);
  };
  document.addEventListener('pointerlockchange', onLockChange);

  function lock() { dom.requestPointerLock?.(); }
  function unlock() { document.exitPointerLock?.(); }

  // ── 이동 ──
  function resolveCollision(p) {
    p.x = clamp(p.x, -hw + RADIUS + 0.08, hw - RADIUS - 0.08);
    p.z = clamp(p.z, -hd + RADIUS + 0.08, hd - RADIUS - 0.08);
    for (const b of blockers) {
      const cx = clamp(p.x, b.min.x, b.max.x);
      const cz = clamp(p.z, b.min.z, b.max.z);
      const dx = p.x - cx, dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > RADIUS * RADIUS) continue;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        p.x = cx + (dx / d) * RADIUS;
        p.z = cz + (dz / d) * RADIUS;
      } else {
        // 상자 한가운데에 들어간 경우 — 가장 가까운 면으로 밀어낸다
        const outs = [
          [b.min.x - RADIUS - p.x, 0], [b.max.x + RADIUS - p.x, 0],
          [0, b.min.z - RADIUS - p.z], [0, b.max.z + RADIUS - p.z]
        ].sort((a, c) => Math.hypot(a[0], a[1]) - Math.hypot(c[0], c[1]));
        p.x += outs[0][0];
        p.z += outs[0][1];
      }
    }
  }

  function update(dt) {
    const d = Math.min(dt, 0.05);
    if (focusing && focusView) {
      // 검안 시점으로 미끄러져 들어간다 — 몸을 숙여 들여다보는 속도
      const k = 1 - Math.pow(0.012, d);
      camera.position.lerp(focusView.pos, k);
      yaw += shortAngle(yaw, focusView.yaw) * k;
      pitch += (focusView.pitch - pitch) * k;
      roll *= 1 - k;
    } else {
      const kf = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const ks = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const run = keys.has('ShiftLeft') || keys.has('ShiftRight') || axis.run;
      // 키보드는 늘 전속력, 조이스틱은 민 만큼만(살짝 밀면 천천히 걷는다)
      const keyboard = kf !== 0 || ks !== 0;
      const f = keyboard ? kf : axis.f;
      const s = keyboard ? ks : axis.s;
      const amount = keyboard ? 1 : Math.min(1, Math.hypot(axis.f, axis.s));
      const speed = (run ? RUN : WALK) * amount;
      const want = new THREE.Vector3(
        Math.sin(yaw) * -f + Math.cos(yaw) * s,
        0,
        Math.cos(yaw) * -f - Math.sin(yaw) * s
      );
      if (want.lengthSq() > 0) want.normalize().multiplyScalar(speed);
      vel.lerp(want, 1 - Math.pow(0.0001, d * ACCEL / 12));
      pos.addScaledVector(vel, d);
      resolveCollision(pos);
      pos.y = FLOOR_Y + EYE;

      // 걸음 — 이동한 거리만큼 위상이 진행한다(시간이 아니라). 멈추면 흔들림도 가라앉는다.
      const speedNow = vel.length();
      const moving = Math.min(1, speedNow / WALK);
      stepPhase += (speedNow * d / STRIDE) * Math.PI;
      const stepN = Math.floor(stepPhase / Math.PI);
      if (stepN !== lastStep) {
        lastStep = stepN;
        if (moving > 0.35 && opts.onStep) opts.onStep(Math.min(1, speedNow / RUN));
      }
      // 발이 닿을 때 가장 낮아지는 위아래 흔들림 + 걸음마다 좌우로 실리는 체중
      const bob = -Math.abs(Math.sin(stepPhase)) * 0.028 * moving + 0.014 * moving;
      const sway = Math.sin(stepPhase) * 0.012 * moving;
      // 옆걸음 할 때 아주 살짝 기울어진다
      const side = vel.x * Math.cos(yaw) - vel.z * Math.sin(yaw);
      roll += (-side * 0.006 - roll) * (1 - Math.pow(0.001, d));

      if (lookBack) {
        const k = 1 - Math.pow(0.006, d);
        yaw += shortAngle(yaw, lookBack.yaw) * k;
        pitch += (lookBack.pitch - pitch) * k;
        if (Math.abs(shortAngle(yaw, lookBack.yaw)) < 1e-3 && Math.abs(lookBack.pitch - pitch) < 1e-3) lookBack = null;
      }

      // 검안 시점에서 돌아오는 중이면 카메라가 실제 위치를 부드럽게 따라잡는다
      camLag.multiplyScalar(Math.pow(0.004, d));
      if (camLag.lengthSq() < 1e-8) camLag.set(0, 0, 0);
      camera.position.set(
        pos.x + Math.cos(yaw) * sway + camLag.x,
        pos.y + bob + camLag.y,
        pos.z - Math.sin(yaw) * sway + camLag.z
      );
    }
    camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
  }

  function shortAngle(from, to) {
    let a = (to - from) % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  /** 구면 프리셋 {tgt, r, th, ph} → 1인칭 검안 시점 */
  function focus(view) {
    if (!view) return;
    if (!focusing) {
      saved.pos.copy(pos);
      saved.yaw = yaw;
      saved.pitch = pitch;
    }
    const p = new THREE.Vector3(
      view.tgt.x + view.r * Math.sin(view.ph) * Math.sin(view.th),
      view.tgt.y + view.r * Math.cos(view.ph),
      view.tgt.z + view.r * Math.sin(view.ph) * Math.cos(view.th)
    );
    p.x = clamp(p.x, -hw + 0.3, hw - 0.3);
    p.z = clamp(p.z, -hd + 0.3, hd - 0.3);
    p.y = clamp(p.y, FLOOR_Y + 0.5, CEIL_Y - 0.35);
    const dir = new THREE.Vector3().subVectors(view.tgt, p);
    focusTarget = view.tgt.clone();
    focusView = {
      pos: p,
      yaw: Math.atan2(-dir.x, -dir.z),
      // 살짝 내려다본다 — 대상이 화면 위쪽에 와서 클립보드에 가리지 않게 한다
      pitch: Math.atan2(dir.y, Math.hypot(dir.x, dir.z)) - 0.17
    };
    focusing = true;
    escape = 0;
  }

  /**
   * 검안 시점에서 원래 서 있던 자리로 돌아온다.
   * 위치는 순간이동하지 않고 카메라가 미끄러져 돌아온다. 시선 방향은 지금 보던 곳을 그대로 유지한다
   * — 둘러보려고 마우스를 움직인 순간 시야가 예전 방향으로 홱 돌아가는 것이 가장 어지럽다.
   * instant: 자동 검증처럼 즉시 제자리에 있어야 할 때.
   */
  function release(instant = false) {
    if (!focusing) return;
    focusing = false;
    focusView = null;
    pos.copy(saved.pos);
    if (instant) {
      lookBack = null;
      camLag.set(0, 0, 0);
      yaw = saved.yaw;
      pitch = saved.pitch;
      camera.position.copy(pos);
    } else {
      camLag.subVectors(camera.position, pos);
      // 한 발 물러서면서도 방금 보던 부위를 계속 바라본다.
      // 들여다보던 각도를 그대로 두면 선 자리에서는 바닥을 내려다보게 된다.
      if (focusTarget) {
        const dir = new THREE.Vector3().subVectors(focusTarget, pos);
        lookBack = {
          yaw: Math.atan2(-dir.x, -dir.z),
          pitch: clamp(Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), -1.2, PITCH_LIMIT)
        };
      }
    }
  }

  /** 조준선 — 화면 한가운데에서 앞으로 쏘는 광선 */
  const ray = new THREE.Raycaster();
  const fwd = new THREE.Vector3();
  function aimRay() {
    camera.getWorldDirection(fwd);
    ray.set(camera.position, fwd);
    return ray;
  }

  /** 자동 검증·연출용 — 특정 월드 좌표를 바라보게 한다. */
  function lookAt(target) {
    lookBack = null;
    const dir = new THREE.Vector3().subVectors(target, camera.position);
    yaw = Math.atan2(-dir.x, -dir.z);
    pitch = clamp(Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), -PITCH_LIMIT, PITCH_LIMIT);
    roll = 0;
    camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  }

  /** 자동 검증·연출용 — 방 안 특정 지점으로 순간 이동. */
  function teleport(x, z) {
    pos.set(x, FLOOR_Y + EYE, z);
    resolveCollision(pos);
    camLag.set(0, 0, 0);
    vel.set(0, 0, 0);
    camera.position.copy(pos);
  }

  camera.position.copy(pos);
  camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));

  function setAxis(f, s, run) { axis.f = f; axis.s = s; axis.run = run; }

  return {
    update, aimRay, focus, release, lock, unlock, lookAt, teleport, look, setAxis,
    isLocked: () => locked,
    isFocused: () => focusing,
    position: () => camera.position
  };
}
