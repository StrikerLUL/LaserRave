// ── Share scene presets (stage, look, patterns, cues, camera path) ───────────
// A preset is plain JSON. It travels either as a file or inside a link:
//   https://…/#preset=z<base64url(deflate-raw(json))>   (j<…> = uncompressed)
// The hash never reaches a server, so sharing a link uploads nothing.

export const PRESET_FORMAT = 'laserrave-preset';

/**
 * CFG keys that make up the look of a scene, with the control that edits each
 * one, so applying a preset runs the app's own handlers (rebuilds, labels).
 * `toInput` converts a CFG value into the control's value.
 */
export const SCENE_CONTROLS = [
    { key: 'stagePreset', id: 'param-stage-preset', ev: 'change' },
    { key: 'laserCount', id: 'param-laser-count', ev: 'input', min: 1, max: 400 },
    { key: 'movingHeadCount', id: 'param-mh-count', ev: 'input', min: 0, max: 400 },
    { key: 'formation', id: 'param-formation', ev: 'change' },
    { key: 'beamsPerLaser', id: 'param-beams', ev: 'input', min: 1, max: 5 },
    { key: 'beamSpread', id: 'param-beam-spread', ev: 'input', toInput: v => Math.round(v * 180 / Math.PI) },
    { key: 'theme', id: 'param-theme', ev: 'change' },
    { key: 'intensity', id: 'param-intensity', ev: 'input' },
    { key: 'laserBrightness', id: 'param-laser-brightness', ev: 'input', toInput: v => Math.round(v * 100) },
    { key: 'laserGlow', id: 'param-laser-glow', ev: 'input', toInput: v => Math.round(v * 100) },
    { key: 'speed', id: 'param-speed', ev: 'input' },
    { key: 'spread', id: 'param-spread', ev: 'input' },
    { key: 'thickness', id: 'param-thickness', ev: 'input' },
    { key: 'tilt', id: 'param-tilt', ev: 'input' },
    { key: 'mhIntensity', id: 'param-mh-intensity', ev: 'input' },
    { key: 'mhSpeed', id: 'param-mh-speed', ev: 'input' },
    { key: 'hazeDensity', id: 'param-haze', ev: 'input', toInput: v => Math.round(v * 100) },
    { key: 'screenBrightness', id: 'param-screen-bright', ev: 'input' },
    { key: 'screenReactivity', id: 'param-screen-react', ev: 'input' },
];

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const okValue = v => typeof v === 'string' ? v.length < 64 : Number.isFinite(v);

/**
 * @param {object} p
 * @param {object} p.cfg            live CFG
 * @param {object} [p.stageLayout]  custom stage builder layout (stagePreset 'custom')
 * @param {Array}  [p.lasers]       manual laser overrides
 * @param {Array}  [p.patterns]     custom patterns from the pattern editor
 * @param {Array}  [p.cues]         cues of the current song
 * @param {Array}  [p.cameraPath]   camera keys of the current song
 * @param {string} [p.songName]
 * @param {object} [p.include]      { stage, patterns, cues, camera } – all true by default
 */
export function buildPreset({ name, cfg, stageLayout, lasers, patterns, cues, cameraPath, songName, include = {} }) {
    const inc = { stage: true, patterns: true, cues: true, camera: true, ...include };
    const out = { format: PRESET_FORMAT, v: 1, name: String(name || 'Szene').slice(0, 80), createdAt: Date.now() };
    if (inc.stage) {
        out.cfg = {};
        for (const c of SCENE_CONTROLS) if (cfg && okValue(cfg[c.key])) out.cfg[c.key] = cfg[c.key];
        if (cfg && cfg.stagePreset === 'custom' && stageLayout) out.stageLayout = stageLayout;
        if (Array.isArray(lasers) && lasers.length) out.lasers = lasers;
    }
    if (inc.patterns && Array.isArray(patterns) && patterns.length) out.patterns = patterns.filter(p => p && p.id !== '__live__');
    if (inc.cues && Array.isArray(cues) && cues.length) { out.cues = cues; out.songName = songName || ''; }
    if (inc.camera && Array.isArray(cameraPath) && cameraPath.length) { out.cameraPath = cameraPath; out.songName = songName || out.songName || ''; }
    return out;
}

/** Validates a preset; unknown CFG keys and odd values are dropped. */
export function parsePreset(data) {
    const obj = typeof data === 'string' ? JSON.parse(data) : data;
    if (!isPlain(obj) || obj.format !== PRESET_FORMAT) throw new Error('Kein LaserRave-Preset');
    const out = { format: PRESET_FORMAT, v: 1, name: String(obj.name || 'Szene').slice(0, 80) };
    if (isPlain(obj.cfg)) {
        out.cfg = {};
        for (const c of SCENE_CONTROLS) {
            const v = obj.cfg[c.key];
            if (!okValue(v)) continue;
            if (typeof v === 'number' && c.min != null) out.cfg[c.key] = Math.min(c.max, Math.max(c.min, Math.round(v)));
            else out.cfg[c.key] = v;
        }
    }
    if (isPlain(obj.stageLayout) && Array.isArray(obj.stageLayout.fixtures)) out.stageLayout = obj.stageLayout;
    if (Array.isArray(obj.lasers)) out.lasers = obj.lasers.filter(isPlain).slice(0, 2000);
    if (Array.isArray(obj.patterns)) out.patterns = obj.patterns.filter(p => isPlain(p) && typeof p.id === 'string').slice(0, 200);
    if (Array.isArray(obj.cues)) out.cues = obj.cues;
    if (Array.isArray(obj.cameraPath)) out.cameraPath = obj.cameraPath;
    if (typeof obj.songName === 'string') out.songName = obj.songName;
    return out;
}

/** Short German summary of what a preset contains. */
export function describePreset(p) {
    const parts = [];
    if (p.cfg && Object.keys(p.cfg).length) parts.push(`Bühne/Look${p.cfg.stagePreset ? ` (${p.cfg.stagePreset})` : ''}`);
    if (p.lasers && p.lasers.length) parts.push(`${p.lasers.length} Laser-Einstellungen`);
    if (p.patterns && p.patterns.length) parts.push(`${p.patterns.length} eigene Muster`);
    if (p.cues && p.cues.length) parts.push(`${p.cues.length} Cues`);
    if (p.cameraPath && p.cameraPath.length) parts.push(`${p.cameraPath.length} Kamerapunkte`);
    return parts.join(', ') || 'leer';
}

// ── Link encoding ────────────────────────────────────────────
function toB64Url(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64Url(str) {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}
async function pipe(bytes, stream) {
    const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await res.arrayBuffer());
}

/** Preset → URL-safe code ('z…' compressed when CompressionStream exists). */
export async function encodePreset(preset) {
    const bytes = new TextEncoder().encode(JSON.stringify(preset));
    if (typeof CompressionStream !== 'undefined') {
        try { return 'z' + toB64Url(await pipe(bytes, new CompressionStream('deflate-raw'))); } catch (_) { /* fall through */ }
    }
    return 'j' + toB64Url(bytes);
}

export async function decodePreset(code) {
    if (!code || code.length < 2) throw new Error('Leerer Preset-Code');
    const bytes = fromB64Url(code.slice(1));
    let raw = bytes;
    if (code[0] === 'z') {
        if (typeof DecompressionStream === 'undefined') throw new Error('Browser kann den Link nicht entpacken');
        raw = await pipe(bytes, new DecompressionStream('deflate-raw'));
    } else if (code[0] !== 'j') throw new Error('Unbekannter Preset-Code');
    return parsePreset(new TextDecoder().decode(raw));
}

/** Reads `#preset=…` from a location hash, or null. */
export function presetCodeFromHash(hash) {
    const m = /(?:^#|&)preset=([A-Za-z0-9_-]+)/.exec(hash || '');
    return m ? m[1] : null;
}

/** Links longer than this get cut by some chat apps; suggest the file instead. */
export const MAX_LINK_LENGTH = 8000;
