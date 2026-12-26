/** Regole comuni al server e alla versione online: link, tipi di commit, quartieri. */
const MAX_DISTRICTS = 14;
const MAX_LINKS = 10;
export const HOSTS = ["github.com", "gitlab.com"];
const ROOT = "(radice)";
const OTHER = "(altro)";

export class RepoError extends Error {}

/** Accetta solo repo su host noti: l'URL per git viene ricostruito, mai passato così com'è. */
export function parseRepoUrl(input) {
  const text = String(input ?? "")
    .trim()
    .replace(/^git@([^:/]+):/, "https://$1/");
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new RepoError("Questo non sembra un link. Esempio: https://github.com/expressjs/express");
  }

  const host = url.hostname.replace(/^www\./, "");
  if (!HOSTS.includes(host)) {
    throw new RepoError("Per ora funzionano solo i link di github.com e gitlab.com.");
  }

  let parts = url.pathname.split("/").filter(Boolean);
  if (host === "github.com") {
    parts = parts.slice(0, 2);
  } else if (parts.includes("-")) {
    parts = parts.slice(0, parts.indexOf("-"));
  }
  const path = parts.join("/").replace(/\.git$/, "");
  const segments = path.split("/");
  if (segments.length < 2 || !segments.every((part) => /^[\w.][\w.-]*$/.test(part))) {
    throw new RepoError("Manca il nome della repo. Il link deve avere la forma utente/progetto.");
  }
  if (segments.some((part) => /^\.+$/.test(part))) {
    throw new RepoError("Il percorso della repo non è valido.");
  }
  return { host, path, web: `https://${host}/${path}`, ssh: `git@${host}:${path}.git` };
}

export function commitKind(subject) {
  if (/^(fix|bug|hotfix|revert|corre[gz]|corrett|risol|sistema)/i.test(subject)) return "fix";
  if (/^(docs?|chore|style|ci|build|readme|bump|changelog|typo)\b/i.test(subject)) return "care";
  return "build";
}

export function kindOf(index, isRoot, tags, subject) {
  if (index === 0 && isRoot) return "origin";
  return tags.length ? "release" : commitKind(subject);
}

/** Toglie i merge (dal più recente); le loro release passano al primo commit vero precedente. */
export function dropMerges(commits) {
  const kept = [];
  let waiting = [];
  for (const commit of commits) {
    if (commit.merge) {
      waiting.push(...commit.tags);
      continue;
    }
    kept.push({ ...commit, tags: [...waiting, ...commit.tags] });
    waiting = [];
  }
  return kept;
}

function districtOf(file, expanded) {
  const dirs = file.split("/").slice(0, -1);
  if (!dirs.length) return ROOT;
  let depth = 1;
  while (depth < dirs.length && expanded.has(dirs.slice(0, depth).join("/"))) depth++;
  return dirs.slice(0, depth).join("/");
}

function dominant(files, expanded) {
  const counts = new Map();
  for (const file of files) {
    const key = districtOf(file, expanded);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = ROOT;
  for (const [key, count] of counts) {
    const most = counts.get(best) ?? 0;
    // A parità di file vince la cartella: package.json accompagna quasi ogni modifica.
    if (count > most || (count === most && best === ROOT)) best = key;
  }
  return best;
}

function tally(names) {
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** Un quartiere per cartella; se una sola cartella domina, la divide nelle sue sottocartelle. */
export function assignDistricts(commits) {
  const expanded = new Set();
  let names = commits.map((commit) => dominant(commit.files, expanded));
  for (let round = 0; round < 6; round++) {
    const big = tally(names).find(
      ([name, count]) => name !== ROOT && !expanded.has(name) && count > commits.length * 0.4,
    );
    if (!big) break;
    expanded.add(big[0]);
    names = commits.map((commit) => dominant(commit.files, expanded));
  }

  const ranking = tally(names).map(([name]) => name);
  const kept = new Set(
    ranking.length > MAX_DISTRICTS ? ranking.slice(0, MAX_DISTRICTS - 1) : ranking,
  );
  const label = (name) => (kept.has(name) ? name : OTHER);
  return {
    names: names.map(label),
    links: findLinks(
      commits,
      (file) => label(districtOf(file, expanded)),
      new Set(names.map(label)),
    ),
  };
}

/** Le coppie di quartieri modificate più spesso negli stessi commit. */
function findLinks(commits, nameOf, existing) {
  const pairs = [];
  for (const { files } of commits) {
    const touched = [...new Set(files.map(nameOf))].filter((name) => existing.has(name)).sort();
    // I commit che toccano mezza repo collegherebbero tutto con tutto.
    if (touched.length > 5) continue;
    touched.forEach((a, i) => touched.slice(i + 1).forEach((b) => pairs.push(`${a}\0${b}`)));
  }
  return tally(pairs)
    .slice(0, MAX_LINKS)
    .map(([pair, count]) => ({ between: pair.split("\0"), count }));
}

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
