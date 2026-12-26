import assert from "node:assert/strict";
import test from "node:test";
import { parseLog } from "./git.js";
import { layoutCity } from "./public/layout.js";
import { loadRemote } from "./public/remote.js";
import {
  assignDistricts,
  commitKind,
  dropMerges,
  mergeCities,
  parseRepoUrl,
  parseUser,
} from "./public/repo.js";
import { computeRisk, planTour, seasonAt, trackWeather } from "./public/story.js";

test("riconosce i link validi", () => {
  const web = (link) => parseRepoUrl(link).web;
  assert.equal(web("https://github.com/a/b/tree/main/src"), "https://github.com/a/b");
  assert.equal(web("github.com/a/b.git"), "https://github.com/a/b");
  assert.equal(web("git@github.com:a/b.git"), "https://github.com/a/b");
  assert.equal(web("https://gitlab.com/g/sub/p/-/tree/main"), "https://gitlab.com/g/sub/p");
});

test("rifiuta link estranei o pericolosi", () => {
  const bad = [
    "",
    "https://evil.com/a/b",
    "https://github.com.evil.com/a/b",
    "https://github.com@evil.com/a/b",
    "file:///etc/passwd",
    "https://github.com/solo",
    "https://github.com/--upload-pack=x/b",
    "https://github.com/a/b;ls",
  ];
  for (const link of bad) assert.throws(() => parseRepoUrl(link), undefined, link);
});

test("legge il log, anche con commit vuoti", () => {
  const log =
    "\x1eaa\x1fbb\x1f2026-01-01\x1fAda\x1ftag: v2, tag: v2.0\x1ffix: x\n\nsrc/a.js\nb.md\n" +
    "\x1ebb\x1f\x1fd\x1fBo\x1f\x1fvuoto\n";
  const commits = parseLog(log);
  assert.deepEqual(commits[0].files, ["src/a.js", "b.md"]);
  assert.deepEqual(commits[0].tags, ["v2", "v2.0"]);
  assert.deepEqual(commits[1].files, []);
  assert.equal(commits[1].root, true);
  assert.equal(commitKind(commits[0].subject), "fix");
});

test("divide la cartella dominante in sottocartelle", () => {
  const commits = ["src/ui/a", "src/ui/b", "src/api/c", "src/api/d", "docs/e", "README"].map(
    (file) => ({ files: [file] }),
  );
  const { names } = assignDistricts(commits);
  assert.deepEqual(names, ["src/ui", "src/ui", "src/api", "src/api", "docs", "(radice)"]);
});

test("collega i quartieri modificati insieme", () => {
  const commits = [
    ["ui/a", "ui/b", "api/c"],
    ["api/d", "api/e", "ui/f"],
    ["docs/g"],
    ["docs/h", "x"],
  ].map((files) => ({ files }));
  assert.deepEqual(assignDistricts(commits).links, [{ between: ["api", "ui"], count: 2 }]);
});

test("la release di un merge passa al commit precedente", () => {
  const commits = [
    { hash: "c", merge: true, tags: ["v1"] },
    { hash: "b", merge: false, tags: [] },
    { hash: "a", merge: false, tags: ["v0"] },
  ];
  const result = dropMerges(commits).map(({ hash, tags }) => [hash, ...tags].join(" "));
  assert.deepEqual(result, ["b v1", "a v0"]);
});

test("quartieri ed edifici non si sovrappongono", () => {
  const commits = Array.from({ length: 900 }, (_, i) => ({
    hash: ((i * 7919) % 0xffffff).toString(16).padStart(6, "0"),
    files: i % 40,
    kind: "build",
    district: `d${Math.floor(Math.sqrt(i)) % 12}`,
  }));
  const { districts, buildings } = layoutCity(commits);
  districts.forEach((a, i) =>
    districts.slice(i + 1).forEach((b) => {
      const gap = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
      assert.ok(gap >= (a.size + b.size) / 2 + 2);
    }),
  );
  assert.equal(new Set(buildings.map(({ x, z }) => `${x},${z}`)).size, 900);
  assert.ok(buildings.every(({ height }) => Number.isFinite(height) && height > 0));
});

test("distingue utenti e repo", () => {
  assert.equal(parseUser("markuz899").web, "https://github.com/markuz899");
  assert.equal(parseUser("https://gitlab.com/nome/").web, "https://gitlab.com/nome");
  const others = ["", "github.com", "https://github.com/a/b", "https://evil.com/a", "../x"];
  for (const text of others) assert.equal(parseUser(text), null, text);
});

test("la metropoli unisce le repo in ordine di data", () => {
  const city = (name, ...dates) => ({
    name: `me/${name}`,
    commitBase: `${name}/commit/`,
    commits: dates.map((date, i) => ({ date, kind: i ? "build" : "origin" })),
  });
  const merged = mergeCities([city("b", "2026-02-01", "2026-04-01"), city("a", "2026-01-01")]);
  const summary = merged.commits.map(({ district, kind }) => `${district} ${kind}`);
  assert.deepEqual(summary, ["a origin", "b build", "b build"]);
  assert.equal(merged.bases.b, "b/commit/");
});

test("il rischio guarda solo le correzioni recenti", () => {
  const entry = (district, kind, date) => ({ district, kind, date });
  const commits = [
    ...Array.from({ length: 9 }, () => entry("vecchio", "fix", "2024-01-01")),
    ...Array.from({ length: 5 }, () => entry("caldo", "fix", "2026-05-01")),
    ...Array.from({ length: 9 }, () => entry("calmo", "build", "2026-05-02")),
  ];
  const risk = computeRisk(commits);
  assert.equal(risk.get("caldo").hot, true);
  assert.equal(risk.get("vecchio").fixes, 0);
  assert.equal(risk.get("calmo").hot, false);
});

test("la visita va avanti nel tempo e non ripete un edificio", () => {
  const commits = Array.from({ length: 30 }, (_, i) => ({
    hash: "abcdef",
    author: "Ada",
    subject: `c${i}`,
    date: `2026-01-${String(1 + Math.floor(i / 4)).padStart(2, "0")}T10:00:00Z`,
    files: i === 12 ? 90 : 2,
    kind: i > 20 ? "fix" : "build",
    tags: i === 12 ? ["v1.0"] : [],
    district: i % 3 ? "src" : "docs",
  }));
  const { districts } = layoutCity(commits);
  const stops = planTour({ commits, districts, risk: computeRisk(commits) });
  const indexes = stops.map(({ index }) => index);
  assert.deepEqual(
    indexes,
    [...indexes].sort((a, b) => a - b),
  );
  assert.equal(stops.filter(({ index }) => index === 12).length, 1);
  assert.ok(stops.some(({ title }) => title.startsWith("Zona a rischio")));
  assert.equal(planTour({ commits: [commits[0]], districts, risk: new Map() }).length, 1);
});

test("il meteo segue correzioni e silenzi", () => {
  const month = (name, builds, fixes) => [
    ...Array.from({ length: builds }, () => ({ date: `${name}-10T00:00:00Z`, kind: "build" })),
    ...Array.from({ length: fixes }, () => ({ date: `${name}-11T00:00:00Z`, kind: "fix" })),
  ];
  const at = trackWeather([
    ...month("2025-01", 20, 0),
    ...month("2025-05", 12, 3),
    ...month("2025-09", 6, 3),
    ...month("2026-01", 2, 6),
  ]);
  const kinds = [
    "2025-01-12",
    "2025-04-20",
    "2025-05-12",
    "2025-09-12",
    "2026-01-12",
    "2026-06-01",
  ];
  assert.deepEqual(
    kinds.map((date) => at(Date.parse(date)).kind),
    ["sereno", "nebbia", "nuvoloso", "pioggia", "temporale", "nebbia"],
  );
  assert.equal(trackWeather([{ date: "2026-01-01", kind: "build" }])(0).kind, "sereno");
});

test("le stagioni seguono il calendario", () => {
  const main = (date) => {
    const now = seasonAt(Date.parse(date));
    return Object.keys(now)
      .filter((name) => now[name] > 0.5)
      .join();
  };
  const dates = ["2026-01-10", "2026-04-20", "2026-07-15", "2026-10-25", "2026-12-26"];
  assert.deepEqual(dates.map(main), ["snow", "spring", "", "autumn", "snow"]);
});

test("ogni quartiere ha un solo simbolo e la fontana sta su un lotto libero", () => {
  const commits = Array.from({ length: 40 }, (_, i) => ({
    hash: ((i * 7919) % 0xffffff).toString(16).padStart(6, "0"),
    files: i === 17 ? 80 : 3,
    kind: "build",
    district: i < 35 ? "grande" : "piccolo",
  }));
  const { districts, buildings } = layoutCity(commits);
  const marks = buildings.flatMap(({ landmark }, i) => (landmark ? [i] : []));
  assert.deepEqual(marks, [17]);
  for (const { id, x, z, free } of districts) {
    if (!free) continue;
    const taken = buildings.some(
      (b) => b.district === id && b.x === x + free[0] && b.z === z + free[1],
    );
    assert.equal(taken, false);
  }
});

test("online: cartelle, merge e release arrivano dalle API", async (t) => {
  const commit = (sha, message, parents = 1) => ({
    sha,
    parents: Array(parents).fill({}),
    commit: {
      message,
      author: { name: "Ada", date: `2026-01-0${sha[0]}T10:00:00Z` },
      committer: { date: `2026-01-0${sha[0]}T10:00:00Z` },
    },
  });
  const all = [
    commit("4d", "Merge", 2),
    commit("3c", "fix: menu\n\ndettagli"),
    commit("2b", "nuova pagina"),
    commit("1a", "inizio", 0),
  ];
  const byPath = { src: [all[1], all[2]], docs: [all[1], all[3]] };
  t.mock.method(globalThis, "fetch", async (link) => {
    const url = new URL(link);
    const path = url.searchParams.get("path");
    let body = path ? byPath[path] : all;
    if (url.pathname.endsWith("/tags")) body = [{ name: "v1", commit: { sha: "4d" } }];
    if (url.pathname.includes("/git/trees/")) {
      body = { tree: ["src", "docs"].map((name) => ({ path: name, type: "tree" })) };
    }
    return Response.json(body);
  });
  const city = await loadRemote("https://github.com/a/b");
  const facts = city.commits.map(({ subject, kind, district }) => [subject, kind, district]);
  assert.deepEqual(facts, [
    ["inizio", "origin", "docs"],
    ["nuova pagina", "build", "src"],
    ["fix: menu", "release", "src"],
  ]);
  assert.deepEqual(city.links, [{ between: ["docs", "src"], count: 1 }]);
});

test("online: con poche richieste rimaste si ferma invece di mostrare mezza città", async (t) => {
  const headers = {
    "x-ratelimit-remaining": "1",
    "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600),
  };
  const day = { name: "Ada", date: "2026-01-01T10:00:00Z" };
  const commits = [
    { sha: "1a", parents: [], commit: { message: "a", author: day, committer: day } },
  ];
  const tree = ["src", "docs", "tests"].map((name) => ({ path: name, type: "tree" }));
  t.mock.method(globalThis, "fetch", async (link) =>
    Response.json(/trees/.test(link) ? { tree } : /tags/.test(link) ? [] : commits, { headers }),
  );
  await assert.rejects(loadRemote("https://github.com/a/b"), /Riprova tra 10 min/);
});
