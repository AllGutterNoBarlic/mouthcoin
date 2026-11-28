// All sound is synthesised with WebAudio: no audio files to load.
const Sfx = (() => {
  'use strict';
  let ac = null, out = null, nbuf = null;
  let mode = 0; // 0 everything, 1 sfx only, 2 silent
  let nextT = 0;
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
    mgain = ac.createGain(); // music sits well under the sound effects
    mgain.gain.value = 0.55;
    mgain.connect(out);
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

  // ---- music: written as it plays, so it never loops the same way twice.
  // Every 8 bars a new section is generated: a chord progression, a 2-bar motif and
  // an answer phrase (stored relative to the chord, so they follow the harmony),
  // a drum pattern, and a kind: A (motif), B (answer, an octave up) or a breakdown.
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const STYLES = [
    // 0: bouncy major, oom-pah bass (the Giant Coin, the 2D game, menus)
    { tempo: 124, root: 48, scale: [0, 2, 4, 5, 7, 9, 11], progs: [[0, 5, 3, 4], [0, 3, 4, 4], [5, 3, 0, 4], [0, 4, 5, 3], [3, 4, 2, 5]], bass: 0, lead: 'square', leadVol: 0.022, swing: 0 },
    // 1: lounge, walking bass, swung (the Lazy Susan)
    { tempo: 100, root: 45, scale: [0, 2, 3, 5, 7, 9, 10], progs: [[0, 3, 0, 4], [0, 5, 3, 4], [3, 4, 0, 0], [1, 4, 0, 0]], bass: 1, lead: 'triangle', leadVol: 0.06, swing: 0.24 },
    // 2: bubbly minor, pulsing bass and arpeggios (the Drain)
    { tempo: 114, root: 50, scale: [0, 2, 3, 5, 7, 8, 10], progs: [[0, 5, 6, 4], [0, 3, 4, 0], [5, 6, 0, 0], [0, 6, 5, 4]], bass: 2, lead: 'sine', leadVol: 0.07, swing: 0.08 },
    // 3: disco (Disco Fever): four on the floor, octave bass
    { tempo: 122, root: 45, scale: [0, 2, 3, 5, 7, 8, 10], progs: [[0, 5, 3, 4], [0, 3, 5, 4], [0, 0, 5, 5]], bass: 3, lead: 'square', leadVol: 0.024, swing: 0,
      dr: { k: '1000100010001000', s: '0000100000001000', h: '0010001000100010' } },
  ];
  const RHYTHMS = ['1000101000101000', '1010001010100000', '1001001010010000', '1000100010101010', '1110001000100010', '1000000010100100', '0010101000101010', '1000101010001000'];
  const DRUMS = [
    { k: '1000000010000000', s: '0000100000001000', h: '1010101010101010' },
    { k: '1000001010000000', s: '0000100000001001', h: '0010001000100010' },
    { k: '1001000010010000', s: '0000100000001000', h: '1011101010111010' },
  ];
  const SPARSE = { k: '1000000000000000', s: '0000000000001000', h: '1000100010001000' };
  let style = STYLES[0], intensity = 1, bar = 0, sub = 0, sec = null, mgain = null, sinceBreak = 0;

  function degMidi(deg) {
    const n = style.scale.length, o = Math.floor(deg / n);
    return style.root + 12 * o + style.scale[((deg % n) + n) % n];
  }
  // A 2-bar phrase: 32 sixteenth-note slots, each null or a degree relative to the chord root.
  function phrase() {
    const r1 = RHYTHMS[(Math.random() * RHYTHMS.length) | 0];
    const r2 = Math.random() < 0.5 ? r1 : RHYTHMS[(Math.random() * RHYTHMS.length) | 0];
    const out = [];
    let rel = [0, 2, 4][(Math.random() * 3) | 0] + 7;
    for (let i = 0; i < 32; i++) {
      if ((i < 16 ? r1 : r2)[i % 16] !== '1' || i >= 30) { out.push(null); continue; }
      rel += [-2, -1, -1, 0, 1, 1, 2][(Math.random() * 7) | 0];
      if (i % 8 === 0) { // land on a chord tone on strong beats
        const tones = [0, 2, 4, 7, 9, 11, 14];
        let best = rel, bd = 99;
        for (const t of tones) if (Math.abs(t - rel) < bd) { bd = Math.abs(t - rel); best = t; }
        rel = best;
      }
      rel = Math.max(2, Math.min(14, rel));
      out.push(rel);
    }
    return out;
  }
  function newSection() {
    sinceBreak++;
    const kind = bar === 0 ? 'A' : sinceBreak >= 3 && Math.random() < 0.5 ? 'break' : Math.random() < 0.5 ? 'A' : 'B';
    if (kind === 'break') sinceBreak = 0;
    sec = {
      kind, prog: style.progs[(Math.random() * style.progs.length) | 0], motif: phrase(), answer: phrase(),
      drums: kind === 'break' ? SPARSE : DRUMS[(Math.random() * DRUMS.length) | 0], fill: Math.random() < 0.75,
    };
  }

  function note(f, t, dur, type, vol) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(mgain);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function hiss(t, dur, vol, freq) {
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = nbuf;
    f.type = freq > 5000 ? 'highpass' : 'bandpass'; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f); f.connect(g); g.connect(mgain);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }
  function kick(t) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    g.gain.setValueAtTime(0.32, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g); g.connect(mgain); o.start(t); o.stop(t + 0.25);
  }

  function playStep16(t, sd) {
    if (bar % 8 === 0 && sub === 0) newSection();
    const st = style, b = bar % 8, i = sub, chord = sec.prog[b >> 1];
    // Drums, with a fill into the next section
    const D = st.dr && sec.kind !== 'break' ? st.dr : sec.drums, fill = sec.fill && b === 7 && i >= 12;
    if (D.k[i] === '1' && !fill) kick(t);
    if (D.s[i] === '1' || fill) hiss(t, 0.1, fill ? 0.05 + (i - 12) * 0.025 : 0.09, 1800);
    if (D.h[i] === '1') hiss(t, 0.035, 0.025, 7000);
    // Bass
    const root = degMidi(chord) - 12;
    if (st.bass === 0) {
      if (i === 0) note(mtof(root), t, 0.22, 'triangle', 0.16);
      else if (i === 8) note(mtof(degMidi(chord + 4) - 12), t, 0.2, 'triangle', 0.14);
      if (i === 4 || i === 12) { note(mtof(degMidi(chord + 2)), t, 0.07, 'square', 0.012); note(mtof(degMidi(chord + 4)), t, 0.07, 'square', 0.012); }
    } else if (st.bass === 1) {
      if (i % 4 === 0) note(mtof(degMidi(chord + [0, 2, 4, 5][i >> 2]) - 12), t, sd * 3.6, 'triangle', 0.15);
      if (i === 0) for (const c of [0, 2, 4, 6]) note(mtof(degMidi(chord + c)), t, sd * 14, 'sine', 0.012);
    } else if (st.bass === 3) {
      if (i % 2 === 0) note(mtof(root + (i % 4 === 2 ? 12 : 0)), t, sd * 1.3, 'square', 0.05);
      if (i === 2 || i === 10) for (const c of [0, 2, 4]) note(mtof(degMidi(chord + c) + 12), t, sd * 1.2, 'sawtooth', 0.01);
    } else {
      if (i % 2 === 0) note(mtof(root), t, sd * 1.4, 'triangle', i % 4 === 0 ? 0.15 : 0.08);
      if (sec.kind !== 'break' && i % 2 === 1) note(mtof(degMidi(chord + [0, 2, 4, 7][(i >> 1) % 4]) + 12), t, sd * 1.2, 'sine', 0.02);
    }
    // Lead: motif in bars 0-1 and 4-5, the answer in 2-3, the motif again to finish
    if (sec.kind !== 'break') {
      const ph = sec.kind === 'B' ? (b < 4 ? sec.answer : sec.motif) : (b === 2 || b === 3 ? sec.answer : sec.motif);
      const rel = ph[(b % 2) * 16 + i];
      if (rel != null) {
        const m = degMidi(chord + rel) + (sec.kind === 'B' ? 12 : 0);
        note(mtof(m), t, sd * (st.bass === 1 ? 2.2 : 1.6), st.lead, st.leadVol);
      }
    }
  }

  function sched() {
    if (!ac || ac.state !== 'running') return;
    if (nextT < ac.currentTime) nextT = ac.currentTime + 0.05;
    while (nextT < ac.currentTime + 0.15) {
      const sd = 15 / (style.tempo * intensity);
      if (mode === 0) playStep16(nextT + (sub % 2 ? style.swing * sd : 0), sd);
      nextT += sd;
      if (++sub === 16) { sub = 0; bar++; }
    }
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
    // 150 is normal; higher speeds the music up (final minute / frenzy).
    setTempo: (t) => { intensity = t / 150; },
    // Each level has its own style. Changing style starts a fresh section.
    setStyle: (i) => { const ns = STYLES[i % STYLES.length]; if (ns !== style) { style = ns; bar = 0; sub = 0; } },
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
    charge(k) { tone(220 + k * 500, 0.06, 'square', 0.03 + k * 0.03); },
    haymaker() { noise(0.2, 0.3, 900); tone(140, 0.3, 'sawtooth', 0.12, 60); },
    chomp() { noise(0.05, 0.25, 3000); tone(500, 0.05, 'square', 0.08, 200); },
    parry() { tone(1800, 0.25, 'triangle', 0.18, 1400); tone(2700, 0.2, 'sine', 0.1); noise(0.06, 0.3, 4000); },
    yeet() { tone(300, 0.35, 'sawtooth', 0.1, 900); noise(0.3, 0.15, 1500); },
    cash() { tone(1568, 0.08, 'square', 0.08); tone(2093, 0.3, 'square', 0.08, null, 0.08); noise(0.1, 0.1, 5000, 0.08); },
    boom(v) { v = v || 1; noise(0.25, 0.35 * v, 200); tone(90, 0.3, 'sine', 0.25 * v, 40); },
    raspberry() { tone(110 + Math.random() * 40, 0.35, 'sawtooth', 0.09, 90); noise(0.3, 0.08, 400); },
    muted: () => mode === 2,
    scream() { tone(900, 1.1, 'sawtooth', 0.07, 260); tone(1150, 1.1, 'square', 0.03, 330); },
    nom() { tone(180, 0.07, 'square', 0.06, 120); noise(0.05, 0.08, 900, 0.03); },
    ooh() { const o = ac && ac.createOscillator(); if (!o) return; noise(0.9, 0.06, 500); tone(240, 0.9, 'sawtooth', 0.025, 330); tone(300, 0.9, 'sawtooth', 0.02, 410); },
    squawk() { tone(1300, 0.12, 'sawtooth', 0.08, 700); tone(1100, 0.15, 'sawtooth', 0.06, 600, 0.13); },
    star() { [784, 988, 1175, 1568, 1976].forEach((f, i) => tone(f, 0.18, 'square', 0.07, null, i * 0.08)); },
  };
})();
