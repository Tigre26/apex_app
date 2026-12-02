// Icona dell'app installata, del colore scelto nelle impostazioni.
// Il telefono legge l'icona dal "manifest" al momento dell'installazione: se il colore è personalizzato,
// sostituisco il manifest con uno generato qui, con le icone disegnate del colore giusto.

const DEFAULT_MANIFEST = '/manifest.webmanifest';
const DEFAULT_APPLE = '/apple-touch-icon.png';

/** Disegna l'icona (sfondo colorato e montagna bianca) e la restituisce come PNG. */
function drawIcon(color: string, size: number, maskable: boolean): string {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return '';
  g.fillStyle = color;
  if (maskable) {
    // il telefono ritaglia l'icona a modo suo (cerchio, goccia...): sfondo pieno e disegno nella zona sicura
    g.fillRect(0, 0, size, size);
    const k = 0.7;
    g.translate((size * (1 - k)) / 2, (size * (1 - k)) / 2);
    g.scale((size * k) / 64, (size * k) / 64);
  } else {
    g.scale(size / 64, size / 64);
    g.beginPath();
    g.roundRect(0, 0, 64, 64, 14);
    g.fill();
  }
  g.fillStyle = '#fff';
  g.fill(new Path2D('M12 48 L28 18 L36 32 L42 24 L54 48 Z'));
  g.globalAlpha = 0.75;
  g.fill(new Path2D('M28 18 L33 27.5 L30 31 L26 26 Z'));
  return c.toDataURL('image/png');
}

let lastColor: string | undefined;
let lastBlob: string | undefined;

/** Imposta l'icona da usare quando si installa l'app (senza colore: quella originale). */
export function setAppIcon(color: string | undefined, bg: string) {
  if (color === lastColor) return;
  lastColor = color;
  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  const apple = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (lastBlob) {
    URL.revokeObjectURL(lastBlob);
    lastBlob = undefined;
  }
  if (!color) {
    if (manifest) manifest.href = DEFAULT_MANIFEST;
    if (apple) apple.href = DEFAULT_APPLE;
    return;
  }
  try {
    const o = location.origin;
    const icon192 = drawIcon(color, 192, false);
    const icon512 = drawIcon(color, 512, false);
    const mask512 = drawIcon(color, 512, true);
    if (!icon192) return;
    const json = {
      id: `${o}/`,
      name: 'Apex',
      short_name: 'Apex',
      description: 'Le mie uscite in bici: potenza, segmenti, forma.',
      lang: 'it',
      // in un manifest generato gli indirizzi devono essere completi
      start_url: `${o}/`,
      scope: `${o}/`,
      display: 'standalone',
      orientation: 'any',
      background_color: bg,
      theme_color: bg,
      icons: [
        { src: icon192, sizes: '192x192', type: 'image/png' },
        { src: icon512, sizes: '512x512', type: 'image/png' },
        { src: mask512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    };
    lastBlob = URL.createObjectURL(new Blob([JSON.stringify(json)], { type: 'application/manifest+json' }));
    if (manifest) manifest.href = lastBlob;
    // iPhone: usa questa al momento di "Aggiungi alla schermata Home"
    if (apple) apple.href = drawIcon(color, 180, true);
  } catch {
    /* browser vecchio: resta l'icona originale */
  }
}
