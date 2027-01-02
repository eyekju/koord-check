import { describe, expect, it } from 'vitest';
import { distance, parse, points, setBlock, type Coord } from '../src/coords';
import { blockRange, fits, inside, outside, varRange, type VarRange } from '../src/limit';
import { compile } from '../src/formula';
import { dropSave, findSave, putSave, saves } from '../src/saves';
import { readValues, spans, summary } from '../src/values';
import { SYSTEMS } from '../src/systems';

const base = parse('N 47° 12.345 E 008° 32.123')!;
const at = points(base)[0];
const north = (c: Coord, v: number) => {
  const d = c.slots.map(Number);
  d.splice(4, 3, ...[...String(v).padStart(3, '0')].map(Number));
  return SYSTEMS.gmm.toLatLon(c, d)!;
};

describe('Umkreis', () => {
  const c = setBlock(base, 4, 6, 'A*B')!;
  it('Bereich der Rechnung deckt genau ab, was im Umkreis liegt', () => {
    const circle = { at, radius: 200 };
    const ok = Array.from({ length: 1000 }, (_, v) => v).filter((v) => inside(circle, north(c, v)));
    const [lo, hi] = blockRange(c, c.blocks[0], circle) as [number, number];
    expect(ok[0] - lo).toBeGreaterThanOrEqual(0);
    expect(ok[0] - lo).toBeLessThanOrEqual(2);
    expect(hi - ok[ok.length - 1]).toBeGreaterThanOrEqual(0);
    expect(hi - ok[ok.length - 1]).toBeLessThanOrEqual(2);
    expect(distance(at, north(c, lo))).toBeLessThan(207);
  });
  it('Variable: genau, wenn die anderen Werte haben, sonst nur was sicher ist', () => {
    const circle = { at, radius: 200 };
    const half = varRange(c, 'A', circle) as VarRange; // B fehlt: A*B wird mit grossem A immer zu gross
    expect(half).toMatchObject({ from: 1, values: null, missing: ['B'] });
    expect(half.to).toBeLessThanOrEqual(456);
    const a = varRange({ ...c, vars: { A: [], B: [10] } }, 'A', circle) as VarRange;
    const ok = Array.from({ length: 100 }, (_, v) => v).filter((v) => inside(circle, north(c, v * 10)));
    expect(a.values).toEqual(ok);
    expect([a.from, a.to]).toEqual([ok[0], ok[ok.length - 1]]);
    const plus = varRange(setBlock(base, 4, 6, 'A+B')!, 'A', circle) as VarRange;
    expect(plus.values).toBeNull();
    expect(plus.from).toBe(0);
    expect(plus.to).toBeGreaterThanOrEqual(452);
    expect(plus.to).toBeLessThanOrEqual(456);
  });
  it('Division: nach oben offen heisst mindestens, sonst beide Grenzen', () => {
    const d = setBlock(base, 4, 6, 'A*B/C')!;
    const vars = { A: [340], B: [2, 3, 4], C: [] };
    const all = varRange({ ...d, vars }, 'C', { at, radius: 1500 }) as VarRange; // jedes Ergebnis von 000 bis 999
    expect(all).toMatchObject({ from: 1, to: null });
    const few = varRange({ ...d, vars }, 'C', { at, radius: 200 }) as VarRange; // 237 bis 453
    expect(few.values).toEqual([2, 3, 4, 5]);
    const b = varRange({ ...d, vars: { A: [340], B: [], C: [] } }, 'B', { at, radius: 200 });
    expect(b).toBeNull();
    const open = varRange({ ...d, vars: { A: [], B: [2, 3, 4], C: [] } }, 'A', { at, radius: 200 }); // C ist mindestens 1
    expect(open).toMatchObject({ to: null, missing: ['C'] });
    expect((open as VarRange).from).toBeGreaterThanOrEqual(58);
  });
  it('nutzt auch, was eine andere Rechnung über die übrigen Variablen sagt', () => {
    const two = setBlock(setBlock(base, 4, 6, 'A+B')!, 12, 14, 'B')!; // Ost: B um 123, höchstens 282
    const a = varRange(two, 'A', { at, radius: 200 }) as VarRange;
    expect(a.from).toBeLessThanOrEqual(0);
    const sub = varRange(setBlock(two, 4, 6, 'A-B')!, 'A', { at, radius: 200 }) as VarRange;
    expect(sub.to).toBeLessThanOrEqual(456 + 285);
  });
  it('schliesst nie etwas aus, das im Umkreis liegt', () => {
    const circle = { at, radius: 200 };
    for (const t of ['A*B+C', 'A*B/C', '(A-B)*C', 'A^2-B*C', '(A+B)/(C-3)', '√(A*B)*C', 'A-B-C']) {
      const f = setBlock(base, 4, 6, t)!;
      const some = Array.from({ length: 41 }, (_, k) => k);
      const hits = points({ ...f, vars: { A: some, B: some, C: [2, 5, 9] } }).filter((p) => inside(circle, p)).flatMap((p) => p.from);
      for (const vars of [{ A: [], B: [], C: [] }, { A: [], B: some, C: [] }, { A: [], B: some, C: [2, 5, 9] }]) {
        const x = varRange({ ...f, vars }, 'A', circle);
        if (x === null || hits.length === 0) continue;
        expect(x, t).not.toBe('none');
        for (const h of hits) {
          expect(h.A, t).toBeGreaterThanOrEqual((x as VarRange).from);
          expect(h.A, t).toBeLessThanOrEqual((x as VarRange).to ?? Infinity);
        }
      }
    }
  });
  it('findet auch grosse Werte und Lücken', () => {
    const circle = { at, radius: 200 };
    const big = varRange(setBlock(base, 4, 6, 'A-20000')!, 'A', circle) as VarRange;
    expect(big.from).toBeGreaterThan(20230);
    expect(big.values).toContain(20345);
    const gaps = varRange({ ...setBlock(base, 4, 6, '(A-20)^2+300')! }, 'A', { at, radius: 60 }) as VarRange;
    expect(gaps.values).toContain(13);
    expect(gaps.values).toContain(27);
    expect(gaps.values).not.toContain(20);
  });
  it('sagt, wenn der Umkreis nirgends erreicht wird', () => {
    const far = { at: { lat: 48.5, lon: at.lon }, radius: 500 };
    expect(blockRange(c, c.blocks[0], far)).toBe('none');
    expect(varRange({ ...c, vars: { A: [], B: [1] } }, 'A', far)).toBe('none');
  });
  it('geht in LV95 und UTM', () => {
    for (const t of ['E 2’683’(A+1)#3 N 1’248’100', '32 T E 465(A+1)#3 N 5228012']) {
      const x = { ...parse(t)!, vars: { A: [399] } };
      const p = points(x)[0];
      const [lo, hi] = blockRange(x, x.blocks[0], { at: p, radius: 50 }) as [number, number];
      expect(lo).toBeGreaterThanOrEqual(345);
      expect(lo).toBeLessThanOrEqual(350);
      expect(hi).toBeGreaterThanOrEqual(450);
      expect(hi).toBeLessThanOrEqual(455);
    }
  });
});

describe('Werte nach dem Umkreis', () => {
  const circle = { at, radius: 200 }; // Nord .237 bis .453
  const two = setBlock(base, 4, 6, 'A+B')!;
  const see = (c: Coord) => { const r = fits(c, circle); return { ...Object.fromEntries(Object.entries(r.of).map(([k, m]) => [k, Object.fromEntries(m)])), complete: r.complete }; };
  it('grün mit allen, gelb mit einem Teil, rot mit keinem', () => {
    expect(see({ ...two, vars: { A: [300, 400, 900], B: [10, 100] } })).toEqual(
      { A: { 300: 'yes', 400: 'some', 900: 'no' }, B: { 10: 'some', 100: 'some' }, complete: true });
  });
  it('ist nie grün oder gelb, solange Werte fehlen', () => {
    expect(see({ ...two, vars: { A: [300, 900], B: [] } })).toEqual({ A: { 900: 'no' }, B: {}, complete: false });
  });
  it('zu viele Kombinationen: nur sicher Unmögliches', () => {
    const many = Array.from({ length: 400 }, (_, k) => k);
    const r = fits({ ...two, vars: { A: [300, ...many.map((k) => k + 600)], B: many } }, circle);
    expect(r.complete).toBe(false);
    expect(r.of.A.get(300)).toBeUndefined();
    expect(r.of.A.get(999)).toBe('no');
  });
  it('zwei Zeilen zusammen: derselbe Wert zählt in beiden', () => {
    const c = setBlock(setBlock(base, 4, 6, 'A+300')!, 12, 14, 'A+B')!;
    expect(see({ ...c, vars: { A: [45], B: [78, 600] } })).toEqual({ A: { 45: 'some' }, B: { 78: 'yes', 600: 'no' }, complete: true });
  });
});

describe('Grenzen einer Rechnung', () => {
  const texts = ['A+B', 'A-B', 'A*B-7', 'A/B', '(A-5)/(B-3)', '√(A-B)', '(A-B)^2', '(A-4)^3', '-A^2+B', 'A^B', '(A-3)^B', '2^(A-B)', '√A*√B'];
  it.each(texts)('%s liegt immer darin', (t) => {
    const f = compile(t)!;
    for (const [a0, a1, b0, b1] of [[0, 9, 0, 9], [0, 3, 2, 2], [4, 8, 1, 6], [6, 6, 0, 3]]) {
      const s = f.span({ A: [a0, a1], B: [b0, b1] });
      for (let A = a0; A <= a1; A++) for (let B = b0; B <= b1; B++) {
        const y = f.run({ A, B });
        if (!Number.isFinite(y)) continue;
        expect(s).not.toBeNull();
        expect(y).toBeGreaterThanOrEqual(s![0] - 1e-6);
        expect(y).toBeLessThanOrEqual(s![1] + 1e-6);
      }
    }
  });
});

describe('Ziffern ausserhalb des Umkreises', () => {
  const circle = { at, radius: 200 }; // etwa 0.108 Minuten nach Norden und 0.159 nach Osten
  it('wenige Varianten: genau gerechnet', () => {
    const c = parse('N 47° 12.A45 E 008° 32.123')!;
    expect([...outside(c, 'A', circle)]).toEqual([0, 1, 5, 6, 7, 8, 9]);
  });
  it('sehr viele Varianten: trotzdem eine Aussage, nie zu streng', () => {
    const c = parse('N 47° 12.ABC E 008° 32.DEF')!;
    expect([...outside(c, 'A', circle)]).toEqual([0, 1, 5, 6, 7, 8, 9]);
    expect([...outside(c, 'D', circle)]).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(outside(c, 'B', circle).size).toBe(0);
    expect([...outside({ ...c, vars: { ...c.vars, A: [4] } }, 'B', circle)]).toEqual([6, 7, 8, 9]);
  });
});

describe('Gespeicherte Stände', () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } } as unknown as Storage;
  it('speichert, ersetzt bei gleichem Namen und löscht', () => {
    putSave({ name: 'GC1', time: 1, state: { a: 1 } }, store);
    putSave({ name: 'Zweiter', time: 2, state: {} }, store);
    putSave({ name: 'gc1', time: 3, state: { a: 2 } }, store);
    expect(saves(store).map((s) => s.name)).toEqual(['gc1', 'Zweiter']);
    expect(findSave('GC1', store)!.state).toEqual({ a: 2 });
    dropSave('GC1', store);
    expect(saves(store)).toHaveLength(1);
    data.set('koord-check-saves', '{kaputt');
    expect(saves(store)).toEqual([]);
  });
});

describe('Werte eintragen', () => {
  it.each([['12', [12]], ['15, 12 12', [12, 15]], ['10-12', [10, 11, 12]], ['8 bis 9; 120', [8, 9, 120]]] as [string, number[]][])(
    '%s', (t, v) => expect(readValues(t)!.values).toEqual(v));
  it.each([['12*3+4', [40]], ['12 * 3 + 4', [40]], ['20-5', [15]], ['30-10-5', [15]], ['10/4', [3]], ['√16; 3x4, 7', [4, 7, 12]], ['(2+3)x(4)', [20]], ['2^10, 10-12', [10, 11, 12, 1024]]] as [string, number[]][])(
    'rechnet %s', (t, v) => expect(readValues(t)!.values).toEqual(v));
  it('sagt, was gerechnet wurde', () => expect(readValues('12*3+4, 7, 10/4')!.worked).toEqual(['12*3+4 = 40', '10/4 = 2,5, gerundet 3']));
  it.each(['', 'A', 'A*2', '3-5*2', '12 3+4', '1/0', '9999*9999', '3*', '1-9999', '1.5'])('lehnt ab: %s', (t) => expect(readValues(t)).toBeNull());
  it('nennt Bereiche', () => expect([spans([3, 4, 5, 9, 11, 12]), spans([1, 3, 5, 7], 2)]).toEqual(['3 bis 5, 9, 11, 12', '1, 3 und 2 weitere']));
  it('fasst zusammen', () => expect([summary([]), summary([3, 4, 5]), summary([3, 12])]).toEqual(['keine', '3 bis 5', '3, 12']));
});
