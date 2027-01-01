// Bewertet Punkte nach Wegen, Wasser, Gelände und Distanz. Reine Rechnung ohne Netz.

export interface LatLon { lat: number; lon: number }
export type Level = 'good' | 'ok' | 'bad' | 'none';
export interface Rating { score: number; level: Level; reasons: string[]; rank: number }

type Kind = 'path' | 'road' | 'motorway' | 'rail' | 'pier' | 'water' | 'stream' | 'cliff' | 'building' | 'roof' | 'military' | 'reserve';
export interface Feature {
  kind: Kind;
  name: string;
  bridge: boolean;
  /** Linienzüge. Bei Flächen zählen alle Ränder zusammen, auch innere (Inseln). */
  lines: LatLon[][];
}

/** Lage zu einer Fläche: mitten drin, knapp an der Grenze (innen oder aussen) oder nicht dort. */
export type Zone = 'in' | 'edge' | 'out';

/** Steilheit an einem Punkt: cliff ab etwa 50 Grad, sheer 40 bis 50, steep 35 bis 40. */
export type Steep = 'cliff' | 'sheer' | 'steep' | 'flat' | 'unknown';

// Startwerte aus dem Plan. Sie sind Annahmen, bis echte Caches zum Eichen da sind.
// edge: So ungenau sind Koordinaten und Kartenränder zusammen etwa.
export const LIMITS = { edge: 3, near: 15, far: 50, shore: 5, cliff: 8, rail: 8, motorway: 15, lane: 3, bridge: 8, stream: 4 };
const POINTS = {
  near: 3, far: 1.5, lane: 1, water: -6, shore: -2, cliff: -6, sheer: -3, steep: -1,
  building: -6, reserve: -6, rail: -6, motorway: -6, military: -6,
};
const GOOD = 2;
const BAD = -1;

// ---------- Overpass-Antwort lesen ----------

interface Member { type: string; geometry?: (LatLon | null)[] }
interface Element { type: string; id: number; tags?: Record<string, string>; geometry?: (LatLon | null)[]; members?: Member[] }

const PATH_NAME: Record<string, string> = {
  path: 'Pfad', footway: 'Fussweg', track: 'Feld- oder Waldweg', steps: 'Treppe', bridleway: 'Reitweg',
  cycleway: 'Veloweg', pedestrian: 'Fussgängerzone', via_ferrata: 'Klettersteig',
};

function classify(t: Record<string, string>): { kind: Kind; name: string } | null {
  const under = (t.tunnel && t.tunnel !== 'no') || t.covered === 'yes' || Number(t.layer) < 0;
  if (t.highway) {
    if (under || /^(proposed|construction|abandoned|razed|platform|corridor|elevator)$/.test(t.highway)) return null;
    if (/^(motorway|trunk)(_link)?$/.test(t.highway)) return { kind: 'motorway', name: 'Autobahn' };
    const name = PATH_NAME[t.highway];
    return name ? { kind: 'path', name } : { kind: 'road', name: t.highway === 'service' ? 'Zufahrt' : 'Strasse' };
  }
  if (t.man_made === 'pier') return { kind: 'pier', name: 'Steg' };
  if (t.railway) return under ? null : { kind: 'rail', name: 'Gleis' };
  if (t.building) {
    if (under || t.location === 'underground' || /^(no|ruins|bridge)$/.test(t.building)) return null;
    // Unter einem Dach, etwa beim Rastplatz, kann man suchen.
    return t.building === 'roof' ? { kind: 'roof', name: 'Dach' } : { kind: 'building', name: 'Gebäude' };
  }
  if (t.natural === 'cliff') return { kind: 'cliff', name: 'Felswand' };
  if (under) return null;
  if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir') return { kind: 'water', name: 'Wasser' };
  if (/^(river|canal)$/.test(t.waterway ?? '')) return { kind: 'stream', name: 'Fluss' };
  if (t.landuse === 'military') return { kind: 'military', name: 'Militärgelände' };
  return null;
}

/** Grosse Parks und Landschaftsschutz: dort sind Caches üblich. Auch die Abfrage lässt sie weg. */
export const PARK = 'naturpark|parc naturel|parco natur|biosph|landschaftsschutz|arch.olog';
function isReserve(t: Record<string, string>): boolean {
  if (t.leisure !== 'nature_reserve' && !/^(protected_area|national_park)$/.test(t.boundary ?? '')) return false;
  // Klassen 1 bis 4 sind Naturschutz im engen Sinn. In der Schweiz fehlt die Klasse meistens.
  return (!t.protect_class || /^[1-4][ab]?$/.test(t.protect_class)) && !new RegExp(PARK, 'i').test(`${t.name ?? ''} ${t.protection_title ?? ''}`);
}

export function readOverpass(json: { elements?: Element[] }): Feature[] {
  const out: Feature[] = [];
  const seen = new Set<string>();
  for (const e of json.elements ?? []) {
    const key = e.type + e.id;
    const c = classify(e.tags ?? {});
    const reserve = isReserve(e.tags ?? {});
    if (!(c || reserve) || seen.has(key)) continue;
    seen.add(key);
    const raw = e.type === 'relation' ? (e.members ?? []).filter((m) => m.type === 'way').map((m) => m.geometry ?? []) : [e.geometry ?? []];
    const lines = raw.map((l) => l.filter((p): p is LatLon => p !== null)).filter((l) => l.length > 1);
    if (!lines.length) continue;
    if (c) out.push({ ...c, bridge: !!e.tags?.bridge && e.tags.bridge !== 'no', lines });
    // Ein See oder Ried kann zugleich Schutzgebiet sein.
    if (reserve) out.push({ kind: 'reserve', name: 'Naturschutzgebiet', bridge: false, lines });
  }
  return out;
}

// ---------- Geometrie in Metern um den Punkt ----------

const M = 111195;

/** Kürzester Abstand vom Punkt zu den Linien. */
function toLines(p: LatLon, lines: LatLon[][]): number {
  const k = M * Math.cos((p.lat * Math.PI) / 180);
  let best = Infinity;
  for (const l of lines) {
    for (let i = 1; i < l.length; i++) {
      const ax = (l[i - 1].lon - p.lon) * k, ay = (l[i - 1].lat - p.lat) * M;
      const dx = (l[i].lon - l[i - 1].lon) * k, dy = (l[i].lat - l[i - 1].lat) * M;
      const len = dx * dx + dy * dy;
      const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/** Gerade-ungerade-Regel über alle Ränder: So zählen Inseln richtig und Teilstücke brauchen keine Reihenfolge. */
function inside(p: LatLon, lines: LatLon[][]): boolean {
  let odd = false;
  for (const l of lines) {
    for (let i = 1; i < l.length; i++) {
      const a = l[i - 1], b = l[i];
      if (a.lat > p.lat !== b.lat > p.lat && p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) odd = !odd;
    }
  }
  return odd;
}

/** Der Punkt selbst und acht Stellen rundherum, so weit wie die Koordinate daneben liegen kann. */
export function around(p: LatLon, metres = LIMITS.edge): LatLon[] {
  const k = M * Math.cos((p.lat * Math.PI) / 180);
  return [p, ...Array.from({ length: 8 }, (_, i) => ({
    lat: p.lat + (metres * Math.sin((i * Math.PI) / 4)) / M, lon: p.lon + (metres * Math.cos((i * Math.PI) / 4)) / k,
  }))];
}
export const zoneOf = (hits: boolean[]): Zone => (hits.every(Boolean) ? 'in' : hits.some(Boolean) ? 'edge' : 'out');

/** Alle Flächen zusammen: Die Wand zwischen zwei Reihenhäusern ist kein Rand. */
function zone(p: LatLon, areas: Feature[]): Zone {
  const spots = around(p);
  const hits = spots.map(() => false);
  for (const f of areas) {
    if (toLines(p, f.lines) > LIMITS.edge) {
      if (inside(p, f.lines)) return 'in';
    } else spots.forEach((s, i) => { hits[i] ||= inside(s, f.lines); });
  }
  return zoneOf(hits);
}

// ---------- Bewertung ----------

export function rate(p: LatLon, features: Feature[], steep: Steep, nature: Zone = 'out'): Omit<Rating, 'rank'> {
  const reasons: string[] = [];
  let score = 0;
  const near = (kinds: Kind[], only: (f: Feature) => boolean = () => true) => {
    let d = Infinity;
    let name = '';
    for (const f of features) {
      if (!kinds.includes(f.kind) || !only(f)) continue;
      const x = toLines(p, f.lines);
      if (x < d) { d = x; name = f.name; }
    }
    return { d, name };
  };
  const within = (kind: Kind) => features.find((f) => f.kind === kind && inside(p, f.lines));

  const way = near(['path', 'road', 'pier']);
  const lane = near(['road'], (f) => f.name === 'Strasse');
  if (lane.d <= LIMITS.lane) {
    score += POINTS.lane;
    reasons.push('auf der Strasse');
  } else if (way.d <= LIMITS.far) {
    // Innerhalb einer Stufe leicht nach Nähe ordnen, damit die Rangliste eindeutig wird.
    score += (way.d <= LIMITS.near ? POINTS.near : POINTS.far) - way.d / 100;
    reasons.push(way.d < 1.5 ? `auf ${way.name}` : `${Math.round(way.d)} m bis ${way.name}`);
  } else reasons.push(`kein Weg in ${LIMITS.far} m`);

  const crossing = Math.min(near(['path', 'road'], (f) => f.bridge).d, near(['pier']).d);
  const lake = within('water');
  const stream = near(['stream']);
  if (lake || stream.d <= LIMITS.stream) {
    if (crossing <= LIMITS.bridge) reasons.push('bei Brücke oder Steg');
    else if (lake && toLines(p, lake.lines) <= LIMITS.shore) { score += POINTS.shore; reasons.push('am Ufer'); }
    else { score += POINTS.water; reasons.push('im Wasser'); }
  }
  if (steep === 'cliff' || near(['cliff']).d <= LIMITS.cliff) { score += POINTS.cliff; reasons.push('Felswand'); }
  else if (steep === 'sheer') { score += POINTS.sheer; reasons.push('sehr steil'); }
  else if (steep === 'steep') { score += POINTS.steep; reasons.push('steil'); }
  // Am Rand kann die richtige Stelle gleich daneben sein: nie grün, aber auch nicht ausgeschlossen.
  const edge = (reason: string) => { score -= score >= GOOD ? 1.5 : 0.5; reasons.push(reason); };
  const only = (kind: Kind) => features.filter((f) => f.kind === kind);
  const house = zone(p, only('building'));
  if (house === 'in') { score += POINTS.building; reasons.push('im Gebäude'); }
  else if (house === 'edge') edge('direkt am Gebäude');
  else if (within('roof')) edge('unter einem Dach');
  const reserve = nature === 'in' ? 'in' : zone(p, only('reserve'));
  if (reserve === 'in') { score += POINTS.reserve; reasons.push('im Naturschutzgebiet'); }
  else if (reserve === 'edge' || nature === 'edge') edge('am Rand eines Naturschutzgebiets');
  if (near(['rail']).d <= LIMITS.rail) { score += POINTS.rail; reasons.push('auf Gleisen'); }
  if (near(['motorway']).d <= LIMITS.motorway) { score += POINTS.motorway; reasons.push('auf Autobahn'); }
  if (within('military')) { score += POINTS.military; reasons.push('Militärgelände'); }
  return { score, level: level(score), reasons };
}

const level = (s: number): Level => (s >= GOOD ? 'good' : s <= BAD ? 'bad' : 'ok');

/** Zählt nur, wie viel weiter ein Punkt ist als der nächste: Wer zu Hause rätselt, soll nicht alles rot sehen. */
export function addDistance(r: Omit<Rating, 'rank'>, metres: number, nearest: number): Omit<Rating, 'rank'> {
  const extra = metres - nearest;
  const minus = extra > 10000 ? 3 : extra > 3200 ? 1.5 : extra > 1000 ? 0.5 : 0;
  if (!minus) return r;
  const score = r.score - minus;
  return { score, level: level(score), reasons: minus >= 1.5 ? [...r.reasons, 'weiter weg als andere'] : r.reasons };
}

/** Nummeriert die besten drei. Liegen alle Punkte eng beisammen, wäre eine Rangliste nur Zufall. */
export function rankBest(list: (Omit<Rating, 'rank'> | null)[], spread: number): Rating[] {
  const order = list.flatMap((r, i) => (r && r.level !== 'bad' ? [i] : [])).sort((a, b) => list[b]!.score - list[a]!.score);
  const top = spread < TIGHT || list.length < 4 ? [] : order.slice(0, 3);
  return list.map((r, i) => (r ? { ...r, rank: top.indexOf(i) + 1 } : { score: 0, level: 'none', reasons: [], rank: 0 }));
}
export const TIGHT = 40;
