// ── Setlist mode: a playlist saved as one show ───────────────────────────────
// Each entry keeps its song (as a Blob in IndexedDB), the transition into the
// next song and a copy of its cues, so a whole evening can be loaded and played
// with one click. The JSON export leaves the audio out (files can be GBs) and is
// applied to a queue by matching song names.

export const TRANSITIONS = ['crossfade', 'cut', 'blackout'];
export const TRANSITION_LABELS = { crossfade: 'Crossfade', cut: 'Harter Schnitt', blackout: 'Blackout-Pause' };
export const SETLIST_FORMAT = 'laserrave-setlist';

const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);

/** One clean setlist entry (without audio). */
export function normalizeEntry(e = {}) {
    const transition = TRANSITIONS.includes(e.transition) ? e.transition : 'crossfade';
    return {
        name: String(e.name || 'Song').slice(0, 200),
        transition,
        fadeSec: clamp(e.fadeSec, 0.5, 32, 6),
        pauseSec: clamp(e.pauseSec, 0, 30, 2),
        cues: Array.isArray(e.cues) ? e.cues : null,
    };
}

/**
 * What happens when `entry` ends and the next song starts.
 * `fallback` is the global crossfade setting for queues without a setlist.
 */
export function transitionPlan(entry, fallback = { crossfade: true, crossfadeSec: 6 }) {
    if (!entry || !entry.transition) {
        return fallback.crossfade !== false
            ? { mode: 'crossfade', fadeSec: fallback.crossfadeSec || 6 }
            : { mode: 'cut' };
    }
    if (entry.transition === 'crossfade') return { mode: 'crossfade', fadeSec: entry.fadeSec || 6 };
    if (entry.transition === 'blackout') return { mode: 'blackout', pauseSec: entry.pauseSec ?? 2 };
    return { mode: 'cut' };
}

/** Playlist items ({name, file, songMap, transition…}) → setlist record. */
export function buildSetlist(name, items, { withAudio = true } = {}) {
    return {
        format: SETLIST_FORMAT, v: 1,
        name: String(name || 'Setlist').slice(0, 120),
        savedAt: Date.now(),
        items: items.map(it => {
            const e = normalizeEntry({ ...it, cues: (it.songMap && it.songMap.cues && it.songMap.cues.length) ? it.songMap.cues : it.cues });
            if (withAudio && it.file) e.file = it.file;
            return e;
        }),
    };
}

/** Parses an exported setlist (JSON text or object); throws on wrong format. */
export function parseSetlist(data) {
    const obj = typeof data === 'string' ? JSON.parse(data) : data;
    if (!obj || obj.format !== SETLIST_FORMAT || !Array.isArray(obj.items)) throw new Error('Keine LaserRave-Setlist');
    return { format: SETLIST_FORMAT, v: 1, name: String(obj.name || 'Setlist'), savedAt: obj.savedAt || 0, items: obj.items.map(normalizeEntry) };
}

const baseName = n => String(n || '').toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').trim();

/**
 * Orders and annotates queue items after an imported setlist: matched songs
 * come first in setlist order with its transitions and cues, the rest follow.
 */
export function applySetlistToQueue(setlist, items) {
    const pool = items.slice();
    const ordered = [];
    let matched = 0;
    for (const e of setlist.items) {
        const i = pool.findIndex(it => baseName(it.name) === baseName(e.name));
        if (i < 0) continue;
        const it = pool.splice(i, 1)[0];
        it.transition = e.transition; it.fadeSec = e.fadeSec; it.pauseSec = e.pauseSec;
        if (e.cues) it.cues = e.cues;
        ordered.push(it); matched++;
    }
    return { items: ordered.concat(pool), matched, missing: setlist.items.length - matched };
}

/** Moves an item within the list (for ↑/↓ buttons). Returns the new index. */
export function moveItem(list, from, to) {
    if (from < 0 || from >= list.length) return from;
    const t = Math.max(0, Math.min(list.length - 1, to));
    const [it] = list.splice(from, 1);
    list.splice(t, 0, it);
    return t;
}

// ── IndexedDB store (with audio) ──────────────────────────────
const DB = 'laserrave-setlists', STORE = 'setlists';

function openDb(idb) {
    return new Promise((resolve, reject) => {
        if (!idb) { reject(new Error('IndexedDB nicht verfügbar')); return; }
        const req = idb.open(DB, 1);
        req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'name' }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
function tx(idb, mode, fn) {
    return openDb(idb).then(db => new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => { db.close(); resolve(req && req.result); };
        t.onerror = () => { db.close(); reject(t.error); };
        t.onabort = () => { db.close(); reject(t.error); };
    }));
}
const defaultIdb = () => (typeof indexedDB !== 'undefined' ? indexedDB : null);
export const saveSetlist = (sl, idb = defaultIdb()) => tx(idb, 'readwrite', s => s.put(sl));
export const loadSetlist = (name, idb = defaultIdb()) => tx(idb, 'readonly', s => s.get(name));
export const deleteSetlist = (name, idb = defaultIdb()) => tx(idb, 'readwrite', s => s.delete(name));
export const listSetlists = (idb = defaultIdb()) => tx(idb, 'readonly', s => s.getAllKeys());
