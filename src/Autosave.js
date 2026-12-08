// Automatisch speichern: a snapshot of the session (scene look, stage layout,
// studio overrides, unsaved stage-builder draft, song + position) kept in
// localStorage, plus the song files in IndexedDB, so a crash or reload does
// not lose the show. Pure helpers here; the UI is src/features/autosave.js.

import { SCENE_CONTROLS } from './PresetShare.js';

export const AUTOSAVE_KEY = 'laserrave.autosave.v1';
export const AUTOSAVE_MAX_AGE_MS = 14 * 24 * 3600 * 1000;
const DB_NAME = 'laserrave-autosave';
const STORE = 'songs';
export const MAX_SONG_BYTES = 300 * 1024 * 1024; // all autosaved song files together

export function buildSnapshot({ cfg = {}, layout = null, lasers = [], builderDraft = null, songs = [], current = -1, position = 0, now = Date.now() } = {}) {
    const scene = {};
    for (const c of SCENE_CONTROLS) if (cfg[c.key] !== undefined) scene[c.key] = cfg[c.key];
    return {
        v: 1, savedAt: now, scene,
        layout: layout || null,
        lasers: Array.isArray(lasers) ? lasers : [],
        builderDraft: Array.isArray(builderDraft) ? builderDraft : null,
        songs: songs.map(s => String(s)).slice(0, 50),
        current: current | 0,
        position: Math.max(0, +position || 0),
    };
}

export function parseSnapshot(raw, now = Date.now()) {
    let s;
    try { s = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { return null; }
    if (!s || s.v !== 1 || typeof s.savedAt !== 'number') return null;
    if (now - s.savedAt > AUTOSAVE_MAX_AGE_MS) return null;
    return {
        v: 1, savedAt: s.savedAt,
        scene: s.scene && typeof s.scene === 'object' ? s.scene : {},
        layout: s.layout && typeof s.layout === 'object' ? s.layout : null,
        lasers: Array.isArray(s.lasers) ? s.lasers : [],
        builderDraft: Array.isArray(s.builderDraft) ? s.builderDraft : null,
        songs: Array.isArray(s.songs) ? s.songs.filter(x => typeof x === 'string') : [],
        current: Number.isInteger(s.current) ? s.current : -1,
        position: Math.max(0, +s.position || 0),
    };
}

/** Same session content (ignores the time stamp)? */
export function sameSession(a, b) {
    if (!a || !b) return false;
    const strip = s => JSON.stringify({ ...s, savedAt: 0, position: Math.round((s.position || 0) / 5) });
    return strip(a) === strip(b);
}

/** Is there anything in the snapshot worth offering to restore? */
export function hasContent(s) {
    return !!s && (s.songs.length > 0 || s.lasers.length > 0 || !!s.builderDraft || !!s.layout);
}

/** Short German summary for the restore banner. */
export function describeSnapshot(s, now = Date.now()) {
    const min = Math.round((now - s.savedAt) / 60000);
    const when = min < 1 ? 'gerade eben' : min < 60 ? `vor ${min} Min.` : min < 48 * 60 ? `vor ${Math.round(min / 60)} Std.` : `vor ${Math.round(min / 1440)} Tagen`;
    const parts = [];
    if (s.songs.length) parts.push(s.songs.length === 1 ? `Song „${s.songs[0]}“` : `${s.songs.length} Songs`);
    if (s.lasers.length) parts.push(`${s.lasers.length} Laser-Einstellungen`);
    if (s.builderDraft) parts.push('ungespeicherter Bühnenaufbau');
    else if (s.layout) parts.push('eigener Bühnenaufbau');
    return `Letzte Sitzung (${when}): ${parts.join(', ') || 'Einstellungen'}`;
}

/** Which files to keep: newest playlist order, within the byte budget. */
export function pickSongsToStore(items, budget = MAX_SONG_BYTES) {
    const out = [];
    let used = 0;
    for (const it of items || []) {
        const size = (it && it.file && it.file.size) || 0;
        if (!it || !it.file || !it.name || used + size > budget) continue;
        used += size;
        out.push(it);
    }
    return out;
}

// ── IndexedDB for the audio files ──
function openDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
function tx(db, mode, fn) {
    return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const st = t.objectStore(STORE);
        const out = fn(st);
        t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
        t.onerror = () => reject(t.error);
    });
}

/** Stores the files (File/Blob) by name and removes files no longer listed. */
export async function storeSongFiles(items) {
    const db = await openDb();
    try {
        const keys = await tx(db, 'readonly', st => st.getAllKeys());
        const want = new Set(items.map(i => i.name));
        await tx(db, 'readwrite', st => {
            for (const k of keys) if (!want.has(k)) st.delete(k);
            for (const it of items) if (!keys.includes(it.name)) st.put(it.file, it.name);
        });
    } finally { db.close(); }
}

export async function loadSongFiles(names) {
    const db = await openDb();
    try {
        const out = [];
        for (const n of names) {
            const blob = await tx(db, 'readonly', st => st.get(n));
            if (blob) out.push({ name: n, file: blob instanceof File ? blob : new File([blob], n, { type: blob.type }) });
        }
        return out;
    } finally { db.close(); }
}
