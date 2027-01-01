// Kleine Rechnungen für eine Stelle, z. B. "A+3" oder "(B*2)-C".
// Eigener Parser statt eval: eingefügter Text darf nie Code ausführen.

export type Vars = Record<string, number>;

/** Gibt den Rechner zurück oder null, wenn die Rechnung nicht lesbar ist. */
export function compile(text: string): { vars: string[]; run: (v: Vars) => number } | null {
  const src = text.toUpperCase().replace(/[×·]/g, '*').replace(/[:÷]/g, '/').replace(/[−–]/g, '-')
    .replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, '');
  if (src === '' || src.length > 60) return null;
  const tokens = src.match(/\d+|[A-Z]|[-+*/()]/g) ?? [];
  if (tokens.join('') !== src) return null;
  const vars = new Set<string>();
  let i = 0;
  type Fn = (v: Vars) => number;

  const atom = (): Fn | null => {
    const t = tokens[i++];
    if (t === undefined) return null;
    if (/^\d/.test(t)) { const n = Number(t); return () => n; }
    if (/^[A-Z]$/.test(t)) { vars.add(t); return (v) => v[t]; }
    if (t === '-') { const a = atom(); return a && ((v) => -a(v)); }
    if (t === '(') {
      const a = sum();
      return a && tokens[i++] === ')' ? a : null;
    }
    return null;
  };
  const chain = (next: () => Fn | null, ops: string[]): Fn | null => {
    let left = next();
    while (left && ops.includes(tokens[i])) {
      const op = tokens[i++];
      const a: Fn = left;
      const b = next();
      if (!b) return null;
      left = op === '+' ? (v) => a(v) + b(v) : op === '-' ? (v) => a(v) - b(v)
        : op === '*' ? (v) => a(v) * b(v) : (v) => a(v) / b(v);
    }
    return left;
  };
  const product = (): Fn | null => chain(atom, ['*', '/']);
  const sum = (): Fn | null => chain(product, ['+', '-']);

  const run = sum();
  return run && i === tokens.length ? { vars: [...vars].sort(), run } : null;
}
