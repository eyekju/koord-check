// Gespeicherte Stände auf diesem Gerät.
export interface Save { name: string; time: number; state: unknown }

const KEY = 'koord-check-saves';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Neuste zuerst. */
export function saves(store: Storage = localStorage): Save[] {
  try {
    const list: unknown = JSON.parse(store.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((s): s is Save => typeof s?.name === 'string' && typeof s.time === 'number' && !!s.state) : [];
  } catch { return []; }
}

export const findSave = (name: string, store?: Storage): Save | undefined => saves(store).find((s) => same(s.name, name));

/** Gleicher Name ersetzt den früheren Stand. Wirft, wenn der Browser nichts speichern lässt. */
export function putSave(s: Save, store: Storage = localStorage): void {
  store.setItem(KEY, JSON.stringify([s, ...saves(store).filter((x) => !same(x.name, s.name))]));
}

export function dropSave(name: string, store: Storage = localStorage): void {
  store.setItem(KEY, JSON.stringify(saves(store).filter((x) => !same(x.name, name))));
}
