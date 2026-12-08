// Per-song "show files": everything the user programmed for a song (cues and
// beat-grid corrections), kept apart from the analysis cache. The cache drops
// old songs and is cleared whenever the analysis changes; a show never is.
// Also builds and reads whole-project exports (all shows, custom patterns,
// settings) as one JSON file.

import { sanitizeCues } from './Cues.js';
import { sanitizeCameraPath } from './CameraPath.js';

const DB_NAME = 'laserrave-shows';
const STORE = 'shows';
export const PROJECT_FORMAT = 'laserrave-project';
export const PROJECT_VERSION = 1;

/** Song id without the analysis version, so a new analysis keeps the show. */
export function showKey(cacheKey) {
    return String(cacheKey || '').replace(/^v\d+:/, '');
}

/** What gets stored for a song map; null when there is nothing user-made. */
export function extractShow(map, name = '') {
    if (!map) return null;
    const cues = sanitizeCues(map.cues || []);
    const grid = map.gridEdited && Array.isArray(map.beats)
        ? { beats: map.beats.map(b => ({ ...b })), bpm: map.bpm, drops: (map.sections || []).filter(s => s.isDropStart).map(s => s.start) }
        : null;
    const cameraPath = Array.isArray(map.cameraPath) && map.cameraPath.length ? map.cameraPath.map(k => ({ ...k })) : null;
    if (!cues.length && !grid && !cameraPath) return null;
    const show = { name: name || map.fileName || '', cues, grid, savedAt: Date.now() };
    if (cameraPath) show.cameraPath = cameraPath;
    return show;
}

/** Puts a stored show back onto a freshly analysed (or cached) song map. */
export function applyShow(map, show) {
    if (!map || !show) return map;
    if (Array.isArray(show.cues)) map.cues = sanitizeCues(show.cues);
    if (Array.isArray(show.cameraPath)) map.cameraPath = sanitizeCameraPath(show.cameraPath);
    if (show.grid && Array.isArray(show.grid.beats) && show.grid.beats.length > 1) {
        map.beats = show.grid.beats.map(b => ({ ...b }));
        if (show.grid.bpm) map.bpm = show.grid.bpm;
        if (Array.isArray(show.grid.drops) && Array.isArray(map.sections)) {
            const drops = new Set(show.grid.drops.map(t => Math.round(t * 10)));
            for (const s of map.sections) s.isDropStart = drops.has(Math.round(s.start * 10));
        }
        map.gridEdited = true;
    }
    return map;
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
const getIdb = () => (typeof indexedDB !== 'undefined' ? indexedDB : null);

function tx(idb, mode, fn) {
    return openDb(idb).then(db => new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const out = fn(t.objectStore(STORE));
        t.oncomplete = () => { db.close(); resolve(out && 'result' in out ? out.result : out); };
        t.onerror = () => { db.close(); reject(t.error); };
    }));
}

export async function getShow(key, idb = getIdb()) {
    if (!idb || !key) return null;
    try { return (await tx(idb, 'readonly', s => s.get(key))) || null; } catch (e) { return null; }
}

/** Saves (or, when show is null, deletes) the show of one song. */
export async function putShow(key, show, idb = getIdb()) {
    if (!idb || !key) return false;
    try {
        await tx(idb, 'readwrite', s => (show ? s.put(show, key) : s.delete(key)));
        return true;
    } catch (e) { return false; }
}

export async function getAllShows(idb = getIdb()) {
    if (!idb) return {};
    try {
        const [keys, vals] = await Promise.all([
            tx(idb, 'readonly', s => s.getAllKeys()),
            tx(idb, 'readonly', s => s.getAll()),
        ]);
        const out = {};
        (keys || []).forEach((k, i) => { out[k] = vals[i]; });
        return out;
    } catch (e) { return {}; }
}

/** One JSON object with everything worth keeping. */
export function buildProject({ shows = {}, patterns = [], settings = {} } = {}) {
    return { format: PROJECT_FORMAT, version: PROJECT_VERSION, exportedAt: new Date().toISOString(), shows, patterns, settings };
}

/** Validates an imported project; returns null when the file is not one. */
export function parseProject(data) {
    if (!data || typeof data !== 'object' || data.format !== PROJECT_FORMAT) return null;
    const shows = {};
    if (data.shows && typeof data.shows === 'object') {
        for (const [k, v] of Object.entries(data.shows)) {
            if (!v || typeof v !== 'object' || typeof k !== 'string' || k.length > 200) continue;
            shows[k] = {
                name: typeof v.name === 'string' ? v.name.slice(0, 200) : '',
                cues: sanitizeCues(Array.isArray(v.cues) ? v.cues : []),
                grid: v.grid && Array.isArray(v.grid.beats) ? {
                    beats: v.grid.beats.filter(b => b && Number.isFinite(b.time)).map(b => ({ ...b })),
                    bpm: Number(v.grid.bpm) || 0,
                    drops: Array.isArray(v.grid.drops) ? v.grid.drops.filter(Number.isFinite) : [],
                } : null,
                savedAt: Number(v.savedAt) || Date.now(),
            };
        }
    }
    return {
        shows,
        patterns: Array.isArray(data.patterns) ? data.patterns : [],
        settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
    };
}
