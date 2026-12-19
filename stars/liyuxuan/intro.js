(() => {
  'use strict';

  const intro = document.querySelector('.koi-intro');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches || !intro.showModal || !/^#?\/?(home)?(\?|$)/i.test(location.hash)) return;

  const canvas = intro.querySelector(':scope > canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const title = intro.querySelector('.koi-title');
  const ink = title.querySelector('canvas').getContext('2d');
  if (!ink) return;
  ink.scale(3, 3);
  const timer = intro.querySelector('.koi-timer');
  const { sin, cos, PI } = Math;
  const cut = 5;
  const breach = 5.35;
  const flight = 1.55;
  const landing = breach + flight;
  const submerged = landing + .45;
  const slowMotion = 2.3;
  const airTime = flight + slowMotion;
  const duration = submerged + .7 + slowMotion;
  const surface = .55;
  const pond = new Image();
  pond.src = new URL('./assets/ink-pond.webp', document.currentScript.src);
  let w, h, scale, frame, start;

  function resize() {
    w = intro.clientWidth;
    h = intro.clientHeight;
    const ratio = Math.min(devicePixelRatio, 2, 2200 / Math.max(w, h));
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    scale = Math.min(h / 810, w / 670, 1.65);
  }

  function progress(t, from, to) {
    return Math.max(0, Math.min(1, (t - from) / (to - from)));
  }

  function smooth(t, from, to) {
    const p = progress(t, from, to);
    return p * p * (3 - 2 * p);
  }

  // Integrate a symmetric speed ramp. The fish, droplets and camera share
  // this clock, while the calligraphy and skip indicator keep real time.
  function sceneTime(elapsed) {
    if (elapsed <= breach) return elapsed;
    if (elapsed >= landing + slowMotion) return elapsed - slowMotion;
    const ramp = .95;
    const speed = (flight - ramp) / (airTime - ramp);
    const age = elapsed - breach;
    const edge = Math.min(age, airTime - age);
    const blend = Math.min(edge, ramp);
    const distance = speed * edge + (1 - speed) * blend * (1 - blend / (2 * ramp));
    return age < airTime / 2 ? breach + distance : landing - distance;
  }

  function oval(x, y, rx, ry, color, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, 2 * PI);
    ctx.fillStyle = color;
    ctx.fill();
  }

  // Time, position and heading of the snout. Angles are unwrapped so both
  // bends continue in the same direction, even when crossing the -PI seam.
  const course = [
    [-.6, -.12, .73, -.15], [0, .245, .59, -.44], [.72, .51, .39, -.28],
    [1.15, .673, .376, .25], [1.58, .763, .51, 1.58],
    [1.98, .679, .652, 2.81], [2.52, .432, .65, 3.39],
    [2.98, .286, .543, 4.54], [3.38, .357, .424, 5.98],
    [3.89, .567, .46, 6.48], [4.2, .62, .466, 5.92],
    [4.5, .64, .397, 4.94], [4.78, .63, .235, 4.62], [5, .597, -.024, 4.55],
  ];

  function hermite(a, b, m, n, p) {
    return a + (b - a) * p * p * (3 - 2 * p) + p * (1 - p) * ((1 - p) * m - p * n);
  }

  // Cubic Hermite interpolation with velocities shared across adjacent shots.
  function track(t, axis) {
    const last = course.length - 1;
    let i = 0;
    while (i < last - 1 && t > course[i + 1][0]) i++;
    const a = course[i], b = course[i + 1];
    const before = course[Math.max(i - 1, 0)], after = course[Math.min(i + 2, last)];
    const dt = b[0] - a[0], p = progress(t, a[0], b[0]);
    const m = (b[axis] - before[axis]) / (b[0] - before[0]);
    const n = (after[axis] - a[axis]) / (after[0] - a[0]);
    return hermite(a[axis], b[axis], dt * m, dt * n, p);
  }

  // Carry the velocity at impact into a decelerating turn under the surface.
  function diveVelocity(age) {
    const portrait = smooth(h / w, .95, 1.6);
    return [(.34 - .108 * portrait) / flight - .5 * age, 1.16 / flight - .58 * age];
  }

  function position(t) {
    if (t < cut) {
      // Leave room for the trailing fins in the narrow, vertical framing.
      const portrait = smooth(h / w, 1, 1.85);
      const lead = .15 * (1 - smooth(t, 0, .74))
        + .126 * (smooth(t, 3.05, 3.66) - smooth(t, 3.9, 4.62));
      return [track(t, 1) + portrait * lead, track(t, 2)];
    }
    const p = Math.min(1, (t - breach) / flight);
    const portrait = smooth(h / w, .95, 1.6);
    const age = Math.max(0, t - landing);
    const [vx, vy] = diveVelocity(age / 2);
    return [.36 + .34 * p + portrait * (.085 - .054 * p * p) + vx * age,
      surface - 1.16 * p * (1 - p) + vy * age];
  }

  function leapHeading(t) {
    const pitch = Math.atan2((2 * (t - breach + .12) / flight - 1) * h, Math.max(.34 * w, .49 * h));
    if (t <= landing) return pitch;
    const [vx, vy] = diveVelocity(t - landing);
    return pitch + (Math.atan2(vy * h, vx * w) - pitch) * smooth(t, landing, landing + .28);
  }

  // Fixed, irregular brush tips keep the grain attached to the moving stroke.
  // Build them once rather than generating fresh noise on each frame.
  function brushTip(color) {
    const tip = document.createElement('canvas');
    tip.width = tip.height = 96;
    const ink = tip.getContext('2d');
    const pixels = ink.createImageData(96, 96);
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) {
        const i = (96 * y + x) * 4;
        const r = Math.hypot(x - 48, y - 48) / 48;
        const fiber = sin(x * 37.2 + y * 41.9) * cos(x * 8.2 - y * 13.1);
        const grain = .07 * sin(x * .46) * cos(y * .32) + .11 * fiber;
        const coverage = 1 - smooth(r + grain, .68, .92);
        pixels.data[i] = color[0];
        pixels.data[i + 1] = color[1];
        pixels.data[i + 2] = color[2];
        pixels.data[i + 3] = 255 * coverage * (.82 + .18 * fiber);
      }
    }
    ink.putImageData(pixels, 0, 0);
    return tip;
  }

  const black = brushTip([28, 28, 26]);
  const red = brushTip([212, 46, 17]);

  // Each stroke follows the pen in writing order. Triples give x, y and
  // pressure on a 100-unit square, including the thin lift at the end.
  const lettering = [
    [ // 鲤
      [25,6,2, 26,10,5, 17,25,3, 5,37,.4],
      [21,19,1, 28,19,3, 40,16,4, 37,21,3, 26,35,.8],
      [12,36,1, 15,40,4, 16,64,3.3, 15,68,.6],
      [15,38,1, 28,35,2.5, 41,34,4.5, 40,45,3, 37,64,3.5],
      [17,51,.6, 26,49,2, 37,48,2.4],
      [25,36,1.5, 27,40,3.4, 26,62,2],
      [16,64,2, 27,62,2.4, 37,61,2.5],
      [7,82,1, 12,83,5.2, 28,76,3.5, 44,67,.3],
      [48,19,1, 51,24,4.1, 53,53,3.4, 52,57,.5],
      [51,21,1, 69,17,2.8, 87,15,4.8, 86,25,3.5, 82,51,4],
      [53,36,.8, 68,33,2.2, 83,32,2.6],
      [53,52,1.5, 67,50,2.3, 82,48,2.8],
      [65,19,2, 68,24,4, 67,55,3, 66,86,3.9],
      [47,70,1, 52,71,3.3, 67,67,2.5, 84,65,3.6],
      [35,89,.7, 42,91,3.9, 65,87,2.8, 88,85,4.5, 96,88,.7],
    ],
    [ // 鱼
      [40,4,1, 41,10,5.8, 29,26,4, 10,41,.3],
      [34,19,.7, 43,19,3, 66,15,5, 62,21,3.6, 48,36,1.2],
      [24,36,1, 28,41,4.7, 29,68,4, 28,74,.6],
      [28,39,.8, 49,36,2.6, 76,33,5.3, 75,45,4, 71,70,4.5],
      [30,55,.7, 48,52,2, 70,50,2.8],
      [47,37,1, 51,42,4.3, 49,68,2.7],
      [29,70,2, 49,68,2.6, 71,66,3.5],
      [8,88,.8, 16,90,4.7, 47,86,2.6, 83,84,4.8, 94,88,.6],
    ],
    [ // 炫
      [9,29,.4, 13,39,3.4, 11,48,4.2, 8,50,.8],
      [42,25,1, 42,30,4.7, 30,44,.4],
      [24,9,1, 27,14,5, 24,49,3.6, 19,72,3.4, 5,92,.3],
      [23,58,.5, 33,67,3.7, 39,76,4, 39,79,.5],
      [59,5,.5, 67,11,4.4, 69,18,4, 66,20,.4],
      [43,30,.7, 50,31,3.6, 70,27,2.6, 89,25,4.1, 95,27,.6],
      [62,30,1, 64,35,4.8, 48,55,3.6, 49,58,4, 70,54,1],
      [79,39,1, 81,44,5.3, 64,65,3.1, 45,84,4.3, 49,85,4, 86,78,1.5],
      [74,64,.4, 84,74,3.6, 92,87,5.2, 92,91,.7],
    ],
  ];

  // Interpolate both the brush's path and pressure. Cache the ink marks so
  // a frame only has to deposit the newly written part of each stroke.
  function penMarks(strokes, row) {
    const marks = [];
    for (const points of strokes) {
      for (let i = 0; i < points.length - 3; i += 3) {
        const steps = Math.ceil(2 * Math.hypot(points[i + 3] - points[i], points[i + 4] - points[i + 1]));
        for (let j = 0; j < steps; j++) {
          const p = j / steps;
          function value(axis) {
            const k = i + axis, a = points[k], b = points[k + 3];
            const m = (b - (points[k - 3] ?? a)) * .5;
            const n = ((points[k + 6] ?? b) - a) * .5;
            return hermite(a, b, m, n, p);
          }
          marks.push([value(0), value(1) + 112 * row, value(2)]);
        }
      }
      // Briefly lift the brush between strokes.
      for (let i = 0; i < 12; i++) marks.push(null);
    }
    return marks;
  }

  const letters = lettering.map(penMarks);
  const written = [0, 0, 0];
  const writingTimes = [[.28, 1.26], [1.36, 2.02], [2.13, 2.9]];

  function writeTitle(age) {
    title.style.opacity = 1 - smooth(age, airTime - .3, airTime);
    for (const [row, marks] of letters.entries()) {
      const end = Math.floor(marks.length * progress(age, ...writingTimes[row]));
      while (written[row] < end) {
        const mark = marks[written[row]++];
        if (!mark) continue;
        const [x, y, r] = mark;
        ink.globalAlpha = .52 + .16 * sin(written[row] * .68);
        ink.drawImage(black, x - r, y - r * .82, 2 * r, 1.64 * r);
      }
    }
    // The seal presses into the paper, then settles at its printed size.
    const press = smooth(age, 3.04, 3.19);
    title.style.setProperty('--seal-opacity', smooth(age, 3.07, 3.19));
    title.style.setProperty('--seal-scale', 1.68 - .75 * press + .07 * smooth(age, 3.19, 3.29));
  }

  // Vary brush pressure and ink load independently. Short passes bleed into
  // one another, while the narrow end of a fast stroke leaves paper showing.
  function stroke(tip, count, load, point) {
    const opacity = ctx.globalAlpha;
    for (let i = 0; i <= count; i++) {
      const p = i / count;
      const [x, y, radius] = point(p);
      const r = radius * (.98 + .068 * sin(i * 2.31) + .036 * cos(i * 17));
      if (r <= 0) continue;
      ctx.globalAlpha = opacity * load * (.82 + .18 * sin(i * .55));
      ctx.drawImage(tip, x - r, y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = opacity;
  }

  // The sharp edge of a tilted brush leaves a tapered line inside the wash.
  function nib(color, point) {
    ctx.beginPath();
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 44; i++) {
        const p = side < 0 ? i / 44 : 1 - i / 44;
        const pressure = side * (.94 + .085 * sin(i * 17) + .058 * cos(i * 7));
        const [x, y] = point(p, pressure);
        ctx.lineTo(x, y);
      }
    }
    ctx.fillStyle = color;
    ctx.fill();
  }

  function koi(t, x, y) {
    const leaping = t >= cut;
    const jump = progress(t, breach, landing);
    const close = smooth(t, 1.98, 3.48) - smooth(t, 3.86, 4.97);
    const size = scale * (leaping ? 1.08 - .15 * jump : 1.04 + (.8 - .26 * smooth(h / w, 1, 1.85)) * close);
    const phase = 7.5 * t + 1.1 * sin(3.12 * t) + 5 * smooth(t, 4.1, 5.15)
      - 5 * flight * jump;
    const bank = leaping ? .18 : .29 + (PI - .58) * (smooth(t, .94, 2.2) - smooth(t, 2.36, 3.65));
    const strength = leaping ? .085 + .24 * (1 - smooth(t, 5.1, 5.67)) + .32 * smooth(t, landing, submerged)
      : .41 + .13 * cos(3.5 * t) + .4 * smooth(t, 4.13, 4.7);
    const upright = cos(bank);
    const spine = [];
    let px = 0, py = 0;
    // Propagate the turn from head to tail without stretching the fish.
    for (let i = 0; i <= 116; i++) {
      const u = i / 72;
      const lag = u * .4;
      const pitch = leaping ? leapHeading(t - lag) : track(t - lag, 3);
      const a = pitch + strength * (.07 + u * u * .73) * sin(phase - u * 5.3);
      spine.push({ x: px, y: py, dx: cos(a), dy: sin(a) });
      px -= 2 * cos(a);
      py -= 2 * sin(a);
    }

    function at(index, offset, radius) {
      const i = Math.floor(index);
      const j = spine[i];
      const along = (index - i) * 2;
      return [j.x - offset * j.dy - along * j.dx, j.y + offset * j.dx - along * j.dy, radius];
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);

    // A forked tail in two strokes, with a dry tip that trails the wrist.
    for (const side of [-1, 1]) {
      const reach = 44 + side * 5 * cos(phase * .51);
      const spread = side * (32 + 7 * sin(phase - 4 + side));
      function tail(p, edge) {
        const [x, y] = at(66 + reach * p, 0);
        const fan = spread * smooth(p, 0, 1.12) + 10 * sin(phase - 7) * p * p + edge * sin(PI * p);
        // Both tips fan out from the same joint, even in a tight turn.
        return [x - fan * spine[77].dy, y + fan * spine[77].dx,
          3 + 11 * sin(PI * p) - 2.8 * p];
      }
      stroke(black, 55, .067, p => tail(p, 0));
      nib('#252320b5', (p, edge) => tail(p, side * 5 + edge * (6.4 - p * 4.6)));
      nib('#2825239c', (p, edge) => tail(p, side * 9 + edge * .78));
    }

    // Pectoral fins open briefly in the turn.
    for (const side of [-1, 1]) {
      const sway = 8 * sin(phase * .73 + side * .44);
      const spread = side * (31 + sway + 12 * sin(bank));
      stroke(black, 33, .079, p => at(17 + 21 * p, 9 * upright + spread * p,
        1 + 8 * sin(PI * p) ** .75));
      nib('#23201d80', (p, edge) => at(17 + 22 * p,
        9 * upright + spread * p + (5 * edge + 5 * side) * sin(PI * p)));
    }

    // Leave a sliver of untouched paper below the dark, broken back stroke.
    const outline = p => sin(PI * p) ** .56 * (1.38 - p);
    stroke(black, 76, .011, p => at(2 + 70 * p, 0, 5 + 31 * outline(p)));
    stroke(black, 66, .076, p => at(9 + 63 * p, -10 * upright * sin(PI * p),
      4 + 15 * outline(p)));
    nib('#1c1b19da', (p, edge) => at(10 + 63 * p,
      (-13 * upright + 10 * edge) * outline(p)));
    nib('#211f1dd1', (p, edge) => at(19 + 46 * p,
      (-17 * upright + 3.2 * edge) * outline(p)));
    nib('#fdf5dfa6', (p, edge) => at(14 + 48 * p,
      (6 * upright + 6 * edge) * outline(p)));
    stroke(red, 37, .159, p => at(2 + 25 * p, -4 * upright * sin(PI * p),
      3 + 18 * outline(p)));
    nib('#cc3615d9', (p, edge) => at(1 + 23 * p,
      (-5 * upright + 13 * edge) * outline(p)));
    stroke(red, 19, .14, p => at(17 + 17 * p, 8 * upright, 8 * sin(PI * p)));
    const [ex, ey] = at(7, -6 * upright);
    oval(ex, ey, 3.1, 3.3, '#141310');
    ctx.restore();
  }

  // Broken ovals leave gaps of dry paper between the two sides of the wake.
  function ripple(x, y, r, squash, opacity, turn = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = opacity;
    for (let i = 0; i < 3; i++) {
      const a = turn + i * 2.2;
      nib('#292a26', (p, edge) => {
        const angle = a + p * (1.95 - i * .31);
        const width = edge * scale * (1.4 + i * .45) * sin(PI * p);
        const radius = r * (1 - .012 * i + .008 * sin(5 * angle));
        return [(radius + width) * cos(angle), (radius * squash + width) * sin(angle)];
      });
    }
    ctx.restore();
  }

  function underwater(t) {
    const pan = smooth(t, -.3, 1.85) - .55 * smooth(t, 1.85, 3.3);
    const rise = smooth(t, 3.38, cut);
    const zoom = 1 + .19 * smooth(t, 1.48, 3.37) + .43 * rise;
    const width = Math.max(w * 1.14, Math.min(h * 1.78, w * 1.74)) * zoom;
    const height = Math.max(h, w * .48) * zoom;
    if (pond.naturalWidth) {
      ctx.drawImage(pond, (w - width) * pan, (h - height) * (.56 - .56 * rise), width, height);
    }
    // A soft ring remains where the fish changed course.
    for (const bend of [1.58, 2.98]) {
      const p = progress(t, bend, bend + 1.36);
      if (p === 0 || p === 1) continue;
      const [x, y] = position(bend);
      ripple(x * w, y * h, (40 + 152 * p) * scale, .33, .22 * sin(PI * p), bend);
    }
    // Follow the rings upwards into the empty paper, then open onto the lake.
    if (rise > 0) {
      ctx.fillStyle = 'rgba(251,244,228,' + rise + ')';
      ctx.fillRect(0, 0, w, h);
      const r = Math.max(w, h) * (.055 + .62 * rise ** 2);
      for (let i = 0; i < 3; i++) {
        ripple(.61 * w, h * (.12 + .15 * rise), r * (1 + .28 * i), .24 + .63 * rise,
          .3 * sin(PI * rise) / (1 + i), t * .28 + i);
      }
    }

    // Only a few ink dots drift in the fish's wake.
    for (let i = 0; i < 19; i++) {
      const born = i * .26;
      const age = t - born;
      if (age < 0 || age > 1.2) continue;
      const [x, y] = position(born);
      const r = scale * (1.8 + 1.2 * sin(i * 12));
      ctx.globalAlpha = .31 * sin(PI * age / 1.2) * (1 - rise);
      oval(x * w + 15 * scale * sin(i), y * h - age * 43 * scale, r, r, '#3d3930');
    }
    ctx.globalAlpha = 1;
  }

  function splash(age, x) {
    if (age < 0 || age >= 1.4) return;
    const fade = 1 - smooth(age, .3, 1.4);
    for (let i = 0; i < 3; i++) {
      const r = (24 + 208 * age - i * 38) * scale;
      if (r > 0) ripple(x * w, h * surface, r, .115, fade * (.63 - .14 * i), i + age * .36);
    }
    ctx.save();
    ctx.translate(x * w, h * surface);
    ctx.scale(scale, scale);
    for (let i = 1; i <= 32; i++) {
      const d = age - (i % 7) * .025;
      const vx = sin(i * 37) * (52 + i * 5);
      const vy = 240 + 190 * cos(i * 15);
      const y = d * (510 * d - vy);
      if (d < 0 || y > 0) continue;
      const r = 1 + i % 5 * 1.05;
      ctx.globalAlpha = fade * (.56 + .32 * sin(i));
      ctx.drawImage(black, vx * d - r, y - r, 2 * r, 2 * r);
    }
    ctx.restore();
  }

  function dive(t, lift) {
    const line = surface * h - lift;
    if (pond.naturalWidth) {
      const width = Math.max(w * 1.14, Math.min(h * 1.78, w * 1.74));
      // Feather the wet edge so the two paper textures meet without a seam.
      const wash = ctx.createLinearGradient(0, line - .03 * h, 0, line + .13 * h);
      wash.addColorStop(0, 'transparent');
      wash.addColorStop(1, 'black');
      ctx.save();
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-in';
      ctx.globalAlpha = smooth(t, landing, landing + .56);
      ctx.drawImage(pond, (w - width) * .74, -lift * .25, width, Math.max(h * 1.16, w * .48));
      ctx.restore();
    }
    // A few flecks drift back up the path of the diving fish.
    for (let i = 0; i < 12; i++) {
      const born = landing + .04 * i;
      const age = t - born;
      if (age < 0 || age > .6) continue;
      const [x, y] = position(born);
      const r = scale * (1.8 + 1.1 * cos(i * 15));
      ctx.globalAlpha = .38 * sin(PI * age / .6);
      oval(x * w + scale * (21 + age * 32) * sin(i * 7), y * h - lift - age * 61 * scale, r, r, '#3d3930');
    }
    ctx.globalAlpha = 1;
  }

  function draw(now) {
    start ??= now;
    const elapsed = (now - start) / 1000;
    if (elapsed >= duration) return finish();
    const t = sceneTime(elapsed);
    ctx.clearRect(0, 0, w, h);
    const [x, y] = position(t);
    if (t < cut) {
      underwater(t);
      koi(t, x * w, y * h);
    } else {
      // The lake and wake move together. The deeper wash drifts more slowly.
      const descent = smooth(t, landing, landing + .94);
      const lift = h * .62 * descent;
      intro.style.setProperty('--lake-offset', -lift + 'px');
      intro.style.setProperty('--lake-visible', 1 - smooth(t, landing + .1, landing + .72));
      intro.style.setProperty('--pullback', 1 + .29 * (1 - smooth(t, 4.72, 6.68)));
      if (descent > 0) dive(t, lift);
      ctx.save();
      ctx.translate(0, -lift);
      koi(t, x * w, y * h);
      splash(t - breach + .01, position(breach)[0]);
      splash(t - landing + .01, position(landing)[0]);
      ctx.restore();
    }
    // Let the paper show through as the view crosses the waterline.
    const glow = 1 - smooth(Math.abs(t - cut), 0, .26);
    if (glow > 0) {
      ctx.globalAlpha = glow;
      ctx.fillStyle = '#fbf4e4';
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
    if (elapsed >= breach) writeTitle(elapsed - breach);
    timer.style.strokeDashoffset = 1 - elapsed / duration;
    if (t > submerged) intro.style.opacity = 1 - smooth(t, submerged, submerged + .7);
    frame = requestAnimationFrame(draw);
  }

  function finish() {
    cancelAnimationFrame(frame);
    clearTimeout(fallback);
    intro.close();
    intro.remove();
    window.removeEventListener('resize', resize);
    window.removeEventListener('hashchange', finish);
    window.removeEventListener('pagehide', finish);
    motion.removeEventListener('change', finish);
  }

  intro.showModal();
  const fallback = setTimeout(finish, duration * 1000 + 2000);
  intro.querySelector('button').onclick = finish;
  intro.addEventListener('cancel', finish);
  window.addEventListener('resize', resize);
  window.addEventListener('hashchange', finish);
  window.addEventListener('pagehide', finish);
  motion.addEventListener('change', finish);
  resize();
  // Bound the wait on slow connections and always leave Skip available.
  Promise.race([pond.decode().catch(() => {}), new Promise(resolve => setTimeout(resolve, 800))])
    .then(() => { if (intro.open) frame = requestAnimationFrame(draw); });
})();
