/** Sky, hills, ground and roads of the 3D city. The roads are OpenStreetMap data; the rest is illustrative. */
import * as THREE from 'three';
import { streets } from '../../data/streets';
import { PAINT, ribbon } from './gfx';
import { rnd, streetWidth } from './world';

/** A dash for lane marks and for routes that are only sketched. */
export function dashTexture() {
  const dash = document.createElement('canvas');
  dash.width = 4;
  dash.height = 64;
  const q = dash.getContext('2d')!;
  q.fillStyle = '#fff';
  q.fillRect(0, 0, 4, 30);
  const t = new THREE.CanvasTexture(dash);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 1 / 9);
  t.anisotropy = 8;
  return t;
}

function sky(scene: THREE.Scene) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `varying vec3 d;
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); vec4 h=fract(sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1,0),vec2(127.1,311.7)),dot(i+vec2(0,1),vec2(127.1,311.7)),dot(i+1.,vec2(127.1,311.7))))*43758.5); return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y); }
      void main(){ vec3 q=normalize(d); float h=max(q.y,0.); vec3 c=mix(vec3(.80,.86,.89),vec3(.36,.58,.80),pow(smoothstep(0.,.75,h),.62));
      if(q.y>.02){ vec2 u=q.xz/(q.y+.16)*1.5; float k=n(u)*.55+n(u*2.3)*.28+n(u*5.1)*.17; c=mix(c,vec3(.97,.97,.96),smoothstep(.56,.86,k)*.62*smoothstep(.02,.2,q.y)); }
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(30000, 32, 20), m);
  dome.renderOrder = -100;
  dome.frustumCulled = false;
  scene.add(dome);
  // Distant hills on the horizon.
  const pts: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= 160; i++) {
    const a = (i / 160) * Math.PI * 2;
    const h = 260 + 900 * Math.pow(rnd(Math.floor(i / 5)) * 0.5 + 0.5 * Math.abs(Math.sin(a * 3.1) * Math.cos(a * 7.3)), 1.4) + 160 * rnd(i);
    pts.push(Math.cos(a) * 21000, -60, Math.sin(a) * 21000, Math.cos(a) * 21000, h * (Math.sin(a) < 0.35 ? 1 : 0.35), Math.sin(a) * 21000);
    if (i) idx.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2, i * 2 + 1, i * 2 - 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.setIndex(idx);
  const hills = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#a7b7c1', side: THREE.DoubleSide, fog: false }));
  hills.renderOrder = -90;
  hills.frustumCulled = false;
  scene.add(hills);
  return dome;
}

/** Blends, but stays in the opaque pass, so ground paint never covers buildings or vehicles. */
export function flat(scene: THREE.Scene, g: THREE.BufferGeometry, mat: THREE.MeshStandardMaterialParameters, order: number) {
  const m = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({ roughness: 1, depthWrite: false, depthTest: false, side: THREE.DoubleSide, ...mat, ...(mat.transparent ? PAINT : {}) }),
  );
  m.receiveShadow = true;
  m.renderOrder = order;
  scene.add(m);
  return m;
}

/** Adds sky, ground and roads. Returns the sky dome, which follows the camera. */
export function buildTerrain(scene: THREE.Scene): THREE.Mesh {
  const dome = sky(scene);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#9a9b74';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = ['rgba(112,128,80,.16)', 'rgba(184,176,140,.16)', 'rgba(126,120,88,.14)'][i % 3];
    const r = 1 + rnd(i) * 9;
    g.beginPath();
    g.arc(rnd(i + 0.3) * 256, rnd(i + 0.7) * 256, r, 0, 7);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(220, 220);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  flat(scene, new THREE.PlaneGeometry(44000, 44000).rotateX(-Math.PI / 2), { map: t }, -50);

  // Built-up ground: a soft, dusty tone that follows the streets and fades into farmland.
  const U = document.createElement('canvas');
  const uw = 14000;
  const uh = 9200;
  const px = 2048 / uw;
  U.width = 2048;
  U.height = Math.round(uh * px);
  const ug = U.getContext('2d')!;
  ug.scale(px, px);
  ug.translate(uw / 2, uh / 2);
  ug.lineCap = ug.lineJoin = 'round';
  for (const [w, a] of [[300, 0.16], [210, 0.24], [130, 0.42], [70, 0.6]]) {
    ug.strokeStyle = `rgba(172,164,146,${a})`;
    ug.lineWidth = w;
    ug.beginPath();
    for (const st of streets) st.pts.forEach(([x, z], i) => (i ? ug.lineTo(x * 1000, z * 1000) : ug.moveTo(x * 1000, z * 1000)));
    ug.stroke();
  }
  const ut = new THREE.CanvasTexture(U);
  ut.colorSpace = THREE.SRGBColorSpace;
  ut.anisotropy = 8;
  flat(scene, new THREE.PlaneGeometry(uw, uh).rotateX(-Math.PI / 2), { map: ut, transparent: true }, -48.5);

  const main = streets.filter((s) => s.cls !== 'local');
  const local = streets.filter((s) => s.cls === 'local');
  const metres = (list: typeof streets) => list.map((s) => s.pts.map(([x, z]) => [x * 1000, z * 1000]));
  const M = metres(main);
  const L = metres(local);
  const w = main.map(streetWidth);
  flat(scene, ribbon(L, 7.4), { color: '#b9b2a2' }, -48);
  flat(scene, ribbon(M, (i) => w[i] + 7), { color: '#c6c0b1' }, -47);
  flat(scene, ribbon(L, 4.8), { color: '#72716d' }, -46);
  flat(scene, ribbon(M, (i) => w[i] + 0.8), { color: '#dcd8cc' }, -45);
  flat(scene, ribbon(M, (i) => w[i]), { color: '#55585b' }, -44);
  const dt = dashTexture();
  // A one-way carriageway has one dashed line between its lanes. A wide road with both directions has a median.
  const wide = M.filter((_, i) => w[i] >= 16 && !main[i].oneway);
  const narrow = M.filter((_, i) => w[i] > 8 && (w[i] < 16 || main[i].oneway));
  flat(scene, ribbon(narrow, 0.28), { color: '#f1efe6', alphaMap: dt, map: dt, transparent: true, opacity: 0.85 }, -43);
  for (const s of [-1, 1]) flat(scene, ribbon(wide, 0.25, 0, s * 4.4), { color: '#f1efe6', map: dt, transparent: true, opacity: 0.8 }, -43);
  flat(scene, ribbon(wide, 1.7), { color: '#c9c5b8' }, -42);
  flat(scene, ribbon(wide, 1.1), { color: '#7d8f5c' }, -41);
  return dome;
}
