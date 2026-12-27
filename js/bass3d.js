// The bass on the Home page, built from shapes in code. Loaded only there.
import * as T from '../vendor/three/three.module.min.js';

// One unit is 10 cm. Strings run along y, with the headstock up and the low B on the left.
const NUT = 5.3, SCALE = 8.64, SADDLE = NUT - SCALE, FRETS = 22, BOARD = 0.16;
const fretY = n => NUT - SCALE * (1 - 2 ** (-n / 12));
const spread = y => 0.095 + 0.095 * (NUT - y) / SCALE; // space between strings
const half = y => 0.245 + 0.125 * (NUT - y) / (NUT - fretY(FRETS)); // half the width of the neck
const v2 = p => p.map(([x, y]) => new T.Vector2(x, y));

function smooth(points, n = 180) { // a closed curve through the points
  const c = new T.CatmullRomCurve3(points.map(([x, y]) => new T.Vector3(x, y, 0)), true, 'centripetal');
  return new T.Shape(c.getPoints(n).slice(0, -1).map(p => new T.Vector2(p.x, p.y)));
}
// Round normals where faces nearly agree, keep real edges sharp.
function soften(g, limit = 0.75) {
  const p = g.attributes.position, n = p.count, faces = [], at = new Map(), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  const key = i => `${Math.round(p.getX(i) * 2e3)},${Math.round(p.getY(i) * 2e3)},${Math.round(p.getZ(i) * 2e3)}`;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const f = b.clone().sub(a).cross(c.sub(a)); // longer for bigger faces, so they weigh more
    for (let j = 0; j < 3; j++) { const k = key(i + j); at.has(k) ? at.get(k).push(f) : at.set(k, [f]); faces.push(f); }
  }
  const out = new Float32Array(n * 3), sum = new T.Vector3(), u = new T.Vector3(), w = new T.Vector3();
  for (let i = 0; i < n; i++) {
    u.copy(faces[i]).normalize(); sum.set(0, 0, 0);
    for (const f of at.get(key(i))) if (w.copy(f).normalize().dot(u) > limit) sum.add(f);
    sum.normalize().toArray(out, i * 3);
  }
  g.setAttribute('normal', new T.BufferAttribute(out, 3));
  return g;
}
function plate(shape, depth, bevel, segments = 5) { // its front face lies at z = 0
  const g = new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: segments, curveSegments: 24 });
  g.translate(0, 0, -depth - bevel);
  return soften(g.index ? g.toNonIndexed() : g);
}
function rounded(w, h, r) {
  const s = new T.Shape(), x = w / 2, y = h / 2;
  s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
  return s;
}
function loft(rings) { // joins outlines given at several heights, with uv for the grain
  const m = rings[0].length, pos = [], uv = [], idx = [];
  rings.forEach((r, i) => r.forEach(([x, y, z], j) => { pos.push(x, y, z); uv.push(j / (m - 1), y / 3); if (i && j) { const a = (i - 1) * m + j - 1, b = a + 1, c = i * m + j - 1, d = c + 1; idx.push(a, b, c, b, d, c); } }));
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function wood(base, dark, lines, seed) {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 256; c.height = 1024;
  let r = seed; const rnd = () => (r = r * 48271 % 2147483647) / 2147483647;
  g.fillStyle = base; g.fillRect(0, 0, 256, 1024); g.strokeStyle = dark;
  for (let i = 0; i < lines; i++) {
    const x = rnd() * 256, w = (rnd() - 0.5) * 14, y = rnd() * 1024, len = 120 + rnd() * 700;
    g.globalAlpha = 0.05 + rnd() * 0.2; g.lineWidth = 0.6 + rnd() * 1.8;
    for (const o of [0, -1024]) { g.beginPath(); g.moveTo(x, y + o); g.bezierCurveTo(x + w, y + o + len * 0.3, x - w, y + o + len * 0.7, x, y + o + len); g.stroke(); }
  }
  const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// A dark studio with a few soft lamps, only seen as reflections.
function studio(renderer) {
  const s = new T.Scene(), lamp = (x, y, z, w, h, color, power) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  s.add(new T.Mesh(new T.SphereGeometry(20), new T.MeshBasicMaterial({ color: '#2a4653', side: T.BackSide })));
  lamp(-7, 7, 8, 5, 10, '#ffffff', 7); lamp(9, 2, 5, 2, 12, '#d8efff', 8); lamp(0, 12, 1, 12, 3, '#ffe9c8', 5); lamp(-10, -3, -3, 3, 9, '#9bd3ea', 4); lamp(3, -11, 6, 9, 2, '#ffdca8', 1.6);
  const p = new T.PMREMGenerator(renderer), t = p.fromScene(s, 0.02).texture;
  p.dispose();
  return t;
}

// Lets the page answer a tap or a scroll between two pieces of work.
const rest = () => new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; requestAnimationFrame(() => c.port2.postMessage(0)); });

async function build() {
  const bass = new T.Group(), add = (g, m, x = 0, y = 0, z = 0, to = bass) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; to.add(o); return o; };
  const P = o => new T.MeshPhysicalMaterial(o), S = o => new T.MeshStandardMaterial(o); // lacquer costs more to draw, so only big parts have it
  const paint = P({ color: '#1f6f98', metalness: 0.55, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.05 });
  paint.onBeforeCompile = sh => { // the front is flat, but reflects as if it were carved
    sh.vertexShader = 'varying vec3 vAt;\nvarying float vFront;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vAt = position; vFront = smoothstep(0.55, 1.0, normal.z);');
    sh.fragmentShader = 'uniform mat3 normalMatrix;\nvarying vec3 vAt;\nvarying float vFront;\n' + sh.fragmentShader.replace('#include <clearcoat_normal_fragment_begin>', `vec3 dome = normalMatrix * vec3((vAt.x + 0.05) * 0.17, (vAt.y + 1.7) * 0.085, 0.0) * vFront; normal = normalize(normal + dome);\n#include <clearcoat_normal_fragment_begin>\nclearcoatNormal = normal;`);
  };
  const guard = S({ color: '#e6eee1', roughness: 0.3 });
  const maple = S({ map: wood('#e2b877', '#9a6a35', 120, 11), roughness: 0.32 });
  await rest();
  const rose = S({ map: wood('#46291f', '#160b08', 260, 7), roughness: 0.62 });
  const steel = S({ color: '#dfe3e4', metalness: 1, roughness: 0.2, envMapIntensity: 0.7 }), brushed = S({ color: '#c3c7c8', metalness: 1, roughness: 0.4, envMapIntensity: 0.6 });
  const pearl = S({ color: '#e9f2ee', roughness: 0.18 }), black = S({ color: '#15191b', roughness: 0.42 }), bone = S({ color: '#f3ecd8', roughness: 0.4 });

  add(plate(smooth([[0, -4.35], [1.0, -4.24], [1.6, -3.78], [1.78, -3.05], [1.58, -2.2], [1.27, -1.5], [1.24, -0.8], [1.42, -0.15], [1.5, 0.42], [1.3, 0.84], [1.02, 0.72], [0.82, 0.3], [0.58, -0.06], [0.2, -0.2], [-0.2, -0.18], [-0.54, 0.02], [-0.74, 0.55], [-0.95, 1.2], [-1.28, 1.52], [-1.54, 1.2], [-1.52, 0.45], [-1.31, -0.4], [-1.3, -1.2], [-1.55, -2.1], [-1.77, -3.05], [-1.58, -3.82], [-0.98, -4.26]]), 0.24, 0.1, 10), paint);
  await rest();
  // The pickguard, cut away at one corner like the panel in the app.
  add(plate(smooth([[0.46, -0.34], [0.72, 0.02], [1.02, 0.36], [1.24, 0.3], [1.22, -0.2], [1.05, -0.8], [1.07, -1.55], [1.36, -2.25], [1.52, -3.02], [1.36, -3.6], [0.95, -3.86], [0.68, -3.5], [0.66, -3.0], [0.2, -2.96], [-0.45, -2.94], [-0.78, -2.6], [-0.82, -1.9], [-0.72, -1.3], [-0.48, -0.95], [0, -0.75]], 140), 0.022, 0.012, 2), guard, 0, 0, 0.034);

  await rest();
  const ys = Array.from({ length: 24 }, (_, i) => T.MathUtils.lerp(fretY(FRETS) - 0.14, NUT, i / 23));
  add(loft(ys.map(y => { const w = half(y); return Array.from({ length: 9 }, (_, j) => { const u = j / 4 - 1; return [u * w, y, BOARD - 0.012 * u * u]; }); })), rose);
  for (const side of [-1, 1]) add(loft(ys.map(y => { const w = side * half(y), a = [w, y, BOARD - 0.012], b = [w, y, BOARD - 0.075]; return side > 0 ? [a, b] : [b, a]; })), rose);
  add(loft([[[half(ys[0]), ys[0], BOARD - 0.012], [-half(ys[0]), ys[0], BOARD - 0.012]], [[half(ys[0]), ys[0], 0], [-half(ys[0]), ys[0], 0]]]), rose);
  const back = ys.filter(y => y > -0.6);
  add(loft(back.map(y => { const w = half(y), d = 0.17 + 0.05 * (NUT - y) / SCALE; return Array.from({ length: 21 }, (_, j) => { const a = Math.PI * j / 20; return [w * Math.cos(a), y, BOARD - 0.075 - d * Math.sin(a) ** 0.8]; }); })), maple);
  for (let f = 1; f <= FRETS; f++) {
    const y = fretY(f), wire = add(new T.CapsuleGeometry(0.013, half(y) * 2 - 0.03, 3, 8), steel, 0, y, BOARD); wire.rotation.z = Math.PI / 2;
  }
  for (const f of [3, 5, 7, 9, 12, 15, 17, 19, 21]) { const a = fretY(f - 1), b = fretY(f), y = (a + b) / 2; add(plate(rounded(half(y) * 1.36, Math.min(0.24, (a - b) * 0.55), 0.015), 0.004, 0.003, 1), pearl, 0, y, BOARD + 0.0035); }
  add(new T.BoxGeometry(half(NUT) * 2, 0.05, 0.1), bone, 0, NUT + 0.025, BOARD - 0.005);

  await rest();
  const head = plate(smooth([[0.245, 5.32], [0.27, 5.62], [0.34, 6.1], [0.36, 6.75], [0.3, 7.25], [0.02, 7.52], [-0.32, 7.42], [-0.44, 7.05], [-0.5, 6.4], [-0.53, 5.95], [-0.42, 5.66], [-0.245, 5.34], [0, 5.24]], 120), 0.1, 0.02, 3);
  const huv = head.attributes.position, uvs = []; for (let i = 0; i < huv.count; i++) uvs.push(huv.getX(i), huv.getY(i) / 3); head.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  add(head, maple, 0, 0, BOARD - 0.07);

  add(plate(rounded(1.12, 0.4, 0.09), 0.08, 0.02), black, 0, -1.52, 0.13); add(plate(rounded(1.12, 0.4, 0.09), 0.08, 0.02), black, 0, -2.5, 0.13);
  add(plate(rounded(1.02, 0.62, 0.05), 0.04, 0.012), brushed, 0, SADDLE - 0.12, 0.085);
  add(new T.BoxGeometry(1.0, 0.07, 0.14), brushed, 0, SADDLE - 0.4, 0.11);
  for (const [x, y] of [[1.02, -2.35], [1.2, -2.78], [1.22, -3.24]]) {
    add(new T.CylinderGeometry(0.1, 0.112, 0.13, 40), brushed, x, y, 0.1).rotation.x = Math.PI / 2;
    add(new T.CylinderGeometry(0.085, 0.1, 0.02, 40), steel, x, y, 0.175).rotation.x = Math.PI / 2;
  }

  await rest();
  const wound = S({ color: '#d9d2c2', metalness: 1, roughness: 0.32 });
  const strings = [], up = new T.Vector3(0, 1, 0);
  const cable = (a, b, r, m) => { const d = b.clone().sub(a), g = new T.CylinderGeometry(r, r, d.length(), 10, 72); g.translate(0, d.length() / 2, 0); const o = add(g, m, a.x, a.y, a.z); o.quaternion.setFromUnitVectors(up, d.normalize()); return o; };
  for (let s = 0; s < 5; s++) {
    const k = s - 2, r = 0.021 - s * 0.0027, live = { amp: { value: 0 }, phase: { value: 0 }, from: { value: 1 }, glow: { value: 0 } };
    const m = S({ color: '#d9d2c2', metalness: 1, roughness: 0.32 });
    m.onBeforeCompile = sh => { // a plucked string swings most in the middle of its free part
      sh.uniforms.amp = live.amp; sh.uniforms.phase = live.phase; sh.uniforms.upto = live.from; sh.uniforms.glow = live.glow;
      sh.vertexShader = 'uniform float amp, phase, upto;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n float u = clamp((1.0 - uv.y) / upto, 0.0, 1.0); transformed.x += amp * sin(3.14159 * u) * cos(phase);`.replace('(1.0 - uv.y)', 'uv.y'));
      sh.fragmentShader = 'uniform float glow;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.0, 0.55, 0.03) * glow;');
    };
    const low = new T.Vector3(k * spread(SADDLE), SADDLE, 0.235), top = new T.Vector3(k * spread(NUT), NUT + 0.02, BOARD + 0.055 + r);
    const post = new T.Vector3(-0.3 + s * 0.075, 5.82 + s * 0.335, BOARD + 0.02);
    cable(low, top, r, m).userData.moves = true; cable(top, post, r, wound); cable(new T.Vector3(low.x, SADDLE - 0.38, 0.15), low, r, steel);
    add(new T.CylinderGeometry(0.075, 0.075, 0.13, 24), brushed, low.x, SADDLE, 0.16).rotation.z = Math.PI / 2;
    add(new T.CylinderGeometry(0.052, 0.06, 0.17, 28), steel, post.x, post.y, BOARD - 0.01).rotation.x = Math.PI / 2;
    add(new T.CylinderGeometry(0.1, 0.1, 0.02, 32), brushed, post.x, post.y, BOARD - 0.062).rotation.x = Math.PI / 2;
    const out = -0.74, stem = add(new T.CylinderGeometry(0.022, 0.022, post.x - out, 12), steel, (post.x + out) / 2, post.y, BOARD - 0.24); stem.rotation.z = Math.PI / 2;
    const key = new T.Group(); key.position.set(out, post.y, BOARD - 0.24); bass.add(key);
    add(plate(smooth([[0.02, -0.05], [-0.06, -0.1], [-0.2, -0.125], [-0.27, 0], [-0.2, 0.125], [-0.06, 0.1], [0.02, 0.05]], 40), 0.02, 0.014, 3), steel, 0, 0, 0.024, key);
    strings.push({ live, key, turn: 0, low, top, energy: 0 });
  }
  await rest();
  weld(bass);
  return { bass, strings };
}
// Joins the parts that never move into one shape per material: far fewer things to draw each frame.
function weld(bass) {
  const by = new Map();
  for (const o of [...bass.children]) if (o.isMesh && !o.userData.moves) { by.has(o.material) ? by.get(o.material).push(o) : by.set(o.material, [o]); bass.remove(o); }
  for (const [material, list] of by) {
    const parts = list.map(o => { o.updateMatrix(); return (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry).applyMatrix4(o.matrix); }), g = new T.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
      const all = new Float32Array(parts.reduce((n, p) => n + p.attributes.position.count, 0) * size);
      let at = 0;
      for (const p of parts) { if (p.attributes[name]) all.set(p.attributes[name].array, at); at += p.attributes.position.count * size; }
      g.setAttribute(name, new T.BufferAttribute(all, size));
    }
    const o = new T.Mesh(g, material); o.castShadow = o.receiveShadow = true; bass.add(o);
  }
}

// Where the bass is at each stop on the page: which point of it is in view, how it's turned, how far, and where on the screen.
const STOPS = {
  hero: { wide: { at: [0, -0.6, 0], turn: [-0.24, -0.5, -0.56], far: 17.5, to: [0.4, -0.16] }, tall: { at: [0, -0.6, 0], turn: [-0.2, -0.42, -0.42], far: 24, to: [0.08, 0.3] } },
  status: { wide: { at: [0, 0.6, 0], turn: [0.1, 0.75, -1.25], far: 27, to: [0.1, 0.42] }, tall: { at: [0, 0, 0], turn: [0.1, 0.5, -1.0], far: 30, to: [0, 0.62] } },
  neck: { wide: { at: [0, 3.3, 0.1], turn: [-0.62, 0.42, -0.95], far: 9.5, to: [0.42, 0.04] }, tall: { at: [0, 3.4, 0.1], turn: [-0.5, 0.3, -0.8], far: 11, to: [0, 0.42] } },
  groove: { wide: { at: [0.1, -2.1, 0.1], turn: [-0.5, -0.55, 0.42], far: 10.5, to: [-0.42, 0] }, tall: { at: [0.1, -2.1, 0.1], turn: [-0.42, -0.4, 0.3], far: 13, to: [0, 0.42] } },
  songs: { wide: { at: [0, 0.7, 0], turn: [-0.1, 0.62, 0.28], far: 21, to: [0.42, 0] }, tall: { at: [0, 0.6, 0], turn: [-0.1, 0.6, 0.5], far: 27, to: [0, 0.42] } },
  tune: { wide: { at: [-0.1, 6.4, 0], turn: [-0.3, -0.62, -0.32], far: 8.5, to: [-0.4, 0] }, tall: { at: [-0.1, 6.4, 0], turn: [-0.25, -0.5, -0.25], far: 10.5, to: [0, 0.4] } },
  end: { wide: { at: [0, 0.8, 0], turn: [-0.12, -0.25, -1.5], far: 25, to: [0, 0.4] }, tall: { at: [0, 0.8, 0], turn: [-0.12, -0.25, -1.1], far: 32, to: [0, 0.5] } },
};
const LIGHT = new T.Vector3(-5, 6, 9);
const flat = p => [...p.at, ...p.turn, p.far, ...p.to];

export async function mount(canvas, { still, onPluck }) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.toneMapping = T.NeutralToneMapping; renderer.toneMappingExposure = 0.95;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(24, 1, 0.5, 80), { bass, strings } = await build(), stage = new T.Group();
  await rest();
  scene.environment = studio(renderer); scene.environmentIntensity = 0.9;
  const sun = new T.DirectionalLight('#fff3df', 1.4); sun.position.set(-5, 6, 9); scene.add(sun);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.radius = 4; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.012;
  stage.add(bass); scene.add(stage);
  await renderer.compileAsync(scene, camera); // the graphics card gets ready while the page stays free

  let w = 0, h = 0, now = flat(STOPS.hero.wide), aim = now, first = true, on = false, frame = 0, last = 0, calm = false, nudge = [0, 0], lean = [0, 0];
  let fine = 1, slow = 0, frames = 0; // draws less finely on a device that can't keep up
  const size = () => {
    if (!canvas.clientWidth) return;
    w = canvas.clientWidth; h = canvas.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, w < 861 ? 1.75 : 1.5) * fine); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); wake();
  };
  // `stop` is a place between two named stops: { from, to, part }
  let stop = { from: 'hero', to: 'hero', part: 0 };
  function target() {
    const kind = w / h > 1 ? 'wide' : 'tall', a = flat(STOPS[stop.from][kind]), b = flat(STOPS[stop.to][kind]), e = stop.part * stop.part * (3 - 2 * stop.part);
    return a.map((x, i) => x + (b[i] - x) * e);
  }
  const R = new T.Quaternion(), E = new T.Euler(), at = new T.Vector3();
  function place(t) {
    const [ax, ay, az, rx, ry, rz, far, sx, sy] = now, sway = still() ? 0 : 1;
    E.set(rx + lean[1] * 0.08 + sway * Math.sin(t * 0.55) * 0.02, ry + lean[0] * 0.14 + sway * Math.sin(t * 0.4) * 0.05, rz + sway * Math.sin(t * 0.33) * 0.012);
    R.setFromEuler(E); at.set(ax, ay, az).applyQuaternion(R);
    const tall = far * Math.tan(T.MathUtils.degToRad(camera.fov / 2));
    stage.quaternion.copy(R); stage.position.set(sx * tall * camera.aspect - at.x, sy * tall - at.y, -at.z);
    camera.position.set(0, 0, far);
    const reach = Math.min(6.5, far * 0.36), eye = sun.shadow.camera; // sharp shadows up close, whole ones from afar
    sun.target.position.set(sx * tall * camera.aspect, sy * tall, 0); sun.target.updateMatrixWorld(); sun.position.copy(sun.target.position).add(LIGHT);
    if (Math.abs(eye.right - reach) > 0.01) { eye.left = eye.bottom = -reach; eye.right = eye.top = reach; eye.near = 1; eye.far = 26; eye.updateProjectionMatrix(); }
  }
  function draw(ms) {
    frame = 0;
    if (calm && ms - last < 30) return wake(); // only floating: half the frames look the same and spare the battery
    const dt = Math.min(0.05, (ms - last) / 1000 || 0.016), t = ms / 1000, gap = ms - last; last = ms;
    if (gap < 250 && ++frames > 20) { // the first frames are always slow
      slow += (gap - slow) * 0.06;
      if (slow > (calm ? 45 : 24) && fine > 0.7) { fine -= 0.15; slow = 0; frames = 0; size(); }
    }
    aim = target();
    const pull = first || still() ? 1 : 1 - Math.exp(-dt * 5.5);
    let moving = 0;
    now = now.map((x, i) => { const d = aim[i] - x; moving = Math.max(moving, Math.abs(d)); return x + d * pull; });
    lean = lean.map((x, i) => x + (nudge[i] - x) * (1 - Math.exp(-dt * 4)));
    for (const s of strings) {
      s.energy *= Math.exp(-dt * 2.4); if (s.energy < 0.01) s.energy = 0;
      s.live.amp.value = still() ? 0 : s.energy * 0.05; s.live.phase.value = t * 92; s.live.glow.value = s.energy * 0.9;
      s.key.rotation.x += (s.turn - s.key.rotation.x) * (1 - Math.exp(-dt * 8));
    }
    place(t); renderer.render(scene, camera); first = false;
    calm = moving < 0.01 && !strings.some(s => s.energy) && Math.hypot(nudge[0] - lean[0], nudge[1] - lean[1]) < 0.02;
    if (on && (!still() || moving > 0.002 || strings.some(s => s.energy))) wake();
  }
  const wake = () => { if (on && !frame) frame = requestAnimationFrame(draw); };

  function pluck(string, fret = 0) {
    const s = strings[string]; if (!s) return;
    s.energy = 1; s.live.from.value = 2 ** (-fret / 12); wake();
  }
  // Which string and fret is under a point on the screen, or null.
  const ray = new T.Raycaster(), spot = new T.Vector2();
  function hit(x, y) {
    const r = canvas.getBoundingClientRect();
    spot.set((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2); ray.setFromCamera(spot, camera); stage.updateMatrixWorld();
    const inv = stage.matrixWorld.clone().invert(), o = ray.ray.origin.clone().applyMatrix4(inv), d = ray.ray.direction.clone().transformDirection(inv), k = (BOARD + 0.05 - o.z) / d.z;
    if (d.z > 0) return null; // seen from behind
    const p = o.addScaledVector(d, k);
    if (p.y < SADDLE - 0.1 || p.y > NUT + 0.2) return null;
    const s = Math.round(p.x / spread(p.y) + 2);
    if (s < 0 || s > 4) return null;
    let fret = 0; while (fret < FRETS && p.y < fretY(fret)) fret++;
    return { string: s, fret: p.y < fretY(FRETS) ? 0 : fret }; // over the body you pluck the open string
  }
  canvas.addEventListener('click', e => { const p = hit(e.clientX, e.clientY); if (p) { pluck(p.string, p.fret); onPluck(p); } });
  canvas.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; canvas.style.cursor = hit(e.clientX, e.clientY) ? 'pointer' : ''; });
  addEventListener('pointermove', e => { if (on && e.pointerType === 'mouse' && !still()) { nudge = [e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1]; wake(); } }, { passive: true });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); on = false; canvas.classList.remove('ready'); });
  canvas.addEventListener('webglcontextrestored', () => { on = true; wake(); canvas.classList.add('ready'); });
  new ResizeObserver(size).observe(canvas); size();
  return {
    go(from, to, part) { stop = { from, to, part }; wake(); },
    run(is) { on = is; if (is) { last = performance.now(); wake(); } else { cancelAnimationFrame(frame); frame = 0; } },
    pluck, hit, turn(string, by) { strings.forEach((s, i) => { s.turn = i === string ? by : 0; }); wake(); },
    snap() { first = true; draw(performance.now()); }, renderer,
  };
}
