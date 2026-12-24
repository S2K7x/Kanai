/* Kanai Billiards — ball artwork (shared with the 3D view) and the top-down 2D renderer. */
(() => {
  'use strict';
  const { A, B, R, CUSHION, CUSHIONS, POCKETS, HEAD_X, FOOT_X } = window.KanaiPool;
  const COLORS = ['#f4eee0', '#f2b21b', '#1f4fc4', '#d8242b', '#5a2a94', '#ef6a1f', '#12724a', '#7f1d28', '#17171a'];
  const colorOf = n => COLORS[n > 8 ? n - 8 : n];
  const RAIL = 0.115, OUT_X = A + CUSHION + RAIL, OUT_Y = B + CUSHION + RAIL;

  // Equirectangular ball texture: numbers sit on the equator at u = .25 and .75.
  function ballCanvas(n, w = 512) {
    const c = document.createElement('canvas'), h = w / 2; c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = n > 8 || !n ? COLORS[0] : colorOf(n); g.fillRect(0, 0, w, h);
    if (n > 8) { g.fillStyle = colorOf(n); g.fillRect(0, h * 0.27, w, h * 0.46); }
    if (!n) {                                               // cue ball with red training dots
      g.fillStyle = '#d02530';
      for (const [u, v] of [[0, 0.5], [0.25, 0.5], [0.5, 0.5], [0.75, 0.5]]) for (const k of [0, w]) { g.beginPath(); g.arc(u * w + k, v * h, h * 0.045, 0, 7); g.fill(); }
      g.fillRect(0, 0, w, h * 0.035); g.fillRect(0, h * 0.965, w, h * 0.035);
      return c;
    }
    for (const u of [0.25, 0.75]) {
      g.fillStyle = '#f8f4ea'; g.beginPath(); g.arc(u * w, h / 2, h * 0.155, 0, 7); g.fill();
      g.fillStyle = '#151517'; g.font = `800 ${h * (n > 9 ? 0.17 : 0.21)}px Manrope, Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(n), u * w, h * 0.508);
      if (n === 6 || n === 9) g.fillRect(u * w - h * 0.05, h * 0.595, h * 0.1, h * 0.014);
    }
    return c;
  }
  // Small flat icon for the score strip.
  function ballIcon(n, size = 44) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const s = sphere(size / 2), q = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    s.paint(n, q, 0); c.getContext('2d').drawImage(s.canvas, 0, 0, size, size);
    return c.toDataURL();
  }

  /* ---------- real rolling balls: a tiny software sphere ---------- */
  const texels = new Map();
  function texture(n) {
    if (!texels.has(n)) { const c = ballCanvas(n, 256); texels.set(n, new Uint32Array(c.getContext('2d').getImageData(0, 0, 256, 128).data.buffer)); }
    return texels.get(n);
  }
  function sphere(r) {
    const size = Math.ceil(r) * 2 + 2, mid = size / 2, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const g = canvas.getContext('2d'), img = g.createImageData(size, size), px = new Uint8ClampedArray(img.data.buffer), pts = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - mid) / r, dy = (y + 0.5 - mid) / r, d = Math.hypot(dx, dy), cover = Math.min(1, Math.max(0, (1 - d) * r + 0.5));
      if (!cover) continue;
      const nz = Math.sqrt(Math.max(0, 1 - d * d));
      const lit = 0.34 + 0.78 * Math.max(0, -dx * 0.28 - dy * 0.42 + nz * 0.86);
      const hx = dx + 0.3, hy = dy + 0.4, spec = 235 * Math.exp(-(hx * hx + hy * hy) * 34);
      pts.push([(y * size + x) * 4, dx, dy, nz, lit, spec, cover * 255]);
    }
    return {
      canvas,
      paint(n, q, o) {
        const t = texture(n), x = -q[o], y = -q[o + 1], z = -q[o + 2], w = q[o + 3];   // inverse rotation
        const m0 = 1 - 2 * (y * y + z * z), m1 = 2 * (x * y - z * w), m2 = 2 * (x * z + y * w), m3 = 2 * (x * y + z * w), m4 = 1 - 2 * (x * x + z * z), m5 = 2 * (y * z - x * w), m6 = 2 * (x * z - y * w), m7 = 2 * (y * z + x * w), m8 = 1 - 2 * (x * x + y * y);
        for (const p of pts) {
          const a = m0 * p[1] + m1 * p[2] + m2 * p[3], b = m3 * p[1] + m4 * p[2] + m5 * p[3], c = m6 * p[1] + m7 * p[2] + m8 * p[3];
          let u = Math.atan2(b, -a) / (2 * Math.PI); if (u < 0) u++;
          const v = Math.acos(Math.max(-1, Math.min(1, c))) / Math.PI;
          const k = t[Math.min(127, v * 128 | 0) * 256 + (u * 256 & 255)], i = p[0];
          px[i] = (k & 255) * p[4] + p[5]; px[i + 1] = (k >> 8 & 255) * p[4] + p[5]; px[i + 2] = (k >> 16 & 255) * p[4] + p[5]; px[i + 3] = p[6];
        }
        g.putImageData(img, 0, 0);
      }
    };
  }

  const mix = (hex, to, k) => { const a = parseInt(hex.slice(1), 16), b = parseInt(to.slice(1), 16), f = s => Math.round((a >> s & 255) * (1 - k) + (b >> s & 255) * k); return `rgb(${f(16)},${f(8)},${f(0)})`; };

  function create(canvas) {
    const ctx = canvas.getContext('2d'), layer = document.createElement('canvas');
    let W = 0, H = 0, dpr = 1, s = 1, ox = 0, oy = 0, rot = false, cloth = '#e9a3c0', sprites = [], keys = [];
    const base = g => { rot ? g.setTransform(0, -s * dpr, s * dpr, 0, ox * dpr, oy * dpr) : g.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr); };
    const poly = (g, pts) => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); };

    function table() {
      layer.width = canvas.width; layer.height = canvas.height;
      const g = layer.getContext('2d'); base(g);
      g.save(); g.shadowColor = '#000c'; g.shadowBlur = 0.12 * s * dpr; g.shadowOffsetY = 0.03 * s * dpr;
      const wood = g.createLinearGradient(-OUT_X, -OUT_Y, OUT_X, OUT_Y);
      [[0, '#3b3a3f'], [0.25, '#19181b'], [0.5, '#2f2e33'], [0.75, '#151417'], [1, '#38373c']].forEach(([k, c]) => wood.addColorStop(k, c));
      g.fillStyle = wood; g.beginPath(); g.roundRect(-OUT_X, -OUT_Y, OUT_X * 2, OUT_Y * 2, 0.085); g.fill(); g.restore();
      g.strokeStyle = '#ffffff30'; g.lineWidth = 0.004; g.beginPath(); g.roundRect(-OUT_X + 0.004, -OUT_Y + 0.004, OUT_X * 2 - 0.008, OUT_Y * 2 - 0.008, 0.082); g.stroke();
      const light = g.createRadialGradient(0, 0, 0.1, 0, 0, 1.5);
      light.addColorStop(0, mix(cloth, '#ffffff', 0.12)); light.addColorStop(0.6, cloth); light.addColorStop(1, mix(cloth, '#000000', 0.28));
      g.fillStyle = light; g.fillRect(-A - CUSHION, -B - CUSHION, (A + CUSHION) * 2, (B + CUSHION) * 2);
      g.strokeStyle = '#ffffff30'; g.lineWidth = 0.003; g.beginPath(); g.moveTo(HEAD_X, -B); g.lineTo(HEAD_X, B); g.stroke();
      g.fillStyle = '#ffffff66'; g.beginPath(); g.arc(FOOT_X, 0, 0.007, 0, 7); g.fill();
      for (const c of CUSHIONS) {
        g.save(); g.shadowColor = '#0008'; g.shadowBlur = 0.022 * s * dpr; g.fillStyle = mix(cloth, '#000000', 0.2); poly(g, c); g.fill(); g.restore();
        g.strokeStyle = mix(cloth, '#ffffff', 0.3); g.lineWidth = 0.003; g.beginPath(); g.moveTo(...c[1]); g.lineTo(...c[2]); g.stroke();
      }
      for (const p of POCKETS) {
        g.fillStyle = '#b08a52'; g.beginPath(); g.arc(p.x, p.y, p.r + 0.011, 0, 7); g.fill();
        const hole = g.createRadialGradient(p.x, p.y, p.r * 0.2, p.x, p.y, p.r + 0.003); hole.addColorStop(0, '#000'); hole.addColorStop(1, '#1b1519');
        g.fillStyle = hole; g.beginPath(); g.arc(p.x, p.y, p.r + 0.003, 0, 7); g.fill();
      }
      g.fillStyle = '#e8e2d8';
      const dot = (x, y) => { g.beginPath(); g.arc(x, y, 0.0065, 0, 7); g.fill(); };
      for (const y of [-1, 1]) for (const k of [-3, -2, -1, 1, 2, 3]) dot(k * A / 4, y * (B + CUSHION + RAIL * 0.52));
      for (const x of [-1, 1]) for (const k of [-1, 0, 1]) dot(x * (A + CUSHION + RAIL * 0.52), k * B / 2);
    }

    return {
      resize(w, h, ratio, pad) {
        W = w; H = h; dpr = ratio;
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
        const iw = w - pad.left - pad.right, ih = h - pad.top - pad.bottom;
        rot = ih > iw;
        s = Math.max(20, rot ? Math.min(ih / (2 * OUT_X), iw / (2 * OUT_Y)) : Math.min(iw / (2 * OUT_X), ih / (2 * OUT_Y)));
        ox = pad.left + iw / 2; oy = pad.top + ih / 2;
        sprites = Array.from({ length: 16 }, () => sphere(R * s * dpr)); keys = [];
        table();
      },
      setCloth(c) { cloth = c; if (W) table(); },
      toTable(x, y) { x = (x - ox) / s; y = (y - oy) / s; return rot ? { x: -y, y: x } : { x, y }; },
      toScreen(x, y) { return rot ? { x: ox + y * s, y: oy - x * s } : { x: ox + x * s, y: oy + y * s }; },
      draw(st) {
        const { sim } = st;
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(layer, 0, 0);
        base(ctx);
        if (st.place) {
          ctx.fillStyle = '#ffffff12'; ctx.fillRect(-A, -B, 2 * A, 2 * B);
          ctx.strokeStyle = st.place.ok ? '#fff' : '#ff4d5e'; ctx.lineWidth = 0.005; ctx.beginPath(); ctx.arc(sim.px[0], sim.py[0], R * 1.75, 0, 7); ctx.stroke();
        }
        const gd = st.guide;
        if (gd) {
          const col = gd.ok ? '#ffffff' : '#ff4d5e';
          ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.0045, 1.5 / s); ctx.strokeStyle = col; ctx.globalAlpha = 0.85;
          ctx.beginPath(); ctx.moveTo(sim.px[0] + Math.cos(gd.angle) * R * 1.2, sim.py[0] + Math.sin(gd.angle) * R * 1.2); ctx.lineTo(gd.x, gd.y); ctx.stroke();
          ctx.beginPath(); ctx.arc(gd.x, gd.y, R, 0, 7); ctx.stroke();
          if (gd.hit > 0) {
            const l = 0.06 + 0.24 * gd.full;
            ctx.beginPath(); ctx.moveTo(gd.x + gd.ox * 2 * R, gd.y + gd.oy * 2 * R); ctx.lineTo(gd.x + gd.ox * (2 * R + l), gd.y + gd.oy * (2 * R + l)); ctx.stroke();
            ctx.globalAlpha = 0.4; ctx.beginPath(); ctx.moveTo(gd.x + gd.cx * R, gd.y + gd.cy * R); ctx.lineTo(gd.x + gd.cx * (R + 0.16), gd.y + gd.cy * (R + 0.16)); ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        const drawBall = (n, x, y, k) => {
          const q = sim.q, o = n * 4, key = q[o] + '|' + q[o + 1] + '|' + q[o + 2];
          if (keys[n] !== key) { keys[n] = key; sprites[n].paint(n, q, o); }
          const c = sprites[n].canvas, half = c.width / 2 / (s * dpr) * k;
          ctx.fillStyle = `rgba(0,0,0,${0.34 * k})`; ctx.beginPath(); ctx.ellipse(x + R * 0.28, y + R * 0.42, R * 1.05 * k, R * k, 0, 0, 7); ctx.fill();
          ctx.drawImage(c, x - half, y - half, half * 2, half * 2);
        };
        for (const d of st.drops) {
          const k = Math.min(1, d.t / 0.32); if (k >= 1) continue;
          const p = POCKETS[d.pocket]; ctx.globalAlpha = 1 - k * k; drawBall(d.n, d.x + (p.x - d.x) * k, d.y + (p.y - d.y) * k, 1 - 0.35 * k); ctx.globalAlpha = 1;
        }
        for (let n = 15; n >= 0; n--) if (sim.on[n]) drawBall(n, sim.px[n], sim.py[n], 1);
        if (st.cue) {
          ctx.save(); ctx.translate(sim.px[0], sim.py[0]); ctx.rotate(st.cue.angle); ctx.translate(-(R + 0.008 + st.cue.pull * 0.26), st.cue.sx * R * 0.45);
          ctx.shadowColor = '#0009'; ctx.shadowBlur = 0.02 * s * dpr; ctx.shadowOffsetX = ctx.shadowOffsetY = 0.012 * s * dpr;
          const L = 1.35, half = d => 0.0055 + 0.0085 * d / L, part = (a, b, c) => { ctx.fillStyle = c; poly(ctx, [[-a, -half(a)], [-b, -half(b)], [-b, half(b)], [-a, half(a)]]); ctx.fill(); ctx.shadowColor = 'transparent'; };
          part(0, L, '#e6c48f'); part(0, 0.012, '#3a78c2'); part(0.012, 0.034, '#f7f3ea'); part(0.72, 0.735, '#c8a25a'); part(0.735, 0.76, '#1a1210'); part(0.76, 0.775, '#c8a25a'); part(0.775, L - 0.03, '#7a3520'); part(L - 0.03, L, '#141214');
          ctx.restore();
        }
      }
    };
  }
  window.KanaiPool2D = { create, ballCanvas, ballIcon, colorOf, RAIL, OUT_X, OUT_Y };
})();
