// Plain helpers for the AI lyrics (Whisper) pipeline: audio preparation for
// the model and clean-up of what the model returns. No DOM, no workers, so
// they run in node tests, in src/ai-worker.js and on the main thread.
//
// Lyrics format (unchanged, also used by the JSON box in the UI):
//   [{ timestamp: [startSec, endSec], text: 'LINE' }, …]

export const WHISPER_RATE = 16000;

/** Whisper models the UI offers. `base` is the default: `tiny` misheard almost every line of a test song. */
export const LYRICS_MODELS = {
    base: { id: 'Xenova/whisper-base', label: 'Genau (80 MB)' },
    tiny: { id: 'Xenova/whisper-tiny', label: 'Schnell (40 MB)' },
};

/** Languages Whisper is told to expect. Without one it assumes English. */
export const LYRICS_LANGUAGES = {
    english: 'Englisch',
    german: 'Deutsch',
    spanish: 'Spanisch',
    french: 'Französisch',
    italian: 'Italienisch',
    dutch: 'Niederländisch',
};

/**
 * Resamples mono audio to 16 kHz with a low-pass first. The old code picked
 * every n-th sample, which folds hi-hats and synth highs down into the speech
 * band (aliasing) and makes vocals harder to hear for the model.
 */
export function resampleTo16k(audio, sampleRate) {
    if (!audio || !audio.length) return new Float32Array(0);
    if (sampleRate === WHISPER_RATE) return Float32Array.from(audio);
    const ratio = sampleRate / WHISPER_RATE;
    let src = audio;
    if (ratio > 1) {
        // 4th-order low-pass (two biquads) at 7 kHz, below the new Nyquist of 8 kHz
        src = lowpass(lowpass(audio, 7000, sampleRate), 7000, sampleRate);
    }
    const n = Math.floor(audio.length / ratio);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const pos = i * ratio;
        const i0 = Math.floor(pos);
        const i1 = Math.min(i0 + 1, src.length - 1);
        const f = pos - i0;
        out[i] = src[i0] * (1 - f) + src[i1] * f;
    }
    return out;
}

function biquad(input, b0, b1, b2, a1, a2) {
    const out = new Float32Array(input.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < input.length; i++) {
        const x = input[i];
        const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        out[i] = y;
    }
    return out;
}

export function lowpass(input, freq, sampleRate, Q = Math.SQRT1_2) {
    const w0 = 2 * Math.PI * Math.min(freq, sampleRate * 0.45) / sampleRate;
    const alpha = Math.sin(w0) / (2 * Q), c = Math.cos(w0), a0 = 1 + alpha;
    return biquad(input, (1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - alpha) / a0);
}

export function highpass(input, freq, sampleRate, Q = Math.SQRT1_2) {
    const w0 = 2 * Math.PI * freq / sampleRate;
    const alpha = Math.sin(w0) / (2 * Q), c = Math.cos(w0), a0 = 1 + alpha;
    return biquad(input, (1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - alpha) / a0);
}

/**
 * Prepares a whole song for Whisper: 16 kHz, kick/bass rumble removed,
 * peak-normalised. Returns a new array.
 */
export function prepareForWhisper(mono, sampleRate) {
    let a = resampleTo16k(mono, sampleRate);
    a = highpass(a, 120, WHISPER_RATE);
    let peak = 0;
    for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > peak) peak = v; }
    if (peak > 1e-6) { const g = 0.95 / peak; for (let i = 0; i < a.length; i++) a[i] *= g; }
    return a;
}

/**
 * Splits 16 kHz audio into pieces of at most `maxSec` (Whisper hears 30 s at a
 * time). Each cut lands on the quietest moment between `minSec` and `maxSec`
 * so a sung line is not chopped in half, which used to garble the line at
 * every 30 s mark. Returns [[startSample, endSample], …].
 */
export function chunkBounds(audio, { rate = WHISPER_RATE, minSec = 18, maxSec = 29.5 } = {}) {
    const len = audio.length;
    const maxLen = Math.floor(maxSec * rate);
    if (len <= maxLen) return len ? [[0, len]] : [];
    const hop = Math.floor(rate * 0.05);              // 50 ms frames
    const nFrames = Math.ceil(len / hop);
    const rms = new Float32Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
        let s = 0; const a = f * hop, b = Math.min(len, a + hop);
        for (let i = a; i < b; i++) s += audio[i] * audio[i];
        rms[f] = Math.sqrt(s / Math.max(1, b - a));
    }
    const smooth = 3;                                 // ±150 ms
    const level = f => { let s = 0, n = 0; for (let k = f - smooth; k <= f + smooth; k++) if (k >= 0 && k < nFrames) { s += rms[k]; n++; } return s / n; };
    const out = [];
    let start = 0;
    while (start < len) {
        if (len - start <= maxLen) { out.push([start, len]); break; }
        const fA = Math.floor((start + minSec * rate) / hop);
        const fB = Math.floor((start + maxLen) / hop) - 1;
        let best = fB, bestV = Infinity;
        for (let f = fA; f <= fB; f++) { const v = level(f); if (v < bestV) { bestV = v; best = f; } }
        const cut = Math.min(len, Math.max(start + rate, best * hop + Math.floor(hop / 2)));
        out.push([start, cut]);
        start = cut;
    }
    return out;
}

// Phrases Whisper is known to invent on music or silence (from its subtitle
// training data). Compared after normalising (lower case, letters only).
const HALLUCINATIONS = [
    'thank you for watching', 'thanks for watching', 'thank you so much for watching',
    'please subscribe', 'subscribe to my channel', 'like and subscribe', 'see you in the next video',
    'in the next video', 'interesting video', 'in this video', 'this video is',
    'subtitles by', 'subtitled by', 'translated by', 'amara org', 'transcript by',
    'vielen dank fürs zuschauen', 'danke fürs zuschauen', 'untertitel im auftrag', 'untertitel von',
    'untertitelung', 'copyright', 'zdf', 'swr',
];
const FILLER_ONLY = new Set(['you', 'and', 'so', 'uh', 'um', 'hmm', 'mm', 'music', 'applause', 'the', 'a', 'okay', 'bye', 'thank you', 'thanks']);

export function normalizeText(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9äöüß\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "I die, I die, I die, …" → "I die, I die". Keeps at most `keep` repeats of any 1–4 word pattern. */
export function collapseRepeats(text, keep = 2) {
    let words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const norm = w => normalizeText(w);
    for (let n = 1; n <= 4; n++) {
        const out = [];
        let i = 0;
        while (i < words.length) {
            const pat = words.slice(i, i + n).map(norm).join(' ');
            let reps = 1;
            if (pat && words.length - i >= 2 * n) {
                while (i + (reps + 1) * n <= words.length &&
                       words.slice(i + reps * n, i + (reps + 1) * n).map(norm).join(' ') === pat) reps++;
            }
            if (reps > keep) {
                for (let r = 0; r < keep; r++) out.push(...words.slice(i + r * n, i + (r + 1) * n));
                i += reps * n;
            } else {
                out.push(words[i]);
                i++;
            }
        }
        words = out;
    }
    return words.join(' ');
}

function isHallucination(text) {
    const t = normalizeText(text);
    if (!t || !/[a-zäöüß]/.test(t)) return true;
    if (FILLER_ONLY.has(t)) return true;
    return HALLUCINATIONS.some(h => ` ${t} `.includes(` ${normalizeText(h)} `));
}

/** Rough length of a sung line, used when Whisper gives no or a huge end time. */
export function expectedDuration(text) {
    const words = String(text).trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1.2, Math.min(8, words * 0.55 + 0.6));
}

/** Splits text into lines of at most maxChars at word boundaries. */
export function splitLine(text, maxChars) {
    const words = String(text).trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
        if (cur && (cur.length + 1 + w.length) > maxChars) { lines.push(cur); cur = w; }
        else cur = cur ? `${cur} ${w}` : w;
    }
    if (cur) lines.push(cur);
    return lines;
}

/**
 * Turns raw Whisper chunks into lines the laser can write:
 * drops invented phrases and filler, collapses endless repeats, gives every
 * line a sensible end time (never past the next line) and splits long lines
 * so the projection stays readable.
 * @param {{timestamp:[number, number|null], text:string}[]} chunks
 */
export function cleanLyrics(chunks, { maxChars = 28, songSec = Infinity } = {}) {
    const raw = [];
    for (const c of chunks || []) {
        if (!c || !Array.isArray(c.timestamp)) continue;
        let start = Number(c.timestamp[0]);
        if (!Number.isFinite(start)) continue;
        const text = collapseRepeats(String(c.text || '').replace(/[♪♫*[\]()]/g, ' ').replace(/\s+/g, ' ').trim());
        if (isHallucination(text)) continue;
        let end = c.timestamp[1] == null ? NaN : Number(c.timestamp[1]);
        if (!Number.isFinite(end) || end <= start) end = start + expectedDuration(text);
        raw.push({ start, end: Math.min(end, start + expectedDuration(text) * 1.6), text });
    }
    raw.sort((a, b) => a.start - b.start);

    // the same line many times in a row is a decoding loop, not a chorus
    const deduped = [];
    for (let i = 0; i < raw.length; i++) {
        let j = i;
        while (j + 1 < raw.length && normalizeText(raw[j + 1].text) === normalizeText(raw[i].text)) j++;
        const run = j - i + 1;
        if (run >= 4) { deduped.push(raw[i]); i = j; continue; }
        deduped.push(raw[i]);
    }

    const out = [];
    for (let i = 0; i < deduped.length; i++) {
        const seg = deduped[i];
        const next = deduped[i + 1];
        let end = Math.min(seg.end, songSec);
        if (next) end = Math.min(end, next.start);
        if (end - seg.start < 0.4) end = seg.start + 0.4;
        const parts = splitLine(seg.text, maxChars);
        const total = parts.reduce((s, p) => s + p.length, 0) || 1;
        let t = seg.start;
        for (const p of parts) {
            const d = (end - seg.start) * p.length / total;
            out.push({ timestamp: [round2(t), round2(t + d)], text: p });
            t += d;
        }
    }
    return out;
}

function round2(v) { return Math.round(v * 100) / 100; }

/** The line to show at time t (seconds), or null. A line stays up to `hold` s after its end. */
export function lyricAt(lyrics, t, hold = 0.5) {
    if (!Array.isArray(lyrics) || !lyrics.length) return null;
    for (let i = lyrics.length - 1; i >= 0; i--) {
        const l = lyrics[i];
        if (!l || !Array.isArray(l.timestamp)) continue;
        if (t >= l.timestamp[0]) {
            const end = l.timestamp[1];
            if (end == null || t <= end + hold) return l;
            return null;
        }
    }
    return null;
}

/** Checks the JSON a user typed into the lyrics box. Returns the list or throws with a German message. */
export function parseLyricsJson(str) {
    let v;
    try { v = JSON.parse(str); } catch (_) { throw new Error('Das ist kein gültiges JSON.'); }
    if (!Array.isArray(v)) throw new Error('Erwartet wird eine Liste: [{"timestamp":[0, 2], "text":"..."}, …]');
    for (const [i, l] of v.entries()) {
        if (!l || !Array.isArray(l.timestamp) || !Number.isFinite(Number(l.timestamp[0])) || typeof l.text !== 'string') {
            throw new Error(`Zeile ${i + 1} braucht "timestamp": [start, ende] und "text".`);
        }
    }
    return v.slice().sort((a, b) => a.timestamp[0] - b.timestamp[0]);
}

const SETTINGS_KEY = 'laserrave.lyrics';
export const LYRICS_DEFAULTS = { auto: false, language: 'english', model: 'base' };

/** Lyrics settings from localStorage (or defaults). */
export function loadLyricsSettings(store) {
    let v = {};
    try { v = JSON.parse((store && store.getItem(SETTINGS_KEY)) || '{}') || {}; } catch (_) { v = {}; }
    return {
        auto: typeof v.auto === 'boolean' ? v.auto : LYRICS_DEFAULTS.auto,
        language: LYRICS_LANGUAGES[v.language] ? v.language : LYRICS_DEFAULTS.language,
        model: LYRICS_MODELS[v.model] ? v.model : LYRICS_DEFAULTS.model,
    };
}

export function saveLyricsSettings(store, settings) {
    try { if (store) store.setItem(SETTINGS_KEY, JSON.stringify(loadLyricsSettingsFrom(settings))); } catch (_) { /* private mode */ }
}

function loadLyricsSettingsFrom(v) {
    return loadLyricsSettings({ getItem: () => JSON.stringify(v || {}) });
}
