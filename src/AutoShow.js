// ═══════════════════════════════════════════════════════════════════════
//  Automatic show in the app — the show generator (src/ShowGenerator.js,
//  also used by scripts/song-to-show.mjs) run on the song that is loaded.
//
//  makeAutoShow() writes the cues: laser looks per song part, in the style
//  of a genre (src/ShowGenres.js), single lasers / groups that play the
//  instruments (src/ShowLaserLayers.js), optionally effect cues (pyro, CO₂,
//  fireworks, LED-wall pictures) and a camera path (src/AutoCamera.js).
//  applyAutoShow() puts them on the song map and lines the song's drops up
//  with the show's drops (as loading a show file does), and returns what is
//  needed to undo it.
//  UI glue: src/features/autoShow.js (also „Ganze Playlist programmieren“)
// ═══════════════════════════════════════════════════════════════════════

import { generateShow, downbeatTimes, STYLES } from './ShowGenerator.js';
import { placeDrops } from './ShowStore.js';
import { GENRE_LABELS, resolveGenre, genreSpec } from './ShowGenres.js';
import { makeAutoCameraPath } from './AutoCamera.js';
import { shotStarts } from './CameraPath.js';
import { CUE_LABELS } from './Cues.js';

export { STYLES, GENRE_LABELS };

export const STYLE_LABELS = { ruhig: 'Ruhig', normal: 'Normal', wild: 'Wild' };

/** Start times of the show's drops (first part of each run of drop parts). */
export function dropStarts(parts) {
    return parts.filter((p, i) => p.type === 'drop' && i > 0 && parts[i - 1].type !== 'drop').map(p => p.start);
}

/** Loudness of a part from the analysis sections it covers (0…1). */
function partEnergy(map, p) {
    let best = 0;
    for (const s of map.sections || []) {
        const a = s.startTime ?? s.start ?? 0, b = s.endTime ?? s.end ?? a;
        if (b > p.start + 1e-3 && a < p.end - 1e-3) best = Math.max(best, s.avgEnergy || 0);
    }
    return best;
}

/**
 * Flames inside a drop: bar of the 8-bar phrase (0 = its first) → shot
 * (PYRO_PATTERNS in src/EffectTimeline.js), per level (ShowGenres.js `pyro`,
 * one more in "wild").
 */
const PYRO_BARS = [
    { 0: 'stoss', 7: 'welle' },
    { 0: 'stoss', 4: 'wechsel', 7: 'welle' },
    { 0: 'stoss', 2: 'stoss', 4: 'wechsel', 6: 'innen', 7: 'welle' },
    { 0: '1', 2: 'stoss', 3: 'stoss', 4: 'wechsel', 6: 'innen', 7: 'welle' },
];

/**
 * Effect cues for the parts: LED-wall picture per part (led: false = none),
 * flames as short shots on the bars of the drops, CO₂ (both more often in
 * "wild"), fireworks at the strongest drop.
 */
export function effectCues(map, parts, { style = 'normal', genre = 'auto', led = true } = {}) {
    const g = genreSpec(genre, map.bpm);
    const downbeats = downbeatTimes(map);
    const out = [];
    const add = (time, action, value = null, note = '') => out.push({ time: Math.round(time * 1000) / 1000, action, ...(value !== null ? { value } : {}), note });
    const drops = parts.map((p, i) => ({ p, i })).filter(({ p, i }) => p.type === 'drop' && (i === 0 || parts[i - 1].type !== 'drop'));
    let strongest = null;
    for (const d of drops) { d.e = partEnergy(map, d.p); if (!strongest || d.e > strongest.e + 1e-6) strongest = d; }
    const every = n => (n > 0 ? (style === 'wild' ? Math.max(2, n / 2) : n) : 0);

    for (const p of parts) {
        if (led) add(p.start, 'led', g.led[p.type] || g.led[{ refrain: 'drop', bridge: 'break' }[p.type]] || 'auto', `${p.label}`);
        if (p.type !== 'drop' || !drops.some(d => d.p === p)) continue;
        const isBig = strongest && strongest.p === p;
        if (style !== 'ruhig' || isBig) add(p.start, 'pyro', style === 'wild' ? '2' : '1', `${p.label}`);
        if (style !== 'ruhig') add(p.start, 'co2', style === 'wild' || isBig ? 'gross' : null, `${p.label}`);
        if (isBig) add(p.start, 'fireworks', 'gross', `${p.label} (stärkster Drop)`);
        else if (style === 'wild') add(p.start, 'fireworks', 'klein', `${p.label}`);
        if (style === 'ruhig') continue;
        // extra hits inside the drop (a run of drop parts counts as one drop)
        let end = p.end;
        for (let i = parts.indexOf(p) + 1; i < parts.length && parts[i].type === 'drop'; i++) end = parts[i].end;
        const bars = downbeats.filter(t => t > p.start + 1e-3 && t < end - 1e-3);
        const co2N = every(g.co2Every), flames = PYRO_BARS[g.pyro + (style === 'wild' ? 1 : 0)];
        bars.forEach((t, i) => {
            if (co2N && (i + 1) % co2N === 0) add(t, 'co2', null, `${p.label}`);
            const bar = (i + 1) % 8, shot = flames[bar];
            // every second wave runs back
            if (shot) add(t, 'pyro', shot === 'welle' && Math.floor((i + 1) / 8) % 2 ? 'zurueck' : shot, `${p.label}`);
        });
    }
    return out;
}

/**
 * Effect cues (flames, CO₂, fireworks) for a show file that has none, from its
 * parts and its beat grid. `map`: analysis of the song, to find the strongest
 * drop; without it the longest one counts as the strongest.
 */
export function effectsForShowFile(file, { style = null, genre = 'auto', map = null } = {}) {
    if (!file || !Array.isArray(file.sections) || !file.grid || !Array.isArray(file.grid.beats)) throw new Error('Der Show-Datei fehlen Song-Teile oder Beat-Raster.');
    const parts = file.sections;
    let sections = map && map.sections;
    if (!sections) {
        const longest = Math.max(1, ...parts.map(p => p.end - p.start));
        sections = parts.filter(p => p.type === 'drop').map(p => ({ startTime: p.start, endTime: p.end, avgEnergy: (p.end - p.start) / longest }));
    }
    return effectCues({ beats: file.grid.beats, bpm: file.grid.bpm || file.song?.bpm, sections }, parts, { style: style || file.generator?.style || 'normal', genre, led: false });
}

/**
 * @param {object} map       analysed song map (beats, sections, bpm)
 * @param {object} [opts]
 * @param {'ruhig'|'normal'|'wild'} [opts.style]
 * @param {string} [opts.genre]      key of GENRES or 'auto' (guess from the BPM)
 * @param {boolean} [opts.effects]   add pyro / CO₂ / fireworks / LED-wall cues
 * @param {object|null} [opts.cameraBounds]  camera zone: also write a camera path
 * @param {number|null} [opts.seed]  null = the song's own default draft
 * @param {number} [opts.duration]   length of the audio (s)
 * @returns {{cues: object[], parts: object[], drops: number[], cameraPath: object[]|null, genre: string, summary: string}}
 */
export function makeAutoShow(map, { style = 'normal', genre = 'auto', effects = false, cameraBounds = null, seed = null, duration = 0 } = {}) {
    if (!map || map.isPlaceholder) throw new Error('Erst einen Song laden und analysieren lassen.');
    if (!STYLES.includes(style)) style = 'normal';
    const src = duration > 0 ? { ...map, duration } : map;
    const g = resolveGenre(genre, map.bpm);
    const { cues, parts } = generateShow(src, { style, seed, genre: g, lasers: true });
    let all = cues;
    if (effects) all = cues.concat(effectCues(src, parts, { style, genre: g })).sort((a, b) => a.time - b.time);
    const cameraPath = cameraBounds ? makeAutoCameraPath(parts, { bounds: cameraBounds, downbeats: downbeatTimes(src), cues: all, style }) : null;
    const drops = dropStarts(parts);
    const names = [];
    for (const p of parts) if (names[names.length - 1] !== p.label) names.push(p.label);
    const shown = names.length > 8 ? names.slice(0, 7).concat('…') : names;
    const fx = effects ? all.filter(c => c.action === 'pyro' || c.action === 'co2' || c.action === 'fireworks').length : 0;
    const extra = [fx ? `${fx} Effekte` : '', cameraPath && cameraPath.length ? `Kamerafahrt mit ${shotStarts(cameraPath).length} Einstellungen` : ''].filter(Boolean).join(', ');
    const summary = `${GENRE_LABELS[g]}: ${all.length} Cues${extra ? ` (${extra})` : ''}, ${drops.length} ${drops.length === 1 ? 'Drop' : 'Drops'} · ${shown.join(' → ')}`;
    return { cues: all, parts, drops, cameraPath, genre: g, summary };
}

/** Short German list of what a cue list holds, e.g. "Muster 6, Pyro 2". */
export function cueCounts(cues) {
    const n = {};
    for (const c of cues || []) n[c.action] = (n[c.action] || 0) + 1;
    return Object.entries(n).map(([a, k]) => `${CUE_LABELS[a] || a} ${k}`).join(', ');
}

/**
 * Puts the show on the map. Returns an undo record for undoAutoShow().
 * @param {function} sanitize  sanitizeCues from src/Cues.js (gives cues ids)
 */
export function applyAutoShow(map, show, sanitize = c => c) {
    const undo = {
        cues: Array.isArray(map.cues) ? map.cues.map(c => ({ ...c })) : null,
        sections: Array.isArray(map.sections) ? map.sections.map(s => ({ ...s })) : null,
        cameraPath: Array.isArray(map.cameraPath) ? map.cameraPath.map(k => ({ ...k })) : null,
    };
    if (map.showParts) undo.showParts = map.showParts;
    map.cues = sanitize(show.cues);
    if (Array.isArray(show.parts) && show.parts.length) map.showParts = show.parts; // steers the laser motion (LaserChoreo.js)
    if (Array.isArray(show.cameraPath) && show.cameraPath.length) map.cameraPath = show.cameraPath;
    if (Array.isArray(map.sections) && show.drops.length) placeDrops(map.sections, show.drops, map.hopSec);
    return undo;
}

export function undoAutoShow(map, undo) {
    if (!map || !undo) return map;
    map.cues = undo.cues || [];
    if (undo.sections) map.sections = undo.sections;
    if (undo.showParts) map.showParts = undo.showParts; else delete map.showParts;
    if ('cameraPath' in undo) {
        if (undo.cameraPath) map.cameraPath = undo.cameraPath; else delete map.cameraPath;
    }
    return map;
}
