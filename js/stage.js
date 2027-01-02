// The bass on the home page: one WebGL scene, loaded only there. It draws when something moves and rests otherwise.
import { WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, Color, Vector2, Vector3, Quaternion, Euler, CylinderGeometry, CircleGeometry, PlaneGeometry, MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicMaterial, DirectionalLight, PMREMGenerator, DoubleSide, NeutralToneMapping, PCFShadowMap, SRGBColorSpace, CanvasTexture, RepeatWrapping, Raycaster, Plane, GLTFLoader } from '../vendor/three/three.min.js';
import { STRINGS, STRING_NAMES } from './theory.js';

// A pose puts one point of the bass (at) on one spot of the screen (x and y, -1 to 1), so many units away, turned by three angles in degrees.
// Strings run along x from the nut at 0 to the bridge at 8.89. One set for wide screens, one for tall ones.
const WIDE = [
  { at: [7.6, 0], x: 0.42, y: 0.1, far: 12, turn: [-16, -24, -20] },  // hero
  { at: [-1.1, 0], x: 0.4, y: 0.02, far: 6.6, turn: [-14, 30, -58] },   // tuners
  { at: [1.72, 0], x: 0, y: 0.4, far: 4.7, turn: [-24, 0, 0] },         // neck
  { at: [7.5, 0], x: 0.42, y: 0, far: 6.4, turn: [-26, -34, 16] },      // pickups
  { at: [7.4, 0], x: 0.42, y: -0.04, far: 11.5, turn: [-8, 28, -78] },  // songs
  { at: [6.2, 0], x: 0.42, y: 0, far: 15, turn: [-10, -30, -62] },      // close
];
const TALL = [
  { at: [7.6, 0], x: 0.1, y: 0.58, far: 17.6, turn: [-12, -24, -62] },
  { at: [-1.1, 0], x: 0, y: 0.6, far: 8.6, turn: [-14, 24, -64] },
  { at: [1.05, 0], x: 0, y: 0.78, far: 6.8, turn: [-22, 0, 0] },
  { at: [7.5, 0], x: 0, y: 0.64, far: 10.5, turn: [-26, -26, 14] },
  { at: [7.4, 0], x: 0, y: 0.6, far: 14.5, turn: [-8, 24, -70] },
  { at: [6.2, 0], x: 0, y: 0.6, far: 20, turn: [-10, -28, -66] },
];
const GAUGE = [0.0165, 0.01335, 0.0108, 0.00825, 0.0057]; // string radii, B to G
const RAD = Math.PI / 180, SCALE = 8.89, UP = new Vector3(0, 1, 0), ACROSS = new Vector3(1, 0, 0);
const fretX = f => SCALE * (1 - 2 ** (-f / 12));
const between = f => f ? (fretX(f - 1) + fretX(f)) / 2 : -0.16;
const MOST = 1.6e6; // pixels
const smooth = t => t * t * (3 - 2 * t);

export async function stage(canvas, { file, still = false, onPluck, onTurn }) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // the shadows only change when the bass turns, see frame
  const scene = new Scene(), camera = new PerspectiveCamera(30, 1, 0.5, 60), bass = new Group();
  scene.add(bass);

  // ---- Light: a dark room with long softboxes, which draw the streaks along the lacquer
  const room = new Scene();
  room.background = new Color('#33434a');
  const box = (color, power, w, h, x, y, z) => {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power), side: DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
  };
  box('#fff4e4', 9, 14, 1.6, 0, 9, 5);
  box('#ffffff', 5, 2, 9, -10, 2, 6);
  box('#9fdcf2', 6, 3, 10, 11, 0, 1);
  box('#cfeaf2', 2.2, 12, 5, 2, -9, 5);
  box('#ffd9a6', 3, 8, 1, -4, 5, -9);
  box('#ffffff', 0.55, 24, 14, 0, 0, 14);
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.03).texture;
  pmrem.dispose();
  const sun = new DirectionalLight('#fff1dc', 2.2), fill = new DirectionalLight('#8fd0ea', 0.7);
  sun.position.set(-4, 9, 11); fill.position.set(8, -5, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 40 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.012; sun.shadow.radius = 3;
  scene.add(sun, sun.target, fill);

  // ---- The instrument
  const gltf = await new GLTFLoader().loadAsync(file);
  const model = gltf.scene, points = {};
  model.updateMatrixWorld(true);
  const lacquer = new MeshPhysicalMaterial({ color: '#b3101f', metalness: 0.32, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.1 });
  model.traverse(o => {
    if (/^(Post|Nut|Saddle|Tail)_[BEADG]$/.test(o.name)) points[o.name] = o.getWorldPosition(new Vector3());
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    if (o.material.name === 'Finish') o.material = lacquer;
    if (o.material.name === 'Metal') Object.assign(o.material, { metalness: 1, roughness: Math.min(o.material.roughness, 0.24) });
    for (const map of [o.material.map, o.material.normalMap]) if (map) map.anisotropy = 8;
  });
  bass.add(model);
  const keys = STRING_NAMES.map(n => model.getObjectByName(`Key_${n}`)), keyRest = keys.map(k => k?.quaternion.clone());

  // ---- Strings: each is three straight runs, and only the one between the nut and the bridge shakes
  const wound = document.createElement('canvas');
  wound.width = 8; wound.height = 8;
  const pen = wound.getContext('2d');
  pen.fillStyle = '#fff'; pen.fillRect(0, 0, 8, 8); pen.fillStyle = '#8d8a84'; pen.fillRect(0, 0, 8, 3);
  const strings = STRING_NAMES.map((name, s) => {
    const uniforms = { uAmp: { value: 0 }, uTime: { value: 0 }, uFrom: { value: 0 }, uGlow: { value: 0 } };
    const map = new CanvasTexture(wound);
    map.wrapS = map.wrapT = RepeatWrapping; map.repeat.set(1, 420 - s * -90);
    const run = (a, b, live) => {
      const long = a.distanceTo(b), geo = new CylinderGeometry(GAUGE[s], GAUGE[s], long, 8, live ? 90 : 1, true);
      geo.translate(0, long / 2, 0);
      const mat = new MeshStandardMaterial({ color: '#d9d4c8', metalness: 0.9, roughness: 0.34, map });
      if (live) mat.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, uniforms);
        sh.vertexShader = `uniform float uAmp, uTime, uFrom;\nvarying float vLive;\n${sh.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
          float along = clamp((position.y / ${long.toFixed(4)} - uFrom) / (1. - uFrom), 0., 1.);
          vLive = step(.0001, along);
          float bend = sin(along * 3.14159) * cos(uTime * 46.) + .35 * sin(along * 6.28318) * cos(uTime * 71.);
          transformed.x += uAmp * bend; transformed.z += uAmp * .3 * sin(along * 3.14159) * sin(uTime * 53.);`);
        sh.fragmentShader = `uniform float uGlow;\nvarying float vLive;\n${sh.fragmentShader}`.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1., .56, .08) * uGlow * vLive;');
      };
      const mesh = new Mesh(geo, mat);
      mesh.position.copy(a);
      mesh.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
      mesh.castShadow = true; mesh.frustumCulled = false;
      bass.add(mesh);
    };
    const [post, nut, saddle, tail] = ['Post', 'Nut', 'Saddle', 'Tail'].map(p => points[`${p}_${name}`]);
    run(post, nut); run(nut, saddle, true); run(saddle, tail);
    return { nut, saddle, uniforms, born: -9, power: 0, glow: 0 };
  });
  const spot = (s, f, lift = 0.045) => {
    const { nut, saddle } = strings[s], x = between(f), t = (x - nut.x) / (saddle.x - nut.x);
    return new Vector3(x, nut.y + (saddle.y - nut.y) * t, lift);
  };

  // ---- Notes on the neck: pearl for a tone, blue for the root, marigold while it sounds
  const disc = new CircleGeometry(1, 40), faces = new Map();
  const face = (label, kind) => {
    const id = `${kind}|${label}`;
    if (faces.has(id)) return faces.get(id);
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), [bg, ink, edge] = { root: ['#1f6f96', '#fff', '#fff'], now: ['#ffc42e', '#2a1d00', '#fff3cf'] }[kind] || ['#f3f7f0', '#13262f', '#f3f7f0'];
    g.fillStyle = edge; g.beginPath(); g.arc(64, 64, 64, 0, 7); g.fill();
    g.fillStyle = bg; g.beginPath(); g.arc(64, 64, 57, 0, 7); g.fill();
    g.fillStyle = ink; g.font = '700 62px Atkinson, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 64, 68);
    const map = new CanvasTexture(c); map.colorSpace = SRGBColorSpace; map.anisotropy = 8;
    const mat = new MeshBasicMaterial({ map, transparent: true, toneMapped: false });
    faces.set(id, mat);
    return mat;
  };
  let dots = [], dotsAt = -9;

  // ---- Moving
  let width = 0, height = 0, lift = 0, back = 1, poses = WIDE, aim = 0, place = 0, spin = 0, spinAim = 0, tip = 0, tipAim = 0, lean = new Vector2(), leanAim = new Vector2(), raf = 0, last = 0, moved = false, on = false, dirty = true, entered = still ? 1 : 0, clock = 0;
  const q = new Quaternion(), qa = new Quaternion(), qb = new Quaternion(), euler = new Euler(), p = new Vector3(), at = new Vector3();
  const orient = (pose, out) => out.setFromEuler(euler.set(pose.turn[0] * RAD, pose.turn[1] * RAD, pose.turn[2] * RAD, 'XYZ'));
  function lay() {
    const i = Math.min(poses.length - 2, Math.floor(place)), t = smooth(place - i), a = poses[i], b = poses[i + 1], mix = (x, y) => x + (y - x) * t;
    q.copy(orient(a, qa)).slerp(orient(b, qb), t);
    const start = 1 - (1 - entered) ** 4; // the entrance: it swings round from its side and settles
    const far = mix(a.far, b.far) * back + (1 - start) * 5;
    qa.setFromAxisAngle(UP, spin * RAD + lean.x * 0.09 - (1 - start) * 1.5); q.premultiply(qa);
    qa.setFromAxisAngle(ACROSS, tip * RAD + lean.y * 0.06); q.premultiply(qa);
    const half = Math.tan(camera.fov * RAD / 2) * far;
    at.set(mix(a.at[0], b.at[0]), mix(a.at[1], b.at[1]), 0).applyQuaternion(q);
    p.set(mix(a.x, b.x) * half * camera.aspect, (mix(a.y, b.y) + lift * Math.max(0, 1 - smooth(Math.min(1, place)))) * half, -far);
    bass.quaternion.copy(q);
    bass.position.copy(p).sub(at);
    sun.target.position.copy(p); sun.position.set(p.x - 4, p.y + 9, p.z + 11);
    sun.target.updateMatrixWorld();
  }
  // On the way to the app the bass turns flat, and its neck comes to lie exactly over the one drawn there.
  let lying = 0, flight = null; // 0 is its pose on the page, 1 is on the drawn neck
  const fade = document.createElement('canvas'), ink = fade.getContext('2d');
  fade.width = 1; fade.height = 64;
  for (let i = 0; i < 64; i++) { ink.fillStyle = `rgba(255,255,255,${smooth(1 - i / 63)})`; ink.fillRect(0, i, 1, 1); }
  // Blending of its own (5): what is already there (200 is none of this, 204 is times this one's alpha), colour and all.
  const veil = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: new CanvasTexture(fade), transparent: true, depthTest: false, depthWrite: false, toneMapped: false, blending: 5, blendSrc: 200, blendDst: 204 }));
  veil.position.z = -1; veil.renderOrder = 9; veil.visible = false;
  scene.add(veil);
  const focus = new Vector3(), goal = new Vector3(), flat = new Quaternion();
  const stringGap = f => { const x = fretX(f) / SCALE, [low, high] = [strings[0], strings[4]]; return ((high.nut.y - low.nut.y) * (1 - x) + (high.saddle.y - low.saddle.y) * x) / 4; };
  // Like a pose, it is held by one point: the part of the neck that ends in the middle of the screen. So the bass stays in view all the way.
  function lie() {
    const k = lying < 0.5 ? 4 * lying ** 3 : 1 - (2 - 2 * lying) ** 3 / 2;
    bass.scale.y = 1; veil.visible = false;
    if (!k || !flight) return;
    const { nut, y, long, gap, end } = flight.onto(), half = Math.tan(camera.fov * RAD / 2), unit = long / SCALE, away = height / 2 / half / unit, from = -p.z, far = from ** (1 - k) * away ** k;
    focus.copy(at).applyQuaternion(qa.copy(q).invert()).lerp(goal.set((width / 2 - nut) / unit, strings[2].nut.y, strings[2].nut.z), k);
    const x = p.x / (from * half) * (1 - k), up = p.y / (from * half) * (1 - k) + (1 - y / height * 2) * k;
    bass.quaternion.copy(q).slerp(flat, k);
    bass.scale.y = 1 + (gap / unit / stringGap(5) - 1) * k; // the drawn strings lie further apart
    p.set(x * far * half, up * far * half, -far);
    bass.position.copy(p).sub(focus.multiply(bass.scale).applyQuaternion(bass.quaternion));
    sun.target.position.copy(p); sun.position.set(p.x - 4, p.y + 9, p.z + 11); sun.target.updateMatrixWorld();
    // Lying down, the bass is much larger than the screen. All but its neck fades away, so it isn't seen behind the panel.
    const gone = smooth(Math.min(1, Math.max(0, (lying - 0.2) / 0.5))), edge = 130, to = end + 110;
    veil.visible = gone > 0;
    veil.scale.set(2 * half * camera.aspect, 2 * half, 1);
    veil.material.map.repeat.y = height / edge; veil.material.map.offset.y = (to * gone + (height + edge) * (1 - gone) - height) / edge;
  }
  function frame(now) {
    raf = 0;
    if (!on) return;
    if (moved) pace(now - last);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now; clock += dt;
    const ease = still ? 1 : 1 - Math.exp(-dt * 5.5), quick = still ? 1 : 1 - Math.exp(-dt * 9);
    let moving = dirty; dirty = false;
    const go = (from, to, k) => { const next = from + (to - from) * k; if (Math.abs(to - next) < 0.0004) return to; moving = true; return next; };
    place = go(place, aim, ease); spin = go(spin, spinAim, quick); tip = go(tip, tipAim, quick);
    lean.x = go(lean.x, leanAim.x, ease * 0.6); lean.y = go(lean.y, leanAim.y, ease * 0.6);
    if (flight) {
      flight.start ??= now; // the first frame can come late
      lying = flight.from + (flight.to - flight.from) * Math.min(1, Math.max(0, (now - flight.start) / flight.ms));
      moving = true;
      if (lying === 0 && flight.to === 0) flight = null;
    }
    if (entered < 1) { entered = Math.min(1, entered + dt / 1.9); moving = true; }
    const turning = moving;
    for (const s of strings) {
      const age = clock - s.born, left = age < 2.4 ? s.power * Math.exp(-age * 2.1) : 0;
      s.uniforms.uTime.value = age;
      s.uniforms.uAmp.value = still ? 0 : left * 0.05;
      s.uniforms.uGlow.value = left * s.glow * 1.5;
      if (left) moving = true;
    }
    const near = Math.max(0, 1 - Math.max(0, Math.abs(place - 2) - 0.25) * 2.5); // they belong to the neck's scene and shrink away outside it
    for (const d of dots) {
      const k = still ? 1 : Math.max(0, Math.min(1, (clock - dotsAt - d.wait) * 4)), live = clock < d.until;
      d.mesh.scale.setScalar(d.size * (1 - (1 - k) ** 3) * (live ? 1.25 : 1) * near || 0.001);
      d.mesh.material = live ? d.now : d.rest;
      if (k < 1 || live) moving = true;
    }
    if (turning) renderer.shadowMap.needsUpdate = true;
    moved = moving;
    if (moving) { lay(); lie(); renderer.render(scene, camera); wake(); }
  }
  // A slow computer gets fewer pixels, then no shadows, so listening and scrolling stay smooth.
  let slow = 0, plain = 0; // see pace
  function pace(gap) {
    slow = Math.max(0, slow + (gap > 34 ? 1 : -0.5));
    if (slow < 12 || plain > 2) return;
    slow = 0; plain++;
    if (plain === 2) sun.castShadow = false;
    width = 0; size();
  }
  const wake = () => { if (on && !raf) raf = requestAnimationFrame(frame); };
  const stir = () => { dirty = true; if (!raf) { last = performance.now() - 16; moved = false; } wake(); };

  function size() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || w === width && h === height) return;
    width = w; height = h;
    const tall = matchMedia('(max-width: 860px), (max-aspect-ratio: 19/20)').matches; // where home.css stacks the words under the bass
    poses = tall ? TALL : WIDE;
    back = tall ? 1 : Math.max(1, 1.5 / (w / h)); // a narrower window steps back, so the bass keeps to its side
    // A big screen has more pixels than a small graphics chip can fill 60 times a second, so there is a limit to them all together.
    renderer.setPixelRatio(Math.min(devicePixelRatio, w < 700 ? 2 : 1.75, Math.sqrt(MOST / (w * h))) * [1, 0.75, 0.6, 0.45][plain]);
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    stir();
  }
  const watch = new ResizeObserver(size);
  watch.observe(canvas);

  function ring(s, fret = 0, power = 1, glow = 1) {
    const x = strings[s];
    Object.assign(x, { born: clock, power, glow });
    x.uniforms.uFrom.value = fret ? (fretX(fret) - x.nut.x) / (x.saddle.x - x.nut.x) : 0;
    for (const d of dots) if (d.string === s) d.until = glow && d.fret === fret ? clock + 0.5 : 0;
    stir();
  }

  // ---- Under the pointer: which string, and which fret
  const ray = new Raycaster(), face0 = new Plane(), spotAt = new Vector3(), pointer = new Vector2();
  function touch(e) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(pointer.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
    bass.updateMatrixWorld();
    if (ray.ray.direction.dot(at.set(0, 0, 1).applyQuaternion(bass.quaternion)) > -0.12) return null; // the back is showing
    face0.setFromNormalAndCoplanarPoint(at, p.copy(bass.position));
    if (!ray.ray.intersectPlane(face0, spotAt)) return null;
    bass.worldToLocal(spotAt);
    if (spotAt.x < -0.3 || spotAt.x > SCALE) return null;
    let near = 0, gap = 9;
    strings.forEach(({ nut, saddle }, s) => { const y = nut.y + (saddle.y - nut.y) * (spotAt.x / SCALE), d = Math.abs(spotAt.y - y); if (d < gap) { gap = d; near = s; } });
    if (gap > 0.13) return null;
    let fret = 0;
    while (fret < 21 && spotAt.x > fretX(fret)) fret++;
    return { string: near, fret: spotAt.x > fretX(21) || spotAt.x < 0 ? 0 : fret, gap };
  }
  let held = null, over = -1;
  canvas.addEventListener('pointerdown', e => { if (e.button) return; held = { x: e.clientX, y: e.clientY, spin: spinAim, tip: tipAim, far: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (held) {
      const dx = e.clientX - held.x, dy = e.clientY - held.y;
      if (Math.hypot(dx, dy) > 6) held.far = true;
      if (!held.far) return;
      spinAim = held.spin + dx * 0.42; if (e.pointerType === 'mouse') tipAim = Math.max(-50, Math.min(50, held.tip + dy * 0.25));
      canvas.classList.add('turning');
      onTurn?.(spinAim); stir();
      return;
    }
    if (e.pointerType !== 'mouse') return;
    const hit = touch(e), now = hit && hit.gap < 0.06 ? hit.string : -1;
    canvas.classList.toggle('on-string', !!hit);
    if (now >= 0 && now !== over) ring(now, hit.fret, 0.35, 0); // brushing past a string moves it, without a sound
    over = now;
  });
  const drop = e => {
    canvas.classList.remove('turning');
    if (held && !held.far && e.type === 'pointerup') { const hit = touch(e); if (hit) { ring(hit.string, hit.fret); onPluck?.({ ...hit, midi: STRINGS[hit.string] + hit.fret }); } }
    held = null;
  };
  canvas.addEventListener('pointerup', drop);
  canvas.addEventListener('pointercancel', drop);
  if (!still && matchMedia('(hover: hover)').matches) addEventListener('pointermove', e => { if (!on || held) return; leanAim.set(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1); wake(); if (raf) last ||= performance.now(); }, { passive: true });

  // ---- Light and dark
  const day = matchMedia('(prefers-color-scheme: light)');
  const tint = () => {
    renderer.toneMappingExposure = day.matches ? 1.12 : 0.92;
    scene.environmentIntensity = day.matches ? 1.05 : 0.8;
    stir();
  };
  day.addEventListener('change', tint);
  tint(); size();
  await renderer.compileAsync(scene, camera);

  return {
    run(is) { if (is === on) return; on = is; if (on) { size(); stir(); } },
    // Where the page is, counted in scenes: 0 is the hero, 1.5 is halfway between the second and the third.
    // In the hero the bass scrolls away with the words (up, in screen heights), so they never run over it.
    // to: 1 lies down over the neck that onto() describes, 0 gets up again.
    fly(to, ms, onto) { flight = { from: 1 - to, to, ms, onto, start: null }; lying = 1 - to; entered = 1; stir(); },
    land() { flight = null; lying = 0; stir(); },
    go(n, up, now) { lift = up * 2; aim = Math.max(0, Math.min(poses.length - 1, n)); if (now) place = aim; stir(); },
    turn(deg) { spinAim = deg; stir(); },
    rest() { if (!spinAim && !tipAim) return; spinAim = Math.round(spinAim / 360) * 360; tipAim = 0; if (spinAim) { spin -= spinAim; spinAim = 0; } onTurn?.(0); stir(); },
    ring,
    marks(list) {
      dots.forEach(d => bass.remove(d.mesh));
      dotsAt = clock;
      dots = list.map((n, i) => {
        const rest = face(n.label, n.root ? 'root' : 'tone'), mesh = new Mesh(disc, rest);
        mesh.position.copy(spot(n.string, n.fret)).setZ(strings[n.string].nut.z + 0.055);
        mesh.renderOrder = 2; mesh.scale.setScalar(0.001);
        bass.add(mesh);
        return { mesh, rest, now: face(n.label, 'now'), string: n.string, fret: n.fret, wait: i * 0.035, until: 0, size: 0.47 * Math.abs(spot(1, n.fret).y - spot(0, n.fret).y) };
      });
      stir();
    },
    // The peg lines up with its string when that string is in tune.
    peg(pitch) {
      keys.forEach((k, s) => {
        if (!k) return;
        const off = pitch == null ? 9 : pitch - STRINGS[s];
        k.quaternion.copy(keyRest[s]);
        if (Math.abs(off) < 1) k.rotateY(Math.max(-1.4, Math.min(1.4, off * 2.8)));
      });
      stir();
    },
    shot() { lay(); renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); return canvas.toDataURL('image/webp', 0.9); },
  };
}
