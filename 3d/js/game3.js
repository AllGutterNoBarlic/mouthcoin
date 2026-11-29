// MouthCoin 3D client: networking glue, prediction, input, HUD, effects and menus.
(() => {
  'use strict';
  const S = Shared3, V = View3, DT = S.DT, TICK_MS = 1000 / 60, INTERP = 100;
  const EV = Sim3.EV, IT = Sim3.ITEMS;
  const $ = (id) => document.getElementById(id);
  const CSS = V.CSS;
  Net.setup({ id: 'mouthcoin3d', proto: 8, Room: Sim3.Room });

  const WORDS = ['POW!', 'BONK!', 'OOF!', 'YOINK!', 'SLAP!', 'WHAM!', 'RUDE!', 'THWACK!', 'BOING!', 'EAT IT!', 'SPLAT!', 'BAM!'];
  const EVN = {
    [EV.MONSOON]: ['MONEY MONSOON', "IT'S RAINING CASH"], [EV.MOON]: ['MOON GRAVITY', 'BOING BOING BOING'],
    [EV.ANVIL]: ['ANVIL SEASON', 'WATCH THE RED RINGS'], [EV.FRENZY]: ['FINAL FRENZY', 'DOUBLE RAIN. DOUBLE SUCK.'],
    [EV.FLUSH]: ['FLUSH!', 'GET AWAY FROM THE DRAIN'],
    [EV.MOUTH]: ['THE MOUTH IS HUNGRY', 'GET OFF ITS LIPS!'],
    [EV.DISCO]: ['DISCO FEVER', 'COINS ARE WORTH DOUBLE. DANCE.'],
    [EV.BIGHEAD]: ['BIG HEAD MODE', 'HUGE HEADS. EASIER TO HIT.'],
    [EV.GULLS]: ['SEAGULLS!', 'THEY STEAL COINS. PUNCH THEM.'],
  };
  const ITN = {
    [IT.PENNY]: ['A PENNY', 'YOU ARE WINNING. THIS IS YOUR PRIZE.'],
    [IT.LOCK]: ['PIG LOCK', 'NOBODY CAN SUCK YOUR PIG FOR 15S'],
    [IT.MAGNET]: ['MONEY MAGNET', 'HUGE REACH FOR 10S'],
    [IT.TURBO]: ['TURBO LEGS', 'GO FAST. EVEN WHEN FULL.'],
    [IT.MEGA]: ['MEGA GLOVE', 'NEXT 3 PUNCHES TAKE EVERYTHING'],
    [IT.GOLDEN]: ['GOLDEN MOUTH', 'NO LIMIT. COINS WORTH DOUBLE. 10S.'],
    [IT.AUDIT]: ['TAX AUDIT', "THE LEADER'S PIG GETS SHAKEN DOWN"],
    [IT.ROBIN]: ['ROBIN HOOD', "20% OF THE LEADER'S PIG IS YOURS"],
  };

  // ---------------------------------------------------------------- state
  let inGame = false, mySlot = -1, roomCode = '', roundLen = 120;
  let hostSlot = -1, roomPub = false, roomBots = true, recovering = false, busy = false, lastSnapAt = 0;
  const roster = new Map();
  let me = null, pending = [], seq = 0, err = [0, 0, 0], prev = [0, 0, 0];
  let snaps = [], latest = new Map(), prevLatest = new Map(), tOffset = null;
  const items = new Map();
  let phase = 0, timeLeft = 120, round = 0, lv = 0, rot = 0, intro = 0, evId = 0, evT = 0, frenzy = false, flush = false;
  let results = null, pauseOpen = false, now = 0, gain = 0, gainT = 0, combo = 0, depTick = 0, lastSec = -1, lastCount = -1;
  let menuAcc = 0, menuId = -1, feed = [], hintT = 0;
  const nm = (slot) => (roster.has(slot) ? roster.get(slot).name : '???');
  const isMe = (slot) => slot === mySlot;
  let teamsMode = false, tilt = [0, 0], mo = 0, mw = 0, sm = [0, 4, 4, 4, -1];
  const TEAMC = ['#ff3a4a', '#3a8bff'], TEAMN = ['RED', 'BLUE'];
  function teamArr() { if (!teamsMode) return null; const a = [-1, -1, -1, -1, -1, -1, -1, -1]; for (const [sl, r] of roster) a[sl] = r.team; return a; }
  const env = () => ({ lv, rot, grav: evId === EV.MOON ? 0.45 : 1, flush, tm: teamArr(), tilt, mo });

  const TAUNTS = ['COME AT ME', 'MMM MONEY', 'BROKE!', 'NYEH NYEH', 'YUM YUM', 'IS THAT ALL?', 'BOOP', 'GET CHOMPED', 'MY PIG > YOUR PIG', 'CRY ABOUT IT', 'BLEHHH', 'TOO SLOW'];

  // The announcer: a silly synthesized voice for the big moments. One line at a time.
  let sayAt = 0;
  function say(text) {
    if (!window.speechSynthesis || Sfx.muted() || !inGame || now - sayAt < 1300) return;
    sayAt = now;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.pitch = 1.7; u.rate = 1.15; u.volume = 0.9;
      speechSynthesis.speak(u);
    } catch (e) { /* no voices */ }
  }
  let letterT = 0;
  function letterbox(t) { letterT = t; document.body.classList.add('cine'); }
  function buy(u) {
    if (!inGame || phase !== 0 || !me || !S.atHome(me, mySlot, rot)) return;
    Net.send({ t: 'buy', u });
  }

  // ---------------------------------------------------------------- HUD bits
  let bannerT = 0;
  function banner(a, b, color, dur) {
    const el = $('banner');
    el.querySelector('.a').textContent = a;
    el.querySelector('.a').style.color = color || '#ffd23f';
    el.querySelector('.b').textContent = b || '';
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    el.style.opacity = 1;
    bannerT = dur || 2.5;
  }
  function pushFeed(str, color) {
    feed.push({ str, color, t: 6 });
    if (feed.length > 6) feed.shift();
    renderFeed();
  }
  function renderFeed() {
    $('feed').innerHTML = feed.map((f) => '<div style="color:' + f.color + ';opacity:' + Math.min(1, f.t) + '">' + esc(f.str) + '</div>').join('');
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'); }

  const floats = [];
  function floatText(str, x, y, z, color, size, life) {
    const el = document.createElement('div');
    el.className = 'float ol';
    el.textContent = str;
    el.style.color = color || '#fff';
    el.style.fontSize = (size || 26) + 'px';
    $('floats').appendChild(el);
    floats.push({ el, x, y, z, life: life || 1, max: life || 1 });
    if (floats.length > 40) { const f = floats.shift(); f.el.remove(); }
  }
  let flashV = 0;
  function flash() { flashV = 0.45; }

  // Name tags over heads and price tags over pigs
  const tags = new Map(), pigTags = [];
  for (let i = 0; i < 8; i++) {
    const el = document.createElement('div');
    el.className = 'pigtag ol';
    el.innerHTML = '<div class="v"></div><div class="n"></div>';
    el.style.display = 'none';
    $('labels').appendChild(el);
    pigTags.push(el);
  }
  function tagFor(slot) {
    if (!tags.has(slot)) {
      const el = document.createElement('div');
      el.className = 'tagname ol';
      el.innerHTML = '<div class="c"></div><div class="n"></div>';
      $('labels').appendChild(el);
      tags.set(slot, el);
    }
    return tags.get(slot);
  }
  const pt = { x: 0, y: 0, on: true };

  // ---------------------------------------------------------------- network
  function mkItem(a) {
    return { id: a[0], t: a[1], x: a[2], y: a[3], z: a[4], vx: a[5], vy: a[6], vz: a[7], v: a[8], b: a[9], arm: a[10], o: a[11],
      rest: !!a[12], restT: a[13] || 0, age: a[14] || 0, hid: 0, pred: false };
  }

  function setRoster(arr, announce) {
    const seen = new Set();
    for (const a of arr) {
      seen.add(a[0]);
      const old = roster.get(a[0]);
      if (announce && (!old || old.name !== a[1])) pushFeed(a[1] + ' WADDLED IN', CSS[a[0]]);
      roster.set(a[0], { name: a[1], bot: !!a[2], wins: a[3], stars: a[4], team: a[5] == null ? -1 : a[5] });
    }
    for (const slot of [...roster.keys()]) {
      if (seen.has(slot)) continue;
      if (announce) pushFeed(roster.get(slot).name + ' LEFT', '#ccc');
      roster.delete(slot);
      V.removeMouth(slot);
      const t = tags.get(slot);
      if (t) { t.remove(); tags.delete(slot); }
    }
  }

  const handlers = {
    status: (text) => setStatus(text),
    msg(m) {
      if (m.t === 's') { if (inGame && !recovering) onSnap(m); }
      else if (m.t === 'joined') onJoined(m);
      else if (m.t === 'items') { for (const it of m.a) items.set(it[0], mkItem(it)); }
      else if (m.t === 'roster') { hostSlot = m.h; setRoster(m.r, true); }
      else if (m.t === 'round') onRound(m);
      else if (m.t === 'mg') { showResults(null); items.clear(); lastCount = -1; banner('STAR SCRAMBLE!', 'GRAB THE STAR. BE HOLDING IT WHEN TIME RUNS OUT.', '#ffd23f', 4); say('star scramble!'); }
      else if (m.t === 'rres' || m.t === 'mres') onResults(m);
      else if (m.t === 'nope') { toast('NOT ENOUGH MONEY IN YOUR PIG'); Sfx.honk(); }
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

  // The host vanished: the lowest-slot human left takes over from our last snapshot.
  function recoverRoom() {
    const humans = [...roster].filter((e) => !e[1].bot && e[0] !== hostSlot).map((e) => e[0]).sort((x, y) => x - y);
    const players = [...roster].filter((e) => e[0] !== hostSlot).map((e) => ({
      slot: e[0], name: e[1].name, bot: e[1].bot, wins: e[1].wins || 0, stars: e[1].stars || 0, total: 0, team: e[1].team,
      bank: latest.has(e[0]) ? latest.get(e[0]).bank : 0,
    }));
    const rd = phase === 0 ? round : phase === 1 ? Math.min(round + 1, 2) : 0;
    recovering = true; pending = [];
    banner('THE HOST LEFT!', 'FINDING A NEW ONE. HANG ON...', '#ff4d5a', 40);
    Net.recover({
      code: roomCode, name: nm(mySlot), slot: mySlot, rank: Math.max(0, humans.indexOf(mySlot)),
      pub: roomPub, bots: roomBots, restore: { phase, timeLeft, round: rd, lv: phase === 0 ? lv : -1, teams: teamsMode, players },
    });
  }

  function onJoined(m) {
    const was = recovering;
    mySlot = m.slot; roomCode = m.code; roundLen = m.run || 120;
    hostSlot = m.h; roomPub = !!m.pub; roomBots = !!m.bots; recovering = false; busy = false; lastSnapAt = performance.now();
    roster.clear();
    for (const s of [...V.mouths().keys()]) V.removeMouth(s);
    setRoster(m.r, false);
    items.clear();
    phase = m.ph; timeLeft = m.tl; round = m.rd; lv = m.lv; rot = 0; teamsMode = !!m.teams;
    S.setLevel(lv);
    V.level(lv);
    Sfx.setStyle(lv);
    me = S.newPlayerState(mySlot, 0);
    me.team = roster.has(mySlot) ? roster.get(mySlot).team : -1;
    prev = [me.x, me.y, me.z]; err = [0, 0, 0];
    pending = []; seq = 0; snaps = []; latest = new Map(); tOffset = null;
    feed = []; renderFeed(); gain = 0; combo = 0; hintT = 16; lastSec = -1;
    inGame = true;
    $('menu').style.display = 'none';
    V.setDecor(false);
    $('hud').style.display = 'block';
    $('roombtn').style.display = 'block';
    $('roombtn').textContent = 'ROOM ' + roomCode + ' (ESC)';
    $('pcode').textContent = roomCode;
    if (isTouch) $('touch').style.display = 'block';
    setStatus('');
    showResults(m.results && phase !== 0 ? m.results : null);
    try { history.replaceState(null, '', '?room=' + roomCode); } catch (e) { /* file:// */ }
    if (was) banner(hostSlot === mySlot ? 'YOU ARE THE HOST NOW' : 'NEW HOST: ' + nm(hostSlot), 'THE ROOM SURVIVED. CARRY ON.', '#6ddc4b', 3.5);
    else banner('ROOM ' + roomCode, hostSlot === mySlot ? 'YOU ARE HOSTING. SHARE THE CODE!' : 'SHARE THE CODE. PUNCH YOUR FRIENDS.', '#ffd23f', 3.5);
  }

  function onRound(m) {
    round = m.rd; lv = m.lv;
    S.setLevel(lv);
    tilt = [0, 0]; mo = 0;
    V.level(lv);
    Sfx.setStyle(lv);
    items.clear();
    showResults(null);
    lastCount = -1;
    Sfx.setTempo(150);
  }

  function myPickup(it) {
    if (it.t === S.T_BOX) { Sfx.box(); return; }
    combo++; gain += it.v; gainT = 1.2;
    if (combo % 3 === 0) Sfx.nom();
    V.chomp(mySlot);
    Sfx.coin(combo, it.v >= 20);
    V.burst(it.x, it.y + 0.4, it.z, it.v >= 20 ? 12 : 5, it.t === 3 ? 0x55e0ff : 0xffd23f, 4, 3, 0.4, 10);
  }

  function onRemove(id, by) {
    const it = items.get(id);
    if (!it) return;
    items.delete(id);
    const hidden = it.hid > now;
    if (it.t === S.T_ANVIL) {
      const near = me ? Math.max(0.25, 1 - Math.hypot(me.x - it.x, me.z - it.z) / 25) : 0.4;
      Sfx.thud(near); V.addShake(0.5 * near);
      V.burst(it.x, it.y + 0.2, it.z, 14, 0xd9cbb5, 5, 2, 0.5, 15);
      return;
    }
    if (by === mySlot) { if (!it.pred) myPickup(it); }
    else if (by >= 0) {
      if (it.pred) { gain = Math.max(0, gain - it.v); }
      V.chomp(by);
      if (!hidden) V.burst(it.x, it.y + 0.4, it.z, 3, 0xfff6b0, 2, 2, 0.25, 8);
    } else if (!hidden && it.y > -1) V.burst(it.x, it.y + 0.2, it.z, 2, 0xc9c3d6, 1.5, 1, 0.25, 8);
  }

  function pos3(slot) {
    if (slot === mySlot && me) return [me.x, me.y, me.z];
    const p = latest.get(slot);
    return p ? [p.x, p.y, p.z] : [0, 0, 0];
  }

  function onFx(a) {
    switch (a[0]) {
      case 'h': {
        const [, by, to, x, y, z, drop, flags] = a;
        const mine = isMe(by) || isMe(to), mega = flags & 1, bounty = flags & 2, bully = flags & 4, revenge = flags & 8, homeHit = flags & 16;
        Sfx.hit(mine ? 1 : 0.45);
        if (mega) Sfx.bonk(mine ? 1 : 0.5);
        V.addShake(mine ? (mega ? 1.1 : 0.6) : 0.15);
        V.burst(x, y, z, mega ? 30 : 14, 0xffffff, mega ? 9 : 6, 2, 0.4, 6);
        V.ring(x, y, z, mega || flags & 32 ? 0xffd23f : 0xffffff, mega || flags & 32 ? 4.5 : 2.6);
        if (flags & 32 || mega) Sfx.ooh();
        V.burst(x, y, z, 8, 0xffe14d, 5, 3, 0.45, 14);
        floatText(mega ? 'MEGA ' + WORDS[(Math.random() * WORDS.length) | 0] : WORDS[(Math.random() * WORDS.length) | 0], x, y + 1.6, z, '#fff', mega ? 44 : 32, 0.8);
        if (drop > 0) floatText('-$' + drop, x, y + 0.6, z, '#ff4d5a', 22, 1);
        if (bounty && drop > 0) floatText('BOUNTY!', x, y + 2.4, z, '#ffd23f', 22, 1);
        if (flags & 32) { floatText('HAYMAKER!', x, y + 3.4, z, '#ff7a1a', 40, 1.2); V.addShake(mine ? 1.2 : 0.3); if (mine) freezeUntil = now + 140; if (isMe(by)) say('haymaker!'); }
        if (homeHit && !mega) { if (isMe(by)) say('home run!'); floatText('HOME RUN!', x, y + 2.6, z, '#ffd23f', 34, 1.1); V.addShake(mine ? 0.9 : 0.25); }
        if (bully) floatText('BULLY BLOCK: $0', x, y + 0.6, z, '#c9c3d6', 20, 1.1);
        if (revenge) { floatText('REVENGE!', x, y + 3.2, z, '#ff2a3a', 40, 1.2); pushFeed(nm(by) + ' GOT REVENGE ON ' + nm(to) + (drop ? ' (+$' + drop + ')' : ''), CSS[by]); }
        if (isMe(to)) { flash(); gain = 0; combo = 0; }
        if (mine) freezeUntil = now + (mega ? 130 : 75);
        if (drop >= 15) pushFeed(nm(by) + ' PUNCHED $' + drop + ' OUT OF ' + nm(to), CSS[by]);
        break;
      }
      case 'k': {
        const [, by, to, x, y, z, drop] = a;
        Sfx.splat(isMe(by) || isMe(to) ? 1 : 0.4);
        V.burst(x, y, z, 10, 0xc8f0ff, 5, 2, 0.35, 10);
        floatText(Math.random() < 0.5 ? 'PTOO!' : 'SPLAT!', x, y + 1.2, z, '#c8f0ff', 26, 0.7);
        if (drop > 0) floatText('-$' + drop, x, y + 0.4, z, '#ff4d5a', 20, 1);
        if (isMe(to)) { flash(); V.addShake(0.35); }
        break;
      }
      case 'b': {
        const [, slot, x, y, z, drop] = a;
        Sfx.bonk(isMe(slot) ? 1 : 0.5);
        V.addShake(isMe(slot) ? 1 : 0.2);
        V.burst(x, y + 1.5, z, 16, 0xffffff, 6, 2, 0.4, 8);
        floatText('BONK!', x, y + 2.6, z, '#fff', 40, 0.9);
        if (drop > 0) floatText('-$' + drop, x, y + 1.3, z, '#ff4d5a', 22, 1);
        if (isMe(slot)) { flash(); gain = 0; combo = 0; }
        if (drop >= 10) pushFeed('AN ANVIL FLATTENED ' + nm(slot), '#ccc');
        break;
      }
      case 'd': {
        const [, slot, lost, by, ring, stolen, wanted] = a;
        const was = prevLatest.get(slot);
        if (ring && was) V.ring(was.x, Math.max(0, was.y), was.z, 0xffd23f, 4);
        if (ring && was && (wanted || isMe(by) && lost >= 60 || isMe(slot) && lost >= 60)) { V.cinematic(was.x, Math.max(-2, was.y), was.z, 1.3); letterbox(1.3); }
        if (ring && (isMe(by) || isMe(slot) || wanted)) say('ring out!');
        if (!ring && isMe(slot)) say('flushed!');
        if (ring === 2) {
          Sfx.thud(1); Sfx.honk();
          V.burst(0, 0.5, 0, 24, 0xc23a5a, 6, 6, 0.6, 15);
          floatText('GULP!', 0, 2, 0, '#ff4d5a', 44, 1.2);
          if (isMe(slot)) say('gulp!');
        } else if (!ring) {
          Sfx.flush();
          V.burst(0, -1, 0, 20, 0x6fd3ff, 6, 6, 0.6, 15);
          floatText('FLUSHED!', 0, 1.5, 0, '#6fd3ff', 36, 1.2);
        } else {
          Sfx.fall();
          const p = by >= 0 ? pos3(by) : [0, 0, 0];
          floatText('RING OUT!', p[0], p[1] + 3.4, p[2], '#ffd23f', 44, 1.6);
          if (stolen > 0) floatText('+$' + stolen, p[0], p[1] + 2.4, p[2], '#8dff7a', 28, 1.6);
          V.addShake(isMe(by) || isMe(slot) ? 0.8 : 0.3);
        }
        const what = ring === 2 ? 'EATEN BY THE MOUTH' : ring ? 'KNOCKED OFF' : 'FLUSHED';
        if (isMe(slot)) banner(ring === 2 ? 'GULPED!' : ring ? 'YOU FELL OFF!' : 'FLUSHED!', lost > 0 ? (stolen ? nm(by) + ' GRABBED $' + stolen + '. THE REST RAINS BACK.' : '$' + lost + ' RAINS BACK DOWN. GO GET IT.') : 'AT LEAST YOUR MOUTH WAS EMPTY', '#6fd3ff', 2.8);
        else if (isMe(by)) { banner('RING OUT!', stolen ? 'YOU GRABBED $' + stolen : 'SEE YA', '#ffd23f', 2.2); Sfx.star(); }
        pushFeed((by >= 0 && ring === 1 ? nm(by) + ' KNOCKED ' + nm(slot) + ' OFF' : nm(slot) + ' GOT ' + what) + (lost > 0 ? ' ($' + lost + ')' : ''), by >= 0 ? CSS[by] : '#6fd3ff');
        break;
      }
      case 's': {
        const [, thief, owner] = a;
        V.bumpPig(owner);
        if (isMe(owner)) { banner('YOUR PIG IS BEING SUCKED!', nm(thief) + ' IS ROBBING YOU. GO PUNCH THEM.', '#ff4d5a', 2); Sfx.alarm(); }
        else Sfx.slurp();
        if (!isMe(thief)) pushFeed(nm(thief) + ' IS SUCKING ' + nm(owner) + "'S PIG", CSS[thief]);
        break;
      }
      case 'x': onItem(a); break;
      case 'gs': {
        const [, x, y, z, v] = a;
        Sfx.squawk(); floatText(['SQUAWK!', 'MINE!', 'YOINK!', 'CAW!'][(Math.random() * 4) | 0], x, y + 1.2, z, '#ffffff', 26, 1);
        floatText('-$' + v, x, y + 0.4, z, '#ff4d5a', 20, 1);
        break;
      }
      case 'gp': {
        const [, by, x, y, z, v] = a;
        Sfx.squawk(); Sfx.hit(isMe(by) ? 1 : 0.4); V.ring(x, y, z, 0xffffff, 3); V.burst(x, y, z, 18, 0xffffff, 6, 2, 0.6, 8);
        floatText('BIRD BONKED!', x, y + 1.5, z, '#ffffff', 30, 1.2);
        if (v > 0) floatText('+$' + v + ' DROPPED', x, y + 0.5, z, '#8dff7a', 22, 1.2);
        if (isMe(by)) say('bird bonked!');
        break;
      }
      case 'sl0': Sfx.box(); Sfx.alarm(); pushFeed(nm(a[1]) + ' PULLED THE LEVER', CSS[a[1]]); break;
      case 'sl': {
        const [, by, r0, r1, r2, out] = a;
        const msg = { coins: ['JACKPOT!', 'IT RAINS MONEY'], pigs: ['PIG PIG PIG!', nm(by) + "'S PIG GETS $120"], anvils: ['ANVILS!', 'FOR EVERYONE BUT ' + nm(by)], mouths: ['MOUTH MOUTH MOUTH!', nm(by) + ' GETS A GOLDEN MOUTH'], lemons: ['LEMONS.', 'AN ANVIL. FOR ' + nm(by) + '.'], pair: ['A PAIR!', 'A LITTLE SHOWER OF COINS'], none: ['NOTHING', 'THE HOUSE WINS'] }[out] || ['?', ''];
        banner(msg[0], msg[1], out === 'none' || out === 'lemons' ? '#c9c3d6' : '#ffd23f', 2.6);
        if (out === 'none' || out === 'lemons') Sfx.honk(); else { Sfx.star(); say(msg[0].toLowerCase()); }
        void r0; void r1; void r2;
        break;
      }
      case 'mg': { const p = pos3(a[1]); Sfx.star(); floatText('GOT THE STAR!', p[0], p[1] + 3.4, p[2], '#ffd23f', 28, 1.2); if (isMe(a[1])) banner('YOU HAVE THE STAR!', 'RUN. DODGE. SURVIVE.', '#ffd23f', 2); break; }
      case 'mx': { const p = pos3(a[1]); floatText('DROPPED IT!', p[0], p[1] + 3.4, p[2], '#ff4d5a', 26, 1); break; }
      case 'ms': {
        if (a[1] >= 0) { banner(nm(a[1]) + ' WINS THE STAR!', '', '#ffd23f', 3); say(nm(a[1]).toLowerCase() + ' wins the star!'); Sfx.star(); }
        else banner('NOBODY HELD THE STAR', '', '#c9c3d6', 2.5);
        break;
      }
      case 'c': {
        const [, who, att, x, y, z, stolen] = a;
        Sfx.parry(); V.addShake(isMe(who) || isMe(att) ? 0.6 : 0.15); V.ring(x, y, z, 0x8fe3ff, 3.4);
        V.burst(x, y, z, 18, 0xffffff, 7, 2, 0.35, 6);
        floatText('CHOMP BLOCK!', x, y + 1.6, z, '#ffffff', 34, 1.1);
        if (stolen > 0) floatText('+$' + stolen, x, y + 0.6, z, '#8dff7a', 24, 1.1);
        if (isMe(who) || isMe(att)) { freezeUntil = now + 110; say('chomp block!'); }
        pushFeed(nm(who) + ' CHOMP-BLOCKED ' + nm(att), CSS[who]);
        break;
      }
      case 'g': {
        const p = pos3(a[2]);
        Sfx.chomp(); floatText('GOTCHA!', p[0], p[1] + 2.6, p[2], '#fff', 28, 0.9);
        if (isMe(a[2])) banner('GRABBED! PRESS K NOW!', 'BITE BACK, OR MASH ANY BUTTON TO WRIGGLE FREE', '#ff4d5a', 1.6);
        if (isMe(a[1])) banner('GOT ONE!', 'WALK TO THE EDGE, LET GO OF CHOMP TO THROW', '#ffd23f', 1.8);
        break;
      }
      case 'gx': { const p = pos3(a[1]); floatText('WRIGGLED FREE!', p[0], p[1] + 2.6, p[2], '#8dff7a', 24, 1); if (isMe(a[1])) Sfx.box(); break; }
      case 'rv': {
        const p = pos3(a[1]);
        Sfx.parry(); V.ring(p[0], p[1] + 1, p[2], 0x8dff7a, 3.4);
        floatText('BITE BACK!', p[0], p[1] + 3, p[2], '#8dff7a', 36, 1.2);
        if (isMe(a[1])) { banner('REVERSAL!', 'NOW YOU HAVE THEM. GO!', '#8dff7a', 1.8); say('reversal!'); }
        if (isMe(a[2])) banner('THEY BIT BACK!', 'MASH TO WRIGGLE FREE', '#ff4d5a', 1.6);
        pushFeed(nm(a[1]) + ' BIT BACK AT ' + nm(a[2]), CSS[a[1]]);
        break;
      }
      case 'fp': {
        const [, slot, x, y, z, cost] = a;
        floatText('FLAP!', x, y + 2.4, z, '#ffd23f', 30, 0.9);
        if (cost > 0) floatText('-$' + cost, x, y + 1.4, z, '#ff4d5a', 20, 1);
        if (!isMe(slot)) Sfx.djump();
        break;
      }
      case 'th': {
        const [, by, to, x, y, z, drop] = a;
        Sfx.yeet(); floatText('YEET!', x, y + 2.2, z, '#ff7fd0', 40, 1); V.ring(x, y, z, 0xff7fd0, 3);
        if (drop > 0) floatText('-$' + drop, x, y + 1, z, '#ff4d5a', 22, 1);
        if (isMe(by) || isMe(to)) say('yeet!');
        break;
      }
      case 'u': {
        const [, slot, u] = a, b = V.pigWorld(slot, rot), name = Sim3.UPG[u].name;
        Sfx.cash(); V.bumpPig(slot);
        floatText(name + '!', b[0], 5, b[1], CSS[slot], 28, 1.4);
        pushFeed(nm(slot) + ' BOUGHT ' + name, CSS[slot]);
        break;
      }
      case 'sp': {
        const [, owner, who, x, y, z, drop] = a;
        Sfx.hit(isMe(who) || isMe(owner) ? 0.8 : 0.3); floatText('OUCH! SPIKES!', x, y + 1.5, z, '#d8dde8', 26, 1);
        if (drop > 0) floatText('-$' + drop, x, y + 0.5, z, '#ff4d5a', 20, 1);
        break;
      }
      case 'cn': { const b = V.pigWorld(a[1], rot); Sfx.boom(0.5); V.burst(b[0], 3.4, b[1], 8, 0xbbbbbb, 3, 2, 0.4, 4); break; }
      case 'w': {
        const [, by, vic, bounty] = a;
        Sfx.star(); banner('BOUNTY COLLECTED!', nm(by) + ' ROBBED $' + bounty + ' FROM ' + nm(vic) + "'S PIG", '#ff4d5a', 3);
        say('bounty collected!');
        pushFeed(nm(by) + ' COLLECTED THE BOUNTY ON ' + nm(vic) + ' (+$' + bounty + ')', CSS[by]);
        break;
      }
      case 'tn': {
        const p = pos3(a[1]);
        floatText(TAUNTS[a[2] % TAUNTS.length], p[0], p[1] + 3.6, p[2], '#fff', 22, 1.6);
        if (Math.random() < 0.5) Sfx.raspberry(); else Sfx.honk();
        break;
      }
      case 'r': {
        const p = pos3(a[1]);
        floatText('REVENGE GLOVE!', p[0], p[1] + 3.3, p[2], '#ff2a3a', 26, 1.4);
        if (isMe(a[1])) { banner('REVENGE GLOVE READY!', 'YOUR NEXT PUNCH TAKES EVERYTHING THEY CARRY', '#ff2a3a', 3); Sfx.box(); }
        break;
      }
      case 'm': {
        const [, slot, mult, load, total] = a;
        const b = V.pigWorld(slot, rot);
        floatText('x' + mult + ' BANK BONUS! $' + load + ' > $' + total, b[0], 5.5, b[1], '#8dff7a', isMe(slot) ? 30 : 22, 1.8);
        V.burst(b[0], 3, b[1], 10 + Math.round(mult * 8), 0x8dff7a, 6, 4, 0.7, 12);
        V.bumpPig(slot);
        if (isMe(slot)) Sfx.star(); else if (mult >= 2) pushFeed(nm(slot) + ' BANKED $' + load + ' AT x' + mult, CSS[slot]);
        break;
      }
      case 'j':
        say('jackpot!');
        banner('JACKPOT!', 'A $100 COIN IS FALLING. FOLLOW THE GOLD BEAM.', '#ffd23f', 3);
        Sfx.event();
        break;
      case 'e': {
        const e = EVN[a[1]];
        if (e) { banner(e[0] + '!', e[1], a[1] === EV.FRENZY ? '#ff7fd0' : '#ffd23f', 3.2); say(e[0].toLowerCase() + '!'); }
        if (a[1] === EV.FLUSH) Sfx.flush(); else Sfx.event();
        if (a[1] === EV.FRENZY) Sfx.setTempo(195);
        break;
      }
    }
  }

  function onItem(a) {
    const [, slot, id, target, extra] = a;
    const n = ITN[id] || ['???', ''];
    const p = pos3(slot);
    floatText(n[0] + '!', p[0], p[1] + 3, p[2], '#ff7fd0', 26, 1.4);
    if (isMe(slot)) {
      banner('YOU GOT: ' + n[0], n[1], id === IT.PENNY ? '#c9c3d6' : '#ff7fd0', 3);
      if (id === IT.PENNY) Sfx.honk(); else Sfx.box();
    }
    if (id === IT.AUDIT) say('tax audit!');
    if (id === IT.AUDIT) {
      const b = V.pigWorld(target, rot);
      Sfx.siren(); V.bumpPig(target); V.addShake(0.8);
      V.burst(b[0], 3, b[1], 40, 0xffd23f, 9, 6, 0.8, 15);
      floatText('TAX AUDIT! -$' + extra, b[0], 4.5, b[1], '#6ddc4b', 34, 2);
      pushFeed(nm(slot) + ' CALLED THE TAXMAN ON ' + nm(target) + ' (-$' + extra + ')', '#6ddc4b');
      if (isMe(target)) banner('YOU GOT AUDITED!', nm(slot) + ' SHOOK $' + extra + ' OUT OF YOUR PIG', '#6ddc4b', 3);
    } else if (id === IT.ROBIN) {
      const a1 = V.pigWorld(target, rot), b1 = V.pigWorld(slot, rot);
      for (let i = 0; i < 40; i++) setTimeout(() => V.lob(a1[0], 3, a1[1], b1[0], 2.5, b1[1], 0xffd23f, 0.9), i * 25);
      Sfx.siren(); V.bumpPig(target);
      floatText('ROBIN HOOD! -$' + extra, a1[0], 4.5, a1[1], '#6ddc4b', 32, 2);
      pushFeed(nm(slot) + ' ROBIN HOODED $' + extra + ' FROM ' + nm(target), '#6ddc4b');
      if (isMe(target)) banner('ROBIN HOODED!', nm(slot) + ' TOOK $' + extra + ' FROM YOUR PIG', '#6ddc4b', 3);
    } else if (!isMe(slot) && id !== IT.PENNY) pushFeed(nm(slot) + ' GOT ' + n[0], CSS[slot]);
  }

  function onSnap(m) {
    lastSnapAt = performance.now();
    const tm = m.k * TICK_MS, sample = tm - lastSnapAt;
    if (tOffset === null || Math.abs(sample - tOffset) > 300) tOffset = sample;
    else tOffset += (sample - tOffset) * 0.05;
    if (m.lv !== lv) { lv = m.lv; S.setLevel(lv); V.level(lv); Sfx.setStyle(lv); }
    if (m.tt) tilt = m.tt;
    mo = m.mo || 0; mw = m.mw || 0; if (m.sm) sm = m.sm;
    V.setLevelState({ tilt, mo, mw, sm });
    round = m.rd; phase = m.ph; timeLeft = m.tl; intro = m.it;
    const prevEv = evId;
    evId = m.ev ? m.ev[0] : 0; evT = m.ev ? m.ev[1] : 0;
    if (prevEv !== evId) {
      V.setDisco(evId === EV.DISCO); V.setBigHeads(evId === EV.BIGHEAD);
      if (evId === EV.DISCO) Sfx.setStyle(3); else if (prevEv === EV.DISCO) Sfx.setStyle(lv);
    }
    V.updateGulls(m.gl || []);
    frenzy = !!m.fz; flush = !!m.fl;
    const map = new Map();
    for (const a of m.p) {
      const o = { x: a[1], y: a[2], z: a[3], face: a[4], fl: a[5], carried: a[6], bank: a[7], stars: a[8], rage: a[9] || 0, charge: a[10] || 0, upg: a[11] || 0, fenceT: a[12] || 0, mash: a[13] || 0 };
      map.set(a[0], o);
      const r = roster.get(a[0]);
      if (r) r.stars = o.stars;
      const old = latest.get(a[0]);
      if (!old) continue;
      if (o.bank > old.bank && (o.fl & 16)) {
        const b = V.pigWorld(a[0], m.rot), n = Math.min(4, Math.ceil((o.bank - old.bank) / 15));
        for (let i = 0; i < n; i++) V.lob(o.x, o.y + 1.4, o.z, b[0], 2.8, b[1], 0xffd23f, 0.35);
        if (isMe(a[0]) && depTick++ % 2 === 0) Sfx.dep();
      }
      if (o.fl & 64 && o.carried > old.carried) {
        // Siphon stream from someone's pig into the sucker's mouth
        let best = -1, bd = 1e9;
        for (let i = 0; i < 8; i++) { const b = V.pigWorld(i, m.rot), d = Math.hypot(b[0] - o.x, b[1] - o.z); if (d < bd) { bd = d; best = i; } }
        const b = V.pigWorld(best, m.rot);
        for (let i = 0; i < 2; i++) V.lob(b[0], 2.6, b[1], o.x, o.y + 1.3, o.z, 0xffd23f, 0.3);
        if (isMe(a[0]) && depTick++ % 3 === 0) Sfx.slurp();
      }
      if (!isMe(a[0])) {
        if ((o.fl & 4) && !(old.fl & 4)) Sfx.whoosh(0.3);
      }
    }
    prevLatest = latest;
    latest = map;
    snaps.push({ tm, p: map });
    if (snaps.length > 30) snaps.shift();
    for (const a of m.sp) {
      const it = mkItem(a);
      items.set(a[0], it);
      if (it.b === 2 && it.o !== mySlot) { V.spitAnim(it.o); Sfx.spit(0.35); }
    }
    for (const a of m.rm) onRemove(a[0], a[1]);
    for (const a of m.fx) onFx(a);
    if (phase === 0 && intro <= 0) {
      const sec = Math.ceil(timeLeft);
      if (sec !== lastSec) { lastSec = sec; if (sec <= 10 && sec > 0) Sfx.tick(); }
    }
    reconcile(m);
  }

  // Rewind to the host's state for our own mouth, then replay inputs it hasn't seen.
  function reconcile(m) {
    if (!me) return;
    const a = m.me, ox = me.x, oy = me.y, oz = me.z;
    me.x = a[1]; me.y = a[2]; me.z = a[3]; me.vx = a[4]; me.vy = a[5]; me.vz = a[6]; me.face = a[7];
    me.grounded = !!a[8]; me.stun = a[9]; me.inv = a[10]; me.punchCd = a[11]; me.punchT = a[12]; me.spitCd = a[13];
    me.lj = !!a[14]; me.lp = !!a[15]; me.ls = !!a[16]; me.carried = a[17]; me.turbo = a[18]; me.fell = !!a[19];
    me.charge = a[20]; me.charging = !!a[21]; me.chompT = a[22]; me.chompCd = a[23]; me.lc = !!a[24]; me.held = !!a[25]; me.holding = !!a[26]; me.pch = a[27]; me.flaps = a[28] == null ? 1 : a[28];
    while (pending.length && pending[0].s <= a[0]) pending.shift();
    const L = S.LEVELS[lv], e = env();
    e.rot = m.rot;
    const moving = phase === 0 && intro <= 0;
    for (const i of pending) { S.stepPlayer(me, i.b, e); if (moving) e.rot += L.w * DT; }
    rot = e.rot;
    const dx = ox - me.x, dy = oy - me.y, dz = oz - me.z;
    if (dx * dx + dy * dy + dz * dz > 25) { err = [0, 0, 0]; prev = [me.x, me.y, me.z]; }
    else { err[0] += dx; err[1] += dy; err[2] += dz; prev[0] -= dx; prev[1] -= dy; prev[2] -= dz; }
  }

  function onResults(m) {
    results = m;
    items.clear();
    if (m.t === 'rres') {
      Sfx.end(); Sfx.setTempo(150);
      if (m.win === mySlot || (m.bonus && m.bonus[1] === mySlot)) setTimeout(() => Sfx.star(), 900);
      const w = m.rank.find((r) => r[0] === m.win);
      say(w ? w[1].toLowerCase() + ' wins the level!' : 'nobody banked anything. wow.');
    } else { Sfx.star(); const w = m.rank.find((r) => r[0] === m.win); say(w ? w[1].toLowerCase() + ' is the biggest mouth!' : 'everyone loses!'); }
    showResults(m);
  }

  function showResults(m) {
    results = m;
    const el = $('results'), p = $('respanel');
    if (!m) { el.style.display = 'none'; return; }
    el.style.display = 'flex';
    let h = '';
    if (m.t === 'rres') {
      h += '<h2>LEVEL ' + (m.rd + 1) + ' DONE!</h2>';
      const w = m.rank.find((r) => r[0] === m.win);
      if (m.totals) h += '<div class="win"><span style="color:' + TEAMC[0] + '">RED $' + m.totals[0] + '</span> VS <span style="color:' + TEAMC[1] + '">BLUE $' + m.totals[1] + '</span><br>' + (m.tw >= 0 ? '<span style="color:' + TEAMC[m.tw] + '">' + TEAMN[m.tw] + '</span> TEAM WINS &#9733;' : 'A TIE!') + '</div>';
      else h += '<div class="win">' + (w ? '<span style="color:' + CSS[w[0]] + '">' + esc(w[1]) + "</span>'S PIG WINS &#9733;" : 'NOBODY BANKED A CENT. WOW.') + '</div>';
      h += '<table>' + m.rank.map((r, i) => '<tr><td>' + (i + 1) + '.</td><td style="color:' + CSS[r[0]] + '">' + esc(r[1]) + '</td><td class="n">$' + r[2] + '</td><td class="n">' + '&#9733;'.repeat(r[3]) + '</td></tr>').join('') + '</table>';
      h += '<div class="bonus" id="bonusline"></div>';
      const nxt = m.next >= 0 ? 'STAR SCRAMBLE, THEN: ' + S.LEVELS[m.next].name : 'FINAL RESULTS NEXT';
      h += '<div class="next">' + nxt + ' IN <span id="rescount"></span></div>';
      p.innerHTML = h;
      if (m.bonus) {
        setTimeout(() => {
          const b = $('bonusline');
          if (!b || results !== m) return;
          b.innerHTML = 'BONUS STAR &#9733; ' + esc(m.bonus[0]) + ': <span style="color:' + CSS[m.bonus[1]] + '">' + esc(m.bonus[2]) + '</span> (' + m.bonus[3] + (m.bonus[4] === 'hits' ? ' HITS' : m.bonus[4] === 'spat' ? ' SPITS' : ' $') + ')';
          Sfx.box();
        }, 1600);
      }
    } else {
      const w = m.rank.find((r) => r[0] === m.win);
      h += '<h2>MATCH OVER!</h2>';
      if (m.tstars) h += '<div class="win">' + (m.tw >= 0 ? '<span style="color:' + TEAMC[m.tw] + '">' + TEAMN[m.tw] + ' TEAM</span> WINS THE MATCH' : 'THE TEAMS TIED') + ' (' + m.tstars[0] + ' VS ' + m.tstars[1] + ' STARS)</div>';
      else h += '<div class="win">' + (w ? '<span style="color:' + CSS[w[0]] + '">' + esc(w[1]) + '</span> IS THE BIGGEST MOUTH' : 'EVERYONE LOSES') + '</div>';
      h += '<table>' + m.rank.map((r, i) => '<tr><td>' + (i + 1) + '.</td><td style="color:' + CSS[r[0]] + '">' + esc(r[1]) + '</td><td class="n">' + '&#9733;'.repeat(r[2]) + (r[2] ? '' : '-') + '</td><td class="n">$' + r[3] + '</td></tr>').join('') + '</table>';
      h += '<div class="next">NEW MATCH IN <span id="rescount"></span></div>';
      p.innerHTML = h;
    }
  }

  // ---------------------------------------------------------------- input
  const KEYMAP = {
    KeyA: S.LEFT, ArrowLeft: S.LEFT, KeyD: S.RIGHT, ArrowRight: S.RIGHT, KeyW: S.UP, ArrowUp: S.UP, KeyS: S.DOWN, ArrowDown: S.DOWN,
    Space: S.JUMP, KeyJ: S.PUNCH, KeyZ: S.PUNCH, KeyK: S.CHOMP, KeyC: S.CHOMP, KeyI: S.SPIT, KeyX: S.SPIT, KeyL: S.SUCK, ShiftLeft: S.SUCK, ShiftRight: S.SUCK, KeyE: S.SUCK,
  };
  const keys = new Set();
  let mouseBits = 0, touchBits = 0, stickBits = 0, latched = 0;
  const TAPS = S.JUMP | S.PUNCH | S.SPIT | S.CHOMP;
  addEventListener('keydown', (e) => {
    if (!inGame) return;
    if (e.code === 'Escape') { togglePause(); return; }
    if (pauseOpen) return;
    if (!e.repeat && /^Digit[123]$/.test(e.code)) { buy(Number(e.code.slice(5))); return; }
    if (!e.repeat && e.code === 'KeyT') { Net.send({ t: 'tn' }); return; }
    if (KEYMAP[e.code]) { keys.add(e.code); latched |= KEYMAP[e.code] & TAPS; e.preventDefault(); }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); mouseBits = 0; touchBits = 0; stickBits = 0; });
  const cv = $('game');
  cv.addEventListener('mousedown', (e) => { if (e.button === 0) { mouseBits |= S.PUNCH; latched |= S.PUNCH; } if (e.button === 2) { mouseBits |= S.SPIT; latched |= S.SPIT; } });
  addEventListener('mouseup', (e) => { if (e.button === 0) mouseBits &= ~S.PUNCH; if (e.button === 2) mouseBits &= ~S.SPIT; });
  addEventListener('contextmenu', (e) => { if (inGame) e.preventDefault(); });
  function inputBits() {
    let b = mouseBits | touchBits | stickBits | latched;
    latched = 0;
    for (const k of keys) b |= KEYMAP[k];
    if ((b & S.LEFT) && (b & S.RIGHT)) b &= ~(S.LEFT | S.RIGHT);
    if ((b & S.UP) && (b & S.DOWN)) b &= ~(S.UP | S.DOWN);
    return b;
  }

  // Touch: a joystick on the left (8 directions) and four buttons on the right.
  let isTouch = false;
  addEventListener('touchstart', () => {
    if (isTouch) return;
    isTouch = true;
    if (inGame) $('touch').style.display = 'block';
  }, { passive: true });
  (() => {
    const stick = $('stick'), knob = $('knob');
    let id = null;
    const move = (t) => {
      const r = stick.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let dx = t.clientX - cx, dy = t.clientY - cy;
      const d = Math.hypot(dx, dy), max = r.width / 2 - 20;
      if (d > max) { dx *= max / d; dy *= max / d; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      stickBits = 0;
      if (d > 14) {
        const a = Math.atan2(dy, dx), oct = Math.round(a / (Math.PI / 4));
        const dirs = { 0: S.RIGHT, 1: S.RIGHT | S.DOWN, 2: S.DOWN, 3: S.DOWN | S.LEFT, 4: S.LEFT, '-4': S.LEFT, '-3': S.LEFT | S.UP, '-2': S.UP, '-1': S.UP | S.RIGHT };
        stickBits = dirs[oct] || 0;
      }
    };
    stick.addEventListener('touchstart', (e) => { e.preventDefault(); id = e.changedTouches[0].identifier; move(e.changedTouches[0]); }, { passive: false });
    stick.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === id) move(t); }, { passive: false });
    const end = (e) => { for (const t of e.changedTouches) if (t.identifier === id) { id = null; stickBits = 0; knob.style.transform = ''; } };
    stick.addEventListener('touchend', end); stick.addEventListener('touchcancel', end);
    for (const el of document.querySelectorAll('.tb')) {
      const bit = Number(el.dataset.k);
      el.addEventListener('touchstart', (e) => { e.preventDefault(); touchBits |= bit; latched |= bit & TAPS; el.classList.add('on'); }, { passive: false });
      const off = (e) => { e.preventDefault(); touchBits &= ~bit; el.classList.remove('on'); };
      el.addEventListener('touchend', off, { passive: false }); el.addEventListener('touchcancel', off, { passive: false });
    }
  })();

  // ---------------------------------------------------------------- tick (60 Hz)
  function myFlags() { const p = latest.get(mySlot); return p ? p.fl : 0; }

  function tick() {
    const e = env();
    if (inGame && me) {
      const bits = pauseOpen ? 0 : inputBits();
      if (Net.up() && !recovering) {
        seq++;
        Net.send({ t: 'i', s: seq, b: bits });
        pending.push({ s: seq, b: bits });
        if (pending.length > 180) pending.shift();
      }
      prev = [me.x, me.y, me.z];
      const ev = S.stepPlayer(me, bits, e);
      if (ev & 1) { Sfx.jump(); V.burst(me.x, me.y + 0.1, me.z, 5, 0xffffff, 2, 1, 0.3, 6); }
      if (ev & 2) { if (me.pch > 0.5) Sfx.haymaker(); else Sfx.whoosh(1); }
      if (ev & 32) Sfx.chomp();
      if (me.charging && (seq % 7 === 0)) Sfx.charge(me.charge);
      if (ev & 4) { Sfx.spit(1); V.spitAnim(mySlot); }
      if (ev & 128) { Sfx.djump(); Sfx.spit(1); V.burst(me.x, me.y, me.z, 12, 0xffd23f, 4, -2, 0.5, 10); }
      if (ev & 8) V.burst(me.x, me.y + 0.1, me.z, 4, 0xe8dcc0, 2, 0.5, 0.25, 6);
      if (phase === 0 && intro <= 0) rot += S.LEVELS[lv].w * DT;
    } else if (!inGame) {
      menuAcc += 6 * DT; // decorative rain behind the title screen
      while (menuAcc >= 1) {
        menuAcc--;
        const r = Math.random(), t = r < 0.6 ? 0 : r < 0.85 ? 1 : r < 0.95 ? 2 : 3;
        const a = Math.random() * 6.283, d = 2.8 + Math.sqrt(Math.random()) * 8;
        items.set(menuId, mkItem([menuId, t, Math.cos(a) * d, 16, Math.sin(a) * d, 0, -2, 0, 1, 0, 0, -1]));
        menuId--;
      }
    }
    const fl = myFlags();
    const reach = fl & 256 ? 3.6 : me && me.suck ? 3.0 : 1.15;
    for (const it of items.values()) {
      S.stepItem(it, e);
      if (!inGame) { if (it.rest && it.restT > 2.5) items.delete(it.id); continue; }
      if (it.y < -6) { items.delete(it.id); continue; }
      // Hide money the moment we touch it; the host confirms a beat later.
      if (me && me.stun <= 0 && !me.fell && !it.pred && it.t !== S.T_ANVIL && it.b !== 2 && it.b !== 3 && it.arm <= 0 && (phase === 0 || (phase === 3 && it.t === S.T_STAR)) &&
          (it.t === S.T_BOX || it.t === S.T_STAR || (fl & 512) || me.carried < S.CAP) && S.canReach(me, it, reach)) {
        it.pred = true; it.hid = now + 600;
        if (reach > 1.5) V.lob(it.x, it.y + 0.3, it.z, me.x, me.y + 1.3, me.z, it.t === 3 ? 0x55e0ff : 0xffd23f, 0.2);
        myPickup(it);
      }
    }
    for (let i = 0; i < 3; i++) err[i] *= 0.8;
    if (gainT > 0 && (gainT -= DT) <= 0) { gain = 0; combo = 0; }
    if (hintT > 0) hintT -= DT;
  }

  // ---------------------------------------------------------------- frame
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
      const dx = pb.x - pa.x, dz = pb.z - pa.z;
      if (dx * dx + dz * dz > 36) return pb;
      let df = pb.face - pa.face;
      while (df > Math.PI) df -= Math.PI * 2;
      while (df < -Math.PI) df += Math.PI * 2;
      return { x: pa.x + dx * k, y: pa.y + (pb.y - pa.y) * k, z: pa.z + dz * k, face: pa.face + df * k, fl: pb.fl, carried: pb.carried, charge: pb.charge };
    }
    const s = a || b;
    return s ? s.p.get(slot) : null;
  }

  function leaderSlot() {
    let best = -1, bb = 0;
    for (const [slot, p] of latest) if (p.bank > bb) { bb = p.bank; best = slot; }
    return best;
  }

  let lastFrame = 0, freezeUntil = 0;
  const screaming = new Set();
  function render(alpha, dt) {
    const owners = new Map();
    for (const [slot] of roster) {
      const p = latest.get(slot);
      const home = slot === mySlot && me ? S.atHome(me, mySlot, rot) : !!(p && p.fl & 8192);
      owners.set(slot, { bank: p ? p.bank : 0, lock: p ? !!(p.fl & 128) : false, home, upg: p ? p.upg : 0, mood: p && p.fl & 16 ? 1 : 0 });
    }
    // A pig being sucked cries
    for (const [, p] of latest) {
      if (!(p.fl & 64)) continue;
      let best = -1, bd = 1e9;
      for (let i = 0; i < 8; i++) { const b = V.pigWorld(i, rot), d = Math.hypot(b[0] - p.x, b[1] - p.z); if (d < bd) { bd = d; best = i; } }
      if (owners.has(best)) owners.get(best).mood = 2;
    }
    V.updatePigs(inGame ? rot : 0, inGame ? owners : new Map(), now, dt);
    V.updateItems(items, now, inGame ? lv : 0);
    const lead = leaderSlot();
    let focus = null;
    if (inGame) {
      const rt = now + tOffset - INTERP;
      for (const slot of roster.keys()) {
        let d;
        if (slot === mySlot && me) {
          const sm = latest.get(mySlot);
          const fl = (me.grounded ? 1 : 0) | (me.stun > 0 ? 2 : 0) | (me.punchT > 0 ? 4 : 0) | (me.inv > 0 ? 8 : 0) | (me.suck ? 32 : 0) |
            (S.atHome(me, mySlot, rot) ? 8192 : 0) | (me.charging ? 16384 : 0) | (me.chompT > 0 ? 32768 : 0) | (me.held ? 65536 : 0) | (me.holding ? 131072 : 0) |
            (sm ? sm.fl & ~(1 | 2 | 4 | 8 | 32 | 8192 | 16384 | 32768 | 65536 | 131072) : 0);
          d = { x: prev[0] + (me.x - prev[0]) * alpha + err[0], y: prev[1] + (me.y - prev[1]) * alpha + err[1], z: prev[2] + (me.z - prev[2]) * alpha + err[2], face: me.face, fl, carried: me.carried, charge: me.charge };
          focus = [d.x, d.z];
        } else d = remote(slot, rt);
        if (!d) continue;
        d.leader = slot === lead && !teamsMode;
        d.team = teamsMode && roster.has(slot) ? roster.get(slot).team : -1;
        V.updateMouth(slot, d, now, dt);
        // Falling off the world: scream
        if (d.y < -0.8 && !screaming.has(slot)) {
          screaming.add(slot);
          floatText('AAAAAAAAA!', d.x, d.y + 2.5, d.z, '#ffffff', slot === mySlot ? 34 : 24, 1.4);
          if (slot === mySlot || Math.random() < 0.5) Sfx.scream();
        } else if (d.y > -0.2) screaming.delete(slot);
        if (d.y > -2) V.addShadow(d.x, d.z, d.y, lv, 1.6 + Math.min(1, d.carried / S.CAP) * 0.6);
        // name tag
        const tag = tagFor(slot);
        V.project(d.x, d.y + 3.1 + Math.min(1, d.carried / S.CAP) * 0.3, d.z, pt);
        tag.style.display = pt.on && d.y > -3 ? 'block' : 'none';
        tag.style.left = pt.x + 'px'; tag.style.top = pt.y + 'px';
        tag.className = 'tagname ol' + (slot === mySlot ? ' me' : '');
        const c = tag.firstChild, n = tag.lastChild;
        const mult = S.bankMult(d.carried);
        const ctext = d.carried > 0 ? '$' + d.carried + (mult > 1 ? ' x' + mult : '') + (d.carried >= S.CAP ? ' FULL' : '') : '';
        if (c.textContent !== ctext) c.textContent = ctext;
        c.className = 'c' + (d.carried >= S.CAP ? ' full' : '');
        const held = latest.get(slot);
        const ntext = (d.fl & 65536 ? 'MASH! ' + '\u25CF'.repeat(held ? held.mash || 0 : 0) + '\u25CB'.repeat(Math.max(0, Sim3.MASH_FREE - (held ? held.mash || 0 : 0))) + ' ' : '') + (d.fl & 262144 ? 'WANTED! ' : '') + nm(slot);
        if (n.textContent !== ntext) n.textContent = ntext;
        n.style.color = d.fl & 262144 ? '#ff4d5a' : slot === mySlot ? '#fff' : CSS[slot];
      }
    }
    for (let i = 0; i < 8; i++) {
      const el = pigTags[i], o = owners.get(i);
      if (!inGame || !o) { el.style.display = 'none'; continue; }
      const b = V.pigWorld(i, rot);
      V.project(b[0], 4.2 + Math.min(0.45, o.bank / 3000) * 3, b[1], pt);
      el.style.display = 'block';
      el.style.left = pt.x + 'px'; el.style.top = pt.y + 'px';
      const v = '$' + o.bank;
      if (el.firstChild.textContent !== v) el.firstChild.textContent = v;
      const n = nm(i) + (o.lock ? ' (LOCKED)' : '');
      if (el.lastChild.textContent !== n) el.lastChild.textContent = n;
      el.lastChild.style.color = CSS[i];
    }
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i];
      f.life -= dt;
      if (f.life <= 0) { f.el.remove(); floats.splice(i, 1); continue; }
      f.y += dt * 1.4;
      V.project(f.x, f.y, f.z, pt);
      f.el.style.left = pt.x + 'px'; f.el.style.top = pt.y + 'px';
      f.el.style.opacity = Math.min(1, f.life / f.max * 3);
    }
    V.setOrbit(inGame && (phase === 1 || phase === 2));
    if (now >= freezeUntil) V.render(now, dt, flush && inGame, focus);
    if (inGame) hud(dt);
  }

  function hud(dt) {
    const tl = Math.max(0, Math.ceil(timeLeft));
    const t = $('timer');
    if (phase === 0 || phase === 3) {
      t.style.display = 'block';
      const tt = t.querySelector('.t');
      const s = ((tl / 60) | 0) + ':' + String(tl % 60).padStart(2, '0');
      if (tt.textContent !== s) tt.textContent = s;
      tt.className = 't' + (tl <= 10 && intro <= 0 ? ' low' : '');
      const lvText = phase === 3 ? 'STAR SCRAMBLE: HOLD THE STAR!' : 'LEVEL ' + (round + 1) + '/3: ' + S.LEVELS[lv].name;
      if (t.querySelector('.lv').textContent !== lvText) t.querySelector('.lv').textContent = lvText;
      const ev = evId && EVN[evId] ? EVN[evId][0] + ' ' + Math.ceil(evT) : frenzy ? 'FINAL FRENZY: DOUBLE EVERYTHING' : '';
      if (t.querySelector('.ev').textContent !== ev) t.querySelector('.ev').textContent = ev;
    } else t.style.display = 'none';
    // Countdown at the start of each level
    const c = $('count');
    if (phase === 3 && intro > 0) { const n = Math.ceil(intro); if (n !== lastCount) { lastCount = n; Sfx.count(false); c.textContent = n; } }
    else if (phase === 3 && lastCount > 0) { lastCount = 0; c.textContent = 'GO!'; Sfx.count(true); setTimeout(() => { if (lastCount === 0) c.textContent = ''; }, 700); }
    else if (phase === 0 && intro > 0) {
      const n = Math.ceil(intro);
      if (n !== lastCount) { if (lastCount <= 0) say(S.LEVELS[lv].name.toLowerCase()); lastCount = n; Sfx.count(false); c.textContent = n; banner(S.LEVELS[lv].name, S.LEVELS[lv].sub, '#ffd23f', 3); }
    } else if (lastCount > 0 && phase === 0) { lastCount = 0; c.textContent = 'CHOMP!'; Sfx.count(true); setTimeout(() => { if (lastCount === 0) c.textContent = ''; }, 700); }
    else if (phase !== 0 && phase !== 3) c.textContent = '';
    const mine = latest.get(mySlot);
    const carried = me ? me.carried : 0, fl = mine ? mine.fl : 0;
    const bm = S.bankMult(carried);
    const cs = '$' + carried + (bm > 1 ? ' x' + bm : '');
    if ($('carried').textContent !== cs) $('carried').textContent = cs;
    $('capbar').firstChild.style.width = Math.min(100, (carried / S.CAP) * 100) + '%';
    $('capbar').className = 'bar' + (carried >= S.CAP && !(fl & 512) ? ' full' : '');
    const bs = '$' + (mine ? mine.bank : 0);
    if ($('bank').textContent !== bs) $('bank').textContent = bs;
    $('bank').style.color = CSS[mySlot] || '#fff';
    const buffs = [];
    if (fl & 128) buffs.push('PIG LOCKED');
    if (fl & 256) buffs.push('MAGNET');
    if (fl & 512) buffs.push('GOLDEN MOUTH');
    if (fl & 1024) buffs.push('MEGA GLOVE');
    if (fl & 2048) buffs.push('TURBO');
    if (me && S.atHome(me, mySlot, rot)) buffs.push('<span style="color:#ffd23f">HOME TURF: BIG FIST</span>');
    const rage = mine ? mine.rage : 0;
    if (fl & 4096) buffs.push('<span style="color:#ff2a3a">REVENGE GLOVE READY</span>');
    else if (rage > 0) buffs.push('REVENGE ' + '&#9679;'.repeat(rage) + '&#9675;'.repeat(3 - rage));
    // Pig shop (only at your own pig)
    const shop = $('shop'), showShop = phase === 0 && intro <= 0 && me && S.atHome(me, mySlot, rot);
    shop.style.display = showShop ? 'flex' : 'none';
    if (showShop) {
      const bank = mine ? mine.bank : 0, upg = mine ? mine.upg : 0;
      for (const u of [1, 2, 3]) {
        const el = $('shop' + u), info = Sim3.UPG[u], owned = upg & (1 << (u - 1));
        const label = u + ' ' + info.name + (owned ? (u === 2 ? ' ' + Math.ceil(mine.fenceT) + 'S' : ' OWNED') : ' $' + info.cost);
        if (el.textContent !== label) el.textContent = label;
        el.className = 'shopb' + (owned ? ' owned' : bank < info.cost ? ' poor' : '');
      }
    }
    if (mine && mine.fl & 262144) buffs.push('<span style="color:#ff4d5a">WANTED! RING-OUTS ROB YOUR PIG</span>');
    if (gain > 0) buffs.push('<span style="color:#8dff7a;font-size:24px">+$' + gain + '</span>');
    const bh = buffs.join('<br>');
    if ($('buffs').innerHTML !== bh) $('buffs').innerHTML = bh;
    // Scoreboard
    const rows = [...latest].filter((e) => roster.has(e[0])).sort((a, b) => b[1].bank - a[1].bank);
    const html = rows.map((e) => {
      const r = roster.get(e[0]);
      return '<div class="r' + (e[0] === mySlot ? ' me' : '') + '"><span style="color:' + (e[0] === mySlot ? '#fff' : CSS[e[0]]) + '">' + esc(r.name) + '</span>' +
        '<span class="st">' + (r.stars ? '&#9733;' + r.stars : '') + '</span><span>$' + e[1].bank + '</span><span class="dot" style="background:' + CSS[e[0]] + '"></span></div>';
    }).join('');
    let teamHtml = '';
    if (teamsMode) {
      const tt = [0, 0];
      for (const e of rows) { const r = roster.get(e[0]); if (r.team >= 0) tt[r.team] += e[1].bank; }
      teamHtml = '<div class="r" style="font-size:22px"><span style="color:' + TEAMC[0] + '">RED $' + tt[0] + '</span><span style="color:' + TEAMC[1] + '">BLUE $' + tt[1] + '</span></div>';
    }
    if ($('board').innerHTML !== teamHtml + html) $('board').innerHTML = teamHtml + html;
    // Banner fade, feed fade
    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').style.opacity = 0; }
    let ch = false;
    for (const f of feed) { f.t -= dt; if (f.t < 1) ch = true; }
    while (feed.length && feed[0].t <= 0) { feed.shift(); ch = true; }
    if (ch) renderFeed();
    // Context hint along the bottom
    let hint = '';
    if (phase === 3 && me) hint = latest.get(mySlot) && latest.get(mySlot).fl & 524288 ? '<b>YOU HAVE THE STAR.</b> DON\'T GET HIT.' : 'GRAB THE STAR, OR <b>PUNCH WHOEVER HAS IT</b>';
    if (phase === 0 && me) {
      const b = V.pigWorld(mySlot, rot), atOwn = Math.hypot(me.x - b[0], me.z - b[1]) < S.BANK_ZONE;
      let atOther = -1;
      for (let i = 0; i < 8; i++) { if (i === mySlot || !roster.has(i)) continue; const p = V.pigWorld(i, rot); if (Math.hypot(me.x - p[0], me.z - p[1]) < S.BANK_ZONE) atOther = i; }
      if (atOther >= 0 && !(fl & 64)) hint = 'HOLD <b>L / SHIFT</b> TO SUCK ' + esc(nm(atOther)) + "'S PIG. CAREFUL: IT'S THEIR HOME TURF";
      else if (S.LEVELS[lv].pillar && S.LEVELS[lv].pillar.slots && Math.hypot(me.x, me.z) < 4.5 && sm[0] === 0) hint = '<b>PUNCH THE SLOT MACHINE</b> TO PULL THE LEVER';
      else if (atOwn && carried === 0) hint = '<b>HOME TURF</b>: BIG FIST HERE. <b>1 2 3</b> BUY PIG UPGRADES';
      else if (fl & 64) hint = 'SLURRRRP...';
      else if (fl & 4096) hint = '<b>REVENGE GLOVE</b>: PUNCH SOMEONE FAT FOR EVERYTHING THEY CARRY';
      else if (carried > 0 && !atOwn && carried < S.CAP) { const nx = carried >= 100 ? [150, 2.5] : carried >= 50 ? [100, 2] : [50, 1.5]; hint = (bm > 1 ? 'BANK NOW FOR <b>x' + bm + '</b>, OR ' : '') + 'GET TO $' + nx[0] + ' FOR <b>x' + nx[1] + '</b>'; }
      else if (carried >= S.CAP && !atOwn) hint = 'FULL MOUTH = <b>x2.5</b>. GET HOME ALIVE.';
      else if (me.holding) hint = 'WALK THEM TO THE EDGE. <b>LET GO OF K</b> TO THROW';
      else if (me.held) hint = '<b>MASH ANY BUTTON</b> TO WRIGGLE FREE! ' + '&#9679;'.repeat(mine ? mine.mash || 0 : 0) + '&#9675;'.repeat(Math.max(0, Sim3.MASH_FREE - (mine ? mine.mash || 0 : 0)));
      else if (!me.grounded && me.flaps > 0 && me.y > -3.5 && S.groundAt(S.LEVELS[lv], me.x, me.z, mo) === -Infinity) hint = '<b>PRESS SPACE TO FLAP BACK!</b> (COSTS A QUARTER OF YOUR MOUTH)';
      else if (me.charging) hint = 'CHARGING... <b>LET GO OF J</b> TO SWING';
      else if (hintT > 0) hint = '<b>J</b> PUNCH (HOLD TO CHARGE) &nbsp; <b>K</b> CHOMP: BLOCK / GRAB &nbsp; <b>I</b> SPIT &nbsp; <b>HOLD L</b> SUCK &nbsp; <b>T</b> TAUNT';
    }
    if ($('hint').innerHTML !== hint) $('hint').innerHTML = hint;
    if (phase !== 0 && results) { const rc = $('rescount'); if (rc) rc.textContent = Math.max(0, Math.ceil(timeLeft)); }
    if (flashV > 0) { flashV = Math.max(0, flashV - dt * 1.5); }
    if (letterT > 0 && (letterT -= dt) <= 0) document.body.classList.remove('cine');
    $('flash').style.opacity = flashV;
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
    if (inGame && !recovering && !Net.isHost() && t - lastSnapAt > 6000) Net.drop();
    render(acc / TICK_MS, dt / 1000);
    lastFrame = t;
  }

  // ---------------------------------------------------------------- menus
  const nameEl = $('name'), codeEl = $('code');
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
    Sim3.setTeams(mode === 'create' && $('teams').checked);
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
    for (const s of [...V.mouths().keys()]) V.removeMouth(s);
    for (const [, t] of tags) t.remove();
    tags.clear();
    results = null; evId = 0; phase = 0; feed = []; renderFeed(); lv = 0; rot = 0; flush = false;
    V.level(0);
    togglePause(false);
    showResults(null);
    $('menu').style.display = 'flex';
    V.setDecor(true); V.setDisco(false); V.setBigHeads(false); V.updateGulls([]);
    $('hud').style.display = 'none';
    $('roombtn').style.display = 'none';
    $('touch').style.display = 'none';
    $('banner').style.opacity = 0;
    setStatus(msg || '');
    Sfx.setTempo(150);
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* file:// */ }
  }

  $('btnQuick').onclick = () => start('quick');
  $('btnCreate').onclick = () => start('create');
  $('btnJoin').onclick = () => start('code');
  nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(codeEl.value.trim() ? 'code' : 'quick'); });
  codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') start('code'); });
  $('roombtn').onclick = () => togglePause();
  for (const u of [1, 2, 3]) $('shop' + u).onclick = () => buy(u);
  $('btnResume').onclick = () => togglePause(false);
  $('btnLeave').onclick = () => toMenu('');
  $('btnSound').onclick = () => { Sfx.init(); $('btnSound').textContent = Sfx.cycle(); };
  $('btnInvite').onclick = () => {
    const url = location.origin + location.pathname + '?room=' + roomCode;
    const ok = () => toast('LINK COPIED! SEND IT TO A VICTIM');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, () => toast(url));
    else toast(url);
  };
  setInterval(() => { if (inGame && !recovering) Net.send({ t: 'k' }); }, 2000);
  addEventListener('pagehide', () => Net.stop());

  // Debug peek for testing from the console: MC()
  window.MC = () => ({
    inGame, recovering, host: Net.isHost(), up: Net.up(), room: roomCode, mySlot, hostSlot, phase, round, lv, intro,
    timeLeft, items: items.size, pending: pending.length, snapAgeMs: Math.round(performance.now() - lastSnapAt),
    roster: [...roster].map((e) => e[0] + ':' + e[1].name + (e[1].bot ? '(bot)' : '') + ' $' + (latest.has(e[0]) ? latest.get(e[0]).bank : 0) + ' *' + e[1].stars),
    me: me && { x: +me.x.toFixed(2), y: +me.y.toFixed(2), z: +me.z.toFixed(2), carried: me.carried },
  });
  window.MCkeys = (code, down) => { if (down) { keys.add(code); latched |= (KEYMAP[code] || 0) & TAPS; } else keys.delete(code); };

  V.init(cv);
  V.level(0);
  V.setDecor(true);
  requestAnimationFrame(frame);
})();
