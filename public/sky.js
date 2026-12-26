import * as THREE from "three";

/** Tre momenti della giornata: colori del cielo (lineari), luci e intensità. */
export const MOODS = {
  giorno: {
    label: "Giorno",
    top: "#2f6fb8",
    horizon: "#c3dcea",
    below: "#7d8a78",
    sun: [0.62, 0.62, 0.36],
    sunColor: "#fff1d8",
    glow: 0.5,
    disc: 6,
    clouds: 0.75,
    cloudColor: "#ffffff",
    stars: 0,
    light: 3.4,
    ambient: 0.55,
    skyLight: "#cfe6ff",
    bounce: "#8c8f6e",
    night: 0,
    exposure: 0.88,
    bloom: 0.12,
    rays: 0.3,
    fog: "#bcd3df",
  },
  tramonto: {
    label: "Tramonto",
    top: "#34508c",
    horizon: "#ffb27a",
    below: "#6d5a55",
    sun: [0.8, 0.27, 0.3],
    sunColor: "#ffa45c",
    glow: 1.5,
    disc: 14,
    clouds: 0.8,
    cloudColor: "#f0a99a",
    stars: 0.12,
    light: 4,
    ambient: 0.75,
    skyLight: "#a9b8ea",
    bounce: "#8a6248",
    night: 0.45,
    exposure: 0.92,
    bloom: 0.3,
    rays: 0.75,
    fog: "#e0ab8e",
  },
  notte: {
    label: "Notte",
    top: "#050b1e",
    horizon: "#263a66",
    below: "#0a1020",
    sun: [-0.5, 0.62, -0.6],
    sunColor: "#b9ccff",
    glow: 0.18,
    disc: 5,
    clouds: 0.35,
    cloudColor: "#31406a",
    stars: 1,
    light: 1.1,
    ambient: 1,
    skyLight: "#7088c8",
    bounce: "#2a2c3e",
    night: 1,
    exposure: 1.1,
    bloom: 0.42,
    rays: 0.22,
    fog: "#1b2a4d",
  },
};

const fragmentShader = `
  uniform vec3 top, horizon, below, sunColor, cloudColor, sunDirection;
  uniform float glow, disc, clouds, stars, time, cover, flash;
  varying vec3 vDirection;

  float hash(vec3 p) {
    p = fract((p + 311.0) * vec3(0.1031, 0.1137, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(vec3(i, 1.0)), hash(vec3(i + vec2(1.0, 0.0), 1.0)), f.x),
      mix(hash(vec3(i + vec2(0.0, 1.0), 1.0)), hash(vec3(i + 1.0, 1.0)), f.x),
      f.y
    );
  }
  float layers(vec2 p) {
    float sum = 0.0;
    float weight = 0.5;
    for (int i = 0; i < 5; i++) {
      sum += noise(p) * weight;
      p = p * 2.03 + 7.1;
      weight *= 0.5;
    }
    return sum;
  }

  void main() {
    vec3 d = normalize(vDirection);
    float toSun = max(dot(d, sunDirection), 0.0);
    vec3 color = mix(horizon, top, pow(clamp(d.y, 0.0, 1.0), 0.48));
    color += sunColor * glow * (pow(toSun, 6.0) * 0.22 + pow(toSun, 70.0) * 0.6);
    if (stars > 0.0 && d.y > 0.0) {
      vec3 cell = floor(d * 190.0);
      float star = step(0.9965, hash(cell)) * smoothstep(0.55, 0.0, length(fract(d * 190.0) - 0.5));
      color += star * stars * smoothstep(0.0, 0.3, d.y) * (0.6 + 1.6 * hash(cell + 3.0));
    }
    color += sunColor * disc * smoothstep(0.9993, 0.9997, toSun);
    if (d.y > 0.0) {
      vec2 place = d.xz / (d.y + 0.12) * 1.15 + 40.5 + time * 0.004;
      float cover = smoothstep(mix(0.48, 0.02, cover), mix(0.78, 0.55, cover), layers(place)) * smoothstep(0.02, 0.22, d.y) * clouds;
      vec3 lit = cloudColor + sunColor * pow(toSun, 3.0) * glow * 0.35;
      color = mix(color, lit, cover);
    }
    color += vec3(0.55, 0.62, 0.8) * flash * (0.35 + 0.65 * smoothstep(-0.1, 0.4, d.y));
    color = mix(color, below, smoothstep(0.0, -0.12, d.y));
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createSky(renderer, scene) {
  const colors = ["top", "horizon", "below", "sunColor", "cloudColor"];
  const numbers = ["glow", "disc", "clouds", "stars"];
  const uniforms = {
    time: { value: 0 },
    cover: { value: 0 },
    flash: { value: 0 },
    sunDirection: { value: new THREE.Vector3() },
  };
  for (const name of colors) uniforms[name] = { value: new THREE.Color() };
  for (const name of numbers) uniforms[name] = { value: 0 };

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 32),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader: `
        varying vec3 vDirection;
        void main() {
          vDirection = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader,
    }),
  );
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);

  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.05;
  light.shadow.autoUpdate = false;
  const ambient = new THREE.HemisphereLight();
  scene.add(light, light.target, ambient);

  const generator = new THREE.PMREMGenerator(renderer);
  const reflections = new Map();
  let mood = null;
  let radius = 10;
  let weather = { dark: 0, cover: 0, fog: 0 };
  let flash = 0;

  /** Porta un colore verso il grigio della sua stessa luce, un po' più scuro. */
  function greyed(target, source, amount, level = 0.62) {
    target.set(source);
    const light = (target.r * 0.3 + target.g * 0.59 + target.b * 0.11) * level;
    return target.lerp(new THREE.Color(light * 0.93, light, light * 1.08), amount);
  }

  function apply() {
    const { dark, cover, fog } = weather;
    greyed(uniforms.top.value, mood.top, dark, 0.9);
    greyed(uniforms.horizon.value, mood.horizon, dark);
    greyed(uniforms.below.value, mood.below, dark);
    greyed(uniforms.cloudColor.value, mood.cloudColor, dark, 0.5);
    uniforms.sunColor.value.set(mood.sunColor);
    uniforms.glow.value = mood.glow * (1 - dark * 0.9);
    uniforms.disc.value = mood.disc * (1 - dark);
    uniforms.stars.value = mood.stars * (1 - dark);
    uniforms.clouds.value = THREE.MathUtils.lerp(mood.clouds, 0.96, cover);
    uniforms.cover.value = cover;
    uniforms.flash.value = flash;
    light.intensity = mood.light * (1 - dark * 0.82);
    ambient.intensity = mood.ambient * (1 + dark * 0.35) + flash * 3.5;
    greyed(ambient.color, mood.skyLight, dark * 0.7, 1);
    greyed(scene.fog.color, mood.fog, Math.max(dark, fog * 0.6), 0.7);
    scene.fog.near = radius * THREE.MathUtils.lerp(2.6, 0.1, fog);
    scene.fog.far = radius * THREE.MathUtils.lerp(15, 4.4, fog ** 0.6);
    scene.environmentIntensity = 0.7 * (1 - dark * 0.5);
  }

  function placeLight() {
    light.position.copy(uniforms.sunDirection.value).multiplyScalar(radius * 2.4);
    const reach = radius * 1.45;
    Object.assign(light.shadow.camera, {
      left: -reach,
      right: reach,
      top: reach,
      bottom: -reach,
      near: 0.1,
      far: radius * 5,
    });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.needsUpdate = true;
  }

  return {
    light,
    /** Quanto la luce disegna raggi nell'aria, tolte le nuvole. */
    shine: () => mood.rays * (1 - weather.dark * 0.9),
    fit(size) {
      radius = size;
      placeLight();
    },
    setMood(name) {
      mood = MOODS[name];
      uniforms.sunDirection.value.set(...mood.sun).normalize();
      light.color.set(mood.sunColor);
      ambient.groundColor.set(mood.bounce);
      renderer.toneMappingExposure = mood.exposure;
      // I vetri riflettono questo stesso cielo.
      if (!reflections.has(name)) {
        const studio = new THREE.Scene();
        const copy = new THREE.Mesh(dome.geometry, dome.material);
        copy.frustumCulled = false;
        copy.scale.setScalar(10);
        studio.add(copy);
        // Riflessi calcolati a cielo sereno: il maltempo li attenua soltanto.
        const now = weather;
        weather = { dark: 0, cover: 0, fog: 0 };
        apply();
        reflections.set(name, generator.fromScene(studio, 0, 0.1, 100).texture);
        weather = now;
      }
      scene.environment = reflections.get(name);
      apply();
      placeLight();
      return mood;
    },
    setWeather(next, lightning) {
      weather = next;
      flash = lightning;
      apply();
    },
    update(camera, seconds) {
      dome.position.copy(camera.position);
      dome.scale.setScalar(camera.far * 0.5);
      uniforms.time.value = seconds;
    },
  };
}
