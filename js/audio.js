// All sound is synthesised with WebAudio: no audio files to load.
const Sfx = (() => {
  'use strict';
  let ac = null, out = null, nbuf = null;
  let mode = 0; // 0 everything, 1 sfx only, 2 silent
  let tempo = 150, step = 0, nextT = 0;
  try { mode = Number(localStorage.getItem('mc_sound')) || 0; } catch (e) { /* storage blocked */ }

  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    out = ac.createGain();
    out.gain.value = mode === 2 ? 0 : 0.6;
    const comp = ac.createDynamicsCompressor();
    out.connect(comp); comp.connect(ac.destination);
    nbuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = nbuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    setInterval(sched, 40);
  }

  function tone(f, dur, type, vol, f2, delay) {
    if (!ac) return;
    const t = ac.currentTime + (delay || 0);
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noise(dur, vol, freq, delay) {
    if (!ac) return;
    const t = ac.currentTime + (delay || 0);
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = nbuf;
    f.type = 'bandpass'; f.frequency.value = freq || 1000;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(out);
    s.start(t, Math.random() * 0.5, dur + 0.05);
  }

  // ---- music: a dumb little oom-pah loop that speeds up in the final minute
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const ROOTS = [45, 41, 48, 43];
  const THIRD = [3, 4, 4, 4];
  const MEL = [
    [12, null, 15, null, 19, null, 15, 12],
    [12, null, 16, null, 19, null, 21, 19],
    [12, 16, 19, null, 24, null, 19, 16],
    [19, null, 16, null, 12, null, 16, 19],
  ];
  function sched() {
    if (!ac || ac.state !== 'running') return;
    if (nextT < ac.currentTime) nextT = ac.currentTime + 0.05;
    while (nextT < ac.currentTime + 0.15) {
      if (mode === 0) playStep(step, nextT - ac.currentTime);
      nextT += 30 / tempo;
      step = (step + 1) % 32;
    }
  }
  function playStep(s, d) {
    const bar = s >> 3, i = s & 7, root = ROOTS[bar];
    if (i % 2 === 0) tone(mtof(root + (i % 4 === 0 ? 0 : 7)), 0.16, 'triangle', 0.13, null, d);
    else {
      tone(mtof(root + 12 + THIRD[bar]), 0.06, 'square', 0.014, null, d);
      tone(mtof(root + 19), 0.06, 'square', 0.014, null, d);
      noise(0.03, 0.02, 6000, d);
    }
    const m = MEL[bar][i];
    if (m != null) tone(mtof(root + 12 + m), 0.12, 'square', 0.022, null, d);
  }

  const LABELS = ['SOUND: ALL', 'SOUND: NO MUSIC', 'SOUND: OFF'];
  function cycle() {
    mode = (mode + 1) % 3;
    try { localStorage.setItem('mc_sound', String(mode)); } catch (e) { /* storage blocked */ }
    if (out) out.gain.value = mode === 2 ? 0 : 0.6;
    return LABELS[mode];
  }

  return {
    init, cycle,
    label: () => LABELS[mode],
    setTempo: (t) => { tempo = t; },
    coin(combo, big) {
      const f = 880 * Math.pow(2, Math.min(combo, 14) / 12);
      tone(f, 0.06, 'square', 0.06);
      tone(f * 1.5, 0.09, 'square', 0.06, null, 0.05);
      if (big) { tone(f * 2, 0.12, 'square', 0.05, null, 0.1); tone(f * 3, 0.16, 'triangle', 0.08, null, 0.15); }
    },
    jump() { tone(280, 0.12, 'square', 0.05, 560); },
    djump() { tone(420, 0.12, 'square', 0.05, 900); },
    whoosh(v) { noise(0.09, 0.14 * (v || 1), 1800); },
    hit(v) { v = v || 1; noise(0.14, 0.4 * v, 500); tone(170, 0.18, 'square', 0.18 * v, 50); },
    bonk(v) { v = v || 1; tone(900, 0.3, 'triangle', 0.25 * v, 700); tone(1370, 0.25, 'sine', 0.12 * v); noise(0.08, 0.25 * v, 300); },
    thud(v) { v = v || 1; noise(0.18, 0.25 * v, 150); tone(90, 0.2, 'sine', 0.3 * v, 40); },
    oink(v) { v = v || 1; tone(480, 0.08, 'sawtooth', 0.08 * v, 820); tone(720, 0.16, 'sawtooth', 0.08 * v, 340, 0.08); },
    dep() { tone(1100 + Math.random() * 500, 0.04, 'square', 0.04); },
    event() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, 'square', 0.09, null, i * 0.09)); },
    alarm() { tone(880, 0.12, 'sawtooth', 0.1, 440); tone(880, 0.12, 'sawtooth', 0.1, 440, 0.16); },
    tick() { tone(1000, 0.05, 'square', 0.09); },
    end() { [784, 659, 523, 392].forEach((f, i) => tone(f, 0.2, 'square', 0.1, null, i * 0.14)); tone(196, 0.6, 'triangle', 0.2, null, 0.56); },
    // Used by the 3D game
    spit(v) { v = v || 1; noise(0.07, 0.3 * v, 2500); tone(900, 0.08, 'square', 0.06 * v, 300); },
    splat(v) { v = v || 1; noise(0.12, 0.35 * v, 700); tone(260, 0.12, 'sine', 0.2 * v, 120); },
    slurp() { tone(220 + Math.random() * 80, 0.12, 'sawtooth', 0.035, 520); noise(0.1, 0.04, 1200); },
    honk() { tone(330, 0.18, 'sawtooth', 0.12, 300); tone(415, 0.18, 'sawtooth', 0.08, 390); },
    siren() { for (let i = 0; i < 3; i++) { tone(700, 0.18, 'square', 0.08, 1100, i * 0.36); tone(1100, 0.18, 'square', 0.08, 700, i * 0.36 + 0.18); } },
    flush() { noise(1.2, 0.18, 400); noise(0.9, 0.12, 900, 0.2); tone(120, 1, 'sine', 0.15, 60); },
    box() { [523, 784, 1047, 1568].forEach((f, i) => tone(f, 0.1, 'triangle', 0.1, null, i * 0.05)); },
    count(go) { tone(go ? 1047 : 523, go ? 0.4 : 0.16, 'square', 0.1); if (go) tone(1568, 0.4, 'triangle', 0.08, null, 0.05); },
    fall() { tone(1500, 1.1, 'sine', 0.12, 120); tone(1520, 1.1, 'triangle', 0.05, 125); },
    star() { [784, 988, 1175, 1568, 1976].forEach((f, i) => tone(f, 0.18, 'square', 0.07, null, i * 0.08)); },
  };
})();
