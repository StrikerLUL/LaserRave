// ═══════════════════════════════════════════════════════════════════════
//  Automatic camera path — a camera flight for a whole song that belongs to
//  its show: the shots follow the song parts, the cuts sit on the downbeats
//  where the laser looks change.
//
//    intro    drone view from the back, then the flight down to the stage
//    strophe  slow moves, a new angle every 8 bars (ruhig: 16)
//    break    slow floating shots
//    buildup  one push-in from far back to the stage, faster and faster,
//             arrives on the blackout right before the drop
//    drop     opens with the whole stage and a zoom burst, then a cut every
//             4 bars (wild: 2, ruhig: 8), small zoom on every beat
//    outro    pull back and up
//
//  Shots are written as views relative to the audience zone (parseView /
//  viewPose in src/CameraDirector.js), so one path fits every stage. The keys
//  go into map.cameraPath (src/CameraPath.js) or the show file ("cameraPath")
//  and play live and in the video export when „Kamerafahrt abspielen“ is on.
// ═══════════════════════════════════════════════════════════════════════

import { CAMERA_RULES, getCameraBounds, mirrorView } from './CameraDirector.js';
import { makeCameraKey, resolveCameraPath } from './CameraPath.js';

const v = (u, h, w, lx = 0, ly = 4) => ({ u, v: h, w, lx, ly });

// A move = one shot: from view a to view b, field of view fa → fb.
const MOVES = {
    drohne:  { name: 'Drohnen-Totale', a: v(0.15, 0.95, 1, 0, 0), b: v(-0.1, 0.75, 0.9, 0, 1), fa: 48, fb: 50 },
    anflug:  { name: 'Anflug', a: v(-0.1, 0.7, 0.95, 0, 3), b: v(0, 0.16, 0.72, 0, 6), fa: 50, fb: 54, ease: 'smooth' },
    fahrt:   { name: 'Fahrt durchs Publikum', a: v(-0.55, 0.08, 0.58, 4, 7), b: v(0.05, 0.1, 0.5, 0, 6), fa: 56, fb: 56 },
    diagonal: { name: 'Diagonale', a: v(0.75, 0.25, 0.78, -4, 4), b: v(0.45, 0.3, 0.62, -2, 4), fa: 55, fb: 52 },
    pult:    { name: 'Ran ans DJ-Pult', a: v(0.25, 0.14, 0.42, 0, 2), b: v(0.08, 0.12, 0.26, 0, 1.5), fa: 48, fb: 42 },
    regie:   { name: 'Vom Regie-Turm', a: v(0.35, 0.55, 0.92, -1, 2), b: v(-0.05, 0.45, 0.82, 0, 3), fa: 52, fb: 52 },
    schweben: { name: 'Schweben', a: v(-0.6, 0.45, 0.72, 3, 2), b: v(-0.1, 0.65, 0.85, 0, 2), fa: 50, fb: 52 },
    seitlich: { name: 'Langsam von der Seite', a: v(0.85, 0.2, 0.34, -6, 3), b: v(0.55, 0.13, 0.42, -4, 4), fa: 50, fb: 48 },
    sog:     { name: 'Ran an die Bühne', a: v(0, 0.14, 0.85, 0, 5), b: v(0, 0.06, 0.35, 0, 6), fa: 58, fb: 38, ease: 'in' },
    totale:  { name: 'Totale', a: v(0, 0.3, 0.78, 0, 7), b: v(0, 0.24, 0.62, 0, 7), fa: 62, fb: 60 },
    publikum: { name: 'Totale aus dem Publikum', a: v(0.12, 0.08, 0.86, 0, 9), b: v(0.04, 0.08, 0.7, 0, 8), fa: 64, fb: 62 },
    halbseite: { name: 'Totale schräg', a: v(-0.4, 0.22, 0.75, 2, 7), b: v(-0.25, 0.2, 0.62, 1, 7), fa: 64, fb: 62 },
    himmel:  { name: 'Totale mit Himmel', a: v(0, 0.1, 0.95, 0, 12), b: v(0, 0.08, 0.85, 0, 13), fa: 68, fb: 66 },
    seite:   { name: 'Von der Seite', a: v(0.9, 0.16, 0.34, -7, 3), b: v(0.7, 0.12, 0.26, -6, 4), fa: 62, fb: 62 },
    graben:  { name: 'Aus dem Graben hoch', a: v(-0.25, 0.06, 0.2, 2, 8), b: v(0.2, 0.06, 0.2, -1, 9), fa: 74, fb: 74 },
    kran:    { name: 'Kran hoch', a: v(0.7, 0.12, 0.7, -4, 8), b: v(0.55, 0.5, 0.76, -3, 6), fa: 62, fb: 62 },
    menge:   { name: 'Mitten in der Menge', a: v(-0.45, 0.08, 0.52, 4, 8), b: v(-0.15, 0.08, 0.42, 1, 8), fa: 66, fb: 66 },
    abschied: { name: 'Zurück und hoch', a: v(0.2, 0.2, 0.6, 0, 4), b: v(0, 1, 1, 0, 0), fa: 54, fb: 50, ease: 'smooth' },
};
/** Shots per part type, used in turn. A drop always opens with the whole stage. */
const REEL = {
    opener: ['totale', 'publikum', 'halbseite'],
    strophe: ['fahrt', 'diagonal', 'pult', 'regie'],
    refrain: ['halbseite', 'kran', 'fahrt', 'regie'],
    break: ['schweben', 'seitlich', 'regie'],
    drop: ['seite', 'graben', 'kran', 'menge', 'regie'],
};

const PULSE = { ruhig: 0, normal: 1.2, wild: 1.8 }; // degrees of zoom per beat in a drop
const BURST_FOV = 14;        // the drop starts this much wider …
const BURST_BEATS = 2;       // … and is back to normal after this many beats
const CUT_GAP = 0.06;        // last key of a shot this long before the cut (s)
const SNAP = 0.08;           // a cue this close to a downbeat counts as on it (s)

const isLookChange = c => c.action === 'pattern' || (c.action === 'laser' && c.value && c.value.reset);

/** Cut times inside a part: on look changes, then every n bars in between. */
function cutsIn(a, b, { downbeats, anchors, everyBars, minSec }) {
    const cuts = [a];
    for (const t of anchors) if (t - cuts[cuts.length - 1] >= minSec && b - t >= minSec) cuts.push(t);
    const out = [];
    cuts.forEach((from, i) => {
        const to = i + 1 < cuts.length ? cuts[i + 1] : b;
        out.push(from);
        const bars = downbeats.filter(t => t > from + SNAP && t < to - SNAP);
        let last = from;
        bars.forEach((t, k) => { if ((k + 1) % everyBars === 0 && t - last >= minSec && to - t >= minSec) { out.push(t); last = t; } });
    });
    return out;
}

/** The shot list: [{ start, end, move, mirror, type, label, burst }]. */
export function planShots(parts, { downbeats = [], cues = [], style = 'normal' } = {}) {
    if (!Array.isArray(parts) || !parts.length) return [];
    const calm = style === 'ruhig', wild = style === 'wild';
    const minCalm = CAMERA_RULES.minShotSec;
    const minDrop = wild ? 3 : CAMERA_RULES.dropMinShotSec;
    const onBar = t => downbeats.find(d => Math.abs(d - t) < SNAP);
    const looks = [...new Set(cues.filter(isLookChange).map(c => onBar(c.time)).filter(t => t !== undefined))].sort((a, b) => a - b);
    const fireworks = cues.filter(c => c.action === 'fireworks').map(c => c.time);
    const used = { opener: 0, strophe: 0, refrain: 0, break: 0, drop: 0 };
    let side = 1; // side of the last shot, the next one comes from the other
    const shots = [];
    const add = (start, move, p, extra = {}) => {
        const u = MOVES[move].a.u;
        if (u) side = -side;
        shots.push({ start, move, mirror: u * side < 0, type: p.type, label: p.label || p.type, ...extra });
    };
    const next = reel => {
        let move = REEL[reel][used[reel]++ % REEL[reel].length];
        if (shots.length && shots[shots.length - 1].move === move) move = REEL[reel][used[reel]++ % REEL[reel].length];
        return move;
    };

    parts.forEach((p, i) => {
        const opensDrop = p.type === 'drop' && (i === 0 || parts[i - 1].type !== 'drop');
        // a one-bar gap or fill keeps the running shot; only a drop always cuts
        const minPart = p.type === 'drop' ? minDrop : p.type === 'buildup' ? CAMERA_RULES.sectionMinShotSec : minCalm;
        if (shots.length && !opensDrop && p.end - p.start < minPart) return;
        const anchors = looks.filter(t => t > p.start + SNAP && t < p.end - SNAP);
        const cuts = everyBars => cutsIn(p.start, p.end, { downbeats, anchors, everyBars, minSec: p.type === 'drop' ? minDrop : minCalm });
        switch (p.type) {
            case 'intro': {
                const mid = cuts(calm ? 16 : 8);
                mid.forEach((t, k) => add(t, k === mid.length - 1 ? 'anflug' : k % 2 ? 'schweben' : 'drohne', p));
                break;
            }
            case 'buildup': {
                // the last 8 bars are one push-in; anything before that stays calm
                const bars = downbeats.filter(t => t > p.start + SNAP && t < p.end - SNAP);
                const push = bars.length > 8 && bars[bars.length - 8] - p.start >= minCalm ? bars[bars.length - 8] : p.start;
                if (push > p.start) add(p.start, 'diagonal', p);
                // arrive when the lights go out before the drop
                const dark = cues.find(c => c.action === 'blackout' && c.time > p.end - 2.5 && c.time < p.end - 0.1 && c.time > push + 1);
                add(push, 'sog', p, dark ? { arrive: dark.time } : {});
                break;
            }
            case 'outro':
                add(p.start, 'abschied', p);
                break;
            default: {
                const reel = p.type === 'bridge' ? 'break' : REEL[p.type] ? p.type : 'strophe';
                const every = p.type === 'drop' ? (wild ? 2 : calm ? 8 : 4) : (calm ? 16 : 8);
                cuts(every).forEach((t, k) => {
                    if (opensDrop && k === 0) add(t, next('opener'), p, { burst: true });
                    else add(t, next(reel), p);
                });
            }
        }
    });
    const end = parts[parts.length - 1].end;
    shots.forEach((s, i) => {
        s.end = i + 1 < shots.length ? shots[i + 1].start : end;
        // fireworks go up in the first half of the shot: show the sky
        if (fireworks.some(t => t >= s.start - SNAP && t < (s.start + s.end) / 2)) s.move = 'himmel';
    });
    return shots.filter(s => s.end - s.start > 0.5);
}

/**
 * @param {object[]} parts   song parts of the show (start, end, type, label)
 * @param {object} opts
 * @param {object} [opts.bounds]     camera zone for pos / target (default: open air);
 *                                   the keys keep their view, so the path moves with the stage
 * @param {number[]} opts.downbeats  bar start times
 * @param {object[]} [opts.cues]     cues of the show: cuts on look changes, blackout, fireworks
 * @param {'ruhig'|'normal'|'wild'} [opts.style]
 * @returns {object[]} camera keys, sorted by time
 */
export function makeAutoCameraPath(parts, { bounds = null, downbeats = [], cues = [], style = 'normal' } = {}) {
    const keys = [];
    const r3 = t => Math.round(t * 1000) / 1000;
    const shots = planShots(parts, { downbeats, cues, style });
    const bar = downbeats.length > 1 ? (downbeats[downbeats.length - 1] - downbeats[0]) / (downbeats.length - 1) : 2;
    shots.forEach((s, i) => {
        const m = MOVES[s.move];
        const view = x => (s.mirror ? mirrorView(x) : x);
        const pulse = s.type === 'drop' ? PULSE[style] ?? PULSE.normal : 0;
        const last = i === shots.length - 1;
        const end = Math.min(s.arrive ?? Infinity, last ? s.end : s.end - CUT_GAP);
        const key = (t, at, fov, ease) => keys.push(makeCameraKey(r3(t), null, null, fov, ease, { view: at, pulse, note: `${s.label} · ${m.name}` }));
        const ease = m.ease || 'linear';
        const burst = s.burst && style !== 'ruhig' ? (bar / 4) * BURST_BEATS : 0;
        if (burst && s.end - s.start > burst * 2) {
            const f = burst / (s.end - s.start);
            const between = Object.fromEntries(Object.keys(m.a).map(k => [k, m.a[k] + (m.b[k] - m.a[k]) * f]));
            key(s.start, view(m.a), m.fa + BURST_FOV, 'linear');
            key(s.start + burst, view(between), m.fa, ease);
        } else key(s.start, view(m.a), m.fa, ease);
        key(end, view(m.b), m.fb, last ? 'smooth' : 'hold');
    });
    return resolveCameraPath(keys, bounds || getCameraBounds('openair'));
}

/** Camera path for a finished show file (its sections, grid and cues). */
export function cameraForShowFile(file, { style } = {}) {
    const parts = (Array.isArray(file.sections) ? file.sections : []).filter(p => p && Number.isFinite(p.start) && Number.isFinite(p.end));
    const beats = file.grid && Array.isArray(file.grid.beats) ? file.grid.beats : [];
    if (!parts.length) throw new Error('Die Show-Datei hat keine Song-Teile ("sections"). Bitte mit song-to-show.mjs neu erzeugen.');
    if (!beats.length) throw new Error('Die Show-Datei hat kein Beat-Raster ("grid"). Bitte mit song-to-show.mjs neu erzeugen.');
    return makeAutoCameraPath(parts, {
        downbeats: beats.filter(b => b.isDownbeat).map(b => b.time),
        cues: file.cues || [],
        style: style || (file.generator && file.generator.style) || 'normal',
    });
}
