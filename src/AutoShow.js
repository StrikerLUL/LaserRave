// ═══════════════════════════════════════════════════════════════════════
//  Automatic show in the app — the show generator (src/ShowGenerator.js,
//  also used by scripts/song-to-show.mjs) run on the song that is loaded.
//
//  makeAutoShow() writes the cues; applyAutoShow() puts them on the song map
//  and lines the song's drops up with the show's drops (as loading a show
//  file does), and returns what is needed to undo it.
//  UI glue: src/features/autoShow.js
// ═══════════════════════════════════════════════════════════════════════

import { generateShow, STYLES } from './ShowGenerator.js';
import { placeDrops } from './ShowStore.js';

export { STYLES };

export const STYLE_LABELS = { ruhig: 'Ruhig', normal: 'Normal', wild: 'Wild' };

/** Start times of the show's drops (first part of each run of drop parts). */
export function dropStarts(parts) {
    return parts.filter((p, i) => p.type === 'drop' && i > 0 && parts[i - 1].type !== 'drop').map(p => p.start);
}

/**
 * @param {object} map       analysed song map (beats, sections, bpm)
 * @param {object} [opts]
 * @param {'ruhig'|'normal'|'wild'} [opts.style]
 * @param {number|null} [opts.seed]  null = the song's own default draft
 * @param {number} [opts.duration]   length of the audio (s)
 * @returns {{cues: object[], parts: object[], drops: number[], summary: string}}
 */
export function makeAutoShow(map, { style = 'normal', seed = null, duration = 0 } = {}) {
    if (!map || map.isPlaceholder) throw new Error('Erst einen Song laden und analysieren lassen.');
    if (!STYLES.includes(style)) style = 'normal';
    const src = duration > 0 ? { ...map, duration } : map;
    const { cues, parts } = generateShow(src, { style, seed });
    const drops = dropStarts(parts);
    const names = [];
    for (const p of parts) if (names[names.length - 1] !== p.label) names.push(p.label);
    const shown = names.length > 8 ? names.slice(0, 7).concat('…') : names;
    const summary = `${cues.length} Cues, ${drops.length} ${drops.length === 1 ? 'Drop' : 'Drops'} · ${shown.join(' → ')}`;
    return { cues, parts, drops, summary };
}

/**
 * Puts the show on the map. Returns an undo record for undoAutoShow().
 * @param {function} sanitize  sanitizeCues from src/Cues.js (gives cues ids)
 */
export function applyAutoShow(map, show, sanitize = c => c) {
    const undo = {
        cues: Array.isArray(map.cues) ? map.cues.map(c => ({ ...c })) : null,
        sections: Array.isArray(map.sections) ? map.sections.map(s => ({ ...s })) : null,
    };
    map.cues = sanitize(show.cues);
    if (Array.isArray(map.sections) && show.drops.length) placeDrops(map.sections, show.drops, map.hopSec);
    return undo;
}

export function undoAutoShow(map, undo) {
    if (!map || !undo) return map;
    map.cues = undo.cues || [];
    if (undo.sections) map.sections = undo.sections;
    return map;
}
