# Koord-Check

Zeigt beim Geocachen alle Punkte, die mit offenen Stellen noch möglich sind.
Reine Browser-App ohne Server. Karten kommen direkt von OpenStreetMap, OpenTopoMap und swisstopo.

- `npm install`, dann `npm run dev` zum Entwickeln
- `npm test` prüft Umrechnung, Einlesen und Variablen
- `npm run build` schreibt die fertige Seite nach `dist/` (läuft in jedem Unterordner, der Standort braucht HTTPS)

Eingabe: `N 47° 12.3A5 E 008° 32.1(A+2)3`. Gleiche Buchstaben gehören zusammen, `?` ist eine eigene Unbekannte, Rechnungen stehen in Klammern.
