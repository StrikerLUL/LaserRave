// ═══════════════════════════════════════════════════════════════════════
//  TV direction: several cameras and the cuts between them.
//
//  Camera 1 is the camera flight of the show (src/AutoCamera.js, show file):
//  it keeps the big moments, i.e. the push-in before a drop, the first bars
//  of the drop and the fireworks. In between the direction cuts away for a
//  few bars to the crowd and to close-ups of DJ and stage, like a live
//  broadcast, and then back to camera 1. Every cut sits on a downbeat.
//
//  Pure and without dice: the same song gives the same edit, live and in the
//  video export (tests/broadcast.test.js). Glue: src/features/broadcast.js
// ═══════════════════════════════════════════════════════════════════════

import { clampToBounds } from './CameraDirector.js';
import { shotStarts } from './CameraPath.js';

/** The other cameras. crowd: needs people, pit: needs a moshpit. */
export const TV_CAMERAS = {
    menge: { label: 'Publikum von oben', crowd: true },
    reihen: { label: 'Erste Reihen', crowd: true },
    pit: { label: 'Moshpit', crowd: true, pit: true },
    dj: { label: 'Nahaufnahme DJ' },
    buehne: { label: 'Nahaufnahme Bühne' },
};

/** Which camera comes next, by song part: crowd and stage take turns. */
const ORDER = {
    drop: ['dj', 'menge', 'buehne', 'reihen'],
    buildup: ['reihen', 'dj'],
    break: ['menge', 'dj', 'reihen', 'buehne'],
    strophe: ['dj', 'reihen', 'buehne', 'menge'],
};
const orderOf = type => ORDER[type] || ORDER[{ intro: 'break', outro: 'break', bridge: 'break', calm: 'break', build: 'buildup' }[type]] || ORDER.strophe;

/** The first cutaway of every drop shows the people: that is when all arms are up. */
const DROP_FIRST = ['reihen', 'menge'];

export const TV_RULES = {
    drop: { gap: 4, len: 3.4 },   // seconds of camera 1 between two cutaways / of a cutaway, then up to the next downbeat
    other: { gap: 9, len: 5 },
    openSec: 3.4,                 // camera 1 opens every drop at least this long
    holdBars: 4,                  // and has the last bars before it
    fireworks: [1.5, 8.5],          // before / after a fireworks cue
    startSec: 5, endSec: 8,       // first and last seconds of the song
    scrap: 2.6,                   // camera 1 never shows for less than this
};
const EPS = 0.09;

/** nth cutaway of this part type → camera, never the same twice in a row. first = the first one of a drop (n = number of the drop) */
export function pickCamera(type, n, { crowd = true, pit = false, last = null, first = false } = {}) {
    if (first && crowd) {
        if (pit) return 'pit';
        const k = DROP_FIRST[n % DROP_FIRST.length];
        return k === last ? DROP_FIRST[(n + 1) % DROP_FIRST.length] : k;
    }
    const list = orderOf(type).filter(k => crowd || !TV_CAMERAS[k].crowd);
    let k = list[n % list.length];
    if (k === last) k = list[(n + 1) % list.length];
    return k;
}

/**
 * The cutaways of a song.
 * @param {object[]} path       camera keys of camera 1
 * @param {object} o
 * @param {object[]} o.parts    song parts { start, end, type }
 * @param {number[]} o.downbeats
 * @param {object[]} [o.cues]   cues of the show (fireworks stay with camera 1)
 * @param {boolean} [o.crowd] @param {boolean} [o.pit]
 * @returns {{start:number, end:number, cam:string, side:number}[]} sorted, without overlaps
 */
export function planBroadcast(path, { parts = [], downbeats = [], cues = [], crowd = true, pit = false } = {}) {
    if (!parts.length || downbeats.length < 8) return [];
    const R = TV_RULES;
    const songEnd = parts[parts.length - 1].end;
    const bar = (downbeats[downbeats.length - 1] - downbeats[0]) / (downbeats.length - 1);
    const drops = parts.filter((p, i) => p.type === 'drop' && (i === 0 || parts[i - 1].type !== 'drop')).map(p => p.start);
    const barAfter = t => downbeats.find(d => d >= t - EPS) ?? Infinity;

    // times that belong to camera 1
    const own = [[-1, R.startSec], [songEnd - R.endSec, Infinity]];
    for (const d of drops) own.push([d - R.holdBars * bar, barAfter(d + R.openSec)]);
    for (const c of cues) if (c.action === 'fireworks') own.push([c.time - R.fireworks[0], c.time + R.fireworks[1]]);
    own.sort((a, b) => a[0] - b[0]);
    const taken = (a, b) => own.find(([x, y]) => a < y - EPS && b > x + EPS);

    const cuts = shotStarts(path); // where camera 1 changes its own shot
    const typeAt = t => (parts.find(p => t >= p.start - EPS && t < p.end - EPS) || {}).type;
    const out = [], count = {};
    let lastDrop = -1; // number of the drop that had its first cutaway
    let free = 0; // earliest start of the next cutaway
    for (let i = 0; i < downbeats.length; i++) {
        const start = downbeats[i];
        if (start < free - EPS) continue;
        // not just after camera 1 has cut itself
        if (cuts.some(c => start - c > EPS && start - c < R.scrap)) continue;
        const type = typeAt(start);
        if (!type) continue;
        const rule = type === 'drop' ? R.drop : R.other;
        let end = barAfter(start + rule.len);
        // no scrap of an old shot after coming back
        const next = cuts.find(c => c > end + EPS && c - end < R.scrap);
        if (next !== undefined) end = next;
        // a new part starts with its own picture
        const part = parts.find(p => start >= p.start - EPS && start < p.end - EPS);
        if (part && part.end < end - EPS) {
            if (part.end - start < 2.5) continue;
            end = part.end;
        }
        const block = taken(start, end);
        if (block) { free = Math.max(free, Math.min(block[1], songEnd)); continue; }
        if (!(end < songEnd)) break;
        const drop = type === 'drop' ? drops.filter(d => d <= start + EPS).length - 1 : -1;
        const first = drop > lastDrop;
        if (first) lastDrop = drop;
        else count[type] = (count[type] ?? -1) + 1;
        out.push({ start, end, cam: pickCamera(type, first ? drop : count[type], { crowd, pit, first, last: out.length ? out[out.length - 1].cam : null }), side: out.length % 2 ? -1 : 1 });
        free = end + rule.gap;
    }
    return out;
}

/** The cutaway that is on at song time t, or null (camera 1). */
export function cutawayAt(list, t) {
    let lo = 0, hi = list.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1, c = list[mid];
        if (t < c.start) hi = mid - 1; else if (t >= c.end) lo = mid + 1; else return c;
    }
    return null;
}

const mix = (a, b, f) => a + (b - a) * f;
const deg = r => r * 180 / Math.PI;

/**
 * Where a camera stands and looks, f = 0 … 1 through its shot.
 * @param {string} cam key of TV_CAMERAS
 * @param {object} place
 * @param {object} place.bounds camera zone of the stage (getCameraBounds); no camera leaves it
 * @param {object|null} place.area crowdArea(), place.pit planPit(), place.dj { x, y, standZ }
 * @returns {{pos:number[], target:number[], fov:number, shake:number}|null}
 */
export function cameraPose(cam, { bounds, area, pit, dj }, f = 0, side = 1, t = 0) {
    const s = bounds.scale ?? 1, z0 = bounds.minZ;
    let p, look, fov;
    if (TV_CAMERAS[cam]?.crowd && !area) return null;
    const half = area ? (area.x1 - area.x0) / 2 : 0, depth = area ? area.z1 - area.z0 : 0;
    switch (cam) {
        case 'menge': // crane at the stage edge, the whole crowd
            if (area.ring) { p = [side * mix(-7, 3, f), 11, 25]; look = [0, 1, -area.ring.r1 * 0.6]; fov = 52; break; }
            p = [side * mix(-0.3, 0.05, f) * Math.min(half, 24), mix(5.2, 6.4, f), area.z0 - 7];
            look = [side * mix(0.12, 0.02, f) * half, 0.4, area.z0 + Math.min(depth * 0.45, 11)]; fov = 50;
            break;
        case 'reihen': { // from the pit in front of the stage into the faces
            if (area.ring) { p = [side * mix(15, 13, f), 3, 23]; look = [side * mix(-4, -6, f), 1.6, 17]; fov = 40; break; }
            const w = Math.min(half, 9);
            p = [side * mix(0.75, 0.45, f) * w, 2.3, area.z0 - 3.4]; look = [-side * mix(0.25, 0.45, f) * w, 1.6, area.z0 + 4]; fov = 42;
            break;
        }
        case 'pit': { // over the edge of the moshpit, slowly around it
            if (!pit) return null;
            const a = -Math.PI / 2 + side * mix(0.55, 0.15, f), d = pit.r * 1.9;
            p = [pit.x + Math.cos(a) * d, pit.r * 0.75 + 1.6, pit.z + Math.sin(a) * d]; look = [pit.x, 0.8, pit.z]; fov = 50;
            break;
        }
        case 'dj': {
            if (!dj) return null;
            p = [dj.x + side * mix(2.8, 1.8, f) * Math.min(1, s * 1.6), dj.y + 2.3, dj.standZ + 7]; look = [dj.x, dj.y + 1.35, dj.standZ]; fov = 0;
            break;
        }
        case 'buehne': // along the rig
            p = [side * mix(-9, -6, f) * s, bounds.minY + 5 * s, z0 + (bounds.maxZ - z0) * 0.3];
            look = [bounds.focus.x + side * mix(-7, 6, f) * s, bounds.focus.y + 4.5 * s, bounds.focus.z]; fov = 36;
            break;
        default: return null;
    }
    const c = clampToBounds({ x: p[0], y: p[1], z: p[2] }, bounds);
    // in halls the crowd starts closer to the stage than the camera may go: still look at faces
    if (TV_CAMERAS[cam].crowd && cam !== 'pit' && !area.ring) look[2] = Math.max(look[2], c.z + (cam === 'menge' ? 9 : 7) * Math.min(1, depth / 20));
    // the picture of the DJ is always about 3 m high, from wherever the camera may stand
    if (cam === 'dj') fov = Math.min(55, Math.max(6, 2 * deg(Math.atan(1.5 / Math.max(1, Math.hypot(c.x - look[0], c.y - look[1], c.z - look[2]))))));
    // a person holds the camera: the picture breathes a little, less through a long lens
    const hand = fov / 50 * 0.06;
    return {
        pos: [c.x + Math.sin(t * 0.9) * hand, c.y + Math.sin(t * 1.3 + 1) * hand * 0.6, c.z],
        target: [look[0] + Math.sin(t * 0.7 + 2) * hand, look[1] + Math.sin(t * 1.1) * hand, look[2]],
        fov, shake: fov / 120,
    };
}
