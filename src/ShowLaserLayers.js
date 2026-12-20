// ═══════════════════════════════════════════════════════════════════════
//  Laser-layer draft for a generated show: "laser" cues (src/LaserLayers.js)
//  that give groups of lasers their own job per song part, so the rig plays
//  the drums instead of all beams doing the same:
//
//    intro    a slow wave across the rig, once per bar
//    strophe  even lasers on the kick, odd lasers on the snare
//    break    a wave across the rig on every beat
//    buildup  a chase that speeds up: per bar → per beat → per 16th
//    drop     phrases take turns: outer thirds on the kick + white middle on
//             the snare / a chase over all lasers on every kick /
//             even on the kick + odd on the hi-hats
//    outro    back to the normal show
//
//  Sources fall back to the beat grid when a part has too few drum hits.
// ═══════════════════════════════════════════════════════════════════════

import { extractDrumHits } from './LaserDynamics.js';
import { kickOnly } from './LaserLayers.js';

const countIn = (times, a, b) => {
    let n = 0;
    if (times) for (const x of times) if (x >= a && x < b) n++;
    return n;
};

/**
 * @param {object} map    analysed song map (beats, kick/snare/hat maps)
 * @param {Array}  parts  song parts from songParts (start, end, type, label, isDropStart)
 * @param {object} [opts]
 * @param {'ruhig'|'normal'|'wild'} [opts.style]
 * @param {function} [opts.barNo]  time → bar number (for notes)
 * @returns {object[]} cues { time, action: 'laser', value, beats?, note }
 */
export function laserLayerCues(map, parts, { style = 'normal', barNo = () => 0 } = {}) {
    const beats = map.beats || [];
    if (beats.length < 8 || !parts || !parts.length) return [];
    const beatSec = 60 / (map.bpm || 120);
    const barSec = beatSec * 4;
    const all = extractDrumHits(map, 0.35) || {};
    const hits = { ...all, kick: (kickOnly(all) || {}).kick };
    const cues = [];
    const add = (time, value, note, extra = {}) => cues.push({ time: Math.round(time * 1000) / 1000, action: 'laser', value, note, ...extra });
    const downbeatsIn = (a, b) => beats.filter(x => x.isDownbeat && x.time >= a - 1e-3 && x.time < b - 1e-3).map(x => x.time);
    let layered = false;
    let dropLook = 0;

    parts.forEach((p, pi) => {
        const next = parts[pi + 1];
        const bars = Math.max(1, (p.end - p.start) / barSec);
        const note = `${p.label} · Takt ${barNo(p.start)} · Einzel-Laser`;
        // per bar: how many drum hits of each kind
        const rate = k => countIn(hits[k], p.start, p.end) / bars;
        const kick = rate('kick') >= 1 ? 'kick' : 'beat';
        const snare = rate('snare') >= 0.8 ? 'snare' : 'offbeat';
        const hat = rate('hat') >= 6 ? 'hat' : 'offbeat';
        const start = (value, t = p.start, n = note) => {
            if (layered) add(t, { lasers: 'alle', reset: true }, n);
            add(t, value, n);
            layered = true;
        };
        const quiet = style === 'ruhig';

        if (p.type === 'intro') {
            if (!quiet) start({ lasers: 'alle', hit: 'takt', stagger: 2 });
            else if (layered) { add(p.start, { lasers: 'alle', reset: true }, note); layered = false; }
        } else if (p.type === 'strophe') {
            start({ lasers: 'gerade', hit: kick });
            add(p.start, { lasers: 'ungerade', hit: snare }, note);
        } else if (p.type === 'break') {
            start({ lasers: 'alle', hit: 'beat', stagger: 1, dim: 0.85 });
        } else if (p.type === 'buildup') {
            const dbs = downbeatsIn(p.start, p.end);
            const lastBars = n => Math.max(p.start, (next ? next.start : p.end) - n * barSec);
            start({ lasers: 'alle', chase: 'takt', steps: 4 });
            if (dbs.length >= 8) {
                const t8 = dbs.reduce((best, t) => Math.abs(t - lastBars(8)) < Math.abs(best - lastBars(8)) ? t : best, dbs[0]);
                if (t8 > p.start + 1e-3) add(t8, { lasers: 'alle', chase: 'beat', steps: 8 }, `${p.label} · Takt ${barNo(t8)} · Einzel-Laser: Lauf schneller`);
            }
            if (dbs.length >= 3 && !quiet) {
                const t2 = dbs.reduce((best, t) => Math.abs(t - lastBars(2)) < Math.abs(best - lastBars(2)) ? t : best, dbs[0]);
                if (t2 > p.start + 1e-3) add(t2, { lasers: 'alle', chase: hat === 'hat' ? 'hat' : 'offbeat', steps: 16 }, `${p.label} · Takt ${barNo(t2)} · Einzel-Laser: Lauf am schnellsten`);
            }
        } else if (p.type === 'drop') {
            // one look per 8-bar phrase, they take turns
            const dbs = downbeatsIn(p.start, p.end);
            const looks = quiet ? [0] : style === 'wild' ? [0, 1, 2] : [0, 1];
            for (let k = 0; k < Math.max(1, dbs.length); k += 8) {
                const t = k === 0 ? p.start : dbs[k];
                const n = `${p.label} · Takt ${barNo(t)} · Einzel-Laser`;
                const look = looks[dropLook++ % looks.length];
                if (look === 0) {
                    start({ lasers: 'teil1/3', hit: kick }, t, n);
                    add(t, { lasers: 'teil3/3', hit: kick, mirror: true }, n);
                    add(t, { lasers: 'teil2/3', hit: snare, color: 'weiss' }, n);
                } else if (look === 1) {
                    start({ lasers: 'alle', chase: kick, steps: 6, hit: kick }, t, n);
                } else {
                    start({ lasers: 'gerade', hit: kick }, t, n);
                    add(t, { lasers: 'ungerade', hit: hat, dim: 0.7 }, n);
                }
            }
        } else if (layered) { // outro
            add(p.start, { lasers: 'alle', reset: true }, note);
            layered = false;
        }
    });
    return cues;
}
