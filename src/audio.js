/**
 * 부검실의 소리 — 모두 WebAudio 로 합성한다(받아 올 파일이 없다).
 *   - 환기구: 저역 통과한 갈색 잡음
 *   - 형광등: 전원 주파수(60Hz)와 그 배음의 아주 낮은 웅웅거림
 *   - 발소리: 바닥 비닐을 딛는 짧은 잡음 펄스
 *   - 모니터: 심정지 경보 — 멀리서 들리는 단조로운 삐 소리
 *
 * 브라우저는 사용자 동작 전에는 소리를 막으므로, 첫 클릭(포인터 잠금)에서 start() 한다.
 */
export function createAudio() {
  let ctx = null, master = null, alarmGain = null;
  let muted = localStorage.getItem('autopsy-muted') === '1';
  const VOL = 0.55;

  function noiseBuffer(sec, brown) {
    const n = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return buf;
  }

  function start() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    master.gain.linearRampToValueAtTime(muted ? 0 : VOL, ctx.currentTime + 2.5);   // 서서히 들려온다

    // 환기구
    const air = ctx.createBufferSource();
    air.buffer = noiseBuffer(4, true);
    air.loop = true;
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.value = 420;
    const airG = ctx.createGain();
    airG.gain.value = 0.22;
    air.connect(airLp).connect(airG).connect(master);
    air.start();

    // 형광등 웅웅거림
    for (const [f, g] of [[60, 0.018], [120, 0.012], [180, 0.004]]) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(master);
      o.start();
    }

    // 모니터 경보 — 1.4초마다 짧은 삐 소리
    alarmGain = ctx.createGain();
    alarmGain.gain.value = 0.028;
    alarmGain.connect(master);
    const beep = () => {
      if (!ctx) return;
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = 960;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(1, t + 0.01);
      g.gain.setValueAtTime(1, t + 0.16);
      g.gain.linearRampToValueAtTime(0, t + 0.19);
      o.connect(g).connect(alarmGain);
      o.start(t);
      o.stop(t + 0.2);
    };
    setInterval(beep, 1400);
  }

  let stepBuf = null;
  /** 한 걸음. strength: 0(걷기)~1(뛰기) */
  function step(strength = 0) {
    if (!ctx || muted) return;
    if (!stepBuf) stepBuf = noiseBuffer(0.12, false);
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = stepBuf;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900 + Math.random() * 500;
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    const peak = 0.16 + strength * 0.14;
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    src.connect(bp).connect(g).connect(master);
    src.start(t);
  }

  /** 개복 같은 단계 전환 때 울리는 낮고 둔한 금속음 */
  function thud() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + 1);
  }

  /** 서류 넘기는 소리 */
  function paper() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(0.25, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.07, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    src.connect(hp).connect(g).connect(master);
    src.start(t);
  }

  /** 사망 이후 — 경보음을 끈다(모니터가 할 일이 끝났다). */
  function silenceAlarm() {
    if (alarmGain && ctx) alarmGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 1.5);
  }

  function toggleMute() {
    muted = !muted;
    localStorage.setItem('autopsy-muted', muted ? '1' : '0');
    if (ctx) master.gain.linearRampToValueAtTime(muted ? 0 : VOL, ctx.currentTime + 0.3);
    return muted;
  }

  return { start, step, thud, paper, silenceAlarm, toggleMute, isMuted: () => muted };
}
