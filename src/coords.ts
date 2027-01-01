// Koordinaten in GMM (Grad und Dezimalminuten) Stelle für Stelle.
// Jede Stelle ist eine Ziffer, eine Variable oder eine Rechnung mit Variablen.
// Dieselbe Variable darf mehrfach vorkommen, auch in Nord und Ost.
import { compile, type Vars } from './formula';

export interface Coord {
  ns: 'N' | 'S';
  ew: 'E' | 'W';
  /** 7 Stellen Nord (GG MM mmm), dann 8 Stellen Ost (GGG MM mmm). */
  slots: string[];
  /** Mögliche Werte je Variable. */
  vars: Record<string, number[]>;
}

export interface Point {
  lat: number;
  lon: number;
  digits: number[];
  /** Alle Variablen-Werte, die auf diesen Punkt führen. */
  from: Vars[];
}

export const LAT = 7;
export const MAX_VARS = 3;

const PLACE = ['Zehnergrad', 'Einergrad', 'Zehnerminute', 'Einerminute', '1. Nachkommastelle', '2. Nachkommastelle', '3. Nachkommastelle'];

export function slotName(i: number, c: Coord): string {
  const north = i < LAT;
  const side = north ? (c.ns === 'N' ? 'Nord' : 'Süd') : c.ew === 'E' ? 'Ost' : 'West';
  const place = north ? PLACE[i] : i === LAT ? 'Hundertergrad' : PLACE[i - LAT - 1];
  return `${side}, ${place}`;
}

/** Grösste sinnvolle Ziffer: Zehnerminuten enden bei 5, Hundertergrad bei 1. */
export function maxDigit(i: number): number {
  if (i === 2 || i === 10) return 5;
  if (i === LAT) return 1;
  return 9;
}

const upTo = (n: number): number[] => Array.from({ length: n + 1 }, (_, k) => k);

/** Variablen, die in den Stellen vorkommen, alphabetisch. */
export function usedVars(slots: string[]): string[] {
  return [...new Set(slots.flatMap((s) => compile(s)?.vars ?? []))].sort();
}

/** Ziffern, die für eine Variable überhaupt Sinn ergeben. */
export function choices(c: Coord, name: string): number[] {
  return upTo(Math.min(9, ...c.slots.flatMap((s, i) => (s === name ? [maxDigit(i)] : []))));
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
    if (!Number.isInteger(d) || d < 0 || d > maxDigit(i)) return null;
    slots.push(String(d));
  }
  return withVars({ ...c, slots });
}

export function freeLetter(c: Coord): string {
  const used = usedVars(c.slots);
  return [...'ABCDEFGHIJ'].find((l) => !used.includes(l)) ?? 'Z';
}

/** Grad * 60000 = Tausendstelminuten, damit das Runden nie 60.000 ergibt. */
const axisDigits = (abs: number, degLen: number): string => {
  const t = Math.round(abs * 60000);
  const deg = Math.floor(t / 60000);
  return String(deg).padStart(degLen, '0') + String(t % 60000).padStart(5, '0');
};

export function fromDecimal(lat: number, lon: number): Coord {
  return {
    ns: lat < 0 ? 'S' : 'N',
    ew: lon < 0 ? 'W' : 'E',
    slots: [...(axisDigits(Math.abs(lat), 2) + axisDigits(Math.abs(lon), 3))],
    vars: {},
  };
}

const num = (d: number[]): number => d.reduce((n, x) => n * 10 + x, 0);

/** null, wenn es die Koordinate nicht gibt (Minuten ab 60, über 90 oder 180 Grad). */
function toLatLon(c: Coord, digits: number[]): { lat: number; lon: number } | null {
  const min1 = num(digits.slice(2, 7)) / 1000;
  const min2 = num(digits.slice(10, 15)) / 1000;
  const lat = num(digits.slice(0, 2)) + min1 / 60;
  const lon = num(digits.slice(7, 10)) + min2 / 60;
  if (min1 >= 60 || min2 >= 60 || lat > 90 || lon > 180) return null;
  return { lat: c.ns === 'S' ? -lat : lat, lon: c.ew === 'W' ? -lon : lon };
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
    if (!digits.every((d, i) => Number.isInteger(d) && d >= 0 && d <= maxDigit(i))) continue;
    const key = digits.join('');
    const known = found.get(key);
    if (known) { known.from.push(v); continue; }
    const at = toLatLon(c, digits);
    if (at) found.set(key, { ...at, digits, from: [v] });
  }
  return [...found.values()];
}

export function format(c: Coord, digits: (number | string)[]): { north: string; east: string } {
  const s = digits.join('\u0000').split('\u0000');
  const j = (a: number, b: number) => s.slice(a, b).join('');
  return {
    north: `${c.ns} ${j(0, 2)}° ${j(2, 4)}.${j(4, 7)}`,
    east: `${c.ew} ${j(7, 10)}° ${j(10, 12)}.${j(12, 15)}`,
  };
}

// ---------- Text einlesen ----------

const DEG = '[°º]?';
const MINUTE = `['’′´]?`;
// In den Minuten darf statt einer Ziffer eine Variable, ? oder (Rechnung) stehen: 12.3A(B+1)
const V = '(?:[0-9A-Za-z?*_]|\\((?:[^()]|\\([^()]*\\))*\\))';
const GMM = (h: string, n: number) => `([${h}])\\s*(\\d{1,${n}})\\s*${DEG}\\s*(${V}{1,2})\\s*[.,]\\s*(${V}{1,3})\\s*${MINUTE}`;
const RE_GMM = new RegExp(`^\\s*${GMM('NS', 2)}[\\s,;/|]*${GMM('EOW', 3)}\\s*$`, 'i');
const GMS = (h: string, n: number) => `([${h}])?\\s*(\\d{1,${n}})\\s*[°º]\\s*(\\d{1,2})\\s*['’′´]\\s*(\\d{1,2}(?:[.,]\\d+)?)\\s*(?:["”″“]|''|’’)?\\s*([${h}])?`;
const RE_GMS = new RegExp(`^\\s*${GMS('NS', 2)}[\\s,;/|]*${GMS('EOW', 3)}\\s*$`, 'i');
const RE_DEC = /^\s*([NS])?\s*([+-]?\d{1,2}[.]\d+)\s*[°º]?\s*([NS])?[\s,;/|]+([EOW])?\s*([+-]?\d{1,3}[.]\d+)\s*[°º]?\s*([EOW])?\s*$/i;

function inRange(lat: number, lon: number): Coord | null {
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? fromDecimal(lat, lon) : null;
}

/** Liest GMM (auch mit Platzhaltern), Grad-Minuten-Sekunden oder Dezimalgrad. */
export function parse(text: string): Coord | null {
  const g = RE_GMM.exec(text);
  if (g) {
    const split = (t: string) => t.match(new RegExp(V, 'g')) ?? [];
    const minute = (t: string) => (split(t).length < 2 ? ['0', ...split(t)] : split(t));
    const frac = (t: string) => [...split(t), '0', '0'].slice(0, 3);
    const slots = [
      ...g[2].padStart(2, '0'), ...minute(g[3]), ...frac(g[4]),
      ...g[6].padStart(3, '0'), ...minute(g[7]), ...frac(g[8]),
    ].map((t) => t.toUpperCase().replace(/^\((.*)\)$/, '$1'));
    const c: Coord = { ns: g[1].toUpperCase() === 'S' ? 'S' : 'N', ew: g[5].toUpperCase() === 'W' ? 'W' : 'E', slots, vars: {} };
    // Jedes ? ist eine eigene Unbekannte, gleiche Buchstaben gehören zusammen.
    slots.forEach((t, i) => { if (/^[?*_]$/.test(t)) slots[i] = freeLetter(c); });
    const full = withVars(c);
    return full && points(full).length > 0 ? full : null;
  }
  const s = RE_GMS.exec(text);
  if (s) {
    const f = (x: string) => Number(x.replace(',', '.'));
    if (f(s[3]) >= 60 || f(s[4]) >= 60 || f(s[8]) >= 60 || f(s[9]) >= 60) return null;
    const lat = f(s[2]) + f(s[3]) / 60 + f(s[4]) / 3600;
    const lon = f(s[7]) + f(s[8]) / 60 + f(s[9]) / 3600;
    const south = /s/i.test((s[1] ?? '') + (s[5] ?? ''));
    const west = /w/i.test((s[6] ?? '') + (s[10] ?? ''));
    return inRange(south ? -lat : lat, west ? -lon : lon);
  }
  const d = RE_DEC.exec(text);
  if (d) {
    const south = /s/i.test((d[1] ?? '') + (d[3] ?? ''));
    const west = /w/i.test((d[4] ?? '') + (d[6] ?? ''));
    return inRange(Number(d[2]) * (south ? -1 : 1), Number(d[5]) * (west ? -1 : 1));
  }
  return null;
}

// ---------- Distanz ----------

export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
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
