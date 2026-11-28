// Simulation code shared by the server (authoritative) and the browser (prediction).
// Anything in here must behave identically on both sides.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Shared = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const W = 640, H = 360, GROUND_Y = 328, DT = 1 / 60;
  const LEFT = 1, RIGHT = 2, JUMP = 4, DOWN = 8, PUNCH = 16;
  const G = 900, RUN = 165, JUMP_V = 350, FAT_AT = 400;
  const PUNCH_CD = 0.38, PUNCH_T = 0.14, REST_LIFE = 8;

  // One-way platforms: you can jump up through them and drop down with DOWN.
  const PLATFORMS = [
    { x: 40, y: 272, w: 128 }, { x: 256, y: 272, w: 128 }, { x: 472, y: 272, w: 128 },
    { x: 136, y: 216, w: 128 }, { x: 376, y: 216, w: 128 },
    { x: 24, y: 160, w: 96 }, { x: 264, y: 160, w: 112 }, { x: 520, y: 160, w: 96 },
    { x: 152, y: 104, w: 96 }, { x: 392, y: 104, w: 96 },
  ];

  // Item types: coin, bill, gold bar, gem, anvil
  const ITEM_DEF = [
    { g: 500, term: 140, val: 1 },
    { g: 200, term: 48, val: 5 },
    { g: 700, term: 250, val: 20 },
    { g: 500, term: 190, val: 50 },
    { g: 900, term: 340, val: 0 },
  ];

  function pigX(slot) { return 61 + slot * 74; }
  function typeForValue(v) { return v >= 50 ? 3 : v >= 20 ? 2 : v >= 5 ? 1 : 0; }
  function approach(v, t, d) { return v < t ? Math.min(v + d, t) : Math.max(v - d, t); }

  function newPlayerState(x) {
    return {
      x: x, y: GROUND_Y, vx: 0, vy: 0, face: 1, grounded: true, onPlat: false, jumps: 0,
      stun: 0, inv: 0, punchCd: 0, punchT: 0, lj: false, lp: false, dropT: 0, carried: 0,
    };
  }

  // Advances one player by one tick. Returns event bits:
  // 1 jumped, 2 punched, 4 landed, 8 (with 1) it was an air jump.
  function stepPlayer(p, inp, grav) {
    let ev = 0;
    const wasGrounded = p.grounded;
    const stunned = p.stun > 0;
    if (p.stun > 0) p.stun = Math.max(0, p.stun - DT);
    if (p.inv > 0) p.inv = Math.max(0, p.inv - DT);
    if (p.punchCd > 0) p.punchCd = Math.max(0, p.punchCd - DT);
    if (p.punchT > 0) p.punchT = Math.max(0, p.punchT - DT);
    if (p.dropT > 0) p.dropT = Math.max(0, p.dropT - DT);

    // A full belly makes you slow and heavy.
    const weight = Math.min(1, p.carried / FAT_AT);
    const maxSpeed = RUN * (1 - 0.35 * weight);
    const jumpV = JUMP_V * (1 - 0.06 * weight);

    let move = 0;
    if (!stunned) { if (inp & LEFT) move--; if (inp & RIGHT) move++; }
    if (move) p.face = move;
    if (stunned) p.vx = approach(p.vx, 0, (p.grounded ? 700 : 120) * DT);
    else p.vx = approach(p.vx, move * maxSpeed, (p.grounded ? 1800 : 1200) * DT);

    const jp = (inp & JUMP) !== 0, pp = (inp & PUNCH) !== 0;
    if (!stunned) {
      if (jp && !p.lj) {
        if (p.grounded) { p.vy = -jumpV; p.grounded = false; p.onPlat = false; ev |= 1; }
        else if (p.jumps < 1) { p.vy = -jumpV * 0.88; p.jumps++; ev |= 9; }
      }
      if ((inp & DOWN) && p.grounded && p.onPlat) { p.dropT = 0.18; p.grounded = false; p.onPlat = false; }
      if (pp && !p.lp && p.punchCd <= 0) {
        p.punchCd = PUNCH_CD; p.punchT = PUNCH_T; p.vx += p.face * 90; ev |= 2;
      }
    }
    p.lj = jp; p.lp = pp;

    p.vy += G * grav * DT;
    if ((inp & DOWN) && !stunned && !p.grounded) p.vy += 700 * DT;
    if (p.vy > 560) p.vy = 560;

    p.x += p.vx * DT;
    if (p.x < 8) { p.x = 8; p.vx = stunned ? -p.vx * 0.6 : 0; }
    else if (p.x > W - 8) { p.x = W - 8; p.vx = stunned ? -p.vx * 0.6 : 0; }

    const prevY = p.y;
    p.y += p.vy * DT;
    p.grounded = false;
    if (p.vy >= 0) {
      if (p.y >= GROUND_Y) {
        p.y = GROUND_Y; p.vy = 0; p.grounded = true; p.onPlat = false;
      } else if (p.dropT <= 0) {
        for (let i = 0; i < PLATFORMS.length; i++) {
          const pl = PLATFORMS[i];
          if (prevY <= pl.y && p.y >= pl.y && p.x + 5 > pl.x && p.x - 5 < pl.x + pl.w) {
            p.y = pl.y; p.vy = 0; p.grounded = true; p.onPlat = true;
            break;
          }
        }
      }
    }
    if (p.grounded) p.jumps = 0; else p.onPlat = false;
    if (!wasGrounded && p.grounded) ev |= 4;
    return ev;
  }

  // Items are fully deterministic from their spawn values, so the server only
  // sends spawn and removal events and every client simulates the fall itself.
  function stepItem(it) {
    if (it.arm > 0) it.arm -= DT;
    if (it.rest) { it.restT += DT; return; }
    it.age += DT;
    const d = ITEM_DEF[it.t];
    const g = it.b ? 700 : d.g, term = it.b ? 320 : d.term;
    it.vy = Math.min(it.vy + g * DT, term);
    let vx = it.vx;
    if (it.t === 1 && !it.b) vx += Math.cos(it.age * 3 + it.id) * 40; // bills flutter
    it.x += vx * DT;
    if (it.x < 6) { it.x = 6; it.vx = Math.abs(it.vx) * 0.5; }
    else if (it.x > W - 6) { it.x = W - 6; it.vx = -Math.abs(it.vx) * 0.5; }
    const prevY = it.y;
    it.y += it.vy * DT;
    if (it.vy > 0) {
      let land = -1;
      if (it.y >= GROUND_Y) land = GROUND_Y;
      else if (it.t !== 4) {
        for (let i = 0; i < PLATFORMS.length; i++) {
          const pl = PLATFORMS[i];
          if (pl.y >= it.m && prevY <= pl.y && it.y >= pl.y && it.x > pl.x && it.x < pl.x + pl.w) { land = pl.y; break; }
        }
      }
      if (land >= 0) { it.y = land; it.vx = 0; it.vy = 0; it.rest = true; it.restT = 0; }
    }
  }

  return {
    W, H, GROUND_Y, DT, LEFT, RIGHT, JUMP, DOWN, PUNCH, FAT_AT, REST_LIFE,
    PLATFORMS, ITEM_DEF, pigX, typeForValue, newPlayerState, stepPlayer, stepItem,
  };
});
