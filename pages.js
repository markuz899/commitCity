import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { loadCity } from "./git.js";
import { parseRepoUrl } from "./public/repo.js";

/** Prepara in _site la versione statica: la stessa app, con le città di cities.json già pronte. */
const SITE = "_site";
const three = "node_modules/three";
const ADDONS = ["controls", "postprocessing", "shaders", "utils"];

/** Il sito è pubblico e git può avere le mie credenziali: chiedo la pagina senza presentarmi. */
async function assertPublic(web) {
  const { status } = await fetch(web, { redirect: "manual" });
  if (status !== 200) throw new Error(`${web} non risulta pubblica (risposta ${status})`);
}

await rm(SITE, { recursive: true, force: true });
await mkdir(`${SITE}/data`, { recursive: true });
await cp("public", SITE, { recursive: true });
await cp("images", `${SITE}/images`, { recursive: true });
for (const name of ["three.module.js", "three.core.js"]) {
  await cp(`${three}/build/${name}`, `${SITE}/${name}`);
}
for (const name of ADDONS) {
  await cp(`${three}/examples/jsm/${name}`, `${SITE}/addons/${name}`, { recursive: true });
}

const cities = [];
for (const link of JSON.parse(await readFile("cities.json", "utf8"))) {
  const repo = parseRepoUrl(link);
  await assertPublic(repo.web);
  const city = await loadCity(repo);
  const file = `data/${repo.host}-${repo.path.replaceAll("/", "-")}.json`;
  await writeFile(`${SITE}/${file}`, JSON.stringify(city));
  cities.push({ web: repo.web, name: repo.path, file });
  console.log(`${repo.path}: ${city.commits.length} commit`);
}

const page = await readFile("public/index.html", "utf8");
const list = JSON.stringify(cities).replaceAll("<", "\\u003c");
await writeFile(
  `${SITE}/index.html`,
  page.replace(
    "  </head>",
    () => `    <script id="cities" type="application/json">${list}</script>\n  </head>`,
  ),
);
