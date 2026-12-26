import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HOSTS, loadCity, parseRepoUrl, RepoError } from "./git.js";

const run = promisify(execFile);
const MAX_REPOS = 24;
const COMMITS_PER_REPO = 400;
const PARALLEL = 6;

/** Riconosce "nome", "github.com/nome" o "gitlab.com/nome"; altrimenti restituisce null. */
export function parseUser(input) {
  const text = String(input ?? "").trim();
  const match = /^(?:(?:https?:\/\/)?(?:www\.)?([\w-]+\.com)\/)?@?([a-z\d][\w.-]*)\/?$/i.exec(text);
  if (!match) return null;
  const host = (match[1] ?? "github.com").toLowerCase();
  const user = match[2];
  // Senza host un punto fa pensare a un indirizzo, non a un nome utente.
  if (!HOSTS.includes(host) || (!match[1] && user.includes("."))) return null;
  return { host, user, web: `https://${host}/${user}` };
}

async function getJson(url) {
  let response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": "commit-city" },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RepoError("Non riesco a raggiungere il sito. Controlla la connessione e riprova.");
  }
  if (response.status === 403 || response.status === 429) {
    throw new RepoError("Troppe richieste al sito in poco tempo. Riprova più tardi.");
  }
  return response.ok ? response.json() : null;
}

/** Con la CLI `gh` collegata allo stesso utente si vedono anche le sue repo private. */
async function ownGithubRepos(user) {
  try {
    const { stdout } = await run(
      "gh",
      ["api", "user/repos?affiliation=owner&per_page=100&sort=pushed"],
      { timeout: 15_000, maxBuffer: 32 * 1024 * 1024 },
    );
    const repos = JSON.parse(stdout);
    const mine = repos.filter(({ owner }) => owner.login.toLowerCase() === user.toLowerCase());
    return mine.length ? mine : null;
  } catch {
    return null;
  }
}

async function listRepos({ host, user }) {
  const name = encodeURIComponent(user);
  if (host === "github.com") {
    const list =
      (await ownGithubRepos(user)) ??
      (await getJson(`https://api.github.com/users/${name}/repos?per_page=100&sort=pushed`));
    return list?.filter(({ fork, size }) => !fork && size > 0).map(({ html_url }) => html_url);
  }
  const query = "per_page=100&order_by=last_activity_at";
  const list =
    (await getJson(`https://gitlab.com/api/v4/users/${name}/projects?${query}`)) ??
    (await getJson(`https://gitlab.com/api/v4/groups/${name}/projects?${query}`));
  return list?.filter((project) => !project.forked_from_project).map(({ web_url }) => web_url);
}

/** Unisce più repo in una città sola: ogni repo è un quartiere, i commit restano in ordine. */
export function mergeCities(cities) {
  const short = ({ name }) => name.split("/").at(-1);
  const commits = cities
    .flatMap((city) => city.commits.map((commit) => ({ ...commit, district: short(city) })))
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  commits.forEach((commit, index) => {
    if (index && commit.kind === "origin") commit.kind = "build";
  });
  return {
    commits,
    links: [],
    partial: cities.some(({ partial }) => partial),
    bases: Object.fromEntries(cities.map((city) => [short(city), city.commitBase])),
  };
}

export async function loadMetropolis(target) {
  const links = await listRepos(target);
  if (!links) throw new RepoError(`Non trovo nessun utente "${target.user}" su ${target.host}.`);

  const queue = links.slice(0, MAX_REPOS).map(parseRepoUrl);
  const cities = [];
  const worker = async () => {
    for (let repo = queue.shift(); repo; repo = queue.shift()) {
      // Una repo vuota o illeggibile non deve fermare le altre.
      const city = await loadCity(repo, COMMITS_PER_REPO).catch(() => null);
      if (city) cities.push(city);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (!cities.length) throw new RepoError("Questo utente non ha repo con commit da mostrare.");
  return {
    ...mergeCities(cities),
    name: target.user,
    web: target.web,
    repos: { shown: cities.length, total: links.length },
  };
}
