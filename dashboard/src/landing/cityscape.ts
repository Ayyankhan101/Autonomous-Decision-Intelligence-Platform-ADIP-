// The city is rendered once. Only the lightweight SVG traffic layer moves.
type Point = [number, number];

export function paintCity(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const c = ctx;
  const scale = canvas.width / 1200;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  let seed = 351;
  function random() {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function path(points: Point[], color: string, width = 0) {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    if (width) {
      c.lineWidth = width;
      c.strokeStyle = color;
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
  }
  function glow(x: number, y: number, radius: number, color: string) {
    const light = c.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, color);
    light.addColorStop(1, 'transparent');
    c.fillStyle = light;
    c.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  }
  const sky = c.createLinearGradient(0, 0, 0, 840);
  sky.addColorStop(0, '#060910');
  sky.addColorStop(0.32, '#10294e');
  sky.addColorStop(0.53, '#091527');
  sky.addColorStop(1, '#05111f');
  c.fillStyle = sky;
  c.fillRect(0, 0, 1200, 840);
  glow(748, 300, 440, '#155fa494');
  for (let i = 0; i < 540; i++) {
    c.fillStyle = random() > 0.85 ? '#9fdaff78' : '#548ccb55';
    c.fillRect(random() * 1200, random() * 340, 1, 1);
  }
  // Distant ridgelines and the lights at the edge of the city.
  for (let band = 0; band < 4; band++) {
    const points: Point[] = [[0, 374]];
    for (let x = 0; x <= 1200; x += 4) {
      const y =
        235 + band * 22 + Math.sin(x * 0.019 + band) * 13 + Math.cos(x * 0.047 + band) * 5 + random() * 7;
      points.push([x, y]);
    }
    path([...points, [1200, 374]], ['#122d50', '#102846', '#0e223e', '#0a1c32'][band]);
  }
  for (let i = 0; i < 2800; i++) {
    const x = random() * 1200,
      y = 292 + random() * 85;
    c.fillStyle = random() > 0.92 ? '#ffc18096' : '#78b9ff72';
    c.fillRect(x, y, random() * 2.4, 0.75);
  }

  // Two vanishing points, with a shared ground plane for streets and towers.
  function project(u: number, v: number, height = 0): Point {
    const depth = 1 / (1 - (u + v) * 0.049);
    return [657 + (u - v) * 54 * depth, 211 + (317 - height) * depth];
  }
  const streets = [-9, -5, -2, 1, 5, 8, 11];
  for (const axis of [0, 1]) {
    for (let i = -31; i < 18; i++) {
      const major = streets.includes(i);
      const pos = (j: number, offset = 0) => (axis ? project(i + offset, j) : project(j, i + offset));
      const end = 12 - i;
      const start = -29 - i;
      const size = major ? 0.077 : 0.036;
      path(
        [pos(start, -size), pos(end, -size), pos(end, size), pos(start, size)],
        major ? '#265589' : '#152c48',
      );
      for (const side of [-1, 1]) {
        path(
          [pos(start, size * side), pos(end, size * side)],
          major ? '#559ae6' : '#30649d',
          major ? 1 : 0.55,
        );
        for (let j = start; j < end; j += 0.12 + random() * 0.33) {
          path(
            [pos(j, size * side * 0.55), pos(j + random() * 0.12, size * side * 0.55)],
            random() < 0.2 ? '#ffe4ae' : '#88d7ff',
            random() + 0.45,
          );
        }
      }
    }
  }

  function block(u: number, v: number, w: number, d: number, base: number, h: number, bright: boolean) {
    const angle = (a: number, b: number, z: number) => project(u + a * w, v + b * d, base + z);
    const front = angle(1, 1, 0),
      top = angle(1, 1, h);
    const roof = [angle(0, 0, h), angle(1, 0, h), top, angle(0, 1, h)];
    for (const left of [true, false]) {
      const edge = (t: number, z: number) => (left ? angle(t, 1, z) : angle(1, t, z));
      path([edge(0, 0), front, top, edge(0, h)], left ? '#112a47' : '#081629');
      const columns = Math.max(3, Math.floor((left ? w : d) * (u + v < -12 ? 6 : 13)));
      const color = random();
      const rows = Math.floor(h / (u + v < -12 ? 6 : h > 65 ? 4 : 3));
      const step = h / (rows + 1);
      for (let row = 1; row <= rows; row++) {
        const z = row * step;
        if (bright && row % 5 === 0) path([edge(0, z), edge(1, z)], '#549bdd8c', 0.8);
        for (let col = 0; col < columns; col++) {
          const light = random();
          if (light < 0.28) continue;
          const tint =
            light > 0.96 && color < 0.45
              ? '#ffd194'
              : light > 0.87
                ? '#b7ecff'
                : light > 0.56
                  ? '#3e89c6'
                  : '#23507b';
          const a = col / columns;
          const p = edge(a + 0.012, z);
          const q = edge(a + 0.76 / columns, z);
          path([p, q], tint, light > 0.86 ? 1.45 : 0.85);
        }
      }
      if (bright) {
        for (const k of [0, 0.5, 1]) path([edge(k, 0), edge(k, h)], '#63bafa94', 0.9);
        path([edge(0, h - 3), edge(1, h - 3)], '#92e9ff', 1.4);
      }
    }
    path(roof, bright ? '#265080' : '#19395c');
    path([...roof, roof[0]], bright ? '#88d9ff' : '#477ba8', bright ? 1.4 : 0.65);
    path([angle(0.12, 0.12, h), angle(0.12, 0.62, h), angle(0.66, 0.62, h), angle(0.66, 0.12, h)], '#102941');
    if (bright) {
      const tip = angle(0.5, 0.5, h + 18);
      path([angle(0.5, 0.5, h), tip], '#86cfff', 1);
      glow(...tip, 6, '#7cffff');
      c.fillStyle = '#edffff';
      c.fillRect(tip[0] - 1, tip[1] - 1, 2, 2);
    }
  }
  const towers = new Map([
    ['-2,-4', 236],
    ['-1,-4', 158],
    ['-3,-3', 129],
    ['0,-6', 201],
    ['-4,-1', 134],
    ['-2,-1', 104],
    ['1,-3', 143],
    ['2,-4', 88],
    ['-1,1', 106],
    ['3,-1', 98],
    ['4,-2', 63],
  ]);
  for (let row = -31; row <= 10; row++) {
    c.globalAlpha = Math.min(1, 0.42 + (row + 31) * 0.024);
    for (let u = -30; u <= 20; u++) {
      const v = row - u;
      const [x, y] = project(u + 0.5, v + 0.5);
      if (x < -70 || x > 1280 || y > 960) continue;
      const tower = towers.get([u, v].join(','));
      const split = !tower && row > -15 && random() < 0.72 ? 2 : 1;
      for (let a = 0; a < split; a++)
        for (let b = 0; b < split; b++) {
          const size = 0.78 / split;
          const h = tower ?? (7 + random() ** 3 * (row < -9 ? 90 : row < 2 ? 76 : 32)) / Math.sqrt(split);
          const i = u + 0.11 + a * size,
            j = v + 0.11 + b * size;
          const w = size * (0.6 + random() * 0.36),
            d = size * (0.55 + random() * 0.4);
          block(i, j, w, d, 0, h, !!tower);
          if (tower) block(i + 0.09, j + 0.09, w - 0.18, d - 0.18, h, h > 180 ? 31 : 10, true);
        }
    }
  }
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'screen';
  glow(692, 295, 290, '#1461a767');
  glow(960, 404, 230, '#0f73b248');
  glow(504, 523, 260, '#145fbe4d');
  c.globalCompositeOperation = 'source-over';
}
