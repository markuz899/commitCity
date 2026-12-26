import * as THREE from "three";
import { createLook } from "./look.js";

const SIZE = 0.24;
const FLOOR = 0.4;
const DEAD_ZONE = 0.16;

function makeModel() {
  const model = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({
    color: "#e9edf0",
    roughness: 0.25,
    metalness: 0.3,
  });
  const dark = new THREE.MeshStandardMaterial({ color: "#22282d", roughness: 0.4, metalness: 0.6 });
  const blur = new THREE.MeshBasicMaterial({
    color: "#dfe8ee",
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const add = (geometry, material, x, y, z, parent = model) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = material !== blur;
    parent.add(mesh);
    return mesh;
  };
  add(new THREE.SphereGeometry(0.11, 20, 14), shell, 0, 0, 0).scale.set(0.9, 0.5, 1.5);
  add(new THREE.SphereGeometry(0.045, 14, 10), dark, 0, -0.035, -0.15);
  const rotors = [];
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const arm = add(new THREE.BoxGeometry(0.22, 0.018, 0.03), dark, x * 0.12, 0.01, z * 0.12);
      arm.rotation.y = x * z * -0.78;
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.05, 10), dark, x * 0.2, 0.03, z * 0.2);
      const rotor = new THREE.Group();
      rotor.position.set(x * 0.2, 0.062, z * 0.2);
      add(new THREE.CircleGeometry(0.12, 24).rotateX(-Math.PI / 2), blur, 0, 0, 0, rotor);
      add(new THREE.BoxGeometry(0.23, 0.004, 0.014), dark, 0, 0, 0, rotor);
      model.add(rotor);
      rotors.push(rotor);
      // Luci di navigazione: verdi davanti, rosse dietro.
      const color = z < 0 ? new THREE.Color(0.3, 5, 1.2) : new THREE.Color(6, 0.4, 0.2);
      const lamp = new THREE.MeshBasicMaterial({ color });
      add(new THREE.SphereGeometry(0.014, 8, 6), lamp, x * 0.2, -0.004, z * 0.2);
    }
  }
  return { model, rotors };
}

/** Volo libero con inerzia: tastiera e mouse, dito, oppure gamepad. */
export function createDrone({ scene, camera, canvas, onExit }) {
  const drone = { active: false, enter, exit, update, toggleView, speed: 0, height: 0 };
  const { model, rotors } = makeModel();
  model.visible = false;
  scene.add(model);

  const position = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const aim = new THREE.Euler(0, 0, 0, "YXZ");
  const push = new THREE.Vector3();
  const side = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const spot = new THREE.Vector3();
  let world = null;
  let inside = false;
  let bank = 0;
  let turning = 0;
  let padButtons = [];
  const look = createLook({ canvas, turn, lost: exit });

  function turn(dx, dy) {
    aim.y -= dx * 0.0022;
    aim.x = THREE.MathUtils.clamp(aim.x - dy * 0.0022, -1.45, 1.3);
    turning += dx * 0.004;
  }

  function hits({ x, y, z }, size = SIZE) {
    const inTree = world.ground.trees.some(
      (tree) =>
        y - size < tree.size * 1.5 && Math.hypot(x - tree.x, z - tree.z) < tree.size * 0.5 + size,
    );
    if (inTree) return true;
    return world.towns.some((town) => {
      const localX = x - town.group.position.x;
      return town.buildings.some((building, index) => {
        if (!town.isUp(index)) return false;
        const roof = 0.1 + building.height * town.growth(index);
        return (
          y - size < roof &&
          Math.abs(localX - building.x) < building.width / 2 + size &&
          Math.abs(z - building.z) < building.depth / 2 + size
        );
      });
    });
  }

  function enter(next, target) {
    world = next;
    // Decollo da dove si stava guardando, puntando verso la città.
    position.lerpVectors(target, camera.position, 0.7);
    position.y = Math.max(position.y, world.top * 0.6 + 2);
    velocity.set(0, 0, 0);
    ahead.subVectors(target, position).normalize();
    aim.set(Math.asin(ahead.y) * 0.6, Math.atan2(-ahead.x, -ahead.z), 0);
    bank = turning = 0;
    padButtons = [];
    camera.near = 0.05;
    model.visible = !inside;
    drone.active = true;
    look.start();
    placeCamera(1);
  }

  function exit() {
    if (!drone.active) return;
    drone.active = false;
    model.visible = false;
    look.stop();
    onExit();
  }

  function toggleView() {
    inside = !inside;
    model.visible = drone.active && !inside;
  }

  function readPad(delta) {
    const pad = navigator.getGamepads?.().find((item) => item?.connected);
    if (!pad) return null;
    const axis = (i) => (Math.abs(pad.axes[i] ?? 0) > DEAD_ZONE ? pad.axes[i] : 0);
    const down = pad.buttons.map(({ pressed }) => pressed);
    const tapped = (i) => down[i] && !padButtons[i];
    if (tapped(3)) toggleView();
    const leave = tapped(1);
    padButtons = down;
    turn(axis(2) * delta * 1100, axis(3) * delta * 800);
    return {
      leave,
      ahead: -axis(1),
      aside: axis(0),
      rise: (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0),
      boost: down[0],
    };
  }

  function move(delta) {
    const limitX = world.halfX + world.radius * 1.4;
    const limitZ = world.halfZ + world.radius * 1.4;
    const steps = Math.max(1, Math.ceil((velocity.length() * delta) / 0.15));
    // Se un palazzo cresce attorno al drone, lo si lascia uscire.
    const trapped = hits(position);
    for (let i = 0; i < steps; i++) {
      for (const axis of ["x", "y", "z"]) {
        spot.copy(position);
        spot[axis] += (velocity[axis] * delta) / steps;
        if (!trapped && hits(spot)) velocity[axis] *= -0.35;
        else position[axis] = spot[axis];
      }
    }
    position.x = THREE.MathUtils.clamp(position.x, -limitX, limitX);
    position.z = THREE.MathUtils.clamp(position.z, -limitZ, limitZ);
    position.y = THREE.MathUtils.clamp(position.y, FLOOR, world.top + world.radius * 1.2 + 6);
  }

  function placeCamera(blend) {
    ahead.set(0, 0, -1).applyEuler(aim);
    if (inside) {
      camera.position.copy(position);
    } else {
      // Dietro al drone, avvicinandosi se in mezzo c'è un muro.
      let back = 1.7;
      do {
        spot.copy(position).addScaledVector(ahead, -back);
        spot.y = Math.max(0.2, spot.y + back * 0.26);
        back -= 0.25;
      } while (back > 0.3 && hits(spot, 0.08));
      if (hits(spot, 0.06)) spot.copy(position);
      camera.position.lerp(spot, blend);
      if (hits(camera.position, 0.06)) camera.position.copy(spot);
    }
    camera.quaternion.setFromEuler(aim);
    camera.rotateZ(bank * 0.3);
  }

  function update(delta, seconds, keys) {
    const pad = readPad(delta);
    if (pad?.leave) {
      exit();
      return;
    }
    const mix = (name) => THREE.MathUtils.clamp(keys[name] + (pad?.[name] ?? 0), -1, 1);
    const boost = keys.boost || pad?.boost;
    const top = Math.max(6, world.radius * 0.26) * (boost ? 2.3 : 1);

    ahead.set(0, 0, -1).applyEuler(aim);
    side.set(1, 0, 0).applyAxisAngle(camera.up, aim.y);
    push.copy(ahead).multiplyScalar(mix("ahead")).addScaledVector(side, mix("aside"));
    push.y += mix("rise") * 0.8;
    if (push.length() > 1) push.normalize();
    velocity.lerp(push.multiplyScalar(top), 1 - Math.exp(-delta * 2.2));
    move(delta);

    turning *= Math.exp(-delta * 6);
    const drift = velocity.dot(side) / top;
    const lean = THREE.MathUtils.clamp(-drift * 0.55 - turning * 0.5, -0.7, 0.7);
    bank += (lean - bank) * (1 - Math.exp(-delta * 6));

    model.position.copy(position);
    // Fermo, il drone ondeggia appena.
    model.position.y += Math.sin(seconds * 2.4) * 0.012;
    model.rotation.set(aim.x * 0.25 - (velocity.dot(ahead) / top) * 0.35, aim.y, bank, "YXZ");
    rotors.forEach((rotor, i) => (rotor.rotation.y = seconds * (i % 2 ? 47 : -47)));
    placeCamera(1 - Math.exp(-delta * 9));

    drone.speed = velocity.length();
    drone.height = position.y;
    const wide = 62 + 20 * Math.min(1, drone.speed / (top * (boost ? 1 : 2.3)));
    camera.fov += (wide - camera.fov) * (1 - Math.exp(-delta * 4));
    camera.updateProjectionMatrix();
  }

  return drone;
}
