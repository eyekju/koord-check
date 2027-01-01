import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import './style.css';
import {
  choices, commonGmm, distance, format, formatDistance, freeLetter, fromLatLon, layout, maxDigit, MAX_VARS,
  parse, points, setSlot, slotName, solve, usedVars, type Coord, type Point,
} from './coords';
import { compile } from './formula';
import { LAYERS, tileLayer } from './layers';
import { boxOf, groups, load as loadFeatures } from './overpass';
import { addDistance, rankBest, rate, TIGHT, type Level, type Rating } from './rate';
import { COLOR, icon, shape } from './shape';
import { strip } from './strip';
import { SYSTEM_IDS, SYSTEMS, type LatLon, type SystemId } from './systems';
import { biotope, steepness } from './terrain';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const make = (tag: string, text = '', cls = '') => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const button = (text: string, onClick: () => void, cls = '') => {
  const b = make('button', text, cls) as HTMLButtonElement;
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};

// ---------- Zustand ----------

interface Fix { lat: number; lon: number; accuracy: number }
const KEY = 'koord-check-1';
const START = { lat: 46.95, lon: 7.4333333 };
let coord: Coord = fromLatLon('gmm', START)!;
let slot = SYSTEMS.gmm.first;
let layer = 0;
let fix: Fix | null = null;
/** Ein Punkt heisst in jedem System gleich: nach seinem Ort. */
const keyOf = (p: LatLon) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
/** Von Hand gesetzt: passt, abgesucht oder ausgeblendet. */
type Mark = 'fits' | 'searched' | 'hidden';
let marks: Record<string, Mark> = {};
/** Variable, für die gerade die Lösung gewählt wird. */
let solving = '';

function load(): void {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!s) return;
    // Über setSlot prüfen, damit ein kaputter Speicher die App nicht lahmlegt.
    // Frühere Fassungen kannten nur GMM.
    const c: Coord = { ...s.coord, sys: s.coord.sys ?? 'gmm', zone: s.coord.zone ?? 0 };
    if (SYSTEMS[c.sys]?.places.flat().length === c.slots.length) coord = setSlot(c, 0, c.slots[0]) ?? coord;
    slot = SYSTEMS[coord.sys].first;
    if (LAYERS[s.layer]) layer = s.layer;
    for (const [k, v] of Object.entries(s.marks ?? {})) {
      if (v !== 'fits' && v !== 'searched' && v !== 'hidden') continue;
      const old = /^([NS])([EW])(\d{15})$/.exec(k); // frühere Schlüssel: GMM-Ziffern
      const p = old && points({ sys: 'gmm', zone: 0, ns: old[1] as 'N', ew: old[2] as 'E', slots: [...old[3]], vars: {} })[0];
      marks[p ? keyOf(p) : k] = v;
    }
  } catch { /* ohne Speicher starten */ }
}
function save(): void {
  try { localStorage.setItem(KEY, JSON.stringify({ coord, layer, marks })); } catch { /* privat surfen */ }
}

let toastTimer = 0;
function toast(text: string): void {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, 5000);
}

// ---------- Ändern und rückgängig machen ----------

const past: { coord: Coord; marks: Record<string, Mark> }[] = [];
let lastTag = '';
let lastTime = 0;

/** Jede Änderung läuft hier durch. Gleiche tags kurz nacheinander (ein Ziehen) sind ein Schritt. */
function update(next: Coord, tag = '', nextMarks = marks): void {
  const now = Date.now();
  if (!tag || tag !== lastTag || now - lastTime > 800) past.push({ coord, marks });
  if (past.length > 50) past.shift();
  lastTag = tag;
  lastTime = now;
  coord = next;
  marks = nextMarks;
  save();
  closeConfirm();
  paintUndo();
}

function undo(): void {
  const old = past.pop();
  if (!old) return;
  lastTag = '';
  ({ coord, marks } = old);
  solving = '';
  save();
  closeConfirm();
  paintUndo();
  renderView();
}

function paintUndo(): void {
  document.querySelectorAll<HTMLButtonElement>('.undo').forEach((b) => { b.disabled = past.length === 0; });
}

const closeConfirm = (): void => { $('confirm').hidden = true; };

/** Bleibt stehen, bis man sich entscheidet. Weiterarbeiten gilt als Annehmen. */
function confirmChange(text: string): void {
  const c = $('confirm');
  const row = make('div', '', 'two');
  row.append(button('Rückgängig', undo), button('Annehmen', () => { closeConfirm(); keepVisible(); }, 'primary'));
  c.replaceChildren(make('p', text), row);
  c.hidden = false;
  if ($('result').hidden) $('input').insertBefore(c, $('foot'));
  else { $('bar').prepend(c); keepVisible(); }
}

/** Ersetzt die ganze Koordinate und fragt nach. */
function replace(next: Coord, message: string, nextMarks = marks): void {
  update(next, '', nextMarks);
  solving = '';
  renderView();
  confirmChange(message);
}

function renderView(): void {
  if ($('result').hidden) { renderInput(); return; }
  if (!usedVars(coord.slots).includes(openVar)) openVar = '';
  refresh();
  renderBar();
}

// ---------- Eingabe ----------

function renderSign(): void {
  const cell = (i: number) => {
    const t = coord.slots[i];
    const single = t.length === 1;
    const b = button(single ? t : `ƒ${compile(t)?.vars.join('') ?? ''}`, () => { slot = i; renderInput(); },
      /^\d$/.test(t) ? '' : single ? 'open' : 'open calc');
    b.setAttribute('aria-label', `${slotName(i, coord)}: ${t}`);
    b.setAttribute('aria-pressed', String(i === slot));
    return b;
  };
  const hemi = (text: string, flipped: Partial<Coord>) => {
    const b = button(text, () => { update({ ...coord, ...flipped }); renderInput(); }, 'hemi');
    b.setAttribute('aria-label', `Himmelsrichtung ${text}, antippen zum Wechseln`);
    return b;
  };
  const list = points(coord);
  const lat = list[0]?.lat ?? (coord.ns === 'S' ? -1 : 47);
  const { rows } = SYSTEMS[coord.sys];
  for (const row of [0, 1] as const) {
    const parts = layout(coord, row, lat).map((x, i) => {
      if (typeof x === 'number') return cell(x);
      const kind = rows[row][i];
      if (kind === 'n') return hemi(x, { ns: x === 'N' ? 'S' : 'N' });
      if (kind === 'e') return hemi(x, { ew: x === 'E' ? 'W' : 'E' });
      if (kind === 'z') {
        const b = button(x, () => openPaste(asText(lat)), 'hemi');
        b.setAttribute('aria-label', `UTM-Zone ${x}, antippen zum Ändern`);
        return b;
      }
      return make('span', x, /[EN]/.test(x) ? 'axis' : '');
    });
    // Leerzeichen zwischen den Stellen macht der Abstand, nicht der Text.
    $(row === 0 ? 'row1' : 'row2').replaceChildren(...parts.filter((e) => e.textContent !== ' '));
  }
  $('sign').className = `sign ${coord.sys}`;
  $<HTMLSelectElement>('format').value = coord.sys;
  $('extra').textContent = coord.sys === 'gmm' || !list.length ? '' : `GMM ${commonGmm(list)}`;
}

/** Die ganze Eingabe als Text, den «Einfügen» wieder lesen kann. */
const asText = (lat: number) => format(coord, coord.slots.map((t) => (t.length > 1 ? `(${t})` : t)), lat).join('\n');

/** Was vor dem Wechsel stand, solange danach nichts geändert wurde. So gehen Variablen beim Hin und Zurück nicht verloren. */
let kept: Partial<Record<SystemId, Coord>> = {};
let switched: Coord | null = null;

function setSystem(sys: SystemId): void {
  if (coord !== switched) kept = {};
  const list = points(coord);
  const next = kept[sys] ?? (list.length ? fromLatLon(sys, list[Math.floor(list.length / 2)]) : null);
  if (!next) {
    toast(list.length === 0 ? 'Zuerst die Koordinate korrigieren, so gibt es keinen gültigen Punkt'
      : `${SYSTEMS[sys].name} gilt an diesem Ort nicht`);
    renderSign();
    return;
  }
  const before = coord;
  const lost = usedVars(before.slots).length > 0 && !kept[sys];
  kept[before.sys] = before;
  switched = next;
  slot = SYSTEMS[sys].first;
  if (lost) {
    replace(next, `Variablen gelten nur in ${SYSTEMS[before.sys].name}. Hier steht jetzt ein Punkt aus der Mitte, setze die offenen Stellen neu.`);
    return;
  }
  update(next);
  solving = '';
  renderInput();
}

function change(i: number, text: string): boolean {
  const next = setSlot(coord, i, text);
  if (!next) {
    toast(compile(text) ? `Höchstens ${MAX_VARS} verschiedene Variablen` : 'Diese Rechnung kann ich nicht lesen');
    return false;
  }
  update(next);
  return true;
}

function renderEditor(): void {
  const now = coord.slots[slot];
  const keys = make('div', '', 'keys');
  for (let d = 0; d <= maxDigit(coord, slot); d++) {
    const b = button(String(d), () => {
      if (!change(slot, String(d))) return;
      if (slot < coord.slots.length - 1) slot++; // zügig durchtippen
      renderInput();
    });
    b.setAttribute('aria-pressed', String(now === String(d)));
    keys.append(b);
  }
  const used = usedVars(coord.slots);
  const row = make('div', '', 'choice');
  const names = used.length < MAX_VARS ? [...used, freeLetter(coord)] : used;
  for (const n of names) {
    const b = button(used.includes(n) ? n : `Offen (${n})`, () => { if (change(slot, n)) renderInput(); });
    b.setAttribute('aria-pressed', String(now === n));
    if (used.includes(n)) b.setAttribute('aria-label', `Variable ${n}`);
    row.append(b);
  }
  const calc = button('Rechnung', () => { more.hidden = false; input.focus(); });
  calc.setAttribute('aria-pressed', String(now.length > 1));
  row.append(calc);
  const form = make('form', '', 'calcrow') as HTMLFormElement;
  const input = make('input') as HTMLInputElement;
  input.id = 'calc';
  input.placeholder = 'Rechnung, z. B. A+3';
  input.autocomplete = 'off';
  input.autocapitalize = 'characters';
  input.setAttribute('aria-label', 'Rechnung für diese Stelle');
  input.value = now.length > 1 ? now : '';
  const ok = make('button', 'Setzen') as HTMLButtonElement;
  form.append(input, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.value.trim() && change(slot, input.value)) renderInput();
  });
  const more = make('div');
  more.hidden = now.length === 1;
  more.append(form, make('p', 'Bekannte Werte als Zahl einsetzen, nur die fehlende Variable als Buchstabe.', 'hint'));
  $('editor').replaceChildren(make('h2', slotName(slot, coord)), keys, row, more);
}

/** Ziffer antippen: Die Variable verschwindet und ihr Wert steht fest in der Koordinate. */
function solveRow(n: string, all: number[]): HTMLElement[] {
  const head = make('div', '', 'varhead');
  head.append(make('h2', `Welche Ziffer ist ${n}?`), button('Abbrechen', () => { solving = ''; renderVars(); }));
  const keys = make('div', '', 'keys');
  keys.append(...all.map((d) => button(String(d), () => {
    const next = solve(coord, n, d);
    if (!next) { toast(`Mit ${n} = ${d} ergibt eine Rechnung keine gültige Ziffer`); return; }
    replace(next, `${n} = ${d} eingesetzt`);
  })));
  return [head, keys];
}

function renderVars(): void {
  const box = $('vars');
  box.replaceChildren();
  for (const n of usedVars(coord.slots)) {
    const all = choices(coord, n);
    const set = (v: number[], tag = '') => update({ ...coord, vars: { ...coord.vars, [n]: v } }, tag);
    const head = make('div', '', 'varhead');
    const range = make('span', summary(coord.vars[n]), 'range');
    head.append(make('h2', `Variable ${n}`), range,
      button('Alle', () => { set(all); renderVars(); renderShow(); }),
      button('Keine', () => { set([]); renderVars(); renderShow(); }));
    if (solving === n) { box.append(...solveRow(n, all)); continue; }
    const s = button('Lösung', () => { solving = n; renderVars(); });
    s.setAttribute('aria-label', `Lösung für ${n} einsetzen`);
    head.append(s);
    box.append(head, strip(all, coord.vars[n], `Mögliche Ziffern für ${n}`, (v) => { set(v, n); range.textContent = summary(v); renderShow(); }));
  }
  if (box.childElementCount) box.append(make('p', 'Antippen für einzelne Ziffern, ziehen für von–bis.', 'hint'));
}

function renderShow(): void {
  const n = points(coord).length;
  const b = $<HTMLButtonElement>('show');
  b.disabled = n === 0;
  b.textContent = n === 0 ? 'Keine gültigen Punkte' : n === 1 ? '1 Punkt zeigen' : `${n} Punkte zeigen`;
}

function renderInput(): void {
  renderSign();
  renderEditor();
  renderVars();
  renderShow();
}

// ---------- Standort ----------

function locate(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Dieser Browser kennt keinen Standort')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(
        e.code === e.PERMISSION_DENIED ? 'Standort ist nicht erlaubt. Bitte in den Browser-Einstellungen freigeben.'
          : 'Kein Standort gefunden. Unter freiem Himmel nochmals versuchen.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  });
}

async function withLocation(b: HTMLButtonElement, done: (f: Fix) => void): Promise<void> {
  const label = b.querySelector('span'); // auf der Karte nur ein Symbol
  const text = label?.textContent ?? '';
  b.disabled = true;
  b.setAttribute('aria-busy', 'true');
  if (label) label.textContent = 'Suche …';
  try { fix = await locate(); done(fix); } catch (e) { toast((e as Error).message); }
  if (label) label.textContent = text;
  b.removeAttribute('aria-busy');
  b.disabled = false;
}

$('reset').addEventListener('click', () => { slot = SYSTEMS[coord.sys].first; replace(fromLatLon(coord.sys, START)!, 'Eingabe zurückgesetzt', {}); });

/** Im gewählten System, ausserhalb seines Gebiets in GMM. */
const inSystem = (p: LatLon): Coord => fromLatLon(coord.sys, p) ?? fromLatLon('gmm', p)!;

$('locate').addEventListener('click', () => withLocation($('locate'), (f) =>
  replace(inSystem(f), `Standort übernommen, auf ${Math.round(f.accuracy)} m genau`)));

// ---------- Einfügen ----------

const box = $<HTMLDialogElement>('pastebox');
const area = $<HTMLTextAreaElement>('pastetext');
function openPaste(text: string): void {
  $('pasteerror').textContent = '';
  area.value = text;
  box.showModal();
  area.focus();
}
$('paste').addEventListener('click', () => openPaste(''));
$('pasteok').addEventListener('click', () => {
  const c = parse(area.value);
  if (!c) {
    $('pasteerror').textContent = `Das kann ich nicht als Koordinate lesen. Beispiel: N 47° 12.3A5 E 008° 32.123, höchstens ${MAX_VARS} Variablen.`;
    return;
  }
  box.close();
  // Mit Variablen zählt das System, in dem sie geschrieben sind.
  const open = usedVars(c.slots).length > 0;
  const next = open || c.sys === coord.sys ? c : inSystem(points(c)[0]);
  if (next.sys !== coord.sys) slot = SYSTEMS[next.sys].first;
  replace(next, next.sys === coord.sys ? 'Koordinate übernommen' : `Koordinate übernommen, Eingabe jetzt in ${SYSTEMS[next.sys].name}`);
});

// ---------- Karte ----------

let map: L.Map | null = null;
let tiles: L.TileLayer | null = null;
// Rechts oben liegen Knöpfe: dort soll kein Punkt verschwinden.
const FIT: L.FitBoundsOptions = { paddingTopLeft: [32, 48], paddingBottomRight: [112, 48], maxZoom: 20 };
const dots = L.layerGroup();
const here = L.layerGroup();
let found: Point[] = [];
let chosen: Point | null = null;
let openVar = '';

// ---------- Bewertung ----------

let ratings = new Map<string, Omit<Rating, 'rank'>>();
let rateState: 'busy' | 'done' | 'failed' | 'far' = 'busy';
let running: AbortController | null = null;
let rateTimer = 0;
const markOf = (p: Point): Mark | undefined => marks[keyOf(p)];
/** Rechnung plus eigene Korrektur. */
function ratingOf(p: Point): Omit<Rating, 'rank'> | null {
  const r = ratings.get(keyOf(p)) ?? null;
  return markOf(p) === 'fits' ? { score: (r?.score ?? 0) + 20, level: 'good', reasons: ['von dir bestätigt'] } : r;
}
const levelOf = (p: Point): Level => ratingOf(p)?.level ?? 'none';
/** Ausgeblendetes und Abgesuchtes zählt nicht mit, der nächstbeste Punkt rückt nach. */
const ranks = (): number[] => rankBest(found.map((p) => (markOf(p) === 'hidden' || markOf(p) === 'searched' ? null : ratingOf(p))), spread(found)).map((r) => r.rank);

function setMark(p: Point, m: Mark): void {
  const k = keyOf(p);
  const next = { ...marks };
  if (next[k] === m) delete next[k]; else next[k] = m;
  update(coord, '', next);
  if (next[k] === 'hidden') chosen = null;
  drawDots();
  renderDetail();
}
const spread = (list: Point[]) => { const b = boxOf(list, 0); return distance({ lat: b.s, lon: b.w }, { lat: b.n, lon: b.e }); };

/** Kurz warten, damit ein Ziehen über die Ziffern nicht viele Abfragen auslöst. */
function startRating(wait = 0): void {
  clearTimeout(rateTimer);
  running?.abort();
  if (found.length === 0) return;
  rateState = 'busy';
  rateTimer = window.setTimeout(runRating, wait);
}

async function runRating(): Promise<void> {
  const mine = new AbortController();
  running = mine;
  const all = found;
  const parts = groups(all, fix);
  if (parts.length === 0) {
    rateState = 'far';
    ratings.clear();
    drawDots();
    renderDetail();
    return;
  }
  try {
    const rated = (p: Point) => parts.length === 1 || parts.some((g) => g.includes(p));
    const [features, steep, nature] = await Promise.all([
      loadFeatures(parts, mine.signal),
      Promise.all(all.map((p) => (rated(p) ? steepness(p) : 'unknown' as const))),
      Promise.all(all.map((p) => (rated(p) ? biotope(p) : 'out' as const))),
    ]);
    if (mine.signal.aborted) return;
    const covered = new Set(parts.flat());
    const far = fix ? all.map((p) => distance(fix!, p)) : [];
    const nearest = Math.min(...far);
    const list = all.map((p, i) => {
      if (!covered.has(p)) return null;
      const r = rate(p, features, steep[i], nature[i]);
      return fix ? addDistance(r, far[i], nearest) : r;
    });
    ratings = new Map(list.flatMap((r, i) => (r ? [[keyOf(all[i]), r] as const] : [])));
    rateState = 'done';
  } catch {
    if (mine.signal.aborted) return;
    rateState = 'failed';
  }
  drawDots();
  renderDetail();
}


function setLayer(i: number): void {
  layer = i;
  save();
  tiles?.remove();
  let warned = false;
  tiles = tileLayer(LAYERS[i]).addTo(map!);
  tiles.on('tileerror', () => {
    if (warned) return;
    warned = true;
    toast(`${LAYERS[i].name} lädt hier nicht vollständig. Andere Karte oder Netz prüfen.`);
  });
}

/** So gross wie möglich, ohne dass sich Nachbarn ganz verdecken. */
function dotSize(): number {
  if (!map || map.getZoom() === undefined || found.length < 2) return 8;
  const at = found.map((p) => map!.latLngToLayerPoint([p.lat, p.lon]));
  const gaps = at.map((a) => Math.min(...at.map((b) => (a === b ? Infinity : Math.hypot(a.x - b.x, a.y - b.y)))));
  const middle = gaps.sort((x, y) => x - y)[gaps.length >> 1];
  return Math.max(3.5, Math.min(8, middle * 0.34));
}

function drawDots(): void {
  dots.clearLayers();
  const size = dotSize();
  // Gute Treffer zuletzt zeichnen, damit sie bei engen Punkten oben liegen.
  const order: Level[] = ['none', 'bad', 'ok', 'good'];
  for (const p of [...found].sort((x, y) => order.indexOf(levelOf(x)) - order.indexOf(levelOf(y)))) {
    const mark = markOf(p);
    if (mark === 'hidden') continue;
    if (mark === 'searched') {
      shape([p.lat, p.lon], size * 0.8, 'none', '#fff').addTo(dots);
      continue;
    }
    const level = levelOf(p);
    shape([p.lat, p.lon], size * (level === 'good' ? 1.15 : 1), level).addTo(dots);
  }
  if (chosen) {
    // Ring um den gewählten Punkt, sein Zeichen bleibt sichtbar.
    for (const [color, weight] of [['#fff', 7], ['#10241b', 3.5]] as [string, number][]) {
      L.circleMarker([chosen.lat, chosen.lon], { radius: 24, color, weight, fill: false, interactive: false }).addTo(dots);
    }
  }
  const order3 = ranks();
  for (const [i, p] of found.entries()) {
    const rank = order3[i];
    if (!rank) continue;
    const number = L.divIcon({ className: `rank ${levelOf(p)}`, html: String(rank), iconSize: [26, 26] });
    L.marker([p.lat, p.lon], { icon: number, interactive: false, keyboard: false }).addTo(dots);
  }
}

function drawHere(): void {
  here.clearLayers();
  if (!fix) return;
  L.circle([fix.lat, fix.lon], { radius: fix.accuracy, color: '#0a58ca', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(here);
  L.circleMarker([fix.lat, fix.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#0a58ca', fillOpacity: 1, interactive: false }).addTo(here);
}

const WORD: Record<Level, string> = { good: 'passt gut', ok: 'möglich', bad: 'unwahrscheinlich', none: 'nicht bewertet' };

function legend(level: Level, text: string, fill = COLOR[level]): HTMLElement {
  const e = make('span', '', 'level');
  e.append(icon(level, fill), text);
  return e;
}

/** Erklärt die Nummern auf der Karte. */
function rankLegend(): HTMLElement[] {
  const all = ranks();
  const top = found.flatMap((p, i) => (all[i] ? [{ rank: all[i], level: levelOf(p) }] : [])).sort((a, b) => a.rank - b.rank);
  if (!top.length) return [];
  const e = make('span', '', 'level ranks');
  e.append(...top.map((t) => make('span', String(t.rank), `rank ${t.level}`)), top.length === 1 ? 'bester Treffer' : 'beste Treffer, 1 zuerst prüfen');
  return [e];
}

function why(r: Omit<Rating, 'rank'>): HTMLElement {
  const e = make('div', '', 'why');
  e.append(legend(r.level, `${WORD[r.level]}: ${r.reasons.join(', ')}`));
  return e;
}

function retry(): HTMLElement {
  const e = make('div', '', 'why');
  e.append(make('span', 'Bewertung nicht erreichbar. '), button('Nochmals', () => { startRating(); renderDetail(); }));
  return e;
}

/** Zeile unter der Anzahl: Legende mit Anzahl je Farbe oder der Stand der Abfrage. */
function rateInfo(): HTMLElement[] {
  if (found.length === 0) return [make('span', 'Mit diesen Ziffern gibt es keinen Punkt')];
  if (rateState === 'busy') return [make('span', 'Wege und Gelände laden …')];
  if (rateState === 'failed') return [retry()];
  if (rateState === 'far') return [make('span', fix ? 'Zu weit verstreut für eine Bewertung' : 'Weit verstreut: Standort-Knopf antippen, dann bewerte ich die nächsten')];
  const box = make('div', '', 'levels');
  for (const l of ['good', 'ok', 'bad', 'none'] as Level[]) {
    const n = found.filter((p) => levelOf(p) === l && markOf(p) !== 'hidden' && markOf(p) !== 'searched').length;
    if (n) box.append(legend(l, `${n} ${WORD[l]}`));
  }
  const searched = found.filter((p) => markOf(p) === 'searched').length;
  if (searched) {
    box.append(legend('none', `${searched} abgesucht`, '#fff'));
  }
  const tight = found.length > 3 && spread(found) < TIGHT;
  box.append(...rankLegend());
  return tight ? [box, make('span', 'Alles so nah beisammen, dass du vor Ort suchen musst')] : [box];
}

function renderDetail(): void {
  fillDetail();
  keepVisible();
}

/** Die Leiste kann wachsen: Der gewählte Punkt darf nicht dahinter verschwinden. */
function keepVisible(): void {
  map?.invalidateSize({ pan: false });
  if (chosen && map?.getZoom() !== undefined) map.panInside([chosen.lat, chosen.lon], { padding: [30, 40], animate: false });
}

function showHidden(): void {
  const next = { ...marks };
  for (const p of found) if (markOf(p) === 'hidden') delete next[keyOf(p)];
  update(coord, '', next);
  drawDots();
  renderDetail();
}

function fillDetail(): void {
  const d = $('bardetail');
  if (!chosen) {
    d.replaceChildren(make('b', found.length === 1 ? '1 möglicher Punkt' : `${found.length} mögliche Punkte`), ...rateInfo());
    const hidden = found.filter((p) => markOf(p) === 'hidden').length;
    if (hidden) d.prepend(button(`Ausgeblendete (${hidden})`, showHidden, 'aside'));
    return;
  }
  const r = ratingOf(chosen);
  const mark = markOf(chosen);
  const info = [Object.entries(chosen.from[0]).map(([k, v]) => `${k}=${v}`).join(', ')];
  if (chosen.from.length > 1) info[0] += ` (und ${chosen.from.length - 1} weitere Varianten)`;
  if (fix) info.push(`${formatDistance(distance(fix, chosen))} von dir`);
  d.replaceChildren(make('b', format(coord, chosen.digits, chosen.lat).join(' ')), ...(coord.sys === 'gmm' ? [] : [make('span', `GMM ${commonGmm([chosen])}`, 'extra')]), make('span', info.filter(Boolean).join(' · ')));
  if (mark === 'searched') d.append(make('div', 'Abgesucht, nichts gefunden', 'why'));
  else if (mark !== 'fits' && rateState === 'busy') d.append(make('span', 'Wege und Gelände laden …', 'why'));
  else if (mark !== 'fits' && rateState === 'failed') d.append(retry());
  else if (r && r.level !== 'none') {
    const rank = ranks()[found.indexOf(chosen)];
    d.append(why(r));
    if (rank) d.append(make('span', `Nummer ${rank} der besten Treffer`, 'why'));
  }
  if (usedVars(coord.slots).length === 0) return;
  const point = chosen;
  const row = make('div', '', 'marks');
  for (const [m, text] of [['fits', 'Passt'], ['searched', 'Abgesucht'], ['hidden', 'Ausblenden']] as [Mark, string][]) {
    const b = button(text, () => setMark(point, m));
    if (m !== 'hidden') b.setAttribute('aria-pressed', String(mark === m));
    row.append(b);
  }
  d.append(row);
  const { digits } = chosen;
  d.prepend(button('Lösung', () => {
    replace({ ...coord, slots: digits.map(String), vars: {} }, 'Lösung übernommen, Variablen entfernt');
  }, 'take'));
}

const summary = (v: number[]): string => {
  if (v.length === 0) return 'keine';
  const run = v.length > 2 && v[v.length - 1] - v[0] === v.length - 1;
  return run ? `${v[0]} bis ${v[v.length - 1]}` : v.length > 4 ? `${v.length} Ziffern` : v.join(', ');
};

function renderChips(): void {
  const list = [button('Eingabe', () => history.back())];
  for (const n of usedVars(coord.slots)) {
    const b = button(`${n}: ${summary(coord.vars[n])}`, () => { openVar = openVar === n ? '' : n; renderBar(); });
    b.setAttribute('aria-expanded', String(openVar === n));
    list.push(b);
  }
  $('chips').replaceChildren(...list);
}

function renderBar(): void {
  renderDetail();
  renderChips();
  $('barstrip').replaceChildren(...(openVar
    ? [strip(choices(coord, openVar), coord.vars[openVar], `Mögliche Ziffern für ${openVar}`, (v) => {
      update({ ...coord, vars: { ...coord.vars, [openVar]: v } }, openVar);
      refresh();
    })] : []));
  map?.invalidateSize();
}

/** Punkte neu rechnen, der gewählte bleibt gewählt, solange es ihn noch gibt. */
function refresh(): void {
  const key = chosen && keyOf(chosen);
  found = points(coord);
  chosen = found.find((p) => keyOf(p) === key) ?? (found.length === 1 ? found[0] : null);
  startRating(600);
  drawDots();
  renderDetail();
  renderChips();
}

function showMap(): void {
  closeConfirm();
  ($('input')).hidden = true;
  ($('result')).hidden = false;
  if (!map) {
    map = L.map('map', { preferCanvas: true, zoomControl: false, zoomSnap: 0.5 });
    map.attributionControl.setPrefix(false);
    L.control.scale({ imperial: false, position: 'topleft' }).addTo(map);
    here.addTo(map);
    dots.addTo(map);
    // Die Punkte liegen oft eng: den nächsten zum Finger nehmen statt genau zu treffen.
    map.on('zoomend', drawDots);
    map.on('click', (e) => {
      $('layerlist').hidden = true;
      $('layers').setAttribute('aria-expanded', 'false');
      let best: Point | null = null;
      let near = 28;
      for (const p of found) {
        if (markOf(p) === 'hidden') continue;
        const d = map!.latLngToContainerPoint([p.lat, p.lon]).distanceTo(e.containerPoint);
        if (d < near) { near = d; best = p; }
      }
      chosen = best;
      drawDots();
      renderDetail();
    });
  }
  chosen = null;
  openVar = '';
  ratings.clear();
  refresh();
  startRating();
  renderBar();
  const bounds = L.latLngBounds(found.map((p) => [p.lat, p.lon]));
  map.fitBounds(bounds, { ...FIT, animate: false, ...(found.length === 1 ? { maxZoom: 17 } : {}) });
  setLayer(layer);
  drawHere();
}

function showInput(): void {
  closeConfirm();
  ($('result')).hidden = true;
  ($('input')).hidden = false;
  renderInput();
}

$('show').addEventListener('click', () => { history.pushState({ map: true }, ''); showMap(); });
// Die Zurück-Geste des Handys führt von der Karte zur Eingabe.
window.addEventListener('popstate', () => { if (!$('result').hidden) showInput(); });

$('layers').addEventListener('click', () => {
  const list = $('layerlist');
  list.replaceChildren(...LAYERS.map((d, i) => {
    const b = button(d.name, () => { setLayer(i); list.hidden = true; $('layers').setAttribute('aria-expanded', 'false'); });
    b.setAttribute('aria-pressed', String(i === layer));
    return b;
  }));
  list.hidden = !list.hidden;
  $('layers').setAttribute('aria-expanded', String(!list.hidden));
});

$('me').addEventListener('click', () => withLocation($('me'), (f) => {
  drawHere();
  startRating(); // Die Distanz zählt mit
  renderDetail();
  const b = L.latLngBounds([[f.lat, f.lon]]);
  found.forEach((p) => b.extend([p.lat, p.lon]));
  map!.fitBounds(b, FIT);
}));

document.querySelectorAll('.undo').forEach((b) => b.addEventListener('click', undo));

const pick = $<HTMLSelectElement>('format');
pick.append(...SYSTEM_IDS.map((id) => new Option(SYSTEMS[id].name, id)));
pick.addEventListener('change', () => setSystem(pick.value as SystemId));

load();
paintUndo();
renderInput();
