// MouthCoin 3D: the authoritative room. It runs in the HOST player's browser.
// A match is three 2-minute levels; the best pig each level earns a star, plus a
// surprise bonus star. Most stars after three levels wins the match.
const Sim3 = (() => {
  'use strict';
  const S = Shared3, DT = S.DT;
  const QS = new URLSearchParams(location.search);
  const ROUND_TIME = Math.max(20, Number(QS.get('run')) || 120); // ?run=40 for quick tests
  const INTRO = 3, ROUND_RESULTS = 9, MATCH_RESULTS = 13;
  const MAX_PLAYERS = 8, BOT_FILL = 4, RESERVE_TICKS = 60 * 30;
  const SLOT_ORDER = [4, 0, 2, 6, 3, 5, 1, 7];
  const BOT_NAMES = ['GARY', 'CHUNK', 'MR TEETH', 'BEEF', 'KEVIN', 'SLOP', 'MOIST', 'GRANDMA', 'BIG TONY', 'NUGGET', 'GUMS', 'DENTURE'];
  const EV = { MONSOON: 1, MOON: 2, ANVIL: 4, FRENZY: 7, FLUSH: 8 };
  const ITEMS = { PENNY: 1, LOCK: 2, MAGNET: 3, TURBO: 4, MEGA: 5, GOLDEN: 6, AUDIT: 7, ROBIN: 8 };
  const BONUS = [['PUNCHIEST', 'hits'], ['BIGGEST VICTIM', 'lost'], ['MASTER THIEF', 'robbed'], ['GLUTTON', 'eaten'], ['SPITTER', 'spat']];
  const r2 = (v) => Math.round(v * 100) / 100;

  function cleanName(n) {
    const s = String(n || '').toUpperCase().replace(/[^A-Z0-9 !?._-]/g, '').trim().slice(0, 10);
    return s || 'MOUTH' + (10 + ((Math.random() * 90) | 0));
  }
  function freshStats() { return { hits: 0, lost: 0, robbed: 0, eaten: 0, spat: 0 }; }

  class Room {
    constructor(code, isPublic, bots, restore) {
      this.code = code;
      this.public = isPublic;
      this.bots = bots;
      this.players = new Map();
      this.reserved = new Map();
      this.items = new Map();
      this.nextId = 1;
      this.tick = 0;
      this.out = { sp: [], rm: [], fx: [] };
      this.hostSlot = -1;
      this.results = null;
      let round = 0;
      if (restore && restore.round >= 0 && restore.round < 3) round = restore.round;
      this.startRound(round, true);
      if (restore) {
        if (restore.phase === 0 && restore.timeLeft > 5) this.timeLeft = Math.min(ROUND_TIME, restore.timeLeft);
        for (const p of restore.players || []) {
          if (!(p.slot >= 0 && p.slot < MAX_PLAYERS)) continue;
          const keep = { bank: restore.phase === 0 ? p.bank | 0 : 0, wins: p.wins | 0, stars: p.stars | 0, total: p.total | 0 };
          if (p.bot) {
            const pl = this.addPlayer(p.name, null, p.slot);
            if (pl) Object.assign(pl, keep);
          } else this.reserved.set(p.slot, Object.assign({ name: p.name, until: RESERVE_TICKS }, keep));
        }
      }
    }

    get env() {
      return { lv: this.lv, rot: this.rot, grav: this.event && this.event.id === EV.MOON ? 0.45 : 1, flush: this.flushT > 0 };
    }

    // ------------------------------------------------------------ match flow
    startRound(round, quiet) {
      this.round = round;
      this.lv = round % S.LEVELS.length;
      this.phase = 0;
      this.timeLeft = ROUND_TIME;
      this.intro = INTRO;
      this.rot = 0;
      this.spawnAcc = 0;
      this.event = null;
      this.eventAt = ROUND_TIME * (0.45 + Math.random() * 0.15);
      this.eventDone = false;
      this.frenzy = false;
      this.boxT = 6 + Math.random() * 4;
      this.jackT = 14 + Math.random() * 8;
      this.flushT = 0;
      this.flushAt = ROUND_TIME - 22;
      this.results = null;
      this.items.clear();
      this.out.sp.length = 0;
      this.out.rm.length = 0;
      for (const r of this.reserved.values()) r.bank = 0;
      for (const pl of this.players.values()) this.resetPlayer(pl);
      if (!quiet) this.broadcast({ t: 'round', rd: round, lv: this.lv });
    }

    resetPlayer(pl) {
      pl.s = S.newPlayerState(pl.slot, this.rot);
      pl.s.lj = (pl.bits & S.JUMP) !== 0;
      pl.s.lp = (pl.bits & S.PUNCH) !== 0;
      pl.s.ls = (pl.bits & S.SPIT) !== 0;
      pl.bank = 0;
      pl.st = freshStats();
      pl.magnet = 0; pl.golden = 0; pl.mega = 0; pl.lock = 0; pl.rage = 0;
      pl.hist = []; for (let i = 0; i < 32; i++) pl.hist.push([pl.s.x, pl.s.y, pl.s.z]);
      pl.punchHits = null;
      pl.hitBy = -1; pl.hitAt = -1e9; pl.depMult = 0; pl.depFrac = 0; pl.depLoad = 0;
      pl.depT = 0; pl.depAcc = 0; pl.dep = false; pl.suckT = 0; pl.sipAcc = 0; pl.sip = -1; pl.alarmT = 0;
    }

    rankList() { return [...this.players.values()].sort((a, b) => b.bank - a.bank || a.slot - b.slot); }
    leader() { const l = this.rankList()[0]; return l && l.bank > 0 ? l : null; }

    endRound() {
      this.phase = 1;
      this.timeLeft = ROUND_RESULTS;
      this.event = null;
      this.flushT = 0;
      this.items.clear();
      this.out.sp.length = 0;
      this.out.rm.length = 0;
      const list = this.rankList();
      for (const pl of list) { pl.s.carried = 0; pl.total += pl.bank; } // unbanked money is worthless
      const win = list.length && list[0].bank > 0 ? list[0] : null;
      if (win) win.stars++;
      // The bonus star: a random category nobody knew was being judged.
      const cats = BONUS.filter((c) => list.some((p) => p.st[c[1]] > 0));
      let bonus = null;
      if (cats.length) {
        const c = cats[(Math.random() * cats.length) | 0];
        let best = null;
        for (const p of list) if (p.st[c[1]] > 0 && (!best || p.st[c[1]] > best.st[c[1]])) best = p;
        best.stars++;
        bonus = [c[0], best.slot, best.name, best.st[c[1]], c[1]];
      }
      this.results = {
        t: 'rres', rd: this.round, lv: this.lv,
        rank: list.map((p) => [p.slot, p.name, p.bank, p.stars]),
        win: win ? win.slot : -1, bonus,
      };
      this.broadcast(this.results);
      this.sendRoster();
    }

    endMatch() {
      this.phase = 2;
      this.timeLeft = MATCH_RESULTS;
      const list = [...this.players.values()].sort((a, b) => b.stars - a.stars || b.total - a.total || a.slot - b.slot);
      const win = list.length && list[0].stars > 0 ? list[0] : null;
      if (win) win.wins++;
      this.results = { t: 'mres', rank: list.map((p) => [p.slot, p.name, p.stars, p.total]), win: win ? win.slot : -1 };
      this.broadcast(this.results);
      for (const p of this.players.values()) { p.stars = 0; p.total = 0; }
      for (const r of this.reserved.values()) { r.stars = 0; r.total = 0; }
      this.sendRoster();
    }

    // ------------------------------------------------------------ players
    humans() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }
    freeSlot() { for (const s of SLOT_ORDER) if (!this.players.has(s) && !this.reserved.has(s)) return s; return -1; }

    addPlayer(name, conn, wantSlot) {
      let slot = -1, res = null;
      if (wantSlot != null && !this.players.has(wantSlot)) {
        if (!conn) slot = wantSlot;
        else {
          const r = this.reserved.get(wantSlot);
          if (r && r.name === name) { slot = wantSlot; res = r; }
        }
      }
      if (slot < 0) slot = this.freeSlot();
      if (slot < 0 && conn) {
        for (const p of this.players.values()) if (p.bot) { this.removePlayer(p.slot); break; }
        slot = this.freeSlot();
      }
      if (slot < 0 && conn) for (const s of SLOT_ORDER) if (!this.players.has(s)) { slot = s; break; }
      if (slot < 0) return null;
      this.reserved.delete(slot);
      const pl = {
        slot, name, conn, bot: !conn, wins: res ? res.wins : 0, stars: res ? res.stars : 0, total: res ? res.total : 0,
        q: [], bits: 0, ack: 0, lastSeq: 0, tokens: 0, starve: 0, heard: this.tick,
        ai: { cd: 0, tx: 0, tz: 0, mode: 0, modeT: 0, greed: 40 + Math.random() * 90, aggro: 0.02 + Math.random() * 0.035, jcd: 0, stuck: 0, lx: 0, lz: 0 },
      };
      this.resetPlayer(pl);
      if (res) pl.bank = res.bank;
      this.players.set(slot, pl);
      return pl;
    }

    removePlayer(slot) {
      const pl = this.players.get(slot);
      if (!pl) return;
      if (this.phase === 0) this.burst(pl.s.x, pl.s.y + 1, pl.s.z, pl.s.carried, 0, 0, 1);
      this.players.delete(slot);
    }

    fillBots() {
      const h = this.humans();
      const want = this.bots && h > 0 ? Math.max(0, BOT_FILL - h) : 0;
      const bots = [...this.players.values()].filter((p) => p.bot);
      while (bots.length > want) this.removePlayer(bots.pop().slot);
      let have = bots.length;
      while (have < want && this.freeSlot() >= 0) {
        const used = new Set([...this.players.values()].map((p) => p.name));
        const free = BOT_NAMES.filter((n) => !used.has(n));
        this.addPlayer(free[(Math.random() * free.length) | 0] || 'BOT', null);
        have++;
      }
    }

    roster() { return [...this.players.values()].map((p) => [p.slot, p.name, p.bot ? 1 : 0, p.wins, p.stars]); }
    broadcast(obj) { for (const pl of this.players.values()) if (pl.conn) pl.conn.send(obj); }
    sendRoster() { this.broadcast({ t: 'roster', r: this.roster(), h: this.hostSlot }); }

    onMsg(conn, m) {
      if (m.t === 'i') {
        const pl = conn.pl;
        if (!pl) return;
        pl.heard = this.tick;
        const s = m.s | 0;
        if (s > pl.lastSeq) { pl.lastSeq = s; pl.q.push({ s, b: m.b & 255 }); }
      } else if (m.t === 'k') { if (conn.pl) conn.pl.heard = this.tick; }
      else if (m.t === 'join') this.join(conn, m);
    }

    join(conn, m) {
      if (conn.pl) return;
      if (this.humans() >= MAX_PLAYERS) return conn.send({ t: 'err', msg: 'THAT ROOM IS FULL' });
      const want = Number.isInteger(m.slot) && m.slot >= 0 && m.slot < MAX_PLAYERS ? m.slot : null;
      const pl = this.addPlayer(cleanName(m.name), conn, want);
      if (!pl) return conn.send({ t: 'err', msg: 'THAT ROOM IS FULL' });
      conn.pl = pl;
      if (conn.local) this.hostSlot = pl.slot;
      this.fillBots();
      conn.send({
        t: 'joined', code: this.code, slot: pl.slot, r: this.roster(), h: this.hostSlot,
        ph: this.phase, tl: r2(this.timeLeft), rd: this.round, lv: this.lv, results: this.results, run: ROUND_TIME,
        pub: this.public ? 1 : 0, bots: this.bots ? 1 : 0,
      });
      const all = this.fullItems();
      for (let i = 0; i < all.length; i += 50) conn.send({ t: 'items', a: all.slice(i, i + 50) });
      this.sendRoster();
    }

    leave(conn) {
      const pl = conn.pl;
      if (!pl) return;
      conn.pl = null;
      if (this.players.get(pl.slot) === pl) {
        this.removePlayer(pl.slot);
        this.reserved.set(pl.slot, { name: pl.name, bank: pl.bank, wins: pl.wins, stars: pl.stars, total: pl.total, until: this.tick + RESERVE_TICKS });
      }
      this.fillBots();
      this.sendRoster();
    }

    // ------------------------------------------------------------ items
    addItem(t, x, y, z, vx, vy, vz, v, b, arm, o) {
      x = r2(x); y = r2(y); z = r2(z); vx = r2(vx); vy = r2(vy); vz = r2(vz);
      const it = { id: this.nextId++, t, x, y, z, vx, vy, vz, v, b, arm, o: o == null ? -1 : o, rest: false, restT: 0, age: 0 };
      this.items.set(it.id, it);
      this.out.sp.push([it.id, t, x, y, z, vx, vy, vz, v, b, arm, it.o]);
      return it;
    }
    killItem(it, by) { this.items.delete(it.id); this.out.rm.push([it.id, by]); }

    // Throws `amount` dollars into the air as loose pickups. (dx, dz) biases the direction.
    burst(x, y, z, amount, dx, dz, power) {
      if (amount <= 0) return;
      power = power || 1;
      const n = Math.max(1, Math.min(14, Math.ceil(amount / 10), amount));
      const base = Math.floor(amount / n), rem = amount % n;
      for (let i = 0; i < n; i++) {
        const v = base + (i < rem ? 1 : 0), a = Math.random() * Math.PI * 2, sp = (2 + Math.random() * 4) * power;
        this.addItem(S.typeForValue(v), x, y, z, Math.cos(a) * sp + dx * 3, (6 + Math.random() * 5) * power, Math.sin(a) * sp + dz * 3, v, 1, 0.35);
      }
    }

    randomSpot(margin) {
      const L = S.LEVELS[this.lv];
      const inner = L.pillar ? L.pillar.r + 0.4 : L.hole ? L.hole + 0.8 : 0;
      const outer = S.BANK_R - S.BANK_ZONE + 0.6 - (margin || 0);
      const r = Math.sqrt(inner * inner + Math.random() * (outer * outer - inner * inner)), a = Math.random() * Math.PI * 2;
      return [Math.cos(a) * r, Math.sin(a) * r];
    }

    spawnRain(mult) {
      this.spawnAcc += (1.8 + 0.6 * this.players.size) * mult * DT;
      while (this.spawnAcc >= 1) {
        this.spawnAcc--;
        if (this.items.size >= 260) continue;
        const p = this.randomSpot();
        const anvilP = this.event && this.event.id === EV.ANVIL ? 0.35 : 0.03;
        if (Math.random() < anvilP) { this.addItem(S.T_ANVIL, p[0], 30, p[1], 0, 0, 0, 0, 0, 0); continue; }
        const r = Math.random();
        const t = r < 0.6 ? 0 : r < 0.86 ? 1 : r < 0.97 ? 2 : 3;
        this.addItem(t, p[0], 16 + Math.random() * 4, p[1], 0, -2, 0, S.ITEM_DEF[t].val, 0, 0);
      }
      if ((this.jackT -= DT) <= 0) {
        this.jackT = 22 + Math.random() * 8;
        const p = this.randomSpot(1.5);
        this.addItem(S.T_JACK, p[0], 20, p[1], 0, 0, 0, 100, 0, 0);
        this.out.fx.push(['j', r2(p[0]), r2(p[1])]);
      }
      if ((this.boxT -= DT) <= 0) {
        this.boxT = 9 + Math.random() * 5;
        let boxes = 0;
        for (const it of this.items.values()) if (it.t === S.T_BOX) boxes++;
        if (boxes < 2) { const p = this.randomSpot(1); this.addItem(S.T_BOX, p[0], 17, p[1], 0, 0, 0, 0, 0, 0); }
      }
    }

    stepItems() {
      const env = this.env;
      for (const it of this.items.values()) {
        S.stepItem(it, env);
        if (it.y < -6) { this.killItem(it, -1); continue; }
        if (it.t === S.T_ANVIL) {
          if (it.rest) { this.killItem(it, -1); continue; }
          for (const pl of this.players.values()) {
            const p = pl.s;
            if (p.inv > 0 || p.fell) continue;
            const dx = p.x - it.x, dz = p.z - it.z;
            if (dx * dx + dz * dz > 1.3 * 1.3 || it.y > p.y + 2.2 || it.y < p.y - 0.2) continue;
            const drop = Math.ceil(p.carried * 0.5);
            p.carried -= drop; p.stun = 1.2; p.inv = 1.6; p.vy = 3; p.vx = 0; p.vz = 0;
            pl.st.lost += drop; pl.suckT = 0;
            this.burst(p.x, p.y + 1, p.z, drop, 0, 0, 1);
            this.out.fx.push(['b', pl.slot, r2(p.x), r2(p.y), r2(p.z), drop]);
          }
          continue;
        }
        if (it.rest && it.restT > (it.t === S.T_JACK ? 15 : 10)) { this.killItem(it, -1); continue; }
        if (it.b === 2) { this.spitHit(it); if (!this.items.has(it.id)) continue; }
        if (it.arm > 0) continue;
        let best = null, bd = 1e9;
        for (const pl of this.players.values()) {
          const p = pl.s;
          if (p.stun > 0 || p.fell) continue;
          if (it.t !== S.T_BOX && pl.golden <= 0 && p.carried >= S.CAP) continue;
          const reach = pl.magnet > 0 ? 3.6 : p.suck ? 3.0 : 1.15;
          if (!S.canReach(p, it, reach)) continue;
          const dd = Math.hypot(p.x - it.x, p.z - it.z);
          if (dd < bd) { best = pl; bd = dd; }
        }
        if (!best) continue;
        this.killItem(it, best.slot);
        if (it.t === S.T_BOX) this.openBox(best);
        else {
          const v = it.v * (best.golden > 0 ? 2 : 1);
          best.s.carried += v;
          best.st.eaten += v;
        }
      }
    }

    spitHit(it) {
      for (const pl of this.players.values()) {
        if (pl.slot === it.o) continue;
        const p = pl.s;
        if (p.inv > 0 || p.fell) continue;
        const dx = p.x - it.x, dz = p.z - it.z, dy = p.y + 0.9 - it.y;
        if (dx * dx + dz * dz + dy * dy > 1.1 * 1.1) continue;
        const sp = Math.hypot(it.vx, it.vz) || 1, nx = it.vx / sp, nz = it.vz / sp;
        const drop = Math.ceil(p.carried * 0.12);
        p.carried -= drop;
        p.stun = 0.3; p.inv = 0.5; p.vx = nx * 8; p.vz = nz * 8; p.vy = 4; p.grounded = false;
        pl.suckT = 0; pl.st.lost += drop;
        if (pl.rage < 3 && ++pl.rage === 3) this.out.fx.push(['r', pl.slot]);
        const by = this.players.get(it.o);
        if (by) by.st.hits++;
        this.killItem(it, -1);
        this.addItem(0, it.x, it.y, it.z, -nx * 2, 5, -nz * 2, it.v, 1, 0.3);
        this.burst(p.x, p.y + 1, p.z, drop, nx, nz, 1);
        this.out.fx.push(['k', it.o, pl.slot, r2(p.x), r2(p.y + 1), r2(p.z), drop]);
        return;
      }
    }

    // ------------------------------------------------------------ actions
    humanTick(pl, env) {
      const q = pl.q;
      if (pl.tokens < 8) pl.tokens++;
      while (q.length > 12) { const i = q.shift(); pl.ack = i.s; pl.bits = i.b; }
      let n = 0;
      while (q.length && n < 3 && pl.tokens > 0) {
        const i = q.shift();
        pl.ack = i.s; pl.bits = i.b; pl.tokens--; n++;
        this.stepPlayer(pl, i.b, env);
      }
      if (n) pl.starve = 0;
      else if (++pl.starve > 6) { pl.bits = 0; this.stepPlayer(pl, 0, env); }
    }

    stepPlayer(pl, bits, env) {
      const ev = S.stepPlayer(pl.s, bits, env);
      if (ev & 2) { pl.punchHits = new Set(); pl.punchHome = S.atHome(pl.s, pl.slot, this.rot); }
      if (pl.s.punchT > 0 && pl.punchHits) this.punchCheck(pl);
      if (ev & 4) this.spit(pl);
      if (ev & 16) this.fellOff(pl);
    }

    // Where o was `ago` ticks back (for judging a human's punch against what they saw).
    past(o, ago) { return o.hist[((this.tick - ago) % 32 + 32) % 32]; }

    // Runs every tick while a lunge is live. Anyone the glove (or your body) ploughs
    // into gets hit once per punch. Humans see everyone else ~100-300ms in the past
    // depending on their connection, so we also test where targets were back then.
    punchCheck(pl) {
      const p = pl.s, fx = Math.sin(p.face), fz = Math.cos(p.face);
      // Home turf: inside your own pig's circle the glove is huge and hits much harder.
      const home = !!pl.punchHome;
      const GR = home ? 2.75 : 2.0, BR = home ? 1.85 : 1.45;
      const gx = p.x + fx * (home ? 1.5 : 1.15), gz = p.z + fz * (home ? 1.5 : 1.15);
      const lags = pl.bot ? [0] : [0, 5, 10, 15, 20];
      const lead = this.leader();
      for (const o of this.players.values()) {
        if (o === pl || pl.punchHits.has(o.slot)) continue;
        const q = o.s;
        if (q.inv > 0 || q.fell) continue;
        let hit = false;
        for (const lag of lags) {
          const h = lag ? this.past(o, lag) : [q.x, q.y, q.z];
          if (Math.abs(h[1] - p.y) > 1.9) continue;
          if (Math.hypot(h[0] - gx, h[2] - gz) < GR || Math.hypot(h[0] - p.x, h[2] - p.z) < BR) { hit = true; break; }
        }
        if (!hit) continue;
        pl.punchHits.add(o.slot);
        const revenge = pl.rage >= 3, mega = pl.mega > 0 || revenge, bounty = lead === o;
        // Bully block: the same attacker gets no money from you twice within 3 seconds.
        const bully = o.hitBy === pl.slot && this.tick - o.hitAt < 180 && !mega;
        const drop = this.phase === 0 && !bully ? Math.ceil(q.carried * (mega ? 1 : home ? 0.6 : bounty ? 0.5 : 0.35)) : 0;
        // Knock them away from you; the fuller their mouth, the further they fly.
        let kx = q.x - p.x + fx, kz = q.z - p.z + fz;
        const kd = Math.hypot(kx, kz) || 1; kx /= kd; kz /= kd;
        const fat = Math.min(1, q.carried / S.CAP);
        const k = (mega ? 21 : 10 + 7 * fat) * (home ? 1.45 : 1);
        q.carried -= drop;
        q.stun = mega ? 1.1 : home ? 0.9 : 0.7; q.inv = 1.0; q.punchT = 0;
        q.vx = kx * k; q.vz = kz * k; q.vy = mega ? 8 : 5.5; q.grounded = false;
        o.suckT = 0;
        o.hitBy = pl.slot; o.hitAt = this.tick;
        if (o.rage < 3 && ++o.rage === 3) this.out.fx.push(['r', o.slot]);
        if (mega) { if (revenge) pl.rage = 0; else pl.mega--; }
        p.vx *= 0.25; p.vz *= 0.25; // the lunge stops on impact
        this.burst(q.x, q.y + 1, q.z, drop, kx, kz, 1);
        pl.st.hits++; o.st.lost += drop;
        this.out.fx.push(['h', pl.slot, o.slot, r2(q.x), r2(q.y + 1), r2(q.z), drop, (mega ? 1 : 0) | (bounty ? 2 : 0) | (bully ? 4 : 0) | (revenge ? 8 : 0) | (home ? 16 : 0)]);
      }
    }

    spit(pl) {
      const p = pl.s, fx = Math.sin(p.face), fz = Math.cos(p.face);
      pl.st.spat++;
      this.addItem(0, p.x + fx * 0.9, p.y + 1.2, p.z + fz * 0.9, fx * 21 + p.vx * 0.3, 3, fz * 21 + p.vz * 0.3, 1, 2, 0.25, pl.slot);
    }

    fellOff(pl) {
      const p = pl.s, lost = p.carried;
      const L = S.LEVELS[this.lv];
      const drain = !!L.hole && Math.hypot(p.x, p.z) < L.hole + 1;
      const by = this.tick - pl.hitAt < 300 ? this.players.get(pl.hitBy) : null;
      let stolen = 0;
      if (by && by !== pl && lost > 0) {
        stolen = Math.min(Math.ceil(lost * 0.25), by.golden > 0 ? lost : Math.max(0, S.CAP - by.s.carried));
        by.s.carried += stolen; by.st.robbed += stolen;
      }
      p.carried = 0;
      pl.st.lost += lost;
      this.rainBack(lost - stolen);
      this.out.fx.push(['d', pl.slot, lost, by ? by.slot : -1, drain ? 0 : 1, stolen]);
      pl.hitBy = -1;
      const sp = S.spawnPos(pl.slot, this.rot);
      Object.assign(p, { x: sp[0], y: 7, z: sp[1], vx: 0, vy: 0, vz: 0, fell: false, stun: 0.4, inv: 2, grounded: false });
    }

    rainBack(amount) {
      if (amount <= 0 || this.phase !== 0) return;
      const n = Math.max(1, Math.min(10, Math.ceil(amount / 10)));
      const base = Math.floor(amount / n), rem = amount % n;
      for (let i = 0; i < n; i++) {
        const v = base + (i < rem ? 1 : 0), sp = this.randomSpot();
        if (v > 0) this.addItem(S.typeForValue(v), sp[0], 15 + Math.random() * 5, sp[1], 0, -2, 0, v, 0, 0);
      }
    }

    // Banking at your own pig, siphoning at someone else's.
    banks(frenzy) {
      for (const pl of this.players.values()) {
        const p = pl.s;
        if (pl.magnet > 0) pl.magnet -= DT;
        if (pl.golden > 0) pl.golden -= DT;
        if (pl.lock > 0) pl.lock -= DT;
        if (pl.alarmT > 0) pl.alarmT -= DT;
        pl.dep = false;
        pl.sip = -1;
        if (!p.grounded || p.stun > 0 || p.fell) { this.endDeposit(pl); pl.depT = 0; pl.suckT = 0; continue; }
        let at = -1, bd = 1e9;
        for (let i = 0; i < 8; i++) {
          const b = S.bankPos(i, this.rot), d = Math.hypot(p.x - b[0], p.z - b[1]);
          if (d < S.BANK_ZONE && d < bd) { bd = d; at = i; }
        }
        if (at === pl.slot && p.carried > 0) {
          if (!pl.depMult) { pl.depMult = S.bankMult(p.carried); pl.depLoad = 0; pl.depFrac = 0; } // locked in when you arrive
          pl.depT += DT;
          pl.depAcc += (70 + Math.min(1, pl.depT / 1.2) * 280) * DT;
          const n = Math.min(p.carried, Math.floor(pl.depAcc));
          if (n > 0) {
            pl.depAcc -= n; p.carried -= n;
            pl.depFrac += n * pl.depMult;
            const add = Math.floor(pl.depFrac);
            pl.depFrac -= add; pl.bank += add; pl.depLoad += n;
          }
          pl.dep = true;
          if (p.carried === 0) this.endDeposit(pl);
        } else { this.endDeposit(pl); pl.depT = 0; pl.depAcc = 0; }
        const owner = at >= 0 && at !== pl.slot ? this.players.get(at) : null;
        if (p.suck && owner && owner.bank > 0 && owner.lock <= 0 && (pl.golden > 0 || p.carried < S.CAP)) {
          pl.suckT += DT;
          pl.sip = at;
          pl.sipAcc += (5 + Math.min(1, pl.suckT / 2.5) * 17) * (frenzy ? 2 : 1) * DT;
          let n = Math.min(owner.bank, Math.floor(pl.sipAcc));
          if (pl.golden <= 0) n = Math.min(n, S.CAP - p.carried);
          if (n > 0) {
            pl.sipAcc -= n; owner.bank -= n; p.carried += n; pl.st.robbed += n;
            if (owner.alarmT <= 0) { owner.alarmT = 1.2; this.out.fx.push(['s', pl.slot, at]); }
          }
        } else { pl.suckT = 0; pl.sipAcc = 0; }
      }
    }

    endDeposit(pl) {
      if (!pl.depMult) return;
      if (pl.depMult > 1 && pl.depLoad >= 10) this.out.fx.push(['m', pl.slot, pl.depMult, pl.depLoad, Math.floor(pl.depLoad * pl.depMult)]);
      pl.depMult = 0; pl.depLoad = 0; pl.depFrac = 0;
    }

    // Mystery box: what you get depends on how badly you're doing (Mario Kart rules).
    openBox(pl) {
      const list = this.rankList(), n = list.length, rank = list.indexOf(pl);
      const f = n > 1 ? rank / (n - 1) : 0.5;
      const lead = this.leader();
      const canHit = lead && lead !== pl && lead.bank >= 40;
      const W = [
        [ITEMS.PENNY, f < 0.2 && n > 1 ? 5 : 0],
        [ITEMS.LOCK, (1 - f) * 2.5],
        [ITEMS.MAGNET, 3],
        [ITEMS.TURBO, 2.5],
        [ITEMS.MEGA, 1 + 2 * f],
        [ITEMS.GOLDEN, f * 3],
        [ITEMS.AUDIT, canHit && f >= 0.5 ? 5 * f : 0],
        [ITEMS.ROBIN, canHit && f > 0.99 && n >= 3 ? 3 : 0],
      ];
      let sum = 0;
      for (const w of W) sum += w[1];
      let r = Math.random() * sum, id = ITEMS.MAGNET;
      for (const w of W) { if ((r -= w[1]) < 0) { id = w[0]; break; } }
      let extra = 0, target = -1;
      switch (id) {
        case ITEMS.PENNY: pl.s.carried += 1; break;
        case ITEMS.LOCK: pl.lock = 15; break;
        case ITEMS.MAGNET: pl.magnet = 10; break;
        case ITEMS.TURBO: pl.s.turbo = 8; break;
        case ITEMS.MEGA: pl.mega = 3; break;
        case ITEMS.GOLDEN: pl.golden = 10; break;
        case ITEMS.AUDIT: {
          // Shake 30% of the leader's pig all over the middle of the arena.
          extra = Math.ceil(lead.bank * 0.3); target = lead.slot;
          lead.bank -= extra;
          const b = S.bankPos(lead.slot, this.rot), d = Math.hypot(b[0], b[1]);
          this.burst(b[0], 3, b[1], extra, -b[0] / d * 1.6, -b[1] / d * 1.6, 1.5);
          break;
        }
        case ITEMS.ROBIN:
          extra = Math.ceil(lead.bank * 0.2); target = lead.slot;
          lead.bank -= extra; pl.bank += extra;
          break;
      }
      this.out.fx.push(['x', pl.slot, id, target, extra]);
    }

    // ------------------------------------------------------------ bots
    botThink(pl) {
      const p = pl.s, ai = pl.ai, L = S.LEVELS[this.lv];
      let bits = 0;
      if (--ai.cd <= 0) {
        ai.cd = 8 + ((Math.random() * 10) | 0);
        if (ai.mode === 1 && p.carried === 0) { ai.mode = 0; ai.greed = 30 + Math.random() * 110; }
        if (this.phase === 0 && (p.carried >= Math.min(ai.greed, S.CAP - 5) || (this.timeLeft < 10 && p.carried > 0))) ai.mode = 1;
        if (ai.mode === 2 && ((ai.modeT -= ai.cd * DT) <= 0 || p.carried >= S.CAP - 5)) ai.mode = 1;
        if (ai.mode === 0 && this.phase === 0 && Math.random() < 0.04) {
          let rich = null;
          for (const o of this.players.values()) if (o !== pl && o.bank > 120 && o.lock <= 0 && (!rich || o.bank > rich.bank)) rich = o;
          if (rich) { ai.mode = 2; ai.modeT = 4 + Math.random() * 4; ai.sip = rich.slot; }
        }
        if (ai.mode === 1 || ai.mode === 2) {
          const s = ai.mode === 1 ? pl.slot : ai.sip, b = S.bankPos(s, this.rot), d = Math.hypot(b[0], b[1]);
          ai.tx = b[0] - b[0] / d * 2.2; ai.tz = b[1] - b[1] / d * 2.2;
        } else {
          let best = null, bs = 0;
          for (const it of this.items.values()) {
            if (it.t === S.T_ANVIL || it.b === 2 || it.y > 6) continue;
            const d = Math.hypot(it.x - p.x, it.z - p.z) + Math.max(0, it.y - 1) * 2;
            const sc = (it.t === S.T_BOX ? 60 : it.v + 3) / (d + 4) * (it.t === S.T_JACK && p.carried > S.CAP - 100 ? 0 : 1);
            if (sc > bs) { bs = sc; best = it; }
          }
          if (best) { ai.tx = best.x; ai.tz = best.z; ai.ty = best.y; }
          else if (Math.random() < 0.2) { const s = this.randomSpot(); ai.tx = s[0]; ai.tz = s[1]; ai.ty = 0; }
        }
      }
      let dx = ai.tx - p.x, dz = ai.tz - p.z;
      // Don't walk into the drain.
      // Don't walk off the edge.
      { const d = Math.hypot(p.x, p.z) || 1; if (d > S.R - 2.4) { dx -= p.x / d * 10; dz -= p.z / d * 10; } }
      if (L.hole) {
        const d = Math.hypot(p.x, p.z);
        if (d < L.hole + 1.6) { dx += p.x / d * 6; dz += p.z / d * 6; }
        else if (d < L.hole + 3 && (p.x * dx + p.z * dz) < 0) { dx += -p.z; dz += p.x; }
      }
      const ad = Math.hypot(dx, dz);
      if (ad > 0.5) {
        if (dx > ad * 0.38) bits |= S.RIGHT; else if (dx < -ad * 0.38) bits |= S.LEFT;
        if (dz > ad * 0.38) bits |= S.DOWN; else if (dz < -ad * 0.38) bits |= S.UP;
      }
      if (ai.mode === 2 && ad < 1.2) bits = S.SUCK;
      // Unstick: hop when we're trying to move but not getting anywhere.
      const moved = Math.hypot(p.x - ai.lx, p.z - ai.lz);
      ai.lx = p.x; ai.lz = p.z;
      ai.stuck = bits & 15 && moved < 0.02 ? ai.stuck + 1 : 0;
      if (--ai.jcd <= 0 && p.grounded && ((ai.ty || 0) > p.y + 0.8 && ad < 3 || ai.stuck > 12)) { bits |= S.JUMP; ai.jcd = 30; }

      if (p.stun <= 0 && this.phase === 0) {
        const fx = Math.sin(p.face), fz = Math.cos(p.face);
        for (const o of this.players.values()) {
          if (o === pl || o.s.inv > 0) continue;
          const ox = o.s.x - p.x, oz = o.s.z - p.z, od = Math.hypot(ox, oz);
          const nearEdge = Math.hypot(o.s.x, o.s.z) > S.R - 4;
          const worth = o.s.carried >= 12 || pl.rage >= 3 || nearEdge;
          if (p.punchCd <= 0 && od < 3.2 && worth && !(o.hitBy === pl.slot && this.tick - o.hitAt < 180) && Math.random() < ai.aggro * (o.s.carried >= 60 || nearEdge ? 3 : 1)) {
            bits = (bits & ~15) | (ox > 0.4 ? S.RIGHT : ox < -0.4 ? S.LEFT : 0) | (oz > 0.4 ? S.DOWN : oz < -0.4 ? S.UP : 0) | S.PUNCH;
            break;
          }
          if (p.spitCd <= 0 && p.carried > 8 && o.s.carried >= 25 && od < 9 && od > 3 && (ox * fx + oz * fz) / od > 0.95 && Math.random() < 0.006) { bits |= S.SPIT; break; }
        }
      }
      return bits;
    }

    // ------------------------------------------------------------ events
    tickEvents() {
      const L = S.LEVELS[this.lv];
      if (this.event && (this.event.t -= DT) <= 0) this.event = null;
      if (!this.eventDone && this.timeLeft < this.eventAt) {
        this.eventDone = true;
        const id = [EV.MONSOON, EV.MOON, EV.ANVIL][(Math.random() * 3) | 0];
        this.event = { id, t: 12 };
        this.out.fx.push(['e', id]);
      }
      if (!this.frenzy && this.timeLeft <= 20) { this.frenzy = true; this.out.fx.push(['e', EV.FRENZY]); }
      if (L.flush) {
        if (this.flushT > 0) this.flushT -= DT;
        else if (this.timeLeft < this.flushAt && this.timeLeft > 6) {
          this.flushT = 5.5;
          this.flushAt = this.timeLeft - 22 - Math.random() * 8;
          this.out.fx.push(['e', EV.FLUSH]);
        }
      }
    }

    housekeeping() {
      for (const [slot, r] of this.reserved) if (this.tick > r.until) this.reserved.delete(slot);
      for (const pl of [...this.players.values()]) {
        if (pl.bot || pl.conn.local || this.tick - pl.heard < 900) continue;
        const c = pl.conn;
        this.leave(c);
        if (c.kick) c.kick();
      }
    }

    step() {
      this.tick++;
      const L = S.LEVELS[this.lv];
      const env = this.env;
      for (const pl of this.players.values()) {
        if (pl.bot) this.stepPlayer(pl, this.botThink(pl), env);
        else this.humanTick(pl, env);
      }
      for (const pl of this.players.values()) { const h = pl.hist[this.tick % 32]; h[0] = pl.s.x; h[1] = pl.s.y; h[2] = pl.s.z; }
      if (this.tick % 60 === 0) this.housekeeping();
      if (this.phase === 0) {
        if (this.intro > 0) this.intro -= DT;
        else {
          this.timeLeft -= DT;
          if (L.w) this.rot += L.w * DT;
          this.banks(this.frenzy);
          let mult = this.frenzy ? 2 : 1;
          if (this.event && this.event.id === EV.MONSOON) mult *= 3;
          this.spawnRain(mult);
          this.tickEvents();
          this.stepItems();
          if (this.timeLeft <= 0) this.endRound();
        }
      } else if ((this.timeLeft -= DT) <= 0) {
        if (this.phase === 1 && this.round < S.LEVELS.length - 1) this.startRound(this.round + 1);
        else if (this.phase === 1) this.endMatch();
        else this.startRound(0);
      }
      if (this.tick % 2 === 0) this.snapshot();
    }

    snapshot() {
      const ps = [];
      for (const pl of this.players.values()) {
        const p = pl.s;
        const fl = (p.grounded ? 1 : 0) | (p.stun > 0 ? 2 : 0) | (p.punchT > 0 ? 4 : 0) | (p.inv > 0 ? 8 : 0) | (pl.dep ? 16 : 0) |
          (p.suck ? 32 : 0) | (pl.sip >= 0 ? 64 : 0) | (pl.lock > 0 ? 128 : 0) | (pl.magnet > 0 ? 256 : 0) | (pl.golden > 0 ? 512 : 0) |
          (pl.mega > 0 ? 1024 : 0) | (p.turbo > 0 ? 2048 : 0) | (pl.rage >= 3 ? 4096 : 0) | (S.atHome(p, pl.slot, this.rot) ? 8192 : 0);
        ps.push([pl.slot, r2(p.x), r2(p.y), r2(p.z), r2(p.face), fl, p.carried, pl.bank, pl.stars, pl.rage]);
      }
      const out = this.out;
      this.out = { sp: [], rm: [], fx: [] };
      const base = {
        t: 's', k: this.tick, ph: this.phase, tl: r2(this.timeLeft), rd: this.round, lv: this.lv, rot: Math.round(this.rot * 10000) / 10000,
        it: this.phase === 0 && this.intro > 0 ? r2(this.intro) : 0,
        ev: this.event ? [this.event.id, r2(this.event.t)] : 0, fz: this.frenzy ? 1 : 0, fl: this.flushT > 0 ? 1 : 0,
        p: ps, sp: out.sp, rm: out.rm, fx: out.fx,
      };
      for (const pl of this.players.values()) {
        if (!pl.conn) continue;
        const p = pl.s;
        base.me = [pl.ack, p.x, p.y, p.z, p.vx, p.vy, p.vz, p.face, p.grounded ? 1 : 0, p.stun, p.inv, p.punchCd, p.punchT, p.spitCd,
          p.lj ? 1 : 0, p.lp ? 1 : 0, p.ls ? 1 : 0, p.carried, p.turbo, p.fell ? 1 : 0];
        pl.conn.send(Object.assign({}, base));
      }
    }

    fullItems() {
      const a = [];
      for (const it of this.items.values()) {
        a.push([it.id, it.t, r2(it.x), r2(it.y), r2(it.z), it.vx, r2(it.vy), it.vz, it.v, it.b, r2(Math.max(0, it.arm)), it.o, it.rest ? 1 : 0, r2(it.restT), r2(it.age)]);
      }
      return a;
    }
  }

  return { Room, ROUND_TIME, EV, ITEMS };
})();
