import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import { createDrone } from "./drone.js";
import { createEffects } from "./effects.js";
import { createGround } from "./ground.js";
import { createHunt } from "./hunt.js";
import { createLife } from "./life.js";
import { createRecorder, download, drawCard, makeCanvas } from "./share.js";
import { createSky, MOODS } from "./sky.js";
import { loadRemote, searchRepos } from "./remote.js";
import { parseRepoUrl, parseUser } from "./repo.js";
import { season } from "./season.js";
import { planTour, seasonAt, trackWeather } from "./story.js";
import { createStreet } from "./street.js";
import { COLORS, createTown, disposeGroup, nightAmount, OTHERS, pulseBeacons } from "./town.js";
import { createWalk } from "./walk.js";
import { createWeather } from "./weather.js";

const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const PLAY_SECONDS = 14;
const ORBIT_FOV = 42;

const params = new URLSearchParams(location.search);
// ?grafica=0 (massima) … 3 (leggera) fissa la qualità; altrimenti si adatta da sola.
const fixedLevel = /^[0-3]$/.test(params.get("grafica")) ? Number(params.get("grafica")) : null;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0, 1, 2);
const camera = new THREE.PerspectiveCamera(ORBIT_FOV, 1, 0.1, 2000);
const controls = new MapControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.04;
controls.minDistance = 2;

const sky = createSky(renderer, scene);
const weather = createWeather(scene, sky);
const effects = createEffects(renderer, scene, camera, sky.light);
const marker = new THREE.Mesh(
  new THREE.ConeGeometry(0.35, 0.8, 4).rotateX(Math.PI),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.7, 0.3), fog: false }),
);
marker.visible = false;
scene.add(marker);

function readSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem("effetti")) ?? {};
  } catch {
    // Valori illeggibili o memoria negata: si parte da quelli iniziali.
  }
  return fixedLevel === null ? saved : { ...saved, level: fixedLevel };
}

/** Il mondo mostrato: una città, oppure due in una sfida. */
let world = null;
let cursor = 0;
let playing = false;
let selected = null;
let flight = null;
let mode = "folder";
let tour = null;
let hunt = null;
let onlyAuthor = null;
let query = "";
let foundAt = -1;
let authorIds = new Map();
let labels = [];
let recording = null;
let writtenCursor = null;
let grown = false;
let forecastKind = null;
let seasonGoal = { snow: 0, autumn: 0, spring: 0 };
const settings = {
  heavy: true,
  rays: true,
  bloom: true,
  shadows: true,
  street: true,
  weather: true,
  seasons: true,
  miniature: false,
  level: null,
  ...readSettings(),
};
let forecastSince = 0;

const formatDate = (date) =>
  new Date(date).toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" });
const formatCount = (count) => count.toLocaleString("it-IT", { useGrouping: "always" });
const inCity = () => $("intro").hidden;

const authorColor = (author) => {
  const id = authorIds.get(author);
  return id === undefined ? OTHERS : COLORS[id];
};

const calmColor = new THREE.Color("#4f9d69");
const warnColor = new THREE.Color("#e9b13b");
const riskyColor = new THREE.Color("#d2341f");
function riskColor(level) {
  const color = calmColor.clone();
  if (level < 0.4) return color.lerp(warnColor, level / 0.4);
  return color.copy(warnColor).lerp(riskyColor, (level - 0.4) / 0.6);
}

/** Il colore di un edificio secondo la vista scelta. */
function colorOf(town, index) {
  const { author, district } = town.commits[index];
  if (mode === "author") return authorColor(author);
  if (mode === "risk") return riskColor(town.risk.get(district).level);
  return COLORS[town.buildings[index].district % COLORS.length];
}

// ---------- Linea del tempo ----------

/** Con una città il cursore conta i commit; in una sfida è una data comune a entrambe. */
function setTimeline(towns) {
  if (towns.length === 1) {
    world.start = 0;
    world.end = towns[0].end;
    return;
  }
  for (const town of towns) {
    let latest = 0;
    town.times = town.commits.map(({ date }) => (latest = Math.max(latest, Date.parse(date))));
  }
  world.start = Math.min(...towns.map(({ times }) => times[0])) - 1;
  world.end = Math.max(...towns.map(({ times }) => times.at(-1)));
}

function countAt(town) {
  if (!town.times) return Math.min(town.commits.length, Math.ceil(cursor));
  let low = 0;
  let high = town.times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (town.times[middle] <= cursor) low = middle + 1;
    else high = middle;
  }
  return low;
}

function growTowns(delta) {
  for (const town of world.towns) {
    const before = town.shown;
    let target = cursor;
    if (town.times) {
      target = (countAt(town) / town.commits.length) * town.end;
      const gap = target - town.shown;
      if (Math.abs(gap) > 0.02) target = town.shown + gap * Math.min(1, delta * 7);
    }
    town.grow(target);
    grown ||= town.shown !== before;
    const born = Math.floor(town.shown);
    if (playing && born > before && born > 0 && born <= town.commits.length) {
      world.life.push(town, born - 1);
    }
  }
}

function writeTimeline() {
  if (writtenCursor === cursor) return;
  if (!inCity()) {
    updateSeason();
    return;
  }
  writtenCursor = cursor;
  updateForecast();
  const [town] = world.towns;
  $("range").value = cursor;
  $("date").textContent = town.times
    ? formatDate(cursor)
    : formatDate(town.commits[Math.max(0, countAt(town) - 1)].date);
  $("range").setAttribute("aria-valuetext", $("date").textContent);
  if (world.towns.length === 2) writeScore();
}

// ---------- Meteo ----------

/** L'ora mostrata: quella del commit raggiunto o, a storia finita, adesso. */
function shownTime() {
  if (cursor >= world.end) return Date.now();
  const [town] = world.towns;
  if (town.times) return cursor;
  return Date.parse(town.commits[Math.max(0, countAt(town) - 1)].date);
}

function updateForecast() {
  updateSeason();
  if (!inCity() || !settings.weather) {
    weather.set("sereno");
    $("forecast").textContent = "";
    forecastKind = null;
    return;
  }
  const now = performance.now();
  const { kind, text } = world.weatherAt(shownTime());
  // Rivedendo anni in pochi secondi il tempo cambierebbe a scatti: ogni stato dura un po'.
  if (playing && forecastKind && kind !== forecastKind && now - forecastSince < 1400) return;
  if (kind !== forecastKind) {
    forecastKind = kind;
    forecastSince = now;
    weather.set(kind);
  }
  // D'inverno la pioggia è neve.
  const cold = seasonGoal.snow > 0.5;
  $("forecast").textContent = cold
    ? text.replace(/^Pioggia/, "Neve").replace(/^Temporale/, "Bufera di neve")
    : text;
}

// ---------- Stagioni ----------

const noSeason = { snow: 0, autumn: 0, spring: 0 };

function updateSeason() {
  seasonGoal = settings.seasons ? seasonAt(shownTime()) : noSeason;
}

function blendSeason(delta) {
  const blend = calm ? 1 : 1 - Math.exp(-delta * 5);
  for (const key of Object.keys(noSeason)) {
    season[key].value += (seasonGoal[key] - season[key].value) * blend;
  }
}

// ---------- Pannello degli effetti ----------

const heavyNames = ["rays", "bloom", "shadows", "street"];

function applySettings() {
  const { heavy, miniature, level } = settings;
  const wants = (name) => heavy && settings[name];
  effects.setOptions({
    rays: wants("rays"),
    bloom: wants("bloom"),
    shadows: wants("shadows"),
    miniature,
    level,
  });
  if (world) {
    world.street.group.visible = wants("street");
    updateForecast();
  }
  const form = $("settings");
  for (const name of ["heavy", ...heavyNames, "weather", "seasons", "miniature"]) {
    form.elements[name].checked = settings[name];
  }
  form.elements.level.value = level ?? "";
  $("heavy-group").disabled = !heavy;
  // I raggi nascono dalle ombre: senza, non possono esistere.
  form.elements.rays.disabled = !settings.shadows;
}

$("settings").onchange = ({ target }) => {
  settings[target.name] =
    target.name === "level" ? (target.value === "" ? null : Number(target.value)) : target.checked;
  try {
    // Il livello imposto dall'indirizzo vale solo per questa visita.
    if (fixedLevel === null) localStorage.setItem("effetti", JSON.stringify(settings));
  } catch {
    // Senza memoria locale le scelte valgono solo per questa visita.
  }
  applySettings();
};
$("settings").onsubmit = (event) => event.preventDefault();

function writeRate() {
  if (!$("settings").matches(":popover-open")) return;
  const { rate, name } = effects.status();
  $("rate").textContent = rate
    ? `${rate} immagini al secondo, nitidezza ${name.toLowerCase()}.`
    : "Misuro la fluidità…";
}

function setPlaying(on) {
  playing = on;
  const waiting = world && cursor < world.end ? "Continua" : "Rivedi";
  $("play").textContent = on ? "Pausa" : waiting;
}

// ---------- Costruzione del mondo ----------

function buildWorld(list) {
  if (world) {
    world.ground.dispose();
    [...world.towns, world.life, world.ground, world.street].forEach(({ group }) =>
      disposeGroup(group),
    );
  }
  const towns = list.map(createTown);
  world = { towns };
  let halfX = towns[0].radius;
  if (towns.length === 2) {
    const [a, b] = towns;
    const gap = Math.max(6, (a.radius + b.radius) * 0.12);
    halfX = a.radius + b.radius + gap / 2;
    a.group.position.x = a.radius - halfX;
    b.group.position.x = halfX - b.radius;
  }
  world.halfX = halfX;
  world.halfZ = Math.max(...towns.map(({ radius }) => radius));
  world.radius = Math.max(halfX, world.halfZ);
  world.top = Math.max(...towns.map(({ top }) => top));
  setTimeline(towns);

  const counts = new Map();
  for (const { author } of towns.flatMap(({ commits }) => commits)) {
    counts.set(author, (counts.get(author) ?? 0) + 1);
  }
  world.authors = [...counts].sort((a, b) => b[1] - a[1]);
  authorIds = new Map(world.authors.slice(0, COLORS.length).map(([name], id) => [name, id]));
  world.life = createLife(world);
  world.ground = createGround(world);
  world.ground.setMood(MOODS[moodName]);
  world.street = createStreet(world);
  world.street.group.visible = settings.heavy && settings.street;
  scene.add(
    ...towns.map(({ group }) => group),
    world.life.group,
    world.ground.group,
    world.street.group,
  );

  const { radius } = world;
  controls.maxDistance = radius * 5;
  sky.fit(radius);
  effects.fit(radius);
  world.weatherAt = trackWeather(towns.flatMap(({ commits }) => commits));
  weather.fit(world);
  forecastKind = null;
  updateForecast();

  mode = "folder";
  onlyAuthor = null;
  query = $("search").value = "";
  flight = null;
  writtenCursor = null;
  select(null);
  repaint();
}

const moodNames = Object.keys(MOODS);
let moodName = "tramonto";

function setMood(name) {
  moodName = name;
  const mood = sky.setMood(name);
  const next = moodNames[(moodNames.indexOf(name) + 1) % moodNames.length];
  document.body.classList.toggle("night", name === "notte");
  document.body.dataset.mood = name;
  $("night").textContent = MOODS[next].label;
  nightAmount.value = mood.night;
  effects.setBloom(mood.bloom);
  world?.ground.setMood(mood);
}

// ---------- Colori, filtri e ricerca ----------

function currentMatch() {
  if (onlyAuthor === null && !query) return null;
  return (commit) => {
    if (onlyAuthor !== null && commit.author !== onlyAuthor) return false;
    const text = `${commit.subject}\n${commit.author}\n${commit.tags?.join(" ")}`;
    return text.toLowerCase().includes(query);
  };
}

function matches() {
  const match = currentMatch();
  if (!match) return [];
  return world.towns.flatMap((town) =>
    town.commits.flatMap((commit, index) => (match(commit) ? [{ town, index }] : [])),
  );
}

function repaint() {
  const match = currentMatch();
  world.towns.forEach((town) => town.paint({ mode, colorOf, match }));
  // Foglie colorate dalla stagione solo quando il loro colore non è un dato.
  season.leaves.value = mode === "folder" && !match ? 1 : 0;
  for (const name of ["folder", "author", "risk"]) {
    $(`by-${name}`).setAttribute("aria-pressed", mode === name);
  }
  $("note").hidden = mode !== "risk";
  foundAt = -1;
  if (!query) {
    $("found").textContent = "";
    return;
  }
  const count = matches().length;
  $("found").textContent =
    {
      0: "Nessun commit trovato.",
      1: "1 commit trovato. Premi Invio per raggiungerlo.",
    }[count] ?? `${formatCount(count)} commit trovati. Premi Invio per visitarli.`;
}

function makeRow({ color, name, count, pressed, onclick }) {
  const row = document.createElement("li");
  const button = document.createElement("button");
  const swatch = document.createElement("i");
  const text = document.createElement("span");
  const number = document.createElement("b");
  swatch.style.background = color;
  text.textContent = name;
  number.textContent = formatCount(count);
  button.append(swatch, text, number);
  if (pressed !== undefined) button.setAttribute("aria-pressed", pressed);
  button.onclick = onclick;
  row.append(button);
  return row;
}

function writeList() {
  const rows = [];
  if (mode === "author") {
    for (const [name, count] of world.authors.slice(0, 40)) {
      rows.push(
        makeRow({
          color: authorColor(name),
          name,
          count,
          pressed: onlyAuthor === name,
          onclick() {
            onlyAuthor = onlyAuthor === name ? null : name;
            repaint();
            [...$("districts").children].forEach((row, i) =>
              row.firstChild.setAttribute("aria-pressed", world.authors[i][0] === onlyAuthor),
            );
          },
        }),
      );
    }
  } else {
    for (const town of world.towns) {
      if (world.towns.length > 1) {
        const head = document.createElement("li");
        head.className = "head";
        head.textContent = town.name;
        rows.push(head);
      }
      const risky = mode === "risk";
      const level = ({ name }) => town.risk.get(name).level;
      const list = risky ? [...town.districts].sort((a, b) => level(b) - level(a)) : town.districts;
      for (const district of list) {
        const { id, name, x, z, size } = district;
        rows.push(
          makeRow({
            color: risky ? riskColor(level(district)).getStyle() : COLORS[id % COLORS.length],
            name,
            count: risky ? town.risk.get(name).fixes : district.count,
            onclick: () => flyTo(x + town.group.position.x, z, size * 1.3 + 12),
          }),
        );
      }
    }
  }
  $("districts").replaceChildren(...rows);
}

function colorBy(name) {
  mode = name;
  onlyAuthor = null;
  repaint();
  writeList();
}

function visitNext() {
  const found = matches();
  if (!found.length) return;
  foundAt = (foundAt + 1) % found.length;
  const { town, index } = found[foundAt];
  if (!town.isUp(index)) {
    cursor = world.end;
    setPlaying(false);
  }
  const { x, z, height } = town.buildings[index];
  select(found[foundAt]);
  flyTo(x + town.group.position.x, z, height + 12);
  $("found").textContent = `Commit ${foundAt + 1} di ${formatCount(found.length)}`;
}

// ---------- Selezione ----------

function describe({ town, index }) {
  const { author, date, files, district, kind, tags } = town.commits[index];
  const changed = files === 1 ? "1 file modificato, " : `${formatCount(files)} file modificati, `;
  // Online il numero di file è una stima che serve solo all'altezza: non si dichiara.
  const size = town.rough ? "" : changed;
  const special = {
    origin: "Primo commit della repo. ",
    build:
      town.buildings[index].landmark && !town.rough ? "Il commit più grande del quartiere. " : "",
    release: `Release ${tags?.slice(0, 3).join(", ")}. `,
  }[kind];
  return {
    who: `${author}, ${formatDate(date)}`,
    what: `${special ?? ""}${size}quartiere ${district}`,
  };
}

function select(hit) {
  selected = hit;
  $("detail").hidden = !hit;
  marker.visible = Boolean(hit);
  if (!hit) return;
  const { town, index } = hit;
  const commit = town.commits[index];
  const { x, z, height } = town.buildings[index];
  const extra = { release: 2, origin: 1 }[commit.kind] ?? 0;
  marker.position.set(x + town.group.position.x, height + 1.7 + extra, z);
  const { who, what } = describe(hit);
  $("subject").textContent = commit.subject || "(senza messaggio)";
  $("who").textContent = who;
  $("what").textContent = what;
  $("open").href = (town.bases?.[commit.district] ?? town.commitBase) + commit.hash;
}

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
function hitAt(x, y, far = Infinity) {
  pointer.set(x, y);
  raycaster.far = far;
  raycaster.setFromCamera(pointer, camera);
  const parts = world.towns.flatMap((town) => town.parts);
  const [hit] = raycaster.intersectObjects(parts, false);
  if (!hit) return null;
  const { town, indexes } = hit.object.userData;
  const index = indexes[hit.instanceId ?? 0];
  return town.isUp(index) ? { town, index } : null;
}
const hitUnder = (event) =>
  hitAt((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2);

// ---------- Etichette ----------

function makeLabels() {
  const list = [];
  for (const town of world.towns) {
    const shift = town.group.position.x;
    for (const { name, x, z, top, first } of town.districts) {
      list.push({ text: name, x: x + shift, y: top + 0.8, z, up: () => town.isUp(first) });
    }
    for (const { name, x, z, top, first } of town.districts) {
      const { hot, fixes } = town.risk.get(name);
      if (!hot) continue;
      const up = () => mode === "risk" && town.isUp(first);
      const text = `${fixes} correzioni recenti`;
      list.push({ text, kind: "risk", x: x + shift, y: top + 3.4, z, up });
    }
    const releases = town.commits.flatMap(({ tags }, index) =>
      tags.length ? [{ index, tag: tags[0] }] : [],
    );
    const major = releases.filter(({ tag }) => /(^|[^\d.])\d+\.0(\.0)?$/.test(tag));
    for (const { index, tag } of (releases.length > 6 && major.length ? major : releases).slice(
      major.length ? -12 : -6,
    )) {
      const { x, z, height } = town.buildings[index];
      const up = () => town.isUp(index);
      list.push({ text: tag, kind: "release", x: x + shift, y: height + 2.4, z, up });
    }
    if (town.commits[0].kind === "origin") {
      const { x, z } = town.buildings[0];
      const up = () => town.isUp(0);
      list.push({ text: "Primo commit", kind: "first", x: x + shift, y: 3.2, z, up });
    }
  }
  for (const label of world.life.labels) list.push({ ...label, kind: "cloud", up: () => true });
  // In primo piano ciò che spiega la città: quartieri e cloud, poi le release.
  list.sort((a, b) => (a.kind === "release") - (b.kind === "release"));
  labels = list.map((label) => {
    const item = document.createElement("span");
    item.textContent = label.text;
    if (label.kind) item.className = label.kind;
    return { ...label, item };
  });
  $("labels").replaceChildren(...labels.map(({ item }) => item));
}

const projected = new THREE.Vector3();
function placeLabels() {
  const taken = [];
  for (const label of labels) {
    projected.set(label.x, label.y, label.z).project(camera);
    const left = ((projected.x + 1) / 2) * innerWidth;
    const y = ((1 - projected.y) / 2) * innerHeight;
    // Larghezza misurata una volta sola: leggerla a ogni frame costringe a ricalcolare la pagina.
    label.box ??= label.item.offsetWidth;
    const clash = taken.some(
      ([l, t, w]) => Math.abs(l - left) < (w + label.box) / 2 + 6 && Math.abs(t - y) < 28,
    );
    const show = !piloting() && !tour && label.up() && projected.z < 1 && !clash;
    label.item.style.visibility = show ? "visible" : "hidden";
    if (!show) continue;
    taken.push([left, y, label.box]);
    label.item.style.transform = `translate(${left}px, ${y}px) translate(-50%, -100%)`;
  }
}

// ---------- Schermate ----------

const HOW_TO = {
  walk: "WASD o frecce per camminare, Maiusc per correre, Esc per uscire",
  fly: "WASD per volare, Spazio sale, C scende, Maiusc turbo, V cambia vista, Esc per uscire",
};

function setPanels(where) {
  $("intro").hidden = where !== "intro";
  for (const id of ["side", "time", "tools"]) $(id).hidden = where !== "city";
  const outside = where === "walk" || where === "fly";
  for (const id of ["aim", "walkbar", "ahead"]) $(id).hidden = !outside;
  $("flight").hidden = where !== "fly";
  if (outside) $("how").textContent = HOW_TO[where];
  $("guide").hidden = where !== "tour";
  $("score-bar").hidden = !(where === "walk" && hunt);
  $("sign").hidden = $("tip").hidden = true;
  $("detail").hidden = where !== "city" || !selected;
}

function frameWorld() {
  const { towns, radius, halfX } = world;
  controls.target.set(0, world.top * 0.3, 0);
  const aspect = innerWidth / innerHeight;
  if (towns.length === 2) {
    const distance = (halfX * 3.3) / Math.min(1.6, aspect);
    camera.position.set(0, distance * 0.36, distance * 0.93);
  } else {
    const far = aspect < 1 ? 2.6 : 1.6;
    camera.position.set(radius * far, radius * far * 0.5, radius * far);
  }
}

function writeSummary() {
  const [first, second] = world.towns;
  $("score").hidden = !second;
  $("by-folder").textContent = first.repos && !second ? "Repo" : "Cartelle";
  $("duel").textContent = second ? "Fine sfida" : "Sfida";
  if (second) {
    document.title = `${first.name} contro ${second.name} · Commit City`;
    $("name").textContent = "Sfida tra città";
    $("summary").textContent = "Crescono insieme, sulle date vere dei commit.";
    return;
  }
  document.title = `${first.name} · Commit City`;
  $("name").textContent = first.name;
  const count = formatCount(first.commits.length);
  const since = formatDate(first.commits[0].date);
  if (first.repos) {
    const { shown, total } = first.repos;
    const which = shown < total ? `Le ${shown} repo più recenti su ${total}` : `${shown} repo`;
    $("summary").textContent = `${which}, ${count} commit dal ${since}`;
    return;
  }
  $("summary").textContent = first.partial
    ? `Ultimi ${count} commit, dal ${since}`
    : `${count} commit dal ${since}`;
}

function writeScore() {
  const totals = world.towns.map((town) => {
    const done = town.commits.slice(0, countAt(town));
    return {
      Commit: done.length,
      Persone: new Set(done.map(({ author }) => author)).size,
      Release: done.filter(({ kind }) => kind === "release").length,
      Correzioni: done.filter(({ kind }) => kind === "fix").length,
    };
  });
  const cell = (tag, text, ahead) => {
    const item = document.createElement(tag);
    item.textContent = text;
    if (ahead) item.className = "ahead";
    return item;
  };
  const line = (cells) => {
    const row = document.createElement("tr");
    row.append(...cells);
    return row;
  };
  const names = world.towns.map(({ name }) => cell("th", name.split("/").at(-1)));
  const rows = Object.keys(totals[0]).map((key) => {
    const [a, b] = totals.map((total) => total[key]);
    const cells = [cell("td", formatCount(a), a > b), cell("td", formatCount(b), b > a)];
    return line([cell("td", key), ...cells]);
  });
  $("score").replaceChildren(line([cell("td", ""), ...names]), ...rows);
}

function showCity(list) {
  buildWorld(list);
  effects.rest();
  makeLabels();
  writeSummary();
  writeList();
  setPanels("city");
  resize();
  $("range").min = world.start;
  $("range").max = world.end;
  controls.enabled = true;
  frameWorld();
  cursor = calm ? world.end : world.start;
  setPlaying(!calm);
}

/** Una città inventata fa da sfondo alla pagina iniziale. */
function showIntro() {
  const names = ["a", "a", "a", "b", "b", "c", "d", "e", "f"];
  const commits = Array.from({ length: 420 }, (_, i) => {
    const hash = ((i * 2654435761) >>> 0).toString(16).padStart(8, "0");
    const n = parseInt(hash.slice(2, 6), 16);
    return {
      hash,
      author: "",
      tags: [],
      date: `2026-01-01T${String(n % 24).padStart(2, "0")}:00:00Z`,
      files: 1 + Math.floor(((n % 97) / 97) ** 4 * 160),
      kind: n % 31 ? ["build", "build", "fix", "care"][n % 4] : "release",
      district: names[n % names.length],
    };
  });
  const links = ["b", "c", "d"].map((name, i) => ({ between: ["a", name], count: 3 - i }));
  buildWorld([{ commits, links }]);
  labels = [];
  $("labels").replaceChildren();
  setPanels("intro");
  updateForecast();
  resize();
  document.title = "Commit City";
  controls.enabled = false;
  cursor = world.end;
  setPlaying(false);
  controls.target.set(0, 0, 0);
  camera.position.set(world.radius * 1.25, world.radius * 0.6, world.radius * 1.25);
}

// ---------- Caricamento e indirizzi ----------

/** Nella versione online non c'è un server: alcune città sono file già pronti (vedi pages.js). */
const online = JSON.parse($("cities")?.textContent ?? "null");
const KEEP_MS = 12 * 60 * 60 * 1000;

/** Le altre arrivano dalle API pubbliche, che sono contate: le tengo da parte per mezza giornata. */
async function loadOnline(link) {
  const target = parseUser(link) ?? parseRepoUrl(link);
  const web = target.web.toLowerCase();
  const ready = online.find((city) => city.web.toLowerCase() === web);
  if (ready) return (await fetch(ready.file)).json();

  const key = `city:${web}`;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && Date.now() - saved.at < KEEP_MS) return saved.city;
  } catch {
    // Memoria negata o illeggibile: si chiede di nuovo.
  }
  const city = await loadRemote(link);
  try {
    const old = Object.keys(localStorage).filter((name) => name.startsWith("city:"));
    // ponytail: tengo solo le ultime città viste, senza ordine d'uso.
    if (old.length > 7) old.forEach((name) => localStorage.removeItem(name));
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), city }));
  } catch {
    // Spazio finito: la città si vede lo stesso.
  }
  return city;
}

function openGallery() {
  const source = document.createElement("a");
  source.href = "https://github.com/markuz899/commitCity";
  source.textContent = "avvia Commit City sul tuo computer";
  $("lead").replaceChildren(
    "Cerca una repo pubblica e cammina nella città dei suoi ultimi 500 commit. ",
    "Per la storia completa e le repo private, ",
    source,
    ".",
  );
  const label = document.createElement("span");
  label.textContent = "Prova con";
  const buttons = online.map(({ web, name }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.repo = web;
    button.textContent = name;
    return button;
  });
  document.querySelector(".samples").replaceChildren(label, ...buttons);
  document.querySelector('label[for="link"]').textContent = "Nome della repo, utente o link";
  $("link").placeholder = "Per esempio: react";
  $("go").textContent = "Cerca";
}
if (online) openGallery();

/** Un link o "utente/progetto" apre la città; qualsiasi altra parola è una ricerca. */
async function searchOrLoad(text) {
  $("results").replaceChildren();
  if (/^[\w-]+\/[\w.-]+$/.test(text)) return load([`https://github.com/${text}`]);
  if (/[/:]/.test(text)) return load([text]);

  const mine = ++request;
  $("go").disabled = true;
  $("status").className = "";
  $("status").textContent = "Cerco…";
  try {
    const found = await searchRepos(text);
    if (mine !== request) return;
    const option = (title, detail, link) => {
      const button = document.createElement("button");
      const note = document.createElement("span");
      button.type = "button";
      note.textContent = detail;
      button.append(title, note);
      button.onclick = () => load([link]);
      const item = document.createElement("li");
      item.append(button);
      return item;
    };
    const items = found.map(({ name, stars, web }) =>
      option(name, `${formatCount(stars)} stelle`, web),
    );
    if (parseUser(text)) items.push(option(`Utente ${text}`, "tutte le sue repo", text));
    $("results").replaceChildren(...items);
    $("status").textContent = found.length ? "" : "Nessuna repo con questo nome su GitHub.";
  } catch (error) {
    if (mine !== request) return;
    $("status").className = "error";
    $("status").textContent = error.message;
  } finally {
    $("go").disabled = false;
  }
}

async function fetchCity(link) {
  if (online) return loadOnline(link);
  let response;
  try {
    response = await fetch(`api/city?repo=${encodeURIComponent(link)}`);
  } catch {
    throw new Error("Il server non risponde. È acceso?");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function remember(list) {
  const query = new URLSearchParams();
  list.forEach(({ web }, i) => query.set(i ? "vs" : "repo", web));
  if (fixedLevel !== null) query.set("grafica", fixedLevel);
  history.pushState(null, "", `?${query}`);
}

let request = 0;
async function load(links, { save = true, status = $("status"), button = $("go") } = {}) {
  const mine = ++request;
  button.disabled = true;
  status.className = "";
  status.textContent =
    "Scarico la storia dei commit. Repo grandi e metropoli richiedono un minuto.";
  try {
    const list = await Promise.all(links.map(fetchCity));
    if (mine !== request) return;
    status.textContent = "";
    if (save) remember(list);
    $("rival").close();
    showCity(list);
  } catch (error) {
    if (mine !== request) return;
    status.className = "error";
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function route() {
  request++;
  endTour();
  walk.exit();
  drone.exit();
  stopRecording(false);
  $("rival").close();
  $("status").textContent = "";
  showIntro();
  const query = new URLSearchParams(location.search);
  const links = [query.get("repo"), query.get("vs")].filter(Boolean);
  if (!links.length) return;
  $("link").value = links[0];
  load(links, { save: false });
}

// ---------- Cartolina e video ----------

function cardText() {
  const [first, second] = world.towns;
  const night = document.body.classList.contains("night");
  const right = $("date").textContent;
  if (second) {
    const [a, b] = world.towns.map((town) => formatCount(countAt(town)));
    const title = `${first.name} contro ${second.name}`;
    return { night, right, title, stats: `${a} commit contro ${b}` };
  }
  const done = first.commits.slice(0, countAt(first));
  const people = new Set(done.map(({ author }) => author)).size;
  const releases = done.filter(({ kind }) => kind === "release").length;
  const stats = [
    `${formatCount(done.length)} commit`,
    people === 1 ? "1 persona" : `${formatCount(people)} persone`,
    releases && (releases === 1 ? "1 release" : `${formatCount(releases)} release`),
  ];
  return { night, right, title: first.name, stats: stats.filter(Boolean).join(", ") };
}

const fileName = () =>
  world.towns.map(({ name }) => name.replace(/[^\w.-]+/g, "-")).join("-contro-");

function savePostcard() {
  const context = makeCanvas(1920, 1200);
  const marked = marker.visible;
  marker.visible = false;
  effects.setSize(1920, 1020, 1);
  camera.clearViewOffset();
  camera.aspect = 1920 / 1020;
  camera.updateProjectionMatrix();
  effects.render({ shine: sky.shine(), close: false });
  drawCard(context, canvas, cardText());
  marker.visible = marked;
  resize();
  context.canvas.toBlob((blob) => download(blob, `${fileName()}.png`));
}

function startRecording() {
  const context = makeCanvas(1280, 720);
  drawCard(context, canvas, cardText());
  const recorder = createRecorder(context);
  if (!recorder) {
    $("video").textContent = "Video non supportato";
    $("video").disabled = true;
    return;
  }
  recording = { context, recorder, hold: 1.8 };
  $("video").textContent = "Ferma video";
  // Il video è più largo della finestra: arretro un po' per non tagliare i grattacieli.
  camera.position.sub(controls.target).multiplyScalar(1.25).add(controls.target);
  resize();
  select(null);
  cursor = world.start;
  setPlaying(true);
}

async function stopRecording(save) {
  if (!recording) return;
  const { recorder } = recording;
  const name = fileName();
  recording = null;
  $("video").textContent = "Video";
  resize();
  const { blob, extension } = await recorder.stop();
  if (save) download(blob, `${name}.${extension}`);
}

function recordFrame(delta) {
  if (!recording) return;
  drawCard(recording.context, canvas, cardText());
  if (cursor < world.end) return;
  recording.hold -= delta;
  if (recording.hold < 0) stopRecording(true);
}

// ---------- Movimento ----------

let orbitView = null;
const walk = createWalk({
  camera,
  canvas,
  onExit() {
    endHunt();
    landView();
  },
});
const drone = createDrone({ scene, camera, canvas, onExit: landView });
const piloting = () => walk.active || drone.active;

/** Torna alla vista dall'alto com'era prima di camminare o volare. */
function landView() {
  camera.near = 0.1;
  camera.far = world.radius * 20;
  camera.fov = ORBIT_FOV;
  camera.position.copy(orbitView.position);
  controls.target.copy(orbitView.target);
  controls.enabled = true;
  setPanels("city");
  resize();
}

function startFlight() {
  orbitView = { position: camera.position.clone(), target: controls.target.clone() };
  flight = null;
  controls.enabled = false;
  marker.visible = false;
  signed = null;
  drone.enter(world, controls.target);
  setPanels("fly");
  resize();
}

function startWalk(hunting) {
  orbitView = { position: camera.position.clone(), target: controls.target.clone() };
  flight = null;
  controls.enabled = false;
  const [town] = world.towns;
  const shift = town.group.position.x;
  let start;
  if (selected) {
    const { x, z, depth } = selected.town.buildings[selected.index];
    const middle = x + selected.town.group.position.x;
    start = { x: middle, z: z + depth / 2 + 0.6, lookX: middle, lookZ: z };
  } else {
    const { x, z, size } = town.districts[0];
    start = { x: x + shift, z: z + size / 2 + 1.2, lookX: x + shift, lookZ: z };
  }
  marker.visible = false;
  signed = null;
  walk.enter(world, start);
  if (hunting) startHunt();
  setPanels("walk");
  resize();
}

let signed = null;
const gaze = new THREE.Vector3();
const meetPerson = () => {
  camera.getWorldDirection(gaze).setY(0).normalize();
  return world.street.nearest(camera.position, gaze);
};

function readSign() {
  if (hunt && performance.now() < hunt.showUntil) return;
  const person = walk.active && world.street.group.visible ? meetPerson() : null;
  if (person) {
    if (signed === person) return;
    signed = person;
    const { name, count, home } = person;
    $("sign").firstChild.textContent = name;
    $("sign").lastChild.textContent =
      `${count === 1 ? "1 commit" : `${formatCount(count)} commit`}, lavora soprattutto in ${home}`;
    $("sign").hidden = false;
    return;
  }
  const hit = drone.active ? hitAt(0, 0, 7) : (hitAt(0, 0, 2.6) ?? walk.nearest());
  const key = hit && hit.town.commits[hit.index];
  if (key === signed) return;
  signed = key;
  $("sign").hidden = !hit;
  if (!hit) return;
  const { who, what } = describe(hit);
  $("sign").firstChild.textContent = key.subject || "(senza messaggio)";
  $("sign").lastChild.textContent = `${who}. ${what}`;
}

// ---------- Caccia al bug ----------

const formatTime = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const hasFixes = () =>
  world.towns.some(({ commits }) => commits.some(({ kind }) => kind === "fix"));

function startHunt() {
  // Tutta la città deve essere in piedi, o i bug nascerebbero nel vuoto.
  cursor = world.end;
  setPlaying(false);
  world.towns.forEach((town) => town.grow(town.end));
  hunt = createHunt({ world, blocked: walk.blocked, from: camera.position });
  hunt.seconds = 0;
  hunt.showUntil = 0;
  scene.add(hunt.group);
}

function endHunt() {
  if (!hunt) return;
  disposeGroup(hunt.group);
  hunt = null;
}

function updateHunt(delta, now) {
  if (!hunt) return;
  hunt.seconds += delta;
  const caught = hunt.update(delta, now / 1000, camera.position);
  if (caught) {
    const { who } = describe(caught);
    $("sign").firstChild.textContent = `Preso! ${caught.town.commits[caught.index].subject}`;
    $("sign").lastChild.textContent = `Corretto da ${who}`;
    $("sign").hidden = false;
    hunt.showUntil = now + 3500;
    signed = undefined;
  }
  $("caught").textContent = `Bug presi: ${hunt.total - hunt.left()} di ${hunt.total}`;
  $("clock").textContent = formatTime(hunt.seconds);
  const guide = hunt.guide(camera.position, walk.yaw());
  if (guide) {
    $("far").textContent = `${Math.round(guide.distance)} m`;
    $("trail").firstElementChild.style.transform = `rotate(${guide.angle}rad)`;
    return;
  }
  finishHunt();
}

function finishHunt() {
  const { seconds, total } = hunt;
  const key = `record:${fileName()}`;
  const record = Number(localStorage.getItem(key)) || Infinity;
  if (seconds < record) localStorage.setItem(key, seconds);
  walk.exit();
  $("result-title").textContent = "Città disinfestata";
  const previous =
    record === Infinity
      ? "È il primo tempo da battere."
      : seconds < record
        ? `Nuovo record! Prima era ${formatTime(record)}.`
        : `Il record resta ${formatTime(record)}.`;
  $("result-text").textContent = `${total} bug in ${formatTime(seconds)}. ${previous}`;
  $("result").showModal();
}

// ---------- Visita guidata ----------

const STOP_SECONDS = 8;

function startTour() {
  const [town] = world.towns;
  select(null);
  setPlaying(false);
  mode = "folder";
  onlyAuthor = null;
  query = $("search").value = "";
  repaint();
  writeList();
  tour = { town, stops: planTour(town), at: -1, left: 0, from: cursor, to: cursor };
  setPanels("tour");
  resize();
  nextStop();
}

function nextStop() {
  tour.at++;
  const { town, stops, at } = tour;
  if (at >= stops.length) {
    endTour();
    return;
  }
  const { index, title, text, district } = stops[at];
  tour.left = STOP_SECONDS;
  tour.from = at ? cursor : 0;
  tour.to = Math.min(world.end, index + town.span + 1);
  $("guide-title").textContent = title;
  $("guide-text").textContent = text;
  $("guide-step").textContent = `Tappa ${at + 1} di ${stops.length}`;
  $("guide-next").textContent = at === stops.length - 1 ? "Concludi" : "Avanti";
  const shift = town.group.position.x;
  if (district) {
    const { x, z, size, top } = town.districts.find(({ name }) => name === district);
    flyTo(x + shift, z, size * 1.15 + 9, { height: top * 0.3, seconds: 2.6, low: 0.42 });
  } else {
    const { x, z, height } = town.buildings[index];
    const distance = height * 1.3 + 6;
    flyTo(x + shift, z, distance, { height: height * 0.45, seconds: 2.6, low: 0.4 });
  }
}

function endTour() {
  if (!tour) return;
  tour = null;
  cursor = world.end;
  setPlaying(false);
  setPanels("city");
  resize();
  flight = null;
  frameWorld();
}

function updateTour(delta) {
  if (!tour) return;
  tour.left -= delta;
  const passed = Math.min(1, (STOP_SECONDS - tour.left) / 2.6);
  cursor = calm ? tour.to : THREE.MathUtils.lerp(tour.from, tour.to, passed * (2 - passed));
  // Con le animazioni ridotte si va avanti solo a mano.
  if (tour.left < 0 && !calm) nextStop();
}

function flyTo(x, z, distance, { height = 0, seconds = 0.9, low } = {}) {
  const target = new THREE.Vector3(x, height, z);
  const offset = camera.position.clone().sub(controls.target);
  if (low) offset.y = Math.hypot(offset.x, offset.z) * low;
  else offset.y = Math.max(offset.y, offset.length() * 0.45);
  const position = target.clone().add(offset.setLength(distance));
  if (calm) {
    controls.target.copy(target);
    camera.position.copy(position);
    return;
  }
  flight = {
    t: 0,
    seconds,
    from: [controls.target.clone(), camera.position.clone()],
    to: [target, position],
  };
}

const keys = new Set();
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
let holdingAhead = false;

function moveByKeys(delta) {
  const held = (...codes) => (codes.some((code) => keys.has(code)) ? 1 : 0);
  const ahead = Math.max(held("KeyW", "ArrowUp"), +holdingAhead) - held("KeyS", "ArrowDown");
  const aside = held("KeyD", "ArrowRight") - held("KeyA", "ArrowLeft");
  if (drone.active) {
    const rise = held("Space", "KeyE") - held("KeyC", "KeyQ");
    const boost = held("ShiftLeft", "ShiftRight");
    drone.update(delta, performance.now() / 1000, { ahead, aside, rise, boost });
    $("speed").textContent = `${Math.round(drone.speed * 9)} km/h`;
    $("altitude").textContent = `Quota ${Math.round(drone.height * 9)} m`;
    return;
  }
  if (walk.active) {
    walk.update(delta, ahead, aside, held("ShiftLeft", "ShiftRight"));
    return;
  }
  if ((!ahead && !aside) || !controls.enabled) return;
  flight = null;
  camera.getWorldDirection(forward).setY(0).normalize();
  right.crossVectors(forward, camera.up);
  const pace = delta * Math.max(5, camera.position.distanceTo(controls.target) * 0.7);
  const step = forward.multiplyScalar(ahead).add(right.multiplyScalar(aside)).setLength(pace);
  camera.position.add(step);
  controls.target.add(step);
}

/** Tiene il punto osservato dentro la città, così non ci si perde nel prato. */
function stayInTown() {
  const { target } = controls;
  const x = THREE.MathUtils.clamp(target.x, -world.halfX, world.halfX) - target.x;
  const z = THREE.MathUtils.clamp(target.z, -world.halfZ, world.halfZ) - target.z;
  target.x += x;
  target.z += z;
  camera.position.x += x;
  camera.position.z += z;
}

function resize() {
  camera.aspect = innerWidth / innerHeight;
  if (!walk.active) camera.far = world.radius * 20;
  // Sposto la città a destra del modulo iniziale, o del pannello laterale.
  if (piloting() || recording || tour || innerWidth < 900) camera.clearViewOffset();
  else {
    const shift = inCity() ? -135 : -innerWidth * 0.17;
    camera.setViewOffset(innerWidth, innerHeight, shift, 0, innerWidth, innerHeight);
  }
  camera.updateProjectionMatrix();
  effects.setSize(innerWidth, innerHeight);
}

// ---------- Comandi ----------

$("form").onsubmit = (event) => {
  event.preventDefault();
  const text = $("link").value.trim();
  if (online) searchOrLoad(text);
  else load([text]);
};
document.querySelectorAll("[data-repo]").forEach((button) => {
  button.onclick = () => {
    $("link").value = button.dataset.repo;
    load([button.dataset.repo]);
  };
});
$("other").onclick = () => {
  history.pushState(null, "", location.pathname);
  route();
  $("link").select();
};
$("close").onclick = () => select(null);
$("night").onclick = () => setMood(moodNames[(moodNames.indexOf(moodName) + 1) % moodNames.length]);
$("tour").onclick = startTour;
$("guide-next").onclick = nextStop;
$("guide-stop").onclick = endTour;
$("hunt").onclick = () => {
  if (hasFixes()) {
    startWalk(true);
    return;
  }
  $("hunt").textContent = "Nessun bug qui";
  setTimeout(() => ($("hunt").textContent = "Caccia al bug"), 2500);
};
$("again").onclick = () => {
  $("result").close();
  startWalk(true);
};
$("result-close").onclick = () => $("result").close();
$("play").onclick = () => {
  if (!playing && cursor >= world.end) cursor = world.start;
  setPlaying(!playing);
};
$("range").oninput = (event) => {
  stopRecording(false);
  cursor = Number(event.target.value);
  setPlaying(false);
};
for (const name of ["folder", "author", "risk"]) $(`by-${name}`).onclick = () => colorBy(name);
$("search").oninput = (event) => {
  query = event.target.value.trim().toLowerCase();
  repaint();
};
$("search").onkeydown = (event) => {
  if (event.key === "Enter") visitNext();
};
$("walk").onclick = () => startWalk(false);
$("leave").onclick = () => {
  walk.exit();
  drone.exit();
};
$("fly").onclick = (event) => {
  // Senza questo, la barra spaziatrice premerebbe di nuovo il pulsante.
  event.currentTarget.blur();
  startFlight();
};
$("card").onclick = savePostcard;
$("video").onclick = () => (recording ? stopRecording(true) : startRecording());
$("duel").onclick = () => {
  if (world.towns.length === 2) {
    const [{ web }] = world.towns;
    load([web], { status: $("summary"), button: $("duel") });
    return;
  }
  $("rival-status").textContent = "";
  $("rival").showModal();
};
$("rival-close").onclick = () => $("rival").close();
$("rival").onclose = () => {
  // Annullando, una risposta in arrivo non deve più cambiare la città.
  request++;
};
$("rival-form").onsubmit = (event) => {
  event.preventDefault();
  const links = [world.towns[0].web, $("rival-link").value];
  load(links, { status: $("rival-status"), button: $("rival-go") });
};
$("ahead").onpointerdown = () => (holdingAhead = true);
for (const name of ["pointerup", "pointercancel"]) {
  addEventListener(name, () => (holdingAhead = false));
}
addEventListener("popstate", route);
addEventListener("resize", resize);

let pressed = null;
canvas.addEventListener("pointerdown", (event) => {
  pressed = [event.clientX, event.clientY];
  flight = null;
  $("tip").hidden = true;
});
canvas.addEventListener("pointerup", (event) => {
  if (!pressed || $("side").hidden) return;
  const moved = Math.hypot(event.clientX - pressed[0], event.clientY - pressed[1]);
  pressed = null;
  if (moved < 5) select(hitUnder(event));
});
canvas.addEventListener("pointermove", (event) => {
  if (event.buttons || event.pointerType === "touch" || $("side").hidden) return;
  const hit = hitUnder(event);
  canvas.style.cursor = hit ? "pointer" : "";
  $("tip").hidden = !hit;
  if (!hit) return;
  $("tip").textContent = hit.town.commits[hit.index].subject;
  const x = Math.min(event.clientX + 14, innerWidth - 290);
  $("tip").style.transform = `translate(${x}px, ${event.clientY + 16}px)`;
});
canvas.addEventListener("pointerleave", () => ($("tip").hidden = true));
canvas.addEventListener("wheel", () => (flight = null), { passive: true });

addEventListener("keydown", (event) => {
  if (event.target.matches("input") || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "Escape") {
    if (tour) endTour();
    else if (drone.active) drone.exit();
    else if (walk.active) walk.exit();
    else select(null);
  }
  if (drone.active) {
    if (event.code === "Space") event.preventDefault();
    if (event.code === "KeyV" && !event.repeat) drone.toggleView();
  }
  keys.add(event.code);
});
addEventListener("keyup", (event) => keys.delete(event.code));
addEventListener("blur", () => keys.clear());

// ---------- Ciclo principale ----------

let before = performance.now();
let frames = 0;
function frame(now) {
  const elapsed = (now - before) / 1000;
  const delta = Math.min(0.1, elapsed);
  before = now;
  if (playing) {
    cursor = Math.min(world.end, cursor + (delta * (world.end - world.start)) / PLAY_SECONDS);
    if (cursor === world.end) setPlaying(false);
  }
  if ((!inCity() || recording || (tour && !flight)) && !piloting() && !calm) {
    const angle = delta * (inCity() ? 0.09 : 0.05);
    camera.position.sub(controls.target).applyAxisAngle(camera.up, angle).add(controls.target);
  }
  if (flight) {
    flight.t = Math.min(1, flight.t + delta / flight.seconds);
    const ease = flight.t ** 2 * (3 - 2 * flight.t);
    controls.target.lerpVectors(flight.from[0], flight.to[0], ease);
    camera.position.lerpVectors(flight.from[1], flight.to[1], ease);
    if (flight.t === 1) flight = null;
  }
  updateTour(delta);
  if (!tour) moveByKeys(delta);
  growTowns(delta);
  world.life.update(now, delta, { still: calm, walking: walk.active || Boolean(tour) });
  if (piloting()) {
    camera.updateMatrixWorld();
    updateHunt(delta, now);
    if (piloting()) readSign();
  } else {
    controls.update();
    stayInTown();
    marker.visible = Boolean(selected);
    if (selected) marker.rotation.y = calm ? 0 : now / 900;
  }
  writeTimeline();
  blendSeason(delta);
  world.street.update(calm ? 0 : delta, calm ? 0 : now / 1000);
  pulseBeacons(calm ? 0 : now / 1000);
  if (frames % 30 === 0) writeRate();
  weather.update(delta, now / 1000, camera, { still: calm, close: piloting() });
  sky.update(camera, calm ? 0 : now / 1000);
  // Le ombre costano: si ridisegnano quando la città cambia, altrimenti ogni tanto.
  frames++;
  if (grown || frames % 3 === 0) sky.light.shadow.needsUpdate = true;
  grown = false;
  effects.render({ shine: sky.shine(), close: piloting() });
  effects.watch(elapsed);
  recordFrame(delta);
  placeLabels();
}

applySettings();
setMood(moodName);
route();
renderer.setAnimationLoop(frame);
