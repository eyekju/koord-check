// Steilheit aus Kartenkacheln: in der Schweiz die Hangneigungsklassen von swisstopo,
// sonst das weltweite Höhenmodell (Terrarium), das nur grobe Hänge erkennt.
import { around, zoneOf, type LatLon, type Steep, type Zone } from './rate';

const SWISS = (z: number, x: number, y: number) =>
  `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.hangneigung-ueber_30/default/current/3857/${z}/${x}/${y}.png`;
const WORLD = (z: number, x: number, y: number) =>
  `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${z}/${x}/${y}.png`;

const cache = new Map<string, Promise<ImageData | null>>();

function pixels(url: string): Promise<ImageData | null> {
  let hit = cache.get(url);
  if (!hit) {
    hit = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        resolve(g.getImageData(0, 0, 256, 256));
      };
      img.onerror = () => { cache.delete(url); resolve(null); };
      img.src = url;
    });
    cache.set(url, hit);
  }
  return hit;
}

function locate(p: LatLon, z: number) {
  const n = 2 ** z;
  const r = (p.lat * Math.PI) / 180;
  const x = ((p.lon + 180) / 360) * n;
  const y = ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n;
  return { x: Math.floor(x), y: Math.floor(y), px: Math.floor((x % 1) * 256), py: Math.floor((y % 1) * 256) };
}

// Farben der Klassen ab 30, 35, 40, 45 und 50 Grad.
const CLASSES: [number, number, number, Steep][] = [
  [242, 229, 10, 'flat'], [244, 111, 36, 'steep'], [222, 5, 91, 'sheer'], [200, 137, 187, 'sheer'], [75, 75, 75, 'cliff'],
];

const inSwissBox = (p: LatLon) => p.lat > 45.8 && p.lat < 47.82 && p.lon > 5.94 && p.lon < 10.5;

async function swiss(p: LatLon): Promise<Steep | null> {
  const t = locate(p, 16);
  const d = await pixels(SWISS(16, t.x, t.y));
  if (!d) return null;
  const i = (t.py * 256 + t.px) * 4;
  const [r, g, b, a] = d.data.slice(i, i + 4);
  if (a < 128) return 'flat';
  return CLASSES.find((c) => Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b) < 40)?.[3] ?? null;
}

async function world(p: LatLon): Promise<Steep> {
  const z = 14;
  const t = locate(p, z);
  const d = await pixels(WORLD(z, t.x, t.y));
  if (!d) return 'unknown';
  const h = (x: number, y: number) => {
    const i = (y * 256 + x) * 4;
    return d.data[i] * 256 + d.data[i + 1] + d.data[i + 2] / 256 - 32768;
  };
  // Am Kachelrand einen Punkt nach innen rücken statt Nachbarkacheln zu laden.
  const x = Math.min(253, Math.max(2, t.px));
  const y = Math.min(253, Math.max(2, t.py));
  const m = (156543.03 * Math.cos((p.lat * Math.PI) / 180)) / 2 ** z;
  const s = (Math.atan(Math.hypot((h(x + 2, y) - h(x - 2, y)) / (4 * m), (h(x, y + 2) - h(x, y - 2)) / (4 * m))) * 180) / Math.PI;
  return s > 50 ? 'cliff' : s > 40 ? 'sheer' : s > 35 ? 'steep' : 'flat';
}

export async function steepness(p: LatLon): Promise<Steep> {
  return (inSwissBox(p) ? await swiss(p) : null) ?? world(p);
}

// Moore und Auen von nationaler Bedeutung: In OpenStreetMap fehlen viele davon.
const BIOTOPES = ['flachmoore', 'hochmoore', 'auen'];
const BIOTOPE = (name: string, x: number, y: number) =>
  `https://wmts.geo.admin.ch/1.0.0/ch.bafu.bundesinventare-${name}/default/current/3857/16/${x}/${y}.png`;

export async function biotope(p: LatLon): Promise<Zone> {
  if (!inSwissBox(p)) return 'out';
  const hits = await Promise.all(around(p).map(async (s) => {
    const t = locate(s, 16);
    const all = await Promise.all(BIOTOPES.map((b) => pixels(BIOTOPE(b, t.x, t.y))));
    return all.some((d) => d !== null && d.data[(t.py * 256 + t.px) * 4 + 3] >= 128);
  }));
  return zoneOf(hits);
}
