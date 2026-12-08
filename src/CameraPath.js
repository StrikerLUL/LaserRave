// ── Camera path: keyframed camera points on the song timeline ────────────────
// A key = { id, time (s), pos:[x,y,z], target:[x,y,z], fov, ease }.
// Positions and targets run through a centripetal-free (uniform) Catmull-Rom
// spline so the flight has no corners; `ease` shapes the timing between two
// keys ('smooth' = ease in/out, 'linear', 'hold' = jump cut at the next key).
// Used for live playback and the video export (the export drives the same
// render loop, so the path ends up in the file frame-exact).

export const EASES = ['smooth', 'linear', 'hold'];
export const EASE_LABELS = { smooth: 'Weich', linear: 'Linear', hold: 'Schnitt' };

const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
const vec = v => (Array.isArray(v) && v.length >= 3 ? [num(v[0]), num(v[1]), num(v[2])] : [0, 0, 0]);
let _id = 0;

export function makeCameraKey(time, pos, target, fov = 55, ease = 'smooth') {
    return {
        id: 'ck' + Date.now().toString(36) + (_id++).toString(36),
        time: Math.max(0, num(time)),
        pos: vec(pos), target: vec(target),
        fov: Math.min(120, Math.max(10, num(fov, 55))),
        ease: EASES.includes(ease) ? ease : 'smooth',
    };
}

/** Validates and sorts imported keys. */
export function sanitizeCameraPath(data) {
    if (!Array.isArray(data)) return [];
    return data
        .filter(k => k && Number.isFinite(+k.time))
        .map(k => ({ ...makeCameraKey(k.time, k.pos, k.target, k.fov, k.ease), id: typeof k.id === 'string' ? k.id : makeCameraKey(0).id }))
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
 */
export function sampleCameraPath(path, time) {
    if (!path || !path.length) return null;
    if (path.length === 1 || time <= path[0].time) return { pos: [...path[0].pos], target: [...path[0].target], fov: path[0].fov };
    const last = path[path.length - 1];
    if (time >= last.time) return { pos: [...last.pos], target: [...last.target], fov: last.fov };
    let i = 0;
    while (i < path.length - 2 && time >= path[i + 1].time) i++;
    const k1 = path[i], k2 = path[i + 1];
    const k0 = path[i - 1] || k1, k3 = path[i + 2] || k2;
    const span = Math.max(1e-6, k2.time - k1.time);
    const u = easeT(Math.min(1, Math.max(0, (time - k1.time) / span)), k1.ease);
    return {
        pos: spline3(k0.pos, k1.pos, k2.pos, k3.pos, u),
        target: spline3(k0.target, k1.target, k2.target, k3.target, u),
        fov: k1.fov + (k2.fov - k1.fov) * u,
    };
}

export function formatTime(sec) {
    const s = Math.max(0, sec);
    return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}
