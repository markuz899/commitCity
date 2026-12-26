import * as THREE from "three";
import { dress, grassSeason } from "./season.js";
import { nightAmount, treeShapes } from "./town.js";

const RING = 2.1;
const MARGIN = 12;

/** Numeri casuali ripetibili: la stessa repo ha sempre lo stesso parco. */
function makeRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function grassMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: "#58703c", roughness: 1 });
  material.envMapIntensity = 0.4;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vField;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvField = (modelMatrix * vec4(position, 1.0)).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec2 vField;
        float spot(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        float patchy(vec2 p) {
          vec2 i = floor(p);
          vec2 f = smoothstep(0.0, 1.0, fract(p));
          return mix(
            mix(spot(i), spot(i + vec2(1.0, 0.0)), f.x),
            mix(spot(i + vec2(0.0, 1.0)), spot(i + 1.0), f.x),
            f.y
          );
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float near = 1.0 - smoothstep(8.0, 60.0, length(vViewPosition));
        float field = patchy(vField * 0.12) * 0.55 + patchy(vField * 0.6) * 0.3;
        field += mix(0.08, patchy(vField * 9.0) * 0.3, near);
        diffuseColor.rgb *= 0.62 + field * 0.75;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 1.06, 0.75), patchy(vField * 0.05) * 0.5);`,
      );
    grassSeason(shader);
  };
  return material;
}

/** Collega ogni quartiere al più vicino già collegato, con strade ad angolo retto. */
function planRoads(districts) {
  const joined = districts.slice(0, 1);
  const roads = [];
  for (const district of districts.slice(1)) {
    const gap = (other) => Math.hypot(other.x - district.x, other.z - district.z);
    const next = joined.reduce((best, other) => (gap(other) < gap(best) ? other : best));
    roads.push([district, next]);
    joined.push(district);
  }
  return roads;
}

function drawStreets(districts, halfX, halfZ) {
  const width = (halfX + MARGIN) * 2;
  const depth = (halfZ + MARGIN) * 2;
  const scale = Math.min(4096 / Math.max(width, depth), 48);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(depth * scale);
  const pen = canvas.getContext("2d");
  pen.scale(scale, scale);
  pen.translate(width / 2, depth / 2);

  const roads = planRoads(districts);
  const trace = ([a, b]) => {
    pen.beginPath();
    pen.moveTo(a.x, a.z);
    pen.lineTo(b.x, a.z);
    pen.lineTo(b.x, b.z);
    pen.stroke();
  };
  const ring = ({ x, z, size }, extra) => {
    const side = size + extra * 2;
    pen.beginPath();
    pen.roundRect(x - side / 2, z - side / 2, side, side, extra * 0.6);
  };

  pen.lineJoin = "round";
  for (const [color, grow] of [
    ["#a9a59b", 0.22],
    ["#43464a", 0],
  ]) {
    pen.strokeStyle = pen.fillStyle = color;
    pen.lineWidth = 1.9 + grow * 2;
    roads.forEach(trace);
    for (const district of districts) {
      ring(district, RING + grow);
      pen.fill();
    }
  }

  // Grana dell'asfalto, solo dove c'è già la strada.
  const random = makeRandom(7);
  pen.globalCompositeOperation = "source-atop";
  for (let i = 0; i < 26000; i++) {
    pen.fillStyle = random() > 0.5 ? "rgb(255 255 255 / 0.05)" : "rgb(0 0 0 / 0.06)";
    const size = 0.05 + random() * 0.3;
    pen.fillRect((random() - 0.5) * width, (random() - 0.5) * depth, size, size * random());
  }
  pen.globalCompositeOperation = "source-over";

  pen.strokeStyle = "rgb(240 236 220 / 0.8)";
  pen.lineWidth = 0.07;
  pen.setLineDash([0.6, 0.55]);
  roads.forEach(trace);
  for (const district of districts) {
    ring(district, RING / 2);
    pen.stroke();
  }
  pen.setLineDash([]);

  // Strisce pedonali a metà di ogni lato.
  pen.fillStyle = "rgb(240 238 230 / 0.85)";
  for (const { x, z, size } of districts) {
    for (const side of [-1, 1]) {
      const start = side > 0 ? size / 2 + 0.15 : -size / 2 - RING + 0.15;
      for (let i = -2; i <= 2; i++) {
        pen.fillRect(x + i * 0.24 - 0.06, z + start, 0.12, RING - 0.35);
        pen.fillRect(x + start, z + i * 0.24 - 0.06, RING - 0.35, 0.12);
      }
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2),
    dress(
      new THREE.MeshStandardMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        roughness: 0.82,
      }),
      "plain",
      0.4,
    ),
  );
  mesh.position.y = 0.02;
  mesh.receiveShadow = true;
  return { mesh, texture, roads };
}

function makeHills(radius) {
  const geometry = new THREE.RingGeometry(radius * 5.5, radius * 14, 150, 18).rotateX(-Math.PI / 2);
  const spots = geometry.getAttribute("position");
  for (let i = 0; i < spots.count; i++) {
    const x = spots.getX(i);
    const z = spots.getZ(i);
    const angle = Math.atan2(z, x);
    const away = Math.hypot(x, z) / radius;
    const rise = THREE.MathUtils.smoothstep(away, 5.6, 9.5);
    const ridge =
      0.55 +
      0.25 * Math.sin(angle * 5 + away) +
      0.16 * Math.sin(angle * 13 - away * 1.7) +
      0.1 * Math.sin(angle * 29 + away * 3.1);
    spots.setY(i, rise * ridge * radius * 0.8 - 0.3);
  }
  geometry.computeVertexNormals();
  const material = dress(
    new THREE.MeshStandardMaterial({ color: "#4a5f45", roughness: 1 }),
    "grass",
  );
  return new THREE.Mesh(geometry, material);
}

export function createGround({ towns, halfX, halfZ, radius }) {
  const group = new THREE.Group();
  const random = makeRandom(towns[0].commits.length * 31 + 5);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const districts = towns.map((town) =>
    town.districts.map(({ x, z, size }) => ({ x: x + town.group.position.x, z, size })),
  );
  const all = districts.flat();

  const field = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 14, 72).rotateX(-Math.PI / 2),
    grassMaterial(),
  );
  field.receiveShadow = true;
  group.add(field, makeHills(radius));

  const streets = drawStreets(all, halfX, halfZ);
  group.add(streets.mesh);

  // Parchi: alberi ovunque non ci siano quartieri, strade o la pipeline.
  const onRoad = (x, z) =>
    streets.roads.some(
      ([a, b]) =>
        (Math.abs(z - a.z) < 1.6 && (x - a.x) * (x - b.x) < 2) ||
        (Math.abs(x - b.x) < 1.6 && (z - a.z) * (z - b.z) < 2),
    );
  const nearDistrict = (x, z) =>
    all.some((d) => Math.max(Math.abs(x - d.x), Math.abs(z - d.z)) < d.size / 2 + RING + 0.8);
  const nearPipeline = (x, z) =>
    towns.length === 1 ? x > halfX + 0.5 && x < halfX + 9 : z > halfZ + 0.5 && z < halfZ + 9;
  const trees = [];
  for (let i = 0; i < 2600 && trees.length < 620; i++) {
    const x = (random() * 2 - 1) * (halfX + MARGIN * 2);
    const z = (random() * 2 - 1) * (halfZ + MARGIN * 2);
    // A boschetti: una soglia che cambia da zona a zona.
    const grove = Math.sin(x * 0.35 + 1) * Math.cos(z * 0.31) * 0.5 + 0.5;
    if (random() > grove * 0.9 + 0.1) continue;
    if (nearPipeline(x, z) || nearDistrict(x, z) || onRoad(x, z)) continue;
    trees.push({ x, z, size: 0.8 + random() * 0.8, turn: random() * 6, tone: random() });
  }
  const trunks = new THREE.InstancedMesh(
    treeShapes.trunk.clone(),
    new THREE.MeshStandardMaterial({ color: "#5b4636", roughness: 1 }),
    trees.length,
  );
  const leaves = new THREE.InstancedMesh(
    treeShapes.leaves.clone(),
    dress(new THREE.MeshStandardMaterial({ roughness: 0.95 }), "leaves"),
    trees.length,
  );
  trees.forEach(({ x, z, size, turn, tone }, i) => {
    trunks.setMatrixAt(i, matrix.makeScale(size, size * 0.6, size).setPosition(x, 0, z));
    matrix.makeRotationY(turn).scale(new THREE.Vector3(size * 1.1, size * 1.4, size * 1.1));
    leaves.setMatrixAt(i, matrix.setPosition(x, size * 0.35, z));
    leaves.setColorAt(i, color.setHSL(0.22 + tone * 0.08, 0.5, 0.12 + tone * 0.07));
  });
  for (const mesh of [trunks, leaves]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // Lampioni sui marciapiedi, con la pozza di luce per terra.
  const lamps = [];
  for (const { x, z, size } of all) {
    const edge = size / 2 - 0.16;
    const count = Math.max(1, Math.round(size / 4.5));
    for (let i = 0; i < count; i++) {
      const along = ((i + 0.5) / count - 0.5) * size;
      lamps.push([x + along, z - edge], [x + along, z + edge]);
      lamps.push([x - edge, z + along], [x + edge, z + along]);
    }
  }
  const poles = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.018, 0.03, 1.2, 6).translate(0, 0.6, 0),
    new THREE.MeshStandardMaterial({ color: "#2f3439", roughness: 0.5, metalness: 0.6 }),
    lamps.length,
  );
  const bulbs = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.065, 10, 8),
    new THREE.MeshBasicMaterial(),
    lamps.length,
  );
  const pools = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1.5, 24).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { night: nightAmount },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv - 0.5;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float night;
        varying vec2 vUv;
        void main() {
          float fade = pow(max(0.0, 1.0 - length(vUv) * 2.0), 2.0);
          gl_FragColor = vec4(vec3(1.0, 0.6, 0.26) * fade * night * 0.75, 1.0);
        }
      `,
    }),
    lamps.length,
  );
  lamps.forEach(([x, z], i) => {
    poles.setMatrixAt(i, matrix.makeTranslation(x, 0.1, z));
    bulbs.setMatrixAt(i, matrix.makeTranslation(x, 1.32, z));
    pools.setMatrixAt(i, matrix.makeTranslation(x, 0.125, z));
  });
  for (const mesh of [poles, bulbs, pools]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  return {
    group,
    trees,
    /** Asfalto bagnato: più scuro e lucido, riflette il cielo. */
    setWet(amount) {
      streets.mesh.material.roughness = 0.82 - amount * 0.62;
      streets.mesh.material.color.setScalar(1 - amount * 0.35);
    },
    setMood({ night }) {
      const off = new THREE.Color("#cfcabb");
      bulbs.material.color.copy(off).lerp(new THREE.Color(5, 3, 1.3), night);
      pools.visible = night > 0;
    },
    dispose() {
      streets.texture.dispose();
    },
  };
}
