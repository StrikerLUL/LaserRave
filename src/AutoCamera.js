// ═══════════════════════════════════════════════════════════════════════
//  Automatic camera path — camera points for a whole song from its parts
//
//  Uses the TV shots of the stage's audience zone (src/CameraDirector.js),
//  so every point is in front of the stage and inside the zone:
//    intro    slow flight from the high overview towards the stage
//    strophe  soft moves between front and corner views every 8 bars
//    break    slow side pan
//    buildup  push-in from far back to the front of the stage (zooms in)
//    drop     hard cuts every 4 bars (2 in "wild"), wide lens
//    outro    pull back to the high overview
//  The keys go into map.cameraPath (src/CameraPath.js): live and in the
//  4K video export when „Kamerafahrt abspielen“ is on.
// ═══════════════════════════════════════════════════════════════════════

import { buildTvShots } from './CameraDirector.js';
import { makeCameraKey } from './CameraPath.js';

// TV shot indices (see TV_SHOTS in CameraDirector.js)
const SHOT = { frontL: 0, frontR: 1, sideL: 2, sideR: 3, high: 4, corner: 5, upLook: 6, farBack: 7, foh: 8 };
const STROPHE = [SHOT.frontL, SHOT.corner, SHOT.frontR, SHOT.foh];
const DROP = [SHOT.sideL, SHOT.upLook, SHOT.sideR, SHOT.frontL, SHOT.corner, SHOT.frontR];

const FOV = { intro: 50, strophe: 55, break: 50, buildup: 55, buildupEnd: 38, drop: 68, outro: 50 };

const arr = p => [p.x, p.y, p.z];

/**
 * @param {object[]} parts   song parts from generateShow (start, end, type)
 * @param {object} opts
 * @param {object} opts.bounds     camera zone (getCameraBounds / appState.camBounds)
 * @param {number[]} opts.downbeats bar start times
 * @param {'ruhig'|'normal'|'wild'} [opts.style]
 * @returns {object[]} camera keys, sorted by time
 */
export function makeAutoCameraPath(parts, { bounds, downbeats = [], style = 'normal' } = {}) {
    if (!bounds || !Array.isArray(parts) || !parts.length) return [];
    const shots = buildTvShots(bounds);
    const keys = [];
    const key = (t, shot, fov, ease = 'smooth', lift = 0) => {
        const s = shots[shot % shots.length];
        const pos = arr(s.pos);
        pos[1] = Math.min(bounds.maxY, pos[1] + lift);
        keys.push(makeCameraKey(t, pos, arr(s.look), fov, ease));
    };
    const barsIn = (a, b) => downbeats.filter(t => t > a + 1e-3 && t < b - 1e-3);
    const calm = style === 'ruhig';
    const cutBars = style === 'wild' ? 2 : calm ? 8 : 4;
    const moveBars = calm ? 16 : 8;
    let si = 0, di = 0;

    parts.forEach((p, pi) => {
        const bars = barsIn(p.start, p.end);
        const last = pi === parts.length - 1;
        // ease of a key = how the camera moves to the next key ('hold' = cut there)
        switch (p.type) {
            case 'intro':
                key(p.start, SHOT.high, FOV.intro, 'linear');
                break;
            case 'buildup':
                key(p.start, SHOT.farBack, FOV.buildup, 'linear');
                // arrive at the front just before the drop
                key(Math.max(p.start + 0.5, p.end - 0.25), SHOT.upLook, FOV.buildupEnd, 'hold');
                break;
            case 'drop':
                key(p.start, DROP[di++ % DROP.length], FOV.drop, 'hold');
                bars.forEach((t, i) => { if ((i + 1) % cutBars === 0) key(t, DROP[di++ % DROP.length], FOV.drop, 'hold'); });
                break;
            case 'break':
                key(p.start, SHOT.sideL, FOV.break, 'smooth');
                key(Math.max(p.start + 0.5, p.end - 0.5), SHOT.sideR, FOV.break, 'smooth');
                break;
            case 'outro':
                key(p.start, SHOT.corner, FOV.outro, 'linear');
                key(Math.max(p.start + 0.5, p.end), SHOT.high, FOV.outro, 'smooth', 2 * (bounds.scale ?? 1));
                break;
            default: // strophe
                key(p.start, STROPHE[si++ % STROPHE.length], FOV.strophe, 'smooth');
                bars.forEach((t, i) => { if ((i + 1) % moveBars === 0) key(t, STROPHE[si++ % STROPHE.length], FOV.strophe, 'smooth'); });
        }
        if (last && p.type !== 'outro') key(p.end, SHOT.high, FOV.outro, 'smooth');
    });
    // the intro flies in towards the stage: give it a second point at its end
    const intro = parts[0].type === 'intro' ? parts[0] : null;
    if (intro && intro.end - intro.start > 4) key(intro.end - 0.5, SHOT.farBack, FOV.intro, 'smooth');

    keys.sort((a, b) => a.time - b.time);
    // two keys at (almost) the same time: keep the later one
    return keys.filter((k, i) => i === keys.length - 1 || keys[i + 1].time - k.time > 0.05);
}
