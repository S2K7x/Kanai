/* Kanai Billiards — 8-ball against a bot, a friend on the same device, or alone.
   Owns the turn flow, input and HUD; the engine and the two renderers live in
   pool-engine.js, pool2d.js and pool3d.js. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const P = window.KanaiPool, V = window.KanaiPool2D;
  const { Sim, R, DT, MAX_SPEED } = P;
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const money = n => Math.round(n).toLocaleString('en-US');

  const BOTS = [
    { name: 'Eli Brooks', level: 'Easy', avatar: 'linear-gradient(145deg,#5bd1ff,#3a74e5)', xp: 40, chips: 100, skill: { aim: 1.7, power: 0.16, depth: 2, vision: 0 } },
    { name: 'Mia Chen', level: 'Medium', avatar: 'linear-gradient(145deg,#ff9f6b,#e5533d)', xp: 70, chips: 200, skill: { aim: 0.8, power: 0.09, depth: 4, vision: 0.4 } },
    { name: 'Sofia Reyes', level: 'Hard', avatar: 'linear-gradient(145deg,#b06bff,#7a3de5)', xp: 110, chips: 350, skill: { aim: 0.28, power: 0.05, depth: 6, vision: 1 } }
  ];
  const CLOTHS = [['Rose', '#e9a3c0'], ['Green', '#2f8f66'], ['Blue', '#3a78b8'], ['Burgundy', '#8c2f45'], ['Violet', '#7a5fc0'], ['Graphite', '#5b5e68']];
  const FOULS = { scratch: 'Scratch', miss: 'No ball hit', wrong: 'Wrong ball first', norail: 'No rail after contact', time: 'Time’s up' };
  const SHOT_CLOCK = 60;

  /* ======================================================================
     Landing: poker or billiards
     ====================================================================== */
  const pick = (v, list, d) => list.includes(v) ? v : d;
  let gameKind = pick(store.get('kanai_game', 'poker'), ['poker', 'pool'], 'poker');
  let mode = pick(store.get('kanai_pool_mode', 'bot'), ['bot', 'two', 'practice'], 'bot');
  let foe = clamp(Number(store.get('kanai_pool_opp', 0)) || 0, 0, BOTS.length - 1);
  let view = pick(store.get('kanai_pool_view', '3d'), ['2d', '3d'], '3d');
  let cloth = pick(store.get('kanai_pool_cloth', CLOTHS[0][1]), CLOTHS.map(c => c[1]), CLOTHS[0][1]);
  let showcase = null;

  $('pool-opponents').innerHTML = BOTS.map((b, i) => `<button type="button" class="opp" data-pool-opp="${i}" role="radio" aria-checked="false"><span class="opp-avatar" style="background:${b.avatar}">${b.name[0]}</span><b>${b.name.split(' ')[0]}</b><small>${b.level}</small></button>`).join('');
  const mark = (sel, on) => document.querySelectorAll(sel).forEach(b => { const v = on(b); b.classList.toggle('on', v); b.setAttribute('aria-checked', String(v)); });
  function syncLanding() {
    const pool = gameKind === 'pool';
    window.kanaiGame = gameKind;
    mark('[data-game]', b => b.dataset.game === gameKind);
    mark('[data-pool-mode]', b => b.dataset.poolMode === mode);
    mark('[data-pool-opp]', b => Number(b.dataset.poolOpp) === foe);
    mark('[data-pool-view]', b => b.dataset.poolView === view);
    document.querySelectorAll('[data-for]').forEach(el => { el.hidden = el.dataset.for !== gameKind; });
    $('pool-opp-wrap').hidden = mode !== 'bot';
    window.dispatchEvent(new CustomEvent('kanai:game-changed'));          // poker.js owns the button text for poker
    if (pool && !$('btn-play').disabled) $('btn-play-text').textContent = mode === 'bot' ? `Play ${BOTS[foe].name.split(' ')[0]}` : mode === 'two' ? 'Rack for two' : 'Start practising';
    if (pool) drawShowcase();
  }
  function drawShowcase() {
    const c = $('pool-showcase'), w = c.clientWidth, h = c.clientHeight;
    if (!w) return;
    if (!showcase) {
      const s = new Sim(), rng = (() => { let a = 11; return () => (a = a * 16807 % 2147483647) / 2147483647; })();
      s.rack(rng); s.q = quats(rng); s.strike(0.004, 8, 0, 0.2); s.run();
      if (!s.on[0]) s.place(0, -0.5, 0.2);
      showcase = { sim: s, r: V.create(c) };
    }
    showcase.r.setCloth(cloth); showcase.r.resize(w, h, Math.min(2, devicePixelRatio || 1), { left: 14, right: 14, top: 14, bottom: 14 });
    showcase.r.draw({ sim: showcase.sim, drops: [], cue: null, guide: null, place: null });
  }
  document.querySelectorAll('[data-game]').forEach(b => b.addEventListener('click', () => { gameKind = b.dataset.game; store.set('kanai_game', gameKind); syncLanding(); }));
  document.querySelectorAll('[data-pool-mode]').forEach(b => b.addEventListener('click', () => { mode = b.dataset.poolMode; syncLanding(); }));
  document.querySelectorAll('[data-pool-opp]').forEach(b => b.addEventListener('click', () => { foe = Number(b.dataset.poolOpp); syncLanding(); }));
  document.querySelectorAll('[data-pool-view]').forEach(b => b.addEventListener('click', () => { view = b.dataset.poolView; syncLanding(); }));

  /* ======================================================================
     State
     ====================================================================== */
  const sim = new Sim();
  let players = [], game = null, phase = 'idle';           // place | aim | think | strike | roll | over
  let angle = 0, power = 0, spinX = 0, spinY = 0;
  let before = null, drops = [], acc = 0, rollTime = 0, clock = SHOT_CLOCK, strikeT = 0, wait = 0;
  let thinking = null, chosen = null, thinkT = 0, thinkFrom = 0;
  let r2 = null, r3 = null, r3Loading = null, dirty = true, last = 0, running = false, watchAz = 0, snap = true;
  const cam = { tilt: 0.3, zoom: 1.15 };
  let guideOn = store.get('kanai_pool_guide', true) !== false, soundOn = store.get('kanai_sound', true) !== false;
  let username = 'You', stats = null, endTimer = null;
  const human = () => players[game.turn].human;
  const mine = () => phase === 'aim' && human();

  function quats(rng = Math.random) {                       // numbers roughly facing up
    const q = new Float64Array(64);
    for (let i = 0; i < 16; i++) {
      const a = Math.PI / 4 + (rng() - 0.5) * 0.7, b = (rng() - 0.5) * 1.2, x = Math.sin(a), w = Math.cos(a), z = Math.sin(b / 2), c = Math.cos(b / 2);
      q.set([c * x, z * x, z * w, c * w], i * 4);
    }
    return q;
  }

  /* ---------- sound: short filtered noise bursts and knocks ---------- */
  let ac = null, noise = null;
  function audio() {
    if (!soundOn) return null;
    try {
      if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); noise = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
      if (ac.state === 'suspended') ac.resume();
      return ac;
    } catch (_) { return null; }
  }
  function knock(freq, q, dur, gain, pan = 0, delay = 0) {
    const a = audio(); if (!a || gain < 0.002) return;
    const t = a.currentTime + delay, s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let tail = s.connect(f).connect(g);
    if (a.createStereoPanner) { const p = a.createStereoPanner(); p.pan.value = clamp(pan, -1, 1) * 0.5; tail = tail.connect(p); }
    tail.connect(a.destination); s.start(t, Math.random() * 0.2); s.stop(t + dur + 0.02);
  }
  const chime = (notes, gain = 0.05) => { const a = audio(); if (!a) return; notes.forEach((f, i) => { const t = a.currentTime + i * 0.1, o = a.createOscillator(), g = a.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2); o.connect(g).connect(a.destination); o.start(t); o.stop(t + 0.22); }); };
  function playLog() {
    let clicks = 0;
    for (const e of sim.log) {
      const pan = e.x / P.A;
      if (e.type === 'ball' && clicks++ < 5) knock(2900 + Math.random() * 500, 5, 0.045, Math.min(0.9, e.v * 0.26), pan);
      else if (e.type === 'rail') knock(260, 1.6, 0.11, Math.min(0.55, e.v * 0.12), pan);
      else if (e.type === 'pocket') { knock(420, 1.2, 0.16, 0.45, pan); knock(170, 1.4, 0.32, 0.5, pan, 0.09); drops.push({ n: e.n, pocket: e.pocket, t: 0, x: sim.px[e.n], y: sim.py[e.n] }); renderScore(); }
    }
    sim.log.length = 0;
  }

  /* ======================================================================
     Turn flow
     ====================================================================== */
  function newRack() {
    clearTimeout(endTimer); closePanels();
    sim.log = null; sim.rack(); sim.q = quats(); sim.log = [];
    drops = []; before = null; $('pool-end').hidden = true;
    const starter = mode === 'practice' ? 0 : game && game.starter !== undefined ? 1 - game.starter : 0;
    game = { turn: starter, starter, open: true, groups: [null, null], breaking: true, practice: mode === 'practice' };
    say(mode === 'practice' ? 'Practice — pot anything, in any order.' : `${label(game.turn)} to break.`);
    beginTurn(false);
  }
  const label = i => players[i].isYou ? 'You' : mode === 'bot' ? players[i].name.split(' ')[0] : players[i].name;
  const verb = (i, you, other) => `${label(i)} ${players[i].isYou ? you : other}`;

  function beginTurn(inHand) {
    clock = SHOT_CLOCK; power = 0; setSpin(0, 0); chosen = null; thinking = null; $('spin-panel').hidden = true;
    if (inHand) {
      if (!sim.on[0]) { let x = P.HEAD_X, y = 0; for (let k = 0; !sim.free(x, y) && k < 400; k++) { x = (Math.random() * 2 - 1) * 1.1; y = (Math.random() * 2 - 1) * 0.5; } sim.place(0, x, y); }
      if (!human()) { const c = P.placeCue(sim, game); sim.place(0, c.x, c.y); }
    }
    aimAtBest();
    if (human()) phase = inHand ? 'place' : 'aim';
    else { phase = 'think'; thinkT = 0; thinkFrom = angle; thinking = P.plan(sim, game, players[game.turn].skill); }
    if (human()) watchAz = angle;
    renderHud();
  }
  function aimAtBest() {                                    // a sensible starting direction, not a solution
    if (game.breaking) { angle = Math.atan2(-sim.py[0], P.FOOT_X - sim.px[0]); return; }
    let best = Infinity;
    for (let n = 1; n < 16; n++) {
      if (!sim.on[n] || !P.legal(n, game, sim.on)) continue;
      const a = Math.atan2(sim.py[n] - sim.py[0], sim.px[n] - sim.px[0]), g = sim.guide(a), d = Math.hypot(sim.py[n] - sim.py[0], sim.px[n] - sim.px[0]) + (g.hit === n ? 0 : 5);
      if (d < best) { best = d; angle = a; }
    }
  }
  function strike(speed) {
    before = sim.on.slice(); drops = [];
    chosen = { speed, pull: Math.max(0.12, power) };
    phase = 'strike'; strikeT = 0; if (human()) watchAz = angle; $('spin-panel').hidden = true; renderHud();
  }
  function shoot() {                                        // human shot from the power slider
    if (!mine() || power < 0.03) { setPower(0); return; }
    strike(0.35 + (MAX_SPEED - 0.35) * Math.pow(power, 1.6));
  }
  function release() {
    sim.strike(angle, chosen.speed, spinX, spinY);
    knock(900, 1.5, 0.05, 0.25 + chosen.speed * 0.07); if (navigator.vibrate && human()) { try { navigator.vibrate(12); } catch (_) {} }
    acc = rollTime = 0; phase = 'roll'; power = 0; paintPower(); renderHud();
  }
  function settle() {
    const res = P.judge(game, before, sim), me = game.turn;
    if (res.respot8) sim.spot(8);
    if (res.winner !== null) return finish(res.winner, sim.potted.some(p => p.n === 0) || res.foul ? 'fouled on the 8' : res.winner === me ? 'potted the 8' : 'sank the 8 too early');
    let text = '', tone = '';
    if (res.foul) { text = `${FOULS[res.foul]}.${game.practice ? '' : ` ${verb(res.next, 'have', 'has')} ball in hand.`}`; tone = 'bad'; }
    else if (res.assigned) { text = `${verb(me, 'are', 'is')} on ${res.assigned === 'solid' ? 'solids (1–7)' : 'stripes (9–15)'}.`; tone = 'good'; }
    else if (res.next !== me) text = `${players[res.next].isYou ? 'Your' : `${label(res.next)}’s`} turn.`;
    else if (res.potted.length && !game.practice) { text = players[me].isYou ? (res.potted.length > 1 ? 'Double! Keep shooting.' : 'Nice shot — go again.') : `${label(me)} shoots again.`; tone = players[me].isYou ? 'good' : ''; }
    const cleared = g => g && !P.remaining(sim.on, g);
    game = { ...game, turn: res.next, open: res.open, groups: res.groups, breaking: game.breaking && sim.first < 0 };
    if (!res.foul && cleared(game.groups[game.turn]) && !game.open) text = `${players[game.turn].isYou ? 'You’re' : `${label(game.turn)} is`} on the 8 ball.`;
    if (game.practice && !sim.on.some((v, n) => n && v)) { say('Table cleared!', 'good'); chime([523, 659, 784, 1047]); return newRack(); }
    if (text) say(text, tone);
    if (tone === 'bad') chime([220, 165], 0.04);
    beginTurn(!!res.foul);
  }
  function timeUp() {
    game = { ...game, turn: 1 - game.turn };
    say(`Time’s up. ${verb(game.turn, 'have', 'has')} ball in hand.`, 'bad'); beginTurn(true);
  }

  /* ---------- result & rewards (shared XP and chip bank with poker) ---------- */
  const xpFor = l => 50 * l * (l - 1), levelOf = xp => { let l = 1; while (xp >= xpFor(l + 1)) l++; return l; };
  function reward(xp, chips) {
    const id = username.toLowerCase(), pk = 'kanai_progress_' + id, bk = 'kanai_' + id, p = store.get(pk, {}), b = store.get(bk, {});
    const a = levelOf(p.xp || 0); p.xp = (p.xp || 0) + xp; const z = levelOf(p.xp);
    for (let l = a + 1; l <= z; l++) chips += 150 * l;
    b.heroStack = (typeof b.heroStack === 'number' ? b.heroStack : 1000) + chips;
    store.set(pk, p); store.set(bk, b); store.set('kanai_last_player', username);
    return { chips, level: z > a ? z : 0 };
  }
  function finish(winner, how) {
    phase = 'over'; renderHud();
    const w = players[winner], bot = mode === 'bot' ? BOTS[foe] : null, won = !!w.isYou, loserBlunder = how !== 'potted the 8';
    $('pe-title').textContent = bot ? (won ? 'You win!' : `${w.name.split(' ')[0]} wins`) : `${w.name} wins!`;
    $('pe-sub').textContent = `${loserBlunder ? label(1 - winner) : label(winner)} ${how}.`;
    $('pe-rewards').hidden = !bot;
    if (bot) {
      const xp = won ? bot.xp : 15, got = reward(xp, won ? bot.chips : 0);
      stats.played++; if (won) { stats.won++; stats.streak++; stats.best = Math.max(stats.best, stats.streak); } else stats.streak = 0;
      store.set('kanai_pool_' + username.toLowerCase(), stats);
      $('pe-rewards').innerHTML = `<span>+${xp} XP</span>${got.chips ? `<span>+${money(got.chips)} chips</span>` : ''}${got.level ? `<span>Level ${got.level}!</span>` : ''}<span>${stats.won} / ${stats.played} won</span>`;
    }
    say('');
    endTimer = setTimeout(() => { $('pool-end').hidden = false; $('btn-pool-again').focus({ preventScroll: true }); chime(won || !bot ? [523, 659, 784, 1047] : [330, 262, 196]); }, REDUCED ? 0 : 900);
  }

  /* ======================================================================
     HUD
     ====================================================================== */
  const icons = [];
  const icon = n => icons[n] || (icons[n] = V.ballIcon(n));
  function buildPlayers() {
    const me = { name: username, isYou: true, human: true, avatar: 'linear-gradient(145deg,#8a5bff,#5b38b0)' };
    players = mode === 'practice' ? [me] : mode === 'two' ? [{ ...me, isYou: false, name: username }, { name: 'Player 2', human: true, avatar: 'linear-gradient(145deg,#5bffb0,#2ea97a)' }] : [me, { ...BOTS[foe], human: false }];
    $('pool-screen-inner').classList.toggle('solo', players.length === 1);
    players.forEach((p, i) => { $('pp-name-' + i).textContent = p.name; const a = $('pp-av-' + i); a.textContent = p.name[0].toUpperCase(); a.style.background = p.avatar; });
  }
  function renderScore() {
    players.forEach((p, i) => {
      const g = game.groups[i], host = $('pp-balls-' + i);
      let list = game.practice ? [...Array(15).keys()].map(k => k + 1) : g ? [...Array(7).keys()].map(k => k + (g === 'solid' ? 1 : 9)) : [];
      const left = g ? P.remaining(sim.on, g) : 7;
      if (g && !left) list = [...list, 8];
      const html = list.length ? list.map(n => sim.on[n] ? `<i class="todo"><img src="${icon(n)}" alt=""></i>` : '<i></i>').join('') : '<i></i>'.repeat(7);
      if (host._h !== html) { host._h = html; host.innerHTML = html; }
      host.setAttribute('aria-label', game.practice ? `${list.filter(n => sim.on[n]).length} balls left` : g ? `${g === 'solid' ? 'Solids' : 'Stripes'}, ${left} left` : 'Group not decided');
    });
  }
  function renderHud() {
    renderScore();
    players.forEach((p, i) => $('pp-' + i).classList.toggle('active', phase !== 'over' && i === game.turn));
    const my = mine();
    $('pool-screen-inner').dataset.phase = phase;
    $('pool-power').setAttribute('aria-disabled', String(!my)); $('pool-dial').setAttribute('aria-disabled', String(!my));
    $('btn-spin').disabled = !my;
    $('btn-place').hidden = phase !== 'place';
    $('pool-hint').textContent = phase === 'place' ? 'Drag the cue ball anywhere, then confirm' : my ? (view === '3d' ? 'Drag to aim · slide the power bar and release' : 'Tap or drag to aim · slide the power bar and release') : '';
    dirty = true;
  }
  let sayTimer = null;
  function say(text, tone = '') {
    const el = $('pool-msg'); clearTimeout(sayTimer);
    el.textContent = text; el.className = 'pl-msg ' + tone; el.hidden = !text;
    if (text) sayTimer = setTimeout(() => { el.hidden = true; }, 3600);
  }
  function closePanels() { $('spin-panel').hidden = true; $('pool-settings').hidden = true; }
  function setSpin(x, y) {
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    spinX = x; spinY = y; dirty = true;
    for (const id of ['spin-dot', 'spin-dot-big']) { $(id).style.left = 50 + x * 34 + '%'; $(id).style.top = 50 - y * 34 + '%'; }
  }
  function paintPower() { const el = $('pool-power'); el.style.setProperty('--p', power.toFixed(3)); el.setAttribute('aria-valuenow', String(Math.round(power * 100))); $('power-val').textContent = power >= 0.03 ? Math.round(power * 100) : ''; }
  function setPower(p) { power = clamp(p, 0, 1); paintPower(); dirty = true; }
  function turn(d) { angle += d; dirty = true; $('pool-dial').style.setProperty('--x', (angle * 420 % 12).toFixed(2) + 'px'); }

  /* ======================================================================
     Views
     ====================================================================== */
  function pads(w, h) {
    const portrait = h > w, small = Math.min(w, h) < 520;
    return portrait ? { left: 14, right: small ? 74 : 96, top: small ? 96 : 110, bottom: small ? 120 : 130 } : { left: small ? 78 : 96, right: small ? 88 : 110, top: small ? 66 : 100, bottom: small ? 66 : 100 };
  }
  function resize() {
    const w = innerWidth, h = innerHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (view === '2d' || !r3) { r2 = r2 || V.create($('pool-2d')); r2.setCloth(cloth); r2.resize(w, h, dpr, pads(w, h)); }
    if (r3) { r3.resize(w, h, dpr); r3.setCloth(cloth); }
    dirty = true;
  }
  function load3d() {
    // Resolved against this script, so it works from dist/ and from the project root.
    return r3Loading || (r3Loading = import('./pool3d.js').then(m => { r3 = m.createPool3D($('pool-3d')); }).catch(e => { r3Loading = null; throw e; }));
  }
  function setView(v, quiet) {
    view = v; store.set('kanai_pool_view', v);
    const show = () => {
      const three = view === '3d' && !!r3;
      $('pool-3d').hidden = !three; $('pool-2d').hidden = three;
      $('view-label').textContent = view === '3d' ? 'TO 2D' : 'TO 3D';
      $('btn-view').setAttribute('aria-label', view === '3d' ? 'Switch to 2D view' : 'Switch to 3D view');
      snap = true; resize(); if (game) renderHud();
    };
    show();
    if (v === '3d' && !r3) {
      $('pool-loading').hidden = false;
      load3d().then(() => { if (view === '3d') show(); }).catch(() => { view = '2d'; show(); if (!quiet) say('3D isn’t available on this device — playing in 2D.', 'bad'); }).finally(() => { $('pool-loading').hidden = true; });
    }
  }
  const active = () => view === '3d' && r3 ? r3 : r2;

  /* ======================================================================
     Main loop
     ====================================================================== */
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now;
    if (phase === 'roll') {
      rollTime += dt; acc += dt * (rollTime > 5 ? 1.8 : 1);    // long tails play a little faster
      let steps = 0; while (acc >= DT && steps++ < 120) { sim.step(); acc -= DT; if (!sim.moving) break; }
      if (steps >= 120) acc = 0;
      playLog(); dirty = true;
      if (!sim.moving) { phase = 'settle'; wait = 0.35; }
    } else if (phase === 'settle') { dirty = true; if ((wait -= dt) <= 0) settle(); }
    else if (phase === 'strike') { dirty = true; if ((strikeT += dt) > 0.075) release(); }
    else if (phase === 'think') think(dt);
    else if ((phase === 'aim' || phase === 'place') && !game.practice) {
      clock -= dt; const k = clamp(clock / SHOT_CLOCK, 0, 1); $('pp-' + game.turn).style.setProperty('--clock', k.toFixed(4)); $('pp-' + game.turn).classList.toggle('late', clock < 10);
      if (clock <= 0) timeUp();
    }
    if (charge) { charge += dt; setPower(0.5 - 0.5 * Math.cos((charge - 1e-6) * 2.4)); }
    for (const d of drops) if (d.t < 1) { d.t += dt; dirty = true; }
    if (dirty) { dirty = false; if (paint(dt)) dirty = true; }
  }
  function think(dt) {
    thinkT += dt; dirty = true;
    if (!chosen) {
      const t0 = performance.now();
      while (performance.now() - t0 < 8) { const r = thinking.next(); if (r.done) { chosen = r.value; thinkT = 0; thinkFrom = angle; break; } }
      return;
    }
    const k = clamp((thinkT - 0.25) / 0.8, 0, 1), e = k * k * (3 - 2 * k), d = Math.atan2(Math.sin(chosen.angle - thinkFrom), Math.cos(chosen.angle - thinkFrom));
    angle = thinkFrom + d * e;
    power = clamp((thinkT - 1.05) / 0.5, 0, 1) * Math.pow(chosen.speed / MAX_SPEED, 0.62);
    if (thinkT > 1.7) { setSpin(chosen.sx, chosen.sy); strike(chosen.speed); }
  }
  function paint(dt) {
    const r = active(); if (!r) return true;
    const aiming = phase === 'aim' || phase === 'think' || phase === 'strike', my = mine();
    const g = my && guideOn ? sim.guide(angle) : null;
    if (g) { g.angle = angle; g.ok = g.hit < 0 || P.legal(g.hit, game, sim.on); }
    const pull = phase === 'strike' ? chosen.pull * (1 - strikeT / 0.075) : power;
    const st = {
      sim, drops, guide: g, place: phase === 'place' ? { ok: placeOk } : null,
      cue: aiming ? { angle, pull, sx: spinX, sy: spinY } : null,
      cam: { mode: phase === 'place' ? 'top' : aiming && human() ? 'aim' : 'watch', az: aiming && human() ? angle : watchAz, tilt: cam.tilt, zoom: cam.zoom * (innerHeight > innerWidth ? 1.25 : 1), snap: snap || REDUCED }
    };
    if (r === r3) snap = false;
    return r.draw(st, dt);
  }

  /* ======================================================================
     Input
     ====================================================================== */
  let placeOk = true, legalSpot = null, charge = 0;
  const pointers = new Map(); let drag = null, pinch = 0;
  const stage = $('pool-stage');
  function moveCueBall(p) {
    if (!p) return;
    if (!legalSpot) legalSpot = { x: sim.px[0], y: sim.py[0] };
    const x = clamp(p.x, -P.A + R, P.A - R), y = clamp(p.y, -P.B + R, P.B - R);
    placeOk = sim.free(x, y); sim.place(0, x, y); if (placeOk) legalSpot = { x, y }; dirty = true;
  }
  function confirmPlace() {
    if (phase !== 'place') return;
    if (!placeOk && legalSpot) sim.place(0, legalSpot.x, legalSpot.y);
    placeOk = true; legalSpot = null; aimAtBest(); phase = 'aim'; renderHud();
  }
  stage.addEventListener('pointerdown', e => {
    closePanels(); audio();
    try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); drag = null; return; }
    drag = { x: e.clientX, y: e.clientY, moved: 0 };
    if (phase === 'place') moveCueBall(active().toTable(e.clientX, e.clientY));
  });
  stage.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch && d) zoom(pinch / d); pinch = d; return; }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.hypot(dx, dy);
    if (phase === 'place') moveCueBall(active().toTable(e.clientX, e.clientY));
    else if (view === '3d' && r3) {
      if (mine()) turn(dx * (e.shiftKey ? 0.0006 : 0.0034));
      cam.tilt = clamp(cam.tilt + dy * 0.0035, 0.1, 1.35); dirty = true;
    } else if (mine() && drag.moved > 5) {                  // 2D: swing the cue around the ball
      const c = r2.toScreen(sim.px[0], sim.py[0]), a = Math.atan2(drag.y - c.y, drag.x - c.x), b = Math.atan2(e.clientY - c.y, e.clientX - c.x);
      turn(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
    }
    drag.x = e.clientX; drag.y = e.clientY;
  });
  const lift = e => {
    if (!pointers.delete(e.pointerId)) return;
    pinch = 0;
    if (drag && drag.moved < 6 && mine() && e.type === 'pointerup') {   // tap: aim there
      const p = active().toTable(e.clientX, e.clientY);
      if (p) {
        let t = p; for (let n = 1; n < 16; n++) if (sim.on[n] && Math.hypot(sim.px[n] - p.x, sim.py[n] - p.y) < R * 1.6) t = { x: sim.px[n], y: sim.py[n] };
        if (Math.hypot(t.x - sim.px[0], t.y - sim.py[0]) > R * 1.5) { angle = Math.atan2(t.y - sim.py[0], t.x - sim.px[0]); turn(0); }
      }
    }
    drag = null;
  };
  stage.addEventListener('pointerup', lift); stage.addEventListener('pointercancel', lift);
  const zoom = k => { cam.zoom = clamp(cam.zoom * k, 0.55, 2.3); dirty = true; };
  stage.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });

  // One helper for the slider, the fine-aim dial and the spin ball.
  function control(el, start, move, end) {
    let on = null;
    el.addEventListener('pointerdown', e => { if (!mine()) return; e.preventDefault(); audio(); on = { x: e.clientX, y: e.clientY }; try { el.setPointerCapture(e.pointerId); } catch (_) {} start(e); });
    el.addEventListener('pointermove', e => { if (!on) return; move(e, e.clientX - on.x, e.clientY - on.y); on = { x: e.clientX, y: e.clientY }; });
    const stop = e => { if (!on) return; on = null; end && end(e.type === 'pointerup'); };
    el.addEventListener('pointerup', stop); el.addEventListener('pointercancel', stop);
  }
  const bar = $('pool-power'), travel = () => bar.clientHeight - 48;
  control(bar, () => {}, (e, dx, dy) => setPower(power - dy / travel()), ok => ok ? shoot() : setPower(0));
  control($('pool-dial'), () => {}, (e, dx) => turn(dx * 0.0006));
  const spinAt = e => { const b = $('spin-ball').getBoundingClientRect(); setSpin((e.clientX - b.left - b.width / 2) / (b.width * 0.4), -(e.clientY - b.top - b.height / 2) / (b.height * 0.4)); };
  control($('spin-ball'), spinAt, spinAt);
  $('btn-spin').addEventListener('click', () => { const p = $('spin-panel'), open = p.hidden; closePanels(); p.hidden = !open; });
  $('spin-reset').addEventListener('click', () => setSpin(0, 0));
  $('btn-place').addEventListener('click', confirmPlace);
  $('btn-view').addEventListener('click', () => setView(view === '3d' ? '2d' : '3d'));
  $('btn-pool-settings').addEventListener('click', () => { const p = $('pool-settings'), open = p.hidden; closePanels(); p.hidden = !open; });
  $('btn-pool-back').addEventListener('click', () => { location.href = location.pathname; });
  $('btn-pool-menu').addEventListener('click', () => { location.href = location.pathname; });
  $('btn-pool-again').addEventListener('click', newRack);
  $('btn-rerack').addEventListener('click', newRack);
  $('cloth-picker').innerHTML = CLOTHS.map(([n, c]) => `<button type="button" role="radio" data-cloth="${c}" aria-label="${n}" title="${n}" style="--c:${c}"></button>`).join('');
  const syncSettings = () => { mark('[data-cloth]', b => b.dataset.cloth === cloth); $('pool-guide').checked = guideOn; $('pool-sound').checked = soundOn; };
  $('cloth-picker').addEventListener('click', e => { const c = e.target.dataset && e.target.dataset.cloth; if (!c) return; cloth = c; store.set('kanai_pool_cloth', c); if (r2) r2.setCloth(c); if (r3) r3.setCloth(c); syncSettings(); dirty = true; });
  $('pool-guide').addEventListener('change', e => { guideOn = e.target.checked; store.set('kanai_pool_guide', guideOn); dirty = true; });
  $('pool-sound').addEventListener('change', e => { soundOn = e.target.checked; store.set('kanai_sound', soundOn); });

  document.addEventListener('keydown', e => {
    if (!running) return;
    if (e.key === 'Escape') { closePanels(); return; }
    const tag = (e.target.tagName || '').toLowerCase(), k = e.key.toLowerCase();
    if (tag === 'input' || !$('pool-end').hidden) return;
    if (k === 'v') { setView(view === '3d' ? '2d' : '3d'); return; }
    if (phase === 'place') {
      const m = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
      if (m) { e.preventDefault(); moveCueBall({ x: sim.px[0] + m[0] * 0.02, y: sim.py[0] + m[1] * 0.02 }); }
      else if (k === 'enter' && tag !== 'button') { e.preventDefault(); confirmPlace(); }
      return;
    }
    if (!mine()) return;
    if (k === 'arrowleft' || k === 'arrowright') { e.preventDefault(); turn((k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 0.0008 : 0.012)); }
    else if (k === 'arrowup' || k === 'arrowdown') { e.preventDefault(); setPower(power + (k === 'arrowup' ? 0.04 : -0.04)); }
    else if (k === 'enter' && tag !== 'button') { e.preventDefault(); shoot(); }
    else if (k === ' ' && tag !== 'button' && !e.repeat) { e.preventDefault(); audio(); charge = 1e-6; }
  });
  document.addEventListener('keyup', e => { if (e.key === ' ' && charge) { e.preventDefault(); charge = 0; shoot(); } });
  addEventListener('blur', () => { if (charge) { charge = 0; setPower(0); } });
  addEventListener('resize', () => { if (running) resize(); else if (gameKind === 'pool' && !$('screen-username').hidden) drawShowcase(); });

  /* ======================================================================
     Start
     ====================================================================== */
  addEventListener('kanai:start-pool', e => {
    username = (e.detail && e.detail.username) || 'You';
    store.set('kanai_pool_mode', mode); store.set('kanai_pool_opp', foe); store.set('kanai_last_player', username);
    stats = { played: 0, won: 0, streak: 0, best: 0, ...store.get('kanai_pool_' + username.toLowerCase(), {}) };
    window.kanaiSessionSummary = () => ({ game: 'billiards', mode, view, stats: { ...stats } });
    game = null; buildPlayers(); syncSettings(); paintPower(); $('btn-rerack').hidden = mode !== 'practice';
    newRack(); setView(view);
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
  });
  syncLanding();
  window.__kanaiPoolTest = { sim, state: () => ({ phase, game, angle, power, view, players, stats, clock, three: !!r3 }), set: o => { if ('angle' in o) angle = o.angle; if ('game' in o) game = { ...game, ...o.game }; renderHud(); } };
})();
