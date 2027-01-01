# Finalfinder

Zeigt beim Geocachen alle Punkte, die mit offenen Stellen noch möglich sind.
Reine Browser-App ohne Server. Karten kommen direkt von OpenStreetMap, OpenTopoMap, CyclOSM und swisstopo.

- `npm install`, dann `npm run dev` zum Entwickeln
- `npm test` prüft Umrechnung, Einlesen und Variablen
- `npm run build` schreibt die fertige Seite nach `dist/` (läuft in jedem Unterordner, der Standort braucht HTTPS)

Eingabe: `N 47° 12.3A5 E 008° 32.1(A+2)3`. Gleiche Buchstaben gehören zusammen, `?` ist eine eigene Unbekannte, Rechnungen stehen in Klammern und füllen am Schluss alle restlichen Stellen: `12.(A*B)`. Mitten in der Zahl sagt `#2`, wie viele Stellen es sind: `(A*B)#25`. In Rechnungen gehen + - * / ^ √ und Klammern, das Endergebnis wird auf eine ganze Zahl gerundet. Das geht in jedem System: GMM, Dezimalgrad, Grad Minuten Sekunden, UTM und LV95 (`src/systems.ts`).

Umkreis (`src/limit.ts`): Punkte ausserhalb eines Abstands zur Basis oder zum Standort fallen weg, unmögliche Ziffern werden rot. Bei Rechnungen ist er vorerst nicht wählbar.

Menü und Anleitung stehen in `src/help.ts`. Wer Bewertung, Umkreis oder Bedienung ändert, passt den Text dort an.

Gespeicherte Stände (`src/saves.ts`) liegen nur im Browser des Geräts.

Bewertung (`src/rate.ts`): Wege, Wasser, Gebäude, Gleise usw. kommen über Overpass aus OpenStreetMap, die Steilheit in der Schweiz aus den Hangneigungsklassen von swisstopo, sonst aus dem groben weltweiten Höhenmodell. Naturschutzgebiete kommen aus OpenStreetMap, dazu Flachmoore, Hochmoore und Auen aus den Bundesinventaren. Weil Koordinaten ungenau sein können, gilt 3 m um eine Hauswand oder Schutzgebietsgrenze eine mildere Stufe. Die Grenzwerte stehen oben in der Datei und sind Annahmen. Für viele öffentliche Nutzer braucht es einen eigenen Overpass-Server.
