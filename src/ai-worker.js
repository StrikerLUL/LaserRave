// AI lyrics worker (Whisper via transformers.js).
//
// transformers.js (and its ONNX runtime) is loaded only when the lyrics model
// is actually needed (message 'init'), not when the worker file is parsed.
// Its WASM runtime and the Whisper model both come from the network
// (jsDelivr / Hugging Face) on first use and are cached by the browser.
//
// Messages in:  {type:'init', model}            → 'progress'…, then 'ready' or 'error'
//               {type:'process', audioData, sampleRate, language}
//                                               → 'progress'…, then 'done' {lyrics} or 'error'
// Messages out: {type:'progress', stage:'download'|'transcribe', message, percent}

import { prepareForWhisper, chunkBounds, cleanLyrics, expectedDuration, WHISPER_RATE, LYRICS_MODELS } from './LyricsText.js';

async function loadTransformers() {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    return pipeline;
}

export function getRMS(array, hopSize) {
    const numFrames = Math.floor(array.length / hopSize);
    const out = new Float32Array(numFrames);
    for (let f = 0; f < numFrames; f++) {
        const start = f * hopSize;
        const end = Math.min(start + hopSize, array.length);
        let sum = 0;
        for (let i = start; i < end; i++) {
            sum += array[i] * array[i];
        }
        out[f] = Math.sqrt(sum / (end - start));
    }
    return out;
}

export function normalize(arr) {
    let max = 0;
    for (let i = 0; i < arr.length; i++) if (arr[i] > max) max = arr[i];
    if (max > 1e-9) for (let i = 0; i < arr.length; i++) arr[i] /= max;
    return arr;
}

/** Sums the download progress of all model files into one percentage. */
export function downloadTracker() {
    const files = new Map();
    return (p) => {
        if (!p || !p.file) return null;
        if (p.status === 'progress' && p.total) files.set(p.file, { loaded: p.loaded || 0, total: p.total });
        else if (p.status === 'done' && files.has(p.file)) { const f = files.get(p.file); f.loaded = f.total; }
        let loaded = 0, total = 0;
        for (const f of files.values()) { loaded += f.loaded; total += f.total; }
        return total ? { percent: Math.round(100 * loaded / total), mb: Math.round(total / 1e6) } : null;
    };
}

/**
 * Transcribes a whole song. `transcriber` is the transformers.js pipeline (or
 * a stub in tests). Each piece is at most 30 s and cut at a quiet moment.
 */
export async function transcribeSong(transcriber, mono, sampleRate, { language = 'english', onProgress = null } = {}) {
    const audio = prepareForWhisper(mono, sampleRate);
    const bounds = chunkBounds(audio);
    const songSec = audio.length / WHISPER_RATE;
    const chunks = [];
    for (let k = 0; k < bounds.length; k++) {
        const [a, b] = bounds[k];
        if (onProgress) onProgress(Math.round(100 * k / bounds.length));
        const offset = a / WHISPER_RATE;
        const result = await transcriber(audio.subarray(a, b), {
            return_timestamps: true,
            language,
            task: 'transcribe',
            // a decoding loop ("I die, I die, …") cannot run away
            max_new_tokens: 160,
        });
        for (const c of (result && result.chunks) || []) {
            const ts = c.timestamp || [];
            let s = Number(ts[0]);
            if (!Number.isFinite(s)) continue;
            const e = ts[1] == null ? null : Math.min(Number(ts[1]), (b - a) / WHISPER_RATE);
            // Whisper starts the first line of a piece at 0 even when the
            // singing comes seconds later; its end time is the reliable one.
            if (s < 0.2 && e != null) s = Math.max(s, e - expectedDuration(c.text));
            chunks.push({ timestamp: [s + offset, e == null ? null : e + offset], text: c.text });
        }
    }
    if (onProgress) onProgress(100);
    return cleanLyrics(chunks, { songSec });
}

let transcriber = null;
let loadedModel = null;

if (typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined') self.onmessage = async (e) => {
    const { type } = e.data || {};

    if (type === 'init') {
        const modelId = (LYRICS_MODELS[e.data.model] || LYRICS_MODELS.base).id;
        if (transcriber && loadedModel === modelId) { self.postMessage({ type: 'ready' }); return; }
        try {
            self.postMessage({ type: 'progress', stage: 'download', message: 'KI-Modell wird geladen …', percent: 0 });
            const pipeline = await loadTransformers();
            const track = downloadTracker();
            transcriber = await pipeline('automatic-speech-recognition', modelId, {
                dtype: 'q8',
                // onnxruntime-web's full graph optimisation breaks the
                // quantised Whisper decoder ("TransposeDQWeightsForMatMulNBits
                // Missing required scale"); the basic level loads it fine.
                session_options: { graphOptimizationLevel: 'basic' },
                progress_callback: (p) => {
                    const t = track(p);
                    if (t) self.postMessage({ type: 'progress', stage: 'download', message: `KI-Modell wird geladen (${t.mb} MB) …`, percent: t.percent });
                },
            });
            loadedModel = modelId;
            self.postMessage({ type: 'ready' });
        } catch (error) {
            console.error('Whisper initialization failed', error);
            self.postMessage({ type: 'error', stage: 'download', message: String(error && error.message || error) });
        }
    }

    if (type === 'process') {
        try {
            const lyrics = await transcribeSong(transcriber, e.data.audioData, e.data.sampleRate, {
                language: e.data.language || 'english',
                onProgress: pct => self.postMessage({ type: 'progress', stage: 'transcribe', message: 'Songtext wird erkannt …', percent: pct }),
            });
            self.postMessage({ type: 'done', lyrics });
        } catch (err) {
            console.error('Transcription failed', err);
            self.postMessage({ type: 'error', stage: 'transcribe', message: String(err && err.message || err) });
        }
    }
};
