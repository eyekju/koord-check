// Kleine Rechnungen, z. B. "A+3", "(B*2)-C", "A^2" oder "√(A+B)".
// Eigener Parser statt eval: eingefügter Text darf nie Code ausführen.

export type Vars = Record<string, number>;
/** Kleinster und grösster Wert. null: nicht berechenbar, z. B. die Wurzel aus etwas Negativem. */
export type Span = [number, number] | null;
const ALL: Span = [-Infinity, Infinity];
const hull = (x: number[]): Span => (x.some(Number.isNaN) ? ALL : [Math.min(...x), Math.max(...x)]);
const corners = (a: Span, b: Span, f: (x: number, y: number) => number): Span =>
  a && b && hull([f(a[0], b[0]), f(a[0], b[1]), f(a[1], b[0]), f(a[1], b[1])]);

/** Grenzen von a hoch b. Im Zweifel zu weit, nie zu eng. */
function powSpan(a: Span, b: Span): Span {
  if (!a || !b) return null;
  if (a[0] >= 0) return corners(a, b, (x, y) => x ** y);
  if (b[0] !== b[1] || !Number.isInteger(b[0]) || b[0] < 0) return ALL;
  const ends = [a[0] ** b[0], a[1] ** b[0]];
  return hull(b[0] % 2 === 0 && a[1] > 0 ? [...ends, 0] : ends);
}

/** Einheitliche Schreibweise: Gross, Wurzel als Zeichen. So bleiben nur Variablen als Buchstaben übrig. */
export const tidy = (text: string): string => text.toUpperCase().trim().replace(/WURZEL|SQRT/g, '√').replace(/²/g, '^2').replace(/³/g, '^3');

/** √2*√2 ergibt am Computer 2.0000000000000004. Solche winzigen Fehler weg, echte Nachkommastellen bleiben. */
const clean = (x: number): number => (Math.abs(x - Math.round(x)) < 1e-9 ? Math.round(x) : x);

/** Endergebnis als natürliche Zahl, ab ,5 aufgerundet. null, wenn es negativ oder nicht berechenbar ist. */
export const whole = (x: number): number | null => (Number.isFinite(x) && x >= 0 ? Math.floor(x + 0.5 + 1e-9) : null);

export interface Formula {
  vars: string[];
  run: (v: Vars) => number;
  /** Zwischen welchen Grenzen das Ergebnis liegt, wenn jede Variable zwischen ihren Grenzen liegt. */
  span: (v: Record<string, Span>) => Span;
}
type Part = Pick<Formula, 'run' | 'span'>;

const OPS: Record<string, (a: Part, b: Part) => Part> = {
  '+': (a, b) => ({ run: (v) => a.run(v) + b.run(v), span: (v) => corners(a.span(v), b.span(v), (x, y) => x + y) }),
  '-': (a, b) => ({ run: (v) => a.run(v) - b.run(v), span: (v) => corners(a.span(v), b.span(v), (x, y) => x - y) }),
  '*': (a, b) => ({ run: (v) => a.run(v) * b.run(v), span: (v) => corners(a.span(v), b.span(v), (x, y) => (x === 0 || y === 0 ? 0 : x * y)) }),
  '/': (a, b) => ({
    run: (v) => a.run(v) / b.run(v),
    span: (v) => { const y = b.span(v); return y && y[0] === 0 && y[1] === 0 ? null : y && y[0] <= 0 && y[1] >= 0 ? ALL : corners(a.span(v), y, (p, q) => p / q); },
  }),
  '^': (a, b) => ({ run: (v) => a.run(v) ** b.run(v), span: (v) => powSpan(a.span(v), b.span(v)) }),
};

/** Gibt den Rechner zurück oder null, wenn die Rechnung nicht lesbar ist. */
export function compile(text: string): Formula | null {
  const src = tidy(text).replace(/[×·]/g, '*').replace(/[:÷]/g, '/').replace(/[−–]/g, '-')
    .replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, '');
  if (src === '' || src.length > 60) return null;
  const tokens = src.match(/\d+|[A-Z]|[-+*/()^√]/g) ?? [];
  if (tokens.join('') !== src) return null;
  const vars = new Set<string>();
  let i = 0;

  const atom = (): Part | null => {
    const t = tokens[i++];
    if (t === undefined) return null;
    if (/^\d/.test(t)) { const n = Number(t); return { run: () => n, span: () => [n, n] }; }
    if (/^[A-Z]$/.test(t)) { vars.add(t); return { run: (v) => v[t], span: (v) => v[t] }; }
    if (t === '√') {
      const a = atom();
      return a && {
        run: (v) => Math.sqrt(a.run(v)),
        span: (v) => { const x = a.span(v); return x && x[1] >= 0 ? [Math.sqrt(Math.max(0, x[0])), Math.sqrt(x[1])] : null; },
      };
    }
    if (t === '(') {
      const a = sum();
      return a && tokens[i++] === ')' ? a : null;
    }
    return null;
  };
  const chain = (next: () => Part | null, ops: string[]): Part | null => {
    let left = next();
    while (left && ops.includes(tokens[i])) {
      const op = tokens[i++];
      const b = next();
      if (!b) return null;
      left = OPS[op](left, b);
    }
    return left;
  };
  // Hoch bindet stärker als das Minus davor und gilt von rechts: -A^2 = -(A^2), 2^3^2 = 2^9
  const power = (): Part | null => {
    if (tokens[i] === '-') {
      i++;
      const a = power();
      return a && { run: (v) => -a.run(v), span: (v) => { const x = a.span(v); return x && [-x[1], -x[0]]; } };
    }
    const a = atom();
    if (!a || tokens[i] !== '^') return a;
    i++;
    const b = power();
    return b && OPS['^'](a, b);
  };
  const product = (): Part | null => chain(power, ['*', '/']);
  const sum = (): Part | null => chain(product, ['+', '-']);

  const f = sum();
  return f && i === tokens.length ? { vars: [...vars].sort(), run: (v) => clean(f.run(v)), span: f.span } : null;
}
