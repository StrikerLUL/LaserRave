// Runs the laser decisions of main.js headless over an analysed song, frame by
// frame, without rendering. Used by tests and scripts/measure-hits.mjs to check
// on real music which looks appear in which song part and where the drum hits
// land. Mirrors the song-map path of animate() (no live input).

import { createPatternDeciderState, decidePattern, DROP_POOL } from './PatternDecider.js';
import { BeatCrossingTracker } from './BeatSync.js';
import { extractDrumHits, hitEnvelope } from './LaserDynamics.js';

/** Same rule as main.js: first 2 bars of a drop, or very loud inside a drop. */
export function isPeakDropAt({ section, t, bpm, energy, buildUp }) {
    const beatSec = bpm ? 60 / bpm : 0.5;
    const inDropHit = !!(section && section.isDropStart && t - section.startTime < beatSec * 8);
    const loudInDrop = energy > 0.85 && (!section || section.type === 'drop');
    return (inDropHit || loudInDrop) && buildUp < 0.2;
}

/**
 * @returns {{ frames: number, byType: Object<string, Object<string, number>>, patterns: Set<string>,
 *             dropLooksOutsideDrops: number, switches: number }}
 */
export function simulateShow(map, { fps = 30, theme = 'dynamic', variety = 0.5, sensitivity = 0.35 } = {}) {
    const st = createPatternDeciderState();
    const tracker = new BeatCrossingTracker();
    const dur = map.N * map.hopSec;
    const byType = {};
    const patterns = new Set();
    let dropLooksOutsideDrops = 0, switches = 0, prev = null, frames = 0;
    const dropOnly = new Set(['strobe', 'scatter', 'random-hits']);
    const hits = extractDrumHits(map, sensitivity);
    let punchFrames = 0;
    for (let t = 0; t < dur; t += 1 / fps) {
        const f = Math.min(Math.floor(t / map.hopSec), map.N - 1);
        const section = map.sections.find(s => s.startTime <= t && s.endTime > t) || map.sections[0];
        const energy = map.energyMap[f], buildUp = map.buildUpMap ? map.buildUpMap[f] : 0;
        const isPeakDrop = isPeakDropAt({ section, t, bpm: map.bpm, energy, buildUp });
        const gridCross = tracker.update(map.beats, t);
        const p = decidePattern(st, {
            bass: map.bassMap[f], mid: map.midMap[f], high: map.highMap[f], energy,
            kick: map.kickMap[f], buildUp, melody: map.melodyMap ? map.melodyMap[f] : map.midMap[f],
            drums: map.highMap[f], section, isPeakDrop, isSilent: energy < 0.02,
            hasGrid: true, gridCross, dt: 1 / fps, vocal: map.vocalMap ? map.vocalMap[f] : 0,
            forced: null, playing: true, theme, variety,
        });
        const type = section ? section.type : '?';
        byType[type] = byType[type] || {};
        byType[type][p] = (byType[type][p] || 0) + 1;
        patterns.add(p);
        if (type !== 'drop' && dropOnly.has(p)) dropLooksOutsideDrops++;
        if (prev && p !== prev) switches++;
        prev = p;
        if (hitEnvelope(hits.kick, t, 0.11, 0.01, hits.kickStrength) > 0.5) punchFrames++;
        frames++;
    }
    return { frames, byType, patterns, dropLooksOutsideDrops, switches, punchFrames, hits, DROP_POOL };
}
