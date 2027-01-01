// Umkreis um die Basis oder den Standort, und was er für Rechnungen und Variablen übrig lässt.
import { blockAt, choices, combos, distance, isDigitVar, MAX_COMBOS, maxDigit, points, usedVars, type Block, type Coord } from './coords';
import { compile, type Span } from './formula';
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

/** Grösste Zahl, die sich als Wert eintragen lässt. */
const TOP = 999999;

/** Prüft, ob eine Variable zwischen lo und hi noch in den Umkreis führen kann. Im Zweifel ja. null, wenn sich nichts sagen lässt. */
function tester(c: Coord, name: string, circle: Circle): ((lo: number, hi: number) => boolean) | null {
  // Fehlen bei einer anderen Variable die Werte, kann sie jede natürliche Zahl sein.
  const spans: Record<string, Span> = {};
  for (const n of usedVars(c)) {
    const v = c.vars[n] ?? [];
    spans[n] = v.length ? [Math.min(...v), Math.max(...v)] : [0, isDigitVar(c, n) ? 9 : TOP];
  }
  const tests: ((x: Span) => boolean)[] = [];
  for (const b of c.blocks) {
    const f = compile(b.text);
    if (!f?.vars.includes(name)) continue;
    const range = blockRange(c, b, circle);
    if (!range) return null;
    if (range === 'none') { tests.push(() => false); continue; }
    tests.push((x) => {
      const y = f.span({ ...spans, [name]: x });
      return y !== null && y[1] >= range[0] - 0.51 && y[0] <= range[1] + 0.51; // ab ,5 wird gerundet
    });
  }
  return tests.length ? (lo, hi) => tests.every((t) => t([lo, hi])) : null;
}

export interface VarRange {
  from: number;
  to: number;
  /** Genau die möglichen Werte. null, solange nur die Grenzen bekannt sind. */
  values: number[] | null;
}

/** Werte einer Variable, die im Umkreis noch möglich sind. 'none', wenn es keine gibt, null, wenn es sich nicht eingrenzen lässt. */
export function varRange(c: Coord, name: string, circle: Circle): VarRange | 'none' | null {
  const test = tester(c, name, circle);
  if (!test) return null;
  let steps = 0;
  // Immer weiter halbieren: 'none' heisst sicher nichts, null heisst zu aufwendig.
  const end = (lo: number, hi: number, up: boolean): number | 'none' | null => {
    if (++steps > 20000) return null;
    if (!test(lo, hi)) return 'none';
    if (lo === hi) return lo;
    const mid = (lo + hi) >> 1;
    const near = up ? end(mid + 1, hi, up) : end(lo, mid, up);
    return near !== 'none' ? near : up ? end(lo, mid, up) : end(mid + 1, hi, up);
  };
  const from = end(0, TOP, false);
  if (from === 'none' || from === null) return from;
  steps = 0;
  const to = end(0, TOP, true);
  if (to === null || to === 'none') return null;
  const wide = { ...c, vars: { ...c.vars, [name]: [] as number[] } };
  const others = combos({ ...wide, vars: { ...wide.vars, [name]: [0] } });
  if (others > 0 && (to - from + 1) * others <= 20000) {
    for (let x = from; x <= to; x++) wide.vars[name].push(x);
    const ok = new Set(points(wide).filter((p) => inside(circle, p)).flatMap((p) => p.from.map((v) => v[name])));
    const values = wide.vars[name].filter((x) => ok.has(x));
    return values.length ? { from: values[0], to: values[values.length - 1], values } : 'none';
  }
  return to === TOP ? null : { from, to, values: null };
}

/** yes: mit allen Werten der anderen Variablen im Umkreis, some: nur mit einem Teil davon, no: nie. */
export type Fit = 'yes' | 'some' | 'no';

/** Stufe je eingetragenem Wert. Ist nicht alles durchgerechnet (complete), fehlen Werte, über die sich nichts Sicheres sagen lässt. */
export function fits(c: Coord, circle: Circle): { of: Record<string, Map<number, Fit>>; complete: boolean } {
  const names = usedVars(c);
  const n = combos(c);
  const complete = n > 0 && n <= MAX_COMBOS;
  const of: Record<string, Map<number, Fit>> = {};
  if (complete) {
    const hits = Object.fromEntries(names.map((v) => [v, new Map<number, number>()]));
    for (const p of points(c)) {
      if (!inside(circle, p)) continue;
      for (const v of p.from) for (const k of names) hits[k].set(v[k], (hits[k].get(v[k]) ?? 0) + 1);
    }
    for (const k of names) {
      const all = n / c.vars[k].length;
      of[k] = new Map(c.vars[k].map((x) => { const h = hits[k].get(x) ?? 0; return [x, h === 0 ? 'no' : h === all ? 'yes' : 'some']; }));
    }
  } else {
    for (const k of names) {
      const test = tester(c, k, circle);
      of[k] = new Map((c.vars[k] ?? []).filter((x) => test && !test(x, x)).map((x) => [x, 'no']));
    }
  }
  return { of, complete };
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
