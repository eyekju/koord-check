import { choices, isDigitVar, usedVars, type Coord } from '../src/coords';

/** Neue Variablen beginnen ohne Ziffern. Hier ist jede mögliche gewählt, wie mit «Alle». */
export const open = (c: Coord): Coord => ({ ...c, vars: Object.fromEntries(usedVars(c).map((n) => [n, isDigitVar(c, n) ? choices(c, n) : c.vars[n]])) });
