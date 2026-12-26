import {
  assignDistricts,
  dropMerges,
  kindOf,
  mergeCities,
  parseRepoUrl,
  parseUser,
  RepoError,
} from "./repo.js";

/**
 * La versione online non ha un server: la storia arriva dalle API pubbliche, lette dal browser.
 * GitHub concede 60 richieste all'ora per visitatore, quindi ogni richiesta conta.
 */
const PER_PAGE = 100;
const MAX_PAGES = 5;
const MAX_FOLDERS = 12;
const MAX_REPOS = 24;

/** Quante richieste restano, secondo l'ultima risposta. */
let left = Infinity;
let resetAt = 0;

function tooMany(at) {
  const minutes = Math.ceil((at - Date.now()) / 60_000);
  const wait = minutes > 0 ? `Riprova tra ${minutes} min` : "Riprova più tardi";
  return new RepoError(
    `Troppe richieste in poco tempo: il sito ne concede poche a chi non è registrato. ${wait}.`,
  );
}

/** Meglio fermarsi prima che mostrare una città a metà. */
function reserve(count) {
  if (left < count) throw tooMany(resetAt);
}

async function ask(url) {
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new RepoError("Non riesco a raggiungere il sito. Controlla la connessione e riprova.");
  }
  const header = (name) =>
    response.headers.get(`x-ratelimit-${name}`) ?? response.headers.get(`ratelimit-${name}`);
  const remaining = Number(header("remaining") ?? Infinity);
  // La ricerca di GitHub ha un conteggio tutto suo.
  const reset = Number(header("reset")) * 1000;
  if (header("resource") !== "search") [left, resetAt] = [remaining, reset];
  if (response.status === 429 || (response.status === 403 && remaining === 0)) throw tooMany(reset);
  return response.ok ? response.json() : null;
}

function github(path) {
  const base = `https://api.github.com/repos/${path}`;
  let tree;
  return {
    commits: async (query) =>
      (await ask(`${base}/commits?${query}`))?.map(({ sha, parents, commit }) => ({
        hash: sha,
        parents: parents.length,
        date: commit.author.date,
        landed: commit.committer.date,
        author: commit.author.name,
        message: commit.message,
      })),
    tags: async () =>
      (await ask(`${base}/tags?per_page=100`))?.map(({ name, commit }) => [commit.sha, name]),
    /** L'albero intero costa una richiesta sola. */
    async folders(parent) {
      tree ??= ask(`${base}/git/trees/HEAD?recursive=1`);
      const paths = (await tree)?.tree.filter(({ type }) => type === "tree") ?? [];
      return paths
        .map((entry) => entry.path)
        .filter((name) => name.split("/").slice(0, -1).join("/") === parent);
    },
  };
}

function gitlab(path) {
  const base = `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}/repository`;
  return {
    commits: async (query) =>
      (await ask(`${base}/commits?${query}`))?.map((commit) => ({
        hash: commit.id,
        parents: commit.parent_ids.length,
        date: commit.authored_date,
        landed: commit.committed_date,
        author: commit.author_name,
        message: commit.message,
      })),
    tags: async () =>
      (await ask(`${base}/tags?per_page=100`))?.map(({ name, commit }) => [commit.id, name]),
    folders: async (parent) =>
      (await ask(`${base}/tree?per_page=100&path=${encodeURIComponent(parent)}`))
        ?.filter(({ type }) => type === "tree")
        .map((entry) => entry.path) ?? [],
  };
}

async function readPages(api, query, limit) {
  const commits = [];
  for (let page = 1; page <= limit; page++) {
    const batch = await api.commits(`per_page=${PER_PAGE}&page=${page}${query}`);
    if (!batch) return page === 1 ? null : { commits, more: true };
    commits.push(...batch);
    if (batch.length < PER_PAGE) return { commits, more: false };
  }
  return { commits, more: true };
}

/** Segna su ogni commit le cartelle che ha toccato. Restituisce false se ne ha saltata qualcuna. */
async function markFolders(api, parent, since, touched) {
  const names = await api.folders(parent);
  // Le cartelle nascoste sono le meno interessanti, se non c'è posto per tutte.
  names.sort((a, b) => a.startsWith(".") - b.startsWith("."));
  const chosen = names.slice(0, MAX_FOLDERS);
  reserve(chosen.length);
  await Promise.all(
    chosen.map(async (name) => {
      const query = `&path=${encodeURIComponent(name)}&since=${encodeURIComponent(since)}`;
      const found = await readPages(api, query, MAX_PAGES);
      found?.commits.forEach(({ hash }) => touched.get(hash)?.add(name));
    }),
  );
  return chosen.length === names.length;
}

/** L'elenco dei file non c'è: ne metto uno finto per ogni cartella toccata davvero. */
function standIns(folders) {
  const names = [...folders];
  return names
    .filter((name) => !names.some((other) => other.startsWith(`${name}/`)))
    .map((name) => `${name}/file`);
}

const subjectOf = (message) => message.split("\n", 1)[0];

/** Senza i file modificati l'altezza è una stima: cartelle toccate e lunghezza del messaggio. */
const guessSize = (folders, message) =>
  Math.min(60, 1 + 2 * folders ** 2 + Math.floor(message.length / 90));

async function loadRepo(repo, { maxPages = MAX_PAGES, detailed = true } = {}) {
  const api = (repo.host === "github.com" ? github : gitlab)(repo.path);
  const history = await readPages(api, "", maxPages);
  if (!history?.commits.length) {
    throw new RepoError("Non trovo commit pubblici qui. Le repo private si vedono solo in locale.");
  }

  const touched = new Map(history.commits.map(({ hash }) => [hash, new Set()]));
  const tags = new Map();
  let complete = true;
  if (detailed) {
    const since = history.commits.reduce(
      (oldest, { landed }) => (Date.parse(landed) < Date.parse(oldest) ? landed : oldest),
      history.commits[0].landed,
    );
    for (const [hash, name] of (await api.tags()) ?? []) {
      tags.set(hash, [...(tags.get(hash) ?? []), name]);
    }
    complete = await markFolders(api, "", since, touched);
    // Una cartella che domina la città viene divisa, come fa la versione locale.
    const sets = [...touched.values()];
    const counts = new Map();
    for (const name of sets.flatMap((set) => [...set])) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const [name, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
    if (count > sets.length * 0.4) await markFolders(api, name, since, touched);
  }

  const commits = dropMerges(
    history.commits.map((commit) => ({
      ...commit,
      merge: commit.parents > 1,
      tags: tags.get(commit.hash) ?? [],
      files: standIns(touched.get(commit.hash)),
    })),
  ).reverse();
  if (!commits.length) throw new RepoError("Questa repo non ha ancora commit da mostrare.");

  // Se manca qualche cartella, un commit senza cartelle non è per forza nella radice.
  const { names, links } = assignDistricts(
    commits.map(({ files }) => ({
      files: files.length || complete ? files : ["(altro)/file"],
    })),
  );
  return {
    name: repo.path,
    web: repo.web,
    commitBase: `${repo.web}${repo.host === "gitlab.com" ? "/-" : ""}/commit/`,
    partial: history.more,
    rough: true,
    links,
    commits: commits.map(({ hash, date, author, message, parents, files, tags: own }, index) => ({
      hash,
      date,
      author,
      subject: subjectOf(message),
      files: guessSize(files.length, message),
      tags: own,
      kind: kindOf(index, !parents && !history.more, own, subjectOf(message)),
      district: names[index],
    })),
  };
}

async function listRepos({ host, user }) {
  const name = encodeURIComponent(user);
  if (host === "github.com") {
    const list = await ask(`https://api.github.com/users/${name}/repos?per_page=100&sort=pushed`);
    return list?.filter(({ fork, size }) => !fork && size > 0).map(({ html_url }) => html_url);
  }
  const query = "per_page=100&order_by=last_activity_at";
  const list =
    (await ask(`https://gitlab.com/api/v4/users/${name}/projects?${query}`)) ??
    (await ask(`https://gitlab.com/api/v4/groups/${name}/projects?${query}`));
  return list?.filter((project) => !project.forked_from_project).map(({ web_url }) => web_url);
}

/** Una pagina di commit per repo: i quartieri sono le repo, le cartelle non servono. */
async function loadUser(target) {
  const links = await listRepos(target);
  if (!links) throw new RepoError(`Non trovo nessun utente "${target.user}" su ${target.host}.`);
  const chosen = links.slice(0, MAX_REPOS).map(parseRepoUrl);
  reserve(chosen.length);
  const loaded = await Promise.all(
    chosen.map((repo) => loadRepo(repo, { maxPages: 1, detailed: false }).catch(() => null)),
  );
  const cities = loaded.filter(Boolean);
  if (!cities.length) throw new RepoError("Questo utente non ha repo pubbliche da mostrare.");
  return {
    ...mergeCities(cities),
    name: target.user,
    web: target.web,
    rough: true,
    repos: { shown: cities.length, total: links.length },
  };
}

/** Le repo GitHub più note con quel nome. */
export async function searchRepos(text) {
  const query = `q=${encodeURIComponent(text)}&per_page=6`;
  const found = await ask(`https://api.github.com/search/repositories?${query}`);
  return (found?.items ?? []).map((repo) => ({
    web: repo.html_url,
    name: repo.full_name,
    stars: repo.stargazers_count,
  }));
}

export function loadRemote(link) {
  const user = parseUser(link);
  return user ? loadUser(user) : loadRepo(parseRepoUrl(link));
}
