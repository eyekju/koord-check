// Installation als App: Wo der Browser es anbietet, fragt er selbst, sonst steht da, wie es geht.

/** Nur in Chromium-Browsern, darum nicht in den Typen von TypeScript. */
interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const IPHONE = '<ol><li>Öffne diese Seite in Safari.</li><li>Tippe auf «Teilen» (Quadrat mit Pfeil nach oben).</li><li>Wähle «Zum Home-Bildschirm».</li></ol>';
const ANDROID = '<ol><li>Öffne diese Seite in Chrome.</li><li>Tippe oben rechts auf die drei Punkte.</li><li>Wähle «Zum Startbildschirm hinzufügen» und dann «Installieren».</li></ol>';
const DESKTOP = '<p>In Chrome oder Edge: Klicke rechts in der Adresszeile auf das Symbol «Installieren».</p>';

export function setupInstall(): void {
  const item = document.getElementById('install')!;
  const help = document.getElementById('installhelp') as HTMLDialogElement;
  let prompt: InstallPrompt | null = null;
  const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  item.hidden = installed;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e as InstallPrompt; });
  window.addEventListener('appinstalled', () => { item.hidden = true; });
  item.addEventListener('click', async () => {
    document.getElementById('menu')!.hidden = true;
    document.getElementById('menuopen')!.setAttribute('aria-expanded', 'false');
    if (prompt) {
      const p = prompt;
      prompt = null; // gilt nur einmal, der Browser meldet sich sonst neu
      await p.prompt();
      return;
    }
    const agent = navigator.userAgent;
    const apple = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
    document.getElementById('installtext')!.innerHTML = `${apple ? IPHONE : /Android/.test(agent) ? ANDROID : DESKTOP}<p>Danach startet Finalfinder wie eine App, ohne Adresszeile.</p>`;
    help.showModal();
    help.focus();
  });
}
