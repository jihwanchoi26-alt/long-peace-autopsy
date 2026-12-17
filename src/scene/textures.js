import * as THREE from 'three';

/**
 * 이 모듈이 만드는 모든 텍스처에 적용할 이방성 필터링 단계.
 * 바닥·벽 타일은 시선이 눕는 각도에서 보게 되는데, 이방성 필터링이 없으면
 * 밉맵만으로는 못 버티고 원경이 지직거린다(움직일 때 특히 심하다).
 * 렌더러가 만들어진 뒤 createStage 에서 GPU 가 지원하는 값으로 올려 준다.
 */
let ANISO = 1;
export function setDefaultAnisotropy(n) { ANISO = Math.max(1, Math.floor(n) || 1); }

/** 나뭇결 텍스처 (절차 생성) — 원본 그대로. 프리미티브 폴백 전용. */
export function woodTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  x.fillStyle = '#b99a6e';
  x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 190; i++) {
    const y = Math.random() * 512, h = 1 + Math.random() * 4;
    x.globalAlpha = 0.05 + Math.random() * 0.16;
    x.fillStyle = Math.random() > 0.45 ? '#8d6f47' : '#d8bd92';
    x.beginPath();
    for (let px = 0; px <= 512; px += 8) {
      x.lineTo(px, y + Math.sin(px * 0.02 + i) * 5 + Math.sin(px * 0.006 + i * 2) * 11);
    }
    x.lineTo(512, y + h + 22);
    x.lineTo(0, y + h + 22);
    x.closePath();
    x.fill();
  }
  x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  // 절차 생성 캔버스는 사진 소재가 아니라 원시 색값이다. r128 기본값(LinearEncoding)과
  // 같게 두어야 원본의 밝은 나뭇결 톤이 그대로 나온다.
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = ANISO;
  return t;
}

/** 결정적 난수 — 새로고침할 때마다 방 무늬가 바뀌지 않게 한다. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finish(c, repeat = 1, raw = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = raw ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = ANISO;
  return t;
}

/**
 * 넓고 옅은 얼룩 — 가장자리가 투명하게 사라지는 방사형 그라디언트 원 여러 개.
 * 경계가 없어 원경에서 지직거리지 않는다.
 * (ctx.filter = blur 로 그리면 같은 모양이 나오지만, 그리기 한 번마다 캔버스 전체를
 *  흐리게 해서 소프트웨어 캔버스에서는 첫 로딩이 수십 초 늦어진다.)
 */
function mottle(x, size, r, count, alpha, colors, softness) {
  for (let i = 0; i < count; i++) {
    const a = alpha * (0.4 + r() * 0.6);
    const col = colors[(r() * colors.length) | 0];
    const rad = size * (0.04 + r() * 0.12) + softness;
    const cx = r() * size, cy = r() * size;
    // 이음매가 보이지 않도록 가장자리 근처의 얼룩은 반대편에도 찍는다
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      const px = cx + dx, py = cy + dy;
      if (px + rad < 0 || px - rad > size || py + rad < 0 || py - rad > size) continue;
      const g = x.createRadialGradient(px, py, 0, px, py, rad);
      g.addColorStop(0, col);
      g.addColorStop(1, col.replace(/^#(..)(..)(..)$/, (m, R, G, B) => `rgba(${parseInt(R, 16)},${parseInt(G, 16)},${parseInt(B, 16)},0)`)
        .replace(/^rgb\((.*)\)$/, 'rgba($1,0)'));
      x.globalAlpha = a;
      x.fillStyle = g;
      x.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
  }
  x.globalAlpha = 1;
}

/**
 * 병원 바닥 — 이음매 없는 의료용 비닐 시트.
 * 타일 줄눈이 없으니 원경 지직거림이 사라지고, 낮은 대비의 얼룩만 남긴다.
 * 함께 돌려주는 roughness 맵이 얼룩마다 광택을 달리해 바닥이 "닦인" 느낌을 준다.
 */
export function floorTextures(repeat) {
  const size = 1024, r = rng(7);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = '#3a4446';
  x.fillRect(0, 0, size, size);
  mottle(x, size, r, 70, 0.22, ['#2f383a', '#465255', '#3e4a47'], 38);
  mottle(x, size, r, 260, 0.08, ['#283032', '#4a5658'], 9);
  // 시트 이음매 — 2m 마다, 아주 옅게
  x.globalAlpha = 0.18;
  x.fillStyle = '#20282a';
  x.fillRect(0, 0, size, 3);
  x.globalAlpha = 1;

  const rc = document.createElement('canvas');
  rc.width = rc.height = 256;
  const rx = rc.getContext('2d');
  rx.fillStyle = 'rgb(0,120,0)';           // roughness 는 G 채널을 읽는다 (≈0.47)
  rx.fillRect(0, 0, 256, 256);
  mottle(rx, 256, r, 50, 0.5, ['rgb(0,70,0)', 'rgb(0,190,0)'], 12);
  return { map: finish(c, repeat), roughnessMap: finish(rc, repeat) };
}

/**
 * 벽 아랫단 — 유약 바른 정사각 타일(20cm). 줄눈은 굵고 옅게 그려 원경에서 깜박이지 않게 한다.
 * 텍스처 한 장 = 4×4 장 = 0.8m.
 */
export function wallTileTexture() {
  const size = 512, r = rng(11);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = '#7d8c88';
  x.fillRect(0, 0, size, size);
  const n = 4, s = size / n, gap = 6;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      // 타일마다 아주 미세하게 다른 색 — 실제 유약 타일의 로트 차이
      const v = (r() - 0.5) * 10;
      x.fillStyle = `rgb(${154 + v},${172 + v},${166 + v})`;
      x.fillRect(i * s + gap / 2, j * s + gap / 2, s - gap, s - gap);
      // 유약의 둥근 모서리 하이라이트
      const g = x.createLinearGradient(i * s, j * s, i * s, j * s + s);
      g.addColorStop(0, 'rgba(255,255,255,0.06)');
      g.addColorStop(0.5, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.05)');
      x.fillStyle = g;
      x.fillRect(i * s + gap / 2, j * s + gap / 2, s - gap, s - gap);
    }
  }
  return finish(c, 1);
}

/** 벽 윗단 — 페인트 칠한 회벽. 거의 단색이고 아주 옅은 붓자국만 있다. */
export function plasterTexture() {
  const size = 512, r = rng(23);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = '#8e9a97';
  x.fillRect(0, 0, size, size);
  mottle(x, size, r, 60, 0.12, ['#7e8a87', '#9da9a6'], 30);
  return finish(c, 1);
}

/** 천장 — 60cm 흡음 텍스 격자. 텍스처 한 장 = 2×2 장 = 1.2m. */
export function ceilingTexture() {
  const size = 512, r = rng(31);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = '#9aa29f';             // T-bar
  x.fillRect(0, 0, size, size);
  const n = 2, s = size / n, gap = 10;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      x.fillStyle = '#7f8784';
      x.fillRect(i * s + gap / 2, j * s + gap / 2, s - gap, s - gap);
    }
  }
  // 흡음 텍스의 점무늬 — 낮은 대비
  x.globalAlpha = 0.18;
  x.fillStyle = '#5f6765';
  for (let i = 0; i < 1400; i++) {
    x.fillRect(r() * size, r() * size, 2, 2);
  }
  x.globalAlpha = 1;
  return finish(c, 1);
}

/**
 * 생체 신호 모니터 화면 — 평탄해진 심전도. 커서가 화면을 쓸고 지나간다.
 * 반환된 tick(t) 을 매 프레임 불러 주면 된다(내부에서 초당 15번만 다시 그린다).
 */
export function monitorTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  const r = rng(5);
  const noise = Array.from({ length: 512 }, () => (r() - 0.5) * 1.6);

  function draw(ms) {
    x.fillStyle = '#04120e';
    x.fillRect(0, 0, 512, 256);
    x.strokeStyle = '#0b2a22';
    x.lineWidth = 1;
    for (let i = 0; i < 512; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.stroke(); }
    for (let j = 0; j < 256; j += 32) { x.beginPath(); x.moveTo(0, j); x.lineTo(512, j); x.stroke(); }
    const sweep = (ms * 0.09) % 512;
    // 평탄선 — 기저선 잡음만 남은 심전도
    x.strokeStyle = '#3ef0a8';
    x.lineWidth = 2.5;
    x.beginPath();
    for (let i = 0; i < 512; i += 4) {
      if (Math.abs(i - sweep) < 14) { x.stroke(); x.beginPath(); continue; }
      const y = 96 + noise[i];
      if (i === 0) x.moveTo(i, y); else x.lineTo(i, y);
    }
    x.stroke();
    // 커서 바로 뒤가 가장 밝다(형광 잔상)
    const g = x.createLinearGradient(sweep - 80, 0, sweep, 0);
    g.addColorStop(0, 'rgba(62,240,168,0)');
    g.addColorStop(1, 'rgba(62,240,168,0.18)');
    x.fillStyle = g;
    x.fillRect(sweep - 80, 80, 80, 32);

    x.fillStyle = '#3ef0a8';
    x.font = 'bold 30px monospace';
    x.fillText('HR  0', 18, 168);
    x.fillText('BP  --/--', 18, 208);
    x.fillStyle = '#5fb7d8';
    x.font = 'bold 22px monospace';
    x.fillText('SpO2  --', 18, 244);
    // 경보 문구는 깜박인다
    if (Math.floor(ms / 700) % 2 === 0) {
      x.fillStyle = '#c02a36';
      x.font = 'bold 26px monospace';
      x.fillText('ASYSTOLE', 300, 208);
    }
    t.needsUpdate = true;
  }
  draw(0);
  let last = 0;
  t.userData.tick = (ms) => { if (ms - last > 66) { last = ms; draw(ms); } };
  return t;
}

/** 벽시계 문자판 — 실제 현재 시각을 가리킨다. 초침이 넘어갈 때만 다시 그린다. */
export function clockTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = ANISO;
  const hand = (ang, len, w, col) => {
    x.strokeStyle = col; x.lineWidth = w; x.lineCap = 'round';
    x.beginPath(); x.moveTo(128 - Math.sin(ang) * len * 0.15, 128 + Math.cos(ang) * len * 0.15);
    x.lineTo(128 + Math.sin(ang) * len, 128 - Math.cos(ang) * len); x.stroke();
  };
  function draw() {
    const d = new Date();
    x.fillStyle = '#d8dcd8';
    x.fillRect(0, 0, 256, 256);
    x.fillStyle = '#1c2224';
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2, big = i % 5 === 0;
      x.save(); x.translate(128, 128); x.rotate(a);
      x.fillRect(-(big ? 3 : 1), -118, big ? 6 : 2, big ? 18 : 8);
      x.restore();
    }
    const s = d.getSeconds(), m = d.getMinutes() + s / 60, h = (d.getHours() % 12) + m / 60;
    hand((h / 12) * Math.PI * 2, 62, 8, '#1c2224');
    hand((m / 60) * Math.PI * 2, 92, 5, '#1c2224');
    hand((s / 60) * Math.PI * 2, 100, 2, '#a3232e');
    x.fillStyle = '#a3232e';
    x.beginPath(); x.arc(128, 128, 6, 0, Math.PI * 2); x.fill();
    t.needsUpdate = true;
  }
  draw();
  let lastSec = -1;
  t.userData.tick = () => {
    const s = new Date().getSeconds();
    if (s !== lastSec) { lastSec = s; draw(); }
  };
  return t;
}

/** 필름 판독기에 걸린 흉부 X선 사진. 총상 자리에 탄환 음영이 있다. */
export function xrayTexture() {
  const W = 512, H = 256, r = rng(41);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#e9f1f4';                // 판독기 백라이트
  x.fillRect(0, 0, W, H);
  const film = (ox, shot) => {
    x.fillStyle = '#121618';
    x.fillRect(ox + 16, 14, 224, 228);
    x.save();
    x.beginPath(); x.rect(ox + 16, 14, 224, 228); x.clip();
    x.filter = 'blur(3px)';
    const cx = ox + 128;
    // 폐야
    x.fillStyle = 'rgba(70,80,84,0.9)';
    x.beginPath(); x.ellipse(cx - 46, 120, 38, 82, 0.08, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(cx + 46, 120, 38, 82, -0.08, 0, Math.PI * 2); x.fill();
    x.filter = 'blur(1.5px)';
    // 척추·늑골
    x.fillStyle = 'rgba(210,216,214,0.75)';
    x.fillRect(cx - 9, 30, 18, 210);
    x.strokeStyle = 'rgba(200,206,204,0.55)';
    x.lineWidth = 5;
    for (let i = 0; i < 9; i++) {
      const y = 52 + i * 19;
      for (const sgn of [-1, 1]) {
        x.beginPath();
        x.moveTo(cx + sgn * 10, y);
        x.quadraticCurveTo(cx + sgn * 80, y - 10 + r() * 3, cx + sgn * 92, y + 26);
        x.stroke();
      }
    }
    // 심장 음영
    x.fillStyle = 'rgba(200,206,204,0.4)';
    x.beginPath(); x.ellipse(cx + 18, 168, 42, 34, 0.3, 0, Math.PI * 2); x.fill();
    if (shot) {
      x.filter = 'none';
      x.fillStyle = '#fbfdfd';
      x.beginPath(); x.ellipse(cx + 30, 104, 5, 8, 0.4, 0, Math.PI * 2); x.fill();
    }
    x.restore();
    x.filter = 'none';
    x.fillStyle = 'rgba(220,230,230,0.6)';
    x.font = '11px monospace';
    x.fillText('1914-0628  PA', ox + 22, 236);
  };
  film(0, false);
  film(256, true);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = ANISO;
  return t;
}

/** 가산합성 글로우 스프라이트 — 총상/신경 말단 표시용. */
export function glowSprite(color, size) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, color);
  g.addColorStop(0.35, color.replace('1)', '0.45)'));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.NoColorSpace; // 위와 같은 이유
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true
  }));
  sp.scale.set(size, size, 1);
  return sp;
}
