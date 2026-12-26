import * as THREE from "three";
import { createLook } from "./look.js";

const EYE = 0.46;
const BODY = 0.14;

/** Passeggiata in prima persona, con i muri che fermano. */
export function createWalk({ camera, canvas, onExit }) {
  const walk = { active: false, enter, exit, update, nearest, blocked, yaw: () => look.y };
  const look = new THREE.Euler(0, 0, 0, "YXZ");
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  let world = null;
  const mouse = createLook({ canvas, turn, lost: exit });

  function blocked(x, z, body = BODY) {
    if (world.street.blocks(x, z, body)) return true;
    return world.towns.some((town) => {
      const localX = x - town.group.position.x;
      return town.buildings.some((building, index) => {
        if (!town.isUp(index)) return false;
        const { kind } = town.commits[index];
        const width = kind === "care" ? 0.25 : kind === "origin" ? 1.3 : building.width;
        const depth = kind === "care" ? 0.25 : kind === "origin" ? 1.3 : building.depth;
        return (
          Math.abs(localX - building.x) < width / 2 + body &&
          Math.abs(z - building.z) < depth / 2 + body
        );
      });
    });
  }

  /** Il punto libero più vicino, cercando a cerchi sempre più larghi. */
  function freeSpot(x, z) {
    for (let ring = 0; ring < 40; ring++) {
      for (let i = 0; i < 16; i++) {
        const angle = Math.PI / 2 + (i / 16) * Math.PI * 2;
        const spot = [x + Math.cos(angle) * ring * 0.2, z + Math.sin(angle) * ring * 0.2];
        if (!blocked(...spot)) return spot;
      }
    }
    return [x, z];
  }

  /** L'edificio più vicino tra quelli che si hanno davanti, a portata di lettura. */
  function nearest() {
    camera.getWorldDirection(forward);
    let best = null;
    let closest = 0.9;
    for (const town of world.towns) {
      town.buildings.forEach(({ x, z, width, depth }, index) => {
        const dx = x + town.group.position.x - camera.position.x;
        const dz = z - camera.position.z;
        const distance = Math.hypot(
          Math.max(0, Math.abs(dx) - width / 2),
          Math.max(0, Math.abs(dz) - depth / 2),
        );
        if (distance >= closest || !town.isUp(index)) return;
        if (dx * forward.x + dz * forward.z < 0) return;
        closest = distance;
        best = { town, index };
      });
    }
    return best;
  }

  function enter(next, start) {
    world = next;
    const [x, z] = freeSpot(start.x, start.z);
    camera.position.set(x, EYE, z);
    look.set(0.12, Math.atan2(x - start.lookX, z - start.lookZ), 0);
    camera.quaternion.setFromEuler(look);
    camera.near = 0.03;
    camera.far = world.radius * 8;
    camera.fov = 68;
    walk.active = true;
    mouse.start();
  }

  function exit() {
    if (!walk.active) return;
    walk.active = false;
    mouse.stop();
    onExit();
  }

  function turn(dx, dy) {
    look.y -= dx * 0.0024;
    look.x = THREE.MathUtils.clamp(look.x - dy * 0.0024, -1.2, 1.45);
    camera.quaternion.setFromEuler(look);
  }

  function update(delta, ahead, aside, running) {
    if (!ahead && !aside) return;
    camera.getWorldDirection(forward).setY(0).normalize();
    right.crossVectors(forward, camera.up);
    const pace = delta * (running ? Math.max(6, world.radius * 0.16) : 2.6);
    const move = forward.multiplyScalar(ahead).add(right.multiplyScalar(aside)).setLength(pace);
    // Passi corti: correndo non si salta attraverso un muro.
    const steps = Math.ceil(pace / 0.1);
    for (let i = 0; i < steps; i++) {
      const { x, z } = camera.position;
      const stuck = blocked(x, z);
      const nextX = THREE.MathUtils.clamp(x + move.x / steps, -world.halfX - 10, world.halfX + 10);
      const nextZ = THREE.MathUtils.clamp(z + move.z / steps, -world.halfZ - 10, world.halfZ + 10);
      if (stuck || !blocked(nextX, z)) camera.position.x = nextX;
      if (stuck || !blocked(camera.position.x, nextZ)) camera.position.z = nextZ;
    }
  }

  return walk;
}
