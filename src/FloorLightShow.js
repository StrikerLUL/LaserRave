/**
 * src/FloorLightShow.js
 *
 * What the lights on the floor do (uplights, pixel tubes) and the shared
 * "light cue" every non-laser fixture reads, so all lights follow the same
 * part of the song, the same beat grid, the same blackout and the same colour.
 *
 * Pure functions, no three.js: unit-tested in tests/floorLights.test.js.
 * The 3D side is src/FloorLightRig.js.
 *
 * Before, the uplights blinked on random numbers in a drop, spun a tilted cone
 * around itself, kept shining during a blackout and ignored the cue colour;
 * the LED bars and pixel tubes chased at a fixed 12 steps per second, whatever
 * the tempo of the song.
 */

const TAU = Math.PI * 2;
const clamp01 = v => Math.min(1, Math.max(0, v));

/** Looks the floor lights know (also the values of the "Bodenlicht-Modus" select). */
export const FLOOR_MODES = ['auto', 'chase', 'fan', 'pulse', 'calm'];

/**
 * Builds the light cue for one frame. All inputs come from the main loop.
 * @returns {{ part: 'idle'|'silent'|'calm'|'groove'|'build'|'drop',
 *   beat: number, bar: number, kick: number, snare: number, energy: number,
 *   buildUp: number, master: number, strobe: boolean, strobeOn: boolean,
 *   hue: number|null, time: number }}
 */
export function makeLightCue({
    playing = false, isSilent = false, sectionType = '', energy = 0.5, buildUp = 0,
    isPeakDrop = false, beat = 0, bar = null, kick = 0, snare = 0,
    blackout = 0, strobe = false, strobeOn = true, hue = null, time = 0,
} = {}) {
    let part;
    if (!playing) part = 'idle';
    else if (isSilent) part = 'silent';
    else if (isPeakDrop || sectionType === 'drop') part = 'drop';
    else if (sectionType === 'buildup' || buildUp > 0.45) part = 'build';
    else if (sectionType === 'intro' || sectionType === 'outro' || sectionType === 'breakdown' || energy < 0.3) part = 'calm';
    else part = 'groove';
    return {
        part,
        beat: Number.isFinite(beat) ? beat : 0,
        bar: Number.isFinite(bar) ? bar : (Number.isFinite(beat) ? beat / 4 : 0),
        kick: clamp01(kick), snare: clamp01(snare),
        energy: clamp01(energy), buildUp: clamp01(buildUp),
        // one master for every light: remote/cue blackout, panic, the dark beat before a drop
        master: 1 - clamp01(blackout) * 0.97,
        strobe: !!strobe, strobeOn: !!strobeOn,
        hue: (hue === null || hue === undefined || !Number.isFinite(+hue)) ? null : ((+hue % 360) + 360) % 360,
        time,
    };
}

/** Ping-pong position 0 … n-1 … 0 that moves one step per unit of x. */
export function pingPong(x, n) {
    if (n <= 1) return 0;
    const period = 2 * (n - 1);
    const p = ((x % period) + period) % period;
    return p <= n - 1 ? p : period - p;
}

/** Steps per beat of the chase in a build-up: 1, then 2, then 4 as it rises. */
export function buildChaseRate(buildUp) {
    return buildUp < 0.4 ? 1 : buildUp < 0.75 ? 2 : 4;
}

/** Which look runs: the user's fixed mode, or one picked from the song part. */
export function floorLook(cue, mode = 'auto') {
    if (cue.part === 'idle' || cue.part === 'silent') return cue.part;
    if (cue.strobe) return 'strobe';
    if (!mode || mode === 'auto') {
        return { calm: 'calm', groove: 'chase', build: 'build', drop: 'fan' }[cue.part] || 'calm';
    }
    if (mode === 'pulse') return cue.part === 'build' ? 'build' : 'pulse';
    return mode;
}

/**
 * One uplight in this frame.
 * pan = lean to the side (rad, + = right), tilt = lean towards the crowd (rad),
 * level 0..1 (already includes the master / blackout), hueShift in degrees.
 */
export function floorLightFrame(i, n, cue, { mode = 'auto', intensity = 1 } = {}) {
    const look = floorLook(cue, mode);
    const u = n > 1 ? i / (n - 1) : 0.5;     // 0 = left … 1 = right
    const side = u * 2 - 1;                   // -1 … 1
    const beat = cue.beat;
    let level = 0, pan = 0, tilt = 0, hueShift = 0;

    switch (look) {
        case 'idle': {
            // standing still: a soft fan that breathes slowly, so the stage never looks dead
            level = 0.4;
            pan = side * 0.28 + Math.sin(cue.time * 0.35 + i * 0.7) * 0.05;
            break;
        }
        case 'silent':
            level = 0.06;
            pan = side * 0.2;
            break;
        case 'calm': {
            // breathes over two bars, beams sway slowly over four bars
            const breath = 0.5 - 0.5 * Math.cos(TAU * beat / 8);
            level = 0.22 + 0.18 * breath;
            pan = side * 0.3 + Math.sin(TAU * beat / 16 + i * 0.45) * 0.1;
            break;
        }
        case 'chase': {
            // one light after the other, one step per beat, back and forth;
            // the fan flips between "V" and "A" on every bar
            const pos = pingPong(Math.floor(beat), n);
            const d = Math.abs(i - pos);
            const head = Math.exp(-d * d * 1.2);
            level = 0.14 + head * (0.6 + 0.4 * cue.kick);
            const barFlip = Math.floor(cue.bar) % 2 === 0 ? 1 : -1;
            const ease = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, (cue.bar % 1) * 4)); // swing over the first beat
            pan = side * 0.32 * (barFlip > 0 ? (2 * ease - 1) : (1 - 2 * ease));
            break;
        }
        case 'build': {
            // the chase gets faster, the beams close towards the middle and rise
            const rate = buildChaseRate(cue.buildUp);
            const pos = Math.floor(beat * rate) % Math.max(1, n);
            const head = i === pos ? 1 : 0;
            level = (0.18 + 0.5 * cue.buildUp) + head * 0.4 + cue.snare * 0.25;
            pan = side * 0.34 * (1 - cue.buildUp * 0.85);
            tilt = -0.08 * cue.buildUp;
            break;
        }
        case 'fan': {
            // drop: all on, hit on every kick, a wave sweeps through the fan once per bar,
            // odd/even swap colour on the snare
            level = 0.5 + 0.5 * cue.kick + 0.15 * cue.snare;
            const wave = Math.sin(TAU * cue.bar + u * Math.PI);
            pan = side * 0.3 + wave * 0.22;
            tilt = Math.sin(TAU * cue.bar * 0.5 + u * TAU) * 0.08;
            hueShift = (i % 2 === 0) !== (cue.snare > 0.5) ? 0 : 180;
            break;
        }
        case 'pulse': {
            level = 0.15 + 0.85 * Math.max(cue.kick, 0.5 * cue.snare);
            pan = side * 0.3;
            break;
        }
        case 'strobe':
            level = cue.strobeOn ? 1 : 0;
            pan = side * 0.35;
            break;
        default:
            level = 0.3;
            pan = side * 0.3;
    }
    return {
        level: clamp01(level) * cue.master * Math.max(0, intensity),
        pan, tilt, hueShift,
    };
}

/**
 * One pixel tube (standing LED tube on the floor/stage).
 * fill = how much of the tube is lit from the bottom (0..1).
 */
export function tubeFrame(i, n, cue, { intensity = 1 } = {}) {
    const beat = cue.beat;
    let level = 0, fill = 1;
    switch (cue.part) {
        case 'idle': level = 0.35; fill = 1; break;
        case 'silent': level = 0.05; fill = 0.2; break;
        case 'calm': {
            level = 0.35; fill = 0.35 + 0.3 * (0.5 - 0.5 * Math.cos(TAU * beat / 8 + i * 0.3));
            break;
        }
        case 'groove': {
            const pos = pingPong(Math.floor(beat * 2), n); // half-beat chase
            const d = Math.abs(i - pos);
            level = 0.2 + 0.8 * Math.exp(-d * d);
            fill = 0.4 + 0.6 * cue.kick;
            break;
        }
        case 'build': {
            level = 0.3 + 0.6 * cue.buildUp;
            fill = cue.buildUp;               // the tubes fill up towards the drop
            break;
        }
        case 'drop': {
            level = 0.55 + 0.45 * cue.kick;
            fill = 0.35 + 0.65 * Math.max(cue.kick, cue.snare); // VU meter on the drums
            break;
        }
        default: level = 0.3;
    }
    if (cue.strobe) { level = cue.strobeOn ? 1 : 0; fill = 1; }
    return { level: clamp01(level) * cue.master * Math.max(0, intensity), fill: clamp01(fill) };
}

/**
 * Hue (0..360) of fixture i: the cue/remote colour when one is set, else the
 * colour the lasers have right now (sectionHues), so all lights match the beams.
 */
export function fixtureHue(i, cue, sectionHues, shift = 0) {
    let h;
    if (cue.hue !== null && cue.hue !== undefined) h = cue.hue + ((i % 3) - 1) * 10;
    else if (sectionHues && sectionHues.length) h = sectionHues[i % sectionHues.length] ?? 0;
    else h = (i * 37) % 360;
    return ((h + shift) % 360 + 360) % 360;
}

export const FLOOR_SETTINGS_KEY = 'laserrave.floorlights.v1';
export const FLOOR_DEFAULTS = { floorMode: 'auto', ulIntensity: 1 };

/** Floor-light settings from localStorage (junk values fall back to the defaults). */
export function loadFloorSettings(storage) {
    const out = { ...FLOOR_DEFAULTS };
    if (!storage) return out;
    try {
        const d = JSON.parse(storage.getItem(FLOOR_SETTINGS_KEY) || 'null');
        if (d && FLOOR_MODES.includes(d.floorMode)) out.floorMode = d.floorMode;
        if (d && Number.isFinite(d.ulIntensity)) out.ulIntensity = Math.min(2, Math.max(0, d.ulIntensity));
    } catch (e) { /* keep defaults */ }
    return out;
}

export function saveFloorSettings(storage, cfg) {
    if (!storage) return false;
    try {
        storage.setItem(FLOOR_SETTINGS_KEY, JSON.stringify({ floorMode: cfg.floorMode, ulIntensity: cfg.ulIntensity }));
        return true;
    } catch (e) { return false; }
}
