// 3D preview of a sign. Bundled with esbuild into public/vendor/preview3d.js (see scripts/build-client.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import opentype from 'opentype.js';

const FONT_FILES = {
  roboto: '/vendor/fonts/roboto-latin-700-normal.woff',
  roboto_light: '/vendor/fonts/roboto-latin-300-normal.woff',
  slab: '/vendor/fonts/roboto-slab-latin-700-normal.woff',
  script: '/vendor/fonts/pacifico-latin-400-normal.woff',
};
const fontCache = new Map();
function loadFont(key) {
  const url = FONT_FILES[key] || FONT_FILES.roboto;
  if (!fontCache.has(url)) fontCache.set(url, fetch(url).then((r) => r.arrayBuffer()).then((buf) => opentype.parse(buf)));
  return fontCache.get(url);
}

// opentype path -> THREE shapes (y axis flipped).
function textShapes(font, text, size) {
  const path = font.getPath(text, 0, 0, size);
  const sp = new THREE.ShapePath();
  for (const c of path.commands) {
    if (c.type === 'M') sp.moveTo(c.x, -c.y);
    else if (c.type === 'L') sp.lineTo(c.x, -c.y);
    else if (c.type === 'Q') sp.quadraticCurveTo(c.x1, -c.y1, c.x, -c.y);
    else if (c.type === 'C') sp.bezierCurveTo(c.x1, -c.y1, c.x2, -c.y2, c.x, -c.y);
    else if (c.type === 'Z') sp.currentPath && sp.currentPath.closePath && sp.currentPath.closePath();
  }
  return sp.toShapes(false);
}

// ---- Uploaded SVG: parsed in the browser only (never inserted into the page) ----
const svgCache = new Map();
function parseSvg(text) {
  if (svgCache.has(text)) return svgCache.get(text);
  const data = new SVGLoader().parse(text);
  const shapes = [];
  for (const p of data.paths) {
    const fill = p.userData && p.userData.style && p.userData.style.fill;
    if (fill === 'none') continue;
    for (const s of SVGLoader.createShapes(p)) shapes.push(s);
  }
  if (!shapes.length) throw new Error('No filled outlines found. Convert text and strokes to outlines first.');
  if (shapes.length > 500) throw new Error('Too many pieces (max 500).');
  let area = 0, perim = 0;
  const box = new THREE.Box2();
  const ring = (pts) => { let l = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; l += a.distanceTo(b); } return l; };
  for (const s of shapes) {
    const outer = s.getPoints(12);
    area += Math.abs(THREE.ShapeUtils.area(outer));
    perim += ring(outer);
    outer.forEach((pt) => box.expandByPoint(pt));
    for (const h of s.holes) {
      const hp = h.getPoints(12);
      area -= Math.abs(THREE.ShapeUtils.area(hp));
      perim += ring(hp);
    }
  }
  const out = { shapes, box, wU: box.max.x - box.min.x, hU: box.max.y - box.min.y, areaU2: area, perimU: perim, pieces: shapes.length };
  if (!(out.wU > 0 && out.hU > 0)) throw new Error('The drawing has no size.');
  svgCache.set(text, out);
  return out;
}
export function measureSvg(text) {
  const m = parseSvg(text);
  return { wU: m.wU, hU: m.hU, areaU2: m.areaU2, perimU: m.perimU, pieces: m.pieces };
}

function label(text) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 72;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.beginPath(); g.roundRect(4, 4, 248, 64, 32); g.fill();
  g.strokeStyle = '#1e4fd8'; g.lineWidth = 3; g.stroke();
  g.fillStyle = '#10151f'; g.font = '600 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 38);
  const tex = new THREE.CanvasTexture(c);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.userData.aspect = 256 / 72;
  sp.renderOrder = 10;
  return sp;
}

// Procedural brick wall (no photo, no licensing issues).
function brickTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#b9b3a8'; g.fillRect(0, 0, 512, 512);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bw = 128, bh = 42, gap = 6;
  for (let row = 0; row * bh < 512 + bh; row++) {
    for (let col = -1; col * bw < 512 + bw; col++) {
      const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
      const l = 30 + rnd() * 12, h = 8 + rnd() * 10;
      g.fillStyle = `hsl(${h} ${45 + rnd() * 15}% ${l}%)`;
      g.fillRect(x + gap / 2, y + gap / 2, bw - gap, bh - gap);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function create(container) {
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  const ambient = new THREE.AmbientLight(0xffffff, 0.7);
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(-300, 400, 600);
  scene.add(ambient, sun);

  const brick = brickTexture();
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: brick, roughness: 1 }));
  scene.add(wall);

  let signGroup = new THREE.Group();
  let dimGroup = new THREE.Group();
  scene.add(signGroup, dimGroup);
  let box = new THREE.Box3();
  let token = 0;
  let last = null;
  let raf = 0;
  let labels = [];

  function resize() {
    const w = container.clientWidth || 600, h = container.clientHeight || 360;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(container); resize();

  function frame(view) {
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const span = Math.max(size.x, size.y, 10);
    const dist = span / (2 * Math.tan((camera.fov * Math.PI) / 360)) * 1.5 + size.z;
    controls.target.copy(centre);
    if (view === 'side') camera.position.set(centre.x + dist, centre.y, centre.z);
    else if (view === 'back') camera.position.set(centre.x, centre.y, centre.z - dist);
    else if (view === 'persp') camera.position.set(centre.x + dist * 0.55, centre.y + dist * 0.18, centre.z + dist * 0.85);
    else camera.position.set(centre.x + dist * 0.02, centre.y + dist * 0.02, centre.z + dist);
    controls.update();
    wall.scale.set(span * 3.2, span * 2.4, 1);
    wall.position.set(centre.x, centre.y, -0.2);
    brick.repeat.set((span * 3.2) / 80, (span * 2.4) / 60);
  }

  function dims(spec) {
    scene.remove(dimGroup);
    dimGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    dimGroup = new THREE.Group();
    labels = [];
    if (spec.showDims === false) return;
    const s = box.getSize(new THREE.Vector3());
    const span = Math.max(s.x, s.y, 10);
    const off = span * 0.06, z = box.max.z + 0.2;
    const mat = new THREE.LineBasicMaterial({ color: 0x1e4fd8, depthTest: false });
    const seg = (pts) => { const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat); l.renderOrder = 9; dimGroup.add(l); };
    const x0 = box.min.x, x1 = box.max.x, y0 = box.min.y, y1 = box.max.y, t = off * 0.3;
    const V = (x, y) => new THREE.Vector3(x, y, z);
    seg([V(x0, y0 - off), V(x1, y0 - off), V(x0, y0 - off - t), V(x0, y0 - off + t), V(x1, y0 - off - t), V(x1, y0 - off + t)]);
    seg([V(x0 - off, y0), V(x0 - off, y1), V(x0 - off - t, y0), V(x0 - off + t, y0), V(x0 - off - t, y1), V(x0 - off + t, y1)]);
    const w = label(`${Math.round(s.x * 10)} mm`), h = label(`${Math.round(s.y * 10)} mm`);
    w.position.set((x0 + x1) / 2, y0 - off * 1.9, z); h.position.set(x0 - off * 1.9, (y0 + y1) / 2, z);
    for (const l of [w, h]) { dimGroup.add(l); labels.push(l); }
    scene.add(dimGroup);
    const hgt = Math.max(span * 0.07, 2);
    for (const l of labels) l.scale.set(hgt * l.userData.aspect, hgt, 1);
  }

  function mats(spec) {
    const face = new THREE.MeshStandardMaterial({ color: spec.faceColor || '#f4f4f4', roughness: 0.35, metalness: 0.05, side: THREE.DoubleSide });
    const side = new THREE.MeshStandardMaterial({ color: spec.sideColor || '#b8bec6', roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide });
    if (spec.night && spec.lit) { face.emissive = new THREE.Color(spec.lightColor || '#ffffff'); face.emissiveIntensity = 1.1; }
    return { face, side };
  }

  function applyScene(spec) {
    const night = !!spec.night;
    scene.background = new THREE.Color(night ? 0x0b0f17 : 0xdfe6ee);
    ambient.intensity = night ? 0.12 : 0.7;
    sun.intensity = night ? 0.15 : 1.4;
    wall.material.color.set(night ? 0x4a4a55 : 0xffffff);
  }

  async function update(spec) {
    last = spec;
    const my = ++token;
    applyScene(spec);
    const m = mats(spec);
    const group = new THREE.Group();
    if (spec.type === 'lightbox') {
      const w = spec.widthCm || 100, h = spec.lbHeightCm || 50, d = spec.depthCm || 8;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [m.side, m.side, m.side, m.side, m.face, m.side]);
      body.position.set(w / 2, h / 2, d / 2);
      group.add(body);
    } else if (spec.svgText) {
      const meas = parseSvg(spec.svgText);
      const s = (spec.heightCm || 30) / meas.hU;
      const depth = Math.max(spec.depthCm || 5, 0.5);
      const geo = new THREE.ExtrudeGeometry(meas.shapes, { depth: depth / s, bevelEnabled: false, curveSegments: 10 });
      geo.translate(-meas.box.min.x, -meas.box.min.y, 0);
      geo.scale(s, -s, 1);
      geo.translate(0, meas.hU * s, 0);
      group.add(new THREE.Mesh(geo, [m.face, m.side]));
    } else {
      const text = (spec.text || 'AB').slice(0, 40);
      const font = await loadFont(spec.font);
      if (my !== token) return;
      const size = (spec.heightCm || 30) / 0.72; // cap height / font size for the bundled fonts
      const shapes = textShapes(font, text, size);
      const geo = new THREE.ExtrudeGeometry(shapes, { depth: Math.max(spec.depthCm || 5, 0.5), bevelEnabled: false, curveSegments: 10 });
      group.add(new THREE.Mesh(geo, [m.face, m.side]));
    }
    if (my !== token) return;
    scene.remove(signGroup);
    signGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    signGroup = group;
    scene.add(signGroup);
    box = new THREE.Box3().setFromObject(signGroup);
    dims(spec);
    if (!spec.keepCamera) frame('front');
  }

  function loop() {
    raf = requestAnimationFrame(loop);
    controls.update();
    renderer.render(scene, camera);
  }
  loop();

  return {
    update,
    view: (v) => frame(v),
    snapshot() { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png'); },
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); renderer.dispose(); container.replaceChildren(); },
    get last() { return last; },
    get size() { const s = box.getSize(new THREE.Vector3()); return { wCm: s.x, hCm: s.y }; },
  };
}
