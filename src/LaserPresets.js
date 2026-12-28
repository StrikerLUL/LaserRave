// ═══════════════════════════════════════════════════════════════════════
//  Laser presets per music genre: how wide the lasers fan out, how thick and
//  foggy the beams are and how hard they hit. A preset moves the normal
//  sliders (so they can be changed afterwards) and also tells the live show
//  and "Show automatisch erstellen" which genre's looks to use.
//  UI: src/features/laserPresets.js
// ═══════════════════════════════════════════════════════════════════════

import { GENRES } from './ShowGenres.js';

/** Slider / CFG values. genre = key in src/ShowGenres.js. */
export const LASER_PRESETS = {
    standard: {
        label: 'Standard', genre: 'auto', hint: 'Musikrichtung wird aus dem Tempo geschätzt.',
        spread: 1.2, thickness: 1, haze: 0.5, laserPunch: 0.6, laserBeatPush: 0.4, laserVariety: 0.5,
    },
    techno: {
        label: 'Techno', genre: 'techno', hint: 'Scharfe, enge Fächer, harte Schläge, wenig Wechsel.',
        spread: 0.9, thickness: 0.6, haze: 0.6, laserPunch: 0.85, laserBeatPush: 0.5, laserVariety: 0.2,
    },
    house: {
        label: 'House', genre: 'house', hint: 'Runde Bewegungen, mittelbreite Fächer.',
        spread: 1.2, thickness: 1.1, haze: 0.5, laserPunch: 0.5, laserBeatPush: 0.35, laserVariety: 0.5,
    },
    hardstyle: {
        label: 'Hardstyle', genre: 'hardstyle', hint: 'Breit, dichter Nebel, schnelle Wechsel, jeder Kick knallt.',
        spread: 1.5, thickness: 1.2, haze: 0.75, laserPunch: 1, laserBeatPush: 0.7, laserVariety: 0.8,
    },
    dnb: {
        label: 'Drum & Bass', genre: 'dnb', hint: 'Schnelle, dünne Strahlen mit viel Schub.',
        spread: 1.3, thickness: 0.8, haze: 0.55, laserPunch: 0.8, laserBeatPush: 0.6, laserVariety: 0.6,
    },
    pop: {
        label: 'Pop', genre: 'pop', hint: 'Breite, weiche Wellen, sanfte Schläge.',
        spread: 1.6, thickness: 1.8, haze: 0.5, laserPunch: 0.35, laserBeatPush: 0.2, laserVariety: 0.5,
    },
};

/** Control and slider value for each preset key. */
export const PRESET_CONTROLS = {
    spread: ['param-spread', v => v],
    thickness: ['param-thickness', v => v],
    haze: ['param-haze', v => Math.round(v * 100)],
    laserPunch: ['param-laserPunch', v => Math.round(v * 100)],
    laserBeatPush: ['param-laserBeatPush', v => Math.round(v * 100)],
    laserVariety: ['param-laserVariety', v => Math.round(v * 100)],
};
/** Settings the app does not remember by itself: set again at the next start. */
export const NOT_SAVED = ['spread', 'thickness'];

/** [element id, slider value] pairs of a preset (all of them, or only some keys). */
export function presetSteps(key, only = null) {
    const p = LASER_PRESETS[key];
    if (!p) return [];
    return Object.entries(PRESET_CONTROLS).filter(([k]) => !only || only.includes(k)).map(([k, [id, to]]) => [id, to(p[k])]);
}

/** Genre for the live show ("auto" when unknown). */
export function presetGenre(key) {
    const g = LASER_PRESETS[key] && LASER_PRESETS[key].genre;
    return GENRES[g] ? g : 'auto';
}
