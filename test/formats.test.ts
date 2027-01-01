import { describe, expect, it } from 'vitest';
import { lv95, show, utm } from '../src/formats';

// Sollwerte mit PROJ gerechnet
describe('UTM', () => {
  it.each([
    [47.20575, 8.5353833, 32, 'T', 464813.11, 5228133.46],
    [46.2, 6.14, 32, 'T', 279346.57, 5120245.7],
    [-33.5, -70.25, 19, 'H', 383889.65, 6292581.65],
    [60.39, 5.32, 32, 'V', 297230.22, 6700510.18],
    [78.2, 15.6, 33, 'X', 513696.95, 8680760.05],
    [0.001, 0.001, 31, 'N', 166132.87, 110.68],
  ])('%s, %s', (lat, lon, zone, band, e, n) => {
    const u = utm(lat, lon)!;
    expect([u.zone, u.band]).toEqual([zone, band]);
    expect(u.e).toBeCloseTo(e, 1);
    expect(u.n).toBeCloseTo(n, 1);
  });
});

describe('LV95', () => {
  it.each([
    [47.20575, 8.5353833, 2683092.83, 1228892.44],
    [46.95108, 7.43864, 2600000.58, 1199999.69],
    [45.85, 9.02, 2722842.21, 1078833.73],
    [46.2, 6.14, 2499760.95, 1117336.1],
  ])('%s, %s auf 1.5 m genau', (lat, lon, e, n) => {
    const c = lv95(lat, lon)!;
    expect(Math.hypot(c.e - e, c.n - n)).toBeLessThan(1.5);
  });
});

describe('Anzeige', () => {
  it('schreibt jedes Format', () => {
    expect(show('dec', 47.20575, 8.5353833)).toBe('47.205750, 8.535383');
    expect(show('dms', 47.20575, 8.5353833).replace(/\u00a0/g, ' ')).toBe(`N 47° 12' 20.7" E 008° 32' 07.4"`);
    expect(show('utm', 47.20575, 8.5353833)).toBe('32T 464813 5228133');
    expect(show('lv95', 47.20575, 8.5353833)).toMatch(/^2’683’09\d \/ 1’228’89\d$/);
    expect(show('lv95', 52, 13)).toMatch(/nur in der Schweiz/);
    expect(show('', 47, 8)).toBe('');
  });
  it('rundet Sekunden nicht auf 60', () => expect(show('dms', 46.99999999, -0.5).replace(/\u00a0/g, ' ')).toBe(`N 47° 00' 00.0" W 000° 30' 00.0"`));
});
