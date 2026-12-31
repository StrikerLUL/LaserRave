// ── Crowd: what people do with their arms ────────────────────────────────────
// One pure function per person and frame (no three.js, tests/crowdMood.test.js).
// Every arm has two angles, both measured from „hanging straight down“ and
// positive to the outside: shoulder and forearm. π = straight up, more than π
// = up and over the head to the other side.
//
//   drop    fists and open hands pump with the jump
//   build   clapping over the head on the beat, more and more people
//   calm    arms sway together, phones are held up
//   groove  dancing with loose or bent arms, some wave one hand
//   pit     elbows out

const TAU = Math.PI * 2;
const frac = v => v - Math.floor(v);

/** Limb lengths and the shoulder, from the middle of the figure (m). The shader in Crowd.js uses them too. */
export const BODY = { shoulderX: 0.2, shoulderY: 0.44, upper: 0.29, fore: 0.4 };

/** 1 on the beat, falls to 0 until shortly before the next one. */
const hit = beat => { const x = frac(beat); return Math.max(0, 1 - x * 2.2, (x - 0.86) / 0.14); };

/**
 * @param {{rank:number, style:number, phase:number, phone?:boolean, pit?:number}} p
 *   style = stable number 0..1 (which gesture), pit = 0..1 how much of the moshpit the person is in
 * @param {{part:string, beat:number, time?:number, hard?:boolean, beatsToDrop?:number}} m
 * @param {boolean} up arms up (crowdPose)
 * @param {ArrayLike<number>} out [left shoulder, left forearm, right shoulder, right forearm]
 */
export function armPose(p, m, up, out = [0, 0, 0, 0]) {
    const beat = (Number.isFinite(m.beat) ? m.beat : 0) + Math.sin(p.phase) * 0.05;
    const time = m.time || 0, style = p.style ?? 0.5;
    const slow = Math.sin(time * 0.8 + p.phase);
    const set = (a, b, c, d) => { out[0] = a; out[1] = b; out[2] = c; out[3] = d; return out; };

    if (p.pit > 0.3) {
        const a = Math.sin(TAU * beat * 0.5 + p.phase), b = Math.cos(TAU * beat * 0.5 + p.phase * 1.7);
        return set(1.5 + a * 0.7, 2.6 + b * 0.7, 1.5 - b * 0.7, 2.6 - a * 0.7);
    }
    if (p.phone) {
        // the phone hand is up and quiet, it only moves with the music
        const s = Math.sin(TAU * beat * 0.25) * 0.12;
        return set(0.14, -0.2, 2.35 - s, 3.0 - s + slow * 0.03);
    }
    if (up) {
        switch (m.part) {
            case 'drop': {
                const air = 4 * frac(beat) * (1 - frac(beat)); // arms go up with the jump
                if (style < (m.hard ? 0.65 : 0.3)) return set(0.5, -1.1, 2.15 + air * 0.4, 1.9 + air * 1.25); // one fist
                if (style < 0.8) return set(2.45 + air * 0.35, 2.7 + air * 0.35, 2.45 + air * 0.35, 2.7 + air * 0.35);
                return set(2.15 + slow * 0.1, 2.5 + air * 0.2, 2.15 - slow * 0.1, 2.5 + air * 0.2); // wide open
            }
            case 'build': {
                const clap = hit(beat);
                return set(2.7 + clap * 0.25, 3.0 + clap * 0.8, 2.7 + clap * 0.25, 3.0 + clap * 0.8);
            }
            case 'calm': case 'silent': {
                // both arms lean to the same side, the same for everybody
                const s = Math.sin(TAU * beat * 0.25) * 0.32;
                return set(2.75 + s, 2.95 + s, 2.75 - s, 2.95 - s);
            }
            default: {
                const w = Math.sin(TAU * beat * 0.5 + p.phase * 0.3) * 0.22;
                return style < 0.5 ? set(0.45, -0.9, 2.35, 2.75 + w) : set(2.4, 2.8 - w, 2.4, 2.8 + w);
            }
        }
    }
    if (m.part === 'idle' || m.part === 'silent' || m.part === undefined) return set(0.1 + slow * 0.02, 0.05, 0.1 - slow * 0.02, 0.05);
    if (m.part === 'calm') return style < 0.3 ? set(0.5, -1.35, 0.5, -1.35) : set(0.14, -0.1, 0.14, -0.1);
    // dancing: fists in front of the chest, loose arms or one hand at the shoulder, all with the beat
    const d = Math.sin(TAU * beat * 0.5 + (style < 0.5 ? 0 : Math.PI)) * (m.part === 'drop' ? 0.3 : 0.18);
    if (style < 0.35) return set(0.3 + d * 0.5, -2.1 + d, 0.3 - d * 0.5, -2.1 - d);
    if (style < 0.75) return set(0.22 + d * 0.4, 0.05 + d, 0.22 - d * 0.4, 0.05 - d);
    return set(0.2 + d * 0.4, -0.1 + d, 0.55, 2.7 + d);
}

/** Place of the right hand (or the left one) from the middle of the figure: [x, y] in metres, as drawn. */
export function handOffset(arms, right = true) {
    const i = right ? 2 : 0, side = right ? 1 : -1;
    const x = BODY.shoulderX + Math.sin(arms[i]) * BODY.upper + Math.sin(arms[i + 1]) * BODY.fore;
    const y = BODY.shoulderY - Math.cos(arms[i]) * BODY.upper - Math.cos(arms[i + 1]) * BODY.fore;
    return [x * side, y];
}
