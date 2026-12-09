// Animal heads for the pawns (owner, 2026-12-09): a player may swap the classic ball head for a
// simple animal head (Look.ANIMALS). Each head is a few plain shapes with one clear sign that reads
// on a phone: the lion's mane, the rabbit's long ears, the cow's horns, the python's coiled neck,
// the wolf's pointed ears and long snout. A head faces local +z and sits on the body's top; the
// board turns it to the camera (Board3D.frame). Look only: the server keeps each user's choice.
import * as THREE from "three";

const SCALE = 1.22;           // the heads were drawn for a ball of 0.15; the classic ball is 0.19

// a tube along a curve whose radius goes from r0 to r1 (horn, snout), closed at the thin end
function taperTube(points, r0, r1, segs = 20, radial = 12) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  const fr = curve.computeFrenetFrames(segs, false), pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs, P = curve.getPointAt(u), r = r0 + (r1 - r0) * u;
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = fr.normals[i].clone().multiplyScalar(Math.cos(a)).add(fr.binormals[i].clone().multiplyScalar(Math.sin(a)));
      pos.push(P.x + n.x * r, P.y + n.y * r, P.z + n.z * r);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial;
    idx.push(a, c, b, b, c, d);
  }
  const end = curve.getPointAt(1);
  pos.push(end.x, end.y, end.z);
  const e = pos.length / 3 - 1;
  for (let j = 0; j < radial; j++) idx.push(segs * radial + j, e, segs * radial + (j + 1) % radial);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// One template per animal: its meshes carry a role (body, light, dark, eye, cream, red, pink)
// instead of a material; each pawn gets a clone (shared geometry) with its own materials.
const TEMPLATES = {};
function template(kind) {
  if (TEMPLATES[kind]) return TEMPLATES[kind];
  const h = new THREE.Group();
  const S = r => new THREE.SphereGeometry(r, 24, 16);
  const add = (geo, role, x = 0, y = 0, z = 0, s = [1, 1, 1], rot = [0, 0, 0]) => {
    const m = new THREE.Mesh(geo);
    m.userData.role = role;
    m.position.set(x, y, z); m.scale.set(...s); m.rotation.set(...rot);
    h.add(m);
  };
  const eyes = (dx, y, z, r = 0.024) => { add(S(r), "eye", -dx, y, z); add(S(r), "eye", dx, y, z); };
  if (kind === "lion") {
    // a scalloped mane (a ring of balls) behind a round face
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      add(S(0.08), "dark", Math.cos(a) * 0.15, Math.sin(a) * 0.15 + 0.01, -0.05, [1, 1, 0.75]);
    }
    add(S(0.14), "body", 0, 0, 0.02);
    add(S(0.07), "light", 0, -0.055, 0.12, [1.25, 0.8, 0.85]);
    add(S(0.026), "eye", 0, -0.02, 0.185, [1.3, 0.8, 0.8]);
    eyes(0.055, 0.035, 0.13);
  } else if (kind === "rabbit") {
    add(S(0.15), "body", 0, -0.01, 0, [1, 0.95, 0.95]);
    for (const sx of [-1, 1]) {
      add(S(1), "body", sx * 0.06, 0.24, -0.02, [0.048, 0.14, 0.034], [0, 0, -sx * 0.16]);
      add(S(1), "light", sx * 0.061, 0.235, 0.008, [0.026, 0.105, 0.012], [0, 0, -sx * 0.16]);
    }
    add(S(0.045), "light", -0.035, -0.06, 0.12);
    add(S(0.045), "light", 0.035, -0.06, 0.12);
    add(S(0.022), "pink", 0, -0.035, 0.155);
    eyes(0.06, 0.03, 0.12);
  } else if (kind === "cow") {
    // a long face with a broad pale muzzle, ears out to the sides, horns curving out then up
    add(S(0.14), "body", 0, 0.02, -0.01, [1, 1.08, 0.95]);
    add(S(0.1), "light", 0, -0.085, 0.085, [1.15, 0.78, 0.95]);
    add(S(0.018), "eye", -0.042, -0.08, 0.175, [1, 1.3, 0.6]);
    add(S(0.018), "eye", 0.042, -0.08, 0.175, [1, 1.3, 0.6]);
    for (const sx of [-1, 1]) {
      add(taperTube([[sx * 0.105, 0.1, 0], [sx * 0.165, 0.12, 0.02], [sx * 0.205, 0.16, 0.045], [sx * 0.21, 0.205, 0.055]], 0.038, 0.012, 18, 12), "cream");
      add(S(1), "body", sx * 0.165, 0.05, -0.02, [0.075, 0.032, 0.045], [0, sx * 0.3, -sx * 0.35]);
      add(S(1), "light", sx * 0.17, 0.05, 0, [0.05, 0.02, 0.02], [0, sx * 0.3, -sx * 0.35]);
    }
    eyes(0.065, 0.055, 0.11);
  } else if (kind === "python") {
    // a coil on the body's top, a neck rising behind, a flat wedge head looking forward
    add(new THREE.TorusGeometry(0.11, 0.055, 14, 36), "body", 0, -0.1, 0, [1, 1, 1], [Math.PI / 2, 0, 0]);
    const neck = new THREE.CatmullRomCurve3([[0.1, -0.1, -0.03], [0.03, 0.02, -0.1], [0, 0.14, -0.05], [0, 0.17, 0.01]].map(p => new THREE.Vector3(...p)));
    add(new THREE.TubeGeometry(neck, 20, 0.055, 14), "body");
    add(S(0.055), "body", 0, 0.17, 0.01);
    add(S(1), "body", 0, 0.18, 0.08, [0.13, 0.07, 0.165], [-0.28, 0, 0]);
    add(S(1), "dark", 0, 0.235, 0.06, [0.07, 0.02, 0.1], [-0.28, 0, 0]);
    eyes(0.08, 0.22, 0.13);
    // a forked tongue
    add(new THREE.CylinderGeometry(0.009, 0.009, 0.07, 6), "red", 0, 0.2, 0.265, [1, 1, 1], [Math.PI / 2 - 0.25, 0, 0]);
    for (const sx of [-1, 1])
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.045, 6), "red", sx * 0.013, 0.21, 0.31, [1, 1, 1], [Math.PI / 2 - 0.25, 0, -sx * 0.5]);
  } else if (kind === "wolf") {
    // pointed upright ears and a long snout
    add(S(0.14), "body", 0, 0.01, -0.01);
    for (const sx of [-1, 1]) {
      add(new THREE.ConeGeometry(0.06, 0.15, 4), "body", sx * 0.08, 0.17, -0.03, [1, 1, 0.45], [0, Math.PI / 4, -sx * 0.2]);
      add(new THREE.ConeGeometry(0.035, 0.1, 4), "light", sx * 0.079, 0.16, -0.012, [1, 1, 0.25], [0, Math.PI / 4, -sx * 0.2]);
      add(S(1), "light", sx * 0.075, -0.06, 0.06, [0.06, 0.05, 0.06]);     // cheek fur
    }
    add(taperTube([[0, -0.02, 0.05], [0, -0.04, 0.16], [0, -0.05, 0.22]], 0.08, 0.045, 10, 16), "body");
    add(S(0.045), "body", 0, -0.05, 0.22);
    add(S(1), "light", 0, -0.085, 0.16, [0.055, 0.025, 0.07]);
    add(S(0.03), "eye", 0, -0.035, 0.26, [1.2, 0.9, 0.9]);
    for (const sx of [-1, 1]) add(S(1), "eye", sx * 0.055, 0.035, 0.115, [0.025, 0.017, 0.02], [0, 0, sx * 0.3]);
  } else return null;
  h.scale.setScalar(SCALE);
  h.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(h);
  h.userData.top = box.max.y;                     // the head's height over its centre
  return (TEMPLATES[kind] = h);
}

// A pawn's animal head in color `color`, its face and body parts in material `body` (the pawn's own,
// so a selected pawn lights up whole); `see` makes it see-through (the hunter's ghost). Returns a
// group centred where the ball's centre was, or null for the classic ball. userData.top: how far its
// top is over that centre.
export function animalHead(kind, color, body, see = {}) {
  const tpl = template(kind);
  if (!tpl) return null;
  const base = new THREE.Color(color);
  const lum = base.r * 0.3 + base.g * 0.59 + base.b * 0.11, dim = lum < 0.15;
  const M = (c, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.05, ...extra, ...see });
  const mats = {
    body,
    light: M(base.clone().lerp(new THREE.Color("#ffffff"), dim ? 0.3 : 0.5)),
    dark: M(dim ? base.clone().lerp(new THREE.Color("#ffffff"), 0.12) : base.clone().lerp(new THREE.Color("#000000"), 0.35)),
    eye: M(lum < 0.2 ? "#f4f4f4" : "#151515", { roughness: 0.2 }),
    cream: M("#efe4c8", { roughness: 0.5 }),
    red: M("#d0213a"),
    pink: M("#f28aa8"),
  };
  const h = tpl.clone();
  h.traverse(m => { if (m.isMesh) m.material = mats[m.userData.role]; });
  h.userData = { top: tpl.userData.top, animal: kind };
  return h;
}
