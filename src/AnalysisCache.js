// Caches finished song analyses in IndexedDB so a song that was analysed
// once loads instantly next time. Bump ANALYSIS_VERSION whenever the
// analysis output changes, so stale maps are not reused.

export const ANALYSIS_VERSION = 6; // 6: drops that come back after a short stop, notes per bar (barChroma), tempo changes; 5: drops checked on the bar grid (DropDetect.js); 4: instrument tracks (map.stems) + steady grid fitted to the kicks
const DB_NAME = 'laserrave-analysis';
const STORE = 'songMaps';
const MAX_ENTRIES = 40;

/** Cheap content fingerprint: name, length, rate and 4096 sampled values. */
export function fingerprintAudio(mono, sampleRate, name = '') {
    let h = 2166136261 >>> 0;
    const mix = (v) => { h ^= v; h = Math.imul(h, 16777619) >>> 0; };
    for (let i = 0; i < name.length; i++) mix(name.charCodeAt(i));
    mix(mono.length >>> 0); mix(sampleRate >>> 0);
    const step = Math.max(1, Math.floor(mono.length / 4096));
    for (let i = 0; i < mono.length; i += step) mix((Math.round(mono[i] * 32767) & 0xffff) >>> 0);
    return `v${ANALYSIS_VERSION}:${mono.length}:${sampleRate}:${h.toString(16)}`;
}

function openDb(idb) {
    return new Promise((resolve, reject) => {
        const req = idb.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function getIdb() {
    return (typeof indexedDB !== 'undefined') ? indexedDB : null;
}

export async function getCachedAnalysis(key, idb = getIdb()) {
    if (!idb) return null;
    try {
        const db = await openDb(idb);
        const entry = await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const r = tx.objectStore(STORE).get(key);
            r.onsuccess = () => resolve(r.result || null);
            r.onerror = () => reject(r.error);
        });
        db.close();
        return entry && entry.version === ANALYSIS_VERSION ? entry.map : null;
    } catch (e) {
        return null;
    }
}

export async function putCachedAnalysis(key, map, idb = getIdb()) {
    if (!idb || !map || map.isPlaceholder) return false;
    try {
        const db = await openDb(idb);
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            const store = tx.objectStore(STORE);
            store.put({ version: ANALYSIS_VERSION, savedAt: Date.now(), map }, key);
            // Keep the cache small: drop the oldest entries beyond MAX_ENTRIES
            const all = store.getAll();
            const keys = store.getAllKeys();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            keys.onsuccess = () => {
                const entries = (all.result || []).map((e, i) => ({ k: keys.result[i], t: e.savedAt || 0 }));
                if (entries.length > MAX_ENTRIES) {
                    entries.sort((a, b) => a.t - b.t);
                    for (const e of entries.slice(0, entries.length - MAX_ENTRIES)) store.delete(e.k);
                }
            };
        });
        db.close();
        return true;
    } catch (e) {
        return false;
    }
}
