// ═══════════════════════════════════════════════════════════════════════
//  Show files — one programmed show for one song, as a portable JSON file
//
//  A show file is what you hand someone together with the song: load both
//  in the app ("Song + Show laden") and the cues play in sync. Cue times are
//  seconds from the start of the audio file, so the show fits that exact
//  file (same cut, same length). The beat grid the show was written against
//  travels with it, so beat-length cues (strobe, blackout) and the beat-locked
//  motion use the same grid the author saw.
//
//  {
//    "format": "laserrave-show", "version": 2,
//    "song":  { "name": "track.mp3", "duration": 213.4, "bpm": 128 },
//    "cues":  [ { "time": 0, "action": "pattern", "value": "aurora-flow" }, … ],
//    "grid":  { "bpm": 128, "beats": [ {time, frame, beatInBar, …}, … ], "drops": [61.9] },  // optional
//    "cameraPath": [ { "time": 61.9, "view": "totale", "fov": 60, "ease": "linear" }, … ],  // optional, see CameraPath.js
//    "sections": [ { "start": 0, "end": 30, "type": "intro", "label": "Intro" } ],          // optional, steers the laser motion (LaserChoreo.js)
//    "generator": { "tool": "…", "createdAt": "…" }                                        // optional
//  }
//
//  Cue actions: see Cues.js (pattern, color, blackout, strobe, drop, …).
//  "laser" cues steer single lasers / groups (src/LaserLayers.js):
//    { "time": 61.9, "action": "laser", "value": { "lasers": "links", "hit": "kick", "color": "rot" } }
//
//  Versions (upgradeShowFile() brings older files up to date step by step):
//    0  a bare cue list, or an object without "format"/"version" (cue export)
//    1  first show files
//    2  song parts may be "refrain" and "bridge"; more laser figures
//  A file from a newer app still loads: what this version does not know is
//  left out and named in a warning.
// ═══════════════════════════════════════════════════════════════════════

import { CUE_ACTIONS, CUE_COLORS, sanitizeCues } from './Cues.js';
import { EASES, sanitizeCameraPath, shotStarts } from './CameraPath.js';
import { CAMERA_VIEWS, parseView } from './CameraDirector.js';
import { normalizeLayer } from './LaserLayers.js';
import { sanitizeParts } from './ShowStore.js';

export const SHOW_FORMAT = 'laserrave-show';
export const SHOW_VERSION = 2;
export const SHOW_FILE_SUFFIX = '.laserrave-show.json';
/** A show fits a loaded song when the lengths differ by at most this. */
export const DURATION_TOLERANCE_SEC = 1.5;
const CUSTOM_PREFIX = 'custom:';
const SECTION_TYPES = ['intro', 'strophe', 'buildup', 'drop', 'break', 'refrain', 'bridge', 'outro'];

const r3 = v => Math.round(v * 1000) / 1000;

/** Compact copy of a beat grid (times rounded to 1 ms). */
function packBeats(beats) {
    return beats.filter(b => b && Number.isFinite(b.time)).map(b => ({
        time: r3(b.time), frame: b.frame, index: b.index,
        beatInBar: b.beatInBar, bar: b.bar, isDownbeat: !!b.isDownbeat,
        phraseBar: b.phraseBar, isPhraseStart: !!b.isPhraseStart,
        strength: Number.isFinite(b.strength) ? Math.round(b.strength * 100) / 100 : 1,
    }));
}

/** Compact copy of a camera path (view numbers and metres rounded, no ids). */
function packCameraPath(path) {
    const r2 = v => Math.round(v * 100) / 100;
    return path.map(({ time, view, fov, ease, pulse, note, pos, target }) => ({
        time: r3(+time),
        ...(note ? { note } : {}),
        ...(view ? { view: typeof view === 'string' ? view : Object.fromEntries(Object.entries(view).map(([k, v]) => [k, r3(v)])) } : {}),
        fov: r2(+fov), ease,
        ...(pulse ? { pulse } : {}),
        // for open air; keys with a view are placed again for the stage that is up
        ...(Array.isArray(pos) && Array.isArray(target) ? { pos: pos.map(r2), target: target.map(r2) } : {}),
    }));
}

/** Hints for a camera path that is broken or would cut badly. */
function checkCameraPath(path, { len, beats }) {
    const out = [];
    if (!Array.isArray(path)) return ['"cameraPath" ist keine Liste (wird ignoriert).'];
    path.forEach((k, i) => {
        const where = `Kamerapunkt ${i + 1}`;
        if (!k || !Number.isFinite(+k.time) || +k.time < 0) { out.push(`${where}: ungültige Zeit (wird ignoriert).`); return; }
        if (len > 0 && +k.time > len + 0.1) out.push(`${where} (${fmtTime(k.time)}): liegt nach dem Songende.`);
        if (k.view !== undefined && !parseView(k.view)) out.push(`${where} (${fmtTime(k.time)}): unbekannte Ansicht ${JSON.stringify(k.view)} (Namen: ${Object.keys(CAMERA_VIEWS).join(', ')}, mit -links / -rechts).`);
        else if (k.view === undefined && !(Array.isArray(k.pos) && Array.isArray(k.target))) out.push(`${where} (${fmtTime(k.time)}): braucht "view" oder "pos" und "target".`);
        if (k.ease !== undefined && !EASES.includes(k.ease)) out.push(`${where} (${fmtTime(k.time)}): "ease" muss ${EASES.join(' | ')} sein.`);
    });
    const cuts = shotStarts(sanitizeCameraPath(path)).slice(1);
    const off = beats.length ? cuts.filter(t => nearestDistance(beats, t) > 0.08) : [];
    if (off.length) out.push(`${off.length} Kameraschnitt(e) liegen neben dem Beat (${off.slice(0, 4).map(fmtTime).join(', ')}).`);
    const short = cuts.filter((t, i) => i > 0 && t - cuts[i - 1] < 2.5);
    if (short.length) out.push(`${short.length} Kamera-Einstellung(en) sind kürzer als 2,5 s (${short.slice(0, 4).map(fmtTime).join(', ')}).`);
    return out;
}

/** Builds a show file object. */
export function buildShowFile({ song = {}, cues = [], grid = null, cameraPath = null, sections = null, generator = null } = {}) {
    const out = {
        format: SHOW_FORMAT,
        version: SHOW_VERSION,
        song: {
            name: String(song.name || ''),
            duration: r3(+song.duration || 0),
            bpm: Math.round((+song.bpm || (grid && grid.bpm) || 0) * 10) / 10,
        },
        cues: (cues || []).map(c => {
            const o = { time: r3(+c.time), action: c.action };
            if (c.value !== null && c.value !== undefined) o.value = c.value;
            if (c.action === 'blackout' || c.action === 'strobe') o.beats = c.beats || 4;
            if (c.action === 'laser' && Number.isFinite(c.beats) && c.beats > 0) o.beats = c.beats;
            if (c.note) o.note = String(c.note);
            return o;
        }).sort((a, b) => a.time - b.time),
    };
    if (grid && Array.isArray(grid.beats) && grid.beats.length > 1) {
        out.grid = { bpm: +grid.bpm || out.song.bpm, beats: packBeats(grid.beats), drops: (grid.drops || []).filter(Number.isFinite).map(r3) };
    }
    if (Array.isArray(cameraPath) && cameraPath.length) out.cameraPath = packCameraPath(cameraPath);
    if (Array.isArray(sections) && sections.length) out.sections = sections;
    if (generator) out.generator = generator;
    return out;
}

/** The show-file grid of an analysed song map. */
export function gridFromSongMap(map) {
    if (!map || !Array.isArray(map.beats) || map.beats.length < 2) return null;
    return {
        bpm: map.bpm,
        beats: map.beats,
        drops: (map.sections || []).filter(s => s.isDropStart).map(s => s.startTime ?? s.start),
    };
}

function isShowLike(data) {
    return data && typeof data === 'object' && !Array.isArray(data) && data.format === SHOW_FORMAT;
}

/**
 * Checks a show file. Errors make it unusable, warnings are worth a look.
 * @param {object} data            parsed JSON
 * @param {object} [opts]
 * @param {string[]} [opts.patternNames]  known pattern names (custom:… always allowed)
 * @param {number}   [opts.duration]      length of the real audio file (s)
 * @returns {{errors: string[], warnings: string[], stats: object}}
 */
export function validateShowFile(data, { patternNames = null, duration = null } = {}) {
    const errors = [], warnings = [];
    const stats = { cues: 0, byAction: {}, strobeBeats: 0, strobeShare: 0 };
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { errors: ['Keine Show-Datei (kein JSON-Objekt).'], warnings, stats };
    if (data.format !== SHOW_FORMAT) errors.push(`"format" muss "${SHOW_FORMAT}" sein.`);
    if (data.version > SHOW_VERSION) errors.push(`Version ${data.version} (diese App kennt Version ${SHOW_VERSION}).`);
    else if (!(data.version >= 1)) warnings.push('"version" fehlt.');
    const song = data.song || {};
    const realDur = +duration > 0 ? +duration : null;
    const len = realDur || +song.duration;
    if (!(+song.duration > 0)) errors.push('song.duration fehlt (Länge des Songs in Sekunden).');
    if (!song.name) warnings.push('song.name fehlt (Dateiname des Songs hilft beim Zuordnen).');
    if (realDur && +song.duration > 0 && Math.abs(realDur - +song.duration) > DURATION_TOLERANCE_SEC) {
        errors.push(`Die Show ist für einen ${fmtTime(+song.duration)} langen Song, die Audiodatei ist ${fmtTime(realDur)} lang.`);
    }
    if (!Array.isArray(data.cues)) { errors.push('"cues" fehlt oder ist keine Liste.'); return { errors, warnings, stats }; }
    if (!data.cues.length) errors.push('Die Show hat keine Cues.');

    const names = patternNames ? new Set(patternNames) : null;
    const hues = new Set(Object.values(CUE_COLORS).map(String));
    const beatSec = 60 / ((data.grid && +data.grid.bpm) || +song.bpm || 120);
    let lastT = -Infinity;
    const seen = new Map();
    data.cues.forEach((c, i) => {
        const where = `Cue ${i + 1}`;
        if (!c || typeof c !== 'object') { errors.push(`${where}: kein Objekt.`); return; }
        const t = +c.time;
        if (!Number.isFinite(t) || t < 0) { errors.push(`${where}: ungültige Zeit "${c.time}".`); return; }
        if (len > 0 && t > len) errors.push(`${where} (${fmtTime(t)}): liegt nach dem Songende (${fmtTime(len)}).`);
        if (!CUE_ACTIONS.includes(c.action)) { errors.push(`${where}: unbekannte Aktion "${c.action}" (erlaubt: ${CUE_ACTIONS.join(', ')}).`); return; }
        if (t < lastT) warnings.push(`${where} (${fmtTime(t)}): Cues sind nicht nach Zeit sortiert (wird beim Laden sortiert).`);
        lastT = Math.max(lastT, t);
        stats.cues++;
        stats.byAction[c.action] = (stats.byAction[c.action] || 0) + 1;
        const key = `${c.action}@${t.toFixed(2)}`;
        if ((c.action === 'pattern' || c.action === 'color') && seen.has(key)) warnings.push(`${where} (${fmtTime(t)}): zwei ${c.action}-Cues zur selben Zeit, nur der letzte wirkt.`);
        seen.set(key, i);
        if (c.action === 'pattern') {
            const v = c.value;
            if (typeof v !== 'string' || !v) errors.push(`${where}: Muster-Cue ohne "value".`);
            else if (v !== 'auto' && !v.startsWith(CUSTOM_PREFIX) && names && !names.has(v)) errors.push(`${where}: unbekanntes Muster "${v}".`);
            else if (v.startsWith(CUSTOM_PREFIX)) warnings.push(`${where}: eigenes Muster "${v}" muss in der App vorhanden sein.`);
        } else if (c.action === 'color') {
            const v = c.value;
            if (v !== 'auto' && !(Number.isFinite(+v) && +v >= 0 && +v <= 360 && v !== null && v !== '')) errors.push(`${where}: Farbe muss "auto" oder ein Farbton 0–360 sein.`);
            else if (v !== 'auto' && !hues.has(String(+v))) warnings.push(`${where}: Farbton ${v} ist keine der Menü-Farben (geht trotzdem).`);
        } else if (c.action === 'blackout' || c.action === 'strobe') {
            const b = c.beats === undefined ? 4 : +c.beats;
            if (!Number.isFinite(b) || b < 1 || b > 64) errors.push(`${where}: "beats" muss 1–64 sein.`);
            if (c.action === 'strobe' && Number.isFinite(b)) stats.strobeBeats += b;
        } else if (c.action === 'laser') {
            const r = normalizeLayer(c.value, { patternNames: names });
            for (const e of r.errors) errors.push(`${where} (${fmtTime(t)}): ${e}`);
            for (const w of r.warnings) warnings.push(`${where} (${fmtTime(t)}): ${w}`);
            if (c.beats !== undefined && !(Number.isFinite(+c.beats) && +c.beats >= 1 && +c.beats <= 64)) errors.push(`${where}: "beats" muss 1–64 sein (oder weglassen = gilt bis zum nächsten Laser-Cue).`);
        }
    });
    if (len > 0 && stats.strobeBeats) {
        stats.strobeShare = (stats.strobeBeats * beatSec) / len;
        if (stats.strobeShare > 0.1) warnings.push(`Strobo läuft ${Math.round(stats.strobeShare * 100)} % des Songs – sehr viel (Fotosensibilität, Publikum ermüdet).`);
    }
    if (data.cues.length && !data.cues.some(c => c && c.action === 'pattern')) warnings.push('Kein Muster-Cue: die Show läuft dann komplett automatisch.');

    if (data.grid !== undefined && data.grid !== null) {
        const g = data.grid;
        if (!Array.isArray(g.beats) || g.beats.length < 2) errors.push('grid.beats braucht mindestens 2 Beats.');
        else {
            let prev = -Infinity, bad = 0;
            for (const b of g.beats) { if (!b || !Number.isFinite(b.time) || b.time <= prev) bad++; else prev = b.time; }
            if (bad) errors.push(`grid.beats: ${bad} Beats ohne gültige, aufsteigende Zeit.`);
            if (len > 0 && prev > len + DURATION_TOLERANCE_SEC) errors.push('grid.beats reicht über das Songende hinaus.');
            if (!(+g.bpm >= 50 && +g.bpm <= 220)) warnings.push(`grid.bpm ${g.bpm} wirkt unplausibel.`);
            // cues should sit on the grid
            const times = g.beats.map(b => b.time);
            let off = 0;
            for (const c of data.cues) {
                if (!c || !Number.isFinite(+c.time) || +c.time === 0) continue;
                const d = nearestDistance(times, +c.time);
                if (d > 0.08) off++;
            }
            if (off) warnings.push(`${off} Cue(s) liegen mehr als 80 ms neben einem Beat.`);
        }
    }
    if (data.cameraPath !== undefined && data.cameraPath !== null) {
        const beats = data.grid && Array.isArray(data.grid.beats) ? data.grid.beats.map(b => b && b.time).filter(Number.isFinite) : [];
        warnings.push(...checkCameraPath(data.cameraPath, { len, beats }));
        stats.cameraShots = shotStarts(sanitizeCameraPath(data.cameraPath)).length;
    }
    if (Array.isArray(data.sections)) {
        for (const s of data.sections) if (s && s.type && !SECTION_TYPES.includes(s.type)) warnings.push(`Abschnitt "${s.label || s.type}": unbekannter Typ "${s.type}".`);
    }
    return { errors, warnings, stats };
}

function nearestDistance(sorted, t) {
    let lo = 0, hi = sorted.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < t) lo = m + 1; else hi = m; }
    let best = Math.abs(sorted[lo] - t);
    if (lo > 0) best = Math.min(best, Math.abs(sorted[lo - 1] - t));
    return best;
}

/** One step per version: UPGRADES[n] turns a version n file into n + 1. */
const UPGRADES = {
    0: (d, { duration = 0, name = '' }) => {
        const src = Array.isArray(d) ? { cues: d } : d;
        const cues = src.cues || [], last = cues.reduce((m, c) => Math.max(m, +(c && c.time) || 0), 0);
        const song = src.song && typeof src.song === 'object' ? src.song : {};
        return { ...src, format: SHOW_FORMAT, song: { ...song, name: song.name || src.name || name, duration: +song.duration || +duration || Math.ceil(last + 1) }, guessed: !(+song.duration > 0) && !(+duration > 0) };
    },
    1: d => d, // everything in version 1 is still valid
};

/**
 * Brings any show file to the current version.
 * @returns {{data: object, from: number, warnings: string[], guessed: boolean}} data is a copy; guessed = the song length is not known
 */
export function upgradeShowFile(input, { patternNames = null, duration = 0, name = '' } = {}) {
    const warnings = [];
    const cueList = Array.isArray(input) && input.length > 0 && input.every(c => c && typeof c === 'object' && 'action' in c && 'time' in c);
    const old = input && typeof input === 'object' && !Array.isArray(input) && input.format === undefined && Array.isArray(input.cues) && input.cues.length > 0;
    if (!cueList && !old && !isShowLike(input)) return { data: input, from: NaN, warnings };
    let data = cueList ? input : { ...input };
    const from = cueList || old || !(+data.version >= 1) ? 0 : Math.floor(+data.version);
    for (let v = from; v < SHOW_VERSION; v++) data = UPGRADES[v](data, { duration, name });
    const guessed = !!data.guessed;
    if (guessed) warnings.push('Alte Datei ohne Songlänge: Prüf, ob die Show zum Song passt.');
    delete data.guessed;
    if (from > SHOW_VERSION) {
        const known = (data.cues || []).filter(c => c && CUE_ACTIONS.includes(c.action)), lost = (data.cues || []).length - known.length;
        data.cues = known;
        warnings.push(`Die Datei kommt aus einer neueren App-Version (${from}).${lost ? ` ${lost} unbekannte Cues wurden ausgelassen.` : ''}`);
    }
    data.version = SHOW_VERSION;
    // a pattern this app does not have (removed, renamed or newer) runs automatically instead
    if (patternNames && Array.isArray(data.cues)) {
        const names = new Set(patternNames), gone = new Set();
        data.cues = data.cues.map(c => {
            if (!c || typeof c !== 'object') return c;
            const known = v => typeof v !== 'string' || v === 'auto' || v.startsWith(CUSTOM_PREFIX) || names.has(v);
            if (c.action === 'pattern' && !known(c.value)) { gone.add(c.value); return { ...c, value: 'auto' }; }
            if (c.action === 'laser' && c.value && typeof c.value === 'object' && c.value.pattern !== undefined && !known(c.value.pattern)) {
                gone.add(c.value.pattern);
                const { pattern, ...value } = c.value;
                return { ...c, value };
            }
            return c;
        });
        if (gone.size) warnings.push(`Unbekannte Muster laufen automatisch: ${[...gone].slice(0, 4).join(', ')}.`);
    }
    return { data, from, warnings, guessed };
}

/**
 * Reads a show file into what ShowStore.applyShow understands.
 * Throws an Error with a German message when the file is not usable.
 */
export function parseShowFile(data, opts = {}) {
    if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch (e) { throw new Error('Die Datei ist kein gültiges JSON.'); }
    }
    const up = upgradeShowFile(data, opts);
    data = up.data;
    if (!isShowLike(data)) throw new Error('Das ist keine LaserRave-Show-Datei (format "laserrave-show" fehlt).');
    const { errors, warnings } = validateShowFile(data, opts);
    warnings.unshift(...up.warnings);
    if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
    const show = {
        name: String(data.song.name || '').slice(0, 200),
        cues: sanitizeCues(data.cues),
        grid: null,
        savedAt: Date.now(),
    };
    if (data.grid && Array.isArray(data.grid.beats) && data.grid.beats.length > 1) {
        show.grid = {
            beats: data.grid.beats.map(b => ({ ...b })),
            bpm: +data.grid.bpm || +data.song.bpm || 0,
            drops: Array.isArray(data.grid.drops) ? data.grid.drops.filter(Number.isFinite) : [],
        };
    }
    const parts = sanitizeParts(data.sections);
    if (parts.length) show.parts = parts;
    if (Array.isArray(data.cameraPath)) {
        const cp = sanitizeCameraPath(data.cameraPath);
        if (cp.length) show.cameraPath = cp;
    }
    return { song: { name: show.name, duration: up.guessed ? 0 : +data.song.duration, bpm: +data.song.bpm || 0 }, show, warnings };
}

/** Does a loaded song look like the one the show was written for? */
export function songMatches(showSong, { name = '', duration = 0 } = {}) {
    if (!showSong) return { ok: false, reason: 'Show ohne Song-Angaben.' };
    if (duration > 0 && showSong.duration > 0 && Math.abs(duration - showSong.duration) > DURATION_TOLERANCE_SEC) {
        return { ok: false, reason: `Die Show gehört zu einem ${fmtTime(showSong.duration)} langen Song („${showSong.name}“), der geladene Song ist ${fmtTime(duration)} lang.` };
    }
    const sameName = !showSong.name || !name || baseName(showSong.name) === baseName(name);
    return { ok: true, sameName, reason: sameName ? '' : `Anderer Dateiname („${showSong.name}“), aber gleiche Länge.` };
}

const baseName = n => String(n).toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').trim();

export function fmtTime(t) {
    const s = Math.max(0, +t || 0);
    return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}
