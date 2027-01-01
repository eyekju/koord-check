// Die wählbaren Koordinatensysteme: Aufbau der Anzeige und Umrechnung in beide Richtungen.

export type SystemId = 'gmm' | 'dec' | 'dms' | 'utm' | 'lv95';
export interface LatLon { lat: number; lon: number }

/** Alles, was neben den Ziffern zur Koordinate gehört. */
export interface Frame { sys: SystemId; ns: 'N' | 'S'; ew: 'E' | 'W'; zone: number }

interface System {
  name: string;
  /** Zwei Zeilen. # ist eine Stelle, n und e sind die Himmelsrichtung, z die UTM-Zone, der Rest fester Text. */
  rows: [string, string];
  /** Name jeder Stelle der ersten und der zweiten Zeile. */
  places: [string[], string[]];
  /** Stellen, die nicht bis 9 gehen. */
  max: Record<number, number>;
  /** Stelle, die nach einem Wechsel gewählt ist. */
  first: number;
  toLatLon(f: Frame, d: number[]): LatLon | null;
  /** Ziffern und Rahmen, null wenn das System dort nicht gilt. */
  fromLatLon(p: LatLon): { digits: string; zone: number } | null;
}

const num = (d: number[]): number => d.reduce((n, x) => n * 10 + x, 0);
const pad = (n: number, len: number) => String(n).padStart(len, '0');
const rad = Math.PI / 180;

// ---------- Grad in drei Schreibweisen ----------

const DEG3 = ['Hundertergrad', 'Zehnergrad', 'Einergrad'];
const MIN = ['Zehnerminute', 'Einerminute'];
const after = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}. Nachkommastelle`);

/** parts: Ziffern nach den Grad und ihr Wert, z. B. Minuten mit 3 Nachkommastellen = 60000 Teile pro Grad. */
function degrees(name: string, rows: [string, string], tail: string[], max: number[], first: number, units: number,
  split: (t: number) => string, join: (d: number[]) => number | null): System {
  const latLen = 2 + tail.length;
  const axis = (v: number, len: number) => {
    const t = Math.round(Math.abs(v) * units); // erst runden, dann teilen: so entsteht nie 60.000
    return pad(Math.floor(t / units), len) + split(t % units);
  };
  const read = (d: number[], len: number, limit: number) => {
    const rest = join(d.slice(len));
    const v = rest === null ? Infinity : num(d.slice(0, len)) + rest;
    return v <= limit ? v : null;
  };
  return {
    name, rows, first,
    places: [[...DEG3.slice(1), ...tail], [...DEG3, ...tail]],
    max: Object.fromEntries([[latLen, 1], ...max.flatMap((i) => [[2 + i, 5], [latLen + 3 + i, 5]])]),
    toLatLon(f, d) {
      const lat = read(d.slice(0, latLen), 2, 90), lon = read(d.slice(latLen), 3, 180);
      return lat === null || lon === null ? null : { lat: f.ns === 'S' ? -lat : lat, lon: f.ew === 'W' ? -lon : lon };
    },
    fromLatLon: (p) => ({ digits: axis(p.lat, 2) + axis(p.lon, 3), zone: 0 }),
  };
}

// ---------- Meterkoordinaten ----------

type Metres = { e: number; n: number };

/** Kehrt eine Projektion durch Annäherung um. Die Gitter weichen wenig von Nord ab, darum reichen wenige Schritte. */
function invert(forward: (p: LatLon) => Metres, t: Metres, start: LatLon): LatLon | null {
  let p = start;
  for (let i = 0; i < 40; i++) {
    const m = forward(p);
    const de = t.e - m.e, dn = t.n - m.n;
    if (Math.hypot(de, dn) < 1e-4) return p;
    p = { lat: p.lat + dn / 111195, lon: p.lon + de / (111195 * Math.cos(p.lat * rad)) };
    if (!(Math.abs(p.lat) < 89)) return null;
  }
  return null;
}

/** Transversale Mercatorprojektion nach Krüger, WGS84. */
function utm(p: LatLon, zone: number, south: boolean): Metres {
  const f = 1 / 298.257223563, n = f / (2 - f);
  const A = (6378137 / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const a = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240];
  const c = (2 * Math.sqrt(n)) / (1 + n);
  const s = Math.sin(p.lat * rad), dl = (p.lon - (zone * 6 - 183)) * rad;
  const t = Math.sinh(Math.atanh(s) - c * Math.atanh(c * s));
  const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  a.forEach((k, i) => {
    const j = 2 * (i + 1);
    x += k * Math.cos(j * xi) * Math.sinh(j * eta);
    y += k * Math.sin(j * xi) * Math.cosh(j * eta);
  });
  return { e: 500000 + 0.9996 * A * x, n: (south ? 1e7 : 0) + 0.9996 * A * y };
}

function zoneOf({ lat, lon }: LatLon): number {
  // Ausnahmen für Südnorwegen und Spitzbergen
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) return 32;
  if (lat >= 72 && lon >= 0 && lon < 42) return lon < 9 ? 31 : lon < 21 ? 33 : lon < 33 ? 35 : 37;
  return Math.min(60, Math.floor((lon + 180) / 6) + 1);
}
export const bandOf = (lat: number): string => 'CDEFGHJKLMNPQRSTUVWX'[Math.max(0, Math.min(19, Math.floor((lat + 80) / 8)))];

/** Strenge Formeln von swisstopo: WGS84 auf Bessel verschieben, dann schiefachsige Zylinderprojektion. */
const lv95 = ((): ((p: LatLon) => Metres) => {
  const a = 6377397.155, e2 = 0.006674372230614, e = Math.sqrt(e2);
  const phi0 = (46 + 57 / 60 + 8.66 / 3600) * rad, lam0 = (7 + 26 / 60 + 22.5 / 3600) * rad;
  const R = (a * Math.sqrt(1 - e2)) / (1 - e2 * Math.sin(phi0) ** 2);
  const al = Math.sqrt(1 + (e2 / (1 - e2)) * Math.cos(phi0) ** 4);
  const b0 = Math.asin(Math.sin(phi0) / al);
  const iso = (phi: number) => al * Math.log(Math.tan(Math.PI / 4 + phi / 2)) - ((al * e) / 2) * Math.log((1 + e * Math.sin(phi)) / (1 - e * Math.sin(phi)));
  const K = Math.log(Math.tan(Math.PI / 4 + b0 / 2)) - iso(phi0);
  return ({ lat, lon }) => {
    const A = 6378137, E2 = 0.00669437999014;
    const s = Math.sin(lat * rad), c = Math.cos(lat * rad), N = A / Math.sqrt(1 - E2 * s * s);
    const x = N * c * Math.cos(lon * rad) - 674.374, y = N * c * Math.sin(lon * rad) - 15.056, z = N * (1 - E2) * s - 405.346;
    const r = Math.hypot(x, y);
    let phi = Math.atan2(z, r * (1 - e2));
    for (let i = 0; i < 5; i++) {
      const v = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
      phi = Math.atan2(z + e2 * v * Math.sin(phi), r);
    }
    const b = 2 * (Math.atan(Math.exp(iso(phi) + K)) - Math.PI / 4), I = al * (Math.atan2(y, x) - lam0);
    const l = Math.atan2(Math.sin(I), Math.sin(b0) * Math.tan(b) + Math.cos(b0) * Math.cos(I));
    const bb = Math.asin(Math.cos(b0) * Math.sin(b) - Math.sin(b0) * Math.cos(b) * Math.cos(I));
    return { e: 2600000 + R * l, n: 1200000 + (R / 2) * Math.log((1 + Math.sin(bb)) / (1 - Math.sin(bb))) };
  };
})();

const metre = (from: number) => ['1000 km', '100 km', '10 km', '1 km', '100 m', '10 m', '1 m'].slice(from);

export const SYSTEMS: Record<SystemId, System> = {
  gmm: degrees('GMM', ['n ##° ##.###', 'e ###° ##.###'], [...MIN, ...after(3)], [0], 4, 60000,
    (t) => pad(t, 5), (d) => { const m = num(d) / 1000; return m < 60 ? m / 60 : null; }),
  dec: degrees('Dezimalgrad', ['n ##.#####', 'e ###.#####'], after(5), [], 4, 1e5,
    (t) => pad(t, 5), (d) => num(d) / 1e5),
  dms: degrees('Grad Min. Sek.', [`n ##° ##' ##.##"`, `e ###° ##' ##.##"`],
    [...MIN, 'Zehnersekunde', 'Einersekunde', ...after(2)], [0, 2], 5, 360000,
    (t) => pad(Math.floor(t / 6000), 2) + pad(t % 6000, 4),
    (d) => { const m = num(d.slice(0, 2)), s = num(d.slice(2)) / 100; return m < 60 && s < 60 ? m / 60 + s / 3600 : null; }),
  utm: {
    name: 'UTM', rows: ['z E ######', 'N #######'], places: [metre(1), metre(0)], max: {}, first: 3,
    toLatLon(f, d) {
      const e = num(d.slice(0, 6)), n = num(d.slice(6));
      const south = f.ns === 'S';
      if (e < 100000 || e > 900000 || n > 1e7) return null;
      const p = invert((q) => utm(q, f.zone, south), { e, n }, { lat: (n - (south ? 1e7 : 0)) / 111195, lon: f.zone * 6 - 183 });
      return p && p.lat >= -80 && p.lat <= 84 ? p : null;
    },
    fromLatLon(p) {
      if (p.lat < -80 || p.lat > 84) return null;
      const zone = zoneOf(p), m = utm(p, zone, p.lat < 0);
      return { digits: pad(Math.round(m.e), 6) + pad(Math.round(m.n), 7), zone };
    },
  },
  lv95: {
    // Die erste Ziffer ist in der ganzen Schweiz gleich und darum fester Text.
    name: 'Schweiz (LV95)', rows: ['E 2’###’###', 'N 1’###’###'], places: [metre(1), metre(1)], max: {}, first: 3,
    toLatLon(_, d) {
      const e = 2e6 + num(d.slice(0, 6)), n = 1e6 + num(d.slice(6));
      if (e < 2480000 || e > 2840000 || n < 1070000 || n > 1300000) return null;
      return invert(lv95, { e, n }, { lat: 46.95, lon: 7.44 });
    },
    fromLatLon(p) {
      if (p.lat < 45.7 || p.lat > 47.95 || p.lon < 5.8 || p.lon > 10.7) return null;
      const m = lv95(p), e = Math.round(m.e), n = Math.round(m.n);
      if (e < 2480000 || e > 2840000 || n < 1070000 || n > 1300000) return null;
      return { digits: String(e).slice(1) + String(n).slice(1), zone: 0 };
    },
  },
};
export const SYSTEM_IDS = Object.keys(SYSTEMS) as SystemId[];
