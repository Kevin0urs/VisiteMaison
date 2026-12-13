/**
 * firebaseSync.js
 * Synchronisation collaborative temps réel via Firebase (Firestore + Auth optionnelle)
 * avec fonctionnement hors-ligne et sauvegarde locale IndexedDB conservée en permanence.
 *
 * Les imports Firebase sont dynamiques afin que l'application reste 100 % fonctionnelle
 * hors-ligne même sans accès au CDN gstatic.com.
 */

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDWtU5ofwCfHjG7ytonSL3rJZY59YuewXQ',
  authDomain: 'visitemaison-5bef5.firebaseapp.com',
  projectId: 'visitemaison-5bef5',
  storageBucket: 'visitemaison-5bef5.firebasestorage.app',
  messagingSenderId: '102612195139',
  appId: '1:102612195139:web:2c756b4e4bc302a68dc1f6',
  measurementId: 'G-45VD7B8L11'
};

const SDK_VERSION = '13.5.0';
const SETTINGS_KEY = 'visitemaison_sync_settings';

let fbApp = null;
let db = null;
let auth = null;
let fsMod = null;
let authMod = null;
let unsubscribeHouses = null;
let unsubscribeAuth = null;
let initPromise = null;
let authListeners = new Set();

export function getSyncSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return {
    enabled: true,
    workspaceId: 'notre-maison',
    userName: ''
  };
}

export function saveSyncSettings(partial) {
  const next = { ...getSyncSettings(), ...partial };
  if (next.workspaceId) {
    next.workspaceId = next.workspaceId
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'notre-maison';
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

/**
 * Initialise Firebase dynamiquement (Firestore + Auth anonyme si activée).
 */
export async function initFirebase() {
  if (db) return { db, auth, fsMod, authMod };
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const base = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;
    const appMod = await import(`${base}/firebase-app.js`);
    fsMod = await import(`${base}/firebase-firestore.js`);
    authMod = await import(`${base}/firebase-auth.js`);

    fbApp = appMod.getApps?.().length ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
    try {
      db = fsMod.initializeFirestore(fbApp, {
        experimentalAutoDetectLongPolling: true,
        useFetchStreams: false
      });
    } catch {
      db = fsMod.getFirestore(fbApp);
    }
    auth = authMod.getAuth(fbApp);

    // Récupérer le résultat éventuel d'une redirection mobile Google
    try {
      await authMod.getRedirectResult(auth);
    } catch (err) {
      console.warn('[Firebase Auth] Redirect result :', err?.message || err);
    }

    // Notifier l'application des changements d'état de connexion
    if (!unsubscribeAuth) {
      unsubscribeAuth = authMod.onAuthStateChanged(auth, (user) => {
        for (const cb of authListeners) {
          cb(user);
        }
      });
    }

    return { db, auth, fsMod, authMod };
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

/**
 * Réduit une DataURL d'image pour respecter largement la limite Firestore (1 Mio / document).
 */
function ensureCloudPhotoSize(dataUrl, maxChars = 650000) {
  if (!dataUrl || dataUrl.length <= maxChars) return Promise.resolve(dataUrl);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.sqrt(maxChars / dataUrl.length) * 0.9;
      const w = Math.max(320, Math.round(img.width * scale));
      const h = Math.max(240, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.65));
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

function getWorkspaceHousesCol(workspaceId) {
  return fsMod.collection(db, 'workspaces', workspaceId, 'houses');
}

function getHouseDocRef(workspaceId, houseId) {
  return fsMod.doc(db, 'workspaces', workspaceId, 'houses', houseId);
}

function getHousePhotosCol(workspaceId, houseId) {
  return fsMod.collection(db, 'workspaces', workspaceId, 'houses', houseId, 'photos');
}

function withTimeout(promise, ms = 10000, label = 'Firebase') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} ne répond pas (délai dépassé). Vérifiez que Firestore Database est activé et les règles configurées.`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function onAuthChange(callback) {
  authListeners.add(callback);
  if (auth) callback(auth.currentUser || null);
  return () => authListeners.delete(callback);
}

export function getCurrentUser() {
  return auth?.currentUser || null;
}

/**
 * Connexion Google minimaliste : aucun scope supplémentaire n'est demandé,
 * uniquement l'identité e-mail de base requise par les règles Firestore.
 */
export async function signInWithGoogle() {
  await withTimeout(initFirebase(), 10000, 'Connexion Firebase');
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const res = await authMod.signInWithPopup(auth, provider);
    return res.user;
  } catch (err) {
    if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-this-environment') {
      await authMod.signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

export async function signOutGoogle() {
  stopCloudListener();
  if (!auth || !authMod) return;
  await authMod.signOut(auth);
}

function formatFirestoreError(err) {
  const code = err?.code || '';
  const msg = String(err?.message || err || '');
  if (code === 'permission-denied' || msg.includes('PERMISSION_DENIED') || msg.includes('Permission denied')) {
    if (!auth?.currentUser) {
      return 'Connexion Google requise pour accéder aux données partagées.';
    }
    return `Accès refusé pour ${auth.currentUser.email || 'ce compte'}. Vérifiez la liste blanche dans les règles Firestore.`;
  }
  if (code === 'unavailable' || msg.includes('offline')) {
    return 'Firebase injoignable. Vos données restent sauvegardées en local.';
  }
  return msg || 'Erreur de synchronisation Firebase';
}

/**
 * Envoie une fiche maison vers Firestore.
 * Les photos sont stockées dans une sous-collection dédiée pour éviter la limite de 1 Mio.
 */
export async function pushHouseToCloud(house) {
  const settings = getSyncSettings();
  if (!settings.enabled || !navigator.onLine) return false;

  await withTimeout(initFirebase(), 10000, 'Connexion Firebase');
  const wsId = settings.workspaceId || 'notre-maison';

  const { photos = [], ...houseData } = house;
  houseData.updatedAt = house.updatedAt || new Date().toISOString();
  houseData.updatedBy = settings.userName || 'Collaborateur';
  houseData.photoCount = photos.length;

  // Vérification de sécurité pour le croquis manuscrit
  if (houseData.sketchDataUrl && houseData.sketchDataUrl.length > 700000) {
    houseData.sketchDataUrl = await ensureCloudPhotoSize(houseData.sketchDataUrl, 500000);
  }

  try {
    await withTimeout(
      fsMod.setDoc(getHouseDocRef(wsId, house.id), houseData, { merge: true }),
      10000,
      'Écriture Firestore'
    );
  } catch (err) {
    throw new Error(formatFirestoreError(err));
  }

  // Synchronisation de la sous-collection photos
  const photosCol = getHousePhotosCol(wsId, house.id);
  const existingSnap = await withTimeout(fsMod.getDocs(photosCol), 10000, 'Lecture photos Firestore');
  const existingIds = new Set(existingSnap.docs.map((d) => d.id));
  const localIds = new Set();

  for (const p of photos) {
    localIds.add(p.id);
    if (!existingIds.has(p.id)) {
      const compactUrl = await ensureCloudPhotoSize(p.dataUrl);
      if (compactUrl) {
        await withTimeout(
          fsMod.setDoc(fsMod.doc(photosCol, p.id), {
            id: p.id,
            room: p.room || 'Autre',
            comment: p.comment || '',
            dataUrl: compactUrl,
            createdAt: p.createdAt || new Date().toISOString()
          }),
          15000,
          'Envoi photo Firestore'
        );
      }
    } else {
      // Mettre à jour les métadonnées (pièce / commentaire) sans réuploader l'image
      await withTimeout(
        fsMod.setDoc(
          fsMod.doc(photosCol, p.id),
          { room: p.room || 'Autre', comment: p.comment || '' },
          { merge: true }
        ),
        10000,
        'Mise à jour photo Firestore'
      );
    }
  }

  // Supprimer du cloud les photos supprimées localement
  for (const remoteId of existingIds) {
    if (!localIds.has(remoteId)) {
      await withTimeout(fsMod.deleteDoc(fsMod.doc(photosCol, remoteId)), 10000, 'Suppression photo Firestore');
    }
  }

  return true;
}

/**
 * Récupère les photos d'une maison depuis la sous-collection Firestore.
 */
export async function fetchHousePhotosFromCloud(houseId) {
  const settings = getSyncSettings();
  if (!settings.enabled || !navigator.onLine) return null;
  await initFirebase();
  const wsId = settings.workspaceId || 'notre-maison';
  const snap = await fsMod.getDocs(getHousePhotosCol(wsId, houseId));
  return snap.docs.map((d) => d.data());
}

/**
 * Supprime une maison (et sa sous-collection photos) dans Firestore.
 */
export async function deleteHouseFromCloud(houseId) {
  const settings = getSyncSettings();
  if (!settings.enabled || !navigator.onLine) return false;
  await initFirebase();
  const wsId = settings.workspaceId || 'notre-maison';

  const photosSnap = await fsMod.getDocs(getHousePhotosCol(wsId, houseId));
  for (const d of photosSnap.docs) {
    await fsMod.deleteDoc(d.ref);
  }
  await fsMod.deleteDoc(getHouseDocRef(wsId, houseId));
  return true;
}

/**
 * Pousse toutes les fiches locales vers Firestore (utile lors de la première connexion).
 */
export async function pushAllLocalHouses(houses) {
  const results = [];
  for (const h of houses) {
    await pushHouseToCloud(h);
    results.push(h.id);
  }
  return results.length;
}

/**
 * Arrête l'écoute temps réel Firestore.
 */
export function stopCloudListener() {
  if (typeof unsubscribeHouses === 'function') {
    unsubscribeHouses();
    unsubscribeHouses = null;
  }
}

/**
 * Récupère immédiatement toutes les fiches d'un espace (requête HTTP simple, fiable sur mobile).
 */
export async function pullAllHousesFromCloud() {
  const settings = getSyncSettings();
  if (!settings.enabled || !navigator.onLine) return null;
  await withTimeout(initFirebase(), 10000, 'Connexion Firebase');
  const wsId = settings.workspaceId || 'notre-maison';
  try {
    const snap = await withTimeout(fsMod.getDocs(getWorkspaceHousesCol(wsId)), 10000, 'Lecture Firestore');
    return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  } catch (err) {
    throw new Error(formatFirestoreError(err));
  }
}

/**
 * Démarre l'écoute temps réel de l'espace partagé sur Firestore.
 * Effectue d'abord une lecture directe (getDocs) pour éviter les blocages WebChannel sur mobile
 * et remonter immédiatement les erreurs de droits (403 / permission-denied).
 * @param {Function} onRemoteSnapshot - appelé avec { houses, deletedIds }
 * @param {Function} onStatus - appelé avec ('syncing' | 'online' | 'offline' | 'error', message)
 */
export async function startCloudListener(onRemoteSnapshot, onStatus) {
  stopCloudListener();
  const settings = getSyncSettings();
  if (!settings.enabled) {
    onStatus?.('offline', 'Synchro désactivée (local uniquement)');
    return;
  }
  if (!navigator.onLine) {
    onStatus?.('offline', 'Hors-ligne (sauvegarde locale)');
    return;
  }

  onStatus?.('syncing', 'Connexion à Firebase...');
  try {
    await withTimeout(initFirebase(), 10000, 'Connexion Firebase');
    if (!auth?.currentUser) {
      onStatus?.('offline', 'Connexion Google requise pour synchroniser');
      return;
    }
    const wsId = settings.workspaceId || 'notre-maison';

    // 1. Lecture HTTP immédiate (détecte tout de suite un 403 / règles Firestore invalides)
    try {
      const initialSnap = await withTimeout(fsMod.getDocs(getWorkspaceHousesCol(wsId)), 10000, 'Lecture Firestore');
      const initialHouses = initialSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
      onRemoteSnapshot({ houses: initialHouses, deletedIds: [] });
      onStatus?.('online', `Synchro active (${wsId}) • ${initialHouses.length} fiche(s)`);
    } catch (readErr) {
      onStatus?.('error', formatFirestoreError(readErr));
      return; // Ne pas démarrer un onSnapshot voué à boucler
    }

    // 2. Écoute temps réel continue
    unsubscribeHouses = fsMod.onSnapshot(
      getWorkspaceHousesCol(wsId),
      async (snapshot) => {
        const remoteHouses = snapshot.docs.map((d) => ({ ...d.data(), id: d.id }));
        const deletedIds = snapshot
          .docChanges()
          .filter((c) => c.type === 'removed')
          .map((c) => c.doc.id);

        onRemoteSnapshot({ houses: remoteHouses, deletedIds });
        onStatus?.('online', `Synchro active (${wsId}) • ${remoteHouses.length} fiche(s)`);
      },
      (err) => {
        console.error('[Firebase] Erreur snapshot :', err);
        onStatus?.('error', formatFirestoreError(err));
      }
    );
  } catch (err) {
    console.error('[Firebase] Erreur init :', err);
    onStatus?.('error', formatFirestoreError(err));
  }
}
