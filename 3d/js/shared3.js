// MouthCoin 3D: simulation code shared by the host (authoritative) and every
// guest (prediction). Anything in here must behave identically on both sides.
// World units are roughly metres. y is up; the camera looks from +z toward -z.
const Shared3 = (() => {
  'use strict';
  const DT = 1 / 60;
  const R = 12;              // arena radius. There is no wall: walk off and you fall.
  const WALL = R - 0.75;
  const PR = 0.65;           // player radius
  const BANK_R = 10.3;       // distance of each pig from the centre
  const BANK_OBS = 1.45;     // pig body radius (solid)
  const BANK_ZONE = 2.8;     // stand this close to a pig to bank / siphon
  const CAP = 150;           // mouth capacity in dollars
  const G = 30, RUN = 8.2, JUMP_V = 10.5;

  // Input bits
  const LEFT = 1, RIGHT = 2, UP = 4, DOWN = 8, JUMP = 16, PUNCH = 32, SPIT = 64, SUCK = 128;

  // Levels. pillar: solid you can jump onto. hole: a drain you fall into. w: spin speed (rad/s).
  const LEVELS = [
    { name: 'THE GIANT COIN', sub: 'A FOUNTAIN. HOW CLASSY.', pillar: { r: 1.9, h: 1.1 }, hole: 0, w: 0 },
    { name: 'THE LAZY SUSAN', sub: 'THE WHOLE TABLE SPINS', pillar: { r: 1.6, h: 1.5 }, hole: 0, w: 0.2 },
    { name: 'THE DRAIN', sub: "DON'T GET FLUSHED", pillar: null, hole: 2.6, w: 0, flush: true },
  ];

  // Items: coin, cash stack, gold bar, gem, anvil, mystery box
  const ITEM_DEF = [
    { g: 22, term: 13, val: 1 },
    { g: 14, term: 7, val: 5 },
    { g: 26, term: 16, val: 20 },
    { g: 22, term: 13, val: 50 },
    { g: 40, term: 45, val: 0 },
    { g: 10, term: 2.4, val: 0 },
    { g: 9, term: 3.4, val: 100 },
  ];
  const T_ANVIL = 4, T_BOX = 5, T_JACK = 6;
  // Bank bonus: the bigger the load you bring home in one trip, the more it's worth.
  function bankMult(carried) { return carried >= CAP ? 2.5 : carried >= 100 ? 2 : carried >= 50 ? 1.5 : 1; }

  function typeForValue(v) { return v >= 50 ? 3 : v >= 20 ? 2 : v >= 5 ? 1 : 0; }
  function approach(v, t, d) { return v < t ? Math.min(v + d, t) : Math.max(v - d, t); }

  // Pigs sit evenly around the rim; slot 0 is at the back, facing the camera.
  function bankAngle(slot, rot) { return -Math.PI / 2 + slot * Math.PI / 4 + rot; }
  function bankPos(slot, rot) {
    const a = bankAngle(slot, rot);
    return [Math.cos(a) * BANK_R, Math.sin(a) * BANK_R];
  }
  function spawnPos(slot, rot) {
    const a = bankAngle(slot, rot);
    return [Math.cos(a) * (BANK_R - 3.1), Math.sin(a) * (BANK_R - 3.1)];
  }

  // Height of the floor under (x, z). -Infinity means there is no floor (the drain).
  function groundAt(L, x, z) {
    const d = Math.hypot(x, z);
    if (d > R + 0.15) return -Infinity; // off the edge
    if (L.hole && d < L.hole) return -Infinity;
    if (L.pillar && d < L.pillar.r) return L.pillar.h;
    return 0;
  }

  function rotate(o, a) {
    const c = Math.cos(a), s = Math.sin(a), x = o.x, z = o.z;
    o.x = x * c - z * s;
    o.z = x * s + z * c;
  }

  function newPlayerState(slot, rot) {
    const sp = spawnPos(slot, rot || 0);
    return {
      x: sp[0], y: 0, z: sp[1], vx: 0, vy: 0, vz: 0, face: Math.atan2(-sp[0], -sp[1]), grounded: true,
      stun: 0, inv: 0, punchCd: 0, punchT: 0, spitCd: 0, lj: false, lp: false, ls: false,
      carried: 0, turbo: 0, fell: false, suck: false,
    };
  }

  // env: { lv, rot, grav, flush }
  // Returns event bits: 1 jumped, 2 punched, 4 spat, 8 landed, 16 fell into the drain.
  function stepPlayer(p, inp, env) {
    const L = LEVELS[env.lv];
    let ev = 0;
    const wasGrounded = p.grounded;
    const stunned = p.stun > 0;
    if (p.stun > 0) p.stun = Math.max(0, p.stun - DT);
    if (p.inv > 0) p.inv = Math.max(0, p.inv - DT);
    if (p.punchCd > 0) p.punchCd = Math.max(0, p.punchCd - DT);
    if (p.punchT > 0) p.punchT = Math.max(0, p.punchT - DT);
    if (p.spitCd > 0) p.spitCd = Math.max(0, p.spitCd - DT);
    if (p.turbo > 0) p.turbo = Math.max(0, p.turbo - DT);

    let mx = 0, mz = 0;
    if (!stunned && !p.fell) {
      if (inp & LEFT) mx--; if (inp & RIGHT) mx++;
      if (inp & UP) mz--; if (inp & DOWN) mz++;
      if (mx && mz) { mx *= 0.7071; mz *= 0.7071; }
    }
    // SUCK plants your feet and opens your mouth wide.
    p.suck = !stunned && !p.fell && (inp & SUCK) !== 0 && p.grounded;
    if ((mx || mz) && p.punchT <= 0) p.face = Math.atan2(mx, mz);
    if (p.suck) { mx = 0; mz = 0; }
    const fat = Math.min(1, p.carried / CAP);
    const sp = p.turbo > 0 ? RUN * 1.55 : RUN * (1 - 0.42 * fat);
    if (stunned) {
      const f = (p.grounded ? 16 : 3) * DT;
      p.vx = approach(p.vx, 0, f); p.vz = approach(p.vz, 0, f);
    } else if (p.punchT > 0) {
      // Mid-lunge: you're committed. Glide with a little drag, no steering.
      const f = 20 * DT;
      p.vx = approach(p.vx, 0, f); p.vz = approach(p.vz, 0, f);
    } else {
      const a = (p.grounded ? 75 : 32) * DT;
      p.vx = approach(p.vx, mx * sp, a); p.vz = approach(p.vz, mz * sp, a);
    }

    const jp = (inp & JUMP) !== 0, pp = (inp & PUNCH) !== 0, ss = (inp & SPIT) !== 0;
    if (!stunned && !p.fell) {
      if (jp && !p.lj && p.grounded) { p.vy = JUMP_V * (1 - 0.12 * fat); p.grounded = false; ev |= 1; }
      if (pp && !p.lp && p.punchCd <= 0) {
        // The lunge punch: the spring glove launches you forward, live the whole way.
        p.punchCd = 0.6; p.punchT = 0.24;
        p.vx = Math.sin(p.face) * 15; p.vz = Math.cos(p.face) * 15;
        ev |= 2;
      }
      if (ss && !p.ls && p.spitCd <= 0 && p.carried >= 1) { p.spitCd = 0.32; p.carried -= 1; ev |= 4; }
    }
    p.lj = jp; p.lp = pp; p.ls = ss;

    p.vy -= G * env.grav * DT;
    if (p.vy < -40) p.vy = -40;
    const prevY = p.y;
    p.x += p.vx * DT; p.z += p.vz * DT; p.y += p.vy * DT;

    // Level motion: the Lazy Susan carries you round; the Drain's flush drags you in.
    if (p.grounded || p.y <= 0.05) {
      if (L.w) { rotate(p, L.w * DT); p.face += L.w * DT; }
      if (L.flush && env.flush && !p.fell) {
        const d = Math.hypot(p.x, p.z) || 1, ux = p.x / d, uz = p.z / d;
        p.x += (-ux * 2.1 - uz * 3.2) * DT;
        p.z += (-uz * 2.1 + ux * 3.2) * DT;
      }
    }

    // Solid things: the pillar's side, the eight pigs, the outer wall.
    let d = Math.hypot(p.x, p.z);
    if (L.pillar && p.y < L.pillar.h - 0.05 && d < L.pillar.r + PR) {
      const k = (L.pillar.r + PR) / (d || 1);
      p.x *= k; p.z *= k; d = L.pillar.r + PR;
    }
    for (let i = 0; i < 8; i++) {
      const b = bankPos(i, env.rot);
      const dx = p.x - b[0], dz = p.z - b[1], bd = Math.hypot(dx, dz);
      if (bd < BANK_OBS + PR && bd > 0.0001) {
        const k = (BANK_OBS + PR) / bd;
        p.x = b[0] + dx * k; p.z = b[1] + dz * k;
      }
    }

    const gnd = groundAt(L, p.x, p.z);
    p.grounded = false;
    if (p.vy <= 0 && p.y <= gnd && prevY >= gnd - 0.35) { p.y = gnd; p.vy = 0; p.grounded = true; }
    if (!wasGrounded && p.grounded) ev |= 8;
    if (p.y < -5 && !p.fell) { p.fell = true; ev |= 16; }
    return ev;
  }

  // Items are deterministic from their spawn values: the host only sends spawn and
  // removal events, and every guest simulates the fall itself.
  // it.b: 0 rain, 1 burst (knocked loose), 2 spat projectile
  function stepItem(it, env) {
    const L = LEVELS[env.lv];
    if (it.arm > 0) it.arm -= DT;
    it.age += DT;
    if (it.rest) {
      it.restT += DT;
      if (L.w) rotate(it, L.w * DT);
      return;
    }
    const d = ITEM_DEF[it.t];
    it.vy = Math.max(it.vy - d.g * DT, -d.term);
    it.x += it.vx * DT; it.z += it.vz * DT;
    const prevY = it.y;
    it.y += it.vy * DT;
    const r = Math.hypot(it.x, it.z);
    if (r > R - 0.6) {
      const k = (R - 0.6) / r, nx = it.x / r, nz = it.z / r, out = it.vx * nx + it.vz * nz;
      it.x *= k; it.z *= k;
      if (out > 0) { it.vx -= 1.5 * out * nx; it.vz -= 1.5 * out * nz; }
    }
    const gnd = groundAt(L, it.x, it.z);
    if (it.vy <= 0 && it.y <= gnd && prevY >= gnd - 0.6) {
      it.y = gnd; it.vx = 0; it.vz = 0; it.vy = 0; it.rest = true; it.restT = 0;
      if (it.b === 2) it.b = 1;
      // Never come to rest inside a pig or a pillar's side where nobody can reach it.
      for (let i = 0; i < 8; i++) {
        const b = bankPos(i, env.rot), dx = it.x - b[0], dz = it.z - b[1], bd = Math.hypot(dx, dz);
        if (bd < BANK_OBS + 0.4) { const k = (BANK_OBS + 0.4) / (bd || 1); it.x = b[0] + dx * k; it.z = b[1] + dz * k; }
      }
    }
  }

  // Standing inside your own pig's circle: your home turf.
  function atHome(p, slot, rot) {
    const b = bankPos(slot, rot);
    return Math.hypot(p.x - b[0], p.z - b[1]) < BANK_ZONE && p.y < 1;
  }

  // Can a player standing at p reach item it? `reach` grows while sucking or magnetised.
  function canReach(p, it, reach) {
    const dx = it.x - p.x, dz = it.z - p.z;
    return dx * dx + dz * dz < reach * reach && it.y > p.y - 0.6 && it.y < p.y + 2.4;
  }

  return {
    DT, R, WALL, PR, BANK_R, BANK_OBS, BANK_ZONE, CAP, LEFT, RIGHT, UP, DOWN, JUMP, PUNCH, SPIT, SUCK,
    LEVELS, ITEM_DEF, T_ANVIL, T_BOX, T_JACK, bankMult, typeForValue, bankAngle, bankPos, spawnPos, groundAt, rotate,
    newPlayerState, stepPlayer, stepItem, canReach, atHome,
  };
})();
