// Ziffernleiste: antippen schaltet eine Ziffer um, ziehen wählt von–bis.
export function strip(digits: number[], selected: number[], label: string, onChange: (sel: number[]) => void): HTMLElement {
  const el = document.createElement('div');
  el.className = 'keys strip';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', label);
  let sel = new Set(selected);
  const keys = digits.map((d) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = String(d);
    el.append(b);
    return b;
  });
  const paint = () => keys.forEach((b, i) => b.setAttribute('aria-pressed', String(sel.has(digits[i]))));
  const set = (next: Set<number>) => {
    if (next.size === sel.size && [...next].every((d) => sel.has(d))) return;
    sel = next;
    paint();
    onChange([...sel].sort((a, b) => a - b));
  };
  const toggle = (d: number) => {
    const next = new Set(sel);
    if (!next.delete(d)) next.add(d);
    set(next);
  };
  const at = (x: number): number => {
    const r = keys.map((b) => b.getBoundingClientRect());
    const i = r.findIndex((q) => x < q.right + 1.5);
    return i < 0 ? keys.length - 1 : i;
  };

  let start = -1;
  let dragged = false;
  let before = sel;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    start = at(e.clientX);
    dragged = false;
    before = sel;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (start < 0 || !e.isPrimary) return;
    const now = at(e.clientX);
    if (now !== start) dragged = true;
    if (dragged) set(new Set(digits.slice(Math.min(start, now), Math.max(start, now) + 1)));
  });
  el.addEventListener('pointerup', (e) => {
    if (start >= 0 && e.isPrimary && !dragged) toggle(digits[start]);
    start = -1;
  });
  // Die Seite wurde gescrollt statt gezogen: Auswahl zurücknehmen.
  el.addEventListener('pointercancel', () => {
    if (start >= 0) set(before);
    start = -1;
  });
  // Tastatur und Screenreader lösen nur click aus (detail 0).
  keys.forEach((b, i) => b.addEventListener('click', (e) => { if (e.detail === 0) toggle(digits[i]); }));
  paint();
  return el;
}
