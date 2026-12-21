// ═══════════════════════════════════════════════════════════════════════
//  Laser matrix — what every single laser does over time, headless
//
//  Plays a show's cues (pattern, colour, blackout, strobe and the per-laser
//  "laser" cues) over an analysed song without rendering, and records each
//  laser's brightness and colour per frame. Used to check a show before it
//  goes to the app (scripts/laser-matrix.mjs draws it as a picture: one row
//  per laser, left → right on the truss, time to the right) and to measure
//  how many lasers really follow the drums.
//
//  Brightness here = pattern gate × layer gate (hit / chase / dim), the part
//  of the app's laser brightness that differs between lasers. The overall
//  level (song part, kick punch) is the same for all lasers and left out.
// ═══════════════════════════════════════════════════════════════════════

import { cueStateAt } from './Cues.js';
import { laserLayersAt, layerGate, layerHsl, fitCtx, restoreCtx, poseRank } from './LaserLayers.js';
import { laserPatternOpacity } from './LaserPatterns.js';
import { extractDrumHits, hitEnvelope } from './LaserDynamics.js';
import { getBeatInfo } from './BeatSync.js';
import { kickOnly } from './LaserLayers.js';
import { stemLevel } from './Stems.js';

/**
 * @param {object} map   analysed song map (beats, bpm, kick/snare/hat maps)
 * @param {Array}  cues  the show's cues (sorted)
 * @param {object} [opts]
 * @param {number} [opts.lasers=24]  lasers in the simulated rig (index order = left → right)
 * @param {number} [opts.fps=40]
 * @param {number} [opts.from=0]     start time (s)
 * @param {number} [opts.to]         end time (s), default song end
 * @returns {{lasers: number, frames: number, fps: number, from: number,
 *            level: Float32Array, rgb: Uint8Array, hits: object}}
 *          level[f * lasers + i] 0..1, rgb 3 bytes per cell (colour × level)
 */
export function simulateLaserMatrix(map, cues, { lasers = 24, fps = 40, from = 0, to = null } = {}) {
    const beats = map.beats || [];
    const dur = Number.isFinite(map.duration) ? map.duration : (map.N && map.hopSec ? map.N * map.hopSec : (beats.length ? beats[beats.length - 1].time + 1 : 0));
    const end = Math.min(dur, to ?? dur);
    const frames = Math.max(0, Math.floor((end - from) * fps));
    const beatSec = 60 / (map.bpm || 120);
    const hits = extractDrumHits(map, 0.35) || {};
    const level = new Float32Array(frames * lasers);
    const rgb = new Uint8Array(frames * lasers * 3);
    const sorted = [...(cues || [])].sort((a, b) => a.time - b.time);
    const ctx = { i: 0, wn: 0, norm2: 0, iPhase: 1, phaseOff: 0, lxp: 0, lyp: 0, lzp: 0, tAnim: 0, beat: 0, mb: 0, strobeOn: false, playing: true, laserCount: lasers };
    const saved = {};
    const meter = { t: 0, beat: 0, beatInBar: 0, bar: 0, hits, beatSec, stems: map.stems || null };
    for (let f = 0; f < frames; f++) {
        const t = from + f / fps;
        const info = beats.length > 1 ? getBeatInfo(beats, t) : { phase: t / beatSec, beatInBar: 0, bar: 0 };
        meter.t = t; meter.beat = info.phase; meter.beatInBar = info.beatInBar; meter.bar = info.bar;
        const cs = cueStateAt(sorted, t, beatSec);
        const strobe = cs.strobe;
        const pat = strobe ? 'strobe' : (cs.pattern || 'fan');
        const layers = laserLayersAt(sorted, t, beatSec, lasers);
        const hue = cs.hue !== null && cs.hue !== undefined ? cs.hue : 200;
        ctx.beat = info.phase; ctx.mb = info.phase; ctx.tAnim = info.phase * Math.PI * 2 / 8;
        ctx.strobeOn = strobe && (Math.floor(t * 16) % 2 === 0);
        for (let i = 0; i < lasers; i++) {
            const wn = lasers > 1 ? i / (lasers - 1) : 0.5;
            ctx.i = i; ctx.wn = wn; ctx.norm2 = wn * 2 - 1; ctx.iPhase = i % 2 === 0 ? 1 : -1;
            ctx.phaseOff = wn * Math.PI * 2; ctx.lxp = ctx.phaseOff; ctx.lyp = ctx.phaseOff * 0.7; ctx.lzp = ctx.phaseOff * 1.3;
            ctx.laserCount = lasers;
            const L = layers && !strobe ? layers.layer[i] : null;
            let op;
            if (L && (L.pattern || L.speed || L.offset || L.stagger)) {
                fitCtx(ctx, L, poseRank(L, layers.rank[i], layers.size[i]), layers.size[i], saved);
                op = laserPatternOpacity(L.pattern || pat, ctx);
                restoreCtx(ctx, saved);
            } else {
                op = laserPatternOpacity(pat, ctx);
            }
            const g = L ? layerGate(L, layers.rank[i], layers.size[i], meter) : null;
            if (g !== null) op *= g;
            if (cs.blackout) op = 0;
            op = Math.max(0, Math.min(1, op));
            level[f * lasers + i] = op;
            const hsl = L ? layerHsl(L, layers.rank[i], layers.size[i]) : null;
            const [r, gg, b] = hsl ? hslToRgb(hsl[0], hsl[1], hsl[2]) : hslToRgb(hue / 360, 0.95, 0.55);
            const k = (f * lasers + i) * 3;
            rgb[k] = Math.round(r * op * 255); rgb[k + 1] = Math.round(gg * op * 255); rgb[k + 2] = Math.round(b * op * 255);
        }
    }
    return { lasers, frames, fps, from, level, rgb, hits };
}

/** h, s, l in 0..1 → [r, g, b] 0..1 */
export function hslToRgb(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = n => { const k = (n + h * 12) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return [f(0), f(8), f(4)];
}

/**
 * How closely each laser follows a drum: Pearson correlation of its
 * brightness with the drum's hit envelope. Returns the share of lasers above
 * `min` and the mean correlation.
 */
export function drumFollow(m, times, { min = 0.3, tau = 0.11 } = {}) {
    const n = m.frames;
    if (!n || !times || !times.length) return { share: 0, mean: 0, perLaser: [] };
    const env = new Float32Array(n);
    for (let f = 0; f < n; f++) env[f] = hitEnvelope(times, m.from + f / m.fps, tau, 0.01);
    const perLaser = [];
    for (let i = 0; i < m.lasers; i++) {
        let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
        for (let f = 0; f < n; f++) {
            const x = m.level[f * m.lasers + i], y = env[f];
            sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        }
        const cov = sxy / n - (sx / n) * (sy / n);
        const vx = sxx / n - (sx / n) ** 2, vy = syy / n - (sy / n) ** 2;
        perLaser.push(vx > 1e-9 && vy > 1e-9 ? cov / Math.sqrt(vx * vy) : 0);
    }
    const share = perLaser.filter(c => c >= min).length / m.lasers;
    return { share, mean: perLaser.reduce((a, b) => a + b, 0) / m.lasers, perLaser };
}

function corrPerLaser(m, env) {
    const n = m.frames, out = [];
    for (let i = 0; i < m.lasers; i++) {
        let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
        for (let f = 0; f < n; f++) {
            const x = m.level[f * m.lasers + i], y = env[f];
            sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        }
        const cov = sxy / n - (sx / n) * (sy / n);
        const vx = sxx / n - (sx / n) ** 2, vy = syy / n - (sy / n) ** 2;
        out.push(vx > 1e-9 && vy > 1e-9 ? cov / Math.sqrt(vx * vy) : 0);
    }
    return out;
}

export const MATRIX_INSTRUMENTS = ['kick', 'snare', 'hat', 'bass', 'lead', 'vocal'];
/**
 * Which instrument each laser follows best: its brightness is correlated with
 * every instrument's hits (drums, notes of bass / melody / vocal) and level.
 * A laser counts for the instrument with the highest correlation ≥ min.
 * @param {object} m    simulateLaserMatrix result
 * @param {object} map  song map (stems for bass / lead / vocal)
 * @returns {{perLaser: Array<{name: string|null, r: number}>, count: Object<string, number>, instruments: number}}
 */
export function instrumentFollow(m, map, { min = 0.3, tau = 0.11 } = {}) {
    const n = m.frames;
    const st = map && map.stems;
    const envs = {};
    const hitEnv = times => { const e = new Float32Array(n); if (times && times.length) for (let f = 0; f < n; f++) e[f] = hitEnvelope(times, m.from + f / m.fps, tau, 0.01); return e; };
    const lvlEnv = name => { const e = new Float32Array(n); for (let f = 0; f < n; f++) e[f] = stemLevel(st, name, m.from + f / m.fps); return e; };
    const h = m.hits || {};
    envs.kick = [hitEnv(h.kick), hitEnv((kickOnly(h) || {}).kick)];
    envs.snare = [hitEnv(h.snare)];
    envs.hat = [hitEnv(h.hat)];
    for (const k of ['bass', 'lead', 'vocal']) envs[k] = st ? [hitEnv(st.onsets && st.onsets[k] && st.onsets[k].times), lvlEnv(k)] : [];
    const corr = {};
    for (const k of MATRIX_INSTRUMENTS) corr[k] = envs[k].map(e => corrPerLaser(m, e));
    const perLaser = [];
    const count = Object.fromEntries(MATRIX_INSTRUMENTS.map(k => [k, 0]));
    for (let i = 0; i < m.lasers; i++) {
        let best = null, r = min;
        for (const k of MATRIX_INSTRUMENTS) for (const c of corr[k]) if (c[i] > r) { r = c[i]; best = k; }
        perLaser.push({ name: best, r: best ? r : 0 });
        if (best) count[best]++;
    }
    return { perLaser, count, instruments: MATRIX_INSTRUMENTS.filter(k => count[k] > 0).length };
}

/** Frames f0..f1 of a matrix as a matrix of its own. */
export function sliceMatrix(m, f0, f1) {
    const a = Math.max(0, f0), b = Math.min(m.frames, f1);
    return { ...m, frames: Math.max(0, b - a), from: m.from + a / m.fps, level: m.level.subarray(a * m.lasers, b * m.lasers), rgb: m.rgb.subarray(a * m.lasers * 3, b * m.lasers * 3) };
}

/**
 * instrumentFollow per stretch of the song (default 4 bars): roles move
 * between lasers over a song, so they are measured where they hold.
 * @returns {{chunks: number, instruments: number, following: number, count: Object<string, number>}}
 *   instruments / following = mean per chunk (different instruments shown, lasers that follow one);
 *   count = laser-chunks per instrument
 */
export function instrumentFollowByChunk(m, map, chunkSec) {
    const step = Math.max(1, Math.round(chunkSec * m.fps));
    let chunks = 0, instruments = 0, following = 0;
    const count = Object.fromEntries(MATRIX_INSTRUMENTS.map(k => [k, 0]));
    for (let f = 0; f + step / 2 < m.frames; f += step) {
        const r = instrumentFollow(sliceMatrix(m, f, f + step), map);
        chunks++;
        instruments += r.instruments;
        for (const k of MATRIX_INSTRUMENTS) { count[k] += r.count[k]; following += r.count[k]; }
    }
    return { chunks, instruments: chunks ? instruments / chunks : 0, following: chunks ? following / chunks : 0, count };
}

/** How different the lasers are from each other: mean spread (std) of brightness across lasers per frame. */
export function laserSpread(m) {
    let sum = 0;
    for (let f = 0; f < m.frames; f++) {
        let s = 0, ss = 0;
        for (let i = 0; i < m.lasers; i++) { const x = m.level[f * m.lasers + i]; s += x; ss += x * x; }
        const mean = s / m.lasers;
        sum += Math.sqrt(Math.max(0, ss / m.lasers - mean * mean));
    }
    return m.frames ? sum / m.frames : 0;
}
