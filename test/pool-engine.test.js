'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../pool-engine.js');
const { Sim, A, B, R, D } = P;
const rngOf = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const energy = s => { let e = 0; for (let i = 0; i < 16; i++) if (s.on[i]) e += s.vx[i] ** 2 + s.vy[i] ** 2 + 0.4 * R * R * (s.wx[i] ** 2 + s.wy[i] ** 2 + s.wz[i] ** 2); return e; };
const game = o => ({ turn: 0, open: false, groups: ['solid', 'stripe'], breaking: false, practice: false, ...o });
const shot = (first, potted, rail = true) => ({ first, rail, potted: potted.map(n => ({ n })) });
const all = () => new Uint8Array(16).fill(1);
const only = (...n) => { const a = new Uint8Array(16); n.forEach(i => { a[i] = 1; }); return a; };

test('rack: 16 balls, no overlap, 8 in the middle, mixed back corners', () => {
  for (let k = 0; k < 50; k++) {
    const s = new Sim(); s.rack(rngOf(k));
    assert.equal(s.on.reduce((a, b) => a + b), 16);
    for (let i = 0; i < 16; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(s.px[i] - s.px[j], s.py[i] - s.py[j]) > D);
    const back = [...Array(15).keys()].map(i => i + 1).sort((a, b) => s.px[b] - s.px[a]).slice(0, 5).sort((a, b) => s.py[a] - s.py[b]);
    assert.notEqual(P.groupOf(back[0]), P.groupOf(back[4]));
    assert.ok(Math.abs(s.py[8]) < 0.001);
  }
});
test('breaks: energy never grows, balls stay on the table, everything stops', () => {
  for (let k = 0; k < 60; k++) {
    const s = new Sim(), r = rngOf(k); s.rack(r); s.strike((r() - 0.5) * 0.1, 5 + r() * 3.2, r() * 2 - 1, r() * 2 - 1);
    let e = energy(s);
    while (s.moving) { s.step(); const n = energy(s); assert.ok(n <= e * 1.002 + 1e-9, `energy ${e} -> ${n}`); e = n; assert.ok(s.time < 40); }
    for (let i = 0; i < 16; i++) if (s.on[i]) assert.ok(Math.abs(s.px[i]) < A + 0.08 && Math.abs(s.py[i]) < B + 0.08);
  }
});
test('the simulation is deterministic', () => {
  const run = () => { const s = new Sim(); s.rack(rngOf(7)); s.strike(0.01, 8); s.run(40); return [...s.px, ...s.py].join(); };
  assert.equal(run(), run());
});
test('straight pot drops in the corner; the guide agrees with the physics', () => {
  const s = new Sim(), p = P.POCKETS.find(q => q.sx > 0 && q.sy > 0), c = Math.SQRT1_2;
  s.place(1, p.ax - 0.4 * c, p.ay - 0.4 * c); s.place(0, p.ax - 0.8 * c, p.ay - 0.8 * c);
  const g = s.guide(Math.PI / 4); assert.equal(g.hit, 1); assert.ok(g.full > 0.999);
  s.strike(Math.PI / 4, 2, 0, -0.6); s.run(); assert.deepEqual(s.potted.map(b => b.n), [1]); assert.equal(s.first, 1);
});
test('cut shots leave along the line of centres at any speed', () => {
  for (const v of [1, 3, 8]) {
    const s = new Sim(); s.place(0, -0.6, 0); s.place(5, 0, 0.03);
    const g = s.guide(0); s.strike(0, v);
    while (!s.mv[5]) s.step();
    const got = Math.atan2(s.vy[5], s.vx[5]), want = Math.atan2(g.oy, g.ox);
    assert.ok(Math.abs(got - want) < 0.012, `${v} m/s: ${got} vs ${want}`);
  }
});
test('follow rolls through, draw comes back', () => {
  const end = sy => { const s = new Sim(); s.place(0, -0.4, 0); s.place(3, 0, 0); s.strike(0, 2.2, 0, sy); while (s.moving && s.first < 0) s.step(); for (let k = 0; k < 500 && s.moving; k++) s.step(); return s.px[0]; };
  assert.ok(end(1) > 0.1, 'follow ' + end(1)); assert.ok(end(-1) < -0.2, 'draw ' + end(-1));
});
test('english changes the rebound, mirrored left and right', () => {
  const out = sx => { const s = new Sim(); s.place(0, 0.3, 0); s.strike(Math.PI / 2, 2, sx); while (s.vy[0] >= 0) s.step(); return s.vx[0]; };
  assert.ok(Math.abs(out(0)) < 1e-6); assert.ok(Math.abs(out(1)) > 0.1); assert.ok(Math.abs(out(1) + out(-1)) < 1e-6);
  assert.ok(out(1) < 0, 'right english off the rail ahead goes to the shooter\'s right');
});
test('rules', () => {
  const j = (g, before, s) => P.judge(game(g), before, s);
  assert.equal(j({ open: true, groups: [null, null] }, all(), shot(9, [9])).groups[0], 'stripe');
  assert.equal(j({ open: true, groups: [null, null] }, all(), shot(9, [9])).next, 0);
  assert.equal(j({ open: true, groups: [null, null] }, all(), shot(8, [])).foul, 'wrong');
  assert.equal(j({}, all(), shot(9, [])).foul, 'wrong');
  assert.equal(j({}, all(), shot(1, [0])).foul, 'scratch');
  assert.equal(j({}, all(), shot(-1, [])).foul, 'miss');
  assert.equal(j({}, all(), shot(1, [], false)).foul, 'norail');
  assert.equal(j({}, all(), shot(1, [], true)).next, 1);
  assert.equal(j({}, all(), shot(1, [9])).next, 1);
  assert.equal(j({}, all(), shot(1, [2])).next, 0);
  assert.equal(j({}, all(), shot(1, [8])).winner, 1);
  assert.equal(j({}, only(0, 8, 9), shot(8, [8])).winner, 0);
  assert.equal(j({}, only(0, 8, 9), shot(8, [8, 0])).winner, 1);
  assert.equal(j({ turn: 1 }, only(0, 8, 1), shot(8, [8])).winner, 1);
  const br = j({ breaking: true, open: true, groups: [null, null] }, all(), shot(1, [8, 3]));
  assert.ok(br.respot8 && br.winner === null && br.open && br.next === 0);
  assert.equal(j({ practice: true }, all(), shot(8, [8])).foul, null);
});
test('bots finish whole games, and better bots win more', () => {
  const easy = { aim: 1.5, power: 0.15, depth: 3, vision: 0 }, hard = { aim: 0.12, power: 0.03, depth: 6, vision: 1 };
  const wins = [0, 0]; let shots = 0, slow = 0;
  for (let k = 0; k < 14; k++) {
    const rng = rngOf(100 + k), s = new Sim(); s.rack(rng);
    let g = game({ turn: k % 2, open: true, groups: [null, null], breaking: true }), w = null;
    for (let n = 0; n < 300 && w === null; n++) {
      const t = process.hrtime.bigint(), it = P.plan(s, g, g.turn ? hard : easy, rng); let r; do r = it.next(); while (!r.done);
      slow = Math.max(slow, Number(process.hrtime.bigint() - t) / 1e6);
      const before = s.on.slice(); s.strike(r.value.angle, r.value.speed, r.value.sx, r.value.sy); s.run(60); shots++;
      const v = P.judge(g, before, s); w = v.winner;
      if (v.respot8) s.spot(8);
      g = { ...g, turn: v.next, open: v.open, groups: v.groups, breaking: false };
      if (v.foul && w === null) { s.on[0] = 0; const c = P.placeCue(s, g, rng); s.place(0, c.x, c.y); }
    }
    assert.notEqual(w, null, 'game ' + k + ' never ended'); wins[w]++;
  }
  console.log({ easy: wins[0], hard: wins[1], shotsPerGame: Math.round(shots / 14), slowestPlanMs: Math.round(slow) });
  assert.ok(wins[1] > wins[0]);
});
