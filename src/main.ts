import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import './style.css';
import {
  blockAt, choices, combos, commonGmm, distance, dropBlock, format, formatDistance, freeLetter, fromLatLon, isDigitVar, layout,
  MAX_COMBOS, maxDigit, parse, points, restore, setBlock, setSlot, slotName, solve, usedVars, type Block, type Coord, type Point,
} from './coords';
import { compile } from './formula';
import { LAYERS, tileLayer } from './layers';
import { blockRange, inside, varRange, type Circle } from './limit';
import { boxOf, groups, load as loadFeatures } from './overpass';
import { addDistance, rankBest, rate, TIGHT, type Level, type Rating } from './rate';
import { COLOR, icon, shape } from './shape';
import { strip } from './strip';
import { SYSTEM_IDS, SYSTEMS, type LatLon, type SystemId } from './systems';
import { biotope, steepness } from './terrain';
import { summary, valueList } from './values';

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
let mode: 'vars' | 'calc' = 'vars';
let allVars = false;
/** Für eine Rechnung markierte Stellen. */
let range: { from: number; to: number } | null = null;

/** Umkreis um die Basis (meist die Koordinate aus dem Listing) oder den Standort von damals. */
interface Setup { base: LatLon | null; around: 'off' | 'base' | 'me'; me: LatLon | null; size: number; unit: 'm' | 'km' }
let setup: Setup = { base: START, around: 'off', me: null, size: 3, unit: 'km' };

function circle(): Circle | null {
  const at = setup.around === 'base' ? setup.base : setup.around === 'me' ? setup.me : null;
  return at && setup.size > 0 ? { at, radius: setup.size * (setup.unit === 'km' ? 1000 : 1) } : null;
}

/** So viele Punkte zeigt die Karte höchstens. */
const MAX_SHOWN = 1000;
type Problem = '' | 'values' | 'many' | 'limit' | 'invalid';
let last: { coord: Coord; setup: Setup; out: { list: Point[]; total: number; inside: number; problem: Problem } } | null = null;

/** Die möglichen Punkte nach Werten und Umkreis, oder warum es keine zu zeigen gibt. */
function possible() {
  if (last?.coord === coord && last.setup === setup) return last.out;
  const ring = circle();
  const all = points(coord);
  const list = ring ? all.filter((p) => inside(ring, p)) : all;
  const problem: Problem = combos(coord) === 0 ? 'values' : combos(coord) > MAX_COMBOS || list.length > MAX_SHOWN ? 'many'
    : all.length === 0 ? 'invalid' : list.length === 0 ? 'limit' : '';
  last = { coord, setup, out: { list: problem ? [] : list, total: all.length, inside: list.length, problem } };
  return last.out;
}

function load(): void {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!s) return;
    const c = restore(s.coord);
    if (c) coord = c;
    slot = SYSTEMS[coord.sys].first;
    if (s.mode === 'calc') mode = 'calc';
    const only = usedVars(coord).length === 0 ? points(coord)[0] : null;
    setup = { ...setup, base: only ? { lat: only.lat, lon: only.lon } : null, ...s.setup };
    if (LAYERS[s.layer]) layer = s.layer;
    for (const [k, v] of Object.entries(s.marks ?? {})) {
      if (v !== 'fits' && v !== 'searched' && v !== 'hidden') continue;
      const old = /^([NS])([EW])(\d{15})$/.exec(k); // frühere Schlüssel: GMM-Ziffern
      const p = old && points({ sys: 'gmm', zone: 0, ns: old[1] as 'N', ew: old[2] as 'E', slots: [...old[3]], blocks: [], vars: {} })[0];
      marks[p ? keyOf(p) : k] = v;
    }
  } catch { /* ohne Speicher starten */ }
}
function save(): void {
  try { localStorage.setItem(KEY, JSON.stringify({ coord, layer, marks, mode, setup })); } catch { /* privat surfen */ }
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

const past: { coord: Coord; marks: Record<string, Mark>; setup: Setup }[] = [];
let lastTag = '';
let lastTime = 0;

/** Jede Änderung läuft hier durch. Gleiche tags kurz nacheinander (ein Ziehen) sind ein Schritt. */
function update(next: Coord, tag = '', nextMarks = marks, nextSetup = setup): void {
  const now = Date.now();
  if (!tag || tag !== lastTag || now - lastTime > 800) past.push({ coord, marks, setup });
  if (past.length > 50) past.shift();
  lastTag = tag;
  lastTime = now;
  coord = next;
  marks = nextMarks;
  setup = nextSetup;
  save();
  closeConfirm();
  paintUndo();
}

function undo(): void {
  const old = past.pop();
  if (!old) return;
  lastTag = '';
  ({ coord, marks, setup } = old);
  solving = '';
  range = null;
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
function replace(next: Coord, message: string, nextMarks = marks, nextSetup = setup): void {
  update(next, '', nextMarks, nextSetup);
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

function renderSign(): void {
  const cell = (i: number) => {
    const block = blockAt(coord, i);
    const t = coord.slots[i];
    const b = button(block ? (block.len === 1 ? `ƒ${compile(block.text)!.vars.join('')}` : block.text) : t, () => {}, block ? 'open calc' : /\d/.test(t) ? '' : 'open');
    // Finger und Maus laufen über #sign, hier kommt nur die Tastatur an.
    b.addEventListener('click', (e) => { if (e.detail === 0) tapSlot(i); });
    b.dataset.slot = String(i);
    if (block) b.style.cssText = `flex-grow:${block.len};max-width:${block.len * 48}px`;
    b.setAttribute('aria-label', `${block ? blockName(block.at, block.len) : slotName(i, coord)}: ${block?.text ?? t}`);
    b.setAttribute('aria-pressed', String(mode === 'vars' ? i === slot : !!range && i >= range.from && i <= range.to));
    return b;
  };
  const hemi = (text: string, flipped: Partial<Coord>) => {
    const b = button(text, () => { update({ ...coord, ...flipped }); renderInput(); }, 'hemi');
    b.setAttribute('aria-label', `Himmelsrichtung ${text}, antippen zum Wechseln`);
    return b;
  };
  const { list } = possible();
  const lat = list[0]?.lat ?? setup.base?.lat ?? (coord.ns === 'S' ? -1 : 47);
  const { rows } = SYSTEMS[coord.sys];
  for (const row of [0, 1] as const) {
    let covered: Block | undefined; // ein Knopf für die ganze Rechnung, auch über den Punkt hinweg
    const parts = layout(coord, row, lat).flatMap((x, i) => {
      if (typeof x === 'number') {
        const block = blockAt(coord, x);
        if (block && block.at !== x) { if (x === block.at + block.len - 1) covered = undefined; return []; }
        if (block && block.len > 1) covered = block;
        return cell(x);
      }
      if (covered) return [];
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
  $('sign').className = `sign ${coord.sys} ${mode}`;
  $<HTMLSelectElement>('format').value = coord.sys;
  $('extra').textContent = coord.sys === 'gmm' || !list.length ? '' : `GMM ${commonGmm(list)}`;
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

/** Was vor dem Wechsel stand, solange danach nichts geändert wurde. So gehen Variablen beim Hin und Zurück nicht verloren. */
let kept: Partial<Record<SystemId, Coord>> = {};
let switched: Coord | null = null;

function setSystem(sys: SystemId): void {
  if (coord !== switched) kept = {};
  const { list } = possible();
  // Fehlen noch Werte, gibt es keine Punkte: dann gilt die Basis.
  const at = list[Math.floor(list.length / 2)] ?? setup.base;
  const next = kept[sys] ?? (at ? fromLatLon(sys, at) : null);
  if (!next) {
    toast(!at ? 'Zuerst die Koordinate korrigieren, so gibt es keinen gültigen Punkt'
      : `${SYSTEMS[sys].name} gilt an diesem Ort nicht`);
    renderSign();
    return;
  }
  const before = coord;
  const lost = usedVars(before).length > 0 && !kept[sys];
  kept[before.sys] = before;
  switched = next;
  slot = SYSTEMS[sys].first;
  range = null;
  if (lost) {
    replace(next, `Variablen gelten nur in ${SYSTEMS[before.sys].name}. Hier steht jetzt ${list.length ? 'ein Punkt aus der Mitte' : 'die Basis'}, setze die offenen Stellen neu.`);
    return;
  }
  update(next);
  solving = '';
  renderInput();
}

/** Solange nichts offen ist, tippt man die Basis ein: Sie läuft mit. */
function followBase(next: Coord): Setup {
  const now = points(coord)[0], then = points(next)[0];
  const follows = usedVars(coord).length + usedVars(next).length === 0 && now && then && setup.base && distance(now, setup.base) < 2;
  return follows ? { ...setup, base: { lat: then.lat, lon: then.lon } } : setup;
}

function renderMode(): void {
  const b = (m: typeof mode, text: string) => {
    const e = button(text, () => { setMode(m); renderInput(); });
    e.setAttribute('role', 'radio');
    e.setAttribute('aria-checked', String(mode === m));
    return e;
  };
  $('mode').replaceChildren(b('vars', 'Variablen'), b('calc', 'Rechnung'));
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
      update(next, '', marks, followBase(next));
      // zügig durchtippen
      const free = coord.slots.findIndex((_, i) => i > slot && !blockAt(coord, i));
      if (free > 0) slot = free;
      renderInput();
    });
    b.setAttribute('aria-pressed', String(now === String(d)));
    keys.append(b);
  }
  const form = make('form', '', 'varrow') as HTMLFormElement;
  const label = make('label', 'Variable') as HTMLLabelElement;
  label.htmlFor = 'letter';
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
  form.append(label, input, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!/^[A-Z]$/i.test(input.value)) { toast('Bitte einen Buchstaben von A bis Z eintragen'); return; }
    update(setSlot(coord, slot, input.value)!);
    renderInput();
  });
  check();
  $('editor').replaceChildren(make('h2', slotName(slot, coord)), keys, form, hint);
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
    if (!next) { toast(`${f.run({})} passt nicht in ${len === 1 ? 'diese Stelle' : `diese ${len} Stellen`}`); return; }
    update(next);
    range = null;
    renderInput();
  });
  const signs = make('div', '', 'keys signs');
  for (const [show, put] of [['+', '+'], ['−', '-'], ['×', '*'], ['÷', '/'], ['(', '('], [')', ')']]) {
    const b = button(show, () => { input.focus(); input.setRangeText(put, input.selectionStart!, input.selectionEnd!, 'end'); });
    b.addEventListener('pointerdown', (e) => e.preventDefault()); // die Tastatur soll offen bleiben
    signs.append(b);
  }
  const row = make('div', '', 'choice');
  if (same) row.append(button('Rechnung entfernen', () => { update(dropBlock(coord, same)); range = null; renderInput(); }));
  row.append(button('Abbrechen', () => { range = null; renderInput(); }));
  editor.replaceChildren(make('h2', blockName(from, len)), form, signs,
    make('p', len === 1 ? 'Das Ergebnis muss eine einzelne Ziffer sein.'
      : `Das Ergebnis füllt ${len} Stellen. Ist es kürzer, kommen vorne Nullen dazu: 7 wird ${'7'.padStart(len, '0')}.`, 'hint'), row);
}

/** Alle Rechnungen und was im Umkreis noch herauskommen kann. */
function renderCalcs(): void {
  const box = $('calcs');
  box.replaceChildren();
  if (mode !== 'calc' || coord.blocks.length === 0) return;
  box.append(make('h2', 'Rechnungen'));
  const ring = circle();
  for (const b of [...coord.blocks].sort((x, y) => x.at - y.at)) {
    const e = button('', () => { range = { from: b.at, to: b.at + b.len - 1 }; renderInput(); $('sign').scrollIntoView(); }, 'calcitem');
    e.append(make('span', blockName(b.at, b.len)), make('b', b.text));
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
  return [head, strip(all, coord.vars[n], `Mögliche Ziffern für ${n}`, (v) => { set(v, n); text.textContent = summary(v); fresh(); })];
}

function calcVar(n: string): HTMLElement[] {
  const head = make('div', '', 'varhead');
  head.append(make('h2', `Variable ${n}`), make('span', coord.vars[n].length ? summary(coord.vars[n]) : 'noch keine Werte', 'range'));
  const set = (v: number[]) => {
    update({ ...coord, vars: { ...coord.vars, [n]: v } });
    renderInput();
    document.getElementById(`value-${n}`)?.focus(); // gleich den nächsten Wert eintragen
  };
  const out = [head, valueList(n, coord.vars[n], set, toast)];
  const ring = circle();
  // Nur als Hilfe, solange nichts eingetragen ist: eigene Werte soll ein Tipp nicht überschreiben.
  const fits = ring && coord.vars[n].length === 0 && varRange(coord, n, ring);
  if (fits) {
    const row = make('div', '', 'fits');
    const span = summary(fits);
    row.append(make('span', fits.length === 0 ? 'Im Umkreis ist kein Wert möglich'
      : `Im Umkreis möglich: ${/Werte/.test(span) ? `${span} von ${fits[0]} bis ${fits[fits.length - 1]}` : span}`));
    if (fits.length > 0 && fits.length <= 500) {
      const b = button('Übernehmen', () => { update({ ...coord, vars: { ...coord.vars, [n]: fits } }); renderInput(); });
      b.setAttribute('aria-label', `Mögliche Werte für ${n} übernehmen`);
      row.append(b);
    }
    out.push(row);
  }
  return out;
}

function renderVars(): void {
  const box = $('vars');
  box.replaceChildren();
  const inCalc = new Set(coord.blocks.flatMap((b) => compile(b.text)!.vars));
  const names = usedVars(coord).filter((n) => (mode === 'calc' ? inCalc.has(n) : isDigitVar(coord, n)));
  if (names.length === 0) return;
  if (mode === 'vars') {
    const link = button(allVars ? 'Variablen ausblenden' : `Alle Variablen einblenden (${names.length})`, () => { allVars = !allVars; solving = ''; renderVars(); }, 'link');
    link.setAttribute('aria-expanded', String(allVars));
    box.append(link);
    if (!allVars) return;
  }
  for (const n of names) box.append(...(isDigitVar(coord, n) ? digitVar(n) : calcVar(n)));
  if (names.some((n) => isDigitVar(coord, n))) box.append(make('p', 'Antippen für einzelne Ziffern, ziehen für von–bis.', 'hint'));
}

// ---------- Umkreis ----------

function setAround(next: Partial<Setup>, tag = ''): void {
  update(coord, tag, marks, { ...setup, ...next });
}

function renderLimit(): void {
  const pick = make('div', '', 'switch');
  pick.setAttribute('role', 'radiogroup');
  pick.setAttribute('aria-label', 'Umkreis');
  const option = (a: Setup['around'], text: string, go: (b: HTMLButtonElement) => void) => {
    const b = button('', () => go(b));
    b.append(make('span', text));
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(setup.around === a));
    return b;
  };
  pick.append(
    option('off', 'Aus', () => { setAround({ around: 'off' }); renderInput(); }),
    option('base', 'Um Basis', () => { setAround({ around: 'base' }); renderInput(); if (!setup.base) openBase(); }),
    option('me', 'Um Standort', (b) => withLocation(b, (f) => { setAround({ around: 'me', me: { lat: f.lat, lon: f.lon } }); renderInput(); })));
  const parts: HTMLElement[] = [make('h2', 'Umkreis'), pick];
  if (setup.around !== 'off') {
    const size = textInput('size', 'Abstand', String(setup.size || '').replace('.', ','));
    size.inputMode = 'decimal';
    size.addEventListener('input', () => {
      const v = Number(size.value.replace(',', '.'));
      setAround({ size: v > 0 && v <= 20000 ? v : 0 }, 'size');
      fresh();
    });
    const unit = make('select') as HTMLSelectElement;
    unit.setAttribute('aria-label', 'Einheit');
    unit.append(new Option('m', 'm'), new Option('km', 'km'));
    unit.value = setup.unit;
    unit.addEventListener('change', () => { setAround({ unit: unit.value as Setup['unit'] }); fresh(); });
    const fresh = () => { renderSign(); renderCalcs(); renderVars(); renderShow(); };
    const label = make('label', 'Höchstens') as HTMLLabelElement;
    label.htmlFor = 'size';
    const row = make('div', '', 'sizerow');
    row.append(label, size, unit);
    const at = setup.around === 'base' ? setup.base : setup.me;
    const place = make('div', '', 'fits');
    place.append(make('span', `${setup.around === 'base' ? 'Basis' : 'Standort'}: ${at ? inText(at) : 'noch nicht gesetzt'}`));
    if (setup.around === 'base') place.append(button('Ändern', openBase));
    parts.push(row, place, make('p', '', 'hint count'));
  }
  $('limit').replaceChildren(...parts);
}

const inText = (p: LatLon): string => { const c = inSystem(p); return format(c, c.slots, p.lat).join(' '); };

function renderShow(): void {
  const { list, inside: near, total, problem } = possible();
  const b = $<HTMLButtonElement>('show');
  const empty = usedVars(coord).filter((n) => coord.vars[n].length === 0);
  b.disabled = problem !== '';
  b.textContent = problem === 'values' ? (empty.length > 3 ? 'Es fehlen noch Werte' : `Werte für ${empty.join(', ')} fehlen`)
    : problem === 'many' ? (near > MAX_SHOWN ? `${near} Punkte sind zu viele` : 'Zu viele Möglichkeiten')
      : problem === 'limit' ? 'Kein Punkt im Umkreis' : problem === 'invalid' ? 'Keine gültigen Punkte'
        : list.length === 1 ? '1 Punkt zeigen' : `${list.length} Punkte zeigen`;
  const count = document.querySelector('#limit .count');
  if (count) count.textContent = !circle() ? 'Abstand eintragen, damit der Umkreis gilt.' : total ? `${near} von ${total} Punkten liegen im Umkreis.` : '';
}

function renderInput(): void {
  renderMode();
  renderEditor(); // kann die gewählte Stelle verschieben
  renderSign();
  renderCalcs();
  renderVars();
  renderLimit();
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

$('reset').addEventListener('click', () => { slot = SYSTEMS[coord.sys].first; allVars = false; replace(fromLatLon(coord.sys, START) ?? fromLatLon('gmm', START)!, 'Eingabe zurückgesetzt', {}, { ...setup, base: START, around: 'off' }); });

/** Im gewählten System, ausserhalb seines Gebiets in GMM. */
const inSystem = (p: LatLon): Coord => fromLatLon(coord.sys, p) ?? fromLatLon('gmm', p)!;

$('locate').addEventListener('click', () => withLocation($('locate'), (f) =>
  replace(inSystem(f), `Standort übernommen, auf ${Math.round(f.accuracy)} m genau`, marks, { ...setup, base: { lat: f.lat, lon: f.lon } })));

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
$('paste').addEventListener('click', () => openPaste(''));
$('pasteok').addEventListener('click', () => {
  const c = parse(area.value);
  if (!c) {
    $('pasteerror').textContent = `Das kann ich nicht als Koordinate lesen. Beispiel: N 47° 12.3A5 E 008° 32.123`;
    return;
  }
  const at = usedVars(c).length === 0 ? { lat: points(c)[0].lat, lon: points(c)[0].lon } : null;
  if (forBase && !at) { $('pasteerror').textContent = 'Die Basis braucht eine ganze Koordinate ohne Variablen.'; return; }
  box.close();
  if (forBase) { setAround({ base: at }); renderInput(); return; }
  // Mit Variablen zählt das System, in dem sie geschrieben sind.
  const open = usedVars(c).length > 0;
  const next = open || c.sys === coord.sys ? c : inSystem(points(c)[0]);
  if (next.sys !== coord.sys) slot = SYSTEMS[next.sys].first;
  // Wer Variablen einfügt, will sie sehen. Die Basis bleibt dann, meist ist es das Listing von vorher.
  allVars = open;
  if (c.blocks.length) setMode('calc');
  replace(next, next.sys === coord.sys ? 'Koordinate übernommen' : `Koordinate übernommen, Eingabe jetzt in ${SYSTEMS[next.sys].name}`, marks, at ? { ...setup, base: at } : setup);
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

const pick = $<HTMLSelectElement>('format');
pick.append(...SYSTEM_IDS.map((id) => new Option(SYSTEMS[id].name, id)));
pick.addEventListener('change', () => setSystem(pick.value as SystemId));

load();
paintUndo();
renderInput();
