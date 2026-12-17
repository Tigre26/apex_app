import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUser } from '../auth';
import { addPhoto, deletePhoto, listPhotos, type Photo } from '../lib/photos';

/**
 * La mappa dell'uscita seguita dalle sue foto: si scorre verso destra come un album.
 * Toccando una foto si apre a schermo intero. `map` riceve la funzione che apre la scelta delle foto
 * (la mappa la mette in un tasto sopra lo zoom); senza mappa il tasto è disegnato qui.
 */
export function PhotoAlbum({
  activityId,
  map,
  mapHasButton,
}: {
  activityId: string;
  map: (onAddPhoto: () => void) => ReactNode;
  /** La mappa mostra già il tasto "aggiungi foto". */
  mapHasButton: boolean;
}) {
  const user = useUser();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slide, setSlide] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    let alive = true;
    setPhotos([]);
    setSlide(0);
    listPhotos(user.uid, activityId)
      .then((l) => {
        urls.current.push(...l.map((p) => p.url));
        if (alive) setPhotos(l);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user.uid, activityId]);
  // libero le immagini in memoria quando si esce dalla pagina
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const pick = () => inputRef.current?.click();
  const go = (i: number) => {
    const el = trackRef.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const list = [...files];
    const added: Photo[] = [];
    try {
      for (let k = 0; k < list.length; k++) {
        setBusy(list.length > 1 ? `Carico le foto… ${k + 1} di ${list.length}` : 'Carico la foto…');
        const p = await addPhoto(user.uid, activityId, list[k]);
        urls.current.push(p.url);
        added.push(p);
        setPhotos((old) => [...old, p]);
      }
    } catch (e) {
      setError(`Non sono riuscito a caricare la foto: ${(e as Error).message}`);
    } finally {
      setBusy(null);
      if (inputRef.current) inputRef.current.value = '';
    }
    // mostro la prima foto appena aggiunta
    if (added.length) requestAnimationFrame(() => go(photos.length + 1));
  }

  async function remove(p: Photo) {
    if (!confirm('Eliminare questa foto?')) return;
    try {
      await deletePhoto(user.uid, p.id);
      setPhotos((old) => {
        const next = old.filter((x) => x.id !== p.id);
        setOpen((o) => (o == null || !next.length ? null : Math.min(o, next.length - 1)));
        return next;
      });
    } catch (e) {
      alert(`Non sono riuscito a eliminare la foto: ${(e as Error).message}`);
    }
  }

  const total = photos.length + 1;
  return (
    <>
      <div
        ref={trackRef}
        className="album-track"
        onScroll={(e) => {
          const el = e.currentTarget;
          setSlide(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
        }}
      >
        <div className="album-slide">{map(pick)}</div>
        {photos.map((p, i) => (
          <div key={p.id} className="album-slide album-photo">
            <img src={p.url} alt={`Foto ${i + 1}`} onClick={() => setOpen(i)} />
          </div>
        ))}
      </div>
      {!mapHasButton && (
        <button type="button" className="album-add" onClick={pick} title="Aggiungi foto" aria-label="Aggiungi foto">
          📷 +
        </button>
      )}
      {photos.length > 0 && slide === 0 && (
        <button type="button" className="album-next" onClick={() => go(1)} aria-label="Guarda le foto">
          📷 {photos.length} ›
        </button>
      )}
      {photos.length > 0 && (
        <div className="album-dots" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <i key={i} className={i === slide ? 'on' : ''} onClick={() => go(i)} />
          ))}
        </div>
      )}
      {(busy || error) && <div className={'album-status' + (error ? ' error' : '')} onClick={() => setError(null)}>{busy ?? error}</div>}
      <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={(e) => onFiles(e.target.files)} />
      {open != null && photos[open] && (
        <Lightbox photos={photos} start={open} onClose={() => setOpen(null)} onDelete={remove} />
      )}
    </>
  );
}

/** Foto a schermo intero: si scorre fra le foto, X o Esc per chiudere. */
function Lightbox({ photos, start, onClose, onDelete }: { photos: Photo[]; start: number; onClose: () => void; onDelete: (p: Photo) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(start);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollLeft = start * el.clientWidth;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && el) el.scrollBy({ left: el.clientWidth, behavior: 'smooth' });
      if (e.key === 'ArrowLeft' && el) el.scrollBy({ left: -el.clientWidth, behavior: 'smooth' });
    };
    window.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', key);
      document.body.style.overflow = overflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const step = (d: number) => ref.current?.scrollBy({ left: d * ref.current.clientWidth, behavior: 'smooth' });
  const p = photos[Math.min(cur, photos.length - 1)];
  return (
    <div className="lightbox" role="dialog" aria-label="Foto">
      <div ref={ref} className="lightbox-track" onScroll={(e) => setCur(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}>
        {photos.map((x, i) => (
          <div key={x.id} className="lightbox-slide" onClick={onClose}>
            <img src={x.url} alt={`Foto ${i + 1}`} onClick={(e) => e.stopPropagation()} />
          </div>
        ))}
      </div>
      <div className="lightbox-bar">
        <span>
          {Math.min(cur, photos.length - 1) + 1} / {photos.length}
        </span>
        <button type="button" className="btn small ghost danger" onClick={() => p && onDelete(p)}>
          Elimina
        </button>
        <button type="button" className="btn small" onClick={onClose}>
          ✕ Chiudi
        </button>
      </div>
      {photos.length > 1 && (
        <>
          <button type="button" className="lightbox-arrow left" onClick={() => step(-1)} aria-label="Foto precedente">‹</button>
          <button type="button" className="lightbox-arrow right" onClick={() => step(1)} aria-label="Foto successiva">›</button>
        </>
      )}
    </div>
  );
}
