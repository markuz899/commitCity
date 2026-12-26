import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Le facciate disegnano le finestre sulla forma "distesa" di un palazzo: ogni geometria
 * ricorda dov'era ogni punto prima di essere piegata (aFlat) e su quale lato (aFace).
 */
function remember(geometry, round = false) {
  const flat = geometry.getAttribute("position").clone();
  const face = geometry.getAttribute("normal").clone();
  if (round) {
    for (let i = 0; i < face.count; i++) {
      if (Math.abs(face.getY(i)) < 0.9) face.setY(i, 0);
    }
  }
  geometry.setAttribute("aFlat", flat);
  geometry.setAttribute("aFace", face);
  return geometry;
}

function bend(geometry, shape) {
  const spots = geometry.getAttribute("position");
  for (let i = 0; i < spots.count; i++) {
    spots.setXYZ(i, ...shape(spots.getX(i), spots.getY(i), spots.getZ(i)));
  }
  geometry.computeVertexNormals();
  return geometry;
}

const block = (detail = 1, layers = 1) =>
  remember(new THREE.BoxGeometry(1, 1, 1, detail, layers, detail).translate(0, 0.5, 0));
const drum = (layers = 1) =>
  remember(new THREE.CylinderGeometry(0.5, 0.5, 1, 36, layers).translate(0, 0.5, 0), true);
const widen = (scale) => (x, y, z) => [x * scale(y), y, z * scale(y)];

const steps = (y) => {
  if (y < 0.5) return 1;
  if (y < 0.7) return 0.76;
  if (y < 0.86) return 0.5;
  return Math.max(0.03, (0.34 * (1 - y)) / 0.14);
};

/** Forme per palazzi comuni e, dalla terza in poi, per i soli grattacieli simbolo. */
export const towerShapes = {
  body: block(),
  upper: block(),
  peak: block(),
  tube: drum(),
  twist: bend(block(6, 40), (x, y, z) => {
    const angle = y * 1.6;
    const size = 0.82 - y * 0.12;
    return [
      (x * Math.cos(angle) - z * Math.sin(angle)) * size,
      y,
      (x * Math.sin(angle) + z * Math.cos(angle)) * size,
    ];
  }),
  shard: bend(
    block(2, 24),
    widen((y) => 1.1 - y * 1.04),
  ),
  spire: bend(block(2, 60), widen(steps)),
  sail: bend(block(8, 40), (x, y, z) => {
    const depth = Math.sqrt(Math.max(0.004, 1 - y ** 2.4));
    return [x * (1 - y * 0.25), y, (z + 0.5) * depth - 0.5];
  }),
  gherkin: bend(
    drum(48),
    widen((y) => Math.max(0.03, (0.78 + 0.36 * Math.sin(y * 2.6)) * Math.sqrt(1 - y ** 5))),
  ),
  waist: bend(
    drum(40),
    widen((y) => 0.74 + 0.32 * (y - 0.6) ** 2 * 4 - y * 0.12),
  ),
};
export const LANDMARKS = ["twist", "shard", "spire", "sail", "gherkin", "waist"];
export const ROUND = new Set(["tube", "gherkin", "waist"]);

const shrub = (x, z, size) =>
  new THREE.IcosahedronGeometry(size, 2).translate(x, size * 0.8 + 0.05, z);

export const roofShapes = {
  garden: mergeGeometries([
    new THREE.BoxGeometry(0.84, 0.06, 0.84).toNonIndexed().translate(0, 0.03, 0),
    shrub(-0.24, 0.2, 0.15),
    shrub(0.22, 0.24, 0.12),
    shrub(0.18, -0.2, 0.17),
    shrub(-0.22, -0.24, 0.11),
  ]),
  antenna: mergeGeometries([
    new THREE.CylinderGeometry(0.012, 0.035, 1.5, 6).translate(0, 0.75, 0),
    new THREE.CylinderGeometry(0.07, 0.07, 0.05, 10).translate(0, 0.45, 0),
    new THREE.BoxGeometry(0.22, 0.012, 0.012).translate(0, 0.8, 0),
    new THREE.BoxGeometry(0.012, 0.012, 0.22).translate(0, 0.95, 0),
  ]),
  beacon: new THREE.SphereGeometry(0.045, 10, 8),
  balcony: mergeGeometries([
    new THREE.BoxGeometry(0.3, 0.02, 0.13).translate(0, 0, 0.065),
    new THREE.BoxGeometry(0.3, 0.09, 0.012).translate(0, 0.05, 0.125),
  ]),
  awning: new THREE.BoxGeometry(1, 0.02, 0.22).rotateX(0.42).translate(0, 0, 0.1),
};
