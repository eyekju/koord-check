// Menü im Kopfbalken und die Anleitung. Der Text beschreibt, was die App tut:
// Wer Bewertung, Umkreis oder Bedienung ändert, passt ihn hier an.
import { icon } from './shape';
import type { Level } from './rate';

const RESULTS = `
<h3>Punkte auf der Karte</h3>
<p>Jeder Punkt ist eine Koordinate, die mit deinen Angaben noch möglich ist. Form und Farbe zeigen, wie gut ein Cache dort liegen könnte.</p>
<dl class="signs2">
  <dt><i data-level="good"></i></dt><dd><b>Grün: passt gut.</b> Höchstens 15 m bis zu einem Weg, und nichts spricht dagegen.</dd>
  <dt><i data-level="ok"></i></dt><dd><b>Gelb: möglich.</b> Etwas ist ungünstig, zum Beispiel weit vom Weg, auf der Strasse, am Ufer oder steil.</dd>
  <dt><i data-level="bad"></i></dt><dd><b>Rot: unwahrscheinlich.</b> Zum Beispiel im Wasser, im Gebäude, im Naturschutzgebiet, an einer Felswand, auf Gleisen, auf der Autobahn oder im Militärgelände.</dd>
  <dt><i data-level="none"></i></dt><dd><b>Dunkel: nicht bewertet.</b> Die Bewertung lädt noch, ist nicht erreichbar oder der Punkt liegt zu weit weg.</dd>
  <dt><i data-level="none" data-fill="#fff"></i></dt><dd><b>Weiss: abgesucht.</b> Das hast du selbst so markiert.</dd>
  <dt><span class="ranks"><span class="rank good">1</span></span></dt><dd><b>1, 2 und 3: die besten Treffer.</b> Fang bei 1 an. Rote Punkte bekommen nie eine Zahl. Die Zahlen fehlen bei weniger als vier Punkten und wenn alle nahe beisammen liegen.</dd>
</dl>
<h3>Warum diese Farbe?</h3>
<p>Tippe einen Punkt an. Unten stehen seine Koordinate, die Werte der Variablen und der Grund, zum Beispiel «passt gut: 6 m bis Pfad».</p>
<ul>
  <li>Bis 3 m neben einer Hauswand oder der Grenze eines Naturschutzgebiets ist ein Punkt höchstens gelb, weil Koordinaten ungenau sind.</li>
  <li>Kennt die App deinen Standort, verlieren Punkte, die über 1 km weiter weg sind als der nächste. Ab gut 3 km steht es als «weiter weg als andere» dabei.</li>
</ul>
<h3>Was die Farben nicht wissen</h3>
<p>Sie sind eine Schätzung aus Kartendaten und kein Beweis. Auch ein roter Punkt kann stimmen.</p>
<ul>
  <li>Auf der Karte können Wege, Häuser und vor allem kantonale Schutzgebiete fehlen.</li>
  <li>Ausserhalb der Schweiz erkennt die App nur grobe Hänge.</li>
  <li>Ob das Rätsel richtig gelöst ist, weiss sie nicht. Vor Ort gelten die Schilder und das Listing.</li>
</ul>
<h3>Farben beim Umkreis</h3>
<p>Mit einem Umkreis zeigt die App schon bei der Eingabe, welche Werte noch gehen.</p>
<!--ring-->
<h3>Wenn keine Punkte kommen</h3>
<p>Der grosse Knopf unten sagt, was fehlt.</p>
<dl class="texts">
  <dt>«Werte für A fehlen»</dt><dd>Wähle bei A mindestens eine Ziffer oder trag einen Wert ein.</dd>
  <dt>«Es fehlt noch eine Rechnung»</dt><dd>Eine markierte Stelle hat noch keine Rechnung.</dd>
  <dt>«Zu viele Möglichkeiten» oder «… Punkte sind zu viele»</dt><dd>Die Karte zeigt höchstens 1000 Punkte. Schränke Werte ein oder setze einen Umkreis.</dd>
  <dt>«Kein Punkt im Umkreis»</dt><dd>Mit diesen Werten liegt alles ausserhalb. Prüfe Werte, Basis und Abstand.</dd>
  <dt>«Keine gültigen Punkte»</dt><dd>Mit diesen Werten entsteht keine echte Koordinate. Bei Rechnungen steht der Grund rot dabei.</dd>
</dl>
<p>Auf der Karte:</p>
<dl class="texts">
  <dt>«Bewertung nicht erreichbar»</dt><dd>Prüfe das Netz und tippe auf «Nochmals». Die Punkte stimmen auch ohne Farbe.</dd>
  <dt>«Weit verstreut»</dt><dd>Tippe auf den Standort-Knopf, dann bewertet die App die nächsten Punkte.</dd>
  <dt>«Alles so nah beisammen …»</dt><dd>Alle Punkte liegen innerhalb von etwa 40 m. Such die Stelle vor Ort ab.</dd>
</dl>`;

const USE = `
<h3>1. Wegpunkt anlegen</h3>
<p>Tippe auf «Bearbeiten» und wähle Format, «Variablen» oder «Rechnung» und die Herkunft:</p>
<ul>
  <li><b>Standort</b> nimmt die Koordinate, an der du stehst.</li>
  <li><b>Manuell</b> lässt dich die Koordinate eintippen oder als Text einfügen. Unbekannte Stellen lässt du leer.</li>
</ul>
<p>Sobald etwas offen ist, steht das Format fest. «Neu» beginnt von vorne.</p>
<h3>2. Variablen</h3>
<p>Für einzelne unbekannte Ziffern. Tippe oben eine Stelle an, schalte «Variable» ein und speichere den Buchstaben. Gleicher Buchstabe heisst gleiche Ziffer. Soll wieder eine feste Ziffer dort stehen, schalte «Variable» zuerst aus.</p>
<p>Jede neue Variable beginnt ohne Ziffern. Wähle darunter, welche möglich sind: antippen für einzelne, ziehen für von–bis, «Alle» für 0 bis 9. «Variablen ausblenden» klappt die Liste zu.</p>
<h3>3. Rechnung</h3>
<p>Für Formeln aus dem Listing. Markiere oben die erste und die letzte Stelle und gib die Rechnung ein, zum Beispiel <b>A*B+12</b>. Darunter trägst du für jede Variable die möglichen Werte ein, zum Beispiel <b>12</b> oder <b>10-20</b>. Auch eine Rechnung mit Zahlen geht, zum Beispiel <b>12*3+4</b>.</p>
<ul>
  <li>Ist das Ergebnis zu kurz, kommen vorne Nullen dazu. Kommastellen werden gerundet.</li>
  <li>Werte mit negativem oder zu grossem Ergebnis fallen weg.</li>
</ul>
<h3>4. Umkreis</h3>
<p>Unter «Bearbeiten» legst du fest, wie weit der Cache höchstens entfernt ist, in Luftlinie um die Basis oder deinen Standort. Die Basis ist meist die Koordinate aus dem Listing. Punkte ausserhalb fallen weg.</p>
<p>Sobald du unter «Bearbeiten» etwas änderst, erscheint «Übernehmen». Erst damit gilt die Änderung. Mit dem Kreuz verwirfst du sie.</p>
<h3>5. Punkte zeigen</h3>
<p>Der grosse Knopf unten öffnet die Karte. Die Knöpfe rechts wechseln die Karte, zeigen deinen Standort und machen den letzten Schritt rückgängig. Unten änderst du die Werte der Variablen, und «Eingabe» führt zurück.</p>
<h3>6. Treffer markieren</h3>
<p>Tippe einen Punkt an und wähle:</p>
<ul>
  <li><b>Passt:</b> Der Punkt wird grün und rückt nach vorne.</li>
  <li><b>Abgesucht:</b> Er wird weiss und zählt nicht mehr zu den besten Treffern.</li>
  <li><b>Ausblenden:</b> Er verschwindet. «Ausgeblendete» holt ihn zurück.</li>
  <li><b>Lösung:</b> Die Koordinate wird übernommen, die Variablen fallen weg.</li>
</ul>
<h3>7. Speichern und laden</h3>
<p>Unter «Bearbeiten» speicherst du den Stand mit einem Namen, zum Beispiel dem GC-Code, und lädst ihn dort wieder. Die Stände liegen nur in diesem Browser. Löschst du seine Daten, sind sie weg.</p>
<h3>8. Als App installieren</h3>
<p>Tippe auf der ersten Seite oder im Menü oben rechts auf «App installieren». Danach startet Finalfinder vom Startbildschirm und ohne Adresszeile.</p>
<p>Karten und Bewertung brauchen Internet.</p>`;

const RING = `
<dl class="signs2 chips">
  <dt><span class="values"><button type="button" class="yes" tabindex="-1"><span>7</span></button></span></dt><dd><b>Grün mit ✓: geht sicher.</b> Der Punkt liegt im Umkreis, egal welcher der eingetragenen Werte bei den anderen Variablen stimmt.</dd>
  <dt><span class="values"><button type="button" class="some" tabindex="-1"><span>7</span></button></span></dt><dd><b>Gelb mit ~: kommt darauf an.</b> Nur mit einem Teil der anderen Werte liegt der Punkt im Umkreis.</dd>
  <dt><span class="values"><button type="button" class="no" tabindex="-1"><span>7</span></button></span></dt><dd><b>Rot und durchgestrichen: geht nicht.</b> Mit keinem der anderen Werte liegt ein Punkt im Umkreis.</dd>
</dl>
<ul>
  <li>Grün und Gelb gibt es bei «Rechnung», sobald alle Rechnungen und Werte eingetragen sind. Bei «Variablen» wird nur Rot angezeigt.</li>
  <li>Bei sehr vielen Kombinationen ist nur rot, was sicher nicht geht. Der Rest bleibt ohne Farbe.</li>
  <li>Grün heisst hier nur «im Umkreis», nicht «richtige Lösung».</li>
</ul>
<p>Bei «Rechnung» steht im leeren Feld und darunter, was noch möglich ist, zum Beispiel «Wert muss eine Zahl von 3 bis 12 sein». Der Hinweis kommt, sobald die schon eingetragenen Werte den Rest einschränken, auch wenn noch andere Variablen offen sind. Er wird mit jedem Wert genauer. Gibt es nach oben keine Grenze, steht «mindestens». Geht nicht jede Zahl dazwischen, steht das dabei. «Grobe Grenzen» heisst: Ob jede Zahl dazwischen geht, ist nicht geprüft. «Übernehmen» trägt alle möglichen Werte ein.</p>`;

const TABS = [['Ergebnisse lesen', RESULTS.replace('<!--ring-->', RING)], ['Bedienung', USE]];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function showTab(at: number): void {
  const text = $('helptext');
  text.innerHTML = TABS[at][1]; // fester Text aus dieser Datei, nichts von aussen
  text.querySelectorAll<HTMLElement>('[data-level]').forEach((e) => e.replaceWith(icon(e.dataset.level as Level, e.dataset.fill)));
  text.scrollTop = 0;
  $('helptabs').querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-checked', String(i === at)));
}

export function setupMenu(): void {
  const open = $('menuopen'), menu = $('menu'), help = $<HTMLDialogElement>('help');
  const toggle = (on: boolean) => { menu.hidden = !on; open.setAttribute('aria-expanded', String(on)); };
  open.addEventListener('click', () => toggle(menu.hidden));
  document.addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest('#menu, #menuopen')) toggle(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { toggle(false); open.focus(); } });
  $('helpopen').addEventListener('click', () => {
    toggle(false);
    showTab(0);
    help.showModal();
    help.focus(); // sonst ist gleich der erste Knopf umrahmt
    $('helptext').scrollTop = 0;
  });
  $('helpclose').addEventListener('click', () => help.close());
  help.addEventListener('close', () => open.focus());
  $('helptabs').querySelectorAll('button').forEach((b, i) => b.addEventListener('click', () => showTab(i)));
}
