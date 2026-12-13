/**
 * db.js
 * Persistance locale hors-ligne via IndexedDB (capacité adaptée aux photos & croquis).
 * Fallback automatique en mémoire si IndexedDB est indisponible.
 */

const DB_NAME = 'VisiteMaisonDB';
const DB_VERSION = 1;
const STORE_HOUSES = 'houses';

let memoryFallback = new Map();

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB non supporté'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_HOUSES)) {
        db.createObjectStore(STORE_HOUSES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllHouses() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HOUSES, 'readonly');
      const store = tx.objectStore(STORE_HOUSES);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return Array.from(memoryFallback.values()).sort(
      (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)
    );
  }
}

export async function saveHouse(house) {
  house.updatedAt = new Date().toISOString();
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HOUSES, 'readwrite');
      tx.objectStore(STORE_HOUSES).put(house);
      tx.oncomplete = () => resolve(house);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memoryFallback.set(house.id, house);
    return house;
  }
}

export async function deleteHouse(id) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HOUSES, 'readwrite');
      tx.objectStore(STORE_HOUSES).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memoryFallback.delete(id);
    return true;
  }
}
