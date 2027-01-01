// Koordinaten Stelle für Stelle, in jedem der wählbaren Systeme.
// Jede Stelle ist eine Ziffer, eine Variable oder eine Rechnung mit Variablen.
// Dieselbe Variable darf mehrfach vorkommen, auch in beiden Zeilen.
import { compile, type Vars } from './formula';
import { bandOf, SYSTEMS, type Frame, type LatLon, type SystemId } from './systems';

export interface Coord extends Frame {
  /** Stellen der ersten und dann der zweiten Zeile. */
  slots: string[];
  /** Mögliche Werte je Variable. */
  vars: Record<string, number[]>;
}

export interface Point extends LatLon {
  digits: number[];
  /** Alle Variablen-Werte, die auf diesen Punkt führen. */
  from: Vars[];
}

export const MAX_VARS = 3;

export function slotName(i: number, c: Coord): string {
  const [a, b] = SYSTEMS[c.sys].places;
  if (c.sys === 'utm' || c.sys === 'lv95') return i < a.length ? `Ost, Stelle ${a[i]}` : `Nord, Stelle ${b[i - a.length]}`;
  return i < a.length ? `${c.ns === 'N' ? 'Nord' : 'Süd'}, ${a[i]}` : `${c.ew === 'E' ? 'Ost' : 'West'}, ${b[i - a.length]}`;
}

export const maxDigit = (c: Coord, i: number): number => SYSTEMS[c.sys].max[i] ?? 9;

const upTo = (n: number): number[] => Array.from({ length: n + 1 }, (_, k) => k);

/** Variablen, die in den Stellen vorkommen, alphabetisch. */
export function usedVars(slots: string[]): string[] {
  return [...new Set(slots.flatMap((s) => compile(s)?.vars ?? []))].sort();
}

/** Ziffern, die für eine Variable überhaupt Sinn ergeben. */
export function choices(c: Coord, name: string): number[] {
  return upTo(Math.min(9, ...c.slots.flatMap((s, i) => (s === name ? [maxDigit(c, i)] : []))));
}

/** Ersetzt eine Stelle. null, wenn die Rechnung unlesbar ist oder es zu viele Variablen werden. */
export function setSlot(c: Coord, i: number, text: string): Coord | null {
  const slots = [...c.slots];
  slots[i] = text.toUpperCase().trim();
  return withVars({ ...c, slots });
}

function withVars(c: Coord): Coord | null {
  if (c.slots.some((s) => !compile(s))) return null;
  const names = usedVars(c.slots);
  if (names.length > MAX_VARS) return null;
  const out: Coord = { ...c, vars: {} };
  for (const n of names) {
    const ok = choices(out, n);
    out.vars[n] = c.vars[n]?.filter((d) => ok.includes(d)) ?? ok;
  }
  return out;
}

/** Setzt den bekannten Wert einer Variable überall ein. null, wenn eine Stelle damit keine Ziffer mehr ergibt. */
export function solve(c: Coord, name: string, value: number): Coord | null {
  const slots: string[] = [];
  for (const [i, s] of c.slots.entries()) {
    // Variablen sind einzelne Grossbuchstaben, Funktionsnamen gibt es nicht.
    const text = s.split(name).join(String(value));
    const f = compile(text);
    if (!f) return null;
    if (f.vars.length > 0) { slots.push(text); continue; }
    const d = f.run({});
    if (!Number.isInteger(d) || d < 0 || d > maxDigit(c, i)) return null;
    slots.push(String(d));
  }
  return withVars({ ...c, slots });
}

export function freeLetter(c: Coord): string {
  const used = usedVars(c.slots);
  return [...'ABCDEFGHIJ'].find((l) => !used.includes(l)) ?? 'Z';
}

/** Koordinate ohne Variablen. null, wenn das System an diesem Ort nicht gilt. */
export function fromLatLon(sys: SystemId, p: LatLon): Coord | null {
  const r = SYSTEMS[sys].fromLatLon(p);
  return r && { sys, ns: p.lat < 0 ? 'S' : 'N', ew: p.lon < 0 ? 'W' : 'E', zone: r.zone, slots: [...r.digits], vars: {} };
}

/** Alle Punkte, die mit den gewählten Werten möglich sind, jeder nur einmal. */
export function points(c: Coord): Point[] {
  const fns = c.slots.map((s) => compile(s));
  const names = usedVars(c.slots);
  let combos: Vars[] = [{}];
  for (const n of names) combos = combos.flatMap((v) => (c.vars[n] ?? []).map((d) => ({ ...v, [n]: d })));
  const found = new Map<string, Point>();
  for (const v of combos) {
    const digits = fns.map((f) => (f ? f.run(v) : NaN));
    // Eine Rechnung muss genau eine Ziffer ergeben, sonst passt diese Variante nicht.
    if (!digits.every((d, i) => Number.isInteger(d) && d >= 0 && d <= maxDigit(c, i))) continue;
    const key = digits.join('');
    const known = found.get(key);
    if (known) { known.from.push(v); continue; }
    const at = SYSTEMS[c.sys].toLatLon(c, digits);
    if (at) found.set(key, { ...at, digits, from: [v] });
  }
  return [...found.values()];
}

/** Zerlegt eine Zeile in feste Zeichen und Stellen (als Nummer). */
export function layout(c: Coord, row: 0 | 1, lat: number): (string | number)[] {
  const { rows, places } = SYSTEMS[c.sys];
  let i = row === 0 ? 0 : places[0].length;
  return [...rows[row]].map((ch) =>
    ch === '#' ? i++ : ch === 'n' ? c.ns : ch === 'e' ? c.ew : ch === 'z' ? `${c.zone}${bandOf(lat)}` : ch);
}

/** Beide Zeilen als Text. Innerhalb einer Zeile bricht nichts um. */
export function format(c: Coord, digits: (number | string)[], lat: number): [string, string] {
  const line = (row: 0 | 1) => layout(c, row, lat).map((x) => (typeof x === 'number' ? digits[x] : x)).join('').replace(/ /g, '\u00a0');
  return [line(0), line(1)];
}

/** GMM für mehrere mögliche Punkte: Ziffern, die sich unterscheiden, werden zu ?. */
export function commonGmm(list: LatLon[]): string {
  const texts = list.map((p) => { const c = fromLatLon('gmm', p)!; return format(c, c.slots, p.lat).join(' '); });
  return [...(texts[0] ?? '')].map((ch, i) => (texts.every((t) => t[i] === ch) ? ch : '?')).join('');
}

// ---------- Text einlesen ----------

// Statt einer Ziffer darf eine Variable, ? oder (Rechnung) stehen: 12.3A(B+1)
const V = '(?:[0-9A-Za-z?*_]|\\((?:[^()]|\\([^()]*\\))*\\))';
const GAP = '[\\s,;/|]*';
const DEG = '(?:\\s*[°º]\\s*|\\s+)';
const MIN = `\\s*['’′´]`;
const re = (s: string) => new RegExp(`^\\s*${s}\\s*$`, 'i');
const RE_GMM = re(`([NS])\\s*(\\d{1,2})${DEG}(${V}{1,2})\\s*[.,]\\s*(${V}{1,3})(?:${MIN})?${GAP}([EOW])\\s*(\\d{1,3})${DEG}(${V}{1,2})\\s*[.,]\\s*(${V}{1,3})(?:${MIN})?`);
const SEC = `(${V}{1,2})(?:[.,](${V}{1,2}))?\\s*(?:["”″“]|''|’’)?`;
const RE_DMS = re(`([NS])\\s*(\\d{1,2})${DEG}(${V}{1,2})${MIN}\\s*${SEC}${GAP}([EOW])\\s*(\\d{1,3})${DEG}(${V}{1,2})${MIN}\\s*${SEC}`);
const RE_DECV = re(`([NS])\\s*(\\d{1,2})[.](${V}{1,5})\\s*°?${GAP}([EOW])\\s*(\\d{1,3})[.](${V}{1,5})\\s*°?`);
const SEP = `[’'\\s.]?`;
const RE_UTM = re(`(\\d{1,2})\\s*([C-HJ-NP-X])\\s+(?:E\\s*)?(${V}(?:${SEP}${V}){5})[\\s,;/|]+(?:N\\s*)?(${V}(?:${SEP}${V}){6})`);
const RE_LV95 = re(`(?:E\\s*)?2((?:${SEP}${V}){6})[\\s,;/|]+(?:N\\s*)?1((?:${SEP}${V}){6})`);
// Nur Zahlen: auch Sekunden mit mehr Stellen und Himmelsrichtung am Schluss
const NUM = (h: string, n: number) => `([${h}])?\\s*(\\d{1,${n}})\\s*[°º]\\s*(\\d{1,2})${MIN}\\s*(\\d{1,2}(?:[.,]\\d+)?)\\s*(?:["”″“]|''|’’)?\\s*([${h}])?`;
const RE_DMSN = re(`${NUM('NS', 2)}${GAP}${NUM('EOW', 3)}`);
const RE_DEC = /^\s*([NS])?\s*([+-]?\d{1,2}[.]\d+)\s*[°º]?\s*([NS])?[\s,;/|]+([EOW])?\s*([+-]?\d{1,3}[.]\d+)\s*[°º]?\s*([EOW])?\s*$/i;

const split = (t: string): string[] => t.match(new RegExp(V, 'g')) ?? [];
const two = (t: string) => (split(t).length < 2 ? ['0', ...split(t)] : split(t));
const frac = (t: string | undefined, n: number) => [...split(t ?? ''), ...'00000'].slice(0, n);

function build(f: Partial<Frame> & { sys: SystemId }, raw: string[]): Coord | null {
  const c: Coord = { ns: 'N', ew: 'E', zone: 0, ...f, vars: {}, slots: raw.map((t) => t.toUpperCase().replace(/^\((.*)\)$/, '$1')) };
  // Jedes ? ist eine eigene Unbekannte, gleiche Buchstaben gehören zusammen.
  c.slots.forEach((t, i) => { if (/^[?*_]$/.test(t)) c.slots[i] = freeLetter(c); });
  const full = withVars(c);
  return full && points(full).length > 0 ? full : null;
}

/** Liest alle Systeme, auch mit Platzhaltern. Das Ergebnis ist im System, in dem der Text geschrieben ist. */
export function parse(text: string): Coord | null {
  const ns = (x: string) => (/s/i.test(x) ? 'S' as const : 'N' as const);
  const ew = (x: string) => (/w/i.test(x) ? 'W' as const : 'E' as const);
  let m = RE_GMM.exec(text);
  if (m) return build({ sys: 'gmm', ns: ns(m[1]), ew: ew(m[5]) },
    [...m[2].padStart(2, '0'), ...two(m[3]), ...frac(m[4], 3), ...m[6].padStart(3, '0'), ...two(m[7]), ...frac(m[8], 3)]);
  const sane = (lat: number, lon: number) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const sign = (neg: boolean, v: number) => (neg ? -v : v);
  m = RE_DMSN.exec(text);
  if (m) {
    const f = (x: string) => Number(x.replace(',', '.'));
    if (f(m[3]) >= 60 || f(m[4]) >= 60 || f(m[8]) >= 60 || f(m[9]) >= 60) return null;
    const lat = sign(/s/i.test((m[1] ?? '') + (m[5] ?? '')), f(m[2]) + f(m[3]) / 60 + f(m[4]) / 3600);
    const lon = sign(/w/i.test((m[6] ?? '') + (m[10] ?? '')), f(m[7]) + f(m[8]) / 60 + f(m[9]) / 3600);
    return sane(lat, lon) ? fromLatLon('dms', { lat, lon }) : null;
  }
  m = RE_DMS.exec(text);
  if (m) return build({ sys: 'dms', ns: ns(m[1]), ew: ew(m[6]) },
    [...m[2].padStart(2, '0'), ...two(m[3]), ...two(m[4]), ...frac(m[5], 2), ...m[7].padStart(3, '0'), ...two(m[8]), ...two(m[9]), ...frac(m[10], 2)]);
  m = RE_DEC.exec(text);
  if (m) {
    const lat = Number(m[2]) * (/s/i.test((m[1] ?? '') + (m[3] ?? '')) ? -1 : 1);
    const lon = Number(m[5]) * (/w/i.test((m[4] ?? '') + (m[6] ?? '')) ? -1 : 1);
    return sane(lat, lon) ? fromLatLon('dec', { lat, lon }) : null;
  }
  m = RE_DECV.exec(text);
  if (m) return build({ sys: 'dec', ns: ns(m[1]), ew: ew(m[4]) },
    [...m[2].padStart(2, '0'), ...frac(m[3], 5), ...m[5].padStart(3, '0'), ...frac(m[6], 5)]);
  m = RE_LV95.exec(text);
  if (m) return build({ sys: 'lv95' }, [...split(m[1]), ...split(m[2])]);
  m = RE_UTM.exec(text);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 60) {
    return build({ sys: 'utm', zone: Number(m[1]), ns: m[2].toUpperCase() < 'N' ? 'S' : 'N' }, [...split(m[3]), ...split(m[4])]);
  }
  return null;
}

// ---------- Distanz ----------

export function distance(a: LatLon, b: LatLon): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 2 : 0)} km`;
}
