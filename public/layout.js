export const LOT = 1.7;
const STREET = 2.4;
const GRID = 1;
/** Sotto questo numero di commit un quartiere non ha un grattacielo simbolo. */
const LANDMARK_FROM = 8;

/** Celle di una griglia n×n, dalla più centrale alla più esterna. */
function lots(side) {
  const middle = (side - 1) / 2;
  const cells = [];
  for (let row = 0; row < side; row++) {
    for (let col = 0; col < side; col++) cells.push([col - middle, row - middle]);
  }
  return cells.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
}

function overlaps(a, b) {
  const reach = (a.size + b.size) / 2 + STREET;
  return Math.abs(a.x - b.x) < reach && Math.abs(a.z - b.z) < reach;
}

function place(size, placed) {
  for (let ring = 0; ; ring += GRID) {
    let best = null;
    const consider = (x, z) => {
      const distance = Math.hypot(x, z);
      if (best && best.distance <= distance) return;
      if (placed.some((other) => overlaps({ x, z, size }, other))) return;
      best = { x, z, distance };
    };
    for (let step = -ring; step <= ring; step += GRID) {
      consider(step, -ring);
      consider(step, ring);
      consider(-ring, step);
      consider(ring, step);
    }
    if (best) return best;
  }
}

function heightOf(kind, tall) {
  if (kind === "origin") return 2;
  if (kind === "release") return Math.min(4 + tall * 0.9, 12);
  return kind === "build" ? Math.min(0.8 + tall * 1.15, 11) : 0.7 + tall * 0.25;
}

/** Trasforma i commit (dal più vecchio) in quartieri ed edifici con posizioni e misure. */
export function layoutCity(commits) {
  const groups = new Map();
  commits.forEach((commit, index) => {
    if (!groups.has(commit.district)) groups.set(commit.district, []);
    groups.get(commit.district).push(index);
  });

  const districts = [];
  const buildings = new Array(commits.length);
  const ordered = [...groups].sort((a, b) => b[1].length - a[1].length);

  for (const [name, members] of ordered) {
    const side = Math.max(2, Math.ceil(Math.sqrt(members.length)));
    const size = side * LOT + 0.8;
    const { x, z } = place(size, districts);
    const id = districts.length;
    districts.push({ id, name, x, z, size, count: members.length, first: members[0] });

    const cells = lots(side);
    members.forEach((index, order) => {
      const commit = commits[index];
      const seed = parseInt(commit.hash.slice(0, 6), 16) / 0xffffff;
      const tall = Math.log2(1 + commit.files);
      buildings[index] = {
        x: x + cells[order][0] * LOT,
        z: z + cells[order][1] * LOT,
        height: heightOf(commit.kind, tall) * (0.9 + seed * 0.2),
        width: 0.95 + ((seed * 7) % 1) * 0.3,
        depth: 0.95 + ((seed * 13) % 1) * 0.3,
        seed,
        district: id,
      };
    });
    // Il commit più grande diventa il simbolo del quartiere.
    const builds = members.filter((index) => commits[index].kind === "build");
    if (members.length >= LANDMARK_FROM && builds.length) {
      const largest = builds.reduce((a, b) => (commits[b].files > commits[a].files ? b : a));
      const building = buildings[largest];
      building.landmark = true;
      building.height = Math.min(Math.max(building.height * 1.3, 8.5), 15);
      building.width = building.depth = 1.24;
    }
    districts[id].free = cells[members.length];
    districts[id].top = Math.max(...members.map((index) => buildings[index].height));
  }

  const radius = Math.max(
    8,
    ...districts.map(({ x, z, size }) => Math.max(Math.abs(x), Math.abs(z)) + size / 2),
  );
  return { districts, buildings, radius };
}
