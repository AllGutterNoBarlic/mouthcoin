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
  const EV = { MONSOON: 1, MOON: 2, ANVIL: 4, FRENZY: 7, FLUSH: 8, MOUTH: 9, DISCO: 10, BIGHEAD: 11, GULLS: 12 };
  const ROUNDS = 3, MINIGAME = 13;
  // Slot machine symbols: coin, pig, anvil, mouth, lemon
  const REEL_W = [3, 2, 2, 2, 3];
  let pendingTeams = false; // set by the menu before creating a room
  const ITEMS = { PENNY: 1, LOCK: 2, MAGNET: 3, TURBO: 4, MEGA: 5, GOLDEN: 6, AUDIT: 7, ROBIN: 8 };
  const BONUS = [['PUNCHIEST', 'hits'], ['BIGGEST VICTIM', 'lost'], ['MASTER THIEF', 'robbed'], ['GLUTTON', 'eaten'], ['SPITTER', 'spat']];
  const r2 = (v) => Math.round(v * 100) / 100;
  // Pig upgrades, bought with banked money while standing at your pig (keys 1-3).
  const UPG = { 1: { name: 'SPIKES', cost: 120 }, 2: { name: 'FENCE', cost: 180 }, 3: { name: 'CANNON', cost: 250 } };
  const FENCE_TIME = 20;
  const HOLD_MAX = 1.7;  // seconds you can carry someone before they slip free
  const MASH_FREE = 5;  // button presses to wriggle out
  const GRAB_IMMUNE = 150; // ticks you can't be grabbed again after a grab ends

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
      this.teams = !isPublic && (restore ? !!restore.teams : pendingTeams);
      this.order = this.pickLevels();
      let round = 0;
      if (restore && restore.round >= 0 && restore.round < ROUNDS) round = restore.round;
      if (restore && restore.lv >= 0 && restore.lv < S.LEVELS.length) this.order[round] = restore.lv;
      this.startRound(round, true);
      if (restore) {
        if (restore.phase === 0 && restore.timeLeft > 5) this.timeLeft = Math.min(ROUND_TIME, restore.timeLeft);
        for (const p of restore.players || []) {
          if (!(p.slot >= 0 && p.slot < MAX_PLAYERS)) continue;
          const keep = { bank: restore.phase === 0 ? p.bank | 0 : 0, wins: p.wins | 0, stars: p.stars | 0, total: p.total | 0, team: p.team >= 0 ? p.team : -1 };
          if (p.bot) {
            const pl = this.addPlayer(p.name, null, p.slot);
            if (pl) Object.assign(pl, keep);
          } else this.reserved.set(p.slot, Object.assign({ name: p.name, until: RESERVE_TICKS }, keep));
        }
      }
    }

    get env() {
      let fence = 0;
      for (const pl of this.players.values()) if (pl.fenceT > 0) fence |= 1 << pl.slot;
      let tm = null;
      if (this.teams) { tm = [-1, -1, -1, -1, -1, -1, -1, -1]; for (const pl of this.players.values()) tm[pl.slot] = pl.team; }
      return { lv: this.lv, rot: this.rot, grav: this.event && this.event.id === EV.MOON ? 0.45 : 1, flush: this.flushT > 0, fence, tm, tilt: this.tilt, mo: this.mouth.mo };
    }

    // Three different levels per match, in a random order.
    pickLevels() {
      const all = S.LEVELS.map((_, i) => i);
      for (let i = all.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [all[i], all[j]] = [all[j], all[i]]; }
      return all.slice(0, ROUNDS);
    }
    mate(a, b) { return this.teams && a !== b && a.team >= 0 && a.team === b.team; }
    teamOf(slot) { const p = this.players.get(slot); return p ? p.team : -1;
    }

    // ------------------------------------------------------------ match flow
    startRound(round, quiet) {
      this.round = round;
      if (round === 0 && !quiet) this.order = this.pickLevels();
      this.lv = this.order[round];
      S.setLevel(this.lv);
      this.tilt = [0, 0];
      this.mouth = { st: 0, t: 9 + Math.random() * 4, mo: 0 };
      this.slots = { st: 0, t: 0, by: -1, reels: [4, 4, 4], cd: 0 };
      this.mg = null;
      this.gulls = [];
      this.gullId = 1;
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
      if (!quiet) this.broadcast({ t: 'round', rd: round, lv: this.lv, order: this.order });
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
      pl.upg = 0; pl.fenceT = 0; pl.cannonT = 2; pl.spikeT = 0; pl.holdT = 0; pl.heldBy = -1; pl.holdee = -1; pl.mash = 0; pl.prevBits = 0; pl.tauntT = 0; pl.punchPow = 0;
      pl.depT = 0; pl.depAcc = 0; pl.dep = false; pl.suckT = 0; pl.sipAcc = 0; pl.sip = -1; pl.alarmT = 0; pl.pulled = false;
      pl.s.team = pl.team;
    }

    rankList() { return [...this.players.values()].sort((a, b) => b.bank - a.bank || a.slot - b.slot); }
    leader() { const l = this.rankList()[0]; return l && l.bank > 0 ? l : null; }

    endRound() {
      for (const pl of this.players.values()) this.releaseHolds(pl);
      this.phase = 1;
      this.timeLeft = ROUND_RESULTS;
      this.event = null;
      this.flushT = 0;
      this.items.clear();
      this.out.sp.length = 0;
      this.out.rm.length = 0;
      const list = this.rankList();
      for (const pl of list) { pl.s.carried = 0; pl.total += pl.bank; } // unbanked money is worthless
      let win = null, totals = null, tw = -1;
      if (this.teams) {
        totals = [0, 0];
        for (const p of list) if (p.team >= 0) totals[p.team] += p.bank;
        tw = totals[0] > totals[1] ? 0 : totals[1] > totals[0] ? 1 : -1;
        if (tw >= 0) for (const p of list) if (p.team === tw) p.stars++;
      } else {
        win = list.length && list[0].bank > 0 ? list[0] : null;
        if (win) win.stars++;
      }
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
        win: win ? win.slot : -1, bonus, totals, tw, next: this.round + 1 < ROUNDS ? this.order[this.round + 1] : -1,
      };
      this.broadcast(this.results);
      this.sendRoster();
    }

    endMatch() {
      this.phase = 2;
      this.timeLeft = MATCH_RESULTS;
      const list = [...this.players.values()].sort((a, b) => b.stars - a.stars || b.total - a.total || a.slot - b.slot);
      let win = null, tw = -1, tstars = null;
      if (this.teams) {
        tstars = [0, 0];
        const tt = [0, 0];
        for (const p of list) if (p.team >= 0) { tstars[p.team] += p.stars; tt[p.team] += p.total; }
        tw = tstars[0] !== tstars[1] ? (tstars[0] > tstars[1] ? 0 : 1) : tt[0] !== tt[1] ? (tt[0] > tt[1] ? 0 : 1) : -1;
        if (tw >= 0) for (const p of list) if (p.team === tw) p.wins++;
      } else {
        win = list.length && list[0].stars > 0 ? list[0] : null;
        if (win) win.wins++;
      }
      this.results = { t: 'mres', rank: list.map((p) => [p.slot, p.name, p.stars, p.total, p.team]), win: win ? win.slot : -1, tw, tstars };
      this.broadcast(this.results);
      for (const p of this.players.values()) { p.stars = 0; p.total = 0; }
      for (const r of this.reserved.values()) { r.stars = 0; r.total = 0; }
      this.sendRoster();
    }

    startMinigame() {
      for (const pl of this.players.values()) this.releaseHolds(pl);
      this.phase = 3;
      this.timeLeft = MINIGAME;
      this.intro = 2;
      this.items.clear();
      this.out.sp.length = 0; this.out.rm.length = 0;
      for (const pl of this.players.values()) { const keep = pl.bank; this.resetPlayer(pl); pl.bank = keep; }
      this.mg = { holder: -1, out: false };
      this.broadcast({ t: 'mg' });
    }

    stepMinigame() {
      if (this.intro > 0) { this.intro -= DT; return; }
      if (!this.mg.out) { this.mg.out = true; this.addItem(S.T_STAR, 0, 14, 0, 0, 0, 0, 0, 0, 0); }
      this.timeLeft -= DT;
      this.stepItems();
      if (this.timeLeft <= 0) {
        const h = this.players.get(this.mg.holder);
        if (h) h.stars++;
        this.out.fx.push(['ms', h ? h.slot : -1]);
        this.sendRoster();
        this.startRound(this.round + 1);
      }
    }

    // pl was hit while holding the star: it pops out.
    loseStar(pl, kx, kz) {
      if (!this.mg || this.mg.holder !== pl.slot) return;
      this.mg.holder = -1;
      const q = pl.s;
      this.addItem(S.T_STAR, q.x, q.y + 1.5, q.z, (kx || 0) * 5 + (Math.random() - 0.5) * 4, 9, (kz || 0) * 5 + (Math.random() - 0.5) * 4, 0, 1, 0.6);
      this.out.fx.push(['mx', pl.slot]);
    }

    // ------------------------------------------------------------ players
    nextTeam() {
      if (!this.teams) return -1;
      let a = 0, b = 0;
      for (const p of this.players.values()) { if (p.team === 0) a++; else if (p.team === 1) b++; }
      return a <= b ? 0 : 1;
    }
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
        slot, name, conn, bot: !conn, wins: res ? res.wins : 0, stars: res ? res.stars : 0, total: res ? res.total : 0, team: res && res.team >= 0 ? res.team : this.nextTeam(),
        q: [], bits: 0, ack: 0, lastSeq: 0, tokens: 0, starve: 0, heard: this.tick,
        ai: { cd: 0, tx: 0, tz: 0, mode: 0, modeT: 0, charge: 0, vs: -1, greed: 40 + Math.random() * 90, aggro: 0.02 + Math.random() * 0.035, jcd: 0, stuck: 0, lx: 0, lz: 0 },
      };
      this.resetPlayer(pl);
      if (res) pl.bank = res.bank;
      this.players.set(slot, pl);
      return pl;
    }

    removePlayer(slot) {
      const pl = this.players.get(slot);
      if (!pl) return;
      this.releaseHolds(pl);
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

    roster() { return [...this.players.values()].map((p) => [p.slot, p.name, p.bot ? 1 : 0, p.wins, p.stars, p.team]); }
    broadcast(obj) { for (const pl of this.players.values()) if (pl.conn) pl.conn.send(obj); }
    sendRoster() { this.broadcast({ t: 'roster', r: this.roster(), h: this.hostSlot }); }

    onMsg(conn, m) {
      if (m.t === 'i') {
        const pl = conn.pl;
        if (!pl) return;
        pl.heard = this.tick;
        const s = m.s | 0;
        if (s > pl.lastSeq) { pl.lastSeq = s; pl.q.push({ s, b: m.b & 511 }); }
      } else if (m.t === 'k') { if (conn.pl) conn.pl.heard = this.tick; }
      else if (m.t === 'buy') { if (conn.pl) this.buy(conn.pl, m.u | 0); }
      else if (m.t === 'tn') { if (conn.pl) this.taunt(conn.pl); }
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
        ph: this.phase, tl: r2(this.timeLeft), rd: this.round, lv: this.lv, order: this.order, teams: this.teams ? 1 : 0, results: this.results, run: ROUND_TIME,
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
        this.reserved.set(pl.slot, { name: pl.name, bank: pl.bank, wins: pl.wins, stars: pl.stars, total: pl.total, team: pl.team, until: this.tick + RESERVE_TICKS });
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
        if (it.rest && it.t !== S.T_STAR && it.restT > (it.t === S.T_JACK ? 15 : 10)) { this.killItem(it, -1); continue; }
        if (it.b === 2 || it.b === 3) { this.spitHit(it); if (!this.items.has(it.id)) continue; }
        if (it.arm > 0) continue;
        let best = null, bd = 1e9;
        for (const pl of this.players.values()) {
          const p = pl.s;
          if (p.stun > 0 || p.fell || p.held) continue;
          if (it.t !== S.T_BOX && it.t !== S.T_STAR && pl.golden <= 0 && p.carried >= S.CAP) continue;
          const reach = pl.magnet > 0 ? 3.6 : p.suck ? 3.0 : 1.15;
          if (!S.canReach(p, it, reach)) continue;
          const dd = Math.hypot(p.x - it.x, p.z - it.z);
          if (dd < bd) { best = pl; bd = dd; }
        }
        if (!best) continue;
        this.killItem(it, best.slot);
        if (it.t === S.T_STAR) { if (this.mg) { this.mg.holder = best.slot; this.out.fx.push(['mg', best.slot]); } }
        else if (it.t === S.T_BOX) this.openBox(best);
        else {
          const v = it.v * (best.golden > 0 ? 2 : 1) * (this.event && this.event.id === EV.DISCO ? 2 : 1);
          best.s.carried += v;
          best.st.eaten += v;
        }
      }
    }

    spitHit(it) {
      const shooter = this.players.get(it.o);
      for (const pl of this.players.values()) {
        if (pl.slot === it.o || (shooter && this.mate(shooter, pl))) continue;
        const p = pl.s;
        if (p.inv > 0 || p.fell) continue;
        const dx = p.x - it.x, dz = p.z - it.z, dy = p.y + 0.9 - it.y;
        if (dx * dx + dz * dz + dy * dy > 1.1 * 1.1) continue;
        const sp = Math.hypot(it.vx, it.vz) || 1, nx = it.vx / sp, nz = it.vz / sp;
        if (p.held) continue;
        const cannon = it.b === 3;
        const drop = Math.ceil(p.carried * (cannon ? 0.2 : 0.12));
        p.carried -= drop;
        p.stun = cannon ? 0.6 : 0.3; p.inv = 0.5; p.vx = nx * (cannon ? 13 : 8); p.vz = nz * (cannon ? 13 : 8); p.vy = cannon ? 6 : 4; p.grounded = false;
        if (p.holding) this.releaseHolds(pl);
        this.loseStar(pl, nx, nz);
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
      // Someone in your teeth mashing buttons wriggles free faster.
      if (pl.s.held && (bits & ~pl.prevBits & (S.JUMP | S.PUNCH | S.SPIT | S.CHOMP | S.SUCK))) pl.mash++;
      // Bite back: chomp right as you're grabbed to reverse it.
      if (pl.s.held && (bits & S.CHOMP) && !(pl.prevBits & S.CHOMP) && this.tick - pl.grabbedAt < 26) this.reversal(pl);
      pl.prevBits = bits;
      const ev = S.stepPlayer(pl.s, bits, env);
      if (ev & 128) this.flapped(pl);
      if (ev & 2) { pl.punchHits = new Set(); pl.punchHome = S.atHome(pl.s, pl.slot, this.rot); pl.punchPow = pl.s.pch; }
      if (pl.s.punchT > 0 && pl.punchHits) this.punchCheck(pl);
      if (ev & 4) this.spit(pl);
      if (ev & 32) this.tryGrab(pl);
      if ((ev & 64) && pl.s.holding) this.throwHeld(pl);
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
      // A charged haymaker grows the glove and hits harder again.
      const home = !!pl.punchHome, pow = pl.punchPow || 0;
      const big = this.event && this.event.id === EV.BIGHEAD ? 1 : 0;
      const GR = (home ? 2.75 : 2.0) * (1 + 0.25 * pow) + 0.35 * big, BR = (home ? 1.85 : 1.45) * (1 + 0.15 * pow) + 0.45 * big;
      const gx = p.x + fx * (home ? 1.5 : 1.15), gz = p.z + fz * (home ? 1.5 : 1.15);
      const lags = pl.bot ? [0] : [0, 5, 10, 15, 20];
      const lead = this.leader();
      // The slot machine: punch it to pull the lever.
      const L = S.LEVELS[this.lv];
      if (L.pillar && L.pillar.slots && !pl.punchHits.has('slot') && Math.hypot(gx, gz) < L.pillar.r + 1.4 && p.y < L.pillar.h) {
        pl.punchHits.add('slot');
        if (this.phase === 0 && this.slots.st === 0 && this.slots.cd <= 0) this.pullSlots(pl);
      }
      for (const g of this.gulls) {
        if (pl.punchHits.has('g' + g.id) || g.y > p.y + 4) continue;
        if (Math.hypot(g.x - gx, g.z - gz) < 2.0 || Math.hypot(g.x - p.x, g.z - p.z) < 1.6) { pl.punchHits.add('g' + g.id); this.gullHit(pl, g); }
      }
      for (const o of this.players.values()) {
        if (o === pl || pl.punchHits.has(o.slot) || this.mate(pl, o)) continue;
        const q = o.s;
        if (q.inv > 0 || q.fell || q.held) continue;
        let hit = false;
        for (const lag of lags) {
          const h = lag ? this.past(o, lag) : [q.x, q.y, q.z];
          if (Math.abs(h[1] - p.y) > 1.9) continue;
          if (Math.hypot(h[0] - gx, h[2] - gz) < GR || Math.hypot(h[0] - p.x, h[2] - p.z) < BR) { hit = true; break; }
        }
        if (!hit) continue;
        pl.punchHits.add(o.slot);
        // Chomp parry: they snapped their jaws on your glove as it arrived.
        const tx = p.x - q.x, tz = p.z - q.z, td = Math.hypot(tx, tz) || 1;
        if (q.chompT > 0 && (Math.sin(q.face) * tx + Math.cos(q.face) * tz) / td > 0.2) { this.parry(o, pl); return; }
        const revenge = pl.rage >= 3, mega = pl.mega > 0 || revenge, bounty = lead === o;
        // Bully block: the same attacker gets no money from you twice within 3 seconds.
        const bully = o.hitBy === pl.slot && this.tick - o.hitAt < 180 && !mega;
        const share = mega ? 1 : Math.min(1, (home ? 0.6 : bounty ? 0.5 : 0.35) + 0.25 * pow);
        const drop = this.phase === 0 && !bully ? Math.ceil(q.carried * share) : 0;
        // Knock them away from you; the fuller their mouth, the further they fly.
        let kx = q.x - p.x + fx, kz = q.z - p.z + fz;
        const kd = Math.hypot(kx, kz) || 1; kx /= kd; kz /= kd;
        const fat = Math.min(1, q.carried / S.CAP);
        const k = (mega ? 21 : 10 + 7 * fat) * (home ? 1.45 : 1) * (1 + 0.6 * pow) * (big ? 1.25 : 1);
        q.carried -= drop;
        q.stun = mega ? 1.1 : home || pow > 0.5 ? 0.9 : 0.7; q.inv = 1.0; q.punchT = 0;
        q.vx = kx * k; q.vz = kz * k; q.vy = (mega ? 8 : 5.5) + 3 * pow; q.grounded = false;
        o.suckT = 0;
        if (q.holding) this.releaseHolds(o);
        this.loseStar(o, kx, kz);
        o.hitBy = pl.slot; o.hitAt = this.tick;
        if (o.rage < 3 && ++o.rage === 3) this.out.fx.push(['r', o.slot]);
        if (mega) { if (revenge) pl.rage = 0; else pl.mega--; }
        p.vx *= 0.25; p.vz *= 0.25; // the lunge stops on impact
        this.burst(q.x, q.y + 1, q.z, drop, kx, kz, 1);
        pl.st.hits++; o.st.lost += drop;
        this.out.fx.push(['h', pl.slot, o.slot, r2(q.x), r2(q.y + 1), r2(q.z), drop,
          (mega ? 1 : 0) | (bounty ? 2 : 0) | (bully ? 4 : 0) | (revenge ? 8 : 0) | (home ? 16 : 0) | (pow > 0.5 ? 32 : 0)]);
      }
    }

    // o bit pl's glove. pl is stunned with their glove in o's teeth, and o swallows a quarter of pl's mouth.
    parry(o, pl) {
      const p = pl.s, q = o.s;
      this.loseStar(pl, 0, 0);
      const stolen = Math.min(Math.ceil(p.carried * 0.25), o.golden > 0 ? p.carried : Math.max(0, S.CAP - q.carried));
      p.carried -= stolen; q.carried += stolen; o.st.robbed += stolen;
      p.punchT = 0; p.stun = 1.1; p.inv = 0.4;
      const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz) || 1;
      p.vx = dx / d * 7; p.vz = dz / d * 7; p.vy = 4; p.grounded = false;
      q.inv = Math.max(q.inv, 0.5); q.chompT = 0;
      this.out.fx.push(['c', o.slot, pl.slot, r2((p.x + q.x) / 2), r2(q.y + 1.3), r2((p.z + q.z) / 2), stolen]);
    }

    // Chomp with nobody's glove in range: bite whoever is right in front of you and hold them.
    tryGrab(pl) {
      const p = pl.s;
      if (p.holding || p.held) return;
      const fx = Math.sin(p.face), fz = Math.cos(p.face), gx = p.x + fx * 1.1, gz = p.z + fz * 1.1;
      let best = null, bd = 1.5;
      for (const o of this.players.values()) {
        if (o === pl) continue;
        const q = o.s;
        if (q.fell || q.held || q.holding || q.inv > 0 || q.punchT > 0 || Math.abs(q.y - p.y) > 1.4 || (o.grabImmune || 0) > this.tick) continue;
        if (this.mg && this.mg.holder === o.slot) continue; // you can't carry the star-holder off
        const d = Math.hypot(q.x - gx, q.z - gz);
        if (d < bd) { bd = d; best = o; }
      }
      if (!best) return;
      const q = best.s;
      q.held = true; q.charging = false; q.charge = 0; q.suck = false; q.vx = q.vy = q.vz = 0;
      best.heldBy = pl.slot; best.mash = 0; best.grabbedAt = this.tick;
      p.holding = true; pl.holdee = best.slot; pl.holdT = 0;
      p.chompT = 0;
      best.hitBy = pl.slot; best.hitAt = this.tick;
      this.out.fx.push(['g', pl.slot, best.slot]);
    }

    // Each tick: carry held players in front of their grabber; let them wriggle free.
    updateHolds() {
      for (const pl of this.players.values()) {
        if (!pl.s.holding) continue;
        const o = this.players.get(pl.holdee);
        if (!o || !o.s.held || o.heldBy !== pl.slot) { pl.s.holding = false; pl.holdee = -1; continue; }
        pl.holdT += DT;
        const p = pl.s, q = o.s, fx = Math.sin(p.face), fz = Math.cos(p.face);
        q.x = p.x + fx * 1.2; q.z = p.z + fz * 1.2; q.y = p.y + 0.55; q.vx = q.vy = q.vz = 0;
        q.face = p.face + Math.PI; q.grounded = false;
        if (p.stun > 0 || p.fell) { this.releaseHolds(pl); continue; }
        // Wriggled out, or the grabber ran out of time before reaching the edge: slip free.
        if (o.mash >= MASH_FREE || pl.holdT >= HOLD_MAX) {
          this.releaseHolds(pl);
          q.vx = -fx * 3; q.vz = -fz * 3; q.vy = 5; q.inv = Math.max(q.inv, 0.6);
          p.stun = Math.max(p.stun, o.mash >= MASH_FREE ? 0.5 : 0.2);
          this.out.fx.push(['gx', o.slot, pl.slot]);
        }
      }
    }

    // Let go of a chomp: spit whoever you're holding out, hard, the way you face.
    throwHeld(pl) {
      const o = this.players.get(pl.holdee);
      const p = pl.s;
      p.holding = false; pl.holdee = -1;
      if (!o || !o.s.held) return;
      const q = o.s, fx = Math.sin(p.face), fz = Math.cos(p.face);
      q.held = false; o.heldBy = -1; o.grabImmune = this.tick + GRAB_IMMUNE;
      const drop = this.phase === 0 && !this.mate(pl, o) ? Math.ceil(q.carried * 0.25) : 0;
      q.carried -= drop; o.st.lost += drop;
      q.vx = fx * 17 + p.vx * 0.5; q.vz = fz * 17 + p.vz * 0.5; q.vy = 7; q.stun = 0.8; q.inv = 0.6; q.grounded = false;
      o.hitBy = pl.slot; o.hitAt = this.tick;
      if (o.rage < 3 && ++o.rage === 3) this.out.fx.push(['r', o.slot]);
      this.burst(q.x, q.y + 0.5, q.z, drop, fx, fz, 0.8);
      pl.st.hits++;
      this.out.fx.push(['th', pl.slot, o.slot, r2(q.x), r2(q.y), r2(q.z), drop]);
    }

    // Drop whoever pl is holding (no throw), and free pl if someone is holding them.
    releaseHolds(pl) {
      if (pl.s.holding) {
        const o = this.players.get(pl.holdee);
        if (o && o.s.held) { o.s.held = false; o.heldBy = -1; o.s.stun = Math.max(o.s.stun, 0.3); o.grabImmune = this.tick + GRAB_IMMUNE; }
        pl.s.holding = false; pl.holdee = -1;
      }
      if (pl.s.held) {
        const g = this.players.get(pl.heldBy);
        if (g) { g.s.holding = false; g.holdee = -1; }
        pl.s.held = false; pl.heldBy = -1;
      }
    }

    // Bite back: the victim flips the grab and now holds the grabber.
    reversal(v) {
      const g = this.players.get(v.heldBy);
      if (!g) return;
      g.s.holding = false; g.holdee = -1;
      v.s.held = false; v.heldBy = -1;
      g.s.held = true; g.s.charging = false; g.s.charge = 0; g.s.vx = g.s.vy = g.s.vz = 0;
      g.heldBy = v.slot; g.mash = 0; g.grabbedAt = -1e9; // no reversing a reversal
      v.s.holding = true; v.holdee = g.slot; v.holdT = 0; v.s.face = g.s.face + Math.PI;
      g.hitBy = v.slot; g.hitAt = this.tick;
      this.out.fx.push(['rv', v.slot, g.slot]);
    }

    // Panic flap: spit a quarter of your mouth out to fly back toward safety.
    flapped(pl) {
      const p = pl.s, cost = Math.ceil(p.carried * 0.25);
      p.carried -= cost; pl.st.lost += cost;
      if (cost > 0) this.burst(p.x, p.y, p.z, cost, -p.vx / 10, -p.vz / 10, 0.6);
      this.out.fx.push(['fp', pl.slot, r2(p.x), r2(p.y), r2(p.z), cost]);
    }

    buy(pl, u) {
      const up = UPG[u];
      if (!up || this.phase !== 0 || this.intro > 0 || !S.atHome(pl.s, pl.slot, this.rot)) return;
      const bit = 1 << (u - 1);
      if (u === 2 ? pl.fenceT > 0 : pl.upg & bit) return;
      if (pl.bank < up.cost) { if (pl.conn) pl.conn.send({ t: 'nope', u }); return; }
      pl.bank -= up.cost;
      if (u === 2) pl.fenceT = FENCE_TIME; else pl.upg |= bit;
      if (u === 3) pl.cannonT = 1;
      this.out.fx.push(['u', pl.slot, u]);
    }

    pullSlots(pl) {
      const sl = this.slots;
      sl.st = 1; sl.t = 1.7; sl.by = pl.slot;
      const pick = () => { let r = Math.random() * 12; for (let i = 0; i < 5; i++) { if ((r -= REEL_W[i]) < 0) return i; } return 4; };
      const roll = Math.random();
      if (roll < 0.2) { const a = pick(); sl.reels = [a, a, a]; }
      else if (roll < 0.55) { const a = pick(); let b = pick(); if (b === a) b = (a + 1) % 5; sl.reels = [a, a, b]; sl.reels.sort(() => Math.random() - 0.5); }
      else sl.reels = [pick(), pick(), pick()];
      this.out.fx.push(['sl0', pl.slot]);
    }

    tickSlots() {
      const sl = this.slots;
      if (sl.cd > 0) sl.cd -= DT;
      if (sl.st === 0 || (sl.t -= DT) > 0) return;
      if (sl.st === 2) { sl.st = 0; sl.cd = 3; return; }
      sl.st = 2; sl.t = 2.5;
      const [a, b, c] = sl.reels, pl = this.players.get(sl.by);
      let out = 'none';
      if (a === b && b === c) {
        out = ['coins', 'pigs', 'anvils', 'mouths', 'lemons'][a];
        if (a === 0) this.rainBack(240);
        else if (a === 1 && pl) pl.bank += 120;
        else if (a === 2) { for (const o of this.players.values()) if (o !== pl && !this.mate(pl || {}, o)) this.addItem(S.T_ANVIL, o.s.x, 24, o.s.z, 0, 0, 0, 0, 0, 0); }
        else if (a === 3 && pl) { pl.golden = 10; pl.s.carried = Math.max(pl.s.carried, S.CAP); }
        else if (a === 4 && pl) this.addItem(S.T_ANVIL, pl.s.x, 24, pl.s.z, 0, 0, 0, 0, 0, 0);
      } else if (a === b || b === c || a === c) { out = 'pair'; this.rainBack(50); }
      this.out.fx.push(['sl', sl.by, a, b, c, out]);
    }

    // The Big Mouth: closed, then it trembles, then it opens wide for a few seconds.
    tickMouth() {
      const m = this.mouth;
      m.t -= DT;
      if (m.st === 0 && m.t <= 0) { m.st = 1; m.t = 1.1; this.out.fx.push(['e', EV.MOUTH]); }
      else if (m.st === 1 && m.t <= 0) { m.st = 2; m.t = 0.35; }
      else if (m.st === 2) { m.mo = Math.min(1, 1 - m.t / 0.35); if (m.t <= 0) { m.st = 3; m.t = 2.6; m.mo = 1; } }
      else if (m.st === 3 && m.t <= 0) { m.st = 4; m.t = 0.45; }
      else if (m.st === 4) { m.mo = Math.max(0, m.t / 0.45); if (m.t <= 0) { m.st = 0; m.mo = 0; m.t = 9 + Math.random() * 5; } }
    }

    // Seagulls: they swoop in, grab coins off the floor and fly away with them.
    spawnGulls(n) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        this.gulls.push({ id: this.gullId++, x: Math.cos(a) * (S.R + 7), y: 7 + Math.random() * 3, z: Math.sin(a) * (S.R + 7), st: 0, tgt: -1, v: 0, h: a + Math.PI, wait: i * 0.6 });
      }
    }
    tickGulls() {
      const taken = new Set(this.gulls.map((g) => g.tgt));
      for (const g of this.gulls) {
        if (g.wait > 0) { g.wait -= DT; continue; }
        if (g.st === 0 && !this.event) g.st = 1; // event over: everyone leaves
        let tx, ty, tz, sp;
        if (g.st === 0) {
          let it = this.items.get(g.tgt);
          if (!it || !it.rest || it.t > 3) {
            it = null; let bd = 1e9;
            for (const c of this.items.values()) {
              if (!c.rest || c.t > 3 || taken.has(c.id)) continue;
              const d = Math.hypot(c.x - g.x, c.z - g.z) - c.v * 0.2;
              if (d < bd) { bd = d; it = c; }
            }
            g.tgt = it ? it.id : -1; if (it) taken.add(it.id);
          }
          if (it) { tx = it.x; ty = it.y + 0.6; tz = it.z; sp = 9; }
          else { const a = g.h + 0.02; tx = Math.cos(a) * 6; ty = 6; tz = Math.sin(a) * 6; sp = 6; }
          if (it && Math.hypot(it.x - g.x, it.z - g.z) < 0.9 && Math.abs(g.y - ty) < 1) {
            this.killItem(it, -2);
            g.v = it.v; g.st = 1;
            this.out.fx.push(['gs', r2(g.x), r2(g.y), r2(g.z), g.v]);
          }
        } else { const d = Math.hypot(g.x, g.z) || 1; tx = g.x / d * (S.R + 12); tz = g.z / d * (S.R + 12); ty = 10; sp = 8; }
        const dx = tx - g.x, dy = ty - g.y, dz = tz - g.z, dd = Math.hypot(dx, dy, dz) || 1;
        const st = Math.min(dd, sp * DT);
        g.x += dx / dd * st; g.y += dy / dd * st; g.z += dz / dd * st;
        if (Math.hypot(dx, dz) > 0.05) g.h = Math.atan2(dx, dz);
      }
      this.gulls = this.gulls.filter((g) => g.st === 0 || g.wait > 0 || Math.hypot(g.x, g.z) < S.R + 11);
    }
    gullHit(pl, g) {
      if (g.v > 0) this.burst(g.x, g.y, g.z, g.v, 0, 0, 1);
      this.out.fx.push(['gp', pl.slot, r2(g.x), r2(g.y), r2(g.z), g.v]);
      g.v = 0; g.st = 1; g.y += 1;
    }

    // The Seesaw tips toward wherever the weight is (money in your mouth counts).
    tickTilt() {
      let wx = 0, wz = 0, W = 1.6;
      for (const pl of this.players.values()) {
        if (pl.s.fell) continue;
        const w = 1 + pl.s.carried / 80;
        wx += pl.s.x * w; wz += pl.s.z * w; W += w;
      }
      let tx = wx / W / S.R * 1.7, tz = wz / W / S.R * 1.7;
      const tl = Math.hypot(tx, tz);
      if (tl > 0.8) { tx *= 0.8 / tl; tz *= 0.8 / tl; }
      this.tilt[0] += (tx - this.tilt[0]) * DT * 1.3;
      this.tilt[1] += (tz - this.tilt[1]) * DT * 1.3;
    }

    taunt(pl) {
      if (pl.tauntT > this.tick) return;
      pl.tauntT = this.tick + 70;
      this.out.fx.push(['tn', pl.slot, (Math.random() * 12) | 0]);
    }

    // The richest pig, if it's well ahead, is WANTED: ring them out to rob their bank.
    wanted() {
      const l = this.rankList();
      if (!l.length || l[0].bank < 250) return null;
      if (l.length > 1 && l[0].bank - l[1].bank < 120) return null;
      return l[0];
    }

    // Spikes jab anyone sucking the pig; the cannon lobs coins at intruders.
    pigDefenses() {
      for (const pl of this.players.values()) {
        if (pl.fenceT > 0) pl.fenceT -= DT;
        if (!(pl.upg & 4) || (pl.cannonT -= DT) > 0) continue;
        pl.cannonT = 0.4;
        const b = S.bankPos(pl.slot, this.rot);
        let tgt = null, bd = 8.5;
        for (const o of this.players.values()) {
          if (o === pl || o.s.fell || o.s.inv > 0 || o.s.held || this.mate(pl, o)) continue;
          const d = Math.hypot(o.s.x - b[0], o.s.z - b[1]);
          if (d < bd) { bd = d; tgt = o; }
        }
        if (!tgt) continue;
        pl.cannonT = 2.2;
        const dx = tgt.s.x - b[0], dz = tgt.s.z - b[1], d = Math.hypot(dx, dz) || 1;
        const t = Math.max(0.3, d / 18);
        this.addItem(0, b[0] + dx / d * 1.6, 3.2, b[1] + dz / d * 1.6, dx / d * 18, (tgt.s.y + 1 - 3.2) / t + 0.5 * 22 * t, dz / d * 18, 1, 3, 0.15, pl.slot);
        this.out.fx.push(['cn', pl.slot]);
      }
    }

    spit(pl) {
      const p = pl.s, fx = Math.sin(p.face), fz = Math.cos(p.face);
      pl.st.spat++;
      this.addItem(0, p.x + fx * 0.9, p.y + 1.2, p.z + fz * 0.9, fx * 21 + p.vx * 0.3, 3, fz * 21 + p.vz * 0.3, 1, 2, 0.25, pl.slot);
    }

    fellOff(pl) {
      const wasWanted = this.wanted() === pl;
      this.releaseHolds(pl);
      const p = pl.s, lost = p.carried;
      const L = S.LEVELS[this.lv];
      const dc = Math.hypot(p.x, p.z);
      const drain = !!L.hole && dc < L.hole + 1, gulp = !!L.mouth && dc < L.mouth + 1;
      if (this.mg && this.mg.holder === pl.slot) { this.mg.holder = -1; this.addItem(S.T_STAR, 0, 14, 0, 0, 0, 0, 0, 0, 0); this.out.fx.push(['mx', pl.slot]); }
      const by = this.tick - pl.hitAt < 300 ? this.players.get(pl.hitBy) : null;
      let stolen = 0;
      if (by && by !== pl && lost > 0 && !this.mate(by, pl)) {
        stolen = Math.min(Math.ceil(lost * 0.25), by.golden > 0 ? lost : Math.max(0, S.CAP - by.s.carried));
        by.s.carried += stolen; by.st.robbed += stolen;
      }
      p.carried = 0;
      pl.st.lost += lost;
      this.rainBack(lost - stolen);
      this.out.fx.push(['d', pl.slot, lost, by ? by.slot : -1, drain ? 0 : gulp ? 2 : 1, stolen, wasWanted ? 1 : 0]);
      if (wasWanted && by && by !== pl && this.phase === 0) {
        const bounty = Math.ceil(pl.bank * 0.15);
        pl.bank -= bounty; by.bank += bounty;
        this.out.fx.push(['w', by.slot, pl.slot, bounty]);
      }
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
        const mine = at === pl.slot || (at >= 0 && this.players.has(at) && this.mate(pl, this.players.get(at)));
        if (mine && p.carried > 0) {
          if (!pl.depMult) { pl.depMult = S.bankMult(p.carried); pl.depLoad = 0; pl.depFrac = 0; } // locked in when you arrive
          pl.depT += DT;
          pl.depAcc += (70 + Math.min(1, pl.depT / 1.2) * 280) * DT;
          const n = Math.min(p.carried, Math.floor(pl.depAcc));
          if (n > 0) {
            pl.depAcc -= n; p.carried -= n;
            pl.depFrac += n * pl.depMult;
            const add = Math.floor(pl.depFrac);
            pl.depFrac -= add; (this.players.get(at) || pl).bank += add; pl.depLoad += n;
          }
          pl.dep = true;
          if (p.carried === 0) this.endDeposit(pl);
        } else { this.endDeposit(pl); pl.depT = 0; pl.depAcc = 0; }
        const owner = at >= 0 && !mine ? this.players.get(at) : null;
        if (p.suck && owner && owner.bank > 0 && owner.lock <= 0 && (pl.golden > 0 || p.carried < S.CAP)) {
          pl.suckT += DT;
          pl.sip = at;
          pl.sipAcc += (5 + Math.min(1, pl.suckT / 2.5) * 17) * (frenzy ? 2 : 1) * DT;
          if ((owner.upg & 1) && (pl.spikeT -= DT) <= 0) { pl.spikeT = 0.9; this.spike(owner, pl); }
          let n = Math.min(owner.bank, Math.floor(pl.sipAcc));
          if (pl.golden <= 0) n = Math.min(n, S.CAP - p.carried);
          if (n > 0) {
            pl.sipAcc -= n; owner.bank -= n; p.carried += n; pl.st.robbed += n;
            if (owner.alarmT <= 0) { owner.alarmT = 1.2; this.out.fx.push(['s', pl.slot, at]); }
          }
        } else { pl.suckT = 0; pl.sipAcc = 0; pl.spikeT = 0.5; }
      }
    }

    spike(owner, pl) {
      const p = pl.s, b = S.bankPos(owner.slot, this.rot), dx = p.x - b[0], dz = p.z - b[1], d = Math.hypot(dx, dz) || 1;
      const drop = Math.ceil(p.carried * 0.2);
      p.carried -= drop; pl.st.lost += drop;
      p.stun = 0.45; p.inv = 0.4; p.vx = dx / d * 10; p.vz = dz / d * 10; p.vy = 5; p.grounded = false; pl.suckT = 0;
      this.burst(p.x, p.y + 1, p.z, drop, dx / d, dz / d, 1);
      this.out.fx.push(['sp', owner.slot, pl.slot, r2(p.x), r2(p.y + 1), r2(p.z), drop]);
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
      if (this.phase === 3) return this.botStar(pl);
      if (p.held) return (this.tick - pl.grabbedAt < 20 && Math.random() < 0.05) ? S.CHOMP : (this.tick % 7 === 0) ? S.JUMP : 0; // wriggle / bite back
      if (!p.grounded && p.y > -3 && S.groundAt(L, p.x, p.z, this.mouth.mo) === -Infinity && p.flaps > 0 && Math.random() < 0.05) return S.JUMP;
      let bits = 0;
      // Carrying someone: walk them to the nearest edge and spit them off.
      if (p.holding) {
        const d = Math.hypot(p.x, p.z) || 1;
        const tx = p.x / d * S.R, tz = p.z / d * S.R, dx = tx - p.x, dz = tz - p.z;
        if (dx > 0.3) bits |= S.RIGHT; else if (dx < -0.3) bits |= S.LEFT;
        if (dz > 0.3) bits |= S.DOWN; else if (dz < -0.3) bits |= S.UP;
        return d > S.R - 3.4 ? bits : bits | S.CHOMP;
      }
      if (ai.charge > 0) { // winding up a haymaker at someone
        ai.charge--;
        const o = this.players.get(ai.vs);
        if (o) { const ox = o.s.x - p.x, oz = o.s.z - p.z; bits |= (ox > 0.4 ? S.RIGHT : ox < -0.4 ? S.LEFT : 0) | (oz > 0.4 ? S.DOWN : oz < -0.4 ? S.UP : 0); }
        return ai.charge > 0 ? bits | S.PUNCH : bits;
      }
      if (--ai.cd <= 0) {
        ai.cd = 8 + ((Math.random() * 10) | 0);
        if (ai.mode === 1 && p.carried === 0) { ai.mode = 0; ai.greed = 30 + Math.random() * 110; }
        if (this.phase === 0 && (p.carried >= Math.min(ai.greed, S.CAP - 5) || (this.timeLeft < 10 && p.carried > 0))) ai.mode = 1;
        if (ai.mode === 2 && ((ai.modeT -= ai.cd * DT) <= 0 || p.carried >= S.CAP - 5)) ai.mode = 1;
        if (ai.mode === 0 && this.phase === 0 && Math.random() < 0.04) {
          let rich = null;
          for (const o of this.players.values()) if (o !== pl && o.bank > 120 && o.lock <= 0 && o.fenceT <= 0 && (!rich || o.bank > rich.bank)) rich = o;
          if (rich && !this.mate(pl, rich)) { ai.mode = 2; ai.modeT = 4 + Math.random() * 4; ai.sip = rich.slot; }
        }
        if (ai.mode === 1 || ai.mode === 2) {
          const sl = ai.mode === 1 ? pl.slot : ai.sip, b = S.bankPos(sl, this.rot), d = Math.hypot(b[0], b[1]);
          ai.tx = b[0] - b[0] / d * 2.2; ai.tz = b[1] - b[1] / d * 2.2;
        } else {
          let best = null, bs = 0;
          for (const it of this.items.values()) {
            if (it.t === S.T_ANVIL || it.b >= 2 || it.y > 6) continue;
            const d = Math.hypot(it.x - p.x, it.z - p.z) + Math.max(0, it.y - 1) * 2;
            const sc = (it.t === S.T_BOX ? 60 : it.v + 3) / (d + 4) * (it.t === S.T_JACK && p.carried > S.CAP - 100 ? 0 : 1);
            if (sc > bs) { bs = sc; best = it; }
          }
          if (best) { ai.tx = best.x; ai.tz = best.z; ai.ty = best.y; }
          else if (Math.random() < 0.2) { const sp = this.randomSpot(); ai.tx = sp[0]; ai.tz = sp[1]; ai.ty = 0; }
        }
        // Spend money on the pig now and then
        if (S.atHome(p, pl.slot, this.rot) && pl.bank > 320 && Math.random() < 0.15) this.buy(pl, 1 + ((Math.random() * 3) | 0));
      }
      let dx = ai.tx - p.x, dz = ai.tz - p.z;
      { const d = Math.hypot(p.x, p.z) || 1; if (d > S.R - 2.4) { dx -= p.x / d * 10; dz -= p.z / d * 10; } }
      const hole = L.hole || (L.mouth && this.mouth.st >= 1 ? L.mouth : 0);
      // Go punch the slot machine now and then
      if (L.pillar && L.pillar.slots && this.slots.st === 0 && this.slots.cd <= 0 && Math.hypot(p.x, p.z) < 4.2 && p.punchCd <= 0 && Math.random() < 0.05) {
        const fx0 = -p.x, fz0 = -p.z;
        return (fx0 > 0.4 ? S.RIGHT : fx0 < -0.4 ? S.LEFT : 0) | (fz0 > 0.4 ? S.DOWN : fz0 < -0.4 ? S.UP : 0) | S.PUNCH;
      }
      if (hole) {
        const d = Math.hypot(p.x, p.z) || 1;
        if (d < hole + 1.6) { dx += p.x / d * 6; dz += p.z / d * 6; }
        else if (d < hole + 3 && (p.x * dx + p.z * dz) < 0) { dx += -p.z; dz += p.x; }
      }
      const ad = Math.hypot(dx, dz);
      if (ad > 0.5) {
        if (dx > ad * 0.38) bits |= S.RIGHT; else if (dx < -ad * 0.38) bits |= S.LEFT;
        if (dz > ad * 0.38) bits |= S.DOWN; else if (dz < -ad * 0.38) bits |= S.UP;
      }
      if (ai.mode === 2 && ad < 1.2) bits = S.SUCK;
      const moved = Math.hypot(p.x - ai.lx, p.z - ai.lz);
      ai.lx = p.x; ai.lz = p.z;
      ai.stuck = bits & 15 && moved < 0.02 ? ai.stuck + 1 : 0;
      if (--ai.jcd <= 0 && p.grounded && ((ai.ty || 0) > p.y + 0.8 && ad < 3 || ai.stuck > 12)) { bits |= S.JUMP; ai.jcd = 30; }

      if (p.stun <= 0 && this.phase === 0) {
        const fx = Math.sin(p.face), fz = Math.cos(p.face);
        for (const o of this.players.values()) {
          if (o === pl || o.s.held || this.mate(pl, o)) continue;
          const ox = o.s.x - p.x, oz = o.s.z - p.z, od = Math.hypot(ox, oz) || 1;
          const toward = (ox > 0.4 ? S.RIGHT : ox < -0.4 ? S.LEFT : 0) | (oz > 0.4 ? S.DOWN : oz < -0.4 ? S.UP : 0);
          // Parry: someone is lunging (or about to) at us
          const facingUs = (-ox * Math.sin(o.s.face) - oz * Math.cos(o.s.face)) / od > 0.6;
          if (p.chompCd <= 0 && od < 3.6 && facingUs && (o.s.punchT > 0 || o.s.charging) && Math.random() < 0.12) { bits = (bits & ~15) | toward | S.CHOMP; break; }
          if (o.s.inv > 0) continue;
          const nearEdge = Math.hypot(o.s.x, o.s.z) > S.R - 4;
          const worth = o.s.carried >= 12 || pl.rage >= 3 || nearEdge;
          const fresh = !(o.hitBy === pl.slot && this.tick - o.hitAt < 180);
          // Grab someone near the edge and carry them off it
          if (p.chompCd <= 0 && od < 1.9 && nearEdge && fresh && Math.random() < ai.aggro * 2) { bits = (bits & ~15) | toward | S.CHOMP; break; }
          // Wind up a haymaker from mid range
          if (p.punchCd <= 0 && od > 3.2 && od < 5 && worth && fresh && Math.random() < ai.aggro * 0.4) { ai.charge = 18 + ((Math.random() * 20) | 0); ai.vs = o.slot; bits = (bits & ~15) | toward | S.PUNCH; break; }
          if (p.punchCd <= 0 && od < 3.2 && worth && fresh && Math.random() < ai.aggro * (o.s.carried >= 60 || nearEdge ? 3 : 1)) { bits = (bits & ~15) | toward | S.PUNCH; break; }
          if (p.spitCd <= 0 && p.carried > 8 && o.s.carried >= 25 && od < 9 && od > 3 && (ox * fx + oz * fz) / od > 0.95 && Math.random() < 0.006) { bits |= S.SPIT; break; }
        }
      }
      return bits;
    }

    // Star Scramble: go for the star, or punch whoever has it.
    botStar(pl) {
      const p = pl.s;
      if (p.held) return this.tick % 9 === 0 ? S.JUMP : 0;
      let tx = 0, tz = 0;
      const h = this.mg && this.players.get(this.mg.holder);
      if (h === pl) { tx = -p.z * 0.6; tz = p.x * 0.6; const d = Math.hypot(p.x, p.z) || 1; if (d > 7) { tx -= p.x / d * 4; tz -= p.z / d * 4; } else if (d < 3) { tx += p.x / d * 3; tz += p.z / d * 3; } }
      else if (h) { tx = h.s.x - p.x; tz = h.s.z - p.z; }
      else { for (const it of this.items.values()) if (it.t === S.T_STAR) { tx = it.x - p.x; tz = it.z - p.z; } }
      let bits = 0;
      const d = Math.hypot(tx, tz);
      if (d > 0.4) { if (tx > d * 0.38) bits |= S.RIGHT; else if (tx < -d * 0.38) bits |= S.LEFT; if (tz > d * 0.38) bits |= S.DOWN; else if (tz < -d * 0.38) bits |= S.UP; }
      if (h && h !== pl && d < 3 && p.punchCd <= 0 && Math.random() < 0.08) bits |= S.PUNCH;
      return bits;
    }

    // ------------------------------------------------------------ events
    tickEvents() {
      const L = S.LEVELS[this.lv];
      if (this.event && (this.event.t -= DT) <= 0) this.event = null;
      if (!this.eventDone && this.timeLeft < this.eventAt) {
        this.eventDone = true;
        const id = [EV.MONSOON, EV.MOON, EV.ANVIL, EV.DISCO, EV.BIGHEAD, EV.GULLS][(Math.random() * 6) | 0];
        this.event = { id, t: id === EV.GULLS ? 16 : 13 };
        if (id === EV.GULLS) this.spawnGulls(5);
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
      this.updateHolds();
      for (const pl of this.players.values()) { const h = pl.hist[this.tick % 32]; h[0] = pl.s.x; h[1] = pl.s.y; h[2] = pl.s.z; }
      if (this.tick % 60 === 0) this.housekeeping();
      if (this.phase === 0) {
        if (this.intro > 0) this.intro -= DT;
        else {
          this.timeLeft -= DT;
          if (L.w) this.rot += L.w * DT;
          this.banks(this.frenzy);
          this.pigDefenses();
          let mult = this.frenzy ? 2 : 1;
          if (this.event && this.event.id === EV.MONSOON) mult *= 3;
          this.spawnRain(mult);
          this.tickEvents();
          this.tickGulls();
          if (L.seesaw) this.tickTilt();
          if (L.mouth) this.tickMouth();
          if (L.pillar && L.pillar.slots) this.tickSlots();
          this.stepItems();
          if (this.timeLeft <= 0) this.endRound();
        }
      } else if (this.phase === 3) this.stepMinigame();
      else if ((this.timeLeft -= DT) <= 0) {
        if (this.phase === 1 && this.round < ROUNDS - 1) this.startMinigame();
        else if (this.phase === 1) this.endMatch();
        else this.startRound(0);
      }
      if (this.tick % 2 === 0) this.snapshot();
    }

    snapshot() {
      const ps = [];
      const want = this.wanted();
      for (const pl of this.players.values()) {
        const p = pl.s;
        const fl = (p.grounded ? 1 : 0) | (p.stun > 0 ? 2 : 0) | (p.punchT > 0 ? 4 : 0) | (p.inv > 0 ? 8 : 0) | (pl.dep ? 16 : 0) |
          (p.suck ? 32 : 0) | (pl.sip >= 0 ? 64 : 0) | (pl.lock > 0 ? 128 : 0) | (pl.magnet > 0 ? 256 : 0) | (pl.golden > 0 ? 512 : 0) |
          (pl.mega > 0 ? 1024 : 0) | (p.turbo > 0 ? 2048 : 0) | (pl.rage >= 3 ? 4096 : 0) | (S.atHome(p, pl.slot, this.rot) ? 8192 : 0) |
          (p.charging ? 16384 : 0) | (p.chompT > 0 ? 32768 : 0) | (p.held ? 65536 : 0) | (p.holding ? 131072 : 0) | (want === pl ? 262144 : 0) | (this.mg && this.mg.holder === pl.slot ? 524288 : 0);
        const upg = pl.upg | (pl.fenceT > 0 ? 2 : 0);
        ps.push([pl.slot, r2(p.x), r2(p.y), r2(p.z), r2(p.face), fl, p.carried, pl.bank, pl.stars, pl.rage, r2(p.charge), upg, pl.fenceT > 0 ? r2(pl.fenceT) : 0, p.held ? pl.mash : 0]);
      }
      const out = this.out;
      this.out = { sp: [], rm: [], fx: [] };
      const base = {
        t: 's', k: this.tick, ph: this.phase, tl: r2(this.timeLeft), rd: this.round, lv: this.lv, rot: Math.round(this.rot * 10000) / 10000,
        ev: this.event ? [this.event.id, r2(this.event.t)] : 0, fz: this.frenzy ? 1 : 0, fl: this.flushT > 0 ? 1 : 0,
        tt: [r2(this.tilt[0]), r2(this.tilt[1])], mo: r2(this.mouth.mo), mw: this.mouth.st === 1 ? 1 : 0,
        sm: [this.slots.st, this.slots.reels[0], this.slots.reels[1], this.slots.reels[2], this.slots.by],
        gl: this.gulls.filter((g) => g.wait <= 0).map((g) => [g.id, r2(g.x), r2(g.y), r2(g.z), r2(g.h), g.v > 0 ? 1 : 0]),
        it: (this.phase === 0 || this.phase === 3) && this.intro > 0 ? r2(this.intro) : 0,
        p: ps, sp: out.sp, rm: out.rm, fx: out.fx,
      };
      for (const pl of this.players.values()) {
        if (!pl.conn) continue;
        const p = pl.s;
        base.me = [pl.ack, p.x, p.y, p.z, p.vx, p.vy, p.vz, p.face, p.grounded ? 1 : 0, p.stun, p.inv, p.punchCd, p.punchT, p.spitCd,
          p.lj ? 1 : 0, p.lp ? 1 : 0, p.ls ? 1 : 0, p.carried, p.turbo, p.fell ? 1 : 0,
          p.charge, p.charging ? 1 : 0, p.chompT, p.chompCd, p.lc ? 1 : 0, p.held ? 1 : 0, p.holding ? 1 : 0, p.pch, p.flaps];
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

  return { Room, ROUND_TIME, EV, ITEMS, UPG, ROUNDS, MASH_FREE, setTeams: (on) => { pendingTeams = !!on; } };
})();
