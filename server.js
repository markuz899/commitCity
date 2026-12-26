import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { loadCity } from "./git.js";
import { loadMetropolis } from "./metropolis.js";
import { parseRepoUrl, parseUser, RepoError } from "./public/repo.js";

const PORT = Number(process.env.PORT ?? 6400);
const CACHE_MS = 10 * 60 * 1000;
const three = "node_modules/three/";
const MODULES = [
  "city",
  "drone",
  "effects",
  "ground",
  "hunt",
  "layout",
  "life",
  "look",
  "rays",
  "remote",
  "repo",
  "season",
  "share",
  "sky",
  "story",
  "street",
  "towers",
  "town",
  "walk",
  "weather",
];
const FILES = {
  "/": ["public/index.html", "text/html"],
  "/three.module.js": [`${three}build/three.module.js`, "text/javascript"],
  "/three.core.js": [`${three}build/three.core.js`, "text/javascript"],
};
for (const name of MODULES) FILES[`/${name}.js`] = [`public/${name}.js`, "text/javascript"];

// ponytail: cache in memoria senza limite di voci, basta per l'uso locale.
const cache = new Map();

function getCity(link) {
  const user = parseUser(link);
  const repo = user ?? parseRepoUrl(link);
  const hit = cache.get(repo.web);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.city;
  const city = user ? loadMetropolis(user) : loadCity(repo);
  cache.set(repo.web, { at: Date.now(), city });
  city.catch(() => cache.delete(repo.web));
  return city;
}

function send(res, status, type, body) {
  res.writeHead(status, {
    "Content-Type": `${type}; charset=utf-8`,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  // Le repo private passano di qui: rispondo solo a chi apre davvero localhost.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) {
    return send(res, 403, "text/plain", "Host non consentito");
  }

  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/api/city") {
      const city = await getCity(url.searchParams.get("repo"));
      return send(res, 200, "application/json", JSON.stringify(city));
    }
    const addon = /^\/addons\/((?:[\w-]+\/)+[\w-]+\.js)$/.exec(url.pathname);
    const file = addon
      ? [`${three}examples/jsm/${addon[1]}`, "text/javascript"]
      : Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
    if (!file) return send(res, 404, "text/plain", "Non trovato");
    const path = fileURLToPath(new URL(file[0], import.meta.url));
    return send(res, 200, file[1], await readFile(path));
  } catch (error) {
    if (error.code === "ENOENT") return send(res, 404, "text/plain", "Non trovato");
    const known = error instanceof RepoError;
    if (!known) console.error(error);
    const message = known ? error.message : "Qualcosa è andato storto. Riprova.";
    return send(res, known ? 422 : 500, "application/json", JSON.stringify({ error: message }));
  }
});

// Solo localhost: online, chiunque leggerebbe le repo private con le credenziali di questo Mac.
server.listen(PORT, "127.0.0.1", () => console.log(`Commit City: http://localhost:${PORT}`));
