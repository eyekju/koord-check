import { describe, expect, it } from 'vitest';
import { addDistance, rankBest, rate, readOverpass, type LatLon } from '../src/rate';
import { boxOf, groups, query } from '../src/overpass';

const LAT = 47.2, LON = 8.5;
const K = 111195 * Math.cos((LAT * Math.PI) / 180);
/** Punkt x Meter östlich und y Meter nördlich vom Ursprung. */
const at = (x: number, y: number): LatLon => ({ lat: LAT + y / 111195, lon: LON + x / K });
let id = 0;
const way = (tags: Record<string, string>, ...xy: [number, number][]) => ({ type: 'way', id: ++id, tags, geometry: xy.map(([x, y]) => at(x, y)) });
const square = (r: number): [number, number][] => [[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]];
const check = (p: LatLon, els: object[], steep: Parameters<typeof rate>[2] = 'flat') => rate(p, readOverpass({ elements: els as never }), steep);

const path = way({ highway: 'path' }, [-500, 0], [500, 0]);
const lake = way({ natural: 'water' }, ...square(100));

describe('Bewertung', () => {
  it('neben einem Weg passt, weiter weg nimmt es ab', () => {
    expect(check(at(0, 10), [path])).toMatchObject({ level: 'good', reasons: ['10 m bis Pfad'] });
    expect(check(at(0, 30), [path]).level).toBe('ok');
    expect(check(at(0, 80), [path])).toMatchObject({ level: 'ok', reasons: ['kein Weg in 50 m'] });
    expect(check(at(0, 5), [path]).score).toBeGreaterThan(check(at(0, 12), [path]).score);
  });
  it('mitten im Wasser ist rot, auf der Brücke nicht', () => {
    expect(check(at(0, 50), [lake])).toMatchObject({ level: 'bad' });
    expect(check(at(0, 2), [lake, way({ highway: 'path', bridge: 'yes' }, [-500, 0], [500, 0])]).level).toBe('good');
    expect(check(at(0, 97), [lake]).reasons).toContain('am Ufer');
    expect(check(at(0, 120), [lake]).level).toBe('ok');
  });
  it('Insel in einem See aus Teilstücken zählt als Land', () => {
    const geo = (xy: [number, number][]) => xy.map(([x, y]) => at(x, y));
    const sq = square(100);
    const rel = { type: 'relation', id: 9, tags: { natural: 'water' }, members: [
      { type: 'way', geometry: geo(sq.slice(0, 3)) }, { type: 'way', geometry: geo(sq.slice(2)) }, { type: 'way', geometry: geo(square(20)) }] };
    expect(check(at(0, 0), [rel]).reasons).not.toContain('im Wasser');
    expect(check(at(0, 60), [rel]).reasons).toContain('im Wasser');
  });
  it('Fels, Gebäude, Gleise, Autobahn und Militär werten ab', () => {
    expect(check(at(0, 5), [path], 'cliff').level).toBe('bad');
    expect(check(at(0, 5), [path, way({ natural: 'cliff' }, [-50, 8], [50, 8])]).level).toBe('bad');
    expect(check(at(0, 5), [path], 'sheer').level).toBe('ok');
    expect(check(at(0, 0), [way({ building: 'yes' }, ...square(10))]).level).toBe('bad');
    expect(check(at(0, 5), [path, way({ railway: 'rail' }, [-50, 6], [50, 6])]).level).toBe('bad');
    expect(check(at(0, 5), [way({ highway: 'motorway' }, [-50, 6], [50, 6])]).level).toBe('bad');
    expect(check(at(0, 5), [path, way({ landuse: 'military' }, ...square(50))]).level).toBe('bad');
  });
  it('Tunnel zählt nicht, mitten auf der Strasse ist nur möglich', () => {
    expect(check(at(0, 5), [way({ railway: 'rail', tunnel: 'yes' }, [-50, 6], [50, 6]), path]).level).toBe('good');
    expect(check(at(0, 1), [way({ highway: 'residential' }, [-50, 0], [50, 0])])).toMatchObject({ level: 'ok', reasons: ['auf der Strasse'] });
  });
  it('Distanz wertet nur ab, was viel weiter weg ist als der nächste Punkt', () => {
    const r = check(at(0, 5), [path]);
    expect(addDistance(r, 50000, 49800)).toEqual(r);
    expect(addDistance(r, 15000, 1000).level).toBe('ok');
  });
  it('nummeriert die besten drei, aber keine roten und nichts Enges', () => {
    const r = (score: number, level: 'good' | 'ok' | 'bad') => ({ score, level, reasons: [] });
    const list = [r(-6, 'bad'), r(1, 'ok'), r(2.9, 'good'), r(2.5, 'good'), null];
    expect(rankBest(list, 500).map((x) => x.rank)).toEqual([0, 3, 1, 2, 0]);
    expect(rankBest(list, 20).every((x) => x.rank === 0)).toBe(true);
  });
});

describe('Ungenaue Koordinaten', () => {
  const reserve = (tags: Record<string, string>) => way(tags, ...square(50));
  it('ein Haus am Weg ist rot, sein Rand innen und aussen gelb, daneben grün', () => {
    const house = way({ building: 'house' }, [-6, 2], [6, 2], [6, 14], [-6, 14], [-6, 2]);
    expect(check(at(0, 8), [path, house])).toMatchObject({ level: 'bad' });
    for (const y of [1, 3, 12.5, 16]) expect(check(at(0, y), [path, house])).toMatchObject({ level: 'ok', reasons: [expect.anything(), 'direkt am Gebäude'] });
    expect(check(at(11, 8), [path, house]).level).toBe('good');
  });
  it('die Wand zwischen Reihenhäusern ist kein Rand, ein Dach ist nur möglich', () => {
    const row = [way({ building: 'yes' }, [-10, 2], [0, 2], [0, 12], [-10, 12], [-10, 2]), way({ building: 'yes' }, [0, 2], [10, 2], [10, 12], [0, 12], [0, 2])];
    expect(check(at(0.1, 7), [path, ...row]).level).toBe('bad');
    expect(check(at(0, 5), [path, way({ building: 'roof' }, ...square(20))])).toMatchObject({ level: 'ok' });
    expect(check(at(0, 5), [path, way({ building: 'garage', layer: '-1' }, ...square(20))]).level).toBe('good');
  });
  it('Naturschutzgebiet ist rot, am Rand gelb, auch wenn es zugleich See ist', () => {
    for (const t of [{ leisure: 'nature_reserve' }, { boundary: 'protected_area' }, { boundary: 'national_park', protect_class: '1a' }] as Record<string, string>[]) {
      expect(check(at(0, 5), [path, reserve(t)])).toMatchObject({ level: 'bad', reasons: [expect.anything(), 'im Naturschutzgebiet'] });
    }
    expect(check(at(49, 5), [path, reserve({ leisure: 'nature_reserve' })]).level).toBe('ok');
    expect(check(at(51, 5), [path, reserve({ leisure: 'nature_reserve' })]).level).toBe('ok');
    expect(check(at(60, 5), [path, reserve({ leisure: 'nature_reserve' })]).level).toBe('good');
    expect(check(at(0, 5), [reserve({ leisure: 'nature_reserve', natural: 'water' })]).reasons).toEqual(expect.arrayContaining(['im Wasser', 'im Naturschutzgebiet']));
  });
  it('Naturparks und Landschaftsschutz zählen nicht als Naturschutzgebiet', () => {
    expect(check(at(0, 5), [path, reserve({ boundary: 'protected_area', protection_title: 'Regionaler Naturpark' })]).level).toBe('good');
    expect(check(at(0, 5), [path, reserve({ leisure: 'nature_reserve', protect_class: '5' })]).level).toBe('good');
  });
  it('amtliche Moore und Auen zählen gleich', () => {
    const f = readOverpass({ elements: [path] as never });
    expect(rate(at(0, 5), f, 'flat', 'in').level).toBe('bad');
    expect(rate(at(0, 5), f, 'flat', 'edge').level).toBe('ok');
  });
});

describe('Abfrage', () => {
  it('teilt verstreute Punkte in Gruppen und lädt enge zusammen', () => {
    expect(groups([at(0, 0), at(900, 900)], null)).toHaveLength(1);
    expect(groups([at(0, 0), at(9000, 9000), at(9010, 9000)], null)).toHaveLength(2);
    const many = Array.from({ length: 30 }, (_, i) => at(i * 4000, 0));
    expect(groups(many, null)).toHaveLength(0);
    const near = groups(many, at(40000, 0));
    expect(near).toHaveLength(16);
    expect(near[0][0]).toEqual(many[10]);
  });
  it('Ausschnitt hat rundum 60 m Rand', () => {
    const b = boxOf([at(0, 0)]);
    expect((b.n - b.s) * 111195).toBeCloseTo(120, 0);
    expect(query([b, b]).match(/is_in/g)).toHaveLength(2);
  });
});
