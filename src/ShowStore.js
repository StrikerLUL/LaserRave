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

/** Song parts of a show as { start, end, type, label }; unusable entries are dropped. */
export function sanitizeParts(list) {
    if (!Array.isArray(list)) return [];
    return list
        .filter(p => p && Number.isFinite(p.start) && p.start >= 0 && typeof p.type === 'string')
        .slice(0, 200)
        .map(p => ({ start: p.start, ...(Number.isFinite(p.end) ? { end: p.end } : {}), type: p.type, ...(p.label ? { label: String(p.label).slice(0, 80) } : {}) }))
        .sort((a, b) => a.start - b.start);
}

/** What gets stored for a song map; null when there is nothing user-made. */
export function extractShow(map, name = '') {
    if (!map) return null;
    const cues = sanitizeCues(map.cues || []);
    const grid = map.gridEdited && Array.isArray(map.beats)
        ? { beats: map.beats.map(b => ({ ...b })), bpm: map.bpm, drops: (map.sections || []).filter(s => s.isDropStart).map(s => s.startTime ?? s.start) }
        : null;
    const cameraPath = Array.isArray(map.cameraPath) && map.cameraPath.length ? map.cameraPath.map(k => ({ ...k })) : null;
    if (!cues.length && !grid && !cameraPath) return null;
    const parts = sanitizeParts(map.showParts);
    const show = { name: name || map.fileName || '', cues, grid, savedAt: Date.now() };
    if (cameraPath) show.cameraPath = cameraPath;
    if (parts.length) show.parts = parts;
    return show;
}

/** Puts a stored show back onto a freshly analysed (or cached) song map. */
export function applyShow(map, show) {
    if (!map || !show) return map;
    if (Array.isArray(show.cues)) map.cues = sanitizeCues(show.cues);
    if (Array.isArray(show.cameraPath)) map.cameraPath = sanitizeCameraPath(show.cameraPath);
    // the show's own song parts steer the laser motion (src/LaserChoreo.js)
    const parts = sanitizeParts(show.parts);
    if (parts.length) map.showParts = parts; else delete map.showParts;
    if (show.grid && Array.isArray(show.grid.beats) && show.grid.beats.length > 1) {
        map.beats = show.grid.beats.map(b => ({ ...b }));
        if (show.grid.bpm) map.bpm = show.grid.bpm;
        if (Array.isArray(show.grid.drops) && Array.isArray(map.sections)) placeDrops(map.sections, show.grid.drops, map.hopSec);
        map.gridEdited = true;
    }
    return map;
}

/**
 * Marks the drop starts of a stored show on the song's parts. A fresh
 * analysis can put a part boundary a little off the stored drop: such a
 * boundary is moved onto the drop (within 4 s), otherwise the part the drop
 * falls into is split there.
 */
export function placeDrops(sections, drops, hopSec = 0.023) {
    const st = s => s.startTime ?? s.start;
    const setStart = (s, t) => {
        if ('startTime' in s || !('start' in s)) s.startTime = t; else s.start = t;
        if ('startFrame' in s) s.startFrame = Math.round(t / hopSec);
    };
    const setEnd = (s, t) => {
        if ('endTime' in s || !('end' in s)) s.endTime = t; else s.end = t;
        if ('endFrame' in s) s.endFrame = Math.round(t / hopSec);
    };
    for (const s of sections) s.isDropStart = false;
    for (const t of drops.filter(Number.isFinite).sort((a, b) => a - b)) {
        let best = -1;
        sections.forEach((s, i) => { if (i > 0 && Math.abs(st(s) - t) < 4 && (best < 0 || Math.abs(st(s) - t) < Math.abs(st(sections[best]) - t))) best = i; });
        if (best > 0 && !(sections[best - 1].isDropStart && st(sections[best - 1]) >= t - 0.05)) {
            setStart(sections[best], t);
            setEnd(sections[best - 1], t);
            sections[best].type = 'drop';
            sections[best].isDropStart = true;
            continue;
        }
        const i = sections.findIndex(s => st(s) <= t && (s.endTime ?? s.end ?? Infinity) > t);
        if (i < 0) continue;
        if (Math.abs(st(sections[i]) - t) < 0.05) { sections[i].type = 'drop'; sections[i].isDropStart = true; continue; }
        const part = { ...sections[i], type: 'drop', isDropStart: true };
        setStart(part, t);
        setEnd(sections[i], t);
        sections.splice(i + 1, 0, part);
    }
    return sections;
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
            const cameraPath = sanitizeCameraPath(v.cameraPath), parts = sanitizeParts(v.parts);
            if (cameraPath.length) shows[k].cameraPath = cameraPath;
            if (parts.length) shows[k].parts = parts;
        }
    }
    return {
        shows,
        patterns: Array.isArray(data.patterns) ? data.patterns : [],
        settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
    };
}
