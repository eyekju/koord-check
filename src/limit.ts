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

/** Alle Variablen, die über gemeinsame Rechnungen mit dieser zusammenhängen, samt den Rechnungen. */
function linked(c: Coord, name: string): { names: string[]; blocks: Block[] } {
  const names = new Set([name]);
  const blocks = new Set<Block>();
  for (let size = 0; size !== names.size;) {
    size = names.size;
    for (const b of c.blocks) {
      const vars = compile(b.text)?.vars ?? [];
      if (vars.some((v) => names.has(v))) { blocks.add(b); vars.forEach((v) => names.add(v)); }
    }
  }
  return { names: [...names], blocks: [...blocks] };
}

/** So viele Schritte darf eine Suche und dürfen alle Suchen zusammen brauchen. */
const STEPS = 3000;
interface Budget { left: number }

/** Prüft, ob eine Variable zwischen lo und hi noch in den Umkreis führen kann. Nein ist sicher, im Zweifel ja.
 *  null, wenn sich der Umkreis nicht in Ergebnisse übersetzen lässt. */
function tester(c: Coord, name: string, circle: Circle, budget: Budget): ((lo: number, hi: number) => boolean) | null {
  const { names, blocks } = linked(c, name);
  const tests: ((x: Record<string, Span>) => boolean)[] = [];
  for (const b of blocks) {
    const range = blockRange(c, b, circle);
    if (!range) return null;
    const f = compile(b.text)!;
    tests.push((x) => {
      if (range === 'none') return false;
      const y = f.span(x);
      return y !== null && y[1] >= range[0] - 0.51 && y[0] <= range[1] + 0.51; // ab ,5 wird gerundet
    });
  }
  if (tests.length === 0) return null;
  // Eingetragene Werte zählen einzeln. Ohne Werte kann eine Variable jede natürliche Zahl sein.
  const lists = names.map((n) => (n !== name && c.vars[n]?.length ? [...c.vars[n]].sort((a, b) => a - b) : null));
  const whole = names.map((n, k): [number, number] => [0, lists[k] ? lists[k].length - 1 : isDigitVar(c, n) ? 9 : Infinity]);
  const self = names.indexOf(name);
  return (lo, hi) => {
    // Immer eine Variable halbieren, bis jede nur noch einen Wert hat oder nichts mehr passt.
    const stack = [whole.map((w, k): [number, number] => (k === self ? [lo, hi] : w))];
    for (let steps = 0; stack.length; steps++) {
      if (steps > STEPS || budget.left-- <= 0) return true;
      const box = stack.pop()!;
      const spans: Record<string, Span> = {};
      box.forEach(([a, b], k) => { const l = lists[k]; spans[names[k]] = l ? [l[a], l[b]] : [a, b]; });
      if (!tests.every((t) => t(spans))) continue;
      // Verhältnis statt Differenz: Bei A*B trennt das zuerst die 0 ab, statt ein grosses A endlos zu teilen.
      let wide = 0, most = 0;
      box.forEach(([a, b], k) => {
        const s = spans[names[k]]!;
        const size = a === b ? 0 : s[0] === 0 ? 1e9 : s[1] === Infinity ? 1e6 : s[1] / s[0];
        if (size > most) { most = size; wide = k; }
      });
      const [a, b] = box[wide];
      if (a === b) return true;
      const mid = b === Infinity ? 2 * a + 1 : Math.floor((a + b) / 2);
      const part = (x: [number, number]) => box.map((w, k) => (k === wide ? x : w));
      stack.push(part([mid + 1, b]), part([a, mid]));
    }
    return false;
  };
}

export interface VarRange {
  from: number;
  /** null: nach oben offen */
  to: number | null;
  /** Genau die möglichen Werte. null, solange nur die Grenzen bekannt sind. */
  values: number[] | null;
  /** Variablen ohne Werte, die den Bereich noch enger machen können. */
  missing: string[];
}

/** Werte einer Variable, die im Umkreis noch möglich sind. 'none', wenn es keine gibt, null, wenn es sich nicht eingrenzen lässt. */
export function varRange(c: Coord, name: string, circle: Circle): VarRange | 'none' | null {
  const test = tester(c, name, circle, { left: 60000 });
  if (!test) return null;
  if (!test(0, TOP)) return 'none';
  // Halbieren: Die Hälfte am gesuchten Ende gilt, sobald darin etwas möglich ist.
  const end = (up: boolean): number => {
    let lo = 0, hi = TOP;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (up) { if (test(mid + 1, hi)) lo = mid + 1; else hi = mid; } else if (test(lo, mid)) hi = mid; else lo = mid + 1;
    }
    return lo;
  };
  const from = end(false), to = end(true);
  const missing = linked(c, name).names.filter((n) => n !== name && !c.vars[n]?.length);
  const wide = { ...c, vars: { ...c.vars, [name]: [] as number[] } };
  const others = combos({ ...wide, vars: { ...wide.vars, [name]: [0] } });
  if (others > 0 && (to - from + 1) * others <= 20000) {
    for (let x = from; x <= to; x++) wide.vars[name].push(x);
    const ok = new Set(points(wide).filter((p) => inside(circle, p)).flatMap((p) => p.from.map((v) => v[name])));
    const values = wide.vars[name].filter((x) => ok.has(x));
    return values.length ? { from: values[0], to: values[values.length - 1], values, missing } : 'none';
  }
  // Ganz oben fehlen manchmal nur einzelne Zahlen, z. B. zwischen zwei Quadraten. Das ist keine Grenze.
  // «Mindestens 1» hilft erst, wenn sonst nichts mehr fehlt.
  if (to > TOP * 0.99) return from === 0 || (from === 1 && missing.length) ? null : { from, to: null, values: null, missing };
  return { from, to, values: null, missing };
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
    const budget = { left: 60000 };
    for (const k of names) {
      const test = tester(c, k, circle, budget);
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
