// Werte einer Variable einzeln eintragen: ein Feld, darunter die Werte zum Entfernen.

const MAX_VALUES = 500;

/** Liest "12", "12, 15" und "10-20" oder "10 bis 20". null, wenn etwas anderes darin steht. */
export function parseValues(text: string): number[] | null {
  const out = new Set<number>();
  const parts = text.replace(/\s*(?:-|–|bis)\s*/gi, '-').split(/[\s,;]+/).filter(Boolean);
  for (const p of parts) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(p);
    if (!m) return null;
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    if (to < from || to - from >= MAX_VALUES) return null;
    for (let v = from; v <= to; v++) out.add(v);
  }
  return out.size > 0 && out.size <= MAX_VALUES ? [...out].sort((a, b) => a - b) : null;
}

/** Kurz zusammengefasst, z. B. für die Knöpfe auf der Karte. */
export function summary(v: number[]): string {
  if (v.length === 0) return 'keine';
  const run = v.length > 2 && v[v.length - 1] - v[0] === v.length - 1;
  return run ? `${v[0]} bis ${v[v.length - 1]}` : v.length > 4 ? `${v.length} Werte` : v.join(', ');
}

export function valueList(name: string, values: number[], onChange: (v: number[]) => void, onError: (text: string) => void): HTMLElement {
  const box = document.createElement('div');
  const form = document.createElement('form');
  form.className = 'calcrow';
  const input = document.createElement('input');
  input.id = `value-${name}`;
  input.autocomplete = 'off';
  input.placeholder = 'Wert, z. B. 12 oder 10-20';
  input.setAttribute('aria-label', `Möglicher Wert für ${name}`);
  input.enterKeyHint = 'done';
  const add = document.createElement('button');
  add.textContent = 'Hinzufügen';
  form.append(input, add);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const more = parseValues(input.value);
    if (!more) { onError('Bitte ganze Zahlen eintragen, z. B. 12 oder 10-20'); return; }
    onChange([...new Set([...values, ...more])].sort((a, b) => a - b));
  });
  const row = document.createElement('div');
  row.className = 'values';
  const key = (text: string, label: string, next: number[]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => onChange(next));
    row.append(b);
  };
  if (values.length === 0) key('0 bis 9', `Für ${name} 0 bis 9 eintragen`, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  else if (values.length <= 20) for (const v of values) key(`${v} ×`, `Wert ${v} entfernen`, values.filter((x) => x !== v));
  if (values.length > 1) key('Alle löschen', `Alle Werte für ${name} löschen`, []);
  box.append(form, row);
  return box;
}
