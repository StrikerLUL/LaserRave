// ── Crowd: how people move to the music ──────────────────────────────────────
// One pure function per person and frame (no three.js, tests/crowdMotion.test.js).
// Every part of the song has its own behaviour:
//   calm    sway from side to side over two beats, some arms wave in a slow wave
//   groove  bob on every beat, the keen ones already hop
//   build   more and more arms go up, the last bar before the drop everybody ducks
//   drop    the whole crowd jumps on the beat, highest right after the drop
//   idle    people just stand around
// What the arms do: src/CrowdGestures.js. Before, people only jumped while the "Spiegelung" (floor mirror) switch was on.

const TAU = Math.PI * 2;
const clamp01 = v => Math.min(1, Math.max(0, v));
const frac = v => v - Math.floor(v);

/** Beats before a drop in which the crowd ducks. */
export const DUCK_BEATS = 4;
/** How far people go down for it (m). */
export const DUCK_DEPTH = 0.42;

/** Jump over one beat: feet on the floor exactly on the beat, highest in between. */
export function jumpCurve(beat) {
    const x = frac(beat);
    return 4 * x * (1 - x);
}

/** Share of people (0..1) with their arms up. */
export function armsShare({ part, buildUp = 0, energy = 0.5, sinceDrop = Infinity, beatsToDrop = Infinity }) {
    switch (part) {
        case 'drop': return sinceDrop < 16 ? 0.95 : 0.7;
        case 'build': return beatsToDrop <= DUCK_BEATS && beatsToDrop > 0 ? 0.08 : 0.2 + 0.7 * clamp01(buildUp);
        case 'groove': return 0.12 + 0.2 * clamp01(energy);
        case 'calm': return 0.18;
        default: return 0.03;
    }
}

/**
 * @param {{rank:number, phase:number, x:number, jumpHeight:number}} p rank = stable number 0..1
 * @param {{part:string, beat:number, energy?:number, buildUp?:number, time?:number,
 *   sinceDrop?:number, beatsToDrop?:number}} m sinceDrop / beatsToDrop in beats
 * @returns {{y:number, lean:number, armsUp:boolean}} y above the standing height (m), lean in rad
 */
export function crowdPose(p, m, out = {}) {
    const beat = Number.isFinite(m.beat) ? m.beat : 0;
    const time = m.time || 0;
    const energy = clamp01(m.energy ?? 0.5), buildUp = clamp01(m.buildUp ?? 0);
    // nobody is exactly on the beat, but close to it
    const own = beat + Math.sin(p.phase) * 0.05;
    const wobble = Math.sin(time * 1.1 + p.phase);
    let y = 0, lean = 0, share = armsShare(m);

    switch (m.part) {
        case 'drop': {
            // together for the first two bars, then the lazier ones only bob
            const first = (m.sinceDrop ?? Infinity) < 8;
            const keen = first ? 1 : 1 - 0.75 * clamp01((p.rank - 0.55) / 0.45);
            y = jumpCurve(own) * p.jumpHeight * (first ? 1.5 : 0.75 + energy * 0.35) * keen;
            lean = Math.sin(TAU * own * 0.25 + p.phase) * 0.05;
            break;
        }
        case 'build': {
            const left = m.beatsToDrop ?? Infinity;
            if (left > 0 && left <= DUCK_BEATS) {
                // ducks within the first beat and stays down until the drop
                y = -DUCK_DEPTH * clamp01((DUCK_BEATS - left) * 1.4) * (0.7 + 0.3 * (1 - p.rank));
            } else {
                y = jumpCurve(own) * p.jumpHeight * (0.15 + 0.45 * buildUp);
            }
            break;
        }
        case 'groove': {
            const hop = p.rank < 0.35 ? 0.5 : 0.18;
            y = jumpCurve(own) * p.jumpHeight * hop * (0.5 + energy);
            lean = Math.sin(TAU * own * 0.5 + p.phase * 0.2) * 0.05;
            break;
        }
        case 'calm': {
            // everybody sways the same way; the arms go through the crowd as a wave
            lean = Math.sin(TAU * own * 0.25) * 0.11;
            y = -Math.abs(Math.sin(TAU * own * 0.25)) * 0.03;
            const wave = 0.5 + 0.5 * Math.sin(TAU * beat / 16 - (p.x || 0) * 0.12);
            share *= 0.4 + 1.6 * wave * wave;
            break;
        }
        default:
            y = wobble * 0.012;
            lean = wobble * 0.02;
    }
    out.y = y;
    out.lean = lean;
    out.armsUp = p.rank < share;
    return out;
}

/** Beats since the last and until the next drop. dropTimes sorted, seconds. */
export function dropDistance(t, dropTimes, bpm) {
    const out = { sinceDrop: Infinity, beatsToDrop: Infinity };
    if (!dropTimes || !(bpm > 0) || !Number.isFinite(t)) return out;
    for (const d of dropTimes) {
        if (d <= t) out.sinceDrop = (t - d) * bpm / 60;
        else { out.beatsToDrop = (d - t) * bpm / 60; break; }
    }
    return out;
}
