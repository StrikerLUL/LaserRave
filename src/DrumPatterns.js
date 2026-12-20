// ═══════════════════════════════════════════════════════════════════════
//  Drum patterns — kick / snare / hi-hat hits read off the beat grid
//
//  Single onsets are unreliable in a loud mix: the kick's click lands in the
//  snare band, open hi-hats ring through it, offbeat bass notes look like
//  kicks. Dance music repeats its drum pattern, though, so this looks at the
//  percussive part of the song (src/Stems.js) on the 16th-note grid, averages
//  every position over 4 bars into a pattern, and decides per position what
//  plays there:
//
//    kick   strong low thump
//    snare  mid-band attack that is left after taking away what the kick's
//           click and the hi-hat put into that band (claps on 2 and 4 survive
//           even when a kick plays at the same time)
//    hat    high-band attack
//
//  Then every bar is checked against its pattern (a fill or a drop-out
//  removes hits), and strong single hits outside the pattern (snare rolls,
//  fills) are added. Hits land exactly on the grid, so lasers driven by them
//  are as tight as the grid.
// ═══════════════════════════════════════════════════════════════════════

import { fluxOf } from './Stems.js';

const SUB = 4;          // 16ths per beat
const WINDOW_BARS = 4;  // bars per pattern

function pct(arr, p) {
    const s = Array.from(arr).filter(Number.isFinite).sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
}

function peakNear(arr, t, hopSec, win = 0.03, t0 = 0) {
    const a = Math.max(0, Math.floor((t - t0 - win) / hopSec)), z = Math.min(arr.length - 1, Math.ceil((t - t0 + win) / hopSec));
    let m = 0;
    for (let i = a; i <= z; i++) if (arr[i] > m) m = arr[i];
    return m;
}

function median(xs, fb) {
    if (!xs.length) return fb;
    const s = [...xs].sort((a, b) => a - b);
    return s[s.length >> 1];
}

/** 16th-note times of every bar: [{ time, sixteenths: [t0 … t15] }] */
/** Mean level (0..1) of a stem track between a and b seconds. */
export function meanLevel(stems, name, a, b) {
    const e = stems && stems.env && stems.env[name];
    if (!e) return 0;
    const hop = stems.hopSec, t0 = stems.t0 || 0;
    const i0 = Math.max(0, Math.floor((a - t0) / hop)), i1 = Math.min(e.length, Math.ceil((b - t0) / hop));
    let s = 0;
    for (let i = i0; i < i1; i++) s += e[i];
    return i1 > i0 ? s / (i1 - i0) : 0;
}

export function barGrid(beats) {
    const bars = [];
    if (!Array.isArray(beats) || beats.length < 2) return bars;
    for (let i = 0; i < beats.length; i++) {
        if (!beats[i].isDownbeat) continue;
        const six = [];
        for (let k = 0; k < 4; k++) {
            const b0 = beats[i + k], b1 = beats[i + k + 1];
            if (!b0) break;
            const span = b1 ? b1.time - b0.time : (beats[i + k - 1] ? b0.time - beats[i + k - 1].time : 0.5);
            for (let s = 0; s < SUB; s++) six.push(b0.time + span * s / SUB);
        }
        if (six.length === 16) bars.push({ time: beats[i].time, sixteenths: six });
    }
    return bars;
}

/**
 * @param {object} stems  analyzeStems result (needs perc + hopSec)
 * @param {Array} beats   beat grid (beat objects with time, isDownbeat)
 * @returns {{kick: Float64Array, kickStrength: Float32Array, snare: Float64Array, snareStrength: Float32Array,
 *            hat: Float64Array, hatStrength: Float32Array, bars: Array<{time: number, kick: number, snare: number, hat: number, pattern: string}>}|null}
 */
export function findDrumHits(stems, beats) {
    if (!stems || !stems.perc) return null;
    const bars = barGrid(beats);
    if (bars.length < 2) return null;
    const hop = stems.hopSec;
    const norm = a => { const r = pct(a, 0.99) || 1; return a.map(v => Math.min(2, v / r)); };
    const fK = norm(fluxOf(stems.perc.low, 2)), fM = norm(fluxOf(stems.perc.mid, 2));
    const fB = norm(fluxOf(stems.perc.body, 2)), fH = norm(fluxOf(stems.perc.high, 1));
    // features per bar and 16th
    // m = snare band: crack (1–5 kHz) + body (160–350 Hz); hats have no body
    const t0 = stems.t0 || 0;
    const feat = bars.map(b => b.sixteenths.map(t => ({
        k: peakNear(fK, t, hop, 0.03, t0), m: peakNear(fM, t, hop, 0.03, t0) + 1.5 * peakNear(fB, t, hop, 0.03, t0), h: peakNear(fH, t, hop, 0.02, t0), b: peakNear(fB, t, hop, 0.03, t0),
    })));
    const out = { kick: [], kickS: [], snare: [], snareS: [], hat: [], hatS: [] };
    const barInfo = [];
    // how loud each drum track is per bar, against the song: a bar whose kick
    // track is nearly silent has no kicks, however its flux pattern looks
    // (synth plucks and risers make kick-like bumps in breaks)
    const barEnd = b => (bars[b + 1] ? bars[b + 1].time : bars[b].time + (bars[1].time - bars[0].time));
    const barGate = (name, floor) => {
        const lv = bars.map((x, b) => meanLevel(stems, name, x.time, barEnd(b)));
        const ref = pct(lv, 0.9) || 1;
        return lv.map(v => !stems.env || v >= Math.max(floor, 0.3 * ref));
    };
    const kickBar = barGate('kick', 0.06), hatBar = barGate('hat', 0.04);
    for (let w0 = 0; w0 < bars.length; w0 += WINDOW_BARS) {
        const w1 = Math.min(bars.length, w0 + WINDOW_BARS);
        const n = w1 - w0;
        const kickBars = kickBar.slice(w0, w1).filter(Boolean).length;
        const kickOn = kickBars > 0;
        const hatOn = hatBar.slice(w0, w1).some(Boolean);
        const T = Array.from({ length: 16 }, (_, p) => {
            let k = 0, m = 0, h = 0, bd = 0;
            for (let b = w0; b < w1; b++) { if (kickBar[b]) k += feat[b][p].k; m += feat[b][p].m; h += feat[b][p].h; bd += feat[b][p].b; }
            return { k: k / Math.max(1, kickBars), m: m / n, h: h / n, b: bd / n };
        });
        let maxK = Math.max(...T.map(x => x.k));
        const maxH = Math.max(...T.map(x => x.h));
        // noisy hi-hats reach down into the kick band: take their share out
        const cHk = Math.min(0.3, median(T.filter(x => x.h >= 0.45 * maxH && x.k < 0.5 * maxK).map(x => x.k / Math.max(1e-6, x.h)), 0));
        for (const x of T) x.k = Math.max(0, x.k - cHk * x.h);
        for (const row of feat.slice(w0, w1)) for (const x of row) x.k = Math.max(0, x.k - cHk * x.h);
        maxK = Math.max(...T.map(x => x.k));
        // a kick is a local maximum among its neighbouring 16ths (plucked bass /
        // synth 16ths leak into the low band and would light every position)
        const localMax = (arr, p) => arr[p] >= arr[(p + 15) % 16] && arr[p] >= arr[(p + 1) % 16];
        const Tk = T.map(x => x.k);
        // kicks sit on the beat far more often than between beats: a beat position
        // needs less (a kick under a held bass note has a small attack)
        let kickPos = T.map((x, p) => kickOn && maxK >= 0.12 && x.k >= (p % SUB === 0 ? 0.2 : 0.5) * maxK && localMax(Tk, p));
        if (kickPos.filter(Boolean).length > 6) kickPos = T.map((x, p) => kickPos[p] && x.k >= 0.8 * maxK);
        const hatPos = T.map(x => hatOn && maxH >= 0.1 && x.h >= 0.45 * maxH);
        // leakage of the kick click and the hat into the snare band
        // (the smallest ratio: kicks with a clap on top must not set it)
        const kr = T.filter((x, p) => kickPos[p] && x.h < 0.4 * maxH).map(x => x.m / Math.max(1e-6, x.k));
        const cK = Math.min(2.5, kr.length ? Math.min(...kr) : 0.3);
        const cH = Math.min(1.5, median(T.filter((x, p) => hatPos[p] && !kickPos[p]).map(x => x.m / Math.max(1e-6, x.h)), 0.5));
        // on a kick the high band counts as hi-hat only when the hats play on (nearly) every kick;
        // otherwise it is the snare's own noise (snare on 2 + 4 over a kick)
        const kickIdx = T.map((_, p) => p).filter(p => kickPos[p]);
        const hatOnKicks = kickIdx.length ? kickIdx.filter(p => hatPos[p]).length / kickIdx.length : 0;
        const cHat = p => (kickPos[p] && hatOnKicks < 0.75 ? 0 : cH);
        const resid = T.map((x, p) => x.m - cK * x.k - cHat(p) * x.h);
        const maxR = Math.max(...resid);
        let snarePos = resid.map(r => maxR >= 0.1 && r >= 0.5 * maxR);
        // a real roll is even (every position about as strong); otherwise keep the peaks
        const sp = resid.filter((r, p) => snarePos[p]);
        const even = sp.length >= 8 && Math.min(...sp) >= 0.75 * maxR;
        if (!even) snarePos = snarePos.map((on, p) => on && localMax(resid, p));
        // no kick in this window and many uneven "snares": that is a synth riff
        // or pluck in the 1–5 kHz band, not a drummer – keep only clear backbeats
        const kickless = !kickPos.some(Boolean);
        // a "snare" on (almost) every kick and nowhere else is the kick's own click
        const nK = kickPos.filter(Boolean).length;
        const onKick = snarePos.filter((on, p) => on && kickPos[p]).length;
        const backbeat = snarePos[4] && snarePos[12] && snarePos.filter(Boolean).length === 2;
        if (nK >= 3 && !backbeat && snarePos.every((on, p) => !on || kickPos[p]) && onKick >= 0.75 * nK) snarePos = snarePos.map(() => false);
        if (kickless && !even && snarePos.filter(Boolean).length > 3) snarePos = snarePos.map((on, p) => on && (p === 4 || p === 12));
        for (let b = w0; b < w1; b++) {
            let nk = 0, ns = 0, nh = 0, pat = '';
            for (let p = 0; p < 16; p++) {
                const t = bars[b].sixteenths[p], f = feat[b][p];
                const r = f.m - cK * f.k - cHat(p) * f.h;
                let ch = '.';
                if (kickPos[p] && kickBar[b] && f.k >= 0.35 * T[p].k && f.k >= 0.06) { out.kick.push(t); out.kickS.push(Math.min(1, f.k)); nk++; ch = 'K'; }
                const sOk = (snarePos[p] && r >= 0.35 * resid[p] && r >= 0.05) || (!kickless && maxR >= 0.1 && r >= 0.8 * maxR && r >= 0.2);
                if (sOk) { out.snare.push(t); out.snareS.push(Math.min(1, r / Math.max(0.1, maxR))); ns++; ch = ch === 'K' ? 'X' : 'S'; }
                if (hatPos[p] && hatBar[b] && f.h >= 0.35 * T[p].h && f.h >= 0.05) { out.hat.push(t); out.hatS.push(Math.min(1, f.h)); nh++; if (ch === '.') ch = 'h'; }
                pat += ch;
            }
            barInfo.push({ time: bars[b].time, kick: nk, snare: ns, hat: nh, pattern: pat });
        }
    }
    const sortPair = (t, s) => { const idx = t.map((_, i) => i).sort((a, b) => t[a] - t[b]); return [Float64Array.from(idx.map(i => t[i])), Float32Array.from(idx.map(i => s[i]))]; };
    const [kick, kickStrength] = sortPair(out.kick, out.kickS);
    const [snare, snareStrength] = sortPair(out.snare, out.snareS);
    const [hat, hatStrength] = sortPair(out.hat, out.hatS);
    return { kick, kickStrength, snare, snareStrength, hat, hatStrength, bars: barInfo };
}

/** Rough style of a bar's drums: 'none' | 'four' (kick every beat) | 'half' | 'break' (other) | 'roll' (snare 6+). */
export function drumStyle(bar) {
    if (!bar) return 'none';
    if (bar.snare >= 6) return 'roll';
    if (bar.kick === 0 && bar.snare === 0) return bar.hat ? 'hats' : 'none';
    if ([0, 4, 8, 12].every(p => /[KX]/.test(bar.pattern[p]))) return 'four';
    if (bar.kick >= 1 && bar.kick <= 2) return 'half';
    return 'break';
}
