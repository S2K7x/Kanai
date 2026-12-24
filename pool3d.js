/* Kanai Billiards — 3D view (Three.js, loaded only when 3D is used).
   Table coordinates (x, y) map to world (x, z); y is up. That mapping is a mirror,
   hence the sign flips when ball orientations are copied over. */
import {
  NeutralToneMapping, AmbientLight, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry, DoubleSide,
  ExtrudeGeometry, Fog, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, Path, PCFShadowMap, PerspectiveCamera, Plane, PlaneGeometry, PMREMGenerator,
  Raycaster, RepeatWrapping, RingGeometry, Scene, Shape, ShapeGeometry, SphereGeometry, SpotLight, SRGBColorSpace, TubeGeometry, CatmullRomCurve3, Vector2, Vector3, WebGLRenderer
} from 'three';

const { A, B, R, CUSHION, CUSHIONS, POCKETS, HEAD_X, FOOT_X } = window.KanaiPool;
const { ballCanvas, OUT_X, OUT_Y, RAIL } = window.KanaiPool2D;
const TOP = 0.043, FLOOR = -0.8, HOLE = 0.006;

const canvasTexture = (w, h, draw, rx = 1, ry = 1) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
  if (rx !== 1 || ry !== 1) { t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(rx, ry); }
  return t;
};
const roundRect = (x, y, r) => {
  const s = new Shape();
  s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0); s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2);
  s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI); s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  return s;
};
// The arc of a pocket that is cut out of the rail.
const pocketArc = (p, grow = 0) => {
  const r = p.r + HOLE + grow, mid = p.side ? p.sy * Math.PI / 2 : Math.atan2(p.sy, p.sx), off = (p.side ? B + CUSHION - Math.abs(p.y) : A + CUSHION - Math.abs(p.x));
  const half = (p.side ? Math.PI / 2 : Math.PI * 0.75) - Math.asin(off / r), pts = [];
  for (let i = 0; i <= 28; i++) { const a = mid - half + 2 * half * i / 28; pts.push(new Vector2(p.x + r * Math.cos(a), p.y + r * Math.sin(a))); }
  return pts;
};

export function createPool3D(canvas) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = NeutralToneMapping; renderer.toneMappingExposure = 1;
  const scene = new Scene(); scene.background = new Color('#070607'); scene.fog = new Fog('#070607', 4.5, 11);
  const camera = new PerspectiveCamera(42, 1, 0.02, 30);
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = scene) => { const m = new Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const std = o => new MeshStandardMaterial(o);

  /* ---------- reflections: a dark studio with soft boxes ---------- */
  {
    const env = new Scene(); env.background = new Color('#0a090a');
    const box = (w, h, x, y, z, k) => { const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(k, k, k * 0.96), side: DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m); };
    box(5, 1.6, 0, 5, 0, 9); box(1, 5, -6, 2, 2, 2.4); box(1, 5, 6, 2, -2, 1.6); box(6, 0.7, 0, 1.6, -7, 1.4); box(4, 0.5, 1, 1.2, 7, 1);
    const pm = new PMREMGenerator(renderer); scene.environment = pm.fromScene(env, 0.02).texture; scene.environmentIntensity = 0.6; pm.dispose();
  }

  /* ---------- lights ---------- */
  scene.add(new AmbientLight('#fff0ee', 0.55));
  const key = new SpotLight('#fff3ea', 14.5, 9, 0.66, 1, 1.7); key.position.set(0.25, 2.7, -0.35); key.target.position.set(0, 0, 0);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.camera.near = 1; key.shadow.camera.far = 5; key.shadow.bias = -0.0009; key.shadow.normalBias = 0.012; key.shadow.radius = 4;
  scene.add(key, key.target);
  const rim = new SpotLight('#ffd9e6', 12, 12, 1, 1, 1.6); rim.position.set(-3.2, 1.8, 2.6); rim.target.position.set(0, -0.3, 0); scene.add(rim, rim.target);

  /* ---------- cloth, cushions ---------- */
  const weave = canvasTexture(256, 256, (g, w, h) => {
    const d = g.createImageData(w, h);
    for (let i = 0; i < d.data.length; i += 4) { const v = 236 + Math.random() * 19; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    g.putImageData(d, 0, 0);
  }, 7, 7);
  const cloth = std({ color: '#e9a3c0', map: weave, roughness: 0.95, envMapIntensity: 0.25 });
  const clothEdge = std({ color: '#e9a3c0', roughness: 0.9, side: DoubleSide, envMapIntensity: 0.3 });
  const bed = roundRect(A + 0.12, B + 0.12, 0.05);
  for (const p of POCKETS) { const h = new Path(); h.absarc(p.x, p.y, p.r + HOLE, 0, Math.PI * 2); bed.holes.push(h); }
  const bedMesh = add(new ShapeGeometry(bed, 40).rotateX(Math.PI / 2), cloth); cloth.side = DoubleSide; bedMesh.receiveShadow = true;
  // Hairline gaps between the bed's long triangles would show the dark below.
  add(new PlaneGeometry(2 * A - 0.12, 2 * B - 0.12).rotateX(-Math.PI / 2), cloth, 0, -0.002, 0).receiveShadow = true;
  const mark = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.2, depthWrite: false });
  add(new PlaneGeometry(0.004, 2 * B).rotateX(-Math.PI / 2), mark, HEAD_X, 0.0006, 0);
  add(new CircleGeometry(0.007, 20).rotateX(-Math.PI / 2), mark, FOOT_X, 0.0007, 0);
  for (const c of CUSHIONS) {
    const [b1, n1, n2, b2] = c, mid = [(b1[0] + b2[0]) / 2 - (n1[0] + n2[0]) / 2, (b1[1] + b2[1]) / 2 - (n1[1] + n2[1]) / 2], l = Math.hypot(...mid), ux = mid[0] / l * 0.017, uy = mid[1] / l * 0.017;
    const at = (p, y, k = 0) => [p[0] + ux * k, y, p[1] + uy * k], v = [];
    const quad = (a, b, d, e) => v.push(...a, ...b, ...d, ...a, ...d, ...e);
    quad(at(b1, TOP), at(n1, TOP - 0.003), at(n2, TOP - 0.003), at(b2, TOP));
    quad(at(n1, TOP - 0.003), at(n1, 0.028), at(n2, 0.028), at(n2, TOP - 0.003));
    quad(at(n1, 0.028), at(n1, 0, 1), at(n2, 0, 1), at(n2, 0.028));
    for (const [b, n] of [[b1, n1], [b2, n2]]) { quad(at(b, TOP), at(b, 0), at(n, 0.028), at(n, TOP - 0.003)); v.push(...at(b, 0), ...at(n, 0, 1), ...at(n, 0.028)); }
    const geo = new BufferGeometry(); geo.setAttribute('position', new BufferAttribute(new Float32Array(v), 3)); geo.computeVertexNormals();
    const m = add(geo, clothEdge); m.castShadow = m.receiveShadow = true;
  }

  /* ---------- rails, pockets, body ---------- */
  const grain = canvasTexture(1024, 128, (g, w, h) => {
    g.fillStyle = '#6a6568'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { const y = Math.random() * h; g.strokeStyle = `rgba(${Math.random() < 0.5 ? '20,16,18' : '150,140,142'},${Math.random() * 0.12})`; g.lineWidth = Math.random() * 2; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(w / 3, y + Math.random() * 8 - 4, w / 1.5, y + Math.random() * 8 - 4, w, y); g.stroke(); }
  }, 1.4, 1.4);
  const lacquer = std({ color: '#8a8487', map: grain, roughness: 0.3, metalness: 0.55 });
  const steel = std({ color: '#c9c4c6', roughness: 0.3, metalness: 0.75 });
  const brass = std({ color: '#b99566', roughness: 0.28, metalness: 0.95 });
  const dark = std({ color: '#0b090a', roughness: 0.85, side: BackSide });
  const frame = roundRect(OUT_X, OUT_Y, 0.085), inner = new Path(), ring = [[-1, -1], [0, -1], [1, -1], [1, 1], [0, 1], [-1, 1]];
  inner.setFromPoints(ring.flatMap(([x, y]) => pocketArc(POCKETS.find(p => p.sx === x && p.sy === y)))); frame.holes.push(inner);
  const rails = add(new ExtrudeGeometry(frame, { depth: 0.085, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 3, curveSegments: 20 }).rotateX(Math.PI / 2), lacquer, 0, TOP + 0.001, 0);
  rails.castShadow = rails.receiveShadow = true;
  for (const p of POCKETS) {
    add(new TubeGeometry(new CatmullRomCurve3(pocketArc(p, 0.001).map(q => new Vector3(q.x, TOP + 0.005, q.y))), 40, 0.0055, 8), brass).castShadow = true;
    add(new CylinderGeometry(p.r + HOLE, p.r * 0.8, 0.16, 36, 1, true), dark, p.x, -0.08, p.y);
    add(new CircleGeometry(p.r, 30).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: '#020202' }), p.x, -0.155, p.y);
  }
  const pearl = std({ color: '#f3ede2', roughness: 0.3 }), dot = new CircleGeometry(0.0065, 20).rotateX(-Math.PI / 2);
  for (const z of [-1, 1]) for (const k of [-3, -2, -1, 1, 2, 3]) add(dot, pearl, k * A / 4, TOP + 0.0056, z * (B + CUSHION + RAIL * 0.52));
  for (const x of [-1, 1]) for (const k of [-1, 0, 1]) add(dot, pearl, x * (A + CUSHION + RAIL * 0.52), TOP + 0.0056, k * B / 2);
  const taper = (w, h, d, kx, kz) => { const g = new BoxGeometry(w, h, d), p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { p.setX(i, p.getX(i) * kx); p.setZ(i, p.getZ(i) * kz); } g.computeVertexNormals(); return g; };
  const apron = add(taper(OUT_X * 2 - 0.02, 0.24, OUT_Y * 2 - 0.02, 0.93, 0.87), steel, 0, -0.165, 0); apron.castShadow = true;
  // Pocket cups run through the apron, so hide its lid.
  apron.material = [steel, steel, new MeshBasicMaterial({ visible: false }), steel, steel, steel];
  for (const x of [-0.92, 0.92]) { add(taper(0.42, 0.5, 0.95, 0.72, 0.8), steel, x, -0.53, 0).castShadow = true; add(new BoxGeometry(0.4, 0.03, 0.86), lacquer, x, FLOOR + 0.015, 0); }

  /* ---------- the hall ---------- */
  const planks = canvasTexture(1024, 1024, (g, w, h) => {
    for (let r = 0; r < 12; r++) for (let c = 0; c < 4; c++) {
      const x = (c - (r % 2) * 0.5) * w / 3, y = r * h / 12, k = 34 + Math.random() * 18; g.fillStyle = `rgb(${k * 1.35},${k * 0.9},${k * 0.72})`; g.fillRect(x, y, w / 3 - 2, h / 12 - 2);
      for (let i = 0; i < 10; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.14})`; g.fillRect(x, y + Math.random() * h / 12, w / 3 - 2, 1 + Math.random() * 2); }
    }
  }, 4, 4);
  add(new PlaneGeometry(14, 14).rotateX(-Math.PI / 2), std({ map: planks, roughness: 0.55, envMapIntensity: 0.35 }), 0, FLOOR, 0).receiveShadow = true;
  add(new ShapeGeometry(roundRect(2.1, 1.45, 0.05)).rotateX(-Math.PI / 2), std({ color: '#2a2427', roughness: 1 }), 0, FLOOR + 0.004, 0).receiveShadow = true;
  // Wall washers keep the room readable without lighting the table.
  for (const [x, z] of [[0, -3], [0, 3], [-3, 0], [3, 0]]) { const l = new SpotLight('#ffc9d8', 16, 6, 1.15, 1, 1.5); l.position.set(x, 1.9, z); l.target.position.set(x * 1.6, -0.6, z * 1.6); scene.add(l, l.target); }
  const wall = std({ color: '#2b2628', roughness: 0.85 }), panel = std({ color: '#221d1f', roughness: 0.7 }), sofa = std({ color: '#2d282b', roughness: 0.75 });
  for (let i = 0; i < 4; i++) {
    const side = new Group(); side.rotation.y = i * Math.PI / 2; scene.add(side);
    add(new PlaneGeometry(10, 4), wall, 0, 1.2, -4.6, side);
    for (let k = -4; k <= 4; k++) add(new BoxGeometry(0.9, 1.1, 0.04), panel, k * 1.05, -0.2, -4.57, side);
    const strip = add(new BoxGeometry(5.5, 0.018, 0.02), new MeshBasicMaterial({ color: '#8f6476' }), 0, 0.55, -4.5, side); strip.visible = i % 2 === 0;
    if (i % 2) continue;
    const s = new Group(); s.position.set(i ? 1 : -1.2, FLOOR, -3.7); side.add(s);
    add(new BoxGeometry(2.3, 0.32, 0.85), sofa, 0, 0.24, 0, s); add(new BoxGeometry(2.3, 0.5, 0.24), sofa, 0, 0.55, -0.34, s);
    for (const x of [-1.2, 1.2]) add(new BoxGeometry(0.2, 0.56, 0.9), sofa, x, 0.3, 0, s);
    for (const x of [-0.56, 0.56]) { add(new BoxGeometry(1.08, 0.13, 0.66), sofa, x, 0.45, 0.07, s); add(new BoxGeometry(1.06, 0.34, 0.14), sofa, x, 0.66, -0.2, s).rotation.x = -0.15; }
  }

  /* ---------- balls ---------- */
  const ballGeo = new SphereGeometry(R, 48, 32), blob = new MeshBasicMaterial({
    transparent: true, depthWrite: false, map: canvasTexture(64, 64, g => { const q = g.createRadialGradient(32, 32, 2, 32, 32, 32); q.addColorStop(0, 'rgba(0,0,0,.75)'); q.addColorStop(0.45, 'rgba(0,0,0,.38)'); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); })
  });
  const blobGeo = new PlaneGeometry(R * 3, R * 3).rotateX(-Math.PI / 2);
  const balls = Array.from({ length: 16 }, (_, n) => {
    const t = new CanvasTexture(ballCanvas(n)); t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
    const m = add(ballGeo, std({ map: t, roughness: 0.09, metalness: 0, envMapIntensity: 1.1 })); m.castShadow = m.receiveShadow = true;
    return { m, shade: add(blobGeo, blob, 0, 0.0012, 0) };
  });

  /* ---------- cue: tip at the origin, butt towards -x ---------- */
  const cue = new Group(); cue.rotation.order = 'YZX'; scene.add(cue);
  const L = 1.42, rad = d => 0.0058 + 0.0086 * d / L;
  const stick = (a, b, o) => { const m = new Mesh(new LatheGeometry([new Vector2(0, a), new Vector2(rad(a), a), new Vector2(rad(b), b), new Vector2(0, b)], 20).rotateZ(Math.PI / 2), std({ side: DoubleSide, ...o })); m.castShadow = true; cue.add(m); };
  const maple = { color: '#e2bd84', roughness: 0.32 }, wood = { color: '#6d2c18', roughness: 0.22 }, gold = { color: '#c9a25c', roughness: 0.25, metalness: 0.9 }, ebony = { color: '#120e0d', roughness: 0.25 };
  stick(0, 0.011, { color: '#2f6fb8', roughness: 0.95 }); stick(0.011, 0.034, { color: '#f8f4ea', roughness: 0.3 }); stick(0.034, 0.72, maple);
  stick(0.72, 0.732, gold); stick(0.732, 0.765, ebony); stick(0.765, 0.777, gold); stick(0.777, 1.0, wood); stick(1.0, 1.012, gold); stick(1.012, 1.24, ebony); stick(1.24, 1.252, gold); stick(1.252, L - 0.03, wood); stick(L - 0.03, L, ebony);

  /* ---------- aiming aids ---------- */
  const aidMat = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false }), softMat = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.4, depthWrite: false });
  const strip = new PlaneGeometry(1, 0.0045).rotateX(-Math.PI / 2).translate(0.5, 0, 0);
  const lines = [add(strip, aidMat), add(strip, aidMat), add(strip, softMat)], ghost = add(new RingGeometry(R - 0.0035, R, 40).rotateX(-Math.PI / 2), aidMat);
  const halo = add(new RingGeometry(R * 1.5, R * 1.7, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false }));
  const line = (m, x, y, dx, dy, len) => { m.visible = len > 0.002; m.position.set(x, 0.002, y); m.rotation.y = -Math.atan2(dy, dx); m.scale.x = len; };

  /* ---------- camera rig ---------- */
  // The cue is raised just enough to clear the cushion behind the ball.
  const liftOf = (sim, angle, sy) => {
    const c = Math.cos(angle), s = Math.sin(angle), x = sim.px[0], z = sim.py[0];
    const back = Math.min(c > 0 ? (x + A) / c : c < 0 ? (x - A) / c : 9, s > 0 ? (z + B) / s : s < 0 ? (z - B) / s : 9);
    return Math.min(0.6, Math.max(0.055, Math.atan2(0.042 - sy * R * 0.4, Math.max(0.05, back))));
  };
  const rig = { x: 0, y: 0, z: 0, az: 0, el: 0.4, d: 2.4 }; let first = true, w = 1, h = 1;
  function follow(st, dt) {
    const { sim, cam } = st, tan = Math.tan(camera.fov * Math.PI / 360), tall = w / h < 1, want = {};
    if (cam.mode === 'aim') {
      Object.assign(want, { x: sim.px[0] + Math.cos(cam.az) * 0.22, z: sim.py[0] + Math.sin(cam.az) * 0.22, y: 0.02, az: cam.az, el: Math.max(cam.tilt, liftOf(sim, cam.az, 0) + 0.14), d: cam.zoom });
    } else if (cam.mode === 'top') {
      const [hx, hy] = tall ? [OUT_Y, OUT_X] : [OUT_X, OUT_Y];
      Object.assign(want, { x: 0, y: 0, z: 0, az: tall ? 0 : -Math.PI / 2, el: 1.32, d: Math.max(hx / (tan * w / h), hy / tan) * 1.22 });
    } else {
      const k = 0.42, fit = 0.95 / (tan * Math.min(1.25, w / h));
      Object.assign(want, { x: sim.px[0] * k * (sim.on[0] ? 1 : 0), y: 0, z: sim.py[0] * k * (sim.on[0] ? 1 : 0), az: cam.az, el: 0.62, d: Math.min(3.1, Math.max(1.9, fit)) });
    }
    const da = Math.atan2(Math.sin(want.az - rig.az), Math.cos(want.az - rig.az)); want.az = rig.az + da;
    const slow = cam.mode === 'aim' && Math.abs(want.d - rig.d) < 0.12 && Math.abs(da) < 0.5 ? 16 : 3.6, f = first || cam.snap ? 1 : 1 - Math.exp(-dt * slow);
    let gap = 0; for (const k in rig) { const g = want[k] - rig[k]; gap += Math.abs(g); rig[k] += g * f; } first = false;
    const c = Math.cos(rig.el) * rig.d;
    camera.position.set(rig.x - Math.cos(rig.az) * c, rig.y + Math.max(0.05, Math.sin(rig.el) * rig.d), rig.z - Math.sin(rig.az) * c);
    camera.lookAt(rig.x, rig.y, rig.z);
    return gap > 0.0008;
  }

  const ray = new Raycaster(), ground = new Plane(new Vector3(0, 1, 0), -R * 0.6), out = new Vector3();
  return {
    resize(cw, ch, dpr) {
      w = cw; h = ch; renderer.setPixelRatio(Math.min(2, dpr)); renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.fov = w / h < 1 ? 58 : 42; camera.updateProjectionMatrix();
    },
    setCloth(c) { cloth.color.set(c); clothEdge.color.set(c).multiplyScalar(0.86); },
    toTable(x, y) { ray.setFromCamera(new Vector2(x / w * 2 - 1, 1 - y / h * 2), camera); return ray.ray.intersectPlane(ground, out) ? { x: out.x, y: out.z } : null; },
    draw(st, dt) {
      const { sim, guide: g } = st, q = sim.q;
      const busy = follow(st, dt);
      for (let n = 0; n < 16; n++) {
        const { m, shade } = balls[n], drop = !sim.on[n] && st.drops.find(d => d.n === n && d.t < 0.45);
        m.visible = !!(sim.on[n] || drop); shade.visible = !!sim.on[n];
        if (!m.visible) continue;
        if (drop) { const p = POCKETS[drop.pocket], k = Math.min(1, drop.t / 0.16); m.position.set(drop.x + (p.x - drop.x) * k, R - 5 * drop.t * drop.t, drop.y + (p.y - drop.y) * k); }
        else { m.position.set(sim.px[n], R, sim.py[n]); shade.position.x = sim.px[n]; shade.position.z = sim.py[n]; }
        m.quaternion.set(-q[n * 4], -q[n * 4 + 2], -q[n * 4 + 1], q[n * 4 + 3]);
      }
      cue.visible = !!st.cue;
      if (st.cue) {
        const { angle, pull, sx, sy } = st.cue, c = Math.cos(angle), s = Math.sin(angle), x = sim.px[0], z = sim.py[0];
        const lift = liftOf(sim, angle, sy), gap = R + 0.007 + pull * 0.26, side = sx * R * 0.45;
        cue.position.set(x - c * gap * Math.cos(lift) - s * side, R + sy * R * 0.4 + gap * Math.sin(lift), z - s * gap * Math.cos(lift) + c * side);
        cue.rotation.set(0, -angle, -lift);
      }
      for (const l of lines) l.visible = false;
      ghost.visible = !!g;
      if (g) {
        aidMat.color.set(g.ok ? '#ffffff' : '#ff4d5e');
        const c = Math.cos(g.angle), s = Math.sin(g.angle), x = sim.px[0], y = sim.py[0];
        line(lines[0], x + c * R, y + s * R, c, s, Math.hypot(g.x - x, g.y - y) - 2 * R);
        ghost.position.set(g.x, 0.002, g.y);
        if (g.hit > 0) { line(lines[1], g.x + g.ox * 2 * R, g.y + g.oy * 2 * R, g.ox, g.oy, 0.06 + 0.24 * g.full); line(lines[2], g.x + g.cx * R, g.y + g.cy * R, g.cx, g.cy, 0.16 * Math.hypot(g.cx, g.cy)); }
      }
      halo.visible = !!st.place;
      if (st.place) { halo.position.set(sim.px[0], 0.003, sim.py[0]); halo.material.color.set(st.place.ok ? '#ffffff' : '#ff4d5e'); }
      renderer.render(scene, camera);
      return busy;
    }
  };
}
