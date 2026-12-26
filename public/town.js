import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { layoutCity } from "./layout.js";
import { addSeason, dress } from "./season.js";
import { computeRisk } from "./story.js";
import { LANDMARKS, roofShapes, ROUND, towerShapes } from "./towers.js";

export const COLORS = [
  "#c8553d",
  "#3f7f93",
  "#e0a63a",
  "#6b8f4e",
  "#8a5a83",
  "#e58a6b",
  "#4a5f9e",
  "#b9a13c",
  "#3d9a83",
  "#b0476a",
  "#7d8b99",
  "#a9713f",
  "#79a7c9",
  "#5f6b3a",
];
export const OTHERS = "#98a4a6";
export const nightAmount = { value: 0 };
/** Parti che non cambiano colore con i dati. */
const PLAIN = new Set(["trunk", "pole", "vent", "garden", "antenna", "beacon"]);
const BASE = 0.1;
const HIDDEN = 0.0001;

const GLASS = 0;
const BRICK = 1;
const BANDS = 2;
const FLOOR_HEIGHT = 0.36;
const MAX_BALCONIES = 2600;

/** Facciate disegnate nello shader: tre stili, vetri che riflettono il cielo, negozi a terra. */
function facadeMaterial() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.88 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = nightAmount;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec3 aLife;
        attribute vec3 aFlat;
        attribute vec3 aFace;
        varying vec3 vSpot;
        varying vec3 vSize;
        varying vec3 vSide;
        flat varying vec3 vLife;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vSize = vec3(
          length(instanceMatrix[0].xyz),
          length(instanceMatrix[1].xyz),
          length(instanceMatrix[2].xyz)
        );
        vSpot = aFlat * vSize;
        vSide = aFace;
        vLife = aLife;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uNight;
        varying vec3 vSpot;
        varying vec3 vSize;
        varying vec3 vSide;
        flat varying vec3 vLife;
        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
        }
        float band(float x, float low, float high, float soft) {
          return smoothstep(low - soft, low + soft, x) * (1.0 - smoothstep(high - soft, high + soft, x));
        }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        vec3 wall = diffuseColor.rgb;
        bool tube = vLife.z > 5.0;
        float style = mod(vLife.z, 10.0);
        if (abs(vSide.y) < 0.5) {
          bool east = abs(vSide.x) > 0.5;
          float along = east ? vSpot.z / vSize.z : vSpot.x / vSize.x;
          float columns = style < 0.5 ? 6.0 : (style < 1.5 ? 4.0 : 5.0);
          float run = east ? vSize.z : vSize.x;
          if (tube) {
            along = atan(vSpot.z / vSize.z, vSpot.x / vSize.x) / 6.2831853;
            columns *= 4.0;
            run *= 3.1415927;
          }
          vec2 grid = vec2((along + 0.5) * columns, vSpot.y / 0.36);
          vec2 cell = floor(grid);
          vec2 spot = fract(grid);
          // Da lontano i bordi si sfumano, così le facciate non sfarfallano.
          vec2 change = fwidth(grid);
          // Dove l'angolo salta da un capo all'altro la derivata non vale: uso quella del vicino.
          if (tube) change.x = min(change.x, fwidth(fract(along) * columns));
          vec2 soft = clamp(change * 0.7, 0.004, 0.45);
          float pane;
          if (style < 0.5) {
            pane = band(spot.x, 0.05, 0.95, soft.x) * band(spot.y, 0.12, 0.96, soft.y);
          } else if (style < 1.5) {
            pane = band(spot.x, 0.27, 0.73, soft.x) * band(spot.y, 0.24, 0.8, soft.y);
            wall *= 1.0 - 0.16 * band(spot.y, 0.0, 0.07, soft.y);
          } else {
            pane = band(spot.x, 0.02, 0.98, soft.x) * band(spot.y, 0.36, 0.86, soft.y);
          }
          bool shop = cell.y < 0.5 && vSize.y > 1.6;
          if (shop) pane = band(spot.x, 0.07, 0.93, soft.x) * band(spot.y, 0.06, 0.76, soft.y);
          pane *= step((cell.y + 1.0) * 0.36, vSize.y - 0.04);

          // Dettagli da vicino: corsi di mattoni, infissi e montanti; da lontano svaniscono.
          vec2 course = vec2(along * run * 11.0, vSpot.y * 26.0);
          course.x += 0.5 * mod(floor(course.y), 2.0);
          vec2 blur = fwidth(course);
          float close = 1.0 - smoothstep(0.12, 0.5, max(blur.x, blur.y));
          vec2 joint = smoothstep(0.0, 0.12, fract(course)) * smoothstep(0.0, 0.12, 1.0 - fract(course));
          float brick = 0.86 + 0.2 * hash(floor(course) + vLife.x * 7.0);
          brick *= mix(0.72, 1.0, joint.x * joint.y);
          float grain = 0.95 + 0.1 * hash(floor(course * 3.0));
          wall *= mix(1.0, style > 0.5 && style < 1.5 ? brick : grain, close);
          float frame = 0.0;
          if (style > 0.5 && !shop) {
            float middle = style < 1.5 ? abs(spot.x - 0.5) : abs(fract(spot.x * 2.0) - 0.5);
            frame = (1.0 - smoothstep(0.014, 0.022 + soft.x * 1.6, middle)) * close * pane;
          }
          pane -= frame;
          wall = mix(wall, vec3(0.2), frame);

          float face = tube ? 5.0 : (east ? 3.0 : 7.0) + floor(vSide.x + vSide.z + 0.5);
          float one = hash(cell + face + vLife.x * 91.0);
          float two = hash(cell * 1.7 + face * 3.1 + vLife.x * 53.0);
          wall *= 0.94 + 0.1 * hash(vec2(cell.y, vLife.x * 17.0));
          wall *= mix(0.55, 1.0, smoothstep(0.0, 1.1, vSpot.y));
          vec3 glass = mix(vec3(0.2, 0.28, 0.33), vec3(0.46, 0.56, 0.62), one);
          diffuseColor.rgb = mix(wall, glass, pane);
          roughnessFactor = mix(roughnessFactor, 0.06 + 0.12 * two, pane);
          metalnessFactor = mix(metalnessFactor, 0.88, pane);
          normal = normalize(normal + vec3(one - 0.5, two - 0.5, 0.0) * 0.09 * pane);

          float lit = step(one, vLife.y + (shop && vLife.y > 0.0 ? 0.45 : 0.0));
          vec3 lamp = mix(vec3(1.0, 0.56, 0.22), vec3(0.75, 0.88, 1.0), step(0.84, two));
          totalEmissiveRadiance += lamp * pane * lit * uNight * (0.55 + 1.5 * two)
            * (0.6 + 0.4 * smoothstep(0.15, 0.85, spot.y));
        } else if (vSide.y > 0.5) {
          float edge = max(abs(vSpot.x / vSize.x), abs(vSpot.z / vSize.z));
          if (tube) edge = length(vSpot.xz / vSize.xz);
          vec3 gravel = mix(wall, vec3(0.34), 0.62) * 0.8;
          diffuseColor.rgb = mix(gravel, wall * 1.1, smoothstep(0.43, 0.45, edge));
        }`,
      );
    // La neve va dopo i muri e prima della luce, che legge il colore una volta sola.
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_physical_fragment>",
      "// neve\n#include <lights_physical_fragment>",
    );
    addSeason(shader, { after: "// neve", snow: 0.95 });
  };
  return material;
}

/** Chioma fatta di più ciuffi irregolari. */
function makeLeaves() {
  const puffs = [
    [0, 0.42, 0, 0.36],
    [0.2, 0.3, 0.08, 0.25],
    [-0.18, 0.32, 0.12, 0.26],
    [0.02, 0.3, -0.2, 0.25],
    [0.05, 0.68, 0.02, 0.25],
  ].map(([x, y, z, size]) => {
    const puff = new THREE.IcosahedronGeometry(size, 2);
    const spots = puff.getAttribute("position");
    for (let i = 0; i < spots.count; i++) {
      const [a, b, c] = [spots.getX(i), spots.getY(i), spots.getZ(i)];
      const bump =
        1 + 0.16 * Math.sin(a * 31 + x * 9) * Math.sin(b * 27) * Math.sin(c * 29 + z * 7);
      spots.setXYZ(i, a * bump, b * bump, c * bump);
      // Normali dal centro del ciuffo: ombre morbide, senza spigoli.
      puff.getAttribute("normal").setXYZ(i, a / size, b / size, c / size);
    }
    return puff.translate(x, y, z);
  });
  return mergeGeometries(puffs);
}

const shapes = {
  ...towerShapes,
  ...roofShapes,
  roof: new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0),
  trunk: new THREE.CylinderGeometry(0.045, 0.08, 1, 7).translate(0, 0.5, 0),
  leaves: makeLeaves(),
  vent: mergeGeometries([
    new THREE.BoxGeometry(0.34, 0.2, 0.26).translate(-0.12, 0.1, 0.1),
    new THREE.BoxGeometry(0.18, 0.13, 0.18).translate(0.2, 0.065, -0.14),
    new THREE.CylinderGeometry(0.012, 0.012, 0.6, 5).translate(0.2, 0.3, 0.2),
  ]),
  crown: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  pole: new THREE.CylinderGeometry(0.035, 0.05, 1, 6).translate(0, 0.5, 0),
  flag: new THREE.BoxGeometry(0.85, 0.5, 0.04).translate(0.44, 0, 0),
};
export const treeShapes = { trunk: shapes.trunk, leaves: shapes.leaves };
const facade = facadeMaterial();
const beacon = new THREE.MeshBasicMaterial();
/** Le luci rosse sulle antenne pulsano piano, tutte insieme. */
export function pulseBeacons(seconds) {
  const power = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(seconds * 2)) ** 2;
  beacon.color.setRGB(6 * power, 0.35 * power, 0.2 * power);
}
pulseBeacons(0);

const materials = {
  ...Object.fromEntries(Object.keys(towerShapes).map((name) => [name, facade])),
  garden: dress(new THREE.MeshStandardMaterial({ color: "#4f7a35", roughness: 0.95 }), "grass"),
  antenna: new THREE.MeshStandardMaterial({ color: "#a9b1b6", roughness: 0.35, metalness: 0.8 }),
  beacon,
  balcony: dress(new THREE.MeshStandardMaterial({ roughness: 0.7 }), "plain", 0.8),
  awning: dress(new THREE.MeshStandardMaterial({ roughness: 0.8 }), "plain", 0.6),
  roof: dress(new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true })),
  trunk: new THREE.MeshStandardMaterial({ color: "#5b4636", roughness: 1 }),
  leaves: dress(new THREE.MeshStandardMaterial({ roughness: 0.95 }), "leaves"),
  vent: new THREE.MeshStandardMaterial({ color: "#8d9499", roughness: 0.45, metalness: 0.5 }),
  crown: dress(new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.4 })),
  pole: new THREE.MeshStandardMaterial({ color: "#e8ecec", roughness: 0.3, metalness: 0.7 }),
  flag: new THREE.MeshStandardMaterial({ roughness: 0.7 }),
};
const bronze = new THREE.MeshStandardMaterial({
  color: "#c08a4a",
  roughness: 0.3,
  metalness: 0.95,
});
/** Marciapiede a lastre, con le fughe che svaniscono in lontananza. */
function pavingMaterial(color) {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvFloor = (modelMatrix * vec4(position, 1.0)).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec2 slab = vFloor * 4.0;
        vec2 blur = fwidth(slab);
        float close = 1.0 - smoothstep(0.1, 0.5, max(blur.x, blur.y));
        vec2 gap = smoothstep(0.0, 0.05, fract(slab)) * smoothstep(0.0, 0.05, 1.0 - fract(slab));
        float tone = fract(sin(dot(floor(slab), vec2(12.98, 78.23))) * 43758.5);
        diffuseColor.rgb *= mix(1.0, (0.9 + 0.16 * tone) * mix(0.6, 1.0, gap.x * gap.y), close);`,
      );
    addSeason(shader, { snow: 0.6 });
  };
  return material;
}
const stone = dress(new THREE.MeshStandardMaterial({ color: "#e6e4dc", roughness: 0.9 }));
const kept = new Set([...Object.values(materials), bronze, stone]);

/** Libera la memoria grafica di un gruppo, tranne i materiali condivisi. */
export function disposeGroup(group) {
  group.removeFromParent();
  group.traverse((item) => {
    item.geometry?.dispose();
    if (item.isInstancedMesh) item.dispose();
    if (!item.material || kept.has(item.material)) return;
    item.material.map?.dispose();
    item.material.dispose();
  });
}

/** Il primo commit: un grafo git di bronzo, con un ramo che si stacca. */
function makeStatue() {
  const statue = new THREE.Group();
  const add = (geometry, material, x, y, tilt = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, 0);
    mesh.rotation.z = tilt;
    mesh.castShadow = true;
    statue.add(mesh);
  };
  add(new THREE.BoxGeometry(1.3, 0.25, 1.3), stone, 0, 0.12);
  add(new THREE.BoxGeometry(0.85, 0.6, 0.85), stone, 0, 0.5);
  for (const [x, y] of [
    [0, 1.05],
    [0, 2.35],
    [0.5, 1.85],
  ]) {
    add(new THREE.SphereGeometry(0.2, 16, 12), bronze, x, y);
  }
  add(new THREE.CylinderGeometry(0.07, 0.07, 1.3, 8), bronze, 0, 1.7);
  add(new THREE.CylinderGeometry(0.07, 0.07, 0.74, 8), bronze, 0.25, 1.6, -0.79);
  return statue;
}

export function createTown(data) {
  const { commits } = data;
  const { districts, buildings, radius } = layoutCity(commits);
  const group = new THREE.Group();
  const span = Math.max(3, commits.length * 0.03);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const pick = (test) => commits.flatMap(({ kind }, index) => (test(kind) ? [index] : []));
  const parts = [];
  const chance = (index, factor) => (buildings[index].seed * factor) % 1;

  /** Che forma ha un edificio: il simbolo del quartiere è unico, gli alti variano. */
  const forms = commits.map(({ kind }, index) => {
    const { height, landmark, district } = buildings[index];
    if (landmark) return LANDMARKS[district % LANDMARKS.length];
    if (kind !== "build" || height < 4) return "plain";
    const pickForm = chance(index, 17);
    if (pickForm < 0.2) return "tube";
    if (pickForm < 0.34) return "twist";
    if (pickForm < 0.58) return "stepped";
    if (pickForm < 0.8) return "terraced";
    return "plain";
  });
  // Da che altezza a che altezza va ogni blocco, e quanto è largo.
  const TIERS = {
    stepped: { body: [0, 0.62, 1], upper: [0.62, 1, 0.72] },
    terraced: { body: [0, 0.48, 1], upper: [0.48, 0.78, 0.78], peak: [0.78, 1, 0.52] },
  };
  const formed =
    (...names) =>
    (index) =>
      names.includes(forms[index]);

  function addPart(name, indexes, details) {
    if (!indexes.length) return;
    const geometry = shapes[name].clone();
    const mesh = new THREE.InstancedMesh(geometry, materials[name], indexes.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.userData = { name, indexes, details, town };
    if (materials[name] === facade) {
      const life = new THREE.InstancedBufferAttribute(new Float32Array(indexes.length * 3), 3);
      geometry.setAttribute("aLife", life);
    }
    group.add(mesh);
    parts.push(mesh);
  }

  const town = {
    ...data,
    districts,
    buildings,
    radius,
    group,
    parts,
    span,
    end: commits.length + span,
    risk: computeRisk(commits),
    top: Math.max(...buildings.map(({ height }) => height)),
    shown: -1,
    growth,
    grow,
    paint,
    isUp: (index) => index < town.shown,
  };

  const releases = pick((kind) => kind === "release");
  const trees = pick((kind) => kind === "care");
  addPart(
    "body",
    pick((kind) => kind !== "care" && kind !== "origin").filter(
      formed("plain", "stepped", "terraced"),
    ),
  );
  addPart(
    "roof",
    pick((kind) => kind === "fix"),
  );
  const blocks = pick((kind) => kind === "build");
  addPart("upper", blocks.filter(formed("stepped", "terraced")));
  addPart("peak", blocks.filter(formed("terraced")));
  for (const name of ["tube", ...LANDMARKS]) addPart(name, blocks.filter(formed(name)));

  // Sui tetti: giardini, impianti o, sui più alti, un'antenna con la luce rossa.
  const flat = blocks.filter(formed("plain", "stepped", "terraced", "tube", "waist"));
  const tall = flat.filter((index) => buildings[index].height > 5.4);
  const low = flat.filter((index) => buildings[index].height <= 5.4);
  const green = (index) => forms[index] === "plain" && chance(index, 37) < 0.35;
  addPart("garden", low.filter(green));
  addPart(
    "vent",
    low.filter((index) => !green(index)),
  );
  addPart("antenna", tall);
  addPart("beacon", tall);

  // Balconi sui palazzi bassi, tende sui negozi.
  const balconies = [];
  for (const index of blocks) {
    const { height } = buildings[index];
    if (forms[index] !== "plain" || styleOf(index) === GLASS || chance(index, 41) > 0.5) continue;
    for (let floor = 1; (floor + 1) * FLOOR_HEIGHT < height - 0.1; floor++) {
      for (const side of [-1, 1]) balconies.push({ index, floor, side });
    }
  }
  const shown = balconies.slice(-MAX_BALCONIES);
  addPart(
    "balcony",
    shown.map(({ index }) => index),
    shown,
  );
  const shops = blocks.filter(
    (index) => TIERS[forms[index]] || (forms[index] === "plain" && buildings[index].height > 1.7),
  );
  const awnings = shops
    .filter((index) => chance(index, 53) < 0.45)
    .flatMap((index) => [-1, 1].map((side) => ({ index, side })));
  addPart(
    "awning",
    awnings.map(({ index }) => index),
    awnings,
  );
  addPart("trunk", trees);
  addPart("leaves", trees);
  addPart("crown", releases);
  addPart("pole", releases);
  addPart("flag", releases);

  const statue = commits[0].kind === "origin" ? makeStatue() : null;
  if (statue) {
    statue.position.set(buildings[0].x, BASE, buildings[0].z);
    statue.children.forEach((mesh) => (mesh.userData = { indexes: [0], town }));
    parts.push(...statue.children);
    group.add(statue);
  }

  const plates = districts.map((district) => {
    const tone = new THREE.Color("#a5a49e");
    tone.lerp(new THREE.Color(COLORS[district.id % COLORS.length]), 0.22);
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(district.size, 0.16, district.size),
      pavingMaterial(tone),
    );
    plate.position.set(district.x, 0.02, district.z);
    plate.receiveShadow = true;
    group.add(plate);
    return plate;
  });

  function growth(index) {
    const linear = Math.min(1, Math.max(0, (town.shown - index) / span));
    return 1 - (1 - linear) ** 3;
  }

  const flip = new THREE.Matrix4();
  const HALF_TURN = new THREE.Matrix4().makeRotationY(Math.PI);

  function placePart(name, index, g, detail) {
    const { x, z, height, width, depth, seed } = buildings[index];
    const roof = BASE + height * g;
    switch (name) {
      case "body":
      case "upper":
      case "peak": {
        const [from, to, wide] = TIERS[forms[index]]?.[name] ?? [0, 1, 1];
        return matrix
          .makeScale(width * wide, height * g * (to - from), depth * wide)
          .setPosition(x, BASE + height * g * from, z);
      }
      case "garden":
        return matrix.makeScale(width * g, g, depth * g).setPosition(x, roof, z);
      case "antenna":
        return matrix.makeScale(g, g, g).setPosition(x, roof, z);
      case "beacon":
        return matrix.makeScale(g, g, g).setPosition(x, roof + 1.52 * g, z);
      case "balcony": {
        const { floor, side } = detail;
        const y = BASE + (floor + 0.16) * FLOOR_HEIGHT;
        // Il balcone compare quando il palazzo è arrivato al suo piano.
        if (y + 0.3 > roof) return matrix.makeScale(HIDDEN, HIDDEN, HIDDEN).setPosition(0, -1, 0);
        const column = (((seed * 97) % 1) * 2 - 1) * 0.24 * width;
        matrix.makeTranslation(x + column, y, z + (side * depth) / 2);
        return side < 0 ? matrix.multiply(HALF_TURN) : matrix;
      }
      case "awning":
        flip.makeScale(width * 0.92 * g, g, g);
        matrix.makeTranslation(x, BASE + 0.31, z + (detail.side * depth) / 2);
        if (detail.side < 0) matrix.multiply(HALF_TURN);
        return matrix.multiply(flip);
      case "vent":
        return matrix.makeScale(g, g, g).setPosition(x, roof, z);
      case "roof":
        return matrix
          .makeScale(width * 1.18 * g, 0.6 * g, depth * 1.18 * g)
          .setPosition(x, roof, z);
      case "trunk":
        return matrix.makeScale(g, 0.5 * g, g).setPosition(x, BASE, z);
      case "leaves": {
        const size = (0.95 + seed * 0.35) * g;
        return matrix.makeScale(size, height * 1.1 * g, size).setPosition(x, BASE + 0.35 * g, z);
      }
      case "crown":
        return matrix.makeScale(width * 1.12, 0.22 * g, depth * 1.12).setPosition(x, roof, z);
      case "pole":
        return matrix.makeScale(g, 1.7 * g, g).setPosition(x, roof, z);
      case "flag":
        return matrix.makeScale(g, g, g).setPosition(x, roof + 1.4 * g, z);
      default:
        // Le torri di forma speciale: un pezzo solo, alto quanto il palazzo.
        return matrix.makeScale(width, height * g, depth).setPosition(x, BASE, z);
    }
  }

  function grow(cursor) {
    if (town.shown === cursor) return;
    town.shown = cursor;
    for (const mesh of parts) {
      const { name, indexes, details } = mesh.userData;
      if (!mesh.isInstancedMesh) continue;
      indexes.forEach((index, i) => {
        const g = growth(index);
        if (g < 0.001) matrix.makeScale(HIDDEN, HIDDEN, HIDDEN).setPosition(0, -1, 0);
        else placePart(name, index, g, details?.[i]);
        mesh.setMatrixAt(i, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = null;
    }
    statue?.scale.setScalar(Math.max(growth(0), HIDDEN));
    plates.forEach((plate, id) => {
      const g = growth(districts[id].first);
      plate.visible = g > 0;
      plate.scale.set(Math.max(g, HIDDEN), 1, Math.max(g, HIDDEN));
    });
  }

  function styleOf(index) {
    const { kind } = commits[index];
    if (kind === "fix") return BRICK;
    if (kind === "release" || buildings[index].landmark) return GLASS;
    return Math.floor(((buildings[index].seed * 29) % 1) * 3);
  }

  const mix = new THREE.Color();
  function baseColor(name, index, mode, colorOf) {
    const { seed } = buildings[index];
    const { kind } = commits[index];
    if (name === "flag") return color.set("#ff4a24");
    const accent = mix.set(colorOf(town, index));
    if (name === "leaves" && mode === "folder") {
      return color.setHSL(0.22 + seed * 0.08, 0.5, 0.13 + seed * 0.07);
    }
    if (name === "leaves") return color.copy(accent);
    if (name === "crown") return color.set("#f2f2ee");
    if (name === "awning") return color.copy(accent).offsetHSL((seed - 0.5) * 0.12, 0.05, 0.04);
    if (name === "balcony") return color.set("#d8d3c7").lerp(accent, 0.25);
    if (name === "roof") color.set("#8f4a35");
    else if (kind === "fix") color.set("#ddd2bd");
    else color.set({ [GLASS]: "#7f8c96", [BRICK]: "#8a5a47", [BANDS]: "#c2bbad" }[styleOf(index)]);
    // Materiali veri, tinti con il colore del quartiere; per persone e rischi conta di più il dato.
    color.lerp(accent, mode === "folder" ? 0.48 : 0.85);
    return color.offsetHSL((seed - 0.5) * 0.03, 0, (seed - 0.5) * 0.1);
  }

  /** Ricolora la città; `match` nullo significa nessun filtro. */
  function paint({ mode, colorOf, match }) {
    for (const mesh of parts) {
      const { name, indexes } = mesh.userData;
      if (!mesh.isInstancedMesh || PLAIN.has(name)) continue;
      const life = mesh.geometry.getAttribute("aLife");
      indexes.forEach((index, i) => {
        const { seed } = buildings[index];
        const chosen = !match || match(commits[index]);
        if (chosen) baseColor(name, index, mode, colorOf);
        else color.set("#8f9697").offsetHSL(0, 0, (seed - 0.5) * 0.08);
        mesh.setColorAt(i, color);
        if (!life) return;
        // Ora locale di chi ha fatto il commit, presa dal testo ISO.
        const hour = Number(commits[index].date.slice(11, 13));
        const usual = hour >= 21 || hour < 6 ? 0.75 : 0.3;
        life.setXYZ(
          i,
          seed,
          match ? (chosen ? 0.95 : 0) : usual,
          styleOf(index) + (ROUND.has(name) ? 10 : 0),
        );
      });
      mesh.instanceColor.needsUpdate = true;
      if (life) life.needsUpdate = true;
    }
  }

  return town;
}
