import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { dress } from "./season.js";
import { COLORS, nightAmount } from "./town.js";

const MAX_PEOPLE = 140;
const FLOOR = 0.1;
const JETS = 46;

const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** Chi ha lavorato qui: una persona per autore, nel quartiere che ha curato di più. */
export function castPeople(towns) {
  const people = [];
  for (const town of towns) {
    const authors = new Map();
    town.commits.forEach(({ author, district }, index) => {
      const entry = authors.get(author) ?? { first: index, count: 0, places: new Map() };
      entry.count++;
      entry.places.set(district, (entry.places.get(district) ?? 0) + 1);
      authors.set(author, entry);
    });
    for (const [name, { first, count, places }] of authors) {
      const [home] = [...places].sort((a, b) => b[1] - a[1])[0];
      people.push({ town, name, first, count, home });
    }
  }
  return people.sort((a, b) => b.count - a.count).slice(0, MAX_PEOPLE);
}

function makePeople(towns) {
  const group = new THREE.Group();
  const people = castPeople(towns).map((person, i) => {
    const { town, home } = person;
    const district = town.districts.find(({ name }) => name === home);
    const half = district.size / 2 - 0.42;
    return {
      ...person,
      half,
      x: district.x + town.group.position.x,
      z: district.z,
      along: (i * 0.618 * half * 8) % (half * 8),
      pace: (0.2 + ((i * 0.37) % 1) * 0.17) * (i % 2 ? 1 : -1),
      size: 0.92 + ((i * 0.71) % 1) * 0.16,
      spot: new THREE.Vector3(),
      turn: 0,
    };
  });

  const cloth = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  const trousers = new THREE.MeshStandardMaterial({ color: "#2c3440", roughness: 0.9 });
  const part = (geometry, material) => {
    const mesh = new THREE.InstancedMesh(geometry, material, people.length);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const torso = part(new THREE.CapsuleGeometry(0.052, 0.09, 4, 12).translate(0, 0.265, 0), cloth);
  const head = part(new THREE.SphereGeometry(0.044, 16, 12).translate(0, 0.4, 0), cloth.clone());
  const legs = [-1, 1].map((side) =>
    part(box(0.04, 0.19, 0.046, side * 0.027, -0.095, 0), trousers),
  );
  const arms = [-1, 1].map((side) => part(box(0.026, 0.15, 0.03, side * 0.07, -0.07, 0), cloth));

  const tint = new THREE.Color();
  people.forEach((person, i) => {
    tint.set(COLORS[i % COLORS.length]).offsetHSL(0, 0, ((i * 0.29) % 1) * 0.12 - 0.02);
    for (const mesh of [torso, ...arms]) mesh.setColorAt(i, tint);
    // Figure stilizzate: la testa è solo una versione chiara del colore della persona.
    head.setColorAt(i, tint.lerp(new THREE.Color("#fff4e6"), 0.6));
  });

  const base = new THREE.Matrix4();
  const limb = new THREE.Matrix4();
  const placed = new THREE.Matrix4();

  /** Un punto lungo il giro del marciapiede, e la direzione in cui si va. */
  function locate(person) {
    const { half, x, z } = person;
    const side = half * 2;
    const total = side * 4;
    const at = ((person.along % total) + total) % total;
    const edge = Math.floor(at / side);
    const step = at - edge * side - half;
    const [dx, dz, turn] = [
      [step, -half, Math.PI / 2],
      [half, step, 0],
      [-step, half, -Math.PI / 2],
      [-half, -step, Math.PI],
    ][Math.min(edge, 3)];
    person.spot.set(x + dx, FLOOR, z + dz);
    person.turn = turn + (person.pace < 0 ? Math.PI : 0);
  }

  function update(delta, seconds) {
    people.forEach((person, i) => {
      person.along += person.pace * delta;
      locate(person);
      person.up = person.town.isUp(person.first);
      const size = person.up ? person.size : 0.0001;
      const stride = seconds * Math.abs(person.pace) * 26 + i * 1.7;
      const swing = Math.sin(stride) * 0.55;
      base.makeRotationY(person.turn).scale(new THREE.Vector3(size, size, size));
      base.setPosition(person.spot.x, FLOOR + Math.abs(Math.cos(stride)) * 0.008, person.spot.z);
      torso.setMatrixAt(i, base);
      head.setMatrixAt(i, base);
      [1, -1].forEach((side, n) => {
        limb.makeRotationX(swing * side).setPosition(0, 0.195, 0);
        legs[n].setMatrixAt(i, placed.multiplyMatrices(base, limb));
        limb.makeRotationX(-swing * side * 0.8).setPosition(0, 0.335, 0);
        arms[n].setMatrixAt(i, placed.multiplyMatrices(base, limb));
      });
    });
    for (const mesh of [torso, head, ...legs, ...arms]) mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    update,
    /** La persona più vicina davanti a chi cammina. */
    nearest(eye, forward) {
      let best = null;
      let closest = 2.6;
      for (const person of people) {
        const dx = person.spot.x - eye.x;
        const dz = person.spot.z - eye.z;
        const away = Math.hypot(dx, dz);
        const facing = (dx * forward.x + dz * forward.z) / (away || 1);
        if (!person.up || away >= closest || facing < 0.75) continue;
        closest = away;
        best = person;
      }
      return best;
    },
  };
}

function signTexture(name, color) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#10161c";
  pen.fillRect(0, 0, 512, 128);
  pen.strokeStyle = color;
  pen.lineWidth = 7;
  pen.strokeRect(9, 9, 494, 110);
  let size = 66;
  do pen.font = `700 ${--size}px "Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif`;
  while (pen.measureText(name).width > 450 && size > 22);
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.shadowColor = color;
  pen.shadowBlur = 18;
  pen.fillStyle = "#fff6ea";
  pen.fillText(name, 256, 67, 460);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function makeFurniture(towns) {
  const group = new THREE.Group();
  const matrix = new THREE.Matrix4();
  const metal = new THREE.MeshStandardMaterial({
    color: "#2f3439",
    roughness: 0.5,
    metalness: 0.6,
  });
  const signs = [];
  const benches = [];
  const basins = [];

  for (const town of towns) {
    const shift = town.group.position.x;
    for (const { id, name, x, z, size, first, free } of town.districts) {
      const up = () => town.isUp(first);
      const edge = size / 2 - 0.12;
      const material = new THREE.MeshBasicMaterial({
        map: signTexture(name, COLORS[id % COLORS.length]),
      });
      const width = Math.min(1.9, size * 0.5);
      const height = width / 4;
      const face = mergeGeometries([
        new THREE.PlaneGeometry(width, height).translate(0, 0, 0.022),
        new THREE.PlaneGeometry(width, height).rotateY(Math.PI).translate(0, 0, -0.022),
      ]);
      const legs = mergeGeometries([
        box(width + 0.05, height + 0.05, 0.04),
        ...[-1, 1].map((side) => box(0.03, 0.85, 0.03, side * width * 0.42, -0.5, 0)),
      ]);
      for (const [dx, dz, turn] of [
        [size * 0.22, edge, 0],
        [edge, -size * 0.22, Math.PI / 2],
      ]) {
        const sign = new THREE.Group();
        const frame = new THREE.Mesh(legs, metal);
        frame.castShadow = true;
        sign.add(frame, new THREE.Mesh(face, material));
        sign.position.set(x + shift + dx, FLOOR + 0.93, z + dz);
        sign.rotation.y = turn;
        group.add(sign);
        signs.push({ sign, material, up });
      }

      const count = Math.max(1, Math.round(size / 4.5));
      for (let i = 1; i < count; i++) {
        const along = (i / count - 0.5) * size;
        const inset = size / 2 - 0.17;
        benches.push(
          { x: x + shift + along, z: z + inset, turn: 0, up },
          { x: x + shift + along, z: z - inset, turn: Math.PI, up },
          { x: x + shift + inset, z: z + along, turn: Math.PI / 2, up },
          { x: x + shift - inset, z: z + along, turn: -Math.PI / 2, up },
        );
      }
      // Una fontana nel primo lotto rimasto libero.
      if (free) basins.push({ x: x + shift + free[0], z: z + free[1], up });
    }
  }

  const seats = new THREE.InstancedMesh(
    mergeGeometries([
      box(0.46, 0.022, 0.13, 0, 0.12, 0),
      box(0.46, 0.1, 0.02, 0, 0.2, -0.065),
      box(0.025, 0.12, 0.12, -0.18, 0.06, 0),
      box(0.025, 0.12, 0.12, 0.18, 0.06, 0),
    ]),
    dress(new THREE.MeshStandardMaterial({ color: "#7a5636", roughness: 0.8 })),
    Math.max(1, benches.length),
  );
  seats.count = benches.length;
  seats.castShadow = true;
  seats.frustumCulled = false;

  const total = Math.max(1, basins.length);
  const bowls = new THREE.InstancedMesh(
    mergeGeometries([
      new THREE.CylinderGeometry(0.52, 0.56, 0.16, 36, 1, true).translate(0, 0.08, 0),
      new THREE.TorusGeometry(0.52, 0.035, 10, 40).rotateX(Math.PI / 2).translate(0, 0.16, 0),
      new THREE.CylinderGeometry(0.05, 0.09, 0.34, 14).translate(0, 0.17, 0),
      new THREE.CylinderGeometry(0.2, 0.06, 0.06, 20).translate(0, 0.34, 0),
    ]),
    dress(new THREE.MeshStandardMaterial({ color: "#c9c5ba", roughness: 0.8 }), "plain", 0.7),
    total,
  );
  const pools = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.51, 32).rotateX(-Math.PI / 2).translate(0, 0.12, 0),
    new THREE.MeshStandardMaterial({ color: "#3f7f92", roughness: 0.04, metalness: 0.6 }),
    total,
  );
  bowls.count = pools.count = basins.length;
  bowls.castShadow = true;
  bowls.frustumCulled = pools.frustumCulled = false;

  const drops = new Float32Array(total * JETS * 3);
  const jets = new THREE.Points(
    new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(drops, 3)),
    new THREE.PointsMaterial({
      color: "#e4f3fa",
      size: 0.028,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    }),
  );
  jets.frustumCulled = false;
  group.add(seats, bowls, pools, jets);

  let shownKey = "";
  function update(seconds) {
    // Le matrici cambiano solo quando nasce un quartiere.
    const key = [...signs, ...basins].map(({ up }) => (up() ? 1 : 0)).join("");
    if (key !== shownKey) {
      shownKey = key;
      const hide = () => matrix.makeScale(0.0001, 0.0001, 0.0001).setPosition(0, -1, 0);
      signs.forEach(({ sign, up }) => (sign.visible = up()));
      benches.forEach(({ x, z, turn, up }, i) => {
        if (up()) matrix.makeRotationY(turn).setPosition(x, FLOOR, z);
        else hide();
        seats.setMatrixAt(i, matrix);
      });
      basins.forEach(({ x, z, up }, i) => {
        if (up()) matrix.makeTranslation(x, FLOOR, z);
        else hide();
        bowls.setMatrixAt(i, matrix);
        pools.setMatrixAt(i, matrix);
      });
      for (const mesh of [seats, bowls, pools]) mesh.instanceMatrix.needsUpdate = true;
    }
    basins.forEach(({ x, z, up }, fountain) => {
      for (let i = 0; i < JETS; i++) {
        const age = (seconds * 0.9 + i / JETS + fountain * 0.13) % 1;
        const angle = i * 2.399;
        const out = age * 0.36;
        drops.set(
          [
            x + Math.cos(angle) * out,
            up() ? FLOOR + 0.38 + age * 1.15 - age * age * 1.42 : -1,
            z + Math.sin(angle) * out,
          ],
          (fountain * JETS + i) * 3,
        );
      }
    });
    jets.geometry.getAttribute("position").needsUpdate = true;
    const power = 0.7 + nightAmount.value * 0.45;
    signs.forEach(({ material }) => material.color.setScalar(power));
  }

  return { group, basins, update };
}

export function createStreet({ towns }) {
  const group = new THREE.Group();
  const people = makePeople(towns);
  const furniture = makeFurniture(towns);
  group.add(people.group, furniture.group);
  return {
    group,
    nearest: people.nearest,
    /** Le fontane fermano chi cammina, ma solo se si vedono. */
    blocks: (x, z, body) =>
      group.visible &&
      furniture.basins.some(
        (basin) => basin.up() && Math.hypot(x - basin.x, z - basin.z) < 0.55 + body,
      ),
    update(delta, seconds) {
      if (!group.visible) return;
      people.update(delta, seconds);
      furniture.update(seconds);
    },
  };
}
