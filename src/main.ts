import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import './style.css';
import {
  blockAt, choices, combos, commonGmm, distance, dropBlock, format, formatDistance, freeLetter, fromLatLon, fromTyped, isDigitVar, layout,
  MAX_COMBOS, maxDigit, misfit, near, notes, parse, points, restore, setBlock, setSlot, show, slotName, solve, usedVars, type Block, type Coord, type Point,
} from './coords';
import { compile, whole } from './formula';
import { setupMenu } from './help';
import { setupInstall } from './install';
import { LAYERS, tileLayer } from './layers';
import { blockRange, fits, inside, outside, varRange, type Circle, type Fit } from './limit';
import { boxOf, groups, load as loadFeatures } from './overpass';
import { addDistance, rankBest, rate, TIGHT, type Level, type Rating } from './rate';
import { dropSave, findSave, putSave, saves } from './saves';
import { COLOR, icon, shape } from './shape';
import { strip } from './strip';
import { SYSTEM_IDS, SYSTEMS, type Frame, type LatLon, type SystemId } from './systems';
import { biotope, steepness } from './terrain';
import { ANY_VALUE, MAX_CHIPS, spans, summary, valueList } from './values';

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
/** Einzelne Stellen ausprobieren oder Rechnungen hinterlegen. */
type Mode = 'vars' | 'calc';
let mode: Mode = 'vars';
/** Name, unter dem der Stand gespeichert ist. */
let name = '';
let allVars = false;
/** Für eine Rechnung markierte Stellen. */
let range: { from: number; to: number } | null = null;

/** Umkreis um die Basis (meist die Koordinate aus dem Listing) oder den Standort von damals. */
interface Setup { base: LatLon | null; around: 'off' | 'base' | 'me'; me: LatLon | null; size: number; unit: 'm' | 'km' }
let setup: Setup = { base: null, around: 'off', me: null, size: 3, unit: 'km' };

function circle(): Circle | null {
  const at = setup.around === 'base' ? setup.base : setup.around === 'me' ? setup.me : null;
  return at && setup.size > 0 ? { at, radius: setup.size * (setup.unit === 'km' ? 1000 : 1) } : null;
}

/** So viele Punkte zeigt die Karte höchstens. */
const MAX_SHOWN = 1000;
type Problem = '' | 'calc' | 'values' | 'many' | 'limit' | 'invalid';
let last: { coord: Coord; setup: Setup; mode: Mode; out: { list: Point[]; total: number; inside: number; problem: Problem } } | null = null;

/** Die möglichen Punkte nach Werten und Umkreis, oder warum es keine zu zeigen gibt. */
function possible() {
  if (last?.coord === coord && last.setup === setup && last.mode === mode) return last.out;
  const ring = circle();
  const all = points(coord);
  const list = ring ? all.filter((p) => inside(ring, p)) : all;
  const problem: Problem = coord.blocks.some((b) => b.text === '') ? 'calc' : combos(coord) === 0 ? 'values' : combos(coord) > MAX_COMBOS || list.length > MAX_SHOWN ? 'many'
    : all.length === 0 ? 'invalid' : list.length === 0 ? 'limit' : '';
  last = { coord, setup, mode, out: { list: problem ? [] : list, total: all.length, inside: list.length, problem } };
  return last.out;
}

/** Alles, was es zum Weitermachen braucht. Auch ein Schritt zurück stellt genau das wieder her. */
interface State { coord: Coord; marks: Record<string, Mark>; setup: Setup; mode: Mode; name: string }
const state = (): State => ({ coord, marks, setup, mode, name });
function setState(s: State): void {
  ({ coord, marks, setup, mode, name } = s);
  turning = -1;
  slot = SYSTEMS[coord.sys].first;
  solving = '';
  range = null;
}

/** Gespeichertes prüfen, auch aus früheren Fassungen. null, wenn es unbrauchbar ist. */
function readState(raw: unknown): State | null {
  const s = raw as Partial<State> | null;
  const c = s?.coord && restore(s.coord);
  if (!s || !c) return null;
  const only = usedVars(c).length + c.blocks.length === 0 ? points(c)[0] : null;
  const out: State = {
    coord: c, marks: {}, mode: s.mode === 'calc' ? 'calc' : 'vars', name: typeof s.name === 'string' ? s.name : '',
    setup: { around: 'off', me: null, size: 3, unit: 'km', base: only ? { lat: only.lat, lon: only.lon } : null, ...s.setup },
  };
  for (const [k, v] of Object.entries(s.marks ?? {})) {
    if (v !== 'fits' && v !== 'searched' && v !== 'hidden') continue;
    const old = /^([NS])([EW])(\d{15})$/.exec(k); // frühere Schlüssel: GMM-Ziffern
    const p = old && points({ sys: 'gmm', zone: 0, ns: old[1] as 'N', ew: old[2] as 'E', slots: [...old[3]], blocks: [], vars: {} })[0];
    out.marks[p ? keyOf(p) : k] = v;
  }
  return out;
}

function load(): void {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    const old = readState(s);
    if (old) setState(old);
    if (LAYERS[s?.layer]) layer = s.layer;
  } catch { /* ohne Speicher starten */ }
}
function save(): void {
  if (draft) return; // im Dialog gilt erst, was übernommen ist
  try { localStorage.setItem(KEY, JSON.stringify({ ...state(), layer })); } catch { /* privat surfen */ }
}

let toastTimer = 0;
const toastBox = $('toast'); // wandert in offene Dialoge, darum hier festgehalten
function toast(text: string): void {
  const t = toastBox;
  ([...document.querySelectorAll('dialog[open]')].pop() ?? document.body).append(t); // ein offener Dialog liegt über allem
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, 5000);
}

// ---------- Ändern und rückgängig machen ----------

/** Stand beim Öffnen des Dialogs, solange darin etwas offen ist. Änderungen wirken als Vorschau, bis man sie übernimmt. */
let draft: { old: State; past: State[]; slot: number; allVars: boolean; range: { from: number; to: number } | null } | null = null;

const past: State[] = [];
let lastTag = '';
let lastTime = 0;

/** Jede Änderung läuft hier durch. Gleiche tags kurz nacheinander (ein Ziehen) sind ein Schritt. */
function update(next: Coord, tag = '', more: Partial<State> = {}): void {
  const now = Date.now();
  if (!tag || tag !== lastTag || now - lastTime > 800) past.push(state());
  if (past.length > 50) past.shift();
  lastTag = tag;
  lastTime = now;
  ({ coord, marks, setup, mode, name } = { ...state(), ...more, coord: next });
  save();
  closeConfirm();
  paintUndo();
}

function undo(): void {
  const old = past.pop();
  if (!old) return;
  lastTag = '';
  const same = old.coord.sys === coord.sys ? slot : -1;
  setState(old);
  if (same >= 0) slot = same; // die Änderung bleibt vor Augen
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
function replace(next: Coord, message: string, more: Partial<State> = {}): void {
  update(next, '', more);
  solving = '';
  range = null;
  renderView();
  confirmChange(message);
}

function renderView(): void {
  if ($('result').hidden) { renderInput(); return; }
  if (!usedVars(coord).includes(openVar)) openVar = '';
  refresh();
  renderBar();
}

// ---------- Eingabe ----------

/** Baut beide Zeilen auf. Alle Stellen sind gleich breit, darum stehen sie links untereinander. */
function drawRows(c: Coord, lat: number, into: [HTMLElement, HTMLElement], make1: { cell: (i: number) => HTMLElement; turn: (flipped: Partial<Coord>) => void; zone: (text: string) => HTMLElement }): void {
  const { rows } = SYSTEMS[c.sys];
  const wide = (e: HTMLElement, units: number) => { e.style.setProperty('--u', String(units)); return e; };
  const hemi = (text: string, flipped: Partial<Coord>) => {
    const b = button(text, () => make1.turn(flipped), 'hemi');
    b.setAttribute('aria-label', `Himmelsrichtung ${text}, antippen zum Wechseln`);
    return b;
  };
  let most = 0;
  for (const row of [0, 1] as const) {
    let sum = 0;
    let covered: { b: Block; e: HTMLElement; units: number } | null = null; // ein Knopf für die ganze Rechnung, auch über den Punkt hinweg
    const parts = layout(c, row, lat).flatMap((x, i): HTMLElement[] => {
      if (x === ' ') return []; // den Abstand macht die Breite der Zeichen
      const kind = rows[row][i];
      const units = typeof x === 'number' ? 1 : kind === 'z' ? 1.8 : /[neEN]/.test(kind) ? 1.1 : /\d/.test(x) ? 0.7 : 0.45;
      sum += units;
      if (covered && typeof x !== 'number') { covered.units += units; wide(covered.e, covered.units); return []; }
      if (typeof x === 'number') {
        const block = blockAt(c, x);
        if (covered && block === covered.b) {
          covered.units++;
          wide(covered.e, covered.units);
          if (x === block!.at + block!.len - 1) covered = null;
          return [];
        }
        const e = wide(make1.cell(x), 1);
        if (block && block.len > 1) covered = { b: block, e, units: 1 };
        return [e];
      }
      return [wide(kind === 'n' ? hemi(x, { ns: x === 'N' ? 'S' : 'N' }) : kind === 'e' ? hemi(x, { ew: x === 'E' ? 'W' : 'E' })
        : kind === 'z' ? make1.zone(x) : make('span', x), units)];
    });
    most = Math.max(most, sum);
    into[row].replaceChildren(...parts);
  }
  const coords = into[0].parentElement!;
  for (const e of [coords, coords.closest<HTMLElement>('.place')]) e?.style.setProperty('--cells', most.toFixed(2)); // der Knopf daneben richtet sich danach
}

function renderSign(): void {
  const cell = (i: number) => {
    const block = blockAt(coord, i);
    const t = coord.slots[i];
    const text = !block ? t : block.text === '' ? '?' : block.len === 1 ? `ƒ${compile(block.text)!.vars.join('')}` : block.text;
    const b = button(text, () => {}, block ? 'open calc' : /\d/.test(t) ? '' : 'open');
    // Finger und Maus laufen über #sign, hier kommt nur die Tastatur an.
    b.addEventListener('click', (e) => { if (e.detail === 0) tapSlot(i); });
    b.dataset.slot = String(i);
    b.setAttribute('aria-label', `${block ? blockName(block.at, block.len) : slotName(i, coord)}: ${block ? block.text || 'noch keine Rechnung' : t}`);
    b.setAttribute('aria-pressed', String(mode === 'vars' ? i === slot : !!range && i >= range.from && i <= range.to));
    return b;
  };
  const { list } = possible();
  const lat = list[0]?.lat ?? near(coord)?.lat ?? (coord.ns === 'S' ? -1 : 47);
  drawRows(coord, lat, [$('row1'), $('row2')], {
    cell,
    turn: (flipped) => { update({ ...coord, ...flipped }); renderInput(); },
    zone: (x) => {
      const b = button(x, () => openPaste(asText(lat)), 'hemi');
      b.setAttribute('aria-label', `UTM-Zone ${x}, antippen zum Ändern`);
      return b;
    },
  });
  $('sign').className = `sign ${coord.sys} ${mode}`;
  $('extra').textContent = [name, coord.sys === 'gmm' || !list.length ? '' : `GMM ${commonGmm(list)}`].filter(Boolean).join(' · ');
}

/** Die ganze Eingabe als Text, den «Einfügen» wieder lesen kann. */
const asText = (lat: number) => format(coord, coord.slots.map((t, i) => {
  const b = blockAt(coord, i);
  return !b ? t : b.at === i ? `(${b.text})#${b.len}` : '';
}), lat).join('\n');

/** «Nord, 1. bis 3. Nachkommastelle» */
function blockName(at: number, len: number): string {
  const a = slotName(at, coord);
  if (len === 1) return a;
  const b = slotName(at + len - 1, coord).split(', ')[1];
  const [x, y] = [a, b].map((t) => t.replace(/(?<=\d\.) Nachkommastelle$/, ''));
  return y === b ? `${a} bis ${b}` : `${x} bis ${b}`;
}

// ---------- Stellen wählen ----------

const rowOf = (i: number) => (i < SYSTEMS[coord.sys].places[0].length ? 0 : 1);

/** Markiert von a bis b. Berührte Rechnungen kommen ganz dazu. */
function mark(a: number, b: number): void {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const end = blockAt(coord, hi);
  range = { from: blockAt(coord, lo)?.at ?? lo, to: end ? end.at + end.len - 1 : hi };
}

function tapSlot(i: number): void {
  const block = blockAt(coord, i);
  if (mode === 'vars' && !block) { slot = i; renderInput(); return; }
  if (mode === 'vars') setMode('calc');
  // Nach der ersten Stelle die letzte antippen: alles dazwischen gehört dazu.
  const open = range && !(blockAt(coord, range.from)?.len === range.to - range.from + 1);
  if (!block && range && open && rowOf(i) === rowOf(range.from) && (i < range.from || i > range.to)) mark(Math.min(i, range.from), Math.max(i, range.to));
  else mark(i, i);
  renderInput();
}

{
  const sign = $('sign');
  const slotAt = (e: PointerEvent): number | null => {
    const n = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-slot]')?.dataset.slot;
    return n === undefined ? null : Number(n);
  };
  let start: number | null = null;
  let dragged = false;
  sign.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    start = slotAt(e);
    dragged = false;
    if (start !== null) sign.setPointerCapture(e.pointerId);
  });
  sign.addEventListener('pointermove', (e) => {
    if (start === null || mode !== 'calc' || !e.isPrimary) return;
    const now = slotAt(e);
    if (now === null || rowOf(now) !== rowOf(start) || (now === start && !dragged)) return;
    dragged = true;
    mark(start, now);
    renderSign();
  });
  sign.addEventListener('pointerup', (e) => {
    if (start === null || !e.isPrimary) return;
    const from = start;
    start = null;
    if (dragged) renderInput();
    else if (slotAt(e) === from) tapSlot(from);
  });
  sign.addEventListener('pointercancel', () => { start = null; });
}

function setMode(m: typeof mode): void {
  mode = m;
  range = null;
  solving = '';
  save();
}

/** Solange nichts offen ist, tippt man die Basis ein: Sie läuft mit. */
function followBase(next: Coord): Setup {
  const now = points(coord)[0], then = points(next)[0];
  const follows = usedVars(coord).length + usedVars(next).length === 0 && now && then && (!setup.base || distance(now, setup.base) < 2);
  return follows ? { ...setup, base: { lat: then.lat, lon: then.lon } } : setup;
}

/** Umschalter mit zwei oder drei Seiten. */
function choose<T extends string>(label: string, now: T, options: [T, string][], pick: (v: T, b: HTMLButtonElement) => void): HTMLElement {
  const box = make('div', '', 'switch');
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', label);
  for (const [v, text] of options) {
    const b = button('', () => pick(v, b));
    b.append(make('span', text));
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(now === v));
    box.append(b);
  }
  return box;
}

function textInput(id: string, label: string, value: string): HTMLInputElement {
  const input = make('input') as HTMLInputElement;
  input.id = id;
  input.autocomplete = 'off';
  input.autocapitalize = 'characters';
  input.setAttribute('aria-label', label);
  input.value = value;
  return input;
}

/** Stelle, bei der der Schalter «Variable» an ist, aber noch nichts gespeichert. */
let turning = -1;
/** Ziffern, die vor einer Variable dort standen, für das Ausschalten. Gilt nur für die Koordinate, in der sie gesetzt wurde. */
const digitBefore = new Map<number, string>();

function renderEditor(): void {
  if (mode === 'calc') { renderCalcEditor(); return; }
  if (blockAt(coord, slot)) slot = coord.slots.findIndex((_, i) => !blockAt(coord, i));
  if (slot < 0) { $('editor').replaceChildren(make('p', 'Alle Stellen gehören zu Rechnungen.', 'hint')); return; }
  const now = coord.slots[slot];
  const isVar = !/\d/.test(now);
  const keys = make('div', '', 'keys');
  for (let d = 0; d <= maxDigit(coord, slot); d++) {
    const b = button(String(d), () => {
      const next = setSlot(coord, slot, String(d))!;
      update(next, '', { setup: followBase(next) });
      // zügig durchtippen
      const free = coord.slots.findIndex((_, i) => i > slot && !blockAt(coord, i));
      if (free > 0) slot = free;
      renderInput();
    });
    b.setAttribute('aria-pressed', String(now === String(d)));
    keys.append(b);
  }
  if (turning !== slot) turning = -1;
  const on = isVar || turning === slot;
  const row = make('div', '', 'varrow');
  const toggle = button('', () => {
    if (!isVar) { turning = on ? -1 : slot; renderInput(); return; }
    // Zurück zur früheren Ziffer, sonst zur ersten möglichen.
    const digit = digitBefore.get(slot) ?? String(coord.vars[now][0] ?? 0);
    update(setSlot(coord, slot, digit)!);
    renderInput();
    toast(`${slotName(slot, coord)}: wieder fest auf ${digit}`);
  }, 'toggle');
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(on));
  toggle.append(make('span', 'Variable'), make('i'));
  row.append(toggle);
  // Ziffern und Variable schliessen sich aus: Erst nach dem Ausschalten sind die Ziffern wieder da.
  if (!on) { $('editor').replaceChildren(make('h2', slotName(slot, coord)), keys, row); return; }
  const form = make('form') as HTMLFormElement;
  const input = textInput('letter', 'Buchstabe der Variable', isVar ? now : freeLetter(coord));
  input.maxLength = 1;
  input.addEventListener('focus', () => input.select());
  const ok = make('button', 'Speichern', 'primary') as HTMLButtonElement;
  const hint = make('p', '', 'hint');
  const check = () => {
    const n = input.value.toUpperCase();
    ok.disabled = n === now;
    ok.textContent = n === now ? 'Gespeichert' : 'Speichern';
    hint.textContent = n !== now && usedVars(coord).includes(n) ? `${n} gibt es schon. Alle Stellen mit ${n} haben dieselbe Ziffer.` : '';
  };
  input.addEventListener('input', check);
  form.append(input, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!/^[A-Z]$/i.test(input.value)) { toast('Bitte einen Buchstaben von A bis Z eintragen'); return; }
    if (!isVar) digitBefore.set(slot, now);
    const n = input.value.toUpperCase();
    const known = usedVars(coord).includes(n);
    // Beim Umbenennen bleiben die Ziffern, die schon gewählt sind.
    update(setSlot(isVar && !known ? { ...coord, vars: { ...coord.vars, [n]: coord.vars[now] } } : coord, slot, n)!);
    turning = -1;
    allVars = true; // eine neue Variable hat noch keine Ziffern, die wählt man gleich darunter
    renderInput();
  });
  check();
  row.append(form);
  $('editor').replaceChildren(make('h2', slotName(slot, coord)), row, hint);
}

function renderCalcEditor(): void {
  const editor = $('editor');
  if (!range) {
    editor.replaceChildren(make('p', 'Markiere oben die Stellen, die zu einer Rechnung gehören: die erste und die letzte antippen oder darüberziehen.', 'lead'));
    return;
  }
  const { from, to } = range;
  const len = to - from + 1;
  const inner = coord.blocks.filter((b) => b.at >= from && b.at <= to);
  const same = inner.find((b) => b.at === from && b.len === len);
  const form = make('form', '', 'calcrow') as HTMLFormElement;
  const input = textInput('calc', `Rechnung für ${blockName(from, len)}`, (same ?? inner[0])?.text ?? '');
  input.placeholder = 'Rechnung, z. B. A*B+12';
  const ok = make('button', 'Speichern', 'primary');
  form.append(input, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = compile(input.value);
    if (!f) { toast('Diese Rechnung kann ich nicht lesen. Beispiel: (A+B)*3, mit Malzeichen zwischen den Buchstaben.'); return; }
    const next = setBlock(coord, from, to, input.value);
    if (!next) { toast(`Das geht nicht: Die Rechnung ${misfit(coord, from, len, f.run({}))}`); return; }
    if (f.vars.length === 0 && !Number.isInteger(f.run({}))) toast(`Gerundet: ${show(f.run({}))} → ${whole(f.run({}))}`);
    update(next);
    const open = next.blocks.find((b) => b.text === '');
    range = open ? { from: open.at, to: open.at + open.len - 1 } : null; // gleich die nächste fehlende
    renderInput();
  });
  const signs = make('div', '', 'keys signs');
  for (const [show, put, say] of [['+', '+', 'plus'], ['−', '-', 'minus'], ['×', '*', 'mal'], ['÷', '/', 'geteilt durch'], ['(', '(', 'Klammer auf'], [')', ')', 'Klammer zu'], ['xⁿ', '^', 'hoch'], ['√', '√(', 'Wurzel']]) {
    const b = button(show, () => { input.focus(); input.setRangeText(put, input.selectionStart!, input.selectionEnd!, 'end'); });
    b.setAttribute('aria-label', say);
    b.addEventListener('pointerdown', (e) => e.preventDefault()); // die Tastatur soll offen bleiben
    signs.append(b);
  }
  const row = make('div', '', 'choice');
  if (same) row.append(button('Rechnung entfernen', () => { update(dropBlock(coord, same)); range = null; renderInput(); }));
  row.append(button('Abbrechen', () => { range = null; renderInput(); }));
  editor.replaceChildren(make('h2', blockName(from, len)), form, signs,
    make('p', len === 1 ? 'Das Ergebnis muss eine einzelne Ziffer sein. Kommastellen werden gerundet.'
      : `Das Ergebnis füllt ${len} Stellen. Ist es kürzer, kommen vorne Nullen dazu: 7 wird ${'7'.padStart(len, '0')}. Kommastellen werden gerundet.`, 'hint'), row);
}

/** Alle Rechnungen und was im Umkreis noch herauskommen kann. */
function renderCalcs(): void {
  const box = $('calcs');
  box.replaceChildren();
  if (mode !== 'calc' || coord.blocks.length === 0) return;
  box.append(make('h2', 'Rechnungen'));
  const ring = circle();
  for (const b of [...coord.blocks].sort((x, y) => x.at - y.at)) {
    const e = button('', () => { range = { from: b.at, to: b.at + b.len - 1 }; renderInput(); document.querySelector('.pad')!.scrollTop = 0; }, 'calcitem');
    e.append(make('span', blockName(b.at, b.len)), make('b', b.text || 'Rechnung eintragen'));
    const { dropped, rounded } = notes(coord, b);
    if (rounded) e.append(make('span', rounded, 'rounded'));
    if (dropped) e.append(make('span', dropped, 'note'));
    const r = ring && blockRange(coord, b, ring);
    const pad = (n: number) => String(n).padStart(b.len, '0');
    if (r) e.append(make('span', r === 'none' ? 'Im Umkreis ist kein Ergebnis möglich' : `Im Umkreis: Ergebnis ${pad(r[0])} bis ${pad(r[1])}`, 'inring'));
    box.append(e);
  }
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

function digitVar(n: string): HTMLElement[] {
  const all = choices(coord, n);
  const set = (v: number[], tag = '') => update({ ...coord, vars: { ...coord.vars, [n]: v } }, tag);
  const fresh = () => { renderCalcs(); renderShow(); };
  const head = make('div', '', 'varhead');
  const text = make('span', summary(coord.vars[n]), 'range');
  head.append(make('h2', `Variable ${n}`), text,
    button('Alle', () => { set(all); renderVars(); fresh(); }),
    button('Keine', () => { set([]); renderVars(); fresh(); }));
  if (solving === n) return solveRow(n, all);
  const s = button('Lösung', () => { solving = n; renderVars(); });
  s.setAttribute('aria-label', `Lösung für ${n} einsetzen`);
  head.append(s);
  const row = strip(all, coord.vars[n], `Mögliche Ziffern für ${n}`, (v) => { set(v, n); text.textContent = summary(v); fresh(); });
  row.dataset.var = n;
  return [head, row];
}

function calcVar(n: string): HTMLElement[] {
  const head = make('div', '', 'varhead');
  head.append(make('h2', `Variable ${n}`), make('span', coord.vars[n].length ? summary(coord.vars[n]) : 'noch keine Werte', 'range'));
  const set = (v: number[]) => {
    update({ ...coord, vars: { ...coord.vars, [n]: v } });
    renderInput();
    document.getElementById(`value-${n}`)?.focus(); // gleich den nächsten Wert eintragen
  };
  const ring = make('div', '', 'ringinfo'); // füllt paintCalc
  const box = valueList(n, coord.vars[n], set, toast);
  box.dataset.calc = n;
  box.append(ring);
  return [head, box];
}

const FIT_TEXT: Record<Fit, string> = {
  yes: 'liegt auf jeden Fall im Umkreis', some: 'nur mit einem Teil der anderen Werte im Umkreis', no: 'nie im Umkreis',
};
const FITS: Fit[] = ['yes', 'some', 'no'];

/** Im Weg «Rechnung»: Werte nach dem Umkreis färben und im Feld sagen, welche Zahlen noch gehen. */
function paintCalc(): void {
  const legend = $('input').querySelector('.fitlegend');
  const ring = mode === 'calc' ? circle() : null;
  legend?.replaceChildren();
  if (!ring || !legend) return;
  const { of, complete } = fits(coord, ring);
  const used = new Set<Fit>();
  document.querySelectorAll<HTMLElement>('#input [data-calc]').forEach((box) => {
    const n = box.dataset.calc!;
    const info = box.querySelector('.ringinfo')!;
    info.replaceChildren();
    const { text, note, fill } = rangeText(n, varRange(coord, n, ring));
    const input = box.querySelector('input')!;
    input.placeholder = text || ANY_VALUE;
    input.setAttribute('aria-label', `Möglicher Wert für ${n}${text ? `. ${text}` : ''}`);
    const fit = of[n] ?? new Map<number, Fit>();
    for (const b of box.querySelectorAll<HTMLElement>('[data-value]')) {
      const f = fit.get(Number(b.dataset.value));
      if (f) { b.classList.add(f); used.add(f); b.setAttribute('aria-label', `Wert ${b.dataset.value} entfernen, ${FIT_TEXT[f]}`); }
    }
    // Viele Werte stehen nicht einzeln da, darum je Farbe die Bereiche.
    if (coord.vars[n].length > MAX_CHIPS) {
      for (const f of FITS) {
        const v = coord.vars[n].filter((x) => fit.get(x) === f);
        if (v.length) { used.add(f); const e = make('p', '', `fitrow ${f}`); e.append(make('span', spans(v))); info.append(e); }
      }
    }
    if (note) {
      const row = make('div', '', 'fits');
      row.append(make('span', note));
      if (fill) {
        const b = button('Übernehmen', () => { update({ ...coord, vars: { ...coord.vars, [n]: fill } }); renderInput(); });
        b.setAttribute('aria-label', `Mögliche Werte für ${n} übernehmen`);
        row.append(b);
      }
      info.append(row);
    }
  });
  // Auch die Ziffern direkt in der Koordinate, aber nur die gewählten.
  document.querySelectorAll<HTMLElement>('#input #vars [data-var]').forEach((row) => {
    for (const b of row.querySelectorAll('button')) {
      const f = b.getAttribute('aria-pressed') === 'true' ? of[row.dataset.var!]?.get(Number(b.textContent)) : undefined;
      for (const k of ['yes', 'some'] as const) b.classList.toggle(k, f === k);
      if (f) used.add(f);
      if (f === 'yes' || f === 'some') b.setAttribute('aria-label', `${b.textContent}, ${FIT_TEXT[f]}`);
    }
  });
  legend.append(...FITS.filter((f) => used.has(f)).map((f) => make('p', { yes: 'Grün: ', some: 'Gelb: ', no: 'Rot: ' }[f] + FIT_TEXT[f], `fitrow ${f}`)));
  if (!complete && usedVars(coord).some((n) => coord.vars[n].length)) {
    legend.append(make('p', combos(coord) > MAX_COMBOS ? 'Zu viele Kombinationen zum Durchrechnen. Darum ist nur rot, was sicher nicht geht.'
      : 'Grün und Gelb erscheinen, sobald alle Rechnungen und Werte eingetragen sind.', 'hint'));
  }
}

/** Was im leeren Feld (kurz) und darunter (als Satz) steht. fill: Werte, die sich auf einen Tipp übernehmen lassen. */
function rangeText(n: string, r: ReturnType<typeof varRange>): { text: string; note: string; fill?: number[] } {
  if (r === null) return { text: '', note: '' };
  if (r === 'none') return { text: '', note: 'Im Umkreis ist kein Wert möglich.' };
  const one = r.from === r.to;
  const text = one ? `Muss ${r.from} sein` : r.to === null ? `Zahl ab ${r.from}` : `Zahl von ${r.from} bis ${r.to}`;
  const must = one ? `Wert muss ${r.from} sein.` : r.to === null ? `Wert muss mindestens ${r.from} sein.`
    : `Wert muss eine Zahl von ${r.from} bis ${r.to} sein${r.values || r.missing.length ? '' : ' (grobe Grenzen)'}.`;
  // Eigene Werte soll ein Tipp nicht überschreiben.
  const fill = r.values && r.values.length <= 500 && coord.vars[n].length === 0 ? r.values : undefined;
  const gaps = r.values && r.to !== null && r.values.length < r.to - r.from + 1;
  const more = gaps ? ` Nicht jede Zahl dazwischen geht. Möglich: ${spans(r.values!)}.`
    : r.missing.length && !one ? ` Genauer, sobald ${r.missing.join(', ').replace(/, (?=[^,]*$)/, ' und ')} Werte ${r.missing.length > 1 ? 'haben' : 'hat'}.` : '';
  return { text, note: must + more, fill };
}

function renderVars(): void {
  const box = $('vars');
  box.replaceChildren();
  const names = usedVars(coord).filter((n) => mode === 'calc' || isDigitVar(coord, n));
  if (names.length === 0) return;
  if (mode === 'vars') {
    const link = button(allVars ? 'Variablen ausblenden' : `Alle Variablen einblenden (${names.length})`, () => { allVars = !allVars; solving = ''; renderVars(); }, 'link');
    link.setAttribute('aria-expanded', String(allVars));
    box.append(link);
    if (!allVars) return;
  }
  for (const n of names) box.append(...(isDigitVar(coord, n) ? digitVar(n) : calcVar(n)));
  if (mode === 'calc') box.append(make('div', '', 'fitlegend'));
  if (names.some((n) => isDigitVar(coord, n))) box.append(make('p', 'Antippen für einzelne Ziffern, ziehen für von–bis.', 'hint'), make('p', '', 'hint nohint'));
}

/** Ziffern rot färben, mit denen man ausserhalb des Umkreises landet. */
function paintOutside(): void {
  const ring = circle();
  const known = new Map<string, Set<number>>();
  let some = false;
  document.querySelectorAll<HTMLElement>('#input [data-var]').forEach((row) => {
    const n = row.dataset.var!;
    if (!known.has(n)) known.set(n, ring ? outside(coord, n, ring) : new Set());
    for (const b of row.querySelectorAll('button')) {
      const no = known.get(n)!.has(Number(b.textContent));
      b.classList.toggle('no', no);
      if (no) { some = true; b.setAttribute('aria-label', `${b.textContent}, ausserhalb des Umkreises`); } else b.removeAttribute('aria-label');
    }
  });
  const hint = document.querySelector('.nohint');
  if (hint) hint.textContent = some && mode === 'vars' ? 'Rot: Damit liegt kein Punkt im Umkreis.' : '';
  paintCalc();
}

// ---------- Umkreis ----------

function setAround(next: Partial<Setup>, tag = ''): void {
  update(coord, tag, { setup: { ...setup, ...next } });
}

/** Der Umkreis im Wegpunkt-Dialog. */
function limitSection(): HTMLElement[] {
  const pick = choose('Umkreis', setup.around, [['off', 'Aus'], ['base', 'Um Basis'], ['me', 'Um Standort']], (a, b) => {
    if (a === 'me') { withLocation(b, (f) => { if (!draft) return; setAround({ around: 'me', me: { lat: f.lat, lon: f.lon } }); redraw(); }); return; }
    setAround({ around: a });
    redraw();
    if (a === 'base' && !setup.base) openBase();
  });
  const redraw = () => { allVars = true; renderInput(); renderSheet(); };
  const parts: HTMLElement[] = [make('h2', 'Umkreis'), pick];
  if (setup.around === 'off') return parts;
  const size = textInput('size', 'Abstand', String(setup.size || '').replace('.', ','));
  size.inputMode = 'decimal';
  size.addEventListener('input', () => {
    const v = Number(size.value.replace(',', '.'));
    setAround({ size: v > 0 && v <= 20000 ? v : 0 }, 'size');
    renderInput();
  });
  const unit = make('select') as HTMLSelectElement;
  unit.setAttribute('aria-label', 'Einheit');
  unit.append(new Option('m', 'm'), new Option('km', 'km'));
  unit.value = setup.unit;
  unit.addEventListener('change', () => { setAround({ unit: unit.value as Setup['unit'] }); renderInput(); });
  const label = make('label', 'Höchstens') as HTMLLabelElement;
  label.htmlFor = 'size';
  const row = make('div', '', 'sizerow');
  row.append(label, size, unit);
  const at = setup.around === 'base' ? setup.base : setup.me;
  const place = make('div', '', 'fits');
  place.append(make('span', `${setup.around === 'base' ? 'Basis' : 'Standort'}: ${at ? inText(at) : 'noch nicht gesetzt'}`));
  if (setup.around === 'base') place.append(button('Ändern', openBase));
  parts.push(row, place, make('p', ringText(), 'hint count'));
  return parts;
}

function ringText(): string {
  const { inside: near, total } = possible();
  return !circle() ? (setup.size > 0 ? 'Zuerst die Basis setzen, damit der Umkreis gilt.' : 'Abstand eintragen, damit der Umkreis gilt.')
    : total ? `${near} von ${total} Punkten liegen im Umkreis.` : combos(coord) === 0 ? 'Gezählt wird, sobald alle Variablen Werte haben.' : 'Noch zu viele Möglichkeiten zum Zählen.';
}

const inText = (p: LatLon): string => { const c = inSystem(p); return format(c, c.slots, p.lat).join(' '); };

function renderShow(): void {
  const { list, inside: near, total, problem } = possible();
  const b = $<HTMLButtonElement>('show');
  const empty = usedVars(coord).filter((n) => coord.vars[n].length === 0);
  b.disabled = problem !== '';
  b.textContent = problem === 'calc' ? 'Es fehlt noch eine Rechnung' : problem === 'values' ? (empty.length > 3 ? 'Es fehlen noch Werte' : `Werte für ${empty.join(', ')} fehlen`)
    : problem === 'many' ? (near > MAX_SHOWN ? `${near} Punkte sind zu viele` : 'Zu viele Möglichkeiten')
      : problem === 'limit' ? 'Kein Punkt im Umkreis' : problem === 'invalid' ? 'Keine gültigen Punkte'
        : list.length === 1 ? '1 Punkt zeigen' : `${list.length} Punkte zeigen`;
  const count = document.querySelector('#sheet .count');
  if (count) count.textContent = ringText();
  paintApply();
  const ring = $<HTMLButtonElement>('ring');
  ring.hidden = setup.around === 'off';
  ring.textContent = circle() ? `Umkreis ${String(setup.size).replace('.', ',')} ${setup.unit} um ${setup.around === 'base' ? 'Basis' : 'Standort'}${total ? `: ${near} von ${total} Punkten` : ''}`
    : 'Umkreis noch nicht vollständig';
  paintOutside();
}

function renderInput(): void {
  renderEditor(); // kann die gewählte Stelle verschieben
  renderSign();
  renderCalcs();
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

/** Im gewünschten System, ausserhalb seines Gebiets in GMM. */
const inSystem = (p: LatLon, sys = coord.sys): Coord => fromLatLon(sys, p) ?? fromLatLon('gmm', p)!;

/** Ersetzt die Eingabe samt Markierungen und Name. «Rückgängig» holt alles zurück. */
function newWaypoint(next: Coord, message: string, wish: Mode): void {
  dropDraft(); // der neue Wegpunkt ersetzt, was im Dialog sonst noch offen war
  const open = usedVars(next).length > 0;
  const at = near(next)!;
  const ready = !open && next.blocks.length === 0;
  // Mit offenen Stellen bleibt die Basis, meist ist es das Listing von vorher. Weit weg gehört sie zu einem anderen Cache.
  const base = ready ? { lat: at.lat, lon: at.lon } : setup.base && distance(setup.base, at) < 50000 ? setup.base : null;
  allVars = open;
  digitBefore.clear();
  $<HTMLDialogElement>('sheet').close();
  replace(next, message, { marks: {}, name: '', mode: next.blocks.length ? 'calc' : open ? 'vars' : wish, setup: { ...setup, base, around: 'off' } });
  const first = next.slots.findIndex((t) => !/\d/.test(t));
  slot = first >= 0 ? first : SYSTEMS[next.sys].first;
  const empty = next.blocks.find((b) => b.text === '');
  if (empty) range = { from: empty.at, to: empty.at + empty.len - 1 }; // gleich die Rechnung eintragen
  renderInput();
}

// ---------- Wegpunkt-Dialog ----------

const sheet = $<HTMLDialogElement>('sheet');
const beginDraft = (): void => { draft = { old: state(), past: [...past], slot, allVars, range }; };

/** Geändert ist, was auf der Hauptseite anders wird. Zurückgestellt zählt nicht. */
function changed(): boolean {
  if (!draft) return false;
  const key = (s: State) => JSON.stringify([s.mode, s.coord, s.setup.around === 'off' ? 'off' : s.setup, s.marks]);
  return key(draft.old) !== key(state()) || (!started() && plan.frame.sys !== coord.sys);
}

/** Verwirft die Vorschau und stellt den Stand vom Öffnen wieder her. */
function dropDraft(): void {
  if (!draft) return;
  const d = draft;
  past.splice(0, past.length, ...d.past);
  setState(d.old);
  ({ slot, allVars, range } = d);
  lastTag = '';
  draft = null;
  paintUndo();
}

/** Macht aus der Vorschau einen einzigen Schritt, den «Rückgängig» ganz zurücknimmt. */
function keepDraft(): void {
  if (!draft) return;
  const { old, past: before } = draft;
  const any = changed();
  draft = null;
  past.splice(0, past.length, ...before, ...(any ? [old] : []));
  if (past.length > 50) past.shift();
  lastTag = '';
  save();
  paintUndo();
}

function applyDraft(): void {
  const sys = plan.frame.sys;
  const at = !started() && sys !== coord.sys ? near(coord) : null;
  if (at) {
    const next = inSystem(at, sys);
    if (next.sys !== sys) { toast(`${SYSTEMS[sys].name} gilt hier nicht`); return; }
    update(next);
    slot = SYSTEMS[sys].first;
    range = null;
  }
  keepDraft();
  sheet.close();
  renderInput();
}

/** «Übernehmen» gibt es nur, wenn etwas geändert ist. */
function paintApply(): void {
  const b = sheet.querySelector<HTMLElement>('.apply');
  if (b) b.hidden = !changed();
}

/** Was für den neuen Wegpunkt gewählt ist. typed: eingetippte Stellen, null auf der ersten Seite. */
let plan: { frame: Frame; typed: string[] | null; pos: number; error: string } = { frame: coord, typed: null, pos: 0, error: '' };
let dropping = '';
let asking = false;
let way: 'here' | 'typed' = 'here';

/** Sobald etwas offen ist, steht das Format fest. Auch ein gespeicherter Stand oder ein Umkreis soll bedienbar bleiben. */
const started = (): boolean => usedVars(coord).length + coord.blocks.length > 0 || name !== '' || setup.around !== 'off';

function openPlan(): void {
  const { ns, ew, zone } = coord;
  asking = false;
  plan = { frame: { sys: started() ? coord.sys : 'gmm', ns, ew, zone }, typed: null, pos: 0, error: '' };
  dropping = '';
}

function openSheet(): void {
  openPlan();
  beginDraft();
  renderSheet();
  sheet.showModal();
  sheet.focus(); // sonst ist gleich die Formatwahl umrahmt
  sheet.scrollTop = 0;
}

function renderSheet(): void {
  // Beim Eintippen zeichnet jede Ziffer neu: Der Fokus bleibt auf demselben Knopf, sonst kommt die Tastatur nicht mehr an.
  const at = [...sheet.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
  const close = button('', () => sheet.close(), 'close');
  close.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg>';
  close.setAttribute('aria-label', 'Schliessen');
  const head = make('div', '', 'sheethead');
  if (plan.typed) {
    head.append(make('h2', 'Koordinate eintippen'), close);
    sheet.replaceChildren(head, ...typeSection(plan.typed));
  } else {
    const ready = started();
    head.append(formatRow(ready), close);
    const rest = make('fieldset') as HTMLFieldSetElement;
    rest.disabled = !ready;
    rest.append(...limitSection(), ...saveSection());
    if (!ready) rest.append(make('p', mode === 'vars' ? 'Geht, sobald Variablen gesetzt sind.' : 'Geht, sobald eine Rechnung gesetzt ist.', 'hint'));
    const apply = make('div', '', 'apply');
    apply.append(button('Übernehmen', applyDraft, 'primary full'));
    sheet.replaceChildren(head, choose('Art', mode, [['vars', 'Variablen'], ['calc', 'Rechnung']], (m) => { setMode(m); renderInput(); renderSheet(); }),
      ...(ready ? [againSection()] : startSection()), rest, ...loadSection(), apply);
    paintApply();
  }
  if (!plan.typed || !sheet.open) return;
  sheet.querySelectorAll('button')[at]?.focus();
  if (!sheet.contains(document.activeElement) || document.activeElement === sheet) sheet.focus();
}

function formatRow(locked: boolean): HTMLElement {
  const format = make('select') as HTMLSelectElement;
  format.id = 'sys';
  format.append(...SYSTEM_IDS.map((id) => new Option(SYSTEMS[id].name + (id === 'gmm' ? ' (Standard)' : ''), id)));
  format.value = plan.frame.sys;
  format.disabled = locked;
  format.addEventListener('change', () => { plan.frame = { ...plan.frame, sys: format.value as SystemId }; paintApply(); });
  const label = make('label', 'Format') as HTMLLabelElement;
  label.htmlFor = 'sys';
  const row = make('div', '', 'formatrow');
  row.append(label, format);
  return row;
}

/** Von vorne beginnen, erst nach einer Rückfrage. */
function againSection(): HTMLElement {
  const box = make('div', '', 'again');
  if (!asking) { box.append(button('Neu', () => { asking = true; renderSheet(); }, 'full')); return box; }
  const row = make('div', '', 'two');
  row.append(button('Nein', () => { asking = false; renderSheet(); }), button('Ja, neu beginnen', () => {
    dropDraft(); // «Neu» hat eine eigene Rückfrage und gilt sofort
    update(fromLatLon('gmm', START)!, '', { marks: {}, name: '', setup: { ...setup, base: null, me: null, around: 'off' } });
    slot = SYSTEMS.gmm.first;
    range = null;
    solving = '';
    digitBefore.clear();
    allVars = false;
    renderInput();
    openPlan();
    beginDraft();
    renderSheet();
  }, 'danger'));
  box.append(make('p', 'Bist du sicher? Die jetzige Eingabe wird geleert. Gespeicherte Stände bleiben.'), row);
  return box;
}

/** Woher der neue Wegpunkt kommt. Erst «Einfügen» löst etwas aus. */
function startSection(): HTMLElement[] {
  const go = button('', () => {
    if (way === 'typed') { startTyping(); return; }
    withLocation(go, (f) => {
      if (!go.isConnected) return; // inzwischen umgeschaltet
      const next = inSystem(f, plan.frame.sys);
      const other = next.sys === plan.frame.sys ? '' : `. ${SYSTEMS[plan.frame.sys].name} gilt hier nicht, darum ${SYSTEMS[next.sys].name}`;
      newWaypoint(next, `Standort übernommen, auf ${Math.round(f.accuracy)} m genau${other}`, mode);
    });
  }, 'primary full');
  go.append(make('span', 'Einfügen'));
  return [choose('Herkunft', way, [['here', 'Standort'], ['typed', 'Manuell']], (w) => { way = w; renderSheet(); }), go];
}

function startTyping(): void {
  // UTM braucht eine Zone: die von hier, bis man sie ändert.
  const at = near(coord) ?? START;
  plan.frame = { ...plan.frame, zone: fromLatLon('utm', at)?.zone ?? 32 };
  plan.typed = SYSTEMS[plan.frame.sys].places.flat().map(() => '');
  plan.pos = 0;
  plan.error = '';
  renderSheet();
}

/** Jede Stelle ein Feld, darunter die Ziffern. */
function typeSection(typed: string[]): HTMLElement[] {
  const c: Coord = { ...plan.frame, slots: typed, blocks: [], vars: {} };
  const first = SYSTEMS[c.sys].places[0].length;
  const sign = make('div', '', `sign ${c.sys}`);
  const coords = make('div', '', 'coords');
  const lines: [HTMLElement, HTMLElement] = [make('div', '', 'row'), make('div', '', 'row')];
  coords.append(...lines);
  sign.append(coords);
  const lat = c.ns === 'S' ? -1 : 47;
  drawRows(c, lat, lines, {
    cell: (i) => {
      const b = button(typed[i], () => { plan.pos = i; renderSheet(); }, typed[i] ? '' : 'empty');
      b.setAttribute('aria-label', `${slotName(i, c)}: ${typed[i] || 'leer'}`);
      b.setAttribute('aria-pressed', String(i === plan.pos));
      return b;
    },
    turn: (flipped) => { plan.frame = { ...plan.frame, ...(flipped.ns ? { ns: flipped.ns } : { ew: flipped.ew! }) }; renderSheet(); },
    zone: () => make('span', String(c.zone)),
  });
  const put = (t: string) => {
    typed[plan.pos] = t;
    plan.error = '';
    if (plan.pos < typed.length - 1) plan.pos++;
    renderSheet();
  };
  const back = () => {
    if (!typed[plan.pos] && plan.pos > 0) plan.pos--;
    typed[plan.pos] = '';
    renderSheet();
  };
  const pad = make('div', '', 'numpad');
  for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]) {
    const b = button(String(d), () => put(String(d)));
    b.disabled = d > maxDigit(c, plan.pos);
    pad.append(b);
  }
  const under = make('div', '', 'two');
  under.append(button('Leer lassen', () => put('')), button('Löschen', back));
  sheet.onkeydown = (e) => {
    if (!plan.typed || e.target instanceof HTMLSelectElement) return;
    if (/^\d$/.test(e.key) && Number(e.key) <= maxDigit(c, plan.pos)) put(e.key);
    else if (e.key === 'Backspace') back();
  };
  const ok = button('Übernehmen', () => {
    // Ohne die vordersten Stellen läge der Punkt irgendwo auf der Welt.
    const lead = c.sys === 'utm' || c.sys === 'lv95' ? [0, 1, first, first + 1] : [0, 1, first, first + 1, first + 2];
    const open = typed.filter((t) => !t).length;
    if (lead.some((i) => !typed[i])) plan.error = lead.length === 5 ? 'Bitte mindestens die Grad von beiden Zeilen eintippen.' : 'Bitte mindestens die ersten zwei Stellen beider Zeilen eintippen.';
    else if (mode === 'vars' && open > 8) plan.error = `Es sind noch ${open} Stellen leer, höchstens 8 können Variablen sein.`;
    else {
      const next = fromTyped(plan.frame, typed, mode);
      if (next) { newWaypoint(next, 'Neuer Wegpunkt übernommen', mode); return; }
      plan.error = 'Diese Koordinate gibt es nicht. Bitte die Ziffern prüfen.';
    }
    renderSheet();
  }, 'primary');
  const foot = make('div', '', 'two');
  foot.append(button('Zurück', () => { plan.typed = null; renderSheet(); }), ok);
  const out: HTMLElement[] = [sign];
  if (c.sys === 'utm') {
    const zone = make('select') as HTMLSelectElement;
    zone.setAttribute('aria-label', 'UTM-Zone');
    for (let z = 1; z <= 60; z++) zone.append(new Option(`Zone ${z}`, String(z)));
    zone.value = String(c.zone);
    zone.addEventListener('change', () => { plan.frame = { ...plan.frame, zone: Number(zone.value) }; renderSheet(); });
    const half = make('select') as HTMLSelectElement;
    half.setAttribute('aria-label', 'Erdhälfte');
    half.append(new Option('Nord', 'N'), new Option('Süd', 'S'));
    half.value = c.ns;
    half.addEventListener('change', () => { plan.frame = { ...plan.frame, ns: half.value as 'N' | 'S' }; renderSheet(); });
    const row = make('div', '', 'two');
    row.append(zone, half);
    out.push(row);
  }
  const error = make('p', plan.error, 'error');
  error.setAttribute('role', 'alert');
  out.push(make('p', slotName(plan.pos, c), 'now'), pad, under,
    make('p', mode === 'vars' ? 'Leere Stellen werden zu Variablen.' : 'Leere Stellen bekommen danach eine Rechnung.', 'hint'),
    error, foot, button('Als Text einfügen', async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { /* nicht erlaubt: von Hand ins Feld einfügen */ }
      openPaste(text.trim().slice(0, 300));
    }, 'link'));
  return out;
}

function saveSection(): HTMLElement[] {
  const form = make('form', '', 'calcrow') as HTMLFormElement;
  const input = textInput('savename', 'Name für den jetzigen Stand', name);
  input.autocapitalize = 'sentences';
  input.maxLength = 40;
  input.placeholder = 'Name, z. B. GC-Code';
  const ok = make('button', 'Speichern', 'primary') as HTMLButtonElement;
  const check = () => {
    ok.textContent = findSave(input.value.trim()) ? 'Ersetzen' : 'Speichern';
    ok.disabled = !input.value.trim();
  };
  input.addEventListener('input', check);
  check();
  form.append(input, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const n = input.value.trim();
    if (!n) { toast('Bitte einen Namen eintragen'); return; }
    try { putSave({ name: n, time: Date.now(), state: { ...state(), name: n } }); } catch { toast('Speichern geht in diesem Browser nicht, z. B. im privaten Modus'); return; }
    name = n;
    keepDraft(); // gespeichert ist, was man sieht, darum gilt es jetzt auch
    beginDraft();
    renderSign();
    renderSheet();
    toast(`«${n}» gespeichert`);
  });
  return [make('h2', 'Stand speichern'), form];
}

function loadSection(): HTMLElement[] {
  const out: HTMLElement[] = [];
  const list = saves();
  if (list.length) out.push(make('h2', 'Stand laden'));
  for (const s of list) {
    const row = make('div', '', 'saverow');
    if (dropping === s.name) {
      row.append(make('span', `«${s.name}» löschen?`), button('Nein', () => { dropping = ''; renderSheet(); }), button('Löschen', () => {
        try { dropSave(s.name); } catch { toast('Löschen hat nicht geklappt'); }
        dropping = '';
        renderSheet();
      }, 'danger'));
    } else {
      const open = button('', () => {
        const old = readState(s.state);
        if (!old) { toast('Dieser Stand ist nicht mehr lesbar'); return; }
        dropDraft();
        sheet.close();
        digitBefore.clear();
        allVars = true;
        slot = SYSTEMS[old.coord.sys].first;
        replace(old.coord, `«${s.name}» geladen`, { ...old, name: s.name });
      }, 'saved');
      open.append(make('b', s.name), make('span', new Date(s.time).toLocaleString('de-CH', { dateStyle: 'medium', timeStyle: 'short' })));
      open.setAttribute('aria-label', `${s.name} laden`);
      const x = button('×', () => { dropping = s.name; renderSheet(); }, 'x');
      x.setAttribute('aria-label', `${s.name} löschen`);
      row.append(open, x);
    }
    out.push(row);
  }
  return out;
}

// Mit dem Kreuz, Escape oder der Zurück-Taste geschlossen: nichts übernehmen.
sheet.addEventListener('close', () => {
  if (!draft) return;
  const lost = changed();
  dropDraft();
  renderInput();
  if (lost) toast('Änderungen verworfen');
});
$('waypoint').addEventListener('click', openSheet);
$('ring').addEventListener('click', openSheet);

// ---------- Einfügen ----------

const box = $<HTMLDialogElement>('pastebox');
const area = $<HTMLTextAreaElement>('pastetext');
let forBase = false;
/** Die Basis für den Umkreis ändern, die Eingabe bleibt. */
const openBase = (): void => openPaste(setup.base ? inText(setup.base) : '', true);
function openPaste(text: string, base = false): void {
  forBase = base;
  $('pastelabel').textContent = base ? 'Basis für den Umkreis' : 'Koordinate einfügen oder eintippen';
  $('pastehint').hidden = base;
  $('pasteerror').textContent = '';
  area.value = text;
  box.showModal();
  area.focus();
}
$('pasteok').addEventListener('click', () => {
  const c = parse(area.value);
  if (!c) {
    $('pasteerror').textContent = `Das kann ich nicht als Koordinate lesen. Beispiel: N 47° 12.3A5 E 008° 32.123`;
    return;
  }
  const open = usedVars(c).length > 0;
  if (forBase && open) { $('pasteerror').textContent = 'Die Basis braucht eine ganze Koordinate ohne Variablen.'; return; }
  box.close();
  const at = near(c)!;
  if (forBase) { setAround({ base: { lat: at.lat, lon: at.lon } }); renderInput(); renderSheet(); return; }
  // Mit Variablen zählt das System, in dem sie geschrieben sind.
  const sys = sheet.open ? plan.frame.sys : coord.sys;
  const next = open || c.sys === sys ? c : inSystem(points(c)[0], sys);
  newWaypoint(next, next.sys === sys ? 'Koordinate übernommen' : `Koordinate übernommen, Eingabe jetzt in ${SYSTEMS[next.sys].name}`, sheet.open ? mode : mode);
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
/** Werte beim Öffnen der Karte: Abgewählte bleiben so zum Wiederwählen da. */
let offered: Record<string, number[]> = {};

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
  update(coord, '', { marks: next });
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
  const ring = circle();
  if (ring) L.circle([ring.at.lat, ring.at.lon], { radius: ring.radius, color: '#0f4a34', weight: 2.5, dashArray: '8 6', fill: false, interactive: false }).addTo(here);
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
  if (found.length === 0) return [make('span', possible().problem === 'many' ? 'Zu viele Punkte zum Zeigen, weniger Werte wählen'
    : possible().problem === 'limit' ? 'Mit diesen Werten liegt kein Punkt im Umkreis' : 'Mit diesen Werten gibt es keinen Punkt')];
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
  update(coord, '', { marks: next });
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
  if (usedVars(coord).length === 0) return;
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
    replace({ ...coord, slots: digits.map(String), blocks: [], vars: {} }, 'Lösung übernommen, Variablen entfernt');
  }, 'take'));
}

/** Was die Karte für eine Variable zur Wahl stellt. */
const offer = (n: string): number[] => (isDigitVar(coord, n) ? choices(coord, n)
  : [...new Set([...(offered[n] ?? []), ...coord.vars[n]])].sort((a, b) => a - b));

function renderChips(): void {
  const list = [button('Eingabe', () => history.back())];
  for (const n of usedVars(coord)) {
    const b = button(`${n}: ${summary(coord.vars[n])}`, () => {
      if (offer(n).join('').length > 24) { history.back(); return; } // zu lang für die Leiste, in der Eingabe ändern
      openVar = openVar === n ? '' : n;
      renderBar();
    });
    b.setAttribute('aria-expanded', String(openVar === n));
    list.push(b);
  }
  $('chips').replaceChildren(...list);
}

function renderBar(): void {
  renderDetail();
  renderChips();
  $('barstrip').replaceChildren(...(openVar
    ? [strip(offer(openVar), coord.vars[openVar], `Mögliche Werte für ${openVar}`, (v) => {
      update({ ...coord, vars: { ...coord.vars, [openVar]: v } }, openVar);
      refresh();
    })] : []));
  map?.invalidateSize();
}

/** Punkte neu rechnen, der gewählte bleibt gewählt, solange es ihn noch gibt. */
function refresh(): void {
  const key = chosen && keyOf(chosen);
  found = possible().list;
  chosen = found.find((p) => keyOf(p) === key) ?? (found.length === 1 ? found[0] : null);
  startRating(600);
  drawHere();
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
  offered = coord.vars;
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

setupMenu();
setupInstall();

// Mit offener Tastatur bleibt nur der sichtbare Teil. Sonst schiebt das iPhone die Koordinate aus dem Bild.
const view = window.visualViewport;
const fitView = (): void => {
  if (!view || view.scale > 1.01) return; // herangezoomt, nicht Tastatur
  const root = document.documentElement;
  root.style.setProperty('--view', `${view.height}px`);
  root.classList.toggle('low', view.height < 480 && !!document.activeElement?.matches('input, textarea')); // im Querformat ohne Tastatur nicht
  window.scrollTo(0, 0);
};
view?.addEventListener('resize', fitView);
// Verzögert, damit sich beim Antippen eines Knopfs nichts unter dem Finger verschiebt.
for (const e of ['focusin', 'focusout']) document.addEventListener(e, () => setTimeout(fitView, 250));
view?.addEventListener('scroll', () => { if (view.scale <= 1.01 && view.offsetTop > 0) window.scrollTo(0, 0); });
fitView();

load();
paintUndo();
renderInput();
