import * as THREE from "three";

const PACKETS = 48;
const PUFFS = 14;
const CONTAINERS = 7;
const GATES = [
  { name: "build", at: 0.22 },
  { name: "test", at: 0.5 },
  { name: "deploy", at: 0.78 },
];
const WAITING = "#8fa0a8";
const RUNNING = "#f2b134";
const PASSED = "#3fbf74";
const FAILED = "#e5484d";

const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
/** Più luminoso del bianco: è ciò che fa scattare l'alone. */
const bright = (color, power = 2.2) => new THREE.Color(color).multiplyScalar(power);
const glow = (color) => new THREE.MeshBasicMaterial({ color: bright(color) });

function smokeTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext("2d");
  const fade = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, "rgb(255 255 255 / 0.9)");
  fade.addColorStop(0.5, "rgb(255 255 255 / 0.35)");
  fade.addColorStop(1, "rgb(255 255 255 / 0)");
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function makeCloud(size, material) {
  const cloud = new THREE.Group();
  for (const [x, y, z, scale] of [
    [0, 0.12, 0, 0.62],
    [-0.62, 0, 0.05, 0.42],
    [0.62, 0.02, -0.05, 0.46],
    [-0.25, 0.06, 0.32, 0.4],
    [0.3, 0, 0.34, 0.36],
    [0.05, 0, -0.36, 0.4],
  ]) {
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(scale, 5), material);
    puff.position.set(x, y, z);
    puff.scale.y = 0.7;
    cloud.add(puff);
  }
  cloud.scale.setScalar(size);
  return cloud;
}

/** L'ecosistema git: cloud "origin", push, pipeline, rami tra quartieri e gru. */
export function createLife({ towns, halfX, halfZ, radius, top }) {
  const group = new THREE.Group();
  const cloudMaterial = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1 });
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const labels = [];

  const size = Math.max(3.5, radius * 0.2);
  const origin = new THREE.Vector3(-halfX * 0.75, top + radius * 0.42 + 2, -halfZ * 0.95);
  const cloud = makeCloud(size, cloudMaterial);
  cloud.position.copy(origin);
  group.add(cloud);
  labels.push({ text: "origin", x: origin.x, y: origin.y - size * 0.15, z: origin.z });

  const drifting = [0.1, 0.35, 0.6, 0.85].map((phase, i) => {
    const puff = makeCloud(size * (0.35 + (i % 3) * 0.1), cloudMaterial);
    const side = i % 2 ? 1 : -1;
    puff.position.set(0, origin.y + size * (0.7 + i * 0.35), side * halfZ * (0.7 + i * 0.25));
    group.add(puff);
    return { puff, phase };
  });

  // Push: pacchetti che salgono dagli edifici alla cloud.
  const packetMesh = new THREE.InstancedMesh(box(1, 1, 1), glow("#ff7a45"), PACKETS);
  packetMesh.frustumCulled = false;
  group.add(packetMesh);
  const packets = [];
  const packetSize = Math.max(0.28, radius * 0.009);
  let nextPush = 0;

  function push(town, index) {
    if (packets.length >= PACKETS) return;
    const { x, z, height } = town.buildings[index];
    const from = new THREE.Vector3(x + town.group.position.x, height, z + town.group.position.z);
    packets.push({ from, t: 0 });
  }

  // Rami: archi tra quartieri modificati negli stessi commit.
  const branches = [];
  for (const town of towns) {
    const byName = new Map(town.districts.map((district) => [district.name, district]));
    const strongest = town.links?.[0]?.count ?? 1;
    for (const { between, count } of town.links ?? []) {
      const [a, b] = between.map((name) => byName.get(name));
      if (!a || !b) continue;
      const shift = town.group.position.x;
      const gap = Math.hypot(a.x - b.x, a.z - b.z);
      const peak = Math.max(a.top, b.top) + gap * 0.3 + 1;
      const curve = new THREE.CubicBezierCurve3(
        new THREE.Vector3(a.x + shift, a.top * 0.6, a.z),
        new THREE.Vector3(a.x + shift, peak, a.z),
        new THREE.Vector3(b.x + shift, peak, b.z),
        new THREE.Vector3(b.x + shift, b.top * 0.6, b.z),
      );
      const thickness = (0.03 + 0.05 * (count / strongest)) * Math.max(1, radius / 22);
      const line = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 40, thickness, 6),
        new THREE.MeshBasicMaterial({ color: "#7c5cff", transparent: true, opacity: 0.55 }),
      );
      const pulse = new THREE.Mesh(new THREE.SphereGeometry(thickness * 3, 10, 8), glow("#c9bbff"));
      group.add(line, pulse);
      branches.push({ town, a, b, curve, line, pulse, phase: branches.length * 0.37 });
    }
  }

  // Pipeline: un nastro con tre stazioni, a destra della città o davanti alla sfida.
  const length = Math.min(46, Math.max(15, radius * 1.15));
  const unit = length / 20;
  const line = new THREE.Group();
  if (towns.length === 1) {
    line.position.set(halfX + 2.5 + unit, 0, 0);
    line.rotation.y = Math.PI / 2;
  } else {
    line.position.set(0, 0, halfZ + 2.5 + unit);
  }
  line.updateMatrixWorld();
  group.add(line);
  const frame = new THREE.MeshStandardMaterial({
    color: "#4d5a63",
    roughness: 0.4,
    metalness: 0.7,
  });
  const solid = (geometry, x, y, z = 0) => {
    const mesh = new THREE.Mesh(geometry, frame);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    line.add(mesh);
  };
  solid(box(length, 0.16 * unit, 1.1 * unit), 0, 0.6 * unit);
  for (let i = 0; i <= 6; i++) {
    solid(box(0.16 * unit, 0.6 * unit, 0.8 * unit), (i / 6 - 0.5) * length * 0.96, 0.3 * unit);
  }
  const lamps = GATES.map(({ name, at }) => {
    const x = (at - 0.5) * length;
    solid(box(0.3 * unit, 2 * unit, 0.2 * unit), x, unit, 0.75 * unit);
    solid(box(0.3 * unit, 2 * unit, 0.2 * unit), x, unit, -0.75 * unit);
    solid(box(0.5 * unit, 0.3 * unit, 1.8 * unit), x, 2.1 * unit);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.24 * unit, 12, 8), glow(PASSED));
    lamp.position.set(x, 2.45 * unit, 0);
    line.add(lamp);
    const sign = line.localToWorld(new THREE.Vector3(x, 3 * unit, 0));
    labels.push({ text: name, x: sign.x, y: sign.y, z: sign.z });
    return lamp;
  });
  const containers = Array.from({ length: CONTAINERS }, (_, i) => {
    const mesh = new THREE.Mesh(
      box(1.15 * unit, 0.7 * unit, 0.75 * unit),
      new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.35 }),
    );
    mesh.castShadow = true;
    line.add(mesh);
    return { mesh, progress: (i / CONTAINERS) * 1.4, fails: i === 3 };
  });
  const cloudFromLine = line.worldToLocal(origin.clone());

  // Gru sui commit più recenti.
  const cranes = [];
  const yellow = new THREE.MeshStandardMaterial({ color: "#f0b429", roughness: 0.6 });
  for (const town of towns) {
    const recent = town.commits
      .map(({ kind }, index) => ({ kind, index }))
      .filter(({ kind }) => kind === "build")
      .slice(-3);
    for (const { index } of recent) {
      const { x, z, height, width } = town.buildings[index];
      const crane = new THREE.Group();
      const arm = new THREE.Group();
      const reach = height + 1.6;
      const beam = (geometry, bx, by, parent) => {
        const mesh = new THREE.Mesh(geometry, yellow);
        mesh.position.set(bx, by, 0);
        mesh.castShadow = true;
        parent.add(mesh);
      };
      beam(box(0.12, reach, 0.12), 0, reach / 2, crane);
      beam(box(2.6, 0.1, 0.1), 0.6, 0, arm);
      beam(box(0.35, 0.3, 0.25), -0.6, -0.1, arm);
      beam(box(0.02, 0.8, 0.02), 1.6, -0.4, arm);
      arm.position.y = reach;
      crane.add(arm);
      crane.position.set(x + town.group.position.x + width / 2 + 0.12, 0.1, z);
      group.add(crane);
      cranes.push({ crane, arm, town, index });
    }
  }

  // Fumo sulle zone a rischio, dai palazzi delle ultime correzioni.
  const fires = towns.flatMap((town) =>
    [...town.risk]
      .filter(([, { hot }]) => hot)
      .sort((a, b) => b[1].level - a[1].level)
      .slice(0, 4)
      .flatMap(([name, { level }]) =>
        town.commits
          .flatMap(({ district, kind }, index) =>
            district === name && kind === "fix" ? [index] : [],
          )
          .slice(-3)
          .map((index) => ({ town, index, level })),
      ),
  );
  const smokeScale = Math.max(1, radius / 18);
  const puffs = fires.length * PUFFS;
  const smokeSpots = new THREE.BufferAttribute(new Float32Array(puffs * 3), 3);
  const smokeTints = new THREE.BufferAttribute(new Float32Array(puffs * 4), 4);
  const smoke = new THREE.Points(
    new THREE.BufferGeometry()
      .setAttribute("position", smokeSpots)
      .setAttribute("color", smokeTints),
    new THREE.PointsMaterial({
      size: 1.5 * smokeScale,
      map: smokeTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    }),
  );
  smoke.frustumCulled = false;
  if (puffs) group.add(smoke);

  function moveSmoke(time) {
    fires.forEach(({ town, index, level }, fire) => {
      const { x, z, height, seed } = town.buildings[index];
      const g = town.growth(index);
      for (let i = 0; i < PUFFS; i++) {
        const at = fire * PUFFS + i;
        const age = (time * 0.11 + i / PUFFS + seed) % 1;
        const sway = Math.sin(age * 5 + i * 1.7 + seed * 9) * age * 0.7;
        smokeSpots.setXYZ(
          at,
          x + town.group.position.x + (sway + age * 1.6) * smokeScale,
          height * g + 0.5 + age * (3 + level * 3.5) * smokeScale,
          z + Math.cos(i * 2.3) * age * 0.6,
        );
        // Alla base brace, più su cenere.
        const ember = Math.max(0, 1 - age * 7);
        const alpha = g * Math.min(1, age * 8) * (1 - age) * (0.35 + level * 0.4);
        smokeTints.setXYZW(at, 0.11 + ember * 2.6, 0.1 + ember * 0.7, 0.1 + ember * 0.1, alpha);
      }
    });
    smokeSpots.needsUpdate = smokeTints.needsUpdate = true;
  }

  function movePackets(now, delta, still) {
    if (!still && now > nextPush) {
      nextPush = now + 900;
      const town = towns[Math.floor(Math.random() * towns.length)];
      const last = Math.min(town.commits.length, Math.floor(town.shown));
      if (last > 0) push(town, Math.max(0, last - 1 - Math.floor(Math.random() * 30)));
    }
    for (const packet of packets) packet.t += delta / 2.4;
    for (let i = packets.length - 1; i >= 0; i--) if (packets[i].t >= 1) packets.splice(i, 1);
    for (let i = 0; i < PACKETS; i++) {
      const packet = packets[i];
      if (packet) {
        const ease = packet.t ** 2 * (3 - 2 * packet.t);
        point.lerpVectors(packet.from, origin, ease);
        point.y = THREE.MathUtils.lerp(packet.from.y, origin.y, 1 - (1 - packet.t) ** 2);
        const scale = packetSize * Math.min(1, (1 - packet.t) * 5, packet.t * 8 + 0.2);
        matrix.makeRotationY(packet.t * 6).scale(point.clone().setScalar(scale));
        matrix.setPosition(point);
      } else {
        matrix.makeScale(0.0001, 0.0001, 0.0001).setPosition(0, -5, 0);
      }
      packetMesh.setMatrixAt(i, matrix);
    }
    packetMesh.instanceMatrix.needsUpdate = true;
  }

  function movePipeline(delta) {
    const lights = GATES.map(() => PASSED);
    for (const item of containers) {
      item.progress += delta * 0.045;
      if (item.progress > 1.4) {
        item.progress -= 1.4;
        item.fails = Math.random() < 0.15;
      }
      const { mesh, progress } = item;
      const failed = item.fails && progress > GATES[1].at + 0.05;
      const belt = Math.min(progress, 1);
      const lift = Math.max(0, progress - 1) / 0.4;
      mesh.position.set((belt - 0.5) * length, 1.03 * unit, 0);
      mesh.scale.setScalar(Math.min(1, progress * 20 + 0.01));
      mesh.rotation.z = 0;
      if (failed) {
        const drop = Math.min(1, (progress - GATES[1].at - 0.05) * 9);
        mesh.position.x = (GATES[1].at + 0.05 - 0.5) * length;
        mesh.position.z = drop * 2.2 * unit;
        mesh.position.y = (1.03 - 0.65 * drop ** 2) * unit;
        mesh.rotation.z = drop * 0.3;
        if (progress > 0.95) mesh.scale.setScalar(Math.max(0.001, 1 - (progress - 0.95) * 12));
      } else if (lift) {
        mesh.position.lerp(cloudFromLine, lift ** 2);
        mesh.scale.setScalar(Math.max(0.001, 1 - lift));
      }
      let color = WAITING;
      if (progress > GATES[0].at) color = RUNNING;
      if (progress > GATES[1].at) color = item.fails ? FAILED : PASSED;
      mesh.material.color.set(color);

      GATES.forEach(({ at }, gate) => {
        if (Math.abs(progress - at) < 0.05) lights[gate] = RUNNING;
        if (gate === 1 && failed && progress < 0.75) lights[gate] = FAILED;
      });
    }
    lamps.forEach((lamp, gate) => lamp.material.color.copy(bright(lights[gate])));
  }

  function update(now, delta, { still, walking }) {
    const step = still ? 0 : delta;
    const time = still ? 0 : now / 1000;
    movePackets(now, step, still);
    movePipeline(step);
    moveSmoke(time);
    cloud.position.y = origin.y + Math.sin(time * 0.5) * size * 0.04;
    for (const { puff, phase } of drifting) {
      const along = (phase + time * 0.004) % 1;
      puff.position.x = (along - 0.5) * radius * 5;
    }
    for (const { town, a, b, curve, line: arc, pulse, phase } of branches) {
      // Da terra gli archi coprirebbero la strada.
      const visible = !walking && town.isUp(a.first) && town.isUp(b.first);
      arc.visible = pulse.visible = visible;
      if (visible) curve.getPoint((phase + time * 0.12) % 1, pulse.position);
    }
    for (const { crane, arm, town, index } of cranes) {
      const g = town.growth(index);
      crane.visible = g > 0.01;
      crane.scale.y = Math.max(g, 0.01);
      arm.rotation.y = Math.sin(time * 0.35 + index) * 1.6;
    }
  }

  return { group, labels, push, update };
}
