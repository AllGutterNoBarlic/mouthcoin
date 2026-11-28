// MouthCoin 3D: everything Three.js. Arenas, mouths, pigs, falling money, particles.
// game3.js owns the game state and calls into this every frame.
const View3 = (() => {
  'use strict';
  const S = Shared3;
  const T = window.THREE;
  const COLORS = [0xff4d5a, 0xff9a33, 0xffd93d, 0x6ddc4b, 0x3fd6c8, 0x4d9bff, 0xb36bff, 0xff7fd0];
  const CSS = ['#ff4d5a', '#ff9a33', '#ffd93d', '#6ddc4b', '#3fd6c8', '#4d9bff', '#b36bff', '#ff7fd0'];
  const SKIES = [[0x5ab8ff, 0xd8f1ff], [0xffa76b, 0xffe3b8], [0x4fd1c5, 0xd5fff6], [0x7c8aa8, 0xe2e8f2], [0x88d6ff, 0xfff4d6], [0x3a1650, 0xd06a9a], [0xff9ab0, 0xffe6ea], [0x62c8ff, 0xe8ffd8]];
  // Live level state from the game: seesaw tilt, Big Mouth openness and warning, slot machine reels
  let lvState = { tilt: [0, 0], mo: 0, mw: 0, sm: [0, 4, 4, 4, -1] };
  const hAt = (x, z) => (arenaLv === 4 ? -0.3 * (lvState.tilt[0] * x + lvState.tilt[1] * z) : 0);

  let renderer, scene, camera, canvas;
  let toonGrad, outlineMat;
  const mats = new Map();
  let world, arena = null, arenaLv = -1, spin, swirl;
  const pigs = [], mouths = new Map();
  let inst = {}, shadows, warn;
  let parts, partPos, partCol, partVel = [], partLife = [];
  const camBase = new T.Vector3(0, 29.5, 21.8), camLook = new T.Vector3(0, -1.3, -0.3);
  let debugCam = null; // [x, y, z, lookX, lookY, lookZ] for close-up inspection
  const v3 = new T.Vector3(), dummy = new T.Object3D(), tmpColor = new T.Color();
  let clouds = [], skyMesh;

  function toon(color, opts) {
    const key = color + (opts ? JSON.stringify(opts) : '');
    if (!mats.has(key)) mats.set(key, new T.MeshStandardMaterial(Object.assign({ color, roughness: 0.58, metalness: 0 }, opts || {})));
    return mats.get(key);
  }
  function mesh(geo, mat, x, y, z, parent) {
    const m = new T.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    if (parent) parent.add(m);
    return m;
  }
  // Inverted-hull outline: a slightly bigger black copy drawn inside out.
  function outline(m) { return m; } // (outlines removed: they drew black seams)
  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  function shade(hex, k) { return tmpColor.setHex(hex).lerp(new T.Color(k > 0 ? 0xffffff : 0x1a1030), Math.abs(k)).getHex(); }

  // ---------------------------------------------------------------- setup
  function init(cv) {
    canvas = cv;
    renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.toneMapping = T.NeutralToneMapping; // keeps colours saturated
    renderer.toneMappingExposure = 1.0;
    scene = new T.Scene();
    scene.fog = new T.Fog(0xd8f1ff, 60, 140);
    camera = new T.PerspectiveCamera(38, 16 / 9, 0.5, 300);
    camera.position.copy(camBase);
    camera.lookAt(camLook);

    const g = new Uint8Array([90, 170, 255]);
    toonGrad = new T.DataTexture(g, 3, 1, T.RedFormat);
    toonGrad.minFilter = toonGrad.magFilter = T.NearestFilter;
    toonGrad.needsUpdate = true;
    outlineMat = new T.MeshBasicMaterial({ color: 0x1a1030, side: T.BackSide });

    scene.add(new T.HemisphereLight(0xeaf4ff, 0x8f7fa0, 1.7));
    const rimLight = new T.DirectionalLight(0xbfd8ff, 0.9);
    rimLight.position.set(10, 12, -24);
    scene.add(rimLight);
    const sun = new T.DirectionalLight(0xfff1dc, 2.1);
    sun.position.set(-10, 30, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 5, far: 70 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3;
    scene.add(sun);

    // Sky dome with a vertical gradient, and some clouds drifting around below the arena.
    const sg = new T.SphereGeometry(200, 24, 12);
    const col = new Float32Array(sg.attributes.position.count * 3);
    sg.setAttribute('color', new T.BufferAttribute(col, 3));
    skyMesh = new T.Mesh(sg, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, depthWrite: false }));
    scene.add(skyMesh);
    const cg = new T.SphereGeometry(1, 10, 8), cm = toon(0xffffff);
    for (let i = 0; i < 16; i++) {
      const c = new T.Group();
      for (let k = 0; k < 4; k++) {
        const b = mesh(cg, cm, (k - 1.5) * 2.4, Math.sin(k * 2) * 0.7, (k % 2) * 1.2, c);
        b.scale.setScalar(2 + ((k * 7 + i) % 3) * 0.6);
      }
      const a = (i / 16) * Math.PI * 2, r = 30 + (i % 4) * 9;
      c.position.set(Math.cos(a) * r, -9 - (i % 3) * 6, Math.sin(a) * r - 10);
      c.userData = { a, r, sp: 0.004 + (i % 5) * 0.002 };
      scene.add(c);
      clouds.push(c);
    }

    world = new T.Group();
    scene.add(world);
    spin = new T.Group(); // everything that turns with the Lazy Susan
    world.add(spin);
    for (let i = 0; i < 8; i++) pigs.push(makePig(i));
    makeItems();
    makeParticles();
    setupExtras();
    resize();
    addEventListener('resize', resize);
  }

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Keep the whole arena in view on tall phone screens too.
    camera.fov = w / h < 1.25 ? 38 * Math.min(1.9, 1.25 / (w / h)) : 38;
    camera.updateProjectionMatrix();
  }

  function setSky(lv) {
    const top = new T.Color(SKIES[lv][0]), bot = new T.Color(SKIES[lv][1]);
    const pos = skyMesh.geometry.attributes.position, col = skyMesh.geometry.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      const k = Math.max(0, Math.min(1, (pos.getY(i) + 40) / 160));
      tmpColor.copy(bot).lerp(top, k);
      col.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
    }
    col.needsUpdate = true;
    scene.fog.color.copy(bot);
  }

  // ---------------------------------------------------------------- arenas
  function level(lv) {
    if (lv === arenaLv) return;
    arenaLv = lv;
    if (arena) { spin.remove(arena.spinning); world.remove(arena.fixed); }
    const L = S.LEVELS[lv];
    const a = { spinning: new T.Group(), fixed: new T.Group() };
    spin.add(a.spinning); world.add(a.fixed);
    setSky(lv);
    swirl = null;
    const build = [giantCoin, lazySusan, drain, conveyor, seesaw, slotMachine, bigMouth, stampede][lv] || giantCoin;
    build(a, L);
    a.spinning.traverse((o) => { if (o.isMesh && o.material !== outlineMat) { o.receiveShadow = true; o.castShadow = o.userData.cast !== false; } });
    a.fixed.traverse((o) => { if (o.isMesh && o.material !== outlineMat) o.receiveShadow = true; });
    arena = a;
  }

  function topDisc(tex, holeR) {
    const geo = holeR ? new T.RingGeometry(holeR, S.R, 96, 4) : new T.CircleGeometry(S.R, 96);
    const m = new T.Mesh(geo, new T.MeshStandardMaterial({ map: tex, roughness: 0.75 }));
    m.rotation.x = -Math.PI / 2;
    m.userData.cast = false;
    return m;
  }
  function radialTex(draw) { return canvasTex(1024, 1024, (c, w) => { c.translate(w / 2, w / 2); draw(c, w / 2); }); }

  function giantCoin(a, L) {
    const gold = 0xf2b632;
    const side = mesh(new T.CylinderGeometry(S.R, S.R, 1.6, 96, 1, true), toon(0xd18f1d), 0, -0.8, 0, a.fixed);
    side.userData.cast = false;
    const tex = radialTex((c, r) => {
      c.fillStyle = '#f7c548'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      c.strokeStyle = '#d9971f'; c.lineWidth = 26; c.beginPath(); c.arc(0, 0, r - 36, 0, 7); c.stroke();
      c.lineWidth = 6; for (let i = 0; i < 120; i++) { const t = (i / 120) * 6.283; c.beginPath(); c.moveTo(Math.cos(t) * (r - 8), Math.sin(t) * (r - 8)); c.lineTo(Math.cos(t) * (r - 22), Math.sin(t) * (r - 22)); c.stroke(); }
      c.strokeStyle = 'rgba(190,120,20,.55)'; c.lineWidth = 10; c.beginPath(); c.arc(0, 0, r * 0.62, 0, 7); c.stroke();
      // A giant embossed mouth, obviously
      c.fillStyle = 'rgba(190,120,20,.45)';
      c.beginPath(); c.ellipse(0, r * 0.05, r * 0.42, r * 0.2, 0, 0, Math.PI); c.fill();
      c.fillStyle = 'rgba(255,240,170,.6)';
      for (let i = -3; i <= 3; i++) c.fillRect(i * r * 0.1 - r * 0.035, r * 0.05, r * 0.07, r * 0.06);
      c.fillStyle = 'rgba(190,120,20,.45)';
      c.beginPath(); c.arc(-r * 0.2, -r * 0.2, r * 0.07, 0, 7); c.arc(r * 0.2, -r * 0.2, r * 0.07, 0, 7); c.fill();
      c.font = 'bold ' + (r * 0.11) + 'px sans-serif'; c.textAlign = 'center';
      c.fillText('IN MOUTH WE TRUST', 0, r * 0.47);
    });
    a.fixed.add(topDisc(tex));
    const rim = mesh(new T.TorusGeometry(S.R, 0.2, 8, 96), toon(gold), 0, 0.0, 0, a.fixed);
    rim.rotation.x = Math.PI / 2;
    // Fountain: a stone basin with a golden mouth spitting water.
    const P = L.pillar;
    outline(mesh(new T.CylinderGeometry(P.r, P.r + 0.15, P.h, 32), toon(0xb8c4d6), 0, P.h / 2, 0, a.fixed), 1.04);
    const water = mesh(new T.CircleGeometry(P.r - 0.25, 32), toon(0x6fd3ff), 0, P.h + 0.01, 0, a.fixed);
    water.rotation.x = -Math.PI / 2;
    mesh(new T.CylinderGeometry(0.35, 0.45, 1.6, 12), toon(0xb8c4d6), 0, P.h + 0.8, 0, a.fixed);
    const head = outline(mesh(new T.SphereGeometry(0.55, 16, 12), toon(gold), 0, P.h + 1.9, 0, a.fixed));
    head.scale.set(1.1, 0.9, 1.1);
    mesh(new T.SphereGeometry(0.3, 12, 8), toon(0x4a0d1a), 0, P.h + 1.75, 0.38, a.fixed).scale.set(1.2, 0.6, 0.5);
    a.fountain = new T.Group();
    a.fixed.add(a.fountain);
    for (let i = 0; i < 6; i++) {
      const d = mesh(new T.SphereGeometry(0.12, 6, 4), toon(0x9fe4ff), 0, 0, 0, a.fountain);
      d.userData.p = i / 6;
    }
  }

  function lazySusan(a, L) {
    mesh(new T.CylinderGeometry(3, 4, 6, 24), toon(0x6b3f22), 0, -4.5, 0, a.fixed);
    const side = mesh(new T.CylinderGeometry(S.R, S.R, 1.2, 96, 1, true), toon(0x8a5530), 0, -0.6, 0, a.spinning);
    side.userData.cast = false;
    const tex = radialTex((c, r) => {
      c.fillStyle = '#c98b52'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      for (let i = 0; i < 40; i++) { c.strokeStyle = i % 2 ? 'rgba(120,70,30,.25)' : 'rgba(255,220,170,.18)'; c.lineWidth = 3 + (i % 3) * 2; c.beginPath(); c.arc(0, 0, r * (i / 40), 0, 7); c.stroke(); }
      // A lace doily in the middle
      c.fillStyle = 'rgba(255,255,255,.85)';
      for (let i = 0; i < 24; i++) { const t = (i / 24) * 6.283; c.beginPath(); c.arc(Math.cos(t) * r * 0.36, Math.sin(t) * r * 0.36, r * 0.06, 0, 7); c.fill(); }
      c.beginPath(); c.arc(0, 0, r * 0.37, 0, 7); c.fill();
      c.strokeStyle = 'rgba(200,170,140,.6)'; c.lineWidth = 4;
      for (let k = 1; k < 4; k++) { c.beginPath(); c.arc(0, 0, r * 0.09 * k, 0, 7); c.stroke(); }
      for (let i = 0; i < 16; i++) { const t = (i / 16) * 6.283; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(t) * r * 0.35, Math.sin(t) * r * 0.35); c.stroke(); }
      c.strokeStyle = '#5a3418'; c.lineWidth = 18; c.beginPath(); c.arc(0, 0, r - 10, 0, 7); c.stroke();
      // Crumbs
      c.fillStyle = 'rgba(240,210,150,.9)';
      for (let i = 0; i < 70; i++) { const t = i * 2.4, rr = r * (0.45 + ((i * 37) % 50) / 100); c.fillRect(Math.cos(t) * rr, Math.sin(t) * rr, 6, 5); }
    });
    a.spinning.add(topDisc(tex));
    // Sugar bowl
    const P = L.pillar;
    const bowl = outline(mesh(new T.CylinderGeometry(P.r, P.r * 0.8, P.h, 32), toon(0xffffff), 0, P.h / 2, 0, a.spinning), 1.04);
    mesh(new T.CylinderGeometry(P.r + 0.01, P.r * 0.95, 0.22, 32), toon(0x4d7cff), 0, P.h * 0.62, 0, a.spinning);
    const sugar = mesh(new T.CircleGeometry(P.r - 0.08, 32), toon(0xfff8ef), 0, P.h + 0.01, 0, a.spinning);
    sugar.rotation.x = -Math.PI / 2;
    const spoon = mesh(new T.CylinderGeometry(0.07, 0.07, 2.4, 6), toon(0xd7dde8), 0.6, P.h + 0.7, 0.2, a.spinning);
    spoon.rotation.z = -0.5;
    void bowl;
  }

  function drain(a, L) {
    const side = mesh(new T.CylinderGeometry(S.R, S.R * 0.96, 1.6, 96, 1, true), toon(0xe8eef5), 0, -0.8, 0, a.fixed);
    side.userData.cast = false;
    const tex = radialTex((c, r) => {
      c.fillStyle = '#f4f8fc'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      // Bathroom tiles
      c.strokeStyle = 'rgba(150,180,210,.45)'; c.lineWidth = 4;
      const s = r / 7;
      for (let x = -r; x < r; x += s) { c.beginPath(); c.moveTo(x, -r); c.lineTo(x, r); c.stroke(); c.beginPath(); c.moveTo(-r, x); c.lineTo(r, x); c.stroke(); }
      const gr = c.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 0.55);
      gr.addColorStop(0, 'rgba(120,170,210,.45)'); gr.addColorStop(1, 'rgba(120,170,210,0)');
      c.fillStyle = gr; c.beginPath(); c.arc(0, 0, r * 0.55, 0, 7); c.fill();
      c.strokeStyle = '#9fb6cc'; c.lineWidth = 16; c.beginPath(); c.arc(0, 0, r - 10, 0, 7); c.stroke();
    });
    a.fixed.add(topDisc(tex, L.hole));
    const ring = mesh(new T.TorusGeometry(L.hole, 0.22, 10, 48), toon(0xc8d2de, { emissive: 0x222222 }), 0, 0.02, 0, a.fixed);
    ring.rotation.x = Math.PI / 2;
    const pipe = mesh(new T.CylinderGeometry(L.hole, L.hole * 0.7, 9, 32, 1, true), new T.MeshBasicMaterial({ color: 0x0c0a1c, side: T.BackSide }), 0, -4.5, 0, a.fixed);
    pipe.userData.cast = false;
    const bottom = mesh(new T.CircleGeometry(L.hole * 0.7, 24), new T.MeshBasicMaterial({ color: 0x05040c }), 0, -8.9, 0, a.fixed);
    bottom.rotation.x = -Math.PI / 2;
    // Crossbars of the plug hole
    for (let i = 0; i < 2; i++) {
      const bar = mesh(new T.BoxGeometry(L.hole * 2, 0.12, 0.25), toon(0xc8d2de), 0, -0.35, 0, a.fixed);
      bar.rotation.y = i * Math.PI / 2;
    }
    // The flush: a spiral that fades in and spins while the drain pulls.
    const st = canvasTex(512, 512, (c, w) => {
      c.translate(w / 2, w / 2);
      c.strokeStyle = 'rgba(80,170,255,.75)'; c.lineCap = 'round';
      for (let arm = 0; arm < 4; arm++) {
        c.lineWidth = 18; c.beginPath();
        for (let t = 0; t < 1; t += 0.01) { const ang = arm * Math.PI / 2 + t * 5, rr = w * 0.12 + t * w * 0.37; c.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr); }
        c.stroke();
      }
    });
    swirl = mesh(new T.RingGeometry(L.hole, 13, 64, 2), new T.MeshBasicMaterial({ map: st, transparent: true, opacity: 0, depthWrite: false }), 0, 0.04, 0, a.fixed);
    swirl.rotation.x = -Math.PI / 2;
    swirl.userData.cast = false;
    // A rubber duck the size of a house, floating just off the edge
    const duck = new T.Group();
    outline(mesh(new T.SphereGeometry(2.6, 20, 14), toon(0xffd93d), 0, 0, 0, duck)).scale.set(1.3, 0.85, 1);
    outline(mesh(new T.SphereGeometry(1.5, 18, 12), toon(0xffd93d), 2.2, 2.3, 0, duck));
    mesh(new T.SphereGeometry(0.75, 12, 8), toon(0xff8a1d), 3.6, 2.1, 0, duck).scale.set(1.3, 0.45, 0.9);
    mesh(new T.SphereGeometry(0.22, 8, 6), toon(0x111111), 2.9, 2.8, 0.95, duck);
    mesh(new T.SphereGeometry(0.22, 8, 6), toon(0x111111), 2.9, 2.8, -0.95, duck);
    duck.position.set(-18, -2.5, -7);
    duck.rotation.y = -0.6;
    a.fixed.add(duck);
    a.duck = duck;
  }

  function plainSide(a, color) {
    const side = mesh(new T.CylinderGeometry(S.R, S.R * 0.97, 1.6, 96, 1, true), toon(color), 0, -0.8, 0, a.fixed);
    side.userData.cast = false;
  }

  function conveyor(a, L) {
    plainSide(a, 0x5d6678);
    a.fixed.add(topDisc(radialTex((c, r) => {
      c.fillStyle = '#9aa3b5'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      c.fillStyle = 'rgba(255,255,255,.18)';
      for (let x = -r; x < r; x += 26) for (let y = -r; y < r; y += 26) { c.save(); c.translate(x + ((y / 26) % 2) * 13, y); c.rotate(0.6); c.fillRect(-7, -2, 14, 4); c.restore(); }
      c.lineWidth = 22;
      for (let i = 0; i < 48; i++) { c.strokeStyle = i % 2 ? '#ffd23f' : '#1a1030'; c.beginPath(); c.arc(0, 0, r - 12, (i / 48) * 6.283, ((i + 1) / 48) * 6.283); c.stroke(); }
    })));
    a.belts = [];
    for (const b of L.belts) {
      const tex = canvasTex(128, 128, (c) => {
        c.fillStyle = '#2c2f38'; c.fillRect(0, 0, 128, 128);
        c.fillStyle = '#ffd23f';
        for (const y of [20, 84]) { c.beginPath(); c.moveTo(30, y); c.lineTo(80, y + 22); c.lineTo(30, y + 44); c.lineTo(46, y + 22); c.fill(); }
        c.fillStyle = '#3a3e4a'; for (let x = 0; x < 128; x += 16) c.fillRect(x, 0, 3, 128);
      });
      tex.wrapS = tex.wrapT = T.RepeatWrapping;
      tex.repeat.set(0.25 * (b.v > 0 ? 1 : -1), 0.25);
      const shape = new T.Shape();
      const zs = [];
      for (let k = 0; k <= 12; k++) zs.push(b.z0 + (b.z1 - b.z0) * (k / 12));
      zs.forEach((z, k) => { const x = -Math.sqrt(S.R * S.R - z * z) + 0.05; if (k === 0) shape.moveTo(x, -z); else shape.lineTo(x, -z); });
      for (let k = zs.length - 1; k >= 0; k--) { const z = zs[k]; shape.lineTo(Math.sqrt(S.R * S.R - z * z) - 0.05, -z); }
      const belt = new T.Mesh(new T.ShapeGeometry(shape), new T.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
      belt.rotation.x = -Math.PI / 2; belt.position.y = 0.03; belt.userData.cast = false;
      a.fixed.add(belt);
      a.belts.push({ tex, v: b.v });
    }
    a.update = (now, dt) => { for (const b of a.belts) b.tex.offset.x -= Math.abs(b.v) * dt * 0.25; };
  }

  function seesaw(a) {
    const fulcrum = mesh(new T.CylinderGeometry(3.5, 3.5, 6, 3, 1), toon(0x6b7385), 0, -4.2, 0, a.fixed);
    fulcrum.rotation.z = Math.PI / 2; fulcrum.rotation.y = Math.PI / 2;
    plainSide(a, 0x8a5530);
    a.fixed.add(topDisc(radialTex((c, r) => {
      c.fillStyle = '#c98b52'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      c.save(); c.beginPath(); c.arc(0, 0, r, 0, 7); c.clip();
      for (let x = -r; x < r; x += 64) { c.fillStyle = (x / 64) % 2 ? 'rgba(120,70,30,.18)' : 'rgba(255,220,170,.1)'; c.fillRect(x, -r, 64, 2 * r); c.fillStyle = 'rgba(80,40,10,.5)'; c.fillRect(x, -r, 3, 2 * r); }
      c.restore();
      c.fillStyle = 'rgba(80,40,10,.35)'; c.font = 'bold ' + r * 0.16 + 'px sans-serif'; c.textAlign = 'center'; c.fillText('BALANCE', 0, r * 0.06);
      c.strokeStyle = '#5a3418'; c.lineWidth = 18; c.beginPath(); c.arc(0, 0, r - 10, 0, 7); c.stroke();
    })));
  }

  const SYMS = ['$', 'PIG', 'ANVIL', 'MOUTH', 'LEMON'];
  const SYMC = ['#ffd23f', '#ff9ab0', '#7c8496', '#ff4d5a', '#fff27a'];
  function slotMachine(a, L) {
    plainSide(a, 0x5a0d1c);
    a.fixed.add(topDisc(radialTex((c, r) => {
      c.fillStyle = '#7a1024'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      c.fillStyle = 'rgba(255,210,63,.35)';
      for (let x = -r; x < r; x += 48) for (let y = -r; y < r; y += 48) { c.beginPath(); c.moveTo(x, y - 12); c.lineTo(x + 12, y); c.lineTo(x, y + 12); c.lineTo(x - 12, y); c.fill(); }
      c.strokeStyle = '#ffd23f'; c.lineWidth = 16; c.beginPath(); c.arc(0, 0, r - 10, 0, 7); c.stroke();
    })));
    const P = L.pillar, m = new T.Group();
    const body = mesh(new T.BoxGeometry(3.0, P.h, 2.6), toon(0xd42a3c), 0, P.h / 2, 0, m); body.castShadow = true;
    mesh(new T.BoxGeometry(3.2, 0.35, 2.8), toon(0xffd23f, { emissive: 0x332200 }), 0, P.h + 0.17, 0, m);
    const rc = document.createElement('canvas'); rc.width = 384; rc.height = 160;
    const rtex = new T.CanvasTexture(rc); rtex.colorSpace = T.SRGBColorSpace;
    for (const side of [1, -1]) {
      const face = mesh(new T.PlaneGeometry(2.5, 1.05), new T.MeshBasicMaterial({ map: rtex }), 0, P.h * 0.62, side * 1.31, m);
      if (side < 0) face.rotation.y = Math.PI;
    }
    const sign = canvasTex(256, 64, (c) => { c.fillStyle = '#1a1030'; c.fillRect(0, 0, 256, 64); c.fillStyle = '#ffd23f'; c.font = 'bold 34px sans-serif'; c.textAlign = 'center'; c.fillText('MOUTH-O-MATIC', 128, 44); });
    for (const side of [1, -1]) { const sg = mesh(new T.PlaneGeometry(2.6, 0.6), new T.MeshBasicMaterial({ map: sign }), 0, P.h + 0.7, side * 0.01, m); sg.rotation.y = side < 0 ? Math.PI : 0; }
    mesh(new T.BoxGeometry(2.7, 0.75, 0.08), toon(0x1a1030), 0, P.h + 0.7, 0, m);
    const lever = new T.Group(); lever.position.set(1.55, P.h * 0.55, 0); m.add(lever);
    mesh(new T.CylinderGeometry(0.08, 0.08, 1.5, 8), toon(0xc8d2de), 0, 0.75, 0, lever);
    mesh(new T.SphereGeometry(0.28, 12, 10), toon(0xff2a3a), 0, 1.55, 0, lever);
    a.fixed.add(m);
    let lastDraw = 0;
    const draw = (reels, spinning, now) => {
      const c = rc.getContext('2d');
      c.fillStyle = '#1a1030'; c.fillRect(0, 0, 384, 160);
      for (let i = 0; i < 3; i++) {
        const sym = spinning ? (Math.random() * 5) | 0 : reels[i];
        c.fillStyle = '#fff8e0'; c.fillRect(8 + i * 125, 10, 118, 140);
        c.fillStyle = SYMC[sym]; c.fillRect(14 + i * 125, 40, 106, 80);
        c.fillStyle = '#1a1030'; c.font = 'bold ' + (sym === 0 ? 64 : 26) + 'px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(SYMS[sym], 67 + i * 125, 82);
      }
      rtex.needsUpdate = true;
      void now;
    };
    draw([4, 4, 4], false, 0);
    a.update = (now) => {
      const sm = lvState.sm, spinning = sm[0] === 1;
      lever.rotation.z = spinning ? -1.1 : lever.rotation.z * 0.9;
      const key = spinning ? 'spin' : sm.join();
      if (spinning ? now - lastDraw > 70 : key !== a.lastShown) { lastDraw = now; a.lastShown = key; draw(sm.slice(1, 4), spinning, now); }
    };
  }

  function bigMouth(a, L) {
    plainSide(a, 0xe39a86);
    a.fixed.add(topDisc(radialTex((c, r) => {
      c.fillStyle = '#ffc9a8'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      for (const sx of [-1, 1]) {
        c.fillStyle = '#fff'; c.beginPath(); c.ellipse(sx * r * 0.42, -r * 0.55, r * 0.17, r * 0.2, 0, 0, 7); c.fill();
        c.fillStyle = '#1a1030'; c.beginPath(); c.arc(sx * r * 0.4, -r * 0.5, r * 0.08, 0, 7); c.fill();
        c.fillStyle = 'rgba(255,110,140,.35)'; c.beginPath(); c.ellipse(sx * r * 0.62, r * 0.05, r * 0.15, r * 0.09, 0, 0, 7); c.fill();
      }
      c.strokeStyle = '#d98a70'; c.lineWidth = 18; c.beginPath(); c.arc(0, 0, r - 10, 0, 7); c.stroke();
    })));
    const R0 = L.mouth;
    const voidM = mesh(new T.CircleGeometry(1, 48), new T.MeshBasicMaterial({ color: 0x14060c }), 0, 0.04, 0, a.fixed); voidM.rotation.x = -Math.PI / 2; voidM.userData.cast = false;
    const tongue = mesh(new T.CircleGeometry(1, 32), new T.MeshBasicMaterial({ color: 0xc23a5a }), 0.2, 0.05, 0.4, a.fixed); tongue.rotation.x = -Math.PI / 2; tongue.userData.cast = false;
    const lips = mesh(new T.TorusGeometry(1, 0.22, 12, 48), toon(0xe0284a), 0, 0.12, 0, a.fixed); lips.rotation.x = Math.PI / 2;
    const teeth = new T.Group(); a.fixed.add(teeth);
    for (let i = 0; i < 18; i++) { const t = mesh(new T.BoxGeometry(0.4, 0.3, 0.25), toon(0xffffff), 0, 0.15, 0, teeth); t.userData.a = (i / 18) * Math.PI * 2; }
    a.update = (now) => {
      const mo = lvState.mo, wob = lvState.mw ? Math.sin(now * 0.05) * 0.15 : 0;
      const rr = 0.7 + (R0 - 0.7) * mo;
      lips.scale.set(rr + wob, rr - wob, 1 + mo * 1.4);
      voidM.scale.setScalar(Math.max(0.001, R0 * mo)); tongue.scale.set(R0 * mo * 0.55 + 0.001, R0 * mo * 0.35 + 0.001, 1);
      teeth.visible = mo > 0.25;
      for (const t of teeth.children) { const r = R0 * mo * 0.92; t.position.set(Math.cos(t.userData.a) * r, 0.15, Math.sin(t.userData.a) * r); t.rotation.y = -t.userData.a; }
    };
  }

  function stampede(a) {
    plainSide(a, 0x6b4a2a);
    a.fixed.add(topDisc(radialTex((c, r) => {
      c.fillStyle = '#7bc84f'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
      for (let i = 0; i < 260; i++) { const t = i * 2.39, rr = r * Math.sqrt((i * 37 % 100) / 100); c.fillStyle = i % 3 ? 'rgba(60,130,40,.5)' : 'rgba(170,230,110,.6)'; c.fillRect(Math.cos(t) * rr, Math.sin(t) * rr, 5, 14); }
      for (let i = 0; i < 9; i++) { const t = i * 1.3 + 0.5, rr = r * (0.25 + (i % 4) * 0.17); c.fillStyle = 'rgba(120,80,40,.55)'; c.beginPath(); c.ellipse(Math.cos(t) * rr, Math.sin(t) * rr, r * 0.09, r * 0.05, t, 0, 7); c.fill(); }
      for (let i = 0; i < 30; i++) { const t = i * 0.91, rr = r * (0.2 + (i * 13 % 70) / 100); c.fillStyle = ['#fff', '#ffd23f', '#ff7fd0'][i % 3]; c.beginPath(); c.arc(Math.cos(t) * rr, Math.sin(t) * rr, 6, 0, 7); c.fill(); }
      c.strokeStyle = '#5b3a1c'; c.lineWidth = 16; c.beginPath(); c.arc(0, 0, r - 10, 0, 7); c.stroke();
    })));
    for (let i = 0; i < 6; i++) {
      const ang = i * 1.05 + 0.3, bale = mesh(new T.CylinderGeometry(0.9, 0.9, 1.4, 16), toon(0xe2c25a), Math.cos(ang) * 17, -1.5, Math.sin(ang) * 17 - 4, a.fixed);
      bale.rotation.z = Math.PI / 2;
    }
  }

  // ---------------------------------------------------------------- pigs
  function makePig(slot) {
    const g = new T.Group();
    const body = new T.Group();
    g.add(body);
    const m = toon(0xdddddd);
    const parts = [];
    const add = (geo, x, y, z, sx, sy, sz, ol) => {
      const p = mesh(geo, m, x, y, z, body);
      if (sx) p.scale.set(sx, sy, sz);
      p.castShadow = true;
      if (ol) outline(p, ol);
      parts.push(p);
      return p;
    };
    add(new T.SphereGeometry(1.3, 22, 16), 0, 1.55, 0, 1.0, 0.92, 1.18, 1.05);
    const snout = add(new T.CylinderGeometry(0.46, 0.5, 0.4, 18), 0, 1.5, 1.55);
    snout.rotation.x = Math.PI / 2;
    for (const sx of [-1, 1]) {
      const ear = add(new T.ConeGeometry(0.32, 0.6, 10), sx * 0.62, 2.55, 0.55);
      ear.rotation.z = -sx * 0.4;
      add(new T.CylinderGeometry(0.22, 0.26, 0.75, 10), sx * 0.62, 0.38, 0.62);
      add(new T.CylinderGeometry(0.22, 0.26, 0.75, 10), sx * 0.62, 0.38, -0.62);
    }
    const dark = toon(0x2a1830);
    const pigEyes = [];
    for (const sx of [-1, 1]) {
      pigEyes.push(mesh(new T.SphereGeometry(0.13, 8, 6), dark, sx * 0.42, 1.95, 1.3, body));
      mesh(new T.CylinderGeometry(0.08, 0.08, 0.05, 8), dark, sx * 0.17, 1.5, 1.76, body).rotation.x = Math.PI / 2;
    }
    mesh(new T.BoxGeometry(0.85, 0.08, 0.2), dark, 0, 2.73, -0.1, body);
    const tail = mesh(new T.TorusGeometry(0.18, 0.06, 6, 12, 5), m, 0, 1.7, -1.55, body);
    tail.rotation.y = Math.PI / 2;
    parts.push(tail);
    // Bank zone ring on the floor
    const zone = mesh(new T.RingGeometry(S.BANK_ZONE - 0.18, S.BANK_ZONE, 48), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }), 0, 0.03, 0, g);
    zone.rotation.x = -Math.PI / 2;
    const zoneFill = mesh(new T.CircleGeometry(S.BANK_ZONE - 0.18, 48), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false }), 0, 0.025, 0, g);
    zoneFill.rotation.x = -Math.PI / 2;
    const shield = mesh(new T.SphereGeometry(2.4, 24, 16), new T.MeshBasicMaterial({ color: 0x7fe0ff, transparent: true, opacity: 0.28, depthWrite: false }), 0, 1.5, 0, g);
    shield.visible = false;
    spin.add(g);
    const spikes = new T.Group();
    for (let k = 0; k < 7; k++) {
      const a = -1.2 + k * 0.4, c = mesh(new T.ConeGeometry(0.16, 0.6, 8), toon(0xd8dde8), Math.sin(a) * 0.95, 2.35 - Math.abs(a) * 0.25, Math.cos(a) * 0.2 - 0.4, spikes);
      c.rotation.z = -a * 0.6; c.rotation.x = -0.3;
    }
    for (let k = 0; k < 4; k++) { const c = mesh(new T.ConeGeometry(0.14, 0.5, 8), toon(0xd8dde8), (k - 1.5) * 0.5, 1.6, -1.45, spikes); c.rotation.x = -1.4; }
    spikes.visible = false; body.add(spikes);
    const cannon = new T.Group();
    mesh(new T.CylinderGeometry(0.45, 0.5, 0.3, 14), toon(0x3a3f4b), 0, 0, 0, cannon);
    const barrel = mesh(new T.CylinderGeometry(0.22, 0.28, 1.2, 12), toon(0x2a2e38), 0, 0.3, 0.35, cannon);
    barrel.rotation.x = 1.1;
    cannon.position.set(0, 2.75, -0.45); cannon.visible = false; body.add(cannon);
    const fence = new T.Group();
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      mesh(new T.BoxGeometry(0.16, 1.1, 0.16), toon(0xa86b3c), Math.cos(a) * S.BANK_ZONE, 0.55, Math.sin(a) * S.BANK_ZONE, fence);
    }
    for (const h of [0.45, 0.9]) { const r = mesh(new T.TorusGeometry(S.BANK_ZONE, 0.06, 6, 48), toon(0xc98b52), 0, h, 0, fence); r.rotation.x = Math.PI / 2; }
    fence.visible = false; g.add(fence);
    return { g, body, parts, zone, zoneFill, shield, spikes, cannon, fence, eyes: pigEyes, color: -1, squash: 0, fxT: 0 };
  }

  // owners: slot -> {bank, lock}
  function updatePigs(rot, owners, now, dt) {
    for (let i = 0; i < 8; i++) {
      const pig = pigs[i], o = owners.get(i);
      const a = S.bankAngle(i, 0);
      const br = S.bankRadius(i, rot);
      pig.g.position.set(Math.cos(a) * br, 0, Math.sin(a) * br);
      pig.g.rotation.y = Math.atan2(-pig.g.position.x, -pig.g.position.z);
      const want = o ? COLORS[i] : 0x9a94a8;
      if (pig.color !== want) {
        pig.color = want;
        const m = toon(o ? shade(want, 0.35) : want);
        for (const p of pig.parts) p.material = m;
        pig.zone.material.color.setHex(o ? want : 0xffffff);
        pig.zoneFill.material.color.setHex(o ? want : 0xffffff);
        pig.zone.material.opacity = o ? 0.55 : 0.2;
        pig.zoneFill.material.opacity = o ? 0.12 : 0.04;
      }
      const grow = o ? Math.min(0.45, o.bank / 3000) : 0;
      if (pig.squash > 0) pig.squash = Math.max(0, pig.squash - dt * 3);
      const sq = Math.sin(pig.squash * 12) * pig.squash * 0.25;
      pig.body.scale.set(1 + grow + sq, 1 + grow - sq, 1 + grow + sq);
      // Moods: a pig being fed bounces and squints happily (hearts!); a pig being sucked dry shivers and cries.
      const mood = o ? o.mood || 0 : 0;
      pig.body.position.y = mood === 1 ? Math.abs(Math.sin(now * 0.018)) * 0.35 : 0;
      pig.body.rotation.z = mood === 2 ? Math.sin(now * 0.07) * 0.06 : o ? Math.sin(now * 0.002 + i) * 0.015 : Math.sin(now * 0.001 + i) * 0.03;
      for (const e of pig.eyes) e.scale.y = mood === 1 ? 0.25 : mood === 2 ? 1.35 : (((now + i * 700) % 3500) < 120 ? 0.15 : 1);
      if (mood && (pig.fxT -= dt) <= 0) {
        pig.fxT = mood === 1 ? 0.25 : 0.12;
        const w = pig.g.getWorldPosition(v3);
        if (mood === 1) burst(w.x, 3.4, w.z, 2, 0xff5c9a, 1.2, 3, 0.9, 2);
        else { const fx = Math.sin(pig.g.rotation.y), fz = Math.cos(pig.g.rotation.y); burst(w.x + fx * 1.3, 2, w.z + fz * 1.3, 2, 0x5ad0ff, 1, 0, 0.6, 14); }
      }
      pig.shield.visible = !!(o && o.lock);
      pig.spikes.visible = !!(o && o.upg & 1);
      pig.fence.visible = !!(o && o.upg & 2);
      pig.cannon.visible = !!(o && o.upg & 4);
      if (pig.cannon.visible) pig.cannon.rotation.y = Math.sin(now * 0.0015 + i) * 0.9;
      if (o) { pig.zone.material.opacity = o.home ? 0.75 + Math.sin(now * 0.012) * 0.2 : 0.55; pig.zoneFill.material.opacity = o.home ? 0.26 : 0.12; }
      if (pig.shield.visible) pig.shield.material.opacity = 0.22 + Math.sin(now * 0.008) * 0.08;
    }
    spin.rotation.y = -rot; // three.js rotates +y counter-clockwise seen from above; our sim rotates the other way
  }
  function bumpPig(slot) { pigs[slot].squash = 1; }

  // ---------------------------------------------------------------- mouths
  function hat(slot, m) {
    const g = new T.Group();
    switch (slot) {
      case 0: mesh(new T.CylinderGeometry(0.42, 0.42, 0.06, 18), toon(0x222222), 0, 0, 0, g); mesh(new T.CylinderGeometry(0.28, 0.28, 0.5, 18), toon(0x222222), 0, 0.27, 0, g); mesh(new T.CylinderGeometry(0.285, 0.285, 0.1, 18), toon(0xff4d5a), 0, 0.1, 0, g); break;
      case 1: mesh(new T.ConeGeometry(0.3, 0.75, 14), toon(0xff7a1a), 0, 0.38, 0, g); mesh(new T.CylinderGeometry(0.31, 0.31, 0.12, 14), toon(0xffffff), 0, 0.12, 0, g); break;
      case 2: { mesh(new T.SphereGeometry(0.3, 14, 8, 0, 6.3, 0, 1.6), toon(0x4d9bff), 0, 0, 0, g); mesh(new T.CylinderGeometry(0.03, 0.03, 0.3, 6), toon(0xcccccc), 0, 0.4, 0, g); const p = mesh(new T.BoxGeometry(0.9, 0.03, 0.12), toon(0xff4d5a), 0, 0.55, 0, g); p.userData.prop = true; break; }
      case 3: mesh(new T.CylinderGeometry(0.33, 0.3, 0.35, 16), toon(0xffffff), 0, 0.18, 0, g); outline(mesh(new T.SphereGeometry(0.4, 14, 10), toon(0xffffff), 0, 0.5, 0, g)).scale.set(1, 0.7, 1); break;
      case 4: { mesh(new T.CylinderGeometry(0.03, 0.03, 0.55, 6), toon(0x999999), 0, 0.27, 0, g); const b = mesh(new T.SphereGeometry(0.12, 10, 8), toon(0xff4d5a, { emissive: 0x661010 }), 0, 0.6, 0, g); b.userData.blink = true; break; }
      case 5: for (const sx of [-1, 1]) mesh(new T.SphereGeometry(0.17, 10, 8), toon(0xff7fd0), sx * 0.2, 0.05, 0, g).scale.set(1.2, 0.8, 0.6); mesh(new T.SphereGeometry(0.09, 8, 6), toon(0xc0408f), 0, 0.05, 0, g); break;
      case 6: for (const sx of [-1, 1]) { const h = mesh(new T.ConeGeometry(0.09, 0.5, 8), toon(0xfff3d6), sx * 0.42, 0.15, 0, g); h.rotation.z = -sx * 0.9; } break;
      default: mesh(new T.CylinderGeometry(0.34, 0.34, 0.1, 16), toon(0x2e8b3d), 0, 0.05, 0, g); for (let i = 0; i < 5; i++) { const l = mesh(new T.ConeGeometry(0.08, 0.45, 6), toon(0x6ddc4b), Math.cos(i * 1.25) * 0.15, 0.3, Math.sin(i * 1.25) * 0.15, g); l.rotation.z = Math.cos(i * 1.25) * 0.5; l.rotation.x = -Math.sin(i * 1.25) * 0.5; }
    }
    void m;
    return g;
  }

  function makeMouth(slot) {
    const c = COLORS[slot], cm = toon(c), cd = toon(shade(c, -0.4)), inside = toon(0x4a0d1a), white = toon(0xffffff), black = toon(0x111111);
    const root = new T.Group();
    const bob = new T.Group(); root.add(bob);
    bob.scale.setScalar(1.25); // bigger than their hitbox: easier to read from the camera
    const legs = [];
    for (const sx of [-1, 1]) {
      const pivot = new T.Group(); pivot.position.set(sx * 0.27, 0.62, 0); bob.add(pivot);
      const leg = mesh(new T.CapsuleGeometry(0.13, 0.36, 4, 8), cd, 0, -0.3, 0, pivot);
      const foot = mesh(new T.SphereGeometry(0.17, 10, 8), cd, 0, -0.55, 0.08, pivot);
      foot.scale.set(1, 0.6, 1.4);
      leg.castShadow = foot.castShadow = true;
      legs.push(pivot);
    }
    const head = new T.Group(); head.position.y = 1.25; bob.add(head);
    const R0 = 0.78;
    const lower = outline(mesh(new T.SphereGeometry(R0, 26, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), cm, 0, 0, 0, head));
    lower.scale.y = 0.72;
    const tongueBed = mesh(new T.CircleGeometry(R0 * 0.94, 24), inside, 0, 0.005, 0, head);
    tongueBed.rotation.x = -Math.PI / 2;
    const tongue = mesh(new T.SphereGeometry(0.36, 14, 8), toon(0xff6b8a), 0, 0.02, 0.15, head);
    tongue.scale.set(1.1, 0.3, 1.3);
    // Upper jaw hinges at the back of the head so the mouth opens like a lid.
    const hinge = new T.Group(); hinge.position.set(0, 0, -R0 * 0.92); head.add(hinge);
    const upper = outline(mesh(new T.SphereGeometry(R0, 26, 14, 0, Math.PI * 2, 0, Math.PI / 2), cm, 0, 0, R0 * 0.92, hinge));
    upper.scale.y = 0.95;
    const roof = mesh(new T.CircleGeometry(R0 * 0.94, 24), inside, 0, -0.005, R0 * 0.92, hinge);
    roof.rotation.x = Math.PI / 2;
    const tooth = new T.BoxGeometry(0.13, 0.16, 0.06);
    for (let i = 0; i < 7; i++) {
      const t = -1.15 + i * (2.3 / 6);
      const th = mesh(tooth, i === slot % 7 ? toon(0xffd93d) : white, Math.sin(t) * R0 * 0.88, -0.07, R0 * 0.92 + Math.cos(t) * R0 * 0.88, hinge);
      th.rotation.y = t;
      if (i % 2 === 0) { const lt = mesh(tooth, white, Math.sin(t) * R0 * 0.86, 0.07, Math.cos(t) * R0 * 0.86, head); lt.rotation.y = t; lt.scale.y = 0.8; }
    }
    const eyes = [];
    for (const sx of [-1, 1]) {
      const e = outline(mesh(new T.SphereGeometry(0.22, 14, 10), white, sx * 0.27, 0.62, R0 * 0.92 + 0.38, hinge), 1.1);
      const pupil = mesh(new T.SphereGeometry(0.1, 10, 8), black, 0, 0, 0.16, e);
      eyes.push(pupil);
    }
    const brows = [];
    for (const sx of [-1, 1]) {
      const b = mesh(new T.BoxGeometry(0.3, 0.07, 0.07), toon(0x1a1030), sx * 0.27, 0.9, R0 * 0.92 + 0.45, hinge);
      b.userData.sx = sx; brows.push(b);
    }
    const h = hat(slot);
    h.position.set(0, 0.72, R0 * 0.92 - 0.05);
    hinge.add(h);
    // The punch: a boxing glove on a spring that shoots out of the mouth.
    const glove = new T.Group(); head.add(glove);
    const spring = mesh(new T.CylinderGeometry(0.07, 0.07, 1, 8), toon(0xc8c8d0), 0, 0, 0.5, glove);
    spring.rotation.x = Math.PI / 2;
    const fist = outline(mesh(new T.SphereGeometry(0.34, 14, 10), toon(0xff3344), 0, 0, 1, glove));
    fist.scale.set(1, 0.9, 1.1);
    glove.visible = false;
    // Status bits
    const stars = new T.Group(); stars.position.y = 2.35; bob.add(stars);
    for (let i = 0; i < 3; i++) mesh(new T.OctahedronGeometry(0.15), toon(0xffe14d, { emissive: 0x665500 }), 0, 0, 0, stars);
    stars.visible = false;
    const crown = new T.Group();
    outline(mesh(new T.CylinderGeometry(0.36, 0.32, 0.26, 10, 1, true), toon(0xffd23f, { emissive: 0x553300, side: T.DoubleSide }), 0, 0, 0, crown));
    for (let i = 0; i < 5; i++) mesh(new T.ConeGeometry(0.08, 0.22, 6), toon(0xffd23f), Math.cos(i * 1.256) * 0.33, 0.22, Math.sin(i * 1.256) * 0.33, crown);
    crown.position.set(0, 1.05, R0 * 0.92);
    crown.visible = false;
    hinge.add(crown);
    const aura = mesh(new T.SphereGeometry(1.25, 18, 12), new T.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.25, depthWrite: false }), 0, 1.2, 0, bob);
    aura.visible = false;
    for (const o of [lower, upper]) o.castShadow = true;
    const teamRing = mesh(new T.RingGeometry(0.85, 1.15, 32), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }), 0, 0.06, 0, root);
    teamRing.rotation.x = -Math.PI / 2; teamRing.visible = false;
    const starHat = mesh(starGeo(), toon(0xffd23f, { emissive: 0x8a6000 }), 0, 3.1, 0, bob);
    starHat.scale.setScalar(0.7); starHat.visible = false;
    scene.add(root);
    return { teamRing, starHat, root, bob, legs, head, hinge, tongue, eyes, brows, glove, fist, stars, crown, hat: h, aura, open: 0, walk: 0, px: 0, pz: 0, py: 0, face: 0, chomp: 0, spit: 0,
      sq: 0, sqV: 0, eyeP: [0, 0], eyeV: [0, 0], lvx: 0, lvz: 0, wasGround: true, wasStun: false, dustT: 0, sweatT: 0 };
  }

  function mouth(slot) {
    if (!mouths.has(slot)) mouths.set(slot, makeMouth(slot));
    return mouths.get(slot);
  }
  function removeMouth(slot) {
    const m = mouths.get(slot);
    if (!m) return;
    scene.remove(m.root);
    mouths.delete(slot);
  }
  function chomp(slot) { const m = mouths.get(slot); if (m) m.chomp = 0.22; }
  function spitAnim(slot) { const m = mouths.get(slot); if (m) m.spit = 0.18; }

  // d: {x, y, z, face, fl, carried, leader}
  function updateMouth(slot, d, now, dt, obj) {
    const m = obj || mouth(slot);
    const flash = (d.fl & 8) && !(d.fl & 2) && ((now / 60) | 0) % 2;
    m.root.visible = !flash;
    m.root.position.set(d.x, d.y + hAt(d.x, d.z), d.z);
    m.teamRing.visible = d.team >= 0;
    if (d.team >= 0) m.teamRing.material.color.setHex(d.team === 0 ? 0xff3a4a : 0x3a8bff);
    m.starHat.visible = !!(d.fl & 524288);
    if (m.starHat.visible) m.starHat.rotation.y = now * 0.004;
    // Turn smoothly toward the facing angle
    let da = d.face - m.face;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    m.face += da * Math.min(1, dt * 18);
    m.root.rotation.y = m.face;
    const idt = 1 / Math.max(dt, 0.001);
    const vx = (d.x - m.px) * idt, vz = (d.z - m.pz) * idt, vy = (d.y - m.py) * idt;
    const speed = Math.hypot(vx, vz);
    const ax = Math.max(-60, Math.min(60, (vx - m.lvx) * idt)), az = Math.max(-60, Math.min(60, (vz - m.lvz) * idt));
    m.lvx = vx; m.lvz = vz;
    m.px = d.x; m.pz = d.z; m.py = d.y;
    const grounded = d.fl & 1, stunned = d.fl & 2, sucking = d.fl & 32, dep = d.fl & 16;
    const fat = Math.min(1, d.carried / S.CAP);
    // Legs and bounce
    if (grounded && speed > 0.6) m.walk += dt * (9 + speed * 0.9) * (1 - 0.3 * fat);
    else m.walk *= 0.85;
    const sw = grounded ? Math.sin(m.walk) * Math.min(1, speed / 4) * 0.75 : -0.5;
    m.legs[0].rotation.x = sw; m.legs[1].rotation.x = grounded ? -sw : 0.4;
    m.bob.position.y = grounded ? Math.abs(Math.sin(m.walk)) * 0.12 * Math.min(1, speed / 4) : 0;
    // Squash and stretch on a spring: squish on landing, stretch on take-off, jiggle when hit
    if (grounded && !m.wasGround) m.sqV -= 3.2;
    if (!grounded && m.wasGround && vy > 2) m.sqV += 2.6;
    if (stunned && !m.wasStun) m.sqV += 4.5;
    m.wasGround = !!grounded; m.wasStun = !!stunned;
    m.sqV += (-70 * m.sq - 6 * m.sqV) * Math.min(dt, 0.05);
    m.sq = Math.max(-0.38, Math.min(0.38, m.sq + m.sqV * Math.min(dt, 0.05)));
    m.bob.scale.set(1.25 * (1 - m.sq * 0.5), 1.25 * (1 + m.sq), 1.25 * (1 - m.sq * 0.5));
    // Dust puffs when running, sweat when stuffed
    if (grounded && speed > 5 && (m.dustT -= dt) <= 0) { m.dustT = 0.11; burst(d.x - vx * 0.03, d.y + 0.15, d.z - vz * 0.03, 2, 0xe8dcc0, 1.4, 0.8, 0.35, 3); }
    if (fat > 0.65 && (m.sweatT -= dt) <= 0) { m.sweatT = 0.3; burst(d.x, d.y + 2.6, d.z, 1, 0x8fe3ff, 2.2, 1.5, 0.5, 14); }
    // Cheeks puff up with what's in your mouth
    m.head.scale.set((1 + fat * 0.55) * bigHead, (1 + fat * 0.2) * bigHead, (1 + fat * 0.35) * bigHead);
    m.head.position.y = 1.25 + (bigHead - 1) * 0.45;
    // Mouth opening
    if (m.chomp > 0) m.chomp -= dt;
    if (m.spit > 0) m.spit -= dt;
    const charging = d.fl & 16384, chomping = d.fl & 32768, held = d.fl & 65536, holding = d.fl & 131072;
    if (chomping && !m.chompOn) m.chompA = 0.26;
    m.chompOn = !!chomping;
    if (m.chompA > 0) m.chompA -= dt;
    let open = 0.12;
    if (held) open = 0.8;
    else if (m.chompA > 0) open = m.chompA > 0.15 ? 1.0 : -0.04;
    else if (holding) open = 0.42;
    else if (charging) open = 0.05;
    else if (stunned) open = 0.7;
    else if (sucking) open = 0.95 + Math.sin(now * 0.04) * 0.06;
    else if (dep) open = 0.55 + Math.abs(Math.sin(now * 0.025)) * 0.35;
    else if (m.spit > 0) open = 0.75;
    else if (m.chomp > 0) open = ((now / 55) | 0) % 2 ? 0.6 : 0.05;
    else if (d.fl & 4) open = 0.55;
    else if (!grounded) open = 0.35;
    else if (d.carried > 0) open = 0.06 + 0.16 * Math.abs(Math.sin(now * 0.011 + slot)); // chew chew chew
    m.open += (open - m.open) * Math.min(1, dt * (m.chompA > 0 ? 45 : 22));
    m.hinge.rotation.x = -m.open;
    m.tongue.position.z = 0.15 + (sucking ? Math.sin(now * 0.03) * 0.08 : 0);
    // Googly pupils
    for (let i = 0; i < 2; i++) {
      const e = m.eyes[i];
      if (stunned) { const a = now * 0.02 + i * 3; e.position.set(Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0.16); }
      else {
        // Pupils slosh around against the way you accelerate, then wobble back
        const c = Math.cos(m.face), sn = Math.sin(m.face);
        const lx = -(ax * c - az * sn) * 0.0025, ly = -0.03 - Math.min(0.05, Math.abs(vy) * 0.004) * Math.sign(vy);
        const k = i ? 0.85 : 1;
        for (const [ax2, tgt] of [[0, lx * k], [1, ly]]) {
          m.eyeV[ax2] += ((tgt - m.eyeP[ax2]) * 160 - m.eyeV[ax2] * 7) * Math.min(dt, 0.05);
          m.eyeP[ax2] += m.eyeV[ax2] * Math.min(dt, 0.05);
        }
        const px = Math.max(-0.1, Math.min(0.1, m.eyeP[0] * k)), py = Math.max(-0.1, Math.min(0.1, m.eyeP[1]));
        e.position.set(px, py, 0.17);
      }
    }
    // Eyebrows: angry when winding up or fighting, sad when stunned or caught, shocked when falling
    const angry = charging || d.fl & 4 || holding, sad = stunned || held || fat >= 1, shock = d.y < -0.5 || m.chompA > 0;
    for (const b of m.brows) {
      const sx = b.userData.sx;
      b.rotation.z = angry ? sx * 0.55 : sad ? -sx * 0.45 : 0;
      b.position.y = shock ? 1.02 : angry ? 0.84 : 0.9;
    }
    // Glove
    m.glove.visible = !!(d.fl & 4) || !!charging || !!(d.fl & 8192 && !(d.fl & 2));
    m.glove.scale.setScalar(d.fl & 4 ? 1 : charging ? 0.55 + (d.charge || 0) * 0.6 : 0.55);
    if (m.glove.visible) {
      // At home the glove pokes out of the mouth, ready; charging pulls it back; a punch shoots it out.
      m.glove.position.set(0, 0.08, d.fl & 4 ? 0.2 : charging ? -0.6 : -0.35);
      const big = d.fl & (1024 | 4096) ? 1.6 : d.fl & 8192 ? 1.9 : 1;
      m.fist.scale.set(big, big * 0.9, big * 1.1);
    }
    m.stars.visible = !!stunned;
    if (stunned) {
      m.stars.rotation.y = now * 0.008;
      m.stars.children.forEach((s, i) => { const a = i * 2.094; s.position.set(Math.cos(a) * 0.6, Math.sin(now * 0.01 + i) * 0.05, Math.sin(a) * 0.6); });
    }
    m.crown.visible = !!d.leader;
    m.hat.visible = !d.leader;
    m.hat.traverse((o) => {
      if (o.userData.prop) o.rotation.y = now * 0.03;
      if (o.userData.blink) o.visible = ((now / 300) | 0) % 2 === 0;
    });
    m.aura.visible = !!(d.fl & (512 | 2048 | 256 | 4096));
    if (m.aura.visible) {
      m.aura.material.color.setHex(d.fl & 4096 ? 0xff2a3a : d.fl & 512 ? 0xffd23f : d.fl & 2048 ? 0x7dff6b : 0xff6bf2);
      m.aura.material.opacity = 0.16 + Math.sin(now * 0.012) * 0.07;
      m.aura.scale.setScalar(1 + fat * 0.4);
    }
    if (!grounded && !stunned) m.bob.rotation.x = -0.15; else m.bob.rotation.x = 0;
    if (held) { m.bob.rotation.z = 1.25 + Math.sin(now * 0.04) * 0.25; m.legs[0].rotation.x = Math.sin(now * 0.05) * 1.2; m.legs[1].rotation.x = -Math.sin(now * 0.05) * 1.2; }
    else if (stunned) m.bob.rotation.z = Math.sin(now * 0.03) * 0.2; else m.bob.rotation.z = 0;
    // Winding up: trembling, swelling, leaning back
    if (charging) {
      const c = d.charge || 0;
      m.bob.position.x = (Math.random() - 0.5) * 0.1 * c; m.bob.position.z = -0.15 * c;
      m.head.scale.multiplyScalar(1 + 0.25 * c);
      m.aura.visible = true; m.aura.material.color.setHex(0xff2a3a); m.aura.material.opacity = 0.1 + 0.25 * c;
    } else { m.bob.position.x = 0; m.bob.position.z = 0; }
  }

  // ---------------------------------------------------------------- items
  let starG = null;
  function starGeo() {
    if (starG) return starG;
    const sh = new T.Shape();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.42 : 0.95, a = (i / 10) * Math.PI * 2 + Math.PI / 2; if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r); else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    starG = new T.ExtrudeGeometry(sh, { depth: 0.3, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2 });
    starG.center();
    return starG;
  }
  function makeItems() {
    const max = [360, 160, 100, 60, 30, 6, 4, 3];
    const coinGeo = new T.CylinderGeometry(0.4, 0.4, 0.11, 18);
    coinGeo.rotateX(Math.PI / 2);
    const geos = [
      coinGeo,
      new T.BoxGeometry(0.75, 0.32, 0.45),
      new T.BoxGeometry(0.75, 0.3, 0.38),
      new T.OctahedronGeometry(0.36),
      new T.BoxGeometry(1.4, 0.85, 0.75),
      new T.BoxGeometry(0.95, 0.95, 0.95),
      (() => { const g = new T.CylinderGeometry(1.15, 1.15, 0.3, 32); g.rotateX(Math.PI / 2); return g; })(),
      starGeo(),
    ];
    const boxTex = canvasTex(128, 128, (c) => {
      c.fillStyle = '#ff7fd0'; c.fillRect(0, 0, 128, 128);
      c.fillStyle = '#ffd93d'; c.fillRect(54, 0, 20, 128); c.fillRect(0, 54, 128, 20);
      c.fillStyle = '#fff'; c.strokeStyle = '#1a1030'; c.lineWidth = 6; c.font = 'bold 70px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.strokeText('?', 64, 68); c.fillText('?', 64, 68);
    });
    const ms = [
      toon(0xffcf33, { emissive: 0x4a3000 }),
      toon(0x4fbf5a),
      toon(0xffc21a, { emissive: 0x553300 }),
      toon(0x55e0ff, { emissive: 0x0a4455 }),
      toon(0x3a3f4b),
      new T.MeshStandardMaterial({ map: boxTex, roughness: 0.5 }),
      toon(0xffd23f, { emissive: 0x7a4a00 }),
      toon(0xffe14d, { emissive: 0xa07000 }),
    ];
    inst.t = geos.map((g, i) => {
      const im = new T.InstancedMesh(g, ms[i], max[i]);
      im.count = 0; im.frustumCulled = false; im.castShadow = i >= 4;
      if (i === 6) outline(im, 1.06);
      scene.add(im);
      return im;
    });
    // Bills sit on top of the cash stacks so they read as money
    const band = new T.InstancedMesh(new T.BoxGeometry(0.2, 0.34, 0.47), toon(0xfff3c4), max[1]);
    band.count = 0; band.frustumCulled = false; scene.add(band); inst.band = band;
    const chute = new T.InstancedMesh(new T.SphereGeometry(1.1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), toon(0xffffff, { side: T.DoubleSide }), 6);
    chute.count = 0; chute.frustumCulled = false; scene.add(chute); inst.chute = chute;
    const shTex = canvasTex(64, 64, (c) => { const g = c.createRadialGradient(32, 32, 2, 32, 32, 31); g.addColorStop(0, 'rgba(20,10,40,.55)'); g.addColorStop(1, 'rgba(20,10,40,0)'); c.fillStyle = g; c.fillRect(0, 0, 64, 64); });
    const shGeo = new T.PlaneGeometry(1, 1); shGeo.rotateX(-Math.PI / 2);
    shadows = new T.InstancedMesh(shGeo, new T.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false }), 500);
    shadows.count = 0; shadows.frustumCulled = false; shadows.renderOrder = 1; scene.add(shadows);
    const wGeo = new T.RingGeometry(0.9, 1.25, 24); wGeo.rotateX(-Math.PI / 2);
    warn = new T.InstancedMesh(wGeo, new T.MeshBasicMaterial({ color: 0xff2a3a, transparent: true, opacity: 0.75, depthWrite: false }), 40);
    warn.count = 0; warn.frustumCulled = false; scene.add(warn);
    const bGeo = new T.CylinderGeometry(1.2, 1.2, 40, 20, 1, true); bGeo.translate(0, 20, 0);
    inst.beam = new T.InstancedMesh(bGeo, new T.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.22, depthWrite: false, side: T.DoubleSide }), 4);
    inst.beam.count = 0; inst.beam.frustumCulled = false; scene.add(inst.beam);
  }

  // items: Map of item objects from game3 (x, y, z, t, rest, restT, age, id, hid)
  function updateItems(items, now, lv) {
    const L = S.LEVELS[lv];
    const counts = [0, 0, 0, 0, 0, 0, 0, 0];
    let nb = 0, nc = 0, ns = 0, nw = 0, nj = 0;
    for (const it of items.values()) {
      if (it.hid > now) continue;
      if (it.rest && it.restT > 8 && ((now / 90) | 0) % 2) continue;
      const t = it.t, im = inst.t[t];
      if (counts[t] >= im.instanceMatrix.count) continue;
      const spinA = now * 0.004 + it.id;
      dummy.position.set(it.x, it.y + hAt(it.x, it.z) + (t === 4 ? 0.42 : t === 5 ? 0.48 : t === 6 ? 1.25 : t === 7 ? 1.3 : t === 0 ? (it.rest ? 0.33 : 0.3) : 0.18), it.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      if (t === 0) { dummy.rotation.y = spinA * 1.6; if (it.rest) dummy.position.y += Math.sin(now * 0.006 + it.id) * 0.06; }
      else if (t === 1) { dummy.rotation.y = it.rest ? it.id : spinA; if (!it.rest) dummy.rotation.z = Math.sin(spinA * 2) * 0.5; }
      else if (t === 2) dummy.rotation.y = it.id * 1.3;
      else if (t === 3) { dummy.rotation.y = spinA * 2; dummy.position.y += 0.2; }
      else if (t === 5) dummy.rotation.y = Math.sin(now * 0.002 + it.id) * 0.4;
      else if (t === 7) { dummy.rotation.y = now * 0.005; dummy.scale.setScalar(1.3); dummy.position.y += Math.sin(now * 0.006) * 0.2; }
      else if (t === 6) { dummy.rotation.y = now * 0.004; dummy.position.y += Math.sin(now * 0.005) * 0.15; }
      dummy.updateMatrix();
      im.setMatrixAt(counts[t]++, dummy.matrix);
      if (t === 1 && nb < inst.band.instanceMatrix.count) inst.band.setMatrixAt(nb++, dummy.matrix);
      if (t === 5 && !it.rest && nc < 6) {
        dummy.position.y += 1.6; dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 0.7, 1); dummy.updateMatrix();
        inst.chute.setMatrixAt(nc++, dummy.matrix);
      }
      // Blob shadow on whatever is below: tells you where it's going to land.
      const gy = S.groundAt(L, it.x, it.z, lvState.mo);
      if (gy > -1 && ns < 500) {
        const h = Math.max(0, it.y - gy), s = (t === 4 ? 1.8 : t === 5 ? 1.4 : t === 6 ? 2.8 : 0.8) * Math.max(0.35, 1 - h / 22);
        dummy.position.set(it.x, gy + 0.04 + hAt(it.x, it.z), it.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(s, 1, s); dummy.updateMatrix();
        shadows.setMatrixAt(ns++, dummy.matrix);
      }
      if ((t === 6 || t === 7) && nj < 4) {
        dummy.position.set(it.x, (gy > -1 ? gy : 0) + hAt(it.x, it.z), it.z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
        inst.beam.setMatrixAt(nj++, dummy.matrix);
      }
      if (t === 4 && !it.rest && nw < 40) {
        const k = 1 + Math.sin(now * 0.02) * 0.12;
        dummy.position.set(it.x, (gy > -1 ? gy : 0) + 0.05, it.z); dummy.scale.set(k, 1, k); dummy.updateMatrix();
        warn.setMatrixAt(nw++, dummy.matrix);
      }
    }
    for (let t = 0; t < 8; t++) { inst.t[t].count = counts[t]; inst.t[t].instanceMatrix.needsUpdate = true; }
    inst.beam.count = nj; inst.beam.instanceMatrix.needsUpdate = true;
    inst.band.count = nb; inst.band.instanceMatrix.needsUpdate = true;
    inst.chute.count = nc; inst.chute.instanceMatrix.needsUpdate = true;
    // Player shadows go in the same batch (added by addShadow before this is flushed)
    shadows.userData.n = ns;
    warn.count = nw; warn.instanceMatrix.needsUpdate = true;
  }
  function addShadow(x, z, y, lv, size) {
    const n = shadows.userData.n || 0;
    const gy = S.groundAt(S.LEVELS[lv], x, z, lvState.mo) + hAt(x, z);
    if (gy < -1 || n >= 500) return;
    const s = size * Math.max(0.4, 1 - Math.max(0, y - gy) / 8);
    dummy.position.set(x, gy + 0.045, z); dummy.rotation.set(0, 0, 0); dummy.scale.set(s, 1, s); dummy.updateMatrix();
    shadows.setMatrixAt(n, dummy.matrix);
    shadows.userData.n = n + 1;
  }

  // ---------------------------------------------------------------- particles
  function makeParticles() {
    const N = 900;
    const geo = new T.BufferGeometry();
    partPos = new Float32Array(N * 3); partCol = new Float32Array(N * 3);
    geo.setAttribute('position', new T.BufferAttribute(partPos, 3));
    geo.setAttribute('color', new T.BufferAttribute(partCol, 3));
    const dot = canvasTex(32, 32, (c) => { const g = c.createRadialGradient(16, 16, 0, 16, 16, 15); g.addColorStop(0, '#fff'); g.addColorStop(0.6, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 32, 32); });
    parts = new T.Points(geo, new T.PointsMaterial({ size: 0.36, vertexColors: true, sizeAttenuation: true, map: dot, transparent: true, alphaTest: 0.25, depthWrite: false }));
    parts.frustumCulled = false;
    scene.add(parts);
    for (let i = 0; i < N; i++) { partLife.push(0); partVel.push([0, 0, 0, 0]); partPos[i * 3 + 1] = -999; }
    parts.userData.next = 0;
  }
  // Spawn n particles. vel: spread speed; up: extra upward speed; g: gravity.
  function burst(x, y, z, n, color, spread, up, life, g) {
    tmpColor.setHex(color);
    for (let k = 0; k < n; k++) {
      const i = parts.userData.next;
      parts.userData.next = (i + 1) % partLife.length;
      const a = Math.random() * 6.283, b = Math.random() * 2 - 1, s = spread * (0.4 + Math.random() * 0.6);
      partPos[i * 3] = x; partPos[i * 3 + 1] = y; partPos[i * 3 + 2] = z;
      partVel[i][0] = Math.cos(a) * Math.sqrt(1 - b * b) * s; partVel[i][1] = Math.abs(b) * s + (up || 0); partVel[i][2] = Math.sin(a) * Math.sqrt(1 - b * b) * s;
      partVel[i][3] = g == null ? 18 : g;
      partLife[i] = life * (0.6 + Math.random() * 0.4);
      partCol[i * 3] = tmpColor.r; partCol[i * 3 + 1] = tmpColor.g; partCol[i * 3 + 2] = tmpColor.b;
    }
  }
  // A coin-coloured particle lobbed from a to b (for banking, siphoning, items).
  function lob(ax, ay, az, bx, by, bz, color, time) {
    const i = parts.userData.next;
    parts.userData.next = (i + 1) % partLife.length;
    const t = time || 0.45, g = 20;
    partPos[i * 3] = ax; partPos[i * 3 + 1] = ay; partPos[i * 3 + 2] = az;
    partVel[i][0] = (bx - ax) / t; partVel[i][2] = (bz - az) / t; partVel[i][1] = (by - ay) / t + 0.5 * g * t; partVel[i][3] = g;
    partLife[i] = t;
    tmpColor.setHex(color);
    partCol[i * 3] = tmpColor.r; partCol[i * 3 + 1] = tmpColor.g; partCol[i * 3 + 2] = tmpColor.b;
  }
  function stepParticles(dt) {
    for (let i = 0; i < partLife.length; i++) {
      if (partLife[i] <= 0) continue;
      partLife[i] -= dt;
      if (partLife[i] <= 0) { partPos[i * 3 + 1] = -999; continue; }
      const v = partVel[i];
      v[1] -= v[3] * dt;
      partPos[i * 3] += v[0] * dt; partPos[i * 3 + 1] += v[1] * dt; partPos[i * 3 + 2] += v[2] * dt;
    }
    parts.geometry.attributes.position.needsUpdate = true;
    parts.geometry.attributes.color.needsUpdate = true;
  }

  // ---------------------------------------------------------------- frame
  let shake = 0, cine = null;
  let bigHead = 1, bigHeadTarget = 1, discoOn = false, orbit = false, orbitA = 0;
  let disco = null, ringPool = [], gulls = new Map(), decor = [];
  function setupExtras() {
    // Disco Fever: coloured lights swirling round a mirror ball
    disco = { lights: [], ball: null };
    for (const c of [0xff3ab0, 0x3af0ff, 0xffe14d]) { const l = new T.PointLight(c, 0, 30, 1.2); scene.add(l); disco.lights.push(l); }
    const ball = mesh(new T.IcosahedronGeometry(0.9, 1), new T.MeshStandardMaterial({ color: 0xe8ecff, metalness: 0.9, roughness: 0.15, flatShading: true, emissive: 0x333344 }), 0, 9, 0);
    ball.visible = false; scene.add(ball); disco.ball = ball;
    // Impact rings
    for (let i = 0; i < 10; i++) {
      const r = new T.Mesh(new T.RingGeometry(0.75, 1, 40), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide }));
      r.visible = false; r.userData = { t: 1, max: 0.35, size: 2 }; scene.add(r); ringPool.push(r);
    }
  }
  function ring(x, y, z, color, size) {
    const r = ringPool.find((q) => !q.visible) || ringPool[0];
    r.position.set(x, y, z); r.material.color.setHex(color || 0xffffff);
    r.userData.t = 0; r.userData.size = size || 2.2; r.visible = true;
  }
  function makeGull() {
    const g = new T.Group(), white = toon(0xffffff);
    mesh(new T.SphereGeometry(0.45, 12, 10), white, 0, 0, 0, g).scale.set(0.8, 0.7, 1.5);
    mesh(new T.SphereGeometry(0.28, 10, 8), white, 0, 0.25, 0.6, g);
    const beak = mesh(new T.ConeGeometry(0.1, 0.45, 8), toon(0xffa21a), 0, 0.2, 1.0, g); beak.rotation.x = Math.PI / 2;
    for (const sx of [-1, 1]) mesh(new T.SphereGeometry(0.06, 6, 6), toon(0x111111), sx * 0.15, 0.33, 0.78, g);
    const wings = [];
    for (const sx of [-1, 1]) { const p = new T.Group(); p.position.set(sx * 0.3, 0.1, 0); g.add(p); mesh(new T.BoxGeometry(1.2, 0.05, 0.5), toon(0xdfe6ee), sx * 0.6, 0, 0, p); wings.push(p); }
    const coin = mesh(new T.CylinderGeometry(0.32, 0.32, 0.1, 14), toon(0xffcf33, { emissive: 0x4a3000 }), 0, -0.45, 0.5, g);
    coin.rotation.x = Math.PI / 2;
    scene.add(g);
    return { g, wings, coin, x: 0, y: 0, z: 0 };
  }
  function updateGulls(arr) {
    const seen = new Set();
    for (const a of arr) {
      seen.add(a[0]);
      let gl = gulls.get(a[0]);
      if (!gl) { gl = makeGull(); gl.x = a[1]; gl.y = a[2]; gl.z = a[3]; gulls.set(a[0], gl); }
      gl.tx = a[1]; gl.ty = a[2]; gl.tz = a[3]; gl.h = a[4]; gl.coin.visible = !!a[5];
    }
    for (const [id, gl] of gulls) if (!seen.has(id)) { scene.remove(gl.g); gulls.delete(id); }
  }
  // The title screen: four mouths dancing in a line
  function setDecor(on) {
    if (on && !decor.length) for (let i = 0; i < 4; i++) decor.push(makeMouth([0, 3, 5, 7][i]));
    if (!on) { for (const m of decor) scene.remove(m.root); decor = []; }
  }
  function updateDecor(now, dt) {
    decor.forEach((m, i) => {
      const beat = now * 0.0085 + i * 0.9;
      const hop = Math.max(0, Math.sin(beat)) * 0.9;
      const d = { x: [-9.5, -7, 7, 9.5][i], y: hop, z: [1, 4.5, 4.5, 1][i], face: Math.sin(now * 0.002 + i) * 0.5, fl: hop < 0.05 ? 1 : 0, carried: i * 45 };
      updateMouth([0, 3, 5, 7][i], d, now, dt, m);
      m.open = 0.2 + Math.abs(Math.sin(beat * 2)) * 0.8;
      m.hinge.rotation.x = -m.open;
    });
  }
  function addShake(s) { shake = Math.max(shake, s); }
  function render(now, dt, flush, focus) {
    if (shadows.userData.n != null) { shadows.count = shadows.userData.n; shadows.instanceMatrix.needsUpdate = true; shadows.userData.n = 0; }
    stepParticles(dt);
    updateDecor(now, dt);
    bigHead += (bigHeadTarget - bigHead) * Math.min(1, dt * 4);
    for (const r of ringPool) {
      if (!r.visible) continue;
      const u = (r.userData.t += dt) / r.userData.max;
      if (u >= 1) { r.visible = false; continue; }
      r.scale.setScalar(0.3 + u * r.userData.size); r.material.opacity = (1 - u) * 0.9; r.quaternion.copy(camera.quaternion);
    }
    for (const gl of gulls.values()) {
      const k = Math.min(1, dt * 12);
      gl.x += (gl.tx - gl.x) * k; gl.y += (gl.ty - gl.y) * k; gl.z += (gl.tz - gl.z) * k;
      gl.g.position.set(gl.x, gl.y, gl.z); gl.g.rotation.y = gl.h;
      const f = Math.sin(now * 0.025 + gl.x) * 0.7;
      gl.wings[0].rotation.z = f; gl.wings[1].rotation.z = -f;
    }
    if (disco) {
      disco.ball.visible = discoOn;
      disco.lights.forEach((l, i) => {
        l.intensity += ((discoOn ? 60 : 0) - l.intensity) * Math.min(1, dt * 3);
        const a = now * 0.0015 + i * 2.09;
        l.position.set(Math.cos(a) * 7, 5, Math.sin(a) * 7);
      });
      if (discoOn) disco.ball.rotation.y += dt * 1.5;
    }
    for (const c of clouds) {
      c.userData.a += c.userData.sp * dt;
      c.position.x = Math.cos(c.userData.a) * c.userData.r;
      c.position.z = Math.sin(c.userData.a) * c.userData.r - 10;
    }
    if (arena && arena.fountain) {
      const P = S.LEVELS[0].pillar;
      arena.fountain.children.forEach((d) => {
        const t = (now * 0.0012 + d.userData.p) % 1;
        d.position.set(0, P.h + 1.75 + t * 1.2 - t * t * 2.6, 0.45 + t * 1.6);
      });
    }
    if (arena && arena.update) arena.update(now, dt);
    if (arenaLv === 4) { world.rotation.x += (lvState.tilt[1] * 0.3 - world.rotation.x) * Math.min(1, dt * 8); world.rotation.z += (-lvState.tilt[0] * 0.3 - world.rotation.z) * Math.min(1, dt * 8); }
    else { world.rotation.x = 0; world.rotation.z = 0; }
    if (arena && arena.duck) { arena.duck.position.y = -2.5 + Math.sin(now * 0.0015) * 0.4; arena.duck.rotation.z = Math.sin(now * 0.001) * 0.05; }
    if (swirl) {
      const target = flush ? 0.85 : 0;
      swirl.material.opacity += (target - swirl.material.opacity) * Math.min(1, dt * 4);
      swirl.rotation.z += dt * (flush ? 4 : 1);
    }
    // Ease the camera slightly toward the local player so the far side isn't tiny.
    let fx = focus ? focus[0] * 0.18 : 0, fz = focus ? focus[1] * 0.12 : 0;
    camera.position.set(camBase.x + fx, camBase.y, camBase.z + fz);
    if (orbit) { // results screens: a slow victory lap round the arena
      orbitA += dt * 0.14;
      const r = Math.hypot(camBase.z, 0) * 1.05;
      camera.position.set(Math.sin(orbitA) * r, camBase.y * 0.8, Math.cos(orbitA) * r);
      fx = 0; fz = 0;
    } else orbitA *= 0.9;
    if (cine) {
      cine.t += dt;
      const k = Math.sin(Math.min(1, cine.t / cine.dur) * Math.PI) * 0.62;
      camera.position.lerp(v3.set(cine.x, cine.y + 9, cine.z + 10), k);
      fx += (cine.x - fx) * k; fz += (cine.z - fz) * k;
      if (cine.t >= cine.dur) cine = null;
    }
    if (shake > 0.01) {
      camera.position.x += (Math.random() - 0.5) * shake;
      camera.position.y += (Math.random() - 0.5) * shake;
      shake *= Math.pow(0.02, dt);
    }
    camera.lookAt(camLook.x + fx, camLook.y, camLook.z + fz);
    if (debugCam) { camera.position.set(debugCam[0], debugCam[1], debugCam[2]); camera.lookAt(debugCam[3], debugCam[4], debugCam[5]); }
    renderer.render(scene, camera);
  }

  // World position -> CSS pixels, for name tags and floating text.
  function project(x, y, z, out) {
    v3.set(x, y, z).project(camera);
    out.x = (v3.x * 0.5 + 0.5) * innerWidth;
    out.y = (-v3.y * 0.5 + 0.5) * innerHeight;
    out.on = v3.z < 1;
    return out;
  }
  // Where a pig is right now in world space (it turns with the Lazy Susan).
  function pigWorld(slot, rot) { const b = S.bankPos(slot, rot); return [b[0], b[1]]; }

  return {
    COLORS, CSS, init, level, updatePigs, bumpPig, mouth, removeMouth, updateMouth, chomp, spitAnim,
    updateItems, addShadow, burst, lob, addShake, render, project, pigWorld,
    mouths: () => mouths,
    setLevelState: (st) => { lvState = st; },
    ring, updateGulls, setDecor,
    setDisco: (on) => { discoOn = !!on; },
    setBigHeads: (on) => { bigHeadTarget = on ? 1.8 : 1; },
    setOrbit: (on) => { orbit = !!on; },
    cinematic: (x, y, z, dur) => { cine = { x, y, z, dur: dur || 1.2, t: 0 }; },
    debugCam: (c) => { debugCam = c; },
  };
})();
