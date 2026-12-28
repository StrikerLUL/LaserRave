// ═══════════════════════════════════════════════════════════════════════
//  Laser layers — steer single lasers or groups of lasers from show cues
//
//  A "laser" cue gives a group of lasers its own look on top of the show:
//
//    { "time": 61.9, "action": "laser",
//      "value": { "lasers": "links", "pattern": "fan", "color": "rot",
//                 "hit": "kick", "tilt": 10 } }
//
//  value fields (all optional except "lasers"):
//    lasers   which lasers: "alle", "links", "rechts", "mitte", "aussen",
//             "gerade", "ungerade", "teil2/4" (2nd of 4 blocks, left → right),
//             combined with & ("mitte&gerade" = even lasers in the middle)
//             or | ("teil1/8|teil8/8" = both ends: symmetric lanes),
//             "jeder3" / "jeder3+1" (every 3rd laser, offset 1),
//             laser numbers "1,4,7-9" (1-based) or a list [1, 4, 7]
//    pattern  own pattern for this group (any pattern name, "custom:…")
//    color    hue 0–360, a menu colour ("rot", "blau", …), "weiss",
//             "regenbogen" (hues spread over the group) or "auto"
//    dim      brightness 0..1 (0 = off)
//    tilt/pan aim offset in degrees (-60..60, tilt > 0 = down)
//    speed    motion speed of the group's pattern (0.25..4, 1 = normal)
//    offset   pattern / hit phase shift in beats (0..8)
//    stagger  phase spread over the group in beats (0..8): a wave runs across
//    hit      light only on "kick", "snare", "hat", "beat", "offbeat", "takt"
//             ("kick" = kicks without a snare on the same beat),
//             or on the notes of an instrument track: "bass", "lead", "vocal"
//    follow   brightness follows an instrument's loudness: "kick", "snare",
//             "hat", "bass", "lead" (melody), "vocal"
//    aim      "lead" / "bass": the beams rise with the melody's / bass's pitch
//    chase    the light jumps to the next part of the group on every
//             "kick" / "snare" / "hat" / "beat" / "offbeat" / "takt"
//             (with "hit" as well, the active part flashes on that source)
//    steps    how many parts the group has for "chase" (2..32, default 4)
//    mirror   true: the right half of the group moves mirrored
//    reset    true: the group goes back to the normal show
//
//  Without "beats" a laser cue holds until a later laser cue covers the same
//  laser. With "beats" it is a short accent laid over what the lasers do,
//  for that many beats. Global blackout / strobe cues still win.
// ═══════════════════════════════════════════════════════════════════════

import { patternLabel } from './PatternNames.js';
import { CUE_COLORS } from './Cues.js';
import { stemLevel, stemPitch } from './Stems.js';
import { glide } from './LaserPhysics.js';

export const GROUP_NAMES = ['alle', 'links', 'rechts', 'mitte', 'aussen', 'gerade', 'ungerade'];
export const HIT_SOURCES = ['kick', 'snare', 'hat', 'beat', 'offbeat', 'takt', 'bass', 'lead', 'vocal'];
/** Instrument tracks a group can follow with its brightness ("follow") – see src/Stems.js. */
export const FOLLOW_SOURCES = ['kick', 'snare', 'hat', 'bass', 'lead', 'vocal'];
/** Tracks whose pitch can steer a group's aim ("aim"). */
export const AIM_SOURCES = ['lead', 'bass'];
const FIELDS = ['lasers', 'pattern', 'color', 'dim', 'tilt', 'pan', 'speed', 'offset', 'stagger', 'hit', 'chase', 'steps', 'mirror', 'reset', 'follow', 'aim'];
const DEG = Math.PI / 180;

/**
 * Parses a group spec into a resolver description, or throws a German message.
 * @returns {{kind: string, a?: number, b?: number, list?: number[]}}
 */
export function parseGroup(spec) {
    if (Array.isArray(spec)) {
        const list = spec.map(Number);
        if (!list.length || list.some(n => !Number.isInteger(n) || n < 1)) throw new Error(`Laser-Liste ${JSON.stringify(spec)}: nur Nummern ab 1.`);
        return { kind: 'list', list };
    }
    if (typeof spec === 'number') spec = String(spec);
    if (typeof spec !== 'string' || !spec.trim()) throw new Error('"lasers" fehlt (welche Laser?).');
    if (spec.includes('|')) {
        const parts = spec.split('|').map(x => x.trim()).filter(Boolean);
        if (parts.length < 2) throw new Error(`"${spec}": | braucht zwei Gruppen.`);
        return { kind: 'or', parts: parts.map(parseGroup) };
    }
    if (spec.includes('&')) {
        const parts = spec.split('&').map(x => x.trim()).filter(Boolean);
        if (parts.length < 2) throw new Error(`"${spec}": & braucht zwei Gruppen.`);
        return { kind: 'and', parts: parts.map(parseGroup) };
    }
    const s = spec.trim().toLowerCase().replace('ä', 'ae').replace('ß', 'ss');
    if (GROUP_NAMES.includes(s)) return { kind: s };
    let m = /^teil\s*(\d+)\s*\/\s*(\d+)$/.exec(s);
    if (m) {
        const a = +m[1], b = +m[2];
        if (b < 1 || b > 64 || a < 1 || a > b) throw new Error(`"${spec}": teilX/Y mit 1 ≤ X ≤ Y ≤ 64.`);
        return { kind: 'teil', a, b };
    }
    m = /^jeder\s*(\d+)(?:\s*\+\s*(\d+))?$/.exec(s);
    if (m) {
        const a = +m[1], b = +(m[2] || 0);
        if (a < 2 || a > 64 || b >= a) throw new Error(`"${spec}": jederN (+K) mit 2 ≤ N ≤ 64 und K < N.`);
        return { kind: 'jeder', a, b };
    }
    if (/^[\d\s,\-]+$/.test(s)) {
        const list = [];
        for (const part of s.split(',').map(x => x.trim()).filter(Boolean)) {
            const r = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
            if (!r) throw new Error(`"${spec}": "${part}" ist keine Nummer oder kein Bereich.`);
            const a = +r[1], b = r[2] ? +r[2] : a;
            if (a < 1 || b < a || b - a > 4096) throw new Error(`"${spec}": Bereich "${part}" ungültig.`);
            for (let n = a; n <= b; n++) list.push(n);
        }
        if (!list.length) throw new Error(`"${spec}": keine Laser.`);
        return { kind: 'list', list };
    }
    throw new Error(`Unbekannte Laser-Gruppe "${spec}" (erlaubt: ${GROUP_NAMES.join(', ')}, teil2/4, jeder3+1, "1,4,7-9", mit & oder | kombiniert).`);
}

/**
 * Laser indices of a group, ordered left → right as the audience sees them.
 * @param {object} g      parsed group (parseGroup)
 * @param {number} count  lasers in the rig
 * @param {number[]} [xs] x position per laser (smaller x = left); default = index order
 */
export function resolveGroup(g, count, xs = null) {
    const order = Array.from({ length: count }, (_, i) => i);
    if (xs && xs.length >= count) {
        // lasers above each other (same x): the right half counts the other way
        // round, so rank r and rank n-1-r sit on the same truss (mirror pairs)
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < count; i++) { lo = Math.min(lo, xs[i]); hi = Math.max(hi, xs[i]); }
        const mid = (lo + hi) / 2;
        order.sort((p, q) => (xs[p] - xs[q]) || (xs[p] > mid ? q - p : p - q));
    }
    const pos = new Int32Array(count); // left → right rank of laser i in the whole rig
    order.forEach((i, r) => { pos[i] = r; });
    const n = count;
    if (g.kind === 'or') {
        const sets = g.parts.map(p => new Set(resolveGroup(p, count, xs)));
        return order.filter(i => sets.some(st => st.has(i)));
    }
    if (g.kind === 'and') {
        const sets = g.parts.map(p => new Set(resolveGroup(p, count, xs)));
        return order.filter(i => sets.every(st => st.has(i)));
    }
    let pick;
    switch (g.kind) {
        case 'alle': pick = () => true; break;
        case 'links': pick = i => pos[i] < Math.ceil(n / 2); break;
        case 'rechts': pick = i => pos[i] >= Math.floor(n / 2); break;
        case 'mitte': pick = i => pos[i] >= Math.floor(n / 4) && pos[i] < Math.max(Math.floor(n / 4) + 1, Math.ceil(n * 3 / 4)); break;
        case 'aussen': pick = i => pos[i] < Math.floor(n / 4) || pos[i] >= Math.ceil(n * 3 / 4); break;
        case 'gerade': pick = i => pos[i] % 2 === 1; break;   // laser 2, 4, 6 … (1-based, left → right)
        case 'ungerade': pick = i => pos[i] % 2 === 0; break; // laser 1, 3, 5 …
        // symmetric: block k on the left mirrors block b+1-k on the right, also when n / b is no whole number
        case 'teil': pick = i => (pos[i] < n / 2 ? Math.min(g.b - 1, Math.floor((pos[i] + 0.5) * g.b / n)) : g.b - 1 - Math.min(g.b - 1, Math.floor((n - pos[i] - 0.5) * g.b / n))) === g.a - 1; break;
        case 'jeder': pick = i => pos[i] % g.a === g.b; break;
        case 'list': { const set = new Set(g.list.map(x => x - 1)); pick = i => set.has(pos[i]); break; }
        default: pick = () => false;
    }
    return order.filter(pick);
}

/** Hue (0–360) of a colour value, 'white', 'rainbow', null (auto) or undefined (invalid). */
export function parseLayerColor(v) {
    if (v === undefined || v === null || v === 'auto') return null;
    if (typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()))) {
        const h = +v;
        return h >= 0 && h <= 360 ? h : undefined;
    }
    const s = String(v).trim().toLowerCase();
    if (s === 'weiss' || s === 'weiß') return 'white';
    if (s === 'regenbogen') return 'rainbow';
    if (s === 'gruen') return CUE_COLORS['grün'];
    return CUE_COLORS[s] !== undefined ? CUE_COLORS[s] : undefined;
}

const _norm = new WeakMap();

/**
 * Checks a laser cue value. Returns { layer, errors, warnings }; layer is the
 * normalised form the runtime uses (angles in radians), null when unusable.
 * @param {object} v
 * @param {object} [opts]
 * @param {Set<string>|null} [opts.patternNames]
 */
export function normalizeLayer(v, { patternNames = null } = {}) {
    const errors = [], warnings = [];
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { layer: null, errors: ['Laser-Cue braucht "value": { "lasers": …, … }.'], warnings };
    let group;
    try { group = parseGroup(v.lasers); } catch (e) { errors.push(e.message); }
    for (const k of Object.keys(v)) if (!FIELDS.includes(k)) warnings.push(`Unbekanntes Feld "${k}" (wird ignoriert).`);
    const L = { group, reset: v.reset === true };
    const num = (k, lo, hi, def) => {
        if (v[k] === undefined || v[k] === null) return def;
        const x = +v[k];
        if (!Number.isFinite(x) || x < lo || x > hi) { errors.push(`"${k}" muss zwischen ${lo} und ${hi} liegen (ist ${JSON.stringify(v[k])}).`); return def; }
        return x;
    };
    if (v.pattern !== undefined && v.pattern !== null && v.pattern !== 'auto') {
        if (typeof v.pattern !== 'string' || !v.pattern) errors.push('"pattern" muss ein Mustername sein.');
        else if (!v.pattern.startsWith('custom:') && patternNames && !patternNames.has(v.pattern)) errors.push(`Unbekanntes Muster "${v.pattern}".`);
        else L.pattern = v.pattern;
    }
    const c = parseLayerColor(v.color);
    if (c === undefined) errors.push(`Farbe "${v.color}" unbekannt (Farbton 0–360, ${Object.keys(CUE_COLORS).join(', ')}, weiss, regenbogen).`);
    else if (c !== null) L.color = c;
    const dim = num('dim', 0, 1, null); if (dim !== null) L.dim = dim;
    const tilt = num('tilt', -60, 60, null); if (tilt !== null) L.tilt = tilt * DEG;
    const pan = num('pan', -60, 60, null); if (pan !== null) L.pan = pan * DEG;
    const speed = num('speed', 0.25, 4, null); if (speed !== null) L.speed = speed;
    const offset = num('offset', 0, 8, null); if (offset !== null) L.offset = offset;
    const stagger = num('stagger', 0, 8, null); if (stagger !== null) L.stagger = stagger;
    const steps = num('steps', 2, 32, null); if (steps !== null) L.steps = Math.round(steps);
    for (const k of ['hit', 'chase']) {
        if (v[k] === undefined || v[k] === null || v[k] === 'aus') continue;
        if (!HIT_SOURCES.includes(v[k])) errors.push(`"${k}" muss eines von ${HIT_SOURCES.join(', ')} sein.`);
        else L[k] = v[k];
    }
    if (v.follow !== undefined && v.follow !== null && v.follow !== 'aus') {
        if (!FOLLOW_SOURCES.includes(v.follow)) errors.push(`"follow" muss eines von ${FOLLOW_SOURCES.join(', ')} sein.`);
        else L.follow = v.follow;
    }
    if (v.aim !== undefined && v.aim !== null && v.aim !== 'aus') {
        if (!AIM_SOURCES.includes(v.aim)) errors.push(`"aim" muss ${AIM_SOURCES.join(' oder ')} sein.`);
        else L.aim = v.aim;
    }
    if (v.mirror === true) L.mirror = true;
    if (!L.reset && Object.keys(L).length <= 2) warnings.push('Laser-Cue ändert nichts (nur "lasers" angegeben).');
    return { layer: errors.length ? null : L, errors, warnings };
}

function cachedLayer(cue) {
    const v = cue.value;
    if (!v || typeof v !== 'object') return null;
    let L = _norm.get(v);
    if (L === undefined) { L = normalizeLayer(v).layer; _norm.set(v, L); }
    return L;
}

/** Group resolution cache: per parsed group object and rig. */
const _groups = new WeakMap();
function groupOf(L, count, xs, rigKey) {
    let e = _groups.get(L.group);
    if (!e || e.key !== rigKey) {
        const idx = resolveGroup(L.group, count, xs);
        e = { key: rigKey, idx };
        _groups.set(L.group, e);
    }
    return e.idx;
}

/** Reused output of laserLayersAt. */
function makeState(count) {
    return { count, layer: new Array(count).fill(null), rank: new Int32Array(count), size: new Int32Array(count), active: 0 };
}
let _state = makeState(0);

/**
 * Which layer each laser has at song time t.
 * @param {Array} cues     sorted cue list
 * @param {number} t       song time (s)
 * @param {number} beatSec length of one beat (s)
 * @param {number} count   lasers in the rig
 * @param {number[]} [xs]  x position per laser (for left / right)
 * @param {string} [rigKey] changes when the rig changes (group cache)
 * @returns {{layer: Array<object|null>, rank: Int32Array, size: Int32Array, active: number}|null}
 *          null when the show has no laser cues
 */
export function laserLayersAt(cues, t, beatSec, count, xs = null, rigKey = '') {
    if (!cues || !cues.length || !(count > 0)) return null;
    if (_state.count !== count) _state = makeState(count);
    const st = _state;
    st.layer.fill(null);
    let any = false;
    const key = rigKey + '|' + count;
    for (const c of cues) {
        if (c.time > t) break;
        if (c.action !== 'laser') continue;
        any = true;
        const L = cachedLayer(c);
        if (!L) continue;
        const timed = Number.isFinite(c.beats) && c.beats > 0;
        if (timed && t >= c.time + c.beats * beatSec) continue;
        const idx = groupOf(L, count, xs, key);
        const n = idx.length;
        for (let r = 0; r < n; r++) {
            const i = idx[r];
            if (L.reset) { if (!timed) st.layer[i] = null; continue; }
            st.layer[i] = (timed && st.layer[i]) ? mergeLayer(st.layer[i], L) : L;
            st.rank[i] = r; st.size[i] = n;
        }
    }
    if (!any) return null;
    st.active = 0;
    for (let i = 0; i < count; i++) if (st.layer[i]) st.active++;
    return st;
}

const _merged = new WeakMap();
function mergeLayer(base, over) {
    let m = _merged.get(over);
    if (!m) { m = new WeakMap(); _merged.set(over, m); }
    let out = m.get(base);
    if (!out) { out = { ...base, ...over }; m.set(base, out); }
    return out;
}

/** Index of the last time ≤ t, -1 if none. */
function lastIdx(times, t) {
    let lo = 0, hi = times.length - 1, res = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] <= t) { res = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return res;
}

/**
 * Count of events of a source up to now and how long ago the last one was.
 * @param {string} src  kick | snare | hat | beat | offbeat | takt
 * @param {object} m    { t, beat (continuous beat index), beatInBar, bar, hits: {kick, snare, hat, …Strength}, beatSec }
 * @param {number} shift phase shift in beats
 * @returns {{n: number, age: number, strength: number}}  age in beats
 */
export function eventClock(src, m, shift = 0) {
    if (src === 'beat' || src === 'offbeat' || src === 'takt') {
        let b = m.beat - shift - (src === 'offbeat' ? 0.5 : 0);
        if (src === 'takt') {
            const inBar = Number.isFinite(m.beatInBar) ? m.beatInBar : Math.floor(m.beat) % 4;
            const barPos = inBar + (m.beat - Math.floor(m.beat)) - shift;
            const bars = Number.isFinite(m.bar) ? m.bar : Math.floor(m.beat / 4);
            const n = bars + Math.floor(barPos / 4);
            return { n, age: barPos - Math.floor(barPos / 4) * 4, strength: 1 };
        }
        return { n: Math.floor(b), age: b - Math.floor(b), strength: 1 };
    }
    if (src === 'bass' || src === 'lead' || src === 'vocal') {
        const o = m.stems && m.stems.onsets && m.stems.onsets[src];
        if (!o || !o.times.length) return { n: -1, age: 99, strength: 0 };
        const tt = m.t - shift * (m.beatSec || 0.5) + 0.01;
        const i = lastIdx(o.times, tt);
        if (i < 0) return { n: -1, age: 99, strength: 0 };
        return { n: i, age: Math.max(0, tt - o.times[i]) / (m.beatSec || 0.5), strength: 0.35 + 0.65 * (o.strength[i] ?? 1) };
    }
    const hits = src === 'kick' ? kickOnly(m.hits) : m.hits;
    const times = hits && hits[src];
    if (!times || !times.length) return { n: -1, age: 99, strength: 0 };
    const tt = m.t - shift * (m.beatSec || 0.5) + 0.01;
    const i = lastIdx(times, tt);
    if (i < 0) return { n: -1, age: 99, strength: 0 };
    const s = hits[src + 'Strength'];
    return { n: i, age: Math.max(0, tt - times[i]) / (m.beatSec || 0.5), strength: s && s.length > i ? 0.35 + 0.65 * s[i] : 1 };
}

const _kickOnly = new WeakMap();
/**
 * The analysis counts a snare beat as a kick too (strong attack of the whole
 * kit). For lasers "kick" means the kicks without a snare on them, so a kick
 * group and a snare group take turns instead of flashing together.
 */
export function kickOnly(hits) {
    if (!hits || !hits.kick) return hits;
    let k = _kickOnly.get(hits);
    if (k) return k;
    const sn = hits.snare || [];
    const t = [], s = [];
    let j = 0;
    for (let i = 0; i < hits.kick.length; i++) {
        const x = hits.kick[i];
        while (j < sn.length && sn[j] < x - 0.03) j++;
        if (j < sn.length && Math.abs(sn[j] - x) <= 0.03) continue;
        t.push(x); s.push(hits.kickStrength ? hits.kickStrength[i] : 1);
    }
    k = { kick: Float64Array.from(t), kickStrength: Float32Array.from(s) };
    _kickOnly.set(hits, k);
    return k;
}

/**
 * Rank a laser plays in its group: with "mirror" the right half plays the
 * left half's lasers from the outside in (laser n-1 = laser 0), so pattern,
 * ripple and chase run as mirror images on both sides of the stage.
 */
export function poseRank(L, r, n) {
    return L && L.mirror && r >= n / 2 ? n - 1 - r : r;
}

/** Phase shift (beats) of laser rank r in a group of n: offset + stagger spread. */
export function layerShift(L, r, n) {
    return (L.offset || 0) + (L.stagger ? L.stagger * (n > 1 ? r / (n - 1) : 0) : 0);
}

/**
 * Brightness gate (0..1) of a layered laser from its hit / chase / dim.
 * Returns null when the layer does not gate (the pattern's own gate stays).
 */
export function layerGate(L, r, n, m) {
    if (!L) return null;
    let g = null;
    r = poseRank(L, r, n);
    const shift = layerShift(L, r, n);
    if (L.chase) {
        const steps = Math.min(n, L.steps || 4);
        const ev = eventClock(L.chase, m, shift);
        const part = Math.min(steps - 1, Math.floor(r * steps / Math.max(1, n)));
        const on = ev.n >= 0 && ((ev.n % steps) + steps) % steps === part;
        g = on ? (L.hit ? 0.25 + 0.75 * Math.exp(-ev.age * 4) : 1) : 0;
    } else if (L.hit) {
        const ev = eventClock(L.hit, m, shift);
        // per beat; melody / bass notes come fast, so their flashes are short enough to see each note
        const decay = L.hit === 'hat' ? 6 : L.hit === 'takt' ? 1.2 : (L.hit === 'lead' || L.hit === 'bass' || L.hit === 'vocal') ? 5.5 : 3.2;
        g = ev.n >= 0 ? ev.strength * Math.exp(-ev.age * decay) : 0;
    }
    if (L.follow) {
        // averaged over the last 0.3 s: the lane breathes with the instrument
        // instead of flickering with every single note
        const lv = glide(tt => stemLevel(m.stems, L.follow, tt), m.t - layerShift(L, r, n) * (m.beatSec || 0.5), 0.3, 6);
        g = (g === null ? 1 : g) * Math.min(1, 0.08 + lv * 1.1);
    }
    if (L.dim !== undefined) g = (g === null ? 1 : g) * L.dim;
    return g;
}

const _aimHold = new WeakMap();
/**
 * Extra tilt (rad) from the pitch of an instrument track: high notes lift the
 * beams, low notes lower them (±14°), gliding between notes. While the track is quiet the last
 * pitch is held, so the beams don't jump back.
 */
export function layerAim(L, m) {
    if (!L || !L.aim || !m || !m.stems) return 0;
    // glide over the last 0.35 s: the beams follow the melody's line, not every note jump
    let p = glide(t => stemPitch(m.stems, L.aim, t), m.t);
    if (!Number.isFinite(p)) p = _aimHold.get(L) ?? 0.5;
    else _aimHold.set(L, p);
    return (0.5 - p) * 0.5;
}

/** Colour of a layered laser as [h (0..1), s, l] or null (theme colour stays). */
export function layerHsl(L, r, n) {
    if (!L || L.color === undefined) return null;
    if (L.color === 'white') return [0, 0, 0.5]; // additive beams: as bright as a saturated colour, not twice
    if (L.color === 'rainbow') return [(n > 1 ? r / n : 0), 0.95, 0.55];
    return [(L.color % 360) / 360, 0.95, 0.55];
}

/**
 * Fits a pattern context to a layered laser: own pattern runs across the group
 * (position inside the group), at the layer's speed and phase. Changes ctx in
 * place; call restoreCtx afterwards.
 */
const SAVED = ['wn', 'norm2', 'phaseOff', 'lxp', 'lyp', 'lzp', 'mb', 'beat', 'tAnim', 'laserCount'];
export function fitCtx(ctx, L, r, n, saved) {
    for (const k of SAVED) saved[k] = ctx[k];
    if (ctx.unison) { saved.i = ctx.i; saved.iPhase = ctx.iPhase; }
    const wn = n > 1 ? r / (n - 1) : 0.5;
    const phaseOff = wn * Math.PI * 2;
    ctx.lxp += phaseOff - ctx.phaseOff;
    ctx.lyp += (phaseOff - ctx.phaseOff) * 0.7;
    ctx.lzp += (phaseOff - ctx.phaseOff) * 1.3;
    ctx.wn = wn; ctx.norm2 = wn * 2 - 1; ctx.phaseOff = phaseOff;
    ctx.laserCount = n;
    if (ctx.unison) { ctx.i = r; ctx.iPhase = r % 2 === 0 ? 1 : -1; } // mirror partners move alike (src/LaserChoreo.js)
    const sp = L.speed || 1, sh = layerShift(L, r, n);
    if (Number.isFinite(ctx.mb)) ctx.mb = ctx.mb * sp - sh;
    if (Number.isFinite(ctx.beat)) ctx.beat = ctx.beat * sp - sh;
    ctx.tAnim = ctx.tAnim * sp - sh * Math.PI * 2 / 8;
}
export function restoreCtx(ctx, saved) {
    for (const k of SAVED) ctx[k] = saved[k];
    if (ctx.unison) { ctx.i = saved.i; ctx.iPhase = saved.iPhase; }
}

/** Short German summary of a laser cue for the cue list / timeline. */
export function describeLayer(v) {
    if (!v || typeof v !== 'object') return '?';
    const bits = [String(Array.isArray(v.lasers) ? v.lasers.join(',') : v.lasers)];
    if (v.reset) bits.push('zurück');
    if (v.pattern) bits.push(patternLabel(v.pattern));
    if (v.color !== undefined && v.color !== 'auto') {
        const name = typeof v.color === 'number' ? (Object.entries(CUE_COLORS).find(([, h]) => h === v.color)?.[0] || v.color) : v.color;
        bits.push(String(name));
    }
    if (v.hit) bits.push(`auf ${v.hit}`);
    if (v.chase) bits.push(`Lauf ${v.chase}`);
    if (v.follow) bits.push(`folgt ${v.follow}`);
    if (v.aim) bits.push(`Höhe nach ${v.aim}`);
    if (v.dim !== undefined) bits.push(`${Math.round(v.dim * 100)} %`);
    return bits.join(' · ');
}

/** Ready-made laser cues for the cue editor: [key, label, value]. */
export const LAYER_PRESETS = [
    ['kick-lr', 'Links auf Kick', { lasers: 'links', hit: 'kick' }],
    ['snare-r', 'Rechts auf Snare', { lasers: 'rechts', hit: 'snare' }],
    ['chase-kick', 'Lauf über alle auf Kick', { lasers: 'alle', chase: 'kick', steps: 8 }],
    ['pingpong', 'Gerade/ungerade abwechselnd', { lasers: 'gerade', hit: 'beat' }],
    ['offbeat', 'Ungerade auf Offbeat', { lasers: 'ungerade', hit: 'offbeat' }],
    ['wave', 'Welle über alle (2 Takte)', { lasers: 'alle', hit: 'takt', stagger: 4 }],
    ['mitte-weiss', 'Mitte weiß, Snare', { lasers: 'mitte', color: 'weiss', hit: 'snare' }],
    ['aussen-aus', 'Außen aus', { lasers: 'aussen', dim: 0 }],
    ['rainbow', 'Regenbogen über alle', { lasers: 'alle', color: 'regenbogen' }],
    ['reset', 'Alle zurück zur Show', { lasers: 'alle', reset: true }],
];
