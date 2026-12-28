// ═══════════════════════════════════════════════════════════════════════
//  Tempo changes inside a song
//
//  The analysis fits one steady grid through the whole song. A song that
//  switches from, say, 128 to 150 BPM (or a DJ mix, or a half-time ending)
//  needs one grid per stretch. The tempo is measured in short windows; when
//  it jumps and stays there, every stretch gets its own steady grid and they
//  are joined where both fit the drums best. The bar count starts again at
//  the first "1" of the new tempo.
//
//  Slow drift (live drummers) is not a tempo change: the local fit in
//  smoothBeatTimes() follows that.
// ═══════════════════════════════════════════════════════════════════════

const WINDOW_SEC = 14, STEP_SEC = 3.5;
const RANGE = 0.42;          // tempo factors looked at: ×0.58 … ×1.42 around the song's tempo
const MIN_CHANGE = 0.025;    // smaller differences are measuring noise or drift
const MIN_STRETCH_SEC = 20;  // a tempo has to stay this long

const at = (a, p) => { const i = Math.floor(p); return i < 0 || i + 1 >= a.length ? 0 : a[i] + (a[i + 1] - a[i]) * (p - i); };

/** Tempo of the onset curve between two frames, near `around` BPM: { bpm, clear } (clear: 0…1 peak over the rest). */
export function windowTempo(onset, hopSec, f0, f1, around) {
    const n = f1 - f0;
    const ac = lag => { let s = 0; const end = f1 - Math.ceil(lag) - 1; for (let i = f0; i < end; i += 1) s += onset[i] * at(onset, i + lag); return s / Math.max(1, end - f0); };
    let power = 0;
    for (let i = f0; i < f1; i++) power += onset[i] * onset[i];
    power /= Math.max(1, n);
    if (!(power > 1e-7)) return { bpm: 0, clear: 0 };
    const score = bpm => { const lag = 60 / bpm / hopSec; return ac(lag) + 0.7 * ac(lag * 2) + 0.6 * ac(lag * 4); };
    let best = 0, bestS = -1;
    for (let bpm = around * (1 - RANGE); bpm <= around * (1 + RANGE); bpm *= 1.004) {
        // the song's own tempo wins a tie: 3/4 and 4/3 of it often score nearly as well
        const s = score(bpm) * (1 - 0.35 * Math.min(1, Math.abs(Math.log2(bpm / around)) / 0.5));
        if (s > bestS) { bestS = s; best = bpm; }
    }
    for (let bpm = best * 0.996, end = best * 1.004; bpm <= end; bpm *= 1.0005) { const s = score(bpm); if (s > bestS) { bestS = s; best = bpm; } }
    return { bpm: best, clear: Math.min(1, bestS / (2.3 * power)) };
}

/** Stretches of steady tempo: [{ from, to, bpm }] in seconds; one entry when the tempo never changes. */
export function tempoStretches(onset, hopSec, bpm, duration) {
    const one = [{ from: 0, to: duration, bpm }];
    if (duration < 2 * MIN_STRETCH_SEC || !(bpm > 0)) return one;
    const w = Math.round(WINDOW_SEC / hopSec), step = Math.round(STEP_SEC / hopSec);
    const wins = [];
    for (let f = 0; f + w * 0.6 < onset.length; f += step) {
        const f1 = Math.min(onset.length, f + w);
        const r = windowTempo(onset, hopSec, f, f1, bpm);
        wins.push({ mid: (f + f1) / 2 * hopSec, ...r });
    }
    const clear = wins.filter(x => x.clear > 0.25);
    if (clear.length < 6) return one;
    // median of three against single wrong windows, then runs of the same tempo
    const med = clear.map((x, i) => [clear[Math.max(0, i - 1)].bpm, x.bpm, clear[Math.min(clear.length - 1, i + 1)].bpm].sort((a, b) => a - b)[1]);
    const runs = [];
    clear.forEach((x, i) => {
        const r = runs[runs.length - 1];
        if (r && Math.abs(med[i] / r.mean - 1) < MIN_CHANGE) { r.list.push(med[i]); r.mean = r.list.reduce((a, b) => a + b) / r.list.length; r.to = x.mid; }
        else runs.push({ from: x.mid, to: x.mid, list: [med[i]], mean: med[i] });
    });
    // short runs are transitions or mistakes: the neighbours share them
    let kept = runs.filter(r => r.to - r.from >= MIN_STRETCH_SEC - WINDOW_SEC);
    const joined = [];
    for (const r of kept) {
        const p = joined[joined.length - 1];
        if (p && Math.abs(r.mean / p.mean - 1) < MIN_CHANGE) { p.to = r.to; p.list.push(...r.list); p.mean = p.list.reduce((a, b) => a + b) / p.list.length; }
        else joined.push({ ...r, list: [...r.list] });
    }
    if (joined.length < 2) return one;
    return joined.map((r, i) => ({
        from: i === 0 ? 0 : (joined[i - 1].to + r.from) / 2,
        to: i + 1 < joined.length ? (r.to + joined[i + 1].from) / 2 : duration,
        bpm: [...r.list].sort((a, b) => a - b)[r.list.length >> 1],
    }));
}

/**
 * Best steady grid for the drum hits between two times.
 * @returns {{period: number, anchor: number, share: number}|null}
 */
export function fitStretch(hits, bpm, from, to, tol = 0.035) {
    const h = hits.filter(t => t >= from && t < to);
    if (h.length < 16) return null;
    const mid = (from + to) / 2;
    let best = null;
    const range = Math.min(0.02, 0.35 / Math.max(8, (to - from) * bpm / 60) * 8);
    for (let k = -range; k <= range; k += 0.00008) {
        const per = 60 / (bpm * (1 + k));
        let cs = 0, sn = 0;
        for (const t of h) { const a = 2 * Math.PI * (t - mid) / per; cs += Math.cos(a); sn += Math.sin(a); }
        const r = Math.hypot(cs, sn);
        if (!best || r > best.r) best = { r, period: per, anchor: mid + Math.atan2(sn, cs) / (2 * Math.PI) * per };
    }
    const off = t => { const d = (t - best.anchor) / best.period; return Math.abs(d - Math.round(d)) * best.period; };
    return { period: best.period, anchor: best.anchor, share: h.filter(t => off(t) < tol).length / h.length };
}

/**
 * Beat times for a song with tempo changes, or null when there is one tempo.
 * @param {Float32Array} onset  onset curve (kick weighted)
 * @param {number[]} hits       times of clear kicks
 * @returns {{times: number[], starts: number[], stretches: object[]}|null} starts = beat index at which a new tempo begins
 */
export function tempoMapGrid(onset, hopSec, bpm, duration, hits) {
    const stretches = tempoStretches(onset, hopSec, bpm, duration);
    if (stretches.length < 2) return null;
    const grids = stretches.map((s, i) => {
        // away from the borders, they are only roughly known
        const pad = 6;
        return fitStretch(hits, s.bpm, i ? s.from + pad : s.from, i + 1 < stretches.length ? s.to - pad : s.to);
    });
    if (grids.some(g => !g || g.share < 0.5)) return null;
    // border: the time that leaves the most hits on the grid of their side
    const on = (g, t) => { const d = (t - g.anchor) / g.period; return Math.abs(d - Math.round(d)) * g.period < 0.035; };
    const times = [], starts = [];
    let from = 0;
    stretches.forEach((s, i) => {
        let to = duration;
        if (i + 1 < stretches.length) {
            const a = grids[i], b = grids[i + 1];
            const lo = Math.max(from + 4, s.to - WINDOW_SEC), hi = Math.min(stretches[i + 1].to - 4, s.to + WINDOW_SEC);
            const near = hits.filter(t => t >= lo && t <= hi);
            let bestHits = -1;
            for (let k = Math.ceil((lo - b.anchor) / b.period); b.anchor + k * b.period <= hi; k++) {
                const t = b.anchor + k * b.period - 0.04;
                const n = near.reduce((c, h) => c + (h < t ? on(a, h) : on(b, h) ? 1 : 0), 0);
                if (n > bestHits) { bestHits = n; to = t; }
            }
        }
        const g = grids[i];
        if (i) starts.push(times.length);
        for (let k = Math.ceil((from - g.anchor) / g.period - 1e-6); g.anchor + k * g.period < to; k++) {
            const t = g.anchor + k * g.period;
            // the last beat of the old tempo makes room for the first one of the new
            if (i && times.length && t - times[times.length - 1] < g.period * 0.6) { if (times.length === starts[starts.length - 1]) { times.pop(); starts[starts.length - 1]--; } else continue; }
            if (t >= 0) times.push(t);
        }
        from = to;
    });
    return { times, starts, stretches: stretches.map((s, i) => ({ from: Math.round(s.from * 10) / 10, bpm: Math.round(600 / grids[i].period) / 10 })) };
}

/**
 * Counts the bars again from given beats on: `ones` are beat indices that
 * are a "1"; before the first of them the old count stays when it has one.
 */
export function relabelBars(beats, ones, beatsPerBar = 4, barsPerPhrase = 8) {
    const list = [...new Set(ones)].filter(i => i >= 0 && i < beats.length).sort((a, b) => a - b);
    if (!list.length) return beats;
    let bar = null, inBar = 0, phrase = 0, k = 0;
    return beats.map((b, i) => {
        if (k < list.length && list[k] === i) {
            k++;
            if (bar === null) { bar = b.beatInBar ? b.bar + 1 : b.bar; } else if (inBar !== 0) bar++;
            inBar = 0; phrase = 0;
        }
        if (bar === null) return b;
        const out = { ...b, beatInBar: inBar, bar, isDownbeat: inBar === 0, phraseBar: phrase % barsPerPhrase, isPhraseStart: inBar === 0 && phrase % barsPerPhrase === 0 };
        if (++inBar === beatsPerBar) { inBar = 0; bar++; phrase++; }
        return out;
    });
}

/** Beat indices where the bar count starts anew in the middle of a bar (after a tempo change or a correction). */
export function barRestarts(beats, beatsPerBar = 4) {
    const out = [];
    for (let i = 1; i < beats.length; i++) if (beats[i].isDownbeat && beats[i - 1].beatInBar !== beatsPerBar - 1) out.push(i);
    return out;
}
