import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { assignDistricts, dropMerges, kindOf, RepoError } from "./public/repo.js";

const run = promisify(execFile);

export const MAX_COMMITS = 3000;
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
