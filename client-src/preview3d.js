// 3D preview of a sign. Bundled with esbuild into public/vendor/preview3d.js (see scripts/build-client.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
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
  if (!fontCache.has(url)) {
    fontCache.set(url, fetch(url).then((r) => r.arrayBuffer()).then((buf) => opentype.parse(buf)));
  }
  return fontCache.get(url);
}

// opentype path -> THREE shapes (y axis flipped), then extruded.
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

export function create(container) {
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  const ambient = new THREE.AmbientLight(0xffffff, 0.7);
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(-300, 400, 600);
  scene.add(ambient, sun);

  const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x8a5a48, roughness: 1 }));
  wall.position.z = -0.5;
  scene.add(wall);

  let signGroup = new THREE.Group();
  scene.add(signGroup);
  let box = new THREE.Box3();
  let token = 0; // ignore results of stale async updates
  let last = null;
  let raf = 0;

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
    const dist = span / (2 * Math.tan((camera.fov * Math.PI) / 360)) * 1.35 + size.z;
    controls.target.copy(centre);
    if (view === 'side') camera.position.set(centre.x + dist, centre.y, centre.z);
    else if (view === 'back') camera.position.set(centre.x, centre.y, centre.z - dist);
    else camera.position.set(centre.x + dist * 0.12, centre.y + dist * 0.06, centre.z + dist);
    controls.update();
    wall.scale.set(span * 3, span * 2.2, 1);
    wall.position.set(centre.x, centre.y, -1);
  }

  function mats(spec) {
    const night = !!spec.night;
    const face = new THREE.MeshStandardMaterial({ color: spec.faceColor || '#f4f4f4', roughness: 0.35, metalness: 0.05 });
    const side = new THREE.MeshStandardMaterial({ color: spec.sideColor || '#b8bec6', roughness: 0.4, metalness: 0.3 });
    if (night && spec.lit) {
      face.emissive = new THREE.Color(spec.lightColor || '#ffffff');
      face.emissiveIntensity = 1.1;
    }
    return { face, side };
  }

  function applyScene(spec) {
    const night = !!spec.night;
    scene.background = new THREE.Color(night ? 0x0b0f17 : 0xdfe6ee);
    ambient.intensity = night ? 0.12 : 0.7;
    sun.intensity = night ? 0.15 : 1.4;
    wall.material.color.set(night ? 0x2a1d19 : 0x8a5a48);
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
    } else {
      const text = (spec.text || 'AB').slice(0, 40);
      const font = await loadFont(spec.font);
      if (my !== token) return;
      const capRatio = 0.72; // cap-height / font-size for the bundled fonts
      const size = (spec.heightCm || 30) / capRatio;
      const shapes = textShapes(font, text, size);
      const depth = Math.max(spec.depthCm || 5, 0.5);
      const geo = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: 10 });
      const mesh = new THREE.Mesh(geo, [m.face, m.side]);
      group.add(mesh);
    }
    if (my !== token) return;
    scene.remove(signGroup);
    signGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    signGroup = group;
    scene.add(signGroup);
    box = new THREE.Box3().setFromObject(signGroup);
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
  };
}
