// Foto delle uscite. Con il piano gratuito di Firebase non c'è lo spazio file (Storage), quindi ogni foto,
// ridotta e compressa in JPEG, sta in un documento Firestore (massimo 1 MiB): circa 200-500 kB a foto.
import { Bytes, collection, deleteDoc, doc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase';

export interface Photo {
  id: string;
  activityId: string;
  createdAt: number;
  w: number;
  h: number;
  /** Indirizzo locale dell'immagine (blob:), da liberare con URL.revokeObjectURL. */
  url: string;
}

const photosCol = (uid: string) => collection(db, 'users', uid, 'photos');
/** Lato lungo massimo della foto salvata (px). */
const MAX_SIDE = 1600;
/** Peso massimo della foto salvata: sotto il limite di 1 MiB del documento. */
const MAX_BYTES = 900_000;

/** Riduce la foto a MAX_SIDE e la comprime in JPEG finché non sta sotto MAX_BYTES (rispetta la rotazione del telefono). */
export async function shrinkPhoto(file: Blob): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    for (const [side, q] of [
      [MAX_SIDE, 0.82],
      [MAX_SIDE, 0.7],
      [1280, 0.7],
      [1024, 0.65],
      [800, 0.6],
    ] as const) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k));
      const h = Math.max(1, Math.round(bmp.height * k));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', q));
      if (blob && blob.size <= MAX_BYTES) return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h };
    }
  } finally {
    bmp.close();
  }
  throw new Error('Foto troppo pesante anche dopo averla ridotta');
}

const toUrl = (b: Uint8Array) => URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/jpeg' }));

/** Foto di un'uscita, dalla più vecchia alla più nuova. */
export async function listPhotos(uid: string, activityId: string): Promise<Photo[]> {
  const snap = await getDocs(query(photosCol(uid), where('activityId', '==', activityId)));
  return snap.docs
    .map((d) => {
      const x = d.data() as { activityId: string; createdAt: number; w: number; h: number; data: Bytes };
      return { id: d.id, activityId: x.activityId, createdAt: x.createdAt, w: x.w, h: x.h, url: toUrl(x.data.toUint8Array()) };
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Aggiunge una foto all'uscita. */
export async function addPhoto(uid: string, activityId: string, file: Blob): Promise<Photo> {
  const { bytes, w, h } = await shrinkPhoto(file);
  const ref = doc(photosCol(uid));
  const createdAt = Date.now();
  await setDoc(ref, { activityId, createdAt, w, h, data: Bytes.fromUint8Array(bytes) });
  return { id: ref.id, activityId, createdAt, w, h, url: toUrl(bytes) };
}

export async function deletePhoto(uid: string, id: string) {
  await deleteDoc(doc(photosCol(uid), id));
}

/** Cancella tutte le foto di un'uscita (quando si elimina l'uscita). */
export async function deleteActivityPhotos(uid: string, activityId: string) {
  const snap = await getDocs(query(photosCol(uid), where('activityId', '==', activityId)));
  await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
}
