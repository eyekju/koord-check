// Werte einer Variable einzeln eintragen: ein Feld, darunter die Werte zum Entfernen.

import { show } from './coords';
import { compile, whole } from './formula';

const MAX_VALUES = 500;

const MAX_VALUE = 999999;

/** Liest "12", "12 15", "10-20" und "10 bis 20". null, wenn etwas anderes darin steht. */
function plain(text: string): number[] | null {
  const out: number[] = [];
  for (const p of text.replace(/\s*(?:-|–|bis)\s*/gi, '-').split(/\s+/).filter(Boolean)) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(p);
    if (!m) return null;
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    if (to < from || to - from >= MAX_VALUES) return null;
    for (let v = from; v <= to; v++) out.push(v);
  }
  return out;
}

/** Werte aus dem Feld, getrennt mit Komma oder Strichpunkt, auch Rechnungen mit Zahlen wie "12*3+4".
 *  "10-20" ist immer ein Bereich: Als Rechnung wäre es negativ. "20-5" geht nur als Rechnung.
 *  worked: was gerechnet wurde, zum Anzeigen. null, wenn etwas nicht lesbar ist. */
export function readValues(text: string): { values: number[]; worked: string[] } | null {
  const out = new Set<number>();
  const worked: string[] = [];
  for (const raw of text.split(/[,;]/)) {
    const part = raw.trim();
    if (!part) continue;
    const list = plain(part);
    if (list) { list.forEach((v) => out.add(v)); continue; }
    if (/\d\s+\d/.test(part)) return null; // zwei Zahlen ohne Zeichen dazwischen
    const f = compile(part.replace(/(\d|\))\s*x\s*(?=[\d(√])/gi, '$1*'));
    if (!f || f.vars.length > 0) return null;
    const exact = f.run({});
    const v = whole(exact);
    if (v === null || v > MAX_VALUE) return null;
    out.add(v);
    worked.push(`${part} = ${show(exact)}${Number.isInteger(exact) ? '' : `, gerundet ${v}`}`);
  }
  return out.size > 0 && out.size <= MAX_VALUES ? { values: [...out].sort((a, b) => a - b), worked } : null;
}

/** Kurz zusammengefasst, z. B. für die Knöpfe auf der Karte. */
export function summary(v: number[]): string {
  if (v.length === 0) return 'keine';
  const run = v.length > 2 && v[v.length - 1] - v[0] === v.length - 1;
  return run ? `${v[0]} bis ${v[v.length - 1]}` : v.length > 4 ? `${v.length} Werte` : v.join(', ');
}

/** Zahlen kurz als Bereiche, z. B. "3 bis 7, 9, 12 bis 20". Ab max Bereichen steht nur noch die Anzahl der restlichen Werte. */
export function spans(v: number[], max = 6): string {
  const runs: number[][] = [];
  for (const x of v) {
    const run = runs[runs.length - 1];
    if (run && run[run.length - 1] === x - 1) run.push(x); else runs.push([x]);
  }
  const text = runs.slice(0, max).map((r) => (r.length > 2 ? `${r[0]} bis ${r[r.length - 1]}` : r.join(', '))).join(', ');
  const rest = runs.slice(max).reduce((n, r) => n + r.length, 0);
  return rest ? `${text} und ${rest} weitere` : text;
}

/** Hinweis im leeren Feld, solange sich kein Bereich ausrechnen lässt. */
export const ANY_VALUE = 'z. B. 12, 5-9, 3*4';

/** So viele Werte stehen einzeln da. */
export const MAX_CHIPS = 20;

export function valueList(name: string, values: number[], onChange: (v: number[]) => void, say: (text: string) => void): HTMLElement {
  const box = document.createElement('div');
  const form = document.createElement('form');
  form.className = 'calcrow';
  const input = document.createElement('input');
  input.id = `value-${name}`;
  input.autocomplete = 'off';
  input.placeholder = ANY_VALUE;
  input.setAttribute('aria-label', `Möglicher Wert für ${name}`);
  input.enterKeyHint = 'done';
  const add = document.createElement('button');
  add.textContent = 'Hinzufügen';
  add.className = 'primary';
  form.append(input, add);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const more = readValues(input.value);
    if (!more) { say('Bitte Zahlen ab 0 oder eine Rechnung ohne Buchstaben eintragen, z. B. 12, 10-20 oder 3*4'); return; }
    onChange([...new Set([...values, ...more.values])].sort((a, b) => a - b));
    if (more.worked.length) say(more.worked.join(' · '));
  });
  const row = document.createElement('div');
  row.className = 'values';
  const key = (text: string, label: string, next: number[]): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => onChange(next));
    row.append(b);
    return b;
  };
  if (values.length <= MAX_CHIPS) {
    for (const v of values) {
      const b = key('', `Wert ${v} entfernen`, values.filter((x) => x !== v));
      const s = document.createElement('span');
      s.textContent = String(v);
      b.append(s, ' ×');
      b.dataset.value = String(v);
    }
  }
  if (values.length > 1) key('Alle löschen', `Alle Werte für ${name} löschen`, []);
  box.append(form);
  if (values.length) box.append(row);
  return box;
}
