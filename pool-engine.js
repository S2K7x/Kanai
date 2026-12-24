/* Kanai Billiards — engine: physics, 8-ball rules and opponents. No DOM.
   Units are metres and seconds on a regulation 9-foot table, origin at the centre.
   The same fixed-step simulation drives the live shot and the bots' planning,
   so what a bot foresees is what the table does. */
(root => {
  'use strict';
  const A = 1.27, B = 0.635, R = 0.028575, D = 2 * R;      // half length, half width, ball radius
  const DT = 1 / 500, G = 9.81;
  const MU_SLIDE = 0.2, MU_ROLL = 0.0155, MU_SPIN = 0.044, MU_RAIL = 0.17;
  const E_BALL = 0.955, E_RAIL = 0.78, E_JAW = 0.5;
  const MAX_SPEED = 8.2;                                    // cue ball speed at 100 % power
  const HEAD_X = -A / 2, FOOT_X = A / 2;

  /* ---------- table geometry ---------- */
  const CORNER_GAP = 0.087, SIDE_GAP = 0.069, CUSHION = 0.05;
  const CORNER_OFF = 0.024, CORNER_R = 0.063, SIDE_OFF = 0.043, SIDE_R = 0.056;
  const POCKETS = [];
  for (const sx of [-1, 0, 1]) for (const sy of [-1, 1]) {
    POCKETS.push(sx ? { x: sx * (A + CORNER_OFF), y: sy * (B + CORNER_OFF), r: CORNER_R, side: false, sx, sy, ax: sx * (A - 0.012), ay: sy * (B - 0.012) }
      : { x: 0, y: sy * (B + SIDE_OFF), r: SIDE_R, side: true, sx, sy, ax: 0, ay: sy * (B + 0.008) });
  }
  // Six cushions seen from above: [back, nose, nose, back].
  const rad = d => d * Math.PI / 180;
  const CUSHIONS = [];
  const cut = (deg, depth) => depth / Math.tan(rad(deg));
  const cCorner = cut(38, CUSHION), cSide = cut(76, CUSHION);
  for (const sy of [-1, 1]) for (const sx of [-1, 1]) {     // long rails, split by the side pockets
    CUSHIONS.push([[sx * (A - CORNER_GAP + cCorner), sy * (B + CUSHION)], [sx * (A - CORNER_GAP), sy * B], [sx * SIDE_GAP, sy * B], [sx * (SIDE_GAP - cSide), sy * (B + CUSHION)]]);
  }
  for (const sx of [-1, 1]) CUSHIONS.push([[sx * (A + CUSHION), B - CORNER_GAP + cCorner], [sx * A, B - CORNER_GAP], [sx * A, -B + CORNER_GAP], [sx * (A + CUSHION), -B + CORNER_GAP - cCorner]]);
  const SEGS = [];
  for (const c of CUSHIONS) for (let k = 0; k < 3; k++) {
    const [x1, y1] = c[k], [x2, y2] = c[k + 1], dx = x2 - x1, dy = y2 - y1;
    SEGS.push({ x1, y1, dx, dy, l2: dx * dx + dy * dy, e: k === 1 ? E_RAIL : E_JAW, nose: k === 1 });
  }

  /* ======================================================================
     Simulation
     ====================================================================== */
  class Sim {
    constructor() {
      for (const k of ['px', 'py', 'vx', 'vy', 'wx', 'wy', 'wz']) this[k] = new Float64Array(16);
      this.on = new Uint8Array(16);
      this.mv = new Uint8Array(16);
      this.q = null;                    // orientation quaternions, only tracked for the live table
      this.log = null;                  // sound events, only tracked for the live table
      this.reset();
    }
    reset() { this.first = -1; this.rail = false; this.potted = []; this.time = 0; }
    copy(o) {
      for (const k of ['px', 'py', 'vx', 'vy', 'wx', 'wy', 'wz', 'on', 'mv']) this[k].set(o[k]);
      this.reset();
      return this;
    }
    place(i, x, y) { this.px[i] = x; this.py[i] = y; this.vx[i] = this.vy[i] = this.wx[i] = this.wy[i] = this.wz[i] = 0; this.on[i] = 1; this.mv[i] = 0; }
    rack(rng = Math.random) {
      const rest = [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15];
      for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
      // 1 on the apex, 8 in the middle, one solid and one stripe in the back corners.
      const order = new Array(15).fill(0); order[0] = 1; order[4] = 8;
      const solid = rest.findIndex(n => n < 8); order[10] = rest.splice(solid, 1)[0];
      const stripe = rest.findIndex(n => n > 8); order[14] = rest.splice(stripe, 1)[0];
      if (rng() < 0.5) [order[10], order[14]] = [order[14], order[10]];
      for (let i = 0; i < 15; i++) if (!order[i]) order[i] = rest.pop();
      let k = 0;
      const gap = D + 0.00025;
      for (let row = 0; row < 5; row++) for (let c = 0; c <= row; c++) {
        this.place(order[k++], FOOT_X + row * gap * 0.8661 + (rng() - 0.5) * 1e-4, (c - row / 2) * gap + (rng() - 0.5) * 1e-4);
      }
      this.place(0, HEAD_X, 0);
      this.reset();
    }
    // sx: left/right english, sy: draw (-) / follow (+), both -1..1
    strike(angle, speed, sx = 0, sy = 0) {
      const c = Math.cos(angle), s = Math.sin(angle), k = 2.5 * speed / R * 0.5;
      this.vx[0] = speed * c; this.vy[0] = speed * s;
      this.wx[0] = -s * k * sy; this.wy[0] = c * k * sy; this.wz[0] = -k * sx * 0.8;
      this.mv[0] = 1;
      this.reset();
    }
    get moving() { for (let i = 0; i < 16; i++) if (this.mv[i] && this.on[i]) return true; return false; }
    step() {
      const { vx, vy, on, mv } = this;
      let m = 0;
      for (let i = 0; i < 16; i++) if (on[i] && mv[i]) m = Math.max(m, vx[i] * vx[i] + vy[i] * vy[i]);
      const n = m > 6 ? 4 : m > 1 ? 2 : 1;
      for (let k = 0; k < n; k++) this.sub(DT / n);
      this.time += DT;
    }
    sub(dt) {
      const { px, py, vx, vy, wx, wy, wz, on, mv } = this;
      const ds = MU_SLIDE * G * dt, dr = MU_ROLL * G * dt, dz = 2.5 * MU_SPIN * G / R * dt, K = 2.5 / R;
      for (let i = 0; i < 16; i++) {
        if (!on[i] || !mv[i]) continue;
        const ux = vx[i] - R * wy[i], uy = vy[i] + R * wx[i], u = Math.hypot(ux, uy);
        if (u > 3.5 * ds) {                                 // sliding: friction bends the path and builds roll
          const ax = -ux / u * ds, ay = -uy / u * ds;
          vx[i] += ax; vy[i] += ay; wx[i] += K * ay; wy[i] -= K * ax;
        } else {                                            // rolling
          vx[i] -= ux * 2 / 7; vy[i] -= uy * 2 / 7;
          const v = Math.hypot(vx[i], vy[i]);
          if (v <= dr + 0.004) { vx[i] = vy[i] = wx[i] = wy[i] = wz[i] = 0; mv[i] = 0; continue; }
          const f = 1 - dr / v; vx[i] *= f; vy[i] *= f;
          wx[i] = -vy[i] / R; wy[i] = vx[i] / R;
        }
        wz[i] = Math.abs(wz[i]) <= dz ? 0 : wz[i] - Math.sign(wz[i]) * dz;
        px[i] += vx[i] * dt; py[i] += vy[i] * dt;
        if (this.q) this.spin(i, dt);
      }
      for (let i = 0; i < 15; i++) {
        if (!on[i]) continue;
        for (let j = i + 1; j < 16; j++) {
          if (!on[j] || !(mv[i] || mv[j])) continue;
          const dx = px[i] - px[j]; if (dx > D || dx < -D) continue;
          const dy = py[i] - py[j]; if (dy > D || dy < -D) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 < D * D) this.hit(i, j, dx, dy, d2, dt);
        }
      }
      for (let i = 0; i < 16; i++) if (on[i] && mv[i] && (Math.abs(px[i]) > A - R || Math.abs(py[i]) > B - R)) this.edge(i);
    }
    hit(i, j, dx, dy, d2, dt) {
      const { px, py, vx, vy, mv } = this;
      const rx = vx[i] - vx[j], ry = vy[i] - vy[j], b = dx * rx + dy * ry;
      if (b >= 0) {                                         // already separating: just undo the overlap
        const d = Math.sqrt(d2) || 1e-9, p = (D - d) / 2 / d;
        px[i] += dx * p; py[i] += dy * p; px[j] -= dx * p; py[j] -= dy * p;
        return;
      }
      // Rewind to the exact moment of contact so cut angles stay true at any speed.
      const r2 = rx * rx + ry * ry;
      const t = Math.min(dt * 1.5, (b + Math.sqrt(Math.max(0, b * b - r2 * (d2 - D * D)))) / r2);
      px[i] -= vx[i] * t; py[i] -= vy[i] * t; px[j] -= vx[j] * t; py[j] -= vy[j] * t;
      let nx = px[i] - px[j], ny = py[i] - py[j]; const nl = Math.hypot(nx, ny) || 1e-9; nx /= nl; ny /= nl;
      const vn = rx * nx + ry * ny;
      if (vn < 0) {
        const J = (1 + E_BALL) / 2 * vn;
        vx[i] -= J * nx; vy[i] -= J * ny; vx[j] += J * nx; vy[j] += J * ny;
        mv[i] = mv[j] = 1;
        if (this.first < 0 && (i === 0 || j === 0)) this.first = i || j;
        if (this.log) this.log.push({ type: 'ball', v: -vn, x: px[i] });
      }
      px[i] += vx[i] * t; py[i] += vy[i] * t; px[j] += vx[j] * t; py[j] += vy[j] * t;
    }
    edge(i) {
      const { px, py, vx, vy, wx, wy, wz, on, mv } = this;
      for (let k = 0; k < 6; k++) {
        const p = POCKETS[k], dx = px[i] - p.x, dy = py[i] - p.y;
        if (dx * dx + dy * dy < p.r * p.r || (k === 5 && (Math.abs(px[i]) > A + 0.09 || Math.abs(py[i]) > B + 0.09))) {
          const v = Math.hypot(vx[i], vy[i]);
          on[i] = 0; mv[i] = 0;
          this.potted.push({ n: i, pocket: k, vx: vx[i], vy: vy[i] });
          if (this.log) this.log.push({ type: 'pocket', v, x: px[i], n: i, pocket: k });
          return;
        }
      }
      for (const s of SEGS) {
        const t = Math.max(0, Math.min(1, ((px[i] - s.x1) * s.dx + (py[i] - s.y1) * s.dy) / s.l2));
        let nx = px[i] - s.x1 - s.dx * t, ny = py[i] - s.y1 - s.dy * t;
        const d2 = nx * nx + ny * ny;
        if (d2 >= R * R || d2 === 0) continue;
        const d = Math.sqrt(d2); nx /= d; ny /= d;
        px[i] += nx * (R - d); py[i] += ny * (R - d);
        const vn = vx[i] * nx + vy[i] * ny;
        if (vn >= 0) continue;
        const tx = -ny, ty = nx, vt = vx[i] * tx + vy[i] * ty;
        const out = -vn * s.e, lim = MU_RAIL * (out - vn);
        const jt = -Math.max(-lim, Math.min(lim, (vt - R * wz[i]) * 2 / 7));
        vx[i] = nx * out + tx * (vt + jt); vy[i] = ny * out + ty * (vt + jt);
        wz[i] -= 2.5 / R * jt;
        // The nose sits above the ball's centre, so it re-rolls the ball off the rail.
        const rn = R * (wy[i] * nx - wx[i] * ny), rt = R * (wy[i] * tx - wx[i] * ty), r2 = 0.7 * out + 0.15 * rn;
        wy[i] = (r2 * nx + rt * tx) / R; wx[i] = -(r2 * ny + rt * ty) / R;
        if (this.first >= 0) this.rail = true;
        if (this.log) this.log.push({ type: 'rail', v: -vn, x: px[i] });
      }
    }
    spin(i, dt) {                                           // q' = dq(w) * q, in table axes (z up)
      const { wx, wy, wz, q } = this, w = Math.hypot(wx[i], wy[i], wz[i]);
      if (w < 1e-6) return;
      const h = w * dt / 2, s = Math.sin(h) / w, a = wx[i] * s, b = wy[i] * s, c = wz[i] * s, d = Math.cos(h), o = i * 4;
      const x = q[o], y = q[o + 1], z = q[o + 2], e = q[o + 3];
      const X = d * x + a * e + b * z - c * y, Y = d * y - a * z + b * e + c * x, Z = d * z + a * y - b * x + c * e, W = d * e - a * x - b * y - c * z;
      const l = Math.hypot(X, Y, Z, W); q[o] = X / l; q[o + 1] = Y / l; q[o + 2] = Z / l; q[o + 3] = W / l;
    }
    run(limit = 25) { while (this.moving && this.time < limit) this.step(); return this; }
    // Can ball i rest at (x, y)?
    free(x, y, i = 0, kitchen = false) {
      if (Math.abs(x) > A - R || Math.abs(y) > B - R || (kitchen && x > HEAD_X)) return false;
      for (let j = 0; j < 16; j++) if (j !== i && this.on[j] && Math.hypot(this.px[j] - x, this.py[j] - y) < D + 0.0005) return false;
      return true;
    }
    spot(i, x = FOOT_X, y = 0) {                            // nearest free place on the long string
      for (let k = 0; k < 400; k++) for (const s of [1, -1]) if (this.free(x + s * k * 0.004, y, i)) return this.place(i, x + s * k * 0.004, y);
      this.place(i, x, y);
    }
    // Straight-line preview: where the cue ball first touches something.
    guide(angle) {
      const x = this.px[0], y = this.py[0], c = Math.cos(angle), s = Math.sin(angle);
      let t = Infinity, hit = -1;
      for (let j = 1; j < 16; j++) {
        if (!this.on[j]) continue;
        const dx = this.px[j] - x, dy = this.py[j] - y, b = dx * c + dy * s, m = dx * dx + dy * dy - b * b;
        if (b <= 0 || m >= D * D) continue;
        const k = b - Math.sqrt(D * D - m);
        if (k < t) { t = Math.max(0, k); hit = j; }
      }
      const wx = c > 0 ? (A - R - x) / c : c < 0 ? (-A + R - x) / c : Infinity, wy = s > 0 ? (B - R - y) / s : s < 0 ? (-B + R - y) / s : Infinity;
      const w = Math.max(0, Math.min(wx, wy));
      if (w < t) return { x: x + c * w, y: y + s * w, hit: -1 };
      const gx = x + c * t, gy = y + s * t, ox = (this.px[hit] - gx) / D, oy = (this.py[hit] - gy) / D, f = c * ox + s * oy;
      return { x: gx, y: gy, hit, ox, oy, full: f, cx: c - f * ox, cy: s - f * oy };
    }
  }

  /* ======================================================================
     8-ball rules. A game is { turn, open, groups: [g, g], breaking, practice }
     with g = 'solid' | 'stripe' | null.
     ====================================================================== */
  const groupOf = n => n === 0 || n === 8 ? null : n < 8 ? 'solid' : 'stripe';
  const remaining = (on, g) => { let c = 0; for (let n = 1; n < 16; n++) if (on[n] && groupOf(n) === g) c++; return c; };
  const legal = (n, game, on) => {                          // may the player to shoot hit ball n first?
    if (game.practice || game.breaking) return n > 0;
    if (game.open) return n !== 8;
    const g = game.groups[game.turn];
    return remaining(on, g) ? groupOf(n) === g : n === 8;
  };
  // before: balls on the table when the shot was played; shot: the finished Sim.
  function judge(game, before, shot) {
    const me = game.turn, you = 1 - me, balls = shot.potted.map(p => p.n);
    const scratch = balls.includes(0), eight = balls.includes(8), others = balls.filter(groupOf);
    const res = { foul: null, next: me, open: game.open, groups: game.groups.slice(), winner: null, respot8: false, potted: others, assigned: null };
    if (scratch) res.foul = 'scratch';
    else if (shot.first < 0) res.foul = 'miss';
    else if (!legal(shot.first, game, before)) res.foul = 'wrong';
    else if (!balls.length && !shot.rail) res.foul = 'norail';
    if (game.practice) { if (res.foul !== 'scratch') res.foul = null; return res; }
    if (eight) {
      if (game.breaking) res.respot8 = true;
      else {
        const cleared = !game.open && !remaining(before, game.groups[me]);
        res.winner = cleared && !res.foul ? me : you;
        return res;
      }
    }
    if (res.foul) { res.next = you; return res; }
    if (game.breaking) { if (!others.length && !eight) res.next = you; return res; }
    if (game.open && others.length) {
      const g = groupOf(others[0]);
      res.open = false; res.groups[me] = g; res.groups[you] = g === 'solid' ? 'stripe' : 'solid'; res.assigned = g;
    }
    if (!others.some(n => groupOf(n) === res.groups[me])) res.next = you;
    return res;
  }

  /* ======================================================================
     Opponents. plan() is a generator so the page can spread the work over frames.
     ====================================================================== */
  const gauss = rng => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
  function clear(sim, x1, y1, x2, y2, skip) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1e-9;
    for (let j = 1; j < 16; j++) {
      if (!sim.on[j] || skip === j) continue;
      const t = Math.max(0, Math.min(1, ((sim.px[j] - x1) * dx + (sim.py[j] - y1) * dy) / l2));
      if (Math.hypot(sim.px[j] - x1 - dx * t, sim.py[j] - y1 - dy * t) < D * 0.99) return false;
    }
    return true;
  }
  // Every direct pot from (cx, cy), easiest first. ease is 0..1.
  function pots(sim, targets, cx, cy) {
    const list = [];
    for (const n of targets) for (const p of POCKETS) {
      const ox = sim.px[n], oy = sim.py[n], dx = p.ax - ox, dy = p.ay - oy, dist = Math.hypot(dx, dy) || 1e-9, ux = dx / dist, uy = dy / dist;
      if (p.side && Math.abs(uy) < 0.5) continue;           // too flat for a side pocket
      const gx = ox - ux * D, gy = oy - uy * D, ax = gx - cx, ay = gy - cy, al = Math.hypot(ax, ay) || 1e-9;
      const cutc = (ax * ux + ay * uy) / al;
      if (cutc < 0.22 || Math.abs(gx) > A - R * 0.9 || Math.abs(gy) > B - R * 0.9) continue;
      if (!clear(sim, ox, oy, p.ax, p.ay, n) || !clear(sim, cx, cy, gx, gy, n)) continue;
      const ease = cutc * cutc / ((1 + dist * 0.9) * (1 + al * 0.5)) * (p.side ? 0.55 + 0.45 * Math.abs(uy) : 1);
      list.push({ n, p, ease, gx, gy, ux, uy, dist, angle: Math.atan2(ay, ax), al });
    }
    return list.sort((a, b) => b.ease - a.ease);
  }
  const targetsOf = (sim, game) => { const t = []; for (let n = 1; n < 16; n++) if (sim.on[n] && legal(n, game, sim.on)) t.push(n); return t; };

  function placeCue(sim, game, rng = Math.random) {
    if (game.breaking) return { x: HEAD_X - 0.05, y: (rng() - 0.5) * 0.3 };
    let best = null;
    for (const n of targetsOf(sim, game)) for (const p of POCKETS) {
      const dx = p.ax - sim.px[n], dy = p.ay - sim.py[n], l = Math.hypot(dx, dy) || 1e-9;
      for (const back of [0.22, 0.34, 0.5]) for (const turn of [0, 0.25, -0.25]) {
        const c = Math.cos(turn), s = Math.sin(turn), ux = (dx * c - dy * s) / l, uy = (dx * s + dy * c) / l;
        const x = sim.px[n] - ux * (D + back), y = sim.py[n] - uy * (D + back);
        if (!sim.free(x, y)) continue;
        const e = (pots(sim, [n], x, y)[0] || { ease: 0 }).ease;
        if (!best || e > best.e) best = { x, y, e };
      }
    }
    if (best && best.e > 0) return best;
    for (let k = 0; k < 500; k++) { const x = (rng() * 2 - 1) * (A - D), y = (rng() * 2 - 1) * (B - D); if (sim.free(x, y)) return { x, y }; }
    return { x: HEAD_X, y: 0 };
  }

  // skill: { aim: angle error in degrees, power: relative error, depth: shots tried, vision: 0..1 position play }
  function* plan(sim, game, skill, rng = Math.random) {
    const cx = sim.px[0], cy = sim.py[0], w = new Sim();
    const wobble = shot => ({ ...shot, angle: shot.angle + gauss(rng) * rad(skill.aim), speed: Math.min(MAX_SPEED, Math.max(0.5, shot.speed * (1 + gauss(rng) * skill.power))) });
    if (game.breaking) return wobble({ angle: Math.atan2(-cy, FOOT_X - cx), speed: MAX_SPEED * 0.97, sx: 0, sy: 0.1 });
    const targets = targetsOf(sim, game);
    let best = null;
    const consider = (shot, bonus) => {
      w.copy(sim); w.strike(shot.angle, shot.speed, shot.sx, shot.sy); w.run();
      const r = judge(game, sim.on, w);
      let v = bonus;
      if (r.winner !== null) v += r.winner === game.turn ? 1000 : -1000;
      else if (r.foul) v -= 60;
      else {
        const after = { ...game, open: r.open, groups: r.groups, turn: r.next };
        const next = pots(w, targetsOf(w, after), w.px[0], w.py[0])[0];
        const e = next ? next.ease : 0;
        v += r.next === game.turn ? 60 + 45 * e * skill.vision : -30 * e * skill.vision;
      }
      if (!best || v > best.v) best = { ...shot, v };
    };
    const list = pots(sim, targets, cx, cy).slice(0, skill.depth);
    for (const c of list) {
      const need = Math.sqrt(2 * MU_ROLL * G * (c.dist + 0.35)) * 1.35 / Math.max(0.35, Math.cos(c.angle - Math.atan2(c.uy, c.ux))) + c.al * 0.35;
      for (const f of [1, 1.5, 2.2]) for (const sy of skill.vision > 0.5 ? [0, 0.6, -0.6] : [0]) {
        consider({ angle: c.angle, speed: Math.min(MAX_SPEED * 0.85, need * f), sx: 0, sy }, c.ease * 25 - f * 1.5 - Math.abs(sy));
        yield;
      }
    }
    // Nothing on: look for any legal contact, ideally one that leaves nothing.
    if (!best || best.v < 20) {
      const off = rng() * 0.05;
      for (let k = 0; k < 144; k++) {
        const angle = off + k * Math.PI / 72, g = sim.guide(angle);
        if (g.hit > 0 && !legal(g.hit, game, sim.on)) continue;
        for (const speed of g.hit > 0 ? [1.4, 2.6] : [2.6, 4.2]) { consider({ angle, speed, sx: 0, sy: 0 }, 0); yield; }
      }
    }
    return wobble(best || { angle: rng() * 6.28, speed: 2, sx: 0, sy: 0 });
  }

  const api = { A, B, R, D, DT, MAX_SPEED, HEAD_X, FOOT_X, CUSHION, POCKETS, CUSHIONS, Sim, judge, legal, groupOf, remaining, pots, placeCue, plan };
  root.KanaiPool = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
