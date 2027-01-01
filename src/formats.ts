// Zusatzformate neben GMM. Nur Anzeige, offene Stellen gibt es allein in GMM.

export type FormatId = '' | 'dec' | 'dms' | 'utm' | 'lv95';
export const FORMATS: [FormatId, string][] = [
  ['', 'Nur GMM'], ['dec', 'Dezimalgrad'], ['dms', 'Grad Min. Sek.'], ['utm', 'UTM'], ['lv95', 'Schweiz (LV95)'],
];

const rad = Math.PI / 180;
const ns = (lat: number) => (lat < 0 ? 'S' : 'N');
const ew = (lon: number) => (lon < 0 ? 'W' : 'E');

function dms(v: number, len: number): string {
  const t = Math.round(Math.abs(v) * 36000); // Zehntelsekunden, damit nie 60.0 entsteht
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(Math.floor(t / 36000)).padStart(len, '0')}°\u00a0${two(Math.floor(t / 600) % 60)}'\u00a0${two(Math.floor((t % 600) / 10))}.${t % 10}"`;
}

export function utm(lat: number, lon: number): { zone: number; band: string; e: number; n: number } | null {
  if (lat < -80 || lat > 84) return null;
  let zone = Math.min(60, Math.floor((lon + 180) / 6) + 1);
  // Ausnahmen für Südnorwegen und Spitzbergen
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;
  if (lat >= 72 && lon >= 0 && lon < 42) zone = lon < 9 ? 31 : lon < 21 ? 33 : lon < 33 ? 35 : 37;
  const band = 'CDEFGHJKLMNPQRSTUVWX'[Math.min(19, Math.floor((lat + 80) / 8))];

  // Transversale Mercatorprojektion nach Krüger, WGS84
  const f = 1 / 298.257223563, n = f / (2 - f);
  const A = (6378137 / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const a = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240];
  const c = (2 * Math.sqrt(n)) / (1 + n);
  const s = Math.sin(lat * rad), dl = (lon - (zone * 6 - 183)) * rad;
  const t = Math.sinh(Math.atanh(s) - c * Math.atanh(c * s));
  const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  a.forEach((k, i) => {
    const j = 2 * (i + 1);
    x += k * Math.cos(j * xi) * Math.sinh(j * eta);
    y += k * Math.sin(j * xi) * Math.cosh(j * eta);
  });
  return { zone, band, e: 500000 + 0.9996 * A * x, n: (lat < 0 ? 1e7 : 0) + 0.9996 * A * y };
}

/** Näherungsformel von swisstopo, auf etwa 1 m genau. null ausserhalb der Schweiz. */
export function lv95(lat: number, lon: number): { e: number; n: number } | null {
  if (lat < 45.7 || lat > 47.9 || lon < 5.8 || lon > 10.6) return null;
  const p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
  return {
    e: 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3,
    n: 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3,
  };
}

const group = (m: number) => String(Math.round(m)).replace(/\B(?=(\d{3})+$)/g, '\u2019');

export function show(id: FormatId, lat: number, lon: number): string {
  if (id === 'dec') return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  if (id === 'dms') return `${ns(lat)}\u00a0${dms(lat, 2)} ${ew(lon)}\u00a0${dms(lon, 3)}`;
  if (id === 'utm') {
    const u = utm(lat, lon);
    return u ? `${u.zone}${u.band} ${Math.round(u.e)} ${Math.round(u.n)}` : 'UTM gilt hier nicht';
  }
  if (id === 'lv95') {
    const c = lv95(lat, lon);
    return c ? `${group(c.e)} / ${group(c.n)}` : 'LV95 gilt nur in der Schweiz';
  }
  return '';
}
