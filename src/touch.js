/**
 * 터치스크린 조작.
 *
 *   왼쪽 절반 아무 데나 누르기  → 그 자리에 떠오르는 조이스틱(이동, 끝까지 밀면 뛰기)
 *   그 밖의 화면 끌기           → 둘러보기
 *   짧게 탭                     → 조준 중인 부위 검안
 *   버튼                        → 검안 · 서류철 · 소리, 진행 버튼(개복하기 등)은 HUD 의 것을 직접 누른다
 *
 * 포인터 락이 없으므로 player.look() / player.setAxis() 로 직접 넣는다.
 */
const STICK_R = 54;        // 조이스틱이 움직일 수 있는 반지름(px)
const LOOK_SENS = 0.0042;  // 손가락은 마우스보다 거칠게 움직이므로 감도를 높인다(rad/px)
const TAP_MS = 240, TAP_PX = 10;

export function isTouchDevice() {
  return matchMedia('(hover: none) and (pointer: coarse)').matches;
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {ReturnType<import('./scene/player.js').createPlayer>} o.player
 * @param {() => boolean} o.enabled  지금 조작을 받을 상태인가(판정서 작성 중이면 false)
 * @param {() => void} o.onTap       짧게 탭했을 때(검안)
 */
export function createTouchControls({ canvas, player, enabled, onTap }) {
  const stick = document.getElementById('stick');
  const knob = stick.querySelector('.knob');
  let stickId = null, lookId = null;
  const origin = { x: 0, y: 0 };
  const lookLast = { x: 0, y: 0 };
  const tap = { t: 0, x: 0, y: 0, moved: 0 };

  function stickMove(x, y) {
    let dx = x - origin.x, dy = y - origin.y;
    const d = Math.hypot(dx, dy);
    if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const m = Math.min(1, d / STICK_R);
    if (m < 1e-6) { player.setAxis(0, 0, false); return; }
    // 가운데 근처의 작은 흔들림은 무시한다(데드존). 그 바깥은 0~1 로 다시 늘린다.
    const s = m < 0.12 ? 0 : (m - 0.12) / 0.88;
    const ux = dx / (m * STICK_R), uy = dy / (m * STICK_R);   // 단위 방향
    player.setAxis(-uy * s, ux * s, m > 0.94);
  }
  function stickEnd() {
    stickId = null;
    stick.classList.remove('on');
    knob.style.transform = '';
    player.setAxis(0, 0, false);
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !enabled()) return;
    e.preventDefault();
    const leftSide = e.clientX < innerWidth * 0.45;
    if (leftSide && stickId === null) {
      stickId = e.pointerId;
      origin.x = e.clientX; origin.y = e.clientY;
      stick.style.left = e.clientX + 'px';
      stick.style.top = e.clientY + 'px';
      stick.classList.add('on');
      stickMove(e.clientX, e.clientY);
    } else if (lookId === null) {
      lookId = e.pointerId;
      lookLast.x = tap.x = e.clientX;
      lookLast.y = tap.y = e.clientY;
      tap.t = performance.now();
      tap.moved = 0;
    }
  }, { passive: false });

  addEventListener('pointermove', (e) => {
    if (e.pointerId === stickId) { stickMove(e.clientX, e.clientY); return; }
    if (e.pointerId === lookId) {
      const dx = e.clientX - lookLast.x, dy = e.clientY - lookLast.y;
      lookLast.x = e.clientX; lookLast.y = e.clientY;
      tap.moved = Math.max(tap.moved, Math.hypot(e.clientX - tap.x, e.clientY - tap.y));
      if (tap.moved > TAP_PX) player.look(dx, dy, LOOK_SENS);
    }
  });

  const end = (e) => {
    if (e.pointerId === stickId) stickEnd();
    if (e.pointerId === lookId) {
      lookId = null;
      if (e.type === 'pointerup' && tap.moved <= TAP_PX && performance.now() - tap.t < TAP_MS) onTap();
    }
  };
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  addEventListener('blur', () => { stickEnd(); lookId = null; });

  // 브라우저 기본 동작(당겨서 새로고침, 두 손가락 확대, 길게 눌러 메뉴)을 막는다
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  return { reset: () => { stickEnd(); lookId = null; } };
}
