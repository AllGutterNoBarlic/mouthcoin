// Networking without a server of our own (so the game can live on GitHub Pages).
// One player's browser HOSTS the room and runs Sim.Room; everyone else connects to it
// directly over WebRTC. PeerJS's free cloud only introduces the browsers to each other.
// A room code maps to a PeerJS id, so "does this room exist" = "is that id taken".
const Net = (() => {
  'use strict';
  // Bump PROTO whenever messages or the snapshot format change: players on
  // mismatched builds then land in different rooms instead of breaking each other.
  // Each game calls Net.setup() with its own id, protocol and Room class, so the
  // 2D and 3D games share this file without ever landing in each other's rooms.
  let GAME = { id: 'mouthcoin', proto: 1, Room: null };
  const PROTO = 1;
  const PID = (code) => GAME.id + '-p' + GAME.proto + '-' + code;
  const ICE = {
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
      { urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443', 'turn:openrelay.metered.ca:443?transport=tcp'], username: 'openrelayproject', credential: 'openrelayproject' },
    ],
    sdpSemantics: 'unified-plan',
  };
  const OPT = { debug: 0, config: ICE };
  const PUBLIC = ['PUB1', 'PUB2', 'PUB3', 'PUB4', 'PUB5', 'PUB6']; // Quick Play rooms
  const TICK_MS = 1000 / 60;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let H = null;        // handlers from the game: {msg, fail, lost, status}
  let gen = 0;         // bumped on every start/stop so stale async work can tell it's stale
  let peer = null, hostConn = null, room = null, local = null, worker = null, timer = null;

  function teardown() {
    room = null; local = null; hostConn = null;
    if (worker) { worker.terminate(); worker = null; }
    if (timer) { clearInterval(timer); timer = null; }
    if (peer) { const p = peer; peer = null; try { p.destroy(); } catch (e) { /* already gone */ } }
  }

  function makeCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let c = '';
    for (let i = 0; i < 4; i++) c += A[(Math.random() * A.length) | 0];
    return c;
  }

  // The host's simulation clock lives in a Worker: page timers get throttled to
  // once a second when the tab is in the background, which would freeze everyone.
  function startTicker() {
    let last = performance.now(), acc = 0;
    const pump = () => {
      const r = room;
      if (!r) return;
      const now = performance.now();
      acc += now - last; last = now;
      if (acc > 250) acc = 250;
      while (acc >= TICK_MS && room === r) { acc -= TICK_MS; r.step(); }
    };
    try {
      worker = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},8)'], { type: 'text/javascript' })));
      worker.onmessage = pump;
    } catch (e) { timer = setInterval(pump, 8); }
  }

  function accept(c) {
    const r = room;
    const conn = {
      pl: null,
      send: (m) => { if (c.open) { try { c.send(m); } catch (e) { /* channel closing */ } } },
      kick: () => { try { c.close(); } catch (e) { /* already closed */ } },
    };
    const bye = () => { if (room === r && r) r.leave(conn); };
    c.on('data', (m) => { if (room === r && r && m && typeof m === 'object') r.onMsg(conn, m); });
    c.on('close', bye);
    c.on('error', bye);
  }

  // Resolves 'ok' (we are now hosting `code`), 'taken' (someone already is) or 'fail'.
  function tryHost(g, code, isPublic, bots, name, restore, slot) {
    return new Promise((resolve) => {
      let done = false, p = null;
      const finish = (r) => {
        if (done) return;
        done = true; clearTimeout(to);
        if (r !== 'ok' && p) { try { p.destroy(); } catch (e) { /* already gone */ } }
        resolve(r);
      };
      const to = setTimeout(() => finish('fail'), 10000);
      try { p = new Peer(PID(code), OPT); } catch (e) { return finish('fail'); }
      p.on('open', () => {
        if (done) return;
        if (g !== gen) return finish('fail');
        peer = p;
        room = new (GAME.Room || Sim.Room)(code, isPublic, bots, restore);
        p.on('connection', accept);
        startTicker();
        local = { pl: null, local: true, send: (m) => { if (H && g === gen) H.msg(m); } };
        finish('ok');
        room.onMsg(local, { t: 'join', name, slot });
      });
      p.on('error', (e) => { if (!done) finish(e && e.type === 'unavailable-id' ? 'taken' : 'fail'); });
      // Losing the matchmaking socket doesn't drop current players, but nobody new could join.
      p.on('disconnected', () => {
        setTimeout(() => { if (peer === p && !p.destroyed && p.disconnected) { try { p.reconnect(); } catch (e) { /* retry next time */ } } }, 2500);
      });
    });
  }

  // Resolves {r: 'ok'} once the host has let us in, or 'none' (no such room), 'full', 'fail'.
  function tryJoin(g, code, joinMsg, ms) {
    return new Promise((resolve) => {
      let done = false, p = null;
      const finish = (r, msg) => {
        if (done) return;
        done = true; clearTimeout(to);
        if (r !== 'ok' && p) { try { p.destroy(); } catch (e) { /* already gone */ } }
        resolve({ r, msg });
      };
      const to = setTimeout(() => finish('fail'), ms || 12000);
      try { p = new Peer(OPT); } catch (e) { return finish('fail'); }
      p.on('open', () => {
        if (done) return;
        const c = p.connect(PID(code), { reliable: true, serialization: 'json' });
        c.on('open', () => { if (!done) c.send(joinMsg); });
        c.on('data', (m) => {
          if (!m || typeof m !== 'object') return;
          if (!done) {
            if (g !== gen) return finish('fail');
            if (m.t === 'err') return finish('full', m.msg);
            if (m.t !== 'joined') return;
            peer = p; hostConn = c;
            finish('ok');
          }
          if (hostConn === c && g === gen && H) H.msg(m);
        });
        const gone = () => { if (!done) finish('fail'); else if (hostConn === c) drop(); };
        c.on('close', gone);
        c.on('error', gone);
      });
      p.on('error', (e) => { if (!done) finish(e && e.type === 'peer-unavailable' ? 'none' : 'fail'); });
    });
  }

  // The link to the host died (or the game decided it has been silent too long).
  function drop() {
    if (!hostConn) return;
    const h = H;
    teardown();
    if (h) h.lost();
  }

  async function start(req, handlers) {
    teardown();
    H = handlers;
    const g = ++gen;
    if (typeof Peer === 'undefined' || typeof RTCPeerConnection === 'undefined') return H.fail('THIS BROWSER CANNOT DO ONLINE PLAY');
    const join = { t: 'join', name: req.name };
    if (req.mode === 'create') {
      H.status('OPENING A ROOM...');
      for (let i = 0; i < 4; i++) {
        const r = await tryHost(g, makeCode(), false, req.bots, req.name);
        if (g !== gen || r === 'ok') return;
        if (r === 'fail') break;
      }
      return H.fail('COULD NOT OPEN A ROOM. CHECK YOUR CONNECTION');
    }
    if (req.mode === 'code') {
      H.status('KNOCKING ON ' + req.code + '...');
      const a = await tryJoin(g, req.code, join);
      if (g !== gen || a.r === 'ok') return;
      return H.fail(a.r === 'none' ? 'NO ROOM WITH THAT CODE' : a.r === 'full' ? (a.msg || 'THAT ROOM IS FULL') : 'COULD NOT CONNECT TO THAT ROOM');
    }
    // Quick Play: claim the first public room nobody is hosting, or join the one that exists.
    H.status('LOOKING FOR A ROOM...');
    for (const code of PUBLIC) {
      const r = await tryHost(g, code, true, true, req.name);
      if (g !== gen || r === 'ok') return;
      if (r === 'fail') break;
      const a = await tryJoin(g, code, join, 9000);
      if (g !== gen || a.r === 'ok') return;
    }
    H.fail('NO PUBLIC ROOM AVAILABLE. CREATE ONE INSTEAD');
  }

  // The host vanished. The remaining humans agree on a successor by rank (0 goes first):
  // the successor reopens the same room code from its own last snapshot, the rest rejoin
  // and ask for their old slot back. Higher ranks step up if the successor never shows.
  async function recover(info) {
    teardown();
    const g = ++gen, t0 = Date.now();
    const join = { t: 'join', name: info.name, slot: info.slot };
    await sleep(info.rank === 0 ? 300 : 2500);
    while (g === gen && Date.now() - t0 < 32000) {
      if (Date.now() - t0 >= info.rank * 6000) {
        const r = await tryHost(g, info.code, info.pub, info.bots, info.name, info.restore, info.slot);
        if (g !== gen || r === 'ok') return;
      }
      const a = await tryJoin(g, info.code, join, 7000);
      if (g !== gen || a.r === 'ok') return;
      await sleep(700);
    }
    if (g === gen && H) H.fail('THE HOST LEFT AND THE ROOM COLLAPSED');
  }

  function send(obj) {
    if (room && local) room.onMsg(local, obj);
    else if (hostConn && hostConn.open) { try { hostConn.send(obj); } catch (e) { /* channel closing */ } }
  }

  function stop() { gen++; teardown(); H = null; }

  return {
    PROTO, start, recover, send, stop, drop,
    setup: (o) => { GAME = Object.assign({}, GAME, o); },
    isHost: () => !!room,
    room: () => room, // debug: the hosted room, from the console
    up: () => !!room || !!(hostConn && hostConn.open),
  };
})();
