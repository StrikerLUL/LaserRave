// ═══════════════════════════════════════════════════════════════════════
//  Show templates — save the look of a show and put it on another song
//
//  A template keeps one block of cues (CueBlocks.js) per song part. On
//  another song every part takes the block of the same kind: the first drop
//  the first drop's, a third drop starts over with the first. Parts the
//  template does not have take the nearest kind (refrain ← drop, …).
//  Camera shots that are set relative to the stage come along.
//  UI: src/features/showTemplates.js
// ═══════════════════════════════════════════════════════════════════════

import { beatAt, copyBlock, namedParts, pasteBlock, timeOfBeat } from './CueBlocks.js';
import { CUE_ACTIONS } from './Cues.js';
import { makeCameraKey } from './CameraPath.js';

export const TEMPLATE_FORMAT = 'laserrave-template';
export const TEMPLATE_VERSION = 1;
export const TEMPLATE_SUFFIX = '.laserrave-vorlage.json';
const KEY = 'laserrave.templates.v1';
const MAX = 30;

/** Which kind of part stands in for a missing one, best first. */
const STAND_IN = {
    intro: ['break', 'strophe', 'outro'],
    strophe: ['break', 'intro', 'bridge'],
    break: ['bridge', 'strophe', 'intro'],
    buildup: ['strophe', 'break'],
    drop: ['refrain', 'strophe'],
    refrain: ['drop', 'strophe'],
    bridge: ['break', 'strophe'],
    outro: ['intro', 'break', 'strophe'],
};

/** Makes a template from the song's show. */
export function makeTemplate(map, name) {
    const cues = (map && map.cues) || [], beats = (map && map.beats) || [];
    if (!cues.length) throw new Error('Dieser Song hat noch keine Show. Erst Cues setzen oder „Show automatisch erstellen“.');
    if (beats.length < 8) throw new Error('Der Song hat kein Beat-Raster.');
    const camera = (map.cameraPath || []).filter(k => k.view);
    const parts = namedParts(map).map(p => {
        const b0 = beatAt(beats, p.start);
        const shots = camera.filter(k => k.time >= p.start - 0.05 && k.time < p.end - 0.05)
            .map(k => ({ at: Math.round((beatAt(beats, k.time) - b0) * 1000) / 1000, view: k.view, fov: k.fov, ease: k.ease, ...(k.pulse ? { pulse: k.pulse } : {}), ...(k.note ? { note: k.note } : {}) }));
        return { type: p.type, n: p.n, ...copyBlock(cues, beats, p.start, p.end), ...(shots.length ? { camera: shots } : {}) };
    });
    return { format: TEMPLATE_FORMAT, version: TEMPLATE_VERSION, name: String(name || 'Vorlage').slice(0, 80), bpm: map.bpm || 0, parts };
}

/** The template part that a song part takes its look from. */
export function pickPart(parts, type, n) {
    for (const t of [type, ...(STAND_IN[type] || [])]) {
        const same = parts.filter(p => p.type === t);
        if (same.length) return same[(n - 1) % same.length];
    }
    return parts[0] || null;
}

/** Writes the template onto a song: { cues, cameraPath|null, used } (the song map itself stays as it is). */
export function applyTemplate(map, tpl) {
    const parts = namedParts(map), beats = (map && map.beats) || [];
    if (!parts.length || beats.length < 8) throw new Error('Erst einen Song laden und analysieren lassen.');
    if (!tpl.parts.length) throw new Error('Die Vorlage ist leer.');
    const items = [], camera = [];
    let last = {}, used = 0;
    for (const p of parts) {
        const src = pickPart(tpl.parts, p.type, p.n);
        if (!src) continue;
        used++;
        const end = p.end - 1e-4;
        for (const c of pasteBlock([], [...beats], src, p.start, { end, replace: false })) if (c.time < p.end - 1e-3) items.push(fitted(c, p, beats));
        const b0 = beatAt(beats, p.start), len = beatAt(beats, p.end) - b0;
        for (const s of src.camera || []) if (s.at < len - 1) camera.push(makeCameraKey(Math.max(0, timeOfBeat(beats, b0 + s.at)), null, null, s.fov, s.ease, s));
    }
    // the same look twice in a row needs no second cue
    const cues = items.sort((a, b) => a.time - b.time).filter(c => {
        if (c.action !== 'pattern' && c.action !== 'color' && c.action !== 'led') return true;
        if (last[c.action] === c.value) return false;
        last = { ...last, [c.action]: c.value };
        return true;
    });
    return { cues, cameraPath: camera.length > 1 ? camera.sort((a, b) => a.time - b.time) : null, used };
}

/** Strobe and blackout end with the part, or they would run into the drop. */
function fitted(c, p, beats) {
    if ((c.action !== 'strobe' && c.action !== 'blackout') || p.type !== 'buildup') return c;
    const left = beatAt(beats, p.end) - beatAt(beats, c.time);
    return { ...c, beats: Math.max(1, Math.min(c.beats || 4, Math.round(left))) };
}

const num = (v, lo, hi) => Number.isFinite(+v) && +v >= lo && +v <= hi;

/** Checks a template from a file or the storage; throws a German message. */
export function parseTemplate(data) {
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (_) { throw new Error('Die Datei ist kein gültiges JSON.'); } }
    if (!data || data.format !== TEMPLATE_FORMAT || !Array.isArray(data.parts)) throw new Error('Das ist keine LaserRave-Vorlage.');
    const parts = data.parts.filter(p => p && typeof p.type === 'string' && Object.hasOwn(STAND_IN, p.type) && num(p.length, 0.25, 4096) && Array.isArray(p.items)).slice(0, 100).map(p => {
        const items = p.items.filter(i => i && CUE_ACTIONS.includes(i.action) && num(i.at, 0, 4096)).slice(0, 2000)
            .map(i => ({ at: +i.at, action: i.action, value: i.value ?? null, beats: num(i.beats, 1, 64) ? +i.beats : null, ...(i.held ? { held: true } : {}), ...(i.tail ? { tail: true } : {}), ...(i.note ? { note: String(i.note).slice(0, 80) } : {}) }));
        const camera = (Array.isArray(p.camera) ? p.camera : []).filter(k => k && k.view && num(k.at, 0, 4096)).slice(0, 200);
        return { type: p.type, n: num(p.n, 1, 100) ? +p.n : 1, length: +p.length, items, ...(camera.length ? { camera } : {}) };
    });
    if (!parts.length) throw new Error('Die Vorlage enthält keine Songteile.');
    return { format: TEMPLATE_FORMAT, version: TEMPLATE_VERSION, name: String(data.name || 'Vorlage').slice(0, 80), bpm: +data.bpm || 0, parts };
}

export function loadTemplates(store) {
    let list = [];
    try { list = JSON.parse((store && store.getItem(KEY)) || '[]'); } catch (_) { list = []; }
    return (Array.isArray(list) ? list : []).flatMap(t => { try { return [parseTemplate(t)]; } catch (_) { return []; } });
}

/** Adds or replaces (same name) a template; returns the new list. Throws when the browser storage is full. */
export function saveTemplate(store, list, tpl) {
    const out = [...list.filter(t => t.name !== tpl.name), tpl].slice(-MAX);
    try { store.setItem(KEY, JSON.stringify(out)); } catch (_) { throw new Error('Der Browser-Speicher ist voll. Lösche eine Vorlage oder speichere sie als Datei.'); }
    return out;
}

export function removeTemplate(store, list, name) {
    const out = list.filter(t => t.name !== name);
    try { store.setItem(KEY, JSON.stringify(out)); } catch (_) { /* private mode */ }
    return out;
}
