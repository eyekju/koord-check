// Installation als App: Wo der Browser es anbietet, fragt er direkt, sonst stehen da die Schritte für diesen Browser.

/** Nur in Chromium-Browsern, darum nicht in den Typen von TypeScript. */
interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
declare global { interface Window { installPrompt?: InstallPrompt | null } }

const OFF = 'koord-check-install';
const $ = (id: string) => document.getElementById(id)!;
const list = (...steps: string[]): string => `<ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol>`;

/** Die Schritte für einen Browser. Der Text ist fest, aus dem Namen des Browsers wird nur ausgewählt. */
export function steps(agent: string, touch: number): string {
  const add = '«App installieren» oder «Zum Startbildschirm hinzufügen»';
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touch > 1)) {
    return list('Tippe auf «Teilen» (Quadrat mit Pfeil nach oben).', 'Wähle «Zum Home-Bildschirm».');
  }
  if (!/Android/.test(agent)) return list('Öffne das Menü des Browsers.', 'Wähle «Installieren». Nicht jeder Browser am Computer kann das.');
  if (/; wv\)/.test(agent)) return list('Diese Ansicht gehört zu einer anderen App. Öffne die Seite zuerst im Browser.', 'Tippe dort nochmals auf «App installieren».');
  if (/SamsungBrowser/.test(agent)) return list('Tippe unten rechts auf das Menü mit den drei Strichen.', 'Wähle «Seite hinzufügen zu» und dann «Startbildschirm».');
  return list('Tippe auf das Menü mit den drei Punkten.', `Wähle ${add}.`);
}

export function setupInstall(): void {
  const item = $('install'), hint = $('installhint'), now = $('installnow');
  const help = $('installhelp') as HTMLDialogElement;
  const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  let off = installed;
  try { off ||= localStorage.getItem(OFF) === '1'; } catch { /* privat surfen */ }

  const paint = () => {
    hint.hidden = off || !(window.installPrompt || matchMedia('(pointer: coarse)').matches);
    now.hidden = !window.installPrompt;
  };
  const hide = () => {
    off = true;
    try { localStorage.setItem(OFF, '1'); } catch { /* gilt dann bis zum Neuladen */ }
    paint();
  };
  const ask = async () => {
    const p = window.installPrompt!;
    window.installPrompt = null; // gilt nur einmal, der Browser meldet sich sonst neu
    help.close();
    paint();
    await p.prompt();
  };
  const start = () => {
    $('menu').hidden = true;
    $('menuopen').setAttribute('aria-expanded', 'false');
    if (window.installPrompt) { void ask(); return; }
    $('installtext').innerHTML = steps(navigator.userAgent, navigator.maxTouchPoints);
    help.showModal();
    help.focus();
  };

  item.hidden = installed;
  item.addEventListener('click', start);
  $('installadd').addEventListener('click', start);
  $('installoff').addEventListener('click', hide);
  now.addEventListener('click', () => void ask());
  // Das Angebot des Browsers kann auch erst kommen, wenn die Schritte schon offen sind. index.html merkt es sich.
  window.addEventListener('beforeinstallprompt', paint);
  window.addEventListener('appinstalled', () => { item.hidden = true; hide(); });
  paint();
}
