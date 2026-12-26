import * as THREE from "three";
import { LOT } from "./layout.js";

const BUGS = 10;
const REACH = 0.55;
const FEAR = 2.4;
const AXES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function makeBug() {
  const bug = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({
    color: "#5fd13a",
    emissive: "#3fae1c",
    emissiveIntensity: 0.9,
    roughness: 0.25,
    metalness: 0.4,
  });
  const dark = new THREE.MeshStandardMaterial({ color: "#16210f", roughness: 0.6 });
  const add = (geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    bug.add(mesh);
    return mesh;
  };
  add(new THREE.SphereGeometry(0.11, 14, 10), shell, 0, 0.1, 0).scale.set(1, 0.7, 1.35);
  add(new THREE.SphereGeometry(0.065, 12, 8), dark, 0, 0.1, 0.16);
  add(new THREE.BoxGeometry(0.012, 0.08, 0.27), dark, 0, 0.145, -0.01);
  const legs = [];
  for (const side of [-1, 1]) {
    for (const z of [-0.09, 0, 0.09]) {
      const leg = add(new THREE.BoxGeometry(0.13, 0.014, 0.014), dark, side * 0.13, 0.05, z);
      leg.rotation.z = side * -0.45;
      legs.push(leg);
    }
  }
  // Un raggio di luce lo rende visibile da lontano, sopra i tetti.
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 26, 6, 1, true).translate(0, 13, 0),
    new THREE.MeshBasicMaterial({
      color: "#8dff5a",
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );
  bug.add(beam);
  return { bug, legs };
}

/** Caccia al bug: ogni insetto nasce accanto a una vera correzione. */
export function createHunt({ world, blocked, from }) {
  const group = new THREE.Group();
  const nearest = world.towns
    .flatMap((town) =>
      town.commits.flatMap(({ kind }, index) => {
        if (kind !== "fix") return [];
        const { x, z } = town.buildings[index];
        return [{ town, index, x: x + town.group.position.x + LOT / 2, z: z + LOT / 2 }];
      }),
    )
    .map((spot) => ({ ...spot, away: Math.hypot(spot.x - from.x, spot.z - from.z) }))
    .sort((a, b) => a.away - b.away);
  // Tra i più vicini, ma sparsi: uno ogni tre quando ce ne sono abbastanza.
  const stride = Math.max(1, Math.min(3, Math.floor(nearest.length / BUGS)));
  const bugs = nearest
    .filter((_, i) => i % stride === 0)
    .slice(0, BUGS)
    .map((spot) => {
      const { bug, legs } = makeBug();
      bug.position.set(spot.x, 0.1, spot.z);
      group.add(bug);
      return { ...spot, bug, legs, axis: AXES[0], wait: 0 };
    });
  const total = bugs.length;

  function chooseAxis(item, player, scared) {
    const { x, z } = item.bug.position;
    const open = AXES.filter(([ax, az]) => !blocked(x + ax * 0.3, z + az * 0.3, 0.08));
    if (!open.length) return;
    const flight = ([ax, az]) => ax * (x - player.x) + az * (z - player.z);
    item.axis = scared
      ? open.reduce((best, axis) => (flight(axis) > flight(best) ? axis : best))
      : open[Math.floor(Math.random() * open.length)];
  }

  return {
    group,
    total,
    left: () => bugs.length,
    /** Muove gli insetti; restituisce quello preso in questo istante, se c'è. */
    update(delta, seconds, player) {
      let caught = null;
      for (const item of bugs) {
        const { bug, legs } = item;
        const away = Math.hypot(bug.position.x - player.x, bug.position.z - player.z);
        if (away < REACH) caught = item;
        const scared = away < FEAR;
        item.wait -= delta;
        const pace = (scared ? 1.9 : 0.55) * delta;
        const nextX = bug.position.x + item.axis[0] * pace;
        const nextZ = bug.position.z + item.axis[1] * pace;
        const edge = world.radius + 8;
        const outside = Math.max(Math.abs(nextX), Math.abs(nextZ)) > edge;
        if (item.wait <= 0 || outside || blocked(nextX, nextZ, 0.08)) {
          item.wait = scared ? 0.35 : 1.5 + Math.random() * 2;
          chooseAxis(item, player, scared && !outside);
        } else {
          bug.position.x = nextX;
          bug.position.z = nextZ;
        }
        bug.rotation.y = Math.atan2(item.axis[0], item.axis[1]);
        legs.forEach((leg, i) => {
          leg.rotation.y = Math.sin(seconds * (scared ? 38 : 16) + i * 2.1) * 0.45;
        });
      }
      if (caught) {
        bugs.splice(bugs.indexOf(caught), 1);
        caught.bug.removeFromParent();
      }
      return caught;
    },
    /** Distanza e direzione, rispetto allo sguardo, dell'insetto più vicino. */
    guide(player, yaw) {
      let best = null;
      for (const { bug } of bugs) {
        const dx = bug.position.x - player.x;
        const dz = bug.position.z - player.z;
        const distance = Math.hypot(dx, dz);
        if (!best || distance < best.distance) {
          best = { distance, angle: yaw - Math.atan2(-dx, -dz) };
        }
      }
      return best;
    },
  };
}
