# Finalfinder

Zeigt beim Geocachen alle Punkte, die mit offenen Stellen noch möglich sind.
Reine Browser-App ohne Server. Karten kommen direkt von OpenStreetMap, OpenTopoMap, CyclOSM und swisstopo.

- `npm install`, dann `npm run dev` zum Entwickeln
- `npm test` prüft Umrechnung, Einlesen und Variablen
- `npm run build` schreibt die fertige Seite nach `dist/` (läuft in jedem Unterordner, der Standort braucht HTTPS)

Eingabe: `N 47° 12.3A5 E 008° 32.1(A+2)3`. Gleiche Buchstaben gehören zusammen, `?` ist eine eigene Unbekannte, Rechnungen stehen in Klammern. Das geht in jedem System: GMM, Dezimalgrad, Grad Minuten Sekunden, UTM und LV95 (`src/systems.ts`).

Bewertung (`src/rate.ts`): Wege, Wasser, Gebäude, Gleise usw. kommen über Overpass aus OpenStreetMap, die Steilheit in der Schweiz aus den Hangneigungsklassen von swisstopo, sonst aus dem groben weltweiten Höhenmodell. Naturschutzgebiete kommen aus OpenStreetMap, dazu Flachmoore, Hochmoore und Auen aus den Bundesinventaren. Weil Koordinaten ungenau sein können, gilt 3 m um eine Hauswand oder Schutzgebietsgrenze eine mildere Stufe. Die Grenzwerte stehen oben in der Datei und sind Annahmen. Für viele öffentliche Nutzer braucht es einen eigenen Overpass-Server.
