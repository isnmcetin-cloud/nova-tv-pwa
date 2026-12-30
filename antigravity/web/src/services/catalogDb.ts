import type { CatalogData } from '../types/iptv';

/**
 * NOVA TV 2.0 — IndexedDB Persistent Catalog Store
 *
 * Stores large IPTV catalogs (50,000+ movies, 40,000+ series, 10,000+ channels = ~20-30 MB)
 * persistently inside the iOS Home Screen PWA without hitting localStorage's 5 MB quota.
 * Never stores plaintext passwords.
 */

const DB_NAME = 'nova_tv_catalog_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'catalogs';

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openCatalogDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbSupported()) {
      reject(new Error('INDEXEDDB_UNAVAILABLE'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('INDEXEDDB_OPEN_FAILED'));
  });
}

export async function saveCatalogToIndexedDb(sourceId: string, catalog: CatalogData): Promise<boolean> {
  if (!isIndexedDbSupported()) return false;
  try {
    const db = await openCatalogDb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(catalog, sourceId);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    return false;
  }
}

export async function loadCatalogFromIndexedDb(sourceId: string): Promise<CatalogData | null> {
  if (!isIndexedDbSupported()) return null;
  try {
    const db = await openCatalogDb();
    return await new Promise<CatalogData | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(sourceId);
      req.onsuccess = () => {
        db.close();
        const val = req.result as CatalogData | undefined;
        resolve(val && typeof val === 'object' && Array.isArray(val.movies) ? val : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteCatalogFromIndexedDb(sourceId: string): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openCatalogDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(sourceId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

export async function clearAllCatalogsFromIndexedDb(): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openCatalogDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}
