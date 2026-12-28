// ═══════════════════════════════════════════════════════════════════════
//  Laser-layer draft for a generated show: "laser" cues (src/LaserLayers.js)
//  that give groups of lasers their own job, so the rig plays the music
//  instead of all beams doing the same.
//
//  With instrument tracks (map.stems, src/Stems.js) the lasers follow what
//  really plays (src/InstrumentLanes.js): per 8-bar phrase the instruments
//  that carry the music get a lane each – mirrored blocks like real
//  projector groups: the kick flashes the outer lasers, the clap the middle
//  ones, the melody lifts its lane with its line, the vocal breathes as a
//  slow wave … – and new cues are written only on a phrase start when the
//  line-up changes (in drops every 8 bars a new layout). One or two colours
//  at a time, nothing flashes faster than the beat.
//  Build-ups stay a chase that speeds up: per bar → per beat → per 8th.
//
//  Without instrument tracks the old per-part templates are used:
//    intro    a slow wave across the rig, once per bar
//    strophe  outer lasers on the kick, middle lasers on the snare (mirrored)
//    break    a wave across the rig on every beat
//    drop     phrases take turns: outer thirds on the kick + white middle on
//             the snare / a chase over all lasers on every kick (from both
//             sides) / outer on the kick + middle on the offbeat
//    outro    back to the normal show
// ═══════════════════════════════════════════════════════════════════════

import { extractDrumHits } from './LaserDynamics.js';
import { kickOnly } from './LaserLayers.js';
import { songReference, chunkActivity, pickRoles, laneGroups, roleLayer, rolesText } from './InstrumentLanes.js';

/** Bars per lane decision: real shows change looks on 8-bar phrases, not on every fill. */
const PHRASE = 8;

const countIn = (times, a, b) => {
    let n = 0;
    if (times) for (const x of times) if (x >= a && x < b) n++;
    return n;
};

/**
 * @param {object} map    analysed song map (beats, kick/snare/hat maps, stems)
 * @param {Array}  parts  song parts from songParts (start, end, type, label, isDropStart)
 * @param {object} [opts]
 * @param {'ruhig'|'normal'|'wild'} [opts.style]
 * @param {function} [opts.barNo]  time → bar number (for notes)
 * @param {function} [opts.hueAt]  time → hue of the show at that time (0–360) or null
 * @param {boolean} [opts.instruments] false = always the old templates
 * @returns {object[]} cues { time, action: 'laser', value, beats?, note }
 */
export function laserLayerCues(map, parts, opts = {}) {
    const useStems = opts.instruments !== false && map && map.stems && map.stems.env && map.stems.drums;
    return useStems ? instrumentCues(map, parts, opts) : templateCues(map, parts, opts);
}

/** Build-up: a chase over the whole rig that speeds up towards the drop. */
function buildupCues(p, next, { add, start, barNo, downbeatsIn, barSec, hat, quiet }) {
    const dbs = downbeatsIn(p.start, p.end);
    const lastBars = n => Math.max(p.start, (next ? next.start : p.end) - n * barSec);
    const closest = target => dbs.reduce((best, t) => Math.abs(t - target) < Math.abs(best - target) ? t : best, dbs[0]);
    start({ lasers: 'alle', chase: 'takt', steps: 4, mirror: true });
    if (dbs.length >= 8) {
        const t8 = closest(lastBars(8));
        if (t8 > p.start + 1e-3) add(t8, { lasers: 'alle', chase: 'beat', steps: 8, mirror: true }, `${p.label} · Takt ${barNo(t8)} · Einzel-Laser: Lauf schneller`);
    }
    if (dbs.length >= 3 && !quiet) {
        // 8ths, not 16ths: the run is fast, but a single beam still lights only every 2nd beat
        const t2 = closest(lastBars(2));
        if (t2 > p.start + 1e-3) add(t2, { lasers: 'alle', chase: 'offbeat', steps: 16, mirror: true }, `${p.label} · Takt ${barNo(t2)} · Einzel-Laser: Lauf am schnellsten`);
    }
}

function instrumentCues(map, parts, { style = 'normal', barNo = () => 0, hueAt = () => null } = {}) {
    const beats = map.beats || [];
    if (beats.length < 8 || !parts || !parts.length) return [];
    const barSec = 4 * 60 / (map.bpm || 120);
    const downbeats = beats.filter(b => b.isDownbeat).map(b => b.time);
    if (downbeats.length < 4) return templateCues(map, parts, { style, barNo });
    const { ref } = songReference(map.stems, downbeats);
    const drums = map.stems.drums;
    const quiet = style === 'ruhig';
    const maxRoles = quiet ? 2 : style === 'wild' ? 4 : 3;
    const cues = [];
    const add = (time, value, note, extra = {}) => cues.push({ time: Math.round(time * 1000) / 1000, action: 'laser', value, note, ...extra });
    const downbeatsIn = (a, b) => downbeats.filter(t => t >= a - 1e-3 && t < b - 1e-3);
    let layered = false;
    let lastSig = '';
    let look = 0;
    const start = (value, t, n) => {
        if (layered) add(t, { lasers: 'alle', reset: true }, n);
        add(t, value, n);
        layered = true;
    };
    const release = (t, n) => {
        if (layered) add(t, { lasers: 'alle', reset: true }, n);
        layered = false;
        lastSig = '';
    };

    parts.forEach((p, pi) => {
        const next = parts[pi + 1];
        const note = `${p.label} · Takt ${barNo(p.start)} · Einzel-Laser`;
        if (p.type === 'buildup') {
            const hat = countIn(drums.hat, p.start, p.end) / Math.max(1, (p.end - p.start) / barSec) >= 6;
            buildupCues(p, next, { add, start: v => start(v, p.start, note), barNo, downbeatsIn, barSec, hat, quiet });
            lastSig = 'buildup';
            return;
        }
        const dbs = downbeatsIn(p.start, p.end);
        if (!dbs.length || dbs[0] > p.start + 0.05) dbs.unshift(p.start);
        let sinceLook = 0;
        for (let k = 0; k < dbs.length; k += PHRASE) {
            const t = dbs[k];
            const tEnd = dbs[k + PHRASE] ?? p.end;
            const act = chunkActivity(map, t, tEnd, ref);
            const roles = pickRoles(act, p.type, maxRoles);
            const n = `${p.label} · Takt ${barNo(t)} · Einzel-Laser`;
            if (!roles.length) {
                if (lastSig !== 'none') release(t, n);
                lastSig = 'none';
                continue;
            }
            // drops: a new layout every 8 bars even when the line-up stays
            const fresh = p.type === 'drop' && k > 0 && sinceLook >= 8;
            const sig = roles.join('+');
            sinceLook += PHRASE;
            const dropStart = k === 0 && p.isDropStart;
            if (sig === lastSig && !fresh && !dropStart) continue;
            if (fresh || dropStart) { look++; sinceLook = PHRASE; }
            lastSig = sig;
            const layout = look % 2 === 1 && roles.length >= 2 && !quiet ? 'verteilt' : 'block';
            const lanes = laneGroups(roles.length, layout);
            const hue = hueAt(t + 0.01);
            const text = `${n}: ${rolesText(roles)}`;
            roles.forEach((r, j) => {
                const v = roleLayer(r, lanes[j], { type: p.type, look, hue, act });
                if (j === 0) start(v, t, text); else add(t, v, text);
            });
        }
    });
    return cues;
}

/** The old per-part templates (no instrument tracks in the analysis). */
export function templateCues(map, parts, { style = 'normal', barNo = () => 0 } = {}) {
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
        const hat = rate('hat') >= 6 ? 'hat' : 'offbeat'; // only says whether hats play; lasers flash on the offbeat
        const start = (value, t = p.start, n = note) => {
            if (layered) add(t, { lasers: 'alle', reset: true }, n);
            add(t, value, n);
            layered = true;
        };
        const quiet = style === 'ruhig';

        if (p.type === 'intro') {
            if (!quiet) start({ lasers: 'alle', hit: 'takt', stagger: 2 });
            else if (layered) { add(p.start, { lasers: 'alle', reset: true }, note); layered = false; }
        } else if (p.type === 'strophe' || p.type === 'refrain') {
            start({ lasers: 'aussen', hit: kick, mirror: true });
            add(p.start, { lasers: 'mitte', hit: snare, mirror: true }, note);
        } else if (p.type === 'break' || p.type === 'bridge') {
            start({ lasers: 'alle', hit: 'beat', stagger: 1, dim: 0.85 });
        } else if (p.type === 'buildup') {
            buildupCues(p, next, { add, start: v => start(v), barNo, downbeatsIn, barSec, hat: hat === 'hat', quiet });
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
                    start({ lasers: 'alle', chase: kick, steps: 6, hit: kick, mirror: true }, t, n);
                } else {
                    start({ lasers: 'aussen', hit: kick, mirror: true }, t, n);
                    add(t, { lasers: 'mitte', hit: 'offbeat', dim: 0.7, mirror: true }, n);
                }
            }
        } else if (layered) { // outro
            add(p.start, { lasers: 'alle', reset: true }, note);
            layered = false;
        }
    });
    return cues;
}
