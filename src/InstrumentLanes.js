// ═══════════════════════════════════════════════════════════════════════
//  Instrument lanes — which instruments play in a stretch of the song, and
//  which group of lasers plays which instrument
//
//  The song is cut into 4-bar chunks. Per chunk every instrument track of
//  the analysis (src/Stems.js: kick, snare, hat, bass, lead = melody, vocal)
//  is measured against its own loudness in the whole song, plus the drum
//  pattern per bar (src/DrumPatterns.js). The instruments that really play
//  become "roles" (at most 3); every role gets its own lane of lasers.
//  Lanes are blocks that sit mirrored on both sides of the stage, like real
//  projector groups (never every 2nd / 3rd beam: that looks like a fault):
//
//    1 role   alle
//    2 roles  aussen | mitte
//    3 roles  aussen | teil3/8|teil6/8 | teil4/8|teil5/8 (outer, inner, centre)
//
//  ("verteilt" swaps the blocks: the first role in the middle) and a
//  behaviour that fits the instrument (roleLayer). Colours: the show's colour
//  plus one partner colour (melody / vocal), white only for the snare in a
//  drop – real rigs show one or two colours at a time. No lane flashes
//  faster than the beat (hi-hats play on the offbeat, melody / bass / vocal
//  set the brightness instead of flashing every note).
// ═══════════════════════════════════════════════════════════════════════

import { meanLevel, drumStyle } from './DrumPatterns.js';
import { kickOnly } from './LaserLayers.js';

export const ROLE_LABELS = { kick: 'Kick', snare: 'Snare', roll: 'Snare-Wirbel', hat: 'Hi-Hat', bass: 'Bass', lead: 'Melodie', vocal: 'Gesang' };
const TRACKS = ['kick', 'snare', 'hat', 'bass', 'lead', 'vocal'];

function pct(arr, p) {
    const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
}
const countIn = (times, a, b) => {
    let n = 0;
    if (times) for (const x of times) if (x >= a && x < b) n++;
    return n;
};

/**
 * Loudness of every track in every 4-bar chunk of the song, and a reference
 * (90th percentile over the chunks) so "loud" means loud for this track.
 * @param {object} stems   map.stems
 * @param {number[]} downbeats  bar start times
 * @returns {{ref: Object<string, number>}}
 */
export function songReference(stems, downbeats) {
    const ref = {};
    for (const k of TRACKS) {
        const lv = [];
        for (let i = 0; i + 1 < downbeats.length; i += 4) lv.push(meanLevel(stems, k, downbeats[i], downbeats[Math.min(downbeats.length - 1, i + 4)]));
        ref[k] = Math.max(0.05, pct(lv, 0.9));
    }
    return { ref };
}

/**
 * What plays between a and b: relative level per track, drum counts per bar.
 * @returns {{lv: Object<string, number>, vocalAbs: number, kicks: number, kickOnly: number, hats: number, backbeat: number, roll: number, four: number}}
 */
export function chunkActivity(map, a, b, ref) {
    const st = map.stems;
    const lv = {};
    for (const k of TRACKS) lv[k] = meanLevel(st, k, a, b) / ref[k];
    const dr = st.drums || {};
    const bars = (dr.bars || []).filter(x => x.time >= a - 0.02 && x.time < b - 0.02);
    const nb = Math.max(1, bars.length);
    const ko = kickOnly(dr) || {};
    return {
        lv,
        vocalAbs: meanLevel(st, 'vocal', a, b), // vocals are often thin: also loud enough in absolute terms
        kicks: countIn(dr.kick, a, b) / nb,
        kickOnly: countIn(ko.kick, a, b) / nb,
        hats: countIn(dr.hat, a, b) / nb,
        // clap / snare on beat 2 or 4
        backbeat: bars.filter(x => /[SX]/.test(x.pattern[4]) || /[SX]/.test(x.pattern[12])).length / nb,
        roll: bars.filter(x => drumStyle(x) === 'roll').length / nb,
        four: bars.filter(x => drumStyle(x) === 'four').length / nb,
    };
}

/**
 * The instruments that carry a chunk, most important first.
 * @param {object} act    chunkActivity
 * @param {string} type   part type (intro strophe buildup drop break outro)
 * @param {number} max    most roles (2 calm … 4 wild)
 * @returns {string[]} roles: kick snare roll hat bass lead vocal
 */
export function pickRoles(act, type, max = 4) {
    const { lv } = act;
    const on = {
        kick: lv.kick >= 0.5 && act.kicks >= 2,
        snare: lv.kick >= 0.5 && act.backbeat >= 0.5,
        roll: type === 'buildup' && act.roll >= 0.5,
        hat: lv.hat >= 0.5 && act.hats >= 3,
        bass: lv.bass >= 0.55,
        lead: lv.lead >= 0.6,
        vocal: lv.vocal >= 0.75 && act.vocalAbs >= 0.25,
    };
    const drums = on.kick || type === 'drop';
    const order = drums ? ['kick', 'snare', 'roll', 'lead', 'hat', 'vocal', 'bass']
        : ['vocal', 'lead', 'roll', 'bass', 'hat', 'kick', 'snare'];
    max = Math.min(3, max); // more lanes than 3 no longer read as groups on a real rig
    let roles = order.filter(r => on[r]);
    // the vocal is the song's front: it keeps its lane even next to big drums
    if (on.vocal && drums && !roles.slice(0, max).includes('vocal')) roles.splice(max - 1, 0, 'vocal');
    return roles.slice(0, max);
}

/**
 * Laser groups for n lanes (1–3): mirrored blocks, outer → centre.
 * layout 'verteilt' swaps them (first lane in the centre) for a second look.
 */
export function laneGroups(n, layout = 'block') {
    if (n <= 1) return ['alle'];
    const lanes = n === 2 ? ['aussen', 'mitte'] : ['aussen', 'teil3/8|teil6/8', 'teil4/8|teil5/8'];
    return layout === 'verteilt' ? lanes.reverse() : lanes;
}

const wrap = h => ((Math.round(h) % 360) + 360) % 360;

/**
 * The laser cue value for one role on one lane.
 * @param {string} role
 * @param {string} lasers  group
 * @param {object} c  { type, look (0, 1, …), hue (part hue or null), act (chunkActivity) }
 */
export function roleLayer(role, lasers, { type = 'drop', look = 0, hue = null, act = null } = {}) {
    const drop = type === 'drop';
    const kickSrc = act && act.kickOnly >= 3.2 ? 'kick' : 'beat';
    const v = { lasers };
    const partner = hue !== null ? partnerHue(hue) : null;
    switch (role) {
        case 'kick':
            // every other drop phrase: the kick runs as a ripple across its lane,
            // every fourth: a chase that moves on with each kick
            if (look % 4 === 3 && drop) Object.assign(v, { chase: kickSrc, steps: 4, hit: kickSrc });
            else if (look % 2 === 1 && drop) Object.assign(v, { hit: kickSrc, stagger: 0.25 });
            else Object.assign(v, { hit: kickSrc });
            break;
        case 'snare':
            Object.assign(v, { hit: 'snare' });
            if (drop) v.color = 'weiss';
            break;
        case 'roll': Object.assign(v, { chase: 'snare', steps: 8, hit: 'snare' }); break;
        // hi-hats come 8–16 times a bar: a beam flashing that fast looks broken
        // (and is above 3 flashes/s), so the hat lane plays the offbeat
        case 'hat': Object.assign(v, { hit: 'offbeat', dim: 0.6 }); break;
        // bass / melody / vocal notes come faster than a beam should flash:
        // their loudness sets the brightness, the melody's line lifts the beams
        case 'bass': Object.assign(v, { follow: 'bass', stagger: 1 }); break;
        case 'lead':
            Object.assign(v, { follow: 'lead', aim: 'lead' });
            if (partner !== null) v.color = partner;
            break;
        case 'vocal':
            Object.assign(v, { follow: 'vocal', stagger: 2, pattern: 'ocean-wave' });
            if (partner !== null) v.color = partner;
            break;
        default: break;
    }
    // both sides of the stage move as mirror images
    if (lasers !== 'alle' || role === 'kick') v.mirror = true;
    return v;
}

/** The one partner colour next to the show's colour (opposite on the colour wheel). */
export function partnerHue(hue) {
    return wrap(hue + 180);
}

/** Short German text for a set of roles ("Kick + Snare + Melodie"). */
export function rolesText(roles) {
    return roles.map(r => ROLE_LABELS[r] || r).join(' + ');
}
