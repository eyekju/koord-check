// Kleine Rechnungen, z. B. "A+3", "(B*2)-C", "A^2" oder "√(A+B)".
// Eigener Parser statt eval: eingefügter Text darf nie Code ausführen.

export type Vars = Record<string, number>;

/** Einheitliche Schreibweise: Gross, Wurzel als Zeichen. So bleiben nur Variablen als Buchstaben übrig. */
export const tidy = (text: string): string => text.toUpperCase().trim().replace(/WURZEL|SQRT/g, '√').replace(/²/g, '^2').replace(/³/g, '^3');

/** √2*√2 ergibt am Computer 2.0000000000000004. Solche winzigen Fehler weg, echte Nachkommastellen bleiben. */
const clean = (x: number): number => (Math.abs(x - Math.round(x)) < 1e-9 ? Math.round(x) : x);

/** Endergebnis als natürliche Zahl, ab ,5 aufgerundet. null, wenn es negativ oder nicht berechenbar ist. */
export const whole = (x: number): number | null => (Number.isFinite(x) && x >= 0 ? Math.floor(x + 0.5 + 1e-9) : null);

/** Gibt den Rechner zurück oder null, wenn die Rechnung nicht lesbar ist. */
export function compile(text: string): { vars: string[]; run: (v: Vars) => number } | null {
  const src = tidy(text).replace(/[×·]/g, '*').replace(/[:÷]/g, '/').replace(/[−–]/g, '-')
    .replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, '');
  if (src === '' || src.length > 60) return null;
  const tokens = src.match(/\d+|[A-Z]|[-+*/()^√]/g) ?? [];
  if (tokens.join('') !== src) return null;
  const vars = new Set<string>();
  let i = 0;
  type Fn = (v: Vars) => number;

  const atom = (): Fn | null => {
    const t = tokens[i++];
    if (t === undefined) return null;
    if (/^\d/.test(t)) { const n = Number(t); return () => n; }
    if (/^[A-Z]$/.test(t)) { vars.add(t); return (v) => v[t]; }
    if (t === '√') { const a = atom(); return a && ((v) => Math.sqrt(a(v))); }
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
  // Hoch bindet stärker als das Minus davor und gilt von rechts: -A^2 = -(A^2), 2^3^2 = 2^9
  const power = (): Fn | null => {
    if (tokens[i] === '-') { i++; const a = power(); return a && ((v) => -a(v)); }
    const a = atom();
    if (!a || tokens[i] !== '^') return a;
    i++;
    const b = power();
    return b && ((v) => a(v) ** b(v));
  };
  const product = (): Fn | null => chain(power, ['*', '/']);
  const sum = (): Fn | null => chain(product, ['+', '-']);

  const run = sum();
  return run && i === tokens.length ? { vars: [...vars].sort(), run: (v) => clean(run(v)) } : null;
}
