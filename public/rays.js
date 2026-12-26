import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/addons/postprocessing/Pass.js";

const STEPS = 14;

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Per ogni punto cammina verso la scena e conta quanta aria è illuminata dal sole. */
const march = `
  precision highp sampler2DShadow;
  uniform sampler2D tDepth;
  uniform sampler2DShadow tShadow;
  uniform mat4 unproject, toShadow;
  uniform vec3 eye, sunDirection;
  uniform float reach, haze;
  varying vec2 vUv;
  void main() {
    vec4 spot = unproject * vec4(vec3(vUv, texture2D(tDepth, vUv).r) * 2.0 - 1.0, 1.0);
    vec3 path = spot.xyz / spot.w - eye;
    float far = min(length(path), reach);
    vec3 way = normalize(path);
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float light = 0.0;
    for (int i = 0; i < ${STEPS}; i++) {
      vec3 place = eye + way * far * (float(i) + jitter) / float(${STEPS});
      vec4 cell = toShadow * vec4(place, 1.0);
      cell.xyz /= cell.w;
      float open = 1.0;
      if (all(greaterThan(cell.xyz, vec3(0.0))) && all(lessThan(cell.xyz, vec3(1.0)))) {
        open = texture(tShadow, vec3(cell.xy, cell.z - 0.0015));
      }
      light += open * exp(-max(place.y, 0.0) / haze);
    }
    float toSun = max(dot(way, sunDirection), 0.0);
    float glow = 0.3 + 1.9 * pow(toSun, 4.0);
    gl_FragColor = vec4(vec3(light / float(${STEPS}) * glow * far / reach), 1.0);
  }
`;

const blend = `
  uniform sampler2D tDiffuse, tLight;
  uniform vec2 pixel;
  uniform vec3 tint;
  uniform float strength;
  varying vec2 vUv;
  void main() {
    float light = 0.0;
    // Quattro letture filtrate valgono una media di 4x4 punti.
    for (int i = 0; i < 4; i++) {
      light += texture2D(tLight, vUv + (vec2(i % 2, i / 2) * 2.0 - 1.0) * pixel).r;
    }
    light *= strength / 4.0;
    vec3 color = texture2D(tDiffuse, vUv).rgb;
    gl_FragColor = vec4(color * (1.0 - min(light * 0.35, 0.5)) + tint * light, 1.0);
  }
`;

/** Raggi di luce volumetrici, calcolati a metà risoluzione dalla mappa delle ombre. */
export class RaysPass extends Pass {
  constructor(camera, light) {
    super();
    this.camera = camera;
    this.light = light;
    this.strength = 0;
    this.radius = 10;
    this.close = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
    });
    const make = (fragmentShader, names) =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        depthTest: false,
        depthWrite: false,
        uniforms: Object.fromEntries(Object.entries(names).map(([key, value]) => [key, { value }])),
      });
    this.march = make(march, {
      tDepth: null,
      tShadow: null,
      unproject: new THREE.Matrix4(),
      toShadow: new THREE.Matrix4(),
      eye: new THREE.Vector3(),
      sunDirection: new THREE.Vector3(),
      reach: 1,
      haze: 1,
    });
    this.blend = make(blend, {
      tDiffuse: null,
      tLight: this.target.texture,
      pixel: new THREE.Vector2(),
      tint: new THREE.Color(),
      strength: 0,
    });
    this.quad = new FullScreenQuad(this.march);
  }

  setSize(width, height) {
    const [w, h] = [Math.ceil(width / 2), Math.ceil(height / 2)];
    this.target.setSize(w, h);
    this.blend.uniforms.pixel.value.set(1 / w, 1 / h);
  }

  render(renderer, writeBuffer, readBuffer) {
    const { camera, light, radius } = this;
    const lit = this.strength > 0.005 && light.shadow.map?.depthTexture;
    if (lit) {
      const { uniforms } = this.march;
      uniforms.tDepth.value = readBuffer.depthTexture;
      uniforms.tShadow.value = light.shadow.map.depthTexture;
      uniforms.unproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      uniforms.toShadow.value.copy(light.shadow.matrix);
      uniforms.eye.value.setFromMatrixPosition(camera.matrixWorld);
      uniforms.sunDirection.value.copy(light.position).normalize();
      // Tra i palazzi conta l'aria vicina: su tutta la città i raggi si perderebbero.
      uniforms.reach.value = this.close ? Math.min(26, radius * 4) : radius * 4;
      uniforms.haze.value = Math.max(3, radius * 0.22);
      this.quad.material = this.march;
      renderer.setRenderTarget(this.target);
      this.quad.render(renderer);
    }
    this.quad.material = this.blend;
    this.blend.uniforms.tDiffuse.value = readBuffer.texture;
    this.blend.uniforms.tint.value.copy(light.color);
    this.blend.uniforms.strength.value = lit ? this.strength : 0;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.target.dispose();
    this.march.dispose();
    this.blend.dispose();
    this.quad.dispose();
  }
}
