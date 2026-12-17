import * as THREE from 'three';
import { PARTS, TIMELINE, CERT } from './data/content.js';
import { createStage } from './scene/stage.js';
import { createPlayer } from './scene/player.js';
import { loadBody } from './scene/body/loadBody.js';
import { INTERNAL_PARTS } from './scene/body/parts.js';
import * as report from './ui/report.js';
import { createAudio } from './audio.js';
import { createTouchControls, isTouchDevice } from './touch.js';

/* ════════ 수술실 ════════ */
const canvas = document.getElementById('gl');
const stage = createStage(canvas);
const audio = createAudio();
const player = createPlayer(stage.camera, canvas, {
  blockers: stage.room.blockers,
  onLockChange: (locked) => {
    veil.classList.toggle('off', locked || mode === 'form');
    if (locked) audio.start();
  },
  onStep: (s) => audio.step(s)
});

let body = null;
let views = {};

loadBody(stage.scene).then((model) => {
  body = model;
  if (import.meta.env.DEV) window.__autopsy = { model, stage, player, S, api };
  stage.onFrame((t) => model.update(t));
  const refreshViews = () => { views = model.buildViews(stage.camera); };
  refreshViews();
  stage.onResize(refreshViews);   // 종횡비가 바뀌면 프리셋 거리도 다시 계산
  // 로딩 화면은 툭 꺼지지 않고 걷힌다 — 수술실 조명이 들어오는 느낌
  const loader = document.getElementById('loader');
  loader.classList.add('done');
  setTimeout(() => { loader.style.display = 'none'; }, 1200);
});

/* ════════ 터치 ════════ */
// 터치스크린이면 처음부터 터치 모드. 마우스 없는 기기에서 손가락이 먼저 닿아도 전환한다.
let touch = isTouchDevice();
let started = false;     // 터치 모드에서 시작 안내막을 걷었는가(포인터 락 대신)
const setTouch = (on) => {
  touch = on;
  document.body.classList.toggle('touch', on);
  document.getElementById('tabHint').textContent = on ? '닫기' : 'Tab';
};
setTouch(touch);
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !touch) setTouch(true); }, true);

/* ════════ 게임 상태 ════════ */
const S = { stage: 0, found: new Set(), day: 0, cert: [null, null, null, null] };
let mode = 'play';        // 'play' | 'form' (판정서 작성 중에는 마우스를 돌려준다)
let aimed = null;         // 조준 중인 부위 키
let action = null;        // { label, run } — F 키로 실행

const view = document.getElementById('view');
const hint = document.getElementById('hint');
const actionEl = document.getElementById('action');
const aimEl = document.getElementById('aim');
const reticle = document.getElementById('reticle');
const clipboard = document.getElementById('clipboard');
const veil = document.getElementById('veil');
const docTitle = document.getElementById('docTitle');
const docSub = document.getElementById('docSub');

function render({ title, sub, html }) {
  const changed = docTitle.textContent !== title;
  docTitle.textContent = title;
  docSub.textContent = sub;
  view.innerHTML = html;
  document.getElementById('scroll').scrollTop = 0;
  if (changed) {
    audio.paper();
    // 새 서류로 넘어가는 느낌 — 본문이 살짝 올라오며 나타난다
    view.classList.remove('turn');
    void view.offsetWidth;
    view.classList.add('turn');
  }
}

/** 안내 문구 — 바뀔 때마다 한 번 깜박여 눈이 가게 한다 */
function setHint(text) {
  if (hint.textContent === text) return;
  hint.textContent = text;
  hint.classList.remove('flash');
  void hint.offsetWidth;
  hint.classList.add('flash');
}
const openClipboard = (on = true) => {
  clipboard.classList.toggle('open', on);
  document.body.classList.toggle('clip-open', on);
  if (touch) document.getElementById('tabHint').textContent = on ? '닫기' : '열기';
};
const setAction = (label, run) => {
  action = label ? { label, run } : null;
  actionEl.hidden = !action;
  if (action) actionEl.textContent = touch ? `${label} ▸` : `[F] ${label}`;
};

/** 모델에 실제로 들어 있는 계통만 검사 대상으로 센다(부위가 빠진 glb 에서 진행이 막히지 않게). */
function internalsInModel() {
  return body ? INTERNAL_PARTS.filter((k) => body.meshes[k].length) : INTERNAL_PARTS;
}

/* ════════ 진행 ════════ */
function showPart(key) {
  render(report.part(key, S));
  openClipboard(true);
}

function examine(key) {
  if (!key || S.stage >= 2) return;
  if (S.stage === 0 && !['wound', 'skin', 'limbs'].includes(key)) return;
  S.found.add(key);
  showPart(key);
  player.focus(views[key]);
  if (S.stage === 0 && key === 'wound') {
    setHint('상처 하나로는 설명되지 않습니다.');
    setAction('개복하기', () => setStage(1));
  }
  if (S.stage === 1 && internalsInModel().every((k) => S.found.has(k))) {
    setHint('세 소견이 모두 확보되었습니다.');
    setAction('37일 타임라인', () => setStage(2));
  }
}

function paintDays() {
  document.querySelectorAll('#tl li').forEach((li, i) => li.classList.toggle('shown', i < S.day));
  if (body) body.setBleed(S.day / TIMELINE.length);
  const last = document.querySelector(`#tl li[data-i="${S.day - 1}"]`);
  if (last) last.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (S.day >= TIMELINE.length) {
    document.getElementById('tlEnd').style.display = '';
    audio.silenceAlarm();
    setHint('전신 마비 — 사망.');
    setAction('사인 판정서 작성', () => setStage(3));
  } else {
    setHint(`${S.day} / ${TIMELINE.length}일차 경과`);
    setAction('다음 날짜', () => { S.day++; paintDays(); });
  }
}

function showCert() {
  render(report.cert());
  view.querySelectorAll('select').forEach((sel) => sel.addEventListener('change', (e) => {
    const i = +e.target.dataset.i;
    const row = view.querySelector(`tr[data-i="${i}"]`);
    const ok = e.target.value === CERT[i].ans;
    S.cert[i] = e.target.value;
    row.className = e.target.value ? (ok ? 'ok' : 'no') : '';
    row.querySelector('.mark')?.remove();
    if (e.target.value) {
      const m = document.createElement('span');
      m.className = 'mark ' + (ok ? 'ok' : 'no');
      m.textContent = ok ? '적합' : '부적합 — 다시 검토';
      row.querySelector('th').appendChild(m);
    }
    checkFinal();
  }));
}

function checkFinal() {
  if (!CERT.every((c, i) => S.cert[i] === c.ans)) return;
  document.getElementById('final').innerHTML = report.finalVerdict();
  setHint('판정 완료.');
  setAction('처음부터', () => location.reload());
  document.getElementById('final').scrollIntoView({ behavior: 'smooth' });
}

function setStage(n) {
  S.stage = n;
  document.querySelectorAll('#steps li').forEach((li) => {
    const v = +li.dataset.s;
    li.className = v === n ? 'on' : (v < n ? 'done' : '');
  });
  setAction(null);
  if (n === 1) {
    if (body) body.open();
    audio.thud();
    player.release();
    showPart('wound');
    setHint('① ② ③ 세 계통을 조준해 검안하십시오.');
    if (internalsInModel().length === 0) setAction('37일 타임라인', () => setStage(2));
  }
  if (n === 2) {
    S.day = 0;
    player.release();
    render(report.timeline());
    openClipboard(true);
    paintDays();
  }
  if (n === 3) {
    mode = 'form';
    document.body.classList.add('form');
    player.unlock();
    veil.classList.add('off');
    showCert();
    openClipboard(true);
    setHint(`네 칸을 모두 맞게 채우십시오. (${touch ? '눌러서' : '마우스로'} 선택)`);
  }
}

/* ════════ 조준 ════════ */
const lastCam = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
function updateAim() {
  if (!body || S.stage >= 2 || player.isFocused()) {
    if (aimed !== null) { aimed = null; aimEl.classList.remove('show'); reticle.classList.remove('hot'); }
    return;
  }
  const cam = stage.camera;
  if (cam.position.distanceToSquared(lastCam.p) < 1e-8 && Math.abs(cam.quaternion.dot(lastCam.q)) > 0.9999999) return;
  lastCam.p.copy(cam.position);
  lastCam.q.copy(cam.quaternion);

  const key = body.pickPart(player.aimRay(), S.stage);
  if (key === aimed) return;
  aimed = key;
  reticle.classList.toggle('hot', !!key);
  if (key) {
    aimEl.innerHTML = `${PARTS[key].n}<span class="key">${touch ? '탭하여 검안' : '[E] 검안'}</span>`;
    aimEl.classList.add('show');
  } else {
    aimEl.classList.remove('show');
  }
}

/* ════════ 입력 ════════ */
addEventListener('keydown', (e) => {
  if (e.code === 'Tab') {
    e.preventDefault();
    openClipboard(!clipboard.classList.contains('open'));
    return;
  }
  if (e.code === 'KeyM') {
    const m = audio.toggleMute();
    setHint(m ? '소리 꺼짐 (M)' : '소리 켜짐 (M)');
    paintMute();
    return;
  }
  if (mode === 'form') return;
  if (e.code === 'KeyE') { examine(aimed); return; }
  if (e.code === 'KeyF') runAction();
});

function runAction() {
  if (!action) return;
  const run = action.run;
  setAction(null);
  run();
}

canvas.addEventListener('click', () => { if (mode === 'play' && !touch) player.lock(); });
veil.addEventListener('click', (e) => {
  if (e.target.closest('a')) return; // 출처 링크는 게임을 시작하지 않는다
  if (mode !== 'play') return;
  if (!touch) { player.lock(); return; }
  // 터치에는 포인터 락이 없다 — 안내막만 걷고, 되도록 전체 화면으로 띄운다
  started = true;
  veil.classList.add('off');
  audio.start();
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
});

// 진행 버튼과 서류철 머리는 마우스·손가락으로도 누를 수 있다
actionEl.addEventListener('click', runAction);
clipboard.querySelector('.clip-head').addEventListener('click', () => openClipboard(!clipboard.classList.contains('open')));

/* ── 터치 버튼 ── */
const tMute = document.getElementById('tMute');
const paintMute = () => { tMute.classList.toggle('muted', audio.isMuted()); };
paintMute();
tMute.addEventListener('click', () => { audio.start(); audio.toggleMute(); paintMute(); });
document.getElementById('tDoc').addEventListener('click', () => openClipboard(!clipboard.classList.contains('open')));
const tExam = document.getElementById('tExam');
tExam.addEventListener('click', () => examine(aimed));
createTouchControls({
  canvas, player,
  enabled: () => touch && started && mode === 'play',
  onTap: () => examine(aimed)
});

/* ── 서류철이 화면을 가릴 때 3D 시야의 중심을 남은 영역으로 옮긴다 ──
 * 가로 화면에서는 서류철이 오른쪽 패널, 세로 화면에서는 아래 패널이 된다.
 * 그냥 두면 조준선(화면 정중앙)이 서류 밑에 깔린다. 카메라 투영의 중심을 옮기면
 * 조준 광선(카메라 정면)도 그대로 새 중심을 가리키므로 조준 판정은 건드릴 필요가 없다.
 */
const shift = { x: 0, y: 0 };
function targetShift() {
  if (!touch || !clipboard.classList.contains('open')) return { x: 0, y: 0 };
  const r = clipboard.getBoundingClientRect();
  if (innerWidth > innerHeight) return { x: (r.width / innerWidth) / 2, y: 0 };   // 오른쪽 패널
  return { x: 0, y: (r.height / innerHeight) / 2 };                               // 아래 패널
}
stage.onFrame((t, dt) => {
  const want = targetShift();
  const k = 1 - Math.pow(0.002, Math.min(dt, 0.05));
  shift.x += (want.x - shift.x) * k;
  shift.y += (want.y - shift.y) * k;
  if (Math.abs(shift.x) < 1e-4 && Math.abs(shift.y) < 1e-4) {
    shift.x = shift.y = 0;
    if (stage.camera.view?.enabled) stage.camera.clearViewOffset();
  } else {
    const w = innerWidth, h = innerHeight;
    stage.camera.setViewOffset(w, h, shift.x * w, shift.y * h, w, h);
  }
  const cx = `${(0.5 - shift.x) * 100}%`, cy = `${(0.5 - shift.y) * 100}%`;
  reticle.style.left = aimEl.style.left = cx;
  reticle.style.top = cy;
  aimEl.style.top = `calc(${cy} + 22px)`;
  tExam.classList.toggle('hot', !!aimed);
});

document.querySelectorAll('#steps li').forEach((li) => li.addEventListener('click', () => {
  const v = +li.dataset.s;
  if (v >= S.stage || v > 1) return;
  setStage(v);
  showPart('wound');
}));

stage.onFrame((t, dt) => { player.update(dt); updateAim(); });
stage.start();

render({ title: '검안 개요', sub: 'AUTOPSY OBSERVATION REPORT', html: report.placeholder(touch) });
openClipboard(false);

/* ════════ 자동 검증용 API (dev 전용) ════════ */
const api = {
  /** 검안대 옆으로 이동한다. */
  approach() { player.release(true); player.teleport(1.05, 0.25); },

  /**
   * 부위를 바라보고 검안한다 — 조준선이 실제로 그 부위를 잡았을 때만 검안이 된다.
   * (편의를 위해 강제로 통과시키지 않는다. 조준이 빗나가면 null 이 돌아온다.)
   */
  examine(key) {
    if (!body || !views[key]) return null;
    player.release(true);
    // 그 부위를 실제로 조준할 수 있는 지점을 찾는다. 계통끼리 영역이 겹치므로
    // (척수 중심이 심장 히트박스 안에 들어가는 식) 한 점만으로는 부족하다.
    for (const point of body.aimPoints(key)) {
      player.lookAt(point);
      if (body.pickPart(player.aimRay(), S.stage) === key) {
        updateAim();
        examine(key);
        return key;
      }
    }
    return null;   // 어느 지점을 조준해도 잡히지 않는다 = 실제 문제
  },
  act() { if (action) { const run = action.run; setAction(null); run(); return true; } return false; },
  actionLabel: () => action?.label ?? null,
  settled: () => !body || body.isSettled(),
  aimedPart: () => aimed,
  stage: () => S.stage,
  found: () => [...S.found],
  fillCert(answers) {
    const sels = [...view.querySelectorAll('.cert select')];
    sels.forEach((sel, i) => { sel.value = answers[i]; sel.dispatchEvent(new Event('change', { bubbles: true })); });
  }
};
