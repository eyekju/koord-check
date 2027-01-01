// Koordinaten Stelle für Stelle, in jedem der wählbaren Systeme.
// Jede Stelle ist eine Ziffer oder eine Variable. Eine Rechnung füllt eine oder mehrere Stellen.
// Dieselbe Variable darf mehrfach vorkommen, auch in beiden Zeilen.
import { compile, tidy, whole, type Vars } from './formula';
import { bandOf, SYSTEMS, type Frame, type LatLon, type SystemId } from './systems';

/** Eine Rechnung, deren Ergebnis die Stellen ab at füllt, vorne mit Nullen ergänzt. Leerer Text: noch keine Rechnung. */
export interface Block { at: number; len: number; text: string }

export interface Coord extends Frame {
  /** Stellen der ersten und dann der zweiten Zeile. Unter einer Rechnung stehen die früheren Ziffern. */
  slots: string[];
  blocks: Block[];
  /** Mögliche Werte je Variable. */
  vars: Record<string, number[]>;
}

export interface Point extends LatLon {
  digits: number[];
  /** Alle Variablen-Werte, die auf diesen Punkt führen. */
  from: Vars[];
}

/** So viele Varianten rechnet die App höchstens durch. */
export const MAX_COMBOS = 50000;

export function slotName(i: number, c: Coord): string {
  const [a, b] = SYSTEMS[c.sys].places;
  if (c.sys === 'utm' || c.sys === 'lv95') return i < a.length ? `Ost, Stelle ${a[i]}` : `Nord, Stelle ${b[i - a.length]}`;
  return i < a.length ? `${c.ns === 'N' ? 'Nord' : 'Süd'}, ${a[i]}` : `${c.ew === 'E' ? 'Ost' : 'West'}, ${b[i - a.length]}`;
}

export const maxDigit = (c: Coord, i: number): number => SYSTEMS[c.sys].max[i] ?? 9;

const upTo = (n: number): number[] => Array.from({ length: n + 1 }, (_, k) => k);

/** Variablen der ganzen Koordinate, alphabetisch. */
export function usedVars(c: Pick<Coord, 'slots' | 'blocks'>): string[] {
  return [...new Set([...c.slots.filter((s) => /^[A-Z]$/.test(s)), ...c.blocks.flatMap((b) => compile(b.text)?.vars ?? [])])].sort();
}

export const blockAt = (c: Coord, i: number): Block | undefined => c.blocks.find((b) => i >= b.at && i < b.at + b.len);

/** Steht direkt auf einer Stelle und kann darum nur eine Ziffer sein. */
export const isDigitVar = (c: Coord, name: string): boolean => c.slots.includes(name);

/** Ziffern, die für eine Variable überhaupt Sinn ergeben. */
export function choices(c: Coord, name: string): number[] {
  return upTo(Math.min(9, ...c.slots.flatMap((s, i) => (s === name ? [maxDigit(c, i)] : []))));
}

/** Setzt eine Ziffer oder eine Variable auf eine Stelle. null, wenn es etwas anderes ist. */
export function setSlot(c: Coord, i: number, text: string): Coord | null {
  const slots = [...c.slots];
  slots[i] = text.toUpperCase().trim();
  return withVars({ ...c, slots, blocks: c.blocks.filter((b) => b !== blockAt(c, i)) });
}

/** Legt eine Rechnung auf die Stellen from bis to. Rechnungen, die sie berührt, fallen weg. null, wenn sie nicht geht. */
export function setBlock(c: Coord, from: number, to: number, text: string): Coord | null {
  const f = compile(text);
  if (!f) return null;
  const len = to - from + 1;
  const blocks = c.blocks.filter((b) => b.at + b.len <= from || b.at > to);
  const slots = [...c.slots];
  if (f.vars.length === 0) {
    const d = digitsOf(c, from, len, f.run({}));
    if (!d) return null;
    slots.splice(from, len, ...d.map(String));
  } else {
    for (let i = from; i <= to; i++) if (!/^\d$/.test(slots[i])) slots[i] = '0';
    blocks.push({ at: from, len, text: tidy(text) });
  }
  return withVars({ ...c, slots, blocks });
}

/** Entfernt eine Rechnung, darunter stehen wieder die früheren Ziffern. */
export const dropBlock = (c: Coord, b: Block): Coord => withVars({ ...c, blocks: c.blocks.filter((x) => x !== b) })!;

/** Ergebnis einer Rechnung als Ziffern. null, wenn es nicht in die Stellen passt. */
function digitsOf(c: Coord, at: number, len: number, result: number): number[] | null {
  const v = whole(result);
  if (v === null || v >= 10 ** len) return null;
  const d = [...String(v).padStart(len, '0')].map(Number);
  return d.every((x, k) => x <= maxDigit(c, at + k)) ? d : null;
}

/** Zahl für Hinweise, mit Kommastellen: 1,414… */
export const show = (v: number): string => (Number.isInteger(v) ? String(v) : `${String(Math.trunc(v * 1000) / 1000).replace('.', ',')}${Number.isInteger(v * 1000) ? '' : '…'}`);

/** Warum ein Ergebnis nicht in die Stellen passt. '' heisst: Es passt. */
export function misfit(c: Coord, at: number, len: number, v: number): string {
  if (!Number.isFinite(v)) return 'lässt sich nicht ausrechnen';
  if (v < 0) return `ergibt ${show(v)}, weniger als 0`;
  if (whole(v)! >= 10 ** len) return `ergibt ${show(v)}, zu gross für ${len === 1 ? 'eine Stelle' : `${len} Stellen`}`;
  return digitsOf(c, at, len, v) ? '' : `ergibt ${show(v)}, hier geht höchstens ${Array.from({ length: len }, (_, k) => maxDigit(c, at + k)).join('')}`;
}

/** Hinweise zu einer Rechnung: welche Werte wegfallen und wo gerundet wird. */
export function notes(c: Coord, b: Block): { dropped: string; rounded: string } {
  const out = { dropped: '', rounded: '' };
  const f = compile(b.text);
  if (!f || f.vars.reduce((n, v) => n * (c.vars[v]?.length ?? 0), 1) > MAX_COMBOS) return out;
  const named = (v: Vars) => Object.entries(v).map(([k, x]) => `${k} = ${x}`).join(', ');
  const all = assign(c, f.vars).map((v) => { const y = f.run(v); return { v, y, why: misfit(c, b.at, b.len, y) }; });
  const bad = all.filter((x) => x.why);
  const uneven = all.filter((x) => !x.why && !Number.isInteger(x.y));
  if (bad.length) {
    const first = `${named(bad[0].v)} ${bad[0].why}`;
    out.dropped = bad.length === all.length ? `Geht mit keinem Wert auf: ${first}.`
      : `${bad.length} von ${all.length} Varianten ${bad.length === 1 ? 'fällt' : 'fallen'} weg, z. B. ${first}.`;
  }
  if (uneven.length) {
    const { v, y } = uneven[0];
    out.rounded = `Gerundet${all.length > 1 ? ` bei ${uneven.length} von ${all.length} Varianten, z. B.` : ':'} ${named(v)} ergibt ${show(y)} → ${whole(y)}`;
  }
  return out;
}

/** Prüft alles und gleicht die Werte an: Stellen beginnen mit allen Ziffern, Rechnungen ohne Werte. */
function withVars(c: Coord): Coord | null {
  if (c.slots.some((s) => !/^[0-9A-Z]$/.test(s)) || c.blocks.some((b) => b.text !== '' && !compile(b.text))) return null;
  const out: Coord = { ...c, vars: {} };
  for (const n of usedVars(c)) {
    if (!isDigitVar(c, n)) { out.vars[n] = c.vars[n] ?? []; continue; }
    const ok = choices(c, n);
    const keep = c.vars[n]?.filter((d) => ok.includes(d));
    // Werte aus einer Rechnung, die keine Ziffer sind, zählen hier nicht.
    out.vars[n] = keep && (keep.length > 0 || c.vars[n].length === 0) ? keep : ok;
  }
  return out;
}

/** Gespeicherte Eingabe prüfen. Frühere Fassungen kannten nur GMM und hatten Rechnungen direkt in den Stellen. */
export function restore(raw: Partial<Coord>): Coord | null {
  const sys = raw.sys ?? 'gmm';
  const places = SYSTEMS[sys]?.places;
  if (!places || !Array.isArray(raw.slots) || raw.slots.length !== places.flat().length) return null;
  const blocks = (raw.blocks ?? []).filter((b) => b.len > 0 && b.at >= 0 && b.at + b.len <= raw.slots!.length);
  raw.slots.forEach((t, at) => { if (t.length > 1) blocks.push({ at, len: 1, text: t }); });
  return withVars({
    sys, ns: raw.ns === 'S' ? 'S' : 'N', ew: raw.ew === 'W' ? 'W' : 'E', zone: raw.zone ?? 0,
    slots: raw.slots.map((t) => (t.length > 1 ? '0' : t)), blocks, vars: raw.vars ?? {},
  });
}

/** Setzt den bekannten Wert einer Variable überall ein. null, wenn eine Rechnung damit nicht mehr aufgeht. */
export function solve(c: Coord, name: string, value: number): Coord | null {
  let out: Coord | null = { ...c, slots: c.slots.map((s) => (s === name ? String(value) : s)) };
  for (const b of c.blocks) {
    // Variablen sind einzelne Grossbuchstaben, Funktionsnamen gibt es nicht.
    if (out && b.text.includes(name)) out = setBlock(out, b.at, b.at + b.len - 1, b.text.split(name).join(String(value)));
  }
  return out && withVars(out);
}

export function freeLetter(c: Pick<Coord, 'slots' | 'blocks'>): string {
  const used = usedVars(c);
  return [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.includes(l)) ?? 'Z';
}

/** Koordinate ohne Variablen. null, wenn das System an diesem Ort nicht gilt. */
export function fromLatLon(sys: SystemId, p: LatLon): Coord | null {
  const r = SYSTEMS[sys].fromLatLon(p);
  return r && { sys, ns: p.lat < 0 ? 'S' : 'N', ew: p.lon < 0 ? 'W' : 'E', zone: r.zone, slots: [...r.digits], blocks: [], vars: {} };
}

/** Anzahl Varianten aus den gewählten Werten. */
export const combos = (c: Coord): number => (c.blocks.some((b) => b.text === '') ? 0 : 1) * usedVars(c).reduce((n, v) => n * (c.vars[v]?.length ?? 0), 1);

const cache = new WeakMap<Coord, Point[]>();

/** Alle Punkte, die mit den gewählten Werten möglich sind, jeder nur einmal. Leer, wenn es mehr als MAX_COMBOS Varianten wären. */
export function points(c: Coord): Point[] {
  let list = cache.get(c);
  if (!list) cache.set(c, list = combos(c) > MAX_COMBOS || combos(c) === 0 ? [] : compute(c));
  return list;
}

/** Alle Zuordnungen von Werten zu den genannten Variablen. */
export function assign(c: Coord, names: string[]): Vars[] {
  let all: Vars[] = [{}];
  for (const n of names) all = all.flatMap((v) => (c.vars[n] ?? []).map((d) => ({ ...v, [n]: d })));
  return all;
}

function compute(c: Coord): Point[] {
  const runs = c.blocks.map((b) => ({ ...b, run: compile(b.text)!.run }));
  const found = new Map<string, Point>();
  next: for (const v of assign(c, usedVars(c))) {
    const digits = c.slots.map((s) => (/\d/.test(s) ? Number(s) : v[s]));
    for (const b of runs) {
      const d = digitsOf(c, b.at, b.len, b.run(v));
      if (!d) continue next; // passt nicht in die Stellen, diese Variante fällt weg
      digits.splice(b.at, b.len, ...d);
    }
    const key = digits.join('');
    const known = found.get(key);
    if (known) { known.from.push(v); continue; }
    const at = SYSTEMS[c.sys].toLatLon(c, digits);
    if (at) found.set(key, { ...at, digits, from: [v] });
  }
  return [...found.values()];
}

/** Aus eingetippten Stellen. Leere werden zu Variablen oder, zusammenhängend, zu Blöcken, die noch eine Rechnung brauchen. */
export function fromTyped(f: Frame, typed: string[], empty: 'vars' | 'calc'): Coord | null {
  const first = SYSTEMS[f.sys].places[0].length;
  const slots = [...typed];
  const blocks: Block[] = [];
  typed.forEach((t, i) => {
    if (t !== '') return;
    if (empty === 'vars') { slots[i] = freeLetter({ slots, blocks }); return; }
    slots[i] = '0';
    const b = blocks[blocks.length - 1];
    if (b && b.at + b.len === i && i !== first) b.len++;
    else blocks.push({ at: i, len: 1, text: '' });
  });
  return checked({ ...f, slots, blocks, vars: {} });
}

/** Ein Punkt, der ungefähr dort liegt, wo die Koordinate hinzeigt: offene Stellen probeweise gefüllt. null, wenn sie so nirgends gilt. */
export function near(c: Coord): LatLon | null {
  const open = c.slots.map((s, i) => !/\d/.test(s) || !!blockAt(c, i));
  for (const k of open.includes(true) ? [5, 4, 3, 2, 1, 0, 6, 7, 8, 9] : [0]) {
    const at = SYSTEMS[c.sys].toLatLon(c, c.slots.map((s, i) => (open[i] ? Math.min(k, maxDigit(c, i)) : Number(s))));
    if (at) return at;
  }
  return null;
}

/** null, wenn die Koordinate falsch geschrieben ist, z. B. 72 Minuten. */
function checked(raw: Coord): Coord | null {
  const c = withVars(raw);
  return c && (points(c).length > 0 || near(c)) ? c : null;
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
// Eine Rechnung am Schluss füllt die restlichen Stellen: 12.(A*B). Sonst sagt #2, wie viele es sind: (A*B)#2
const V = '(?:[0-9A-Za-z?*_]|\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\)(?:#\\d)?)';
const GAP = '[\\s,;/|]*';
const DEG = '(?:\\s*[°º]\\s*|\\s+)';
const MIN = `\\s*['’′´]`;
const re = (s: string) => new RegExp(`^\\s*${s}\\s*$`, 'i');
const RE_GMM = re(`([NS])\\s*(\\d{1,2})${DEG}(${V}{1,2})\\s*[.,]\\s*(${V}{1,3})(?:${MIN})?${GAP}([EOW])\\s*(\\d{1,3})${DEG}(${V}{1,2})\\s*[.,]\\s*(${V}{1,3})(?:${MIN})?`);
const SEC = `(${V}{1,2})(?:[.,](${V}{1,2}))?\\s*(?:["”″“]|''|’’)?`;
const RE_DMS = re(`([NS])\\s*(\\d{1,2})${DEG}(${V}{1,2})${MIN}\\s*${SEC}${GAP}([EOW])\\s*(\\d{1,3})${DEG}(${V}{1,2})${MIN}\\s*${SEC}`);
const RE_DECV = re(`([NS])\\s*(\\d{1,2})[.](${V}{1,5})\\s*°?${GAP}([EOW])\\s*(\\d{1,3})[.](${V}{1,5})\\s*°?`);
const SEP = `[’'\\s.]?`;
/** Zahl aus lauter Stellen. Eine Rechnung zählt als ein Zeichen, darum sind es höchstens n. */
const metres = (k: number) => `(${V}(?:${SEP}${V}){${k - 1}})`;
const RE_UTM = (a: number, b: number) => re(`(\\d{1,2})\\s*([C-HJ-NP-X])\\s+(?:E\\s*)?${metres(a)}[\\s,;/|]+(?:N\\s*)?${metres(b)}`);
const RE_LV95 = (a: number, b: number) => re(`(?:E\\s*)?2${SEP}${metres(a)}[\\s,;/|]+(?:N\\s*)?1${SEP}${metres(b)}`);
// Nur Zahlen: auch Sekunden mit mehr Stellen und Himmelsrichtung am Schluss
const NUM = (h: string, n: number) => `([${h}])?\\s*(\\d{1,${n}})\\s*[°º]\\s*(\\d{1,2})${MIN}\\s*(\\d{1,2}(?:[.,]\\d+)?)\\s*(?:["”″“]|''|’’)?\\s*([${h}])?`;
const RE_DMSN = re(`${NUM('NS', 2)}${GAP}${NUM('EOW', 3)}`);
const RE_DEC = /^\s*([NS])?\s*([+-]?\d{1,2}[.]\d+)\s*[°º]?\s*([NS])?[\s,;/|]+([EOW])?\s*([+-]?\d{1,3}[.]\d+)\s*[°º]?\s*([EOW])?\s*$/i;

const isCalc = (t: string) => t.startsWith('(');
const width = (t: string) => Number(/#(\d)$/.exec(t)?.[1] ?? 1);
const split = (t: string): string[] => t.match(new RegExp(V, 'g')) ?? [];
/** Ergänzt auf n Stellen: Eine Rechnung am Schluss wird breiter, sonst füllt fill(Ziffern) mit Nullen auf. */
const fit = (t: string, n: number, fill: (d: string[], zeros: string[]) => string[]): string[] => {
  const d = split(t);
  const miss = n - d.reduce((k, x) => k + width(x), 0);
  const last = d[d.length - 1] ?? '';
  if (miss <= 0) return d;
  if (isCalc(last) && !last.includes('#')) return [...d.slice(0, -1), `${last}#${miss + 1}`];
  return fill(d, Array<string>(miss).fill('0'));
};
const two = (t: string) => fit(t, 2, (d, z) => [...z, ...d]);
const frac = (t: string | undefined, n: number) => fit(t ?? '', n, (d, z) => [...d, ...z]);

/** N und E können auch Variablen sein. Darum gilt die Aufteilung, bei der beide Zahlen genau aufgehen. */
function readMetres(make: (a: number, b: number) => RegExp, text: string, a: number, b: number, at: number): RegExpExecArray | null {
  const places = (t: string) => split(t).reduce((n, x) => n + width(x), 0);
  for (let i = a; i > 0; i--) {
    for (let k = b; k > 0; k--) {
      const m = make(i, k).exec(text);
      if (m && places(m[at]) === a && places(m[at + 1]) === b) return m;
    }
  }
  return null;
}

function build(f: Partial<Frame> & { sys: SystemId }, raw: string[]): Coord | null {
  const slots: string[] = [];
  const blocks: Block[] = [];
  for (const t of raw) {
    const text = t.toUpperCase().replace(/^\((.*)\)(#\d)?$/, '$1').trim();
    const len = width(t);
    if (isCalc(t) && (len > 1 || text.length > 1)) {
      blocks.push({ at: slots.length, len, text: tidy(text) });
      slots.push(...Array<string>(len).fill('0'));
    } else slots.push(text);
  }
  if (slots.length !== SYSTEMS[f.sys].places.flat().length) return null;
  // Jedes ? ist eine eigene Unbekannte, gleiche Buchstaben gehören zusammen.
  slots.forEach((t, i) => { if (/^[?*_]$/.test(t)) slots[i] = freeLetter({ slots, blocks }); });
  return checked({ ns: 'N', ew: 'E', zone: 0, ...f, vars: {}, slots, blocks });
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
  m = readMetres(RE_LV95, text, 6, 6, 1);
  if (m) return build({ sys: 'lv95' }, [...split(m[1]), ...split(m[2])]);
  m = readMetres(RE_UTM, text, 6, 7, 3);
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
