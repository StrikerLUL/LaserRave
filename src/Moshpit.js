// ── Crowd: the moshpit ───────────────────────────────────────────────────────
// In hard songs (rock, metal) a circle opens in the crowd before the drop and
// everybody in it runs into each other when the drop comes. Pure functions,
// no three.js (tests/crowdMood.test.js).

import { personRank } from './ShowExtras.js';

const TAU = Math.PI * 2;
const clamp01 = v => Math.min(1, Math.max(0, v));
const smooth = v => { const x = clamp01(v); return x * x * (3 - 2 * x); };

export const PIT_MODES = { auto: 'Automatisch (Rock & Metal)', immer: 'Bei jedem Drop', aus: 'Aus' };
/** Beats before the drop in which the circle opens. */
export const OPEN_BEATS = 12;
/** Beats after the drop until everybody has run in. */
export const RUN_BEATS = 2;

/** Bands and words that mean „moshpit“. Compared with the song name, lower case, whole words. */
const HARD = [
    'rammstein', 'metallica', 'slipknot', 'system of a down', 'linkin park', 'limp bizkit', 'rage against the machine',
    'korn', 'disturbed', 'bring me the horizon', 'parkway drive', 'electric callboy', 'eskimo callboy', 'iron maiden',
    'motorhead', 'motörhead', 'slayer', 'megadeth', 'pantera', 'anthrax', 'sepultura', 'gojira', 'mastodon',
    'machine head', 'lamb of god', 'trivium', 'bullet for my valentine', 'avenged sevenfold', 'papa roach', 'godsmack',
    'five finger death punch', 'volbeat', 'sabaton', 'powerwolf', 'amon amarth', 'in flames', 'arch enemy', 'heaven shall burn',
    'architects', 'while she sleeps', 'a day to remember', 'killswitch engage', 'hatebreed', 'ghost', 'judas priest',
    'black sabbath', 'ac dc', 'acdc', 'marilyn manson', 'rob zombie', 'nine inch nails', 'ministry', 'eisbrecher',
    'oomph', 'megaherz', 'stahlmann', 'lindemann', 'emigrate', 'böhse onkelz', 'die toten hosen', 'die ärzte', 'broilers',
    'knorkator', 'saltatio mortis', 'in extremo', 'feuerschwanz', 'green day', 'the offspring', 'blink 182', 'sum 41',
    'rise against', 'foo fighters', 'nirvana', 'guns n roses', 'the prodigy', 'skindred', 'babymetal', 'sleep token', 'spiritbox',
    'metal', 'metalcore', 'deathcore', 'hardcore', 'hardrock', 'hard rock', 'punk', 'thrash', 'nu metal',
];
const words = s => ` ${String(s || '').toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
// too common in other titles to count on their own: only as the artist in front of „ - “
const ARTIST_ONLY = new Set(['ghost', 'korn', 'anthrax', 'ministry', 'disturbed', 'architects', 'emigrate', 'nirvana', 'metal', 'punk', 'hardcore']);

/** Is this a song for a moshpit? Goes by the file name („Rammstein - Du hast.mp3“). */
export function isHardSong(name) {
    const all = words(name), artist = words(String(name || '').split(/\s[-–—]\s/)[0]);
    return HARD.some(h => (ARTIST_ONLY.has(h) ? artist === ` ${h} ` : all.includes(` ${h} `)));
}

export const pitWanted = (mode, songName) => mode === 'immer' || (mode !== 'aus' && isHardSong(songName));

/**
 * Where the pit is: { x, z, r } in the front half of the crowd, or null when the room is too small.
 * @param {{x0:number,x1:number,z0:number,z1:number,ring?:{r0:number,r1:number}|null}} area crowdArea()
 */
export function planPit(area) {
    if (!area) return null;
    if (area.ring) { // round stage: the pit is on the side of the main camera
        const r = Math.min(4.2, (area.ring.r1 - area.ring.r0) * 0.25);
        return r < 2 ? null : { x: 0, z: area.ring.r0 + r + 3, r };
    }
    const w = area.x1 - area.x0, d = area.z1 - area.z0;
    const r = Math.min(4.4, d * 0.22, w * 0.2);
    if (r < 2) return null;
    return { x: (area.x0 + area.x1) / 2, z: area.z0 + r + Math.min(3.5, d * 0.12), r };
}

/** The place the crowd takes up: a box, or a ring around a stage in the middle. */
export function crowdArea(members, round = false) {
    if (!members || members.length < 4) return null;
    const xs = [], zs = [];
    let r0 = Infinity, r1 = 0;
    for (const m of members) {
        const p = m.home || m;
        xs.push(p.x); zs.push(p.z);
        const r = Math.hypot(p.x, p.z);
        r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    }
    const lo = a => Math.min(...a), hi = a => Math.max(...a);
    return { x0: lo(xs), x1: hi(xs), z0: lo(zs), z1: hi(zs), ring: round ? { r0, r1 } : null };
}

/** How far the pit is: open 0..1 (the crowd makes room), mosh 0..1 (people run in). */
export function pitState(m) {
    const since = m.sinceDrop ?? Infinity, to = m.beatsToDrop ?? Infinity;
    if (m.part === 'drop') {
        return { open: 1, mosh: smooth(since / RUN_BEATS) };
    }
    if (m.part === 'idle' || m.part === undefined) return { open: 0, mosh: 0 };
    if (to > 0 && to <= OPEN_BEATS) return { open: smooth((OPEN_BEATS - to) / 5), mosh: 0 };
    if (!Number.isFinite(to) && m.part === 'build') return { open: smooth(((m.buildUp ?? 0) - 0.4) * 2.5), mosh: 0 }; // live input
    return { open: 0, mosh: 0 };
}

/**
 * Where one person goes: offset from the own place (m) and how much they are in the pit.
 * @param {{x:number, z:number, phase:number, i:number}} p own place, i = number of the person
 * @returns {{dx:number, dz:number, pit:number}}
 */
export function pitOffset(p, pit, state, beat, out = {}) {
    out.dx = out.dz = out.pit = 0;
    if (!pit || (state.open <= 0 && state.mosh <= 0)) return out;
    const rx = p.x - pit.x, rz = p.z - pit.z, r = Math.hypot(rx, rz);
    const wall = pit.r * 1.45; // the people around it make room
    if (r >= wall) return out;
    const ux = r > 1e-3 ? rx / r : 1, uz = r > 1e-3 ? rz / r : 0;
    // the circle: everybody inside is pushed out to its edge
    const edge = pit.r + (r / wall) * (wall - pit.r);
    let x = pit.x + rx + (ux * edge - rx) * state.open;
    let z = pit.z + rz + (uz * edge - rz) * state.open;
    if (state.mosh > 0 && r < pit.r) {
        // round and round, in and out, with a bump into the next one on every beat
        const seed = personRank(p.i + 7), speed = 0.16 + seed * 0.12;
        const turn = Math.atan2(uz, ux) + beat * speed + Math.sin(TAU * beat * 0.25 + p.phase) * 0.3;
        const bump = Math.sin(TAU * beat * 0.5 + p.phase * 2.3) * 0.4;
        const rr = pit.r * (0.15 + 0.68 * Math.sqrt(0.5 + 0.5 * Math.sin(beat * (0.35 + seed * 0.3) + p.phase))) + bump;
        const mx = pit.x + Math.cos(turn) * rr, mz = pit.z + Math.sin(turn) * rr;
        x += (mx - x) * state.mosh; z += (mz - z) * state.mosh;
        out.pit = state.mosh;
    }
    out.dx = x - p.x; out.dz = z - p.z;
    return out;
}
