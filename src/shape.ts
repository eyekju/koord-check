// Zeichen auf der Karte: Form und Farbe sagen dasselbe, der doppelte Rand hebt sie von jeder Karte ab.
import L from 'leaflet';
import type { Level } from './rate';

export const COLOR: Record<Level, string> = { good: '#178f43', ok: '#ffc21a', bad: '#d3262f', none: '#333' };
const DARK = '#10241b';

/** Ecken im Einheitskreis, null ist ein Kreis. */
const outline = (level: Level): [number, number][] | null => {
  if (level === 'ok') return [[0, -1.2], [1.2, 0], [0, 1.2], [-1.2, 0]];
  if (level !== 'bad') return null;
  const a = 0.95, b = 0.5, c = a - b;
  return [[0, -c], [b, -a], [a, -b], [c, 0], [a, b], [b, a], [0, c], [-b, a], [-a, b], [-c, 0], [-a, -b], [-b, -a]];
};

/** Zeichnet Form, weissen Ring und dunklen Rand um einen Punkt. */
function draw(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, level: Level, fill: string): void {
  const white = Math.max(1.2, Math.min(2.5, r * 0.3)), dark = Math.min(1.5, white * 0.8);
  const pts = outline(level);
  ctx.beginPath();
  if (pts) pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * r, y + py * r) : ctx.moveTo(x + px * r, y + py * r)));
  else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.lineJoin = 'round';
  for (const [color, width] of [[DARK, 2 * (white + dark)], ['#fff', 2 * white]] as [string, number][]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.fillStyle = fill;
  ctx.fill();
}

/** Ein Punkt auf der Leinwand von Leaflet, gleich gross in jeder Zoomstufe. */
const Shape = L.CircleMarker.extend({
  _updatePath(this: any) {
    const ctx = this._renderer?._ctx as CanvasRenderingContext2D | undefined;
    if (!ctx || !this._renderer._drawing || this._empty()) return;
    ctx.save();
    ctx.globalAlpha = 1;
    draw(ctx, this._point.x, this._point.y, this._radius, this.options.level, this.options.fillColor);
    ctx.restore();
  },
}) as unknown as new (at: L.LatLngTuple, o: L.CircleMarkerOptions & { level: Level }) => L.CircleMarker;

// weight hält beim Neuzeichnen Platz für Ränder und Spitzen frei.
export const shape = (at: L.LatLngTuple, radius: number, level: Level, fill = COLOR[level]): L.CircleMarker =>
  new Shape(at, { radius, level, fillColor: fill, weight: 12, interactive: false });

/** Dasselbe Zeichen für die Legende. */
export function icon(level: Level, fill = COLOR[level]): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 54;
  c.setAttribute('aria-hidden', 'true');
  const ctx = c.getContext('2d')!;
  ctx.scale(3, 3);
  draw(ctx, 9, 9, 5, level, fill);
  return c;
}
