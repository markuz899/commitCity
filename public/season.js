/** Stagioni: tre quantità, tra 0 e 1, che i materiali leggono per cambiare aspetto. */
export const season = {
  snow: { value: 0 },
  autumn: { value: 0 },
  spring: { value: 0 },
  /** A zero quando il colore delle foglie è un dato (persone, rischi, ricerca). */
  leaves: { value: 1 },
};

const NOISE = `
  float seasonHash(vec2 p) { return fract(sin(dot(p, vec2(41.7, 289.3))) * 43758.5453); }
  float seasonNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = smoothstep(0.0, 1.0, fract(p));
    return mix(
      mix(seasonHash(i), seasonHash(i + vec2(1.0, 0.0)), f.x),
      mix(seasonHash(i + vec2(0.0, 1.0)), seasonHash(i + 1.0), f.x),
      f.y
    );
  }`;

const LEAVES = `
  float kindOfTree = seasonHash(floor(vRoot * 7.0));
  vec3 fall = mix(vec3(0.55, 0.13, 0.02), vec3(0.62, 0.36, 0.03), kindOfTree);
  fall = mix(fall, vec3(0.4, 0.04, 0.02), step(0.72, kindOfTree));
  diffuseColor.rgb = mix(diffuseColor.rgb, fall, uAutumn * uLeaves * 0.9);
  vec3 bloom = mix(vec3(0.8, 0.36, 0.48), vec3(0.85, 0.72, 0.74), fract(kindOfTree * 7.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, bloom, uSpring * uLeaves * step(0.62, kindOfTree) * 0.85);`;

const GRASS = `
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.5, 0.95, 0.5), uAutumn * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.95, 1.25, 0.8), uSpring * 0.7);`;

/** Aggiunge le stagioni a uno shader; `after` è il punto in cui il colore è definitivo. */
export function addSeason(shader, { snow = 1, extra = "", after = "#include <color_fragment>" }) {
  shader.uniforms.uSnow = season.snow;
  shader.uniforms.uAutumn = season.autumn;
  shader.uniforms.uSpring = season.spring;
  shader.uniforms.uLeaves = season.leaves;
  const inputs = `
    varying float vRise;
    varying vec2 vPlace;
    varying vec2 vRoot;`;
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${inputs}`)
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      mat4 seasonMatrix = modelMatrix;
      #ifdef USE_INSTANCING
        seasonMatrix = modelMatrix * instanceMatrix;
      #endif
      // Le normali si dividono per la scala al quadrato, o i pezzi stirati sembrano piani.
      mat3 turn = mat3(seasonMatrix);
      vec3 stretch = vec3(dot(turn[0], turn[0]), dot(turn[1], turn[1]), dot(turn[2], turn[2]));
      vRise = normalize(turn * (normal / stretch)).y;
      vPlace = (seasonMatrix * vec4(position, 1.0)).xz;
      vRoot = seasonMatrix[3].xz;`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
      uniform float uSnow, uAutumn, uSpring, uLeaves;
      ${inputs}
      ${NOISE}`,
    )
    .replace(
      after,
      `${after}
      {
        ${extra}
        float drift = 0.55 + 0.6 * seasonNoise(vPlace * 1.3) - 0.35 * seasonNoise(vPlace * 6.0);
        float cover = smoothstep(0.3, 0.8, vRise) * clamp(drift, 0.0, 1.0);
        cover = smoothstep(0.0, 0.55, cover * uSnow) * ${snow.toFixed(2)};
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7, 0.75, 0.83), cover * uSnow);
      }`,
    );
}

const extras = { plain: "", leaves: LEAVES, grass: GRASS };

/** Veste un materiale semplice con le stagioni. */
export function dress(material, kind = "plain", snow = 1) {
  material.onBeforeCompile = (shader) => addSeason(shader, { snow, extra: extras[kind] });
  // Lo stesso codice con parametri diversi non deve condividere il programma.
  material.customProgramCacheKey = () => `season-${kind}-${snow}`;
  return material;
}

export const grassSeason = (shader) => addSeason(shader, { extra: GRASS });
