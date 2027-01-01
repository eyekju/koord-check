import { describe, expect, it } from 'vitest';
import { distance, parse, points, setBlock, type Coord } from '../src/coords';
import { blockRange, inside, outside, varRange } from '../src/limit';
import { dropSave, findSave, putSave, saves } from '../src/saves';
import { parseValues, summary } from '../src/values';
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
  it('Variable: erst wenn die anderen Werte haben', () => {
    const circle = { at, radius: 200 };
    expect(varRange(c, 'A', circle)).toBeNull();
    const a = varRange({ ...c, vars: { A: [], B: [10] } }, 'A', circle)!;
    expect(a[0]).toBeGreaterThanOrEqual(23);
    expect(a).toContain(34);
    expect(a[a.length - 1]).toBeLessThanOrEqual(46);
  });
  it('sagt, wenn der Umkreis nirgends erreicht wird', () => {
    const far = { at: { lat: 48.5, lon: at.lon }, radius: 500 };
    expect(blockRange(c, c.blocks[0], far)).toBe('none');
    expect(varRange({ ...c, vars: { A: [], B: [1] } }, 'A', far)).toEqual([]);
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
    '%s', (t, v) => expect(parseValues(t)).toEqual(v));
  it.each(['', 'A', '5-3', '1-9999', '1.5'])('lehnt ab: %s', (t) => expect(parseValues(t)).toBeNull());
  it('fasst zusammen', () => expect([summary([]), summary([3, 4, 5]), summary([3, 12])]).toEqual(['keine', '3 bis 5', '3, 12']));
});
