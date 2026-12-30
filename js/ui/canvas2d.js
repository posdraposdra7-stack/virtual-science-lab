/**
 * LabCanvas: 2D lab vessel renderer (classic script, no dependencies).
 *
 *   LabCanvas.init(canvasEl);
 *   LabCanvas.render(state, dtSeconds);   // call once per animation frame
 *
 * State fields (all optional):
 *   vessel | activeVessel   'beaker' | 'erlenmeyer' | 'pipette' | 'burette'
 *   capacity                mL, default 250 (pipette 25, burette 50)
 *   liquidLevel             0..1, overrides the volume computed from contents
 *   liquidColor             CSS color or [r,g,b,a], overrides mixing
 *   contents                [{ type:'liquid'|'solid'|'powder'|'precipitate',
 *                              volume (mL), mass (g), color, opacity (0..1) }]
 *   precipitate             0..1 or { amount: 0..1, color }
 *   temperature, maxTemp    °C
 *   heaterOn, heatLevel     heatLevel is 0..1 (values above 1 are read as %)
 *   burnerType              'bunsen' (default) | 'alcohol'
 *   stirrerOn, stirSpeed    stirSpeed is a multiplier, default 1
 *   isPouring, pourColor, pourMode ('in' | 'out'; pipette/burette default 'out')
 *   isReacting, isBoiling, boilingPoint, gasColor, smoke (boolean or 0..1)
 *   explosionWarning        boolean or message string
 */
(function () {
  'use strict';

  const W = 400, H = 540, CX = 200;
  const TAU = Math.PI * 2;
  const GLASS = 'rgba(120,165,190,0.95)';
  const INK = '#7d8f9c';

  // Right-hand profile of each vessel, top to bottom: [y, halfWidth].
  const VESSELS = {
    beaker: { full: 178, pts: [[150, 92], [162, 85], [378, 85], [388, 81], [392, 72]] },
    erlenmeyer: { full: 200, pts: [[130, 36], [138, 29], [222, 29], [372, 105], [386, 101], [392, 90]] },
    pipette: { full: 110, pts: [[48, 7], [168, 7], [198, 32], [272, 32], [302, 7], [368, 6], [396, 2]] },
    burette: { full: 62, pts: [[44, 17], [336, 17], [354, 6], [398, 3]] }
  };

  let canvas, ctx;
  let cssW = 0, cssH = 0, dpr = 1, time = 0;
  let view;

  function freshView(type) {
    return {
      type, level: null, color: [170, 210, 235, 0.35], settled: 0, suspend: 0,
      spin: 0, flame: 0, bubbles: [], vapor: [], drops: [], specks: [], acc: {}
    };
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
  const rgba = (c, a) =>
    `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a === undefined ? c[3] : a})`;
  const lighten = (c, t) => [c[0] + (255 - c[0]) * t, c[1] + (255 - c[1]) * t, c[2] + (255 - c[2]) * t, c[3]];

  /* ---------- Color ---------- */

  function parseColor(value, alpha) {
    if (Array.isArray(value)) return [value[0], value[1], value[2], num(value[3], alpha)];
    if (typeof value !== 'string') return null;
    // The canvas normalizes any valid CSS color (including names) for us.
    ctx.fillStyle = '#010203';
    ctx.fillStyle = value;
    const s = ctx.fillStyle;
    if (s === '#010203' && value.toLowerCase() !== '#010203') return null;
    if (s[0] === '#') {
      return [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)).concat(alpha);
    }
    const m = (s.match(/[\d.]+/g) || []).map(Number);
    return m.length >= 3 ? [m[0], m[1], m[2], num(m[3], alpha)] : null;
  }

  const isSolid = item => /solid|powder|precipitate/i.test(item.type || item.state || '');

  function mixLiquids(state) {
    const override = parseColor(state.liquidColor, 0.75);
    let volume = 0, weight = 0, alphaSum = 0;
    const sum = [0, 0, 0];
    (state.contents || []).forEach(item => {
      if (!item || isSolid(item)) return;
      const v = Math.max(0, num(item.volume, 0));
      const c = parseColor(item.color, 0.7) || [170, 210, 235, 0.35];
      const a = clamp(num(item.opacity, c[3]), 0, 1);
      // Weight by opacity so clear water dilutes a dye without washing out its hue.
      const w = v * Math.max(a, 0.05);
      for (let i = 0; i < 3; i++) sum[i] += c[i] * w;
      volume += v;
      weight += w;
      alphaSum += a * v;
    });
    const mixed = weight
      ? [sum[0] / weight, sum[1] / weight, sum[2] / weight, clamp(alphaSum / volume, 0.25, 0.92)]
      : [170, 210, 235, 0.35];
    return { volume, color: override || mixed };
  }

  function precipitateOf(state, capacity) {
    const p = state.precipitate;
    let amount = 0, color = null;
    if (typeof p === 'number') amount = p;
    else if (p) {
      amount = num(p.amount, 0);
      color = parseColor(p.color, 1);
    }
    let grams = 0;
    (state.contents || []).forEach(item => {
      if (!item || !isSolid(item)) return;
      grams += Math.max(0, num(item.mass, num(item.amount, 0)));
      color = color || parseColor(item.color, 1);
    });
    amount = clamp(amount + grams / (capacity * 0.4), 0, 1);
    return { amount, color: color || [232, 232, 224, 1] };
  }

  /* ---------- Geometry ---------- */

  function halfWidth(v, y) {
    const p = v.pts;
    if (y <= p[0][0]) return p[0][1];
    for (let i = 1; i < p.length; i++) {
      if (y <= p[i][0]) {
        const t = (y - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
        return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t;
      }
    }
    return p[p.length - 1][1];
  }

  const bottomOf = v => v.pts[v.pts.length - 1][0];

  // Cumulative solid-of-revolution volume, so a conical flask fills realistically.
  function buildVolumeTable(v) {
    const bottom = bottomOf(v), step = (bottom - v.full) / 120;
    let total = 0;
    v.table = [[bottom, 0]];
    for (let i = 1; i <= 120; i++) {
      const r = halfWidth(v, bottom - (i - 0.5) * step);
      total += r * r;
      v.table.push([bottom - i * step, total]);
    }
  }

  function levelY(v, fraction) {
    const t = v.table, target = clamp(fraction, 0, 1) * t[t.length - 1][1];
    for (let i = 1; i < t.length; i++) {
      if (t[i][1] >= target) {
        const k = (target - t[i - 1][1]) / (t[i][1] - t[i - 1][1] || 1);
        return t[i - 1][0] + (t[i][0] - t[i - 1][0]) * k;
      }
    }
    return v.full;
  }

  function vesselPath(v) {
    const p = v.pts;
    ctx.beginPath();
    ctx.moveTo(CX - p[0][1], p[0][0]);
    for (let i = 1; i < p.length; i++) ctx.lineTo(CX - p[i][1], p[i][0]);
    for (let i = p.length - 1; i >= 0; i--) ctx.lineTo(CX + p[i][1], p[i][0]);
  }

  /* ---------- Particles ---------- */

  function spawnCount(key, rate, dt) {
    const total = (view.acc[key] || 0) + rate * dt;
    const n = Math.floor(total);
    view.acc[key] = total - n;
    return n;
  }

  function updateParticles(s, dt) {
    const { v, surface, bottom, hasLiquid } = s;

    if (hasLiquid && (s.boiling || s.reacting)) {
      for (let n = spawnCount('bubble', s.boiling ? 55 : 28, dt); n > 0 && view.bubbles.length < 90; n--) {
        const y = bottom - rand(2, 8);
        view.bubbles.push({
          x: rand(-0.85, 0.85), y, r: rand(1.5, s.boiling ? 6 : 4),
          speed: rand(40, 90), phase: rand(0, TAU)
        });
      }
    }
    view.bubbles = view.bubbles.filter(b => {
      b.y -= b.speed * dt;
      return hasLiquid && b.y - b.r > surface;
    });

    if (s.vaporRate > 0) {
      const mouth = v.pts[0];
      const inside = v === VESSELS.beaker;
      for (let n = spawnCount('vapor', s.vaporRate, dt); n > 0 && view.vapor.length < 70; n--) {
        view.vapor.push({
          x: CX + rand(-0.7, 0.7) * mouth[1],
          y: inside && hasLiquid ? surface : mouth[0],
          r: rand(5, 10), age: 0, life: rand(1.6, 2.8),
          vx: rand(-9, 9), vy: rand(-55, -28), color: s.vaporColor
        });
      }
    }
    view.vapor = view.vapor.filter(p => {
      p.age += dt;
      p.x += (p.vx + Math.sin(time * 2 + p.y * 0.04) * 10) * dt;
      p.y += p.vy * dt;
      p.r += 9 * dt;
      return p.age < p.life;
    });

    if (s.splashY !== null) {
      for (let n = spawnCount('drop', 30, dt); n > 0 && view.drops.length < 30; n--) {
        view.drops.push({
          x: s.splashX, y: s.splashY, vx: rand(-45, 45), vy: rand(-90, -30),
          floor: s.splashY + 2, color: s.pourColor
        });
      }
    }
    view.drops = view.drops.filter(d => {
      d.vy += 360 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      return d.y < d.floor;
    });

    if (hasLiquid && s.precip.amount - view.settled > 0.01) {
      for (let n = spawnCount('speck', 40, dt); n > 0 && view.specks.length < 60; n--) {
        view.specks.push({ x: rand(-0.85, 0.85), y: rand(surface, bottom), vy: rand(12, 35) });
      }
    }
    view.specks = view.specks.filter(p => {
      p.y += p.vy * dt;
      p.x = Math.sin(Math.asin(clamp(p.x, -1, 1)) + view.suspend * dt * 3);
      return hasLiquid && p.y < bottom - 2 && p.y > surface;
    });
  }

  /* ---------- Drawing ---------- */

  function drawContents(s) {
    const { v, surface, bottom, hasLiquid, precip } = s;
    ctx.save();
    vesselPath(v);
    ctx.closePath();
    ctx.clip();

    const vortex = view.suspend * Math.min(14, (bottom - surface) * 0.2);
    const ripple = (s.boiling ? 3.5 : s.reacting || s.pouring ? 2.2 : 0.8);
    const r = halfWidth(v, surface);

    if (hasLiquid) {
      const c = view.color;
      const grad = ctx.createLinearGradient(0, surface, 0, bottom);
      grad.addColorStop(0, rgba(lighten(c, 0.2), c[3] * 0.85));
      grad.addColorStop(1, rgba(c, Math.min(1, c[3] * 1.15)));
      ctx.beginPath();
      for (let i = 0; i <= 24; i++) {
        const k = i / 12 - 1;
        const y = surface + Math.sin(time * 7 + i * 0.8) * ripple + vortex * Math.max(0, 1 - k * k * 2);
        ctx.lineTo(CX + k * (r + 2), y);
      }
      ctx.lineTo(CX + 130, surface);
      ctx.lineTo(CX + 130, bottom + 5);
      ctx.lineTo(CX - 130, bottom + 5);
      ctx.lineTo(CX - 130, surface);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = rgba(lighten(c, 0.55), 0.9);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    if (view.settled > 0.004) {
      const top = Math.min(levelY(v, view.settled * 0.22), bottom - 5);
      ctx.beginPath();
      ctx.moveTo(CX - 130, bottom + 5);
      for (let x = -130; x <= 130; x += 10) {
        ctx.lineTo(CX + x, top + Math.sin(x * 0.19) * 2 + Math.sin(x * 0.07) * 1.5);
      }
      ctx.lineTo(CX + 130, bottom + 5);
      ctx.fillStyle = rgba(precip.color, 0.95);
      ctx.fill();
      // Deterministic grains keep the powder texture from flickering.
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      for (let i = 0; i < 90; i++) {
        const y = top + 3 + ((i * 37) % 101) / 101 * (bottom - top);
        ctx.fillRect(CX + (((i * 61) % 97) / 48 - 1) * halfWidth(v, y), y, 2, 2);
      }
    }

    ctx.fillStyle = rgba(precip.color, 0.9);
    view.specks.forEach(p => ctx.fillRect(CX + p.x * halfWidth(v, p.y), p.y, 2.5, 2.5));

    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    view.bubbles.forEach(b => {
      const hw = halfWidth(v, b.y);
      const radius = Math.min(b.r, hw * 0.6);
      const x = CX + b.x * (hw - radius) + Math.sin(time * 6 + b.phase) * Math.min(3, hw * 0.1);
      ctx.beginPath();
      ctx.arc(x, b.y, radius, 0, TAU);
      ctx.fill();
      ctx.stroke();
    });

    // Magnetic stir bar, only in vessels wide enough to hold one.
    if (s.stirring && !s.narrow) {
      const half = 26 * Math.cos(view.spin);
      ctx.lineCap = 'round';
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#eef2f4';
      ctx.beginPath();
      ctx.moveTo(CX - half, bottom - 7 - Math.sin(view.spin) * 2);
      ctx.lineTo(CX + half, bottom - 7 + Math.sin(view.spin) * 2);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeStyle = INK;
      ctx.beginPath();
      ctx.ellipse(CX, bottom - 7, 30, 6, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawGlass(s, capacity) {
    const v = s.v;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    vesselPath(v);
    ctx.strokeStyle = GLASS;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Highlight down the left wall.
    ctx.beginPath();
    for (let y = v.pts[0][0] + 16; y <= bottomOf(v) - 14; y += 8) {
      ctx.lineTo(CX - halfWidth(v, y) * 0.82, y);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = s.narrow ? 2 : 5;
    ctx.stroke();

    ctx.strokeStyle = GLASS;
    ctx.fillStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';

    if (view.type === 'pipette') {
      // Single calibration mark of a volumetric pipette.
      ctx.beginPath();
      ctx.moveTo(CX - 11, v.full);
      ctx.lineTo(CX + 11, v.full);
      ctx.stroke();
      ctx.fillText(`${capacity} mL`, CX - 38, 235);
    } else {
      const burette = view.type === 'burette';
      for (let i = burette ? 0 : 1; i <= 10; i++) {
        // A burette reads from zero at the top; other vessels from the bottom.
        const y = levelY(v, burette ? 1 - i / 10 : i / 10);
        const x = CX + halfWidth(v, y) - 2;
        const major = i % 2 === 0;
        ctx.beginPath();
        ctx.moveTo(x - (major ? 14 : 8), y);
        ctx.lineTo(x, y);
        ctx.stroke();
        if (major) ctx.fillText(String(Math.round(capacity * i / 10)), x - 18, y);
      }
    }

    if (view.type === 'burette') {
      ctx.fillStyle = '#4b7f9e';
      ctx.fillRect(CX - 13, 362, 26, 8);
      ctx.save();
      ctx.translate(CX + 16, 366);
      ctx.rotate(s.pouring && s.pourOut ? Math.PI / 2 : 0);
      ctx.fillRect(-4, -11, 8, 22);
      ctx.restore();
    }
  }

  function drawStream(s) {
    const c = s.pourColor;
    let endY, startX, startY;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (s.pourOut) {
      startX = CX;
      startY = bottomOf(s.v);
      endY = s.v === VESSELS.beaker || s.v === VESSELS.erlenmeyer ? 500 : 485;
      ctx.moveTo(startX, startY);
      ctx.lineTo(CX + Math.sin(time * 20) * 0.6, endY);
    } else {
      const top = s.v.pts[0];
      const x = CX + top[1] * 0.3;
      endY = s.hasLiquid ? s.surface : s.bottom - 3;
      ctx.moveTo(x + 80, top[0] - 34);
      ctx.quadraticCurveTo(x, top[0] - 34, x + Math.sin(time * 18), top[0] + 8);
      ctx.lineTo(x, endY);
    }
    const width = s.pourOut ? (s.narrow ? 3.5 : 6) : 7;
    ctx.strokeStyle = rgba(c, Math.max(0.6, c[3]));
    ctx.lineWidth = width + Math.sin(time * 25) * 0.7;
    ctx.stroke();
    ctx.setLineDash([10, 16]);
    ctx.lineDashOffset = -time * 220;
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = width * 0.3;
    ctx.stroke();
    ctx.restore();
  }

  function flameShape(x, base, width, height, color) {
    const sway = Math.sin(time * 13 + width) * width * 0.18 + rand(-1, 1);
    ctx.beginPath();
    ctx.moveTo(x - width, base);
    ctx.bezierCurveTo(x - width, base - height * 0.4, x - width * 0.25, base - height * 0.6, x + sway, base - height);
    ctx.bezierCurveTo(x + width * 0.25, base - height * 0.6, x + width, base - height * 0.4, x + width, base);
    ctx.quadraticCurveTo(x, base + width * 0.6, x - width, base);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawHeater(s) {
    const heat = view.flame;
    if (!s.heating && heat < 0.02) return;
    const alcohol = s.burnerType === 'alcohol';
    const base = alcohol ? 462 : 456;

    // Tripod and gauze support flat-bottomed vessels.
    if (!s.narrow) {
      ctx.strokeStyle = '#68757e';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(84, 397);
      ctx.lineTo(316, 397);
      ctx.moveTo(105, 399);
      ctx.lineTo(85, 528);
      ctx.moveTo(295, 399);
      ctx.lineTo(315, 528);
      ctx.stroke();
    }

    ctx.fillStyle = '#59666f';
    if (alcohol) {
      ctx.beginPath();
      ctx.moveTo(184, 476);
      ctx.quadraticCurveTo(140, 490, 150, 528);
      ctx.lineTo(250, 528);
      ctx.quadraticCurveTo(260, 490, 216, 476);
      ctx.fillStyle = 'rgba(130,185,215,0.55)';
      ctx.fill();
      ctx.fillStyle = '#59666f';
      ctx.fillRect(184, 468, 32, 10);
      ctx.fillStyle = '#d9d2bd';
      ctx.fillRect(196, 458, 8, 12);
    } else {
      ctx.fillRect(191, 458, 18, 62);
      ctx.fillRect(160, 518, 80, 10);
      ctx.fillRect(130, 500, 62, 7);
      ctx.fillStyle = '#35424a';
      ctx.fillRect(188, 494, 24, 9);
    }

    if (heat < 0.02) return;
    // Narrow vessels reach y=398, so the flame tip stays just below them.
    const height = Math.min(56, 20 + 38 * heat) * (1 + Math.sin(time * 21) * 0.05);
    const width = 9 + 13 * heat;
    ctx.save();
    const glow = ctx.createRadialGradient(CX, base - height / 2, 4, CX, base - height / 2, 70);
    glow.addColorStop(0, alcohol ? 'rgba(255,170,60,0.35)' : 'rgba(80,150,255,0.35)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(CX - 70, base - height / 2 - 70, 140, 140);
    if (alcohol) {
      flameShape(CX, base, width, height, 'rgba(255,135,35,0.85)');
      flameShape(CX, base, width * 0.6, height * 0.7, 'rgba(255,214,80,0.92)');
      flameShape(CX, base, width * 0.3, height * 0.35, 'rgba(120,170,255,0.8)');
    } else {
      flameShape(CX, base, width * 0.85, height, 'rgba(70,120,255,0.75)');
      flameShape(CX, base, width * 0.5, height * 0.62, 'rgba(110,215,255,0.9)');
      flameShape(CX, base, width * 0.25, height * 0.32, 'rgba(235,250,255,0.95)');
    }
    ctx.restore();
  }

  function drawStirBadge() {
    ctx.save();
    ctx.translate(42, 280);
    ctx.strokeStyle = '#3a9fbf';
    ctx.fillStyle = '#3a9fbf';
    ctx.lineWidth = 3.5;
    ctx.rotate(view.spin);
    for (let i = 0; i < 2; i++) {
      ctx.rotate(Math.PI);
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0.3, Math.PI - 0.5);
      ctx.stroke();
      const a = Math.PI - 0.5, x = 17 * Math.cos(a), y = 17 * Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(x - 6, y - 4);
      ctx.lineTo(x + 4, y - 5);
      ctx.lineTo(x - 3, y + 6);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = INK;
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Stirring', 42, 306);
  }

  function drawThermometer(temp, maxTemp) {
    const x = 364, top = 160, bottom = 350;
    const fill = clamp(temp / maxTemp, 0, 1);
    const color = temp >= maxTemp * 0.75 ? '#e5484d' : temp >= maxTemp * 0.4 ? '#f08c2e' : '#3a9fbf';
    ctx.lineCap = 'round';
    const bar = (width, stroke, from, to) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x, from);
      ctx.lineTo(x, to);
      ctx.stroke();
    };
    bar(14, 'rgba(125,143,156,0.35)', top, bottom);
    bar(8, color, bottom, bottom - (bottom - top) * fill);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, bottom + 10, 12, 0, TAU);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${Math.round(temp)} °C`, x, bottom + 28);
  }

  function drawWarning(warning) {
    const text = typeof warning === 'string' ? warning : 'Danger: explosion risk';
    const pulse = 0.5 + 0.5 * Math.sin(time * 6);
    ctx.fillStyle = `rgb(${190 + Math.round(40 * pulse)},35,45)`;
    ctx.fillRect(20, 4, 360, 34);
    ctx.fillStyle = '#ffd84d';
    ctx.beginPath();
    ctx.moveTo(42, 10);
    ctx.lineTo(54, 31);
    ctx.lineTo(30, 31);
    ctx.fill();
    ctx.fillStyle = '#511';
    ctx.fillRect(40.5, 17, 3, 7);
    ctx.fillRect(40.5, 26, 3, 3);
    ctx.fillStyle = '#fff';
    ctx.font = '700 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 215, 21, 310);
  }

  /* ---------- Sizing and public API ---------- */

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    if (!w || !h || (w === cssW && h === cssH && ratio === dpr)) return;
    cssW = w;
    cssH = h;
    dpr = ratio;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }

  function init(canvasEl) {
    if (!canvasEl || !canvasEl.getContext) throw new Error('LabCanvas.init needs a <canvas> element');
    canvas = canvasEl;
    ctx = canvas.getContext('2d');
    // If CSS does not size the canvas, its bitmap size drives layout. Pin it first.
    canvas.width = 13;
    canvas.height = 17;
    if (canvas.clientWidth === 13) canvas.style.width = '100%';
    if (canvas.clientHeight === 17) canvas.style.height = '70vh';
    cssW = cssH = 0;
    Object.values(VESSELS).forEach(buildVolumeTable);
    view = freshView('beaker');
    resize();
  }

  function render(state, dtSeconds) {
    if (!ctx) return;
    state = state || {};
    const dt = clamp(num(dtSeconds, 0), 0, 0.05);
    time += dt;
    resize();

    const raw = state.vessel || state.activeVessel;
    const name = String((raw && raw.type) || raw || 'beaker').toLowerCase();
    const type = VESSELS[name] ? name : 'beaker';
    if (view.type !== type) view = freshView(type);

    const v = VESSELS[type];
    const narrow = type === 'pipette' || type === 'burette';
    const capacity = Math.max(1, num(state.capacity, { pipette: 25, burette: 50 }[type] || 250));
    const mix = mixLiquids(state);
    const precip = precipitateOf(state, capacity);
    const targetLevel = clamp(num(state.liquidLevel, mix.volume / capacity), 0, 1);
    const temp = num(state.temperature, 25);
    const maxTemp = Math.max(1, num(state.maxTemp, 150));
    let heat = num(state.heatLevel, 0.6);
    if (heat > 1) heat /= 100;
    heat = clamp(heat, 0, 1);

    const ease = rate => 1 - Math.exp(-rate * dt);
    if (view.level === null) {
      view.level = targetLevel;
      view.color = mix.color.slice();
    }
    view.level += (targetLevel - view.level) * ease(4);
    view.color = view.color.map((c, i) => c + (mix.color[i] - c) * ease(2.5));
    view.flame += ((state.heaterOn ? heat : 0) - view.flame) * ease(6);
    const stirring = !!state.stirrerOn;
    view.suspend += ((stirring && !narrow ? 1 : 0) - view.suspend) * ease(2);
    if (stirring) view.spin += dt * 10 * clamp(num(state.stirSpeed, 1), 0.2, 3);
    view.settled += (precip.amount * (1 - 0.75 * view.suspend) - view.settled) * ease(0.8);

    const hasLiquid = view.level > 0.004;
    const bottom = bottomOf(v);
    const surface = hasLiquid ? levelY(v, view.level) : bottom;
    const boiling = !!state.isBoiling || temp >= num(state.boilingPoint, 100);
    const reacting = !!(state.isReacting || (state.reaction && state.reaction.active));
    const smoke = state.smoke === true ? 1 : clamp(num(state.smoke, 0), 0, 1);
    const pouring = !!state.isPouring;
    const pourOut = (state.pourMode || (narrow ? 'out' : 'in')) === 'out';
    const pourColor = parseColor(state.pourColor, 0.8) || view.color;

    const s = {
      v, narrow, surface, bottom, hasLiquid, precip, boiling, reacting, stirring,
      pouring, pourOut, pourColor,
      heating: !!state.heaterOn,
      burnerType: state.burnerType,
      vaporRate: smoke * 30 + (hasLiquid ? (boiling ? 16 : temp > 60 ? 5 : 0) : 0),
      vaporColor: parseColor(state.gasColor, 0.5) ||
        (smoke ? [130, 135, 140, 0.5] : [190, 210, 222, 0.5]),
      splashX: CX + (pourOut ? 0 : v.pts[0][1] * 0.3),
      splashY: !pouring ? null : pourOut ? (narrow ? 485 : 500) : (hasLiquid ? surface : bottom - 3)
    };
    updateParticles(s, dt);

    const scale = Math.min(canvas.width / W, canvas.height / H);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, (canvas.width - W * scale) / 2, (canvas.height - H * scale) / 2);

    drawHeater(s);

    ctx.save();
    if (state.explosionWarning) ctx.translate(Math.sin(time * 55) * 1.6, 0);
    drawContents(s);
    drawGlass(s, capacity);
    if (pouring) drawStream(s);
    ctx.restore();

    view.drops.forEach(d => {
      ctx.fillStyle = rgba(d.color, 0.85);
      ctx.beginPath();
      ctx.arc(d.x, d.y, 2.2, 0, TAU);
      ctx.fill();
    });

    view.vapor.forEach(p => {
      const alpha = p.color[3] * (1 - p.age / p.life) * Math.min(1, p.age * 4);
      ctx.fillStyle = rgba(p.color, alpha);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, TAU);
      ctx.fill();
    });

    if (stirring) drawStirBadge();
    drawThermometer(temp, maxTemp);
    if (state.explosionWarning) drawWarning(state.explosionWarning);
  }

  window.LabCanvas = { init, render };
})();
