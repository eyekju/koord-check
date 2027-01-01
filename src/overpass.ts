// Holt Wege, Wasser, Gebäude usw. rund um die Punkte aus OpenStreetMap.
import { distance } from './coords';
import { PARK, readOverpass, type Feature, type LatLon } from './rate';

// Beide Dienste erlauben die Nutzung durch fremde Apps ohne Schlüssel. Die Hauptinstanz
// overpass-api.de ist für Werkzeuge der OSM-Mapper gedacht und bleibt deshalb weg.
const SERVERS = ['https://ovp.dresel.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const MARGIN = 60;
const MAX_BOXES = 16;

export interface Box { s: number; w: number; n: number; e: number }

export function boxOf(points: LatLon[], margin = MARGIN): Box {
  const lat = points.map((p) => p.lat), lon = points.map((p) => p.lon);
  const s = Math.min(...lat), n = Math.max(...lat);
  const dy = margin / 111195, dx = dy / Math.cos((Math.max(Math.abs(s), Math.abs(n)) * Math.PI) / 180);
  return { s: s - dy, w: Math.min(...lon) - dx, n: n + dy, e: Math.max(...lon) + dx };
}
const km2 = (b: Box) => (distance({ lat: b.s, lon: b.w }, { lat: b.n, lon: b.w }) * distance({ lat: b.s, lon: b.w }, { lat: b.s, lon: b.e })) / 1e6;
const has = (b: Box, p: LatLon) => p.lat >= b.s && p.lat <= b.n && p.lon >= b.w && p.lon <= b.e;

/** Weit verstreute Punkte in Gruppen teilen, damit nicht ein ganzes Tal geladen wird. */
export function groups<T extends LatLon>(points: T[], near: LatLon | null): T[][] {
  if (km2(boxOf(points)) <= 5) return [points];
  const cells = new Map<string, T[]>();
  const k = Math.cos((points[0].lat * Math.PI) / 180);
  for (const p of points) {
    const key = `${Math.floor((p.lat * 111) / 1.5)},${Math.floor((p.lon * 111 * k) / 1.5)}`;
    cells.set(key, [...(cells.get(key) ?? []), p]);
  }
  const all = [...cells.values()];
  if (all.length <= MAX_BOXES) return all;
  return near ? all.sort((a, b) => distance(near, a[0]) - distance(near, b[0])).slice(0, MAX_BOXES) : [];
}

const OPEN = `["protect_class"!~"^([5-9]|[1-9][0-9])$"]["name"!~"${PARK}",i]["protection_title"!~"${PARK}",i]`;
const RESERVE = [`[leisure=nature_reserve]${OPEN}`, `[boundary=protected_area]${OPEN}`, `[boundary=national_park]${OPEN}`];

export function query(boxes: Box[]): string {
  const part = (b: Box) => {
    const r = `(${[b.s, b.w, b.n, b.e].map((x) => x.toFixed(6)).join(',')})`;
    // Erst alles im Ausschnitt holen und dann aussortieren: viel schneller als jede Art einzeln zu suchen.
    // Eine Fläche, die den ganzen Ausschnitt umschliesst, findet nur is_in.
    return `is_in(${((b.s + b.n) / 2).toFixed(6)},${((b.w + b.e) / 2).toFixed(6)})->.a;
way${r}->.w;relation${r}->.q;way(pivot.a)->.x;relation(pivot.a)->.y;
(way.w[highway];way.w[railway~"^(rail|light_rail|narrow_gauge|funicular)$"];way.w[man_made=pier];
way.w[natural~"^(water|cliff)$"];relation.q[natural=water];way.w[waterway~"^(river|canal|riverbank)$"];relation.q[waterway=riverbank];
way.w[landuse~"^(reservoir|military)$"];relation.q[landuse~"^(reservoir|military)$"];
way.w[building];relation.q[building];
way.x[natural=water];relation.y[natural=water];way.x[landuse=military];relation.y[landuse=military];
${RESERVE.map((f) => `way.w${f};relation.q${f};way.x${f};relation.y${f};`).join('\n')}
)->.r;way.r;out tags geom qt;relation.r;out body geom qt;`;
  };
  return `[out:json][timeout:25][maxsize:134217728];\n${boxes.map(part).join('\n')}`;
}

// Antworten eine Woche behalten: schneller, schont die freien Dienste, und dieselbe Abfrage
// kurz nacheinander lehnen sie ohnehin ab. Ohne Cache (altes Gerät) geht es einfach ohne.
const STORE = 'overpass-1';
const WEEK = 7 * 24 * 3600 * 1000;
const cacheKey = (q: string) => `https://cache.invalid/?${encodeURIComponent(q)}`;

async function remembered(q: string): Promise<string | null> {
  try {
    const hit = await (await caches.open(STORE)).match(cacheKey(q));
    return hit && Date.now() - Number(hit.headers.get('x-time')) < WEEK ? await hit.text() : null;
  } catch { return null; }
}
async function remember(q: string, text: string): Promise<void> {
  try {
    const c = await caches.open(STORE);
    await c.put(cacheKey(q), new Response(text, { headers: { 'x-time': String(Date.now()) } }));
    const keys = await c.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - 20))) await c.delete(old);
  } catch { /* ohne Cache weiter */ }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let loaded: { boxes: Box[]; features: Feature[] } | null = null;

/** Lädt nur, wenn die Punkte nicht schon vom letzten Mal abgedeckt sind. */
export async function load(points: LatLon[][], signal: AbortSignal): Promise<Feature[]> {
  if (loaded && points.flat().every((p) => loaded!.boxes.some((b) => has(b, p)))) return loaded.features;
  const boxes = points.map((g) => boxOf(g));
  // Etwas Rand mehr merken wir nicht: abgedeckt ist nur der Bereich ohne den Zuschlag.
  const inner = points.map((g) => boxOf(g, 1));
  const q = query(boxes);
  const old = await remembered(q);
  if (old) {
    const features = readOverpass(JSON.parse(old));
    loaded = { boxes: inner, features };
    return features;
  }
  const body = new URLSearchParams({ data: q });
  let problem: unknown;
  // Beide Dienste sind manchmal kurz ausgelastet, darum nach einer Pause eine zweite Runde.
  for (const [i, url] of [...SERVERS, ...SERVERS].entries()) {
    if (i === SERVERS.length) await pause(3000);
    if (signal.aborted) throw new DOMException('', 'AbortError');
    const stop = new AbortController();
    const abort = () => stop.abort();
    signal.addEventListener('abort', abort);
    const timer = setTimeout(abort, 20000);
    try {
      const res = await fetch(url, { method: 'POST', body, signal: stop.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const json = JSON.parse(text);
      // Overpass meldet abgebrochene Abfragen mit Status 200 und einer Bemerkung.
      if (/error|timed out/i.test(json.remark ?? '')) throw new Error(json.remark);
      const features = readOverpass(json);
      loaded = { boxes: inner, features };
      void remember(q, text);
      return features;
    } catch (e) {
      if (signal.aborted) throw e;
      problem = e;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }
  throw problem;
}
