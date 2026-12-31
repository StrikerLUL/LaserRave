// ── Feature modules ──────────────────────────────────────────────────────────
// Every file in src/features/ is a self-contained feature:
//
//   export const id = 'my-feature';          // optional, defaults to the file name
//   export function init(host) {              // host = what main.js shares (see createAppHost)
//       // build UI, keep state …
//       return { frame(now) { … }, … };       // optional hooks, see HOOKS
//   }
//
// main.js loads the folder automatically (import.meta.glob), so a new feature
// is a new file: no edits at the end of main.js, and two features developed at
// the same time do not collide in the same lines.

/**
 * Hooks main.js calls. `call` runs every feature's hook, `first` returns the
 * first non-null result (features loaded in file-name order).
 */
export const HOOKS = {
    frame: 'call: once per rendered frame (nowMs); not during the video export',
    showFrame: 'call: ({dt, offline}) once per rendered frame, also during the video export: anything that belongs in the picture',
    decoratePlaylistItem: 'call: (itemEl, item, idx) after a playlist row is built',
    songPrepared: 'call: (item, songMap) after a playlist song is decoded and analysed',
    transitionPlan: 'first: () → {mode, fadeSec?, pauseSec?} for the current song’s end',
    songEnded: 'first: () → true when the feature took over moving to the next song',
    externalClock: 'first: (nowMs) → tempo source {isActive, getPhase, bpm} or null',
    cameraPreset: 'first: () → {pos, target, fov} of a camera preset (keys 1…7), or null; wins over cameraSample, also without a song',
    cameraSample: 'first: (songTime) → {pos, target, fov, shake?} to drive the camera, or null',
    tvCamera: 'first: ({cuts, held, time}) → {pos, target, fov} of a cutaway in the TV mode while no song is known (live input), or null',
    dmxFixtures: 'call: ({lasers, heads}) before DMX goes out; may lower intensities (safety zones, panic)',
    forceBlackout: 'first: () → true to keep the show dark (panic)',
    lightFrame: 'call: (lightCue, {dt, isPeakDrop, section, playing, offline}) once per frame after the shared light cue is built; offline = video export (no sounds then)',
    lampsReady: 'call: once per frame when all lamps have their direction and colour, just before the picture is drawn; also during the video export',
    ledOverlay: 'call: (ctx2d, w, h, dt) to draw on top of the LED-wall picture, before the LED-grid mask',
    ledPicture: 'first: (ctx2d, w, h, {dt, energy, bass, mid, high, isPeakDrop, hues}) → true when the feature drew the LED-wall picture (instead of the built-in bars and ring)',
    ledOwnColors: 'first: () → true while the LED-wall picture brings its own colours (no theme tint on the screen material)',
    cueFired: 'call: (cue) when the playhead passes a cue (not drop cues)',
    effectsStop: 'call: NOT-AUS was pressed: everything that burns, flies or makes a noise stops at once',
    exportFrame: 'wait: (songTime) before every frame of a video export; may return a promise the export waits for',
    exportSound: 'call: (offlineCtx, {start, end}) before a video export: schedule the sound of the effects between start and end (song time) in the context',
    crowdGlow: 'call: (rgb) add the light of flames / fireworks to the light on the crowd',
    ledHold: 'first: () → true while the LED walls show text that must stay readable (no dimming, no tint)',
    flashGuard: 'first: () → {filter(on, tSec), allow(tSec)} to limit strobe/blinder flashes, or null',
};

export function createFeatureRegistry({ onError = (id, e) => console.error(`[Feature ${id}]`, e) } = {}) {
    const features = [];

    function load(modules, host) {
        const entries = Object.entries(modules).sort(([a], [b]) => a.localeCompare(b));
        for (const [path, mod] of entries) {
            if (!mod || typeof mod.init !== 'function') continue;
            const id = mod.id || path.replace(/^.*\//, '').replace(/\.[jt]s$/, '');
            try {
                features.push({ id, hooks: mod.init(host) || {} });
            } catch (e) { onError(id, e); }
        }
        return features.map(f => f.id);
    }

    function call(name, ...args) {
        for (const f of features) {
            const fn = f.hooks[name];
            if (typeof fn !== 'function') continue;
            try { fn(...args); } catch (e) { onError(f.id, e); }
        }
    }

    function first(name, ...args) {
        for (const f of features) {
            const fn = f.hooks[name];
            if (typeof fn !== 'function') continue;
            try {
                const r = fn(...args);
                if (r != null && r !== false) return r;
            } catch (e) { onError(f.id, e); }
        }
        return null;
    }

    /** Runs every feature's hook and waits for the promises they return. */
    function wait(name, ...args) {
        const jobs = [];
        for (const f of features) {
            const fn = f.hooks[name];
            if (typeof fn !== 'function') continue;
            try { jobs.push(Promise.resolve(fn(...args)).catch(e => onError(f.id, e))); } catch (e) { onError(f.id, e); }
        }
        return Promise.all(jobs);
    }

    const get = id => (features.find(f => f.id === id) || {}).hooks || null;

    return { load, call, first, wait, get, get ids() { return features.map(f => f.id); } };
}
