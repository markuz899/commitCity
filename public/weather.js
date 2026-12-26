import * as THREE from "three";
import { season } from "./season.js";

/** Quanto cielo scuro, nuvole, pioggia e nebbia per ogni tempo. */
const KINDS = {
  sereno: { dark: 0, cover: 0, rain: 0, fog: 0, storm: 0 },
  nuvoloso: { dark: 0.4, cover: 0.7, rain: 0, fog: 0.08, storm: 0 },
  pioggia: { dark: 0.75, cover: 1, rain: 0.55, fog: 0.22, storm: 0 },
  temporale: { dark: 0.95, cover: 1, rain: 1, fog: 0.3, storm: 1 },
  nebbia: { dark: 0.45, cover: 0.6, rain: 0, fog: 1, storm: 0 },
};
const DROPS = 5000;

function makeRain() {
  const spots = new Float32Array(DROPS * 6);
  const ends = new Float32Array(DROPS * 2);
  for (let i = 0; i < DROPS; i++) {
    const place = [Math.random(), Math.random(), Math.random()];
    spots.set([...place, ...place], i * 6);
    ends[i * 2 + 1] = 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(spots, 3));
  geometry.setAttribute("end", new THREE.BufferAttribute(ends, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      center: { value: new THREE.Vector3() },
      size: { value: 10 },
      time: { value: 0 },
      amount: { value: 0 },
      snow: season.snow,
      tint: { value: new THREE.Color("#b9cbe0") },
    },
    // Le gocce stanno in un cubo che segue la telecamera e si ripete all'infinito.
    vertexShader: `
      attribute float end;
      uniform vec3 center;
      uniform float size, time, snow;
      varying float vFade;
      void main() {
        vec3 fall = vec3(0.12, -1.0, 0.05);
        float pace = 0.9 + 0.35 * fract(position.x * 37.0 + position.z * 11.0);
        // D'inverno le stesse gocce diventano fiocchi: lenti, corti e ondeggianti.
        float flake = step(0.5, snow);
        vec3 place = position * size + fall * time * pace * size * mix(0.95, 0.1, flake);
        place.xz += flake * sin(time * 0.9 + position.zx * 40.0) * size * 0.02;
        place = mod(place - center, size) - size * 0.5 + center;
        place += fall * end * size * mix(0.032, 0.0035, flake);
        vFade = max(1.0 - end, flake * 1.8) * step(0.0, place.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 tint;
      uniform float amount;
      varying float vFade;
      void main() {
        gl_FragColor = vec4(tint, (0.12 + vFade * 0.4) * amount);
      }
    `,
  });
  const rain = new THREE.LineSegments(geometry, material);
  rain.frustumCulled = false;
  rain.visible = false;
  return rain;
}

/** Il tempo che fa: sfuma da uno stato all'altro e disegna pioggia e fulmini. */
export function createWeather(scene, sky) {
  const now = { ...KINDS.sereno };
  let goal = KINDS.sereno;
  let world = null;
  let settled = false;
  let flash = 0;
  let nextBolt = 3;
  const rain = makeRain();
  const bolt = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 6, 9), transparent: true, fog: false }),
  );
  bolt.visible = false;
  bolt.frustumCulled = false;
  scene.add(rain, bolt);

  function strike() {
    const { radius, top, halfX, halfZ } = world;
    const spread = () => (Math.random() - 0.5) * 2;
    const from = new THREE.Vector3(spread() * halfX * 1.6, top + radius * 1.5, -halfZ * 1.6);
    const to = new THREE.Vector3(from.x + spread() * radius * 0.5, 0, from.z + spread() * radius);
    const points = Array.from({ length: 15 }, (_, i) => {
      const wobble = radius * 0.09 * Math.sin((i / 14) * Math.PI);
      const point = new THREE.Vector3().lerpVectors(from, to, i / 14);
      return point.add(new THREE.Vector3(spread() * wobble, 0, spread() * wobble));
    });
    const path = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.05);
    bolt.geometry.dispose();
    bolt.geometry = new THREE.TubeGeometry(path, 70, radius * 0.006, 5);
    flash = 1;
  }

  return {
    fit(next) {
      world = next;
      settled = false;
    },
    set(kind) {
      goal = KINDS[kind];
      settled = false;
    },
    update(delta, seconds, camera, { still, close }) {
      if (!settled) {
        const blend = still ? 1 : 1 - Math.exp(-delta * 1.6);
        let rest = 0;
        for (const key of Object.keys(now)) {
          now[key] += (goal[key] - now[key]) * blend;
          rest = Math.max(rest, Math.abs(goal[key] - now[key]));
        }
        if (rest < 0.004) {
          Object.assign(now, goal);
          settled = true;
        }
      }

      // Un lampo solo, morbido e mai ravvicinato: niente luci stroboscopiche.
      if (now.storm > 0.6 && season.snow.value < 0.5 && !still) {
        nextBolt -= delta;
        if (nextBolt < 0) {
          nextBolt = 6 + Math.random() * 7;
          strike();
        }
      }
      flash = Math.max(0, flash - delta * 1.9);
      bolt.visible = flash > 0.35;
      bolt.material.opacity = Math.min(1, flash * 1.3);

      // Con la neve basta il cielo coperto perché scenda qualche fiocco.
      const falling = Math.max(now.rain, season.snow.value > 0.5 ? now.cover * 0.6 : 0);
      rain.visible = falling > 0.02 && !still;
      const { center, size, time, amount } = rain.material.uniforms;
      center.value.copy(camera.position);
      size.value = close ? 9 : Math.max(24, world.radius * 1.5);
      time.value = seconds % 1000;
      amount.value = falling;

      sky.setWeather(now, flash ** 2 * 0.7);
      world.ground.setWet(now.rain * (1 - season.snow.value));
    },
  };
}
