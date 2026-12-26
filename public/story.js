/** Letture della storia di una repo: dove si rompe e quali momenti contano. */

const DAY = 86_400_000;
const RECENT_DAYS = 180;

/** Per ogni quartiere, quante correzioni negli ultimi mesi di attività. */
export function computeRisk(commits) {
  const latest = commits.reduce((max, { date }) => Math.max(max, Date.parse(date)), 0);
  const districts = new Map();
  for (const { district, kind, date } of commits) {
    if (!districts.has(district)) districts.set(district, { fixes: 0, recent: 0 });
    if (latest - Date.parse(date) > RECENT_DAYS * DAY) continue;
    const entry = districts.get(district);
    entry.recent++;
    if (kind === "fix") entry.fixes++;
  }
  const worst = Math.max(1, ...[...districts.values()].map(({ fixes }) => fixes));
  for (const entry of districts.values()) {
    const share = entry.recent ? entry.fixes / entry.recent : 0;
    // Conta sia quante correzioni ci sono, sia quanto pesano sul lavoro recente.
    entry.level = Math.min(1, (entry.fixes / worst) * 0.6 + share * 0.8);
    entry.hot = entry.fixes >= 3 && share >= 0.25 && entry.level >= 0.5;
  }
  return districts;
}

const plural = (count, one, many) =>
  `${count.toLocaleString("it-IT", { useGrouping: "always" })} ${count === 1 ? one : many}`;

function busiestDay(commits) {
  const days = new Map();
  commits.forEach(({ date }, index) => {
    const day = date.slice(0, 10);
    const entry = days.get(day) ?? { count: 0, index };
    days.set(day, { count: entry.count + 1, index });
  });
  return [...days.values()].reduce((best, day) => (day.count > best.count ? day : best));
}

/** Le tappe della visita guidata, in ordine di tempo; ognuna punta a un commit. */
export function planTour({ commits, districts, risk, partial, rough }) {
  const last = commits.length - 1;
  const stops = [];
  const add = (index, title, text, district) => {
    if (index >= 0) stops.push({ index, title, text, district });
  };

  const from = commits[0];
  const start = partial ? "Da qui parte la nostra visita" : "Tutto comincia qui";
  add(0, start, `${from.author} scrive: «${from.subject}».`);

  const release = commits.findIndex(({ tags }) => tags.length);
  if (release > 0) {
    const tag = commits[release].tags[0];
    add(
      release,
      `Arriva ${tag}`,
      `La prima release visibile, dopo ${plural(release, "commit", "commit")}.`,
    );
  }

  const biggest = commits.reduce(
    (best, { files }, i) => (files > commits[best].files ? i : best),
    0,
  );
  if (biggest > 0 && !rough) {
    const { files, subject } = commits[biggest];
    add(
      biggest,
      "Il cantiere più grande",
      `${plural(files, "file toccato", "file toccati")}: «${subject}».`,
    );
  }

  const day = busiestDay(commits);
  if (day.count > 2) {
    add(
      day.index,
      "Il giorno più intenso",
      `${plural(day.count, "commit", "commit")} in un giorno solo.`,
    );
  }

  const main = districts[0];
  const middle = commits.findLastIndex(({ district }) => district === main.name);
  if (districts.length > 1) {
    const share = Math.round((main.count / commits.length) * 100);
    add(
      middle,
      `Il quartiere più grande: ${main.name}`,
      `Raccoglie il ${share}% di tutti i commit.`,
      main.name,
    );
  }

  const [hottest] = [...risk].filter(([, { hot }]) => hot).sort((a, b) => b[1].level - a[1].level);
  if (hottest) {
    const [name, { fixes, recent }] = hottest;
    const index = commits.findLastIndex(
      ({ district, kind }) => district === name && kind === "fix",
    );
    const text = `${plural(fixes, "correzione", "correzioni")} su ${plural(recent, "commit", "commit")} negli ultimi sei mesi di attività.`;
    add(index, `Zona a rischio: ${name}`, text, name);
  }

  const { author, subject } = commits[last];
  if (last > 0) add(last, "L'ultimo mattone", `${author}: «${subject}».`);
  // Lo stesso edificio può essere più di una cosa: lo si visita una volta sola.
  const seen = new Set();
  return stops
    .sort((a, b) => a.index - b.index)
    .filter(({ index, district }) => district || (!seen.has(index) && seen.add(index)));
}

const WINDOW_DAYS = 60;

/** Il meteo di una repo: restituisce una funzione che, data un'ora, dice che tempo faceva. */
export function trackWeather(commits) {
  const sorted = commits
    .map(({ date, kind }) => ({ time: Date.parse(date), fix: kind === "fix" ? 1 : 0 }))
    .sort((a, b) => a.time - b.time);
  const fixesUpTo = [0];
  for (const { fix } of sorted) fixesUpTo.push(fixesUpTo.at(-1) + fix);

  const countUpTo = (time) => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle].time <= time) low = middle + 1;
      else high = middle;
    }
    return low;
  };

  return (time) => {
    const end = countUpTo(time);
    const start = countUpTo(time - WINDOW_DAYS * DAY);
    const count = end - start;
    const fixes = fixesUpTo[end] - fixesUpTo[start];
    const share = count ? fixes / count : 0;
    if (count <= 1 && start > 0) {
      const text = count ? "un solo commit in due mesi" : "nessun commit negli ultimi due mesi";
      return { kind: "nebbia", text: `Nebbia: ${text}.` };
    }
    const work = `${plural(fixes, "correzione", "correzioni")} su ${plural(count, "commit", "commit")} in due mesi`;
    if (fixes >= 4 && share >= 0.45) return { kind: "temporale", text: `Temporale: ${work}.` };
    if (fixes >= 3 && share >= 0.28) return { kind: "pioggia", text: `Pioggia: ${work}.` };
    if (fixes >= 2 && share >= 0.14) return { kind: "nuvoloso", text: `Nuvoloso: ${work}.` };
    return { kind: "sereno", text: `Sereno: ${work}.` };
  };
}

/** La stagione (emisfero nord) di una data, con passaggi graduali di un paio di settimane. */
export function seasonAt(time) {
  const date = new Date(time);
  const day = (time - Date.UTC(date.getUTCFullYear(), 0, 1)) / DAY;
  const between = (start, end, fade = 16) => {
    const rise = (day - start) / fade;
    const fall = (end - day) / fade;
    return Math.max(0, Math.min(1, rise, fall));
  };
  return {
    // L'inverno sta a cavallo di Capodanno.
    snow: Math.max(between(-60, 66), between(334, 430)),
    spring: between(76, 142),
    autumn: between(262, 338),
  };
}
