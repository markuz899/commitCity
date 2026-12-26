import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const MAX_COMMITS = 3000;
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

function kindOf(index, isRoot, tags, subject) {
  if (index === 0 && isRoot) return "origin";
  return tags.length ? "release" : commitKind(subject);
}

export function parseLog(text) {
  return text
    .split("\x1e")
    .slice(1)
    .map((record) => {
      const [hash, parents, date, author, refs, rest] = record.split("\x1f");
      const [subject, ...names] = rest.split("\n");
      return {
        hash,
        date,
        author,
        subject,
        files: names.filter(Boolean),
        merge: parents.includes(" "),
        root: !parents,
        tags: refs
          .split(", ")
          .filter((ref) => ref.startsWith("tag: "))
          .map((ref) => ref.slice(5)),
      };
    });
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

async function clone(url, dir, limit) {
  await run(
    "git",
    [
      "clone",
      "--bare",
      "--quiet",
      "--single-branch",
      "--filter=blob:none",
      `--depth=${limit}`,
      "--",
      url,
      dir,
    ],
    {
      timeout: 180_000,
      env: {
        ...process.env,
        LC_ALL: "C",
        GIT_TERMINAL_PROMPT: "0",
        GCM_INTERACTIVE: "never",
        GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=10",
      },
    },
  );
}

function explain(error) {
  if (error.killed) return "La repo è troppo grande: dopo 3 minuti non era ancora arrivata.";
  if (/resolve host|unable to access|timed out/i.test(error.stderr ?? "")) {
    return "Non riesco a raggiungere il sito. Controlla la connessione e riprova.";
  }
  return "Repo non trovata. Se è privata, il git di questo computer non ha i permessi per leggerla.";
}

export async function loadCity(repo, limit = MAX_COMMITS) {
  const temp = await mkdtemp(join(tmpdir(), "commit-city-"));
  try {
    let dir = join(temp, "https");
    try {
      await clone(`${repo.web}.git`, dir, limit);
    } catch (error) {
      if (error.killed) throw new RepoError(explain(error));
      dir = join(temp, "ssh");
      await clone(repo.ssh, dir, limit).catch((sshError) => {
        throw new RepoError(explain(sshError.killed ? sshError : error));
      });
    }

    const { stdout } = await run(
      "git",
      [
        "-c",
        "core.quotePath=false",
        "log",
        "--no-renames",
        "--name-only",
        "--decorate-refs=refs/tags/*",
        "--format=%x1e%H%x1f%P%x1f%aI%x1f%an%x1f%D%x1f%s",
      ],
      { cwd: dir, maxBuffer: 512 * 1024 * 1024, timeout: 120_000 },
    ).catch(() => ({ stdout: "" }));

    // I commit sul bordo del clone parziale sembrano aggiungere tutti i file: li scarto.
    const shallow = await readFile(join(dir, "shallow"), "utf8").catch(() => "");
    const edge = new Set(shallow.split("\n"));
    const history = dropMerges(parseLog(stdout).filter((commit) => !edge.has(commit.hash)));
    const commits = history.slice(0, limit).reverse();
    if (!commits.length) throw new RepoError("Questa repo non ha ancora commit da mostrare.");

    const { names, links } = assignDistricts(commits);
    const partial = Boolean(shallow) || history.length > limit;
    return {
      name: repo.path,
      web: repo.web,
      commitBase: `${repo.web}${repo.host === "gitlab.com" ? "/-" : ""}/commit/`,
      partial,
      links,
      commits: commits.map(({ hash, date, author, subject, files, tags, root }, index) => ({
        hash,
        date,
        author,
        subject,
        files: files.length,
        tags,
        kind: kindOf(index, root && !partial, tags, subject),
        district: names[index],
      })),
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
