// The authoritative room simulation. It runs in the HOST player's browser:
// there is no game server. Everyone else sends inputs and receives snapshots.
// A "conn" is anything with send(obj); the host's own client uses a local one.
const Sim = (() => {
  'use strict';
  const S = Shared, DT = S.DT;
  const QS = new URLSearchParams(location.search);
  const RUN_TIME = Math.max(30, Number(QS.get('run')) || 600); // ?run=75 for quick test runs
  const RESULTS_TIME = 20;
  const MAX_PLAYERS = 8;
  const BOT_FILL = 4;      // rooms with bots enabled are padded up to this many mouths
  const RESERVE_TICKS = 60 * 30; // how long a slot (and its bank) waits for someone to come back
  const SLOT_ORDER = [3, 4, 1, 6, 2, 5, 0, 7];
  const BOT_NAMES = ['GARY', 'CHUNK', 'MR TEETH', 'BEEF', 'KEVIN', 'SLOP', 'MOIST', 'GRANDMA', 'BIG TONY', 'NUGGET'];
  const EV = { MONSOON: 1, MOON: 2, MEGA: 3, ANVIL: 4, PIGGY: 5, TAX: 6, FINAL: 7 };
  const LAND_TIERS = [0, 0, 0, 130, 190, 250, 300];
  const r1 = (v) => Math.round(v * 10) / 10;

  function cleanName(n) {
    const s = String(n || '').toUpperCase().replace(/[^A-Z0-9 !?._-]/g, '').trim().slice(0, 10);
    return s || 'MOUTH' + (10 + ((Math.random() * 90) | 0));
  }

  class Room {
    // restore: { phase, timeLeft, players: [{slot, name, bot, bank, wins}] } when taking over from a host who left
    constructor(code, isPublic, bots, restore) {
      this.code = code;
      this.public = isPublic;
      this.bots = bots;
      this.players = new Map();  // slot -> player
      this.reserved = new Map(); // slot -> {name, bank, wins, until}
      this.items = new Map();
      this.nextId = 1;
      this.tick = 0;
      this.out = { sp: [], rm: [], fx: [] };
      this.pigCd = new Array(MAX_PLAYERS).fill(0);
      this.results = null;
      this.lastEv = 0;
      this.hostSlot = -1;
      this.resetRun();
      if (restore) {
        if (restore.phase === 0 && restore.timeLeft > 5) {
          this.timeLeft = Math.min(RUN_TIME, restore.timeLeft);
          this.final = this.timeLeft <= 60;
          this.nextEventAt = this.timeLeft - 20;
        }
        for (const p of restore.players || []) {
          if (!(p.slot >= 0 && p.slot < MAX_PLAYERS)) continue;
          if (p.bot) {
            const pl = this.addPlayer(p.name, null, p.slot);
            if (pl) { pl.bank = p.bank | 0; pl.wins = p.wins | 0; }
          } else this.reserved.set(p.slot, { name: p.name, bank: p.bank | 0, wins: p.wins | 0, until: RESERVE_TICKS });
        }
      }
    }

    resetRun() {
      this.phase = 'play';
      this.timeLeft = RUN_TIME;
      this.spawnAcc = 0;
      this.event = null;
      this.fly = null;
      this.final = false;
      this.nextEventAt = RUN_TIME - 35;
      this.results = null;
      this.items.clear();
      this.out.sp.length = 0;
      this.out.rm.length = 0;
      for (const r of this.reserved.values()) r.bank = 0;
      for (const pl of this.players.values()) {
        pl.s = S.newPlayerState(S.pigX(pl.slot));
        pl.s.lj = (pl.bits & S.JUMP) !== 0;
        pl.s.lp = (pl.bits & S.PUNCH) !== 0;
        pl.bank = 0;
        pl.st = { hits: 0, lost: 0, robbed: 0 };
      }
    }

    humans() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }
    freeSlot() { for (const s of SLOT_ORDER) if (!this.players.has(s) && !this.reserved.has(s)) return s; return -1; }

    addPlayer(name, conn, wantSlot) {
      let slot = -1, res = null;
      if (wantSlot != null && !this.players.has(wantSlot)) {
        if (!conn) slot = wantSlot; // restoring a bot
        else {
          const r = this.reserved.get(wantSlot);
          if (r && r.name === name) { slot = wantSlot; res = r; } // welcome back: same pig, same bank
        }
      }
      if (slot < 0) slot = this.freeSlot();
      if (slot < 0 && conn) { // full of bots: evict one for the human
        for (const p of this.players.values()) if (p.bot) { this.removePlayer(p.slot); break; }
        slot = this.freeSlot();
      }
      if (slot < 0 && conn) for (const s of SLOT_ORDER) if (!this.players.has(s)) { slot = s; break; } // take a reserved slot
      if (slot < 0) return null;
      this.reserved.delete(slot);
      const pl = {
        slot, name, conn, bot: !conn, wins: res ? res.wins : 0,
        s: S.newPlayerState(S.pigX(slot)),
        bank: res ? res.bank : 0, q: [], bits: 0, ack: 0, lastSeq: 0, tokens: 0, starve: 0, heard: this.tick,
        depT: 0, depAcc: 0, dep: false,
        st: { hits: 0, lost: 0, robbed: 0 },
        ai: { cd: 0, jcd: 0, tx: S.pigX(slot), ty: S.GROUND_Y, bank: false, greed: 40 + Math.random() * 100, aggro: 0.04 + Math.random() * 0.1 },
      };
      this.players.set(slot, pl);
      return pl;
    }

    removePlayer(slot) {
      const pl = this.players.get(slot);
      if (!pl) return;
      if (this.phase === 'play') this.burst(pl.s.x, pl.s.y - 10, pl.s.carried, 0, 1);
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

    roster() { return [...this.players.values()].map((p) => [p.slot, p.name, p.bot ? 1 : 0, p.wins]); }
    broadcast(obj) { for (const pl of this.players.values()) if (pl.conn) pl.conn.send(obj); }
    sendRoster() { this.broadcast({ t: 'roster', r: this.roster(), h: this.hostSlot }); }

    // ------------------------------------------------------------ messages
    onMsg(conn, m) {
      if (m.t === 'i') {
        const pl = conn.pl;
        if (!pl) return;
        pl.heard = this.tick;
        const s = m.s | 0;
        if (s > pl.lastSeq) { pl.lastSeq = s; pl.q.push({ s, b: m.b & 31 }); }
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
        ph: this.phase === 'play' ? 0 : 1, tl: r1(this.timeLeft), results: this.results, run: RUN_TIME,
        pub: this.public ? 1 : 0, bots: this.bots ? 1 : 0,
      });
      const all = this.fullItems(); // chunked: one data-channel message must stay small
      for (let i = 0; i < all.length; i += 60) conn.send({ t: 'items', a: all.slice(i, i + 60) });
      this.sendRoster();
    }

    leave(conn) {
      const pl = conn.pl;
      if (!pl) return;
      conn.pl = null;
      if (this.players.get(pl.slot) === pl) {
        this.removePlayer(pl.slot);
        this.reserved.set(pl.slot, { name: pl.name, bank: pl.bank, wins: pl.wins, until: this.tick + RESERVE_TICKS });
      }
      this.fillBots();
      this.sendRoster();
    }

    // ------------------------------------------------------------ items
    addItem(t, x, y, vx, vy, v, b, arm, m) {
      x = r1(x); y = r1(y); vx = r1(vx); vy = r1(vy);
      const it = { id: this.nextId++, t, x, y, vx, vy, v, b, arm, m, rest: false, restT: 0, age: 0 };
      this.items.set(it.id, it);
      this.out.sp.push([it.id, t, x, y, vx, vy, v, b, arm, m]);
    }

    // Throws `amount` dollars into the air as loose pickups.
    burst(x, y, amount, dir, power) {
      if (amount <= 0) return;
      power = power || 1;
      const n = Math.max(1, Math.min(12, Math.ceil(amount / 12), amount));
      const base = Math.floor(amount / n), rem = amount % n;
      for (let i = 0; i < n; i++) {
        const v = base + (i < rem ? 1 : 0);
        this.addItem(S.typeForValue(v), x, y, ((Math.random() * 2 - 1) * 150 + dir * 50) * power,
          (-160 - Math.random() * 200) * power, v, 1, 0.4, 0);
      }
    }

    spawnRain(mult) {
      this.spawnAcc += (2.5 + 0.9 * this.players.size) * mult * DT;
      while (this.spawnAcc >= 1) {
        this.spawnAcc--;
        if (this.items.size >= 240) continue;
        const anvilP = this.event && this.event.id === EV.ANVIL ? 0.4 : 0.05;
        const x = 14 + Math.random() * (S.W - 28);
        if (Math.random() < anvilP) { this.addItem(4, x, -170, 0, 120, 0, 0, 0, 0); continue; }
        const r = Math.random();
        const t = r < 0.62 ? 0 : r < 0.87 ? 1 : r < 0.97 ? 2 : 3;
        this.addItem(t, x, -12, 0, 20, S.ITEM_DEF[t].val, 0, 0, LAND_TIERS[(Math.random() * LAND_TIERS.length) | 0]);
      }
    }

    stepItems() {
      for (const it of this.items.values()) {
        S.stepItem(it);
        if (it.t === 4) { // anvil
          if (it.rest) { this.items.delete(it.id); this.out.rm.push([it.id, -1]); continue; }
          if (it.y < 0) continue;
          for (const pl of this.players.values()) {
            const p = pl.s;
            if (p.inv > 0 || Math.abs(p.x - it.x) > 13 || it.y < p.y - 18 || it.y - 14 > p.y) continue;
            const drop = Math.ceil(p.carried * 0.5);
            p.carried -= drop; p.stun = 1; p.inv = 1.6; p.vy = -170; p.vx = (Math.random() - 0.5) * 240;
            p.grounded = false; p.onPlat = false;
            pl.st.lost += drop;
            this.burst(p.x, p.y - 10, drop, 0, 1);
            this.out.fx.push(['b', pl.slot, r1(p.x), r1(p.y - 10), drop]);
          }
          continue;
        }
        if (it.rest && it.restT > S.REST_LIFE) { this.items.delete(it.id); this.out.rm.push([it.id, -1]); continue; }
        if (it.arm > 0) continue;
        let best = null, bd = 1e9;
        for (const pl of this.players.values()) {
          const p = pl.s;
          if (p.stun > 0) continue;
          const dx = Math.abs(p.x - it.x);
          if (dx < 13 && dx < bd && it.y > p.y - 22 && it.y - 6 < p.y + 1) { best = pl; bd = dx; }
        }
        if (best) {
          best.s.carried += it.v;
          this.items.delete(it.id);
          this.out.rm.push([it.id, best.slot]);
        }
      }
    }

    // ------------------------------------------------------------ players
    humanTick(pl, grav) {
      // Each input a client sends is exactly one simulation step, so the client's
      // prediction replays line up with the host. Tokens cap the long-run rate at
      // 60 steps/sec (no speed hacks) while still letting late inputs catch up in a burst.
      const q = pl.q;
      if (pl.tokens < 8) pl.tokens++;
      while (q.length > 12) { const i = q.shift(); pl.ack = i.s; pl.bits = i.b; }
      let n = 0;
      while (q.length && n < 3 && pl.tokens > 0) {
        const i = q.shift();
        pl.ack = i.s; pl.bits = i.b; pl.tokens--; n++;
        this.stepPlayer(pl, i.b, grav);
      }
      if (n) pl.starve = 0;
      else if (++pl.starve > 6) { pl.bits = 0; this.stepPlayer(pl, 0, grav); } // stalled connection: keep physics alive
    }

    stepPlayer(pl, bits, grav) {
      const ev = S.stepPlayer(pl.s, bits, grav);
      if (ev & 2) this.punch(pl);
    }

    punch(pl) {
      const p = pl.s, play = this.phase === 'play';
      const mega = !!this.event && this.event.id === EV.MEGA;
      const hx = p.x + p.face * 13, hy = p.y - 8;
      for (const o of this.players.values()) {
        if (o === pl) continue;
        const q = o.s;
        if (q.inv > 0 || Math.abs(q.x - hx) >= 18 || Math.abs(q.y - 8 - hy) >= 18) continue;
        const drop = play ? (mega ? q.carried : Math.ceil(q.carried * 0.4)) : 0;
        q.carried -= drop;
        q.stun = 0.7; q.inv = 1.3; q.punchT = 0;
        q.vx = p.face * (mega ? 480 : 280); q.vy = mega ? -330 : -230;
        q.grounded = false; q.onPlat = false;
        this.burst(q.x, q.y - 10, drop, -p.face, 1);
        pl.st.hits++; o.st.lost += drop;
        this.out.fx.push(['h', pl.slot, o.slot, r1(q.x), r1(q.y - 8), drop]);
      }
      // Other people's piggy banks can be punched for a cut of what's inside.
      if (play && p.y > S.GROUND_Y - 30) {
        for (const o of this.players.values()) {
          if (o === pl || o.bank <= 0 || this.pigCd[o.slot] > 0) continue;
          const gx = S.pigX(o.slot);
          if (Math.abs(gx - hx) >= 20) continue;
          let amt = Math.min(60, Math.ceil(o.bank * (mega ? 0.1 : 0.05)));
          amt = Math.max(amt, Math.min(o.bank, 5));
          o.bank -= amt;
          this.pigCd[o.slot] = 1.5;
          this.burst(gx, S.GROUND_Y - 14, amt, 0, 1);
          pl.st.robbed += amt;
          this.out.fx.push(['p', pl.slot, o.slot, amt]);
        }
      }
      const f = this.fly;
      if (f && f.cd <= 0 && Math.abs(f.x - hx) < 24 && Math.abs(f.y - hy) < 24) {
        f.cd = 0.3;
        this.burst(f.x, f.y, 30, 0, 1);
        this.out.fx.push(['f', pl.slot, r1(f.x), r1(f.y)]);
      }
    }

    deposits() {
      for (const pl of this.players.values()) {
        const p = pl.s;
        const atPig = p.grounded && !p.onPlat && p.stun <= 0 && Math.abs(p.x - S.pigX(pl.slot)) < 16;
        if (atPig && p.carried > 0) {
          pl.depT += DT;
          pl.depAcc += (40 + Math.min(1, pl.depT / 1.5) * 200) * DT; // barfing speeds up the longer you hold still
          const n = Math.min(p.carried, Math.floor(pl.depAcc));
          if (n > 0) { pl.depAcc -= n; p.carried -= n; pl.bank += n; }
          pl.dep = true;
        } else { pl.depT = 0; pl.depAcc = 0; pl.dep = false; }
      }
    }

    // ------------------------------------------------------------ bots
    botThink(pl) {
      const p = pl.s, ai = pl.ai;
      let bits = 0;
      if (--ai.cd <= 0) {
        ai.cd = 8 + ((Math.random() * 10) | 0);
        const play = this.phase === 'play';
        if (ai.bank && p.carried === 0) { ai.bank = false; ai.greed = 30 + Math.random() * 120; }
        if (play && (p.carried >= ai.greed || (this.timeLeft < 12 && p.carried > 0))) ai.bank = true;
        if (ai.bank) { ai.tx = S.pigX(pl.slot); ai.ty = S.GROUND_Y; }
        else {
          let best = null, bs = 0;
          for (const it of this.items.values()) {
            if (it.t === 4) continue;
            const d = Math.abs(it.x - p.x) + Math.abs(it.y - p.y) * 1.5;
            const sc = (it.v + 2) / (d + 40);
            if (sc > bs) { bs = sc; best = it; }
          }
          if (best) { ai.tx = best.x; ai.ty = best.y; }
          else if (Math.random() < 0.2) { ai.tx = 30 + Math.random() * (S.W - 60); ai.ty = 100 + Math.random() * 230; }
        }
      }
      const dx = ai.tx - p.x, dy = ai.ty - p.y;
      if (dx > 5) bits |= S.RIGHT; else if (dx < -5) bits |= S.LEFT;
      ai.jcd--;
      if (dy < -18 && ai.jcd <= 0 && (p.grounded || p.vy > -40)) { bits |= S.JUMP; ai.jcd = p.grounded ? 14 : 30; }
      if (dy > 18 && p.grounded && p.onPlat && Math.abs(dx) < 70) bits |= S.DOWN;

      if (p.punchCd <= 0 && p.stun <= 0) {
        for (const o of this.players.values()) {
          if (o === pl || o.s.inv > 0) continue;
          const ox = o.s.x - p.x;
          if (Math.abs(ox) < 26 && Math.abs(o.s.y - p.y) < 14 && Math.random() < ai.aggro) {
            bits = (bits & ~3) | (ox > 0 ? S.RIGHT : S.LEFT) | S.PUNCH;
            break;
          }
        }
        if (!(bits & S.PUNCH) && p.grounded && !p.onPlat && this.phase === 'play') {
          for (const o of this.players.values()) {
            if (o === pl || o.bank < 30 || this.pigCd[o.slot] > 0) continue;
            const ox = S.pigX(o.slot) - p.x;
            if (Math.abs(ox) < 20 && Math.random() < 0.03) {
              bits = (bits & ~3) | (ox > 0 ? S.RIGHT : S.LEFT) | S.PUNCH;
              break;
            }
          }
        }
      }
      return bits;
    }

    // ------------------------------------------------------------ events
    tickEvents() {
      if (this.event) { this.event.t -= DT; if (this.event.t <= 0) this.event = null; }
      if (!this.final && this.timeLeft <= 60) { this.final = true; this.out.fx.push(['e', EV.FINAL]); }
      if (!this.event && this.timeLeft < this.nextEventAt && this.timeLeft > 20) this.startEvent();
      const f = this.fly;
      if (f) {
        f.t += DT; f.cd -= DT;
        f.x += f.dir * 46 * DT;
        f.y = 72 + Math.sin(f.t * 2.2) * 16;
        f.drip -= DT;
        if (f.drip <= 0) { f.drip = 0.7; this.addItem(0, f.x, f.y + 6, 0, 0, 1, 0, 0, 0); }
        if (f.x < -40 || f.x > S.W + 40) this.fly = null;
      }
    }

    startEvent() {
      const opts = [EV.MONSOON, EV.MOON, EV.MEGA, EV.ANVIL, EV.PIGGY];
      let rich = null;
      for (const pl of this.players.values()) if (!rich || pl.bank > rich.bank) rich = pl;
      if (rich && rich.bank >= 150) opts.push(EV.TAX);
      let id;
      do { id = opts[(Math.random() * opts.length) | 0]; } while (id === this.lastEv);
      this.lastEv = id;
      let dur = 15;
      if (id === EV.PIGGY) {
        const dir = Math.random() < 0.5 ? 1 : -1;
        this.fly = { x: dir > 0 ? -30 : S.W + 30, y: 72, dir, cd: 0, t: 0, drip: 0.5 };
      } else if (id === EV.TAX) {
        const amt = Math.ceil(rich.bank * 0.2);
        rich.bank -= amt;
        this.burst(S.pigX(rich.slot), S.GROUND_Y - 14, amt, 0, 1.6);
        this.out.fx.push(['t', rich.slot, amt]);
        dur = 4;
      }
      this.event = { id, t: dur };
      this.out.fx.push(['e', id]);
      this.nextEventAt = this.timeLeft - dur - 20 - Math.random() * 15;
    }

    // ------------------------------------------------------------ run flow
    endRun() {
      this.phase = 'results';
      this.timeLeft = RESULTS_TIME;
      this.event = null;
      this.fly = null;
      this.items.clear();
      this.out.sp.length = 0;
      this.out.rm.length = 0;
      const list = [...this.players.values()].sort((a, b) => b.bank - a.bank);
      for (const pl of list) pl.s.carried = 0; // unbanked money is worthless
      if (list.length && list[0].bank > 0) list[0].wins++;
      const award = (title, key) => {
        let best = null;
        for (const pl of list) if (pl.st[key] > 0 && (!best || pl.st[key] > best.st[key])) best = pl;
        return best ? [title, best.name, best.st[key], best.slot] : null;
      };
      this.results = {
        rank: list.map((p) => [p.slot, p.name, p.bank]),
        awards: [award('FISTS OF FURY', 'hits'), award('PUNCHING BAG', 'lost'), award('PIG BURGLAR', 'robbed')].filter(Boolean),
      };
      this.broadcast({ t: 'results', rank: this.results.rank, awards: this.results.awards });
      this.sendRoster();
    }

    housekeeping() {
      for (const [slot, r] of this.reserved) if (this.tick > r.until) this.reserved.delete(slot);
      // Drop players whose tab or connection died without saying goodbye.
      for (const pl of [...this.players.values()]) {
        if (pl.bot || pl.conn.local || this.tick - pl.heard < 900) continue;
        const c = pl.conn;
        this.leave(c);
        if (c.kick) c.kick();
      }
    }

    step() {
      this.tick++;
      const grav = this.event && this.event.id === EV.MOON ? 0.4 : 1;
      for (const pl of this.players.values()) {
        if (pl.bot) this.stepPlayer(pl, this.botThink(pl), grav);
        else this.humanTick(pl, grav);
      }
      for (let i = 0; i < MAX_PLAYERS; i++) if (this.pigCd[i] > 0) this.pigCd[i] -= DT;
      if (this.tick % 60 === 0) this.housekeeping();
      this.timeLeft -= DT;
      if (this.phase === 'play') {
        this.deposits();
        let mult = this.timeLeft <= 60 ? 2 : 1;
        if (this.event && this.event.id === EV.MONSOON) mult *= 3;
        this.spawnRain(mult);
        this.tickEvents();
        this.stepItems();
        if (this.timeLeft <= 0) this.endRun();
      } else if (this.timeLeft <= 0) {
        this.resetRun();
        this.broadcast({ t: 'start' });
      }
      if (this.tick % 2 === 0) this.snapshot();
    }

    snapshot() {
      const ps = [];
      for (const pl of this.players.values()) {
        const p = pl.s;
        const fl = (p.grounded ? 1 : 0) | (p.stun > 0 ? 2 : 0) | (p.punchT > 0 ? 4 : 0) | (p.inv > 0 ? 8 : 0) | (pl.dep ? 16 : 0);
        ps.push([pl.slot, r1(p.x), r1(p.y), p.face, fl, p.carried, pl.bank]);
      }
      const out = this.out;
      this.out = { sp: [], rm: [], fx: [] };
      const k = this.tick, ph = this.phase === 'play' ? 0 : 1, tl = r1(this.timeLeft);
      const ev = this.event ? [this.event.id, r1(this.event.t)] : 0;
      const fly = this.fly ? [r1(this.fly.x), r1(this.fly.y), this.fly.dir] : 0;
      for (const pl of this.players.values()) {
        if (!pl.conn) continue;
        const p = pl.s;
        pl.conn.send({
          t: 's', k, ph, tl, ev, fly, p: ps, sp: out.sp, rm: out.rm, fx: out.fx,
          me: [pl.ack, p.x, p.y, p.vx, p.vy, p.face, p.grounded ? 1 : 0, p.onPlat ? 1 : 0, p.jumps,
            p.stun, p.inv, p.punchCd, p.punchT, p.lj ? 1 : 0, p.lp ? 1 : 0, p.dropT, p.carried],
        });
      }
    }

    fullItems() {
      const a = [];
      for (const it of this.items.values()) {
        a.push([it.id, it.t, r1(it.x), r1(it.y), it.vx, r1(it.vy), it.v, it.b, r1(Math.max(0, it.arm)), it.m, it.rest ? 1 : 0, r1(it.restT), r1(it.age)]);
      }
      return a;
    }
  }

  return { Room, RUN_TIME };
})();
