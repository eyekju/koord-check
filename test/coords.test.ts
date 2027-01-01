import { describe, expect, it } from 'vitest';
import { choices, combos, distance, dropBlock, format, fromLatLon, fromTyped, near, notes, parse, points, restore, setBlock, setSlot, solve, usedVars, type Coord } from '../src/coords';
import { compile, whole } from '../src/formula';
import { open } from './open';

const text = (c: NonNullable<ReturnType<typeof parse>>) => {
  const lat = points(c)[0].lat;
  return format(c, c.slots, lat).join(' ').replace(/\u00a0/g, ' ');
};
/** Werte für Variablen in Rechnungen trägt man selbst ein. */
const all = (c: Coord): Coord => ({ ...c, vars: Object.fromEntries(usedVars(c).map((n) => [n, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]])) });
const REF = 'N 47° 12.345 E 008° 32.123';

describe('Umrechnung', () => {
  it('rechnet Dezimalgrad in GMM und zurück', () => {
    const c = fromLatLon('gmm', { lat: 47.20575, lon: 8.5353833 })!;
    expect(text(c)).toBe(REF);
    const [p] = points(c);
    expect(p.lat).toBeCloseTo(47.20575, 6);
    expect(p.lon).toBeCloseTo(8.5353833, 5);
  });
  it('rundet 59.9999 Minuten auf das nächste Grad', () => {
    expect(text(fromLatLon('gmm', { lat: 46.9999999, lon: 7.9999999 })!)).toBe('N 47° 00.000 E 008° 00.000');
  });
  it('kann Süd und West', () => {
    const c = fromLatLon('gmm', { lat: -33.5, lon: -70.25 })!;
    expect(text(c)).toBe('S 33° 30.000 W 070° 15.000');
    expect(points(c)[0]).toMatchObject({ lat: -33.5, lon: -70.25 });
  });
});

describe('Einlesen', () => {
  it.each([
    [REF, REF],
    ['N47 12.345 E8 32.123', REF],
    ["n 47° 12,345' o 8° 32,123'", REF],
    ['N 47° 12.345\nE 008° 32.123', REF],
    ['47.20575, 8.5353833', REF],
    ['N 47.20575 E 8.5353833', REF],
    [`47°12'20.7"N 8°32'07.4"E`, REF],
    ['N 47° 12.3A5 E 008° 32.1?3', 'N 47° 12.3A5 E 008° 32.1B3'],
    ['N 47° 12.345E 008° 32.123', REF],
    ['N 47.205 E 18.535', 'N 47° 12.300 E 018° 32.100'],
    ['-33.5, -70.25', 'S 33° 30.000 W 070° 15.000'],
  ])('%s', (input, out) => {
    const raw = parse(input);
    const c = raw && open(raw);
    expect(c && text(points(c).length === 1 ? fromLatLon('gmm', points(c)[0])! : c)).toBe(out);
  });
  it.each(['', 'Hallo', 'N 47° 72.345 E 008° 32.123', '91.0, 8.5', 'N 47° 7A.345 E 008° 32.123', 'N 47° 12.3456 E 008° 32.123'])(
    'lehnt ab: %s', (t) => expect(parse(t)).toBeNull());
});

describe('Offene Stellen', () => {
  const c = open(parse('N 47° 12.3A5 E 008° 32.1B3')!);
  it('beginnen ohne Ziffern', () => {
    const x = parse('N 47° 12.3A5 E 008° 32.1B3')!;
    expect(x.vars).toEqual({ A: [], B: [] });
    expect(setSlot(x, 4, 'C')!.vars.C).toEqual([]);
    expect(setSlot({ ...x, vars: { A: [2, 3], B: [] } }, 4, 'C')!.vars.A).toEqual([2, 3]);
  });
  it('zwei offene Stellen ergeben 100 verschiedene Punkte im richtigen Abstand', () => {
    const p = points(c);
    expect(p).toHaveLength(100);
    expect(new Set(p.map((x) => `${x.lat},${x.lon}`)).size).toBe(100);
    expect(distance(p[0], p[10])).toBeCloseTo(18.53, 1); // 0.01 Minuten Nord
    expect(distance(p[0], p[1])).toBeCloseTo(12.59, 1); // 0.01 Minuten Ost auf 47 Grad
    const x = p.find((q) => q.digits[5] === 4 && q.digits[13] === 2)!;
    expect(x.lat).toBeCloseTo(47.20575, 8);
  });
  it('nimmt nur die gewählten Ziffern', () => {
    expect(points({ ...c, vars: { A: [2, 3, 4], B: [1, 7] } })).toHaveLength(6);
    expect(points({ ...c, vars: { A: [2, 3, 4], B: [] } })).toHaveLength(0);
  });
  it('Zehnerminuten gehen nur bis 5, zu viele Varianten rechnet sie nicht', () => {
    expect(choices(setSlot(c, 2, 'C')!, 'C')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(points(open(parse('N 47° 12.ABC E 008° 32.123')!))).toHaveLength(1000);
    const six = open(parse('N 47° 12.ABC E 008° 32.DEF')!);
    expect(combos(six)).toBe(1e6);
    expect(points(six)).toHaveLength(0);
    expect(points({ ...six, vars: { A: [1], B: [2], C: [3], D: [4], E: [5], F: [6, 7] } })).toHaveLength(2);
  });
});

describe('Variablen und Rechnungen', () => {
  it('dieselbe Variable in Nord und Ost läuft gemeinsam', () => {
    const p = points(open(parse('N 47° 12.3A5 E 008° 32.1A3')!));
    expect(p).toHaveLength(10);
    expect(p.every((x) => x.digits[5] === x.digits[13])).toBe(true);
  });
  it('Rechnung schliesst Werte aus, die keine Ziffer ergeben', () => {
    const c = all(parse('N 47° 12.3(A+4)5 E 008° 32.1(A*2)3')!);
    expect(usedVars(c)).toEqual(['A']);
    expect(points(c).map((p) => p.from[0].A)).toEqual([0, 1, 2, 3, 4]); // A*2 darf höchstens 9 sein
    expect(points(all(parse('N 47° 12.3(A/2)5 E 008° 32.123')!)).map((p) => p.digits[5])).toEqual([0, 1, 2, 3, 4, 5]); // 9/2 wird 5
  });
  it('gleicher Punkt aus mehreren Varianten zählt einmal', () => {
    const p = points(all(parse('N 47° 12.3(A+B)5 E 008° 32.123')!));
    expect(p).toHaveLength(10);
    expect(p.find((x) => x.digits[5] === 2)!.from).toHaveLength(3);
  });
  it('rechnet Punkt vor Strich und mit Klammern', () => {
    const r = (t: string, v = {}) => compile(t)?.run(v);
    expect(r('2+3*2')).toBe(8);
    expect(r('(2+3)*2-1')).toBe(9);
    expect(r('8-3-2')).toBe(3);
    expect(r('-A+9', { A: 4 })).toBe(5);
    expect(r('8:2')).toBe(4);
  });
  it('kann Hoch und Wurzel', () => {
    const r = (t: string, v = {}) => compile(t)?.run(v);
    expect([r('2^3'), r('2*3^2'), r('-3^2'), r('2^3^2'), r('A²+1', { A: 5 }), r('2^-1')]).toEqual([8, 18, -9, 512, 26, 0.5]);
    expect([r('√16'), r('√(A+B)*2', { A: 5, B: 4 }), r('Wurzel(81)'), r('sqrt(9)^2'), r('√√16')]).toEqual([4, 6, 9, 9, 2]);
    expect(r('√2*√2')).toBe(2);
    expect(r('√2')).toBeCloseTo(1.41421356, 8);
    expect(r('√(0-1)')).toBeNaN();
  });
  it('sagt, warum Werte wegfallen', () => {
    const c = setBlock(parse(REF)!, 4, 6, 'wurzel(A)')!;
    const b = c.blocks[0];
    expect(b.text).toBe('√(A)');
    const say = (A: number[], x = c) => notes({ ...x, vars: { A } }, x.blocks[0]);
    expect(say([4, 9])).toEqual({ dropped: '', rounded: '' });
    expect(say([2])).toEqual({ dropped: '', rounded: 'Gerundet: A = 2 ergibt 1,414… → 1' });
    expect(say([4, 7]).rounded).toBe('Gerundet bei 1 von 2 Varianten, z. B. A = 7 ergibt 2,645… → 3');
    expect(points({ ...c, vars: { A: [2, 7] } }).map((p) => p.digits.slice(4, 7).join(''))).toEqual(['001', '003']);
    const n = setBlock(parse(REF)!, 4, 6, 'A-3')!;
    expect(say([2, 4], n).dropped).toBe('1 von 2 Varianten fällt weg, z. B. A = 2 ergibt -1, weniger als 0.');
    expect(say([2], n).dropped).toMatch(/^Geht mit keinem Wert auf/);
    const m = setBlock(parse(REF)!, 2, 3, 'A')!;
    expect(say([61, 100], m).dropped).toMatch('A = 61 ergibt 61, hier geht höchstens 59');
    expect(parse('N 47° 12.(√((A+B)*2)) E 008° 32.123')!.blocks[0]).toEqual({ at: 4, len: 3, text: '√((A+B)*2)' });
  });
  it('rundet erst das Endergebnis, ab ,5 auf', () => {
    expect([whole(1.499), whole(2.5), whole(1.4999999999999998), whole(0), whole(-0.2), whole(NaN), whole(Infinity)]).toEqual([1, 3, 2, 0, null, null, null]);
    const at = (t: string, len = 3) => setBlock(parse(REF)!, 4, 3 + len, t)?.slots.slice(4, 4 + len).join('') ?? null;
    expect([at('7/2*2'), at('10/4'), at('1999/2'), at('√2*100')]).toEqual(['007', '003', null, '141']); // 999,5 wird 1000 und ist zu gross
  });
  it.each(['A^', '√', '', 'A+', '(A', 'AB', '2A', 'alert(1)', 'A;B', 'A+(', '()'])('lehnt ab: %s', (t) => expect(compile(t)).toBeNull());
});

describe('Lösung einsetzen', () => {
  const c = parse('N 47° 12.3A5 E 008° 32.(A+3)B(A+B)')!;
  it('ersetzt die Variable überall und lässt die andere offen', () => {
    const d = solve(c, 'A', 4)!;
    expect(d.slots.slice(5, 6)).toEqual(['4']);
    expect(d.slots.slice(12, 14)).toEqual(['7', 'B']);
    expect(d.blocks).toEqual([{ at: 14, len: 1, text: '4+B' }]);
    expect(usedVars(d)).toEqual(['B']);
    expect(text(solve(d, 'B', 2)!)).toBe('N 47° 12.345 E 008° 32.726');
  });
  it('lehnt einen Wert ab, der keine Ziffer ergibt', () => expect(solve(c, 'A', 8)).toBeNull());
  it('behält die Auswahl der anderen Variable', () => {
    expect(solve({ ...c, vars: { ...c.vars, B: [1, 2] } }, 'A', 4)!.vars).toEqual({ B: [1, 2] });
  });
});

describe('Rechnung über mehrere Stellen', () => {
  const base = parse(REF)!;
  const c = setBlock(base, 4, 6, 'A*B+3')!;
  const gmm = (x: Coord) => points(x).map((p) => format(x, p.digits, p.lat)[0].replace(/\u00a0/g, ' '));
  it('füllt kürzere Ergebnisse vorne mit Nullen', () => {
    expect(c.vars).toEqual({ A: [], B: [] });
    expect(points(c)).toHaveLength(0);
    expect(gmm({ ...c, vars: { A: [4, 40], B: [11] } })).toEqual(['N 47° 12.047', 'N 47° 12.443']);
  });
  it('lässt weg, was nicht in die Stellen passt', () => {
    expect(points({ ...c, vars: { A: [100], B: [9, 10] } })).toHaveLength(1);
    expect(points({ ...setBlock(base, 2, 3, 'A')!, vars: { A: [59, 60] } })).toHaveLength(1);
  });
  it('gibt nach dem Entfernen die früheren Ziffern zurück', () => expect(text(dropBlock(c, c.blocks[0]))).toBe(REF));
  it('ersetzt überlappende Rechnungen und rechnet Zahlen gleich aus', () => {
    expect(setBlock(c, 5, 6, 'C+1')!.blocks).toEqual([{ at: 5, len: 2, text: 'C+1' }]);
    expect(text(setBlock(base, 4, 6, '5*9')!)).toBe('N 47° 12.045 E 008° 32.123');
    expect(setBlock(base, 4, 5, '123')).toBeNull();
    expect(setBlock(base, 4, 5, '2A')).toBeNull();
  });
  it('liest sie aus eingefügtem Text', () => {
    expect(parse('N 47° 12.(A*B) E 008° 32.1(C+2)')!.blocks).toEqual([{ at: 4, len: 3, text: 'A*B' }, { at: 13, len: 2, text: 'C+2' }]);
    expect(parse('N 47° (A+B).345 E 008° 32.123')!.blocks).toEqual([{ at: 2, len: 2, text: 'A+B' }]);
    expect(parse('32 T E 46(A+1)#3 1 N 5228012')!.blocks).toEqual([{ at: 2, len: 3, text: 'A+1' }]);
    expect(parse('32 T E 461 N 5228012')).toBeNull();
  });
  it('setzt mehrstellige Lösungen ein', () => expect(solve(solve(c, 'A', 12)!, 'B', 10)!.slots.join('')).toBe('471212300832123'));
  it('übernimmt Eingaben der früheren Fassung', () => {
    const old = { ns: 'N', ew: 'E', slots: [...'471234', 'A+1', ...'00832123'], vars: { A: [1, 2] } } as Partial<Coord>;
    expect(points(restore(old)!).map((p) => p.digits[6])).toEqual([2, 3]);
    expect(restore({ slots: ['1'] })).toBeNull();
  });
});

describe('Eintippen', () => {
  const frame = { sys: 'gmm', ns: 'N', ew: 'E', zone: 0 } as const;
  const typed = [...'4712', '', '', '5', ...'00832', '', '', '3'];
  it('macht aus leeren Stellen Variablen', () => {
    const c = fromTyped(frame, typed, 'vars')!;
    expect(c.slots.join('')).toBe('4712AB500832CD3');
    expect(combos(c)).toBe(0);
    expect(combos(open(c))).toBe(10000);
  });
  it('oder Blöcke, die noch eine Rechnung brauchen', () => {
    const c = fromTyped(frame, typed, 'calc')!;
    expect(c.blocks).toEqual([{ at: 4, len: 2, text: '' }, { at: 12, len: 2, text: '' }]);
    expect(combos(c)).toBe(0);
    expect(points(c)).toEqual([]);
    expect(near(c)!.lat).toBeCloseTo(47.2, 1);
    const d = setBlock(setBlock(c, 4, 5, 'A')!, 12, 13, 'A+1')!;
    expect(points({ ...d, vars: { A: [34] } })).toHaveLength(1);
    expect(restore(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });
  it('trennt Blöcke am Zeilenende', () => {
    expect(fromTyped(frame, [...'471234', '', '', ...'0832123'], 'calc')!.blocks.map((b) => [b.at, b.len])).toEqual([[6, 1], [7, 1]]);
  });
  it('lehnt ungültige Ziffern ab', () => expect(fromTyped(frame, [...'477234500832123'], 'vars')).toBeNull());
});
