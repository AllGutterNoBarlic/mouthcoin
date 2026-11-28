// MouthCoin client: networking, prediction, pixel rendering, HUD and menus.
(() => {
  'use strict';
  const S = Shared, W = S.W, H = S.H, GY = S.GROUND_Y, DT = S.DT;
  const TICK_MS = 1000 / 60, INTERP = 100;
  const $ = (id) => document.getElementById(id);
  const cv = $('game'), ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const R = Math.round;
  const fr = (x, y, w, h) => ctx.fillRect(x, y, w, h);
  const SH = '#1a1030';

  // ---------------------------------------------------------------- colours
  const hx = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const lerpC = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const css = (a) => 'rgb(' + (a[0] | 0) + ',' + (a[1] | 0) + ',' + (a[2] | 0) + ')';
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const COLORS = ['#ff4d5a', '#ff9a33', '#ffe14d', '#6ddc4b', '#3fd6c8', '#4d9bff', '#b36bff', '#ff7fd0'];
  const DARKS = COLORS.map((c) => css(lerpC(hx(c), [20, 10, 40], 0.42)));
  const LIGHTS = COLORS.map((c) => css(lerpC(hx(c), [255, 255, 255], 0.5)));
  const PIGS = COLORS.map((c) => css(lerpC(hx(c), [255, 214, 224], 0.5)));
  const PIGD = COLORS.map((c) => css(lerpC(lerpC(hx(c), [255, 214, 224], 0.5), [60, 30, 70], 0.4)));
  const PIGL = COLORS.map((c) => css(lerpC(hx(c), [255, 240, 244], 0.78)));
  const WORDS = ['POW!', 'BONK!', 'OOF!', 'YOINK!', 'SLAP!', 'BRUH', 'WHAM!', 'RUDE!', 'GET REKT', 'MINE!', 'THWACK!', 'EAT IT!'];
  const EVN = {
    1: ['MONEY MONSOON', "IT'S RAINING CASH"], 2: ['MOON GRAVITY', 'WHEEEEEEEE'],
    3: ['MEGA FISTS', 'ONE PUNCH TAKES IT ALL'], 4: ['ANVIL SEASON', 'LOOK UP'],
    5: ['GOLDEN PIG', 'PUNCH THE FLYING PIG'], 6: ['TAX DAY', ''], 7: ['FINAL MINUTE', 'DOUBLE MONEY'],
  };

  function mulberry(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------- state
  let inGame = false, mySlot = -1, roomCode = '', runLen = 600;
  let hostSlot = -1, roomPub = false, roomBots = true, recovering = false, busy = false, lastSnapAt = 0;
  const roster = new Map(); // slot -> {name, bot, wins}
  let me = null, pending = [], seq = 0, errX = 0, errY = 0, prevX = 0, prevY = 0;
  let snaps = [], latest = new Map(), tOffset = null;
  const items = new Map();
  let phase = 0, timeLeft = 600, evId = 0, evT = 0, fly = null, results = null, finalMin = false;
  let particles = [], texts = [], feed = [], banner = null;
  let shake = 0, flash = 0, now = 0, hintT = 0;
  let gain = 0, gainT = 0, combo = 0, depTick = 0, lastSec = -1, menuAcc = 0, menuId = -1;
  let pauseOpen = false;
  const pigHit = new Float32Array(8), chomp = new Float32Array(8);
  const anim = [];
  for (let i = 0; i < 8; i++) anim.push({ px: 0, mv: 0 });
  const labels = [];
  const nm = (slot) => (roster.has(slot) ? roster.get(slot).name : '???');

  // ---------------------------------------------------------------- fx helpers
  function puff(x, y, n, color, sp, up, life, g) {
    for (let i = 0; i < n; i++) {
      if (particles.length > 500) return;
      const a = Math.random() * 6.283, v = sp * (0.4 + Math.random() * 0.6);
      particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (up || 0),
        life: life * (0.6 + Math.random() * 0.4), c: color, g: g == null ? 300 : g, s: Math.random() < 0.3 ? 2 : 1,
      });
    }
  }
  function addText(str, x, y, color, scale, life) {
    texts.push({ str, x, y, c: color, s: scale || 1, life: life || 0.9 });
    if (texts.length > 40) texts.shift();
  }
  function setBanner(a, b, c, dur) { banner = { a, b, c, t: dur, max: dur }; }
  function pushFeed(str, c) { feed.push({ str, c, t: 5 }); if (feed.length > 5) feed.shift(); }

  // ---------------------------------------------------------------- background
  const PAL = [
    ['#2f8fff', '#55b0ff', '#84cdff', '#b6e3ff', '#e6f7ff'].map(hx),
    ['#35256b', '#8b3d8e', '#e2607c', '#ff9a5c', '#ffd27a'].map(hx),
    ['#060a22', '#0f1840', '#1c2a62', '#313e7c', '#4f5894'].map(hx),
  ];
  function bands(t) {
    let a = PAL[0], b = PAL[0], k = 0;
    if (t >= 0.8) { a = PAL[1]; b = PAL[2]; k = Math.min(1, (t - 0.8) / 0.2); }
    else if (t >= 0.45) { b = PAL[1]; k = (t - 0.45) / 0.35; }
    return a.map((c, i) => lerpC(c, b[i], k));
  }
  // The sky drifts from day to sunset to night over the course of a run.
  function skyT() { return inGame ? (phase === 0 ? clamp01(1 - timeLeft / runLen) : 1) : 0.66; }

  const bg = document.createElement('canvas');
  bg.width = W; bg.height = H;
  const bctx = bg.getContext('2d');
  let bgKey = -1;

  function renderBg(t) {
    const c = bctx, cols = bands(t), bh = Math.ceil(GY / 5), night = clamp01((t - 0.75) / 0.25);
    for (let i = 0; i < 5; i++) { c.fillStyle = css(cols[i]); c.fillRect(0, i * bh, W, bh + 1); }
    for (let i = 1; i < 5; i++) { // dithered band edges
      const y = i * bh;
      c.fillStyle = css(cols[i]);
      for (let x = 0; x < W; x += 8) c.fillRect(x, y - 6, 2, 2);
      for (let x = 0; x < W; x += 4) c.fillRect(x + 2, y - 4, 2, 2);
      c.fillRect(0, y - 2, W, 2);
      c.fillStyle = css(cols[i - 1]);
      for (let x = 0; x < W; x += 8) c.fillRect(x + 4, y - 2, 2, 2);
    }
    const rnd = mulberry(4242);
    if (night > 0) {
      c.globalAlpha = night; c.fillStyle = '#fff';
      for (let i = 0; i < 70; i++) { const s = rnd() < 0.15 ? 2 : 1; c.fillRect((rnd() * W) | 0, (rnd() * 200) | 0, s, s); }
      c.globalAlpha = 1;
    } else for (let i = 0; i < 140; i++) rnd();
    // the sun (also hungry)
    const sx = 500, sy = R(46 + t * 240), sr = 22;
    c.fillStyle = css(lerpC(hx('#fff27a'), hx('#ff6a3d'), clamp01(t * 1.2)));
    for (let dy = -sr; dy <= sr; dy++) { const hw = Math.floor(Math.sqrt(sr * sr - dy * dy)); c.fillRect(sx - hw, sy + dy, hw * 2, 1); }
    c.fillStyle = '#4a0d1a';
    c.fillRect(sx - 9, sy - 7, 4, 5); c.fillRect(sx + 5, sy - 7, 4, 5); c.fillRect(sx - 8, sy + 3, 16, 8);
    c.fillStyle = '#fff'; c.fillRect(sx - 7, sy + 3, 3, 2); c.fillRect(sx - 2, sy + 3, 3, 2); c.fillRect(sx + 3, sy + 3, 3, 2);
    // skyline
    const layer = (col, win, minH, maxH) => {
      for (let x = -8; x < W;) {
        const w = 18 + ((rnd() * 34) | 0), h = minH + ((rnd() * (maxH - minH)) | 0);
        c.fillStyle = col; c.fillRect(x, GY - h, w, h);
        if (rnd() < 0.3) c.fillRect(x + (w >> 1), GY - h - 8, 1, 8);
        c.fillStyle = win;
        for (let wy = GY - h + 5; wy < GY - 6; wy += 8) for (let wx = x + 3; wx < x + w - 3; wx += 6) if (rnd() < 0.45) c.fillRect(wx, wy, 2, 3);
        x += w + ((rnd() * 5) | 0);
      }
    };
    const far = lerpC(cols[4], cols[1], 0.45), near = lerpC(lerpC(cols[4], cols[0], 0.6), [10, 8, 40], 0.45);
    layer(css(far), css(lerpC(lerpC(far, [255, 255, 255], 0.2), [255, 217, 90], night)), 60, 150);
    layer(css(near), css(lerpC(lerpC(near, [255, 255, 255], 0.18), [255, 217, 90], night)), 20, 80);
  }

  // Ground and platforms never change: draw them once.
  const stat = document.createElement('canvas');
  stat.width = W; stat.height = H;
  (() => {
    const c = stat.getContext('2d'), rnd = mulberry(77);
    c.fillStyle = '#3b2a22'; c.fillRect(0, GY, W, H - GY);
    for (let i = 0; i < 170; i++) {
      c.fillStyle = rnd() < 0.5 ? '#33231c' : '#46332a';
      c.fillRect((rnd() * W) | 0, GY + 5 + ((rnd() * (H - GY - 6)) | 0), 2 + ((rnd() * 3) | 0), 1 + ((rnd() * 2) | 0));
    }
    c.fillStyle = '#6ddc4b'; c.fillRect(0, GY, W, 2);
    c.fillStyle = '#3fae4a'; c.fillRect(0, GY + 2, W, 2);
    for (let x = 1; x < W; x += 3 + ((rnd() * 6) | 0)) {
      c.fillStyle = '#6ddc4b'; c.fillRect(x, GY - 1 - ((rnd() * 2) | 0), 1, 2);
      c.fillStyle = '#3fae4a'; c.fillRect(x + 1, GY + 4, 2, 1);
    }
    for (const p of S.PLATFORMS) {
      c.fillStyle = '#6ddc4b'; c.fillRect(p.x, p.y, p.w, 2);
      c.fillStyle = '#b07a48'; c.fillRect(p.x, p.y + 2, p.w, 5);
      c.fillStyle = '#d19a66'; c.fillRect(p.x, p.y + 2, p.w, 1);
      c.fillStyle = '#7d4f2a'; c.fillRect(p.x, p.y + 7, p.w, 1);
      for (let x = p.x + 15; x < p.x + p.w - 2; x += 16) c.fillRect(x, p.y + 3, 1, 4);
      c.fillStyle = '#5c3a1f'; c.fillRect(p.x + 3, p.y + 8, 2, 3); c.fillRect(p.x + p.w - 5, p.y + 8, 2, 3);
      c.fillStyle = '#6ddc4b';
      for (let x = p.x + 2; x < p.x + p.w - 1; x += 4 + ((rnd() * 7) | 0)) c.fillRect(x, p.y - 1, 1, 1);
    }
  })();

  const CLOUDS = [];
  for (let i = 0; i < 7; i++) CLOUDS.push({ x: i * 108 + 20, y: 8 + ((i * 37) % 40), w: 38 + ((i * 13) % 30), sp: 3 + (i % 3) * 2 });
  function drawClouds(t) {
    const n = clamp01((t - 0.7) / 0.3);
    const top = css(lerpC([255, 255, 255], [120, 126, 170], n)), bot = css(lerpC([214, 234, 255], [84, 90, 140], n));
    for (const c of CLOUDS) {
      const x = R(((c.x + now * 0.001 * c.sp) % (W + 120)) - 60), y = c.y, w = c.w;
      ctx.fillStyle = top;
      fr(x, y, w, 7); fr(x + 5, y - 4, (w * 0.4) | 0, 4); fr(x + ((w * 0.42) | 0), y - 7, (w * 0.42) | 0, 7);
      ctx.fillStyle = bot; fr(x + 2, y + 6, w - 4, 2);
    }
  }

  // ---------------------------------------------------------------- sprites
  function drawHat(slot, x, hy) {
    switch (slot) {
      case 0: ctx.fillStyle = '#222'; fr(x - 5, hy - 1, 10, 1); fr(x - 3, hy - 6, 6, 5); ctx.fillStyle = '#ff4d5a'; fr(x - 3, hy - 3, 6, 1); break;
      case 1: ctx.fillStyle = '#ff7a1a'; fr(x - 4, hy - 1, 8, 1); fr(x - 2, hy - 3, 4, 2); fr(x - 1, hy - 6, 2, 3); ctx.fillStyle = '#fff'; fr(x - 2, hy - 3, 4, 1); break;
      case 2: ctx.fillStyle = '#4d9bff'; fr(x - 3, hy - 2, 6, 2); ctx.fillStyle = '#ddd'; fr(x, hy - 4, 1, 2); ctx.fillStyle = '#ff4d5a';
        if (((now / 70) | 0) % 2) fr(x - 3, hy - 5, 7, 1); else fr(x - 1, hy - 5, 3, 1); break;
      case 3: ctx.fillStyle = '#fff'; fr(x - 3, hy - 3, 6, 3); fr(x - 4, hy - 6, 8, 3); ctx.fillStyle = '#ccd'; fr(x - 3, hy - 1, 6, 1); break;
      case 4: ctx.fillStyle = '#999'; fr(x, hy - 5, 1, 5); ctx.fillStyle = ((now / 300) | 0) % 2 ? '#ff4d5a' : '#7a1020'; fr(x - 1, hy - 7, 3, 2); break;
      case 5: ctx.fillStyle = '#ff7fd0'; fr(x - 4, hy - 3, 3, 3); fr(x + 1, hy - 3, 3, 3); ctx.fillStyle = '#c0408f'; fr(x - 1, hy - 2, 2, 1); break;
      case 6: ctx.fillStyle = '#fff'; fr(x - 6, hy - 2, 2, 3); fr(x - 7, hy - 4, 1, 2); fr(x + 4, hy - 2, 2, 3); fr(x + 6, hy - 4, 1, 2); break;
      default: ctx.fillStyle = '#6ddc4b'; fr(x - 3, hy - 1, 6, 1); fr(x - 2, hy - 3, 1, 2); fr(x, hy - 5, 1, 4); fr(x + 2, hy - 3, 1, 2);
    }
  }
  function drawCrown(x, hy) {
    ctx.fillStyle = '#ffd23f'; fr(x - 4, hy - 2, 8, 2); fr(x - 4, hy - 4, 2, 2); fr(x - 1, hy - 5, 2, 3); fr(x + 2, hy - 4, 2, 2);
    ctx.fillStyle = '#ff4d5a'; fr(x - 1, hy - 2, 2, 1);
  }

  // A Mouth: mostly teeth, some legs. (x, y) is the centre of its feet.
  function drawPlayer(slot, fx, fy, face, fl, carried, crown, isMe, noLabel) {
    const x = R(fx), y = R(fy), a = anim[slot];
    if (!noLabel) { a.mv = Math.abs(fx - a.px) > 0.08 ? 6 : a.mv - 1; a.px = fx; }
    const grounded = fl & 1, stunned = fl & 2, punching = fl & 4, inv = fl & 8, dep = fl & 16;
    const weight = Math.min(1, carried / S.FAT_AT);
    let bw = 14 + R(weight * 4) * 2, bh = 12 + R(weight * 2);
    if (!grounded) { bw -= 2; bh += 2; }
    const bx = x - bw / 2, by = y - 3 - bh;
    if (!noLabel) labels.push({ x, y: by - 9, slot, carried, isMe });
    if (inv && !stunned && ((now / 50) | 0) % 2) return;
    const c = COLORS[slot], cd = DARKS[slot], cl = LIGHTS[slot];
    // legs
    ctx.fillStyle = cd;
    if (!grounded) { fr(x - 5, y - 3, 3, 2); fr(x + 2, y - 3, 3, 2); }
    else {
      const run = a.mv > 0 ? ((now / 70) | 0) % 2 : -1;
      fr(x - 5, y - 3, 3, run === 0 ? 2 : 3); fr(x + 2, y - 3, 3, run === 1 ? 2 : 3);
    }
    // body (dark outline keeps mouths readable against anything)
    ctx.fillStyle = SH; fr(bx + 1, by - 1, bw - 2, bh + 2); fr(bx - 1, by + 1, bw + 2, bh - 2); fr(bx, by, bw, bh);
    fr(x + face - 6, by - 3, 6, 4); fr(x + face, by - 3, 6, 4);
    ctx.fillStyle = c; fr(bx + 1, by, bw - 2, bh); fr(bx, by + 1, bw, bh - 2);
    ctx.fillStyle = cd; fr(bx + 1, by + bh - 2, bw - 2, 2);
    ctx.fillStyle = cl; fr(bx + 2, by + 1, bw - 5, 1);
    // the mouth
    let mo = 3;
    if (stunned) mo = 7;
    else if (dep) mo = 5 + (((now / 80) | 0) % 2) * 2;
    else if (chomp[slot] > 0) mo = ((now / 60) | 0) % 2 ? 6 : 2;
    else if (!grounded) mo = 5;
    const mw = bw - 4, mx = bx + 2, my = by + bh - 3 - mo;
    ctx.fillStyle = '#4a0d1a'; fr(mx, my, mw, mo);
    if (mo >= 5) { ctx.fillStyle = '#ff6b8a'; fr(mx + 2, my + mo - 2, mw - 4, 2); }
    ctx.fillStyle = '#fff';
    const th = mo >= 5 ? 2 : 1;
    for (let tx = mx + 1, i = 0; tx < mx + mw - 2; tx += 3, i++) {
      if (i === slot % 3) { ctx.fillStyle = '#ffd23f'; fr(tx, my, 2, th); ctx.fillStyle = '#fff'; } // gold tooth
      else fr(tx, my, 2, th);
    }
    // googly eyes
    const ex = x + face;
    ctx.fillStyle = '#fff'; fr(ex - 5, by - 2, 4, 4); fr(ex + 1, by - 2, 4, 4);
    ctx.fillStyle = '#111';
    if (stunned) {
      const an = now / 60, px = R(Math.cos(an)), py = R(Math.sin(an));
      fr(ex - 4 + px, by - 1 + py, 2, 2); fr(ex + 2 - px, by - 1 - py, 2, 2);
    } else {
      const po = face > 0 ? 2 : 0;
      fr(ex - 5 + po, by - 1, 2, 2); fr(ex + 1 + po, by - 1, 2, 2);
    }
    if (crown) drawCrown(x, by - 2); else drawHat(slot, x, by - 2);
    // fist
    if (punching) {
      ctx.fillStyle = c; fr(face > 0 ? bx + bw : bx - 8, by + 5, 8, 3);
      ctx.fillStyle = cl; fr(face > 0 ? bx + bw + 6 : bx - 12, by + 3, 6, 6);
      ctx.fillStyle = cd; fr(face > 0 ? bx + bw + 6 : bx - 12, by + 8, 6, 1);
      ctx.fillStyle = '#fff'; fr(face > 0 ? bx + bw + 13 : bx - 15, by + 2, 2, 1); fr(face > 0 ? bx + bw + 14 : bx - 16, by + 6, 2, 1);
    }
    if (stunned) {
      ctx.fillStyle = '#ffe14d';
      for (let i = 0; i < 3; i++) { const an = now / 130 + i * 2.094; fr(x + R(Math.cos(an) * 8), by - 9 + R(Math.sin(an) * 2), 2, 2); }
    }
  }

  function drawLabels() {
    for (const l of labels) {
      let y = l.y - 6;
      if (l.carried > 0) { Font.draw(ctx, '$' + l.carried, l.x, y, '#ffe14d', 1, 1, SH); y -= 7; }
      Font.draw(ctx, nm(l.slot), l.x, y, l.isMe ? '#fff' : LIGHTS[l.slot], 1, 1, SH);
      if (l.isMe) {
        const yy = y - 7 - (((now / 220) | 0) % 2);
        ctx.fillStyle = SH; fr(l.x - 4, yy - 1, 9, 2); fr(l.x - 3, yy + 1, 7, 1); fr(l.x - 2, yy + 2, 5, 1); fr(l.x - 1, yy + 3, 3, 1);
        ctx.fillStyle = '#fff'; fr(l.x - 3, yy, 7, 1); fr(l.x - 2, yy + 1, 5, 1); fr(l.x - 1, yy + 2, 3, 1); fr(l.x, yy + 3, 1, 1);
        if (gain > 0) {
          const s = gain >= 50 ? 2 : 1;
          Font.draw(ctx, '+$' + gain, l.x, yy - 4 - s * 5, '#8dff7a', s, 1, SH);
        }
      }
    }
    labels.length = 0;
  }

  function drawPig(slot, leader) {
    const owned = !inGame || roster.has(slot);
    const px = S.pigX(slot);
    if (!owned) { // empty lot
      ctx.fillStyle = '#7d4f2a'; fr(px - 1, GY - 12, 2, 12);
      ctx.fillStyle = '#d19a66'; fr(px - 13, GY - 20, 26, 9);
      Font.draw(ctx, 'VACANT', px, GY - 18, '#5c3a1f', 1, 1);
      return;
    }
    const bank = inGame && latest.has(slot) ? latest.get(slot).bank : 0;
    const grow = Math.min(1, bank / 3000), sq = pigHit[slot];
    const w = 18 + R(grow * 5) * 2 + R(sq * 3) * 2, h = 11 + R(grow * 7) - R(sq * 4);
    const dir = px < W / 2 ? 1 : -1;
    const x0 = px - w / 2, y0 = GY - 2 - h, mid = y0 + (h >> 1);
    const c = PIGS[slot], cd = PIGD[slot], cl = PIGL[slot]; // pastel, so the owner stands out in front of it
    ctx.fillStyle = cd;
    fr(x0 + 2, GY - 3, 3, 3); fr(x0 + w - 5, GY - 3, 3, 3);
    fr(dir > 0 ? x0 + w - 8 : x0 + 5, y0 - 2, 3, 3);                           // ear
    fr(dir > 0 ? x0 - 2 : x0 + w, y0 + 4, 2, 1); fr(dir > 0 ? x0 - 2 : x0 + w + 1, y0 + 3, 1, 1); // tail
    ctx.fillStyle = c;
    fr(x0 + 2, y0, w - 4, h); fr(x0, y0 + 2, w, h - 4); fr(x0 + 1, y0 + 1, w - 2, h - 2);
    ctx.fillStyle = cd; fr(x0 + 2, y0 + h - 2, w - 4, 2);
    ctx.fillStyle = cl; fr(x0 + 3, y0 + 1, w - 9, 1);
    const sx = dir > 0 ? x0 + w - 1 : x0 - 3;
    fr(sx, mid - 2, 4, 5);                                                      // snout
    ctx.fillStyle = cd; fr(sx + 1, mid - 1, 1, 1); fr(sx + 1, mid + 1, 1, 1);
    ctx.fillStyle = '#1a1030'; fr(px - 3, y0, 6, 1);                            // coin slot
    ctx.fillStyle = '#111'; fr(dir > 0 ? x0 + w - 6 : x0 + 4, y0 + 3, 2, 2);
    if (sq > 0.3) { ctx.fillStyle = '#fff'; fr(dir > 0 ? x0 + w - 6 : x0 + 4, y0 + 3, 2, 1); }
    if (!inGame) return;
    if (leader === slot) drawCrown(px, y0 - 1);
    const mine = slot === mySlot;
    Font.draw(ctx, nm(slot), px, GY + 7, mine ? '#fff' : cl, 1, 1, SH);
    Font.draw(ctx, '$' + bank, px, GY + 15, '#ffd23f', 2, 1, SH);
    if (mine && me && phase === 0 && me.carried >= 40 && Math.abs(me.x - px) > 18) {
      const b = ((now / 200) | 0) % 2;
      Font.draw(ctx, 'BANK IT!', px, y0 - 18 - b, '#fff', 1, 1, SH);
      ctx.fillStyle = '#fff'; fr(px - 2, y0 - 11 - b, 5, 1); fr(px - 1, y0 - 10 - b, 3, 1); fr(px, y0 - 9 - b, 1, 1);
    }
  }

  function drawItem(it) {
    if (it.hid > now) return;
    if (it.rest && it.restT > S.REST_LIFE - 2 && ((now / 80) | 0) % 2) return;
    const x = R(it.x), y = R(it.y);
    switch (it.t) {
      case 0: {
        const ph = ((now / 90 + it.id * 1.7) | 0) % 4, w = ph === 0 ? 6 : ph === 2 ? 2 : 4;
        ctx.fillStyle = '#c98a00';
        if (w > 2) { fr(x - w / 2, y - 5, w, 4); fr(x - w / 2 + 1, y - 6, w - 2, 6); } else fr(x - 1, y - 6, 2, 6);
        ctx.fillStyle = '#ffd23f';
        if (w > 2) { fr(x - w / 2, y - 5, w - 1, 3); fr(x - w / 2 + 1, y - 6, w - 2, 5); } else fr(x - 1, y - 6, 1, 5);
        ctx.fillStyle = '#fff6b0'; fr(x - w / 2 + 1, y - 5, 1, 2);
        break;
      }
      case 1: {
        const ph = it.rest ? -1 : ((now / 130 + it.id) | 0) % 2;
        const ly = y - 6 + (ph === 0 ? 1 : 0), ry = y - 6 + (ph === 1 ? 1 : 0);
        ctx.fillStyle = '#2e8b3d'; fr(x - 5, ly, 5, 6); fr(x, ry, 5, 6);
        ctx.fillStyle = '#8bea7e'; fr(x - 4, ly + 1, 4, 4); fr(x, ry + 1, 4, 4);
        ctx.fillStyle = '#2e8b3d'; fr(x - 1, y - 4, 2, 2);
        break;
      }
      case 2:
        ctx.fillStyle = '#c98a00'; fr(x - 6, y - 3, 12, 3);
        ctx.fillStyle = '#ffd23f'; fr(x - 5, y - 6, 10, 4);
        ctx.fillStyle = '#fff6b0'; fr(x - 4, y - 6, 8, 1);
        break;
      case 3:
        ctx.fillStyle = '#59e0ff'; fr(x - 2, y - 8, 4, 1); fr(x - 4, y - 7, 8, 2); fr(x - 3, y - 5, 6, 1); fr(x - 2, y - 4, 4, 1); fr(x - 1, y - 3, 2, 2);
        ctx.fillStyle = '#2aa8d8'; fr(x + 1, y - 6, 3, 1); fr(x, y - 4, 2, 1);
        ctx.fillStyle = '#fff'; fr(x - 3, y - 7, 2, 1);
        if (((now / 150 + it.id) | 0) % 5 === 0) { fr(x + 4, y - 10, 1, 3); fr(x + 3, y - 9, 3, 1); }
        break;
      default:
        if (it.y < 12) { // incoming!
          if (((now / 90) | 0) % 2) { Font.draw(ctx, '!', x, 3, '#ff4d5a', 2, 1, SH); }
          ctx.fillStyle = 'rgba(255,77,90,0.18)'; fr(x - 7, 0, 14, GY);
          if (it.y < -12) return;
        }
        ctx.fillStyle = '#3a3f4b'; fr(x - 8, y - 12, 16, 5); fr(x - 11, y - 11, 3, 2); fr(x - 3, y - 7, 6, 3); fr(x - 6, y - 4, 12, 4);
        ctx.fillStyle = '#7c8496'; fr(x - 7, y - 12, 14, 1);
        ctx.fillStyle = '#23262e'; fr(x - 6, y - 1, 12, 1);
    }
  }

  function drawFly() {
    const x = R(fly.x), y = R(fly.y), d = fly.dir, flap = ((now / 90) | 0) % 2;
    ctx.fillStyle = '#fff';
    if (flap) fr(x - 4, y - 13, 8, 7); else fr(x - 4, y - 9, 8, 3);
    ctx.fillStyle = '#ffd23f'; fr(x - 9, y - 6, 18, 12); fr(x - 10, y - 4, 20, 8);
    ctx.fillStyle = '#c98a00'; fr(x - 8, y + 4, 16, 2); fr(x - 6, y + 6, 2, 2); fr(x + 4, y + 6, 2, 2); fr(d > 0 ? x + 3 : x - 6, y - 8, 3, 3);
    ctx.fillStyle = '#fff6b0'; fr(d > 0 ? x + 9 : x - 12, y - 2, 3, 5); fr(x - 6, y - 5, 9, 1);
    ctx.fillStyle = '#111'; fr(d > 0 ? x + 5 : x - 7, y - 3, 2, 2);
    if (Math.random() < 0.25) puff(x - d * 10, y, 1, '#fff6b0', 20, 0, 0.5, 40);
  }

  // ---------------------------------------------------------------- HUD
  function leaderSlot() {
    let best = -1, bb = 0;
    for (const [slot, p] of latest) if (p.bank > bb) { bb = p.bank; best = slot; }
    return best;
  }

  function drawHud() {
    const tl = Math.max(0, Math.ceil(timeLeft));
    if (phase === 0) {
      const str = ((tl / 60) | 0) + ':' + String(tl % 60).padStart(2, '0');
      Font.draw(ctx, str, W / 2, 5, tl <= 30 && ((now / 250) | 0) % 2 ? '#ff4d5a' : '#fff', 3, 1, SH);
      if (evId && EVN[evId]) {
        Font.draw(ctx, EVN[evId][0], W / 2, 25, '#ffe14d', 1, 1, SH);
        ctx.fillStyle = SH; fr(W / 2 - 31, 32, 62, 4);
        ctx.fillStyle = '#ffe14d'; fr(W / 2 - 30, 33, R(60 * clamp01(evT / 15)), 2);
      } else if (finalMin) Font.draw(ctx, 'FINAL MINUTE: DOUBLE MONEY', W / 2, 25, '#ff7fd0', 1, 1, SH);
    }
    const mine = latest.get(mySlot);
    Font.draw(ctx, 'BELLY', 6, 5, '#fff', 1, 0, SH);
    Font.draw(ctx, '$' + (me ? me.carried : 0), 6, 12, '#ffe14d', 2, 0, SH);
    Font.draw(ctx, 'PIG', 6, 27, '#fff', 1, 0, SH);
    Font.draw(ctx, '$' + (mine ? mine.bank : 0), 6, 34, COLORS[mySlot] || '#fff', 2, 0, SH);
    // scoreboard
    const rows = [...latest].filter((e) => roster.has(e[0])).sort((a, b) => b[1].bank - a[1].bank);
    rows.forEach((e, i) => {
      const y = 5 + i * 8, r = roster.get(e[0]);
      const label = (r.wins ? '*'.repeat(Math.min(r.wins, 3)) + ' ' : '') + r.name;
      Font.draw(ctx, '$' + e[1].bank, W - 5, y, '#ffe14d', 1, 2, SH);
      Font.draw(ctx, label, W - 36, y, e[0] === mySlot ? '#fff' : COLORS[e[0]], 1, 2, SH);
      ctx.fillStyle = SH; fr(W - 36 - Font.width(label) - 8, y, 5, 5);
      ctx.fillStyle = COLORS[e[0]]; fr(W - 36 - Font.width(label) - 7, y + 1, 3, 3);
    });
    feed.forEach((f, i) => {
      ctx.globalAlpha = clamp01(f.t);
      Font.draw(ctx, f.str, 6, 52 + i * 7, f.c, 1, 0, SH);
    });
    ctx.globalAlpha = 1;
    if (banner) {
      const sc = banner.max - banner.t < 0.12 ? 4 : 3;
      ctx.globalAlpha = clamp01(banner.t * 3);
      Font.draw(ctx, banner.a, W / 2, 56, banner.c, sc, 1, SH);
      if (banner.b) Font.draw(ctx, banner.b, W / 2, 56 + sc * 5 + 5, '#fff', 1, 1, SH);
      ctx.globalAlpha = 1;
    }
    if (hintT > 0 && phase === 0 && !banner) {
      ctx.globalAlpha = clamp01(hintT);
      Font.draw(ctx, 'EAT THE MONEY. STAND ON YOUR PIG TO BANK IT.', W / 2, 60, '#fff', 1, 1, SH);
      Font.draw(ctx, 'A/D MOVE - W JUMP - J PUNCH - S DROP DOWN', W / 2, 69, '#ffe14d', 1, 1, SH);
      ctx.globalAlpha = 1;
    }
  }

  function drawResults() {
    ctx.fillStyle = 'rgba(10,6,30,0.78)'; fr(110, 18, 420, 268);
    ctx.fillStyle = '#ffd23f'; fr(110, 18, 420, 2); fr(110, 284, 420, 2);
    Font.draw(ctx, "TIME'S UP!", W / 2, 28, '#fff', 4, 1, SH);
    if (results) {
      const top = results.rank[0];
      if (top && top[2] > 0) {
        Font.draw(ctx, top[1] + ' WINS!', W / 2, 58, COLORS[top[0]], 3, 1, SH);
        ctx.save(); ctx.translate(152, 150); ctx.scale(3, 3);
        drawPlayer(top[0], 0, 0, 1, 1, 400, true, false, true);
        ctx.restore();
      } else Font.draw(ctx, 'NOBODY BANKED A CENT. WOW.', W / 2, 62, '#ff4d5a', 2, 1, SH);
      results.rank.forEach((r, i) => {
        const y = 86 + i * 14;
        Font.draw(ctx, (i + 1) + '.', 214, y, '#fff', 2, 0, SH);
        Font.draw(ctx, r[1], 236, y, COLORS[r[0]], 2, 0, SH);
        Font.draw(ctx, '$' + r[2], 470, y, '#ffe14d', 2, 2, SH);
      });
      const y0 = 86 + results.rank.length * 14 + 10;
      results.awards.forEach((a, i) => {
        Font.draw(ctx, a[0] + ': ' + a[1] + ' (' + (a[0] === 'FISTS OF FURY' ? a[2] + ' HITS' : '$' + a[2]) + ')', W / 2, y0 + i * 9, COLORS[a[3]] || '#fff', 1, 1, SH);
      });
    }
    Font.draw(ctx, 'NEXT RUN IN ' + Math.max(0, Math.ceil(timeLeft)), W / 2, 264, '#fff', 2, 1, SH);
    if (Math.random() < 0.4) {
      particles.push({ x: Math.random() * W, y: -4, vx: (Math.random() - 0.5) * 40, vy: 30 + Math.random() * 40, life: 3, c: COLORS[(Math.random() * 8) | 0], g: 20, s: 2 });
    }
  }

  // ---------------------------------------------------------------- render
  function remote(slot, rt) {
    let a = null, b = null;
    for (let i = snaps.length - 1; i >= 0; i--) {
      const p = snaps[i].p.get(slot);
      if (!p) continue;
      if (snaps[i].tm <= rt) { a = snaps[i]; break; }
      b = snaps[i];
    }
    if (a && b) {
      const pa = a.p.get(slot), pb = b.p.get(slot), k = (rt - a.tm) / (b.tm - a.tm);
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      if (dx * dx + dy * dy > 14400) return pb;
      return { x: pa.x + dx * k, y: pa.y + dy * k, face: pb.face, fl: pb.fl, carried: pb.carried };
    }
    const s = a || b;
    return s ? s.p.get(slot) : null;
  }

  function render(alpha) {
    const t = skyT(), key = (t * 150) | 0;
    if (key !== bgKey) { bgKey = key; renderBg(t); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bg, 0, 0);
    drawClouds(t);
    if (shake > 0.4) ctx.translate(R((Math.random() - 0.5) * shake * 2), R((Math.random() - 0.5) * shake * 2));
    ctx.drawImage(stat, 0, 0);
    const leader = inGame ? leaderSlot() : -1;
    for (let s = 0; s < 8; s++) drawPig(s, leader);
    for (const it of items.values()) drawItem(it);
    if (fly) drawFly();
    if (inGame) {
      const rt = now + tOffset - INTERP;
      for (const slot of roster.keys()) {
        if (slot === mySlot) continue;
        const p = remote(slot, rt);
        if (p) drawPlayer(slot, p.x, p.y, p.face, p.fl, p.carried, leader === slot, false);
      }
      if (me) {
        const sm = latest.get(mySlot);
        const fl = (me.grounded ? 1 : 0) | (me.stun > 0 ? 2 : 0) | (me.punchT > 0 ? 4 : 0) | (me.inv > 0 ? 8 : 0) | (sm ? sm.fl & 16 : 0);
        drawPlayer(mySlot, prevX + (me.x - prevX) * alpha + errX, prevY + (me.y - prevY) * alpha + errY, me.face, fl, me.carried, leader === mySlot, true);
      }
    }
    for (const p of particles) { ctx.fillStyle = p.c; fr(R(p.x), R(p.y), p.s, p.s); }
    if (inGame) drawLabels();
    for (const tx of texts) {
      ctx.globalAlpha = clamp01(tx.life * 4);
      Font.draw(ctx, tx.str, tx.x, tx.y, tx.c, tx.s, 1, SH);
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (flash > 0) { ctx.fillStyle = 'rgba(255,50,60,' + (flash * 0.3).toFixed(3) + ')'; fr(0, 0, W, H); }
    if (inGame) {
      drawHud();
      if (phase === 1) drawResults();
    }
  }

  // ---------------------------------------------------------------- input
  const KEYMAP = {
    ArrowLeft: 1, KeyA: 1, ArrowRight: 2, KeyD: 2, ArrowUp: 4, KeyW: 4, Space: 4,
    ArrowDown: 8, KeyS: 8, KeyJ: 16, KeyX: 16, KeyK: 16, KeyF: 16, ShiftLeft: 16, ShiftRight: 16,
  };
  const TOUCHMAP = { l: 1, r: 2, j: 4, d: 8, p: 16 };
  const keys = new Set();
  let touchBits = 0, mouseP = false;
  addEventListener('keydown', (e) => {
    if (!inGame) return;
    if (e.code === 'Escape') { togglePause(); return; }
    if (pauseOpen) return;
    if (KEYMAP[e.code]) { keys.add(e.code); e.preventDefault(); }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); mouseP = false; touchBits = 0; });
  cv.addEventListener('mousedown', (e) => { if (e.button === 0) mouseP = true; });
  addEventListener('mouseup', () => { mouseP = false; });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  function inputBits() {
    let b = touchBits;
    for (const k of keys) b |= KEYMAP[k];
    if (mouseP) b |= 16;
    return b;
  }
  for (const el of document.querySelectorAll('#touch div')) {
    const bit = TOUCHMAP[el.dataset.k];
    const on = (e) => { e.preventDefault(); touchBits |= bit; el.classList.add('on'); };
    const off = (e) => { e.preventDefault(); touchBits &= ~bit; el.classList.remove('on'); };
    el.addEventListener('touchstart', on, { passive: false });
    el.addEventListener('touchend', off, { passive: false });
    el.addEventListener('touchcancel', off, { passive: false });
  }

  // ---------------------------------------------------------------- network
  function mkItem(a) {
    return { id: a[0], t: a[1], x: a[2], y: a[3], vx: a[4], vy: a[5], v: a[6], b: a[7], arm: a[8], m: a[9], rest: !!a[10], restT: a[11] || 0, age: a[12] || 0, hid: 0, pred: false };
  }

  function setRoster(arr, announce) {
    const seen = new Set();
    for (const a of arr) {
      seen.add(a[0]);
      const old = roster.get(a[0]);
      if (announce && (!old || old.name !== a[1])) pushFeed(a[1] + ' WADDLED IN', COLORS[a[0]]);
      roster.set(a[0], { name: a[1], bot: !!a[2], wins: a[3] });
    }
    for (const slot of [...roster.keys()]) {
      if (seen.has(slot)) continue;
      if (announce) pushFeed(roster.get(slot).name + ' LEFT', '#aaa');
      roster.delete(slot);
    }
  }

  const handlers = {
    status: (text) => setStatus(text),
    msg(m) {
      if (m.t === 's') { if (inGame && !recovering) onSnap(m); }
      else if (m.t === 'joined') onJoined(m);
      else if (m.t === 'items') { for (const it of m.a) items.set(it[0], mkItem(it)); }
      else if (m.t === 'roster') { hostSlot = m.h; setRoster(m.r, true); }
      else if (m.t === 'results') { results = m; items.clear(); Sfx.end(); Sfx.setTempo(150); finalMin = false; }
      else if (m.t === 'start') { results = null; items.clear(); setBanner('GO GO GO!', 'EAT. PUNCH. BANK.', '#6ddc4b', 2.5); Sfx.event(); }
    },
    fail(text) { busy = false; if (inGame) toMenu(text); else setStatus(text); },
    lost() {
      if (!inGame) { busy = false; setStatus('LOST THE CONNECTION'); return; }
      recoverRoom();
    },
  };

  function connect(req) {
    if (busy || inGame) return;
    busy = true;
    Net.start(req, handlers);
  }

  // The host is gone. Work out who should take over (lowest slot among the humans left)
  // and hand Net everything it needs to rebuild the room from what we last saw.
  function recoverRoom() {
    const humans = [...roster].filter((e) => !e[1].bot && e[0] !== hostSlot).map((e) => e[0]).sort((x, y) => x - y);
    const players = [...roster].filter((e) => e[0] !== hostSlot).map((e) => ({
      slot: e[0], name: e[1].name, bot: e[1].bot, wins: e[1].wins || 0, bank: latest.has(e[0]) ? latest.get(e[0]).bank : 0,
    }));
    recovering = true; pending = [];
    setBanner('THE HOST LEFT!', 'FINDING A NEW ONE. HANG ON...', '#ff4d5a', 40);
    Net.recover({
      code: roomCode, name: nm(mySlot), slot: mySlot, rank: Math.max(0, humans.indexOf(mySlot)),
      pub: roomPub, bots: roomBots, restore: { phase, timeLeft, players },
    });
  }

  function onJoined(m) {
    const wasRecovering = recovering;
    mySlot = m.slot; roomCode = m.code; runLen = m.run || 600;
    hostSlot = m.h; roomPub = !!m.pub; roomBots = !!m.bots; recovering = false; busy = false; lastSnapAt = performance.now();
    roster.clear(); setRoster(m.r, false);
    items.clear();
    phase = m.ph; timeLeft = m.tl; results = m.results;
    me = S.newPlayerState(S.pigX(mySlot));
    prevX = me.x; prevY = me.y; errX = errY = 0;
    pending = []; seq = 0; snaps = []; latest = new Map(); tOffset = null;
    particles = []; texts = []; feed = []; banner = null; gain = 0; combo = 0; hintT = 14; finalMin = false; lastSec = -1;
    inGame = true;
    $('menu').style.display = 'none';
    $('roombtn').style.display = 'block';
    $('roombtn').textContent = 'ROOM ' + roomCode + ' - INVITE';
    $('pcode').textContent = roomCode;
    if (isTouch) $('touch').style.display = 'block';
    setStatus('');
    try { history.replaceState(null, '', '?room=' + roomCode); } catch (e) { /* file:// etc */ }
    if (wasRecovering) setBanner(hostSlot === mySlot ? 'YOU ARE THE HOST NOW' : 'NEW HOST: ' + nm(hostSlot), 'THE ROOM SURVIVED. CARRY ON.', '#6ddc4b', 3.5);
    else if (hostSlot === mySlot) setBanner('ROOM ' + roomCode, 'YOU ARE HOSTING. SHARE THE CODE!', '#ffe14d', 3.5);
    else setBanner('ROOM ' + roomCode, 'SHARE THE CODE. PUNCH YOUR FRIENDS.', '#ffe14d', 3);
  }

  function myPickup(it) {
    combo++; gain += it.v; gainT = 1.1; chomp[mySlot] = 0.25;
    Sfx.coin(combo, it.v >= 20);
    puff(it.x, it.y - 3, it.v >= 20 ? 10 : 4, it.t === 3 ? '#59e0ff' : '#ffe14d', 70, 30, 0.35, 0);
  }

  function onRemove(id, by) {
    const it = items.get(id);
    if (!it) return;
    items.delete(id);
    const hidden = it.hid > now;
    if (it.t === 4) {
      const near = me ? Math.max(0.25, 1 - Math.abs(me.x - it.x) / 400) : 0.3;
      Sfx.thud(near); shake = Math.max(shake, 3 * near);
      puff(it.x, GY, 8, '#c9b8a0', 90, 40, 0.4);
      return;
    }
    if (by === mySlot) { if (!it.pred) myPickup(it); }
    else if (by >= 0) {
      if (it.pred) gain = Math.max(0, gain - it.v);
      if (!hidden) puff(it.x, it.y - 3, 3, '#fff6b0', 50, 20, 0.25, 0);
      chomp[by] = 0.25;
    } else if (!hidden) puff(it.x, it.y - 2, 2, '#99a', 30, 10, 0.25, 0);
  }

  function onFx(a) {
    switch (a[0]) {
      case 'h': {
        const by = a[1], to = a[2], x = a[3], y = a[4], amt = a[5];
        const mine = by === mySlot || to === mySlot;
        Sfx.hit(mine ? 1 : 0.45);
        shake = Math.max(shake, mine ? 6 : 2);
        puff(x, y, 10, '#fff', 120, 20, 0.35, 0);
        puff(x, y, 6, '#ffe14d', 90, 30, 0.4, 200);
        addText(WORDS[(Math.random() * WORDS.length) | 0], x, y - 18, '#fff', 2, 0.7);
        if (amt > 0) addText('-$' + amt, x, y - 6, '#ff4d5a', 1, 1);
        if (to === mySlot) { flash = 1; gain = 0; combo = 0; }
        if (amt >= 10) pushFeed(nm(by) + ' PUNCHED $' + amt + ' OUT OF ' + nm(to), COLORS[by]);
        break;
      }
      case 'b': {
        const mine = a[1] === mySlot;
        Sfx.bonk(mine ? 1 : 0.5);
        shake = Math.max(shake, mine ? 7 : 2);
        puff(a[2], a[3], 10, '#fff', 110, 20, 0.35, 0);
        addText('BONK!', a[2], a[3] - 18, '#fff', 2, 0.8);
        if (a[4] > 0) addText('-$' + a[4], a[2], a[3] - 6, '#ff4d5a', 1, 1);
        if (mine) { flash = 1; gain = 0; combo = 0; }
        if (a[4] >= 10) pushFeed('AN ANVIL FLATTENED ' + nm(a[1]), '#aab');
        break;
      }
      case 'p': {
        const by = a[1], sl = a[2], amt = a[3], px = S.pigX(sl);
        pigHit[sl] = 1;
        Sfx.oink(sl === mySlot || by === mySlot ? 1 : 0.5);
        addText('-$' + amt, px, GY - 36, '#ff4d5a', 1, 1);
        puff(px, GY - 12, 8, '#ffd23f', 100, 60, 0.5);
        if (sl === mySlot) { setBanner('YOUR PIG GOT ROBBED!', nm(by) + ' SHOOK OUT $' + amt, '#ff4d5a', 2.2); Sfx.alarm(); shake = Math.max(shake, 4); }
        pushFeed(nm(by) + ' ROBBED ' + nm(sl) + "'S PIG", COLORS[by]);
        break;
      }
      case 't':
        setBanner('TAX DAY!', nm(a[1]) + "'S PIG PAYS $" + a[2], '#6ddc4b', 3.5);
        pigHit[a[1]] = 1; Sfx.oink(1);
        break;
      case 'e':
        if (a[1] !== 6 && EVN[a[1]]) setBanner(EVN[a[1]][0] + '!', EVN[a[1]][1], '#ffe14d', 3.5);
        Sfx.event();
        break;
      case 'f':
        puff(a[2], a[3], 14, '#ffd23f', 130, 30, 0.5);
        Sfx.oink(0.8);
        addText('OINK!', a[2], a[3] - 18, '#ffd23f', 2, 0.7);
        break;
    }
  }

  function onSnap(m) {
    lastSnapAt = performance.now();
    const tm = m.k * TICK_MS, sample = tm - lastSnapAt;
    if (tOffset === null || Math.abs(sample - tOffset) > 300) tOffset = sample;
    else tOffset += (sample - tOffset) * 0.05;
    const map = new Map();
    for (const a of m.p) {
      const o = { x: a[1], y: a[2], face: a[3], fl: a[4], carried: a[5], bank: a[6] };
      map.set(a[0], o);
      const prev = latest.get(a[0]);
      if (!prev) continue;
      if (o.bank > prev.bank && m.ph === 0) {
        const px = S.pigX(a[0]);
        pigHit[a[0]] = Math.max(pigHit[a[0]], 0.25);
        particles.push({ x: o.x, y: o.y - 7, vx: (px - o.x) * 4 + (Math.random() - 0.5) * 50, vy: -80 - Math.random() * 50, life: 0.3, c: '#ffd23f', g: 500, s: 2 });
        if (a[0] === mySlot && depTick++ % 2 === 0) Sfx.dep();
      }
      if (a[0] !== mySlot) {
        if (o.carried > prev.carried) chomp[a[0]] = 0.25;
        if ((o.fl & 4) && !(prev.fl & 4)) Sfx.whoosh(0.35);
      }
    }
    latest = map;
    snaps.push({ tm, p: map });
    if (snaps.length > 30) snaps.shift();
    phase = m.ph; timeLeft = m.tl;
    evId = m.ev ? m.ev[0] : 0; evT = m.ev ? m.ev[1] : 0;
    fly = m.fly ? { x: m.fly[0], y: m.fly[1], dir: m.fly[2] } : null;
    for (const a of m.sp) items.set(a[0], mkItem(a));
    for (const a of m.rm) onRemove(a[0], a[1]);
    for (const a of m.fx) onFx(a);
    if (phase === 0) {
      const fm = timeLeft <= 60;
      if (fm !== finalMin) { finalMin = fm; Sfx.setTempo(fm ? 190 : 150); }
      const sec = Math.ceil(timeLeft);
      if (sec !== lastSec) { lastSec = sec; if (sec <= 10 && sec > 0) Sfx.tick(); }
    }
    reconcile(m.me);
  }

  // Rewind to the server's authoritative state, then replay inputs it hasn't seen yet.
  function reconcile(a) {
    if (!me) return;
    const oldX = me.x, oldY = me.y;
    me.x = a[1]; me.y = a[2]; me.vx = a[3]; me.vy = a[4]; me.face = a[5];
    me.grounded = !!a[6]; me.onPlat = !!a[7]; me.jumps = a[8]; me.stun = a[9]; me.inv = a[10];
    me.punchCd = a[11]; me.punchT = a[12]; me.lj = !!a[13]; me.lp = !!a[14]; me.dropT = a[15]; me.carried = a[16];
    while (pending.length && pending[0].s <= a[0]) pending.shift();
    const grav = evId === 2 ? 0.4 : 1;
    for (const i of pending) S.stepPlayer(me, i.b, grav);
    const dx = oldX - me.x, dy = oldY - me.y;
    if (dx * dx + dy * dy > 6400) { errX = errY = 0; prevX = me.x; prevY = me.y; }
    else { errX += dx; errY += dy; prevX -= dx; prevY -= dy; }
  }

  // ---------------------------------------------------------------- tick
  function tick() {
    if (inGame && me) {
      const bits = pauseOpen ? 0 : inputBits();
      if (Net.up() && !recovering) {
        seq++;
        Net.send({ t: 'i', s: seq, b: bits });
        pending.push({ s: seq, b: bits });
        if (pending.length > 180) pending.shift();
      }
      prevX = me.x; prevY = me.y;
      const ev = S.stepPlayer(me, bits, evId === 2 ? 0.4 : 1);
      if (ev & 1) { if (ev & 8) Sfx.djump(); else Sfx.jump(); puff(me.x, me.y, 4, '#fff', 40, 10, 0.25, 0); }
      if (ev & 2) Sfx.whoosh(1);
      if (ev & 4) puff(me.x, me.y, 3, '#e8dcc0', 40, 10, 0.2, 0);
    } else if (!inGame) {
      menuAcc += 5 * DT; // decorative rain behind the title screen
      while (menuAcc >= 1) {
        menuAcc--;
        const r = Math.random(), t = r < 0.6 ? 0 : r < 0.85 ? 1 : r < 0.95 ? 2 : 3;
        items.set(menuId, mkItem([menuId, t, 14 + Math.random() * (W - 28), -12, 0, 20, 0, 0, 0, [0, 0, 130, 190, 250, 300][(Math.random() * 6) | 0]]));
        menuId--;
      }
    }
    for (const it of items.values()) {
      S.stepItem(it);
      if (!inGame) { if (it.rest && it.restT > 2.5) items.delete(it.id); continue; }
      // Hide money the moment we touch it; the server confirms a beat later.
      if (me && me.stun <= 0 && !it.pred && it.t !== 4 && it.arm <= 0 &&
          Math.abs(me.x - it.x) < 13 && it.y > me.y - 22 && it.y - 6 < me.y + 1) {
        it.pred = true; it.hid = now + 600;
        myPickup(it);
      }
    }
    let n = 0;
    for (const p of particles) {
      p.life -= DT;
      if (p.life <= 0) continue;
      p.vy += p.g * DT; p.x += p.vx * DT; p.y += p.vy * DT;
      particles[n++] = p;
    }
    particles.length = n;
    n = 0;
    for (const t of texts) { t.life -= DT; if (t.life <= 0) continue; t.y -= 28 * DT; texts[n++] = t; }
    texts.length = n;
    for (const f of feed) f.t -= DT;
    while (feed.length && feed[0].t <= 0) feed.shift();
    errX *= 0.82; errY *= 0.82;
    shake *= 0.86;
    if (flash > 0) flash = Math.max(0, flash - DT * 3);
    if (hintT > 0) hintT -= DT;
    if (banner && (banner.t -= DT) <= 0) banner = null;
    if (gainT > 0 && (gainT -= DT) <= 0) { gain = 0; combo = 0; }
    for (let i = 0; i < 8; i++) { if (pigHit[i] > 0) pigHit[i] = Math.max(0, pigHit[i] - DT * 4); if (chomp[i] > 0) chomp[i] -= DT; }
  }

  let acc = 0, lastT = performance.now();
  function frame(t) {
    requestAnimationFrame(frame);
    let dt = t - lastT;
    lastT = t;
    if (dt > 250) dt = TICK_MS;
    acc += dt;
    now = t;
    let n = 0;
    while (acc >= TICK_MS && n < 6) { tick(); acc -= TICK_MS; n++; }
    if (acc >= TICK_MS) acc = 0;
    // A closed tab doesn't always close the connection cleanly, so also watch for silence.
    if (inGame && !recovering && !Net.isHost() && t - lastSnapAt > 6000) Net.drop();
    render(acc / TICK_MS);
  }

  // ---------------------------------------------------------------- menus
  const nameEl = $('name'), codeEl = $('code');
  // Only show the on-screen pad once someone actually touches the screen
  // (plenty of laptops report touch support but are played on a keyboard).
  let isTouch = false;
  addEventListener('touchstart', () => {
    if (isTouch) return;
    isTouch = true;
    if (inGame) $('touch').style.display = 'block';
  }, { passive: true });
  try { nameEl.value = localStorage.getItem('mc_name') || ''; } catch (e) { /* storage blocked */ }
  const qRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  if (qRoom.length === 4) {
    codeEl.value = qRoom;
    $('btnJoin').classList.add('main');
    $('btnJoin').textContent = 'JOIN ' + qRoom;
  }

  function setStatus(s) { $('status').textContent = s || ''; }
  function toast(s) {
    const el = $('toast');
    el.textContent = s; el.style.display = 'block';
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.style.display = 'none'; }, 2200);
  }

  function start(mode) {
    Sfx.init();
    const name = nameEl.value.trim();
    try { localStorage.setItem('mc_name', name); } catch (e) { /* storage blocked */ }
    const req = { name, mode, bots: $('bots').checked };
    if (mode === 'code') {
      req.code = codeEl.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (req.code.length !== 4) return setStatus('ROOM CODES ARE 4 CHARACTERS');
    }
    connect(req);
  }

  function togglePause(force) {
    pauseOpen = force === undefined ? !pauseOpen : force;
    $('pause').style.display = pauseOpen ? 'flex' : 'none';
    $('btnSound').textContent = Sfx.label();
    $('hostnote').textContent = Net.isHost() ? 'YOU ARE HOSTING THIS ROOM. IF YOU LEAVE, SOMEONE ELSE TAKES OVER.' : 'HOSTED BY ' + nm(hostSlot);
    keys.clear();
  }

  function toMenu(msg) {
    inGame = false; recovering = false; busy = false;
    Net.stop();
    me = null; roster.clear(); items.clear(); snaps = []; latest = new Map();
    results = null; fly = null; evId = 0; phase = 0; banner = null; feed = []; texts = [];
    togglePause(false);
    $('menu').style.display = 'flex';
    $('roombtn').style.display = 'none';
    $('touch').style.display = 'none';
    setStatus(msg || '');
    Sfx.setTempo(150);
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* file:// etc */ }
  }

  $('btnQuick').onclick = () => start('quick');
  $('btnCreate').onclick = () => start('create');
  $('btnJoin').onclick = () => start('code');
  nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(codeEl.value.trim() ? 'code' : 'quick'); });
  codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') start('code'); });
  $('roombtn').onclick = () => togglePause();
  $('btnResume').onclick = () => togglePause(false);
  $('btnLeave').onclick = () => toMenu('');
  $('btnSound').onclick = () => { Sfx.init(); $('btnSound').textContent = Sfx.cycle(); };
  $('btnInvite').onclick = () => {
    const url = location.origin + location.pathname + '?room=' + roomCode;
    const ok = () => toast('LINK COPIED! SEND IT TO A VICTIM');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, () => toast(url));
    else toast(url);
  };

  function fit() {
    const s = Math.min(innerWidth / W, innerHeight / H), wrap = $('wrap');
    wrap.style.width = Math.floor(W * s) + 'px';
    wrap.style.height = Math.floor(H * s) + 'px';
    wrap.style.fontSize = (8 * s) + 'px';
  }
  setInterval(() => { if (inGame && !recovering) Net.send({ t: 'k' }); }, 2000); // "still here", even when the tab is hidden
  addEventListener('pagehide', () => Net.stop());
  // Debug peek for testing from the console: MC()
  window.MC = () => ({
    inGame, recovering, host: Net.isHost(), up: Net.up(), room: roomCode, mySlot, hostSlot, phase,
    timeLeft, items: items.size, pending: pending.length, snapAgeMs: Math.round(performance.now() - lastSnapAt),
    roster: [...roster].map((e) => e[0] + ':' + e[1].name + (e[1].bot ? '(bot)' : '') + ' $' + (latest.has(e[0]) ? latest.get(e[0]).bank : 0)),
    me: me && { x: Math.round(me.x), y: Math.round(me.y), carried: me.carried },
  });
  addEventListener('resize', fit);
  fit();
  requestAnimationFrame(frame);
})();
