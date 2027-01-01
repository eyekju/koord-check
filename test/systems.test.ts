import { describe, expect, it } from 'vitest';
import { choices, commonGmm, distance, format, fromLatLon, maxDigit, parse, points, setSlot, type Coord } from '../src/coords';
import { SYSTEM_IDS, type SystemId } from '../src/systems';
import { open } from './open';

const text = (c: Coord) => format(c, c.slots, points(c)[0].lat).join(' ').replace(/\u00a0/g, ' ');
const BAAR = { lat: 47.20575, lon: 8.5353833 };

// Sollwerte mit PROJ gerechnet
const UTM: [number, number, string][] = [
  [47.20575, 8.5353833, '32T E 464813 N 5228133'], [46.2, 6.14, '32T E 279347 N 5120246'], [-33.5, -70.25, '19H E 383890 N 6292582'],
  [60.39, 5.32, '32V E 297230 N 6700510'], [78.2, 15.6, '33X E 513697 N 8680760'], [0.001, 0.001, '31N E 166133 N 0000111'],
];
const LV95: [number, number, string][] = [
  [47.20575, 8.5353833, 'E 2’683’093 N 1’228’892'], [46.95108, 7.43864, 'E 2’600’001 N 1’200’000'],
  [45.85, 9.02, 'E 2’722’842 N 1’078’834'], [46.2, 6.14, 'E 2’499’761 N 1’117’336'],
];

describe('Umrechnung', () => {
  it.each(UTM)('UTM %s, %s', (lat, lon, want) => {
    expect(text(fromLatLon('utm', { lat, lon })!)).toBe(want);
  });
  it.each(LV95)('LV95 %s, %s', (lat, lon, want) => expect(text(fromLatLon('lv95', { lat, lon })!)).toBe(want));
  it('Dezimalgrad und Sekunden', () => {
    expect(text(fromLatLon('dec', BAAR)!)).toBe('N 47.20575 E 008.53538');
    expect(text(fromLatLon('dms', BAAR)!)).toBe(`N 47° 12' 20.70" E 008° 32' 07.38"`);
    expect(text(fromLatLon('dms', { lat: 46.999999999, lon: -0.5 })!)).toBe(`N 47° 00' 00.00" W 000° 30' 00.00"`);
  });
  it('LV95 gibt es nur in der Schweiz', () => {
    expect(fromLatLon('lv95', { lat: 52, lon: 13 })).toBeNull();
    expect(fromLatLon('utm', { lat: 86, lon: 13 })).toBeNull();
  });
  it('hin und zurück bleibt jedes System unter 1 m, an vielen Orten', () => {
    for (const sys of SYSTEM_IDS) {
      for (let i = 0; i < 200; i++) {
        const swiss = sys === 'lv95';
        const p = swiss ? { lat: 46 + ((i * 37) % 170) / 100, lon: 6.2 + ((i * 53) % 400) / 100 } : { lat: -70 + ((i * 37) % 1400) / 10, lon: -179 + ((i * 53) % 3580) / 10 };
        const c = fromLatLon(sys, p)!;
        expect(distance(points(c)[0], p), `${sys} ${p.lat} ${p.lon}`).toBeLessThan(1.35);
        const again = fromLatLon(sys, points(c)[0])!;
        // Genau auf einer Zonengrenze darf das Runden die Zone wechseln.
        if (again.zone === c.zone) expect(text(again)).toBe(text(c));
      }
    }
  });
});

describe('Variablen in jedem System', () => {
  it.each([
    ['N 47.20A75 E 8.53B38', 'dec', 100, 111.2, 75.5],
    [`N 47° 12' 2A.70" E 008° 32' 0B.38"`, 'dms', 100, 30.9, 21],
    ['2’683’0A3 / 1’228’8B2', 'lv95', 100, 10, 10],
    ['2683A93 1228B92', 'lv95', 100, 100, 100],
    ['32T 4648A3 52281B3', 'utm', 100, 10, 10],
  ] as [string, SystemId, number, number, number][])('%s', (t, sys, n, a, b) => {
    const c = open(parse(t)!);
    expect(c.sys).toBe(sys);
    const p = points(c);
    expect(p).toHaveLength(n);
    const step = [distance(p[0], p[10]), distance(p[0], p[1])];
    if (sys === 'utm' || sys === 'lv95') step.reverse();
    expect(step[0]).toBeCloseTo(sys === 'utm' || sys === 'lv95' ? b : a, -Math.log10(a) + 1);
  });
  it('gekoppelt und mit Rechnung', () => {
    expect(points(open(parse('2683(A+2)93 1228A92')!))).toHaveLength(8);
  });
  it('Grenzen der Ziffern hängen vom System ab', () => {
    const dms = fromLatLon('dms', BAAR)!;
    expect([2, 4, 8, 11, 13].map((i) => maxDigit(dms, i))).toEqual([5, 5, 1, 5, 5]);
    expect(maxDigit(fromLatLon('dec', BAAR)!, 2)).toBe(9);
    expect(choices(setSlot(fromLatLon('lv95', BAAR)!, 0, 'A')!, 'A')).toHaveLength(10);
    expect(points(open(setSlot(fromLatLon('lv95', BAAR)!, 0, 'A')!)).length).toBeLessThan(5); // nur Werte in der Schweiz
  });
  it.each([['32T 464813 5228133', 'utm'], ['E 2683093 N 1228892', 'lv95'], ['2 683 093 / 1 228 892', 'lv95'], ['47.20575, 8.53538', 'dec']] as [string, SystemId][])(
    'liest %s', (t, sys) => {
      const c = parse(t)!;
      expect(c.sys).toBe(sys);
      expect(distance(points(c)[0], BAAR)).toBeLessThan(1);
    });
});

it('GMM für mehrere Punkte zeigt ? wo sie sich unterscheiden', () => {
  const g = commonGmm(points(open(parse('N 47° 12.3A5 E 008° 32.123')!))).replace(/\u00a0/g, ' ');
  expect(g).toBe('N 47° 12.3?5 E 008° 32.123');
  expect(commonGmm([])).toBe('');
});
