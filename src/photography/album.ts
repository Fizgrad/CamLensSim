import type { SimulatorState } from '../state/simulator';

export interface Setup {
  state: SimulatorState;
  character?: string;
  stance: string;
}

export interface Photo extends Setup {
  id: string;
  time: number;
  image: Blob;
  dng?: Blob;
  width: number;
  height: number;
  method: string;
}

export function encode(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('照片编码失败')), 'image/png'));
}

// Structured cloning preserves infinity focus, unlike JSON.
async function transaction<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('camlens-photos', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('photos', { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('photos', mode);
      const r = request(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(r.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export const loadPhotos = async () => {
  const photos: Photo[] = await transaction('readonly', store => store.getAll());
  return photos.sort((a,b) => b.time - a.time);
};
export const savePhoto = (photo: Photo) => transaction('readwrite', store => store.put(photo));
export const deletePhoto = (id: string) => transaction('readwrite', store => store.delete(id));
