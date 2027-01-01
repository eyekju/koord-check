// Umkreis um die Basis oder den Standort, und was er für Rechnungen und Variablen übrig lässt.
import { assign, blockAt, choices, combos, distance, maxDigit, points, type Block, type Coord } from './coords';
import { compile, whole } from './formula';
import { SYSTEMS, type LatLon } from './systems';

export interface Circle { at: LatLon; radius: number }

export const inside = (c: Circle, p: LatLon): boolean => distance(c.at, p) <= c.radius;

/** Kleinste und grösste Zifferfolge beider Zeilen im Umkreis. null, wenn er über das System oder eine Nullachse hinausgeht. */
function rowsIn(c: Coord, circle: Circle): [string, string][] | null {
  const first = SYSTEMS[c.sys].places[0].length;
  const r = circle.radius * 1.002 + 2; // etwas grösser, weil nur einzelne Punkte am Rand geprüft werden
  const rad = Math.PI / 180;
  const rows: string[][] = [[], []];
  for (let w = 0; w < 360; w += 5) {
    const p = {
      lat: circle.at.lat + (r * Math.cos(w * rad)) / 111195,
      lon: circle.at.lon + (r * Math.sin(w * rad)) / (111195 * Math.cos(circle.at.lat * rad)),
    };
    const q = SYSTEMS[c.sys].fromLatLon(p);
    if (!q || q.zone !== c.zone) return null;
    if (c.sys !== 'lv95' && (p.lat < 0) !== (c.ns === 'S')) return null;
    if (c.sys !== 'lv95' && c.sys !== 'utm' && (p.lon < 0) !== (c.ew === 'W')) return null;
    rows[0].push(q.digits.slice(0, first));
    rows[1].push(q.digits.slice(first));
  }
  return rows.map((x) => { const s = x.sort(); return [s[0], s[s.length - 1]]; });
}

/** Ergebnisse, mit denen die Rechnung noch im Umkreis liegen kann. 'none', wenn es keine gibt, null, wenn es sich nicht sagen lässt. */
export function blockRange(c: Coord, b: Block, circle: Circle): [number, number] | 'none' | null {
  const rows = rowsIn(c, circle);
  if (!rows) return null;
  const first = SYSTEMS[c.sys].places[0].length;
  const [from, to, [lo, hi]] = b.at < first ? [0, first, rows[0]] : [first, c.slots.length, rows[1]];
  // Andere offene Stellen der Zeile können klein oder gross sein.
  const fill = (v: number, side: 'min' | 'max') => {
    const mid = String(v).padStart(b.len, '0');
    let s = '';
    for (let i = from; i < to; i++) {
      const t = c.slots[i];
      if (i >= b.at && i < b.at + b.len) s += mid[i - b.at];
      else if (/\d/.test(t) && !blockAt(c, i)) s += t;
      else {
        const some = blockAt(c, i) ? [] : c.vars[t] ?? [];
        s += side === 'min' ? (some.length ? Math.min(...some) : 0) : (some.length ? Math.max(...some) : maxDigit(c, i));
      }
    }
    return s;
  };
  // Beide Bedingungen kippen genau einmal, darum reicht Halbieren.
  const count = (test: (v: number) => boolean) => {
    let l = 0, r = 10 ** b.len;
    while (l < r) { const m = (l + r) >> 1; if (test(m)) l = m + 1; else r = m; }
    return l;
  };
  const min = count((v) => fill(v, 'max') < lo);
  const max = count((v) => fill(v, 'min') <= hi) - 1;
  return min <= max ? [min, max] : 'none';
}

const LAST = 9999;

/** Werte einer Variable, die im Umkreis noch möglich sind. null, solange in denselben Rechnungen andere Werte fehlen. */
export function varRange(c: Coord, name: string, circle: Circle): number[] | null {
  const tests: ((x: number) => boolean)[] = [];
  for (const b of c.blocks) {
    const f = compile(b.text);
    if (!f?.vars.includes(name)) continue;
    const others = f.vars.filter((n) => n !== name);
    const size = others.reduce((n, v) => n * (c.vars[v]?.length ?? 0), 1);
    const range = blockRange(c, b, circle);
    if (size === 0 || size > 100 || !range) return null;
    if (range === 'none') return [];
    const sets = assign(c, others);
    tests.push((x) => sets.some((v) => {
      const y = whole(f.run({ ...v, [name]: x }));
      return y !== null && y >= range[0] && y <= range[1];
    }));
  }
  if (tests.length === 0) return null;
  const out: number[] = [];
  for (let x = 0; x <= LAST; x++) if (tests.every((t) => t(x))) out.push(x);
  return out[out.length - 1] === LAST ? null : out; // nach oben offen
}

/** Gibt es eine Zifferfolge von lo bis hi, die an jeder Stelle nur erlaubte Ziffern hat? */
function reachable(allowed: number[][], lo: string, hi: string): boolean {
  let states = new Set(['11']); // bisher gleich wie lo, gleich wie hi
  allowed.forEach((digits, i) => {
    const next = new Set<string>();
    for (const s of states) {
      for (const d of digits) {
        if ((s[0] === '1' && d < Number(lo[i])) || (s[1] === '1' && d > Number(hi[i]))) continue;
        next.add(`${s[0] === '1' && d === Number(lo[i]) ? 1 : 0}${s[1] === '1' && d === Number(hi[i]) ? 1 : 0}`);
      }
    }
    states = next;
  });
  return states.size > 0;
}

/** Ziffern einer Variable, mit denen kein Punkt im Umkreis liegt, solange die anderen Variablen bleiben, wie sie sind. */
export function outside(c: Coord, name: string, circle: Circle): Set<number> {
  const all = choices(c, name);
  const wide = { ...c, vars: { ...c.vars, [name]: all } };
  const n = combos(wide);
  if (n > 0 && n <= 5000) {
    const ok = new Set(points(wide).filter((p) => inside(circle, p)).flatMap((p) => p.from.map((v) => v[name])));
    return new Set(all.filter((d) => !ok.has(d)));
  }
  // Zu viele Varianten zum Durchrechnen: jede Zeile für sich prüfen. Im Zweifel gilt eine Ziffer als möglich.
  const rows = rowsIn(c, circle);
  if (!rows) return new Set();
  const first = SYSTEMS[c.sys].places[0].length;
  const any = (i: number) => Array.from({ length: maxDigit(c, i) + 1 }, (_, d) => d);
  return new Set(all.filter((d) => {
    const allowed = c.slots.map((t, i) => (blockAt(c, i) ? any(i) : /\d/.test(t) ? [Number(t)] : t === name ? [d] : c.vars[t]?.length ? c.vars[t] : any(i)));
    return !reachable(allowed.slice(0, first), ...rows[0]) || !reachable(allowed.slice(first), ...rows[1]);
  }));
}
