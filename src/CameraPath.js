// ── Camera path: keyframed camera points on the song timeline ────────────────
// A key = { id, time (s), pos:[x,y,z], target:[x,y,z], fov, ease }.
// Positions and targets run through a centripetal-free (uniform) Catmull-Rom
// spline so the flight has no corners; `ease` shapes the timing between two
// keys ('smooth' = ease in/out, 'linear', 'hold' = jump cut at the next key).
// Used for live playback and the video export (the export drives the same
// render loop, so the path ends up in the file frame-exact).
//
// Keys of a programmed camera path (src/AutoCamera.js, show files) also have
//   view   place relative to the stage's audience zone (CAMERA_VIEWS in
//          src/CameraDirector.js): the same path fits every stage, pos and
//          target are worked out for the stage that is up
//   pulse  small zoom on every beat while this key is active (degrees)
//   note   what the shot shows, for the list
// Points set by hand have no view and stay where they were put.

import { clampToBounds, parseView, viewPose, getCameraBounds } from './CameraDirector.js';

export const EASES = ['smooth', 'linear', 'in', 'hold'];
export const EASE_LABELS = { smooth: 'Weich', linear: 'Linear', in: 'Schneller werdend', hold: 'Schnitt' };
const MAX_PULSE = 4;
const OVER_CROWD_Y = 2.3; // metres

const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
const vec = v => (Array.isArray(v) && v.length >= 3 ? [num(v[0]), num(v[1]), num(v[2])] : [0, 0, 0]);
let _id = 0;

export function makeCameraKey(time, pos, target, fov = 55, ease = 'smooth', { view = null, pulse = 0, note = '' } = {}) {
    const key = {
        id: 'ck' + Date.now().toString(36) + (_id++).toString(36),
        time: Math.max(0, num(time)),
        pos: vec(pos), target: vec(target),
        fov: Math.min(120, Math.max(10, num(fov, 55))),
        ease: EASES.includes(ease) ? ease : 'smooth',
    };
    const v = parseView(view);
    if (v) {
        key.view = v;
        if (!Array.isArray(pos) || !Array.isArray(target)) Object.assign(key, poseOf(v, getCameraBounds('openair')));
    }
    if (num(pulse) > 0) key.pulse = Math.min(MAX_PULSE, num(pulse));
    if (note) key.note = String(note).slice(0, 80);
    return key;
}

function poseOf(view, bounds) {
    const p = viewPose(view, bounds);
    // above the heads and arms of the crowd (small clubs: as high as the room allows)
    const y = Math.max(p.pos.y, Math.min(bounds.maxY, OVER_CROWD_Y));
    return { pos: [p.pos.x, y, p.pos.z], target: [p.look.x, p.look.y, p.look.z] };
}

/** The path for a stage: keys with a view get their place in this camera zone. */
export function resolveCameraPath(path, bounds) {
    if (!Array.isArray(path) || !bounds) return path || [];
    return path.map(k => (k.view ? { ...k, ...poseOf(k.view, bounds) } : k));
}

/** Validates and sorts imported keys. */
export function sanitizeCameraPath(data) {
    if (!Array.isArray(data)) return [];
    return data
        .filter(k => k && Number.isFinite(+k.time))
        .map(k => ({ ...makeCameraKey(k.time, k.pos, k.target, k.fov, k.ease, k), id: typeof k.id === 'string' ? k.id : makeCameraKey(0).id }))
        .sort((a, b) => a.time - b.time);
}

/** Adds a key; a key within `snap` seconds of an existing one replaces it. */
export function upsertCameraKey(path, key, snap = 0.05) {
    const rest = path.filter(k => Math.abs(k.time - key.time) > snap);
    rest.push(key);
    return rest.sort((a, b) => a.time - b.time);
}

export function removeCameraKey(path, id) { return path.filter(k => k.id !== id); }

function easeT(t, ease) {
    if (ease === 'linear') return t;
    if (ease === 'in') return t * t;
    if (ease === 'hold') return 0;
    return t * t * (3 - 2 * t); // smoothstep
}

function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
const spline3 = (a, b, c, d, t) => [0, 1, 2].map(i => catmull(a[i], b[i], c[i], d[i], t));

/**
 * Camera state at song time `time`: { pos, target, fov } or null for an empty
 * path. Before the first key it holds the first, after the last the last.
 * With `bounds` (camera zone) flights between two view keys stay inside it.
 */
export function sampleCameraPath(path, time, { bounds = null } = {}) {
    if (!path || !path.length) return null;
    if (path.length === 1 || time <= path[0].time) return { pos: [...path[0].pos], target: [...path[0].target], fov: path[0].fov };
    const last = path[path.length - 1];
    if (time >= last.time) return { pos: [...last.pos], target: [...last.target], fov: last.fov };
    let i = 0;
    while (i < path.length - 2 && time >= path[i + 1].time) i++;
    const k1 = path[i], k2 = path[i + 1];
    // a cut ends the curve: the shot before or after it must not bend this one
    const k0 = path[i - 1] && path[i - 1].ease !== 'hold' ? path[i - 1] : k1;
    const k3 = path[i + 2] && k2.ease !== 'hold' ? path[i + 2] : k2;
    const span = Math.max(1e-6, k2.time - k1.time);
    const u = easeT(Math.min(1, Math.max(0, (time - k1.time) / span)), k1.ease);
    let pos = spline3(k0.pos, k1.pos, k2.pos, k3.pos, u);
    if (bounds && k1.view && k2.view) {
        const p = clampToBounds({ x: pos[0], y: pos[1], z: pos[2] }, bounds);
        pos = [p.x, p.y, p.z];
    }
    return {
        pos,
        target: spline3(k0.target, k1.target, k2.target, k3.target, u),
        fov: k1.fov + (k2.fov - k1.fov) * u,
    };
}

/** Index of the last entry with time <= t in a sorted list, or -1. */
function lastAt(list, t) {
    let lo = 0, hi = list.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].time <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
}

/**
 * Zoom on the beat (degrees to take off the field of view) at song time `time`:
 * full on the beat, gone half a beat later, with a short swing up before it.
 */
export function cameraPulse(path, beats, time) {
    if (!path || !path.length || !Array.isArray(beats)) return 0;
    const k = path[lastAt(path, time)];
    if (!k || !k.pulse) return 0;
    const i = lastAt(beats, time);
    if (i < 0 || i + 1 >= beats.length) return 0;
    const phase = (time - beats[i].time) / Math.max(1e-3, beats[i + 1].time - beats[i].time);
    return k.pulse * Math.max(Math.exp(-6 * phase), 1 - (1 - phase) / 0.12);
}

/** Start times of the shots: the first key and every key after a cut. */
export function shotStarts(path) {
    return (path || []).filter((k, i) => i === 0 || path[i - 1].ease === 'hold').map(k => k.time);
}

export function formatTime(sec) {
    const s = Math.max(0, sec);
    return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}
