import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { RaysPass } from "./rays.js";

/** Dal più bello al più leggero: si scende da soli se il computer fatica. */
export const LEVELS = [
  { name: "Massima", ratio: 2, samples: 4, shadow: 4096, heavy: true },
  { name: "Alta", ratio: 1.25, samples: 2, shadow: 4096, heavy: true },
  { name: "Media", ratio: 1, samples: 0, shadow: 2048, heavy: true },
  { name: "Leggera", ratio: 0.85, samples: 0, shadow: 1024, heavy: false },
];
const SLOW_FRAME = 1 / 38;
const WINDOW = 50;

const grade = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec3 color = texture2D(tDiffuse, vUv).rgb;
      float grey = dot(color, vec3(0.299, 0.587, 0.114));
      color = mix(vec3(grey), color, 1.1);
      color = mix(color, color * color * (3.0 - 2.0 * color), 0.22);
      color *= 1.0 - 0.34 * smoothstep(0.35, 0.85, length(vUv - 0.5));
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

/** Effetto plastico: a fuoco solo una fascia, come in una foto a un modellino. */
const miniature = {
  uniforms: { tDiffuse: { value: null }, shape: { value: 1.6 } },
  vertexShader: grade.vertexShader,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float shape;
    varying vec2 vUv;
    void main() {
      float away = smoothstep(0.07, 0.42, abs(vUv.y - 0.47));
      vec3 sum = texture2D(tDiffuse, vUv).rgb;
      for (int i = 1; i < 28; i++) {
        float angle = float(i) * 2.39996;
        vec2 shift = vec2(cos(angle) / shape, sin(angle)) * sqrt(float(i) / 28.0) * away * 0.016;
        sum += texture2D(tDiffuse, vUv + shift).rgb;
      }
      vec3 color = sum / 28.0;
      float grey = dot(color, vec3(0.299, 0.587, 0.114));
      gl_FragColor = vec4(clamp(mix(vec3(grey), color, 1.22) * 1.04, 0.0, 1.0), 1.0);
    }
  `,
};

export function createEffects(renderer, scene, camera, light) {
  let options = { bloom: true, rays: true, shadows: true, miniature: false, level: null };
  let level = 1;
  let composer = null;
  let bloom = null;
  let rays = null;
  let mini = null;
  let strength = 0;
  let radius = 10;
  let size = [1, 1];
  let frames = 0;
  let spent = 0;
  let warmup = 2.5;
  let rate = 0;

  function build() {
    composer?.passes.forEach((pass) => pass.dispose());
    composer?.dispose();
    composer = bloom = rays = mini = null;
    const { samples, shadow, heavy } = LEVELS[level];
    light.castShadow = options.shadows;
    light.shadow.mapSize.set(shadow, shadow);
    light.shadow.map?.dispose();
    light.shadow.map = null;
    light.shadow.needsUpdate = true;
    // Al livello più leggero si rinuncia agli effetti pesanti, ma non all'effetto plastico.
    const wantsBloom = options.bloom && heavy;
    const wantsRays = options.rays && options.shadows && heavy;
    if (wantsBloom || wantsRays || options.miniature) {
      const target = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        samples,
        depthTexture: wantsRays ? new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) : null,
      });
      composer = new EffectComposer(renderer, target);
      composer.addPass(new RenderPass(scene, camera));
      if (wantsRays) composer.addPass((rays = new RaysPass(camera, light)));
      if (wantsBloom) {
        bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), strength, 0.55, 1);
        composer.addPass(bloom);
      }
      composer.addPass(new OutputPass());
      composer.addPass(new ShaderPass(grade));
      if (options.miniature) composer.addPass((mini = new ShaderPass(miniature)));
    }
    setSize(...size);
  }

  function setSize(width, height, ratio) {
    size = [width, height];
    renderer.setPixelRatio(ratio ?? Math.min(devicePixelRatio, LEVELS[level].ratio));
    renderer.setSize(width, height, ratio === undefined);
    composer?.setPixelRatio(renderer.getPixelRatio());
    composer?.setSize(width, height);
    if (mini) mini.uniforms.shape.value = width / height;
  }

  build();
  return {
    setSize,
    setOptions(next) {
      options = next;
      level = next.level ?? 1;
      warmup = 2.5;
      frames = spent = 0;
      build();
    },
    setBloom(value) {
      strength = value;
      if (bloom) bloom.strength = value;
    },
    fit(value) {
      radius = value;
    },
    /** `close` è vero da terra e in volo, dove l'effetto plastico darebbe solo fastidio. */
    render({ shine, close }) {
      if (rays) {
        rays.strength = shine;
        rays.radius = radius;
        rays.close = close;
      }
      if (mini) mini.enabled = !close;
      if (composer) composer.render();
      else renderer.render(scene, camera);
    },
    status: () => ({ rate, name: LEVELS[level].name }),
    /** Dopo una scena nuova i primi istanti sono lenti per tutti: non contano. */
    rest() {
      warmup = 2.5;
      frames = spent = 0;
    },
    watch(delta) {
      warmup -= delta;
      if (warmup > 0) return;
      frames++;
      spent += delta;
      if (frames < WINDOW) return;
      rate = Math.round(frames / spent);
      const slow = spent / frames > SLOW_FRAME;
      frames = spent = 0;
      if (!slow || options.level !== null || level === LEVELS.length - 1) return;
      level++;
      warmup = 1.5;
      build();
    },
  };
}
